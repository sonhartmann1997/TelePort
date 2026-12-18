      // =========================================================================
      // HAUPTSLIDER INLINE-KINO-TRAILER ENGINE (1:1 wie Detailansicht: Im Hintergrund vorladen, erst beim Tippen einblenden)
      // =========================================================================
      let heroBgTeaserTimer = null;
      let heroBgTeaserRevealTimer = null;
      let heroBgTeaserRevealTargetAt = 0;
      let heroBgTeaserDelayedPauseTimer = null;
      let heroBgTeaserWatchdogTimer = null;
      let heroBgTeaserHandshakeTimer = null;
      let heroBgTeaserStageOpenedAt = 0;
      let heroBgTeaserPlayingStartedAt = 0;
      let heroBgTeaserChromeShieldRequired = true;
      let heroBgTeaserPreloadedParked = false;
      let heroBgTeaserMuted = true;
      let heroBgTeaserUserMuted = false;
      let heroBgTeaserPendingUnmute = false;
      let heroBgTeaserUnmuteRetries = 0;
      let heroBgTeaserUnmuteRetryTimers = [];
      let heroBgTeaserDeferTimer = null;
      let heroBgTeaserIdleHandle = null;
      let heroBgTeaserPaused = false;
      let heroBgTeaserEnded = false;
      let heroBgTeaserStoppedByUser = false;
      let heroBgTeaserIsPlayingConfirmed = false;
      let heroBgTeaserActiveKey = "";
      let heroBgTeaserActiveSlideKey = "";
      let heroBgTeaserCandidates = [];
      let heroBgTeaserCandidatesSlideKey = "";
      let heroBgTeaserRequestSeq = 0;
      let heroBgTeaserCandidateIdx = 0;
      let heroBgTeaserCurTime = 0;
      let heroBgTeaserDuration = 0;
      let heroBgTeaserScrubbing = false;
      let heroBgTeaserLastInfoAt = 0;
      let heroCinemaLiveClockTimer = null;
      let heroCinemaLiveClockLastTickAt = 0;
      let heroCinemaLiveClockPingCount = 0;

      function clearHeroUnmuteRetryTimersClient() {
        if (Array.isArray(heroBgTeaserUnmuteRetryTimers) && heroBgTeaserUnmuteRetryTimers.length) {
          heroBgTeaserUnmuteRetryTimers.forEach(t => clearTimeout(t));
          heroBgTeaserUnmuteRetryTimers = [];
        }
      }

      function enforceHeroForegroundUnmuteClient() {
        clearHeroUnmuteRetryTimersClient();
        heroBgTeaserUserMuted = false;
        heroBgTeaserMuted = false;
        heroBgTeaserPendingUnmute = true;
        heroBgTeaserUnmuteRetries = 0;
        window._heroUnmuteGraceUntil = Date.now() + 3000;
        const applyOnce = () => {
          const st = document.getElementById("heroStageEl");
          if (!st || !st.classList.contains("is-trailer-foreground-mode") || heroBgTeaserUserMuted) return;
          const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
          sendYoutubeHeroTeaserCommandClient("unMute");
          sendYoutubeHeroTeaserCommandClient("setVolume", [targetVol]);
        };
        applyOnce();
        heroBgTeaserUnmuteRetryTimers.push(setTimeout(applyOnce, 240));
        heroBgTeaserUnmuteRetryTimers.push(setTimeout(applyOnce, 680));
      }
      const CINEMA_ICONS_CLIENT = {
        play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.2 5.14v13.72a1 1 0 0 0 1.53.85l10.8-6.86a1 1 0 0 0 0-1.7L9.73 4.29A1 1 0 0 0 8.2 5.14Z"/></svg>',
        pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/></svg>',
        replay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
        restart: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="2.4" height="14" rx="1.2"/><path d="M18.6 5.6a1 1 0 0 0-1.52-.85l-8.4 5.4a1 1 0 0 0 0 1.7l8.4 5.4a1 1 0 0 0 1.52-.85V5.6Z"/></svg>',
        nextClip: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.4 5.6a1 1 0 0 1 1.52-.85l8.4 5.4a1 1 0 0 1 0 1.7l-8.4 5.4a1 1 0 0 1-1.52-.85V5.6Z"/><rect x="16.6" y="5" width="2.4" height="14" rx="1.2"/></svg>',
        stream: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M10 9.2L15.2 12L10 14.8V9.2Z" fill="currentColor" stroke="none"/></svg>',
        info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5"/><circle cx="12" cy="7.6" r="1" fill="currentColor" stroke="none"/></svg>',
        close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
        volHigh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none"/><path d="M15.4 8.6a5 5 0 0 1 0 6.8"/><path d="M18.5 5.8a9 9 0 0 1 0 12.4"/></svg>',
        volLow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none"/><path d="M15.4 8.6a5 5 0 0 1 0 6.8"/></svg>',
        volMute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none"/><path d="M16 9l5 6M21 9l-5 6"/></svg>',
        chevUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
        chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
      };

      const CINEMA_TELEPORT_BRAND_SVG = '<svg viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="14" cy="14" r="11.5" stroke="#38bdf8" stroke-width="2.4" stroke-dasharray="18 5"/><circle cx="14" cy="14" r="7.5" stroke="#818cf8" stroke-width="1.4" stroke-opacity="0.8"/><path d="M11.8 9.8L18.5 14L11.8 18.2V9.8Z" fill="#38bdf8"/></svg>';

      // Einheitliche Cinema-Player-Komponente für Hero-Slider, Detailseite & Instant-Trailer (100% 1:1 Parität)
      function buildCinemaPlayerOverlayHtmlClient(opts = {}) {
        const isHero = opts.mode === "hero";
        const p = isHero ? "hero" : "detail";
        const safeTitle = esc(String(opts.title || "").trim());
        const safeYear = esc(String(opts.year || "").trim());
        const hasVipStreams = Boolean(opts.hasVipStreams);
        const wakeFn = isHero ? "wakeHeroCinemaDockClient()" : "wakeDetailCinemaDockClient()";
        const tapFn = isHero ? "onHeroForegroundStageCatcherTapClient(event)" : "onForegroundStageCatcherTapClient(event)";
        const exitFn = isHero ? "exitHeroForegroundTrailerModeClient(event)" : "exitDetailForegroundTrailerModeClient(event)";
        const playFn = isHero ? "toggleHeroCinemaPlayPauseClient(event)" : "toggleDetailCinemaPlayPauseClient(event)";
        const restartFn = isHero ? "restartHeroCinemaTrailerClient(event)" : "restartDetailCinemaTrailerClient(event)";
        const muteFn = isHero ? "toggleHeroBackgroundTeaserAudioClient(event)" : "toggleDetailBackgroundTeaserAudioClient(event)";
        const volStepUpFn = isHero ? "adjustHeroCinemaVolumeStepClient(10, event)" : "adjustDetailCinemaVolumeStepClient(10, event)";
        const volStepDownFn = isHero ? "adjustHeroCinemaVolumeStepClient(-10, event)" : "adjustDetailCinemaVolumeStepClient(-10, event)";
        const scrubInFn = isHero ? "onHeroCinemaScrubInputClient(this, event)" : "onDetailCinemaScrubInputClient(this, event)";
        const scrubChgFn = isHero ? "onHeroCinemaScrubChangeClient(this, event)" : "onDetailCinemaScrubChangeClient(this, event)";
        const ccFn = isHero ? "toggleHeroCinemaSubtitlesClient(event)" : "toggleDetailCinemaSubtitlesClient(event)";
        const speedFn = isHero ? "cycleHeroCinemaSpeedClient(event)" : "cycleDetailCinemaSpeedClient(event)";
        const nextFn = isHero ? "switchNextHeroTrailerCandidateManualClient(event)" : "switchNextDetailTrailerCandidateManualClient(event)";
        const cancelEndFn = isHero ? "cancelHeroCinemaEndcardCountdownClient(true)" : "cancelDetailCinemaEndcardCountdownClient(true)";
        const secondaryActionFn = isHero
          ? "openHeroDetailsFromCinemaOverlayClient(event)"
          : "triggerDetailStreamFromCinemaOverlayClient(event)";
        const secondaryActionId = isHero ? "heroCinemaPauseDetailsBtn" : "detailCinemaPauseStreamBtn";
        const secondaryLabel = isHero ? "Details & Stream" : (hasVipStreams ? "Stream starten" : "Filminfos ansehen");
        const secondaryIcon = (isHero || hasVipStreams) ? CINEMA_ICONS_CLIENT.stream : CINEMA_ICONS_CLIENT.info;
        const initVol = getSavedTrailerVolumeClient();
        const catcherClass = isHero ? "detail-foreground-stage-catcher hero-foreground-stage-catcher" : "detail-foreground-stage-catcher";
        const dockClass = isHero ? "detail-cinema-player-dock hero-cinema-player-dock" : "detail-cinema-player-dock";

        return '' +
          '<div id="' + p + 'ForegroundStageCatcher" class="' + catcherClass + '" onmousemove="' + wakeFn + '" onclick="' + tapFn + '" title="Einmal tippen: Steuerung / Pause · Doppeltippen links/rechts: ±10s"></div>' +
          '<div id="' + p + 'SeekRippleBadge" class="detail-seek-ripple-badge" aria-live="polite"></div>' +
          '<div id="' + p + 'CinemaTopHud" class="cinema-top-hud" onmousemove="' + wakeFn + '" onclick="event.stopPropagation()">' +
            '<button type="button" id="' + p + 'CinemaTopCloseBtn" class="cinema-top-hud-close" onclick="' + exitFn + '" title="Trailer schließen (Esc)" aria-label="Trailer schließen">' + CINEMA_ICONS_CLIENT.close + '</button>' +
          '</div>' +
          '<div id="' + p + 'CinemaStartShield" class="cinema-start-center-shield" aria-hidden="true"></div>' +
          '<div id="' + p + 'CinemaStartBottomShield" class="cinema-start-bottom-shield" aria-hidden="true"></div>' +
          '<button type="button" id="' + p + 'CinemaCenterPlayBtn" class="cinema-pause-center-btn" onclick="' + playFn + '" title="Trailer fortsetzen (Leertaste)" aria-label="Trailer fortsetzen">' + CINEMA_ICONS_CLIENT.play + '</button>' +
          '<div id="' + p + 'CinemaPauseCurtain" class="cinema-pause-bottom-curtain" onmousemove="' + wakeFn + '" onclick="event.stopPropagation()">' +
            '<div class="cinema-pause-quick-bar">' +
              '<button type="button" id="' + p + 'CinemaPauseResumeBtn" class="cinema-overlay-btn is-primary" onclick="' + playFn + '">' + CINEMA_ICONS_CLIENT.play + '<span>Fortsetzen</span></button>' +
              '<button type="button" id="' + secondaryActionId + '" class="cinema-overlay-btn" onclick="' + secondaryActionFn + '">' + secondaryIcon + '<span>' + secondaryLabel + '</span></button>' +
              '<button type="button" id="' + p + 'CinemaPauseNextBtn" class="cinema-overlay-btn" style="display:none" onclick="' + nextFn + '">' + CINEMA_ICONS_CLIENT.nextClip + '<span>Nächster Clip</span></button>' +
            '</div>' +
          '</div>' +
          '<div id="' + p + 'CinemaEndOverlay" class="cinema-end-overlay" onclick="event.stopPropagation()">' +
            '<div class="cinema-end-kicker">Trailer beendet</div>' +
            '<div id="' + p + 'CinemaEndTitle" class="cinema-end-title">' + safeTitle + '</div>' +
            '<div class="cinema-end-actions" onmouseenter="' + cancelEndFn + '" onclick="' + cancelEndFn + '">' +
              '<button type="button" id="' + p + 'CinemaEndPrimaryBtn" class="cinema-overlay-btn is-primary" onclick="' + secondaryActionFn + '">' + secondaryIcon + '<span>' + secondaryLabel + '</span></button>' +
              '<button type="button" id="' + p + 'CinemaEndReplayBtn" class="cinema-overlay-btn" onclick="' + restartFn + '">' + CINEMA_ICONS_CLIENT.replay + '<span>Nochmal ansehen</span></button>' +
              '<button type="button" id="' + p + 'CinemaEndNextBtn" class="cinema-overlay-btn" style="display:none" onclick="' + nextFn + '">' + CINEMA_ICONS_CLIENT.nextClip + '<span>Nächster Clip</span></button>' +
              '<button type="button" id="' + p + 'CinemaEndCloseBtn" class="cinema-overlay-btn" onclick="' + exitFn + '">' + CINEMA_ICONS_CLIENT.close + '<span>Schließen</span></button>' +
            '</div>' +
          '</div>' +
          '<div id="' + p + 'CinemaBrandWatermark" class="cinema-teleport-watermark" aria-hidden="true">' +
            CINEMA_TELEPORT_BRAND_SVG +
            '<span>Tele<span class="tp-accent">Port</span></span>' +
          '</div>' +
          '<div id="' + p + 'CinemaPlayerDock" class="' + dockClass + '" onmousemove="' + wakeFn + '" ontouchstart="' + wakeFn + '" onclick="event.stopPropagation();' + wakeFn + '">' +
            '<div id="' + p + 'CinemaTimelineWrap" class="cinema-dock-timeline-wrap" onmousemove="onCinemaScrubHoverMoveClient(event,\\'' + p + '\\')" onmouseleave="onCinemaScrubHoverLeaveClient(\\'' + p + '\\')">' +
              '<div id="' + p + 'CinemaScrubTooltip" class="cinema-scrub-tooltip" aria-hidden="true">0:00</div>' +
              '<div class="cinema-scrub-kb-hint" aria-hidden="true">◀ -10s · ▶ +10s</div>' +
              '<input type="range" id="' + p + 'CinemaScrubber" class="cinema-dock-scrubber" min="0" max="120" step="1" value="0" oninput="' + scrubInFn + '" onchange="' + scrubChgFn + '" onclick="event.stopPropagation()" title="Im Trailer vor- oder zurückspulen (← / → oder J / L)" aria-label="Wiedergabeposition" />' +
            '</div>' +
            '<div class="cinema-dock-controls-row">' +
              '<div class="cinema-dock-controls-left">' +
                '<button type="button" id="' + p + 'CinemaPlayBtn" class="cinema-dock-btn" data-icon-state="pause" onclick="' + playFn + '" title="Trailer pausieren / fortsetzen (Leertaste)" aria-label="Abspielen oder Pausieren">' + CINEMA_ICONS_CLIENT.pause + '</button>' +
                '<button type="button" id="' + p + 'CinemaRestartBtn" class="cinema-dock-btn" onclick="' + restartFn + '" title="Trailer von Anfang starten – 0:00 (Taste R)" aria-label="Trailer von Anfang starten">' + CINEMA_ICONS_CLIENT.restart + '</button>' +
                '<div id="' + p + 'CinemaVolGroup" class="cinema-dock-vol-group">' +
                  '<button type="button" id="' + p + 'CinemaMuteBtn" class="cinema-dock-btn" data-icon-state="volHigh" onclick="' + muteFn + '" title="Ton umschalten (Enter / M) · Lautstärke: Pfeil ↑ / ↓" aria-label="Lautstärke und Stummschaltung">' +
                    CINEMA_ICONS_CLIENT.volHigh +
                    '<span id="' + p + 'CinemaVolMiniPct" class="cinema-vol-mini-pct">' + initVol + '%</span>' +
                  '</button>' +
                  '<div id="' + p + 'CinemaVolPopover" class="cinema-vol-popover" role="group" aria-label="Lautstärke regeln" onclick="event.stopPropagation()">' +
                    '<span id="' + p + 'CinemaVolPctLbl" class="cinema-vol-pct-lbl">' + initVol + '%</span>' +
                    '<button type="button" id="' + p + 'CinemaVolUpBtn" class="cinema-vol-step-btn" tabindex="-1" onclick="' + volStepUpFn + '" title="Lauter (+10%, Pfeil ↑)" aria-label="Lautstärke erhöhen">' + CINEMA_ICONS_CLIENT.chevUp + '</button>' +
                    '<div id="' + p + 'CinemaVolMeterHit" class="cinema-vol-meter-hit" onpointerdown="onCinemaVolMeterPointerDownClient(event,\\'' + p + '\\')" title="Lautstärke ziehen oder antippen">' +
                      '<div class="cinema-vol-meter-track">' +
                        '<div id="' + p + 'CinemaVolMeterFill" class="cinema-vol-meter-fill" style="--vol-pct:' + initVol + '%"></div>' +
                        '<div id="' + p + 'CinemaVolMeterThumb" class="cinema-vol-meter-thumb" style="--vol-pct:' + initVol + '%"></div>' +
                      '</div>' +
                    '</div>' +
                    '<button type="button" id="' + p + 'CinemaVolDownBtn" class="cinema-vol-step-btn" tabindex="-1" onclick="' + volStepDownFn + '" title="Leiser (-10%, Pfeil ↓)" aria-label="Lautstärke verringern">' + CINEMA_ICONS_CLIENT.chevDown + '</button>' +
                    '<span class="cinema-vol-kb-hint" aria-hidden="true">↑ / ↓</span>' +
                  '</div>' +
                '</div>' +
                '<span id="' + p + 'CinemaTimeLbl" class="cinema-dock-time">0:00</span>' +
              '</div>' +
              '<div class="cinema-dock-controls-right">' +
                '<button type="button" id="' + p + 'CinemaCcBtn" class="cinema-dock-btn cinema-dock-cc-btn" onclick="' + ccFn + '" title="Untertitel umschalten: Aus / DE / EN (Taste C)">CC</button>' +
                '<button type="button" id="' + p + 'CinemaSpeedBtn" class="cinema-dock-btn cinema-dock-speed-btn" onclick="' + speedFn + '" title="Wiedergabegeschwindigkeit ändern (Taste S)">1×</button>' +
                '<button type="button" id="' + p + 'CinemaNextClipBtn" class="cinema-dock-btn" style="display:none" onclick="' + nextFn + '" title="Nächsten verfügbaren Trailer / Clip abspielen (Taste N)">' + CINEMA_ICONS_CLIENT.nextClip + '<span>1/2</span></button>' +
                '<button type="button" id="' + p + 'CinemaModeBtn" class="cinema-dock-btn is-active-mode" data-mode-state="close" onclick="' + exitFn + '" title="Trailer schließen (Esc)" aria-label="Trailer schließen">' + CINEMA_ICONS_CLIENT.close + '<span>Schließen</span></button>' +
                '<div class="cinema-dock-brand" aria-hidden="true">' +
                  CINEMA_TELEPORT_BRAND_SVG +
                  '<span class="cinema-brand-label">Tele<span class="tp-accent">Port</span></span>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
      }

      const cinemaVolStepPulseTimers = new Map();
      function flashCinemaVolStepBtnClient(prefix, dir) {
        const btnId = prefix + (dir === "up" ? "CinemaVolUpBtn" : "CinemaVolDownBtn");
        const btn = document.getElementById(btnId);
        if (!btn) return;
        const prev = cinemaVolStepPulseTimers.get(btnId);
        if (prev) clearTimeout(prev);
        btn.classList.add("is-step-pulse");
        cinemaVolStepPulseTimers.set(btnId, setTimeout(() => {
          btn.classList.remove("is-step-pulse");
          cinemaVolStepPulseTimers.delete(btnId);
        }, 190));
      }

      function syncCinemaVolPopoverUiClient(prefix, volVal, isMuted) {
        const dispVol = isMuted ? 0 : Math.max(0, Math.min(100, Math.round(Number(volVal) || 0)));
        const pctStr = dispVol + "%";
        const labelStr = (isMuted || dispVol <= 0) ? "Aus" : pctStr;
        const fillEl = document.getElementById(prefix + "CinemaVolMeterFill");
        const thumbEl = document.getElementById(prefix + "CinemaVolMeterThumb");
        const pctLbl = document.getElementById(prefix + "CinemaVolPctLbl");
        const miniPct = document.getElementById(prefix + "CinemaVolMiniPct");
        if (fillEl) fillEl.style.setProperty("--vol-pct", pctStr);
        if (thumbEl) thumbEl.style.setProperty("--vol-pct", pctStr);
        if (pctLbl) pctLbl.textContent = labelStr;
        if (miniPct) miniPct.textContent = labelStr;
      }

      function syncCinemaVolPopoverFocusStateClient(focusedEl) {
        ["hero", "detail"].forEach(p => {
          const vg = document.getElementById(p + "CinemaVolGroup");
          if (!vg) return;
          const isVolFocused = Boolean(
            focusedEl && (
              focusedEl.id === p + "CinemaMuteBtn" ||
              (focusedEl.closest && focusedEl.closest("#" + p + "CinemaVolGroup"))
            )
          );
          vg.classList.toggle("is-vol-popover-open", isVolFocused);
        });
      }

      function applyCinemaVolumeFromMeterClient(prefix, clientY) {
        const hitEl = document.getElementById(prefix + "CinemaVolMeterHit");
        if (!hitEl) return;
        const trackEl = hitEl.querySelector(".cinema-vol-meter-track") || hitEl;
        const rect = trackEl.getBoundingClientRect();
        if (!rect || rect.height <= 0) return;
        const ratio = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
        const rawVol = Math.round((ratio * 100) / 5) * 5;
        const fakeInp = { value: String(rawVol), style: { setProperty: function() {} } };
        if (prefix === "hero" && typeof onHeroCinemaVolumeInputClient === "function") {
          onHeroCinemaVolumeInputClient(fakeInp);
        } else if (prefix === "detail" && typeof onDetailCinemaVolumeInputClient === "function") {
          onDetailCinemaVolumeInputClient(fakeInp);
        }
      }

      function onCinemaVolMeterPointerDownClient(ev, prefix) {
        if (!ev) return;
        if (typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (typeof ev.preventDefault === "function") ev.preventDefault();
        const hitEl = document.getElementById(prefix + "CinemaVolMeterHit");
        if (hitEl && typeof hitEl.setPointerCapture === "function" && ev.pointerId !== undefined) {
          try { hitEl.setPointerCapture(ev.pointerId); } catch (_ce) {}
        }
        applyCinemaVolumeFromMeterClient(prefix, ev.clientY);
        const onMove = (mEv) => {
          applyCinemaVolumeFromMeterClient(prefix, mEv.clientY);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      }

      function onCinemaScrubHoverMoveClient(ev, prefix) {
        const wrap = document.getElementById(prefix + "CinemaTimelineWrap");
        const scrubber = document.getElementById(prefix + "CinemaScrubber");
        const tooltip = document.getElementById(prefix + "CinemaScrubTooltip");
        if (!wrap || !scrubber || !tooltip) return;
        const rect = scrubber.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        const maxSec = Number(scrubber.max) || 0;
        const hoverSec = Math.floor(ratio * maxSec);
        tooltip.textContent = formatHeroTrailerDockTimeClient(hoverSec);
        tooltip.style.setProperty("--tooltip-pct", (ratio * 100).toFixed(2) + "%");
        tooltip.classList.add("is-visible");
      }

      function onCinemaScrubHoverLeaveClient(prefix) {
        const tooltip = document.getElementById(prefix + "CinemaScrubTooltip");
        if (tooltip) tooltip.classList.remove("is-visible");
      }

      function isCinemaDockPointerInteractingClient(prefix) {
        if (document.body && document.body.classList.contains("kb-nav-active")) return false;
        const dock = document.getElementById(prefix + "CinemaPlayerDock");
        if (!dock) return false;
        try {
          if (dock.matches(":hover")) return true;
        } catch (_he) {}
        const vg = document.getElementById(prefix + "CinemaVolGroup");
        try {
          if (vg && vg.matches(":hover")) return true;
        } catch (_he2) {}
        return false;
      }
      let heroBgTeaserCcMode = "off";
      let heroBgTeaserSpeed = 1;
      let heroCinemaZoomMode = "fill";
      let heroFgTapTimer = null;
      let heroFgLastTapAt = 0;
      let heroSeekRippleTimer = null;
      let lastHeroStageTapHandledAt = 0;

      const trailerCandidateMetaCache = new Map();
      let sharedTrailerVolumePref = (function() {
        try {
          const saved = Number(localStorage.getItem("tma_trailer_volume"));
          if (!Number.isNaN(saved) && saved >= 0 && saved <= 100) return Math.round(saved);
        } catch (_e) {}
        return 85;
      })();

      function getSavedTrailerVolumeClient() {
        const parsed = Number(sharedTrailerVolumePref);
        return Math.max(0, Math.min(100, Math.round(Number.isFinite(parsed) ? parsed : 85)));
      }

      let persistTrailerVolumeTimer = null;
      function saveTrailerVolumeClient(val) {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(val))));
        sharedTrailerVolumePref = clamped;
        if (persistTrailerVolumeTimer) clearTimeout(persistTrailerVolumeTimer);
        persistTrailerVolumeTimer = setTimeout(() => {
          persistTrailerVolumeTimer = null;
          const writeVol = () => {
            try { localStorage.setItem("tma_trailer_volume", String(sharedTrailerVolumePref)); } catch (_e) {}
          };
          if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
            window.requestIdleCallback(writeVol, { timeout: 1000 });
          } else {
            writeVol();
          }
        }, 250);
        return clamped;
      }

      function registerTrailerMetaMapClient(trailersInput) {
        if (!trailersInput || typeof trailersInput !== "object") return;
        const putMeta = (kStr, valObj) => {
          if (!kStr) return;
          if (typeof setLruMapEntryClient === "function") {
            setLruMapEntryClient(trailerCandidateMetaCache, kStr, valObj, 150);
            return;
          }
          if (trailerCandidateMetaCache.has(kStr)) {
            trailerCandidateMetaCache.delete(kStr);
          } else if (trailerCandidateMetaCache.size >= 150) {
            const oldestKey = trailerCandidateMetaCache.keys().next().value;
            if (oldestKey !== undefined) trailerCandidateMetaCache.delete(oldestKey);
          }
          trailerCandidateMetaCache.set(kStr, valObj);
        };
        const metaObj = trailersInput.meta && typeof trailersInput.meta === "object" ? trailersInput.meta : null;
        if (metaObj) {
          Object.keys(metaObj).forEach(k => {
            const m = metaObj[k];
            if (k && m && typeof m === "object") {
              putMeta(String(k).trim(), {
                lang: String(m.lang || "").trim().toLowerCase(),
                name: String(m.name || "").trim(),
                type: String(m.type || "Trailer").trim()
              });
            }
          });
        } else if (trailersInput.key && trailersInput.lang) {
          putMeta(String(trailersInput.key).trim(), {
            lang: String(trailersInput.lang || "").trim().toLowerCase(),
            name: "",
            type: "Trailer"
          });
        }
      }

      function getTrailerCandidateMetaClient(ytKey) {
        const k = String(ytKey || "").trim();
        if (!k) return { lang: "", name: "", type: "Trailer" };
        return trailerCandidateMetaCache.get(k) || { lang: "", name: "", type: "Trailer" };
      }

      function shouldAutoEnableSubtitlesForKeyClient(ytKey) {
        const meta = getTrailerCandidateMetaClient(ytKey);
        return meta.lang === "en";
      }

      function getNextTrailerCcModeClient(curMode) {
        if (curMode === "off") return "de";
        if (curMode === "de") return "en";
        return "off";
      }

      function formatTrailerCcButtonMetaClient(ccMode) {
        if (ccMode === "de") {
          return {
            label: "CC DE",
            active: true,
            toast: "Untertitel: Deutsch",
            title: "Untertitel: Deutsch aktiv – Klicken für Englisch (Taste C)"
          };
        }
        if (ccMode === "en") {
          return {
            label: "CC EN",
            active: true,
            toast: "Untertitel: Englisch",
            title: "Untertitel: Englisch aktiv – Klicken zum Ausschalten (Taste C)"
          };
        }
        return {
          label: "CC",
          active: false,
          toast: "Untertitel: Aus",
          title: "Untertitel: Aus – Klicken für Deutsch (Taste C)"
        };
      }

      function getNextTrailerSpeedClient(curRate) {
        const steps = [1, 1.25, 1.5, 0.75];
        const idx = steps.findIndex(r => Math.abs(r - Number(curRate || 1)) < 0.05);
        return steps[(idx + 1) % steps.length];
      }

      function buildTrailerLoadingLabelClient(ytKey, ccMode) {
        const meta = getTrailerCandidateMetaClient(ytKey);
        const langTag = meta.lang === "en" ? "EN" : (meta.lang === "de" ? "DE" : "");
        const subTag = ccMode === "de" ? "UT DE" : (ccMode === "en" ? "UT EN" : "");
        if (langTag && subTag) return "Trailer startet (" + langTag + " · " + subTag + ")…";
        if (langTag) return "Trailer startet (" + langTag + ")…";
        return "Trailer startet…";
      }

      function buildTrailerEmbedUrlClient(cleanKey, startSeconds = 0, ccMode = "off", widgetId = 1) {
        const ccEnabled = ccMode === "de" || ccMode === "en";
        const hlParam = ccMode === "en" ? "en" : "de";
        const ccParams = ccEnabled
          ? ("&cc_load_policy=1&cc_lang_pref=" + encodeURIComponent(ccMode))
          : "&cc_load_policy=0";
        let originParam = "";
        try {
          const orig = (typeof window !== "undefined" && window.location && window.location.origin) ? String(window.location.origin) : "";
          if (orig && (orig.startsWith("https://") || orig.startsWith("http://"))) {
            originParam = "&origin=" + encodeURIComponent(orig);
          }
        } catch (_oe) {}
        const safeWidgetId = Math.max(1, Number(widgetId) || 1);
        return "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(cleanKey) +
          "?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&showinfo=0&rel=0" +
          "&modestbranding=1&iv_load_policy=3" + ccParams + "&autohide=1&playsinline=1&enablejsapi=1" + originParam + "&widgetid=" + safeWidgetId + "&hl=" + hlParam +
          "&start=" + Math.max(0, Math.floor(Number(startSeconds || 0)));
      }

      function getYoutubeEmbedTargetOriginClient(frameEl) {
        try {
          const src = frameEl && (frameEl.getAttribute ? frameEl.getAttribute("src") : frameEl.src);
          if (src) {
            const orig = new URL(String(src)).origin;
            if (orig === "https://www.youtube-nocookie.com" || orig === "https://www.youtube.com") {
              return orig;
            }
          }
        } catch (_e) {}
        return "https://www.youtube-nocookie.com";
      }

      const youtubeSubtitleRetryTimers = new WeakMap();
      let youtubeSubtitleApplySeq = 0;

      function applyYoutubeSubtitlesStateClient(sendCmdFn, ccMode, ytKey = "") {
        if (typeof sendCmdFn !== "function") return;
        const prevTimers = youtubeSubtitleRetryTimers.get(sendCmdFn);
        if (Array.isArray(prevTimers)) {
          prevTimers.forEach(t => clearTimeout(t));
          youtubeSubtitleRetryTimers.delete(sendCmdFn);
        }
        const applySeq = ++youtubeSubtitleApplySeq;
        if (ccMode === "de" || ccMode === "en") {
          const meta = getTrailerCandidateMetaClient(ytKey);
          const isDeTrailer = Boolean(meta && meta.lang === "de");
          const isEnTrailer = Boolean(meta && meta.lang === "en");
          const triggerCaptions = () => {
            if (applySeq !== youtubeSubtitleApplySeq) return;
            sendCmdFn("loadModule", ["captions"]);
            sendCmdFn("setOption", ["captions", "fontSize", 1]);
            if (ccMode === "en") {
              sendCmdFn("setOption", ["captions", "track", { languageCode: "en" }]);
            } else if (isDeTrailer) {
              sendCmdFn("setOption", ["captions", "track", { languageCode: "de" }]);
            } else if (isEnTrailer) {
              sendCmdFn("setOption", ["captions", "track", { languageCode: "en", translationLanguage: { languageCode: "de" } }]);
            } else {
              sendCmdFn("setOption", ["captions", "track", { languageCode: "de" }]);
            }
          };
          triggerCaptions();
          const timers = [
            setTimeout(() => {
              if (applySeq !== youtubeSubtitleApplySeq) return;
              triggerCaptions();
            }, 480),
            setTimeout(() => {
              if (applySeq !== youtubeSubtitleApplySeq) return;
              if (ccMode === "de" && !isDeTrailer && !isEnTrailer) {
                sendCmdFn("loadModule", ["captions"]);
                sendCmdFn("setOption", ["captions", "track", { languageCode: "en", translationLanguage: { languageCode: "de" } }]);
              } else {
                triggerCaptions();
              }
            }, 1180)
          ];
          youtubeSubtitleRetryTimers.set(sendCmdFn, timers);
        } else {
          sendCmdFn("setOption", ["captions", "track", {}]);
          sendCmdFn("setOption", ["cc", "track", {}]);
          sendCmdFn("unloadModule", ["captions"]);
          sendCmdFn("unloadModule", ["cc"]);
        }
      }

      function buildCinemaTopHudMetaTextClient(yearStr, ytKey, ccMode) {
        const parts = [];
        const cleanYear = String(yearStr || "").trim();
        if (cleanYear && cleanYear !== "K.A.") parts.push(cleanYear);
        const meta = getTrailerCandidateMetaClient(ytKey);
        if (meta && meta.lang === "de") parts.push("DE");
        else if (meta && meta.lang === "en") parts.push("EN");
        if (ccMode === "de") parts.push("UT DE");
        else if (ccMode === "en") parts.push("UT EN");
        return parts.join(" · ");
      }

      function formatHeroTrailerDockTimeClient(secInput) {
        const s = Math.max(0, Math.floor(Number(secInput) || 0));
        const mins = Math.floor(s / 60);
        const secs = s % 60;
        return mins + ":" + (secs < 10 ? "0" + secs : secs);
      }

      function setHeroTrailerLoadingBadgeClient(visible, text = "🎬 Trailer startet…") {
        const badge = document.getElementById("heroSeekRippleBadge");
        if (!badge) return;
        if (visible) {
          if (heroSeekRippleTimer) {
            clearTimeout(heroSeekRippleTimer);
            heroSeekRippleTimer = null;
          }
          badge.className = "detail-seek-ripple-badge is-center is-loading-pulse";
          badge.textContent = text;
        } else if (badge.classList.contains("is-loading-pulse")) {
          badge.classList.remove("is-loading-pulse", "is-visible");
        }
      }

      function showHeroSeekRippleBadgeClient(text, zone = "center", opts = null) {
        const badge = document.getElementById("heroSeekRippleBadge");
        if (!badge) return;
        if (heroSeekRippleTimer) {
          clearTimeout(heroSeekRippleTimer);
          heroSeekRippleTimer = null;
        }
        const isHtmlIcon = Boolean(opts && opts.isHtmlIcon);
        const holdMs = Math.max(260, Number(opts && opts.durationMs) || 680);
        badge.className = "detail-seek-ripple-badge is-" + (zone === "left" || zone === "right" ? zone : "center") + (isHtmlIcon ? " is-icon-circle" : "");
        if (isHtmlIcon) {
          badge.replaceChildren(tpSvgNodeFromStaticMarkupClient(text));
        } else {
          badge.textContent = text;
        }
        requestAnimationFrame(() => {
          badge.classList.add("is-visible");
        });
        heroSeekRippleTimer = setTimeout(() => {
          badge.classList.remove("is-visible");
          heroSeekRippleTimer = null;
        }, holdMs);
      }

      function clearHeroBgTeaserTimersClient() {
        if (heroBgTeaserTimer) {
          clearTimeout(heroBgTeaserTimer);
          heroBgTeaserTimer = null;
        }
        if (heroBgTeaserRevealTimer) {
          clearTimeout(heroBgTeaserRevealTimer);
          heroBgTeaserRevealTimer = null;
        }
        heroBgTeaserRevealTargetAt = 0;
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        if (heroBgTeaserWatchdogTimer) {
          clearTimeout(heroBgTeaserWatchdogTimer);
          heroBgTeaserWatchdogTimer = null;
        }
        if (heroBgTeaserHandshakeTimer) {
          clearInterval(heroBgTeaserHandshakeTimer);
          heroBgTeaserHandshakeTimer = null;
        }
        clearHeroBgTeaserDeferHandlesClient();
        stopHeroCinemaLiveClockClient();
        clearHeroUnmuteRetryTimersClient();
      }

      function clearHeroBgTeaserDeferHandlesClient() {
        if (heroBgTeaserDeferTimer) {
          clearTimeout(heroBgTeaserDeferTimer);
          heroBgTeaserDeferTimer = null;
        }
        if (heroBgTeaserIdleHandle !== null) {
          try {
            if (typeof window.cancelIdleCallback === "function") {
              window.cancelIdleCallback(heroBgTeaserIdleHandle);
            }
          } catch (_e) {}
          heroBgTeaserIdleHandle = null;
        }
      }

      function stopHeroCinemaLiveClockClient() {
        if (heroCinemaLiveClockTimer) {
          clearInterval(heroCinemaLiveClockTimer);
          heroCinemaLiveClockTimer = null;
        }
        heroCinemaLiveClockLastTickAt = 0;
        heroCinemaLiveClockPingCount = 0;
      }

      function ensureHeroCinemaLiveClockClient() {
        if (heroCinemaLiveClockTimer) return;
        heroCinemaLiveClockLastTickAt = Date.now();
        heroCinemaLiveClockPingCount = 0;
        heroCinemaLiveClockTimer = setInterval(() => {
          const liveStage = document.getElementById("heroStageEl");
          const isFgLive = Boolean(liveStage && liveStage.classList.contains("is-trailer-foreground-mode"));
          if (!isFgLive || !heroBgTeaserActiveKey || heroBgTeaserPaused || heroBgTeaserEnded) {
            stopHeroCinemaLiveClockClient();
            return;
          }
          if (typeof document !== "undefined" && document.hidden) {
            heroCinemaLiveClockLastTickAt = Date.now();
            return;
          }
          const now = Date.now();
          const dtSec = Math.max(0, Math.min(2.5, (now - (heroCinemaLiveClockLastTickAt || now)) / 1000));
          heroCinemaLiveClockLastTickAt = now;
          if (heroBgTeaserScrubbing) return;
          const infoStale = !heroBgTeaserLastInfoAt || (now - heroBgTeaserLastInfoAt) >= 1100;
          if (infoStale && (heroBgTeaserIsPlayingConfirmed || (heroBgTeaserStageOpenedAt && (now - heroBgTeaserStageOpenedAt) >= 1400))) {
            const spd = Number(heroBgTeaserSpeed || 1) > 0 ? Number(heroBgTeaserSpeed || 1) : 1;
            const nextSec = (Number(heroBgTeaserCurTime) || 0) + (dtSec * spd);
            heroBgTeaserCurTime = heroBgTeaserDuration > 0 ? Math.min(heroBgTeaserDuration, nextSec) : nextSec;
            heroBgTeaserIsPlayingConfirmed = true;
            syncHeroCinemaDockUiClient();
          }
          heroCinemaLiveClockPingCount += 1;
          if ((heroBgTeaserDuration <= 0 || infoStale) && (heroCinemaLiveClockPingCount % 4 === 1)) {
            const frame = document.getElementById("heroBgVideoIframe");
            if (frame && frame.contentWindow) {
              try {
                frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), getYoutubeEmbedTargetOriginClient(frame));
              } catch (_pe) {}
            }
          }
        }, 500);
      }

      function sendYoutubeHeroTeaserCommandClient(funcName, args = []) {
        const frame = document.getElementById("heroBgVideoIframe");
        if (!frame || !frame.contentWindow) return;
        try {
          frame.contentWindow.postMessage(JSON.stringify({
            event: "command",
            func: funcName,
            args: args,
            id: 1,
            channel: "widget"
          }), getYoutubeEmbedTargetOriginClient(frame));
        } catch (_e) {}
      }

      let heroCinemaDockIdleTimer = null;
      let heroCinemaEndcardTimer = null;
      let heroCinemaEndcardSecondsLeft = 0;

      function renderHeroCinemaEndcardCloseBtnLabelClient(secondsLeft) {
        const closeBtn = document.getElementById("heroCinemaEndCloseBtn");
        if (!closeBtn) return;
        const lbl = closeBtn.querySelector("span");
        if (!lbl) return;
        if (secondsLeft > 0) {
          lbl.replaceChildren(
            document.createTextNode("Schließen "),
            tpElClient("span", { "class": "cinema-end-countdown-num", text: "(" + secondsLeft + "s)" })
          );
        } else {
          lbl.textContent = "Schließen";
        }
      }

      function cancelHeroCinemaEndcardCountdownClient(resetLabel = true) {
        if (heroCinemaEndcardTimer) {
          clearInterval(heroCinemaEndcardTimer);
          heroCinemaEndcardTimer = null;
        }
        heroCinemaEndcardSecondsLeft = 0;
        if (resetLabel) {
          renderHeroCinemaEndcardCloseBtnLabelClient(0);
        }
      }

      function startHeroCinemaEndcardCountdownClient() {
        cancelHeroCinemaEndcardCountdownClient(false);
        const stageEl = document.getElementById("heroStageEl");
        if (!stageEl || !stageEl.classList.contains("is-trailer-foreground-mode") || !heroBgTeaserEnded) return;
        heroCinemaEndcardSecondsLeft = 20;
        renderHeroCinemaEndcardCloseBtnLabelClient(heroCinemaEndcardSecondsLeft);
        heroCinemaEndcardTimer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          const liveStage = document.getElementById("heroStageEl");
          if (!liveStage || !liveStage.classList.contains("is-trailer-foreground-mode") || !heroBgTeaserEnded) {
            cancelHeroCinemaEndcardCountdownClient(true);
            return;
          }
          heroCinemaEndcardSecondsLeft -= 1;
          if (heroCinemaEndcardSecondsLeft <= 0) {
            cancelHeroCinemaEndcardCountdownClient(true);
            exitHeroForegroundTrailerModeClient();
            return;
          }
          renderHeroCinemaEndcardCloseBtnLabelClient(heroCinemaEndcardSecondsLeft);
        }, 1000);
      }

      function wakeHeroCinemaDockClient() {
        const dock = document.getElementById("heroCinemaPlayerDock");
        const topHud = document.getElementById("heroCinemaTopHud");
        const catcher = document.getElementById("heroForegroundStageCatcher");
        const stageEl = document.getElementById("heroStageEl");
        if (dock) dock.classList.remove("is-idle-hidden");
        if (topHud) topHud.classList.remove("is-idle-hidden");
        if (catcher) catcher.classList.remove("is-cursor-idle");
        if (stageEl) stageEl.classList.remove("is-cinema-controls-idle");
        if (heroCinemaDockIdleTimer) {
          clearTimeout(heroCinemaDockIdleTimer);
          heroCinemaDockIdleTimer = null;
        }
        const isForeground = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        if (!isForeground || heroBgTeaserPaused || heroBgTeaserEnded || heroBgTeaserScrubbing) {
          return;
        }
        const idleDelayMs = (document.body && document.body.classList.contains("kb-nav-active")) ? 3600 : 2800;
        heroCinemaDockIdleTimer = setTimeout(() => {
          heroCinemaDockIdleTimer = null;
          const liveDock = document.getElementById("heroCinemaPlayerDock");
          const liveTopHud = document.getElementById("heroCinemaTopHud");
          const liveStage = document.getElementById("heroStageEl");
          const liveCatcher = document.getElementById("heroForegroundStageCatcher");
          if (!liveDock || !liveStage || !liveStage.classList.contains("is-trailer-foreground-mode")) return;
          if (heroBgTeaserPaused || heroBgTeaserEnded || heroBgTeaserScrubbing) return;
          if (isCinemaDockPointerInteractingClient("hero")) {
            wakeHeroCinemaDockClient();
            return;
          }
          liveDock.classList.add("is-idle-hidden");
          if (liveTopHud) liveTopHud.classList.add("is-idle-hidden");
          if (liveCatcher) liveCatcher.classList.add("is-cursor-idle");
          liveStage.classList.add("is-cinema-controls-idle");
          syncCinemaVolPopoverFocusStateClient(null);
        }, idleDelayMs);
      }

      function syncHeroCinemaDockUiClient() {
        const dock = document.getElementById("heroCinemaPlayerDock");
        if (!dock) return;
        const topHud = document.getElementById("heroCinemaTopHud");
        const stageEl = document.getElementById("heroStageEl");
        const isForeground = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        const hasVideoControls = Boolean(heroBgTeaserActiveKey || heroBgTeaserIsPlayingConfirmed);
        const ccActive = heroBgTeaserCcMode === "de" || heroBgTeaserCcMode === "en";
        if (stageEl) {
          stageEl.classList.toggle("is-cc-safe-framing", ccActive);
          stageEl.classList.toggle("is-cinema-paused", Boolean(isForeground && heroBgTeaserPaused && !heroBgTeaserEnded && hasVideoControls));
          stageEl.classList.toggle("is-cinema-ended", Boolean(isForeground && heroBgTeaserEnded && hasVideoControls));
          if (!isForeground || heroBgTeaserPaused || heroBgTeaserEnded || (heroBgTeaserIsPlayingConfirmed && !heroBgTeaserChromeShieldRequired && !heroBgTeaserRevealTimer && !heroBgTeaserScrubbing)) {
            stageEl.classList.remove("is-cinema-starting");
          }
          if (!isForeground || !heroBgTeaserEnded) {
            cancelHeroCinemaEndcardCountdownClient(true);
          }
        }
        dock.classList.toggle("is-ready", Boolean(isForeground));
        if (!isForeground || heroBgTeaserPaused || heroBgTeaserEnded) {
          dock.classList.remove("is-idle-hidden");
          if (topHud) topHud.classList.remove("is-idle-hidden");
          if (stageEl) stageEl.classList.remove("is-cinema-controls-idle");
          const catcher = document.getElementById("heroForegroundStageCatcher");
          if (catcher) catcher.classList.remove("is-cursor-idle");
        }
        if (typeof window.syncNativeKeepScreenOnClient === "function") {
          window.syncNativeKeepScreenOnClient();
        }

        const curHero = (state && Array.isArray(state.heroSlides)) ? (state.heroSlides[state.heroIndex] || state.heroSlides[0]) : null;
        const heroTitle = curHero ? String(curHero.title || curHero.name || "").trim() : "";
        const heroYear = curHero ? String(curHero.release_date || curHero.first_air_date || "").slice(0, 4) : "";
        const topTitleEl = document.getElementById("heroCinemaTopTitle");
        if (topTitleEl && heroTitle) topTitleEl.textContent = heroTitle;
        const topMetaEl = document.getElementById("heroCinemaTopMeta");
        if (topMetaEl) {
          topMetaEl.textContent = buildCinemaTopHudMetaTextClient(heroYear, heroBgTeaserActiveKey, heroBgTeaserCcMode);
        }
        const endTitleEl = document.getElementById("heroCinemaEndTitle");
        if (endTitleEl && heroTitle) endTitleEl.textContent = heroTitle;

        const playBtn = document.getElementById("heroCinemaPlayBtn");
        if (playBtn) {
          playBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const nextPlayKey = heroBgTeaserEnded ? "replay" : (heroBgTeaserPaused ? "play" : "pause");
          if (playBtn.getAttribute("data-icon-state") !== nextPlayKey) {
            playBtn.setAttribute("data-icon-state", nextPlayKey);
            playBtn.replaceChildren(tpSvgNodeFromStaticMarkupClient(CINEMA_ICONS_CLIENT[nextPlayKey]));
          }
          if (heroBgTeaserEnded) {
            playBtn.title = "Trailer erneut abspielen";
          } else {
            playBtn.title = heroBgTeaserPaused ? "Trailer fortsetzen (Leertaste)" : "Trailer pausieren (Leertaste)";
          }
        }
        const restartBtn = document.getElementById("heroCinemaRestartBtn");
        if (restartBtn) {
          restartBtn.style.display = hasVideoControls ? "inline-flex" : "none";
        }
        const muteBtn = document.getElementById("heroCinemaMuteBtn");
        const curVol = getSavedTrailerVolumeClient();
        if (muteBtn) {
          muteBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const nextVolKey = (heroBgTeaserMuted || curVol <= 0) ? "volMute" : (curVol < 45 ? "volLow" : "volHigh");
          if (muteBtn.getAttribute("data-icon-state") !== nextVolKey) {
            muteBtn.setAttribute("data-icon-state", nextVolKey);
            const miniPctVal = (heroBgTeaserMuted || curVol <= 0) ? "Aus" : (curVol + "%");
            muteBtn.replaceChildren(
              tpSvgNodeFromStaticMarkupClient(CINEMA_ICONS_CLIENT[nextVolKey]),
              tpElClient("span", { id: "heroCinemaVolMiniPct", "class": "cinema-vol-mini-pct", text: miniPctVal })
            );
          }
          muteBtn.title = heroBgTeaserMuted
            ? "Ton einschalten (Enter / M) · Lautstärke: Pfeil ↑ / ↓"
            : ("Ton stummschalten (Enter / M) · Lautstärke: " + curVol + "% (Pfeil ↑ / ↓)");
        }
        const volGroup = document.getElementById("heroCinemaVolGroup");
        if (volGroup) {
          volGroup.style.display = hasVideoControls ? "inline-flex" : "none";
        }
        syncCinemaVolPopoverUiClient("hero", curVol, heroBgTeaserMuted);
        const timelineWrap = document.getElementById("heroCinemaTimelineWrap");
        if (timelineWrap) {
          timelineWrap.style.display = hasVideoControls ? "flex" : "none";
        }
        const ccBtn = document.getElementById("heroCinemaCcBtn");
        if (ccBtn) {
          ccBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const ccMeta = formatTrailerCcButtonMetaClient(heroBgTeaserCcMode);
          ccBtn.textContent = ccMeta.label;
          ccBtn.classList.toggle("is-cc-active", ccMeta.active);
          ccBtn.title = ccMeta.title;
        }
        const speedBtn = document.getElementById("heroCinemaSpeedBtn");
        if (speedBtn) {
          speedBtn.style.display = hasVideoControls ? "inline-flex" : "none";
          const spd = Number(heroBgTeaserSpeed || 1);
          speedBtn.textContent = spd + "×";
          speedBtn.classList.toggle("is-speed-active", Math.abs(spd - 1) > 0.05);
          speedBtn.title = "Wiedergabegeschwindigkeit (" + spd + "×) ändern (Taste S)";
        }
        const totalClips = Array.isArray(heroBgTeaserCandidates) ? heroBgTeaserCandidates.length : 0;
        const nextClipBtn = document.getElementById("heroCinemaNextClipBtn");
        if (nextClipBtn) {
          if (totalClips > 1 && hasVideoControls) {
            nextClipBtn.style.display = "inline-flex";
            const clipLabel = ((heroBgTeaserCandidateIdx % totalClips) + 1) + "/" + totalClips;
            if (nextClipBtn.getAttribute("data-clip-label") !== clipLabel) {
              nextClipBtn.setAttribute("data-clip-label", clipLabel);
              nextClipBtn.replaceChildren(
                tpSvgNodeFromStaticMarkupClient(CINEMA_ICONS_CLIENT.nextClip),
                tpElClient("span", { text: clipLabel })
              );
            }
            const curMeta = getTrailerCandidateMetaClient(heroBgTeaserActiveKey);
            const metaNote = (curMeta.lang ? curMeta.lang.toUpperCase() : "") + (curMeta.name ? (" · " + curMeta.name) : "");
            nextClipBtn.title = "Nächsten Trailer / Clip abspielen (Taste N)" + (metaNote ? (" – Aktuell: " + metaNote) : "");
          } else {
            nextClipBtn.style.display = "none";
          }
        }
        const pauseNextBtn = document.getElementById("heroCinemaPauseNextBtn");
        if (pauseNextBtn) pauseNextBtn.style.display = (totalClips > 1 && hasVideoControls) ? "inline-flex" : "none";
        const endNextBtn = document.getElementById("heroCinemaEndNextBtn");
        if (endNextBtn) endNextBtn.style.display = (totalClips > 1 && hasVideoControls) ? "inline-flex" : "none";

        const modeBtn = document.getElementById("heroCinemaModeBtn");
        if (modeBtn) {
          modeBtn.classList.toggle("is-active-mode", isForeground);
          const nextModeKey = isForeground ? "close" : "open";
          if (modeBtn.getAttribute("data-mode-state") !== nextModeKey) {
            modeBtn.setAttribute("data-mode-state", nextModeKey);
            if (isForeground) {
              modeBtn.replaceChildren(
                tpSvgNodeFromStaticMarkupClient(CINEMA_ICONS_CLIENT.close),
                tpElClient("span", { text: "Schließen" })
              );
            } else {
              modeBtn.replaceChildren(tpElClient("span", { text: "⛶ Kino" }));
            }
          }
          modeBtn.title = isForeground ? "Trailer beenden & Slider-Infos wieder einblenden (Esc)" : "Alle Elemente ausblenden & Trailer in den Vordergrund holen";
        }
        const timeLbl = document.getElementById("heroCinemaTimeLbl");
        if (timeLbl) {
          if (heroBgTeaserDuration > 0) {
            timeLbl.textContent = formatHeroTrailerDockTimeClient(heroBgTeaserCurTime) + " / " + formatHeroTrailerDockTimeClient(heroBgTeaserDuration);
          } else {
            const safeCur = heroBgTeaserIsPlayingConfirmed ? heroBgTeaserCurTime : 0;
            timeLbl.textContent = formatHeroTrailerDockTimeClient(safeCur);
          }
        }
        const scrubber = document.getElementById("heroCinemaScrubber");
        if (scrubber) {
          const maxDur = heroBgTeaserDuration > 0 ? Math.floor(heroBgTeaserDuration) : 120;
          if (!heroBgTeaserScrubbing) {
            scrubber.max = String(maxDur);
            scrubber.value = String(Math.min(maxDur, Math.floor(heroBgTeaserCurTime || 0)));
          }
          const pct = maxDur > 0 ? Math.max(0, Math.min(100, ((Number(scrubber.value) || heroBgTeaserCurTime || 0) / maxDur) * 100)) : 0;
          scrubber.style.setProperty("--scrub-pct", pct.toFixed(1) + "%");
        }
      }

      function scheduleHeroRevealAfterYoutubeChromeHidesClient(holdMs = 1550, forceReset = false) {
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        const safeHoldMs = Math.max(350, Number(holdMs) || 1550);
        const now = Date.now();
        const proposedTargetAt = now + safeHoldMs;
        const stageEl = document.getElementById("heroStageEl");
        const isFgNow = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));

        if (heroBgTeaserRevealTimer && !forceReset && heroBgTeaserRevealTargetAt > now) {
          if (proposedTargetAt >= heroBgTeaserRevealTargetAt - 80) {
            if (isFgNow && stageEl) {
              stageEl.classList.add("is-cinema-starting");
            }
            return;
          }
          clearTimeout(heroBgTeaserRevealTimer);
          heroBgTeaserRevealTimer = null;
        } else if (heroBgTeaserRevealTimer) {
          clearTimeout(heroBgTeaserRevealTimer);
          heroBgTeaserRevealTimer = null;
        }

        heroBgTeaserChromeShieldRequired = true;
        heroBgTeaserRevealTargetAt = proposedTargetAt;
        const layer = document.getElementById("heroBgVideoLayer");
        if (isFgNow) {
          // Kein Vollbild-Backcover im Vordergrund: Video sofort zeigen, nur gezielte Start-Ersatzoverlays über YouTube-Center/Leisten!
          if (layer) {
            layer.classList.remove("is-concealing");
            layer.classList.add("is-playing");
          }
          if (stageEl) stageEl.classList.add("is-cinema-starting");
          setHeroTrailerLoadingBadgeClient(false);
        } else if (layer) {
          layer.classList.remove("is-playing");
        }

        heroBgTeaserRevealTimer = setTimeout(() => {
          heroBgTeaserRevealTimer = null;
          heroBgTeaserRevealTargetAt = 0;
          const liveLayer = document.getElementById("heroBgVideoLayer");
          const liveStage = document.getElementById("heroStageEl");
          const isFg = Boolean(liveStage && liveStage.classList.contains("is-trailer-foreground-mode"));
          if (
            liveLayer &&
            !heroBgTeaserPaused &&
            !heroBgTeaserEnded &&
            !heroBgTeaserStoppedByUser
          ) {
            const elapsedSinceMount = Date.now() - (heroBgTeaserStageOpenedAt || Date.now());
            if (heroBgTeaserIsPlayingConfirmed || (isFg && elapsedSinceMount >= 1500)) {
              heroBgTeaserIsPlayingConfirmed = true;
              // Im Hintergrund vorladen, aber erst beim Tippen einblenden:
              if (!isFg) {
                heroBgTeaserPreloadedParked = true;
                heroBgTeaserPaused = true;
                heroBgTeaserChromeShieldRequired = true;
                liveLayer.classList.remove("is-playing", "is-concealing");
                if (liveStage) liveStage.classList.remove("is-cinema-starting");
                setHeroTrailerLoadingBadgeClient(false);
                sendYoutubeHeroTeaserCommandClient("pauseVideo");
                syncHeroCinemaDockUiClient();
                return;
              }
              heroBgTeaserPreloadedParked = false;
              heroBgTeaserChromeShieldRequired = false;
              liveLayer.classList.remove("is-concealing");
              liveLayer.classList.add("is-playing");
              if (liveStage) liveStage.classList.remove("is-cinema-starting");
              setHeroTrailerLoadingBadgeClient(false);
              if (heroBgTeaserPendingUnmute || !heroBgTeaserMuted) {
                heroBgTeaserPendingUnmute = false;
                heroBgTeaserMuted = false;
                sendYoutubeHeroTeaserCommandClient("unMute");
                sendYoutubeHeroTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
              }
              applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
              if (heroBgTeaserSpeed !== 1) {
                sendYoutubeHeroTeaserCommandClient("setPlaybackRate", [heroBgTeaserSpeed]);
              }
              ensureHeroCinemaLiveClockClient();
              wakeHeroCinemaDockClient();
            } else {
              sendYoutubeHeroTeaserCommandClient("playVideo");
              scheduleHeroRevealAfterYoutubeChromeHidesClient(750, true);
              return;
            }
          } else {
            if (liveStage) liveStage.classList.remove("is-cinema-starting");
            setHeroTrailerLoadingBadgeClient(false);
          }
          syncHeroCinemaDockUiClient();
        }, safeHoldMs);
      }

      function concealAndPauseHeroTrailerClient(opts = {}) {
        if (heroBgTeaserRevealTimer) {
          clearTimeout(heroBgTeaserRevealTimer);
          heroBgTeaserRevealTimer = null;
        }
        heroBgTeaserRevealTargetAt = 0;
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        stopHeroCinemaLiveClockClient();
        setHeroTrailerLoadingBadgeClient(false);
        heroBgTeaserPaused = true;
        heroBgTeaserChromeShieldRequired = true;
        if (typeof opts.stoppedByUser === "boolean") {
          heroBgTeaserStoppedByUser = opts.stoppedByUser;
        }
        if (typeof opts.ended === "boolean") {
          heroBgTeaserEnded = opts.ended;
        }
        const stageEl = document.getElementById("heroStageEl");
        if (stageEl) {
          stageEl.classList.remove("is-cinema-starting");
          if (opts.exitForeground) {
            stageEl.classList.remove("is-trailer-foreground-mode");
          }
        }
        const layer = document.getElementById("heroBgVideoLayer");
        if (layer) {
          layer.classList.add("is-concealing");
          layer.classList.remove("is-playing");
        }
        syncHeroCinemaDockUiClient();
        const pauseDelayMs = typeof opts.pauseDelayMs === "number" ? opts.pauseDelayMs : 220;
        heroBgTeaserDelayedPauseTimer = setTimeout(() => {
          heroBgTeaserDelayedPauseTimer = null;
          const liveLayer = document.getElementById("heroBgVideoLayer");
          if (liveLayer) {
            liveLayer.classList.remove("is-concealing");
          }
          if (heroBgTeaserPaused || heroBgTeaserEnded) {
            sendYoutubeHeroTeaserCommandClient("pauseVideo");
          }
        }, pauseDelayMs);
      }

      function resumeHeroTrailerWithBackdropShieldClient(opts = {}) {
        const wasPendingPauseOnly = Boolean(heroBgTeaserDelayedPauseTimer && !heroBgTeaserEnded);
        const wasPreloadedParked = heroBgTeaserPreloadedParked;
        heroBgTeaserPreloadedParked = false;
        if (typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        heroBgTeaserPaused = false;
        heroBgTeaserStoppedByUser = false;
        const stageElForResume = document.getElementById("heroStageEl");
        const layer = document.getElementById("heroBgVideoLayer");
        if (layer) {
          layer.classList.remove("is-concealing");
        }
        if (heroBgTeaserEnded && opts.restartIfEnded !== false) {
          heroBgTeaserEnded = false;
          heroBgTeaserCurTime = 0;
          heroBgTeaserChromeShieldRequired = false;
          if (stageElForResume) stageElForResume.classList.remove("is-cinema-starting");
          setHeroTrailerLoadingBadgeClient(false);
          if (layer) layer.classList.add("is-playing");
          sendYoutubeHeroTeaserCommandClient("seekTo", [0, true]);
          sendYoutubeHeroTeaserCommandClient("playVideo");
          if (heroBgTeaserPendingUnmute || !heroBgTeaserMuted) {
            const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
            sendYoutubeHeroTeaserCommandClient("unMute");
            sendYoutubeHeroTeaserCommandClient("setVolume", [targetVol]);
          }
          applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
          ensureHeroCinemaLiveClockClient();
          wakeHeroCinemaDockClient();
          syncHeroCinemaDockUiClient();
          return;
        }
        if ((wasPendingPauseOnly || (layer && layer.classList.contains("is-playing"))) && heroBgTeaserIsPlayingConfirmed && !wasPreloadedParked) {
          heroBgTeaserChromeShieldRequired = false;
          if (stageElForResume) stageElForResume.classList.remove("is-cinema-starting");
          setHeroTrailerLoadingBadgeClient(false);
          if (layer) layer.classList.add("is-playing");
          sendYoutubeHeroTeaserCommandClient("playVideo");
          if (heroBgTeaserPendingUnmute || !heroBgTeaserMuted) {
            const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
            sendYoutubeHeroTeaserCommandClient("unMute");
            sendYoutubeHeroTeaserCommandClient("setVolume", [targetVol]);
          }
          applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
          ensureHeroCinemaLiveClockClient();
          wakeHeroCinemaDockClient();
          syncHeroCinemaDockUiClient();
          return;
        }
        heroBgTeaserChromeShieldRequired = true;
        const isFgResume = Boolean(stageElForResume && stageElForResume.classList.contains("is-trailer-foreground-mode"));
        if (layer) {
          if (isFgResume) layer.classList.add("is-playing");
          else layer.classList.remove("is-playing");
        }
        if (wasPreloadedParked && heroBgTeaserCurTime <= 6) {
          heroBgTeaserCurTime = 0;
          sendYoutubeHeroTeaserCommandClient("seekTo", [0, true]);
        }
        sendYoutubeHeroTeaserCommandClient("playVideo");
        if (heroBgTeaserPendingUnmute || !heroBgTeaserMuted) {
          const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
          sendYoutubeHeroTeaserCommandClient("unMute");
          sendYoutubeHeroTeaserCommandClient("setVolume", [targetVol]);
        }
        applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
        scheduleHeroRevealAfterYoutubeChromeHidesClient(wasPreloadedParked ? 1850 : 1250, true);
        if (isFgResume) ensureHeroCinemaLiveClockClient();
        syncHeroCinemaDockUiClient();
      }

      function stopHeroBackgroundVideoTeaserClient() {
        heroBgTeaserRequestSeq += 1;
        clearHeroBgTeaserTimersClient();
        if (typeof heroBannerInitTeaserTimer !== "undefined" && heroBannerInitTeaserTimer) {
          clearTimeout(heroBannerInitTeaserTimer);
          heroBannerInitTeaserTimer = null;
        }
        if (typeof heroBannerInitAmbiTimer !== "undefined" && heroBannerInitAmbiTimer) {
          clearTimeout(heroBannerInitAmbiTimer);
          heroBannerInitAmbiTimer = null;
        }
        cancelHeroCinemaEndcardCountdownClient(true);
        if (heroCinemaDockIdleTimer) {
          clearTimeout(heroCinemaDockIdleTimer);
          heroCinemaDockIdleTimer = null;
        }
        if (heroSeekRippleTimer) {
          clearTimeout(heroSeekRippleTimer);
          heroSeekRippleTimer = null;
        }
        setHeroTrailerLoadingBadgeClient(false);
        const heroRippleEl = document.getElementById("heroSeekRippleBadge");
        if (heroRippleEl) {
          heroRippleEl.classList.remove("visible", "is-visible", "is-left", "is-right", "is-center", "is-loading-pulse");
        }
        if (heroFgTapTimer) {
          clearTimeout(heroFgTapTimer);
          heroFgTapTimer = null;
        }
        if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
          syncCinemaVolPopoverFocusStateClient(null);
        }
        heroBgTeaserActiveKey = "";
        heroBgTeaserActiveSlideKey = "";
        heroBgTeaserCandidates = [];
        heroBgTeaserCandidatesSlideKey = "";
        heroBgTeaserCandidateIdx = 0;
        heroBgTeaserIsPlayingConfirmed = false;
        heroBgTeaserPreloadedParked = false;
        heroBgTeaserChromeShieldRequired = true;
        heroBgTeaserPendingUnmute = false;
        heroBgTeaserPlayingStartedAt = 0;
        heroBgTeaserPaused = false;
        heroBgTeaserEnded = false;
        heroBgTeaserCurTime = 0;
        heroBgTeaserDuration = 0;
        heroBgTeaserLastInfoAt = 0;
        const stageEl = document.getElementById("heroStageEl");
        if (stageEl) {
          stageEl.classList.remove("is-trailer-foreground-mode", "is-cinema-starting", "is-cinema-paused", "is-cinema-ended", "is-cc-safe-framing", "is-cinema-controls-idle");
        }
        const layer = document.getElementById("heroBgVideoLayer");
        if (layer) {
          layer.classList.remove("is-playing", "is-concealing");
          tpClearElClient(layer);
        }
        const dock = document.getElementById("heroCinemaPlayerDock");
        if (dock) {
          dock.classList.remove("is-ready", "is-idle-hidden");
        }
        const topHud = document.getElementById("heroCinemaTopHud");
        if (topHud) {
          topHud.classList.remove("is-idle-hidden");
        }
        const catcher = document.getElementById("heroForegroundStageCatcher");
        if (catcher) {
          catcher.classList.remove("is-cursor-idle");
        }
        if (typeof window.syncNativeKeepScreenOnClient === "function") {
          window.syncNativeKeepScreenOnClient();
        }
      }

      function onHeroBgYoutubeIframeLoadClient() {
        if (heroBgTeaserHandshakeTimer) {
          clearInterval(heroBgTeaserHandshakeTimer);
          heroBgTeaserHandshakeTimer = null;
        }
        let ticks = 0;
        const sendHandshake = () => {
          if (!heroBgTeaserActiveKey) {
            if (heroBgTeaserHandshakeTimer) {
              clearInterval(heroBgTeaserHandshakeTimer);
              heroBgTeaserHandshakeTimer = null;
            }
            return;
          }
          if (typeof document !== "undefined" && document.hidden) return;
          const frame = document.getElementById("heroBgVideoIframe");
          if (!frame || !frame.contentWindow) {
            if (heroBgTeaserHandshakeTimer) {
              clearInterval(heroBgTeaserHandshakeTimer);
              heroBgTeaserHandshakeTimer = null;
            }
            return;
          }
          try {
            const ytOrigin = getYoutubeEmbedTargetOriginClient(frame);
            frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onApiChange"], id: 1, channel: "widget" }), ytOrigin);
            frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"], id: 1, channel: "widget" }), ytOrigin);
            if (!heroBgTeaserPaused && !heroBgTeaserEnded && !heroBgTeaserStoppedByUser) {
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [], id: 1, channel: "widget" }), ytOrigin);
            }
            if (heroBgTeaserPendingUnmute || !heroBgTeaserMuted) {
              const targetVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "unMute", args: [], id: 1, channel: "widget" }), ytOrigin);
              frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "setVolume", args: [targetVol], id: 1, channel: "widget" }), ytOrigin);
            }
            if (ticks === 0 || ticks === 3) {
              applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
            }
          } catch (_e) {}
          ticks++;
          if (ticks >= 32 || (heroBgTeaserIsPlayingConfirmed && heroBgTeaserDuration > 0)) {
            if (heroBgTeaserHandshakeTimer) {
              clearInterval(heroBgTeaserHandshakeTimer);
              heroBgTeaserHandshakeTimer = null;
            }
          }
        };
        sendHandshake();
        heroBgTeaserHandshakeTimer = setInterval(sendHandshake, 280);
      }

      function mountHeroTrailerCandidateAtIndexClient(idx, startUnmuted = false, startSeconds = 0, overrideCcMode = null, opts = {}) {
        clearHeroBgTeaserTimersClient();
        clearHeroUnmuteRetryTimersClient();
        clearHeroBgTeaserDeferHandlesClient();
        if (idx < 0 || idx >= heroBgTeaserCandidates.length) {
          stopHeroBackgroundVideoTeaserClient();
          return;
        }
        const layer = document.getElementById("heroBgVideoLayer");
        if (!layer) return;
        heroBgTeaserCandidateIdx = idx;
        const cleanKey = heroBgTeaserCandidates[idx];
        heroBgTeaserActiveKey = cleanKey;
        heroBgTeaserCcMode = (overrideCcMode === "off" || overrideCcMode === "de" || overrideCcMode === "en")
          ? overrideCcMode
          : (shouldAutoEnableSubtitlesForKeyClient(cleanKey) ? "de" : "off");
        heroBgTeaserSpeed = Number(opts && opts.preserveSpeed) > 0 ? Number(opts.preserveSpeed) : 1;
        heroBgTeaserStageOpenedAt = Date.now();
        heroBgTeaserIsPlayingConfirmed = false;
        heroBgTeaserPreloadedParked = false;
        heroBgTeaserChromeShieldRequired = true;
        heroBgTeaserPlayingStartedAt = 0;
        heroBgTeaserPaused = false;
        heroBgTeaserEnded = false;
        const safeStartSec = Math.max(0, Number(startSeconds || 0));
        heroBgTeaserCurTime = safeStartSec;
        heroBgTeaserLastInfoAt = 0;
        if (!(opts && opts.keepDuration)) {
          heroBgTeaserDuration = 0;
        }
        heroBgTeaserPendingUnmute = Boolean(startUnmuted);
        heroBgTeaserMuted = !startUnmuted;
        if (startUnmuted) {
          heroBgTeaserUserMuted = false;
          heroBgTeaserUnmuteRetries = 0;
          window._heroUnmuteGraceUntil = Date.now() + 3000;
        }

        const stageEl = document.getElementById("heroStageEl");
        const isFgMount = Boolean(startUnmuted || (stageEl && stageEl.classList.contains("is-trailer-foreground-mode")));
        layer.classList.remove("is-concealing");
        if (isFgMount) layer.classList.add("is-playing");
        else layer.classList.remove("is-playing");

        const embedSrc = buildTrailerEmbedUrlClient(cleanKey, safeStartSec, heroBgTeaserCcMode, 1);
        const iframeEl = document.createElement("iframe");
        iframeEl.id = "heroBgVideoIframe";
        iframeEl.className = "detail-bg-video-frame";
        iframeEl.setAttribute("data-slide-key", String(heroBgTeaserActiveSlideKey || ""));
        iframeEl.src = embedSrc;
        if (!isFgMount) iframeEl.setAttribute("loading", "lazy");
        iframeEl.setAttribute("frameborder", "0");
        iframeEl.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
        iframeEl.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        iframeEl.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
        iframeEl.setAttribute("playsinline", "1");
        iframeEl.setAttribute("webkit-playsinline", "1");
        iframeEl.setAttribute("tabindex", "-1");
        iframeEl.setAttribute("aria-hidden", "true");
        iframeEl.addEventListener("load", onHeroBgYoutubeIframeLoadClient);
        layer.replaceChildren(iframeEl);

        if (stageEl) {
          stageEl.classList.remove("is-cinema-paused", "is-cinema-ended");
          stageEl.classList.toggle("is-cc-safe-framing", heroBgTeaserCcMode === "de" || heroBgTeaserCcMode === "en");
          stageEl.classList.toggle("is-cinema-starting", isFgMount);
        }
        if (isFgMount) {
          setHeroTrailerLoadingBadgeClient(false);
          scheduleHeroRevealAfterYoutubeChromeHidesClient((opts && opts.fastRevealMs) ? opts.fastRevealMs : 2100, true);
          ensureHeroCinemaLiveClockClient();
        }

        heroBgTeaserWatchdogTimer = setTimeout(() => {
          if (!heroBgTeaserIsPlayingConfirmed && heroBgTeaserActiveKey === cleanKey && !heroBgTeaserStoppedByUser) {
            if (heroBgTeaserCandidates.length > 1) {
              if (typeof clientBlockedYoutubeKeys !== "undefined") clientBlockedYoutubeKeys.add(cleanKey);
              const nextIdx = heroBgTeaserCandidateIdx + 1;
              if (nextIdx < heroBgTeaserCandidates.length) {
                mountHeroTrailerCandidateAtIndexClient(nextIdx, startUnmuted || !heroBgTeaserMuted, 0);
              }
            }
          }
        }, 5200);
      }

      if (typeof window !== "undefined" && !window._heroYtMessageListenerBound) {
        window._heroYtMessageListenerBound = true;
        window.addEventListener("message", (ev) => {
          if (!heroBgTeaserActiveKey) return;
          const heroFrame = document.getElementById("heroBgVideoIframe");
          if (!heroFrame || !heroFrame.contentWindow || ev.source !== heroFrame.contentWindow) return;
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
            if (heroBgTeaserCcMode === "de" || heroBgTeaserCcMode === "en") {
              applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
            }
            return;
          }

          if (msg.event === "onError" || (msg.info && typeof msg.info === "number" && msg.event === "onError")) {
            if (typeof clientBlockedYoutubeKeys !== "undefined") clientBlockedYoutubeKeys.add(heroBgTeaserActiveKey);
            const nextIdx = heroBgTeaserCandidateIdx + 1;
            if (nextIdx < heroBgTeaserCandidates.length) {
              mountHeroTrailerCandidateAtIndexClient(nextIdx, heroBgTeaserPendingUnmute || !heroBgTeaserMuted, 0);
            } else {
              const errStageEl = document.getElementById("heroStageEl");
              const wasFgOnErr = Boolean(errStageEl && errStageEl.classList.contains("is-trailer-foreground-mode"));
              const focusWasInErrStage = Boolean(errStageEl && typeof currentSpatialEl !== "undefined" && currentSpatialEl && errStageEl.contains(currentSpatialEl));
              const failedHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
              if (failedHero) {
                failedHero._trailerChecked = true;
                failedHero._hasEmbeddableTrailer = false;
                failedHero._trailerCount = 0;
              }
              if (typeof syncHeroTrailerAvailabilityButtonClient === "function") {
                syncHeroTrailerAvailabilityButtonClient("none", 0);
              }
              stopHeroBackgroundVideoTeaserClient();
              if (wasFgOnErr) {
                startHeroRotationTimer();
                if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
                if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
                const allowErrRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
                if (allowErrRestore && typeof jumpSpatialFocus === "function") {
                  const fbBtn = (document.getElementById("heroBtnPlay") && document.getElementById("heroBtnPlay").style.display !== "none" ? document.getElementById("heroBtnPlay") : null)
                    || document.getElementById("heroBtnTrailer")
                    || document.getElementById("heroBtnDetails");
                  if (fbBtn) jumpSpatialFocus(fbBtn, false);
                } else if (focusWasInErrStage && typeof currentSpatialEl !== "undefined" && currentSpatialEl && (typeof isSpatialElTrulyVisibleClient !== "function" || !isSpatialElTrulyVisibleClient(currentSpatialEl))) {
                  if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                  currentSpatialEl = null;
                }
              }
            }
            return;
          }

          let pState = null;
          if (msg.event === "onStateChange" && typeof msg.info === "number") {
            pState = msg.info;
          } else if ((msg.event === "infoDelivery" || msg.event === "initialDelivery") && msg.info && typeof msg.info === "object") {
            if (typeof msg.info.playerState === "number") {
              pState = msg.info.playerState;
            }
            const rawCurTime = typeof msg.info.currentTime === "number"
              ? msg.info.currentTime
              : (msg.info.progressState && typeof msg.info.progressState.current === "number" ? msg.info.progressState.current : null);
            if (rawCurTime !== null && Number.isFinite(rawCurTime) && rawCurTime >= 0) {
              heroBgTeaserCurTime = rawCurTime;
              heroBgTeaserLastInfoAt = Date.now();
            }
            const rawDur = (typeof msg.info.duration === "number" && msg.info.duration > 0)
              ? msg.info.duration
              : ((msg.info.progressState && typeof msg.info.progressState.duration === "number" && msg.info.progressState.duration > 0)
                ? msg.info.progressState.duration
                : (msg.info.videoData && Number(msg.info.videoData.lengthSeconds) > 0 ? Number(msg.info.videoData.lengthSeconds) : 0));
            if (rawDur > 0 && Number.isFinite(rawDur)) {
              heroBgTeaserDuration = rawDur;
            }
            const curStageEl = document.getElementById("heroStageEl");
            const isFgLive = Boolean(curStageEl && curStageEl.classList.contains("is-trailer-foreground-mode"));
            if (typeof msg.info.muted === "boolean") {
              if (isFgLive && !heroBgTeaserUserMuted && msg.info.muted === true && heroBgTeaserUnmuteRetries < 4) {
                heroBgTeaserUnmuteRetries += 1;
                window._heroUnmuteGraceUntil = Date.now() + 1800;
                const retryVol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : 85;
                sendYoutubeHeroTeaserCommandClient("unMute");
                sendYoutubeHeroTeaserCommandClient("setVolume", [retryVol]);
                heroBgTeaserMuted = false;
              } else if (!heroBgTeaserPendingUnmute && (msg.info.muted === false || heroBgTeaserUserMuted || Date.now() > (window._heroUnmuteGraceUntil || 0))) {
                heroBgTeaserMuted = msg.info.muted;
              }
            }
            // Im stillen Hintergrund-Preview 3,2s vor Ende sanft ausblenden; im aktiven Kino-Vordergrund bis zum echten Ende durchspielen!
            if (
              !isFgLive &&
              heroBgTeaserDuration > 6 &&
              heroBgTeaserCurTime > 2 &&
              (heroBgTeaserDuration - heroBgTeaserCurTime) <= 3.2 &&
              !heroBgTeaserEnded &&
              !heroBgTeaserScrubbing
            ) {
              concealAndPauseHeroTrailerClient({ ended: true, exitForeground: true, pauseDelayMs: 430 });
              return;
            }
            syncHeroCinemaDockUiClient();
          }

          if (pState !== null) {
            const layer = document.getElementById("heroBgVideoLayer");
            const stageEl = document.getElementById("heroStageEl");
            const isFg = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
            if (pState === 1) {
              if (heroBgTeaserWatchdogTimer) {
                clearTimeout(heroBgTeaserWatchdogTimer);
                heroBgTeaserWatchdogTimer = null;
              }
              const wasConfirmedBefore = heroBgTeaserIsPlayingConfirmed;
              heroBgTeaserIsPlayingConfirmed = true;
              heroBgTeaserPaused = false;
              heroBgTeaserEnded = false;
              if (!wasConfirmedBefore || !heroBgTeaserPlayingStartedAt) {
                heroBgTeaserPlayingStartedAt = Date.now();
              }
              if (heroBgTeaserDuration <= 0 && heroFrame && heroFrame.contentWindow) {
                try { heroFrame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), getYoutubeEmbedTargetOriginClient(heroFrame)); } catch (_le) {}
              }
              if (isFg) {
                ensureHeroCinemaLiveClockClient();
              }
              if (heroBgTeaserPendingUnmute || (isFg && !heroBgTeaserUserMuted)) {
                heroBgTeaserPendingUnmute = false;
                enforceHeroForegroundUnmuteClient();
              }
              applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
              if (heroBgTeaserSpeed !== 1) {
                sendYoutubeHeroTeaserCommandClient("setPlaybackRate", [heroBgTeaserSpeed]);
              }
              if (heroBgTeaserChromeShieldRequired || !isFg || !wasConfirmedBefore) {
                const elapsedPlaying = Date.now() - (heroBgTeaserPlayingStartedAt || Date.now());
                const holdRemainingMs = Math.max(480, 2250 - elapsedPlaying);
                scheduleHeroRevealAfterYoutubeChromeHidesClient(holdRemainingMs, !wasConfirmedBefore);
              } else if (layer && isFg && !heroBgTeaserStoppedByUser && !heroBgTeaserDelayedPauseTimer) {
                layer.classList.remove("is-concealing");
                layer.classList.add("is-playing");
                if (stageEl) stageEl.classList.remove("is-cinema-starting");
                setHeroTrailerLoadingBadgeClient(false);
                wakeHeroCinemaDockClient();
              }
              syncHeroCinemaDockUiClient();
            } else if (pState === 2) {
              heroBgTeaserPaused = true;
              stopHeroCinemaLiveClockClient();
              if (stageEl) stageEl.classList.remove("is-cinema-starting");
              setHeroTrailerLoadingBadgeClient(false);
              // Im Vordergrund-Kino-Modus bleibt das pausierte Video sichtbar; gezielte TelePort-Ersatzoverlays überdecken nur die YouTube-Controls!
              if (!isFg || heroBgTeaserPreloadedParked || heroBgTeaserEnded) {
                heroBgTeaserChromeShieldRequired = true;
                if (layer) {
                  layer.classList.remove("is-playing");
                }
              } else {
                heroBgTeaserChromeShieldRequired = false;
                if (layer) {
                  layer.classList.remove("is-concealing");
                  layer.classList.add("is-playing");
                }
              }
              wakeHeroCinemaDockClient();
              syncHeroCinemaDockUiClient();
            } else if (pState === 0) {
              stopHeroCinemaLiveClockClient();
              if (stageEl) stageEl.classList.remove("is-cinema-starting");
              if (isFg) {
                heroBgTeaserEnded = true;
                heroBgTeaserPaused = true;
                if (heroBgTeaserDuration > 0) heroBgTeaserCurTime = heroBgTeaserDuration;
                setHeroTrailerLoadingBadgeClient(false);
                wakeHeroCinemaDockClient();
                syncHeroCinemaDockUiClient();
                startHeroCinemaEndcardCountdownClient();
                const endPrimaryBtn = document.getElementById("heroCinemaEndPrimaryBtn");
                const allowEndAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
                if (endPrimaryBtn && allowEndAutoFocus) {
                  if (typeof jumpSpatialFocus === "function") jumpSpatialFocus(endPrimaryBtn, false);
                  try { endPrimaryBtn.focus({ preventScroll: true }); } catch (_fe) {}
                  requestAnimationFrame(() => {
                    const liveBtn = document.getElementById("heroCinemaEndPrimaryBtn");
                    if (liveBtn && document.getElementById("heroStageEl")?.classList.contains("is-cinema-ended") && (typeof shouldUseAutoSpatialFocusClient !== "function" || shouldUseAutoSpatialFocusClient())) {
                      if (typeof jumpSpatialFocus === "function") jumpSpatialFocus(liveBtn, false);
                      try { liveBtn.focus({ preventScroll: true }); } catch (_fe2) {}
                    }
                  });
                }
              } else {
                concealAndPauseHeroTrailerClient({ ended: true, exitForeground: true, pauseDelayMs: 430 });
              }
            } else if ((pState === -1 || pState === 5) && !heroBgTeaserPaused && !heroBgTeaserEnded && !heroBgTeaserStoppedByUser) {
              sendYoutubeHeroTeaserCommandClient("playVideo");
              syncHeroCinemaDockUiClient();
            }
          }
        });
      }

      function syncHeroTrailerAvailabilityButtonClient(status = "checking", count = 0) {
        const btn = document.getElementById("heroBtnTrailer");
        if (!btn) return;
        btn.setAttribute("data-trailer-status", status);
        if (status === "none") {
          btn.classList.add("is-trailer-unavailable");
          btn.replaceChildren(
            tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("circle", { cx: "11", cy: "11", r: "7" }),
              tpSvgElClient("path", { d: "m20 20-3.5-3.5" })
            ]),
            document.createTextNode("Trailer suchen")
          );
          btn.setAttribute("title", "Kein direkt abspielbarer Trailer verfügbar – YouTube-Suche öffnen");
        } else {
          btn.classList.remove("is-trailer-unavailable");
          btn.replaceChildren(
            tpSvgElClient("svg", { "class": "ui-ico ui-ico-fill", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("path", { d: "M7 5.5v13l11-6.5z" })
            ]),
            document.createTextNode("Trailer")
          );
          btn.setAttribute("title", count > 1 ? ("Trailer direkt im Hauptslider abspielen (" + count + " Clips verfügbar)") : "Trailer direkt im Hauptslider einblenden");
        }
      }

      function resolveHeroSlideTypeCodeClient(slideObj) {
        if (!slideObj) return state.type === "s" ? "s" : "m";
        if (slideObj.typeCode === "m" || slideObj.media_type === "movie" || slideObj.media_type === "m") return "m";
        if (slideObj.typeCode === "s" || slideObj.media_type === "tv" || slideObj.media_type === "s" || (slideObj.first_air_date && !slideObj.release_date)) return "s";
        return state.type === "s" ? "s" : "m";
      }

      async function resolveHeroSlideTrailerCandidatesClient(hero, heroType) {
        if (!hero || !hero.id) return [];
        const extractFn = typeof extractCandidateKeysFromTrailersClient === "function"
          ? extractCandidateKeysFromTrailersClient
          : (tr) => {
              if (!tr) return [];
              if (typeof tr === "string") return [tr.trim()].filter(Boolean);
              registerTrailerMetaMapClient(tr);
              const arr = Array.isArray(tr.candidates) && tr.candidates.length ? tr.candidates : (tr.key ? [tr.key] : []);
              return arr.map(x => String(x || "").trim()).filter(Boolean);
            };
        const applyAvailability = (list) => {
          const cleanList = Array.isArray(list) ? list : [];
          hero._trailerChecked = true;
          hero._hasEmbeddableTrailer = cleanList.length > 0;
          hero._trailerCount = cleanList.length;
          const activeHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
          const expectedTc = heroType === "s" ? "s" : "m";
          if (activeHero && String(activeHero.id) === String(hero.id) && resolveHeroSlideTypeCodeClient(activeHero) === expectedTc) {
            syncHeroTrailerAvailabilityButtonClient(cleanList.length > 0 ? "available" : "none", cleanList.length);
          }
          return cleanList;
        };
        if (hero.trailers) {
          registerTrailerMetaMapClient(hero.trailers);
          const direct = extractFn(hero.trailers);
          if (direct.length > 0) return applyAvailability(direct);
        }
        if (hero._cachedTrailers) {
          registerTrailerMetaMapClient(hero._cachedTrailers);
          const cached = extractFn(hero._cachedTrailers);
          if (cached.length > 0) return applyAvailability(cached);
        }
        if (hero._trailerChecked && hero._hasEmbeddableTrailer === false) {
          return applyAvailability([]);
        }
        const tc = heroType === "s" ? "s" : "m";
        const vipAllowed = typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false;
        const cacheKey = tc + "_" + hero.id + "_" + (vipAllowed ? "vip" : "std");
        if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) {
          const hit = clientDetailsCache.get(cacheKey);
          if (hit && hit.data) {
            if (hit.data.trailers) {
              hero._cachedTrailers = hit.data.trailers;
              registerTrailerMetaMapClient(hit.data.trailers);
              return applyAvailability(extractFn(hit.data.trailers));
            }
            if (hit.data.hasTrailer === false || hit.data.trailers === null) {
              return applyAvailability([]);
            }
          }
        }
        const isOfflineOrServerUnavailHeroTr = Boolean(
          typeof window !== "undefined" &&
          (
            window._tpServerDetailsUnavailable ||
            window._tpLastWorkerOffline ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            state._v1OnlyDiscoverMode ||
            state._v1OnlySearchMode
          )
        );
        const preferDirectLocalTmdbHeroTr = Boolean(
          (typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient()) ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient())
        );
        const hasLocalTmdbHeroTr = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        if (isOfflineOrServerUnavailHeroTr && !hasLocalTmdbHeroTr) {
          return applyAvailability([]);
        }
        try {
          const d = ((isOfflineOrServerUnavailHeroTr || preferDirectLocalTmdbHeroTr) && hasLocalTmdbHeroTr && typeof fetchLocalTmdbDetailsFallbackClient === "function")
            ? await fetchLocalTmdbDetailsFallbackClient(tc, hero.id)
            : (typeof fetchMediaDetailsDedupClient === "function"
                ? await fetchMediaDetailsDedupClient(tc, hero.id)
                : await apiFetchJson(API_BASE + "/details?type=" + tc + "&id=" + encodeURIComponent(hero.id) + "&skipSaved=1"));
          if (d && d.ok !== false) {
            if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map && !clientDetailsCache.has(cacheKey)) {
              clientDetailsCache.set(cacheKey, { data: d, ts: Date.now() });
            }
            if ((!hero.overview || !String(hero.overview).trim()) && d.overview && String(d.overview).trim()) {
              hero.overview = String(d.overview).trim();
            }
            if (d.trailers) {
              hero._cachedTrailers = d.trailers;
              registerTrailerMetaMapClient(d.trailers);
              return applyAvailability(extractFn(d.trailers));
            }
            return applyAvailability([]);
          }
        } catch (_e) {}
        return [];
      }

      function hasHeroBackgroundTeaserBlockingUiClient() {
        if (typeof hasHeroSwipeBlockingOverlayClient === "function" && hasHeroSwipeBlockingOverlayClient()) return true;
        if (typeof isAnySideMenuOpenClient === "function" && isAnySideMenuOpenClient()) return true;
        if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return true;
        if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return true;
        return false;
      }

      // Lädt den schweren YouTube-Iframe im Hero-Slider erst als Letztes – nachdem sichtbare Elemente & Cover Priorität hatten!
      function scheduleDeferredHeroIframeMountClient(reqSeq, slideKey, mountFn) {
        clearHeroBgTeaserDeferHandlesClient();
        const runWhenIdle = () => {
          if (reqSeq !== heroBgTeaserRequestSeq) return;
          const finishMount = () => {
            if (reqSeq !== heroBgTeaserRequestSeq) return;
            const curHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
            const curSlideKey = curHero ? (resolveHeroSlideTypeCodeClient(curHero) + "_" + curHero.id) : "";
            if (!curHero || curSlideKey !== slideKey) return;
            if (hasHeroBackgroundTeaserBlockingUiClient()) return;
            if (heroCurtainScrolledToCatalog || !isHeroStageAvailableForCurrentViewClient()) return;
            mountFn();
          };
          if (typeof window.requestIdleCallback === "function") {
            heroBgTeaserIdleHandle = window.requestIdleCallback(() => {
              heroBgTeaserIdleHandle = null;
              if (reqSeq !== heroBgTeaserRequestSeq) return;
              heroBgTeaserDeferTimer = setTimeout(finishMount, 450);
            }, { timeout: 1400 });
          } else {
            heroBgTeaserDeferTimer = setTimeout(finishMount, 750);
          }
        };

        const waitForVisibleImagesThenRun = () => {
          if (reqSeq !== heroBgTeaserRequestSeq) return;
          const visibleImgs = Array.from(document.querySelectorAll("#resultsGridContainer img.lazy-cover-img")).slice(0, 10);
          const pendingImgs = visibleImgs.filter(img => {
            const src = img.getAttribute("src") || "";
            return src && !src.startsWith("data:") && !img.complete;
          });
          if (pendingImgs.length === 0) {
            heroBgTeaserDeferTimer = setTimeout(runWhenIdle, 550);
            return;
          }
          let done = false;
          let remaining = pendingImgs.length;
          const onOneDone = () => {
            if (reqSeq !== heroBgTeaserRequestSeq) return;
            remaining -= 1;
            if (!done && remaining <= 0) {
              done = true;
              if (heroBgTeaserDeferTimer) clearTimeout(heroBgTeaserDeferTimer);
              heroBgTeaserDeferTimer = setTimeout(runWhenIdle, 450);
            }
          };
          pendingImgs.forEach(img => {
            img.addEventListener("load", onOneDone, { once: true });
            img.addEventListener("error", onOneDone, { once: true });
          });
          heroBgTeaserDeferTimer = setTimeout(() => {
            if (reqSeq !== heroBgTeaserRequestSeq) return;
            if (!done) {
              done = true;
              runWhenIdle();
            }
          }, 2200);
        };

        if (document.readyState === "complete") {
          waitForVisibleImagesThenRun();
        } else {
          let loadFired = false;
          const onDocLoad = () => {
            if (loadFired || reqSeq !== heroBgTeaserRequestSeq) return;
            loadFired = true;
            if (heroBgTeaserDeferTimer) clearTimeout(heroBgTeaserDeferTimer);
            waitForVisibleImagesThenRun();
          };
          window.addEventListener("load", onDocLoad, { once: true });
          heroBgTeaserDeferTimer = setTimeout(onDocLoad, 2800);
        }
      }

      function scheduleHeroBackgroundVideoTeaserClient(immediateForeground = false) {
        if (!isHeroStageAvailableForCurrentViewClient()) {
          stopHeroBackgroundVideoTeaserClient();
          return;
        }
        const hero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        if (!hero || !hero.id) {
          stopHeroBackgroundVideoTeaserClient();
          return;
        }
        const heroType = resolveHeroSlideTypeCodeClient(hero);
        const slideKey = heroType + "_" + hero.id;
        if (heroBgTeaserActiveSlideKey !== slideKey) {
          stopHeroBackgroundVideoTeaserClient();
          heroBgTeaserActiveSlideKey = slideKey;
        }
        const previewDisabled = !immediateForeground && (
          (typeof trailerPreviewEnabled !== "undefined" && !trailerPreviewEnabled) ||
          Boolean(typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient())
        );
        if (hero._trailerChecked) {
          syncHeroTrailerAvailabilityButtonClient(hero._hasEmbeddableTrailer ? "available" : "none", hero._trailerCount || 0);
        } else if (previewDisabled) {
          // Wenn Hintergrund-Vorschau aus ist (oder Handy gerade einen TV steuert), KEINEN /details-Worker-Call bei jeder Slide-Rotation feuern –
          // Trailer-Button bleibt direkt klickbar und lädt bei Klick on-demand!
          syncHeroTrailerAvailabilityButtonClient("available", 1);
          return;
        } else {
          syncHeroTrailerAvailabilityButtonClient("checking", 0);
        }
        if (!immediateForeground) {
          if (typeof document !== "undefined" && document.hidden) return;
          if (hasHeroBackgroundTeaserBlockingUiClient()) return;
          if (heroCurtainScrolledToCatalog || (document.body && document.body.classList.contains("hero-scrolled-past"))) return;
        }
        if (heroBgTeaserTimer) {
          clearTimeout(heroBgTeaserTimer);
          heroBgTeaserTimer = null;
        }
        clearHeroBgTeaserDeferHandlesClient();
        const delayMs = immediateForeground ? 0 : 750;
        const reqSeq = ++heroBgTeaserRequestSeq;
        heroBgTeaserTimer = setTimeout(async () => {
          heroBgTeaserTimer = null;
          if (reqSeq !== heroBgTeaserRequestSeq) return;
          const curHero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
          const curSlideKey = curHero ? (resolveHeroSlideTypeCodeClient(curHero) + "_" + curHero.id) : "";
          if (!curHero || curSlideKey !== slideKey) return;
          if (!immediateForeground) {
            if (typeof document !== "undefined" && document.hidden) return;
            if (hasHeroBackgroundTeaserBlockingUiClient()) return;
            if (heroCurtainScrolledToCatalog || !isHeroStageAvailableForCurrentViewClient()) return;
            if (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient()) return;
          }
          const cands = await resolveHeroSlideTrailerCandidatesClient(curHero, heroType);
          if (reqSeq !== heroBgTeaserRequestSeq) return;
          const latestHero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
          const latestSlideKey = latestHero ? (resolveHeroSlideTypeCodeClient(latestHero) + "_" + latestHero.id) : "";
          if (!latestHero || latestSlideKey !== slideKey) return;
          heroBgTeaserActiveSlideKey = slideKey;
          heroBgTeaserCandidates = cands;
          heroBgTeaserCandidatesSlideKey = slideKey;
          heroBgTeaserCandidateIdx = 0;
          if (cands.length === 0 || previewDisabled) return;
          const existingFrame = document.getElementById("heroBgVideoIframe");
          if (existingFrame && existingFrame.getAttribute("data-slide-key") === slideKey && heroBgTeaserActiveKey === cands[0]) return;
          if (immediateForeground) {
            mountHeroTrailerCandidateAtIndexClient(0, true, 0);
            syncHeroCinemaDockUiClient();
          } else {
            scheduleDeferredHeroIframeMountClient(reqSeq, slideKey, () => {
              const liveFrame = document.getElementById("heroBgVideoIframe");
              if (liveFrame && liveFrame.getAttribute("data-slide-key") === slideKey && heroBgTeaserActiveKey === cands[0]) return;
              mountHeroTrailerCandidateAtIndexClient(0, false, 0);
              syncHeroCinemaDockUiClient();
            });
          }
        }, delayMs);
      }

      async function enterHeroForegroundTrailerModeClient(ev, fromStageTap = false) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const stageEl = document.getElementById("heroStageEl");
        if (!stageEl) return;
        if (stageEl.classList.contains("is-trailer-foreground-mode")) {
          const layer = document.getElementById("heroBgVideoLayer");
          if ((stageEl.classList.contains("is-cinema-starting") || (layer && !layer.classList.contains("is-playing"))) && heroBgTeaserActiveKey && !heroBgTeaserPaused && !heroBgTeaserEnded) {
            heroBgTeaserPendingUnmute = true;
            heroBgTeaserMuted = false;
            sendYoutubeHeroTeaserCommandClient("playVideo");
            sendYoutubeHeroTeaserCommandClient("unMute");
            sendYoutubeHeroTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
            applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
            syncHeroCinemaDockUiClient();
            return;
          }
          exitHeroForegroundTrailerModeClient(ev);
          return;
        }
        const hero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        if (!hero) return;
        const heroType = resolveHeroSlideTypeCodeClient(hero);
        const slideKey = heroType + "_" + hero.id;
        if (heroRotationTimer) {
          clearInterval(heroRotationTimer);
          heroRotationTimer = null;
        }
        if (heroBgTeaserActiveSlideKey !== slideKey || heroBgTeaserCandidatesSlideKey !== slideKey) {
          stopHeroBackgroundVideoTeaserClient();
          heroBgTeaserActiveSlideKey = slideKey;
        }
        const reqSeq = ++heroBgTeaserRequestSeq;
        stageEl.classList.add("is-trailer-foreground-mode", "is-cinema-starting");
        setHeroTrailerLoadingBadgeClient(false);
        syncHeroCinemaDockUiClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();

        const candidates = (heroBgTeaserCandidates.length > 0 && heroBgTeaserCandidatesSlideKey === slideKey)
          ? heroBgTeaserCandidates
          : await resolveHeroSlideTrailerCandidatesClient(hero, heroType);
        if (reqSeq !== heroBgTeaserRequestSeq) return;
        const curHero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        const curSlideKey = curHero ? (resolveHeroSlideTypeCodeClient(curHero) + "_" + curHero.id) : "";
        if (!curHero || curSlideKey !== slideKey) return;

        if (candidates.length === 0) {
          stageEl.classList.remove("is-cinema-starting", "is-trailer-foreground-mode", "is-cinema-controls-idle");
          setHeroTrailerLoadingBadgeClient(false);
          syncHeroCinemaDockUiClient();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          startHeroRotationTimer();
          if (!fromStageTap) {
            const yearStr = (hero.release_date || hero.first_air_date || "").slice(0, 4);
            const ytQ = encodeURIComponent((hero.title || hero.name || "") + " " + yearStr + " Trailer Deutsch");
            showHudToast("ℹ️ Kein einbettbarer Trailer – öffne YouTube-Suche");
            openExternalUrlSafe("https://www.youtube.com/results?search_query=" + ytQ);
          }
          return;
        }
        if (heroBgTeaserTimer) {
          clearTimeout(heroBgTeaserTimer);
          heroBgTeaserTimer = null;
        }
        clearHeroBgTeaserDeferHandlesClient();
        heroBgTeaserActiveSlideKey = slideKey;
        heroBgTeaserCandidates = candidates;
        heroBgTeaserCandidatesSlideKey = slideKey;
        heroBgTeaserStoppedByUser = false;
        enforceHeroForegroundUnmuteClient();

        const existingFrame = document.getElementById("heroBgVideoIframe");
        const frameMatchesSlide = Boolean(
          existingFrame &&
          existingFrame.getAttribute("data-slide-key") === slideKey &&
          heroBgTeaserActiveKey &&
          candidates.includes(heroBgTeaserActiveKey)
        );
        if (frameMatchesSlide) {
          applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
          if (heroBgTeaserSpeed && heroBgTeaserSpeed !== 1) {
            sendYoutubeHeroTeaserCommandClient("setPlaybackRate", [heroBgTeaserSpeed]);
          }
          if (heroBgTeaserDuration <= 0 && existingFrame.contentWindow) {
            try { existingFrame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), getYoutubeEmbedTargetOriginClient(existingFrame)); } catch (_le2) {}
          }
          ensureHeroCinemaLiveClockClient();
          const layer = document.getElementById("heroBgVideoLayer");
          const elapsedSincePlaying = heroBgTeaserPlayingStartedAt > 0
            ? (Date.now() - heroBgTeaserPlayingStartedAt)
            : 0;
          const initialChromeStillFading = Boolean(heroBgTeaserPlayingStartedAt > 0 && elapsedSincePlaying < 2250);
          if (heroBgTeaserIsPlayingConfirmed && !heroBgTeaserPaused && !heroBgTeaserEnded && !heroBgTeaserChromeShieldRequired && !initialChromeStillFading) {
            stageEl.classList.remove("is-cinema-starting");
            setHeroTrailerLoadingBadgeClient(false);
            if (layer) {
              layer.classList.remove("is-concealing");
              layer.classList.add("is-playing");
            }
          } else if (!heroBgTeaserPaused && !heroBgTeaserEnded) {
            sendYoutubeHeroTeaserCommandClient("playVideo");
            const elapsed = heroBgTeaserPlayingStartedAt > 0
              ? (Date.now() - heroBgTeaserPlayingStartedAt)
              : (Date.now() - (heroBgTeaserStageOpenedAt || Date.now()));
            const remainingMs = Math.max(600, 2250 - elapsed);
            scheduleHeroRevealAfterYoutubeChromeHidesClient(remainingMs, true);
          } else {
            resumeHeroTrailerWithBackdropShieldClient({ restartIfEnded: true });
          }
        } else {
          mountHeroTrailerCandidateAtIndexClient(0, true, 0);
        }
        syncHeroCinemaDockUiClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        const focusBtn = document.getElementById("heroCinemaPlayBtn") || document.getElementById("heroCinemaModeBtn");
        if (focusBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(focusBtn, false);
        }
      }

      function exitHeroForegroundTrailerModeClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (heroCinemaDockIdleTimer) {
          clearTimeout(heroCinemaDockIdleTimer);
          heroCinemaDockIdleTimer = null;
        }
        if (heroSeekRippleTimer) {
          clearTimeout(heroSeekRippleTimer);
          heroSeekRippleTimer = null;
        }
        const heroRippleEl = document.getElementById("heroSeekRippleBadge");
        if (heroRippleEl) heroRippleEl.classList.remove("visible", "is-left", "is-right", "is-center");
        cancelHeroCinemaEndcardCountdownClient(true);
        stopHeroCinemaLiveClockClient();
        if (typeof syncCinemaVolPopoverFocusStateClient === "function") {
          syncCinemaVolPopoverFocusStateClient(null);
        }
        heroBgTeaserRequestSeq += 1;
        const stageEl = document.getElementById("heroStageEl");
        if (!stageEl) return;
        stageEl.classList.remove("is-cinema-starting", "is-cinema-controls-idle");
        if (heroBgTeaserActiveKey && !heroBgTeaserPaused && !heroBgTeaserEnded) {
          concealAndPauseHeroTrailerClient({
            exitForeground: true,
            stoppedByUser: true,
            pauseDelayMs: 220
          });
        } else {
          setHeroTrailerLoadingBadgeClient(false);
          stageEl.classList.remove("is-trailer-foreground-mode");
          const layer = document.getElementById("heroBgVideoLayer");
          if (layer) {
            layer.classList.add("is-concealing");
            layer.classList.remove("is-playing");
            setTimeout(() => {
              const liveLayer = document.getElementById("heroBgVideoLayer");
              if (liveLayer && !liveLayer.classList.contains("is-playing")) {
                liveLayer.classList.remove("is-concealing");
              }
            }, 180);
          }
          syncHeroCinemaDockUiClient();
        }
        startHeroRotationTimer();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        const isHeroBtnVis = (el) => Boolean(
          el &&
          el.isConnected &&
          !el.disabled &&
          el.style.display !== "none" &&
          (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(el))
        );
        const trBtn = [
          document.getElementById("heroBtnPlay"),
          document.getElementById("heroBtnTrailer"),
          document.getElementById("heroBtnDetails")
        ].find(isHeroBtnVis) || null;
        if (trBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(trBtn, false);
        } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && stageEl.contains(currentSpatialEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || !isSpatialElTrulyVisibleClient(currentSpatialEl))) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      function toggleHeroCinemaPlayPauseClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const stageEl = document.getElementById("heroStageEl");
        const isFg = Boolean(stageEl && stageEl.classList.contains("is-trailer-foreground-mode"));
        if (!isFg) {
          enterHeroForegroundTrailerModeClient(ev, false);
          return;
        }
        const frame = document.getElementById("heroBgVideoIframe");
        if (!frame) {
          if (heroBgTeaserCandidates.length > 0) {
            heroBgTeaserStoppedByUser = false;
            mountHeroTrailerCandidateAtIndexClient(heroBgTeaserCandidateIdx || 0, !heroBgTeaserMuted, 0);
          }
          return;
        }
        if (heroBgTeaserEnded || heroBgTeaserPaused) {
          resumeHeroTrailerWithBackdropShieldClient({ restartIfEnded: true });
          showHeroSeekRippleBadgeClient(CINEMA_ICONS_CLIENT.pause, "center", { isHtmlIcon: true, durationMs: 900 });
        } else {
          // Video-Frame sichtbar lassen – gezielte TelePort-Ersatzoverlays überdecken nur YouTube-Pause-Controls!
          if (heroBgTeaserRevealTimer) {
            clearTimeout(heroBgTeaserRevealTimer);
            heroBgTeaserRevealTimer = null;
          }
          if (stageEl) stageEl.classList.remove("is-cinema-starting");
          heroBgTeaserPaused = true;
          heroBgTeaserStoppedByUser = true;
          heroBgTeaserChromeShieldRequired = false;
          const layer = document.getElementById("heroBgVideoLayer");
          if (layer) {
            layer.classList.remove("is-concealing");
            layer.classList.add("is-playing");
          }
          sendYoutubeHeroTeaserCommandClient("pauseVideo");
          wakeHeroCinemaDockClient();
          syncHeroCinemaDockUiClient();
          const centerPlayBtn = document.getElementById("heroCinemaCenterPlayBtn");
          if (centerPlayBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(centerPlayBtn, false);
          }
        }
      }

      function openHeroDetailsFromCinemaOverlayClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const curHero = (state && Array.isArray(state.heroSlides)) ? (state.heroSlides[state.heroIndex] || state.heroSlides[0]) : null;
        exitHeroForegroundTrailerModeClient(ev);
        if (curHero && curHero.id && typeof openDetails === "function") {
          const heroType = resolveHeroSlideTypeCodeClient(curHero);
          openDetails(heroType, curHero.id);
        }
      }

      function toggleHeroBackgroundTeaserAudioClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const frame = document.getElementById("heroBgVideoIframe");
        if (!frame) {
          enterHeroForegroundTrailerModeClient(ev, false);
          return;
        }
        if (heroBgTeaserMuted) {
          const vol = getSavedTrailerVolumeClient() > 0 ? getSavedTrailerVolumeClient() : saveTrailerVolumeClient(85);
          enforceHeroForegroundUnmuteClient();
          showHeroSeekRippleBadgeClient("🔊 " + vol + "%", "center");
          if (heroBgTeaserEnded || heroBgTeaserPaused) {
            resumeHeroTrailerWithBackdropShieldClient({ restartIfEnded: true });
            return;
          }
        } else {
          clearHeroUnmuteRetryTimersClient();
          heroBgTeaserUserMuted = true;
          heroBgTeaserPendingUnmute = false;
          heroBgTeaserMuted = true;
          sendYoutubeHeroTeaserCommandClient("mute");
          showHeroSeekRippleBadgeClient("🔇 Stumm", "center");
        }
        syncHeroCinemaDockUiClient();
      }

      function onHeroCinemaVolumeInputClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        wakeHeroCinemaDockClient();
        const vol = saveTrailerVolumeClient(inpEl.value);
        inpEl.style.setProperty("--vol-pct", vol + "%");
        if (vol <= 0) {
          clearHeroUnmuteRetryTimersClient();
          heroBgTeaserUserMuted = true;
          heroBgTeaserMuted = true;
          heroBgTeaserPendingUnmute = false;
          sendYoutubeHeroTeaserCommandClient("mute");
        } else {
          heroBgTeaserUserMuted = false;
          heroBgTeaserMuted = false;
          heroBgTeaserPendingUnmute = false;
          window._heroUnmuteGraceUntil = Date.now() + 2000;
          sendYoutubeHeroTeaserCommandClient("unMute");
          sendYoutubeHeroTeaserCommandClient("setVolume", [vol]);
        }
        syncHeroCinemaDockUiClient();
      }

      function adjustHeroCinemaVolumeStepClient(delta, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const numDelta = Number(delta || 0);
        if (numDelta !== 0) flashCinemaVolStepBtnClient("hero", numDelta > 0 ? "up" : "down");
        const baseVol = heroBgTeaserMuted ? 0 : getSavedTrailerVolumeClient();
        const nextVol = saveTrailerVolumeClient(baseVol + numDelta);
        if (nextVol <= 0) {
          clearHeroUnmuteRetryTimersClient();
          heroBgTeaserUserMuted = true;
          heroBgTeaserMuted = true;
          sendYoutubeHeroTeaserCommandClient("mute");
          showHeroSeekRippleBadgeClient("🔇 Stumm", "center");
        } else {
          heroBgTeaserUserMuted = false;
          heroBgTeaserMuted = false;
          window._heroUnmuteGraceUntil = Date.now() + 2000;
          sendYoutubeHeroTeaserCommandClient("unMute");
          sendYoutubeHeroTeaserCommandClient("setVolume", [nextVol]);
          showHeroSeekRippleBadgeClient("🔊 " + nextVol + "%", "center");
        }
        syncHeroCinemaDockUiClient();
      }

      function toggleHeroCinemaSubtitlesClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const nextMode = getNextTrailerCcModeClient(heroBgTeaserCcMode);
        heroBgTeaserCcMode = nextMode;
        const ccMeta = formatTrailerCcButtonMetaClient(nextMode);
        const frame = document.getElementById("heroBgVideoIframe");
        if (frame && heroBgTeaserActiveKey && Array.isArray(heroBgTeaserCandidates) && heroBgTeaserCandidates.length > 0) {
          const resumeSec = Math.max(0, Math.floor(heroBgTeaserCurTime || 0));
          const keepUnmuted = !heroBgTeaserMuted || Boolean(document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode"));
          const keepSpeed = heroBgTeaserSpeed || 1;
          heroBgTeaserStoppedByUser = false;
          mountHeroTrailerCandidateAtIndexClient(heroBgTeaserCandidateIdx || 0, keepUnmuted, resumeSec, nextMode, {
            preserveSpeed: keepSpeed,
            keepDuration: true,
            fastRevealMs: 1150,
            loadingLabel: ccMeta.toast + "…"
          });
        } else {
          applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, nextMode, heroBgTeaserActiveKey);
          showHeroSeekRippleBadgeClient(ccMeta.toast, "center");
        }
        syncHeroCinemaDockUiClient();
      }

      function cycleHeroCinemaSpeedClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        heroBgTeaserSpeed = getNextTrailerSpeedClient(heroBgTeaserSpeed);
        sendYoutubeHeroTeaserCommandClient("setPlaybackRate", [heroBgTeaserSpeed]);
        showHeroSeekRippleBadgeClient("⚡ " + heroBgTeaserSpeed + "×", "center");
        syncHeroCinemaDockUiClient();
      }

      function seekHeroCinemaRelativeClient(deltaSec, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const frame = document.getElementById("heroBgVideoIframe");
        if (!frame || !heroBgTeaserActiveKey) return;
        const maxDur = heroBgTeaserDuration > 3.5 ? Math.max(1, heroBgTeaserDuration - 3.3) : 9999;
        const nextSec = Math.max(0, Math.min(maxDur, (heroBgTeaserCurTime || 0) + Number(deltaSec || 0)));
        heroBgTeaserCurTime = nextSec;
        heroBgTeaserEnded = false;
        if (typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeHeroTeaserCommandClient("seekTo", [nextSec, true]);
        if (heroBgTeaserPaused) {
          heroBgTeaserPaused = false;
          heroBgTeaserStoppedByUser = false;
          sendYoutubeHeroTeaserCommandClient("playVideo");
        }
        scheduleHeroRevealAfterYoutubeChromeHidesClient(1150, true);
        syncHeroCinemaDockUiClient();
        showHeroSeekRippleBadgeClient(
          deltaSec < 0 ? ("⏪ " + deltaSec + "s") : ("⏩ +" + deltaSec + "s"),
          deltaSec < 0 ? "left" : "right"
        );
      }

      function restartHeroCinemaTrailerClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        const frame = document.getElementById("heroBgVideoIframe");
        if (!frame || !heroBgTeaserActiveKey) return;
        heroBgTeaserCurTime = 0;
        heroBgTeaserEnded = false;
        heroBgTeaserPaused = false;
        heroBgTeaserStoppedByUser = false;
        if (typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeHeroTeaserCommandClient("seekTo", [0, true]);
        sendYoutubeHeroTeaserCommandClient("playVideo");
        applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
        scheduleHeroRevealAfterYoutubeChromeHidesClient(1150, true);
        syncHeroCinemaDockUiClient();
        showHeroSeekRippleBadgeClient("⏮ 0:00 Neustart", "center");
      }

      function switchNextHeroTrailerCandidateManualClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        wakeHeroCinemaDockClient();
        if (!Array.isArray(heroBgTeaserCandidates) || heroBgTeaserCandidates.length <= 1) return;
        const nextIdx = (heroBgTeaserCandidateIdx + 1) % heroBgTeaserCandidates.length;
        const keepUnmuted = !heroBgTeaserMuted || Boolean(document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode"));
        heroBgTeaserStoppedByUser = false;
        mountHeroTrailerCandidateAtIndexClient(nextIdx, keepUnmuted, 0);
        syncHeroCinemaDockUiClient();
        const nextMeta = getTrailerCandidateMetaClient(heroBgTeaserCandidates[nextIdx]);
        const langSuffix = nextMeta.lang ? (" · " + nextMeta.lang.toUpperCase()) : "";
        const subSuffix = heroBgTeaserCcMode === "en" ? " · UT EN" : (heroBgTeaserCcMode === "de" ? " · UT DE" : "");
        showHeroSeekRippleBadgeClient("⏭ Clip " + (nextIdx + 1) + "/" + heroBgTeaserCandidates.length + langSuffix + subSuffix, "center");
      }

      function onHeroCinemaScrubInputClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        heroBgTeaserScrubbing = true;
        if (typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
        wakeHeroCinemaDockClient();
        heroBgTeaserChromeShieldRequired = true;
        const stageEl = document.getElementById("heroStageEl");
        if (stageEl && stageEl.classList.contains("is-trailer-foreground-mode")) {
          stageEl.classList.add("is-cinema-starting");
        } else {
          const layer = document.getElementById("heroBgVideoLayer");
          if (layer) layer.classList.remove("is-playing");
        }
        const targetSec = Math.max(0, Number(inpEl.value || 0));
        heroBgTeaserCurTime = targetSec;
        const maxDur = Number(inpEl.max) || (heroBgTeaserDuration > 0 ? Math.floor(heroBgTeaserDuration) : 120);
        const pct = maxDur > 0 ? Math.max(0, Math.min(100, (targetSec / maxDur) * 100)) : 0;
        inpEl.style.setProperty("--scrub-pct", pct.toFixed(1) + "%");
        const timeLbl = document.getElementById("heroCinemaTimeLbl");
        if (timeLbl) {
          timeLbl.textContent = heroBgTeaserDuration > 0
            ? (formatHeroTrailerDockTimeClient(targetSec) + " / " + formatHeroTrailerDockTimeClient(heroBgTeaserDuration))
            : formatHeroTrailerDockTimeClient(targetSec);
        }
      }

      function onHeroCinemaScrubChangeClient(inpEl, ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!inpEl) return;
        const maxDur = heroBgTeaserDuration > 3.5 ? Math.max(1, Math.floor(heroBgTeaserDuration - 3.3)) : 9999;
        const targetSec = Math.max(0, Math.min(maxDur, Number(inpEl.value || 0)));
        heroBgTeaserCurTime = targetSec;
        heroBgTeaserScrubbing = false;
        heroBgTeaserEnded = false;
        if (typeof cancelHeroCinemaEndcardCountdownClient === "function") {
          cancelHeroCinemaEndcardCountdownClient(true);
        }
        if (heroBgTeaserDelayedPauseTimer) {
          clearTimeout(heroBgTeaserDelayedPauseTimer);
          heroBgTeaserDelayedPauseTimer = null;
        }
        sendYoutubeHeroTeaserCommandClient("seekTo", [targetSec, true]);
        if (heroBgTeaserPaused) {
          heroBgTeaserPaused = false;
          heroBgTeaserStoppedByUser = false;
          sendYoutubeHeroTeaserCommandClient("playVideo");
        }
        scheduleHeroRevealAfterYoutubeChromeHidesClient(1150, true);
        syncHeroCinemaDockUiClient();
        wakeHeroCinemaDockClient();
      }

      function onHeroForegroundStageCatcherTapClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const stageEl = document.getElementById("heroStageEl");
        if (!stageEl) return;
        const dock = document.getElementById("heroCinemaPlayerDock");
        const wasDockIdleHidden = Boolean(dock && dock.classList.contains("is-idle-hidden"));
        wakeHeroCinemaDockClient();
        const now = Date.now();
        let clientX = 0;
        if (ev && typeof ev.clientX === "number" && ev.clientX > 0) {
          clientX = ev.clientX;
        } else if (ev && ev.changedTouches && ev.changedTouches[0]) {
          clientX = ev.changedTouches[0].clientX;
        }
        const rect = stageEl.getBoundingClientRect();
        const relX = rect.width > 0 ? ((clientX - rect.left) / rect.width) : 0.5;

        if (now - heroFgLastTapAt < 270) {
          heroFgLastTapAt = 0;
          if (heroFgTapTimer) {
            clearTimeout(heroFgTapTimer);
            heroFgTapTimer = null;
          }
          if (relX < 0.38 && heroBgTeaserActiveKey) {
            seekHeroCinemaRelativeClient(-10, ev);
          } else if (relX > 0.62 && heroBgTeaserActiveKey) {
            seekHeroCinemaRelativeClient(10, ev);
          } else if (heroBgTeaserActiveKey) {
            toggleHeroCinemaPlayPauseClient(ev);
          }
          return;
        }

        const layer = document.getElementById("heroBgVideoLayer");
        if ((stageEl.classList.contains("is-cinema-starting") || (layer && !layer.classList.contains("is-playing"))) && heroBgTeaserActiveKey && !heroBgTeaserPaused && !heroBgTeaserEnded) {
          sendYoutubeHeroTeaserCommandClient("playVideo");
          sendYoutubeHeroTeaserCommandClient("unMute");
          sendYoutubeHeroTeaserCommandClient("setVolume", [getSavedTrailerVolumeClient()]);
          applyYoutubeSubtitlesStateClient(sendYoutubeHeroTeaserCommandClient, heroBgTeaserCcMode, heroBgTeaserActiveKey);
          return;
        }

        heroFgLastTapAt = now;
        if (heroFgTapTimer) {
          clearTimeout(heroFgTapTimer);
        }
        heroFgTapTimer = setTimeout(() => {
          heroFgTapTimer = null;
          heroFgLastTapAt = 0;
          if (!heroBgTeaserActiveKey) {
            exitHeroForegroundTrailerModeClient(ev);
            return;
          }
          if (heroBgTeaserPaused && !heroBgTeaserEnded) {
            toggleHeroCinemaPlayPauseClient(ev);
            return;
          }
          if (wasDockIdleHidden && !heroBgTeaserPaused && !heroBgTeaserEnded) {
            wakeHeroCinemaDockClient();
            return;
          }
          toggleHeroCinemaPlayPauseClient(ev);
        }, 255);
      }

      function scrollToCatalogBelowHeroClient(ev, opts) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) {
          concealAndPauseHeroTrailerClient({ exitForeground: true, pauseDelayMs: 280 });
        }
        animateHeroCatalogSnapScrollClient(getHeroCatalogSnapScrollYClient(), opts);
      }

      function expandHeroSliderAndFocusClient(focusMode = "hero", allowUnhide = false) {
        if (state.heroHidden && !allowUnhide) {
          return false;
        }
        const hasSearchHero = state.isSearchMode && Array.isArray(state.items) && state.items.length >= 2;
        const hasDiscoverHero = !state.isSearchMode && (!state.currentView || state.currentView === "discover");
        if ((!hasSearchHero && !hasDiscoverHero) || !state.heroSlides || !state.heroSlides.length) {
          return false;
        }
        if (state.heroHidden) {
          toggleHeroSliderHidden(false);
        } else {
          animateHeroCatalogSnapScrollClient(0);
        }
        if (document.body) {
          document.body.classList.add("in-hero-slider");
        }
        if (typeof syncSmartPageIndicatorDomClient === "function") {
          syncSmartPageIndicatorDomClient(false);
        }
        syncExpandableDescriptionsOverflowClient();
        setTimeout(() => {
          syncExpandableDescriptionsOverflowClient();
          const allowHeroAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (focusMode === "header") {
            const topEl = document.getElementById("searchInput") || document.getElementById("sidebarToggleBtn");
            if (allowHeroAutoFocus && topEl && typeof jumpSpatialFocus === "function") jumpSpatialFocus(topEl, false, "up");
          } else {
            const playBtnHero = document.getElementById("heroBtnPlay");
            const heroTarget = (playBtnHero && playBtnHero.style.display !== "none" ? playBtnHero : null) || document.getElementById("heroBtnTrailer") || document.getElementById("heroBtnDetails") || document.getElementById("heroBtnWishlist");
            if (allowHeroAutoFocus && heroTarget && typeof jumpSpatialFocus === "function") jumpSpatialFocus(heroTarget, false, "up");
          }
          if (typeof syncSmartPageIndicatorDomClient === "function") {
            syncSmartPageIndicatorDomClient(false);
          }
        }, 70);
        return true;
      }

      if (typeof document !== "undefined" && !window._heroVisibilityGuardBound) {
        window._heroVisibilityGuardBound = true;
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            try { stopHeroRotationTimer(); } catch (_e) {}
            try { stopHeroBackgroundVideoTeaserClient(); } catch (_e) {}
            try {
              if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
                stopDetailBackgroundVideoTeaserClient();
              }
            } catch (_e) {}
          } else {
            try { startHeroRotationTimer(); } catch (_e) {}
          }
        });
      }

      function stopHeroRotationTimer() {
        if (heroRotationTimer) {
          clearInterval(heroRotationTimer);
          heroRotationTimer = null;
        }
      }

      function cleanupHeroStageOnLeaveDiscoverClient() {
        stopHeroRotationTimer();
        if (typeof stopHeroBackgroundVideoTeaserClient === "function") {
          stopHeroBackgroundVideoTeaserClient();
        }
        if (typeof syncHeroExpandedBodyClass === "function") {
          syncHeroExpandedBodyClass();
        }
      }

      function startHeroRotationTimer() {
        stopHeroRotationTimer();
        if (typeof document !== "undefined" && document.hidden) return;
        if (state && state.currentView && state.currentView !== "discover") return;
        const isEffHidden = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        if (isEffHidden || (typeof heroCurtainScrolledToCatalog !== "undefined" && heroCurtainScrolledToCatalog)) return;
        if (!Array.isArray(state.heroSlides) || state.heroSlides.length <= 1) return;
        const isTvHeroCalm = Boolean(typeof document !== "undefined" && document.body && document.body.getAttribute("data-device") === "tv");
        const intervalMs = isTvHeroCalm ? 15000 : 7000;
        heroRotationTimer = setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) return;
          if (typeof window !== "undefined" && window._tmaAppDeactivated) return;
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
            scheduleHeroBackgroundVideoTeaserClient(false);
            verifyAndSelfHealHeroStageCoverClient(curActive, scheduledHeroType, backdropUrl, posterUrl);
          }, 60);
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
                          const heroPlayTitle = hasV1HeroPlay ? v1HeroInfo.tooltip : "Direkt abspielen";
                          const trailerBtnCls = hasV1HeroPlay ? "hero-btn-info hero-action-btn" : "hero-btn-play hero-action-btn";
                          return '<button type="button" id="heroBtnPlay" class="hero-btn-play hero-action-btn"' + (hasV1HeroPlay ? '' : ' style="display:none"') + ' onclick="triggerHeroSlidePrimaryPlayClient(event)" title="' + esc(heroPlayTitle) + '"><svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg>' + esc(heroPlayLabel) + '</button>' +
                            '<button type="button" id="heroBtnTrailer" class="' + trailerBtnCls + (hero._trailerChecked && hero._hasEmbeddableTrailer === false ? ' is-trailer-unavailable' : '') + '" onclick="enterHeroForegroundTrailerModeClient(event,false)" title="' + (hero._trailerChecked && hero._hasEmbeddableTrailer === false ? 'Kein direkt abspielbarer Trailer verfügbar – YouTube-Suche öffnen' : 'Trailer direkt im Hauptslider einblenden') + '">' + (hero._trailerChecked && hero._hasEmbeddableTrailer === false ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>Trailer suchen' : '<svg class="ui-ico ui-ico-fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5v13l11-6.5z"/></svg>Trailer') + '</button>';
                        })() +
                        '<button type="button" id="heroBtnDetails" class="hero-btn-info hero-action-btn" onclick="openDetails(\\''+ heroType +'\\',' + hero.id + ')"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>Details</button>' +
                        '<button type="button" id="heroBtnWishlist" class="hero-btn-wishlist hero-action-btn ' + (isHeroSaved ? 'saved' : '') + '" data-hero-wl-key="' + heroCardKey + '" onclick="quickToggleCardWishlist(event,\\'' + heroType + '\\',' + hero.id + ')" title="' + (isHeroSaved ? 'Aus deiner Merkliste entfernen' : 'Direkt in deiner Merkliste speichern') + '">' + (isHeroSaved ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Gespeichert' : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Speichern') + '</button>' +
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
        if (!v1Lookup || !v1Lookup.entry) return null;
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
        if (typeof requestTelegramStream !== "function") {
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
                playBtnDom.setAttribute("onclick", "triggerHeroSlidePrimaryPlayClient(event)");
                playBtnDom.setAttribute("title", v1HeroInfoDom.tooltip);
                playBtnDom.replaceChildren(
                  tpSvgElClient("svg", { "class": "ui-ico ui-ico-fill", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                    tpSvgElClient("path", { d: "M7 5.5v13l11-6.5z" })
                  ]),
                  document.createTextNode(String(v1HeroInfoDom.label || ""))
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
              wlBtn.setAttribute("data-hero-wl-key", heroCardKey);
              wlBtn.setAttribute("onclick", "quickToggleCardWishlist(event,'" + heroType + "'," + hero.id + ")");
              wlBtn.setAttribute("title", isHeroSaved ? "Aus deiner Merkliste entfernen" : "Direkt in deiner Merkliste speichern");
              wlBtn.classList.toggle("saved", Boolean(isHeroSaved));
              wlBtn.replaceChildren(
                tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                  tpSvgElClient("path", { d: isHeroSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
                ]),
                document.createTextNode(isHeroSaved ? "Gespeichert" : "Speichern")
              );
            }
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
          sbBtn.classList.toggle("has-active-filters", totalActive > 0);
          sbBtn.title = totalActive > 0
            ? ("Menü & Filter öffnen (" + totalActive + " aktive Filter)")
            : "Menü, Filter, Zufall, Account, Design & Ansichtsgröße öffnen";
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
              localStorage.setItem("tma_cached_settings", JSON.stringify(state.settings));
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
            localStorage.setItem("tma_cached_settings", JSON.stringify(state.settings));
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
            localStorage.setItem("tma_cached_settings", JSON.stringify(state.settings));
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

      function pushHistory(fn) { state.history.push(fn); }
      function goBack() {
        const bodyOverlayIds = [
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
            const closeBtn = ovEl.querySelector("#tpWebCodecHintCloseBtn, #tpWebStreamCloseBtn, #tpWebStreamPlayerCloseBtn, #tpMtprotoCloseBtn, #tpEmergencyVaultCloseBtn, #tpBotNotStartedCloseBtn, #tpV1KeyringCloseBtn, .tp-close-btn, [data-close-modal='1']");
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
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
      }

      // Klick auf das TelePort Logo -> Führt direkt zur Hauptseite
      function goHome() {
        state.isSearchMode = false;
        state.searchQuery = "";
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
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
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
        loadDiscover(state.type || "m", "all", "trend", "default");
      }

      // Klick auf "Neu starten" -> Setzt auch alle aktiven Filter zurück und startet frisch auf der Hauptseite
      async function restartApp() {
        const myRestartSeq = typeof catalogViewReqSeq === "number" ? ++catalogViewReqSeq : 0;
        state.history = [];
        state.isSearchMode = false;
        state.searchQuery = "";
        state.openFilterDropdown = null;
        state.filtersCollapsedInSearch = false;
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.genreId = "all";
        state.settings = {
          includedGenres: [], excludedGenres: [],
          includedPlatforms: [], excludedPlatforms: [],
          includedEras: [], excludedEras: [],
          includedStudios: [], excludedStudios: [],
          includedFsk: [], excludedFsk: [],
          showUnreleased: false,
          onlyVipStreams: false,
          filtersActive: true
        };
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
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

      function updateSearchClearBtnVisibility() {
        const inp = document.getElementById("searchInput");
        const btn = document.getElementById("searchClearBtn") || document.querySelector(".search-clear-btn");
        if (!btn) return;
        const hasVal = Boolean(inp && inp.value && inp.value.length > 0);
        btn.classList.toggle("is-empty", !hasVal);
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
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
        state.searchFocused = false;
        state.searchMatchedCollections = [];
        state.searchMatchedUniverses = [];
        state.searchMatchedPersons = [];

        state.searchMatchedStudios = [];
        state.searchEntitiesExpanded = false;
        document.body.classList.remove("search-active-dim");
        closeAutocomplete();
        if (state.isSearchMode) goHome();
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

        const s = (state && state.settings) ? state.settings : {};
        if (s.onlyVipStreams) parts.push("VIP");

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

        const incGenres = Array.isArray(s.includedGenres) ? s.includedGenres : [];
        if (incGenres.length > 0) {
          const gLabels = incGenres.slice(0, 2);
          if (incGenres.length > 2) gLabels.push("+" + (incGenres.length - 2));
          parts.push(gLabels.join(", "));
        }

        if (Number(s.minRating) > 0) {
          parts.push("ab " + Number(s.minRating).toFixed(1) + "★");
        }
        return parts.join(" · ");
      }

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
          const topOffset = Math.max(40, Math.round(rect.bottom || 54));
          el.style.setProperty("--pull-top-offset", topOffset + "px");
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
            wheelRandomLaunching = false;
            window.__tpRandomPullJustEndedAt = Date.now();
            if (typeof triggerRandom === "function") triggerRandom();
          }, 230);
        };

        // --- A. Touch-Zug kräftig nach unten (Suchleiste/Topbar oder ganz oben am Seitenrand) ---
        document.addEventListener("touchstart", (ev) => {
          if (!ev.touches || ev.touches.length !== 1) return;
          if (isBlockedForRandomGesture()) return;
          const t = ev.target;
          if (t && typeof t.closest === "function" && t.closest(".expandable-desc-box.is-expanded")) return;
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

        // --- B. Maus-Zug kräftig nach unten an der Suchleiste/Topbar (Desktop) ---
        document.addEventListener("mousedown", (ev) => {
          if (ev.button !== 0 || isBlockedForRandomGesture()) return;
          if (!isTopBarPullHandle(ev.target)) return;
          // Text-Markierung im bereits fokussierten Suchfeld mit Inhalt nicht stören
          const inp = document.getElementById("searchInput");
          if (inp && ev.target === inp && document.activeElement === inp && String(inp.value || "").trim().length > 0) {
            return;
          }
          pullMode = "bar";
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
            if (dy > MOUSE_DEADZONE_PX && dy > Math.abs(dx) * 1.9) {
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

          applyElasticRandomOffsetClient(stagePx, pullArmed, true);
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
        if (Array.isArray(mergedRes.items) && mergedRes.items.length > 0) {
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
        state.isSearchMode = true;
        state.searchQuery = q;
        state.startPage = 1;
        state.page = 1;
        state.totalPages = Math.max(1, Number(mergedRes.totalPages) || 1);
        state.hasMorePages = Boolean(mergedRes.hasMore ?? (state.page < state.totalPages));
        state.filtersCollapsedInSearch = false;
        state.items = mergedRes.items || [];
        state.totalResults = Math.max(state.items.length, Number(mergedRes.totalResults) || state.items.length);
        updateMediaModeIndicatorDom();
        renderDiscover("🔍 Live-Suche: " + q);
        if (typeof window.notifyTvSyncViewChangedClient === "function") {
          window.notifyTvSyncViewChangedClient("search", { debounced: true });
        }
      }

      function onSearchInputLive(rawVal) {
        updateSearchClearBtnVisibility();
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
            lastAutocompleteResponseCache = null;
            lastAutocompleteQueryCache = "";
          }
          closeAutocomplete();
          return;
        }
        const acBoxOpenNow = Boolean(document.getElementById("searchAutocompleteBox")?.classList.contains("open"));
        const isTvSearchLive = Boolean(
          (document.body && document.body.dataset && document.body.dataset.device === "tv") ||
          (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
        );
        // ZERO-LEAK-DATENSCHUTZ: Wenn der lokale E2E-Katalog entschlüsselt vorliegt, wird JEDE Suche zu 100 % lokal beantwortet (150ms Debounce, 0 Worker- & 0 TMDB-Anfragen!)
        const hasStrictLocalCatalogLive = Boolean(
          typeof isStrictLocalCatalogSearchActiveClient === "function"
            ? isStrictLocalCatalogSearchActiveClient()
            : (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0)
        );
        if (hasStrictLocalCatalogLive) {
          const localDebounceMs = (typeof TP_LOCAL_SEARCH_DEBOUNCE_MS === "number" && TP_LOCAL_SEARCH_DEBOUNCE_MS > 0)
            ? TP_LOCAL_SEARCH_DEBOUNCE_MS
            : 150;
          const localChunkSize = (typeof TP_CATALOG_RENDER_CHUNK_SIZE === "number" && TP_CATALOG_RENDER_CHUNK_SIZE > 0)
            ? TP_CATALOG_RENDER_CHUNK_SIZE
            : 40;
          const strictLocalKey = "strictv1::" + String(state.searchScope || "all") + "::" + String(state.genreId || "all") + "::" + q.toLowerCase();
          if (acBoxOpenNow && lastLiveAutocompleteAppliedKey === strictLocalKey) {
            return;
          }
          const myStrictLocalSeq = ++liveSearchReqSeq;
          liveSearchDebounceTimer = setTimeout(() => {
            if (myStrictLocalSeq !== liveSearchReqSeq) return;
            const curInp = document.getElementById("searchInput");
            const curVal = curInp ? normalizeSearchQueryTextClient(curInp.value) : "";
            if (curVal !== q) return;
            const localPageRes = typeof window.getPaginatedTelePortV1SearchPageClient === "function"
              ? window.getPaginatedTelePortV1SearchPageClient(q, state.searchScope || "all", state.sort || "default", Boolean(state.bypassFilters), 1, localChunkSize)
              : { items: [], totalResults: 0, totalPages: 1, hasMore: false };
            state._v1OnlySearchMode = true;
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
              const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1);
              if (!isOfflineQueryStillCurrent()) return;
              if (localRes && localRes.ok !== false) {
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
                const localRes = await fetchLocalTmdbSearchFallbackClient(q, state.searchScope || "all", 1);
                if (!isLiveQueryStillCurrent()) return;
                if (localRes && localRes.ok !== false) {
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

      function renderAutocompleteSuggestions(q, res) {
        const box = document.getElementById("searchAutocompleteBox");
        if (!box) return;
        const cols = (res.collections || []).slice(0, 4);
        const unis = (res.universes || []).slice(0, 3);
        const studs = (res.studios || []).slice(0, 4);
        const pers = (res.persons || []).slice(0, 4);
        const media = (res.items || []).slice(0, 6);
        if (!cols.length && !unis.length && !studs.length && !pers.length && !media.length) {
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
            const isVipRow = Boolean(m.hasVipStreams || m.vipQuality || m.isTelePortV1Catalog);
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
      }
