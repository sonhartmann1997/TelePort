      function openTeleportTelegramLoginDirectClient() {
        try {
          if (window.TelePortNative && typeof window.TelePortNative.openNativeTdlibQrLogin === "function") {
            window.TelePortNative.openNativeTdlibQrLogin();
            return;
          }
          if (typeof openAccountModal === "function") {
            openAccountModal();
            return;
          }
          showHudToast("⚠️ Anmelde-Dialog ist aktuell nicht verfügbar. Bitte Seite neu laden.");
        } catch (err) {
          showHudToast("⚠️ Telegram-Anmeldung konnte nicht geöffnet werden: " + (err?.message || "unbekannter Fehler"));
        }
      }

      function openTeleportKeySetupDirectClient() {
        try {
          if (window.TelePortNative && typeof window.TelePortNative.openNativeSasPairingOverlay === "function") {
            window.TelePortNative.openNativeSasPairingOverlay();
            return;
          }
          if (typeof window.openTeleportV1KeyringModalClient === "function") {
            const st = getTeleportSystemStatusClient();
            window.openTeleportV1KeyringModalClient(st && !st.keyReady ? "recovery" : "devices");
            return;
          }
          if (typeof openAccountModal === "function") {
            openAccountModal();
            return;
          }
          showHudToast("⚠️ Schlüssel-Einrichtung ist im Offline-Modus ohne App-Modul nicht verfügbar.");
        } catch (err) {
          showHudToast("⚠️ Schlüssel-Einrichtung konnte nicht geöffnet werden: " + (err?.message || "unbekannter Fehler"));
        }
      }

      function dismissTeleportStatusBannerClient() {
        window._tpStatusBannerDismissed = true;
        stopDeviceOnboardingTimersClient();
        const mount = document.getElementById("tpStatusAmpelBannerMount");
        if (mount) tpClearElClient(mount);
        if (typeof _tpK3OnboardingState === "object" && _tpK3OnboardingState) _tpK3OnboardingState.expanded = false;
        if (document.body) document.body.classList.remove("tp-onboarding-card-visible", "tp-k3-sheet-open");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function getTeleportCatalogSyncProgressClient() {
        try {
          if (window._tpCatalogSyncProgressState && typeof window._tpCatalogSyncProgressState === "object") {
            return window._tpCatalogSyncProgressState;
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getSyncProgressState === "function") {
            return window.TelePortCatalog.getSyncProgressState();
          }
        } catch (_e) {}
        return {
          active: false,
          phase: "idle",
          loadedCount: 0,
          upsertedInRun: 0,
          currentRev: 0,
          headRev: 0,
          percent: 0,
          isInitialSync: false
        };
      }

      const TP_SYNC_PROGRESS_MIN_PAINT_INTERVAL_MS = 250;
      let _tpSyncProgressRafId = 0;
      let _tpSyncProgressThrottleTimer = null;
      let _tpSyncProgressLastPaintAt = 0;
      let _tpSyncProgressPendingState = null;

      function formatTeleportCatalogSyncProgressDisplayClient(progress) {
        const loadedCount = Math.max(0, Number((progress && progress.loadedCount) || 0));
        const headRev = Math.max(0, Number((progress && progress.headRev) || 0));
        const totalEstimate = Math.max(loadedCount, Number((progress && progress.totalEstimate) || 0), headRev);
        const rawPct = Number((progress && progress.percent) || 0);
        const computedPct = totalEstimate > 0 && rawPct <= 0
          ? Math.round((loadedCount / totalEstimate) * 100)
          : Math.round(rawPct);
        const pct = Math.max(1, Math.min(99, computedPct));
        const chunkIndex = Math.max(0, Number((progress && progress.chunkIndex) || 0));
        const chunkTotal = Math.max(0, Number((progress && progress.chunkTotal) || 0));
        const isTurbo = Boolean(progress && (progress.mode === "r2_turbo" || (progress.mode === "snapshot" && chunkTotal > 0)));
        const hasDeterminatePct = (isTurbo && chunkTotal > 0) || (totalEstimate > 0 && pct >= 1);
        const loadedStr = loadedCount.toLocaleString("de-DE");
        const labelText = (isTurbo && chunkTotal > 0)
          ? ("Lade VIP-Katalog im Turbo-Modus: Paket " + Math.max(1, chunkIndex) + " / " + chunkTotal + " · " + pct + " %")
          : (totalEstimate > 0
              ? ("Katalog wird lokal entschlüsselt: " + loadedStr + " / " + totalEstimate.toLocaleString("de-DE") + " Titel (" + pct + " %)")
              : ("Katalog wird lokal entschlüsselt: " + loadedStr + " Titel geladen…"));
        return {
          loadedCount,
          totalEstimate,
          pct,
          isTurbo,
          hasDeterminatePct,
          labelText,
          pctText: hasDeterminatePct ? (pct + " %") : "Lädt…"
        };
      }

      function renderTeleportKeyReceivedBannerHtmlClient() {
        if (!isKeyReceivedBannerActiveClient()) return "";
        return '<div class="tp-key-received-banner" id="tpKeyReceivedBanner" role="status" aria-live="polite">' +
          '<span class="ui-inline">' + uiIcoClient("check", "ui-ico-sm") + '<span>VIP-Zugang aktiv — dein Katalog wird geladen…</span></span>' +
        '</div>';
      }

      function dismissTeleportKcommitDiagClient() {
        _tpDeviceOnboardingState.kcommitMismatchDiag = null;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.dismissTeleportKcommitDiagClient = dismissTeleportKcommitDiagClient;

      function renderTeleportKcommitMismatchCardHtmlClient(opts) {
        const diag = _tpDeviceOnboardingState.kcommitMismatchDiag;
        if (!diag) return "";
        const compact = Boolean(opts && opts.compact);
        const msg = String(diag.message || "Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen");
        return '<div class="tp-kcommit-diag-card" id="tpKcommitMismatchDiagCard" role="alert">' +
          '<div class="tp-kcommit-diag-title">' +
            uiIcoClient("alert", "ui-ico-sm") +
            '<span>Schlüssel passt nicht zur Datenbank (GCM_V2_KCOMMIT_MISMATCH)</span>' +
          '</div>' +
          '<p class="tp-kcommit-diag-desc">' + esc(msg) + '</p>' +
          '<div class="tp-kcommit-diag-actions">' +
            '<button type="button" class="btn amber ui-inline tp-onboard-touch-btn" onclick="openTeleportKeySetupDirectClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Schlüssel / Backup prüfen</span></button>' +
            (!compact ? '<button type="button" class="btn ui-inline tp-onboard-touch-btn" onclick="dismissTeleportKcommitDiagClient()"><span>Hinweis schließen</span></button>' : '') +
          '</div>' +
        '</div>';
      }

      function renderTeleportCatalogSyncProgressHtmlClient(progress) {
        if (!progress || !progress.active) return "";
        const display = formatTeleportCatalogSyncProgressDisplayClient(progress);
        return '<div class="tp-catalog-sync-progress' + (display.isTurbo ? ' is-turbo' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + (display.hasDeterminatePct ? display.pct : 0) + '" aria-label="Katalog-Synchronisierung">' +
          '<div class="tp-catalog-sync-progress-head">' +
            '<span class="tp-catalog-sync-progress-label">' + esc(display.labelText) + '</span>' +
            '<span class="tp-catalog-sync-progress-pct">' + esc(display.pctText) + '</span>' +
          '</div>' +
          '<div class="tp-catalog-sync-progress-track">' +
            '<div class="tp-catalog-sync-progress-fill' + (display.hasDeterminatePct ? '' : ' is-indeterminate') + '" style="width:' + (display.hasDeterminatePct ? display.pct : 38) + '%"></div>' +
          '</div>' +
        '</div>';
      }

      function paintTeleportCatalogSyncProgressNodesClient(nextState) {
        if (!nextState || !nextState.active) return;
        const nodes = document.querySelectorAll(".tp-catalog-sync-progress");
        if (!nodes || nodes.length === 0) return;
        const display = formatTeleportCatalogSyncProgressDisplayClient(nextState);
        nodes.forEach((box) => {
          box.classList.toggle("is-turbo", Boolean(display.isTurbo));
          box.setAttribute("aria-valuenow", String(display.hasDeterminatePct ? display.pct : 0));
          const lbl = box.querySelector(".tp-catalog-sync-progress-label");
          if (lbl && lbl.textContent !== display.labelText) lbl.textContent = display.labelText;
          const pctEl = box.querySelector(".tp-catalog-sync-progress-pct");
          if (pctEl && pctEl.textContent !== display.pctText) pctEl.textContent = display.pctText;
          const fillEl = box.querySelector(".tp-catalog-sync-progress-fill");
          if (fillEl) {
            fillEl.classList.toggle("is-indeterminate", !display.hasDeterminatePct);
            const targetWidth = (display.hasDeterminatePct ? display.pct : 38) + "%";
            if (fillEl.style.width !== targetWidth) fillEl.style.width = targetWidth;
          }
        });
      }

      function scheduleThrottledSyncProgressPaintClient(nextState) {
        _tpSyncProgressPendingState = nextState;
        const runRafPaint = () => {
          _tpSyncProgressRafId = 0;
          const latest = _tpSyncProgressPendingState;
          _tpSyncProgressPendingState = null;
          if (!latest || !latest.active) return;
          _tpSyncProgressLastPaintAt = Date.now();
          paintTeleportCatalogSyncProgressNodesClient(latest);
        };
        const now = Date.now();
        const elapsed = now - _tpSyncProgressLastPaintAt;
        if (elapsed >= TP_SYNC_PROGRESS_MIN_PAINT_INTERVAL_MS) {
          if (_tpSyncProgressThrottleTimer) {
            clearTimeout(_tpSyncProgressThrottleTimer);
            _tpSyncProgressThrottleTimer = null;
          }
          if (!_tpSyncProgressRafId) {
            if (typeof requestAnimationFrame === "function") {
              _tpSyncProgressRafId = requestAnimationFrame(runRafPaint);
            } else {
              runRafPaint();
            }
          }
          return;
        }
        if (!_tpSyncProgressThrottleTimer) {
          const waitMs = Math.max(16, TP_SYNC_PROGRESS_MIN_PAINT_INTERVAL_MS - elapsed);
          _tpSyncProgressThrottleTimer = setTimeout(() => {
            _tpSyncProgressThrottleTimer = null;
            if (!_tpSyncProgressRafId) {
              if (typeof requestAnimationFrame === "function") {
                _tpSyncProgressRafId = requestAnimationFrame(runRafPaint);
              } else {
                runRafPaint();
              }
            }
          }, waitMs);
        }
      }

      function updateTeleportCatalogSyncProgressDomClient(progress) {
        const prevActive = Boolean(window._tpCatalogSyncProgressState && window._tpCatalogSyncProgressState.active);
        const nextState = progress && typeof progress === "object"
          ? {
              active: Boolean(progress.active),
              phase: String(progress.phase || "idle"),
              loadedCount: Math.max(0, Number(progress.loadedCount || 0)),
              upsertedInRun: Math.max(0, Number(progress.upsertedInRun || 0)),
              currentRev: Math.max(0, Number(progress.currentRev || 0)),
              headRev: Math.max(0, Number(progress.headRev || 0)),
              totalEstimate: Math.max(0, Number(progress.totalEstimate || progress.headRev || 0)),
              percent: Math.max(0, Math.min(100, Number(progress.percent || 0))),
              isInitialSync: Boolean(progress.isInitialSync),
              errorCode: progress.errorCode ? String(progress.errorCode) : null,
              kcommitMismatchCount: Math.max(0, Number(progress.kcommitMismatchCount || 0)),
              errorMessage: progress.errorMessage ? String(progress.errorMessage) : ""
            }
          : null;
        window._tpCatalogSyncProgressState = nextState;

        if (!nextState) return;
        const resumeSt = window._tpCatalogSyncResumeState;
        const errCodeUpper = String(nextState.errorCode || "").toUpperCase();
        if (nextState.errorCode === "GCM_V2_KCOMMIT_MISMATCH") {
          _tpDeviceOnboardingState.kcommitMismatchDiag = {
            message: nextState.errorMessage || "Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen",
            mismatchCount: nextState.kcommitMismatchCount || 5,
            at: Date.now()
          };
          window._tpStatusBannerDismissed = false;
        } else if (nextState.active || (nextState.phase === "done" && nextState.loadedCount > 0)) {
          _tpDeviceOnboardingState.kcommitMismatchDiag = null;
        }
        if (resumeSt) {
          if (nextState.active) {
            if (nextState.currentRev > 0) resumeSt.currentRev = nextState.currentRev;
            if (nextState.headRev > 0) resumeSt.headRev = nextState.headRev;
            if (nextState.loadedCount > 0) resumeSt.loadedCount = nextState.loadedCount;
            if (nextState.totalEstimate > 0) resumeSt.totalEstimate = nextState.totalEstimate;
          } else if (nextState.phase === "done" && (nextState.headRev === 0 || nextState.currentRev >= nextState.headRev)) {
            resumeSt.interrupted = false;
            resumeSt.reason = "";
            resumeSt.currentRev = nextState.currentRev;
            resumeSt.headRev = nextState.headRev;
            resumeSt.loadedCount = nextState.loadedCount;
            resumeSt.totalEstimate = nextState.totalEstimate;
            resumeSt.dismissed = false;
          } else if (
            (nextState.phase === "offline" || nextState.phase === "error") &&
            nextState.errorCode !== "GCM_V2_KCOMMIT_MISMATCH"
          ) {
            resumeSt.interrupted = true;
            resumeSt.reason = nextState.phase;
            resumeSt.currentRev = Math.max(nextState.currentRev, resumeSt.currentRev || 0);
            resumeSt.headRev = Math.max(nextState.headRev, resumeSt.headRev || 0);
            resumeSt.loadedCount = Math.max(nextState.loadedCount, resumeSt.loadedCount || 0);
            resumeSt.totalEstimate = Math.max(nextState.totalEstimate, resumeSt.totalEstimate || 0);
            resumeSt.at = Date.now();
            resumeSt.dismissed = false;
            window._tpStatusBannerDismissed = false;
            if (errCodeUpper.includes("429") || errCodeUpper.includes("RATE_LIMIT") || errCodeUpper.includes("D1_DAILY_WRITE_LIMIT")) {
              notifyTelePortRateLimitClient({
                status: errCodeUpper.includes("D1_DAILY_WRITE_LIMIT") ? 503 : 429,
                code: errCodeUpper.includes("D1_DAILY_WRITE_LIMIT") ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : "RATE_LIMITED",
                retryAfterMs: errCodeUpper.includes("D1_DAILY_WRITE_LIMIT") ? 60000 : 15000,
                message: nextState.errorMessage || "",
                source: "catalog_sync"
              });
            } else if (errCodeUpper.includes("401") || errCodeUpper.includes("UNAUTHORIZED")) {
              handleTelePortSessionExpiredClient({ status: 401, source: "catalog_sync" });
            }
          }
        }
        const nodes = document.querySelectorAll(".tp-catalog-sync-progress");
        if (nextState.active && nodes.length > 0 && prevActive) {
          scheduleThrottledSyncProgressPaintClient(nextState);
          return;
        }
        if (!nextState.active) {
          if (_tpSyncProgressThrottleTimer) {
            clearTimeout(_tpSyncProgressThrottleTimer);
            _tpSyncProgressThrottleTimer = null;
          }
          if (_tpSyncProgressRafId && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(_tpSyncProgressRafId);
            _tpSyncProgressRafId = 0;
          }
          _tpSyncProgressPendingState = null;
        }
        if (nextState.active) {
          window._tpStatusBannerDismissed = false;
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }

      function renderTeleportRateLimitBannerHtmlClient() {
        const st = window._tpRateLimitCooldownState;
        const remSec = getTelePortRateLimitRemainingSecClient();
        if (!st || !st.active || remSec <= 0) return "";
        const isD1 = String(st.code || "").toUpperCase().includes("D1_DAILY_WRITE_LIMIT_EXCEEDED");
        const title = isD1
          ? "Datenbank-Tageslimit erreicht (503)"
          : "Kurz pausiert — zu viele Anfragen (429)";
        const sub = isD1
          ? "Lesezugriffe & Offline-Katalog bleiben nutzbar. Schreibvorgänge kurz zurückgestellt."
          : "Automatische Anfragen sind kurz gedrosselt, um deinen Account zu schützen.";
        return '<div class="tp-status-ampel-banner is-warn" id="tpRateLimitBanner" role="status" aria-live="polite" style="margin-bottom:8px">' +
          '<div class="tp-status-ampel-banner-items" style="flex:1;min-width:220px">' +
            '<span class="tp-status-ampel-chip is-warn">' +
              '<span class="tp-status-dot is-warn" aria-hidden="true"></span>' +
              '<span class="tp-status-ampel-chip-label">' + esc(title) + '</span>' +
              '<span data-tp-rate-limit-countdown="1" style="font-variant-numeric:tabular-nums;font-weight:800;color:#fbbf24">Nächster Versuch in ' + remSec + ' s…</span>' +
            '</span>' +
            '<span style="font-size:11.5px;color:var(--muted)">' + esc(sub) + '</span>' +
          '</div>' +
          '<div class="tp-status-ampel-banner-actions">' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTelePortRateLimitBannerClient()" title="Hinweis ausblenden" aria-label="Hinweis ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
          '</div>' +
        '</div>';
      }

      function renderTeleportSessionExpiredBannerHtmlClient() {
        const st = window._tpSessionExpiredState;
        if (!st || !st.expired || st.dismissed) return "";
        const localCount = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        const catalogHint = localCount > 0
          ? ("Dein lokaler Offline-Katalog (" + localCount.toLocaleString("de-DE") + " Titel) bleibt weiterhin sichtbar.")
          : "Lokale Daten bleiben erhalten.";
        return '<div class="tp-status-ampel-banner is-warn" id="tpSessionExpiredBanner" role="status" aria-live="polite" style="margin-bottom:8px">' +
          '<div class="tp-status-ampel-banner-items" style="flex:1;min-width:220px">' +
            '<span class="tp-status-ampel-chip is-warn">' +
              '<span class="tp-status-dot is-warn" aria-hidden="true"></span>' +
              '<span class="tp-status-ampel-chip-label">Sitzung abgelaufen — erneut anmelden</span>' +
            '</span>' +
            '<span style="font-size:11.5px;color:var(--muted)">' + esc(catalogHint) + '</span>' +
          '</div>' +
          '<div class="tp-status-ampel-banner-actions">' +
            '<button type="button" class="btn blue ui-inline" onclick="openTeleportTelegramLoginDirectClient()">' + uiIcoClient("user", "ui-ico-xs") + '<span>Erneut anmelden</span></button>' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTelePortSessionExpiredBannerClient()" title="Hinweis ausblenden" aria-label="Hinweis ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
          '</div>' +
        '</div>';
      }

      function renderTeleportStorageQuotaBannerHtmlClient() {
        const st = window._tpStorageQuotaState;
        if (!st || !st.degraded || st.dismissed) return "";
        return '<div class="tp-status-ampel-banner is-warn" id="tpStorageQuotaBanner" role="status" style="margin-bottom:8px">' +
          '<div class="tp-status-ampel-banner-items" style="flex:1;min-width:220px">' +
            '<span class="tp-status-ampel-chip is-warn">' +
              '<span class="tp-status-dot is-warn" aria-hidden="true"></span>' +
              '<span class="tp-status-ampel-chip-label">Privater Modus / Speicher voll — lokale Cache-Größe reduziert</span>' +
            '</span>' +
          '</div>' +
          '<div class="tp-status-ampel-banner-actions">' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTelePortStorageQuotaNoticeClient()" title="Hinweis ausblenden" aria-label="Hinweis ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
          '</div>' +
        '</div>';
      }

      function renderTeleportSyncResumeBannerHtmlClient(st, syncActive) {
        const rs = window._tpCatalogSyncResumeState;
        if (!rs || !rs.interrupted || rs.dismissed || syncActive) return "";
        if (!st || !st.keyReady) return "";
        const curNum = Math.max(0, Number(rs.currentRev || rs.loadedCount || 0));
        const headNum = Math.max(curNum, Number(rs.headRev || rs.totalEstimate || 0));
        const progressLabel = headNum > 0
          ? ("Sync fortsetzen (ab " + curNum.toLocaleString("de-DE") + " / " + headNum.toLocaleString("de-DE") + ")")
          : (curNum > 0 ? ("Sync fortsetzen (ab " + curNum.toLocaleString("de-DE") + ")") : "Sync fortsetzen");
        const isOfflineReason = rs.reason === "offline" || (typeof navigator !== "undefined" && navigator.onLine === false);
        const descText = isOfflineReason
          ? "Verbindung während des Katalog-Syncs unterbrochen — setzt nahtlos ab dem letzten Stand fort, sobald Netz verfügbar ist."
          : "Katalog-Sync wurde unterbrochen — setzt nahtlos ab dem letzten lokal gespeicherten Stand fort.";
        return '<div class="tp-status-ampel-banner is-warn" id="tpCatalogSyncResumeBanner" role="status" style="margin-bottom:8px">' +
          '<div class="tp-status-ampel-banner-items" style="flex:1;min-width:220px">' +
            '<span class="tp-status-ampel-chip is-warn">' +
              '<span class="tp-status-dot is-warn" aria-hidden="true"></span>' +
              '<span class="tp-status-ampel-chip-label">' + (isOfflineReason ? 'Offline / Sync pausiert' : 'Sync unterbrochen') + '</span>' +
            '</span>' +
            '<span style="font-size:11.5px;color:var(--muted)">' + esc(descText) + '</span>' +
          '</div>' +
          '<div class="tp-status-ampel-banner-actions">' +
            '<button type="button" class="btn amber ui-inline" onclick="resumeTeleportCatalogSyncClient(this)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>' + esc(progressLabel) + '</span></button>' +
            '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTelePortSyncResumeBannerClient()" title="Hinweis ausblenden" aria-label="Hinweis ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
          '</div>' +
        '</div>';
      }

      function renderTeleportStatusAmpelHtmlClient(opts) {
        const bannerMode = Boolean(opts && opts.bannerMode);
        const st = getTeleportSystemStatusClient();
        const syncProg = getTeleportCatalogSyncProgressClient();
        const syncActive = Boolean(syncProg && syncProg.active);
        const syncBarHtml = renderTeleportCatalogSyncProgressHtmlClient(syncProg);
        const keyReceivedBannerHtml = renderTeleportKeyReceivedBannerHtmlClient();
        const kcommitDiagHtml = renderTeleportKcommitMismatchCardHtmlClient({ compact: false });
        const hardeningBannersHtml =
          '<div id="' + (bannerMode ? 'tpLifecycleCardsBannerMount' : 'tpLifecycleCardsSettingsMount') + '"></div>' +
          renderTeleportRateLimitBannerHtmlClient() +
          renderTeleportSessionExpiredBannerHtmlClient() +
          renderTeleportStorageQuotaBannerHtmlClient() +
          renderTeleportSyncResumeBannerHtmlClient(st, syncActive);

        // 1. Server
        const serverLabel = st.serverOnline ? "Verbunden" : "Offline-Modus";
        const serverClass = st.serverOnline ? "is-ok" : "is-warn";
        const serverSubText = st.serverOnline
          ? "Live-Verbindung zum TelePort-Server ist aktiv."
          : "Server aktuell nicht erreichbar – lokale Daten bleiben verfügbar.";

        // 2. Konto
        const authUserLabel = (state && state.authUser)
          ? (state.authUser.tgUsername ? ("@" + state.authUser.tgUsername) : (state.authUser.firstName || ""))
          : "";
        const kontoLabel = st.telegramConnected
          ? (authUserLabel ? ("Verbunden · " + authUserLabel) : "Verbunden")
          : "Anmeldung nötig";
        const kontoClass = st.telegramConnected ? "is-ok" : "is-err";
        const kontoSubText = st.telegramConnected
          ? "Dein Konto ist angemeldet – Merkliste &amp; Synchronisierung sind aktiv."
          : "Melde dich an, um deine private Bibliothek &amp; Merkliste zu laden.";

        // 3. Bibliothek (mit echter Titel-Anzahl)
        const effectiveCatalogCount = syncActive
          ? Math.max(st.catalogItemsCount, Number(syncProg.loadedCount || 0))
          : st.catalogItemsCount;
        const catalogCountLabel = effectiveCatalogCount + " Titel";
        const hasSplitCounts = Boolean((st.catalogMovieCount + st.catalogSeriesCount) > 0 && effectiveCatalogCount === (st.catalogMovieCount + st.catalogSeriesCount));
        const libraryLabel = !st.keyReady
          ? "Schlüssel fehlt"
          : (syncActive
              ? ("Synchronisiere… · " + catalogCountLabel)
              : (effectiveCatalogCount > 0 ? ("Bereit · " + catalogCountLabel) : "0 Titel geladen"));
        const libraryClass = !st.keyReady
          ? "is-err"
          : (syncActive || effectiveCatalogCount === 0 ? "is-warn" : "is-ok");
        const librarySubText = !st.keyReady
          ? "Film-Schlüssel fehlt noch auf diesem Gerät – jetzt mit 1 Klick einrichten."
          : (syncActive
              ? "Bibliothek wird gerade lokal im Browser entschlüsselt – bitte einen Moment Geduld."
              : (effectiveCatalogCount === 0
                  ? "Schlüssel ist bereit, aber es sind noch keine Titel lokal gespeichert."
                  : (hasSplitCounts
                      ? ("Lokal entschlüsselt: " + st.catalogMovieCount + (st.catalogMovieCount === 1 ? " Film" : " Filme") + " · " + st.catalogSeriesCount + (st.catalogSeriesCount === 1 ? " Serie" : " Serien") + ".")
                      : "Verschlüsselte Bibliothek lokal entschlüsselt &amp; sofort verfügbar.")));

        // 4. Wiedergabe
        const pbClass = st.playbackState === "ok"
          ? "is-ok"
          : (st.playbackState === "err" ? "is-err" : "is-warn");
        let pbLabel = "Wiedergabe bereit";
        let pbSubText = "Direkt-Wiedergabe ist startklar.";
        let pbRepairBtnHtml = "";
        if (st.playbackReason === "ready") {
          pbLabel = "Wiedergabe bereit";
          pbSubText = st.isNativeApk
            ? "Nativer Player &amp; Direkt-Wiedergabe sind startklar."
            : (st.tgApiStatus && st.tgApiStatus.source === "custom"
                ? "Direkt-Wiedergabe im Browser ist startklar (eigene Client-API lokal verschlüsselt aktiv)."
                : "Direkt-Wiedergabe im Browser ist startklar.");
        } else if (st.playbackReason === "sw_unsupported") {
          pbLabel = "Browser öffnen nötig";
          pbSubText = "Diese In-App-Ansicht blockiert verschlüsseltes Web-Streaming. Öffne TelePort direkt im Browser.";
          pbRepairBtnHtml = '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="showTelePortBrowserStreamRequiredDialogClient()">' + uiIcoClient("globe", "ui-ico-xs") + '<span>Im Browser öffnen</span></button></div>';
        } else if (st.playbackReason === "sw_activating") {
          pbLabel = "Player aktivieren";
          pbSubText = "Der lokale Stream-Worker wird gerade initialisiert oder wartet auf Aktivierung.";
          pbRepairBtnHtml = '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="repairTeleportPlaybackReadyClient(this)">' + uiIcoClient("bolt", "ui-ico-xs") + '<span>Wiedergabe aktivieren</span></button></div>';
        } else if (st.playbackReason === "needs_api_wizard") {
          pbLabel = "Einrichtung beim 1. Stream";
          pbSubText = "Auf dem Server ist keine Telegram Client-API hinterlegt. Beim ersten Stream hilft dir unser 3-Schritt-Assistent (lokal verschlüsselt im Browser).";
          pbRepairBtnHtml = '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTgApiSetupWizardClient({reason:\\'settings\\'})">' + uiIcoClient("key", "ui-ico-xs") + '<span>In 3 Schritten einrichten</span></button></div>';
        } else if (st.playbackReason === "needs_tdlib_login") {
          pbLabel = "Telegram verbinden";
          pbSubText = "Für die Direkt-Wiedergabe auf diesem Gerät bitte einmalig mit Telegram verbinden.";
          pbRepairBtnHtml = '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTeleportTelegramLoginDirectClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Telegram verbinden</span></button></div>';
        } else if (st.playbackReason === "needs_account") {
          pbLabel = "Wartet auf Konto";
          pbSubText = "Melde dich zuerst an – danach wird die Wiedergabe automatisch geprüft.";
          pbRepairBtnHtml = '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTeleportTelegramLoginDirectClient()">' + uiIcoClient("user", "ui-ico-xs") + '<span>Jetzt anmelden</span></button></div>';
        } else if (st.playbackReason === "offline_api_optional") {
          pbLabel = "Offline-Prüfung";
          pbSubText = "Server nicht erreichbar – du kannst eigene Telegram Client-API-Daten optional lokal einrichten.";
          pbRepairBtnHtml = '<div><button type="button" class="btn ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTgApiSetupWizardClient({reason:\\'settings\\'})">' + uiIcoClient("key", "ui-ico-xs") + '<span>Lokal einrichten</span></button></div>';
        } else {
          pbLabel = "Wird geprüft…";
          pbSubText = "Prüfe, ob die Direkt-Wiedergabe sofort startklar ist.";
          pbRepairBtnHtml = '<div><button type="button" class="btn ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="repairTeleportPlaybackReadyClient(this)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Status prüfen</span></button></div>';
        }

        const hasAnyError = Boolean(!st.keyReady || !st.telegramConnected);
        const bannerSeverityClass = hasAnyError ? "is-err" : "is-warn";

        if (bannerMode) {
          if (kcommitDiagHtml) {
            return hardeningBannersHtml + kcommitDiagHtml;
          }
          if (st.loggedInAwaitingKey && !syncActive) {
            if (window._tpStatusBannerDismissed) return hardeningBannersHtml;
            return hardeningBannersHtml + renderDeviceKeyOnboardingCardHtmlClient(st);
          }
          if (keyReceivedBannerHtml && !hasAnyError) {
            return hardeningBannersHtml + keyReceivedBannerHtml + syncBarHtml;
          }
          if (syncActive && !hasAnyError) {
            return hardeningBannersHtml + syncBarHtml;
          }
          const showEmptyKeyResyncHint = Boolean(st.keyReady && effectiveCatalogCount === 0 && st.serverOnline);
          if ((!st.hasAnyMissing && !syncActive && !showEmptyKeyResyncHint) || (window._tpStatusBannerDismissed && !syncActive)) {
            return hardeningBannersHtml;
          }
          let slimDotClass = "is-warn";
          let slimHeadline = "Einrichtung offen";
          let slimDetail = "Konto & Schlüssel fehlen";
          if (!st.serverOnline) {
            slimDotClass = "is-warn";
            slimHeadline = "Offline-Modus";
            slimDetail = "Lokale Daten aktiv";
          } else if (!st.telegramConnected && !st.keyReady) {
            slimDotClass = "is-warn";
            slimHeadline = "Einrichtung offen";
            slimDetail = "Konto & Schlüssel fehlen";
          } else if (!st.telegramConnected) {
            slimDotClass = "is-warn";
            slimHeadline = "Anmeldung nötig";
            slimDetail = "Konto verbinden";
          } else if (!st.keyReady) {
            slimDotClass = "is-warn";
            slimHeadline = "Schlüssel fehlt";
            slimDetail = "Film-Schlüssel einrichten";
          } else if (showEmptyKeyResyncHint && !syncActive) {
            slimDotClass = "is-warn";
            slimHeadline = "0 Titel geladen";
            slimDetail = "Bibliothek synchronisieren";
          } else if (syncActive) {
            slimDotClass = "is-ok";
            slimHeadline = "Synchronisiere…";
            slimDetail = catalogCountLabel;
          }

          let slimActionBtnsHtml = "";
          if (!st.serverOnline && st.isNativeApk) {
            slimActionBtnsHtml += '<button type="button" class="tp-status-slim-btn is-accent" onclick="openNativeApkServerSettingsClient()">Server-URL</button>';
          } else {
            if (!st.telegramConnected) {
              slimActionBtnsHtml += '<button type="button" class="tp-status-slim-btn is-primary" onclick="openTeleportTelegramLoginDirectClient()">Anmelden</button>';
            }
            if (!st.keyReady) {
              const keyBtnCls = st.telegramConnected ? "is-primary" : "is-subtle";
              const keyBtnShort = st.telegramConnected ? "Schlüssel" : "Key";
              const keyBtnWide = "Schlüssel";
              slimActionBtnsHtml += '<button type="button" class="tp-status-slim-btn ' + keyBtnCls + '" onclick="openTeleportKeySetupDirectClient()" title="Film-Schlüssel einrichten"><span class="tp-lbl-short">' + keyBtnShort + '</span><span class="tp-lbl-wide">' + keyBtnWide + '</span></button>';
            } else if (showEmptyKeyResyncHint && !syncActive) {
              slimActionBtnsHtml += '<button type="button" class="tp-status-slim-btn is-primary" onclick="forceFullTeleportCatalogResyncClient(this)">Sync</button>';
            }
          }

          return hardeningBannersHtml + '<div class="tp-status-ampel-banner is-slim ' + (syncActive && !hasAnyError ? 'is-warn' : bannerSeverityClass) + '" role="status">' +
            '<div class="tp-status-slim-row">' +
              '<button type="button" class="tp-status-slim-trigger" onclick="loadSettingsView()" title="Verbindungsstatus &amp; Einstellungen öffnen">' +
                '<span class="tp-status-dot ' + slimDotClass + '" aria-hidden="true"></span>' +
                '<span class="tp-status-slim-title">' + esc(slimHeadline) + '</span>' +
                '<span class="tp-status-slim-sep" aria-hidden="true">·</span>' +
                '<span class="tp-status-slim-detail">' + esc(slimDetail) + '</span>' +
              '</button>' +
              '<div class="tp-status-ampel-banner-actions">' +
                slimActionBtnsHtml +
                '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTeleportStatusBannerClient()" title="Hinweis ausblenden" aria-label="Hinweis ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
              '</div>' +
            '</div>' +
            syncBarHtml +
          '</div>';
        }

        const allGreenSettings = Boolean(serverClass === "is-ok" && kontoClass === "is-ok" && libraryClass === "is-ok" && pbClass === "is-ok");
        const hasAnySettingsErr = Boolean(kontoClass === "is-err" || libraryClass === "is-err" || pbClass === "is-err");
        const cardBorderColor = allGreenSettings
          ? "rgba(16,185,129,0.38)"
          : (hasAnySettingsErr ? "rgba(248,113,113,0.45)" : "rgba(245,158,11,0.42)");
        const summaryPillHtml = allGreenSettings
          ? '<span style="font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(52,211,153,0.38)">Alles bereit</span>'
          : (hasAnySettingsErr
              ? '<span style="font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;background:rgba(248,113,113,0.16);color:#fca5a5;border:1px solid rgba(248,113,113,0.38)">1 Schritt offen</span>'
              : '<span style="font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;background:rgba(245,158,11,0.16);color:#fbbf24;border:1px solid rgba(245,158,11,0.38)">Fast startklar</span>');

        return '<div class="panel-box" id="tpStatusAmpelSettingsCard" style="border-color:' + cardBorderColor + '">' +
          '<div class="section-title">' +
            '<span class="ui-inline">' + uiIcoClient("shield", "ui-ico-sm") + '<span>Verbindungs- &amp; System-Status</span>' + summaryPillHtml + '</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn green ui-inline" onclick="forceFullTeleportCatalogResyncClient(this)" title="Synchronisations-Cursor zurücksetzen und alle Titel lokal neu entschlüsseln">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Katalog vollständig neu synchronisieren</span></button>' +
              '<button type="button" class="btn blue ui-inline" onclick="reloadTeleportUiCacheAndCatalogClient(this)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Cache &amp; Katalog neu laden</span></button>' +
            '</div>' +
          '</div>' +
          hardeningBannersHtml +
          keyReceivedBannerHtml +
          kcommitDiagHtml +
          syncBarHtml +
          '<div class="tp-status-ampel-grid">' +
            '<div class="tp-status-ampel-item ' + serverClass + '">' +
              '<div>' +
                '<div class="tp-status-ampel-item-head"><span>1. Server</span></div>' +
                '<div class="tp-status-ampel-item-val"><span class="tp-status-dot ' + serverClass + '" aria-hidden="true"></span><span>' + esc(serverLabel) + '</span></div>' +
                '<div class="tp-status-ampel-item-sub">' + serverSubText + '</div>' +
              '</div>' +
              (!st.serverOnline
                ? ('<div>' + (st.isNativeApk
                    ? '<button type="button" class="btn amber ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openNativeApkServerSettingsClient()">' + uiIcoClient("settings", "ui-ico-xs") + '<span>Server-URL ändern</span></button>'
                    : '<button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="reloadTeleportUiCacheAndCatalogClient(this)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Verbindung erneut prüfen</span></button>') + '</div>')
                : '') +
            '</div>' +
            '<div class="tp-status-ampel-item ' + kontoClass + '">' +
              '<div>' +
                '<div class="tp-status-ampel-item-head"><span>2. Konto</span></div>' +
                '<div class="tp-status-ampel-item-val"><span class="tp-status-dot ' + kontoClass + '" aria-hidden="true"></span><span>' + esc(kontoLabel) + '</span></div>' +
                '<div class="tp-status-ampel-item-sub">' + kontoSubText + '</div>' +
              '</div>' +
              (!st.telegramConnected ? '<div><button type="button" class="btn blue ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTeleportTelegramLoginDirectClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Jetzt anmelden</span></button></div>' : '') +
            '</div>' +
            '<div class="tp-status-ampel-item ' + libraryClass + '">' +
              '<div>' +
                '<div class="tp-status-ampel-item-head"><span>3. Bibliothek</span></div>' +
                '<div class="tp-status-ampel-item-val"><span class="tp-status-dot ' + libraryClass + '" aria-hidden="true"></span><span>' + esc(libraryLabel) + '</span></div>' +
                '<div class="tp-status-ampel-item-sub">' + librarySubText + '</div>' +
              '</div>' +
              (!st.keyReady
                ? '<div><button type="button" class="btn amber ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="openTeleportKeySetupDirectClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Schlüssel einrichten</span></button></div>'
                : (effectiveCatalogCount === 0 && !syncActive
                    ? '<div><button type="button" class="btn green ui-inline" style="width:100%;justify-content:center;font-size:12px" onclick="forceFullTeleportCatalogResyncClient(this)">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Bibliothek synchronisieren</span></button></div>'
                    : '')) +
            '</div>' +
            '<div class="tp-status-ampel-item ' + pbClass + '">' +
              '<div>' +
                '<div class="tp-status-ampel-item-head"><span>4. Wiedergabe</span></div>' +
                '<div class="tp-status-ampel-item-val"><span class="tp-status-dot ' + pbClass + '" aria-hidden="true"></span><span>' + esc(pbLabel) + '</span></div>' +
                '<div class="tp-status-ampel-item-sub">' + pbSubText + '</div>' +
              '</div>' +
              pbRepairBtnHtml +
            '</div>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--muted);margin-top:8px">Alle Ampel-Punkte lassen sich mit einem Klick beheben. Anmeldung, Schlüssel, Merkliste &amp; Fortschritt bleiben beim Neu-Synchronisieren vollständig erhalten.</div>' +
        '</div>';
      }

      function focusOrOpenOnboardingFromVipEmptyClient() {
        const st = getTeleportSystemStatusClient();
        if (!st || !st.telegramConnected) {
          openTeleportTelegramLoginDirectClient();
          return;
        }
        window._tpStatusBannerDismissed = false;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        const onboardCard = document.getElementById("tpK3VipOnboardingCard") || document.getElementById("tpDeviceKeyOnboardingCard");
        if (onboardCard && typeof onboardCard.scrollIntoView === "function") {
          try { onboardCard.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_e) {}
          const focusBtn = onboardCard.querySelector("button:not(:disabled), input:not(:disabled)");
          if (focusBtn && typeof focusBtn.focus === "function") {
            try { focusBtn.focus({ preventScroll: true }); } catch (_fe) {}
          }
          return;
        }
        openTeleportKeySetupDirectClient();
      }
      window.focusOrOpenOnboardingFromVipEmptyClient = focusOrOpenOnboardingFromVipEmptyClient;

      function disableVipFilterToBrowseAllClient() {
        if (typeof setDirectFilter === "function") {
          setDirectFilter("vip_streams", "", "exclude");
          return;
        }
        if (state && state.settings) {
          state.settings.onlyVipStreams = false;
          if (typeof loadDiscover === "function") {
            loadDiscover(state.type, state.genreId, state.mode, state.sort);
          }
        }
      }
      window.disableVipFilterToBrowseAllClient = disableVipFilterToBrowseAllClient;

      function getVipStreamsEmptyStateModeClient() {
        if (_tpDeviceOnboardingState.kcommitMismatchDiag) return "kcommit_mismatch";
        const syncProg = getTeleportCatalogSyncProgressClient();
        if ((syncProg && syncProg.active) || isKeyReceivedBannerActiveClient()) return "syncing";
        const st = getTeleportSystemStatusClient();
        const ctx = getDeviceOnboardingContextClient();
        if (!st.keyReady) {
          if (st.telegramConnected && ctx && ctx.deviceRegistered === true) {
            return "waiting_admin";
          }
          return "unpaired";
        }
        return "empty_catalog";
      }

      function getVipStreamsEmptyStateHitsLabelClient() {
        const mode = getVipStreamsEmptyStateModeClient();
        if (mode === "kcommit_mismatch") return "Schlüssel-Fehler";
        if (mode === "syncing") return "Synchronisiere…";
        if (mode === "waiting_admin") return "Warte auf Freigabe";
        if (mode === "unpaired") return "Gerät nicht gekoppelt";
        return "Bibliothek leer";
      }
      window.getVipStreamsEmptyStateHitsLabelClient = getVipStreamsEmptyStateHitsLabelClient;

      function renderVipStreamsEmptyStateCardHtmlClient(opts) {
        const mode = getVipStreamsEmptyStateModeClient();
        const ob = _tpDeviceOnboardingState;
        const syncProg = getTeleportCatalogSyncProgressClient();
        const extraActionHtml = (opts && opts.wishBoardBtnHtml) ? String(opts.wishBoardBtnHtml) : "";

        if (mode === "kcommit_mismatch") {
          const diag = ob.kcommitMismatchDiag || {};
          const msg = String(diag.message || "Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen");
          return '<div class="tp-vip-empty-state-card is-err" id="tpVipEmptyLibraryCard" role="alert">' +
            '<div class="section-title"><span class="ui-inline">' + uiIcoClient("alert", "ui-ico") + 'Schlüssel passt nicht zur verschlüsselten Datenbank</span></div>' +
            '<p class="tp-vip-empty-state-desc">' + esc(msg) + '</p>' +
            '<div class="tp-vip-empty-state-actions">' +
              '<button type="button" class="btn amber ui-inline tp-onboard-touch-btn" onclick="openTeleportKeySetupDirectClient()">' + uiIcoClient("key", "ui-ico-sm") + '<span>Schlüssel / Backup prüfen</span></button>' +
              '<button type="button" class="btn ui-inline tp-onboard-touch-btn" onclick="disableVipFilterToBrowseAllClient()">' + uiIcoClient("film", "ui-ico-sm") + '<span>Alle Filme &amp; Trailer ansehen</span></button>' +
            '</div>' +
          '</div>';
        }

        if (mode === "syncing") {
          const activeProg = (syncProg && syncProg.active)
            ? syncProg
            : { active: true, phase: "starting", loadedCount: 0, totalEstimate: 0, headRev: 0, percent: 2 };
          return '<div class="tp-vip-empty-state-card" id="tpVipEmptyLibraryCard" role="status" aria-live="polite">' +
            '<div class="section-title"><span class="ui-inline">' + uiIcoClient("sync", "ui-ico") + (isKeyReceivedBannerActiveClient() ? 'Schlüssel empfangen — Bibliothek wird entschlüsselt…' : 'Deine VIP-Bibliothek wird lokal entschlüsselt') + '</span></div>' +
            '<p class="tp-vip-empty-state-desc">Deine Titel werden lokal im Browser entschlüsselt (Zero-Knowledge) und erscheinen hier automatisch, sobald der Vorgang abgeschlossen ist.</p>' +
            renderTeleportCatalogSyncProgressHtmlClient(activeProg) +
          '</div>';
        }

        if (mode === "waiting_admin") {
          return '<div class="tp-vip-empty-state-card is-waiting" id="tpVipEmptyLibraryCard" role="status">' +
            '<div class="section-title"><span class="ui-inline">' + uiIcoClient("shield", "ui-ico") + '⏳ Warte auf Schlüssel-Freigabe…</span></div>' +
            '<p class="tp-vip-empty-state-desc">Dein Gerät ist registriert. Sobald dein Schlüssel im Setup Studio freigegeben wird, startet die Entschlüsselung deiner VIP-Bibliothek automatisch ohne Seiten-Reload.</p>' +
            '<div class="tp-vip-empty-state-actions">' +
              '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" onclick="checkDeviceOnboardingAdminGrantClient({silent:false})"' + (ob.waitChecking ? ' disabled' : '') + '>' + uiIcoClient("sync", "ui-ico-sm") + '<span>' + (ob.waitChecking ? 'Prüfe…' : 'Jetzt prüfen') + '</span></button>' +
              renderDeviceOnboardingLiveChipHtmlClient() +
            '</div>' +
          '</div>';
        }

        if (mode === "unpaired") {
          const st = getTeleportSystemStatusClient();
          if (st.telegramConnected) {
            return '<div class="tp-vip-empty-state-card is-warn" id="tpVipEmptyLibraryCard" role="region" aria-label="VIP-Zugangscode einrichten">' +
              '<div class="section-title"><span class="ui-inline">' + uiIcoClient("shield", "ui-ico") + '✅ Dein Konto ist bereit!</span></div>' +
              '<p class="tp-vip-empty-state-desc">Letzter Schritt: Füge deinen ★ VIP-Zugangscode oder Einladungslink ein — oder scanne den QR-Code deiner Einladung.</p>' +
              '<div class="tp-vip-empty-state-actions">' +
                '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="pasteDeviceOnboardingInviteKeyClient()">' + uiIcoClient("key", "ui-ico-sm") + '<span>Aus Zwischenablage einfügen</span></button>' +
                '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="scanDeviceOnboardingInviteQrClient()">' + uiIcoClient("tv", "ui-ico-sm") + '<span>QR-Code scannen</span></button>' +
                '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="focusOrOpenOnboardingFromVipEmptyClient()"><span>Code eingeben</span></button>' +
              '</div>' +
            '</div>';
          }
          return '<div class="tp-vip-empty-state-card is-warn" id="tpVipEmptyLibraryCard" role="region" aria-label="VIP-Bibliothek einrichten">' +
            '<div class="section-title"><span class="ui-inline">' + uiIcoClient("lock", "ui-ico") + 'Dieses Gerät ist noch nicht gekoppelt</span></div>' +
            '<p class="tp-vip-empty-state-desc">Für abspielbare VIP-Streams benötigt dieses Gerät deinen lokalen Film-Schlüssel (Zero-Knowledge). Starte das Onboarding, um dein Gerät zu koppeln.</p>' +
            '<div class="tp-vip-empty-state-actions">' +
              '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" onclick="focusOrOpenOnboardingFromVipEmptyClient()">' + uiIcoClient("key", "ui-ico-sm") + '<span>Anmelden &amp; Gerät koppeln</span></button>' +
            '</div>' +
          '</div>';
        }

        return '<div class="tp-vip-empty-state-card" id="tpVipEmptyLibraryCard" role="region" aria-label="VIP-Bibliothek leer">' +
          '<div class="section-title"><span class="ui-inline">' + uiIcoClient("film", "ui-ico") + 'Aktuell noch keine VIP-Titel in deiner Bibliothek</span></div>' +
          '<p class="tp-vip-empty-state-desc">Dein Schlüssel ist aktiv, es wurden aber noch keine abspielbaren Titel synchronisiert. Du kannst jederzeit alle Filme &amp; Trailer entdecken.</p>' +
          '<div class="tp-vip-empty-state-actions">' +
            extraActionHtml +
            '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" onclick="disableVipFilterToBrowseAllClient()">' + uiIcoClient("film", "ui-ico-sm") + '<span>Alle Filme &amp; Trailer ansehen</span></button>' +
          '</div>' +
        '</div>';
      }
      window.renderVipStreamsEmptyStateCardHtmlClient = renderVipStreamsEmptyStateCardHtmlClient;

      // =========================================================================
      // 0g. SPRECHENDE GERÄTENAMEN, GERÄTE-KARTEN & 4-PUNKTE-VERBINDUNGS-CHECK
      //     (Zero-Knowledge: Niemals Keys, Tokens, user_psk oder api_hash ausgeben!)
      // =========================================================================
      function detectReadableClientDeviceLabelClient() {
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getSafeDiagnosticsSnapshot === "function") {
            const snap = window.TelePortKeyring.getSafeDiagnosticsSnapshot();
            if (snap && snap.deviceName) return String(snap.deviceName);
          }
        } catch (_e) {}
        if (typeof navigator === "undefined") return "Browser";
        const ua = String(navigator.userAgent || "");
        if (/AFT|FireTV/i.test(ua)) return "Fire TV";
        if (/Android TV|BRAVIA|MIBOX|SHIELD/i.test(ua)) return "Android TV";
        if (/Tizen/i.test(ua)) return "Samsung Smart TV";
        if (/Web0S|WebOS/i.test(ua)) return "LG Smart TV";
        if (/SmartTV/i.test(ua)) return "Smart TV";
        if (window.TelePortNative) return "TelePort App (Android)";

        const tgWebApp = (typeof tg !== "undefined" && tg) ? tg : (window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null);
        const tgPlat = String(tgWebApp && tgWebApp.platform ? tgWebApp.platform : "").trim().toLowerCase();
        const detectOs = (platHint) => {
          if (platHint === "android") return "Android";
          if (platHint === "ios") return "iOS";
          if (platHint === "macos") return "macOS";
          if (platHint === "linux") return "Linux";
          if (platHint === "windows" || platHint === "win") return "Windows";
          const navPlat = String((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "");
          const touchPts = Number(navigator.maxTouchPoints || 0);
          if (/iPad|iPhone|iPod/i.test(ua) || (/Macintosh|MacIntel/i.test(ua + " " + navPlat) && touchPts > 1)) return "iOS";
          if (/Android/i.test(ua) || /^Android$/i.test(navPlat)) return "Android";
          if (/CrOS/i.test(ua) || /Chrome OS/i.test(navPlat)) return "ChromeOS";
          if (/Windows|Win32|Win64/i.test(ua + " " + navPlat)) return "Windows";
          if (/Macintosh|Mac OS X|macOS|MacIntel/i.test(ua + " " + navPlat)) return "macOS";
          if (/Linux|X11/i.test(ua + " " + navPlat)) return "Linux";
          if (platHint === "tdesktop") return "Desktop";
          if (platHint === "weba" || platHint === "webk" || platHint === "web") return "Web";
          return "";
        };

        if (Boolean(tgWebApp && tgWebApp.initData) || (tgPlat && tgPlat !== "unknown")) {
          const os = detectOs(tgPlat);
          return os ? ("Telegram Mini-App (" + os + ")") : "Telegram Mini-App";
        }
        if (/Android/i.test(ua) && /;\\s*wv\\)/i.test(ua)) return "Android App";

        let browser = "Browser";
        if (/EdgA?\\/|EdgiOS\\//i.test(ua)) browser = "Edge";
        else if (/OPR\\/|Opera/i.test(ua)) browser = "Opera";
        else if (/SamsungBrowser\\//i.test(ua)) browser = "Samsung Internet";
        else if (/Vivaldi\\//i.test(ua)) browser = "Vivaldi";
        else if (/Firefox\\/|FxiOS\\//i.test(ua)) browser = "Firefox";
        else if (/Brave/i.test(ua) || Boolean(navigator.brave)) browser = "Brave";
        else if (/Chrome\\/|CriOS\\//i.test(ua)) browser = "Chrome";
        else if (/Safari\\//i.test(ua)) browser = "Safari";
        const os = detectOs("");
        return os ? (browser + " (" + os + ")") : browser;
      }

      function normalizeDeviceDisplayNameClient(device) {
        const d = device || {};
        const raw = String(d.device_name || "").trim();
        const lower = raw.toLowerCase();
        const isGeneric =
          !raw ||
          lower === "browser" ||
          lower === "web client" ||
          lower === "web-browser / pwa" ||
          lower === "android app / pwa" ||
          lower === "fire tv / smart tv" ||
          lower === "primary device" ||
          lower === "unknown";

        if (d.is_current && (isGeneric || /^Telegram\\s*\\([^)]+\\)$/i.test(raw))) {
          return detectReadableClientDeviceLabelClient();
        }
        const tgLegacyMatch = raw.match(/^Telegram\\s*\\(([^)]+)\\)$/i);
        if (tgLegacyMatch) {
          const p = String(tgLegacyMatch[1] || "").trim().toLowerCase();
          const mapOs = {
            android: "Android",
            ios: "iOS",
            macos: "macOS",
            linux: "Linux",
            windows: "Windows",
            win: "Windows",
            tdesktop: "Desktop",
            weba: "Web",
            webk: "Web",
            web: "Web"
          };
          return "Telegram Mini-App (" + (mapOs[p] || tgLegacyMatch[1]) + ")";
        }
        if (isGeneric) {
          if (d.platform === "android_tv") return "Fire TV / Smart TV";
          if (d.platform === "android_mobile") return "Android App";
          if (d.platform === "ios") return "iOS Gerät";
          if (d.platform === "desktop") return "Desktop";
          return "Web-Browser";
        }
        return raw;
      }

      function getDevicePlatformIconNameClient(device, displayName) {
        const d = device || {};
        const nameStr = String(displayName || d.device_name || "");
        if (d.platform === "android_tv" || /Fire TV|Android TV|Smart TV|TV\\b/i.test(nameStr)) {
          return "tv";
        }
        if (d.platform === "android_mobile" || d.platform === "ios" || /\\((Android|iOS)\\)|Android App|iPhone|iPad/i.test(nameStr)) {
          return "phone";
        }
        if (d.platform === "desktop" || /\\((Linux|Windows|macOS|ChromeOS|Desktop)\\)/i.test(nameStr)) {
          return "monitor";
        }
        return "globe";
      }

      function formatShortDeviceIdClient(rawId) {
        const clean = String(rawId || "").trim();
        if (!clean) return "—";
        if (clean.length <= 16) return clean;
        return clean.slice(0, 8) + "…" + clean.slice(-4);
      }

      function formatDeviceLastSeenClient(ts) {
        const n = Number(ts || 0);
        if (!Number.isFinite(n) || n <= 0) return "Unbekannt";
        const diffMs = Date.now() - n;
        if (diffMs >= 0 && diffMs < 90 * 1000) return "Gerade eben";
        if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
          const mins = Math.max(1, Math.floor(diffMs / 60000));
          return "vor " + mins + " Min.";
        }
        try {
          const d = new Date(n);
          const now = new Date();
          if (d.toDateString() === now.toDateString()) {
            return "Heute, " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
          }
          return d.toLocaleString("de-DE", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
          });
        } catch (_e) {
          return "–";
        }
      }

      function isDeviceLeafCardClient(device) {
        const d = device || {};
        if (d.platform === "android_tv") return true;
        if (d.is_current && window.TelePortKeyring && typeof window.TelePortKeyring.isLeafDevice === "function") {
          try { return Boolean(window.TelePortKeyring.isLeafDevice()); } catch (_e) {}
        }
        return false;
      }

      function renderTpV1DeviceCardHtmlClient(device) {
        const d = device || {};
        const displayName = normalizeDeviceDisplayNameClient(d);
        const icoName = getDevicePlatformIconNameClient(d, displayName);
        const isCurrent = Boolean(d.is_current);
        const isLeaf = isDeviceLeafCardClient(d);
        const shortId = formatShortDeviceIdClient(d.device_id);
        const lastSeenLabel = formatDeviceLastSeenClient(d.last_seen_at || d.created_at);

        const roleBadgeHtml = isLeaf
          ? '<span class="tp-device-badge is-leaf">TV / Wiedergabegerät</span>'
          : '<span class="tp-device-badge is-trusted">Vertrauenswürdig</span>';

        return '<div class="tp-v1-device-card' + (isCurrent ? ' is-current' : '') + '">' +
          '<div class="tp-device-card-main">' +
            '<div class="tp-device-card-icon" aria-hidden="true">' + uiIcoClient(icoName, "ui-ico-sm") + '</div>' +
            '<div class="tp-device-card-info">' +
              '<div class="tp-device-card-title-row">' +
                '<span class="tp-device-card-name">' + esc(displayName) + '</span>' +
                '<span class="tp-device-card-badges">' +
                  (isCurrent ? '<span class="tp-device-badge is-current">Dieses Gerät</span>' : '') +
                  roleBadgeHtml +
                '</span>' +
              '</div>' +
              '<div class="tp-device-card-sub">' +
                '<span class="tp-device-card-id" title="Geräte-ID: ' + esc(shortId) + '">ID ' + esc(shortId) + '</span>' +
                '<span aria-hidden="true">·</span>' +
                '<span>Zuletzt aktiv: ' + esc(lastSeenLabel) + '</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
          (!isCurrent ? (
            '<button type="button" class="btn danger tp-device-remove-btn" onclick="removeTpV1DeviceClient(\\'' + escJs(d.device_id) + '\\')">' +
              uiIcoClient("trash", "ui-ico-xs") +
              '<span>Entfernen</span>' +
            '</button>'
          ) : '') +
        '</div>';
      }

      function buildTelePortAccountDiagnosticsClient() {
        const st = getTeleportSystemStatusClient();
        const isAuth = Boolean(state && state.isAuthenticated && state.authUser);
        const u = (state && state.authUser) || {};
        const kr = window.TelePortKeyring || null;
        let krSnap = null;
        try {
          if (kr && typeof kr.getSafeDiagnosticsSnapshot === "function") {
            krSnap = kr.getSafeDiagnosticsSnapshot();
          }
        } catch (_e) {}
        const metaFallback = (!krSnap && kr && typeof kr.getMeta === "function") ? kr.getMeta() : null;
        const devFallback = (!krSnap && kr && typeof kr.getDeviceKeys === "function") ? kr.getDeviceKeys() : null;

        const deviceName = (krSnap && krSnap.deviceName) || detectReadableClientDeviceLabelClient();
        const deviceIdShort = (krSnap && krSnap.deviceIdShort) || formatShortDeviceIdClient(devFallback && devFallback.device_id);
        const isLeaf = krSnap ? Boolean(krSnap.isLeafDevice) : Boolean(devFallback && devFallback.platform === "android_tv");
        const pinnedKeyShort = (krSnap && krSnap.pinnedAdminKeyShort) ||
          (metaFallback && metaFallback.pinned_admin_ed25519_pubkey
            ? formatTelePortShortFingerprintClient(metaFallback.pinned_admin_ed25519_pubkey)
            : "");
        const hasPinnedKey = Boolean(pinnedKeyShort && pinnedKeyShort !== "—");
        const devRegistered = krSnap ? krSnap.deviceRegisteredOnServer : (kr && typeof kr.isDeviceRegisteredOnServer === "function" ? kr.isDeviceRegisteredOnServer() : null);
        const activeDevCount = krSnap ? krSnap.activeDeviceCountOnServer : (kr && typeof kr.getActiveDeviceCountOnServer === "function" ? kr.getActiveDeviceCountOnServer() : null);
        const maxDevices = Math.max(1, Number((krSnap && krSnap.maxDevicesOnServer) || 4));
        const isDeviceRevokedNow = Boolean(
          (krSnap && krSnap.deviceRevoked) ||
          (kr && typeof kr.isDeviceRevoked === "function" && kr.isDeviceRevoked())
        );
        const pendingRotKv = Number(
          (krSnap && krSnap.pendingKeyRotationVersion) ||
          (kr && typeof kr.getPendingKeyRotationVersion === "function" ? kr.getPendingKeyRotationVersion() : 0) ||
          0
        );
        const clockSkewWarn = Boolean(krSnap && krSnap.clockSkewDetected);
        const highestKv = Math.max(
          Number((krSnap && krSnap.highestSeenKeyVersion) || (metaFallback && metaFallback.highest_seen_key_version) || 0),
          st.keyReady ? 1 : 0
        );
        const obConflict = (_tpDeviceOnboardingState && _tpDeviceOnboardingState.bootstrapConflict) || null;
        const lastTofuDiag = window._tpLastTofuDiagInfo || null;
        const krTofuMismatch = (krSnap && krSnap.lastTofuMismatch) || null;
        const kcommitDiag = (_tpDeviceOnboardingState && _tpDeviceOnboardingState.kcommitMismatchDiag) || null;
        const syncProg = typeof getTeleportCatalogSyncProgressClient === "function" ? getTeleportCatalogSyncProgressClient() : null;

        // 1. Anmeldung (@Username, Rolle)
        const roleParts = [];
        if (u.isAdmin || (krSnap && krSnap.role === "admin")) roleParts.push("Admin");
        if (u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip())) roleParts.push("VIP");
        if (roleParts.length === 0 && isAuth) roleParts.push("Mitglied");
        const userLabel = u.tgUsername
          ? ("@" + String(u.tgUsername))
          : (u.customUsername ? ("@" + String(u.customUsername)) : (u.telegramId ? ("ID " + String(u.telegramId)) : ""));
        const item1 = isAuth
          ? {
              num: 1,
              title: "Anmeldung",
              status: "ok",
              detail: (userLabel || "Angemeldet") + " · " + roleParts.join(" · "),
              action: null
            }
          : {
              num: 1,
              title: "Anmeldung",
              status: "err",
              detail: "Nicht angemeldet · Bitte zuerst einloggen",
              action: { label: "Anmelden", onclick: "focusAccountLoginBoxClient()", cls: "blue" }
            };

        // 2. Server-Schlüssel / TOFU
        let item2;
        if (
          krTofuMismatch ||
          (lastTofuDiag && lastTofuDiag.kind === "tofu_mismatch") ||
          (obConflict && obConflict.errorCode === "TOFU_ADMIN_KEY_MISMATCH")
        ) {
          const locFp = (krTofuMismatch && krTofuMismatch.pinnedShort) || (lastTofuDiag && lastTofuDiag.localFp) || (obConflict && obConflict.localFp) || "—";
          const incFp = (krTofuMismatch && krTofuMismatch.incomingShort) || (lastTofuDiag && lastTofuDiag.incomingFp) || (obConflict && obConflict.incomingFp) || "—";
          item2 = {
            num: 2,
            title: "Server-Schlüssel / TOFU",
            status: "err",
            detail: "Abweichung erkannt (Lokal " + locFp + " ≠ Server " + incFp + ")",
            action: { label: "Reparieren", onclick: "openLastTelePortTofuDiagnosisClient()", cls: "danger" }
          };
        } else if (
          (lastTofuDiag && lastTofuDiag.kind === "outdated_invite") ||
          (obConflict && obConflict.errorCode === "INVITE_ADMIN_KEY_OUTDATED")
        ) {
          const srvFp = (lastTofuDiag && lastTofuDiag.serverFp) || (obConflict && obConflict.serverFp) || pinnedKeyShort || "—";
          item2 = {
            num: 2,
            title: "Server-Schlüssel / TOFU",
            status: "warn",
            detail: "Einladungs-Code veraltet (Server: " + srvFp + ")",
            action: { label: "Hilfe & Details", onclick: "openLastTelePortTofuDiagnosisClient()", cls: "amber" }
          };
        } else if (hasPinnedKey) {
          item2 = {
            num: 2,
            title: "Server-Schlüssel / TOFU",
            status: "ok",
            detail: "OK (" + pinnedKeyShort + ")",
            action: null
          };
        } else if (isAuth) {
          item2 = {
            num: 2,
            title: "Server-Schlüssel / TOFU",
            status: "warn",
            detail: "Noch nicht gepinnt · Jetzt vom Server prüfen",
            action: { label: "Prüfen", onclick: "runAccountTofuCheckActionClient(this)", cls: "blue" }
          };
        } else {
          item2 = {
            num: 2,
            title: "Server-Schlüssel / TOFU",
            status: "warn",
            detail: "Erst nach Anmeldung verfügbar",
            action: null
          };
        }

        // 3. Dieses Gerät & Telegram
        const tgApi = st.tgApiStatus || { source: "none", fetched: false, effective_api_id: null };
        const hasCount = typeof activeDevCount === "number" && Number.isFinite(activeDevCount);
        const countSuffix = hasCount ? (" (" + activeDevCount + "/" + maxDevices + " aktiv)") : "";
        let devPart = "Wird geprüft";
        let devOk = false;
        let devErr = false;
        const lastBootErr = (krSnap && krSnap.lastBootstrapErrorCode) || (obConflict && obConflict.errorCode) || "";
        const lastEnvHttp = Number((krSnap && krSnap.lastSelfEnvelopesHttpStatus) || 0);

        if (!isAuth) {
          devPart = "Nicht angemeldet";
          devErr = true;
        } else if (isDeviceRevokedNow || lastBootErr === "DEVICE_OR_USER_REVOKED" || (lastEnvHttp === 403 && devRegistered === false)) {
          devPart = "Gerät widerrufen" + countSuffix;
          devErr = true;
        } else if (devRegistered === true || (st.isNativeApk && st.keyReady)) {
          devPart = "Registriert" + countSuffix;
          devOk = true;
        } else if (devRegistered === false) {
          devPart = "Nicht registriert" + countSuffix;
        } else if (st.keyReady) {
          devPart = "Registriert" + countSuffix;
          devOk = true;
        } else {
          devPart = "Noch nicht gekoppelt" + countSuffix;
        }

        let tgPart = "";
        let tgOk = false;
        let tgNeedsByo = false;
        let tgNeedsNativeLogin = false;
        if (st.isNativeApk) {
          if (st.nativeStatus && st.nativeStatus.tdlib_authorized) {
            tgPart = tgApi.source === "custom" ? "Telegram verbunden · BYO aktiv" : "Telegram verbunden";
            tgOk = true;
          } else if (st.tdlibNeedsApiCreds || (tgApi.fetched && tgApi.source === "none")) {
            tgPart = "BYO Telegram-API fehlt";
            tgNeedsByo = true;
          } else {
            tgPart = "Telegram-Login fehlt";
            tgNeedsNativeLogin = true;
          }
        } else {
          if (tgApi.source === "custom") {
            tgPart = "Telegram verbunden · BYO aktiv";
            tgOk = true;
          } else if (tgApi.source === "server") {
            tgPart = "Telegram verbunden";
            tgOk = true;
          } else if (tgApi.fetched && tgApi.source === "none") {
            tgPart = "Telegram-API fehlt (BYO nötig)";
            tgNeedsByo = true;
          } else if (isAuth) {
            tgPart = "Telegram-API wird geprüft";
          } else {
            tgPart = "Telegram nicht verbunden";
          }
        }

        let item3Status = "ok";
        let item3Action = null;
        if (!isAuth) {
          item3Status = "err";
          item3Action = { label: "Login", onclick: "focusAccountLoginBoxClient()", cls: "blue" };
        } else if (devErr) {
          item3Status = "err";
          item3Action = { label: "Koppeln", onclick: "openTeleportV1FromAccountModalClient(\\'pair_tv\\')", cls: "green" };
        } else if (!devOk) {
          item3Status = "warn";
          item3Action = lastBootErr === "BOOTSTRAP_ALREADY_COMPLETED"
            ? { label: "Koppeln", onclick: "openTeleportV1FromAccountModalClient(\\'pair_tv\\')", cls: "green" }
            : { label: "Einrichten", onclick: "openTeleportV1FromAccountModalClient(\\'devices\\')", cls: "green" };
        } else if (tgNeedsByo) {
          item3Status = "warn";
          item3Action = { label: "API einrichten", onclick: "openTgApiSetupWizardClient({reason:\\'account\\'})", cls: "amber" };
        } else if (tgNeedsNativeLogin) {
          item3Status = "warn";
          item3Action = { label: "Telegram-Login", onclick: "openTeleportTelegramLoginDirectClient()", cls: "blue" };
        } else if (!tgOk) {
          item3Status = "warn";
          item3Action = { label: "Prüfen", onclick: "refreshServerTgApiConfigStatusClient(true)", cls: "blue" };
        }

        const item3 = {
          num: 3,
          title: "Dieses Gerät & Telegram",
          status: item3Status,
          detail: devPart + " · " + tgPart,
          action: item3Action
        };

        // 4. Katalog-Schlüssel & Bibliothek
        const countFormatted = Number(st.catalogItemsCount || 0).toLocaleString("de-DE");
        let item4;
        if (kcommitDiag) {
          item4 = {
            num: 4,
            title: "Katalog-Schlüssel & Bibliothek",
            status: "err",
            detail: "Schlüssel passt nicht zur Datenbank (KCOMMIT-Fehler)",
            action: { label: "Backup prüfen", onclick: "openTeleportV1FromAccountModalClient(\\'recovery\\')", cls: "amber" }
          };
        } else if (st.keyReady) {
          const kvText = "Key v" + Math.max(1, highestKv) + " aktiv";
          if (pendingRotKv > Math.max(1, highestKv)) {
            item4 = {
              num: 4,
              title: "Katalog-Schlüssel & Bibliothek",
              status: "warn",
              detail: kvText + " · Update auf Key v" + pendingRotKv + " ausstehend",
              action: { label: "Aktualisieren", onclick: "checkDeviceOnboardingAdminGrantClient({silent:false})", cls: "amber" }
            };
          } else if (syncProg && syncProg.active) {
            item4 = {
              num: 4,
              title: "Katalog-Schlüssel & Bibliothek",
              status: "warn",
              detail: kvText + " · Synchronisiere (" + countFormatted + " Titel)…",
              action: null
            };
          } else if (st.catalogItemsCount > 0) {
            item4 = {
              num: 4,
              title: "Katalog-Schlüssel & Bibliothek",
              status: "ok",
              detail: kvText + " · " + countFormatted + " Titel bereit",
              action: null
            };
          } else {
            item4 = {
              num: 4,
              title: "Katalog-Schlüssel & Bibliothek",
              status: "warn",
              detail: kvText + " · Noch 0 Titel lokal geladen",
              action: { label: "Sync starten", onclick: "reloadTeleportUiCacheAndCatalogClient(this)", cls: "blue" }
            };
          }
        } else if (!isAuth) {
          item4 = {
            num: 4,
            title: "Katalog-Schlüssel & Bibliothek",
            status: "warn",
            detail: "Anmeldung erforderlich, um den Film-Schlüssel zu laden",
            action: null
          };
        } else if (devRegistered === true) {
          item4 = {
            num: 4,
            title: "Katalog-Schlüssel & Bibliothek",
            status: "warn",
            detail: "Warte auf Admin-Freigabe im Setup Studio",
            action: { label: "Jetzt prüfen", onclick: "checkDeviceOnboardingAdminGrantClient({silent:false})", cls: "green" }
          };
        } else if (lastBootErr === "BOOTSTRAP_ALREADY_COMPLETED") {
          item4 = {
            num: 4,
            title: "Katalog-Schlüssel & Bibliothek",
            status: "warn",
            detail: "Schlüssel fehlt · Konto nutzt bereits ein anderes Hauptgerät",
            action: { label: "Koppeln", onclick: "openTeleportV1FromAccountModalClient(\\'pair_tv\\')", cls: "green" }
          };
        } else {
          item4 = {
            num: 4,
            title: "Katalog-Schlüssel & Bibliothek",
            status: "err",
            detail: "Kein lokaler Film-Schlüssel vorhanden",
            action: { label: "Schlüssel laden", onclick: "openTeleportV1FromAccountModalClient(\\'devices\\')", cls: "green" }
          };
        }

        const items = [item1, item2, item3, item4];
        let okCount = 0;
        let warnCount = 0;
        let errCount = 0;
        for (let i = 0; i < items.length; i++) {
          if (items[i].status === "ok") okCount++;
          else if (items[i].status === "err") errCount++;
          else warnCount++;
        }

        let summaryTone = "is-ok";
        let summaryLabel = "4/4 OK";
        if (errCount > 0) {
          summaryTone = "is-err";
          summaryLabel = errCount === 1 ? "1 Problem" : (errCount + " Probleme");
        } else if (warnCount > 0) {
          summaryTone = "is-warn";
          summaryLabel = warnCount === 1 ? "1 Hinweis" : (warnCount + " Hinweise");
        }

        return {
          items,
          okCount,
          warnCount,
          errCount,
          summaryTone,
          summaryLabel,
          safeMeta: {
            timestampIso: new Date().toISOString(),
            deviceName: String(deviceName || "Browser").replace(/[\\r\\n\\t]+/g, " ").trim().slice(0, 64),
            deviceIdShort,
            platform: (krSnap && krSnap.platform) || (devFallback && devFallback.platform) || "web",
            deviceTrustRole: isLeaf ? "TV / Wiedergabegerät (Leaf 0x01)" : "Vertrauenswürdig (Vollgerät)",
            devicePubKeyShort: (krSnap && krSnap.devicePubKeyShort) || "—",
            pinnedAdminKeyShort: hasPinnedKey ? pinnedKeyShort : "—",
            dbEpochShort: (krSnap && krSnap.dbEpochShort) || "—",
            highestKeyVersion: highestKv,
            pendingKeyRotationVersion: pendingRotKv,
            clockSkewDetected: clockSkewWarn,
            catalogItemsCount: Number(st.catalogItemsCount || 0),
            catalogMovieCount: Number(st.catalogMovieCount || 0),
            catalogSeriesCount: Number(st.catalogSeriesCount || 0),
            activeDeviceCount: hasCount ? activeDevCount : null,
            maxDevices,
            tgApiSource: String(tgApi.source || "none"),
            swActive: Boolean(st.swControllerActive),
            serverOnline: Boolean(st.serverOnline),
            isNativeApk: Boolean(st.isNativeApk)
          }
        };
      }

      function buildTelePortSafeDiagnosticsReportTextClient() {
        const diag = buildTelePortAccountDiagnosticsClient();
        const m = diag.safeMeta;
        const iconOf = (s) => (s === "ok" ? "[OK]" : (s === "err" ? "[FEHLER]" : "[HINWEIS]"));
        const lines = [
          "TelePort Verbindungs-Check (ohne Secrets)",
          "Zeitpunkt: " + m.timestampIso + (m.clockSkewDetected ? " (Uhrzeit-Drift erkannt)" : ""),
          "Gesamtstatus: " + diag.summaryLabel + " (" + diag.okCount + "/4 OK)",
          "Gerät: " + m.deviceName + " (" + m.platform + ", " + m.deviceTrustRole + ")",
          "Geräte-ID (gekürzt): " + m.deviceIdShort + " | PubKey: " + m.devicePubKeyShort,
          "Server-TOFU (gekürzt): " + m.pinnedAdminKeyShort + " | DB-Epoch: " + m.dbEpochShort,
          "Umgebung: " + (m.isNativeApk ? "Android APK" : "Web/TMA") + " | Online: " + (m.serverOnline ? "Ja" : "Nein") + " | SW: " + (m.swActive ? "Aktiv" : "Inaktiv") + " | TG-API: " + m.tgApiSource,
          ""
        ];
        for (let i = 0; i < diag.items.length; i++) {
          const it = diag.items[i];
          lines.push(it.num + ". " + it.title + ": " + iconOf(it.status) + " " + it.detail);
        }
        return lines.join("\\n");
      }

      function renderAccountStatusDiagnosisHtmlClient() {
        const diag = buildTelePortAccountDiagnosticsClient();
        const isOpen = Boolean(state && state.accountDiagOpen);
        const isCopiedNow = Number(window._tpAccountDiagCopiedUntil || 0) > Date.now();
        const rowsHtml = diag.items.map((it) => {
          const statusCls = it.status === "ok" ? "is-ok" : (it.status === "err" ? "is-err" : "is-warn");
          const actionHtml = it.action
            ? '<button type="button" data-diag-focus-key="action:' + it.num + '" class="btn ui-inline ' + esc(it.action.cls || "") + ' tp-account-diag-action-btn" onclick="' + it.action.onclick + '">' + esc(it.action.label) + '</button>'
            : '';
          return '<div class="tp-account-diag-row ' + statusCls + '">' +
            '<span class="tp-account-diag-dot ' + statusCls + '" aria-hidden="true"></span>' +
            '<div class="tp-account-diag-text">' +
              '<div class="tp-account-diag-label">' + it.num + '. ' + esc(it.title) + '</div>' +
              '<div class="tp-account-diag-detail">' + esc(it.detail) + '</div>' +
            '</div>' +
            actionHtml +
          '</div>';
        }).join("");

        return '<details id="tpAccountDiagDetails" class="panel-box tp-account-diag-details" ontoggle="onToggleAccountDiagDetailsClient(this)"' + (isOpen ? ' open' : '') + '>' +
          '<summary data-diag-focus-key="summary" class="tp-account-diag-summary">' +
            '<span class="tp-account-diag-summary-left ui-inline">' +
              uiIcoClient("shield", "ui-ico-sm") +
              '<span>Für Techniker: Diagnose</span>' +
            '</span>' +
            '<span class="tp-account-diag-summary-right">' +
              '<span class="tp-account-diag-pill ' + diag.summaryTone + '">' +
                '<span class="tp-account-diag-dot ' + diag.summaryTone + '" aria-hidden="true"></span>' +
                '<span>' + esc(diag.summaryLabel) + '</span>' +
              '</span>' +
              '<span class="tp-account-diag-chevron" aria-hidden="true">▾</span>' +
            '</span>' +
          '</summary>' +
          '<div class="tp-account-diag-body">' +
            '<div class="tp-account-diag-list">' + rowsHtml + '</div>' +
            '<div class="tp-account-diag-footer">' +
              '<button type="button" id="tpAccountDiagCopyBtn" data-diag-focus-key="copy" class="btn ui-inline tp-account-diag-copy-btn' + (isCopiedNow ? ' is-copied' : '') + '" onclick="copyTelePortSafeDiagnosticsClient(this)">' +
                uiIcoClient(isCopiedNow ? "check" : "copy", "ui-ico-xs") +
                '<span>' + (isCopiedNow ? 'Kopiert ✓' : 'Diagnose kopieren (ohne Secrets)') + '</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</details>';
      }

      function refreshAccountStatusDiagnosisMountClient() {
        const mount = document.getElementById("tpAccountDiagMount");
        if (!mount) return;
        const curFocusEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected)
          ? currentSpatialEl
          : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
        const hadFocusInside = Boolean(curFocusEl && mount.contains(curFocusEl));
        const savedFocusKey = hadFocusInside && curFocusEl.getAttribute ? (curFocusEl.getAttribute("data-diag-focus-key") || "") : "";
        const detailsEl = document.getElementById("tpAccountDiagDetails");
        if (detailsEl && typeof detailsEl.open === "boolean" && state) {
          state.accountDiagOpen = detailsEl.open;
        }
        tpMountSafeTemplateClient(mount, renderAccountStatusDiagnosisHtmlClient());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (hadFocusInside) {
          const nextTarget = (savedFocusKey ? mount.querySelector('[data-diag-focus-key="' + savedFocusKey + '"]') : null) ||
            mount.querySelector('[data-diag-focus-key="summary"]');
          if (nextTarget) {
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(nextTarget, false);
            } else {
              try { nextTarget.focus({ preventScroll: true }); } catch (_fe) {}
            }
          }
        }
      }

      function onToggleAccountDiagDetailsClient(detailsEl) {
        if (!detailsEl) return;
        const nowOpen = Boolean(detailsEl.open);
        if (state) state.accountDiagOpen = nowOpen;
        if (
          nowOpen &&
          state &&
          state.isAuthenticated &&
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.listMyDevices === "function" &&
          typeof window.TelePortKeyring.getActiveDeviceCountOnServer === "function" &&
          window.TelePortKeyring.getActiveDeviceCountOnServer() === null
        ) {
          window.TelePortKeyring.listMyDevices()
            .then(() => { refreshAccountStatusDiagnosisMountClient(); })
            .catch(() => {});
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function focusAccountLoginBoxClient() {
        const uInp = document.getElementById("loginUsernameInp");
        const botBtn = document.querySelector(".account-login-shell .btn.blue, .account-login-shell .btn.green");
        const target = uInp || botBtn;
        if (target) {
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(target, true);
          } else {
            try { target.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_e) {}
            try { target.focus({ preventScroll: true }); } catch (_fe) {}
          }
        }
      }

      async function runAccountTofuCheckActionClient(btnEl) {
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.fetchVaultConfigAndPinTofu !== "function") {
          showHudToast("⚠️ Keyring noch nicht bereit.");
          return;
        }
        if (btnEl && btnEl.disabled) return;
        tpSetButtonBusyClient(btnEl, true, "Prüfe…");
        try {
          const meta = await window.TelePortKeyring.fetchVaultConfigAndPinTofu();
          if (meta && typeof meta === "object") {
            const st = window._tpServerTgApiConfigState || {};
            const apiIdNum = Number(meta.api_id || 0);
            const apiHashStr = String(meta.api_hash || "").trim();
            const configured = Boolean(apiIdNum > 0 && /^[a-fA-F0-9]{32}$/.test(apiHashStr));
            st.tg_api_configured = configured;
            st.server_api_id = configured ? apiIdNum : null;
            if (typeof meta.pinned_admin_ed25519_pubkey === "string" && meta.pinned_admin_ed25519_pubkey.trim()) {
              st.admin_ed25519_pubkey = meta.pinned_admin_ed25519_pubkey.trim();
            }
            st.fetched = true;
            st.fetchedAt = Date.now();
            st.auth_required = false;
            window._tpServerTgApiConfigState = st;
            window._tpLastWorkerOffline = false;
            if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
              rerenderMountedTgApiCredsCardsClient();
            }
          }
          refreshAccountStatusDiagnosisMountClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          showHudToast("✅ Server-Schlüssel (TOFU) verifiziert.");
        } catch (err) {
          const handled = typeof handleTelePortTofuSecurityErrorClient === "function"
            ? handleTelePortTofuSecurityErrorClient(err, { context: "account_diag" })
            : false;
          refreshAccountStatusDiagnosisMountClient();
          if (!handled) {
            showHudToast("⚠️ TOFU-Prüfung fehlgeschlagen: " + String(err && err.message ? err.message : err));
          }
        } finally {
          tpSetButtonBusyClient(btnEl, false);
        }
      }

      function copyTelePortSafeDiagnosticsClient(btnEl) {
        const text = buildTelePortSafeDiagnosticsReportTextClient();
        const showCopiedFeedback = () => {
          window._tpAccountDiagCopiedUntil = Date.now() + 2200;
          if (window._tpAccountDiagCopyResetTimer) {
            clearTimeout(window._tpAccountDiagCopyResetTimer);
          }
          if (btnEl && btnEl.isConnected) {
            const ico = typeof tpUiIcoNodeClient === "function" ? tpUiIcoNodeClient("check", "ui-ico-xs") : null;
            const span = document.createElement("span");
            span.textContent = "Kopiert ✓";
            btnEl.classList.add("is-copied");
            if (ico) btnEl.replaceChildren(ico, span);
            else btnEl.replaceChildren(span);
          }
          window._tpAccountDiagCopyResetTimer = setTimeout(() => {
            window._tpAccountDiagCopiedUntil = 0;
            const curBtn = document.getElementById("tpAccountDiagCopyBtn");
            if (!curBtn || !curBtn.isConnected) return;
            curBtn.classList.remove("is-copied");
            const copyIco = typeof tpUiIcoNodeClient === "function" ? tpUiIcoNodeClient("copy", "ui-ico-xs") : null;
            const resetSpan = document.createElement("span");
            resetSpan.textContent = "Diagnose kopieren (ohne Secrets)";
            if (copyIco) curBtn.replaceChildren(copyIco, resetSpan);
            else curBtn.replaceChildren(resetSpan);
          }, 2250);
          showHudToast("✅ Diagnose (ohne Secrets) kopiert.");
        };

        const execFallback = () => {
          let ta = null;
          try {
            ta = document.createElement("textarea");
            ta.value = text;
            ta.setAttribute("readonly", "readonly");
            ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, text.length);
            if (document.execCommand && document.execCommand("copy")) {
              showCopiedFeedback();
              return;
            }
          } catch (_e) {
          } finally {
            if (ta) {
              ta.value = "";
              ta.remove();
            }
          }
          showHudToast("⚠️ Zwischenablage blockiert – Kopieren nicht möglich.");
        };

        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(text).then(showCopiedFeedback, execFallback);
            return;
          }
        } catch (_e) {}
        execFallback();
      }

      if (typeof window !== "undefined") {
        window.detectReadableClientDeviceLabelClient = detectReadableClientDeviceLabelClient;
        window.normalizeDeviceDisplayNameClient = normalizeDeviceDisplayNameClient;
        window.formatShortDeviceIdClient = formatShortDeviceIdClient;
        window.formatDeviceLastSeenClient = formatDeviceLastSeenClient;
        window.renderTpV1DeviceCardHtmlClient = renderTpV1DeviceCardHtmlClient;
        window.buildTelePortAccountDiagnosticsClient = buildTelePortAccountDiagnosticsClient;
        window.buildTelePortSafeDiagnosticsReportTextClient = buildTelePortSafeDiagnosticsReportTextClient;
        window.renderAccountStatusDiagnosisHtmlClient = renderAccountStatusDiagnosisHtmlClient;
        window.refreshAccountStatusDiagnosisMountClient = refreshAccountStatusDiagnosisMountClient;
        window.onToggleAccountDiagDetailsClient = onToggleAccountDiagDetailsClient;
        window.focusAccountLoginBoxClient = focusAccountLoginBoxClient;
        window.runAccountTofuCheckActionClient = runAccountTofuCheckActionClient;
        window.copyTelePortSafeDiagnosticsClient = copyTelePortSafeDiagnosticsClient;
      }

      // =========================================================================
      // LANGZEIT-STABILITÄT: REQUEST-DEDUPLIZIERUNG + TTL-CACHE, TOMBSTONE-PURGE,
      // DB-EPOCH-RESET-CLEANUP & LRU-SPEICHER-DECKEL (MAX. 100 VERLAUFSEINTRÄGE)
      // =========================================================================
      const TP_HISTORY_LRU_MAX = 100;
      const _tpDedupInFlightMap = new Map();
      const _tpDedupTtlCacheMap = new Map();
      if (typeof window !== "undefined" && !(window._tpDeletedMediaIdsSet instanceof Set)) {
        window._tpDeletedMediaIdsSet = new Set();
      }

      function tpDedupCachedRequestClient(key, fetcherFn, opts) {
        const cacheKey = String(key || "").trim();
        const cfg = (opts && typeof opts === "object") ? opts : {};
        const ttlMs = Number.isFinite(Number(cfg.ttlMs)) ? Math.max(0, Number(cfg.ttlMs)) : 30000;
        const force = Boolean(cfg.force);
        const nowMs = Date.now();
        if (!cacheKey || typeof fetcherFn !== "function") {
          return Promise.resolve(null);
        }
        if (!force && ttlMs > 0 && _tpDedupTtlCacheMap.has(cacheKey)) {
          const hit = _tpDedupTtlCacheMap.get(cacheKey);
          if (hit && (nowMs - Number(hit.ts || 0)) < ttlMs) {
            return Promise.resolve(hit.value);
          }
          _tpDedupTtlCacheMap.delete(cacheKey);
        }
        if (!force && _tpDedupInFlightMap.has(cacheKey)) {
          return _tpDedupInFlightMap.get(cacheKey);
        }
        const task = Promise.resolve()
          .then(() => fetcherFn())
          .then((result) => {
            const allowCache = typeof cfg.shouldCache === "function"
              ? Boolean(cfg.shouldCache(result))
              : Boolean(result !== null && result !== undefined);
            if (ttlMs > 0 && allowCache) {
              if (_tpDedupTtlCacheMap.size >= 80) {
                const oldestKey = _tpDedupTtlCacheMap.keys().next().value;
                if (oldestKey !== undefined) _tpDedupTtlCacheMap.delete(oldestKey);
              }
              _tpDedupTtlCacheMap.set(cacheKey, { value: result, ts: Date.now() });
            }
            return result;
          });
        _tpDedupInFlightMap.set(cacheKey, task);
        task.finally(() => {
          if (_tpDedupInFlightMap.get(cacheKey) === task) {
            _tpDedupInFlightMap.delete(cacheKey);
          }
        });
        return task;
      }

      function invalidateTpDedupCacheClient(prefix) {
        const pref = String(prefix || "");
        if (!pref) {
          _tpDedupTtlCacheMap.clear();
          return;
        }
        for (const k of Array.from(_tpDedupTtlCacheMap.keys())) {
          if (k.includes(pref)) _tpDedupTtlCacheMap.delete(k);
        }
      }

      function normalizeMediaIdAliasesForPurgeClient(rawMid) {
        const clean = String(rawMid || "").trim();
        const out = new Set();
        if (!clean) return out;
        out.add(clean);
        const mMatch = clean.match(/^m_(\\d+)$/i);
        if (mMatch) {
          out.add("m_" + mMatch[1]);
        }
        const sMatch = clean.match(/^(?:tv|s)_(\\d+)$/i);
        if (sMatch) {
          out.add("tv_" + sMatch[1]);
          out.add("s_" + sMatch[1]);
        }
        return out;
      }

      function purgeDeletedMediaFromLocalViewsClient(deletedMediaIds) {
        const rawIds = Array.isArray(deletedMediaIds) ? deletedMediaIds : [];
        if (rawIds.length === 0) return 0;
        const aliasSet = new Set();
        for (let i = 0; i < rawIds.length; i++) {
          const aliases = normalizeMediaIdAliasesForPurgeClient(rawIds[i]);
          aliases.forEach((a) => {
            aliasSet.add(a);
            if (window._tpDeletedMediaIdsSet instanceof Set) {
              window._tpDeletedMediaIdsSet.add(a);
            }
          });
        }
        if (aliasSet.size === 0) return 0;
        let purgedCount = 0;

        // 1. „Zuletzt gesendet“ / Weiter-schauen (localStorage tma_recent_sent_v1) bereinigen
        try {
          const rawSent = localStorage.getItem("tma_recent_sent_v1");
          if (rawSent) {
            const parsed = JSON.parse(rawSent);
            if (Array.isArray(parsed)) {
              const nextSent = parsed.filter((x) => {
                if (!x) return false;
                const tc = x.typeCode === "s" ? "s" : "m";
                const mid = String(x.mediaId || ((tc === "s" ? "tv_" : "m_") + String(x.tmdbId || "")));
                const legacyMid = tc === "s" ? ("s_" + String(x.tmdbId || "")) : mid;
                const hit = aliasSet.has(mid) || aliasSet.has(legacyMid);
                if (hit) purgedCount++;
                return !hit;
              });
              if (nextSent.length !== parsed.length) {
                localStorage.setItem("tma_recent_sent_v1", JSON.stringify(nextSent.slice(0, TP_HISTORY_LRU_MAX)));
              }
            }
          }
        } catch (_e) {}

        // 2. Session-Bot-Sent-Map bereinigen
        try {
          if (typeof _tpBotSentSessionMap !== "undefined" && _tpBotSentSessionMap instanceof Map) {
            let changedSession = false;
            for (const [k, v] of Array.from(_tpBotSentSessionMap.entries())) {
              if (!v) continue;
              const tc = v.typeCode === "s" ? "s" : "m";
              const tid = Number(v.tmdbId || v.seriesId || 0);
              if (tid > 0 && (aliasSet.has((tc === "s" ? "tv_" : "m_") + tid) || (tc === "s" && aliasSet.has("s_" + tid)))) {
                _tpBotSentSessionMap.delete(k);
                changedSession = true;
                purgedCount++;
              }
            }
            if (changedSession && typeof persistBotDeliverySentSessionStoreClient === "function") {
              persistBotDeliverySentSessionStoreClient();
            }
          }
        } catch (_e) {}

        // 3. „Zuletzt gesehen“ (recentViewedList + localStorage tma_recent_viewed) bereinigen
        try {
          if (typeof recentViewedList !== "undefined" && Array.isArray(recentViewedList)) {
            const beforeLen = recentViewedList.length;
            recentViewedList = recentViewedList.filter((x) => {
              if (!x) return false;
              const tc = (x.type === "s" || x.contentType === "series") ? "s" : "m";
              const tid = Number(x.tmdbId || x.id || 0);
              const hit = tid > 0 && (aliasSet.has((tc === "s" ? "tv_" : "m_") + tid) || (tc === "s" && aliasSet.has("s_" + tid)));
              return !hit;
            });
            if (recentViewedList.length !== beforeLen) {
              purgedCount += (beforeLen - recentViewedList.length);
              if (typeof schedulePersistRecentViewedClient === "function") {
                schedulePersistRecentViewedClient();
              }
              if (typeof refreshRecentViewedStripDom === "function") {
                refreshRecentViewedStripDom();
              }
            }
          }
        } catch (_e) {}

        // 4. Favoriten / Merkliste UI-Cache bereinigen (keine Geister-Karten)
        try {
          if (typeof savedKeysSet !== "undefined" && savedKeysSet instanceof Set) {
            aliasSet.forEach((a) => {
              if (savedKeysSet.delete(a)) purgedCount++;
            });
          }
          if (typeof state !== "undefined" && state && Array.isArray(state.cachedWishlistItems)) {
            const beforeW = state.cachedWishlistItems.length;
            state.cachedWishlistItems = state.cachedWishlistItems.filter((it) => {
              if (!it) return false;
              const isTv = it.contentType === "series" || it.type === "s";
              const tid = Number(it.tmdbId || it.id || 0);
              const canon = String(it.media_id || (tid > 0 ? ((isTv ? "tv_" : "m_") + tid) : ""));
              return !aliasSet.has(canon) && !(isTv && tid > 0 && aliasSet.has("s_" + tid));
            });
            if (state.cachedWishlistItems.length !== beforeW) {
              purgedCount += (beforeW - state.cachedWishlistItems.length);
            }
          }
        } catch (_e) {}

        // 5. Details-, Such- & Discover-Caches bereinigen (inkl. persistenter localStorage-Details)
        try {
          let detailsCacheMutated = false;
          if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) {
            for (const k of Array.from(clientDetailsCache.keys())) {
              const m = String(k || "").match(/^(m|s)_(\\d+)_/);
              if (m) {
                const canon = (m[1] === "s" ? "tv_" : "m_") + m[2];
                if (aliasSet.has(canon) || aliasSet.has(m[1] + "_" + m[2])) {
                  clientDetailsCache.delete(k);
                  detailsCacheMutated = true;
                }
              }
            }
          }
          if (detailsCacheMutated && typeof schedulePersistDetailsCacheClient === "function") {
            schedulePersistDetailsCacheClient();
          }
          if (typeof clearPersistentBrowserApiCacheClient === "function") {
            clearPersistentBrowserApiCacheClient((routePath) => (
              routePath.endsWith("/details") || routePath.endsWith("/discover") || routePath.endsWith("/search")
            ));
          }
          if (typeof liveAutocompleteCache !== "undefined" && liveAutocompleteCache && typeof liveAutocompleteCache.clear === "function") {
            liveAutocompleteCache.clear();
          }
          if (typeof window._tpV1DiscoverResultCache !== "undefined" && window._tpV1DiscoverResultCache) {
            window._tpV1DiscoverResultCache = { key: "", entries: null };
          }
          if (typeof window._tpV1SearchResultCache !== "undefined" && window._tpV1SearchResultCache) {
            window._tpV1SearchResultCache = { key: "", entries: null };
          }
          if (window._clientApiGetCache instanceof Map) {
            for (const k of Array.from(window._clientApiGetCache.keys())) {
              if (k.includes("/discover") || k.includes("/search") || k.includes("/details") || k.includes("/wishlist")) {
                window._clientApiGetCache.delete(k);
              }
            }
          }
          // Aktuell geöffnetes Detail-Modal für gelöschten Titel schließen
          if (typeof state !== "undefined" && state && state.activeDetails) {
            const aTc = state.activeDetails.typeCode === "s" ? "s" : "m";
            const aId = Number(state.activeDetails.id || 0);
            if (aId > 0 && (aliasSet.has((aTc === "s" ? "tv_" : "m_") + aId) || (aTc === "s" && aliasSet.has("s_" + aId)))) {
              if (typeof closeDetailModal === "function") closeDetailModal();
            }
          }
          // Sichtbare Discover-/Such-Liste (state.items), Hero & Grid sofort bereinigen
          if (typeof state !== "undefined" && state && Array.isArray(state.items) && state.items.length > 0) {
            const beforeLen = state.items.length;
            const filteredItems = state.items.filter((it) => {
              if (!it || !it.id) return true;
              const itTc = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m";
              const itId = Number(it.id || 0);
              if (itId <= 0) return true;
              if (aliasSet.has((itTc === "s" ? "tv_" : "m_") + itId)) return false;
              if (itTc === "s" && aliasSet.has("s_" + itId)) return false;
              return true;
            });
            if (filteredItems.length !== beforeLen) {
              state.items = filteredItems;
              purgedCount += (beforeLen - filteredItems.length);
              if (typeof rebuildHeroSlides === "function") {
                try { rebuildHeroSlides(state.items); } catch (_he) {}
              }
              if (typeof renderDiscover === "function" && (state.currentView === "discover" || state.currentView === "search")) {
                try { renderDiscover(); } catch (_re) {}
              }
            }
          }
        } catch (_e) {}

        // 6. Sichtbare UI-Reihen sofort aktualisieren
        if (typeof window.mountContinueWatchingRowClient === "function") {
          try { window.mountContinueWatchingRowClient(); } catch (_e) {}
        }
        if (typeof syncRightMenuBadgesClient === "function") {
          try { syncRightMenuBadgesClient(); } catch (_e) {}
        }
        if (typeof state !== "undefined" && state && state.rightMenuTab && typeof renderRightMenuSubPanelEntriesOnlyClient === "function") {
          try { renderRightMenuSubPanelEntriesOnlyClient(false); } catch (_e) {}
        }
        if (typeof state !== "undefined" && state && state.currentView === "wishlist" && typeof renderWishlistViewDomOnly === "function") {
          try { renderWishlistViewDomOnly(); } catch (_e) {}
        }
        return purgedCount;
      }

      /**
       * DB-Epoch-Reset UI-Handler:
       * Leert AUSSCHLIESSLICH flüchtige Katalog-/Quellen-/Such-/Discover-/ETag-Caches.
       * Login, Keyring-Schlüssel, FSK-Profil/PIN und watch_progress bleiben 100% erhalten!
       */
      let _tpLastHandledEpochCleanupId = "";
      let _tpLastHandledEpochCleanupAt = 0;

      function handleDbEpochResetUiCleanupClient(detail) {
        const nextEpochStr = String((detail && (detail.newEpoch || detail.dbEpochId)) || "").trim();
        const nowMs = Date.now();
        // Doppel-Auslösung durch tp:v1-db-epoch-changed + tp:v1-catalog-epoch-reset für dieselbe Epoche vermeiden
        if (nextEpochStr && nextEpochStr === _tpLastHandledEpochCleanupId && (nowMs - _tpLastHandledEpochCleanupAt) < 10000) {
          return;
        }
        _tpLastHandledEpochCleanupId = nextEpochStr || ("ts:" + nowMs);
        _tpLastHandledEpochCleanupAt = nowMs;
        try {
          if (window._tpDeletedMediaIdsSet instanceof Set) {
            window._tpDeletedMediaIdsSet.clear();
          }
          invalidateTpDedupCacheClient("");
          if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) clientDetailsCache.clear();
          if (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) clientSeasonCache.clear();
          if (typeof clientSimilarCache !== "undefined" && clientSimilarCache instanceof Map) clientSimilarCache.clear();
          if (typeof liveAutocompleteCache !== "undefined" && liveAutocompleteCache && typeof liveAutocompleteCache.clear === "function") {
            liveAutocompleteCache.clear();
          }
          if (typeof window._tpV1DiscoverResultCache !== "undefined" && window._tpV1DiscoverResultCache) {
            window._tpV1DiscoverResultCache = { key: "", entries: null };
          }
          if (typeof window._tpV1SearchResultCache !== "undefined" && window._tpV1SearchResultCache) {
            window._tpV1SearchResultCache = { key: "", entries: null };
          }
          if (window._clientApiGetCache instanceof Map) {
            for (const k of Array.from(window._clientApiGetCache.keys())) {
              if (k.includes("/discover") || k.includes("/search") || k.includes("/details") || k.includes("/season") || k.includes("/similar")) {
                window._clientApiGetCache.delete(k);
              }
            }
          }
          if (typeof clearPersistentBrowserApiCacheClient === "function") {
            clearPersistentBrowserApiCacheClient((routePath) => (
              routePath.endsWith("/discover") ||
              routePath.endsWith("/search") ||
              routePath.endsWith("/details") ||
              routePath.endsWith("/season") ||
              routePath.endsWith("/similar")
            ));
          }
          try { localStorage.removeItem("tma_details_cache_v1"); } catch (_e) {}
          try { localStorage.removeItem("tma_discover_cache_v1"); } catch (_e) {}
          try { sessionStorage.removeItem("tma_discover_cache_v1"); } catch (_e) {}
          window._tpPendingDeltaSyncBadgeState = { upserted: 0, deleted: 0 };
          if (typeof state !== "undefined" && state && Array.isArray(state.items)) {
            state.items = [];
            if (typeof rebuildHeroSlides === "function") {
              try { rebuildHeroSlides([]); } catch (_he) {}
            }
            if (state.currentView === "discover" && typeof loadDiscover === "function") {
              try { loadDiscover(state.type, state.genreId, state.mode, state.sort); } catch (_le) {}
            }
          }
        } catch (_err) {}
        if (nextEpochStr && typeof showHudToast === "function") {
          showHudToast("🔄 Datenbank-Stand aktualisiert – Katalog wird ab Revision 0 neu geladen (Fortschritt & Login bleiben erhalten).");
        }
      }

      /**
       * Leiser Hintergrund-Janitor beim App-Start:
       * - Deckelt Verlaufs-Speicher strikt auf max. 100 LRU-Einträge.
       * - Räumt abgelaufene Temporärdaten/Caches still auf (respektiert SWR-Grace für Free-D1-Schonung;
       *   niemals Auth, Keys, FSK-PIN oder watch_progress).
       */
      function runQuietStartupStorageCleanupClient() {
        const nowMs = Date.now();
        const MAX_TEMP_AGE_MS = 24 * 60 * 60 * 1000;
        const SWR_GRACE_MS = 90 * 60 * 1000;
        const MAX_COVER_HEAL_AGE_MS = 14 * 24 * 60 * 60 * 1000;

        // 1. Verlaufseinträge strikt auf TP_HISTORY_LRU_MAX (100) deckeln (LRU nach Zeitstempel)
        const trimHistoryArrayKey = (storageKey, tsField) => {
          try {
            const raw = localStorage.getItem(storageKey);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return;
            const valid = parsed.filter((x) => x && typeof x === "object");
            valid.sort((a, b) => Number(b[tsField] || b.ts || 0) - Number(a[tsField] || a.ts || 0));
            const trimmed = valid.slice(0, TP_HISTORY_LRU_MAX);
            if (trimmed.length !== parsed.length) {
              localStorage.setItem(storageKey, JSON.stringify(trimmed));
            }
          } catch (_e) {}
        };
        trimHistoryArrayKey("tma_recent_viewed", "addedAt");
        trimHistoryArrayKey("tma_recent_sent_v1", "sentAt");

        // 2. Abgelaufene persistente API-Cache-Keys (tma_api_p_v1_*) & temporäre Keys aufräumen + Index synchron halten
        try {
          if (typeof localStorage !== "undefined" && localStorage.length > 0) {
            const keysToInspect = [];
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k) keysToInspect.push(k);
            }
            const removedPersistentKeys = new Set();
            for (let i = 0; i < keysToInspect.length; i++) {
              const k = keysToInspect[i];
              if (k === "tma_api_p_v1_idx") continue;
              const isPersistentApiKey = k.startsWith("tma_api_p_v1_");
              const isTempKey =
                k.startsWith("tma_api_c_") ||
                k.startsWith("tma_ls_c_") ||
                k.startsWith("tma_tmp_") ||
                k.startsWith("tp_tmp_") ||
                k.startsWith("tma_ac_cache_");
              if (isPersistentApiKey || isTempKey) {
                try {
                  const val = localStorage.getItem(k);
                  if (!val) {
                    localStorage.removeItem(k);
                    if (isPersistentApiKey) removedPersistentKeys.add(k);
                    continue;
                  }
                  const parsed = JSON.parse(val);
                  const expMs = Number(parsed?.exp || 0);
                  const isDiscoverEntry = typeof parsed?.key === "string" && parsed.key.includes("/discover");
                  if (expMs > 0) {
                    // Discover-SWR-Grace (90 Min) respektieren, damit der Instant-SWR-Start D1-Calls spart
                    const effectiveExp = isDiscoverEntry ? (expMs + SWR_GRACE_MS) : expMs;
                    if (nowMs > effectiveExp) {
                      localStorage.removeItem(k);
                      if (isPersistentApiKey) removedPersistentKeys.add(k);
                    }
                  } else {
                    const ts = Number(parsed?.ts || parsed?.savedAt || parsed?.updatedAt || 0);
                    const ttl = Number(parsed?.ttlMs || MAX_TEMP_AGE_MS);
                    if (!ts || (nowMs - ts) > Math.max(60000, Math.min(ttl, MAX_TEMP_AGE_MS * 7))) {
                      localStorage.removeItem(k);
                      if (isPersistentApiKey) removedPersistentKeys.add(k);
                    }
                  }
                } catch (_parseErr) {
                  localStorage.removeItem(k);
                  if (isPersistentApiKey) removedPersistentKeys.add(k);
                }
              }
            }
            if (removedPersistentKeys.size > 0) {
              try {
                const rawIdx = localStorage.getItem("tma_api_p_v1_idx");
                if (rawIdx) {
                  const parsedIdx = JSON.parse(rawIdx);
                  if (Array.isArray(parsedIdx)) {
                    const prunedIdx = parsedIdx.filter((item) => item && item.k && !removedPersistentKeys.has(item.k));
                    if (prunedIdx.length !== parsedIdx.length) {
                      localStorage.setItem("tma_api_p_v1_idx", JSON.stringify(prunedIdx));
                    }
                  }
                }
              } catch (_idxErr) {}
            }
          }
        } catch (_lsErr) {}

        // 3. Abgelaufene Einträge im persistenten Details-Cache & Cover-Heal-Cache kürzen
        try {
          const rawDet = localStorage.getItem("tma_details_cache_v1");
          if (rawDet) {
            const parsedDet = JSON.parse(rawDet);
            if (Array.isArray(parsedDet)) {
              const freshDet = parsedDet
                .filter((pair) => Array.isArray(pair) && pair[1] && (nowMs - Number(pair[1].ts || 0)) < MAX_TEMP_AGE_MS)
                .sort((a, b) => Number(b[1]?.ts || 0) - Number(a[1]?.ts || 0))
                .slice(0, TP_HISTORY_LRU_MAX);
              if (freshDet.length !== parsedDet.length) {
                localStorage.setItem("tma_details_cache_v1", JSON.stringify(freshDet));
              }
            }
          }
        } catch (_detErr) {}

        try {
          const rawHeal = localStorage.getItem("tma_cover_heal_v1");
          if (rawHeal) {
            const parsedHeal = JSON.parse(rawHeal);
            if (parsedHeal && typeof parsedHeal === "object" && !Array.isArray(parsedHeal)) {
              const entries = Object.entries(parsedHeal)
                .filter((pair) => pair[1] && (nowMs - Number(pair[1].ts || 0)) < MAX_COVER_HEAL_AGE_MS)
                .sort((a, b) => Number(b[1]?.ts || 0) - Number(a[1]?.ts || 0))
                .slice(0, 150);
              if (entries.length !== Object.keys(parsedHeal).length) {
                localStorage.setItem("tma_cover_heal_v1", JSON.stringify(Object.fromEntries(entries)));
              }
            }
          }
        } catch (_healErr) {}

        // 4. Abgelaufene temporäre sessionStorage-Cache-Keys bereinigen (inkl. parsed.exp)
        try {
          if (typeof sessionStorage !== "undefined" && sessionStorage.length > 0) {
            const sKeys = [];
            for (let i = 0; i < sessionStorage.length; i++) {
              const sk = sessionStorage.key(i);
              if (sk) sKeys.push(sk);
            }
            for (let i = 0; i < sKeys.length; i++) {
              const sk = sKeys[i];
              if (sk.startsWith("tma_api_c_") || sk.startsWith("tma_ss_c_") || sk.startsWith("tma_tmp_") || sk.startsWith("tp_tmp_")) {
                try {
                  const sVal = sessionStorage.getItem(sk);
                  const sParsed = sVal ? JSON.parse(sVal) : null;
                  const sExp = Number(sParsed?.exp || 0);
                  const sTs = Number(sParsed?.ts || 0);
                  if ((sExp > 0 && nowMs > sExp) || (!sExp && (!sTs || (nowMs - sTs) > MAX_TEMP_AGE_MS))) {
                    sessionStorage.removeItem(sk);
                  }
                } catch (_se) {
                  sessionStorage.removeItem(sk);
                }
              }
            }
          }
        } catch (_ssErr) {}
      }

      if (typeof window !== "undefined") {
        window.TP_HISTORY_LRU_MAX = TP_HISTORY_LRU_MAX;
        window.tpDedupCachedRequestClient = tpDedupCachedRequestClient;
        window.invalidateTpDedupCacheClient = invalidateTpDedupCacheClient;
        window.purgeDeletedMediaFromLocalViewsClient = purgeDeletedMediaFromLocalViewsClient;
        window.handleDbEpochResetUiCleanupClient = handleDbEpochResetUiCleanupClient;
        window.runQuietStartupStorageCleanupClient = runQuietStartupStorageCleanupClient;

        if (!window._tpStabilityLifecycleBound) {
          window._tpStabilityLifecycleBound = true;
          window.addEventListener("tp:v1-db-epoch-changed", (ev) => {
            handleDbEpochResetUiCleanupClient(ev && ev.detail ? ev.detail : null);
          });
          window.addEventListener("tp:v1-catalog-epoch-reset", (ev) => {
            handleDbEpochResetUiCleanupClient(ev && ev.detail ? ev.detail : null);
          });
          const scheduleJanitor = () => {
            try {
              if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(() => {
                  try { runQuietStartupStorageCleanupClient(); } catch (_e) {}
                }, { timeout: 4000 });
              } else {
                setTimeout(() => {
                  try { runQuietStartupStorageCleanupClient(); } catch (_e) {}
                }, 2600);
              }
            } catch (_e) {}
          };
          if (typeof document !== "undefined" && document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", scheduleJanitor, { once: true });
          } else {
            scheduleJanitor();
          }
        }
      }

