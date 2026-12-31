      function scrollToDetailBelowFoldClient(ev, targetId = "detailContentBodyEl") {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (typeof setDetailCurtainZoneClient === "function") {
          setDetailCurtainZoneClient(true, { scrollTargetId: targetId });
          return;
        }
        const targetEl = document.getElementById(targetId) || document.getElementById("detailContentBodyEl");
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const scrollBeh = typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth";
        if (modalBackdrop && targetEl) {
          const backdropRect = modalBackdrop.getBoundingClientRect();
          const targetRect = targetEl.getBoundingClientRect();
          const offsetTop = modalBackdrop.scrollTop + (targetRect.top - backdropRect.top) - 12;
          if (typeof animateContainerScrollTopSmoothClient === "function") {
            animateContainerScrollTopSmoothClient(modalBackdrop, Math.max(0, offsetTop), 380);
          } else {
            modalBackdrop.scrollTo({ top: Math.max(0, offsetTop), behavior: scrollBeh });
          }
          return;
        }
        if (targetEl && typeof targetEl.scrollIntoView === "function") {
          targetEl.scrollIntoView({ behavior: scrollBeh, block: "start" });
        }
      }

      // Reverse-Engineered Netflix Trailer-Engine:
      // Phase 1: Artwork-Hold (~1,45s ruhiges Szenenbild während Pre-Buffering im Hintergrund)
      // Phase 2: Verifizierter Crossfade (erst bei playerState === 1) + Klick/Tap auf Bühne -> Vordergrund
      // Phase 3: End-Fade zurück auf Szenenbild (1,45s vor Schluss gegen YouTube-Endscreen) + Scroll-Auto-Pause
      let detailBgTeaserTimer = null;
      let detailBgTeaserRevealTimer = null;
      let detailBgTeaserRevealTargetAt = 0;
      let detailBgTeaserDelayedPauseTimer = null;
      let detailBgTeaserWatchdogTimer = null;
      let detailBgTeaserHandshakeTimer = null;
      let detailBgTeaserStageOpenedAt = 0;
      let detailBgTeaserPlayingStartedAt = 0;
      let detailBgTeaserChromeShieldRequired = true;
      let detailBgTeaserMuted = true;
      let detailBgTeaserUserMuted = false;
      let detailBgTeaserPendingUnmute = false;
      let detailBgTeaserUnmuteRetries = 0;
      let detailBgTeaserUnmuteRetryTimers = [];
      let detailBgTeaserPaused = false;
      let detailBgTeaserEnded = false;
      let detailBgTeaserPausedByScroll = false;
      let detailBgTeaserIsPlayingConfirmed = false;
      let detailBgTeaserActiveKey = "";
      let detailBgTeaserCandidates = [];
      let detailBgTeaserCandidateIdx = 0;
      let detailBgTeaserStoppedByUser = false;
      let detailBgTeaserCurTime = 0;
      let detailBgTeaserDuration = 0;
      let detailBgTeaserScrubbing = false;
      let detailBgTeaserCcMode = "off";
      let detailBgTeaserSpeed = 1;
      let detailAutoOpenTrailerCancelled = false;
      const clientBlockedYoutubeKeys = new Set();

      function clearDetailUnmuteRetryTimersClient() {
        if (Array.isArray(detailBgTeaserUnmuteRetryTimers) && detailBgTeaserUnmuteRetryTimers.length) {
          detailBgTeaserUnmuteRetryTimers.forEach(t => clearTimeout(t));
          detailBgTeaserUnmuteRetryTimers = [];
        }
      }

      function enforceDetailForegroundUnmuteClient() {
        clearDetailUnmuteRetryTimersClient();
        detailBgTeaserUserMuted = false;
        detailBgTeaserMuted = false;
        detailBgTeaserPendingUnmute = true;
        detailBgTeaserUnmuteRetries = 0;
        window._detailUnmuteGraceUntil = Date.now() + 3000;
        const applyOnce = () => {
          const st = document.getElementById("detailHeroStageEl");
          if (!st || !st.classList.contains("is-trailer-foreground-mode") || detailBgTeaserUserMuted) return;
          const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
          sendYoutubeBgTeaserCommandClient("unMute");
          sendYoutubeBgTeaserCommandClient("setVolume", [targetVol]);
        };
        applyOnce();
        detailBgTeaserUnmuteRetryTimers.push(setTimeout(applyOnce, 240));
        detailBgTeaserUnmuteRetryTimers.push(setTimeout(applyOnce, 680));
      }

      function formatTrailerDockTimeClient(secInput) {
        const s = Math.max(0, Math.floor(Number(secInput) || 0));
        const mins = Math.floor(s / 60);
        const secs = s % 60;
        return mins + ":" + (secs < 10 ? "0" + secs : secs);
      }

      function setDetailTrailerLoadingBadgeClient(visible, text = "🎬 Trailer startet…") {
        const badge = document.getElementById("detailSeekRippleBadge");
        if (!badge) return;
        if (visible) {
          if (detailSeekRippleTimer) {
            clearTimeout(detailSeekRippleTimer);
            detailSeekRippleTimer = null;
          }
          badge.className = "detail-seek-ripple-badge is-center is-loading-pulse";
          badge.textContent = text;
        } else if (badge.classList.contains("is-loading-pulse")) {
          badge.classList.remove("is-loading-pulse", "is-visible");
        }
      }

      function extractCandidateKeysFromTrailersClient(trailersInput) {
        if (!trailersInput) return [];
        if (typeof trailersInput === "string") {
          const k = trailersInput.trim();
          return k && !clientBlockedYoutubeKeys.has(k) ? [k] : [];
        }
        if (typeof registerTrailerMetaMapClient === "function") {
          registerTrailerMetaMapClient(trailersInput);
        }
        const rawArr = Array.isArray(trailersInput.candidates) && trailersInput.candidates.length > 0
          ? trailersInput.candidates
          : (trailersInput.key ? [trailersInput.key] : []);
        const seen = new Set();
        const out = [];
        for (const item of rawArr) {
          const k = String(item || "").trim();
          if (!k || seen.has(k) || clientBlockedYoutubeKeys.has(k)) continue;
          seen.add(k);
          out.push(k);
        }
        if (out.length > 1) {
          const metaMap = trailersInput.meta && typeof trailersInput.meta === "object" ? trailersInput.meta : null;
          const langRank = (ytKey) => {
            const rawMetaObj = metaMap && metaMap[ytKey] ? metaMap[ytKey] : null;
            const fromMeta = rawMetaObj
              ? String(rawMetaObj.lang || rawMetaObj.iso_639_1 || rawMetaObj.language || "").trim().toLowerCase()
              : "";
            const cachedObj = (!fromMeta && typeof getTrailerCandidateMetaClient === "function")
              ? (getTrailerCandidateMetaClient(ytKey) || null)
              : null;
            const fromCache = cachedObj
              ? String(cachedObj.lang || cachedObj.iso_639_1 || cachedObj.language || "").trim().toLowerCase()
              : "";
            const lang = fromMeta || fromCache;
            if (lang === "de" || lang.startsWith("de-")) return 0;
            if (lang === "en" || lang.startsWith("en-")) return 1;
            return 2;
          };
          out.sort((a, b) => langRank(a) - langRank(b));
        }
        return out;
      }

      function clearDetailBgTeaserTimersClient() {
        if (detailBgTeaserTimer) {
          clearTimeout(detailBgTeaserTimer);
          detailBgTeaserTimer = null;
        }
        if (detailBgTeaserRevealTimer) {
          clearTimeout(detailBgTeaserRevealTimer);
          detailBgTeaserRevealTimer = null;
        }
        detailBgTeaserRevealTargetAt = 0;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        if (detailBgTeaserWatchdogTimer) {
          clearTimeout(detailBgTeaserWatchdogTimer);
          detailBgTeaserWatchdogTimer = null;
        }
        if (detailBgTeaserHandshakeTimer) {
          clearInterval(detailBgTeaserHandshakeTimer);
          detailBgTeaserHandshakeTimer = null;
        }
        stopDetailCinemaLiveClockClient();
        clearDetailUnmuteRetryTimersClient();
      }

      let detailBgTeaserPreloadedParked = false;
      let detailBgTeaserLastInfoAt = 0;
      let detailCinemaLiveClockTimer = null;
      let detailCinemaLiveClockLastTickAt = 0;
      let detailCinemaLiveClockPingCount = 0;
      let detailCinemaDockIdleTimer = null;
      let detailCinemaEndcardTimer = null;
      let detailCinemaEndcardSecondsLeft = 0;

      function stopDetailCinemaLiveClockClient() {
        if (detailCinemaLiveClockTimer) {
          clearInterval(detailCinemaLiveClockTimer);
          detailCinemaLiveClockTimer = null;
        }
        detailCinemaLiveClockLastTickAt = 0;
        detailCinemaLiveClockPingCount = 0;
      }

      function ensureDetailCinemaLiveClockClient() {
        if (detailCinemaLiveClockTimer) return;
        detailCinemaLiveClockLastTickAt = Date.now();
        detailCinemaLiveClockPingCount = 0;
        detailCinemaLiveClockTimer = setInterval(() => {
          const liveStage = document.getElementById("detailHeroStageEl");
          const isFgLive = Boolean(liveStage && liveStage.classList.contains("is-trailer-foreground-mode"));
          if (!isFgLive || !detailBgTeaserActiveKey || detailBgTeaserPaused || detailBgTeaserEnded) {
            stopDetailCinemaLiveClockClient();
            return;
          }
          if (typeof document !== "undefined" && document.hidden) {
            detailCinemaLiveClockLastTickAt = Date.now();
            return;
          }
          const now = Date.now();
          const dtSec = Math.max(0, Math.min(2.5, (now - (detailCinemaLiveClockLastTickAt || now)) / 1000));
          detailCinemaLiveClockLastTickAt = now;
          if (detailBgTeaserScrubbing) return;
          const infoStale = !detailBgTeaserLastInfoAt || (now - detailBgTeaserLastInfoAt) >= 1100;
          if (infoStale && (detailBgTeaserIsPlayingConfirmed || (detailBgTeaserStageOpenedAt && (now - detailBgTeaserStageOpenedAt) >= 1400))) {
            const spd = Number(detailBgTeaserSpeed || 1) > 0 ? Number(detailBgTeaserSpeed || 1) : 1;
            const nextSec = (Number(detailBgTeaserCurTime) || 0) + (dtSec * spd);
            detailBgTeaserCurTime = detailBgTeaserDuration > 0 ? Math.min(detailBgTeaserDuration, nextSec) : nextSec;
            detailBgTeaserIsPlayingConfirmed = true;
            syncDetailCinemaDockUiClient();
          }
          detailCinemaLiveClockPingCount += 1;
          if ((detailBgTeaserDuration <= 0 || infoStale) && (detailCinemaLiveClockPingCount % 4 === 1)) {
            const frame = document.getElementById("detailBgVideoIframe");
            if (frame && frame.contentWindow) {
              try {
                const ytOrigin = typeof getYoutubeEmbedTargetOriginClient === "function" ? getYoutubeEmbedTargetOriginClient(frame) : "https://www.youtube-nocookie.com";
                frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 2, channel: "widget" }), ytOrigin);
              } catch (_dpe) {}
            }
          }
        }, 500);
      }

      function renderDetailCinemaEndcardCloseBtnLabelClient(secondsLeft) {
        const closeBtn = document.getElementById("detailCinemaEndCloseBtn");
        if (!closeBtn) return;
        const lbl = closeBtn.querySelector("span");
        if (!lbl) return;
        if (secondsLeft > 0) {
          tpMountSafeTemplateClient(lbl, 'Schließen <span class="cinema-end-countdown-num">(' + secondsLeft + 's)</span>');
        } else {
          lbl.textContent = "Schließen";
        }
      }

      function cancelDetailCinemaEndcardCountdownClient(resetLabel = true) {
        if (detailCinemaEndcardTimer) {
          clearInterval(detailCinemaEndcardTimer);
          detailCinemaEndcardTimer = null;
        }
        detailCinemaEndcardSecondsLeft = 0;
        if (resetLabel) {
          renderDetailCinemaEndcardCloseBtnLabelClient(0);
        }
      }

      function startDetailCinemaEndcardCountdownClient() {
        cancelDetailCinemaEndcardCountdownClient(false);
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl || !stageEl.classList.contains("is-trailer-foreground-mode") || !detailBgTeaserEnded) return;
        detailCinemaEndcardSecondsLeft = 20;
        renderDetailCinemaEndcardCloseBtnLabelClient(detailCinemaEndcardSecondsLeft);
        detailCinemaEndcardTimer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          const liveStage = document.getElementById("detailHeroStageEl");
          if (!liveStage || !liveStage.classList.contains("is-trailer-foreground-mode") || !detailBgTeaserEnded) {
            cancelDetailCinemaEndcardCountdownClient(true);
            return;
          }
          detailCinemaEndcardSecondsLeft -= 1;
          if (detailCinemaEndcardSecondsLeft <= 0) {
            cancelDetailCinemaEndcardCountdownClient(true);
            exitDetailForegroundTrailerModeClient();
            return;
          }
          renderDetailCinemaEndcardCloseBtnLabelClient(detailCinemaEndcardSecondsLeft);
        }, 1000);
      }

      function wakeDetailCinemaDockClient() {
        const dock = document.getElementById("detailCinemaPlayerDock");
        const topHud = document.getElementById("detailCinemaTopHud");
        const catcher = document.getElementById("detailForegroundStageCatcher");
        const stageEl = document.getElementById("detailHeroStageEl");
        if (dock) dock.classList.remove("is-idle-hidden");
        if (topHud) topHud.classList.remove("is-idle-hidden");
        if (catcher) catcher.classList.remove("is-cursor-idle");
        if (stageEl) stageEl.classList.remove("is-cinema-controls-idle");
        if (detailCinemaDockIdleTimer) {
          clearTimeout(detailCinemaDockIdleTimer);
          detailCinemaDockIdleTimer = null;
        }
        const isForeground = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        if (!isForeground || detailBgTeaserPaused || detailBgTeaserEnded || detailBgTeaserScrubbing) {
          return;
        }
        const isKbMode = Boolean(document.body && document.body.classList.contains("kb-nav-active"));
        const idleDelayMs = isKbMode ? 3600 : 2800;
        detailCinemaDockIdleTimer = setTimeout(() => {
          detailCinemaDockIdleTimer = null;
          const liveDock = document.getElementById("detailCinemaPlayerDock");
          const liveTopHud = document.getElementById("detailCinemaTopHud");
          const liveStage = document.getElementById("detailHeroStageEl");
          const liveCatcher = document.getElementById("detailForegroundStageCatcher");
          if (!liveDock || !liveStage || !liveStage.classList.contains("is-trailer-foreground-mode")) return;
          if (detailBgTeaserPaused || detailBgTeaserEnded || detailBgTeaserScrubbing) return;
          if (typeof isCinemaDockPointerInteractingClient === "function" && isCinemaDockPointerInteractingClient("detail")) {
            wakeDetailCinemaDockClient();
            return;
          }
          if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
            syncCinemaVolPopoverFocusStateClient(null);
          }
          liveDock.classList.add("is-idle-hidden");
          if (liveTopHud) liveTopHud.classList.add("is-idle-hidden");
          if (liveCatcher) liveCatcher.classList.add("is-cursor-idle");
          liveStage.classList.add("is-cinema-controls-idle");
        }, idleDelayMs);
      }

      // Blendet das Video erst ein, nachdem YouTubes eigene Start-/Seek-/Resume-Leisten vollständig ausgeblendet sind
      // UND der Nutzer den Trailer per Tipp/Button in den Vordergrund-Modus geholt hat.
      // WICHTIG: Überschreibt niemals einen bereits laufenden früheren Reveal-Timer nach hinten (kein Timer-Reset bei Mehrfach-Tipp!).
      function scheduleDetailRevealAfterYoutubeChromeHidesClient(holdMs = 1550, forceReset = false) {
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        const safeHoldMs = Math.max(350, Number(holdMs) || 1550);
        const now = Date.now();
        const proposedTargetAt = now + safeHoldMs;
        const stageEl = document.getElementById("detailHeroStageEl");
        const isFgNow = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));

        if (detailBgTeaserRevealTimer && !forceReset && detailBgTeaserRevealTargetAt > now) {
          if (proposedTargetAt >= detailBgTeaserRevealTargetAt - 80) {
            if (isFgNow && stageEl) {
              stageEl.classList.add("is-cinema-starting");
            }
            return;
          }
          clearTimeout(detailBgTeaserRevealTimer);
          detailBgTeaserRevealTimer = null;
        } else if (detailBgTeaserRevealTimer) {
          clearTimeout(detailBgTeaserRevealTimer);
          detailBgTeaserRevealTimer = null;
        }

        detailBgTeaserChromeShieldRequired = true;
        detailBgTeaserRevealTargetAt = proposedTargetAt;
        const layer = document.getElementById("detailBgVideoLayer");
        if (isFgNow) {
          // Kein Vollbild-Backcover im Vordergrund: Video sofort zeigen, nur gezielte Start-Ersatzoverlays über YouTube-Center/Leisten!
          if (layer) {
            layer.classList.remove("is-concealing");
            layer.classList.add("is-playing");
          }
          if (stageEl) stageEl.classList.add("is-cinema-starting");
          setDetailTrailerLoadingBadgeClient(false);
        } else if (layer) {
          layer.classList.remove("is-playing");
        }

        detailBgTeaserRevealTimer = setTimeout(() => {
          detailBgTeaserRevealTimer = null;
          detailBgTeaserRevealTargetAt = 0;
          const liveLayer = document.getElementById("detailBgVideoLayer");
          const liveStage = document.getElementById("detailHeroStageEl");
          const isFg = Boolean(liveStage && liveStage.classList.contains("is-trailer-foreground-mode"));
          if (
            liveLayer &&
            !detailBgTeaserPaused &&
            !detailBgTeaserEnded &&
            !detailBgTeaserStoppedByUser &&
            !detailBgTeaserPausedByScroll
          ) {
            const elapsedSinceMount = Date.now() - (detailBgTeaserStageOpenedAt || Date.now());
            if (detailBgTeaserIsPlayingConfirmed || (isFg && elapsedSinceMount >= 1500)) {
              detailBgTeaserIsPlayingConfirmed = true;
              if (!isFg) {
                detailBgTeaserPreloadedParked = true;
                detailBgTeaserPaused = true;
                detailBgTeaserChromeShieldRequired = true;
                liveLayer.classList.remove("is-playing", "is-concealing");
                if (liveStage) liveStage.classList.remove("is-cinema-starting");
                setDetailTrailerLoadingBadgeClient(false);
                sendYoutubeBgTeaserCommandClient("pauseVideo");
                syncDetailCinemaDockUiClient();
                return;
              }
              detailBgTeaserPreloadedParked = false;
              detailBgTeaserChromeShieldRequired = false;
              liveLayer.classList.remove("is-concealing");
              liveLayer.classList.add("is-playing");
              if (liveStage) liveStage.classList.remove("is-cinema-starting");
              setDetailTrailerLoadingBadgeClient(false);
              if (detailBgTeaserPendingUnmute || !detailBgTeaserMuted) {
                detailBgTeaserPendingUnmute = false;
                detailBgTeaserMuted = false;
                sendYoutubeBgTeaserCommandClient("unMute");
                sendYoutubeBgTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
              }
              applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
              if (detailBgTeaserSpeed !== 1) {
                sendYoutubeBgTeaserCommandClient("setPlaybackRate", [detailBgTeaserSpeed]);
              }
              ensureDetailCinemaLiveClockClient();
              wakeDetailCinemaDockClient();
            } else {
              sendYoutubeBgTeaserCommandClient("playVideo");
              scheduleDetailRevealAfterYoutubeChromeHidesClient(750, true);
              return;
            }
          } else {
            if (liveStage) liveStage.classList.remove("is-cinema-starting");
            setDetailTrailerLoadingBadgeClient(false);
          }
          syncDetailCinemaDockUiClient();
        }, safeHoldMs);
      }

      // Cover-First, Pause-Second: Blendet zuerst das Szenenbild über das noch laufende Video und pausiert YouTube erst im verdeckten Zustand
      function concealAndPauseDetailTrailerClient(opts = {}) {
        if (detailBgTeaserRevealTimer) {
          clearTimeout(detailBgTeaserRevealTimer);
          detailBgTeaserRevealTimer = null;
        }
        detailBgTeaserRevealTargetAt = 0;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        stopDetailCinemaLiveClockClient();
        setDetailTrailerLoadingBadgeClient(false);
        detailBgTeaserPaused = true;
        detailBgTeaserChromeShieldRequired = true;
        if (typeof opts.stoppedByUser === "boolean") {
          detailBgTeaserStoppedByUser = opts.stoppedByUser;
        }
        if (typeof opts.pausedByScroll === "boolean") {
          detailBgTeaserPausedByScroll = opts.pausedByScroll;
        }
        if (typeof opts.ended === "boolean") {
          detailBgTeaserEnded = opts.ended;
        }
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl) {
          stageEl.classList.remove("is-cinema-starting");
          if (opts.exitForeground) {
            stageEl.classList.remove("is-trailer-foreground-mode");
          }
        }
        const layer = document.getElementById("detailBgVideoLayer");
        if (layer) {
          layer.classList.add("is-concealing");
          layer.classList.remove("is-playing");
        }
        syncDetailCinemaDockUiClient();
        const pauseDelayMs = typeof opts.pauseDelayMs === "number" ? opts.pauseDelayMs : 220;
        detailBgTeaserDelayedPauseTimer = setTimeout(() => {
          detailBgTeaserDelayedPauseTimer = null;
          const liveLayer = document.getElementById("detailBgVideoLayer");
          if (liveLayer) {
            liveLayer.classList.remove("is-concealing");
          }
          if (detailBgTeaserPaused || detailBgTeaserEnded) {
            sendYoutubeBgTeaserCommandClient("pauseVideo");
          }
        }, pauseDelayMs);
      }

      function resumeDetailTrailerWithBackdropShieldClient(opts = {}) {
        const wasPendingPauseOnly = Boolean(detailBgTeaserDelayedPauseTimer && !detailBgTeaserEnded);
        const wasPreloadedParked = detailBgTeaserPreloadedParked;
        detailBgTeaserPreloadedParked = false;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        detailBgTeaserPaused = false;
        detailBgTeaserPausedByScroll = false;
        detailBgTeaserStoppedByUser = false;
        const stageElForResume = document.getElementById("detailHeroStageEl");
        const layer = document.getElementById("detailBgVideoLayer");
        if (layer) {
          layer.classList.remove("is-concealing");
        }
        if (detailBgTeaserEnded && opts.restartIfEnded !== false) {
          detailBgTeaserEnded = false;
          detailBgTeaserCurTime = 0;
          detailBgTeaserChromeShieldRequired = false;
          if (stageElForResume) stageElForResume.classList.remove("is-cinema-starting");
          setDetailTrailerLoadingBadgeClient(false);
          if (layer) layer.classList.add("is-playing");
          sendYoutubeBgTeaserCommandClient("seekTo", [0, true]);
          sendYoutubeBgTeaserCommandClient("playVideo");
          if (detailBgTeaserPendingUnmute || !detailBgTeaserMuted) {
            const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
            sendYoutubeBgTeaserCommandClient("unMute");
            sendYoutubeBgTeaserCommandClient("setVolume", [targetVol]);
          }
          applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
          ensureDetailCinemaLiveClockClient();
          wakeDetailCinemaDockClient();
          syncDetailCinemaDockUiClient();
          return;
        }
        if ((wasPendingPauseOnly || (layer && layer.classList.contains("is-playing"))) && detailBgTeaserIsPlayingConfirmed && !wasPreloadedParked) {
          detailBgTeaserChromeShieldRequired = false;
          if (stageElForResume) stageElForResume.classList.remove("is-cinema-starting");
          setDetailTrailerLoadingBadgeClient(false);
          if (layer) layer.classList.add("is-playing");
          sendYoutubeBgTeaserCommandClient("playVideo");
          if (detailBgTeaserPendingUnmute || !detailBgTeaserMuted) {
            const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
            sendYoutubeBgTeaserCommandClient("unMute");
            sendYoutubeBgTeaserCommandClient("setVolume", [targetVol]);
          }
          applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
          ensureDetailCinemaLiveClockClient();
          wakeDetailCinemaDockClient();
          syncDetailCinemaDockUiClient();
          return;
        }
        detailBgTeaserChromeShieldRequired = true;
        const isFgResume = Boolean(stageElForResume && stageElForResume.classList.contains("is-trailer-foreground-mode"));
        if (layer) {
          if (isFgResume) layer.classList.add("is-playing");
          else layer.classList.remove("is-playing");
        }
        if (wasPreloadedParked && detailBgTeaserCurTime <= 6) {
          detailBgTeaserCurTime = 0;
          sendYoutubeBgTeaserCommandClient("seekTo", [0, true]);
        }
        sendYoutubeBgTeaserCommandClient("playVideo");
        if (detailBgTeaserPendingUnmute || !detailBgTeaserMuted) {
          const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
          sendYoutubeBgTeaserCommandClient("unMute");
          sendYoutubeBgTeaserCommandClient("setVolume", [targetVol]);
        }
        applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
        scheduleDetailRevealAfterYoutubeChromeHidesClient(wasPreloadedParked ? 1850 : 1250, true);
        if (isFgResume) ensureDetailCinemaLiveClockClient();
        syncDetailCinemaDockUiClient();
      }

      function syncDetailTrailerAvailabilityUiClient(hasTrailer, isSeedOnly = false, count = 0) {
        const trBtn = document.getElementById("detailTrailerBtn");
        const primaryBtn = document.getElementById("detailPrimaryPlayBtn");
        const stickyPrimaryBtn = document.getElementById("detailStickyPrimaryPlayBtn");
        const isPrimaryTrailerBtn = Boolean(primaryBtn && String(primaryBtn.getAttribute("onclick") || "").includes("enterDetailForegroundTrailerModeClient"));
        const filmIco = '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>';
        const playIco = '<svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg>';
        const setBtnVisibility = (btn, visible) => {
          if (!btn) return;
          const prevHidden = Boolean(btn.hidden);
          btn.hidden = !visible;
          btn.style.display = visible ? "" : "none";
          if (visible) btn.removeAttribute("aria-hidden");
          else btn.setAttribute("aria-hidden", "true");
          if (prevHidden !== !visible && typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (!visible && typeof currentSpatialEl !== "undefined" && currentSpatialEl === btn) {
            const fallbackBtn = document.getElementById("detailPrimaryPlayBtn") !== btn && document.getElementById("detailPrimaryPlayBtn") && !document.getElementById("detailPrimaryPlayBtn").hidden
              ? document.getElementById("detailPrimaryPlayBtn")
              : (document.getElementById("modalWishlistBtn") || document.getElementById("modalMoreActionsBtn"));
            if (fallbackBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(fallbackBtn, false);
          }
        };
        if (isSeedOnly) {
          if (trBtn) {
            trBtn.classList.remove("is-trailer-unavailable");
            setBtnVisibility(trBtn, true);
            tpMountSafeTemplateClient(trBtn, filmIco + '<span class="act-btn-label">Trailer</span>');
          }
          if (isPrimaryTrailerBtn && primaryBtn) {
            primaryBtn.classList.remove("is-trailer-unavailable");
            setBtnVisibility(primaryBtn, true);
            tpMountSafeTemplateClient(primaryBtn, playIco + '<span class="act-btn-label">Trailer</span>');
          }
          if (isPrimaryTrailerBtn && stickyPrimaryBtn) {
            stickyPrimaryBtn.classList.remove("is-trailer-unavailable");
            setBtnVisibility(stickyPrimaryBtn, true);
            tpMountSafeTemplateClient(stickyPrimaryBtn, playIco + '<span class="act-btn-label">Trailer</span>');
          }
          if (typeof window.scheduleSmartActionBarSyncClient === "function") {
            window.scheduleSmartActionBarSyncClient(document.getElementById("detailActionPrimaryGroupEl"));
          }
          return;
        }
        if (trBtn) {
          trBtn.classList.toggle("is-trailer-unavailable", !hasTrailer);
          setBtnVisibility(trBtn, Boolean(hasTrailer));
          if (hasTrailer) {
            tpMountSafeTemplateClient(trBtn, filmIco + '<span class="act-btn-label">Trailer</span>');
            trBtn.setAttribute(
              "title",
              count > 1 ? ("Trailer im Vordergrund abspielen (" + count + " Clips verfügbar)") : "Alle Elemente ausblenden & Trailer im Vordergrund abspielen"
            );
          }
        }
        if (isPrimaryTrailerBtn && primaryBtn) {
          primaryBtn.classList.toggle("is-trailer-unavailable", !hasTrailer);
          setBtnVisibility(primaryBtn, Boolean(hasTrailer));
          if (hasTrailer) {
            tpMountSafeTemplateClient(primaryBtn, playIco + '<span class="act-btn-label">Trailer</span>');
            primaryBtn.setAttribute("title", "Trailer direkt im Vordergrund abspielen");
          }
        }
        if (isPrimaryTrailerBtn && stickyPrimaryBtn) {
          stickyPrimaryBtn.classList.toggle("is-trailer-unavailable", !hasTrailer);
          setBtnVisibility(stickyPrimaryBtn, Boolean(hasTrailer));
          if (hasTrailer) {
            tpMountSafeTemplateClient(stickyPrimaryBtn, playIco + '<span class="act-btn-label">Trailer</span>');
            stickyPrimaryBtn.setAttribute("title", "Trailer direkt im Vordergrund abspielen");
          }
        }
        if (typeof window.scheduleSmartActionBarSyncClient === "function") {
          window.scheduleSmartActionBarSyncClient(document.getElementById("detailActionPrimaryGroupEl"));
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function activateDetailKenBurnsFallbackClient() {
        clearDetailBgTeaserTimersClient();
        cancelDetailCinemaEndcardCountdownClient(true);
        if (detailCinemaDockIdleTimer) {
          clearTimeout(detailCinemaDockIdleTimer);
          detailCinemaDockIdleTimer = null;
        }
        if (detailSeekRippleTimer) {
          clearTimeout(detailSeekRippleTimer);
          detailSeekRippleTimer = null;
        }
        setDetailTrailerLoadingBadgeClient(false);
        detailBgTeaserActiveKey = "";
        detailBgTeaserIsPlayingConfirmed = false;
        detailBgTeaserEnded = false;
        if (state.activeDetails) {
          state.activeDetails.hasTrailer = false;
        }
        syncDetailTrailerAvailabilityUiClient(false, false, 0);
        const stageEl = document.getElementById("detailHeroStageEl");
        const wasForeground = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        const focusWasInStage = Boolean(stageEl && typeof currentSpatialEl !== "undefined" && currentSpatialEl && stageEl.contains(currentSpatialEl));
        if (stageEl) {
          stageEl.classList.remove("is-trailer-foreground-mode", "is-cinema-starting", "is-cinema-paused", "is-cinema-ended", "is-cc-safe-framing", "is-cinema-controls-idle");
          const backdropLayer = stageEl.querySelector(".detail-backdrop-layer");
          if (backdropLayer) backdropLayer.classList.add("is-ken-burns-active");
        }
        const layer = document.getElementById("detailBgVideoLayer");
        if (layer) {
          layer.classList.remove("is-playing", "is-concealing");
          tpClearElClient(layer);
        }
        const dock = document.getElementById("detailCinemaPlayerDock");
        if (dock) {
          dock.classList.remove("is-ready", "is-idle-hidden");
        }
        if (wasForeground) {
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof syncTelegramBackButtonClient === "function") {
            syncTelegramBackButtonClient();
          }
          const allowFallbackFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (allowFallbackFocus && typeof jumpSpatialFocus === "function") {
            const fallbackBtn = document.getElementById("detailPrimaryPlayBtn") || document.getElementById("detailTrailerBtn") || document.getElementById("modalWishlistBtn");
            if (fallbackBtn) jumpSpatialFocus(fallbackBtn, false);
          } else if (focusWasInStage && typeof currentSpatialEl !== "undefined" && currentSpatialEl && (typeof isSpatialElTrulyVisibleClient !== "function" || !isSpatialElTrulyVisibleClient(currentSpatialEl))) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
      }

      let detailFgTapTimer = null;
      let detailFgLastTapAt = 0;
      let detailSeekRippleTimer = null;

      function showDetailSeekRippleBadgeClient(text, zone = "center", opts = null) {
        const badge = document.getElementById("detailSeekRippleBadge");
        if (!badge) return;
        if (detailSeekRippleTimer) {
          clearTimeout(detailSeekRippleTimer);
          detailSeekRippleTimer = null;
        }
        const isHtmlIcon = Boolean(opts && opts.isHtmlIcon);
        const holdMs = Math.max(260, Number(opts && opts.durationMs) || 680);
        badge.className = "detail-seek-ripple-badge is-" + (zone === "left" || zone === "right" ? zone : "center") + (isHtmlIcon ? " is-icon-circle" : "");
        if (isHtmlIcon) {
          tpMountSafeTemplateClient(badge, text);
        } else {
          badge.textContent = text;
        }
        requestAnimationFrame(() => {
          badge.classList.add("is-visible");
        });
        detailSeekRippleTimer = setTimeout(() => {
          badge.classList.remove("is-visible");
          detailSeekRippleTimer = null;
        }, holdMs);
      }

      function seekDetailCinemaRelativeClient(deltaSec, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const frame = document.getElementById("detailBgVideoIframe");
        if (!frame || !detailBgTeaserActiveKey) return;
        const maxDur = detailBgTeaserDuration > 3.5 ? Math.max(1, detailBgTeaserDuration - 3.3) : 9999;
        const nextSec = Math.max(0, Math.min(maxDur, (detailBgTeaserCurTime || 0) + Number(deltaSec || 0)));
        detailBgTeaserCurTime = nextSec;
        detailBgTeaserEnded = false;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeBgTeaserCommandClient("seekTo", [nextSec, true]);
        if (detailBgTeaserPaused) {
          detailBgTeaserPaused = false;
          detailBgTeaserPausedByScroll = false;
          detailBgTeaserStoppedByUser = false;
          sendYoutubeBgTeaserCommandClient("playVideo");
        }
        scheduleDetailRevealAfterYoutubeChromeHidesClient(1150, true);
        syncDetailCinemaDockUiClient();
        showDetailSeekRippleBadgeClient(
          deltaSec < 0 ? ("⏪ " + deltaSec + "s") : ("⏩ +" + deltaSec + "s"),
          deltaSec < 0 ? "left" : "right"
        );
      }

      function restartDetailCinemaTrailerClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const frame = document.getElementById("detailBgVideoIframe");
        if (!frame || !detailBgTeaserActiveKey) return;
        detailBgTeaserCurTime = 0;
        detailBgTeaserEnded = false;
        detailBgTeaserPaused = false;
        detailBgTeaserPausedByScroll = false;
        detailBgTeaserStoppedByUser = false;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeBgTeaserCommandClient("seekTo", [0, true]);
        sendYoutubeBgTeaserCommandClient("playVideo");
        applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
        scheduleDetailRevealAfterYoutubeChromeHidesClient(1150, true);
        syncDetailCinemaDockUiClient();
        showDetailSeekRippleBadgeClient("⏮ 0:00 Neustart", "center");
      }

      function switchNextDetailTrailerCandidateManualClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        if (!Array.isArray(detailBgTeaserCandidates) || detailBgTeaserCandidates.length <= 1) return;
        const nextIdx = (detailBgTeaserCandidateIdx + 1) % detailBgTeaserCandidates.length;
        const keepUnmuted = !detailBgTeaserMuted || Boolean(document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode"));
        detailBgTeaserStoppedByUser = false;
        mountDetailTrailerCandidateAtIndexClient(nextIdx, keepUnmuted, 0);
        syncDetailCinemaDockUiClient();
        const nextMeta = getTrailerCandidateMetaClient(detailBgTeaserCandidates[nextIdx]);
        const langSuffix = nextMeta.lang ? (" · " + nextMeta.lang.toUpperCase()) : "";
        const subSuffix = detailBgTeaserCcMode === "en" ? " · UT EN" : (detailBgTeaserCcMode === "de" ? " · UT DE" : "");
        showDetailSeekRippleBadgeClient("⏭ Clip " + (nextIdx + 1) + "/" + detailBgTeaserCandidates.length + langSuffix + subSuffix, "center");
      }

      function onForegroundStageCatcherTapClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl) return;
        const dock = document.getElementById("detailCinemaPlayerDock");
        const wasDockIdleHidden = Boolean(dock && dock.classList.contains("is-idle-hidden"));
        wakeDetailCinemaDockClient();
        const now = Date.now();
        let clientX = 0;
        if (ev && typeof ev.clientX === "number" && ev.clientX > 0) {
          clientX = ev.clientX;
        } else if (ev && ev.changedTouches && ev.changedTouches[0]) {
          clientX = ev.changedTouches[0].clientX;
        }
        const rect = stageEl.getBoundingClientRect();
        const relX = rect.width > 0 ? ((clientX - rect.left) / rect.width) : 0.5;

        if (now - detailFgLastTapAt < 270) {
          // Doppel-Tipp erkannt! Links = -10s, Rechts = +10s, Mitte = Play/Pause
          detailFgLastTapAt = 0;
          if (detailFgTapTimer) {
            clearTimeout(detailFgTapTimer);
            detailFgTapTimer = null;
          }
          if (relX < 0.38 && detailBgTeaserActiveKey) {
            seekDetailCinemaRelativeClient(-10, ev);
          } else if (relX > 0.62 && detailBgTeaserActiveKey) {
            seekDetailCinemaRelativeClient(10, ev);
          } else if (detailBgTeaserActiveKey) {
            toggleDetailCinemaPlayPauseClient(ev);
          }
          return;
        }

        // Wenn der Trailer im Vordergrund-Modus gerade noch im kurzen Vorlauf steckt, bricht ein Tipp den Modus NICHT ab!
        const layer = document.getElementById("detailBgVideoLayer");
        if ((stageEl.classList.contains("is-cinema-starting") || (layer && !layer.classList.contains("is-playing"))) && detailBgTeaserActiveKey && !detailBgTeaserPaused && !detailBgTeaserEnded) {
          sendYoutubeBgTeaserCommandClient("playVideo");
          sendYoutubeBgTeaserCommandClient("unMute");
          sendYoutubeBgTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
          applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
          return;
        }

        detailFgLastTapAt = now;
        if (detailFgTapTimer) {
          clearTimeout(detailFgTapTimer);
        }
        detailFgTapTimer = setTimeout(() => {
          detailFgTapTimer = null;
          detailFgLastTapAt = 0;
          if (!detailBgTeaserActiveKey) {
            exitDetailForegroundTrailerModeClient(ev);
            return;
          }
          if (detailBgTeaserPaused && !detailBgTeaserEnded) {
            toggleDetailCinemaPlayPauseClient(ev);
            return;
          }
          if (wasDockIdleHidden && !detailBgTeaserPaused && !detailBgTeaserEnded) {
            wakeDetailCinemaDockClient();
            return;
          }
          toggleDetailCinemaPlayPauseClient(ev);
        }, 255);
      }

      function finishDetailTrailerToArtworkClient() {
        concealAndPauseDetailTrailerClient({
          ended: true,
          pausedByScroll: false,
          exitForeground: true,
          pauseDelayMs: 430
        });
      }

      function syncDetailCinemaDockUiClient() {
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        const dock = document.getElementById("detailCinemaPlayerDock");
        if (!dock) return;
        const topHud = document.getElementById("detailCinemaTopHud");
        const stageEl = document.getElementById("detailHeroStageEl");
        const isForeground = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        const hasVideoControls = Boolean(detailBgTeaserActiveKey || detailBgTeaserIsPlayingConfirmed);
        const ccActive = detailBgTeaserCcMode === "de" || detailBgTeaserCcMode === "en";
        if (stageEl) {
          stageEl.classList.toggle("is-cc-safe-framing", ccActive);
          stageEl.classList.toggle("is-cinema-paused", Boolean(isForeground && detailBgTeaserPaused && !detailBgTeaserEnded && hasVideoControls));
          stageEl.classList.toggle("is-cinema-ended", Boolean(isForeground && detailBgTeaserEnded && hasVideoControls));
          if (!isForeground || detailBgTeaserPaused || detailBgTeaserEnded || (detailBgTeaserIsPlayingConfirmed && !detailBgTeaserChromeShieldRequired && !detailBgTeaserRevealTimer && !detailBgTeaserScrubbing)) {
            stageEl.classList.remove("is-cinema-starting");
          }
          if (!isForeground || !detailBgTeaserEnded) {
            cancelDetailCinemaEndcardCountdownClient(true);
          }
        }
        dock.classList.toggle("is-ready", Boolean(isForeground));
        if (!isForeground || detailBgTeaserPaused || detailBgTeaserEnded) {
          dock.classList.remove("is-idle-hidden");
          if (topHud) topHud.classList.remove("is-idle-hidden");
          if (stageEl) stageEl.classList.remove("is-cinema-controls-idle");
          const catcher = document.getElementById("detailForegroundStageCatcher");
          if (catcher) catcher.classList.remove("is-cursor-idle");
        }
        if (typeof window.syncNativeKeepScreenOnClient === "function") {
          window.syncNativeKeepScreenOnClient();
        }

        const activeD = (typeof state !== "undefined" && state.activeDetails) ? state.activeDetails : null;
        const dTitle = activeD ? String(activeD.title || "").trim() : "";
        const dYear = activeD ? String(activeD.year || "").trim() : "";
        const topTitleEl = document.getElementById("detailCinemaTopTitle");
        if (topTitleEl && dTitle) topTitleEl.textContent = dTitle;
        const topMetaEl = document.getElementById("detailCinemaTopMeta");
        if (topMetaEl) {
          topMetaEl.textContent = buildCinemaTopHudMetaTextClient(dYear, detailBgTeaserActiveKey, detailBgTeaserCcMode);
        }
        const endTitleEl = document.getElementById("detailCinemaEndTitle");
        if (endTitleEl && dTitle) endTitleEl.textContent = dTitle;

        const playBtn = document.getElementById("detailCinemaPlayBtn");
        if (playBtn) {
          playBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const nextPlayKey = detailBgTeaserEnded ? "replay" : (detailBgTeaserPaused ? "play" : "pause");
          if (playBtn.getAttribute("data-icon-state") !== nextPlayKey) {
            playBtn.setAttribute("data-icon-state", nextPlayKey);
            tpMountSafeTemplateClient(playBtn, CINEMA_ICONS_CLIENT[nextPlayKey]);
          }
          if (detailBgTeaserEnded) {
            playBtn.title = "Trailer erneut abspielen";
          } else {
            playBtn.title = detailBgTeaserPaused ? "Trailer fortsetzen (Leertaste)" : "Trailer pausieren (Leertaste)";
          }
        }
        const restartBtn = document.getElementById("detailCinemaRestartBtn");
        if (restartBtn) {
          restartBtn.style.display = hasVideoControls ? "inline-flex" : "none";
        }
        const muteBtn = document.getElementById("detailCinemaMuteBtn");
        const curVol = getSavedTrailerVolumeClient();
        if (muteBtn) {
          muteBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const nextVolKey = (detailBgTeaserMuted || curVol <= 0) ? "volMute" : (curVol < 45 ? "volLow" : "volHigh");
          const miniPctVal = (detailBgTeaserMuted || curVol <= 0) ? "Aus" : (curVol + "%");
          if (muteBtn.getAttribute("data-icon-state") !== nextVolKey) {
            muteBtn.setAttribute("data-icon-state", nextVolKey);
            tpMountSafeTemplateClient(muteBtn, CINEMA_ICONS_CLIENT[nextVolKey] + '<span id="detailCinemaVolMiniPct" class="cinema-vol-mini-pct">' + miniPctVal + '</span>');
          }
          muteBtn.title = (detailBgTeaserMuted ? "Ton einschalten (Enter / M)" : "Ton stummschalten (Enter / M)") + " · Lautstärke: ↑ / ↓";
        }
        const volGroup = document.getElementById("detailCinemaVolGroup");
        if (volGroup) {
          volGroup.style.display = hasVideoControls ? "inline-flex" : "none";
        }
        if (typeof syncCinemaVolPopoverUiClient === "function") {
          syncCinemaVolPopoverUiClient("detail", curVol, detailBgTeaserMuted);
        }
        const timelineWrap = document.getElementById("detailCinemaTimelineWrap");
        if (timelineWrap) {
          timelineWrap.style.display = hasVideoControls ? "flex" : "none";
        }
        const ccBtn = document.getElementById("detailCinemaCcBtn");
        if (ccBtn) {
          ccBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const ccMeta = formatTrailerCcButtonMetaClient(detailBgTeaserCcMode);
          ccBtn.textContent = ccMeta.label;
          ccBtn.classList.toggle("is-cc-active", ccMeta.active);
          ccBtn.title = ccMeta.title;
        }
        const speedBtn = document.getElementById("detailCinemaSpeedBtn");
        if (speedBtn) {
          speedBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const spd = Number(detailBgTeaserSpeed || 1);
          speedBtn.textContent = spd + "×";
          speedBtn.classList.toggle("is-speed-active", Math.abs(spd - 1) > 0.05);
          speedBtn.title = "Wiedergabegeschwindigkeit (" + spd + "×) ändern (Taste S)";
        }
        const totalClips = Array.isArray(detailBgTeaserCandidates) ? detailBgTeaserCandidates.length : 0;
        const nextClipBtn = document.getElementById("detailCinemaNextClipBtn");
        if (nextClipBtn) {
          if (totalClips > 1 && hasVideoControls) {
            nextClipBtn.style.display = "inline-flex";
            const clipLabel = ((detailBgTeaserCandidateIdx % totalClips) + 1) + "/" + totalClips;
            if (nextClipBtn.getAttribute("data-clip-label") !== clipLabel) {
              nextClipBtn.setAttribute("data-clip-label", clipLabel);
              tpMountSafeTemplateClient(nextClipBtn, CINEMA_ICONS_CLIENT.nextClip + "<span>" + clipLabel + "</span>");
            }
            const curMeta = getTrailerCandidateMetaClient(detailBgTeaserActiveKey);
            const metaNote = (curMeta.lang ? curMeta.lang.toUpperCase() : "") + (curMeta.name ? (" · " + curMeta.name) : "");
            nextClipBtn.title = "Nächsten Trailer / Clip abspielen (Taste N)" + (metaNote ? (" – Aktuell: " + metaNote) : "");
          } else {
            nextClipBtn.style.display = "none";
          }
        }
        const pauseNextBtn = document.getElementById("detailCinemaPauseNextBtn");
        if (pauseNextBtn) pauseNextBtn.style.display = (totalClips > 1 && hasVideoControls) ? "inline-flex" : "none";
        const endNextBtn = document.getElementById("detailCinemaEndNextBtn");
        if (endNextBtn) endNextBtn.style.display = (totalClips > 1 && hasVideoControls) ? "inline-flex" : "none";
        const modeBtn = document.getElementById("detailCinemaModeBtn");
        if (modeBtn) {
          modeBtn.classList.toggle("is-active-mode", isForeground);
          const nextModeKey = isForeground ? "close" : "open";
          if (modeBtn.getAttribute("data-mode-state") !== nextModeKey) {
            modeBtn.setAttribute("data-mode-state", nextModeKey);
            tpMountSafeTemplateClient(modeBtn, isForeground ? (CINEMA_ICONS_CLIENT.close + "<span>Schließen</span>") : "<span>⛶ Kino</span>");
          }
          modeBtn.title = isForeground ? "Trailer beenden & Filminfos wieder einblenden (Esc)" : "Alle Elemente ausblenden & Trailer in den Vordergrund holen";
        }
        const timeLbl = document.getElementById("detailCinemaTimeLbl");
        if (timeLbl) {
          if (detailBgTeaserDuration > 0) {
            timeLbl.textContent = formatTrailerDockTimeClient(detailBgTeaserCurTime) + " / " + formatTrailerDockTimeClient(detailBgTeaserDuration);
          } else {
            const safeCur = detailBgTeaserIsPlayingConfirmed ? detailBgTeaserCurTime : 0;
            timeLbl.textContent = formatTrailerDockTimeClient(safeCur);
          }
        }
        const scrubber = document.getElementById("detailCinemaScrubber");
        if (scrubber) {
          const maxDur = detailBgTeaserDuration > 0 ? Math.floor(detailBgTeaserDuration) : 120;
          if (!detailBgTeaserScrubbing) {
            scrubber.max = String(maxDur);
            scrubber.value = String(Math.min(maxDur, Math.floor(detailBgTeaserCurTime || 0)));
          }
          const pct = maxDur > 0 ? Math.max(0, Math.min(100, ((Number(scrubber.value) || detailBgTeaserCurTime || 0) / maxDur) * 100)) : 0;
          scrubber.style.setProperty("--scrub-pct", pct.toFixed(1) + "%");
        }
        const legacyAudioBtn = document.getElementById("detailBgTeaserAudioBtn");
        if (legacyAudioBtn) {
          legacyAudioBtn.classList.toggle("teaser-active", Boolean(detailBgTeaserIsPlayingConfirmed));
          legacyAudioBtn.textContent = detailBgTeaserMuted ? "🔇 Ton an" : "🔊 Ton aus";
        }
      }

      function stopDetailBackgroundVideoTeaserClient(opts = {}) {
        const preserveForeground = Boolean(opts && opts.preserveForeground);
        clearDetailBgTeaserTimersClient();
        cancelDetailCinemaEndcardCountdownClient(true);
        if (detailCinemaDockIdleTimer) {
          clearTimeout(detailCinemaDockIdleTimer);
          detailCinemaDockIdleTimer = null;
        }
        if (detailSeekRippleTimer) {
          clearTimeout(detailSeekRippleTimer);
          detailSeekRippleTimer = null;
        }
        setDetailTrailerLoadingBadgeClient(false);
        if (detailFgTapTimer) {
          clearTimeout(detailFgTapTimer);
          detailFgTapTimer = null;
        }
        if (!preserveForeground && typeof syncCinemaVolPopoverFocusStateClient === "function") {
          syncCinemaVolPopoverFocusStateClient(null);
        }
        detailBgTeaserActiveKey = "";
        detailBgTeaserCandidates = [];
        detailBgTeaserCandidateIdx = 0;
        detailBgTeaserIsPlayingConfirmed = false;
        detailBgTeaserPreloadedParked = false;
        detailBgTeaserChromeShieldRequired = true;
        detailBgTeaserPendingUnmute = false;
        detailBgTeaserPlayingStartedAt = 0;
        detailBgTeaserPaused = false;
        detailBgTeaserEnded = false;
        detailBgTeaserPausedByScroll = false;
        detailBgTeaserCurTime = 0;
        detailBgTeaserDuration = 0;
        detailBgTeaserLastInfoAt = 0;
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl && !preserveForeground) {
          stageEl.classList.remove("is-trailer-foreground-mode", "is-cinema-starting", "is-cinema-paused", "is-cinema-ended", "is-cc-safe-framing", "is-cinema-controls-idle");
        }
        const layer = document.getElementById("detailBgVideoLayer");
        if (layer) {
          layer.classList.remove("is-playing", "is-concealing");
          tpClearElClient(layer);
        }
        const dock = document.getElementById("detailCinemaPlayerDock");
        if (dock && !preserveForeground) {
          dock.classList.remove("is-ready", "is-idle-hidden");
        }
      }

      function sendYoutubeBgTeaserCommandClient(funcName, args = []) {
        const frame = document.getElementById("detailBgVideoIframe");
        if (!frame || !frame.contentWindow) return;
        try {
          const ytOrigin = typeof getYoutubeEmbedTargetOriginClient === "function" ? getYoutubeEmbedTargetOriginClient(frame) : "https://www.youtube-nocookie.com";
          frame.contentWindow.postMessage(JSON.stringify({
            event: "command",
            func: funcName,
            args: args,
            id: 2,
            channel: "widget"
          }), ytOrigin);
        } catch (_e) {}
      }

      function onDetailBgYoutubeIframeLoadClient() {
        if (detailBgTeaserHandshakeTimer) {
          clearInterval(detailBgTeaserHandshakeTimer);
          detailBgTeaserHandshakeTimer = null;
        }
        let ticks = 0;
        const sendHandshake = () => {
          if (!detailBgTeaserActiveKey) {
            if (detailBgTeaserHandshakeTimer) {
              clearInterval(detailBgTeaserHandshakeTimer);
              detailBgTeaserHandshakeTimer = null;
            }
            return;
          }
          if (typeof document !== "undefined" && document.hidden) return;
          const frame = document.getElementById("detailBgVideoIframe");
          if (!frame || !frame.contentWindow) {
            if (detailBgTeaserHandshakeTimer) {
              clearInterval(detailBgTeaserHandshakeTimer);
              detailBgTeaserHandshakeTimer = null;
            }
            return;
          }
          try {
            const ytOrigin = typeof getYoutubeEmbedTargetOriginClient === "function" ? getYoutubeEmbedTargetOriginClient(frame) : "https://www.youtube-nocookie.com";
            frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 2, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: 2, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onApiChange"], id: 2, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"], id: 2, channel: "widget" }), ytOrigin);
            if (!detailBgTeaserPaused && !detailBgTeaserEnded && !detailBgTeaserStoppedByUser) {
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [], id: 2, channel: "widget" }), ytOrigin);
            }
            if (detailBgTeaserPendingUnmute || !detailBgTeaserMuted) {
              const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "unMute", args: [], id: 2, channel: "widget" }), ytOrigin);
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "setVolume", args: [targetVol], id: 2, channel: "widget" }), ytOrigin);
            }
            if (ticks === 0 || ticks === 3) {
              applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
            }
          } catch (_e) {}
          ticks++;
          if (ticks >= 32 || (detailBgTeaserIsPlayingConfirmed && detailBgTeaserDuration > 0)) {
            if (detailBgTeaserHandshakeTimer) {
              clearInterval(detailBgTeaserHandshakeTimer);
              detailBgTeaserHandshakeTimer = null;
            }
          }
        };
        sendHandshake();
        detailBgTeaserHandshakeTimer = setInterval(sendHandshake, 280);
      }

      function mountDetailTrailerCandidateAtIndexClient(idx, startUnmuted = false, startSeconds = 0, overrideCcMode = null, opts = {}) {
        clearDetailBgTeaserTimersClient();
        clearDetailUnmuteRetryTimersClient();
        if (idx < 0 || idx >= detailBgTeaserCandidates.length) {
          activateDetailKenBurnsFallbackClient();
          return;
        }
        const layer = document.getElementById("detailBgVideoLayer");
        if (!layer) return;
        detailBgTeaserCandidateIdx = idx;
        const cleanKey = detailBgTeaserCandidates[idx];
        detailBgTeaserActiveKey = cleanKey;
        detailBgTeaserCcMode = (overrideCcMode === "off" || overrideCcMode === "de" || overrideCcMode === "en")
          ? overrideCcMode
          : (shouldAutoEnableSubtitlesForKeyClient(cleanKey) ? "de" : "off");
        detailBgTeaserSpeed = Number(opts && opts.preserveSpeed) > 0 ? Number(opts.preserveSpeed) : 1;
        detailBgTeaserStageOpenedAt = Date.now();
        detailBgTeaserIsPlayingConfirmed = false;
        detailBgTeaserPreloadedParked = false;
        detailBgTeaserChromeShieldRequired = true;
        detailBgTeaserPlayingStartedAt = 0;
        detailBgTeaserPaused = false;
        detailBgTeaserEnded = false;
        detailBgTeaserPausedByScroll = false;
        const safeStartSec = Math.max(0, Number(startSeconds || 0));
        detailBgTeaserCurTime = safeStartSec;
        detailBgTeaserLastInfoAt = 0;
        if (!(opts && opts.keepDuration)) {
          detailBgTeaserDuration = 0;
        }
        detailBgTeaserPendingUnmute = Boolean(startUnmuted);
        detailBgTeaserMuted = !startUnmuted;
        if (startUnmuted) {
          detailBgTeaserUserMuted = false;
          detailBgTeaserUnmuteRetries = 0;
          window._detailUnmuteGraceUntil = Date.now() + 3000;
        }

        const stageEl = document.getElementById("detailHeroStageEl");
        const isFgMount = Boolean(startUnmuted || (stageEl && stageEl.classList.contains("is-trailer-foreground-mode")));
        layer.classList.remove("is-concealing");
        if (isFgMount) layer.classList.add("is-playing");
        else layer.classList.remove("is-playing");

        // WICHTIG: Immer mit autoplay=1&mute=1 starten (100% Autoplay-Erlaubnis auf iOS/Android/Telegram WebView) und Ton sofort per JS-API zuschalten!
        const embedSrc = buildTrailerEmbedUrlClient(cleanKey, safeStartSec, detailBgTeaserCcMode, 2);
        layer.replaceChildren();
        try {
          const parsedEmbed = new URL(String(embedSrc || ""), window.location.origin);
          if (parsedEmbed.protocol === "https:" && /(?:^|\\.)(?:youtube-nocookie\\.com|youtube\\.com|youtu\\.be|vimeo\\.com|dailymotion\\.com)$/i.test(parsedEmbed.hostname)) {
            const ifr = document.createElement("iframe");
            ifr.id = "detailBgVideoIframe";
            ifr.className = "detail-bg-video-frame";
            ifr.src = parsedEmbed.href;
            ifr.addEventListener("load", () => { try { onDetailBgYoutubeIframeLoadClient(); } catch (_e) {} });
            ifr.setAttribute("frameborder", "0");
            ifr.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
            ifr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            ifr.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
            ifr.setAttribute("playsinline", "1");
            ifr.setAttribute("webkit-playsinline", "1");
            ifr.tabIndex = -1;
            ifr.setAttribute("aria-hidden", "true");
            layer.appendChild(ifr);
          }
        } catch (_e) {}

        if (stageEl) {
          stageEl.classList.remove("is-cinema-paused", "is-cinema-ended");
          stageEl.classList.toggle("is-cc-safe-framing", detailBgTeaserCcMode === "de" || detailBgTeaserCcMode === "en");
          stageEl.classList.toggle("is-cinema-starting", isFgMount);
        }
        if (isFgMount) {
          setDetailTrailerLoadingBadgeClient(false);
          scheduleDetailRevealAfterYoutubeChromeHidesClient((opts && opts.fastRevealMs) ? opts.fastRevealMs : 2100, true);
          ensureDetailCinemaLiveClockClient();
        }

        // Watchdog: Falls YouTube das Video blockiert oder nach 5,2s noch nicht im Playing-State (1) ist -> nächsten Trailer testen bzw. sauber abbrechen (kein schwarzes Fehler-Iframe)
        detailBgTeaserWatchdogTimer = setTimeout(() => {
          if (!detailBgTeaserIsPlayingConfirmed && detailBgTeaserActiveKey === cleanKey && !detailBgTeaserStoppedByUser) {
            clientBlockedYoutubeKeys.add(cleanKey);
            advanceToNextDetailTrailerCandidateClient(startUnmuted || !detailBgTeaserMuted);
          }
        }, 5200);
      }

      function advanceToNextDetailTrailerCandidateClient(keepUnmuted = false) {
        const nextIdx = detailBgTeaserCandidateIdx + 1;
        if (nextIdx < detailBgTeaserCandidates.length) {
          mountDetailTrailerCandidateAtIndexClient(nextIdx, keepUnmuted, 0);
        } else {
          activateDetailKenBurnsFallbackClient();
        }
      }

      if (typeof window !== "undefined" && !window._detailYtMessageListenerBound) {
        window._detailYtMessageListenerBound = true;
        window.addEventListener("message", (ev) => {
          if (!detailBgTeaserActiveKey) return;
          const detailFrame = document.getElementById("detailBgVideoIframe");
          if (!detailFrame || !detailFrame.contentWindow || ev.source !== detailFrame.contentWindow) return;
          const orig = String(ev.origin || "");
          if (orig !== "https://www.youtube.com" && orig !== "https://www.youtube-nocookie.com" && orig !== "https://youtube.com" && orig !== "https://youtube-nocookie.com") return;
          let msg = null;
          try {
            msg = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
          } catch (_e) {
            return;
          }
          if (!msg || typeof msg !== "object") return;

          if (msg.event === "onApiChange") {
            if (detailBgTeaserCcMode === "de" || detailBgTeaserCcMode === "en") {
              applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
            }
            return;
          }

          if (msg.event === "onError" || (msg.info && typeof msg.info === "number" && msg.event === "onError")) {
            clientBlockedYoutubeKeys.add(detailBgTeaserActiveKey);
            advanceToNextDetailTrailerCandidateClient(detailBgTeaserPendingUnmute || !detailBgTeaserMuted);
            return;
          }

          let pState = null;
          if (msg.event === "onStateChange" && typeof msg.info === "number") {
            pState = msg.info;
          } else if ((msg.event === "infoDelivery" || msg.event === "initialDelivery") && msg.info && typeof msg.info === "object") {
            if (typeof msg.info.playerState === "number") {
              pState = msg.info.playerState;
            }
            const rawDetailCurTime = typeof msg.info.currentTime === "number"
              ? msg.info.currentTime
              : (msg.info.progressState && typeof msg.info.progressState.current === "number" ? msg.info.progressState.current : null);
            if (rawDetailCurTime !== null && Number.isFinite(rawDetailCurTime) && rawDetailCurTime >= 0) {
              detailBgTeaserCurTime = rawDetailCurTime;
              detailBgTeaserLastInfoAt = Date.now();
            }
            const rawDetailDur = (typeof msg.info.duration === "number" && msg.info.duration > 0)
              ? msg.info.duration
              : ((msg.info.progressState && typeof msg.info.progressState.duration === "number" && msg.info.progressState.duration > 0)
                ? msg.info.progressState.duration
                : (msg.info.videoData && Number(msg.info.videoData.lengthSeconds) > 0 ? Number(msg.info.videoData.lengthSeconds) : 0));
            if (rawDetailDur > 0 && Number.isFinite(rawDetailDur)) {
              detailBgTeaserDuration = rawDetailDur;
            }
            const curStageEl = document.getElementById("detailHeroStageEl");
            const isFgLive = Boolean(curStageEl && curStageEl.classList.contains("is-trailer-foreground-mode"));
            if (typeof msg.info.muted === "boolean") {
              if (isFgLive && !detailBgTeaserUserMuted && msg.info.muted === true && detailBgTeaserUnmuteRetries < 4) {
                detailBgTeaserUnmuteRetries += 1;
                window._detailUnmuteGraceUntil = Date.now() + 1800;
                const retryVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
                sendYoutubeBgTeaserCommandClient("unMute");
                sendYoutubeBgTeaserCommandClient("setVolume", [retryVol]);
                detailBgTeaserMuted = false;
              } else if (!detailBgTeaserPendingUnmute && (msg.info.muted === false || detailBgTeaserUserMuted || Date.now() > (window._detailUnmuteGraceUntil || 0))) {
                detailBgTeaserMuted = msg.info.muted;
              }
            }
            // Im stillen Hintergrund-Preview 3,2s vor Ende sanft ausblenden; im aktiven Kino-Vordergrund bis zum echten Ende durchspielen!
            if (
              !isFgLive &&
              detailBgTeaserDuration > 6 &&
              detailBgTeaserCurTime > 2 &&
              (detailBgTeaserDuration - detailBgTeaserCurTime) <= 3.2 &&
              !detailBgTeaserEnded &&
              !detailBgTeaserScrubbing
            ) {
              finishDetailTrailerToArtworkClient();
              return;
            }
            syncDetailCinemaDockUiClient();
          }

          if (pState !== null) {
            const layer = document.getElementById("detailBgVideoLayer");
            const stageEl = document.getElementById("detailHeroStageEl");
            const isFg = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
            if (pState === 1) {
              if (detailBgTeaserWatchdogTimer) {
                clearTimeout(detailBgTeaserWatchdogTimer);
                detailBgTeaserWatchdogTimer = null;
              }
              const wasConfirmedBefore = detailBgTeaserIsPlayingConfirmed;
              detailBgTeaserIsPlayingConfirmed = true;
              detailBgTeaserPaused = false;
              detailBgTeaserEnded = false;
              if (!wasConfirmedBefore || !detailBgTeaserPlayingStartedAt) {
                detailBgTeaserPlayingStartedAt = Date.now();
              }
              if (detailBgTeaserDuration <= 0 && detailFrame && detailFrame.contentWindow) {
                try {
                  const ytOrigin = typeof getYoutubeEmbedTargetOriginClient === "function" ? getYoutubeEmbedTargetOriginClient(detailFrame) : "https://www.youtube-nocookie.com";
                  detailFrame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 2, channel: "widget" }), ytOrigin);
                } catch (_dle) {}
              }
              if (isFg) {
                ensureDetailCinemaLiveClockClient();
              }
              if (detailBgTeaserPendingUnmute || (isFg && !detailBgTeaserUserMuted)) {
                detailBgTeaserPendingUnmute = false;
                enforceDetailForegroundUnmuteClient();
              }
              applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
              if (detailBgTeaserSpeed !== 1) {
                sendYoutubeBgTeaserCommandClient("setPlaybackRate", [detailBgTeaserSpeed]);
              }
              if (stageEl) {
                const backdropLayer = stageEl.querySelector(".detail-backdrop-layer");
                if (backdropLayer) backdropLayer.classList.remove("is-ken-burns-active");
              }
              if (detailBgTeaserChromeShieldRequired || !isFg || !wasConfirmedBefore) {
                const elapsedPlaying = Date.now() - (detailBgTeaserPlayingStartedAt || Date.now());
                const holdRemainingMs = Math.max(480, 2250 - elapsedPlaying);
                scheduleDetailRevealAfterYoutubeChromeHidesClient(holdRemainingMs, !wasConfirmedBefore);
              } else if (layer && isFg && !detailBgTeaserStoppedByUser && !detailBgTeaserPausedByScroll && !detailBgTeaserDelayedPauseTimer) {
                layer.classList.remove("is-concealing");
                layer.classList.add("is-playing");
                if (stageEl) stageEl.classList.remove("is-cinema-starting");
                setDetailTrailerLoadingBadgeClient(false);
                wakeDetailCinemaDockClient();
              }
              syncDetailCinemaDockUiClient();
            } else if (pState === 2) {
              detailBgTeaserPaused = true;
              stopDetailCinemaLiveClockClient();
              if (stageEl) stageEl.classList.remove("is-cinema-starting");
              setDetailTrailerLoadingBadgeClient(false);
              // Im Vordergrund-Kino-Modus bleibt das pausierte Video sichtbar; gezielte TelePort-Ersatzoverlays überdecken nur YouTube-Controls!
              if (!isFg || detailBgTeaserPreloadedParked || detailBgTeaserEnded) {
                detailBgTeaserChromeShieldRequired = true;
                if (layer) {
                  layer.classList.remove("is-playing");
                }
              } else {
                detailBgTeaserChromeShieldRequired = false;
                if (layer) {
                  layer.classList.remove("is-concealing");
                  layer.classList.add("is-playing");
                }
              }
              wakeDetailCinemaDockClient();
              syncDetailCinemaDockUiClient();
            } else if (pState === 0) {
              stopDetailCinemaLiveClockClient();
              if (stageEl) stageEl.classList.remove("is-cinema-starting");
              if (isFg) {
                detailBgTeaserEnded = true;
                detailBgTeaserPaused = true;
                if (detailBgTeaserDuration > 0) detailBgTeaserCurTime = detailBgTeaserDuration;
                setDetailTrailerLoadingBadgeClient(false);
                wakeDetailCinemaDockClient();
                syncDetailCinemaDockUiClient();
                startDetailCinemaEndcardCountdownClient();
                const endPrimaryBtn = document.getElementById("detailCinemaEndPrimaryBtn");
                const allowDetailEndAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
                if (endPrimaryBtn && allowDetailEndAutoFocus) {
                  if (typeof jumpSpatialFocus === "function") jumpSpatialFocus(endPrimaryBtn, false);
                  try { endPrimaryBtn.focus({ preventScroll: true }); } catch (_fe) {}
                  requestAnimationFrame(() => {
                    const liveBtn = document.getElementById("detailCinemaEndPrimaryBtn");
                    if (liveBtn && document.getElementById("detailHeroStageEl")?.classList.contains("is-cinema-ended") && (typeof shouldUseAutoSpatialFocusClient !== "function" || shouldUseAutoSpatialFocusClient())) {
                      if (typeof jumpSpatialFocus === "function") jumpSpatialFocus(liveBtn, false);
                      try { liveBtn.focus({ preventScroll: true }); } catch (_fe2) {}
                    }
                  });
                }
              } else {
                finishDetailTrailerToArtworkClient();
              }
            } else if ((pState === -1 || pState === 5) && !detailBgTeaserPaused && !detailBgTeaserEnded && !detailBgTeaserStoppedByUser) {
              sendYoutubeBgTeaserCommandClient("playVideo");
              syncDetailCinemaDockUiClient();
            }
          }
        });
      }

      function scheduleDetailBackgroundVideoTeaserClient(trailersOrKey, immediateForeground = false) {
        stopDetailBackgroundVideoTeaserClient({ preserveForeground: Boolean(immediateForeground) });
        detailBgTeaserStoppedByUser = false;
        detailBgTeaserStageOpenedAt = Date.now();
        const candidates = extractCandidateKeysFromTrailersClient(trailersOrKey || state.activeDetails?.trailers);
        detailBgTeaserCandidates = candidates;
        detailBgTeaserCandidateIdx = 0;

        if (candidates.length === 0) {
          activateDetailKenBurnsFallbackClient();
          if (immediateForeground) {
            if (typeof showHudToast === "function") {
              showHudToast("ℹ️ Kein direkt abspielbarer Trailer verfügbar");
            }
            const fallbackFocusBtn = document.getElementById("detailPrimaryPlayBtn") || document.getElementById("detailTrailerBtn") || document.getElementById("modalWishlistBtn");
            if (fallbackFocusBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(fallbackFocusBtn, false);
            }
          }
          return;
        }

        if (immediateForeground) {
          const stageEl = document.getElementById("detailHeroStageEl");
          if (stageEl) stageEl.classList.add("is-trailer-foreground-mode", "is-cinema-starting");
          setDetailTrailerLoadingBadgeClient(false);
          enforceDetailForegroundUnmuteClient();
          mountDetailTrailerCandidateAtIndexClient(0, true, 0);
          wakeDetailCinemaDockClient();
          syncDetailCinemaDockUiClient();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof syncTelegramBackButtonClient === "function") {
            syncTelegramBackButtonClient();
          }
          const focusBtn = document.getElementById("detailCinemaPlayBtn") || document.getElementById("detailCinemaModeBtn");
          if (focusBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(focusBtn, false);
          }
          return;
        }

        // Wenn die automatische Trailer-Vorschau im Menü deaktiviert wurde ODER das Handy gerade einen TV steuert (Echo-Schutz) -> Ruhiges Szenenbild stehen lassen
        const phoneControlsTvEchoGuard = Boolean(typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient());
        if ((typeof trailerPreviewEnabled !== "undefined" && !trailerPreviewEnabled) || phoneControlsTvEchoGuard) {
          const stageEl = document.getElementById("detailHeroStageEl");
          if (stageEl) {
            const backdropLayer = stageEl.querySelector(".detail-backdrop-layer");
            if (backdropLayer) backdropLayer.classList.remove("is-ken-burns-active");
          }
          return;
        }

        // Auf TV / Lite-Geräten keinen versteckten YouTube-Iframe nach 320ms im Hintergrund vorladen:
        // hält Hauptthread, RAM & Klick-Reaktion auf der Detailseite sofort frei (expliziter Klick auf „Trailer“ lädt direkt on-demand).
        const isTvOrLiteNoBgPreload = Boolean(
          (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient()) ||
          (document.body && document.body.getAttribute("data-perf") === "lite")
        );
        if (isTvOrLiteNoBgPreload) {
          return;
        }

        // Im Hintergrund vorladen (nach 320ms), aber erst beim Tippen auf Hintergrund / Trailer einblenden!
        detailBgTeaserTimer = setTimeout(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient()) return;
          const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
          if (!modalBackdrop || modalBackdrop.scrollTop > 260) return;
          if (document.getElementById("personSpotlightOverlayRoot")?.childNodes?.length) return;
          if (typeof trailerPreviewEnabled !== "undefined" && !trailerPreviewEnabled) return;
          if (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient()) return;
          mountDetailTrailerCandidateAtIndexClient(0, false, 0);
        }, 320);
      }

      function toggleDetailCinemaPlayPauseClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const stageEl = document.getElementById("detailHeroStageEl");
        const isFg = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        if (!isFg) {
          enterDetailForegroundTrailerModeClient(ev, false);
          return;
        }
        const frame = document.getElementById("detailBgVideoIframe");
        if (!frame) {
          if (detailBgTeaserCandidates.length > 0) {
            detailBgTeaserStoppedByUser = false;
            mountDetailTrailerCandidateAtIndexClient(detailBgTeaserCandidateIdx || 0, !detailBgTeaserMuted, 0);
          }
          return;
        }
        if (detailBgTeaserEnded || detailBgTeaserPaused) {
          resumeDetailTrailerWithBackdropShieldClient({ restartIfEnded: true });
          showDetailSeekRippleBadgeClient(CINEMA_ICONS_CLIENT.pause, "center", { isHtmlIcon: true, durationMs: 900 });
        } else {
          // Video-Frame sichtbar lassen – gezielte TelePort-Ersatzoverlays überdecken nur YouTube-Pause-Controls!
          if (detailBgTeaserRevealTimer) {
            clearTimeout(detailBgTeaserRevealTimer);
            detailBgTeaserRevealTimer = null;
          }
          if (stageEl) stageEl.classList.remove("is-cinema-starting");
          detailBgTeaserPaused = true;
          detailBgTeaserStoppedByUser = true;
          detailBgTeaserChromeShieldRequired = false;
          const layer = document.getElementById("detailBgVideoLayer");
          if (layer) {
            layer.classList.remove("is-concealing");
            layer.classList.add("is-playing");
          }
          sendYoutubeBgTeaserCommandClient("pauseVideo");
          wakeDetailCinemaDockClient();
          syncDetailCinemaDockUiClient();
          const centerPlayBtn = document.getElementById("detailCinemaCenterPlayBtn");
          if (centerPlayBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(centerPlayBtn, false);
          }
        }
      }

      function triggerDetailStreamFromCinemaOverlayClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        exitDetailForegroundTrailerModeClient(ev);
        setTimeout(() => {
          const primaryBtn = document.getElementById("detailPrimaryPlayBtn") || document.getElementById("detailStickyPrimaryPlayBtn");
          if (!primaryBtn) return;
          const onClickAttr = String(primaryBtn.getAttribute("onclick") || "");
          // Nur Stream starten, wenn der primäre Button wirklich ein Stream-Starter ist (verhindert Endlosschleife bei Nicht-VIP / Titeln ohne Stream!)
          if (!onClickAttr.includes("enterDetailForegroundTrailerModeClient")) {
            primaryBtn.click();
          }
        }, 60);
      }

      function toggleDetailBackgroundTeaserAudioClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const frame = document.getElementById("detailBgVideoIframe");
        if (!frame) {
          const candidates = extractCandidateKeysFromTrailersClient(state.activeDetails?.trailers);
          if (candidates.length === 0) return;
          detailBgTeaserCandidates = candidates;
          mountDetailTrailerCandidateAtIndexClient(0, true, 0);
          return;
        }
        if (detailBgTeaserMuted) {
          const vol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : saveTrailerVolumeClient(85);
          enforceDetailForegroundUnmuteClient();
          showDetailSeekRippleBadgeClient("🔊 " + vol + "%", "center");
          if (detailBgTeaserEnded || detailBgTeaserPaused) {
            resumeDetailTrailerWithBackdropShieldClient({ restartIfEnded: true });
            return;
          }
        } else {
          clearDetailUnmuteRetryTimersClient();
          detailBgTeaserUserMuted = true;
          detailBgTeaserPendingUnmute = false;
          detailBgTeaserMuted = true;
          sendYoutubeBgTeaserCommandClient("mute");
          showDetailSeekRippleBadgeClient("🔇 Stumm", "center");
        }
        syncDetailCinemaDockUiClient();
      }

      function onDetailCinemaVolumeInputClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        wakeDetailCinemaDockClient();
        const vol = saveTrailerVolumeClient(inpEl.value);
        inpEl.style.setProperty("--vol-pct", vol + "%");
        if (vol <= 0) {
          clearDetailUnmuteRetryTimersClient();
          detailBgTeaserUserMuted = true;
          detailBgTeaserMuted = true;
          detailBgTeaserPendingUnmute = false;
          sendYoutubeBgTeaserCommandClient("mute");
        } else {
          detailBgTeaserUserMuted = false;
          detailBgTeaserMuted = false;
          detailBgTeaserPendingUnmute = false;
          window._detailUnmuteGraceUntil = Date.now() + 2000;
          sendYoutubeBgTeaserCommandClient("unMute");
          sendYoutubeBgTeaserCommandClient("setVolume", [vol]);
        }
        syncDetailCinemaDockUiClient();
      }

      function adjustDetailCinemaVolumeStepClient(delta, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const numDelta = Number(delta || 0);
        if (numDelta !== 0 && typeof flashCinemaVolStepBtnClient === "function") {
          flashCinemaVolStepBtnClient("detail", numDelta > 0 ? "up" : "down");
        }
        const baseVol = detailBgTeaserMuted ? 0 : getSavedTrailerVolumeClient();
        const nextVol = saveTrailerVolumeClient(baseVol + numDelta);
        if (nextVol <= 0) {
          clearDetailUnmuteRetryTimersClient();
          detailBgTeaserUserMuted = true;
          detailBgTeaserMuted = true;
          sendYoutubeBgTeaserCommandClient("mute");
          showDetailSeekRippleBadgeClient("🔇 Stumm", "center");
        } else {
          detailBgTeaserUserMuted = false;
          detailBgTeaserMuted = false;
          window._detailUnmuteGraceUntil = Date.now() + 2000;
          sendYoutubeBgTeaserCommandClient("unMute");
          sendYoutubeBgTeaserCommandClient("setVolume", [nextVol]);
          showDetailSeekRippleBadgeClient("🔊 " + nextVol + "%", "center");
        }
        syncDetailCinemaDockUiClient();
      }

      function toggleDetailCinemaSubtitlesClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        const nextMode = getNextTrailerCcModeClient(detailBgTeaserCcMode);
        detailBgTeaserCcMode = nextMode;
        const ccMeta = formatTrailerCcButtonMetaClient(nextMode);
        const frame = document.getElementById("detailBgVideoIframe");
        if (frame && detailBgTeaserActiveKey && Array.isArray(detailBgTeaserCandidates) && detailBgTeaserCandidates.length > 0) {
          const resumeSec = Math.max(0, Math.floor(detailBgTeaserCurTime || 0));
          const keepUnmuted = !detailBgTeaserMuted || Boolean(document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode"));
          const keepSpeed = detailBgTeaserSpeed || 1;
          detailBgTeaserStoppedByUser = false;
          mountDetailTrailerCandidateAtIndexClient(detailBgTeaserCandidateIdx || 0, keepUnmuted, resumeSec, nextMode, {
            preserveSpeed: keepSpeed,
            keepDuration: true,
            fastRevealMs: 1150,
            loadingLabel: ccMeta.toast + "…"
          });
        } else {
          applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, nextMode, detailBgTeaserActiveKey);
          showDetailSeekRippleBadgeClient(ccMeta.toast, "center");
        }
        syncDetailCinemaDockUiClient();
      }

      function cycleDetailCinemaSpeedClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeDetailCinemaDockClient();
        detailBgTeaserSpeed = getNextTrailerSpeedClient(detailBgTeaserSpeed);
        sendYoutubeBgTeaserCommandClient("setPlaybackRate", [detailBgTeaserSpeed]);
        showDetailSeekRippleBadgeClient("⚡ " + detailBgTeaserSpeed + "×", "center");
        syncDetailCinemaDockUiClient();
      }

      function onDetailCinemaScrubInputClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        detailBgTeaserScrubbing = true;
        wakeDetailCinemaDockClient();
        detailBgTeaserChromeShieldRequired = true;
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl && stageEl.classList.contains("is-trailer-foreground-mode")) {
          stageEl.classList.add("is-cinema-starting");
        } else {
          const layer = document.getElementById("detailBgVideoLayer");
          if (layer) layer.classList.remove("is-playing");
        }
        const targetSec = Math.max(0, Number(inpEl.value || 0));
        detailBgTeaserCurTime = targetSec;
        const maxDur = Number(inpEl.max) || (detailBgTeaserDuration > 0 ? Math.floor(detailBgTeaserDuration) : 120);
        const pct = maxDur > 0 ? Math.max(0, Math.min(100, (targetSec / maxDur) * 100)) : 0;
        inpEl.style.setProperty("--scrub-pct", pct.toFixed(1) + "%");
        const timeLbl = document.getElementById("detailCinemaTimeLbl");
        if (timeLbl) {
          timeLbl.textContent = detailBgTeaserDuration > 0
            ? (formatTrailerDockTimeClient(targetSec) + " / " + formatTrailerDockTimeClient(detailBgTeaserDuration))
            : formatTrailerDockTimeClient(targetSec);
        }
      }

      function onDetailCinemaScrubChangeClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        const maxDur = detailBgTeaserDuration > 3.5 ? Math.max(1, Math.floor(detailBgTeaserDuration - 3.3)) : 9999;
        const targetSec = Math.max(0, Math.min(maxDur, Number(inpEl.value || 0)));
        detailBgTeaserCurTime = targetSec;
        detailBgTeaserScrubbing = false;
        detailBgTeaserEnded = false;
        if (detailBgTeaserDelayedPauseTimer) {
          clearTimeout(detailBgTeaserDelayedPauseTimer);
          detailBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeBgTeaserCommandClient("seekTo", [targetSec, true]);
        if (detailBgTeaserPaused) {
          detailBgTeaserPaused = false;
          detailBgTeaserPausedByScroll = false;
          detailBgTeaserStoppedByUser = false;
          sendYoutubeBgTeaserCommandClient("playVideo");
        }
        scheduleDetailRevealAfterYoutubeChromeHidesClient(1150, true);
        syncDetailCinemaDockUiClient();
        wakeDetailCinemaDockClient();
      }

      function enterDetailForegroundTrailerModeClient(ev, fromStageTap = false) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl) return;
        if (stageEl.classList.contains("is-trailer-foreground-mode")) {
          const layer = document.getElementById("detailBgVideoLayer");
          // Falls der Nutzer im Vordergrund-Modus ein zweites Mal tippt, während der Trailer noch im kurzen Vorlauf steckt -> Modus halten & Ton/Start sicherstellen!
          if ((stageEl.classList.contains("is-cinema-starting") || (layer && !layer.classList.contains("is-playing"))) && detailBgTeaserActiveKey && !detailBgTeaserPaused && !detailBgTeaserEnded) {
            detailBgTeaserPendingUnmute = true;
            detailBgTeaserMuted = false;
            sendYoutubeBgTeaserCommandClient("playVideo");
            sendYoutubeBgTeaserCommandClient("unMute");
            sendYoutubeBgTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
            applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
            syncDetailCinemaDockUiClient();
            return;
          }
          exitDetailForegroundTrailerModeClient(ev);
          return;
        }
        const candidates = detailBgTeaserCandidates.length > 0
          ? detailBgTeaserCandidates
          : extractCandidateKeysFromTrailersClient(state.activeDetails?.trailers);
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        if (modalBackdrop && modalBackdrop.scrollTop > 4) {
          modalBackdrop.scrollTo({ top: 0, behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
        }
        if (candidates.length === 0) {
          if (fromStageTap) {
            if (typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient() && typeof setDetailCurtainZoneClient === "function") {
              detailBgTeaserPausedByScroll = false;
              setDetailCurtainZoneClient(false);
            }
            // Auf dem Tablet/Smartphone/Desktop beim Tipp auf das Szenenbild auch ohne Trailer alle Details für den Clean-Cinema-Blick ausblenden!
            stageEl.classList.add("is-trailer-foreground-mode");
            syncDetailCinemaDockUiClient();
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            if (typeof syncTelegramBackButtonClient === "function") {
              syncTelegramBackButtonClient();
            }
            return;
          }
          syncDetailTrailerAvailabilityUiClient(false, false, 0);
          showHudToast("ℹ️ Kein Trailer verfügbar");
          return;
        }
        if (detailBgTeaserTimer) {
          clearTimeout(detailBgTeaserTimer);
          detailBgTeaserTimer = null;
        }
        detailBgTeaserCandidates = candidates;
        detailBgTeaserStoppedByUser = false;
        detailBgTeaserPausedByScroll = false;
        if (typeof isDetailCurtainCollapsedClient === "function" && isDetailCurtainCollapsedClient() && typeof setDetailCurtainZoneClient === "function") {
          setDetailCurtainZoneClient(false);
        }
        stageEl.classList.add("is-trailer-foreground-mode", "is-cinema-starting");
        setDetailTrailerLoadingBadgeClient(false);
        enforceDetailForegroundUnmuteClient();

        const existingFrame = document.getElementById("detailBgVideoIframe");
        if (existingFrame && detailBgTeaserActiveKey) {
          applyYoutubeSubtitlesStateClient(sendYoutubeBgTeaserCommandClient, detailBgTeaserCcMode, detailBgTeaserActiveKey);
          if (detailBgTeaserSpeed && detailBgTeaserSpeed !== 1) {
            sendYoutubeBgTeaserCommandClient("setPlaybackRate", [detailBgTeaserSpeed]);
          }
          if (detailBgTeaserDuration <= 0 && existingFrame.contentWindow) {
            try {
              const ytOrigin = typeof getYoutubeEmbedTargetOriginClient === "function" ? getYoutubeEmbedTargetOriginClient(existingFrame) : "https://www.youtube-nocookie.com";
              existingFrame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 2, channel: "widget" }), ytOrigin);
            } catch (_dle2) {}
          }
          ensureDetailCinemaLiveClockClient();
          const layer = document.getElementById("detailBgVideoLayer");
          const elapsedSincePlaying = detailBgTeaserPlayingStartedAt > 0
            ? (Date.now() - detailBgTeaserPlayingStartedAt)
            : 0;
          const initialChromeStillFading = Boolean(detailBgTeaserPlayingStartedAt > 0 && elapsedSincePlaying < 2250);
          // 1. Trailer läuft bereits sichtbar im Hintergrund (und Start-Chrome ist weg) -> 0ms sofort mit Ton weiterlaufen lassen!
          if (detailBgTeaserIsPlayingConfirmed && !detailBgTeaserPaused && !detailBgTeaserEnded && !detailBgTeaserChromeShieldRequired && !initialChromeStillFading) {
            stageEl.classList.remove("is-cinema-starting");
            setDetailTrailerLoadingBadgeClient(false);
            if (layer) {
              layer.classList.remove("is-concealing");
              layer.classList.add("is-playing");
            }
          } else if (!detailBgTeaserPaused && !detailBgTeaserEnded) {
            // 2. Trailer lädt gerade schon im Hintergrund an -> gezieltes Start-Overlay bis YT-Chrome weg ist!
            sendYoutubeBgTeaserCommandClient("playVideo");
            const elapsed = detailBgTeaserPlayingStartedAt > 0
              ? (Date.now() - detailBgTeaserPlayingStartedAt)
              : (Date.now() - (detailBgTeaserStageOpenedAt || Date.now()));
            const remainingMs = Math.max(600, 2250 - elapsed);
            scheduleDetailRevealAfterYoutubeChromeHidesClient(remainingMs, true);
          } else {
            // 3. Trailer war vorgepuffert-geparkt, pausiert oder beendet -> Ohne Vollbild-Cover direkt mit Start-Shield fortsetzen
            resumeDetailTrailerWithBackdropShieldClient({ restartIfEnded: true });
          }
        } else {
          mountDetailTrailerCandidateAtIndexClient(0, true, 0);
        }
        syncDetailCinemaDockUiClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const focusBtn = document.getElementById("detailCinemaPlayBtn") || document.getElementById("detailCinemaModeBtn");
        if (focusBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(focusBtn, false);
        }
      }

      function exitDetailForegroundTrailerModeClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        detailAutoOpenTrailerCancelled = true;
        cancelDetailCinemaEndcardCountdownClient(true);
        stopDetailCinemaLiveClockClient();
        if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
          syncCinemaVolPopoverFocusStateClient(null);
        }
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl) return;
        stageEl.classList.remove("is-cinema-starting", "is-cinema-controls-idle");
        // Beim Verlassen des Kino-Vordergrund-Modus wieder das ruhige Szenenbild samt Text/Buttons einblenden und den Trailer dahinter pausieren
        if (detailBgTeaserActiveKey && !detailBgTeaserPaused && !detailBgTeaserEnded) {
          concealAndPauseDetailTrailerClient({
            exitForeground: true,
            stoppedByUser: true,
            pauseDelayMs: 220
          });
        } else {
          setDetailTrailerLoadingBadgeClient(false);
          stageEl.classList.remove("is-trailer-foreground-mode");
          const layer = document.getElementById("detailBgVideoLayer");
          if (layer) {
            layer.classList.add("is-concealing");
            layer.classList.remove("is-playing");
            setTimeout(() => {
              const liveLayer = document.getElementById("detailBgVideoLayer");
              if (liveLayer && !liveLayer.classList.contains("is-playing")) {
                liveLayer.classList.remove("is-concealing");
              }
            }, 180);
          }
          syncDetailCinemaDockUiClient();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const isStageBtnVis = (el) => Boolean(
          el &&
          el.isConnected &&
          !el.disabled &&
          el.style.display !== "none" &&
          (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(el))
        );
        const trBtn = [
          document.getElementById("detailTrailerBtn"),
          document.getElementById("detailPrimaryPlayBtn"),
          document.getElementById("modalWishlistBtn")
        ].find(isStageBtnVis) || null;
        if (trBtn && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(trBtn, false);
        } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && stageEl.contains(currentSpatialEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || !isSpatialElTrulyVisibleClient(currentSpatialEl))) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      // Einheitliche Detail-Vorhang-Engine (1:1 wie im Haupt-Hero-Slider): Zone 0 = Übersicht, Zone 1 = Streams/Episoden/Cast bei scrollTop = 0
      let detailCurtainCollapsed = false;
      let detailWheelDownAccum = 0;
      let detailWheelUpAccum = 0;
      let detailWheelDecayTimer = null;
      let detailSnapAnimatingUntil = 0;
      let detailMomentumDrainActive = false;
      let detailMomentumDrainDir = 0;
      let detailMomentumDrainStartedAt = 0;
      let detailMomentumDrainMinAbsDy = 0;
      let detailScrollZeroLockUntil = 0;
      let detailLastWheelEventAt = 0;
      let detailBounceLockUntil = 0;
      let detailBounceLockTimer = null;
      const DETAIL_BOUNCE_LOCK_VELOCITY = 1.15;
      const DETAIL_BOUNCE_LOCK_MIN_DIST = 34;
      const DETAIL_BOUNCE_LOCK_COOLDOWN_MS = 400;

      function isDetailCurtainCollapsedClient() {
        return Boolean(detailCurtainCollapsed);
      }

      function setDetailStageRubberBandOffsetClient(px, dimRatio) {
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl) {
          stageEl.style.setProperty("--hero-rubber-y", Math.round(px) + "px");
          if (typeof dimRatio === "number") {
            stageEl.style.setProperty("--detail-scroll-dim", dimRatio.toFixed(3));
          }
        }
      }

      function setDetailBodyRubberBandOffsetClient(px, isDragging) {
        const bodyEl = document.getElementById("detailContentBodyEl");
        if (bodyEl) {
          bodyEl.classList.toggle("is-rubber-dragging", Boolean(isDragging && px !== 0));
          bodyEl.style.setProperty("--detail-body-rubber-y", Math.round(px) + "px");
        }
      }

      function resetDetailCurtainResistancePreviewClient() {
        detailWheelDownAccum = 0;
        detailWheelUpAccum = 0;
        setDetailStageRubberBandOffsetClient(0, 0);
        setDetailBodyRubberBandOffsetClient(0, false);
        const hintBtn = document.getElementById("detailScrollDownHintBtn");
        if (hintBtn) {
          hintBtn.style.transform = "";
        }
      }

      function resetDetailCurtainStateClient(clearBodyClass) {
        detailCurtainCollapsed = false;
        detailWheelDownAccum = 0;
        detailWheelUpAccum = 0;
        detailSnapAnimatingUntil = 0;
        detailMomentumDrainActive = false;
        detailMomentumDrainDir = 0;
        detailMomentumDrainStartedAt = 0;
        detailMomentumDrainMinAbsDy = 0;
        detailScrollZeroLockUntil = 0;
        detailBounceLockUntil = 0;
        if (detailWheelDecayTimer) {
          clearTimeout(detailWheelDecayTimer);
          detailWheelDecayTimer = null;
        }
        if (detailBounceLockTimer) {
          clearTimeout(detailBounceLockTimer);
          detailBounceLockTimer = null;
        }
        setDetailStageRubberBandOffsetClient(0, 0);
        setDetailBodyRubberBandOffsetClient(0, false);
        const hintBtn = document.getElementById("detailScrollDownHintBtn");
        if (hintBtn) hintBtn.style.transform = "";
        const curtainEl = document.getElementById("detailCurtainShell");
        if (curtainEl) curtainEl.classList.remove("is-collapsed", "is-bounce-locked");
        const bodyEl = document.getElementById("detailContentBodyEl");
        if (bodyEl) bodyEl.classList.remove("is-rubber-dragging", "is-bounce-locked");
        const stickyHeader = document.getElementById("detailStickyMiniHeader");
        if (stickyHeader) {
          stickyHeader._lastVis = false;
          stickyHeader.classList.remove("is-visible");
        }
        if (clearBodyClass && document.body) {
          document.body.classList.remove("detail-scrolled");
        }
      }

      function isDetailCurtainCouplingActiveClient() {
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        if (!modalBackdrop) return false;
        if (!document.getElementById("detailCurtainShell")) return false;
        if (typeof isAnySideMenuOpenClient === "function" && isAnySideMenuOpenClient()) return false;
        if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return false;
        if (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) return false;
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return false;
        if (document.getElementById("customDialogRoot")?.firstElementChild) return false;
        if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return false;
        if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return false;
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl && stageEl.classList.contains("is-trailer-foreground-mode")) return false;
        return true;
      }

      function setDetailCurtainZoneClient(goToBody, opts) {
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const curtainEl = document.getElementById("detailCurtainShell");
        if (!modalBackdrop || !curtainEl) return false;

        const isBounceLock = Boolean(opts && opts.bounceLock);
        const scrollTargetId = (opts && opts.scrollTargetId) ? String(opts.scrollTargetId) : "";
        detailWheelDownAccum = 0;
        detailWheelUpAccum = 0;
        if (detailWheelDecayTimer) {
          clearTimeout(detailWheelDecayTimer);
          detailWheelDecayTimer = null;
        }
        setDetailStageRubberBandOffsetClient(0, 0);
        setDetailBodyRubberBandOffsetClient(0, false);
        const hintBtn = document.getElementById("detailScrollDownHintBtn");
        if (hintBtn) hintBtn.style.transform = "";

        const goingToBody = Boolean(goToBody);
        const zoneChanged = detailCurtainCollapsed !== goingToBody;
        detailCurtainCollapsed = goingToBody;

        if (zoneChanged && typeof triggerTmaHapticClient === "function") {
          triggerTmaHapticClient(isBounceLock ? "heavy" : "medium");
        }

        const nowMs = Date.now();
        const isTvInstantCurtain = Boolean(typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient());
        const animDurMs = isTvInstantCurtain ? 0 : (isBounceLock ? DETAIL_BOUNCE_LOCK_COOLDOWN_MS : 420);
        detailMomentumDrainActive = !isTvInstantCurtain;
        detailMomentumDrainDir = goingToBody ? 1 : -1;
        detailMomentumDrainStartedAt = nowMs;
        detailMomentumDrainMinAbsDy = 0;
        detailLastWheelEventAt = nowMs;
        detailSnapAnimatingUntil = animDurMs > 0 ? (nowMs + animDurMs) : 0;
        detailScrollZeroLockUntil = (isTvInstantCurtain || (goingToBody && scrollTargetId && scrollTargetId !== "detailContentBodyEl"))
          ? 0
          : (nowMs + animDurMs + 40);

        const bodyEl = document.getElementById("detailContentBodyEl");
        if (isBounceLock) {
          detailBounceLockUntil = performance.now() + DETAIL_BOUNCE_LOCK_COOLDOWN_MS;
          if (detailBounceLockTimer) {
            clearTimeout(detailBounceLockTimer);
            detailBounceLockTimer = null;
          }
          curtainEl.classList.add("is-bounce-locked");
          if (bodyEl) bodyEl.classList.add("is-bounce-locked");
          detailBounceLockTimer = setTimeout(() => {
            const liveCurtain = document.getElementById("detailCurtainShell");
            const liveBody = document.getElementById("detailContentBodyEl");
            if (liveCurtain) liveCurtain.classList.remove("is-bounce-locked");
            if (liveBody) liveBody.classList.remove("is-bounce-locked");
            detailBounceLockTimer = null;
          }, DETAIL_BOUNCE_LOCK_COOLDOWN_MS);
        }

        const stickyHeader = document.getElementById("detailStickyMiniHeader");
        if (goingToBody) {
          if (typeof window.flushPendingDetailBodyMountClient === "function") {
            window.flushPendingDetailBodyMountClient();
          }
          ["modalMoreActionsBox", "modalPosterPickerBox", "modalRemapMediaBox", "detailDeliveryPopoverEl"].forEach(panelId => {
            const pEl = document.getElementById(panelId);
            if (pEl && pEl.style.display !== "none") {
              pEl.style.display = "none";
              if (panelId === "modalPosterPickerBox" && typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
              if (panelId === "modalRemapMediaBox" && typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
            }
          });
          const moreBtnReset = document.getElementById("modalMoreActionsBtn");
          if (moreBtnReset && moreBtnReset.getAttribute("aria-expanded") === "true") {
            tpMountSafeTemplateClient(moreBtnReset, '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr');
            moreBtnReset.setAttribute("aria-expanded", "false");
          }
          if (typeof modalDeliveryConfigExpanded !== "undefined" && modalDeliveryConfigExpanded) {
            modalDeliveryConfigExpanded = false;
            if (typeof refreshModalDeliveryTargetUiClient === "function") {
              refreshModalDeliveryTargetUiClient();
            }
          }
          if (detailBgTeaserActiveKey && !detailBgTeaserPaused && !detailBgTeaserEnded) {
            concealAndPauseDetailTrailerClient({ pausedByScroll: true, exitForeground: true });
          }
          if (document.body) {
            document.body.classList.add("detail-scrolled");
          }
          curtainEl.classList.add("is-collapsed");
          if (stickyHeader) {
            stickyHeader._lastVis = true;
            stickyHeader.classList.add("is-visible");
          }
          if (modalBackdrop.scrollTop !== 0) {
            modalBackdrop.scrollTop = 0;
          }
          if (!scrollTargetId || scrollTargetId === "detailContentBodyEl") {
            requestAnimationFrame(() => {
              if (detailCurtainCollapsed && detailScrollZeroLockUntil > 0 && Date.now() < detailScrollZeroLockUntil) {
                const liveBd = document.querySelector("#modalRoot .modal-backdrop");
                if (liveBd && liveBd.scrollTop !== 0) liveBd.scrollTop = 0;
              }
            });
          }
          if (typeof window._triggerDeferredDetailSeasonLoadClient === "function") {
            window._triggerDeferredDetailSeasonLoadClient();
          }
          if ((scrollTargetId === "detailCollectionSectionWrap" || scrollTargetId === "detailSimilarSectionWrap") && typeof window._triggerDetailBelowFoldNowClient === "function") {
            window._triggerDetailBelowFoldNowClient();
          }
          const liveCastTrack = document.getElementById("detailCastTrackEl");
          if (liveCastTrack && typeof hydrateAllLazyCoversInContainerClient === "function") {
            hydrateAllLazyCoversInContainerClient(liveCastTrack, 24);
          }
          if (bodyEl && typeof observeLazyCoversInContainerClient === "function") {
            observeLazyCoversInContainerClient(bodyEl);
          }
          if (scrollTargetId && scrollTargetId !== "detailContentBodyEl") {
            const runScrollToTarget = () => {
              const liveBackdrop = document.querySelector("#modalRoot .modal-backdrop");
              const targetEl = document.getElementById(scrollTargetId);
              if (!liveBackdrop || !targetEl || !detailCurtainCollapsed) return;
              const liveCurtain = document.getElementById("detailCurtainShell");
              const pendingCurtainH = (
                liveCurtain &&
                liveCurtain.classList.contains("is-collapsed") &&
                liveCurtain.offsetHeight > 2
              ) ? Math.max(0, liveCurtain.offsetHeight) : 0;
              const topBarH = (document.getElementById("topUnifiedBar")?.offsetHeight) || 54;
              const miniH = (document.getElementById("detailStickyMiniHeader")?.offsetHeight) || 48;
              const backdropRect = liveBackdrop.getBoundingClientRect();
              const targetRect = targetEl.getBoundingClientRect();
              const offsetTop = Math.max(0, liveBackdrop.scrollTop + (targetRect.top - backdropRect.top) - pendingCurtainH - (topBarH + miniH + 14));
              if (!isTvInstantCurtain && typeof animateContainerScrollTopSmoothClient === "function") {
                animateContainerScrollTopSmoothClient(liveBackdrop, offsetTop, 320);
              } else {
                liveBackdrop.scrollTop = offsetTop;
              }
            };
            if (isTvInstantCurtain) {
              runScrollToTarget();
            } else {
              setTimeout(runScrollToTarget, 60);
            }
          }
        } else {
          if (document.body) {
            document.body.classList.remove("detail-scrolled");
          }
          curtainEl.classList.remove("is-collapsed");
          if (stickyHeader) {
            stickyHeader._lastVis = false;
            stickyHeader.classList.remove("is-visible");
          }
          if (modalBackdrop.scrollTop !== 0) {
            modalBackdrop.scrollTop = 0;
          }
          const modalRoot = document.getElementById("modalRoot");
          if (modalRoot && typeof syncExpandableDescriptionsOverflowClient === "function") {
            requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(modalRoot));
          }
          if (detailBgTeaserActiveKey && detailBgTeaserPausedByScroll && !detailBgTeaserStoppedByUser && !detailBgTeaserEnded) {
            resumeDetailTrailerWithBackdropShieldClient({ restartIfEnded: false });
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (goingToBody && typeof currentSpatialEl !== "undefined" && currentSpatialEl && curtainEl.contains(currentSpatialEl)) {
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            const firstBodyTarget = (bodyEl && bodyEl.querySelector("button:not(:disabled), [tabindex='0'], a.btn, .ep-row, .season-tab-btn, .detail-tab-btn"))
              || (stickyHeader && stickyHeader.querySelector("button:not(:disabled)"))
              || null;
            if (firstBodyTarget) {
              jumpSpatialFocus(firstBodyTarget, false);
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
          } else {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
        return true;
      }

      let detailModalScrollRafPending = false;
      function onDetailModalScrollClient(scrollEl) {
        if (!scrollEl) return;
        const isZeroLocked = !detailCurtainCollapsed || (detailScrollZeroLockUntil > 0 && Date.now() < detailScrollZeroLockUntil);
        if (isZeroLocked && scrollEl.scrollTop > 0) {
          scrollEl.scrollTop = 0;
        }
        if (detailModalScrollRafPending) return;
        detailModalScrollRafPending = true;
        requestAnimationFrame(() => {
          detailModalScrollRafPending = false;
          if (!detailCurtainCollapsed) {
            if (scrollEl.scrollTop > 0) {
              scrollEl.scrollTop = 0;
            }
            if (document.body && document.body.classList.contains("detail-scrolled")) {
              document.body.classList.remove("detail-scrolled");
            }
            return;
          }
          if (detailScrollZeroLockUntil > 0 && Date.now() < detailScrollZeroLockUntil && scrollEl.scrollTop > 0) {
            scrollEl.scrollTop = 0;
          }
          if (document.body && !document.body.classList.contains("detail-scrolled")) {
            document.body.classList.add("detail-scrolled");
          }
          const stickyHeader = document.getElementById("detailStickyMiniHeader");
          if (stickyHeader && !stickyHeader._lastVis) {
            stickyHeader._lastVis = true;
            stickyHeader.classList.add("is-visible");
          }
        });
      }

      // Wow-Effekt #3: Schauspieler- & Regie-Spotlight-Overlay (Mini-Filmografie direkt über der Detailansicht)
      let personSpotlightReqSeq = 0;
      const clientPersonSpotlightInflight = new Map();

      function closePersonSpotlightOverlayClient(ev, opts = null) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        personSpotlightReqSeq++;
        const skipFocusRestore = Boolean(opts && opts.skipFocusRestore);
        const root = document.getElementById("personSpotlightOverlayRoot");
        const spatialWasInSpotlight = Boolean(
          root &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          root.contains(currentSpatialEl)
        );
        if (root) tpClearElClient(root);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const returnEl = window._tpPersonSpotlightReturnEl || null;
        window._tpPersonSpotlightReturnEl = null;
        if (!skipFocusRestore && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          const isReturnUsable = Boolean(
            returnEl &&
            returnEl.isConnected &&
            (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(returnEl))
          );
          if (isReturnUsable) {
            jumpSpatialFocus(returnEl, true);
          } else {
            const modalRoot = document.getElementById("modalRoot");
            const fallbackEl = (modalRoot && modalRoot.firstElementChild)
              ? (modalRoot.querySelector("#detailPrimaryPlayBtn, #detailTrailerBtn, .detail-btn-play-white, .detail-btn-glass") || document.getElementById("topBarBackBtn") || null)
              : (document.getElementById("searchInput") || null);
            if (fallbackEl && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(fallbackEl))) {
              jumpSpatialFocus(fallbackEl, true);
            } else if (spatialWasInSpotlight) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
        } else if (spatialWasInSpotlight) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      let activePersonSpotlightItemsCache = [];
      let activePersonSpotlightFilter = "all";

      function togglePersonSpotlightBioExpandClient() {
        const bioEl = document.getElementById("personSpotlightBioEl");
        const hintEl = document.getElementById("personSpotlightBioHintEl");
        if (!bioEl || !bioEl.classList.contains("is-expandable")) return;
        const expanded = bioEl.classList.toggle("is-expanded");
        bioEl.setAttribute("aria-expanded", expanded ? "true" : "false");
        if (hintEl) {
          hintEl.textContent = expanded ? "▴ Weniger anzeigen" : "▾ Biografie ganz lesen";
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function renderPersonSpotlightGridCardsClient(filterMode = "all") {
        const nextFilter = filterMode || "all";
        const gridEl = document.getElementById("personSpotlightGridEl");
        const countEl = document.getElementById("personSpotlightCountLbl");
        const filterBarEl = document.getElementById("personSpotlightFilterBarEl");
        if (!gridEl) return;
        const allItems = Array.isArray(activePersonSpotlightItemsCache) ? activePersonSpotlightItemsCache : [];
        const renderSig = nextFilter + "|" + allItems.length;
        if (activePersonSpotlightFilter === nextFilter && gridEl.dataset.spotlightRenderSig === renderSig) {
          return;
        }
        activePersonSpotlightFilter = nextFilter;
        gridEl.dataset.spotlightRenderSig = renderSig;
        const prevFocusedInFilterBar = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          filterBarEl &&
          filterBarEl.contains(currentSpatialEl)
        );
        const isSeriesItem = (it) => Boolean(it && (it.media_type === "tv" || it.media_type === "s" || it.type === "s" || it.typeCode === "s"));
        const movieItems = allItems.filter(it => !isSeriesItem(it));
        const seriesItems = allItems.filter(it => isSeriesItem(it));

        if (filterBarEl) {
          if (movieItems.length > 0 && seriesItems.length > 0) {
            filterBarEl.style.display = "inline-flex";
            tpMountSafeTemplateClient(filterBarEl, '<button type="button" class="btn ' + (activePersonSpotlightFilter === 'all' ? 'blue' : '') + '" aria-pressed="' + (activePersonSpotlightFilter === 'all' ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="renderPersonSpotlightGridCardsClient(\\'all\\')">Alle (' + allItems.length + ')</button>' +
              '<button type="button" class="btn ' + (activePersonSpotlightFilter === 'm' ? 'blue' : '') + '" aria-pressed="' + (activePersonSpotlightFilter === 'm' ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="renderPersonSpotlightGridCardsClient(\\'m\\')">🎬 Filme (' + movieItems.length + ')</button>' +
              '<button type="button" class="btn ' + (activePersonSpotlightFilter === 's' ? 'blue' : '') + '" aria-pressed="' + (activePersonSpotlightFilter === 's' ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="renderPersonSpotlightGridCardsClient(\\'s\\')">📺 Serien (' + seriesItems.length + ')</button>');
          } else {
            filterBarEl.style.display = "none";
          }
        }

        const filtered = activePersonSpotlightFilter === "m"
          ? movieItems
          : activePersonSpotlightFilter === "s"
            ? seriesItems
            : allItems;

        if (countEl) {
          countEl.textContent = "(" + filtered.length + ")";
        }

        const allowAutoSpotlightFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();

        if (filtered.length === 0) {
          tpMountSafeTemplateClient(gridEl, '<div style="grid-column:1 / -1;font-size:13px;color:var(--muted);padding:10px 2px">Keine Titel in dieser Kategorie gefunden.</div>');
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (prevFocusedInFilterBar) {
            if (allowAutoSpotlightFocus && filterBarEl && typeof jumpSpatialFocus === "function") {
              const activeFilterBtn = filterBarEl.querySelector("button.btn.blue") || filterBarEl.querySelector("button");
              if (activeFilterBtn) {
                jumpSpatialFocus(activeFilterBtn, false);
              } else {
                const spotRootEmpty = document.getElementById("personSpotlightOverlayRoot");
                const fallbackBtn = spotRootEmpty ? spotRootEmpty.querySelector(".detail-btn-glass, .tp-close-btn") : null;
                if (fallbackBtn) jumpSpatialFocus(fallbackBtn, false);
              }
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
          return;
        }

        const activeDetailTypeCode = state.activeDetails
          ? ((state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m")
          : "";
        const isCompactSpotlight = Boolean(document.body && document.body.getAttribute("data-device") === "tv") || (window.innerWidth || 1024) <= 640;
        tpMountSafeTemplateClient(gridEl, filtered.slice(0, 24).map(it => {
          const tc = isSeriesItem(it) ? "s" : "m";
          const itemTitle = String(it.title || it.name || "Titel").trim();
          const isCur = Boolean(state.activeDetails && String(state.activeDetails.id) === String(it.id) && activeDetailTypeCode === tc);
          const yearStr = String(it.release_date || it.first_air_date || "").slice(0, 4);
          const fbSvg = buildPosterFallbackSvg(itemTitle, tc === "s", yearStr);
          const resolvedP = resolveTmdbImageUrl(typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(it) : (it.poster_path || it.poster || it.poster_url || it.external_poster_url || ""), isCompactSpotlight ? "w185" : "w342");
          const pUrl = resolvedP || fbSvg;
          const voteStr = it.vote_average ? ("★ " + Number(it.vote_average).toFixed(1)) : "";
          const subLine = [yearStr, voteStr, tc === "s" ? "Serie" : "Film"].filter(Boolean).join(" · ");
          const spotCardActionJs = isCur
            ? 'closePersonSpotlightOverlayClient(event);scrollDetailModalToHeroStageTopClient()'
            : ('saveLastClosedDetailItemClient();closePersonSpotlightOverlayClient(null,{skipFocusRestore:true});openDetails(\\'' + tc + '\\',' + Number(it.id) + ')');
          return '<div class="detail-sim-card' + (isCur ? ' is-current-part' : '') + '" role="button" style="width:100%" tabindex="0" onclick="' + spotCardActionJs + '" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();' + spotCardActionJs + ';}">' +
            (isCur ? '<span class="detail-sim-current-badge">Aktuell</span>' : '') +
            '<img class="detail-sim-poster lazy-cover-img is-loaded" src="' + esc(pUrl) + '" width="150" height="225" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="healBrokenCoverImageClient(this,\\'error\\')" data-cover-key="' + esc(tc + "_" + Number(it.id)) + '" data-cover-type="' + tc + '" data-cover-id="' + Number(it.id) + '" data-cover-title="' + esc(itemTitle) + '" data-cover-year="' + esc(yearStr) + '"' + (!resolvedP ? ' data-cover-missing="1"' : '') + ' alt="' + esc(itemTitle) + '" draggable="false" />' +
            '<div class="detail-sim-overlay">' +
              '<div class="detail-sim-title">' + esc(itemTitle) + '</div>' +
              '<div class="detail-sim-sub">' + esc(subLine) + '</div>' +
            '</div>' +
          '</div>';
        }).join(""));
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        unlockCatalogCoversLoadingClient(false);
        observeLazyCoversInContainerClient(gridEl);
        if (allowAutoSpotlightFocus && typeof jumpSpatialFocus === "function") {
          const spotRootNow = document.getElementById("personSpotlightOverlayRoot");
          if (spotRootNow && spotRootNow.firstElementChild) {
            if (prevFocusedInFilterBar && filterBarEl) {
              const activeFilterBtn = filterBarEl.querySelector("button.btn.blue") || filterBarEl.querySelector("button");
              if (activeFilterBtn) {
                jumpSpatialFocus(activeFilterBtn, false);
              } else {
                const firstCardOrBtn = gridEl.querySelector(".detail-sim-card") || spotRootNow.querySelector(".detail-btn-glass, .tp-close-btn");
                if (firstCardOrBtn) jumpSpatialFocus(firstCardOrBtn, false);
              }
            } else {
              const curValidInsideSpot = Boolean(
                typeof currentSpatialEl !== "undefined" &&
                currentSpatialEl &&
                currentSpatialEl.isConnected &&
                spotRootNow.contains(currentSpatialEl)
              );
              if (!curValidInsideSpot) {
                const firstCardOrBtn = gridEl.querySelector(".detail-sim-card") || spotRootNow.querySelector(".detail-btn-glass, .tp-close-btn");
                if (firstCardOrBtn) {
                  jumpSpatialFocus(firstCardOrBtn, false);
                }
              }
            }
          }
        } else if (prevFocusedInFilterBar) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function openPersonFromSpotlightBtn(btn) {
        if (!btn) return;
        const pid = Number(btn.getAttribute("data-pid") || 0);
        const pname = btn.getAttribute("data-pname") || "";
        saveLastClosedDetailItemClient();
        closeDetailModalForViewNavigationClient();
        if (pid > 0) {
          openPersonView(pid, pname);
        } else {
          runSearch(false, pname, "person");
        }
      }

      async function openPersonSpotlightOverlayClient(personId, personName, roleLabel = "", photoUrl = "") {
        const reqSeq = ++personSpotlightReqSeq;
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected && !currentSpatialEl.closest("#personSpotlightOverlayRoot")) {
          window._tpPersonSpotlightReturnEl = currentSpatialEl;
        } else if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest("#personSpotlightOverlayRoot")) {
          window._tpPersonSpotlightReturnEl = document.activeElement;
        }
        let root = document.getElementById("personSpotlightOverlayRoot");
        if (!root) {
          const m = document.getElementById("modalRoot");
          if (!m) {
            if (personId) openPersonView(personId, personName);
            else runSearch(false, personName, "person");
            return;
          }
          root = document.createElement("div");
          root.id = "personSpotlightOverlayRoot";
          m.appendChild(root);
        }
        const cleanName = String(personName || "Person").trim();
        const fbAvatar = buildActorAvatarFallbackSvgClient(cleanName);
        const rawPhotoUrl = String(photoUrl || "").trim();
        const hasRealPhotoUrl = Boolean(rawPhotoUrl && !rawPhotoUrl.startsWith("data:image/"));
        const initialAvatar = hasRealPhotoUrl ? rawPhotoUrl : fbAvatar;
        const subText = roleLabel ? String(roleLabel) : "Schauspiel & Regie";
        activePersonSpotlightItemsCache = [];
        activePersonSpotlightFilter = "all";

        tpMountSafeTemplateClient(root, '<div class="person-spotlight-backdrop" onclick="if(event.target===this)closePersonSpotlightOverlayClient(event)">' +
          '<div class="person-spotlight-card" role="dialog" aria-modal="true" aria-label="' + esc(cleanName) + '">' +
            '<div class="person-spotlight-header">' +
              '<div class="person-spotlight-profile">' +
                '<img id="personSpotlightAvatarEl" class="person-spotlight-avatar" src="' + esc(initialAvatar) + '" data-fallback-avatar="' + esc(fbAvatar) + '" onerror="this.onerror=null;if(this.dataset.fallbackAvatar)this.src=this.dataset.fallbackAvatar;" alt="' + esc(cleanName) + '" decoding="async" referrerpolicy="no-referrer" />' +
                '<div>' +
                  '<h3 class="person-spotlight-name">' + esc(cleanName) + '</h3>' +
                  '<div id="personSpotlightSubEl" class="person-spotlight-sub">' + esc(subText) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="tp-overlay-header-actions">' +
                '<button type="button" class="detail-btn-glass" data-pid="' + Number(personId || 0) + '" data-pname="' + esc(cleanName) + '" onclick="openPersonFromSpotlightBtn(this)">🔍 Im Hauptkatalog öffnen</button>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="closePersonSpotlightOverlayClient(event)" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
            '<div id="personSpotlightBioWrapEl" style="display:none;flex-direction:column;gap:4px">' +
              '<div id="personSpotlightBioEl" class="person-spotlight-bio" tabindex="-1" onclick="togglePersonSpotlightBioExpandClient()" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){if(this.classList.contains(\\'is-expandable\\')){event.preventDefault();event.stopPropagation();togglePersonSpotlightBioExpandClient();}}"></div>' +
              '<button type="button" id="personSpotlightBioHintEl" style="display:none;background:none;border:0;padding:0;font-size:11px;font-weight:800;color:var(--accent);cursor:pointer;align-self:flex-start" onclick="togglePersonSpotlightBioExpandClient()">▾ Biografie ganz lesen</button>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<div class="detail-section-heading" style="font-size:calc(15px * var(--scale-text))">Verfügbare Filme & Serien mit ' + esc(cleanName) + ' <span id="personSpotlightCountLbl" style="color:var(--accent);font-size:13px"></span></div>' +
              '<div id="personSpotlightFilterBarEl" style="display:none;gap:5px;flex-wrap:wrap"></div>' +
            '</div>' +
            '<div id="personSpotlightGridEl" class="person-spotlight-grid">' +
              '<div style="grid-column:1 / -1;font-size:13px;color:var(--muted);padding:12px 2px">⏳ Lade Filmografie aus dem Katalog...</div>' +
            '</div>' +
          '</div>' +
        '</div>');

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          const initSpotlightFocusEl = root.querySelector(".detail-btn-glass, .tp-close-btn");
          if (initSpotlightFocusEl) {
            jumpSpatialFocus(initSpotlightFocusEl, false);
          }
        }

        const buildLocalV1PersonItemsClient = (targetName) => {
          const needle = String(targetName || "").trim().toLowerCase();
          if (!needle || typeof window === "undefined" || !window.TelePortCatalog) return [];
          const getAllFn = typeof window.TelePortCatalog.getAllCatalogItems === "function"
            ? window.TelePortCatalog.getAllCatalogItems.bind(window.TelePortCatalog)
            : (typeof window.TelePortCatalog.getAllLocalCatalogItems === "function"
                ? window.TelePortCatalog.getAllLocalCatalogItems.bind(window.TelePortCatalog)
                : null);
          if (!getAllFn) return [];
          const allRaw = getAllFn() || [];
          if (!Array.isArray(allRaw) || allRaw.length === 0) return [];
          const matches = [];
          for (const ent of allRaw) {
            if (!ent || !ent.tmdb_id) continue;
            const m = (ent.meta && typeof ent.meta === "object") ? ent.meta : {};
            const hayParts = [];
            if (typeof m.casts === "string") hayParts.push(m.casts);
            if (typeof m.directors === "string") hayParts.push(m.directors);
            if (Array.isArray(m.cast)) hayParts.push(m.cast.map(x => (typeof x === "string" ? x : (x?.name || ""))).join(" "));
            if (Array.isArray(m.castList)) hayParts.push(m.castList.map(x => x?.name || "").join(" "));
            if (Array.isArray(m.directorsList)) hayParts.push(m.directorsList.map(x => x?.name || "").join(" "));
            const hay = hayParts.join(" ").toLowerCase();
            if (hay && hay.includes(needle)) {
              const converted = typeof convertTelePortV1CatalogEntryToUiItemClient === "function"
                ? convertTelePortV1CatalogEntryToUiItemClient(ent, 1)
                : null;
              if (converted) matches.push(converted);
            }
          }
          matches.sort((a, b) => (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0));
          const safeMatches = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(matches)
            : matches;
          return safeMatches.slice(0, 24);
        };

        try {
          const isZeroWorkerSpotlight = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );
          const hasLocalTmdbSpotlight = Boolean(
            typeof hasLocalTmdbApiKeyClient === "function" &&
            hasLocalTmdbApiKeyClient() &&
            typeof fetchLocalTmdbPersonCreditsFallbackClient === "function"
          );
          const isOfflineSpotlight = Boolean(
            isZeroWorkerSpotlight ||
            window._tpServerDetailsUnavailable ||
            window._tpLastWorkerOffline ||
            (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient()) ||
            state._v1OnlyDiscoverMode ||
            state._v1OnlySearchMode
          );
          if (isOfflineSpotlight && !hasLocalTmdbSpotlight) {
            if (reqSeq !== personSpotlightReqSeq) return;
            activePersonSpotlightItemsCache = buildLocalV1PersonItemsClient(cleanName);
            renderPersonSpotlightGridCardsClient("all");
            return;
          }
          const vipTag = (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ? "vip:" : "std:";
          const pCacheKey = vipTag + (personId ? ("pid:" + Number(personId)) : ("pname:" + cleanName.toLowerCase()));
          const cachedP = (typeof window._clientPersonSpotlightCache !== "undefined")
            ? window._clientPersonSpotlightCache.get(pCacheKey)
            : null;
          let res = null;
          if (cachedP && (Date.now() - cachedP.ts) < 600000) {
            res = cachedP.data;
          } else {
            let inflightP = clientPersonSpotlightInflight.get(pCacheKey);
            if (!inflightP) {
              const fetchSpotlightTask = async () => {
                if (isOfflineSpotlight && hasLocalTmdbSpotlight) {
                  return await fetchLocalTmdbPersonCreditsFallbackClient(personId, cleanName);
                }
                const url = API_BASE + "/search?" +
                  (personId ? ("personId=" + encodeURIComponent(personId)) : ("scope=person&q=" + encodeURIComponent(cleanName))) +
                  "&bypass=1&sort=pop_desc";
                try {
                  const srvRes = await apiFetchJson(url);
                  if (srvRes && srvRes.ok !== false) return srvRes;
                } catch (_srvSpotErr) {}
                if (hasLocalTmdbSpotlight) {
                  return await fetchLocalTmdbPersonCreditsFallbackClient(personId, cleanName);
                }
                throw new Error("PERSON_SPOTLIGHT_UNAVAILABLE");
              };
              inflightP = fetchSpotlightTask().finally(() => {
                clientPersonSpotlightInflight.delete(pCacheKey);
              });
              clientPersonSpotlightInflight.set(pCacheKey, inflightP);
            }
            res = await inflightP;
            if (res && res.ok !== false) {
              if (!window._clientPersonSpotlightCache) window._clientPersonSpotlightCache = new Map();
              if (window._clientPersonSpotlightCache.size >= 30) {
                const oldestPk = window._clientPersonSpotlightCache.keys().next().value;
                if (oldestPk !== undefined) window._clientPersonSpotlightCache.delete(oldestPk);
              }
              window._clientPersonSpotlightCache.set(pCacheKey, { ts: Date.now(), data: res });
            } else {
              throw new Error("PERSON_SPOTLIGHT_UNAVAILABLE");
            }
          }
          if (reqSeq !== personSpotlightReqSeq) return;
          const gridEl = document.getElementById("personSpotlightGridEl");
          if (!gridEl) return;
          const pInfo = Array.isArray(res?.persons) && res.persons[0] ? res.persons[0] : null;
          if (pInfo) {
            if (pInfo.profile_path && !hasRealPhotoUrl) {
              const resolvedRealAvatar = resolvePosterUrlClient(pInfo.profile_path, "w185", "");
              if (resolvedRealAvatar) {
                const avEl = document.getElementById("personSpotlightAvatarEl");
                if (avEl) {
                  avEl.dataset.coverHealDone = "0";
                  avEl.src = resolvedRealAvatar;
                }
                const castTrackEl = document.getElementById("detailCastTrackEl");
                if (castTrackEl) {
                  castTrackEl.querySelectorAll("img.detail-cast-photo").forEach((cImg) => {
                    const cPid = Number(cImg.getAttribute("data-cast-person-id") || 0);
                    const cAlt = String(cImg.getAttribute("alt") || "").trim().toLowerCase();
                    const curS = String(cImg.getAttribute("src") || "");
                    if ((personId && cPid === Number(personId)) || (cAlt && cAlt === cleanName.toLowerCase())) {
                      if (!curS || curS.startsWith("data:image/")) {
                        cImg.dataset.coverHealDone = "0";
                        cImg.removeAttribute("data-lazy-src");
                        cImg.src = resolvedRealAvatar;
                      }
                    }
                  });
                }
              }
            }
            if (pInfo.biography) {
              const bioWrap = document.getElementById("personSpotlightBioWrapEl");
              const bioEl = document.getElementById("personSpotlightBioEl");
              const bioHint = document.getElementById("personSpotlightBioHintEl");
              if (bioWrap && bioEl) {
                const bioText = String(pInfo.biography || "").trim();
                bioEl.textContent = bioText;
                bioWrap.style.display = "flex";
                const applySpotlightBioExpandable = (expandable) => {
                  bioEl.classList.toggle("is-expandable", Boolean(expandable));
                  if (expandable) {
                    bioEl.setAttribute("tabindex", "0");
                    bioEl.setAttribute("role", "button");
                    bioEl.setAttribute("aria-expanded", bioEl.classList.contains("is-expanded") ? "true" : "false");
                    if (bioHint) bioHint.style.display = "inline-block";
                  } else {
                    bioEl.classList.remove("is-expanded");
                    bioEl.setAttribute("tabindex", "-1");
                    bioEl.removeAttribute("role");
                    bioEl.removeAttribute("aria-expanded");
                    if (bioHint) bioHint.style.display = "none";
                  }
                  if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
                    invalidateSpatialVisibleFocusablesCache();
                  }
                };
                applySpotlightBioExpandable(bioText.length > 180);
                requestAnimationFrame(() => {
                  if (!bioEl.isConnected) return;
                  const overflows = bioEl.scrollHeight > bioEl.clientHeight + 4;
                  if (overflows !== bioEl.classList.contains("is-expandable")) {
                    applySpotlightBioExpandable(overflows);
                  }
                });
              }
            }
            const subParts = [roleLabel, pInfo.birthday ? ("* " + pInfo.birthday.slice(0, 4)) : "", pInfo.place_of_birth || ""].filter(Boolean);
            const subEl = document.getElementById("personSpotlightSubEl");
            if (subEl && subParts.length > 0) subEl.textContent = subParts.join(" · ");
          }
          const rawSpotItems = Array.isArray(res?.items) ? res.items : [];
          activePersonSpotlightItemsCache = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(rawSpotItems)
            : rawSpotItems;
          renderPersonSpotlightGridCardsClient("all");
        } catch (_err) {
          if (reqSeq !== personSpotlightReqSeq) return;
          const localFallback = buildLocalV1PersonItemsClient(cleanName);
          if (localFallback.length > 0) {
            activePersonSpotlightItemsCache = localFallback;
            renderPersonSpotlightGridCardsClient("all");
            return;
          }
          const gridEl = document.getElementById("personSpotlightGridEl");
          if (gridEl) tpMountSafeTemplateClient(gridEl, '<div style="grid-column:1 / -1;font-size:13px;color:var(--muted)">Titel konnten nicht geladen werden.</div>');
        }
      }
