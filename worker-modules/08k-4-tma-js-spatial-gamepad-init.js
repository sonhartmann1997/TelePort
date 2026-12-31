      function pollGamepadNavigation(rafTs) {
        gamepadPollRafId = 0;
        if (!gamepadPollActive || document.hidden) {
          gamepadPollActive = false;
          gamepadLastRafTs = 0;
          return;
        }
        try {
          const pads = navigator.getGamepads ? navigator.getGamepads() : [];
          let gp = null;
          if (pads) {
            for (let i = 0; i < pads.length; i++) {
              if (pads[i] && pads[i].connected !== false) { gp = pads[i]; break; }
            }
          }
          if (!gp) {
            stopGamepadPollLoopClient();
            return;
          }
          if (gp) {
            const now = Date.now();
            const rafNow = typeof rafTs === "number" && Number.isFinite(rafTs) ? rafTs : (typeof performance !== "undefined" && performance.now ? performance.now() : now);
            const dt = gamepadLastRafTs > 0
              ? Math.min(0.05, Math.max(0.004, (rafNow - gamepadLastRafTs) / 1000))
              : (1 / 60);
            gamepadLastRafTs = rafNow;

            const axX = gp.axes?.[0] || 0;
            const axY = gp.axes?.[1] || 0;
            const rightStickX = gp.axes?.[2] || 0;
            const rightStickY = gp.axes?.[3] || 0;
            const activeCinemaCtx = getActiveForegroundCinemaContextClient();

            const rawBtnA = Boolean(gp.buttons?.[0]?.pressed);
            const rawBtnB = Boolean(gp.buttons?.[1]?.pressed);
            const rawBtnX = Boolean(gp.buttons?.[2]?.pressed);
            const rawBtnY = Boolean(gp.buttons?.[3]?.pressed);
            const rawBtnLB = Boolean(gp.buttons?.[4]?.pressed);
            const rawBtnRB = Boolean(gp.buttons?.[5]?.pressed);
            const rawBtnSelect = Boolean(gp.buttons?.[8]?.pressed);
            const rawBtnStart = Boolean(gp.buttons?.[9]?.pressed);
            const rawBtnR3 = Boolean(gp.buttons?.[11]?.pressed);

            const edgeA = rawBtnA && !gamepadPrevButtons.A;
            const edgeB = rawBtnB && !gamepadPrevButtons.B;
            const edgeX = rawBtnX && !gamepadPrevButtons.X;
            const edgeY = rawBtnY && !gamepadPrevButtons.Y;
            const edgeLB = rawBtnLB && !gamepadPrevButtons.LB;
            const edgeRB = rawBtnRB && !gamepadPrevButtons.RB;
            const edgeSelect = rawBtnSelect && !gamepadPrevButtons.Select;
            const edgeStart = rawBtnStart && !gamepadPrevButtons.Start;
            const edgeR3 = rawBtnR3 && !gamepadPrevButtons.R3;

            const canRunGpAction = (actionKey, cooldownMs) => {
              const prevAt = gamepadActionCooldowns[actionKey] || 0;
              if (now - prevAt < cooldownMs) return false;
              gamepadActionCooldowns[actionKey] = now;
              return true;
            };
            const syncPrevGpButtons = () => {
              gamepadPrevButtons.A = rawBtnA;
              gamepadPrevButtons.B = rawBtnB;
              gamepadPrevButtons.X = rawBtnX;
              gamepadPrevButtons.Y = rawBtnY;
              gamepadPrevButtons.LB = rawBtnLB;
              gamepadPrevButtons.RB = rawBtnRB;
              gamepadPrevButtons.Select = rawBtnSelect;
              gamepadPrevButtons.Start = rawBtnStart;
              gamepadPrevButtons.R3 = rawBtnR3;
              gamepadBtnAPrevPressed = rawBtnA;
            };

            // Isolierte Trailer-Player Controller-Steuerung (inkl. Pause-Menü & Endcard) ohne jegliche Überschneidung mit dem Hintergrund!
            if (activeCinemaCtx) {
              if (gamepadBtnACardEl) {
                try { gamepadBtnACardEl.classList.remove("is-enter-holding"); } catch (_hcErr) {}
                gamepadBtnACardEl = null;
                gamepadBtnADownAt = 0;
                gamepadBtnAHoldFired = false;
              }
              const btnL2 = Boolean(gp.buttons?.[6]?.pressed || (gp.buttons?.[6]?.value || 0) > 0.45);
              const btnR2 = Boolean(gp.buttons?.[7]?.pressed || (gp.buttons?.[7]?.value || 0) > 0.45);
              if ((btnL2 || btnR2) && canRunGpAction("cinemaVol", 175)) {
                lastGamepadZoomAt = now;
                lastGamepadActivityAt = now;
                engageKeyboardNavMode();
                syncControllerHudBarClient(gp);
                wakeActiveCinemaDockClient(activeCinemaCtx);
                const volDelta = btnR2 ? 10 : -10;
                if (activeCinemaCtx.mode === "detail" && typeof adjustDetailCinemaVolumeStepClient === "function") adjustDetailCinemaVolumeStepClient(volDelta);
                else if (activeCinemaCtx.mode === "hero" && typeof adjustHeroCinemaVolumeStepClient === "function") adjustHeroCinemaVolumeStepClient(volDelta);
              }

              const upC = Boolean(gp.buttons?.[12]?.pressed || axY < -0.55);
              const downC = Boolean(gp.buttons?.[13]?.pressed || axY > 0.55);
              const leftC = Boolean(gp.buttons?.[14]?.pressed || axX < -0.55);
              const rightC = Boolean(gp.buttons?.[15]?.pressed || axX > 0.55);
              const cinemaDirHeld = upC ? "up" : downC ? "down" : leftC ? "left" : rightC ? "right" : "";
              if (!cinemaDirHeld) {
                window._tpGpLastHeldDir = "";
                window._tpGpDirHoldStartAt = 0;
              }
              const isCinemaDirEdge = Boolean(cinemaDirHeld && cinemaDirHeld !== window._tpGpLastHeldDir);
              const isCinemaDirRepeat = Boolean(
                cinemaDirHeld &&
                !isCinemaDirEdge &&
                (now - (window._tpGpDirHoldStartAt || 0) >= 210) &&
                (now - lastGamepadStepAt >= 180)
              );
              const anyCinemaActionEdge = edgeA || edgeB || edgeX || edgeY || edgeLB || edgeRB || edgeStart || edgeSelect || edgeR3;

              if (isCinemaDirEdge || isCinemaDirRepeat || anyCinemaActionEdge) {
                lastGamepadActivityAt = now;
                engageKeyboardNavMode();
                syncControllerHudBarClient(gp);
              }

              if (cinemaDirHeld && (isCinemaDirEdge || isCinemaDirRepeat)) {
                if (isCinemaDirEdge) {
                  window._tpGpLastHeldDir = cinemaDirHeld;
                  window._tpGpDirHoldStartAt = now;
                }
                navigateCinemaPlayerFocusClient(cinemaDirHeld, activeCinemaCtx);
                lastGamepadStepAt = now;
              }
              if (edgeA && canRunGpAction("cinemaA", 160)) {
                confirmCinemaPlayerFocusClient(activeCinemaCtx);
              } else if (edgeB && canRunGpAction("cinemaB", 200)) {
                if (activeCinemaCtx.mode === "detail" && typeof exitDetailForegroundTrailerModeClient === "function") exitDetailForegroundTrailerModeClient();
                else if (activeCinemaCtx.mode === "hero" && typeof exitHeroForegroundTrailerModeClient === "function") exitHeroForegroundTrailerModeClient();
              } else if (edgeStart && canRunGpAction("cinemaStart", 200)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
                if (activeCinemaCtx.isEnded) {
                  if (activeCinemaCtx.mode === "detail" && typeof restartDetailCinemaTrailerClient === "function") restartDetailCinemaTrailerClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof restartHeroCinemaTrailerClient === "function") restartHeroCinemaTrailerClient();
                } else {
                  if (activeCinemaCtx.mode === "detail" && typeof toggleDetailCinemaPlayPauseClient === "function") toggleDetailCinemaPlayPauseClient();
                  else if (activeCinemaCtx.mode === "hero" && typeof toggleHeroCinemaPlayPauseClient === "function") toggleHeroCinemaPlayPauseClient();
                }
              } else if (edgeSelect && canRunGpAction("cinemaSelect", 240)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
              } else if (edgeX && canRunGpAction("cinemaX", 200)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
                if (activeCinemaCtx.mode === "detail" && typeof toggleDetailCinemaSubtitlesClient === "function") toggleDetailCinemaSubtitlesClient();
                else if (activeCinemaCtx.mode === "hero" && typeof toggleHeroCinemaSubtitlesClient === "function") toggleHeroCinemaSubtitlesClient();
              } else if (edgeY && canRunGpAction("cinemaY", 200)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
                if (activeCinemaCtx.mode === "detail" && typeof toggleDetailBackgroundTeaserAudioClient === "function") toggleDetailBackgroundTeaserAudioClient();
                else if (activeCinemaCtx.mode === "hero" && typeof toggleHeroBackgroundTeaserAudioClient === "function") toggleHeroBackgroundTeaserAudioClient();
              } else if ((edgeLB || edgeRB) && canRunGpAction("cinemaLBRB", 160)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
                if (activeCinemaCtx.isEnded) {
                  navigateCinemaPlayerFocusClient(edgeRB ? "right" : "left", activeCinemaCtx);
                } else {
                  const seekSec = edgeRB ? 10 : -10;
                  if (activeCinemaCtx.mode === "detail" && typeof seekDetailCinemaRelativeClient === "function") seekDetailCinemaRelativeClient(seekSec);
                  else if (activeCinemaCtx.mode === "hero" && typeof seekHeroCinemaRelativeClient === "function") seekHeroCinemaRelativeClient(seekSec);
                }
              } else if (edgeR3 && canRunGpAction("cinemaR3", 240)) {
                wakeActiveCinemaDockClient(activeCinemaCtx);
                if (activeCinemaCtx.mode === "detail" && typeof restartDetailCinemaTrailerClient === "function") restartDetailCinemaTrailerClient();
                else if (activeCinemaCtx.mode === "hero" && typeof restartHeroCinemaTrailerClient === "function") restartHeroCinemaTrailerClient();
              }

              syncPrevGpButtons();
              if (lastGamepadActivityAt && now - lastGamepadActivityAt > 8500) {
                const hud = document.getElementById("controllerHudBar");
                if (hud) hud.classList.remove("visible");
              }
              if (gamepadPollActive && !document.hidden) {
                gamepadPollRafId = requestAnimationFrame(pollGamepadNavigation);
              }
              return;
            }

            const topBlockingOverlayGp = getTopBlockingModalOverlayClient();
            const hasTopOverlayGp = Boolean(topBlockingOverlayGp);
            if (hasTopOverlayGp && gamepadBtnACardEl) {
              try { gamepadBtnACardEl.classList.remove("is-enter-holding"); } catch (_hc) {}
              gamepadBtnACardEl = null;
              gamepadBtnADownAt = 0;
              gamepadBtnAHoldFired = false;
            }

            // Rechter Analog-Stick (axes[2], axes[3]): Framerate-unabhängiges Scrollen (dt-skaliert) – strikt gesperrt bei blockierendem Overlay!
            if (!hasTopOverlayGp && (Math.abs(rightStickY) > 0.18 || Math.abs(rightStickX) > 0.22)) {
              lastGamepadActivityAt = now;
              syncControllerHudBarClient(gp);
              userScrolledRecently = true;
              const dy = Math.abs(rightStickY) > 0.18 ? (rightStickY * 1080 * dt) : 0;
              const dx = Math.abs(rightStickX) > 0.22 ? (rightStickX * 960 * dt) : 0;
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

            // L2 / LT (buttons[6]) & R2 / RT (buttons[7]): Seiten-Blättern / Live-Zoom – strikt gesperrt bei blockierendem Overlay!
            const btnL2 = Boolean(gp.buttons?.[6]?.pressed || (gp.buttons?.[6]?.value || 0) > 0.45);
            const btnR2 = Boolean(gp.buttons?.[7]?.pressed || (gp.buttons?.[7]?.value || 0) > 0.45);
            const triggerCooldown = controllerL2R2Mode === "zoom" ? 175 : 260;
            if (!hasTopOverlayGp && (btnL2 || btnR2) && canRunGpAction("triggerL2R2", triggerCooldown)) {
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
            if (edgeA && !hasTopOverlayGp && isCatalogCardDirectlyActiveClient()) {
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
              gamepadActionCooldowns.btnA = now;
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
                gamepadActionCooldowns.btnA = now;
              }
            }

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
            const edgeANonCard = Boolean(edgeA && !gamepadBtnACardEl);
            const anyActionEdge = edgeANonCard || edgeB || edgeX || edgeY || edgeLB || edgeRB || edgeSelect || edgeStart || edgeR3;

            if (isFreshDirEdge || isDirRepeatReady || anyActionEdge) {
              lastGamepadActivityAt = now;
              engageKeyboardNavMode();
              syncControllerHudBarClient(gp);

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

              if (edgeStart && !hasTopOverlayGp && isCatalogCardDirectlyActiveClient() && canRunGpAction("btnStart", 240)) {
                resetVerticalTurboStreakClient();
                triggerCardTrailerByElClient(currentSpatialEl, null);
              } else if (edgeANonCard && currentSpatialEl && canRunGpAction("btnA", 150)) {
                resetVerticalTurboStreakClient();
                handleSpatialConfirmAction();
              } else if (edgeB && canRunGpAction("btnB", 180)) {
                resetVerticalTurboStreakClient();
                if (typeof window.handleTelePortNativeBack === "function") {
                  if (!window.handleTelePortNativeBack(true)) {
                    goBack();
                  }
                } else {
                  goBack();
                }
              } else if (edgeSelect && canRunGpAction("btnSelect", 240)) {
                resetVerticalTurboStreakClient();
                if (topBlockingOverlayGp?.id === "tpKeyboardHelpModal" && typeof toggleKeyboardNavigationHelpOverlayClient === "function") {
                  toggleKeyboardNavigationHelpOverlayClient();
                } else if (!hasTopOverlayGp) {
                  const openModalBdSel = document.querySelector("#modalRoot .modal-backdrop");
                  if (openModalBdSel) {
                    const moreBtnSel = document.getElementById("modalMoreActionsBtn") || document.getElementById("detailCreditsDrawerEl");
                    if (moreBtnSel) {
                      moreBtnSel.click();
                    } else if (typeof toggleKeyboardNavigationHelpOverlayClient === "function") {
                      toggleKeyboardNavigationHelpOverlayClient();
                    }
                  } else if (typeof toggleFilterSidebar === "function") {
                    toggleFilterSidebar();
                  } else if (typeof toggleKeyboardNavigationHelpOverlayClient === "function") {
                    toggleKeyboardNavigationHelpOverlayClient();
                  }
                }
              } else if (edgeX && !hasTopOverlayGp && canRunGpAction("btnX", 200)) {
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
              } else if (edgeY && !hasTopOverlayGp && canRunGpAction("btnY", 220)) {
                if (state.sidebarOpen) closeFilterSidebar();
                const sInp = document.getElementById("searchInput");
                if (sInp) {
                  setSpatialFocus(sInp, true, "up");
                  onSearchInputFocus();
                  sInp.focus();
                }
              } else if (edgeR3 && canRunGpAction("btnR3", 240)) {
                resetUiScale();
              } else if (edgeLB && !hasTopOverlayGp && canRunGpAction("btnLB", 180)) {
                if (document.getElementById("modalRoot")?.firstElementChild && document.getElementById("modalAdjPrevBtn")) {
                  navigateDetailModalAdjacent(-1);
                } else {
                  setHeroSlideIndex(state.heroIndex - 1);
                }
              } else if (edgeRB && !hasTopOverlayGp && canRunGpAction("btnRB", 180)) {
                if (document.getElementById("modalRoot")?.firstElementChild && document.getElementById("modalAdjNextBtn")) {
                  navigateDetailModalAdjacent(1);
                } else {
                  setHeroSlideIndex(state.heroIndex + 1);
                }
              }
            }

            syncPrevGpButtons();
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
      const syncGamepadSleepStateClient = (shouldPause) => {
        if (shouldPause) {
          if (gamepadPollRafId) {
            cancelAnimationFrame(gamepadPollRafId);
            gamepadPollRafId = 0;
          }
          gamepadPollActive = false;
          gamepadLastRafTs = 0;
          if (typeof gamepadBtnACardEl !== "undefined" && gamepadBtnACardEl) {
            try { gamepadBtnACardEl.classList.remove("is-enter-holding"); } catch (_hc) {}
            gamepadBtnACardEl = null;
          }
          gamepadBtnAPrevPressed = false;
          gamepadBtnADownAt = 0;
          gamepadBtnAHoldFired = false;
          gamepadVerticalHeld = false;
          if (typeof gamepadPrevButtons !== "undefined" && gamepadPrevButtons && typeof gamepadPrevButtons === "object") {
            for (const k of Object.keys(gamepadPrevButtons)) gamepadPrevButtons[k] = false;
          }
          if (typeof window !== "undefined") window._tpGpLastHeldDir = "";
        } else if (!document.hidden && !window._tpAppSleeping && hasConnectedGamepadClient()) {
          startGamepadPollLoopClient();
        }
      };
      document.addEventListener("visibilitychange", () => {
        syncGamepadSleepStateClient(document.hidden);
      });
      window.addEventListener("tp:app-sleep-change", (ev) => {
        syncGamepadSleepStateClient(Boolean(ev && ev.detail && ev.detail.sleeping));
      });
      if (hasConnectedGamepadClient()) {
        startGamepadPollLoopClient();
      }
      /* @TMA_LAZY_SPATIAL_JS_END */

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
          const rawWBase = String((typeof __TMA_BOOT !== "undefined" && __TMA_BOOT && __TMA_BOOT.workerOrigin) || (typeof location !== "undefined" ? location.origin : "")).trim();
          const workerBase = (rawWBase && !rawWBase.includes("__TP_WORKER_ORIGIN__") ? rawWBase : (typeof location !== "undefined" ? location.origin : "")).replace(/\\/+$/, "");
          const url = workerBase + "/download/teleport.apk";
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
          let localVerCode = 0;
          try {
            if (window.TelePortNative && typeof window.TelePortNative.getAppVersion === "function") {
              localVer = String(window.TelePortNative.getAppVersion() || "1.0.0").trim();
            }
            if (window.TelePortNative && typeof window.TelePortNative.getAppVersionCode === "function") {
              localVerCode = Number(window.TelePortNative.getAppVersionCode() || 0);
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
            const rawApkOrigin = String((typeof __TMA_BOOT !== "undefined" && __TMA_BOOT && __TMA_BOOT.workerOrigin) || (typeof location !== "undefined" ? location.origin : "")).trim();
            const apkOriginBase = (rawApkOrigin && !rawApkOrigin.includes("__TP_WORKER_ORIGIN__") ? rawApkOrigin : "").replace(/\\/+$/, "");
            if (!apkOriginBase || apkOriginBase === "https://appassets.androidplatform.net") return;
            const res = await fetch(apkOriginBase + "/api/apk/version", { method: "GET" });
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.ok) return;
            const remoteCode = Number(data.versionCode || 0);
            const hasUpdate = Boolean(data.configured && data.version && (compareSemverClient(data.version, localVer) > 0 || (compareSemverClient(data.version, localVer) === 0 && remoteCode > 0 && localVerCode > 0 && remoteCode > localVerCode)));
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
                    if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(false);
                    if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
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
                    const syncedQual = typeof normalizeQuickQualityKeyClient === "function"
                      ? normalizeQuickQualityKeyClient(f.quickFilterQuality || (f.quickFilter4k ? "4k" : ""))
                      : (f.quickFilter4k ? "4k" : "");
                    state.settings.quickFilterQuality = syncedQual;
                    state.settings.quickFilter4k = syncedQual === "4k";
                    state.settings.quickFilterDe = Boolean(f.quickFilterDe);
                    if (typeof f.filtersActive === "boolean") state.settings.filtersActive = f.filtersActive;
                    if (typeof f.showUnreleased === "boolean") state.settings.showUnreleased = f.showUnreleased;
                    const filterMount = document.getElementById("floatingFilterMount");
                    if (filterMount && typeof buildFloatingFilterBarHtml === "function") {
                      tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
                    }
                    if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
                      renderFilterSidebarContent(false);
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
          if (!force && now - lastTvListFetchAt < 120000) {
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
          const activeSyncQual = typeof getActiveQuickQualityClient === "function"
            ? getActiveQuickQualityClient(s)
            : (s.quickFilter4k ? "4k" : "");
          const out = {
            onlyVipStreams: Boolean(s.onlyVipStreams),
            quickFilter4k: activeSyncQual === "4k",
            quickFilterQuality: activeSyncQual,
            quickFilterDe: Boolean(s.quickFilterDe),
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
            typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : ""),
            Boolean(s.quickFilterDe),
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
        const handleTvSyncVisibilityOrSleepClient = (isBackgrounded) => {
          syncNativeKeepScreenOnClient();
          if (isBackgrounded) {
            if (tvStatePollTimer) { clearTimeout(tvStatePollTimer); tvStatePollTimer = null; }
            return;
          }
          if (document.hidden || window._tpAppSleeping) return;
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
        };
        document.addEventListener("visibilitychange", () => {
          handleTvSyncVisibilityOrSleepClient(document.hidden);
        });
        window.addEventListener("tp:app-sleep-change", (ev) => {
          handleTvSyncVisibilityOrSleepClient(Boolean(ev && ev.detail && ev.detail.sleeping));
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
            const tofuDiagOverlay = document.getElementById("tpTofuDiagnosisModalOverlay");
            if (tofuDiagOverlay) {
              if (typeof closeTelePortTofuDiagnosisModalClient === "function") {
                closeTelePortTofuDiagnosisModalClient();
              } else {
                const closeTofuBtn = tofuDiagOverlay.querySelector("#tpTofuDiagCloseBtn, .btn.close-slate");
                if (closeTofuBtn && typeof closeTofuBtn.click === "function") closeTofuBtn.click();
                else tofuDiagOverlay.remove();
              }
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const deviceRevokedOverlay = document.getElementById("tpDeviceRevokedOverlay");
            if (deviceRevokedOverlay) {
              invalidateSpatialVisibleFocusablesCache();
              return markHandled();
            }
            const profilePinOverlay = document.getElementById("tpProfilePinModalOverlay");
            if (profilePinOverlay) {
              if (typeof closeHouseholdProfilePinModalClient === "function") {
                closeHouseholdProfilePinModalClient(true);
              } else {
                const closePinBtn = profilePinOverlay.querySelector("#tpProfilePinCloseBtn, .btn.close-slate");
                if (closePinBtn && typeof closePinBtn.click === "function") closePinBtn.click();
                else profilePinOverlay.remove();
              }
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
            const iosStreamGuardOverlay = document.getElementById("tpIosWebStreamGuardModal");
            if (iosStreamGuardOverlay) {
              const closeIosGuardBtn = iosStreamGuardOverlay.querySelector("#tpIosGuardCloseBtn, .btn.close-slate");
              if (closeIosGuardBtn && typeof closeIosGuardBtn.click === "function") closeIosGuardBtn.click();
              else iosStreamGuardOverlay.remove();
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
            if (
              document.getElementById("tpK3SheetBackdrop") &&
              typeof handleK3OnboardingBackActionClient === "function" &&
              handleK3OnboardingBackActionClient()
            ) {
              if (activeEl && activeEl !== document.body && typeof activeEl.blur === "function") activeEl.blur();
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
            "tpTofuDiagnosisModalOverlay",
            "tpEmergencyVaultConfigOverlay",
            "tpLocalTmdbFallbackOverlay",
            "tpMtprotoLoginModalOverlay",
            "tpBotNotStartedModal",
            "tpVaultOpenBrowserModal",
            "tpIosWebStreamGuardModal",
            "tpWebCodecHintOverlay",
            "tpWebStreamPlayerOverlay",
            "tpV1KeyringModalOverlay",
            "tpProfilePinModalOverlay"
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
                if (returnEl && !getTopBlockingModalOverlayClient()) {
                  setTimeout(() => {
                    if (typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) return;
                    if (returnEl.isConnected && isSpatialElTrulyVisibleClient(returnEl) && !getTopBlockingModalOverlayClient()) {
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
      if (document.body && document.body.getAttribute("data-device") === "tv" && typeof window.ensureTelePortSpatialLoaded === "function") {
        setTimeout(() => {
          window.ensureTelePortSpatialLoaded().catch(() => {});
        }, 0);
      }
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
