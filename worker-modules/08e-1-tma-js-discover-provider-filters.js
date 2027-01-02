      async function openStudioView(companyId, companyName, presetStudioId = "") {
        closeDetailModalForViewNavigationClient();
        closeAutocomplete();
        if (presetStudioId) {
          prepareDiscoverContextFromModal();
          await setDirectFilter("studio", presetStudioId, "force_include");
          return;
        }
        state.isSearchMode = false;
        state.searchFocused = false;
        state.searchQuery = "";
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = String(companyId || "").trim();
        state.currentCompanyName = String(companyName || "Filmstudio").trim();
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
        await loadDiscover(state.type || "m", state.genreId || "all", "pop", state.sort || "default", false, true, 1);
      }

      function clearStudioView() {
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1);
      }

      function closeDetailModalForViewNavigationClient() {
        if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
          stopDetailBackgroundVideoTeaserClient();
        }
        if (typeof window.disconnectDetailBelowFoldObserverClient === "function") {
          window.disconnectDetailBelowFoldObserverClient();
        }
        if (window._detailMarqueeRefreshTimer) {
          clearTimeout(window._detailMarqueeRefreshTimer);
          window._detailMarqueeRefreshTimer = null;
        }
        if (typeof activeDetailReqSeq === "number") activeDetailReqSeq++;
        if (typeof activeSeasonReqSeq === "number") activeSeasonReqSeq++;
        if (typeof personSpotlightReqSeq === "number") personSpotlightReqSeq++;
        if (typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
        if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
        if (typeof tpV1MovieQualitiesReqSeq === "number") tpV1MovieQualitiesReqSeq++;
        if (typeof epCorrSearchReqSeq === "number") epCorrSearchReqSeq++;
        if (typeof activeEpisodeCorrectionState !== "undefined") activeEpisodeCorrectionState = null;
        if (typeof activeMediaReportState !== "undefined") activeMediaReportState = null;
        if (typeof activeEpisodeStoryState !== "undefined") activeEpisodeStoryState = null;
        if (typeof lastSubModalTriggerEl !== "undefined") lastSubModalTriggerEl = null;
        if (typeof resetDetailCurtainStateClient === "function") {
          resetDetailCurtainStateClient(true);
        }
        if (typeof modalDeliveryConfigExpanded !== "undefined") {
          modalDeliveryConfigExpanded = false;
        }
        if (typeof resetDetailStreamDrawersStateClient === "function") {
          resetDetailStreamDrawersStateClient();
        }
        if (document.body) {
          document.body.classList.remove("modal-open-pause-hero", "detail-scrolled");
        }
        if (typeof stopBotCodePollClient === "function") {
          stopBotCodePollClient();
        }
        const m = document.getElementById("modalRoot");
        if (m) tpClearElClient(m);
        const spotRoot = document.getElementById("personSpotlightOverlayRoot");
        if (spotRoot) tpClearElClient(spotRoot);
        const subRoot = document.getElementById("subModalOverlayRoot");
        if (subRoot) tpClearElClient(subRoot);
        if (state) state.activeDetails = null;
        if (typeof activeSeasonCacheEpisodes !== "undefined") activeSeasonCacheEpisodes = [];
        if (typeof activeSeasonCacheSeriesId !== "undefined") activeSeasonCacheSeriesId = null;
        if (typeof activeSeasonCacheSeason !== "undefined") activeSeasonCacheSeason = null;
        if (typeof activePersonSpotlightItemsCache !== "undefined") activePersonSpotlightItemsCache = [];
        window._activeModalArchiveDownloads = [];
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof window.syncNativeKeepScreenOnClient === "function") {
          window.syncNativeKeepScreenOnClient();
        }
        if (typeof window.notifyTvSyncDetailClosedClient === "function") {
          window.notifyTvSyncDetailClosedClient(false);
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
      }

      let catalogViewReqSeq = 0;
      let catalogViewAbortCtrl = null;

      function abortStaleCatalogViewRequestClient(createNext = false) {
        if (catalogViewAbortCtrl) {
          try { catalogViewAbortCtrl.abort(); } catch (_e) {}
          catalogViewAbortCtrl = null;
        }
        if (createNext && typeof AbortController === "function") {
          catalogViewAbortCtrl = new AbortController();
          return catalogViewAbortCtrl.signal;
        }
        return null;
      }

      async function openPersonView(personId, personName, sortOverride = null) {
        const myReqSeq = ++catalogViewReqSeq;
        abortStaleCatalogViewRequestClient(false);
        closeDetailModalForViewNavigationClient();
        closeAutocomplete();
        const isSamePersonView = state.currentView === "person" && String(state.currentPersonId || "") === String(personId || "");
        if (sortOverride) {
          state.sort = sortOverride;
        } else if (!isSamePersonView) {
          state.sort = "default";
        }
        const effSort = sanitizeSortForCurrentContextClient(state.sort || "default");
        if (
          isSamePersonView &&
          Array.isArray(state.items) &&
          state.items.length > 0
        ) {
          const safeSamePerson = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(state.items)
            : state.items;
          state.items = sortMediaItemsLocallyClient(safeSamePerson, effSort, "pop_desc");
          renderDiscover("🌟 Person: " + (state.currentPersonName || personName || "Person"));
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("person", { refId: personId, refName: state.currentPersonName || personName || "Person" });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
          return;
        }
        state.isSearchMode = true;
        state.currentView = "person";
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();

        state.currentPersonId = personId;

        state.currentPersonName = personName || "Person";
        state.searchQuery = personName || "";
        state.filtersCollapsedInSearch = false;
        const inp = document.getElementById("searchInput");
        if (inp && personName) inp.value = personName;
        if (inp && document.activeElement === inp) inp.blur();
        updateSearchClearBtnVisibility();
        const personUrl =
          API_BASE + "/search?personId=" + encodeURIComponent(personId) +
          "&sort=pop_desc";
        const isOfflinePerson = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient()) ||
          state._v1OnlyDiscoverMode ||
          state._v1OnlySearchMode
        );
        const hasLocalTmdbPerson = Boolean(
          typeof hasLocalTmdbApiKeyClient === "function" &&
          hasLocalTmdbApiKeyClient() &&
          typeof fetchLocalTmdbPersonCreditsFallbackClient === "function"
        );
        const isInstantPerson = !isOfflinePerson && typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(personUrl);
        if (!isInstantPerson) {
          setBusyState(true, '🌟 Lade Filme & Serien mit "' + (personName || personId) + '"...');
        }
        try {
          let res = null;
          if (isOfflinePerson && hasLocalTmdbPerson) {
            res = await fetchLocalTmdbPersonCreditsFallbackClient(personId, personName).catch(() => null);
          } else {
            try {
              res = await apiFetchJson(personUrl);
              if (res && res.ok !== false && window._tpLastWorkerOffline === true) {
                window._tpLastWorkerOffline = false;
                if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
                if (typeof rerenderMountedLocalTmdbCardsClient === "function") rerenderMountedLocalTmdbCardsClient();
              }
            } catch (personErr) {
              if (personErr && personErr.name === "AbortError") return;
              if (hasLocalTmdbPerson) {
                res = await fetchLocalTmdbPersonCreditsFallbackClient(personId, personName).catch(() => null);
              } else {
                res = null;
              }
            }
            if ((!res || res.ok === false || !Array.isArray(res.items)) && hasLocalTmdbPerson) {
              res = await fetchLocalTmdbPersonCreditsFallbackClient(personId, personName).catch(() => null);
            }
          }
          if (myReqSeq !== catalogViewReqSeq) return;
          if (!res || !Array.isArray(res.items)) {
            if (!hasLocalTmdbPerson && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
              maybePromptLocalTmdbFallbackModalClient({
                reason: "offline",
                onSaved: () => searchByPerson(personId, personName, sortOverride)
              });
            }
            showHudToast("⚠️ Filmografie konnte aktuell nicht geladen werden.");
            return;
          }
          const enrichedItems = res.items.map(it => {
            if (!it || typeof enrichUiItemWithTelePortV1BadgeClient !== "function") return it;
            const tc = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
            return enrichUiItemWithTelePortV1BadgeClient(it, tc);
          });
          const safePersonItems = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(enrichedItems)
            : enrichedItems;
          state.items = sortMediaItemsLocallyClient(safePersonItems, effSort, "pop_desc");
          state.totalPages = 1;
          state.hasMorePages = false;
          state.currentPersonName = res.personName || personName || "Person";
          renderDiscover("🌟 Person: " + state.currentPersonName);
          if (typeof window.notifyTvSyncViewChangedClient === "function") {
            window.notifyTvSyncViewChangedClient("person", { refId: personId, refName: state.currentPersonName });
          }
          if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
        } finally {
          if (myReqSeq === catalogViewReqSeq && !isInstantPerson) setBusyState(false);
        }
      }

      function switchType(t) {
        if (document.getElementById("modalRoot")?.childNodes?.length) {
          closeDetailModal();
        }
        if (state.type === t && !state.isSearchMode && state.currentView === "discover" && !state.currentCompanyId && state.genreId === "all") return;
        pushHistory(() => loadDiscover(state.type, state.genreId, state.mode, state.sort));
        state.type = t;
        state.genres = t === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
        state.genreId = "all";
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.isSearchMode = false;
        state.searchFocused = false;
        state.searchQuery = "";
        const searchInpEl = document.getElementById("searchInput");
        if (searchInpEl) searchInpEl.value = "";
        if (typeof updateSearchClearBtnVisibility === "function") updateSearchClearBtnVisibility();
        if (typeof closeAutocomplete === "function") closeAutocomplete();
        if (typeof closeSearchGenreDropdownOverlay === "function") closeSearchGenreDropdownOverlay();
        if (typeof collapseMobileSearchBarClient === "function") collapseMobileSearchBarClient();
        document.body.classList.remove("search-active-dim");
        updateMediaModeIndicatorDom();
        loadDiscover(t, "all", "trend", "default", false, false);
      }

      const CLIENT_PLATFORM_ID_ALIASES = {
        disney: "disneyplus",
        apple: "appletv",
        sky: "wow",
        paramount: "paramountplus",
        rtl: "rtlplus",
        magenta: "magentatv",
        ard: "ard_zdf",
        zdf: "ard_zdf"
      };

      function normalizePlatformIdClient(pid) {
        const clean = String(pid || "").trim().toLowerCase();
        return CLIENT_PLATFORM_ID_ALIASES[clean] || clean;
      }

      function getPlatformDisplayLabelClient(pid) {
        const normId = normalizePlatformIdClient(pid);
        const pl = PLATFORM_OPTIONS_CLIENT.find(p => p.id === normId);
        return pl ? pl.label : String(pid || "");
      }

      function isLocalCatalogOnlyDiscoverClient(settingsOverride = null) {
        const s = settingsOverride || state.settings || {};
        if (state.isSearchMode || state.currentView !== "discover" || state.currentCompanyId) return false;
        const vipCapable = typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false;
        if (!vipCapable) return false;
        const isVipActive = Boolean(s.onlyVipStreams);
        const activeQ = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(s)
          : (s.quickFilter4k ? "4k" : "");
        if (!isVipActive && !activeQ && !s.quickFilterDe) return false;
        const incPlats = Array.isArray(s.includedPlatforms) ? s.includedPlatforms.filter(Boolean) : [];
        const excPlats = Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms.filter(Boolean) : [];
        const incStudios = Array.isArray(s.includedStudios) ? s.includedStudios.filter(Boolean) : [];
        const excStudios = Array.isArray(s.excludedStudios) ? s.excludedStudios.filter(Boolean) : [];
        if (incPlats.length > 0 || excPlats.length > 0 || incStudios.length > 0 || excStudios.length > 0) return false;
        return true;
      }

      // Zentrale Standard-Sortierlogik pro Ansicht & Modus (Single Source of Truth für Dropdown, lokale Sortierung & Backend-Sync)
      function resolveCatalogDefaultSortSpecClient(overrideMode = null) {
        const s = state.settings || {};
        const isColView = state.currentView === "collection" && Boolean(state.currentCollectionId);
        const isUniView = state.currentView === "universe" && Boolean(state.currentUniverseId);
        const isPerView = state.currentView === "person" && Boolean(state.currentPersonId);
        const curMode = String(overrideMode || state.mode || "trend");
        const isLocalOnly = isLocalCatalogOnlyDiscoverClient(s);

        if (isColView || isUniView) {
          return { sortKey: "year_asc", label: "Chronologisch ▲", distinctLabel: true };
        }
        if (isPerView) {
          return { sortKey: "pop_desc", label: "Beliebt ▼", distinctLabel: false };
        }
        if (state.isSearchMode) {
          return { sortKey: "pop_desc", label: "Relevanz", distinctLabel: true };
        }
        if (curMode === "new") {
          return { sortKey: "year_desc", label: "Neueste ▼", distinctLabel: false };
        }
        if (curMode === "top") {
          return { sortKey: "rating_desc", label: "Bewertung ▼", distinctLabel: false };
        }
        if (curMode === "gems") {
          return { sortKey: "rating_desc", label: "Geheimtipps ▼", distinctLabel: true };
        }
        if (curMode === "pop" || state.currentCompanyId) {
          return { sortKey: "pop_desc", label: "Beliebt ▼", distinctLabel: false };
        }
        if (isLocalOnly) {
          return { sortKey: "added_desc", label: "Zuletzt hinzugefügt ▼", distinctLabel: false };
        }
        return { sortKey: "pop_desc", label: "Trending", distinctLabel: true };
      }

      function sanitizeSortForCurrentContextClient(sortVal, overrideMode = null) {
        const raw = String(sortVal || "default").trim() || "default";
        if (raw === "default") return "default";
        const s = state.settings || {};
        const vipCapable = typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false;
        const activeQ = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(s)
          : (s.quickFilter4k ? "4k" : "");
        const allowAddedSort = Boolean(vipCapable && (s.onlyVipStreams || activeQ || s.quickFilterDe));
        if (!allowAddedSort && (raw === "added_desc" || raw === "added_asc")) {
          return "default";
        }
        const curMode = String(overrideMode || state.mode || "trend");
        const isDiscoverView = !state.isSearchMode && state.currentView === "discover";
        const isLocalOnly = isLocalCatalogOnlyDiscoverClient(s);
        const hasContextFilter = Boolean(
          (state.genreId && state.genreId !== "all") ||
          state.currentCompanyId ||
          (Array.isArray(s.includedPlatforms) && s.includedPlatforms.length > 0) ||
          Boolean(activeQ) ||
          s.quickFilterDe ||
          (Array.isArray(s.includedGenres) && s.includedGenres.length > 0) ||
          (Array.isArray(s.includedStudios) && s.includedStudios.length > 0) ||
          (Array.isArray(s.includedEras) && s.includedEras.length > 0)
        );
        if (isDiscoverView && curMode === "trend" && !isLocalOnly && !hasContextFilter) {
          return "default";
        }
        if (isLocalOnly && isDiscoverView && raw === "dir_asc") {
          return flipSortDirectionClient(resolveCatalogDefaultSortSpecClient(curMode).sortKey);
        }
        if (raw === "dir_asc" && (!isDiscoverView || (curMode === "trend" && !isLocalOnly))) {
          return "default";
        }
        return raw;
      }

      function shouldShowTop10RankBadgesClient() {
        if (state.isSearchMode || state.currentView !== "discover" || state.mode !== "trend" || state.currentCompanyId) {
          return false;
        }
        if (isLocalCatalogOnlyDiscoverClient()) {
          return false;
        }
        const curSort = sanitizeSortForCurrentContextClient(state.sort || "default", state.mode);
        return curSort === "default";
      }

      function flipSortDirectionClient(sortKey) {
        const k = String(sortKey || "pop_desc");
        if (k.endsWith("_desc")) return k.slice(0, -5) + "_asc";
        if (k.endsWith("_asc")) return k.slice(0, -4) + "_desc";
        return "pop_asc";
      }

      function selectMode(m) {
        if (!m) return;
        if (m === "franchises") {
          loadFranchisesHub();
          return;
        }
        // Beim Moduswechsel sauber auf den Standard des neuen Modus zurücksetzen (verhindert hängenbleibendes dir_asc / year_asc)
        const nextSort = "default";
        state.isSearchMode = false;
        state.searchFocused = false;
        state.searchQuery = "";
        const searchInpEl = document.getElementById("searchInput");
        if (searchInpEl) searchInpEl.value = "";
        if (typeof updateSearchClearBtnVisibility === "function") updateSearchClearBtnVisibility();
        if (typeof closeAutocomplete === "function") closeAutocomplete();
        if (typeof closeSearchGenreDropdownOverlay === "function") closeSearchGenreDropdownOverlay();
        if (typeof collapseMobileSearchBarClient === "function") collapseMobileSearchBarClient();
        document.body.classList.remove("search-active-dim");
        loadDiscover(state.type, state.genreId, m, nextSort, false, false);
      }

      function onModeSelectChange(m) {
        if (!m) return;
        selectMode(String(m));
      }

      function compareIsoDateStrClient(aDate, bDate) {
        return aDate < bDate ? -1 : aDate > bDate ? 1 : 0;
      }

      function sortMediaItemsLocallyClient(items, sortMode, fallbackSort = "year_asc") {
        const list = Array.isArray(items) ? items.slice() : [];
        const rawMode = String(sortMode || "default");
        const mode = rawMode === "dir_asc"
          ? flipSortDirectionClient(fallbackSort)
          : (rawMode && rawMode !== "default" ? rawMode : fallbackSort);
        if (mode === "added_desc") {
          list.sort((a, b) => {
            const diff = (Number(b.latest_stream_at || b.updated_at || b.added_at) || 0) - (Number(a.latest_stream_at || a.updated_at || a.added_at) || 0);
            if (diff !== 0) return diff;
            return compareIsoDateStrClient(String(b.release_date || b.first_air_date || "0000-00-00"), String(a.release_date || a.first_air_date || "0000-00-00"));
          });
        } else if (mode === "added_asc") {
          list.sort((a, b) => {
            const diff = (Number(a.latest_stream_at || a.updated_at || a.added_at) || 0) - (Number(b.latest_stream_at || b.updated_at || b.added_at) || 0);
            if (diff !== 0) return diff;
            return compareIsoDateStrClient(String(a.release_date || a.first_air_date || "9999-99-99"), String(b.release_date || b.first_air_date || "9999-99-99"));
          });
        } else if (mode === "pop_desc") {
          list.sort((a, b) => (Number(b.popularity || b.vote_count || b.updated_at || 0)) - (Number(a.popularity || a.vote_count || a.updated_at || 0)));
        } else if (mode === "pop_asc") {
          list.sort((a, b) => (Number(a.popularity || a.vote_count || a.updated_at || 0)) - (Number(b.popularity || b.vote_count || b.updated_at || 0)));
        } else if (mode === "rating_desc") {
          list.sort((a, b) => {
            const diff = (Number(b.vote_average || 0)) - (Number(a.vote_average || 0));
            if (diff !== 0) return diff;
            return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
          });
        } else if (mode === "rating_asc") {
          list.sort((a, b) => {
            const diff = (Number(a.vote_average || 0)) - (Number(b.vote_average || 0));
            if (diff !== 0) return diff;
            return (Number(a.popularity || a.vote_count || 0)) - (Number(b.popularity || b.vote_count || 0));
          });
        } else if (mode === "year_desc") {
          list.sort((a, b) => {
            const cmp = compareIsoDateStrClient(String(b.release_date || b.first_air_date || "0000-00-00"), String(a.release_date || a.first_air_date || "0000-00-00"));
            if (cmp !== 0) return cmp;
            return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
          });
        } else if (mode === "year_asc") {
          list.sort((a, b) => {
            const cmp = compareIsoDateStrClient(String(a.release_date || a.first_air_date || "9999-99-99"), String(b.release_date || b.first_air_date || "9999-99-99"));
            if (cmp !== 0) return cmp;
            return (Number(b.popularity || b.vote_count || 0)) - (Number(a.popularity || a.vote_count || 0));
          });
        }
        return list;
      }

      function applySortValue(next) {
        if (!next) return;
        const cleanNext = sanitizeSortForCurrentContextClient(next);
        const defaultSpec = resolveCatalogDefaultSortSpecClient();
        if (state.currentView === "collection" && state.currentCollectionId) {
          state.sort = cleanNext;
          if (Array.isArray(state.items) && state.items.length > 0) {
            state.items = sortMediaItemsLocallyClient(state.items, cleanNext, "year_asc");
            rebuildHeroSlides(state.items);
            renderDiscover("🍿 Filmreihe: " + (state.currentCollectionName || "Kollektion"));
            if (typeof window.notifyTvSyncViewChangedClient === "function") window.notifyTvSyncViewChangedClient();
            if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            return;
          }
          openCollectionView(state.currentCollectionId);
        } else if (state.currentView === "universe" && state.currentUniverseId) {
          state.sort = cleanNext;
          if (Array.isArray(state.items) && state.items.length > 0) {
            state.items = sortMediaItemsLocallyClient(state.items, cleanNext, "year_asc");
            rebuildHeroSlides(state.items);
            renderDiscover((state.currentUniverseIcon || "🌌") + " " + (state.currentUniverseName || "Filmuniversum"));
            if (typeof window.notifyTvSyncViewChangedClient === "function") window.notifyTvSyncViewChangedClient();
            if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            return;
          }
          openUniverseView(state.currentUniverseId);
        } else if (state.currentView === "person" && state.currentPersonId) {
          state.sort = cleanNext;
          if (Array.isArray(state.items) && state.items.length > 0) {
            state.items = sortMediaItemsLocallyClient(state.items, cleanNext, "pop_desc");
            renderDiscover("🌟 Person: " + (state.currentPersonName || "Person"));
            if (typeof window.notifyTvSyncViewChangedClient === "function") window.notifyTvSyncViewChangedClient();
            if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            return;
          }
          openPersonView(state.currentPersonId, state.currentPersonName);
        } else if (state.isSearchMode && state.searchQuery) {
          state.sort = cleanNext;
          if (!state.hasMorePages && Number(state.totalPages || 1) <= 1 && cleanNext !== "default" && Array.isArray(state.items) && state.items.length > 0) {
            state.items = sortMediaItemsLocallyClient(state.items, cleanNext, defaultSpec.sortKey);
            if (state.items.length >= 2) rebuildHeroSlides(state.items);
            renderDiscover("🔍 Suchergebnisse: " + state.searchQuery);
            if (typeof window.notifyTvSyncViewChangedClient === "function") window.notifyTvSyncViewChangedClient();
            if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            return;
          }
          runSearch(false);
        } else {
          if (!state.hasMorePages && Number(state.totalPages || 1) <= 1 && cleanNext !== "default" && Array.isArray(state.items) && state.items.length > 0) {
            state.sort = cleanNext;
            state.items = sortMediaItemsLocallyClient(state.items, cleanNext, defaultSpec.sortKey);
            if (state.items.length >= 2) rebuildHeroSlides(state.items);
            renderDiscover();
            if (typeof window.notifyTvSyncViewChangedClient === "function") window.notifyTvSyncViewChangedClient();
            if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            return;
          }
          loadDiscover(state.type, state.genreId, state.mode, cleanNext, false, false);
        }
      }

      function onSortSelectChange(val) {
        applySortValue(String(val || "default"));
      }

      function scheduleDebouncedSettingsPersistClient(actionPayload, delayMs = 1400) {
        if (!state || !state.isAuthenticated || !chatId || chatId === "guest") return;
        const isZeroWorkerEnv = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        if (isZeroWorkerEnv) return;
        let nextSig = "";
        try { nextSig = JSON.stringify(state.settings || {}); } catch (_e) {}
        if (nextSig && window._tpLastPersistedSettingsSig === nextSig) return;
        if (window._directFilterSyncTimer) {
          clearTimeout(window._directFilterSyncTimer);
          window._directFilterSyncTimer = null;
        }
        window._directFilterSyncTimer = setTimeout(() => {
          window._directFilterSyncTimer = null;
          let curSig = "";
          try { curSig = JSON.stringify(state.settings || {}); } catch (_e) {}
          if (curSig && window._tpLastPersistedSettingsSig === curSig) return;
          apiFetchJson(API_BASE + "/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              action: String(actionPayload?.action || "set_direct_filter"),
              ...(actionPayload?.category ? { category: actionPayload.category } : {}),
              ...(actionPayload?.value !== undefined ? { value: actionPayload.value } : {}),
              ...(actionPayload?.mode ? { mode: actionPayload.mode } : {}),
              clientSettings: state.settings,
              clientSettingsAuthoritative: true,
              includeDiscover: false,
              includeSearch: false
            })
          }).then(() => {
            if (curSig) window._tpLastPersistedSettingsSig = curSig;
          }).catch(() => {});
        }, Math.max(400, Number(delayMs) || 1400));
      }

      async function onProviderFilterSelectChange(providerVal) {
        if (!providerVal || providerVal === "__multi__" || providerVal === "__vip_combo__") return;
        if (sidebarFilterDebounceTimer) {
          clearTimeout(sidebarFilterDebounceTimer);
          sidebarFilterDebounceTimer = null;
        }
        if (activeAbortController) {
          try { activeAbortController.abort(); } catch (e) {}
          activeAbortController = null;
        }
        window._tpLocalFilterSeq = (Number(window._tpLocalFilterSeq || 0) + 1);
        const rawVal = String(providerVal || "all");
        const val = (rawVal === "all" || rawVal === "vip" || rawVal === "__owned__") ? rawVal : normalizePlatformIdClient(rawVal);

        const s = state.settings || (state.settings = {});
        const prevLocalOnly = isLocalCatalogOnlyDiscoverClient(s);
        s.filtersActive = true;
        if (val === "all") {
          window._tpProviderExplicitOverride = true;
          s.includedPlatforms = [];
          s.onlyVipStreams = false;
          s.ownedVipUnion = false;
        } else if (val === "__owned__") {
          window._tpProviderExplicitOverride = false;
          const ownedList = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
          if (typeof applyOwnedPlatformsSelectionToSettingsClient === "function") {
            applyOwnedPlatformsSelectionToSettingsClient(ownedList, s);
          } else {
            s.includedPlatforms = ownedList.filter(x => x !== "vip");
            s.onlyVipStreams = ownedList.includes("vip") && s.includedPlatforms.length === 0;
            s.ownedVipUnion = ownedList.includes("vip") && s.includedPlatforms.length > 0;
          }
        } else if (val === "vip") {
          window._tpProviderExplicitOverride = true;
          s.onlyVipStreams = true;
          s.ownedVipUnion = false;
          s.includedPlatforms = [];
          state.sort = "default";
        } else {
          window._tpProviderExplicitOverride = true;
          s.onlyVipStreams = false;
          s.ownedVipUnion = false;
          s.includedPlatforms = [val];
          s.excludedPlatforms = (Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms : [])
            .map(normalizePlatformIdClient)
            .filter(x => x !== val);
        }
        if (prevLocalOnly !== isLocalCatalogOnlyDiscoverClient(s)) {
          state.sort = "default";
        }
        state.sort = sanitizeSortForCurrentContextClient(state.sort);
        try {
          localStorage.removeItem("tma_cached_settings");
        } catch (e) {}

        const filterMount = document.getElementById("floatingFilterMount");
        if (filterMount) {
          const focusedInFilterMount = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            filterMount.contains(currentSpatialEl)
          );
          const prevSelectClass = focusedInFilterMount && currentSpatialEl.classList?.contains("new-filter-select");
          tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (focusedInFilterMount) {
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              const restoredSel = (prevSelectClass ? filterMount.querySelector(".new-filter-select") : null) ||
                filterMount.querySelector(".new-filter-select, button, .btn, .f-pill, select");
              if (restoredSel) jumpSpatialFocus(restoredSel, false);
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
        } else if (typeof syncTopBarFilterIndicatorsClient === "function") {
          syncTopBarFilterIndicatorsClient();
        }
        if (state.sidebarOpen) renderFilterSidebarContent(false);

        const localV1ProviderCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        const skipWorkerProviderSyncForVip = Boolean(val === "vip" || s.onlyVipStreams);
        // Zero-Knowledge & Cloudflare-Free-Plan: Bei aktivem VIP-Streams-Filter keine POST /api/tma/settings-Anfrage an den Worker senden;
        // normale Anbieter-Wechsel werden 1,4 s gedrosselt im Hintergrund gespeichert (spart D1-Writes).
        if (!skipWorkerProviderSyncForVip && !(s.onlyVipStreams && localV1ProviderCount > 0)) {
          scheduleDebouncedSettingsPersistClient({ action: "set_direct_filter" }, 1400);
        } else if (skipWorkerProviderSyncForVip && window._directFilterSyncTimer) {
          clearTimeout(window._directFilterSyncTimer);
          window._directFilterSyncTimer = null;
        }

        if (state.isSearchMode && state.searchQuery) {
          await runSearch(false);
        } else {
          await loadDiscover(state.type, state.genreId, state.mode || "trend", state.sort || "default", false, false);
        }
      }

      async function onNewReleaseSourceChange(sourceVal) {
        return onProviderFilterSelectChange(sourceVal);
      }

      function toggleSort(prefix) {
        const key = prefix === "vote" ? "rating" : prefix;
        const next = state.sort === key + "_desc" ? key + "_asc" : key + "_desc";
        applySortValue(next);
      }

      window._workerHealthMonitorState = window._workerHealthMonitorState || {
        history: [],
        lastCpuMs: 0.9,
        lastWallMs: 38,
        lastSubrequests: 1,
        lastD1Ops: 1,
        lastRoute: "/api/tma/discover",
        status: "healthy",
        throttled: false,
        recommendedBatchSize: 5,
        cooldownUntil: 0,
        throttleReason: ""
      };

      function recordClientWorkerHealthSample(sample) {
        const st = window._workerHealthMonitorState;
        const cpuMs = Math.max(0.2, Math.min(25, Number(sample?.cpuMs ?? 1.1)));
        const wallMs = Math.max(5, Math.round(Number(sample?.wallMs ?? 45)));
        const subrequests = Math.max(0, Number(sample?.subrequests ?? 0));
        const d1Ops = Math.max(0, Number(sample?.d1Ops ?? 0));
        const route = String(sample?.route || "/api/tma").replace("/api/tma", "") || "/";
        st.lastCpuMs = Number(cpuMs.toFixed(2));
        st.lastWallMs = wallMs;
        st.lastSubrequests = subrequests;
        st.lastD1Ops = d1Ops;
        st.lastRoute = route;

        if (sample?.forcedOverload || cpuMs >= 8.2) {
          st.status = "critical";
          st.throttled = true;
          st.recommendedBatchSize = 1;
          st.cooldownUntil = Date.now() + 2400;
          st.throttleReason = "CPU " + cpuMs.toFixed(1) + "ms nahe 10ms Free-Limit → Batch auf 1 gedrosselt + 2.4s Cooldown";
        } else if (cpuMs >= 6.8 || subrequests >= 14) {
          st.status = "warning";
          st.throttled = true;
          st.recommendedBatchSize = 2;
          st.cooldownUntil = Date.now() + 1400;
          st.throttleReason = "CPU " + cpuMs.toFixed(1) + "ms (>=6.8ms) → Automatisch auf 2er Micro-Batch gedrosselt + 1.4s Cooldown";
        } else {
          st.status = "healthy";
          if (st.throttled && Date.now() > st.cooldownUntil) {
            st.recommendedBatchSize = Math.min(5, (st.recommendedBatchSize || 2) + 1);
            if (st.recommendedBatchSize >= 4) {
              st.throttled = false;
              st.throttleReason = "";
            }
          } else if (!st.throttled) {
            st.recommendedBatchSize = 5;
          }
        }

        st.history.push({
          ts: Date.now(),
          cpuMs: st.lastCpuMs,
          wallMs: st.lastWallMs,
          subrequests: st.lastSubrequests,
          d1Ops: st.lastD1Ops,
          route: st.lastRoute,
          status: st.status
        });
        if (st.history.length > 16) st.history.shift();
        if (typeof window.updateWorkerHealthMonitorDom === "function") {
          try { window.updateWorkerHealthMonitorDom(); } catch (e) {}
        }
      }

      window._clientApiGetCache = window._clientApiGetCache || new Map();
      window._clientApiInFlightGetMap = window._clientApiInFlightGetMap || new Map();

      const BROWSER_PERSISTENT_CACHE_PREFIX = "tma_api_p_v1_";
      const BROWSER_PERSISTENT_CACHE_INDEX_KEY = "tma_api_p_v1_idx";
      const BROWSER_PERSISTENT_CACHE_MAX_ENTRIES = 180;
      const BROWSER_PERSISTENT_CACHE_MAX_BYTES = 220000;

      function extractBrowserApiPathClient(urlStr) {
        const raw = String(urlStr || "");
        const qIdx = raw.indexOf("?");
        return qIdx >= 0 ? raw.slice(0, qIdx) : raw;
      }

      function isFilterDependentApiRouteClient(urlStr) {
        const p = extractBrowserApiPathClient(urlStr);
        return (
          p.endsWith("/discover") ||
          p.endsWith("/search") ||
          p.endsWith("/collections") ||
          p.endsWith("/universes") ||
          p.endsWith("/similar")
        );
      }

      function isVipAwareApiRouteClient(urlStr) {
        const p = extractBrowserApiPathClient(urlStr);
        return (
          p.endsWith("/discover") ||
          p.endsWith("/search") ||
          p.endsWith("/collections") ||
          p.endsWith("/universes") ||
          p.endsWith("/similar") ||
          p.endsWith("/details") ||
          p.endsWith("/season") ||
          p.endsWith("/person")
        );
      }

      function isPersonSearchApiUrlClient(urlStr, pathOnly) {
        const p = pathOnly || extractBrowserApiPathClient(urlStr);
        return p.endsWith("/search") && /[?&]personId=[0-9]+/.test(String(urlStr || ""));
      }

      function isPersistentDiscoverPageOneUrlClient(urlStr, pathOnly) {
        const p = pathOnly || extractBrowserApiPathClient(urlStr);
        if (!p.endsWith("/discover")) return false;
        const raw = String(urlStr || "");
        if (raw.includes("mode=random") || raw.includes("refresh=1")) return false;
        return !/[?&]page=([2-9]|[1-9][0-9]+)/.test(raw);
      }

      function isPersistentLocalStorageApiRouteClient(urlStr) {
        const p = extractBrowserApiPathClient(urlStr);
        return (
          p.endsWith("/logo") ||
          p.endsWith("/logos") ||
          p.endsWith("/translate") ||
          p.endsWith("/details") ||
          p.endsWith("/season") ||
          p.endsWith("/episode-story") ||
          p.endsWith("/person") ||
          isPersonSearchApiUrlClient(urlStr, p) ||
          isPersistentDiscoverPageOneUrlClient(urlStr, p) ||
          p.endsWith("/collections") ||
          p.endsWith("/universes") ||
          p.endsWith("/similar")
        );
      }

      function isSessionStorageApiRouteClient(urlStr) {
        const p = extractBrowserApiPathClient(urlStr);
        if (isPersonSearchApiUrlClient(urlStr, p)) return false;
        if (isPersistentDiscoverPageOneUrlClient(urlStr, p)) return false;
        return p.endsWith("/discover") || p.endsWith("/search");
      }

      function isUserScopedApiRouteClient(urlStr) {
        const p = extractBrowserApiPathClient(urlStr);
        if (
          p.endsWith("/wishlist") ||
          p.endsWith("/reports") ||
          p.endsWith("/settings") ||
          p.includes("/admin/")
        ) {
          return true;
        }
        if (p.endsWith("/discover")) {
          // Seite 1 enthält nutzerspezifische savedKeys
          const raw = String(urlStr || "");
          const hasNonFirstPage = /[?&]page=([2-9]|[1-9][0-9]+)/.test(raw);
          return !hasNonFirstPage;
        }
        return false;
      }

      function canonicalizeBrowserApiUrlForCacheClient(urlStr) {
        const raw = String(urlStr || "");
        const qIdx = raw.indexOf("?");
        if (qIdx < 0) return raw;
        const pathPart = raw.slice(0, qIdx);
        const queryPart = raw.slice(qIdx + 1);
        const stripChatId = !isUserScopedApiRouteClient(raw) || pathPart.endsWith("/discover");
        try {
          const sp = new URLSearchParams(queryPart);
          if (stripChatId) sp.delete("chatId");
          sp.delete("skipSaved");
          sp.delete("skipSettings");
          sp.delete("skipMeta");
          const isSearchPath = pathPart.endsWith("/search");
          const entries = [];
          sp.forEach((val, key) => {
            const normVal = (isSearchPath && key === "q")
              ? String(val || "").trim().replace(/\\s+/g, " ").toLowerCase()
              : val;
            entries.push([key, normVal]);
          });
          entries.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : (a[0] < b[0] ? -1 : 1)));
          const rebuilt = entries.map(pair => encodeURIComponent(pair[0]) + "=" + encodeURIComponent(pair[1])).join("&");
          return rebuilt ? (pathPart + "?" + rebuilt) : pathPart;
        } catch (e) {
          return raw;
        }
      }

      function buildClientFilterHashForCacheClient(vipFlag) {
        try {
          const s = (state && state.settings && typeof state.settings === "object") ? state.settings : {};
          const filtersActive = s.filtersActive !== false;
          const showUnreleased = Boolean(s.showUnreleased);
          const onlyVipStreams = Boolean(vipFlag && s.onlyVipStreams);
          const normArr = (arr, mapper) => {
            if (!filtersActive || !Array.isArray(arr) || arr.length === 0) return "";
            const uniq = Array.from(new Set(arr.map(v => {
              const sVal = String(v == null ? "" : v).trim();
              return mapper ? mapper(sVal) : sVal;
            }).filter(Boolean))).sort();
            return uniq.join(",");
          };
          const platNormFn = typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient : null;
          const quickQuality = typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : "");
          const quickDe = Boolean(s.quickFilterDe);
          const ownedVipUnionFlag = Boolean(s.ownedVipUnion);
          const parts = [
            filtersActive ? "1" : "0",
            showUnreleased ? "1" : "0",
            onlyVipStreams ? "1" : "0",
            quickQuality || "0",
            quickDe ? "1" : "0",
            ownedVipUnionFlag ? "1" : "0",
            normArr(s.includedFsk),
            normArr(s.excludedFsk),
            normArr(s.includedGenres),
            normArr(s.excludedGenres),
            normArr(s.includedEras),
            normArr(s.excludedEras),
            normArr(s.includedStudios),
            normArr(s.excludedStudios),
            normArr(s.includedPlatforms, platNormFn),
            normArr(s.excludedPlatforms, platNormFn)
          ];
          if (parts[0] === "1" && parts[1] === "0" && parts[2] === "0" && parts[3] === "0" && parts[4] === "0" && parts[5] === "0" && parts.slice(6).every(x => x === "")) {
            return "def";
          }
          const str = parts.join("|");
          let h = 2166136261;
          for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
          }
          return (h >>> 0).toString(36);
        } catch (e) {
          return "def";
        }
      }

      function hashBrowserCacheKeyClient(cacheKey) {
        let h1 = 2166136261;
        let h2 = 16777619;
        for (let i = 0; i < cacheKey.length; i++) {
          const c = cacheKey.charCodeAt(i);
          h1 = Math.imul(h1 ^ c, 16777619);
          h2 = Math.imul(h2 ^ (c + i), 2246822519);
        }
        return (h1 >>> 0).toString(36) + "_" + (h2 >>> 0).toString(36);
      }

      function buildBrowserApiCacheKeyClient(urlStr) {
        const raw = String(urlStr || "");
        const canonicalUrl = canonicalizeBrowserApiUrlForCacheClient(raw);
        const vipFlag = (typeof isCurrentUserVip === "function") ? Boolean(isCurrentUserVip()) : false;
        const segments = [canonicalUrl];
        if (isVipAwareApiRouteClient(raw)) {
          segments.push(vipFlag ? "v1" : "v0");
        }
        if (isFilterDependentApiRouteClient(raw)) {
          segments.push("f=" + buildClientFilterHashForCacheClient(vipFlag));
        }
        if (isUserScopedApiRouteClient(raw)) {
          const scopeUid = (state && state.isAuthenticated && state.authUser && state.authUser.telegramId)
            ? String(state.authUser.telegramId)
            : String(chatId || "guest");
          segments.push("u=" + scopeUid);
        }
        return segments.join("::");
      }

      function getBrowserApiCacheTtlMsClient(urlStr) {
        const u = String(urlStr || "");
        if (u.includes("refresh=1") || u.includes("mode=random")) return 0;
        const p = extractBrowserApiPathClient(u);
        if (p.endsWith("/logo") || p.endsWith("/logos") || p.endsWith("/translate")) {
          return 24 * 60 * 60 * 1000; // 24 Stunden persistent im Browser (statische Logos & Übersetzungen)
        }
        if (p.endsWith("/details") || p.endsWith("/season") || p.endsWith("/episode-story") || p.endsWith("/person") || isPersonSearchApiUrlClient(u, p)) {
          return 4 * 60 * 60 * 1000; // 4 Stunden persistent im Browser (0 Worker-Calls beim erneuten Öffnen, Admin-Mutationen invalidieren gezielt!)
        }
        if (p.endsWith("/collections") || p.endsWith("/universes") || p.endsWith("/similar")) {
          return 3 * 60 * 60 * 1000; // 3 Stunden persistent im Browser
        }
        if (p.endsWith("/discover") || p.endsWith("/search")) {
          return 15 * 60 * 1000; // 15 Minuten im Session-/RAM-Cache (Cloudflare Free Worker schonen)
        }
        if (p.endsWith("/wishlist") || p.endsWith("/reports") || p.endsWith("/admin/overview") || p.endsWith("/admin/import-logs")) {
          return 25 * 1000; // 25 Sekunden Kurzzeit-Puffer gegen Doppel-Klicks
        }
        if (p.endsWith("/admin/catalog-preseed") || p.endsWith("/admin/tmdb-candidates")) {
          return 3 * 60 * 1000;
        }
        return 0;
      }

      let _cachedPersistentCacheIdx = null;
      function readPersistentCacheIndexClient() {
        if (Array.isArray(_cachedPersistentCacheIdx)) {
          return _cachedPersistentCacheIdx.slice();
        }
        try {
          const raw = localStorage.getItem(BROWSER_PERSISTENT_CACHE_INDEX_KEY);
          if (!raw) {
            _cachedPersistentCacheIdx = [];
            return [];
          }
          const parsed = JSON.parse(raw);
          _cachedPersistentCacheIdx = Array.isArray(parsed) ? parsed : [];
          return _cachedPersistentCacheIdx.slice();
        } catch (e) {
          _cachedPersistentCacheIdx = [];
          return [];
        }
      }

      function writePersistentCacheIndexClient(idxList) {
        const cleanList = Array.isArray(idxList) ? idxList.slice() : [];
        _cachedPersistentCacheIdx = cleanList;
        try {
          localStorage.setItem(BROWSER_PERSISTENT_CACHE_INDEX_KEY, JSON.stringify(cleanList));
        } catch (e) {}
      }

      const _pendingStorageCacheWrites = new Map();
      let _storageCacheFlushScheduled = false;

      function clearPersistentBrowserApiCacheClient(predicateFn) {
        try {
          const hasPredicate = typeof predicateFn === "function";
          if (_pendingStorageCacheWrites.size > 0) {
            if (!hasPredicate) {
              _pendingStorageCacheWrites.clear();
            } else {
              for (const [pKey, pItem] of Array.from(_pendingStorageCacheWrites.entries())) {
                const routePath = extractBrowserApiPathClient(pItem?.urlStr || "");
                const lsKey = BROWSER_PERSISTENT_CACHE_PREFIX + hashBrowserCacheKeyClient(String(pKey || ""));
                if (predicateFn(routePath, lsKey)) {
                  _pendingStorageCacheWrites.delete(pKey);
                }
              }
            }
          }
          const idx = readPersistentCacheIndexClient();
          const kept = [];
          const seenKeys = new Set();
          for (const item of idx) {
            if (!item || !item.k) continue;
            seenKeys.add(item.k);
            const shouldRemove = !hasPredicate || predicateFn(String(item.r || ""), String(item.k || ""));
            if (shouldRemove) {
              try { localStorage.removeItem(item.k); } catch (e) {}
            } else {
              kept.push(item);
            }
          }
          if (!hasPredicate) {
            const strayKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
              const lk = localStorage.key(i);
              if (lk && lk.startsWith(BROWSER_PERSISTENT_CACHE_PREFIX)) strayKeys.push(lk);
            }
            for (const lk of strayKeys) {
              try { localStorage.removeItem(lk); } catch (e) {}
            }
            _cachedPersistentCacheIdx = [];
            try { localStorage.removeItem(BROWSER_PERSISTENT_CACHE_INDEX_KEY); } catch (e) {}
          } else {
            writePersistentCacheIndexClient(kept);
          }
        } catch (e) {}
      }

      const DISCOVER_SWR_GRACE_MS = 90 * 60 * 1000; // Bis zu 105 Min nach Laden (15 Min frisch + 90 Min Instant-SWR beim App-Neustart)

      function readBrowserApiCacheEntryClient(cacheKey, urlStr, allowSwrGrace = false) {
        const memMap = window._clientApiGetCache;
        if (memMap instanceof Map && memMap.has(cacheKey)) {
          return memMap.get(cacheKey);
        }
        const keyHash = hashBrowserCacheKeyClient(cacheKey);
        const rawUrl = String(urlStr || cacheKey || "");
        const swrGraceMs = (allowSwrGrace && isPersistentDiscoverPageOneUrlClient(rawUrl)) ? DISCOVER_SWR_GRACE_MS : 0;
        if (isPersistentLocalStorageApiRouteClient(rawUrl)) {
          try {
            const lsKey = BROWSER_PERSISTENT_CACHE_PREFIX + keyHash;
            const rawLs = localStorage.getItem(lsKey);
            if (rawLs) {
              const parsed = JSON.parse(rawLs);
              if (parsed && parsed.key === cacheKey && parsed.data) {
                const maxExp = Number(parsed.exp || 0) + swrGraceMs;
                if (parsed.exp && Date.now() > maxExp) {
                  if (!isPersistentDiscoverPageOneUrlClient(rawUrl) || Date.now() > (Number(parsed.exp) + DISCOVER_SWR_GRACE_MS)) {
                    try { localStorage.removeItem(lsKey); } catch (e) {}
                  }
                } else {
                  if (memMap instanceof Map) memMap.set(cacheKey, parsed);
                  return parsed;
                }
              }
            }
          } catch (e) {}
        }
        if (isSessionStorageApiRouteClient(rawUrl)) {
          try {
            const ssKey = "tma_api_c_" + keyHash;
            const raw = sessionStorage.getItem(ssKey);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && parsed.key === cacheKey && parsed.data) {
                if (parsed.exp && Date.now() > Number(parsed.exp)) {
                  try { sessionStorage.removeItem(ssKey); } catch (e) {}
                } else {
                  if (memMap instanceof Map) memMap.set(cacheKey, parsed);
                  return parsed;
                }
              }
            }
          } catch (e) {}
        }
        return null;
      }

      function readSwrBrowserApiCacheClient(urlStr) {
        const ttl = getBrowserApiCacheTtlMsClient(urlStr);
        if (ttl <= 0) return null;
        const key = buildBrowserApiCacheKeyClient(urlStr);
        const entry = readBrowserApiCacheEntryClient(key, urlStr, true);
        if (!entry || !entry.data) return null;
        const ageMs = Date.now() - Number(entry.ts || 0);
        return {
          data: entry.data,
          ts: Number(entry.ts || 0),
          isFresh: ageMs >= 0 && ageMs < ttl
        };
      }

      function hasFreshBrowserApiCacheClient(urlStr) {
        const ttl = getBrowserApiCacheTtlMsClient(urlStr);
        if (ttl <= 0) return false;
        const key = buildBrowserApiCacheKeyClient(urlStr);
        const entry = readBrowserApiCacheEntryClient(key, urlStr, false);
        return Boolean(entry && entry.data && (Date.now() - Number(entry.ts || 0)) < ttl);
      }

      function flushPendingStorageCacheWritesClient() {
        _storageCacheFlushScheduled = false;
        if (_pendingStorageCacheWrites.size === 0) return;
        const batch = Array.from(_pendingStorageCacheWrites.values());
        _pendingStorageCacheWrites.clear();
        const now = Date.now();
        let persistentIdx = null;
        let persistentIdxDirty = false;

        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          if (!item || !item.entry) continue;
          const { cacheKey, entry, urlStr } = item;
          const u = String(urlStr || "");
          const keyHash = hashBrowserCacheKeyClient(cacheKey);
          if (isPersistentLocalStorageApiRouteClient(u)) {
            try {
              const serialized = JSON.stringify(entry);
              if (serialized.length <= BROWSER_PERSISTENT_CACHE_MAX_BYTES) {
                const lsKey = BROWSER_PERSISTENT_CACHE_PREFIX + keyHash;
                const routePath = extractBrowserApiPathClient(u);
                if (!persistentIdx) {
                  persistentIdx = readPersistentCacheIndexClient().filter(it => {
                    if (!it || !it.k) return false;
                    const grace = String(it.r || "").endsWith("/discover") ? DISCOVER_SWR_GRACE_MS : 0;
                    if (it.exp && now > (Number(it.exp) + grace)) {
                      try { localStorage.removeItem(it.k); } catch (e) {}
                      persistentIdxDirty = true;
                      return false;
                    }
                    return true;
                  });
                }
                persistentIdx = persistentIdx.filter(it => it && it.k !== lsKey);
                while (persistentIdx.length >= BROWSER_PERSISTENT_CACHE_MAX_ENTRIES) {
                  const evicted = persistentIdx.shift();
                  if (evicted && evicted.k) {
                    try { localStorage.removeItem(evicted.k); } catch (e) {}
                  }
                }
                let stored = false;
                try {
                  localStorage.setItem(lsKey, serialized);
                  stored = true;
                } catch (quotaErr) {
                  const evictCount = Math.max(8, Math.ceil(persistentIdx.length * 0.25));
                  for (let j = 0; j < evictCount && persistentIdx.length > 0; j++) {
                    const oldItem = persistentIdx.shift();
                    if (oldItem && oldItem.k) {
                      try { localStorage.removeItem(oldItem.k); } catch (e) {}
                    }
                  }
                  persistentIdxDirty = true;
                  try {
                    localStorage.setItem(lsKey, serialized);
                    stored = true;
                  } catch (e2) {}
                }
                if (stored) {
                  persistentIdx.push({ k: lsKey, ts: entry.ts || now, exp: entry.exp, r: routePath });
                  persistentIdxDirty = true;
                }
              }
            } catch (e) {}
            continue;
          }
          if (isSessionStorageApiRouteClient(u)) {
            try {
              const ssKey = "tma_api_c_" + keyHash;
              sessionStorage.setItem(ssKey, JSON.stringify(entry));
            } catch (e) {}
          }
        }
        if (persistentIdxDirty && persistentIdx) {
          writePersistentCacheIndexClient(persistentIdx);
        }
      }

      function schedulePendingStorageCacheFlushClient() {
        if (_storageCacheFlushScheduled) return;
        _storageCacheFlushScheduled = true;
        if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(flushPendingStorageCacheWritesClient, { timeout: 1200 });
        } else {
          setTimeout(flushPendingStorageCacheWritesClient, 90);
        }
      }

      function writeBrowserApiCacheEntryClient(cacheKey, dataObj, urlStr) {
        if (!dataObj || dataObj.ok === false) return;
        const ttlMs = getBrowserApiCacheTtlMsClient(urlStr);
        if (ttlMs <= 0) return;
        const now = Date.now();
        const entry = { key: cacheKey, data: dataObj, ts: now, exp: now + ttlMs };
        const memMap = window._clientApiGetCache;
        if (memMap instanceof Map) {
          if (memMap.size > 260) {
            const oldestKey = memMap.keys().next().value;
            if (oldestKey) memMap.delete(oldestKey);
          }
          memMap.set(cacheKey, entry);
        }
        const u = String(urlStr || "");
        if (isPersistentLocalStorageApiRouteClient(u) || isSessionStorageApiRouteClient(u)) {
          _pendingStorageCacheWrites.set(cacheKey, { cacheKey, entry, urlStr: u });
          schedulePendingStorageCacheFlushClient();
        }
      }

      function getClientWorkerCircuitState() {
        if (!window._clientWorkerCircuitState || typeof window._clientWorkerCircuitState !== "object") {
          window._clientWorkerCircuitState = {
            consecutiveOverloads: 0,
            cooldownUntil: 0,
            lastStatus: 0
          };
        }
        return window._clientWorkerCircuitState;
      }

      async function refreshTmaSessionSingleFlight() {
        if (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) {
          return { ok: false, explicitLogout: true };
        }
        const now = Date.now();
        if (window._tmaAuthRefreshInFlight) {
          return window._tmaAuthRefreshInFlight;
        }
        if (Number(window._tmaLastAuthRefreshFailTs || 0) > 0 && (now - Number(window._tmaLastAuthRefreshFailTs)) < 5000) {
          return { ok: false, skippedCooldown: true };
        }
        const authEpoch = typeof getClientAuthEpochClient === "function" ? getClientAuthEpochClient() : 0;
        const extractedInit = (typeof extractClientTelegramInitData === "function") ? extractClientTelegramInitData() : "";
        const extractedLaunch = (typeof extractClientTelegramLaunchToken === "function") ? extractClientTelegramLaunchToken() : "";
        const candidateInit = extractedInit || rawInitData || "";
        const candidateLaunch = extractedLaunch || rawLaunchToken || "";
        const usableInit = (candidateInit && candidateInit !== String(window._tmaDeadInitData || "")) ? candidateInit : "";
        const usableLaunch = (candidateLaunch && candidateLaunch !== String(window._tmaDeadLaunchToken || "")) ? candidateLaunch : "";
        if (!usableInit && !usableLaunch) {
          return { ok: false, noCredentials: true };
        }

        const refreshPromise = (async () => {
          const timeoutCtrl = new AbortController();
          const timer = setTimeout(() => {
            try { timeoutCtrl.abort(); } catch (e) {}
          }, 10000);
          try {
            const refreshHeaders = { "Content-Type": "application/json" };
            const isSafeHdr = (v) => typeof v === "string" && v.length > 0 && !/[^\\x00-\\xFF]/.test(v);
            if (isSafeHdr(usableInit)) refreshHeaders["X-Telegram-Init-Data"] = usableInit;
            if (isSafeHdr(usableLaunch)) refreshHeaders["X-Telegram-Launch-Token"] = usableLaunch;
            const res = await fetch(API_BASE + "/auth/init", {
              method: "POST",
              headers: refreshHeaders,
              body: JSON.stringify({ initData: usableInit, tgLaunch: usableLaunch }),
              cache: "no-store",
              signal: timeoutCtrl.signal
            });
            const text = await res.text();
            if (
              (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) ||
              (typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== authEpoch)
            ) {
              return { ok: false, explicitLogout: true };
            }
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (_e) { parsed = null; }
            if (res.ok && parsed && parsed.ok && parsed.sessionToken) {
              sessionToken = String(parsed.sessionToken);
              try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
              if (usableInit) rawInitData = "";
              if (usableLaunch) rawLaunchToken = "";
              window._tmaDeadInitData = "";
              window._tmaDeadLaunchToken = "";
              window._tmaLastAuthRefreshFailTs = 0;
              if (typeof state === "object" && state) {
                state.isAuthenticated = true;
                state.hasInitData = true;
                if (parsed.user) {
                  state.authUser = parsed.user;
                  if (parsed.user.telegramId) chatId = String(parsed.user.telegramId);
                  if (typeof window.saveCachedAuthUserSnapshot === "function") {
                    window.saveCachedAuthUserSnapshot(sessionToken, parsed.user, true);
                  }
                }
              }
              if (typeof updateSyncBadge === "function") {
                try { updateSyncBadge(); } catch (e) {}
              }
              return { ok: true, sessionToken };
            }
            if (
              res.status === 401 ||
              res.status === 400 ||
              (parsed && (parsed.reasonCode === "INIT_DATA_EXPIRED" || parsed.reasonCode === "LAUNCH_TOKEN_INVALID"))
            ) {
              if (usableInit) {
                window._tmaDeadInitData = usableInit;
                if (rawInitData === usableInit) rawInitData = "";
              }
              if (usableLaunch) {
                window._tmaDeadLaunchToken = usableLaunch;
                if (rawLaunchToken === usableLaunch) rawLaunchToken = "";
              }
            }
            window._tmaLastAuthRefreshFailTs = Date.now();
            return { ok: false, status: res.status || 0 };
          } catch (_err) {
            window._tmaLastAuthRefreshFailTs = Date.now();
            return { ok: false, networkError: true };
          } finally {
            clearTimeout(timer);
          }
        })();

        window._tmaAuthRefreshInFlight = refreshPromise;
        try {
          return await refreshPromise;
        } finally {
          if (window._tmaAuthRefreshInFlight === refreshPromise) {
            window._tmaAuthRefreshInFlight = null;
          }
        }
      }

      function extractKnownWorkerErrorCodeClient(respOrErr) {
        const candidates = [
          respOrErr && respOrErr.errorCode,
          respOrErr && respOrErr.code,
          respOrErr && respOrErr.rawError,
          respOrErr && respOrErr.error,
          respOrErr && respOrErr.message,
          typeof respOrErr === "string" ? respOrErr : ""
        ];
        for (let i = 0; i < candidates.length; i++) {
          const upper = String(candidates[i] || "").trim().toUpperCase();
          if (!upper) continue;
          if (upper.includes("D1_DAILY_WRITE_LIMIT_EXCEEDED")) return "D1_DAILY_WRITE_LIMIT_EXCEEDED";
          if (upper.includes("PROTECT_CONTENT_ENABLED")) return "PROTECT_CONTENT_ENABLED";
          if (upper.includes("BOT_MISSING_CHANNEL_ADMIN")) return "BOT_MISSING_CHANNEL_ADMIN";
          if (upper.includes("BOT_CHAT_NOT_STARTED")) return "BOT_CHAT_NOT_STARTED";
        }
        return "";
      }

      function formatTelePortWorkerErrorClient(codeOrObj, fallbackDetail) {
        const knownCode = extractKnownWorkerErrorCodeClient(codeOrObj);
        const rawBotUser = (codeOrObj && typeof codeOrObj === "object" && codeOrObj.bot_username) ? String(codeOrObj.bot_username) : "";
        const cleanBotUser = rawBotUser.replace(/^@+/, "").replace(/[^A-Za-z0-9_]/g, "").trim();
        if (knownCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED") {
          return "Das tägliche Datenbank-Schreiblimit (Cloudflare D1 Free Tier) wurde erreicht. Der Zähler wird um 00:00 UTC (01:00 MEZ) automatisch zurückgesetzt – Lesezugriffe bleiben verfügbar, bitte Schreibvorgänge danach erneut versuchen.";
        }
        if (knownCode === "PROTECT_CONTENT_ENABLED") {
          return "Im Telegram-Speicherkanal ist „Inhalt schützen“ (protect_content) aktiviert, sodass der Bot den Stream nicht kopieren darf. Bitte im Kanal unter „Kanal verwalten → Kanaltyp“ den Inhaltsschutz deaktivieren.";
        }
        if (knownCode === "BOT_MISSING_CHANNEL_ADMIN") {
          return "Dem Liefer-Bot fehlen Administrator-Rechte im Telegram-Speicherkanal. Bitte den Bot im Speicherkanal als Admin hinzufügen (ohne Recht zum Löschen von Nachrichten) und erneut versuchen.";
        }
        if (knownCode === "BOT_CHAT_NOT_STARTED") {
          return cleanBotUser
            ? ("Der Bot-Chat mit @" + cleanBotUser + " wurde noch nicht gestartet. Bitte öffne @" + cleanBotUser + " in Telegram, tippe einmalig auf „Starten“ (/start) und versuche es erneut.")
            : "Der TelePort-Bot-Chat wurde noch nicht gestartet. Bitte öffne den Bot in Telegram, tippe einmalig auf „Starten“ (/start) und versuche es erneut.";
        }
        const rawFallback = String(
          fallbackDetail ||
          (codeOrObj && typeof codeOrObj === "object" ? (codeOrObj.userMessage || codeOrObj.detail || codeOrObj.error || codeOrObj.message) : "") ||
          (typeof codeOrObj === "string" ? codeOrObj : "")
        ).trim();
        const upperRaw = rawFallback.toUpperCase();
        if (upperRaw.includes("DEVICE_OR_USER_REVOKED") || upperRaw.includes("DEVICE_NOT_REGISTERED")) {
          return "Dieses Gerät hat noch keinen freigegebenen Film-Schlüssel. Verbinde es oben in der Startkarte mit deinem Hauptgerät oder importiere deinen Schlüssel lokal.";
        }
        if (upperRaw.includes("USER_NOT_AUTHORIZED")) {
          return "Dein Telegram-Konto ist für diese Mediathek noch nicht freigeschaltet. Bitte wende dich kurz an den Administrator.";
        }
        if (upperRaw === "UNAUTHORIZED" || upperRaw === "HTTP_401") {
          return "Deine Sitzung ist abgelaufen oder dieses Gerät ist noch nicht vollständig verbunden. Bitte kurz neu anmelden.";
        }
        return rawFallback || "Unbekannter Server-Fehler. Bitte kurz warten und erneut versuchen.";
      }
      window.extractKnownWorkerErrorCodeClient = extractKnownWorkerErrorCodeClient;
      window.formatTelePortWorkerErrorClient = formatTelePortWorkerErrorClient;

      async function apiFetchJson(url, opts = {}) {
        const method = String(opts.method || "GET").toUpperCase();
        const urlStr = String(url || "");
        const isImportBatch =
          urlStr.includes("/admin/import-batch") ||
          urlStr.includes("/admin/ingest-inbox/flush") ||
          urlStr.includes("/admin/history-crawl/step") ||
          urlStr.includes("/admin/history-archive/action");
        const isBackgroundImportAux = method !== "GET" && (urlStr.includes("/admin/import-logs") || urlStr.includes("/admin/import-checkpoint"));
        const circuitSt = getClientWorkerCircuitState();
        if (isBackgroundImportAux && circuitSt.cooldownUntil > Date.now()) {
          return {
            ok: false,
            skippedDueToCooldown: true,
            _httpStatus: 503,
            error: "Hintergrund-Sync pausiert (Worker-Cooldown aktiv)."
          };
        }
        const isGetRequest = method === "GET" && !opts.bypassCache;
        const cacheTtlMs = isGetRequest ? getBrowserApiCacheTtlMsClient(urlStr) : 0;
        const cacheKey = isGetRequest ? buildBrowserApiCacheKeyClient(urlStr) : "";
        let staleCacheEntry = null;

        const racePromiseWithCallerAbortClient = (sharedPromise, callerSignal) => {
          if (!callerSignal) return sharedPromise;
          if (callerSignal.aborted) {
            return Promise.reject(new DOMException("Aborted", "AbortError"));
          }
          return new Promise((resolve, reject) => {
            const onCallerAbort = () => {
              reject(new DOMException("Aborted", "AbortError"));
            };
            callerSignal.addEventListener("abort", onCallerAbort, { once: true });
            Promise.resolve(sharedPromise).then(
              (val) => {
                try { callerSignal.removeEventListener("abort", onCallerAbort); } catch (_e) {}
                resolve(val);
              },
              (err) => {
                try { callerSignal.removeEventListener("abort", onCallerAbort); } catch (_e) {}
                reject(err);
              }
            );
          });
        };
        const isSharedDiscoverDedupGet = Boolean(
          isGetRequest &&
          cacheKey &&
          urlStr.includes("/discover")
        );

        if (isGetRequest && cacheKey) {
          const cached = readBrowserApiCacheEntryClient(cacheKey, urlStr);
          if (cached && cached.data) {
            staleCacheEntry = cached;
            if (cacheTtlMs > 0 && (Date.now() - Number(cached.ts || 0)) < cacheTtlMs) {
              return cached.data;
            }
          }
          const inFlightMap = window._clientApiInFlightGetMap;
          if (inFlightMap instanceof Map && inFlightMap.has(cacheKey)) {
            if (!opts.signal || isSharedDiscoverDedupGet) {
              return racePromiseWithCallerAbortClient(inFlightMap.get(cacheKey), opts.signal);
            }
          }
        } else if (method !== "GET" && !isImportBatch && !isBackgroundImportAux) {
          // Gezielte Cache-Invalidierung NUR bei echt datenändernden Schreibzugriffen (TV-Sync-Polls, Auth & Streams überspringen!)
          const isNonCacheMutatingPost =
            urlStr.includes("/tv-sync/") ||
            urlStr.includes("/auth/") ||
            urlStr.includes("/activity-log") ||
            urlStr.includes("/stream");
          if (!isNonCacheMutatingPost) {
            const isWishlistMut = urlStr.includes("/wishlist");
            const isSettingsMut = urlStr.includes("/settings");
            const isAdminMut = urlStr.includes("/admin/");
            const isReportMut = urlStr.includes("/report");
            const isTmdbSyncMut = urlStr.includes("/tmdb-sync");
            if ((isWishlistMut || isSettingsMut || isAdminMut || isReportMut || isTmdbSyncMut) && window._clientApiGetCache instanceof Map && window._clientApiGetCache.size > 0) {
              for (const k of Array.from(window._clientApiGetCache.keys())) {
                const shouldEvictRam =
                  ((isWishlistMut || isAdminMut || isTmdbSyncMut) && k.includes("/wishlist")) ||
                  (isAdminMut && (k.includes("/admin/overview") || k.includes("/admin/import-logs") || k.includes("/details") || k.includes("/season") || k.includes("/discover") || k.includes("/reports"))) ||
                  (isReportMut && k.includes("/reports")) ||
                  (isTmdbSyncMut && k.includes("/settings")) ||
                  (isSettingsMut && (k.includes("/discover") || k.includes("/search") || k.includes("/collections") || k.includes("/universes") || k.includes("/similar") || k.includes("/settings")));
                if (shouldEvictRam) {
                  window._clientApiGetCache.delete(k);
                }
              }
            }
            if (isAdminMut) {
              clearPersistentBrowserApiCacheClient((routePath) => (
                routePath.endsWith("/details") || routePath.endsWith("/season") || routePath.endsWith("/discover")
              ));
            } else if (isSettingsMut) {
              clearPersistentBrowserApiCacheClient((routePath) => (
                routePath.endsWith("/discover") || routePath.endsWith("/collections") || routePath.endsWith("/universes") || routePath.endsWith("/similar")
              ));
            }
          }
        }

        const headers = { ...(opts.headers || {}) };
        const explicitLogoutNow = typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient();
        if (!explicitLogoutNow && !sessionToken && !rawInitData && typeof extractClientTelegramInitData === "function") {
          const freshInit = extractClientTelegramInitData();
          if (freshInit && freshInit !== String(window._tmaDeadInitData || "")) {
            rawInitData = freshInit;
          }
        }
        const cleanApiPath = urlStr.split("?")[0];
        const isZeroAuthPublicRoute =
          cleanApiPath.endsWith("/logo") ||
          cleanApiPath.endsWith("/logos") ||
          cleanApiPath.endsWith("/translate") ||
          cleanApiPath.endsWith("/episode-story") ||
          ((cleanApiPath.endsWith("/collections") || cleanApiPath.endsWith("/universes")) && !/[?&]id=/.test(urlStr));
        const isHeaderSafeStr = (v) => typeof v === "string" && v.length > 0 && !/[^\\x00-\\xFF]/.test(v);
        if (!isZeroAuthPublicRoute && !explicitLogoutNow) {
          let v1KeyringTok = "";
          let v1DeviceId = "";
          try {
            if (window.TelePortKeyring) {
              if (typeof window.TelePortKeyring.getSessionToken === "function") {
                v1KeyringTok = String(window.TelePortKeyring.getSessionToken() || "").trim();
              }
              if (typeof window.TelePortKeyring.getDeviceId === "function") {
                v1DeviceId = String(window.TelePortKeyring.getDeviceId() || "").trim();
              }
            }
          } catch (_krHdrErr) {}
          const effectiveBearer = isHeaderSafeStr(sessionToken)
            ? sessionToken
            : (isHeaderSafeStr(v1KeyringTok) ? v1KeyringTok : "");
          if (effectiveBearer) {
            headers["Authorization"] = "Bearer " + effectiveBearer;
          }
          const explicitV1Session = isHeaderSafeStr(v1KeyringTok) && v1KeyringTok.startsWith("tp1s.")
            ? v1KeyringTok
            : (isHeaderSafeStr(sessionToken) && sessionToken.startsWith("tp1s.") ? sessionToken : "");
          if (explicitV1Session) {
            headers["X-Teleport-Session"] = explicitV1Session;
          }
          if (isHeaderSafeStr(v1DeviceId)) {
            headers["X-Device-Id"] = v1DeviceId;
          }
          if (isHeaderSafeStr(rawInitData)) headers["X-Telegram-Init-Data"] = rawInitData;
          if (isHeaderSafeStr(rawLaunchToken)) {
            headers["X-Telegram-Launch-Token"] = rawLaunchToken;
          }
        }
        const isDefaultGuestFiltersOnly = !state?.isAuthenticated && !Boolean(state?.settings?.onlyVipStreams) && buildClientFilterHashForCacheClient(false) === "def";
        if (!isZeroAuthPublicRoute && !isDefaultGuestFiltersOnly && isFilterDependentApiRouteClient(urlStr) && state.settings && Object.keys(state.settings).length > 0) {
          try {
            const sUiScale = state.settings.uiScale;
            const uiScaleSig = (sUiScale && typeof sUiScale === "object")
              ? (Number(sUiScale.all || 100) + "," + Number(sUiScale.text || 100) + "," + Number(sUiScale.cover || 100) + "," + Number(sUiScale.menu || 100))
              : "";
            const hdrSig = buildClientFilterHashForCacheClient(true) + "|" + uiScaleSig + "|" + String(state.settings.trailerProvider || "");
            if (window._cachedTmaSettingsHdrSig !== hdrSig || !window._cachedTmaSettingsHdrVal) {
              const hdrFilterObj = {
                filtersActive: state.settings.filtersActive,
                showUnreleased: state.settings.showUnreleased,
                onlyVipStreams: state.settings.onlyVipStreams,
                includedFsk: state.settings.includedFsk,
                excludedFsk: state.settings.excludedFsk,
                includedGenres: state.settings.includedGenres,
                excludedGenres: state.settings.excludedGenres,
                includedEras: state.settings.includedEras,
                excludedEras: state.settings.excludedEras,
                includedStudios: state.settings.includedStudios,
                excludedStudios: state.settings.excludedStudios,
                includedPlatforms: state.settings.includedPlatforms,
                excludedPlatforms: state.settings.excludedPlatforms,
                uiScale: state.settings.uiScale,
                trailerProvider: state.settings.trailerProvider
              };
              window._cachedTmaSettingsHdrVal = encodeURIComponent(JSON.stringify(hdrFilterObj));
              window._cachedTmaSettingsHdrSig = hdrSig;
            }
            headers["X-Tma-Settings"] = window._cachedTmaSettingsHdrVal;
          } catch (e) {}
        }
        const timeoutMs = isImportBatch ? 24000 : 12000;
        const isInteractiveDuringImport = !isImportBatch && typeof backupImportJob !== "undefined" && backupImportJob && backupImportJob.running;
        if (isInteractiveDuringImport) {
          window._adminPriorityRequestInFlight = (Number(window._adminPriorityRequestInFlight || 0) + 1);
        }

        const { bypassCache: _bcOpt, noRetry: _nrOpt, _authRefreshAttempted: _araOpt, headers: _hdrOpt, signal: _sigOpt, ...cleanFetchBaseOpts } = (opts && typeof opts === "object") ? opts : {};
        const effectiveFetchSignal = isSharedDiscoverDedupGet ? null : (opts.signal || null);

        const executeNetworkFetchWithRetries = async () => {
          try {
            const doSingleFetch = async (isRetry = false, hasRefreshedAuth = false) => {
              const reqStartMs = Date.now();
              const sentBearerToken = sessionToken;
              const timeoutCtrl = new AbortController();
              const timer = setTimeout(() => {
                try { timeoutCtrl.abort(); } catch (e) {}
              }, timeoutMs);
              let onExternalAbort = null;
              if (effectiveFetchSignal) {
                if (effectiveFetchSignal.aborted) {
                  clearTimeout(timer);
                  throw new DOMException("Aborted", "AbortError");
                }
                onExternalAbort = () => {
                  clearTimeout(timer);
                  try { timeoutCtrl.abort(); } catch (e) {}
                };
                effectiveFetchSignal.addEventListener("abort", onExternalAbort, { once: true });
              }
              try {
                const fetchOpts = {
                  ...cleanFetchBaseOpts,
                  headers,
                  signal: timeoutCtrl.signal
                };
                if (isRetry) fetchOpts.cache = "no-store";
                const res = await fetch(url, fetchOpts);
                const text = await res.text();
                const wallElapsed = Date.now() - reqStartMs;
                const trimmed = String(text || "").trim();
                let preParsedJson = null;
                let preKnownWorkerErrCode = "";
                if (trimmed.startsWith("{")) {
                  try {
                    const candidateJson = JSON.parse(trimmed);
                    if (candidateJson && typeof candidateJson === "object") {
                      preParsedJson = candidateJson;
                      preKnownWorkerErrCode = extractKnownWorkerErrorCodeClient(candidateJson);
                    }
                  } catch (_preJsonErr) {}
                }
                if (preParsedJson && preKnownWorkerErrCode && !res.ok) {
                  const friendlyMsg = formatTelePortWorkerErrorClient(preParsedJson, preParsedJson.detail);
                  return {
                    ...preParsedJson,
                    ok: false,
                    errorCode: preKnownWorkerErrCode,
                    rawError: String(preParsedJson.error || preKnownWorkerErrCode),
                    error: friendlyMsg,
                    userMessage: friendlyMsg,
                    _httpStatus: res.status
                  };
                }
                const isHtmlError =
                  trimmed.startsWith("<!DOCTYPE") ||
                  trimmed.startsWith("<html") ||
                  trimmed.includes("<!--[if lt IE 7]>") ||
                  res.status === 429 ||
                  res.status === 502 ||
                  res.status === 503 ||
                  res.status === 504 ||
                  (res.status >= 520 && res.status <= 524);
                if (isHtmlError) {
                  recordClientWorkerHealthSample({
                    cpuMs: res.status === 503 ? 9.5 : 8.2,
                    wallMs: wallElapsed,
                    subrequests: 12,
                    d1Ops: 4,
                    route: urlStr,
                    forcedOverload: true
                  });
                  const retryAfterRaw = res.headers ? res.headers.get("Retry-After") : null;
                  let retryAfterMs = 0;
                  if (retryAfterRaw) {
                    const secNum = Number(retryAfterRaw);
                    if (Number.isFinite(secNum) && secNum > 0) {
                      retryAfterMs = Math.min(60000, Math.round(secNum * 1000));
                    } else {
                      const dtMs = Date.parse(retryAfterRaw) - Date.now();
                      if (Number.isFinite(dtMs) && dtMs > 0) retryAfterMs = Math.min(60000, Math.round(dtMs));
                    }
                  }
                  if (retryAfterMs <= 0 && trimmed.startsWith("{")) {
                    try {
                      const errBody = JSON.parse(trimmed);
                      const bodyMs = Number(errBody?.retryAfterMs || 0);
                      const bodySec = Number(errBody?.retryAfterSec || errBody?.retry_after || 0);
                      if (Number.isFinite(bodyMs) && bodyMs > 0) {
                        retryAfterMs = Math.min(60000, Math.round(bodyMs));
                      } else if (Number.isFinite(bodySec) && bodySec > 0) {
                        retryAfterMs = Math.min(60000, Math.round(bodySec * 1000));
                      }
                    } catch (_jsonErr) {}
                  }
                  const cState = getClientWorkerCircuitState();
                  cState.consecutiveOverloads = Math.min(10, Number(cState.consecutiveOverloads || 0) + 1);
                  cState.lastStatus = res.status || 503;
                  const expCooldownMs = Math.min(45000, 2500 * Math.pow(2, Math.min(4, cState.consecutiveOverloads - 1)));
                  const jitterCooldown = Math.floor(Math.random() * 650);
                  const effectiveCooldownMs = Math.max(retryAfterMs, expCooldownMs) + jitterCooldown;
                  cState.cooldownUntil = Math.max(Number(cState.cooldownUntil || 0), Date.now() + effectiveCooldownMs);
                  const rateErr = new Error(
                    "Worker/D1 überlastet oder Rate-Limit (HTTP " + (res.status || 524) + ") – Exponential Backoff aktiv"
                  );
                  rateErr.isRateLimitOrHtml = true;
                  rateErr.httpStatus = res.status || 503;
                  rateErr.retryAfterMs = effectiveCooldownMs;
                  rateErr.consecutiveOverloads = cState.consecutiveOverloads;
                  throw rateErr;
                }
                if (res.status === 401 || res.status === 403) {
                  const canAttemptSilentRefresh =
                    res.status === 401 &&
                    !(typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) &&
                    !hasRefreshedAuth &&
                    !opts._authRefreshAttempted &&
                    !urlStr.includes("/auth/");
                  if (canAttemptSilentRefresh) {
                    clearTimeout(timer);
                    if (effectiveFetchSignal && onExternalAbort) {
                      try { effectiveFetchSignal.removeEventListener("abort", onExternalAbort); } catch (_e) {}
                      onExternalAbort = null;
                    }
                    if (effectiveFetchSignal && effectiveFetchSignal.aborted) {
                      throw new DOMException("Aborted", "AbortError");
                    }
                    let refreshedOk = false;
                    if (isHeaderSafeStr(sessionToken) && sessionToken !== sentBearerToken) {
                      // Ein paralleler Request hat die Session bereits erfolgreich erneuert
                      refreshedOk = true;
                    } else {
                      const refreshRes = await refreshTmaSessionSingleFlight();
                      refreshedOk = Boolean(refreshRes && refreshRes.ok && isHeaderSafeStr(sessionToken));
                    }
                    if (refreshedOk) {
                      if (effectiveFetchSignal && effectiveFetchSignal.aborted) {
                        throw new DOMException("Aborted", "AbortError");
                      }
                      headers["Authorization"] = "Bearer " + sessionToken;
                      let refreshedV1Tok = "";
                      try {
                        if (window.TelePortKeyring && typeof window.TelePortKeyring.getSessionToken === "function") {
                          refreshedV1Tok = String(window.TelePortKeyring.getSessionToken() || "").trim();
                        }
                      } catch (_rvErr) {}
                      const nextV1Session = isHeaderSafeStr(refreshedV1Tok) && refreshedV1Tok.startsWith("tp1s.")
                        ? refreshedV1Tok
                        : (isHeaderSafeStr(sessionToken) && sessionToken.startsWith("tp1s.") ? sessionToken : "");
                      if (nextV1Session) {
                        headers["X-Teleport-Session"] = nextV1Session;
                      } else {
                        delete headers["X-Teleport-Session"];
                      }
                      if (isHeaderSafeStr(rawInitData)) {
                        headers["X-Telegram-Init-Data"] = rawInitData;
                      } else {
                        delete headers["X-Telegram-Init-Data"];
                      }
                      if (isHeaderSafeStr(rawLaunchToken)) {
                        headers["X-Telegram-Launch-Token"] = rawLaunchToken;
                      } else {
                        delete headers["X-Telegram-Launch-Token"];
                      }
                      return await doSingleFetch(true, true);
                    }
                  }
                  let authParsed = null;
                  try {
                    authParsed = JSON.parse(text);
                  } catch (_parseErr) {
                    authParsed = null;
                  }
                  if (res.status === 403 && authParsed && typeof authParsed === "object") {
                    const revokedCode = String(authParsed.error || authParsed.errorCode || "").trim().toUpperCase();
                    const isRedemptionRoute =
                      urlStr.includes("/auth/guest-pass") ||
                      urlStr.includes("/welcome/claim") ||
                      urlStr.includes("/club-card/claim") ||
                      urlStr.includes("/live-pairing/open");
                    const isExplicitRevoke =
                      !isRedemptionRoute &&
                      (Boolean(authParsed.device_revoked) ||
                        revokedCode === "DEVICE_REVOKED" ||
                        revokedCode === "USER_REVOKED");
                    if (
                      isExplicitRevoke &&
                      window.TelePortKeyring &&
                      typeof window.TelePortKeyring.handleDeviceRevoked === "function"
                    ) {
                      try {
                        await window.TelePortKeyring.handleDeviceRevoked("api_fetch", revokedCode || "DEVICE_REVOKED");
                      } catch (_revErr) {}
                    }
                  }
                  const authResult = (authParsed && typeof authParsed === "object")
                    ? { ...authParsed }
                    : {
                        ok: false,
                        error: res.status === 401
                          ? "Authentifizierung fehlgeschlagen oder Sitzung abgelaufen (HTTP 401)."
                          : ((typeof isCurrentUserVip === "function" && isCurrentUserVip())
                              ? "Zugriff verweigert: Keine ausreichende Berechtigung (HTTP 403)."
                              : "Zugriff aktuell nicht verfügbar (HTTP 403).")
                      };
                  authResult.ok = false;
                  authResult._httpStatus = res.status;
                  authResult._authError = true;
                  return authResult;
                }
                try {
                  const parsed = preParsedJson || JSON.parse(text);
                  if (parsed && typeof parsed === "object") {
                    parsed._httpStatus = res.status;
                    if (parsed.ok === false || !res.ok) {
                      const knownParsedCode = extractKnownWorkerErrorCodeClient(parsed);
                      if (knownParsedCode) {
                        const friendlyParsedMsg = formatTelePortWorkerErrorClient(parsed, parsed.detail);
                        parsed.errorCode = knownParsedCode;
                        parsed.rawError = String(parsed.error || knownParsedCode);
                        parsed.error = friendlyParsedMsg;
                        parsed.userMessage = friendlyParsedMsg;
                      }
                    }
                  }
                  if (res.ok) {
                    const cState = getClientWorkerCircuitState();
                    cState.consecutiveOverloads = isImportBatch ? 0 : Math.max(0, Number(cState.consecutiveOverloads || 0) - 1);
                    if (cState.consecutiveOverloads === 0) cState.cooldownUntil = 0;
                  }
                  if (parsed && parsed._workerHealth && typeof parsed._workerHealth === "object") {
                    recordClientWorkerHealthSample(parsed._workerHealth);
                  } else {
                    const approxCpu = Math.min(8.5, Math.max(0.4, Number((text.length / 55000 + (isImportBatch ? 1.8 : 0.5)).toFixed(2))));
                    recordClientWorkerHealthSample({
                      cpuMs: approxCpu,
                      wallMs: wallElapsed,
                      subrequests: Number(parsed?.subrequestCount || 1),
                      d1Ops: 1,
                      route: urlStr
                    });
                  }
                  if (isGetRequest && cacheKey && parsed && parsed.ok !== false) {
                    writeBrowserApiCacheEntryClient(cacheKey, parsed, urlStr);
                  }
                  return parsed;
                } catch (e) {
                  const cleanSnippet = trimmed.replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim().slice(0, 90);
                  const parseErr = new Error("Server-Antwort kein JSON (HTTP " + res.status + "): " + (cleanSnippet || "Leere Antwort"));
                  parseErr.isRateLimitOrHtml = res.status >= 500 || res.status === 429;
                  parseErr.httpStatus = res.status;
                  throw parseErr;
                }
              } finally {
                clearTimeout(timer);
                if (effectiveFetchSignal && onExternalAbort) {
                  try { effectiveFetchSignal.removeEventListener("abort", onExternalAbort); } catch (e) {}
                }
              }
            };

            const disableInternalRetries = Boolean(opts.noRetry || isImportBatch || isBackgroundImportAux);
            const backoffDelays = disableInternalRetries ? [] : [1200, 3200];
            let lastErr = null;
            for (let attempt = 0; attempt <= backoffDelays.length; attempt++) {
              try {
                return await doSingleFetch(attempt > 0);
              } catch (err) {
                lastErr = err;
                if (effectiveFetchSignal && effectiveFetchSignal.aborted) throw err;
                if (disableInternalRetries) throw err;
                // Wenn ein Stale-Browser-Cache für diesen GET-Aufruf vorliegt und HTTP 503/429 auftritt, liefere sofort die gecachte Antwort ohne Blockade!
                if (isGetRequest && staleCacheEntry && staleCacheEntry.data && err && err.isRateLimitOrHtml) {
                  return staleCacheEntry.data;
                }
                if (attempt < backoffDelays.length) {
                  const jitterMs = Math.floor(Math.random() * 450);
                  const baseWait = err && err.isRateLimitOrHtml
                    ? Math.max(backoffDelays[attempt], Math.min(8000, Number(err.retryAfterMs || 0)))
                    : 600 * (attempt + 1);
                  await new Promise((resolve, reject) => {
                    if (effectiveFetchSignal && effectiveFetchSignal.aborted) {
                      reject(new DOMException("Aborted", "AbortError"));
                      return;
                    }
                    let onSleepAbort = null;
                    const sleepTimer = setTimeout(() => {
                      if (effectiveFetchSignal && onSleepAbort) {
                        try { effectiveFetchSignal.removeEventListener("abort", onSleepAbort); } catch (_e) {}
                      }
                      resolve();
                    }, baseWait + jitterMs);
                    if (effectiveFetchSignal) {
                      onSleepAbort = () => {
                        clearTimeout(sleepTimer);
                        reject(new DOMException("Aborted", "AbortError"));
                      };
                      effectiveFetchSignal.addEventListener("abort", onSleepAbort, { once: true });
                    }
                  });
                }
              }
            }
            if (isGetRequest && staleCacheEntry && staleCacheEntry.data) {
              return staleCacheEntry.data;
            }
            throw lastErr || new Error("Netzwerkfehler");
          } finally {
            if (isInteractiveDuringImport) {
              window._adminPriorityRequestInFlight = Math.max(0, Number(window._adminPriorityRequestInFlight || 1) - 1);
            }
          }
        };

        if (opts.signal && opts.signal.aborted) {
          return Promise.reject(new DOMException("Aborted", "AbortError"));
        }
        let trackedPromise = null;
        const p = executeNetworkFetchWithRetries();
        if (isGetRequest && cacheKey && (!opts.signal || isSharedDiscoverDedupGet) && window._clientApiInFlightGetMap instanceof Map) {
          trackedPromise = p;
          window._clientApiInFlightGetMap.set(cacheKey, p);
          p.finally(() => {
            if (window._clientApiInFlightGetMap instanceof Map && window._clientApiInFlightGetMap.get(cacheKey) === trackedPromise) {
              window._clientApiInFlightGetMap.delete(cacheKey);
            }
          });
        }
        return isSharedDiscoverDedupGet && opts.signal
          ? racePromiseWithCallerAbortClient(p, opts.signal)
          : p;
      }

      window.apiFetchJson = apiFetchJson;
      window.api = function(endpoint, opts) {
        const target = String(endpoint || "").startsWith("http")
          ? endpoint
          : (API_BASE + (String(endpoint || "").startsWith("/api/tma") ? String(endpoint || "").slice(8) : endpoint));
        return apiFetchJson(target, opts);
      };

      // =========================================================================
      // 5. DIREKTE 1-KLICK INCLUDE / EXCLUDE FILTER-AKTION (MEHRFACHAUSWAHL-SICHER & OHNE DOUBLE-TOGGLE!)
      // =========================================================================
      function normalizeGenreNameForClient(rawGenre, targetType) {
        const g = String(rawGenre || "").trim();
        if (!g) return "";
        const low = g.toLowerCase();
        const isSeries = (targetType || state.type) === "s";
        if (low === "science fiction" || low === "sci-fi" || low === "scifi") {
          return isSeries ? "Sci-Fi & Fantasy" : "Sci-Fi";
        }
        if (low === "action" && isSeries) return "Action & Adventure";
        if (low === "abenteuer" && isSeries) return "Action & Adventure";
        if (low === "action & adventure" && !isSeries) return "Action";
        if (low === "sci-fi & fantasy" && !isSeries) return "Sci-Fi";
        if (low === "fantasy" && isSeries) return "Sci-Fi & Fantasy";
        if (low === "kriegsfilm" && isSeries) return "War & Politics";
        if (low === "war & politics" && !isSeries) return "Kriegsfilm";
        return g;
      }

      async function setDirectFilter(category, value, mode) {
        const mySeq = ++filterClickSeq;
        if (sidebarFilterDebounceTimer) {
          clearTimeout(sidebarFilterDebounceTimer);
          sidebarFilterDebounceTimer = null;
        }
        if (window._directFilterSyncTimer) {
          clearTimeout(window._directFilterSyncTimer);
          window._directFilterSyncTimer = null;
        }
        if (activeAbortController) {
          try { activeAbortController.abort(); } catch (e) {}
          activeAbortController = null;
        }

        const s = state.settings || (state.settings = {});
        const applyLocalDirect = (incKey, excKey, val, m) => {
          s[incKey] = Array.isArray(s[incKey]) ? [...s[incKey]] : [];
          s[excKey] = Array.isArray(s[excKey]) ? [...s[excKey]] : [];
          if (m === "force_include") {
            s[excKey] = s[excKey].filter(x => x !== val);
            if (!s[incKey].includes(val)) s[incKey].push(val);
          } else if (m === "include") {
            if (s[incKey].includes(val)) s[incKey] = s[incKey].filter(x => x !== val);
            else { s[excKey] = s[excKey].filter(x => x !== val); s[incKey].push(val); }
          } else if (m === "exclude") {
            if (s[excKey].includes(val)) s[excKey] = s[excKey].filter(x => x !== val);
            else { s[incKey] = s[incKey].filter(x => x !== val); s[excKey].push(val); }
          } else {
            s[incKey] = s[incKey].filter(x => x !== val);
            s[excKey] = s[excKey].filter(x => x !== val);
          }
        };

        const effectiveVal = category === "genre"
          ? normalizeGenreNameForClient(value, state.type)
          : category === "platform"
            ? normalizePlatformIdClient(value)
            : String(value || "");

        if (category === "genre") {
          applyLocalDirect("includedGenres", "excludedGenres", effectiveVal, mode);
          state.genreId = "all";
          if (typeof syncSearchGenreSelectDom === "function") syncSearchGenreSelectDom();
        } else if (category === "platform") {
          s.includedPlatforms = Array.isArray(s.includedPlatforms) ? s.includedPlatforms.map(normalizePlatformIdClient) : [];
          s.excludedPlatforms = Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms.map(normalizePlatformIdClient) : [];
          applyLocalDirect("includedPlatforms", "excludedPlatforms", effectiveVal, mode);
        }
        else if (category === "era") applyLocalDirect("includedEras", "excludedEras", effectiveVal, mode);
        else if (category === "studio") applyLocalDirect("includedStudios", "excludedStudios", effectiveVal, mode);
        else if (category === "fsk") applyLocalDirect("includedFsk", "excludedFsk", effectiveVal, mode);
        else if (category === "unreleased") {
          if (mode === "include" || mode === "force_include") s.showUnreleased = true;
          else if (mode === "exclude" || mode === "neutral") s.showUnreleased = false;
          else s.showUnreleased = !Boolean(s.showUnreleased);
        }
        else if (category === "vip_streams") {
          const prevVip = Boolean(s.onlyVipStreams);
          if (mode === "include" || mode === "force_include") s.onlyVipStreams = true;
          else if (mode === "exclude" || mode === "neutral") s.onlyVipStreams = false;
          else s.onlyVipStreams = !prevVip;
          if (s.onlyVipStreams && !prevVip) {
            state.sort = "default";
          } else if (s.onlyVipStreams && state.sort === "dir_asc") {
            state.sort = "default";
          }
        }
        else if (category === "reset_category") {
          if (effectiveVal === "genres") {
            s.includedGenres = []; s.excludedGenres = [];
            state.genreId = "all";
            syncSearchGenreSelectDom();
          } else if (effectiveVal === "platforms") {
            s.includedPlatforms = []; s.excludedPlatforms = [];
          } else if (effectiveVal === "eras") {
            s.includedEras = []; s.excludedEras = [];
            s.showUnreleased = false;
          } else if (effectiveVal === "studios") {
            s.includedStudios = []; s.excludedStudios = [];
          } else if (effectiveVal === "fsk") {
            s.includedFsk = []; s.excludedFsk = [];
          }
        }
        else if (category === "reset_all") {
          window._tpProviderExplicitOverride = false;
          const ownedReset = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
          s.includedGenres = []; s.excludedGenres = [];
          s.includedPlatforms = []; s.excludedPlatforms = [];
          s.includedEras = []; s.excludedEras = [];
          s.includedStudios = []; s.excludedStudios = [];
          s.includedFsk = []; s.excludedFsk = [];
          s.showUnreleased = false;
          s.onlyVipStreams = false;
          s.ownedVipUnion = false;
          s.quickFilter4k = false;
          s.quickFilterQuality = "";
          s.quickFilterDe = false;
          if (ownedReset.length > 0 && typeof applyOwnedPlatformsSelectionToSettingsClient === "function") {
            applyOwnedPlatformsSelectionToSettingsClient(ownedReset, s);
          }
          state.newReleaseSource = "all";
          state.genreId = "all";
          state.currentCompanyId = null;
          state.currentCompanyName = "";
          state.sort = "default";
          syncSearchGenreSelectDom();
        }
        s.filtersActive = true;
        window._tpLocalFilterSeq = (Number(window._tpLocalFilterSeq || 0) + 1);
        state.sort = sanitizeSortForCurrentContextClient(state.sort);

        try {
          localStorage.removeItem("tma_cached_settings");
        } catch (e) {}

        // Sofortiges lokales UI-Update (0 ms) für Pills & Sidebar-Buttons (#8)
        const filterMount = document.getElementById("floatingFilterMount");
        if (filterMount) {
          const focusedInFilterMount = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            filterMount.contains(currentSpatialEl)
          );
          const prevChipId = focusedInFilterMount ? (currentSpatialEl.id || "") : "";
          const prevChipOnclick = focusedInFilterMount ? (currentSpatialEl.getAttribute("onclick") || "") : "";
          const prevChipIdx = focusedInFilterMount
            ? Array.from(filterMount.querySelectorAll("button, .btn, .f-pill, select")).indexOf(currentSpatialEl)
            : -1;
          tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (focusedInFilterMount) {
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              const nextControls = Array.from(filterMount.querySelectorAll("button, .btn, .f-pill, select"));
              const restoredChip =
                (prevChipId ? document.getElementById(prevChipId) : null) ||
                (prevChipOnclick ? nextControls.find(el => el.getAttribute("onclick") === prevChipOnclick) : null) ||
                (prevChipIdx >= 0 && nextControls.length ? nextControls[Math.min(prevChipIdx, nextControls.length - 1)] : null) ||
                nextControls[0] ||
                null;
              if (restoredChip) {
                jumpSpatialFocus(restoredChip, false);
              }
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
        }
        if (!filterMount && typeof syncTopBarFilterIndicatorsClient === "function") {
          syncTopBarFilterIndicatorsClient();
        }
        if (state.sidebarOpen) {
          const sbBodyNow = document.getElementById("sidebarDrawerBody");
          const canSubOnly = Boolean(sbBodyNow && sbBodyNow.children.length > 0 && sbBodyNow.querySelector(".sidebar-menu-row[data-sb-cat]"));
          renderFilterSidebarContent(false, canSubOnly ? { subPanelOnly: true } : null);
        }

        const reloadCurrentViewAfterFilterClient = async () => {
          if (state.currentView === "settings") {
            await loadSettingsView();
          } else if (state.currentView === "collection" && state.currentCollectionId) {
            await openCollectionView(state.currentCollectionId);
          } else if (state.currentView === "universe" && state.currentUniverseId) {
            await openUniverseView(state.currentUniverseId);
          } else if (state.currentView === "person" && state.currentPersonId) {
            await openPersonView(state.currentPersonId, state.currentPersonName);
          } else if (state.isSearchMode && state.searchQuery) {
            await runSearch(false, null, null, !state.sidebarOpen);
          } else {
            await loadDiscover(state.type, state.genreId, state.mode, state.sort, false, !state.sidebarOpen);
          }
        };

        const executeRemoteFilterSync = async () => {
          const isOnlyVipFilterActive = Boolean(state && state.settings && state.settings.onlyVipStreams);
          const isVipToggleAction = category === "vip_streams" || isOnlyVipFilterActive;

          // Zero-Knowledge-Vorrang: Wenn VIP-Streams aktiv ist, keine POST /api/tma/settings-Anfrage an den Worker senden!
          if (isVipToggleAction) {
            if (window._directFilterSyncTimer) {
              clearTimeout(window._directFilterSyncTimer);
              window._directFilterSyncTimer = null;
            }
            await reloadCurrentViewAfterFilterClient();
            return;
          }

          // Cloudflare-Free-Plan & Speed-Optimierung:
          // Statt pro Klick einen uncachebaren POST /api/tma/settings (inkl. D1-Write + TMDB-Fetch) auszulösen,
          // lädt die aktuelle Ansicht sofort über GET /api/tma/discover (mit X-Tma-Settings -> Edge-Cache & Browser-SWR-HIT, 0 D1-Reads!),
          // während das Speichern der Einstellungen gebündelt nach 1,4 s im Hintergrund erfolgt.
          const bgActionName = category === "reset_all"
            ? "reset_all_filters"
            : category === "unreleased"
              ? "toggle_unreleased"
              : "set_direct_filter";
          scheduleDebouncedSettingsPersistClient({
            action: bgActionName,
            category,
            value: effectiveVal,
            mode: mode === "force_include" ? "include" : mode
          }, 1400);
          await reloadCurrentViewAfterFilterClient();
        };

        // Sanftes Batch-Debounce (200 ms) bei geöffnetem Filter-Drawer (#8), damit schnelle Mehrfach-Klicks gebündelt werden
        if (state.sidebarOpen && category !== "reset_all") {
          sidebarFilterDebounceTimer = setTimeout(executeRemoteFilterSync, 200);
        } else {
          await executeRemoteFilterSync();
        }
      }

      function toggleFilterDropdown(tabKey) {
        toggleFilterSidebar(tabKey || "genres");
      }

      async function resetSidebarCategoryFiltersQuickClient(catKey) {
        triggerTmaHapticClient("selection");
        await setDirectFilter("reset_category", String(catKey || ""), "neutral");
      }

      function toggleSearchFilterCollapse() {
        state.filtersCollapsedInSearch = !state.filtersCollapsedInSearch;
        const filterMount = document.getElementById("floatingFilterMount");
        if (filterMount) tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
      }

      function loadRecentRandomKeysClient() {
        if (Array.isArray(state.recentRandomKeys) && state.recentRandomKeys.length > 0) {
          return state.recentRandomKeys;
        }
        try {
          const raw = sessionStorage.getItem("tp_recent_random_keys_v1");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              state.recentRandomKeys = parsed.map(x => String(x || "")).filter(Boolean).slice(-40);
              return state.recentRandomKeys;
            }
          }
        } catch (_e) {}
        state.recentRandomKeys = [];
        return state.recentRandomKeys;
      }

      function recordRecentRandomKeyClient(pickKey) {
        if (!pickKey) return;
        const arr = loadRecentRandomKeysClient();
        const existingIdx = arr.indexOf(pickKey);
        if (existingIdx >= 0) arr.splice(existingIdx, 1);
        arr.push(pickKey);
        while (arr.length > 40) arr.shift();
        state.recentRandomKeys = arr;
        try { sessionStorage.setItem("tp_recent_random_keys_v1", JSON.stringify(arr)); } catch (_e) {}
      }

      let triggerRandomInFlight = false;
      async function triggerRandom() {
        if (triggerRandomInFlight) return;
        triggerRandomInFlight = true;
        const isMovie = state.type !== "s";
        triggerTmaHapticClient("medium");
        let showBusy = false;
        try {
          const rngInt = typeof tpCryptoRandomIntClient === "function"
            ? tpCryptoRandomIntClient
            : (n) => Math.floor(Math.random() * n);
          const recentList = loadRecentRandomKeysClient();
          const recentSetLocal = new Set(recentList);
          const curOpenId = state.activeDetails && state.activeDetails.id ? Number(state.activeDetails.id) : 0;
          const curOpenType = state.activeDetails && (state.activeDetails.typeCode === "s" || state.activeDetails.type === "s" || state.activeDetails.media_type === "tv") ? "s" : (state.activeDetails ? "m" : "");
          const currentOpenKey = (curOpenId && curOpenType) ? (curOpenType + "_" + curOpenId) : "";
          if (currentOpenKey) {
            recentSetLocal.add(currentOpenKey);
          }

          const isZeroWorkerOrOfflineRandom = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline ||
            state._v1OnlyDiscoverMode
          );
          const isOnlyVipActiveRandom = Boolean(!state.bypassFilters && state.settings && state.settings.onlyVipStreams);
          const localV1RandomCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
          const isLegacyServerVipRandom = Boolean(
            (state && state.isAuthenticated && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) ||
            (typeof hasCatalogKeyVipClient === "function" && hasCatalogKeyVipClient())
          );
          const useDirectLocalTmdbRandom = Boolean(
            !isOnlyVipActiveRandom &&
            typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
            shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })
          );
          const hasLocalTmdbRandom = Boolean(
            !isOnlyVipActiveRandom &&
            typeof hasLocalTmdbApiKeyClient === "function" &&
            hasLocalTmdbApiKeyClient() &&
            typeof fetchLocalTmdbDiscoverFallbackClient === "function"
          );

          const pickFromLocalV1FullCatalogClient = () => {
            if (typeof pickRandomTelePortV1DiscoverItemClient === "function") {
              const res = pickRandomTelePortV1DiscoverItemClient(state.type, state.genreId, Boolean(state.bypassFilters), {
                onlyPlayableSources: isOnlyVipActiveRandom,
                companyId: state.currentCompanyId || "",
                excludeKeys: recentSetLocal,
                currentOpenKey
              });
              if (res && res.item) return [res.item];
            }
            return [];
          };

          // 1) Sofortiger 0-Latenz-Pfad über den GESAMTEN gefilterten lokalen V1-Katalog (alle N Einträge, kein Page-1-Bias!),
          //    wenn VIP-Filter aktiv ist und der lokale V1-Katalog vorhanden ist.
          if (isOnlyVipActiveRandom && localV1RandomCount > 0) {
            const v1DirectPick = pickFromLocalV1FullCatalogClient();
            if (v1DirectPick.length > 0) {
              const pick = v1DirectPick[0];
              recordRecentRandomKeyClient(state.type + "_" + pick.id);
              window._openingViaRandomDice = true;
              await openDetails(state.type, pick.id, false, pick.title || pick.name || "", pick.poster_path || "");
              return;
            }
          }

          showBusy = true;
          setBusyState(true, "Ziehe zufälligen " + (isMovie ? "Film" : "Serien-Tipp") + " mit aktiven Filtern…");

          const randomCompanyParam = state.currentCompanyId ? ("&companyId=" + encodeURIComponent(state.currentCompanyId)) : "";
          const randomOnlyVipParam = isOnlyVipActiveRandom ? "&onlyVip=1" : "";
          const randomBypassParam = state.bypassFilters ? "&bypass=1" : "";
          const randomSortParam = state.sort && state.sort !== "default" ? ("&sort=" + encodeURIComponent(state.sort)) : "";
          const excludeIdsForType = Array.from(recentSetLocal)
            .filter(k => k.startsWith(state.type + "_"))
            .map(k => k.slice(2))
            .filter(id => /^\\d+$/.test(id))
            .slice(-30);
          const randomExcludeParam = excludeIdsForType.length > 0
            ? ("&exclude=" + encodeURIComponent(excludeIdsForType.join(",")))
            : "";

          let r = null;
          if (isOnlyVipActiveRandom && (isZeroWorkerOrOfflineRandom || !isLegacyServerVipRandom)) {
            r = { ok: true, items: pickFromLocalV1FullCatalogClient() };
          } else if (isZeroWorkerOrOfflineRandom) {
            if (isOnlyVipActiveRandom) {
              const v1Items = pickFromLocalV1FullCatalogClient();
              if (v1Items.length > 0) r = { ok: true, items: v1Items };
            } else if (hasLocalTmdbRandom) {
              r = await fetchLocalTmdbDiscoverFallbackClient(
                state.type, state.genreId, "random", state.sort || "default", 1,
                state.currentCompanyId, Boolean(state.bypassFilters), { excludeKeys: recentSetLocal }
              ).catch(() => null);
            }
            if (!r || !Array.isArray(r.items) || r.items.length === 0) {
              const v1Items = pickFromLocalV1FullCatalogClient();
              if (v1Items.length > 0) r = { ok: true, items: v1Items };
            }
          } else if (useDirectLocalTmdbRandom && hasLocalTmdbRandom) {
            r = await fetchLocalTmdbDiscoverFallbackClient(
              state.type, state.genreId, "random", state.sort || "default", 1,
              state.currentCompanyId, Boolean(state.bypassFilters), { excludeKeys: recentSetLocal }
            ).catch(() => null);
            if (!r || !Array.isArray(r.items) || r.items.length === 0) {
              const v1Items = pickFromLocalV1FullCatalogClient();
              if (v1Items.length > 0) r = { ok: true, items: v1Items };
            }
          } else {
            try {
              r = await apiFetchJson(
                API_BASE + "/discover?type=" + state.type +
                "&genreId=" + encodeURIComponent(state.genreId || "all") +
                randomCompanyParam + randomOnlyVipParam + randomBypassParam + randomSortParam + randomExcludeParam +
                "&mode=random&skipSaved=1&skipSettings=1&skipMeta=1"
              );
            } catch (_randErr) {
              r = null;
            }
            if ((!r || !Array.isArray(r.items) || r.items.length === 0) && isOnlyVipActiveRandom) {
              const v1Items = pickFromLocalV1FullCatalogClient();
              if (v1Items.length > 0) r = { ok: true, items: v1Items };
            } else if ((!r || !Array.isArray(r.items) || r.items.length === 0) && hasLocalTmdbRandom) {
              r = await fetchLocalTmdbDiscoverFallbackClient(
                state.type, state.genreId, "random", state.sort || "default", 1,
                state.currentCompanyId, Boolean(state.bypassFilters), { excludeKeys: recentSetLocal }
              ).catch(() => null);
            }
            if (!r || !Array.isArray(r.items) || r.items.length === 0) {
              const v1Items = pickFromLocalV1FullCatalogClient();
              if (v1Items.length > 0) r = { ok: true, items: v1Items };
            }
          }

          let safeRandomItems = (r && Array.isArray(r.items))
            ? (typeof window.filterMediaListSafeClient === "function"
                ? window.filterMediaListSafeClient(r.items, state.type)
                : r.items)
            : [];

          // Letzter Fallback auf bereits geladene Discover-Items NUR wenn alle Vollpool-Quellen 0 Treffer lieferten
          if (safeRandomItems.length === 0 && state.currentView === "discover" && !state.isSearchMode && Array.isArray(state.items) && state.items.length > 0) {
            const safeLoaded = typeof window.filterMediaListSafeClient === "function"
              ? window.filterMediaListSafeClient(state.items, state.type)
              : state.items;
            safeRandomItems = safeLoaded.filter(it => {
              if (!it || !it.id) return false;
              const tc = it.media_type === "tv" ? "s" : (it.media_type === "movie" ? "m" : state.type);
              return tc === state.type;
            });
          }

          if (safeRandomItems.length > 0) {
            const freshPool = safeRandomItems.filter(it => it && it.id && !recentSetLocal.has(state.type + "_" + it.id));
            const nonCurrentPool = safeRandomItems.filter(it => it && it.id && (state.type + "_" + it.id) !== currentOpenKey);
            const pickPool = freshPool.length > 0 ? freshPool : (nonCurrentPool.length > 0 ? nonCurrentPool : safeRandomItems.filter(it => it && it.id));
            const pick = pickPool[rngInt(pickPool.length)] || safeRandomItems[0];
            recordRecentRandomKeyClient(state.type + "_" + pick.id);
            window._openingViaRandomDice = true;
            await openDetails(state.type, pick.id, false, pick.title || pick.name || "", pick.poster_path || "");
          } else {
            showHudToast("⚠️ Kein Zufallstreffer mit den aktuellen Filtern gefunden.");
          }
        } catch (e) {} finally {
          triggerRandomInFlight = false;
          if (showBusy) setBusyState(false);
        }
      }

      function buildSkeletonCardsHtml(count) {
        const isLiteOrTvSkel = Boolean(
          typeof document !== "undefined" &&
          document.body &&
          (document.body.getAttribute("data-perf") === "lite" || document.body.getAttribute("data-device") === "tv")
        );
        const maxAutoSkel = isLiteOrTvSkel ? 12 : 20;
        const rawTarget = count || Math.max(12, (state.items && state.items.length) ? state.items.length : maxAutoSkel);
        const targetCount = count ? Math.max(1, Number(count) || 6) : Math.min(maxAutoSkel, rawTarget);
        let html = "";
        for (let i = 0; i < targetCount; i++) {
          html += '<div class="skeleton-card" data-skeleton="1">' +
            '<div class="skeleton-poster"></div>' +
            '<div class="skeleton-body">' +
              '<div class="skeleton-line"></div>' +
              '<div class="skeleton-line short"></div>' +
            '</div>' +
          '</div>';
        }
        return html;
      }

      async function loadDiscover(type, genreId, mode, sort, bypass = false, jumpToCards = false, targetPage = 1) {
        const myReqSeq = ++catalogViewReqSeq;
        const catalogSignal = abortStaleCatalogViewRequestClient(true);
        state.type = type; state.genreId = genreId; state.mode = mode; state.sort = sort;
        state.bypassFilters = Boolean(bypass);
        const pageNum = Math.max(1, Number(targetPage) || 1);
        state.startPage = pageNum;
        state.page = pageNum;
        state.visibleCatalogPage = pageNum;
        state.hasMorePages = false;
        state.loadingMore = false;
        state.isSearchMode = false;
        state.searchFocused = false;
        state.currentView = "discover";
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        if (pageNum > 1) {
          heroCurtainScrolledToCatalog = true;
        }
        document.body.classList.remove("search-active-dim");
        updateMediaModeIndicatorDom();
        syncSearchGenreSelectDom();
        if (typeof window.notifyTvSyncViewChangedClient === "function") {
          window.notifyTvSyncViewChangedClient("discover");
        }
        if (!bypass && typeof applyOwnedPlatformsDefaultIfUnsetClient === "function") {
          applyOwnedPlatformsDefaultIfUnsetClient(false);
        }
        state._tmdbIntersectNextPage = 0;
        state._searchFallbackBannerText = "";
        const root = document.getElementById("appRoot");
        const companyQueryParam = state.currentCompanyId ? ("&companyId=" + encodeURIComponent(state.currentCompanyId)) : "";
        const isOnlyVipDiscover = Boolean(!bypass && state && state.settings && state.settings.onlyVipStreams);
        const onlyVipDiscoverParam = isOnlyVipDiscover ? "&onlyVip=1" : "";
        const localV1CatalogCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        const isLegacyServerVipDiscover = Boolean(
          (state && state.isAuthenticated && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) ||
          (typeof hasCatalogKeyVipClient === "function" && hasCatalogKeyVipClient())
        );
        const isGuestDiscoverMode = !state.isAuthenticated;
        const reqFilterSeq = Number(window._tpLocalFilterSeq || 0);
        const skipDiscoverSavedParam = (pageNum === 1 && (isGuestDiscoverMode || (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient()))) ? "&skipSaved=1" : "";
        const skipDiscoverSettingsParam = (pageNum === 1 && (isGuestDiscoverMode || reqFilterSeq > 0 || (typeof isLocalSettingsHydratedClient === "function" && isLocalSettingsHydratedClient()))) ? "&skipSettings=1" : "";
        const skipDiscoverMetaParam = (pageNum === 1 && typeof MOVIE_GENRES_CLIENT === "object" && typeof SERIES_GENRES_CLIENT === "object") ? "&skipMeta=1" : "";
        const discoverUrl = API_BASE + "/discover?type=" + type + "&genreId=" + genreId + "&mode=" + mode + "&sort=" + sort + "&page=" + pageNum + "&bypass=" + (bypass ? "1" : "0") + onlyVipDiscoverParam + companyQueryParam + skipDiscoverSavedParam + skipDiscoverSettingsParam + skipDiscoverMetaParam;
        const swrHit = (pageNum === 1 && !bypass && !isOnlyVipDiscover) ? readSwrBrowserApiCacheClient(discoverUrl) : null;
        const isInstantFromCache = Boolean((swrHit && swrHit.isFresh) || hasFreshBrowserApiCacheClient(discoverUrl));
        const getV1DiscoverPageClient = () => {
          if (state.currentCompanyId) {
            return { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum, pageSize: TELEPORT_V1_PAGE_SIZE };
          }
          return typeof getPaginatedTelePortV1DiscoverPageClient === "function"
            ? getPaginatedTelePortV1DiscoverPageClient(type, genreId, sort, bypass, pageNum, TELEPORT_V1_PAGE_SIZE, { onlyPlayableSources: isOnlyVipDiscover })
            : { items: getMatchingTelePortV1DiscoverItemsClient(type, genreId, sort, bypass, pageNum), totalResults: 0, totalPages: 1, hasMore: false, pageNum, pageSize: TELEPORT_V1_PAGE_SIZE };
        };
        const getMergedDiscoverItemsWithTelePortV1Client = (baseItems, v1PageOverride = null, useV1Fallback = false) => {
          const list = (Array.isArray(baseItems) ? baseItems : []).map(it => {
            const base = { ...it, _pageNum: pageNum };
            return typeof enrichUiItemWithTelePortV1BadgeClient === "function"
              ? enrichUiItemWithTelePortV1BadgeClient(base, type)
              : base;
          });
          // Im normalen Discover-Modus ("Alle Anbieter" / Streaming-Filter / Genre / Studio / FSK / Epoche)
          // sowie bei echten VIP × TMDB Schnittmengen: NIEMALS 40 lokale ungefilterte Titel voranschieben!
          if (!useV1Fallback) {
            return list;
          }
          if (!isOnlyVipDiscover && list.length > 0 && !useV1Fallback) {
            return list;
          }
          const v1Page = v1PageOverride || getV1DiscoverPageClient();
          const v1Items = Array.isArray(v1Page?.items) ? v1Page.items : [];
          if (v1Items.length === 0) return list;
          if (list.length === 0) return v1Items;
          const seenKeys = new Set();
          for (const it of list) {
            if (!it || !it.id) continue;
            const tCode = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : (it.typeCode === "m" || it.media_type === "movie" ? "m" : type);
            seenKeys.add(tCode + "_" + Number(it.id));
          }
          const newV1 = [];
          for (const vIt of v1Items) {
            const k = (vIt.typeCode || type) + "_" + Number(vIt.id);
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              newV1.push(vIt);
            }
          }
          return newV1.length > 0 ? [...newV1, ...list] : list;
        };

        const applyDiscoverResponseToDom = (res, shouldFocusFirst, precomputedV1Page = null) => {
          const rawServerItemsAll = Array.isArray(res?.items) ? res.items : [];
          const rawServerItems = isOnlyVipDiscover
            ? rawServerItemsAll.filter(it => Boolean(it && (it.vipQuality || it.hasVipStreams || it.isTelePortV1Catalog)))
            : rawServerItemsAll;
          const isFromLocalTmdbRes = Boolean(res && res._fromLocalTmdbFallback);
          const isIntersectionRes = Boolean(res && res._isIntersectionResult);
          const needsV1Page = Boolean(
            !isIntersectionRes && (
              isOnlyVipDiscover ||
              (!isFromLocalTmdbRes && rawServerItems.length === 0 && !(Number(res?.rawCount) > 0))
            )
          );
          const v1Page = needsV1Page
            ? (precomputedV1Page || getV1DiscoverPageClient())
            : { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum, pageSize: TELEPORT_V1_PAGE_SIZE };
          state._v1OnlyDiscoverMode = Boolean(!isIntersectionRes && !isFromLocalTmdbRes && !state.currentCompanyId && rawServerItems.length === 0 && (v1Page.totalResults > 0 || isOnlyVipDiscover) && !(Number(res?.rawCount) > 0));
          const mergedDiscoverRaw = getMergedDiscoverItemsWithTelePortV1Client(rawServerItems, v1Page, needsV1Page);
          const delSetDisc = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
          const discoverWithoutTombstones = delSetDisc && delSetDisc.size > 0
            ? mergedDiscoverRaw.filter((it) => {
                if (!it) return false;
                const tc = (it.typeCode === "s" || type === "s") ? "s" : "m";
                const cid = (tc === "s" ? "tv_" : "m_") + String(it.tmdbId || it.id || "");
                return !delSetDisc.has(cid) && !(tc === "s" && delSetDisc.has("s_" + String(it.tmdbId || it.id || "")));
              })
            : mergedDiscoverRaw;
          state.items = typeof window.filterMediaListByActiveProfileClient === "function"
            ? window.filterMediaListByActiveProfileClient(discoverWithoutTombstones, type)
            : discoverWithoutTombstones;
          const serverTotalPages = rawServerItems.length > 0 ? Math.max(1, Number(res?.totalPages) || 1) : 0;
          const serverTotalResults = rawServerItems.length > 0 ? Math.max(rawServerItems.length, Number(res?.totalResults) || rawServerItems.length) : 0;
          if (isIntersectionRes) {
            state.totalPages = Math.max(1, Number(res?.totalPages) || 1);
            state.totalResults = Math.max(state.items.length, Number(res?.totalResults) || state.items.length);
            state.hasMorePages = Boolean(res?.hasMore);
          } else if (!needsV1Page && rawServerItems.length > 0) {
            state.totalPages = Math.max(1, serverTotalPages);
            state.totalResults = Math.max(state.items.length, serverTotalResults);
            state.hasMorePages = Boolean(res?.hasMore || (pageNum < state.totalPages));
          } else {
            state.totalPages = Math.max(1, serverTotalPages, Number(v1Page.totalPages) || 1);
            state.totalResults = Math.max(state.items.length, serverTotalResults, Number(v1Page.totalResults) || 0);
            state.hasMorePages = Boolean((rawServerItems.length > 0 && res?.hasMore) || v1Page.hasMore || (pageNum < state.totalPages));
          }
          if (res.genres && typeof res.genres === "object") {
            state.genres = res.genres;
          } else {
            state.genres = type === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
          }
          syncSearchGenreSelectDom();
          if (typeof syncWishlistFromTelePortV1Client === "function" && window.TelePortCatalog && typeof window.TelePortCatalog.getActiveWatchlist === "function") {
            syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
          } else if (Array.isArray(res.savedKeys) && !(typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient())) {
            savedKeysSet = new Set(res.savedKeys.map(k => (typeof toCanonicalMediaIdClient === "function" ? toCanonicalMediaIdClient(k) : k)));
            if (state.isAuthenticated && chatId && chatId !== "guest") {
              savedKeysHydratedChatId = String(chatId);
            }
          }
          if (res.botUsername) state.botUsername = res.botUsername;
          if (res.settings && reqFilterSeq === Number(window._tpLocalFilterSeq || 0) && Number(window._tpLocalFilterSeq || 0) === 0) {
            state.settings = res.settings;
            if (state.isAuthenticated && chatId && chatId !== "guest") {
              settingsHydratedChatId = String(chatId);
            }
            let hasLocalUiScale = false;
            let hasLocalTrailerProvider = false;
            try {
              hasLocalUiScale = Boolean(localStorage.getItem("tma_ui_scale"));
              hasLocalTrailerProvider = Boolean(localStorage.getItem("tma_trailer_provider"));
            } catch (_e) {}
            if (res.settings.uiScale && !hasLocalUiScale) {
              uiScale = { ...DEFAULT_UI_SCALE, ...res.settings.uiScale };
              applyUiScaleToDom();
            }
            if (res.settings.trailerProvider && !hasLocalTrailerProvider) {
              trailerProvider = res.settings.trailerProvider;
            }
          }
          if (state.sidebarOpen) renderFilterSidebarContent(false);
          if (pageNum === 1) {
            state.vipHeroHighlights = Array.isArray(res.heroHighlights) ? res.heroHighlights : [];
            rebuildHeroSlides(state.items);
          }
          if (state.items.length === 0 && res.rawCount > 0 && !bypass) {
            state.heroSlides = [];
            if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
            if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
            tpMountSafeTemplateClient(root, '<div class="section">' + buildFloatingFilterBarHtml() + '<div class="panel-box"><div class="section-title">⚠️ Alle ' + res.rawCount + ' Treffer wurden durch deine aktiven Filter ausgeblendet</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn red" onclick="loadDiscover(\\''+escJs(type)+'\\',\\''+escJs(genreId)+'\\',\\''+escJs(mode)+'\\',\\''+escJs(sort)+'\\',true,false)">🔓 Filter hier temporär deaktivieren</button><button type="button" class="btn" onclick="setDirectFilter(\\'reset_all\\',\\'\\',\\'neutral\\')">🗑️ Alle Filter zurücksetzen</button></div></div></div>');
            if (typeof syncHeroExpandedBodyClass === "function") syncHeroExpandedBodyClass();
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
            syncSmartPageIndicatorDomClient();
            return;
          }
          renderDiscover();
          if (shouldFocusFirst && typeof focusFirstResultCard === "function") {
            focusFirstResultCard(false);
          }
        };

        // 1. ZERO-KNOWLEDGE-VORRANG & KOMBI-SCHNITTMENGE (VIP / Qualität / DE × Streaming-Anbieter / Studios):
        const activeQualityDiscover = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(state && state.settings)
          : ((state && state.settings && state.settings.quickFilter4k) ? "4k" : "");
        const hasLocalQuickFilterDiscover = Boolean(
          !bypass && state && state.settings && (Boolean(activeQualityDiscover) || state.settings.quickFilterDe)
        );
        const hasLocalStreamFilterDiscover = Boolean(isOnlyVipDiscover || hasLocalQuickFilterDiscover);
        const sDisc = (!bypass && state && state.settings && state.settings.filtersActive !== false) ? state.settings : null;
        const hasTmdbProviderOrStudioFilterDiscover = Boolean(
          sDisc && (
            (Array.isArray(sDisc.includedPlatforms) && sDisc.includedPlatforms.length > 0) ||
            (Array.isArray(sDisc.excludedPlatforms) && sDisc.excludedPlatforms.length > 0) ||
            (Array.isArray(sDisc.includedStudios) && sDisc.includedStudios.length > 0) ||
            (Array.isArray(sDisc.excludedStudios) && sDisc.excludedStudios.length > 0)
          )
        );

        // Fall A: Reine lokale Stream-Filter OHNE Anbieter/Studio -> 0ms lokal im E2E-Katalog (0 Worker-/TMDB-Anfragen!)
        if (hasLocalStreamFilterDiscover && !hasTmdbProviderOrStudioFilterDiscover && !state.currentCompanyId && localV1CatalogCount > 0) {
          window._tpSwrLocalBootRendered = false;
          const localVipPage = getV1DiscoverPageClient();
          state._v1OnlyDiscoverMode = true;
          applyDiscoverResponseToDom({
            ok: true,
            items: [],
            rawCount: 0,
            totalPages: localVipPage.totalPages,
            totalResults: localVipPage.totalResults,
            hasMore: localVipPage.hasMore
          }, jumpToCards, localVipPage);
          if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
          return;
        }

        // Fall B: Gemischte Kombi (z. B. VIP + Disney+, 1080p + DE + Netflix) -> TMDB-Discover × lokale V1-Schnittmenge im RAM (+ Fallback)
        if (hasLocalStreamFilterDiscover && hasTmdbProviderOrStudioFilterDiscover && localV1CatalogCount > 0) {
          window._tpSwrLocalBootRendered = false;
          const localFilterOpts = {
            requireVip: true,
            quality: activeQualityDiscover,
            onlyDe: Boolean(state && state.settings && state.settings.quickFilterDe)
          };
          const hasLocalTmdbKeyNow = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
          if (hasLocalTmdbKeyNow && typeof fetchLocalTmdbDiscoverIntersectedWithV1Client === "function") {
            setBusyState(true, "⏳ Kombiniere Streaming-Anbieter mit deinen verfügbaren Streams...");
            try {
              const interRes = await fetchLocalTmdbDiscoverIntersectedWithV1Client(type, genreId, mode, sort, pageNum, state.currentCompanyId, bypass, localFilterOpts);
              if (myReqSeq !== catalogViewReqSeq) return;
              if (interRes && interRes.ok !== false) {
                state._tmdbIntersectNextPage = Number(interRes._nextScanUiPage || (pageNum + 1));
                state._v1OnlyDiscoverMode = false;
                applyDiscoverResponseToDom(interRes, jumpToCards);
                if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
                return;
              }
            } catch (_interErr) {
            } finally {
              if (myReqSeq === catalogViewReqSeq) setBusyState(false);
            }
          }
          // Server-Worker-Versuch für Kombi-Schnittmenge (falls Worker TMDB hat, ohne onlyVip=1 damit TMDB-Anbieter greifen!)
          try {
            const comboUrl = discoverUrl.replace(/&onlyVip=1/g, "");
            const srvRes = await apiFetchJson(comboUrl, catalogSignal ? { signal: catalogSignal } : {});
            if (myReqSeq !== catalogViewReqSeq) return;
            if (srvRes && Array.isArray(srvRes.items) && srvRes.items.length > 0 && typeof doesItemMatchLocalStreamFiltersClient === "function") {
              const intersected = srvRes.items
                .map(it => doesItemMatchLocalStreamFiltersClient(it, type, localFilterOpts))
                .filter(Boolean);
              state._v1OnlyDiscoverMode = false;
              applyDiscoverResponseToDom({
                ...srvRes,
                _fromLocalTmdbFallback: true,
                items: intersected,
                totalResults: intersected.length
              }, jumpToCards);
              if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
              return;
            }
          } catch (_srvInterErr) {}
          // Fallback: Keine TMDB-Quelle erreichbar -> lokale passende Streams anzeigen + klaren Hinweis geben
          const fallbackLocalPage = getV1DiscoverPageClient();
          state._v1OnlyDiscoverMode = true;
          applyDiscoverResponseToDom({
            ok: true,
            items: [],
            rawCount: 0,
            totalPages: fallbackLocalPage.totalPages,
            totalResults: fallbackLocalPage.totalResults,
            hasMore: fallbackLocalPage.hasMore
          }, jumpToCards, fallbackLocalPage);
          if (typeof showHudToast === "function") {
            showHudToast("Anbieter-/Studio-Kombi benötigt TMDB – zeige passende lokale Streams als Fallback.");
          }
          if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
          return;
        }

        // 0ms-Fast-Path für 0-Worker-Offline-Modus, Direktmodus & Worker-Offline-Zustand
        const isNativeBundledShellDiscover = Boolean(
          window.TelePortNative &&
          typeof window.location !== "undefined" &&
          window.location.origin === "https://appassets.androidplatform.net"
        );
        const isNativeLocalCatalogFastPath = Boolean(isNativeBundledShellDiscover && localV1CatalogCount > 0);
        const isOfflineZeroWorkerDiscover = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );

        // 2. LEERER LOKALER KATALOG BEI VIP-STREAMS: Ohne lokale Titel und ohne Legacy-Server-VIP sofort freundliche Hinweis-Karte zeigen (nie 20.001 TMDB-Titel!)
        if (isOnlyVipDiscover && localV1CatalogCount === 0 && (isOfflineZeroWorkerDiscover || window._tpLastWorkerOffline === true || !isLegacyServerVipDiscover)) {
          state._v1OnlyDiscoverMode = true;
          applyDiscoverResponseToDom({
            ok: true,
            items: [],
            rawCount: 0,
            totalPages: 1,
            totalResults: 0,
            hasMore: false
          }, jumpToCards, { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum, pageSize: TELEPORT_V1_PAGE_SIZE });
          return;
        }

        const hasLocalTmdbDiscover = Boolean(!isOnlyVipDiscover && typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        const useDirectLocalDiscover = Boolean(
          !isOnlyVipDiscover &&
          typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
          shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })
        );
        if (isNativeLocalCatalogFastPath || isOfflineZeroWorkerDiscover || useDirectLocalDiscover) {
          const offlineV1Page = getV1DiscoverPageClient();
          if (hasLocalTmdbDiscover && typeof fetchLocalTmdbDiscoverFallbackClient === "function") {
            setBusyState(true, "⏳ Lade " + (type === "s" ? "Serien" : "Filme") + " direkt über lokalen TMDB-Key...");
            try {
              const localRes = await fetchLocalTmdbDiscoverFallbackClient(type, genreId, mode, sort, pageNum, state.currentCompanyId, bypass);
              if (myReqSeq !== catalogViewReqSeq) return;
              if (localRes && localRes.ok !== false && Array.isArray(localRes.items)) {
                applyDiscoverResponseToDom(localRes, jumpToCards, offlineV1Page);
                return;
              }
            } catch (_localDiscErr) {
            } finally {
              if (myReqSeq === catalogViewReqSeq) setBusyState(false);
            }
          }
          if (isNativeLocalCatalogFastPath || isOfflineZeroWorkerDiscover) {
            state._v1OnlyDiscoverMode = true;
            applyDiscoverResponseToDom({
              ok: true,
              items: [],
              totalPages: offlineV1Page.totalPages,
              totalResults: offlineV1Page.totalResults,
              hasMore: offlineV1Page.hasMore
            }, jumpToCards, offlineV1Page);
            if (isNativeLocalCatalogFastPath && typeof dismissBootSplashscreen === "function") {
              dismissBootSplashscreen();
            }
            if (!isNativeLocalCatalogFastPath && !isOnlyVipDiscover && !hasLocalTmdbDiscover && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
              maybePromptLocalTmdbFallbackModalClient({
                reason: "offline",
                onSaved: () => loadDiscover(type, genreId, mode, sort, bypass, jumpToCards, pageNum)
              });
            }
            return;
          }
        }
        if (pageNum > 1 && state._v1OnlyDiscoverMode && !state.currentCompanyId && !hasLocalTmdbDiscover) {
          const fastV1Page = getV1DiscoverPageClient();
          if (fastV1Page.totalResults > 0) {
            applyDiscoverResponseToDom({
              ok: true,
              items: [],
              totalPages: fastV1Page.totalPages,
              totalResults: fastV1Page.totalResults,
              hasMore: fastV1Page.hasMore
            }, jumpToCards, fastV1Page);
            return;
          }
        }

        const hasExistingMountedCards = Boolean(document.querySelector("#resultsGridContainer .card"));
        if (hasExistingMountedCards) {
          const fmPre = document.getElementById("floatingFilterMount");
          if (fmPre && typeof buildFloatingFilterBarHtml === "function") {
            tpMountSafeTemplateClient(fmPre, buildFloatingFilterBarHtml());
          }
        }
        let swrRenderedSig = "";
        if (swrHit && !swrHit.isFresh && swrHit.data && Array.isArray(swrHit.data.items) && swrHit.data.items.length > 0) {
          window._tpSwrLocalBootRendered = false;
          // Instant-Start aus persistentem Browser-Cache (SWR): sofort rendern ohne Skeletons, danach still im Hintergrund auffrischen
          const swrMerged = getMergedDiscoverItemsWithTelePortV1Client(swrHit.data.items);
          swrRenderedSig = swrMerged.map(it => it && it.id).join(",");
          applyDiscoverResponseToDom(swrHit.data, jumpToCards);
          if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
        } else if (pageNum === 1 && !bypass && !state.currentCompanyId && !isInstantFromCache && localV1CatalogCount > 0 && !hasTmdbProviderOrStudioFilterDiscover && (!hasExistingMountedCards || window._tpSwrLocalBootRendered)) {
          // 0-ms Stale-While-Revalidate aus lokal entschlüsseltem IndexedDB-Katalog nur beim Cold-Boot (nie beim Anbieter-/Filterwechsel!)
          const alreadyRenderedSameBoot = Boolean(
            window._tpSwrLocalBootRendered &&
            Array.isArray(state.items) &&
            state.items.length > 0 &&
            hasExistingMountedCards
          );
          window._tpSwrLocalBootRendered = false;
          if (alreadyRenderedSameBoot) {
            swrRenderedSig = state.items.map(it => it && it.id).join(",");
            if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
          } else {
            const swrLocalPage = getV1DiscoverPageClient();
            if (swrLocalPage && Array.isArray(swrLocalPage.items) && swrLocalPage.items.length > 0) {
              swrRenderedSig = swrLocalPage.items.map(it => it && it.id).join(",");
              applyDiscoverResponseToDom({
                ok: true,
                items: [],
                rawCount: 0,
                totalPages: swrLocalPage.totalPages,
                totalResults: swrLocalPage.totalResults,
                hasMore: swrLocalPage.hasMore
              }, jumpToCards, swrLocalPage);
              if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
            }
          }
        } else if (!isInstantFromCache) {
          window._tpSwrLocalBootRendered = false;
          const existingGrid = document.getElementById("resultsGridContainer");
          if (existingGrid && !hasExistingMountedCards) {
            tpMountSafeTemplateClient(existingGrid, buildSkeletonCardsHtml());
          }
          setBusyState(true, "⏳ Lade " + (type === "s" ? "Serien" : "Filme") + (pageNum > 1 ? (" (Seite " + pageNum + ")") : "") + "...");
        }
        try {
          const fetchOpts = catalogSignal ? { signal: catalogSignal } : {};
          const res = await apiFetchJson(discoverUrl, fetchOpts);
          if (myReqSeq !== catalogViewReqSeq) return;
          if (window._tpLastWorkerOffline === true) {
            window._tpLastWorkerOffline = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            if (typeof rerenderMountedLocalTmdbCardsClient === "function") rerenderMountedLocalTmdbCardsClient();
          }
          const serverReturnedEmptyDiscover = Boolean(
            !res ||
            res.ok === false ||
            ((!Array.isArray(res.items) || res.items.length === 0) && !(Number(res.rawCount) > 0))
          );
          if (serverReturnedEmptyDiscover && !isOnlyVipDiscover && hasLocalTmdbDiscover && typeof fetchLocalTmdbDiscoverFallbackClient === "function") {
            try {
              const localEmptyFallbackRes = await fetchLocalTmdbDiscoverFallbackClient(type, genreId, mode, sort, pageNum, state.currentCompanyId, bypass);
              if (myReqSeq !== catalogViewReqSeq) return;
              if (localEmptyFallbackRes && localEmptyFallbackRes.ok !== false && Array.isArray(localEmptyFallbackRes.items)) {
                applyDiscoverResponseToDom(localEmptyFallbackRes, jumpToCards && !swrRenderedSig);
                return;
              }
            } catch (_localEmptyFallbackErr) {}
          }
          if (res && Array.isArray(res.items) && res.items.length > 0) {
            if (!(window._tpServerTmdbConfigState && window._tpServerTmdbConfigState.fetched)) {
              window._tpServerTmdbConfigState = { fetched: true, tmdb_configured: true };
            }
            if (typeof scheduleAutoPromptLocalTmdbFallbackClient === "function") {
              scheduleAutoPromptLocalTmdbFallbackClient();
            }
          }
          if (swrRenderedSig) {
            const freshMerged = getMergedDiscoverItemsWithTelePortV1Client((res && Array.isArray(res.items)) ? res.items : []);
            const freshSig = freshMerged.map(it => it && it.id).join(",");
            // Wenn sich die Treffer nicht geändert haben, kein erneutes DOM-Rendering (0 Flackern, Fokus bleibt erhalten!)
            if (freshSig && freshSig === swrRenderedSig) {
              if (res && res.totalResults) {
                state.totalResults = Math.max(state.items.length, Number(res.totalResults) || state.items.length);
              }
              return;
            }
            // Falls der Nutzer bereits gescrollt, einen Hero-Trailer gestartet oder ein Overlay/Sidebar geöffnet hat, Fokus & Wiedergabe nicht stören
            const hasBlockingSwrRefreshUi = Boolean(
              state.page > 1 ||
              state.sidebarOpen ||
              document.getElementById("modalRoot")?.firstElementChild ||
              (typeof isHeroForegroundTrailerModeActiveClient === "function" && isHeroForegroundTrailerModeActiveClient()) ||
              (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) ||
              ((window.scrollY || document.documentElement?.scrollTop || 0) > 120) ||
              (typeof hasHeroSwipeBlockingOverlayClient === "function" && hasHeroSwipeBlockingOverlayClient())
            );
            if (hasBlockingSwrRefreshUi) return;
          }
          applyDiscoverResponseToDom(res, jumpToCards && !swrRenderedSig);
        } catch (err) {
          if (err && err.name === "AbortError") return;
          if (swrRenderedSig) return;
          if (myReqSeq !== catalogViewReqSeq) return;
          const offlineV1Page = getV1DiscoverPageClient();
          const errMsgStr = String(err?.message || "");
          const errStatusNum = Number(err?.httpStatus || 0);
          const isMissingTmdbErr = /tmdb_api_key|kein tmdb|no tmdb/i.test(errMsgStr);
          if (isMissingTmdbErr) {
            window._tpServerTmdbConfigState = { fetched: true, tmdb_configured: false };
          } else if ((errStatusNum === 0 && !(isNativeBundledShellDiscover && (typeof navigator === "undefined" || navigator.onLine !== false))) || errStatusNum >= 502) {
            window._tpLastWorkerOffline = true;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            if (typeof rerenderMountedLocalTmdbCardsClient === "function") rerenderMountedLocalTmdbCardsClient();
          }
          if (hasLocalTmdbDiscover && typeof fetchLocalTmdbDiscoverFallbackClient === "function") {
            try {
              const localRes = await fetchLocalTmdbDiscoverFallbackClient(type, genreId, mode, sort, pageNum, state.currentCompanyId, bypass);
              if (myReqSeq !== catalogViewReqSeq) return;
              if (localRes && localRes.ok !== false && Array.isArray(localRes.items)) {
                applyDiscoverResponseToDom(localRes, jumpToCards, offlineV1Page);
                return;
              }
            } catch (_localDiscCatchErr) {}
          }
          if (isOnlyVipDiscover || offlineV1Page.items.length > 0 || (window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function" && window.TelePortCatalog.getAllCatalogItems().length > 0)) {
            state._v1OnlyDiscoverMode = true;
            applyDiscoverResponseToDom({
              ok: true,
              items: [],
              totalPages: offlineV1Page.totalPages,
              totalResults: offlineV1Page.totalResults,
              hasMore: offlineV1Page.hasMore
            }, jumpToCards, offlineV1Page);
            if (!isOnlyVipDiscover && !hasLocalTmdbDiscover && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
              maybePromptLocalTmdbFallbackModalClient({
                reason: isMissingTmdbErr ? "server_missing" : "offline",
                onSaved: () => loadDiscover(type, genreId, mode, sort, bypass, jumpToCards, pageNum)
              });
            }
            return;
          }
          state.heroSlides = [];
          if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
          tpMountSafeTemplateClient(root, '<div class="section"><div class="panel-box"><div class="section-title">⚠️ Fehler beim Laden</div><p style="font-size:12px;color:var(--text-muted);margin-bottom:8px">' + esc(err.message) + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="loadDiscover(\\''+escJs(type)+'\\',\\''+escJs(genreId)+'\\',\\''+escJs(mode)+'\\',\\''+escJs(sort)+'\\')">🔄 Erneut versuchen</button>' + (!hasLocalTmdbDiscover ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'' + (isMissingTmdbErr ? 'server_missing' : 'offline') + '\\',onSaved:function(){loadDiscover(\\''+escJs(type)+'\\',\\''+escJs(genreId)+'\\',\\''+escJs(mode)+'\\',\\''+escJs(sort)+'\\');}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div></div>');
          if (typeof syncHeroExpandedBodyClass === "function") syncHeroExpandedBodyClass();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
          if (typeof syncSmartPageIndicatorDomClient === "function") syncSmartPageIndicatorDomClient(false);
          if (!hasLocalTmdbDiscover && typeof maybePromptLocalTmdbFallbackModalClient === "function") {
            maybePromptLocalTmdbFallbackModalClient({
              reason: isMissingTmdbErr ? "server_missing" : "offline",
              onSaved: () => loadDiscover(type, genreId, mode, sort, bypass, jumpToCards, pageNum)
            });
          }
        } finally {
          if (myReqSeq === catalogViewReqSeq && !isInstantFromCache) setBusyState(false);
        }
      }
