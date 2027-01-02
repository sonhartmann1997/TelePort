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
        if (typeof clearSpatialRectCacheOnly === "function") clearSpatialRectCacheOnly();
        else invalidateSpatialTickRectCache();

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
              getTopBlockingModalOverlayClient() ||
              (elevHoverFast && elevHoverFast.classList.contains("is-hover-expanded")) ||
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
                  // Letzte unvollständige Reihe beim Runterdrücken auf die horizontal nächstgelegene Karte der Folgezeile springen
                  if (dir === "down") {
                    const curCxFast = currentSpatialEl.offsetLeft + (currentSpatialEl.offsetWidth / 2);
                    let probe = currentSpatialEl.nextElementSibling;
                    let nextRowTop = null;
                    let bestCardBelow = null;
                    let bestCardBelowDx = Infinity;
                    while (probe) {
                      if (probe.classList && probe.classList.contains("card") && probe.offsetTop > curTop + 28) {
                        if (nextRowTop === null) {
                          nextRowTop = probe.offsetTop;
                        } else if (probe.offsetTop > nextRowTop + 28) {
                          break;
                        }
                        const dxFast = Math.abs((probe.offsetLeft + (probe.offsetWidth / 2)) - curCxFast);
                        if (dxFast < bestCardBelowDx) {
                          bestCardBelowDx = dxFast;
                          bestCardBelow = probe;
                        }
                      }
                      probe = probe.nextElementSibling;
                    }
                    if (bestCardBelow) {
                      edgePushLastStepAt = Date.now();
                      edgePushArrivedEl = null;
                      setSpatialFocus(bestCardBelow, !suppressScroll, "down");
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

        const sbDrawerEarlyCheck = document.getElementById("filterSidebarDrawer");
        const isLeftSidebarTopEarly = Boolean(
          state.sidebarOpen &&
          sbDrawerEarlyCheck &&
          sbDrawerEarlyCheck.classList.contains("open") &&
          !getTopBlockingModalOverlayClient()
        );
        if (
          isLeftSidebarTopEarly &&
          dir === "left" &&
          (!currentSpatialEl || !sbDrawerEarlyCheck.contains(currentSpatialEl)) &&
          !sbDrawerEarlyCheck.classList.contains("has-subpanel")
        ) {
          if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320)) {
            return;
          }
          if (typeof closeFilterSidebar === "function") {
            closeFilterSidebar(false);
          }
          return;
        }

        const elevElForHoverCheck = document.getElementById("tvQuickJumpElevator");
        const hasModalAboveElevator = Boolean(
          getTopBlockingModalOverlayClient() ||
          document.getElementById("modalRoot")?.firstElementChild
        );
        if (
          !hasModalAboveElevator &&
          elevElForHoverCheck &&
          !elevElForHoverCheck.classList.contains("is-dismissed") &&
          (elevElForHoverCheck.classList.contains("is-hover-expanded") || elevElForHoverCheck.classList.contains("has-subpanel")) &&
          (!currentSpatialEl || !(currentSpatialEl.closest && currentSpatialEl.closest("#tvQuickJumpElevator")))
        ) {
          if (dir === "right" && !elevElForHoverCheck.classList.contains("has-subpanel")) {
            if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320)) {
              return;
            }
            if (typeof closeRightMenuOverlayClient === "function") {
              closeRightMenuOverlayClient(null, true);
            }
            return;
          }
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
        const _topBlockingOvCur = getTopBlockingModalOverlayClient();
        const _isCurFixedOrOverlay = Boolean(
          currentSpatialEl.id === "smartPageIndicatorBtn" ||
          currentSpatialEl.id === "catalogBackToTopFab" ||
          (_topBlockingOvCur && _topBlockingOvCur.contains && _topBlockingOvCur.contains(currentSpatialEl)) ||
          (currentSpatialEl.closest && (
            currentSpatialEl.closest("header") ||
            currentSpatialEl.closest(".search-bar-outer") ||
            currentSpatialEl.closest("#searchAutocompleteBox") ||
            currentSpatialEl.closest("#searchGenreDropdownOverlay") ||
            currentSpatialEl.closest("#tvQuickJumpElevator") ||
            currentSpatialEl.closest("#modalRoot") ||
            currentSpatialEl.closest(".tp-overlay-backdrop") ||
            currentSpatialEl.closest(".tp-k3-sheet-backdrop")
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
          !getTopBlockingModalOverlayClient()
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
            const cRect = getCachedSpatialRect(container);
            if (cRect.width <= 16 || cRect.height <= 16) return [];
            const meta = [];
            for (let i = 0; i < list.length; i++) {
              const cand = list[i];
              if (!container.contains(cand)) continue;
              const m = measureSidebarItem(cand);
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
            const out = [];
            for (let i = 0; i < list.length; i++) {
              const cand = list[i];
              if (!sbHeader.contains(cand)) continue;
              const m = measureSidebarItem(cand);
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

          const closeLeftSidebarToCatalogFromEdge = () => {
            if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320)) {
              return;
            }
            if (typeof closeFilterSidebar === "function") {
              closeFilterSidebar(false);
            }
          };

          if (inSbHeader) {
            const headerItems = getHeaderItems();
            const hIdx = headerItems.findIndex(it => it.el === currentSpatialEl);
            if (dir === "left") {
              if (window._sbSplitPreviewTimer) { clearTimeout(window._sbSplitPreviewTimer); window._sbSplitPreviewTimer = null; }
              window._sbPrefXLeftCol = null;
              window._sbPrefXRightCol = null;
              if (hIdx > 0) {
                setSpatialFocus(headerItems[hIdx - 1].el, !suppressScroll, "left");
              } else {
                closeLeftSidebarToCatalogFromEdge();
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
                    const previewDelayMs = (document.body && (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite")) ? 180 : 65;
                    window._sbSplitPreviewTimer = setTimeout(() => {
                      window._sbSplitPreviewTimer = null;
                      if (!state.sidebarOpen || !sbDrawer || !sbDrawer.classList.contains("has-subpanel")) return;
                      if (nextCat !== state.sidebarTab) {
                        switchSidebarCategoryTab(nextCat, "preview");
                      }
                    }, previewDelayMs);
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
                  } else {
                    closeLeftSidebarToCatalogFromEdge();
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
          !getTopBlockingModalOverlayClient()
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
            const compactK3BarUp = document.querySelector("#tpStatusAmpelBannerMount .tp-k3-onboard-card.is-compact");
            if (compactK3BarUp && compactK3BarUp.offsetParent !== null) {
              const compactUpTarget = [
                document.getElementById("tpK3OpenSheetBtn"),
                compactK3BarUp.querySelector(".tp-k3-compact-trigger"),
                document.getElementById("tpK3DismissBtn")
              ].find(el => el && !el.disabled && !el.hidden && list.includes(el)) || null;
              if (compactUpTarget) {
                setSpatialFocus(compactUpTarget, true, "up");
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

        // Kompakte K3-Floating-Leiste (.tp-k3-onboard-card.is-compact) zwischen Header und Hero:
        // Links/Rechts wechselt sauber zwischen Trigger, #tpK3OpenSheetBtn und #tpK3DismissBtn; Hoch -> Header; Runter -> Hero/Katalog
        const curCompactK3Bar = currentSpatialEl.closest ? currentSpatialEl.closest("#tpStatusAmpelBannerMount .tp-k3-onboard-card.is-compact") : null;
        if (curCompactK3Bar) {
          if (dir === "left" || dir === "right") {
            const compactBtns = [
              curCompactK3Bar.querySelector(".tp-k3-compact-trigger"),
              document.getElementById("tpK3OpenSheetBtn"),
              document.getElementById("tpK3DismissBtn")
            ].filter(el => el && !el.disabled && !el.hidden && list.includes(el));
            const cIdx = compactBtns.indexOf(currentSpatialEl);
            if (cIdx !== -1) {
              const nextCIdx = dir === "right" ? cIdx + 1 : cIdx - 1;
              if (nextCIdx >= 0 && nextCIdx < compactBtns.length) {
                setSpatialFocus(compactBtns[nextCIdx], true, dir);
              }
              return;
            }
          }
          if (dir === "up") {
            if (focusSearchOrHeaderUp()) return;
          }
          if (dir === "down") {
            const isScrolledPastHeroK3 = Boolean(
              (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog) ||
              (document.body && document.body.classList.contains("hero-scrolled-past")) ||
              (typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden))
            );
            if (!isScrolledPastHeroK3) {
              const heroEntryFromK3 = [
                document.getElementById("heroBtnPlay"),
                document.getElementById("heroBtnTrailer"),
                document.getElementById("heroBtnDetails"),
                document.getElementById("heroBtnWishlist"),
                document.querySelector("#heroMetaCleanEl .hero-meta-year"),
                document.querySelector("#heroMetaCleanEl .hero-meta-genre")
              ].find(el => el && isSpatialElTrulyVisibleClient(el)) || null;
              if (heroEntryFromK3) {
                setSpatialFocus(heroEntryFromK3, !suppressScroll, "down");
                return;
              }
            }
            const firstDirectCardFromK3 = document.querySelector("#resultsGridContainer .card, #appRoot .card");
            if (firstDirectCardFromK3 && list.includes(firstDirectCardFromK3)) {
              setSpatialFocus(firstDirectCardFromK3, !suppressScroll, "down");
              return;
            }
            const firstFilterFromK3 = document.querySelector(".floating-filter-bar .mode-filter-select, .floating-filter-bar .new-filter-select, .floating-filter-bar .sort-select, .floating-filter-bar .ff-controls-grid > .btn, .floating-filter-bar .f-pill");
            if (firstFilterFromK3 && list.includes(firstFilterFromK3)) {
              setSpatialFocus(firstFilterFromK3, !suppressScroll, "down");
              return;
            }
          }
        }

        // Kompakter 1-Zeilen Spotlight-Strip (.hero-collapsed-strip): Hoch springt zur kompakten K3-Leiste oder direkt zur Suche (#searchInput)
        const curCollapsedStrip = currentSpatialEl.closest ? currentSpatialEl.closest(".hero-collapsed-strip") : null;
        if (curCollapsedStrip && dir === "up") {
          const compactK3StripUp = document.querySelector("#tpStatusAmpelBannerMount .tp-k3-onboard-card.is-compact");
          if (compactK3StripUp && compactK3StripUp.offsetParent !== null) {
            const compactStripTarget = [
              document.getElementById("tpK3OpenSheetBtn"),
              compactK3StripUp.querySelector(".tp-k3-compact-trigger"),
              document.getElementById("tpK3DismissBtn")
            ].find(el => el && !el.disabled && !el.hidden && list.includes(el)) || null;
            if (compactStripTarget) {
              setSpatialFocus(compactStripTarget, true, "up");
              return;
            }
          }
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
            // Kompakte K3-Floating-Leiste zwischen Header und Hero per D-Pad erreichbar machen
            const compactK3BarDown = document.querySelector("#tpStatusAmpelBannerMount .tp-k3-onboard-card.is-compact");
            if (compactK3BarDown && compactK3BarDown.offsetParent !== null) {
              const compactDownTarget = [
                document.getElementById("tpK3OpenSheetBtn"),
                compactK3BarDown.querySelector(".tp-k3-compact-trigger"),
                document.getElementById("tpK3DismissBtn")
              ].find(el => el && !el.disabled && !el.hidden && list.includes(el)) || null;
              if (compactDownTarget) {
                setSpatialFocus(compactDownTarget, !suppressScroll, "down");
                return;
              }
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
            const allCards = document.querySelectorAll("#resultsGridContainer .card, #appRoot .card");
            const vhBound = window.innerHeight + 40;
            let bestCard = null;
            let bestRight = -Infinity;
            for (let i = 0; i < allCards.length; i++) {
              const el = allCards[i];
              if (!el || el.offsetParent === null) continue;
              const r = el.getBoundingClientRect();
              if (r.top >= 48 && r.bottom <= vhBound && r.width > 4 && r.right > bestRight) {
                bestRight = r.right;
                bestCard = el;
              }
            }
            if (bestCard) {
              setSpatialFocus(bestCard, false, "left");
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
            return list.filter(el => {
              if (!subPanelEl.contains(el)) return false;
              if (!isRmItemVisible(el)) return false;
              if (entriesMountEl && entriesMountEl.contains(el)) return false;
              return true;
            });
          };

          const inRightHeader = Boolean(rightHeaderEl && rightHeaderEl.contains(currentSpatialEl));
          if (inRightHeader) {
            if (dir === "right") {
              if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320)) {
                return;
              }
              returnFocusToCatalogFromRightMenu();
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
            // - Rechts (→) am rechten Rand schließt die rechte Sidebar wieder (wie beim Öffnen nur entgegengesetzt)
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
              if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320)) {
                return;
              }
              returnFocusToCatalogFromRightMenu();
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
              if (isHeroStageContainer && !(document.body && document.body.getAttribute("data-device") === "tv")) {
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
              if (typeof syncExpandableDescriptionsOverflowClient === "function" && !(curOverviewBox.dataset && curOverviewBox.dataset.tpOverflowMeasured === "1")) {
                syncExpandableDescriptionsOverflowClient(curOverviewBox);
                if (curOverviewBox.dataset) curOverviewBox.dataset.tpOverflowMeasured = "1";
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
              // O(1) Direkt-Einstieg auf den bevorzugten oberen Fokus-Punkt (vermeidet Komplett-Scan aller 80+ Body-Elemente auf TV!)
              const quickSmartEntry = [
                detailContentBody.querySelector("#detailStreamsSection .season-tab-btn.active"),
                detailContentBody.querySelector("#detailStreamsSection .season-tab-btn"),
                detailContentBody.querySelector("#detailStreamsSection .btn-stream-clean"),
                detailContentBody.querySelector("#detailStreamsSection .ep-title"),
                detailContentBody.querySelector("#detailCreditsDrawerEl"),
                detailContentBody.querySelector(".detail-cast-card"),
                detailContentBody.querySelector(".detail-sim-card")
              ].find(el => el && isSpatialElTrulyVisibleClient(el)) || null;
              let smartEntry = quickSmartEntry;
              if (!smartEntry) {
                const bodyEls = getVisibleInModalContainer(detailContentBody).filter(el => isSpatialElTrulyVisibleClient(el));
                smartEntry = bodyEls[0] || null;
              }
              if (smartEntry) {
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
            if (descBoxEl && typeof syncExpandableDescriptionsOverflowClient === "function" && !(descBoxEl.dataset && descBoxEl.dataset.tpOverflowMeasured === "1")) {
              syncExpandableDescriptionsOverflowClient(descBoxEl);
              if (descBoxEl.dataset) descBoxEl.dataset.tpOverflowMeasured = "1";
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
                const trRect = getCachedSpatialRect(candTrack);
                const cRect = getCachedSpatialRect(cand);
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

        // Deterministische TV-Navigation für die kompakte „Weiter schauen“-Leiste (.tp-cw-scroll / .tp-cw-card):
        // Links/Rechts wandert Karte für Karte mit mittigem Scrollen; am linken/rechten Rand öffnet Weiterdrücken die jeweilige Sidebar!
        const curCwScroll = currentSpatialEl.closest ? currentSpatialEl.closest(".tp-cw-scroll") : null;
        if (curCwScroll && currentSpatialEl.classList && currentSpatialEl.classList.contains("tp-cw-card")) {
          const cwCards = Array.from(curCwScroll.querySelectorAll(".tp-cw-card")).filter(el => list.includes(el));
          const cwIdx = cwCards.indexOf(currentSpatialEl);
          if (cwIdx !== -1 && (dir === "left" || dir === "right")) {
            const nextCwIdx = dir === "right" ? cwIdx + 1 : cwIdx - 1;
            if (nextCwIdx >= 0 && nextCwIdx < cwCards.length) {
              const targetCw = cwCards[nextCwIdx];
              edgePushLastStepAt = Date.now();
              edgePushArrivedEl = null;
              setSpatialFocus(targetCw, !suppressScroll, dir);
              try {
                const desiredLeft = Math.max(0, targetCw.offsetLeft - Math.max(0, (curCwScroll.clientWidth - targetCw.offsetWidth) / 2));
                curCwScroll.scrollTo({ left: desiredLeft, behavior: suppressScroll ? "auto" : "smooth" });
              } catch (_cwScrErr) {}
              return;
            }
            const nowEdgeCw = Date.now();
            if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdgeCw - edgePushLastStepAt < 200)) {
              edgePushArrivedEl = currentSpatialEl;
              edgePushArrivedAt = nowEdgeCw;
              return;
            }
            if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdgeCw - edgePushArrivedAt < 180)) {
              return;
            }
            edgePushArrivedEl = null;
            if (dir === "left" && typeof toggleFilterSidebar === "function") {
              lastElevatorReturnEl = currentSpatialEl;
              window._tpSidebarOpenedByEdgeAt = Date.now();
              toggleFilterSidebar();
              return;
            }
            if (dir === "right") {
              const elevCw = document.getElementById("tvQuickJumpElevator");
              if (elevCw) {
                lastElevatorReturnEl = currentSpatialEl;
                window._tpSidebarOpenedByEdgeAt = Date.now();
                if (typeof openRightMenuOverlayClient === "function") {
                  openRightMenuOverlayClient(true);
                }
                const targetElevBtnCw = document.getElementById("tvElevBtnWishlist") || document.getElementById("tvElevBtnSearch") || elevCw.querySelector(".tv-elevator-btn");
                if (targetElevBtnCw) {
                  setSpatialFocus(targetElevBtnCw, false, "right");
                }
                return;
              }
            }
          }
          if (dir === "down") {
            const cwRectDown = getSpatialLayoutBox(currentSpatialEl);
            const cwCxDown = cwRectDown.left + cwRectDown.width / 2;
            const ffBarDown = document.querySelector(".floating-filter-bar");
            const downTargets = ffBarDown
              ? Array.from(ffBarDown.querySelectorAll(".mode-filter-select, .new-filter-select, .sort-select, .ff-controls-grid > .btn, .f-pill, .return-last-detail-chip, .world-portal-card")).filter(el => el && !el.disabled && el.offsetParent !== null)
              : [];
            const gridFallback = downTargets.length > 0 ? downTargets : Array.from(document.querySelectorAll("#resultsGridContainer .card")).slice(0, 12);
            if (gridFallback.length > 0) {
              let bestDown = gridFallback[0];
              let bestDownDist = Infinity;
              for (let i = 0; i < gridFallback.length; i++) {
                const r = getSpatialLayoutBox(gridFallback[i]);
                const d = Math.abs((r.left + r.width / 2) - cwCxDown) + Math.max(0, r.top - cwRectDown.bottom) * 0.2;
                if (d < bestDownDist) { bestDownDist = d; bestDown = gridFallback[i]; }
              }
              setSpatialFocus(bestDown, !suppressScroll, "down");
              return;
            }
          }
          if (dir === "up") {
            if (typeof expandHeroSliderAndFocusClient === "function" && expandHeroSliderAndFocusClient("hero")) {
              return;
            }
            const collapseBtnUp = document.querySelector("#tpContinueWatchingMount .tp-cw-collapse-btn");
            if (collapseBtnUp && collapseBtnUp.offsetParent !== null) {
              setSpatialFocus(collapseBtnUp, !suppressScroll, "up");
              return;
            }
            if (focusSearchOrHeaderUp()) return;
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
              edgePushLastStepAt = Date.now();
              edgePushArrivedEl = null;
              setSpatialFocus(trackCards[nextTIdx], !suppressScroll, dir);
              return;
            }
            const canBreakDetailTrack = Boolean(
              typeof isDetailLowerZoneActiveClient === "function" &&
              isDetailLowerZoneActiveClient() &&
              !state.sidebarOpen
            );
            if (canBreakDetailTrack) {
              const nowEdgeTr = Date.now();
              if (isRepeatEvent && edgePushArrivedEl !== currentSpatialEl && (nowEdgeTr - edgePushLastStepAt < 200)) {
                edgePushArrivedEl = currentSpatialEl;
                edgePushArrivedAt = nowEdgeTr;
                return;
              }
              if (isRepeatEvent && edgePushArrivedEl === currentSpatialEl && (nowEdgeTr - edgePushArrivedAt < 180)) {
                return;
              }
              edgePushArrivedEl = null;
              if (dir === "left" && typeof toggleFilterSidebar === "function") {
                lastElevatorReturnEl = currentSpatialEl;
                window._tpSidebarOpenedByEdgeAt = Date.now();
                toggleFilterSidebar();
                return;
              }
              if (dir === "right" && typeof openRightMenuOverlayClient === "function") {
                lastElevatorReturnEl = currentSpatialEl;
                window._tpSidebarOpenedByEdgeAt = Date.now();
                openRightMenuOverlayClient(true);
                return;
              }
            }
            return;
          }
        }

        const curRect = getSpatialLayoutBox(curHero ? curHero : currentSpatialEl);
        const cx = curRect.left + curRect.width / 2;
        const cy = curRect.top + curRect.height / 2;

        // Rechts-Rand-Ausbruch & Links-Rand-Ausbruch + Intelligente Zonen-Übergänge (Filterleiste ↔ Weiter schauen ↔ Hero-Slider ↔ Cover-Grid)
        const inDetailLowerBreakout = Boolean(
          typeof isDetailLowerZoneActiveClient === "function" &&
          isDetailLowerZoneActiveClient() &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest("#detailContentBodyEl")
        );
        const hasOverlayBlockingElevator = Boolean(
          getTopBlockingModalOverlayClient() ||
          (document.getElementById("modalRoot")?.firstElementChild && !inDetailLowerBreakout) ||
          state.sidebarOpen
        );
        const isCurrentCatalogCard = Boolean(currentSpatialEl.classList && currentSpatialEl.classList.contains("card"));
        const inFloatingFilterBar = Boolean(currentSpatialEl.closest && currentSpatialEl.closest(".floating-filter-bar"));

        // 1) Filterleiste + Hoch: erst gezielt in die sichtbare „Weiter schauen“-Leiste (falls ausgeklappt)
        if (inFloatingFilterBar && dir === "up" && !hasOverlayBlockingElevator) {
          const cwCardsAbove = Array.from(document.querySelectorAll("#tpContinueWatchingMount .tp-cw-card")).filter(el => el && el.offsetParent !== null);
          if (cwCardsAbove.length > 0) {
            let bestCwUp = cwCardsAbove[0];
            let bestCwUpDist = Infinity;
            for (let i = 0; i < cwCardsAbove.length; i++) {
              const r = getSpatialLayoutBox(cwCardsAbove[i]);
              const d = Math.abs((r.left + r.width / 2) - cx);
              if (d < bestCwUpDist) { bestCwUpDist = d; bestCwUp = cwCardsAbove[i]; }
            }
            setSpatialFocus(bestCwUp, !suppressScroll, "up");
            return;
          }
        }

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
          (currentSpatialEl.closest("#appRoot") || inDetailLowerBreakout)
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
              window._tpSidebarOpenedByEdgeAt = Date.now();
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
          (currentSpatialEl.closest("#appRoot") || inDetailLowerBreakout)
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
              window._tpSidebarOpenedByEdgeAt = Date.now();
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
          // Vertikales Rand-Wrap-Around am unteren Ende nur bei bewusstem Einzeltipp und nicht in Einstellungen/Merkliste
          const allowBottomElevatorWrap = !(state && (state.currentView === "settings" || state.currentView === "wishlist"));
          if (allowBottomElevatorWrap && !suppressScroll && !isRepeatEvent && verticalTurboStreak <= 1 && dir === "down" && !hasOverlayBlockingElevator && typeof tvElevatorJumpClient === "function") {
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
      const CARD_ENTER_HOLD_VISUAL_DELAY_MS = 140;
      let cardEnterHoldTimer = null;
      let cardEnterHoldVisualTimer = null;
      let cardEnterHoldTarget = null;
      let cardEnterHoldTriggered = false;
      let _lastCardSpatialClickAt = 0;
      let _lastCardSpatialClickEl = null;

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
        if (cardEnterHoldVisualTimer) {
          clearTimeout(cardEnterHoldVisualTimer);
          cardEnterHoldVisualTimer = null;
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
