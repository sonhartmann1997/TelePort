      function startHeroRotationTimer() {
        stopHeroRotationTimer();
        if (typeof document !== "undefined" && document.hidden) return;
        if (typeof window !== "undefined" && window._tpAppSleeping) return;
        if (state && state.currentView && state.currentView !== "discover") return;
        const isEffHidden = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        if (isEffHidden || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog)) return;
        if (!Array.isArray(state.heroSlides) || state.heroSlides.length <= 1) return;
        const isCalmHeroMode = Boolean(
          typeof document !== "undefined" &&
          document.body &&
          (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite")
        );
        const intervalMs = isCalmHeroMode ? 15000 : 7000;
        heroRotationTimer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (typeof window !== "undefined" && (window._tmaAppDeactivated || window._tpAppSleeping)) return;
          if ((state && state.currentView && state.currentView !== "discover") || !document.getElementById("heroBannerSlot")) {
            stopHeroRotationTimer();
            return;
          }
          if (!Array.isArray(state.heroSlides) || state.heroSlides.length <= 1) return;
          if (
            document.getElementById("modalRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
            (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) ||
            (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) ||
            document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") ||
            document.getElementById("searchAutocompleteBox")?.classList.contains("open") ||
            (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient())
          ) {
            return;
          }
          if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) {
            return;
          }
          const isScrolledPast = Boolean(
            heroCurtainScrolledToCatalog ||
            (document.body && document.body.classList.contains("hero-scrolled-past")) ||
            (window.scrollY || window.pageYOffset || 0) > 20
          );
          const isHiddenNow = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
          if (isHiddenNow || isScrolledPast || isAnySideMenuOpenClient()) {
            return;
          }
          if (state.searchFocused || heroPointerHovered) return;
          if (document.getElementById("heroDescEl")?.classList.contains("is-expanded")) return;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#heroBannerSlot")) {
            return;
          }
          stopHeroBackgroundVideoTeaserClient();
          state.heroIndex = (state.heroIndex + 1) % state.heroSlides.length;
          state.heroActionsEngaged = false;
          updateHeroBannerDomOnly();
        }, intervalMs);
      }

      function setHeroSlideIndex(idx) {
        if (!state.heroSlides.length) return;
        triggerTmaHapticClient("selection");
        clearHeroDescTransientFocusClient();
        stopHeroBackgroundVideoTeaserClient();
        state.heroIndex = (idx + state.heroSlides.length) % state.heroSlides.length;
        state.heroActionsEngaged = false;
        updateHeroBannerDomOnly();
        startHeroRotationTimer();
      }

      function selectHeroSlideCard(idx) {
        if (!state.heroSlides.length) return;
        triggerTmaHapticClient("selection");
        clearHeroDescTransientFocusClient();
        stopHeroBackgroundVideoTeaserClient();
        state.heroIndex = (idx + state.heroSlides.length) % state.heroSlides.length;
        state.heroActionsEngaged = true;
        updateHeroBannerDomOnly();
        startHeroRotationTimer();
        const playBtnHero = document.getElementById("heroBtnPlay");
        const trBtn = (playBtnHero && playBtnHero.style.display !== "none" ? playBtnHero : null) || document.getElementById("heroBtnTrailer") || document.getElementById("heroBtnDetails");
        if (trBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(trBtn, false);
        }
      }

      function onTopBarHeroToggleClickClient() {
        const curtainEl = document.getElementById("heroCurtainShell");
        const isEffHidden = typeof isHeroEffectivelyHiddenClient === "function"
          ? isHeroEffectivelyHiddenClient()
          : Boolean(state.heroHidden);
        const isVisuallyClosed = Boolean(
          isEffHidden ||
          heroCurtainScrolledToCatalog ||
          (document.body && document.body.classList.contains("hero-scrolled-past")) ||
          (curtainEl && curtainEl.classList.contains("is-collapsed"))
        );
        if (isVisuallyClosed) {
          if (!Array.isArray(state.heroSlides) || !state.heroSlides.length) return;
          if (state.isSearchMode && (!Array.isArray(state.items) || state.items.length < 2)) return;
          if (typeof heroManualPeekOpen !== "undefined") {
            heroManualPeekOpen = false;
          }
          if (state.heroHidden) {
            toggleHeroSliderHidden(false);
          } else {
            try { localStorage.setItem("tma_hero_hidden", "0"); } catch (e) {}
            syncHeroExpandedBodyClass();
            if (!curtainEl) {
              updateHeroBannerDomOnly(true);
            }
            animateHeroCatalogSnapScrollClient(0);
          }
          return;
        }
        toggleHeroSliderHidden(true);
      }

      function toggleHeroSliderHidden(forceHide) {
        if (typeof heroManualPeekOpen !== "undefined") heroManualPeekOpen = false;
        state.heroHidden = typeof forceHide === "boolean" ? forceHide : !state.heroHidden;
        state.heroActionsEngaged = false;
        if (state.heroHidden) {
          if (heroBannerInitAmbiTimer) { clearTimeout(heroBannerInitAmbiTimer); heroBannerInitAmbiTimer = null; }
          if (heroBannerInitTeaserTimer) { clearTimeout(heroBannerInitTeaserTimer); heroBannerInitTeaserTimer = null; }
          stopHeroBackgroundVideoTeaserClient();
          heroCurtainScrolledToCatalog = true;
          heroCurrentZone = 1;
          if (typeof unlockCatalogCoversLoadingClient === "function") {
            unlockCatalogCoversLoadingClient(true);
          }
        }
        if (!state.heroHidden) {
          heroCurtainScrolledToCatalog = false;
          heroCurrentZone = 0;
          if (document.body) {
            document.body.classList.remove("hero-scrolled-past", "page-scrolled");
          }
          if ((window.scrollY || window.pageYOffset || 0) > 0) {
            window.scrollTo(0, 0);
          }
        }
        try { localStorage.setItem("tma_hero_hidden", state.heroHidden ? "1" : "0"); } catch (e) {}
        syncHeroExpandedBodyClass();
        const curtainEl = document.getElementById("heroCurtainShell");
        if (curtainEl) {
          curtainEl.classList.toggle("is-collapsed", Boolean(state.heroHidden || heroCurtainScrolledToCatalog));
          if (!state.heroHidden) {
            updateHeroBannerDomOnly(false);
            if (typeof prewarmAllHeroSlidesClearLogosClient === "function") {
              prewarmAllHeroSlidesClearLogosClient();
            }
            requestAnimationFrame(() => {
              if (typeof syncExpandableDescriptionsOverflowClient === "function") {
                syncExpandableDescriptionsOverflowClient();
              }
            });
          }
        } else {
          updateHeroBannerDomOnly(true);
          if (!state.heroHidden && typeof prewarmAllHeroSlidesClearLogosClient === "function") {
            prewarmAllHeroSlidesClearLogosClient();
          }
        }
        syncHeroScrollFadeAndTopBarStateClient();
        syncHeroSearchPlaceholderAndToggleBtnClient();
        if (typeof syncSmartPageIndicatorDomClient === "function") {
          syncSmartPageIndicatorDomClient(Boolean(state.heroHidden));
        }
        startHeroRotationTimer();
        const allowToggleAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (state.sidebarOpen) {
          renderFilterSidebarContent(false, { subPanelOnly: true });
          const sbHeroBtn = document.getElementById("sidebarHeroToggleBtn");
          if (allowToggleAutoFocus && sbHeroBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(sbHeroBtn, false);
        }
        if (state.currentView === "settings") {
          const stHeroBtn = document.getElementById("settingsHeroToggleBtn");
          if (stHeroBtn) {
            stHeroBtn.classList.add("btn");
            stHeroBtn.classList.toggle("blue", !state.heroHidden);
            stHeroBtn.replaceChildren(
              tpElClient("span", null, [
                tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                  tpSvgElClient("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
                  tpSvgElClient("path", { d: "M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10" })
                ]),
                "Empfehlungs-Slider auf der Startseite"
              ]),
              tpElClient("b", { text: state.heroHidden ? "AUSGEBLENDET" : "SICHTBAR" })
            );
            if (allowToggleAutoFocus && !state.sidebarOpen && typeof jumpSpatialFocus === "function") jumpSpatialFocus(stHeroBtn, false);
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (state.heroHidden) {
          showHudToast("Hero-Slider dauerhaft eingeklappt");
        } else {
          showHudToast("Hero-Slider dauerhaft ausgeklappt");
        }
        if (!state.sidebarOpen && state.currentView !== "settings") {
          const hideBtn = document.getElementById("heroHideBtn");
          if (allowToggleAutoFocus && hideBtn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(hideBtn, false);
          } else if (state.heroHidden && typeof currentSpatialEl !== "undefined" && currentSpatialEl) {
            const heroSlotEl = document.getElementById("heroBannerSlot");
            if (heroSlotEl && heroSlotEl.contains(currentSpatialEl)) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
          }
        }
      }

      function triggerHeroSwipeUpCollapseClient(opts) {
        if (!isHeroStageAvailableForCurrentViewClient()) return;
        scrollToCatalogBelowHeroClient(null, opts);
      }

      let lastHeroSwipeGestureHandledAt = 0;

      function isHeroForegroundTrailerModeActiveClient() {
        return Boolean(document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode"));
      }

      function hasHeroSwipeBlockingOverlayClient() {
        return Boolean(
          document.getElementById("modalRoot")?.firstElementChild ||
          document.getElementById("lightboxRoot")?.firstElementChild ||
          document.getElementById("customDialogRoot")?.firstElementChild ||
          document.getElementById("subModalOverlayRoot")?.firstElementChild ||
          document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
          (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) ||
          (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient())
        );
      }

      window.__tmaHandleHeroSwipe = function(direction, opts) {
        const nowPerf = performance.now();
        if (nowPerf < heroBounceLockUntil && !(opts && opts.bounceLock)) return;
        if (nowPerf - lastHeroSwipeGestureHandledAt < 210) return;
        if (hasHeroSwipeBlockingOverlayClient() || isHeroForegroundTrailerModeActiveClient()) return;
        lastHeroSwipeGestureHandledAt = nowPerf;
        if (direction === "up") {
          triggerHeroSwipeUpCollapseClient(opts);
        } else if (direction === "down") {
          if (typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden)) return;
          if (heroCurtainScrolledToCatalog || (window.scrollY || window.pageYOffset || 0) > 10) {
            animateHeroCatalogSnapScrollClient(0, opts);
          }
        } else if (direction === "left" || direction === "right") {
          const isEffHiddenSwipe = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
          if (!isHeroStageAvailableForCurrentViewClient() || isEffHiddenSwipe || heroCurtainScrolledToCatalog) return;
          if (!Array.isArray(state.heroSlides) || state.heroSlides.length <= 1) return;
          setHeroSlideIndex(direction === "left" ? (state.heroIndex + 1) : (state.heroIndex - 1));
        }
      };

      if (typeof window !== "undefined" && !window._heroSwipeMessageListenerBound) {
        window._heroSwipeMessageListenerBound = true;
        window.addEventListener("message", (ev) => {
          if (ev.source !== window.parent && ev.source !== window) return;
          if (window.location.origin && window.location.origin !== "null" && ev.origin !== window.location.origin) return;
          const d = ev && ev.data;
          if (d && d.type === "TMA_HERO_SWIPE_GESTURE" && (d.direction === "up" || d.direction === "down" || d.direction === "left" || d.direction === "right")) {
            window.__tmaHandleHeroSwipe(d.direction, { bounceLock: Boolean(d.bounceLock) });
          }
        });
      }

      function resolveHeroEventTargetElementClient(rawTarget) {
        if (!rawTarget || typeof rawTarget !== "object") return null;
        if (typeof rawTarget.closest === "function") return rawTarget;
        if (rawTarget.parentElement && typeof rawTarget.parentElement.closest === "function") {
          return rawTarget.parentElement;
        }
        return null;
      }

      function isHeroInteractiveControlTargetClient(rawTarget) {
        const el = resolveHeroEventTargetElementClient(rawTarget);
        if (!el) return false;
        return Boolean(
          el.closest(
            "button, a, input, select, textarea, .expandable-desc-box, .hero-dots-nav, .hero-scroll-down-hint, .hero-meta-genre, .hero-meta-year, [data-drag-handle], .admin-drag-handle, #floatingImportStatusWidget, .hero-cinema-player-dock"
          )
        );
      }

      let heroMouseDragActive = false;
      let heroMouseStartX = 0;
      let heroMouseStartY = 0;
      let heroMouseLastY = 0;
      let heroMouseStartTime = 0;
      let heroMouseLastTime = 0;
      let heroMouseInstantVy = 0;
      let heroMouseDraggingUp = false;
      let heroMouseStartTarget = null;

      function onHeroMouseDown(ev) {
        if (!ev || ev.button !== 0) return;
        if (performance.now() < heroBounceLockUntil) return;
        if (isHeroForegroundTrailerModeActiveClient() || isHeroInteractiveControlTargetClient(ev.target)) {
          heroMouseDragActive = false;
          heroMouseStartTarget = null;
          return;
        }
        // Verhindert in Linux Firefox zuverlässig das Markieren von Texten beim Ziehen im Slider!
        if (ev.cancelable) ev.preventDefault();
        try { window.getSelection()?.removeAllRanges(); } catch (_e) {}
        if (document.body) document.body.classList.add("is-gesture-dragging");
        cancelHeroSpringScrollClient();
        heroMouseDragActive = true;
        heroMouseStartTarget = ev.target;
        heroMouseStartX = ev.clientX;
        heroMouseStartY = ev.clientY;
        heroMouseLastY = ev.clientY;
        heroMouseStartTime = performance.now();
        heroMouseLastTime = heroMouseStartTime;
        heroMouseInstantVy = 0;
        heroMouseDraggingUp = false;
      }

      if (typeof window !== "undefined" && !window._heroMouseSwipeListenersBound && !(document.body && document.body.getAttribute("data-device") === "tv")) {
        window._heroMouseSwipeListenersBound = true;
        window.addEventListener("selectstart", (ev) => {
          if (heroMouseDragActive || (document.body && document.body.classList.contains("is-gesture-dragging"))) {
            if (ev.cancelable) ev.preventDefault();
          }
        });
        window.addEventListener("mousemove", (ev) => {
          if (!heroMouseDragActive) return;
          if (ev.buttons !== undefined && ev.buttons === 0) {
            heroMouseDragActive = false;
            if (document.body) document.body.classList.remove("is-gesture-dragging");
            setHeroRubberBandOffsetClient(0);
            return;
          }
          const nowPerf = performance.now();
          if (nowPerf < heroBounceLockUntil) {
            heroMouseDragActive = false;
            heroMouseDraggingUp = false;
            if (document.body) document.body.classList.remove("is-gesture-dragging");
            setHeroRubberBandOffsetClient(0);
            return;
          }
          const dx = ev.clientX - heroMouseStartX;
          const dy = ev.clientY - heroMouseStartY;
          const stepDt = Math.max(8, nowPerf - (heroMouseLastTime || nowPerf));
          const totalDt = Math.max(12, nowPerf - (heroMouseStartTime || nowPerf));
          const instVy = (ev.clientY - (heroMouseLastY || ev.clientY)) / stepDt;
          const avgVy = dy / totalDt;
          heroMouseInstantVy = Math.abs(instVy) > Math.abs(avgVy) ? instVy : avgVy;
          heroMouseLastY = ev.clientY;
          heroMouseLastTime = nowPerf;

          if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            try { window.getSelection()?.removeAllRanges(); } catch (_e) {}
            clearHeroDescTransientFocusClient();
          }
          if (Math.abs(dy) >= Math.abs(dx) * 0.95 && isHeroStageAvailableForCurrentViewClient()) {
            if (dy <= -HERO_BOUNCE_LOCK_MIN_DIST && heroMouseInstantVy <= -HERO_BOUNCE_LOCK_VELOCITY && Math.abs(dy) > Math.abs(dx) * 1.15) {
              heroMouseDragActive = false;
              heroMouseDraggingUp = false;
              if (document.body) document.body.classList.remove("is-gesture-dragging");
              setHeroRubberBandOffsetClient(0);
              const hintBtn = document.getElementById("heroScrollDownHintBtn");
              if (hintBtn) hintBtn.style.transform = "";
              window.__tmaHandleHeroSwipe("up", { bounceLock: true });
              return;
            }
            if (dy < -6) {
              heroMouseDraggingUp = true;
              const stageWrap = document.getElementById("heroStageWrapEl");
              if (stageWrap) {
                const heroH = Math.max(280, stageWrap.offsetHeight || window.innerHeight || 580);
                const absDy = Math.abs(dy);
                const rubberPx = -Math.round(Math.min(38, Math.pow(absDy, 0.76) * 1.25));
                setHeroRubberBandOffsetClient(rubberPx);
                const dragFade = Math.max(0, Math.min(0.42, absDy / (heroH * 0.65)));
                stageWrap.style.setProperty("--hero-scroll-fade", dragFade.toFixed(3));
              }
              const hintBtn = document.getElementById("heroScrollDownHintBtn");
              if (hintBtn) {
                const ratio = Math.min(1, Math.abs(dy) / 90);
                hintBtn.style.transform = "translate3d(0, " + Math.round(ratio * 10) + "px, 0) scale(" + (1 + ratio * 0.14).toFixed(2) + ")";
              }
            }
          }
        }, { passive: true });

        window.addEventListener("mouseup", (ev) => {
          if (!heroMouseDragActive) return;
          if (document.body) document.body.classList.remove("is-gesture-dragging");
          const dx = ev.clientX - heroMouseStartX;
          const dy = ev.clientY - heroMouseStartY;
          const dt = Math.max(16, performance.now() - (heroMouseStartTime || performance.now()));
          const avgVy = dy / dt;
          const vy = Math.abs(heroMouseInstantVy) > Math.abs(avgVy) ? heroMouseInstantVy : avgVy;
          const wasDraggingUp = heroMouseDraggingUp;
          const startTarget = heroMouseStartTarget || ev.target;
          heroMouseDragActive = false;
          heroMouseDraggingUp = false;
          heroMouseStartTarget = null;
          setHeroRubberBandOffsetClient(0);
          const hintBtn = document.getElementById("heroScrollDownHintBtn");
          if (hintBtn) hintBtn.style.transform = "";

          if (dy <= -HERO_BOUNCE_LOCK_MIN_DIST && vy <= -HERO_BOUNCE_LOCK_VELOCITY && Math.abs(dy) > Math.abs(dx) * 1.15) {
            window.__tmaHandleHeroSwipe("up", { bounceLock: true });
            return;
          }
          if ((dy <= -56 || (dy <= -36 && vy <= -0.45)) && Math.abs(dy) > Math.abs(dx) * 1.12) {
            window.__tmaHandleHeroSwipe("up");
            return;
          }
          if (wasDraggingUp) {
            animateHeroCatalogSnapScrollClient(0);
            return;
          }
          if (Math.abs(dx) >= 40 && Math.abs(dx) >= Math.abs(dy)) {
            clearHeroDescTransientFocusClient();
            window.__tmaHandleHeroSwipe(dx < 0 ? "left" : "right");
            return;
          }
          // Klick (<10px Bewegung) auf den freien Hintergrund im Hauptslider -> Direkt im Hauptslider Trailer einblenden und Text ausblenden!
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - lastHeroStageTapHandledAt > 420) {
            const el = resolveHeroEventTargetElementClient(startTarget);
            if (!el || !el.closest(".hero-foreground-stage-catcher")) {
              if (!isHeroInteractiveControlTargetClient(startTarget)) {
                lastHeroStageTapHandledAt = Date.now();
                enterHeroForegroundTrailerModeClient(ev, true);
              }
            }
          }
        }, { passive: true });
        window.addEventListener("blur", () => {
          if (!heroMouseDragActive && !(document.body && document.body.classList.contains("is-gesture-dragging"))) return;
          const wasDraggingUp = heroMouseDraggingUp;
          heroMouseDragActive = false;
          heroMouseDraggingUp = false;
          heroMouseStartTarget = null;
          if (document.body) document.body.classList.remove("is-gesture-dragging");
          setHeroRubberBandOffsetClient(0);
          const hintBtn = document.getElementById("heroScrollDownHintBtn");
          if (hintBtn) hintBtn.style.transform = "";
          if (wasDraggingUp && typeof animateHeroCatalogSnapScrollClient === "function") {
            animateHeroCatalogSnapScrollClient(0);
          }
        });
      }

      function onHeroTouchStart(ev) {
        if (performance.now() < heroBounceLockUntil || isHeroForegroundTrailerModeActiveClient()) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          return;
        }
        const el = resolveHeroEventTargetElementClient(ev.target);
        if ((el && el.closest(".expandable-desc-box.is-expanded")) || isHeroInteractiveControlTargetClient(ev.target)) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          return;
        }
        if (ev.touches && ev.touches[0]) {
          cancelHeroSpringScrollClient();
          heroTouchStartX = ev.touches[0].clientX;
          heroTouchStartY = ev.touches[0].clientY;
          heroTouchLastY = ev.touches[0].clientY;
          heroTouchStartTime = performance.now();
          heroTouchLastTime = heroTouchStartTime;
          heroTouchInstantVy = 0;
          heroTouchStartScrollY = window.scrollY || window.pageYOffset || 0;
          heroTouchDraggingUp = false;
        }
      }
      function onHeroTouchMove(ev) {
        if (window.__tpRandomPullActive || isHeroForegroundTrailerModeActiveClient()) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          setHeroRubberBandOffsetClient(0);
          return;
        }
        const el = resolveHeroEventTargetElementClient(ev.target);
        if (el && el.closest(".expandable-desc-box.is-expanded")) {
          return;
        }
        const nowPerf = performance.now();
        if (nowPerf < heroBounceLockUntil) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          setHeroRubberBandOffsetClient(0);
          return;
        }
        if (!heroTouchStartX || !heroTouchStartY || !ev.touches || !ev.touches[0]) return;
        const curTouchY = ev.touches[0].clientY;
        const dx = ev.touches[0].clientX - heroTouchStartX;
        const dy = curTouchY - heroTouchStartY;
        const stepDt = Math.max(8, nowPerf - (heroTouchLastTime || nowPerf));
        const totalDt = Math.max(12, nowPerf - (heroTouchStartTime || nowPerf));
        const instVy = (curTouchY - (heroTouchLastY || curTouchY)) / stepDt;
        const avgVy = dy / totalDt;
        heroTouchInstantVy = Math.abs(instVy) > Math.abs(avgVy) ? instVy : avgVy;
        heroTouchLastY = curTouchY;
        heroTouchLastTime = nowPerf;

        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
          clearHeroDescTransientFocusClient();
        }
        if (Math.abs(dy) >= Math.abs(dx) * 0.95 && isHeroStageAvailableForCurrentViewClient()) {
          if (ev.cancelable) {
            ev.preventDefault();
          }
          // Mid-Gesture Bounce-Lock (Vollständig geschlossen): Bei zu schnellem Wischen nach oben sofort Gummiband abbrechen & Slider schließen!
          if (dy <= -HERO_BOUNCE_LOCK_MIN_DIST && heroTouchInstantVy <= -HERO_BOUNCE_LOCK_VELOCITY && Math.abs(dy) > Math.abs(dx) * 1.15) {
            heroTouchStartX = 0;
            heroTouchStartY = 0;
            heroTouchDraggingUp = false;
            setHeroRubberBandOffsetClient(0);
            const hintBtn = document.getElementById("heroScrollDownHintBtn");
            if (hintBtn) hintBtn.style.transform = "";
            window.__tmaHandleHeroSwipe("up", { bounceLock: true });
            return;
          }
          if (dy < -6) {
            heroTouchDraggingUp = true;
            const stageWrap = document.getElementById("heroStageWrapEl");
            if (stageWrap) {
              const heroH = Math.max(280, stageWrap.offsetHeight || window.innerHeight || 580);
              const absDy = Math.abs(dy);
              // Spürbarer logarithmischer Gummiband-Widerstand am unteren Slider-Rand
              const rubberPx = -Math.round(Math.min(38, Math.pow(absDy, 0.76) * 1.25));
              setHeroRubberBandOffsetClient(rubberPx);
              const dragFade = Math.max(0, Math.min(0.42, absDy / (heroH * 0.65)));
              stageWrap.style.setProperty("--hero-scroll-fade", dragFade.toFixed(3));
            }
            const hintBtn = document.getElementById("heroScrollDownHintBtn");
            if (hintBtn) {
              const ratio = Math.min(1, Math.abs(dy) / 90);
              hintBtn.style.transform = "translate3d(0, " + Math.round(ratio * 10) + "px, 0) scale(" + (1 + ratio * 0.14).toFixed(2) + ")";
            }
          }
        }
      }
      function onHeroTouchEnd(ev) {
        if (window.__tpRandomPullActive || (window.__tpRandomPullJustEndedAt && (Date.now() - window.__tpRandomPullJustEndedAt) < 320) || isHeroForegroundTrailerModeActiveClient()) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          setHeroRubberBandOffsetClient(0);
          return;
        }
        if (performance.now() < heroBounceLockUntil) {
          heroTouchStartX = 0;
          heroTouchStartY = 0;
          heroTouchDraggingUp = false;
          return;
        }
        if (!heroTouchStartX || !ev.changedTouches || !ev.changedTouches[0]) return;
        const dx = ev.changedTouches[0].clientX - heroTouchStartX;
        const dy = heroTouchStartY ? (ev.changedTouches[0].clientY - heroTouchStartY) : 0;
        const dt = Math.max(16, performance.now() - (heroTouchStartTime || performance.now()));
        const avgVy = dy / dt;
        const vy = Math.abs(heroTouchInstantVy) > Math.abs(avgVy) ? heroTouchInstantVy : avgVy;
        const wasDraggingUp = heroTouchDraggingUp;
        heroTouchStartX = 0;
        heroTouchStartY = 0;
        heroTouchDraggingUp = false;
        setHeroRubberBandOffsetClient(0);
        const hintBtn = document.getElementById("heroScrollDownHintBtn");
        if (hintBtn) hintBtn.style.transform = "";
        if (dy <= -HERO_BOUNCE_LOCK_MIN_DIST && vy <= -HERO_BOUNCE_LOCK_VELOCITY && Math.abs(dy) > Math.abs(dx) * 1.15) {
          window.__tmaHandleHeroSwipe("up", { bounceLock: true });
          return;
        }
        // Angenehm sanfter Übergang: Ab 56px Zugweg ODER kurzem Flick (mind. 36px + vy <= -0.45) in den Katalog wechseln
        if ((dy <= -56 || (dy <= -36 && vy <= -0.45)) && Math.abs(dy) > Math.abs(dx) * 1.12) {
          window.__tmaHandleHeroSwipe("up");
          return;
        }
        if (wasDraggingUp) {
          animateHeroCatalogSnapScrollClient(0);
          return;
        }
        if (Math.abs(dx) > 40 && Math.abs(dx) >= Math.abs(dy)) {
          clearHeroDescTransientFocusClient();
          window.__tmaHandleHeroSwipe(dx < 0 ? "left" : "right");
          return;
        }
        // Kurzes Antippen (<14px Bewegung) auf den freien Hintergrund im Hauptslider -> Direkt im Hauptslider Trailer einblenden und Text ausblenden!
        if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 450 && Date.now() - lastHeroStageTapHandledAt > 420) {
          const el = resolveHeroEventTargetElementClient(ev.target);
          if (!el || !el.closest(".hero-foreground-stage-catcher")) {
            if (!isHeroInteractiveControlTargetClient(ev.target)) {
              lastHeroStageTapHandledAt = Date.now();
              enterHeroForegroundTrailerModeClient(ev, true);
            }
          }
        }
      }
      function onHeroTouchCancel() {
        const wasDraggingUp = heroTouchDraggingUp;
        heroTouchStartX = 0;
        heroTouchStartY = 0;
        heroTouchDraggingUp = false;
        setHeroRubberBandOffsetClient(0);
        const hintBtn = document.getElementById("heroScrollDownHintBtn");
        if (hintBtn) hintBtn.style.transform = "";
        if (wasDraggingUp && typeof animateHeroCatalogSnapScrollClient === "function") {
          animateHeroCatalogSnapScrollClient(0);
        }
      }

      function resolveHeroSlideBackdropUrlClient(item) {
        if (!item) return "";
        const isTvMode = Boolean(typeof document !== "undefined" && document.body && document.body.getAttribute("data-device") === "tv");
        const isCompactMobile = typeof window !== "undefined" && (window.innerWidth || 1024) <= 640;
        const bpSize = (isTvMode || isCompactMobile) ? "w780" : "w1280";
        const rawBp = typeof pickTmdbBackdropRawClient === "function"
          ? pickTmdbBackdropRawClient(item)
          : String(item.backdrop_path || item.backdrop || item.backdrop_url || "").trim();
        const rawP = typeof pickTmdbPosterRawClient === "function"
          ? pickTmdbPosterRawClient(item)
          : String(item.poster_path || item.poster || item.poster_url || item.external_poster_url || "").trim();
        if (typeof resolvePosterUrlClient === "function") {
          return resolvePosterUrlClient(rawBp || rawP, bpSize, rawP);
        }
        if (typeof resolveTmdbImageUrl === "function") {
          return resolveTmdbImageUrl(rawBp || rawP, bpSize) || resolveTmdbImageUrl(rawP, bpSize) || "";
        }
        return "";
      }

      function resolveHeroSlidePosterUrlClient(item, size) {
        if (!item) return "";
        const isTvMode = Boolean(typeof document !== "undefined" && document.body && document.body.getAttribute("data-device") === "tv");
        const isCompactMobile = typeof window !== "undefined" && (window.innerWidth || 1024) <= 640;
        let sz = size || "w342";
        if ((isTvMode || isCompactMobile) && sz === "w780") sz = "w500";
        const rawP = typeof pickTmdbPosterRawClient === "function"
          ? pickTmdbPosterRawClient(item)
          : String(item.poster_path || item.poster || item.poster_url || item.external_poster_url || "").trim();
        const rawBp = typeof pickTmdbBackdropRawClient === "function"
          ? pickTmdbBackdropRawClient(item)
          : String(item.backdrop_path || item.backdrop || item.backdrop_url || "").trim();
        if (typeof resolvePosterUrlClient === "function") {
          return resolvePosterUrlClient(rawP || rawBp, sz, rawBp);
        }
        if (typeof resolveTmdbImageUrl === "function") {
          return resolveTmdbImageUrl(rawP || rawBp, sz) || resolveTmdbImageUrl(rawBp, sz) || "";
        }
        return "";
      }

      function verifyAndSelfHealHeroStageCoverClient(hero, heroType, backdropUrl, posterUrl) {
        if (!hero || !hero.id || typeof requestServerCoverHealClient !== "function") return;
        const tc = heroType === "s" ? "s" : "m";
        const heroKey = tc + "_" + hero.id;
        const applyHealedToHero = (healedUrl) => {
          if (!healedUrl) return;
          const safeCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(healedUrl) : healedUrl;
          if (!safeCss) return;
          const curSlide = Array.isArray(state.heroSlides) ? state.heroSlides[state.heroIndex] : null;
          if (!curSlide || String(curSlide.id) !== String(hero.id) || resolveHeroSlideTypeCodeClient(curSlide) !== tc) return;
          const activeL = document.querySelector("#heroStageEl .hero-backdrop-layer.active-layer") || document.getElementById("heroBackdropLayerA");
          if (activeL) {
            activeL.style.setProperty("--hero-bg-landscape", "url('" + safeCss + "')");
            activeL.style.setProperty("--hero-bg-portrait", "url('" + safeCss + "')");
          }
          const ambiEl = document.getElementById("heroAmbilightEl");
          if (ambiEl) {
            ambiEl.style.setProperty("--hero-bg-landscape", "url('" + safeCss + "')");
            ambiEl.style.setProperty("--hero-bg-portrait", "url('" + safeCss + "')");
          }
        };
        const isOfflineZeroWorkerHeal = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        const hasLocalTmdbCoverHeal = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        const canCoverHealClient = !isOfflineZeroWorkerHeal || hasLocalTmdbCoverHeal;
        const title = String(hero.title || hero.name || "").trim();
        const year = String(hero.release_date || hero.first_air_date || "").slice(0, 4);
        const primaryUrl = backdropUrl || posterUrl;
        if (!primaryUrl) {
          if (!canCoverHealClient) return;
          requestServerCoverHealClient(tc, hero.id, { title, year, size: "w780", brokenUrl: "" }).then(applyHealedToHero);
          return;
        }
        if (!canCoverHealClient && (!posterUrl || posterUrl === primaryUrl)) return;
        if (!window._probedHeroCoverSet) window._probedHeroCoverSet = new Set();
        if (window._probedHeroCoverSet.has(heroKey + "|" + primaryUrl)) return;
        window._probedHeroCoverSet.add(heroKey + "|" + primaryUrl);
        if (window._probedHeroCoverSet.size > 100) window._probedHeroCoverSet.clear();
        const probe = new Image();
        probe.decoding = "async";
        probe.referrerPolicy = "no-referrer";
        probe.onerror = () => {
          if (posterUrl && posterUrl !== primaryUrl) {
            const fbProbe = new Image();
            fbProbe.decoding = "async";
            fbProbe.referrerPolicy = "no-referrer";
            fbProbe.onload = () => applyHealedToHero(posterUrl);
            fbProbe.onerror = () => {
              if (canCoverHealClient) {
                requestServerCoverHealClient(tc, hero.id, { title, year, size: "w780", brokenUrl: primaryUrl }).then(applyHealedToHero);
              }
            };
            fbProbe.src = posterUrl;
            return;
          }
          if (!isOfflineZeroWorkerHeal) {
            requestServerCoverHealClient(tc, hero.id, { title, year, size: "w780", brokenUrl: primaryUrl }).then(applyHealedToHero);
          }
        };
        probe.src = primaryUrl;
      }

      const heroAmbilightColorCache = new Map();

      function boostAmbilightRgbTriplet(r, g, b) {
        let nr = Math.max(0, Math.min(255, Math.round(r)));
        let ng = Math.max(0, Math.min(255, Math.round(g)));
        let nb = Math.max(0, Math.min(255, Math.round(b)));
        const maxC = Math.max(nr, ng, nb);
        const minC = Math.min(nr, ng, nb);
        // Falls der Bildbereich sehr dunkel ist, sanft aufhellen für leuchtendes Ambilight
        if (maxC < 95) {
          const lift = maxC > 8 ? (115 / maxC) : 2.2;
          nr = Math.min(255, Math.round(nr * lift + 18));
          ng = Math.min(255, Math.round(ng * lift + 22));
          nb = Math.min(255, Math.round(nb * lift + 30));
        }
        // Sättigung leicht anheben, damit das Ambilight lebendig wirkt
        const avg = (nr + ng + nb) / 3;
        if (maxC - minC < 45) {
          nr = Math.min(255, Math.max(0, Math.round(avg + (nr - avg) * 1.65)));
          ng = Math.min(255, Math.max(0, Math.round(avg + (ng - avg) * 1.65)));
          nb = Math.min(255, Math.max(0, Math.round(avg + (nb - avg) * 1.65)));
        }
        return nr + ", " + ng + ", " + nb;
      }

      let _lastAppliedBodyAmbiSig = "";
      let _heroAmbilightReqSeq = 0;
      let _heroAmbilightCanvas = null;
      let _heroAmbilightCtx = null;

      function getSharedAmbilightCtxClient(w, h) {
        if (!_heroAmbilightCanvas) {
          _heroAmbilightCanvas = document.createElement("canvas");
          _heroAmbilightCanvas.width = w;
          _heroAmbilightCanvas.height = h;
          _heroAmbilightCtx = _heroAmbilightCanvas.getContext("2d", { willReadFrequently: true });
        }
        return _heroAmbilightCtx;
      }

      let heroBannerInitAmbiTimer = null;
      let heroBannerInitTeaserTimer = null;

      function normalizeHeroAmbilightCacheKeyClient(backdropUrl) {
        if (!backdropUrl) return "";
        return String(backdropUrl).replace(/\\/t\\/p\\/(?:w1280|w780|original)\\//i, "/t/p/w300/");
      }

      function applyDynamicHeroAmbilightClient(backdropUrl, scope = "auto") {
        if (!backdropUrl) return;
        if (document.body && (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite")) return;
        const reqSeq = ++_heroAmbilightReqSeq;
        const sampleUrl = normalizeHeroAmbilightCacheKeyClient(backdropUrl);
        const setAmbiVarsIfChanged = (el, pal) => {
          if (!el || !el.style) return;
          if (el.style.getPropertyValue("--ambi-1") !== pal.c1) el.style.setProperty("--ambi-1", pal.c1);
          if (el.style.getPropertyValue("--ambi-2") !== pal.c2) el.style.setProperty("--ambi-2", pal.c2);
          if (el.style.getPropertyValue("--ambi-3") !== pal.c3) el.style.setProperty("--ambi-3", pal.c3);
        };
        const applyPalette = (pal) => {
          if (!pal) return;
          const detailStage = document.getElementById("detailHeroStageEl");
          const isHeroBlockedByDetail = scope === "hero" && Boolean(detailStage);
          const nextSig = pal.c1 + "|" + pal.c2 + "|" + pal.c3;
          if (document.body && !isHeroBlockedByDetail && _lastAppliedBodyAmbiSig !== nextSig) {
            _lastAppliedBodyAmbiSig = nextSig;
            setAmbiVarsIfChanged(document.body, pal);
          }
          if (scope !== "detail") {
            const target = document.getElementById("heroStageWrapEl") || document.querySelector(".hero-stage-wrap");
            if (target) {
              setAmbiVarsIfChanged(target, pal);
              target.classList.toggle("hero-bright-backdrop", Boolean(pal.isBrightLeft));
            }
          }
          if (scope !== "hero" && detailStage) {
            setAmbiVarsIfChanged(detailStage, pal);
            detailStage.classList.toggle("hero-bright-backdrop", Boolean(pal.isBrightLeft));
          }
        };
        if (heroAmbilightColorCache.has(sampleUrl)) {
          applyPalette(heroAmbilightColorCache.get(sampleUrl));
          return;
        }
        try {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.referrerPolicy = "no-referrer";
          img.decoding = "async";
          img.onload = function () {
            if (reqSeq !== _heroAmbilightReqSeq) return;
            try {
              const w = 24;
              const h = 14;
              const ctx = getSharedAmbilightCtxClient(w, h);
              if (!ctx) return;
              ctx.clearRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              const data = ctx.getImageData(0, 0, w, h).data;
              const sampleZone = (xStart, xEnd, yStart, yEnd) => {
                let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
                for (let y = yStart; y < yEnd; y++) {
                  for (let x = xStart; x < xEnd; x++) {
                    const idx = (y * w + x) * 4;
                    const r = data[idx];
                    const g = data[idx + 1];
                    const b = data[idx + 2];
                    const lum = (r + g + b) / 3;
                    const sat = Math.max(r, g, b) - Math.min(r, g, b);
                    const weight = 1 + (sat / 85) + (lum > 25 && lum < 235 ? 0.6 : 0.15);
                    rSum += r * weight;
                    gSum += g * weight;
                    bSum += b * weight;
                    weightSum += weight;
                  }
                }
                if (!weightSum) return "14, 165, 233";
                return boostAmbilightRgbTriplet(rSum / weightSum, gSum / weightSum, bSum / weightSum);
              };
              // Helligkeits-Messung im linken Textbereich (für extrem helle Szenen wie Interstellar-Eis)
              let leftLumSum = 0, leftLumCount = 0;
              for (let y = 3; y < 13; y++) {
                for (let x = 0; x < 11; x++) {
                  const idx = (y * w + x) * 4;
                  leftLumSum += (data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114);
                  leftLumCount++;
                }
              }
              const avgLeftLum = leftLumCount > 0 ? (leftLumSum / leftLumCount) : 60;
              const centerMain = sampleZone(5, 19, 1, 11);
              const centerAccent = sampleZone(6, 18, 2, 10);
              const palette = {
                c1: centerMain,
                c2: centerAccent,
                c3: centerMain,
                isBrightLeft: avgLeftLum > 136
              };
              if (typeof setLruMapEntryClient === "function") {
                setLruMapEntryClient(heroAmbilightColorCache, sampleUrl, palette, 120);
              } else {
                if (heroAmbilightColorCache.has(sampleUrl)) heroAmbilightColorCache.delete(sampleUrl);
                else if (heroAmbilightColorCache.size >= 120) {
                  const oldestAmbiKey = heroAmbilightColorCache.keys().next().value;
                  if (oldestAmbiKey !== undefined) heroAmbilightColorCache.delete(oldestAmbiKey);
                }
                heroAmbilightColorCache.set(sampleUrl, palette);
              }
              if (reqSeq === _heroAmbilightReqSeq) {
                applyPalette(palette);
              }
            } catch (_e) {}
          };
          img.src = sampleUrl;
        } catch (_err) {}
      }

      function selectHeroGenreFilter(genreId) {
        triggerTmaHapticClient("selection");
        const val = String(genreId || "all");
        const sel = document.getElementById("searchGenreSelect");
        if (sel) sel.value = val;
        onSearchGenreSelectChange(val);
      }

      function resolveHeroGenreItemsClient(hero, isMovie) {
        if (!hero) return [];
        const primaryMap = isMovie ? MOVIE_GENRES_CLIENT : SERIES_GENRES_CLIENT;
        const secondaryMap = isMovie ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
        const idToName = new Map();
        const nameToId = new Map();
        const addEntries = (obj) => {
          if (!obj || typeof obj !== "object") return;
          Object.entries(obj).forEach(([gName, gId]) => {
            idToName.set(String(gId), gName);
            nameToId.set(String(gName).toLowerCase(), String(gId));
          });
        };
        addEntries(secondaryMap);
        addEntries(primaryMap);
        addEntries(state.genres);

        const out = [];
        const seen = new Set();
        const rawList = Array.isArray(hero.genre_ids) && hero.genre_ids.length
          ? hero.genre_ids
          : (Array.isArray(hero.genres) ? hero.genres : []);

        for (const entry of rawList) {
          let gId = "";
          let gName = "";
          if (entry && typeof entry === "object") {
            gId = String(entry.id || "");
            gName = String(entry.name || "");
            if (!gName && gId && idToName.has(gId)) gName = idToName.get(gId);
            if (!gId && gName && nameToId.has(gName.toLowerCase())) gId = nameToId.get(gName.toLowerCase());
          } else if (typeof entry === "number" || (typeof entry === "string" && /^\\d+$/.test(entry.trim()))) {
            gId = String(entry).trim();
            gName = idToName.get(gId) || "";
          } else if (typeof entry === "string" && entry.trim()) {
            gName = entry.trim();
            gId = nameToId.get(gName.toLowerCase()) || "";
          }
          if (gName && !seen.has(gName.toLowerCase())) {
            seen.add(gName.toLowerCase());
            out.push({ id: gId, name: gName });
            if (out.length >= 3) break;
          }
        }
        return out;
      }

      function renderHeroMetaLineDomClient(metaEl, hero, isMovie, voteStr, yearStr) {
        if (!metaEl) return;
        const nodes = [];
        const addSep = () => nodes.push(tpElClient("span", { "class": "hero-meta-sep", text: "·" }));
        nodes.push(tpElClient("span", null, [
          tpElClient("span", { "class": "hero-meta-star", text: "★" }),
          " " + String(voteStr || "")
        ]));
        if (yearStr) {
          addSep();
          nodes.push(tpElClient("span", {
            "class": "hero-meta-year",
            title: "Alle Titel aus dem Jahr " + yearStr + " suchen",
            text: yearStr,
            onClick: () => runSearch(false, "(" + yearStr + ")")
          }));
        }
        addSep();
        nodes.push(tpElClient("span", { text: isMovie ? "Film" : "Serie" }));
        addSep();
        nodes.push(tpElClient("span", { "class": "hero-meta-hd", title: "Im Katalog in HD verfügbar", text: "HD" }));
        const isVipHeroMode = Boolean(state && state.settings && state.settings.onlyVipStreams && typeof isCurrentUserVip === "function" && isCurrentUserVip());
        const heroVipMeta = (isVipHeroMode && typeof formatVipAddedMetaClient === "function")
          ? formatVipAddedMetaClient(hero && hero.latest_stream_at, hero && hero.latest_episode_label)
          : null;
        if (heroVipMeta) {
          addSep();
          nodes.push(tpElClient("span", {
            "class": "hero-meta-vip-added",
            title: String(heroVipMeta.fullTitle || ""),
            text: String(heroVipMeta.shortLabel || "")
          }));
        }
        const genres = resolveHeroGenreItemsClient(hero, isMovie);
        if (genres.length) {
          addSep();
          const gWrap = tpElClient("span", { "class": "hero-meta-genres" });
          genres.forEach((g, idx) => {
            if (g.id) {
              gWrap.appendChild(tpElClient("span", {
                "class": "hero-meta-genre",
                title: "Nach Genre " + g.name + " filtern",
                text: String(g.name || ""),
                onClick: () => selectHeroGenreFilter(g.id)
              }));
            } else {
              gWrap.appendChild(tpElClient("span", { text: String(g.name || "") }));
            }
            if (idx < genres.length - 1) gWrap.appendChild(tpElClient("span", { text: ", " }));
          });
          nodes.push(gWrap);
        }
        metaEl.replaceChildren(...nodes);
      }

      function buildHeroMetaLineInnerHtml(hero, isMovie, voteStr, yearStr) {
        const genres = resolveHeroGenreItemsClient(hero, isMovie);
        const genresHtml = genres.length
          ? '<span class="hero-meta-sep">·</span><span class="hero-meta-genres">' +
              genres.map((g, idx) =>
                (g.id
                  ? '<span class="hero-meta-genre" onclick="selectHeroGenreFilter(\\'' + escJs(g.id) + '\\')" title="Nach Genre ' + esc(g.name) + ' filtern">' + esc(g.name) + '</span>'
                  : '<span>' + esc(g.name) + '</span>') +
                (idx < genres.length - 1 ? '<span>, </span>' : '')
              ).join("") +
            '</span>'
          : '';
        const isVipHeroMode = Boolean(state && state.settings && state.settings.onlyVipStreams && typeof isCurrentUserVip === "function" && isCurrentUserVip());
        const heroVipMeta = (isVipHeroMode && typeof formatVipAddedMetaClient === "function")
          ? formatVipAddedMetaClient(hero && hero.latest_stream_at, hero && hero.latest_episode_label)
          : null;
        const heroVipAddedHtml = heroVipMeta
          ? ('<span class="hero-meta-sep">·</span><span class="hero-meta-vip-added" title="' + esc(heroVipMeta.fullTitle) + '">' + esc(heroVipMeta.shortLabel) + '</span>')
          : '';
        return '<span><span class="hero-meta-star">★</span> ' + voteStr + '</span>' +
          (yearStr ? '<span class="hero-meta-sep">·</span><span class="hero-meta-year" onclick="runSearch(false,\\'(' + escJs(yearStr) + ')\\')" title="Alle Titel aus dem Jahr ' + esc(yearStr) + ' suchen">' + esc(yearStr) + '</span>' : '') +
          '<span class="hero-meta-sep">·</span><span>' + (isMovie ? 'Film' : 'Serie') + '</span>' +
          '<span class="hero-meta-sep">·</span><span class="hero-meta-hd" title="Im Katalog in HD verfügbar">HD</span>' +
          heroVipAddedHtml +
          genresHtml;
      }

      function syncHeroExpandedBodyClass() {
        if (!document.body) return;
        const isExp = Boolean(isHeroStageAvailableForCurrentViewClient());
        if (document.body.classList.contains("hero-slider-expanded") !== isExp) {
          document.body.classList.toggle("hero-slider-expanded", isExp);
        }
        const inFrontHero = typeof isUserInHeroSliderFront === "function" ? isUserInHeroSliderFront() : false;
        if (typeof isUserInHeroSliderFront === "function") {
          document.body.classList.toggle("in-hero-slider", inFrontHero);
        }
        if ((inFrontHero || (isExp && !document.body.classList.contains("hero-scrolled-past"))) && typeof syncCatalogFocusInfoBarClient === "function") {
          syncCatalogFocusInfoBarClient(null);
        }
        if (typeof syncSmartPageIndicatorDomClient === "function") {
          syncSmartPageIndicatorDomClient(false);
        }
      }

      const clientClearLogoCache = new Map();
      const clientDecodedClearLogoUrls = new Set();
      const clientClearLogoPreloadPromises = new Map();
      const clientClearLogoFetchPromises = new Map();

      function setClientClearLogoCacheEntry(key, val) {
        if (!key) return;
        const cleanVal = String(val || "");
        if (typeof setLruMapEntryClient === "function") {
          setLruMapEntryClient(clientClearLogoCache, key, cleanVal, 300);
          return;
        }
        if (clientClearLogoCache.has(key)) clientClearLogoCache.delete(key);
        else if (clientClearLogoCache.size >= 300) {
          const oldestLogoKey = clientClearLogoCache.keys().next().value;
          if (oldestLogoKey !== undefined) clientClearLogoCache.delete(oldestLogoKey);
        }
        clientClearLogoCache.set(key, cleanVal);
      }

      function markDecodedClearLogoUrlClient(logoUrl) {
        if (!logoUrl) return;
        if (clientDecodedClearLogoUrls.has(logoUrl)) {
          clientDecodedClearLogoUrls.delete(logoUrl);
        } else if (clientDecodedClearLogoUrls.size >= 200) {
          const oldestUrl = clientDecodedClearLogoUrls.values().next().value;
          if (oldestUrl !== undefined) clientDecodedClearLogoUrls.delete(oldestUrl);
        }
        clientDecodedClearLogoUrls.add(logoUrl);
      }

      (function hydratePersistedClearLogoCacheClient() {
        try {
          const raw = localStorage.getItem("tma_clearlogo_map_v1");
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            for (const [k, v] of Object.entries(parsed)) {
              if (k && typeof v === "string") {
                setClientClearLogoCacheEntry(k, v);
              }
            }
          }
        } catch (_e) {}
      })();

      let persistClearLogoTimer = null;
      function schedulePersistClearLogoCacheClient() {
        if (persistClearLogoTimer) return;
        persistClearLogoTimer = setTimeout(() => {
          persistClearLogoTimer = null;
          const writeClearLogoMap = () => {
            try {
              const entries = Array.from(clientClearLogoCache.entries()).slice(-300);
              const obj = {};
              for (const [k, v] of entries) {
                obj[k] = v;
              }
              localStorage.setItem("tma_clearlogo_map_v1", JSON.stringify(obj));
            } catch (_e) {}
          };
          if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
            window.requestIdleCallback(writeClearLogoMap, { timeout: 1500 });
          } else {
            writeClearLogoMap();
          }
        }, 450);
      }

      function resolveClearLogoUrlClient(logoPath) {
        const clean = String(logoPath || "").trim();
        if (!clean) return "";
        if (typeof resolveTmdbImageUrl === "function") {
          return resolveTmdbImageUrl(clean, "w500");
        }
        if (/[\\s"'()<>\\\\\\u0000-\\u001F\\u007F]/.test(clean) || clean.includes("..") || clean.includes("//")) return "";
        if (/^\\/?[A-Za-z0-9._/-]{3,240}$/.test(clean)) {
          return "https://image.tmdb.org/t/p/w500" + (clean.startsWith("/") ? clean : ("/" + clean));
        }
        return "";
      }

      function preloadClearLogoBitmapClient(logoPathOrUrl) {
        const logoUrl = resolveClearLogoUrlClient(logoPathOrUrl);
        if (!logoUrl) return Promise.resolve(false);
        if (clientDecodedClearLogoUrls.has(logoUrl)) return Promise.resolve(true);
        if (clientClearLogoPreloadPromises.has(logoUrl)) {
          return clientClearLogoPreloadPromises.get(logoUrl);
        }
        const p = new Promise((resolve) => {
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            clientClearLogoPreloadPromises.delete(logoUrl);
            if (ok) markDecodedClearLogoUrlClient(logoUrl);
            resolve(Boolean(ok));
          };
          const timer = setTimeout(() => finish(false), 3500);
          try {
            const img = new Image();
            img.decoding = "async";
            img.referrerPolicy = "no-referrer";
            img.onload = () => {
              clearTimeout(timer);
              if (typeof img.decode === "function") {
                img.decode().then(() => finish(true)).catch(() => finish(true));
              } else {
                finish(true);
              }
            };
            img.onerror = () => {
              clearTimeout(timer);
              finish(false);
            };
            img.src = logoUrl;
          } catch (_err) {
            clearTimeout(timer);
            finish(false);
          }
        });
        clientClearLogoPreloadPromises.set(logoUrl, p);
        return p;
      }

      function onClearLogoImgLoadSuccessClient(imgEl) {
        if (!imgEl) return;
        const src = String(imgEl.getAttribute("src") || imgEl.src || "").trim();
        if (src) markDecodedClearLogoUrlClient(src);
        const wrap = imgEl.closest ? imgEl.closest(".cinema-clear-logo-wrap") : imgEl.parentElement;
        if (wrap) {
          wrap.classList.remove("is-logo-loading");
          wrap.classList.add("is-logo-ready");
          const fb = wrap.querySelector(".cinema-clear-logo-fallback-title");
          if (fb) fb.style.setProperty("display", "none", "important");
        }
      }

      function onClearLogoImgErrorClient(imgEl) {
        if (!imgEl || !imgEl.parentElement) return;
        const altRawText = String(imgEl.getAttribute("alt") || "Titel");
        const wrap = imgEl.closest ? imgEl.closest(".cinema-clear-logo-wrap") : imgEl.parentElement;
        if (wrap) {
          const isInsideHeroTitle = Boolean(wrap.closest && wrap.closest("#heroTitleBoxEl"));
          const fb = wrap.querySelector(".cinema-clear-logo-fallback-title");
          if (fb) {
            try { imgEl.remove(); } catch (_e) { if (imgEl.parentNode) imgEl.parentNode.removeChild(imgEl); }
            wrap.classList.remove("is-logo-loading", "is-logo-ready");
            fb.style.removeProperty("display");
            if (isInsideHeroTitle && !document.getElementById("heroTitleMarqueeWrap")) {
              fb.id = "heroTitleMarqueeWrap";
              const txtSpan = fb.querySelector(".hero-title-text");
              if (txtSpan && !document.getElementById("heroTitleTextEl")) {
                txtSpan.id = "heroTitleTextEl";
              }
            }
            if (typeof window.refreshModalAndEpisodeMarquees === "function") {
              window.refreshModalAndEpisodeMarquees(wrap);
            }
          } else {
            const clickAttr = wrap.getAttribute("onclick");
            const titleAttr = wrap.getAttribute("title");
            const styleAttr = wrap.getAttribute("style");
            const parentEl = wrap.parentElement;
            const newWrap = tpElClient("div", {
              id: isInsideHeroTitle ? "heroTitleMarqueeWrap" : null,
              "class": "inline-marquee-wrap",
              "data-marquee-always": "1",
              onclick: clickAttr || null,
              title: titleAttr || null,
              style: styleAttr || null
            }, [
              tpElClient("span", {
                id: isInsideHeroTitle ? "heroTitleTextEl" : null,
                "class": "inline-marquee-text hero-title-text",
                text: altRawText
              })
            ]);
            wrap.replaceWith(newWrap);
            if (parentEl && typeof window.refreshModalAndEpisodeMarquees === "function") {
              window.refreshModalAndEpisodeMarquees(parentEl);
            }
          }
        }
      }

      function renderHeroTitleOrLogoDomClient(targetEl, titleRaw, logoPath) {
        if (!targetEl) return;
        const cleanTitle = String(titleRaw || "Titel");
        const logoUrl = resolveClearLogoUrlClient(logoPath);
        if (logoUrl) {
          const isReady = clientDecodedClearLogoUrls.has(logoUrl);
          const fbWrap = tpElClient("div", {
            "class": "cinema-clear-logo-fallback-title inline-marquee-wrap",
            "data-marquee-always": "1"
          }, [
            tpElClient("span", { "class": "inline-marquee-text hero-title-text", text: cleanTitle })
          ]);
          if (isReady) fbWrap.style.setProperty("display", "none", "important");
          const img = tpElClient("img", {
            "class": "cinema-clear-logo",
            src: logoUrl,
            alt: cleanTitle,
            decoding: "async",
            referrerpolicy: "no-referrer",
            draggable: "false"
          });
          img.addEventListener("load", () => onClearLogoImgLoadSuccessClient(img));
          img.addEventListener("error", () => onClearLogoImgErrorClient(img));
          targetEl.replaceChildren(
            tpElClient("div", {
              "class": "cinema-clear-logo-wrap " + (isReady ? "is-logo-ready" : "is-logo-loading")
            }, [fbWrap, img])
          );
          return;
        }
        targetEl.replaceChildren(
          tpElClient("div", {
            id: "heroTitleMarqueeWrap",
            "class": "inline-marquee-wrap",
            "data-marquee-always": "1"
          }, [
            tpElClient("span", { id: "heroTitleTextEl", "class": "inline-marquee-text hero-title-text", text: cleanTitle })
          ])
        );
      }

      function buildHeroTitleOrLogoInnerHtmlClient(titleRaw, logoPath, clickAttr = "") {
        const safeTitle = esc(String(titleRaw || "Titel"));
        const logoUrl = resolveClearLogoUrlClient(logoPath);
        const clickProp = clickAttr ? (' onclick="' + clickAttr + '" style="cursor:pointer" title="Nach „' + safeTitle + '“ suchen"') : '';
        if (logoUrl) {
          const isReady = clientDecodedClearLogoUrls.has(logoUrl);
          return '<div class="cinema-clear-logo-wrap ' + (isReady ? 'is-logo-ready' : 'is-logo-loading') + '"' + clickProp + '>' +
            '<div class="cinema-clear-logo-fallback-title inline-marquee-wrap" data-marquee-always="1"' + (isReady ? ' style="display:none !important"' : '') + '>' +
              '<span class="inline-marquee-text hero-title-text">' + safeTitle + '</span>' +
            '</div>' +
            '<img class="cinema-clear-logo" src="' + esc(logoUrl) + '" alt="' + safeTitle + '" decoding="async" referrerpolicy="no-referrer" draggable="false" onload="onClearLogoImgLoadSuccessClient(this)" onerror="onClearLogoImgErrorClient(this)" />' +
          '</div>';
        }
        return '<div id="heroTitleMarqueeWrap" class="inline-marquee-wrap" data-marquee-always="1"' + clickProp + '>' +
          '<span id="heroTitleTextEl" class="inline-marquee-text hero-title-text">' + safeTitle + '</span>' +
        '</div>';
      }

      async function ensureHeroSlideClearLogoClient(hero, heroType) {
        if (!hero || !hero.id || Number(hero.id) >= 8000000) return "";
        const normType = heroType === "s" ? "s" : "m";
        const key = normType + "_" + Number(hero.id);
        let lp = String(hero.logo_path || "").trim();
        if (!lp && clientClearLogoCache.has(key)) {
          lp = String(clientClearLogoCache.get(key) || "").trim();
          hero.logo_path = lp;
        }
        if (lp) {
          setClientClearLogoCacheEntry(key, lp);
          const ready = await preloadClearLogoBitmapClient(lp);
          if (ready) {
            const activeHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
            if (activeHero && String(activeHero.id) === String(hero.id) && resolveHeroSlideTypeCodeClient(activeHero) === normType) {
              const heroTitleBox = document.getElementById("heroTitleBoxEl");
              if (heroTitleBox) {
                renderHeroTitleOrLogoDomClient(heroTitleBox, hero.title || hero.name || "", lp);
              }
            }
          }
          return lp;
        }
        if (clientClearLogoCache.has(key)) {
          return "";
        }
        if (clientClearLogoFetchPromises.has(key)) {
          return clientClearLogoFetchPromises.get(key);
        }
        const isOfflineZeroWorkerLogo = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient())
        );
        const isV1OnlyModeLogo = Boolean(state && (state.isSearchMode ? state._v1OnlySearchMode : state._v1OnlyDiscoverMode));
        const hasLocalTmdbLogo = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        if ((isOfflineZeroWorkerLogo || isV1OnlyModeLogo) && !hasLocalTmdbLogo) {
          return "";
        }
        const isHeroEffHiddenSingleLogo = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        if (isHeroEffHiddenSingleLogo || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog)) {
          return "";
        }
        const fetchPromise = (async () => {
          try {
            let r = null;
            if ((isOfflineZeroWorkerLogo || isV1OnlyModeLogo) && hasLocalTmdbLogo && typeof fetchLocalTmdbLogoFallbackClient === "function") {
              r = await fetchLocalTmdbLogoFallbackClient(normType, hero.id);
            } else {
              try {
                r = await apiFetchJson(API_BASE + "/logo?type=" + encodeURIComponent(normType) + "&id=" + encodeURIComponent(hero.id));
              } catch (_workerLogoErr) {
                r = null;
              }
              if ((!r || r.ok === false || r.transient) && hasLocalTmdbLogo && typeof fetchLocalTmdbLogoFallbackClient === "function") {
                r = await fetchLocalTmdbLogoFallbackClient(normType, hero.id);
              }
            }
            if (!r || r.ok === false || r.transient) {
              return "";
            }
            const fetchedLp = String(r.logo_path || "").trim();
            setClientClearLogoCacheEntry(key, fetchedLp);
            schedulePersistClearLogoCacheClient();
            hero.logo_path = fetchedLp;
            if (!fetchedLp) return "";
            // Zuerst das PNG-Bild komplett im Browser-RAM vorladen & dekodieren, BEVOR das Text-Logo im Slider ersetzt wird (0ms leeres Feld!)
            const ready = await preloadClearLogoBitmapClient(fetchedLp);
            if (!ready) return "";
            const activeHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
            if (activeHero && String(activeHero.id) === String(hero.id) && resolveHeroSlideTypeCodeClient(activeHero) === normType) {
              const heroTitleBox = document.getElementById("heroTitleBoxEl");
              if (heroTitleBox) {
                renderHeroTitleOrLogoDomClient(heroTitleBox, hero.title || hero.name || "", fetchedLp);
              }
            }
            return fetchedLp;
          } catch (_e) {
            return "";
          } finally {
            clientClearLogoFetchPromises.delete(key);
          }
        })();
        clientClearLogoFetchPromises.set(key, fetchPromise);
        return fetchPromise;
      }

      function prewarmAllHeroSlidesClearLogosClient() {
        if (!Array.isArray(state.heroSlides) || state.heroSlides.length === 0) return;
        const isHeroEffHiddenLogo = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        if (isHeroEffHiddenLogo || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog)) return;
        const missingKeys = [];
        const slideByKey = new Map();
        state.heroSlides.forEach((sl) => {
          if (!sl || !sl.id || Number(sl.id) >= 8000000) return;
          const slType = resolveHeroSlideTypeCodeClient(sl);
          const key = slType + "_" + Number(sl.id);
          slideByKey.set(key, sl);
          const existingLp = String(sl.logo_path || "").trim() || (clientClearLogoCache.has(key) ? String(clientClearLogoCache.get(key) || "").trim() : "");
          if (existingLp) {
            sl.logo_path = existingLp;
            setClientClearLogoCacheEntry(key, existingLp);
            preloadClearLogoBitmapClient(existingLp);
          } else if (!clientClearLogoCache.has(key) && !clientClearLogoFetchPromises.has(key)) {
            missingKeys.push(key);
          }
        });
        const isOfflineOrV1Logos = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient()) ||
          (state && (state.isSearchMode ? state._v1OnlySearchMode : state._v1OnlyDiscoverMode))
        );
        const hasLocalTmdbLogos = Boolean(
          typeof hasLocalTmdbApiKeyClient === "function" &&
          hasLocalTmdbApiKeyClient() &&
          typeof fetchLocalTmdbLogoFallbackClient === "function"
        );
        if (isOfflineOrV1Logos && !hasLocalTmdbLogos) return;
        const uniqMissing = Array.from(new Set(missingKeys)).slice(0, isOfflineOrV1Logos ? 4 : 8).sort();
        if (uniqMissing.length === 0) return;

        const applyPrewarmedLogoEntry = (key, fetchedLp) => {
          setClientClearLogoCacheEntry(key, fetchedLp);
          const sl = slideByKey.get(key);
          if (sl) sl.logo_path = fetchedLp;
          if (fetchedLp) {
            const keyType = String(key || "").startsWith("s_") ? "s" : "m";
            preloadClearLogoBitmapClient(fetchedLp).then((ready) => {
              if (!ready || !sl) return;
              const curActive = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
              if (curActive && String(curActive.id) === String(sl.id) && resolveHeroSlideTypeCodeClient(curActive) === keyType) {
                const heroTitleBox = document.getElementById("heroTitleBoxEl");
                if (heroTitleBox) {
                  renderHeroTitleOrLogoDomClient(heroTitleBox, sl.title || sl.name || "", fetchedLp);
                }
              }
            });
          }
        };

        const fetchMissingLogosViaLocalTmdb = async (keysToFetch) => {
          if (!hasLocalTmdbLogos) return {};
          const limited = keysToFetch.slice(0, 4);
          const logosMap = {};
          let cacheDirty = false;
          await Promise.all(limited.map(async (key) => {
            const parts = String(key || "").split("_");
            const kType = parts[0] === "s" ? "s" : "m";
            const kId = Number(parts[1] || 0);
            if (!Number.isInteger(kId) || kId <= 0) return;
            try {
              const localRes = await fetchLocalTmdbLogoFallbackClient(kType, kId);
              if (localRes && localRes.ok !== false) {
                const fetchedLp = String(localRes.logo_path || "").trim();
                logosMap[key] = fetchedLp;
                applyPrewarmedLogoEntry(key, fetchedLp);
                cacheDirty = true;
              }
            } catch (_localLogoErr) {}
          }));
          if (cacheDirty) schedulePersistClearLogoCacheClient();
          return logosMap;
        };

        // 1 einziger gebündelter Batch-Call (/api/tma/logos) statt 6 separater /api/tma/logo Requests — mit direktem Local-TMDB-Fallback!
        const batchPromise = (async () => {
          try {
            if (isOfflineOrV1Logos) {
              return await fetchMissingLogosViaLocalTmdb(uniqMissing);
            }
            const res = await apiFetchJson(API_BASE + "/logos?items=" + encodeURIComponent(uniqMissing.join(",")));
            if (!res || res.ok === false || !res.logos || typeof res.logos !== "object") {
              if (hasLocalTmdbLogos) {
                return await fetchMissingLogosViaLocalTmdb(uniqMissing);
              }
              return {};
            }
            const logosMap = res.logos;
            let cacheDirty = false;
            for (const key of uniqMissing) {
              if (!Object.prototype.hasOwnProperty.call(logosMap, key)) continue;
              const fetchedLp = String(logosMap[key] || "").trim();
              applyPrewarmedLogoEntry(key, fetchedLp);
              cacheDirty = true;
            }
            if (cacheDirty) schedulePersistClearLogoCacheClient();
            return logosMap;
          } catch (_e) {
            if (hasLocalTmdbLogos) {
              return await fetchMissingLogosViaLocalTmdb(uniqMissing);
            }
            return {};
          } finally {
            for (const key of uniqMissing) {
              clientClearLogoFetchPromises.delete(key);
            }
          }
        })();
        for (const key of uniqMissing) {
          clientClearLogoFetchPromises.set(key, batchPromise.then(m => String((m && m[key]) || "")));
        }
      }

      // Gemeinsame, wiederverwendbare Stage-Beschreibungsbox für Hero-Slider, Such-Hero & Detailseite (Single Source of Truth)
      function buildUnifiedStageDescriptionBoxHtmlClient(opts) {
        const boxId = String(opts?.boxId || "heroDescEl");
        const textId = String(opts?.textId || "heroDescTextEl");
        const translateBtnId = String(opts?.translateBtnId || "heroDescTranslateBtn");
        const translateTargetKey = String(opts?.translateTargetKey || "activeDetails");
        const overviewText = String(opts?.overviewText || "").trim();
        const rawOrigOverview = String(opts?.rawOrigOverview || "").trim();
        const showTransBtn = typeof isLikelyEnglishOverviewClient === "function" && isLikelyEnglishOverviewClient(rawOrigOverview);
        const isTranslated = Boolean(opts?.isTranslated);
        const alwaysRenderBtn = Boolean(opts?.alwaysRenderTranslateBtn);
        const transBtnHtml = (alwaysRenderBtn || showTransBtn)
          ? '<button type="button" id="' + esc(translateBtnId) + '" class="desc-translate-btn' + (isTranslated ? ' is-translated' : '') + '"' +
              (alwaysRenderBtn ? (' style="display:' + (showTransBtn ? 'inline-flex' : 'none') + '"') : '') +
              ' onclick="translateOverviewTextClient(event,\\'' + escJs(translateTargetKey) + '\\',\\'' + escJs(boxId) + '\\',\\'' + escJs(textId) + '\\',\\'' + escJs(translateBtnId) + '\\')" title="Englische Beschreibung direkt auf Deutsch übersetzen">' +
              (isTranslated ? '🇬🇧 Original anzeigen' : '🌐 Auf Deutsch übersetzen') +
            '</button>'
          : '';
        return '<div id="' + esc(boxId) + '" class="hero-desc expandable-desc-box" tabindex="0" role="button" aria-expanded="false" onclick="toggleExpandableDescriptionClient(event,\\'' + escJs(boxId) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();toggleExpandableDescriptionClient(event,\\'' + escJs(boxId) + '\\');}">' +
          '<div id="' + esc(textId) + '" class="expandable-desc-scroll" data-orig-overview="' + esc(rawOrigOverview) + '">' + esc(overviewText) + '</div>' +
          '<div class="desc-actions-row">' +
            '<span class="desc-expand-hint">▾ Mehr lesen</span>' +
            transBtnHtml +
          '</div>' +
        '</div>';
      }

      function getHeroStageKickerTextClient() {
        if (state.isSearchMode && state.searchQuery) {
          return 'SUCH-HIGHLIGHT · „' + String(state.searchQuery).trim() + '“';
        }
        return "HIGHLIGHT DIESE WOCHE";
      }

      function buildHeroBannerInnerHtml() {
        syncHeroExpandedBodyClass();
        syncHeroSearchPlaceholderAndToggleBtnClient();
        if (!Array.isArray(state.heroSlides) || !state.heroSlides.length) return "";
        if (state.isSearchMode && (!Array.isArray(state.items) || state.items.length < 2)) return "";
        const hero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        if (!hero) return "";
        const heroType = resolveHeroSlideTypeCodeClient(hero);
        const isMovie = heroType === "m";
        const yearStr = (hero.release_date || hero.first_air_date || "").slice(0, 4);
        const voteStr = hero.vote_average ? hero.vote_average.toFixed(1) : "–";
        const heroTitleRaw = String(hero.title || hero.name || "");
        const heroTitleSafe = esc(heroTitleRaw);
        const heroPosterSafe = esc(hero.poster_path || hero.external_poster_url || hero.poster || "");
        const isTvDeviceHeroInit = Boolean(document.body && document.body.dataset && document.body.dataset.device === "tv");
        const skipAmbilightHeroInit = isTvDeviceHeroInit || Boolean(document.body && document.body.dataset && document.body.dataset.perf === "lite");
        const isDesktopLandscapeHeroInit = isTvDeviceHeroInit || ((window.innerWidth || 1024) >= 1024 && (window.innerWidth || 1024) >= (window.innerHeight || 768));
        const backdropUrl = resolveHeroSlideBackdropUrlClient(hero);
        const hasRealBackdropInit = Boolean(
          typeof pickTmdbBackdropRawClient === "function"
            ? pickTmdbBackdropRawClient(hero)
            : String(hero.backdrop_path || hero.backdrop || hero.backdrop_url || "").trim()
        );
        const posterUrl = (isDesktopLandscapeHeroInit && hasRealBackdropInit && backdropUrl) ? "" : (resolveHeroSlidePosterUrlClient(hero, "w780") || backdropUrl);
        const heroCardKey = heroType + "_" + hero.id;
        const isHeroSaved = typeof isMediaSavedInWatchlistClient === "function"
          ? isMediaSavedInWatchlistClient(heroType, hero.id)
          : (typeof savedKeysSet !== "undefined" && savedKeysSet.has(heroCardKey));
        const isHeroEffHiddenBuild = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        const isHeroCollapsedInit = Boolean(isHeroEffHiddenBuild || heroCurtainScrolledToCatalog);
        const ambiCacheKey = normalizeHeroAmbilightCacheKeyClient(backdropUrl);
        const cachedAmbi = (!skipAmbilightHeroInit && ambiCacheKey && heroAmbilightColorCache.has(ambiCacheKey))
          ? heroAmbilightColorCache.get(ambiCacheKey)
          : null;
        if (heroBannerInitAmbiTimer) {
          clearTimeout(heroBannerInitAmbiTimer);
          heroBannerInitAmbiTimer = null;
        }
        if (heroBannerInitTeaserTimer) {
          clearTimeout(heroBannerInitTeaserTimer);
          heroBannerInitTeaserTimer = null;
        }
        if (!skipAmbilightHeroInit) {
          if (!isHeroCollapsedInit && backdropUrl && !cachedAmbi) {
            heroBannerInitAmbiTimer = setTimeout(() => {
              heroBannerInitAmbiTimer = null;
              const isHiddenStill = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
              if (isHiddenStill || heroCurtainScrolledToCatalog) return;
              applyDynamicHeroAmbilightClient(backdropUrl, "hero");
            }, 25);
          } else if (cachedAmbi && document.body && !document.getElementById("detailHeroStageEl")) {
            document.body.style.setProperty("--ambi-1", cachedAmbi.c1);
            document.body.style.setProperty("--ambi-2", cachedAmbi.c2);
            document.body.style.setProperty("--ambi-3", cachedAmbi.c3);
          }
        }
        const ambiStyleVars = (!skipAmbilightHeroInit && cachedAmbi)
          ? ('--ambi-1:' + cachedAmbi.c1 + ';--ambi-2:' + cachedAmbi.c2 + ';--ambi-3:' + cachedAmbi.c3 + ';')
          : '';
        const posterFallbackClass = hasRealBackdropInit ? "" : " is-poster-fallback";
        const brightClass = (!skipAmbilightHeroInit && cachedAmbi && cachedAmbi.isBrightLeft) ? ' hero-bright-backdrop' : '';
        const collapsedClass = isHeroCollapsedInit ? ' is-collapsed' : '';
        const safeHeroLandCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(backdropUrl) : "";
        const safeHeroPortCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(posterUrl) : "";
        const layerAStyle = (safeHeroLandCss ? ("--hero-bg-landscape:url('" + esc(safeHeroLandCss) + "');") : "--hero-bg-landscape:none;") +
          (safeHeroPortCss ? ("--hero-bg-portrait:url('" + esc(safeHeroPortCss) + "');") : "--hero-bg-portrait:none;");

        const thumbsNavHtml = state.heroSlides.length > 1
          ? '<div class="hero-dots-nav">' +
              '<button type="button" id="heroPrevArrowBtn" class="hero-circle-arrow" onclick="setHeroSlideIndex(' + (state.heroIndex - 1) + ')" title="Vorheriges Highlight (Pfeiltaste Links)" aria-label="Vorheriges Highlight"><svg class="ui-ico" style="width:15px;height:15px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>' +
              '<div class="hero-dots-track">' +
                state.heroSlides.map((sl, i) => {
                  const slTitle = String(sl.title || sl.name || "");
                  const isAct = i === state.heroIndex;
                  return '<button type="button" class="hero-dot ' + (isAct ? 'active' : '') + '" data-hero-card="' + i + '" onclick="selectHeroSlideCard(' + i + ')" aria-label="Highlight ' + (i + 1) + ': ' + esc(slTitle) + '" title="' + (i + 1) + '. ' + esc(slTitle) + '">' +
                    '<div class="hero-thumb-progress"><div class="hero-thumb-progress-fill"></div></div>' +
                  '</button>';
                }).join("") +
              '</div>' +
              '<button type="button" id="heroNextArrowBtn" class="hero-circle-arrow" onclick="setHeroSlideIndex(' + (state.heroIndex + 1) + ')" title="Nächstes Highlight (Pfeiltaste Rechts)" aria-label="Nächstes Highlight"><svg class="ui-ico" style="width:15px;height:15px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>' +
            '</div>'
          : '';

        if (!isHeroCollapsedInit) {
          const lcpHeroUrl = isDesktopLandscapeHeroInit ? (backdropUrl || posterUrl) : (posterUrl || backdropUrl);
          const lcpHeroStr = String(lcpHeroUrl || "").trim();
          if ((lcpHeroStr.startsWith("https://") || lcpHeroStr.startsWith("http://")) && typeof document !== "undefined" && document.head && window.__tpLastHeroPreloadUrl !== lcpHeroStr) {
            try {
              window.__tpLastHeroPreloadUrl = lcpHeroStr;
              let preloadLink = document.getElementById("tpHeroLcpPreloadLink");
              if (!preloadLink) {
                preloadLink = document.createElement("link");
                preloadLink.id = "tpHeroLcpPreloadLink";
                preloadLink.rel = "preload";
                preloadLink.as = "image";
                preloadLink.setAttribute("fetchpriority", "high");
                preloadLink.setAttribute("referrerpolicy", "no-referrer");
                preloadLink.href = lcpHeroStr;
                document.head.appendChild(preloadLink);
              } else {
                preloadLink.href = lcpHeroStr;
              }
            } catch (_preErr) {}
          }
          if (typeof scheduleHeroNextSlideImagePreloadClient === "function") {
            scheduleHeroNextSlideImagePreloadClient();
          }
          requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient());
          setTimeout(() => {
            const heroDescNow = document.getElementById("heroDescEl");
            if (heroDescNow) syncExpandableDescriptionsOverflowClient(heroDescNow);
          }, 160);
          if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
            document.fonts.ready.then(() => {
              const heroDescNow = document.getElementById("heroDescEl");
              if (heroDescNow) syncExpandableDescriptionsOverflowClient(heroDescNow);
            }).catch(() => {});
          }
          const scheduledHeroId = String(hero.id);
          const scheduledHeroType = heroType;
          heroBannerInitTeaserTimer = setTimeout(() => {
            heroBannerInitTeaserTimer = null;
            const isHiddenStill = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
            if (isHiddenStill || heroCurtainScrolledToCatalog) return;
            const curActive = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
            if (!curActive || String(curActive.id) !== scheduledHeroId || resolveHeroSlideTypeCodeClient(curActive) !== scheduledHeroType) return;
            if (!skipAmbilightHeroInit || Boolean(typeof trailerPreviewEnabled !== "undefined" && trailerPreviewEnabled)) {
              scheduleHeroBackgroundVideoTeaserClient(false);
            }
            verifyAndSelfHealHeroStageCoverClient(curActive, scheduledHeroType, backdropUrl, posterUrl);
          }, skipAmbilightHeroInit ? 140 : 60);
        }

        const ambilightLayersHtml = skipAmbilightHeroInit
          ? ''
          : ('<div id="heroAmbilightEl" class="hero-ambilight-glow" style="' + layerAStyle + '"></div>' +
             '<div id="heroAmbilightBeamsEl" class="hero-ambilight-beams"></div>');

        return '<div id="heroCurtainShell" class="hero-curtain-shell' + collapsedClass + '">' +
          '<div class="hero-curtain-inner">' +
            '<div id="heroStageWrapEl" class="hero-stage-wrap' + brightClass + '" style="' + ambiStyleVars + '">' +
              ambilightLayersHtml +
              '<div id="heroStageEl" class="hero" onmouseenter="setHeroPointerHover(true)" onmouseleave="setHeroPointerHover(false)" onmousedown="onHeroMouseDown(event)" ontouchstart="onHeroTouchStart(event)" ontouchmove="onHeroTouchMove(event)" ontouchend="onHeroTouchEnd(event)" ontouchcancel="onHeroTouchCancel()">' +
                '<div id="heroBackdropLayerA" class="hero-backdrop-layer active-layer' + posterFallbackClass + '" style="' + layerAStyle + '"></div>' +
                '<div id="heroBackdropLayerB" class="hero-backdrop-layer" style="--hero-bg-landscape:none;--hero-bg-portrait:none"></div>' +
                '<div id="heroBgVideoLayer" class="detail-bg-video-layer hero-bg-video-layer"></div>' +
                '<div class="hero-scrim-layer"></div>' +
                '<div id="heroScrollDimOverlay" class="hero-scroll-dim-overlay"></div>' +
                '<div class="hero-inner">' +
                  '<div class="hero-widescreen-body">' +
                    '<div id="heroContentEl" class="hero-content">' +
                      '<div id="heroKickerEl" class="hero-kicker">' + esc(getHeroStageKickerTextClient()) + '</div>' +
                      '<div id="heroTitleBoxEl" class="hero-title">' +
                        buildHeroTitleOrLogoInnerHtmlClient(heroTitleRaw, hero.logo_path || clientClearLogoCache.get(heroCardKey) || "") +
                      '</div>' +
                      '<div id="heroMetaCleanEl" class="hero-meta-clean">' +
                        buildHeroMetaLineInnerHtml(hero, isMovie, voteStr, yearStr) +
                      '</div>' +
                      buildUnifiedStageDescriptionBoxHtmlClient({
                        boxId: "heroDescEl",
                        textId: "heroDescTextEl",
                        translateBtnId: "heroDescTranslateBtn",
                        translateTargetKey: heroCardKey,
                        overviewText: resolveHeroOverviewTextClient(hero, isMovie),
                        rawOrigOverview: String(hero._originalOverviewEn || hero.overview || "").trim(),
                        isTranslated: Boolean(hero._showTranslatedOverviewDe && hero._translatedOverviewDe),
                        alwaysRenderTranslateBtn: true
                      }) +
                      '<div id="heroActionsBox" class="hero-actions-box ' + (state.heroActionsEngaged ? 'engaged' : '') + '">' +
                        (function() {
                          const v1HeroInfo = typeof resolveHeroSlideV1PlayInfoClient === "function"
                            ? resolveHeroSlideV1PlayInfoClient(hero, heroType)
                            : null;
                          const hasV1HeroPlay = Boolean(v1HeroInfo);
                          const heroPlayLabel = hasV1HeroPlay ? v1HeroInfo.label : "Abspielen";
                          const heroPlayShortLabel = hasV1HeroPlay ? (v1HeroInfo.shortLabel || v1HeroInfo.label) : "Abspielen";
                          const heroPlayTitle = hasV1HeroPlay ? v1HeroInfo.tooltip : "Direkt abspielen";
                          const trailerBtnCls = hasV1HeroPlay ? "hero-btn-info hero-action-btn act-btn-primary-pair" : "hero-btn-play hero-action-btn act-btn-primary-pair";
                          const trailerIconHtml = hasV1HeroPlay
                            ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>'
                            : '<svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg>';
                          const heroTrailerStatusAttr = hero._trailerChecked
                            ? (hero._hasEmbeddableTrailer ? "available" : "youtube-fallback")
                            : "checking";
                          const heroTrailerTitleAttr = heroTrailerStatusAttr === "youtube-fallback"
                            ? "Trailer auf YouTube / SmartTube suchen"
                            : "Trailer direkt im Hauptslider einblenden";
                          return '<button type="button" id="heroBtnPlay" class="hero-btn-play hero-action-btn act-btn-primary-pair" data-full-label="' + esc(heroPlayLabel) + '" data-short-label="' + esc(heroPlayShortLabel) + '"' + (hasV1HeroPlay ? '' : ' style="display:none"') + ' onclick="triggerHeroSlidePrimaryPlayClient(event)" title="' + esc(heroPlayTitle) + '" aria-label="' + esc(heroPlayLabel) + '"><svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg><span class="act-btn-label">' + esc(heroPlayLabel) + '</span></button>' +
                            '<button type="button" id="heroBtnTrailer" class="' + trailerBtnCls + '" data-trailer-status="' + heroTrailerStatusAttr + '" onclick="enterHeroForegroundTrailerModeClient(event,false)" title="' + heroTrailerTitleAttr + '" aria-label="Trailer">' + trailerIconHtml + '<span class="act-btn-label">Trailer</span></button>';
                        })() +
                        '<button type="button" id="heroBtnDetails" class="hero-btn-info hero-action-btn act-btn-secondary" onclick="openDetails(\\''+ heroType +'\\',' + hero.id + ')" title="Details &amp; Besetzung öffnen" aria-label="Details"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg><span class="act-btn-label">Details</span></button>' +
                        '<button type="button" id="heroBtnWishlist" class="hero-btn-wishlist hero-action-btn act-btn-secondary ' + (isHeroSaved ? 'saved' : '') + '" data-hero-wl-key="' + heroCardKey + '" onclick="quickToggleCardWishlist(event,\\'' + heroType + '\\',' + hero.id + ')" title="' + (isHeroSaved ? 'Aus deiner Merkliste entfernen' : 'Direkt in deiner Merkliste speichern') + '" aria-label="' + (isHeroSaved ? 'Gespeichert' : 'Speichern') + '">' + (isHeroSaved ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span class="act-btn-label">Gespeichert</span>' : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span class="act-btn-label">Speichern</span>') + '</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="hero-bottom-bar">' +
                    thumbsNavHtml +
                    '<button type="button" id="heroScrollDownHintBtn" tabindex="-1" class="hero-scroll-down-hint" onclick="scrollToCatalogBelowHeroClient(event)" title="Nach unten zu allen Treffern & Covern gleiten" aria-label="Nach unten zu allen Treffern & Covern gleiten">' +
                      '<span id="heroScrollDownHintLabel" class="hero-scroll-down-label">' + (state.isSearchMode ? '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>Zu allen Suchergebnissen' : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>Zum Katalog') + '</span>' +
                      '<svg class="hero-scroll-down-chevron" viewBox="0 0 24 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
                        '<path d="M2.5 2.25L12 10.75L21.5 2.25" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
                      '</svg>' +
                    '</button>' +
                  '</div>' +
                '</div>' +
                buildCinemaPlayerOverlayHtmlClient({
                  mode: "hero",
                  title: heroTitleRaw,
                  year: yearStr,
                  hasVipStreams: true,
                  autoOpenTrailer: false
                }) +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }

      function syncSmartActionBarLayoutClient(boxEl) {
        if (!boxEl || !boxEl.isConnected) return;
        const availW = boxEl.clientWidth || 0;
        if (availW < 60) return;

        // 1. Baseline wiederherstellen (damit beim Verbreitern alle Labels & Buttons sauber zurückkehren)
        boxEl.classList.remove("is-compact-row", "is-icon-secondary", "is-ultra-compact");
        boxEl.querySelectorAll(".act-btn-primary-pair[data-full-label]").forEach((btn) => {
          const lbl = btn.querySelector(".act-btn-label");
          const fullTxt = btn.getAttribute("data-full-label") || "";
          if (lbl && fullTxt) lbl.textContent = fullTxt;
        });

        const isDetailBar = boxEl.id === "detailActionPrimaryGroupEl";
        const moreBox = isDetailBar ? document.getElementById("modalMoreActionsBox") : null;
        const moreBtn = isDetailBar ? document.getElementById("modalMoreActionsBtn") : null;
        if (isDetailBar && moreBox) {
          const movedNodes = Array.from(moreBox.querySelectorAll('[data-tp-auto-overflow="1"]'));
          if (movedNodes.length > 0) {
            movedNodes.forEach((node) => {
              node.removeAttribute("data-tp-auto-overflow");
              node.classList.remove("btn");
              const ord = Number(node.getAttribute("data-act-order") || 99);
              let inserted = false;
              const curKids = Array.from(boxEl.children);
              for (let i = 0; i < curKids.length; i++) {
                const kOrd = Number(curKids[i].getAttribute("data-act-order") || 99);
                if (kOrd > ord) {
                  boxEl.insertBefore(node, curKids[i]);
                  inserted = true;
                  break;
                }
              }
              if (!inserted) boxEl.appendChild(node);
            });
          }
          if (moreBtn) moreBtn.classList.remove("has-overflow-items");
        }

        const isOverflowing = () => (boxEl.scrollWidth > boxEl.clientWidth + 2);

        // Stufe 1: sanft engere Abstände & Padding (identisches Design, volle Labels)
        if (isOverflowing()) {
          boxEl.classList.add("is-compact-row");
        }
        // Stufe 2: sekundäre Buttons zu kompakten Glas-Icons -> Abspielen + Trailer bleiben voll sichtbar!
        if (isOverflowing()) {
          boxEl.classList.add("is-icon-secondary");
        }
        // Stufe 3a: langes Resume-Label (z. B. "Weiter: S01 · E02") auf "S01·E02" kürzen
        if (isOverflowing()) {
          boxEl.querySelectorAll(".act-btn-primary-pair[data-short-label]").forEach((btn) => {
            if (btn.hidden || btn.style.display === "none") return;
            const lbl = btn.querySelector(".act-btn-label");
            const shortTxt = btn.getAttribute("data-short-label") || "";
            if (lbl && shortTxt) lbl.textContent = shortTxt;
          });
        }
        // Stufe 3b (Detailansicht): optionale Sekundär-Buttons sauber in "Mehr" (#modalMoreActionsBox) einklappen
        if (isOverflowing() && isDetailBar && moreBox && moreBtn) {
          const overflowOrder = ["detailCastToTvBtn", "modalNextRandomBtn", "detailDeliveryChipBtn", "modalDetailPlaylistBtn"];
          let movedCount = 0;
          for (let i = 0; i < overflowOrder.length; i++) {
            if (!isOverflowing()) break;
            const child = document.getElementById(overflowOrder[i]);
            if (!child || child.parentElement !== boxEl) continue;
            if (child.hidden || child.style.display === "none") continue;
            child.setAttribute("data-tp-auto-overflow", "1");
            child.classList.add("btn");
            moreBox.insertBefore(child, moreBox.firstChild);
            movedCount++;
          }
          moreBtn.classList.toggle("has-overflow-items", movedCount > 0);
        }
        // Stufe 4: Ultra-Compact-Sicherheitsnetz für sehr schmale Displays (<340px), garantiert 1-zeilig
        if (isOverflowing()) {
          boxEl.classList.add("is-ultra-compact");
        }

        if (typeof ResizeObserver === "function" && !boxEl._tpSmartFitRO) {
          try {
            const ro = new ResizeObserver(() => {
              if (!boxEl.isConnected) {
                try { ro.disconnect(); } catch (_de) {}
                return;
              }
              if (boxEl._tpSmartFitRaf) return;
              boxEl._tpSmartFitRaf = requestAnimationFrame(() => {
                boxEl._tpSmartFitRaf = 0;
                syncSmartActionBarLayoutClient(boxEl);
              });
            });
            ro.observe(boxEl);
            boxEl._tpSmartFitRO = ro;
          } catch (_re) {}
        }
      }
      window.syncSmartActionBarLayoutClient = syncSmartActionBarLayoutClient;

      function scheduleSmartActionBarSyncClient(boxEl) {
        const target = boxEl || null;
        if (!target) return;
        syncSmartActionBarLayoutClient(target);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            if (target && target.isConnected) syncSmartActionBarLayoutClient(target);
          });
        }
      }
      window.scheduleSmartActionBarSyncClient = scheduleSmartActionBarSyncClient;

      if (!window._tpSmartActionBarResizeBound) {
        window._tpSmartActionBarResizeBound = true;
        let smartActionResizeRaf = 0;
        window.addEventListener("resize", () => {
          if (smartActionResizeRaf) return;
          smartActionResizeRaf = requestAnimationFrame(() => {
            smartActionResizeRaf = 0;
            const hBox = document.getElementById("heroActionsBox");
            if (hBox) syncSmartActionBarLayoutClient(hBox);
            const dBox = document.getElementById("detailActionPrimaryGroupEl");
            if (dBox) syncSmartActionBarLayoutClient(dBox);
          });
        }, { passive: true });
      }

      function resolveHeroSlideV1PlayInfoClient(hero, heroType) {
        if (!hero || !hero.id) return null;
        const cleanType = (hero.typeCode === "m" || hero.media_type === "movie" || hero.media_type === "m")
          ? "m"
          : ((hero.typeCode === "s" || hero.media_type === "tv" || hero.media_type === "s" || (hero.first_air_date && !hero.release_date))
              ? "s"
              : (heroType === "s" ? "s" : (heroType === "m" ? "m" : resolveHeroSlideTypeCodeClient(hero))));
        const cleanId = Number(hero.id || hero.tmdb_id || 0);
        if (!cleanId) return null;
        const v1Lookup = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient(cleanType, cleanId)
          : null;
        if (!v1Lookup || !v1Lookup.entry) {
          const isVipNow = typeof isCurrentUserVip === "function" && isCurrentUserVip();
          const hasD1VipMedia = Boolean(
            isVipNow && (
              hero.hasVip ||
              hero.hasFiles ||
              hero.vipQuality ||
              (Array.isArray(hero.vipQualities) && hero.vipQualities.length > 0)
            )
          );
          if (!hasD1VipMedia) return null;
          return {
            isV1: false,
            isD1Vip: true,
            typeCode: cleanType,
            tmdbId: cleanId,
            mediaId: (cleanType === "s" ? "tv_" : "m_") + cleanId,
            season: 0,
            episode: 0,
            title: String(hero.title || hero.name || ("Titel #" + cleanId)),
            label: "Abspielen",
            shortLabel: "Abspielen",
            tooltip: cleanType === "s" ? "Serie öffnen & abspielen" : "Film öffnen & abspielen"
          };
        }
        const meta = (v1Lookup.entry.meta && typeof v1Lookup.entry.meta === "object") ? v1Lookup.entry.meta : {};
        const title = String(hero.title || hero.name || meta.title || meta.name || ("Titel #" + cleanId));
        if (cleanType === "m") {
          return {
            isV1: true,
            typeCode: "m",
            tmdbId: cleanId,
            mediaId: v1Lookup.mediaId,
            season: 0,
            episode: 0,
            title,
            label: "Abspielen",
            shortLabel: "Abspielen",
            tooltip: "Film direkt im integrierten Player abspielen"
          };
        }

        let targetSeason = null;
        let targetEpisode = null;
        let hasResume = false;
        const catalogApi = window.TelePortCatalog;
        if (catalogApi && typeof catalogApi.getAllWatchProgress === "function") {
          try {
            const allProg = catalogApi.getAllWatchProgress() || [];
            const matchRec = allProg.find((rec) => {
              if (!rec) return false;
              const recMid = String(rec.media_id || "");
              const midMatches = recMid === v1Lookup.mediaId || recMid === ("tv_" + cleanId) || recMid === ("s_" + cleanId);
              return midMatches && Number(rec.episode || 0) > 0;
            });
            if (matchRec) {
              const sVal = Number(matchRec.season || 0);
              const eVal = Number(matchRec.episode || 1);
              const verified = typeof catalogApi.getWatchProgress === "function"
                ? (catalogApi.getWatchProgress(matchRec.media_id || v1Lookup.mediaId, sVal, eVal) || matchRec)
                : matchRec;
              targetSeason = Number(verified.season ?? sVal);
              targetEpisode = Number(verified.episode || eVal);
              hasResume = true;
            }
          } catch (_e) {}
        }
        if (!hasResume && typeof getSeriesProgress === "function") {
          const localProg = getSeriesProgress(cleanId);
          if (localProg && localProg.season !== undefined && localProg.season !== null && Number(localProg.episode || 0) > 0) {
            targetSeason = Number(localProg.season);
            targetEpisode = Number(localProg.episode);
            hasResume = true;
          }
        }
        if (targetSeason === null || targetEpisode === null) {
          const epIdx = (meta.episodes_index && typeof meta.episodes_index === "object")
            ? meta.episodes_index
            : ((hero.episodes_index && typeof hero.episodes_index === "object") ? hero.episodes_index : null);
          const indexedSeasons = epIdx
            ? Object.keys(epIdx)
                .map(k => Number(k))
                .filter(n => Number.isFinite(n) && n >= 0 && Array.isArray(epIdx[String(n)]) && epIdx[String(n)].length > 0)
                .sort((a, b) => a - b)
            : [];
          const positiveSeasons = indexedSeasons.filter(n => n > 0);
          const preferredSeasons = positiveSeasons.length > 0 ? positiveSeasons : indexedSeasons;
          const fallbackSeason = Number(hero.firstVipSeason || 0) > 0
            ? Number(hero.firstVipSeason)
            : (preferredSeasons.length > 0 ? preferredSeasons[0] : 1);
          targetSeason = fallbackSeason;
          const seasonEpArr = (epIdx && Array.isArray(epIdx[String(targetSeason)]))
            ? epIdx[String(targetSeason)].map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
            : [];
          targetEpisode = seasonEpArr.length > 0 ? seasonEpArr[0] : 1;
        }
        const epCode = "S" + String(targetSeason).padStart(2, "0") + "E" + String(targetEpisode).padStart(2, "0");
        return {
          isV1: true,
          typeCode: "s",
          tmdbId: cleanId,
          mediaId: v1Lookup.mediaId,
          season: targetSeason,
          episode: targetEpisode,
          title,
          epCode,
          label: hasResume ? ("Weiter: " + epCode) : "Abspielen",
          shortLabel: hasResume ? epCode : "Abspielen",
          tooltip: "Serie direkt abspielen (" + epCode + ")"
        };
      }
      window.resolveHeroSlideV1PlayInfoClient = resolveHeroSlideV1PlayInfoClient;

      function triggerHeroSlidePrimaryPlayClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        const hero = (state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0])) || null;
        if (!hero || !hero.id) return;
        const heroType = resolveHeroSlideTypeCodeClient(hero);
        const playInfo = resolveHeroSlideV1PlayInfoClient(hero, heroType);
        if (!playInfo) {
          enterHeroForegroundTrailerModeClient(ev, false);
          return;
        }
        if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
        if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
        if ((playInfo.isD1Vip && !playInfo.isV1) || typeof requestTelegramStream !== "function") {
          openDetails(playInfo.typeCode, playInfo.tmdbId);
          return;
        }
        const posterRaw = typeof pickTmdbPosterRawClient === "function"
          ? pickTmdbPosterRawClient(hero)
          : String(hero.poster_path || hero.poster || hero.poster_url || hero.external_poster_url || "");
        const backdropRaw = typeof pickTmdbBackdropRawClient === "function"
          ? pickTmdbBackdropRawClient(hero)
          : String(hero.backdrop_path || hero.backdrop || hero.backdrop_url || "");
        if (playInfo.typeCode === "m") {
          requestTelegramStream("tpv1:" + playInfo.mediaId, playInfo.title, hero.vipQuality || "auto", {
            useTelePortV1Sources: true,
            typeCode: "m",
            tmdbId: playInfo.tmdbId,
            season: 0,
            episode: 0,
            posterUrl: posterRaw,
            backdropUrl: backdropRaw
          });
          return;
        }
        if (typeof setSeriesProgress === "function") {
          setSeriesProgress(playInfo.tmdbId, playInfo.season, playInfo.episode, "");
        }
        requestTelegramStream("tpv1:" + playInfo.mediaId, playInfo.title + " " + playInfo.epCode, hero.vipQuality || "auto", {
          useTelePortV1Sources: true,
          typeCode: "s",
          tmdbId: playInfo.tmdbId,
          seriesId: playInfo.tmdbId,
          season: playInfo.season,
          episode: playInfo.episode,
          seasonNumber: playInfo.season,
          episodeNumber: playInfo.episode,
          posterUrl: posterRaw,
          backdropUrl: backdropRaw
        });
      }
      window.triggerHeroSlidePrimaryPlayClient = triggerHeroSlidePrimaryPlayClient;

      let _tpHeroNextSlideIdleTimer = null;
      let _tpHeroNextSlideIdleKind = "";
      function scheduleHeroNextSlideImagePreloadClient() {
        try {
          if (_tpHeroNextSlideIdleTimer) {
            if (_tpHeroNextSlideIdleKind === "ric" && typeof cancelIdleCallback === "function") {
              cancelIdleCallback(_tpHeroNextSlideIdleTimer);
            } else {
              clearTimeout(_tpHeroNextSlideIdleTimer);
            }
            _tpHeroNextSlideIdleTimer = null;
            _tpHeroNextSlideIdleKind = "";
          }
          if (typeof document === "undefined" || document.hidden) return;
          if (!state || !Array.isArray(state.heroSlides) || state.heroSlides.length < 2) return;
          const isHiddenNow = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
          if (isHiddenNow || heroCurtainScrolledToCatalog) return;
          const ds = document.body && document.body.dataset;
          if (ds && (ds.device === "tv" || ds.perf === "lite")) return;
          const conn = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
          if (conn && (conn.saveData || conn.effectiveType === "slow-2g" || conn.effectiveType === "2g" || conn.effectiveType === "3g")) return;

          const curIdx = Number(state.heroIndex) || 0;
          const nextIdx = (curIdx + 1) % state.heroSlides.length;
          const nextSlide = state.heroSlides[nextIdx];
          if (!nextSlide) return;
          const isDesktopLandscape = (window.innerWidth || 1024) >= 1024 && (window.innerWidth || 1024) >= (window.innerHeight || 768);
          const nextBackdrop = typeof resolveHeroSlideBackdropUrlClient === "function" ? resolveHeroSlideBackdropUrlClient(nextSlide) : "";
          const nextPoster = typeof resolveHeroSlidePosterUrlClient === "function" ? resolveHeroSlidePosterUrlClient(nextSlide, "w780") : "";
          const nextUrl = String(isDesktopLandscape ? (nextBackdrop || nextPoster) : (nextPoster || nextBackdrop)).trim();
          if (!nextUrl || (!nextUrl.startsWith("https://") && !nextUrl.startsWith("http://"))) return;

          const cacheSet = window.__tpHeroPreloadedSlideUrls || (window.__tpHeroPreloadedSlideUrls = new Set());
          if (cacheSet.has(nextUrl)) return;

          const runPreload = () => {
            _tpHeroNextSlideIdleTimer = null;
            _tpHeroNextSlideIdleKind = "";
            if (typeof document === "undefined" || document.hidden) return;
            const liveDs = document.body && document.body.dataset;
            if (liveDs && (liveDs.device === "tv" || liveDs.perf === "lite")) return;
            if (cacheSet.size >= 32) cacheSet.clear();
            cacheSet.add(nextUrl);
            try {
              const img = new Image();
              img.referrerPolicy = "no-referrer";
              img.decoding = "async";
              img.src = nextUrl;
            } catch (_imgErr) {}
          };

          if (typeof requestIdleCallback === "function") {
            _tpHeroNextSlideIdleKind = "ric";
            _tpHeroNextSlideIdleTimer = requestIdleCallback(runPreload, { timeout: 1800 });
          } else {
            _tpHeroNextSlideIdleKind = "to";
            _tpHeroNextSlideIdleTimer = setTimeout(runPreload, 650);
          }
        } catch (_err) {}
      }

      function updateHeroBannerDomOnly(forceFullRebuild) {
        syncHeroExpandedBodyClass();
        syncHeroSearchPlaceholderAndToggleBtnClient();
        const container = document.getElementById("heroBannerSlot");
        if (!container) return;
        const prevHeroFocusId = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && (container.contains(currentSpatialEl) || currentSpatialEl.id === "heroHideBtn"))
          ? (currentSpatialEl.id || (currentSpatialEl.classList.contains("hero-dot") ? "dot" : ""))
          : "";

        const curtainEl = document.getElementById("heroCurtainShell");
        if (curtainEl) {
          const isHeroEffHiddenDom = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
          curtainEl.classList.toggle("is-collapsed", Boolean(isHeroEffHiddenDom || heroCurtainScrolledToCatalog));
        }
        const existingStage = container.querySelector(".hero");
        const layerA = document.getElementById("heroBackdropLayerA");
        const layerB = document.getElementById("heroBackdropLayerB");

        const existingDotsCount = container.querySelectorAll(".hero-dot").length;
        const expectedDotsCount = state.heroSlides.length > 1 ? state.heroSlides.length : 0;
        const dotsCountMatches = existingDotsCount === expectedDotsCount;

        // Butterweicher 0,5s In-Place Crossfade & Tiefen-Gleiten (ohne Zittern) + dynamisches Ambilight-Update + Hochkant-Cover
        if (!forceFullRebuild && dotsCountMatches && state.heroSlides.length > 0 && (!state.isSearchMode || (Array.isArray(state.items) && state.items.length >= 2)) && existingStage && layerA && layerB) {
          const hero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
          if (hero) {
            if (heroBannerInitAmbiTimer) { clearTimeout(heroBannerInitAmbiTimer); heroBannerInitAmbiTimer = null; }
            if (heroBannerInitTeaserTimer) { clearTimeout(heroBannerInitTeaserTimer); heroBannerInitTeaserTimer = null; }
            const heroType = resolveHeroSlideTypeCodeClient(hero);
            const isMovie = heroType === "m";
            const yearStr = (hero.release_date || hero.first_air_date || "").slice(0, 4);
            const voteStr = hero.vote_average ? hero.vote_average.toFixed(1) : "–";
            const heroTitleRaw = String(hero.title || hero.name || "");
            const heroTitleSafe = esc(heroTitleRaw);
            const heroPosterSafe = esc(hero.poster_path || hero.external_poster_url || hero.poster || "");
            const isTvDeviceHero = Boolean(document.body && document.body.dataset && document.body.dataset.device === "tv");
            const skipAmbilightHero = isTvDeviceHero || Boolean(document.body && document.body.dataset && document.body.dataset.perf === "lite");
            const isDesktopLandscapeHero = isTvDeviceHero || ((window.innerWidth || 1024) >= 1024 && (window.innerWidth || 1024) >= (window.innerHeight || 768));
            const backdropUrl = resolveHeroSlideBackdropUrlClient(hero);
            const hasRealBackdrop = Boolean(
              typeof pickTmdbBackdropRawClient === "function"
                ? pickTmdbBackdropRawClient(hero)
                : String(hero.backdrop_path || hero.backdrop || hero.backdrop_url || "").trim()
            );
            const posterUrl = (isDesktopLandscapeHero && hasRealBackdrop && backdropUrl) ? "" : (resolveHeroSlidePosterUrlClient(hero, "w780") || backdropUrl);
            const heroCardKey = heroType + "_" + hero.id;
            const isHeroSaved = typeof isMediaSavedInWatchlistClient === "function"
              ? isMediaSavedInWatchlistClient(heroType, hero.id)
              : (typeof savedKeysSet !== "undefined" && savedKeysSet.has(heroCardKey));

            // 1. Dynamisches Ambilight (Farb-Extraktion + Backdrop/Poster-Halo hinter der Top-Leiste + Helligkeits-Check) + 0,5s Crossfade
            const safeSwapLandCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(backdropUrl) : "";
            const safeSwapPortCss = typeof toSafeCssUrlTokenClient === "function" ? toSafeCssUrlTokenClient(posterUrl) : "";
            if (!skipAmbilightHero) {
              const ambiEl = document.getElementById("heroAmbilightEl");
              if (ambiEl) {
                ambiEl.style.setProperty("--hero-bg-landscape", safeSwapLandCss ? ("url('" + safeSwapLandCss + "')") : "none");
                if (safeSwapPortCss) ambiEl.style.setProperty("--hero-bg-portrait", "url('" + safeSwapPortCss + "')");
                else ambiEl.style.removeProperty("--hero-bg-portrait");
              }
              if (backdropUrl) {
                applyDynamicHeroAmbilightClient(backdropUrl, "hero");
              }
            }
            const activeLayer = layerA.classList.contains("active-layer") ? layerA : layerB;
            const nextLayer = activeLayer === layerA ? layerB : layerA;
            nextLayer.classList.remove("active-layer");
            nextLayer.classList.toggle("is-poster-fallback", !hasRealBackdrop);
            nextLayer.style.setProperty("--hero-bg-landscape", safeSwapLandCss ? ("url('" + safeSwapLandCss + "')") : "none");
            if (safeSwapPortCss) nextLayer.style.setProperty("--hero-bg-portrait", "url('" + safeSwapPortCss + "')");
            else nextLayer.style.removeProperty("--hero-bg-portrait");
            const swapSeq = (window._heroLayerSwapSeq = (window._heroLayerSwapSeq || 0) + 1);
            requestAnimationFrame(() => {
              if (window._heroLayerSwapSeq !== swapSeq) return;
              nextLayer.classList.add("active-layer");
              activeLayer.classList.remove("active-layer");
              verifyAndSelfHealHeroStageCoverClient(hero, heroType, backdropUrl, posterUrl);
              scheduleHeroNextSlideImagePreloadClient();
            });

            // 2. Content, Kicker, Genres, HD-Badge & Merkliste-Button sanft aktualisieren
            const contentEl = document.getElementById("heroContentEl");
            if (contentEl) {
              contentEl.classList.add("hero-fade-step");
              setTimeout(() => contentEl.classList.remove("hero-fade-step"), 60);
            }
            const kickerEl = document.getElementById("heroKickerEl");
            if (kickerEl) {
              kickerEl.textContent = getHeroStageKickerTextClient();
            }
            const scrollHintLbl = document.getElementById("heroScrollDownHintLabel");
            if (scrollHintLbl) {
              if (state.isSearchMode) {
                scrollHintLbl.replaceChildren(
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("circle", { cx: "11", cy: "11", r: "7" }),
                    tpSvgElClient("path", { d: "m20 20-3.5-3.5" })
                  ]),
                  document.createTextNode("Zu allen Suchergebnissen")
                );
              } else {
                scrollHintLbl.replaceChildren(
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" }),
                    tpSvgElClient("rect", { x: "14", y: "3", width: "7", height: "7", rx: "1.5" }),
                    tpSvgElClient("rect", { x: "3", y: "14", width: "7", height: "7", rx: "1.5" }),
                    tpSvgElClient("rect", { x: "14", y: "14", width: "7", height: "7", rx: "1.5" })
                  ]),
                  document.createTextNode("Zum Katalog")
                );
              }
            }

            const heroLogoPath = hero.logo_path || clientClearLogoCache.get(heroCardKey) || "";
            const heroTitleBox = document.getElementById("heroTitleBoxEl");
            if (heroTitleBox) {
              renderHeroTitleOrLogoDomClient(heroTitleBox, heroTitleRaw, heroLogoPath);
            } else {
              const titleWrap = document.getElementById("heroTitleMarqueeWrap");
              const titleTextEl = document.getElementById("heroTitleTextEl");
              if (titleWrap && typeof deactivateInlineTextMarquee === "function") {
                deactivateInlineTextMarquee(titleWrap);
              }
              if (titleTextEl) {
                titleTextEl.textContent = heroTitleRaw;
              }
            }
            ensureHeroSlideClearLogoClient(hero, heroType);
            const metaEl = document.getElementById("heroMetaCleanEl");
            if (metaEl) {
              renderHeroMetaLineDomClient(metaEl, hero, isMovie, voteStr, yearStr);
            }
            const descEl = document.getElementById("heroDescEl");
            const descTextEl = document.getElementById("heroDescTextEl");
            const rawOverview = resolveHeroOverviewTextClient(hero, isMovie);
            const rawOrigOv = String(hero._originalOverviewEn || hero.overview || "").trim();
            const showTransBtn = isLikelyEnglishOverviewClient(rawOrigOv);
            const isCurrentlyTranslated = Boolean(hero._showTranslatedOverviewDe && hero._translatedOverviewDe);
            if (descTextEl) {
              descTextEl.textContent = rawOverview;
              descTextEl.setAttribute("data-orig-overview", rawOrigOv);
              descTextEl.scrollTop = 0;
            } else if (descEl) {
              descEl.textContent = rawOverview;
            }
            if (descEl) {
              descEl.classList.remove("is-expanded", "is-long-desc", "spatial-focus");
              descEl.setAttribute("aria-expanded", "false");
              if (document.activeElement === descEl && typeof descEl.blur === "function") {
                try { descEl.blur(); } catch (_e) {}
              }
              const hintEl = descEl.querySelector(".desc-expand-hint");
              if (hintEl) hintEl.textContent = "▾ Mehr lesen";
              requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(descEl));
            }
            const transBtn = document.getElementById("heroDescTranslateBtn");
            if (transBtn) {
              transBtn.style.display = showTransBtn ? "inline-flex" : "none";
              transBtn.classList.toggle("is-translated", isCurrentlyTranslated);
              transBtn.textContent = isCurrentlyTranslated ? "🇬🇧 Original anzeigen" : "🌐 Auf Deutsch übersetzen";
              transBtn.setAttribute("onclick", "translateOverviewTextClient(event,'" + heroCardKey + "','heroDescEl','heroDescTextEl','heroDescTranslateBtn')");
            }
            const v1HeroInfoDom = resolveHeroSlideV1PlayInfoClient(hero, heroType);
            const hasV1HeroPlayDom = Boolean(v1HeroInfoDom);
            const playBtnDom = document.getElementById("heroBtnPlay");
            if (playBtnDom) {
              playBtnDom.style.display = hasV1HeroPlayDom ? "" : "none";
              if (hasV1HeroPlayDom) {
                const fullHeroLbl = String(v1HeroInfoDom.label || "Abspielen");
                const shortHeroLbl = String(v1HeroInfoDom.shortLabel || fullHeroLbl);
                playBtnDom.setAttribute("onclick", "triggerHeroSlidePrimaryPlayClient(event)");
                playBtnDom.setAttribute("title", v1HeroInfoDom.tooltip);
                playBtnDom.setAttribute("aria-label", fullHeroLbl);
                playBtnDom.setAttribute("data-full-label", fullHeroLbl);
                playBtnDom.setAttribute("data-short-label", shortHeroLbl);
                playBtnDom.replaceChildren(
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-fill", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("path", { d: "M7 5.5v13l11-6.5z" })
                  ]),
                  tpElClient("span", { "class": "act-btn-label", text: fullHeroLbl })
                );
              }
            }
            const trBtn = document.getElementById("heroBtnTrailer");
            if (trBtn) {
              trBtn.classList.toggle("hero-btn-play", !hasV1HeroPlayDom);
              trBtn.classList.toggle("hero-btn-info", hasV1HeroPlayDom);
              trBtn.setAttribute("onclick", "enterHeroForegroundTrailerModeClient(event,false)");
              syncHeroTrailerAvailabilityButtonClient(
                hero._trailerChecked ? (hero._hasEmbeddableTrailer ? "available" : "none") : "checking",
                hero._trailerCount || 0
              );
            }
            const detBtn = document.getElementById("heroBtnDetails");
            if (detBtn) {
              detBtn.setAttribute("onclick", "openDetails('" + heroType + "'," + hero.id + ")");
            }
            const wlBtn = document.getElementById("heroBtnWishlist");
            if (wlBtn) {
              const wlText = isHeroSaved ? "Gespeichert" : "Speichern";
              wlBtn.setAttribute("data-hero-wl-key", heroCardKey);
              wlBtn.setAttribute("onclick", "quickToggleCardWishlist(event,'" + heroType + "'," + hero.id + ")");
              wlBtn.setAttribute("title", isHeroSaved ? "Aus deiner Merkliste entfernen" : "Direkt in deiner Merkliste speichern");
              wlBtn.setAttribute("aria-label", wlText);
              wlBtn.classList.toggle("saved", Boolean(isHeroSaved));
              wlBtn.replaceChildren(
                tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                  tpSvgElClient("path", { d: isHeroSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
                ]),
                tpElClient("span", { "class": "act-btn-label", text: wlText })
              );
            }
            scheduleSmartActionBarSyncClient(document.getElementById("heroActionsBox"));
            const prevArr = document.getElementById("heroPrevArrowBtn");
            if (prevArr) prevArr.setAttribute("onclick", "setHeroSlideIndex(" + (state.heroIndex - 1) + ")");
            const nextArr = document.getElementById("heroNextArrowBtn");
            if (nextArr) nextArr.setAttribute("onclick", "setHeroSlideIndex(" + (state.heroIndex + 1) + ")");

            const heroEndTitleEl = document.getElementById("heroCinemaEndTitle");
            if (heroEndTitleEl) {
              heroEndTitleEl.textContent = heroTitleRaw;
            }
            // 3. Minimalistische Punktleiste + 7s-Fortschrittsbalken aktualisieren (nur beim aktiven Dot Reflow auslösen!)
            const allDots = container.querySelectorAll(".hero-dot");
            let activeDotFill = null;
            allDots.forEach((btn, idx) => {
              const isAct = idx === state.heroIndex;
              btn.classList.toggle("active", isAct);
              const slObj = state.heroSlides[idx];
              if (slObj) {
                const slTitle = String(slObj.title || slObj.name || "");
                btn.setAttribute("aria-label", "Highlight " + (idx + 1) + ": " + slTitle);
                btn.setAttribute("title", (idx + 1) + ". " + slTitle);
              }
              const fill = btn.querySelector(".hero-thumb-progress-fill");
              if (fill) {
                if (isAct) {
                  fill.style.animation = "none";
                  activeDotFill = fill;
                } else if (fill.style.animation) {
                  fill.style.animation = "";
                }
              }
            });
            if (activeDotFill) {
              void activeDotFill.offsetWidth;
              activeDotFill.style.animation = "";
            }

            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            scheduleHeroBackgroundVideoTeaserClient(false);

            if (typeof window.refreshModalAndEpisodeMarquees === "function") {
              setTimeout(() => window.refreshModalAndEpisodeMarquees(container), 40);
            }
            const allowHeroSpatialRestore = Boolean(typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient());
            if (allowHeroSpatialRestore && prevHeroFocusId === "dot") {
              const c = container.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]');
              if (c && typeof setSpatialFocus === "function") setSpatialFocus(c, false);
            } else if (
              allowHeroSpatialRestore && (
                (prevHeroFocusId === "heroBtnPlay" && (!playBtnDom || playBtnDom.style.display === "none")) ||
                (prevHeroFocusId === "heroDescTranslateBtn" && (!transBtn || transBtn.style.display === "none")) ||
                prevHeroFocusId === "heroDescEl"
              )
            ) {
              const fbHeroBtn =
                (playBtnDom && playBtnDom.style.display !== "none" ? playBtnDom : null) ||
                document.getElementById("heroBtnTrailer") ||
                document.getElementById("heroBtnDetails") ||
                document.getElementById("heroBtnWishlist");
              if (fbHeroBtn && typeof setSpatialFocus === "function") {
                setSpatialFocus(fbHeroBtn, false);
              }
            } else if (!allowHeroSpatialRestore && prevHeroFocusId && typeof currentSpatialEl !== "undefined" && currentSpatialEl && (!currentSpatialEl.isConnected || currentSpatialEl.style.display === "none")) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
            return;
          }
        }

        const rebuiltHeroHtml = buildHeroBannerInnerHtml();
        tpMountSafeTemplateClient(container, rebuiltHeroHtml);
        scheduleSmartActionBarSyncClient(document.getElementById("heroActionsBox"));
        if (!rebuiltHeroHtml) {
          if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer();
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
          syncHeroExpandedBodyClass();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const curHero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        const isHeroCollapsedRebuild = Boolean(
          (typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden)) ||
          heroCurtainScrolledToCatalog
        );
        if (curHero && !isHeroCollapsedRebuild) {
          const curHeroType = resolveHeroSlideTypeCodeClient(curHero);
          const skipAmbiRebuild = Boolean(
            document.body &&
            document.body.dataset &&
            (document.body.dataset.device === "tv" || document.body.dataset.perf === "lite")
          );
          if (!skipAmbiRebuild) {
            if (heroBannerInitAmbiTimer) { clearTimeout(heroBannerInitAmbiTimer); heroBannerInitAmbiTimer = null; }
            applyDynamicHeroAmbilightClient(resolveHeroSlideBackdropUrlClient(curHero), "hero");
          }
          ensureHeroSlideClearLogoClient(curHero, curHeroType);
        }
        syncHeroSearchPlaceholderAndToggleBtnClient();
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => window.refreshModalAndEpisodeMarquees(container), 40);
        }
        const allowHeroRebuildFocus = Boolean(typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient());
        if (!allowHeroRebuildFocus) {
          if (prevHeroFocusId && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
          return;
        }
        if (prevHeroFocusId === "heroBtnPlay") {
          const b = document.getElementById("heroBtnPlay");
          if (b && b.style.display !== "none") setSpatialFocus(b, false);
          else {
            const fb = document.getElementById("heroBtnTrailer") || document.getElementById("heroBtnDetails");
            if (fb) setSpatialFocus(fb, false);
          }
        } else if (prevHeroFocusId === "heroBtnDetails") {
          const b = document.getElementById("heroBtnDetails");
          if (b) setSpatialFocus(b, false);
        } else if (prevHeroFocusId === "heroBtnWishlist") {
          const b = document.getElementById("heroBtnWishlist");
          if (b) setSpatialFocus(b, false);
        } else if (prevHeroFocusId === "heroBtnTrailer") {
          const b = document.getElementById("heroBtnTrailer");
          if (b) setSpatialFocus(b, false);
        } else if (prevHeroFocusId === "heroHideBtn" || prevHeroFocusId === "heroRestoreBtn") {
          const b = document.getElementById("heroHideBtn");
          if (b) setSpatialFocus(b, false);
        } else if (prevHeroFocusId === "dot") {
          const c = container.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]');
          if (c) setSpatialFocus(c, false);
        } else if (prevHeroFocusId) {
          const restoredHeroEl = document.getElementById(prevHeroFocusId);
          if (restoredHeroEl && restoredHeroEl.style.display !== "none" && prevHeroFocusId !== "heroDescEl") {
            setSpatialFocus(restoredHeroEl, false);
          } else {
            const fb =
              (document.getElementById("heroBtnPlay") && document.getElementById("heroBtnPlay").style.display !== "none" ? document.getElementById("heroBtnPlay") : null) ||
              document.getElementById("heroBtnTrailer") ||
              document.getElementById("heroBtnDetails");
            if (fb) setSpatialFocus(fb, false);
          }
        }
      }

      // =========================================================================
      // 4. KLAR ERSICHTLICHER FILM / SERIEN MODUS DURCH REINE FARBKENNUNG & NUR INAKTIVE OPTION WÄHLBAR
      // =========================================================================
      function syncSearchGenreSelectDom() {
        const sel = document.getElementById("searchGenreSelect");
        const trigBtn = document.getElementById("searchGenreTriggerBtn");
        const trigIcon = document.getElementById("searchGenreTriggerIcon");
        const trigLabel = document.getElementById("searchGenreTriggerLabel");
        const overlayEl = document.getElementById("searchGenreDropdownOverlay");
        const isMovie = state.type !== "s";
        const gMap = (state.genres && Object.keys(state.genres).length > 0)
          ? state.genres
          : (isMovie ? MOVIE_GENRES_CLIENT : SERIES_GENRES_CLIENT);
        const curGenreId = String(state.genreId || "all");
        let activeName = "Alle Genres";
        const optNodes = [];
        const allOpt = document.createElement("option");
        allOpt.value = "all";
        allOpt.textContent = "Alle Genres";
        if (curGenreId === "all") allOpt.selected = true;
        optNodes.push(allOpt);
        Object.entries(gMap || {}).forEach(([gName, gId]) => {
          const idStr = String(gId);
          if (curGenreId === idStr) {
            activeName = gName;
          }
          const opt = document.createElement("option");
          opt.value = idStr;
          opt.textContent = String(gName);
          if (curGenreId === idStr) opt.selected = true;
          optNodes.push(opt);
        });
        if (sel) {
          sel.replaceChildren(...optNodes);
          sel.value = curGenreId;
        }
        if (trigIcon) {
          if (curGenreId !== "all" && activeName && activeName !== "Alle Genres" && typeof getGenreIconSvgClient === "function") {
            trigIcon.replaceChildren(tpGenreIcoNodeClient(activeName));
          } else {
            trigIcon.replaceChildren(
              tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: "M4 6h16M7 12h10M10 18h4" })
              ])
            );
          }
        }
        if (trigLabel) trigLabel.textContent = activeName;
        const quickResetEl = document.getElementById("searchGenreQuickResetBtn");
        if (quickResetEl) {
          quickResetEl.style.display = curGenreId !== "all" ? "inline-flex" : "none";
        }
        if (trigBtn) {
          const hasActive = curGenreId !== "all";
          trigBtn.classList.toggle("has-active-genre", hasActive);
          trigBtn.title = hasActive ? ("Aktives Genre: " + activeName + " (Tippen zum Ändern)") : "Nach Genre filtern";
        }
        if (overlayEl && overlayEl.classList.contains("open")) {
          const prevSpatial = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlayEl.contains(currentSpatialEl)) ? currentSpatialEl : null;
          const prevGenreVal = prevSpatial && prevSpatial.getAttribute ? prevSpatial.getAttribute("data-genre-val") : null;
          const prevMediaType = prevSpatial && prevSpatial.getAttribute ? prevSpatial.getAttribute("data-genre-media-type") : null;
          const prevWasReset = Boolean(prevSpatial && prevSpatial.classList && prevSpatial.classList.contains("genre-overlay-reset-btn"));
          const prevWasClose = Boolean(prevSpatial && prevSpatial.classList && prevSpatial.classList.contains("genre-overlay-close-btn") && !prevWasReset);
          renderSearchGenreDropdownOverlayContent();
          if (prevSpatial) {
            let restoreTarget = null;
            if (prevGenreVal !== null) {
              restoreTarget = overlayEl.querySelector('.genre-overlay-chip[data-genre-val="' + prevGenreVal + '"]');
            } else if (prevMediaType !== null) {
              restoreTarget = overlayEl.querySelector('.genre-overlay-type-btn[data-genre-media-type="' + prevMediaType + '"]');
            } else if (prevWasReset) {
              restoreTarget = overlayEl.querySelector(".genre-overlay-reset-btn") || overlayEl.querySelector(".genre-overlay-close-btn:not(.genre-overlay-reset-btn)");
            } else if (prevWasClose) {
              restoreTarget = overlayEl.querySelector(".genre-overlay-close-btn:not(.genre-overlay-reset-btn)");
            }
            focusActiveSearchGenreOverlayChipClient(restoreTarget);
          }
        }
        syncTopBarFilterIndicatorsClient();
      }

      function countActiveUserFiltersClient() {
        const s = state.settings || {};
        let count = 0;
        const incGenresArr = Array.isArray(s.includedGenres) ? s.includedGenres : [];
        const incGenresNormSet = new Set(incGenresArr.map(g => String(g || "").trim().toLowerCase()).filter(Boolean));
        if (state.genreId && String(state.genreId) !== "all") {
          const isMovie = state.type !== "s";
          const gMap = (state.genres && Object.keys(state.genres).length > 0)
            ? state.genres
            : (isMovie ? MOVIE_GENRES_CLIENT : SERIES_GENRES_CLIENT);
          const matchEntry = Object.entries(gMap || {}).find(([, id]) => String(id) === String(state.genreId));
          const headerGenreNameNorm = matchEntry ? String(matchEntry[0] || "").trim().toLowerCase() : "";
          if (!headerGenreNameNorm || !incGenresNormSet.has(headerGenreNameNorm)) {
            count += 1;
          }
        }
        if (state.currentCompanyId) count += 1;
        if (s.onlyVipStreams && isCurrentUserVip()) count += 1;
        if ((typeof getActiveQuickQualityClient === "function" && getActiveQuickQualityClient(s)) || s.quickFilter4k) count += 1;
        if (s.quickFilterDe) count += 1;
        if (s.showUnreleased) count += 1;
        const addArr = (arr) => {
          if (Array.isArray(arr) && arr.length > 0) count += arr.length;
        };
        const normPlatformCount = (arr) => {
          if (!Array.isArray(arr) || arr.length === 0) return 0;
          const normFn = typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient : (v) => String(v || "").trim().toLowerCase();
          return new Set(arr.map(normFn).filter(Boolean)).size;
        };
        addArr(incGenresArr);
        addArr(s.excludedGenres);
        count += normPlatformCount(s.includedPlatforms);
        count += normPlatformCount(s.excludedPlatforms);
        addArr(s.includedEras);
        addArr(s.excludedEras);
        addArr(s.includedStudios);
        addArr(s.excludedStudios);
        addArr(s.includedFsk);
        addArr(s.excludedFsk);
        return count;
      }

      function syncTopBarFilterIndicatorsClient() {
        const totalActive = countActiveUserFiltersClient();
        const badgeEl = document.getElementById("topSidebarFilterCountBadge");
        const sbBtn = document.getElementById("sidebarToggleBtn");
        if (badgeEl) {
          if (totalActive > 0) {
            badgeEl.textContent = String(totalActive);
            badgeEl.style.display = "inline-flex";
          } else {
            badgeEl.style.display = "none";
          }
        }
        if (sbBtn) {
          const isKids = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
          const kidsMax = (isKids && typeof window.getActiveProfileMaxFskClient === "function") ? window.getActiveProfileMaxFskClient() : 12;
          const kidsHint = isKids ? (" · Kinder-Profil aktiv (bis FSK " + kidsMax + ")") : "";
          sbBtn.classList.toggle("has-active-filters", totalActive > 0);
          sbBtn.title = (totalActive > 0
            ? ("Menü & Filter öffnen (" + totalActive + " aktive Filter)")
            : "Menü, Filter, FSK-Schutz, Zufall, Account, Design & Ansichtsgröße öffnen") + kidsHint;
        }
        const quickResetEl = document.getElementById("searchGenreQuickResetBtn");
        if (quickResetEl) {
          quickResetEl.style.display = (state.genreId && String(state.genreId) !== "all") ? "inline-flex" : "none";
        }
      }

      function resetTopGenreFilterQuickClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        triggerTmaHapticClient("selection");
        closeSearchGenreDropdownOverlay();
        onSearchGenreSelectChange("all");
      }

      function focusActiveSearchGenreOverlayChipClient(preferredEl = null) {
        const overlayEl = document.getElementById("searchGenreDropdownOverlay");
        if (!overlayEl || !overlayEl.classList.contains("open")) return null;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const targetChip = (preferredEl && overlayEl.contains(preferredEl) && preferredEl.offsetParent !== null)
          ? preferredEl
          : (
              overlayEl.querySelector(".genre-overlay-chip.active") ||
              overlayEl.querySelector(".genre-overlay-chip") ||
              overlayEl.querySelector(".genre-overlay-type-btn.active") ||
              overlayEl.querySelector(".genre-overlay-type-btn")
            );
        if (targetChip && typeof jumpSpatialFocus === "function" && (typeof shouldUseAutoSpatialFocusClient !== "function" || shouldUseAutoSpatialFocusClient())) {
          jumpSpatialFocus(targetChip, false, "down");
        }
        return targetChip || null;
      }

      function switchGenreOverlayMediaTypeClient(nextType, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const cleanType = nextType === "s" ? "s" : "m";
        if (state.type === cleanType) {
          focusActiveSearchGenreOverlayChipClient();
          return;
        }
        triggerTmaHapticClient("selection");
        const prevGenreId = String(state.genreId || "all");
        state.type = cleanType;
        state.genres = cleanType === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
        state.genreId = "all";
        if (state.isSearchMode && state.searchQuery) {
          state.searchScope = cleanType === "s" ? "series" : "movie";
          const scopeSelEl = document.getElementById("searchScopeSelect");
          if (scopeSelEl) scopeSelEl.value = state.searchScope;
          if (prevGenreId !== "all" && state.settings && Array.isArray(state.settings.includedGenres) && state.settings.includedGenres.length > 0) {
            state.settings.includedGenres = [];
            try {
              localStorage.removeItem("tma_cached_settings");
            } catch (e) {}
            syncTopBarFilterIndicatorsClient();
          }
        }
        updateMediaModeIndicatorDom();
        syncSearchGenreSelectDom();
        // Nach Typwechsel (Filme <-> Serien) direkt auf "Alle Genres" im neu gerenderten Menü springen
        focusActiveSearchGenreOverlayChipClient();
        if (state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
          runSearch(false, state.searchQuery, state.searchScope, false);
        } else if (typeof loadDiscover === "function") {
          loadDiscover(cleanType, "all", state.mode || "trend", state.sort || "default", false, false);
        }
      }

      function renderSearchGenreDropdownOverlayContent() {
        const overlayEl = document.getElementById("searchGenreDropdownOverlay");
        if (!overlayEl) return;
        const isMovie = state.type !== "s";
        const gMap = (state.genres && Object.keys(state.genres).length > 0)
          ? state.genres
          : (isMovie ? MOVIE_GENRES_CLIENT : SERIES_GENRES_CLIENT);
        const curGenreId = String(state.genreId || "all");
        const gEntries = Object.entries(gMap || {});
        const renderSig = (isMovie ? "m" : "s") + "|" + curGenreId + "|" + gEntries.map(([gName, gId]) => String(gId) + ":" + gName).join(",");
        if (overlayEl.dataset.genreRenderSig === renderSig && overlayEl.firstElementChild) {
          return;
        }
        overlayEl.dataset.genreRenderSig = renderSig;
        const chipNodes = [
          tpElClient("button", {
            type: "button",
            "class": "genre-overlay-chip" + (curGenreId === "all" ? " active" : ""),
            "data-genre-val": "all",
            onClick: () => selectGenreFromSearchOverlay("all")
          }, [
            tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("path", { d: "M4 6h16M7 12h10M10 18h4" })
            ]),
            tpElClient("span", { text: "Alle Genres" })
          ])
        ];
        gEntries.forEach(([gName, gId]) => {
          const idStr = String(gId);
          chipNodes.push(
            tpElClient("button", {
              type: "button",
              "class": "genre-overlay-chip" + (curGenreId === idStr ? " active" : ""),
              "data-genre-val": idStr,
              title: String(gName),
              onClick: () => selectGenreFromSearchOverlay(idStr)
            }, [
              tpGenreIcoNodeClient(gName),
              tpElClient("span", { text: String(gName) })
            ])
          );
        });
        const headerActions = [];
        if (curGenreId !== "all") {
          headerActions.push(
            tpElClient("button", {
              type: "button",
              "class": "genre-overlay-close-btn genre-overlay-reset-btn",
              title: "Genre-Filter zurücksetzen",
              onClick: () => selectGenreFromSearchOverlay("all")
            }, [
              tpSvgElClient("svg", { "class": "ui-ico ui-ico-xs", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: "M3 12a9 9 0 1 0 3-6.7L3 8" }),
                tpSvgElClient("path", { d: "M3 3v5h5" })
              ]),
              tpElClient("span", { text: "Alle" })
            ])
          );
        }
        headerActions.push(
          tpElClient("button", {
            type: "button",
            "class": "btn close-slate tp-close-btn is-compact genre-overlay-close-btn",
            title: "Schließen (Esc)",
            "aria-label": "Schließen",
            onClick: () => closeSearchGenreDropdownOverlay(true)
          }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
        );
        overlayEl.replaceChildren(
          tpElClient("div", { "class": "genre-overlay-header" }, [
            tpElClient("div", { "class": "genre-overlay-title" }, [
              tpElClient("span", { style: "display:inline-flex;align-items:center;gap:6px" }, [
                tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                  tpSvgElClient("path", { d: "M4 6h16M7 12h10M10 18h4" })
                ]),
                "Genre wählen"
              ]),
              tpElClient("span", { "class": "genre-overlay-type-pills" }, [
                tpElClient("button", {
                  type: "button",
                  "class": "genre-overlay-type-btn" + (isMovie ? " active" : ""),
                  "aria-pressed": isMovie ? "true" : "false",
                  "data-genre-media-type": "m",
                  onClick: (ev) => switchGenreOverlayMediaTypeClient("m", ev)
                }, [
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
                    tpSvgElClient("path", { d: "M7 4v16M17 4v16M7 12h10" })
                  ]),
                  "Filme"
                ]),
                tpElClient("button", {
                  type: "button",
                  "class": "genre-overlay-type-btn" + (!isMovie ? " active" : ""),
                  "aria-pressed": !isMovie ? "true" : "false",
                  "data-genre-media-type": "s",
                  onClick: (ev) => switchGenreOverlayMediaTypeClient("s", ev)
                }, [
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("rect", { x: "2", y: "7", width: "20", height: "14", rx: "2" }),
                    tpSvgElClient("path", { d: "M17 2l-5 5-5-5" })
                  ]),
                  "Serien"
                ])
              ])
            ]),
            tpElClient("div", { style: "display:flex;align-items:center;gap:8px" }, headerActions)
          ]),
          tpElClient("div", { "class": "genre-overlay-grid" }, chipNodes)
        );
      }
