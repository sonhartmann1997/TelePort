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
        let gp = null;
        if (pads) {
          for (let i = 0; i < pads.length; i++) {
            if (pads[i] && pads[i].connected !== false) { gp = pads[i]; break; }
          }
        }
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
          // O(1) Direkt-Sibling-Check ohne getBoundingClientRect / querySelectorAll für flache Button-Reihen auf der Detailseite
          if (currentSpatialEl.parentElement === rowContainer) {
            let sib = dir === "right" ? currentSpatialEl.nextElementSibling : currentSpatialEl.previousElementSibling;
            while (sib) {
              if (
                !sib.disabled &&
                !sib.hidden &&
                sib.style.display !== "none" &&
                sib.matches &&
                sib.matches(FOCUSABLE_SELECTOR)
              ) {
                return false;
              }
              sib = dir === "right" ? sib.nextElementSibling : sib.previousElementSibling;
            }
            return true;
          }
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
            const nowClick = Date.now();
            if (_lastCardSpatialClickEl === targetCard && (nowClick - _lastCardSpatialClickAt) < 200) {
              return;
            }
            _lastCardSpatialClickEl = targetCard;
            _lastCardSpatialClickAt = nowClick;
            if (targetCard.classList && typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient()) {
              targetCard.classList.add("is-tv-click-flash");
              setTimeout(() => {
                if (targetCard && targetCard.classList) targetCard.classList.remove("is-tv-click-flash");
              }, 110);
            }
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

        if (
          ev.key === "Delete" &&
          !ev.repeat &&
          !isTypingInInput &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          currentSpatialEl.classList &&
          currentSpatialEl.classList.contains("tp-cw-card") &&
          typeof dismissContinueWatchingItemClient === "function"
        ) {
          const cwMediaId = currentSpatialEl.getAttribute("data-cw-media-id") || "";
          if (cwMediaId) {
            ev.preventDefault();
            ev.stopPropagation();
            dismissContinueWatchingItemClient(cwMediaId, currentSpatialEl);
            return;
          }
        }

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
          if (closeTopOverlayForBack(
            document.getElementById("tpTofuDiagnosisModalOverlay"),
            "#tpTofuDiagCloseBtn, .btn.close-slate",
            typeof closeTelePortTofuDiagnosisModalClient === "function" ? closeTelePortTofuDiagnosisModalClient : null
          )) return;
          if (closeTopOverlayForBack(
            document.getElementById("tpProfilePinModalOverlay"),
            "#tpProfilePinCloseBtn, .btn.close-slate",
            typeof closeHouseholdProfilePinModalClient === "function" ? function() { closeHouseholdProfilePinModalClient(true); } : null
          )) return;
          if (document.getElementById("tpDeviceRevokedOverlay")) {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          if (
            document.getElementById("pageJumpModalRoot")?.firstElementChild ||
            document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop")
          ) {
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
          if (closeTopOverlayForBack(document.getElementById("tpIosWebStreamGuardModal"), "#tpIosGuardCloseBtn, .btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpWebCodecHintOverlay"), ".btn.close-slate")) return;
          if (closeTopOverlayForBack(document.getElementById("tpWebStreamPlayerOverlay"), "#tpWebStreamCloseBtn")) return;
          if (closeTopOverlayForBack(
            document.getElementById("tpV1KeyringModalOverlay"),
            "#tpV1KeyringCloseBtn",
            typeof closeTeleportV1KeyringModalClient === "function" ? closeTeleportV1KeyringModalClient : null
          )) return;
          if (
            document.getElementById("tpK3SheetBackdrop") &&
            typeof handleK3OnboardingBackActionClient === "function" &&
            handleK3OnboardingBackActionClient()
          ) {
            if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
            invalidateSpatialVisibleFocusablesCache();
            markJsBackHandled();
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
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
          !getTopBlockingModalOverlayClient()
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
          !getTopBlockingModalOverlayClient() &&
          !document.getElementById("modalRoot")?.firstElementChild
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
            const rmSubOpenForType = Boolean(elevForKeys.classList.contains("has-subpanel") && rmSub && rmSub.offsetParent !== null);
            const rmQ = rmSubOpenForType ? document.getElementById("rmQueryInput") : null;
            if (rmQ && rmQ.offsetParent !== null && !rmQ.disabled) {
              setSpatialFocus(rmQ, false);
              rmQ.focus();
              try {
                const len = String(rmQ.value || "").length;
                rmQ.setSelectionRange(len, len);
              } catch (_selErr) {}
              return;
            }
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
          !getTopBlockingModalOverlayClient()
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
          const hasTrappedDialogOverlay = Boolean(getTopBlockingModalOverlayClient());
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
          !getTopBlockingModalOverlayClient() &&
          !document.getElementById("modalRoot")?.firstElementChild &&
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
          const isPageJumpOpenForKeys = Boolean(
            document.getElementById("pageJumpModalRoot")?.firstElementChild ||
            document.getElementById("customDialogRoot")?.querySelector(".page-jump-modal-backdrop")
          );
          const isBlockingTopOverlayForGlobalKeys = Boolean(getTopBlockingModalOverlayClient());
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
          if (isSpaceKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
            if (isCatalogCardDirectlyActiveClient()) {
              ev.preventDefault();
              ev.stopPropagation();
              if (!ev.repeat) {
                triggerCardTrailerByElClient(currentSpatialEl, ev);
              }
              return;
            }
            const spTag = currentSpatialEl ? String(currentSpatialEl.tagName || "").toUpperCase() : "";
            const spRole = currentSpatialEl && currentSpatialEl.getAttribute ? String(currentSpatialEl.getAttribute("role") || "").toLowerCase() : "";
            const isSpatialSpaceActivatable = Boolean(
              currentSpatialEl &&
              document.body.contains(currentSpatialEl) &&
              activeTag !== "SELECT" &&
              (
                spTag === "BUTTON" ||
                spTag === "SUMMARY" ||
                spRole === "tab" ||
                spRole === "button" ||
                (currentSpatialEl.matches && currentSpatialEl.matches(".btn, .tp-k3-seg-btn, .tp-acc-seg-btn, .tp-keyring-tab, .tp-admin-primary-tab, .season-tab-btn, .media-mode-tab, .ff-tab-btn, .genre-overlay-type-btn"))
              )
            );
            if (isSpatialSpaceActivatable) {
              ev.preventDefault();
              ev.stopPropagation();
              if (!ev.repeat) {
                handleSpatialConfirmAction();
              }
              return;
            }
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
          const hasOverlayAboveModalRight = Boolean(getTopBlockingModalOverlayClient());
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
          const hasOverlayAboveModalLeft = Boolean(getTopBlockingModalOverlayClient());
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
          const modalOpenDown = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          if (modalOpenDown && !ev.repeat) {
            resetVerticalTurboStreakClient();
          }
          const isEffectiveDownRepeat = modalOpenDown
            ? Boolean(ev.repeat)
            : Boolean(
                ev.repeat ||
                (verticalPhysicalKeyDownDir === "down" && (nowDownTs - verticalPhysicalLastKeyDownAt) < 320) ||
                (verticalTurboDir === "down" && (verticalHoldTimer || verticalTurboExpressDone))
              );
          verticalPhysicalKeyDownDir = "down";
          verticalPhysicalLastKeyDownAt = nowDownTs;
          if (!modalOpenDown && isEffectiveDownRepeat && verticalTurboDir === "down" && (verticalHoldTimer || verticalTurboExpressDone)) {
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
          const modalOpenUp = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          if (modalOpenUp && !ev.repeat) {
            resetVerticalTurboStreakClient();
          }
          const isEffectiveUpRepeat = modalOpenUp
            ? Boolean(ev.repeat)
            : Boolean(
                ev.repeat ||
                window._tpSearchHoldUpWaitKeyUp ||
                (verticalPhysicalKeyDownDir === "up" && (nowUpTs - verticalPhysicalLastKeyDownAt) < 320) ||
                (verticalTurboDir === "up" && (verticalHoldTimer || verticalTurboExpressDone))
              );
          verticalPhysicalKeyDownDir = "up";
          verticalPhysicalLastKeyDownAt = nowUpTs;
          if (
            !modalOpenUp && (
              window._tpSearchHoldUpWaitKeyUp ||
              (isEffectiveUpRepeat && verticalTurboDir === "up" && (verticalHoldTimer || verticalTurboExpressDone))
            )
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

        // In Filter-Inputs des rechten Menüs beendet Enter/OK sauber die Texteingabe und springt bei Treffern im Suchfeld direkt zum ersten Eintrag!
        if (
          isConfirmSelectKeyClient(ev) &&
          isTypingInInput &&
          activeEl &&
          activeEl.closest &&
          activeEl.closest("#rightMenuSubPanel")
        ) {
          ev.preventDefault();
          if (!ev.repeat) {
            const firstMatchCard = activeEl.id === "rmQueryInput"
              ? document.querySelector("#rmEntriesScrollMount .rm-entry-card")
              : null;
            activeEl.blur();
            setSpatialFocus(firstMatchCard || activeEl, Boolean(firstMatchCard), "down");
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
              const holdEl = currentSpatialEl;
              cardEnterHoldVisualTimer = setTimeout(() => {
                cardEnterHoldVisualTimer = null;
                if (cardEnterHoldTarget === holdEl && !cardEnterHoldTriggered && holdEl.classList) {
                  holdEl.classList.add("is-enter-holding");
                }
              }, CARD_ENTER_HOLD_VISUAL_DELAY_MS);
              cardEnterHoldTimer = setTimeout(() => {
                cardEnterHoldTimer = null;
                if (cardEnterHoldVisualTimer) {
                  clearTimeout(cardEnterHoldVisualTimer);
                  cardEnterHoldVisualTimer = null;
                }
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

        // Type-to-Search: Sobald auf der Tastatur ein Buchstabe/Zahl getippt wird, startet automatisch die Suche (im offenen rechten Untermenü direkt in #rmQueryInput)!
        if (!isTypingInInput && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.length === 1 && /[a-zA-Z0-9äöüÄÖÜß]/.test(ev.key)) {
          const modalOpen = Boolean(document.getElementById("modalRoot")?.firstElementChild);
          const blockingOverlayOpen = Boolean(getTopBlockingModalOverlayClient());
          const fgCinemaOpen = Boolean(getActiveForegroundCinemaContextClient());
          const elevForType = document.getElementById("tvQuickJumpElevator");
          const rmOpen = Boolean(
            elevForType &&
            !elevForType.classList.contains("is-dismissed") &&
            (elevForType.classList.contains("has-subpanel") || elevForType.classList.contains("is-visible") || elevForType.classList.contains("is-hover-expanded"))
          );
          const rmSubOpen = Boolean(rmOpen && elevForType && elevForType.classList.contains("has-subpanel"));
          const genreOverlayOpenType = Boolean(document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open"));
          if (rmSubOpen && !modalOpen && !blockingOverlayOpen && !fgCinemaOpen && !state.sidebarOpen) {
            const rmQ = document.getElementById("rmQueryInput");
            if (rmQ) {
              setSpatialFocus(rmQ, false);
              rmQ.focus();
            }
          } else if (
            !modalOpen &&
            !blockingOverlayOpen &&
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
      let gamepadLastRafTs = 0;
      let activeControllerBrand = "";
      let gamepadVerticalHeld = false;
      let gamepadBtnAPrevPressed = false;
      let gamepadBtnADownAt = 0;
      let gamepadBtnACardEl = null;
      let gamepadBtnAHoldFired = false;
      const gamepadPrevButtons = {
        A: false,
        B: false,
        X: false,
        Y: false,
        LB: false,
        RB: false,
        Select: false,
        Start: false,
        R3: false
      };
      const gamepadActionCooldowns = Object.create(null);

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
        if (typeof gamepadBtnACardEl !== "undefined" && gamepadBtnACardEl) {
          try { gamepadBtnACardEl.classList.remove("is-enter-holding"); } catch (_e) {}
          gamepadBtnACardEl = null;
        }
        if (typeof gamepadBtnAPrevPressed !== "undefined") gamepadBtnAPrevPressed = false;
        if (typeof gamepadLastRafTs !== "undefined") gamepadLastRafTs = 0;
        if (typeof gamepadPrevButtons === "object" && gamepadPrevButtons) {
          for (const k in gamepadPrevButtons) {
            gamepadPrevButtons[k] = false;
          }
        }
        if (typeof gamepadVerticalHeld !== "undefined") gamepadVerticalHeld = false;
        if (typeof window !== "undefined") window._tpGpLastHeldDir = "";
        if (typeof verticalHoldTimer !== "undefined" && verticalHoldTimer) {
          clearTimeout(verticalHoldTimer);
          verticalHoldTimer = null;
        }
        const hud = document.getElementById("controllerHudBar");
        if (hud) hud.classList.remove("visible");
      }

      function startGamepadPollLoopClient() {
        if (gamepadPollActive || document.hidden) return;
        gamepadPollActive = true;
        gamepadPollRafId = requestAnimationFrame(pollGamepadNavigation);
      }
