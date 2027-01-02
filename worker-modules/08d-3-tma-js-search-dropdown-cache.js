      function toggleSearchGenreDropdownOverlay(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("light");
        const overlayEl = document.getElementById("searchGenreDropdownOverlay");
        const trigBtn = document.getElementById("searchGenreTriggerBtn");
        if (!overlayEl) return;
        const willOpen = !overlayEl.classList.contains("open");
        if (willOpen) {
          closeAutocomplete();
          if (state.sidebarOpen && typeof closeFilterSidebar === "function") {
            closeFilterSidebar(true);
          }
          if (typeof closeRightMenuOverlayClient === "function") {
            closeRightMenuOverlayClient(null, false);
          }
          if (
            typeof stopHeroBackgroundVideoTeaserClient === "function" &&
            !(typeof isHeroForegroundTrailerModeActiveClient === "function" && isHeroForegroundTrailerModeActiveClient())
          ) {
            stopHeroBackgroundVideoTeaserClient();
          }
          const activeInpEl = document.activeElement;
          if (activeInpEl && activeInpEl !== document.body && typeof activeInpEl.blur === "function") {
            try { activeInpEl.blur(); } catch (_e) {}
          }
          renderSearchGenreDropdownOverlayContent();
          overlayEl.classList.add("open");
          if (trigBtn) {
            trigBtn.classList.add("is-open");
            trigBtn.setAttribute("aria-expanded", "true");
          }
          window._genreOverlayPrefX = null;
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          // Intelligenter Fokus-Sprung direkt auf das aktive Genre ("Alle Genres" bzw. gewähltes Genre) im soeben geöffneten Menü unten
          focusActiveSearchGenreOverlayChipClient();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        } else {
          closeSearchGenreDropdownOverlay(true);
        }
      }

      function closeSearchGenreDropdownOverlay(restoreTriggerFocus = false) {
        const overlayEl = document.getElementById("searchGenreDropdownOverlay");
        const trigBtn = document.getElementById("searchGenreTriggerBtn");
        const wasOpen = Boolean(overlayEl && overlayEl.classList.contains("open"));
        const focusWasInside = Boolean(
          overlayEl &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          overlayEl.contains(currentSpatialEl)
        );
        if (overlayEl) {
          overlayEl.classList.remove("open");
          overlayEl.querySelectorAll(".spatial-focus").forEach(el => el.classList.remove("spatial-focus"));
        }
        if (trigBtn) {
          trigBtn.classList.remove("is-open");
          trigBtn.setAttribute("aria-expanded", "false");
        }
        window._genreOverlayPrefX = null;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowGenreAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        const canAutoRestore = Boolean(wasOpen && restoreTriggerFocus && allowGenreAutoFocus);
        if (canAutoRestore && trigBtn && trigBtn.offsetParent !== null) {
          if (typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(trigBtn, false, "up");
          }
        } else if (canAutoRestore) {
          const fallbackBtn = document.querySelector("#topUnifiedBar .search-submit-btn") || document.getElementById("sidebarToggleBtn");
          if (fallbackBtn && fallbackBtn.offsetParent !== null && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(fallbackBtn, false, "up");
          } else if (focusWasInside && typeof currentSpatialEl !== "undefined") {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        } else if (focusWasInside && typeof currentSpatialEl !== "undefined") {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
        if (wasOpen && typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
      }

      function isCompactMobileSearchViewportClient() {
        const w = window.innerWidth || 1024;
        return w <= 960;
      }

      function selectGenreFromSearchOverlay(genreVal) {
        triggerTmaHapticClient("selection");
        const hadAutoFocus = Boolean(typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient());
        const inp = document.getElementById("searchInput");
        const willCollapseMobileSearch = Boolean(isCompactMobileSearchViewportClient() && (!inp || !inp.value.trim()));
        if (willCollapseMobileSearch) {
          collapseMobileSearchBarClient();
          if (hadAutoFocus && typeof focusFirstResultCard === "function") {
            focusFirstResultCard(false);
          }
        } else {
          closeSearchGenreDropdownOverlay(hadAutoFocus);
        }
        onSearchGenreSelectChange(genreVal);
      }

      function expandMobileSearchBarClient(focusInput = true) {
        const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
        if (hdr && isCompactMobileSearchViewportClient()) {
          if (!hdr.classList.contains("mobile-search-expanded")) {
            triggerTmaHapticClient("light");
          }
          hdr.classList.add("mobile-search-expanded");
          syncHeroSearchPlaceholderAndToggleBtnClient();
        }
        if (focusInput) {
          const inp = document.getElementById("searchInput");
          if (inp && document.activeElement !== inp) {
            try { inp.focus(); } catch (e) {}
          }
        }
      }

      function clearSearchBarFocusStateClient(collapseMobile = true, forceCollapse = false) {
        closeSearchGenreDropdownOverlay();
        closeAutocomplete();
        const inp = document.getElementById("searchInput");
        const activeEl = document.activeElement;
        if (
          activeEl &&
          typeof activeEl.blur === "function" &&
          (activeEl === inp || (activeEl.closest && activeEl.closest("#topUnifiedBar .search-bar")))
        ) {
          try { activeEl.blur(); } catch (e) {}
        }
        state.searchFocused = false;
        const bar = document.querySelector("#topUnifiedBar .search-bar");
        if (bar) {
          bar.classList.remove("is-search-focused", "has-spatial-input-focus", "search-focus-pulse");
        }
        const wrap = document.querySelector("#topUnifiedBar .search-input-wrap");
        if (wrap) {
          wrap.classList.remove("has-spatial-input-focus");
        }
        if (
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          (currentSpatialEl.id === "searchInput" || (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar")))
        ) {
          if (typeof clearAllSpatialFocusClasses === "function") {
            clearAllSpatialFocusClasses(null);
          } else {
            currentSpatialEl.classList.remove("spatial-focus");
          }
          currentSpatialEl = null;
        } else if (inp && inp.classList) {
          inp.classList.remove("spatial-focus");
        }
        if (collapseMobile) {
          const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
          const hasText = Boolean(inp && inp.value && inp.value.trim().length > 0);
          if (hdr && (forceCollapse || !hasText)) {
            hdr.classList.remove("mobile-search-expanded");
            syncHeroSearchPlaceholderAndToggleBtnClient();
          }
        }
      }

      function collapseMobileSearchBarClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("selection");
        clearSearchBarFocusStateClient(true, true);
      }

      document.addEventListener("click", (ev) => {
        const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
        if (!hdr) return;
        const t = ev.target;
        const isInsideSearchUi = Boolean(
          t && typeof t.closest === "function" && (
            t.closest("#topUnifiedBar .search-bar") ||
            t.closest("#searchAutocompleteBox") ||
            t.closest("#searchGenreDropdownOverlay") ||
            t.closest("#tvElevBtnSearch")
          )
        );
        if (!isInsideSearchUi) {
          const bar = hdr.querySelector(".search-bar");
          const inp = document.getElementById("searchInput");
          const activeInSearchBar = Boolean(
            document.activeElement &&
            document.activeElement.closest &&
            document.activeElement.closest("#topUnifiedBar .search-bar")
          );
          const isSearchActiveNow = Boolean(
            state.searchFocused ||
            activeInSearchBar ||
            hdr.classList.contains("mobile-search-expanded") ||
            (bar && (bar.classList.contains("is-search-focused") || bar.classList.contains("has-spatial-input-focus"))) ||
            (inp && (document.activeElement === inp || inp.classList.contains("spatial-focus"))) ||
            document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") ||
            document.getElementById("searchAutocompleteBox")?.classList.contains("open")
          );
          if (isSearchActiveNow) {
            clearSearchBarFocusStateClient(true, false);
          }
        }
      });

      async function onSearchGenreSelectChange(genreVal) {
        const val = String(genreVal || "all");
        const prevGenreId = String(state.genreId || "all");
        const isMovie = state.type !== "s";
        const gMap = (state.genres && Object.keys(state.genres).length > 0)
          ? state.genres
          : (isMovie ? MOVIE_GENRES_CLIENT : SERIES_GENRES_CLIENT);
        const foundEntry = Object.entries(gMap || {}).find(([, id]) => String(id) === val);
        const gName = foundEntry ? foundEntry[0] : "";
        const s = state.settings || (state.settings = {});
        const hadExcludedGenre = Boolean(gName && Array.isArray(s.excludedGenres) && s.excludedGenres.includes(gName));
        const isAlreadyExactSameState = !hadExcludedGenre && prevGenreId === val && (
          (state.isSearchMode && state.searchQuery)
            ? (gName
                ? (s.filtersActive !== false && Array.isArray(s.includedGenres) && s.includedGenres.length === 1 && s.includedGenres[0] === gName)
                : (!Array.isArray(s.includedGenres) || s.includedGenres.length === 0))
            : (
                (!state.currentView || state.currentView === "discover") &&
                !state.currentCompanyId &&
                !state.currentCollectionId &&
                !state.currentUniverseId &&
                !state.currentPersonId
              )
        );
        if (isAlreadyExactSameState) {
          syncSearchGenreSelectDom();
          return;
        }
        state.genreId = val;
        if (hadExcludedGenre) {
          s.excludedGenres = s.excludedGenres.filter(x => x !== gName);
          try {
            localStorage.removeItem("tma_cached_settings");
          } catch (e) {}
        }
        syncSearchGenreSelectDom();

        if (state.isSearchMode && state.searchQuery) {
          s.filtersActive = true;
          if (gName) {
            s.includedGenres = [gName];
          } else {
            s.includedGenres = [];
          }
          try {
            localStorage.removeItem("tma_cached_settings");
          } catch (e) {}
          syncTopBarFilterIndicatorsClient();
          await runSearch(false);
        } else {
          await loadDiscover(state.type || "m", val, state.mode || "trend", state.sort || "default", false, false);
        }
      }

      function updateMediaModeIndicatorDom() {
        const isMovie = state.type !== "s";
        const isCleanCatalogView = Boolean(
          !state.isSearchMode &&
          (!state.currentView || state.currentView === "discover") &&
          !state.currentCompanyId &&
          (!state.genreId || state.genreId === "all")
        );
        const lockMovieTab = isMovie && isCleanCatalogView;
        const lockSeriesTab = !isMovie && isCleanCatalogView;
        const mTab = document.getElementById("tabBtnMovies");
        const sTab = document.getElementById("tabBtnSeries");
        const randBtn = document.getElementById("topRandomDiceBtn");
        if (mTab) {
          mTab.classList.add("media-mode-tab");
          mTab.classList.toggle("active-movie", isMovie);
          mTab.classList.remove("active-series");
          mTab.disabled = false;
          if (lockMovieTab) {
            mTab.setAttribute("tabindex", "-1");
            mTab.setAttribute("aria-current", "page");
            mTab.setAttribute("aria-disabled", "true");
            mTab.title = "Filme (aktiv)";
          } else {
            mTab.removeAttribute("tabindex");
            mTab.removeAttribute("aria-current");
            mTab.removeAttribute("aria-disabled");
            mTab.title = isMovie ? "Zum Filme-Katalog zurückkehren" : "Zu Filme wechseln";
          }
        }
        if (sTab) {
          sTab.classList.add("media-mode-tab");
          sTab.classList.toggle("active-series", !isMovie);
          sTab.classList.remove("active-movie");
          sTab.disabled = false;
          if (lockSeriesTab) {
            sTab.setAttribute("tabindex", "-1");
            sTab.setAttribute("aria-current", "page");
            sTab.setAttribute("aria-disabled", "true");
            sTab.title = "Serien (aktiv)";
          } else {
            sTab.removeAttribute("tabindex");
            sTab.removeAttribute("aria-current");
            sTab.removeAttribute("aria-disabled");
            sTab.title = !isMovie ? "Zum Serien-Katalog zurückkehren" : "Zu Serien wechseln";
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const lockedTabEl = lockMovieTab ? mTab : (lockSeriesTab ? sTab : null);
        const otherTabEl = isMovie ? sTab : mTab;
        const lockedTabHadFocus = Boolean(
          lockedTabEl && (
            (typeof currentSpatialEl !== "undefined" && currentSpatialEl === lockedTabEl) ||
            (
              document.activeElement === lockedTabEl &&
              document.body &&
              (document.body.classList.contains("kb-nav-active") || document.body.getAttribute("data-device") === "tv")
            )
          )
        );
        if (lockedTabHadFocus) {
          if (otherTabEl && typeof setSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            setSpatialFocus(otherTabEl, false);
          } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl === lockedTabEl) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        } else if (otherTabEl && typeof currentSpatialEl !== "undefined" && currentSpatialEl === otherTabEl && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          otherTabEl.classList.add("spatial-focus");
        }
        if (randBtn) {
          randBtn.replaceChildren(
            document.createTextNode("🎲 "),
            tpElClient("span", { "class": "rand-short-txt", text: isMovie ? "Zufalls-Film" : "Zufalls-Serie" }),
            tpElClient("span", { "class": "rand-long-txt", text: " (mit Filtern)" })
          );
        }
        syncSearchGenreSelectDom();
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
      }

      function pushHistory(fn) {
        state.history.push(fn);
        const maxHist = typeof TP_HISTORY_LRU_MAX === "number" && TP_HISTORY_LRU_MAX > 0 ? TP_HISTORY_LRU_MAX : 100;
        if (state.history.length > maxHist) {
          state.history.splice(0, state.history.length - maxHist);
        }
      }
      function goBack() {
        const bodyOverlayIds = [
          "tpProfilePinModalOverlay",
          "tpWebCodecHintOverlay",
          "tpWebStreamPlayerOverlay",
          "tpMtprotoLoginModalOverlay",
          "tpEmergencyVaultConfigOverlay",
          "tpLocalTmdbFallbackOverlay",
          "tpSecureContextGuardModal",
          "tpBotNotStartedModal",
          "tpVaultOpenBrowserModal",
          "tpV1KeyringModalOverlay"
        ];
        for (let i = 0; i < bodyOverlayIds.length; i++) {
          const ovId = bodyOverlayIds[i];
          const ovEl = document.getElementById(ovId);
          if (ovEl) {
            if (ovId === "tpProfilePinModalOverlay" && typeof closeHouseholdProfilePinModalClient === "function") {
              closeHouseholdProfilePinModalClient(true);
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
              return;
            }
            if (ovId === "tpLocalTmdbFallbackOverlay" && typeof closeLocalTmdbFallbackModalClient === "function") {
              closeLocalTmdbFallbackModalClient(true, false);
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
              return;
            }
            if (ovId === "tpV1KeyringModalOverlay" && typeof closeTeleportV1KeyringModalClient === "function") {
              closeTeleportV1KeyringModalClient(true);
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
              return;
            }
            const closeBtn = ovEl.querySelector("#tpProfilePinCloseBtn, #tpWebCodecHintCloseBtn, #tpWebStreamCloseBtn, #tpWebStreamPlayerCloseBtn, #tpMtprotoCloseBtn, #tpEmergencyVaultCloseBtn, #tpBotNotStartedCloseBtn, #tpV1KeyringCloseBtn, .tp-close-btn, [data-close-modal='1']");
            if (closeBtn && typeof closeBtn.click === "function") {
              closeBtn.click();
            } else {
              ovEl.remove();
            }
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
            return;
          }
        }
        const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
        if (manual900mEl && manual900mEl.style.display && manual900mEl.style.display !== "none" && typeof closeManualNoTmdbConfirmModalClient === "function") { closeManualNoTmdbConfirmModalClient(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("lightboxRoot")?.firstElementChild) { closeLightbox(); return; }
        if (document.getElementById("customDialogRoot")?.firstElementChild) { closeCustomDialog(null); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("pageJumpModalRoot")?.firstElementChild && typeof closePageJumpModalClient === "function") { closePageJumpModalClient(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild && typeof closePersonSpotlightOverlayClient === "function") { closePersonSpotlightOverlayClient(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild && typeof closeSubModalOverlayClient === "function") { closeSubModalOverlayClient(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        const sidebarDrawer = document.getElementById("filterSidebarDrawer");
        if (state.sidebarOpen || sidebarDrawer?.classList.contains("open")) {
          if ((state.sidebarTab || sidebarDrawer?.classList.contains("has-subpanel")) && typeof closeSidebarSubPanelToMain === "function") {
            closeSidebarSubPanelToMain();
            return;
          }
          closeFilterSidebar();
          return;
        }
        if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) { closeSearchGenreDropdownOverlay(true); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) { closeAutocomplete(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded")) { collapseMobileSearchBarClient(); if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient(); return; }
        if (document.getElementById("modalRoot")?.firstElementChild) {
          if (typeof closeOpenDetailSubPanelClient === "function" && closeOpenDetailSubPanelClient()) {
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
            return;
          }
          closeDetailModal();
          return;
        }
        if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode") && typeof exitHeroForegroundTrailerModeClient === "function") {
          exitHeroForegroundTrailerModeClient();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          return;
        }
        const elev = document.getElementById("tvQuickJumpElevator");
        if (elev && !elev.classList.contains("is-dismissed") && (elev.classList.contains("has-subpanel") || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded"))) {
          if ((elev.classList.contains("has-subpanel") || state.rightMenuTab) && typeof closeRightMenuSubPanelClient === "function") {
            closeRightMenuSubPanelClient(true);
            return;
          }
          if (typeof closeRightMenuOverlayClient === "function") {
            closeRightMenuOverlayClient(null, true);
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              if (
                typeof lastElevatorReturnEl !== "undefined" &&
                lastElevatorReturnEl &&
                document.body.contains(lastElevatorReturnEl) &&
                (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(lastElevatorReturnEl)) &&
                typeof setSpatialFocus === "function"
              ) {
                setSpatialFocus(lastElevatorReturnEl, true, "left");
                lastElevatorReturnEl = null;
              } else if (typeof focusFirstResultCard === "function") {
                if (typeof lastElevatorReturnEl !== "undefined") lastElevatorReturnEl = null;
                focusFirstResultCard(false);
              }
            }
            return;
          }
        }
        const prev = state.history.pop();
        if (prev) prev(); else goHome();
        if (typeof enforceActiveProfileOnCurrentViewClient === "function") {
          enforceActiveProfileOnCurrentViewClient("back");
        }
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
      }

      // Klick auf das TelePort Logo -> Führt direkt zur Hauptseite
      function goHome(opts) {
        const keepSearchFocus = Boolean(opts && opts.keepSearchFocus);
        window._tpSwrLocalBootRendered = false;
        if (typeof cancelPendingLiveSearchClient === "function") cancelPendingLiveSearchClient();
        state.isSearchMode = false;
        state.searchQuery = "";
        state._searchFallbackBannerText = "";
        state.filtersCollapsedInSearch = false;
        state.currentView = "discover";
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.genreId = "all";
        const inp = document.getElementById("searchInput");
        if (inp && !keepSearchFocus) inp.value = "";
        updateSearchClearBtnVisibility();
        if (typeof renderQuickFilterPillsBarClient === "function") renderQuickFilterPillsBarClient();
        closeSearchGenreDropdownOverlay();
        if (!keepSearchFocus) collapseMobileSearchBarClient();
        closeLightbox();
        if (typeof closeManualNoTmdbConfirmModalClient === "function") closeManualNoTmdbConfirmModalClient();
        if (typeof closeSubModalOverlayClient === "function") closeSubModalOverlayClient();
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else {
          const mr = document.getElementById("modalRoot");
          if (mr) tpClearElClient(mr);
        }
        loadDiscover(state.type || "m", "all", "trend", "default");
        if (keepSearchFocus && inp) {
          const keepFn = () => {
            try {
              if (document.body.contains(inp) && !document.getElementById("modalRoot")?.firstElementChild) {
                if (typeof setSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                  setSpatialFocus(inp, false);
                }
                inp.focus({ preventScroll: true });
              }
            } catch (_kf) {}
          };
          keepFn();
          setTimeout(keepFn, 0);
        }
      }

      // Klick auf "Neu starten" -> Setzt auch alle aktiven Filter zurück und startet frisch auf der Hauptseite
      async function restartApp() {
        if (typeof cancelPendingLiveSearchClient === "function") cancelPendingLiveSearchClient();
        const myRestartSeq = typeof catalogViewReqSeq === "number" ? ++catalogViewReqSeq : 0;
        state.history = [];
        state.isSearchMode = false;
        state.searchQuery = "";
        state._searchFallbackBannerText = "";
        state.openFilterDropdown = null;
        state.filtersCollapsedInSearch = false;
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.genreId = "all";
        const preservedOwned = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
        const wasOwnedCfg = typeof isOwnedPlatformsConfiguredClient === "function" ? isOwnedPlatformsConfiguredClient() : false;
        window._tpProviderExplicitOverride = false;
        state.settings = {
          includedGenres: [], excludedGenres: [],
          includedPlatforms: [], excludedPlatforms: [],
          ownedPlatforms: preservedOwned.slice(),
          ownedPlatformsConfigured: wasOwnedCfg,
          ownedVipUnion: false,
          includedEras: [], excludedEras: [],
          includedStudios: [], excludedStudios: [],
          includedFsk: [], excludedFsk: [],
          showUnreleased: false,
          onlyVipStreams: false,
          quickFilter4k: false,
          quickFilterQuality: "",
          quickFilterDe: false,
          filtersActive: true
        };
        if (preservedOwned.length > 0 && typeof applyOwnedPlatformsSelectionToSettingsClient === "function") {
          applyOwnedPlatformsSelectionToSettingsClient(preservedOwned, state.settings);
        }
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
        if (typeof renderQuickFilterPillsBarClient === "function") renderQuickFilterPillsBarClient();
        closeSearchGenreDropdownOverlay();
        collapseMobileSearchBarClient();
        closeLightbox();
        if (typeof closeManualNoTmdbConfirmModalClient === "function") closeManualNoTmdbConfirmModalClient();
        if (typeof closeSubModalOverlayClient === "function") closeSubModalOverlayClient();
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else {
          const mr = document.getElementById("modalRoot");
          if (mr) tpClearElClient(mr);
        }
        setBusyState(true, "🔄 Setze alle Filter zurück & starte Mini-App neu...");
        try {
          const res = await apiFetchJson(API_BASE + "/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              action: "reset_all_filters",
              clientSettings: state.settings,
              includeDiscover: true,
              type: "m",
              genreId: "all",
              mode: "trend",
              sort: "default"
            })
          });
          if (res && res.settings) state.settings = res.settings;
          if (typeof catalogViewReqSeq === "number" && myRestartSeq !== catalogViewReqSeq) return;
          if (res && res.discover) {
            state.type = "m";
            state.genreId = "all";
            state.mode = "trend";
            state.sort = "default";
            state.startPage = 1;
            state.page = 1;
            state.items = res.discover.items || [];
            state.totalPages = Math.max(1, Number(res.discover.totalPages) || 1);
            state.totalResults = Math.max(state.items.length, Number(res.discover.totalResults) || state.items.length);
            state.hasMorePages = Boolean(res.discover.hasMore ?? (state.items.length >= 12));
            state.genres = res.discover.genres || {};
            state.vipHeroHighlights = Array.isArray(res.discover.heroHighlights) ? res.discover.heroHighlights : [];
            updateMediaModeIndicatorDom();
            rebuildHeroSlides(state.items);
            renderDiscover();
            return;
          }
        } catch (e) {} finally {
          if (typeof catalogViewReqSeq !== "number" || myRestartSeq === catalogViewReqSeq) {
            setBusyState(false);
          }
        }
        if (typeof catalogViewReqSeq !== "number" || myRestartSeq === catalogViewReqSeq) {
          loadDiscover("m", "all", "trend", "default");
        }
      }

      let _tpLocalSearchGen = 0;
      function bumpLocalSearchGenClient() {
        _tpLocalSearchGen += 1;
        return _tpLocalSearchGen;
      }
      window.bumpLocalSearchGenClient = bumpLocalSearchGenClient;

      function updateSearchInstantHitCountClient(totalCount, visible) {
        const badgeEl = document.getElementById("tpSearchInstantHitCount");
        if (!badgeEl) return;
        const inp = document.getElementById("searchInput");
        const hasText = Boolean(inp && String(inp.value || "").trim().length > 0);
        if (!visible || !hasText) {
          badgeEl.textContent = "";
          badgeEl.style.display = "none";
          return;
        }
        const n = Math.max(0, Number(totalCount) || 0);
        badgeEl.textContent = n.toLocaleString("de-DE") + (n === 1 ? " Treffer" : " Treffer");
        badgeEl.style.display = "inline-flex";
      }
      window.updateSearchInstantHitCountClient = updateSearchInstantHitCountClient;

      function updateSearchClearBtnVisibility() {
        const inp = document.getElementById("searchInput");
        const btn = document.getElementById("searchClearBtn") || document.querySelector(".search-clear-btn");
        if (!btn) return;
        const hasVal = Boolean(inp && inp.value && inp.value.length > 0);
        btn.classList.toggle("is-empty", !hasVal);
        if (!hasVal) {
          updateSearchInstantHitCountClient(0, false);
        }
        if (!hasVal && typeof currentSpatialEl !== "undefined" && currentSpatialEl === btn) {
          if (inp && typeof setSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            setSpatialFocus(inp, false);
          } else {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
      }

      function cancelPendingLiveSearchClient() {
        bumpLocalSearchGenClient();
        if (typeof liveSearchDebounceTimer !== "undefined" && liveSearchDebounceTimer) {
          clearTimeout(liveSearchDebounceTimer);
          liveSearchDebounceTimer = null;
        }
        if (typeof liveSearchAbortCtrl !== "undefined" && liveSearchAbortCtrl) {
          try { liveSearchAbortCtrl.abort(); } catch (_e) {}
          liveSearchAbortCtrl = null;
        }
        if (typeof liveSearchReqSeq === "number") {
          ++liveSearchReqSeq;
        }
      }

      function onSearchSubmitBtnClickClient() {
        const inp = document.getElementById("searchInput");
        const q = inp ? inp.value.trim() : "";
        if (!q) {
          closeSearchGenreDropdownOverlay();
          closeAutocomplete();
          expandMobileSearchBarClient(true);
          if (inp && typeof inp.focus === "function") {
            try { inp.focus({ preventScroll: true }); } catch (_e) { inp.focus(); }
          }
          return;
        }
        cancelPendingLiveSearchClient();
        closeSearchGenreDropdownOverlay();
        closeAutocomplete();
        runSearch();
      }

      function clearSearchInput() {
        cancelPendingLiveSearchClient();
        window._tpSwrLocalBootRendered = false;
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
        updateSearchInstantHitCountClient(0, false);
        state.searchFocused = true;
        state.searchMatchedCollections = [];
        state.searchMatchedUniverses = [];
        state.searchMatchedPersons = [];

        state.searchMatchedStudios = [];
        state.searchEntitiesExpanded = false;
        state._searchFallbackBannerText = "";
        document.body.classList.remove("search-active-dim");
        closeAutocomplete();
        if (state.isSearchMode) {
          goHome({ keepSearchFocus: true });
          return;
        }
        if (inp) {
          const keepEraseFocusFn = () => {
            try {
              if (document.body.contains(inp) && !document.getElementById("modalRoot")?.firstElementChild) {
                if (typeof setSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                  setSpatialFocus(inp, false);
                }
                inp.focus({ preventScroll: true });
              }
            } catch (_ef) {}
          };
          keepEraseFocusFn();
          setTimeout(keepEraseFocusFn, 0);
        }
      }

      let lastAutocompleteResponseCache = null;
      let lastAutocompleteQueryCache = "";
      let lastLiveAutocompleteAppliedKey = "";
      const liveAutocompleteCache = new Map();
      const LIVE_AUTOCOMPLETE_CACHE_MAX = 20;
      const LIVE_AUTOCOMPLETE_TTL_MS = 300000;
      let liveSearchAbortCtrl = null;
      let activeAutocompleteIndex = -1;

      function normalizeSearchQueryTextClient(rawQ) {
        return String(rawQ || "").trim().replace(/\\s+/g, " ");
      }

      function buildLiveSearchUrlClient(q) {
        const cleanQ = normalizeSearchQueryTextClient(q);
        const curScope = state.searchScope || "all";
        const isExistingSameQuery = Boolean(
          state.isSearchMode &&
          normalizeSearchQueryTextClient(state.searchQuery).toLowerCase() === cleanQ.toLowerCase()
        );
        const liveSort = isExistingSameQuery ? (state.sort || "default") : "default";
        return (
          API_BASE + "/search?q=" + encodeURIComponent(cleanQ) +
          "&scope=" + encodeURIComponent(curScope) +
          "&sort=" + encodeURIComponent(liveSort) +
          "&page=1&bypass=0"
        );
      }

      function buildLiveSearchCacheKeyClient(liveUrl) {
        const normalizedUrl = String(liveUrl || "").replace(/([?&]q=)([^&]*)/, (_, prefix, val) => {
          try {
            return prefix + encodeURIComponent(decodeURIComponent(val).toLowerCase());
          } catch (_e) {
            return prefix + String(val || "").toLowerCase();
          }
        });
        if (typeof buildBrowserApiCacheKeyClient === "function") {
          return buildBrowserApiCacheKeyClient(normalizedUrl);
        }
        const vipTag = (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ? "vip" : "std";
        return normalizedUrl + "::" + vipTag + "::" + (state.settings?.onlyVipStreams ? "ov1" : "ov0");
      }

      function onSearchInputFocus() {
        if (typeof closeRightMenuOverlayClient === "function") {
          closeRightMenuOverlayClient(null, true);
        }
        closeSearchGenreDropdownOverlay();
        expandMobileSearchBarClient(false);
        updateSearchClearBtnVisibility();
        state.searchFocused = true;
        const bar = document.querySelector("#topUnifiedBar .search-bar");
        if (bar) bar.classList.add("is-search-focused");
        const inp = document.getElementById("searchInput");
        const val = normalizeSearchQueryTextClient(inp ? inp.value : "");
        const box = document.getElementById("searchAutocompleteBox");
        if (val && val.length >= 2 && box && !box.classList.contains("open")) {
          const hasStrictLocalCatalogFocus = Boolean(
            typeof isStrictLocalCatalogSearchActiveClient === "function"
              ? isStrictLocalCatalogSearchActiveClient()
              : (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0)
          );
          if (hasStrictLocalCatalogFocus) {
            const localChunkSize = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0) ? TP_CATALOG_RENDER_CHUNK_SIZE : 40;
            const localPageFocus = typeof window.getPaginatedTelePortV1SearchPageClient === "function"
              ? window.getPaginatedTelePortV1SearchPageClient(val, state.searchScope || "all", state.sort || "default", Boolean(state.bypassFilters), 1, localChunkSize)
              : { items: [], totalResults: 0, totalPages: 1, hasMore: false };
            const strictLocalFocusRes = {
              ok: true,
              items: Array.isArray(localPageFocus.items) ? localPageFocus.items : [],
              collections: [],
              universes: [],
              persons: [],
              studios: [],
              totalPages: Math.max(1, Number(localPageFocus.totalPages) || 1),
              totalResults: Number(localPageFocus.totalResults) || 0,
              hasMore: Boolean(localPageFocus.hasMore),
              _alreadyStrictLocalV1: true
            };
            if (strictLocalFocusRes.items.length > 0) {
              renderAutocompleteSuggestions(val, strictLocalFocusRes);
            }
            return;
          }
          const isOfflineLiveFocus = Boolean(
            state._v1OnlyDiscoverMode ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline ||
            (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient())
          );
          const hasLocalTmdbLiveFocus = Boolean(
            typeof hasLocalTmdbApiKeyClient === "function" &&
            hasLocalTmdbApiKeyClient() &&
            typeof fetchLocalTmdbSearchFallbackClient === "function"
          );
          if (isOfflineLiveFocus) {
            const localFocusKey = "local::" + String(state.searchScope || "all") + "::" + val.toLowerCase();
            const cachedLocalFocus = liveAutocompleteCache.get(localFocusKey);
            if (cachedLocalFocus && cachedLocalFocus.data && (Date.now() - cachedLocalFocus.ts) < LIVE_AUTOCOMPLETE_TTL_MS) {
              renderAutocompleteSuggestions(val, mergeLiveSearchResponseWithTelePortV1Client(val, cachedLocalFocus.data));
              return;
            }
            const localOnlyRes = mergeLiveSearchResponseWithTelePortV1Client(val, {
              ok: true,
              items: [],
              collections: [],
              universes: [],
              persons: [],
              studios: [],
              totalPages: 1,
              hasMore: false
            });
            if (localOnlyRes && Array.isArray(localOnlyRes.items) && localOnlyRes.items.length > 0) {
              renderAutocompleteSuggestions(val, localOnlyRes);
            }
            if (hasLocalTmdbLiveFocus) {
              const focusSeq = ++liveSearchReqSeq;
              fetchLocalTmdbSearchFallbackClient(val, state.searchScope || "all", 1).then((localRes) => {
                if (focusSeq !== liveSearchReqSeq || !localRes || !localRes.ok) return;
                const curInp = document.getElementById("searchInput");
                if (!curInp || normalizeSearchQueryTextClient(curInp.value) !== val) return;
                const activeEl = document.activeElement;
                if (activeEl !== curInp && !(activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox"))) return;
                if (liveAutocompleteCache.has(localFocusKey)) {
                  liveAutocompleteCache.delete(localFocusKey);
                } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
                  const oldestKey = liveAutocompleteCache.keys().next().value;
                  if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
                }
                liveAutocompleteCache.set(localFocusKey, { ts: Date.now(), data: localRes });
                lastAutocompleteResponseCache = localRes;
                lastAutocompleteQueryCache = localFocusKey;
                renderAutocompleteSuggestions(val, mergeLiveSearchResponseWithTelePortV1Client(val, localRes));
              }).catch(() => {});
            }
            return;
          }
          const liveUrl = buildLiveSearchUrlClient(val);
          const liveKey = buildLiveSearchCacheKeyClient(liveUrl);
          const cachedAc = liveAutocompleteCache.get(liveKey);
          if (cachedAc && cachedAc.data && (Date.now() - cachedAc.ts) < LIVE_AUTOCOMPLETE_TTL_MS) {
            renderAutocompleteSuggestions(val, mergeLiveSearchResponseWithTelePortV1Client(val, cachedAc.data));
          } else if (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(liveUrl)) {
            const focusSeq = ++liveSearchReqSeq;
            apiFetchJson(liveUrl).then((res) => {
              if (focusSeq !== liveSearchReqSeq || !res || !res.ok) return;
              const curInp = document.getElementById("searchInput");
              const curBox = document.getElementById("searchAutocompleteBox");
              if (!curInp || normalizeSearchQueryTextClient(curInp.value) !== val) return;
              const activeEl = document.activeElement;
              if (activeEl !== curInp && !(activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox"))) return;
              if (liveAutocompleteCache.has(liveKey)) {
                liveAutocompleteCache.delete(liveKey);
              } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
                const oldestKey = liveAutocompleteCache.keys().next().value;
                if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
              }
              liveAutocompleteCache.set(liveKey, { ts: Date.now(), data: res });
              lastAutocompleteResponseCache = res;
              lastAutocompleteQueryCache = liveKey;
              if (curBox && !curBox.classList.contains("open")) {
                renderAutocompleteSuggestions(val, mergeLiveSearchResponseWithTelePortV1Client(val, res));
              }
            }).catch(() => {});
          }
        }
      }

      function onSearchInputBlur() {
        setTimeout(() => {
          const inp = document.getElementById("searchInput");
          const box = document.getElementById("searchAutocompleteBox");
          const activeEl = document.activeElement;
          const isFocusInsideAutocomplete = Boolean(
            (activeEl && activeEl === inp) ||
            (activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox")) ||
            (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#searchAutocompleteBox")) ||
            (box && typeof box.matches === "function" && box.matches(":hover"))
          );
          if (activeEl !== inp) {
            const bar = document.querySelector("#topUnifiedBar .search-bar");
            const wrap = document.querySelector("#topUnifiedBar .search-input-wrap");
            const keepSpatial = Boolean(typeof isKeyboardNavActive !== "undefined" && isKeyboardNavActive && typeof currentSpatialEl !== "undefined" && currentSpatialEl === inp);
            if (bar) {
              bar.classList.remove("is-search-focused", "search-focus-pulse");
              if (!keepSpatial) bar.classList.remove("has-spatial-input-focus");
            }
            if (wrap && !keepSpatial) {
              wrap.classList.remove("has-spatial-input-focus");
            }
            if (inp && !keepSpatial) {
              inp.classList.remove("spatial-focus");
            }
          }
          const val = (inp ? inp.value : "").trim();
          updateSearchClearBtnVisibility();
          const genreOverlayOpen = Boolean(document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open"));
          if (!val && !state.isSearchMode) {
            state.searchFocused = false;
            if (!genreOverlayOpen && activeEl !== inp && !isFocusInsideAutocomplete) {
              const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
              if (hdr) hdr.classList.remove("mobile-search-expanded");
              syncHeroSearchPlaceholderAndToggleBtnClient();
            }
          }
          if (!isFocusInsideAutocomplete) {
            closeAutocomplete();
          }
        }, 240);
      }

      function closeAutocomplete() {
        activeAutocompleteIndex = -1;
        lastLiveAutocompleteAppliedKey = "";
        const box = document.getElementById("searchAutocompleteBox");
        const focusWasInAc = Boolean(
          box &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          box.contains(currentSpatialEl)
        );
        if (box) {
          box.classList.remove("open");
          tpClearElClient(box);
        }
        const searchInpAriaEl = document.getElementById("searchInput");
        if (searchInpAriaEl) searchInpAriaEl.setAttribute("aria-expanded", "false");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (focusWasInAc) {
          const hasBlockingModal = Boolean(
            document.getElementById("modalRoot")?.firstElementChild ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
          );
          const inp = document.getElementById("searchInput");
          if (!hasBlockingModal && inp && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(inp)) && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(inp, false, "up");
          } else if (typeof currentSpatialEl !== "undefined") {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
      }

      function setAutocompleteHighlightIndexClient(nextIdx) {
        const box = document.getElementById("searchAutocompleteBox");
        if (!box || !box.classList.contains("open")) {
          activeAutocompleteIndex = -1;
          return null;
        }
        const items = Array.from(box.querySelectorAll(".ac-item"));
        if (!items.length) {
          activeAutocompleteIndex = -1;
          return null;
        }
        if (nextIdx < -1) nextIdx = items.length - 1;
        if (nextIdx >= items.length) nextIdx = -1;
        activeAutocompleteIndex = nextIdx;
        items.forEach((el, idx) => {
          const isAct = idx === activeAutocompleteIndex;
          el.classList.toggle("ac-kb-active", isAct);
          el.classList.toggle("spatial-focus", isAct);
          el.setAttribute("aria-selected", isAct ? "true" : "false");
          if (isAct && typeof window._trackSpatialFocusEl === "function") {
            window._trackSpatialFocusEl(el);
          }
        });
        if (activeAutocompleteIndex >= 0 && items[activeAutocompleteIndex]) {
          const targetEl = items[activeAutocompleteIndex];
          if (typeof currentSpatialEl !== "undefined") {
            currentSpatialEl = targetEl;
          }
          if (typeof targetEl.scrollIntoView === "function") {
            try { targetEl.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (e) {}
          }
          return targetEl;
        }
        const searchInpEl = document.getElementById("searchInput");
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && box.contains(currentSpatialEl)) {
          currentSpatialEl = searchInpEl || null;
        }
        return null;
      }

      let _tpRandomPullStageEl = null;
      let _tpRandomPullSpringTimer = null;

      function buildRandomPullFilterSummaryClient() {
        const parts = [];
        const t = state && state.type;
        if (t === "m") parts.push("Filme");
        else if (t === "s") parts.push("Serien");
        else parts.push("Filme & Serien");

        if (typeof isKidsProfileActiveClient === "function" && isKidsProfileActiveClient()) {
          parts.push("Kids");
        }

        if (state && state.bypassFilters) {
          parts.push("Filter pausiert");
          return parts.join(" · ");
        }

        const s = (state && state.settings) ? state.settings : {};
        const canShowVipSummaryChip = Boolean(
          (typeof canDisplayVipGreenDotClient === "function" && canDisplayVipGreenDotClient()) ||
          (typeof isCurrentUserVip === "function" && isCurrentUserVip())
        );
        if (canShowVipSummaryChip && s.onlyVipStreams) parts.push("VIP");

        const gIdStr = String((state && state.genreId) || "all").trim();
        const genreLabels = [];
        if (gIdStr && gIdStr !== "all") {
          const gMap = t === "s"
            ? (typeof SERIES_GENRES_CLIENT === "object" && SERIES_GENRES_CLIENT ? SERIES_GENRES_CLIENT : {})
            : (typeof MOVIE_GENRES_CLIENT === "object" && MOVIE_GENRES_CLIENT ? MOVIE_GENRES_CLIENT : {});
          const gNum = Number(gIdStr);
          for (const [gName, gVal] of Object.entries(gMap)) {
            if (Number(gVal) === gNum) {
              genreLabels.push(String(gName));
              break;
            }
          }
        }
        const incGenres = Array.isArray(s.includedGenres) ? s.includedGenres : [];
        for (const g of incGenres) {
          const clean = String(g || "").trim();
          if (clean && !genreLabels.some(x => x.toLowerCase() === clean.toLowerCase())) {
            genreLabels.push(clean);
          }
        }
        if (genreLabels.length > 0) {
          const shownG = genreLabels.slice(0, 2);
          if (genreLabels.length > 2) shownG.push("+" + (genreLabels.length - 2));
          parts.push(shownG.join(", "));
        }

        const activeCompanyId = String((state && state.currentCompanyId) || "").trim();
        const incStudios = Array.isArray(s.includedStudios) ? s.includedStudios : [];
        if (activeCompanyId || incStudios.length > 0) {
          const studioIds = Array.from(new Set([activeCompanyId, ...incStudios].map(x => String(x || "").trim()).filter(Boolean)));
          const sLabels = studioIds.slice(0, 1).map((sid) => {
            if (typeof STUDIO_OPTIONS_CLIENT !== "undefined" && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
              const found = STUDIO_OPTIONS_CLIENT.find(st => String(st.id) === sid);
              if (found && found.label) return found.label;
            }
            return "Studio";
          });
          if (studioIds.length > 1) sLabels.push("+" + (studioIds.length - 1));
          parts.push(sLabels.join(" "));
        }

        const rawIncPlatforms = Array.isArray(s.includedPlatforms) ? s.includedPlatforms : [];
        const normPlat = typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient : (v) => String(v || "").trim().toLowerCase();
        const incPlatforms = Array.from(new Set(rawIncPlatforms.map(normPlat).filter(Boolean)));
        if (incPlatforms.length > 0) {
          const pLabels = incPlatforms.slice(0, 2).map((pid) => {
            if (typeof getPlatformDisplayLabelClient === "function") {
              return getPlatformDisplayLabelClient(pid);
            }
            if (typeof PLATFORM_OPTIONS_CLIENT !== "undefined" && Array.isArray(PLATFORM_OPTIONS_CLIENT)) {
              const found = PLATFORM_OPTIONS_CLIENT.find((x) => x.id === pid);
              if (found && found.label) return found.label;
            }
            return String(pid);
          });
          if (incPlatforms.length > 2) pLabels.push("+" + (incPlatforms.length - 2));
          parts.push(pLabels.join(", "));
        }

        const incEras = Array.isArray(s.includedEras) ? s.includedEras.filter(Boolean) : [];
        if (incEras.length > 0) {
          parts.push(incEras.slice(0, 1).join("") + (incEras.length > 1 ? (" +" + (incEras.length - 1)) : ""));
        }

        const incFsk = Array.isArray(s.includedFsk) ? s.includedFsk.filter(Boolean) : [];
        if (incFsk.length > 0) {
          parts.push("FSK " + incFsk.slice(0, 2).join("/"));
        }

        if (Number(s.minRating) > 0) {
          parts.push("ab " + Number(s.minRating).toFixed(1) + "★");
        }

        const qf = [];
        if (state && state.quickFilter4k) qf.push("4K");
        if (state && state.quickFilterDe) qf.push("DE");
        if (state && state.quickFilterQuality) qf.push("Top");
        if (qf.length > 0) parts.push(qf.join("/"));

        if (parts.length > 5) {
          return parts.slice(0, 4).join(" · ") + " · +" + (parts.length - 4);
        }
        return parts.join(" · ");
      }
      if (typeof window !== "undefined") window.buildRandomPullFilterSummaryClient = buildRandomPullFilterSummaryClient;

      function ensureRandomPullStageElClient() {
        if (_tpRandomPullStageEl && document.body && document.body.contains(_tpRandomPullStageEl)) {
          return _tpRandomPullStageEl;
        }
        if (typeof document === "undefined" || !document.body) return null;
        const el = document.createElement("div");
        el.id = "tpRandomPullStage";
        el.className = "tp-random-pull-stage";
        el.setAttribute("aria-live", "polite");
        const diceNode = (typeof uiIcoClient === "function") ? tpUiIcoNodeClient("dice", "ui-ico-sm") : null;
        el.replaceChildren(
          tpElClient("div", { "class": "tp-random-pull-card" }, [
            tpElClient("div", { "class": "tp-random-pull-ring-wrap" }, [
              tpSvgElClient("svg", { "class": "tp-random-pull-ring-svg", viewBox: "0 0 42 42", "aria-hidden": "true" }, [
                tpSvgElClient("circle", { "class": "tp-random-pull-ring-bg", cx: "21", cy: "21", r: "17" }),
                tpSvgElClient("circle", { "class": "tp-random-pull-ring-fg", cx: "21", cy: "21", r: "17" })
              ]),
              tpElClient("span", { "class": "tp-random-pull-dice" }, diceNode ? [diceNode] : [])
            ]),
            tpElClient("div", { "class": "tp-random-pull-copy" }, [
              tpElClient("div", { "class": "tp-random-pull-title", text: "Zufalls-Titel" }),
              tpElClient("div", { "class": "tp-random-pull-sub", text: "Weiterziehen" })
            ]),
            tpElClient("span", { "class": "tp-random-pull-badge", text: "0%" })
          ]),
          tpElClient("div", { "class": "tp-random-pull-edge" })
        );
        document.body.appendChild(el);
        _tpRandomPullStageEl = el;
        return el;
      }

      function syncRandomPullStageVisualClient(opts) {
        const el = ensureRandomPullStageElClient();
        if (!el) return;
        if (_tpRandomPullSpringTimer) {
          clearTimeout(_tpRandomPullSpringTimer);
          _tpRandomPullSpringTimer = null;
        }
        const heightPx = Math.max(0, Math.min(138, Math.round(Number(opts && opts.heightPx) || 0)));
        const ratio = Math.max(0, Math.min(1, Number(opts && opts.ratio) || 0));
        const armed = Boolean(opts && opts.armed);
        const title = String((opts && opts.title) || "Zufalls-Titel");
        const sub = String((opts && opts.sub) || buildRandomPullFilterSummaryClient());
        const badgeText = (opts && opts.badgeText !== undefined)
          ? String(opts.badgeText)
          : (armed ? "Bereit" : (Math.round(ratio * 100) + "%"));

        const topBar = document.getElementById("topUnifiedBar");
        if (topBar) {
          const rect = topBar.getBoundingClientRect();
          const barVisible = rect.height > 4 && rect.bottom > 4;
          const topOffset = barVisible ? Math.max(40, Math.round(rect.bottom || 54)) : 0;
          el.style.setProperty("--pull-top-offset", topOffset + "px");
        } else {
          el.style.setProperty("--pull-top-offset", "0px");
        }

        el.classList.remove("is-spring-back");
        el.classList.add("is-visible");
        el.classList.toggle("is-armed", armed);
        el.style.setProperty("--pull-stage-h", heightPx + "px");

        const revealRatio = Math.max(0, Math.min(1, (heightPx - 12) / 56));
        const cardScale = armed ? 1.02 : (0.92 + revealRatio * 0.08);
        const cardY = Math.round((1 - revealRatio) * -12);
        el.style.setProperty("--pull-card-opacity", revealRatio.toFixed(3));
        el.style.setProperty("--pull-card-scale", cardScale.toFixed(3));
        el.style.setProperty("--pull-card-y", cardY + "px");
        el.style.setProperty("--pull-edge-scale", Math.min(1, ratio).toFixed(3));

        const ringFg = el.querySelector(".tp-random-pull-ring-fg");
        if (ringFg) {
          const circ = 106.81;
          ringFg.style.strokeDashoffset = (circ * (1 - ratio)).toFixed(2);
        }
        const diceEl = el.querySelector(".tp-random-pull-dice");
        if (diceEl) {
          const rotDeg = armed ? 360 : Math.round(ratio * 270);
          const diceScale = armed ? 1.14 : (0.94 + ratio * 0.12);
          diceEl.style.transform = "rotate(" + rotDeg + "deg) scale(" + diceScale.toFixed(2) + ")";
        }
        const titleEl = el.querySelector(".tp-random-pull-title");
        if (titleEl && titleEl.textContent !== title) titleEl.textContent = title;
        const subEl = el.querySelector(".tp-random-pull-sub");
        if (subEl && subEl.textContent !== sub) subEl.textContent = sub;
        const badgeEl = el.querySelector(".tp-random-pull-badge");
        if (badgeEl && badgeEl.textContent !== badgeText) badgeEl.textContent = badgeText;
      }

      let _tpAppRootSpringClearTimer = null;
      let _tpLastElasticTargetEl = null;

      function getOpenDetailModalBackdropClient() {
        const bd = document.querySelector("#modalRoot .modal-backdrop");
        if (!bd) return null;
        return bd.querySelector("#detailHeroStageEl") ? bd : null;
      }

      function getElasticPullTargetElClient() {
        const bd = getOpenDetailModalBackdropClient();
        if (bd) {
          return bd.querySelector(".modal") || bd;
        }
        return document.getElementById("appRoot");
      }

      function closeRandomPullStageVisualClient() {
        window.__tpRandomPullActive = false;
        const bar = document.querySelector("#topUnifiedBar .search-bar");
        if (bar) {
          bar.classList.remove("is-pulling-random", "is-armed");
          bar.classList.add("is-spring-back");
          bar.style.transform = "translate3d(0, 0, 0)";
          setTimeout(() => {
            if (!bar.classList.contains("is-pulling-random")) {
              bar.classList.remove("is-spring-back");
              bar.style.transform = "";
            }
          }, 440);
        }
        const targets = [];
        const appRootEl = document.getElementById("appRoot");
        if (appRootEl) targets.push(appRootEl);
        const modalEl = document.querySelector("#modalRoot .modal");
        if (modalEl && targets.indexOf(modalEl) === -1) targets.push(modalEl);
        if (_tpLastElasticTargetEl && targets.indexOf(_tpLastElasticTargetEl) === -1) {
          targets.push(_tpLastElasticTargetEl);
        }
        _tpLastElasticTargetEl = null;
        if (_tpAppRootSpringClearTimer) {
          clearTimeout(_tpAppRootSpringClearTimer);
          _tpAppRootSpringClearTimer = null;
        }
        targets.forEach((el) => {
          if (!el || !el.classList) return;
          if (el.classList.contains("is-random-rubber-dragging") || el.style.transform) {
            el.classList.remove("is-random-rubber-dragging");
            el.classList.add("is-random-rubber-spring");
            el.style.transform = "translate3d(0, 0, 0)";
          }
        });
        _tpAppRootSpringClearTimer = setTimeout(() => {
          targets.forEach((el) => {
            if (!el || !el.classList) return;
            if (!el.classList.contains("is-random-rubber-dragging")) {
              el.classList.remove("is-random-rubber-spring");
              el.style.transform = "";
            }
          });
          _tpAppRootSpringClearTimer = null;
        }, 460);
        if (typeof setHeroRubberBandOffsetClient === "function") {
          setHeroRubberBandOffsetClient(0);
        }
        if (typeof setCatalogRubberBandOffsetClient === "function") {
          setCatalogRubberBandOffsetClient(0, false);
        }
        if (_tpRandomPullStageEl) {
          _tpRandomPullStageEl.classList.add("is-spring-back");
          _tpRandomPullStageEl.classList.remove("is-armed");
          _tpRandomPullStageEl.style.setProperty("--pull-stage-h", "0px");
          _tpRandomPullStageEl.style.setProperty("--pull-card-opacity", "0");
          _tpRandomPullStageEl.style.setProperty("--pull-edge-scale", "0");
          if (_tpRandomPullSpringTimer) clearTimeout(_tpRandomPullSpringTimer);
          _tpRandomPullSpringTimer = setTimeout(() => {
            if (_tpRandomPullStageEl && !window.__tpRandomPullActive) {
              _tpRandomPullStageEl.classList.remove("is-visible", "is-spring-back");
            }
            _tpRandomPullSpringTimer = null;
          }, 450);
        }
      }
      window.syncRandomPullStageVisualClient = syncRandomPullStageVisualClient;
      window.closeRandomPullStageVisualClient = closeRandomPullStageVisualClient;

      function applyElasticRandomOffsetClient(stagePx, armed, pullBarToo) {
        const clampedPx = Math.max(0, Math.min(134, Math.round(stagePx)));
        const moveTarget = getElasticPullTargetElClient();
        if (moveTarget) {
          _tpLastElasticTargetEl = moveTarget;
          if (_tpAppRootSpringClearTimer) {
            clearTimeout(_tpAppRootSpringClearTimer);
            _tpAppRootSpringClearTimer = null;
          }
          moveTarget.classList.remove("is-random-rubber-spring");
          moveTarget.classList.add("is-random-rubber-dragging");
          moveTarget.style.transform = "translate3d(0, " + clampedPx + "px, 0)";
        }
        const bar = document.querySelector("#topUnifiedBar .search-bar");
        if (bar) {
          bar.classList.remove("is-spring-back");
          bar.classList.add("is-pulling-random");
          bar.classList.toggle("is-armed", Boolean(armed));
          const barY = pullBarToo ? Math.round(Math.min(7, clampedPx * 0.06)) : 0;
          bar.style.transform = barY > 0 ? ("translate3d(0, " + barY + "px, 0)") : "";
        }
      }

      let _tpSearchUpArmedAt = 0;
      let _tpSearchUpLastHandledAt = 0;
      let _tpSearchUpResetTimer = null;

      function markSearchBarFocusArrivalClient(viaHoldUp) {
        const now = Date.now();
        const guardMs = viaHoldUp ? 1150 : 900;
        window._tpSearchRandomGuardUntil = Math.max(Number(window._tpSearchRandomGuardUntil || 0), now + guardMs);
        if (viaHoldUp) {
          window._tpSearchHoldUpWaitKeyUp = true;
          if (window._tpSearchHoldUpWaitFallbackTimer) {
            clearTimeout(window._tpSearchHoldUpWaitFallbackTimer);
          }
          window._tpSearchHoldUpWaitFallbackTimer = setTimeout(() => {
            window._tpSearchHoldUpWaitKeyUp = false;
            window._tpSearchHoldUpWaitFallbackTimer = null;
          }, 1450);
        }
        resetSearchArrowUpArmClient();
      }
      if (typeof window !== "undefined") {
        window.markSearchBarFocusArrivalClient = markSearchBarFocusArrivalClient;
      }

      function resetSearchArrowUpArmClient() {
        const wasArmed = Boolean(_tpSearchUpArmedAt || _tpSearchUpResetTimer);
        _tpSearchUpArmedAt = 0;
        if (_tpSearchUpResetTimer) {
          clearTimeout(_tpSearchUpResetTimer);
          _tpSearchUpResetTimer = null;
        }
        if (wasArmed) {
          closeRandomPullStageVisualClient();
        }
      }

      function handleSearchArrowUpRandomClient(inpEl) {
        const now = Date.now();
        // Schutz nach dem Ankommen in der Suche (z. B. per Pfeil-oben oder Halten -> Suche)
        if (window._tpSearchHoldUpWaitKeyUp) return false;
        if (window._tpSearchRandomGuardUntil && now < window._tpSearchRandomGuardUntil) return false;
        // Doppel-Auslösung & TV-Fernbedienungs-Key-Bounce verhindern (min. 220ms zwischen 2 Drücken)
        if (_tpSearchUpLastHandledAt && (now - _tpSearchUpLastHandledAt) < 220) return false;
        // Nur auf Katalog, Suche oder Detailseite auslösen – nicht bei offenen Menüs/Overlays/Popups
        const detailBd = getOpenDetailModalBackdropClient();
        const inCatalogOrSearch = Boolean(detailBd || (state && (state.isSearchMode || !state.currentView || state.currentView === "discover")));
        if (!inCatalogOrSearch) return false;
        if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return false;
        if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return false;
        if (document.getElementById("filterSidebarDrawer")?.classList.contains("open")) return false;
        if (document.querySelector(".detail-hero-stage.is-trailer-foreground-mode")) return false;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return false;
        const customDlgCheck = document.getElementById("customDialogRoot");
        if (customDlgCheck && customDlgCheck.childNodes.length > 0) return false;
        const modalRoot = document.getElementById("modalRoot");
        if (modalRoot && modalRoot.childNodes.length > 0 && !detailBd) return false;

        _tpSearchUpLastHandledAt = now;
        const filterSummary = buildRandomPullFilterSummaryClient();
        if (_tpSearchUpArmedAt && (now - _tpSearchUpArmedAt) >= 220 && (now - _tpSearchUpArmedAt) <= 2600) {
          _tpSearchUpArmedAt = 0;
          if (_tpSearchUpResetTimer) {
            clearTimeout(_tpSearchUpResetTimer);
            _tpSearchUpResetTimer = null;
          }
          if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("heavy");
          applyElasticRandomOffsetClient(112, true, false);
          syncRandomPullStageVisualClient({
            heightPx: 112,
            ratio: 1,
            armed: true,
            title: "Zufalls-Titel wird gewürfelt…",
            sub: "Filter: " + filterSummary,
            badgeText: "2 / 2 ↑"
          });
          if (inpEl && typeof inpEl.blur === "function") inpEl.blur();
          setTimeout(() => {
            closeRandomPullStageVisualClient();
            if (typeof triggerRandom === "function") triggerRandom();
          }, 210);
          return true;
        }
        _tpSearchUpArmedAt = now;
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        applyElasticRandomOffsetClient(86, false, false);
        syncRandomPullStageVisualClient({
          heightPx: 86,
          ratio: 0.5,
          armed: false,
          title: "Nochmals ↑ drücken für Zufalls-Titel",
          sub: "Filter: " + filterSummary,
          badgeText: "1 / 2 ↑"
        });
        if (_tpSearchUpResetTimer) clearTimeout(_tpSearchUpResetTimer);
        _tpSearchUpResetTimer = setTimeout(() => {
          resetSearchArrowUpArmClient();
        }, 2600);
        return true;
      }

      function isShakeRandomEnabledClient() {
        try {
          return localStorage.getItem("tp_shake_random_enabled") !== "0";
        } catch (_e) {
          return true;
        }
      }

      function toggleShakeRandomEnabledClient() {
        const next = !isShakeRandomEnabledClient();
        try { localStorage.setItem("tp_shake_random_enabled", next ? "1" : "0"); } catch (_e) {}
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        showHudToast(next ? "Schütteln für Zufalls-Titel aktiviert" : "Schütteln für Zufalls-Titel deaktiviert");
        return next;
      }

      let _tpLastShakeTriggerAt = 0;
      function triggerShakeRandomClient() {
        if (!isShakeRandomEnabledClient()) return;
        if (typeof isTeleportTvDeviceClient === "function" && isTeleportTvDeviceClient()) return;
        const now = Date.now();
        if (now - _tpLastShakeTriggerAt < 2200) return;
        const ae = document.activeElement;
        const tag = ae && ae.tagName ? ae.tagName.toUpperCase() : "";
        if (tag === "INPUT" || tag === "TEXTAREA" || (ae && ae.isContentEditable)) return;
        if (document.querySelector(".detail-hero-stage.is-trailer-foreground-mode")) return;
        if (document.getElementById("filterSidebarDrawer")?.classList.contains("open")) return;
        _tpLastShakeTriggerAt = now;
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("heavy");
        if (typeof triggerRandom === "function") triggerRandom();
      }
      if (typeof window !== "undefined") {
        window.__tpOnNativeShake = triggerShakeRandomClient;
      }

      // Elastische Zufalls-Bühne (Rubber-Band mit sichtbarem Auszugsfach oben & Schutz vor Fehlauslösung):
      // 1) Touch-Zug kräftig nach unten an der Topbar oder ganz oben (mit Dead-Zone + Release-to-Trigger)
      // 2) Maus-Zug kräftig nach unten an der Topbar (ohne Textmarkierung in der Suche zu stören)
      // 3) Mausrad / Trackpad anhaltend hochscrollen ganz oben (mit Scroll-Auslauf- & Hero-Snap-Sperre)
      if (typeof document !== "undefined" && !window.__tpSearchPullRandomBound) {
        window.__tpSearchPullRandomBound = true;
        let pullStartX = 0;
        let pullStartY = 0;
        let pullActive = false;
        let pullArmed = false;
        let pullHalfTicked = false;
        let pullMode = ""; // "bar" | "page_top"
        let pullPointerIsMouse = false;
        let lastNonTopScrollAt = 0;

        let wheelDeadAccum = 0;
        let wheelRandomUpAccum = 0;
        let wheelHalfTicked = false;
        let wheelRandomDecayTimer = null;
        let wheelRandomCooldownUntil = 0;
        let wheelRandomLaunching = false;
        let suppressPullClickUntil = 0;

        document.addEventListener("click", (ev) => {
          if (Date.now() < suppressPullClickUntil) {
            ev.preventDefault();
            ev.stopPropagation();
          }
        }, true);

        const getActivePullScrollTop = () => {
          const detailBd = getOpenDetailModalBackdropClient();
          if (detailBd) return detailBd.scrollTop || 0;
          return window.scrollY || window.pageYOffset || 0;
        };

        // Sowohl Hauptseite als auch Detailseiten-Scroll erfassen (verhindert Fehlauslösung beim schnellen Hochscrollen)
        document.addEventListener("scroll", (ev) => {
          const detailBd = getOpenDetailModalBackdropClient();
          const y = detailBd
            ? (ev && ev.target === detailBd ? (detailBd.scrollTop || 0) : (detailBd.scrollTop || 0))
            : (window.scrollY || window.pageYOffset || 0);
          if (y > 4) {
            lastNonTopScrollAt = Date.now();
            if (wheelRandomUpAccum > 0 && !wheelRandomLaunching) {
              wheelDeadAccum = 0;
              wheelRandomUpAccum = 0;
              wheelHalfTicked = false;
              closeRandomPullStageVisualClient();
            }
          }
        }, { passive: true, capture: true });

        const isCatalogOrSearchView = () => {
          if (getOpenDetailModalBackdropClient()) return true;
          if (state && state.isSearchMode) return true;
          const v = state && state.currentView;
          return !v || v === "discover";
        };

        const isBlockedForRandomGesture = () => {
          if (wheelRandomLaunching) return true;
          if (!isCatalogOrSearchView()) return true;
          if (typeof isAnySideMenuOpenClient === "function" && isAnySideMenuOpenClient()) return true;
          if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return true;
          if (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) return true;
          if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return true;
          if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return true;
          if (document.getElementById("filterSidebarDrawer")?.classList.contains("open")) return true;
          if (document.querySelector(".detail-hero-stage.is-trailer-foreground-mode")) return true;
          if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) return true;
          if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return true;
          if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return true;
          if (document.getElementById("lightboxRoot")?.firstElementChild) return true;
          const modalRoot = document.getElementById("modalRoot");
          // Detailseite erlauben, andere Popups (Login, Korrektur etc.) weiterhin blockieren
          if (modalRoot && modalRoot.childNodes.length > 0 && !getOpenDetailModalBackdropClient()) return true;
          const customDialog = document.getElementById("customDialogRoot");
          if (customDialog && customDialog.childNodes.length > 0) return true;
          return false;
        };

        const isHeroTransitionSettling = () => {
          const now = Date.now();
          if (typeof heroSnapAnimatingUntil !== "undefined" && now < (heroSnapAnimatingUntil + 650)) return true;
          if (typeof heroMomentumDrainActive !== "undefined" && heroMomentumDrainActive) return true;
          if (typeof heroBounceLockUntil !== "undefined" && performance.now() < heroBounceLockUntil) return true;
          if (typeof detailSnapAnimatingUntil !== "undefined" && now < (detailSnapAnimatingUntil + 650)) return true;
          if (typeof detailMomentumDrainActive !== "undefined" && detailMomentumDrainActive) return true;
          if (typeof detailBounceLockUntil !== "undefined" && performance.now() < detailBounceLockUntil) return true;
          return false;
        };

        const canPageTopRandomPull = () => {
          if (!isCatalogOrSearchView()) return false;
          if (getActivePullScrollTop() > 2) return false;
          if (isHeroTransitionSettling()) return false;
          const detailBd = getOpenDetailModalBackdropClient();
          if (detailBd) {
            // In Detailseite Zone 1 (Streams/Episoden) geht normales Hochwischen zuerst zurück zur Detail-Bühne (Zone 0)
            if (typeof detailCurtainCollapsed !== "undefined" && detailCurtainCollapsed) {
              return false;
            }
            return true;
          }
          // Wenn der Hero-Slider manuell deaktiviert wurde (state.heroHidden),
          // direkt am Katalog-Anfang Zufall erlauben – ohne den Slider zu öffnen oder die Einstellung zurückzusetzen!
          if (state && state.heroHidden) {
            return true;
          }
          // Wenn der Hero-Slider aktiviert, aber gerade eingeklappt (Zone 1 Katalog) ist,
          // gehört normales Wischen/Scrollen am oberen Rand zuerst dem Hero-Slider!
          const heroAvail = (typeof isHeroStageAvailableForCurrentViewClient === "function")
            ? isHeroStageAvailableForCurrentViewClient()
            : (Array.isArray(state.heroSlides) && state.heroSlides.length > 0);
          if (heroAvail && typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) {
            return false;
          }
          return true;
        };

        const isTopBarPullHandle = (targetEl) => {
          if (!targetEl || typeof targetEl.closest !== "function") return false;
          const topBar = targetEl.closest("#topUnifiedBar");
          if (!topBar) return false;
          // Buttons/Links/Selects in der Topbar niemals beim Klicken abfangen
          if (targetEl.closest("button, a, select")) return false;
          return true;
        };

        const isHeroStagePullHandle = (targetEl) => {
          if (!targetEl || typeof targetEl.closest !== "function") return false;
          const stage = targetEl.closest("#detailHeroStageEl, #heroStageEl");
          if (!stage) return false;
          // Interaktive Elemente, Karussells, Player-Controls und aufgeklappte Beschreibungen unberührt lassen
          if (targetEl.closest("button, a, select, input, textarea, label, .expandable-desc-box.is-expanded, .detail-carousel-wrap, .hero-dots-nav, .detail-cinema-player-dock, .cinema-top-hud, .cinema-pause-quick-bar, .cinema-end-overlay")) {
            return false;
          }
          return true;
        };

        // Elastische Gummiband-Kurve: anfangs spürbar nachgiebig, vor dem Auslösepunkt spürbar straffer (bis 132px)
        const computeElasticStagePx = (effPx) => {
          return Math.min(132, Math.round(136 * (1 - Math.exp(-Math.max(0, effPx) / 118))));
        };

        const launchRandomWithStageFeedback = () => {
          wheelRandomLaunching = true;
          window.__tpRandomPullActive = true;
          wheelRandomCooldownUntil = Date.now() + 2600;
          const filterSummary = buildRandomPullFilterSummaryClient();
          applyElasticRandomOffsetClient(124, true, false);
          syncRandomPullStageVisualClient({
            heightPx: 124,
            ratio: 1,
            armed: true,
            title: "Zufalls-Titel wird gewürfelt…",
            sub: "Filter: " + filterSummary,
            badgeText: "Los!"
          });
          const inp = document.getElementById("searchInput");
          if (inp && typeof inp.blur === "function") inp.blur();
          if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("success");
          setTimeout(() => {
            closeRandomPullStageVisualClient();
            const openDetailBd = getOpenDetailModalBackdropClient();
            if (openDetailBd && openDetailBd.scrollTop > 0) {
              openDetailBd.scrollTop = 0;
            }
            if (typeof detailCurtainCollapsed !== "undefined") {
              detailCurtainCollapsed = false;
            }
            wheelRandomLaunching = false;
            window.__tpRandomPullJustEndedAt = Date.now();
            if (typeof triggerRandom === "function") triggerRandom();
          }, 230);
        };

        const resetStaleRandomPullStateClient = () => {
          const hadPull = Boolean(pullMode || pullActive || window.__tpRandomPullActive);
          pullMode = "";
          pullActive = false;
          pullArmed = false;
          pullHalfTicked = false;
          pullPointerIsMouse = false;
          window.__tpRandomPullActive = false;
          if (hadPull && !wheelRandomLaunching) {
            try { closeRandomPullStageVisualClient(); } catch (_e) {}
          }
        };
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) resetStaleRandomPullStateClient();
        });
        window.addEventListener("pagehide", resetStaleRandomPullStateClient);
        window.addEventListener("blur", resetStaleRandomPullStateClient);
        window.addEventListener("tp:app-sleep-change", (ev) => {
          if (ev && ev.detail && ev.detail.sleeping) resetStaleRandomPullStateClient();
        });

        // --- A. Touch-Zug kräftig nach unten (Suchleiste/Topbar oder ganz oben am Seitenrand) ---
        document.addEventListener("touchstart", (ev) => {
          if (pullMode && !pullActive) pullMode = "";
          if (!ev.touches || ev.touches.length !== 1) return;
          if (isBlockedForRandomGesture()) return;
          const t = ev.target;
          if (t && typeof t.closest === "function" && t.closest(".expandable-desc-box.is-expanded, .floating-filter-bar, .ff-controls-grid")) return;
          const inBarHandle = isTopBarPullHandle(t);
          const settledAtTop = (Date.now() - lastNonTopScrollAt) > 450;
          const canTopPull = !inBarHandle && settledAtTop && canPageTopRandomPull();
          if (!inBarHandle && !canTopPull) return;
          pullMode = inBarHandle ? "bar" : "page_top";
          pullStartX = ev.touches[0].clientX;
          pullStartY = ev.touches[0].clientY;
          pullActive = false;
          pullArmed = false;
          pullHalfTicked = false;
          pullPointerIsMouse = false;
        }, { passive: true, capture: true });

        document.addEventListener("touchmove", (ev) => {
          if (!pullMode || !ev.touches || ev.touches.length !== 1) return;
          const dx = ev.touches[0].clientX - pullStartX;
          const dy = ev.touches[0].clientY - pullStartY;
          const TOUCH_DEADZONE_PX = 26;

          // Pull-to-Refresh ("Seite aktualisieren") auf iOS Safari & Android WebViews bereits ab 4px abfangen,
          // während das visuelle Auszugsfach erst nach der 26px Dead-Zone öffnet!
          if (!pullActive && dy > 4 && dy > Math.abs(dx) * 1.15 && (pullMode === "bar" || canPageTopRandomPull())) {
            if (ev.cancelable) ev.preventDefault();
          }

          if (!pullActive) {
            if (dy > TOUCH_DEADZONE_PX && dy > Math.abs(dx) * 1.45 && (pullMode === "bar" || canPageTopRandomPull())) {
              pullActive = true;
              window.__tpRandomPullActive = true;
            } else if (Math.abs(dx) > 18 || dy < -10) {
              pullMode = "";
              return;
            } else {
              return;
            }
          }
          const effPx = Math.max(0, dy - TOUCH_DEADZONE_PX);
          const TOUCH_ARM_EFF_PX = 142; // Gesamtweg ~168px für bewusstes Auslösen
          const TOUCH_DISARM_EFF_PX = 114; // Hysterese zum sauberen Zurücknehmen
          const ratio = Math.min(1, effPx / TOUCH_ARM_EFF_PX);
          const stagePx = computeElasticStagePx(effPx);
          const nextArmed = pullArmed ? (effPx >= TOUCH_DISARM_EFF_PX) : (effPx >= TOUCH_ARM_EFF_PX);

          if (!pullHalfTicked && ratio >= 0.5 && !nextArmed) {
            pullHalfTicked = true;
            if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
          } else if (ratio < 0.4) {
            pullHalfTicked = false;
          }

          if (nextArmed !== pullArmed) {
            pullArmed = nextArmed;
            if (typeof triggerTmaHapticClient === "function") {
              triggerTmaHapticClient(pullArmed ? "heavy" : "selection");
            }
          }

          const filterSummary = buildRandomPullFilterSummaryClient();
          const titleTxt = pullArmed
            ? "Jetzt loslassen für Zufalls-Titel!"
            : (ratio >= 0.6 ? "Fast bereit — noch weiterziehen" : "Zufalls-Titel ziehen");
          const subTxt = (pullArmed ? "Filter: " : "Weiter nach unten ziehen · ") + filterSummary;

          applyElasticRandomOffsetClient(stagePx, pullArmed, pullMode === "bar");
          syncRandomPullStageVisualClient({
            heightPx: stagePx,
            ratio: ratio,
            armed: pullArmed,
            title: titleTxt,
            sub: subTxt
          });

          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
        }, { passive: false, capture: true });

        // --- B. Maus-Zug kräftig nach unten an der Suchleiste/Topbar oder Hero-/Detail-Bühne (Desktop) ---
        document.addEventListener("mousedown", (ev) => {
          if (ev.button !== 0 || isBlockedForRandomGesture()) return;
          const inBarHandle = isTopBarPullHandle(ev.target);
          const inHeroHandle = !inBarHandle && canPageTopRandomPull() && isHeroStagePullHandle(ev.target);
          if (!inBarHandle && !inHeroHandle) return;
          // Text-Markierung im bereits fokussierten Suchfeld mit Inhalt nicht stören
          const inp = document.getElementById("searchInput");
          if (inp && ev.target === inp && document.activeElement === inp && String(inp.value || "").trim().length > 0) {
            return;
          }
          pullMode = inBarHandle ? "bar" : "page_top";
          pullStartX = ev.clientX;
          pullStartY = ev.clientY;
          pullActive = false;
          pullArmed = false;
          pullHalfTicked = false;
          pullPointerIsMouse = true;
        }, { passive: true });

        document.addEventListener("mousemove", (ev) => {
          if (!pullPointerIsMouse || !pullMode) return;
          if (ev.buttons !== undefined && ev.buttons === 0) {
            pullMode = "";
            pullPointerIsMouse = false;
            if (pullActive) {
              pullActive = false;
              pullArmed = false;
              closeRandomPullStageVisualClient();
            }
            return;
          }
          const dx = ev.clientX - pullStartX;
          const dy = ev.clientY - pullStartY;
          const MOUSE_DEADZONE_PX = 22;
          if (!pullActive) {
            if (dy > MOUSE_DEADZONE_PX && dy > Math.abs(dx) * 1.9 && (pullMode === "bar" || canPageTopRandomPull())) {
              pullActive = true;
              window.__tpRandomPullActive = true;
              try { window.getSelection()?.removeAllRanges(); } catch (_e) {}
            } else if (Math.abs(dx) > 16 || dy < -10) {
              pullPointerIsMouse = false;
              pullMode = "";
              return;
            } else {
              return;
            }
          }
          const effPx = Math.max(0, dy - MOUSE_DEADZONE_PX);
          const MOUSE_ARM_EFF_PX = 138; // Gesamtweg ~160px
          const MOUSE_DISARM_EFF_PX = 112;
          const ratio = Math.min(1, effPx / MOUSE_ARM_EFF_PX);
          const stagePx = computeElasticStagePx(effPx);
          const nextArmed = pullArmed ? (effPx >= MOUSE_DISARM_EFF_PX) : (effPx >= MOUSE_ARM_EFF_PX);
          if (nextArmed !== pullArmed) pullArmed = nextArmed;

          const filterSummary = buildRandomPullFilterSummaryClient();
          const titleTxt = pullArmed
            ? "Jetzt loslassen für Zufalls-Titel!"
            : (ratio >= 0.6 ? "Fast bereit — noch weiterziehen" : "Zufalls-Titel ziehen");
          const subTxt = (pullArmed ? "Filter: " : "Maus weiter nach unten ziehen · ") + filterSummary;

          applyElasticRandomOffsetClient(stagePx, pullArmed, pullMode === "bar");
          syncRandomPullStageVisualClient({
            heightPx: stagePx,
            ratio: ratio,
            armed: pullArmed,
            title: titleTxt,
            sub: subTxt
          });
        }, { passive: true });

        const finishSearchPull = (ev) => {
          if (!pullMode) return;
          const shouldTrigger = pullActive && pullArmed;
          const hadActive = pullActive;
          pullMode = "";
          pullActive = false;
          pullArmed = false;
          pullHalfTicked = false;
          pullPointerIsMouse = false;
          if (hadActive) {
            window.__tpRandomPullJustEndedAt = Date.now();
            suppressPullClickUntil = Date.now() + 340;
            if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
          }
          if (shouldTrigger) {
            launchRandomWithStageFeedback();
          } else if (hadActive) {
            closeRandomPullStageVisualClient();
          }
        };
        document.addEventListener("touchend", finishSearchPull, { passive: true, capture: true });
        document.addEventListener("touchcancel", finishSearchPull, { passive: true, capture: true });
        document.addEventListener("mouseup", finishSearchPull, { passive: true });

        // --- C. Mausrad / Trackpad anhaltend hochscrollen ganz oben (mit Momentum- & Hero-Snap-Schutz) ---
        window.addEventListener("wheel", (ev) => {
          if (isBlockedForRandomGesture()) return;
          const now = Date.now();
          if (now < wheelRandomCooldownUntil) return;
          const mult = ev.deltaMode === 1 ? 24 : (ev.deltaMode === 2 ? 360 : 1);
          const dy = (Number(ev.deltaY) || 0) * mult;
          if (dy >= -1) {
            if ((wheelRandomUpAccum > 0 || wheelDeadAccum > 0) && dy > 2) {
              wheelDeadAccum = 0;
              wheelRandomUpAccum = 0;
              wheelHalfTicked = false;
              closeRandomPullStageVisualClient();
            }
            return;
          }
          // Niemals während oder kurz nach dem Hochscrollen aus Katalog/Detail-Body oder Hero/Detail-Übergang auslösen!
          if (getActivePullScrollTop() > 2) return;
          if ((now - lastNonTopScrollAt) < 550) return;
          if (isHeroTransitionSettling()) return;

          const targetEl = ev.target;
          if (targetEl && typeof targetEl.closest === "function" && targetEl.closest(".expandable-desc-box.is-expanded")) return;
          const overBarHandle = isTopBarPullHandle(targetEl);
          const atTopTrigger = canPageTopRandomPull();
          if (!overBarHandle && !atTopTrigger) return;

          ev.preventDefault();
          ev.stopPropagation();

          const step = Math.min(44, Math.max(10, Math.abs(dy) * 0.40));
          const WHEEL_DEADZONE = 75;
          if (wheelDeadAccum < WHEEL_DEADZONE) {
            wheelDeadAccum += step;
            if (wheelRandomDecayTimer) clearTimeout(wheelRandomDecayTimer);
            wheelRandomDecayTimer = setTimeout(() => {
              wheelDeadAccum = 0;
              wheelRandomUpAccum = 0;
              wheelHalfTicked = false;
            }, 340);
            return;
          }

          window.__tpRandomPullActive = true;
          const WHEEL_TRIGGER_THRESHOLD = 760;
          wheelRandomUpAccum += step;
          if (wheelRandomDecayTimer) clearTimeout(wheelRandomDecayTimer);

          const ratio = Math.min(1, wheelRandomUpAccum / WHEEL_TRIGGER_THRESHOLD);
          const stagePx = computeElasticStagePx(ratio * 150);
          const nearArmed = ratio >= 0.85;

          if (!wheelHalfTicked && ratio >= 0.5) {
            wheelHalfTicked = true;
            if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
          }

          const filterSummary = buildRandomPullFilterSummaryClient();
          const titleTxt = nearArmed
            ? "Fast bereit — noch etwas hochscrollen!"
            : "Zufalls-Titel (aktive Filter)";
          const subTxt = "Weiter hochscrollen · " + filterSummary;

          applyElasticRandomOffsetClient(stagePx, nearArmed, overBarHandle);
          syncRandomPullStageVisualClient({
            heightPx: stagePx,
            ratio: ratio,
            armed: nearArmed,
            title: titleTxt,
            sub: subTxt
          });

          if (wheelRandomUpAccum >= WHEEL_TRIGGER_THRESHOLD) {
            wheelDeadAccum = 0;
            wheelRandomUpAccum = 0;
            wheelHalfTicked = false;
            launchRandomWithStageFeedback();
            return;
          }

          wheelRandomDecayTimer = setTimeout(() => {
            wheelDeadAccum = 0;
            wheelRandomUpAccum = 0;
            wheelHalfTicked = false;
            closeRandomPullStageVisualClient();
          }, 480);
        }, { passive: false, capture: true });
      }

      // Web-Fallback für Schütteln (nur aktiv, wenn nicht über native Android-Bridge verbunden)
      if (typeof window !== "undefined" && !window.__tpWebShakeBound && typeof window.DeviceMotionEvent !== "undefined") {
        window.__tpWebShakeBound = true;
        let webLastPeakAt = 0;
        let webPeakCount = 0;
        window.addEventListener("devicemotion", (ev) => {
          if (window.TelePortNative && typeof window.TelePortNative.triggerHaptic === "function") return;
          if (!isShakeRandomEnabledClient()) return;
          if (typeof isTeleportTvDeviceClient === "function" && isTeleportTvDeviceClient()) return;
          const acc = ev.accelerationIncludingGravity || ev.acceleration;
          if (!acc) return;
          const x = Number(acc.x || 0);
          const y = Number(acc.y || 0);
          const z = Number(acc.z || 0);
          const g = Math.sqrt(x * x + y * y + z * z) / 9.81;
          if (g < 2.45) return;
          const now = Date.now();
          if (now - webLastPeakAt > 550) webPeakCount = 0;
          if (now - webLastPeakAt < 90) return;
          webLastPeakAt = now;
          webPeakCount++;
          if (webPeakCount >= 2) {
            webPeakCount = 0;
            triggerShakeRandomClient();
          }
        }, { passive: true });
      }

      function onSearchInputKeyDownClient(event, inpEl) {
        if (!event || event.isComposing || event.keyCode === 229) return;
        const box = document.getElementById("searchAutocompleteBox");
        const isAcOpen = Boolean(box && box.classList.contains("open"));
        const isDownKey = event.key === "ArrowDown" || event.key === "Down" || event.keyCode === 40 || event.keyCode === 20;
        const isUpKey = event.key === "ArrowUp" || event.key === "Up" || event.keyCode === 38 || event.keyCode === 19;
        if (!isUpKey) {
          resetSearchArrowUpArmClient();
        }
        if (isDownKey && isAcOpen) {
          const items = Array.from(box.querySelectorAll(".ac-item"));
          if (items.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            const nextIdx = activeAutocompleteIndex + 1 >= items.length ? 0 : activeAutocompleteIndex + 1;
            setAutocompleteHighlightIndexClient(nextIdx);
            return;
          }
        }
        if (isUpKey && isAcOpen) {
          const items = Array.from(box.querySelectorAll(".ac-item"));
          if (items.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            const prevIdx = activeAutocompleteIndex <= 0 ? (activeAutocompleteIndex === 0 ? -1 : items.length - 1) : activeAutocompleteIndex - 1;
            setAutocompleteHighlightIndexClient(prevIdx);
            return;
          }
        }
        if (isUpKey && !isAcOpen) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !event._tpArrowUpHandled) {
            event._tpArrowUpHandled = true;
            handleSearchArrowUpRandomClient(inpEl);
          }
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancelPendingLiveSearchClient();
          if (isAcOpen) {
            closeAutocomplete();
            return;
          }
          const genreOverlayEl = document.getElementById("searchGenreDropdownOverlay");
          if (genreOverlayEl && genreOverlayEl.classList.contains("open")) {
            closeSearchGenreDropdownOverlay(false);
            return;
          }
          if (!state.isSearchMode && inpEl && inpEl.value.trim()) {
            if (typeof clearSearchInput === "function") {
              clearSearchInput();
            } else {
              inpEl.value = "";
              updateSearchClearBtnVisibility();
            }
          }
          if (typeof collapseMobileSearchBarClient === "function") {
            collapseMobileSearchBarClient(null);
          }
          if (inpEl && typeof inpEl.blur === "function") {
            inpEl.blur();
          }
          return;
        }
        const isConfirmEnterKey = event.key === "Enter" || event.key === "Select" || event.keyCode === 23;
        if (isConfirmEnterKey) {
          event.preventDefault();
          event.stopPropagation();
          if (isAcOpen) {
            const items = Array.from(box.querySelectorAll(".ac-item"));
            const highlighted = (activeAutocompleteIndex >= 0 && items[activeAutocompleteIndex])
              ? items[activeAutocompleteIndex]
              : box.querySelector(".ac-item.ac-kb-active, .ac-item.spatial-focus");
            if (highlighted) {
              highlighted.click();
              return;
            }
          }
          cancelPendingLiveSearchClient();
          closeSearchGenreDropdownOverlay();
          closeAutocomplete();
          if (inpEl && typeof inpEl.blur === "function") inpEl.blur();
          runSearch(false, inpEl ? inpEl.value : "", undefined, true);
        }
      }

      document.addEventListener("pointerdown", (ev) => {
        const box = document.getElementById("searchAutocompleteBox");
        if (!box || !box.classList.contains("open")) return;
        const t = ev.target;
        if (t && typeof t.closest === "function") {
          if (t.closest("#searchAutocompleteBox") || t.closest(".search-bar")) return;
        }
        closeAutocomplete();
      }, { passive: true });

      function onSearchScopeChange(newScope) {
        const selEl = document.getElementById("searchScopeSelect");
        const resolvedScope = newScope || (selEl && selEl.value) || "all";
        state.searchScope = resolvedScope;
        const inp = document.getElementById("searchInput");
        if (inp && inp.value.trim()) {
          runSearch(false, inp.value.trim(), state.searchScope);
        } else if (state.isSearchMode && state.searchQuery) {
          runSearch(false, state.searchQuery, state.searchScope);
        }
      }

      function toggleSearchDetectedEntities() {
        state.searchEntitiesExpanded = !state.searchEntitiesExpanded;
        const box = document.getElementById("searchDetectedEntitiesBody");
        const iconEl = document.getElementById("searchDetectedEntitiesToggleIcon") || document.getElementById("searchDetectedEntitiesChevron");
        const toggleBtn = document.getElementById("searchDetectedEntitiesToggleBtn");
        if (box) {
          box.style.display = state.searchEntitiesExpanded ? "flex" : "none";
        }
        if (toggleBtn) {
          toggleBtn.setAttribute("aria-expanded", state.searchEntitiesExpanded ? "true" : "false");
        }
        if (iconEl) {
          iconEl.textContent = state.searchEntitiesExpanded ? "Ausblenden" : "Anzeigen";
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      let liveSearchReqSeq = 0;

      function mergeLiveSearchResponseWithTelePortV1Client(q, res) {
        if (!res || typeof res !== "object") return res;
        const enrichFn = typeof window.enrichUiItemWithTelePortV1BadgeClient === "function"
          ? window.enrichUiItemWithTelePortV1BadgeClient
          : null;
        const baseItems = (Array.isArray(res.items) ? res.items : []).map(it => {
          if (!it || typeof it !== "object") return it;
          const tc = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
          return enrichFn ? enrichFn(it, tc) : it;
        });
        const localLiveChunkSize = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0) ? TP_CATALOG_RENDER_CHUNK_SIZE : 40;
        const v1Hits = typeof window.getMatchingTelePortV1SearchItemsClient === "function"
          ? window.getMatchingTelePortV1SearchItemsClient(q, state.searchScope || "all", state.sort || "default", Boolean(state.bypassFilters), 1, localLiveChunkSize)
          : [];
        if (!Array.isArray(v1Hits) || v1Hits.length === 0) {
          return {
            ...res,
            items: baseItems,
            totalResults: Math.max(baseItems.length, Number(res.totalResults) || baseItems.length)
          };
        }
        const seenKeys = new Set();
        for (const it of baseItems) {
          if (!it || !it.id) continue;
          const tc = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
          seenKeys.add(tc + "_" + Number(it.id));
        }
        const v1Only = [];
        for (const vIt of v1Hits) {
          if (!vIt || !vIt.id) continue;
          const tc = (vIt.typeCode === "s" || vIt.media_type === "tv" || vIt.media_type === "s") ? "s" : "m";
          const k = tc + "_" + Number(vIt.id);
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            v1Only.push(vIt);
          }
        }
        const merged = v1Only.length > 0 ? [...v1Only, ...baseItems] : baseItems;
        return {
          ...res,
          items: merged,
          totalResults: Math.max(merged.length, Number(res.totalResults) || merged.length)
        };
      }
      window.mergeLiveSearchResponseWithTelePortV1Client = mergeLiveSearchResponseWithTelePortV1Client;

      function applyLiveSearchResultClient(q, res) {
        if (!res || !res.ok) return;
        const mergedRes = res._alreadyStrictLocalV1 ? res : mergeLiveSearchResponseWithTelePortV1Client(q, res);
        const liveTypoSugg = typeof resolveSearchTypoSuggestionClient === "function"
          ? resolveSearchTypoSuggestionClient(q, mergedRes)
          : null;
        state._searchTypoSuggestion = liveTypoSugg ? liveTypoSugg.suggestedQuery : "";
        if ((Array.isArray(mergedRes.items) && mergedRes.items.length > 0) || Boolean(liveTypoSugg)) {
          renderAutocompleteSuggestions(q, mergedRes);
        } else {
          closeAutocomplete();
        }
        // Auf Android TV / Fire TV (Low-End GPU/CPU) während des Tippens kein schweres Voll-Grid-Rerender im Hintergrund ausführen!
        const isTvLiveMode = Boolean(
          (document.body && document.body.dataset && document.body.dataset.device === "tv") ||
          (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
        );
        if (isTvLiveMode) {
          return;
        }
        state.searchMatchedCollections = mergedRes.collections || [];
        state.searchMatchedUniverses = mergedRes.universes || [];
        state.searchMatchedPersons = mergedRes.persons || [];
        state.searchMatchedStudios = mergedRes.studios || [];
        state.searchEntitiesExpanded = false;
        // Live-Ergebnisse direkt aktualisieren & alte Ansichts-IDs (Collection/Universe/Person/Studio) sauber zurücksetzen!
        const wasNonDiscoverView = state.currentView !== "discover" || Boolean(state.currentCollectionId || state.currentUniverseId || state.currentPersonId || state.currentCompanyId);
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentCollectionName = "";
        state.currentUniverseId = null;
        state.currentUniverseName = "";
        state.currentUniverseIcon = "";
        state.currentPersonId = null;
        state.currentPersonName = "";
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        if (wasNonDiscoverView || !state.isSearchMode) {
          state.sort = "default";
        }
        if (typeof catalogViewReqSeq === "number") ++catalogViewReqSeq;
        if (typeof abortStaleCatalogViewRequestClient === "function") abortStaleCatalogViewRequestClient(true);
        state.isSearchMode = true;
        window._tpSwrLocalBootRendered = false;
        state.searchQuery = q;
        state.startPage = 1;
        state.page = 1;
        state.totalPages = Math.max(1, Number(mergedRes.totalPages) || 1);
        state.hasMorePages = Boolean(mergedRes.hasMore ?? (state.page < state.totalPages));
        state.filtersCollapsedInSearch = false;
        state.items = mergedRes.items || [];
        state.totalResults = Math.max(state.items.length, Number(mergedRes.totalResults) || state.items.length);
        updateSearchInstantHitCountClient(state.totalResults, true);
        updateMediaModeIndicatorDom();
        renderDiscover("🔍 Live-Suche: " + q);
        if (typeof window.notifyTvSyncViewChangedClient === "function") {
          window.notifyTvSyncViewChangedClient("search", { debounced: true });
        }
      }

      function onSearchInputLive(rawVal) {
        updateSearchClearBtnVisibility();
        const mySearchGen = bumpLocalSearchGenClient();
        const q = normalizeSearchQueryTextClient(rawVal);
        state.searchFocused = true;
        if (liveSearchDebounceTimer) clearTimeout(liveSearchDebounceTimer);
        if (liveSearchAbortCtrl) {
          try { liveSearchAbortCtrl.abort(); } catch (_e) {}
          liveSearchAbortCtrl = null;
        }
        if (!q || q.length < 2) {
          lastLiveAutocompleteAppliedKey = "";
          if (!q) {
            const wasSearchFocused = Boolean(document.activeElement && document.activeElement.id === "searchInput");
            lastAutocompleteResponseCache = null;
            lastAutocompleteQueryCache = "";
            updateSearchInstantHitCountClient(0, false);
            closeAutocomplete();
            if (state.isSearchMode && typeof goHome === "function") {
              goHome({ keepSearchFocus: wasSearchFocused });
            }
            return;
          }
          updateSearchInstantHitCountClient(0, false);
          closeAutocomplete();
          return;
        }
        const acBoxOpenNow = Boolean(document.getElementById("searchAutocompleteBox")?.classList.contains("open"));
        const isTvSearchLive = Boolean(
          (document.body && document.body.dataset && document.body.dataset.device === "tv") ||
          (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
        );
        // Simultan-Live-Suche: wenn Streaming-Anbieter (z. B. Netflix/Meine Abos) oder Studios aktiv sind UND ein lokaler TMDB-Key bereitliegt,
        // suche simultan über TMDB + DE-Anbieter-Check + lokale Stream-Filter (VIP/Qualität/DE) inkl. Fallback!
        const sLive = (!state.bypassFilters && state.settings && state.settings.filtersActive !== false) ? state.settings : null;
        const hasProviderOrStudioLive = Boolean(
          sLive && (
            (Array.isArray(sLive.includedPlatforms) && sLive.includedPlatforms.length > 0) ||
            (Array.isArray(sLive.excludedPlatforms) && sLive.excludedPlatforms.length > 0) ||
            (Array.isArray(sLive.includedStudios) && sLive.includedStudios.length > 0) ||
            (Array.isArray(sLive.excludedStudios) && sLive.excludedStudios.length > 0)
          )
        );
        const hasLocalTmdbForLive = Boolean(
          typeof hasLocalTmdbApiKeyClient === "function" &&
          hasLocalTmdbApiKeyClient() &&
          typeof fetchLocalTmdbSearchFallbackClient === "function"
        );
        const activeQualityLive = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(state.settings)
          : ((state.settings && state.settings.quickFilter4k) ? "4k" : "");
        const qfSig = [
          state.settings && state.settings.onlyVipStreams ? "v1" : "v0",
          state.settings && state.settings.ownedVipUnion ? "u1" : "u0",
          activeQualityLive || "q0",
          state.settings && state.settings.quickFilterDe ? "de1" : "de0",
          hasProviderOrStudioLive ? ("p:" + ((sLive.includedPlatforms || []).join(",")) + "|s:" + ((sLive.includedStudios || []).join(","))) : "p0"
        ].join("_");

        if (hasProviderOrStudioLive && hasLocalTmdbForLive) {
          const liveProvKey = "tmdbprov::" + String(state.searchScope || "all") + "::" + String(state.genreId || "all") + "::" + qfSig + "::" + q.toLowerCase();
          if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === liveProvKey) return;
          const myProvSeq = ++liveSearchReqSeq;
          liveSearchDebounceTimer = setTimeout(async () => {
            if (mySearchGen !== _tpLocalSearchGen || myProvSeq !== liveSearchReqSeq) return;
            const curInp = document.getElementById("searchInput");
            const curVal = curInp ? normalizeSearchQueryTextClient(curInp.value) : "";
            if (curVal !== q) return;
            try {
              const provRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1, {
                applyUserFilters: true,
                bypassFilters: Boolean(state.bypassFilters),
                sort: state.sort || "default"
              });
              if (mySearchGen !== _tpLocalSearchGen || myProvSeq !== liveSearchReqSeq) return;
              if (provRes && provRes.ok !== false) {
                state._v1OnlySearchMode = false;
                state._searchFallbackBannerText = provRes._providerFallbackUsed
                  ? ('0 Treffer bei ' + String(provRes._providerFallbackLabel || 'deinen Abos') + ' für „' + q + '“ – zeige passende Treffer aus allen Anbietern (Fallback).')
                  : '';
                lastLiveAutocompleteAppliedKey = liveProvKey;
                updateSearchInstantHitCountClient(provRes.totalResults || (provRes.items ? provRes.items.length : 0), true);
                applyLiveSearchResultClient(q, { ...provRes, _alreadyStrictLocalV1: true });
                return;
              }
            } catch (_liveProvErr) {}
            // Fallback auf lokalen Katalog, falls TMDB nicht erreichbar
            const fallbackPage = typeof window.getPaginatedTelePortV1SearchPageClient === "function"
              ? window.getPaginatedTelePortV1SearchPageClient(q, state.searchScope || "all", state.sort || "default", Boolean(state.bypassFilters), 1, 40)
              : { items: [], totalResults: 0, totalPages: 1, hasMore: false };
            if (mySearchGen !== _tpLocalSearchGen || myProvSeq !== liveSearchReqSeq) return;
            state._v1OnlySearchMode = true;
            state._searchFallbackBannerText = 'Anbieter-Prüfung nicht erreichbar – zeige lokale Katalog-Treffer als Fallback.';
            updateSearchInstantHitCountClient(fallbackPage.totalResults, true);
            applyLiveSearchResultClient(q, {
              ok: true,
              items: Array.isArray(fallbackPage.items) ? fallbackPage.items : [],
              collections: [], universes: [], persons: [], studios: [],
              totalPages: Math.max(1, Number(fallbackPage.totalPages) || 1),
              totalResults: Number(fallbackPage.totalResults) || 0,
              hasMore: Boolean(fallbackPage.hasMore),
              _alreadyStrictLocalV1: true
            });
          }, isTvSearchLive ? 520 : 320);
          return;
        }

        // ZERO-LEAK-DATENSCHUTZ: Ohne Anbieter/Studio-Filter wird bei entschlüsseltem lokalem E2E-Katalog sofort lokal gesucht (+ TMDB-Fallback bei 0 Treffern)
        const hasStrictLocalCatalogLive = Boolean(
          typeof isStrictLocalCatalogSearchActiveClient === "function"
            ? isStrictLocalCatalogSearchActiveClient()
            : (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0)
        );
        if (hasStrictLocalCatalogLive) {
          const localDebounceMs = (typeof TP_LOCAL_SEARCH_DEBOUNCE_MS === "number" && TP_LOCAL_SEARCH_DEBOUNCE_MS > 0)
            ? TP_LOCAL_SEARCH_DEBOUNCE_MS
            : 180;
          const localChunkSize = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0)
            ? TP_CATALOG_RENDER_CHUNK_SIZE
            : 40;
          const strictLocalKey = "strictv1::" + String(state.searchScope || "all") + "::" + String(state.genreId || "all") + "::" + qfSig + "::" + q.toLowerCase();
          if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === strictLocalKey) {
            return;
          }
          const myStrictLocalSeq = ++liveSearchReqSeq;
          liveSearchDebounceTimer = setTimeout(async () => {
            if (mySearchGen !== _tpLocalSearchGen || myStrictLocalSeq !== liveSearchReqSeq) return;
            const curInp = document.getElementById("searchInput");
            const curVal = curInp ? normalizeSearchQueryTextClient(curInp.value) : "";
            if (curVal !== q) return;
            const localPageRes = typeof window.getPaginatedTelePortV1SearchPageClient === "function"
              ? window.getPaginatedTelePortV1SearchPageClient(q, state.searchScope || "all", state.sort || "default", Boolean(state.bypassFilters), 1, localChunkSize)
              : { items: [], totalResults: 0, totalPages: 1, hasMore: false };
            if (mySearchGen !== _tpLocalSearchGen || myStrictLocalSeq !== liveSearchReqSeq) return;
            const isOnlyVipLiveZero = Boolean(state.settings && state.settings.onlyVipStreams);
            const hasExplicitQualOrDeLive = Boolean(activeQualityLive || (state.settings && state.settings.quickFilterDe));
            if (localPageRes.totalResults === 0 && !hasExplicitQualOrDeLive && hasLocalTmdbForLive) {
              try {
                const fbRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1, {
                  applyUserFilters: true,
                  bypassFilters: Boolean(state.bypassFilters),
                  ignoreOnlyVip: isOnlyVipLiveZero,
                  sort: state.sort || "default"
                });
                if (mySearchGen !== _tpLocalSearchGen || myStrictLocalSeq !== liveSearchReqSeq) return;
                if (fbRes && fbRes.ok !== false && Array.isArray(fbRes.items) && fbRes.items.length > 0) {
                  state._v1OnlySearchMode = false;
                  const canShowVipLiveFallback = Boolean(
                    (typeof canDisplayVipGreenDotClient === "function" && canDisplayVipGreenDotClient()) ||
                    (typeof isCurrentUserVip === "function" && isCurrentUserVip())
                  );
                  state._searchFallbackBannerText = (isOnlyVipLiveZero && canShowVipLiveFallback)
                    ? ('0 Treffer in deinem VIP-Katalog für „' + q + '“ – zeige passende Treffer aus allen Anbietern (Fallback).')
                    : '';
                  lastLiveAutocompleteAppliedKey = strictLocalKey;
                  updateSearchInstantHitCountClient(fbRes.totalResults || fbRes.items.length, true);
                  applyLiveSearchResultClient(q, { ...fbRes, _alreadyStrictLocalV1: true });
                  return;
                }
              } catch (_liveFbErr) {}
            }
            state._v1OnlySearchMode = true;
            state._searchFallbackBannerText = "";
            lastLiveAutocompleteAppliedKey = strictLocalKey;
            const strictLocalRes = {
              ok: true,
              items: Array.isArray(localPageRes.items) ? localPageRes.items : [],
              collections: [],
              universes: [],
              persons: [],
              studios: [],
              totalPages: Math.max(1, Number(localPageRes.totalPages) || 1),
              totalResults: Number(localPageRes.totalResults) || 0,
              hasMore: Boolean(localPageRes.hasMore),
              _alreadyStrictLocalV1: true
            };
            updateSearchInstantHitCountClient(strictLocalRes.totalResults, true);
            applyLiveSearchResultClient(q, strictLocalRes);
          }, localDebounceMs);
          return;
        }
        // Cloudflare-Free-Worker & TMDB-Rate-Limit schonen: längerer Debounce bei 2-Zeichen-Präfixen und TV-On-Screen-Tastaturen
        const debounceMs = q.length < 3
          ? (isTvSearchLive ? 850 : 650)
          : (isTvSearchLive ? 680 : 480);
        const isOfflineLiveInput = Boolean(
          state._v1OnlyDiscoverMode ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient())
        );
        const hasLocalTmdbLiveInput = Boolean(
          typeof hasLocalTmdbApiKeyClient === "function" &&
          hasLocalTmdbApiKeyClient() &&
          typeof fetchLocalTmdbSearchFallbackClient === "function"
        );
        // 0-Worker-Offline-Modus: sofort lokal im V1-Katalog suchen + optional direkt über lokalen TMDB-Key anreichern (0 Worker-Requests!)
        if (isOfflineLiveInput) {
          if (!hasLocalTmdbLiveInput) {
            const v1OnlyKey = "v1::" + q.toLowerCase();
            if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === v1OnlyKey) {
              return;
            }
            const localOnlyRes = mergeLiveSearchResponseWithTelePortV1Client(q, {
              ok: true,
              items: [],
              collections: [],
              universes: [],
              persons: [],
              studios: [],
              totalPages: 1,
              hasMore: false
            });
            if (localOnlyRes && Array.isArray(localOnlyRes.items) && localOnlyRes.items.length > 0) {
              lastLiveAutocompleteAppliedKey = v1OnlyKey;
              applyLiveSearchResultClient(q, localOnlyRes);
            } else {
              closeAutocomplete();
            }
            return;
          }
          const localCacheKey = "local::" + String(state.searchScope || "all") + "::" + q.toLowerCase();
          if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === localCacheKey) {
            return;
          }
          const cachedLocalAc = liveAutocompleteCache.get(localCacheKey);
          if (cachedLocalAc && cachedLocalAc.data && (Date.now() - cachedLocalAc.ts) < LIVE_AUTOCOMPLETE_TTL_MS) {
            liveAutocompleteCache.delete(localCacheKey);
            liveAutocompleteCache.set(localCacheKey, cachedLocalAc);
            lastAutocompleteResponseCache = cachedLocalAc.data;
            lastAutocompleteQueryCache = localCacheKey;
            lastLiveAutocompleteAppliedKey = localCacheKey;
            applyLiveSearchResultClient(q, cachedLocalAc.data);
            return;
          }
          const immediateV1Res = mergeLiveSearchResponseWithTelePortV1Client(q, {
            ok: true,
            items: [],
            collections: [],
            universes: [],
            persons: [],
            studios: [],
            totalPages: 1,
            hasMore: false
          });
          if (immediateV1Res && Array.isArray(immediateV1Res.items) && immediateV1Res.items.length > 0) {
            renderAutocompleteSuggestions(q, immediateV1Res);
          }
          const myOfflineSeq = ++liveSearchReqSeq;
          liveSearchDebounceTimer = setTimeout(async () => {
            const isOfflineQueryStillCurrent = () => {
              if (myOfflineSeq !== liveSearchReqSeq) return false;
              const curInp = document.getElementById("searchInput");
              const curVal = curInp ? normalizeSearchQueryTextClient(curInp.value) : "";
              if (curVal !== q) return false;
              const activeEl = document.activeElement;
              return Boolean(
                curInp && (
                  activeEl === curInp ||
                  (activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox"))
                )
              );
            };
            try {
              const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1, {
                applyUserFilters: true,
                bypassFilters: Boolean(state.bypassFilters),
                sort: state.sort || "default"
              });
              if (!isOfflineQueryStillCurrent()) return;
              if (localRes && localRes.ok !== false) {
                state._searchFallbackBannerText = localRes._providerFallbackUsed
                  ? ('0 Treffer bei ' + String(localRes._providerFallbackLabel || 'deinen Abos') + ' für „' + q + '“ – zeige passende Treffer aus allen Anbietern (Fallback).')
                  : '';
                if (liveAutocompleteCache.has(localCacheKey)) {
                  liveAutocompleteCache.delete(localCacheKey);
                } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
                  const oldestKey = liveAutocompleteCache.keys().next().value;
                  if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
                }
                liveAutocompleteCache.set(localCacheKey, { ts: Date.now(), data: localRes });
                lastAutocompleteResponseCache = localRes;
                lastAutocompleteQueryCache = localCacheKey;
                lastLiveAutocompleteAppliedKey = localCacheKey;
                applyLiveSearchResultClient(q, localRes);
                return;
              }
            } catch (_offlineAcErr) {}
            if (isOfflineQueryStillCurrent() && immediateV1Res && Array.isArray(immediateV1Res.items) && immediateV1Res.items.length > 0) {
              lastLiveAutocompleteAppliedKey = localCacheKey;
              applyLiveSearchResultClient(q, immediateV1Res);
            }
          }, debounceMs);
          return;
        }
        const liveUrl = buildLiveSearchUrlClient(q);
        const cacheKey = buildLiveSearchCacheKeyClient(liveUrl);
        // Trailing-Spaces / identische normalisierte Query nicht doppelt rendern, solange Autocomplete bereits offen ist
        if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === cacheKey) {
          return;
        }
        const cachedAc = liveAutocompleteCache.get(cacheKey);
        if (cachedAc && cachedAc.data && (Date.now() - cachedAc.ts) < LIVE_AUTOCOMPLETE_TTL_MS) {
          liveAutocompleteCache.delete(cacheKey);
          liveAutocompleteCache.set(cacheKey, cachedAc);
          lastAutocompleteResponseCache = cachedAc.data;
          lastAutocompleteQueryCache = cacheKey;
          lastLiveAutocompleteAppliedKey = cacheKey;
          applyLiveSearchResultClient(q, cachedAc.data);
          return;
        }
        // 0ms-Schnellpfad: Wenn der globale Browser-API-Cache die Suchanfrage bereits frisch im RAM hat, ohne Debounce & ohne Worker-Request anzeigen
        if (typeof hasFreshBrowserApiCacheClient === "function" && hasFreshBrowserApiCacheClient(liveUrl)) {
          const fastSeq = ++liveSearchReqSeq;
          apiFetchJson(liveUrl).then((res) => {
            if (fastSeq !== liveSearchReqSeq || !res || !res.ok) return;
            const curInp = document.getElementById("searchInput");
            if (!curInp || normalizeSearchQueryTextClient(curInp.value) !== q) return;
            const activeEl = document.activeElement;
            if (activeEl !== curInp && !(activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox"))) return;
            if (liveAutocompleteCache.has(cacheKey)) {
              liveAutocompleteCache.delete(cacheKey);
            } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
              const oldestKey = liveAutocompleteCache.keys().next().value;
              if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
            }
            liveAutocompleteCache.set(cacheKey, { ts: Date.now(), data: res });
            lastAutocompleteResponseCache = res;
            lastAutocompleteQueryCache = cacheKey;
            lastLiveAutocompleteAppliedKey = cacheKey;
            applyLiveSearchResultClient(q, res);
          }).catch(() => {});
          return;
        }
        const mySeq = ++liveSearchReqSeq;
        liveSearchDebounceTimer = setTimeout(async () => {
          const ctrl = typeof AbortController === "function" ? new AbortController() : null;
          liveSearchAbortCtrl = ctrl;
          const isLiveQueryStillCurrent = () => {
            if (mySeq !== liveSearchReqSeq || (ctrl && ctrl.signal.aborted)) return false;
            const curInp = document.getElementById("searchInput");
            const curVal = curInp ? normalizeSearchQueryTextClient(curInp.value) : "";
            if (curVal !== q) return false;
            const activeEl = document.activeElement;
            const isSearchActive = Boolean(
              curInp && (
                activeEl === curInp ||
                (activeEl && activeEl.closest && activeEl.closest("#searchAutocompleteBox"))
              )
            );
            return isSearchActive;
          };
          const tryLocalTmdbOrV1LiveFallback = async () => {
            if (!isLiveQueryStillCurrent()) return;
            if (hasLocalTmdbLiveInput) {
              try {
                const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1, {
                  applyUserFilters: true,
                  bypassFilters: Boolean(state.bypassFilters),
                  sort: state.sort || "default"
                });
                if (!isLiveQueryStillCurrent()) return;
                if (localRes && localRes.ok !== false) {
                  state._searchFallbackBannerText = localRes._providerFallbackUsed
                    ? ('0 Treffer bei ' + String(localRes._providerFallbackLabel || 'deinen Abos') + ' für „' + q + '“ – zeige passende Treffer aus allen Anbietern (Fallback).')
                    : '';
                  if (liveAutocompleteCache.has(cacheKey)) {
                    liveAutocompleteCache.delete(cacheKey);
                  } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
                    const oldestKey = liveAutocompleteCache.keys().next().value;
                    if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
                  }
                  liveAutocompleteCache.set(cacheKey, { ts: Date.now(), data: localRes });
                  lastAutocompleteResponseCache = localRes;
                  lastAutocompleteQueryCache = cacheKey;
                  lastLiveAutocompleteAppliedKey = cacheKey;
                  applyLiveSearchResultClient(q, localRes);
                  return;
                }
              } catch (_localFallbackAcErr) {}
            }
            if (!isLiveQueryStillCurrent()) return;
            const fallbackRes = mergeLiveSearchResponseWithTelePortV1Client(q, {
              ok: true,
              items: [],
              collections: [],
              universes: [],
              persons: [],
              studios: [],
              totalPages: 1,
              hasMore: false
            });
            if (fallbackRes && Array.isArray(fallbackRes.items) && fallbackRes.items.length > 0) {
              lastLiveAutocompleteAppliedKey = cacheKey;
              applyLiveSearchResultClient(q, fallbackRes);
            }
          };
          try {
            const res = await apiFetchJson(liveUrl, ctrl ? { signal: ctrl.signal } : {});
            if (!isLiveQueryStillCurrent()) return;
            if (!res || !res.ok) {
              await tryLocalTmdbOrV1LiveFallback();
              return;
            }
            if (liveAutocompleteCache.has(cacheKey)) {
              liveAutocompleteCache.delete(cacheKey);
            } else if (liveAutocompleteCache.size >= LIVE_AUTOCOMPLETE_CACHE_MAX) {
              const oldestKey = liveAutocompleteCache.keys().next().value;
              if (oldestKey !== undefined) liveAutocompleteCache.delete(oldestKey);
            }
            liveAutocompleteCache.set(cacheKey, { ts: Date.now(), data: res });
            lastAutocompleteResponseCache = res;
            lastAutocompleteQueryCache = cacheKey;
            lastLiveAutocompleteAppliedKey = cacheKey;
            applyLiveSearchResultClient(q, res);
          } catch (e) {
            if (e && e.name === "AbortError") return;
            await tryLocalTmdbOrV1LiveFallback();
          }
          finally {
            if (liveSearchAbortCtrl === ctrl) liveSearchAbortCtrl = null;
          }
        }, debounceMs);
      }

      function finishAutocompleteSelectionClient() {
        cancelPendingLiveSearchClient();
        clearSearchBarFocusStateClient(true, true);
      }

      function onAutocompleteBoxFocusOutClient(ev) {
        const box = document.getElementById("searchAutocompleteBox");
        if (!box || !box.classList.contains("open")) return;
        const nextTarget = ev && ev.relatedTarget ? ev.relatedTarget : null;
        const inp = document.getElementById("searchInput");
        if (nextTarget && (nextTarget === inp || box.contains(nextTarget))) return;
        setTimeout(() => {
          const curBox = document.getElementById("searchAutocompleteBox");
          if (!curBox || !curBox.classList.contains("open")) return;
          const activeEl = document.activeElement;
          if (activeEl === inp || (activeEl && curBox.contains(activeEl))) return;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && curBox.contains(currentSpatialEl)) return;
          closeAutocomplete();
        }, 120);
      }

      function onAutocompleteItemKeyDownClient(ev, el) {
        if (!ev) return;
        if (ev.key === "Enter" || ev.key === "Select" || ev.key === " " || ev.keyCode === 23) {
          ev.preventDefault();
          ev.stopPropagation();
          if (el && typeof el.click === "function") el.click();
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeAutocomplete();
          const inp = document.getElementById("searchInput");
          if (inp && typeof inp.focus === "function") {
            try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
          }
        }
      }

      function selectFullSearchFromAutocompleteClient(qStr) {
        const cleanQ = String(qStr || document.getElementById("searchInput")?.value || "").trim();
        finishAutocompleteSelectionClient();
        if (cleanQ) {
          runSearch(false, cleanQ, undefined, true);
        }
      }

      function onAutocompleteThumbErrorClient(imgEl, mediaTc) {
        if (!imgEl || !imgEl.parentNode) return;
        const fallback = document.createElement("span");
        fallback.className = "ac-item-icon-box";
        fallback.appendChild(tpUiIcoNodeClient(mediaTc === "s" ? "tv" : "film", "ui-ico-sm"));
        imgEl.parentNode.replaceChild(fallback, imgEl);
      }

      let _tpTypoCandCacheCount = -1;
      let _tpTypoCandCacheTitles = [];

      function getSearchTypoCandidateTitlesClient() {
        const localCount = typeof getLocalTeleportCatalogCountClient === "function"
          ? getLocalTeleportCatalogCountClient()
          : 0;
        if (_tpTypoCandCacheCount === localCount && _tpTypoCandCacheTitles.length > 0) {
          return _tpTypoCandCacheTitles;
        }
        const out = [];
        const seen = new Set();
        const pushTitle = (t) => {
          const s = String(t || "").trim();
          if (s.length < 3 || s.length > 84) return;
          const k = s.toLowerCase();
          if (seen.has(k)) return;
          seen.add(k);
          out.push(s);
        };
        try {
          const cat = window.TelePortCatalog;
          if (cat && typeof cat.getAllCachedItems === "function") {
            const all = cat.getAllCachedItems();
            if (Array.isArray(all)) {
              for (let i = 0; i < all.length && out.length < 3800; i++) {
                const it = all[i];
                if (!it) continue;
                pushTitle(it.title || (it.meta && it.meta.title));
                if (it.original_title || (it.meta && it.meta.original_title)) {
                  pushTitle(it.original_title || (it.meta && it.meta.original_title));
                }
              }
            }
          }
        } catch (_catErr) {}
        try {
          if (typeof FEATURED_COLLECTIONS_CLIENT !== "undefined" && Array.isArray(FEATURED_COLLECTIONS_CLIENT)) {
            for (const c of FEATURED_COLLECTIONS_CLIENT) pushTitle(c && c.name);
          }
          if (typeof CINEMATIC_UNIVERSES_CLIENT !== "undefined" && Array.isArray(CINEMATIC_UNIVERSES_CLIENT)) {
            for (const u of CINEMATIC_UNIVERSES_CLIENT) pushTitle(u && u.name);
          }
          if (typeof STUDIO_OPTIONS_CLIENT !== "undefined" && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
            for (const st of STUDIO_OPTIONS_CLIENT) pushTitle(st && st.label);
          }
        } catch (_metaErr) {}
        _tpTypoCandCacheCount = localCount;
        _tpTypoCandCacheTitles = out;
        return out;
      }

      const TP_TYPO_PROTECTED_VIN_NEXT = new Set([
        "diesel", "land", "lands", "landia", "saga", "cent", "cents", "ce", "ci", "cis",
        "tage", "yl", "yard", "eyard", "rouge", "blanc", "rose", "chaud", "de", "du",
        "et", "le", "la", "les", "des", "el", "o", "gasoline", "st", "saint"
      ]);
      const TP_TYPO_JOINED_MAP = {
        starwars: "star wars", startrek: "star trek", harrypotter: "harry potter",
        spiderman: "spider-man", ironman: "iron man", batman: "batman",
        fastandfurious: "fast and furious", fastfurious: "fast & furious",
        herrderringe: "herr der ringe", derherrderringe: "der herr der ringe",
        fluchderkaribik: "fluch der karibik", jurassicpark: "jurassic park",
        jurassicworld: "jurassic world", gameofthrones: "game of thrones",
        breakingbad: "breaking bad", strangerthings: "stranger things",
        lordoftherings: "lord of the rings", thewalkingdead: "the walking dead",
        walkingdead: "walking dead", missionimpossible: "mission: impossible",
        johnwick: "john wick", jamesbond: "james bond", transformers: "transformers",
        toystory: "toy story", topgun: "top gun", madmax: "mad max",
        darkknight: "dark knight", thedarkknight: "the dark knight",
        peakyblinders: "peaky blinders", bettercallsaul: "better call saul",
        blackmirror: "black mirror", squidgame: "squid game",
        hausdesgeldes: "haus des geldes", onePiece: "one piece", onepiece: "one piece",
        dragonball: "dragon ball", attackontitan: "attack on titan",
        demonslayer: "demon slayer", vinlandsaga: "vinland saga", vindiesel: "vin diesel"
      };
      const TP_TYPO_PROTECTED_DR_NEXT = new Set([
        "house", "strange", "who", "no", "jekyll", "zhivago", "dolittle", "dre",
        "pepper", "evil", "doom", "octavius", "strangelove", "caligari", "faustus",
        "seuss", "sleep", "death", "stone", "mabuse", "watson", "quinn", "lecter"
      ]);
      const TP_TYPO_PROTECTED_DI_NEXT = new Set([
        "caprio", "maria", "stefano", "natale", "lorenzo", "giorgio", "carlo",
        "luca", "matteo", "marco", "sica", "donato", "paolo", "roma", "milano"
      ]);
      const TP_TYPO_TOKEN_MAP = {
        harrz: "harry", harri: "harry", poter: "potter", pottter: "potter",
        karibk: "karibik", karbik: "karibik", fluc: "fluch", fluhc: "fluch",
        interstelar: "interstellar", interstellr: "interstellar", interstaller: "interstellar",
        openheimer: "oppenheimer", oppenhimer: "oppenheimer",
        incepion: "inception", incpetion: "inception",
        avngers: "avengers", avengres: "avengers", endgam: "endgame",
        matrx: "matrix", martix: "matrix",
        batmn: "batman", batmen: "batman", spideman: "spider-man", spidermn: "spider-man",
        deadpol: "deadpool", wolverin: "wolverine",
        gladiatr: "gladiator", terminatorr: "terminator",
        simpsns: "simpsons", simpons: "simpsons",
        strangr: "stranger", thigns: "things", breakng: "breaking",
        thronse: "thrones", trones: "thrones",
        ringee: "ringe", rine: "ringe", her: "herr", gefaehrten: "gefährten", gefahrten: "gefährten",
        voin: "von", vno: "von", vob: "von", zmu: "zum", zru: "zur",
        derf: "der", dert: "der", diee: "die", dei: "die", dsa: "das",
        undd: "und", udn: "und", mti: "mit", fuf: "für", fur: "für",
        tiel: "teil", stafel: "staffel", stafell: "staffel", fogle: "folge", triologie: "trilogie",
        schrek: "shrek", jurasik: "jurassic", scify: "sci-fi", sifi: "sci-fi",
        akzion: "action", anmie: "anime", komodie: "komödie", konig: "könig", lowen: "löwen", schone: "schöne",
        zuruck: "zurück", zurueck: "zurück", xmen: "x-men", antman: "ant-man", aquamann: "aquaman",
        dicapro: "dicaprio", decaprio: "dicaprio", tarentino: "tarantino", tarantno: "tarantino",
        schwarzeneger: "schwarzenegger", schwartzenegger: "schwarzenegger", stalone: "stallone",
        keano: "keanu", reves: "reeves", johanson: "johansson", spilberg: "spielberg", speilberg: "spielberg",
        scorcese: "scorsese", nolen: "nolan", villneuve: "villeneuve", eastwod: "eastwood", johny: "johnny", cruse: "cruise"
      };
      const TP_TYPO_KB_ADJ = {
        q: "wa", w: "qeas", e: "wrsd", r: "etdf", t: "rzfg", z: "tugh", y: "tughxs",
        u: "zihj", i: "uojk", o: "ipkl", p: "ol", a: "qwsy", s: "awedxy",
        d: "serfxc", f: "drtgcv", g: "ftzhvb", h: "gzujbn", j: "huiknm",
        k: "jiolm", l: "kop", x: "ysdc", c: "xdfv", v: "cfgb", b: "vghn", n: "bhjm", m: "njk"
      };

      function tpTypoNormFoldClient(str) {
        return String(str || "")
          .toLowerCase()
          .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
          .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      }

      function tpTypoEditDistClient(a, b) {
        const s1 = String(a || ""), s2 = String(b || "");
        const m = s1.length, n = s2.length;
        if (!m) return n;
        if (!n) return m;
        if (Math.abs(m - n) > 3) return 99;
        const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
        for (let i = 0; i <= m; i++) dp[i][0] = i;
        for (let j = 0; j <= n; j++) dp[0][j] = j;
        for (let i = 1; i <= m; i++) {
          for (let j = 1; j <= n; j++) {
            const c1 = s1[i - 1], c2 = s2[j - 1];
            let sub = c1 === c2 ? 0 : ((TP_TYPO_KB_ADJ[c1] && TP_TYPO_KB_ADJ[c1].includes(c2)) ? 0.65 : 1);
            let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + sub);
            if (i > 1 && j > 1 && c1 === s2[j - 2] && s1[i - 2] === c2) {
              best = Math.min(best, dp[i - 2][j - 2] + 0.65);
            }
            dp[i][j] = best;
          }
        }
        return dp[m][n];
      }

      function fallbackSuggestSearchTypoCorrectionClient(rawQ, opts) {
        const orig = String(rawQ || "").trim().replace(/\\s+/g, " ");
        if (orig.length < 3) return null;
        const lower = orig.toLowerCase();
        const o = opts || {};
        const matched = Array.isArray(o.matchedResultTitles) ? o.matchedResultTitles : [];
        const normOrig = tpTypoNormFoldClient(orig);
        if (matched.some((t) => {
          const nt = tpTypoNormFoldClient(t);
          return nt && (nt === normOrig || (normOrig.length >= 4 && nt.includes(normOrig)));
        })) {
          return null;
        }
        const rawTokens = orig.split(/\\s+/);
        let changed = false;
        let reason = "typo";

        // 1. Joined-word fix (single compact token like "starwars", "herrderringe")
        if (rawTokens.length === 1) {
          const compactKey = lower.replace(/[^a-z0-9äöüß]/g, "");
          if (TP_TYPO_JOINED_MAP[compactKey] && TP_TYPO_JOINED_MAP[compactKey] !== lower) {
            return { suggestedQuery: TP_TYPO_JOINED_MAP[compactKey], confidence: 0.94, reason: "joined_words" };
          }
        }

        // 2. Token-level fixes (incl. guarded German "vin" -> "von", "dr" -> "der", "di" -> "die")
        const fixedTokens = rawTokens.map((tok, idx) => {
          const clean = tok.toLowerCase().replace(/^[^a-z0-9äöüß]+|[^a-z0-9äöüß]+$/gi, "");
          if (!clean) return tok;
          if (/^(19|20)\\d{2}$/.test(clean) || /^s\\d{1,2}e\\d{1,2}$/i.test(clean)) return tok;

          const nextRaw = idx + 1 < rawTokens.length ? rawTokens[idx + 1].toLowerCase().replace(/[^a-zäöüß]/g, "") : "";
          const prevRaw = idx > 0 ? rawTokens[idx - 1].toLowerCase().replace(/[^a-zäöüß]/g, "") : "";

          if (clean === "vin") {
            if (rawTokens.length <= 1) return tok;
            if (nextRaw && TP_TYPO_PROTECTED_VIN_NEXT.has(nextRaw)) return tok;
            if (prevRaw === "da" || prevRaw === "le" || prevRaw === "du" || prevRaw === "un" || prevRaw === "au") return tok;
            if (idx === 0 && rawTokens.length === 2 && !/^(der|die|das|den|dem|ein|eine|einem|einen|allen|uns|ihm|ihr|mir|dir)$/i.test(nextRaw)) {
              return tok;
            }
            changed = true;
            reason = "keyboard_typo";
            return tok.replace(/vin/i, (m) => (m[0] === "V" ? "Von" : "von"));
          }

          if (clean === "dr" && !tok.includes(".") && rawTokens.length >= 3 && idx > 0 && idx < rawTokens.length - 1) {
            if (!TP_TYPO_PROTECTED_DR_NEXT.has(nextRaw)) {
              changed = true;
              reason = "keyboard_typo";
              return tok.replace(/dr/i, (m) => (m[0] === "D" ? "Der" : "der"));
            }
          }

          if (clean === "di" && rawTokens.length >= 3 && idx < rawTokens.length - 1) {
            if (!TP_TYPO_PROTECTED_DI_NEXT.has(nextRaw) && prevRaw !== "leonardo") {
              changed = true;
              reason = "keyboard_typo";
              return tok.replace(/di/i, (m) => (m[0] === "D" ? "Die" : "die"));
            }
          }

          if (TP_TYPO_TOKEN_MAP[clean]) {
            changed = true;
            reason = "keyboard_typo";
            const rep = TP_TYPO_TOKEN_MAP[clean];
            const pos = tok.toLowerCase().indexOf(clean);
            if (pos >= 0) {
              return tok.slice(0, pos) + rep + tok.slice(pos + clean.length);
            }
            return rep;
          }

          const dedup = clean.replace(/([a-zäöüß])\\1{2,}/g, "$1$1");
          if (dedup !== clean && dedup.length >= 3) {
            changed = true;
            reason = "repeat_chars";
            return dedup;
          }
          return tok;
        });

        const tokenJoined = fixedTokens.join(" ").trim();
        if (changed && tokenJoined.toLowerCase() !== lower) {
          return { suggestedQuery: tokenJoined, confidence: 0.9, reason };
        }

        // 3. Local catalog title fuzzy match (for typos against known titles)
        const cands = Array.isArray(o.candidateTitles) ? o.candidateTitles : [];
        if (cands.length > 0 && normOrig.length >= 4 && (Number(o.resultCount) || 0) <= 1) {
          let bestTitle = "";
          let bestDist = Infinity;
          const maxAllowed = normOrig.length >= 10 ? 2.1 : 1.4;
          for (let i = 0; i < Math.min(cands.length, 300); i++) {
            const cand = String(cands[i] || "").trim();
            if (!cand) continue;
            const nc = tpTypoNormFoldClient(cand);
            if (!nc || nc === normOrig) continue;
            if (Math.abs(nc.length - normOrig.length) > 3) continue;
            const d = tpTypoEditDistClient(normOrig, nc);
            if (d > 0 && d <= maxAllowed && d < bestDist) {
              bestDist = d;
              bestTitle = cand;
            }
          }
          if (bestTitle) {
            return { suggestedQuery: bestTitle, confidence: 0.85, reason: "catalog_fuzzy" };
          }
        }
        return null;
      }

      function resolveSearchTypoSuggestionClient(rawQ, res) {
        const cleanQ = normalizeSearchQueryTextClient(rawQ);
        if (!cleanQ || cleanQ.length < 3) return null;
        const suggestFn = typeof window.suggestSearchTypoCorrectionClient === "function"
          ? window.suggestSearchTypoCorrectionClient
          : fallbackSuggestSearchTypoCorrectionClient;
        if (!suggestFn) return null;

        const matchedTitles = [];
        const addMatched = (v) => {
          const s = String(v || "").trim();
          if (s) matchedTitles.push(s);
        };
        if (res && typeof res === "object") {
          if (Array.isArray(res.items)) {
            for (let i = 0; i < Math.min(res.items.length, 15); i++) {
              const it = res.items[i];
              if (!it) continue;
              addMatched(it.title || it.name);
              addMatched(it.original_title || it.original_name);
            }
          }
          if (Array.isArray(res.persons)) {
            for (const p of res.persons) addMatched(p && p.name);
          }
          if (Array.isArray(res.collections)) {
            for (const c of res.collections) addMatched(c && c.name);
          }
          if (Array.isArray(res.universes)) {
            for (const u of res.universes) addMatched(u && u.name);
          }
          if (Array.isArray(res.studios)) {
            for (const st of res.studios) addMatched(st && st.name);
          }
        }
        const totalHits = Array.isArray(res && res.items)
          ? Math.max(res.items.length, Number(res.totalResults) || 0)
          : 0;
        try {
          return suggestFn(cleanQ, {
            candidateTitles: getSearchTypoCandidateTitlesClient(),
            matchedResultTitles: matchedTitles,
            resultCount: totalHits
          });
        } catch (_typoErr) {
          return null;
        }
      }
      if (typeof window.suggestSearchTypoCorrectionClient !== "function") {
        window.suggestSearchTypoCorrectionClient = fallbackSuggestSearchTypoCorrectionClient;
      }
      window.resolveSearchTypoSuggestionClient = resolveSearchTypoSuggestionClient;

      function applySearchTypoSuggestionClient(suggestedQuery, triggerFullSearch) {
        const cleanTarget = normalizeSearchQueryTextClient(suggestedQuery);
        if (!cleanTarget) return;
        const inp = document.getElementById("searchInput");
        if (inp) {
          inp.value = cleanTarget;
          updateSearchClearBtnVisibility();
        }
        state._searchTypoSuggestion = "";
        if (triggerFullSearch && typeof runSearch === "function") {
          closeAutocomplete();
          runSearch(false, cleanTarget, state.searchScope || "all", true, 1);
          return;
        }
        if (typeof onSearchInputLive === "function") {
          onSearchInputLive(cleanTarget);
        }
        if (typeof runSearch === "function") {
          runSearch(false, cleanTarget, state.searchScope || "all", false, 1);
        }
      }
      window.applySearchTypoSuggestionClient = applySearchTypoSuggestionClient;

      function renderAutocompleteSuggestions(q, res) {
        const box = document.getElementById("searchAutocompleteBox");
        if (!box) return;
        const cols = (res.collections || []).slice(0, 4);
        const unis = (res.universes || []).slice(0, 3);
        const studs = (res.studios || []).slice(0, 4);
        const pers = (res.persons || []).slice(0, 4);
        const delSetAc = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
        const rawAcMedia = (res.items || []).filter((m) => {
          if (!m) return false;
          if (delSetAc && delSetAc.size > 0) {
            const tc = (m.typeCode === "s" || m.media_type === "tv" || m.media_type === "s") ? "s" : "m";
            const cid = (tc === "s" ? "tv_" : "m_") + String(m.tmdbId || m.id || "");
            if (delSetAc.has(cid) || (tc === "s" && delSetAc.has("s_" + String(m.tmdbId || m.id || "")))) return false;
          }
          return true;
        });
        const filteredAcMedia = typeof window.filterMediaListByActiveProfileClient === "function"
          ? window.filterMediaListByActiveProfileClient(rawAcMedia)
          : rawAcMedia;
        const media = filteredAcMedia.slice(0, 6);
        const typoSugg = resolveSearchTypoSuggestionClient(q, res);
        const hasTypoSugg = Boolean(typoSugg && typoSugg.suggestedQuery);
        if (!cols.length && !unis.length && !studs.length && !pers.length && !media.length && !hasTypoSugg) {
          closeAutocomplete();
          return;
        }
        activeAutocompleteIndex = -1;
        const mkArrow = () => tpUiIcoNodeClient("chevron_right", "ac-act-arrow");
        const frag = document.createDocumentFragment();

        frag.appendChild(
          tpElClient("div", { "class": "ac-header-row" }, [
            tpElClient("span", null, [tpUiIcoNodeClient("sparkles", "ui-ico-xs"), "Vorschläge"]),
            tpElClient("button", {
              type: "button",
              "class": "btn close-slate tp-close-btn is-compact ac-close-mini-btn",
              title: "Schließen (Esc)",
              "aria-label": "Schließen",
              onMouseDown: (ev) => ev.preventDefault(),
              onClick: () => closeAutocomplete()
            }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
          ])
        );

        const mkAcRow = (attrs, leftChildren, actionCls, actionChildren, onActivate) => {
          const row = tpElClient("div", Object.assign({
            "class": "ac-item",
            role: "option",
            "aria-selected": "false",
            tabindex: "0",
            onMouseDown: (ev) => ev.preventDefault(),
            onKeyDown: (ev) => onAutocompleteItemKeyDownClient(ev, row),
            onClick: onActivate
          }, attrs || {}), [
            tpElClient("div", { "class": "ac-item-left" }, leftChildren),
            tpElClient("span", { "class": "ac-item-action " + actionCls }, actionChildren)
          ]);
          return row;
        };

        if (hasTypoSugg) {
          const fixedQ = String(typoSugg.suggestedQuery);
          frag.appendChild(mkAcRow(
            { "class": "ac-item ac-item-typo", "data-typo-suggestion": fixedQ },
            [
              tpElClient("span", { "class": "ac-item-icon-box" }, [tpUiIcoNodeClient("sparkles", "ui-ico-sm")]),
              tpElClient("span", { "class": "ac-item-text" }, [
                "Meintest du ",
                tpElClient("span", { "class": "ac-item-typo-word", text: "„" + fixedQ + "“" }),
                "?"
              ])
            ],
            "ac-act-typo",
            ["Korrigieren", mkArrow()],
            () => { applySearchTypoSuggestionClient(fixedQ, true); }
          ));
        }

        if (media.length) {
          frag.appendChild(tpElClient("div", { "class": "ac-group-title" }, [
            tpUiIcoNodeClient("film", "ui-ico-xs"),
            "Filme & Serien"
          ]));
          media.forEach(m => {
            const tc = (m.typeCode === "s" || m.media_type === "tv" || m.media_type === "s") ? "s" : "m";
            const yr = (m.release_date || m.first_air_date || "").slice(0, 4);
            const thumbSrc = resolvePosterUrlClient(m.poster_path, "w92", m.external_poster_url || m.poster || "");
            let thumbNode;
            if (thumbSrc) {
              thumbNode = tpElClient("img", {
                "class": "ac-item-thumb",
                src: thumbSrc,
                width: "26",
                height: "38",
                "data-cover-key": tc + "_" + Number(m.id),
                "data-cover-type": tc,
                "data-cover-id": String(Number(m.id)),
                "data-cover-title": String(m.title || m.name || ""),
                "data-cover-year": yr,
                alt: "",
                loading: "lazy",
                decoding: "async",
                referrerpolicy: "no-referrer"
              });
              thumbNode.addEventListener("error", () => onAutocompleteThumbErrorClient(thumbNode, tc));
            } else {
              thumbNode = tpElClient("span", { "class": "ac-item-icon-box" }, [tpUiIcoNodeClient(tc === "s" ? "tv" : "film", "ui-ico-sm")]);
            }
            const typeBadge = tc === "s" ? "Serie" : "Film";
            const canShowVipAc = typeof canDisplayVipGreenDotClient === "function" ? canDisplayVipGreenDotClient() : isCurrentUserVip();
            const isVipRow = Boolean(canShowVipAc && (m.hasVipStreams || m.vipQuality || m.isTelePortV1Catalog));
            const vipLabel = m.vipQuality && String(m.vipQuality).toUpperCase() !== "VIP" ? ("VIP " + String(m.vipQuality)) : "VIP";
            const subChildren = [
              tpUiIcoNodeClient(tc === "s" ? "tv" : "film", "ui-ico-xs"),
              tpElClient("span", { text: typeBadge + (yr ? " • " + yr : "") })
            ];
            if (isVipRow) {
              subChildren.push(
                tpElClient("span", { text: "•" }),
                tpElClient("span", { "class": "ac-vip-tag" }, [tpUiIcoNodeClient("star", "ui-ico-xs"), vipLabel])
              );
            }
            const ratingNum = Number(m.vote_average);
            const ratingLabel = (Number.isFinite(ratingNum) && ratingNum > 0) ? ratingNum.toFixed(1) : "–";
            frag.appendChild(mkAcRow(
              null,
              [
                thumbNode,
                tpElClient("div", { "class": "ac-item-text" }, [
                  tpElClient("b", { "class": "ac-item-title", text: String(m.title || m.name || "") }),
                  tpElClient("div", { "class": "ac-item-sub" }, subChildren)
                ])
              ],
              "ac-act-rating",
              [tpUiIcoNodeClient("star", "ui-ico-xs"), ratingLabel, mkArrow()],
              () => { finishAutocompleteSelectionClient(); openDetails(tc, Number(m.id), false); }
            ));
          });
        }
        if (cols.length || unis.length || studs.length) {
          frag.appendChild(tpElClient("div", { "class": "ac-group-title" }, [
            tpUiIcoNodeClient("layers", "ui-ico-xs"),
            "Reihen, Universen & Filmstudios"
          ]));
          unis.forEach(u => {
            frag.appendChild(mkAcRow(
              null,
              [
                tpElClient("span", { "class": "ac-item-icon-box" }, [tpSvgNodeFromStaticMarkupClient(getWorldIconSvgClient("universe", u.id || u.name, "ui-ico-sm"))]),
                tpElClient("span", { "class": "ac-item-text" }, [tpElClient("b", { "class": "ac-item-title", text: String(u.name || "") })])
              ],
              "ac-act-universe",
              ["Universum", mkArrow()],
              () => { finishAutocompleteSelectionClient(); openUniverseView(u.id); }
            ));
          });
          cols.forEach(c => {
            frag.appendChild(mkAcRow(
              null,
              [
                tpElClient("span", { "class": "ac-item-icon-box" }, [tpSvgNodeFromStaticMarkupClient(getWorldIconSvgClient("collection", c.name, "ui-ico-sm"))]),
                tpElClient("span", { "class": "ac-item-text" }, [tpElClient("b", { "class": "ac-item-title", text: String(c.name || "") })])
              ],
              "ac-act-collection",
              ["Filmreihe", mkArrow()],
              () => { finishAutocompleteSelectionClient(); openCollectionView(Number(c.id)); }
            ));
          });
          studs.forEach(st => {
            const cid = String(st.companyIds || st.id || "");
            const cname = String(st.name || "");
            const cpid = String(st.presetStudioId || "");
            frag.appendChild(mkAcRow(
              { "data-cid": cid, "data-cname": cname, "data-cpid": cpid },
              [
                tpElClient("span", { "class": "ac-item-icon-box" }, [tpSvgNodeFromStaticMarkupClient(getStudioIconSvgClient(st.presetStudioId || st.name, "ui-ico-sm"))]),
                tpElClient("span", { "class": "ac-item-text" }, [tpElClient("b", { "class": "ac-item-title", text: cname })])
              ],
              "ac-act-studio",
              ["Studio", mkArrow()],
              () => { finishAutocompleteSelectionClient(); openStudioView(cid, cname, cpid); }
            ));
          });
        }
        if (pers.length) {
          frag.appendChild(tpElClient("div", { "class": "ac-group-title" }, [
            tpUiIcoNodeClient("user", "ui-ico-xs"),
            "Personen (Schauspieler & Regie)"
          ]));
          pers.forEach(p => {
            const pidNum = Number(p.id);
            const pname = String(p.name || "");
            const textChildren = [tpElClient("b", { text: pname })];
            if (p.known_for) {
              textChildren.push(" ", tpElClient("span", { style: "color:var(--muted);font-size:11px", text: "(" + String(p.known_for) + ")" }));
            }
            frag.appendChild(mkAcRow(
              { "data-pid": String(pidNum), "data-pname": pname },
              [
                tpElClient("span", { "class": "ac-item-icon-box" }, [tpUiIcoNodeClient("user", "ui-ico-sm")]),
                tpElClient("span", { "class": "ac-item-text" }, textChildren)
              ],
              "ac-act-person",
              ["Person", mkArrow()],
              () => { finishAutocompleteSelectionClient(); openPersonView(pidNum, pname); }
            ));
          });
        }
        const totalHitsNum = Math.max(media.length, Number(res.totalResults) || media.length);
        frag.appendChild(tpElClient("div", { "class": "ac-footer-sep", "aria-hidden": "true" }));
        frag.appendChild(mkAcRow(
          null,
          [
            tpElClient("span", { "class": "ac-item-icon-box" }, [tpUiIcoNodeClient("search", "ui-ico-sm")]),
            tpElClient("span", { "class": "ac-item-text" }, [
              "Alle Suchergebnisse für „",
              tpElClient("b", { text: String(q || "") }),
              "“ im Katalog anzeigen"
            ])
          ],
          "ac-act-all",
          [totalHitsNum + " Treffer", mkArrow()],
          () => selectFullSearchFromAutocompleteClient()
        ));
        box.replaceChildren(frag);
        box.classList.add("open");
        const searchInpAriaOpenEl = document.getElementById("searchInput");
        if (searchInpAriaOpenEl) searchInpAriaOpenEl.setAttribute("aria-expanded", "true");
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
      }
