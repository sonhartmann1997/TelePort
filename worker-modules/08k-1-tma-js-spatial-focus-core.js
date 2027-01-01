      /* @TMA_LAZY_SPATIAL_JS_START */
      // =========================================================================
      // SPATIAL NAVIGATION: PFEILTASTEN, ANDROID-TV REMOTE, GAMEPAD, MAUS-HOVER & TYPE-TO-SEARCH
      // Inklusive Select-then-Jump Regel & Hero-Slider Rotations-Navigation!
      // =========================================================================
      const FOCUSABLE_SELECTOR = ".brand-logo, .btn, .tp-acc-seg-btn, .tp-status-slim-trigger, .tp-status-slim-btn, .tp-k3-compact-trigger, .tp-k3-compact-cta, .tp-k3-seg-btn, .tp-k3-footer-link, .tp-k3-primary-btn, .tp-k3-secondary-btn, .tp-k3-code-input, .tp-k3-util-btn, .tp-k3-eye-btn, .tp-onboard-input, .tp-onboard-pair-code, .tp-onboard-more-summary, #tpStatusAmpelBannerMount details > summary, .tp-delta-sync-badge, .tp-cw-card, .tp-cw-collapse-btn, .tp-keyring-tab, .tp-admin-primary-tab, .tp-kb-help-close-btn, .tv-sofa-btn, .wl-az-btn, .desc-translate-btn, .backup-input, .backup-select, .inp, .sidebar-collapse-btn, .sidebar-menu-row, .top-adj-nav-btn, #topBarBackBtn, .return-last-detail-chip, .detail-collapse-btn, .detail-back-btn, .detail-adj-btn, .detail-kicker-link, .detail-meta-link, .detail-meta-studio, .detail-info-focus-box, .detail-credits-drawer-toggle, .detail-credit-pill, .detail-btn-play-white, .detail-btn-glass, .detail-version-select, .detail-cast-card, .detail-sim-card, .season-tab-btn, .season-options-toggle-btn, .btn-stream-clean, .stream-more-btn, .btn-action-glass, .btn-tool-quiet, .btn-cd-part, .ep-ghost-btn, .delivery-pill-btn, .tp-delivery-confirm-open-btn, .tp-binge-next-btn, .tp-delivery-confirm-close-btn, .tma-input, .tma-select, .tma-textarea, #seasonEpQuickSearchInp, #seasonEpQuickSearchClearBtn, #worldsSearchClearBtn, #wishlistSearchClearBtn, .rm-year-clear-btn, .rm-query-clear-btn, .rm-pl-chip, .rm-pl-edit-inline, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row, .person-spotlight-bio.is-expandable, #personSpotlightBioHintEl, .search-entities-toggle-btn, .media-mode-tab, .card, .ff-tab-btn, .f-pill, .sort-chip, .sort-select, .mode-filter-select, .new-filter-select, .df-btn, .ep-title, .expandable-desc-box.is-long-desc, .expandable-desc-box.is-expanded, .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .hero-meta-year, .hero-meta-genre, .hero-circle-arrow, .hero-dot, .hero-hide-btn, .cinema-dock-btn, .cinema-dock-scrubber, .cinema-top-hud-close, .cinema-pause-center-btn, .cinema-overlay-btn, .world-portal-card, .worlds-search-input, .ac-item, .search-scope-select, .search-genre-trigger-btn, .mobile-search-collapse-btn, .genre-overlay-chip, .genre-overlay-type-btn, .genre-overlay-close-btn, #searchInput, .search-clear-btn, .search-submit-btn, .recent-chip, .recent-strip-scroll-btn, .page-counter-pill, #smartPageIndicatorBtn, .tv-elevator-btn, .rm-entry-card, .rm-ctrl-select, .rm-ctrl-input, .rm-az-chip, .page-jump-btn, .page-step-btn, .page-jump-slider, .page-jump-number-inp, #tpWebStreamUnmuteBtn, #tpWebStreamManualPlayBtn, .tp-overlay-card input[type='checkbox'], .tp-overlay-card summary, #appRoot details > summary, #appRoot input[type='checkbox'], #modalRoot details > summary, #modalRoot input[type='checkbox'], #subModalOverlayRoot details > summary, #subModalOverlayRoot input[type='checkbox'], #manualNoTmdbConfirmModalOverlay details > summary, #manualNoTmdbConfirmModalOverlay input[type='checkbox']";
      const CARD_SUB_SELECTOR = ".card-quick-save, .card-hover-play-btn";
      var currentSpatialEl = typeof currentSpatialEl !== "undefined" ? currentSpatialEl : null;
      let lastSelectJumpAt = 0;
      let userScrolledRecently = false;
      var lastElevatorReturnEl = typeof lastElevatorReturnEl !== "undefined" ? lastElevatorReturnEl : null;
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
          document.getElementById("tpTofuDiagnosisModalOverlay") ||
          document.getElementById("tpProfilePinModalOverlay") ||
          document.getElementById("tpDeviceRevokedOverlay") ||
          document.getElementById("tpV1KeyringModalOverlay") ||
          document.getElementById("tpEmergencyVaultConfigOverlay") ||
          document.getElementById("tpLocalTmdbFallbackOverlay") ||
          document.getElementById("tpMtprotoLoginModalOverlay") ||
          document.getElementById("tpBotNotStartedModal") ||
          document.getElementById("tpVaultOpenBrowserModal") ||
          document.getElementById("tpWebCodecHintOverlay") ||
          document.getElementById("tpWebStreamPlayerOverlay") ||
          document.getElementById("tpK3SheetBackdrop") ||
          document.getElementById("tpIosWebStreamGuardModal") ||
          null
        );
      }

      function getTopBlockingModalOverlayClient() {
        const customDialogEl = document.getElementById("customDialogRoot")?.firstElementChild || null;
        const pageJumpEl = document.getElementById("pageJumpModalRoot")?.firstElementChild || null;
        const subModalEl = document.getElementById("subModalOverlayRoot")?.firstElementChild || null;
        const lightboxEl = document.getElementById("lightboxRoot")?.firstElementChild || null;
        const spotlightEl = document.getElementById("personSpotlightOverlayRoot")?.firstElementChild || null;
        const modalOverlayBackdropEl = document.querySelector("#modalRoot .tp-overlay-backdrop") || null;
        const candidates = [
          [document.getElementById("tpSecureContextGuardModal"), 999999],
          [document.getElementById("tpTofuDiagnosisModalOverlay"), 100550],
          [customDialogEl, 100500],
          [document.getElementById("tpIosWebStreamGuardModal"), 100500],
          [document.getElementById("tpEmergencyVaultConfigOverlay"), 100460],
          [document.getElementById("tpLocalTmdbFallbackOverlay"), 100450],
          [document.getElementById("tpProfilePinModalOverlay"), 100450],
          [document.getElementById("tpMtprotoLoginModalOverlay"), 100440],
          [document.getElementById("tpBotNotStartedModal"), 100430],
          [document.getElementById("tpVaultOpenBrowserModal"), 100420],
          [isManualNoTmdbModalOpenClient() ? document.getElementById("manualNoTmdbConfirmModalOverlay") : null, 12000],
          [document.getElementById("tpWebCodecHintOverlay"), 10060],
          [document.getElementById("tpWebStreamPlayerOverlay"), 10050],
          [document.getElementById("tpV1KeyringModalOverlay"), 9999],
          [document.getElementById("tpDeviceRevokedOverlay"), 9998],
          [lightboxEl, 1700],
          [spotlightEl, 260],
          [modalOverlayBackdropEl, 250],
          [document.getElementById("tpK3SheetBackdrop"), 245],
          [subModalEl, 240],
          [pageJumpEl, 220],
        ];
        let bestEl = null;
        let bestZ = -Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const el = candidates[i][0];
          if (!el) continue;
          let z = candidates[i][1];
          try {
            const rawZ = window.getComputedStyle ? window.getComputedStyle(el).zIndex : "";
            const parsedZ = Number(rawZ);
            if (Number.isFinite(parsedZ) && rawZ !== "" && rawZ !== "auto") {
              z = parsedZ;
            }
          } catch (_ze) {}
          if (z > bestZ) {
            bestZ = z;
            bestEl = el;
          }
        }
        return bestEl;
      }
      window.getTopBlockingModalOverlayClient = getTopBlockingModalOverlayClient;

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
          getTopBlockingModalOverlayClient() ||
          (state && state.sidebarOpen) ||
          isRightOverlayOpen ||
          document.getElementById("modalRoot")?.firstElementChild ||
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
        const canShowVipDotCfi = typeof canDisplayVipGreenDotClient === "function" ? canDisplayVipGreenDotClient() : isCurrentUserVip();
        const vipDotHtml = (canShowVipDotCfi && meta.vip) ? '<span class="cfi-vip-dot" title="VIP: ' + esc(meta.vip) + '"></span>' : '';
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
          getTopBlockingModalOverlayClient() ||
          (state && state.sidebarOpen) ||
          isRightOverlayOpen ||
          document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open") ||
          document.getElementById("searchAutocompleteBox")?.classList.contains("open") ||
          document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded")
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
      let _spatialVisibleFocusablesScopeKey = "";

      function clearSpatialRectCacheOnly() {
        spatialTickRectCache = null;
        spatialTickRectCacheTs = 0;
        spatialTickRectCacheScrollY = -1;
      }

      function invalidateSpatialVisibleFocusablesCache() {
        _spatialVisibleFocusablesCache = null;
        _spatialVisibleFocusablesCacheTs = 0;
        _spatialVisibleFocusablesScopeKey = "";
        clearSpatialRectCacheOnly();
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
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
        const topBlockingOverlay = getTopBlockingModalOverlayClient();
        const modalEl = document.getElementById("modalRoot");
        const topUnifiedHeader = document.getElementById("topUnifiedBar");
        const sidebarEl = document.getElementById("filterSidebarDrawer");
        const genreDropdownEl = document.getElementById("searchGenreDropdownOverlay");
        const resultsGridEl = document.getElementById("resultsGridContainer");
        const elevEl = document.getElementById("tvQuickJumpElevator");
        const rightSubEl = document.getElementById("rightMenuSubPanel");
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
        const scopeRoot = topBlockingOverlay
          ? topBlockingOverlay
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
        const scopeKey = (
          (topBlockingOverlay ? "ov:" + (topBlockingOverlay.id || "1") : "") + "|" +
          (scopeRoot === sidebarEl ? ("sb:" + (sidebarEl.classList.contains("has-subpanel") ? "1" : "0")) :
            scopeRoot === genreDropdownEl ? "gd" :
            scopeRoot === modalEl ? ("m:" + (isModalOverlayDialogNow ? "o" : "d") + ":" + (isDetailCurtainClosedNow ? "1" : "0") + ":" + (curFocusInHeaderNow ? "h" : "b")) :
            scopeRoot === elevEl ? ("rm:" + (isRightSubPanelOpen ? "1" : "0")) : "doc")
        );
        const nowVisTs = Date.now();
        const isTvVisCache = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const cacheTtlMs = isTvVisCache ? 120 : 48;
        if (
          _spatialVisibleFocusablesCache &&
          _spatialVisibleFocusablesScopeKey === scopeKey &&
          (nowVisTs - _spatialVisibleFocusablesCacheTs) <= cacheTtlMs
        ) {
          let allAlive = true;
          for (let ci = 0; ci < _spatialVisibleFocusablesCache.length; ci++) {
            const cel = _spatialVisibleFocusablesCache[ci];
            if (!cel || !cel.isConnected || cel.disabled || cel.hidden) {
              allAlive = false;
              break;
            }
          }
          if (allAlive) return _spatialVisibleFocusablesCache;
        }
        let nodes = Array.from(scopeRoot.querySelectorAll(FOCUSABLE_SELECTOR));
        if (scopeRoot === modalEl && !isModalOverlayDialogNow && !state.sidebarOpen && topUnifiedHeader && (!isDetailCurtainClosedNow || curFocusInHeaderNow)) {
          const headerNodes = Array.from(topUnifiedHeader.querySelectorAll(FOCUSABLE_SELECTOR));
          if (headerNodes.length > 0) {
            nodes = Array.from(new Set([...headerNodes, ...nodes]));
          }
        }
        const resultsGridVisible = Boolean(resultsGridEl && resultsGridEl.offsetParent !== null);
        const isModalScope = scopeRoot === modalEl;
        const isSidebarScope = scopeRoot === sidebarEl;
        const isRightMenuScope = scopeRoot === elevEl;
        const ancVisCache = new WeakMap();
        const filteredResult = nodes.filter(el => {
          if (el.disabled || el.hidden || el.style.display === "none" || el.style.visibility === "hidden") return false;
          if (!state.sidebarOpen && sidebarEl && sidebarEl.contains(el)) return false;
          const cl = el.classList;
          // Bereits aktiver Modus-Tab (Filme oder Serien) wird in der Topbar-Navigation übersprungen -> spart 1 Klick zur Seite!
          if (cl && cl.contains("media-mode-tab") && (cl.contains("active-movie") || cl.contains("active-series"))) return false;
          if (cl && (cl.contains("cinema-dock-btn") || cl.contains("cinema-dock-scrubber") || cl.contains("cinema-vol-step-btn") || cl.contains("cinema-top-hud-close") || cl.contains("cinema-pause-center-btn") || cl.contains("cinema-overlay-btn"))) return false;
          if (isSidebarScope) {
            return el.offsetParent !== null;
          }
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
          // Strukturelle Vorfahren-Prüfung mit WeakMap-Cache (reduziert getComputedStyle-Aufrufe pro Tastendruck um >90 %)
          let anc = el.parentElement;
          let ancDepth = 0;
          while (anc && anc !== document.body && anc !== document.documentElement && ancDepth < 6) {
            let ancOk = ancVisCache.get(anc);
            if (ancOk === undefined) {
              if (anc.hidden) {
                ancOk = false;
              } else {
                const acs = window.getComputedStyle(anc);
                ancOk = !(acs.display === "none" || acs.visibility === "hidden");
              }
              ancVisCache.set(anc, ancOk);
            }
            if (!ancOk) return false;
            anc = anc.parentElement;
            ancDepth++;
          }
          return true;
        });
        _spatialVisibleFocusablesCache = filteredResult;
        _spatialVisibleFocusablesCacheTs = nowVisTs;
        _spatialVisibleFocusablesScopeKey = scopeKey;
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
              el.closest(".tp-k3-sheet-backdrop") ||
              el.closest("#tpProfilePinModalOverlay") ||
              el.closest("#tpSecureContextGuardModal") ||
              el.closest("#tpTofuDiagnosisModalOverlay") ||
              el.closest("#tpDeviceRevokedOverlay") ||
              el.closest("#tpIosWebStreamGuardModal") ||
              el.closest("#tpV1KeyringModalOverlay") ||
              el.closest("#tpWebStreamPlayerOverlay") ||
              el.closest("#pageJumpModalRoot") ||
              el.closest(".page-jump-modal-backdrop") ||
              el.closest("#subModalOverlayRoot") ||
              el.closest("#personSpotlightOverlayRoot") ||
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

            const tpOverlayCard = isCatalogGridCard ? null : (el.closest ? el.closest(".tp-overlay-card, .tp-k3-onboard-card.is-sheet") : null);
            const tpOverlayBackdrop = isCatalogGridCard ? null : (el.closest ? el.closest(".tp-overlay-backdrop, .tp-k3-sheet-backdrop") : null);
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
        // Direkte 1-Schritt-Aktion: Auf TV sofortiges 0ms-Klick-Feedback ohne Layout-Reflow anzeigen
        const clickedSpatialEl = currentSpatialEl;
        if (clickedSpatialEl && clickedSpatialEl.classList && typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient()) {
          clickedSpatialEl.classList.add("is-tv-click-flash");
          setTimeout(() => {
            if (clickedSpatialEl && clickedSpatialEl.classList) {
              clickedSpatialEl.classList.remove("is-tv-click-flash");
            }
          }, 110);
        }
        clickedSpatialEl.click();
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
