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
        const heroVipAllowed = typeof isCurrentUserVip === "function" && isCurrentUserVip();
        const secondaryLabel = isHero ? (heroVipAllowed ? "Details & Stream" : "Details ansehen") : (hasVipStreams ? "Stream starten" : "Filminfos ansehen");
        const secondaryIcon = ((isHero && heroVipAllowed) || (!isHero && hasVipStreams)) ? CINEMA_ICONS_CLIENT.stream : CINEMA_ICONS_CLIENT.info;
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
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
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
            if (typeof clientBlockedYoutubeKeys !== "undefined") clientBlockedYoutubeKeys.add(cleanKey);
            const nextIdx = heroBgTeaserCandidateIdx + 1;
            if (nextIdx < heroBgTeaserCandidates.length) {
              mountHeroTrailerCandidateAtIndexClient(nextIdx, startUnmuted || !heroBgTeaserMuted, 0);
            } else {
              const wStageEl = document.getElementById("heroStageEl");
              const wasFgOnTimeout = Boolean(wStageEl && wStageEl.classList.contains("is-trailer-foreground-mode"));
              const timedOutHero = state.heroSlides && (state.heroSlides[state.heroIndex] || state.heroSlides[0]);
              if (timedOutHero) {
                timedOutHero._trailerChecked = true;
                timedOutHero._hasEmbeddableTrailer = false;
                timedOutHero._trailerCount = 0;
              }
              if (typeof syncHeroTrailerAvailabilityButtonClient === "function") {
                syncHeroTrailerAvailabilityButtonClient("none", 0);
              }
              stopHeroBackgroundVideoTeaserClient();
              if (wasFgOnTimeout) {
                startHeroRotationTimer();
                if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
                if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
                if (timedOutHero && typeof openYoutubeTrailerSearchFallbackClient === "function") {
                  const tYear = timedOutHero.year || (timedOutHero.release_date ? String(timedOutHero.release_date).slice(0, 4) : (timedOutHero.first_air_date ? String(timedOutHero.first_air_date).slice(0, 4) : ""));
                  openYoutubeTrailerSearchFallbackClient(timedOutHero.title || timedOutHero.name || "", tYear);
                }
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
                  const heroPlayBtnEl = document.getElementById("heroBtnPlay");
                  const heroTrBtnEl = document.getElementById("heroBtnTrailer");
                  const fbBtn = (heroPlayBtnEl && !heroPlayBtnEl.hidden && heroPlayBtnEl.style.display !== "none" ? heroPlayBtnEl : null)
                    || (heroTrBtnEl && !heroTrBtnEl.hidden && heroTrBtnEl.style.display !== "none" ? heroTrBtnEl : null)
                    || document.getElementById("heroBtnDetails");
                  if (fbBtn) jumpSpatialFocus(fbBtn, false);
                } else if (focusWasInErrStage && typeof currentSpatialEl !== "undefined" && currentSpatialEl && (typeof isSpatialElTrulyVisibleClient !== "function" || !isSpatialElTrulyVisibleClient(currentSpatialEl))) {
                  if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                  currentSpatialEl = null;
                }
                if (failedHero && typeof openYoutubeTrailerSearchFallbackClient === "function") {
                  const fYear = failedHero.year || (failedHero.release_date ? String(failedHero.release_date).slice(0, 4) : (failedHero.first_air_date ? String(failedHero.first_air_date).slice(0, 4) : ""));
                  openYoutubeTrailerSearchFallbackClient(failedHero.title || failedHero.name || "", fYear);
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
        const normalizedStatus = status === "none" ? "youtube-fallback" : String(status || "checking");
        btn.setAttribute("data-trailer-status", normalizedStatus);
        const heroPlayEl = document.getElementById("heroBtnPlay");
        const hasVisibleHeroPlay = Boolean(heroPlayEl && !heroPlayEl.hidden && heroPlayEl.style.display !== "none");
        // Trailer-Button bleibt immer sichtbar (kein Verschwinden beim Hover / nach Hintergrund-Check);
        // ohne direkten Embed-Trailer öffnet ein Klick die YouTube-/SmartTube-Suche als Fallback.
        btn.classList.remove("is-trailer-unavailable");
        btn.hidden = false;
        btn.style.display = "";
        btn.removeAttribute("aria-hidden");
        const trSvg = hasVisibleHeroPlay
          ? tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
              tpSvgElClient("path", { d: "M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10" })
            ])
          : tpSvgElClient("svg", { "class": "ui-ico ui-ico-fill", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("path", { d: "M7 5.5v13l11-6.5z" })
            ]);
        btn.replaceChildren(
          trSvg,
          tpElClient("span", { "class": "act-btn-label", text: "Trailer" })
        );
        btn.setAttribute("aria-label", "Trailer");
        if (normalizedStatus === "youtube-fallback") {
          btn.setAttribute("title", "Trailer auf YouTube / SmartTube suchen");
        } else {
          btn.setAttribute("title", count > 1 ? ("Trailer direkt im Hauptslider abspielen (" + count + " Clips verfügbar)") : "Trailer direkt im Hauptslider einblenden");
        }
        if (typeof window.scheduleSmartActionBarSyncClient === "function") {
          window.scheduleSmartActionBarSyncClient(document.getElementById("heroActionsBox"));
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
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
        const heroNetConn = (typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection)) || null;
        const isHeroLowPowerOrSaveData = Boolean(
          (typeof isTeleportLitePerfClient === "function" && isTeleportLitePerfClient()) ||
          (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient()) ||
          (document.body && (document.body.getAttribute("data-perf") === "lite" || document.body.getAttribute("data-device") === "tv")) ||
          (heroNetConn && (heroNetConn.saveData || heroNetConn.effectiveType === "slow-2g" || heroNetConn.effectiveType === "2g"))
        );
        const previewDisabled = !immediateForeground && (
          (typeof trailerPreviewEnabled !== "undefined" && !trailerPreviewEnabled) ||
          isHeroLowPowerOrSaveData ||
          Boolean(typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient())
        );
        if (hero._trailerChecked) {
          syncHeroTrailerAvailabilityButtonClient(hero._hasEmbeddableTrailer ? "available" : "none", hero._trailerCount || 0);
        } else if (previewDisabled) {
          // Wenn Hintergrund-Vorschau aus ist (oder TV / Lite-Modus / Save-Data / TV-Remote aktiv), KEINEN /details-Worker-Call & keinen versteckten YouTube-Iframe bei jeder Slide-Rotation feuern –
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
        const heroYearStr = hero.year || (hero.release_date ? String(hero.release_date).slice(0, 4) : (hero.first_air_date ? String(hero.first_air_date).slice(0, 4) : ""));
        const knownNoEmbedHero = Boolean(
          hero._trailerChecked &&
          hero._hasEmbeddableTrailer === false &&
          !(heroBgTeaserCandidates.length > 0 && heroBgTeaserCandidatesSlideKey === slideKey)
        );
        if (knownNoEmbedHero && !fromStageTap) {
          syncHeroTrailerAvailabilityButtonClient("none", 0);
          if (typeof openYoutubeTrailerSearchFallbackClient === "function") {
            openYoutubeTrailerSearchFallbackClient(hero.title || hero.name || "", heroYearStr);
          }
          return;
        }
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
          if (curHero) {
            curHero._trailerChecked = true;
            curHero._hasEmbeddableTrailer = false;
            curHero._trailerCount = 0;
          }
          syncHeroTrailerAvailabilityButtonClient("none", 0);
          syncHeroCinemaDockUiClient();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          startHeroRotationTimer();
          if (!fromStageTap) {
            const curYearStr = curHero.year || (curHero.release_date ? String(curHero.release_date).slice(0, 4) : (curHero.first_air_date ? String(curHero.first_air_date).slice(0, 4) : ""));
            if (typeof openYoutubeTrailerSearchFallbackClient === "function") {
              openYoutubeTrailerSearchFallbackClient(curHero.title || curHero.name || "", curYearStr);
            } else {
              showHudToast("🔎 Öffne Trailer-Suche auf YouTube…");
            }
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
        if (typeof renderQuickFilterPillsBarClient === "function") {
          try { renderQuickFilterPillsBarClient(); } catch (_qfe) {}
        }
      }
