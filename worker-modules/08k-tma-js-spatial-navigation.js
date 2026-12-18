      // =========================================================================
      // SPATIAL NAVIGATION: PFEILTASTEN, ANDROID-TV REMOTE, GAMEPAD, MAUS-HOVER & TYPE-TO-SEARCH
      // Inklusive Select-then-Jump Regel & Hero-Slider Rotations-Navigation!
      // =========================================================================
      const FOCUSABLE_SELECTOR = ".brand-logo, .btn, .tp-keyring-tab, .tp-admin-primary-tab, .tp-kb-help-close-btn, .tv-sofa-btn, .wl-az-btn, .desc-translate-btn, .backup-input, .backup-select, .inp, .sidebar-collapse-btn, .sidebar-menu-row, .top-adj-nav-btn, #topBarBackBtn, .return-last-detail-chip, .detail-collapse-btn, .detail-back-btn, .detail-adj-btn, .detail-kicker-link, .detail-meta-link, .detail-meta-studio, .detail-info-focus-box, .detail-credits-drawer-toggle, .detail-credit-pill, .detail-btn-play-white, .detail-btn-glass, .detail-version-select, .detail-cast-card, .detail-sim-card, .season-tab-btn, .season-options-toggle-btn, .btn-stream-clean, .stream-more-btn, .btn-action-glass, .btn-tool-quiet, .btn-cd-part, .ep-ghost-btn, .delivery-pill-btn, .tma-input, .tma-select, .tma-textarea, #seasonEpQuickSearchInp, #seasonEpQuickSearchClearBtn, #worldsSearchClearBtn, #wishlistSearchClearBtn, .rm-year-clear-btn, .person-spotlight-bio.is-expandable, .media-mode-tab, .card, .ff-tab-btn, .f-pill, .sort-chip, .sort-select, .mode-filter-select, .new-filter-select, .df-btn, .ep-title, .expandable-desc-box.is-long-desc, .expandable-desc-box.is-expanded, .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .hero-meta-year, .hero-meta-genre, .hero-circle-arrow, .hero-dot, .hero-hide-btn, .cinema-dock-btn, .cinema-dock-scrubber, .cinema-top-hud-close, .cinema-pause-center-btn, .cinema-overlay-btn, .world-portal-card, .worlds-search-input, .ac-item, .search-scope-select, .search-genre-trigger-btn, .mobile-search-collapse-btn, .genre-overlay-chip, .genre-overlay-type-btn, .genre-overlay-close-btn, #searchInput, .search-clear-btn, .search-submit-btn, .recent-chip, .recent-strip-scroll-btn, .page-counter-pill, #smartPageIndicatorBtn, .tv-elevator-btn, .rm-entry-card, .rm-ctrl-select, .rm-ctrl-input, .rm-az-chip, .page-jump-btn, .page-step-btn, .page-jump-slider, .page-jump-number-inp, #tpWebStreamUnmuteBtn, #tpWebStreamManualPlayBtn, .tp-overlay-card input[type='checkbox'], .tp-overlay-card summary, #appRoot details > summary, #appRoot input[type='checkbox'], #modalRoot details > summary, #modalRoot input[type='checkbox'], #subModalOverlayRoot details > summary, #subModalOverlayRoot input[type='checkbox'], #manualNoTmdbConfirmModalOverlay details > summary, #manualNoTmdbConfirmModalOverlay input[type='checkbox']";
      const CARD_SUB_SELECTOR = ".card-quick-save, .card-hover-play-btn";
      let currentSpatialEl = null;
      let lastSelectJumpAt = 0;
      let userScrolledRecently = false;
      let lastElevatorReturnEl = null;
      let activeInputProfile = (document.body && document.body.getAttribute("data-tv-profile") === "firetv")
        ? "firetv"
        : (document.body && document.body.getAttribute("data-device") === "tv")
          ? "tv"
          : "keyboard";
      let lastFocusBarCardEl = null;
      let hoverFocusBarClearTimer = null;

      window.addEventListener("wheel", () => { userScrolledRecently = true; }, { passive: true });
      window.addEventListener("touchmove", () => { userScrolledRecently = true; }, { passive: true });

      let _activeCardSubnavEl = null;
      function clearCardSubnavState(exceptCard = null) {
        if (_activeCardSubnavEl && _activeCardSubnavEl !== exceptCard) {
          try { _activeCardSubnavEl.classList.remove("card-subnav-active"); } catch (_e) {}
          _activeCardSubnavEl = null;
        }
      }

      function isCardSubElement(el) {
        return Boolean(el && el.matches && el.matches(CARD_SUB_SELECTOR));
      }

      function isManualNoTmdbModalOpenClient() {
        const el = document.getElementById("manualNoTmdbConfirmModalOverlay");
        return Boolean(el && el.style.display && el.style.display !== "none");
      }

      function getTopTpVaultOverlayClient() {
        return (
          document.getElementById("tpSecureContextGuardModal") ||
          document.getElementById("tpEmergencyVaultConfigOverlay") ||
          document.getElementById("tpLocalTmdbFallbackOverlay") ||
          document.getElementById("tpMtprotoLoginModalOverlay") ||
          document.getElementById("tpBotNotStartedModal") ||
          document.getElementById("tpVaultOpenBrowserModal") ||
          document.getElementById("tpWebCodecHintOverlay") ||
          document.getElementById("tpWebStreamPlayerOverlay") ||
          document.getElementById("tpV1KeyringModalOverlay") ||
          null
        );
      }

      function isHeroSliderBlockingCardBarClient() {
        if (typeof isUserInHeroSliderFront === "function" && isUserInHeroSliderFront()) return true;
        if (document.body) {
          if (document.body.classList.contains("in-hero-slider")) return true;
          if (document.body.classList.contains("hero-slider-expanded") && !document.body.classList.contains("hero-scrolled-past")) {
            return true;
          }
        }
        return false;
      }

      function isAnyBlockingOverlayOpenForCardBarClient() {
        if (isHeroSliderBlockingCardBarClient()) return true;
        const elev = document.getElementById("tvQuickJumpElevator");
        const isRightOverlayOpen = Boolean(
          elev && (elev.classList.contains("has-subpanel") || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded"))
        );
        return Boolean(
          getActiveForegroundCinemaContextClient() ||
          getTopTpVaultOverlayClient() ||
          (state && state.sidebarOpen) ||
          isRightOverlayOpen ||
          isManualNoTmdbModalOpenClient() ||
          document.getElementById("subModalOverlayRoot")?.firstElementChild ||
          document.getElementById("pageJumpModalRoot")?.firstElementChild ||
          document.getElementById("modalRoot")?.firstElementChild ||
          document.getElementById("customDialogRoot")?.firstElementChild ||
          document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
          document.getElementById("lightboxRoot")?.firstElementChild ||
          document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") ||
          document.getElementById("searchAutocompleteBox")?.classList.contains("open") ||
          document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded") ||
          (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient())
        );
      }

      function isCatalogCardDirectlyActiveClient() {
        if (!currentSpatialEl || !currentSpatialEl.classList || !currentSpatialEl.classList.contains("card")) return false;
        if (!document.body.contains(currentSpatialEl)) return false;
        return !isAnyBlockingOverlayOpenForCardBarClient();
      }

      function getCardActionMetaClient(cardEl) {
        if (!cardEl || !cardEl.getAttribute) return null;
        const rawKey = String(cardEl.getAttribute("data-card-key") || "");
        const keyParts = rawKey.split("_");
        const tc = cardEl.getAttribute("data-card-type") || (keyParts[0] === "s" ? "s" : "m");
        const idNum = Number(cardEl.getAttribute("data-card-id") || keyParts[1] || 0);
        const title = String(cardEl.getAttribute("data-card-title") || cardEl.querySelector(".card-title-text")?.textContent || "").trim();
        const year = String(cardEl.getAttribute("data-card-year") || "").trim();
        const rating = String(cardEl.getAttribute("data-card-rating") || "").trim();
        const vip = String(cardEl.getAttribute("data-card-vip") || "").trim();
        const mediaLabel = String(cardEl.getAttribute("data-card-media-label") || (tc === "s" ? "Serie" : "Film")).trim();
        const wlUid = String(cardEl.getAttribute("data-wl-uid") || "").trim();
        const isSaved = cardEl.getAttribute("data-card-saved") === "1" ||
          cardEl.classList.contains("card-saved") ||
          (typeof isMediaSavedInWatchlistClient === "function"
            ? isMediaSavedInWatchlistClient(tc, idNum)
            : (rawKey && typeof savedKeysSet !== "undefined" && savedKeysSet.has(rawKey)));
        return { tc, id: idNum, key: rawKey, title, year, rating, vip, mediaLabel, wlUid, isSaved };
      }

      function triggerCardTrailerByElClient(cardEl, ev = null) {
        const meta = getCardActionMetaClient(cardEl);
        if (!meta || !meta.id) return false;
        if (typeof playInstantTrailerFromCard === "function") {
          playInstantTrailerFromCard(ev, meta.tc, meta.id);
          return true;
        }
        const playBtn = cardEl.querySelector(".card-hover-play-btn");
        if (playBtn) {
          playBtn.click();
          return true;
        }
        return false;
      }

      function triggerCardWishlistByElClient(cardEl, ev = null) {
        const meta = getCardActionMetaClient(cardEl);
        if (!meta) return false;
        if (meta.wlUid) {
          const saveBtn = cardEl.querySelector(".card-quick-save");
          if (saveBtn) {
            saveBtn.click();
            return true;
          }
        }
        if (meta.id && typeof quickToggleCardWishlist === "function") {
          quickToggleCardWishlist(ev, meta.tc, meta.id, meta.title);
          return true;
        }
        const saveBtn = cardEl.querySelector(".card-quick-save");
        if (saveBtn) {
          saveBtn.click();
          return true;
        }
        return false;
      }

      function triggerFocusBarActionClient(action, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        const targetCard = (lastFocusBarCardEl && document.body.contains(lastFocusBarCardEl))
          ? lastFocusBarCardEl
          : (currentSpatialEl && currentSpatialEl.closest ? currentSpatialEl.closest(".card") : null);
        if (!targetCard) return;
        if (action === "details") {
          targetCard.click();
        } else if (action === "trailer") {
          triggerCardTrailerByElClient(targetCard, ev);
        } else if (action === "wishlist") {
          triggerCardWishlistByElClient(targetCard, ev);
        }
      }

      function resolveDefaultInputProfileClient() {
        if (document.body && document.body.getAttribute("data-tv-profile") === "firetv") return "firetv";
        if (document.body && document.body.getAttribute("data-device") === "tv") return "tv";
        return "keyboard";
      }

      let catalogFocusBarFadeTimer = null;
      let catalogFocusShortcutsIntroActive = false;
      let catalogFocusShortcutsIntroDone = false;
      let catalogFocusShortcutsIntroTimer = null;
      let catalogFocusBarHovered = false;
      let catalogFocusBarHoverBound = false;

      function scheduleCatalogFocusBarAutoFadeClient(durationMs = 2500) {
        if (catalogFocusBarFadeTimer) {
          clearTimeout(catalogFocusBarFadeTimer);
          catalogFocusBarFadeTimer = null;
        }
        if (catalogFocusBarHovered) return;
        const safeMs = Math.max(800, Number(durationMs) || 2500);
        catalogFocusBarFadeTimer = setTimeout(() => {
          catalogFocusBarFadeTimer = null;
          if (catalogFocusBarHovered) return;
          const barEl = document.getElementById("catalogFocusInfoBar");
          if (barEl) barEl.classList.remove("visible");
        }, safeMs);
      }

      let catalogFocusBarSyncTimer = null;
      let catalogFocusBarSyncRaf = 0;

      function syncCatalogFocusInfoBarClient(explicitCardEl = undefined) {
        if (catalogFocusBarSyncTimer) {
          clearTimeout(catalogFocusBarSyncTimer);
          catalogFocusBarSyncTimer = null;
        }
        if (catalogFocusBarSyncRaf && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(catalogFocusBarSyncRaf);
          catalogFocusBarSyncRaf = 0;
        }
        const bar = document.getElementById("catalogFocusInfoBar");
        if (!bar) return;
        if (!catalogFocusBarHoverBound && !(document.body && document.body.getAttribute("data-device") === "tv")) {
          catalogFocusBarHoverBound = true;
          bar.addEventListener("mouseenter", () => {
            catalogFocusBarHovered = true;
            if (catalogFocusBarFadeTimer) {
              clearTimeout(catalogFocusBarFadeTimer);
              catalogFocusBarFadeTimer = null;
            }
          });
          bar.addEventListener("mouseleave", () => {
            catalogFocusBarHovered = false;
            if (bar.classList.contains("visible") && !catalogFocusShortcutsIntroActive) {
              scheduleCatalogFocusBarAutoFadeClient(2500);
            }
          });
        }
        if (isAnyBlockingOverlayOpenForCardBarClient()) {
          if (catalogFocusBarFadeTimer) {
            clearTimeout(catalogFocusBarFadeTimer);
            catalogFocusBarFadeTimer = null;
          }
          if (hoverFocusBarClearTimer) {
            clearTimeout(hoverFocusBarClearTimer);
            hoverFocusBarClearTimer = null;
          }
          catalogFocusBarHovered = false;
          bar.classList.remove("visible");
          lastFocusBarCardEl = null;
          return;
        }
        const isSmallMobile = (window.innerWidth || 1024) <= 640;
        if (isSmallMobile && !isKeyboardNavActive) {
          bar.classList.remove("visible");
          return;
        }
        let cardEl = null;
        if (explicitCardEl === null) {
          cardEl = null;
        } else if (explicitCardEl && explicitCardEl.classList && explicitCardEl.classList.contains("card")) {
          cardEl = explicitCardEl;
        } else if (currentSpatialEl && currentSpatialEl.closest) {
          cardEl = currentSpatialEl.closest(".card");
        }
        if (!cardEl || !document.body.contains(cardEl)) {
          if (catalogFocusBarFadeTimer) {
            clearTimeout(catalogFocusBarFadeTimer);
            catalogFocusBarFadeTimer = null;
          }
          bar.classList.remove("visible");
          lastFocusBarCardEl = null;
          return;
        }
        const meta = getCardActionMetaClient(cardEl);
        if (!meta || !meta.title) {
          bar.classList.remove("visible");
          return;
        }
        const prevCardEl = lastFocusBarCardEl;
        lastFocusBarCardEl = cardEl;

        // Einmaliger 5-Sekunden-Hinweis beim allerersten Cover-Fokus (Shortcuts unten + Seitenmenü-Rand-Laschen synchron)
        if (!catalogFocusShortcutsIntroDone && !catalogFocusShortcutsIntroActive) {
          catalogFocusShortcutsIntroActive = true;
          if (typeof triggerSideEdgeHintsAutoFadeClient === "function") {
            triggerSideEdgeHintsAutoFadeClient(5000, "intro");
          }
          if (catalogFocusShortcutsIntroTimer) {
            clearTimeout(catalogFocusShortcutsIntroTimer);
          }
          catalogFocusShortcutsIntroTimer = setTimeout(() => {
            catalogFocusShortcutsIntroTimer = null;
            catalogFocusShortcutsIntroActive = false;
            catalogFocusShortcutsIntroDone = true;
            if (!catalogFocusBarHovered) {
              const liveBar = document.getElementById("catalogFocusInfoBar");
              if (liveBar) liveBar.classList.remove("visible");
            }
          }, 5000);
        }

        const showShortcutsNow = catalogFocusShortcutsIntroActive && !catalogFocusShortcutsIntroDone;
        const profile = activeInputProfile || resolveDefaultInputProfileClient();
        const saveLabel = meta.isSaved ? "Entfernen" : "Merken";

        let hintsHtml = "";
        if (showShortcutsNow) {
          if (profile === "firetv") {
            hintsHtml =
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'details\\',event)"><kbd>OK</kbd> Details</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'trailer\\',event)"><kbd>⏯</kbd> Trailer</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'wishlist\\',event)"><kbd>OK halten</kbd> ' + saveLabel + '</button>' +
              '<span class="cfi-hint-btn is-static"><kbd>⏪/⏩</kbd> Blättern</span>';
          } else if (profile === "tv") {
            hintsHtml =
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'details\\',event)"><kbd>OK</kbd> Details</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'trailer\\',event)"><kbd>⏯</kbd> Trailer</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'wishlist\\',event)"><kbd>OK halten</kbd> ' + saveLabel + '</button>';
          } else if (profile === "gamepad-ps") {
            hintsHtml =
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'details\\',event)"><kbd>✕</kbd> Details</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'trailer\\',event)"><kbd>✕ halten</kbd> Trailer</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'wishlist\\',event)"><kbd>□</kbd> ' + saveLabel + '</button>';
          } else if (profile === "gamepad-xbox") {
            hintsHtml =
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'details\\',event)"><kbd>A</kbd> Details</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'trailer\\',event)"><kbd>A halten</kbd> Trailer</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'wishlist\\',event)"><kbd>X</kbd> ' + saveLabel + '</button>';
          } else {
            hintsHtml =
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'details\\',event)"><kbd>Enter</kbd> Details</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'trailer\\',event)"><kbd>Leertaste</kbd> Trailer</button>' +
              '<button type="button" class="cfi-hint-btn" onclick="triggerFocusBarActionClient(\\'wishlist\\',event)"><kbd>Enter halten</kbd> ' + saveLabel + '</button>';
          }
        }

        const metaParts = [];
        if (meta.rating && meta.rating !== "–") {
          metaParts.push('<span class="cfi-rating">★ ' + esc(meta.rating) + '</span>');
        }
        if (meta.year && meta.year !== "–") {
          metaParts.push('<span>' + esc(meta.year) + '</span>');
        }
        if (meta.mediaLabel) {
          metaParts.push('<span>' + esc(meta.mediaLabel) + '</span>');
        }
        const vipDotHtml = meta.vip ? '<span class="cfi-vip-dot" title="VIP: ' + esc(meta.vip) + '"></span>' : '';
        const savedMarkHtml = meta.isSaved ? '<span class="cfi-saved-mark" title="In Merkliste">✓</span>' : '';

        const nextRenderSig =
          (showShortcutsNow ? "1" : "0") + "|" +
          profile + "|" +
          (meta.key || "") + "|" +
          (meta.title || "") + "|" +
          (meta.rating || "") + "|" +
          (meta.year || "") + "|" +
          (meta.mediaLabel || "") + "|" +
          (meta.vip || "") + "|" +
          (meta.isSaved ? "1" : "0");

        if (bar._lastRenderSig !== nextRenderSig) {
          bar._lastRenderSig = nextRenderSig;
          bar.classList.toggle("is-title-only", !showShortcutsNow);
          tpMountSafeTemplateClient(bar, '<div class="cfi-left">' +
              vipDotHtml +
              '<span class="cfi-title">' + esc(meta.title) + '</span>' +
              (metaParts.length ? ('<span class="cfi-meta">' + metaParts.join('<span>·</span>') + '</span>') : '') +
              savedMarkHtml +
            '</div>' +
            (showShortcutsNow ? ('<span class="cfi-divider"></span><div class="cfi-hints">' + hintsHtml + '</div>') : ''));
        }

        bar.classList.add("visible");
        if (!showShortcutsNow && (cardEl !== prevCardEl || !catalogFocusBarFadeTimer)) {
          scheduleCatalogFocusBarAutoFadeClient(2500);
        }
        const ctrlHud = document.getElementById("controllerHudBar");
        if (ctrlHud) ctrlHud.classList.remove("visible");
      }

      function scheduleCatalogFocusInfoBarSyncClient() {
        if (catalogFocusBarSyncTimer) {
          clearTimeout(catalogFocusBarSyncTimer);
          catalogFocusBarSyncTimer = null;
        }
        if (catalogFocusBarSyncRaf && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(catalogFocusBarSyncRaf);
          catalogFocusBarSyncRaf = 0;
        }
        const isTvMode = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        if (isTvMode) {
          catalogFocusBarSyncTimer = setTimeout(() => {
            catalogFocusBarSyncTimer = null;
            syncCatalogFocusInfoBarClient();
          }, 180);
        } else if (typeof requestAnimationFrame === "function") {
          catalogFocusBarSyncRaf = requestAnimationFrame(() => {
            catalogFocusBarSyncRaf = 0;
            syncCatalogFocusInfoBarClient();
          });
        } else {
          syncCatalogFocusInfoBarClient();
        }
      }

      function getActiveForegroundCinemaContextClient() {
        const elev = document.getElementById("tvQuickJumpElevator");
        const isRightOverlayOpen = Boolean(
          elev && (elev.classList.contains("has-subpanel") || elev.classList.contains("is-hover-expanded"))
        );
        const isBlockedByOverlay = Boolean(
          getTopTpVaultOverlayClient() ||
          (state && state.sidebarOpen) ||
          isRightOverlayOpen ||
          isManualNoTmdbModalOpenClient() ||
          document.getElementById("subModalOverlayRoot")?.firstElementChild ||
          document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") ||
          document.getElementById("searchAutocompleteBox")?.classList.contains("open") ||
          document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded") ||
          document.getElementById("customDialogRoot")?.firstElementChild ||
          document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
          document.getElementById("lightboxRoot")?.firstElementChild
        );
        if (isBlockedByOverlay) return null;
        const modalHasContent = Boolean(document.getElementById("modalRoot")?.firstElementChild);
        if (modalHasContent) {
          const detailStage = document.getElementById("detailHeroStageEl");
          if (detailStage && detailStage.classList.contains("is-trailer-foreground-mode")) {
            return {
              mode: "detail",
              prefix: "detail",
              stageEl: detailStage,
              isPaused: detailStage.classList.contains("is-cinema-paused"),
              isEnded: detailStage.classList.contains("is-cinema-ended"),
              isStarting: detailStage.classList.contains("is-cinema-starting")
            };
          }
          return null;
        }
        const heroStage = document.getElementById("heroStageEl");
        if (heroStage && heroStage.classList.contains("is-trailer-foreground-mode")) {
          return {
            mode: "hero",
            prefix: "hero",
            stageEl: heroStage,
            isPaused: heroStage.classList.contains("is-cinema-paused"),
            isEnded: heroStage.classList.contains("is-cinema-ended"),
            isStarting: heroStage.classList.contains("is-cinema-starting")
          };
        }
        return null;
      }

      function wakeActiveCinemaDockClient(ctx) {
        if (!ctx) return;
        if (ctx.mode === "detail" && typeof wakeDetailCinemaDockClient === "function") {
          wakeDetailCinemaDockClient();
        } else if (ctx.mode === "hero" && typeof wakeHeroCinemaDockClient === "function") {
          wakeHeroCinemaDockClient();
        }
      }

      function cancelActiveCinemaEndcardCountdownClient(ctx) {
        if (!ctx || !ctx.isEnded) return;
        if (ctx.mode === "detail" && typeof cancelDetailCinemaEndcardCountdownClient === "function") {
          cancelDetailCinemaEndcardCountdownClient(true);
        } else if (ctx.mode === "hero" && typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
      }

      function isCinemaControlElementInteractiveClient(el) {
        if (!el || el.disabled) return false;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 2 && r.height > 2;
      }

      let lastFocusedCinemaDockBtnId = "";

      function getCinemaControlRowsClient(ctx) {
        if (!ctx) return [];
        const p = ctx.prefix;
        const rows = [];

        const topClose = document.getElementById(p + "CinemaTopCloseBtn");
        if (isCinemaControlElementInteractiveClient(topClose)) {
          rows.push([topClose]);
        }

        if (ctx.isEnded) {
          const endOverlay = document.getElementById(p + "CinemaEndOverlay");
          if (endOverlay) {
            const endBtns = Array.from(endOverlay.querySelectorAll("button.cinema-overlay-btn")).filter(isCinemaControlElementInteractiveClient);
            if (endBtns.length) rows.push(endBtns);
          }
        } else if (ctx.isPaused) {
          const centerPlay = document.getElementById(p + "CinemaCenterPlayBtn");
          if (isCinemaControlElementInteractiveClient(centerPlay)) {
            rows.push([centerPlay]);
          }
          const pauseCurtain = document.getElementById(p + "CinemaPauseCurtain");
          if (pauseCurtain) {
            const pauseBtns = Array.from(pauseCurtain.querySelectorAll("button.cinema-overlay-btn")).filter(isCinemaControlElementInteractiveClient);
            if (pauseBtns.length) rows.push(pauseBtns);
          }
        }

        const dock = document.getElementById(p + "CinemaPlayerDock");
        if (dock) {
          // Tier 1: Eigene Zeitleisten-Zeile (Pfeil ↑ aus der Steuerung springt hierher, ←/→ spulen ±10s, ↓ kehrt zurück)
          const scrubber = document.getElementById(p + "CinemaScrubber");
          if (isCinemaControlElementInteractiveClient(scrubber)) {
            rows.push([scrubber]);
          }
          // Tier 2: Reine Button-Steuerleiste (←/→ laufen komplett frei von links nach rechts ohne jemals an Lautstärke hängen zu bleiben!)
          const dockControls = Array.from(dock.querySelectorAll("button.cinema-dock-btn")).filter(isCinemaControlElementInteractiveClient);
          if (dockControls.length) rows.push(dockControls);
        }
        return rows;
      }

      function getCinemaFocusableElementsClient(ctx) {
        return getCinemaControlRowsClient(ctx).flat();
      }

      function navigateCinemaPlayerFocusClient(dir, ctx, opts = {}) {
        if (!ctx) return false;
        const isTabNav = Boolean(opts && opts.isTabNav);
        wakeActiveCinemaDockClient(ctx);
        cancelActiveCinemaEndcardCountdownClient(ctx);
        const p = ctx.prefix;

        // Tab / Shift+Tab wandert linear durch alle Steuerelemente ohne von Scrubber/Lautstärke abgefangen zu werden
        if (isTabNav) {
          const flatEls = getCinemaFocusableElementsClient(ctx);
          if (!flatEls.length) return false;
          const idx = flatEls.indexOf(currentSpatialEl);
          const step = dir === "left" ? -1 : 1;
          const nextEl = idx === -1
            ? flatEls[step > 0 ? 0 : flatEls.length - 1]
            : flatEls[(idx + step + flatEls.length) % flatEls.length];
          if (nextEl && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(nextEl, false);
            if (nextEl.tagName === "BUTTON" || nextEl.tagName === "INPUT") {
              try { nextEl.focus({ preventScroll: true }); } catch (_ft) {}
            }
          }
          return true;
        }

        // Auf dem Lautstärke-Button regeln Pfeil ↑ / ↓ stufenlos die Lautstärke (±10%), während ← / → direkt zu den Nachbar-Buttons wechseln!
        if (currentSpatialEl && currentSpatialEl.id === p + "CinemaMuteBtn" && (dir === "up" || dir === "down")) {
          const volDelta = dir === "up" ? 10 : -10;
          if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
            syncCinemaVolPopoverFocusStateClient(currentSpatialEl);
          }
          if (ctx.mode === "detail" && typeof adjustDetailCinemaVolumeStepClient === "function") adjustDetailCinemaVolumeStepClient(volDelta);
          else if (ctx.mode === "hero" && typeof adjustHeroCinemaVolumeStepClient === "function") adjustHeroCinemaVolumeStepClient(volDelta);
          return true;
        }

        // Auf der eigenen Zeitleisten-Zeile (Scrubber) spulen ← / → gezielt ±10s, während ↑ / ↓ die Zeile sofort verlassen!
        if (currentSpatialEl && currentSpatialEl.id === p + "CinemaScrubber" && (dir === "left" || dir === "right")) {
          const stepSign = dir === "right" ? 1 : -1;
          if (ctx.mode === "detail" && typeof seekDetailCinemaRelativeClient === "function") seekDetailCinemaRelativeClient(stepSign * 10);
          else if (ctx.mode === "hero" && typeof seekHeroCinemaRelativeClient === "function") seekHeroCinemaRelativeClient(stepSign * 10);
          return true;
        }

        const rows = getCinemaControlRowsClient(ctx);
        if (!rows.length) return false;

        let curRowIdx = -1;
        let curColIdx = -1;
        for (let r = 0; r < rows.length; r++) {
          const c = rows[r].indexOf(currentSpatialEl);
          if (c !== -1) {
            curRowIdx = r;
            curColIdx = c;
            break;
          }
        }

        if (curRowIdx === -1) {
          const defaultTarget = ctx.isEnded
            ? (document.getElementById(p + "CinemaEndPrimaryBtn") || rows[0][0])
            : ctx.isPaused
              ? (document.getElementById(p + "CinemaPauseResumeBtn") || document.getElementById(p + "CinemaCenterPlayBtn") || rows[rows.length - 1][0])
              : (document.getElementById(p + "CinemaPlayBtn") || rows[rows.length - 1][0]);
          if (defaultTarget && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(defaultTarget, false);
            if (defaultTarget.tagName === "BUTTON") {
              try { defaultTarget.focus({ preventScroll: true }); } catch (_fe) {}
            }
          }
          return true;
        }

        if (currentSpatialEl && currentSpatialEl.classList && currentSpatialEl.classList.contains("cinema-dock-btn") && currentSpatialEl.id) {
          lastFocusedCinemaDockBtnId = currentSpatialEl.id;
        }

        let targetEl = null;
        if (dir === "left" || dir === "right") {
          const curRow = rows[curRowIdx];
          if (curRow.length === 1) {
            targetEl = curRow[0];
          } else {
            const delta = dir === "right" ? 1 : -1;
            const nextCol = (curColIdx + delta + curRow.length) % curRow.length;
            targetEl = curRow[nextCol];
          }
        } else if (dir === "up" || dir === "down") {
          const nextRowIdx = dir === "up"
            ? Math.max(0, curRowIdx - 1)
            : Math.min(rows.length - 1, curRowIdx + 1);
          const targetRow = rows[nextRowIdx];
          if (targetRow.length === 1) {
            targetEl = targetRow[0];
          } else if (currentSpatialEl && currentSpatialEl.id === p + "CinemaScrubber" && dir === "down") {
            // Vom vollbreiten Scrubber nach unten direkt zurück zum zuletzt genutzten Dock-Button (oder Play)
            const remembered = lastFocusedCinemaDockBtnId ? document.getElementById(lastFocusedCinemaDockBtnId) : null;
            targetEl = (remembered && targetRow.includes(remembered))
              ? remembered
              : (document.getElementById(p + "CinemaPlayBtn") || targetRow[0]);
          } else {
            const curRect = currentSpatialEl.getBoundingClientRect();
            const curCx = curRect.left + curRect.width / 2;
            let bestEl = targetRow[0];
            let bestDist = Infinity;
            for (const cand of targetRow) {
              const cr = cand.getBoundingClientRect();
              const dist = Math.abs((cr.left + cr.width / 2) - curCx);
              if (dist < bestDist) {
                bestDist = dist;
                bestEl = cand;
              }
            }
            targetEl = bestEl;
          }
        }

        if (targetEl && typeof jumpSpatialFocus === "function") {
          if (targetEl.classList && targetEl.classList.contains("cinema-dock-btn") && targetEl.id) {
            lastFocusedCinemaDockBtnId = targetEl.id;
          }
          jumpSpatialFocus(targetEl, false);
          if (targetEl.tagName === "BUTTON") {
            try { targetEl.focus({ preventScroll: true }); } catch (_fe2) {}
          }
        }
        return true;
      }

      function confirmCinemaPlayerFocusClient(ctx) {
        if (!ctx) return false;
        wakeActiveCinemaDockClient(ctx);
        cancelActiveCinemaEndcardCountdownClient(ctx);
        const p = ctx.prefix;
        const activeNodes = getCinemaFocusableElementsClient(ctx);
        if (currentSpatialEl && activeNodes.includes(currentSpatialEl)) {
          if (currentSpatialEl.id === p + "CinemaScrubber") {
            if (ctx.mode === "detail" && typeof toggleDetailCinemaPlayPauseClient === "function") toggleDetailCinemaPlayPauseClient();
            else if (ctx.mode === "hero" && typeof toggleHeroCinemaPlayPauseClient === "function") toggleHeroCinemaPlayPauseClient();
            return true;
          }
          if (currentSpatialEl.id === p + "CinemaMuteBtn") {
            if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
              syncCinemaVolPopoverFocusStateClient(currentSpatialEl);
            }
            currentSpatialEl.click();
            return true;
          }
          currentSpatialEl.click();
          return true;
        }
        if (ctx.isEnded) {
          const primaryEnd = document.getElementById(p + "CinemaEndPrimaryBtn");
          if (primaryEnd) {
            primaryEnd.click();
            return true;
          }
        }
        if (ctx.mode === "detail" && typeof toggleDetailCinemaPlayPauseClient === "function") toggleDetailCinemaPlayPauseClient();
        else if (ctx.mode === "hero" && typeof toggleHeroCinemaPlayPauseClient === "function") toggleHeroCinemaPlayPauseClient();
        return true;
      }

      let spatialTickRectCache = null;
      let spatialTickRectCacheTs = 0;
      let spatialTickRectCacheScrollY = -1;

      function getCachedSpatialRect(el) {
        if (!el) return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
        const now = Date.now();
        const curWinY = window.scrollY || window.pageYOffset || 0;
        if (!spatialTickRectCache || (now - spatialTickRectCacheTs) > 45 || spatialTickRectCacheScrollY !== curWinY) {
          spatialTickRectCache = new WeakMap();
          spatialTickRectCacheTs = now;
          spatialTickRectCacheScrollY = curWinY;
        }
        let r = spatialTickRectCache.get(el);
        if (!r) {
          r = el.getBoundingClientRect();
          spatialTickRectCache.set(el, r);
        }
        return r;
      }

      let _spatialVisibleFocusablesCache = null;
      let _spatialVisibleFocusablesCacheTs = 0;

      function invalidateSpatialVisibleFocusablesCache() {
        _spatialVisibleFocusablesCache = null;
        _spatialVisibleFocusablesCacheTs = 0;
        spatialTickRectCache = null;
        spatialTickRectCacheTs = 0;
        spatialTickRectCacheScrollY = -1;
      }
      window.invalidateSpatialVisibleFocusablesCache = invalidateSpatialVisibleFocusablesCache;

      function invalidateSpatialTickRectCache() {
        invalidateSpatialVisibleFocusablesCache();
      }

      function getVisibleFocusables() {
        const activeCinemaCtx = getActiveForegroundCinemaContextClient();
        if (activeCinemaCtx) {
          return getCinemaFocusableElementsClient(activeCinemaCtx);
        }
        const nowVisTs = Date.now();
        if (_spatialVisibleFocusablesCache && (nowVisTs - _spatialVisibleFocusablesCacheTs) <= 32) {
          return _spatialVisibleFocusablesCache;
        }
        const secureCtxGuardEl = document.getElementById("tpSecureContextGuardModal");
        const emergencyCfgEl = document.getElementById("tpEmergencyVaultConfigOverlay");
        const localTmdbFallbackEl = document.getElementById("tpLocalTmdbFallbackOverlay");
        const mtprotoLoginEl = document.getElementById("tpMtprotoLoginModalOverlay");
        const botNotStartedEl = document.getElementById("tpBotNotStartedModal");
        const openBrowserEl = document.getElementById("tpVaultOpenBrowserModal");
        const webCodecHintEl = document.getElementById("tpWebCodecHintOverlay");
        const webPlayerEl = document.getElementById("tpWebStreamPlayerOverlay");
        const v1KeyringEl = document.getElementById("tpV1KeyringModalOverlay");
        const dialogEl = document.getElementById("customDialogRoot");
        const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
        const subModalEl = document.getElementById("subModalOverlayRoot");
        const spotlightEl = document.getElementById("personSpotlightOverlayRoot");
        const modalEl = document.getElementById("modalRoot");
        const topUnifiedHeader = document.getElementById("topUnifiedBar");
        const lbEl = document.getElementById("lightboxRoot");
        const sidebarEl = document.getElementById("filterSidebarDrawer");
        const genreDropdownEl = document.getElementById("searchGenreDropdownOverlay");
        const resultsGridEl = document.getElementById("resultsGridContainer");
        const elevEl = document.getElementById("tvQuickJumpElevator");
        const rightSubEl = document.getElementById("rightMenuSubPanel");
        const isManual900mActive = isManualNoTmdbModalOpenClient();
        const isSubModalActive = Boolean(subModalEl && subModalEl.firstElementChild);
        const isSpotlightActive = Boolean(spotlightEl && spotlightEl.firstElementChild);
        const isGenreDropdownActive = Boolean(genreDropdownEl && genreDropdownEl.classList.contains("open"));
        const isModalActive = Boolean(modalEl && modalEl.firstElementChild);
        const isRightSubPanelOpen = Boolean(
          elevEl &&
          rightSubEl &&
          elevEl.classList.contains("has-subpanel") &&
          !elevEl.classList.contains("is-dismissed") &&
          rightSubEl.firstElementChild
        );
        const isRightElevatorActive = Boolean(
          elevEl &&
          !elevEl.classList.contains("is-dismissed") &&
          currentSpatialEl &&
          elevEl.contains(currentSpatialEl)
        );
        const topVaultOverlayEl =
          emergencyCfgEl ||
          localTmdbFallbackEl ||
          mtprotoLoginEl ||
          botNotStartedEl ||
          openBrowserEl ||
          webCodecHintEl ||
          webPlayerEl ||
          v1KeyringEl ||
          null;
        const isModalOverlayDialogActive = Boolean(
          isModalActive && modalEl && modalEl.querySelector && modalEl.querySelector(".tp-overlay-backdrop")
        );
        const scopeRoot = secureCtxGuardEl
          ? secureCtxGuardEl
          : (dialogEl && dialogEl.firstElementChild)
            ? dialogEl
            : topVaultOverlayEl
              ? topVaultOverlayEl
              : isManual900mActive
                ? manual900mEl
                : isSubModalActive
                  ? subModalEl
                  : (lbEl && lbEl.firstElementChild)
                    ? lbEl
                    : isSpotlightActive
                      ? spotlightEl
                      : isModalOverlayDialogActive
                        ? modalEl
                        : (state.sidebarOpen && sidebarEl)
                          ? sidebarEl
                          : isGenreDropdownActive
                            ? genreDropdownEl
                            : isModalActive
                              ? modalEl
                              : (isRightSubPanelOpen || isRightElevatorActive)
                                ? elevEl
                                : document.body;
        const isModalOverlayDialogNow = Boolean(
          scopeRoot === modalEl &&
          modalEl &&
          modalEl.querySelector &&
          modalEl.querySelector(".tp-overlay-backdrop")
        );
        const isDetailCurtainClosedNow = Boolean(
          scopeRoot === modalEl &&
          !isModalOverlayDialogNow &&
          typeof isDetailCurtainCollapsedClient === "function" &&
          isDetailCurtainCollapsedClient()
        );
        const curFocusInHeaderNow = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          topUnifiedHeader &&
          topUnifiedHeader.contains(currentSpatialEl)
        );
        let nodes = Array.from(scopeRoot.querySelectorAll(FOCUSABLE_SELECTOR));
        if (scopeRoot === modalEl && !isModalOverlayDialogNow && !state.sidebarOpen && topUnifiedHeader && (!isDetailCurtainClosedNow || curFocusInHeaderNow)) {
          const headerNodes = Array.from(topUnifiedHeader.querySelectorAll(FOCUSABLE_SELECTOR));
          if (headerNodes.length > 0) {
            nodes = Array.from(new Set([...headerNodes, ...nodes]));
          }
        }
        const resultsGridVisible = Boolean(resultsGridEl && resultsGridEl.offsetParent !== null);
        const isModalScope = scopeRoot === modalEl;
        const isRightMenuScope = scopeRoot === elevEl;
        const filteredResult = nodes.filter(el => {
          if (el.disabled || el.hidden || el.style.display === "none" || el.style.visibility === "hidden") return false;
          if (!state.sidebarOpen && sidebarEl && sidebarEl.contains(el)) return false;
          const cl = el.classList;
          // Bereits aktiver Modus-Tab (Filme oder Serien) wird in der Topbar-Navigation übersprungen -> spart 1 Klick zur Seite!
          if (cl && cl.contains("media-mode-tab") && (cl.contains("active-movie") || cl.contains("active-series"))) return false;
          if (cl && (cl.contains("cinema-dock-btn") || cl.contains("cinema-dock-scrubber") || cl.contains("cinema-vol-step-btn") || cl.contains("cinema-top-hud-close") || cl.contains("cinema-pause-center-btn") || cl.contains("cinema-overlay-btn"))) return false;
          if (isRightMenuScope) {
            if (cl && (cl.contains("rm-entry-card") || cl.contains("rm-load-more-btn") || cl.contains("rm-az-chip"))) {
              return el.offsetParent !== null;
            }
            if (cl && cl.contains("tv-elevator-btn")) {
              return !(document.body && document.body.classList.contains("in-hero-slider")) && !isModalActive;
            }
            return el.offsetParent !== null;
          }
          if (cl && cl.contains("detail-info-focus-box")) {
            if (el.getAttribute("data-focus-group-active") === "1") return false;
            if (!el.querySelector(".detail-credit-pill")) return false;
          }
          if (el.closest) {
            if (el.closest(".hero-curtain-shell.is-collapsed")) return false;
            if (el.closest(".detail-curtain-shell.is-collapsed")) return false;
            if (el.closest(".detail-credits-drawer-panel[hidden]")) return false;
            if (el.closest(".is-trailer-foreground-mode .detail-hero-content, .is-trailer-foreground-mode .hero-content, .is-trailer-foreground-mode .hero-bottom-bar")) return false;
            if (
              document.body &&
              document.body.classList.contains("hero-slider-expanded") &&
              !document.body.classList.contains("hero-scrolled-past") &&
              el.closest("#heroBannerSlot + .section")
            ) {
              return false;
            }
            const hostFocusBox = el.closest(".detail-info-focus-box");
            if (hostFocusBox && hostFocusBox !== el && hostFocusBox.getAttribute("data-focus-group-active") !== "1") {
              return false;
            }
            if (isModalScope && !isDetailCurtainClosedNow && el.closest("#detailContentBodyEl")) return false;
            // Fixierter Sticky-Mini-Header kollidiert beim Hoch/Runter-Scrollen im Detail-Modal mit Episoden/Cast -> für Tastatur/TV-Nav ausschließen (alle Aktionen liegen sauber auf der Hero-Stage)
            if (el.closest("#detailStickyMiniHeader, .detail-sticky-mini-header")) return false;
            // Player-Controls, Top-HUD, Pause- & Endcard-Overlays dürfen NUR fokussierbar sein, wenn der Trailer-Player im Vordergrund aktiv ist!
            if (el.closest(".detail-cinema-player-dock, .hero-cinema-player-dock, .cinema-top-hud, .cinema-pause-bottom-curtain, .cinema-end-overlay")) return false;
          }
          if (cl && cl.contains("tv-elevator-btn")) {
            return !(document.body && document.body.classList.contains("in-hero-slider")) && !isModalActive;
          }
          const isGridCard = Boolean(cl && cl.contains("card") && resultsGridEl && resultsGridEl.contains(el));
          if (isGridCard) {
            return resultsGridVisible;
          }
          if (isModalScope && cl && (
            cl.contains("detail-cast-card") ||
            cl.contains("detail-sim-card") ||
            cl.contains("ep-title") ||
            cl.contains("season-tab-btn") ||
            cl.contains("season-options-toggle-btn") ||
            cl.contains("btn-stream-clean") ||
            cl.contains("stream-more-btn") ||
            cl.contains("btn-action-glass") ||
            cl.contains("btn-tool-quiet") ||
            cl.contains("btn-cd-part") ||
            cl.contains("ep-ghost-btn") ||
            cl.contains("delivery-pill-btn") ||
            cl.contains("detail-info-focus-box") ||
            cl.contains("detail-credits-drawer-toggle") ||
            cl.contains("detail-credit-pill")
          )) {
            if (el.offsetParent === null) return false;
            const mr = getCachedSpatialRect(el);
            return mr.width > 4 && mr.height > 4;
          }
          const hasOffsetParent = el.offsetParent !== null;
          const minDim = (cl && cl.contains("hero-dot")) ? 2 : 4;
          const r = getCachedSpatialRect(el);
          if (r.width <= minDim || r.height <= minDim) return false;
          if (el.style.opacity === "0" || el.style.pointerEvents === "none") return false;
          const style = window.getComputedStyle(el);
          // WICHTIG: Niemals style.pointerEvents === "none" prüfen, da body.kb-nav-active bewusst global
          // pointer-events: none !important auf #appRoot/*, header/*, #modalRoot/* setzt, um Maus-Hover im Tastatur-Modus zu unterdrücken!
          if (style.display === "none" || style.visibility === "hidden") {
            return false;
          }
          if (el.closest && el.closest(".is-trailer-foreground-mode .detail-hero-content, .is-trailer-foreground-mode .hero-content, .is-trailer-foreground-mode .hero-bottom-bar")) {
            return false;
          }
          if (parseFloat(style.opacity || "1") <= 0.01 && (!style.animationName || style.animationName === "none")) {
            return false;
          }
          if (!hasOffsetParent && style.position !== "fixed" && style.position !== "sticky") {
            return false;
          }
          // Strukturelle Vorfahren-Prüfung (ohne transiente CSS-Opacity-Transitions & ohne falsches pointer-events-Erben)
          let anc = el.parentElement;
          let ancDepth = 0;
          while (anc && anc !== document.body && anc !== document.documentElement && ancDepth < 6) {
            if (anc.hidden) return false;
            const acs = window.getComputedStyle(anc);
            if (acs.display === "none" || acs.visibility === "hidden") {
              return false;
            }
            anc = anc.parentElement;
            ancDepth++;
          }
          return true;
        });
        _spatialVisibleFocusablesCache = filteredResult;
        _spatialVisibleFocusablesCacheTs = nowVisTs;
        return filteredResult;
      }

      // Strenge, einheitliche Sichtbarkeitsprüfung für alle Navigations-, Sprung- & Fokus-Ziele (schließt unsichtbare Objekte strukturell aus,
      // blockiert aber NIEMALS frische Einblend-Animationen/Transitions wie detailBackdropOpenIn, detail-curtain-shell oder detail-content-body!)
      function isSpatialElTrulyVisibleClient(el, minDimOverride) {
        if (!el || !el.isConnected || el.disabled || el.hidden) return false;
        if (el.style && (el.style.display === "none" || el.style.visibility === "hidden" || el.style.opacity === "0" || el.style.pointerEvents === "none")) {
          return false;
        }
        const cl = el.classList;
        if (cl && cl.contains("detail-info-focus-box")) {
          const hasAnyNestedPill = Array.from(el.querySelectorAll(".detail-credit-pill")).some(p => p && !p.disabled && !p.hidden && p.style.display !== "none");
          if (!hasAnyNestedPill) return false;
        }
        if (el.closest) {
          if (el.closest(".hero-curtain-shell.is-collapsed, .detail-curtain-shell.is-collapsed, .detail-credits-drawer-panel[hidden], #detailStickyMiniHeader, .detail-sticky-mini-header, .is-trailer-foreground-mode .detail-hero-content, .is-trailer-foreground-mode .hero-content, .is-trailer-foreground-mode .hero-bottom-bar")) {
            return false;
          }
          if (el.closest("#detailContentBodyEl")) {
            const isCurtainClosedNow = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
            if (!isCurtainClosedNow && document.body && document.body.classList.contains("modal-open-pause-hero")) {
              return false;
            }
          }
          if (
            document.body &&
            document.body.classList.contains("hero-slider-expanded") &&
            !document.body.classList.contains("hero-scrolled-past") &&
            el.closest("#heroBannerSlot + .section")
          ) {
            return false;
          }
        }
        const minDim = typeof minDimOverride === "number" ? minDimOverride : ((cl && cl.contains("hero-dot")) ? 2 : 4);
        const r = getCachedSpatialRect(el);
        if (!r || r.width <= minDim || r.height <= minDim) return false;
        const cs = window.getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") {
          return false;
        }
        if (parseFloat(cs.opacity || "1") <= 0.01 && (!cs.animationName || cs.animationName === "none")) {
          return false;
        }
        if (el.offsetParent === null && cs.position !== "fixed" && cs.position !== "sticky") return false;
        let anc = el.parentElement;
        let depth = 0;
        while (anc && anc !== document.body && anc !== document.documentElement && depth < 6) {
          if (anc.hidden) return false;
          const acs = window.getComputedStyle(anc);
          if (acs.display === "none" || acs.visibility === "hidden") {
            return false;
          }
          anc = anc.parentElement;
          depth++;
        }
        return true;
      }
      window.isSpatialElTrulyVisibleClient = isSpatialElTrulyVisibleClient;

      let _detailStageRowMemory = { detailKey: "", kickerEl: null, metaEl: null, descEl: null, actionEl: null };
      function syncDetailStageRowMemoryKeyClient() {
        const stageEl = document.getElementById("detailHeroStageEl");
        const curKey = stageEl ? String(stageEl.getAttribute("data-detail-key") || "") : "";
        if (_detailStageRowMemory.detailKey !== curKey) {
          _detailStageRowMemory = { detailKey: curKey, kickerEl: null, metaEl: null, descEl: null, actionEl: null };
        }
        return _detailStageRowMemory;
      }
      function rememberDetailStageBandElementClient(el) {
        if (!el || !el.closest) return;
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl || !stageEl.contains(el)) return;
        const mem = syncDetailStageRowMemoryKeyClient();
        if (el.closest("#detailKickerEl")) {
          mem.kickerEl = el;
        } else if (el.closest("#detailMetaCleanEl")) {
          mem.metaEl = el;
        } else if (el.id === "modalHeaderOverviewEl" || el.closest("#modalHeaderOverviewEl")) {
          mem.descEl = el;
        } else if (el.closest("#detailActionPrimaryGroupEl")) {
          mem.actionEl = el;
        }
      }

      function getSpatialLayoutBox(el) {
        const r = getCachedSpatialRect(el);
        const isStickyOrFixed = Boolean(
          el && (
            el.id === "smartPageIndicatorBtn" ||
            el.id === "catalogBackToTopFab" ||
            (el.closest && (
              el.closest("header") ||
              el.closest("#tvQuickJumpElevator") ||
              el.closest(".modal-backdrop") ||
              el.closest(".tp-overlay-backdrop") ||
              el.closest("#tpV1KeyringModalOverlay") ||
              el.closest("#tpWebStreamPlayerOverlay") ||
              el.closest(".page-jump-modal-backdrop") ||
              el.closest(".sidebar-drawer") ||
              el.closest("#customDialogRoot") ||
              el.closest(".lightbox-backdrop")
            ))
          )
        );
        const scrollOffset = isStickyOrFixed ? 0 : (window.scrollY || window.pageYOffset || 0);
        return {
          left: r.left,
          right: r.right,
          top: r.top + scrollOffset,
          bottom: r.bottom + scrollOffset,
          width: r.width,
          height: r.height
        };
      }

      let lastSpatialNavDir = "down";

      let _lastStickyHeaderHeightPx = 0;
      function syncStickyHeaderCssVars() {
        try {
          const headerEl = document.querySelector("header");
          if (!headerEl) return 54;
          const hr = headerEl.getBoundingClientRect();
          const h = hr.height > 0 ? Math.round(hr.height) : 54;
          if (h !== _lastStickyHeaderHeightPx) {
            _lastStickyHeaderHeightPx = h;
            document.documentElement.style.setProperty("--sticky-header-height", h + "px");
            document.documentElement.style.setProperty("--sticky-header-offset", (h + 20) + "px");
          }
          return h;
        } catch (e) {
          return 54;
        }
      }

      let _stickyHeaderResizeRafPending = false;
      let _cachedGridColsMeta = { grid: null, childCount: 0, width: 0, cols: 0 };
      let _cachedStickyHeaderBottomPx = 0;
      let _cachedStickyMetaTs = 0;
      window.addEventListener("resize", () => {
        if (_stickyHeaderResizeRafPending) return;
        _stickyHeaderResizeRafPending = true;
        requestAnimationFrame(() => {
          _stickyHeaderResizeRafPending = false;
          _lastVerifiedCatalogRowTop = null;
          _lastVerifiedCatalogScrollY = -1;
          _cachedGridColsMeta.cols = 0;
          _cachedStickyHeaderBottomPx = 0;
          _cachedStickyMetaTs = 0;
          invalidateSpatialTickRectCache();
          syncStickyHeaderCssVars();
        });
      }, { passive: true });
      syncStickyHeaderCssVars();

      function getStickyTopObstructionOffset(el, navDir = "down") {
        let topObstruction = 0;
        const nowTs = Date.now();
        if (_cachedStickyHeaderBottomPx > 0 && (nowTs - _cachedStickyMetaTs) < 1500) {
          topObstruction = _cachedStickyHeaderBottomPx;
        } else {
          const headerEl = document.querySelector("header");
          if (headerEl) {
            const hr = getCachedSpatialRect(headerEl);
            if (hr.height > 0 && hr.bottom > topObstruction) {
              topObstruction = hr.bottom;
            }
          }
          const searchOuter = document.querySelector(".search-bar-outer");
          if (searchOuter && !(el && el.closest && el.closest(".search-bar-outer"))) {
            const sr = getCachedSpatialRect(searchOuter);
            if (sr.height > 0 && sr.bottom > topObstruction) {
              const cs = window.getComputedStyle(searchOuter);
              if (cs.position === "sticky" || cs.position === "fixed") {
                topObstruction = sr.bottom;
              }
            }
          }
          if (topObstruction > 0) {
            _cachedStickyHeaderBottomPx = topObstruction;
            _cachedStickyMetaTs = nowTs;
          }
        }

        const filterBar = document.querySelector(".floating-filter-bar");
        if (filterBar && !(el && el.closest && el.closest(".floating-filter-bar"))) {
          const fr = getCachedSpatialRect(filterBar);
          if (fr.height > 0) {
            const fbPos = filterBar._cachedStickyPos || (filterBar._cachedStickyPos = window.getComputedStyle(filterBar).position);
            if (fbPos === "sticky" || fbPos === "fixed") {
              if (fr.bottom > topObstruction) {
                topObstruction = fr.bottom;
              }
            } else if (navDir === "up" && el && el.closest && el.closest("#resultsGridContainer")) {
              // Wenn man im Ergebnisse-Grid nach oben navigiert und sich in der obersten Kartenreihe direkt unterhalb der Filterleiste befindet:
              // Filterleisten-Höhe als oberen Puffer einrechnen, damit sowohl die Filterleiste als auch die Karte komplett unter dem Sticky-Header sichtbar werden.
              const elBox = getSpatialLayoutBox(el);
              const fbBox = getSpatialLayoutBox(filterBar);
              if (elBox.top >= fbBox.bottom - 8 && (elBox.top - fbBox.bottom) < 110) {
                topObstruction += Math.max(0, fr.height + 14);
              }
            }
          }
        }

        return Math.max(52, topObstruction);
      }

      let _lastVerifiedCatalogRowTop = null;
      let _lastVerifiedCatalogScrollY = -1;
      let _pendingSpatialScrollVerifyRaf = 0;

      function getSpatialScrollBehaviorClient() {
        return (document.body && document.body.getAttribute("data-device") === "tv") ? "auto" : "smooth";
      }

      function useSpatialScrollIntoView(el, navDir = lastSpatialNavDir) {
        if (!el) return;
        if (_pendingSpatialScrollVerifyRaf && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(_pendingSpatialScrollVerifyRaf);
          _pendingSpatialScrollVerifyRaf = 0;
        }
        const applyScrollPass = (isVerifyPass = false) => {
          try {
            if (isVerifyPass) invalidateSpatialTickRectCache();
            // O(1) TV-Fast-Path GANZ OBEN: Direkt im Hauptkatalog-Raster (#resultsGridContainer) gibt es weder
            // horizontale Detail-Slider noch innere Scrollboxen – erspart 8x scrollHeight/getComputedStyle Forced-Reflow bei jedem Tastendruck!
            const isCatalogGridCard = Boolean(
              el.classList &&
              el.classList.contains("card") &&
              el.parentElement &&
              el.parentElement.id === "resultsGridContainer"
            );
            const curScrollYFast = window.scrollY || window.pageYOffset || 0;
            if (
              !isVerifyPass &&
              isCatalogGridCard &&
              (navDir === "left" || navDir === "right") &&
              _lastVerifiedCatalogRowTop !== null &&
              Math.abs(curScrollYFast - _lastVerifiedCatalogScrollY) < 2 &&
              Math.abs(el.offsetTop - _lastVerifiedCatalogRowTop) < 12
            ) {
              return false;
            }

            const modalBackdrop = isCatalogGridCard ? null : (el.closest ? el.closest(".modal-backdrop") : null);
            const sidebarBody = isCatalogGridCard ? null : (el.closest ? el.closest(".sidebar-body") : null);
            const acBox = isCatalogGridCard ? null : (el.closest ? el.closest(".search-autocomplete-box") : null);
            const dialogBox = isCatalogGridCard ? null : (el.closest ? el.closest("#customDialogRoot") : null);

            let didMutateScroll = false;

            // 0. Horizontale Slider-Tracks (.detail-cast-track, .detail-similar-track, .season-toolbar-row, .detail-credits-strip, .delivery-inline-pills)
            // immer zuerst horizontal nachscrollen, damit fokussierte Karten niemals seitlich außerhalb des Sichtfeldes wandern!
            const horizTrack = (!isCatalogGridCard && el.closest)
              ? el.closest(".detail-cast-track, .detail-similar-track, .season-toolbar-row, .detail-credits-strip, .delivery-inline-pills")
              : null;
            if (horizTrack) {
              const trRect = horizTrack.getBoundingClientRect();
              const elRect = el.getBoundingClientRect();
              const padX = 20;
              const prevLeft = horizTrack.scrollLeft;
              if (elRect.left < trRect.left + padX) {
                horizTrack.scrollLeft += (elRect.left - (trRect.left + padX));
              } else if (elRect.right > trRect.right - padX) {
                horizTrack.scrollLeft += (elRect.right - (trRect.right - padX));
              }
              if (Math.abs(horizTrack.scrollLeft - prevLeft) > 1) {
                didMutateScroll = true;
                invalidateSpatialTickRectCache();
              }
              if (typeof syncDetailCarouselSideButtonsClient === "function") {
                syncDetailCarouselSideButtonsClient(horizTrack);
              }
            }

            // 0a. Fast-Path für die Merklisten-/Verlaufs-Scrollbox im rechten Menü (#rmEntriesScrollMount)
            const rmScrollBox = (!isCatalogGridCard && el.closest) ? el.closest("#rmEntriesScrollMount") : null;
            if (rmScrollBox) {
              const boxRect = rmScrollBox.getBoundingClientRect();
              const elRectInner = el.getBoundingClientRect();
              const padY = 10;
              const prevInnerTop = rmScrollBox.scrollTop;
              if (elRectInner.top < boxRect.top + padY) {
                rmScrollBox.scrollTop += (elRectInner.top - (boxRect.top + padY));
              } else if (elRectInner.bottom > boxRect.bottom - padY) {
                rmScrollBox.scrollTop += (elRectInner.bottom - (boxRect.bottom - padY));
              }
              if (Math.abs(rmScrollBox.scrollTop - prevInnerTop) > 1) {
                invalidateSpatialTickRectCache();
                return true;
              }
              return false;
            }

            // 0b. Innere vertikale Scrollboxen (z.B. .worlds-portal-grid, Genre-Dropdown, Personen-Spotlight, Sub-Modals)
            // Für Hauptkatalog-Karten überspringen (liegen direkt im Dokument-Flow -> vermeidet synchronen Reflow!)
            if (!isCatalogGridCard) {
              let innerScrollParent = el.parentElement;
              let walkDepth = 0;
              while (
                innerScrollParent &&
                walkDepth < 8 &&
                innerScrollParent !== document.body &&
                innerScrollParent !== document.documentElement &&
                innerScrollParent !== modalBackdrop &&
                innerScrollParent !== sidebarBody &&
                !(innerScrollParent.classList && innerScrollParent.classList.contains("sidebar-sub-body"))
              ) {
                if (innerScrollParent.scrollHeight > innerScrollParent.clientHeight + 2) {
                  const oy = window.getComputedStyle(innerScrollParent).overflowY;
                  if (oy === "auto" || oy === "scroll") {
                    const boxRect = innerScrollParent.getBoundingClientRect();
                    const elRectInner = el.getBoundingClientRect();
                    const padY = 10;
                    const prevInnerTop = innerScrollParent.scrollTop;
                    if (elRectInner.top < boxRect.top + padY) {
                      innerScrollParent.scrollTop += (elRectInner.top - (boxRect.top + padY));
                    } else if (elRectInner.bottom > boxRect.bottom - padY) {
                      innerScrollParent.scrollTop += (elRectInner.bottom - (boxRect.bottom - padY));
                    }
                    if (Math.abs(innerScrollParent.scrollTop - prevInnerTop) > 1) {
                      didMutateScroll = true;
                      invalidateSpatialTickRectCache();
                    }
                    break;
                  }
                }
                innerScrollParent = innerScrollParent.parentElement;
                walkDepth++;
              }
            }

            if (modalBackdrop) {
              const inHeroStage = Boolean(
                el.closest &&
                el.closest("#detailHeroStageEl") &&
                !el.closest("#modalPosterPickerBox, #modalRemapMediaBox")
              );
              const inHeroStageOrHeader = Boolean(
                inHeroStage || (el.closest && el.closest("#topUnifiedBar"))
              );
              const inDetailBodyEl = Boolean(el.closest && el.closest("#detailContentBodyEl"));
              const isCurtainClosed = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
              // Sobald der Fokus auf der Detail-Übersicht (Hero-Stage) liegt -> Vorhang sauber öffnen (Zone 0)
              if (inHeroStage && (isCurtainClosed || modalBackdrop.scrollTop > 2)) {
                if (typeof scrollDetailModalToHeroStageTopClient === "function") {
                  scrollDetailModalToHeroStageTopClient();
                } else {
                  modalBackdrop.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
                }
                invalidateSpatialTickRectCache();
                return false;
              }
              // Sobald der Fokus in den unteren Inhaltsbereich (Streams/Cast) geht -> Vorhang sauber einklappen (Zone 1) und oben bei scrollTop=0 starten
              if (inDetailBodyEl && !isCurtainClosed && typeof setDetailCurtainZoneClient === "function") {
                setDetailCurtainZoneClient(true);
                if (modalBackdrop.scrollTop !== 0) {
                  modalBackdrop.scrollTop = 0;
                }
                invalidateSpatialTickRectCache();
                return false;
              }
              if (inHeroStageOrHeader && !isCurtainClosed && navDir === "up" && modalBackdrop.scrollTop > 0) {
                modalBackdrop.scrollTop = 0;
                invalidateSpatialTickRectCache();
                return false;
              }
              const detailCurtainForScroll = document.getElementById("detailCurtainShell");
              const pendingDetailCurtainH = (
                inDetailBodyEl &&
                detailCurtainForScroll &&
                detailCurtainForScroll.classList.contains("is-collapsed") &&
                detailCurtainForScroll.offsetHeight > 2
              ) ? Math.max(0, detailCurtainForScroll.offsetHeight) : 0;
              const rawR = el.getBoundingClientRect();
              const effTop = rawR.top - pendingDetailCurtainH;
              const effBottom = rawR.bottom - pendingDetailCurtainH;
              const headerEl = document.getElementById("topUnifiedBar");
              const stickyMiniEl = document.getElementById("detailStickyMiniHeader");
              const baseHeaderBottom = headerEl ? Math.max(54, headerEl.getBoundingClientRect().bottom) : 54;
              const miniHeaderExtra = (stickyMiniEl && !inHeroStageOrHeader) ? 52 : 0;
              const stickyOffset = baseHeaderBottom + miniHeaderExtra + 20;
              const botPad = window.innerHeight - 36;
              const availModalH = Math.max(40, botPad - stickyOffset);
              const elModalH = Math.max(0, effBottom - effTop);
              const prevTop = modalBackdrop.scrollTop;
              if (elModalH > availModalH) {
                if (Math.abs(effTop - stickyOffset) > 4) {
                  modalBackdrop.scrollTop = Math.max(0, modalBackdrop.scrollTop + (effTop - stickyOffset));
                }
              } else if (effTop < stickyOffset) {
                modalBackdrop.scrollTop = Math.max(0, modalBackdrop.scrollTop + (effTop - stickyOffset));
              } else if (effBottom > botPad) {
                modalBackdrop.scrollTop = Math.max(0, modalBackdrop.scrollTop + (effBottom - botPad));
              }
              if (Math.abs(modalBackdrop.scrollTop - prevTop) > 1) {
                invalidateSpatialTickRectCache();
                return true;
              }
              return didMutateScroll;
            }

            const sidebarSubBody = el.closest ? el.closest(".sidebar-sub-body") : null;
            if (sidebarSubBody) {
              const sbRect = sidebarSubBody.getBoundingClientRect();
              const r = el.getBoundingClientRect();
              const topBoundary = sbRect.top + 14;
              const botBoundary = sbRect.bottom - 14;
              const prevTop = sidebarSubBody.scrollTop;
              if (r.top < topBoundary) {
                sidebarSubBody.scrollTop += (r.top - topBoundary);
              } else if (r.bottom > botBoundary) {
                sidebarSubBody.scrollTop += (r.bottom - botBoundary);
              }
              if (Math.abs(sidebarSubBody.scrollTop - prevTop) > 1) {
                invalidateSpatialTickRectCache();
                return true;
              }
              return didMutateScroll;
            }

            if (sidebarBody) {
              const sbRect = sidebarBody.getBoundingClientRect();
              const r = el.getBoundingClientRect();
              const topBoundary = sbRect.top + 14;
              const botBoundary = sbRect.bottom - 14;
              const prevTop = sidebarBody.scrollTop;
              if (r.top < topBoundary) {
                sidebarBody.scrollTop += (r.top - topBoundary);
              } else if (r.bottom > botBoundary) {
                sidebarBody.scrollTop += (r.bottom - botBoundary);
              }
              if (Math.abs(sidebarBody.scrollTop - prevTop) > 1) {
                invalidateSpatialTickRectCache();
                return true;
              }
              return didMutateScroll;
            }

            const tpOverlayCard = isCatalogGridCard ? null : (el.closest ? el.closest(".tp-overlay-card") : null);
            const tpOverlayBackdrop = isCatalogGridCard ? null : (el.closest ? el.closest(".tp-overlay-backdrop") : null);
            if (tpOverlayCard || tpOverlayBackdrop) {
              if (tpOverlayCard && tpOverlayCard.scrollHeight > tpOverlayCard.clientHeight + 2) {
                const cardRect = tpOverlayCard.getBoundingClientRect();
                const r = el.getBoundingClientRect();
                const topBoundary = cardRect.top + 14;
                const botBoundary = cardRect.bottom - 14;
                const prevTop = tpOverlayCard.scrollTop;
                if (r.top < topBoundary) {
                  tpOverlayCard.scrollTop += (r.top - topBoundary);
                } else if (r.bottom > botBoundary) {
                  tpOverlayCard.scrollTop += (r.bottom - botBoundary);
                }
                if (Math.abs(tpOverlayCard.scrollTop - prevTop) > 1) {
                  invalidateSpatialTickRectCache();
                  return true;
                }
              }
              return didMutateScroll;
            }

            if (acBox || dialogBox) {
              if (typeof el.scrollIntoView === "function") {
                el.scrollIntoView({ block: "nearest", inline: "nearest" });
              }
              invalidateSpatialTickRectCache();
              return false;
            }

            if (
              el.id === "smartPageIndicatorBtn" ||
              el.id === "catalogBackToTopFab" ||
              (el.closest && el.closest("#tvQuickJumpElevator"))
            ) {
              return false;
            }

            // Hauptseite: Wenn Fokus auf Header, Suchleiste, Hero-Slider oder oberster Filter-/Sortierleiste liegt -> komplett nach oben (top: 0) scrollen
            const inTopZone = Boolean(
              el.closest && (
                el.closest("header") ||
                el.closest(".search-bar-outer") ||
                el.closest("#heroBannerSlot") ||
                el.closest(".hero") ||
                el.closest(".hero-collapsed-strip") ||
                el.closest(".floating-filter-bar")
              )
            );
            const curScrollY = curScrollYFast;
            if (inTopZone) {
              _lastVerifiedCatalogRowTop = null;
              _lastVerifiedCatalogScrollY = -1;
              if (curScrollY > 0) {
                window.scrollTo({ top: 0, behavior: "auto" });
                invalidateSpatialTickRectCache();
              }
              return false;
            }

            // Dynamisches Offset aus Sticky-Header + Filter-Bar berechnen (unten Platz für Fokus-Info-Zeile lassen)
            const isTvDevice = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
            const obstructionOffset = getStickyTopObstructionOffset(el, navDir);
            const safeTopBoundary = obstructionOffset + (isTvDevice ? 14 : 22);
            const isCardTarget = Boolean(el.classList && el.classList.contains("card"));
            const safeBottomBoundary = window.innerHeight - (isCardTarget ? (isTvDevice ? 62 : 78) : 28);
            const curtainEl = isTvDevice ? null : document.getElementById("heroCurtainShell");
            const pendingCurtainCollapseH = (curtainEl && curtainEl.classList.contains("is-collapsed") && curtainEl.offsetHeight > 2)
              ? Math.max(0, curtainEl.offsetHeight)
              : 0;
            const rawR = el.getBoundingClientRect();
            const effTop = rawR.top - pendingCurtainCollapseH;
            const effBottom = rawR.bottom - pendingCurtainCollapseH;
            const availableH = Math.max(40, safeBottomBoundary - safeTopBoundary);
            const elH = Math.max(0, effBottom - effTop);

            if (elH > availableH) {
              // Sehr hohes Element (oder sehr kompaktes Fenster): Oberkante exakt unter Header einpassen statt zu springen
              if (Math.abs(effTop - safeTopBoundary) > 4) {
                const targetScrollY = Math.max(0, curScrollY + (effTop - safeTopBoundary));
                if (Math.abs(targetScrollY - curScrollY) > 1) {
                  window.scrollTo({ top: targetScrollY, behavior: "auto" });
                  invalidateSpatialTickRectCache();
                  _lastVerifiedCatalogRowTop = null;
                  _lastVerifiedCatalogScrollY = -1;
                  return true;
                }
              }
            } else if (effTop < safeTopBoundary) {
              const targetScrollY = Math.max(0, curScrollY + (effTop - safeTopBoundary));
              if (Math.abs(targetScrollY - curScrollY) > 1) {
                window.scrollTo({ top: targetScrollY, behavior: "auto" });
                invalidateSpatialTickRectCache();
                _lastVerifiedCatalogRowTop = null;
                _lastVerifiedCatalogScrollY = -1;
                return true;
              }
            } else if (effBottom > safeBottomBoundary) {
              const targetScrollY = Math.max(0, curScrollY + (effBottom - safeBottomBoundary));
              if (Math.abs(targetScrollY - curScrollY) > 1) {
                window.scrollTo({ top: targetScrollY, behavior: "auto" });
                invalidateSpatialTickRectCache();
                _lastVerifiedCatalogRowTop = null;
                _lastVerifiedCatalogScrollY = -1;
                return true;
              }
            }
            // Erst wenn die Karte verifiziert komplett innerhalb [safeTopBoundary, safeBottomBoundary] liegt, für O(1)-Reihen-Fast-Path merken!
            if (isCatalogGridCard && effTop >= safeTopBoundary - 4 && effBottom <= safeBottomBoundary + 4) {
              _lastVerifiedCatalogRowTop = el.offsetTop;
              _lastVerifiedCatalogScrollY = window.scrollY || window.pageYOffset || 0;
            }
            return didMutateScroll;
          } catch (e) {}
          return false;
        };

        // 1. Sofortiger Scroll-Durchlauf
        const didScroll = applyScrollPass(false);

        // 2. Post-Scroll-Verifikation im nächsten Frame (abbrechbar & auf TV auf max. 1 Frame begrenzt gegen Reflow-Stau)
        if (didScroll && typeof window.requestAnimationFrame === "function") {
          const isTvDevPass = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
          _pendingSpatialScrollVerifyRaf = window.requestAnimationFrame(() => {
            _pendingSpatialScrollVerifyRaf = 0;
            if (currentSpatialEl !== el) return;
            const didAdjust = applyScrollPass(true);
            if (didAdjust && !isTvDevPass) {
              _pendingSpatialScrollVerifyRaf = window.requestAnimationFrame(() => {
                _pendingSpatialScrollVerifyRaf = 0;
                if (currentSpatialEl === el) {
                  applyScrollPass(true);
                }
              });
            }
          });
        }
      }

      const CARD_SINGLE_TRUTH_SELECTOR = ".card, .detail-sim-card, .detail-cast-card, .world-portal-card, .rm-entry-card";

      const _activeSpatialFocusEls = new Set();
      window._trackSpatialFocusEl = function(el) {
        if (el && el.classList) _activeSpatialFocusEls.add(el);
      };

      function clearAllSpatialFocusClasses(keepEl = null) {
        if (_activeSpatialFocusEls.size > 0) {
          _activeSpatialFocusEls.forEach((staleEl) => {
            if (staleEl !== keepEl) {
              try {
                staleEl.classList.remove("spatial-focus");
                staleEl.classList.remove("ac-kb-active");
              } catch (_e) {}
              _activeSpatialFocusEls.delete(staleEl);
            }
          });
        } else {
          try {
            document.querySelectorAll(".spatial-focus").forEach((staleEl) => {
              if (staleEl !== keepEl) {
                staleEl.classList.remove("spatial-focus");
                staleEl.classList.remove("ac-kb-active");
              }
            });
          } catch (_e) {}
        }
        if (currentSpatialEl && currentSpatialEl !== keepEl) {
          currentSpatialEl.classList.remove("spatial-focus");
          currentSpatialEl.classList.remove("ac-kb-active");
          _activeSpatialFocusEls.delete(currentSpatialEl);
        }
        if (!keepEl || keepEl.id !== "searchInput") {
          const sBarEl = document.querySelector("#topUnifiedBar .search-bar");
          if (sBarEl) {
            sBarEl.classList.remove("has-spatial-input-focus");
            if (!document.activeElement || document.activeElement.id !== "searchInput") {
              sBarEl.classList.remove("is-search-focused");
            }
          }
          const sWrapEl = document.querySelector("#topUnifiedBar .search-input-wrap");
          if (sWrapEl) sWrapEl.classList.remove("has-spatial-input-focus");
        }
      }

      let _cachedTvElevBoxEl = null;

      function setSpatialFocus(el, scrollIntoView = true, navDir = lastSpatialNavDir) {
        if (!el) return;
        clearAllSpatialFocusClasses(el);
        const isDirectCatalogCard = Boolean(
          el.classList &&
          el.classList.contains("card") &&
          el.parentElement &&
          el.parentElement.id === "resultsGridContainer"
        );
        const isTvModeFast = Boolean(document.body && document.body.getAttribute("data-device") === "tv");

        if (isDirectCatalogCard) {
          if (
            document.activeElement &&
            document.activeElement !== el &&
            document.activeElement !== document.body &&
            typeof document.activeElement.blur === "function"
          ) {
            try { document.activeElement.blur(); } catch (e) {}
          }
          currentSpatialEl = el;
          currentSpatialEl.classList.add("spatial-focus");
          _activeSpatialFocusEls.add(currentSpatialEl);
          if (!el.hasAttribute("tabindex")) {
            el.setAttribute("tabindex", "0");
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.rememberFocusedElement === "function") {
            window.TelePortCatalog.rememberFocusedElement(el);
          }
          if (_cachedTvElevBoxEl && !document.body.contains(_cachedTvElevBoxEl)) {
            _cachedTvElevBoxEl = null;
          }
          const elevBox = _cachedTvElevBoxEl || (_cachedTvElevBoxEl = document.getElementById("tvQuickJumpElevator"));
          if (elevBox && (elevBox.classList.contains("is-visible") || elevBox.classList.contains("is-hover-expanded"))) {
            elevBox.classList.remove("is-visible", "is-hover-expanded");
          }
          clearCardSubnavState(null);
          if (!isTvModeFast && typeof window.syncActiveCardMarquee === "function") {
            window.syncActiveCardMarquee(el);
          }
          if (searchShortcutReturnCardEl) {
            searchShortcutReturnCardEl = null;
          }
          if (scrollIntoView) {
            useSpatialScrollIntoView(el, navDir);
          }
          scheduleCatalogFocusInfoBarSyncClient();
          return;
        }

        const isTargetInSearchAutocomplete = Boolean(
          el.closest && el.closest("#searchAutocompleteBox")
        );
        if (
          document.activeElement &&
          document.activeElement !== el &&
          document.activeElement !== document.body &&
          !(document.activeElement.id === "searchInput" && isTargetInSearchAutocomplete) &&
          typeof document.activeElement.blur === "function"
        ) {
          try { document.activeElement.blur(); } catch (e) {}
        }
        const prevWasInSearchBar = Boolean(
          currentSpatialEl && (
            currentSpatialEl.id === "searchInput" ||
            (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar"))
          )
        );
        const nextIsInSearchBar = Boolean(
          el.id === "searchInput" ||
          (el.closest && el.closest("#topUnifiedBar .search-bar"))
        );
        if (!prevWasInSearchBar && nextIsInSearchBar && typeof window.markSearchBarFocusArrivalClient === "function") {
          window.markSearchBarFocusArrivalClient(false);
        } else if (prevWasInSearchBar && !nextIsInSearchBar && typeof resetSearchArrowUpArmClient === "function") {
          resetSearchArrowUpArmClient();
        }
        currentSpatialEl = el;
        currentSpatialEl.classList.add("spatial-focus");
        _activeSpatialFocusEls.add(currentSpatialEl);
        if (window.TelePortCatalog && typeof window.TelePortCatalog.rememberFocusedElement === "function") {
          window.TelePortCatalog.rememberFocusedElement(el);
        }
        if (el.closest && el.closest("#topUnifiedBar")) {
          invalidateSpatialTickRectCache();
        }
        if (el.id === "searchInput") {
          const sBarEl = el.closest ? el.closest(".search-bar") : document.querySelector("#topUnifiedBar .search-bar");
          if (sBarEl) sBarEl.classList.add("has-spatial-input-focus", "is-search-focused");
          const sWrapEl = el.closest ? el.closest(".search-input-wrap") : document.querySelector("#topUnifiedBar .search-input-wrap");
          if (sWrapEl) sWrapEl.classList.add("has-spatial-input-focus");
        }
        const detailFocusBoxEl = document.getElementById("detailCreditsDrawerEl");
        if (detailFocusBoxEl) {
          if (detailFocusBoxEl.getAttribute("data-focus-group-active") === "1" && !detailFocusBoxEl.contains(el)) {
            detailFocusBoxEl.removeAttribute("data-focus-group-active");
            detailFocusBoxEl.classList.remove("is-focus-group-active");
          }
          if (typeof window.syncDetailFocusBoxHintClient === "function") {
            window.syncDetailFocusBoxHintClient(el);
          }
        }
        rememberDetailStageBandElementClient(el);
        if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
          syncCinemaVolPopoverFocusStateClient(currentSpatialEl);
        }
        if (_cachedTvElevBoxEl && !document.body.contains(_cachedTvElevBoxEl)) {
          _cachedTvElevBoxEl = null;
        }
        const elevBox = _cachedTvElevBoxEl || (_cachedTvElevBoxEl = document.getElementById("tvQuickJumpElevator"));
        if (elevBox) {
          const goingIntoElev = Boolean(el.closest && el.closest("#tvQuickJumpElevator"));
          if (goingIntoElev) {
            elevBox.classList.remove("is-dismissed");
          }
          elevBox.classList.toggle("is-visible", goingIntoElev);
          if (!goingIntoElev) {
            elevBox.classList.remove("is-hover-expanded");
          }
        }
        if (el.classList && el.classList.contains("ac-item")) {
          const acBoxEl = document.getElementById("searchAutocompleteBox");
          if (acBoxEl) {
            const allAc = Array.from(acBoxEl.querySelectorAll(".ac-item"));
            const idx = allAc.indexOf(el);
            if (typeof activeAutocompleteIndex !== "undefined") {
              activeAutocompleteIndex = idx;
            }
            allAc.forEach((item, i) => {
              const isAct = i === idx;
              item.classList.toggle("ac-kb-active", isAct);
              item.setAttribute("aria-selected", isAct ? "true" : "false");
            });
          }
        }
        const parentCard = isCardSubElement(el) ? el.closest(".card") : null;
        clearCardSubnavState(parentCard);
        if (parentCard) {
          parentCard.classList.add("card-subnav-active");
          _activeCardSubnavEl = parentCard;
        }
        if (!isTvModeFast && typeof window.syncActiveCardMarquee === "function") {
          window.syncActiveCardMarquee(parentCard || el);
        }
        if (el.closest && el.closest(".hero") && document.body && typeof isHeroStageAvailableForCurrentViewClient === "function" && isHeroStageAvailableForCurrentViewClient()) {
          document.body.classList.add("in-hero-slider");
          if (typeof syncSmartPageIndicatorDomClient === "function") {
            syncSmartPageIndicatorDomClient(false);
          }
        }
        // Rücksprung-Ziel für „Pfeil-oben-halten -> Suche“ zurücksetzen, sobald Fokus den Header/Suchbereich verlässt
        if (searchShortcutReturnCardEl && el.id !== "wishlistSearchInp" && !(el.closest && (el.closest("#topUnifiedBar") || el.closest("#searchAutocompleteBox") || el.closest("#searchGenreDropdownOverlay")))) {
          searchShortcutReturnCardEl = null;
        }

        if (scrollIntoView) {
          useSpatialScrollIntoView(el, navDir);
        }
        scheduleCatalogFocusInfoBarSyncClient();
      }

      function jumpSpatialFocus(el, scrollIntoView = true, navDir = lastSpatialNavDir) {
        if (!el) return;
        lastSelectJumpAt = Date.now();
        setSpatialFocus(el, scrollIntoView, navDir);
      }

      function focusFirstResultCard(scrollIntoView = false) {
        if (typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) {
          return;
        }
        const isHeroExpandedVisible = Boolean(
          document.body &&
          document.body.classList.contains("hero-slider-expanded") &&
          !document.body.classList.contains("hero-scrolled-past") &&
          !document.body.classList.contains("modal-open-pause-hero")
        );
        if (isHeroExpandedVisible) {
          const heroPriorityIds = ["heroBtnPlay", "heroBtnTrailer", "heroBtnDetails", "heroBtnWishlist"];
          for (let i = 0; i < heroPriorityIds.length; i++) {
            const hBtn = document.getElementById(heroPriorityIds[i]);
            if (hBtn && isSpatialElTrulyVisibleClient(hBtn)) {
              jumpSpatialFocus(hBtn, false);
              return;
            }
          }
          const actDot = document.querySelector(".hero-dot.active") || document.querySelector(".hero-dot");
          if (actDot && isSpatialElTrulyVisibleClient(actDot)) {
            jumpSpatialFocus(actDot, false);
            return;
          }
        }
        const candidates = document.querySelectorAll("#resultsGridContainer .card, #appRoot .card, #colHubGrid .btn, #uniHubGrid .f-pill, #appRoot .ep-title");
        for (let i = 0; i < candidates.length; i++) {
          if (isSpatialElTrulyVisibleClient(candidates[i])) {
            jumpSpatialFocus(candidates[i], scrollIntoView);
            return;
          }
        }
      }

      // Automatische Maus- & Touch-Koordination (Single Source of Truth für genau 1 blauen Rand):
      // Verhindert doppelte blaue Rahmen durch klebenbleibendes mobiles :hover, Scroll-Fehlsprünge oder Maus+Tastatur-Überlagerung.
      let isKeyboardNavActive = false;
      let isTouchNavActive = false;
      let lastTouchEventAt = 0;
      let activeTouchTapState = null;
      let lastMouseX = null;
      let lastMouseY = null;

      function engageTouchNavMode() {
        lastTouchEventAt = Date.now();
        if (isKeyboardNavActive) {
          isKeyboardNavActive = false;
          if (document.body) document.body.classList.remove("kb-nav-active");
        }
        if (!isTouchNavActive) {
          isTouchNavActive = true;
          if (document.body) document.body.classList.add("touch-nav-active");
        }
      }

      function disengageTouchNavMode() {
        if (isTouchNavActive) {
          isTouchNavActive = false;
          if (document.body) document.body.classList.remove("touch-nav-active");
        }
      }

      function engageKeyboardNavMode() {
        disengageTouchNavMode();
        if (!isKeyboardNavActive) {
          isKeyboardNavActive = true;
          if (document.body) document.body.classList.add("kb-nav-active");
        }
      }

      function disengageKeyboardNavMode(ev = null) {
        if (isKeyboardNavActive) {
          isKeyboardNavActive = false;
          if (document.body) document.body.classList.remove("kb-nav-active");
          const actTag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
          if (actTag === "INPUT" || actTag === "TEXTAREA" || actTag === "SELECT") return;
          let realUnder = null;
          if (ev && typeof ev.clientX === "number" && typeof ev.clientY === "number") {
            try {
              realUnder = document.elementFromPoint(ev.clientX, ev.clientY);
            } catch (_ep) {}
          }
          if (!realUnder && ev && ev.target) realUnder = ev.target;
          const subTarget = realUnder && typeof realUnder.closest === "function" ? realUnder.closest(CARD_SUB_SELECTOR) : null;
          const focusTarget = realUnder && typeof realUnder.closest === "function" ? realUnder.closest(FOCUSABLE_SELECTOR) : null;
          if (mouseHoverNavEnabled && subTarget) {
            setSpatialFocus(subTarget, false);
            return;
          }
          if (mouseHoverNavEnabled && focusTarget && !focusTarget.disabled && !focusTarget.classList.contains("is-current-mode")) {
            setSpatialFocus(focusTarget, false);
            return;
          }
          // Verhindert klebenbleibende Tastatur-Markierung, wenn die Maus beim Zurückwechseln ein anderes Element oder freien Raum berührt
          if (currentSpatialEl && (!focusTarget || focusTarget !== currentSpatialEl)) {
            clearAllSpatialFocusClasses(null);
            clearCardSubnavState(null);
            currentSpatialEl = null;
          }
          syncCatalogFocusInfoBarClient();
        }
      }

      // Touch-Tap vs. Scroll-Erkennung (<= 10px = echter Tap -> verschiebt exakt 1x .spatial-focus; > 10px = Scroll -> Fokus bleibt ruhig)
      document.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType === "touch" || ev.pointerType === "pen") {
          engageTouchNavMode();
          const cardEl = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(CARD_SINGLE_TRUTH_SELECTOR) : null;
          activeTouchTapState = {
            pointerId: ev.pointerId,
            startX: typeof ev.clientX === "number" ? ev.clientX : 0,
            startY: typeof ev.clientY === "number" ? ev.clientY : 0,
            moved: false,
            cardEl: cardEl
          };
        } else if (ev.pointerType === "mouse") {
          if (Date.now() - lastTouchEventAt < 700) return;
          disengageTouchNavMode();
        }
      }, { capture: true, passive: true });

      document.addEventListener("pointermove", (ev) => {
        if (!activeTouchTapState || ev.pointerId !== activeTouchTapState.pointerId || activeTouchTapState.moved) return;
        const dx = (typeof ev.clientX === "number" ? ev.clientX : activeTouchTapState.startX) - activeTouchTapState.startX;
        const dy = (typeof ev.clientY === "number" ? ev.clientY : activeTouchTapState.startY) - activeTouchTapState.startY;
        if (Math.hypot(dx, dy) > 10) {
          activeTouchTapState.moved = true;
        }
      }, { capture: true, passive: true });

      document.addEventListener("pointercancel", (ev) => {
        if (activeTouchTapState && ev.pointerId === activeTouchTapState.pointerId) {
          activeTouchTapState = null;
        }
      }, { capture: true, passive: true });

      document.addEventListener("pointerup", (ev) => {
        if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
        lastTouchEventAt = Date.now();
        const tapInfo = (activeTouchTapState && activeTouchTapState.pointerId === ev.pointerId) ? activeTouchTapState : null;
        activeTouchTapState = null;
        if (!tapInfo || tapInfo.moved) return;
        const dx = (typeof ev.clientX === "number" ? ev.clientX : tapInfo.startX) - tapInfo.startX;
        const dy = (typeof ev.clientY === "number" ? ev.clientY : tapInfo.startY) - tapInfo.startY;
        if (Math.hypot(dx, dy) > 10) return;
        const isInsideSearchUiTap = Boolean(
          ev.target && typeof ev.target.closest === "function" && (
            ev.target.closest("#topUnifiedBar .search-bar") ||
            ev.target.closest("#searchAutocompleteBox") ||
            ev.target.closest("#searchGenreDropdownOverlay") ||
            ev.target.closest("#tvElevBtnSearch")
          )
        );
        if (!isInsideSearchUiTap && typeof clearSearchBarFocusStateClient === "function") {
          const sBar = document.querySelector("#topUnifiedBar .search-bar");
          const sInp = document.getElementById("searchInput");
          if (
            (sBar && (sBar.classList.contains("is-search-focused") || sBar.classList.contains("has-spatial-input-focus"))) ||
            (sInp && (document.activeElement === sInp || sInp.classList.contains("spatial-focus"))) ||
            (currentSpatialEl && (currentSpatialEl.id === "searchInput" || (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar"))))
          ) {
            clearSearchBarFocusStateClient(true, false);
          }
        }
        const targetCard = tapInfo.cardEl || (ev.target && typeof ev.target.closest === "function" ? ev.target.closest(CARD_SINGLE_TRUTH_SELECTOR) : null);
        if (targetCard && document.body && document.body.contains(targetCard)) {
          setSpatialFocus(targetCard, false);
        }
      }, { capture: true, passive: true });

      document.addEventListener("touchstart", () => {
        engageTouchNavMode();
      }, { capture: true, passive: true });

      // Echte physische Mausbewegung (>= 4px) oder Klick reaktiviert die Maussteuerung sofort (synthetische Touch-Events werden ignoriert)
      const fineHoverPointerMql = (typeof window !== "undefined" && typeof window.matchMedia === "function")
        ? window.matchMedia("(hover: hover) and (pointer: fine)")
        : null;
      let pendingKbClickRescueEl = null;
      document.addEventListener("mousemove", (ev) => {
        if (Date.now() - lastTouchEventAt < 700) return;
        if (typeof ev.clientX !== "number" || typeof ev.clientY !== "number") return;
        if (lastMouseX === null || lastMouseY === null) {
          lastMouseX = ev.clientX;
          lastMouseY = ev.clientY;
          return;
        }
        const dist = Math.hypot(ev.clientX - lastMouseX, ev.clientY - lastMouseY);
        if (dist >= 4) {
          lastMouseX = ev.clientX;
          lastMouseY = ev.clientY;
          pendingKbClickRescueEl = null;
          if (!fineHoverPointerMql || fineHoverPointerMql.matches) {
            disengageTouchNavMode();
          }
          disengageKeyboardNavMode(ev);
        }
      }, { passive: true });

      document.addEventListener("mousedown", (ev) => {
        if (Date.now() - lastTouchEventAt < 700) return;
        if (typeof ev.clientX === "number" && typeof ev.clientY === "number") {
          lastMouseX = ev.clientX;
          lastMouseY = ev.clientY;
        }
        disengageTouchNavMode();
        const wasKbActive = isKeyboardNavActive;
        disengageKeyboardNavMode(ev);
        const isInsideSearchUiDown = Boolean(
          ev.target && typeof ev.target.closest === "function" && (
            ev.target.closest("#topUnifiedBar .search-bar") ||
            ev.target.closest("#searchAutocompleteBox") ||
            ev.target.closest("#searchGenreDropdownOverlay") ||
            ev.target.closest("#tvElevBtnSearch")
          )
        );
        if (!isInsideSearchUiDown && typeof clearSearchBarFocusStateClient === "function") {
          const sBar = document.querySelector("#topUnifiedBar .search-bar");
          const sInp = document.getElementById("searchInput");
          if (
            (sBar && (sBar.classList.contains("is-search-focused") || sBar.classList.contains("has-spatial-input-focus"))) ||
            (sInp && (document.activeElement === sInp || sInp.classList.contains("spatial-focus"))) ||
            (currentSpatialEl && (currentSpatialEl.id === "searchInput" || (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar"))))
          ) {
            clearSearchBarFocusStateClient(true, false);
          }
        }
        pendingKbClickRescueEl = null;
        if (wasKbActive && ev.button === 0 && (ev.target === document.documentElement || ev.target === document.body) && typeof ev.clientX === "number" && typeof ev.clientY === "number") {
          try {
            const realEl = document.elementFromPoint(ev.clientX, ev.clientY);
            if (realEl && realEl !== document.documentElement && realEl !== document.body) {
              pendingKbClickRescueEl = realEl;
            }
          } catch (_ce) {}
        }
      }, true);

      document.addEventListener("mouseup", (ev) => {
        if (!pendingKbClickRescueEl) return;
        const rescueTarget = pendingKbClickRescueEl;
        pendingKbClickRescueEl = null;
        if (ev.button !== 0) return;
        try {
          const curUnder = (typeof ev.clientX === "number" && typeof ev.clientY === "number")
            ? document.elementFromPoint(ev.clientX, ev.clientY)
            : null;
          const clickable = (curUnder && curUnder.closest && curUnder.closest("button, a, input, select, [role='button'], .card, .sidebar-menu-row, .tv-elevator-btn, .f-pill, .hero-dot"))
            || (rescueTarget.closest && rescueTarget.closest("button, a, input, select, [role='button'], .card, .sidebar-menu-row, .tv-elevator-btn, .f-pill, .hero-dot"))
            || rescueTarget;
          if (clickable && typeof clickable.click === "function") {
            clickable.click();
          }
        } catch (_re) {}
      }, true);

      document.addEventListener("wheel", () => {
        pendingKbClickRescueEl = null;
        disengageKeyboardNavMode();
      }, { passive: true });

      // Maus-Hover verschiebt die aktive Auswahl direkt auf das gehoverte Objekt (sofern in den Einstellungen aktiviert und weder Tastatur- noch Touch-Modus aktiv ist),
      // löst aber auch bei deaktiviertem Maus-Hover-Nav eine veraltete Karten-Markierung sauber ab, damit niemals 2 blaue Ränder gleichzeitig erscheinen.
      document.addEventListener("mouseover", (ev) => {
        if (isKeyboardNavActive || isTouchNavActive || (Date.now() - lastTouchEventAt < 700)) return;
        const actTag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
        if (actTag === "INPUT" || actTag === "TEXTAREA" || actTag === "SELECT") return;
        if (fineHoverPointerMql && !fineHoverPointerMql.matches) return;
        const hoveredAnyCard = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(CARD_SINGLE_TRUTH_SELECTOR) : null;
        if (hoveredAnyCard && currentSpatialEl && currentSpatialEl !== hoveredAnyCard) {
          clearAllSpatialFocusClasses(null);
          clearCardSubnavState(null);
          currentSpatialEl = null;
        }
        if (isHeroSliderBlockingCardBarClient()) {
          if (hoverFocusBarClearTimer) { clearTimeout(hoverFocusBarClearTimer); hoverFocusBarClearTimer = null; }
          syncCatalogFocusInfoBarClient(null);
        } else {
          const inBar = Boolean(ev.target && typeof ev.target.closest === "function" && ev.target.closest("#catalogFocusInfoBar"));
          if (inBar) {
            if (hoverFocusBarClearTimer) { clearTimeout(hoverFocusBarClearTimer); hoverFocusBarClearTimer = null; }
            return;
          }
          const hoveredCard = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(".card") : null;
          if (hoveredCard) {
            if (hoverFocusBarClearTimer) { clearTimeout(hoverFocusBarClearTimer); hoverFocusBarClearTimer = null; }
            if (activeInputProfile !== "keyboard" && activeInputProfile !== "firetv" && activeInputProfile !== "tv") {
              activeInputProfile = resolveDefaultInputProfileClient();
            }
            syncCatalogFocusInfoBarClient(hoveredCard);
          } else if (!currentSpatialEl || !(currentSpatialEl.classList && currentSpatialEl.classList.contains("card"))) {
            if (!hoverFocusBarClearTimer) {
              hoverFocusBarClearTimer = setTimeout(() => {
                hoverFocusBarClearTimer = null;
                if (!isKeyboardNavActive) syncCatalogFocusInfoBarClient(null);
              }, 180);
            }
          }
        }
        if (!mouseHoverNavEnabled) return;
        if (Date.now() - lastSelectJumpAt < 450) return;
        const subTarget = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(CARD_SUB_SELECTOR) : null;
        if (subTarget) {
          setSpatialFocus(subTarget, false);
          return;
        }
        const target = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(FOCUSABLE_SELECTOR) : null;
        if (target && !target.disabled && !target.classList.contains("is-current-mode")) {
          if (target.id === "searchInput") return;
          const activeCinemaForHover = getActiveForegroundCinemaContextClient();
          if (activeCinemaForHover) {
            const allowedCinemaEls = getCinemaFocusableElementsClient(activeCinemaForHover);
            if (!allowedCinemaEls.includes(target)) return;
          }
          setSpatialFocus(target, false);
        }
      }, { passive: true });

      function engageCardSubNav(cardEl) {
        // Direkte 1-Schritt-Navigation: Kein Sub-Menü auf Covern mehr – Enter/OK öffnet direkt die Details!
        return false;
      }

      function handleSpatialConfirmAction() {
        if (!currentSpatialEl) return;
        if (currentSpatialEl.id === "searchInput") {
          const val = (currentSpatialEl.value || "").trim();
          if (document.activeElement === currentSpatialEl && val.length > 0) {
            closeAutocomplete();
            currentSpatialEl.blur();
            runSearch(false, val, undefined, true);
            return;
          }
          onSearchInputFocus();
          currentSpatialEl.focus();
          return;
        }
        const tag = (currentSpatialEl.tagName || "").toUpperCase();
        if (tag === "SELECT") {
          currentSpatialEl.focus();
          let openedPicker = false;
          if (typeof currentSpatialEl.showPicker === "function") {
            try {
              currentSpatialEl.showPicker();
              openedPicker = true;
            } catch (e) {}
          }
          if (!openedPicker) {
            try {
              currentSpatialEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
              currentSpatialEl.click();
            } catch (_e) {}
          }
          return;
        }
        if (tag === "INPUT" || tag === "TEXTAREA") {
          const inpType = tag === "INPUT" ? String(currentSpatialEl.type || "text").toLowerCase() : "text";
          if (inpType !== "button" && inpType !== "checkbox" && inpType !== "radio" && inpType !== "submit" && inpType !== "reset" && inpType !== "range") {
            currentSpatialEl.focus();
            if (typeof currentSpatialEl.select === "function") {
              try { currentSpatialEl.select(); } catch (_e) {}
            }
            return;
          }
        }
        // Direkte 1-Schritt-Aktion auf Film-/Serien-Cover: Öffnet sofort die Detailansicht!
        currentSpatialEl.click();
        if (tag === "SUMMARY" && typeof invalidateSpatialVisibleFocusablesCache === "function") {
          setTimeout(invalidateSpatialVisibleFocusablesCache, 0);
        }
      }

      let edgePushLastStepAt = 0;
      let edgePushArrivedEl = null;
      let edgePushArrivedAt = 0;
      let _tvLastRepeatStepAt = 0;

      function getCachedGridColumnCountClient(parentGrid) {
        if (!parentGrid) return 1;
        const winW = window.innerWidth || 1024;
        const childLen = parentGrid.children ? parentGrid.children.length : 0;
        if (
          _cachedGridColsMeta.grid === parentGrid &&
          _cachedGridColsMeta.width === winW &&
          _cachedGridColsMeta.childCount === childLen &&
          _cachedGridColsMeta.cols > 0
        ) {
          return _cachedGridColsMeta.cols;
        }
        let firstCard = null;
        let cols = 0;
        let firstTop = 0;
        const chs = parentGrid.children;
        for (let i = 0; i < chs.length && cols < 20; i++) {
          const c = chs[i];
          if (!c.classList || !c.classList.contains("card")) continue;
          if (!firstCard) {
            firstCard = c;
            firstTop = c.offsetTop;
            cols = 1;
          } else if (Math.abs(c.offsetTop - firstTop) < 28) {
            cols++;
          } else {
            break;
          }
        }
        const safeCols = Math.max(1, cols);
        _cachedGridColsMeta = { grid: parentGrid, childCount: childLen, width: winW, cols: safeCols };
        return safeCols;
      }

      function stepCardSiblingByOffsetClient(startCard, delta) {
        if (!startCard || !delta) return null;
        let cur = startCard;
        let stepsLeft = Math.abs(delta);
        const forward = delta > 0;
        let lastSeenCard = null;
        while (cur && stepsLeft > 0) {
          cur = forward ? cur.nextElementSibling : cur.previousElementSibling;
          if (!cur) break;
          if (cur.classList && cur.classList.contains("card")) {
            lastSeenCard = cur;
            stepsLeft--;
          }
        }
        return stepsLeft === 0 ? cur : null;
      }

      function moveSpatialFocus(dir, suppressScroll = false, isRepeatEvent = false) {
        // Anti-Nachlauf auf Android TV / Fire TV: Bei gedrückter Pfeiltaste (ev.repeat) max. 1 Schritt alle 55ms
        // verhindert Event-Stau in der WebView-Queue, während einzelne Klicks (!isRepeatEvent) & Multi-Step-Sprünge (suppressScroll) 0ms sofort reagieren!
        const isTvNavDev = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        if (isRepeatEvent && isTvNavDev && !suppressScroll) {
          const nowRep = Date.now();
          if (nowRep - _tvLastRepeatStepAt < 55) return;
          _tvLastRepeatStepAt = nowRep;
        } else if (!suppressScroll) {
          _tvLastRepeatStepAt = Date.now();
        }
        engageKeyboardNavMode();
        lastSpatialNavDir = dir || "down";
        invalidateSpatialTickRectCache();

        // Echtes O(1) Android-TV / Fire-TV Fast-Path innerhalb eines Katalog-Kartenrasters (.grid/.carousel):
        // Kein Array-Rebuild über alle Kinder, kein 20x offsetTop-Scan, kein getBoundingClientRect-Zwang bei verifizierter Reihe!
        if (
          currentSpatialEl &&
          !userScrolledRecently &&
          !state.sidebarOpen &&
          currentSpatialEl.classList &&
          currentSpatialEl.classList.contains("card") &&
          document.body.contains(currentSpatialEl)
        ) {
          const parentGrid = currentSpatialEl.parentElement;
          const isGridParent = Boolean(parentGrid && parentGrid.classList && (parentGrid.classList.contains("carousel") || parentGrid.classList.contains("grid")));
          if (isGridParent) {
            const elevHoverFast = document.getElementById("tvQuickJumpElevator");
            const hasBlockingFastOverlay = Boolean(
              getTopTpVaultOverlayClient() ||
              (elevHoverFast && elevHoverFast.classList.contains("is-hover-expanded")) ||
              isManualNoTmdbModalOpenClient() ||
              document.getElementById("customDialogRoot")?.firstElementChild ||
              document.getElementById("subModalOverlayRoot")?.firstElementChild ||
              document.getElementById("lightboxRoot")?.firstElementChild ||
              document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
              document.getElementById("modalRoot")?.firstElementChild ||
              document.getElementById("searchAutocompleteBox")?.classList.contains("open") ||
              document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")
            );
            if (!hasBlockingFastOverlay) {
              const curWinYFast = window.scrollY || window.pageYOffset || 0;
              const isRowAlreadyVerified = Boolean(
                parentGrid.id === "resultsGridContainer" &&
                _lastVerifiedCatalogRowTop !== null &&
                Math.abs(curWinYFast - _lastVerifiedCatalogScrollY) < 2 &&
                Math.abs(currentSpatialEl.offsetTop - _lastVerifiedCatalogRowTop) < 12
              );
              let isCurFastOffscreen = false;
              if (!isRowAlreadyVerified) {
                const curFastRect = currentSpatialEl.getBoundingClientRect();
                isCurFastOffscreen = curFastRect.bottom < 64 || curFastRect.top > window.innerHeight - 24;
              }
              if (!isCurFastOffscreen) {
                const curTop = currentSpatialEl.offsetTop;
                const isMainResultsGrid = parentGrid.id === "resultsGridContainer";
                if (dir === "right") {
                  const nextCard = stepCardSiblingByOffsetClient(currentSpatialEl, 1);
                  if (nextCard && Math.abs(nextCard.offsetTop - curTop) < 28) {
                    edgePushLastStepAt = Date.now();
                    edgePushArrivedEl = null;
                    setSpatialFocus(nextCard, !suppressScroll, "right");
                    return;
                  }
                  if (isMainResultsGrid) {
                    const nowEdge = Date.now();
                    if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdge - edgePushLastStepAt < 200)) {
                      edgePushArrivedEl = currentSpatialEl;
                      edgePushArrivedAt = nowEdge;
                      return;
                    }
                    if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdge - edgePushArrivedAt < 180)) {
                      return;
                    }
                    edgePushArrivedEl = null;
                    const elevContainer = document.getElementById("tvQuickJumpElevator");
                    if (elevContainer) {
                      lastElevatorReturnEl = currentSpatialEl;
                      if (typeof openRightMenuOverlayClient === "function") {
                        openRightMenuOverlayClient(true);
                      } else {
                        elevContainer.classList.remove("is-dismissed");
                        elevContainer.classList.add("is-visible");
                      }
                      const targetElevBtn = document.getElementById("tvElevBtnWishlist") || document.getElementById("tvElevBtnSearch") || elevContainer.querySelector(".tv-elevator-btn");
                      if (targetElevBtn) {
                        setSpatialFocus(targetElevBtn, false, "right");
                        return;
                      }
                    }
                  }
                } else if (dir === "left") {
                  const prevCard = stepCardSiblingByOffsetClient(currentSpatialEl, -1);
                  if (prevCard && Math.abs(prevCard.offsetTop - curTop) < 28) {
                    edgePushLastStepAt = Date.now();
                    edgePushArrivedEl = null;
                    setSpatialFocus(prevCard, !suppressScroll, "left");
                    return;
                  }
                  if (isMainResultsGrid) {
                    const nowEdge = Date.now();
                    if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdge - edgePushLastStepAt < 200)) {
                      edgePushArrivedEl = currentSpatialEl;
                      edgePushArrivedAt = nowEdge;
                      return;
                    }
                    if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdge - edgePushArrivedAt < 180)) {
                      return;
                    }
                    edgePushArrivedEl = null;
                    if (typeof toggleFilterSidebar === "function") {
                      lastElevatorReturnEl = currentSpatialEl;
                      toggleFilterSidebar();
                      return;
                    }
                  }
                } else if (dir === "down" || dir === "up") {
                  const cols = getCachedGridColumnCountClient(parentGrid);
                  const stepDelta = dir === "down" ? cols : -cols;
                  const targetCard = stepCardSiblingByOffsetClient(currentSpatialEl, stepDelta);
                  if (targetCard) {
                    edgePushLastStepAt = Date.now();
                    edgePushArrivedEl = null;
                    setSpatialFocus(targetCard, !suppressScroll, dir);
                    return;
                  }
                  // Letzte unvollständige Reihe beim Runterdrücken direkt auf das letzte Element dieser Reihe springen
                  if (dir === "down") {
                    let probe = currentSpatialEl.nextElementSibling;
                    let lastCardBelow = null;
                    while (probe) {
                      if (probe.classList && probe.classList.contains("card") && probe.offsetTop > curTop + 28) {
                        lastCardBelow = probe;
                      }
                      probe = probe.nextElementSibling;
                    }
                    if (lastCardBelow) {
                      edgePushLastStepAt = Date.now();
                      edgePushArrivedEl = null;
                      setSpatialFocus(lastCardBelow, !suppressScroll, "down");
                      return;
                    }
                  } else if (dir === "up" && isMainResultsGrid) {
                    // O(1) Oberste Reihe im Hauptkatalog + Hoch: direkt in die Filterleiste (oder Hero-Slider / Suche) ohne Voll-DOM-Scan!
                    const firstCardInGrid = parentGrid.querySelector(".card");
                    if (!firstCardInGrid || Math.abs(curTop - firstCardInGrid.offsetTop) < 28) {
                      const ffBar = document.querySelector(".floating-filter-bar");
                      if (ffBar && ffBar.offsetParent !== null) {
                        const ffControls = Array.from(ffBar.querySelectorAll(".mode-filter-select, .new-filter-select, .sort-select, .ff-controls-grid > .btn, .f-pill, .return-last-detail-chip, .world-portal-card")).filter(el => el && !el.disabled && el.offsetParent !== null);
                        if (ffControls.length > 0) {
                          const curCardRect = getCachedSpatialRect(currentSpatialEl);
                          const cardCx = curCardRect.left + curCardRect.width / 2;
                          let bestFF = ffControls[0];
                          let bestDist = Infinity;
                          for (let i = 0; i < ffControls.length; i++) {
                            const r = getCachedSpatialRect(ffControls[i]);
                            if (r.width <= 4 || r.height <= 4) continue;
                            const d = Math.abs((r.left + r.width / 2) - cardCx);
                            if (d < bestDist) { bestDist = d; bestFF = ffControls[i]; }
                          }
                          setSpatialFocus(bestFF, !suppressScroll, "up");
                          return;
                        }
                      }
                      if (typeof expandHeroSliderAndFocusClient === "function" && expandHeroSliderAndFocusClient("hero")) {
                        return;
                      }
                      const sInpFast = document.getElementById("searchInput");
                      if (sInpFast && sInpFast.offsetParent !== null) {
                        setSpatialFocus(sInpFast, true, "up");
                        return;
                      }
                    }
                  }
                }
              }
            }
          }
        }

        // O(1) Fast-Path für horizontale Cast- & Ähnliche-Titel-Karussells (.detail-cast-track / .detail-similar-track) bei Links/Rechts
        if (
          (dir === "left" || dir === "right") &&
          currentSpatialEl &&
          currentSpatialEl.classList &&
          (currentSpatialEl.classList.contains("detail-cast-card") || currentSpatialEl.classList.contains("detail-sim-card"))
        ) {
          let sib = dir === "right" ? currentSpatialEl.nextElementSibling : currentSpatialEl.previousElementSibling;
          while (sib) {
            if (
              sib.classList &&
              (sib.classList.contains("detail-cast-card") || sib.classList.contains("detail-sim-card")) &&
              !sib.disabled &&
              !sib.hidden &&
              sib.style.display !== "none"
            ) {
              setSpatialFocus(sib, !suppressScroll, dir);
              return;
            }
            sib = dir === "right" ? sib.nextElementSibling : sib.previousElementSibling;
          }
          return;
        }

        // Linke Filter-Sidebar wird komplett im deterministischen 2D-Sidebar-Engine-Block weiter unten behandelt.

        // O(1) Fast-Path für Episoden-Zeilen (.ep-row) & horizontale Detail-Leisten ohne Voll-Modal-Scan
        if (currentSpatialEl && currentSpatialEl.closest && !state.sidebarOpen) {
          const fastEpRow = currentSpatialEl.closest(".ep-row");
          if (fastEpRow) {
            const getFastEpRowControls = (rEl) => Array.from(rEl.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
              c => c && !c.disabled && !c.hidden && c.style.display !== "none" && c.offsetParent !== null
            );
            if (dir === "left" || dir === "right") {
              const rowCtrls = getFastEpRowControls(fastEpRow);
              const eIdx = rowCtrls.indexOf(currentSpatialEl);
              if (eIdx !== -1) {
                const nextEIdx = dir === "right" ? eIdx + 1 : eIdx - 1;
                if (nextEIdx >= 0 && nextEIdx < rowCtrls.length) {
                  setSpatialFocus(rowCtrls[nextEIdx], !suppressScroll, dir);
                }
                return;
              }
            } else if (dir === "up" || dir === "down") {
              let targetRow = dir === "down" ? fastEpRow.nextElementSibling : fastEpRow.previousElementSibling;
              while (targetRow) {
                if (targetRow.classList && targetRow.classList.contains("ep-row") && targetRow.style.display !== "none" && targetRow.offsetParent !== null) {
                  break;
                }
                targetRow = dir === "down" ? targetRow.nextElementSibling : targetRow.previousElementSibling;
              }
              if (targetRow) {
                const cl = currentSpatialEl.classList;
                let preferred = null;
                if (cl && cl.contains("btn-stream-clean")) {
                  preferred = targetRow.querySelector(".btn-stream-clean");
                } else if (cl && cl.contains("stream-more-btn")) {
                  preferred = targetRow.querySelector(".stream-more-btn") || targetRow.querySelector(".btn-stream-clean");
                } else if (cl && cl.contains("ep-title")) {
                  preferred = targetRow.querySelector(".ep-title");
                } else if (cl && cl.contains("btn-tool-quiet")) {
                  preferred = targetRow.querySelector(".btn-tool-quiet") || targetRow.querySelector(".btn-stream-clean");
                } else if (cl && cl.contains("ep-ghost-btn")) {
                  if (currentSpatialEl.hasAttribute && currentSpatialEl.hasAttribute("data-ep-save-key")) {
                    preferred = targetRow.querySelector(".ep-ghost-btn[data-ep-save-key]");
                  } else if (cl.contains("admin-remap-btn")) {
                    preferred = targetRow.querySelector(".ep-ghost-btn.admin-remap-btn");
                  }
                } else if (cl && cl.contains("delivery-pill-btn")) {
                  preferred = targetRow.querySelector(".delivery-pill-btn.active") || targetRow.querySelector(".delivery-pill-btn") || targetRow.querySelector(".btn-stream-clean");
                }
                const targetCtrls = getFastEpRowControls(targetRow);
                const chosen = (preferred && targetCtrls.includes(preferred)) ? preferred : (targetCtrls[0] || null);
                if (chosen) {
                  setSpatialFocus(chosen, !suppressScroll, dir);
                  return;
                }
              }
            }
          } else if (dir === "left" || dir === "right") {
            const inActiveInfoFocusBoxFast = Boolean(
              currentSpatialEl.closest && currentSpatialEl.closest('.detail-info-focus-box[data-focus-group-active="1"]')
            );
            const fastModalRow = inActiveInfoFocusBoxFast ? null : currentSpatialEl.closest(
              ".detail-action-primary-group, #modalMoreActionsBox, .detail-kicker-row, #detailMetaCleanEl, .detail-credits-glass-strip, .detail-credits-strip, .season-toolbar-row, .season-options-row, .stream-drawer-actions-row, .season-version-filter-bar, .delivery-inline-pills"
            );
            if (fastModalRow && fastModalRow.closest("#modalRoot")) {
              const rowEls = Array.from(fastModalRow.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
                c => isSpatialElTrulyVisibleClient(c)
              );
              const rIdx = rowEls.indexOf(currentSpatialEl);
              if (rIdx !== -1) {
                const nextRIdx = dir === "right" ? rIdx + 1 : rIdx - 1;
                if (nextRIdx >= 0 && nextRIdx < rowEls.length) {
                  setSpatialFocus(rowEls[nextRIdx], !suppressScroll, dir);
                }
                return;
              }
            }
          }
        }

        const list = getVisibleFocusables();
        if (!list.length) return;

        // Falls Fokus per Maus auf einem Karten-Sub-Button lag, sauber zurück auf die Karte für nahtlose Raster-Navigation
        if (currentSpatialEl && isCardSubElement(currentSpatialEl)) {
          const parentCard = currentSpatialEl.closest(".card");
          if (parentCard) {
            clearCardSubnavState(null);
            clearAllSpatialFocusClasses(parentCard);
            currentSpatialEl = parentCard;
            currentSpatialEl.classList.add("spatial-focus");
            _activeSpatialFocusEls.add(currentSpatialEl);
          }
        }

        const elevElForHoverCheck = document.getElementById("tvQuickJumpElevator");
        const hasModalAboveElevator = Boolean(
          getTopTpVaultOverlayClient() ||
          document.getElementById("customDialogRoot")?.firstElementChild ||
          isManualNoTmdbModalOpenClient() ||
          document.getElementById("subModalOverlayRoot")?.firstElementChild ||
          document.getElementById("lightboxRoot")?.firstElementChild ||
          document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
          document.getElementById("modalRoot")?.firstElementChild
        );
        if (
          !hasModalAboveElevator &&
          elevElForHoverCheck &&
          !elevElForHoverCheck.classList.contains("is-dismissed") &&
          (elevElForHoverCheck.classList.contains("is-hover-expanded") || elevElForHoverCheck.classList.contains("has-subpanel")) &&
          (!currentSpatialEl || !(currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator")))
        ) {
          if (currentSpatialEl && !(currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"))) {
            lastElevatorReturnEl = currentSpatialEl;
          }
          if (elevElForHoverCheck.classList.contains("has-subpanel") && typeof window.focusRightMenuSubPanelBestTarget === "function") {
            if (window.focusRightMenuSubPanelBestTarget(false)) return;
          }
          const firstElevBtn = document.getElementById("tvElevBtnWishlist") || document.getElementById("tvElevBtnSearch") || document.getElementById("tvElevBtnBot") || document.getElementById("tvElevBtnTop") || elevElForHoverCheck.querySelector(".tv-elevator-btn");
          if (firstElevBtn) {
            setSpatialFocus(firstElevBtn, false, dir);
            return;
          }
        }

        if (!currentSpatialEl || !list.includes(currentSpatialEl)) {
          userScrolledRecently = false;
          const rawHeroTarget = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active") || document.getElementById("heroBtnTrailer");
          const activeHeroDot = (rawHeroTarget && list.includes(rawHeroTarget)) ? rawHeroTarget : null;
          if (activeHeroDot) {
            setSpatialFocus(activeHeroDot, true, dir);
            return;
          }
          const visibleCards = Array.from(document.querySelectorAll("#resultsGridContainer .card, #appRoot .card")).filter(el => {
            if (!list.includes(el)) return false;
            const r = el.getBoundingClientRect();
            return r.bottom > 64 && r.top < window.innerHeight - 24;
          });
          const fallbackTarget = visibleCards[0] || list.find(el => !(el.closest && (el.closest("#tvQuickJumpElevator") || el.closest("header")))) || list[0];
          setSpatialFocus(fallbackTarget, true, dir);
          return;
        }

        // Viewport-Aware Focus Recovery: Wenn man per Mausrad, Touch, Scrollbar oder rechtem Stick gescrollt hat
        // und der alte Fokus komplett außerhalb des sichtbaren Bereichs liegt, springt die Navigation direkt zum
        // besten im aktuellen Sichtfeld liegenden Element (statt off-screen weiterzuwandern oder zurückzureißen)!
        // WICHTIG: Sticky-/Fixed-Elemente (Header, Suchleiste, Dropdowns, Modals, TV-Elevator) sind IMMER im Sichtfeld
        // und dürfen niemals als "off-screen" gewertet werden (ihre bottom-Koordinate liegt bei ~46–54px < 64px!).
        const _isCurFixedOrOverlay = Boolean(
          currentSpatialEl.id === "smartPageIndicatorBtn" ||
          currentSpatialEl.id === "catalogBackToTopFab" ||
          (currentSpatialEl.closest && (
            currentSpatialEl.closest("header") ||
            currentSpatialEl.closest(".search-bar-outer") ||
            currentSpatialEl.closest("#searchAutocompleteBox") ||
            currentSpatialEl.closest("#searchGenreDropdownOverlay") ||
            currentSpatialEl.closest("#tvQuickJumpElevator") ||
            currentSpatialEl.closest("#modalRoot") ||
            currentSpatialEl.closest("#customDialogRoot") ||
            currentSpatialEl.closest("#subModalOverlayRoot") ||
            currentSpatialEl.closest("#personSpotlightOverlayRoot") ||
            currentSpatialEl.closest("#lightboxRoot") ||
            currentSpatialEl.closest("#manualNoTmdbConfirmModalOverlay") ||
            currentSpatialEl.closest(".tp-overlay-backdrop")
          ))
        );
        const _curRecoveryRect = _isCurFixedOrOverlay ? null : currentSpatialEl.getBoundingClientRect();
        const _recTopBarRect = _curRecoveryRect ? document.getElementById("topUnifiedBar")?.getBoundingClientRect() : null;
        const _recTopCut = _recTopBarRect && _recTopBarRect.bottom > 24 ? Math.max(40, _recTopBarRect.bottom - 6) : 50;
        const _isCurRecoveryOffscreen = Boolean(
          _curRecoveryRect && (
            _curRecoveryRect.bottom < _recTopCut || _curRecoveryRect.top > window.innerHeight - 24
          )
        );
        if ((userScrolledRecently || _isCurRecoveryOffscreen) && !state.sidebarOpen) {
          userScrolledRecently = false;
          if (_isCurRecoveryOffscreen) {
            const vpTop = Math.max(54, _recTopCut + 4);
            const vpBot = window.innerHeight - 16;
            const fullyVisible = [];
            let bestPartial = null;
            let bestPartialScore = -1;
            for (let i = 0; i < list.length; i++) {
              const cand = list[i];
              if (cand.closest && (cand.closest("header") || cand.closest("#tvQuickJumpElevator"))) continue;
              if (cand.classList && (cand.classList.contains("hero-meta-year") || cand.classList.contains("hero-meta-genre"))) continue;
              const r = cand.getBoundingClientRect();
              if (r.height <= 4 || r.width <= 4) continue;
              if (r.top >= vpTop && r.bottom <= vpBot) {
                fullyVisible.push(cand);
              } else {
                const overlap = Math.min(r.bottom, vpBot) - Math.max(r.top, vpTop);
                if (overlap > Math.min(36, r.height * 0.25)) {
                  const score = overlap / Math.max(1, r.height);
                  if (score > bestPartialScore) {
                    bestPartialScore = score;
                    bestPartial = cand;
                  }
                }
              }
            }
            const recoveryTarget = fullyVisible[0] || bestPartial;
            if (recoveryTarget) {
              setSpatialFocus(recoveryTarget, true, dir);
              return;
            }
          }
        }

        // Innovative, gespiegelte 2-Spalten-Navigation im linken Ambilight-Glas-Menü (#filterSidebarDrawer):
        // - Links (←) am linken Rand schließt die linke Sidebar (natürlich zur linken Bildschirmkante hin)
        // - Rechts (→) auf einer Kategorie-Zeile öffnet direkt deren Optionen-Panel (#sidebarRightSubPanel) & springt hinein
        // - Innerhalb von 2-Spalten-Grids (Zufall | Welten, Einstellungen | Im Bot | ...) wechselt ←/→ sauber zwischen Spalten
        // - Im Optionen-Panel führt ← am linken Rand zurück zur Übersicht (Split-View bleibt auf Desktop/TV erhalten, auf Mobile <= 720px klappt das Subpanel zu); → klemmt sauber am rechten Rand
        // - Hoch/Runter navigiert lückenlos durch alle 4 Bereiche & den Header inkl. Live-Split-Preview auf großen Bildschirmen
        const isSidebarTopLayer = Boolean(
          state.sidebarOpen &&
          document.getElementById("filterSidebarDrawer")?.classList.contains("open") &&
          !getTopTpVaultOverlayClient() &&
          !document.querySelector("#modalRoot .tp-overlay-backdrop") &&
          !document.getElementById("pageJumpModalRoot")?.firstElementChild &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
        );
        if (isSidebarTopLayer) {
          const sbDrawer = document.getElementById("filterSidebarDrawer");
          const sbHeader = sbDrawer ? sbDrawer.querySelector(".sidebar-header") : null;
          const sbBody = document.getElementById("sidebarDrawerBody");
          const sbSub = document.getElementById("sidebarRightSubPanel");
          const listSet = new Set(list);

          const measureSidebarItem = (el) => {
            if (!el || el.disabled || el.hidden || el.style.display === "none") return null;
            if (!listSet.has(el)) return null;
            if (el.offsetParent === null) return null;
            const r = getSpatialLayoutBox(el);
            if (r.width <= 4 || r.height <= 4) return null;
            return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
          };
          const isSidebarItemVisible = (el) => Boolean(measureSidebarItem(el));
          const groupSidebarItemsIntoRows = (container) => {
            if (!container || container.offsetParent === null) return [];
            const cRect = container.getBoundingClientRect();
            if (cRect.width <= 16 || cRect.height <= 16) return [];
            const rawItems = container.querySelectorAll(FOCUSABLE_SELECTOR);
            const meta = [];
            for (let i = 0; i < rawItems.length; i++) {
              const m = measureSidebarItem(rawItems[i]);
              if (m) meta.push(m);
            }
            if (!meta.length) return [];
            meta.sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
            const rows = [];
            for (let i = 0; i < meta.length; i++) {
              const it = meta[i];
              let placed = false;
              for (let j = rows.length - 1; j >= Math.max(0, rows.length - 2); j--) {
                const ref = rows[j][0];
                const vOv = Math.min(ref.r.bottom, it.r.bottom) - Math.max(ref.r.top, it.r.top);
                if (vOv > 4 || Math.abs(it.cy - ref.cy) <= Math.max(ref.r.height, it.r.height) * 0.55) {
                  rows[j].push(it);
                  placed = true;
                  break;
                }
              }
              if (!placed) rows.push([it]);
            }
            for (let r = 0; r < rows.length; r++) rows[r].sort((a, b) => a.r.left - b.r.left);
            return rows;
          };
          const pickClosestByX = (row, targetX) => {
            if (!row || !row.length) return null;
            let best = row[0];
            let bestDist = Infinity;
            for (let i = 0; i < row.length; i++) {
              const d = Math.abs(row[i].cx - targetX);
              if (d < bestDist) { bestDist = d; best = row[i]; }
            }
            return best.el;
          };
          const pickClosestByY = (rows, targetY) => {
            if (!rows || !rows.length) return null;
            let best = rows[0][0];
            let bestDist = Infinity;
            for (let i = 0; i < rows.length; i++) {
              const item = rows[i][0];
              const d = Math.abs(item.cy - targetY);
              if (d < bestDist) { bestDist = d; best = item; }
            }
            return best ? best.el : null;
          };
          const rememberSubFocus = (el) => {
            if (!el || !state.sidebarTab || typeof _lastSidebarSubFocusByTab === "undefined") return;
            const dfId = el.getAttribute ? el.getAttribute("data-df-id") : null;
            const elId = el.id || null;
            if (dfId || (elId && elId !== "sidebarSubResetBtn" && elId !== "sidebarSubBackBtn")) {
              _lastSidebarSubFocusByTab[state.sidebarTab] = { dfId: dfId || null, id: elId || null };
            }
          };

          let _headerItemsCache = null;
          let _leftRowsCache = null;
          let _rightRowsCache = null;
          const getHeaderItems = () => {
            if (_headerItemsCache !== null) return _headerItemsCache;
            if (!sbHeader) { _headerItemsCache = []; return _headerItemsCache; }
            const rawHdr = sbHeader.querySelectorAll(FOCUSABLE_SELECTOR);
            const out = [];
            for (let i = 0; i < rawHdr.length; i++) {
              const m = measureSidebarItem(rawHdr[i]);
              if (m) out.push(m);
            }
            out.sort((a, b) => a.r.left - b.r.left);
            _headerItemsCache = out;
            return out;
          };
          const getLeftRows = () => {
            if (_leftRowsCache === null) _leftRowsCache = groupSidebarItemsIntoRows(sbBody);
            return _leftRowsCache;
          };
          const getRightRows = () => {
            if (_rightRowsCache === null) {
              _rightRowsCache = (sbDrawer && sbDrawer.classList.contains("has-subpanel"))
                ? groupSidebarItemsIntoRows(sbSub)
                : [];
            }
            return _rightRowsCache;
          };
          const inSbHeader = Boolean(sbHeader && sbHeader.contains(currentSpatialEl));
          const inSbBody = Boolean(sbBody && sbBody.contains(currentSpatialEl));
          const inSbSub = Boolean(sbSub && sbSub.contains(currentSpatialEl));

          if (inSbHeader) {
            const headerItems = getHeaderItems();
            const hIdx = headerItems.findIndex(it => it.el === currentSpatialEl);
            if (dir === "left") {
              if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
              window._sbPrefXLeftCol = null;
              window._sbPrefXRightCol = null;
              if (hIdx > 0) {
                setSpatialFocus(headerItems[hIdx - 1].el, !suppressScroll, "left");
              }
              return;
            }
            if (dir === "right") {
              if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
              window._sbPrefXLeftCol = null;
              window._sbPrefXRightCol = null;
              if (hIdx !== -1 && hIdx + 1 < headerItems.length) {
                setSpatialFocus(headerItems[hIdx + 1].el, !suppressScroll, "right");
              } else {
                const rightRows = getRightRows();
                if (rightRows.length > 0) {
                  if (typeof focusFirstSidebarFilterOption === "function") focusFirstSidebarFilterOption();
                  else setSpatialFocus(rightRows[0][0].el, true, "right");
                }
              }
              return;
            }
            if (dir === "down") {
              const curCx = hIdx !== -1 ? headerItems[hIdx].cx : 0;
              const leftRows = getLeftRows();
              const rightRows = getRightRows();
              if (!leftRows.length && rightRows.length > 0) {
                if (typeof focusFirstSidebarFilterOption === "function") focusFirstSidebarFilterOption();
                else {
                  const target = pickClosestByX(rightRows[0], curCx) || rightRows[0][0].el;
                  setSpatialFocus(target, true, "down");
                  rememberSubFocus(target);
                }
              } else if (rightRows.length > 0 && currentSpatialEl.id === "sidebarHeaderCloseBtn") {
                if (typeof focusFirstSidebarFilterOption === "function") focusFirstSidebarFilterOption();
                else {
                  const target = pickClosestByX(rightRows[0], curCx) || rightRows[0][0].el;
                  setSpatialFocus(target, true, "down");
                  rememberSubFocus(target);
                }
              } else if (leftRows.length > 0) {
                const target = pickClosestByX(leftRows[0], curCx) || leftRows[0][0].el;
                setSpatialFocus(target, true, "down");
              } else if (rightRows.length > 0) {
                if (typeof focusFirstSidebarFilterOption === "function") focusFirstSidebarFilterOption();
                else {
                  const target = rightRows[0][0].el;
                  setSpatialFocus(target, true, "down");
                  rememberSubFocus(target);
                }
              }
              return;
            }
            if (dir === "up") return;
          }

          if (inSbBody) {
            const leftRows = getLeftRows();
            if (leftRows.length > 0) {
              let rIdx = -1;
              let cIdx = -1;
              for (let r = 0; r < leftRows.length; r++) {
                const c = leftRows[r].findIndex(it => it.el === currentSpatialEl);
                if (c !== -1) { rIdx = r; cIdx = c; break; }
              }
              if (rIdx !== -1) {
                const curItem = leftRows[rIdx][cIdx];
                if (dir === "up" || dir === "down") {
                  const prefX = (typeof window._sbPrefXLeftCol === "number") ? window._sbPrefXLeftCol : curItem.cx;
                  window._sbPrefXLeftCol = prefX;
                  const syncSidebarSplitPreview = (nextTargetEl) => {
                    if (window._sbSplitPreviewTimer) {
                      clearTimeout(window._sbSplitPreviewTimer);
                      window._sbSplitPreviewTimer = null;
                    }
                    const hasVisibleSplitSub = Boolean(
                      sbDrawer &&
                      sbDrawer.classList.contains("has-subpanel") &&
                      sbSub &&
                      sbSub.offsetParent !== null &&
                      sbSub.offsetWidth > 16
                    );
                    if (!nextTargetEl || !hasVisibleSplitSub) return;
                    const nextCat = nextTargetEl.getAttribute ? nextTargetEl.getAttribute("data-sb-cat") : null;
                    if (!nextCat || nextCat === state.sidebarTab || typeof switchSidebarCategoryTab !== "function") return;
                    window._sbSplitPreviewTimer = setTimeout(() => {
                      window._sbSplitPreviewTimer = null;
                      if (!state.sidebarOpen || !sbDrawer || !sbDrawer.classList.contains("has-subpanel")) return;
                      if (nextCat !== state.sidebarTab) {
                        switchSidebarCategoryTab(nextCat, "preview");
                      }
                    }, 65);
                  };
                  if (dir === "up") {
                    if (rIdx > 0) {
                      const target = pickClosestByX(leftRows[rIdx - 1], prefX);
                      if (target) {
                        setSpatialFocus(target, true, "up");
                        syncSidebarSplitPreview(target);
                      }
                    } else {
                      const headerItems = getHeaderItems();
                      if (headerItems.length > 0) {
                        const hdrTarget = pickClosestByX(headerItems, prefX) || headerItems[0].el;
                        setSpatialFocus(hdrTarget, true, "up");
                      }
                    }
                    return;
                  }
                  if (dir === "down") {
                    if (rIdx + 1 < leftRows.length) {
                      const target = pickClosestByX(leftRows[rIdx + 1], prefX);
                      if (target) {
                        setSpatialFocus(target, true, "down");
                        syncSidebarSplitPreview(target);
                      }
                    }
                    return;
                  }
                }
                if (dir === "left") {
                  if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
                  window._sbPrefXLeftCol = null;
                  if (cIdx > 0) {
                    setSpatialFocus(leftRows[rIdx][cIdx - 1].el, true, "left");
                  }
                  return;
                }
                if (dir === "right") {
                  if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
                  window._sbPrefXLeftCol = null;
                  window._sbPrefXRightCol = null;
                  if (cIdx + 1 < leftRows[rIdx].length) {
                    setSpatialFocus(leftRows[rIdx][cIdx + 1].el, true, "right");
                    return;
                  }
                  const sbCat = currentSpatialEl.getAttribute ? currentSpatialEl.getAttribute("data-sb-cat") : null;
                  if (sbCat && typeof switchSidebarCategoryTab === "function") {
                    isKeyboardNavActive = true;
                    switchSidebarCategoryTab(sbCat, "force");
                    return;
                  }
                  const rightRows = getRightRows();
                  if (rightRows.length > 0) {
                    if (typeof focusFirstSidebarFilterOption === "function") {
                      focusFirstSidebarFilterOption();
                    } else {
                      const subTarget = pickClosestByY(rightRows, curItem.cy) || rightRows[0][0].el;
                      if (subTarget) {
                        setSpatialFocus(subTarget, true, "right");
                        rememberSubFocus(subTarget);
                      }
                    }
                  }
                  return;
                }
              }
            }
          }

          if (inSbSub) {
            const rightRows = getRightRows();
            if (rightRows.length > 0) {
              let rIdx = -1;
              let cIdx = -1;
              for (let r = 0; r < rightRows.length; r++) {
                const c = rightRows[r].findIndex(it => it.el === currentSpatialEl);
                if (c !== -1) { rIdx = r; cIdx = c; break; }
              }
              if (rIdx !== -1) {
                const curItem = rightRows[rIdx][cIdx];
                if (dir === "up" || dir === "down") {
                  const prefX = (typeof window._sbPrefXRightCol === "number") ? window._sbPrefXRightCol : curItem.cx;
                  window._sbPrefXRightCol = prefX;
                  if (dir === "up") {
                    if (rIdx > 0) {
                      const target = pickClosestByX(rightRows[rIdx - 1], prefX);
                      if (target) {
                        setSpatialFocus(target, true, "up");
                        rememberSubFocus(target);
                      }
                    } else {
                      const headerItems = getHeaderItems();
                      if (headerItems.length > 0) {
                        const hdrTarget = pickClosestByX(headerItems, prefX) || headerItems[headerItems.length - 1].el;
                        setSpatialFocus(hdrTarget, true, "up");
                      }
                    }
                    return;
                  }
                  if (dir === "down") {
                    if (rIdx + 1 < rightRows.length) {
                      const target = pickClosestByX(rightRows[rIdx + 1], prefX);
                      if (target) {
                        setSpatialFocus(target, true, "down");
                        rememberSubFocus(target);
                      }
                    }
                    return;
                  }
                }
                if (dir === "left") {
                  if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
                  window._sbPrefXRightCol = null;
                  window._sbPrefXLeftCol = null;
                  if (cIdx > 0) {
                    const target = rightRows[rIdx][cIdx - 1].el;
                    setSpatialFocus(target, true, "left");
                    rememberSubFocus(target);
                    return;
                  }
                  rememberSubFocus(currentSpatialEl);
                  // Gespiegelt zum rechten Menü: Auf Desktop/TV (Split-View sichtbar) bleibt das Subpanel offen und der Fokus kehrt direkt zur aktiven Kategorie links zurück!
                  const leftRows = getLeftRows();
                  if (leftRows.length > 0 && state.sidebarTab) {
                    const activeCatRow =
                      document.getElementById("sidebarCatTab_" + state.sidebarTab) ||
                      document.getElementById("sidebarSecBtn_" + state.sidebarTab);
                    if (activeCatRow && isSidebarItemVisible(activeCatRow)) {
                      setSpatialFocus(activeCatRow, true, "left");
                      return;
                    }
                  }
                  if (typeof closeSidebarSubPanelToMain === "function") {
                    closeSidebarSubPanelToMain();
                  }
                  return;
                }
                if (dir === "right") {
                  window._sbPrefXRightCol = null;
                  if (cIdx + 1 < rightRows[rIdx].length) {
                    const target = rightRows[rIdx][cIdx + 1].el;
                    setSpatialFocus(target, true, "right");
                    rememberSubFocus(target);
                  }
                  return;
                }
              }
            }
          }

          // Fallback innerhalb der offenen linken Sidebar (falls Fokus noch nicht in einer Spalte lag)
          const fallbackSb = (rightRows.length > 0 && !leftRows.length)
            ? rightRows[0][0].el
            : (document.getElementById("sidebarCatTab_genres") || (leftRows[0] && leftRows[0][0].el) || (headerItems[0] && headerItems[0].el));
          if (fallbackSb) {
            setSpatialFocus(fallbackSb, true, dir);
            return;
          }
        }

        // Vereinheitlichte, deterministische 2-Zonen-Fokusfalle für das Such-Genre-Menü (#searchGenreDropdownOverlay):
        // - Öffnen springt sofort auf "Alle Genres" (bzw. das aktive Genre) im Menü unten
        // - ↑ aus oberster Chip-Reihe springt direkt zu Filme / Serien (bzw. Schließen) im Menü-Header; ↓ kehrt ins Chip-Grid zurück
        // - Pfeiltasten bleiben strikt im Menü (Raus-Navigieren sauber über Back / Esc / Rausklicken / Schließen / Auswahl)
        const genreOverlayEl = document.getElementById("searchGenreDropdownOverlay");
        const isGenreOverlayTopLayer = Boolean(
          genreOverlayEl &&
          genreOverlayEl.classList.contains("open") &&
          !state.sidebarOpen &&
          !document.querySelector("#modalRoot .tp-overlay-backdrop") &&
          !getTopTpVaultOverlayClient() &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !document.getElementById("pageJumpModalRoot")?.firstElementChild &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
        );
        if (isGenreOverlayTopLayer) {
          const gHeaderEl = genreOverlayEl.querySelector(".genre-overlay-header");
          const gGridEl = genreOverlayEl.querySelector(".genre-overlay-grid");
          const listSetG = new Set(list);
          const measureGenreItem = (el) => {
            if (!el || el.disabled || el.hidden || el.style.display === "none") return null;
            if (!listSetG.has(el)) return null;
            if (el.offsetParent === null) return null;
            const r = getSpatialLayoutBox(el);
            if (r.width <= 4 || r.height <= 4) return null;
            return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
          };
          const gHeaderItems = [];
          if (gHeaderEl) {
            const rawHdr = gHeaderEl.querySelectorAll(".genre-overlay-type-btn, .genre-overlay-close-btn");
            for (let i = 0; i < rawHdr.length; i++) {
              const m = measureGenreItem(rawHdr[i]);
              if (m) gHeaderItems.push(m);
            }
            gHeaderItems.sort((a, b) => a.r.left - b.r.left);
          }
          const gChipMeta = [];
          if (gGridEl) {
            const rawChips = gGridEl.querySelectorAll(".genre-overlay-chip");
            for (let i = 0; i < rawChips.length; i++) {
              const m = measureGenreItem(rawChips[i]);
              if (m) gChipMeta.push(m);
            }
            gChipMeta.sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
          }
          const gChipRows = [];
          for (let i = 0; i < gChipMeta.length; i++) {
            const it = gChipMeta[i];
            let placed = false;
            for (let j = gChipRows.length - 1; j >= Math.max(0, gChipRows.length - 2); j--) {
              const ref = gChipRows[j][0];
              const vOv = Math.min(ref.r.bottom, it.r.bottom) - Math.max(ref.r.top, it.r.top);
              if (vOv > 4 || Math.abs(it.cy - ref.cy) <= Math.max(ref.r.height, it.r.height) * 0.55) {
                gChipRows[j].push(it);
                placed = true;
                break;
              }
            }
            if (!placed) gChipRows.push([it]);
          }
          gChipRows.forEach(row => row.sort((a, b) => a.r.left - b.r.left));
          const pickGenreClosestByX = (row, targetX) => {
            if (!row || !row.length) return null;
            let best = row[0];
            let bestDist = Infinity;
            for (let i = 0; i < row.length; i++) {
              const d = Math.abs(row[i].cx - targetX);
              if (d < bestDist) { bestDist = d; best = row[i]; }
            }
            return best.el;
          };

          if (!currentSpatialEl || !genreOverlayEl.contains(currentSpatialEl)) {
            const initialChip =
              genreOverlayEl.querySelector(".genre-overlay-chip.active") ||
              (gChipRows[0] && gChipRows[0][0].el) ||
              (gHeaderItems[0] && gHeaderItems[0].el);
            if (initialChip) setSpatialFocus(initialChip, false, dir);
            return;
          }

          const gHdrIdx = gHeaderItems.findIndex(it => it.el === currentSpatialEl);
          if (gHdrIdx !== -1) {
            if (dir === "left") {
              window._genreOverlayPrefX = null;
              if (gHdrIdx > 0) setSpatialFocus(gHeaderItems[gHdrIdx - 1].el, false, "left");
              return;
            }
            if (dir === "right") {
              window._genreOverlayPrefX = null;
              if (gHdrIdx + 1 < gHeaderItems.length) setSpatialFocus(gHeaderItems[gHdrIdx + 1].el, false, "right");
              return;
            }
            if (dir === "down" && gChipRows.length > 0) {
              const isTypeBtn = currentSpatialEl.classList && currentSpatialEl.classList.contains("genre-overlay-type-btn");
              const activeChip = genreOverlayEl.querySelector(".genre-overlay-chip.active");
              const targetChip = (isTypeBtn && activeChip && gChipMeta.some(it => it.el === activeChip))
                ? activeChip
                : (pickGenreClosestByX(gChipRows[0], gHeaderItems[gHdrIdx].cx) || gChipRows[0][0].el);
              if (targetChip) setSpatialFocus(targetChip, true, "down");
              return;
            }
            return;
          }

          let grIdx = -1;
          let gcIdx = -1;
          for (let r = 0; r < gChipRows.length; r++) {
            const c = gChipRows[r].findIndex(it => it.el === currentSpatialEl);
            if (c !== -1) { grIdx = r; gcIdx = c; break; }
          }
          if (grIdx !== -1) {
            const curChip = gChipRows[grIdx][gcIdx];
            if (dir === "left") {
              window._genreOverlayPrefX = null;
              if (gcIdx > 0) setSpatialFocus(gChipRows[grIdx][gcIdx - 1].el, true, "left");
              return;
            }
            if (dir === "right") {
              window._genreOverlayPrefX = null;
              if (gcIdx + 1 < gChipRows[grIdx].length) setSpatialFocus(gChipRows[grIdx][gcIdx + 1].el, true, "right");
              return;
            }
            if (dir === "down") {
              const prefX = (typeof window._genreOverlayPrefX === "number") ? window._genreOverlayPrefX : curChip.cx;
              window._genreOverlayPrefX = prefX;
              if (grIdx + 1 < gChipRows.length) {
                const target = pickGenreClosestByX(gChipRows[grIdx + 1], prefX);
                if (target) setSpatialFocus(target, true, "down");
              }
              return;
            }
            if (dir === "up") {
              const prefX = (typeof window._genreOverlayPrefX === "number") ? window._genreOverlayPrefX : curChip.cx;
              window._genreOverlayPrefX = prefX;
              if (grIdx > 0) {
                const target = pickGenreClosestByX(gChipRows[grIdx - 1], prefX);
                if (target) setSpatialFocus(target, true, "up");
                return;
              }
              if (gHeaderItems.length > 0) {
                window._genreOverlayPrefX = null;
                // Von den linken/mittleren Chips (z. B. "Alle Genres") direkt den umschaltbaren Filme/Serien-Button ansteuern; ganz rechts Schließen/Reset
                const isRightmostCol = gChipRows[0].length >= 3 && gcIdx === gChipRows[0].length - 1;
                const switchableTypeBtn = gHeaderItems.find(it => it.el.classList.contains("genre-overlay-type-btn") && !it.el.classList.contains("active"));
                const anyTypeBtn = gHeaderItems.find(it => it.el.classList.contains("genre-overlay-type-btn"));
                const hdrTarget = isRightmostCol
                  ? (pickGenreClosestByX(gHeaderItems, curChip.cx) || gHeaderItems[gHeaderItems.length - 1].el)
                  : ((switchableTypeBtn && switchableTypeBtn.el) || (anyTypeBtn && anyTypeBtn.el) || pickGenreClosestByX(gHeaderItems, curChip.cx) || gHeaderItems[0].el);
                if (hdrTarget) setSpatialFocus(hdrTarget, false, "up");
              }
              return;
            }
          }
          return;
        }

        // Schnelle, intelligente Tab-Navigation in der Einstellungs-Ansicht (←/→ wechselt Tabs direkt live, ↓ springt ins geöffnete Einstellungs-Panel)
        if (state.currentView === "settings" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#appRoot")) {
          const settingsHeaderActions = document.querySelector("#appRoot .tp-view-header-actions");
          if (settingsHeaderActions && settingsHeaderActions.contains(currentSpatialEl)) {
            const hdrBtns = Array.from(settingsHeaderActions.querySelectorAll("button, .btn")).filter(el => list.includes(el));
            const hIdx = hdrBtns.indexOf(currentSpatialEl);
            if (hIdx !== -1) {
              if (dir === "left" || dir === "right") {
                const nextIdx = dir === "right" ? hIdx + 1 : hIdx - 1;
                if (nextIdx >= 0 && nextIdx < hdrBtns.length) {
                  const nextBtn = hdrBtns[nextIdx];
                  const nextTabKey = nextBtn.getAttribute("data-settings-tab-btn");
                  if (nextTabKey && typeof switchSettingsSectionTabClient === "function") {
                    switchSettingsSectionTabClient(nextTabKey, false);
                  }
                  setSpatialFocus(nextBtn, false, dir);
                }
                return;
              }
              if (dir === "down" && typeof focusFirstVisibleSettingsOptionClient === "function") {
                if (focusFirstVisibleSettingsOptionClient()) return;
              }
            }
          }
        }

        // Referenzen auf die Suchleiste & Kopfzeile
        const sScope = document.getElementById("searchGenreTriggerBtn") || document.getElementById("searchGenreSelect") || document.getElementById("searchScopeSelect");
        const sInp = document.getElementById("searchInput");
        const sClear = document.getElementById("searchClearBtn") || document.querySelector(".search-clear-btn");
        const sSub = document.querySelector(".search-submit-btn");
        const sClearVisible = Boolean(sClear && !sClear.classList.contains("is-empty") && list.includes(sClear));

        const focusSearchOrHeaderUp = () => {
          if (sInp && list.includes(sInp)) {
            setSpatialFocus(sInp, true);
            return true;
          }
          const switchableTab = document.querySelector(".media-mode-tab:not(.active-movie):not(.active-series)");
          if (switchableTab && list.includes(switchableTab)) {
            setSpatialFocus(switchableTab, true);
            return true;
          }
          const menuBtn = document.getElementById("sidebarToggleBtn");
          if (menuBtn && list.includes(menuBtn)) {
            setSpatialFocus(menuBtn, true);
            return true;
          }
          return false;
        };

        // Falls eine aufgeklappte Beschreibungs-Scrollbox (.expandable-desc-box.is-expanded) fokussiert ist:
        // Hoch/Runter scrollt zuerst weich durch den Beschreibungstext; am oberen/unteren Ende klappt sie geordnet ein und wandert ins Nachbar-Band!
        if (currentSpatialEl.classList && currentSpatialEl.classList.contains("expandable-desc-box") && currentSpatialEl.classList.contains("is-expanded")) {
          const sc = currentSpatialEl.querySelector(".expandable-desc-scroll");
          if (sc && (dir === "down" || dir === "up")) {
            const maxSc = Math.max(0, sc.scrollHeight - sc.clientHeight);
            if (dir === "down" && sc.scrollTop < maxSc - 4) {
              sc.scrollBy({ top: 48, behavior: getSpatialScrollBehaviorClient() });
              if (typeof window.syncExpandableDescScrollFadeClient === "function") {
                requestAnimationFrame(() => window.syncExpandableDescScrollFadeClient(currentSpatialEl));
              }
              return;
            }
            if (dir === "up" && sc.scrollTop > 4) {
              sc.scrollBy({ top: -48, behavior: getSpatialScrollBehaviorClient() });
              if (typeof window.syncExpandableDescScrollFadeClient === "function") {
                requestAnimationFrame(() => window.syncExpandableDescScrollFadeClient(currentSpatialEl));
              }
              return;
            }
            // Am Textanfang (↑) oder Textende (↓): sauber einklappen, bevor die Zeilen-Leiter ins Nachbar-Band weiterzieht
            if (currentSpatialEl.id && typeof toggleExpandableDescriptionClient === "function") {
              toggleExpandableDescriptionClient(null, currentSpatialEl.id, false);
              invalidateSpatialTickRectCache();
            }
          }
        }

        const curHero = currentSpatialEl.closest ? currentSpatialEl.closest(".hero") : null;
        if (curHero) {
          const actDot = curHero.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || curHero.querySelector(".hero-dot.active");
          const playBtnHero = document.getElementById("heroBtnPlay");
          const trBtn = document.getElementById("heroBtnTrailer");
          const detBtn = document.getElementById("heroBtnDetails");
          const wlHeroBtn = document.getElementById("heroBtnWishlist");
          const descHeroEl = document.getElementById("heroDescEl");
          const descHeroTransBtn = document.getElementById("heroDescTranslateBtn");

          const scrollDownFromHeroToCatalog = () => {
            const usesCurtainCollapse = Boolean(document.getElementById("heroCurtainShell"));
            if (typeof scrollToCatalogBelowHeroClient === "function") {
              scrollToCatalogBelowHeroClient(null, { bounceLock: true });
            }
            const focusFirstCatalogEntry = () => {
              const firstCatalogCard = document.querySelector("#resultsGridContainer .card, #appRoot .card");
              const fallbackFilterEl = document.querySelector(".floating-filter-bar .f-pill, .floating-filter-bar .sort-select, .floating-filter-bar .mode-filter-select, .floating-filter-bar .new-filter-select");
              const targetEl = firstCatalogCard || fallbackFilterEl;
              if (usesCurtainCollapse) {
                if ((window.scrollY || window.pageYOffset || 0) !== 0) {
                  window.scrollTo(0, 0);
                }
                if (targetEl) {
                  jumpSpatialFocus(targetEl, false, "down");
                }
              } else if (targetEl) {
                jumpSpatialFocus(targetEl, false, "down");
                const topBarH = (document.getElementById("topUnifiedBar")?.offsetHeight) || 54;
                const r = targetEl.getBoundingClientRect();
                const curY = window.scrollY || window.pageYOffset || 0;
                const destY = Math.max(0, Math.round(curY + r.top - topBarH - 18));
                window.scrollTo({ top: destY, behavior: getSpatialScrollBehaviorClient() });
              }
            };
            focusFirstCatalogEntry();
            requestAnimationFrame(() => {
              if (usesCurtainCollapse && (window.scrollY || window.pageYOffset || 0) !== 0) {
                window.scrollTo(0, 0);
              }
            });
          };

          if (descHeroEl && typeof syncExpandableDescriptionsOverflowClient === "function") {
            syncExpandableDescriptionsOverflowClient(descHeroEl);
          }

          // Einheitliche Zeilen-Leiter im Haupt-Hero-Slider (1:1 zur Detailseite):
          // Topbar/Suche ↕ Meta (Jahr, Genres) ↕ Beschreibung (+ Übersetzen, nur wenn aktiv) ↕ Aktionen (Play/Trailer/Details/Merkliste) ↕ Katalog
          const heroMetaEls = Array.from(curHero.querySelectorAll("#heroMetaCleanEl .hero-meta-year, #heroMetaCleanEl .hero-meta-genre"))
            .filter(el => isSpatialElTrulyVisibleClient(el));
          const heroDescEls = [];
          if (descHeroEl && (descHeroEl.classList.contains("is-long-desc") || descHeroEl.classList.contains("is-expanded")) && isSpatialElTrulyVisibleClient(descHeroEl)) {
            heroDescEls.push(descHeroEl);
          }
          if (descHeroTransBtn && isSpatialElTrulyVisibleClient(descHeroTransBtn)) {
            heroDescEls.push(descHeroTransBtn);
          }
          const heroActionEls = [playBtnHero, trBtn, detBtn, wlHeroBtn].filter(el => isSpatialElTrulyVisibleClient(el));

          const heroBands = [];
          if (heroMetaEls.length > 0) heroBands.push({ key: "meta", els: heroMetaEls });
          if (heroDescEls.length > 0) heroBands.push({ key: "desc", els: heroDescEls });
          if (heroActionEls.length > 0) heroBands.push({ key: "action", els: heroActionEls });

          const curHeroBox = getSpatialLayoutBox(currentSpatialEl);
          const curHeroCx = curHeroBox.left + curHeroBox.width / 2;
          const pickBestHeroInBand = (band) => {
            if (!band || !band.els.length) return null;
            if (band.els.length === 1) return band.els[0];
            if (band.key === "action") {
              const pref = [playBtnHero, trBtn, detBtn, wlHeroBtn].find(el => el && band.els.includes(el));
              if (pref) return pref;
            }
            let bestEl = band.els[0];
            let bestDx = Infinity;
            for (let i = 0; i < band.els.length; i++) {
              const rb = getSpatialLayoutBox(band.els[i]);
              const nearestX = Math.max(rb.left, Math.min(curHeroCx, rb.right));
              const dx = Math.abs(nearestX - curHeroCx);
              if (dx < bestDx) { bestDx = dx; bestEl = band.els[i]; }
            }
            return bestEl;
          };

          if (currentSpatialEl.classList.contains("hero-dot") || currentSpatialEl.classList.contains("hero-circle-arrow")) {
            // Punktleiste (< • • • • ━━ • >): Links/Rechts blättert, Hoch zurück zu Aktionen, Runter direkt ins Cover-Grid
            if (dir === "left" || dir === "right") {
              setHeroSlideIndex(state.heroIndex + (dir === "right" ? 1 : -1));
              const nextDot = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active");
              if (nextDot) setSpatialFocus(nextDot, true, dir);
              return;
            }
            if (dir === "up") {
              const upAct = pickBestHeroInBand(heroBands.find(b => b.key === "action"));
              if (upAct) { setSpatialFocus(upAct, true, "up"); return; }
              if (focusSearchOrHeaderUp()) return;
            }
            if (dir === "down") {
              scrollDownFromHeroToCatalog();
              return;
            }
          }

          let curHeroBandIdx = -1;
          for (let b = 0; b < heroBands.length; b++) {
            if (heroBands[b].els.includes(currentSpatialEl)) {
              curHeroBandIdx = b;
              break;
            }
          }
          if (curHeroBandIdx === -1) {
            if (currentSpatialEl.id === "heroDescEl" || currentSpatialEl.id === "heroDescTranslateBtn") {
              curHeroBandIdx = heroBands.findIndex(b => b.key === "desc");
            } else if (currentSpatialEl.classList.contains("hero-meta-year") || currentSpatialEl.classList.contains("hero-meta-genre")) {
              curHeroBandIdx = heroBands.findIndex(b => b.key === "meta");
            } else if (currentSpatialEl.closest && currentSpatialEl.closest("#heroActionsBox")) {
              curHeroBandIdx = heroBands.findIndex(b => b.key === "action");
            }
          }

          if (dir === "left" || dir === "right") {
            if (curHeroBandIdx !== -1) {
              const band = heroBands[curHeroBandIdx];
              const idxInBand = band.els.indexOf(currentSpatialEl);
              if (idxInBand !== -1) {
                const nextInBand = dir === "right" ? idxInBand + 1 : idxInBand - 1;
                if (nextInBand >= 0 && nextInBand < band.els.length) {
                  setSpatialFocus(band.els[nextInBand], true, dir);
                  return;
                }
              }
            }
            // Am äußeren linken/rechten Rand der Hero-Zeile -> sauber zum vorherigen/nächsten Highlight-Slide blättern
            const prevFocusedId = currentSpatialEl.id;
            setHeroSlideIndex(state.heroIndex + (dir === "right" ? 1 : -1));
            const nextDescAfterSlide = document.getElementById("heroDescEl");
            if (nextDescAfterSlide && typeof syncExpandableDescriptionsOverflowClient === "function") {
              syncExpandableDescriptionsOverflowClient(nextDescAfterSlide);
            }
            const nextKeepEl = (prevFocusedId && document.getElementById(prevFocusedId)) || null;
            const freshActDot = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active");
            const nextHeroFocus = (nextKeepEl && isSpatialElTrulyVisibleClient(nextKeepEl))
              ? nextKeepEl
              : ([
                  document.getElementById("heroBtnPlay"),
                  document.getElementById("heroBtnTrailer"),
                  document.getElementById("heroBtnDetails"),
                  document.getElementById("heroBtnWishlist"),
                  freshActDot
                ].find(el => isSpatialElTrulyVisibleClient(el)) || null);
            if (nextHeroFocus) setSpatialFocus(nextHeroFocus, true, dir);
            return;
          }

          if (dir === "up") {
            if (curHeroBandIdx > 0) {
              const upHeroTarget = pickBestHeroInBand(heroBands[curHeroBandIdx - 1]);
              if (upHeroTarget) {
                setSpatialFocus(upHeroTarget, true, "up");
                return;
              }
            }
            if (focusSearchOrHeaderUp()) return;
          }

          if (dir === "down") {
            if (curHeroBandIdx !== -1 && curHeroBandIdx < heroBands.length - 1) {
              const downHeroTarget = pickBestHeroInBand(heroBands[curHeroBandIdx + 1]);
              if (downHeroTarget) {
                setSpatialFocus(downHeroTarget, true, "down");
                return;
              }
            }
            scrollDownFromHeroToCatalog();
            return;
          }
        }

        // Kompakter 1-Zeilen Spotlight-Strip (.hero-collapsed-strip): Hoch springt direkt zur Suche (#searchInput)
        const curCollapsedStrip = currentSpatialEl.closest ? currentSpatialEl.closest(".hero-collapsed-strip") : null;
        if (curCollapsedStrip && dir === "up") {
          if (focusSearchOrHeaderUp()) return;
        }

        // Deterministische Hoch/Runter-Navigation innerhalb der Such-Vorschlagsliste (#searchAutocompleteBox)
        const inAutocompleteBox = Boolean(currentSpatialEl.closest && currentSpatialEl.closest("#searchAutocompleteBox"));
        if (inAutocompleteBox) {
          const acItems = Array.from(document.querySelectorAll("#searchAutocompleteBox.open .ac-item")).filter(el => list.includes(el));
          const acIdx = acItems.indexOf(currentSpatialEl);
          if (dir === "down") {
            if (acIdx === -1 && acItems.length > 0) {
              setSpatialFocus(acItems[0], true, "down");
              return;
            }
            if (acIdx !== -1 && acIdx + 1 < acItems.length) {
              setSpatialFocus(acItems[acIdx + 1], true, "down");
              return;
            }
            const firstBelowCard =
              document.querySelector("#resultsGridContainer .card") ||
              document.querySelector("#appRoot .card") ||
              document.querySelector(".floating-filter-bar .f-pill");
            if (firstBelowCard && list.includes(firstBelowCard)) {
              closeAutocomplete();
              setSpatialFocus(firstBelowCard, true, "down");
            }
            return;
          }
          if (dir === "up") {
            if (acIdx > 0) {
              setSpatialFocus(acItems[acIdx - 1], true, "up");
              return;
            }
            if (sInp && list.includes(sInp)) {
              if (typeof setAutocompleteHighlightIndexClient === "function") setAutocompleteHighlightIndexClient(-1);
              setSpatialFocus(sInp, true, "up");
              const isTvNoKbPop = Boolean(
                (document.body && document.body.dataset && document.body.dataset.device === "tv") ||
                (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
              );
              if (!isTvNoKbPop) {
                try { sInp.focus({ preventScroll: true }); } catch (e) { try { sInp.focus(); } catch (e2) {} }
              }
              return;
            }
          }
          if (dir === "left" || dir === "right") {
            return;
          }
        }

        // Einzeilige Top-Leiste (<header id="topUnifiedBar" class="search-bar-outer">):
        // Deterministische Links/Rechts-Reihenfolge über alle 38px-Elemente (☰ Menü / ← Zurück -> Logo -> Filme -> Serien -> Genre -> Suche -> ✕ -> 🔍 -> 💾 Merkliste -> ▴ Einklappen / ◀ ▶)
        const topHideBtn = document.getElementById("heroHideBtn");
        const topHideVisible = Boolean(topHideBtn && list.includes(topHideBtn));
        const topBackBtn = document.getElementById("topBarBackBtn");
        const topPrevAdjBtn = document.getElementById("modalAdjPrevBtn");
        const topNextAdjBtn = document.getElementById("modalAdjNextBtn");
        const mobCollapseBtn = document.getElementById("mobileSearchCollapseBtn");
        const inGenreOverlay = Boolean(currentSpatialEl.closest && currentSpatialEl.closest("#searchGenreDropdownOverlay"));
        const inHeader = !inAutocompleteBox && !inGenreOverlay && Boolean(
          (currentSpatialEl.closest && (currentSpatialEl.closest("header") || currentSpatialEl.closest(".search-bar-outer"))) ||
          currentSpatialEl === topBackBtn ||
          currentSpatialEl === topPrevAdjBtn ||
          currentSpatialEl === topNextAdjBtn ||
          currentSpatialEl === mobCollapseBtn ||
          currentSpatialEl === sScope ||
          currentSpatialEl === sInp ||
          currentSpatialEl === sClear ||
          currentSpatialEl === sSub ||
          currentSpatialEl === topHideBtn
        );
        if (currentSpatialEl && currentSpatialEl.id === "wishlistSearchInp" && dir === "down") {
          if (searchShortcutReturnCardEl && document.body.contains(searchShortcutReturnCardEl) && list.includes(searchShortcutReturnCardEl)) {
            const returnCard = searchShortcutReturnCardEl;
            searchShortcutReturnCardEl = null;
            setSpatialFocus(returnCard, true, "down");
            return;
          }
        }

        if (inHeader) {
          if (dir === "left" || dir === "right") {
            const headerOrder = [
              document.getElementById("sidebarToggleBtn"),
              topBackBtn,
              document.getElementById("headerBrandLogo"),
              document.getElementById("tabBtnMovies"),
              document.getElementById("tabBtnSeries"),
              mobCollapseBtn,
              sScope,
              sInp,
              sClearVisible ? sClear : null,
              sSub,
              document.getElementById("navBtnWishlist"),
              topHideVisible ? topHideBtn : null,
              topPrevAdjBtn,
              topNextAdjBtn
            ].filter(el => el && list.includes(el));
            const hIdx = headerOrder.indexOf(currentSpatialEl);
            if (hIdx !== -1) {
              const nextHIdx = dir === "right" ? hIdx + 1 : hIdx - 1;
              if (nextHIdx >= 0 && nextHIdx < headerOrder.length) {
                setSpatialFocus(headerOrder[nextHIdx], true, dir);
              }
              return;
            }
          }
          if (dir === "up") {
            if (window._tpSearchHoldUpWaitKeyUp || verticalTurboExpressDone || verticalHoldTimer) {
              return;
            }
            const onSearchBarEl = Boolean(
              currentSpatialEl && (
                currentSpatialEl.id === "searchInput" ||
                (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar"))
              )
            );
            const acOpenNow = Boolean(document.getElementById("searchAutocompleteBox")?.classList.contains("open"));
            if (onSearchBarEl && !acOpenNow && typeof handleSearchArrowUpRandomClient === "function") {
              handleSearchArrowUpRandomClient(document.getElementById("searchInput"));
              return;
            }
            const modalBackdropEl = document.querySelector("#modalRoot .modal-backdrop");
            if (modalBackdropEl && modalBackdropEl.scrollTop > 10) {
              modalBackdropEl.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
            } else if ((window.scrollY || window.pageYOffset || 0) > 15) {
              window.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
            } else if (!modalBackdropEl && typeof expandHeroSliderAndFocusClient === "function") {
              const isHeroCollapsedNow = Boolean(
                (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) ||
                (document.body && document.body.classList.contains("hero-scrolled-past")) ||
                state.heroHidden
              );
              if (isHeroCollapsedNow) {
                expandHeroSliderAndFocusClient("hero");
              }
            }
            return;
          }
          if (dir === "down") {
            const firstGenreChip =
              document.querySelector("#searchGenreDropdownOverlay.open .genre-overlay-chip.active") ||
              document.querySelector("#searchGenreDropdownOverlay.open .genre-overlay-chip");
            if (firstGenreChip && list.includes(firstGenreChip)) {
              setSpatialFocus(firstGenreChip, !suppressScroll);
              return;
            }
            const firstAc = document.querySelector("#searchAutocompleteBox.open .ac-item");
            if (firstAc && list.includes(firstAc)) {
              setSpatialFocus(firstAc, !suppressScroll);
              return;
            }
            // Wenn die Detailansicht (#modalRoot) offen ist: Schnellspur nach unten!
            // Bei offener Bühne springt Runter aus der Kopfzeile direkt auf den primären sichtbaren Aktions-Button (2 Klicks bis in die Streams/Staffeln).
            const openModalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
            if (openModalBackdrop) {
              const isDetailClosed = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
              if (isDetailClosed) {
                const bodyCandidates = Array.from(
                  openModalBackdrop.querySelectorAll("#detailContentBodyEl .detail-info-focus-box, #detailContentBodyEl .season-tab-btn.active, #detailContentBodyEl .season-tab-btn, #detailContentBodyEl .btn-stream-clean, #detailContentBodyEl .ep-title, #detailContentBodyEl .detail-cast-card, #detailContentBodyEl .detail-sim-card")
                );
                const bodyTarget = bodyCandidates.find(el => isSpatialElTrulyVisibleClient(el)) || null;
                if (bodyTarget) {
                  setSpatialFocus(bodyTarget, openModalBackdrop.scrollTop > 4, "down");
                  return;
                }
              }
              if (openModalBackdrop.scrollTop > 2 && typeof scrollDetailModalToHeroStageTopClient === "function") {
                scrollDetailModalToHeroStageTopClient();
                invalidateSpatialTickRectCache();
              }
              const stageDownPriority = [
                openModalBackdrop.querySelector("#detailPrimaryPlayBtn"),
                openModalBackdrop.querySelector("#detailTrailerBtn"),
                openModalBackdrop.querySelector("#modalWishlistBtn"),
                openModalBackdrop.querySelector(".detail-btn-play-white"),
                openModalBackdrop.querySelector(".detail-btn-glass"),
                openModalBackdrop.querySelector("#detailMetaCleanEl .hero-meta-year"),
                openModalBackdrop.querySelector("#detailMetaCleanEl .detail-meta-link"),
                openModalBackdrop.querySelector("#detailMetaCleanEl .hero-meta-genre"),
                openModalBackdrop.querySelector("#detailKickerEl .detail-kicker-link")
              ];
              const modalStageTarget = stageDownPriority.find(el => isSpatialElTrulyVisibleClient(el)) || null;
              if (modalStageTarget) {
                setSpatialFocus(modalStageTarget, false, "down");
                return;
              }
            }
            // Exakter Rücksprung zum ursprünglich gewählten Film, von dem aus „Pfeil oben halten -> Suche“ gestartet wurde
            if (searchShortcutReturnCardEl && document.body.contains(searchShortcutReturnCardEl) && list.includes(searchShortcutReturnCardEl)) {
              const returnCard = searchShortcutReturnCardEl;
              searchShortcutReturnCardEl = null;
              setSpatialFocus(returnCard, true, "down");
              return;
            }
            const isScrolledPastHero = Boolean(
              (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) ||
              (document.body && document.body.classList.contains("hero-scrolled-past")) ||
              (typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden))
            );
            if (!isScrolledPastHero) {
              const heroEntryTarget = [
                document.getElementById("heroBtnPlay"),
                document.getElementById("heroBtnTrailer"),
                document.getElementById("heroBtnDetails"),
                document.getElementById("heroBtnWishlist"),
                document.querySelector("#heroMetaCleanEl .hero-meta-year"),
                document.querySelector("#heroMetaCleanEl .hero-meta-genre")
              ].find(el => el && isSpatialElTrulyVisibleClient(el)) || null;
              if (heroEntryTarget) {
                setSpatialFocus(heroEntryTarget, !suppressScroll, "down");
                return;
              }
            }
            // Von oben nach unten überspringt die Kopfzeile die Filterleiste und springt direkt auf das erste Cover (von unten nach oben per 1× Hoch ab der obersten Cover-Reihe landet der Fokus in der Filter-/Sortierleiste)
            const firstDirectCard = document.querySelector("#resultsGridContainer .card, #appRoot .card");
            if (firstDirectCard && list.includes(firstDirectCard)) {
              setSpatialFocus(firstDirectCard, !suppressScroll, "down");
              return;
            }
            const firstFilterFallback = document.querySelector(".floating-filter-bar .mode-filter-select, .floating-filter-bar .new-filter-select, .floating-filter-bar .sort-select, .floating-filter-bar .ff-controls-grid > .btn, .floating-filter-bar .f-pill");
            if (firstFilterFallback && (list.includes(firstFilterFallback) || (firstFilterFallback.offsetParent !== null && getCachedSpatialRect(firstFilterFallback).width > 4))) {
              setSpatialFocus(firstFilterFallback, !suppressScroll, "down");
              return;
            }
          }
        }

        // Deterministische 2-Spalten-Navigation innerhalb des rechten Menüs (#tvQuickJumpElevator + #rightMenuSubPanel)
        const inTvElevator = Boolean(currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"));
        const inRightMenuSubPanel = Boolean(currentSpatialEl.closest && currentSpatialEl.closest("#rightMenuSubPanel"));
        if (inTvElevator) {
          const elevContainer = document.getElementById("tvQuickJumpElevator");
          const rightHeaderEl = elevContainer ? elevContainer.querySelector(".right-sidebar-header") : null;
          const rightHeaderCloseBtn = document.getElementById("rightSidebarHeaderCloseBtn");
          const mainColEl = elevContainer ? elevContainer.querySelector(".tv-elevator-main-col") : null;
          const subPanelEl = document.getElementById("rightMenuSubPanel");
          const listSetRm = new Set(list);

          const isRmItemVisible = (el) => {
            if (!el || el.disabled || el.hidden || el.style.display === "none") return false;
            if (!listSetRm.has(el)) return false;
            if (el.offsetParent === null) return false;
            const r = getSpatialLayoutBox(el);
            return r.width > 4 && r.height > 4;
          };
          const isMainColVisible = Boolean(
            mainColEl && mainColEl.offsetParent !== null && mainColEl.getBoundingClientRect().width > 16
          );
          const hasSubPanelVisible = Boolean(
            elevContainer &&
            elevContainer.classList.contains("has-subpanel") &&
            subPanelEl &&
            subPanelEl.offsetParent !== null &&
            subPanelEl.getBoundingClientRect().width > 16
          );
          const groupRmItemsIntoRows = (els) => {
            if (!els || !els.length) return [];
            const meta = els.map(el => {
              const r = getSpatialLayoutBox(el);
              return { el, r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
            }).sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
            const rows = [];
            for (let i = 0; i < meta.length; i++) {
              const it = meta[i];
              let placed = false;
              for (let j = rows.length - 1; j >= Math.max(0, rows.length - 2); j--) {
                const ref = rows[j][0];
                const vOv = Math.min(ref.r.bottom, it.r.bottom) - Math.max(ref.r.top, it.r.top);
                if (vOv > 4 || Math.abs(it.cy - ref.cy) <= Math.max(ref.r.height, it.r.height) * 0.55) {
                  rows[j].push(it);
                  placed = true;
                  break;
                }
              }
              if (!placed) rows.push([it]);
            }
            rows.forEach(row => row.sort((a, b) => a.r.left - b.r.left));
            return rows;
          };
          const pickRmClosestByX = (row, targetX) => {
            if (!row || !row.length) return null;
            let best = row[0];
            let bestDist = Infinity;
            for (let i = 0; i < row.length; i++) {
              const d = Math.abs(row[i].cx - targetX);
              if (d < bestDist) { bestDist = d; best = row[i]; }
            }
            return best.el;
          };

          const returnFocusToCatalogFromRightMenu = () => {
            if (typeof window.rememberRightMenuSubFocusClient === "function") {
              window.rememberRightMenuSubFocusClient(currentSpatialEl);
            }
            if (typeof closeRightMenuOverlayClient === "function") {
              closeRightMenuOverlayClient(null, true);
            } else {
              if (typeof closeRightMenuSubPanelClient === "function") closeRightMenuSubPanelClient(false);
              if (elevContainer) elevContainer.classList.remove("is-visible", "is-hover-expanded", "has-subpanel");
            }
            if (lastElevatorReturnEl && document.body.contains(lastElevatorReturnEl) && lastElevatorReturnEl.offsetParent !== null) {
              setSpatialFocus(lastElevatorReturnEl, true, "left");
              return;
            }
            const visibleCards = Array.from(document.querySelectorAll("#resultsGridContainer .card, #appRoot .card")).filter(el => {
              if (!el || el.offsetParent === null) return false;
              const r = el.getBoundingClientRect();
              return r.top >= 48 && r.bottom <= window.innerHeight + 40 && r.width > 4;
            });
            if (visibleCards.length > 0) {
              visibleCards.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
              setSpatialFocus(visibleCards[0], false, "left");
            }
          };

          const focusActiveElevatorTabBtn = (forceCloseSubPanel = false) => {
            if (typeof window.rememberRightMenuSubFocusClient === "function") {
              window.rememberRightMenuSubFocusClient(currentSpatialEl);
            }
            // Auf schmalen Bildschirmen (<= 720px) ist .tv-elevator-main-col bei geöffnetem Subpanel ausgeblendet -> Subpanel schließen.
            // Auf Desktop/TV bleibt die Split-View offen, damit man mit minimalen Klicks zwischen Merkliste/Zuletzt/Suche wechseln kann!
            if (forceCloseSubPanel || !isMainColVisible) {
              if (typeof closeRightMenuSubPanelClient === "function") {
                closeRightMenuSubPanelClient(true);
                return true;
              }
            }
            const activeTabBtn =
              document.getElementById(state.rightMenuTab === "recent" ? "tvElevBtnRecent" : "tvElevBtnWishlist") ||
              document.getElementById("tvElevBtnSearch");
            if (activeTabBtn && isRmItemVisible(activeTabBtn)) {
              window._rmPrefXSubCtrl = null;
              setSpatialFocus(activeTabBtn, false, "right");
              return true;
            }
            if (typeof closeRightMenuSubPanelClient === "function") {
              closeRightMenuSubPanelClient(true);
              return true;
            }
            return false;
          };

          const elevBtns = mainColEl && isMainColVisible
            ? Array.from(mainColEl.querySelectorAll(".tv-elevator-btn")).filter(isRmItemVisible)
            : [];
          const entriesMountEl = document.getElementById("rmEntriesScrollMount");
          const getSubPanelControlElements = () => {
            if (!subPanelEl) return [];
            return Array.from(subPanelEl.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
              if (!isRmItemVisible(el)) return false;
              if (entriesMountEl && entriesMountEl.contains(el)) return false;
              return true;
            });
          };

          const inRightHeader = Boolean(rightHeaderEl && rightHeaderEl.contains(currentSpatialEl));
          if (inRightHeader) {
            if (dir === "right") {
              return;
            }
            if (dir === "left") {
              if (hasSubPanelVisible) {
                if (typeof window.focusRightMenuSubPanelBestTarget === "function" && window.focusRightMenuSubPanelBestTarget(false)) {
                  return;
                }
                const subRows = groupRmItemsIntoRows(getSubPanelControlElements());
                if (subRows.length > 0) {
                  setSpatialFocus(subRows[0][0].el, false, "left");
                }
              }
              return;
            }
            if (dir === "down") {
              if ((window._rmHeaderReturnCol === "sub" || !isMainColVisible) && hasSubPanelVisible) {
                const subRows = groupRmItemsIntoRows(getSubPanelControlElements());
                if (subRows.length > 0) {
                  setSpatialFocus(subRows[0][0].el, false, "down");
                  return;
                }
                if (typeof window.focusRightMenuSubPanelBestTarget === "function") {
                  window.focusRightMenuSubPanelBestTarget(false);
                  return;
                }
              }
              if (elevBtns.length > 0) {
                setSpatialFocus(elevBtns[0], false, "down");
                return;
              }
              if (hasSubPanelVisible && typeof window.focusRightMenuSubPanelBestTarget === "function") {
                window.focusRightMenuSubPanelBestTarget(false);
              }
              return;
            }
            if (dir === "up") return;
          }

          if (!inRightMenuSubPanel && isMainColVisible) {
            const eIdx = elevBtns.indexOf(currentSpatialEl);
            const syncRightMenuSplitPreview = (nextBtnEl) => {
              if (!nextBtnEl || !hasSubPanelVisible) return;
              const nextRmTab = nextBtnEl.getAttribute ? nextBtnEl.getAttribute("data-rm-tab") : null;
              if (nextRmTab && nextRmTab !== state.rightMenuTab && typeof toggleRightMenuSubPanelClient === "function") {
                toggleRightMenuSubPanelClient(nextRmTab, "preview");
              }
            };
            if (dir === "down") {
              if (eIdx >= 0 && eIdx + 1 < elevBtns.length) {
                setSpatialFocus(elevBtns[eIdx + 1], false, "down");
                syncRightMenuSplitPreview(elevBtns[eIdx + 1]);
              } else if (eIdx === -1 && elevBtns.length > 0) {
                setSpatialFocus(elevBtns[0], false, "down");
                syncRightMenuSplitPreview(elevBtns[0]);
              }
              return;
            }
            if (dir === "up") {
              if (eIdx > 0) {
                setSpatialFocus(elevBtns[eIdx - 1], false, "up");
                syncRightMenuSplitPreview(elevBtns[eIdx - 1]);
              } else if (rightHeaderCloseBtn && isRmItemVisible(rightHeaderCloseBtn)) {
                window._rmHeaderReturnCol = "main";
                setSpatialFocus(rightHeaderCloseBtn, false, "up");
              }
              return;
            }
            // Gespiegelt zur linken Sidebar:
            // - Links (←) öffnet das ausgewählte Untermenü (#rightMenuSubPanel) bzw. springt hinein
            // - Rechts (→) klemmt sauber am Rand (Verlassen einheitlich per Back / Rausklicken / Schließen / Auswahl)
            if (dir === "left") {
              const rmTab = currentSpatialEl && currentSpatialEl.getAttribute ? currentSpatialEl.getAttribute("data-rm-tab") : null;
              if (rmTab && typeof toggleRightMenuSubPanelClient === "function") {
                toggleRightMenuSubPanelClient(rmTab, true);
                return;
              }
              if (hasSubPanelVisible) {
                if (typeof window.focusRightMenuSubPanelBestTarget === "function" && window.focusRightMenuSubPanelBestTarget(false)) {
                  return;
                }
              }
              return;
            }
            if (dir === "right") {
              return;
            }
          } else if (inRightMenuSubPanel && hasSubPanelVisible) {
            const isInEntriesMount = Boolean(entriesMountEl && entriesMountEl.contains(currentSpatialEl));
            const rememberRmFocus = (el) => {
              if (typeof window.rememberRightMenuSubFocusClient === "function") {
                window.rememberRightMenuSubFocusClient(el);
              }
            };

            // O(1)-Navigation direkt auf der Eintragsliste (.rm-entry-card / #rmLoadMoreBtn) – kein teurer Geometrie-Scan!
            if (isInEntriesMount) {
              const hostCard = currentSpatialEl.classList.contains("rm-entry-card")
                ? currentSpatialEl
                : (currentSpatialEl.closest ? currentSpatialEl.closest(".rm-entry-card") : null);
              const isInsideCardBtn = Boolean(hostCard && currentSpatialEl !== hostCard);
              const isLoadMoreBtn = currentSpatialEl.id === "rmLoadMoreBtn";

              if (dir === "down") {
                if (isLoadMoreBtn) {
                  if (typeof window.loadMoreRightMenuEntriesClient === "function") {
                    window.loadMoreRightMenuEntriesClient(true);
                  }
                  return;
                }
                if (hostCard) {
                  let nextSib = hostCard.nextElementSibling;
                  while (nextSib && !nextSib.classList.contains("rm-entry-card") && nextSib.id !== "rmLoadMoreBtn") {
                    nextSib = nextSib.nextElementSibling;
                  }
                  if (nextSib && nextSib.id === "rmLoadMoreBtn") {
                    if (typeof window.loadMoreRightMenuEntriesClient === "function" && window.loadMoreRightMenuEntriesClient(true)) {
                      return;
                    }
                    setSpatialFocus(nextSib, true, "down");
                    return;
                  }
                  if (nextSib) {
                    setSpatialFocus(nextSib, true, "down");
                    rememberRmFocus(nextSib);
                    return;
                  }
                }
                return;
              }
              if (dir === "up") {
                let prevSib = (hostCard || currentSpatialEl).previousElementSibling;
                while (prevSib && !prevSib.classList.contains("rm-entry-card")) {
                  prevSib = prevSib.previousElementSibling;
                }
                if (prevSib) {
                  setSpatialFocus(prevSib, true, "up");
                  rememberRmFocus(prevSib);
                  return;
                }
                const ctrlEls = getSubPanelControlElements();
                if (window._lastRmControlBeforeEntries && ctrlEls.includes(window._lastRmControlBeforeEntries)) {
                  const retCtrl = window._lastRmControlBeforeEntries;
                  window._lastRmControlBeforeEntries = null;
                  setSpatialFocus(retCtrl, false, "up");
                  rememberRmFocus(retCtrl);
                  return;
                }
                const ctrlRows = groupRmItemsIntoRows(ctrlEls);
                if (ctrlRows.length > 0) {
                  const bottomRow = ctrlRows[ctrlRows.length - 1];
                  const targetCtrl = bottomRow[0].el;
                  setSpatialFocus(targetCtrl, false, "up");
                  rememberRmFocus(targetCtrl);
                } else if (rightHeaderCloseBtn && isRmItemVisible(rightHeaderCloseBtn)) {
                  window._rmHeaderReturnCol = "sub";
                  setSpatialFocus(rightHeaderCloseBtn, false, "up");
                }
                return;
              }
              if (dir === "right") {
                if (hostCard) {
                  const inlineBtns = Array.from(hostCard.querySelectorAll(".btn")).filter(b => !b.disabled && b.offsetParent !== null);
                  if (!isInsideCardBtn && inlineBtns.length > 0) {
                    setSpatialFocus(inlineBtns[0], false, "right");
                    rememberRmFocus(inlineBtns[0]);
                    return;
                  }
                  if (isInsideCardBtn) {
                    const bIdx = inlineBtns.indexOf(currentSpatialEl);
                    if (bIdx !== -1 && bIdx + 1 < inlineBtns.length) {
                      setSpatialFocus(inlineBtns[bIdx + 1], false, "right");
                      rememberRmFocus(inlineBtns[bIdx + 1]);
                      return;
                    }
                  }
                }
                focusActiveElevatorTabBtn(false);
                return;
              }
              if (dir === "left") {
                if (isInsideCardBtn && hostCard) {
                  const inlineBtns = Array.from(hostCard.querySelectorAll(".btn")).filter(b => !b.disabled && b.offsetParent !== null);
                  const bIdx = inlineBtns.indexOf(currentSpatialEl);
                  if (bIdx > 0) {
                    setSpatialFocus(inlineBtns[bIdx - 1], false, "left");
                    rememberRmFocus(inlineBtns[bIdx - 1]);
                  } else {
                    setSpatialFocus(hostCard, false, "left");
                    rememberRmFocus(hostCard);
                  }
                }
                return;
              }
            } else {
              // Deterministische Zeilen-Navigation im Kopf-/Filterbereich des Subpanels
              const ctrlEls = getSubPanelControlElements();
              const ctrlRows = groupRmItemsIntoRows(ctrlEls);
              let rIdx = -1;
              let cIdx = -1;
              for (let r = 0; r < ctrlRows.length; r++) {
                const c = ctrlRows[r].findIndex(it => it.el === currentSpatialEl);
                if (c !== -1) { rIdx = r; cIdx = c; break; }
              }
              if (rIdx !== -1) {
                const curItem = ctrlRows[rIdx][cIdx];
                if (dir === "left" || dir === "right") {
                  window._rmPrefXSubCtrl = null;
                  const nextIdx = dir === "right" ? cIdx + 1 : cIdx - 1;
                  if (nextIdx >= 0 && nextIdx < ctrlRows[rIdx].length) {
                    const nextCtrl = ctrlRows[rIdx][nextIdx].el;
                    setSpatialFocus(nextCtrl, false, dir);
                    rememberRmFocus(nextCtrl);
                    return;
                  }
                  if (dir === "right") {
                    focusActiveElevatorTabBtn(false);
                  }
                  return;
                }
                if (dir === "down") {
                  const prefX = (typeof window._rmPrefXSubCtrl === "number") ? window._rmPrefXSubCtrl : curItem.cx;
                  window._rmPrefXSubCtrl = prefX;
                  if (rIdx + 1 < ctrlRows.length) {
                    const nextRowCtrl = pickRmClosestByX(ctrlRows[rIdx + 1], prefX);
                    if (nextRowCtrl) {
                      setSpatialFocus(nextRowCtrl, false, "down");
                      rememberRmFocus(nextRowCtrl);
                      return;
                    }
                  }
                  const firstEntry = entriesMountEl ? entriesMountEl.querySelector(".rm-entry-card, #rmLoadMoreBtn") : null;
                  if (firstEntry && isRmItemVisible(firstEntry)) {
                    window._lastRmControlBeforeEntries = currentSpatialEl;
                    setSpatialFocus(firstEntry, true, "down");
                    rememberRmFocus(firstEntry);
                  }
                  return;
                }
                if (dir === "up") {
                  const prefX = (typeof window._rmPrefXSubCtrl === "number") ? window._rmPrefXSubCtrl : curItem.cx;
                  window._rmPrefXSubCtrl = prefX;
                  if (rIdx > 0) {
                    const prevRowCtrl = pickRmClosestByX(ctrlRows[rIdx - 1], prefX);
                    if (prevRowCtrl) {
                      setSpatialFocus(prevRowCtrl, false, "up");
                      rememberRmFocus(prevRowCtrl);
                      return;
                    }
                  } else if (rightHeaderCloseBtn && isRmItemVisible(rightHeaderCloseBtn)) {
                    window._rmHeaderReturnCol = "sub";
                    setSpatialFocus(rightHeaderCloseBtn, false, "up");
                  }
                  return;
                }
              }
            }
          }

          // Sicherheits-Fallback innerhalb des rechten Menüs (z. B. nach responsivem Resize oder ausgeblendetem Main-Panel)
          if (hasSubPanelVisible && typeof window.focusRightMenuSubPanelBestTarget === "function") {
            if (window.focusRightMenuSubPanelBestTarget(false)) return;
          }
          const fallbackRm = (elevBtns[0]) || (rightHeaderCloseBtn && isRmItemVisible(rightHeaderCloseBtn) ? rightHeaderCloseBtn : null);
          if (fallbackRm) {
            setSpatialFocus(fallbackRm, false, dir);
          }
          return;
        }

        // Sidebar-Header wird bereits im zentralen 2D-Sidebar-Engine-Block behandelt.

        // Deterministische 2D-Navigation innerhalb der Filter-/Sortierleiste (.floating-filter-bar):
        // Links/Rechts läuft lückenlos Element für Element über Modus, Anbieter, Sortierung, Reset, Zufall, Welten & aktive Pills;
        // Hoch wechselt erst ggf. eine Zeile höher innerhalb der Leiste und fährt erst ganz oben den Hero-Slider wieder aus;
        // Runter wechselt erst ggf. in die nächste Zeile der Leiste (Pills / Welten-Tray) und danach auf das erste Cover.
        const curFF = currentSpatialEl.closest ? currentSpatialEl.closest(".floating-filter-bar") : null;
        if (curFF) {
          const ffFocusables = Array.from(curFF.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
            if (!el || el.disabled) return false;
            if (list.includes(el)) return true;
            const r = getCachedSpatialRect(el);
            return r.width > 4 && r.height > 4 && el.offsetParent !== null;
          });
          if (ffFocusables.length > 0) {
            const curBoxFF = getSpatialLayoutBox(currentSpatialEl);
            const curCxFF = curBoxFF.left + curBoxFF.width / 2;
            const curCyFF = curBoxFF.top + curBoxFF.height / 2;
            if (dir === "left" || dir === "right") {
              const sameRowFF = ffFocusables.filter(cand => {
                const r = getSpatialLayoutBox(cand);
                const vOv = Math.min(curBoxFF.bottom, r.bottom) - Math.max(curBoxFF.top, r.top);
                return vOv > 4 || Math.abs((r.top + r.height / 2) - curCyFF) < Math.max(curBoxFF.height, r.height) * 0.65;
              }).sort((a, b) => getSpatialLayoutBox(a).left - getSpatialLayoutBox(b).left);
              const fIdx = sameRowFF.indexOf(currentSpatialEl);
              if (fIdx !== -1) {
                const nextFIdx = dir === "right" ? fIdx + 1 : fIdx - 1;
                if (nextFIdx >= 0 && nextFIdx < sameRowFF.length) {
                  edgePushLastStepAt = Date.now();
                  edgePushArrivedEl = null;
                  setSpatialFocus(sameRowFF[nextFIdx], !suppressScroll, dir);
                  return;
                }
              }
            } else if (dir === "up") {
              const higherFF = ffFocusables.filter(cand => cand !== currentSpatialEl && getSpatialLayoutBox(cand).bottom <= curBoxFF.top + 6);
              if (higherFF.length > 0) {
                let bestUp = higherFF[0];
                let bestDist = Infinity;
                for (let i = 0; i < higherFF.length; i++) {
                  const r = getSpatialLayoutBox(higherFF[i]);
                  const d = Math.abs((r.left + r.width / 2) - curCxFF) + Math.abs(curBoxFF.top - r.bottom) * 2.2;
                  if (d < bestDist) { bestDist = d; bestUp = higherFF[i]; }
                }
                setSpatialFocus(bestUp, !suppressScroll, "up");
                return;
              }
              if (typeof expandHeroSliderAndFocusClient === "function" && expandHeroSliderAndFocusClient("hero")) {
                return;
              }
              const actHeroDot = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active");
              const heroTr = document.getElementById("heroBtnTrailer");
              const restoreBtn = document.getElementById("heroRestoreBtn");
              if (actHeroDot && list.includes(actHeroDot)) {
                setSpatialFocus(actHeroDot, !suppressScroll);
                return;
              }
              if (heroTr && list.includes(heroTr)) {
                setSpatialFocus(heroTr, !suppressScroll);
                return;
              }
              if (restoreBtn && list.includes(restoreBtn)) {
                setSpatialFocus(restoreBtn, !suppressScroll);
                return;
              }
              if (focusSearchOrHeaderUp()) return;
            } else if (dir === "down") {
              const lowerFF = ffFocusables.filter(cand => cand !== currentSpatialEl && getSpatialLayoutBox(cand).top >= curBoxFF.bottom - 6);
              if (lowerFF.length > 0) {
                let bestDown = lowerFF[0];
                let bestDist = Infinity;
                for (let i = 0; i < lowerFF.length; i++) {
                  const r = getSpatialLayoutBox(lowerFF[i]);
                  const d = Math.abs((r.left + r.width / 2) - curCxFF) + Math.abs(r.top - curBoxFF.bottom) * 2.2;
                  if (d < bestDist) { bestDist = d; bestDown = lowerFF[i]; }
                }
                setSpatialFocus(bestDown, !suppressScroll, "down");
                return;
              }
              const firstCardBelowFilter = document.querySelector("#resultsGridContainer .card, #appRoot .card");
              if (firstCardBelowFilter && list.includes(firstCardBelowFilter)) {
                setSpatialFocus(firstCardBelowFilter, !suppressScroll, "down");
                return;
              }
            }
          }
        }

        // Deterministische TV/Tastatur-Navigation innerhalb der Detailansicht (#modalRoot):
        // 1) Episoden-Zeilen (.ep-row): Links/Rechts sauber innerhalb der Folge, Hoch/Runter direkt von Folge zu Folge (mit Rollen-Erhalt: Stream -> Stream, Titel -> Titel, Merken -> Merken)
        // 2) Horizontale Reihen/Leisten (Action-Bar, Mehr-Menü, Kicker, Meta, Credits, Staffel-Tabs, Version-Pills): Links/Rechts lückenlos ohne vertikales Wegspringen
        // 3) Saubere Zonen-Übergänge: Kopfzeile (#topUnifiedBar) <-> Detail-Hero-Bühne (#detailHeroStageEl) <-> Unterer Inhaltsbereich (#detailContentBodyEl)
        const inOpenDetailModal = Boolean(currentSpatialEl.closest && currentSpatialEl.closest("#modalRoot .modal-backdrop"));
        if (inOpenDetailModal && !inHeader) {
          const modalRootBackdrop = currentSpatialEl.closest("#modalRoot .modal-backdrop");
          const getVisibleInModalContainer = (container) => {
            if (!container) return [];
            const isHeroStageContainer = container.id === "detailHeroStageEl";
            return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
              if (!el || el.disabled || el.hidden || el.style.display === "none" || el.style.visibility === "hidden") return false;
              const cl = el.classList;
              if (cl && (
                cl.contains("cinema-dock-btn") ||
                cl.contains("cinema-dock-scrubber") ||
                cl.contains("cinema-vol-step-btn") ||
                cl.contains("cinema-top-hud-close") ||
                cl.contains("cinema-pause-center-btn") ||
                cl.contains("cinema-overlay-btn")
              )) return false;
              if (cl && cl.contains("detail-info-focus-box")) {
                if (el.getAttribute("data-focus-group-active") === "1") return false;
                if (!el.querySelector(".detail-credit-pill")) return false;
              }
              if (el.closest) {
                if (el.closest(".detail-credits-drawer-panel[hidden], #detailStickyMiniHeader, .detail-sticky-mini-header, .detail-cinema-player-dock, .hero-cinema-player-dock, .cinema-top-hud, .cinema-pause-bottom-curtain, .cinema-end-overlay")) return false;
                const hostFocusBox = el.closest(".detail-info-focus-box");
                if (hostFocusBox && hostFocusBox !== el && hostFocusBox.getAttribute("data-focus-group-active") !== "1") {
                  return false;
                }
              }
              if (el.offsetParent === null) return false;
              const r = getCachedSpatialRect(el);
              if (r.width <= 4 || r.height <= 4) return false;
              if (isHeroStageContainer) {
                const cs = window.getComputedStyle(el);
                if (cs.display === "none" || cs.visibility === "hidden" || (parseFloat(cs.opacity || "1") <= 0.01 && (!cs.animationName || cs.animationName === "none"))) {
                  return false;
                }
              }
              return true;
            });
          };

          // A0) Innerhalb der aktiven Faktenraster- & Anbieter-Fokus-Box (.detail-info-focus-box[data-focus-group-active="1"]):
          // Links/Rechts läuft lückenlos in Leserichtung durch alle sichtbaren Raster- & Anbieter-Einträge;
          // Hoch/Runter navigiert 2D zwischen Raster-Zeilen sowie in die „Öffnen in“-Leiste und verlässt am Rand automatisch die Box.
          const activeFocusBox = currentSpatialEl.closest ? currentSpatialEl.closest('.detail-info-focus-box[data-focus-group-active="1"]') : null;
          if (activeFocusBox && currentSpatialEl !== activeFocusBox) {
            const boxPills = Array.from(activeFocusBox.querySelectorAll(".detail-credit-pill")).filter(pEl => isSpatialElTrulyVisibleClient(pEl));
            if (dir === "left" || dir === "right") {
              const pIdx = boxPills.indexOf(currentSpatialEl);
              if (pIdx !== -1) {
                const nextPIdx = dir === "right" ? pIdx + 1 : pIdx - 1;
                if (nextPIdx >= 0 && nextPIdx < boxPills.length) {
                  setSpatialFocus(boxPills[nextPIdx], !suppressScroll, dir);
                }
                return;
              }
            } else if (dir === "up" || dir === "down") {
              const curPillBox = getSpatialLayoutBox(currentSpatialEl);
              const curPillCy = curPillBox.top + curPillBox.height / 2;
              const curPillCx = curPillBox.left + curPillBox.width / 2;
              const rowCandidates = boxPills.filter(cand => {
                if (cand === currentSpatialEl) return false;
                const r = getSpatialLayoutBox(cand);
                const cCy = r.top + r.height / 2;
                return dir === "up"
                  ? (cCy < curPillCy - 10 && r.bottom <= curPillBox.top + 10)
                  : (cCy > curPillCy + 10 && r.top >= curPillBox.bottom - 10);
              });
              if (rowCandidates.length > 0) {
                let bestPill = rowCandidates[0];
                let bestScore = Infinity;
                for (let i = 0; i < rowCandidates.length; i++) {
                  const r = getSpatialLayoutBox(rowCandidates[i]);
                  const vDist = dir === "up" ? Math.max(0, curPillBox.top - r.bottom) : Math.max(0, r.top - curPillBox.bottom);
                  const nearestX = Math.max(r.left, Math.min(curPillCx, r.right));
                  const s = vDist + Math.abs(nearestX - curPillCx) * 1.35;
                  if (s < bestScore) { bestScore = s; bestPill = rowCandidates[i]; }
                }
                setSpatialFocus(bestPill, !suppressScroll, dir);
                return;
              }
              // Am oberen/unteren Rand der Fokus-Box: Fokus-Gruppe sauber verlassen und direkt in die nächste Sektion / Bühne weitergehen
              activeFocusBox.removeAttribute("data-focus-group-active");
              activeFocusBox.classList.remove("is-focus-group-active");
              if (typeof window.syncDetailFocusBoxHintClient === "function") {
                window.syncDetailFocusBoxHintClient(null);
              }
            }
          }

          // A) Episoden-Zeilen (.ep-row)
          const curEpRow = currentSpatialEl.closest(".ep-row");
          if (curEpRow) {
            if (dir === "left" || dir === "right") {
              const epRowControls = getVisibleInModalContainer(curEpRow);
              const eIdx = epRowControls.indexOf(currentSpatialEl);
              if (eIdx !== -1) {
                const nextEIdx = dir === "right" ? eIdx + 1 : eIdx - 1;
                if (nextEIdx >= 0 && nextEIdx < epRowControls.length) {
                  setSpatialFocus(epRowControls[nextEIdx], !suppressScroll, dir);
                }
                return;
              }
            } else if (dir === "up" || dir === "down") {
              if (curEpRow.classList.contains("is-drawer-open")) {
                const rowAllControls = getVisibleInModalContainer(curEpRow).filter(el => isSpatialElTrulyVisibleClient(el));
                if (rowAllControls.length > 1) {
                  const curCtrlBox = getSpatialLayoutBox(currentSpatialEl);
                  const curCtrlCy = curCtrlBox.top + curCtrlBox.height / 2;
                  const curCtrlCx = curCtrlBox.left + curCtrlBox.width / 2;
                  const innerDirCands = rowAllControls.filter(cand => {
                    if (cand === currentSpatialEl) return false;
                    const r = getSpatialLayoutBox(cand);
                    const cCy = r.top + r.height / 2;
                    return dir === "up"
                      ? (cCy < curCtrlCy - 10 && r.bottom <= curCtrlBox.top + 10)
                      : (cCy > curCtrlCy + 10 && r.top >= curCtrlBox.bottom - 10);
                  });
                  if (innerDirCands.length > 0) {
                    let bestInner = innerDirCands[0];
                    let bestInnerScore = Infinity;
                    for (let i = 0; i < innerDirCands.length; i++) {
                      const r = getSpatialLayoutBox(innerDirCands[i]);
                      const vDist = dir === "up" ? Math.max(0, curCtrlBox.top - r.bottom) : Math.max(0, r.top - curCtrlBox.bottom);
                      const nearestX = Math.max(r.left, Math.min(curCtrlCx, r.right));
                      const sc = vDist + Math.abs(nearestX - curCtrlCx) * 1.25;
                      if (sc < bestInnerScore) { bestInnerScore = sc; bestInner = innerDirCands[i]; }
                    }
                    setSpatialFocus(bestInner, !suppressScroll, dir);
                    return;
                  }
                }
              }
              const epListWrap = curEpRow.closest("#seasonEpisodesListWrap") || curEpRow.parentElement;
              const visibleEpRows = epListWrap
                ? Array.from(epListWrap.querySelectorAll(".ep-row")).filter(rEl => rEl && rEl.style.display !== "none" && rEl.offsetParent !== null)
                : [];
              const rowIdx = visibleEpRows.indexOf(curEpRow);
              const targetRowIdx = dir === "down" ? rowIdx + 1 : rowIdx - 1;
              if (rowIdx !== -1 && targetRowIdx >= 0 && targetRowIdx < visibleEpRows.length) {
                const targetRow = visibleEpRows[targetRowIdx];
                const pickMatchingEpControl = (rowEl, fromEl) => {
                  const cl = fromEl && fromEl.classList;
                  let preferred = null;
                  if (cl && cl.contains("btn-stream-clean")) {
                    preferred = rowEl.querySelector(".btn-stream-clean");
                  } else if (cl && cl.contains("stream-more-btn")) {
                    preferred = rowEl.querySelector(".stream-more-btn") || rowEl.querySelector(".btn-stream-clean");
                  } else if (cl && cl.contains("ep-title")) {
                    preferred = rowEl.querySelector(".ep-title");
                  } else if (cl && cl.contains("btn-tool-quiet")) {
                    preferred = rowEl.querySelector(".btn-tool-quiet") || rowEl.querySelector(".btn-stream-clean");
                  } else if (cl && cl.contains("ep-ghost-btn")) {
                    if (fromEl.hasAttribute && fromEl.hasAttribute("data-ep-save-key")) {
                      preferred = rowEl.querySelector(".ep-ghost-btn[data-ep-save-key]");
                    } else if (cl.contains("admin-remap-btn")) {
                      preferred = rowEl.querySelector(".ep-ghost-btn.admin-remap-btn");
                    }
                    if (!preferred) {
                      const ghosts = getVisibleInModalContainer(rowEl).filter(x => x.classList && x.classList.contains("ep-ghost-btn"));
                      preferred = ghosts[ghosts.length - 1] || rowEl.querySelector(".stream-more-btn") || null;
                    }
                  } else if (cl && cl.contains("delivery-pill-btn")) {
                    preferred = rowEl.querySelector(".delivery-pill-btn.active") || rowEl.querySelector(".delivery-pill-btn") || rowEl.querySelector(".btn-stream-clean");
                  }
                  const rowControls = getVisibleInModalContainer(rowEl);
                  if (preferred && rowControls.includes(preferred)) return preferred;
                  return rowControls[0] || null;
                };
                const targetCtrl = pickMatchingEpControl(targetRow, currentSpatialEl);
                if (targetCtrl) {
                  setSpatialFocus(targetCtrl, !suppressScroll, dir);
                  return;
                }
              }
            }
          }

          // B) Horizontale Reihen / Leisten im Detail-Modal (Links/Rechts innerhalb der Zeile, inkl. Beschreibungs- & Übersetzen-Band)
          if (dir === "left" || dir === "right") {
            const curOverviewBox = (currentSpatialEl.id === "modalHeaderOverviewEl" || currentSpatialEl.id === "modalHeaderTranslateBtn")
              ? document.getElementById("modalHeaderOverviewEl")
              : (currentSpatialEl.closest ? currentSpatialEl.closest("#modalHeaderOverviewEl") : null);
            if (curOverviewBox) {
              if (typeof syncExpandableDescriptionsOverflowClient === "function") {
                syncExpandableDescriptionsOverflowClient(curOverviewBox);
              }
              const descRowEls = [];
              if ((curOverviewBox.classList.contains("is-long-desc") || curOverviewBox.classList.contains("is-expanded")) && isSpatialElTrulyVisibleClient(curOverviewBox)) {
                descRowEls.push(curOverviewBox);
              }
              const transBtn = document.getElementById("modalHeaderTranslateBtn");
              if (transBtn && isSpatialElTrulyVisibleClient(transBtn)) {
                descRowEls.push(transBtn);
              }
              const dIdx = descRowEls.indexOf(currentSpatialEl);
              if (dIdx !== -1) {
                const nextDIdx = dir === "right" ? dIdx + 1 : dIdx - 1;
                if (nextDIdx >= 0 && nextDIdx < descRowEls.length) {
                  setSpatialFocus(descRowEls[nextDIdx], !suppressScroll, dir);
                }
                return;
              }
            }
            const modalRowContainer = currentSpatialEl.closest(
              ".detail-action-primary-group, #modalMoreActionsBox, .detail-delivery-popover-head, .detail-delivery-popover-row, #detailDeliveryPopoverEl, #modalPosterPickerBox, #modalRemapMediaBox, .detail-kicker-row, #detailMetaCleanEl, .detail-credits-glass-strip, .detail-credits-strip, .season-toolbar-row, .season-options-row, .stream-drawer-actions-row, .season-version-filter-bar, .delivery-inline-pills"
            );
            if (modalRowContainer) {
              const rowEls = getVisibleInModalContainer(modalRowContainer).filter(el => isSpatialElTrulyVisibleClient(el));
              const rIdx = rowEls.indexOf(currentSpatialEl);
              if (rIdx !== -1) {
                const nextRIdx = dir === "right" ? rIdx + 1 : rIdx - 1;
                if (nextRIdx >= 0 && nextRIdx < rowEls.length) {
                  setSpatialFocus(rowEls[nextRIdx], !suppressScroll, dir);
                }
                return;
              }
            }
          }

          // C) Einheitliche Zonen-Übergänge & Intelligente Zeilen-Leiter: Kopfzeile <-> Detail-Vorhang (Zone 0) <-> Detail-Content-Body (Zone 1)
          const detailHeroStage = document.getElementById("detailHeroStageEl");
          const detailContentBody = document.getElementById("detailContentBodyEl");
          const inDetailStage = Boolean(detailHeroStage && detailHeroStage.contains(currentSpatialEl));
          const inDetailBody = Boolean(detailContentBody && detailContentBody.contains(currentSpatialEl));

          if (inDetailStage && (dir === "up" || dir === "down")) {
            const resolveDetailTopHeaderTarget = (preferSearchFirst) => {
              const headerJumpCandidates = preferSearchFirst
                ? [
                    document.getElementById("searchInput"),
                    document.getElementById("mobileSearchExpandBtn"),
                    document.getElementById("topBarBackBtn"),
                    document.getElementById("headerBrandLogo"),
                    document.getElementById("sidebarToggleBtn")
                  ]
                : [
                    document.getElementById("topBarBackBtn"),
                    document.getElementById("searchInput"),
                    document.getElementById("mobileSearchExpandBtn"),
                    document.getElementById("headerBrandLogo"),
                    document.getElementById("sidebarToggleBtn")
                  ];
              let topHeaderTarget = headerJumpCandidates.find(hEl => isSpatialElTrulyVisibleClient(hEl)) || null;
              if (!topHeaderTarget) {
                const topBarEl = document.getElementById("topUnifiedBar");
                if (topBarEl) {
                  topHeaderTarget = Array.from(topBarEl.querySelectorAll(FOCUSABLE_SELECTOR)).find(hEl => isSpatialElTrulyVisibleClient(hEl)) || null;
                }
              }
              return topHeaderTarget;
            };
            const collapseStageToDetailBodyTop = () => {
              if (!detailContentBody) return false;
              if (typeof setDetailCurtainZoneClient === "function") {
                setDetailCurtainZoneClient(true);
              }
              if (modalRootBackdrop && modalRootBackdrop.scrollTop !== 0) {
                modalRootBackdrop.scrollTop = 0;
              }
              invalidateSpatialTickRectCache();
              const bodyEls = getVisibleInModalContainer(detailContentBody).filter(el => isSpatialElTrulyVisibleClient(el));
              if (bodyEls.length > 0) {
                // Benutzerfreundlicher Direkt-Einstieg: Zuerst aktiver Staffel-Tab oder primärer Stream-Button im sichtbaren oberen Bereich, sonst das erste sichtbare Body-Element (Meta-Box / Cast)
                const bodySet = new Set(bodyEls);
                const smartEntry = [
                  detailContentBody.querySelector("#detailStreamsSection .season-tab-btn.active"),
                  detailContentBody.querySelector("#detailStreamsSection .season-tab-btn"),
                  detailContentBody.querySelector("#detailStreamsSection .btn-stream-clean"),
                  detailContentBody.querySelector("#detailStreamsSection .ep-title")
                ].find(el => el && bodySet.has(el)) || bodyEls[0];
                setSpatialFocus(smartEntry, false, "down");
                requestAnimationFrame(() => {
                  if (modalRootBackdrop && modalRootBackdrop.scrollTop !== 0 && currentSpatialEl === smartEntry) {
                    modalRootBackdrop.scrollTop = 0;
                  }
                });
                return true;
              }
              return false;
            };

            const descBoxEl = document.getElementById("modalHeaderOverviewEl");
            if (descBoxEl && typeof syncExpandableDescriptionsOverflowClient === "function") {
              syncExpandableDescriptionsOverflowClient(descBoxEl);
            }
            const descTranslateBtnEl = document.getElementById("modalHeaderTranslateBtn");
            const kickerEls = Array.from(detailHeroStage.querySelectorAll("#detailKickerEl .detail-kicker-link, #detailKickerEl .return-last-detail-chip"))
              .filter(el => isSpatialElTrulyVisibleClient(el));
            const metaEls = Array.from(detailHeroStage.querySelectorAll("#detailMetaCleanEl .hero-meta-year, #detailMetaCleanEl .detail-meta-link, #detailMetaCleanEl .hero-meta-genre"))
              .filter(el => isSpatialElTrulyVisibleClient(el));
            const descEls = [];
            if (descBoxEl && (descBoxEl.classList.contains("is-long-desc") || descBoxEl.classList.contains("is-expanded")) && isSpatialElTrulyVisibleClient(descBoxEl)) {
              descEls.push(descBoxEl);
            }
            if (descTranslateBtnEl && isSpatialElTrulyVisibleClient(descTranslateBtnEl)) {
              descEls.push(descTranslateBtnEl);
            }
            const actionEls = Array.from(detailHeroStage.querySelectorAll("#detailActionPrimaryGroupEl " + FOCUSABLE_SELECTOR))
              .filter(el => isSpatialElTrulyVisibleClient(el));

            const stageBands = [];
            if (kickerEls.length > 0) stageBands.push({ key: "kicker", els: kickerEls });
            if (metaEls.length > 0) stageBands.push({ key: "meta", els: metaEls });
            if (descEls.length > 0) stageBands.push({ key: "desc", els: descEls });
            if (actionEls.length > 0) stageBands.push({ key: "action", els: actionEls });

            const rowMem = syncDetailStageRowMemoryKeyClient();
            const curStageBox = getSpatialLayoutBox(currentSpatialEl);
            const curStageCx = curStageBox.left + curStageBox.width / 2;

            const pickBestInBand = (band) => {
              if (!band || !band.els.length) return null;
              if (band.els.length === 1) return band.els[0];
              const memEl = band.key === "kicker" ? rowMem.kickerEl
                : band.key === "meta" ? rowMem.metaEl
                : band.key === "desc" ? rowMem.descEl
                : band.key === "action" ? rowMem.actionEl
                : null;
              if (memEl && band.els.includes(memEl) && isSpatialElTrulyVisibleClient(memEl)) {
                return memEl;
              }
              if (band.key === "action") {
                const prefAction = [
                  detailHeroStage.querySelector("#detailPrimaryPlayBtn"),
                  detailHeroStage.querySelector("#detailTrailerBtn"),
                  detailHeroStage.querySelector("#modalWishlistBtn")
                ].find(el => el && band.els.includes(el));
                if (prefAction) return prefAction;
              }
              let bestEl = band.els[0];
              let bestDx = Infinity;
              for (let i = 0; i < band.els.length; i++) {
                const rb = getSpatialLayoutBox(band.els[i]);
                const nearestX = Math.max(rb.left, Math.min(curStageCx, rb.right));
                const dx = Math.abs(nearestX - curStageCx);
                if (dx < bestDx) { bestDx = dx; bestEl = band.els[i]; }
              }
              return bestEl;
            };

            const subPanelEl = currentSpatialEl.closest ? currentSpatialEl.closest("#detailDeliveryPopoverMount, #modalMoreActionsBox, #modalPosterPickerBox, #modalRemapMediaBox") : null;
            const openSubPanelControls = Array.from(
              detailHeroStage.querySelectorAll("#detailDeliveryPopoverMount, #modalMoreActionsBox, #modalPosterPickerBox, #modalRemapMediaBox")
            ).flatMap(p => getVisibleInModalContainer(p).filter(el => isSpatialElTrulyVisibleClient(el)));

            let curBandIdx = -1;
            for (let b = 0; b < stageBands.length; b++) {
              if (stageBands[b].els.includes(currentSpatialEl)) {
                curBandIdx = b;
                break;
              }
            }
            if (curBandIdx === -1) {
              if (currentSpatialEl.closest && currentSpatialEl.closest("#detailActionPrimaryGroupEl")) {
                curBandIdx = stageBands.findIndex(b => b.key === "action");
              } else if (currentSpatialEl.id === "modalHeaderOverviewEl" || currentSpatialEl.id === "modalHeaderTranslateBtn" || (currentSpatialEl.closest && currentSpatialEl.closest("#modalHeaderOverviewEl"))) {
                curBandIdx = stageBands.findIndex(b => b.key === "desc");
              } else if (currentSpatialEl.closest && currentSpatialEl.closest("#detailMetaCleanEl")) {
                curBandIdx = stageBands.findIndex(b => b.key === "meta");
              } else if (currentSpatialEl.closest && currentSpatialEl.closest("#detailKickerEl")) {
                curBandIdx = stageBands.findIndex(b => b.key === "kicker");
              }
            }

            if (dir === "up") {
              if (subPanelEl) {
                const subUps = getVisibleInModalContainer(subPanelEl)
                  .filter(c => c !== currentSpatialEl && isSpatialElTrulyVisibleClient(c) && getSpatialLayoutBox(c).bottom <= curStageBox.top + 8);
                if (subUps.length > 0) {
                  let bestUp = subUps[subUps.length - 1];
                  let bestUpScore = Infinity;
                  for (let i = 0; i < subUps.length; i++) {
                    const rb = getSpatialLayoutBox(subUps[i]);
                    const sc = Math.max(0, curStageBox.top - rb.bottom) + Math.abs((rb.left + rb.width / 2) - curStageCx) * 1.2;
                    if (sc < bestUpScore) { bestUpScore = sc; bestUp = subUps[i]; }
                  }
                  setSpatialFocus(bestUp, true, "up");
                  return;
                }
                // Am oberen Rand eines offenen Bühnen-Untermenüs: sauber zurück auf den Auslöser in den Aktions-Buttons (kein Festhängen!)
                const triggerTarget = (
                  (subPanelEl.id === "modalMoreActionsBox" && detailHeroStage.querySelector("#modalMoreActionsBtn")) ||
                  (subPanelEl.id === "detailDeliveryPopoverMount" && detailHeroStage.querySelector("#detailDeliveryChipBtn")) ||
                  pickBestInBand(stageBands.find(b => b.key === "action")) ||
                  resolveDetailTopHeaderTarget(false)
                );
                if (triggerTarget && isSpatialElTrulyVisibleClient(triggerTarget)) {
                  setSpatialFocus(triggerTarget, false, "up");
                }
                return;
              }
              if (curBandIdx > 0) {
                const upTarget = pickBestInBand(stageBands[curBandIdx - 1]);
                if (upTarget) {
                  invalidateSpatialTickRectCache();
                  setSpatialFocus(upTarget, false, "up");
                  return;
                }
              }
              // Oberstes sichtbares Bühnen-Band erreicht (oder unbekanntes Element) -> IMMER zuverlässig hoch zur Kopfzeile (Zurück / Suche)!
              const topHeaderTarget = resolveDetailTopHeaderTarget(false);
              if (topHeaderTarget) {
                invalidateSpatialTickRectCache();
                setSpatialFocus(topHeaderTarget, false, "up");
                return;
              }
            } else if (dir === "down") {
              if (subPanelEl) {
                const subDowns = getVisibleInModalContainer(subPanelEl)
                  .filter(c => c !== currentSpatialEl && isSpatialElTrulyVisibleClient(c) && getSpatialLayoutBox(c).top >= curStageBox.bottom - 8);
                if (subDowns.length > 0) {
                  let bestDown = subDowns[0];
                  let bestDownScore = Infinity;
                  for (let i = 0; i < subDowns.length; i++) {
                    const rb = getSpatialLayoutBox(subDowns[i]);
                    const sc = Math.max(0, rb.top - curStageBox.bottom) + Math.abs((rb.left + rb.width / 2) - curStageCx) * 1.2;
                    if (sc < bestDownScore) { bestDownScore = sc; bestDown = subDowns[i]; }
                  }
                  setSpatialFocus(bestDown, true, "down");
                }
                // Kein versehentliches Wegklappen des Detail-Vorhangs aus einem geöffneten Bühnen-Untermenü heraus!
                return;
              }
              if (curBandIdx !== -1 && curBandIdx < stageBands.length - 1) {
                const downTarget = pickBestInBand(stageBands[curBandIdx + 1]);
                if (downTarget) {
                  setSpatialFocus(downTarget, false, "down");
                  return;
                }
              }
              if (openSubPanelControls.length > 0) {
                setSpatialFocus(openSubPanelControls[0], false, "down");
                return;
              }
              if (collapseStageToDetailBodyTop()) return;
            }
          }

          if (inDetailBody && (dir === "up" || dir === "down") && detailHeroStage) {
            const bodyEls = getVisibleInModalContainer(detailContentBody).filter(el => isSpatialElTrulyVisibleClient(el));
            const curBodyBox = getSpatialLayoutBox(currentSpatialEl);
            const curBodyCy = curBodyBox.top + curBodyBox.height / 2;
            const curBodyCx = curBodyBox.left + curBodyBox.width / 2;
            const curBodyTrack = currentSpatialEl.closest ? currentSpatialEl.closest(".detail-cast-track, .detail-similar-track") : null;
            const curEpRowHost = currentSpatialEl.closest ? currentSpatialEl.closest(".ep-row") : null;
            const bodyCandidates = bodyEls.filter(cand => {
              if (cand === currentSpatialEl) return false;
              const r = getSpatialLayoutBox(cand);
              const cCy = r.top + r.height / 2;
              const matchesDir = dir === "up"
                ? (cCy < curBodyCy - 14 && r.bottom <= curBodyBox.top + 12)
                : (cCy > curBodyCy + 14 && r.top >= curBodyBox.bottom - 12);
              if (!matchesDir) return false;
              const candTrack = cand.closest ? cand.closest(".detail-cast-track, .detail-similar-track") : null;
              if (candTrack && candTrack !== curBodyTrack) {
                const trRect = candTrack.getBoundingClientRect();
                const cRect = cand.getBoundingClientRect();
                const isHorizVisible = (cRect.right > trRect.left + 24) && (cRect.left < trRect.right - 24);
                if (!isHorizVisible) {
                  const firstCard = candTrack.querySelector(".detail-cast-card, .detail-sim-card");
                  if (cand !== firstCard) return false;
                }
              }
              return true;
            });
            if (bodyCandidates.length > 0) {
              let bestBodyEl = bodyCandidates[0];
              let bestBodyScore = Infinity;
              for (let i = 0; i < bodyCandidates.length; i++) {
                const cand = bodyCandidates[i];
                const r = getSpatialLayoutBox(cand);
                const candEpRow = cand.closest ? cand.closest(".ep-row") : null;
                // Wenn das Ziel in einer Stream-/Episodenzeile (.ep-row / .stream-flat-row) liegt, gilt die volle Zeilenbreite als Trefferfläche!
                // Dadurch wird der rechts sitzende „▶ Senden“-Button (.btn-stream-clean) bei Filmen NIEMALS wegen X-Distanz übersprungen.
                const rowBox = (candEpRow && candEpRow !== curEpRowHost) ? getSpatialLayoutBox(candEpRow) : r;
                const vDist = dir === "up" ? Math.max(0, curBodyBox.top - rowBox.bottom) : Math.max(0, rowBox.top - curBodyBox.bottom);
                const nearestX = Math.max(rowBox.left, Math.min(curBodyCx, rowBox.right));
                let s = vDist + Math.abs(nearestX - curBodyCx) * 1.1;
                if (candEpRow && candEpRow !== curEpRowHost) {
                  const isMovieFlatRow = candEpRow.classList && candEpRow.classList.contains("stream-flat-row");
                  if (isMovieFlatRow) {
                    if (cand.classList && cand.classList.contains("btn-stream-clean")) {
                      s -= 24;
                    } else if (cand.classList && cand.classList.contains("stream-more-btn")) {
                      s += 40;
                    }
                  } else {
                    const innerNearestX = Math.max(r.left, Math.min(curBodyCx, r.right));
                    s += Math.abs(innerNearestX - curBodyCx) * 0.25;
                  }
                }
                if (s < bestBodyScore) { bestBodyScore = s; bestBodyEl = cand; }
              }
              setSpatialFocus(bestBodyEl, !suppressScroll, dir);
              return;
            }
            if (dir === "up") {
              // Oberste Zeile im Detail-Body erreicht -> Vorhang wieder weich aufklappen (Zone 1 -> Zone 0) & zurück auf den sichtbaren Aktions-Button!
              if (typeof setDetailCurtainZoneClient === "function") {
                setDetailCurtainZoneClient(false);
                invalidateSpatialTickRectCache();
              } else if (typeof scrollDetailModalToHeroStageTopClient === "function") {
                scrollDetailModalToHeroStageTopClient();
              }
              const retMem = syncDetailStageRowMemoryKeyClient();
              const stageReturnTarget = [
                retMem.actionEl,
                detailHeroStage.querySelector("#detailPrimaryPlayBtn"),
                detailHeroStage.querySelector("#detailTrailerBtn"),
                detailHeroStage.querySelector("#modalWishlistBtn"),
                detailHeroStage.querySelector(".detail-btn-play-white"),
                detailHeroStage.querySelector(".detail-btn-glass"),
                document.getElementById("topBarBackBtn")
              ].find(el => el && isSpatialElTrulyVisibleClient(el)) || null;
              if (stageReturnTarget) {
                setSpatialFocus(stageReturnTarget, false, "up");
                return;
              }
            }
            // Am unteren Ende des Detail-Bodys Fokus sauber halten (kein ungewollter Ausbruch)
            if (!suppressScroll) {
              useSpatialScrollIntoView(currentSpatialEl, dir);
            }
            return;
          }
        }

        // Deterministische Links/Rechts-Navigation innerhalb horizontaler Cover-Slider (.detail-cast-track / .detail-similar-track),
        // damit Pfeil Rechts/Links lückenlos Karte für Karte durch den Slider wandert und das Sichtfeld automatisch mitscrollt!
        const curHorizTrack = currentSpatialEl.closest
          ? currentSpatialEl.closest(".detail-cast-track, .detail-similar-track")
          : null;
        if (curHorizTrack && (dir === "left" || dir === "right")) {
          const trackCards = Array.from(curHorizTrack.querySelectorAll(".detail-cast-card, .detail-sim-card")).filter(el => list.includes(el));
          const tIdx = trackCards.indexOf(currentSpatialEl);
          if (tIdx !== -1) {
            const nextTIdx = dir === "right" ? tIdx + 1 : tIdx - 1;
            if (nextTIdx >= 0 && nextTIdx < trackCards.length) {
              setSpatialFocus(trackCards[nextTIdx], !suppressScroll, dir);
            }
            return;
          }
        }

        const curRect = getSpatialLayoutBox(curHero ? curHero : currentSpatialEl);
        const cx = curRect.left + curRect.width / 2;
        const cy = curRect.top + curRect.height / 2;

        // Rechts-Rand-Ausbruch & Links-Rand-Ausbruch + Intelligente Zonen-Übergänge (Filterleiste ↔ Hero-Slider ↔ Cover-Grid)
        const hasOverlayBlockingElevator = Boolean(
          document.getElementById("modalRoot")?.firstElementChild ||
          document.getElementById("lightboxRoot")?.firstElementChild ||
          document.getElementById("customDialogRoot")?.firstElementChild ||
          state.sidebarOpen
        );
        const isCurrentCatalogCard = Boolean(currentSpatialEl.classList && currentSpatialEl.classList.contains("card"));
        const inFloatingFilterBar = Boolean(currentSpatialEl.closest && currentSpatialEl.closest(".floating-filter-bar"));

        // 2) Oberste Reihe im Cover-Grid + Hoch: gezielt auf das horizontal nächstgelegene Element in der Filter-/Sortierleiste (oder Hero-Slider wieder ausfahren)
        if (isCurrentCatalogCard && dir === "up" && !hasOverlayBlockingElevator && currentSpatialEl.closest && currentSpatialEl.closest("#resultsGridContainer")) {
          const curCardParent = currentSpatialEl.parentElement;
          const curCardOffsetTop = currentSpatialEl.offsetTop;
          const hasCardAbove = list.some(cand => {
            if (cand === currentSpatialEl || !(cand.classList && cand.classList.contains("card"))) return false;
            if (curCardParent && cand.parentElement === curCardParent) {
              return cand.offsetTop < curCardOffsetTop - 24;
            }
            if (!cand.closest || !cand.closest("#resultsGridContainer")) return false;
            const r = getSpatialLayoutBox(cand);
            return (r.top + r.height / 2) < cy - 24;
          });
          if (!hasCardAbove) {
            const ffBar = document.querySelector(".floating-filter-bar");
            if (ffBar) {
              const ffControls = Array.from(ffBar.querySelectorAll(".mode-filter-select, .new-filter-select, .sort-select, .ff-controls-grid > .btn, .f-pill, .return-last-detail-chip, .world-portal-card")).filter(el => {
                if (!el || el.disabled) return false;
                if (list.includes(el)) return true;
                const r = getCachedSpatialRect(el);
                return r.width > 4 && r.height > 4 && el.offsetParent !== null;
              });
              if (ffControls.length > 0) {
                let bestFF = ffControls[0];
                let bestDist = Infinity;
                for (let i = 0; i < ffControls.length; i++) {
                  const r = getSpatialLayoutBox(ffControls[i]);
                  const d = Math.abs((r.left + r.width / 2) - cx) + Math.max(0, cy - r.bottom) * 0.25;
                  if (d < bestDist) { bestDist = d; bestFF = ffControls[i]; }
                }
                setSpatialFocus(bestFF, !suppressScroll, "up");
                return;
              }
            }
            if (typeof expandHeroSliderAndFocusClient === "function" && expandHeroSliderAndFocusClient("hero")) {
              return;
            }
            if (focusSearchOrHeaderUp()) return;
          }
        }

        if (
          dir === "right" &&
          !hasOverlayBlockingElevator &&
          !inHeader &&
          !curHero &&
          !inTvElevator &&
          !curHorizTrack &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest("#appRoot")
        ) {
          const hasRightNeighborInSameRow = list.some(cand => {
            if (cand === currentSpatialEl) return false;
            if (cand.id === "smartPageIndicatorBtn" || cand.id === "catalogBackToTopFab") return false;
            if (cand.closest && (cand.closest("#tvQuickJumpElevator") || cand.closest("header"))) return false;
            if (isCurrentCatalogCard) {
              if (!(cand.classList && cand.classList.contains("card"))) return false;
              if (cand.parentElement === currentSpatialEl.parentElement && Math.abs(cand.offsetTop - currentSpatialEl.offsetTop) > 60) return false;
            }
            const r = getSpatialLayoutBox(cand);
            const cTx = r.left + r.width / 2;
            const cTy = r.top + r.height / 2;
            if (cTx <= cx + 6) return false;
            const vOverlap = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
            return vOverlap > 4 || Math.abs(cTy - cy) < Math.max(curRect.height, r.height) * 0.62;
          });
          if (!hasRightNeighborInSameRow) {
            const nowEdge = Date.now();
            if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdge - edgePushLastStepAt < 200)) {
              edgePushArrivedEl = currentSpatialEl;
              edgePushArrivedAt = nowEdge;
              return;
            }
            if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdge - edgePushArrivedAt < 180)) {
              return;
            }
            edgePushArrivedEl = null;
            const elevContainer = document.getElementById("tvQuickJumpElevator");
            if (elevContainer) {
              lastElevatorReturnEl = currentSpatialEl;
              if (typeof openRightMenuOverlayClient === "function") {
                openRightMenuOverlayClient(true);
              } else {
                elevContainer.classList.remove("is-dismissed");
                elevContainer.classList.add("is-visible");
              }
              const targetElevBtn = document.getElementById("tvElevBtnWishlist") || document.getElementById("tvElevBtnSearch") || elevContainer.querySelector(".tv-elevator-btn");
              if (targetElevBtn) {
                setSpatialFocus(targetElevBtn, false, "right");
                return;
              }
            }
          }
        }

        // Links-Rand-Ausbruch: Am linken Rand einer Zeile öffnet Weiterdrücken nach Links sofort das linke Menü (#filterSidebarDrawer)!
        if (
          dir === "left" &&
          !hasOverlayBlockingElevator &&
          !inHeader &&
          !curHero &&
          !inTvElevator &&
          !curHorizTrack &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest("#appRoot")
        ) {
          const hasLeftNeighborInSameRow = list.some(cand => {
            if (cand === currentSpatialEl) return false;
            if (cand.id === "smartPageIndicatorBtn" || cand.id === "catalogBackToTopFab") return false;
            if (cand.closest && (cand.closest("#tvQuickJumpElevator") || cand.closest("header"))) return false;
            if (isCurrentCatalogCard) {
              if (!(cand.classList && cand.classList.contains("card"))) return false;
              if (cand.parentElement === currentSpatialEl.parentElement && Math.abs(cand.offsetTop - currentSpatialEl.offsetTop) > 60) return false;
            }
            const r = getSpatialLayoutBox(cand);
            const cTx = r.left + r.width / 2;
            const cTy = r.top + r.height / 2;
            if (cTx >= cx - 6) return false;
            const vOverlap = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
            return vOverlap > 4 || Math.abs(cTy - cy) < Math.max(curRect.height, r.height) * 0.62;
          });
          if (!hasLeftNeighborInSameRow) {
            const nowEdge = Date.now();
            if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdge - edgePushLastStepAt < 200)) {
              edgePushArrivedEl = currentSpatialEl;
              edgePushArrivedAt = nowEdge;
              return;
            }
            if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdge - edgePushArrivedAt < 180)) {
              return;
            }
            edgePushArrivedEl = null;
            if (typeof toggleFilterSidebar === "function") {
              lastElevatorReturnEl = currentSpatialEl;
              toggleFilterSidebar();
              return;
            }
          }
        }

        let bestEl = null;
        let bestScore = Infinity;

        // Viewport-Band-Culling für #resultsGridContainer .card: verhindert hunderte offscreen getBoundingClientRect()-Aufrufe bei langen Katalogen
        const scoringGridEl = document.getElementById("resultsGridContainer");
        const scoringWinScrollY = window.scrollY || window.pageYOffset || 0;
        const scoringWinH = window.innerHeight || 720;
        const scoringHasGrid = Boolean(scoringGridEl && scoringGridEl.firstElementChild && scoringGridEl.offsetParent !== null);
        const scoringGridTopDoc = scoringHasGrid ? (getCachedSpatialRect(scoringGridEl).top + scoringWinScrollY) : 0;
        const scoringGridBaseOffTop = scoringHasGrid ? scoringGridEl.firstElementChild.offsetTop : 0;
        const scoringBandMin = scoringWinScrollY - scoringWinH * 1.4;
        const scoringBandMax = scoringWinScrollY + scoringWinH * 2.4;

        for (const cand of list) {
          if (cand === currentSpatialEl) continue;
          if (
            scoringHasGrid &&
            cand.parentElement === scoringGridEl &&
            cand.classList &&
            cand.classList.contains("card")
          ) {
            const cDocTop = scoringGridTopDoc + (cand.offsetTop - scoringGridBaseOffTop);
            if (cDocTop < scoringBandMin || cDocTop > scoringBandMax) {
              continue;
            }
          }
          // Schwebende Rand-Widgets (#tvQuickJumpElevator, #smartPageIndicatorBtn, #catalogBackToTopFab) bei normaler Raster-Suche überspringen
          if (
            cand.id === "smartPageIndicatorBtn" ||
            cand.id === "catalogBackToTopFab" ||
            (!inRightMenuSubPanel && cand.closest && cand.closest("#tvQuickJumpElevator")) ||
            (inRightMenuSubPanel && !(cand.closest && cand.closest("#rightMenuSubPanel"))) ||
            (inOpenDetailModal && !inHeader && typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient() && cand.closest && cand.closest("#topUnifiedBar"))
          ) {
            continue;
          }
          const candHero = cand.closest ? cand.closest(".hero") : null;
          if (curHero && candHero) {
            // Beim Verlassen des Hero-Banners nach Oben/Unten alle anderen internen Hero-Elemente überspringen
            continue;
          }
          if (!curHero && candHero) {
            // Von außerhalb in den Hero-Slider navigieren:
            // Direkt auf den aktiven Slide-Indikator (.hero-dot.active) springen (oder #heroBtnTrailer falls nur 1 Slide existiert),
            // damit man sofort mit Pfeil Links/Rechts durch die Highlights blättern oder mit Enter/Hoch den Trailer/Details öffnen kann!
            const hasActiveDot = Boolean(candHero.querySelector(".hero-dot.active"));
            if (hasActiveDot) {
              if (!cand.classList.contains("hero-dot") || !cand.classList.contains("active")) {
                continue;
              }
            } else {
              const preferredSingleHeroBtn = ["#heroBtnPlay", "#heroBtnTrailer", "#heroBtnDetails", "#heroBtnWishlist"]
                .map(sel => candHero.querySelector(sel))
                .find(b => b && isSpatialElTrulyVisibleClient(b));
              if (preferredSingleHeroBtn ? (cand !== preferredSingleHeroBtn) : (cand.id !== "heroBtnTrailer")) {
                continue;
              }
            }
          }

          // Wenn man von oben/unten in einen horizontalen Slider (.detail-cast-track / .detail-similar-track) wechselt,
          // dürfen nur Karten angewählt werden, die aktuell im sichtbaren horizontalen Ausschnitt des Tracks liegen!
          const candHorizTrack = cand.closest
            ? cand.closest(".detail-cast-track, .detail-similar-track")
            : null;
          if (candHorizTrack && candHorizTrack !== curHorizTrack) {
            const trRect = getCachedSpatialRect(candHorizTrack);
            const cRect = getCachedSpatialRect(cand);
            const isHorizVisible = (cRect.right > trRect.left + 24) && (cRect.left < trRect.right - 24);
            if (!isHorizVisible) {
              const firstCard = candHorizTrack.querySelector(".detail-cast-card, .detail-sim-card");
              if (cand !== firstCard) continue;
            }
          }

          const r = getSpatialLayoutBox((!curHero && candHero) ? candHero : cand);
          // Nächsten Punkt auf der Bounding-Box berechnen (verhindert das Überspringen breiter Elemente wie #searchInput oder .hero)
          const nearestX = Math.max(r.left, Math.min(cx, r.right));
          const nearestY = Math.max(r.top, Math.min(cy, r.bottom));
          const centerTx = r.left + r.width / 2;
          const centerTy = r.top + r.height / 2;

          const dxCenter = centerTx - cx;
          const dyCenter = centerTy - cy;
          const dxEdge = nearestX - cx;
          const dyEdge = nearestY - cy;

          if (dir === "right" && centerTx <= cx + 4) continue;
          if (dir === "left" && centerTx >= cx - 4) continue;
          if (dir === "down" && centerTy <= cy + 4) continue;
          if (dir === "up" && centerTy >= cy - 4) continue;

          // Prüfen, ob das Element auf derselben horizontalen Zeile liegt
          const verticalOverlap = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
          const isSameRow = verticalOverlap > 4 || Math.abs(dyCenter) < Math.max(curRect.height, r.height) * 0.65;

          let score;
          if (dir === "left" || dir === "right") {
            const hDist = Math.min(Math.abs(dxEdge), Math.abs(dxCenter));
            const vPenalty = isSameRow ? Math.abs(dyCenter) * 0.5 : (Math.abs(dyCenter) * 4.5 + 180);
            score = hDist + vPenalty;
          } else {
            const vDist = Math.min(Math.abs(dyEdge), Math.abs(dyCenter));
            const hPenalty = Math.abs(dxEdge) * 1.8;
            score = vDist + hPenalty;
          }

          if (score < bestScore) {
            bestScore = score;
            bestEl = cand;
          }
        }

        if (bestEl) {
          if (dir === "left" || dir === "right") {
            edgePushLastStepAt = Date.now();
            edgePushArrivedEl = null;
          }
          setSpatialFocus(bestEl, !suppressScroll, dir);
        } else {
          // Vertikales Rand-Wrap-Around am unteren Ende nur bei bewusstem Einzeltipp (nicht beim Gedrückthalten!)
          if (!suppressScroll && !isRepeatEvent && verticalTurboStreak <= 1 && dir === "down" && !hasOverlayBlockingElevator && typeof tvElevatorJumpClient === "function") {
            tvElevatorJumpClient("top", true);
            return;
          }
          // Kein weiteres Element in dieser Richtung vorhanden -> Fokus bleibt sauber im Sichtfeld auf dem aktuellen Element
          if (!suppressScroll) {
            useSpatialScrollIntoView(currentSpatialEl, dir);
          }
        }
      }

      // Long-Press Pfeiltasten-Navigation (~450ms) im Detail-Modal (vorheriger/nächster Film)
      // Hinweistext erscheint erst nach 220ms echtem Gedrückthalten, damit kurzes Antippen niemals nervt!
      const HOLD_NAV_DURATION_MS = 450;
      const HOLD_NAV_SHOW_DELAY_MS = 220;
      let modalHoldTimer = null;
      let modalHoldShowTimer = null;
      let modalHoldActiveKey = "";
      let modalHoldTriggered = false;

      // Enter / Fire TV OK auf Film-Cover: Kurz drücken = Direkt Details öffnen, Gedrückthalten (>= 380ms) = Merkliste umschalten!
      const CARD_ENTER_HOLD_MS = 380;
      let cardEnterHoldTimer = null;
      let cardEnterHoldTarget = null;
      let cardEnterHoldTriggered = false;

      function isConfirmSelectKeyClient(ev) {
        return Boolean(ev && (ev.key === "Enter" || ev.key === "Select" || ev.keyCode === 23));
      }

      function isMediaPlayPauseKeyClient(ev) {
        return Boolean(ev && (ev.key === "MediaPlayPause" || ev.key === "MediaPlay" || ev.code === "MediaPlayPause" || ev.keyCode === 179 || ev.keyCode === 85));
      }

      function isMediaRewindKeyClient(ev) {
        return Boolean(ev && (ev.key === "MediaRewind" || ev.key === "MediaTrackPrevious" || ev.keyCode === 227 || ev.keyCode === 89));
      }

      function isMediaFastForwardKeyClient(ev) {
        return Boolean(ev && (ev.key === "MediaFastForward" || ev.key === "MediaTrackNext" || ev.keyCode === 228 || ev.keyCode === 90));
      }

      function isRemoteMenuKeyClient(ev) {
        return Boolean(ev && (ev.key === "ContextMenu" || ev.keyCode === 82 || ev.keyCode === 93));
      }

      function cancelCardEnterHold() {
        if (cardEnterHoldTimer) {
          clearTimeout(cardEnterHoldTimer);
          cardEnterHoldTimer = null;
        }
        if (cardEnterHoldTarget && cardEnterHoldTarget.classList) {
          cardEnterHoldTarget.classList.remove("is-enter-holding");
        }
        cardEnterHoldTarget = null;
        cardEnterHoldTriggered = false;
      }

      function cancelModalArrowHold() {
        if (modalHoldTimer) {
          clearTimeout(modalHoldTimer);
          modalHoldTimer = null;
        }
        if (modalHoldShowTimer) {
          clearTimeout(modalHoldShowTimer);
          modalHoldShowTimer = null;
        }
        modalHoldActiveKey = "";
        modalHoldTriggered = false;
        const ind = document.getElementById("modalHoldNavIndicator");
        const bar = document.getElementById("modalHoldNavBar");
        if (ind) {
          ind.style.display = "none";
          ind.classList.remove("left", "right");
        }
        if (bar) {
          bar.style.transition = "none";
          bar.style.width = "0%";
        }
      }

      function startModalArrowHold(keyName, step, adjItem) {
        cancelModalArrowHold();
        if (!modalHoldNavEnabled || !adjItem) return;
        modalHoldActiveKey = keyName;
        modalHoldTriggered = false;
        modalHoldShowTimer = setTimeout(() => {
          modalHoldShowTimer = null;
          if (!modalHoldActiveKey || modalHoldTriggered) return;
          const ind = document.getElementById("modalHoldNavIndicator");
          const txt = document.getElementById("modalHoldNavText");
          const bar = document.getElementById("modalHoldNavBar");
          if (ind && txt && bar) {
            ind.classList.remove("left", "right");
            ind.classList.add(step < 0 ? "left" : "right");
            txt.textContent = step < 0
              ? ("◀ Halten: " + (adjItem.title || "Vorheriger Titel"))
              : ("Halten: " + (adjItem.title || "Nächster Titel") + " ▶");
            bar.style.transition = "none";
            bar.style.width = "0%";
            ind.style.display = "flex";
            void bar.offsetWidth;
            bar.style.transition = "width " + Math.max(120, HOLD_NAV_DURATION_MS - HOLD_NAV_SHOW_DELAY_MS) + "ms linear";
            bar.style.width = "100%";
          }
        }, HOLD_NAV_SHOW_DELAY_MS);

        modalHoldTimer = setTimeout(() => {
          modalHoldTimer = null;
          modalHoldTriggered = true;
          cancelModalArrowHold();
          navigateDetailModalAdjacent(step);
        }, HOLD_NAV_DURATION_MS);
      }

      let topBarUpHoldTimer = null;
      let topBarUpHoldShowTimer = null;
      let topBarUpHoldActive = false;
      let topBarUpHoldTriggered = false;
      const TOP_BAR_HOLD_DURATION_MS = 400;
      const TOP_BAR_HOLD_SHOW_DELAY_MS = 120;

      function cancelTopBarUpHold() {
        if (topBarUpHoldTimer) {
          clearTimeout(topBarUpHoldTimer);
          topBarUpHoldTimer = null;
        }
        if (topBarUpHoldShowTimer) {
          clearTimeout(topBarUpHoldShowTimer);
          topBarUpHoldShowTimer = null;
        }
        if (topBarUpHoldActive) {
          topBarUpHoldActive = false;
          const ind = document.getElementById("modalHoldNavIndicator");
          const bar = document.getElementById("modalHoldNavBar");
          if (ind && !modalHoldActiveKey) {
            ind.style.display = "none";
            ind.classList.remove("left", "right");
          }
          if (bar && !modalHoldActiveKey) {
            bar.style.transition = "none";
            bar.style.width = "0%";
          }
        }
        topBarUpHoldTriggered = false;
      }

      function startTopBarUpHold() {
        cancelTopBarUpHold();
        topBarUpHoldActive = true;
        topBarUpHoldTriggered = false;
        topBarUpHoldShowTimer = setTimeout(() => {
          topBarUpHoldShowTimer = null;
          if (!topBarUpHoldActive || topBarUpHoldTriggered) return;
          const ind = document.getElementById("modalHoldNavIndicator");
          const txt = document.getElementById("modalHoldNavText");
          const bar = document.getElementById("modalHoldNavBar");
          if (ind && txt && bar) {
            ind.classList.remove("left", "right");
            txt.textContent = "⬆️ Halten: Direkt nach oben zur Suche & Navigation…";
            bar.style.transition = "none";
            bar.style.width = "0%";
            ind.style.display = "flex";
            void bar.offsetWidth;
            bar.style.transition = "width " + Math.max(100, TOP_BAR_HOLD_DURATION_MS - TOP_BAR_HOLD_SHOW_DELAY_MS) + "ms linear";
            bar.style.width = "100%";
          }
        }, TOP_BAR_HOLD_SHOW_DELAY_MS);

        topBarUpHoldTimer = setTimeout(() => {
          topBarUpHoldTimer = null;
          topBarUpHoldTriggered = true;
          cancelTopBarUpHold();
          closeAutocomplete();
          if (verticalUpHoldOriginCardEl && document.body.contains(verticalUpHoldOriginCardEl)) {
            searchShortcutReturnCardEl = verticalUpHoldOriginCardEl;
          }
          window.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
          const targetTopEl = document.getElementById("searchInput") || document.getElementById("sidebarToggleBtn");
          if (targetTopEl) {
            setSpatialFocus(targetTopEl, false, "up");
          }
          if (typeof showHudToast === "function") {
            showHudToast("⬆️ Direkt oben in der Such- & Navigationsleiste");
          }
        }, TOP_BAR_HOLD_DURATION_MS);
      }

      // =========================================================================
      // TV- & KONSOLEN-TURBO-SPRUNG, SCHNELLSPRUNG-FAHRSTUHL & TRIGGER-SEITENWAHL
      // =========================================================================
      let verticalTurboDir = "";
      let verticalTurboStreak = 0;
      let verticalTurboLastStepAt = 0;
      let verticalTurboExpressDone = false;
      let verticalHoldTimer = null;
      let verticalHoldShowTimer = null;
      let verticalUpHoldOriginCardEl = null;
      let searchShortcutReturnCardEl = null;
      let verticalPhysicalKeyDownDir = "";
      let verticalPhysicalLastKeyDownAt = 0;
      const VERTICAL_HOLD_SHOW_DELAY_MS = 160;
      const VERTICAL_HOLD_DURATION_MS = 460;
      let controllerL2R2Mode = "page"; // "page" (Standard: 5-Zeilen / Seiten-Blättern) oder "zoom" (UI-Zoom)

      function clearSearchShortcutReturnCardClient() {
        searchShortcutReturnCardEl = null;
        verticalUpHoldOriginCardEl = null;
      }

      function resetVerticalTurboStreakClient() {
        if (verticalHoldTimer) {
          clearTimeout(verticalHoldTimer);
          verticalHoldTimer = null;
        }
        if (verticalHoldShowTimer) {
          clearTimeout(verticalHoldShowTimer);
          verticalHoldShowTimer = null;
        }
        verticalTurboDir = "";
        verticalTurboStreak = 0;
        verticalTurboLastStepAt = 0;
        verticalTurboExpressDone = false;
        verticalPhysicalKeyDownDir = "";
        verticalPhysicalLastKeyDownAt = 0;
        window._tpSearchHoldUpWaitKeyUp = false;
        cancelTopBarUpHold();
      }

      function moveSpatialFocusMultiRowClient(dir, steps = 3) {
        const count = Math.max(1, Number(steps) || 3);
        let prevEl = currentSpatialEl;
        for (let i = 0; i < count; i++) {
          const isLast = i === count - 1;
          moveSpatialFocus(dir, !isLast);
          if (currentSpatialEl === prevEl) break;
          prevEl = currentSpatialEl;
        }
        if (currentSpatialEl) {
          useSpatialScrollIntoView(currentSpatialEl, dir);
        }
      }

      function tvElevatorJumpClient(targetZone, isWrapAround = false) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        closeAutocomplete();
        const list = getVisibleFocusables();
        const isWishlist = state.currentView === "wishlist";

        if (targetZone === "top") {
          const isHeroCollapsedOrScrolled = Boolean(
            !state.heroHidden && (
              (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) ||
              (document.body && document.body.classList.contains("hero-scrolled-past")) ||
              (window.scrollY || window.pageYOffset || 0) > 40
            )
          );
          if (!isWrapAround && !isWishlist && isHeroCollapsedOrScrolled && typeof expandHeroSliderAndFocusClient === "function" && expandHeroSliderAndFocusClient("hero")) {
            if (typeof showHudToast === "function") {
              showHudToast("Hero-Slider eingeblendet");
            }
            return;
          }
          window.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
          const wlInp = isWishlist ? document.getElementById("wishlistSearchInp") : null;
          const topTarget = (wlInp && list.includes(wlInp))
            ? wlInp
            : (document.getElementById("searchInput") || document.getElementById("sidebarToggleBtn"));
          if (topTarget) {
            jumpSpatialFocus(topTarget, false, "up");
          }
          if (typeof showHudToast === "function") {
            showHudToast(isWrapAround ? "🔄 Oben: Such- & Navigationsleiste" : "⬆️ Oben: Such- & Navigationsleiste");
          }
          return;
        }

        if (targetZone === "filter") {
          const filterTarget = isWishlist
            ? (document.getElementById("wishlistSearchInp") || document.querySelector("#appRoot .sort-select, #appRoot .f-pill, #appRoot .btn"))
            : document.querySelector(".floating-filter-bar .mode-filter-select, .floating-filter-bar .sort-select, .floating-filter-bar .f-pill, #sectionPageCounterPill");
          if (filterTarget && list.includes(filterTarget)) {
            jumpSpatialFocus(filterTarget, true, "up");
            if (typeof showHudToast === "function") {
              showHudToast("🎛️ Fokus auf Filter- & Sortierleiste");
            }
          } else {
            tvElevatorJumpClient("top", false);
          }
          return;
        }

        if (targetZone === "middle") {
          const cards = Array.from(document.querySelectorAll("#resultsGridContainer .card, #appRoot .card")).filter(el => list.includes(el));
          if (cards.length > 0) {
            const midIdx = Math.floor(cards.length / 2);
            const midCard = cards[midIdx];
            lastElevatorReturnEl = midCard;
            jumpSpatialFocus(midCard, true, "down");
            if (typeof showHudToast === "function") {
              showHudToast("🎯 Mitte des Rasters (Titel " + (midIdx + 1) + " von " + cards.length + ")");
            }
          }
          return;
        }

        if (targetZone === "bottom") {
          const botPageBtn = document.getElementById("bottomPageCounterPill");
          const loadMoreBtn = document.getElementById("manualLoadMoreBtn");
          const topPagePill = document.getElementById("sectionPageCounterPill");
          const cards = Array.from(document.querySelectorAll("#resultsGridContainer .card, #appRoot .card")).filter(el => list.includes(el));
          const lastCard = cards.length > 0 ? cards[cards.length - 1] : null;

          // Wenn man bereits unten auf dem Seitenwahl-Button steht und nochmals "Seiten / Unten" klickt -> direkt Seitenwahl-Dialog öffnen!
          if (!isWrapAround && currentSpatialEl && (currentSpatialEl === botPageBtn || currentSpatialEl.id === "tvElevBtnBot") && Number(state.totalPages) > 1) {
            const docH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
            const atBottomAlready = (window.innerHeight + (window.scrollY || window.pageYOffset || 0)) >= docH - 180;
            if (atBottomAlready && typeof openPageJumpModalClient === "function") {
              openPageJumpModalClient();
              return;
            }
          }

          const targetBotEl = (botPageBtn && list.includes(botPageBtn))
            ? botPageBtn
            : (loadMoreBtn && list.includes(loadMoreBtn))
              ? loadMoreBtn
              : lastCard || topPagePill;

          if (targetBotEl) {
            if (lastCard) lastElevatorReturnEl = lastCard;
            jumpSpatialFocus(targetBotEl, true, "down");
            if (typeof showHudToast === "function") {
              showHudToast(isWrapAround ? "⏬ Unten: Seitenwahl & Katalog-Ende" : "📄 Unten: Seitenwahl & Katalog-Ende");
            }
          }
          return;
        }
      }

      function focusSearchWithoutScrollClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        if (typeof closeRightMenuOverlayClient === "function") {
          closeRightMenuOverlayClient(null, true);
        } else {
          const elevContainer = document.getElementById("tvQuickJumpElevator");
          if (elevContainer) {
            elevContainer.classList.remove("has-subpanel", "is-visible", "is-hover-expanded");
            elevContainer.classList.add("is-dismissed");
          }
        }
        const hdr = document.getElementById("topUnifiedBar");
        if (hdr && typeof expandMobileSearchBarClient === "function") {
          expandMobileSearchBarClient(true);
        }
        const inp = document.getElementById("searchInput");
        if (inp) {
          setSpatialFocus(inp, false);
          if (typeof window.markSearchBarFocusArrivalClient === "function") {
            window.markSearchBarFocusArrivalClient(true);
          }
          try { inp.focus({ preventScroll: true }); } catch (e) { try { inp.focus(); } catch (e2) {} }
          try {
            if (inp.value && typeof inp.setSelectionRange === "function") {
              inp.setSelectionRange(inp.value.length, inp.value.length);
            }
          } catch (e) {}
        }
        const bar = document.querySelector("#topUnifiedBar .search-bar");
        if (bar) {
          bar.classList.add("is-search-focused");
          bar.classList.remove("search-focus-pulse");
          void bar.offsetWidth;
          bar.classList.add("search-focus-pulse");
        }
        if (typeof showHudToast === "function") showHudToast("🔍 Suche aktiv – einfach lostippen");
      }

      function openPageJumpFromElevatorClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        if (typeof closeRightMenuOverlayClient === "function") {
          closeRightMenuOverlayClient(null, true);
        } else {
          const elevContainer = document.getElementById("tvQuickJumpElevator");
          if (elevContainer) elevContainer.classList.remove("has-subpanel", "is-visible", "is-hover-expanded");
        }
        const totPages = Math.max(1, Number(state.totalPages) || 1);
        if (totPages > 1 && typeof openPageJumpModalClient === "function") {
          openPageJumpModalClient();
        } else if (typeof tvElevatorJumpClient === "function") {
          tvElevatorJumpClient("bottom");
        }
      }

      function scrollToTopFromElevatorClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        if (typeof closeRightMenuOverlayClient === "function") {
          closeRightMenuOverlayClient(null, true);
        } else {
          const elevContainer = document.getElementById("tvQuickJumpElevator");
          if (elevContainer) elevContainer.classList.remove("has-subpanel", "is-visible", "is-hover-expanded");
        }
        window.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
        const firstTopCard = document.querySelector("#resultsGridContainer .card, #appRoot .card");
        if (firstTopCard) {
          setSpatialFocus(firstTopCard, false, "up");
        }
        if (typeof showHudToast === "function") showHudToast("⬆️ Nach oben");
      }

      function handleVerticalDirectionStepWithTurboClient(dir, isRepeatEvent = false) {
        const inTvElevator = Boolean(currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"));
        const inAutocomplete = Boolean(currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#searchAutocompleteBox"));
        const inGenreOverlay = Boolean(currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#searchGenreDropdownOverlay"));
        const inExpandedDesc = Boolean(currentSpatialEl && currentSpatialEl.classList && currentSpatialEl.classList.contains("expandable-desc-box") && currentSpatialEl.classList.contains("is-expanded"));
        if (inTvElevator || inAutocomplete || inGenreOverlay || inExpandedDesc || state.sidebarOpen) {
          moveSpatialFocus(dir, false, Boolean(isRepeatEvent));
          return;
        }

        // Auto-Repeat beim Gedrückthalten löst KEINE weiteren Zeilensprünge aus (verhindert jedes Herumspringen!):
        // Nur der ruhige Halte-Timer springt gezielt nach oben zur Suche bzw. nach unten zur Seitenwahl.
        if (isRepeatEvent) {
          if (verticalTurboDir === dir && (verticalHoldTimer || verticalTurboExpressDone)) {
            verticalTurboLastStepAt = Date.now();
            return;
          }
          return;
        }

        // Normaler Druck: Immer exakt 1 Zeile wechseln (nie mehr als eine!)
        // Ursprungs-Cover & Detail-Zone VOR dem ersten Schritt nach oben merken, damit:
        // 1) Pfeil-nach-unten aus der Suche exakt zum Cover zurückkehrt
        // 2) Pfeil-Oben-Halten auf der Detailseite zweistufig arbeitet:
        //    - Aus Streams/Cast (Zone 1) -> erst zur Detail-Übersicht (Zone 0)
        //    - Bereits oben in der Detail-Übersicht (Zone 0) -> direkt ins Suchfeld!
        const originCardBeforeUpStep = (dir === "up" && currentSpatialEl && currentSpatialEl.closest)
          ? currentSpatialEl.closest(".card")
          : null;
        const modalBackdropBeforeStep = document.querySelector("#modalRoot .modal-backdrop");
        const isModalOpenBeforeStep = Boolean(modalBackdropBeforeStep && document.getElementById("modalRoot")?.firstElementChild);
        const isCurtainClosedBeforeStep = Boolean(
          isModalOpenBeforeStep &&
          typeof isDetailCurtainCollapsedClient === "function" &&
          isDetailCurtainCollapsedClient()
        );
        const inDetailBodyBeforeStep = Boolean(
          currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#detailContentBodyEl")
        );
        const startedDetailHoldInTopStage = Boolean(
          dir === "up" &&
          isModalOpenBeforeStep &&
          !isCurtainClosedBeforeStep &&
          !inDetailBodyBeforeStep &&
          modalBackdropBeforeStep.scrollTop <= 10
        );
        resetVerticalTurboStreakClient();
        verticalUpHoldOriginCardEl = originCardBeforeUpStep;
        verticalTurboDir = dir;
        verticalTurboStreak = 1;
        verticalTurboLastStepAt = Date.now();
        verticalTurboExpressDone = false;
        verticalPhysicalKeyDownDir = dir;
        verticalPhysicalLastKeyDownAt = verticalTurboLastStepAt;
        moveSpatialFocus(dir, false, false);

        const isModalOpenNow = Boolean(document.getElementById("modalRoot")?.firstElementChild);
        const isPageJumpOpenNow = Boolean(
          document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop")
        );
        if (isPageJumpOpenNow) return;

        verticalHoldShowTimer = setTimeout(() => {
          verticalHoldShowTimer = null;
          if (verticalTurboDir !== dir || verticalTurboExpressDone) return;
          topBarUpHoldActive = true;
          const ind = document.getElementById("modalHoldNavIndicator");
          const txt = document.getElementById("modalHoldNavText");
          const bar = document.getElementById("modalHoldNavBar");
          if (ind && txt && bar) {
            ind.classList.remove("left", "right");
            if (isModalOpenNow) {
              if (dir === "up") {
                txt.textContent = startedDetailHoldInTopStage
                  ? "🔍 Halten: Direkt zur Suche"
                  : "⬆️ Halten: Anfang der Detailansicht";
              } else {
                txt.textContent = "⏬ Halten: Ende der Detailansicht";
              }
            } else {
              txt.textContent = dir === "up" ? "🔍 Halten: Direkt zur Suche" : "📄 Halten: Direkt zur Seitenwahl";
            }
            bar.style.transition = "none";
            bar.style.width = "0%";
            ind.style.display = "flex";
            void bar.offsetWidth;
            bar.style.transition = "width " + Math.max(120, VERTICAL_HOLD_DURATION_MS - VERTICAL_HOLD_SHOW_DELAY_MS) + "ms linear";
            bar.style.width = "100%";
          }
        }, VERTICAL_HOLD_SHOW_DELAY_MS);

        verticalHoldTimer = setTimeout(() => {
          verticalHoldTimer = null;
          if (verticalTurboDir !== dir) return;
          verticalTurboExpressDone = true;
          if (dir === "up") {
            window._tpSearchHoldUpWaitKeyUp = true;
            verticalPhysicalLastKeyDownAt = Date.now();
          }
          cancelTopBarUpHold();
          const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
          if (modalBackdrop && document.getElementById("modalRoot")?.firstElementChild) {
            if (dir === "up") {
              if (startedDetailHoldInTopStage) {
                invalidateSpatialTickRectCache();
                if (typeof focusSearchWithoutScrollClient === "function") {
                  focusSearchWithoutScrollClient();
                } else {
                  const sInpDirect = document.getElementById("searchInput");
                  if (sInpDirect) {
                    jumpSpatialFocus(sInpDirect, false, "up");
                    try { sInpDirect.focus({ preventScroll: true }); } catch (_se) {}
                  }
                }
                return;
              }
              if (typeof scrollDetailModalToHeroStageTopClient === "function") {
                scrollDetailModalToHeroStageTopClient();
              } else {
                modalBackdrop.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
              }
              invalidateSpatialTickRectCache();
              const topModalBtn =
                document.querySelector("#detailHeroStageEl #detailPrimaryPlayBtn") ||
                document.querySelector("#detailHeroStageEl #detailTrailerBtn") ||
                document.querySelector("#detailHeroStageEl .detail-btn-play-white") ||
                document.querySelector("#detailHeroStageEl .detail-btn-glass") ||
                getVisibleFocusables()[0];
              if (topModalBtn) jumpSpatialFocus(topModalBtn, false, "up");
              if (typeof showHudToast === "function") showHudToast("⬆️ Übersicht der Detailansicht");
            } else {
              if (typeof setDetailCurtainZoneClient === "function" && typeof isDetailCurtainCollapsedClient === "function" && !isDetailCurtainCollapsedClient()) {
                setDetailCurtainZoneClient(true);
                invalidateSpatialTickRectCache();
              }
              const listAfterOpen = getVisibleFocusables();
              const modalItems = listAfterOpen.filter(el => modalBackdrop.contains(el));
              const lastModalEl = modalItems.length > 0 ? modalItems[modalItems.length - 1] : null;
              if (lastModalEl) jumpSpatialFocus(lastModalEl, true, "down");
              if (typeof showHudToast === "function") showHudToast("⏬ Ende der Detailansicht");
            }
            return;
          }

          if (dir === "up") {
            const savedOriginCard = (verticalUpHoldOriginCardEl && document.body.contains(verticalUpHoldOriginCardEl))
              ? verticalUpHoldOriginCardEl
              : null;
            if (state.currentView === "wishlist") {
              const wlInp = document.getElementById("wishlistSearchInp");
              if (wlInp) {
                searchShortcutReturnCardEl = savedOriginCard;
                jumpSpatialFocus(wlInp, false, "up");
                try { wlInp.focus({ preventScroll: true }); } catch (_we) {}
                if (typeof showHudToast === "function") showHudToast("🔍 Merklisten-Suche aktiv");
                return;
              }
            }
            if (typeof focusSearchWithoutScrollClient === "function") {
              searchShortcutReturnCardEl = savedOriginCard;
              focusSearchWithoutScrollClient();
            } else {
              searchShortcutReturnCardEl = savedOriginCard;
              tvElevatorJumpClient("top", false);
            }
          } else {
            const totPages = Math.max(1, Number(state.totalPages) || 1);
            if (totPages > 1 && typeof openPageJumpModalClient === "function") {
              openPageJumpModalClient();
            } else {
              tvElevatorJumpClient("bottom", false);
            }
          }
        }, VERTICAL_HOLD_DURATION_MS);
      }

      function toggleControllerTriggerModeClient() {
        controllerL2R2Mode = controllerL2R2Mode === "zoom" ? "page" : "zoom";
        activeControllerBrand = ""; // Erzwingt HUD-Refresh
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        const gp = pads && (pads[0] || pads[1] || pads[2] || pads[3]);
        syncControllerHudBarClient(gp);
        if (typeof showHudToast === "function") {
          showHudToast(
            controllerL2R2Mode === "page"
              ? "🎮 L2 / R2 Modus: 📄 Schnelles Zeilen- & Seiten-Blättern"
              : "🎮 L2 / R2 Modus: 🔍 Live UI-Zoom (-5% / +5%)"
          );
        }
      }

      async function handleTvQuickPageOrBlockStepClient(stepDir) {
        const dir = stepDir < 0 ? "up" : "down";
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");

        // 1. Falls das Seitenwahl-Popup offen ist: -5 / +5 Seiten blättern
        if (document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop") && typeof adjustPageJumpModalValueClient === "function") {
          adjustPageJumpModalValueClient(stepDir * 5);
          return;
        }

        // 2. Falls Detail-Modal offen ist: Sektions-Turbo (Bild↑ / Bild↓ springt direkt zwischen Bühne, Fakten-Box, Streams/Staffeln, Filmreihe, Besetzung & Ähnliche Titel!)
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        if (modalBackdrop && document.getElementById("modalRoot")?.firstElementChild) {
          const detailStageEl = document.getElementById("detailHeroStageEl");
          if (detailStageEl && detailStageEl.classList.contains("is-trailer-foreground-mode")) {
            if (typeof wakeDetailCinemaDockClient === "function") wakeDetailCinemaDockClient();
            return;
          }
          const detailBodyEl = document.getElementById("detailContentBodyEl");
          if (detailStageEl && detailBodyEl) {
            const pickVisibleIn = (root, selectors) => {
              if (!root) return null;
              for (let i = 0; i < selectors.length; i++) {
                const cands = Array.from(root.querySelectorAll(selectors[i]));
                const hit = cands.find(el => isSpatialElTrulyVisibleClient(el));
                if (hit) return hit;
              }
              return null;
            };
            const isCurtainClosedNow = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
            const sections = [{ id: "stage", label: "Bühne", root: detailStageEl, isStage: true }];
            const bodySectionSpecs = [
              { id: "facts", label: "Infos & Fakten", el: document.getElementById("detailCreditsDrawerEl"), sels: [".detail-info-focus-box"] },
              { id: "streams", label: "Streams & Staffeln", el: document.getElementById("detailStreamsSection"), sels: [".season-tab-btn.active", ".season-tab-btn", ".btn-stream-clean", ".ep-title", FOCUSABLE_SELECTOR] },
              { id: "collection", label: "Filmreihe", el: document.getElementById("detailCollectionSectionWrap"), sels: [".detail-sim-card", FOCUSABLE_SELECTOR] },
              { id: "cast", label: "Besetzung", el: document.getElementById("detailCastSectionWrap") || detailBodyEl.querySelector(".detail-cast-track"), sels: [".detail-cast-card", FOCUSABLE_SELECTOR] },
              { id: "similar", label: "Ähnliche Titel", el: document.getElementById("detailSimilarSectionWrap") || detailBodyEl.querySelector(".detail-similar-track"), sels: [".detail-sim-card", FOCUSABLE_SELECTOR] }
            ];
            for (let i = 0; i < bodySectionSpecs.length; i++) {
              const sp = bodySectionSpecs[i];
              if (!sp.el) continue;
              if (sp.id === "facts") {
                if (sp.el.classList.contains("detail-info-focus-box")) {
                  sections.push({ id: sp.id, label: sp.label, root: sp.el, isStage: false, sels: sp.sels });
                }
                continue;
              }
              if (sp.el.querySelector && sp.el.querySelector(FOCUSABLE_SELECTOR)) {
                sections.push({ id: sp.id, label: sp.label, root: sp.el, isStage: false, sels: sp.sels });
              }
            }

            let curSecIdx = isCurtainClosedNow ? 1 : 0;
            if (currentSpatialEl) {
              if (detailStageEl.contains(currentSpatialEl) || (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar"))) {
                curSecIdx = 0;
              } else {
                const foundIdx = sections.findIndex(s => !s.isStage && (s.root === currentSpatialEl || (s.root && s.root.contains(currentSpatialEl))));
                if (foundIdx !== -1) curSecIdx = foundIdx;
              }
            }
            const nextSecIdx = Math.max(0, Math.min(sections.length - 1, curSecIdx + (stepDir > 0 ? 1 : -1)));
            if (nextSecIdx !== curSecIdx && sections[nextSecIdx]) {
              const targetSec = sections[nextSecIdx];
              if (typeof closeOpenDetailSubPanelClient === "function") closeOpenDetailSubPanelClient();
              if (targetSec.isStage) {
                if (typeof setDetailCurtainZoneClient === "function") setDetailCurtainZoneClient(false);
                if (modalBackdrop.scrollTop !== 0) modalBackdrop.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
                invalidateSpatialTickRectCache();
                const stageBtn = pickVisibleIn(detailStageEl, ["#detailPrimaryPlayBtn", "#detailTrailerBtn", "#modalWishlistBtn", ".detail-btn-play-white", ".detail-btn-glass"]);
                if (stageBtn) {
                  jumpSpatialFocus(stageBtn, false, "up");
                  if (typeof showHudToast === "function") showHudToast("⏫ " + targetSec.label);
                  return;
                }
              } else {
                if (!isCurtainClosedNow && typeof setDetailCurtainZoneClient === "function") {
                  setDetailCurtainZoneClient(true);
                  if (modalBackdrop.scrollTop !== 0) modalBackdrop.scrollTop = 0;
                  invalidateSpatialTickRectCache();
                }
                const targetFocusEl = targetSec.id === "facts"
                  ? (isSpatialElTrulyVisibleClient(targetSec.root) ? targetSec.root : null)
                  : pickVisibleIn(targetSec.root, targetSec.sels);
                if (targetFocusEl) {
                  jumpSpatialFocus(targetFocusEl, nextSecIdx > 1 || modalBackdrop.scrollTop > 4, dir);
                  if (typeof showHudToast === "function") showHudToast((stepDir > 0 ? "⏬ " : "⏫ ") + targetSec.label);
                  return;
                }
              }
            }
          }
          moveSpatialFocusMultiRowClient(dir, 5);
          if (typeof showHudToast === "function") {
            showHudToast(stepDir < 0 ? "⏫ 5 Zeilen nach oben" : "⏬ 5 Zeilen nach unten");
          }
          return;
        }

        const heroStageQuickEl = document.getElementById("heroStageEl");
        if (heroStageQuickEl && heroStageQuickEl.classList.contains("is-trailer-foreground-mode")) {
          if (typeof wakeHeroCinemaDockClient === "function") wakeHeroCinemaDockClient();
          return;
        }

        // 3. Hauptkatalog / Merkliste: 5 Rasterzeilen springen – oder am unteren Rand direkt nächste Seite laden!
        const prevEl = currentSpatialEl;
        moveSpatialFocusMultiRowClient(dir, 5);
        if (stepDir > 0 && (currentSpatialEl === prevEl || (currentSpatialEl && currentSpatialEl.id === "manualLoadMoreBtn"))) {
          if (state.hasMorePages && typeof loadMoreResults === "function") {
            const prevPageBeforeStepLoad = Number(state.page) || 1;
            const prevViewSeqBeforeStepLoad = typeof catalogViewReqSeq !== "undefined" ? catalogViewReqSeq : 0;
            await loadMoreResults(false);
            if (
              (Number(state.page) || 1) > prevPageBeforeStepLoad &&
              (typeof catalogViewReqSeq === "undefined" || catalogViewReqSeq === prevViewSeqBeforeStepLoad) &&
              typeof showHudToast === "function"
            ) {
              showHudToast("📄 Nächste Katalog-Seite geladen");
            }
            return;
          }
        }
        if (typeof showHudToast === "function") {
          showHudToast(stepDir < 0 ? "⏫ Schnellsprung nach oben (5 Zeilen)" : "⏬ Schnellsprung nach unten (5 Zeilen)");
        }
      }

      function canStartModalEdgeArrowHoldClient(dir) {
        const modalRootEl = document.getElementById("modalRoot");
        if (!modalRootEl || !modalRootEl.firstElementChild) return false;
        if (modalRootEl.querySelector && modalRootEl.querySelector(".tp-overlay-backdrop")) return false;
        if (state.sidebarOpen) return false;
        if (document.getElementById("customDialogRoot")?.firstElementChild) return false;
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return false;
        if (getTopTpVaultOverlayClient()) return false;
        if (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) return false;
        const spotRoot = document.getElementById("personSpotlightOverlayRoot");
        if (spotRoot && spotRoot.firstElementChild) return false;
        if (!currentSpatialEl || !document.body.contains(currentSpatialEl)) return false;
        if (currentSpatialEl.closest && currentSpatialEl.closest("header, .search-bar-outer, #topUnifiedBar")) return false;
        if (currentSpatialEl.closest && currentSpatialEl.closest('.detail-info-focus-box[data-focus-group-active="1"], .expandable-desc-box.is-expanded')) return false;
        if (!modalRootEl.contains(currentSpatialEl)) return false;

        // O(1) Fast-Path für horizontale Cast- & Ähnliche-Karussells: Solange ein sichtbares Geschwister-Element in Richtung dir existiert, ist der Rand NICHT erreicht!
        if (
          currentSpatialEl.classList &&
          (currentSpatialEl.classList.contains("detail-cast-card") || currentSpatialEl.classList.contains("detail-sim-card"))
        ) {
          let sib = dir === "right" ? currentSpatialEl.nextElementSibling : currentSpatialEl.previousElementSibling;
          while (sib) {
            if (
              sib.classList &&
              (sib.classList.contains("detail-cast-card") || sib.classList.contains("detail-sim-card")) &&
              !sib.disabled &&
              !sib.hidden &&
              sib.style.display !== "none"
            ) {
              return false;
            }
            sib = dir === "right" ? sib.nextElementSibling : sib.previousElementSibling;
          }
          return true;
        }

        const isVis = (el) => {
          if (!el || el.disabled || el.hidden || el.style.display === "none") return false;
          if (el.closest && el.closest("#detailStickyMiniHeader, .detail-sticky-mini-header, .detail-cinema-player-dock, .cinema-top-hud, .cinema-pause-bottom-curtain, .cinema-end-overlay")) return false;
          if (el.offsetParent === null) return false;
          const r = getCachedSpatialRect(el);
          return r.width > 4 && r.height > 4;
        };

        // 1) Horizontale Tracks & Reihen: Nur am äußersten Rand (kein Nachbar mehr in Richtung dir) darf Hold greifen!
        const horizTrack = currentSpatialEl.closest(".detail-cast-track, .detail-similar-track");
        if (horizTrack) {
          const cards = Array.from(horizTrack.querySelectorAll(".detail-cast-card, .detail-sim-card")).filter(isVis);
          const idx = cards.indexOf(currentSpatialEl);
          if (idx !== -1) {
            return dir === "right" ? (idx >= cards.length - 1) : (idx <= 0);
          }
        }
        const rowContainer = currentSpatialEl.closest(
          ".ep-row, .detail-action-primary-group, #modalMoreActionsBox, .detail-kicker-row, #detailMetaCleanEl, .detail-credits-strip, .season-toolbar-row, .season-options-row, .stream-drawer-actions-row, .season-version-filter-bar, .delivery-inline-pills"
        );
        if (rowContainer) {
          const rowEls = Array.from(rowContainer.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isVis);
          const idx = rowEls.indexOf(currentSpatialEl);
          if (idx !== -1) {
            return dir === "right" ? (idx >= rowEls.length - 1) : (idx <= 0);
          }
        }

        // 2) Sonstige Elemente im Modal: prüfen, ob auf gleicher Zeile ein Nachbar in Richtung dir existiert
        const curRect = getCachedSpatialRect(currentSpatialEl);
        const cx = curRect.left + curRect.width / 2;
        const cy = curRect.top + curRect.height / 2;
        const modalEls = Array.from(modalRootEl.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isVis);
        const hasSameRowNeighbor = modalEls.some(cand => {
          if (cand === currentSpatialEl) return false;
          const r = getCachedSpatialRect(cand);
          const cTx = r.left + r.width / 2;
          const cTy = r.top + r.height / 2;
          if (dir === "right" && cTx <= cx + 6) return false;
          if (dir === "left" && cTx >= cx - 6) return false;
          const vOv = Math.min(curRect.bottom, r.bottom) - Math.max(curRect.top, r.top);
          return vOv > 4 || Math.abs(cTy - cy) < Math.max(curRect.height, r.height) * 0.65;
        });
        return !hasSameRowNeighbor;
      }

      window.addEventListener("keyup", (ev) => {
        if (ev.key === "ArrowLeft" || ev.key === "Left" || ev.keyCode === 37 || ev.keyCode === 21 || ev.key === "ArrowRight" || ev.key === "Right" || ev.keyCode === 39 || ev.keyCode === 22) {
          cancelModalArrowHold();
        } else if (ev.key === "ArrowUp" || ev.key === "Up" || ev.keyCode === 38 || ev.keyCode === 19 || ev.key === "ArrowDown" || ev.key === "Down" || ev.keyCode === 40 || ev.keyCode === 20) {
          resetVerticalTurboStreakClient();
          window._tpSearchHoldUpWaitKeyUp = false;
        } else if (isConfirmSelectKeyClient(ev)) {
          const targetCard = cardEnterHoldTarget;
          const didTriggerLong = cardEnterHoldTriggered;
          cancelCardEnterHold();
          if (targetCard && !didTriggerLong && currentSpatialEl === targetCard) {
            targetCard.click();
          }
        }
      });
      window.addEventListener("blur", () => {
        cancelModalArrowHold();
        resetVerticalTurboStreakClient();
        window._tpSearchHoldUpWaitKeyUp = false;
        cancelCardEnterHold();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          cancelModalArrowHold();
          resetVerticalTurboStreakClient();
          window._tpSearchHoldUpWaitKeyUp = false;
          cancelCardEnterHold();
        }
      });

      document.addEventListener("keydown", (ev) => {
        engageKeyboardNavMode();
        if (
          ev.key === "Select" || ev.keyCode === 23 ||
          isMediaPlayPauseKeyClient(ev) || isMediaRewindKeyClient(ev) ||
          isMediaFastForwardKeyClient(ev) || isRemoteMenuKeyClient(ev) ||
          ev.key === "GoBack" || ev.key === "BrowserBack" || ev.keyCode === 4
        ) {
          activeInputProfile = "firetv";
        } else if (activeInputProfile === "gamepad-ps" || activeInputProfile === "gamepad-xbox") {
          activeInputProfile = resolveDefaultInputProfileClient();
        }
        const heroCinemaFg = document.getElementById("heroStageEl");
        if (heroCinemaFg && heroCinemaFg.classList.contains("is-trailer-foreground-mode") && typeof wakeHeroCinemaDockClient === "function") {
          wakeHeroCinemaDockClient();
        }
        const detailCinemaFg = document.getElementById("detailHeroStageEl");
        if (detailCinemaFg && detailCinemaFg.classList.contains("is-trailer-foreground-mode") && typeof wakeDetailCinemaDockClient === "function") {
          wakeDetailCinemaDockClient();
        }
        const activeEl = document.activeElement;
        const activeTag = (activeEl && activeEl.tagName || "").toUpperCase();
        const isSearchInpFocused = activeEl && activeEl.id === "searchInput";
        const activeInputType = activeTag === "INPUT" ? String(activeEl.type || "text").toLowerCase() : "";
        const isRangeOrNonTextInput = activeTag === "INPUT" && (activeInputType === "range" || activeInputType === "button" || activeInputType === "checkbox" || activeInputType === "radio" || activeInputType === "submit" || activeInputType === "reset");
        const isTypingInInput = (activeTag === "INPUT" && !isRangeOrNonTextInput) || activeTag === "TEXTAREA" || Boolean(activeEl && activeEl.isContentEditable);

        const isBackKey = ev.key === "Escape" || ev.key === "GoBack" || ev.key === "BrowserBack" || ev.key === "XF86Back" || ev.keyCode === 4 || ev.keyCode === 166 || (ev.key === "Backspace" && !isTypingInInput);
        if (isBackKey) {
          if (Date.now() - (window._tpLastNativeBackHandledAt || 0) < 260) {
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          const markJsBackHandled = () => {
            window._tpLastJsBackHandledAt = Date.now();
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          };
          cancelModalArrowHold();
          resetVerticalTurboStreakClient();
          cancelCardEnterHold();
          const closeTopOverlayForBack = (el, btnSelector, customCloseFn) => {
            if (!el) return false;
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            if (typeof customCloseFn === "function") {
              customCloseFn();
            } else {
              const btn = btnSelector ? el.querySelector(btnSelector) : null;
              if (btn && typeof btn.click === "function") btn.click();
              else el.remove();
            }
            invalidateSpatialVisibleFocusablesCache();
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return true;
          };
          if (closeTopOverlayForBack(document.getElementById("tpSecureContextGuardModal"), "#tpSecureCtxDismissBtn, .btn.close-slate")) return;
          if (document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop")) {
            if (typeof closePageJumpModalClient === "function") closePageJumpModalClient();
            invalidateSpatialVisibleFocusablesCache();
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          if (document.getElementById("customDialogRoot")?.firstElementChild) {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            if (typeof closeCustomDialog === "function") closeCustomDialog(null);
            invalidateSpatialVisibleFocusablesCache();
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          if (closeTopOverlayForBack(document.getElementById("tpEmergencyVaultConfigOverlay"), "#tpEmergCancelBtn, .btn.close-slate")) return;
          if (closeTopOverlayForBack(
            document.getElementById("tpLocalTmdbFallbackOverlay"),
            ".btn.close-slate",
            typeof closeLocalTmdbFallbackModalClient === "function" ? function() { closeLocalTmdbFallbackModalClient(true, false); } : null
          )) return;
          if (closeTopOverlayForBack(document.getElementById("tpMtprotoLoginModalOverlay"), "#tpLoginCloseBtn, .btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpBotNotStartedModal"), ".btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpVaultOpenBrowserModal"), ".btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpWebCodecHintOverlay"), ".btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpWebStreamPlayerOverlay"), "#tpWebStreamCloseBtn")) return;
          if (closeTopOverlayForBack(
            document.getElementById("tpV1KeyringModalOverlay"),
            "#tpV1KeyringCloseBtn",
            typeof closeTeleportV1KeyringModalClient === "function" ? closeTeleportV1KeyringModalClient : null
          )) return;
          const cinemaCtxForBack = getActiveForegroundCinemaContextClient();
          if (cinemaCtxForBack) {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            if (cinemaCtxForBack.mode === "detail" && typeof exitDetailForegroundTrailerModeClient === "function") {
              exitDetailForegroundTrailerModeClient(ev);
            } else if (cinemaCtxForBack.mode === "hero" && typeof exitHeroForegroundTrailerModeClient === "function") {
              exitHeroForegroundTrailerModeClient(ev);
            }
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          if (isManualNoTmdbModalOpenClient() && typeof closeManualNoTmdbConfirmModalClient === "function") {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            closeManualNoTmdbConfirmModalClient();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (document.getElementById("lightboxRoot")?.firstElementChild) {
            if (typeof closeLightbox === "function") closeLightbox();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const spotlightRoot = document.getElementById("personSpotlightOverlayRoot");
          if (spotlightRoot && spotlightRoot.firstElementChild && typeof closePersonSpotlightOverlayClient === "function") {
            closePersonSpotlightOverlayClient(ev);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (document.getElementById("subModalOverlayRoot")?.firstElementChild && typeof closeSubModalOverlayClient === "function") {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            closeSubModalOverlayClient();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const openDescBox = document.querySelector(".expandable-desc-box.is-expanded");
          if (openDescBox && openDescBox.id && typeof toggleExpandableDescriptionClient === "function") {
            toggleExpandableDescriptionClient(ev, openDescBox.id);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const activeDetailFocusBox = currentSpatialEl && currentSpatialEl.closest
            ? currentSpatialEl.closest('.detail-info-focus-box[data-focus-group-active="1"]')
            : null;
          if (activeDetailFocusBox && typeof window.setDetailInfoFocusGroupActiveClient === "function") {
            window.setDetailInfoFocusGroupActiveClient(false, true);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const sidebarDrawerForEsc = document.getElementById("filterSidebarDrawer");
          if (state.sidebarOpen || (sidebarDrawerForEsc && sidebarDrawerForEsc.classList.contains("open"))) {
            const hasSubPanelForEsc = Boolean(state.sidebarTab || (sidebarDrawerForEsc && sidebarDrawerForEsc.classList.contains("has-subpanel")));
            if (hasSubPanelForEsc && typeof closeSidebarSubPanelToMain === "function") {
              closeSidebarSubPanelToMain();
            } else if (typeof closeFilterSidebar === "function") {
              closeFilterSidebar(false);
            }
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) {
            if (typeof closeSearchGenreDropdownOverlay === "function") closeSearchGenreDropdownOverlay(true);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) {
            if (typeof cancelPendingLiveSearchClient === "function") cancelPendingLiveSearchClient();
            closeAutocomplete();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (isSearchInpFocused) {
            if (typeof cancelPendingLiveSearchClient === "function") cancelPendingLiveSearchClient();
            if (!state.isSearchMode && activeEl && String(activeEl.value || "").trim()) {
              if (typeof clearSearchInput === "function") {
                clearSearchInput();
              } else {
                activeEl.value = "";
              }
            }
            if (typeof clearSearchBarFocusStateClient === "function") {
              clearSearchBarFocusStateClient(true, true);
            } else if (typeof collapseMobileSearchBarClient === "function") {
              collapseMobileSearchBarClient(null);
            }
            if (activeEl && typeof activeEl.blur === "function") activeEl.blur();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded") && !String(document.getElementById("searchInput")?.value || "").trim()) {
            if (typeof clearSearchBarFocusStateClient === "function") clearSearchBarFocusStateClient(true, true);
            else if (typeof collapseMobileSearchBarClient === "function") collapseMobileSearchBarClient(null);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (isTypingInInput && activeEl && typeof activeEl.blur === "function") {
            activeEl.blur();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
          if (document.getElementById("modalRoot")?.firstElementChild) {
            if (typeof closeOpenDetailSubPanelClient === "function" && closeOpenDetailSubPanelClient()) {
              markJsBackHandled();
              ev.preventDefault();
              return;
            }
            if (typeof closeDetailModal === "function") closeDetailModal();
            else goBack();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const elevForEsc = document.getElementById("tvQuickJumpElevator");
          const isElevOpenForEsc = Boolean(
            elevForEsc &&
            !elevForEsc.classList.contains("is-dismissed") && (
              elevForEsc.classList.contains("has-subpanel") ||
              elevForEsc.classList.contains("is-visible") ||
              elevForEsc.classList.contains("is-hover-expanded") ||
              (currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"))
            )
          );
          if (isElevOpenForEsc) {
            if ((elevForEsc.classList.contains("has-subpanel") || state.rightMenuTab || (currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#rightMenuSubPanel"))) && typeof closeRightMenuSubPanelClient === "function") {
              closeRightMenuSubPanelClient(true);
              markJsBackHandled();
              ev.preventDefault();
              return;
            }
            if (typeof closeRightMenuOverlayClient === "function") {
              closeRightMenuOverlayClient(null, true);
            } else {
              if (elevForEsc) elevForEsc.classList.remove("is-visible", "is-hover-expanded", "has-subpanel");
              if (typeof closeRightMenuSubPanelClient === "function") closeRightMenuSubPanelClient(false);
            }
            if (lastElevatorReturnEl && document.body.contains(lastElevatorReturnEl) && (isKeyboardNavActive || (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient()))) {
              setSpatialFocus(lastElevatorReturnEl, true, "left");
            }
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (state.worldsTrayOpen && typeof toggleWorldsTray === "function") {
            toggleWorldsTray(false);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (currentSpatialEl && (currentSpatialEl.id === "heroBtnPlay" || currentSpatialEl.id === "heroBtnDetails" || currentSpatialEl.id === "heroBtnTrailer" || currentSpatialEl.id === "heroBtnWishlist")) {
            state.heroActionsEngaged = false;
            const box = document.getElementById("heroActionsBox");
            if (box) box.classList.remove("engaged");
            const actDot = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active");
            if (actDot) setSpatialFocus(actDot, false);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (currentSpatialEl && isCardSubElement(currentSpatialEl)) {
            const parentCard = currentSpatialEl.closest(".card");
            clearCardSubnavState(null);
            if (parentCard) setSpatialFocus(parentCard, false);
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (
            (Array.isArray(state.history) && state.history.length > 0) ||
            state.isSearchMode ||
            (state.currentView && state.currentView !== "discover") ||
            (state.genreId && state.genreId !== "all")
          ) {
            goBack();
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          const scrolledPastHero = (window.scrollY || window.pageYOffset || 0) > 40 || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog);
          if (scrolledPastHero) {
            if (typeof animateHeroCatalogSnapScrollClient === "function" && typeof isHeroStageAvailableForCurrentViewClient === "function" && isHeroStageAvailableForCurrentViewClient() && !state.heroHidden) {
              animateHeroCatalogSnapScrollClient(0);
              const actHeroDot = document.querySelector('.hero-dot[data-hero-card="' + state.heroIndex + '"]') || document.querySelector(".hero-dot.active") || document.querySelector(".hero-dot");
              if (actHeroDot) setSpatialFocus(actHeroDot, false);
            } else {
              window.scrollTo({ top: 0, behavior: "auto" });
              if (typeof focusFirstResultCard === "function") focusFirstResultCard(false);
            }
            markJsBackHandled();
            ev.preventDefault();
            return;
          }
          if (typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient()) {
            // Auf Startseite ganz oben in der APK: Event nicht schlucken, damit die native Beenden-Abfrage sauber greift
            return;
          }
          goBack();
          markJsBackHandled();
          ev.preventDefault();
          return;
        }

        // ?-Steuerungs- & Navigations-Übersicht (außerhalb der Suche und außerhalb von Textfeldern, inkl. DE-Layout Shift+ß)
        const isQuestionShortcutKey = ev.key === "?" || (ev.shiftKey && ev.code === "Minus");
        if (!isTypingInInput && !isSearchInpFocused && !ev.ctrlKey && !ev.metaKey && !ev.altKey && isQuestionShortcutKey) {
          ev.preventDefault();
          ev.stopPropagation();
          if (!ev.repeat) {
            toggleKeyboardNavigationHelpOverlayClient();
          }
          return;
        }

        // Kino-Trailer Tastatur- & Fernbedienungs-Steuerung im aktiven Vordergrund-Modus (inkl. Pause-Menü & Endcard)
        // getActiveForegroundCinemaContextClient() blockiert automatisch bei offenen Overlays (Sidebar, rechtes Untermenü, Suche, Dialoge)
        if (!isTypingInInput && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          const activeCinemaCtx = getActiveForegroundCinemaContextClient();
          if (activeCinemaCtx) {
            const detailFgActive = activeCinemaCtx.mode === "detail";
            const heroFgActive = activeCinemaCtx.mode === "hero";
            const lk = String(ev.key || "").toLowerCase();
            const isSpace = ev.code === "Space" || ev.key === " ";

            if (ev.key === "Tab") {
              cancelModalArrowHold();
              resetVerticalTurboStreakClient();
              ev.preventDefault();
              ev.stopPropagation();
              engageKeyboardNavMode();
              navigateCinemaPlayerFocusClient(ev.shiftKey ? "left" : "right", activeCinemaCtx, { isTabNav: true });
              return;
            }
            if (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "ArrowUp" || ev.key === "ArrowDown") {
              cancelModalArrowHold();
              resetVerticalTurboStreakClient();
              ev.preventDefault();
              ev.stopPropagation();
              engageKeyboardNavMode();
              const dirMap = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
              navigateCinemaPlayerFocusClient(dirMap[ev.key], activeCinemaCtx);
              return;
            }
            if (isConfirmSelectKeyClient(ev)) {
              cancelModalArrowHold();
              resetVerticalTurboStreakClient();
              ev.preventDefault();
              ev.stopPropagation();
              if (!ev.repeat) {
                confirmCinemaPlayerFocusClient(activeCinemaCtx);
              }
              return;
            }
            if (lk === "k" || isSpace || isMediaPlayPauseKeyClient(ev)) {
              ev.preventDefault();
              ev.stopPropagation();
              if ((isSpace || isMediaPlayPauseKeyClient(ev)) && activeCinemaCtx.isEnded) {
                if (!ev.repeat) confirmCinemaPlayerFocusClient(activeCinemaCtx);
                return;
              }
              if (detailFgActive && typeof toggleDetailCinemaPlayPauseClient === "function") toggleDetailCinemaPlayPauseClient(ev);
              else if (heroFgActive && typeof toggleHeroCinemaPlayPauseClient === "function") toggleHeroCinemaPlayPauseClient(ev);
              return;
            }
            if (lk === "m") {
              ev.preventDefault();
              if (detailFgActive && typeof toggleDetailBackgroundTeaserAudioClient === "function") toggleDetailBackgroundTeaserAudioClient(ev);
              else if (heroFgActive && typeof toggleHeroBackgroundTeaserAudioClient === "function") toggleHeroBackgroundTeaserAudioClient(ev);
              return;
            }
            if (lk === "c") {
              ev.preventDefault();
              if (detailFgActive && typeof toggleDetailCinemaSubtitlesClient === "function") toggleDetailCinemaSubtitlesClient(ev);
              else if (heroFgActive && typeof toggleHeroCinemaSubtitlesClient === "function") toggleHeroCinemaSubtitlesClient(ev);
              return;
            }
            if (lk === "j" || isMediaRewindKeyClient(ev)) {
              ev.preventDefault();
              ev.stopPropagation();
              if (detailFgActive && typeof seekDetailCinemaRelativeClient === "function") seekDetailCinemaRelativeClient(-10, ev);
              else if (heroFgActive && typeof seekHeroCinemaRelativeClient === "function") seekHeroCinemaRelativeClient(-10, ev);
              return;
            }
            if (lk === "l" || isMediaFastForwardKeyClient(ev)) {
              ev.preventDefault();
              ev.stopPropagation();
              if (detailFgActive && typeof seekDetailCinemaRelativeClient === "function") seekDetailCinemaRelativeClient(10, ev);
              else if (heroFgActive && typeof seekHeroCinemaRelativeClient === "function") seekHeroCinemaRelativeClient(10, ev);
              return;
            }
            if (lk === "n" || ev.key === "PageDown" || ev.key === "ChannelDown") {
              ev.preventDefault();
              ev.stopPropagation();
              if (detailFgActive && typeof switchNextDetailTrailerCandidateManualClient === "function") switchNextDetailTrailerCandidateManualClient(ev);
              else if (heroFgActive && typeof switchNextHeroTrailerCandidateManualClient === "function") switchNextHeroTrailerCandidateManualClient(ev);
              return;
            }
            if (ev.key === "PageUp" || ev.key === "ChannelUp") {
              ev.preventDefault();
              ev.stopPropagation();
              return;
            }
            if (lk === "s") {
              ev.preventDefault();
              if (detailFgActive && typeof cycleDetailCinemaSpeedClient === "function") cycleDetailCinemaSpeedClient(ev);
              else if (heroFgActive && typeof cycleHeroCinemaSpeedClient === "function") cycleHeroCinemaSpeedClient(ev);
              return;
            }
            if (lk === "r" || lk === "0" || ev.key === "Home") {
              ev.preventDefault();
              ev.stopPropagation();
              if (detailFgActive && typeof restartDetailCinemaTrailerClient === "function") restartDetailCinemaTrailerClient(ev);
              else if (heroFgActive && typeof restartHeroCinemaTrailerClient === "function") restartHeroCinemaTrailerClient(ev);
              return;
            }
            if (ev.key === "End") {
              ev.preventDefault();
              ev.stopPropagation();
              return;
            }
            if (ev.key === "+" || ev.key === "=" || ev.code === "NumpadAdd") {
              ev.preventDefault();
              if (detailFgActive && typeof adjustDetailCinemaVolumeStepClient === "function") adjustDetailCinemaVolumeStepClient(10);
              else if (heroFgActive && typeof adjustHeroCinemaVolumeStepClient === "function") adjustHeroCinemaVolumeStepClient(10);
              return;
            }
            if (ev.key === "-" || ev.key === "_" || ev.code === "NumpadSubtract") {
              ev.preventDefault();
              if (detailFgActive && typeof adjustDetailCinemaVolumeStepClient === "function") adjustDetailCinemaVolumeStepClient(-10);
              else if (heroFgActive && typeof adjustHeroCinemaVolumeStepClient === "function") adjustHeroCinemaVolumeStepClient(-10);
              return;
            }
            // Im aktiven Trailer-Modus verhindert dieser Schutz versehentliches Type-to-Search oder Hintergrund-Shortcuts!
            if (ev.key && ev.key.length === 1) {
              return;
            }
          }
        }

        // Innovative Tastatur-Power-Funktionen bei geöffneter linker Sidebar (#filterSidebarDrawer):
        // Tab-Fokusfalle, Home/End, PageUp/PageDown, Leertaste = 3-Zustands-Filter (○ → ✓ → ✕ → ○), A–Z = direkter Buchstabensprung!
        const isLeftSidebarTopForKeys = Boolean(
          !isTypingInInput &&
          state.sidebarOpen &&
          document.getElementById("filterSidebarDrawer")?.classList.contains("open") &&
          !getTopTpVaultOverlayClient() &&
          !document.querySelector("#modalRoot .tp-overlay-backdrop") &&
          !document.getElementById("pageJumpModalRoot")?.firstElementChild &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
        );
        if (isLeftSidebarTopForKeys) {
          const sbDrawer = document.getElementById("filterSidebarDrawer");
          const sbSub = document.getElementById("sidebarRightSubPanel");
          const sbBody = document.getElementById("sidebarDrawerBody");
          let _sbVisibleAllCache = null;
          const getSbVisibleAll = () => {
            if (_sbVisibleAllCache === null) {
              _sbVisibleAllCache = getVisibleFocusables().filter(el => sbDrawer && sbDrawer.contains(el));
            }
            return _sbVisibleAllCache;
          };

          if (ev.key === "Tab") {
            const sbVisibleAll = getSbVisibleAll();
            if (sbVisibleAll.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              const curIdx = sbVisibleAll.indexOf(currentSpatialEl);
              const nextIdx = ev.shiftKey
                ? (curIdx <= 0 ? sbVisibleAll.length - 1 : curIdx - 1)
                : (curIdx === -1 || curIdx >= sbVisibleAll.length - 1 ? 0 : curIdx + 1);
              setSpatialFocus(sbVisibleAll[nextIdx], true, ev.shiftKey ? "up" : "down");
              return;
            }
          }

          const inSbSubKey = Boolean(sbSub && currentSpatialEl && sbSub.contains(currentSpatialEl));
          const getColItems = () => {
            const sbVisibleAll = getSbVisibleAll();
            const activeColEl = inSbSubKey ? sbSub : ((sbBody && sbBody.offsetParent !== null) ? sbBody : sbSub);
            return activeColEl ? sbVisibleAll.filter(el => activeColEl.contains(el)) : sbVisibleAll;
          };

          if (ev.key === "Home") {
            const colItems = getColItems();
            if (colItems.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              setSpatialFocus(colItems[0], true, "up");
              return;
            }
          }
          if (ev.key === "End") {
            const colItems = getColItems();
            if (colItems.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              setSpatialFocus(colItems[colItems.length - 1], true, "down");
              return;
            }
          }
          if (ev.key === "PageDown" || ev.key === "ChannelDown" || ev.key === "PageUp" || ev.key === "ChannelUp") {
            const colItems = getColItems();
            if (colItems.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              const isPageDown = ev.key === "PageDown" || ev.key === "ChannelDown";
              const meta = [];
              for (let i = 0; i < colItems.length; i++) {
                const r = getSpatialLayoutBox(colItems[i]);
                if (r.width > 4 && r.height > 4) {
                  meta.push({ el: colItems[i], r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
                }
              }
              if (meta.length > 0) {
                meta.sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
                const rows = [];
                for (let i = 0; i < meta.length; i++) {
                  const it = meta[i];
                  let placed = false;
                  for (let j = rows.length - 1; j >= Math.max(0, rows.length - 2); j--) {
                    const ref = rows[j][0];
                    const vOv = Math.min(ref.r.bottom, it.r.bottom) - Math.max(ref.r.top, it.r.top);
                    if (vOv > 4 || Math.abs(it.cy - ref.cy) <= Math.max(ref.r.height, it.r.height) * 0.55) {
                      rows[j].push(it);
                      placed = true;
                      break;
                    }
                  }
                  if (!placed) rows.push([it]);
                }
                let curRowIdx = 0;
                let prefX = rows[0][0].cx;
                for (let r = 0; r < rows.length; r++) {
                  const found = rows[r].find(it => it.el === currentSpatialEl);
                  if (found) { curRowIdx = r; prefX = found.cx; break; }
                }
                const nextRowIdx = isPageDown
                  ? Math.min(rows.length - 1, curRowIdx + 6)
                  : Math.max(0, curRowIdx - 6);
                const targetRow = rows[nextRowIdx];
                let best = targetRow[0];
                let bestDist = Infinity;
                for (let k = 0; k < targetRow.length; k++) {
                  const d = Math.abs(targetRow[k].cx - prefX);
                  if (d < bestDist) { bestDist = d; best = targetRow[k]; }
                }
                if (best && best.el) {
                  setSpatialFocus(best.el, true, isPageDown ? "down" : "up");
                }
              }
              return;
            }
          }
          const isSbSpaceKey = (ev.code === "Space" || ev.key === " ") && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
          if (isSbSpaceKey && currentSpatialEl && sbDrawer.contains(currentSpatialEl)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              const dfCard = currentSpatialEl.closest ? currentSpatialEl.closest(".direct-filter-card") : null;
              if (dfCard) {
                const incBtn = dfCard.querySelector(".df-btn.inc");
                const excBtn = dfCard.querySelector(".df-btn.exc");
                if (dfCard.classList.contains("state-inc") && excBtn) {
                  excBtn.click();
                } else if (dfCard.classList.contains("state-exc") && excBtn) {
                  excBtn.click();
                } else if (incBtn) {
                  incBtn.click();
                }
              } else {
                handleSpatialConfirmAction();
              }
            }
            return;
          }
          if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key && ev.key.length === 1 && /[a-zA-ZäöüÄÖÜß]/.test(ev.key)) {
            ev.preventDefault();
            ev.stopPropagation();
            const ch = ev.key.toLowerCase();
            if (inSbSubKey && sbSub) {
              const cards = Array.from(sbSub.querySelectorAll(".direct-filter-card"));
              const matches = cards.filter(c => {
                const lbl = (c.querySelector(".df-label")?.textContent || "").trim().toLowerCase();
                return lbl.startsWith(ch);
              });
              if (matches.length > 0) {
                const curCard = currentSpatialEl.closest ? currentSpatialEl.closest(".direct-filter-card") : null;
                const curMatchIdx = curCard ? matches.indexOf(curCard) : -1;
                const nextCard = matches[(curMatchIdx + 1) % matches.length];
                const targetBtn = nextCard.querySelector(".df-btn.inc") || nextCard.querySelector(".df-btn");
                if (targetBtn) setSpatialFocus(targetBtn, true, "down");
              }
            } else if (sbBody) {
              const bodyBtns = getSbVisibleAll().filter(el => sbBody.contains(el));
              const matches = bodyBtns.filter(el => (el.textContent || "").trim().toLowerCase().startsWith(ch));
              if (matches.length > 0) {
                const curMatchIdx = matches.indexOf(currentSpatialEl);
                const nextBtn = matches[(curMatchIdx + 1) % matches.length];
                if (nextBtn) setSpatialFocus(nextBtn, true, "down");
              }
            }
            return;
          }
        }

        // Tastatur- & TV-Power-Funktionen bei geöffnetem rechtem Schnellmenü (#tvQuickJumpElevator):
        // Tab-Fokusfalle, Home/End, PageUp/PageDown (6er-Sprung + Auto-Nachladen), Leertaste/Play = Direkt-Trailer, Entf = Eintrag entfernen, A–Z = Buchstabensprung!
        const elevForKeys = document.getElementById("tvQuickJumpElevator");
        const isRightSidebarTopForKeys = Boolean(
          !isTypingInInput &&
          !isLeftSidebarTopForKeys &&
          !document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") &&
          elevForKeys &&
          !elevForKeys.classList.contains("is-dismissed") &&
          (
            elevForKeys.classList.contains("has-subpanel") ||
            elevForKeys.classList.contains("is-visible") ||
            elevForKeys.classList.contains("is-hover-expanded") ||
            (currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"))
          ) &&
          !getTopTpVaultOverlayClient() &&
          !document.getElementById("modalRoot")?.firstElementChild &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
        );
        if (isRightSidebarTopForKeys) {
          const rmSub = document.getElementById("rightMenuSubPanel");
          const rmMainCol = elevForKeys.querySelector(".tv-elevator-main-col");
          const rmEntriesMount = document.getElementById("rmEntriesScrollMount");
          const rmVisibleAll = getVisibleFocusables().filter(el => elevForKeys.contains(el));

          if (ev.key === "Tab" && rmVisibleAll.length > 0) {
            ev.preventDefault();
            ev.stopPropagation();
            const curIdx = rmVisibleAll.indexOf(currentSpatialEl);
            const nextIdx = ev.shiftKey
              ? (curIdx <= 0 ? rmVisibleAll.length - 1 : curIdx - 1)
              : (curIdx === -1 || curIdx >= rmVisibleAll.length - 1 ? 0 : curIdx + 1);
            setSpatialFocus(rmVisibleAll[nextIdx], true, ev.shiftKey ? "up" : "down");
            return;
          }

          const inRmSubKey = Boolean(rmSub && currentSpatialEl && rmSub.contains(currentSpatialEl));
          const inRmEntriesKey = Boolean(rmEntriesMount && currentSpatialEl && rmEntriesMount.contains(currentSpatialEl));
          const rmActiveColEl = inRmSubKey
            ? rmSub
            : ((rmMainCol && rmMainCol.offsetParent !== null) ? rmMainCol : rmSub);
          const rmColItems = rmActiveColEl ? rmVisibleAll.filter(el => rmActiveColEl.contains(el)) : rmVisibleAll;

          if (ev.key === "Home") {
            ev.preventDefault();
            ev.stopPropagation();
            if (inRmEntriesKey && rmEntriesMount) {
              const firstEntry = rmEntriesMount.querySelector(".rm-entry-card");
              if (firstEntry && currentSpatialEl !== firstEntry) {
                setSpatialFocus(firstEntry, true, "up");
                return;
              }
            }
            if (rmColItems.length > 0) {
              setSpatialFocus(rmColItems[0], true, "up");
            }
            return;
          }
          if (ev.key === "End") {
            ev.preventDefault();
            ev.stopPropagation();
            if (inRmSubKey && rmEntriesMount) {
              const entries = Array.from(rmEntriesMount.querySelectorAll(".rm-entry-card, #rmLoadMoreBtn")).filter(el => el.offsetParent !== null);
              if (entries.length > 0) {
                setSpatialFocus(entries[entries.length - 1], true, "down");
                return;
              }
            }
            if (rmColItems.length > 0) {
              setSpatialFocus(rmColItems[rmColItems.length - 1], true, "down");
            }
            return;
          }
          if (ev.key === "PageDown" || ev.key === "ChannelDown" || isMediaFastForwardKeyClient(ev)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (inRmSubKey) {
              for (let s = 0; s < 6; s++) moveSpatialFocus("down", s < 5, false);
            } else if (rmColItems.length > 0) {
              setSpatialFocus(rmColItems[rmColItems.length - 1], false, "down");
            }
            return;
          }
          if (ev.key === "PageUp" || ev.key === "ChannelUp" || isMediaRewindKeyClient(ev)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (inRmEntriesKey && rmEntriesMount) {
              const firstEntry = rmEntriesMount.querySelector(".rm-entry-card");
              if (firstEntry && currentSpatialEl !== firstEntry) {
                for (let s = 0; s < 6; s++) {
                  if (!currentSpatialEl || currentSpatialEl === firstEntry || !rmEntriesMount.contains(currentSpatialEl)) break;
                  const hostNow = currentSpatialEl.classList.contains("rm-entry-card") ? currentSpatialEl : currentSpatialEl.closest(".rm-entry-card");
                  if (hostNow === firstEntry) {
                    setSpatialFocus(firstEntry, true, "up");
                    break;
                  }
                  moveSpatialFocus("up", s < 5, false);
                  if (currentSpatialEl && !rmEntriesMount.contains(currentSpatialEl)) {
                    setSpatialFocus(firstEntry, true, "up");
                    break;
                  }
                }
                if (currentSpatialEl) useSpatialScrollIntoView(currentSpatialEl, "up");
                return;
              }
            }
            if (inRmSubKey) {
              for (let s = 0; s < 6; s++) moveSpatialFocus("up", s < 5, false);
            } else if (rmColItems.length > 0) {
              setSpatialFocus(rmColItems[0], false, "up");
            }
            return;
          }

          const curRmEntryCard = currentSpatialEl && currentSpatialEl.closest
            ? currentSpatialEl.closest("#rightMenuSubPanel .rm-entry-card")
            : null;
          const isRmSpaceKey = (ev.code === "Space" || ev.key === " ") && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
          if ((isRmSpaceKey || isMediaPlayPauseKeyClient(ev)) && curRmEntryCard) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat && typeof playInstantTrailerFromCard === "function") {
              const tc = curRmEntryCard.getAttribute("data-rm-tc") || "m";
              const tid = Number(curRmEntryCard.getAttribute("data-rm-id") || 0);
              const tTitle = curRmEntryCard.getAttribute("data-rm-title") || "";
              const tPoster = curRmEntryCard.getAttribute("data-rm-poster") || "";
              if (tid > 0) {
                if (typeof closeRightMenuOverlayClient === "function") closeRightMenuOverlayClient(null, true);
                playInstantTrailerFromCard(null, tc, tid, tTitle, tPoster);
              }
            }
            return;
          }
          if (ev.key === "Delete" && curRmEntryCard && !ev.repeat) {
            ev.preventDefault();
            ev.stopPropagation();
            const uid = curRmEntryCard.getAttribute("data-rm-uid") || "";
            const tc = curRmEntryCard.getAttribute("data-rm-tc") || "m";
            const tid = Number(curRmEntryCard.getAttribute("data-rm-id") || 0);
            if (state.rightMenuTab === "wishlist" && uid && typeof deleteWishlistItemFromRightMenuClient === "function") {
              deleteWishlistItemFromRightMenuClient(null, uid);
            } else if (state.rightMenuTab === "recent" && tid > 0 && typeof removeRecentViewedItem === "function") {
              removeRecentViewedItem(null, tc, tid);
            }
            return;
          }
          if (isRmSpaceKey && currentSpatialEl && elevForKeys.contains(currentSpatialEl)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) handleSpatialConfirmAction();
            return;
          }
          if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key && ev.key.length === 1 && /[a-zA-Z0-9äöüÄÖÜß]/.test(ev.key)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (inRmSubKey && rmEntriesMount) {
              const ch = ev.key.toLowerCase();
              const cards = Array.from(rmEntriesMount.querySelectorAll(".rm-entry-card")).filter(el => el.offsetParent !== null);
              const matches = cards.filter(c => {
                const rawTitle = (c.getAttribute("data-rm-title") || c.textContent || "").trim().toLowerCase();
                return rawTitle.startsWith(ch);
              });
              if (matches.length > 0) {
                const curMatchIdx = curRmEntryCard ? matches.indexOf(curRmEntryCard) : -1;
                const nextCard = matches[(curMatchIdx + 1) % matches.length];
                if (nextCard) {
                  setSpatialFocus(nextCard, true, "down");
                  if (typeof window.rememberRightMenuSubFocusClient === "function") {
                    window.rememberRightMenuSubFocusClient(nextCard);
                  }
                }
              }
            }
            return;
          }
        }

        // Vereinheitlichte Tastatur-Power-Funktionen bei geöffnetem Such-Genre-Menü (#searchGenreDropdownOverlay):
        // Tab-Fokusfalle, Home/End, Leertaste = Auswählen, A–Z = direkter Buchstabensprung auf das passende Genre!
        const genreOverlayForKeys = document.getElementById("searchGenreDropdownOverlay");
        const isGenreOverlayTopForKeys = Boolean(
          !isTypingInInput &&
          !isLeftSidebarTopForKeys &&
          genreOverlayForKeys &&
          genreOverlayForKeys.classList.contains("open") &&
          !document.querySelector("#modalRoot .tp-overlay-backdrop") &&
          !getTopTpVaultOverlayClient() &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !document.getElementById("pageJumpModalRoot")?.firstElementChild &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
        );
        if (isGenreOverlayTopForKeys) {
          if (ev.key === "Tab") {
            const gVisibleAll = getVisibleFocusables().filter(el => genreOverlayForKeys.contains(el));
            if (gVisibleAll.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              const curIdx = gVisibleAll.indexOf(currentSpatialEl);
              const nextIdx = ev.shiftKey
                ? (curIdx <= 0 ? gVisibleAll.length - 1 : curIdx - 1)
                : (curIdx === -1 || curIdx >= gVisibleAll.length - 1 ? 0 : curIdx + 1);
              setSpatialFocus(gVisibleAll[nextIdx], true, ev.shiftKey ? "up" : "down");
              return;
            }
          }
          const isGenreSpaceKey = (ev.code === "Space" || ev.key === " ") && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
          if (isGenreSpaceKey && currentSpatialEl && genreOverlayForKeys.contains(currentSpatialEl)) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) handleSpatialConfirmAction();
            return;
          }
          const isGenreLetterKey = !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key && ev.key.length === 1 && /[a-zA-ZäöüÄÖÜß]/.test(ev.key);
          if (ev.key === "Home" || ev.key === "End" || isGenreLetterKey) {
            const gChipsAll = Array.from(genreOverlayForKeys.querySelectorAll(".genre-overlay-chip")).filter(el => el.offsetParent !== null);
            if (ev.key === "Home" && gChipsAll.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              setSpatialFocus(gChipsAll[0], true, "up");
              return;
            }
            if (ev.key === "End" && gChipsAll.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              setSpatialFocus(gChipsAll[gChipsAll.length - 1], true, "down");
              return;
            }
            if (isGenreLetterKey) {
              ev.preventDefault();
              ev.stopPropagation();
              const ch = ev.key.toLowerCase();
              const matches = gChipsAll.filter(c => (c.textContent || "").trim().toLowerCase().startsWith(ch));
              if (matches.length > 0) {
                const curMatchIdx = matches.indexOf(currentSpatialEl);
                const nextChip = matches[(curMatchIdx + 1) % matches.length];
                if (nextChip) setSpatialFocus(nextChip, true, "down");
              }
              return;
            }
          }
        }

        // Deterministischer Tab-/Shift+Tab-Fokus-Trap für alle Dialoge & Overlays (hält Browser-Fokus & .spatial-focus synchron)
        if (ev.key === "Tab" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          const hasTrappedDialogOverlay = Boolean(
            getTopTpVaultOverlayClient() ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
            document.querySelector("#modalRoot .tp-overlay-backdrop")
          );
          if (hasTrappedDialogOverlay) {
            invalidateSpatialVisibleFocusablesCache();
            const tabNodes = getVisibleFocusables();
            if (tabNodes.length > 0) {
              ev.preventDefault();
              ev.stopPropagation();
              let curIdx = activeEl ? tabNodes.indexOf(activeEl) : -1;
              if (curIdx === -1 && currentSpatialEl) curIdx = tabNodes.indexOf(currentSpatialEl);
              const nextIdx = curIdx === -1
                ? (ev.shiftKey ? tabNodes.length - 1 : 0)
                : (curIdx + (ev.shiftKey ? -1 : 1) + tabNodes.length) % tabNodes.length;
              const nextEl = tabNodes[nextIdx];
              if (nextEl) {
                jumpSpatialFocus(nextEl, true, ev.shiftKey ? "left" : "right");
                if (typeof nextEl.focus === "function") {
                  try { nextEl.focus({ preventScroll: true }); } catch (_tabFocusErr) {}
                }
              }
              return;
            }
          }
        }

        // Direkte Zahlentasten 1–4 in der Einstellungs-Ansicht zum blitzschnellen Tab-Wechsel
        if (
          !isTypingInInput &&
          !isLeftSidebarTopForKeys &&
          !isRightSidebarTopForKeys &&
          !isGenreOverlayTopForKeys &&
          !ev.ctrlKey && !ev.metaKey && !ev.altKey &&
          state.currentView === "settings" &&
          !getTopTpVaultOverlayClient() &&
          !(typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) &&
          !document.getElementById("modalRoot")?.firstElementChild &&
          !document.getElementById("customDialogRoot")?.firstElementChild &&
          !document.getElementById("subModalOverlayRoot")?.firstElementChild &&
          !document.getElementById("lightboxRoot")?.firstElementChild &&
          !document.getElementById("personSpotlightOverlayRoot")?.firstElementChild &&
          (ev.key === "1" || ev.key === "2" || ev.key === "3" || ev.key === "4")
        ) {
          const settingsTabOrder = ["general", "delivery", "shortcuts", "all"];
          const chosenTab = settingsTabOrder[Number(ev.key) - 1];
          if (chosenTab && typeof switchSettingsSectionTabClient === "function") {
            ev.preventDefault();
            ev.stopPropagation();
            switchSettingsSectionTabClient(chosenTab, true);
            return;
          }
        }

        // Fire TV / Smart-TV Fernbedienung & Tastatur Schnell-Tasten: Rewind/FastForward, Play/Pause, Menü, PageUp/PageDown, Home/End & Leertaste auf Cover (KEINE Buchstaben-Shortcuts!)
        if (!isTypingInInput) {
          const isPageJumpOpenForKeys = Boolean(document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop"));
          const isBlockingTopOverlayForGlobalKeys = Boolean(
            getTopTpVaultOverlayClient() ||
            (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
          );
          if (ev.key === "PageDown" || ev.key === "ChannelDown" || isMediaFastForwardKeyClient(ev)) {
            if (isBlockingTopOverlayForGlobalKeys && !isPageJumpOpenForKeys) return;
            ev.preventDefault();
            ev.stopPropagation();
            handleTvQuickPageOrBlockStepClient(1);
            return;
          }
          if (ev.key === "PageUp" || ev.key === "ChannelUp" || isMediaRewindKeyClient(ev)) {
            if (isBlockingTopOverlayForGlobalKeys && !isPageJumpOpenForKeys) return;
            ev.preventDefault();
            ev.stopPropagation();
            handleTvQuickPageOrBlockStepClient(-1);
            return;
          }
          if (ev.key === "Home") {
            if (isBlockingTopOverlayForGlobalKeys) {
              const overlayNodes = getVisibleFocusables();
              if (overlayNodes.length > 0) {
                ev.preventDefault();
                jumpSpatialFocus(overlayNodes[0], true, "up");
              }
              return;
            }
            ev.preventDefault();
            const openDetailBdHome = document.querySelector("#modalRoot .modal-backdrop");
            if (openDetailBdHome) {
              const detailStageHome = document.getElementById("detailHeroStageEl");
              if (detailStageHome && detailStageHome.classList.contains("is-trailer-foreground-mode")) {
                if (typeof wakeDetailCinemaDockClient === "function") wakeDetailCinemaDockClient();
                return;
              }
              const isCurtainClosedHome = Boolean(typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient());
              const alreadyOnOpenStage = Boolean(
                !isCurtainClosedHome &&
                detailStageHome &&
                currentSpatialEl &&
                detailStageHome.contains(currentSpatialEl) &&
                !(currentSpatialEl.closest && currentSpatialEl.closest("#detailDeliveryPopoverMount, #modalMoreActionsBox, #modalPosterPickerBox, #modalRemapMediaBox"))
              );
              if (typeof closeOpenDetailSubPanelClient === "function") closeOpenDetailSubPanelClient();
              // Stufe 2: Bereits oben auf der Detail-Bühne -> 2× Home springt direkt in die Kopfzeile zur Suche!
              if (alreadyOnOpenStage) {
                const searchOrHeaderTarget = [
                  document.getElementById("searchInput"),
                  document.getElementById("mobileSearchExpandBtn"),
                  document.getElementById("topBarBackBtn")
                ].find(el => isSpatialElTrulyVisibleClient(el)) || null;
                if (searchOrHeaderTarget) {
                  jumpSpatialFocus(searchOrHeaderTarget, false, "up");
                  if (searchOrHeaderTarget.id === "searchInput") {
                    try { searchOrHeaderTarget.focus({ preventScroll: true }); } catch (_shErr) {}
                  }
                  if (typeof showHudToast === "function") showHudToast("🔍 Kopfzeile & Suche");
                  return;
                }
              }
              // Stufe 1: Aus beliebiger Tiefe sofort hoch zur Detail-Bühne
              if (typeof setDetailCurtainZoneClient === "function") {
                setDetailCurtainZoneClient(false);
              }
              openDetailBdHome.scrollTo({ top: 0, behavior: getSpatialScrollBehaviorClient() });
              invalidateSpatialTickRectCache();
              const stageTopTarget = [
                openDetailBdHome.querySelector("#detailPrimaryPlayBtn"),
                openDetailBdHome.querySelector("#detailTrailerBtn"),
                openDetailBdHome.querySelector("#modalWishlistBtn"),
                openDetailBdHome.querySelector(".detail-btn-play-white"),
                openDetailBdHome.querySelector(".detail-btn-glass"),
                document.getElementById("topBarBackBtn")
              ].find(el => el && isSpatialElTrulyVisibleClient(el)) || null;
              if (stageTopTarget) jumpSpatialFocus(stageTopTarget, false, "up");
              return;
            }
            const heroStageHome = document.getElementById("heroStageEl");
            if (heroStageHome && heroStageHome.classList.contains("is-trailer-foreground-mode")) {
              if (typeof wakeHeroCinemaDockClient === "function") wakeHeroCinemaDockClient();
              return;
            }
            tvElevatorJumpClient("top", false);
            return;
          }
          if (ev.key === "End") {
            if (isBlockingTopOverlayForGlobalKeys) {
              const overlayNodes = getVisibleFocusables();
              if (overlayNodes.length > 0) {
                ev.preventDefault();
                jumpSpatialFocus(overlayNodes[overlayNodes.length - 1], true, "down");
              }
              return;
            }
            ev.preventDefault();
            const openDetailBdEnd = document.querySelector("#modalRoot .modal-backdrop");
            if (openDetailBdEnd) {
              const detailStageEnd = document.getElementById("detailHeroStageEl");
              if (detailStageEnd && detailStageEnd.classList.contains("is-trailer-foreground-mode")) {
                if (typeof wakeDetailCinemaDockClient === "function") wakeDetailCinemaDockClient();
                return;
              }
              if (typeof window._triggerDetailBelowFoldNowClient === "function") {
                window._triggerDetailBelowFoldNowClient();
              }
              if (typeof setDetailCurtainZoneClient === "function") {
                setDetailCurtainZoneClient(true);
              }
              invalidateSpatialTickRectCache();
              const detailBodyEnd = document.getElementById("detailContentBodyEl");
              const endCands = detailBodyEnd
                ? Array.from(detailBodyEnd.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
                    if (!isSpatialElTrulyVisibleClient(el)) return false;
                    const cl = el.classList;
                    if (cl && cl.contains("detail-info-focus-box")) {
                      if (el.getAttribute("data-focus-group-active") === "1") return false;
                      if (!el.querySelector(".detail-credit-pill")) return false;
                    }
                    if (el.closest) {
                      if (el.closest(".detail-credits-drawer-panel[hidden], #detailStickyMiniHeader, .detail-sticky-mini-header, .detail-cinema-player-dock")) return false;
                      const hostBox = el.closest(".detail-info-focus-box");
                      if (hostBox && hostBox !== el && hostBox.getAttribute("data-focus-group-active") !== "1") return false;
                    }
                    return true;
                  })
                : [];
              if (endCands.length > 0) {
                jumpSpatialFocus(endCands[endCands.length - 1], true, "down");
              } else {
                openDetailBdEnd.scrollTo({ top: openDetailBdEnd.scrollHeight, behavior: getSpatialScrollBehaviorClient() });
              }
              return;
            }
            const heroStageEnd = document.getElementById("heroStageEl");
            if (heroStageEnd && heroStageEnd.classList.contains("is-trailer-foreground-mode")) {
              if (typeof wakeHeroCinemaDockClient === "function") wakeHeroCinemaDockClient();
              return;
            }
            tvElevatorJumpClient("bottom", false);
            return;
          }
          if (isMediaPlayPauseKeyClient(ev) && isCatalogCardDirectlyActiveClient()) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              triggerCardTrailerByElClient(currentSpatialEl, ev);
            }
            return;
          }
          if (isRemoteMenuKeyClient(ev) && isCatalogCardDirectlyActiveClient()) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              triggerCardWishlistByElClient(currentSpatialEl, ev);
            }
            return;
          }
          if (ev.key === "BrowserSearch" && !isBlockingTopOverlayForGlobalKeys) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              if (typeof focusSearchWithoutScrollClient === "function") {
                focusSearchWithoutScrollClient(ev);
              } else {
                const sEl = document.getElementById("searchInput");
                if (sEl) {
                  setSpatialFocus(sEl, false);
                  sEl.focus();
                }
              }
            }
            return;
          }
          if (ev.key === "Bookmark" && !isBlockingTopOverlayForGlobalKeys) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              if (isCatalogCardDirectlyActiveClient()) {
                triggerCardWishlistByElClient(currentSpatialEl, ev);
              } else {
                const modalWlBtn = document.getElementById("modalWishlistBtn");
                if (modalWlBtn && document.getElementById("modalRoot")?.firstElementChild) {
                  modalWlBtn.click();
                } else if (typeof toggleRightMenuSubPanelClient === "function") {
                  toggleRightMenuSubPanelClient("wishlist");
                } else if (typeof loadWishlist === "function") {
                  loadWishlist("root");
                }
              }
            }
            return;
          }
          if (ev.key === "Info" && !isBlockingTopOverlayForGlobalKeys) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              if (isCatalogCardDirectlyActiveClient() && currentSpatialEl) {
                currentSpatialEl.click();
              } else if (isHeroSliderBlockingCardBarClient()) {
                const heroDetBtn = document.getElementById("heroBtnDetails");
                if (heroDetBtn) heroDetBtn.click();
              } else if (document.getElementById("modalRoot")?.firstElementChild) {
                const moreBtn = document.getElementById("modalMoreActionsBtn") || document.getElementById("detailPrimaryPlayBtn");
                if (moreBtn) moreBtn.click();
              }
            }
            return;
          }
          if (ev.key === "Guide" && !isBlockingTopOverlayForGlobalKeys) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat && typeof toggleFilterSidebar === "function") {
              toggleFilterSidebar();
            }
            return;
          }
          const isSpaceKey = ev.code === "Space" || ev.key === " ";
          if (isSpaceKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey && isCatalogCardDirectlyActiveClient()) {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) {
              triggerCardTrailerByElClient(currentSpatialEl, ev);
            }
            return;
          }
        }

        // Größenanpassung per + und - auf der Tastatur (sofern man nicht in einem Textfeld tippt)
        if (!isTypingInInput && (ev.key === "+" || ev.key === "=" || ev.code === "NumpadAdd")) {
          ev.preventDefault();
          adjustOverallScaleStep(5);
          return;
        }
        if (!isTypingInInput && (ev.key === "-" || ev.key === "_" || ev.code === "NumpadSubtract")) {
          ev.preventDefault();
          adjustOverallScaleStep(-5);
          return;
        }

        // Nahtlose Pfeiltasten-Navigation auch aus Eingabefeldern & für Android TV / Fire TV Hardware-D-Pad-Keycodes (21/22)
        if (ev.key === "ArrowRight" || ev.key === "Right" || ev.keyCode === 39 || ev.keyCode === 22) {
          resetVerticalTurboStreakClient();
          if (currentSpatialEl && currentSpatialEl.id === "pageJumpRangeSlider" && typeof adjustPageJumpModalValueClient === "function") {
            ev.preventDefault();
            adjustPageJumpModalValueClient(ev.shiftKey ? 5 : 1);
            return;
          }
          const hasOverlayAboveModalRight = Boolean(
            getTopTpVaultOverlayClient() ||
            (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
          );
          const modalOpen = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          if (modalOpen && !hasOverlayAboveModalRight && !state.sidebarOpen && ev.shiftKey && !isTypingInInput) {
            cancelModalArrowHold();
            const nextBtn = document.getElementById("modalAdjNextBtn");
            if (nextBtn) { ev.preventDefault(); nextBtn.click(); return; }
          }
          const isSingleLineInputFocused = Boolean(isTypingInInput && activeTag === "INPUT");
          if (isSearchInpFocused || isSingleLineInputFocused) {
            const valLen = (activeEl.value || "").length;
            let atEnd = valLen === 0;
            if (!atEnd) {
              try {
                if (activeEl.selectionEnd !== null && activeEl.selectionEnd !== undefined) {
                  atEnd = activeEl.selectionEnd === valLen;
                }
              } catch (_selErr) {}
            }
            if (!atEnd) return;
            if (currentSpatialEl !== activeEl) setSpatialFocus(activeEl, false);
            activeEl.blur();
          } else if (isTypingInInput) {
            return;
          } else if (activeTag === "SELECT") {
            activeEl.blur();
          }
          ev.preventDefault();
          if (modalOpen && modalHoldNavEnabled && !isTypingInInput && canStartModalEdgeArrowHoldClient("right")) {
            const adjNext = getAdjacentDetailItem(1);
            if (adjNext) {
              if (!ev.repeat && modalHoldActiveKey !== "ArrowRight") {
                startModalArrowHold("ArrowRight", 1, adjNext);
              }
              return;
            }
          }
          cancelModalArrowHold();
          moveSpatialFocus("right", false, Boolean(ev.repeat));
          return;
        }
        if (ev.key === "ArrowLeft" || ev.key === "Left" || ev.keyCode === 37 || ev.keyCode === 21) {
          resetVerticalTurboStreakClient();
          if (currentSpatialEl && currentSpatialEl.id === "pageJumpRangeSlider" && typeof adjustPageJumpModalValueClient === "function") {
            ev.preventDefault();
            adjustPageJumpModalValueClient(ev.shiftKey ? -5 : -1);
            return;
          }
          const hasOverlayAboveModalLeft = Boolean(
            getTopTpVaultOverlayClient() ||
            (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild
          );
          const modalOpen = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          if (modalOpen && !hasOverlayAboveModalLeft && !state.sidebarOpen && ev.shiftKey && !isTypingInInput) {
            cancelModalArrowHold();
            const prevBtn = document.getElementById("modalAdjPrevBtn");
            if (prevBtn) { ev.preventDefault(); prevBtn.click(); return; }
          }
          const isSingleLineInputFocusedLeft = Boolean(isTypingInInput && activeTag === "INPUT");
          if (isSearchInpFocused || isSingleLineInputFocusedLeft) {
            const valLen = (activeEl.value || "").length;
            let atStart = valLen === 0;
            if (!atStart) {
              try {
                if (activeEl.selectionStart !== null && activeEl.selectionStart !== undefined) {
                  atStart = activeEl.selectionStart === 0;
                }
              } catch (_selErr) {}
            }
            if (!atStart) return;
            if (currentSpatialEl !== activeEl) setSpatialFocus(activeEl, false);
            activeEl.blur();
          } else if (isTypingInInput) {
            return;
          } else if (activeTag === "SELECT") {
            activeEl.blur();
          }
          ev.preventDefault();
          if (modalOpen && modalHoldNavEnabled && !isTypingInInput && canStartModalEdgeArrowHoldClient("left")) {
            const adjPrev = getAdjacentDetailItem(-1);
            if (adjPrev) {
              if (!ev.repeat && modalHoldActiveKey !== "ArrowLeft") {
                startModalArrowHold("ArrowLeft", -1, adjPrev);
              }
              return;
            }
          }
          cancelModalArrowHold();
          moveSpatialFocus("left", false, Boolean(ev.repeat));
          return;
        }
        if (ev.key === "ArrowDown" || ev.key === "Down" || ev.keyCode === 40 || ev.keyCode === 20) {
          cancelModalArrowHold();
          window._tpSearchHoldUpWaitKeyUp = false;
          const nowDownTs = Date.now();
          const isEffectiveDownRepeat = Boolean(
            ev.repeat ||
            (verticalPhysicalKeyDownDir === "down" && (nowDownTs - verticalPhysicalLastKeyDownAt) < 320) ||
            (verticalTurboDir === "down" && (verticalHoldTimer || verticalTurboExpressDone))
          );
          verticalPhysicalKeyDownDir = "down";
          verticalPhysicalLastKeyDownAt = nowDownTs;
          if (isEffectiveDownRepeat && verticalTurboDir === "down" && (verticalHoldTimer || verticalTurboExpressDone)) {
            ev.preventDefault();
            return;
          }
          const acOpen = Boolean(document.getElementById("searchAutocompleteBox")?.classList.contains("open"));
          if (isSearchInpFocused && acOpen && typeof onSearchInputKeyDownClient === "function") {
            onSearchInputKeyDownClient(ev, activeEl);
            return;
          }
          if (isTypingInInput && activeTag !== "INPUT") {
            return;
          }
          ev.preventDefault();
          const isSingleLineInputFocusedDown = Boolean(isTypingInInput && activeTag === "INPUT");
          if ((isSearchInpFocused && !acOpen) || isSingleLineInputFocusedDown) {
            if (currentSpatialEl !== activeEl) setSpatialFocus(activeEl, false);
            activeEl.blur();
          } else if (activeTag === "SELECT") {
            activeEl.blur();
          }
          handleVerticalDirectionStepWithTurboClient("down", isEffectiveDownRepeat);
          return;
        }
        const isArrowUpKeyEv = (ev.key === "ArrowUp" || ev.key === "Up" || ev.keyCode === 38 || ev.keyCode === 19);
        if (isArrowUpKeyEv) {
          cancelModalArrowHold();
          const nowUpTs = Date.now();
          // Veraltete Halte-Sperre (z. B. verpasstes keyup im Laptop-/iFrame-Fokuswechsel) nach 650ms Pause automatisch freigeben
          if (
            window._tpSearchHoldUpWaitKeyUp &&
            !ev.repeat &&
            verticalPhysicalLastKeyDownAt > 0 &&
            (nowUpTs - verticalPhysicalLastKeyDownAt) > 650
          ) {
            resetVerticalTurboStreakClient();
          }
          const isEffectiveUpRepeat = Boolean(
            ev.repeat ||
            window._tpSearchHoldUpWaitKeyUp ||
            (verticalPhysicalKeyDownDir === "up" && (nowUpTs - verticalPhysicalLastKeyDownAt) < 320) ||
            (verticalTurboDir === "up" && (verticalHoldTimer || verticalTurboExpressDone))
          );
          verticalPhysicalKeyDownDir = "up";
          verticalPhysicalLastKeyDownAt = nowUpTs;
          if (
            window._tpSearchHoldUpWaitKeyUp ||
            (isEffectiveUpRepeat && verticalTurboDir === "up" && (verticalHoldTimer || verticalTurboExpressDone))
          ) {
            ev.preventDefault();
            return;
          }
          const acOpen = Boolean(document.getElementById("searchAutocompleteBox")?.classList.contains("open"));
          if (isSearchInpFocused && acOpen && typeof onSearchInputKeyDownClient === "function") {
            onSearchInputKeyDownClient(ev, activeEl);
            return;
          }
          const genreDdOpenUp = Boolean(document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open"));
          const isSpatialOnSearch = Boolean(
            !genreDdOpenUp && (
              isSearchInpFocused ||
              (currentSpatialEl && (currentSpatialEl.id === "searchInput" || (currentSpatialEl.closest && currentSpatialEl.closest("#topUnifiedBar .search-bar"))))
            )
          );
          if (isSpatialOnSearch && !acOpen && typeof handleSearchArrowUpRandomClient === "function") {
            ev.preventDefault();
            if (!isEffectiveUpRepeat && !ev._tpArrowUpHandled) {
              ev._tpArrowUpHandled = true;
              handleSearchArrowUpRandomClient(isSearchInpFocused ? activeEl : document.getElementById("searchInput"));
            }
            return;
          }
          if (isTypingInInput && activeTag !== "INPUT") {
            return;
          }
          ev.preventDefault();
          const isSingleLineInputFocusedUp = Boolean(isTypingInInput && activeTag === "INPUT");
          if ((isSearchInpFocused && !acOpen) || isSingleLineInputFocusedUp) {
            if (currentSpatialEl !== activeEl) setSpatialFocus(activeEl, false);
            activeEl.blur();
          } else if (activeTag === "SELECT") {
            activeEl.blur();
          }
          handleVerticalDirectionStepWithTurboClient("up", isEffectiveUpRepeat);
          return;
        }

        // In Filter-Inputs des rechten Menüs beendet Enter/OK sauber die Texteingabe, damit D-Pad/Pfeiltasten direkt wieder navigieren!
        if (
          isConfirmSelectKeyClient(ev) &&
          isTypingInInput &&
          activeEl &&
          activeEl.closest &&
          activeEl.closest("#rightMenuSubPanel")
        ) {
          ev.preventDefault();
          if (!ev.repeat) {
            activeEl.blur();
            setSpatialFocus(activeEl, false);
          }
          return;
        }

        // Enter / Fire TV OK: Auf einem Film-Cover öffnet kurzes Drücken direkt Details; Gedrückthalten (>= 380ms) oder Shift+Enter schaltet die Merkliste um!
        if (isConfirmSelectKeyClient(ev) && !isTypingInInput && currentSpatialEl) {
          cancelModalArrowHold();
          resetVerticalTurboStreakClient();
          ev.preventDefault();
          if (currentSpatialEl.id === "pageJumpNumberInput") {
            currentSpatialEl.focus();
            if (typeof currentSpatialEl.select === "function") currentSpatialEl.select();
            return;
          }
          if (currentSpatialEl.classList && currentSpatialEl.classList.contains("card")) {
            if (ev.shiftKey) {
              if (!ev.repeat) {
                cancelCardEnterHold();
                triggerCardWishlistByElClient(currentSpatialEl, ev);
              }
              return;
            }
            if (!ev.repeat && cardEnterHoldTarget !== currentSpatialEl) {
              cancelCardEnterHold();
              cardEnterHoldTarget = currentSpatialEl;
              cardEnterHoldTriggered = false;
              cardEnterHoldTarget.classList.add("is-enter-holding");
              cardEnterHoldTimer = setTimeout(() => {
                cardEnterHoldTimer = null;
                cardEnterHoldTriggered = true;
                const target = cardEnterHoldTarget;
                if (target && target.classList) target.classList.remove("is-enter-holding");
                cardEnterHoldTarget = null;
                if (target && currentSpatialEl === target) {
                  clearCardSubnavState(null);
                  triggerCardWishlistByElClient(target, null);
                }
              }, CARD_ENTER_HOLD_MS);
            }
            return;
          }
          if (!ev.repeat) {
            handleSpatialConfirmAction();
          }
          return;
        }

        // Type-to-Search: Sobald auf der Tastatur ein Buchstabe/Zahl getippt wird, startet automatisch die Suche!
        if (!isTypingInInput && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.length === 1 && /[a-zA-Z0-9äöüÄÖÜß]/.test(ev.key)) {
          const modalOpen = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          const dialogOpen = Boolean(document.getElementById("customDialogRoot")?.firstElementChild);
          const subModalOpen = Boolean(document.getElementById("subModalOverlayRoot")?.firstElementChild);
          const pageJumpOpen = Boolean(document.getElementById("pageJumpModalRoot")?.firstElementChild);
          const lightboxOpen = Boolean(document.getElementById("lightboxRoot")?.firstElementChild);
          const spotlightOpen = Boolean(document.getElementById("personSpotlightOverlayRoot")?.firstElementChild);
          const vaultOverlayOpen = Boolean(getTopTpVaultOverlayClient());
          const manual900mOpen = Boolean(isManualNoTmdbModalOpenClient());
          const fgCinemaOpen = Boolean(getActiveForegroundCinemaContextClient());
          const elevForType = document.getElementById("tvQuickJumpElevator");
          const rmOpen = Boolean(
            elevForType &&
            !elevForType.classList.contains("is-dismissed") &&
            (elevForType.classList.contains("has-subpanel") || elevForType.classList.contains("is-visible") || elevForType.classList.contains("is-hover-expanded"))
          );
          const genreOverlayOpenType = Boolean(document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open"));
          if (
            !modalOpen &&
            !dialogOpen &&
            !subModalOpen &&
            !pageJumpOpen &&
            !lightboxOpen &&
            !spotlightOpen &&
            !vaultOverlayOpen &&
            !manual900mOpen &&
            !fgCinemaOpen &&
            !rmOpen &&
            !state.sidebarOpen &&
            !genreOverlayOpenType
          ) {
            const sInp = document.getElementById("searchInput");
            if (sInp) {
              setSpatialFocus(sInp, false);
              onSearchInputFocus();
              sInp.focus();
            }
          }
        }
      });

      function toggleKeyboardNavigationHelpOverlayClient() {
        const existingHelp = document.getElementById("tpKeyboardHelpModal");
        if (existingHelp) {
          if (typeof closeSubModalOverlayClient === "function") {
            closeSubModalOverlayClient();
          } else {
            const subRoot = document.getElementById("subModalOverlayRoot");
            if (subRoot) tpClearElClient(subRoot);
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
          }
          return;
        }
        let root = typeof ensureSubModalMountClient === "function"
          ? ensureSubModalMountClient()
          : document.getElementById("subModalOverlayRoot");
        if (!root && document.body) {
          root = document.createElement("div");
          root.id = "subModalOverlayRoot";
          document.body.appendChild(root);
        }
        if (!root) return;
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        tpMountSafeTemplateClient(root, '<div id="tpKeyboardHelpModal" class="tp-kb-help-backdrop" onclick="if(event.target===this){closeSubModalOverlayClient();}">' +
            '<div class="tp-kb-help-card" role="dialog" aria-modal="true" aria-labelledby="tpKbHelpTitle">' +
              '<div class="tp-kb-help-header">' +
                '<div class="tp-kb-help-title-wrap">' +
                  '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M9 13h6"/></svg>' +
                  '<h3 id="tpKbHelpTitle" class="tp-kb-help-title">Steuerung & Navigation</h3>' +
                '</div>' +
                '<button type="button" id="tpKeyboardHelpCloseBtn" class="btn close-slate tp-close-btn tp-kb-help-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc / ?)" aria-label="Schließen"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
              '</div>' +
              '<div class="tp-kb-help-grid">' +
                '<div class="tp-kb-help-section">' +
                  '<div class="tp-kb-help-sec-title">Tastatur & Schnellsuche</div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>A–Z</kbd> <kbd>0–9</kbd></span><span class="tp-kb-desc">Einfach losschreiben → direkt in die Suche & Vorschläge öffnen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Esc</kbd></span><span class="tp-kb-desc">In der Suche: Suchfeld sofort leeren & schließen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>2× ↑</kbd></span><span class="tp-kb-desc">Im Suchfeld: Gefilterten Zufalls-Titel im oberen Geheimfach ziehen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>↑↓←→</kbd> <kbd>Enter</kbd></span><span class="tp-kb-desc">Frei durch Katalog, Filter, Slider & Episoden navigieren</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Leertaste</kbd></span><span class="tp-kb-desc">Auf Cover: Direkt Trailer starten</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Enter halten</kbd></span><span class="tp-kb-desc">Auf Cover: Zur Merkliste hinzufügen / entfernen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>+</kbd> / <kbd>-</kbd></span><span class="tp-kb-desc">Katalog- & Cover-Größe stufenlos anpassen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>?</kbd></span><span class="tp-kb-desc">Außerhalb der Suche: Diese Übersicht öffnen / schließen</span></div>' +
                '</div>' +
                '<div class="tp-kb-help-section">' +
                  '<div class="tp-kb-help-sec-title">Smart-TV Remote & Gamepad</div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Steuerkreuz</kbd></span><span class="tp-kb-desc">Am linken/rechten Rand: Filter-Sidebar & Schnellmenü öffnen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>OK</kbd> / <kbd>A</kbd> / <kbd>✕</kbd></span><span class="tp-kb-desc">Titel öffnen · Gedrückt halten auf Cover: Merkliste</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>⏯</kbd> / <kbd>X</kbd> / <kbd>□</kbd></span><span class="tp-kb-desc">Direkt Trailer abspielen bzw. Merkliste umschalten</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Zurück</kbd> / <kbd>B</kbd> / <kbd>○</kbd></span><span class="tp-kb-desc">Schritt zurück / Detailansicht oder Player schließen</span></div>' +
                  '<div class="tp-kb-help-sec-title" style="margin-top:8px">Touch & Smartphone</div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Nach unten ziehen</kbd></span><span class="tp-kb-desc">Am oberen Seitenrand: Geheimfach für Zufalls-Titel öffnen</span></div>' +
                  '<div class="tp-kb-help-row"><span class="tp-kb-keys"><kbd>Schütteln</kbd></span><span class="tp-kb-desc">Gefilterten Zufalls-Titel ziehen (im Menü schaltbar)</span></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>');
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const closeBtn = document.getElementById("tpKeyboardHelpCloseBtn");
        if (closeBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          setTimeout(() => {
            if (closeBtn.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(closeBtn, false);
            }
          }, 15);
        }
      }
      window.toggleKeyboardNavigationHelpOverlayClient = toggleKeyboardNavigationHelpOverlayClient;

      // Gamepad / Controller Polling (Auto-Erkennung PlayStation DualSense/DualShock vs. Xbox / Android TV Gamepad)
      // Inkl. L2/R2 Seiten-/Block-Sprung (umschaltbar auf Zoom), Turbo-D-Pad, R3 100%-Zoom-Reset, Rechtem Stick 60fps Scrollen, X/□ Speichern, Y/△ Suche!
      let lastGamepadStepAt = 0;
      let lastGamepadZoomAt = 0;
      let lastGamepadActivityAt = 0;
      let activeControllerBrand = "";
      let gamepadVerticalHeld = false;
      let gamepadBtnAPrevPressed = false;
      let gamepadBtnADownAt = 0;
      let gamepadBtnACardEl = null;
      let gamepadBtnAHoldFired = false;

      function isPlayStationControllerClient(gpId) {
        const s = String(gpId || "").toLowerCase();
        return s.includes("dualsense") || s.includes("dualshock") || s.includes("playstation") || s.includes("sony") || s.includes("054c") || s.includes("wireless controller");
      }

      function syncControllerHudBarClient(gp) {
        const hud = document.getElementById("controllerHudBar");
        if (!hud) return;
        const isPs = isPlayStationControllerClient(gp?.id || "");
        activeInputProfile = isPs ? "gamepad-ps" : "gamepad-xbox";
        const activeCinemaCtx = getActiveForegroundCinemaContextClient();
        if (activeCinemaCtx) {
          const brandKey = (isPs ? "ps_cinema_" : "xbox_cinema_") + (activeCinemaCtx.isEnded ? "end" : "play");
          if (activeControllerBrand !== brandKey || !hud.childNodes.length) {
            activeControllerBrand = brandKey;
            if (isPs) {
              tpMountSafeTemplateClient(hud, '<span class="hud-item"><kbd>✕</kbd> ' + (activeCinemaCtx.isEnded ? 'Auswahl' : 'Auswahl/Pause') + '</span>' +
                '<span class="hud-item"><kbd>○</kbd> Schließen</span>' +
                '<span class="hud-item"><kbd>□</kbd> Untertitel</span>' +
                '<span class="hud-item"><kbd>△</kbd> Ton</span>' +
                '<span class="hud-item"><kbd>L1</kbd><kbd>R1</kbd> ' + (activeCinemaCtx.isEnded ? '◀/▶' : '±10s') + '</span>' +
                '<span class="hud-item"><kbd>L2</kbd><kbd>R2</kbd> Lautstärke</span>' +
                '<span class="hud-item"><kbd>R3</kbd> 0:00</span>');
            } else {
              tpMountSafeTemplateClient(hud, '<span class="hud-item"><kbd>A</kbd> ' + (activeCinemaCtx.isEnded ? 'Auswahl' : 'Auswahl/Pause') + '</span>' +
                '<span class="hud-item"><kbd>B</kbd> Schließen</span>' +
                '<span class="hud-item"><kbd>X</kbd> Untertitel</span>' +
                '<span class="hud-item"><kbd>Y</kbd> Ton</span>' +
                '<span class="hud-item"><kbd>LB</kbd><kbd>RB</kbd> ' + (activeCinemaCtx.isEnded ? '◀/▶' : '±10s') + '</span>' +
                '<span class="hud-item"><kbd>LT</kbd><kbd>RT</kbd> Lautstärke</span>' +
                '<span class="hud-item"><kbd>R3</kbd> 0:00</span>');
            }
          }
          hud.classList.add("visible");
          return;
        }
        // Wenn die ruhige Katalog-Fokus-Info-Zeile für ein Cover aktiv ist, übernimmt sie die Controller-Hinweise ohne Überlappung!
        if (isCatalogCardDirectlyActiveClient()) {
          syncCatalogFocusInfoBarClient();
          hud.classList.remove("visible");
          return;
        }
        const modeLabel = controllerL2R2Mode === "zoom" ? "Zoom" : "Seite/Sprung";
        const brandKey = (isPs ? "ps_" : "xbox_") + controllerL2R2Mode;
        if (activeControllerBrand !== brandKey || !hud.childNodes.length) {
          activeControllerBrand = brandKey;
          if (isPs) {
            tpMountSafeTemplateClient(hud, '<span class="hud-item"><kbd>✕</kbd> Auswahl</span>' +
              '<span class="hud-item"><kbd>○</kbd> Zurück</span>' +
              '<span class="hud-item"><kbd>□</kbd> Speichern</span>' +
              '<span class="hud-item"><kbd>△</kbd> Suche</span>' +
              '<span class="hud-item"><kbd>L1</kbd><kbd>R1</kbd> ◀/▶</span>' +
              '<span class="hud-item" style="cursor:pointer;pointer-events:auto" onclick="toggleControllerTriggerModeClient()" title="Klicken zum Umschalten zwischen Seiten-Sprung und Live-Zoom"><kbd>L2</kbd><kbd>R2</kbd> ' + modeLabel + '</span>' +
              '<span class="hud-item"><kbd>R3</kbd> 100%</span>');
          } else {
            tpMountSafeTemplateClient(hud, '<span class="hud-item"><kbd>A</kbd> Auswahl</span>' +
              '<span class="hud-item"><kbd>B</kbd> Zurück</span>' +
              '<span class="hud-item"><kbd>X</kbd> Speichern</span>' +
              '<span class="hud-item"><kbd>Y</kbd> Suche</span>' +
              '<span class="hud-item"><kbd>LB</kbd><kbd>RB</kbd> ◀/▶</span>' +
              '<span class="hud-item" style="cursor:pointer;pointer-events:auto" onclick="toggleControllerTriggerModeClient()" title="Klicken zum Umschalten zwischen Seiten-Sprung und Live-Zoom"><kbd>LT</kbd><kbd>RT</kbd> ' + modeLabel + '</span>' +
              '<span class="hud-item"><kbd>R3</kbd> 100%</span>');
          }
        }
        hud.classList.add("visible");
      }

      let gamepadPollRafId = 0;
      let gamepadPollActive = false;

      function hasConnectedGamepadClient() {
        try {
          if (!navigator.getGamepads) return false;
          const pads = navigator.getGamepads();
          if (!pads) return false;
          for (let i = 0; i < pads.length; i++) {
            if (pads[i] && pads[i].connected !== false) return true;
          }
        } catch (_e) {}
        return false;
      }

      function stopGamepadPollLoopClient() {
        gamepadPollActive = false;
        if (gamepadPollRafId) {
          cancelAnimationFrame(gamepadPollRafId);
          gamepadPollRafId = 0;
        }
        const hud = document.getElementById("controllerHudBar");
        if (hud) hud.classList.remove("visible");
      }

      function startGamepadPollLoopClient() {
        if (gamepadPollActive || document.hidden) return;
        gamepadPollActive = true;
        gamepadPollRafId = requestAnimationFrame(pollGamepadNavigation);
      }

      function pollGamepadNavigation() {
        gamepadPollRafId = 0;
        if (!gamepadPollActive || document.hidden) {
          gamepadPollActive = false;
          return;
        }
        try {
          const pads = navigator.getGamepads ? navigator.getGamepads() : [];
          const gp = pads && (pads[0] || pads[1] || pads[2] || pads[3]);
          if (!gp || gp.connected === false) {
            stopGamepadPollLoopClient();
            return;
          }
          if (gp) {
            const now = Date.now();
            const axX = gp.axes?.[0] || 0;
            const axY = gp.axes?.[1] || 0;
            const rightStickX = gp.axes?.[2] || 0;
            const rightStickY = gp.axes?.[3] || 0;
            const activeCinemaCtx = getActiveForegroundCinemaContextClient();

            // Isolierte Trailer-Player Controller-Steuerung (inkl. Pause-Menü & Endcard) ohne jegliche Überschneidung mit dem Hintergrund!
            if (activeCinemaCtx) {
              const btnL2 = Boolean(gp.buttons?.[6]?.pressed || (gp.buttons?.[6]?.value || 0) > 0.45);
              const btnR2 = Boolean(gp.buttons?.[7]?.pressed || (gp.buttons?.[7]?.value || 0) > 0.45);
              if ((btnL2 || btnR2) && now - lastGamepadZoomAt > 175) {
                lastGamepadZoomAt = now;
                lastGamepadActivityAt = now;
                engageKeyboardNavMode();
                syncControllerHudBarClient(gp);
                wakeActiveCinemaDockClient(activeCinemaCtx);
                const volDelta = btnR2 ? 10 : -10;
                if (activeCinemaCtx.mode === "detail" && typeof adjustDetailCinemaVolumeStepClient === "function") adjustDetailCinemaVolumeStepClient(volDelta);
                else if (activeCinemaCtx.mode === "hero" && typeof adjustHeroCinemaVolumeStepClient === "function") adjustHeroCinemaVolumeStepClient(volDelta);
              }

              if (now - lastGamepadStepAt > 180) {
                const up = Boolean(gp.buttons?.[12]?.pressed || axY < -0.55);
                const down = Boolean(gp.buttons?.[13]?.pressed || axY > 0.55);
                const left = Boolean(gp.buttons?.[14]?.pressed || axX < -0.55);
                const right = Boolean(gp.buttons?.[15]?.pressed || axX > 0.55);
                const btnA = gp.buttons?.[0]?.pressed;
                const btnB = gp.buttons?.[1]?.pressed;
                const btnX = gp.buttons?.[2]?.pressed;
                const btnY = gp.buttons?.[3]?.pressed;
                const btnLB = gp.buttons?.[4]?.pressed;
                const btnRB = gp.buttons?.[5]?.pressed;
                const btnR3 = gp.buttons?.[11]?.pressed;

                if (up || down || left || right || btnA || btnB || btnX || btnY || btnLB || btnRB || btnR3) {
                  lastGamepadActivityAt = now;
                  engageKeyboardNavMode();
                  syncControllerHudBarClient(gp);
                }

                if (up) { navigateCinemaPlayerFocusClient("up", activeCinemaCtx); lastGamepadStepAt = now; }
                else if (down) { navigateCinemaPlayerFocusClient("down", activeCinemaCtx); lastGamepadStepAt = now; }
                else if (left) { navigateCinemaPlayerFocusClient("left", activeCinemaCtx); lastGamepadStepAt = now; }
                else if (right) { navigateCinemaPlayerFocusClient("right", activeCinemaCtx); lastGamepadStepAt = now; }
                else if (btnA) {
                  confirmCinemaPlayerFocusClient(activeCinemaCtx);
                  lastGamepadStepAt = now + 130;
                }
                else if (btnB) {
                  if (activeCinemaCtx.mode === "detail" && typeof exitDetailForegroundTrailerModeClient === "function") exitDetailForegroundTrailerModeClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof exitHeroForegroundTrailerModeClient === "function") exitHeroForegroundTrailerModeClient();
                  lastGamepadStepAt = now + 180;
                }
                else if (btnX) {
                  wakeActiveCinemaDockClient(activeCinemaCtx);
                  if (activeCinemaCtx.mode === "detail" && typeof toggleDetailCinemaSubtitlesClient === "function") toggleDetailCinemaSubtitlesClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof toggleHeroCinemaSubtitlesClient === "function") toggleHeroCinemaSubtitlesClient();
                  lastGamepadStepAt = now + 180;
                }
                else if (btnY) {
                  wakeActiveCinemaDockClient(activeCinemaCtx);
                  if (activeCinemaCtx.mode === "detail" && typeof toggleDetailBackgroundTeaserAudioClient === "function") toggleDetailBackgroundTeaserAudioClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof toggleHeroBackgroundTeaserAudioClient === "function") toggleHeroBackgroundTeaserAudioClient();
                  lastGamepadStepAt = now + 180;
                }
                else if (btnLB || btnRB) {
                  wakeActiveCinemaDockClient(activeCinemaCtx);
                  if (activeCinemaCtx.isEnded) {
                    navigateCinemaPlayerFocusClient(btnRB ? "right" : "left", activeCinemaCtx);
                  } else {
                    const seekSec = btnRB ? 10 : -10;
                    if (activeCinemaCtx.mode === "detail" && typeof seekDetailCinemaRelativeClient === "function") seekDetailCinemaRelativeClient(seekSec);
                    else if (activeCinemaCtx.mode === "hero" && typeof seekHeroCinemaRelativeClient === "function") seekHeroCinemaRelativeClient(seekSec);
                  }
                  lastGamepadStepAt = now + 160;
                }
                else if (btnR3) {
                  wakeActiveCinemaDockClient(activeCinemaCtx);
                  if (activeCinemaCtx.mode === "detail" && typeof restartDetailCinemaTrailerClient === "function") restartDetailCinemaTrailerClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof restartHeroCinemaTrailerClient === "function") restartHeroCinemaTrailerClient();
                  lastGamepadStepAt = now + 220;
                }
              }

              if (lastGamepadActivityAt && now - lastGamepadActivityAt > 8500) {
                const hud = document.getElementById("controllerHudBar");
                if (hud) hud.classList.remove("visible");
              }
              if (gamepadPollActive && !document.hidden) {
                gamepadPollRafId = requestAnimationFrame(pollGamepadNavigation);
              }
              return;
            }

            // Rechter Analog-Stick (axes[2], axes[3]): Butterweiches 60fps Scrollen ohne Fokus-Sprung!
            if (Math.abs(rightStickY) > 0.18 || Math.abs(rightStickX) > 0.22) {
              lastGamepadActivityAt = now;
              syncControllerHudBarClient(gp);
              userScrolledRecently = true;
              const dy = Math.abs(rightStickY) > 0.18 ? (rightStickY * 18) : 0;
              const dx = Math.abs(rightStickX) > 0.22 ? (rightStickX * 16) : 0;
              const hasSbSub = Boolean(state.sidebarOpen && (state.sidebarTab || document.getElementById("filterSidebarDrawer")?.classList.contains("has-subpanel")));
              const subBody = hasSbSub ? (document.querySelector("#sidebarRightSubPanel .sidebar-sub-body") || document.getElementById("sidebarRightSubPanel")) : null;
              const sbBody = state.sidebarOpen ? document.getElementById("sidebarDrawerBody") : null;
              const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
              if (subBody && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#sidebarRightSubPanel")) {
                subBody.scrollTop += dy;
              } else if (sbBody) {
                sbBody.scrollTop += dy;
              } else if (modalBackdrop) {
                if (Math.abs(dx) > Math.abs(dy) * 1.2) {
                  const horizTrack = currentSpatialEl && currentSpatialEl.closest ? currentSpatialEl.closest(".detail-cast-track, .detail-similar-track") : document.querySelector("#modalRoot .detail-cast-track, #modalRoot .detail-similar-track");
                  if (horizTrack) horizTrack.scrollLeft += dx;
                } else {
                  modalBackdrop.scrollTop += dy;
                }
              } else {
                window.scrollBy(0, dy);
              }
            }

            // L2 / LT (buttons[6]) & R2 / RT (buttons[7]): Standardmäßig 5-Zeilen-/Seiten-Blättern (optional umschaltbar auf Live-Zoom)
            const btnL2 = Boolean(gp.buttons?.[6]?.pressed || (gp.buttons?.[6]?.value || 0) > 0.45);
            const btnR2 = Boolean(gp.buttons?.[7]?.pressed || (gp.buttons?.[7]?.value || 0) > 0.45);
            const triggerCooldown = controllerL2R2Mode === "zoom" ? 175 : 260;
            if ((btnL2 || btnR2) && now - lastGamepadZoomAt > triggerCooldown) {
              lastGamepadZoomAt = now;
              lastGamepadActivityAt = now;
              engageKeyboardNavMode();
              syncControllerHudBarClient(gp);
              if (controllerL2R2Mode === "zoom") {
                if (btnR2) adjustOverallScaleStep(5);
                else if (btnL2) adjustOverallScaleStep(-5);
              } else {
                if (btnR2) handleTvQuickPageOrBlockStepClient(1);
                else if (btnL2) handleTvQuickPageOrBlockStepClient(-1);
              }
            }

            const upHeld = Boolean(gp.buttons?.[12]?.pressed || axY < -0.55);
            const downHeld = Boolean(gp.buttons?.[13]?.pressed || axY > 0.55);
            if (!upHeld && !downHeld) {
              if (gamepadVerticalHeld) {
                gamepadVerticalHeld = false;
                if (verticalTurboDir) resetVerticalTurboStreakClient();
              }
            } else {
              gamepadVerticalHeld = true;
            }

            // ✕ / A auf Film-Cover: Kurz drücken = Direkt Details, Gedrückthalten (>= 380ms) = Instant-Trailer!
            const rawBtnA = Boolean(gp.buttons?.[0]?.pressed);
            if (rawBtnA && !gamepadBtnAPrevPressed && isCatalogCardDirectlyActiveClient()) {
              gamepadBtnADownAt = now;
              gamepadBtnACardEl = currentSpatialEl;
              gamepadBtnAHoldFired = false;
              gamepadBtnACardEl.classList.add("is-enter-holding");
              lastGamepadActivityAt = now;
              engageKeyboardNavMode();
              syncControllerHudBarClient(gp);
            } else if (rawBtnA && gamepadBtnACardEl && !gamepadBtnAHoldFired && now - gamepadBtnADownAt >= CARD_ENTER_HOLD_MS) {
              gamepadBtnAHoldFired = true;
              gamepadBtnACardEl.classList.remove("is-enter-holding");
              const holdTarget = gamepadBtnACardEl;
              if (currentSpatialEl === holdTarget) {
                triggerCardTrailerByElClient(holdTarget, null);
              }
              lastGamepadStepAt = now + 220;
            } else if (!rawBtnA && gamepadBtnAPrevPressed && gamepadBtnACardEl) {
              const relCard = gamepadBtnACardEl;
              const wasHold = gamepadBtnAHoldFired;
              relCard.classList.remove("is-enter-holding");
              gamepadBtnACardEl = null;
              gamepadBtnADownAt = 0;
              gamepadBtnAHoldFired = false;
              if (!wasHold && currentSpatialEl === relCard) {
                resetVerticalTurboStreakClient();
                relCard.click();
                lastGamepadStepAt = now + 120;
              }
            }
            gamepadBtnAPrevPressed = rawBtnA;

            const up = upHeld;
            const down = downHeld;
            const left = Boolean(gp.buttons?.[14]?.pressed || axX < -0.55);
            const right = Boolean(gp.buttons?.[15]?.pressed || axX > 0.55);
            const curDirHeld = up ? "up" : down ? "down" : left ? "left" : right ? "right" : "";
            if (!curDirHeld) {
              window._tpGpLastHeldDir = "";
              window._tpGpDirHoldStartAt = 0;
            }
            const isFreshDirEdge = Boolean(curDirHeld && curDirHeld !== window._tpGpLastHeldDir);
            const isDirRepeatReady = Boolean(
              curDirHeld &&
              !isFreshDirEdge &&
              (now - (window._tpGpDirHoldStartAt || 0) >= 210) &&
              (now - lastGamepadStepAt >= 105)
            );
            const btnA = rawBtnA && !gamepadBtnACardEl;
            const btnB = Boolean(gp.buttons?.[1]?.pressed);
            const btnX = Boolean(gp.buttons?.[2]?.pressed);
            const btnY = Boolean(gp.buttons?.[3]?.pressed);
            const btnLB = Boolean(gp.buttons?.[4]?.pressed);
            const btnRB = Boolean(gp.buttons?.[5]?.pressed);
            const btnStart = Boolean(gp.buttons?.[9]?.pressed);
            const btnR3 = Boolean(gp.buttons?.[11]?.pressed);
            const anyActionBtn = btnA || btnB || btnX || btnY || btnLB || btnRB || btnStart || btnR3;
            const isActionBtnReady = Boolean(anyActionBtn && (now - lastGamepadStepAt >= 150));

            if (isFreshDirEdge || isDirRepeatReady || isActionBtnReady) {
              lastGamepadActivityAt = now;
              engageKeyboardNavMode();
              syncControllerHudBarClient(gp);
              const hasTopOverlayGp = Boolean(
                getTopTpVaultOverlayClient() ||
                document.getElementById("customDialogRoot")?.firstElementChild ||
                isManualNoTmdbModalOpenClient()
              );

              if (curDirHeld && (isFreshDirEdge || isDirRepeatReady)) {
                if (isFreshDirEdge) {
                  window._tpGpLastHeldDir = curDirHeld;
                  window._tpGpDirHoldStartAt = now;
                }
                if (curDirHeld === "up") { handleVerticalDirectionStepWithTurboClient("up", !isFreshDirEdge); }
                else if (curDirHeld === "down") { handleVerticalDirectionStepWithTurboClient("down", !isFreshDirEdge); }
                else if (curDirHeld === "left") { resetVerticalTurboStreakClient(); moveSpatialFocus("left", false, !isFreshDirEdge); }
                else if (curDirHeld === "right") { resetVerticalTurboStreakClient(); moveSpatialFocus("right", false, !isFreshDirEdge); }
                lastGamepadStepAt = now;
              }
              else if (btnStart && !hasTopOverlayGp && isCatalogCardDirectlyActiveClient()) {
                resetVerticalTurboStreakClient();
                triggerCardTrailerByElClient(currentSpatialEl, null);
                lastGamepadStepAt = now + 220;
              }
              else if (btnA && currentSpatialEl) {
                resetVerticalTurboStreakClient();
                handleSpatialConfirmAction();
                lastGamepadStepAt = now + 120;
              }
              else if (btnB) {
                resetVerticalTurboStreakClient();
                if (typeof window.handleTelePortNativeBack === "function") {
                  if (!window.handleTelePortNativeBack(true)) {
                    goBack();
                  }
                } else {
                  goBack();
                }
                lastGamepadStepAt = now + 150;
              }
              else if (btnX && !hasTopOverlayGp) {
                const modalWlBtn = document.getElementById("modalWishlistBtn");
                if (modalWlBtn && document.getElementById("modalRoot")?.firstElementChild) {
                  modalWlBtn.click();
                } else {
                  const focusedCard = currentSpatialEl && currentSpatialEl.closest ? currentSpatialEl.closest(".card[data-card-key]") : null;
                  if (focusedCard) {
                    const saveBtn = focusedCard.querySelector(".card-quick-save");
                    if (saveBtn) saveBtn.click();
                  } else {
                    const heroWl = document.getElementById("heroBtnWishlist");
                    if (heroWl) heroWl.click();
                  }
                }
                lastGamepadStepAt = now + 180;
              }
              else if (btnY && !hasTopOverlayGp) {
                if (state.sidebarOpen) closeFilterSidebar();
                const sInp = document.getElementById("searchInput");
                if (sInp) {
                  setSpatialFocus(sInp, true, "up");
                  onSearchInputFocus();
                  sInp.focus();
                }
                lastGamepadStepAt = now + 180;
              }
              else if (btnR3) {
                resetUiScale();
                lastGamepadStepAt = now + 220;
              }
              else if (btnLB && !hasTopOverlayGp) {
                if (document.getElementById("modalRoot")?.firstElementChild && document.getElementById("modalAdjPrevBtn")) {
                  navigateDetailModalAdjacent(-1);
                } else {
                  setHeroSlideIndex(state.heroIndex - 1);
                }
                lastGamepadStepAt = now + 160;
              }
              else if (btnRB && !hasTopOverlayGp) {
                if (document.getElementById("modalRoot")?.firstElementChild && document.getElementById("modalAdjNextBtn")) {
                  navigateDetailModalAdjacent(1);
                } else {
                  setHeroSlideIndex(state.heroIndex + 1);
                }
                lastGamepadStepAt = now + 160;
              }
            }

            if (lastGamepadActivityAt && now - lastGamepadActivityAt > 8500) {
              const hud = document.getElementById("controllerHudBar");
              if (hud) hud.classList.remove("visible");
            }
          }
        } catch (e) {}
        if (gamepadPollActive && !document.hidden) {
          gamepadPollRafId = requestAnimationFrame(pollGamepadNavigation);
        }
      }
      window.addEventListener("gamepadconnected", () => {
        startGamepadPollLoopClient();
      });
      window.addEventListener("gamepaddisconnected", () => {
        if (!hasConnectedGamepadClient()) stopGamepadPollLoopClient();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          if (gamepadPollRafId) {
            cancelAnimationFrame(gamepadPollRafId);
            gamepadPollRafId = 0;
          }
          gamepadPollActive = false;
        } else if (hasConnectedGamepadClient()) {
          startGamepadPollLoopClient();
        }
      });
      if (hasConnectedGamepadClient()) {
        startGamepadPollLoopClient();
      }

      // =========================================================================
      // TELEPORT APK BRIDGE, 1-KLICK TV-LOGIN & KONTO-GEKOPPELTER HANDY -> TV LIVE-SYNC
      // =========================================================================
      (function initTelePortTvSyncAndApkEngine() {
        const TV_DEVICE_ID_KEY = "teleport_tv_device_id_v1";
        const TV_RECEIVER_OPT_KEY = "teleport_tv_receiver_enabled_v1";
        const APK_UPDATE_CACHE_KEY = "teleport_apk_update_check_v1";
        const RTC_CONFIG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

        let activeTvPairTimer = null;
        let activeTvPairCountdownTimer = null;

        let cachedOnlineTvs = [];
        let lastTvListFetchAt = 0;
        let tvListFetchPromise = null;

        let isRemoteTvSyncApplying = false;
        let remoteTvSyncReleaseTimer = null;
        let lastAppliedViewSig = "";

        // TV Receiver State
        let tvReceiverActive = false;
        let tvPresenceTimer = null;
        let tvSignalPollTimer = null;
        let tvStatePollTimer = null;
        let tvLastActivityAt = Date.now();
        let tvLastSeenSignalCreatedAt = 0;
        let tvLastAppliedStateSeq = 0;
        let tvPeerConn = null;
        let tvDataChannel = null;
        let tvP2pConnected = false;
        let tvP2pHeartbeatCheckTimer = null;
        let tvLastP2pMsgAt = 0;

        // Phone Controller State
        let phoneControllingTvId = "";
        let phoneControllingTvLabel = "";
        let phoneTransportMode = "off"; // off | connecting | p2p | relay
        let phonePeerConn = null;
        let phoneDataChannel = null;
        let phoneSignalPollTimer = null;
        let phoneConnectFallbackTimer = null;
        let phoneScrollThrottleTimer = null;
        let phoneP2pHeartbeatTimer = null;
        let phoneP2pLastPongAt = 0;
        let phoneP2pReconnectTimer = null;
        let phoneInitialViewSyncedForSession = false;
        let phoneLastSentAnchorKey = "";
        let phoneLastSentViewSig = "";
        let phoneRelaySeq = 0;
        let sofaDockCollapsed = false;

        function getOrCreateSyncDeviceId() {
          try {
            let id = localStorage.getItem(TV_DEVICE_ID_KEY);
            if (id && /^[a-zA-Z0-9_-]{8,48}$/.test(id)) return id;
            const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
            id = "tp_" + rand.replace(/[^a-zA-Z0-9_-]/g, "");
            localStorage.setItem(TV_DEVICE_ID_KEY, id);
            return id;
          } catch (_e) {
            return "tp_" + String(Date.now());
          }
        }

        function isCurrentDeviceTvModeClient() {
          return document.body && document.body.getAttribute("data-device") === "tv";
        }

        function getFriendlyDeviceLabel() {
          const isFire = document.body && document.body.getAttribute("data-tv-profile") === "firetv";
          const dev = document.body ? document.body.getAttribute("data-device") : "";
          if (isFire) return "Fire TV Stick";
          if (dev === "tv") return "Android / Smart-TV";
          if (dev === "tablet") return "Tablet-Bildschirm";
          if (dev === "mobile") return "Smartphone";
          return "Desktop-TV";
        }

        function isTvReceiverEnabledByPref() {
          try {
            const raw = localStorage.getItem(TV_RECEIVER_OPT_KEY);
            if (raw === "1") return true;
            if (raw === "0") return false;
          } catch (_e) {}
          return isCurrentDeviceTvModeClient();
        }

        function setTvReceiverEnabledByPref(enabled) {
          try { localStorage.setItem(TV_RECEIVER_OPT_KEY, enabled ? "1" : "0"); } catch (_e) {}
          syncTvReceiverLifecycle();
          if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
            renderFilterSidebarContent(false);
          }
        }

        // --- APK Native Bridge Helpers ---
        function isRunningInTelePortApkClient() {
          return Boolean(
            (typeof window !== "undefined" && window.TelePortNative) ||
            (document.body && document.body.getAttribute("data-apk") === "1")
          );
        }

        function openNativeApkServerSettingsClient() {
          try {
            if (window.TelePortNative && typeof window.TelePortNative.openServerSettings === "function") {
              window.TelePortNative.openServerSettings();
              return;
            }
          } catch (_e) {}
          showHudToast("ℹ️ Server-URL-Einstellungen sind in der TelePort Android/TV APK verfügbar.");
        }

        let _lastNativeKeepScreenOnVal = null;
        let _nativeKeepScreenOnSofaTimer = null;
        function syncNativeKeepScreenOnClient() {
          if (typeof window === "undefined" || !window.TelePortNative || typeof window.TelePortNative.setKeepScreenOn !== "function") return;
          const hidden = Boolean(typeof document !== "undefined" && document.hidden);
          const heroStage = document.getElementById("heroStageEl");
          const detailStage = document.getElementById("detailHeroStageEl");
          const heroTrailerPlaying = Boolean(
            heroStage &&
            heroStage.classList.contains("is-trailer-foreground-mode") &&
            !heroStage.classList.contains("is-cinema-paused") &&
            !heroStage.classList.contains("is-cinema-ended")
          );
          const detailTrailerPlaying = Boolean(
            detailStage &&
            detailStage.classList.contains("is-trailer-foreground-mode") &&
            !detailStage.classList.contains("is-cinema-paused") &&
            !detailStage.classList.contains("is-cinema-ended")
          );
          const sofaActive = Boolean(
            tvP2pConnected ||
            (tvReceiverActive && tvLastRemoteEventAt > 0 && (Date.now() - tvLastRemoteEventAt) < 180000)
          );
          const shouldKeepOn = !hidden && (heroTrailerPlaying || detailTrailerPlaying || sofaActive);
          if (_nativeKeepScreenOnSofaTimer) {
            clearTimeout(_nativeKeepScreenOnSofaTimer);
            _nativeKeepScreenOnSofaTimer = null;
          }
          if (!hidden && !heroTrailerPlaying && !detailTrailerPlaying && !tvP2pConnected && sofaActive) {
            const remainingMs = Math.max(5000, 182000 - (Date.now() - tvLastRemoteEventAt));
            _nativeKeepScreenOnSofaTimer = setTimeout(() => {
              _nativeKeepScreenOnSofaTimer = null;
              syncNativeKeepScreenOnClient();
            }, remainingMs);
          }
          if (shouldKeepOn === _lastNativeKeepScreenOnVal) return;
          _lastNativeKeepScreenOnVal = shouldKeepOn;
          try {
            window.TelePortNative.setKeepScreenOn(shouldKeepOn);
          } catch (_e) {}
        }
        window.syncNativeKeepScreenOnClient = syncNativeKeepScreenOnClient;

        function openApkUpdateDownloadClient() {
          const url = location.origin + "/download/teleport.apk";
          try {
            if (window.TelePortNative && typeof window.TelePortNative.openExternalUrl === "function") {
              window.TelePortNative.openExternalUrl(url);
              return;
            }
          } catch (_e) {}
          window.location.href = url;
        }

        function compareSemverClient(a, b) {
          const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
          const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
          for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
            const da = pa[i] || 0;
            const db = pb[i] || 0;
            if (da !== db) return da > db ? 1 : -1;
          }
          return 0;
        }

        async function runQuietApkUpdateCheckClient() {
          if (!isRunningInTelePortApkClient()) return;
          let localVer = "1.0.0";
          try {
            if (window.TelePortNative && typeof window.TelePortNative.getAppVersion === "function") {
              localVer = String(window.TelePortNative.getAppVersion() || "1.0.0").trim();
            }
          } catch (_e) {}
          const now = Date.now();
          const APK_UPDATE_NOTIFIED_KEY = "teleport_apk_update_notified_ver";
          const notifyOnceIfNewer = (info) => {
            if (!info || !info.hasUpdate || !info.latestVersion) return;
            try {
              if (localStorage.getItem(APK_UPDATE_NOTIFIED_KEY) === info.latestVersion) return;
              localStorage.setItem(APK_UPDATE_NOTIFIED_KEY, info.latestVersion);
            } catch (_e) {}
            if (typeof showHudToast === "function") {
              showHudToast("⬆️ TelePort App-Update v" + info.latestVersion + " verfügbar – im Menü herunterladen.");
            }
          };
          try {
            const cachedRaw = localStorage.getItem(APK_UPDATE_CACHE_KEY);
            if (cachedRaw) {
              const cached = JSON.parse(cachedRaw);
              if (cached && cached.localVersion === localVer && (now - Number(cached.checkedAt || 0) < 21600000)) {
                window._teleportApkUpdateInfo = cached;
                notifyOnceIfNewer(cached);
                return;
              }
            }
          } catch (_e) {}
          try {
            const res = await fetch("/api/apk/version", { method: "GET" });
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.ok) return;
            const hasUpdate = Boolean(data.configured && data.version && compareSemverClient(data.version, localVer) > 0);
            const info = { checkedAt: now, localVersion: localVer, latestVersion: data.version || localVer, hasUpdate };
            window._teleportApkUpdateInfo = info;
            try { localStorage.setItem(APK_UPDATE_CACHE_KEY, JSON.stringify(info)); } catch (_e) {}
            if (hasUpdate) {
              if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
                renderFilterSidebarContent(false);
              }
              notifyOnceIfNewer(info);
            }
          } catch (_e) {}
        }

        // --- 1-Klick TV-Anmeldung (6-stelliger Einmal-Code) ---
        let tvPairRunSeq = 0;
        let tvPairApproveInFlight = false;

        function stopTvPairPollClient() {
          tvPairRunSeq++;
          if (activeTvPairTimer) { clearTimeout(activeTvPairTimer); activeTvPairTimer = null; }
          if (activeTvPairCountdownTimer) { clearInterval(activeTvPairCountdownTimer); activeTvPairCountdownTimer = null; }
        }

        async function startTvPairLoginClient() {
          if (typeof stopBotCodePollClient === "function") stopBotCodePollClient();
          stopTvPairPollClient();
          const mySeq = tvPairRunSeq;
          const box = document.getElementById("tvPairChallengeBox");
          if (box) tpMountSafeTemplateClient(box, '<div style="font-size:12px;color:#34d399;padding:8px 0">⏳ Erzeuge 6-stelligen TV-Anmeldecode...</div>');
          try {
            const r = await apiFetchJson(API_BASE + "/auth/tv-pair/start", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({})
            });
            if (mySeq !== tvPairRunSeq || (state && state.isAuthenticated)) return;
            const liveBox = document.getElementById("tvPairChallengeBox");
            if (!liveBox) return;
            if (!r || !r.ok || !r.code || !r.claimToken) {
              tpMountSafeTemplateClient(liveBox, '<div style="font-size:12px;color:#f87171">❌ ' + esc(r?.error || "Konnte TV-Code nicht erstellen.") + '</div>');
              return;
            }
            const formatted = String(r.code).replace(/^(\\d{3})(\\d{3})$/, "$1 $2");
            const expAt = Number(r.expiresAt || (Date.now() + 180000));
            tpMountSafeTemplateClient(liveBox, '<div style="margin-top:8px;padding:12px;border-radius:10px;background:rgba(6,10,20,0.88);border:1px solid rgba(52,211,153,0.45);display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center">' +
                '<div class="tv-pair-code-display">' + esc(formatted) + '</div>' +
                '<div id="tvPairStatusText" style="font-size:12px;color:#cbd5e1">⏳ Warte auf Freigabe vom Handy (<span id="tvPairCountdownSec">180</span>s)...</div>' +
              '</div>');
            activeTvPairCountdownTimer = setInterval(() => {
              if (mySeq !== tvPairRunSeq) { stopTvPairPollClient(); return; }
              if (typeof document !== "undefined" && document.hidden) return;
              const cdEl = document.getElementById("tvPairCountdownSec");
              if (!cdEl) { stopTvPairPollClient(); return; }
              const left = Math.max(0, Math.ceil((expAt - Date.now()) / 1000));
              cdEl.textContent = String(left);
              if (left <= 0) {
                stopTvPairPollClient();
                const st = document.getElementById("tvPairStatusText");
                if (st) { st.style.color = "#f87171"; st.textContent = "⌛ TV-Code abgelaufen. Bitte neuen Code erzeugen."; }
              }
            }, 1000);
            const claimToken = r.claimToken;
            let tvPairPollInFlight = false;
            let tvPairErrCount = 0;
            const runTvPairPollTick = async () => {
              if (mySeq !== tvPairRunSeq || !document.getElementById("tvPairStatusText") || (state && state.isAuthenticated)) {
                if (mySeq === tvPairRunSeq) stopTvPairPollClient();
                return;
              }
              if (Date.now() >= expAt) {
                stopTvPairPollClient();
                const st = document.getElementById("tvPairStatusText");
                if (st) { st.style.color = "#f87171"; st.textContent = "⌛ TV-Code abgelaufen. Bitte neuen Code erzeugen."; }
                return;
              }
              if (document.hidden) {
                activeTvPairTimer = setTimeout(runTvPairPollTick, 3000);
                return;
              }
              if (tvPairPollInFlight) {
                activeTvPairTimer = setTimeout(runTvPairPollTick, 3000);
                return;
              }
              tvPairPollInFlight = true;
              let nextDelayMs = 3000;
              try {
                const pr = await apiFetchJson(API_BASE + "/auth/tv-pair/poll", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ claimToken })
                });
                if (mySeq !== tvPairRunSeq || (state && state.isAuthenticated)) {
                  if (mySeq === tvPairRunSeq) stopTvPairPollClient();
                  return;
                }
                const stCode = Number(pr?._httpStatus || 0);
                if (stCode === 400 || stCode === 401 || stCode === 403) {
                  stopTvPairPollClient();
                  const st = document.getElementById("tvPairStatusText");
                  if (st) { st.style.color = "#f87171"; st.textContent = "⌛ TV-Code ungültig oder abgelaufen. Bitte neu erzeugen."; }
                  return;
                }
                if (!pr || !pr.ok) {
                  tvPairErrCount = Math.min(4, tvPairErrCount + 1);
                  nextDelayMs = Math.min(12000, 3000 * Math.pow(2, tvPairErrCount - 1));
                } else {
                  tvPairErrCount = 0;
                  if (pr.status === "expired") {
                    stopTvPairPollClient();
                    const st = document.getElementById("tvPairStatusText");
                    if (st) { st.style.color = "#f87171"; st.textContent = "⌛ TV-Code abgelaufen. Bitte neuen Code erzeugen."; }
                    return;
                  }
                  if (pr.status === "confirmed" && pr.user && pr.sessionToken) {
                    stopTvPairPollClient();
                    sessionToken = pr.sessionToken;
                    try { localStorage.setItem("tma_session_token", sessionToken); } catch (_e) {}
                    if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, pr.user, false);
                    state.isAuthenticated = true;
                    state.authUser = pr.user;
                    chatId = String(pr.user.telegramId);
                    clearClientMediaCaches();
                    updateSyncBadge();
                    onTelePortAuthChanged();
                    const m = document.getElementById("modalRoot");
                    if (m) tpClearElClient(m);
                    showHudToast("✅ Fernseher erfolgreich angemeldet!");
                    loadDiscover(state.type, state.genreId, state.mode, state.sort);
                    return;
                  }
                }
              } catch (_e) {
                tvPairErrCount = Math.min(4, tvPairErrCount + 1);
                nextDelayMs = Math.min(12000, 3000 * Math.pow(2, tvPairErrCount - 1));
              } finally {
                tvPairPollInFlight = false;
              }
              if (mySeq === tvPairRunSeq && document.getElementById("tvPairStatusText") && !(state && state.isAuthenticated)) {
                activeTvPairTimer = setTimeout(runTvPairPollTick, nextDelayMs);
              } else if (mySeq === tvPairRunSeq) {
                stopTvPairPollClient();
              }
            };
            activeTvPairTimer = setTimeout(runTvPairPollTick, 3000);
          } catch (err) {
            if (mySeq !== tvPairRunSeq) return;
            const liveBox = document.getElementById("tvPairChallengeBox");
            if (liveBox) tpMountSafeTemplateClient(liveBox, '<div style="font-size:12px;color:#f87171">❌ ' + esc(err?.message || "Fehler") + '</div>');
          }
        }

        async function submitTvPairApproveClient() {
          if (tvPairApproveInFlight) return;
          const inp = document.getElementById("tvPairApproveCodeInp");
          const fb = document.getElementById("tvPairApproveFeedback");
          const code = String(inp ? inp.value : "").replace(/[^0-9]/g, "").trim();
          if (!/^\\d{6}$/.test(code)) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Bitte den 6-stelligen Code vom Fernseher eingeben."; }
            return;
          }
          tvPairApproveInFlight = true;
          if (fb) { fb.style.color = "#38bdf8"; fb.textContent = "⏳ Gebe Fernseher frei..."; }
          try {
            const r = await apiFetchJson(API_BASE + "/auth/tv-pair/approve", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code })
            });
            if (!r || !r.ok) {
              if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Freigabe fehlgeschlagen."); }
              return;
            }
            if (inp) inp.value = "";
            if (fb) { fb.style.color = "#34d399"; fb.textContent = "✅ Fernseher wurde freigegeben und meldet sich in 2–3 Sekunden automatisch an!"; }
            showHudToast("✅ Fernseher erfolgreich angemeldet!");
            setTimeout(() => refreshTvSyncDevicesLazyClient(true), 3500);
          } catch (err) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (err?.message || "Fehler"); }
          } finally {
            tvPairApproveInFlight = false;
          }
        }

        // --- TV Receiver Engine (Passive, 0 KV writes, paused during P2P/hidden/idle) ---
        function markTvReceiverActivity() {
          tvLastActivityAt = Date.now();
        }

        let tvDisconnectGraceTimer = null;

        function teardownTvReceiverPeer() {
          tvP2pConnected = false;
          if (tvDisconnectGraceTimer) { clearTimeout(tvDisconnectGraceTimer); tvDisconnectGraceTimer = null; }
          if (tvP2pHeartbeatCheckTimer) { clearInterval(tvP2pHeartbeatCheckTimer); tvP2pHeartbeatCheckTimer = null; }
          try { if (tvDataChannel) tvDataChannel.close(); } catch (_e) {}
          try { if (tvPeerConn) tvPeerConn.close(); } catch (_e) {}
          tvDataChannel = null;
          tvPeerConn = null;
          syncNativeKeepScreenOnClient();
        }

        let tvLastPresenceRefreshAt = 0;
        let tvReceiverPollSeq = 0;

        function isTvSyncSuppressedForOnboardingClient() {
          try {
            if (typeof window.isDeviceLoggedInWithoutFilmKeyClient === "function" && window.isDeviceLoggedInWithoutFilmKeyClient()) {
              return true;
            }
            if (window.TelePortKeyring && typeof window.TelePortKeyring.isLoggedInWithoutFilmKey === "function" && window.TelePortKeyring.isLoggedInWithoutFilmKey()) {
              return true;
            }
          } catch (_e) {}
          const hasLegacySession = typeof sessionToken === "string" && sessionToken.trim().length > 0 && !sessionToken.trim().startsWith("tp1s.");
          const hasInit = typeof rawInitData === "string" && rawInitData.trim().length > 0;
          const hasLaunch = typeof rawLaunchToken === "string" && rawLaunchToken.trim().length > 0;
          return !(hasLegacySession || hasInit || hasLaunch);
        }

        async function registerTvPresenceNow() {
          if (!tvReceiverActive || !state?.isAuthenticated || document.hidden) return;
          if (isTvSyncSuppressedForOnboardingClient()) return;
          if (tvP2pConnected) return; // P2P aktiv -> Worker komplett entlasten!
          try {
            const res = await apiFetchJson(API_BASE + "/tv-sync/presence", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "register",
                deviceId: getOrCreateSyncDeviceId(),
                deviceLabel: getFriendlyDeviceLabel(),
                platform: document.body?.getAttribute("data-tv-profile") || document.body?.getAttribute("data-device") || "tv"
              })
            });
            if (res && (res._httpStatus === 401 || res._httpStatus === 403 || res._authError)) {
              if (tvPresenceTimer) { clearInterval(tvPresenceTimer); tvPresenceTimer = null; }
              if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
              teardownTvReceiverPeer();
              return;
            }
            if (res && res.ok) tvLastPresenceRefreshAt = Date.now();
          } catch (_e) {}
        }

        function unregisterTvPresenceBeacon() {
          if (!state?.isAuthenticated) return;
          if (isTvSyncSuppressedForOnboardingClient()) return;
          const headers = { "Content-Type": "application/json" };
          const isHeaderSafeStr = (v) => typeof v === "string" && v.length > 0 && !/[^\\x00-\\xFF]/.test(v);
          if (typeof sessionToken === "string" && isHeaderSafeStr(sessionToken) && !sessionToken.startsWith("tp1s.")) headers["Authorization"] = "Bearer " + sessionToken;
          if (typeof rawInitData === "string" && isHeaderSafeStr(rawInitData)) headers["X-Telegram-Init-Data"] = rawInitData;
          if (typeof rawLaunchToken === "string" && isHeaderSafeStr(rawLaunchToken)) headers["X-Telegram-Launch-Token"] = rawLaunchToken;
          try {
            fetch(API_BASE + "/tv-sync/presence", {
              method: "POST",
              headers,
              keepalive: true,
              body: JSON.stringify({ action: "unregister", deviceId: getOrCreateSyncDeviceId() })
            }).catch(() => {});
          } catch (_e) {}
        }

        function waitForIceGatheringComplete(pc, maxWaitMs = 1500, fastAfterCandidateMs = 350) {
          return new Promise((resolve) => {
            if (!pc || pc.iceGatheringState === "complete") { resolve(); return; }
            let done = false;
            let fastTimer = null;
            const finish = () => {
              if (done) return;
              done = true;
              try { pc.removeEventListener("icegatheringstatechange", onState); } catch (_e) {}
              try { pc.removeEventListener("icecandidate", onCandidate); } catch (_e) {}
              clearTimeout(timer);
              if (fastTimer) clearTimeout(fastTimer);
              resolve();
            };
            const onState = () => {
              if (pc.iceGatheringState === "complete") finish();
            };
            const onCandidate = (ev) => {
              if (!ev.candidate) {
                finish();
                return;
              }
              // Im Heim-WLAN genügen die ersten Host-/srflx-Kandidaten (~50ms) -> 350ms Sammel-Fenster spart ~1,4s pro Seite!
              if (!fastTimer) {
                fastTimer = setTimeout(finish, fastAfterCandidateMs);
              }
            };
            const timer = setTimeout(finish, maxWaitMs);
            try { pc.addEventListener("icegatheringstatechange", onState); } catch (_e) {}
            try { pc.addEventListener("icecandidate", onCandidate); } catch (_e) {}
          });
        }

        const tvSessionBootAt = Date.now();
        let tvLastRemoteEventAt = 0;
        let pendingRemoteScrollAnchor = null;
        let pendingRemoteScrollTimer = null;

        function resetTvReceiverSyncState() {
          tvReceiverPollSeq++;
          tvLastPresenceRefreshAt = 0;
          tvLastAppliedStateSeq = 0;
          tvLastSeenSignalCreatedAt = 0;
          lastAppliedViewSig = "";
          isRemoteTvSyncApplying = false;
          pendingRemoteScrollAnchor = null;
          if (remoteTvSyncReleaseTimer) { clearTimeout(remoteTvSyncReleaseTimer); remoteTvSyncReleaseTimer = null; }
          if (pendingRemoteScrollTimer) { clearTimeout(pendingRemoteScrollTimer); pendingRemoteScrollTimer = null; }
        }

        async function handleIncomingTvOffer(sig) {
          if (!sig || !sig.offer || !sig.offer.sdp || typeof RTCPeerConnection === "undefined") return;
          if (Number(sig.createdAt || 0) <= tvLastSeenSignalCreatedAt) return;
          tvLastSeenSignalCreatedAt = Number(sig.createdAt || Date.now());
          tvLastRemoteEventAt = Date.now();
          markTvReceiverActivity();
          syncNativeKeepScreenOnClient();
          teardownTvReceiverPeer();
          const myDeviceId = getOrCreateSyncDeviceId();
          try {
            const pc = new RTCPeerConnection(RTC_CONFIG);
            tvPeerConn = pc;
            const gatheredIce = [];

            pc.onicecandidate = (ev) => {
              if (!ev.candidate) return;
              gatheredIce.push(ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
            };

            const handleTvPeerLost = () => {
              const wasConnected = tvP2pConnected;
              teardownTvReceiverPeer();
              if (wasConnected && tvReceiverActive && !document.hidden) {
                scheduleTvReceiverPollLoops(true);
              }
            };

            pc.ondatachannel = (ev) => {
              const ch = ev.channel;
              tvDataChannel = ch;
              ch.onopen = () => {
                tvP2pConnected = true;
                if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
                tvLastRemoteEventAt = Date.now();
                tvLastP2pMsgAt = Date.now();
                markTvReceiverActivity();
                if (tvP2pHeartbeatCheckTimer) clearInterval(tvP2pHeartbeatCheckTimer);
                tvP2pHeartbeatCheckTimer = setInterval(() => {
                  if (!tvP2pConnected || tvPeerConn !== pc) {
                    if (tvP2pHeartbeatCheckTimer) { clearInterval(tvP2pHeartbeatCheckTimer); tvP2pHeartbeatCheckTimer = null; }
                    return;
                  }
                  if (typeof document !== "undefined" && document.hidden) {
                    tvLastP2pMsgAt = Date.now();
                    return;
                  }
                  if ((Date.now() - tvLastP2pMsgAt) > 38000) {
                    handleTvPeerLost();
                  }
                }, 15000);
                showHudToast("📱 Handy direkt verbunden (Live-Sync)");
                syncNativeKeepScreenOnClient();
              };
              ch.onclose = () => {
                if (tvPeerConn === pc) handleTvPeerLost();
              };
              ch.onmessage = (msgEv) => {
                tvLastP2pMsgAt = Date.now();
                try {
                  const parsed = JSON.parse(String(msgEv.data || "{}"));
                  if (parsed && parsed.type === "p2p:ping") {
                    if (ch.readyState === "open") {
                      try { ch.send(JSON.stringify({ type: "p2p:pong", ts: parsed.ts || Date.now() })); } catch (_pe) {}
                    }
                    return;
                  }
                  if (parsed && parsed.type) {
                    tvLastRemoteEventAt = Date.now();
                    applyIncomingTvSyncEvent(parsed);
                  }
                } catch (_e) {}
              };
            };

            pc.onconnectionstatechange = () => {
              if (tvPeerConn !== pc) return;
              if (pc.connectionState === "connected") {
                if (tvDisconnectGraceTimer) { clearTimeout(tvDisconnectGraceTimer); tvDisconnectGraceTimer = null; }
                return;
              }
              if (pc.connectionState === "failed" || pc.connectionState === "closed") {
                handleTvPeerLost();
                return;
              }
              if (pc.connectionState === "disconnected") {
                if (tvDisconnectGraceTimer) clearTimeout(tvDisconnectGraceTimer);
                tvDisconnectGraceTimer = setTimeout(() => {
                  tvDisconnectGraceTimer = null;
                  if (tvPeerConn === pc && pc.connectionState === "disconnected") {
                    handleTvPeerLost();
                  }
                }, 3500);
              }
            };

            await pc.setRemoteDescription(new RTCSessionDescription(sig.offer));
            if (Array.isArray(sig.offerIce)) {
              for (const c of sig.offerIce) {
                try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_e) {}
              }
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await waitForIceGatheringComplete(pc, 1500, 350);
            if (tvPeerConn !== pc) return;
            const finalLocal = pc.localDescription || answer;
            const ansRes = await apiFetchJson(API_BASE + "/tv-sync/signal", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "answer",
                targetTvId: myDeviceId,
                offerCreatedAt: Number(sig.createdAt || 0),
                answer: { type: finalLocal.type, sdp: finalLocal.sdp },
                ice: gatheredIce.slice(0, 20)
              })
            });
            if (!ansRes || !ansRes.ok) {
              if (ansRes && (ansRes._httpStatus === 401 || ansRes._httpStatus === 403 || ansRes._authError)) {
                if (tvPresenceTimer) { clearInterval(tvPresenceTimer); tvPresenceTimer = null; }
                if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
              }
              teardownTvReceiverPeer();
            }
          } catch (_e) {
            teardownTvReceiverPeer();
          }
        }

        function scheduleTvReceiverPollLoops(runImmediate = false) {
          const myPollSeq = ++tvReceiverPollSeq;
          if (tvSignalPollTimer) { clearTimeout(tvSignalPollTimer); tvSignalPollTimer = null; }
          if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
          if (!tvReceiverActive || !state?.isAuthenticated || tvP2pConnected || isTvSyncSuppressedForOnboardingClient()) return;

          // Kombinierter 1-Query-Abruf (Signal + State + gebündelte Präsenz-Verlängerung -> spart extra Worker-Aufrufe)
          let tvPollErrCount = 0;
          const runCombinedTick = async () => {
            if (myPollSeq !== tvReceiverPollSeq || !tvReceiverActive || !state?.isAuthenticated || tvP2pConnected || isTvSyncSuppressedForOnboardingClient()) {
              if (myPollSeq === tvReceiverPollSeq) tvStatePollTimer = null;
              return;
            }
            const idleMs = Date.now() - tvLastActivityAt;
            let gotEvent = false;
            if (!document.hidden && !tvP2pConnected) {
              const needsPresenceRefresh = tvLastPresenceRefreshAt === 0 || (Date.now() - tvLastPresenceRefreshAt) >= 120000;
              const pollBody = {
                action: "poll",
                includeSignal: true,
                targetTvId: getOrCreateSyncDeviceId(),
                sinceSeq: tvLastAppliedStateSeq
              };
              if (needsPresenceRefresh) {
                pollBody.refreshPresence = {
                  deviceLabel: getFriendlyDeviceLabel(),
                  platform: document.body?.getAttribute("data-tv-profile") || document.body?.getAttribute("data-device") || "tv"
                };
              }
              try {
                const r = await apiFetchJson(API_BASE + "/tv-sync/state", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(pollBody)
                });
                if (myPollSeq !== tvReceiverPollSeq || !tvReceiverActive || !state?.isAuthenticated || tvP2pConnected) {
                  if (myPollSeq === tvReceiverPollSeq) tvStatePollTimer = null;
                  return;
                }
                if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
                  tvStatePollTimer = null;
                  if (tvPresenceTimer) { clearInterval(tvPresenceTimer); tvPresenceTimer = null; }
                  teardownTvReceiverPeer();
                  return;
                }
                if (r && r.ok) {
                  tvPollErrCount = 0;
                  if (needsPresenceRefresh) tvLastPresenceRefreshAt = Date.now();
                  if (r.signal && r.signal.offer && !r.signal.answer) {
                    gotEvent = true;
                    tvLastRemoteEventAt = Date.now();
                    await handleIncomingTvOffer(r.signal);
                    if (myPollSeq !== tvReceiverPollSeq) return;
                  }
                  if (r.hasUpdate && r.event) {
                    const isStalePreBoot = (tvLastAppliedStateSeq === 0 && Number(r.updatedAt || 0) > 0 && Number(r.updatedAt) < tvSessionBootAt - 6000);
                    tvLastAppliedStateSeq = Number(r.seq || tvLastAppliedStateSeq);
                    if (!isStalePreBoot) {
                      gotEvent = true;
                      tvLastRemoteEventAt = Date.now();
                      applyIncomingTvSyncEvent(r.event);
                    }
                  }
                } else {
                  tvPollErrCount = Math.min(5, tvPollErrCount + 1);
                }
              } catch (_e) {
                if (myPollSeq !== tvReceiverPollSeq) return;
                tvPollErrCount = Math.min(5, tvPollErrCount + 1);
              }
            }
            if (myPollSeq !== tvReceiverPollSeq || document.hidden || tvP2pConnected || !tvReceiverActive) {
              if (myPollSeq === tvReceiverPollSeq) tvStatePollTimer = null;
              return;
            }
            const hasRecentRemote = tvLastRemoteEventAt > 0 && (Date.now() - tvLastRemoteEventAt) < 180000;
            const baseDelay = gotEvent
              ? 1800
              : (hasRecentRemote ? 3200 : (idleMs > 900000 ? 25000 : (idleMs > 120000 ? 15000 : 7000)));
            const nextDelay = tvPollErrCount > 0
              ? Math.max(baseDelay, Math.min(30000, 4000 * Math.pow(2, tvPollErrCount - 1)))
              : baseDelay;
            tvStatePollTimer = setTimeout(runCombinedTick, nextDelay);
          };

          if (!document.hidden && !tvP2pConnected) {
            tvStatePollTimer = setTimeout(runCombinedTick, runImmediate ? 0 : 1800);
          }
        }

        function syncTvReceiverLifecycle() {
          const shouldRun = Boolean(
            state &&
            state.isAuthenticated &&
            isTvReceiverEnabledByPref() &&
            !phoneControllingTvId &&
            !isTvSyncSuppressedForOnboardingClient()
          );
          if (shouldRun && !tvReceiverActive) {
            tvReceiverActive = true;
            markTvReceiverActivity();
            if (tvPresenceTimer) clearInterval(tvPresenceTimer);
            // Sicherheitsnetz-Intervall: feuert nur, wenn der kombinierte TV-Poll die Präsenz nicht bereits mitverlängert hat (pausiert im Hintergrund)
            tvPresenceTimer = setInterval(() => {
              if (typeof document !== "undefined" && document.hidden) return;
              if (isTvSyncSuppressedForOnboardingClient()) return;
              if ((Date.now() - tvLastPresenceRefreshAt) >= 150000) registerTvPresenceNow();
            }, 180000);
            // Erstregistrierung direkt im ersten kombinierten Poll-Batch mitnehmen (1 statt 2 Worker-Requests beim Start!)
            scheduleTvReceiverPollLoops(true);
          } else if (!shouldRun && tvReceiverActive) {
            tvReceiverActive = false;
            if (tvPresenceTimer) { clearInterval(tvPresenceTimer); tvPresenceTimer = null; }
            if (tvSignalPollTimer) { clearTimeout(tvSignalPollTimer); tvSignalPollTimer = null; }
            if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
            resetTvReceiverSyncState();
            teardownTvReceiverPeer();
            unregisterTvPresenceBeacon();
            syncNativeKeepScreenOnClient();
          }
        }
        window.syncTvReceiverLifecycleClient = syncTvReceiverLifecycle;
        window.addEventListener("tp:v1-live-app-key-available", () => {
          try { syncTvReceiverLifecycle(); } catch (_e) {}
        });

        function focusCardOnTvById(tmdbId, mType) {
          let card = null;
          if (tmdbId && mType) {
            card = document.querySelector('.card[data-card-id="' + tmdbId + '"][data-card-type="' + mType + '"]');
          }
          if (!card && tmdbId) {
            card = document.querySelector('.card[data-card-id="' + tmdbId + '"]');
          }
          if (!card) return false;
          if (typeof setSpatialFocus === "function") {
            setSpatialFocus(card, false);
          } else {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(card);
            card.classList.add("spatial-focus");
          }
          try {
            const scrollBeh = typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "auto";
            card.scrollIntoView({ behavior: scrollBeh, block: "center", inline: "center" });
          } catch (_e) {
            card.scrollIntoView();
          }
          return true;
        }

        // --- Applying Incoming Events on TV (Unidirectional, Idempotent) ---
        function applyIncomingTvSyncEvent(ev) {
          if (!ev || !ev.type) return;
          tvLastRemoteEventAt = Date.now();
          markTvReceiverActivity();
          syncNativeKeepScreenOnClient();
          isRemoteTvSyncApplying = true;
          if (remoteTvSyncReleaseTimer) clearTimeout(remoteTvSyncReleaseTimer);
          try {
            if (ev.type === "view:sync") {
              const sig = JSON.stringify([ev.viewKind, ev.mediaType, ev.genreId, ev.mode, ev.sort, ev.searchQuery, ev.searchScope, ev.page, ev.refId || "", ev.filterSig || ""]);
              if (sig !== lastAppliedViewSig) {
                const prevFilterSig = window._lastAppliedTvFilterSig || "";
                const filtersChanged = Boolean(ev.filterSig && ev.filterSig !== prevFilterSig);
                if (filtersChanged || (ev.filters && typeof ev.filters === "object")) {
                  if (ev.filterSig) window._lastAppliedTvFilterSig = ev.filterSig;
                  if (ev.filters && typeof ev.filters === "object") {
                    if (!state.settings || typeof state.settings !== "object") state.settings = {};
                    const f = ev.filters;
                    state.settings.includedGenres = Array.isArray(f.includedGenres) ? f.includedGenres.slice() : [];
                    state.settings.excludedGenres = Array.isArray(f.excludedGenres) ? f.excludedGenres.slice() : [];
                    state.settings.includedPlatforms = Array.isArray(f.includedPlatforms) ? f.includedPlatforms.slice() : [];
                    state.settings.excludedPlatforms = Array.isArray(f.excludedPlatforms) ? f.excludedPlatforms.slice() : [];
                    state.settings.includedEras = Array.isArray(f.includedEras) ? f.includedEras.slice() : [];
                    state.settings.excludedEras = Array.isArray(f.excludedEras) ? f.excludedEras.slice() : [];
                    state.settings.includedStudios = Array.isArray(f.includedStudios) ? f.includedStudios.slice() : [];
                    state.settings.excludedStudios = Array.isArray(f.excludedStudios) ? f.excludedStudios.slice() : [];
                    state.settings.includedFsk = Array.isArray(f.includedFsk) ? f.includedFsk.slice() : [];
                    state.settings.excludedFsk = Array.isArray(f.excludedFsk) ? f.excludedFsk.slice() : [];
                    state.settings.onlyVipStreams = Boolean(f.onlyVipStreams);
                    if (typeof f.filtersActive === "boolean") state.settings.filtersActive = f.filtersActive;
                    if (typeof f.showUnreleased === "boolean") state.settings.showUnreleased = f.showUnreleased;
                    const filterMount = document.getElementById("floatingFilterMount");
                    if (filterMount && typeof buildFloatingFilterBarHtml === "function") {
                      tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
                    }
                  }
                  if (filtersChanged && typeof clearClientMediaCaches === "function") clearClientMediaCaches();
                }
                lastAppliedViewSig = sig;
                if (ev.viewKind === "wishlist" && typeof loadWishlist === "function") {
                  loadWishlist(ev.refId || "root", false);
                } else if (ev.viewKind === "collection" && ev.refId && typeof openCollectionView === "function") {
                  openCollectionView(ev.refId, ev.sort || null);
                } else if (ev.viewKind === "universe" && ev.refId && typeof openUniverseView === "function") {
                  openUniverseView(ev.refId, ev.sort || null);
                } else if (ev.viewKind === "person" && ev.refId && typeof openPersonView === "function") {
                  openPersonView(ev.refId, String(ev.refName || ev.searchQuery || ""), ev.sort || null);
                } else if (ev.viewKind === "search" && ev.searchQuery) {
                  if (typeof runSearch === "function") {
                    runSearch(false, String(ev.searchQuery), ev.searchScope || "all", false, Number(ev.page || 1));
                  }
                } else {
                  if (typeof loadDiscover === "function") {
                    loadDiscover(
                      ev.mediaType || state.type || "m",
                      ev.genreId || "all",
                      ev.mode || state.mode || "trend",
                      ev.sort || state.sort || "default",
                      false,
                      false,
                      Number(ev.page || 1)
                    );
                  }
                }
              }
            } else if (ev.type === "scroll:anchor") {
              const tmdbId = String(ev.tmdbId || "").replace(/[^0-9]/g, "");
              const mType = ev.mediaType === "s" ? "s" : (ev.mediaType === "m" ? "m" : "");
              const targetPage = Math.max(1, Number(ev.pageNum || 1));
              if (focusCardOnTvById(tmdbId, mType)) {
                pendingRemoteScrollAnchor = null;
                if (pendingRemoteScrollTimer) { clearTimeout(pendingRemoteScrollTimer); pendingRemoteScrollTimer = null; }
              } else {
                if (tmdbId && targetPage > 1 && Number(state.page || 1) !== targetPage && !state.loadingMore) {
                  pendingRemoteScrollAnchor = { tmdbId, mType, attempts: 0 };
                  if (state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
                    runSearch(false, state.searchQuery, state.searchScope || "all", false, targetPage);
                  } else if (typeof loadDiscover === "function") {
                    loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, targetPage);
                  }
                  if (pendingRemoteScrollTimer) clearTimeout(pendingRemoteScrollTimer);
                  const tryFocusPendingAnchor = () => {
                    pendingRemoteScrollTimer = null;
                    if (!tvReceiverActive || !pendingRemoteScrollAnchor) {
                      pendingRemoteScrollAnchor = null;
                      return;
                    }
                    if (focusCardOnTvById(pendingRemoteScrollAnchor.tmdbId, pendingRemoteScrollAnchor.mType)) {
                      pendingRemoteScrollAnchor = null;
                      return;
                    }
                    pendingRemoteScrollAnchor.attempts++;
                    if (pendingRemoteScrollAnchor.attempts < 20) {
                      pendingRemoteScrollTimer = setTimeout(tryFocusPendingAnchor, 160);
                    } else {
                      pendingRemoteScrollAnchor = null;
                    }
                  };
                  pendingRemoteScrollTimer = setTimeout(tryFocusPendingAnchor, 220);
                } else if (typeof ev.ratio === "number" && ev.ratio >= 0 && ev.ratio <= 1) {
                  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                  const scrollBeh = typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "auto";
                  window.scrollTo({ top: Math.round(maxScroll * ev.ratio), behavior: scrollBeh });
                }
              }
            } else if (ev.type === "detail:open") {
              const tmdbId = Number(ev.tmdbId || 0);
              const mType = ev.mediaType === "s" ? "s" : "m";
              if (tmdbId > 0 && typeof openDetails === "function") {
                if (state.sidebarOpen && typeof closeFilterSidebar === "function") closeFilterSidebar(true);
                openDetails(mType, tmdbId, Boolean(ev.autoOpenTrailer));
              }
            } else if (ev.type === "detail:close") {
              if (document.getElementById("modalRoot")?.firstElementChild && typeof closeDetailModal === "function") {
                closeDetailModal();
              }
            } else if (ev.type === "trailer:control") {
              const hasDetailModal = Boolean(document.getElementById("detailHeroStageEl"));
              const heroStageEl = document.getElementById("heroStageEl");
              const heroTrailerActive = Boolean(!hasDetailModal && heroStageEl && heroStageEl.classList.contains("is-trailer-foreground-mode"));
              if (ev.action === "toggle") {
                if (hasDetailModal && typeof toggleDetailCinemaPlayPauseClient === "function") {
                  toggleDetailCinemaPlayPauseClient();
                } else if (heroTrailerActive && typeof toggleHeroCinemaPlayPauseClient === "function") {
                  toggleHeroCinemaPlayPauseClient();
                } else if (!hasDetailModal && typeof enterHeroForegroundTrailerModeClient === "function") {
                  enterHeroForegroundTrailerModeClient();
                }
              } else if (ev.action === "open") {
                if (hasDetailModal && typeof enterDetailForegroundTrailerModeClient === "function") {
                  enterDetailForegroundTrailerModeClient();
                } else if (!hasDetailModal && typeof enterHeroForegroundTrailerModeClient === "function") {
                  enterHeroForegroundTrailerModeClient();
                }
              } else if (ev.action === "close") {
                if (hasDetailModal && typeof exitDetailForegroundTrailerModeClient === "function") {
                  exitDetailForegroundTrailerModeClient();
                } else if (heroTrailerActive && typeof exitHeroForegroundTrailerModeClient === "function") {
                  exitHeroForegroundTrailerModeClient();
                }
              }
            } else if (ev.type === "season:select") {
              const sid = Number(ev.seriesId || 0);
              const sNum = Number(ev.seasonNum);
              if (sid > 0 && !isNaN(sNum) && typeof loadSeason === "function") {
                if (state.activeDetails && state.activeDetails.typeCode === "s" && Number(state.activeDetails.id) === sid && document.getElementById("seasonBox")) {
                  loadSeason(sid, sNum, false, false);
                }
              }
            } else if (ev.type === "remote:back") {
              if (!handleTelePortNativeBack() && typeof goBack === "function") {
                goBack();
              }
            }
          } catch (_e) {}
          remoteTvSyncReleaseTimer = setTimeout(() => { isRemoteTvSyncApplying = false; }, 350);
        }

        // --- Phone Controller Engine (Lazy discovery, WebRTC P2P primary + silent D1 fallback) ---
        function getCachedOnlineTvDevicesClient() {
          const myId = getOrCreateSyncDeviceId();
          return (cachedOnlineTvs || []).filter((d) => d && d.deviceId && d.deviceId !== myId);
        }

        function canShowCastToTvButtonClient() {
          return Boolean(state && state.isAuthenticated && !isCurrentDeviceTvModeClient() && getCachedOnlineTvDevicesClient().length > 0);
        }

        function updateDetailCastToTvButtonVisibility() {
          const btn = document.getElementById("detailCastToTvBtn");
          if (!btn) return;
          btn.style.display = canShowCastToTvButtonClient() ? "" : "none";
        }

        async function refreshTvSyncDevicesLazyClient(force = false) {
          if (!state || !state.isAuthenticated || isTvSyncSuppressedForOnboardingClient()) {
            cachedOnlineTvs = [];
            updateDetailCastToTvButtonVisibility();
            return [];
          }
          const isZeroWorkerOrOfflineTvList = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline
          );
          if (isZeroWorkerOrOfflineTvList) {
            updateDetailCastToTvButtonVisibility();
            return getCachedOnlineTvDevicesClient();
          }
          if (!force && isCurrentDeviceTvModeClient()) {
            updateDetailCastToTvButtonVisibility();
            return [];
          }
          const now = Date.now();
          if (!force && now - lastTvListFetchAt < 30000) {
            updateDetailCastToTvButtonVisibility();
            return getCachedOnlineTvDevicesClient();
          }
          if (tvListFetchPromise) return tvListFetchPromise;
          tvListFetchPromise = (async () => {
            try {
              const r = await apiFetchJson(API_BASE + "/tv-sync/presence", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "list" })
              });
              if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
                cachedOnlineTvs = [];
                lastTvListFetchAt = Date.now();
              } else if (r && r.ok && Array.isArray(r.devices)) {
                cachedOnlineTvs = r.devices;
                lastTvListFetchAt = Date.now();
              } else {
                lastTvListFetchAt = Date.now();
              }
            } catch (_e) {
              lastTvListFetchAt = Date.now();
            }
            tvListFetchPromise = null;
            updateDetailCastToTvButtonVisibility();
            if (state && state.sidebarOpen && state.sidebarTab === "tvsync" && typeof renderFilterSidebarContent === "function") {
              renderFilterSidebarContent(false, { subPanelOnly: true });
            }
            return getCachedOnlineTvDevicesClient();
          })();
          return tvListFetchPromise;
        }

        let phoneDisconnectGraceTimer = null;
        let phoneIceFinalizeTimer = null;
        let phoneP2pScrollTrailingTimer = null;

        function teardownPhonePeer(clearReconnect = false) {
          if (phoneSignalPollTimer) { clearTimeout(phoneSignalPollTimer); phoneSignalPollTimer = null; }
          if (phoneConnectFallbackTimer) { clearTimeout(phoneConnectFallbackTimer); phoneConnectFallbackTimer = null; }
          if (phoneDisconnectGraceTimer) { clearTimeout(phoneDisconnectGraceTimer); phoneDisconnectGraceTimer = null; }
          if (phoneIceFinalizeTimer) { clearTimeout(phoneIceFinalizeTimer); phoneIceFinalizeTimer = null; }
          if (phoneP2pHeartbeatTimer) { clearInterval(phoneP2pHeartbeatTimer); phoneP2pHeartbeatTimer = null; }
          if (clearReconnect && phoneP2pReconnectTimer) { clearTimeout(phoneP2pReconnectTimer); phoneP2pReconnectTimer = null; }
          try { if (phoneDataChannel) phoneDataChannel.close(); } catch (_e) {}
          try { if (phonePeerConn) phonePeerConn.close(); } catch (_e) {}
          phoneDataChannel = null;
          phonePeerConn = null;
        }

        function sendTvSyncPayloadFromPhone(eventObj, immediate = false) {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          // Sofortige Aktionen (detail:open, view:sync, remote:back) brechen hängende Scroll-Timer ab -> keine Event-Kollision!
          if (immediate) {
            if (phoneScrollThrottleTimer) {
              clearTimeout(phoneScrollThrottleTimer);
              phoneScrollThrottleTimer = null;
            }
            if (phoneP2pScrollTrailingTimer) {
              clearTimeout(phoneP2pScrollTrailingTimer);
              phoneP2pScrollTrailingTimer = null;
            }
          }
          if (phoneDataChannel && phoneDataChannel.readyState === "open") {
            try {
              phoneDataChannel.send(JSON.stringify(eventObj));
              return;
            } catch (_e) {}
          }
          // Fallback Relay via D1 (0 KV writes, server-seitig streng monotoner seq)
          const targetTvId = phoneControllingTvId;
          const doPush = () => {
            if (!phoneControllingTvId || phoneControllingTvId !== targetTvId) return;
            apiFetchJson(API_BASE + "/tv-sync/state", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "push", targetTvId, event: eventObj })
            }).then((r) => {
              if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
                if (phoneControllingTvId === targetTvId) {
                  cachedOnlineTvs = [];
                  stopPhoneTvControlClient(true);
                  showHudToast("🔐 Sitzung abgelaufen – TV-Steuerung getrennt. Bitte neu anmelden.");
                }
              }
            }).catch(() => {});
          };
          if (immediate) {
            doPush();
          } else {
            if (phoneScrollThrottleTimer) clearTimeout(phoneScrollThrottleTimer);
            phoneScrollThrottleTimer = setTimeout(() => {
              phoneScrollThrottleTimer = null;
              doPush();
            }, 420);
          }
        }

        function schedulePhoneP2pReconnectAttempt(targetTvId, targetTvLabel, delayMs = 8000) {
          if (!targetTvId || phoneControllingTvId !== targetTvId || typeof RTCPeerConnection === "undefined") return;
          if (phoneP2pReconnectTimer) clearTimeout(phoneP2pReconnectTimer);
          phoneP2pReconnectTimer = setTimeout(() => {
            phoneP2pReconnectTimer = null;
            if (phoneControllingTvId !== targetTvId || phoneTransportMode === "p2p" || document.hidden) return;
            initiatePhoneWebRtcUpgradeClient(targetTvId, targetTvLabel, true);
          }, delayMs);
        }

        async function initiatePhoneWebRtcUpgradeClient(targetTvId, targetTvLabel, isSilentReconnect = false) {
          if (!targetTvId || phoneControllingTvId !== targetTvId || typeof RTCPeerConnection === "undefined") return;
          teardownPhonePeer(false);

          if (!isSilentReconnect) {
            // Nach 3s sofort im Relay steuerbar, OHNE den laufenden P2P-Handshake abzubrechen!
            // Sobald der TV auf das Offer antwortet, schaltet die Leitung nahtlos im Hintergrund auf P2P um.
            phoneConnectFallbackTimer = setTimeout(() => {
              phoneConnectFallbackTimer = null;
              if (phoneControllingTvId === targetTvId && phoneTransportMode === "connecting") {
                phoneTransportMode = "relay";
                renderSofaRemoteDock();
                showHudToast("📺 Verbunden mit " + targetTvLabel + " (P2P-Upgrade läuft…)");
                if (!phoneInitialViewSyncedForSession) {
                  phoneInitialViewSyncedForSession = true;
                  notifyTvSyncViewChangedClient();
                }
              }
            }, 3000);
          }

          try {
            const pc = new RTCPeerConnection(RTC_CONFIG);
            phonePeerConn = pc;
            const ch = pc.createDataChannel("teleport-tv-sync", { ordered: true });
            phoneDataChannel = ch;
            const gatheredIce = [];

            pc.onicecandidate = (ev) => {
              if (!ev.candidate) return;
              gatheredIce.push(ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
            };

            const handlePhonePeerDrop = () => {
              if (phonePeerConn !== pc) return;
              const wasP2p = phoneTransportMode === "p2p";
              teardownPhonePeer(false);
              if (phoneControllingTvId === targetTvId) {
                phoneTransportMode = "relay";
                renderSofaRemoteDock();
                if (wasP2p) {
                  schedulePhoneP2pReconnectAttempt(targetTvId, targetTvLabel, 8000);
                }
              }
            };

            ch.onopen = () => {
              if (phonePeerConn !== pc || phoneControllingTvId !== targetTvId) return;
              if (phoneConnectFallbackTimer) { clearTimeout(phoneConnectFallbackTimer); phoneConnectFallbackTimer = null; }
              if (phoneSignalPollTimer) { clearTimeout(phoneSignalPollTimer); phoneSignalPollTimer = null; }
              if (phoneP2pReconnectTimer) { clearTimeout(phoneP2pReconnectTimer); phoneP2pReconnectTimer = null; }
              const upgradedFromRelay = phoneTransportMode === "relay";
              phoneTransportMode = "p2p";
              phoneP2pLastPongAt = Date.now();
              if (phoneP2pHeartbeatTimer) clearInterval(phoneP2pHeartbeatTimer);
              phoneP2pHeartbeatTimer = setInterval(() => {
                if (phonePeerConn !== pc || phoneControllingTvId !== targetTvId || ch.readyState !== "open") {
                  if (phoneP2pHeartbeatTimer) { clearInterval(phoneP2pHeartbeatTimer); phoneP2pHeartbeatTimer = null; }
                  return;
                }
                if (typeof document !== "undefined" && document.hidden) {
                  phoneP2pLastPongAt = Date.now();
                  return;
                }
                if ((Date.now() - phoneP2pLastPongAt) > 36000) {
                  handlePhonePeerDrop();
                  return;
                }
                try { ch.send(JSON.stringify({ type: "p2p:ping", ts: Date.now() })); } catch (_pe) { handlePhonePeerDrop(); }
              }, 15000);
              renderSofaRemoteDock();
              showHudToast(upgradedFromRelay
                ? ("⚡ Direkt-WLAN (P2P) mit " + targetTvLabel + " aktiv")
                : ("⚡ Direkt mit " + targetTvLabel + " verbunden (WLAN P2P)"));
              if (!phoneInitialViewSyncedForSession) {
                phoneInitialViewSyncedForSession = true;
                notifyTvSyncViewChangedClient();
              }
            };

            ch.onmessage = (msgEv) => {
              phoneP2pLastPongAt = Date.now();
              try {
                const parsed = JSON.parse(String(msgEv.data || "{}"));
                if (parsed && parsed.type === "p2p:pong") return;
              } catch (_e) {}
            };

            ch.onclose = handlePhonePeerDrop;
            pc.onconnectionstatechange = () => {
              if (phonePeerConn !== pc) return;
              if (pc.connectionState === "connected") {
                if (phoneDisconnectGraceTimer) { clearTimeout(phoneDisconnectGraceTimer); phoneDisconnectGraceTimer = null; }
                return;
              }
              if (pc.connectionState === "failed" || pc.connectionState === "closed") {
                handlePhonePeerDrop();
                return;
              }
              if (pc.connectionState === "disconnected") {
                if (phoneDisconnectGraceTimer) clearTimeout(phoneDisconnectGraceTimer);
                phoneDisconnectGraceTimer = setTimeout(() => {
                  phoneDisconnectGraceTimer = null;
                  if (phonePeerConn === pc && pc.connectionState === "disconnected") {
                    handlePhonePeerDrop();
                  }
                }, 3500);
              }
            };

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await waitForIceGatheringComplete(pc, 1500, 350);
            if (phonePeerConn !== pc || phoneControllingTvId !== targetTvId) return;
            const finalOffer = pc.localDescription || offer;
            const offerRes = await apiFetchJson(API_BASE + "/tv-sync/signal", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "offer",
                targetTvId,
                controllerId: getOrCreateSyncDeviceId(),
                controllerLabel: getFriendlyDeviceLabel(),
                offer: { type: finalOffer.type, sdp: finalOffer.sdp },
                ice: gatheredIce.slice(0, 20)
              })
            });
            if (phonePeerConn !== pc || phoneControllingTvId !== targetTvId) return;
            if (offerRes && (offerRes._httpStatus === 401 || offerRes._httpStatus === 403 || offerRes._authError)) {
              cachedOnlineTvs = [];
              stopPhoneTvControlClient(true);
              showHudToast("🔐 Sitzung abgelaufen – TV-Verbindung abgebrochen. Bitte neu anmelden.");
              return;
            }
            if (!offerRes || !offerRes.ok) {
              teardownPhonePeer(false);
              if (phoneControllingTvId === targetTvId) {
                phoneTransportMode = "relay";
                renderSofaRemoteDock();
                if (!phoneInitialViewSyncedForSession) {
                  phoneInitialViewSyncedForSession = true;
                  notifyTvSyncViewChangedClient();
                }
              }
              return;
            }

            const expectedOfferCreatedAt = Number(offerRes.offerCreatedAt || 0);
            let appliedAnswer = false;
            let appliedIceCount = 0;
            let phoneSignalPollInFlight = false;
            const signalPollStartedAt = Date.now();
            const runPhoneSignalPollTick = async () => {
              if (!phoneControllingTvId || phoneControllingTvId !== targetTvId || phoneTransportMode === "p2p" || phonePeerConn !== pc) {
                if (phoneSignalPollTimer) { clearTimeout(phoneSignalPollTimer); phoneSignalPollTimer = null; }
                return;
              }
              const elapsedMs = Date.now() - signalPollStartedAt;
              if (elapsedMs > 26000) {
                if (phoneSignalPollTimer) { clearTimeout(phoneSignalPollTimer); phoneSignalPollTimer = null; }
                if (phoneTransportMode !== "p2p" && phonePeerConn === pc) {
                  teardownPhonePeer(false);
                }
                return;
              }
              const baseSignalIntervalMs = elapsedMs < 6000 ? 1000 : 2000;
              if ((typeof document !== "undefined" && document.hidden) || phoneSignalPollInFlight) {
                phoneSignalPollTimer = setTimeout(runPhoneSignalPollTick, baseSignalIntervalMs);
                return;
              }
              phoneSignalPollInFlight = true;
              let nextSignalDelayMs = baseSignalIntervalMs;
              try {
                const r = await apiFetchJson(API_BASE + "/tv-sync/signal", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "poll", targetTvId })
                });
                if (phonePeerConn !== pc || phoneTransportMode === "p2p") {
                  phoneSignalPollTimer = null;
                  return;
                }
                if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
                  phoneSignalPollTimer = null;
                  cachedOnlineTvs = [];
                  stopPhoneTvControlClient(true);
                  showHudToast("🔐 Sitzung abgelaufen – TV-Verbindung getrennt.");
                  return;
                }
                if (!r || !r.ok) {
                  nextSignalDelayMs = 2500;
                }
                const sig = r && r.ok ? r.signal : null;
                const sigMatchesOffer = !expectedOfferCreatedAt || Number(sig?.createdAt || 0) === expectedOfferCreatedAt;
                if (sig && sig.answer && sigMatchesOffer && !appliedAnswer && phonePeerConn === pc) {
                  appliedAnswer = true;
                  await pc.setRemoteDescription(new RTCSessionDescription(sig.answer));
                  if (Array.isArray(sig.answerIce) && phonePeerConn === pc) {
                    for (let i = appliedIceCount; i < sig.answerIce.length; i++) {
                      try { await pc.addIceCandidate(new RTCIceCandidate(sig.answerIce[i])); } catch (_e) {}
                    }
                    appliedIceCount = sig.answerIce.length;
                  }
                  // TV sendet Answer + alle ICE-Kandidaten gebündelt -> sekündliches Signaling-Polling sofort beenden!
                  if (phoneSignalPollTimer) { clearTimeout(phoneSignalPollTimer); phoneSignalPollTimer = null; }
                  const remainingIceWaitMs = Math.max(4000, 26000 - (Date.now() - signalPollStartedAt));
                  if (phoneIceFinalizeTimer) clearTimeout(phoneIceFinalizeTimer);
                  phoneIceFinalizeTimer = setTimeout(() => {
                    phoneIceFinalizeTimer = null;
                    if (phonePeerConn === pc && phoneTransportMode !== "p2p") {
                      teardownPhonePeer(false);
                    }
                  }, remainingIceWaitMs);
                  return;
                }
              } catch (_e) {
                nextSignalDelayMs = 2500;
              } finally {
                phoneSignalPollInFlight = false;
              }
              if (phoneControllingTvId === targetTvId && phoneTransportMode !== "p2p" && phonePeerConn === pc && !appliedAnswer) {
                phoneSignalPollTimer = setTimeout(runPhoneSignalPollTick, nextSignalDelayMs);
              } else {
                phoneSignalPollTimer = null;
              }
            };
            phoneSignalPollTimer = setTimeout(runPhoneSignalPollTick, 1000);
          } catch (_e) {
            teardownPhonePeer(false);
            if (phoneControllingTvId === targetTvId) {
              phoneTransportMode = "relay";
              renderSofaRemoteDock();
              if (!phoneInitialViewSyncedForSession) {
                phoneInitialViewSyncedForSession = true;
                notifyTvSyncViewChangedClient();
              }
            }
          }
        }

        async function startPhoneTvControlClient(targetTvId, targetTvLabel) {
          if (!state || !state.isAuthenticated) {
            showHudToast("🔐 Bitte zuerst anmelden.");
            return;
          }
          const tvs = getCachedOnlineTvDevicesClient();
          const chosen = tvs.find((d) => d.deviceId === targetTvId) || tvs[0];
          if (!chosen) {
            showHudToast("📺 Kein aktiver Fernseher im selben Konto gefunden.");
            return;
          }
          stopPhoneTvControlClient(true);
          phoneControllingTvId = chosen.deviceId;
          phoneControllingTvLabel = targetTvLabel || chosen.deviceLabel || "Fernseher";
          phoneTransportMode = "connecting";
          phoneInitialViewSyncedForSession = false;
          sofaDockCollapsed = false;
          attachPhoneTvSyncScrollListenerClient();
          syncTvReceiverLifecycle();
          renderSofaRemoteDock();
          if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
            renderFilterSidebarContent(false);
          }
          // Laufenden Handy-Trailer sofort stumm/aus (Echo-Schutz)
          if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
            stopDetailBackgroundVideoTeaserClient();
          }

          // WebRTC P2P Handshake starten (0 Worker-Last nach Aufbau), nach 3s sofort über Relay steuerbar + nahtloses P2P-Upgrade
          if (typeof RTCPeerConnection === "undefined") {
            phoneTransportMode = "relay";
            phoneInitialViewSyncedForSession = true;
            renderSofaRemoteDock();
            showHudToast("📺 Verbunden mit " + phoneControllingTvLabel + " (Relay-Modus)");
            notifyTvSyncViewChangedClient();
            return;
          }
          initiatePhoneWebRtcUpgradeClient(chosen.deviceId, phoneControllingTvLabel, false);
        }

        function stopPhoneTvControlClient(silent = false) {
          const wasActive = Boolean(phoneControllingTvId);
          detachPhoneTvSyncScrollListenerClient();
          teardownPhonePeer(true);
          if (phoneScrollThrottleTimer) { clearTimeout(phoneScrollThrottleTimer); phoneScrollThrottleTimer = null; }
          if (phoneP2pScrollTrailingTimer) { clearTimeout(phoneP2pScrollTrailingTimer); phoneP2pScrollTrailingTimer = null; }
          if (phoneDebouncedViewSyncTimer) { clearTimeout(phoneDebouncedViewSyncTimer); phoneDebouncedViewSyncTimer = null; }
          phoneControllingTvId = "";
          phoneControllingTvLabel = "";
          phoneTransportMode = "off";
          phoneInitialViewSyncedForSession = false;
          phoneLastSentAnchorKey = "";
          phoneLastSentViewSig = "";
          renderSofaRemoteDock();
          syncTvReceiverLifecycle();
          if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
            renderFilterSidebarContent(false);
          }
          if (wasActive && !silent) {
            showHudToast("📺 TV-Fernsteuerung beendet.");
          }
        }

        let castItemToTvInFlight = false;

        async function castItemToTvClient(mediaType, tmdbId, title) {
          if (castItemToTvInFlight) return;
          if (!state || !state.isAuthenticated) {
            showHudToast("🔐 Bitte zuerst anmelden.");
            return;
          }
          castItemToTvInFlight = true;
          try {
            const tvs = await refreshTvSyncDevicesLazyClient(false);
            const targetId = phoneControllingTvId || (tvs[0] && tvs[0].deviceId) || "";
            const targetLabel = phoneControllingTvLabel || (tvs[0] && tvs[0].deviceLabel) || "Fernseher";
            if (!targetId) {
              showHudToast("📺 Kein aktiver Fernseher im Konto gefunden.");
              return;
            }
            const ev = { type: "detail:open", mediaType: mediaType === "s" ? "s" : "m", tmdbId: Number(tmdbId), autoOpenTrailer: false };
            if (phoneControllingTvId === targetId && phoneDataChannel && phoneDataChannel.readyState === "open") {
              try {
                phoneDataChannel.send(JSON.stringify(ev));
                showHudToast("📺 „" + (title || "Titel") + "“ am " + targetLabel + " geöffnet");
                return;
              } catch (_e) {}
            }
            const isZeroWorkerOrOfflineRelay = Boolean(
              (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
              (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
              window._tpLastWorkerOffline
            );
            if (isZeroWorkerOrOfflineRelay) {
              showHudToast("📴 Offline / 0-Worker-Modus: TV-Relay ohne aktive P2P-Verbindung nicht verfügbar.");
              return;
            }
            const r = await apiFetchJson(API_BASE + "/tv-sync/state", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "push", targetTvId: targetId, event: ev })
            });
            if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
              cachedOnlineTvs = [];
              if (phoneControllingTvId === targetId) stopPhoneTvControlClient(true);
              showHudToast("🔐 Sitzung abgelaufen – Bitte neu anmelden.");
              return;
            }
            if (!r || !r.ok) {
              showHudToast("⚠️ " + (r?.error || "Konnte Titel nicht an den Fernseher senden."));
              return;
            }
            showHudToast("📺 „" + (title || "Titel") + "“ wird am " + targetLabel + " geöffnet");
          } catch (_e) {
            showHudToast("⚠️ Konnte Titel nicht an den Fernseher senden.");
          } finally {
            castItemToTvInFlight = false;
          }
        }

        // --- Semantic Scroll & View Emitters ---
        function findCenterCatalogCardForSync() {
          const vh = window.innerHeight || 720;
          const vw = window.innerWidth || 390;
          const targetY = vh * 0.42;
          const targetX = vw * 0.5;
          // O(1) Fast-Path via Browser-Hit-Test (spart lineare getBoundingClientRect-Schleife über hunderte Karten)
          if (typeof document.elementFromPoint === "function") {
            const probePoints = [
              [targetX, targetY],
              [targetX, vh * 0.30],
              [targetX, vh * 0.56]
            ];
            for (let p = 0; p < probePoints.length; p++) {
              const hitEl = document.elementFromPoint(probePoints[p][0], probePoints[p][1]);
              const hitCard = hitEl && hitEl.closest ? hitEl.closest(".card[data-card-id]") : null;
              if (hitCard && hitCard.closest("#resultsGridContainer, #appRoot")) {
                return hitCard;
              }
            }
          }
          const cards = document.querySelectorAll("#resultsGridContainer .card[data-card-id], #appRoot .card[data-card-id]");
          if (!cards || !cards.length) return null;
          let best = null;
          let bestDist = Infinity;
          for (let i = 0; i < cards.length; i++) {
            const rect = cards[i].getBoundingClientRect();
            if (rect.bottom < 0) continue;
            if (rect.top > vh) {
              if (best !== null) break;
              continue;
            }
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const dist = Math.abs(cy - targetY) * 1.4 + Math.abs(cx - targetX) * 0.4;
            if (dist < bestDist) {
              bestDist = dist;
              best = cards[i];
            }
          }
          return best;
        }

        function isPhoneScrollOverlayBlockingClient() {
          return Boolean(
            (state && state.sidebarOpen) ||
            document.getElementById("modalRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("tpWebStreamPlayerOverlay") ||
            document.getElementById("tpV1KeyringModalOverlay")
          );
        }

        let lastP2pScrollEmitAt = 0;
        let phoneP2pScrollRafPending = false;
        let phoneTvSyncScrollListenerAttached = false;

        function onPhoneTvSyncWindowScrollClient() {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          if (isPhoneScrollOverlayBlockingClient()) return;
          const now = Date.now();
          const isP2p = phoneDataChannel && phoneDataChannel.readyState === "open";
          const emitAnchor = () => {
            if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
            if (isPhoneScrollOverlayBlockingClient()) return;
            const card = findCenterCatalogCardForSync();
            const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
            const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
            if (card) {
              const tmdbId = card.getAttribute("data-card-id") || "";
              const mediaType = card.getAttribute("data-card-type") || state.type || "m";
              const pageNum = Math.max(1, Number(card.getAttribute("data-page-num") || state.page || 1));
              const key = mediaType + ":" + tmdbId;
              if (key === phoneLastSentAnchorKey) return;
              phoneLastSentAnchorKey = key;
              lastP2pScrollEmitAt = Date.now();
              // Im Relay-Modus wurde bereits einmalig 420ms entprellt -> direkt senden (kein Doppel-Throttle mehr!)
              sendTvSyncPayloadFromPhone({ type: "scroll:anchor", tmdbId, mediaType, pageNum, ratio }, true);
            }
          };
          const scheduleEmitAnchorRaf = () => {
            if (phoneP2pScrollRafPending) return;
            phoneP2pScrollRafPending = true;
            requestAnimationFrame(() => {
              phoneP2pScrollRafPending = false;
              emitAnchor();
            });
          };
          if (isP2p) {
            if (phoneP2pScrollTrailingTimer) {
              clearTimeout(phoneP2pScrollTrailingTimer);
              phoneP2pScrollTrailingTimer = null;
            }
            if (now - lastP2pScrollEmitAt >= 130) {
              scheduleEmitAnchorRaf();
            } else {
              phoneP2pScrollTrailingTimer = setTimeout(() => {
                phoneP2pScrollTrailingTimer = null;
                scheduleEmitAnchorRaf();
              }, 160);
            }
          } else {
            if (phoneP2pScrollTrailingTimer) {
              clearTimeout(phoneP2pScrollTrailingTimer);
              phoneP2pScrollTrailingTimer = null;
            }
            if (phoneScrollThrottleTimer) clearTimeout(phoneScrollThrottleTimer);
            phoneScrollThrottleTimer = setTimeout(() => {
              phoneScrollThrottleTimer = null;
              scheduleEmitAnchorRaf();
            }, 420);
          }
        }

        function attachPhoneTvSyncScrollListenerClient() {
          if (phoneTvSyncScrollListenerAttached) return;
          phoneTvSyncScrollListenerAttached = true;
          window.addEventListener("scroll", onPhoneTvSyncWindowScrollClient, { passive: true });
        }

        function detachPhoneTvSyncScrollListenerClient() {
          if (!phoneTvSyncScrollListenerAttached) return;
          phoneTvSyncScrollListenerAttached = false;
          window.removeEventListener("scroll", onPhoneTvSyncWindowScrollClient);
        }

        function getCompactFilterPayload() {
          const s = (state && state.settings) || {};
          const out = {
            onlyVipStreams: Boolean(s.onlyVipStreams),
            filtersActive: s.filtersActive !== false,
            showUnreleased: Boolean(s.showUnreleased)
          };
          const arrKeys = [
            "includedGenres", "excludedGenres",
            "includedPlatforms", "excludedPlatforms",
            "includedEras", "excludedEras",
            "includedStudios", "excludedStudios",
            "includedFsk", "excludedFsk"
          ];
          for (const k of arrKeys) {
            if (Array.isArray(s[k]) && s[k].length > 0) out[k] = s[k];
          }
          return out;
        }

        function computeCompactFilterSig() {
          const s = (state && state.settings) || {};
          return JSON.stringify([
            s.includedGenres || [], s.excludedGenres || [],
            s.includedPlatforms || [], s.excludedPlatforms || [],
            s.includedEras || [], s.excludedEras || [],
            s.includedStudios || [], s.excludedStudios || [],
            s.includedFsk || [], s.excludedFsk || [],
            Boolean(s.onlyVipStreams),
            s.filtersActive !== false,
            Boolean(s.showUnreleased)
          ]);
        }

        let phoneDebouncedViewSyncTimer = null;

        function notifyTvSyncViewChangedClient(viewKind, extra = null) {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          const resolvedKind = viewKind || (
            state.currentView === "wishlist" ? "wishlist"
              : state.currentView === "collection" && state.currentCollectionId ? "collection"
                : state.currentView === "universe" && state.currentUniverseId ? "universe"
                  : state.currentView === "person" && state.currentPersonId ? "person"
                    : (state.isSearchMode ? "search" : "discover")
          );
          let refId = extra && extra.refId ? extra.refId : "";
          let refName = extra && extra.refName ? String(extra.refName) : "";
          if (!refId && resolvedKind === "wishlist") {
            refId = state.wlFolder || "root";
          } else if (!refId && resolvedKind === "collection") {
            refId = state.currentCollectionId || "";
            refName = refName || String(state.currentCollectionName || "");
          } else if (!refId && resolvedKind === "universe") {
            refId = state.currentUniverseId || "";
            refName = refName || String(state.currentUniverseName || "");
          } else if (!refId && resolvedKind === "person") {
            refId = state.currentPersonId || "";
            refName = refName || String(state.currentPersonName || "");
          }
          const ev = {
            type: "view:sync",
            viewKind: resolvedKind,
            mediaType: state.type || "m",
            genreId: state.genreId || "all",
            mode: state.mode || "trend",
            sort: state.sort || "default",
            searchQuery: state.isSearchMode ? String(state.searchQuery || "") : "",
            searchScope: state.searchScope || "all",
            page: Number(state.page || 1),
            filterSig: computeCompactFilterSig(),
            filters: getCompactFilterPayload()
          };
          if (refId) ev.refId = refId;
          if (refName) ev.refName = refName;
          const sig = JSON.stringify(ev);
          if (sig === phoneLastSentViewSig) return;
          if (phoneDebouncedViewSyncTimer) {
            clearTimeout(phoneDebouncedViewSyncTimer);
            phoneDebouncedViewSyncTimer = null;
          }
          if (extra && extra.debounced) {
            const delayMs = phoneTransportMode === "p2p" ? 350 : 900;
            phoneDebouncedViewSyncTimer = setTimeout(() => {
              phoneDebouncedViewSyncTimer = null;
              if (!phoneControllingTvId || isRemoteTvSyncApplying || sig === phoneLastSentViewSig) return;
              phoneLastSentViewSig = sig;
              phoneLastSentAnchorKey = "";
              sendTvSyncPayloadFromPhone(ev, true);
            }, delayMs);
            return;
          }
          phoneLastSentViewSig = sig;
          phoneLastSentAnchorKey = "";
          sendTvSyncPayloadFromPhone(ev, true);
        }

        function notifyTvSyncDetailOpenedClient(mediaType, tmdbId, autoOpenTrailer) {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          sendTvSyncPayloadFromPhone({
            type: "detail:open",
            mediaType: mediaType === "s" ? "s" : "m",
            tmdbId: Number(tmdbId),
            autoOpenTrailer: Boolean(autoOpenTrailer)
          }, true);
        }

        function notifyTvSyncSeasonSelectedClient(seriesId, seasonNum) {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          const sid = Number(seriesId || 0);
          const sNum = Number(seasonNum);
          if (sid <= 0 || isNaN(sNum)) return;
          sendTvSyncPayloadFromPhone({
            type: "season:select",
            seriesId: sid,
            seasonNum: sNum
          }, true);
        }

        function notifyTvSyncDetailClosedClient(trailerOnly) {
          if (!phoneControllingTvId || isRemoteTvSyncApplying) return;
          if (trailerOnly) {
            sendTvSyncPayloadFromPhone({ type: "trailer:control", action: "close" }, true);
          } else {
            sendTvSyncPayloadFromPhone({ type: "detail:close" }, true);
          }
        }

        function sendSofaRemoteCommandClient(cmd) {
          if (!phoneControllingTvId) return;
          if (cmd === "trailer") {
            sendTvSyncPayloadFromPhone({ type: "trailer:control", action: "toggle" }, true);
          } else if (cmd === "back") {
            sendTvSyncPayloadFromPhone({ type: "remote:back" }, true);
          } else if (cmd === "search") {
            if (document.getElementById("modalRoot")?.firstElementChild) {
              if (typeof closeDetailModalForViewNavigationClient === "function") closeDetailModalForViewNavigationClient();
              else if (typeof closeDetailModal === "function") closeDetailModal();
            }
            if (state && state.sidebarOpen && typeof closeFilterSidebar === "function") {
              closeFilterSidebar(true);
            }
            const inp = document.getElementById("searchInput");
            if (inp) {
              inp.focus();
              inp.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          }
        }

        function toggleSofaDockCollapsedClient() {
          sofaDockCollapsed = !sofaDockCollapsed;
          renderSofaRemoteDock();
        }

        function renderSofaRemoteDock() {
          let dock = document.getElementById("tvSofaRemoteDock");
          if (!phoneControllingTvId) {
            if (dock) {
              dock.classList.remove("is-visible");
              tpClearElClient(dock);
              if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
                invalidateSpatialVisibleFocusablesCache();
              }
            }
            return;
          }
          if (!dock) {
            dock = document.createElement("div");
            dock.id = "tvSofaRemoteDock";
            document.body.appendChild(dock);
          }
          dock.classList.add("is-visible");
          dock.classList.toggle("is-collapsed", sofaDockCollapsed);
          const dotCls = phoneTransportMode === "p2p" ? "" : (phoneTransportMode === "relay" ? " is-relay" : " is-connecting");
          const modeTxt = phoneTransportMode === "p2p" ? "P2P" : (phoneTransportMode === "relay" ? "Sync" : "…");
          if (sofaDockCollapsed) {
            tpMountSafeTemplateClient(dock, '<button type="button" class="tv-sofa-btn" onclick="toggleSofaDockCollapsedClient()" title="TV-Fernbedienung ausklappen">' +
                '<span class="tv-sync-dot' + dotCls + '"></span> 📺 ' + esc(phoneControllingTvLabel) + ' ▲' +
              '</button>');
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            return;
          }
          tpMountSafeTemplateClient(dock, '<div class="tv-sofa-meta">' +
              '<span class="tv-sync-dot' + dotCls + '"></span>' +
              '<span>📺 ' + esc(phoneControllingTvLabel) + ' <small style="opacity:0.7">(' + modeTxt + ')</small></span>' +
            '</div>' +
            '<div class="tv-sofa-actions">' +
              '<button type="button" class="tv-sofa-btn" onclick="sendSofaRemoteCommandClient(\\'trailer\\')" title="Trailer am TV starten/pausieren">⏯</button>' +
              '<button type="button" class="tv-sofa-btn" onclick="sendSofaRemoteCommandClient(\\'back\\')" title="Zurück am TV">⬅</button>' +
              '<button type="button" class="tv-sofa-btn" onclick="sendSofaRemoteCommandClient(\\'search\\')" title="Suche öffnen">🔍</button>' +
              '<button type="button" class="tv-sofa-btn" onclick="toggleSofaDockCollapsedClient()" title="Dock minimieren">▼</button>' +
              '<button type="button" class="tv-sofa-btn is-danger" onclick="stopPhoneTvControlClient(false)" title="TV-Steuerung trennen">✖</button>' +
            '</div>');
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        }

        function getTvSyncSidebarBadgeTextClient() {
          if (phoneControllingTvId) return "Aktiv ✓";
          if (tvReceiverActive) return "Empfang ✓";
          const cnt = getCachedOnlineTvDevicesClient().length;
          return cnt > 0 ? (cnt + " TV") : "Bereit";
        }

        function buildTvSyncSidebarSubPanelHtmlClient() {
          if (!state || !state.isAuthenticated) {
            return '<div class="tv-sync-panel-box">' +
              '<div style="font-size:12.5px;font-weight:700;color:var(--text)">🔐 Konto-Anmeldung erforderlich</div>' +
              '<div style="font-size:11.5px;color:var(--muted);line-height:1.45">Melde Handy und Fernseher im selben TelePort-Konto an — danach verbinden sich beide Geräte automatisch ohne Codes.</div>' +
              '<button type="button" id="sbTvSyncLoginBtn" class="btn blue" onclick="closeFilterSidebar();openAccountModal()">' + (isCurrentDeviceTvModeClient() ? '🔐 Konto / V1-TV-Kopplung öffnen' : '🔐 Jetzt anmelden') + '</button>' +
            '</div>';
          }
          const tvs = getCachedOnlineTvDevicesClient();
          const receiverOn = isTvReceiverEnabledByPref();
          let html = '<div style="display:flex;flex-direction:column;gap:10px">';

          // Abschnitt 1: Handy steuert TV
          if (!isCurrentDeviceTvModeClient()) {
            html += '<div class="tv-sync-panel-box">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
                '<span style="font-size:12.5px;font-weight:800;color:#0284c7">📱 Fernseher in deinem Konto</span>' +
                '<button type="button" id="sbTvSyncRefreshBtn" class="btn" style="padding:4px 9px;font-size:11px" onclick="refreshTvSyncDevicesLazyClient(true)">🔄 Aktualisieren</button>' +
              '</div>';
            if (phoneControllingTvId) {
              const modeLabel = phoneTransportMode === "p2p" ? "⚡ Direkt im WLAN (0 Worker-Last)" : (phoneTransportMode === "relay" ? "☁️ Relay-Sync aktiv" : "⏳ Verbinde...");
              html += '<div class="tv-sync-device-item is-selected">' +
                '<div style="min-width:0"><div style="font-size:12.5px;font-weight:800;color:var(--text)">📺 ' + esc(phoneControllingTvLabel) + '</div><div style="font-size:11px;color:#10b981;font-weight:700">' + modeLabel + '</div></div>' +
                '<button type="button" id="sbTvSyncDisconnectBtn" class="btn danger" style="padding:6px 10px;font-size:11.5px" onclick="stopPhoneTvControlClient(false)">⏹ Trennen</button>' +
              '</div>';
            } else if (tvs.length === 0) {
              html += '<div style="font-size:11.5px;color:var(--muted);line-height:1.45">Aktuell ist kein Fernseher online. Öffne TelePort auf deinem Fire TV / Android TV im selben Konto (oder aktiviere unten den TV-Empfang auf einem zweiten Bildschirm).</div>';
            } else {
              html += tvs.map((tv, idx) =>
                '<div class="tv-sync-device-item">' +
                  '<div style="display:flex;align-items:center;gap:7px;min-width:0">' +
                    '<span class="tv-sync-dot"></span>' +
                    '<div style="font-size:12.5px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(tv.deviceLabel || "Fernseher") + '</div>' +
                  '</div>' +
                  '<button type="button" id="sbTvSyncConnect_' + idx + '" class="btn blue" style="padding:6px 11px;font-size:11.5px" onclick="startPhoneTvControlClient(\\'' + escJs(tv.deviceId) + '\\',\\'' + escJs(tv.deviceLabel || "Fernseher") + '\\')">📺 Live steuern</button>' +
                '</div>'
              ).join("");
            }
            html += '</div>';
          }

          // Abschnitt 2: Diesen Bildschirm als TV-Empfänger freigeben
          html += '<div class="tv-sync-panel-box">' +
            '<div style="font-size:12.5px;font-weight:800;color:var(--text)">📺 Diesen Bildschirm steuern lassen</div>' +
            '<div style="font-size:11.5px;color:var(--muted);line-height:1.45">Erlaubt deinem Smartphone im selben Konto, Cover-Scroll, Suche, Filter und Detailansichten auf diesem Bildschirm live zu steuern.</div>' +
            '<button type="button" id="sbTvSyncReceiverToggleBtn" class="btn ' + (receiverOn ? 'blue' : '') + '" style="justify-content:space-between" onclick="setTvReceiverEnabledByPrefClient(' + (receiverOn ? 'false' : 'true') + ')">' +
              '<span>📺 TV-Fernsteuerung zulassen</span>' +
              '<b>' + (receiverOn ? 'EIN ✓' : 'AUS') + '</b>' +
            '</button>' +
          '</div>';

          html += '</div>';
          return html;
        }

        function unregisterTvPresenceBeforeLogoutClient() {
          if (tvReceiverActive) {
            unregisterTvPresenceBeacon();
            tvReceiverActive = false;
            if (tvPresenceTimer) { clearInterval(tvPresenceTimer); tvPresenceTimer = null; }
            if (tvSignalPollTimer) { clearTimeout(tvSignalPollTimer); tvSignalPollTimer = null; }
            if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
            resetTvReceiverSyncState();
            teardownTvReceiverPeer();
          }
        }

        function onTelePortAuthChanged() {
          if (!state || !state.isAuthenticated) {
            stopPhoneTvControlClient(true);
            cachedOnlineTvs = [];
          }
          syncTvReceiverLifecycle();
          updateDetailCastToTvButtonVisibility();
        }

        // Lifecycle Listeners (zero polling while backgrounded, clean unregister on unload)
        document.addEventListener("visibilitychange", () => {
          syncNativeKeepScreenOnClient();
          if (document.hidden) {
            if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
            return;
          }
          markTvReceiverActivity();
          if (tvReceiverActive) {
            if (tvP2pConnected) {
              tvLastP2pMsgAt = Math.max(tvLastP2pMsgAt, Date.now() - 20000);
            } else {
              const needImmediateRefresh = tvLastPresenceRefreshAt === 0 || (Date.now() - tvLastPresenceRefreshAt) >= 120000;
              if (!tvStatePollTimer || needImmediateRefresh) {
                scheduleTvReceiverPollLoops(needImmediateRefresh);
              }
            }
          }
          if (phoneControllingTvId) {
            if (phoneTransportMode === "p2p" && phoneDataChannel && phoneDataChannel.readyState === "open") {
              phoneP2pLastPongAt = Math.max(phoneP2pLastPongAt, Date.now() - 20000);
              try {
                phoneDataChannel.send(JSON.stringify({ type: "p2p:ping", ts: Date.now() }));
              } catch (_pe) {
                if (typeof schedulePhoneP2pReconnectAttempt === "function") {
                  schedulePhoneP2pReconnectAttempt(phoneControllingTvId, phoneControllingTvLabel, 1200);
                }
              }
            } else if (phoneTransportMode === "relay" && !phonePeerConn) {
              schedulePhoneP2pReconnectAttempt(phoneControllingTvId, phoneControllingTvLabel, 1500);
            }
          }
        });
        window.addEventListener("pagehide", () => {
          if (tvReceiverActive) unregisterTvPresenceBeacon();
        });
        ["keydown", "pointerdown"].forEach((evName) => {
          window.addEventListener(evName, markTvReceiverActivity, { passive: true });
        });

        // Hardware-Zurück-Taste aus der nativen Android/Fire-TV-APK sauber durch alle Overlays, Untermenüs und Scroll-Zustände führen
        function handleTelePortNativeBack(fromInternalCall = false) {
          try {
            // Schutz gegen Doppel-Feuern auf Android TV (z. B. Xiaomi Mi Box: WebView keydown auf ACTION_DOWN + Activity onBackPressed auf ACTION_UP)
            if (!fromInternalCall && Date.now() - (window._tpLastJsBackHandledAt || 0) < 380) {
              return true;
            }
            const markHandled = () => {
              window._tpLastNativeBackHandledAt = Date.now();
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
              return true;
            };
            if (typeof cancelModalArrowHold === "function") cancelModalArrowHold();
            if (typeof resetVerticalTurboStreakClient === "function") resetVerticalTurboStreakClient();
            if (typeof cancelCardEnterHold === "function") cancelCardEnterHold();

            const activeEl = document.activeElement;
            const activeTag = (activeEl && activeEl.tagName || "").toUpperCase();
            const activeInputType = activeTag === "INPUT" ? String(activeEl.type || "text").toLowerCase() : "";
            const isRangeOrNonTextInput = activeTag === "INPUT" && (activeInputType === "range" || activeInputType === "button" || activeInputType === "checkbox" || activeInputType === "radio" || activeInputType === "submit" || activeInputType === "reset");
            const isTypingInInput = (activeTag === "INPUT" && !isRangeOrNonTextInput) || activeTag === "TEXTAREA" || Boolean(activeEl && activeEl.isContentEditable);
            const allowAutoSpatial = Boolean(
              (typeof isKeyboardNavActive !== "undefined" && isKeyboardNavActive) ||
              (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
            );

            // 0. Höchste Dialog- & Guard-Ebene (Confirm/Prompt z-index 100500, SecureContext Guard z-index 999999)
            const secureCtxGuardOverlay = document.getElementById("tpSecureContextGuardModal");
            if (secureCtxGuardOverlay) {
              const dismissGuardBtn = secureCtxGuardOverlay.querySelector("#tpSecureCtxDismissBtn, .btn.close-slate");
              if (dismissGuardBtn && typeof dismissGuardBtn.click === "function") dismissGuardBtn.click();
              else secureCtxGuardOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const dialogRoot = document.getElementById("customDialogRoot");
            if (dialogRoot && dialogRoot.firstElementChild) {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
              if (dialogRoot.querySelector(".page-jump-modal-backdrop") && typeof closePageJumpModalClient === "function") {
                closePageJumpModalClient();
              } else if (typeof closeCustomDialog === "function") {
                closeCustomDialog(null);
              } else {
                tpClearElClient(dialogRoot);
              }
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const pageJumpRoot = document.getElementById("pageJumpModalRoot");
            if (pageJumpRoot && pageJumpRoot.firstElementChild) {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
              if (typeof closePageJumpModalClient === "function") {
                closePageJumpModalClient();
              } else {
                tpClearElClient(pageJumpRoot);
              }
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }

            // 0b. In-App-Web-Player, Keyring & MTProto-/Notfall-Overlays
            const emergencyCfgOverlay = document.getElementById("tpEmergencyVaultConfigOverlay");
            if (emergencyCfgOverlay) {
              const cancelBtn = emergencyCfgOverlay.querySelector("#tpEmergCancelBtn, .btn.close-slate");
              if (cancelBtn && typeof cancelBtn.click === "function") cancelBtn.click();
              else emergencyCfgOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const localTmdbOverlay = document.getElementById("tpLocalTmdbFallbackOverlay");
            if (localTmdbOverlay) {
              if (typeof closeLocalTmdbFallbackModalClient === "function") {
                closeLocalTmdbFallbackModalClient(true, false);
              } else {
                const closeTmdbBtn = localTmdbOverlay.querySelector(".btn.close-slate");
                if (closeTmdbBtn && typeof closeTmdbBtn.click === "function") closeTmdbBtn.click();
                else localTmdbOverlay.remove();
              }
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const mtprotoLoginOverlay = document.getElementById("tpMtprotoLoginModalOverlay");
            if (mtprotoLoginOverlay) {
              const closeLoginBtn = mtprotoLoginOverlay.querySelector("#tpLoginCloseBtn, .btn.close-slate");
              if (closeLoginBtn && typeof closeLoginBtn.click === "function") closeLoginBtn.click();
              else mtprotoLoginOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const botNotStartedOverlay = document.getElementById("tpBotNotStartedModal");
            if (botNotStartedOverlay) {
              const closeBotBtn = botNotStartedOverlay.querySelector(".btn.close-slate");
              if (closeBotBtn && typeof closeBotBtn.click === "function") closeBotBtn.click();
              else botNotStartedOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const openBrowserOverlay = document.getElementById("tpVaultOpenBrowserModal");
            if (openBrowserOverlay) {
              const closeBrowserBtn = openBrowserOverlay.querySelector(".btn.close-slate");
              if (closeBrowserBtn && typeof closeBrowserBtn.click === "function") closeBrowserBtn.click();
              else openBrowserOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const webCodecHintOverlay = document.getElementById("tpWebCodecHintOverlay");
            if (webCodecHintOverlay) {
              const closeHintBtn = webCodecHintOverlay.querySelector(".btn.close-slate");
              if (closeHintBtn && typeof closeHintBtn.click === "function") closeHintBtn.click();
              else webCodecHintOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const webPlayerOverlay = document.getElementById("tpWebStreamPlayerOverlay");
            if (webPlayerOverlay) {
              const closePlayerBtn = webPlayerOverlay.querySelector("#tpWebStreamCloseBtn");
              if (closePlayerBtn && typeof closePlayerBtn.click === "function") closePlayerBtn.click();
              else webPlayerOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const v1KeyringOverlay = document.getElementById("tpV1KeyringModalOverlay");
            if (v1KeyringOverlay) {
              if (typeof closeTeleportV1KeyringModalClient === "function") closeTeleportV1KeyringModalClient();
              else v1KeyringOverlay.remove();
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }

            // 1. Vordergrund-Kino-Trailer (höchste visuelle Ebene)
            const cinemaCtx = typeof getActiveForegroundCinemaContextClient === "function" ? getActiveForegroundCinemaContextClient() : null;
            if (cinemaCtx) {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
              if (cinemaCtx.mode === "detail" && typeof exitDetailForegroundTrailerModeClient === "function") {
                exitDetailForegroundTrailerModeClient();
                return markHandled();
              }
              if (cinemaCtx.mode === "hero" && typeof exitHeroForegroundTrailerModeClient === "function") {
                exitHeroForegroundTrailerModeClient();
                return markHandled();
              }
            }
            const detailStage = document.getElementById("detailHeroStageEl");
            if (detailStage && detailStage.classList.contains("is-trailer-foreground-mode") && typeof exitDetailForegroundTrailerModeClient === "function") {
              exitDetailForegroundTrailerModeClient();
              return markHandled();
            }
            const heroStage = document.getElementById("heroStageEl");
            if (heroStage && heroStage.classList.contains("is-trailer-foreground-mode") && typeof exitHeroForegroundTrailerModeClient === "function") {
              exitHeroForegroundTrailerModeClient();
              return markHandled();
            }

            // 2. Höchste Modal-Overlays nach Z-Index (12000 -> 1700 -> 260 -> 240)
            const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
            if (manual900mEl && manual900mEl.style.display && manual900mEl.style.display !== "none" && typeof closeManualNoTmdbConfirmModalClient === "function") {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
              closeManualNoTmdbConfirmModalClient();
              return markHandled();
            }
            const lbRoot = document.getElementById("lightboxRoot");
            if (lbRoot && lbRoot.firstElementChild) {
              if (typeof closeLightbox === "function") closeLightbox();
              else tpClearElClient(lbRoot);
              return markHandled();
            }
            const spotlight = document.getElementById("personSpotlightOverlayRoot");
            if (spotlight && spotlight.firstElementChild) {
              if (typeof closePersonSpotlightOverlayClient === "function") closePersonSpotlightOverlayClient();
              else tpClearElClient(spotlight);
              return markHandled();
            }
            const subModalRoot = document.getElementById("subModalOverlayRoot");
            if (subModalRoot && subModalRoot.firstElementChild) {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
              if (typeof closeSubModalOverlayClient === "function") closeSubModalOverlayClient();
              else tpClearElClient(subModalRoot);
              return markHandled();
            }
            const openDescBox = document.querySelector(".expandable-desc-box.is-expanded");
            if (openDescBox && openDescBox.id && typeof toggleExpandableDescriptionClient === "function") {
              toggleExpandableDescriptionClient(null, openDescBox.id);
              return markHandled();
            }

            // 3. Linke Sidebar (z-index: 145 -> liegt visuell ÜBER Detail-Modal z-index: 100!)
            const sidebarDrawer = document.getElementById("filterSidebarDrawer");
            const isLeftSidebarOpen = Boolean(
              (typeof state !== "undefined" && state && state.sidebarOpen) ||
              (sidebarDrawer && sidebarDrawer.classList.contains("open"))
            );
            if (isLeftSidebarOpen) {
              const hasLeftSubPanel = Boolean(
                (typeof state !== "undefined" && state && state.sidebarTab) ||
                (sidebarDrawer && sidebarDrawer.classList.contains("has-subpanel"))
              );
              if (hasLeftSubPanel && typeof closeSidebarSubPanelToMain === "function") {
                closeSidebarSubPanelToMain();
                return markHandled();
              }
              if (typeof closeFilterSidebar === "function") {
                closeFilterSidebar(false);
                return markHandled();
              }
            }

            // 4. Such-Dropdowns, mobile Suche & aktive Eingabefelder
            const genreDd = document.getElementById("searchGenreDropdownOverlay");
            if (genreDd && genreDd.classList.contains("open")) {
              if (typeof closeSearchGenreDropdownOverlay === "function") closeSearchGenreDropdownOverlay(true);
              else genreDd.classList.remove("open");
              return markHandled();
            }
            const acBox = document.getElementById("searchAutocompleteBox");
            if (acBox && acBox.classList.contains("open")) {
              if (typeof closeAutocomplete === "function") closeAutocomplete();
              else acBox.classList.remove("open");
              return markHandled();
            }
            const topBar = document.getElementById("topUnifiedBar");
            if (topBar && topBar.classList.contains("mobile-search-expanded")) {
              if (typeof clearSearchBarFocusStateClient === "function") clearSearchBarFocusStateClient(true, true);
              else if (typeof collapseMobileSearchBarClient === "function") collapseMobileSearchBarClient(null);
              return markHandled();
            }
            if (isTypingInInput && activeEl && typeof activeEl.blur === "function") {
              activeEl.blur();
              return markHandled();
            }

            // 5. Detailansicht / Modal (z-index: 100) – erst offene Untermenüs ("Mehr", Versandziel, Poster/Remap), dann Modal schließen
            const mRoot = document.getElementById("modalRoot");
            if (mRoot && mRoot.firstElementChild) {
              if (typeof closeOpenDetailSubPanelClient === "function" && closeOpenDetailSubPanelClient()) {
                return markHandled();
              }
              if (typeof stopBotCodePollClient === "function") stopBotCodePollClient();
              stopTvPairPollClient();
              if (typeof closeDetailModal === "function") closeDetailModal();
              else tpClearElClient(mRoot);
              return markHandled();
            }

            // 6. Rechte Sidebar / Schnellmenü (z-index: 76 -> erst Sub-Panel, dann Hauptleiste)
            const elev = document.getElementById("tvQuickJumpElevator");
            const isElevOpen = Boolean(
              elev &&
              !elev.classList.contains("is-dismissed") && (
                elev.classList.contains("has-subpanel") ||
                elev.classList.contains("is-visible") ||
                elev.classList.contains("is-hover-expanded") ||
                (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator"))
              )
            );
            if (isElevOpen) {
              const hasRightSubPanel = Boolean(
                elev.classList.contains("has-subpanel") ||
                (typeof state !== "undefined" && state && state.rightMenuTab) ||
                (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#rightMenuSubPanel"))
              );
              if (hasRightSubPanel && typeof closeRightMenuSubPanelClient === "function") {
                closeRightMenuSubPanelClient(allowAutoSpatial);
                return markHandled();
              }
              if (typeof closeRightMenuOverlayClient === "function") closeRightMenuOverlayClient(null, true);
              else if (typeof closeRightMenuSubPanelClient === "function") closeRightMenuSubPanelClient(false);
              else elev.classList.remove("has-subpanel", "is-visible", "is-hover-expanded");
              if (allowAutoSpatial && typeof lastElevatorReturnEl !== "undefined" && lastElevatorReturnEl && document.body.contains(lastElevatorReturnEl) && typeof setSpatialFocus === "function") {
                setSpatialFocus(lastElevatorReturnEl, true, "left");
              }
              return markHandled();
            }

            // 7. Fokus aus Hero-Buttons / Karten-Unterelementen lösen
            if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && (currentSpatialEl.id === "heroBtnPlay" || currentSpatialEl.id === "heroBtnDetails" || currentSpatialEl.id === "heroBtnTrailer" || currentSpatialEl.id === "heroBtnWishlist")) {
              if (typeof state !== "undefined" && state) state.heroActionsEngaged = false;
              const box = document.getElementById("heroActionsBox");
              if (box) box.classList.remove("engaged");
              const actDot = document.querySelector('.hero-dot[data-hero-card="' + (state && state.heroIndex) + '"]') || document.querySelector(".hero-dot.active");
              if (allowAutoSpatial && actDot && typeof setSpatialFocus === "function") setSpatialFocus(actDot, false);
              return markHandled();
            }
            if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && typeof isCardSubElement === "function" && isCardSubElement(currentSpatialEl)) {
              const parentCard = currentSpatialEl.closest(".card");
              if (typeof clearCardSubnavState === "function") clearCardSubnavState(null);
              if (allowAutoSpatial && parentCard && typeof setSpatialFocus === "function") setSpatialFocus(parentCard, false);
              return markHandled();
            }

            // 8. Ansichts-Verlauf / Suche / Filter-Genre zurücksetzen
            if (
              typeof state !== "undefined" && state && (
                (Array.isArray(state.history) && state.history.length > 0) ||
                state.isSearchMode ||
                (state.currentView && state.currentView !== "discover") ||
                (state.genreId && state.genreId !== "all")
              ) &&
              typeof goBack === "function"
            ) {
              goBack();
              return markHandled();
            }

            // 9. Nach oben scrollen (nur wenn auf der Startseite heruntergescrollt)
            const scrolledDown = (window.scrollY || window.pageYOffset || 0) > 40 || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog);
            if (scrolledDown) {
              if (typeof animateHeroCatalogSnapScrollClient === "function" && typeof isHeroStageAvailableForCurrentViewClient === "function" && isHeroStageAvailableForCurrentViewClient() && !(typeof state !== "undefined" && state && state.heroHidden)) {
                animateHeroCatalogSnapScrollClient(0);
                if (allowAutoSpatial) {
                  const actHeroDot = document.querySelector('.hero-dot[data-hero-card="' + (state && state.heroIndex) + '"]') || document.querySelector(".hero-dot.active") || document.querySelector(".hero-dot");
                  if (actHeroDot && typeof setSpatialFocus === "function") setSpatialFocus(actHeroDot, false);
                }
              } else {
                window.scrollTo({ top: 0, behavior: "auto" });
                if (allowAutoSpatial && typeof focusFirstResultCard === "function") focusFirstResultCard(false);
              }
              return markHandled();
            }
          } catch (_e) {}
          return false;
        }

        // Expose globally for inline handlers & other modules
        window.handleTelePortNativeBack = handleTelePortNativeBack;
        window.__tpHandleBackPress = handleTelePortNativeBack;
        window.__restoreLastFocus = function() {
          if (currentSpatialEl && document.body && document.body.contains(currentSpatialEl)) {
            const isVis = typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(currentSpatialEl);
            if (isVis && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              if (typeof jumpSpatialFocus === "function") jumpSpatialFocus(currentSpatialEl, true);
              try { currentSpatialEl.focus({ preventScroll: false }); } catch (_e) {}
              return true;
            }
            if (!isVis) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.restoreLastFocus === "function") {
            return window.TelePortCatalog.restoreLastFocus();
          }
          return false;
        };
        window.isRunningInTelePortApkClient = isRunningInTelePortApkClient;
        window.openNativeApkServerSettingsClient = openNativeApkServerSettingsClient;
        window.openApkUpdateDownloadClient = openApkUpdateDownloadClient;
        window.stopTvPairPollClient = stopTvPairPollClient;
        window.startTvPairLoginClient = startTvPairLoginClient;
        window.submitTvPairApproveClient = submitTvPairApproveClient;
        window.isCurrentDeviceTvModeClient = isCurrentDeviceTvModeClient;
        window.getCachedOnlineTvDevicesClient = getCachedOnlineTvDevicesClient;
        window.canShowCastToTvButtonClient = canShowCastToTvButtonClient;
        window.refreshTvSyncDevicesLazyClient = refreshTvSyncDevicesLazyClient;
        window.isPhoneControllingTvClient = () => Boolean(phoneControllingTvId);
        window.startPhoneTvControlClient = startPhoneTvControlClient;
        window.stopPhoneTvControlClient = stopPhoneTvControlClient;
        window.castItemToTvClient = castItemToTvClient;
        window.notifyTvSyncViewChangedClient = notifyTvSyncViewChangedClient;
        window.notifyTvSyncDetailOpenedClient = notifyTvSyncDetailOpenedClient;
        window.notifyTvSyncSeasonSelectedClient = notifyTvSyncSeasonSelectedClient;
        window.notifyTvSyncDetailClosedClient = notifyTvSyncDetailClosedClient;
        window.sendSofaRemoteCommandClient = sendSofaRemoteCommandClient;
        window.toggleSofaDockCollapsedClient = toggleSofaDockCollapsedClient;
        window.getTvSyncSidebarBadgeTextClient = getTvSyncSidebarBadgeTextClient;
        window.buildTvSyncSidebarSubPanelHtmlClient = buildTvSyncSidebarSubPanelHtmlClient;
        window.setTvReceiverEnabledByPrefClient = setTvReceiverEnabledByPref;
        window.unregisterTvPresenceBeforeLogoutClient = unregisterTvPresenceBeforeLogoutClient;
        window.onTelePortAuthChanged = onTelePortAuthChanged;

        setTimeout(runQuietApkUpdateCheckClient, 1800);
      })();

      window.__TELEPORT_BOOTED__ = true;
      try {
        if (typeof MutationObserver !== "undefined") {
          const triggerBackSync = () => {
            if (typeof scheduleSyncTelegramBackButtonClient === "function") scheduleSyncTelegramBackButtonClient();
            else if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          };
          const backBtnChildObs = new MutationObserver((mutations) => {
            invalidateSpatialVisibleFocusablesCache();
            triggerBackSync();
            if (mutations.some((m) => m.target && m.target.id === "modalRoot") && typeof syncCatalogFocusInfoBarClient === "function") {
              syncCatalogFocusInfoBarClient();
            }
          });
          ["modalRoot", "customDialogRoot", "subModalOverlayRoot", "personSpotlightOverlayRoot", "lightboxRoot"].forEach((rootId) => {
            const el = document.getElementById(rootId);
            if (el) backBtnChildObs.observe(el, { childList: true, subtree: false });
          });
          const VAULT_BODY_OVERLAY_IDS = new Set([
            "tpSecureContextGuardModal",
            "tpEmergencyVaultConfigOverlay",
            "tpLocalTmdbFallbackOverlay",
            "tpMtprotoLoginModalOverlay",
            "tpBotNotStartedModal",
            "tpVaultOpenBrowserModal",
            "tpWebCodecHintOverlay",
            "tpWebStreamPlayerOverlay"
          ]);
          const vaultOverlayReturnFocusMap = new Map();
          const bodyOverlayObs = new MutationObserver((mutations) => {
            let anyAdded = null;
            let anyRemovedId = "";
            for (let mi = 0; mi < mutations.length; mi++) {
              const mut = mutations[mi];
              for (let ai = 0; ai < mut.addedNodes.length; ai++) {
                const n = mut.addedNodes[ai];
                if (n && n.nodeType === 1 && n.id && VAULT_BODY_OVERLAY_IDS.has(n.id)) {
                  anyAdded = n;
                }
              }
              for (let ri = 0; ri < mut.removedNodes.length; ri++) {
                const n = mut.removedNodes[ri];
                if (n && n.nodeType === 1 && n.id && VAULT_BODY_OVERLAY_IDS.has(n.id)) {
                  anyRemovedId = n.id;
                }
              }
            }
            if (!anyAdded && !anyRemovedId) return;
            invalidateSpatialVisibleFocusablesCache();
            triggerBackSync();
            if (typeof syncCatalogFocusInfoBarClient === "function") syncCatalogFocusInfoBarClient();
            if (anyAdded) {
              const prevEl = (currentSpatialEl && currentSpatialEl.isConnected && !anyAdded.contains(currentSpatialEl))
                ? currentSpatialEl
                : (document.activeElement && document.activeElement !== document.body && !anyAdded.contains(document.activeElement) ? document.activeElement : null);
              if (prevEl) vaultOverlayReturnFocusMap.set(anyAdded.id, prevEl);
              const addedRef = anyAdded;
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                setTimeout(() => {
                  if (!addedRef.isConnected) return;
                  if (typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) return;
                  const activeInside = document.activeElement && addedRef.contains(document.activeElement) && document.activeElement !== addedRef ? document.activeElement : null;
                  const initTarget = activeInside ||
                    addedRef.querySelector("input:not([type='hidden']):not(:disabled), select:not(:disabled), .btn.blue:not(:disabled), .btn.green:not(:disabled), .btn:not(:disabled), .tp-close-btn");
                  if (initTarget && isSpatialElTrulyVisibleClient(initTarget)) {
                    jumpSpatialFocus(initTarget, false);
                  }
                }, 30);
              }
            } else if (anyRemovedId) {
              const returnEl = vaultOverlayReturnFocusMap.get(anyRemovedId) || null;
              vaultOverlayReturnFocusMap.delete(anyRemovedId);
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                if (returnEl && !getTopTpVaultOverlayClient()) {
                  setTimeout(() => {
                    if (typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) return;
                    if (returnEl.isConnected && isSpatialElTrulyVisibleClient(returnEl) && !getTopTpVaultOverlayClient()) {
                      jumpSpatialFocus(returnEl, false);
                    }
                  }, 25);
                }
              } else if (currentSpatialEl && !currentSpatialEl.isConnected) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                currentSpatialEl = null;
              }
            }
          });
          if (document.body) {
            bodyOverlayObs.observe(document.body, { childList: true, subtree: false });
          }
          const backBtnAttrObs = new MutationObserver(() => {
            triggerBackSync();
          });
          ["filterSidebarDrawer", "tvQuickJumpElevator", "topUnifiedBar", "searchGenreDropdownOverlay", "searchAutocompleteBox"].forEach((elId) => {
            const el = document.getElementById(elId);
            if (el) backBtnAttrObs.observe(el, { attributes: true, attributeFilter: ["class", "style"] });
          });
        }
      } catch (_e) {}
      initAuthSession();
      setTimeout(() => {
        let hasPendingAntiSpam = false;
        try { hasPendingAntiSpam = sessionStorage.getItem("tma_antispam_pending") === "1"; } catch (_e) {}
        if ((state.authUser?.isAdmin || hasPendingAntiSpam) && typeof pollAntiSpamQueueClient === "function") {
          pollAntiSpamQueueClient(true);
        }
        const hasLocalBackupCp = typeof loadBackupCheckpointClient === "function"
          ? Boolean(loadBackupCheckpointClient())
          : (() => {
              try {
                const raw = localStorage.getItem("tma_backup_import_checkpoint_v1");
                if (!raw) return false;
                const cp = JSON.parse(raw);
                return Boolean(cp && typeof cp === "object" && (Number(cp.cursor) > 0 || Number(cp.totalEntries || cp.total) > 0));
              } catch (_e) {
                return false;
              }
            })();
        if (state.authUser?.isAdmin || hasLocalBackupCp) {
          if (typeof restoreBackupImportSessionAfterReload === "function") {
            restoreBackupImportSessionAfterReload();
          }
        }
      }, 900);
    </script>
    <!-- @TMA_STATIC_JS_END -->
  </body>
  </html>`;
  }
