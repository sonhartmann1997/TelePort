      async function runSearch(bypass = false, overrideQuery = null, overrideScope = null, jumpToResults = true, targetPage = 1) {
        if (typeof window.bumpLocalSearchGenClient === "function") {
          window.bumpLocalSearchGenClient();
        }
        if (liveSearchDebounceTimer) {
          clearTimeout(liveSearchDebounceTimer);
          liveSearchDebounceTimer = null;
        }
        if (typeof liveSearchAbortCtrl !== "undefined" && liveSearchAbortCtrl) {
          try { liveSearchAbortCtrl.abort(); } catch (_e) {}
          liveSearchAbortCtrl = null;
        }
        ++liveSearchReqSeq;
        const inp = document.getElementById("searchInput");
        if (overrideQuery !== null && inp) inp.value = overrideQuery;
        updateSearchClearBtnVisibility();
        if (overrideScope !== null) {
          state.searchScope = overrideScope;
          const sel = document.getElementById("searchScopeSelect");
          if (sel) sel.value = overrideScope;
        }
        const rawQ = (overrideQuery !== null ? overrideQuery : (inp ? inp.value : ""));
        const q = (typeof normalizeSearchQueryTextClient === "function")
          ? normalizeSearchQueryTextClient(rawQ)
          : String(rawQ || "").trim().replace(/\\s+/g, " ");
        if (!q) return;
        const myReqSeq = ++catalogViewReqSeq;
        const catalogSignal = abortStaleCatalogViewRequestClient(true);
        if (typeof hideTmaMobileKeyboardClient === "function") {
          hideTmaMobileKeyboardClient();
        } else if (inp && document.activeElement === inp) {
          inp.blur();
        }
        const topHdr = document.getElementById("topUnifiedBar");
        if (topHdr && topHdr.classList.contains("mobile-search-expanded")) {
          topHdr.classList.remove("mobile-search-expanded");
        }
        closeAutocomplete();
        if (document.getElementById("modalRoot")?.childNodes?.length) {
          closeDetailModal();
        }
        const pageNum = Math.max(1, Number(targetPage) || 1);
        const prevNormalizedQ = (typeof normalizeSearchQueryTextClient === "function")
          ? normalizeSearchQueryTextClient(state.searchQuery)
          : String(state.searchQuery || "").trim().replace(/\\s+/g, " ");
        const isNewSearchQuery = !state.isSearchMode || prevNormalizedQ.toLowerCase() !== q.toLowerCase();
        state.isSearchMode = true;
        state.bypassFilters = Boolean(bypass);
        state.searchFocused = false;
        state.startPage = pageNum;
        state.page = pageNum;
        state.visibleCatalogPage = pageNum;
        state.hasMorePages = false;
        state.loadingMore = false;
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.searchQuery = q;
        if (isNewSearchQuery && pageNum === 1) {
          state.searchEntitiesExpanded = false;
          state.sort = "default";
        } else {
          state.sort = sanitizeSortForCurrentContextClient(state.sort);
        }
        state.openFilterDropdown = null;
        state.filtersCollapsedInSearch = false;
        if (typeof window.notifyTvSyncViewChangedClient === "function") {
          window.notifyTvSyncViewChangedClient("search");
        }
        if (typeof clearSearchShortcutReturnCardClient === "function") {
          clearSearchShortcutReturnCardClient();
        }
        document.body.classList.remove("search-active-dim");
        updateMediaModeIndicatorDom();
        if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
        else if (heroRotationTimer) { clearInterval(heroRotationTimer); heroRotationTimer = null; }
        if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();

        const root = document.getElementById("appRoot");
        const isOnlyVipSearch = Boolean(!bypass && state && state.settings && state.settings.onlyVipStreams);
        const onlyVipSearchParam = isOnlyVipSearch ? "&onlyVip=1" : "";
        const localV1SearchCatalogCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        const isLegacyServerVipSearch = Boolean(
          (state && state.isAuthenticated && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) ||
          (typeof hasCatalogKeyVipClient === "function" && hasCatalogKeyVipClient())
        );
        const searchUrl = API_BASE + "/search?q=" + encodeURIComponent(q) +
          "&scope=" + encodeURIComponent(state.searchScope || "all") +
          "&sort=" + encodeURIComponent(state.sort) +
          "&page=" + pageNum + "&bypass=" + (bypass ? "1" : "0") + onlyVipSearchParam;
        const isInstantSearchCache = hasFreshBrowserApiCacheClient(searchUrl);
        const getV1SearchPageClient = () => {
          return typeof getPaginatedTelePortV1SearchPageClient === "function"
            ? getPaginatedTelePortV1SearchPageClient(q, state.searchScope || "all", state.sort, bypass, pageNum, TELEPORT_V1_PAGE_SIZE, { onlyPlayableSources: isOnlyVipSearch })
            : { items: getMatchingTelePortV1SearchItemsClient(q, state.searchScope || "all", state.sort, bypass, pageNum), totalResults: 0, totalPages: 1, hasMore: false, pageNum, pageSize: TELEPORT_V1_PAGE_SIZE };
        };
        const mergeSearchItemsWithTelePortV1Client = (baseItems, v1PageOverride = null) => {
          const list = (Array.isArray(baseItems) ? baseItems : []).map(it => {
            const base = { ...it, _pageNum: pageNum };
            const tCode = (base.typeCode === "s" || base.media_type === "tv" || base.media_type === "s") ? "s" : "m";
            return typeof enrichUiItemWithTelePortV1BadgeClient === "function"
              ? enrichUiItemWithTelePortV1BadgeClient(base, tCode)
              : base;
          });
          const v1Page = v1PageOverride || getV1SearchPageClient();
          const v1Hits = Array.isArray(v1Page?.items) ? v1Page.items : [];
          if (v1Hits.length === 0) return list;
          const seenKeys = new Set();
          for (const it of list) {
            if (!it || !it.id) continue;
            const tCode = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
            seenKeys.add(tCode + "_" + Number(it.id));
          }
          const added = [];
          for (const vIt of v1Hits) {
            const k = (vIt.typeCode || "m") + "_" + Number(vIt.id);
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              added.push(vIt);
            }
          }
          return added.length > 0 ? [...added, ...list] : list;
        };

        const renderSearchOutcomeClient = (res, v1SearchPage) => {
          const isFromLocalTmdbSrch = Boolean(res && res._fromLocalTmdbFallback);
          const rawServerItemsAll = Array.isArray(res?.items) ? res.items : [];
          const rawServerItems = isOnlyVipSearch
            ? rawServerItemsAll.filter(it => Boolean(it && (it.vipQuality || it.hasVipStreams || it.isTelePortV1Catalog)))
            : rawServerItemsAll;
          state._searchFallbackBannerText = (res && res._providerFallbackUsed)
            ? ('0 Treffer bei ' + String(res._providerFallbackLabel || 'deinen Abos') + ' für „' + q + '“ – zeige passende Treffer aus allen Anbietern (Fallback).')
            : '';
          state._v1OnlySearchMode = Boolean(!isFromLocalTmdbSrch && rawServerItems.length === 0 && (v1SearchPage.totalResults > 0 || isOnlyVipSearch) && !(Number(res?.filteredOutCount) > 0));
          state.searchMatchedCollections = isOnlyVipSearch ? [] : (res?.collections || []);
          state.searchMatchedUniverses = isOnlyVipSearch ? [] : (res?.universes || []);
          state.searchMatchedPersons = isOnlyVipSearch ? [] : (res?.persons || []);
          state.searchMatchedStudios = isOnlyVipSearch ? [] : (res?.studios || []);
          const effectiveV1ForMerge = isFromLocalTmdbSrch
            ? { items: [], totalResults: 0, totalPages: 1, hasMore: false }
            : v1SearchPage;
          const mergedSearchRaw = mergeSearchItemsWithTelePortV1Client(rawServerItems, effectiveV1ForMerge);
          const delSetSrch = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
          const mergedSearchAlive = delSetSrch && delSetSrch.size > 0
            ? mergedSearchRaw.filter((it) => {
                if (!it) return false;
                const tc = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
                const cid = (tc === "s" ? "tv_" : "m_") + String(it.tmdbId || it.id || "");
                return !delSetSrch.has(cid) && !(tc === "s" && delSetSrch.has("s_" + String(it.tmdbId || it.id || "")));
              })
            : mergedSearchRaw;
          const mergedSearchItems = typeof window.filterMediaListByActiveProfileClient === "function"
            ? window.filterMediaListByActiveProfileClient(mergedSearchAlive)
            : mergedSearchAlive;
          const kidsActiveSearch = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
          const kidsFilteredCount = Math.max(0, mergedSearchAlive.length - mergedSearchItems.length);
          if (mergedSearchItems.length === 0 && (Number(res?.filteredOutCount || 0) > 0 || kidsFilteredCount > 0) && !bypass) {
            state.heroSlides = [];
            if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
            if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
            if (kidsActiveSearch) {
              const maxFskKids = typeof window.getActiveProfileMaxFskClient === "function" ? window.getActiveProfileMaxFskClient() : 12;
              const hiddenTotal = Number(res?.filteredOutCount || 0) + kidsFilteredCount;
              const kidsNotice = tpElClient("div", { className: "section" }, [
                tpElClient("div", { className: "panel-box" }, [
                  tpElClient("div", {
                    className: "section-title",
                    text: "🛡️ Kinder-Profil (bis FSK " + maxFskKids + "): " + hiddenTotal + " Treffer ausgeblendet (FSK 16/18 oder FSK ?)."
                  }),
                  tpElClient("button", {
                    type: "button",
                    className: "btn",
                    style: "min-height:44px",
                    text: "🔐 PIN eingeben & zum Standard-Profil wechseln",
                    onClick: () => {
                      if (typeof window.openHouseholdProfilePinModalClient === "function") {
                        window.openHouseholdProfilePinModalClient({
                          mode: "unlock_standard",
                          onUnlocked: () => runSearch(false, q, scope, false, 1)
                        });
                      }
                    }
                  })
                ])
              ]);
              root.replaceChildren(kidsNotice);
            } else {
              tpMountSafeTemplateClient(root, '<div class="section"><div id="floatingFilterMount">' + buildFloatingFilterBarHtml() + '</div><div class="panel-box"><div class="section-title">⚠️ Keine Treffer wegen aktiver Filter (' + res.filteredOutCount + ' ausgeblendet)</div><button type="button" class="btn red" onclick="runSearch(true)">🔓 Filter temporär deaktivieren (Alle ' + res.filteredOutCount + ' zeigen)</button></div></div>');
            }
            if (typeof syncHeroExpandedBodyClass === "function") syncHeroExpandedBodyClass();
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
            if (jumpToResults && typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            syncSmartPageIndicatorDomClient();
            return;
          }
          state.items = mergedSearchItems;
          const serverTotalPages = rawServerItems.length > 0 ? Math.max(1, Number(res?.totalPages) || 1) : 0;
          const serverTotalResults = rawServerItems.length > 0 ? Math.max(rawServerItems.length, Number(res?.totalResults) || rawServerItems.length) : 0;
          state.totalPages = Math.max(1, serverTotalPages, Number(v1SearchPage.totalPages) || 1);
          state.totalResults = Math.max(state.items.length, serverTotalResults, Number(v1SearchPage.totalResults) || 0);
          state.hasMorePages = Boolean((rawServerItems.length > 0 && res?.hasMore) || v1SearchPage.hasMore || (pageNum < state.totalPages));
          const fullTypoSugg = typeof window.resolveSearchTypoSuggestionClient === "function"
            ? window.resolveSearchTypoSuggestionClient(q, {
                items: mergedSearchItems,
                persons: state.searchMatchedPersons,
                collections: state.searchMatchedCollections,
                universes: state.searchMatchedUniverses,
                studios: state.searchMatchedStudios,
                totalResults: state.totalResults
              })
            : null;
          state._searchTypoSuggestion = fullTypoSugg ? String(fullTypoSugg.suggestedQuery || "") : "";
          if (typeof window.updateSearchInstantHitCountClient === "function") {
            window.updateSearchInstantHitCountClient(state.totalResults, true);
          }
          document.body.classList.remove("search-active-dim");

          const detectedEntityCount =
            state.searchMatchedCollections.length +
            state.searchMatchedUniverses.length +
            state.searchMatchedPersons.length +
            state.searchMatchedStudios.length;

          if (state.items.length >= 2) {
            rebuildHeroSlides(state.items);
            const isHeroEffHiddenSearch = typeof isHeroEffectivelyHiddenClient === "function"
              ? isHeroEffectivelyHiddenClient()
              : Boolean(state.heroHidden);
            heroCurtainScrolledToCatalog = pageNum > 1 || Boolean(isHeroEffHiddenSearch);
            if (!heroCurtainScrolledToCatalog) {
              document.body.classList.remove("hero-scrolled-past", "page-scrolled");
              if ((window.scrollY || window.pageYOffset || 0) !== 0) {
                window.scrollTo(0, 0);
              }
            }
          } else {
            state.heroSlides = [];
            heroCurtainScrolledToCatalog = true;
          }

          renderDiscover("🔍 Suchergebnisse: " + q);

          // Exakt 1 Suchtreffer (ohne zusätzliche Entitäten) -> direkt Detailseite öffnen (Suchansicht bleibt für Zurück im Hintergrund)
          if (pageNum === 1 && state.items.length === 1 && detectedEntityCount === 0) {
            const onlyItem = state.items[0];
            if (onlyItem && onlyItem.id) {
              const onlyType = typeof resolveHeroSlideTypeCodeClient === "function"
                ? resolveHeroSlideTypeCodeClient(onlyItem)
                : ((onlyItem.media_type === "tv" || onlyItem.media_type === "s" || onlyItem.typeCode === "s" || onlyItem.type === "series" || onlyItem.type === "tv" || (onlyItem.first_air_date && !onlyItem.release_date)) ? "s" : "m");
              if (typeof openDetails === "function") {
                openDetails(onlyType, onlyItem.id);
              }
              return;
            }
          }

          if (jumpToResults) {
            if (!heroCurtainScrolledToCatalog && typeof isHeroStageAvailableForCurrentViewClient === "function" && isHeroStageAvailableForCurrentViewClient()) {
              const heroPlayBtn = document.getElementById("heroBtnPlay");
              const heroFocusTarget = (heroPlayBtn && heroPlayBtn.style.display !== "none" ? heroPlayBtn : null) || document.getElementById("heroBtnTrailer") || document.getElementById("heroBtnDetails");
              if (heroFocusTarget && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                jumpSpatialFocus(heroFocusTarget, false);
              }
            } else if (typeof focusFirstResultCard === "function") {
              focusFirstResultCard(false);
            }
          }
        };

        let showedSearchBusy = false;
        const activeQualitySearch = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(state && state.settings)
          : ((state && state.settings && state.settings.quickFilter4k) ? "4k" : "");
        const sSrch = (!bypass && state && state.settings && state.settings.filtersActive !== false) ? state.settings : null;
        const hasProviderOrStudioSearchFilter = Boolean(
          sSrch && (
            (Array.isArray(sSrch.includedPlatforms) && sSrch.includedPlatforms.length > 0) ||
            (Array.isArray(sSrch.excludedPlatforms) && sSrch.excludedPlatforms.length > 0) ||
            (Array.isArray(sSrch.includedStudios) && sSrch.includedStudios.length > 0) ||
            (Array.isArray(sSrch.excludedStudios) && sSrch.excludedStudios.length > 0)
          )
        );
        const hasLocalTmdbSearch = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        try {
          const v1SearchPage = getV1SearchPageClient();
          const isOfflineZeroWorkerSearch = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );

          // SIMULTAN-SUCHE MIT ANBIETER/STUDIO (z. B. Netflix + Suche, VIP + Disney+ + Suche) + Fallback:
          if (hasProviderOrStudioSearchFilter && hasLocalTmdbSearch && typeof fetchLocalTmdbSearchFallbackClient === "function") {
            setBusyState(true, '🔍 Suche "' + q + '" inkl. Streaming-Anbieter & Filter...');
            showedSearchBusy = true;
            try {
              const localTmdbProvRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", pageNum, {
                applyUserFilters: true,
                bypassFilters: Boolean(bypass),
                sort: state.sort
              });
              if (myReqSeq !== catalogViewReqSeq) return;
              if (localTmdbProvRes && localTmdbProvRes.ok !== false && (Array.isArray(localTmdbProvRes.items) && localTmdbProvRes.items.length > 0 || v1SearchPage.totalResults === 0)) {
                renderSearchOutcomeClient(localTmdbProvRes, v1SearchPage);
                return;
              }
            } catch (_provSearchErr) {}
          }

          // ZERO-LEAK-DATENSCHUTZ: Ohne Anbieter/Studio-Filter wird bei lokalem Katalog sofort lokal gesucht (mit TMDB-Fallback bei 0 lokalen Treffern, wenn nicht nur VIP/Qualität/DE)
          const hasStrictLocalCatalogSearch = Boolean(
            !hasProviderOrStudioSearchFilter && (
              typeof isStrictLocalCatalogSearchActiveClient === "function"
                ? isStrictLocalCatalogSearchActiveClient()
                : (localV1SearchCatalogCount > 0)
            )
          );
          if (hasStrictLocalCatalogSearch) {
            const hasExplicitQualityOrDeSrch = Boolean(activeQualitySearch || (state && state.settings && state.settings.quickFilterDe));
            if (v1SearchPage.totalResults === 0 && !hasExplicitQualityOrDeSrch && hasLocalTmdbSearch && typeof fetchLocalTmdbSearchFallbackClient === "function") {
              try {
                const tmdbFallbackRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", pageNum, {
                  applyUserFilters: true,
                  bypassFilters: Boolean(bypass),
                  ignoreOnlyVip: Boolean(isOnlyVipSearch),
                  sort: state.sort
                });
                if (myReqSeq !== catalogViewReqSeq) return;
                if (tmdbFallbackRes && tmdbFallbackRes.ok !== false && Array.isArray(tmdbFallbackRes.items) && tmdbFallbackRes.items.length > 0) {
                  const canShowVipFallbackLabel = Boolean(isOnlyVipSearch && typeof isCurrentUserVip === "function" && isCurrentUserVip());
                  const enrichedFallbackRes = canShowVipFallbackLabel
                    ? { ...tmdbFallbackRes, _providerFallbackUsed: true, _providerFallbackLabel: "deinem VIP-Katalog" }
                    : tmdbFallbackRes;
                  renderSearchOutcomeClient(enrichedFallbackRes, v1SearchPage);
                  return;
                }
              } catch (_fbZeroErr) {}
            }
            state._v1OnlySearchMode = true;
            renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, v1SearchPage);
            return;
          }
          // Zero-Knowledge-Vorrang bei VIP-Streams-Suche ohne Anbieter/Studio (+ TMDB-Fallback bei 0 VIP-Treffern)
          if (isOnlyVipSearch && !hasProviderOrStudioSearchFilter && localV1SearchCatalogCount > 0) {
            const hasExplicitQualityOrDeVip = Boolean(activeQualitySearch || (state && state.settings && state.settings.quickFilterDe));
            if (v1SearchPage.totalResults === 0 && !hasExplicitQualityOrDeVip && hasLocalTmdbSearch && typeof fetchLocalTmdbSearchFallbackClient === "function") {
              try {
                const vipZeroFallbackRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", pageNum, {
                  applyUserFilters: true,
                  bypassFilters: Boolean(bypass),
                  ignoreOnlyVip: true,
                  sort: state.sort
                });
                if (myReqSeq !== catalogViewReqSeq) return;
                if (vipZeroFallbackRes && vipZeroFallbackRes.ok !== false && Array.isArray(vipZeroFallbackRes.items) && vipZeroFallbackRes.items.length > 0) {
                  const canLabelVipZeroFb = Boolean(typeof isCurrentUserVip === "function" && isCurrentUserVip());
                  renderSearchOutcomeClient(canLabelVipZeroFb ? {
                    ...vipZeroFallbackRes,
                    _providerFallbackUsed: true,
                    _providerFallbackLabel: "deinem VIP-Katalog"
                  } : vipZeroFallbackRes, v1SearchPage);
                  return;
                }
              } catch (_vipFbErr) {}
            }
            state._v1OnlySearchMode = true;
            renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, v1SearchPage);
            return;
          }
          if (isOnlyVipSearch && localV1SearchCatalogCount === 0 && (isOfflineZeroWorkerSearch || window._tpLastWorkerOffline === true || !isLegacyServerVipSearch)) {
            state._v1OnlySearchMode = true;
            renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, v1SearchPage);
            return;
          }
          const useDirectLocalSearch = Boolean(
            !isOnlyVipSearch &&
            typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
            shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })
          );
          if (isOfflineZeroWorkerSearch || useDirectLocalSearch) {
            if (hasLocalTmdbSearch && typeof fetchLocalTmdbSearchFallbackClient === "function") {
              setBusyState(true, '🔍 Suche "' + q + '" direkt über lokalen TMDB-Key...');
              showedSearchBusy = true;
              try {
                const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", pageNum, { applyUserFilters: true, bypassFilters: Boolean(bypass), sort: state.sort });
                if (myReqSeq !== catalogViewReqSeq) return;
                if (localRes && localRes.ok !== false) {
                  renderSearchOutcomeClient(localRes, v1SearchPage);
                  return;
                }
              } catch (_localSearchErr) {}
            }
            if (isOfflineZeroWorkerSearch) {
              state._v1OnlySearchMode = true;
              renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, v1SearchPage);
              if (!isOnlyVipSearch && !hasLocalTmdbSearch && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
                maybePromptLocalTmdbFallbackModalClient({
                  reason: "offline",
                  onSaved: () => runSearch(bypass, q, state.searchScope, jumpToResults, pageNum)
                });
              }
              return;
            }
          }
          if (!hasLocalTmdbSearch && (state._v1OnlyDiscoverMode || (pageNum > 1 && state._v1OnlySearchMode)) && v1SearchPage.totalResults > 0) {
            renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, v1SearchPage);
            return;
          }
          if (!isInstantSearchCache) {
            const existingGrid = document.getElementById("resultsGridContainer");
            if (existingGrid) {
              tpMountSafeTemplateClient(existingGrid, buildSkeletonCardsHtml());
            }
            setBusyState(true, '🔍 Suche nach "' + q + '"' + (pageNum > 1 ? (' (Seite ' + pageNum + ')') : '') + '...');
            showedSearchBusy = true;
          }
          const res = await apiFetchJson(searchUrl, catalogSignal ? { signal: catalogSignal } : {});
          if (myReqSeq !== catalogViewReqSeq) return;
          if (window._tpLastWorkerOffline === true) {
            window._tpLastWorkerOffline = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            if (typeof rerenderMountedLocalTmdbCardsClient === "function") rerenderMountedLocalTmdbCardsClient();
          }
          renderSearchOutcomeClient(res, v1SearchPage);
        } catch (err) {
          if (err && err.name === "AbortError") return;
          if (myReqSeq !== catalogViewReqSeq) return;
          const offlineSearchPage = getV1SearchPageClient();
          const errMsgStr = String(err?.message || "");
          const errStatusNum = Number(err?.httpStatus || 0);
          const isMissingTmdbErr = /tmdb_api_key|kein tmdb|no tmdb/i.test(errMsgStr);
          if (isMissingTmdbErr) {
            window._tpServerTmdbConfigState = { fetched: true, tmdb_configured: false };
          } else if (errStatusNum === 0 || errStatusNum >= 502) {
            window._tpLastWorkerOffline = true;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            if (typeof rerenderMountedLocalTmdbCardsClient === "function") rerenderMountedLocalTmdbCardsClient();
          }
          if (!isOnlyVipSearch && hasLocalTmdbSearch && typeof fetchLocalTmdbSearchFallbackClient === "function") {
            try {
              const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", pageNum, { applyUserFilters: true, bypassFilters: Boolean(bypass), sort: state.sort });
              if (myReqSeq !== catalogViewReqSeq) return;
              if (localRes && localRes.ok !== false) {
                renderSearchOutcomeClient(localRes, offlineSearchPage);
                return;
              }
            } catch (_localSearchCatchErr) {}
          }
          if (isOnlyVipSearch || offlineSearchPage.items.length > 0 || (window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function" && window.TelePortCatalog.getAllCatalogItems().length > 0)) {
            state._v1OnlySearchMode = true;
            renderSearchOutcomeClient({ ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false }, offlineSearchPage);
            if (!isOnlyVipSearch && !hasLocalTmdbSearch && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
              maybePromptLocalTmdbFallbackModalClient({
                reason: isMissingTmdbErr ? "server_missing" : "offline",
                onSaved: () => runSearch(bypass, q, state.searchScope, jumpToResults, pageNum)
              });
            }
            return;
          }
          state.heroSlides = [];
          if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
          tpMountSafeTemplateClient(root, '<div class="section"><div class="panel-box"><div class="section-title">⚠️ Fehler bei der Suche</div><p style="font-size:12px;color:var(--text-muted);margin-bottom:8px">' + esc(err.message) + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="runSearch(false,\\'' + escJs(q) + '\\')">🔄 Erneut versuchen</button>' + (!hasLocalTmdbSearch ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'' + (isMissingTmdbErr ? 'server_missing' : 'offline') + '\\',onSaved:function(){runSearch(false,\\'' + escJs(q) + '\\');}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div></div>');
          if (typeof syncHeroExpandedBodyClass === "function") syncHeroExpandedBodyClass();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
          if (typeof syncSmartPageIndicatorDomClient === "function") syncSmartPageIndicatorDomClient(false);
          if (!hasLocalTmdbSearch && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
            maybePromptLocalTmdbFallbackModalClient({
              reason: isMissingTmdbErr ? "server_missing" : "offline",
              onSaved: () => runSearch(bypass, q, state.searchScope, jumpToResults, pageNum)
            });
          }
        } finally {
          if (myReqSeq === catalogViewReqSeq) {
            document.body.classList.remove("search-active-dim");
            if (showedSearchBusy) setBusyState(false);
          }
        }
      }

      // Direkt-Seitenwahl (#17) für Discover & Suche (inkl. Übergang zum Katalog & Vorladen der gewählten Seite)
      async function jumpToPage(targetPage) {
        const p = Math.max(1, Math.min(Number(state.totalPages) || 1, Number(targetPage) || 1));
        if (state.loadingMore) return;
        if (document.getElementById("customDialogRoot")?.firstElementChild && typeof closePageJumpModalClient === "function") {
          closePageJumpModalClient();
        }
        const keepBypass = Boolean(state.bypassFilters);
        const navPromise = (state.isSearchMode && state.searchQuery)
          ? runSearch(keepBypass, state.searchQuery, state.searchScope, true, p)
          : loadDiscover(state.type, state.genreId, state.mode, state.sort, keepBypass, true, p);
        const myJumpReqSeq = catalogViewReqSeq;
        await navPromise;
        if (myJumpReqSeq !== catalogViewReqSeq) return;
        if (typeof isHeroScrollCouplingActiveClient === "function" && isHeroScrollCouplingActiveClient() && !heroCurtainScrolledToCatalog) {
          if (typeof animateHeroCatalogSnapScrollClient === "function") {
            animateHeroCatalogSnapScrollClient(100, { bounceLock: false });
          } else {
            heroCurtainScrolledToCatalog = true;
          }
        }
        unlockCatalogCoversLoadingClient(false);
        preloadCatalogPageCoversClient(p);
        syncSmartPageIndicatorDomClient(true);
      }

      function formatVipAddedMetaClient(rawTs, latestEpLabel) {
        const n = Number(rawTs || 0);
        if (!Number.isFinite(n) || n <= 0) {
          return latestEpLabel ? { shortLabel: "Neu · " + String(latestEpLabel), fullTitle: "Zuletzt hinzugefügt: " + String(latestEpLabel) } : null;
        }
        const tsMs = n < 1e12 ? n * 1000 : n;
        const nowMs = Date.now();
        const diffMs = Math.max(0, nowMs - tsMs);
        const dt = new Date(tsMs);
        if (Number.isNaN(dt.getTime())) return null;
        const pad2 = (v) => String(v).padStart(2, "0");
        const fullTitle = "Neu in VIP: " + pad2(dt.getDate()) + "." + pad2(dt.getMonth() + 1) + "." + dt.getFullYear() + ", " + pad2(dt.getHours()) + ":" + pad2(dt.getMinutes()) + " Uhr" + (latestEpLabel ? (" (" + String(latestEpLabel) + ")") : "");

        let rel = "";
        if (diffMs < 45 * 60 * 1000) {
          rel = "Gerade neu";
        } else if (diffMs < 24 * 60 * 60 * 1000) {
          const hrs = Math.max(1, Math.floor(diffMs / (60 * 60 * 1000)));
          rel = "Vor " + hrs + " Std.";
        } else {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          const dayDiff = Math.floor((todayStart.getTime() - new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime()) / (24 * 60 * 60 * 1000));
          if (dayDiff === 1) {
            rel = "Gestern";
          } else if (dayDiff > 1 && dayDiff < 7) {
            rel = "Vor " + dayDiff + " T.";
          } else if (dt.getFullYear() === todayStart.getFullYear()) {
            rel = pad2(dt.getDate()) + "." + pad2(dt.getMonth() + 1) + ".";
          } else {
            rel = pad2(dt.getDate()) + "." + pad2(dt.getMonth() + 1) + "." + String(dt.getFullYear()).slice(-2);
          }
        }
        const epTxt = latestEpLabel ? String(latestEpLabel).trim() : "";
        return {
          shortLabel: epTxt ? (epTxt + " · " + rel) : ("Neu · " + rel),
          fullTitle
        };
      }

      // Einzelne Katalog-Karte als HTML: Freies Poster, ruhige Titel-/Info-Zeile darunter & Datenattribute für die Fokus-Info-Zeile
      function buildCatalogCardHtmlClient(it, idx, opts = {}) {
        const showTop10Ranks = Boolean(opts.showTop10Ranks);
        const isMixedMediaView = Boolean(opts.isMixedMediaView);
        const vipDotAllowed = opts.vipDotAllowed !== undefined
          ? Boolean(opts.vipDotAllowed)
          : (typeof canDisplayVipGreenDotClient === "function" ? canDisplayVipGreenDotClient() : isCurrentUserVip());
        const vipAllowed = opts.vipAllowed !== undefined ? Boolean(opts.vipAllowed) : isCurrentUserVip();
        const isVipCatalogView = Boolean(vipAllowed && state && state.settings && state.settings.onlyVipStreams);
        const defaultPageNum = Math.max(1, Number(opts.pageNum || it._pageNum || state.page || 1));
        const itemPageNum = Math.max(1, Number(it._pageNum) || defaultPageNum);
        const tc = typeof resolveHeroSlideTypeCodeClient === "function"
          ? resolveHeroSlideTypeCodeClient(it)
          : ((it.media_type === "tv" || it.media_type === "s" || it.typeCode === "s" || (it.first_air_date && !it.release_date))
            ? "s"
            : ((it.media_type === "movie" || it.media_type === "m" || it.typeCode === "m") ? "m" : state.type));
        const cardKey = tc + "_" + it.id;
        const isCardSaved = typeof isMediaSavedInWatchlistClient === "function"
          ? isMediaSavedInWatchlistClient(tc, it.id)
          : savedKeysSet.has(cardKey);
        const rankHtml = (showTop10Ranks && idx < 10) ? ('<span class="card-rank-badge">#' + (idx + 1) + '</span>') : "";
        const vipQualityText = (vipDotAllowed && it.vipQuality) ? String(it.vipQuality) : "";
        const vipQualityHtml = vipQualityText
          ? ('<span class="card-vip-dot" title="VIP-Stream verfügbar: ' + esc(vipQualityText) + '"></span>')
          : "";
        const vipAddedMeta = isVipCatalogView ? formatVipAddedMetaClient(it.latest_stream_at, it.latest_episode_label) : null;
        const vipAddedHtml = vipAddedMeta
          ? ('<div class="card-vip-added-line" title="' + esc(vipAddedMeta.fullTitle) + '">' + esc(vipAddedMeta.shortLabel) + '</div>')
          : "";
        const itemTitleSafe = esc(it.title || it.name || "");
        const isTvGridPoster = opts.isTvGridPoster !== undefined
          ? Boolean(opts.isTvGridPoster)
          : (Boolean(document.body && document.body.getAttribute("data-device") === "tv") && Number((typeof uiScale !== "undefined" && uiScale && uiScale.cover) || 100) <= 135);
        const isLiteMobilePoster = Boolean(
          typeof isTeleportLitePerfClient === "function" &&
          isTeleportLitePerfClient() &&
          (window.innerWidth || 1024) <= 768 &&
          Number((typeof uiScale !== "undefined" && uiScale && uiScale.cover) || 100) <= 115
        );
        const gridPosterSize = (isTvGridPoster || isLiteMobilePoster) ? "w185" : "w342";
        const rawCardPoster = typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(it) : (it.poster_path || it.poster || it.poster_url || it.external_poster_url || "");
        const resolvedCardPoster = resolveTmdbImageUrl(rawCardPoster, gridPosterSize);
        const rawFallbackCard = it.external_poster_url || (typeof pickTmdbBackdropRawClient === "function" ? pickTmdbBackdropRawClient(it) : (it.backdrop_path || it.backdrop || it.backdrop_url || ""));
        const fallbackCardCover = resolveTmdbImageUrl(rawFallbackCard, isLiteMobilePoster ? "w185" : "w342");
        const yrStr = esc((it.release_date || it.first_air_date || "").slice(0, 4) || "–");
        const ratStr = it.vote_average ? Number(it.vote_average).toFixed(1) : "–";
        const mediaLabel = tc === "s" ? "Serie" : "Film";
        const isCoverMissing = !resolvedCardPoster;
        const effectivePosterSrc = resolvedCardPoster
          ? esc(resolvedCardPoster)
          : (typeof buildPosterFallbackSvg === "function" ? buildPosterFallbackSvg(it.title || it.name || "", tc === "s", (it.release_date || it.first_air_date || "").slice(0, 4)) : LAZY_POSTER_FALLBACK_SVG);
        const mixedSuffixHtml = isMixedMediaView ? ('<span class="card-sub-dot">·</span><span>' + mediaLabel + '</span>') : "";
        let cardCwBarHtml = "";
        try {
          const cwPct = typeof getLocalCardProgressPercentClient === "function"
            ? getLocalCardProgressPercentClient(tc, it.id)
            : 0;
          if (cwPct >= 96) {
            cardCwBarHtml = '<div class="card-cw-microbar is-done" aria-hidden="true"><div class="card-cw-microbar-fill" style="width:100%"></div></div>';
          } else if (cwPct > 2) {
            cardCwBarHtml = '<div class="card-cw-microbar" aria-hidden="true"><div class="card-cw-microbar-fill" style="width:' + Math.min(100, Math.round(cwPct)) + '%"></div></div>';
          }
        } catch (_cwpErr) {}
        const isHighPrioGridCard = idx < 4 && (typeof isHeroEffectivelyHiddenClient === "function" && isHeroEffectivelyHiddenClient());

        return '<div class="card' + (isCardSaved ? " card-saved" : "") + '" tabindex="0" data-card-key="' + esc(cardKey) + '" data-card-type="' + tc + '" data-card-id="' + it.id + '" data-card-title="' + itemTitleSafe + '" data-card-year="' + yrStr + '" data-card-rating="' + esc(ratStr) + '" data-card-vip="' + esc(vipQualityText) + '" data-card-saved="' + (isCardSaved ? "1" : "0") + '" data-card-media-label="' + mediaLabel + '" data-page-num="' + itemPageNum + '" onclick="openDetails(\\'' + tc + '\\',' + it.id + ')">' +
          '<div class="card-poster-wrap">' +
            '<div class="card-top-left-stack">' +
              rankHtml +
              vipQualityHtml +
            '</div>' +
            '<button type="button" class="card-quick-save ' + (isCardSaved ? "saved" : "") + '" onclick="quickToggleCardWishlist(event,\\'' + tc + '\\',' + it.id + ')" aria-label="' + (isCardSaved ? "Aus Merkliste entfernen" : "In Merkliste speichern") + '" title="' + (isCardSaved ? "In deiner Merkliste gespeichert (Tipp oder gedrückt halten zum Entfernen)" : "In Merkliste speichern (Tipp oder Karte gedrückt halten)") + '">' + (isCardSaved ? "✓" : "🔖") + '</button>' +
            '<button type="button" class="card-hover-play-btn" onclick="playInstantTrailerFromCard(event,\\'' + tc + '\\',' + it.id + ')" aria-label="Trailer abspielen" title="Instant-Trailer abspielen">' +
              '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.2 2.6a.9.9 0 0 1 1.37-.77l8.2 5.4a.9.9 0 0 1 0 1.54l-8.2 5.4A.9.9 0 0 1 4.2 13.4V2.6z"/></svg>' +
            '</button>' +
            '<img class="lazy-cover-img is-loaded" src="' + effectivePosterSrc + '" width="200" height="300" loading="' + (isHighPrioGridCard ? "eager" : "lazy") + '" decoding="async" referrerpolicy="no-referrer" onerror="healBrokenCoverImageClient(this,\\'error\\')" data-cover-key="' + esc(cardKey) + '" data-cover-type="' + tc + '" data-cover-id="' + it.id + '" data-cover-title="' + itemTitleSafe + '" data-cover-year="' + yrStr + '"' + (fallbackCardCover && fallbackCardCover !== resolvedCardPoster ? (' data-fallback-src="' + esc(fallbackCardCover) + '"') : '') + (isCoverMissing ? ' data-cover-missing="1"' : '') + ' data-page-num="' + itemPageNum + '"' + (isHighPrioGridCard ? ' fetchpriority="high"' : '') + ' draggable="false" oncontextmenu="return false;" alt="' + itemTitleSafe + '" />' +
            cardCwBarHtml +
          '</div>' +
          '<div class="card-body">' +
            '<div class="card-title"><span class="card-title-text">' + itemTitleSafe + '</span></div>' +
            '<div class="card-sub">' +
              '<span class="card-sub-meta"><span class="card-sub-rating">★ ' + ratStr + '</span><span class="card-sub-dot">·</span><span>' + yrStr + '</span>' + mixedSuffixHtml + '</span>' +
            '</div>' +
            vipAddedHtml +
          '</div>' +
        '</div>';
      }

      // Endlos-Scrollen / „Mehr laden“-Pagination für Entdecken- & Such-Grid (nahtloses Anhängen ohne DOM-Reset!)
      async function loadMoreResults(isAutoScroll = false) {
        if (state.loadingMore || !state.hasMorePages) return;
        if (isAutoScroll && Date.now() < (window._tpLoadMoreAutoCooldownUntil || 0)) return;
        if (!isAutoScroll) window._tpLoadMoreAutoCooldownUntil = 0;
        const myReqSeq = catalogViewReqSeq;
        const nextPage = (Number(state.page) || 1) + 1;
        state.loadingMore = true;
        const statusLbl = document.getElementById("infiniteScrollStatusLabel");
        if (statusLbl) {
          tpMountSafeTemplateClient(statusLbl, '<span class="ui-inline">' + uiIcoClient("clock", "ui-ico-xs") + 'Lade Seite ' + nextPage + ' von ' + Math.max(nextPage, Number(state.totalPages) || 1) + ' automatisch nach…</span>');
        }
        const gridEl = document.getElementById("resultsGridContainer");
        if (gridEl && !isAutoScroll) {
          const loadWrap = gridEl.querySelector(".load-more-wrap");
          if (loadWrap && loadWrap.parentNode) {
            loadWrap.parentNode.insertBefore(tpBuildSafeFragmentFromTrustedTemplateClient(buildSkeletonCardsHtml(6)), loadWrap);
          }
        }
        if (!isAutoScroll) {
          setBusyState(true, "Lade Seite " + nextPage + " nach...");
        }
        try {
          let res = null;
          const isSearchNow = Boolean(state.isSearchMode && state.searchQuery);
          const isOnlyVipMore = Boolean(!state.bypassFilters && state.settings && state.settings.onlyVipStreams);
          const onlyVipMoreParam = isOnlyVipMore ? "&onlyVip=1" : "";
          const localV1MoreCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
          const emptyV1MorePage = { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum: nextPage, pageSize: TELEPORT_V1_PAGE_SIZE };
          let _cachedV1NextPage = null;
          const getV1NextPageLazy = () => {
            if (_cachedV1NextPage) return _cachedV1NextPage;
            _cachedV1NextPage = isSearchNow
              ? getPaginatedTelePortV1SearchPageClient(state.searchQuery, state.searchScope || "all", state.sort, Boolean(state.bypassFilters), nextPage, TELEPORT_V1_PAGE_SIZE, { onlyPlayableSources: isOnlyVipMore })
              : (!state.currentCompanyId
                  ? getPaginatedTelePortV1DiscoverPageClient(state.type, state.genreId, state.sort, Boolean(state.bypassFilters), nextPage, TELEPORT_V1_PAGE_SIZE, { onlyPlayableSources: isOnlyVipMore })
                  : emptyV1MorePage);
            return _cachedV1NextPage;
          };
          const isOfflineZeroWorkerMore = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline
          );
          const hasLocalTmdbMore = Boolean(!isOnlyVipMore && typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
          const useDirectLocalMore = Boolean(
            !isOnlyVipMore &&
            typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
            shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })
          );
          const fetchLocalMorePage = async () => {
            if (!hasLocalTmdbMore || isOnlyVipMore) return null;
            if (isSearchNow && typeof fetchLocalTmdbSearchFallbackClient === "function") {
              return await fetchLocalTmdbSearchFallbackClient(state.searchQuery, state.searchScope || "all", nextPage, { applyUserFilters: true, bypassFilters: Boolean(state.bypassFilters), sort: state.sort });
            }
            if (!isSearchNow && typeof fetchLocalTmdbDiscoverFallbackClient === "function") {
              return await fetchLocalTmdbDiscoverFallbackClient(state.type, state.genreId, state.mode, state.sort, nextPage, state.currentCompanyId, Boolean(state.bypassFilters));
            }
            return null;
          };
          const hasStrictLocalCatalogMore = Boolean(
            isSearchNow && (
              typeof isStrictLocalCatalogSearchActiveClient === "function"
                ? isStrictLocalCatalogSearchActiveClient()
                : (localV1MoreCount > 0)
            )
          );
          const activeQualityMore = typeof getActiveQuickQualityClient === "function"
            ? getActiveQuickQualityClient(state && state.settings)
            : ((state && state.settings && state.settings.quickFilter4k) ? "4k" : "");
          const hasLocalQuickFilterMore = Boolean(
            !state.bypassFilters && state.settings && (Boolean(activeQualityMore) || state.settings.quickFilterDe)
          );
          const sMore = (!state.bypassFilters && state.settings && state.settings.filtersActive !== false) ? state.settings : null;
          const hasTmdbProviderMore = Boolean(
            sMore && (
              (Array.isArray(sMore.includedPlatforms) && sMore.includedPlatforms.length > 0) ||
              (Array.isArray(sMore.excludedPlatforms) && sMore.excludedPlatforms.length > 0) ||
              (Array.isArray(sMore.includedStudios) && sMore.includedStudios.length > 0) ||
              (Array.isArray(sMore.excludedStudios) && sMore.excludedStudios.length > 0)
            )
          );
          const isIntersectionMore = Boolean(!isSearchNow && (isOnlyVipMore || hasLocalQuickFilterMore) && hasTmdbProviderMore && Number(state._tmdbIntersectNextPage || 0) > 1);
          if (isIntersectionMore && typeof fetchLocalTmdbDiscoverIntersectedWithV1Client === "function" && typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient()) {
            const interMore = await fetchLocalTmdbDiscoverIntersectedWithV1Client(
              state.type,
              state.genreId,
              state.mode,
              state.sort,
              Number(state._tmdbIntersectNextPage || nextPage),
              state.currentCompanyId,
              Boolean(state.bypassFilters),
              {
                requireVip: true,
                quality: activeQualityMore,
                onlyDe: Boolean(state.settings && state.settings.quickFilterDe)
              }
            ).catch(() => null);
            if (myReqSeq !== catalogViewReqSeq) return;
            if (interMore && interMore.ok !== false) {
              state._tmdbIntersectNextPage = Number(interMore._nextScanUiPage || (Number(state._tmdbIntersectNextPage || nextPage) + 1));
              res = interMore;
            }
          }
          const isV1PrimaryMoreMode = Boolean(
            !isIntersectionMore && (
              (hasStrictLocalCatalogMore && !hasTmdbProviderMore) ||
              ((isOnlyVipMore || hasLocalQuickFilterMore) && !hasTmdbProviderMore && localV1MoreCount > 0 && !state.currentCompanyId) ||
              (isSearchNow ? state._v1OnlySearchMode : (state._v1OnlyDiscoverMode && !state.currentCompanyId))
            )
          );
          const skipServerFetchForV1Only = Boolean(
            isIntersectionMore ||
            (hasStrictLocalCatalogMore && !hasTmdbProviderMore) ||
            ((isOnlyVipMore || hasLocalQuickFilterMore) && !hasTmdbProviderMore && localV1MoreCount > 0 && !state.currentCompanyId) ||
            isOfflineZeroWorkerMore ||
            useDirectLocalMore ||
            ((isSearchNow ? state._v1OnlySearchMode : (state._v1OnlyDiscoverMode && !state.currentCompanyId)) &&
            getV1NextPageLazy().totalResults > 0)
          );
          if (!skipServerFetchForV1Only && !res) {
            const bypassParam = "&bypass=" + (state.bypassFilters ? "1" : "0");
            try {
              if (isSearchNow) {
                res = await apiFetchJson(
                  API_BASE + "/search?q=" + encodeURIComponent(state.searchQuery) +
                  "&scope=" + encodeURIComponent(state.searchScope || "all") +
                  "&sort=" + encodeURIComponent(state.sort) +
                  "&page=" + nextPage +
                  bypassParam +
                  onlyVipMoreParam
                );
              } else {
                const companyQueryParam = state.currentCompanyId ? ("&companyId=" + encodeURIComponent(state.currentCompanyId)) : "";
                res = await apiFetchJson(
                  API_BASE + "/discover?type=" + state.type +
                  "&genreId=" + state.genreId +
                  "&mode=" + state.mode +
                  "&sort=" + state.sort +
                  "&page=" + nextPage +
                  bypassParam +
                  onlyVipMoreParam +
                  companyQueryParam +
                  "&skipSaved=1&skipSettings=1&skipMeta=1"
                );
                const serverMoreEmpty = Boolean(
                  !res ||
                  res.ok === false ||
                  ((!Array.isArray(res.items) || res.items.length === 0) && !(Number(res.rawCount) > 0))
                );
                if (serverMoreEmpty && !isOnlyVipMore && hasLocalTmdbMore) {
                  const localMoreFallback = await fetchLocalMorePage().catch(() => null);
                  if (localMoreFallback && localMoreFallback.ok !== false && Array.isArray(localMoreFallback.items)) {
                    res = localMoreFallback;
                  }
                }
              }
            } catch (fetchErr) {
              const localRes = await fetchLocalMorePage().catch(() => null);
              if (localRes && localRes.ok !== false && Array.isArray(localRes.items) && localRes.items.length > 0) {
                res = localRes;
              } else if (getV1NextPageLazy().items.length === 0) {
                throw fetchErr;
              } else {
                res = { ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false };
              }
            }
          } else if (!res) {
            const localRes = (!hasStrictLocalCatalogMore && !isOnlyVipMore && !hasLocalQuickFilterMore && (isOfflineZeroWorkerMore || useDirectLocalMore)) ? await fetchLocalMorePage().catch(() => null) : null;
            res = (localRes && localRes.ok !== false)
              ? localRes
              : { ok: true, items: [], totalPages: 0, totalResults: 0, hasMore: false };
          }
          // Race-Condition-Schutz: Falls der Nutzer während des Nachladens die Ansicht/Kategorie/Suche gewechselt hat, Antwort verwerfen!
          if (myReqSeq !== catalogViewReqSeq) return;
          const resolveMoreItemTypeCode = (it) => {
            if (typeof resolveHeroSlideTypeCodeClient === "function") {
              return resolveHeroSlideTypeCodeClient(it);
            }
            if (it && (it.media_type === "tv" || it.media_type === "s" || it.typeCode === "s" || (it.first_air_date && !it.release_date))) return "s";
            if (it && (it.media_type === "movie" || it.media_type === "m" || it.typeCode === "m")) return "m";
            return isSearchNow ? "m" : state.type;
          };
          const rawMoreItems = (res && Array.isArray(res.items))
            ? (isOnlyVipMore ? res.items.filter(it => Boolean(it && (it.vipQuality || it.hasVipStreams || it.isTelePortV1Catalog))) : res.items)
            : [];
          const serverIncoming = rawMoreItems.map(it => {
            const base = { ...it, _pageNum: nextPage };
            const tCode = resolveMoreItemTypeCode(base);
            return typeof enrichUiItemWithTelePortV1BadgeClient === "function"
              ? enrichUiItemWithTelePortV1BadgeClient(base, tCode)
              : base;
          });
          // Im normalen TMDB-Discover ("Alle Anbieter" / Streaming-Filter) keine 40 lokalen VIP-Titel pro Scroll-Seite voranschieben!
          const isFromLocalTmdbMore = Boolean(res && res._fromLocalTmdbFallback);
          const isIntersectionMoreRes = Boolean(res && res._isIntersectionResult);
          const useV1ForThisMorePage = Boolean(
            !isIntersectionMoreRes && (
              isV1PrimaryMoreMode ||
              (!isFromLocalTmdbMore && serverIncoming.length === 0 && !(Number(res?.rawCount) > 0))
            )
          );
          const v1NextPage = useV1ForThisMorePage ? getV1NextPageLazy() : emptyV1MorePage;
          const combinedIncoming = useV1ForThisMorePage
            ? [...(Array.isArray(v1NextPage.items) ? v1NextPage.items : []), ...serverIncoming]
            : serverIncoming;
          const safeCombinedIncoming = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(combinedIncoming, state.type)
            : combinedIncoming;
          const existingKeys = new Set(state.items.map(it => resolveMoreItemTypeCode(it) + "_" + it.id));
          const freshItems = safeCombinedIncoming.filter(it => {
            if (!it || !it.id) return false;
            const k = resolveMoreItemTypeCode(it) + "_" + it.id;
            if (existingKeys.has(k)) return false;
            existingKeys.add(k);
            return true;
          }).map(it => ({ ...it, _pageNum: nextPage }));

          const prevCount = state.items.length;
          state.page = nextPage;
          const serverTotPages = serverIncoming.length > 0 ? (Number(res?.totalPages) || 1) : 0;
          state.totalPages = useV1ForThisMorePage
            ? Math.max(nextPage, serverTotPages, Number(v1NextPage.totalPages) || 1)
            : Math.max(nextPage, serverTotPages);
          state.items = [...state.items, ...freshItems];
          const serverTotRes = serverIncoming.length > 0 ? (Number(res?.totalResults) || 0) : 0;
          state.totalResults = useV1ForThisMorePage
            ? Math.max(state.items.length, serverTotRes, Number(v1NextPage.totalResults) || 0, Number(state.totalResults) || 0)
            : Math.max(state.items.length, serverTotRes, Number(state.totalResults) || 0);
          const hasMoreServer = Boolean(res && res.hasMore && serverIncoming.length > 0);
          const kidsActiveMore = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
          state.hasMorePages = Boolean((hasMoreServer || (useV1ForThisMorePage && v1NextPage.hasMore)) && (freshItems.length > 0 || (kidsActiveMore && combinedIncoming.length > 0)) && nextPage < state.totalPages);

          const liveGridEl = document.getElementById("resultsGridContainer");
          if (liveGridEl) {
            liveGridEl.querySelectorAll('[data-skeleton="1"]').forEach(el => el.remove());
            const showTop10Ranks = typeof shouldShowTop10RankBadgesClient === "function"
              ? shouldShowTop10RankBadgesClient()
              : (!state.isSearchMode && state.currentView === "discover" && state.mode === "trend" && !state.currentCompanyId);
            const isMixedMediaView = Boolean(state.isSearchMode || state.currentView === "collection" || state.currentView === "universe" || state.currentView === "person");
            const vipAllowedMore = isCurrentUserVip();
            const vipDotAllowedMore = typeof canDisplayVipGreenDotClient === "function" ? canDisplayVipGreenDotClient() : vipAllowedMore;
            const isTvGridPosterMore = Boolean(document.body && document.body.getAttribute("data-device") === "tv") && Number((typeof uiScale !== "undefined" && uiScale && uiScale.cover) || 100) <= 135;
            const appendedHtml = freshItems.map((it, i) => buildCatalogCardHtmlClient(it, prevCount + i, {
              showTop10Ranks,
              isMixedMediaView,
              vipAllowed: vipAllowedMore,
              vipDotAllowed: vipDotAllowedMore,
              isTvGridPoster: isTvGridPosterMore,
              pageNum: nextPage
            })).join("");

            const sentinelWrap = document.getElementById("infiniteScrollSentinel") || liveGridEl.querySelector(".load-more-wrap");
            if (sentinelWrap && sentinelWrap.parentNode && appendedHtml) {
              sentinelWrap.parentNode.insertBefore(tpBuildSafeFragmentFromTrustedTemplateClient(appendedHtml), sentinelWrap);
            } else if (appendedHtml) {
              tpAppendSafeTemplateClient(liveGridEl, appendedHtml);
            }

            // Treffer-Zähler im Sektions-Header aktualisieren
            const hitsCountEl = document.getElementById("sectionHitsCountLabel");
            if (hitsCountEl) {
              const totPages = Math.max(state.page, Number(state.totalPages) || 1);
              const totalResNum = Math.max(state.items.length, Number(state.totalResults) || state.items.length);
              hitsCountEl.textContent = (totPages > 1 || totalResNum > state.items.length)
                ? (state.items.length + " geladen • " + totalResNum.toLocaleString("de-DE") + " Treffer")
                : (state.items.length + " Treffer");
            }

            // Sentinel-Status aktualisieren
            const nextStatusLbl = document.getElementById("infiniteScrollStatusLabel");
            if (nextStatusLbl) {
              if (state.hasMorePages) {
                tpMountSafeTemplateClient(nextStatusLbl, '<span class="ui-inline">' + uiIcoClient("file", "ui-ico-xs") + 'Seite ' + state.page + ' von ' + state.totalPages + ' geladen</span>');
              } else {
                tpMountSafeTemplateClient(nextStatusLbl, '<span class="ui-inline">' + uiIcoClient("check", "ui-ico-xs") + 'Alle verfügbaren Treffer bis Seite ' + state.page + ' geladen</span>');
              }
            }
            const manualMoreBtn = document.getElementById("manualLoadMoreBtn");
            if (manualMoreBtn) {
              if (state.hasMorePages && state.page < state.totalPages) {
                manualMoreBtn.style.display = "inline-flex";
                tpMountSafeTemplateClient(manualMoreBtn, uiIcoClient("plus", "ui-ico-xs") + "Seite " + (state.page + 1) + " laden");
              } else {
                const wasFocusedMore = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl === manualMoreBtn);
                manualMoreBtn.style.display = "none";
                if (wasFocusedMore) {
                  if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
                  const fallbackBottom = document.getElementById("bottomPageCounterPill");
                  const fallbackCards = liveGridEl ? liveGridEl.querySelectorAll(".card") : [];
                  const fallbackLastCard = fallbackCards.length ? fallbackCards[fallbackCards.length - 1] : null;
                  const nextTarget = (fallbackBottom && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(fallbackBottom)))
                    ? fallbackBottom
                    : fallbackLastCard;
                  if (nextTarget && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                    jumpSpatialFocus(nextTarget, false);
                  } else {
                    if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                    currentSpatialEl = null;
                  }
                }
              }
            }
            const bottomPill = document.getElementById("bottomPageCounterPill");
            if (bottomPill) {
              tpMountSafeTemplateClient(bottomPill, uiIcoClient("target", "ui-ico-xs") + "Seite wählen (" + (state.visibleCatalogPage || state.page) + " / " + state.totalPages + ") ▾");
            }

            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            observeLazyCoversInContainerClient(liveGridEl);
            ensureCatalogPageTrackObserverClient(liveGridEl);
            ensureInfiniteScrollSentinelObserverClient();
            if (catalogCoversUnlocked) {
              preloadCatalogPageCoversClient(nextPage);
            }
            syncSmartPageIndicatorDomClient(false);
            if (typeof window.scheduleTvOffscreenCoverPruneClient === "function") {
              window.scheduleTvOffscreenCoverPruneClient(state.visibleCatalogPage || nextPage);
            }
          } else {
            renderDiscover(state.isSearchMode ? ("Suchergebnisse: " + state.searchQuery) : undefined);
          }
        } catch (e) {
          if (myReqSeq === catalogViewReqSeq) {
            window._tpLoadMoreAutoCooldownUntil = Date.now() + 8000;
            if (gridEl) {
              gridEl.querySelectorAll('[data-skeleton="1"]').forEach(el => el.remove());
            }
            const errStatusLbl = document.getElementById("infiniteScrollStatusLabel");
            if (errStatusLbl) {
              const curMax = Math.max(1, Number(state.page) || 1);
              const totP = Math.max(curMax, Number(state.totalPages) || 1);
              tpMountSafeTemplateClient(errStatusLbl, '<span class="ui-inline">' + uiIcoClient("file", "ui-ico-xs") + 'Seite ' + curMax + ' von ' + totP + ' geladen · Nachladen fehlgeschlagen</span>');
            }
            showHudToast("⚠️ Weitere Ergebnisse konnten nicht geladen werden.");
          }
        } finally {
          if (myReqSeq === catalogViewReqSeq) {
            state.loadingMore = false;
            if (!isAutoScroll) {
              setBusyState(false);
            }
          }
        }
      }

      function renderDirectFilterOptionCard(category, itemValue, displayLabel, isInc, isExc) {
        const stateCls = isInc ? "state-inc" : isExc ? "state-exc" : "";
        const dfBaseId = esc(category + ":" + itemValue);
        const checkSvg = '<svg class="ui-ico" style="width:12px;height:12px;stroke-width:2.6" viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
        const xSvg = '<svg class="ui-ico" style="width:12px;height:12px;stroke-width:2.6" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
        const neutralSvg = '<svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.4" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/></svg>';
        const incBtnHtml = isInc
          ? '<button type="button" class="df-btn inc active is-neutral-on-select" data-df-id="' + dfBaseId + ':inc" onclick="setDirectFilter(\\'' + category + '\\',\\'' + escJs(itemValue) + '\\',\\'neutral\\')" title="Aktiviert – Auswählen setzt auf Neutral (○)" aria-label="Aktiviert – auf Neutral setzen"><span class="df-ico-cur">' + checkSvg + '</span><span class="df-ico-sel">' + neutralSvg + '</span></button>'
          : '<button type="button" class="df-btn inc" data-df-id="' + dfBaseId + ':inc" onclick="setDirectFilter(\\'' + category + '\\',\\'' + escJs(itemValue) + '\\',\\'include\\')" title="Positiv aktivieren (✓)" aria-label="Positiv aktivieren">' + checkSvg + '</button>';
        const excBtnHtml = isExc
          ? '<button type="button" class="df-btn exc active is-neutral-on-select" data-df-id="' + dfBaseId + ':exc" onclick="setDirectFilter(\\'' + category + '\\',\\'' + escJs(itemValue) + '\\',\\'neutral\\')" title="Gesperrt – Auswählen setzt auf Neutral (○)" aria-label="Gesperrt – auf Neutral setzen"><span class="df-ico-cur">' + xSvg + '</span><span class="df-ico-sel">' + neutralSvg + '</span></button>'
          : '<button type="button" class="df-btn exc" data-df-id="' + dfBaseId + ':exc" onclick="setDirectFilter(\\'' + category + '\\',\\'' + escJs(itemValue) + '\\',\\'exclude\\')" title="Negativ ausschließen (✕)" aria-label="Negativ ausschließen">' + xSvg + '</button>';
        return '<div class="direct-filter-card ' + stateCls + '">' +
          '<span class="df-label">' +
            displayLabel +
          '</span>' +
          '<div class="df-actions">' +
            incBtnHtml +
            excBtnHtml +
          '</div>' +
        '</div>';
      }

      function buildFloatingFilterBarHtml() {
        const s = state.settings || {};
        const rawIncPlatforms = Array.isArray(s.includedPlatforms) ? s.includedPlatforms : [];
        const incPlatforms = Array.from(new Set(rawIncPlatforms.map(normalizePlatformIdClient).filter(Boolean)));
        const rawExcPlatforms = Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms : [];
        const excPlatforms = Array.from(new Set(rawExcPlatforms.map(normalizePlatformIdClient).filter(Boolean)));
        const pills = [];

        if (state.lastClosedDetailItem && state.lastClosedDetailItem.id) {
          const lastIt = state.lastClosedDetailItem;
          const shortTitle = String(lastIt.title || "Titel").length > 32
            ? (String(lastIt.title).slice(0, 31) + "…")
            : String(lastIt.title || "Titel");
          pills.push(
            '<button type="button" class="return-last-detail-chip" onclick="reopenLastClosedDetailItemClient()" title="Direkt zurück zu ' + esc(lastIt.title || "Titel") + ' springen">' +
              '<span>↩ Zurück zu: <b>' + esc(shortTitle) + '</b></span>' +
              '<span class="chip-dismiss" onclick="dismissLastClosedDetailItemClient(event)" title="Chip ausblenden">✕</span>' +
            '</button>'
          );
        }

        const pillKeyAttr = ' role="button" tabindex="0" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();this.click();}"';
        if (state.currentCompanyId) {
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="clearStudioView()" title="Aktiver Studio-Filter – Antippen zum Entfernen">' + getStudioIconSvgClient(state.currentCompanyName || "") + '<span>' + esc(state.currentCompanyName || "Studio") + '</span><span>✕</span></span>');
        }

        let headerGenreNameNorm = "";
        if (state.genreId && state.genreId !== "all") {
          const genreMap = (Object.keys(state.genres || {}).length > 0)
            ? state.genres
            : (state.type === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT);
          const gEntry = Object.entries(genreMap).find(([, id]) => String(id) === String(state.genreId));
          const gName = gEntry ? gEntry[0] : "Genre";
          headerGenreNameNorm = String(gName || "").trim().toLowerCase();
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="onSearchGenreSelectChange(\\'all\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getGenreIconSvgClient(gName) + '<span>' + esc(gName) + '</span><span>✕</span></span>');
        }

        (s.includedGenres || []).forEach(g => {
          if (headerGenreNameNorm && String(g || "").trim().toLowerCase() === headerGenreNameNorm) return;
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'genre\\',\\''+escJs(g)+'\\',\\'neutral\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getGenreIconSvgClient(g) + '<span>' + esc(g) + '</span><span>✕</span></span>');
        });
        (s.excludedGenres || []).forEach(g => {
          pills.push('<span class="f-pill exc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'genre\\',\\''+escJs(g)+'\\',\\'neutral\\')" title="Gesperrter Filter – Antippen zum Aufheben">' + getGenreIconSvgClient(g) + '<span>' + esc(g) + '</span><span>✕</span></span>');
        });

        const ownedPlatsForPills = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
        const isMatchingOwnedForPills = Boolean(
          ownedPlatsForPills.length > 0 &&
          typeof arePlatformListsEqualClient === "function" &&
          arePlatformListsEqualClient(incPlatforms, ownedPlatsForPills)
        );
        // Anbieter, ● VIP, Qualität und DE sind bereits direkt in der einzeiligen Hauptleiste (.ff-controls-grid)
        // sichtbar & 1-Klick umschaltbar – daher keine doppelte zweite Pill-Zeile darunter erzeugen (kein Höhen-Springen!).
        if (incPlatforms.length > 1 && !isMatchingOwnedForPills) {
          incPlatforms.forEach(pid => {
            const label = getPlatformDisplayLabelClient(pid);
            pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'platform\\',\\''+escJs(pid)+'\\',\\'neutral\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getPlatformIconSvgClient(pid) + '<span>' + esc(label) + '</span><span>✕</span></span>');
          });
        }
        excPlatforms.forEach(pid => {
          const label = getPlatformDisplayLabelClient(pid);
          pills.push('<span class="f-pill exc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'platform\\',\\''+escJs(pid)+'\\',\\'neutral\\')" title="Gesperrter Filter – Antippen zum Aufheben">' + getPlatformIconSvgClient(pid) + '<span>' + esc(label) + '</span><span>✕</span></span>');
        });

        (s.includedEras || []).forEach(eid => {
          const er = ERA_OPTIONS_CLIENT.find(e => e.id === eid);
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'era\\',\\''+escJs(eid)+'\\',\\'neutral\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getEraIconSvgClient(eid) + '<span>' + esc(er ? er.label : eid) + '</span><span>✕</span></span>');
        });
        (s.excludedEras || []).forEach(eid => {
          const er = ERA_OPTIONS_CLIENT.find(e => e.id === eid);
          pills.push('<span class="f-pill exc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'era\\',\\''+escJs(eid)+'\\',\\'neutral\\')" title="Gesperrter Filter – Antippen zum Aufheben">' + getEraIconSvgClient(eid) + '<span>' + esc(er ? er.label : eid) + '</span><span>✕</span></span>');
        });

        (s.includedStudios || []).forEach(sid => {
          const st = STUDIO_OPTIONS_CLIENT.find(x => x.id === sid);
          const label = st ? st.label : sid;
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'studio\\',\\''+escJs(sid)+'\\',\\'neutral\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getStudioIconSvgClient(sid) + '<span>' + esc(label) + '</span><span>✕</span></span>');
        });
        (s.excludedStudios || []).forEach(sid => {
          const st = STUDIO_OPTIONS_CLIENT.find(x => x.id === sid);
          const label = st ? st.label : sid;
          pills.push('<span class="f-pill exc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'studio\\',\\''+escJs(sid)+'\\',\\'neutral\\')" title="Gesperrter Filter – Antippen zum Aufheben">' + getStudioIconSvgClient(sid) + '<span>' + esc(label) + '</span><span>✕</span></span>');
        });

        (s.includedFsk || []).forEach(f => {
          const dispFsk = typeof formatFskDisplayLabelClient === "function" ? formatFskDisplayLabelClient(f) : f;
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'fsk\\',\\''+escJs(f)+'\\',\\'neutral\\')" title="Aktiver Filter – Antippen zum Entfernen">' + getFskIconSvgClient(f) + '<span>' + esc(dispFsk) + '</span><span>✕</span></span>');
        });
        (s.excludedFsk || []).forEach(f => {
          const dispFsk = typeof formatFskDisplayLabelClient === "function" ? formatFskDisplayLabelClient(f) : f;
          pills.push('<span class="f-pill exc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'fsk\\',\\''+escJs(f)+'\\',\\'neutral\\')" title="Gesperrter Filter – Antippen zum Aufheben">' + getFskIconSvgClient(f) + '<span>' + esc(dispFsk) + '</span><span>✕</span></span>');
        });

        if (s.showUnreleased) {
          pills.push('<span class="f-pill inc"' + pillKeyAttr + ' onclick="setDirectFilter(\\'unreleased\\',\\'\\',\\'toggle\\')" title="Unveröffentlichte wieder ausblenden">' + getFskIconSvgClient("unreleased") + '<span>Unveröffentlicht</span><span>✕</span></span>');
        }
        const activeQuickQuality = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(s)
          : (s.quickFilter4k ? "4k" : "");

        const isColView = state.currentView === "collection" && state.currentCollectionId;
        const isUniView = state.currentView === "universe" && state.currentUniverseId;
        const isPerView = state.currentView === "person" && state.currentPersonId;

        const isDiscoverView = !state.isSearchMode && state.currentView === 'discover';
        const curMode = state.mode || 'trend';
        const curSort = sanitizeSortForCurrentContextClient(state.sort || "default");
        const defaultSortSpec = resolveCatalogDefaultSortSpecClient(curMode);

        const vipCapable = isCurrentUserVip();
        const isVipActive = Boolean(s.onlyVipStreams && vipCapable);
        const hasLocalQuickFilter = Boolean(vipCapable && (activeQuickQuality || s.quickFilterDe));
        const isLocalCatalogOnlyDiscover = typeof isLocalCatalogOnlyDiscoverClient === "function"
          ? isLocalCatalogOnlyDiscoverClient(s)
          : Boolean(isDiscoverView && !state.currentCompanyId && (isVipActive || hasLocalQuickFilter) && incPlatforms.length === 0 && excPlatforms.length === 0);
        const allowAddedSort = Boolean(isVipActive || hasLocalQuickFilter);
        const curScope = state.searchScope || 'all';
        const isNonStreamSearchScope = Boolean(state.isSearchMode && (curScope === 'person' || curScope === 'collection'));
        const hasContextualFilterActive = Boolean(
          (state.genreId && state.genreId !== "all") ||
          state.currentCompanyId ||
          incPlatforms.length > 0 ||
          Boolean(activeQuickQuality) ||
          s.quickFilterDe ||
          (Array.isArray(s.includedGenres) && s.includedGenres.length > 0) ||
          (Array.isArray(s.includedStudios) && s.includedStudios.length > 0) ||
          (Array.isArray(s.includedEras) && s.includedEras.length > 0)
        );
        const showFullSortCriteria = Boolean(
          state.isSearchMode ||
          isVipActive ||
          hasContextualFilterActive ||
          isColView ||
          isUniView ||
          isPerView
        );

        let sortGroupHtml = "";
        if (isNonStreamSearchScope) {
          sortGroupHtml = "";
        } else if (isLocalCatalogOnlyDiscover) {
          const effLocalSort = curSort === "default"
            ? defaultSortSpec.sortKey
            : (curSort === "dir_asc" ? flipSortDirectionClient(defaultSortSpec.sortKey) : curSort);
          const localSortOptions = [
            { value: "added_desc", label: "Zuletzt hinzugefügt ▼" },
            { value: "added_asc", label: "Zuletzt hinzugefügt ▲" },
            { value: "pop_desc", label: "Beliebt ▼" },
            { value: "pop_asc", label: "Beliebt ▲" },
            { value: "rating_desc", label: "Bewertung ▼" },
            { value: "rating_asc", label: "Bewertung ▲" },
            { value: "year_desc", label: "Jahr ▼" },
            { value: "year_asc", label: "Jahr ▲" }
          ];
          sortGroupHtml = '<select class="sort-select" onchange="onSortSelectChange(this.value)" title="Archiv-Sortierung wählen">' +
            localSortOptions.map(opt =>
              '<option value="' + opt.value + '"' + (effLocalSort === opt.value ? ' selected' : '') + '>' + esc(opt.label) + '</option>'
            ).join('') +
          '</select>';
        } else if (showFullSortCriteria) {
          const useExplicitDefault = !defaultSortSpec.distinctLabel;
          const effSortVal = useExplicitDefault
            ? (curSort === "default"
                ? defaultSortSpec.sortKey
                : (curSort === "dir_asc" ? flipSortDirectionClient(defaultSortSpec.sortKey) : curSort))
            : curSort;
          const fullSortOptions = [];
          if (!useExplicitDefault) {
            fullSortOptions.push({ value: "default", label: defaultSortSpec.label });
          }
          if (allowAddedSort) {
            fullSortOptions.push({ value: "added_desc", label: "Zuletzt hinzugefügt ▼" });
            fullSortOptions.push({ value: "added_asc", label: "Zuletzt hinzugefügt ▲" });
          }
          const baseSortCandidates = [
            { value: "pop_desc", label: "Beliebt ▼" },
            { value: "pop_asc", label: "Beliebt ▲" },
            { value: "rating_desc", label: "Bewertung ▼" },
            { value: "rating_asc", label: "Bewertung ▲" },
            { value: "year_desc", label: "Jahr ▼" },
            { value: "year_asc", label: "Jahr ▲" }
          ];
          baseSortCandidates.forEach(opt => {
            if (!useExplicitDefault && defaultSortSpec.distinctLabel && opt.value === defaultSortSpec.sortKey && (curMode === "gems" || isColView || isUniView)) {
              return;
            }
            fullSortOptions.push(opt);
          });
          sortGroupHtml = '<select class="sort-select" onchange="onSortSelectChange(this.value)" title="Sortierreihenfolge wählen">' +
            fullSortOptions.map(opt =>
              '<option value="' + opt.value + '"' + (effSortVal === opt.value ? ' selected' : '') + '>' + esc(opt.label) + '</option>'
            ).join('') +
          '</select>';
        } else if (curMode !== 'trend') {
          const isAsc = curSort === 'dir_asc' || curSort.endsWith('_asc');
          const ascLabel = curMode === 'new'
            ? 'Älteste ▲'
            : (curMode === 'top'
                ? 'Bewertung ▲'
                : (curMode === 'gems' ? 'Geheimtipps ▲' : 'Beliebt ▲'));
          sortGroupHtml = '<select class="sort-select" onchange="onSortSelectChange(this.value)" title="Reihenfolge umkehren (Absteigend / Aufsteigend)">' +
            '<option value="default"' + (!isAsc ? ' selected' : '') + '>' + esc(defaultSortSpec.label) + '</option>' +
            '<option value="dir_asc"' + (isAsc ? ' selected' : '') + '>' + esc(ascLabel) + '</option>' +
          '</select>';
        }

        const trendModeOptionLabel = isLocalCatalogOnlyDiscover
          ? (isVipActive ? 'Alle VIP' : 'Archiv')
          : (state.currentCompanyId ? 'Studio-Hits' : 'Trending');
        const modeOrScopeHtml = state.isSearchMode
          ? (
            '<select id="searchScopeSelect" class="mode-filter-select active-mode" onchange="onSearchScopeChange(this.value)" title="Suchbereich einschränken">' +
              '<option value="all"' + (curScope === 'all' ? ' selected' : '') + '>Bereich: Alles</option>' +
              '<option value="movie"' + (curScope === 'movie' ? ' selected' : '') + '>Nur Filme</option>' +
              '<option value="series"' + (curScope === 'series' ? ' selected' : '') + '>Nur Serien</option>' +
              '<option value="person"' + (curScope === 'person' ? ' selected' : '') + '>Person / Cast</option>' +
              '<option value="collection"' + (curScope === 'collection' ? ' selected' : '') + '>Filmreihe</option>' +
            '</select>'
          )
          : (
            '<select class="mode-filter-select ' + (isDiscoverView ? 'active-mode' : '') + '" onchange="onModeSelectChange(this.value)" title="Kategorie-Modus wählen">' +
              (!isDiscoverView ? '<option value="" selected disabled hidden>Modus wählen...</option>' : '') +
              '<option value="trend"' + (isDiscoverView && curMode === 'trend' ? ' selected' : '') + '>' + esc(trendModeOptionLabel) + '</option>' +
              '<option value="pop"' + (isDiscoverView && curMode === 'pop' ? ' selected' : '') + '>Beliebt</option>' +
              '<option value="top"' + (isDiscoverView && curMode === 'top' ? ' selected' : '') + '>Top Bewertet</option>' +
              '<option value="gems"' + (isDiscoverView && curMode === 'gems' ? ' selected' : '') + '>Geheimtipps</option>' +
              '<option value="new"' + (isDiscoverView && curMode === 'new' ? ' selected' : '') + '>Neuheiten</option>' +
            '</select>'
          );

        const ownedPlats = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
        const ownedHasVip = ownedPlats.includes("vip");
        const ownedStreamPlats = ownedPlats.filter(id => id !== "vip");
        const isMatchingOwnedStandard = typeof isCurrentSettingsMatchingOwnedStandardClient === "function"
          ? isCurrentSettingsMatchingOwnedStandardClient(s)
          : Boolean(ownedPlats.length > 0 && arePlatformListsEqualClient(incPlatforms, ownedStreamPlats));
        const ownedOptionLabel = typeof formatOwnedStandardDropdownLabelClient === "function"
          ? formatOwnedStandardDropdownLabelClient(ownedPlats)
          : (ownedPlats.length === 1 ? ('Meine Abos (' + getPlatformDisplayLabelClient(ownedPlats[0]) + ')') : ('Meine Abos (' + ownedPlats.length + ')'));
        const isVipWithProvidersCombo = Boolean(isVipActive && incPlatforms.length > 0);
        const isMultiProviderCombo = incPlatforms.length > 1 && !isMatchingOwnedStandard && !isVipWithProvidersCombo;
        const activeProviderVal = isMatchingOwnedStandard
          ? '__owned__'
          : (isVipWithProvidersCombo
              ? '__vip_combo__'
              : (isVipActive && incPlatforms.length === 0
                  ? 'vip'
                  : (isMultiProviderCombo
                      ? '__multi__'
                      : (incPlatforms.length === 1 ? incPlatforms[0] : 'all'))));
        const isProviderFiltered = activeProviderVal !== 'all';
        const multiComboLabel = incPlatforms.length + ' Anbieter aktiv';
        const vipComboLabel = incPlatforms.length === 1
          ? ('● VIP + ' + getPlatformDisplayLabelClient(incPlatforms[0]))
          : ('● VIP + ' + incPlatforms.length + ' Anbieter');
        const showDedicatedVipOption = Boolean(vipCapable && !(ownedPlats.length === 1 && ownedPlats[0] === "vip"));

        const providerSelectHtml = isNonStreamSearchScope
          ? ''
          : ('<select class="new-filter-select ' + (isProviderFiltered ? 'active-new' : '') + '" onchange="onProviderFilterSelectChange(this.value)" title="' + (vipCapable ? 'Standard-Abo (VIP / Meine Abos) oder Streaming-Anbieter wählen' : 'Streaming-Anbieter wählen') + '">' +
              (ownedPlats.length > 0
                ? '<option value="__owned__"' + (activeProviderVal === '__owned__' ? ' selected' : '') + '>' + esc(ownedOptionLabel) + '</option>'
                : '') +
              (showDedicatedVipOption
                ? '<option value="vip"' + (activeProviderVal === 'vip' ? ' selected' : '') + '>● Nur VIP-Streams</option>'
                : '') +
              '<option value="all"' + (activeProviderVal === 'all' ? ' selected' : '') + '>Alle Anbieter</option>' +
              (activeProviderVal === '__vip_combo__'
                ? '<option value="__vip_combo__" selected disabled hidden>' + esc(vipComboLabel) + '</option>'
                : '') +
              (activeProviderVal === '__multi__'
                ? '<option value="__multi__" selected disabled hidden>' + esc(multiComboLabel) + '</option>'
                : '') +
              PLATFORM_OPTIONS_CLIENT.map(pl =>
                '<option value="' + esc(pl.id) + '"' + (activeProviderVal === pl.id ? ' selected' : '') + '>' + esc(pl.label) + '</option>'
              ).join('') +
            '</select>');

        const qualityOpts = (typeof QUALITY_FILTER_OPTIONS_CLIENT !== "undefined" && Array.isArray(QUALITY_FILTER_OPTIONS_CLIENT))
          ? QUALITY_FILTER_OPTIONS_CLIENT
          : [
              { id: "", label: "Alle Qualitäten", shortLabel: "Qualität" },
              { id: "4k", label: "4K / UHD", shortLabel: "4K / UHD" },
              { id: "1080p", label: "1080p Full HD", shortLabel: "1080p" },
              { id: "720p", label: "720p HD", shortLabel: "720p" },
              { id: "sd", label: "SD / Sonstige", shortLabel: "SD" }
            ];
        const quickQualitySelectHtml = (vipCapable && !isNonStreamSearchScope)
          ? ('<select id="ffQuickQualitySelect" class="sort-select quality-filter-select ' + (activeQuickQuality ? 'is-active' : '') + '" onchange="setQuickQualityFilterClient(this.value)" title="Stream-Qualität wählen (Alle, 4K/UHD, 1080p, 720p, SD)">' +
              qualityOpts.map(qOpt =>
                '<option value="' + esc(qOpt.id) + '"' + (activeQuickQuality === qOpt.id ? ' selected' : '') + '>' + esc(qOpt.shortLabel || qOpt.label) + '</option>'
              ).join("") +
            '</select>')
          : '';
        const quickDePillHtml = (vipCapable && !isNonStreamSearchScope)
          ? ('<button type="button" id="ffQuickDeBtn" class="btn ff-quick-pill-btn ' + (s.quickFilterDe ? 'is-active' : '') + '" aria-pressed="' + (s.quickFilterDe ? 'true' : 'false') + '" onclick="toggleQuickFilterPillClient(\\'de\\')" title="Nur Streams mit deutscher Tonspur"><span class="ff-btn-label">DE</span></button>')
          : '';

        const isFranchiseActive = !state.isSearchMode && (state.currentView === 'franchises' || isColView || isUniView || state.worldsTrayOpen);
        const totalActiveFilters = typeof countActiveUserFiltersClient === "function" ? countActiveUserFiltersClient() : 0;
        const expectedOwnedFilterCount = isMatchingOwnedStandard
          ? (ownedHasVip && ownedStreamPlats.length === 0 ? 1 : ownedStreamPlats.length)
          : 0;
        const hasNonDefaultFilters = Boolean(
          totalActiveFilters > expectedOwnedFilterCount ||
          (ownedPlats.length > 0 && !isMatchingOwnedStandard)
        );
        const isExplicitSortDifferent = Boolean(
          curSort &&
          curSort !== "default" &&
          (defaultSortSpec.distinctLabel || curSort !== defaultSortSpec.sortKey)
        );
        const hasCustomSortOrMode = Boolean(
          isExplicitSortDifferent ||
          (isDiscoverView && curMode && curMode !== "trend")
        );
        const showQuickResetBtn = hasNonDefaultFilters || hasCustomSortOrMode;

        if (typeof syncTopBarFilterIndicatorsClient === "function") {
          syncTopBarFilterIndicatorsClient();
        }

        const quickResetBtnHtml = showQuickResetBtn
          ? ('<button type="button" class="btn ff-quick-reset-btn" onclick="resetAllCatalogFiltersAndSortQuickClient(event)" title="Filter & Sortierung auf Standard zurücksetzen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span class="ff-btn-label">' + (totalActiveFilters > expectedOwnedFilterCount ? ('Reset (' + (totalActiveFilters - expectedOwnedFilterCount) + ')') : 'Standard') + '</span></button>')
          : '';

        const worldsChevronSvg = state.worldsTrayOpen
          ? '<svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>'
          : '<svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

        const controlsHtml =
          modeOrScopeHtml +
          providerSelectHtml +
          quickQualitySelectHtml +
          quickDePillHtml +
          sortGroupHtml +
          quickResetBtnHtml +
          (!state.isSearchMode ? '<button type="button" class="btn" onclick="triggerRandom()" title="Zufälligen Titel mit deinen aktiven Filtern ziehen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg><span class="ff-btn-label">Zufall</span></button>' : '') +
          (!state.isSearchMode ? '<button type="button" class="btn ff-worlds-btn ' + (isFranchiseActive ? 'blue ' : '') + (state.worldsTrayOpen ? 'is-worlds-open' : '') + '" aria-expanded="' + (state.worldsTrayOpen ? 'true' : 'false') + '" onclick="toggleWorldsTray()" title="Filmuniversen & Filmreihen Portal-Dock ein- oder ausklappen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg><span class="ff-btn-label">Welten &amp; Reihen</span>' + worldsChevronSvg + '</button>' : '') +
          (state.isSearchMode ? '<button type="button" class="btn" onclick="goHome()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg><span class="ff-btn-label">Hauptseite</span></button>' : '');

        const fallbackBannerHtml = (state.isSearchMode && state._searchFallbackBannerText)
          ? ('<div class="search-fallback-banner" role="status">' +
              '<span class="search-fallback-banner-text">' + esc(state._searchFallbackBannerText) + '</span>' +
              '<button type="button" class="btn search-fallback-banner-btn" onclick="onProviderFilterSelectChange(\\'all\\')">Auf Alle Anbieter wechseln</button>' +
            '</div>')
          : '';

        const typoBannerHtml = (state.isSearchMode && state._searchTypoSuggestion)
          ? ('<div class="search-typo-banner" role="status" data-typo-suggestion="' + esc(state._searchTypoSuggestion) + '">' +
              '<span class="search-typo-banner-text">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>Meintest du <b>„' + esc(state._searchTypoSuggestion) + '“</b>?</span></span>' +
              '<button type="button" class="btn search-typo-banner-btn" onclick="applySearchTypoSuggestionClient(\\'' + escJs(state._searchTypoSuggestion) + '\\',true)">Mit „' + esc(state._searchTypoSuggestion) + '“ suchen</button>' +
            '</div>')
          : '';

        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(() => {
            if (typeof window.syncFloatingFilterBarScrollCueClient === "function") {
              window.syncFloatingFilterBarScrollCueClient();
            }
          });
        }

        return '<div class="floating-filter-bar">' +
          '<div class="ff-controls-scroll-wrap">' +
            '<div class="ff-controls-grid">' +
              controlsHtml +
            '</div>' +
          '</div>' +
          fallbackBannerHtml +
          typoBannerHtml +
          (state.worldsTrayOpen && !state.isSearchMode ? buildWorldsPortalTrayHtml() : '') +
          (pills.length > 0 ? (
            '<div class="ff-active-pills" style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2)">' +
              pills.join("") +
            '</div>'
          ) : '') +
        '</div>';
      }

      function syncFloatingFilterBarScrollCueClient() {
        const wraps = document.querySelectorAll(".ff-controls-scroll-wrap");
        wraps.forEach((wrap) => {
          const grid = wrap.querySelector(".ff-controls-grid");
          if (!grid) return;
          const updateFade = () => {
            const maxScroll = Math.max(0, (grid.scrollWidth || 0) - (grid.clientWidth || 0));
            const sl = grid.scrollLeft || 0;
            wrap.classList.toggle("ff-can-scroll-left", maxScroll > 6 && sl > 4);
            wrap.classList.toggle("ff-can-scroll-right", maxScroll > 6 && sl < maxScroll - 4);
          };
          if (!grid._tpScrollFadeBound) {
            grid._tpScrollFadeBound = true;
            grid.addEventListener("scroll", updateFade, { passive: true });
          }
          updateFade();
        });
      }
      if (typeof window !== "undefined") {
        window.syncFloatingFilterBarScrollCueClient = syncFloatingFilterBarScrollCueClient;
        if (!window._tpFfScrollFadeResizeBound) {
          window._tpFfScrollFadeResizeBound = true;
          window.addEventListener("resize", syncFloatingFilterBarScrollCueClient, { passive: true });
        }
      }

      async function resetAllCatalogFiltersAndSortQuickClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("medium");
        const s = state.settings || {};
        const hasSettingsFiltersToClear = Boolean(
          (Array.isArray(s.includedGenres) && s.includedGenres.length > 0) ||
          (Array.isArray(s.excludedGenres) && s.excludedGenres.length > 0) ||
          (Array.isArray(s.includedPlatforms) && s.includedPlatforms.length > 0) ||
          (Array.isArray(s.excludedPlatforms) && s.excludedPlatforms.length > 0) ||
          (Array.isArray(s.includedEras) && s.includedEras.length > 0) ||
          (Array.isArray(s.excludedEras) && s.excludedEras.length > 0) ||
          (Array.isArray(s.includedStudios) && s.includedStudios.length > 0) ||
          (Array.isArray(s.excludedStudios) && s.excludedStudios.length > 0) ||
          (Array.isArray(s.includedFsk) && s.includedFsk.length > 0) ||
          (Array.isArray(s.excludedFsk) && s.excludedFsk.length > 0) ||
          s.showUnreleased ||
          s.onlyVipStreams ||
          s.quickFilterQuality ||
          s.quickFilter4k ||
          s.quickFilterDe
        );
        if (s) {
          s.quickFilter4k = false;
          s.quickFilterQuality = "";
          s.quickFilterDe = false;
        }
        window._tpProviderExplicitOverride = false;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.genreId = "all";
        state.sort = "default";
        if (!state.isSearchMode && state.currentView === "discover") {
          state.mode = "trend";
        }
        syncSearchGenreSelectDom();
        if (!hasSettingsFiltersToClear) {
          if (typeof window.renderQuickFilterPillsBarClient === "function") {
            try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
          } else if (typeof syncTopBarFilterIndicatorsClient === "function") {
            syncTopBarFilterIndicatorsClient();
          }
          if (state.currentView === "collection" && state.currentCollectionId) {
            await openCollectionView(state.currentCollectionId);
          } else if (state.currentView === "universe" && state.currentUniverseId) {
            await openUniverseView(state.currentUniverseId);
          } else if (state.currentView === "person" && state.currentPersonId) {
            await openPersonView(state.currentPersonId, state.currentPersonName);
          } else if (state.isSearchMode && state.searchQuery) {
            await runSearch(false, null, null, false);
          } else {
            await loadDiscover(state.type, "all", state.mode || "trend", "default", false, false);
          }
          return;
        }
        await setDirectFilter("reset_all", "", "neutral");
      }

      function toggleWorldsTray(forceState) {
        const allowAuto = Boolean(typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient());
        const hadSpatialInBar = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest("#floatingFilterMount")
        );
        state.worldsTrayOpen = typeof forceState === "boolean" ? forceState : !state.worldsTrayOpen;
        if (!state.worldsTrayOpen) {
          worldsTraySearchSeq++;
          if (worldsTraySearchTimer) {
            clearTimeout(worldsTraySearchTimer);
            worldsTraySearchTimer = null;
          }
        }
        const fm = document.getElementById("floatingFilterMount");
        if (fm) tpMountSafeTemplateClient(fm, buildFloatingFilterBarHtml());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (allowAuto && fm && typeof jumpSpatialFocus === "function") {
          if (state.worldsTrayOpen) {
            const targetEl = fm.querySelector(".worlds-portal-tray .btn.blue") ||
              document.getElementById("worldsTraySearchInputEl") ||
              fm.querySelector(".worlds-portal-tray .world-portal-card");
            if (targetEl) jumpSpatialFocus(targetEl, true, "down");
          } else {
            const triggerBtn = fm.querySelector('button[onclick*="toggleWorldsTray"]');
            if (triggerBtn) jumpSpatialFocus(triggerBtn, false, "up");
          }
        } else if (hadSpatialInBar) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function switchWorldsTrayTab(tab) {
        const allowAuto = Boolean(typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient());
        const hadSpatialInTray = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest("#floatingFilterMount")
        );
        state.worldsTrayTab = (tab === "collections" || tab === "themes") ? tab : "universes";
        const fm = document.getElementById("floatingFilterMount");
        if (fm) tpMountSafeTemplateClient(fm, buildFloatingFilterBarHtml());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (allowAuto && fm && typeof jumpSpatialFocus === "function") {
          const activeTabBtn = fm.querySelector(".worlds-portal-tray .worlds-portal-header .btn.blue") ||
            fm.querySelector(".worlds-portal-tray .worlds-portal-header .btn");
          if (activeTabBtn) jumpSpatialFocus(activeTabBtn, false);
        } else if (hadSpatialInTray) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      const clientCollectionSearchCache = new Map();
      const clientCollectionSearchInflight = new Map();

      async function fetchCollectionSearchCachedClient(q) {
        const cleanQ = String(q || "").trim();
        if (!cleanQ) return { ok: true, results: [] };
        const qKey = cleanQ.toLowerCase();
        const cached = clientCollectionSearchCache.get(qKey);
        if (cached && (Date.now() - cached.ts) < 600000) {
          return cached.data;
        }
        let p = clientCollectionSearchInflight.get(qKey);
        if (!p) {
          const colSearchUrl = API_BASE + "/collections?q=" + encodeURIComponent(cleanQ);
          const isZeroWorkerColSearch = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline
          );
          const hasLocalColSearch = Boolean(
            typeof hasLocalTmdbApiKeyClient === "function" &&
            hasLocalTmdbApiKeyClient() &&
            typeof fetchLocalTmdbCollectionSearchFallbackClient === "function"
          );
          const useDirectColSearch = Boolean(
            typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
            shouldUseDirectLocalTmdbFastPathClient()
          );
          p = (async () => {
            if ((isZeroWorkerColSearch || useDirectColSearch) && hasLocalColSearch) {
              const localR = await fetchLocalTmdbCollectionSearchFallbackClient(cleanQ).catch(() => null);
              if (localR && localR.ok !== false) return localR;
            }
            if (isZeroWorkerColSearch) {
              return { ok: true, results: [] };
            }
            try {
              const srvR = await apiFetchJson(colSearchUrl);
              if (srvR && srvR.ok !== false) return srvR;
            } catch (err) {
              if (!hasLocalColSearch) throw err;
            }
            if (hasLocalColSearch) {
              const localR = await fetchLocalTmdbCollectionSearchFallbackClient(cleanQ).catch(() => null);
              if (localR && localR.ok !== false) return localR;
            }
            return { ok: true, results: [] };
          })().finally(() => {
            clientCollectionSearchInflight.delete(qKey);
          });
          clientCollectionSearchInflight.set(qKey, p);
        }
        const r = await p;
        if (r && r.ok !== false && Array.isArray(r.results)) {
          if (clientCollectionSearchCache.size >= 30) {
            const oldestQ = clientCollectionSearchCache.keys().next().value;
            if (oldestQ !== undefined) clientCollectionSearchCache.delete(oldestQ);
          }
          clientCollectionSearchCache.set(qKey, { ts: Date.now(), data: r });
        }
        return r;
      }

      let worldsTraySearchTimer = null;
      let worldsTraySearchSeq = 0;

      function closeWorldsTrayForNavigationClient() {
        state.worldsTrayOpen = false;
        worldsTraySearchSeq++;
        if (worldsTraySearchTimer) {
          clearTimeout(worldsTraySearchTimer);
          worldsTraySearchTimer = null;
        }
      }

      function updateWorldsPortalGridDomClient(gridEl) {
        if (!gridEl) return;
        const hadSpatialInGrid = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          gridEl.contains(currentSpatialEl)
        );
        const prevCardName = hadSpatialInGrid
          ? String(currentSpatialEl.querySelector?.(".world-portal-name")?.textContent || "").trim()
          : "";
        tpMountSafeTemplateClient(gridEl, buildWorldsPortalCardsOnlyHtml());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (hadSpatialInGrid) {
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            const cards = Array.from(gridEl.querySelectorAll(".world-portal-card"));
            const matchedCard = prevCardName
              ? cards.find(c => String(c.querySelector?.(".world-portal-name")?.textContent || "").trim() === prevCardName)
              : null;
            const nextTarget = matchedCard || cards[0] || document.getElementById("worldsTraySearchInputEl");
            if (nextTarget) {
              jumpSpatialFocus(nextTarget, false);
              return;
            }
          }
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function onWorldsTraySearchInput(val) {
        worldsTraySearchSeq++;
        const reqSeq = worldsTraySearchSeq;
        state.worldsTrayQuery = String(val || "");
        const clearBtn = document.getElementById("worldsSearchClearBtn");
        if (clearBtn) {
          clearBtn.style.display = state.worldsTrayQuery.trim().length > 0 ? "inline-flex" : "none";
        }
        if (worldsTraySearchTimer) {
          clearTimeout(worldsTraySearchTimer);
          worldsTraySearchTimer = null;
        }
        const q = state.worldsTrayQuery.trim();
        let hasWarmCacheHit = false;
        if (q.length < 2) {
          state.worldsTrayRemoteCols = [];
        } else {
          const cachedCol = clientCollectionSearchCache.get(q.toLowerCase());
          if (cachedCol && (Date.now() - cachedCol.ts) < 600000 && Array.isArray(cachedCol.data?.results)) {
            state.worldsTrayRemoteCols = cachedCol.data.results.slice(0, 12);
            hasWarmCacheHit = true;
          } else {
            state.worldsTrayRemoteCols = [];
          }
        }
        const gridEl = document.getElementById("worldsPortalGridMount");
        if (gridEl) {
          updateWorldsPortalGridDomClient(gridEl);
        }
        if (q.length >= 2 && !hasWarmCacheHit) {
          worldsTraySearchTimer = setTimeout(async () => {
            worldsTraySearchTimer = null;
            if (reqSeq !== worldsTraySearchSeq || !state.worldsTrayOpen) return;
            try {
              const r = await fetchCollectionSearchCachedClient(q);
              if (reqSeq !== worldsTraySearchSeq || !state.worldsTrayOpen || state.worldsTrayQuery.trim() !== q) return;
              if (r && Array.isArray(r.results)) {
                state.worldsTrayRemoteCols = r.results.slice(0, 12);
                const g2 = document.getElementById("worldsPortalGridMount");
                if (g2) {
                  updateWorldsPortalGridDomClient(g2);
                }
              }
            } catch (e) {}
          }, 260);
        }
      }

      function clearWorldsTraySearchClient() {
        const spatialWasOnClearBtn = Boolean(
          typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.id === "worldsSearchClearBtn"
        );
        const wasOnClearBtn = Boolean(
          spatialWasOnClearBtn ||
          (document.activeElement && document.activeElement.id === "worldsSearchClearBtn")
        );
        worldsTraySearchSeq++;
        if (worldsTraySearchTimer) {
          clearTimeout(worldsTraySearchTimer);
          worldsTraySearchTimer = null;
        }
        triggerTmaHapticClient("selection");
        state.worldsTrayQuery = "";
        state.worldsTrayRemoteCols = [];
        const inp = document.getElementById("worldsTraySearchInputEl");
        if (inp) {
          inp.value = "";
          try { inp.focus(); } catch (e) {}
        }
        const clearBtn = document.getElementById("worldsSearchClearBtn");
        if (clearBtn) clearBtn.style.display = "none";
        const gridEl = document.getElementById("worldsPortalGridMount");
        if (gridEl) tpMountSafeTemplateClient(gridEl, buildWorldsPortalCardsOnlyHtml());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (wasOnClearBtn && inp && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(inp, false, "left");
        } else if (spatialWasOnClearBtn) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function buildWorldsPortalCardsOnlyHtml() {
        const q = String(state.worldsTrayQuery || "").trim().toLowerCase();
        const curTab = state.worldsTrayTab || "universes";
        const allWorlds = CINEMATIC_UNIVERSES_CLIENT || [];
        const onlyUnis = allWorlds.filter(u => u && u.category !== "theme");
        const onlyThemes = allWorlds.filter(u => u && u.category === "theme");

        if (curTab === "universes" && !q) {
          return onlyUnis.map(u =>
            '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openUniverseView(\\'' + escJs(u.id) + '\\')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("universe", u.id || u.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(u.name) + '</div>' +
                '<div class="world-portal-sub">' + esc(u.description || u.desc || 'Filmuniversum') + '</div>' +
              '</div>' +
            '</button>'
          ).join("");
        }

        if (curTab === "themes" && !q) {
          return onlyThemes.map(u =>
            '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openUniverseView(\\'' + escJs(u.id) + '\\')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("universe", u.id || u.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(u.name) + '</div>' +
                '<div class="world-portal-sub">' + esc(u.description || u.desc || 'Themenwelt') + '</div>' +
              '</div>' +
            '</button>'
          ).join("");
        }

        if (curTab === "collections" && !q) {
          return (FEATURED_COLLECTIONS_CLIENT || []).map(c =>
            '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openCollectionView(' + Number(c.id) + ')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("collection", c.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(c.name) + '</div>' +
                '<div class="world-portal-sub">' + esc(c.genre || 'Filmreihe öffnen') + '</div>' +
              '</div>' +
            '</button>'
          ).join("");
        }

        // Bei eingegebenem Suchbegriff: Themenwelten + Universen + lokale Filmreihen + Live-TMDb-Reihen kombiniert zeigen!
        const matchedUnis = allWorlds.filter(u => {
          const desc = String(u.description || u.desc || "").toLowerCase();
          const aliasHit = Array.isArray(u.aliases) && u.aliases.some(a => String(a || "").toLowerCase().includes(q));
          return u.name.toLowerCase().includes(q) || desc.includes(q) || u.id.toLowerCase().includes(q) || aliasHit;
        });
        const matchedLocalCols = (FEATURED_COLLECTIONS_CLIENT || []).filter(c =>
          c.name.toLowerCase().includes(q) || (c.genre && c.genre.toLowerCase().includes(q))
        );
        const seenColIds = new Set(matchedLocalCols.map(c => Number(c.id)));
        const extraRemoteCols = (state.worldsTrayRemoteCols || []).filter(c => c && c.id && !seenColIds.has(Number(c.id)));

        const cards = [
          ...matchedUnis.map(u => {
            const prefix = u.category === "theme" ? "Themenwelt" : "Universum";
            const descText = u.description || u.desc || "";
            return '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openUniverseView(\\'' + escJs(u.id) + '\\')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("universe", u.id || u.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(u.name) + '</div>' +
                '<div class="world-portal-sub">' + prefix + (descText ? ' · ' + esc(descText) : '') + '</div>' +
              '</div>' +
            '</button>';
          }),
          ...matchedLocalCols.map(c =>
            '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openCollectionView(' + Number(c.id) + ')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("collection", c.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(c.name) + '</div>' +
                '<div class="world-portal-sub">' + esc(c.genre ? ('Filmreihe · ' + c.genre) : 'Beliebte Filmreihe') + '</div>' +
              '</div>' +
            '</button>'
          ),
          ...extraRemoteCols.map(c =>
            '<button type="button" class="world-portal-card" onclick="closeWorldsTrayForNavigationClient();openCollectionView(' + Number(c.id) + ')">' +
              '<div class="world-portal-icon">' + getWorldIconSvgClient("collection", c.name) + '</div>' +
              '<div class="world-portal-info">' +
                '<div class="world-portal-name">' + esc(c.name) + '</div>' +
                '<div class="world-portal-sub">TMDb Filmreihe</div>' +
              '</div>' +
            '</button>'
          )
        ];

        return cards.length > 0
          ? cards.join("")
          : '<div style="grid-column:1 / -1;font-size:12px;color:var(--text-muted);padding:6px">Keine passende Reihe, Themenwelt oder Welt zu „' + esc(state.worldsTrayQuery) + '“ gefunden.</div>';
      }

      function buildWorldsPortalTrayHtml() {
        const curTab = state.worldsTrayTab || "universes";
        const isColsTab = curTab === "collections";
        const isThemesTab = curTab === "themes";
        const isUnisTab = !isColsTab && !isThemesTab;
        const allWorlds = CINEMATIC_UNIVERSES_CLIENT || [];
        const uniCount = allWorlds.filter(u => u && u.category !== "theme").length;
        const themeCount = allWorlds.filter(u => u && u.category === "theme").length;
        const hasQuery = String(state.worldsTrayQuery || "").trim().length > 0;
        return '<div class="worlds-portal-tray">' +
          '<div class="worlds-portal-header">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn ' + (isUnisTab ? 'blue' : '') + '" aria-pressed="' + (isUnisTab ? 'true' : 'false') + '" onclick="switchWorldsTrayTab(\\'universes\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg>Universen (' + uniCount + ')</button>' +
              '<button type="button" class="btn ' + (isThemesTab ? 'blue' : '') + '" aria-pressed="' + (isThemesTab ? 'true' : 'false') + '" onclick="switchWorldsTrayTab(\\'themes\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/></svg>Themenwelten (' + themeCount + ')</button>' +
              '<button type="button" class="btn ' + (isColsTab ? 'blue' : '') + '" aria-pressed="' + (isColsTab ? 'true' : 'false') + '" onclick="switchWorldsTrayTab(\\'collections\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/></svg>Filmreihen (' + (FEATURED_COLLECTIONS_CLIENT ? FEATURED_COLLECTIONS_CLIENT.length : 0) + '+)</button>' +
            '</div>' +
            '<div style="position:relative;flex:1 1 180px;min-width:150px;display:flex;align-items:center">' +
              '<input id="worldsTraySearchInputEl" type="text" class="worlds-search-input" style="width:100%;padding-right:28px" aria-label="Welt, Thema oder Filmreihe suchen" value="' + esc(state.worldsTrayQuery || '') + '" oninput="onWorldsTraySearchInput(this.value)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();clearWorldsTraySearchClient();}else if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const firstCard=document.querySelector(\\'#worldsPortalGridMount .world-portal-card\\');if(firstCard&&typeof jumpSpatialFocus===\\'function\\'&&typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()){jumpSpatialFocus(firstCard,true,\\'down\\');}else{this.blur();}}" placeholder="Welt, Thema oder Reihe suchen (z.B. Weihnachten, Parodie, Marvel)..." />' +
              '<button type="button" id="worldsSearchClearBtn" onclick="clearWorldsTraySearchClient()" title="Suche leeren" aria-label="Suche leeren" style="position:absolute;right:6px;display:' + (hasQuery ? 'inline-flex' : 'none') + ';align-items:center;justify-content:center;width:20px;height:20px;border-radius:999px;border:0;background:rgba(148,163,184,0.22);color:var(--text);font-size:11px;cursor:pointer">✕</button>' +
            '</div>' +
            '<div style="display:flex;gap:8px;align-items:center">' +
              '<button type="button" class="btn" onclick="closeWorldsTrayForNavigationClient();loadFranchisesHub(\\'' + (isColsTab ? 'collections' : (isThemesTab ? 'themes' : 'universes')) + '\\')" title="Große Vollbild-Übersicht öffnen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>Vollbild-Hub</button>' +
              '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="toggleWorldsTray(false)" title="Schließen" aria-label="Welten-Leiste schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
          '</div>' +
          '<div id="worldsPortalGridMount" class="worlds-portal-grid">' +
            buildWorldsPortalCardsOnlyHtml() +
          '</div>' +
        '</div>';
      }

      // =========================================================================
      // KOMPAKTE HORIZONTALE „WEITER SCHAUEN / ZULETZT GESENDET“-ZEILE
      // (mit Fortschrittsbalken, 1-Tap-Fortsetzen & >= 92 % Serien-Auto-Next aus episodes_index)
      // =========================================================================
      function resolveNextEpisodeFromIndexClient(episodesIndex, curSeason, curEpisode) {
        if (!episodesIndex || typeof episodesIndex !== "object") return null;
        const sNum = Number(curSeason || 0);
        const eNum = Number(curEpisode || 0);
        const seasonMap = new Map();
        const entries = Object.entries(episodesIndex);
        for (let i = 0; i < entries.length; i++) {
          const rawKey = String(entries[i][0] || "").trim().replace(/^s/i, "");
          const parsedSeason = Number(rawKey);
          const rawEps = entries[i][1];
          if (!Number.isFinite(parsedSeason) || parsedSeason < 0 || !Array.isArray(rawEps)) continue;
          const cleanEps = rawEps
            .map(n => Number(String(n || "").trim().replace(/^e/i, "")))
            .filter(n => Number.isFinite(n) && n > 0)
            .sort((a, b) => a - b);
          if (cleanEps.length === 0) continue;
          const prevEps = seasonMap.get(parsedSeason);
          if (prevEps) {
            const mergedEps = Array.from(new Set(prevEps.concat(cleanEps))).sort((a, b) => a - b);
            seasonMap.set(parsedSeason, mergedEps);
          } else {
            seasonMap.set(parsedSeason, cleanEps);
          }
        }
        const seasonKeys = Array.from(seasonMap.keys()).sort((a, b) => a - b);
        if (seasonKeys.length === 0) return null;

        const curSeasonEps = seasonMap.get(sNum) || [];
        for (let i = 0; i < curSeasonEps.length; i++) {
          if (curSeasonEps[i] > eNum) {
            return { season: sNum, episode: curSeasonEps[i] };
          }
        }
        for (let si = 0; si < seasonKeys.length; si++) {
          const nextS = seasonKeys[si];
          if (nextS > sNum && (sNum > 0 || nextS > 0)) {
            const nextEps = seasonMap.get(nextS) || [];
            if (nextEps.length > 0) {
              return { season: nextS, episode: nextEps[0] };
            }
          }
        }
        return null;
      }
      window.resolveNextEpisodeFromIndexClient = resolveNextEpisodeFromIndexClient;

      function getContinueWatchingRowItemsClient(maxItems = 14) {
        const mergedMap = new Map();
        const normalizeMid = (rawMid, fallbackTc, fallbackId) => {
          const s = String(rawMid || "").trim();
          if (s.startsWith("s_")) return "tv_" + s.slice(2);
          if (s.startsWith("tv_") || s.startsWith("m_")) return s;
          const idNum = Number(fallbackId || 0);
          if (idNum > 0) return (fallbackTc === "s" ? "tv_" : "m_") + String(idNum);
          return "";
        };

        // 1. Lokaler IndexedDB Watch-Progress (WatchProgressRecord.state korrekt auslesen!)
        try {
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getAllWatchProgress === "function") {
            const allProg = window.TelePortCatalog.getAllWatchProgress() || [];
            for (let i = 0; i < allProg.length; i++) {
              const rec = allProg[i];
              if (!rec || !rec.media_id) continue;
              const progState = (rec.state && typeof rec.state === "object") ? rec.state : rec;
              const canonMid = normalizeMid(rec.media_id, progState.media_type === "tv" ? "s" : "m", progState.tmdb_id);
              if (!canonMid) continue;
              const isTv = canonMid.startsWith("tv_");
              const tmdbId = Number(progState.tmdb_id || canonMid.slice(isTv ? 3 : 2)) || 0;
              if (!tmdbId) continue;
              const posSec = Math.max(0, Number(progState.position_sec ?? rec.position_sec ?? 0));
              const durSec = Math.max(0, Number(progState.duration_sec ?? rec.duration_sec ?? 0));
              const isCompleted = Boolean(progState.completed ?? rec.completed);
              const rawPct = progState.progress_percent ?? rec.progress_percent;
              let pct = durSec > 0
                ? Math.min(100, Math.max(0, Math.round((posSec / durSec) * 100)))
                : (Number.isFinite(Number(rawPct)) ? Math.min(100, Math.max(0, Math.round(Number(rawPct)))) : 0);
              if (isCompleted && pct < 95) pct = 100;
              const updatedAt = Number(rec.updated_at || progState.updated_at || 0) || Date.now();
              const existing = mergedMap.get(canonMid);
              if (!existing || updatedAt >= existing.updatedAt) {
                mergedMap.set(canonMid, {
                  mediaId: canonMid,
                  typeCode: isTv ? "s" : "m",
                  tmdbId,
                  season: Number(rec.season || 0),
                  episode: Number(rec.episode || 0),
                  positionSec: posSec,
                  percent: pct,
                  completed: isCompleted,
                  hasProgress: Boolean(posSec > 0 || pct > 0 || isCompleted),
                  isRecentSent: existing ? existing.isRecentSent : false,
                  sentAt: existing ? existing.sentAt : 0,
                  title: String(progState.title || (existing ? existing.title : "") || ""),
                  quality: existing ? existing.quality : "",
                  updatedAt
                });
              }
            }
          }
        } catch (_progErr) {}

        // 2. Zuletzt gesendete Streams (localStorage tma_recent_sent_v1)
        try {
          const rawSent = localStorage.getItem("tma_recent_sent_v1");
          const sentList = rawSent ? JSON.parse(rawSent) : [];
          if (Array.isArray(sentList)) {
            for (let i = 0; i < sentList.length; i++) {
              const sRec = sentList[i];
              if (!sRec) continue;
              const tc = sRec.typeCode === "s" ? "s" : "m";
              const canonMid = normalizeMid(sRec.mediaId, tc, sRec.tmdbId);
              if (!canonMid) continue;
              const tmdbId = Number(sRec.tmdbId || canonMid.slice(tc === "s" ? 3 : 2)) || 0;
              if (!tmdbId) continue;
              const sentAt = Number(sRec.sentAt || 0) || 0;
              const existing = mergedMap.get(canonMid);
              if (!existing) {
                mergedMap.set(canonMid, {
                  mediaId: canonMid,
                  typeCode: tc,
                  tmdbId,
                  season: Number(sRec.season || 0),
                  episode: Number(sRec.episode || 0),
                  percent: 0,
                  completed: false,
                  hasProgress: false,
                  isRecentSent: true,
                  sentAt,
                  title: String(sRec.title || ""),
                  quality: String(sRec.quality || ""),
                  updatedAt: sentAt
                });
              } else {
                existing.isRecentSent = true;
                existing.sentAt = Math.max(existing.sentAt || 0, sentAt);
                if (!existing.title && sRec.title) existing.title = String(sRec.title);
                if (!existing.quality && sRec.quality) existing.quality = String(sRec.quality);
                if (sentAt > existing.updatedAt) {
                  existing.updatedAt = sentAt;
                  if (!existing.hasProgress && Number(sRec.episode || 0) > 0) {
                    existing.season = Number(sRec.season || 0);
                    existing.episode = Number(sRec.episode || 0);
                  }
                }
              }
            }
          }
        } catch (_sentErr) {}

        const nowMs = Date.now();
        const delSetCw = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
        const dismissedMapCw = typeof getCwDismissedMapClient === "function" ? getCwDismissedMapClient() : {};
        const out = [];
        for (const item of mergedMap.values()) {
          if (delSetCw && delSetCw.size > 0) {
            const legacyId = item.typeCode === "s" ? ("s_" + String(item.tmdbId)) : "";
            if (delSetCw.has(item.mediaId) || (legacyId && delSetCw.has(legacyId))) {
              continue;
            }
          }
          const dismissedAt = Number(dismissedMapCw[item.mediaId] || 0);
          if (dismissedAt > 0 && Number(item.updatedAt || 0) <= dismissedAt) {
            continue;
          }
          let entry = null;
          try {
            if (window.TelePortCatalog && typeof window.TelePortCatalog.getLocalCatalogEntry === "function") {
              entry = window.TelePortCatalog.getLocalCatalogEntry(item.mediaId);
            }
            if (!entry && typeof lookupTelePortV1CatalogEntryClient === "function") {
              const hit = lookupTelePortV1CatalogEntryClient(item.typeCode, item.tmdbId);
              if (hit && hit.entry) entry = hit.entry;
            }
          } catch (_catErr) {}
          if (entry && entry.is_deleted) continue;
          if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
            if (!window.isMediaAllowedByActiveProfileClient(entry || item, item.typeCode, item.tmdbId)) {
              continue;
            }
          }
          const meta = (entry && entry.meta && typeof entry.meta === "object") ? entry.meta : {};
          const title = String(meta.title || meta.name || item.title || "").trim();
          if (!title) continue;

          const isRecent24h = Boolean(item.isRecentSent && item.sentAt > 0 && (nowMs - item.sentAt) < 86400000);
          let targetSeason = Number(item.season || 0);
          let targetEpisode = Number(item.episode || 0);
          let isNextEpisodeJump = false;
          let displayPercent = item.percent;

          if (item.typeCode === "s") {
            if (item.hasProgress && (item.percent >= 92 || item.completed)) {
              const nextEp = resolveNextEpisodeFromIndexClient(meta.episodes_index, targetSeason, targetEpisode);
              if (nextEp) {
                targetSeason = nextEp.season;
                targetEpisode = nextEp.episode;
                isNextEpisodeJump = true;
                displayPercent = 0;
              } else if (!isRecent24h && (item.percent >= 95 || item.completed)) {
                continue;
              }
            }
          } else if (item.hasProgress && (item.percent >= 95 || item.completed) && !isRecent24h) {
            continue;
          }

          const epCode = (item.typeCode === "s" && targetEpisode > 0)
            ? ("S" + String(Math.max(0, targetSeason)).padStart(2, "0") + "E" + String(targetEpisode).padStart(2, "0"))
            : "";
          const badgeText = isNextEpisodeJump && epCode
            ? ("Nächste: " + epCode)
            : (epCode || (item.isRecentSent && !item.hasProgress ? "Gesendet" : ""));
          const subText = isNextEpisodeJump && epCode
            ? ("Fortsetzen · " + epCode)
            : (item.hasProgress && displayPercent > 0
                ? ((epCode ? (epCode + " · ") : "") + displayPercent + " %")
                : (item.isRecentSent ? "Zuletzt gesendet" : (item.typeCode === "s" ? "Serie" : "Film")));

          const posterRaw = String(meta.poster_path || meta.poster || meta.external_poster_url || "");
          const backdropRaw = String(meta.backdrop_path || meta.backdrop || "");
          const playable = Boolean(entry && typeof hasTelePortV1PlayableSourcesClient === "function" && hasTelePortV1PlayableSourcesClient(entry));
          const qualityBadges = entry && typeof extractTelePortV1QualityBadgesClient === "function"
            ? extractTelePortV1QualityBadgesClient(entry)
            : [];
          out.push({
            mediaId: item.mediaId,
            typeCode: item.typeCode,
            tmdbId: item.tmdbId,
            title,
            posterRaw,
            backdropRaw,
            targetSeason,
            targetEpisode,
            epCode,
            isNextEpisodeJump,
            positionSec: isNextEpisodeJump ? 0 : Math.max(0, Number(item.positionSec || 0)),
            percent: displayPercent,
            badgeText,
            subText,
            quality: item.quality || (qualityBadges[0] || "auto"),
            playable,
            updatedAt: item.updatedAt
          });
        }

        out.sort((a, b) => b.updatedAt - a.updatedAt);
        return out.slice(0, Math.max(1, Number(maxItems) || 14));
      }
      window.getContinueWatchingRowItemsClient = getContinueWatchingRowItemsClient;

      function resumeContinueWatchingItemClient(ev, item) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!item || !item.tmdbId) return;
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        if (item.playable && typeof requestTelegramStream === "function") {
          if (item.typeCode === "s" && item.targetEpisode > 0) {
            if (typeof setSeriesProgress === "function") {
              try { setSeriesProgress(item.tmdbId, item.targetSeason, item.targetEpisode, ""); } catch (_spErr) {}
            }
            requestTelegramStream("tpv1:" + item.mediaId, item.title + (item.epCode ? (" " + item.epCode) : ""), item.quality || "auto", {
              useTelePortV1Sources: true,
              typeCode: "s",
              tmdbId: item.tmdbId,
              seriesId: item.tmdbId,
              season: item.targetSeason,
              episode: item.targetEpisode,
              seasonNumber: item.targetSeason,
              episodeNumber: item.targetEpisode,
              startFromBeginning: Boolean(item.isNextEpisodeJump),
              resumePositionSec: item.isNextEpisodeJump ? 0 : Math.max(0, Number(item.positionSec || 0)),
              posterUrl: item.posterRaw,
              backdropUrl: item.backdropRaw
            });
            return;
          }
          if (item.typeCode === "m") {
            requestTelegramStream("tpv1:" + item.mediaId, item.title, item.quality || "auto", {
              useTelePortV1Sources: true,
              typeCode: "m",
              tmdbId: item.tmdbId,
              season: 0,
              episode: 0,
              resumePositionSec: Math.max(0, Number(item.positionSec || 0)),
              posterUrl: item.posterRaw,
              backdropUrl: item.backdropRaw
            });
            return;
          }
        }
        if (typeof openDetails === "function") {
          openDetails(item.typeCode, item.tmdbId);
        }
      }
      window.resumeContinueWatchingItemClient = resumeContinueWatchingItemClient;

      const TP_CW_COLLAPSED_STORAGE_KEY = "tp_cw_collapsed_v1";
      const TP_CW_DISMISSED_STORAGE_KEY = "tp_cw_dismissed_v1";
      let _tpCardProgressLookupCache = null;
      let _tpCardProgressLookupAt = 0;

      function getLocalCardProgressPercentClient(tc, tmdbId) {
        const now = Date.now();
        if (!_tpCardProgressLookupCache || (now - _tpCardProgressLookupAt) > 1500) {
          const map = new Map();
          try {
            if (window.TelePortCatalog && typeof window.TelePortCatalog.getAllWatchProgress === "function") {
              const all = window.TelePortCatalog.getAllWatchProgress();
              if (Array.isArray(all)) {
                for (let i = 0; i < all.length; i++) {
                  const rec = all[i];
                  if (!rec || !rec.media_id || !rec.state) continue;
                  const pct = rec.state.completed ? 100 : Math.max(0, Math.min(100, Number(rec.state.percent || 0)));
                  const prev = map.get(rec.media_id);
                  if (!prev || Number(rec.updated_at || 0) >= prev.updatedAt) {
                    map.set(rec.media_id, { pct, updatedAt: Number(rec.updated_at || 0) });
                  }
                }
              }
            }
          } catch (_e) {}
          _tpCardProgressLookupCache = map;
          _tpCardProgressLookupAt = now;
        }
        const idStr = String(tmdbId || "").trim();
        if (!idStr) return 0;
        const primaryKey = tc === "s" ? ("tv_" + idStr) : ("m_" + idStr);
        const hit = _tpCardProgressLookupCache.get(primaryKey) || (tc === "s" ? _tpCardProgressLookupCache.get("s_" + idStr) : null);
        return hit ? hit.pct : 0;
      }
      window.getLocalCardProgressPercentClient = getLocalCardProgressPercentClient;

      function getCwDismissedMapClient() {
        try {
          const raw = localStorage.getItem(TP_CW_DISMISSED_STORAGE_KEY);
          if (!raw) return {};
          const parsed = JSON.parse(raw);
          return parsed && typeof parsed === "object" ? parsed : {};
        } catch (_e) {
          return {};
        }
      }

      function dismissContinueWatchingItemClient(mediaId, cardEl) {
        const key = String(mediaId || "").trim();
        if (!key) return;
        let nextFocusMediaId = "";
        if (cardEl && cardEl.parentElement) {
          const siblings = Array.from(cardEl.parentElement.querySelectorAll(".tp-cw-card"));
          const idx = siblings.indexOf(cardEl);
          const nextCand = siblings[idx + 1] || siblings[idx - 1] || null;
          if (nextCand) {
            nextFocusMediaId = String(nextCand.getAttribute("data-cw-media-id") || "");
          }
        }
        try {
          const map = getCwDismissedMapClient();
          map[key] = Date.now();
          const entries = Object.entries(map);
          if (entries.length > 120) {
            entries.sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0));
            const trimmed = {};
            for (let i = 0; i < 80; i++) trimmed[entries[i][0]] = entries[i][1];
            localStorage.setItem(TP_CW_DISMISSED_STORAGE_KEY, JSON.stringify(trimmed));
          } else {
            localStorage.setItem(TP_CW_DISMISSED_STORAGE_KEY, JSON.stringify(map));
          }
        } catch (_e) {}
        mountContinueWatchingRowClient();
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          const nextCard = nextFocusMediaId
            ? document.querySelector('#tpContinueWatchingMount .tp-cw-card[data-cw-media-id="' + nextFocusMediaId.replace(/"/g, "") + '"]')
            : null;
          const fallbackEl = nextCard
            || document.querySelector("#tpContinueWatchingMount .tp-cw-card")
            || document.querySelector(".floating-filter-bar .mode-filter-select, .floating-filter-bar .sort-select, #resultsGridContainer .card");
          if (fallbackEl) {
            setSpatialFocus(fallbackEl, false, "right");
          }
        }
      }
      window.dismissContinueWatchingItemClient = dismissContinueWatchingItemClient;

      function isCwRowCollapsedClient() {
        try {
          return localStorage.getItem(TP_CW_COLLAPSED_STORAGE_KEY) === "1";
        } catch (_e) {
          return false;
        }
      }

      function toggleCwRowCollapsedClient() {
        const nextCollapsed = !isCwRowCollapsedClient();
        try {
          localStorage.setItem(TP_CW_COLLAPSED_STORAGE_KEY, nextCollapsed ? "1" : "0");
        } catch (_e) {}
        mountContinueWatchingRowClient();
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          const btn = document.querySelector("#tpContinueWatchingMount .tp-cw-collapse-btn");
          if (btn) setSpatialFocus(btn, false, "up");
        }
      }
      window.toggleCwRowCollapsedClient = toggleCwRowCollapsedClient;

      function mountContinueWatchingRowClient() {
        const mount = document.getElementById("tpContinueWatchingMount");
        if (!mount) return;
        const isMainDiscover = Boolean(
          state.currentView === "discover" &&
          !state.isSearchMode &&
          !state.currentCompanyId &&
          !state.currentCollectionId &&
          !state.currentUniverseId &&
          !state.currentPersonId
        );
        if (!isMainDiscover) {
          mount.classList.remove("is-collapsed");
          mount.dataset.cwSig = "";
          tpClearElClient(mount);
          return;
        }
        const items = getContinueWatchingRowItemsClient(14);
        if (!items || items.length === 0) {
          mount.classList.remove("is-collapsed");
          mount.dataset.cwSig = "";
          tpClearElClient(mount);
          return;
        }
        const isCollapsed = isCwRowCollapsedClient();
        const cwSig =
          (isCollapsed ? "1" : "0") +
          "|" +
          items
            .map((it) => it.mediaId + ":" + it.percent + ":" + it.subText + ":" + (it.isNextEpisodeJump ? "1" : "0"))
            .join("|");
        if (mount.dataset.cwSig === cwSig && mount.childNodes.length > 0) {
          return;
        }
        const prevScrollEl = mount.querySelector(".tp-cw-scroll");
        const prevScrollLeft = prevScrollEl ? prevScrollEl.scrollLeft : 0;
        mount.dataset.cwSig = cwSig;
        mount.classList.toggle("is-collapsed", isCollapsed);

        const collapseBtn = tpElClient("button", {
          type: "button",
          "class": "tp-cw-collapse-btn",
          "aria-expanded": isCollapsed ? "false" : "true",
          title: isCollapsed ? "Weiter schauen einblenden" : "Weiter schauen minimieren"
        }, [
          tpElClient("span", { text: isCollapsed ? "Einblenden ▾" : "Minimieren ▴" })
        ]);
        collapseBtn.addEventListener("click", () => {
          toggleCwRowCollapsedClient();
        });

        const headerEl = tpElClient("div", { "class": "tp-cw-header" }, [
          tpElClient("div", { "class": "tp-cw-heading" }, [
            tpUiIcoNodeClient("play", "ui-ico-xs"),
            tpElClient("span", { text: "Weiter schauen" }),
            tpElClient("span", { "class": "tp-cw-count", text: String(items.length) })
          ]),
          collapseBtn
        ]);

        if (isCollapsed) {
          mount.replaceChildren(headerEl);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          return;
        }

        const scrollEl = tpElClient("div", { "class": "tp-cw-scroll", role: "list" });
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const primaryRaw = item.backdropRaw || item.posterRaw || "";
          const primarySize = item.backdropRaw ? "w300" : "w185";
          const resolvedThumb = typeof resolveTmdbImageUrl === "function"
            ? resolveTmdbImageUrl(primaryRaw, primarySize)
            : "";
          const thumbSrc = resolvedThumb || (typeof buildPosterFallbackSvg === "function"
            ? buildPosterFallbackSvg(item.title, item.typeCode === "s", item.year || "")
            : LAZY_POSTER_FALLBACK_SVG);
          const imgEl = tpElClient("img", {
            "class": "tp-cw-poster-img",
            src: thumbSrc,
            loading: "lazy",
            decoding: "async",
            referrerpolicy: "no-referrer",
            draggable: "false",
            alt: item.title
          });
          const thumbChildren = [
            imgEl,
            tpElClient("span", { "class": "tp-cw-play-badge", "aria-hidden": "true" }, [
              tpUiIcoNodeClient("play", "ui-ico-xs")
            ])
          ];
          if (item.percent > 0) {
            const fillEl = tpElClient("div", { "class": "tp-cw-progress-fill" });
            fillEl.style.width = Math.max(4, Math.min(100, item.percent)) + "%";
            thumbChildren.push(tpElClient("div", { "class": "tp-cw-progress-track", "aria-hidden": "true" }, [fillEl]));
          }

          const dismissBtn = tpElClient("span", {
            "class": "tp-cw-dismiss-btn",
            role: "button",
            tabindex: "-1",
            "aria-label": item.title + " aus Weiter schauen entfernen",
            title: "Aus Weiter schauen entfernen (Entf)"
          }, [
            tpElClient("span", { "aria-hidden": "true", text: "×" })
          ]);

          const subCls = "tp-cw-sub" + (item.isNextEpisodeJump ? " is-next" : "");
          const cardBtn = tpElClient("button", {
            type: "button",
            "class": "tp-cw-card",
            role: "listitem",
            "data-cw-media-id": item.mediaId,
            "data-cw-index": String(i),
            title: item.title + " — " + item.subText
          }, [
            tpElClient("div", { "class": "tp-cw-poster-wrap" }, thumbChildren),
            tpElClient("div", { "class": "tp-cw-meta" }, [
              tpElClient("span", { "class": "tp-cw-title", text: item.title }),
              tpElClient("span", { "class": subCls, text: item.subText })
            ]),
            dismissBtn
          ]);

          dismissBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            dismissContinueWatchingItemClient(item.mediaId, cardBtn);
          });
          cardBtn.addEventListener("click", (ev) => {
            resumeContinueWatchingItemClient(ev, item);
          });
          scrollEl.appendChild(cardBtn);
        }
        mount.replaceChildren(headerEl, scrollEl);
        if (prevScrollLeft > 0) {
          scrollEl.scrollLeft = prevScrollLeft;
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }
      window.mountContinueWatchingRowClient = mountContinueWatchingRowClient;

      function renderDiscover(customTitle) {
        const root = document.getElementById("appRoot");
        const vipAllowed = isCurrentUserVip();
        const vipDotAllowed = typeof canDisplayVipGreenDotClient === "function" ? canDisplayVipGreenDotClient() : vipAllowed;

        const canRenderHeroSlot = Boolean(
          Array.isArray(state.heroSlides) &&
          state.heroSlides.length > 0 &&
          (!state.isSearchMode || state.items.length >= 2)
        );
        if (!canRenderHeroSlot) {
          if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
        }
        const heroSectionHtml = canRenderHeroSlot
          ? '<div id="heroBannerSlot">' + buildHeroBannerInnerHtml() + '</div>'
          : (typeof syncHeroExpandedBodyClass === "function" ? (syncHeroExpandedBodyClass(), "") : "");

        const isColView = state.currentView === "collection" && state.currentCollectionId;
        const isUniView = state.currentView === "universe" && state.currentUniverseId;
        const isPerView = state.currentView === "person" && state.currentPersonId;
        const isStudioView = Boolean(state.currentView === "discover" && state.currentCompanyId);

        const isTvModeFranchise = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const franchiseActionBannerHtml = (isColView || isUniView) ? (
          '<div class="panel-box" style="margin-bottom:12px;padding:12px 16px;border-color:' + (isColView ? 'rgba(91,70,245,0.5)' : 'rgba(16,185,129,0.5)') + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
              '<div style="min-width:0;flex:1 1 auto">' +
                '<div class="ui-inline" style="font-size:14px;font-weight:800;color:var(--text-main)">' + getWorldIconSvgClient(isColView ? "collection" : "universe", isColView ? state.currentCollectionName : (state.currentUniverseId || state.currentUniverseName), "ui-ico-sm") + esc(customTitle || (isColView ? 'Filmreihe' : 'Filmuniversum')) + '</div>' +
                '<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">Komplette ' + (isColView ? 'Filmreihe' : 'Welt') + ' speichern' + (isTvModeFranchise ? '' : ', teilen') + ' oder weitere Reihen entdecken:</div>' +
              '</div>' +
              '<div class="tp-view-header-actions">' +
                '<button type="button" class="btn green" onclick="saveWholeCollectionOrUniverseTma(\\'' + (isColView ? 'col' : 'uni') + '\\',\\'' + escJs(isColView ? state.currentCollectionId : state.currentUniverseId) + '\\')">' + uiIcoClient("bookmark", "ui-ico-sm") + 'Alle ' + state.items.length + ' speichern</button>' +
                (!isTvModeFranchise ? '<button type="button" class="btn purple" data-kind="' + (isColView ? 'col' : 'uni') + '" data-id="' + esc(isColView ? state.currentCollectionId : state.currentUniverseId) + '" data-title="' + esc(isColView ? state.currentCollectionName : state.currentUniverseName) + '" onclick="shareCollectionOrUniverseFromBtn(this)">' + uiIcoClient("share", "ui-ico-sm") + 'Teilen</button>' : '') +
                '<button type="button" class="btn" onclick="loadFranchisesHub(\\'' + (isColView ? 'collections' : (state.currentUniverseCategory === 'theme' ? 'themes' : 'universes')) + '\\')">' + uiIcoClient("layers", "ui-ico-sm") + 'Alle ' + (isColView ? 'Reihen' : (state.currentUniverseCategory === 'theme' ? 'Themenwelten' : 'Welten')) + '</button>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="goHome()" title="Ansicht schließen · Zurück zum Katalog" aria-label="Ansicht schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        ) : (isPerView || isStudioView) ? (
          '<div class="panel-box" style="margin-bottom:12px;padding:12px 16px;border-color:rgba(56,189,248,0.42)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
              '<div class="ui-inline" style="font-size:14px;font-weight:800;color:var(--text-main);min-width:0">' +
                (isPerView
                  ? (uiIcoClient("user", "ui-ico-sm") + 'Filmografie: ' + esc(state.currentPersonName || 'Person'))
                  : (getStudioIconSvgClient(state.currentCompanyName || "", "ui-ico-sm") + 'Studio-Katalog: ' + esc(state.currentCompanyName || 'Filmstudio'))) +
              '</div>' +
              '<div class="tp-view-header-actions">' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="goHome()" title="Ansicht schließen · Zurück zum Katalog" aria-label="Ansicht schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        ) : '';

        // Bei aktiver Suche: Erkannte Filmstudios, Filmreihen, Universen & Personen standardmäßig EINGEKLAPPT und per Klick ausklappbar!
        const detectedCount =
          ((state.searchMatchedStudios && state.searchMatchedStudios.length) || 0) +
          ((state.searchMatchedUniverses && state.searchMatchedUniverses.length) || 0) +
          ((state.searchMatchedCollections && state.searchMatchedCollections.length) || 0) +
          ((state.searchMatchedPersons && state.searchMatchedPersons.length) || 0);
        const hasSearchEntities = state.isSearchMode && detectedCount > 0;
        const isEntitiesOpen = Boolean(state.searchEntitiesExpanded || (state.items.length === 0 && detectedCount > 0));
        const searchDetectedEntitiesHtml = hasSearchEntities ? (
          '<div class="panel-box" style="margin-bottom:10px;padding:8px 12px;border-color:rgba(91,70,245,0.45)">' +
            '<button type="button" id="searchDetectedEntitiesToggleBtn" class="search-entities-toggle-btn" aria-expanded="' + (isEntitiesOpen ? 'true' : 'false') + '" onclick="toggleSearchDetectedEntities()">' +
              '<span class="ui-inline" style="font-size:12px;font-weight:800;color:#8b5cf6">' + uiIcoClient("sparkles", "ui-ico-xs") + 'Automatisch zu deiner Suche erkannt (' + detectedCount + ')</span>' +
              '<span class="ui-inline" style="font-size:11.5px;font-weight:700;color:#7c3aed"><span id="searchDetectedEntitiesToggleIcon">' + (isEntitiesOpen ? 'Ausblenden' : 'Anzeigen') + '</span><svg class="ui-ico search-entities-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>' +
            '</button>' +
            '<div id="searchDetectedEntitiesBody" style="display:' + (isEntitiesOpen ? 'flex' : 'none') + ';gap:6px;flex-wrap:wrap;margin-top:8px">' +
              (state.searchMatchedStudios || []).map(st =>
                '<button type="button" class="btn ui-inline" style="background:rgba(245,158,11,0.2);border-color:#f59e0b" data-cid="' + esc(st.companyIds || st.id) + '" data-cname="' + esc(st.name) + '" data-cpid="' + esc(st.presetStudioId || '') + '" onclick="openStudioView(this.dataset.cid,this.dataset.cname,this.dataset.cpid)">' + getStudioIconSvgClient(st.presetStudioId || st.name, "ui-ico-sm") + 'Studio: ' + esc(st.name) + '</button>'
              ).join("") +
              (state.searchMatchedUniverses || []).map(u =>
                '<button type="button" class="btn ui-inline" style="background:rgba(16,185,129,0.2);border-color:#10b981" onclick="openUniverseView(\\'' + escJs(u.id) + '\\')">' + getWorldIconSvgClient("universe", u.id || u.name, "ui-ico-sm") + (u.category === "theme" ? 'Themenwelt: ' : 'Universum: ') + esc(u.name) + '</button>'
              ).join("") +
              (state.searchMatchedCollections || []).map(c =>
                '<button type="button" class="btn ui-inline" style="background:rgba(91,70,245,0.22);border-color:#7c69ff" onclick="openCollectionView(' + Number(c.id) + ')">' + getWorldIconSvgClient("collection", c.name, "ui-ico-sm") + 'Filmreihe: ' + esc(c.name) + '</button>'
              ).join("") +
              (state.searchMatchedPersons || []).map(p =>
                '<button type="button" class="btn ui-inline" style="background:rgba(2,132,199,0.22);border-color:#38bdf8" data-pid="' + Number(p.id) + '" data-pname="' + esc(p.name) + '" onclick="openPersonView(Number(this.dataset.pid),this.dataset.pname)">' + uiIcoClient("user", "ui-ico-sm") + esc(p.name) + (p.known_for ? ' (' + esc(p.known_for) + ')' : '') + '</button>'
              ).join("") +
            '</div>' +
          '</div>'
        ) : '';

        // Verlauf „Zuletzt gesehen“ ist zentral im rechten Schnellmenü integriert (keine doppelte Leiste auf der Hauptseite)
        const recentStripMountHtml = "";

        const isLocalOnlyHeader = typeof isLocalCatalogOnlyDiscoverClient === "function"
          ? isLocalCatalogOnlyDiscoverClient(state.settings)
          : false;
        const baseModeTitle = state.currentCompanyId
          ? (getStudioIconSvgClient(state.currentCompanyName || "", "ui-ico") + "Studio: " + esc(state.currentCompanyName || "Filmstudio"))
          : state.mode === "trend"
            ? (isLocalOnlyHeader
                ? (uiIcoClient("sparkles", "ui-ico") + ((state.settings?.onlyVipStreams && isCurrentUserVip()) ? "VIP-Archiv" : "Stream-Archiv"))
                : (uiIcoClient("flame", "ui-ico") + "Trending"))
            : state.mode === "pop"
              ? (uiIcoClient("star", "ui-ico") + "Beliebt")
              : state.mode === "top"
                ? (uiIcoClient("trophy", "ui-ico") + "Top Bewertet")
                : state.mode === "gems"
                  ? (uiIcoClient("gem", "ui-ico") + "Geheimtipps")
                  : (uiIcoClient("sparkles", "ui-ico") + "Neuheiten");
        const activeIncPlats = Array.isArray(state.settings?.includedPlatforms)
          ? Array.from(new Set(state.settings.includedPlatforms.map(normalizePlatformIdClient).filter(Boolean)))
          : [];
        const providerTitleParts = [];
        if ((state.settings?.onlyVipStreams || state.settings?.ownedVipUnion) && isCurrentUserVip()) {
          if (!(isLocalOnlyHeader && state.mode === "trend" && state.settings?.onlyVipStreams)) {
            providerTitleParts.push(uiIcoClient("star", "ui-ico-sm") + (state.settings?.ownedVipUnion ? 'VIP' : 'VIP-Streams'));
          }
        }
        if (activeIncPlats.length === 1) {
          providerTitleParts.push(getPlatformIconSvgClient(activeIncPlats[0], "ui-ico-sm") + esc(getPlatformDisplayLabelClient(activeIncPlats[0])));
        } else if (activeIncPlats.length > 1) {
          providerTitleParts.push(activeIncPlats.length + ' Anbieter');
        }
        const providerTitleSuffix = providerTitleParts.length > 0 ? (' • ' + providerTitleParts.join(' • ')) : "";
        const cleanCustomTitle = customTitle ? String(customTitle).replace(/^(?:🔍|🏢|🌟|🍿|🌌|🔥|🏆|💎|🆕|🎬|📺)+\\s*/, "").trim() : "";
        const headerTitle = customTitle
          ? ((state.isSearchMode ? uiIcoClient("search", "ui-ico") : (isColView ? getWorldIconSvgClient("collection", cleanCustomTitle, "ui-ico") : (isUniView ? getWorldIconSvgClient("universe", state.currentUniverseId || cleanCustomTitle, "ui-ico") : (isPerView ? uiIcoClient("user", "ui-ico") : "")))) + esc(cleanCustomTitle || customTitle))
          : (baseModeTitle + providerTitleSuffix);

        const showTop10Ranks = typeof shouldShowTop10RankBadgesClient === "function"
          ? shouldShowTop10RankBadgesClient()
          : (!state.isSearchMode && state.currentView === "discover" && state.mode === "trend" && !state.currentCompanyId);
        const isMixedMediaView = Boolean(state.isSearchMode || isColView || isUniView || isPerView);
        const curPage = Math.max(1, Number(state.page) || 1);
        const startPage = Math.max(1, Math.min(curPage, Number(state.startPage) || 1));
        const totPages = Math.max(curPage, Number(state.totalPages) || 1);
        const visiblePage = Math.max(1, Math.min(totPages, Number(state.visibleCatalogPage || curPage) || 1));
        const totalResNum = Math.max(state.items.length, Number(state.totalResults) || state.items.length);
        const isSpecialEmptyForHits = Boolean(isStudioView || isColView || isUniView || isPerView);
        const isVipZeroDecryptedState = Boolean(
          state.items.length === 0 &&
          !state.bypassFilters &&
          isCurrentUserVip() &&
          state.settings &&
          state.settings.onlyVipStreams &&
          !isSpecialEmptyForHits &&
          (typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0) === 0
        );
        const hitsLabel = isVipZeroDecryptedState && typeof getVipStreamsEmptyStateHitsLabelClient === "function"
          ? getVipStreamsEmptyStateHitsLabelClient()
          : ((!isColView && !isUniView && !isPerView && (totPages > 1 || totalResNum > state.items.length))
              ? (state.items.length + " geladen • " + totalResNum.toLocaleString("de-DE") + " Treffer")
              : (state.items.length + " Treffer"));
        const hasNextPage = Boolean(state.hasMorePages && curPage < totPages && state.items.length > 0);
        const canPaginateView = Boolean((state.currentView === "discover" || state.isSearchMode) && !isColView && !isUniView && !isPerView && (hasNextPage || totPages > 1) && state.items.length > 0);

        // Schlanker Auto-Load-Sentinel am Ende des Grids (mit 1-Klick-Nachladen & Seiten-Schnellwahl)
        let paginationBarHtml = "";
        if (canPaginateView) {
          paginationBarHtml = '<div id="infiniteScrollSentinel" class="load-more-wrap" style="padding:14px 12px;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap">' +
            '<span id="infiniteScrollStatusLabel" class="ui-inline" style="font-size:12px;color:var(--text-muted);font-weight:700">' +
              (hasNextPage
                ? (uiIcoClient("file", "ui-ico-xs") + 'Seite ' + curPage + ' von ' + totPages + ' geladen')
                : (uiIcoClient("check", "ui-ico-xs") + 'Alle ' + totPages + ' Seiten geladen')) +
            '</span>' +
            (hasNextPage ? (
              '<button type="button" id="manualLoadMoreBtn" class="page-counter-pill" style="background:rgba(14,165,233,0.16);border-color:rgba(14,165,233,0.48);color:var(--text)" onclick="loadMoreResults(false)" title="Nächste Katalogseite direkt laden">' + uiIcoClient("plus", "ui-ico-xs") + 'Seite ' + (curPage + 1) + ' laden</button>'
            ) : '') +
            (totPages > 1 ? (
              '<button type="button" id="bottomPageCounterPill" class="page-counter-pill" onclick="openPageJumpModalClient()" title="Gezielten Seitensprung öffnen">' + uiIcoClient("target", "ui-ico-xs") + 'Seite wählen (' + visiblePage + ' / ' + totPages + ') ▾</button>'
            ) : '') +
          '</div>';
        }

        tpMountSafeTemplateClient(root, heroSectionHtml +
          '<div class="section">' +
            '<div id="tpContinueWatchingMount" class="tp-cw-section" aria-label="Weiter schauen und zuletzt gesendet"></div>' +
            '<div id="tpDeltaSyncBadgeMount" class="tp-delta-sync-badge-wrap" aria-live="polite"></div>' +
            '<div id="floatingFilterMount">' + buildFloatingFilterBarHtml() + '</div>' +
            recentStripMountHtml +
            searchDetectedEntitiesHtml +
            franchiseActionBannerHtml +
            '<div class="section-title" style="margin-top:6px">' +
              '<span class="ui-inline">' + headerTitle + ' (<span id="sectionHitsCountLabel">' + hitsLabel + '</span>)</span>' +
              ((!isColView && !isUniView && !isPerView && totPages > 1)
                ? '<button type="button" id="sectionPageCounterPill" class="page-counter-pill" onclick="openPageJumpModalClient()" title="Klicken oder Enter für direkte Seitenwahl (TV & Touch)">' + uiIcoClient("file", "ui-ico-xs") + 'Seite ' + visiblePage + ' / ' + totPages + ' ▾</button>'
                : '') +
            '</div>' +
            '<div id="resultsGridContainer" class="carousel">' + (state.items.length > 0 ? (function() {
              const isTvGridPosterDiscover = Boolean(document.body && document.body.getAttribute("data-device") === "tv") && Number((typeof uiScale !== "undefined" && uiScale && uiScale.cover) || 100) <= 135;
              const isFireTvChunk = Boolean(document.body && document.body.getAttribute("data-tv-profile") === "firetv");
              const isTvChunk = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
              const isLiteChunk = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
              const chunkCapByDevice = isFireTvChunk ? 16 : (isLiteChunk ? 18 : (isTvChunk ? 20 : 40));
              const maxChunkCards = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0)
                ? Math.min(chunkCapByDevice, TP_CATALOG_RENDER_CHUNK_SIZE)
                : chunkCapByDevice;
              const firstChunk = state.items.slice(0, maxChunkCards);
              return firstChunk.map((it, idx) => buildCatalogCardHtmlClient(it, idx, {
                showTop10Ranks,
                isMixedMediaView,
                vipAllowed,
                vipDotAllowed,
                isTvGridPoster: isTvGridPosterDiscover,
                pageNum: it._pageNum || startPage
              })).join("") + paginationBarHtml;
            })() : (function() {
              const isSpecialEmpty = Boolean(isStudioView || isColView || isUniView || isPerView);
              const isOnlyVipEmptyView = Boolean(!state.bypassFilters && isCurrentUserVip() && state.settings && state.settings.onlyVipStreams && !isSpecialEmpty);
              const localCatalogCountEmpty = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
              const emptyWishBoardBtnHtml = (state.isSearchMode && typeof buildEmptySearchWishBoardBtnHtmlClient === "function")
                ? buildEmptySearchWishBoardBtnHtmlClient(state.searchQuery || "")
                : "";
              if (isOnlyVipEmptyView && localCatalogCountEmpty === 0) {
                if (typeof renderVipStreamsEmptyStateCardHtmlClient === "function") {
                  return renderVipStreamsEmptyStateCardHtmlClient({ wishBoardBtnHtml: emptyWishBoardBtnHtml });
                }
                return '<div class="tp-vip-empty-state-card is-warn" id="tpVipEmptyLibraryCard">' +
                  '<div class="section-title"><span class="ui-inline">' + uiIcoClient("lock", "ui-ico") + 'Deine Bibliothek wurde noch nicht synchronisiert</span></div>' +
                  '<p class="tp-vip-empty-state-desc">Für abspielbare VIP-Streams benötigt dieses Gerät deinen lokalen Film-Schlüssel (Zero-Knowledge).</p>' +
                  '<div class="tp-vip-empty-state-actions">' +
                    '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" onclick="triggerVipCatalogLoadOrKeySetupClient(this)">' + uiIcoClient("key", "ui-ico-sm") + '<span>Jetzt laden / Schlüssel einrichten</span></button>' +
                  '</div>' +
                '</div>';
              }
              const emptyTypoBtnHtml = (state.isSearchMode && state._searchTypoSuggestion)
                ? ('<button type="button" class="btn search-typo-banner-btn" onclick="applySearchTypoSuggestionClient(\\'' + escJs(state._searchTypoSuggestion) + '\\',true)">' + uiIcoClient("sparkles", "ui-ico-sm") + 'Meintest du „' + esc(state._searchTypoSuggestion) + '“?</button>')
                : "";
              if (isOnlyVipEmptyView && localCatalogCountEmpty > 0) {
                const localVipHeading = state.isSearchMode
                  ? ('Keine abspielbaren Treffer in deiner Bibliothek für „' + esc(state.searchQuery || "") + '“')
                  : ('Keine abspielbaren ' + (state.type === "s" ? "Serien" : "Filme") + ' in deiner lokalen Bibliothek für diese Filter');
                return '<div class="panel-box" style="grid-column:1 / -1;margin-top:6px">' +
                  '<div class="section-title"><span class="ui-inline">' + uiIcoClient("alert", "ui-ico") + localVipHeading + '</span></div>' +
                  '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">Lokal entschlüsselt: ' + localCatalogCountEmpty.toLocaleString("de-DE") + ' Titel (Zero-Leak lokal durchsucht). Passe Genre, Medientyp oder Suchbegriff an — oder wünsche dir den Titel direkt E2E-verschlüsselt:</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    emptyTypoBtnHtml +
                    emptyWishBoardBtnHtml +
                    (curPage > 1 ? '<button type="button" class="btn blue" onclick="jumpToPage(1)">' + uiIcoClient("arrow_left", "ui-ico-sm") + 'Zu Seite 1</button>' : '') +
                    (state.isSearchMode ? '<button type="button" class="btn" onclick="goHome()">' + uiIcoClient("home", "ui-ico-sm") + 'Zurück zum Katalog</button>' : '') +
                    '<button type="button" class="btn purple" onclick="toggleFilterSidebar()">' + uiIcoClient("menu", "ui-ico-sm") + 'Filter-Sidebar öffnen</button>' +
                    '<button type="button" class="btn" onclick="setDirectFilter(\\'vip_streams\\',\\'\\',\\'exclude\\')">' + uiIcoClient("x", "ui-ico-sm") + 'VIP-Filter deaktivieren</button>' +
                    '<button type="button" class="btn danger" onclick="setDirectFilter(\\'reset_all\\',\\'\\',\\'neutral\\')">' + uiIcoClient("trash", "ui-ico-sm") + 'Alle Filter zurücksetzen</button>' +
                  '</div>' +
                '</div>';
              }
              const emptyHeading = state.isSearchMode
                ? ('Keine Suchtreffer für „' + esc(state.searchQuery || "") + '“' + (curPage > 1 ? (' auf Seite ' + curPage) : ''))
                : isSpecialEmpty
                  ? ('Keine Titel in dieser Ansicht' + (curPage > 1 ? (' auf Seite ' + curPage) : ''))
                  : ('Keine Treffer mit dieser Filter-Kombination auf Seite ' + curPage);
              const emptySub = state.isSearchMode
                ? (localCatalogCountEmpty > 0
                    ? ('100 % lokal in ' + localCatalogCountEmpty.toLocaleString("de-DE") + ' Titeln gesucht (Zero-Leak). Fehlt der Titel noch? Setze ihn direkt E2E-verschlüsselt aufs Wunsch-Board:')
                    : 'Prüfe die Schreibweise, wechsle den Suchbereich oder setze den Titel direkt aufs Wunsch-Board:')
                : isSpecialEmpty
                  ? 'Kehre zum Katalog zurück oder passe aktive Filter an:'
                  : 'Passe in der linken Sidebar (Filter) einzelne Filter an oder setze alle Filter zurück:';
              return '<div class="panel-box" style="grid-column:1 / -1;margin-top:6px">' +
                '<div class="section-title"><span class="ui-inline">' + uiIcoClient("alert", "ui-ico") + emptyHeading + '</span></div>' +
                '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">' + emptySub + '</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                  emptyTypoBtnHtml +
                  emptyWishBoardBtnHtml +
                  (curPage > 1 ? '<button type="button" class="btn blue" onclick="jumpToPage(1)">' + uiIcoClient("arrow_left", "ui-ico-sm") + 'Zu Seite 1</button>' : '') +
                  ((state.isSearchMode || isSpecialEmpty) ? '<button type="button" class="btn" onclick="goHome()">' + uiIcoClient("home", "ui-ico-sm") + 'Zurück zum Katalog</button>' : '') +
                  '<button type="button" class="btn purple" onclick="toggleFilterSidebar()">' + uiIcoClient("menu", "ui-ico-sm") + 'Filter-Sidebar öffnen</button>' +
                  '<button type="button" class="btn danger" onclick="setDirectFilter(\\'reset_all\\',\\'\\',\\'neutral\\')">' + uiIcoClient("trash", "ui-ico-sm") + 'Alle Filter zurücksetzen</button>' +
                '</div>' +
              '</div>';
            })()) + '</div>' +
          '</div>');

        if (typeof mountContinueWatchingRowClient === "function") {
          try { mountContinueWatchingRowClient(); } catch (_cwe) {}
        }
        if (typeof window.renderDeltaSyncUpdateBadgeClient === "function") {
          try { window.renderDeltaSyncUpdateBadgeClient(); } catch (_dse) {}
        }
        if (isVipZeroDecryptedState && typeof syncDeviceOnboardingAutoCheckClient === "function") {
          try { syncDeviceOnboardingAutoCheckClient(); } catch (_ve) {}
        }

        // Paginiertes Chunk-Rendering (16 auf Fire TV, 18 im Smartphone-Lite-Modus, 20 auf TV, max. 40 sonst)
        const isFireTvTailChunk = Boolean(document.body && document.body.getAttribute("data-tv-profile") === "firetv");
        const isTvTailChunk = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const isLiteTailChunk = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
        const tailChunkCapByDevice = isFireTvTailChunk ? 16 : (isLiteTailChunk ? 18 : (isTvTailChunk ? 20 : 40));
        const renderChunkCap = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0)
          ? Math.min(tailChunkCapByDevice, TP_CATALOG_RENDER_CHUNK_SIZE)
          : tailChunkCapByDevice;
        if (state.items.length > renderChunkCap) {
          const chunkRenderSeq = catalogViewReqSeq;
          const isTvGridPosterChunk = Boolean(document.body && document.body.getAttribute("data-device") === "tv") && Number((typeof uiScale !== "undefined" && uiScale && uiScale.cover) || 100) <= 135;
          const scheduleChunkFn = typeof window.requestAnimationFrame === "function"
            ? window.requestAnimationFrame.bind(window)
            : (cb) => setTimeout(cb, 16);
          let nextChunkOffset = renderChunkCap;
          const appendNextRenderChunk = () => {
            if (chunkRenderSeq !== catalogViewReqSeq) return;
            const liveGrid = document.getElementById("resultsGridContainer");
            if (!liveGrid) return;
            const slice = state.items.slice(nextChunkOffset, nextChunkOffset + renderChunkCap);
            if (!slice.length) return;
            const baseIdx = nextChunkOffset;
            nextChunkOffset += slice.length;
            const chunkHtml = slice.map((it, idx) => buildCatalogCardHtmlClient(it, baseIdx + idx, {
              showTop10Ranks,
              isMixedMediaView,
              vipAllowed,
              vipDotAllowed,
              isTvGridPoster: isTvGridPosterChunk,
              pageNum: it._pageNum || startPage
            })).join("");
            const sentinelEl = document.getElementById("infiniteScrollSentinel") || liveGrid.querySelector(".load-more-wrap");
            if (sentinelEl && sentinelEl.parentNode) {
              sentinelEl.parentNode.insertBefore(tpBuildSafeFragmentFromTrustedTemplateClient(chunkHtml), sentinelEl);
            } else {
              tpAppendSafeTemplateClient(liveGrid, chunkHtml);
            }
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (nextChunkOffset < state.items.length) {
              scheduleChunkFn(appendNextRenderChunk);
            } else if (typeof observeDeferredCatalogCoversClient === "function") {
              observeDeferredCatalogCoversClient();
            }
          };
          scheduleChunkFn(appendNextRenderChunk);
        }

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }

        // Gestaffelte Bild-Ladepipeline (Slider #1 -> Slider #2..N + 1 Seite Cover -> IntersectionObserver + Infinite Scroll) starten
        preloadHeroSlidesAndUnlockCoversClient();

        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          const heroSlot = document.getElementById("heroBannerSlot");
          if (heroSlot) setTimeout(() => window.refreshModalAndEpisodeMarquees(heroSlot), 40);
        }
        if (typeof initDesktopCardSpecularSheenClient === "function") {
          initDesktopCardSpecularSheenClient();
        }
      }

      let clientFranchisesHubCache = null;

      function buildFranchiseColCardsHtmlClient(cols, genreFilter, localQuery) {
        const gf = String(genreFilter || "all");
        const q = String(localQuery || "").trim().toLowerCase();
        const filtered = (cols || []).filter(c => {
          if (!c) return false;
          if (gf !== "all" && String(c.genre || "") !== gf) return false;
          if (q && !String(c.name || "").toLowerCase().includes(q) && !String(c.genre || "").toLowerCase().includes(q)) return false;
          return true;
        });
        if (!filtered.length) {
          return '<div class="panel-box" style="grid-column:1 / -1;font-size:12.5px;color:var(--text-muted)">Keine kuratierte Filmreihe gefunden – klicke auf <b>Suchen</b>, um live bei TMDb nach allen Filmreihen zu suchen.</div>';
        }
        return filtered.map(c =>
          '<button class="btn" style="padding:10px 12px;font-size:12.5px;justify-content:flex-start;text-align:left;align-items:center;gap:8px" onclick="openCollectionView(' + Number(c.id) + ')">' +
            getWorldIconSvgClient("collection", c.name, "ui-ico-sm") +
            '<span style="display:flex;flex-direction:column;min-width:0;line-height:1.25">' +
              '<span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.name) + '</span>' +
              (c.genre ? '<span style="font-size:10.5px;color:var(--text-muted);font-weight:500">' + esc(c.genre) + '</span>' : '') +
            '</span>' +
          '</button>'
        ).join("");
      }

      function setFranchiseColGenreFilterClient(genre) {
        state.franchiseColGenre = String(genre || "all");
        const inp = document.getElementById("colSearchInput");
        const q = inp ? inp.value : "";
        const cols = (clientFranchisesHubCache && Array.isArray(clientFranchisesHubCache.cols)) ? clientFranchisesHubCache.cols : (FEATURED_COLLECTIONS_CLIENT || []);
        const grid = document.getElementById("colHubGrid");
        if (grid) tpMountSafeTemplateClient(grid, buildFranchiseColCardsHtmlClient(cols, state.franchiseColGenre, q));
        document.querySelectorAll("#colGenreFilterRow .btn").forEach(b => {
          const isMatch = String(b.dataset.genre || "all") === state.franchiseColGenre;
          b.classList.toggle("active", isMatch);
          b.classList.toggle("blue", isMatch);
          b.setAttribute("aria-pressed", isMatch ? "true" : "false");
        });
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      function onColHubSearchInputClient(val) {
        const cols = (clientFranchisesHubCache && Array.isArray(clientFranchisesHubCache.cols)) ? clientFranchisesHubCache.cols : (FEATURED_COLLECTIONS_CLIENT || []);
        const grid = document.getElementById("colHubGrid");
        if (grid) tpMountSafeTemplateClient(grid, buildFranchiseColCardsHtmlClient(cols, state.franchiseColGenre || "all", val));
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      async function loadFranchisesHub(tab) {
        const myReqSeq = ++catalogViewReqSeq;
        abortStaleCatalogViewRequestClient(false);
        if (tab) state.franchiseTab = tab;
        if (!state.franchiseColGenre) state.franchiseColGenre = "all";
        state.currentView = "franchises";
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        const root = document.getElementById("appRoot");
        const hasCachedHub = Boolean(clientFranchisesHubCache && Array.isArray(clientFranchisesHubCache.cols) && Array.isArray(clientFranchisesHubCache.unis));
        if (!hasCachedHub) {
          setBusyState(true, "⏳ Lade Welten, Themenwelten & Filmreihen...");
        }
        try {
          let cols;
          let unis;
          if (hasCachedHub) {
            cols = clientFranchisesHubCache.cols;
            unis = clientFranchisesHubCache.unis;
          } else {
            const localBootCols = Array.isArray(FEATURED_COLLECTIONS_CLIENT) ? FEATURED_COLLECTIONS_CLIENT : [];
            const localBootUnis = Array.isArray(CINEMATIC_UNIVERSES_CLIENT) ? CINEMATIC_UNIVERSES_CLIENT : [];
            const preferBootHub = Boolean(
              (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
              window._tpLastWorkerOffline === true ||
              (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient())
            );
            if (preferBootHub && (localBootCols.length > 0 || localBootUnis.length > 0)) {
              cols = localBootCols;
              unis = localBootUnis;
            } else {
              try {
                const [colsRes, unisRes] = await Promise.all([
                  apiFetchJson(API_BASE + "/collections"),
                  apiFetchJson(API_BASE + "/universes")
                ]);
                cols = (colsRes && Array.isArray(colsRes.collections) && colsRes.collections.length > 0) ? colsRes.collections : localBootCols;
                unis = (unisRes && Array.isArray(unisRes.universes) && unisRes.universes.length > 0) ? unisRes.universes : localBootUnis;
              } catch (_hubErr) {
                cols = localBootCols;
                unis = localBootUnis;
              }
            }
            if (cols.length > 0 || unis.length > 0) {
              clientFranchisesHubCache = { cols, unis };
            }
          }
          if (myReqSeq !== catalogViewReqSeq) return;
          const onlyUnis = unis.filter(u => u && u.category !== "theme");
          const onlyThemes = unis.filter(u => u && u.category === "theme");
          const curTab = (state.franchiseTab === "universes" || state.franchiseTab === "themes" || state.franchiseTab === "collections")
            ? state.franchiseTab
            : "universes";
          const isCols = curTab === "collections";
          const isThemes = curTab === "themes";
          const isUni = curTab === "universes";
          const colGenres = ["all", ...Array.from(new Set(cols.map(c => c && c.genre).filter(Boolean)))];

          const renderWorldCard = (u, badgeText) =>
            '<div class="panel-box f-pill neutral" role="button" tabindex="0" style="cursor:pointer;margin-bottom:0;display:block;border-radius:10px;padding:12px" onclick="openUniverseView(\\'' + escJs(u.id) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openUniverseView(\\'' + escJs(u.id) + '\\');}">' +
              '<div style="font-size:14px;font-weight:800;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between;gap:7px">' +
                '<span style="display:inline-flex;align-items:center;gap:7px">' + getWorldIconSvgClient("universe", u.id || u.name, "ui-ico") + '<span>' + esc(u.name) + '</span></span>' +
                '<span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:6px;background:rgba(56,189,248,0.14);color:#7dd3fc;flex-shrink:0">' + esc(badgeText) + '</span>' +
              '</div>' +
              '<div style="font-size:11.5px;color:var(--muted);line-height:1.45">' + esc(u.description || '') + '</div>' +
            '</div>';

          tpMountSafeTemplateClient(root, '<div class="section">' +
            '<div class="section-title tp-view-header">' +
              '<span class="tp-view-header-title"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg><span>Welten, Themen &amp; Filmreihen entdecken</span></span>' +
              '<div class="tp-view-header-actions">' +
                '<button type="button" class="btn ' + (isUni ? 'active blue' : '') + '" aria-pressed="' + (isUni ? 'true' : 'false') + '" onclick="loadFranchisesHub(\\'universes\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg>Filmuniversen (' + onlyUnis.length + ')</button>' +
                '<button type="button" class="btn ' + (isThemes ? 'active blue' : '') + '" aria-pressed="' + (isThemes ? 'true' : 'false') + '" onclick="loadFranchisesHub(\\'themes\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/></svg>Themenwelten (' + onlyThemes.length + ')</button>' +
                '<button type="button" class="btn ' + (isCols ? 'active blue' : '') + '" aria-pressed="' + (isCols ? 'true' : 'false') + '" onclick="loadFranchisesHub(\\'collections\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>Filmreihen (' + cols.length + ')</button>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="goHome()" title="Ansicht schließen · Zurück zum Katalog" aria-label="Ansicht schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
            (isCols ? (
              '<div class="floating-filter-bar" style="display:flex;gap:8px;margin-bottom:8px;padding:8px 12px;align-items:center">' +
                '<input id="colSearchInput" type="search" inputmode="search" autocomplete="off" aria-label="Filmreihe filtern oder suchen" class="tma-input" style="flex:1;padding:7px 12px;border-radius:8px;font-size:12.5px" placeholder="Filmreihe filtern oder live bei TMDb suchen (z.B. Scary Movie, Saw, Matrix, John Wick)..." oninput="onColHubSearchInputClient(this.value)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();searchCollectionsInHub();}else if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';onColHubSearchInputClient(\\'\\');}" />' +
                '<button class="btn blue" onclick="searchCollectionsInHub()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>TMDb-Suche</button>' +
              '</div>' +
              '<div id="colGenreFilterRow" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;padding:0 4px">' +
                colGenres.map(g => {
                  const isAct = (state.franchiseColGenre || "all") === g;
                  return '<button type="button" class="btn ' + (isAct ? 'active blue' : '') + '" aria-pressed="' + (isAct ? 'true' : 'false') + '" data-genre="' + esc(g) + '" style="font-size:11.5px;padding:5px 10px" onclick="setFranchiseColGenreFilterClient(\\'' + escJs(g) + '\\')">' + esc(g === "all" ? ("Alle (" + cols.length + ")") : g) + '</button>';
                }).join("") +
              '</div>' +
              '<div id="colHubGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;padding:4px">' +
                buildFranchiseColCardsHtmlClient(cols, state.franchiseColGenre || "all", "") +
              '</div>'
            ) : isThemes ? (
              '<div id="uniHubGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:10px;padding:4px">' +
                onlyThemes.map(u => renderWorldCard(u, "Themenwelt")).join("") +
              '</div>'
            ) : (
              '<div id="uniHubGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:10px;padding:4px">' +
                onlyUnis.map(u => renderWorldCard(u, "Universum")).join("") +
              '</div>'
            )) +
          '</div>');
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          const firstHubOption = root.querySelector("#colHubGrid .btn, #uniHubGrid .f-pill");
          if (firstHubOption && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(firstHubOption, false);
          } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
        } finally {
          if (myReqSeq === catalogViewReqSeq && !hasCachedHub) setBusyState(false);
        }
      }

      async function searchCollectionsInHub() {
        const inp = document.getElementById("colSearchInput");
        const q = inp ? inp.value.trim() : "";
        if (!q) return;
        if (inp && document.activeElement === inp) inp.blur();
        const qKey = q.toLowerCase();
        const cached = clientCollectionSearchCache.get(qKey);
        const isFresh = Boolean(cached && (Date.now() - cached.ts) < 600000);
        const colSearchUrl = API_BASE + "/collections?q=" + encodeURIComponent(q);
        const isInstant = isFresh || (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(colSearchUrl));
        const myColSearchSeq = (window._colHubSearchReqSeq = (window._colHubSearchReqSeq || 0) + 1);
        if (!isInstant) {
          setBusyState(true, '🔍 Suche Filmreihe "' + q + '"...');
        }
        try {
          const r = await fetchCollectionSearchCachedClient(q);
          if (window._colHubSearchReqSeq !== myColSearchSeq) return;
          const grid = document.getElementById("colHubGrid");
          if (!grid) return;
          const list = r?.results || [];
          if (list.length === 0) {
            tpMountSafeTemplateClient(grid, '<div class="panel-box">Keine Filmreihen zu "' + esc(q) + '" gefunden.</div>');
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            return;
          }
          tpMountSafeTemplateClient(grid, list
            .filter(c => c && Number.isFinite(Number(c.id)) && Number(c.id) > 0)
            .map(c => '<button type="button" class="btn" style="padding:9px 12px;font-size:12.5px" onclick="openCollectionView(' + Number(c.id) + ')">🍿 ' + esc(c.name) + '</button>')
            .join(""));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          const firstColBtn = grid.querySelector(".btn");
          if (firstColBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(firstColBtn, true);
          }
        } finally {
          if (!isInstant && window._colHubSearchReqSeq === myColSearchSeq) setBusyState(false);
        }
      }

      const clientCollectionDetailCache = new Map();
      const clientCollectionDetailInflight = new Map();
      const clientUniverseDetailCache = new Map();
      const clientUniverseDetailInflight = new Map();

      function getCanonicalCollectionCacheInfoClient(colId) {
        const colUrl = API_BASE + "/collections?id=" + encodeURIComponent(colId) + "&sort=year_asc";
        const vipTag = (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ? "vip" : "std";
        const colCacheKey = (typeof buildBrowserApiCacheKeyClient === "function")
          ? buildBrowserApiCacheKeyClient(colUrl)
          : (String(colId) + "_" + vipTag + "_" + (state.settings?.onlyVipStreams ? "ov1" : "ov0"));
        const cached = clientCollectionDetailCache.get(colCacheKey);
        const isFresh = Boolean(cached && (Date.now() - cached.ts) < 600000);
        return { url: colUrl, key: colCacheKey, cached: isFresh ? cached.data : null, isFresh };
      }

      async function fetchCollectionDetailCanonicalClient(colId) {
        const info = getCanonicalCollectionCacheInfoClient(colId);
        if (info.isFresh && info.cached) return info.cached;
        const hasLocalTmdbCol = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient() && typeof fetchLocalTmdbCollectionFallbackClient === "function");
        const useDirectCol = Boolean(typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient());
        let p = clientCollectionDetailInflight.get(info.key);
        if (!p) {
          p = (async () => {
            if (useDirectCol && hasLocalTmdbCol) {
              const localCol = await fetchLocalTmdbCollectionFallbackClient(colId).catch(() => null);
              if (localCol && localCol.ok !== false) return localCol;
            }
            try {
              const srvCol = await apiFetchJson(info.url);
              if (srvCol && srvCol.ok !== false) return srvCol;
            } catch (err) {
              if (!hasLocalTmdbCol) throw err;
            }
            if (hasLocalTmdbCol) {
              const localCol = await fetchLocalTmdbCollectionFallbackClient(colId).catch(() => null);
              if (localCol && localCol.ok !== false) return localCol;
            }
            throw new Error("COLLECTION_UNAVAILABLE");
          })().finally(() => {
            clientCollectionDetailInflight.delete(info.key);
          });
          clientCollectionDetailInflight.set(info.key, p);
        }
        const r = await p;
        if (r && r.ok !== false && Array.isArray(r.items)) {
          if (clientCollectionDetailCache.size >= 40) {
            const oldestKey = clientCollectionDetailCache.keys().next().value;
            if (oldestKey !== undefined) clientCollectionDetailCache.delete(oldestKey);
          }
          clientCollectionDetailCache.set(info.key, { ts: Date.now(), data: r });
        }
        return r;
      }

      function getUniverseConfigClient(uniId) {
        return (CINEMATIC_UNIVERSES_CLIENT || []).find(u => u && String(u.id) === String(uniId || "")) || null;
      }

      function getCanonicalUniverseCacheInfoClient(uniId) {
        const uniCfg = getUniverseConfigClient(uniId);
        const uniDefaultSort = (uniCfg && uniCfg.defaultSort) ? uniCfg.defaultSort : "year_asc";
        const uniUrl = API_BASE + "/universes?id=" + encodeURIComponent(uniId) + "&sort=" + encodeURIComponent(uniDefaultSort);
        const vipTag = (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ? "vip" : "std";
        const uniCacheKey = (typeof buildBrowserApiCacheKeyClient === "function")
          ? buildBrowserApiCacheKeyClient(uniUrl)
          : (String(uniId) + "_" + uniDefaultSort + "_" + vipTag + "_" + (state.settings?.onlyVipStreams ? "ov1" : "ov0"));
        const cached = clientUniverseDetailCache.get(uniCacheKey);
        const isFresh = Boolean(cached && (Date.now() - cached.ts) < 600000);
        return { url: uniUrl, key: uniCacheKey, defaultSort: uniDefaultSort, cached: isFresh ? cached.data : null, isFresh };
      }

      async function fetchUniverseDetailCanonicalClient(uniId) {
        const info = getCanonicalUniverseCacheInfoClient(uniId);
        if (info.isFresh && info.cached) return info.cached;
        const hasLocalTmdbUni = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient() && typeof fetchLocalTmdbUniverseFallbackClient === "function");
        const useDirectUni = Boolean(typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient());
        let p = clientUniverseDetailInflight.get(info.key);
        if (!p) {
          p = (async () => {
            if (useDirectUni && hasLocalTmdbUni) {
              const localUni = await fetchLocalTmdbUniverseFallbackClient(uniId).catch(() => null);
              if (localUni && localUni.ok !== false) return localUni;
            }
            try {
              const srvUni = await apiFetchJson(info.url);
              if (srvUni && srvUni.ok !== false) return srvUni;
            } catch (err) {
              if (!hasLocalTmdbUni) throw err;
            }
            if (hasLocalTmdbUni) {
              const localUni = await fetchLocalTmdbUniverseFallbackClient(uniId).catch(() => null);
              if (localUni && localUni.ok !== false) return localUni;
            }
            throw new Error("UNIVERSE_UNAVAILABLE");
          })().finally(() => {
            clientUniverseDetailInflight.delete(info.key);
          });
          clientUniverseDetailInflight.set(info.key, p);
        }
        const r = await p;
        if (r && r.ok !== false && Array.isArray(r.items)) {
          if (clientUniverseDetailCache.size >= 30) {
            const oldestKey = clientUniverseDetailCache.keys().next().value;
            if (oldestKey !== undefined) clientUniverseDetailCache.delete(oldestKey);
          }
          clientUniverseDetailCache.set(info.key, { ts: Date.now(), data: r });
        }
        return r;
      }

      async function openCollectionView(colId, sortOverride = null) {
        const myReqSeq = ++catalogViewReqSeq;
        abortStaleCatalogViewRequestClient(false);
        closeDetailModalForViewNavigationClient();
        const isSameColView = state.currentView === "collection" && String(state.currentCollectionId || "") === String(colId || "");
        if (sortOverride) {
          state.sort = sortOverride;
        } else if (!isSameColView) {
          state.sort = "default";
        }
        const effSort = sanitizeSortForCurrentContextClient(state.sort || "default");
        if (
          isSameColView &&
          Array.isArray(state.items) &&
          state.items.length > 0
        ) {
          const safeSameCol = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(state.items, "m")
            : state.items;
          state.items = sortMediaItemsLocallyClient(safeSameCol, effSort, "year_asc");
          rebuildHeroSlides(state.items);
          renderDiscover("🍿 Filmreihe: " + (state.currentCollectionName || "Kollektion"));
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("collection", { refId: state.currentCollectionId, refName: state.currentCollectionName });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
          return;
        }
        const colInfo = getCanonicalCollectionCacheInfoClient(colId);
        const isInstantCol = colInfo.isFresh || (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(colInfo.url));
        if (!isInstantCol) setBusyState(true, "🍿 Lade Filmreihe...");
        try {
          const r = await fetchCollectionDetailCanonicalClient(colId);
          if (myReqSeq !== catalogViewReqSeq) return;
          if (!r || !r.ok) return;
          state.isSearchMode = false;
          state.currentView = "collection";
          if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
          if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
          state.currentCollectionId = r.id || colId;
          state.currentCollectionName = r.name || "Filmreihe";
          state.currentUniverseId = null;
          const safeColItems = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(r.items || [], "m")
            : (r.items || []);
          state.items = sortMediaItemsLocallyClient(safeColItems, effSort, "year_asc");
          rebuildHeroSlides(state.items);
          renderDiscover("🍿 Filmreihe: " + (r.name || "Kollektion"));
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("collection", { refId: state.currentCollectionId, refName: state.currentCollectionName });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(true);
        } finally {
          if (myReqSeq === catalogViewReqSeq && !isInstantCol) setBusyState(false);
        }
      }

      async function openUniverseView(uniId, sortOverride = null) {
        const myReqSeq = ++catalogViewReqSeq;
        abortStaleCatalogViewRequestClient(false);
        closeDetailModalForViewNavigationClient();
        const uniCfg = getUniverseConfigClient(uniId);
        const uniDefaultSort = (uniCfg && uniCfg.defaultSort) ? uniCfg.defaultSort : "year_asc";
        const isSameUniView = state.currentView === "universe" && String(state.currentUniverseId || "") === String(uniId || "");
        if (sortOverride) {
          state.sort = sortOverride;
        } else if (!isSameUniView) {
          state.sort = "default";
        }
        const effSort = sanitizeSortForCurrentContextClient(state.sort || "default");
        if (
          isSameUniView &&
          Array.isArray(state.items) &&
          state.items.length > 0
        ) {
          const safeSameUni = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(state.items)
            : state.items;
          state.items = sortMediaItemsLocallyClient(safeSameUni, effSort, state.currentUniverseDefaultSort || uniDefaultSort);
          rebuildHeroSlides(state.items);
          renderDiscover((state.currentUniverseIcon || "🌌") + " " + (state.currentUniverseName || "Filmuniversum"));
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("universe", { refId: state.currentUniverseId, refName: state.currentUniverseName });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
          return;
        }
        const uniInfo = getCanonicalUniverseCacheInfoClient(uniId);
        const isInstantUni = uniInfo.isFresh || (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(uniInfo.url));
        if (!isInstantUni) setBusyState(true, (uniCfg && uniCfg.category === "theme") ? "✨ Lade Themenwelt..." : "🌌 Lade Filmuniversum...");
        try {
          const r = await fetchUniverseDetailCanonicalClient(uniId);
          if (myReqSeq !== catalogViewReqSeq) return;
          if (!r || !r.ok) return;
          const resolvedDefaultSort = r.defaultSort || uniDefaultSort;
          state.isSearchMode = false;
          state.currentView = "universe";
          if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
          if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
          state.currentUniverseId = r.id || uniId;
          state.currentUniverseName = r.name || "Filmuniversum";
          state.currentUniverseIcon = r.icon || "🌌";
          state.currentUniverseCategory = r.category || (uniCfg && uniCfg.category) || "universe";
          state.currentUniverseDefaultSort = resolvedDefaultSort;
          state.currentCollectionId = null;
          const safeUniItems = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(r.items || [])
            : (r.items || []);
          state.items = sortMediaItemsLocallyClient(safeUniItems, effSort, resolvedDefaultSort);
          rebuildHeroSlides(state.items);
          renderDiscover((r.icon || "🌌") + " " + (r.name || "Filmuniversum"));
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("universe", { refId: state.currentUniverseId, refName: state.currentUniverseName });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(true);
        } finally {
          if (myReqSeq === catalogViewReqSeq && !isInstantUni) setBusyState(false);
        }
      }

      let saveCollectionInFlight = false;
      async function saveWholeCollectionOrUniverseTma(kind, _refId) {
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        if (!canUseWl) { openAccountModal(); return; }
        if (saveCollectionInFlight) return;
        const itemsToSave = Array.isArray(state.items) ? state.items.filter(it => it && it.id) : [];
        if (itemsToSave.length === 0 || !window.TelePortCatalog || typeof window.TelePortCatalog.setWatchlistItem !== "function") {
          showHudToast("⚠️ Keine Titel zum Speichern geladen.");
          return;
        }
        saveCollectionInFlight = true;
        const isLocalZeroWorker = Boolean(
          typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
          window.TelePortCatalog.isLocalZeroWorkerEnvironment()
        );
        setBusyState(true, "💾 Speichere " + (kind === "col" ? "Filmreihe" : "Filmuniversum") + " in deiner E2E-Merkliste...");
        try {
          let addedCount = 0;
          for (let i = 0; i < itemsToSave.length; i++) {
            const it = itemsToSave[i];
            const normType = (it.media_type === "tv" || it.typeCode === "s") ? "s" : "m";
            const canonicalMediaId = typeof toCanonicalMediaIdClient === "function"
              ? toCanonicalMediaIdClient(normType, it.id)
              : ((normType === "s" ? "tv_" : "m_") + it.id);
            await window.TelePortCatalog.setWatchlistItem({
              media_id: canonicalMediaId,
              is_deleted: 0,
              item: {
                title: String(it.title || it.name || ("Titel #" + it.id)),
                media_type: normType === "s" ? "tv" : "movie",
                tmdb_id: Number(it.id || 0),
                year: String(it.release_date || it.first_air_date || it.year || "").slice(0, 4),
                poster_path: String(it.poster_path || it.poster || ""),
                vote_average: Number(it.vote_average || it.rating || 0) || 0,
                genres: Array.isArray(it.genres) ? it.genres.join(", ") : String(it.genres || "")
              }
            }, !isLocalZeroWorker);
            if (typeof syncCardWishlistBadgeInDom === "function") {
              syncCardWishlistBadgeInDom(normType, it.id, true, false);
            }
            addedCount++;
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            syncWishlistFromTelePortV1Client();
          }
          showHudToast("✅ " + addedCount + " Titel E2E-verschlüsselt in deiner Merkliste gespeichert!");
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Speichern fehlgeschlagen."));
        } finally {
          saveCollectionInFlight = false;
          setBusyState(false);
        }
      }

      function buildActorAvatarFallbackSvgClient(actorName) {
        const clean = String(actorName || "Cast").trim();
        const parts = clean.split(/\\s+/).filter(Boolean);
        const initials = parts.length >= 2
          ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
          : clean.slice(0, 2).toUpperCase();
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="360" viewBox="0 0 240 360">' +
          '<defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#090d18"/></linearGradient></defs>' +
          '<rect width="240" height="360" rx="12" fill="url(#ag)"/>' +
          '<circle cx="120" cy="128" r="44" fill="#334155"/>' +
          '<path d="M44 268 C44 198 196 198 196 268" fill="#334155"/>' +
          '<text x="120" y="142" fill="#f8fafc" font-family="sans-serif" font-size="30" font-weight="800" text-anchor="middle">' + esc(initials) + '</text>' +
        '</svg>';
        return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
      }

      function syncDetailCarouselSideButtonsClient(trackEl) {
        if (!trackEl || !trackEl.isConnected) return;
        let prevBtn = trackEl._cachedCarouselPrevBtn;
        let nextBtn = trackEl._cachedCarouselNextBtn;
        if (prevBtn === undefined || nextBtn === undefined || (prevBtn && !prevBtn.isConnected)) {
          const wrap = trackEl.closest ? trackEl.closest(".detail-carousel-wrap") : null;
          if (!wrap) return;
          prevBtn = wrap.querySelector(".detail-carousel-side-btn.prev");
          nextBtn = wrap.querySelector(".detail-carousel-side-btn.next");
          trackEl._cachedCarouselPrevBtn = prevBtn || null;
          trackEl._cachedCarouselNextBtn = nextBtn || null;
        }
        if (trackEl.clientWidth <= 0) return;
        const maxScroll = Math.max(0, trackEl.scrollWidth - trackEl.clientWidth);
        if (prevBtn) {
          prevBtn.classList.toggle("is-edge-disabled", trackEl.scrollLeft <= 6);
        }
        if (nextBtn) {
          nextBtn.classList.toggle("is-edge-disabled", maxScroll <= 6 || trackEl.scrollLeft >= maxScroll - 6);
        }
      }

      function hydrateVisibleHorizontalTrackImagesClient(trackEl) {
        if (!trackEl || typeof hydrateLazyCoverImageClient !== "function") return;
        const pending = trackEl.querySelectorAll("img.lazy-cover-img[data-lazy-src]");
        if (!pending || pending.length === 0) return;
        if (trackEl.classList.contains("detail-cast-track") || pending.length <= 16) {
          for (let i = 0; i < pending.length; i++) hydrateLazyCoverImageClient(pending[i]);
          return;
        }
        const trackRect = trackEl.getBoundingClientRect ? trackEl.getBoundingClientRect() : null;
        if (!trackRect || trackRect.width <= 0) return;
        const leftBound = trackRect.left - 320;
        const rightBound = trackRect.right + 420;
        // Phase 1 (Batch Read): measure all pending images before any src/attribute write
        const toHydrate = [];
        for (let i = 0; i < pending.length; i++) {
          const img = pending[i];
          const r = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
          if (!r || (r.right >= leftBound && r.left <= rightBound)) {
            toHydrate.push(img);
          }
        }
        // Phase 2 (Batch Write): hydrate visible images without triggering interleaved reflows
        for (let i = 0; i < toHydrate.length; i++) {
          hydrateLazyCoverImageClient(toHydrate[i]);
        }
      }

      function scrollDetailHorizontalTrackClient(trackId, dir, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const el = document.getElementById(trackId);
        if (!el) return;
        hydrateVisibleHorizontalTrackImagesClient(el);
        const step = Math.max(260, Math.round(el.clientWidth * 0.76));
        const scrollBeh = typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth";
        try {
          el.scrollBy({ left: dir * step, behavior: scrollBeh });
        } catch (_e) {
          el.scrollLeft += dir * step;
        }
        setTimeout(() => {
          syncDetailCarouselSideButtonsClient(el);
          hydrateVisibleHorizontalTrackImagesClient(el);
        }, scrollBeh === "auto" ? 30 : 320);
      }

      function initDetailHorizontalDragScrollClient(containerEl) {
        const root = containerEl || document.getElementById("modalRoot");
        if (!root) return;
        const isTvCarousel = Boolean(document.body && document.body.dataset && document.body.dataset.device === "tv");
        const tracks = root.querySelectorAll(".detail-cast-track, .detail-similar-track");
        tracks.forEach(track => {
          syncDetailCarouselSideButtonsClient(track);
          setTimeout(() => { if (track.isConnected) syncDetailCarouselSideButtonsClient(track); }, 140);
          if (track._dragScrollBound) return;
          track._dragScrollBound = true;

          let carouselScrollRafPending = false;
          track.addEventListener("scroll", () => {
            if (carouselScrollRafPending) return;
            carouselScrollRafPending = true;
            requestAnimationFrame(() => {
              carouselScrollRafPending = false;
              syncDetailCarouselSideButtonsClient(track);
              hydrateVisibleHorizontalTrackImagesClient(track);
            });
          }, { passive: true });

          if (isTvCarousel) return;

          let isDown = false;
          let startX = 0;
          let scrollLeftStart = 0;
          let movedDist = 0;

          track.addEventListener("mousedown", (e) => {
            if (e.button !== 0) return;
            isDown = true;
            movedDist = 0;
            startX = e.pageX - track.offsetLeft;
            scrollLeftStart = track.scrollLeft;
          });
          track.addEventListener("mouseleave", () => {
            if (!isDown) return;
            isDown = false;
            track.classList.remove("is-dragging");
          });
          track.addEventListener("mouseup", () => {
            if (!isDown) return;
            isDown = false;
            track.classList.remove("is-dragging");
            if (movedDist > 7) {
              track._suppressClickUntil = Date.now() + 220;
            }
          });
          track.addEventListener("mousemove", (e) => {
            if (!isDown) return;
            const x = e.pageX - track.offsetLeft;
            const walk = x - startX;
            movedDist = Math.max(movedDist, Math.abs(walk));
            if (movedDist > 5) {
              e.preventDefault();
              track.classList.add("is-dragging");
              track.scrollLeft = scrollLeftStart - walk * 1.25;
            }
          });
          track.addEventListener("click", (e) => {
            if (track._suppressClickUntil && Date.now() < track._suppressClickUntil) {
              e.preventDefault();
              e.stopPropagation();
            }
          }, true);
        });
      }
