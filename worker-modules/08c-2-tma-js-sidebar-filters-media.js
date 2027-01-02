      let _tpPlaybackRepairInFlight = false;
      async function repairTeleportPlaybackReadyClient(btnEl) {
        if (_tpPlaybackRepairInFlight) return;
        _tpPlaybackRepairInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Prüfe…");
        } else if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Prüfe…";
        }
        try {
          if (typeof refreshServerTgApiConfigStatusClient === "function") {
            await refreshServerTgApiConfigStatusClient(true);
          }
          if (!window.TelePortNative && typeof ensureTelePortWebPlayReadyClient === "function") {
            if (typeof isTelePortServiceWorkerEnvironmentSupportedClient === "function" && isTelePortServiceWorkerEnvironmentSupportedClient()) {
              await ensureTelePortWebPlayReadyClient(3500);
            }
          }
          const stNow = getTeleportSystemStatusClient();
          refreshTeleportStatusAmpelBannerClient();
          if (stNow.playbackReady) {
            showHudToast("✅ Wiedergabe ist startklar.");
          } else if (stNow.playbackReason === "needs_api_wizard" && typeof openTgApiSetupWizardClient === "function") {
            openTgApiSetupWizardClient({ reason: "settings" });
          } else if (stNow.playbackReason === "sw_unsupported" && typeof showTelePortBrowserStreamRequiredDialogClient === "function") {
            showTelePortBrowserStreamRequiredDialogClient();
          } else if (stNow.playbackReason === "needs_account" || stNow.playbackReason === "needs_tdlib_login") {
            openTeleportTelegramLoginDirectClient();
          }
        } catch (_err) {
          refreshTeleportStatusAmpelBannerClient();
        } finally {
          _tpPlaybackRepairInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          } else if (btnEl) {
            btnEl.disabled = false;
          }
        }
      }

      function refreshTeleportStatusAmpelBannerClient() {
        const curFocused = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected)
          ? currentSpatialEl
          : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
        const settingsCard = document.getElementById("tpStatusAmpelSettingsCard");
        const wasFocusedInSettings = Boolean(curFocused && settingsCard && settingsCard.contains(curFocused));
        const settingsFocusOnclick = wasFocusedInSettings ? (curFocused.getAttribute("onclick") || "") : "";
        if (settingsCard && settingsCard.parentNode) {
          settingsCard.replaceWith(tpBuildSafeFragmentFromTrustedTemplateClient(renderTeleportStatusAmpelHtmlClient({ bannerMode: false })));
        }
        const mount = document.getElementById("tpStatusAmpelBannerMount");
        const activeDomEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
        const wasFocusedInMount = Boolean(curFocused && mount && mount.contains(curFocused));
        const mountFocusOnclick = wasFocusedInMount ? (curFocused.getAttribute("onclick") || "") : "";
        const mountFocusId = wasFocusedInMount ? (curFocused.id || "") : "";
        let savedMountInput = null;
        if (mount && activeDomEl && mount.contains(activeDomEl) && (activeDomEl.tagName === "INPUT" || activeDomEl.tagName === "TEXTAREA") && activeDomEl.id) {
          savedMountInput = {
            id: activeDomEl.id,
            value: activeDomEl.value,
            selStart: typeof activeDomEl.selectionStart === "number" ? activeDomEl.selectionStart : null,
            selEnd: typeof activeDomEl.selectionEnd === "number" ? activeDomEl.selectionEnd : null
          };
        }
        if (mount) {
          // Im Einstellungs-Tab selbst wird die vollständige Ampel angezeigt – dort kein doppeltes Banner
          if (state && state.currentView === "settings") {
            tpClearElClient(mount);
          } else if (typeof mountK3VipOnboardingBannerClient === "function" && mountK3VipOnboardingBannerClient(mount, getTeleportSystemStatusClient())) {
            // K3 Pure-DOM Willkommens- oder Zugangs-Karte aktiv
          } else {
            tpMountSafeTemplateClient(mount, renderTeleportStatusAmpelHtmlClient({ bannerMode: true }));
          }
          if (document.body) {
            const hasLargeOnboardingCard = Boolean(mount.querySelector("#tpDeviceKeyOnboardingCard"));
            const hasK3Sheet = Boolean(mount.querySelector("#tpK3SheetBackdrop"));
            document.body.classList.toggle("tp-onboarding-card-visible", hasLargeOnboardingCard);
            document.body.classList.toggle("tp-k3-sheet-open", hasK3Sheet);
          }
        }
        if (typeof updateHeaderVipBadgeClient === "function") {
          try { updateHeaderVipBadgeClient(); } catch (_vbErr) {}
        }
        const vipEmptyCard = document.getElementById("tpVipEmptyLibraryCard");
        if (vipEmptyCard && vipEmptyCard.parentNode && typeof renderVipStreamsEmptyStateCardHtmlClient === "function") {
          const localCountVip = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
          if (localCountVip === 0) {
            const wishBtnHtml = (state && state.isSearchMode && typeof buildEmptySearchWishBoardBtnHtmlClient === "function")
              ? buildEmptySearchWishBoardBtnHtmlClient(state.searchQuery || "")
              : "";
            vipEmptyCard.replaceWith(tpBuildSafeFragmentFromTrustedTemplateClient(renderVipStreamsEmptyStateCardHtmlClient({ wishBoardBtnHtml: wishBtnHtml })));
            const hitsEl = document.getElementById("sectionHitsCountLabel");
            if (hitsEl && typeof getVipStreamsEmptyStateHitsLabelClient === "function") {
              hitsEl.textContent = getVipStreamsEmptyStateHitsLabelClient();
            }
          }
        }
        if (typeof renderTelePortLifecycleCardsIntoMountsClient === "function") {
          try { renderTelePortLifecycleCardsIntoMountsClient(); } catch (_lcErr) {}
        }
        if (typeof refreshAccountStatusDiagnosisMountClient === "function" && document.getElementById("tpAccountDiagMount")) {
          refreshAccountStatusDiagnosisMountClient();
        }
        syncDeviceOnboardingAutoCheckClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (savedMountInput && mount) {
          const restoredInp = document.getElementById(savedMountInput.id);
          if (restoredInp && mount.contains(restoredInp)) {
            if (!restoredInp.value && savedMountInput.value) {
              restoredInp.value = savedMountInput.value;
            }
            try { restoredInp.focus({ preventScroll: true }); } catch (_fe) {}
            if (savedMountInput.selStart !== null && savedMountInput.selEnd !== null && typeof restoredInp.setSelectionRange === "function") {
              try { restoredInp.setSelectionRange(savedMountInput.selStart, savedMountInput.selEnd); } catch (_se) {}
            }
            return;
          }
        }
        if (typeof jumpSpatialFocus === "function") {
          if (wasFocusedInSettings) {
            const freshCard = document.getElementById("tpStatusAmpelSettingsCard");
            const btns = freshCard ? Array.from(freshCard.querySelectorAll("button:not(:disabled)")) : [];
            const target = btns.find(b => settingsFocusOnclick && b.getAttribute("onclick") === settingsFocusOnclick) || btns[0] || null;
            if (target) jumpSpatialFocus(target, false);
          } else if (wasFocusedInMount && mount && mount.firstElementChild) {
            let target = null;
            if (mountFocusId) {
              const byId = document.getElementById(mountFocusId);
              if (byId && mount.contains(byId) && !byId.disabled) {
                target = byId;
              } else if (byId && mount.contains(byId) && byId.disabled && mountFocusId === "tpK3MagicStartBtn") {
                target = byId;
              } else if (mountFocusId === "tpK3OpenLivePairBtn") {
                const liveBtn = document.getElementById("tpK3RefreshTicketBtn");
                if (liveBtn && mount.contains(liveBtn) && !liveBtn.disabled) target = liveBtn;
              } else if (mountFocusId === "tpK3CancelLivePairBtn" || mountFocusId === "tpK3RefreshTicketBtn") {
                const pairBtn = document.getElementById("tpK3OpenLivePairBtn");
                if (pairBtn && mount.contains(pairBtn) && !pairBtn.disabled) target = pairBtn;
              }
            }
            if (!target) {
              const btns = Array.from(mount.querySelectorAll("button:not(:disabled)"));
              target = btns.find(b => mountFocusOnclick && b.getAttribute("onclick") === mountFocusOnclick)
                || document.getElementById("tpK3TofuConfirmBtn")
                || document.getElementById("tpK3MagicStartBtn")
                || document.getElementById("tpK3RefreshTicketBtn")
                || document.getElementById("tpK3PairWithPhoneQrBtn")
                || document.getElementById("tpK3OpenLivePairBtn")
                || btns[0]
                || null;
            }
            if (target && mount.contains(target)) jumpSpatialFocus(target, false);
          }
        }
      }

      let _tpCacheReloadInFlight = false;
      async function reloadTeleportUiCacheAndCatalogClient(btnEl) {
        if (_tpCacheReloadInFlight || (typeof isTelePortCatalogSyncLockedClient === "function" && isTelePortCatalogSyncLockedClient())) {
          showHudToast("⏳ Synchronisierung läuft bereits…");
          return;
        }
        const rateRemSec = typeof getTelePortRateLimitRemainingSecClient === "function" ? getTelePortRateLimitRemainingSecClient() : 0;
        if (rateRemSec > 0) {
          showHudToast("⏳ Kurz pausiert – nächster Versuch in " + rateRemSec + " s…");
          return;
        }
        _tpCacheReloadInFlight = true;
        window._tpCatalogSyncActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Wird geladen…");
        } else if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Wird geladen…";
        }
        try {
          // 1. Nur flüchtige UI-/Karten-Caches im Speicher und localStorage leeren (NIEMALS Login/Session/Schlüssel!)
          try { if (typeof clientDetailsCache !== "undefined" && clientDetailsCache && typeof clientDetailsCache.clear === "function") clientDetailsCache.clear(); } catch (_e) {}
          try { if (typeof clientSeasonCache !== "undefined" && clientSeasonCache && typeof clientSeasonCache.clear === "function") clientSeasonCache.clear(); } catch (_e) {}
          try { if (typeof clientSimilarCache !== "undefined" && clientSimilarCache && typeof clientSimilarCache.clear === "function") clientSimilarCache.clear(); } catch (_e) {}
          try { window._lastAdminOverviewCache = null; } catch (_e) {}
          try { localStorage.removeItem("tma_details_cache_v1"); } catch (_e) {}
          try { localStorage.removeItem("tma_cover_heal_v1"); } catch (_e) {}
          try { localStorage.removeItem("tma_discover_cache_v1"); } catch (_e) {}

          // 2. Service-Worker & Browser-Cache-Storage leeren (ohne IndexedDB / Keyring anzutasten)
          try {
            if (navigator.serviceWorker && navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({ type: "TP_CLEAR_UI_CACHE" });
            }
          } catch (_e) {}
          try {
            if (typeof window.caches !== "undefined" && window.caches && typeof window.caches.keys === "function") {
              const keys = await window.caches.keys();
              await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
            }
          } catch (_e) {}

          // 3. Android WebView UI-Cache leeren (behält Keystore & lokale DB)
          try {
            if (window.TelePortNative && typeof window.TelePortNative.clearWebViewUiCache === "function") {
              window.TelePortNative.clearWebViewUiCache();
            }
          } catch (_e) {}

          // 4. Frischen Delta-Sync anstoßen (immer ab letzter lokal gespeicherter revision_id)
          let syncSummary = "";
          if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
            const syncRes = await window.TelePortCatalog.syncCatalogDelta({ forceFull: false });
            if (syncRes && syncRes.offline) {
              window._tpLastWorkerOffline = true;
              syncSummary = "🟠 Offline-Modus: UI-Cache geleert, lokale Katalogdaten bleiben aktiv.";
            } else if (syncRes && syncRes.ok) {
              window._tpLastWorkerOffline = false;
              if (window._tpCatalogSyncResumeState) window._tpCatalogSyncResumeState.interrupted = false;
              const upserts = Number(syncRes.upserted || 0);
              const totalNow = typeof window.TelePortCatalog.getAllCatalogItems === "function"
                ? window.TelePortCatalog.getAllCatalogItems().length
                : 0;
              syncSummary = "✅ UI-Cache geleert & Delta-Sync fertig (" + upserts + " aktualisiert · " + totalNow + " Titel bereit).";
            } else {
              const errMsg = syncRes && syncRes.error ? String(syncRes.error) : "Katalog-Synchronisierung konnte nicht abgeschlossen werden.";
              showHudToast("⚠️ UI-Cache geleert, aber Delta-Sync meldete einen Fehler: " + errMsg);
              refreshTeleportStatusAmpelBannerClient();
              return;
            }
          } else {
            syncSummary = "✅ UI-Cache geleert – lade Ansicht neu…";
          }

          window._tpStatusBannerDismissed = false;
          refreshTeleportStatusAmpelBannerClient();
          showHudToast(syncSummary);

          // Aktuelle Ansicht sanft aktualisieren
          if (state && state.currentView === "settings" && typeof loadSettingsView === "function") {
            await loadSettingsView();
          } else if (state && state.currentView === "admin" && typeof loadAdminPanelView === "function") {
            await loadAdminPanelView(true);
          } else if (typeof loadDiscover === "function") {
            await loadDiscover(state?.type || "m", state?.genre || "all", state?.mode || "trend", state?.sort || "pop_desc");
          }
        } catch (err) {
          showHudToast("⚠️ Cache & Katalog konnten nicht neu geladen werden: " + (err?.message || "Netzwerk- oder Browserfehler"));
        } finally {
          _tpCacheReloadInFlight = false;
          window._tpCatalogSyncActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          } else if (btnEl) {
            btnEl.disabled = false;
          }
        }
      }

      async function resumeTeleportCatalogSyncClient(btnEl, opts) {
        const isAuto = Boolean(opts && opts.auto);
        if (typeof isTelePortCatalogSyncLockedClient === "function" && isTelePortCatalogSyncLockedClient()) {
          if (!isAuto) showHudToast("⏳ Katalog-Synchronisierung läuft bereits…");
          return { ok: false, inFlight: true };
        }
        const rateRemSec = typeof getTelePortRateLimitRemainingSecClient === "function" ? getTelePortRateLimitRemainingSecClient() : 0;
        if (rateRemSec > 0) {
          if (!isAuto) showHudToast("⏳ Kurz pausiert – nächster Versuch in " + rateRemSec + " s…");
          return { ok: false, rateLimited: true };
        }
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          if (!isAuto) showHudToast("📡 Noch offline – Sync startet automatisch, sobald wieder Netz da ist.");
          return { ok: false, offline: true };
        }
        if (!window.TelePortCatalog || typeof window.TelePortCatalog.syncCatalogDelta !== "function") {
          if (!isAuto) showHudToast("⚠️ Katalog-Modul ist noch nicht bereit.");
          return { ok: false };
        }
        window._tpCatalogSyncActionInFlight = true;
        if (btnEl && typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Setze fort…");
        }
        try {
          // Immer ab der letzten lokal gespeicherten revision_id fortsetzen (forceFull: false)
          const syncRes = await window.TelePortCatalog.syncCatalogDelta({ forceFull: false });
          if (syncRes && syncRes.offline) {
            window._tpLastWorkerOffline = true;
            if (!isAuto) showHudToast("📡 Server aktuell noch nicht erreichbar – gespeicherter Stand bleibt erhalten.");
            refreshTeleportStatusAmpelBannerClient();
            return { ok: false, offline: true };
          }
          if (syncRes && syncRes.ok) {
            window._tpLastWorkerOffline = false;
            if (window._tpCatalogSyncResumeState) {
              window._tpCatalogSyncResumeState.interrupted = false;
              window._tpCatalogSyncResumeState.reason = "";
              window._tpCatalogSyncResumeState.dismissed = false;
            }
            const totalNow = getLocalTeleportCatalogCountClient();
            if (!isAuto) {
              showHudToast("✅ Sync fortgesetzt & abgeschlossen (" + totalNow.toLocaleString("de-DE") + " Titel bereit).");
            }
            refreshTeleportStatusAmpelBannerClient();
            if (state && state.currentView === "settings" && typeof loadSettingsView === "function") {
              await loadSettingsView();
            } else if (state && !state.isSearchMode && state.currentView === "discover" && typeof loadDiscover === "function") {
              await loadDiscover(state?.type || "m", state?.genreId || "all", state?.mode || "trend", state?.sort || "default");
            }
            return { ok: true, totalNow };
          }
          if (!isAuto) {
            showHudToast("⚠️ Sync konnte noch nicht fortgesetzt werden: " + String((syncRes && syncRes.error) || "Bitte kurz erneut versuchen."));
          }
          refreshTeleportStatusAmpelBannerClient();
          return { ok: false };
        } catch (err) {
          if (!isAuto) {
            showHudToast("⚠️ Sync-Fortsetzung fehlgeschlagen: " + String(err?.message || "Netzwerkfehler"));
          }
          refreshTeleportStatusAmpelBannerClient();
          return { ok: false };
        } finally {
          window._tpCatalogSyncActionInFlight = false;
          if (btnEl && typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          }
        }
      }

      let _tpFullCatalogResyncInFlight = false;
      async function forceFullTeleportCatalogResyncClient(btnEl) {
        if (_tpFullCatalogResyncInFlight || (typeof isTelePortCatalogSyncLockedClient === "function" && isTelePortCatalogSyncLockedClient())) {
          showHudToast("⏳ Katalog-Synchronisierung läuft bereits…");
          return;
        }
        const rateRemSec = typeof getTelePortRateLimitRemainingSecClient === "function" ? getTelePortRateLimitRemainingSecClient() : 0;
        if (rateRemSec > 0) {
          showHudToast("⏳ Kurz pausiert – nächster Versuch in " + rateRemSec + " s…");
          return;
        }
        _tpFullCatalogResyncInFlight = true;
        window._tpCatalogSyncActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Synchronisiere ab 0…");
        } else if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Synchronisiere ab 0…";
        }
        try {
          if (!window.TelePortCatalog) {
            showHudToast("⚠️ Katalog-Modul ist noch nicht bereit. Bitte kurz warten und erneut versuchen.");
            return;
          }
          window._tpStatusBannerDismissed = false;
          const syncRes = typeof window.TelePortCatalog.fullResyncCatalog === "function"
            ? await window.TelePortCatalog.fullResyncCatalog()
            : await window.TelePortCatalog.syncCatalogDelta({ forceFull: true });

          if (syncRes && syncRes.blockedByMissingKey) {
            showHudToast("🔑 Katalog-Schlüssel fehlt noch auf diesem Gerät – bitte zuerst Schlüssel importieren oder Gerät koppeln.");
            return { ok: false, blockedByMissingKey: true, totalNow: 0 };
          } else if (syncRes && syncRes.offline) {
            window._tpLastWorkerOffline = true;
            showHudToast("🟠 Offline-Modus: Server nicht erreichbar – lokaler Katalog bleibt unverändert.");
          } else if (syncRes && syncRes.ok) {
            window._tpLastWorkerOffline = false;
            if (window._tpCatalogSyncResumeState) window._tpCatalogSyncResumeState.interrupted = false;
            const totalNow = typeof window.TelePortCatalog.getAllCatalogItems === "function"
              ? window.TelePortCatalog.getAllCatalogItems().length
              : Number(syncRes.totalLocal || 0);
            showHudToast("✅ Katalog vollständig neu synchronisiert (" + totalNow + " Titel lokal entschlüsselt).");
          } else {
            const errMsg = syncRes && syncRes.error ? String(syncRes.error) : "Voll-Sync fehlgeschlagen.";
            showHudToast("⚠️ Katalog-Neu-Sync meldete einen Fehler: " + errMsg);
          }

          refreshTeleportStatusAmpelBannerClient();
          if (state && state.currentView === "settings" && typeof loadSettingsView === "function") {
            await loadSettingsView();
          } else if (state && state.currentView === "admin" && typeof loadAdminPanelView === "function") {
            await loadAdminPanelView(true);
          } else if (state && state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
            await runSearch(Boolean(state.bypassFilters), state.searchQuery, state.searchScope || "all", false, 1);
          } else if (typeof loadDiscover === "function") {
            await loadDiscover(state?.type || "m", state?.genreId || "all", state?.mode || "trend", state?.sort || "default");
          }
          return {
            ok: Boolean(syncRes && syncRes.ok),
            blockedByMissingKey: Boolean(syncRes && syncRes.blockedByMissingKey),
            totalNow: getLocalTeleportCatalogCountClient()
          };
        } catch (err) {
          showHudToast("⚠️ Vollständiger Katalog-Sync fehlgeschlagen: " + (err?.message || "Netzwerk- oder Browserfehler"));
          return { ok: false, blockedByMissingKey: false, totalNow: getLocalTeleportCatalogCountClient() };
        } finally {
          _tpFullCatalogResyncInFlight = false;
          window._tpCatalogSyncActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          } else if (btnEl) {
            btnEl.disabled = false;
          }
        }
      }

      const TP_LOCAL_SEARCH_DEBOUNCE_MS = 180;
      const TP_CATALOG_RENDER_CHUNK_SIZE = 40;

      function getLocalTeleportCatalogCountClient() {
        let activeCount = 0;
        try {
          if (typeof window !== "undefined" && window.TelePortCatalog) {
            if (typeof window.TelePortCatalog.getLocalCatalogTotalCount === "function") {
              const totalCnt = Number(window.TelePortCatalog.getLocalCatalogTotalCount() || 0);
              if (Number.isFinite(totalCnt) && totalCnt > activeCount) activeCount = totalCnt;
            }
            const items = typeof window.TelePortCatalog.getAllCatalogItems === "function"
              ? window.TelePortCatalog.getAllCatalogItems()
              : (typeof window.TelePortCatalog.getAllLocalCatalogItems === "function"
                  ? window.TelePortCatalog.getAllLocalCatalogItems()
                  : null);
            if (Array.isArray(items)) {
              let mapActive = 0;
              for (let i = 0; i < items.length; i++) {
                if (items[i] && !items[i].is_deleted) mapActive++;
              }
              if (mapActive > activeCount) activeCount = mapActive;
            }
          }
          if (typeof window !== "undefined" && window.TelePortNative && typeof window.TelePortNative.getNativeAuthStatus === "function") {
            const rawNative = window.TelePortNative.getNativeAuthStatus();
            if (rawNative) {
              const parsedNative = JSON.parse(rawNative);
              const nativeCnt = Number(parsedNative && parsedNative.catalog_count || 0);
              if (Number.isFinite(nativeCnt) && nativeCnt > activeCount) activeCount = nativeCnt;
            }
          }
        } catch (_e) {}
        return activeCount;
      }

      function isStrictLocalCatalogSearchActiveClient() {
        return getLocalTeleportCatalogCountClient() > 0;
      }

      function buildEmptySearchWishBoardBtnHtmlClient(queryText) {
        const cleanQ = String(queryText || "").trim();
        if (!cleanQ) return "";
        return '<button type="button" id="tpEmptySearchWishBtn" class="btn green" data-wish-query="' + esc(cleanQ) + '" onclick="submitSearchQueryToWishBoardClient(this.dataset.wishQuery, this)">' +
          'Diesen Film aufs ❤️ Wunsch-Board setzen' +
        '</button>';
      }

      let _tpWishSubmitInFlight = false;

      async function submitSearchQueryToWishBoardClient(rawQuery, btnEl) {
        const cleanQuery = String(rawQuery || (state && state.searchQuery) || "").trim().slice(0, 180);
        if (!cleanQuery) {
          if (typeof showHudToast === "function") showHudToast("⚠️ Bitte zuerst einen Titel eingeben.");
          return { ok: false, error: "EMPTY_QUERY" };
        }
        if (_tpWishSubmitInFlight) return { ok: false, error: "IN_FLIGHT" };
        _tpWishSubmitInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Wird gesendet…");
        } else if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Wird gesendet…";
        }
        try {
          const scope = String((state && state.searchScope) || "all").toLowerCase();
          const mediaType = (scope === "s" || scope === "tv" || scope === "series")
            ? "tv"
            : ((scope === "m" || scope === "movie") ? "movie" : "movie");

          // Native Android/Fire TV WebView path: Live-App-Key remains strictly inside AndroidKeyStore/TEE!
          if (
            typeof window !== "undefined" &&
            window.TelePortNative &&
            typeof window.TelePortNative.submitEncryptedWish === "function"
          ) {
            const rawNativeRes = window.TelePortNative.submitEncryptedWish(cleanQuery, mediaType);
            const parsedNative = JSON.parse(rawNativeRes || "{}");
            if (parsedNative && parsedNative.ok) {
              if (parsedNative.async && parsedNative.wish_id) {
                const _wMap = (window.__tpPendingNativeWishes instanceof Map)
                  ? window.__tpPendingNativeWishes
                  : (window.__tpPendingNativeWishes = new Map());
                _wMap.set(String(parsedNative.wish_id), {
                  wishId: String(parsedNative.wish_id),
                  query: cleanQuery,
                  btnEl,
                  prevLabel: btnEl ? btnEl.textContent : ""
                });
                return parsedNative;
              }
              if (btnEl) {
                btnEl.disabled = true;
                btnEl.textContent = "✅ Aufs ❤️ Wunsch-Board gesetzt!";
              }
              if (typeof showHudToast === "function") {
                showHudToast("❤️ „" + cleanQuery + "“ wurde E2E-verschlüsselt aufs Wunsch-Board gesetzt!");
              }
              return parsedNative;
            }
            const errCode = String((parsedNative && parsedNative.error) || "WISH_SUBMIT_FAILED");
            throw new Error(errCode);
          }

          const kr = typeof window !== "undefined" ? window.TelePortKeyring : null;
          const tpCrypto = typeof window !== "undefined" ? window.TelePortCrypto : null;
          if (!kr || typeof kr.getLiveAppKey !== "function" || !tpCrypto) {
            throw new Error("NO_LIVE_APP_KEY");
          }
          const encryptV2Fn = typeof tpCrypto.encryptGcmV2 === "function"
            ? (keyBytes, plainStr, aad, bucket) => tpCrypto.encryptGcmV2(keyBytes, plainStr, aad, bucket)
            : (typeof tpCrypto.encryptGcmV2Envelope === "function"
                ? (keyBytes, plainStr, aad, bucket) => tpCrypto.encryptGcmV2Envelope(plainStr, keyBytes, aad, bucket)
                : null);
          if (!encryptV2Fn) {
            throw new Error("CRYPTO_V2_UNAVAILABLE");
          }

          let keyObj = null;
          try {
            keyObj = kr.getLiveAppKey();
          } catch (_keyErr) {
            throw new Error("NO_LIVE_APP_KEY");
          }
          if (!keyObj || !keyObj.keyBytes || keyObj.keyBytes.length !== 32) {
            throw new Error("NO_LIVE_APP_KEY");
          }

          const rand12 = new Uint8Array(12);
          if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
            crypto.getRandomValues(rand12);
          } else {
            throw new Error("CSPRNG_UNAVAILABLE");
          }
          let randHex = "";
          for (let i = 0; i < rand12.length; i++) {
            randHex += rand12[i].toString(16).padStart(2, "0");
          }
          const wishId = "w_" + randHex;
          const keyVersion = Number(keyObj.keyVersion || 1);
          const aad = "v2|media_wishes|" + wishId + "|" + keyVersion;
          const payloadJson = JSON.stringify({
            title: cleanQuery,
            media_type: mediaType,
            created_at: Date.now()
          });
          const keyCopy = new Uint8Array(keyObj.keyBytes);
          let encryptedWishB64u = "";
          try {
            encryptedWishB64u = await encryptV2Fn(keyCopy, payloadJson, aad, 1024);
          } finally {
            keyCopy.fill(0);
          }

          const workerOriginBase = (__TMA_BOOT && __TMA_BOOT.workerOrigin)
            ? String(__TMA_BOOT.workerOrigin).replace(/\\/+$/, "")
            : (typeof location !== "undefined" ? location.origin : "");
          let resData = null;
          let httpStatus = 0;
          if (typeof kr.fetchWithKeyringAuth === "function") {
            const resp = await kr.fetchWithKeyringAuth("/api/wishes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                wish_id: wishId,
                key_version: keyVersion,
                encrypted_wish_b64u: encryptedWishB64u
              })
            });
            httpStatus = Number(resp && resp.status || 0);
            resData = await resp.json().catch(() => null);
          } else {
            resData = await apiFetchJson(workerOriginBase + "/api/wishes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                wish_id: wishId,
                key_version: keyVersion,
                encrypted_wish_b64u: encryptedWishB64u
              })
            });
            httpStatus = resData && resData.ok ? 200 : Number((resData && resData._httpStatus) || 400);
          }

          if (resData && resData.ok) {
            if (btnEl) {
              btnEl.disabled = true;
              btnEl.textContent = "✅ Aufs ❤️ Wunsch-Board gesetzt!";
            }
            if (typeof showHudToast === "function") {
              showHudToast("❤️ „" + cleanQuery + "“ wurde E2E-verschlüsselt aufs Wunsch-Board gesetzt!");
            }
            return resData;
          }
          const serverErr = String((resData && resData.error) || ("HTTP_" + httpStatus));
          throw new Error(serverErr);
        } catch (err) {
          const code = String((err && err.message) || "");
          let friendly = "⚠️ Wunsch konnte gerade nicht übermittelt werden.";
          if (code === "WISH_WEEKLY_LIMIT_REACHED") {
            friendly = "ℹ️ Wochenlimit erreicht (max. 5 offene Wünsche pro Woche).";
          } else if (code === "GUEST_WRITE_FORBIDDEN") {
            friendly = "🔒 Gäste können keine Einträge aufs Wunsch-Board setzen.";
          } else if (code === "NO_LIVE_APP_KEY") {
            friendly = "🔑 Bitte zuerst deinen Film-Schlüssel einrichten, um verschlüsselte Wünsche zu senden.";
          } else if (code === "UNAUTHORIZED" || code === "HTTP_401") {
            friendly = "🔒 Bitte zuerst anmelden, um einen Wunsch ans Wunsch-Board zu senden.";
          }
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          } else if (btnEl) {
            btnEl.disabled = false;
            btnEl.textContent = "Diesen Film aufs ❤️ Wunsch-Board setzen";
          }
          if (typeof showHudToast === "function") showHudToast(friendly);
          return { ok: false, error: code || "WISH_SUBMIT_FAILED" };
        } finally {
          _tpWishSubmitInFlight = false;
        }
      }

      function hasTelePortV1PlayableSourcesClient(entry) {
        if (!entry || typeof entry !== "object") return false;
        if (entry.is_deleted) return false;
        const meta = (entry.meta && typeof entry.meta === "object") ? entry.meta : {};
        const tmdbId = Number(entry.tmdb_id || meta.tmdb_id || 0);
        if (!Number.isFinite(tmdbId) || tmdbId <= 0) return false;
        if (
          meta.has_sources === false ||
          meta.has_streams === false ||
          meta.playable === false ||
          meta.hasVipStreams === false
        ) {
          return false;
        }
        const epIdx = (meta.episodes_index && typeof meta.episodes_index === "object") ? meta.episodes_index : null;
        let hasIndexedEpisodes = false;
        if (epIdx) {
          const epKeys = Object.keys(epIdx);
          for (let i = 0; i < epKeys.length; i++) {
            const arr = epIdx[epKeys[i]];
            if (Array.isArray(arr) && arr.length > 0) {
              hasIndexedEpisodes = true;
              break;
            }
          }
          if (epKeys.length > 0 && !hasIndexedEpisodes && !(Number(meta.source_count) > 0) && !(Number(meta.stream_count) > 0)) {
            return false;
          }
        }
        if (meta.source_count !== undefined && meta.source_count !== null && Number(meta.source_count) <= 0 && !hasIndexedEpisodes) {
          return false;
        }
        if (meta.stream_count !== undefined && meta.stream_count !== null && Number(meta.stream_count) <= 0 && !hasIndexedEpisodes) {
          return false;
        }
        if (Array.isArray(meta.sources) && meta.sources.length === 0 && !hasIndexedEpisodes) {
          return false;
        }
        return true;
      }

      async function triggerVipCatalogLoadOrKeySetupClient(btnEl) {
        try {
          const status = getTeleportSystemStatusClient();
          if (!status || !status.keyReady) {
            openTeleportKeySetupDirectClient();
            return;
          }
          const res = await forceFullTeleportCatalogResyncClient(btnEl);
          if (res && res.blockedByMissingKey) {
            openTeleportKeySetupDirectClient();
          }
        } catch (_e) {
          openTeleportKeySetupDirectClient();
        }
      }

      if (typeof window !== "undefined") {
        window.TP_LOCAL_SEARCH_DEBOUNCE_MS = TP_LOCAL_SEARCH_DEBOUNCE_MS;
        window.TP_CATALOG_RENDER_CHUNK_SIZE = TP_CATALOG_RENDER_CHUNK_SIZE;
        window.getTeleportSystemStatusClient = getTeleportSystemStatusClient;
        window.getTeleportCatalogSyncProgressClient = getTeleportCatalogSyncProgressClient;
        window.renderTeleportStatusAmpelHtmlClient = renderTeleportStatusAmpelHtmlClient;
        window.refreshTeleportStatusAmpelBannerClient = refreshTeleportStatusAmpelBannerClient;
        window.openTeleportTelegramLoginDirectClient = openTeleportTelegramLoginDirectClient;
        window.openTeleportKeySetupDirectClient = openTeleportKeySetupDirectClient;
        window.dismissTeleportStatusBannerClient = dismissTeleportStatusBannerClient;
        window.reloadTeleportUiCacheAndCatalogClient = reloadTeleportUiCacheAndCatalogClient;
        window.resumeTeleportCatalogSyncClient = resumeTeleportCatalogSyncClient;
        window.forceFullTeleportCatalogResyncClient = forceFullTeleportCatalogResyncClient;
        window.getLocalTeleportCatalogCountClient = getLocalTeleportCatalogCountClient;
        window.isStrictLocalCatalogSearchActiveClient = isStrictLocalCatalogSearchActiveClient;
        window.buildEmptySearchWishBoardBtnHtmlClient = buildEmptySearchWishBoardBtnHtmlClient;
        window.submitSearchQueryToWishBoardClient = submitSearchQueryToWishBoardClient;
        window.hasTelePortV1PlayableSourcesClient = hasTelePortV1PlayableSourcesClient;
        window.triggerVipCatalogLoadOrKeySetupClient = triggerVipCatalogLoadOrKeySetupClient;
        window.repairTeleportPlaybackReadyClient = repairTeleportPlaybackReadyClient;
        window.addEventListener("online", () => {
          window._tpLastWorkerOffline = false;
          refreshTeleportStatusAmpelBannerClient();
          const rs = window._tpCatalogSyncResumeState;
          const stNow = typeof getTeleportSystemStatusClient === "function" ? getTeleportSystemStatusClient() : null;
          if (rs && rs.interrupted && stNow && stNow.keyReady) {
            setTimeout(() => {
              if (typeof navigator !== "undefined" && navigator.onLine === false) return;
              resumeTeleportCatalogSyncClient(null, { auto: true }).catch(() => {});
            }, 600);
          }
        });
        window.addEventListener("offline", () => {
          window._tpLastWorkerOffline = true;
          refreshTeleportStatusAmpelBannerClient();
        });
        window.addEventListener("tp:v1-catalog-sync-progress", (ev) => {
          try {
            updateTeleportCatalogSyncProgressDomClient(ev && ev.detail ? ev.detail : null);
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-catalog-chunk-ready", (ev) => {
          try {
            const det = ev && ev.detail ? ev.detail : {};
            const chunkIdx = Number(det.chunkIndex || 0);
            const totalLocal = Number(det.catalogCount ?? det.totalLocal ?? 0);
            if (totalLocal > 0 && (chunkIdx === 1 || !document.querySelector("#moviesGrid .movie-card"))) {
              if (state && state.currentView === "discover" && !state.isSearchMode && typeof loadDiscover === "function") {
                loadDiscover(state.type, state.genreId, state.mode, state.sort);
              }
            }
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-vip-unlocked", () => {
          try {
            if (typeof _tpK3OnboardingState !== "undefined" && _tpK3OnboardingState) {
              _tpK3OnboardingState.liveTicket = null;
              _tpK3OnboardingState.feedback = "";
              _tpK3OnboardingState.feedbackKind = "";
              _tpK3OnboardingState.tofuMismatch = null;
            }
            if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
            if (typeof updateSyncBadge === "function") updateSyncBadge();
            refreshTeleportStatusAmpelBannerClient();
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-recovery-auto-healed", () => {
          try {
            if (typeof showHudToast === "function") {
              showHudToast("Dein VIP-Kino wurde automatisch wiederhergestellt ✓");
            }
            if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
            if (typeof updateSyncBadge === "function") updateSyncBadge();
            refreshTeleportStatusAmpelBannerClient();
            if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
              window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
            }
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-keyring-synced-tab", () => {
          try {
            if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
            if (typeof updateSyncBadge === "function") updateSyncBadge();
            refreshTeleportStatusAmpelBannerClient();
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-magic-link-detected", () => {
          try {
            refreshTeleportStatusAmpelBannerClient();
          } catch (_e) {}
        });
        window.addEventListener("tp:v1-live-app-key-available", (ev) => {
          stopDeviceOnboardingTimersClient();
          _tpDeviceOnboardingState.pairingState = null;
          _tpDeviceOnboardingState.pairingBusy = false;
          _tpDeviceOnboardingState.importOpen = false;
          _tpDeviceOnboardingState.bootstrapConflict = null;
          _tpDeviceOnboardingState.pairCodeInputOpen = false;
          _tpDeviceOnboardingState.pairCodeFeedback = "";
          _tpDeviceOnboardingState.pairCodeFeedbackKind = "";
          _tpDeviceOnboardingState.kcommitMismatchDiag = null;
          const evSource = ev && ev.detail && ev.detail.source ? String(ev.detail.source) : "";
          if (evSource && evSource !== "init" && typeof showKeyReceivedSuccessBannerClient === "function") {
            showKeyReceivedSuccessBannerClient(4800);
          }
          window._tpStatusBannerDismissed = false;
          try {
            if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) clientDetailsCache.clear();
            if (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) clientSeasonCache.clear();
            if (window._clientApiGetCache instanceof Map) {
              for (const k of Array.from(window._clientApiGetCache.keys())) {
                if (k.includes("/details") || k.includes("/season")) window._clientApiGetCache.delete(k);
              }
            }
            if (typeof clearPersistentBrowserApiCacheClient === "function") {
              clearPersistentBrowserApiCacheClient((routePath) => routePath.endsWith("/details") || routePath.endsWith("/season"));
            }
          } catch (_ce) {}
          if (typeof updateSyncBadge === "function") {
            try { updateSyncBadge(); } catch (_ub) {}
          }
          refreshTeleportStatusAmpelBannerClient();
          if (typeof window.syncTvReceiverLifecycleClient === "function") {
            try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
          }
        });
        window.addEventListener("tp:v1-catalog-synced", (ev) => {
          const syncDetail = ev && ev.detail && ev.detail.syncResult ? ev.detail.syncResult : null;
          const rs = window._tpCatalogSyncResumeState;
          if (syncDetail && (syncDetail.kcommitMismatch || syncDetail.errorCode === "GCM_V2_KCOMMIT_MISMATCH")) {
            _tpDeviceOnboardingState.kcommitMismatchDiag = {
              message: String(syncDetail.error || "Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen"),
              mismatchCount: Math.max(5, Number(syncDetail.kcommitMismatchCount || 5)),
              at: Date.now()
            };
            window._tpStatusBannerDismissed = false;
          } else if (syncDetail && syncDetail.ok && Number(syncDetail.totalLocal || 0) > 0) {
            _tpDeviceOnboardingState.kcommitMismatchDiag = null;
          }
          if (rs && syncDetail) {
            if (syncDetail.ok && !syncDetail.offline && !syncDetail.incomplete) {
              rs.interrupted = false;
              rs.reason = "";
            } else if ((syncDetail.offline || syncDetail.incomplete || (!syncDetail.ok && !syncDetail.blockedByMissingKey && !syncDetail.kcommitMismatch))) {
              rs.interrupted = true;
              rs.reason = syncDetail.offline ? "offline" : "error";
              if (Number(syncDetail.cursorRev || 0) > 0) rs.currentRev = Number(syncDetail.cursorRev);
              if (Number(syncDetail.headRev || 0) > 0) rs.headRev = Number(syncDetail.headRev);
              rs.at = Date.now();
              rs.dismissed = false;
            }
          }
          refreshTeleportStatusAmpelBannerClient();
          if (
            state &&
            state.currentView === "discover" &&
            typeof loadDiscover === "function" &&
            window.TelePortCatalog &&
            typeof window.TelePortCatalog.getAllCatalogItems === "function" &&
            window.TelePortCatalog.getAllCatalogItems().length > 0
          ) {
            const hasRenderedCards = Boolean(document.querySelector("#resultsGridContainer .card, #discoverGrid .card, #catalogGrid .card, .media-card"));
            const hasMountedVipEmpty = Boolean(document.getElementById("tpVipEmptyLibraryCard"));
            const hasEpochOrDeletion = Boolean(syncDetail && (syncDetail.epochReset === true || Number(syncDetail.deleted || 0) > 0));
            if (!hasRenderedCards || hasMountedVipEmpty || hasEpochOrDeletion) {
              try { loadDiscover(state.type, state.genreId, state.mode, state.sort); } catch (_de) {}
            }
          }
          const syncedDeletedIds = Array.isArray(ev?.detail?.deletedMediaIds)
            ? ev.detail.deletedMediaIds
            : (Array.isArray(syncDetail?.deletedMediaIds) ? syncDetail.deletedMediaIds : []);
          if (syncedDeletedIds.length > 0 && typeof window.purgeDeletedMediaFromLocalViewsClient === "function") {
            try { window.purgeDeletedMediaFromLocalViewsClient(syncedDeletedIds); } catch (_pe) {}
          }
          if (typeof window.renderQuickFilterPillsBarClient === "function") {
            try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
          }
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
          }
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            try { syncWishlistFromTelePortV1Client(); } catch (_e) {}
          }
        });
        window.addEventListener("tp:v1-watchlist-updated", () => {
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            try { syncWishlistFromTelePortV1Client(); } catch (_e) {}
          }
        });
        window.addEventListener("tp:v1-progress-updated", () => {
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
          }
        });
        window.addEventListener("tp:v1-tg-api-creds-changed", () => {
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            try { refreshDirectPlayButtonsApiKeyStateClient(); } catch (_e) {}
          }
          refreshTeleportStatusAmpelBannerClient();
        });
        const _prevTpOnNativeTdlibReady = window.__tpOnNativeTdlibReady;
        window.__tpOnNativeTdlibReady = function(tgUserId) {
          if (typeof _prevTpOnNativeTdlibReady === "function") {
            try { _prevTpOnNativeTdlibReady(tgUserId); } catch (_e) {}
          }
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            try { refreshDirectPlayButtonsApiKeyStateClient(); } catch (_e) {}
          }
          refreshTeleportStatusAmpelBannerClient();
        };
        const _prevTpOnNativeStatusChanged = window.__tpOnNativeStatusChanged;
        window.__tpOnNativeStatusChanged = function() {
          if (typeof _prevTpOnNativeStatusChanged === "function") {
            try { _prevTpOnNativeStatusChanged(); } catch (_e) {}
          }
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            try { refreshDirectPlayButtonsApiKeyStateClient(); } catch (_e) {}
          }
          refreshTeleportStatusAmpelBannerClient();
        };
        const _prevTpOnNativePaired = window.__tpOnNativePaired;
        window.__tpOnNativePaired = function() {
          if (typeof _prevTpOnNativePaired === "function") {
            try { _prevTpOnNativePaired(); } catch (_e) {}
          }
          if (typeof closeTeleportV1KeyringModalClient === "function") {
            try { closeTeleportV1KeyringModalClient(false); } catch (_e) {}
          }
          if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
            try { syncDeviceOnboardingAutoCheckClient(); } catch (_e) {}
          }
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
          }
          if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
            try { refreshDirectPlayButtonsApiKeyStateClient(); } catch (_e) {}
          }
          refreshTeleportStatusAmpelBannerClient();
          if (typeof showHudToast === "function") {
            try { showHudToast("✅ Gerät gekoppelt – Mediathek wird aktualisiert…"); } catch (_e) {}
          }
        };
        const _prevTpOnCatalogSynced = window.__tpOnCatalogSynced;
        window.__tpOnCatalogSynced = function(totalCatalogCount, meta) {
          if (typeof _prevTpOnCatalogSynced === "function") {
            try { _prevTpOnCatalogSynced(totalCatalogCount, meta); } catch (_e) {}
          }
          const m = meta && typeof meta === "object" ? meta : {};
          const didEpochReset = Boolean(m.epochReset);
          const deletedCount = Number(m.deletedCount || 0);
          const deletedIds = Array.isArray(m.deletedMediaIds) ? m.deletedMediaIds : [];
          if (didEpochReset && typeof window.handleDbEpochResetUiCleanupClient === "function") {
            try { window.handleDbEpochResetUiCleanupClient({ newEpoch: m.dbEpochId || "" }); } catch (_ee) {}
          }
          if (deletedIds.length > 0 && typeof window.purgeDeletedMediaFromLocalViewsClient === "function") {
            try { window.purgeDeletedMediaFromLocalViewsClient(deletedIds); } catch (_pe) {}
          }
          if (typeof updateSyncBadge === "function") {
            try { updateSyncBadge(); } catch (_e) {}
          }
          refreshTeleportStatusAmpelBannerClient();
          if (
            state &&
            state.currentView === "discover" &&
            typeof loadDiscover === "function" &&
            !didEpochReset &&
            !document.getElementById("modalRoot")?.firstElementChild &&
            (Number(totalCatalogCount || 0) > 0 || deletedCount > 0)
          ) {
            const hasRenderedCards = Boolean(document.querySelector("#resultsGridContainer .card, #discoverGrid .card, #catalogGrid .card, .media-card"));
            const hasMountedVipEmpty = Boolean(document.getElementById("tpVipEmptyLibraryCard"));
            if (!hasRenderedCards || hasMountedVipEmpty || deletedCount > 0) {
              try { loadDiscover(state.type, state.genreId, state.mode, state.sort); } catch (_de) {}
            }
          }
          if (typeof window.renderQuickFilterPillsBarClient === "function") {
            try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
          }
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            try { syncWishlistFromTelePortV1Client(); } catch (_e) {}
          }
        };
        const _prevTpOnNativeProgressUpdated = window.__tpOnNativeProgressUpdated;
        window.__tpOnNativeProgressUpdated = function(progressPayload) {
          if (typeof _prevTpOnNativeProgressUpdated === "function") {
            try { _prevTpOnNativeProgressUpdated(progressPayload); } catch (_e) {}
          }
          let parsed = null;
          if (progressPayload && typeof progressPayload === "object") {
            parsed = progressPayload;
          } else if (typeof progressPayload === "string" && progressPayload.trim()) {
            try { parsed = JSON.parse(progressPayload); } catch (_pe) {}
          }
          if (
            parsed &&
            window.TelePortCatalog &&
            typeof window.TelePortCatalog.applyNativeWatchProgressUpdate === "function"
          ) {
            try { void window.TelePortCatalog.applyNativeWatchProgressUpdate(parsed); } catch (_ae) {}
          } else {
            try {
              window.dispatchEvent(new CustomEvent("tp:v1-progress-updated", { detail: parsed || {} }));
            } catch (_evErr) {}
          }
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
          }
        };
        const _prevTpOnNativeSafVideoSelected = window.__tpOnNativeSafVideoSelected;
        window.__tpOnNativeSafVideoSelected = function(uriStr) {
          if (typeof _prevTpOnNativeSafVideoSelected === "function") {
            try { _prevTpOnNativeSafVideoSelected(uriStr); } catch (_e) {}
          }
          const cleanUri = String(uriStr || "").trim();
          window.__tpLastNativeSafVideoUri = cleanUri;
          try {
            window.dispatchEvent(new CustomEvent("tp:native-saf-video-selected", { detail: { uri: cleanUri } }));
          } catch (_e) {}
          if (cleanUri && typeof showHudToast === "function") {
            try { showHudToast("🎬 Lokale Video-Datei für Upload ausgewählt."); } catch (_e) {}
          }
        };
        const _prevTpOnNativeModeBMirrorResult = window.__tpOnNativeModeBMirrorResult;
        window.__tpOnNativeModeBMirrorResult = function(resultPayload) {
          if (typeof _prevTpOnNativeModeBMirrorResult === "function") {
            try { _prevTpOnNativeModeBMirrorResult(resultPayload); } catch (_e) {}
          }
          let parsed = null;
          if (resultPayload && typeof resultPayload === "object") {
            parsed = resultPayload;
          } else if (typeof resultPayload === "string" && resultPayload.trim()) {
            try { parsed = JSON.parse(resultPayload); } catch (_pe) {}
          }
          try {
            window.dispatchEvent(new CustomEvent("tp:native-mode-b-mirror-result", { detail: parsed || {} }));
          } catch (_e) {}
          if (typeof showHudToast === "function") {
            try {
              if (parsed && parsed.ok) {
                showHudToast("✅ Modus-B Cloud-Spiegelung gestartet.");
              } else {
                const errMsg = String((parsed && (parsed.error || parsed.message)) || "Unbekannter Fehler").slice(0, 120);
                showHudToast("⚠️ Modus-B Fehler: " + errMsg);
              }
            } catch (_e) {}
          }
        };
        const _prevTpOnNativeWishResult = window.__tpOnNativeWishResult;
        window.__tpOnNativeWishResult = function(resultPayload) {
          if (typeof _prevTpOnNativeWishResult === "function") {
            try { _prevTpOnNativeWishResult(resultPayload); } catch (_e) {}
          }
          let parsed = null;
          if (resultPayload && typeof resultPayload === "object") {
            parsed = resultPayload;
          } else if (typeof resultPayload === "string" && resultPayload.trim()) {
            try { parsed = JSON.parse(resultPayload); } catch (_pe) {}
          }
          try {
            window.dispatchEvent(new CustomEvent("tp:native-wish-result", { detail: parsed || {} }));
          } catch (_e) {}
          const _wMap = (window.__tpPendingNativeWishes instanceof Map) ? window.__tpPendingNativeWishes : null;
          const _resWishId = (parsed && parsed.wish_id) ? String(parsed.wish_id) : "";
          const pending = (_wMap && _resWishId && _wMap.has(_resWishId))
            ? _wMap.get(_resWishId)
            : ((_wMap && _wMap.size === 1 && !_resWishId) ? Array.from(_wMap.values())[0] : null);
          if (pending) {
            if (_wMap) _wMap.delete(pending.wishId);
            if (parsed && parsed.ok) {
              if (pending.btnEl) {
                pending.btnEl.disabled = true;
                pending.btnEl.textContent = "✅ Aufs ❤️ Wunsch-Board gesetzt!";
              }
              if (typeof showHudToast === "function") {
                try { showHudToast("❤️ „" + pending.query + "“ wurde E2E-verschlüsselt aufs Wunsch-Board gesetzt!"); } catch (_e) {}
              }
            } else {
              if (pending.btnEl) {
                if (typeof tpSetButtonBusyClient === "function") {
                  tpSetButtonBusyClient(pending.btnEl, false);
                } else {
                  pending.btnEl.disabled = false;
                  if (pending.prevLabel) pending.btnEl.textContent = pending.prevLabel;
                }
              }
              if (typeof showHudToast === "function") {
                const errMsg = String((parsed && (parsed.error || parsed.message)) || "WISH_SUBMIT_FAILED").slice(0, 120);
                try { showHudToast("⚠️ Wunsch fehlgeschlagen: " + errMsg); } catch (_e) {}
              }
            }
          }
        };
        setTimeout(() => {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }, 1200);
      }

      // =========================================================================
      // 1. GRÖSSEN-ANPASSUNG, DESIGN-THEMES (DARK/LIGHT/CYBERPUNK), FARBENBLIND-MODUS & SIDEBAR
      // =========================================================================
      const DEFAULT_UI_SCALE = { all: 100, text: 100, cover: 100, menu: 100 };
      let uiScale = (function() {
        try {
          const raw = localStorage.getItem("tma_ui_scale");
          if (raw) return { ...DEFAULT_UI_SCALE, ...JSON.parse(raw) };
        } catch (e) {}
        return { ...DEFAULT_UI_SCALE };
      })();

      let appTheme = (function() {
        try { return localStorage.getItem("tma_theme") || "dark"; } catch (e) { return "dark"; }
      })();
      let colorblindMode = (function() {
        try { return localStorage.getItem("tma_colorblind") === "1"; } catch (e) { return false; }
      })();
      let tvOverscanLevel = (function() {
        try {
          const v = String(localStorage.getItem("tma_tv_overscan") || "0").trim();
          return (v === "2.5" || v === "5") ? v : "0";
        } catch (e) { return "0"; }
      })();
      let mouseHoverNavEnabled = (function() {
        try {
          const v = localStorage.getItem("tma_mouse_hover_nav");
          return v === null ? true : v === "1";
        } catch (e) { return true; }
      })();
      let modalHoldNavEnabled = (function() {
        try {
          const v = localStorage.getItem("tma_modal_hold_nav");
          return v === null ? true : v === "1";
        } catch (e) { return true; }
      })();
      let trailerPreviewEnabled = (function() {
        try {
          const v = localStorage.getItem("tma_trailer_preview_enabled");
          return v === null ? true : v === "1";
        } catch (e) { return true; }
      })();

      const TRAILER_PROVIDERS_CLIENT = [
        { id: "youtube", label: "▶️ YouTube", shortLabel: "YouTube" },
        { id: "piped", label: "🛡️ Piped", shortLabel: "Piped" },
        { id: "invidiousDe", label: "🇩🇪 Invidious DE", shortLabel: "Invidious DE" },
        { id: "invidious1", label: "🕵️ Invidious (yewtu.be)", shortLabel: "yewtu.be" },
        { id: "invidious2", label: "🔒 Nadeko", shortLabel: "Nadeko" }
      ];
      let trailerProvider = (function() {
        try { return localStorage.getItem("tma_trailer_provider") || "youtube"; } catch (e) { return "youtube"; }
      })();

      function getTrailerProviderLabel(provId) {
        const found = TRAILER_PROVIDERS_CLIENT.find(p => p.id === (provId || trailerProvider));
        return found ? found.shortLabel : "YouTube";
      }

      function setTrailerProvider(nextProvider, persistRemote = true) {
        const valid = TRAILER_PROVIDERS_CLIENT.some(p => p.id === nextProvider) ? nextProvider : "youtube";
        trailerProvider = valid;
        try { localStorage.setItem("tma_trailer_provider", trailerProvider); } catch (e) {}
        if (state && state.settings) state.settings.trailerProvider = trailerProvider;
        if (state && state.sidebarOpen) renderFilterSidebarContent();
        const found = TRAILER_PROVIDERS_CLIENT.find(p => p.id === trailerProvider);
        showHudToast("🎬 Standard-Trailer Quelle: " + (found ? found.label : "▶️ YouTube"));
        if (persistRemote && state && state.isAuthenticated && chatId && chatId !== "guest") {
          apiFetchJson(API_BASE + "/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId, action: "save_trailer_provider", trailerProvider })
          }).catch(() => {});
        }
      }

      // Empfohlene Telegram Mini-App Farbpaletten (Header, Body & Bottom-Bar)
      const TELEGRAM_THEME_PALETTES_CLIENT = {
        neon: {
          name: "🌌 Neon-Cinema (Empfohlen für @BotFather)",
          headerColor: "#0B1021",
          backgroundColor: "#070B19",
          bottomBarColor: "#090D1C",
          accentCyan: "#00F0FF",
          accentViolet: "#8B5CF6"
        },
        cyberpunk: {
          name: "⚡ Cyberpunk Neon",
          headerColor: "#050112",
          backgroundColor: "#03000A",
          bottomBarColor: "#050112",
          accentCyan: "#00F0FF",
          accentViolet: "#FF1E8E"
        },
        dark: {
          name: "🌑 AMOLED Dark Cinema",
          headerColor: "#000000",
          backgroundColor: "#000000",
          bottomBarColor: "#000000",
          accentCyan: "#38BDF8",
          accentViolet: "#E50914"
        },
        light: {
          name: "☀️ Daylight Studio",
          headerColor: "#FFFFFF",
          backgroundColor: "#F5F7FA",
          bottomBarColor: "#F1F5F9",
          accentCyan: "#0284C7",
          accentViolet: "#6366F1"
        }
      };

      function syncTelegramWebAppColorsClient(themeKey = "", customColors = null) {
        const pal = customColors || TELEGRAM_THEME_PALETTES_CLIENT[themeKey || appTheme] || TELEGRAM_THEME_PALETTES_CLIENT.neon;
        try {
          const tgApp = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
          if (tgApp) {
            if (typeof tgApp.setHeaderColor === "function") tgApp.setHeaderColor(pal.headerColor);
            if (typeof tgApp.setBackgroundColor === "function") tgApp.setBackgroundColor(pal.backgroundColor);
            if (typeof tgApp.setBottomBarColor === "function") tgApp.setBottomBarColor(pal.bottomBarColor);
          }
          let metaTheme = document.querySelector('meta[name="theme-color"]');
          if (!metaTheme) {
            metaTheme = document.createElement("meta");
            metaTheme.name = "theme-color";
            document.head.appendChild(metaTheme);
          }
          metaTheme.content = pal.headerColor;
        } catch (e) {}
        return pal;
      }

      function dismissBootSplashscreen() {
        const el = document.getElementById("tmaBootSplashscreen");
        if (!el || el.classList.contains("splash-hidden")) return;
        el.classList.add("splash-hidden");
        setTimeout(() => {
          try { if (el && el.classList.contains("splash-hidden")) el.style.display = "none"; } catch (e) {}
        }, 300);
      }

      function previewBootSplashscreenClient() {
        const el = document.getElementById("tmaBootSplashscreen");
        if (!el) return;
        el.style.display = "flex";
        requestAnimationFrame(() => {
          el.classList.remove("splash-hidden");
        });
        setTimeout(() => {
          dismissBootSplashscreen();
        }, 1400);
      }
      setTimeout(dismissBootSplashscreen, 1100);

      function applyTvOverscanToDom() {
        const lvl = (tvOverscanLevel === "2.5" || tvOverscanLevel === "5") ? tvOverscanLevel : "0";
        const xVal = lvl === "5" ? "5vw" : lvl === "2.5" ? "2.5vw" : "0px";
        const yVal = lvl === "5" ? "4vh" : lvl === "2.5" ? "2.2vh" : "0px";
        if (document.documentElement) {
          document.documentElement.style.setProperty("--tv-os-x", xVal);
          document.documentElement.style.setProperty("--tv-os-y", yVal);
        }
        if (document.body) {
          document.body.setAttribute("data-tv-overscan", lvl);
        }
        if (typeof syncStickyHeaderCssVars === "function") {
          requestAnimationFrame(() => {
            try { syncStickyHeaderCssVars(); } catch (_e) {}
          });
        }
      }

      function setTvOverscanLevel(nextLevel) {
        const normalized = (String(nextLevel) === "2.5" || String(nextLevel) === "5") ? String(nextLevel) : "0";
        tvOverscanLevel = normalized;
        try { localStorage.setItem("tma_tv_overscan", normalized); } catch (e) {}
        applyTvOverscanToDom();
        if (state && state.sidebarOpen) renderFilterSidebarContent(false, { subPanelOnly: true });
        const label = normalized === "0" ? "0 % (Vollbild)" : (normalized.replace(".", ",") + " % Sicherheitsrand");
        showHudToast("📺 TV-Bildrand (Overscan): " + label);
      }
      window.setTvOverscanLevel = setTvOverscanLevel;

      function applyThemeAndAccessibilityToDom() {
        const activeTheme = appTheme || "dark";
        if (document.documentElement) document.documentElement.setAttribute("data-theme", activeTheme);
        document.body.setAttribute("data-theme", activeTheme);
        document.body.setAttribute("data-colorblind", colorblindMode ? "1" : "0");
        document.body.setAttribute("data-hover-nav", mouseHoverNavEnabled ? "1" : "0");
        applyTvOverscanToDom();
        syncTelegramWebAppColorsClient(appTheme || "dark");
      }
      applyThemeAndAccessibilityToDom();

      function setAppTheme(nextTheme) {
        appTheme = nextTheme || "dark";
        try { localStorage.setItem("tma_theme", appTheme); } catch (e) {}
        applyThemeAndAccessibilityToDom();
        if (state && state.sidebarOpen) renderFilterSidebarContent(false, { subPanelOnly: true });
        const themeLabel = appTheme === "light" ? "☀️ Light Mode" : appTheme === "cyberpunk" ? "⚡ Cyberpunk / Neon-Cinema Mode" : "🌙 Dark Mode";
        showHudToast("🎨 Design & Telegram-Farben: " + themeLabel);
      }

      function toggleColorblindMode() {
        colorblindMode = !colorblindMode;
        try { localStorage.setItem("tma_colorblind", colorblindMode ? "1" : "0"); } catch (e) {}
        applyThemeAndAccessibilityToDom();
        if (state && state.sidebarOpen) renderFilterSidebarContent(false, { subPanelOnly: true });
        const filterMount = document.getElementById("floatingFilterMount");
        if (filterMount) {
          const hadSpatialInFilterMount = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            filterMount.contains(currentSpatialEl)
          );
          tpMountSafeTemplateClient(filterMount, buildFloatingFilterBarHtml());
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (hadSpatialInFilterMount) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        }
        showHudToast(colorblindMode ? "👁️ Farbenblind-Modus aktiviert (Blau / Orange + Konturen)" : "👁️ Standard-Farbschema aktiviert");
      }

      function toggleMouseHoverNav() {
        mouseHoverNavEnabled = !mouseHoverNavEnabled;
        try { localStorage.setItem("tma_mouse_hover_nav", mouseHoverNavEnabled ? "1" : "0"); } catch (e) {}
        applyThemeAndAccessibilityToDom();
        const allowToggleFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (state && state.sidebarOpen) {
          renderFilterSidebarContent(false, { subPanelOnly: true });
          const sbBtn = document.getElementById("sidebarMouseHoverNavBtn");
          if (allowToggleFocus && sbBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(sbBtn, false);
        }
        if (state && state.currentView === "settings") {
          const stBtn = document.getElementById("settingsMouseHoverNavBtn");
          if (stBtn) {
            stBtn.classList.add("btn");
            stBtn.classList.toggle("blue", Boolean(mouseHoverNavEnabled));
            stBtn.replaceChildren(
              tpElClient("span", { text: "🖱️ Maus-Hover Navigation (Mauszeiger verschiebt Auswahl)" }),
              tpElClient("b", { text: mouseHoverNavEnabled ? "AKTIV (EIN)" : "INAKTIV (AUS)" })
            );
            if (allowToggleFocus && !state.sidebarOpen && typeof jumpSpatialFocus === "function") jumpSpatialFocus(stBtn, false);
          }
        }
        showHudToast(mouseHoverNavEnabled ? "🖱️ Maus-Hover Navigation: AKTIVIERT" : "🖱️ Maus-Hover Navigation: DEAKTIVIERT");
      }

      function toggleModalHoldNav() {
        modalHoldNavEnabled = !modalHoldNavEnabled;
        try { localStorage.setItem("tma_modal_hold_nav", modalHoldNavEnabled ? "1" : "0"); } catch (e) {}
        const allowToggleFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (state && state.sidebarOpen) {
          renderFilterSidebarContent(false, { subPanelOnly: true });
          const sbBtn = document.getElementById("sidebarModalHoldNavBtn");
          if (allowToggleFocus && sbBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(sbBtn, false);
        }
        if (state && state.currentView === "settings") {
          const stBtn = document.getElementById("settingsModalHoldNavBtn");
          if (stBtn) {
            stBtn.classList.add("btn");
            stBtn.classList.toggle("blue", Boolean(modalHoldNavEnabled));
            stBtn.replaceChildren(
              tpElClient("span", { text: "⏩ Langer Pfeildruck im Detail-Modal: Titel wechseln" }),
              tpElClient("b", { text: modalHoldNavEnabled ? "AKTIV (EIN)" : "INAKTIV (AUS)" })
            );
            if (allowToggleFocus && !state.sidebarOpen && typeof jumpSpatialFocus === "function") jumpSpatialFocus(stBtn, false);
          }
        }
        showHudToast(modalHoldNavEnabled ? "⏩ Langer Pfeildruck (Titel wechseln): AKTIV" : "⏩ Langer Pfeildruck (Titel wechseln): AUS");
      }

      function toggleTrailerPreviewSettingClient() {
        trailerPreviewEnabled = !trailerPreviewEnabled;
        try { localStorage.setItem("tma_trailer_preview_enabled", trailerPreviewEnabled ? "1" : "0"); } catch (e) {}
        const allowToggleFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (state && state.sidebarOpen) {
          renderFilterSidebarContent(false);
          const sbBtn = document.getElementById("sidebarTrailerPreviewBtn") || document.getElementById("sidebarTrailerPreviewQuickBtn");
          if (allowToggleFocus && sbBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(sbBtn, false);
        }
        if (state && state.currentView === "settings") {
          const stBtn = document.getElementById("settingsTrailerPreviewBtn");
          if (stBtn) {
            stBtn.classList.add("btn");
            stBtn.classList.toggle("blue", Boolean(trailerPreviewEnabled));
            stBtn.replaceChildren(
              tpElClient("span", { text: "🎥 Automatische Trailer-Vorschau auf der Detailbühne (Netflix-Modus)" }),
              tpElClient("b", { text: trailerPreviewEnabled ? "AKTIV (EIN)" : "INAKTIV (AUS)" })
            );
            if (allowToggleFocus && !state.sidebarOpen && typeof jumpSpatialFocus === "function") jumpSpatialFocus(stBtn, false);
          }
        }
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl && state && state.activeDetails) {
          if (!trailerPreviewEnabled && !stageEl.classList.contains("is-trailer-foreground-mode")) {
            if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
              stopDetailBackgroundVideoTeaserClient();
            }
          } else if (trailerPreviewEnabled && typeof scheduleDetailBackgroundVideoTeaserClient === "function") {
            scheduleDetailBackgroundVideoTeaserClient(state.activeDetails.trailers, false);
          }
        }
        showHudToast(trailerPreviewEnabled ? "🎥 Automatische Trailer-Vorschau: EIN (Netflix-Modus)" : "🎥 Automatische Trailer-Vorschau: AUS (Nur bei Klick auf Trailer)");
      }

      let hudToastTimer = null;
      function showHudToast(msg, opts = null) {
        const el = document.getElementById("hudToast");
        if (!el) return;
        const options = (opts && typeof opts === "object") ? opts : null;
        tpClearElClient(el);
        const textSpan = document.createElement("span");
        textSpan.textContent = String(msg || "");
        el.appendChild(textSpan);
        if (options && options.actionLabel && typeof options.onAction === "function") {
          const actBtn = document.createElement("button");
          actBtn.type = "button";
          actBtn.className = "hud-toast-action-btn";
          actBtn.textContent = String(options.actionLabel);
          actBtn.onclick = (ev) => {
            if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
            if (hudToastTimer) clearTimeout(hudToastTimer);
            el.style.display = "none";
            try { options.onAction(); } catch (_e) {}
          };
          el.appendChild(actBtn);
        }
        el.title = "Antippen zum Ausblenden";
        el.onclick = () => {
          if (hudToastTimer) clearTimeout(hudToastTimer);
          el.style.display = "none";
        };
        el.style.display = "flex";
        if (hudToastTimer) clearTimeout(hudToastTimer);
        const dur = Number(options?.durationMs) > 0
          ? Number(options.durationMs)
          : (options && options.actionLabel ? 5500 : 2500);
        hudToastTimer = setTimeout(() => { el.style.display = "none"; }, dur);
      }

      // Nicht-blockierende Custom Dialoge (Ersatz für window.prompt & window.confirm im iFrame/Telegram WebApp)
      let activeCustomDialogResolver = null;
      let lastCustomDialogTriggerEl = null;
      function closeCustomDialog(resultValue) {
        const root = document.getElementById("customDialogRoot");
        if (root) tpClearElClient(root);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (activeCustomDialogResolver) {
          const fn = activeCustomDialogResolver;
          activeCustomDialogResolver = null;
          fn(resultValue);
        }
        const restoreEl = lastCustomDialogTriggerEl;
        lastCustomDialogTriggerEl = null;
        const allowDialogRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (restoreEl && allowDialogRestore && typeof jumpSpatialFocus === "function") {
          setTimeout(() => {
            if (
              shouldUseAutoSpatialFocusClient() &&
              !document.getElementById("customDialogRoot")?.firstElementChild &&
              restoreEl.isConnected &&
              !restoreEl.disabled &&
              (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(restoreEl))
            ) {
              jumpSpatialFocus(restoreEl, false);
            }
          }, 20);
        } else if (!allowDialogRestore && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      function showCustomConfirm(messageText, confirmLabel = "✅ Bestätigen") {
        if (activeCustomDialogResolver) {
          const staleResolve = activeCustomDialogResolver;
          activeCustomDialogResolver = null;
          try { staleResolve(false); } catch (_e) {}
        }
        return new Promise((resolve) => {
          activeCustomDialogResolver = resolve;
          const root = document.getElementById("customDialogRoot");
          if (!root) { activeCustomDialogResolver = null; resolve(true); return; }
          const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
          if (curEl && curEl !== document.body && !root.contains(curEl)) {
            lastCustomDialogTriggerEl = curEl;
          }
          const isDangerConfirm = /lösch|reset|leeren|entfern|trennen|deaktivier|abmeld/i.test(String(confirmLabel || "") + " " + String(messageText || ""));
          const backdrop = tpElClient("div", {
            "class": "tp-overlay-backdrop",
            style: "z-index:100500",
            role: "alertdialog",
            "aria-modal": "true",
            "aria-label": "Bestätigung",
            onClick: (ev) => { if (ev.target === backdrop) closeCustomDialog(false); }
          }, [
            tpElClient("div", { "class": "tp-overlay-card is-compact" + (isDangerConfirm ? " is-warn" : "") }, [
              tpElClient("div", { "class": "tp-overlay-header" }, [
                tpElClient("div", { "class": "tp-overlay-title ui-inline" }, [
                  tpUiIcoNodeClient("shield", "ui-ico-sm"),
                  tpElClient("span", { text: "Bestätigung" })
                ]),
                tpElClient("button", {
                  type: "button",
                  "class": "btn close-slate tp-close-btn",
                  title: "Schließen (Esc)",
                  "aria-label": "Schließen",
                  onClick: () => closeCustomDialog(false)
                }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
              ]),
              tpElClient("p", { "class": "tp-overlay-desc", text: String(messageText || "") }),
              tpElClient("div", { "class": "tp-overlay-actions" }, [
                tpElClient("button", {
                  type: "button",
                  id: "customConfirmCancelBtn",
                  "class": "btn",
                  text: "Abbrechen",
                  onClick: () => closeCustomDialog(false)
                }),
                tpElClient("button", {
                  type: "button",
                  id: "customConfirmOkBtn",
                  "class": "btn " + (isDangerConfirm ? "danger" : "blue"),
                  text: String(confirmLabel || ""),
                  onClick: () => closeCustomDialog(true)
                })
              ])
            ])
          ]);
          root.replaceChildren(backdrop);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof syncTelegramBackButtonClient === "function") {
            syncTelegramBackButtonClient();
          }
          setTimeout(() => {
            const okBtn = document.getElementById("customConfirmOkBtn");
            if (!okBtn) return;
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(okBtn, false);
            } else if (typeof okBtn.focus === "function") {
              try { okBtn.focus({ preventScroll: true }); } catch (_e) {}
            }
          }, 25);
        });
      }

      function showCustomPrompt(titleText, defaultValue = "") {
        if (activeCustomDialogResolver) {
          const staleResolve = activeCustomDialogResolver;
          activeCustomDialogResolver = null;
          try { staleResolve(null); } catch (_e) {}
        }
        return new Promise((resolve) => {
          activeCustomDialogResolver = resolve;
          const root = document.getElementById("customDialogRoot");
          if (!root) { activeCustomDialogResolver = null; resolve(defaultValue || null); return; }
          const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
          if (curEl && curEl !== document.body && !root.contains(curEl)) {
            lastCustomDialogTriggerEl = curEl;
          }
          const promptInp = tpElClient("input", {
            id: "customPromptInp",
            "class": "tma-input",
            placeholder: "Name eingeben...",
            style: "width:100%;padding:10px 12px;font-size:13.5px;margin-bottom:12px"
          });
          promptInp.value = String(defaultValue || "");
          promptInp.addEventListener("keydown", (ev) => {
            if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
              ev.preventDefault();
              ev.stopPropagation();
              closeCustomDialog(promptInp.value);
            } else if (ev.key === "Escape") {
              ev.preventDefault();
              ev.stopPropagation();
              closeCustomDialog(null);
            }
          });
          const promptBackdrop = tpElClient("div", {
            "class": "tp-overlay-backdrop",
            style: "z-index:100500",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": String(titleText || "Eingabe"),
            onClick: (ev) => { if (ev.target === promptBackdrop) closeCustomDialog(null); }
          }, [
            tpElClient("div", { "class": "tp-overlay-card is-compact" }, [
              tpElClient("div", { "class": "tp-overlay-header" }, [
                tpElClient("div", { "class": "tp-overlay-title", text: String(titleText || "") }),
                tpElClient("button", {
                  type: "button",
                  "class": "btn close-slate tp-close-btn",
                  title: "Schließen (Esc)",
                  "aria-label": "Schließen",
                  onClick: () => closeCustomDialog(null)
                }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
              ]),
              promptInp,
              tpElClient("div", { "class": "tp-overlay-actions" }, [
                tpElClient("button", {
                  type: "button",
                  "class": "btn",
                  text: "Abbrechen",
                  onClick: () => closeCustomDialog(null)
                }),
                tpElClient("button", {
                  type: "button",
                  "class": "btn green",
                  onClick: () => closeCustomDialog(promptInp.value || "")
                }, [tpUiIcoNodeClient("save", "ui-ico-xs"), tpElClient("span", { text: "Speichern" })])
              ])
            ])
          ]);
          root.replaceChildren(promptBackdrop);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof syncTelegramBackButtonClient === "function") {
            syncTelegramBackButtonClient();
          }
          setTimeout(() => {
            const inp = document.getElementById("customPromptInp");
            if (inp) {
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(inp, false);
              }
              try { inp.focus({ preventScroll: true }); inp.select(); } catch (_e) {}
            }
          }, 40);
        });
      }

      let liveZoomBadgeTimer = null;
      function showLiveZoomBadgeClient(labelText) {
        const el = document.getElementById("liveZoomBadgeEl");
        if (!el) return;
        el.textContent = labelText || ("🔍 Zoom: " + Number(uiScale.all || 100) + "%");
        el.classList.add("visible");
        if (liveZoomBadgeTimer) clearTimeout(liveZoomBadgeTimer);
        liveZoomBadgeTimer = setTimeout(() => {
          el.classList.remove("visible");
        }, 1500);
      }

      function applyUiScaleToDom() {
        const root = document.documentElement;
        const w = window.innerWidth || 1024;
        const isTvDev = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        // Android TV / Fire TV nutzen bereits 200% System-Skalierung (960x540 CSS-px auf 1080p/4K) ->
        // KEIN 1.42x Desktop-Boost auf TV, sondern saubere 10-Foot-Proportionen passend zum echten CSS-Viewport!
        const desktopCinemaBoost = isTvDev
          ? (w >= 1600 ? 1.18 : (w >= 1200 ? 1.0 : 0.85))
          : (w >= 900 ? 1.42 : (w >= 700 ? 1.15 : 1.0));
        const sAll = Math.min(1.65, Math.max(0.65, Number(uiScale.all || 100) / 100));
        const sText = Math.min(1.65, Math.max(0.7, Number(uiScale.text || 100) / 100));
        const sCover = Math.min(1.85, Math.max(0.65, Number(uiScale.cover || 100) / 100));
        const sMenu = Math.min(1.55, Math.max(0.7, Number(uiScale.menu || 100) / 100));
        const menuBoost = isTvDev ? Math.min(1.05, desktopCinemaBoost) : Math.min(1.22, desktopCinemaBoost);
        const clampScale = (val, minV, maxV) => Math.min(maxV, Math.max(minV, val));
        // Sanfte, proportionale Zielgrenzen gegen Überlauf/Bleed bei Extrem-Kombinationen (z. B. 160% + 160% oder 65% + 65%)
        const effAll = clampScale(sAll * desktopCinemaBoost, 0.72, isTvDev ? 1.56 : (w >= 900 ? 1.88 : 1.52));
        const effText = clampScale(sText * sAll * desktopCinemaBoost, 0.78, isTvDev ? 1.58 : (w >= 900 ? 1.98 : 1.56));
        const effCover = clampScale(sCover * sAll * desktopCinemaBoost, 0.68, isTvDev ? 1.85 : (w >= 900 ? 2.30 : 1.72));
        const effMenu = clampScale(sMenu * sAll * menuBoost, 0.78, isTvDev ? 1.38 : (w >= 900 ? 1.48 : 1.32));
        const effTopbar = clampScale(sMenu * (0.72 + 0.28 * sAll) * Math.min(1.10, menuBoost), 0.80, w >= 1100 ? 1.32 : (w >= 700 ? 1.22 : (w >= 540 ? 1.12 : 1.06)));
        const effBadge = clampScale(0.86 + (effText - 1) * 0.34, 0.78, 1.32);
        root.style.setProperty("--desktop-cinema-boost", desktopCinemaBoost.toFixed(3));
        root.style.setProperty("--scale-all", effAll.toFixed(3));
        root.style.setProperty("--scale-text", effText.toFixed(3));
        root.style.setProperty("--scale-cover", effCover.toFixed(3));
        root.style.setProperty("--scale-menu", effMenu.toFixed(3));
        root.style.setProperty("--scale-topbar", effTopbar.toFixed(3));
        root.style.setProperty("--scale-badge", effBadge.toFixed(3));
        if (typeof syncStickyHeaderCssVars === "function") {
          try {
            if (typeof requestAnimationFrame === "function") {
              requestAnimationFrame(() => { try { syncStickyHeaderCssVars(); } catch (_e) {} });
            } else {
              syncStickyHeaderCssVars();
            }
          } catch (_e) {}
        }
      }
      applyUiScaleToDom();

      // Automatische Geräteerkennung (User-Agent + Fire TV / Silk + Viewport)
      function detectClientDeviceAndAdapt() {
        const ua = String(navigator.userAgent || "").toLowerCase();
        const w = window.innerWidth || 1024;
        const maxTouch = Number(navigator.maxTouchPoints || 0);
        const nativeBridge = (typeof window !== "undefined" && window.TelePortNative) ? window.TelePortNative : null;
        let nativePlatform = "";
        try {
          if (nativeBridge && typeof nativeBridge.getPlatform === "function") {
            nativePlatform = String(nativeBridge.getPlatform() || "").toLowerCase();
          }
        } catch (_e) {}
        const isApkUa = /teleportapk\\//i.test(ua) || Boolean(nativeBridge);
        const isFireTv = nativePlatform === "firetv" || /teleportapk\\/[^\\s]+.*\\bfiretv\\b/i.test(ua) || /\\baft[a-z0-9]{1,5}\\b|fire\\s?tv/i.test(ua) || (/\\bsilk\\b/i.test(ua) && !/mobile/i.test(ua) && maxTouch === 0 && w >= 900);
        const isSmartTv = isFireTv || nativePlatform === "androidtv" || /teleportapk\\/[^\\s]+.*\\bandroidtv\\b/i.test(ua) || /android.*tv|smart-tv|smarttv|googletv|bravia|webos|tizen|crkey|playstation|xbox|nintendo/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua) && maxTouch === 0 && w >= 900);
        let devType = "desktop";
        let devLabel = "💻 Desktop";
        if (isSmartTv) {
          devType = "tv";
          devLabel = isFireTv ? (isApkUa ? "📺 Fire TV App" : "📺 Fire TV") : (isApkUa ? "📺 Android TV App" : "📺 Smart-TV / Controller");
        } else if (nativePlatform === "mobile" || /teleportapk\\/[^\\s]+.*\\bmobile\\b/i.test(ua)) {
          devType = "mobile";
          devLabel = "📱 TelePort App";
        } else if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
          devType = "tablet";
          devLabel = "📟 Tablet";
        } else if (/iphone|ipod|android.*mobile|windows phone|mobile/i.test(ua) || w <= 640) {
          devType = "mobile";
          devLabel = "📱 Mobil";
        }
        document.body.setAttribute("data-device", devType);
        // Smarte Leistungsstufe (optional: auto | lite | full) mit automatischer Erkennung wie am TV
        // (TV, Datensparmodus, langsames Netz 2G/3G, Akku <= 20%, Reduced Motion, <=4 Kerne / <=4 GB RAM)
        let perfPref = "auto";
        try {
          const savedPref = String(localStorage.getItem("tma_perf_mode") || "auto").toLowerCase();
          if (savedPref === "lite" || savedPref === "full" || savedPref === "auto") perfPref = savedPref;
        } catch (_e) {}
        let autoLite = false;
        let autoReasonCode = "full";
        let autoReasonLabel = "Voll-Modus aktiv";
        if (devType === "tv") {
          autoLite = true;
          autoReasonCode = "tv";
          autoReasonLabel = "Smart-TV Lite aktiv";
        } else {
          try {
            const reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            const cpuCores = Number(navigator.hardwareConcurrency || 0);
            const devMemGb = Number(navigator.deviceMemory || 0);
            const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
            const saveData = Boolean(conn && conn.saveData);
            const effType = String((conn && conn.effectiveType) || "").toLowerCase();
            const isSlowNet = effType === "slow-2g" || effType === "2g" || effType === "3g";
            const isLowBattery = Boolean(window.__tpBatteryLowDischarging === true);
            if (saveData) {
              autoLite = true;
              autoReasonCode = "save_data";
              autoReasonLabel = "Auto-Lite · Datensparmodus";
            } else if (isSlowNet) {
              autoLite = true;
              autoReasonCode = "slow_net";
              autoReasonLabel = "Auto-Lite · Netz (" + effType.toUpperCase() + ")";
            } else if (isLowBattery) {
              autoLite = true;
              autoReasonCode = "low_battery";
              autoReasonLabel = "Auto-Lite · Akku ≤ 20%";
            } else if (reducedMotion) {
              autoLite = true;
              autoReasonCode = "reduced_motion";
              autoReasonLabel = "Auto-Lite · Reduzierte Bewegung";
            } else if ((cpuCores > 0 && cpuCores <= 4) || (devMemGb > 0 && devMemGb <= 4)) {
              autoLite = true;
              autoReasonCode = "low_hw";
              autoReasonLabel = "Auto-Lite · Kompakte Hardware";
            }
          } catch (_e) {}
        }
        const isLitePerf = perfPref === "lite" ? true : (perfPref === "full" ? (devType === "tv") : autoLite);
        const effReasonLabel = perfPref === "lite"
          ? "Lite-Modus (Manuell aktiv)"
          : (perfPref === "full" && devType !== "tv"
              ? "Voll-Modus (Manuell aktiv)"
              : autoReasonLabel);
        document.body.setAttribute("data-perf", isLitePerf ? "lite" : "full");
        document.body.setAttribute("data-perf-pref", perfPref);
        document.body.setAttribute("data-perf-reason", perfPref === "auto" ? autoReasonCode : perfPref);
        window.__tpPerfStatusLabel = effReasonLabel;
        if (devType === "tv" || isLitePerf) {
          try {
            if (localStorage.getItem("tma_trailer_preview_enabled") === null) {
              trailerPreviewEnabled = false;
            }
          } catch (_e) {
            trailerPreviewEnabled = false;
          }
        }
        if (isApkUa) {
          document.body.setAttribute("data-apk", "1");
        } else {
          document.body.removeAttribute("data-apk");
        }
        if (isFireTv) {
          document.body.setAttribute("data-tv-profile", "firetv");
        } else {
          document.body.removeAttribute("data-tv-profile");
        }
        const b = document.getElementById("deviceBadge");
        if (b) b.textContent = devLabel;
        applyUiScaleToDom();
      }
      function getTeleportPerfModePrefClient() {
        try {
          const v = String(localStorage.getItem("tma_perf_mode") || "auto").toLowerCase();
          if (v === "lite" || v === "full" || v === "auto") return v;
        } catch (_e) {}
        return "auto";
      }
      function getTeleportPerfStatusLabelClient() {
        return String(window.__tpPerfStatusLabel || (isTeleportLitePerfClient() ? "Lite-Modus aktiv" : "Voll-Modus aktiv"));
      }
      function setTeleportPerfModePrefClient(mode) {
        const clean = (mode === "lite" || mode === "full") ? mode : "auto";
        try { localStorage.setItem("tma_perf_mode", clean); } catch (_e) {}
        detectClientDeviceAndAdapt();
        if (typeof showHudToast === "function") {
          const msg = clean === "lite"
            ? "Lite-Modus aktiviert (schneller & akkuschonend)"
            : (clean === "full"
                ? "Voll-Modus aktiviert (Kino-Effekte)"
                : ("Leistungsmodus: Automatisch (" + getTeleportPerfStatusLabelClient() + ")"));
          showHudToast(msg);
        }
      }
      function isTeleportLitePerfClient() {
        return Boolean(
          document.body &&
          (document.body.getAttribute("data-perf") === "lite" || document.body.getAttribute("data-device") === "tv")
        );
      }
      window.isTeleportLitePerfClient = isTeleportLitePerfClient;
      window.getTeleportPerfModePrefClient = getTeleportPerfModePrefClient;
      window.setTeleportPerfModePrefClient = setTeleportPerfModePrefClient;
      window.getTeleportPerfStatusLabelClient = getTeleportPerfStatusLabelClient;
      detectClientDeviceAndAdapt();
      if (!window.__tpReducedMotionListenerBound) {
        window.__tpReducedMotionListenerBound = true;
        try {
          if (typeof window.matchMedia === "function") {
            const rmMq = window.matchMedia("(prefers-reduced-motion: reduce)");
            if (rmMq && typeof rmMq.addEventListener === "function") {
              rmMq.addEventListener("change", detectClientDeviceAndAdapt);
            }
          }
        } catch (_e) {}
        try {
          const connObj = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
          if (connObj && typeof connObj.addEventListener === "function") {
            connObj.addEventListener("change", detectClientDeviceAndAdapt);
          }
        } catch (_e) {}
        try {
          if (typeof navigator.getBattery === "function") {
            navigator.getBattery().then((bat) => {
              if (!bat) return;
              const syncBatteryState = () => {
                const nextLow = Boolean(!bat.charging && typeof bat.level === "number" && bat.level <= 0.20);
                if (window.__tpBatteryLowDischarging !== nextLow) {
                  window.__tpBatteryLowDischarging = nextLow;
                  detectClientDeviceAndAdapt();
                }
              };
              syncBatteryState();
              if (typeof bat.addEventListener === "function") {
                bat.addEventListener("levelchange", syncBatteryState);
                bat.addEventListener("chargingchange", syncBatteryState);
              }
            }).catch(() => {});
          }
        } catch (_e) {}
      }
      let _clientResizeDebounceTimer = null;
      window.addEventListener("resize", () => {
        if (_clientResizeDebounceTimer) clearTimeout(_clientResizeDebounceTimer);
        _clientResizeDebounceTimer = setTimeout(detectClientDeviceAndAdapt, 150);
      }, { passive: true });

      let _uiScaleLocalPersistTimer = null;
      function schedulePersistUiScaleLocalClient() {
        if (_uiScaleLocalPersistTimer) clearTimeout(_uiScaleLocalPersistTimer);
        _uiScaleLocalPersistTimer = setTimeout(() => {
          _uiScaleLocalPersistTimer = null;
          const writeScale = () => {
            try { localStorage.setItem("tma_ui_scale", JSON.stringify(uiScale)); } catch (_e) {}
          };
          if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
            window.requestIdleCallback(writeScale, { timeout: 1000 });
          } else {
            writeScale();
          }
        }, 200);
      }

      let _uiScalePersistDebounceTimer = null;
      function schedulePersistUiScaleRemoteClient() {
        if (!state || !state.isAuthenticated || !chatId || chatId === "guest") return;
        if (typeof isTeleportV1ZeroWorkerOfflineActiveClient === "function" && isTeleportV1ZeroWorkerOfflineActiveClient()) return;
        if (_uiScalePersistDebounceTimer) clearTimeout(_uiScalePersistDebounceTimer);
        _uiScalePersistDebounceTimer = setTimeout(() => {
          _uiScalePersistDebounceTimer = null;
          if (typeof isTeleportV1ZeroWorkerOfflineActiveClient === "function" && isTeleportV1ZeroWorkerOfflineActiveClient()) return;
          apiFetchJson(API_BASE + "/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId, action: "save_ui_scale", uiScale })
          }).catch(() => {});
        }, 700);
      }

      function setUiScaleValue(key, val, persistRemote = true) {
        const clamped = Math.min(160, Math.max(65, Number(val) || 100));
        uiScale[key] = clamped;
        schedulePersistUiScaleLocalClient();
        applyUiScaleToDom();
        if (state && state.sidebarOpen) renderFilterSidebarContent(false, { subPanelOnly: true });
        const labelPrefix = key === "all" ? "🔍 Zoom" : key === "text" ? "🔤 Textgröße" : key === "cover" ? "🖼️ Covergröße" : "🎛️ Menügröße";
        showLiveZoomBadgeClient(labelPrefix + ": " + clamped + "%");
        if (persistRemote) {
          schedulePersistUiScaleRemoteClient();
        }
      }

      function adjustOverallScaleStep(delta) {
        const cur = Number(uiScale.all || 100);
        setUiScaleValue("all", cur + delta, true);
      }

      function resetUiScale() {
        uiScale = { ...DEFAULT_UI_SCALE };
        try { localStorage.setItem("tma_ui_scale", JSON.stringify(uiScale)); } catch (e) {}
        applyUiScaleToDom();
        if (state && state.sidebarOpen) renderFilterSidebarContent(false, { subPanelOnly: true });
        showLiveZoomBadgeClient("🔍 Zoom: 100% (Standard)");
        schedulePersistUiScaleRemoteClient();
      }

      let _lastSidebarSubPanelTab = null;
      const _lastSidebarSubFocusByTab = {};

      function focusFirstSidebarFilterOption(ignoreSaved = false) {
        const subPanel = document.getElementById("sidebarRightSubPanel");
        const isPickableSubEl = (el) => Boolean(
          el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null
        );
        if (subPanel && state.sidebarTab) {
          const saved = !ignoreSaved ? _lastSidebarSubFocusByTab[state.sidebarTab] : null;
          if (saved) {
            let restored = null;
            if (saved.dfId && typeof CSS !== "undefined" && CSS.escape) {
              restored = subPanel.querySelector('[data-df-id="' + CSS.escape(saved.dfId) + '"]');
            }
            if (!restored && saved.id && saved.id !== "sidebarSubBackBtn" && saved.id !== "sidebarSubResetBtn") {
              const byId = document.getElementById(saved.id);
              if (byId && subPanel.contains(byId)) restored = byId;
            }
            if (isPickableSubEl(restored) && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(restored, true);
              return;
            }
          }
          // Sequenzielle Priorität (NICHT Komma-Selektor!), damit NIEMALS versehentlich "#sidebarSubBackBtn" (Übersicht) statt des echten Inhalts getroffen wird – aktive Filter/Optionen zuerst!
          const prioritySelectors = [
            ".direct-filter-grid .direct-filter-card.state-inc .df-btn.inc",
            ".direct-filter-grid .direct-filter-card.state-exc .df-btn.exc",
            ".direct-filter-grid .df-btn",
            "#sidebarDesignBody .btn.blue",
            "#sidebarDesignBody .btn",
            "#sidebarScaleBody .scale-opts .btn.blue",
            "#sidebarScaleBody .scale-opts .btn",
            ".tv-sync-panel-box .btn",
            ".btn:not(#sidebarSubBackBtn):not(#sidebarSubResetBtn)",
            "#sidebarSubBackBtn"
          ];
          for (let i = 0; i < prioritySelectors.length; i++) {
            const hit = subPanel.querySelector(prioritySelectors[i]);
            if (isPickableSubEl(hit) && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(hit, true);
              return;
            }
          }
        }
        const body = document.getElementById("sidebarDrawerBody");
        if (!body) return;
        const firstCatTab = body.querySelector(".sidebar-menu-row");
        if (firstCatTab && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(firstCatTab, false);
        }
      }

      function shouldUseAutoSpatialFocusClient() {
        return Boolean(
          (typeof isKeyboardNavActive !== "undefined" && isKeyboardNavActive) ||
          (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient())
        );
      }

      function closeSidebarSubPanelToMain() {
        const prevTab = state.sidebarTab;
        state.sidebarTab = null;
        state.sidebarDesignOpen = false;
        state.sidebarScaleOpen = false;
        renderFilterSidebarContent(false);
        if (prevTab && shouldUseAutoSpatialFocusClient()) {
          const rowBtn = document.getElementById("sidebarCatTab_" + prevTab) || document.getElementById("sidebarSecBtn_" + prevTab);
          if (rowBtn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(rowBtn, true);
          }
        }
        syncTelegramBackButtonClient();
      }

      function toggleFilterSidebar(initialTab) {
        if (initialTab) {
          state.sidebarTab = initialTab;
          state.sidebarOpen = true;
        } else {
          state.sidebarOpen = !state.sidebarOpen;
          if (state.sidebarOpen) {
            state.sidebarTab = null;
          }
        }
        if (!state.sidebarOpen) {
          closeFilterSidebar(false);
          return;
        }
        const drawer = document.getElementById("filterSidebarDrawer");
        const backdrop = document.getElementById("sidebarBackdrop");
        const curTrig = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected && (!drawer || !drawer.contains(currentSpatialEl)))
          ? currentSpatialEl
          : (document.activeElement && document.activeElement !== document.body && (!drawer || !drawer.contains(document.activeElement)) ? document.activeElement : null);
        if (curTrig && typeof lastElevatorReturnEl !== "undefined" && (!lastElevatorReturnEl || !document.body.contains(lastElevatorReturnEl))) {
          lastElevatorReturnEl = curTrig;
        }
        const isOverDetailLower = Boolean(
          document.body &&
          document.body.classList.contains("tp-detail-lower-zone") &&
          document.querySelector("#modalRoot #detailContentBodyEl")
        );
        if (drawer) {
          drawer.classList.add("open");
          drawer.classList.toggle("is-forced-overlay", isOverDetailLower);
        }
        if (backdrop) {
          backdrop.classList.add("open");
          backdrop.classList.toggle("is-forced-overlay", isOverDetailLower);
        }
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowAutoSpatial = shouldUseAutoSpatialFocusClient();
        if (typeof closeAutocomplete === "function") {
          closeAutocomplete();
        }
        if (typeof closeSearchGenreDropdownOverlay === "function") {
          closeSearchGenreDropdownOverlay(false);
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
        renderFilterSidebarContent(Boolean(state.sidebarTab) && allowAutoSpatial);
        if (state.sidebarTab === "tvsync" && typeof window.refreshTvSyncDevicesLazyClient === "function") {
          window.refreshTvSyncDevicesLazyClient(false);
        }
        if (!state.sidebarTab && allowAutoSpatial) {
          const firstCatTab = document.getElementById("sidebarCatTab_genres") || document.querySelector("#sidebarDrawerBody .sidebar-menu-row");
          if (firstCatTab && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(firstCatTab, false);
          }
        }
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        syncTelegramBackButtonClient();
      }

      function closeFilterSidebarAndDetailClient() {
        closeFilterSidebar();
        try {
          if (document.querySelector("#modalRoot #detailContentBodyEl") && typeof closeModal === "function") {
            closeModal();
          }
        } catch (_e) {}
      }

      function closeFilterSidebar(suppressEdgeHint = false) {
        if (window._sbSplitPreviewTimer) {
          clearTimeout(window._sbSplitPreviewTimer);
          window._sbSplitPreviewTimer = null;
        }
        const wasOpen = Boolean(state.sidebarOpen || document.getElementById("filterSidebarDrawer")?.classList.contains("open"));
        state.sidebarOpen = false;
        state.sidebarTab = null;
        state.sidebarDesignOpen = false;
        state.sidebarScaleOpen = false;
        const drawer = document.getElementById("filterSidebarDrawer");
        const backdrop = document.getElementById("sidebarBackdrop");
        if (drawer) {
          drawer.classList.remove("open", "has-subpanel", "is-forced-overlay");
        }
        if (backdrop) backdrop.classList.remove("open", "is-forced-overlay");
        if (typeof window.__tpResetAllTouchScrollLocksClient === "function") {
          try { window.__tpResetAllTouchScrollLocksClient(); } catch (_rlErr) {}
        } else if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowAutoSpatial = shouldUseAutoSpatialFocusClient();
        if (allowAutoSpatial) {
          const canRestoreReturn = Boolean(
            typeof lastElevatorReturnEl !== "undefined" &&
            lastElevatorReturnEl &&
            document.body.contains(lastElevatorReturnEl) &&
            (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(lastElevatorReturnEl))
          );
          if (canRestoreReturn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(lastElevatorReturnEl, false);
            lastElevatorReturnEl = null;
          } else {
            if (typeof lastElevatorReturnEl !== "undefined") lastElevatorReturnEl = null;
            if (typeof focusFirstResultCard === "function") {
              focusFirstResultCard(false);
            }
          }
        } else {
          if (typeof lastElevatorReturnEl !== "undefined") lastElevatorReturnEl = null;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && drawer && drawer.contains(currentSpatialEl)) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
        if (wasOpen && !suppressEdgeHint && typeof triggerSideEdgeHintsAutoFadeClient === "function") {
          triggerSideEdgeHintsAutoFadeClient(2500, "close");
        }
        syncTelegramBackButtonClient();
      }

      function switchSidebarCategoryTab(tabName, jumpIntoRightPanel = true) {
        if (window._sbSplitPreviewTimer) {
          clearTimeout(window._sbSplitPreviewTimer);
          window._sbSplitPreviewTimer = null;
        }
        const isPreviewReq = jumpIntoRightPanel === "preview";
        const isToggleReq = jumpIntoRightPanel === "toggle";
        const autoSpatial = shouldUseAutoSpatialFocusClient();
        if (isPreviewReq) {
          if (state.sidebarTab === tabName) return;
          state.sidebarTab = tabName;
          renderFilterSidebarContent(false, { previewOnly: true });
          syncTelegramBackButtonClient();
          return;
        }
        if (state.sidebarTab === tabName && (!jumpIntoRightPanel || (isToggleReq && !autoSpatial))) {
          closeSidebarSubPanelToMain();
          return;
        }
        state.sidebarTab = tabName;
        const shouldJump = jumpIntoRightPanel === "force"
          ? true
          : (Boolean(jumpIntoRightPanel) && autoSpatial);
        renderFilterSidebarContent(shouldJump, { subPanelOnly: true });
        if (tabName === "tvsync" && typeof window.refreshTvSyncDevicesLazyClient === "function") {
          window.refreshTvSyncDevicesLazyClient(false);
        }
        syncTelegramBackButtonClient();
      }

      function toggleSidebarExtraSection(secName) {
        switchSidebarCategoryTab(secName, true);
      }

      function isRealMobileTmaFullscreenSupportedClient() {
        try {
          if (typeof isRealTelegramMiniAppClient !== "function" || !isRealTelegramMiniAppClient()) return false;
          const tgWebApp = window.Telegram && window.Telegram.WebApp;
          if (!tgWebApp || typeof tgWebApp.requestFullscreen !== "function") return false;
          const plat = String(tgWebApp.platform || "").toLowerCase();
          if (!plat || plat === "unknown" || plat === "web" || plat === "weba" || plat === "webk" || plat === "tdesktop") return false;
          return true;
        } catch (_e) {
          return false;
        }
      }

      function isBrowserFullscreenSupportedClient() {
        try {
          const docEl = document.documentElement;
          if (!docEl) return false;
          if (document.fullscreenEnabled === false && !document.webkitFullscreenEnabled && !document.mozFullScreenEnabled && !document.msFullscreenEnabled) {
            return false;
          }
          return Boolean(
            typeof docEl.requestFullscreen === "function" ||
            typeof docEl.webkitRequestFullscreen === "function" ||
            typeof docEl.mozRequestFullScreen === "function" ||
            typeof docEl.msRequestFullscreen === "function"
          );
        } catch (_e) {
          return false;
        }
      }

      function getBrowserFullscreenElementClient() {
        try {
          return document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement || null;
        } catch (_e) {
          return null;
        }
      }

      function isAppFullscreenActiveClient() {
        try {
          if (getBrowserFullscreenElementClient()) return true;
          if (isRealMobileTmaFullscreenSupportedClient()) {
            const tgWebApp = window.Telegram && window.Telegram.WebApp;
            if (tgWebApp && tgWebApp.isFullscreen) return true;
          }
        } catch (_e) {}
        return false;
      }

      function syncSidebarFullscreenButtonStateClient() {
        try {
          const active = isAppFullscreenActiveClient();
          const btn = document.getElementById("sidebarFullscreenBtn");
          if (!btn) return;
          btn.classList.toggle("blue", active);
          btn.setAttribute("aria-pressed", active ? "true" : "false");
          const labelEl = btn.querySelector(".tp-fs-btn-label");
          if (labelEl) {
            labelEl.textContent = active ? "Vollbild aus" : "Vollbild";
          }
          const pathEl = btn.querySelector(".tp-fs-btn-path");
          if (pathEl) {
            pathEl.setAttribute(
              "d",
              active
                ? "M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"
                : "M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"
            );
          }
        } catch (_e) {}
      }

      if (typeof document !== "undefined" && !window._tpFullscreenChangeBound) {
        window._tpFullscreenChangeBound = true;
        document.addEventListener("fullscreenchange", syncSidebarFullscreenButtonStateClient);
        document.addEventListener("webkitfullscreenchange", syncSidebarFullscreenButtonStateClient);
        document.addEventListener("mozfullscreenchange", syncSidebarFullscreenButtonStateClient);
        document.addEventListener("MSFullscreenChange", syncSidebarFullscreenButtonStateClient);
      }

      function toggleTmaFullscreenClient() {
        try {
          const tgWebApp = window.Telegram && window.Telegram.WebApp;
          if (isRealMobileTmaFullscreenSupportedClient()) {
            if (tgWebApp.isFullscreen && typeof tgWebApp.exitFullscreen === "function") {
              tgWebApp.exitFullscreen();
              showHudToast("Telegram Vollbild-Modus beendet.");
            } else {
              tgWebApp.requestFullscreen();
              showHudToast("Telegram Vollbild-Modus aktiviert.");
            }
            syncTelegramSafeAreaInsetsClient(true);
            setTimeout(function() {
              syncTelegramSafeAreaInsetsClient(true);
              syncSidebarFullscreenButtonStateClient();
            }, 360);
            return;
          }

          const fsEl = getBrowserFullscreenElementClient();
          const docEl = document.documentElement;
          if (fsEl) {
            const exitFn = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
            if (typeof exitFn === "function") {
              const res = exitFn.call(document);
              if (res && typeof res.then === "function") {
                res.then(function() {
                  syncSidebarFullscreenButtonStateClient();
                  showHudToast("Vollbild-Modus beendet.");
                }).catch(function() {
                  syncSidebarFullscreenButtonStateClient();
                });
              } else {
                syncSidebarFullscreenButtonStateClient();
                showHudToast("Vollbild-Modus beendet.");
              }
              return;
            }
          } else if (docEl) {
            const reqFn = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.mozRequestFullScreen || docEl.msRequestFullscreen;
            if (typeof reqFn === "function") {
              const res = reqFn.call(docEl);
              if (res && typeof res.then === "function") {
                res.then(function() {
                  syncSidebarFullscreenButtonStateClient();
                  showHudToast("Vollbild-Modus aktiviert.");
                }).catch(function() {
                  if (tgWebApp && typeof tgWebApp.expand === "function" && typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient()) {
                    tgWebApp.expand();
                    showHudToast("Mini-App auf maximale Höhe erweitert.");
                  } else {
                    showHudToast("Vollbild wurde vom Browser blockiert (Tipp: F11).");
                  }
                });
              } else {
                syncSidebarFullscreenButtonStateClient();
                showHudToast("Vollbild-Modus aktiviert.");
              }
              return;
            }
          }

          if (tgWebApp && typeof tgWebApp.expand === "function" && typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient()) {
            tgWebApp.expand();
            showHudToast("Mini-App auf maximale Höhe erweitert.");
          } else {
            showHudToast("Vollbild wird von diesem Browser nicht unterstützt.");
          }
        } catch (e) {
          showHudToast("Vollbild-Umschaltung fehlgeschlagen.");
        }
      }

      function addTmaToHomeScreenClient() {
        try {
          if (window._tmaHomeScreenStatus === "added") {
            showHudToast("TelePort ist bereits auf deinem Startbildschirm hinterlegt.");
            return;
          }
          const tgWebApp = window.Telegram && window.Telegram.WebApp;
          if (tgWebApp && typeof tgWebApp.addToHomeScreen === "function") {
            tgWebApp.addToHomeScreen();
            showHudToast("Telegram Home-Screen-Verknüpfung angefragt.");
            return;
          }
        } catch (e) {}
        showHudToast("Tipp: Öffne die Mini-App in Telegram oder nutze im Browser „Zum Startbildschirm hinzufügen“.");
      }

      function renderFilterSidebarContent(jumpToOptions = false, renderOpts = null) {
        const body = document.getElementById("sidebarDrawerBody");
        const subPanel = document.getElementById("sidebarRightSubPanel");
        const drawer = document.getElementById("filterSidebarDrawer");
        if (!body) return;
        const s = state.settings || {};
        const curTab = state.sidebarTab || null;
        const isPreviewOnlyUpdate = Boolean(
          renderOpts &&
          renderOpts.previewOnly &&
          !jumpToOptions &&
          body.children.length > 0 &&
          body.querySelector(".sidebar-menu-row[data-sb-cat]")
        );
        const isSubPanelOnlyUpdate = Boolean(
          !isPreviewOnlyUpdate &&
          renderOpts &&
          renderOpts.subPanelOnly &&
          body.children.length > 0 &&
          body.querySelector(".sidebar-menu-row[data-sb-cat]")
        );

        const normPlatformIdFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v) => String(v || "").trim().toLowerCase();
        const incPlatformsSet = new Set((Array.isArray(s.includedPlatforms) ? s.includedPlatforms : []).map(normPlatformIdFn).filter(Boolean));
        const excPlatformsSet = new Set((Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms : []).map(normPlatformIdFn).filter(Boolean));
        const gCount = (s.includedGenres || []).length + (s.excludedGenres || []).length;
        const pCount = incPlatformsSet.size + excPlatformsSet.size;
        const eCount = (s.includedEras || []).length + (s.excludedEras || []).length + (s.showUnreleased ? 1 : 0);
        const stCount = (s.includedStudios || []).length + (s.excludedStudios || []).length;
        const fCount = (s.includedFsk || []).length + (s.excludedFsk || []).length;

        const buildScaleRow = (label, key, presets) => {
          const cur = Number(uiScale[key] || 100);
          return '<div class="scale-row">' +
            '<span class="scale-label">' + label + ' <b style="color:var(--blue)">' + cur + '%</b></span>' +
            '<div class="scale-opts">' +
              '<button id="sbScale_' + key + '_dec" class="btn" onclick="setUiScaleValue(\\'' + key + '\\',' + (cur - 5) + ')" aria-label="Verkleinern">−</button>' +
              presets.map(p => '<button id="sbScale_' + key + '_' + p.v + '" class="btn ' + (cur === p.v ? 'blue' : '') + '" onclick="setUiScaleValue(\\'' + key + '\\',' + p.v + ')">' + p.l + '</button>' ).join("") +
              '<button id="sbScale_' + key + '_inc" class="btn" onclick="setUiScaleValue(\\'' + key + '\\',' + (cur + 5) + ')" aria-label="Vergrößern">+</button>' +
            '</div>' +
          '</div>';
        };

        const themeBadge = appTheme === "light" ? "Hell" : appTheme === "cyberpunk" ? "Cyber" : "Dunkel";
        const scaleBadge = Number(uiScale.all || 100) + "%";
        const isAuth = Boolean(state && state.isAuthenticated && state.authUser);
        const u = (state && state.authUser) || {};
        const isVipEff = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));
        const accNameText = isAuth
          ? ((u.customUsername || (u.tgUsername ? "@" + u.tgUsername : (u.telegramId ? ("ID " + u.telegramId) : (u.firstName || "Browser-Konto")))) + (isVipEff ? " · VIP" : "") + (u.isAdmin ? " · Admin" : ""))
          : "Gast · Login";
        const accLeadingHtml = isAuth
          ? '<span style="display:inline-block;width:7px;height:7px;border-radius:999px;background:#34d399;flex-shrink:0"></span>'
          : '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';

        const prevBodyScroll = body.scrollTop || 0;
        const prevSubScroll = (subPanel && _lastSidebarSubPanelTab === curTab) ? (subPanel.scrollTop || 0) : 0;
        const prevFocusDfId = (!jumpToOptions && typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.getAttribute)
          ? currentSpatialEl.getAttribute("data-df-id")
          : null;
        const prevFocusElId = (!jumpToOptions && typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.id)
          ? currentSpatialEl.id
          : null;
        if (subPanel && _lastSidebarSubPanelTab && typeof currentSpatialEl !== "undefined" && currentSpatialEl && subPanel.contains(currentSpatialEl)) {
          const curDf = currentSpatialEl.getAttribute ? currentSpatialEl.getAttribute("data-df-id") : null;
          const curId = currentSpatialEl.id || null;
          if (curDf || (curId && curId !== "sidebarSubResetBtn" && curId !== "sidebarSubBackBtn")) {
            _lastSidebarSubFocusByTab[_lastSidebarSubPanelTab] = { dfId: curDf || null, id: curId || null };
          }
        }

        const activeQualCount = (typeof getActiveQuickQualityClient === "function" && getActiveQuickQualityClient(s)) ? 1 : (s.quickFilter4k ? 1 : 0);
        const totalCatFilters = gCount + pCount + eCount + stCount + fCount + (s.onlyVipStreams ? 1 : 0) + activeQualCount + (s.quickFilterDe ? 1 : 0);
        const showLocalQuickSidebarFilters = Boolean(
          (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0) ||
          s.quickFilter4k ||
          s.quickFilterDe
        );
        const hdrResetBtn = document.getElementById("sidebarHeaderResetBtn");
        if (hdrResetBtn) hdrResetBtn.style.display = totalCatFilters > 0 ? "" : "none";
        const isInTelegram = typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient();
        const isTvDev = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const isNativeApk = typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient();
        const isMobileTmaFs = isRealMobileTmaFullscreenSupportedClient();
        const canShowFullscreenBtn = Boolean(isMobileTmaFs || (!isNativeApk && !isTvDev && isBrowserFullscreenSupportedClient()) || isInTelegram);
        const isFullscreenNow = isAppFullscreenActiveClient();
        const hasFinePointer = (typeof window !== "undefined" && typeof window.matchMedia === "function")
          ? window.matchMedia("(hover: hover) and (pointer: fine)").matches
          : !isTvDev;
        const canShowSidebarBackBtn = !isInTelegram && !isNativeApk && Array.isArray(state.history) && state.history.length > 0;
        const isKidsProfile = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
        const kidsMaxFsk = typeof window.getActiveProfileMaxFskClient === "function" ? window.getActiveProfileMaxFskClient() : 12;
        const hasFskPin = typeof window.hasHouseholdFskPinConfiguredClient === "function" && window.hasHouseholdFskPinConfiguredClient();
        const fskBtnStateCls = isKidsProfile ? "is-kids" : (hasFskPin ? "has-pin" : "is-standard");
        const fskBtnLabel = isKidsProfile
          ? ("FSK-Schutz · Kinder (≤ FSK " + kidsMaxFsk + ")")
          : (hasFskPin ? "FSK-Schutz · Standard" : "FSK-Schutz");
        const fskBtnCtaHtml = isKidsProfile
          ? '<span style="display:inline-block;width:6px;height:6px;border-radius:999px;background:#34d399;flex-shrink:0"></span>Aktiv'
          : (hasFskPin ? "PIN bereit" : "Einrichten");
        const fskBtnTitle = isKidsProfile
          ? ("Aktives Profil: Kinder (bis FSK " + kidsMaxFsk + ", FSK 16/18 & FSK ? gesperrt) – zum Wechseln tippen")
          : (hasFskPin
              ? "Aktives Profil: Standard (FSK-PIN aktiv) – zum Kinder-Profil wechseln"
              : "Aktives Profil: Standard – Kinder-Profil & FSK-PIN einrichten");
        const fskRowBadgeText = fCount
          ? (fCount + " aktiv" + (isKidsProfile ? (" · ≤" + kidsMaxFsk) : ""))
          : (isKidsProfile ? ("≤ FSK " + kidsMaxFsk) : "");

        // Linke Hauptspalte: Im Preview-/Subpanel-Only-Modus keinen DOM-Rebuild auslösen (0 Layout-Thrash auf TV)
        if (isPreviewOnlyUpdate) {
          const catRows = body.querySelectorAll(".sidebar-menu-row[data-sb-cat]");
          for (let i = 0; i < catRows.length; i++) {
            const row = catRows[i];
            row.classList.toggle("active", row.getAttribute("data-sb-cat") === curTab);
          }
        } else if (isSubPanelOnlyUpdate) {
          const catRowsSub = body.querySelectorAll(".sidebar-menu-row[data-sb-cat]");
          for (let i = 0; i < catRowsSub.length; i++) {
            const row = catRowsSub[i];
            row.classList.toggle("active", row.getAttribute("data-sb-cat") === curTab);
          }
          const patchRightBadgeText = (btnSel, nextTxt, hasIncOn) => {
            const btn = body.querySelector(btnSel);
            if (!btn) return;
            if (typeof hasIncOn === "boolean") btn.classList.toggle("has-inc", hasIncOn);
            const rightEl = btn.querySelector(".sidebar-menu-row-right");
            if (!rightEl) return;
            if (rightEl.firstChild && rightEl.firstChild.nodeType === 3) {
              if (rightEl.firstChild.nodeValue !== nextTxt) rightEl.firstChild.nodeValue = nextTxt;
            } else if (nextTxt) {
              rightEl.insertBefore(document.createTextNode(nextTxt), rightEl.firstChild);
            }
          };
          const catTitleEl = document.getElementById("sidebarCatFiltersTitleEl");
          if (catTitleEl) {
            catTitleEl.textContent = "Katalog-Filter" + (totalCatFilters > 0 ? (" (" + totalCatFilters + " aktiv)") : "");
          }
          patchRightBadgeText("#sidebarCatTab_genres", gCount ? (gCount + " aktiv") : "", Boolean(gCount));
          patchRightBadgeText("#sidebarCatTab_platforms", pCount ? (pCount + " aktiv") : "", Boolean(pCount));
          patchRightBadgeText("#sidebarCatTab_eras", eCount ? (eCount + " aktiv") : "", Boolean(eCount));
          patchRightBadgeText("#sidebarCatTab_studios", stCount ? (stCount + " aktiv") : "", Boolean(stCount));
          patchRightBadgeText("#sidebarCatTab_fsk", fskRowBadgeText, Boolean(fCount || isKidsProfile));
          const patchQuickToggleRow = (rowId, active) => {
            const row = document.getElementById(rowId);
            if (!row) return;
            row.classList.toggle("active", active);
            row.classList.toggle("has-inc", active);
            if (row.hasAttribute("aria-pressed")) row.setAttribute("aria-pressed", active ? "true" : "false");
            const rEl = row.querySelector(".sidebar-menu-row-right");
            if (rEl) rEl.textContent = active ? "AKTIV ✓" : "ALLE";
          };
          patchQuickToggleRow("sidebarVipStreamsOnlyBtn", Boolean(s.onlyVipStreams));
          const curQ = typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : "");
          const qBtn = document.getElementById("sidebarQuickFilter4kBtn");
          if (qBtn) {
            qBtn.classList.toggle("active", Boolean(curQ));
            qBtn.classList.toggle("has-inc", Boolean(curQ));
            qBtn.setAttribute("aria-pressed", curQ ? "true" : "false");
            const qRight = qBtn.querySelector(".sidebar-menu-row-right");
            if (qRight) qRight.textContent = curQ ? ((typeof getQuickQualityDisplayLabelClient === "function" ? getQuickQualityDisplayLabelClient(curQ, true) : curQ.toUpperCase()) + " ✓") : "ALLE";
          }
          patchQuickToggleRow("sidebarQuickFilterDeBtn", Boolean(s.quickFilterDe));
          patchRightBadgeText("#sidebarSecBtn_design", themeBadge);
          patchRightBadgeText("#sidebarSecBtn_scale", scaleBadge);
        } else {
        tpMountSafeTemplateClient(body,
          /* 0. Konto & Schnell-Entdecken */
          '<div class="sidebar-section">' +
            '<div class="sidebar-nav-grid">' +
              '<button id="syncBadge" class="btn sidebar-account-btn ' + (isAuth ? 'is-auth' : 'is-guest') + '" style="grid-column:1 / -1;justify-content:space-between" onclick="closeFilterSidebar();openAccountModal()">' +
                '<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis">' + accLeadingHtml + '<span>' + esc(accNameText) + '</span></span><span class="sidebar-account-cta">Konto</span>' +
              '</button>' +
              '<button type="button" id="tpSidebarProfileBadgeBtn" class="btn sidebar-profile-btn ' + fskBtnStateCls + '" data-active-profile="' + (isKidsProfile ? 'kids' : 'standard') + '" style="grid-column:1 / -1;justify-content:space-between" onclick="openSidebarFskProtectionModalClient()" title="' + esc(fskBtnTitle) + '" aria-label="' + esc(fskBtnTitle) + '">' +
                '<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>' +
                  '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(fskBtnLabel) + '</span>' +
                '</span>' +
                '<span class="sidebar-profile-cta">' + fskBtnCtaHtml + '</span>' +
              '</button>' +
              (u.isAdmin ? (
                '<button id="adminHeaderBtn" class="btn blue" style="grid-column:1 / -1;justify-content:center" onclick="closeFilterSidebarAndDetailClient();loadAdminPanelView()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>Admin-Werkzeuge</button>'
              ) : '') +
              '<button id="sidebarRandomBtn" class="btn" onclick="closeFilterSidebar();triggerRandom()" title="Zufälligen Titel mit aktiven Filtern ziehen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>' +
                (state.type === 's' ? 'Zufalls-Serie' : 'Zufalls-Film') +
              '</button>' +
              '<button id="sidebarFranchisesBtn" class="btn" onclick="closeFilterSidebarAndDetailClient();loadFranchisesHub()" title="Alle Filmreihen & Filmuniversen öffnen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg>Welten & Reihen' +
              '</button>' +
              '<button type="button" id="sidebarWishlistHubBtn" class="btn" style="grid-column:1 / -1;justify-content:space-between" onclick="closeFilterSidebarAndDetailClient();openUnifiedWishlistHubClient()" title="Merkliste & eigene Playlisten öffnen">' +
                '<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>' +
                  '<span>Merkliste &amp; Playlisten</span>' +
                '</span>' +
                '<span class="sidebar-account-cta">' +
                  ((Array.isArray(state.cachedWishlistItems) && state.cachedWishlistItems.length > 0) ? (String(state.cachedWishlistItems.length) + ' Titel') : 'Öffnen') +
                '</span>' +
              '</button>' +
            '</div>' +
          '</div>' +

          /* 1. Katalog-Filter direkt im oberen Hauptblickfeld (Rechts öffnen sich die Optionen nach Auswahl) */
          '<div class="sidebar-section">' +
            '<div class="sidebar-section-title">' +
              '<span id="sidebarCatFiltersTitleEl">Katalog-Filter' + (totalCatFilters > 0 ? (' (' + totalCatFilters + ' aktiv)') : '') + '</span>' +
            '</div>' +
            '<div class="sidebar-menu-stack">' +
              '<button type="button" id="sidebarCatTab_genres" data-sb-cat="genres" class="sidebar-menu-row ' + (curTab === 'genres' ? 'active' : '') + (gCount ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'genres\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Genres</span>' +
                '<span class="sidebar-menu-row-right">' + (gCount ? (gCount + ' aktiv') : '') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarCatTab_platforms" data-sb-cat="platforms" class="sidebar-menu-row ' + (curTab === 'platforms' ? 'active' : '') + (pCount ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'platforms\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg>Streaming-Anbieter</span>' +
                '<span class="sidebar-menu-row-right">' + (pCount ? (pCount + ' aktiv') : '') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarCatTab_eras" data-sb-cat="eras" class="sidebar-menu-row ' + (curTab === 'eras' ? 'active' : '') + (eCount ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'eras\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>Epochen & Jahrzehnte</span>' +
                '<span class="sidebar-menu-row-right">' + (eCount ? (eCount + ' aktiv') : '') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarCatTab_studios" data-sb-cat="studios" class="sidebar-menu-row ' + (curTab === 'studios' ? 'active' : '') + (stCount ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'studios\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg>Studios & Produktion</span>' +
                '<span class="sidebar-menu-row-right">' + (stCount ? (stCount + ' aktiv') : '') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarCatTab_fsk" data-sb-cat="fsk" class="sidebar-menu-row ' + (curTab === 'fsk' ? 'active' : '') + ((fCount || isKidsProfile) ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'fsk\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>Altersfreigabe (FSK)</span>' +
                '<span class="sidebar-menu-row-right">' + esc(fskRowBadgeText) + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              (isCurrentUserVip() ? (
                '<button type="button" id="sidebarVipStreamsOnlyBtn" class="sidebar-menu-row ' + (s.onlyVipStreams ? 'active has-inc' : '') + '" onclick="setDirectFilter(\\'vip_streams\\',\\'\\',\\'toggle\\')">' +
                  '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8.5 6 3.5-6 3.5z"/></svg>Nur mit verfügbarem Stream</span>' +
                  '<span class="sidebar-menu-row-right">' + (s.onlyVipStreams ? 'AKTIV ✓' : 'ALLE') + '</span>' +
                '</button>'
              ) : '') +
              (showLocalQuickSidebarFilters ? (() => {
                const curQualKeySb = typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : "");
                const curQualBadgeSb = curQualKeySb
                  ? ((typeof getQuickQualityDisplayLabelClient === "function" ? getQuickQualityDisplayLabelClient(curQualKeySb, true) : curQualKeySb.toUpperCase()) + " ✓")
                  : "ALLE";
                return '<button type="button" id="sidebarQuickFilter4kBtn" class="sidebar-menu-row ' + (curQualKeySb ? 'active has-inc' : '') + '" aria-pressed="' + (curQualKeySb ? 'true' : 'false') + '" onclick="cycleQuickQualityFilterClient()" title="Qualitätsfilter durchschalten (Alle, 4K/UHD, 1080p, 720p, SD)">' +
                  '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M6.5 9.5v3h3M9.5 9.5v5M13.5 9.5v5M17.5 9.5 14 12l3.5 2.5"/></svg>Qualität (Stream)</span>' +
                  '<span class="sidebar-menu-row-right">' + esc(curQualBadgeSb) + '</span>' +
                '</button>' +
                '<button type="button" id="sidebarQuickFilterDeBtn" class="sidebar-menu-row ' + (s.quickFilterDe ? 'active has-inc' : '') + '" aria-pressed="' + (s.quickFilterDe ? 'true' : 'false') + '" onclick="toggleQuickFilterPillClient(\\'de\\')" title="Lokal entschlüsselte Titel nach deutscher Tonspur filtern">' +
                  '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>Nur Deutsch</span>' +
                  '<span class="sidebar-menu-row-right">' + (s.quickFilterDe ? 'AKTIV ✓' : 'ALLE') + '</span>' +
                '</button>';
              })() : '') +
            '</div>' +
          '</div>' +

          /* 2. Darstellung & Skalierung ebenfalls einzeilig in der linken Übersicht */
          '<div class="sidebar-section">' +
            '<div class="sidebar-section-title">' +
              '<span>Ansicht & Komfort</span>' +
            '</div>' +
            '<div class="sidebar-menu-stack">' +
              '<button type="button" id="sidebarSecBtn_design" data-sb-cat="design" class="sidebar-menu-row ' + (curTab === 'design' ? 'active' : '') + '" onclick="switchSidebarCategoryTab(\\'design\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>Darstellung & Komfort</span>' +
                '<span class="sidebar-menu-row-right">' + themeBadge + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarSecBtn_scale" data-sb-cat="scale" class="sidebar-menu-row ' + (curTab === 'scale' ? 'active' : '') + '" onclick="switchSidebarCategoryTab(\\'scale\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>Skalierung & Textgröße</span>' +
                '<span class="sidebar-menu-row-right">' + scaleBadge + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              '<button type="button" id="sidebarTrailerPreviewQuickBtn" class="sidebar-menu-row ' + (trailerPreviewEnabled ? 'active has-inc' : '') + '" onclick="toggleTrailerPreviewSettingClient()" title="Automatische Trailer-Vorschau auf der Detailbühne ein- oder ausschalten">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>Trailer-Vorschau</span>' +
                '<span class="sidebar-menu-row-right">' + (trailerPreviewEnabled ? 'EIN ✓' : 'AUS') + '</span>' +
              '</button>' +
              '<button type="button" id="sidebarSecBtn_tvsync" data-sb-cat="tvsync" class="sidebar-menu-row ' + (curTab === 'tvsync' ? 'active' : '') + ((typeof window.isPhoneControllingTvClient === 'function' && window.isPhoneControllingTvClient()) ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'tvsync\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8M2 16a5 5 0 0 1 4 4M2 20h.01"/></svg>TV-Fernsteuerung</span>' +
                '<span class="sidebar-menu-row-right">' + (typeof window.getTvSyncSidebarBadgeTextClient === 'function' ? esc(window.getTvSyncSidebarBadgeTextClient()) : 'TV') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
            '</div>' +
          '</div>' +

          /* 3. Kompakte System- & App-Werkzeuge am unteren Rand */
          '<div class="sidebar-section">' +
            '<div class="sidebar-section-title">' +
              '<span>App & Werkzeuge</span>' +
            '</div>' +
            '<div class="sidebar-nav-grid">' +
              '<button id="sidebarSettingsBtn" class="btn" onclick="closeFilterSidebarAndDetailClient();loadSettingsView()" title="Alle Einstellungen öffnen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>Einstellungen' +
              '</button>' +
              (!isTvDev ? (
                '<button id="sidebarOpenInBotBtn" class="btn" onclick="closeFilterSidebar();openCurrentViewInBot()" title="Aktuelle Ansicht im Telegram-Bot öffnen">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>Im Bot öffnen' +
                '</button>'
              ) : '') +
              (canShowFullscreenBtn ? (
                '<button id="sidebarFullscreenBtn" class="btn ' + (isFullscreenNow ? 'blue' : '') + '" aria-pressed="' + (isFullscreenNow ? 'true' : 'false') + '" onclick="toggleTmaFullscreenClient();closeFilterSidebar()" title="' + (isMobileTmaFs ? 'Bot API 8.0 Vollbild-Modus ein-/ausschalten' : 'Vollbild-Modus ein-/ausschalten (Esc zum Beenden)') + '">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path class="tp-fs-btn-path" d="' + (isFullscreenNow ? 'M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3' : 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3') + '"/></svg>' +
                  '<span class="tp-fs-btn-label">' + (isFullscreenNow ? 'Vollbild aus' : 'Vollbild') + '</span>' +
                '</button>'
              ) : '') +
              (isNativeApk ? (
                '<button id="sidebarApkServerBtn" class="btn blue" onclick="closeFilterSidebar();openNativeApkServerSettingsClient()" title="Cloudflare-Server-URL ändern, Cache leeren oder App-Infos anzeigen">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>Server-URL & App' +
                '</button>' +
                (window._teleportApkUpdateInfo && window._teleportApkUpdateInfo.hasUpdate ? (
                  '<button id="sidebarApkUpdateBtn" class="btn green" onclick="closeFilterSidebar();openApkUpdateDownloadClient()" title="Neue TelePort APK-Version verfügbar">' +
                    '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>Update v' + esc(window._teleportApkUpdateInfo.latestVersion) +
                  '</button>'
                ) : '')
              ) : (
                '<a id="sidebarApkDownloadBtn" class="btn" href="' + esc(String((typeof __TMA_BOOT !== "undefined" && __TMA_BOOT && __TMA_BOOT.workerOrigin && !String(__TMA_BOOT.workerOrigin).includes("__TP_WORKER_ORIGIN__")) ? __TMA_BOOT.workerOrigin : "").replace(/\\/+$/, "")) + '/apk" target="_blank" rel="noopener noreferrer" onclick="closeFilterSidebar();if(isRealTelegramMiniAppClient()&&tg&&typeof tg.openLink===\\'function\\'){event.preventDefault();const apkBase=String((typeof __TMA_BOOT!==\\"undefined\\"&&__TMA_BOOT&&__TMA_BOOT.workerOrigin&&!String(__TMA_BOOT.workerOrigin).includes(\\"__TP_WORKER_ORIGIN__\\"))?__TMA_BOOT.workerOrigin:window.location.origin).replace(/\\/+$/,\\"\\");tg.openLink(apkBase+\\'/apk\\');}" title="TelePort Universal-APK für Android, Android TV & Fire TV Stick laden" style="text-decoration:none">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 18h.01"/></svg>Android / TV APK' +
                '</a>'
              )) +
              ((isInTelegram && window._tmaHomeScreenStatus !== "added" && window._tmaHomeScreenStatus !== "unsupported") ? (
                '<button id="sidebarHomeScreenBtn" class="btn" onclick="closeFilterSidebar();addTmaToHomeScreenClient()" title="Bot API 8.0 Mini-App Icon auf dem Smartphone-Startbildschirm ablegen">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Home-Icon' +
                '</button>'
              ) : '') +
              (canShowSidebarBackBtn ? (
                '<button id="sidebarBackToolBtn" class="btn" onclick="closeFilterSidebar();goBack()" title="Zurück zur vorherigen Ansicht">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>Zurück' +
                '</button>'
              ) : '') +
              '<button id="sidebarRestartBtn" class="btn" onclick="closeFilterSidebar();restartApp()" title="Alle aktiven Filter zurücksetzen & neu starten">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Neu starten' +
              '</button>' +
            '</div>' +
          '</div>');
        }

        // Rechtes Optionen-Panel (#sidebarRightSubPanel) aufbauen, sobald eine Kategorie aktiv ist
        if (drawer) {
          drawer.classList.toggle("has-subpanel", Boolean(curTab));
        }
        if (subPanel) {
          if (!curTab) {
            tpClearElClient(subPanel);
          } else {
            let subTitle = "";
            let subContentHtml = "";
            let catActiveCount = 0;
            const isFilterCat = curTab === "genres" || curTab === "platforms" || curTab === "eras" || curTab === "studios" || curTab === "fsk";
            if (curTab === "genres") {
              subTitle = "Genres wählen";
              catActiveCount = gCount;
              const fallbackGenreMap = state.type === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
              const baseGenreNames = (state.genres && Object.keys(state.genres).length > 0)
                ? Object.keys(state.genres)
                : Object.keys(fallbackGenreMap || {});
              const allGenreNames = Array.from(new Set([
                ...baseGenreNames,
                ...(s.includedGenres || []),
                ...(s.excludedGenres || [])
              ]));
              subContentHtml = '<div class="direct-filter-grid">' +
                allGenreNames.map(gName => {
                  const isInc = (s.includedGenres || []).includes(gName);
                  const isExc = (s.excludedGenres || []).includes(gName);
                  return renderDirectFilterOptionCard("genre", gName, getGenreIconSvgClient(gName) + '<span>' + esc(gName) + '</span>', isInc, isExc);
                }).join("") +
              '</div>';
            } else if (curTab === "platforms") {
              subTitle = "Streaming-Anbieter";
              catActiveCount = pCount;
              const canShowVipSidebarHint = Boolean(
                (typeof canDisplayVipGreenDotClient === "function" && canDisplayVipGreenDotClient()) ||
                (typeof isCurrentUserVip === "function" && isCurrentUserVip())
              );
              const isOnlyVipPlatHint = Boolean(canShowVipSidebarHint && s.onlyVipStreams);
              const hasAnyTmdbSourceSb = Boolean(
                (typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient()) ||
                !state._v1OnlyDiscoverMode
              );
              const platModeHintHtml = !hasAnyTmdbSourceSb
                ? '<div class="sidebar-sub-hint" style="margin-bottom:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(245,158,11,0.36);background:rgba(245,158,11,0.10);font-size:calc(11.5px * var(--scale-text));line-height:1.4;color:var(--text-main)">Hinweis: Streaming-Anbieter-Filter benötigen eine aktive TMDB-Quelle (Server-Key oder lokaler TMDB-Key unter Einstellungen → Erweitert).</div>'
                : (isOnlyVipPlatHint
                    ? '<div class="sidebar-sub-hint" style="margin-bottom:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(16,185,129,0.40);background:rgba(16,185,129,0.10);font-size:calc(11.5px * var(--scale-text));line-height:1.4;color:var(--text-main)">Kombi-Modus aktiv: Gewählte Anbieter werden live mit deinen verfügbaren VIP-Streams geschnitten.</div>'
                    : '');
              subContentHtml = platModeHintHtml + '<div class="direct-filter-grid">' +
                PLATFORM_OPTIONS_CLIENT.map(pl => {
                  const isInc = incPlatformsSet.has(pl.id);
                  const isExc = excPlatformsSet.has(pl.id);
                  return renderDirectFilterOptionCard("platform", pl.id, getPlatformIconSvgClient(pl.id) + '<span>' + esc(pl.label) + '</span>', isInc, isExc);
                }).join("") +
              '</div>' +
              '<div class="sidebar-sub-divider">' +
                '<button type="button" class="btn blue" style="width:100%;min-height:40px;justify-content:center;font-weight:700" onclick="saveCurrentProvidersAsOwnedStandardClient()">Aktuelle Auswahl als „Meine Abos“ (Standard) speichern</button>' +
              '</div>';
            } else if (curTab === "eras") {
              subTitle = "Epochen & Jahrzehnte";
              catActiveCount = eCount;
              subContentHtml = '<div class="direct-filter-grid">' +
                ERA_OPTIONS_CLIENT.map(er => {
                  const isInc = (s.includedEras || []).includes(er.id);
                  const isExc = (s.excludedEras || []).includes(er.id);
                  return renderDirectFilterOptionCard("era", er.id, getEraIconSvgClient(er.id) + '<span>' + esc(er.label) + '</span>', isInc, isExc);
                }).join("") +
                renderDirectFilterOptionCard("unreleased", "unreleased", getFskIconSvgClient("unreleased") + '<span>Unveröffentlicht</span>', Boolean(s.showUnreleased), false) +
              '</div>';
            } else if (curTab === "studios") {
              subTitle = "Studios & Produktion";
              catActiveCount = stCount;
              const canShowVipStudioHint = Boolean(
                (typeof canDisplayVipGreenDotClient === "function" && canDisplayVipGreenDotClient()) ||
                (typeof isCurrentUserVip === "function" && isCurrentUserVip())
              );
              const isOnlyVipStudioHint = Boolean(canShowVipStudioHint && s.onlyVipStreams);
              const hasAnyTmdbSourceStudioSb = Boolean(
                (typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient()) ||
                !state._v1OnlyDiscoverMode
              );
              const studioModeHintHtml = !hasAnyTmdbSourceStudioSb
                ? '<div class="sidebar-sub-hint" style="margin-bottom:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(245,158,11,0.36);background:rgba(245,158,11,0.10);font-size:calc(11.5px * var(--scale-text));line-height:1.4;color:var(--text-main)">Hinweis: Studio-Filter benötigen eine aktive TMDB-Quelle (Server-Key oder lokaler TMDB-Key unter Einstellungen → Erweitert).</div>'
                : (isOnlyVipStudioHint
                    ? '<div class="sidebar-sub-hint" style="margin-bottom:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(16,185,129,0.40);background:rgba(16,185,129,0.10);font-size:calc(11.5px * var(--scale-text));line-height:1.4;color:var(--text-main)">Kombi-Modus aktiv: Studio-Treffer werden live mit deinen verfügbaren VIP-Streams geschnitten.</div>'
                    : '');
              subContentHtml = studioModeHintHtml + '<div class="direct-filter-grid">' +
                STUDIO_OPTIONS_CLIENT.map(st => {
                  const isInc = (s.includedStudios || []).includes(st.id);
                  const isExc = (s.excludedStudios || []).includes(st.id);
                  return renderDirectFilterOptionCard("studio", st.id, getStudioIconSvgClient(st.id) + '<span>' + esc(st.label) + '</span>', isInc, isExc);
                }).join("") +
              '</div>';
            } else if (curTab === "fsk") {
              subTitle = "Altersfreigabe (FSK)";
              catActiveCount = fCount;
              const fskSeriesHintHtml = state.type === "s"
                ? '<div class="sidebar-sub-hint" style="margin-bottom:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(56,189,248,0.30);background:rgba(14,165,233,0.09);font-size:calc(11.5px * var(--scale-text));line-height:1.4;color:var(--text-main)">Hinweis für Serien: TMDB liefert bei Serien-Listen keine deutschen FSK-Stufen — der Filter greift dort nur bei Titeln mit lokaler FSK-Angabe.</div>'
                : '';
              subContentHtml = fskSeriesHintHtml + '<div class="direct-filter-grid">' +
                FSK_OPTIONS_CLIENT.map(f => {
                  const isInc = (s.includedFsk || []).includes(f);
                  const isExc = (s.excludedFsk || []).includes(f);
                  const dispFsk = formatFskDisplayLabelClient(f);
                  return renderDirectFilterOptionCard("fsk", f, getFskIconSvgClient(f) + '<span>' + esc(dispFsk) + '</span>', isInc, isExc);
                }).join("") +
              '</div>' +
              '<div class="sidebar-sub-divider">' +
                '<div class="sidebar-fsk-guard-card ' + (isKidsProfile ? 'is-kids' : '') + '">' +
                  '<div class="sidebar-fsk-guard-title">' +
                    '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>' +
                    '<span>' + (isKidsProfile ? ('Kinder-Profil aktiv (bis FSK ' + kidsMaxFsk + ')') : 'Jugendschutz & FSK-PIN') + '</span>' +
                  '</div>' +
                  '<div class="sidebar-fsk-guard-desc">' +
                    (isKidsProfile
                      ? ('Titel über FSK ' + kidsMaxFsk + ' sowie FSK ? werden dauerhaft blockiert.')
                      : (hasFskPin
                          ? 'FSK-PIN ist eingerichtet. 1-Klick-Wechsel ins Kinder-Profil möglich.'
                          : 'Sperre Inhalte ab FSK 16/18 & FSK ? dauerhaft mit einer 4-stelligen Eltern-PIN.')) +
                  '</div>' +
                  '<button type="button" id="sidebarFskSubGuardBtn" class="btn ' + (isKidsProfile ? 'green' : 'blue') + '" style="width:100%;min-height:44px;justify-content:center;font-weight:700" onclick="openSidebarFskProtectionModalClient()">' +
                    (isKidsProfile ? 'FSK-Schutz / Profil wechseln' : (hasFskPin ? 'Kinder-Profil aktivieren' : 'FSK-Schutz einrichten')) +
                  '</button>' +
                '</div>' +
              '</div>';
            } else if (curTab === "design") {
              subTitle = "Darstellung & Komfort";
              subContentHtml =
                '<div id="sidebarDesignBody" style="display:flex;flex-direction:column;gap:7px">' +
                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(95px,1fr));gap:6px">' +
                    '<button id="sidebarThemeBtn_dark" class="btn ' + (appTheme === 'dark' ? 'blue' : '') + '" onclick="setAppTheme(\\'dark\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>Dunkel</button>' +
                    '<button id="sidebarThemeBtn_light" class="btn ' + (appTheme === 'light' ? 'blue' : '') + '" onclick="setAppTheme(\\'light\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>Hell</button>' +
                    '<button id="sidebarThemeBtn_cyberpunk" class="btn ' + (appTheme === 'cyberpunk' ? 'blue' : '') + '" onclick="setAppTheme(\\'cyberpunk\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>Cyber</button>' +
                  '</div>' +
                  '<button id="sidebarColorblindBtn" class="btn ' + (colorblindMode ? 'blue' : '') + '" style="width:100%;justify-content:space-between" onclick="toggleColorblindMode()">' +
                    '<span>Farbenblind-Modus</span>' +
                    '<b>' + (colorblindMode ? 'EIN' : 'AUS') + '</b>' +
                  '</button>' +
                  (hasFinePointer ? (
                    '<button id="sidebarMouseHoverNavBtn" class="btn ' + (mouseHoverNavEnabled ? 'blue' : '') + '" style="width:100%;justify-content:space-between" onclick="toggleMouseHoverNav()">' +
                      '<span>Maus-Hover Fokus</span>' +
                      '<b>' + (mouseHoverNavEnabled ? 'EIN' : 'AUS') + '</b>' +
                    '</button>'
                  ) : '') +
                  '<button id="sidebarModalHoldNavBtn" class="btn ' + (modalHoldNavEnabled ? 'blue' : '') + '" style="width:100%;justify-content:space-between" onclick="toggleModalHoldNav()">' +
                    '<span>Langer Pfeildruck: Titel wechseln</span>' +
                    '<b>' + (modalHoldNavEnabled ? 'EIN' : 'AUS') + '</b>' +
                  '</button>' +
                  '<button id="sidebarHeroToggleBtn" class="btn ' + (!state.heroHidden ? 'blue' : '') + '" style="width:100%;justify-content:space-between" onclick="toggleHeroSliderHidden()">' +
                    '<span>Spotlight-Banner</span>' +
                    '<b>' + (state.heroHidden ? 'AUS' : 'EIN') + '</b>' +
                  '</button>' +
                  '<button id="sidebarBgSleepToggleBtn" class="btn ' + ((typeof isTelePortBackgroundSleepEnabledClient === 'function' ? isTelePortBackgroundSleepEnabledClient() : true) ? 'blue' : '') + '" style="width:100%;justify-content:space-between" onclick="toggleTelePortBackgroundSleepEnabledClient()" title="Pausiert Timer, Trailer, Animationen & Polls automatisch beim Minimieren (Telegram Mini-App, Android/TV & Apple WebApp)">' +
                    '<span style="display:inline-flex;align-items:center;gap:6px"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>Ruhemodus im Hintergrund</span>' +
                    '<b>' + ((typeof isTelePortBackgroundSleepEnabledClient === 'function' ? isTelePortBackgroundSleepEnabledClient() : true) ? 'EIN' : 'AUS') + '</b>' +
                  '</button>' +
                '</div>';
            } else if (curTab === "scale") {
              subTitle = "Skalierung & Textgröße";
              subContentHtml =
                '<div id="sidebarScaleBody" style="display:flex;flex-direction:column;gap:6px">' +
                  '<div style="display:flex;justify-content:flex-end;align-items:center;gap:6px;margin-bottom:4px">' +
                    '<button id="sidebarScaleResetBtn" class="btn blue" style="padding:4px 10px" onclick="resetUiScale()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>100% Standard</button>' +
                  '</div>' +
                  buildScaleRow("Gesamt", "all", [{l:"85%",v:85},{l:"100%",v:100},{l:"115%",v:115},{l:"130%",v:130}]) +
                  buildScaleRow("Text", "text", [{l:"85%",v:85},{l:"100%",v:100},{l:"115%",v:115},{l:"130%",v:130}]) +
                  buildScaleRow("Cover", "cover", [{l:"80%",v:80},{l:"100%",v:100},{l:"125%",v:125},{l:"150%",v:150}]) +
                  buildScaleRow("Menü", "menu", [{l:"85%",v:85},{l:"100%",v:100},{l:"115%",v:115},{l:"125%",v:125}]) +
                  '<div class="scale-row">' +
                    '<span class="scale-label">TV-Bildrand (Overscan) <b style="color:var(--blue)">' + (tvOverscanLevel === "0" ? "0%" : (tvOverscanLevel.replace(".", ",") + "%")) + '</b></span>' +
                    '<div class="scale-opts">' +
                      '<button id="sbOverscan_0" class="btn ' + (tvOverscanLevel === "0" ? 'blue' : '') + '" onclick="setTvOverscanLevel(\\'0\\')">0% Vollbild</button>' +
                      '<button id="sbOverscan_2_5" class="btn ' + (tvOverscanLevel === "2.5" ? 'blue' : '') + '" onclick="setTvOverscanLevel(\\'2.5\\')">2,5%</button>' +
                      '<button id="sbOverscan_5" class="btn ' + (tvOverscanLevel === "5" ? 'blue' : '') + '" onclick="setTvOverscanLevel(\\'5\\')">5%</button>' +
                    '</div>' +
                  '</div>' +
                '</div>';
            } else if (curTab === "tvsync") {
              subTitle = "TV-Fernsteuerung & Live-Sync";
              subContentHtml = (typeof window.buildTvSyncSidebarSubPanelHtmlClient === "function")
                ? window.buildTvSyncSidebarSubPanelHtmlClient()
                : '<div class="tv-sync-panel-box">TV-Sync wird geladen...</div>';
            }

            tpMountSafeTemplateClient(subPanel,
              '<div class="sidebar-subpanel-top">' +
                '<div class="sidebar-subpanel-title">' + subTitle + '</div>' +
                '<div style="display:flex;gap:6px;align-items:center">' +
                  (isFilterCat && catActiveCount > 0
                    ? ('<button type="button" id="sidebarSubResetBtn" class="btn danger" style="padding:3px 8px;font-size:10.5px" onclick="resetSidebarCategoryFiltersQuickClient(\\'' + curTab + '\\')" title="Filter dieser Kategorie zurücksetzen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Reset (' + catActiveCount + ')</button>')
                    : '') +
                  '<button type="button" id="sidebarSubBackBtn" class="btn" onclick="closeSidebarSubPanelToMain()" title="Zurück in die linke Menü-Übersicht (Pfeil links)"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>Übersicht</button>' +
                '</div>' +
              '</div>' +
              (isFilterCat
                ? '<div style="font-size:calc(10.5px * var(--scale-text));color:var(--muted);margin-bottom:4px">✓ Einschließen · ✕ Ausschließen</div>'
                : '') +
              subContentHtml);
          }
        }

        if (!isPreviewOnlyUpdate && !isSubPanelOnlyUpdate) {
          body.scrollTop = prevBodyScroll;
        }
        if (subPanel) {
          subPanel.scrollTop = (_lastSidebarSubPanelTab === curTab) ? prevSubScroll : 0;
        }
        _lastSidebarSubPanelTab = curTab;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (isPreviewOnlyUpdate) return;

        const searchRoot = drawer || body;
        const allowAutoSpatial = shouldUseAutoSpatialFocusClient();
        if (jumpToOptions && allowAutoSpatial) {
          focusFirstSidebarFilterOption();
        } else if (allowAutoSpatial && prevFocusDfId && typeof CSS !== "undefined" && CSS.escape) {
          const restoredEl = searchRoot.querySelector('[data-df-id="' + CSS.escape(prevFocusDfId) + '"]');
          if (restoredEl && typeof setSpatialFocus === "function") setSpatialFocus(restoredEl, false);
        } else if (allowAutoSpatial && prevFocusElId) {
          const restoredById = document.getElementById(prevFocusElId);
          if (restoredById && searchRoot.contains(restoredById) && restoredById.style.display !== "none" && restoredById.offsetParent !== null) {
            if (typeof setSpatialFocus === "function") setSpatialFocus(restoredById, false);
          } else if (prevFocusElId === "sidebarSubResetBtn" && subPanel) {
            if (curTab && _lastSidebarSubFocusByTab[curTab]) delete _lastSidebarSubFocusByTab[curTab];
            focusFirstSidebarFilterOption(true);
          } else if (prevFocusElId === "sidebarHeaderResetBtn" || prevFocusElId === "sidebarQuickFilter4kBtn" || prevFocusElId === "sidebarQuickFilterDeBtn") {
            const fb = document.getElementById("sidebarVipStreamsOnlyBtn") || document.getElementById("sidebarCatTab_genres") || document.getElementById("sidebarHeaderCloseBtn") || document.getElementById("sidebarBrandLogo");
            if (fb && typeof setSpatialFocus === "function") setSpatialFocus(fb, false);
          }
        } else if (!allowAutoSpatial && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      // =========================================================================
      // 2. LADEHINWEIS & ABORT-CONTROLLER FÜR BLITZSCHNELLERES FILTERN
      // =========================================================================
      let activeAbortController = null;
      function setBusyState(isBusy, messageText) {
        const busy = Boolean(isBusy);
        const bar = document.getElementById("busyOverlayBar");
        const txt = document.getElementById("busyOverlayText");
        const grid = document.getElementById("resultsGridContainer");
        if (txt && messageText) {
          txt.textContent = String(messageText).replace(/^[⏳🔄🎲📤✨🚀⚡\\s]+/u, "").trim() || "Lade…";
        }
        if (document.body) {
          document.body.classList.toggle("tp-is-loading", busy);
        }
        if (bar) bar.classList.toggle("visible", busy);
        if (grid) {
          if (busy) {
            const h = Math.round(grid.getBoundingClientRect().height || 0);
            if (h > 120) grid.style.minHeight = h + "px";
          } else if (grid.style.minHeight) {
            requestAnimationFrame(() => {
              if (grid && !grid.classList.contains("results-busy")) {
                grid.style.minHeight = "";
              }
            });
          }
          grid.classList.toggle("results-busy", busy);
        }
      }

      let activeBotCodePollTimer = null;
      let activeBotCodeChallenge = null;
      let botCodePollInFlight = false;
      let botCodePollRunId = 0;

      function stopBotCodePollClient() {
        botCodePollRunId++;
        botCodePollInFlight = false;
        if (activeBotCodePollTimer) {
          clearTimeout(activeBotCodePollTimer);
          activeBotCodePollTimer = null;
        }
        if (typeof document !== "undefined" && window._activeBotCodeVisHandler) {
          document.removeEventListener("visibilitychange", window._activeBotCodeVisHandler);
          window._activeBotCodeVisHandler = null;
        }
        if (typeof window.stopTvPairPollClient === "function") {
          window.stopTvPairPollClient();
        }
      }

      function switchLoginModalTabClient(tabName) {
        stopBotCodePollClient();
        state.loginModalTab = tabName;
        openAccountModal();
      }

      let authActionInFlight = false;

      async function onTelegramWidgetAuthClient(tgUser) {
        if (authActionInFlight) return;
        authActionInFlight = true;
        const fb = document.getElementById("loginModalFeedback");
        if (fb) {
          fb.style.color = "#38bdf8";
          fb.textContent = "⏳ Prüfe Telegram Login-Widget Signatur (HMAC-SHA256)...";
        }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/telegram-widget", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ user: tgUser })
          });
          if (!r || !r.ok || !r.user) {
            if (fb) {
              fb.style.color = "#f87171";
              fb.textContent = "❌ " + (r?.error || "Telegram Widget Login fehlgeschlagen.");
            }
            return;
          }
          stopBotCodePollClient();
          if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(false);
          if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
          sessionToken = r.sessionToken || "";
          if (typeof tpSafeLocalStorageSetClient === "function") {
            tpSafeLocalStorageSetClient("tma_session_token", sessionToken, { source: "widget_login_session" });
          } else {
            try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
          }
          if (typeof clearTelePortSessionExpiredClient === "function") clearTelePortSessionExpiredClient();
          if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
          if (state && state.authUser && state.authUser.isV1Session && !state.authUser.telegramId) {
            window._tpPreLinkBrAuthUser = Object.assign({}, state.authUser);
          } else if (!window._tpAccountLinkErrorState) {
            window._tpPreLinkBrAuthUser = null;
          }
          state.isAuthenticated = true;
          state.authUser = r.user;
          chatId = String(r.user.telegramId);
          clearClientMediaCaches();
          updateSyncBadge();
          closeAccountModalClient(false);
          showHudToast("✅ Via Telegram Login-Widget als " + (r.user.tgUsername ? "@" + r.user.tgUsername : r.user.firstName || r.user.telegramId) + " angemeldet!");
          if (sessionToken && window.TelePortKeyring && typeof window.TelePortKeyring.authenticateWebSession === "function") {
            window.TelePortKeyring.authenticateWebSession(sessionToken).then((v1Res) => {
              window._tpStatusBannerDismissed = false;
              if (v1Res && v1Res.ok && v1Res.bootstrapped_tag0) {
                showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
              }
              if (v1Res && v1Res.bootstrap_error_code) {
                if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                  window.notifyTelePortAccountLinkFailureClient(v1Res, "widget_login");
                }
              } else if (v1Res && v1Res.ok) {
                if (typeof window.clearTelePortAccountLinkErrorClient === "function") {
                  window.clearTelePortAccountLinkErrorClient();
                }
              }
              if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
                try { syncDeviceOnboardingAutoCheckClient(); } catch (_ac) {}
              }
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
              }
            }).catch((v1Err) => {
              if (typeof window.handleTelePortTofuSecurityErrorClient === "function") {
                window.handleTelePortTofuSecurityErrorClient(v1Err, { context: "widget_login" });
              }
            });
          }
          loadDiscover(state.type, state.genreId, state.mode, state.sort);
        } catch (err) {
          if (fb) {
            fb.style.color = "#f87171";
            fb.textContent = "❌ " + (err?.message || "Verbindungsfehler");
          }
        } finally {
          authActionInFlight = false;
        }
      }
      window.onTelegramWidgetAuthClient = onTelegramWidgetAuthClient;

      function mountTelegramLoginWidgetClient() {
        const container = document.getElementById("tgLoginWidgetContainer");
        if (!container) return;
        const botName = String(state.botUsername || window._lastAdminOverviewCache?.botSetup?.botUsername || "").replace(/^@/, "").trim();
        if (!botName || botName === "DeinBot") {
          container.replaceChildren(
            tpElClient("div", { style: "font-size:11.5px;color:#94a3b8;padding:6px 0" }, [
              "ℹ️ Sobald ",
              tpElClient("code", { text: "BOT_USERNAME" }),
              " / ",
              tpElClient("code", { text: "TELEGRAM_BOT_TOKEN" }),
              " gesetzt und bei @BotFather mit ",
              tpElClient("code", { text: "/setdomain" }),
              " verknüpft ist, erscheint hier automatisch der offizielle Telegram-Login-Button. Nutze alternativ einfach den ",
              tpElClient("b", { text: "1-Klick Bot-Code" }),
              " darüber."
            ])
          );
          return;
        }
        tpClearElClient(container);
        const s = document.createElement("script");
        s.async = true;
        s.src = "https://telegram.org/js/telegram-widget.js?22";
        s.setAttribute("data-telegram-login", botName);
        s.setAttribute("data-size", "large");
        s.setAttribute("data-radius", "8");
        s.setAttribute("data-onauth", "onTelegramWidgetAuthClient(user)");
        s.setAttribute("data-request-access", "write");
        container.appendChild(s);
      }

      let _tpBotCodeCreateInFlight = false;
      async function startBotCodeLoginChallengeClient(btnEl) {
        if (_tpBotCodeCreateInFlight) return;
        stopBotCodePollClient();
        const myRunId = botCodePollRunId;
        const box = document.getElementById("botCodeChallengeBox");
        const isZeroWorkerOrOfflineBotLogin = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        if (isZeroWorkerOrOfflineBotLogin) {
          if (box) {
            box.replaceChildren(tpElClient("div", {
              style: "font-size:12px;color:#fbbf24;padding:8px 0",
              text: "📴 Offline / 0-Worker-Modus: Bot-Code-Login erfordert eine aktive Worker-Verbindung."
            }));
          }
          showHudToast("📴 Offline / 0-Worker-Modus: Bot-Code-Login nicht verfügbar.");
          return;
        }
        _tpBotCodeCreateInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Wird gesendet…");
        }
        if (box) {
          box.replaceChildren(tpElClient("div", {
            style: "font-size:12px;color:#38bdf8;padding:8px 0",
            text: "⏳ Erzeuge sicheren 6-stelligen Einmal-Code & Bot-Deep-Link..."
          }));
        }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/bot-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "create" })
          });
          if (myRunId !== botCodePollRunId || (state && state.isAuthenticated)) return;
          const liveBox = document.getElementById("botCodeChallengeBox");
          if (!liveBox) return;
          if (!r || !r.ok || !r.challengeId) {
            liveBox.replaceChildren(tpElClient("div", {
              style: "font-size:12px;color:#f87171",
              text: "❌ " + String(r?.error || "Konnte Login-Code nicht erstellen.")
            }));
            return;
          }
          activeBotCodeChallenge = r;
          if (r.botUsername && !state.botUsername) state.botUsername = r.botUsername;
          const formattedCode = String(r.code || "").replace(/^(\\d{3})(\\d{3})$/, "$1 $2");
          const actionRowChildren = [];
          if (r.deepLink) {
            const safeDl = safeHttpUrl(r.deepLink);
            const dlLink = tpElClient("a", {
              href: safeDl,
              target: "_blank",
              rel: "noopener noreferrer",
              "class": "btn blue",
              style: "text-decoration:none;font-weight:800",
              text: "🚀 1-Klick: Direkt in Telegram bestätigen"
            });
            dlLink.addEventListener("click", (ev) => {
              if (window.TelePortNative && typeof window.TelePortNative.openExternalUrl === "function") {
                ev.preventDefault();
                window.TelePortNative.openExternalUrl(dlLink.href);
              }
            });
            actionRowChildren.push(dlLink);
          }
          if (r.canSimulateConfirm) {
            actionRowChildren.push(tpElClient("button", {
              type: "button",
              "class": "btn",
              title: "Bestätigt den Code im lokalen Simulator / Vorschau-Modus",
              text: "🧪 Im Simulator bestätigen",
              onClick: () => simulateBotCodeConfirmClient(r.challengeId)
            }));
          }
          liveBox.replaceChildren(
            tpElClient("div", {
              style: "background:rgba(7,11,25,0.92);border:1px solid rgba(0,240,255,0.4);border-radius:10px;padding:12px;margin-top:6px;display:flex;flex-direction:column;gap:8px;align-items:center;text-align:center"
            }, [
              tpElClient("div", { style: "font-size:11.5px;color:#94a3b8" }, [
                "Sende diesen 6-stelligen Code an den Telegram-Bot oder klicke auf ",
                tpElClient("b", { text: "Direkt in Telegram bestätigen" }),
                ":"
              ]),
              tpElClient("div", {
                style: "font-family:monospace;font-variant-numeric:tabular-nums;font-size:26px;font-weight:900;letter-spacing:4px;color:#00f0ff;background:rgba(0,240,255,0.08);border:1px solid rgba(0,240,255,0.3);padding:6px 18px;border-radius:8px;user-select:all",
                text: formattedCode
              }),
              tpElClient("div", { style: "display:flex;gap:8px;flex-wrap:wrap;justify-content:center" }, actionRowChildren),
              tpElClient("div", {
                id: "botCodePollStatusText",
                style: "font-size:11.5px;color:#fbbf24",
                text: "⏳ Warte auf Bestätigung in Telegram (automatischer Abgleich alle 3,5s)..."
              })
            ])
          );
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          let botCodePollAttempts = 0;
          let botCodeConsecutiveErrors = 0;
          const activeChallengeId = r.challengeId;

          const scheduleNextBotCodePoll = (delayMs) => {
            if (myRunId !== botCodePollRunId) return;
            if (activeBotCodePollTimer) {
              clearTimeout(activeBotCodePollTimer);
              activeBotCodePollTimer = null;
            }
            activeBotCodePollTimer = setTimeout(async () => {
              activeBotCodePollTimer = null;
              if (myRunId !== botCodePollRunId) return;
              const statusNode = document.getElementById("botCodePollStatusText");
              if (!statusNode || botCodePollAttempts > 45) {
                stopBotCodePollClient();
                if (statusNode && botCodePollAttempts > 45) {
                  statusNode.style.color = "#f87171";
                  statusNode.textContent = "⌛ Zeitlimit erreicht. Bitte Code bei Bedarf neu anfordern.";
                }
                return;
              }
              if (typeof document !== "undefined" && document.hidden) {
                scheduleNextBotCodePoll(3500);
                return;
              }
              botCodePollAttempts++;
              const outcome = await pollBotCodeChallengeClient(activeChallengeId);
              if (myRunId !== botCodePollRunId) return;
              if (outcome === "confirmed" || outcome === "expired" || outcome === "fatal") {
                return;
              }
              if (outcome === "transient") {
                botCodeConsecutiveErrors = Math.min(botCodeConsecutiveErrors + 1, 3);
                const backoffMs = Math.min(14000, 3500 * Math.pow(2, botCodeConsecutiveErrors));
                const stNode = document.getElementById("botCodePollStatusText");
                if (stNode) {
                  stNode.style.color = "#fbbf24";
                  stNode.textContent = "⚠️ Kurze Verbindungsstörung – prüfe automatisch in " + Math.round(backoffMs / 1000) + "s erneut...";
                }
                scheduleNextBotCodePoll(backoffMs);
                return;
              }
              if (botCodeConsecutiveErrors > 0) {
                botCodeConsecutiveErrors = 0;
                const stNode = document.getElementById("botCodePollStatusText");
                if (stNode) {
                  stNode.style.color = "#fbbf24";
                  stNode.textContent = "⏳ Warte auf Bestätigung in Telegram (automatischer Abgleich alle 3,5s)...";
                }
              }
              scheduleNextBotCodePoll(3500);
            }, Math.max(400, Number(delayMs) || 3500));
          };

          const onBotCodeReturnVisible = () => {
            if (myRunId !== botCodePollRunId) return;
            if (typeof document !== "undefined" && !document.hidden) {
              scheduleNextBotCodePoll(450);
            }
          };
          if (typeof document !== "undefined") {
            if (window._activeBotCodeVisHandler) {
              document.removeEventListener("visibilitychange", window._activeBotCodeVisHandler);
            }
            window._activeBotCodeVisHandler = onBotCodeReturnVisible;
            document.addEventListener("visibilitychange", onBotCodeReturnVisible);
          }
          scheduleNextBotCodePoll(3500);
        } catch (err) {
          if (myRunId !== botCodePollRunId) return;
          const liveBox = document.getElementById("botCodeChallengeBox");
          if (liveBox) {
            liveBox.replaceChildren(tpElClient("div", {
              style: "font-size:12px;color:#f87171",
              text: "❌ " + String(err?.message || "Fehler")
            }));
          }
        } finally {
          _tpBotCodeCreateInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          }
        }
      }

      async function pollBotCodeChallengeClient(challengeId) {
        if (!challengeId || botCodePollInFlight || (state && state.isAuthenticated)) return "skip";
        const stElPre = document.getElementById("botCodePollStatusText");
        if (!stElPre) {
          stopBotCodePollClient();
          return "fatal";
        }
        botCodePollInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/auth/bot-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "poll", challengeId })
          });
          if (!r || (state && state.isAuthenticated)) return "skip";
          const stEl = document.getElementById("botCodePollStatusText");
          const httpStatus = Number(r?._httpStatus || 0);
          if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403) {
            stopBotCodePollClient();
            if (stEl) {
              stEl.style.color = "#f87171";
              stEl.textContent = "⛔ Anmeldung abgebrochen (HTTP " + httpStatus + "). Bitte Code neu anfordern.";
            }
            return "fatal";
          }
          if (r.status === "expired") {
            stopBotCodePollClient();
            if (stEl) {
              stEl.style.color = "#f87171";
              stEl.textContent = "⌛ Code abgelaufen. Bitte neuen Code anfordern.";
            }
            return "expired";
          }
          if (!r.ok) {
            return "transient";
          }
          if (r.status === "confirmed" && r.user && r.sessionToken) {
            stopBotCodePollClient();
            if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(false);
            if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
            sessionToken = r.sessionToken;
            if (typeof tpSafeLocalStorageSetClient === "function") {
              tpSafeLocalStorageSetClient("tma_session_token", sessionToken, { source: "bot_code_login_session" });
            } else {
              try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
            }
            if (typeof clearTelePortSessionExpiredClient === "function") clearTelePortSessionExpiredClient();
            if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
            if (state && state.authUser && state.authUser.isV1Session && !state.authUser.telegramId) {
              window._tpPreLinkBrAuthUser = Object.assign({}, state.authUser);
            } else if (!window._tpAccountLinkErrorState) {
              window._tpPreLinkBrAuthUser = null;
            }
            state.isAuthenticated = true;
            state.authUser = r.user;
            chatId = String(r.user.telegramId);
            clearClientMediaCaches();
            updateSyncBadge();
            closeAccountModalClient(false);
            showHudToast("✅ Telegram Bot-Login erfolgreich bestätigt!");
            if (sessionToken && window.TelePortKeyring && typeof window.TelePortKeyring.authenticateWebSession === "function") {
              window.TelePortKeyring.authenticateWebSession(sessionToken).then((v1Res) => {
                window._tpStatusBannerDismissed = false;
                if (v1Res && v1Res.ok && v1Res.bootstrapped_tag0) {
                  showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
                }
                if (v1Res && v1Res.bootstrap_error_code) {
                  if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                    window.notifyTelePortAccountLinkFailureClient(v1Res, "bot_code_login");
                  }
                } else if (v1Res && v1Res.ok) {
                  if (typeof window.clearTelePortAccountLinkErrorClient === "function") {
                    window.clearTelePortAccountLinkErrorClient();
                  }
                }
                if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
                  try { syncDeviceOnboardingAutoCheckClient(); } catch (_ac) {}
                }
                refreshTeleportStatusAmpelBannerClient();
                if (typeof window.syncTvReceiverLifecycleClient === "function") {
                  try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
                }
                if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                  return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
                }
              }).catch((v1Err) => {
                if (typeof window.handleTelePortTofuSecurityErrorClient === "function") {
                  window.handleTelePortTofuSecurityErrorClient(v1Err, { context: "bot_code_login" });
                }
              });
            }
            loadDiscover(state.type, state.genreId, state.mode, state.sort);
            return "confirmed";
          }
          return "pending";
        } catch (err) {
          const stCode = Number(err?.status || err?.httpStatus || 0);
          if (stCode === 400 || stCode === 401 || stCode === 403) {
            stopBotCodePollClient();
            const stEl = document.getElementById("botCodePollStatusText");
            if (stEl) {
              stEl.style.color = "#f87171";
              stEl.textContent = "⛔ Anmeldung abgebrochen (" + stCode + "). Bitte Code neu anfordern.";
            }
            return "fatal";
          }
          return "transient";
        } finally {
          botCodePollInFlight = false;
        }
      }

      let botCodeSimulateInFlight = false;

      async function simulateBotCodeConfirmClient(challengeId) {
        if (!challengeId || botCodeSimulateInFlight) return;
        botCodeSimulateInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/auth/bot-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "simulate_confirm", challengeId })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Simulator-Bestätigung fehlgeschlagen."));
            return;
          }
          await pollBotCodeChallengeClient(challengeId);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler bei der Simulator-Bestätigung: " + (err?.message || "unbekannt"));
        } finally {
          botCodeSimulateInFlight = false;
        }
      }

      async function loginWithTelegramMiniAppClient(btnEl) {
        if (authActionInFlight) return;
        const freshInit = typeof extractClientTelegramInitData === "function" ? extractClientTelegramInitData() : "";
        const fb = document.getElementById("loginModalFeedback");
        if (!freshInit) {
          if (fb) {
            fb.style.color = "#f87171";
            fb.textContent = "⚠️ Keine aktive Telegram Mini-App Sitzung gefunden. Bitte nutze den Bot-Code-Login.";
          }
          return;
        }
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Melde an…");
        }
        if (fb) {
          fb.style.color = "#38bdf8";
          fb.textContent = "⏳ Verbinde mit Telegram…";
        }
        try {
          if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(false);
          if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
          window._tmaDeadInitData = "";
          rawInitData = freshInit;
          const r = await apiFetchJson(API_BASE + "/auth/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initData: freshInit, tgLaunch: "" })
          });
          if (!r || !r.ok || !r.user) {
            rawInitData = "";
            if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(true);
            if (fb) {
              fb.style.color = "#f87171";
              fb.textContent = "❌ " + String((r && r.error) || "Telegram-Anmeldung fehlgeschlagen. Bitte Mini-App neu öffnen oder Bot-Code nutzen.");
            }
            return;
          }
          stopBotCodePollClient();
          sessionToken = r.sessionToken || "";
          if (sessionToken) {
            if (typeof tpSafeLocalStorageSetClient === "function") {
              tpSafeLocalStorageSetClient("tma_session_token", sessionToken, { source: "tma_relogin_session" });
            } else {
              try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
            }
            rawInitData = "";
          }
          if (typeof clearTelePortSessionExpiredClient === "function") clearTelePortSessionExpiredClient();
          if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, true);
          if (state && state.authUser && state.authUser.isV1Session && !state.authUser.telegramId) {
            window._tpPreLinkBrAuthUser = Object.assign({}, state.authUser);
          } else if (!window._tpAccountLinkErrorState) {
            window._tpPreLinkBrAuthUser = null;
          }
          state.isAuthenticated = true;
          state.hasInitData = true;
          state.authUser = r.user;
          chatId = String(r.user.telegramId);
          clearClientMediaCaches();
          updateSyncBadge();
          closeAccountModalClient(false);
          showHudToast("✅ Mit Telegram als " + (r.user.tgUsername ? "@" + r.user.tgUsername : (r.user.firstName || r.user.telegramId)) + " angemeldet!");
          if (window.TelePortKeyring && (typeof window.TelePortKeyring.authenticateTmaSession === "function" || typeof window.TelePortKeyring.authenticateWebSession === "function")) {
            const authPromise = (typeof window.TelePortKeyring.authenticateTmaSession === "function"
              ? window.TelePortKeyring.authenticateTmaSession(freshInit)
              : Promise.resolve({ ok: false })
            ).then((v1Res) => {
              // Bei Re-Login im selben Telegram-Mini-App-Fenster kann initData bereits verbraucht sein (409 TMA_INIT_DATA_REPLAYED) -> nahtlos auf frisches sessionToken aus /auth/init zurückfallen!
              // Deterministische link-telegram-Fehler (bootstrap_error_code) jedoch NICHT doppelt absenden!
              if ((!v1Res || (!v1Res.ok && !v1Res.bootstrap_error_code)) && sessionToken && typeof window.TelePortKeyring.authenticateWebSession === "function") {
                return window.TelePortKeyring.authenticateWebSession(sessionToken);
              }
              return v1Res;
            });
            authPromise.then((v1Res) => {
              window._tpStatusBannerDismissed = false;
              if (v1Res && v1Res.ok && v1Res.bootstrapped_tag0) {
                showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
              }
              if (v1Res && v1Res.bootstrap_error_code) {
                if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                  window.notifyTelePortAccountLinkFailureClient(v1Res, "tma_relogin");
                }
              } else if (v1Res && v1Res.ok) {
                if (typeof window.clearTelePortAccountLinkErrorClient === "function") {
                  window.clearTelePortAccountLinkErrorClient();
                }
              }
              if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
                try { syncDeviceOnboardingAutoCheckClient(); } catch (_ac) {}
              }
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
              }
            }).catch((v1Err) => {
              if (typeof window.handleTelePortTofuSecurityErrorClient === "function") {
                window.handleTelePortTofuSecurityErrorClient(v1Err, { context: "tma_relogin" });
              }
            });
          }
          loadDiscover(state.type, state.genreId, state.mode, state.sort);
        } catch (err) {
          rawInitData = "";
          if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(true);
          if (fb) {
            fb.style.color = "#f87171";
            fb.textContent = "❌ " + String((err && err.message) || "Verbindungsfehler");
          }
        } finally {
          authActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          }
        }
      }
      window.loginWithTelegramMiniAppClient = loginWithTelegramMiniAppClient;

      function switchAccountPasswordModeClient(mode) {
        state.accountPasswordMode = mode === "create" ? "create" : "login";
        window._tpAccountModalPendingFocusSel = "#loginUsernameInp";
        openAccountModal();
      }
      window.switchAccountPasswordModeClient = switchAccountPasswordModeClient;

      function onToggleAccountDrawerClient(key, detailsEl) {
        if (!detailsEl) return;
        const isOpen = Boolean(detailsEl.open);
        if (key === "alt") {
          state.accountAltMethodsOpen = isOpen;
          if (isOpen && !state.isAuthenticated) {
            setTimeout(() => {
              if (typeof mountTelegramLoginWidgetClient === "function") mountTelegramLoginWidgetClient();
            }, 30);
          }
        } else if (key === "sec") {
          state.accountSecurityOpen = isOpen;
        } else if (key === "ref") {
          state.accountReferralsOpen = isOpen;
          if (isOpen && state.isAuthenticated) {
            void loadAccountReferralsUiClient();
          }
        } else if (key === "adv") {
          state.accountTgApiOpen = isOpen;
          if (isOpen) {
            const accMount = document.getElementById("tpTgApiCredsMountAccount");
            if (accMount && !accMount.childElementCount && typeof renderTgApiCredentialsCardHtmlClient === "function") {
              tpMountSafeTemplateClient(accMount, renderTgApiCredentialsCardHtmlClient("account"));
            }
            const tmdbMount = document.getElementById("tpLocalTmdbFallbackMountAccount");
            if (tmdbMount && !tmdbMount.childElementCount && typeof renderLocalTmdbFallbackCardHtmlClient === "function") {
              tpMountSafeTemplateClient(tmdbMount, renderLocalTmdbFallbackCardHtmlClient("account"));
            }
          }
        } else if (key === "help") {
          state.accountHelpOpen = isOpen;
          state.accountDiagOpen = isOpen;
          const diagDetails = document.getElementById("tpAccountDiagDetails");
          if (diagDetails && diagDetails.open !== isOpen) {
            diagDetails.open = isOpen;
          }
          if (isOpen && state && state.isAuthenticated && window.TelePortKeyring && typeof window.TelePortKeyring.listMyDevices === "function" && typeof window.TelePortKeyring.getActiveDeviceCountOnServer === "function" && window.TelePortKeyring.getActiveDeviceCountOnServer() === null) {
            window.TelePortKeyring.listMyDevices()
              .then(() => {
                if (typeof refreshAccountStatusDiagnosisMountClient === "function") refreshAccountStatusDiagnosisMountClient();
              })
              .catch(() => {});
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }
      window.onToggleAccountDrawerClient = onToggleAccountDrawerClient;

      function toggleAccountSecurityDrawerClient() {
        state.accountSecurityOpen = !state.accountSecurityOpen;
        window._tpAccountModalPendingFocusSel = "#tpAccSecDrawer > summary";
        openAccountModal();
      }

      function toggleAccountTgApiDrawerClient() {
        state.accountTgApiOpen = !state.accountTgApiOpen;
        window._tpAccountModalPendingFocusSel = "#tpAccAdvDrawer > summary";
        openAccountModal();
      }

      function openTeleportV1FromAccountModalClient(tabName) {
        stopBotCodePollClient();
        if (_lastAccountModalTriggerEl && document.body.contains(_lastAccountModalTriggerEl)) {
          window._tpV1PendingFallbackTriggerEl = _lastAccountModalTriggerEl;
        }
        const m = document.getElementById("modalRoot");
        if (m) tpClearElClient(m);
        if (typeof window.openTeleportV1KeyringModalClient === "function") {
          window.openTeleportV1KeyringModalClient(tabName || "devices");
        } else {
          window._tpV1PendingFallbackTriggerEl = null;
          showHudToast("⚠️ TelePort V1 Keyring-Modul ist noch nicht initialisiert.");
        }
      }

      let _lastAccountModalTriggerEl = null;

      function closeAccountModalClient(restoreFocus = true) {
        if (window._tpRefConfirmResetTimer) {
          clearTimeout(window._tpRefConfirmResetTimer);
          window._tpRefConfirmResetTimer = null;
        }
        if (typeof stopBotCodePollClient === "function") {
          stopBotCodePollClient();
        }
        if (document.body) document.body.classList.remove("tp-acc-modal-open");
        const m = document.getElementById("modalRoot");
        if (m) tpClearElClient(m);
        if (typeof window._tpResetK3MagicDeferredClient === "function") {
          const accSysNow = typeof getTeleportSystemStatusClient === "function" ? getTeleportSystemStatusClient() : null;
          if (!accSysNow || !accSysNow.keyReady) {
            window._tpResetK3MagicDeferredClient();
          } else {
            if (window.TelePortKeyring && typeof window.TelePortKeyring.clearPendingMagicLink === "function") {
              try { window.TelePortKeyring.clearPendingMagicLink(); } catch (_cmErr) {}
            }
            window._tpResetK3MagicDeferredClient();
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const allowAccountRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        const k3SheetReopened = Boolean(document.getElementById("tpK3SheetBackdrop"));
        if (k3SheetReopened) {
          _lastAccountModalTriggerEl = null;
          setTimeout(() => {
            const k3Primary = document.getElementById("tpK3MagicStartBtn")
              || document.getElementById("tpK3TofuConfirmBtn")
              || document.getElementById("tpK3PostUnlockSavePwBtn")
              || document.getElementById("tpK3RefreshTicketBtn");
            if (k3Primary && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(k3Primary, false);
              try { k3Primary.focus({ preventScroll: true }); } catch (_fe) {}
            }
          }, 25);
        } else if (restoreFocus && allowAccountRestore && _lastAccountModalTriggerEl && document.body.contains(_lastAccountModalTriggerEl) && typeof jumpSpatialFocus === "function") {
          const restoreEl = _lastAccountModalTriggerEl;
          _lastAccountModalTriggerEl = null;
          setTimeout(() => {
            if (!shouldUseAutoSpatialFocusClient()) return;
            if (document.body.contains(restoreEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(restoreEl))) {
              jumpSpatialFocus(restoreEl, false);
            } else if (typeof focusFirstResultCard === "function") {
              focusFirstResultCard(false);
            }
          }, 20);
        } else if (restoreFocus && allowAccountRestore) {
          _lastAccountModalTriggerEl = null;
          if (typeof focusFirstResultCard === "function") {
            setTimeout(() => { if (shouldUseAutoSpatialFocusClient()) focusFirstResultCard(false); }, 20);
          }
        } else {
          _lastAccountModalTriggerEl = null;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
        }
      }

      function tpRefBlockReasonTextClient(code) {
        const c = String(code || "").trim().toUpperCase();
        if (c === "TRUSTED_DEVICE_REQUIRED") return "Einladungslinks können nur auf deinem Hauptgerät erstellt werden. Dieses Gerät ist nur zum Abspielen eingerichtet.";
        if (c === "VOUCH_FROZEN") return "Dein Einladerecht ist vorübergehend pausiert, weil eine von dir eingeladene Person gesperrt wurde. Deine eigene Wiedergabe läuft normal weiter.";
        if (c === "MAX_TRUST_DEPTH_REACHED") return "Du wurdest über eine Freundes-Einladung aufgenommen und kannst derzeit keine weiteren Personen einladen.";
        if (c === "VOUCH_QUOTA_EXHAUSTED") return "Du hast dein Einladungs-Kontingent bereits vollständig genutzt.";
        if (c === "ACCOUNT_NOT_ACTIVE") return "Dein Konto ist aktuell nicht aktiv.";
        return "Einladungen sind auf diesem Gerät gerade nicht verfügbar.";
      }

      function renderAccountReferralsMountClient(data, errText) {
        const mount = document.getElementById("tpAccRefMount");
        if (!mount) return;
        const prevRevTimer = window._tpRefConfirmResetTimer;
        if (prevRevTimer) { clearTimeout(prevRevTimer); window._tpRefConfirmResetTimer = null; }
        while (mount.firstChild) mount.removeChild(mount.firstChild);
        const mk = (tag, cls, txt) => {
          const el = document.createElement(tag);
          if (cls) el.className = cls;
          if (txt !== undefined && txt !== null) el.textContent = String(txt);
          return el;
        };
        const refreshFocusCache = () => {
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            try { invalidateSpatialVisibleFocusablesCache(); } catch (_fe) {}
          }
        };
        if (errText) {
          mount.appendChild(mk("div", "tp-acc-feedback", errText));
          refreshFocusCache();
          return;
        }
        if (!data) {
          mount.appendChild(mk("div", "tp-acc-card-desc", "Lade Einladungs-Status…"));
          return;
        }
        const metaEl = document.getElementById("tpAccRefMeta");
        if (metaEl) {
          const q = Number(data.vouch_quota || 0);
          const u = Number(data.used_count || 0);
          metaEl.textContent = data.vouch_frozen ? "Pausiert" : (q >= 99 ? "Unbegrenzt" : (u + " / " + q));
        }
        const invites = Array.isArray(data.invites) ? data.invites : [];
        if (data.can_invite || data.vouch_frozen || invites.length > 0) {
          const info = mk("p", "tp-acc-card-desc", "Du bürgst für eingeladene Freunde: Wenn ein Gast gesperrt wird, wird dein Einladerecht vorübergehend pausiert.");
          info.style.margin = "0 0 8px 0";
          info.style.lineHeight = "1.45";
          mount.appendChild(info);
        }

        if (window._tpLastCreatedReferralUrl) {
          const box = mk("div", "tp-acc-card tp-ref-link-box");
          box.appendChild(mk("div", "tp-acc-card-title", "Einladungslink erstellt (nur einmal sichtbar)"));
          const inp = document.createElement("input");
          inp.type = "text";
          inp.readOnly = true;
          inp.id = "tpAccRefCreatedUrlInp";
          inp.className = "tma-input tp-acc-input";
          inp.value = String(window._tpLastCreatedReferralUrl);
          inp.style.marginTop = "6px";
          box.appendChild(inp);
          const btnRow = mk("div", "tp-ref-btn-row");
          const copyBtn = mk("button", "btn green ui-inline", "Link kopieren");
          copyBtn.type = "button";
          copyBtn.id = "tpAccRefCopyBtn";
          copyBtn.addEventListener("click", async () => {
            let copied = false;
            try {
              if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                await navigator.clipboard.writeText(inp.value);
                copied = true;
              }
            } catch (_ce) {}
            if (!copied) {
              try {
                inp.focus();
                inp.select();
                copied = Boolean(document.execCommand && document.execCommand("copy"));
              } catch (_ce2) {}
            }
            if (copied) {
              copyBtn.textContent = "Kopiert ✓";
              if (typeof showHudToast === "function") showHudToast("Einladungslink kopiert!");
              setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = "Link kopieren"; }, 2200);
            } else {
              inp.select();
              if (typeof showHudToast === "function") showHudToast("Bitte den markierten Link manuell kopieren.");
            }
          });
          const hideBtn = mk("button", "btn", "Ausblenden");
          hideBtn.type = "button";
          hideBtn.addEventListener("click", () => {
            window._tpLastCreatedReferralUrl = "";
            renderAccountReferralsMountClient(data, "");
          });
          btnRow.appendChild(copyBtn);
          btnRow.appendChild(hideBtn);
          box.appendChild(btnRow);
          mount.appendChild(box);
        }

        if (data.can_invite) {
          const form = mk("div", "tp-acc-field-group");
          form.style.marginBottom = "10px";
          const lblInp = document.createElement("input");
          lblInp.type = "text";
          lblInp.id = "tpAccRefLabelInp";
          lblInp.className = "tma-input tp-acc-input";
          lblInp.maxLength = 40;
          lblInp.placeholder = "Name / Notiz für dich (optional)";
          const btn = mk("button", "btn green ui-inline tp-acc-primary-cta", "Einladungslink erstellen (7 Tage gültig)");
          btn.type = "button";
          btn.id = "tpAccRefCreateBtn";
          lblInp.addEventListener("keydown", (ev) => {
            if (ev.isComposing || ev.keyCode === 229 || ev.key !== "Enter") return;
            ev.preventDefault();
            ev.stopPropagation();
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(btn, false);
              try { btn.focus({ preventScroll: true }); } catch (_fe) {}
            } else {
              void createAccountReferralUiClient(btn);
            }
          });
          btn.addEventListener("click", () => { void createAccountReferralUiClient(btn); });
          form.appendChild(lblInp);
          form.appendChild(btn);
          mount.appendChild(form);
        } else {
          const warn = mk("p", "tp-acc-card-desc tp-ref-warn" + (data.vouch_frozen ? " is-frozen" : ""), tpRefBlockReasonTextClient(data.block_reason));
          mount.appendChild(warn);
        }

        if (invites.length === 0) {
          if (data.can_invite) {
            mount.appendChild(mk("div", "tp-acc-card-desc", "Noch keine Freundes-Einladungen erstellt."));
          }
          refreshFocusCache();
          return;
        }
        const statusDe = { pending: "Offen", completed: "Eingelöst", revoked: "Widerrufen", expired: "Abgelaufen", burned: "Gesperrt" };
        const statusCls = { pending: "is-open", completed: "is-used", revoked: "is-revoked", expired: "is-expired", burned: "is-revoked" };
        const listWrap = mk("div", "tp-ref-list");
        invites.forEach((inv) => {
          const row = mk("div", "tp-acc-card tp-ref-row");
          const left = mk("div", "");
          left.style.minWidth = "0";
          const labelTxt = inv.label_hint ? String(inv.label_hint) : "Freundes-Einladung";
          left.appendChild(mk("div", "tp-acc-card-title", labelTxt));
          const metaRow = mk("div", "tp-ref-row-meta");
          const stKey = String(inv.status || "");
          metaRow.appendChild(mk("span", "tp-ref-pill " + (statusCls[stKey] || "is-expired"), statusDe[stKey] || stKey));
          const expStr = inv.expires_at_ms ? new Date(Number(inv.expires_at_ms)).toLocaleDateString("de-DE") : "";
          if (expStr && stKey === "pending") {
            metaRow.appendChild(mk("span", "tp-acc-card-desc", "gültig bis " + expStr));
          }
          left.appendChild(metaRow);
          row.appendChild(left);
          if (stKey === "pending") {
            const revBtn = mk("button", "btn danger tp-ref-revoke-btn", "Widerrufen");
            revBtn.type = "button";
            revBtn.addEventListener("click", () => {
              if (revBtn.dataset.confirm !== "1") {
                revBtn.dataset.confirm = "1";
                revBtn.textContent = "Sicher?";
                if (window._tpRefConfirmResetTimer) clearTimeout(window._tpRefConfirmResetTimer);
                window._tpRefConfirmResetTimer = setTimeout(() => {
                  if (revBtn.isConnected && !revBtn.disabled) {
                    revBtn.dataset.confirm = "";
                    revBtn.textContent = "Widerrufen";
                  }
                }, 4000);
                return;
              }
              revBtn.dataset.confirm = "";
              void revokeAccountReferralUiClient(String(inv.invite_id || ""), revBtn);
            });
            row.appendChild(revBtn);
          }
          listWrap.appendChild(row);
        });
        mount.appendChild(listWrap);
        refreshFocusCache();
      }

      async function loadAccountReferralsUiClient() {
        const reqSeq = (window._tpRefLoadSeq = (window._tpRefLoadSeq || 0) + 1);
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.listMyReferrals !== "function") {
          renderAccountReferralsMountClient(null, "Keyring ist noch nicht bereit.");
          return;
        }
        renderAccountReferralsMountClient(null, "");
        try {
          const res = await kr.listMyReferrals();
          if (reqSeq !== window._tpRefLoadSeq) return;
          if (!res || !res.ok) {
            renderAccountReferralsMountClient(null, "Einladungs-Status konnte nicht geladen werden.");
            return;
          }
          renderAccountReferralsMountClient(res, "");
        } catch (_e) {
          if (reqSeq !== window._tpRefLoadSeq) return;
          renderAccountReferralsMountClient(null, "Verbindungsfehler beim Laden der Einladungen.");
        }
      }
      window.loadAccountReferralsUiClient = loadAccountReferralsUiClient;

      async function createAccountReferralUiClient(btnEl) {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.createReferralInvite !== "function") return;
        const inp = document.getElementById("tpAccRefLabelInp");
        const labelHint = inp ? String(inp.value || "").trim() : "";
        const origLabel = btnEl ? btnEl.textContent : "";
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Erstelle Link…";
        }
        try {
          const res = await kr.createReferralInvite({ labelHint: labelHint, expiresInDays: 7 });
          if (!res || !res.ok || !res.url) {
            if (typeof showHudToast === "function") showHudToast(tpRefBlockReasonTextClient(res && res.error));
            return;
          }
          window._tpLastCreatedReferralUrl = String(res.url);
          if (typeof showHudToast === "function") showHudToast("Freundes-Einladung erstellt!");
          await loadAccountReferralsUiClient();
          const copyBtn = document.getElementById("tpAccRefCopyBtn");
          if (copyBtn && typeof copyBtn.focus === "function") {
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(copyBtn, false);
            }
            try { copyBtn.focus({ preventScroll: true }); } catch (_fe) {}
          }
        } catch (_e) {
          if (typeof showHudToast === "function") showHudToast("Einladungslink konnte nicht erstellt werden.");
        } finally {
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            btnEl.textContent = origLabel || "Einladungslink erstellen (7 Tage gültig)";
          }
        }
      }

      async function revokeAccountReferralUiClient(inviteId, btnEl) {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.revokeReferralInvite !== "function") return;
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Widerrufe…";
        }
        try {
          const res = await kr.revokeReferralInvite(inviteId);
          if (res && res.ok) {
            if (typeof showHudToast === "function") showHudToast("Einladung widerrufen.");
            await loadAccountReferralsUiClient();
            // Safe post-revoke focus target (never jump onto next item's destructive Widerrufen button!)
            const safeFocusEl =
              document.getElementById("tpAccRefCreateBtn") ||
              document.getElementById("tpAccRefLabelInp") ||
              document.querySelector("#tpAccRefDrawer > summary");
            if (safeFocusEl) {
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                try { jumpSpatialFocus(safeFocusEl, false); } catch (_jf) {}
              }
              try { safeFocusEl.focus({ preventScroll: true }); } catch (_fe) {}
            }
          } else if (typeof showHudToast === "function") {
            showHudToast("Einladung konnte nicht widerrufen werden.");
          }
        } catch (_e) {
          if (typeof showHudToast === "function") showHudToast("Fehler beim Widerrufen.");
        } finally {
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            btnEl.textContent = "Widerrufen";
          }
        }
      }

      function openAccountModal() {
        const m = document.getElementById("modalRoot");
        if (!m) return;
        if (document.body) document.body.classList.add("tp-acc-modal-open");
        if (typeof closeSearchGenreDropdownOverlay === "function") {
          closeSearchGenreDropdownOverlay(false);
        }
        const alreadyAccountOpen = Boolean(m.querySelector("#accountModalCloseBtn"));
        if (!alreadyAccountOpen) {
          const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
          if (curEl && curEl !== document.body && !m.contains(curEl)) {
            _lastAccountModalTriggerEl = curEl;
          }
          if (m.querySelector(".modal-backdrop")) {
            if (typeof stopDetailBackgroundVideoTeaserClient === "function") stopDetailBackgroundVideoTeaserClient();
            if (document.body) document.body.classList.remove("modal-open-pause-hero", "detail-scrolled");
          }
        }
        const isAuth = Boolean(state.isAuthenticated && state.authUser);
        const u = state.authUser || {};
        const isBrPasswordCapable = Boolean(isAuth && u.isV1Session && !u.isGuestPass && !u.telegramId);
        const canCreateOrUpdateAccount = Boolean(state.hasInitData || (isAuth && (u.hasPasswordAccount || isBrPasswordCapable)));
        const activeTab = state.loginModalTab || "telegram";
        const passMode = (canCreateOrUpdateAccount && state.accountPasswordMode === "create") ? "create" : "login";
        const isSecOpen = Boolean(state.accountSecurityOpen);
        const isRefOpen = Boolean(state.accountReferralsOpen);
        if (isRefOpen) {
          setTimeout(() => {
            if (document.getElementById("tpAccRefMount")) void loadAccountReferralsUiClient();
          }, 0);
        }
        const isAdvOpen = Boolean(state.accountTgApiOpen);
        const isAltOpen = Boolean(state.accountAltMethodsOpen);
        const isHelpOpen = Boolean(state.accountHelpOpen || state.accountDiagOpen);
        if (isHelpOpen) state.accountDiagOpen = true;

        const isTvDev = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const isNativeApk = typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient();

        const diagSummary = typeof buildTelePortAccountDiagnosticsClient === "function"
          ? buildTelePortAccountDiagnosticsClient()
          : { summaryTone: "is-ok", summaryLabel: "Status" };

        const krPre = typeof window !== "undefined" ? window.TelePortKeyring : null;
        const accSysPre = typeof getTeleportSystemStatusClient === "function" ? getTeleportSystemStatusClient() : null;
        const hasFilmKeyPre = Boolean(
          (krPre && typeof krPre.hasLiveAppKey === "function" && krPre.hasLiveAppKey()) ||
          (krPre && typeof krPre.hasUserPsk === "function" && krPre.hasUserPsk()) ||
          (accSysPre && accSysPre.keyReady) ||
          (typeof hasLocalLiveAppKeyClient === "function" && hasLocalLiveAppKeyClient())
        );
        const canShowVipAccountResetCopy = Boolean(
          !isAuth ||
          u.isVip ||
          u.isAdmin ||
          u.isV1Session ||
          hasFilmKeyPre ||
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          (typeof getPendingK3MagicInviteClient === "function" && getPendingK3MagicInviteClient())
        );

        const helpResetDrawerHtml =
          '<details id="tpAccHelpDrawer" class="tp-acc-drawer" ontoggle="onToggleAccountDrawerClient(\\'help\\',this)"' + (isHelpOpen ? ' open' : '') + '>' +
            '<summary class="tp-acc-drawer-summary">' +
              '<span class="ui-inline">' + uiIcoClient("shield", "ui-ico-sm") + '<span>Diagnose &amp; Gerät zurücksetzen</span></span>' +
              '<span class="tp-acc-drawer-summary-meta">' +
                '<span class="tp-status-dot ' + esc(diagSummary.summaryTone || "is-ok") + '" aria-hidden="true"></span>' +
                '<span>' + esc(diagSummary.summaryLabel || "Status") + '</span>' +
                '<span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span>' +
              '</span>' +
            '</summary>' +
            '<div class="tp-acc-drawer-body">' +
              '<div id="tpAccountDiagMount">' + (typeof renderAccountStatusDiagnosisHtmlClient === "function" ? renderAccountStatusDiagnosisHtmlClient() : '') + '</div>' +
              '<div class="tp-acc-divider"></div>' +
              '<div id="tpFullResetStep1" class="tp-acc-reset-row">' +
                '<span class="tp-acc-card-desc">' + (canShowVipAccountResetCopy ? 'Probleme bei Login oder Schlüssel?' : 'Probleme bei Login oder Cache?') + '</span>' +
                '<button type="button" class="btn danger ui-inline" onclick="toggleAccountFullResetWarningClient(true)">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Zurücksetzen</span></button>' +
              '</div>' +
              '<div id="tpFullResetStep2" style="display:none;padding:10px 12px;border-radius:10px;background:rgba(127,29,29,0.32);border:1px solid rgba(248,113,113,0.48)">' +
                '<div style="font-size:12.5px;font-weight:800;color:#fecaca;margin-bottom:4px">Dieses Gerät komplett zurücksetzen?</div>' +
                '<p style="margin:0 0 10px 0;font-size:11.5px;color:#fee2e2;line-height:1.45">' + (canShowVipAccountResetCopy ? 'Meldet dich hier ab und löscht lokale Schlüssel &amp; Cache. Deine Cloud-Daten bleiben erhalten.' : 'Meldet dich hier ab und leert den lokalen Cache. Deine Konto-Daten bleiben erhalten.') + '</p>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                  '<button type="button" id="tpFullResetConfirmBtn" class="btn danger" style="font-weight:800" onclick="executeFullLocalSessionResetClient()">Ja, zurücksetzen</button>' +
                  '<button type="button" class="btn" onclick="toggleAccountFullResetWarningClient(false)">Abbrechen</button>' +
                '</div>' +
                '<div id="tpFullResetFeedback" style="font-size:11.5px;color:#fde68a;margin-top:8px"></div>' +
              '</div>' +
            '</div>' +
          '</details>';

        let bodyHtml = '<div class="tp-acc-stack">';

        if (isAuth) {
          stopBotCodePollClient();
          const awaitingKeyInAccount = typeof isDeviceLoggedInWithoutFilmKeyClient === "function" && isDeviceLoggedInWithoutFilmKeyClient();
          const obCtx = awaitingKeyInAccount && typeof getDeviceOnboardingContextClient === "function"
            ? getDeviceOnboardingContextClient()
            : null;
          let accountOnboardingHtml = "";
          if (awaitingKeyInAccount && obCtx) {
            if (obCtx.conflict && typeof window.renderOnboardingBootstrapConflictCardHtmlClient === "function") {
              accountOnboardingHtml = window.renderOnboardingBootstrapConflictCardHtmlClient(obCtx.conflict);
            } else if (obCtx.deviceRegistered === true && !obCtx.hasLiveAppKey) {
              accountOnboardingHtml = '<div class="tp-acc-card">' +
                '<div class="tp-acc-card-head">' +
                  '<div class="tp-acc-card-title">Warte auf Freigabe im Setup Studio</div>' +
                  '<p class="tp-acc-card-desc">Dieses Gerät ist registriert und wartet auf die Schlüssel-Freigabe.</p>' +
                '</div>' +
                '<div class="tp-onboard-wait-progress" role="progressbar" aria-label="Warte auf Freigabe im Setup Studio"><div class="tp-onboard-wait-progress-bar"></div></div>' +
                '<div class="tp-acc-quick-grid">' +
                  '<button type="button" class="btn green ui-inline" onclick="checkDeviceOnboardingAdminGrantClient({silent:false})">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Jetzt prüfen</span></button>' +
                  '<button type="button" class="btn ui-inline" onclick="openOnboardingMyDevicesClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Geräte</span></button>' +
                '</div>' +
              '</div>';
            } else {
              const hasSavedPskInAccount = Boolean(obCtx.krState && obCtx.krState.hasUserPsk);
              const isVipOrInviteContext = Boolean(
                u.isVip || u.isAdmin || u.isV1Session || hasSavedPskInAccount ||
                (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
                (typeof getPendingK3MagicInviteClient === "function" && getPendingK3MagicInviteClient())
              );
              if (obCtx.activeDeviceCount === 0) {
                if (isVipOrInviteContext) {
                  accountOnboardingHtml = '<div class="tp-acc-card">' +
                    '<div class="tp-acc-card-head">' +
                      '<div class="tp-acc-card-title">Zugang einrichten · Schritt 1 von 2</div>' +
                      '<p class="tp-acc-card-desc">' + (hasSavedPskInAccount
                        ? 'Einladungs-Schlüssel liegt lokal bereit — jetzt mit 1 Klick aktivieren.'
                        : 'Füge deinen Zugangscode bzw. Einladungslink ein oder kopple per 6-stelligem Code.') + '</p>' +
                    '</div>' +
                    '<div class="tp-acc-quick-grid">' +
                      (hasSavedPskInAccount
                        ? '<button type="button" class="btn green ui-inline" onclick="closeAccountModalClient(false);retryDeviceOnboardingBootstrapClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Jetzt aktivieren</span></button>'
                        : '<button type="button" class="btn green ui-inline" onclick="switchToOnboardingOption2InviteClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Code eingeben</span></button>') +
                      '<button type="button" class="btn ui-inline" onclick="switchToOnboardingOption1CodeClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Per Code koppeln</span></button>' +
                    '</div>' +
                  '</div>';
                }
              } else if (obCtx.activeDeviceCount > 0 || isVipOrInviteContext) {
                accountOnboardingHtml = '<div class="tp-acc-card">' +
                  '<div class="tp-acc-card-head">' +
                    '<div class="tp-acc-card-title">Film-Schlüssel fehlt auf diesem Gerät</div>' +
                    '<p class="tp-acc-card-desc">Übertrage deinen Schlüssel direkt von deinem Hauptgerät.</p>' +
                  '</div>' +
                  '<div class="tp-acc-quick-grid">' +
                    '<button type="button" class="btn blue ui-inline" onclick="switchToOnboardingOption1CodeClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Per Code koppeln</span></button>' +
                    '<button type="button" class="btn ui-inline" onclick="openOnboardingMyDevicesClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Meine Geräte</span></button>' +
                  '</div>' +
                '</div>';
              }
            }
          }

          const roleParts = [];
          if (u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip())) roleParts.push("VIP");
          if (u.isAdmin) roleParts.push("Admin");
          if (u.totpEnabled) roleParts.push("2FA aktiv");
          const roleLine = roleParts.length ? roleParts.join(" · ") : "Angemeldet";

          bodyHtml += '<div class="tp-acc-profile-bar">' +
            '<div class="tp-acc-profile-id">' +
              '<span class="tp-acc-avatar" aria-hidden="true">' + uiIcoClient("check", "ui-ico-sm") + '</span>' +
              '<div class="tp-acc-profile-text">' +
                '<div class="tp-acc-profile-name">' + (u.tgUsername ? ('@' + esc(u.tgUsername)) : (u.customUsername ? esc(u.customUsername) : (u.telegramId ? ('ID ' + esc(u.telegramId)) : 'TelePort-Konto'))) + '</div>' +
                '<div class="tp-acc-profile-meta">' + esc(roleLine) + '</div>' +
              '</div>' +
            '</div>' +
            '<button type="button" class="btn danger ui-inline tp-acc-logout-btn" onclick="logoutWebSession()">' + uiIcoClient("logout", "ui-ico-xs") + '<span>Abmelden</span></button>' +
          '</div>';

          bodyHtml += '<div id="tpAccountLinkErrorMount">' + (typeof renderTeleportAccountLinkErrorBannerHtmlClient === "function" ? renderTeleportAccountLinkErrorBannerHtmlClient() : '') + '</div>';

          bodyHtml += accountOnboardingHtml;

          const kr = typeof window !== "undefined" ? window.TelePortKeyring : null;
          const accSysSt = typeof getTeleportSystemStatusClient === "function" ? getTeleportSystemStatusClient() : null;
          const hasFilmKey = Boolean(
            (kr && typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey()) ||
            (accSysSt && accSysSt.keyReady)
          );
          const isLeafAccDevice = Boolean(
            kr && (
              (typeof kr.isLeafDevice === "function" && kr.isLeafDevice()) ||
              (typeof kr.hasUserPrivateKey === "function" && kr.hasUserPrivateKey() && typeof kr.hasUserPsk === "function" && !kr.hasUserPsk())
            )
          );
          const accCanApproveOtherDevice = Boolean(
            !isTvDev &&
            hasFilmKey &&
            !isLeafAccDevice
          );
          const canShowVipAccountTools = Boolean(
            u.isVip ||
            u.isAdmin ||
            u.isV1Session ||
            hasFilmKey ||
            (obCtx && (obCtx.activeDeviceCount > 0 || (obCtx.krState && obCtx.krState.hasUserPsk) || obCtx.deviceRegistered === true)) ||
            (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
            (typeof hasLocalLiveAppKeyClient === "function" && hasLocalLiveAppKeyClient()) ||
            (typeof getPendingK3MagicInviteClient === "function" && getPendingK3MagicInviteClient())
          );
          if (canShowVipAccountTools) {
            bodyHtml += '<div class="tp-acc-quick-grid">' +
              (accCanApproveOtherDevice
                ? '<button type="button" class="btn green ui-inline" onclick="openTeleportV1FromAccountModalClient(\\'pair_phone\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>Zweitgerät / TV koppeln</span></button>'
                : '<button type="button" class="btn green ui-inline" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>' + (isTvDev ? 'Kopplungs-Code' : 'Dieses Gerät koppeln') + '</span></button>') +
              '<button type="button" class="btn ui-inline" onclick="openTeleportV1FromAccountModalClient(\\'devices\\')">' + uiIcoClient("shield", "ui-ico-sm") + '<span>Meine Geräte</span></button>' +
            '</div>';
          }

          // Einheitlicher Bereich: Zugangsdaten (Username & Passwort) + 2FA (nur Telegram-Konten) in einem Drawer
          const isTelegramFreeBr = Boolean(u.isV1Session && !u.telegramId);
          const needsCurrentPwForChange = Boolean(u.hasPasswordAccount && (isTelegramFreeBr || !state.hasInitData));
          if (isTelegramFreeBr && hasFilmKey) {
            bodyHtml += '<div class="tp-acc-card" style="padding:10px 12px;border-color:rgba(56,189,248,0.28);background:rgba(14,165,233,0.08)">' +
              '<p class="tp-acc-card-desc" style="margin:0;color:#bae6fd;line-height:1.45"><strong>Hinweis:</strong> Stöbern, Merkliste &amp; Sync funktionieren ohne Telegram. Zum direkten Abspielen von Videos brauchst du später Telegram (oder einen Haushalts-Host im WLAN).</p>' +
            '</div>';
          }
          bodyHtml += '<details id="tpAccSecDrawer" class="tp-acc-drawer" ontoggle="onToggleAccountDrawerClient(\\'sec\\',this)"' + (isSecOpen ? ' open' : '') + '>' +
            '<summary class="tp-acc-drawer-summary">' +
              '<span class="ui-inline">' + uiIcoClient("lock", "ui-ico-sm") + '<span>' + (isTelegramFreeBr ? 'Passwort-Login (Zero-Knowledge)' : 'Passwort-Login &amp; 2FA') + '</span></span>' +
              '<span class="tp-acc-drawer-summary-meta">' +
                '<span>' + (u.totpEnabled ? '2FA aktiv' : (u.hasPasswordAccount ? 'Aktiv' : 'Einrichten')) + '</span>' +
                '<span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span>' +
              '</span>' +
            '</summary>' +
            '<div class="tp-acc-drawer-body">' +
              '<div class="tp-acc-field-group">' +
                '<div class="tp-acc-card-title" style="font-size:13px">' + (u.hasPasswordAccount ? 'Username &amp; Passwort ändern' : 'Passwort-Zugang einrichten') + '</div>' +
                ((isTelegramFreeBr && isLeafAccDevice) ? (
                  '<p class="tp-acc-card-desc" style="color:#fde68a;line-height:1.45">Dieses Gerät ist nur zum Abspielen eingerichtet. Zum Einrichten oder Ändern des Passwort-Zugangs öffne TelePort bitte auf deinem Hauptgerät.</p>'
                ) : (
                  '<p class="tp-acc-card-desc">' + (isTelegramFreeBr
                    ? 'Verschlüsselt deine Film-Schlüssel lokal im Browser — Passwort und Schlüssel verlassen dein Gerät nie im Klartext.'
                    : 'Für direkten Login im Browser oder am TV ohne Telegram auf dem Zweitgerät.') + '</p>' +
                  '<input id="setAccUsernameInp" class="tma-input tp-acc-input" autocomplete="username" value="' + esc(u.customUsername || u.tgUsername || '') + '" placeholder="Username (3–32 Zeichen)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const p=document.getElementById(\\'setAccCurrentPasswordInp\\')||document.getElementById(\\'setAccPasswordInp\\');if(p&&!p.value){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(p,false);p.focus();}else submitSaveAccountCredentials(document.getElementById(\\'saveAccCredsBtn\\'));}" />' +
                  (needsCurrentPwForChange
                    ? '<div class="tp-acc-pwd-row">' +
                        '<input id="setAccCurrentPasswordInp" class="tma-input tp-acc-input" type="password" autocomplete="current-password" placeholder="Aktuelles Passwort (zur Bestätigung)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const p=document.getElementById(\\'setAccPasswordInp\\');if(p&&!p.value){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(p,false);p.focus();}else submitSaveAccountCredentials(document.getElementById(\\'saveAccCredsBtn\\'));}" />' +
                        '<button type="button" class="btn tp-acc-eye-btn" aria-pressed="false" aria-label="Passwort ein-/ausblenden" onclick="togglePasswordVisibilityClient(\\'setAccCurrentPasswordInp\\',this)" title="Passwort ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
                      '</div>'
                    : '') +
                  '<div class="tp-acc-pwd-row">' +
                    '<input id="setAccPasswordInp" class="tma-input tp-acc-input" type="password" autocomplete="new-password" placeholder="Neues Passwort (mind. 6 Zeichen)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();submitSaveAccountCredentials(document.getElementById(\\'saveAccCredsBtn\\'));}" />' +
                    '<button type="button" class="btn tp-acc-eye-btn" aria-pressed="false" aria-label="Passwort ein-/ausblenden" onclick="togglePasswordVisibilityClient(\\'setAccPasswordInp\\',this)" title="Passwort ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
                  '</div>' +
                  '<button type="button" id="saveAccCredsBtn" class="btn blue ui-inline tp-acc-primary-cta" onclick="submitSaveAccountCredentials(this)">' + uiIcoClient("save", "ui-ico-sm") + '<span>Zugangsdaten speichern</span></button>' +
                  '<div id="setAccFeedback" class="tp-acc-feedback" style="color:#fbbf24"></div>'
                )) +
              '</div>' +
              (isTelegramFreeBr ? '' : (
                '<div class="tp-acc-divider"></div>' +
                '<div class="tp-acc-field-group">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
                    '<span class="tp-acc-card-title" style="font-size:13px">Zwei-Faktor-Schutz (2FA)</span>' +
                    '<span class="tp-acc-card-desc" style="color:' + (u.totpEnabled ? '#34d399' : 'var(--muted)') + ';font-weight:700">' + (u.totpEnabled ? 'Aktiv' : 'Optional') + '</span>' +
                  '</div>' +
                  '<p class="tp-acc-card-desc">Zusätzlicher 6-stelliger Code per Authenticator-App.</p>' +
                  (u.totpEnabled ? (
                    '<div class="tp-acc-pwd-row">' +
                      '<input id="disable2faCodeInp" class="tma-input tp-acc-input" autocomplete="one-time-code" placeholder="6-stelliger 2FA-Code" maxlength="6" inputmode="numeric" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();disable2faProtection(document.getElementById(\\'disable2faBtn\\'));}" />' +
                      '<button type="button" id="disable2faBtn" class="btn danger ui-inline" style="min-height:42px;flex-shrink:0" onclick="disable2faProtection(this)">' + uiIcoClient("unlock", "ui-ico-xs") + '<span>Aus</span></button>' +
                    '</div>'
                  ) : (
                    '<div>' +
                      '<button type="button" id="start2faSetupBtn" class="btn ui-inline tp-acc-alt-row" style="justify-content:center" onclick="start2faQrSetup(this)">' + uiIcoClient("phone", "ui-ico-sm") + '<span>2FA per QR-Code einrichten</span></button>' +
                      '<div id="totpSetupMount" style="margin-top:8px"></div>' +
                    '</div>'
                  )) +
                  '<div id="totpFeedback" class="tp-acc-feedback" style="color:#fbbf24"></div>' +
                '</div>'
              )) +
            '</div>' +
          '</details>';

          // Freunde einladen (Bürgschafts-System, Zero-Knowledge — strikt nur für VIP/Admin/V1)
          if (canShowVipAccountTools) {
            bodyHtml += '<details id="tpAccRefDrawer" class="tp-acc-drawer" ontoggle="onToggleAccountDrawerClient(\\'ref\\',this)"' + (isRefOpen ? ' open' : '') + '>' +
              '<summary class="tp-acc-drawer-summary">' +
                '<span class="ui-inline">' + uiIcoClient("user", "ui-ico-sm") + '<span>Freunde einladen (Bürgschaft)</span></span>' +
                '<span class="tp-acc-drawer-summary-meta">' +
                  '<span id="tpAccRefMeta">Status</span>' +
                  '<span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span>' +
                '</span>' +
              '</summary>' +
              '<div class="tp-acc-drawer-body">' +
                '<div id="tpAccRefMount">' + (isRefOpen ? '<div class="tp-acc-card-desc">Lade Einladungs-Status…</div>' : '') + '</div>' +
              '</div>' +
            '</details>';
          }

          // Erweitert: Geräte-Kopplung, Telegram Client-API, TMDB & Admin ohne verschachtelten zweiten Drawer
          bodyHtml += '<details id="tpAccAdvDrawer" class="tp-acc-drawer" ontoggle="onToggleAccountDrawerClient(\\'adv\\',this)"' + (isAdvOpen ? ' open' : '') + '>' +
            '<summary class="tp-acc-drawer-summary">' +
              '<span class="ui-inline">' + uiIcoClient("settings", "ui-ico-sm") + '<span>' + (canShowVipAccountTools ? 'Erweitert &amp; API' : 'Erweitert') + '</span></span>' +
              '<span class="tp-acc-drawer-summary-meta"><span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span></span>' +
            '</summary>' +
            '<div class="tp-acc-drawer-body">' +
              ((canShowVipAccountTools && !isTvDev) ? '<button type="button" class="btn ui-inline tp-acc-alt-row" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("phone", "ui-ico-sm") + '<span>Dieses Gerät per Code koppeln</span></button>' : '') +
              (u.isAdmin ? '<button type="button" class="btn amber ui-inline tp-acc-alt-row" onclick="closeAccountModalClient(false);loadAdminPanelView()">' + uiIcoClient("crown", "ui-ico-sm") + '<span>Admin-Werkzeuge öffnen</span></button>' : '') +
              (canShowVipAccountTools ? ('<div id="tpTgApiCredsMountAccount">' + (isAdvOpen && typeof renderTgApiCredentialsCardHtmlClient === "function" ? renderTgApiCredentialsCardHtmlClient("account") : '') + '</div>') : '') +
              '<div id="tpLocalTmdbFallbackMountAccount">' + (isAdvOpen && typeof renderLocalTmdbFallbackCardHtmlClient === "function" ? renderLocalTmdbFallbackCardHtmlClient("account") : '') + '</div>' +
            '</div>' +
          '</details>';

          // Datenschutz, Offline-Katalog, TMDB-Sync & Verschlüsselter Telegram-Sync-Post (Safe DOM Mount)
          const isPrivacyOpen = Boolean(state.accountPrivacySyncOpen);
          bodyHtml += '<details id="tpAccPrivacySyncDrawer" class="tp-acc-drawer" ontoggle="state.accountPrivacySyncOpen=this.open;if(this.open&&typeof mountAccountPrivacySyncPanelClient===\\'function\\')mountAccountPrivacySyncPanelClient();"' + (isPrivacyOpen ? ' open' : '') + '>' +
            '<summary class="tp-acc-drawer-summary">' +
              '<span class="ui-inline">' + uiIcoClient("shield", "ui-ico-sm") + '<span>Datenschutz, Offline &amp; Sync</span></span>' +
              '<span class="tp-acc-drawer-summary-meta"><span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span></span>' +
            '</summary>' +
            '<div class="tp-acc-drawer-body">' +
              '<div id="tpAccPrivacySyncMount"></div>' +
            '</div>' +
          '</details>';

          bodyHtml += helpResetDrawerHtml;
        } else {
          const hasLiveTmaInitForLogin = Boolean(typeof extractClientTelegramInitData === "function" && extractClientTelegramInitData());

          // Saubere 2-Wege-Auswahl oben: Schnell-Login vs. Passwort (Login & Erstellen vereint)
          bodyHtml += '<div class="tp-acc-seg" role="tablist" aria-label="Anmeldeart">' +
            '<button type="button" role="tab" aria-selected="' + (activeTab === "telegram" ? "true" : "false") + '" class="tp-acc-seg-btn' + (activeTab === "telegram" ? ' is-active' : '') + '" onclick="switchLoginModalTabClient(\\'telegram\\')">' + uiIcoClient(isTvDev ? "tv" : "phone", "ui-ico-xs") + '<span>' + (isTvDev ? 'TV-Code &amp; Bot' : 'Schnell-Login') + '</span></button>' +
            '<button type="button" role="tab" aria-selected="' + (activeTab === "password" ? "true" : "false") + '" class="tp-acc-seg-btn' + (activeTab === "password" ? ' is-active' : '') + '" onclick="switchLoginModalTabClient(\\'password\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>Passwort</span></button>' +
          '</div>';

          if (activeTab === "telegram") {
            // Genau EINE fokussierte Hauptaktion passend zum Gerät
            if (hasLiveTmaInitForLogin) {
              bodyHtml += '<div class="tp-acc-card">' +
                '<div class="tp-acc-card-head">' +
                  '<div class="tp-acc-card-title">Direkt mit Telegram anmelden</div>' +
                  '<p class="tp-acc-card-desc">Nutzt deine aktive Telegram-Sitzung ohne Passwort.</p>' +
                '</div>' +
                '<button type="button" id="tmaDirectLoginBtn" class="btn green ui-inline tp-acc-primary-cta" onclick="loginWithTelegramMiniAppClient(this)">' + uiIcoClient("user", "ui-ico-sm") + '<span>Mit Telegram anmelden</span></button>' +
              '</div>';
            } else if (isTvDev) {
              bodyHtml += '<div class="tp-acc-card">' +
                '<div class="tp-acc-card-head">' +
                  '<div class="tp-acc-card-title">Fernseher mit 6-Ziffern-Code verbinden</div>' +
                  '<p class="tp-acc-card-desc">Zeigt einen 6-stelligen Verbindungscode &amp; 3 Sicherheitssymbole zur direkten Freigabe — ohne Passwort.</p>' +
                '</div>' +
                '<button type="button" class="btn green ui-inline tp-acc-primary-cta" onclick="openK3DirectOnboardingFromAccountClient(\\'live\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>6-stelligen Code anzeigen</span></button>' +
              '</div>';
            } else {
              bodyHtml += '<div class="tp-acc-card">' +
                '<div class="tp-acc-card-head">' +
                  '<div class="tp-acc-card-title">Schnell-Start im Browser</div>' +
                  '<p class="tp-acc-card-desc">Verbinde dieses Gerät per 6-Ziffern-Code oder löse deinen Einladungslink direkt ein — ohne Telegram-Login.</p>' +
                '</div>' +
                '<div class="tp-acc-quick-grid">' +
                  '<button type="button" class="btn green ui-inline tp-acc-primary-cta" onclick="openK3DirectOnboardingFromAccountClient(\\'live\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>6-Ziffern-Code</span></button>' +
                  '<button type="button" class="btn blue ui-inline tp-acc-primary-cta" onclick="openK3DirectOnboardingFromAccountClient(\\'code\\')">' + uiIcoClient("key", "ui-ico-sm") + '<span>Einladung / Code</span></button>' +
                '</div>' +
              '</div>';
            }

            // Alle sekundären Wege ruhig und geordnet in EINEM aufklappbaren Drawer
            let altRowsHtml = "";
            altRowsHtml += '<button type="button" id="botCodeLoginBtn" class="btn ui-inline tp-acc-alt-row" onclick="startBotCodeLoginChallengeClient(this)">' + uiIcoClient("phone", "ui-ico-sm") + '<span>Per 6-stelligem Telegram-Bot-Code anmelden</span></button>' +
              '<div id="botCodeChallengeBox"></div>';
            if (!isTvDev) {
              altRowsHtml += '<button type="button" class="btn ui-inline tp-acc-alt-row" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>Zweitgerät per 8-stelligem Code koppeln (Alt)</span></button>' +
                '<button type="button" class="btn ui-inline tp-acc-alt-row" onclick="openTeleportV1FromAccountModalClient(\\'recovery\\')">' + uiIcoClient("key", "ui-ico-sm") + '<span>Recovery-Backup importieren</span></button>';
            } else {
              altRowsHtml += '<button type="button" class="btn ui-inline tp-acc-alt-row" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '<span>Mit Smartphone-QR / 8-stelligem Code koppeln</span></button>' +
                '<button type="button" class="btn ui-inline tp-acc-alt-row" onclick="openTeleportV1FromAccountModalClient(\\'devices\\')">' + uiIcoClient("shield", "ui-ico-sm") + '<span>Meine Geräte &amp; Schlüssel</span></button>';
            }
            if (!isTvDev && !isNativeApk) {
              altRowsHtml += '<div class="tp-acc-divider"></div>' +
                '<div style="display:flex;flex-direction:column;gap:4px">' +
                  '<span class="tp-acc-card-desc" style="font-weight:700">Browser-Login über Telegram Widget</span>' +
                  '<div id="tgLoginWidgetContainer" style="min-height:32px;display:flex;align-items:center;gap:8px;flex-wrap:wrap"></div>' +
                '</div>';
            }
            altRowsHtml += '<div id="tpTgApiCredsMountLogin">' + (typeof renderTgApiCredentialsCardHtmlClient === "function" ? renderTgApiCredentialsCardHtmlClient("login") : '') + '</div>';

            bodyHtml += '<details id="tpAccAltDrawer" class="tp-acc-drawer" ontoggle="onToggleAccountDrawerClient(\\'alt\\',this)"' + (isAltOpen ? ' open' : '') + '>' +
              '<summary class="tp-acc-drawer-summary">' +
                '<span class="ui-inline">' + uiIcoClient("key", "ui-ico-sm") + '<span>Weitere Anmeldewege &amp; Backup</span></span>' +
                '<span class="tp-acc-drawer-summary-meta"><span class="tp-acc-drawer-chevron" aria-hidden="true">▾</span></span>' +
              '</summary>' +
              '<div class="tp-acc-drawer-body">' + altRowsHtml + '</div>' +
            '</details>';

            bodyHtml += '<div id="loginModalFeedback" class="tp-acc-feedback"></div>';
          } else {
            // Einheitliches Passwort-Formular: Login + Account-Erstellung in EINEM kompakten Feld-Block!
            const isCreateMode = passMode === "create" && canCreateOrUpdateAccount;
            const submitFnCall = isCreateMode
              ? "submitSaveAccountCredentials(document.getElementById(\\'submitWebLoginBtn\\'))"
              : "submitWebLogin(document.getElementById(\\'submitWebLoginBtn\\'))";
            const prefillUser = isCreateMode ? esc(u.customUsername || u.tgUsername || "") : "";

            bodyHtml += '<div class="tp-acc-card">' +
              (canCreateOrUpdateAccount ? (
                '<div class="tp-acc-subseg" role="tablist" aria-label="Passwort-Aktion">' +
                  '<button type="button" class="tp-acc-seg-btn' + (!isCreateMode ? ' is-active' : '') + '" onclick="switchAccountPasswordModeClient(\\'login\\')">Einloggen</button>' +
                  '<button type="button" class="tp-acc-seg-btn' + (isCreateMode ? ' is-active' : '') + '" onclick="switchAccountPasswordModeClient(\\'create\\')">Zugang anlegen</button>' +
                '</div>'
              ) : (
                '<div class="tp-acc-card-head">' +
                  '<div class="tp-acc-card-title">Mit Username &amp; Passwort einloggen</div>' +
                  '<p class="tp-acc-card-desc">Noch keinen Web-Zugang? Melde dich zuerst per Schnell-Login an und lege ihn dort an.</p>' +
                '</div>'
              )) +
              (isCreateMode ? '<p class="tp-acc-card-desc">Richte Username &amp; Passwort für den direkten Login im Browser oder am Smart-TV ein.</p>' : '') +
              '<div class="tp-acc-field-group">' +
                '<input id="loginUsernameInp" class="tma-input tp-acc-input" autocomplete="username" value="' + prefillUser + '" placeholder="' + (isCreateMode ? 'Gewünschter Username (3–32 Zeichen)' : 'Username') + '" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const p=document.getElementById(\\'loginPasswordInp\\');if(p&&!p.value){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(p,false);p.focus();}else ' + submitFnCall + ';}" />' +
                '<div class="tp-acc-pwd-row">' +
                  '<input id="loginPasswordInp" class="tma-input tp-acc-input" type="password" autocomplete="' + (isCreateMode ? 'new-password' : 'current-password') + '" placeholder="' + (isCreateMode ? 'Neues Passwort (mind. 6 Zeichen)' : 'Passwort') + '" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();' + submitFnCall + ';}" />' +
                  '<button type="button" class="btn tp-acc-eye-btn" aria-pressed="false" aria-label="Passwort ein-/ausblenden" onclick="togglePasswordVisibilityClient(\\'loginPasswordInp\\',this)" title="Passwort ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
                '</div>' +
                '<div id="login2faWrap" style="display:none;flex-direction:column;gap:6px;padding:9px 10px;border-radius:9px;background:rgba(91,70,245,0.14);border:1px solid rgba(91,70,245,0.36)">' +
                  '<div class="ui-inline" style="font-size:11.5px;font-weight:700;color:#c4b5fd">' + uiIcoClient("shield", "ui-ico-xs") + '<span>6-stelligen 2FA-Code eingeben</span></div>' +
                  '<input id="loginTotpInp" class="tma-input tp-acc-input" autocomplete="one-time-code" placeholder="123456" maxlength="6" inputmode="numeric" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();submitWebLogin();}" style="border-color:rgba(167,139,250,0.5);letter-spacing:3px;font-weight:800;text-align:center" />' +
                '</div>' +
                '<button type="button" id="submitWebLoginBtn" class="btn ' + (isCreateMode ? 'blue' : 'green') + ' ui-inline tp-acc-primary-cta" onclick="' + submitFnCall + '">' + uiIcoClient(isCreateMode ? "save" : "key", "ui-ico-sm") + '<span>' + (isCreateMode ? 'Zugang speichern' : 'Einloggen') + '</span></button>' +
                '<div id="loginModalFeedback" class="tp-acc-feedback"></div>' +
              '</div>' +
            '</div>';
          }

          bodyHtml += helpResetDrawerHtml;
        }

        bodyHtml += '</div>';

        tpMountSafeTemplateClient(m, '<div class="tp-overlay-backdrop" style="z-index:250" role="dialog" aria-modal="true" aria-label="Konto und Anmeldung" onclick="if(event.target===this)closeAccountModalClient(true)">' +
          '<div class="tp-overlay-card tp-acc-modal">' +
            '<div class="tp-overlay-header">' +
              '<h2 class="tp-overlay-title ui-inline" style="margin:0">' + uiIcoClient("user", "ui-ico") + '<span>Konto &amp; Anmeldung</span></h2>' +
              '<button type="button" id="accountModalCloseBtn" class="btn close-slate tp-close-btn" title="Schließen (Esc)" aria-label="Schließen" onclick="closeAccountModalClient(true)">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
            bodyHtml +
          '</div>' +
        '</div>');
        const accCardEl = m.querySelector(".tp-acc-modal");
        if (accCardEl && !accCardEl.dataset.tpArrowBound) {
          accCardEl.dataset.tpArrowBound = "1";
          accCardEl.addEventListener("keydown", (ev) => {
            if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
            const focusables = Array.from(
              accCardEl.querySelectorAll("summary, button:not(:disabled), input:not(:disabled):not([type='hidden'])")
            ).filter((el) => {
              if (!el || el.offsetParent === null) return false;
              const det = el.closest("details");
              if (det && !det.open && el.tagName !== "SUMMARY") return false;
              return true;
            });
            if (focusables.length === 0) return;
            const idx = focusables.indexOf(document.activeElement);
            const nextIdx = idx < 0
              ? (ev.key === "ArrowDown" ? 0 : focusables.length - 1)
              : (ev.key === "ArrowDown" ? Math.min(focusables.length - 1, idx + 1) : Math.max(0, idx - 1));
            if (nextIdx === idx) return;
            ev.preventDefault();
            ev.stopPropagation();
            const nextEl = focusables[nextIdx];
            if (typeof jumpSpatialFocus === "function") {
              try { jumpSpatialFocus(nextEl, false); } catch (_jf) {}
            }
            try { nextEl.focus({ preventScroll: false }); } catch (_f) {}
          });
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (state.accountPrivacySyncOpen && typeof mountAccountPrivacySyncPanelClient === "function") {
          void mountAccountPrivacySyncPanelClient();
        }

        const hasKeyringSessionForModal = Boolean(
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.getSessionToken === "function" &&
          String(window.TelePortKeyring.getSessionToken() || "").trim()
        );
        if (
          typeof refreshServerTgApiConfigStatusClient === "function" &&
          (isAuth || (state && state.hasInitData) || hasKeyringSessionForModal)
        ) {
          refreshServerTgApiConfigStatusClient(false);
        }
        if (
          isAuth &&
          isHelpOpen &&
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.listMyDevices === "function" &&
          typeof window.TelePortKeyring.getActiveDeviceCountOnServer === "function" &&
          window.TelePortKeyring.getActiveDeviceCountOnServer() === null
        ) {
          window.TelePortKeyring.listMyDevices()
            .then(() => {
              if (typeof refreshAccountStatusDiagnosisMountClient === "function") {
                refreshAccountStatusDiagnosisMountClient();
              }
            })
            .catch(() => {});
        }
        if (!isAuth && activeTab === "telegram" && isAltOpen && !isTvDev && !isNativeApk) {
          setTimeout(mountTelegramLoginWidgetClient, 40);
        } else if (!isAuth && activeTab === "password") {
          setTimeout(() => {
            const uInp = document.getElementById("loginUsernameInp");
            if (uInp) {
              const isTvModeNow = Boolean(
                isTvDev ||
                (document.body && document.body.getAttribute("data-device") === "tv") ||
                (typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient())
              );
              if (shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(uInp, false);
              }
              if (!isTvModeNow) {
                uInp.focus();
              }
            }
          }, 40);
        }
        const pendingAccountFocusSel = window._tpAccountModalPendingFocusSel || "";
        window._tpAccountModalPendingFocusSel = "";
        if (pendingAccountFocusSel && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          setTimeout(() => {
            if (!m.querySelector("#accountModalCloseBtn") || !shouldUseAutoSpatialFocusClient()) return;
            const pendingTarget = m.querySelector(pendingAccountFocusSel);
            if (pendingTarget) jumpSpatialFocus(pendingTarget, true);
          }, 25);
        } else if (shouldUseAutoSpatialFocusClient() && (!alreadyAccountOpen || activeTab === "telegram")) {
          setTimeout(() => {
            if (!m.querySelector("#accountModalCloseBtn") || !shouldUseAutoSpatialFocusClient()) return;
            if (document.activeElement && m.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
            const targetBtn =
              m.querySelector(".tp-overlay-card .tp-acc-primary-cta") ||
              m.querySelector(".tp-overlay-card .btn.green") ||
              m.querySelector(".tp-overlay-card .btn.blue") ||
              m.querySelector("#accountModalCloseBtn");
            if (targetBtn && typeof jumpSpatialFocus === "function") jumpSpatialFocus(targetBtn, false);
          }, 35);
        }
      }

      function togglePasswordVisibilityClient(inputId, btnEl) {
        const inp = document.getElementById(inputId);
        if (!inp) return;
        const isPwd = inp.type === "password";
        inp.type = isPwd ? "text" : "password";
        if (btnEl) {
          const nextTitle = isPwd ? "Wieder verbergen" : "Passwort / Token anzeigen";
          btnEl.replaceChildren(tpUiIcoNodeClient(isPwd ? "eye_off" : "eye", "ui-ico-sm"));
          btnEl.title = nextTitle;
          btnEl.setAttribute("aria-label", nextTitle);
          btnEl.setAttribute("aria-pressed", isPwd ? "true" : "false");
        }
      }

      const TP_CUSTOM_TG_API_STORAGE_KEY = "tp_v1_custom_tg_api_credentials_v1";
      const TP_CUSTOM_TG_API_SECURE_STORAGE_KEY = "tp_v1_custom_tg_api_hash_enc_v2";
      const TP_EMERGENCY_VAULT_SEED_KEY = "tp_v1_emergency_vault_seed";
      const TP_MTPROTO_SESSION_API_ID_KEY = "tp_v1_mtproto_session_api_id";
      const TP_DELIVERY_BOT_PEER_CACHE_KEY = "tp_v1_delivery_bot_peer_cache";
      let _tpCustomTgApiMutationGen = 0;
      let _tpLegacyCustomTgApiMigrationPromise = null;
      window._tpServerTgApiConfigState = window._tpServerTgApiConfigState || {
        fetched: false,
        fetching: false,
        tg_api_configured: null,
        server_api_id: null
      };

      function hasNativeTgApiBridgeClient() {
        return Boolean(
          window.TelePortNative &&
          typeof window.TelePortNative.getTgApiCredentialStatus === "function" &&
          typeof window.TelePortNative.setCustomTgApiCredentials === "function" &&
          typeof window.TelePortNative.clearCustomTgApiCredentials === "function"
        );
      }

      function validateTgApiCredsClient(rawApiId, rawApiHash) {
        const cleanId = String(rawApiId == null ? "" : rawApiId).trim();
        const cleanHash = String(rawApiHash == null ? "" : rawApiHash).trim();
        const idValid = /^\\d{4,12}$/.test(cleanId);
        const hashValid = /^[a-fA-F0-9]{32}$/.test(cleanHash);
        const parsedId = idValid ? Number.parseInt(cleanId, 10) : 0;
        const valid = Boolean(idValid && Number.isSafeInteger(parsedId) && parsedId > 0 && hashValid);
        let error = "";
        if (!cleanId && !cleanHash) {
          error = "Bitte API-ID (4–12 Ziffern) und API-Hash (32 Hex-Zeichen) eingeben.";
        } else if (!idValid || !Number.isSafeInteger(parsedId) || parsedId <= 0) {
          error = "API-ID muss aus 4 bis 12 Ziffern bestehen.";
        } else if (!hashValid) {
          error = "API-Hash muss exakt 32 Hex-Zeichen (0–9, a–f) enthalten.";
        }
        return {
          valid,
          idValid,
          hashValid,
          cleanId,
          cleanHash,
          parsedId,
          error
        };
      }

      function maskTgApiHashClient(hash) {
        const s = String(hash || "").trim();
        if (s.length < 10) return "";
        return s.slice(0, 4) + "••••••••••••••••••••••••" + s.slice(-4);
      }

      function isTgBotApi90SecureStorageAvailableClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
          if (!liveTg || !liveTg.SecureStorage || typeof liveTg.isVersionAtLeast !== "function") return false;
          return Boolean(liveTg.isVersionAtLeast("9.0"));
        } catch (_e) {
          return false;
        }
      }

      function runTgStorageOpWithTimeoutClient(executor, fallback) {
        return new Promise((resolve) => {
          let settled = false;
          const finish = function(val) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(val);
          };
          const timer = setTimeout(function() { finish(fallback); }, 2500);
          try {
            executor(finish);
          } catch (_e) {
            finish(fallback);
          }
        });
      }

      async function tgSecureStorageSetClient(key, value) {
        if (!isTgBotApi90SecureStorageAvailableClient()) return false;
        try {
          const ss = window.Telegram.WebApp.SecureStorage;
          return await runTgStorageOpWithTimeoutClient(function(done) {
            ss.setItem(key, value, function(err) { done(!err); });
          }, false);
        } catch (_e) {
          return false;
        }
      }

      async function tgSecureStorageGetClient(key) {
        if (!isTgBotApi90SecureStorageAvailableClient()) return "";
        try {
          const ss = window.Telegram.WebApp.SecureStorage;
          return await runTgStorageOpWithTimeoutClient(function(done) {
            ss.getItem(key, function(err, val) {
              if (err || typeof val !== "string") done("");
              else done(val);
            });
          }, "");
        } catch (_e) {
          return "";
        }
      }

      async function tgSecureStorageRemoveClient(key) {
        if (!isTgBotApi90SecureStorageAvailableClient()) return;
        try {
          const ss = window.Telegram.WebApp.SecureStorage;
          await runTgStorageOpWithTimeoutClient(function(done) {
            ss.removeItem(key, function() { done(); });
          }, undefined);
        } catch (_e) {}
      }

      function isTgBotApi90DeviceStorageAvailableClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
          if (!liveTg || !liveTg.DeviceStorage) return false;
          if (typeof liveTg.isVersionAtLeast === "function") {
            return Boolean(liveTg.isVersionAtLeast("9.0"));
          }
          return typeof liveTg.DeviceStorage.getItem === "function" && typeof liveTg.DeviceStorage.setItem === "function";
        } catch (_e) {
          return false;
        }
      }

      async function tgDeviceStorageSetClient(key, value) {
        if (!isTgBotApi90DeviceStorageAvailableClient()) return false;
        try {
          const ds = window.Telegram.WebApp.DeviceStorage;
          return await runTgStorageOpWithTimeoutClient(function(done) {
            ds.setItem(key, value, function(err) { done(!err); });
          }, false);
        } catch (_e) {
          return false;
        }
      }

      async function tgDeviceStorageGetClient(key) {
        if (!isTgBotApi90DeviceStorageAvailableClient()) return "";
        try {
          const ds = window.Telegram.WebApp.DeviceStorage;
          return await runTgStorageOpWithTimeoutClient(function(done) {
            ds.getItem(key, function(err, val) {
              if (err || typeof val !== "string") done("");
              else done(val);
            });
          }, "");
        } catch (_e) {
          return "";
        }
      }

      async function tgDeviceStorageRemoveClient(key) {
        if (!isTgBotApi90DeviceStorageAvailableClient()) return;
        try {
          const ds = window.Telegram.WebApp.DeviceStorage;
          await runTgStorageOpWithTimeoutClient(function(done) {
            ds.removeItem(key, function() { done(); });
          }, undefined);
        } catch (_e) {}
      }

      const TP_DEVICE_WRAP_KEY_IDB_NAME = "teleport_v1_device_wrap_keys";
      const TP_DEVICE_WRAP_KEY_IDB_STORE = "keys";
      const TP_DEVICE_WRAP_KEY_IDB_SLOT = "byo_wrap_v1";
      let _tpDeviceWrapKeyIdbPromiseClient = null;
      let _tpCachedNonExtractableWrapKeyClient = null;

      function openDeviceWrapKeyIdbClient() {
        if (typeof indexedDB === "undefined") return Promise.resolve(null);
        if (_tpDeviceWrapKeyIdbPromiseClient) return _tpDeviceWrapKeyIdbPromiseClient;
        _tpDeviceWrapKeyIdbPromiseClient = new Promise(function(resolve) {
          try {
            const req = indexedDB.open(TP_DEVICE_WRAP_KEY_IDB_NAME, 1);
            req.onupgradeneeded = function() {
              const db = req.result;
              if (!db.objectStoreNames.contains(TP_DEVICE_WRAP_KEY_IDB_STORE)) {
                db.createObjectStore(TP_DEVICE_WRAP_KEY_IDB_STORE);
              }
            };
            req.onsuccess = function() { resolve(req.result); };
            req.onerror = function() {
              _tpDeviceWrapKeyIdbPromiseClient = null;
              resolve(null);
            };
          } catch (_e) {
            _tpDeviceWrapKeyIdbPromiseClient = null;
            resolve(null);
          }
        });
        return _tpDeviceWrapKeyIdbPromiseClient;
      }

      async function getOrCreateNonExtractableWrapKeyClient() {
        if (_tpCachedNonExtractableWrapKeyClient) return _tpCachedNonExtractableWrapKeyClient;
        if (typeof crypto === "undefined" || !crypto.subtle) return null;
        const db = await openDeviceWrapKeyIdbClient();
        if (!db) return null;
        const existing = await new Promise(function(resolve) {
          try {
            const tx = db.transaction(TP_DEVICE_WRAP_KEY_IDB_STORE, "readonly");
            const store = tx.objectStore(TP_DEVICE_WRAP_KEY_IDB_STORE);
            const req = store.get(TP_DEVICE_WRAP_KEY_IDB_SLOT);
            req.onsuccess = function() {
              const val = req.result;
              if (val && typeof val === "object" && "type" in val && "algorithm" in val) {
                resolve(val);
                return;
              }
              resolve(null);
            };
            req.onerror = function() { resolve(null); };
          } catch (_e) {
            resolve(null);
          }
        });
        if (existing) {
          _tpCachedNonExtractableWrapKeyClient = existing;
          return existing;
        }
        try {
          const freshKey = await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"]
          );
          const stored = await new Promise(function(resolve) {
            try {
              const tx = db.transaction(TP_DEVICE_WRAP_KEY_IDB_STORE, "readwrite");
              const store = tx.objectStore(TP_DEVICE_WRAP_KEY_IDB_STORE);
              store.put(freshKey, TP_DEVICE_WRAP_KEY_IDB_SLOT);
              tx.oncomplete = function() { resolve(true); };
              tx.onerror = function() { resolve(false); };
            } catch (_e) {
              resolve(false);
            }
          });
          if (!stored) return null;
          _tpCachedNonExtractableWrapKeyClient = freshKey;
          return freshKey;
        } catch (_e) {
          return null;
        }
      }

      async function resolveLocalVaultAesKeyClient() {
        if (typeof crypto === "undefined" || !crypto.subtle) return null;
        const idbKey = await getOrCreateNonExtractableWrapKeyClient();
        if (!idbKey) return null;
        return { key: idbKey, keyMode: "idb_non_extractable" };
      }

      function cleanupLegacyVaultSeedIfSafeClient() {
        try {
          localStorage.removeItem(TP_EMERGENCY_VAULT_SEED_KEY);
        } catch (_e) {}
      }

      let _tpPendingTmdbRequestToken = "";
      let _tpPendingTmdbApproveUrl = "";

      function formatCatalogSourceBadgeLabelClient(src) {
        switch (String(src || "")) {
          case "local_up_to_date":
            return "Lokal aktuell · 0 D1-Abfragen";
          case "r2_snapshot":
            return "R2-Snapshot · 0 D1-Abfragen";
          case "kv_snapshot":
            return "KV-Snapshot · 0 D1-Abfragen";
          case "static_snapshot":
            return "Statischer Snapshot · 0 D1-Abfragen";
          case "d1_delta":
            return "D1-Delta-Sync";
          case "offline_local":
            return "Offline-Katalog (Lokal)";
          case "native_sqlite":
            return "Lokale App-Datenbank";
          default:
            return "Lokal bereit";
        }
      }

      function formatShortSyncTimeClient(ts) {
        const n = Number(ts || 0);
        if (!Number.isFinite(n) || n <= 0) return "noch nie";
        try {
          return new Date(n).toLocaleString("de-DE", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit"
          });
        } catch (_e) {
          return "aktiv";
        }
      }

      async function mountAccountPrivacySyncPanelClient() {
        const mount = document.getElementById("tpAccPrivacySyncMount");
        if (!mount) return;
        const cat = window.TelePortCatalog;
        while (mount.firstChild) mount.removeChild(mount.firstChild);

        const mk = (tag, cls, text) => {
          const el = document.createElement(tag);
          if (cls) el.className = cls;
          if (text !== undefined && text !== null) el.textContent = String(text);
          return el;
        };

        if (!cat || typeof cat.getServerStateSyncOptOut !== "function") {
          mount.appendChild(mk("p", "tp-acc-card-desc", "Lokale Sync-Engine wird initialisiert…"));
          return;
        }

        const rootWrap = mk("div", "tp-priv-stack");

        // 1. Katalog-Quelle & 0-D1 Status
        const sourceCard = mk("div", "tp-acc-card tp-priv-card");
        const sourceRow = mk("div", "tp-priv-row");
        sourceRow.appendChild(mk("span", "tp-acc-card-title", "Katalog-Quelle"));
        const srcKind = typeof cat.getLastCatalogSource === "function" ? cat.getLastCatalogSource() : "local_up_to_date";
        const srcBadge = mk("span", "tp-priv-badge", formatCatalogSourceBadgeLabelClient(srcKind));
        sourceRow.appendChild(srcBadge);
        sourceCard.appendChild(sourceRow);
        sourceCard.appendChild(
          mk("p", "tp-acc-card-desc", "Ist der lokale Katalog aktuell, prüft TelePort nur kurz die Version und liest alle Titel direkt offline ohne D1-Last.")
        );
        rootWrap.appendChild(sourceCard);

        // 2. Server-Datenschutz (Opt-Out + Server-Daten löschen)
        const serverCard = mk("div", "tp-acc-card tp-priv-card");
        serverCard.appendChild(mk("div", "tp-acc-card-title", "Server-Datenschutz (Verlauf & Merkliste)"));
        serverCard.appendChild(
          mk("p", "tp-acc-card-desc", "Verlauf und Merkliste werden immer zuerst lokal auf deinem Gerät gespeichert. Du kannst den Server-Sync komplett abschalten (Opt-Out).")
        );

        const optLabel = mk("label", "tp-priv-check-row");
        const optChk = document.createElement("input");
        optChk.type = "checkbox";
        optChk.id = "tpPrivServerSyncToggle";
        optChk.checked = !cat.getServerStateSyncOptOut();
        const optText = mk("span", "tp-priv-check-label", "Verlauf & Merkliste zusätzlich auf TelePort-Server synchronisieren");
        optLabel.appendChild(optChk);
        optLabel.appendChild(optText);
        serverCard.appendChild(optLabel);

        const serverFb = mk("div", "tp-priv-feedback", "");
        serverCard.appendChild(serverFb);

        optChk.addEventListener("change", async () => {
          optChk.disabled = true;
          try {
            const optOutNow = !optChk.checked;
            await cat.setServerStateSyncOptOut(optOutNow);
            serverFb.textContent = optOutNow
              ? "Server-Opt-Out aktiv: Verlauf & Merkliste bleiben rein lokal (keine Server-Speicherung)."
              : "Server-Sync aktiviert: Änderungen werden wieder verschlüsselt synchronisiert.";
            serverFb.className = "tp-priv-feedback is-ok";
          } catch (err) {
            serverFb.textContent = "Fehler beim Speichern: " + String(err && err.message ? err.message : err);
            serverFb.className = "tp-priv-feedback is-err";
          } finally {
            optChk.disabled = false;
          }
        });

        const purgeBtn = mk("button", "btn red tp-priv-btn", "Alle persönlichen Daten vom Server löschen");
        purgeBtn.type = "button";
        const purgeConfirmBox = mk("div", "tp-priv-confirm-box");
        purgeConfirmBox.hidden = true;
        purgeConfirmBox.appendChild(
          mk("p", "tp-acc-card-desc", "Löscht deinen Verlauf und deine Merkliste unwiderruflich aus der TelePort-Server-Datenbank und aktiviert automatisch den Server-Opt-Out. Deine lokalen Daten bleiben auf diesem Gerät erhalten.")
        );
        const purgeConfirmActions = mk("div", "tp-priv-actions");
        const purgeYesBtn = mk("button", "btn red tp-priv-btn", "Endgültig vom Server löschen");
        purgeYesBtn.type = "button";
        const purgeCancelBtn = mk("button", "btn tp-priv-btn", "Abbrechen");
        purgeCancelBtn.type = "button";
        purgeConfirmActions.appendChild(purgeYesBtn);
        purgeConfirmActions.appendChild(purgeCancelBtn);
        purgeConfirmBox.appendChild(purgeConfirmActions);

        purgeBtn.addEventListener("click", () => {
          purgeConfirmBox.hidden = !purgeConfirmBox.hidden;
        });
        purgeCancelBtn.addEventListener("click", () => {
          purgeConfirmBox.hidden = true;
        });
        purgeYesBtn.addEventListener("click", async () => {
          purgeYesBtn.disabled = true;
          purgeCancelBtn.disabled = true;
          serverFb.textContent = "Lösche Server-Daten…";
          serverFb.className = "tp-priv-feedback";
          try {
            const res = await cat.purgeServerUserState(true);
            if (!res || !res.ok) {
              serverFb.textContent = "Löschen fehlgeschlagen: " + String((res && res.error) || "Unbekannter Fehler");
              serverFb.className = "tp-priv-feedback is-err";
            } else {
              optChk.checked = false;
              purgeConfirmBox.hidden = true;
              const counts = res.deleted_counts || {};
              const wpDel = Number(counts.watch_progress || 0);
              const wlDel = Number(counts.watchlist || 0);
              serverFb.textContent = "Server-Daten gelöscht (" + wpDel + " Verlauf, " + wlDel + " Merkliste). Server-Opt-Out ist jetzt aktiv.";
              serverFb.className = "tp-priv-feedback is-ok";
            }
          } catch (err) {
            serverFb.textContent = "Fehler beim Löschen: " + String(err && err.message ? err.message : err);
            serverFb.className = "tp-priv-feedback is-err";
          } finally {
            purgeYesBtn.disabled = false;
            purgeCancelBtn.disabled = false;
          }
        });

        serverCard.appendChild(purgeBtn);
        serverCard.appendChild(purgeConfirmBox);
        rootWrap.appendChild(serverCard);

        // 3. Bidirektionaler TMDB-Sync (Merkliste + Gesehen)
        const tmdbCard = mk("div", "tp-acc-card tp-priv-card");
        tmdbCard.appendChild(mk("div", "tp-acc-card-title", "Bidirektionaler TMDB-Sync (Merkliste & Gesehen)"));
        tmdbCard.appendChild(
          mk("p", "tp-acc-card-desc", "Synchronisiert Merkliste und gesehene Titel direkt mit deinem TMDB-Konto — auch bei aktivem Server-Opt-Out. Deine TMDB-Session wird verschlüsselt nur lokal gespeichert.")
        );
        const tmdbFb = mk("div", "tp-priv-feedback", "");
        let tmdbCfg = null;
        try {
          tmdbCfg = await cat.getTmdbSyncConfig();
        } catch (_te) {
          tmdbCfg = null;
        }

        if (tmdbCfg && tmdbCfg.session_id) {
          const tmdbMeta = mk(
            "div",
            "tp-priv-meta-line",
            "Verbunden: " + (tmdbCfg.username ? "@" + tmdbCfg.username : "TMDB #" + String(tmdbCfg.account_id || "")) +
            " · Letzter Sync: " + formatShortSyncTimeClient(tmdbCfg.last_sync_at)
          );
          tmdbCard.appendChild(tmdbMeta);

          const tmdbBtns = mk("div", "tp-priv-actions");
          const syncNowBtn = mk("button", "btn blue tp-priv-btn", "Jetzt bidirektional syncen");
          syncNowBtn.type = "button";
          const disconnectBtn = mk("button", "btn tp-priv-btn", "Trennen");
          disconnectBtn.type = "button";

          syncNowBtn.addEventListener("click", async () => {
            syncNowBtn.disabled = true;
            tmdbFb.textContent = "Synchronisiere Merkliste & Gesehen mit TMDB…";
            tmdbFb.className = "tp-priv-feedback";
            try {
              const r = await cat.syncWithTmdbBidirectional("default");
              if (!r || !r.ok) {
                tmdbFb.textContent = "TMDB-Sync fehlgeschlagen: " + String((r && r.error) || "Fehler");
                tmdbFb.className = "tp-priv-feedback is-err";
              } else {
                tmdbFb.textContent = "TMDB-Sync fertig: +" + r.pulledWatchlist + " Merkliste / +" + r.pulledWatched + " Gesehen geholt · " + r.pushedWatchlist + " / " + r.pushedWatched + " gesendet.";
                tmdbFb.className = "tp-priv-feedback is-ok";
                if (typeof syncRightMenuBadgesClient === "function") {
                  try { syncRightMenuBadgesClient(); } catch (_be) {}
                }
                if (typeof mountContinueWatchingRowClient === "function") {
                  try { mountContinueWatchingRowClient(); } catch (_ce) {}
                }
              }
            } catch (err) {
              tmdbFb.textContent = "TMDB-Fehler: " + String(err && err.message ? err.message : err);
              tmdbFb.className = "tp-priv-feedback is-err";
            } finally {
              syncNowBtn.disabled = false;
            }
          });

          disconnectBtn.addEventListener("click", async () => {
            disconnectBtn.disabled = true;
            try {
              await cat.disconnectTmdbSync();
              _tpPendingTmdbRequestToken = "";
              _tpPendingTmdbApproveUrl = "";
              await mountAccountPrivacySyncPanelClient();
            } finally {
              disconnectBtn.disabled = false;
            }
          });

          tmdbBtns.appendChild(syncNowBtn);
          tmdbBtns.appendChild(disconnectBtn);
          tmdbCard.appendChild(tmdbBtns);
        } else {
          const tmdbBtns = mk("div", "tp-priv-actions");
          const startBtn = mk("button", "btn blue tp-priv-btn", "Mit TMDB verbinden");
          startBtn.type = "button";
          tmdbBtns.appendChild(startBtn);
          tmdbCard.appendChild(tmdbBtns);

          const approveWrap = mk("div", "tp-priv-approve-box");
          approveWrap.hidden = !_tpPendingTmdbRequestToken;
          const approveLink = mk("a", "btn green tp-priv-btn", "1. Auf TMDB freigeben");
          approveLink.target = "_blank";
          approveLink.rel = "noopener noreferrer";
          if (_tpPendingTmdbApproveUrl && _tpPendingTmdbApproveUrl.indexOf("https://www.themoviedb.org/") === 0) {
            approveLink.href = _tpPendingTmdbApproveUrl;
          }
          const confirmBtn = mk("button", "btn blue tp-priv-btn", "2. Verbindung bestätigen");
          confirmBtn.type = "button";
          approveWrap.appendChild(approveLink);
          approveWrap.appendChild(confirmBtn);
          tmdbCard.appendChild(approveWrap);

          startBtn.addEventListener("click", async () => {
            startBtn.disabled = true;
            tmdbFb.textContent = "Fordere TMDB-Freigabe-Token an…";
            tmdbFb.className = "tp-priv-feedback";
            try {
              const r = await cat.startTmdbAuth();
              if (!r || !r.ok || !r.request_token || !r.approve_url || r.approve_url.indexOf("https://www.themoviedb.org/") !== 0) {
                tmdbFb.textContent = "TMDB-Start fehlgeschlagen: " + String((r && r.error) || "Unbekannter Fehler");
                tmdbFb.className = "tp-priv-feedback is-err";
              } else {
                _tpPendingTmdbRequestToken = r.request_token;
                _tpPendingTmdbApproveUrl = r.approve_url;
                approveLink.href = r.approve_url;
                approveWrap.hidden = false;
                tmdbFb.textContent = "Öffne zuerst den TMDB-Link, erlaube den Zugriff und klicke danach auf „Verbindung bestätigen“.";
                tmdbFb.className = "tp-priv-feedback is-ok";
              }
            } catch (err) {
              tmdbFb.textContent = "TMDB-Fehler: " + String(err && err.message ? err.message : err);
              tmdbFb.className = "tp-priv-feedback is-err";
            } finally {
              startBtn.disabled = false;
            }
          });

          confirmBtn.addEventListener("click", async () => {
            if (!_tpPendingTmdbRequestToken) return;
            confirmBtn.disabled = true;
            tmdbFb.textContent = "Bestätige TMDB-Sitzung…";
            tmdbFb.className = "tp-priv-feedback";
            try {
              const r = await cat.completeTmdbAuth(_tpPendingTmdbRequestToken);
              if (!r || !r.ok) {
                tmdbFb.textContent = "Bestätigung fehlgeschlagen: " + String((r && r.error) || "Bitte erst auf TMDB freigeben");
                tmdbFb.className = "tp-priv-feedback is-err";
              } else {
                _tpPendingTmdbRequestToken = "";
                _tpPendingTmdbApproveUrl = "";
                await mountAccountPrivacySyncPanelClient();
              }
            } catch (err) {
              tmdbFb.textContent = "TMDB-Fehler: " + String(err && err.message ? err.message : err);
              tmdbFb.className = "tp-priv-feedback is-err";
            } finally {
              confirmBtn.disabled = false;
            }
          });
        }
        tmdbCard.appendChild(tmdbFb);
        rootWrap.appendChild(tmdbCard);

        // 4. Verschlüsselter, editierbarer Telegram-Sync-Post
        const tgCard = mk("div", "tp-acc-card tp-priv-card");
        tgCard.appendChild(mk("div", "tp-acc-card-title", "Verschlüsselter Telegram-Sync-Post"));
        tgCard.appendChild(
          mk("p", "tp-acc-card-desc", "Speichert Merkliste & Verlauf verschlüsselt in einem einzelnen Telegram-Post, der bei jeder Änderung automatisch editiert wird — komplett ohne D1-Datenbank.")
        );

        let tgCfg = null;
        try {
          tgCfg = await cat.getTelegramSyncPostConfig();
        } catch (_tge) {
          tgCfg = null;
        }
        const defaultUserTgId = (state && state.authUser && state.authUser.telegramId) ? String(state.authUser.telegramId) : "";
        let curMode = (tgCfg && tgCfg.mode === "custom_chat") ? "custom_chat" : "bot_chat";

        const modeRow = mk("div", "tp-priv-radio-group");
        const mkRadio = (val, labelTxt) => {
          const lab = mk("label", "tp-priv-radio-item");
          const inp = document.createElement("input");
          inp.type = "radio";
          inp.name = "tpTgSyncPostMode";
          inp.value = val;
          inp.checked = curMode === val;
          lab.appendChild(inp);
          lab.appendChild(mk("span", "", labelTxt));
          return { lab, inp };
        };
        const rBot = mkRadio("bot_chat", "1:1-Bot-Chat (verschlüsselt)");
        const rCustom = mkRadio("custom_chat", "Privater Kanal / Gruppe (verschlüsselt)");
        modeRow.appendChild(rBot.lab);
        modeRow.appendChild(rCustom.lab);
        tgCard.appendChild(modeRow);

        const warnBox = mk(
          "div",
          "tp-priv-warn-banner",
          "Warnung (1:1-Bot-Chat): Bei einer Sperrung des Bots oder deines Telegram-Kontos können gespeicherte Daten im Bot-Chat verloren gehen. Ein eigener privater Kanal oder eine private Gruppe (Bot als Admin hinzufügen) ist ausfallsicherer. Beide Optionen werden lokal Ende-zu-Ende verschlüsselt."
        );
        warnBox.hidden = curMode !== "bot_chat";
        tgCard.appendChild(warnBox);

        const chatInp = document.createElement("input");
        chatInp.type = "text";
        chatInp.id = "tpTgSyncChatIdInp";
        chatInp.className = "tma-input tp-acc-input";
        chatInp.inputMode = "numeric";
        chatInp.value = (tgCfg && tgCfg.target_chat_id) ? tgCfg.target_chat_id : (curMode === "bot_chat" ? defaultUserTgId : "");
        const syncChatInpUi = () => {
          warnBox.hidden = curMode !== "bot_chat";
          chatInp.placeholder = curMode === "bot_chat"
            ? "Deine Telegram-User-ID (z. B. 123456789)"
            : "Private Kanal-/Gruppen-ID (z. B. -1001234567890)";
          if (curMode === "bot_chat" && !chatInp.value.trim() && defaultUserTgId) {
            chatInp.value = defaultUserTgId;
          }
        };
        syncChatInpUi();
        rBot.inp.addEventListener("change", () => {
          if (rBot.inp.checked) {
            curMode = "bot_chat";
            syncChatInpUi();
          }
        });
        rCustom.inp.addEventListener("change", () => {
          if (rCustom.inp.checked) {
            curMode = "custom_chat";
            syncChatInpUi();
          }
        });
        tgCard.appendChild(chatInp);

        const autoLabel = mk("label", "tp-priv-check-row");
        const autoChk = document.createElement("input");
        autoChk.type = "checkbox";
        autoChk.checked = Boolean(tgCfg && tgCfg.enabled);
        autoLabel.appendChild(autoChk);
        autoLabel.appendChild(mk("span", "tp-priv-check-label", "Automatisch bei jeder Änderung im selben Post aktualisieren"));
        tgCard.appendChild(autoLabel);
        autoChk.addEventListener("change", async () => {
          const targetId = chatInp.value.trim();
          if (!targetId) return;
          try {
            tgCfg = await cat.saveTelegramSyncPostConfig({
              enabled: autoChk.checked,
              mode: curMode,
              target_chat_id: targetId,
              message_id: Number((tgCfg && tgCfg.message_id) || 0),
              rev: Number((tgCfg && tgCfg.rev) || 0),
              last_sync_at: Number((tgCfg && tgCfg.last_sync_at) || 0),
              format: (tgCfg && tgCfg.format) || "text"
            });
          } catch (_ae) {}
        });

        if (tgCfg && (tgCfg.message_id || tgCfg.last_sync_at)) {
          const fmtLabel = tgCfg.format === "document" ? ".bin-Dokument" : "Text-Post";
          tgCard.appendChild(
            mk(
              "div",
              "tp-priv-meta-line",
              "Post #" + String(tgCfg.message_id || 0) + " (" + fmtLabel + ", Rev " + String(tgCfg.rev || 0) + ") · " + formatShortSyncTimeClient(tgCfg.last_sync_at)
            )
          );
        }

        const tgFb = mk("div", "tp-priv-feedback", "");
        const tgActions = mk("div", "tp-priv-actions");
        const testBtn = mk("button", "btn tp-priv-btn", "Verbindung testen");
        testBtn.type = "button";
        const savePushBtn = mk("button", "btn green tp-priv-btn", "Speichern & Jetzt syncen");
        savePushBtn.type = "button";
        const restoreBtn = mk("button", "btn blue tp-priv-btn", "Aus Telegram wiederherstellen");
        restoreBtn.type = "button";
        tgActions.appendChild(testBtn);
        tgActions.appendChild(savePushBtn);
        tgActions.appendChild(restoreBtn);
        tgCard.appendChild(tgActions);
        tgCard.appendChild(tgFb);

        testBtn.addEventListener("click", async () => {
          const targetId = chatInp.value.trim();
          if (!targetId) {
            tgFb.textContent = "Bitte zuerst eine Telegram-ID oder Kanal-ID (-100…) eingeben.";
            tgFb.className = "tp-priv-feedback is-err";
            return;
          }
          testBtn.disabled = true;
          tgFb.textContent = "Prüfe Erreichbarkeit…";
          tgFb.className = "tp-priv-feedback";
          try {
            const r = await cat.testTelegramSyncPost(curMode, targetId);
            if (!r || !r.ok) {
              tgFb.textContent = "Test fehlgeschlagen: " + String((r && r.error) || "Bot hat keinen Zugriff");
              tgFb.className = "tp-priv-feedback is-err";
            } else {
              tgFb.textContent = "Erreichbar (" + String(r.chat_type || "chat") + ")" + (r.has_pinned_sync_post ? " · Vorhandener Sync-Post gefunden!" : ".");
              tgFb.className = "tp-priv-feedback is-ok";
            }
          } catch (err) {
            tgFb.textContent = "Fehler: " + String(err && err.message ? err.message : err);
            tgFb.className = "tp-priv-feedback is-err";
          } finally {
            testBtn.disabled = false;
          }
        });

        savePushBtn.addEventListener("click", async () => {
          const targetId = chatInp.value.trim();
          if (!targetId) {
            tgFb.textContent = "Bitte zuerst eine Ziel-ID eingeben.";
            tgFb.className = "tp-priv-feedback is-err";
            return;
          }
          savePushBtn.disabled = true;
          tgFb.textContent = "Verschlüssele & aktualisiere Telegram-Post…";
          tgFb.className = "tp-priv-feedback";
          try {
            const changedTarget = !tgCfg || tgCfg.target_chat_id !== targetId || tgCfg.mode !== curMode;
            await cat.saveTelegramSyncPostConfig({
              enabled: true,
              mode: curMode,
              target_chat_id: targetId,
              message_id: changedTarget ? 0 : Number((tgCfg && tgCfg.message_id) || 0),
              rev: changedTarget ? 0 : Number((tgCfg && tgCfg.rev) || 0),
              last_sync_at: Number((tgCfg && tgCfg.last_sync_at) || 0),
              format: (tgCfg && tgCfg.format) || "text"
            });
            autoChk.checked = true;
            const r = await cat.pushTelegramSyncPostNow("default");
            if (!r || !r.ok) {
              tgFb.textContent = "Sync fehlgeschlagen: " + String((r && r.error) || "Fehler");
              tgFb.className = "tp-priv-feedback is-err";
            } else {
              tgFb.textContent = (r.edited ? "Post #" + r.message_id + " verschlüsselt aktualisiert." : "Neuer verschlüsselter Post #" + r.message_id + " erstellt & angepinnt.");
              tgFb.className = "tp-priv-feedback is-ok";
              tgCfg = await cat.getTelegramSyncPostConfig();
            }
          } catch (err) {
            tgFb.textContent = "Fehler: " + String(err && err.message ? err.message : err);
            tgFb.className = "tp-priv-feedback is-err";
          } finally {
            savePushBtn.disabled = false;
          }
        });

        restoreBtn.addEventListener("click", async () => {
          const targetId = chatInp.value.trim();
          if (!targetId) {
            tgFb.textContent = "Bitte zuerst die Ziel-ID eingeben.";
            tgFb.className = "tp-priv-feedback is-err";
            return;
          }
          restoreBtn.disabled = true;
          tgFb.textContent = "Lade & entschlüssele angepinnten Sync-Post…";
          tgFb.className = "tp-priv-feedback";
          try {
            await cat.saveTelegramSyncPostConfig({
              enabled: autoChk.checked,
              mode: curMode,
              target_chat_id: targetId,
              message_id: Number((tgCfg && tgCfg.message_id) || 0),
              rev: Number((tgCfg && tgCfg.rev) || 0),
              last_sync_at: Number((tgCfg && tgCfg.last_sync_at) || 0),
              format: (tgCfg && tgCfg.format) || "text"
            });
            const r = await cat.restoreFromTelegramSyncPost("default");
            if (!r || !r.ok) {
              tgFb.textContent = "Wiederherstellen fehlgeschlagen: " + String((r && r.error) || "Kein Sync-Post gefunden");
              tgFb.className = "tp-priv-feedback is-err";
            } else {
              tgFb.textContent = "Wiederhergestellt: " + r.watchlistRestored + " Merkliste & " + r.progressRestored + " Verlauf-Einträge.";
              tgFb.className = "tp-priv-feedback is-ok";
              if (typeof syncRightMenuBadgesClient === "function") {
                try { syncRightMenuBadgesClient(); } catch (_be2) {}
              }
              if (typeof mountContinueWatchingRowClient === "function") {
                try { mountContinueWatchingRowClient(); } catch (_ce2) {}
              }
            }
          } catch (err) {
            tgFb.textContent = "Fehler: " + String(err && err.message ? err.message : err);
            tgFb.className = "tp-priv-feedback is-err";
          } finally {
            restoreBtn.disabled = false;
          }
        });

        rootWrap.appendChild(tgCard);
        mount.appendChild(rootWrap);

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }
      window.mountAccountPrivacySyncPanelClient = mountAccountPrivacySyncPanelClient;

