      async function confirm2faSetupEnable(btnEl) {
        if (authActionInFlight) return;
        const inp = document.getElementById("verifyTotpSetupInp");
        const fb = document.getElementById("totpFeedback");
        const targetBtn = btnEl || document.getElementById("confirm2faEnableBtn");
        const code = (inp ? inp.value : "").trim();
        if (!/^\\d{6}$/.test(code)) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Bitte einen gültigen 6-stelligen Zahlencode eingeben."; }
          return;
        }
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(targetBtn, true, "Wird gesendet…");
        }
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Prüfe TOTP-Code..."; }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/2fa", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "enable", code })
          });
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Ungültiger Code."); }
            return;
          }
          state.authUser = r.user;
          if (sessionToken && r.user && typeof window.saveCachedAuthUserSnapshot === "function") {
            window.saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(state.hasInitData));
          }
          updateSyncBadge();
          openAccountModal();
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          authActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(targetBtn, false);
          }
        }
      }

      async function disable2faProtection(btnEl) {
        if (authActionInFlight) return;
        const inp = document.getElementById("disable2faCodeInp");
        const fb = document.getElementById("totpFeedback");
        const targetBtn = btnEl || document.getElementById("disable2faBtn");
        const code = (inp ? inp.value : "").trim();
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(targetBtn, true, "Wird gesendet…");
        }
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Deaktiviere 2FA..."; }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/2fa", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "disable", code })
          });
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Konnte 2FA nicht deaktivieren."); }
            return;
          }
          state.authUser = r.user;
          if (sessionToken && r.user && typeof window.saveCachedAuthUserSnapshot === "function") {
            window.saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(state.hasInitData));
          }
          updateSyncBadge();
          openAccountModal();
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          authActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(targetBtn, false);
          }
        }
      }

      async function submitWebLogin(btnEl) {
        if (authActionInFlight) return;
        const uInp = document.getElementById("loginUsernameInp");
        const pInp = document.getElementById("loginPasswordInp");
        const tInp = document.getElementById("loginTotpInp");
        const tWrap = document.getElementById("login2faWrap");
        const fb = document.getElementById("loginModalFeedback");
        const targetBtn = btnEl || document.getElementById("submitWebLoginBtn");
        const username = (uInp ? uInp.value : "").trim();
        const password = pInp ? pInp.value : "";
        const totpCode = (tInp ? tInp.value : "").trim();
        if (!username || !password) {
          if (fb) fb.textContent = "⚠️ Bitte Username und Passwort eingeben.";
          return;
        }
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(targetBtn, true, "Wird gesendet…");
        }
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Prüfe Zugangsdaten..."; }
        let preparedZk = null;
        try {
          let r = null;
          let isZkFlow = false;
          if (!totpCode && window.TelePortKeyring && typeof window.TelePortKeyring.prepareZeroKnowledgePasswordLogin === "function") {
            let loginParams = null;
            try {
              loginParams = await apiFetchJson(API_BASE + "/auth/login-params", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username })
              });
            } catch (_lpErr) {
              if (fb) {
                fb.style.color = "#f87171";
                fb.textContent = "❌ Login-Prüfung fehlgeschlagen (Netzwerk/Server). Bitte kurz warten und erneut versuchen.";
              }
              return;
            }
            if (!loginParams || !loginParams.ok) {
              if (fb) {
                fb.style.color = "#f87171";
                fb.textContent = "❌ " + ((loginParams && loginParams.error) || "Anmeldeparameter konnten nicht geladen werden.");
              }
              return;
            }
            if (loginParams.accountType === "br" && loginParams.kdfSaltB64u) {
              isZkFlow = true;
              if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Leite Zero-Knowledge-Beweis lokal ab..."; }
              preparedZk = await window.TelePortKeyring.prepareZeroKnowledgePasswordLogin(
                username,
                password,
                loginParams.kdfSaltB64u
              );
              r = await apiFetchJson(API_BASE + "/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  username,
                  authProofB64u: preparedZk.authProofB64u,
                  ...preparedZk.deviceBundle
                })
              });
            }
          }
          if (!isZkFlow) {
            r = await apiFetchJson(API_BASE + "/auth/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ username, password, totpCode })
            });
          }
          if (r && r.requires2fa) {
            if (tWrap) tWrap.style.display = "flex";
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            if (tInp) {
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(tInp, false);
              }
              try { tInp.focus({ preventScroll: true }); } catch (_e) {}
            }
            if (fb) {
              fb.style.color = r.error ? "#f87171" : "#c4b5fd";
              fb.textContent = r.error ? ("❌ " + r.error) : "🛡️ Passwort korrekt! Bitte jetzt deinen 6-stelligen 2FA-Code eingeben.";
            }
            return;
          }
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Login fehlgeschlagen."); }
            return;
          }
          if (isZkFlow && preparedZk) {
            if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Entschlüssele deinen Film-Schlüssel-Tresor lokal..."; }
            await preparedZk.applyLoginResponse(r);
          }
          if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(false);
          if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
          sessionToken = r.sessionToken || r.v1SessionToken || "";
          if (typeof tpSafeLocalStorageSetClient === "function") {
            tpSafeLocalStorageSetClient("tma_session_token", sessionToken, { source: isZkFlow ? "zk_password_login" : "web_login_session" });
          } else {
            try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
          }
          if (typeof window.clearTelePortSessionExpiredClient === "function") {
            window.clearTelePortSessionExpiredClient();
          }
          if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
          if (state && state.authUser && state.authUser.isV1Session && !state.authUser.telegramId && r.user && r.user.telegramId) {
            window._tpPreLinkBrAuthUser = Object.assign({}, state.authUser);
          } else if (!window._tpAccountLinkErrorState) {
            window._tpPreLinkBrAuthUser = null;
          }
          state.isAuthenticated = true;
          state.authUser = r.user;
          chatId = r.user && r.user.telegramId ? String(r.user.telegramId) : ("v1:" + String(r.user_hash || "").slice(0, 12));
          clearClientMediaCaches();
          updateSyncBadge();
          closeAccountModalClient(false);
          if (isZkFlow) {
            window._tpStatusBannerDismissed = false;
            if (window.TelePortKeyring && typeof window.TelePortKeyring.refreshMyEnvelopes === "function") {
              window.TelePortKeyring.refreshMyEnvelopes({ force: true }).catch(() => {});
            }
            if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
              try { syncDeviceOnboardingAutoCheckClient(); } catch (_ac) {}
            }
            refreshTeleportStatusAmpelBannerClient();
            if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
              window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
            }
          } else if (sessionToken && window.TelePortKeyring && typeof window.TelePortKeyring.authenticateWebSession === "function") {
            window.TelePortKeyring.authenticateWebSession(sessionToken).then((v1Res) => {
              window._tpStatusBannerDismissed = false;
              if (v1Res && v1Res.ok && v1Res.bootstrapped_tag0) {
                showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
              }
              if (v1Res && v1Res.bootstrap_error_code) {
                if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                  window.notifyTelePortAccountLinkFailureClient(v1Res, "password_login");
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
                window.handleTelePortTofuSecurityErrorClient(v1Err, { context: "web_login" });
              }
            });
          }
          loadDiscover(state.type, state.genreId, state.mode, state.sort);
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          if (preparedZk && typeof preparedZk.dispose === "function") {
            try { preparedZk.dispose(); } catch (_de) {}
          }
          authActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(targetBtn, false);
          }
        }
      }

      async function submitSaveAccountCredentials(btnEl) {
        if (authActionInFlight) return;
        const uInp = document.getElementById("setAccUsernameInp") || document.getElementById("loginUsernameInp");
        const pInp = document.getElementById("setAccPasswordInp") || document.getElementById("loginPasswordInp");
        const curPInp = document.getElementById("setAccCurrentPasswordInp");
        const fb = document.getElementById("setAccFeedback") || document.getElementById("loginModalFeedback");
        const targetBtn = btnEl || document.getElementById("saveAccCredsBtn") || document.getElementById("submitWebLoginBtn");
        const customUsername = (uInp ? uInp.value : "").trim();
        const password = pInp ? pInp.value : "";
        const currentPassword = curPInp ? curPInp.value : "";
        if (!customUsername || password.length < 6) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Username (mind. 3 Zeichen) und Passwort (mind. 6 Zeichen) erforderlich."; }
          return;
        }
        const isBrV1Account = Boolean(state.authUser && state.authUser.isV1Session && !state.authUser.telegramId);
        const needsCurrentPw = Boolean(state.authUser && state.authUser.hasPasswordAccount && (isBrV1Account || !state.hasInitData));
        if (needsCurrentPw && !currentPassword) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Zum Ändern des Passworts bitte zuerst dein aktuelles Passwort eingeben."; }
          if (curPInp) { try { curPInp.focus(); } catch (_e) {} }
          return;
        }
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(targetBtn, true, "Wird gesendet…");
        }
        if (fb) {
          fb.style.color = "#fbbf24";
          fb.textContent = isBrV1Account
            ? "⏳ Verschlüssele Schlüssel lokal (Zero-Knowledge PBKDF2 + AES-256-GCM)..."
            : "⏳ Verschlüssele Passwort (PBKDF2-SHA256) & sichere Account...";
        }
        try {
          let payloadBody = needsCurrentPw
            ? { customUsername, password, currentPassword }
            : { customUsername, password };
          if (isBrV1Account) {
            if (!window.TelePortKeyring || typeof window.TelePortKeyring.exportZeroKnowledgePasswordBundle !== "function") {
              if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ Krypto-Modul ist nicht bereit. Bitte Seite neu laden."; }
              return;
            }
            let currentAuthProofB64u = "";
            if (needsCurrentPw) {
              if (!state.authUser || !state.authUser.customUsername || typeof window.TelePortKeyring.prepareZeroKnowledgePasswordLogin !== "function") {
                if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ Aktueller Benutzername fehlt. Bitte neu laden und erneut versuchen."; }
                return;
              }
              const curUserForProof = String(state.authUser.customUsername).trim();
              const curLp = await apiFetchJson(API_BASE + "/auth/login-params", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: curUserForProof })
              });
              if (!curLp || !curLp.ok || curLp.accountType !== "br" || !curLp.kdfSaltB64u) {
                if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ Aktuelle Anmeldeparameter konnten nicht geladen werden."; }
                return;
              }
              const curPrep = await window.TelePortKeyring.prepareZeroKnowledgePasswordLogin(
                curUserForProof,
                currentPassword,
                curLp.kdfSaltB64u
              );
              try {
                currentAuthProofB64u = curPrep.authProofB64u;
              } finally {
                if (curPrep && typeof curPrep.dispose === "function") {
                  try { curPrep.dispose(); } catch (_cd) {}
                }
              }
            }
            const zkBundle = await window.TelePortKeyring.exportZeroKnowledgePasswordBundle(customUsername, password);
            payloadBody = {
              customUsername,
              kdfSaltB64u: zkBundle.kdfSaltB64u,
              authProofB64u: zkBundle.authProofB64u,
              encryptedVaultEnvelopeB64u: zkBundle.encryptedVaultEnvelopeB64u,
              vaultKeyVersion: zkBundle.vaultKeyVersion,
              ...(currentAuthProofB64u ? { currentAuthProofB64u } : {})
            };
          }
          const r = await apiFetchJson(API_BASE + "/auth/set-account", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payloadBody)
          });
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Speichern fehlgeschlagen."); }
            return;
          }
          if (curPInp) curPInp.value = "";
          if (pInp) pInp.value = "";
          if (r.sessionToken) {
            sessionToken = r.sessionToken;
            if (typeof tpSafeLocalStorageSetClient === "function") {
              tpSafeLocalStorageSetClient("tma_session_token", sessionToken, { source: "save_account_session" });
            } else {
              try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
            }
          }
          state.authUser = r.user;
          if (sessionToken && r.user && typeof window.saveCachedAuthUserSnapshot === "function") {
            window.saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(state.hasInitData));
          }
          updateSyncBadge();
          if (fb) {
            fb.style.color = "#34d399";
            fb.textContent = isBrV1Account
              ? "✅ Zero-Knowledge-Zugang gespeichert! Du kannst dich jetzt auf neuen Geräten ohne Telegram als „" + customUsername + "“ einloggen."
              : "✅ Account erfolgreich abgesichert! Du kannst dich jetzt von überall (auch ohne Telegram initData) als „" + customUsername + "“ einloggen.";
          }
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          authActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(targetBtn, false);
          }
        }
      }

      function clearInMemoryClientAuthAndDiagnosticsState() {
        sessionToken = "";
        if (typeof rawInitData !== "undefined") rawInitData = "";
        if (typeof rawLaunchToken !== "undefined") rawLaunchToken = "";
        state.isAuthenticated = false;
        state.hasInitData = false;
        state.authUser = null;
        chatId = "guest";
        if (typeof savedKeysSet !== "undefined" && savedKeysSet && typeof savedKeysSet.clear === "function") savedKeysSet.clear();
        savedKeysHydratedChatId = "";
        settingsHydratedChatId = "";
        if (typeof stopBotCodePollClient === "function") {
          try { stopBotCodePollClient(); } catch (_e) {}
        }
        if (typeof stopDeviceOnboardingTimersClient === "function") {
          try { stopDeviceOnboardingTimersClient(); } catch (_e) {}
        }
        if (typeof window.stopAllTelePortLifecyclePollsClient === "function") {
          try { window.stopAllTelePortLifecyclePollsClient(); } catch (_e) {}
        }
        if (typeof dismissTelePortDeviceRevokedScreenClient === "function") {
          try { dismissTelePortDeviceRevokedScreenClient(); } catch (_e) {}
        }
        _tpDeviceOnboardingState.activeOption = "none";
        _tpDeviceOnboardingState.pairingState = null;
        _tpDeviceOnboardingState.pairingBusy = false;
        _tpDeviceOnboardingState.pairingError = "";
        _tpDeviceOnboardingState.pairCodeInputOpen = false;
        _tpDeviceOnboardingState.pairCodeBusy = false;
        _tpDeviceOnboardingState.pairCodeFeedback = "";
        _tpDeviceOnboardingState.pairCodeFeedbackKind = "";
        _tpDeviceOnboardingState.importOpen = false;
        _tpDeviceOnboardingState.importMsg = "";
        _tpDeviceOnboardingState.importKind = "";
        _tpDeviceOnboardingState.bootstrapConflict = null;
        _tpDeviceOnboardingState.moreOptionsOpen = false;
        _tpDeviceOnboardingState.waitMsg = "";
        _tpDeviceOnboardingState.waitLastCheckedAt = 0;
        _tpDeviceOnboardingState.waitAutoAttempts = 0;
        _tpDeviceOnboardingState.waitNextDelayMs = 5000;
        _tpDeviceOnboardingState.waitNextAt = 0;
        _tpDeviceOnboardingState.waitVisibleElapsedMs = 0;
        _tpDeviceOnboardingState.waitWindowStartedAt = 0;
        _tpDeviceOnboardingState.waitWindowExhausted = false;
        _tpDeviceOnboardingState.keyReceivedBannerUntil = 0;
        if (_tpDeviceOnboardingState.keyReceivedBannerTimer) {
          clearTimeout(_tpDeviceOnboardingState.keyReceivedBannerTimer);
          _tpDeviceOnboardingState.keyReceivedBannerTimer = null;
        }
        _tpDeviceOnboardingState.kcommitMismatchDiag = null;
        if (window._tpSessionExpiredState) {
          window._tpSessionExpiredState.expired = false;
          window._tpSessionExpiredState.dismissed = false;
          window._tpSessionExpiredState.reauthInFlight = false;
        }
        if (window._tpCatalogSyncResumeState) {
          window._tpCatalogSyncResumeState.interrupted = false;
          window._tpCatalogSyncResumeState.reason = "";
          window._tpCatalogSyncResumeState.dismissed = false;
        }
        if (window._tpDeviceRevokedState) {
          window._tpDeviceRevokedState.revoked = false;
          window._tpDeviceRevokedState.detail = "";
          window._tpDeviceRevokedState.at = 0;
        }
        if (window._tpKeyRotationState) {
          window._tpKeyRotationState.pendingVersion = 0;
          window._tpKeyRotationState.checking = false;
          window._tpKeyRotationState.rotatedVersion = 0;
          window._tpKeyRotationState.rotatedUntilMs = 0;
        }
        window._tpAccountLinkErrorState = null;
        window._tpPreLinkBrAuthUser = null;
        window._tpLastTofuDiagInfo = null;
        window._tpV1MovieSourcesCache = null;
        window.__lastResolvedTelePortV1Source = null;
        window._tpServerTgApiConfigState = {
          fetched: false,
          fetching: false,
          tg_api_configured: null,
          server_api_id: null,
          auth_required: false
        };
        if (window.TelePortVault && typeof window.TelePortVault.clearServerVaultConfigCache === "function") {
          try { window.TelePortVault.clearServerVaultConfigCache(); } catch (_e) {}
        }
        if (typeof window.invalidateTpDedupCacheClient === "function") {
          try { window.invalidateTpDedupCacheClient(""); } catch (_e) {}
        }
        if (typeof backupImportJob === "object" && backupImportJob && backupImportJob.running) {
          backupImportJob.running = false;
          backupImportJob.paused = true;
        }
        if (typeof window.resetTpV1ModalStateOnLogoutClient === "function") {
          try { window.resetTpV1ModalStateOnLogoutClient(); } catch (_e) {}
        }
        if (typeof window.invalidateClientWishlistCache === "function") window.invalidateClientWishlistCache();
        window._lastAdminOverviewCache = null;
        window._adminReportsCache = [];
        window._adminBackupPlaylistsByChatId = {};
        if (typeof stopFloatingImportStatusPolling === "function") stopFloatingImportStatusPolling();
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        if (typeof resetDeliveryPreferencesStateOnLogoutClient === "function") {
          try { resetDeliveryPreferencesStateOnLogoutClient(false); } catch (_e) {}
        } else if (state && state.settings && typeof state.settings === "object") {
          state.settings.deliveryConfig = null;
        }
        if (typeof resetHouseholdProfileStateClient === "function") {
          try { resetHouseholdProfileStateClient(); } catch (_e) {}
        } else if (typeof _tpHouseholdProfileState !== "undefined") {
          _tpHouseholdProfileState = null;
        }
        clearClientMediaCaches();
        window._tpPendingDeltaSyncBadgeState = { upserted: 0, deleted: 0 };
      }

      function logoutWebSession() {
        window._tpLastCreatedReferralUrl = "";
        if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(true);
        const logoutEpoch = typeof bumpClientAuthEpochClient === "function" ? bumpClientAuthEpochClient() : 0;
        if (typeof window.unregisterTvPresenceBeforeLogoutClient === "function") {
          try { window.unregisterTvPresenceBeforeLogoutClient(); } catch (_e) {}
        }
        try { localStorage.removeItem("tma_session_token"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_session"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_session_token"); } catch (e) {}
        try { localStorage.removeItem("tma_auth_user_v1"); } catch (e) {}
        try { localStorage.removeItem("tma_recent_sent_v1"); } catch (e) {}
        try { localStorage.removeItem("tma_recent_viewed"); } catch (e) {}
        try { localStorage.removeItem("tma_details_cache_v1"); } catch (e) {}
        try { localStorage.removeItem("tma_delivery_prefs_v1"); } catch (e) {}
        try { localStorage.removeItem("tma_cached_settings"); } catch (e) {}
        try { localStorage.removeItem("tp_household_profile_v1"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_guest_pass_session"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_pending_invite_token"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_pending_invite_bootstrap"); } catch (e) {}
        if (typeof resetDeliveryPreferencesStateOnLogoutClient === "function") {
          try { resetDeliveryPreferencesStateOnLogoutClient(true); } catch (_e) {}
        }
        try { sessionStorage.removeItem("tma_launch_token"); } catch (e) {}
        try { sessionStorage.removeItem("tp_v1_pending_invite_token"); } catch (e) {}
        try { sessionStorage.removeItem("tp_v1_pending_invite_bootstrap"); } catch (e) {}
        if (typeof recentViewedList !== "undefined" && Array.isArray(recentViewedList)) {
          recentViewedList.length = 0;
        }

        clearInMemoryClientAuthAndDiagnosticsState();

        const cleanupTasks = [];
        if (window.TelePortKeyring && typeof window.TelePortKeyring.clearUserSession === "function") {
          try {
            cleanupTasks.push(Promise.resolve(window.TelePortKeyring.clearUserSession()).catch(() => {}));
          } catch (_e) {}
        } else if (window.TelePortKeyring && typeof window.TelePortKeyring.setSessionToken === "function") {
          try { window.TelePortKeyring.setSessionToken(""); } catch (_e) {}
        }
        if (window.TelePortCatalog && typeof window.TelePortCatalog.clearUserSessionState === "function") {
          try {
            cleanupTasks.push(Promise.resolve(window.TelePortCatalog.clearUserSessionState()).catch(() => {}));
          } catch (_e) {}
        }
        if (typeof saveV1PreparedBatchesToIdbClient === "function") {
          try {
            cleanupTasks.push(Promise.resolve(saveV1PreparedBatchesToIdbClient(null)).catch(() => {}));
          } catch (_e) {}
        }
        try {
          if (typeof window.tpClearAllActiveStreamsClient === "function") {
            window.tpClearAllActiveStreamsClient();
          }
        } catch (_e) {}
        try {
          if (window.TelePortVault && typeof window.TelePortVault.clearAllActiveStreams === "function") {
            window.TelePortVault.clearAllActiveStreams();
          }
        } catch (_e) {}
        try {
          if (typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: "TP_CLEAR_ALL_STREAMS" });
          }
        } catch (_e) {}

        if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
          try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
        }
        if (typeof window.renderDeltaSyncUpdateBadgeClient === "function") {
          try { window.renderDeltaSyncUpdateBadgeClient(); } catch (_e) {}
        }
        if (typeof window.renderQuickFilterPillsBarClient === "function") {
          try { window.renderQuickFilterPillsBarClient(); } catch (_e) {}
        }
        if (typeof window.mountContinueWatchingRowClient === "function") {
          try { window.mountContinueWatchingRowClient(); } catch (_e) {}
        }
        updateSyncBadge();
        closeAccountModalClient(false);
        if (typeof showHudToast === "function") {
          showHudToast("👋 Erfolgreich abgemeldet.");
        }
        goHome();

        if (cleanupTasks.length > 0) {
          Promise.allSettled(cleanupTasks).then(() => {
            if (typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== logoutEpoch) return;
            if (typeof updateSyncBadge === "function") {
              try { updateSyncBadge(); } catch (_e) {}
            }
            if (typeof refreshAccountStatusDiagnosisMountClient === "function" && document.getElementById("tpAccountDiagMount")) {
              try { refreshAccountStatusDiagnosisMountClient(); } catch (_e) {}
            }
          });
        }
      }

      function toggleAccountFullResetWarningClient(show) {
        const s1 = document.getElementById("tpFullResetStep1");
        const s2 = document.getElementById("tpFullResetStep2");
        const fb = document.getElementById("tpFullResetFeedback");
        if (fb) fb.textContent = "";
        if (s1) s1.style.display = show ? "none" : "";
        if (s2) s2.style.display = show ? "" : "none";
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          try { invalidateSpatialVisibleFocusablesCache(); } catch (_e) {}
        }
      }

      async function executeFullLocalSessionResetClient() {
        const btn = document.getElementById("tpFullResetConfirmBtn");
        const fb = document.getElementById("tpFullResetFeedback");
        const tofuBtn = document.getElementById("tpTofuResetConfirmBtn");
        const tofuFb = document.getElementById("tpTofuResetFeedback");
        const setResetFeedback = (msg) => {
          if (fb) fb.textContent = msg;
          if (tofuFb) tofuFb.textContent = msg;
        };
        if (typeof tpSetButtonBusyClient === "function") {
          if (btn) tpSetButtonBusyClient(btn, true, "Wird zurückgesetzt…");
          if (tofuBtn) tpSetButtonBusyClient(tofuBtn, true, "Wird zurückgesetzt…");
        } else {
          if (btn) btn.disabled = true;
          if (tofuBtn) tofuBtn.disabled = true;
        }
        setResetFeedback("⏳ Lösche Session, Schlüsselbund & lokalen Cache…");
        let preservedTgInitParams = null;
        try {
          preservedTgInitParams = sessionStorage.getItem("__telegram__initParams");
        } catch (_e) {}
        try {
          if (typeof setExplicitLogoutActiveClient === "function") setExplicitLogoutActiveClient(true);
          if (typeof bumpClientAuthEpochClient === "function") bumpClientAuthEpochClient();
          if (typeof window.unregisterTvPresenceBeforeLogoutClient === "function") {
            try { window.unregisterTvPresenceBeforeLogoutClient(); } catch (_e) {}
          }
          clearInMemoryClientAuthAndDiagnosticsState();
          try {
            if (window.TelePortKeyring && typeof window.TelePortKeyring.clearAllLocalData === "function") {
              await window.TelePortKeyring.clearAllLocalData();
            } else if (window.TelePortKeyring && typeof window.TelePortKeyring.clearUserSession === "function") {
              await window.TelePortKeyring.clearUserSession({ clearDeviceKeys: true });
            }
          } catch (_e) {}
          try {
            if (window.TelePortCatalog && typeof window.TelePortCatalog.clearUserSessionState === "function") {
              await window.TelePortCatalog.clearUserSessionState({ closeDb: true });
            }
          } catch (_e) {}
          try {
            if (typeof clearLocalMtprotoIndexedDbFallbackClient === "function") {
              await clearLocalMtprotoIndexedDbFallbackClient();
            }
          } catch (_e) {}
          try {
            const tgWebApp = window.Telegram && window.Telegram.WebApp;
            if (tgWebApp && tgWebApp.SecureStorage && typeof tgWebApp.SecureStorage.clear === "function") {
              await new Promise((resolve) => {
                try { tgWebApp.SecureStorage.clear(() => resolve()); } catch (_e) { resolve(); }
                setTimeout(resolve, 450);
              });
            }
            if (tgWebApp && tgWebApp.DeviceStorage && typeof tgWebApp.DeviceStorage.clear === "function") {
              await new Promise((resolve) => {
                try { tgWebApp.DeviceStorage.clear(() => resolve()); } catch (_e) { resolve(); }
                setTimeout(resolve, 450);
              });
            }
          } catch (_e) {}
          try { localStorage.clear(); } catch (_e) {}
          try {
            sessionStorage.clear();
            if (preservedTgInitParams) {
              sessionStorage.setItem("__telegram__initParams", preservedTgInitParams);
            }
            // Wichtig: Nach vollständigem Reset im abgemeldeten Gast-Zustand starten (kein sofortiger stiller Auto-Relogin in Telegram Mini App)
            sessionStorage.setItem("tp_explicit_logout_v1", "1");
          } catch (_e) {}
          try {
            const dbNames = new Set([
              "teleport_v1_keyring_db",
              "teleport_v1_catalog_db",
              "teleport_v1_device_wrap_keys",
              "teleport_v1_admin_db",
              "teleport_v1_tmdb_cache_db",
              "teleport_tma_cache_v1",
              "tma_backup_job_idb_v1",
              "teleport_mtproto_v1_main",
              "teleport_mtproto_v1_dc1",
              "teleport_mtproto_v1_dc2",
              "teleport_mtproto_v1_dc3",
              "teleport_mtproto_v1_dc4",
              "teleport_mtproto_v1_dc5",
              "teleport_keyring_v1",
              "teleport_catalog_v1",
              "teleport_vault_v1",
              "tma_vault_db",
              "TelePortKeyringDB",
              "TelePortCatalogDB"
            ]);
            if (window.indexedDB && typeof window.indexedDB.databases === "function") {
              const listed = await window.indexedDB.databases();
              if (Array.isArray(listed)) {
                for (const info of listed) {
                  if (info && info.name) dbNames.add(String(info.name));
                }
              }
            }
            const deletions = Array.from(dbNames).map((name) => new Promise((resolve) => {
              try {
                const req = window.indexedDB.deleteDatabase(name);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
                setTimeout(resolve, 700);
              } catch (_e) {
                resolve();
              }
            }));
            await Promise.all(deletions);
          } catch (_e) {}
          try {
            if (typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller) {
              await new Promise((resolve) => {
                try {
                  const ch = new MessageChannel();
                  ch.port1.onmessage = () => resolve();
                  navigator.serviceWorker.controller.postMessage({ type: "TP_CLEAR_UI_CACHE" }, [ch.port2]);
                } catch (_swErr) {
                  resolve();
                }
                setTimeout(resolve, 400);
              });
            }
          } catch (_e) {}
          try {
            if (window.caches && typeof window.caches.keys === "function") {
              const keys = await window.caches.keys();
              await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
            }
          } catch (_e) {}
          updateSyncBadge();
          if (typeof refreshAccountStatusDiagnosisMountClient === "function" && document.getElementById("tpAccountDiagMount")) {
            try { refreshAccountStatusDiagnosisMountClient(); } catch (_e) {}
          }
          setResetFeedback("✅ Alles lokal zurückgesetzt — lade TelePort sauber neu…");
          setTimeout(() => {
            const curPath = String(window.location.pathname || "/");
            const basePath = curPath.startsWith("/shell/") ? curPath : (curPath.startsWith("/app") ? "/app" : "/");
            // Einzigartiger Query-Parameter erzwingt einen echten Voll-Reload (verhindert Same-Document-Hash-No-Op in Browser/WebView)
            const nextUrl = window.location.origin + basePath + "?tp_reset=" + Date.now();
            try {
              window.location.replace(nextUrl);
            } catch (_e) {
              try {
                window.location.href = nextUrl;
              } catch (_e2) {
                window.location.reload();
              }
            }
            setTimeout(() => {
              try { window.location.reload(); } catch (_rErr) {}
            }, 1200);
          }, 220);
          return true;
        } catch (err) {
          if (typeof tpSetButtonBusyClient === "function") {
            if (btn) tpSetButtonBusyClient(btn, false);
            if (tofuBtn) tpSetButtonBusyClient(tofuBtn, false);
          } else {
            if (btn) btn.disabled = false;
            if (tofuBtn) tofuBtn.disabled = false;
          }
          const tofuCancelBtn = document.getElementById("tpTofuResetCancelStep2Btn");
          const tofuCloseBtn = document.getElementById("tpTofuDiagCloseBtn");
          if (tofuCancelBtn) tofuCancelBtn.disabled = false;
          if (tofuCloseBtn) tofuCloseBtn.disabled = false;
          setResetFeedback("❌ Fehler beim Zurücksetzen: " + String(err && err.message ? err.message : err));
          return false;
        }
      }
      window.toggleAccountFullResetWarningClient = toggleAccountFullResetWarningClient;
      window.executeFullLocalSessionResetClient = executeFullLocalSessionResetClient;

      function esc(str) {
        return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
      }

      function escJs(str) {
        return String(str == null ? "" : str)
          .replace(/\\\\/g, "\\\\\\\\")
          .replace(/'/g, "\\\\x27")
          .replace(/"/g, "\\\\x22")
          .replace(/</g, "\\\\x3c")
          .replace(/>/g, "\\\\x3e")
          .replace(/&/g, "\\\\x26")
          .replace(/\\r/g, "\\\\r")
          .replace(/\\n/g, "\\\\n")
          .replace(/\\u2028/g, "\\\\u2028")
          .replace(/\\u2029/g, "\\\\u2029");
      }

      function safeHttpUrl(url, allowOtpAuth = false) {
        const s = String(url == null ? "" : url).replace(/^[\\u0000-\\u0020]+|[\\u0000-\\u0020]+$/g, "");
        if (!s) return "#";
        const lower = s.toLowerCase();
        if (lower.startsWith("https://") || lower.startsWith("http://")) return s;
        if (s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\\\")) return s;
        if (allowOtpAuth && lower.startsWith("otpauth://")) return s;
        return "#";
      }

      let lastLightboxTriggerEl = null;
      function toggleLightboxZoomClient() {
        const im = document.getElementById("lbImg");
        const zBtn = document.getElementById("lbZoomToggleBtn");
        if (!im) return;
        const isZoomed = im.classList.toggle("zoomed");
        if (zBtn) zBtn.textContent = isZoomed ? "🔎 Verkleinern" : "🔍 Vergrößern";
      }

      function openLightbox(imgUrl, titleText) {
        const safeImgUrl = safeHttpUrl(imgUrl);
        if (!safeImgUrl || safeImgUrl === "#") return;
        const lb = document.getElementById("lightboxRoot");
        if (!lb) return;
        const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
        if (curEl && curEl !== document.body && !lb.contains(curEl)) {
          lastLightboxTriggerEl = curEl;
        }
        const lbBackdrop = tpElClient("div", {
          "class": "lightbox-backdrop",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": String(titleText || "Großansicht"),
          onClick: (ev) => { if (ev.target === lbBackdrop) closeLightbox(); }
        }, [
          tpElClient("div", { "class": "lightbox-toolbar" }, [
            tpElClient("div", {
              style: "font-size:13.5px;font-weight:800;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
              text: String(titleText || "Großansicht")
            }),
            tpElClient("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0" }, [
              tpElClient("button", {
                type: "button",
                id: "lbZoomToggleBtn",
                "class": "btn",
                text: "🔍 Vergrößern",
                onClick: () => toggleLightboxZoomClient()
              }),
              tpElClient("a", {
                href: safeImgUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                "class": "btn",
                style: "text-decoration:none",
                title: "Originalbild in voller Auflösung öffnen",
                text: "🔗 Original ↗"
              }),
              tpElClient("button", {
                type: "button",
                id: "lbCloseBtn",
                "class": "btn close-slate tp-close-btn",
                title: "Schließen (Esc)",
                "aria-label": "Schließen",
                onClick: () => closeLightbox()
              }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
            ])
          ]),
          tpElClient("img", {
            id: "lbImg",
            "class": "lightbox-img",
            decoding: "async",
            referrerpolicy: "no-referrer",
            src: safeImgUrl,
            alt: String(titleText || "Poster"),
            onClick: () => toggleLightboxZoomClient()
          })
        ]);
        lb.replaceChildren(lbBackdrop);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        setTimeout(() => {
          const closeBtn = document.getElementById("lbCloseBtn");
          if (closeBtn && closeBtn.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(closeBtn, false);
          }
        }, 25);
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
      }
      function closeLightbox() {
        const lb = document.getElementById("lightboxRoot");
        if (lb) tpClearElClient(lb);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        const restoreEl = lastLightboxTriggerEl;
        lastLightboxTriggerEl = null;
        const allowLightboxRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (!allowLightboxRestore) {
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
          return;
        }
        setTimeout(() => {
          if (!shouldUseAutoSpatialFocusClient()) return;
          if (restoreEl && document.body.contains(restoreEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(restoreEl)) && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(restoreEl, false);
            return;
          }
          const modalFallback = document.querySelector("#modalRoot #detailPrimaryPlayBtn, #modalRoot #detailTrailerBtn, #modalRoot .tp-close-btn, #modalRoot .btn");
          if (modalFallback && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(modalFallback)) && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(modalFallback, false);
          } else if (typeof focusFirstResultCard === "function") {
            focusFirstResultCard(false);
          }
        }, 20);
      }

      let filterClickSeq = 0;
      let sidebarFilterDebounceTimer = null;
      let liveSearchDebounceTimer = null;
      let heroTouchStartX = 0;
      let heroTouchStartY = 0;
      let heroTouchDraggingUp = false;
      let modalTouchStartX = 0;
      let lastModalTriggerKey = "";
      let lastModalTriggerEl = null;
      let lastModalHeroReturnId = "";
      let lastModalReturnScrollY = null;

      // Clientseitiger Instant-Cache (60 Min TTL für Staffeln/Ähnliche, 4 Std + localStorage für bis zu 20 Titel-Details -> schont Cloudflare Free Worker)
      const CLIENT_CACHE_TTL_MS = 60 * 60 * 1000;
      const CLIENT_DETAILS_TTL_MS = 4 * 60 * 60 * 1000;
      const CLIENT_DETAILS_CACHE_MAX = 48;
      const CLIENT_SEASON_CACHE_MAX = 36;
      const PERSISTENT_DETAILS_CACHE_KEY = "tma_details_cache_v1";
      const PERSISTENT_DETAILS_MAX = 20;
      const PERSISTENT_DETAILS_MAX_BYTES = 320000;
      const clientDetailsCache = new Map();
      const clientSeasonCache = new Map();
      const inFlightDetailsFetchMap = new Map();
      const inFlightSeasonFetchMap = new Map();
      let _persistDetailsCacheTimer = null;

      function hydratePersistentDetailsCacheClient() {
        try {
          const raw = localStorage.getItem(PERSISTENT_DETAILS_CACHE_KEY);
          if (!raw) return;
          const arr = JSON.parse(raw);
          if (!Array.isArray(arr)) return;
          const now = Date.now();
          for (let i = 0; i < arr.length && clientDetailsCache.size < PERSISTENT_DETAILS_MAX; i++) {
            const pair = arr[i];
            if (!Array.isArray(pair) || pair.length !== 2) continue;
            const k = String(pair[0] || "");
            const entry = pair[1];
            if (!k || !entry || !entry.data || typeof entry.ts !== "number") continue;
            if ((now - entry.ts) >= CLIENT_DETAILS_TTL_MS) continue;
            clientDetailsCache.set(k, entry);
          }
        } catch (_e) {}
      }

      function schedulePersistDetailsCacheClient() {
        if (_persistDetailsCacheTimer) clearTimeout(_persistDetailsCacheTimer);
        _persistDetailsCacheTimer = setTimeout(() => {
          _persistDetailsCacheTimer = null;
          try {
            const now = Date.now();
            const fresh = [];
            for (const [k, v] of clientDetailsCache.entries()) {
              if (!v || !v.data || typeof v.ts !== "number") continue;
              if ((now - v.ts) >= CLIENT_DETAILS_TTL_MS) continue;
              fresh.push([k, v]);
            }
            const maxCount = (window._tpStorageQuotaState && window._tpStorageQuotaState.degraded)
              ? Math.min(3, PERSISTENT_DETAILS_MAX)
              : PERSISTENT_DETAILS_MAX;
            let slice = fresh.slice(-maxCount);
            if (!slice.length) {
              localStorage.removeItem(PERSISTENT_DETAILS_CACHE_KEY);
              return;
            }
            let serialized = JSON.stringify(slice);
            while (serialized.length > PERSISTENT_DETAILS_MAX_BYTES && slice.length > 1) {
              slice = slice.slice(1);
              serialized = JSON.stringify(slice);
            }
            if (serialized.length <= PERSISTENT_DETAILS_MAX_BYTES) {
              localStorage.setItem(PERSISTENT_DETAILS_CACHE_KEY, serialized);
            }
          } catch (err) {
            if (typeof tpIsQuotaExceededErrorClient === "function" && tpIsQuotaExceededErrorClient(err)) {
              if (typeof tpHandleStorageQuotaExceededClient === "function") {
                tpHandleStorageQuotaExceededClient("details_cache", err);
              }
              try { localStorage.removeItem(PERSISTENT_DETAILS_CACHE_KEY); } catch (_re) {}
            }
          }
        }, 400);
      }
      hydratePersistentDetailsCacheClient();

      function setLruMapEntryClient(map, key, value, maxSize) {
        if (!(map instanceof Map)) return;
        if (map.has(key)) map.delete(key);
        map.set(key, value);
        while (map.size > maxSize) {
          const oldestKey = map.keys().next().value;
          if (oldestKey === undefined) break;
          map.delete(oldestKey);
        }
      }

      const CLIENT_SIMILAR_CACHE_MAX = 18;
      const clientSimilarCache = new Map();
      const inFlightSimilarFetchMap = new Map();

      function isLocalSavedKeysHydratedClient() {
        if (typeof savedKeysHydratedChatId !== "string" || !savedKeysHydratedChatId) return false;
        if (state && state.isAuthenticated && String(chatId || "") === savedKeysHydratedChatId) {
          return true;
        }
        if (
          typeof isTelePortV1WatchlistAccessAllowedClient === "function" &&
          isTelePortV1WatchlistAccessAllowedClient() &&
          savedKeysHydratedChatId === String(chatId || "v1")
        ) {
          return true;
        }
        return false;
      }

      function isLocalSettingsHydratedClient() {
        return Boolean(
          typeof settingsHydratedChatId === "string" &&
          settingsHydratedChatId &&
          state &&
          state.isAuthenticated &&
          String(chatId || "") === settingsHydratedChatId
        );
      }

      function fetchMediaDetailsDedupClient(typeCode, id) {
        const tc = typeCode === "s" ? "s" : "m";
        const v1Hit = Boolean(typeof window.lookupTelePortV1CatalogEntryClient === "function" && window.lookupTelePortV1CatalogEntryClient(tc, id));
        const vipAllowed = (typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false) || v1Hit;
        const cacheKey = tc + "_" + id + "_" + (vipAllowed ? "vip" : "std");
        const cached = clientDetailsCache.get(cacheKey);
        if (cached && (Date.now() - cached.ts < CLIENT_DETAILS_TTL_MS)) {
          if (cached.data && isLocalSavedKeysHydratedClient()) {
            cached.data.isSaved = isMediaSavedInWatchlistClient(tc, cached.data.id || id);
          }
          setLruMapEntryClient(clientDetailsCache, cacheKey, cached, CLIENT_DETAILS_CACHE_MAX);
          return Promise.resolve(cached.data);
        }
        const existingPromise = inFlightDetailsFetchMap.get(cacheKey);
        if (existingPromise) return existingPromise;
        const skipSavedParam = (!state?.isAuthenticated || isLocalSavedKeysHydratedClient()) ? "&skipSaved=1" : "";
        const tryLocalTmdbDetails = async () => {
          if (typeof fetchLocalTmdbDetailsFallbackClient !== "function" || !hasLocalTmdbApiKeyClient()) return null;
          const localD = await fetchLocalTmdbDetailsFallbackClient(tc, id);
          if (localD && localD.ok !== false) {
            setLruMapEntryClient(clientDetailsCache, cacheKey, { data: localD, ts: Date.now() }, CLIENT_DETAILS_CACHE_MAX);
            schedulePersistDetailsCacheClient();
          }
          return localD;
        };
        const useDirectLocalDetails = shouldUseDirectLocalTmdbFastPathClient();
        const promise = (useDirectLocalDetails
          ? tryLocalTmdbDetails().then((localD) => {
              if (localD) return localD;
              return apiFetchJson(API_BASE + "/details?type=" + tc + "&id=" + encodeURIComponent(id) + skipSavedParam);
            })
          : apiFetchJson(API_BASE + "/details?type=" + tc + "&id=" + encodeURIComponent(id) + skipSavedParam)
              .then(async (d) => {
                if (d && d.ok !== false) {
                  if ((d.savedSkipped || isLocalSavedKeysHydratedClient()) && typeof savedKeysSet !== "undefined") {
                    d.isSaved = isMediaSavedInWatchlistClient(tc, d.id || id);
                  }
                  setLruMapEntryClient(clientDetailsCache, cacheKey, { data: d, ts: Date.now() }, CLIENT_DETAILS_CACHE_MAX);
                  schedulePersistDetailsCacheClient();
                  return d;
                }
                const localD = await tryLocalTmdbDetails();
                return localD || d;
              })
              .catch(async (err) => {
                const localD = await tryLocalTmdbDetails();
                if (localD) return localD;
                throw err;
              })
        ).finally(() => {
          inFlightDetailsFetchMap.delete(cacheKey);
        });
        inFlightDetailsFetchMap.set(cacheKey, promise);
        return promise;
      }

      function fetchSimilarDedupClient(typeCode, id, onlyVipFlag = "0") {
        const tc = typeCode === "s" ? "s" : "m";
        const vipBit = (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ? "1" : "0";
        const s = (state && state.settings) || {};
        const filterSig = JSON.stringify([
          s.filtersActive === false ? 0 : 1,
          s.showUnreleased ? 1 : 0,
          onlyVipFlag === "1" ? 1 : 0,
          vipBit,
          s.includedGenres || [], s.excludedGenres || [],
          s.includedFsk || [], s.excludedFsk || [],
          s.includedEras || [], s.excludedEras || [],
          s.includedStudios || [], s.excludedStudios || [],
          s.includedPlatforms || [], s.excludedPlatforms || []
        ]);
        const cacheKey = tc + "_" + id + "_" + filterSig;
        const cached = clientSimilarCache.get(cacheKey);
        if (cached && (Date.now() - cached.ts < CLIENT_CACHE_TTL_MS)) {
          setLruMapEntryClient(clientSimilarCache, cacheKey, cached, CLIENT_SIMILAR_CACHE_MAX);
          return Promise.resolve(cached.data);
        }
        const existingPromise = inFlightSimilarFetchMap.get(cacheKey);
        if (existingPromise) return existingPromise;
        const useDirectLocalSim = shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: onlyVipFlag === "1" });
        const tryLocalSimilar = async () => {
          if (!hasLocalTmdbApiKeyClient()) return null;
          const localSim = await fetchLocalTmdbSimilarFallbackClient(tc, id);
          if (localSim && localSim.ok !== false) {
            setLruMapEntryClient(clientSimilarCache, cacheKey, { data: localSim, ts: Date.now() }, CLIENT_SIMILAR_CACHE_MAX);
          }
          return localSim;
        };
        const promise = (useDirectLocalSim
          ? tryLocalSimilar().then((localSim) => {
              if (localSim) return localSim;
              return apiFetchJson(
                API_BASE + "/similar?type=" + encodeURIComponent(tc) +
                "&id=" + encodeURIComponent(id) +
                "&onlyVip=" + encodeURIComponent(onlyVipFlag)
              );
            })
          : apiFetchJson(
              API_BASE + "/similar?type=" + encodeURIComponent(tc) +
              "&id=" + encodeURIComponent(id) +
              "&onlyVip=" + encodeURIComponent(onlyVipFlag)
            )
              .then(async (r) => {
                if (r && r.ok !== false) {
                  setLruMapEntryClient(clientSimilarCache, cacheKey, { data: r, ts: Date.now() }, CLIENT_SIMILAR_CACHE_MAX);
                  return r;
                }
                const localSim = await tryLocalSimilar();
                return localSim || r;
              })
              .catch(async (err) => {
                const localSim = await tryLocalSimilar();
                if (localSim) return localSim;
                throw err;
              })
        ).finally(() => {
          inFlightSimilarFetchMap.delete(cacheKey);
        });
        inFlightSimilarFetchMap.set(cacheKey, promise);
        return promise;
      }

      function fetchSeasonDedupClient(seriesId, seasonNum, forceRefresh = false) {
        const v1Hit = Boolean(typeof window.lookupTelePortV1CatalogEntryClient === "function" && window.lookupTelePortV1CatalogEntryClient("s", seriesId));
        const vipAllowed = (typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false) || v1Hit;
        const cacheKey = seriesId + "_" + seasonNum + "_" + (vipAllowed ? "vip" : "std");
        const applyLocalEpisodeSavedFlags = (seasonObj) => {
          if (seasonObj && Array.isArray(seasonObj.episodes) && isLocalSavedKeysHydratedClient()) {
            seasonObj.episodes.forEach((ep) => {
              if (ep && ep.episode_number !== undefined) {
                ep.isSaved = savedKeysSet.has("ep_" + seriesId + "_" + Number(seasonNum) + "_" + Number(ep.episode_number));
              }
            });
          }
          return seasonObj;
        };
        if (!forceRefresh) {
          const cached = clientSeasonCache.get(cacheKey);
          if (cached && (Date.now() - cached.ts < CLIENT_CACHE_TTL_MS)) {
            applyLocalEpisodeSavedFlags(cached.data);
            setLruMapEntryClient(clientSeasonCache, cacheKey, cached, CLIENT_SEASON_CACHE_MAX);
            return Promise.resolve(cached.data);
          }
        }
        const existingPromise = inFlightSeasonFetchMap.get(cacheKey);
        if (existingPromise) return existingPromise;
        const skipSavedParam = (!state?.isAuthenticated || isLocalSavedKeysHydratedClient()) ? "&skipSaved=1" : "";
        const tryLocalSeason = async () => {
          if (!hasLocalTmdbApiKeyClient()) return null;
          const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, seasonNum);
          if (localS && localS.ok !== false) {
            applyLocalEpisodeSavedFlags(localS);
            setLruMapEntryClient(clientSeasonCache, cacheKey, { data: localS, ts: Date.now() }, CLIENT_SEASON_CACHE_MAX);
          }
          return localS;
        };
        const useDirectLocalSeason = shouldUseDirectLocalTmdbFastPathClient();
        const promise = (useDirectLocalSeason
          ? tryLocalSeason().then((localS) => {
              if (localS) return localS;
              return apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(seasonNum) + skipSavedParam);
            })
          : apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(seasonNum) + skipSavedParam)
              .then(async (s) => {
                if (s && s.ok !== false) {
                  if (s.savedSkipped || isLocalSavedKeysHydratedClient()) applyLocalEpisodeSavedFlags(s);
                  setLruMapEntryClient(clientSeasonCache, cacheKey, { data: s, ts: Date.now() }, CLIENT_SEASON_CACHE_MAX);
                  return s;
                }
                const localS = await tryLocalSeason();
                return localS || s;
              })
              .catch(async (err) => {
                const localS = await tryLocalSeason();
                if (localS) return localS;
                throw err;
              })
        ).finally(() => {
          inFlightSeasonFetchMap.delete(cacheKey);
        });
        inFlightSeasonFetchMap.set(cacheKey, promise);
        return promise;
      }

      function clearClientMediaCaches() {
        clientDetailsCache.clear();
        if (_persistDetailsCacheTimer) {
          clearTimeout(_persistDetailsCacheTimer);
          _persistDetailsCacheTimer = null;
        }
        try { localStorage.removeItem(PERSISTENT_DETAILS_CACHE_KEY); } catch (_e) {}
        clientSeasonCache.clear();
        clientSimilarCache.clear();
        inFlightDetailsFetchMap.clear();
        inFlightSeasonFetchMap.clear();
        inFlightSimilarFetchMap.clear();
        if (typeof clientCollectionDetailCache !== "undefined" && clientCollectionDetailCache instanceof Map) {
          clientCollectionDetailCache.clear();
        }
        if (typeof clientCollectionDetailInflight !== "undefined" && clientCollectionDetailInflight instanceof Map) {
          clientCollectionDetailInflight.clear();
        }
        if (typeof clientUniverseDetailCache !== "undefined" && clientUniverseDetailCache instanceof Map) {
          clientUniverseDetailCache.clear();
        }
        if (typeof clientUniverseDetailInflight !== "undefined" && clientUniverseDetailInflight instanceof Map) {
          clientUniverseDetailInflight.clear();
        }
        if (typeof liveAutocompleteCache !== "undefined" && liveAutocompleteCache instanceof Map) {
          liveAutocompleteCache.clear();
        }
        if (typeof lastAutocompleteResponseCache !== "undefined") {
          lastAutocompleteResponseCache = null;
        }
        if (typeof lastAutocompleteQueryCache !== "undefined") {
          lastAutocompleteQueryCache = "";
        }
        if (window._clientPersonSpotlightCache instanceof Map) {
          window._clientPersonSpotlightCache.clear();
        }
        if (typeof window.invalidateClientWishlistCache === "function") {
          window.invalidateClientWishlistCache();
        }
        if (window._clientApiGetCache instanceof Map) {
          window._clientApiGetCache.clear();
        }
        try {
          const keysToRemove = [];
          for (let i = 0; i < sessionStorage.length; i++) {
            const k = sessionStorage.key(i);
            if (k && k.startsWith("tma_api_c_")) keysToRemove.push(k);
          }
          for (const k of keysToRemove) sessionStorage.removeItem(k);
        } catch (e) {}
        if (typeof clearPersistentBrowserApiCacheClient === "function") {
          clearPersistentBrowserApiCacheClient();
        }
      }

      // Jeder Nutzer mit aktivem Katalog-Schlüssel (Live-App-Key / entschlüsseltem V1-Katalog) gilt automatisch als VIP-Nutzer.
      function hasCatalogKeyVipClient() {
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasLiveAppKey === "function" && window.TelePortKeyring.hasLiveAppKey()) return true;
            if (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" && window.TelePortKeyring.getAllLiveAppKeysMap().size > 0) return true;
          }
        } catch (_e) {}
        try {
          if (window.TelePortNative && window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
            const ns = window.TelePortCatalog.getNativeConnectionStatus();
            if (ns && ns.has_app_key) return true;
          }
        } catch (_e) {}
        try {
          if (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0) return true;
        } catch (_e) {}
        return false;
      }
      window.hasCatalogKeyVipClient = hasCatalogKeyVipClient;

      // Prüft strikt, ob der aktuelle Nutzer VIP-Mitglied (oder Admin) oder Besitzer des Katalog-Schlüssels / freigeschalteter V1-Nutzer ist:
      // Qualitäten & Streams werden ausschließlich VIP-Mitgliedern bzw. freigeschalteten V1-Geräten angezeigt!
      function isCurrentUserVip() {
        if (state && state.isAuthenticated && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) {
          return true;
        }
        if (hasCatalogKeyVipClient()) {
          return true;
        }
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasUserPrivateKey === "function" && window.TelePortKeyring.hasUserPrivateKey()) return true;
            const v1Tok = typeof window.TelePortKeyring.getSessionToken === "function" ? String(window.TelePortKeyring.getSessionToken() || "") : "";
            if (v1Tok.startsWith("tp1s.")) return true;
          }
        } catch (_e) {}
        try {
          if (window.TelePortNative) {
            if (typeof window.TelePortNative.isPaired === "function" && window.TelePortNative.isPaired()) return true;
            if (window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
              const ns = window.TelePortCatalog.getNativeConnectionStatus();
              if (ns && (ns.paired || ns.has_app_key || ns.has_user_key)) return true;
            }
          }
        } catch (_e) {}
        return false;
      }

      // Alle aktiven, nicht gesperrten Katalog-Nutzer (VIP, Admin, Katalog-Key, Gast-Pass / V1-Sitzung) dürfen Bot-Delivery nutzen.
      function canCurrentUserRequestBotStreamClient() {
        if (state && state.authUser && state.authUser.isRevoked) {
          return false;
        }
        if (isCurrentUserVip()) {
          return true;
        }
        if (state && state.authUser && state.authUser.isGuestPass) {
          return true;
        }
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getSessionToken === "function") {
            const v1Tok = String(window.TelePortKeyring.getSessionToken() || "").trim();
            if (v1Tok.startsWith("tp1s.")) return true;
          }
        } catch (_e) {}
        return false;
      }
      window.canCurrentUserRequestBotStreamClient = canCurrentUserRequestBotStreamClient;

      // Sichtbarkeitsprüfung für das grüne VIP-Punkt-Icon:
      // Sichtbar für VIPs, Admins sowie jeden Nutzer, der den Katalog-Schlüssel (Live-App-Key) besitzt.
      function canDisplayVipGreenDotClient() {
        if (hasCatalogKeyVipClient()) {
          return true;
        }
        const authU = (state && state.isAuthenticated && state.authUser && typeof state.authUser === "object")
          ? state.authUser
          : null;
        if (authU) {
          if (Boolean(authU.isVip) || Boolean(authU.isAdmin)) return true;
          // Explizit angemeldeter normaler Nutzer ohne VIP/Admin-Rolle und ohne Katalog-Schlüssel sieht das grüne VIP-Icon nicht.
          return false;
        }
        return false;
      }
      window.canDisplayVipGreenDotClient = canDisplayVipGreenDotClient;

      function saveModalReturnFocusTarget(typeCode, id) {
        const modalEl = document.getElementById("modalRoot");
        const modalAlreadyOpen = Boolean(modalEl && modalEl.firstElementChild);
        if (!modalAlreadyOpen) {
          lastModalTriggerKey = (typeCode && id) ? (typeCode + "_" + id) : "";
          lastModalReturnScrollY = Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0));
          const spatialTrigger = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && document.body.contains(currentSpatialEl)) ? currentSpatialEl : null;
          const cardFallback = lastModalTriggerKey ? document.querySelector('.card[data-card-key="' + lastModalTriggerKey + '"]') : null;
          lastModalTriggerEl = spatialTrigger || cardFallback || null;
          const activeEl = document.activeElement;
          const inHeroSlider = !heroCurtainScrolledToCatalog && isHeroStageAvailableForCurrentViewClient();
          if (inHeroSlider) {
            if (
              (lastModalTriggerEl && lastModalTriggerEl.id === "heroBtnTrailer") ||
              (activeEl && activeEl.id === "heroBtnTrailer")
            ) {
              lastModalHeroReturnId = "heroBtnTrailer";
            } else {
              const curHero = Array.isArray(state.heroSlides) ? (state.heroSlides[state.heroIndex] || state.heroSlides[0]) : null;
              const curHeroType = typeof resolveHeroSlideTypeCodeClient === "function"
                ? resolveHeroSlideTypeCodeClient(curHero)
                : ((curHero && (curHero.typeCode === "m" || curHero.media_type === "movie")) ? "m" : ((curHero && (curHero.typeCode === "s" || curHero.media_type === "tv" || curHero.media_type === "s")) ? "s" : (state.type === "s" ? "s" : "m")));
              const matchesHeroSlide = Boolean(curHero && String(curHero.id) === String(id) && curHeroType === typeCode);
              const triggeredFromHero = Boolean(
                (lastModalTriggerEl && lastModalTriggerEl.closest && lastModalTriggerEl.closest(".hero")) ||
                (activeEl && activeEl.closest && activeEl.closest(".hero")) ||
                matchesHeroSlide
              );
              lastModalHeroReturnId = triggeredFromHero ? "heroBtnDetails" : "";
            }
          } else {
            lastModalHeroReturnId = "";
          }
        } else if (typeCode && id && !lastModalTriggerKey) {
          lastModalTriggerKey = typeCode + "_" + id;
        }
      }

      function closeDetailModal() {
        const stageEl = document.getElementById("detailHeroStageEl");
        if (stageEl && stageEl.classList.contains("is-trailer-foreground-mode") && typeof exitDetailForegroundTrailerModeClient === "function") {
          exitDetailForegroundTrailerModeClient();
          if (typeof window.notifyTvSyncDetailClosedClient === "function") {
            window.notifyTvSyncDetailClosedClient(true);
          }
          return;
        }
        const heroStageEl = document.getElementById("heroStageEl");
        const m = document.getElementById("modalRoot");
        if (m && m.querySelector("#accountModalCloseBtn") && typeof closeAccountModalClient === "function") {
          closeAccountModalClient(true);
          return;
        }
        if (m && m.querySelector("#tpV1KeyringModalCloseBtn") && typeof closeTeleportV1KeyringModalClient === "function") {
          closeTeleportV1KeyringModalClient(true);
          return;
        }
        if ((!m || !m.firstElementChild) && heroStageEl && heroStageEl.classList.contains("is-trailer-foreground-mode") && typeof exitHeroForegroundTrailerModeClient === "function") {
          exitHeroForegroundTrailerModeClient();
          return;
        }
        if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
          stopDetailBackgroundVideoTeaserClient();
        }
        if (typeof window.cancelPendingDetailBodyMountClient === "function") {
          window.cancelPendingDetailBodyMountClient();
        }
        if (typeof window.disconnectDetailBelowFoldObserverClient === "function") {
          window.disconnectDetailBelowFoldObserverClient();
        }
        if (window._detailMarqueeRefreshTimer) {
          clearTimeout(window._detailMarqueeRefreshTimer);
          window._detailMarqueeRefreshTimer = null;
        }
        if (typeof activeDetailReqSeq === "number") activeDetailReqSeq++;
        if (typeof activeSeasonReqSeq === "number") activeSeasonReqSeq++;
        if (typeof personSpotlightReqSeq === "number") personSpotlightReqSeq++;
        if (typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
        if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
        if (typeof tpV1MovieQualitiesReqSeq === "number") tpV1MovieQualitiesReqSeq++;
        if (typeof epCorrSearchReqSeq === "number") epCorrSearchReqSeq++;
        if (typeof activeEpisodeCorrectionState !== "undefined") activeEpisodeCorrectionState = null;
        if (typeof activeMediaReportState !== "undefined") activeMediaReportState = null;
        if (typeof activeEpisodeStoryState !== "undefined") activeEpisodeStoryState = null;
        if (typeof lastSubModalTriggerEl !== "undefined") lastSubModalTriggerEl = null;
        if (typeof resetDetailCurtainStateClient === "function") {
          resetDetailCurtainStateClient(true);
        }
        if (typeof modalDeliveryConfigExpanded !== "undefined") {
          modalDeliveryConfigExpanded = false;
        }
        if (typeof resetDetailStreamDrawersStateClient === "function") {
          resetDetailStreamDrawersStateClient();
        }
        if (document.body) {
          document.body.classList.remove("modal-open-pause-hero", "detail-scrolled");
        }
        if (typeof stopBotCodePollClient === "function") {
          stopBotCodePollClient();
        }
        if (m) tpClearElClient(m);
        const spotRoot = document.getElementById("personSpotlightOverlayRoot");
        if (spotRoot) tpClearElClient(spotRoot);
        const subRoot = document.getElementById("subModalOverlayRoot");
        if (subRoot) tpClearElClient(subRoot);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (state) state.activeDetails = null;
        if (typeof activeSeasonCacheEpisodes !== "undefined") activeSeasonCacheEpisodes = [];
        if (typeof activeSeasonCacheSeriesId !== "undefined") activeSeasonCacheSeriesId = null;
        if (typeof activeSeasonCacheSeason !== "undefined") activeSeasonCacheSeason = null;
        if (typeof activePersonSpotlightItemsCache !== "undefined") activePersonSpotlightItemsCache = [];
        window._activeModalArchiveDownloads = [];
        if (typeof window.syncNativeKeepScreenOnClient === "function") {
          window.syncNativeKeepScreenOnClient();
        }
        if (typeof window.notifyTvSyncDetailClosedClient === "function") {
          window.notifyTvSyncDetailClosedClient(false);
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (typeof scheduleHeroBackgroundVideoTeaserClient === "function") {
          scheduleHeroBackgroundVideoTeaserClient(false);
        }
        const savedReturnScrollY = (typeof lastModalReturnScrollY === "number" && Number.isFinite(lastModalReturnScrollY))
          ? Math.max(0, lastModalReturnScrollY)
          : null;
        lastModalReturnScrollY = null;
        const restoreListScrollPosition = () => {
          if (savedReturnScrollY === null) return;
          try {
            window.scrollTo({ top: savedReturnScrollY, behavior: "auto" });
            requestAnimationFrame(() => {
              try {
                if (Math.abs((window.scrollY || window.pageYOffset || 0) - savedReturnScrollY) > 2) {
                  window.scrollTo({ top: savedReturnScrollY, behavior: "auto" });
                }
              } catch (_re) {}
            });
          } catch (_se) {}
        };
        const isHeroEffHidden = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        const allowDetailCloseFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (!allowDetailCloseFocus) {
          lastModalHeroReturnId = "";
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
          restoreListScrollPosition();
          return;
        }
        if (lastModalHeroReturnId && !heroCurtainScrolledToCatalog && !isHeroEffHidden) {
          const heroReturnBtn = document.getElementById(lastModalHeroReturnId) || document.getElementById("heroBtnDetails");
          lastModalHeroReturnId = "";
          if (savedReturnScrollY !== null && savedReturnScrollY <= 24) restoreListScrollPosition();
          if (heroReturnBtn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(heroReturnBtn, false);
            return;
          }
        }
        lastModalHeroReturnId = "";
        if (lastModalTriggerEl && document.body.contains(lastModalTriggerEl) && lastModalTriggerEl.closest && lastModalTriggerEl.closest(".hero") && !heroCurtainScrolledToCatalog && !isHeroEffHidden) {
          const heroDetailsBtn = document.getElementById("heroBtnDetails") || lastModalTriggerEl;
          if (savedReturnScrollY !== null && savedReturnScrollY <= 24) restoreListScrollPosition();
          if (typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(heroDetailsBtn, false);
            return;
          }
        }
        restoreListScrollPosition();
        if (lastModalTriggerKey) {
          const cardEl = document.querySelector('.card[data-card-key="' + lastModalTriggerKey + '"]');
          if (cardEl && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(cardEl)) && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(cardEl, savedReturnScrollY === null);
            return;
          }
        }
        if (lastModalTriggerEl && document.body.contains(lastModalTriggerEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(lastModalTriggerEl)) && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(lastModalTriggerEl, savedReturnScrollY === null);
          return;
        }
        if (typeof focusFirstResultCard === "function") {
          focusFirstResultCard(false);
        }
      }

      let recentViewedList = (function() {
        try {
          const r = JSON.parse(localStorage.getItem("tma_recent_viewed") || "[]");
          const cap = typeof TP_HISTORY_LRU_MAX === "number" ? TP_HISTORY_LRU_MAX : 100;
          return Array.isArray(r) ? r.slice(0, cap) : [];
        } catch (e) { return []; }
      })();
      let savedKeysSet = new Set();
      let savedKeysHydratedChatId = "";
      let settingsHydratedChatId = "";

      function toCanonicalMediaIdClient(typeCodeOrMediaId, id) {
        if (id !== undefined && id !== null && String(id).trim() !== "") {
          const cleanId = String(id).trim().replace(/^(?:m|s|tv)_/i, "");
          const t = String(typeCodeOrMediaId || "").toLowerCase();
          const prefix = (t === "s" || t === "tv" || t === "series") ? "tv" : "m";
          return prefix + "_" + cleanId;
        }
        const raw = String(typeCodeOrMediaId || "").trim();
        const seriesMatch = raw.match(/^(?:s|tv)_(\\d+)$/i);
        if (seriesMatch) return "tv_" + seriesMatch[1];
        const movieMatch = raw.match(/^m_(\\d+)$/i);
        if (movieMatch) return "m_" + movieMatch[1];
        return raw;
      }

      function toDomCardKeyClient(typeCodeOrMediaId, id) {
        const canonical = toCanonicalMediaIdClient(typeCodeOrMediaId, id);
        if (canonical.startsWith("tv_")) return "s_" + canonical.slice(3);
        return canonical;
      }

      function isMediaSavedInWatchlistClient(typeCodeOrMediaId, id) {
        const canonical = toCanonicalMediaIdClient(typeCodeOrMediaId, id);
        if (!canonical) return false;
        const isToggleInFlight = typeof wishlistTogglesInFlight !== "undefined" && wishlistTogglesInFlight && wishlistTogglesInFlight.has(canonical);
        if (!isToggleInFlight && window.TelePortCatalog && typeof window.TelePortCatalog.isInWatchlist === "function") {
          return Boolean(window.TelePortCatalog.isInWatchlist(canonical));
        }
        if (typeof savedKeysSet !== "undefined" && savedKeysSet) {
          if (savedKeysSet.has(canonical)) return true;
          if (canonical.startsWith("tv_") && savedKeysSet.has("s_" + canonical.slice(3))) return true;
          if (isToggleInFlight) return false;
        }
        if (window.TelePortCatalog && typeof window.TelePortCatalog.isInWatchlist === "function") {
          return Boolean(window.TelePortCatalog.isInWatchlist(canonical));
        }
        return false;
      }

      function isTelePortV1WatchlistAccessAllowedClient() {
        const hasCatalog = Boolean(
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.getActiveWatchlist === "function" &&
          typeof window.TelePortCatalog.setWatchlistItem === "function"
        );
        if (!hasCatalog) return Boolean(state && state.isAuthenticated);
        if (state && state.isAuthenticated) return true;
        if (
          typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
          window.TelePortCatalog.isLocalZeroWorkerEnvironment()
        ) {
          return true;
        }
        try {
          if (window.TelePortNative) {
            if (typeof window.TelePortNative.isPaired === "function" && window.TelePortNative.isPaired()) return true;
            if (typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
              const ns = window.TelePortCatalog.getNativeConnectionStatus();
              if (ns && (ns.paired || ns.has_user_key || ns.has_app_key || ns.tdlib_authorized)) return true;
            }
          }
        } catch (_e) {}
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasUserPrivateKey === "function" && window.TelePortKeyring.hasUserPrivateKey()) return true;
            if (typeof window.TelePortKeyring.getSessionToken === "function" && window.TelePortKeyring.getSessionToken()) return true;
            if (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" && window.TelePortKeyring.getAllLiveAppKeysMap().size > 0) return true;
            if (typeof window.TelePortKeyring.getMeta === "function" && window.TelePortKeyring.getMeta()?.user_hash) return true;
          }
        } catch (_e) {}
        try {
          if (window.TelePortCatalog.getActiveWatchlist().length > 0) return true;
          if (typeof window.TelePortCatalog.getCatalogCount === "function" && window.TelePortCatalog.getCatalogCount() > 0) return true;
        } catch (_e) {}
        return false;
      }

      function mapV1WatchlistRecordsToUiItemsClient(records) {
        const arr = Array.isArray(records) ? records : [];
        return arr.map((rec) => {
          const canonicalId = toCanonicalMediaIdClient(rec.media_id);
          const item = (rec && rec.item && typeof rec.item === "object") ? rec.item : {};
          const isTv = item.media_type === "tv" || canonicalId.startsWith("tv_");
          const tmdbNum = Number(item.tmdb_id || canonicalId.replace(/^(?:m|s|tv)_/i, "") || 0);
          let catEntry = null;
          try {
            if (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function") {
              catEntry = window.TelePortCatalog.getCatalogItem(canonicalId) || (isTv ? window.TelePortCatalog.getCatalogItem("s_" + tmdbNum) : null);
            }
          } catch (_e) {}
          const catMeta = (catEntry && catEntry.meta && typeof catEntry.meta === "object") ? catEntry.meta : {};
          const rawPoster = String(
            item.poster_path ||
            catMeta.poster_path ||
            catMeta.poster ||
            catMeta.poster_url ||
            ""
          ).trim();
          const rawYear = String(
            item.year ||
            catMeta.year ||
            catMeta.release_date ||
            catMeta.first_air_date ||
            ""
          ).trim().slice(0, 4);
          const ratingNum = Number(item.vote_average ?? catMeta.vote_average ?? 0) || 0;
          const genresStr = Array.isArray(catMeta.genres)
            ? catMeta.genres.join(", ")
            : String(item.genres || catMeta.genres || "").trim();
          const titleStr = String(item.title || catMeta.title || catMeta.name || ("Titel #" + tmdbNum)).trim();
          return {
            uid: canonicalId,
            media_id: canonicalId,
            contentType: isTv ? "series" : "movie",
            tmdbId: tmdbNum || canonicalId,
            folderId: isTv ? "cat_series" : "cat_movies",
            title: titleStr,
            year: rawYear || "K. A.",
            fsk: String(catMeta.fsk || "").trim(),
            vote_average: ratingNum,
            rating: ratingNum,
            poster_path: rawPoster,
            poster: rawPoster,
            genres: genresStr,
            addedAt: Number(item.added_at || rec.updated_at || 0),
            savedAt: Number(rec.updated_at || item.updated_at || 0)
          };
        });
      }

      function syncWishlistFromTelePortV1Client(opts = {}) {
        if (!window.TelePortCatalog || typeof window.TelePortCatalog.getActiveWatchlist !== "function") {
          return [];
        }
        const activeRecords = window.TelePortCatalog.getActiveWatchlist();
        const deletedSet = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
        const mappedItems = mapV1WatchlistRecordsToUiItemsClient(activeRecords).filter((it) => {
          if (!it) return false;
          if (deletedSet && deletedSet.size > 0) {
            const isTv = it.contentType === "series";
            if (deletedSet.has(it.media_id) || (isTv && deletedSet.has("s_" + String(it.tmdbId || "")))) {
              return false;
            }
          }
          if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
            if (!window.isMediaAllowedByActiveProfileClient(it, it.contentType === "series" ? "s" : "m", it.tmdbId)) {
              return false;
            }
          }
          return true;
        });
        state.cachedWishlistItems = mappedItems;
        if (typeof window.mergeLocalPlaylistsIntoStateClient === "function") {
          window.mergeLocalPlaylistsIntoStateClient();
        } else if (!Array.isArray(state.cachedWishlistFolders)) {
          state.cachedWishlistFolders = [];
        }
        const preservedEpKeys = [];
        savedKeysSet.forEach((k) => {
          if (String(k || "").startsWith("ep_")) preservedEpKeys.push(k);
        });
        savedKeysSet.clear();
        preservedEpKeys.forEach((k) => savedKeysSet.add(k));
        mappedItems.forEach((it) => {
          if (it && it.media_id) savedKeysSet.add(it.media_id);
        });
        savedKeysHydratedChatId = String(chatId || "v1");
        if (typeof syncRightMenuBadgesClient === "function") {
          syncRightMenuBadgesClient();
        }
        if (state.rightMenuTab === "wishlist" && typeof renderRightMenuSubPanelEntriesOnlyClient === "function") {
          renderRightMenuSubPanelEntriesOnlyClient(false);
        }
        if (!opts.skipWishlistViewRender && state.currentView === "wishlist" && typeof renderWishlistViewDomOnly === "function") {
          renderWishlistViewDomOnly();
        }
        return mappedItems;
      }

      window.toCanonicalMediaIdClient = toCanonicalMediaIdClient;
      window.toDomCardKeyClient = toDomCardKeyClient;
      window.isMediaSavedInWatchlistClient = isMediaSavedInWatchlistClient;
      window.isTelePortV1WatchlistAccessAllowedClient = isTelePortV1WatchlistAccessAllowedClient;
      window.mapV1WatchlistRecordsToUiItemsClient = mapV1WatchlistRecordsToUiItemsClient;
      window.syncWishlistFromTelePortV1Client = syncWishlistFromTelePortV1Client;

      function addRecentViewedItem(d, typeCode) {
        if (!d || !d.id) return;
        if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
          if (!window.isMediaAllowedByActiveProfileClient(d, typeCode === "s" ? "s" : "m", d.id)) {
            return;
          }
        }
        let posterUrl = "";
        if (d.poster_path) {
          posterUrl = String(d.poster_path).startsWith("http")
            ? d.poster_path
            : ("https://image.tmdb.org/t/p/w185" + d.poster_path);
        } else if (d.poster) {
          posterUrl = d.poster;
        }
        const rawYear = String(d.year || d.releaseDate || d.release_date || d.first_air_date || "").slice(0, 4);
        const cleanYear = /^[0-9]{4}$/.test(rawYear) ? rawYear : "";
        const cleanRating = Number(d.vote_average || d.rating || 0);
        const cleanFsk = String(d.fsk || "").trim();
        const entry = {
          id: Number(d.id),
          tmdbId: Number(d.id),
          type: typeCode === "s" ? "s" : "m",
          contentType: typeCode === "s" ? "series" : "movie",
          title: String(d.title || d.name || "Titel").slice(0, 80),
          poster: posterUrl,
          year: cleanYear || "K. A.",
          rating: cleanRating > 0 ? cleanRating : 0,
          fsk: cleanFsk || "K. A.",
          addedAt: Date.now()
        };
        const cap = typeof TP_HISTORY_LRU_MAX === "number" ? TP_HISTORY_LRU_MAX : 100;
        recentViewedList = [entry, ...recentViewedList.filter(x => !(x.id === entry.id && x.type === entry.type))].slice(0, cap);
        schedulePersistRecentViewedClient();
        refreshRecentViewedStripDom();
        syncRightMenuBadgesClient();
        if (state.rightMenuTab === "recent") {
          renderRightMenuSubPanelEntriesOnlyClient();
        }
      }

      let persistRecentViewedTimer = null;
      function schedulePersistRecentViewedClient() {
        if (persistRecentViewedTimer) clearTimeout(persistRecentViewedTimer);
        persistRecentViewedTimer = setTimeout(() => {
          persistRecentViewedTimer = null;
          const writeRecent = () => {
            if (typeof tpSafeLocalStorageSetClient === "function") {
              tpSafeLocalStorageSetClient("tma_recent_viewed", JSON.stringify(recentViewedList), { source: "recent_viewed" });
            } else {
              try { localStorage.setItem("tma_recent_viewed", JSON.stringify(recentViewedList)); } catch (_e) {}
            }
          };
          if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
            window.requestIdleCallback(writeRecent, { timeout: 1200 });
          } else {
            writeRecent();
          }
        }, 120);
      }

      function removeRecentViewedItem(ev, typeCode, id) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const tc = typeCode === "s" ? "s" : "m";
        const numId = Number(id);
        recentViewedList = recentViewedList.filter(x => !(x.type === tc && Number(x.id) === numId));
        schedulePersistRecentViewedClient();
        refreshRecentViewedStripDom();
        syncRightMenuBadgesClient();
        if (state.rightMenuTab === "recent") {
          renderRightMenuSubPanelContentClient(false);
        }
        showHudToast("🗑️ Aus „Zuletzt gesehen“ entfernt");
      }

      function clearAllRecentViewed() {
        recentViewedList = [];
        if (persistRecentViewedTimer) {
          clearTimeout(persistRecentViewedTimer);
          persistRecentViewedTimer = null;
        }
        try { localStorage.removeItem("tma_recent_viewed"); } catch (e) {}
        refreshRecentViewedStripDom();
        syncRightMenuBadgesClient();
        if (state.rightMenuTab === "recent") {
          renderRightMenuSubPanelContentClient(false);
        }
        showHudToast("🗑️ Verlauf „Zuletzt gesehen“ geleert");
      }

      function syncRightMenuBadgesClient() {
        const wlBadge = document.getElementById("tvElevBadgeWishlist");
        const recBadge = document.getElementById("tvElevBadgeRecent");
        const isKidsBadge = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
        const hasTombstonesBadge = Boolean(window._tpDeletedMediaIdsSet instanceof Set && window._tpDeletedMediaIdsSet.size > 0);
        let wlCount = 0;
        let recCount = 0;
        if (isKidsBadge || hasTombstonesBadge) {
          const wlSafe = typeof getRightMenuFilteredAndSortedItemsClient === "function"
            ? getRightMenuFilteredAndSortedItemsClient("wishlist")
            : null;
          const recSafe = typeof getRightMenuFilteredAndSortedItemsClient === "function"
            ? getRightMenuFilteredAndSortedItemsClient("recent")
            : null;
          wlCount = wlSafe ? Number(wlSafe.totalRaw || 0) : 0;
          recCount = recSafe ? Number(recSafe.totalRaw || 0) : 0;
        } else {
          const v1WlCount = (window.TelePortCatalog && typeof window.TelePortCatalog.getActiveWatchlist === "function")
            ? window.TelePortCatalog.getActiveWatchlist().length
            : -1;
          wlCount = v1WlCount >= 0
            ? v1WlCount
            : ((Array.isArray(state.cachedWishlistItems) && state.cachedWishlistItems.length > 0)
                ? state.cachedWishlistItems.length
                : savedKeysSet.size);
          recCount = Array.isArray(recentViewedList) ? recentViewedList.length : 0;
        }
        if (wlBadge) {
          wlBadge.textContent = String(wlCount);
          wlBadge.style.display = wlCount > 0 ? "inline-flex" : "none";
        }
        if (recBadge) {
          recBadge.textContent = String(recCount);
          recBadge.style.display = recCount > 0 ? "inline-flex" : "none";
        }
        const wlBtn = document.getElementById("tvElevBtnWishlist");
        const recBtn = document.getElementById("tvElevBtnRecent");
        if (wlBtn) wlBtn.classList.toggle("active-tab", state.rightMenuTab === "wishlist");
        if (recBtn) recBtn.classList.toggle("active-tab", state.rightMenuTab === "recent");
        const topWlBtn = document.getElementById("navBtnWishlist");
        if (topWlBtn) {
          const elev = document.getElementById("tvQuickJumpElevator");
          const isDrawerWlOpen = Boolean(
            state.rightMenuTab === "wishlist" &&
            elev &&
            !elev.classList.contains("is-dismissed") &&
            elev.classList.contains("has-subpanel")
          );
          topWlBtn.classList.toggle("is-unified-open", Boolean(isDrawerWlOpen || state.currentView === "wishlist"));
        }
      }

      function getRightMenuEraCatalogClient() {
        if (typeof ERA_OPTIONS_CLIENT !== "undefined" && Array.isArray(ERA_OPTIONS_CLIENT) && ERA_OPTIONS_CLIENT.length > 0) {
          return ERA_OPTIONS_CLIENT;
        }
        return [
          { id: "2020_plus", label: "2020+", min: 2020, max: 9999 },
          { id: "2010_2019", label: "2010 – 2019", min: 2010, max: 2019 },
          { id: "2000_2009", label: "2000 – 2009", min: 2000, max: 2009 },
          { id: "1990_1999", label: "1990 – 1999", min: 1990, max: 1999 },
          { id: "pre_1990", label: "Vor 1990", min: 0, max: 1989 }
        ];
      }

      function isRightMenuTvModeClient() {
        return Boolean(document.body && document.body.getAttribute("data-device") === "tv");
      }

      function getRightMenuPageSizeClient() {
        if (document.body && document.body.getAttribute("data-tv-profile") === "firetv") return 14;
        if (isRightMenuTvModeClient()) return 18;
        const rmConn = (typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection)) || null;
        if ((typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) || (rmConn && rmConn.saveData)) return 20;
        return 40;
      }

      function ensureRightMenuFilterStateClient() {
        if (!state.rmSort) state.rmSort = "added_desc";
        if (state.rmEra === undefined) state.rmEra = "";
        if (state.rmYear === undefined) state.rmYear = "";
        if (state.rmMinRating === undefined) state.rmMinRating = "";
        if (state.rmMaxRating === undefined) state.rmMaxRating = "";
        if (!state.rmFsk) state.rmFsk = "ALL";
        if (!state.rmLetter) state.rmLetter = "ALL";
        if (!state.rmType) state.rmType = "all";
        if (state.rmQuery === undefined) state.rmQuery = "";
        if (!state.rmRenderLimit || state.rmRenderLimit < 12) state.rmRenderLimit = getRightMenuPageSizeClient();
        if (state.rmAzExpanded === undefined) state.rmAzExpanded = false;
        if (state.rmAdvancedFiltersOpen === undefined) state.rmAdvancedFiltersOpen = false;
      }

      function countActiveRightMenuAdvancedFiltersClient() {
        ensureRightMenuFilterStateClient();
        let cnt = 0;
        if (state.rmType && state.rmType !== "all") cnt++;
        if (state.rmFsk && state.rmFsk !== "ALL") cnt++;
        if (state.rmYear && String(state.rmYear).trim()) cnt++;
        else if (state.rmEra) cnt++;
        if (state.rmMinRating !== "" || state.rmMaxRating !== "") cnt++;
        if (state.rmLetter && state.rmLetter !== "ALL") cnt++;
        return cnt;
      }

      function toggleRightMenuAdvancedFiltersClient() {
        ensureRightMenuFilterStateClient();
        state.rmAdvancedFiltersOpen = !state.rmAdvancedFiltersOpen;
        renderRightMenuSubPanelContentClient(false);
        if (shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          const btn = document.getElementById("rmFilterDrawerToggleBtn");
          if (btn) setSpatialFocus(btn, false, "down");
        }
      }
      window.toggleRightMenuAdvancedFiltersClient = toggleRightMenuAdvancedFiltersClient;

      function resetRightMenuFiltersClient() {
        state.rmSort = "added_desc";
        state.rmEra = "";
        state.rmYear = "";
        state.rmMinRating = "";
        state.rmMaxRating = "";
        state.rmFsk = "ALL";
        state.rmLetter = "ALL";
        state.rmType = "all";
        state.rmQuery = "";
        state.rmRenderLimit = getRightMenuPageSizeClient();
        renderRightMenuSubPanelContentClient(false);
      }

      function toggleRightMenuAzStripClient() {
        ensureRightMenuFilterStateClient();
        state.rmAzExpanded = !state.rmAzExpanded;
        renderRightMenuSubPanelContentClient(false);
        if (typeof setSpatialFocus === "function") {
          const azBtn = document.getElementById("rmAzToggleBtn");
          if (azBtn) setSpatialFocus(azBtn, false, "down");
        }
      }

      function normalizeItemFskNumberClient(rawFsk) {
        const s = String(rawFsk || "").trim();
        if (!s || s === "K. A.") return null;
        const m = s.match(/(?:^|[^0-9])(0|6|12|16|18)(?:$|[^0-9])/);
        return m ? m[1] : null;
      }

      function extractRightMenuItemYearClient(it) {
        const raw = String((it && (it.year || it.release_date || it.first_air_date || it.releaseDate)) || "");
        const m = raw.match(/(19[0-9]{2}|20[0-9]{2})/);
        return m ? Number(m[1]) : 0;
      }

      function getRightMenuFilteredAndSortedItemsClient(tabMode) {
        ensureRightMenuFilterStateClient();
        const isWishlist = tabMode === "wishlist";
        let rawList = [];
        if (isWishlist) {
          if (typeof window.mergeLocalPlaylistsIntoStateClient === "function") {
            window.mergeLocalPlaylistsIntoStateClient();
          }
          const allItems = Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : [];
          const folders = Array.isArray(state.cachedWishlistFolders) ? state.cachedWishlistFolders : [];
          const disabledFolderIds = new Set(folders.filter(f => f && f.enabled === false).map(f => f.id));
          const enabledItems = allItems.filter(i => i && (!i.folderId || !disabledFolderIds.has(i.folderId)));
          const curFolder = String(state.wlFolder || "root");
          if (curFolder === "root") {
            rawList = enabledItems;
          } else if (curFolder === "cat_movies") {
            rawList = enabledItems.filter(i => i.contentType === "movie" || i.folderId === "cat_movies");
          } else if (curFolder === "cat_series") {
            rawList = enabledItems.filter(i => i.contentType === "series" || i.contentType === "episode");
          } else {
            rawList = allItems.filter(i => i && String(i.folderId || "") === curFolder);
          }
        } else {
          rawList = Array.isArray(recentViewedList) ? recentViewedList.slice() : [];
        }

        let list = rawList.map((it, idx) => {
          const isEp = it.contentType === "episode";
          const isSer = it.contentType === "series" || isEp || it.type === "s";
          const tc = isSer ? "s" : "m";
          const targetId = Number(isEp ? it.seriesId : (it.tmdbId || it.id)) || 0;
          const yearNum = extractRightMenuItemYearClient(it);
          const ratingNum = Number(it.rating || it.vote_average || 0);
          const fskCode = normalizeItemFskNumberClient(it.fsk);
          const addedTs = Number(it.addedAt || 0) || (rawList.length - idx);
          return {
            _raw: it,
            uid: it.uid || (tc + "_" + targetId),
            tc,
            targetId,
            folderId: String(it.folderId || ""),
            title: String(it.title || "Titel"),
            poster: it.poster || "",
            yearNum,
            yearStr: yearNum > 0 ? String(yearNum) : "",
            ratingNum,
            fskCode,
            fskLabel: fskCode !== null ? ("FSK " + fskCode) : "",
            addedTs,
            epCount: Array.isArray(it.episodes) ? it.episodes.length : 0
          };
        });

        // Kinder-Profil (Fail-Closed: FSK 16, FSK 18 & unbekannte FSK "?" strikt blockieren) + Tombstones ausblenden
        const deletedSetRm = window._tpDeletedMediaIdsSet instanceof Set ? window._tpDeletedMediaIdsSet : null;
        if ((deletedSetRm && deletedSetRm.size > 0) || (typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient())) {
          list = list.filter((x) => {
            if (!x) return false;
            if (deletedSetRm && deletedSetRm.size > 0 && x.targetId > 0) {
              const canonId = (x.tc === "s" ? "tv_" : "m_") + String(x.targetId);
              if (deletedSetRm.has(canonId) || (x.tc === "s" && deletedSetRm.has("s_" + String(x.targetId)))) {
                return false;
              }
            }
            if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
              return window.isMediaAllowedByActiveProfileClient(x._raw || x, x.tc, x.targetId);
            }
            return true;
          });
        }
        const profileSafeTotalRaw = list.length;

        if (state.rmType === "m") {
          list = list.filter(x => x.tc === "m");
        } else if (state.rmType === "s") {
          list = list.filter(x => x.tc === "s");
        }

        const yrFilter = String(state.rmYear || "").replace(/[^0-9]/g, "").slice(0, 4);
        if (yrFilter) {
          if (yrFilter.length === 4) {
            const exactYr = Number(yrFilter);
            if (exactYr > 0) {
              list = list.filter(x => x.yearNum === exactYr);
            }
          } else {
            list = list.filter(x => x.yearStr && x.yearStr.startsWith(yrFilter));
          }
        } else if (state.rmEra) {
          const eraObj = getRightMenuEraCatalogClient().find(e => e.id === state.rmEra);
          if (eraObj) {
            list = list.filter(x => x.yearNum > 0 && x.yearNum >= eraObj.min && x.yearNum <= eraObj.max);
          }
        }

        const minR = state.rmMinRating !== "" && state.rmMinRating !== null ? Number(state.rmMinRating) : null;
        const maxR = state.rmMaxRating !== "" && state.rmMaxRating !== null ? Number(state.rmMaxRating) : null;
        if (minR !== null && !Number.isNaN(minR) && minR > 0) {
          list = list.filter(x => x.ratingNum >= minR);
        }
        if (maxR !== null && !Number.isNaN(maxR) && maxR < 10) {
          list = list.filter(x => x.ratingNum <= maxR);
        }

        if (state.rmFsk && state.rmFsk !== "ALL") {
          if (state.rmFsk === "?") {
            list = list.filter(x => x.fskCode === null);
          } else {
            const wantedFsk = String(state.rmFsk).replace(/[^0-9]/g, "");
            list = list.filter(x => x.fskCode === wantedFsk);
          }
        }

        const activeLetter = String(state.rmLetter || "ALL").toUpperCase();
        if (activeLetter && activeLetter !== "ALL") {
          list = list.filter(x => {
            const cleanTitle = x.title.trim().replace(/^[^a-zA-Z0-9äöüÄÖÜ]+/, "");
            const firstChar = (cleanTitle[0] || "").toUpperCase();
            if (activeLetter === "#") return !/^[A-ZÄÖÜ]$/.test(firstChar);
            if (activeLetter === "A" && firstChar === "Ä") return true;
            if (activeLetter === "O" && firstChar === "Ö") return true;
            if (activeLetter === "U" && firstChar === "Ü") return true;
            return firstChar === activeLetter;
          });
        }

        const q = String(state.rmQuery || "").trim().toLowerCase();
        if (q) {
          list = list.filter(x => x.title.toLowerCase().includes(q) || x.yearStr.includes(q));
        }

        const sortKey = state.rmSort || "added_desc";
        list.sort((a, b) => {
          if (sortKey === "added_asc") return a.addedTs - b.addedTs;
          if (sortKey === "added_desc") return b.addedTs - a.addedTs;
          if (sortKey === "rating_desc") return (b.ratingNum - a.ratingNum) || a.title.localeCompare(b.title, "de");
          if (sortKey === "rating_asc") return (a.ratingNum - b.ratingNum) || a.title.localeCompare(b.title, "de");
          if (sortKey === "year_desc") return (b.yearNum - a.yearNum) || a.title.localeCompare(b.title, "de");
          if (sortKey === "year_asc") return ((a.yearNum || 9999) - (b.yearNum || 9999)) || a.title.localeCompare(b.title, "de");
          if (sortKey === "title_asc") return a.title.localeCompare(b.title, "de");
          if (sortKey === "title_desc") return b.title.localeCompare(a.title, "de");
          return b.addedTs - a.addedTs;
        });

        return { items: list, totalRaw: profileSafeTotalRaw, rawList };
      }

      let _lastRightMenuSubPanelTab = null;
      const _lastRightMenuSubFocusByTab = {};

      function rememberRightMenuSubFocusClient(el) {
        if (!el || !state || !state.rightMenuTab) return;
        const subPanel = document.getElementById("rightMenuSubPanel");
        if (!subPanel || !subPanel.contains(el)) return;
        const card = (el.classList && el.classList.contains("rm-entry-card"))
          ? el
          : (el.closest ? el.closest(".rm-entry-card") : null);
        if (card) {
          const cards = Array.from(subPanel.querySelectorAll("#rmEntriesScrollMount .rm-entry-card"));
          const inlineBtns = el !== card ? Array.from(card.querySelectorAll(".btn")) : [];
          const btnIdx = el !== card ? inlineBtns.indexOf(el) : -1;
          _lastRightMenuSubFocusByTab[state.rightMenuTab] = {
            kind: "entry",
            rmKey: card.getAttribute("data-rm-key") || null,
            entryIdx: Math.max(0, cards.indexOf(card)),
            btnIdx
          };
          return;
        }
        const ltr = el.getAttribute ? el.getAttribute("data-rm-letter") : null;
        if (ltr) {
          _lastRightMenuSubFocusByTab[state.rightMenuTab] = { kind: "letter", letter: ltr };
          return;
        }
        const elId = el.id || null;
        if (elId && elId !== "rmSubBackBtn" && elId !== "rmHeaderResetBtn" && elId !== "rmYearClearBtn") {
          _lastRightMenuSubFocusByTab[state.rightMenuTab] = { kind: "id", id: elId };
        }
      }
      window.rememberRightMenuSubFocusClient = rememberRightMenuSubFocusClient;

      function focusRightMenuSubPanelBestTarget(ignoreSaved = false) {
        const subPanel = document.getElementById("rightMenuSubPanel");
        if (!subPanel) return false;
        const isPickableRmEl = (el) => Boolean(
          el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null
        );
        const tabKey = state.rightMenuTab;
        if (!ignoreSaved && tabKey && _lastRightMenuSubFocusByTab[tabKey]) {
          const saved = _lastRightMenuSubFocusByTab[tabKey];
          let restored = null;
          if (saved.kind === "entry") {
            let card = null;
            if (saved.rmKey && typeof CSS !== "undefined" && CSS.escape) {
              card = subPanel.querySelector('#rmEntriesScrollMount .rm-entry-card[data-rm-key="' + CSS.escape(saved.rmKey) + '"]');
            }
            if (!card && typeof saved.entryIdx === "number") {
              const allCards = subPanel.querySelectorAll("#rmEntriesScrollMount .rm-entry-card");
              if (allCards.length > 0) {
                card = allCards[Math.min(allCards.length - 1, Math.max(0, saved.entryIdx))];
              }
            }
            if (card) {
              if (typeof saved.btnIdx === "number" && saved.btnIdx >= 0) {
                const btns = card.querySelectorAll(".btn");
                if (btns[saved.btnIdx] && isPickableRmEl(btns[saved.btnIdx])) restored = btns[saved.btnIdx];
              }
              if (!restored && isPickableRmEl(card)) restored = card;
            }
          } else if (saved.kind === "letter" && saved.letter && typeof CSS !== "undefined" && CSS.escape) {
            const chip = subPanel.querySelector('.rm-az-chip[data-rm-letter="' + CSS.escape(saved.letter) + '"]');
            if (isPickableRmEl(chip)) restored = chip;
          } else if (saved.kind === "id" && saved.id) {
            const byId = document.getElementById(saved.id);
            if (byId && subPanel.contains(byId) && isPickableRmEl(byId)) restored = byId;
          }
          if (restored && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(restored, true, "left");
            return true;
          }
        }
        const prioritySelectors = [
          "#rmEntriesScrollMount .rm-entry-card",
          "#rmLoadMoreBtn",
          "#rmSortSelect",
          "#rmTypeSelect",
          "#rmFskSelect",
          "#rmEraSelect",
          "#rmYearInput",
          "#rmQueryInput",
          "#rmAzToggleBtn",
          ".rm-az-chip",
          "#rmSubBackBtn"
        ];
        for (let i = 0; i < prioritySelectors.length; i++) {
          const hit = subPanel.querySelector(prioritySelectors[i]);
          if (isPickableRmEl(hit) && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(hit, true, "left");
            return true;
          }
        }
        return false;
      }
      window.focusRightMenuSubPanelBestTarget = focusRightMenuSubPanelBestTarget;

      async function toggleRightMenuSubPanelClient(tabName, jumpFocusIntoPanel = false) {
        const elev = document.getElementById("tvQuickJumpElevator");
        if (!elev) return;
        elev.classList.remove("is-dismissed");
        const isPreviewReq = jumpFocusIntoPanel === "preview";
        const alreadyOpenSameTab = Boolean(state.rightMenuTab === tabName && elev.classList.contains("has-subpanel"));
        if (alreadyOpenSameTab) {
          if (isPreviewReq) return;
          if (jumpFocusIntoPanel) {
            focusRightMenuSubPanelBestTarget(false);
            return;
          }
          closeRightMenuSubPanelClient(shouldUseAutoSpatialFocusClient());
          return;
        }
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && state.rightMenuTab) {
          rememberRightMenuSubFocusClient(currentSpatialEl);
        }
        state.rightMenuTab = tabName;
        ensureRightMenuFilterStateClient();
        state.rmRenderLimit = getRightMenuPageSizeClient();
        if (tabName === "wishlist" && typeof syncWishlistFromTelePortV1Client === "function") {
          syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
        }
        elev.classList.add("has-subpanel", "is-visible", "is-hover-expanded");
        syncRightMenuBadgesClient();
        const shouldAutoJump = !isPreviewReq && Boolean(jumpFocusIntoPanel || shouldUseAutoSpatialFocusClient());
        renderRightMenuSubPanelContentClient(shouldAutoJump && shouldUseAutoSpatialFocusClient());
        syncTelegramBackButtonClient();

        if (tabName === "wishlist" && isTelePortV1WatchlistAccessAllowedClient()) {
          if (typeof window.ensureWishlistDataCachedClient === "function") {
            const res = await window.ensureWishlistDataCachedClient({
              onUpdated: () => {
                syncRightMenuBadgesClient();
                if (state.rightMenuTab === "wishlist") {
                  renderRightMenuSubPanelEntriesOnlyClient(true);
                }
              }
            });
            if (res && res.ok && !res.changed) {
              syncRightMenuBadgesClient();
            }
          }
        }
      }

      function clearRightMenuSubPanelDomClient() {
        window._rmLastFilteredItems = null;
        window._rmLastRenderedCount = 0;
        const subPanel = document.getElementById("rightMenuSubPanel");
        if (subPanel && subPanel.firstElementChild) {
          tpClearElClient(subPanel);
        }
      }

      function closeRightMenuSubPanelClient(returnFocusToTabBtn = false) {
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && state.rightMenuTab) {
          rememberRightMenuSubFocusClient(currentSpatialEl);
        }
        const prevTab = state.rightMenuTab;
        state.rightMenuTab = null;
        const elev = document.getElementById("tvQuickJumpElevator");
        if (elev) {
          elev.classList.remove("has-subpanel");
        }
        clearRightMenuSubPanelDomClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        syncRightMenuBadgesClient();
        if (returnFocusToTabBtn && prevTab && shouldUseAutoSpatialFocusClient()) {
          const btnId = prevTab === "wishlist" ? "tvElevBtnWishlist" : "tvElevBtnRecent";
          const btn = document.getElementById(btnId);
          if (btn && typeof setSpatialFocus === "function") {
            setSpatialFocus(btn, false, "right");
          }
        } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.closest && currentSpatialEl.closest("#rightMenuSubPanel")) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
        syncTelegramBackButtonClient();
      }

      const SIDE_MENU_HOVER_OPEN_DELAY_MS = 280;
      let leftEdgeHoverOpenTimer = null;
      let rightEdgeHoverOpenTimer = null;

      function isDetailLowerZoneActiveClient() {
        const modalRoot = document.getElementById("modalRoot");
        if (!modalRoot || !modalRoot.firstElementChild) return false;
        if (modalRoot.querySelector && modalRoot.querySelector(".tp-overlay-backdrop")) return false;
        const detailBody = document.getElementById("detailContentBodyEl");
        if (!detailBody) return false;
        if (document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        if (document.body && document.body.classList.contains("tp-detail-lower-zone")) return true;
        const curtainEl = document.getElementById("detailCurtainShell");
        if (document.body && document.body.classList.contains("detail-scrolled")) return true;
        if (curtainEl && curtainEl.classList.contains("is-collapsed")) return true;
        const vhNow = window.innerHeight || document.documentElement.clientHeight || 0;
        if (vhNow > 0 && typeof detailBody.getBoundingClientRect === "function") {
          return detailBody.getBoundingClientRect().top < vhNow * 0.62;
        }
        return false;
      }
      window.isDetailLowerZoneActiveClient = isDetailLowerZoneActiveClient;

      function canTriggerSideMenuEdgeHoverClient() {
        if (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus())) return false;
        if (document.body && document.body.classList.contains("in-hero-slider")) return false;
        if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        if (document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        const modalRoot = document.getElementById("modalRoot");
        if (modalRoot && modalRoot.firstElementChild) {
          if (modalRoot.querySelector && modalRoot.querySelector(".tp-overlay-backdrop")) return false;
          if (!isDetailLowerZoneActiveClient()) return false;
        }
        if (document.getElementById("customDialogRoot")?.firstElementChild) return false;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return false;
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("pageJumpModalRoot")?.firstElementChild) return false;
        const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
        if (manual900mEl && manual900mEl.style.display && manual900mEl.style.display !== "none") return false;
        if (
          document.getElementById("tpWebStreamPlayerOverlay") ||
          document.getElementById("tpWebCodecHintOverlay") ||
          document.getElementById("tpMtprotoLoginModalOverlay") ||
          document.getElementById("tpEmergencyVaultConfigOverlay") ||
          document.getElementById("tpLocalTmdbFallbackOverlay") ||
          document.getElementById("tpSecureContextGuardModal") ||
          document.getElementById("tpTofuDiagnosisModalOverlay") ||
          document.getElementById("tpBotNotStartedModal") ||
          document.getElementById("tpVaultOpenBrowserModal") ||
          document.getElementById("tpV1KeyringModalOverlay")
        ) return false;
        return true;
      }

      function cancelLeftEdgeHoverOpenClient() {
        if (leftEdgeHoverOpenTimer) {
          clearTimeout(leftEdgeHoverOpenTimer);
          leftEdgeHoverOpenTimer = null;
        }
      }

      function cancelRightEdgeHoverOpenClient() {
        if (rightEdgeHoverOpenTimer) {
          clearTimeout(rightEdgeHoverOpenTimer);
          rightEdgeHoverOpenTimer = null;
        }
      }

      function cancelSideMenuHoverTimersClient() {
        cancelLeftEdgeHoverOpenClient();
        cancelRightEdgeHoverOpenClient();
      }

      function scheduleLeftEdgeHoverOpenClient() {
        cancelLeftEdgeHoverOpenClient();
        if (state.sidebarOpen || !canTriggerSideMenuEdgeHoverClient()) return;
        leftEdgeHoverOpenTimer = setTimeout(() => {
          leftEdgeHoverOpenTimer = null;
          if (state.sidebarOpen || !canTriggerSideMenuEdgeHoverClient()) return;
          const edgeEl = document.getElementById("catalogEdgeTriggerLeft");
          if (edgeEl && !edgeEl.matches(":hover")) return;
          toggleFilterSidebar();
        }, SIDE_MENU_HOVER_OPEN_DELAY_MS);
      }

      function scheduleRightEdgeHoverOpenClient() {
        cancelRightEdgeHoverOpenClient();
        if (Date.now() < (window.__rmDismissedUntil || 0)) return;
        if (!canTriggerSideMenuEdgeHoverClient()) return;
        const elev = document.getElementById("tvQuickJumpElevator");
        if (elev && (elev.classList.contains("is-hover-expanded") || elev.classList.contains("has-subpanel"))) return;
        rightEdgeHoverOpenTimer = setTimeout(() => {
          rightEdgeHoverOpenTimer = null;
          if (Date.now() < (window.__rmDismissedUntil || 0)) return;
          if (!canTriggerSideMenuEdgeHoverClient()) return;
          const edgeEl = document.getElementById("catalogEdgeTriggerRight");
          if (edgeEl && !edgeEl.matches(":hover")) return;
          openRightMenuOverlayClient(false);
        }, SIDE_MENU_HOVER_OPEN_DELAY_MS);
      }

      if (typeof window !== "undefined" && !window._sideMenuHoverGuardsBound) {
        window._sideMenuHoverGuardsBound = true;
        window.addEventListener("blur", cancelSideMenuHoverTimersClient);
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) cancelSideMenuHoverTimersClient();
        });
        document.documentElement.addEventListener("mouseleave", cancelSideMenuHoverTimersClient);
      }

      let sideEdgeHintsFadeTimer = null;

      function triggerSideEdgeHintsAutoFadeClient(durationMs = 2500, reason = "close") {
        if (reason === "intro") {
          if (window._sideEdgeIntroHintShown) return;
          window._sideEdgeIntroHintShown = true;
        }
        const leftEdge = document.getElementById("catalogEdgeTriggerLeft");
        const rightEdge = document.getElementById("catalogEdgeTriggerRight");
        if (!leftEdge && !rightEdge) return;
        if (document.body && document.body.classList.contains("in-hero-slider")) return;
        const modalRootHint = document.getElementById("modalRoot");
        if (modalRootHint && modalRootHint.firstElementChild && !isDetailLowerZoneActiveClient()) return;
        if (leftEdge) leftEdge.classList.add("is-edge-hint-visible");
        if (rightEdge) rightEdge.classList.add("is-edge-hint-visible");
        if (sideEdgeHintsFadeTimer) {
          clearTimeout(sideEdgeHintsFadeTimer);
          sideEdgeHintsFadeTimer = null;
        }
        const safeMs = Math.max(800, Number(durationMs) || 2500);
        sideEdgeHintsFadeTimer = setTimeout(() => {
          sideEdgeHintsFadeTimer = null;
          const lEl = document.getElementById("catalogEdgeTriggerLeft");
          const rEl = document.getElementById("catalogEdgeTriggerRight");
          if (lEl) lEl.classList.remove("is-edge-hint-visible");
          if (rEl) rEl.classList.remove("is-edge-hint-visible");
        }, safeMs);
      }

      function openRightMenuOverlayClient(forceImmediate = false) {
        cancelRightEdgeHoverOpenClient();
        if (!forceImmediate && Date.now() < (window.__rmDismissedUntil || 0)) return;
        if (document.body.classList.contains("in-hero-slider")) return;
        const elev = document.getElementById("tvQuickJumpElevator");
        if (!elev) return;
        if (typeof closeSearchGenreDropdownOverlay === "function") {
          closeSearchGenreDropdownOverlay(false);
        }
        if (typeof closeSearchAutocompleteBoxClient === "function") {
          closeSearchAutocompleteBoxClient();
        }
        const topSearchInp = document.getElementById("searchInput");
        if (topSearchInp && document.activeElement === topSearchInp && typeof topSearchInp.blur === "function") {
          try { topSearchInp.blur(); } catch (_e) {}
        }
        if (state.sidebarOpen && typeof closeFilterSidebar === "function") {
          closeFilterSidebar(true);
        }
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !elev.contains(currentSpatialEl) && document.body.contains(currentSpatialEl)) {
          if (typeof lastElevatorReturnEl !== "undefined" && !lastElevatorReturnEl) {
            lastElevatorReturnEl = currentSpatialEl;
          }
        }
        window.__rmDismissedUntil = 0;
        const elevBackdropOpen = document.getElementById("elevatorBackdrop");
        const needsForcedOverlay = Boolean(
          document.body &&
          (document.body.classList.contains("in-hero-slider") || document.body.classList.contains("tp-modal-open"))
        );
        elev.classList.remove("is-dismissed");
        elev.classList.toggle("is-forced-overlay", needsForcedOverlay);
        if (elevBackdropOpen) {
          elevBackdropOpen.classList.toggle("is-forced-overlay", needsForcedOverlay);
        }
        elev.classList.add("is-visible", "is-hover-expanded");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncRightMenuBadgesClient === "function") {
          syncRightMenuBadgesClient();
        }
        if (forceImmediate && shouldUseAutoSpatialFocusClient()) {
          const hasFocusInside = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && elev.contains(currentSpatialEl));
          if (!hasFocusInside && typeof setSpatialFocus === "function") {
            const targetBtn = elev.classList.contains("has-subpanel")
              ? null
              : (document.getElementById("tvElevBtnWishlist") || document.getElementById("tvElevBtnSearch") || elev.querySelector(".tv-elevator-btn"));
            if (elev.classList.contains("has-subpanel")) {
              focusRightMenuSubPanelBestTarget(false);
            } else if (targetBtn) {
              setSpatialFocus(targetBtn, false, "right");
            }
          }
        }
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        syncTelegramBackButtonClient();
      }

      function closeRightMenuOverlayClient(ev = null, suppressHoverUntilLeave = true) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const elev = document.getElementById("tvQuickJumpElevator");
        const elevBackdrop = document.getElementById("elevatorBackdrop");
        const wasOpen = Boolean(
          elev && (
            elev.classList.contains("has-subpanel") ||
            elev.classList.contains("is-visible") ||
            elev.classList.contains("is-hover-expanded")
          )
        );
        state.rightMenuTab = null;
        if (elevBackdrop) {
          elevBackdrop.classList.remove("is-forced-overlay");
        }
        if (elev) {
          elev.classList.remove("has-subpanel", "is-visible", "is-hover-expanded", "is-forced-overlay");
          if (suppressHoverUntilLeave) {
            window.__rmDismissedUntil = Date.now() + 650;
            elev.classList.add("is-dismissed");
            clearTimeout(window.__rmDismissFallbackTimer);
            window.__rmDismissFallbackTimer = setTimeout(() => {
              const curElev = document.getElementById("tvQuickJumpElevator");
              const edgeEl = document.getElementById("catalogEdgeTriggerRight");
              if (curElev && !curElev.matches(":hover") && !(edgeEl && edgeEl.matches(":hover"))) {
                curElev.classList.remove("is-dismissed");
              }
            }, 680);
          }
          if (document.activeElement && elev.contains(document.activeElement) && typeof document.activeElement.blur === "function") {
            try { document.activeElement.blur(); } catch (e) {}
          }
          elev.querySelectorAll(".spatial-focus").forEach(el => el.classList.remove("spatial-focus"));
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && elev.contains(currentSpatialEl)) {
            currentSpatialEl = null;
          }
        }
        syncRightMenuBadgesClient();
        clearRightMenuSubPanelDomClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (wasOpen && suppressHoverUntilLeave) {
          triggerSideEdgeHintsAutoFadeClient(2500, "close");
        }
        if (typeof window.__tpResetAllTouchScrollLocksClient === "function") {
          try { window.__tpResetAllTouchScrollLocksClient(); } catch (_rlErr) {}
        } else if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          syncTelePortBodyUiStateClassesClient();
        }
        syncTelegramBackButtonClient();
      }

      function selectUnifiedWishlistFolderClient(folderId) {
        const nextFolder = String(folderId || "root");
        state.wlFolder = nextFolder;
        state.rmRenderLimit = getRightMenuPageSizeClient();
        if (state.rightMenuTab === "wishlist") {
          renderRightMenuSubPanelContentClient(false);
        }
        if (state.currentView === "wishlist" && typeof renderWishlistViewDomOnly === "function") {
          renderWishlistViewDomOnly();
        }
      }
      window.selectUnifiedWishlistFolderClient = selectUnifiedWishlistFolderClient;

      async function openUnifiedWishlistHubClient(opts = {}) {
        const options = (opts && typeof opts === "object") ? opts : {};
        const elev = document.getElementById("tvQuickJumpElevator");
        const elevBackdrop = document.getElementById("elevatorBackdrop");
        if (!elev) {
          if (typeof loadWishlist === "function") loadWishlist(options.folderId || state.wlFolder || "root");
          return;
        }
        const alreadyOpenWl = Boolean(
          state.rightMenuTab === "wishlist" &&
          !elev.classList.contains("is-dismissed") &&
          elev.classList.contains("has-subpanel")
        );
        if (alreadyOpenWl && !options.forceOpen && !options.folderId) {
          closeRightMenuOverlayClient(null, true);
          return;
        }
        if (options.folderId) {
          state.wlFolder = String(options.folderId);
        }
        if (state.sidebarOpen && typeof closeFilterSidebar === "function") {
          closeFilterSidebar(true);
        }
        if (typeof closeSearchGenreDropdownOverlay === "function") {
          closeSearchGenreDropdownOverlay(false);
        }
        if (typeof closeSearchAutocompleteBoxClient === "function") {
          closeSearchAutocompleteBoxClient();
        }
        cancelRightEdgeHoverOpenClient();
        window.__rmDismissedUntil = 0;
        const needsForcedOverlay = Boolean(
          document.body &&
          (document.body.classList.contains("in-hero-slider") || document.body.classList.contains("tp-modal-open"))
        );
        elev.classList.remove("is-dismissed");
        elev.classList.toggle("is-forced-overlay", needsForcedOverlay);
        if (elevBackdrop) {
          elevBackdrop.classList.toggle("is-forced-overlay", needsForcedOverlay);
        }
        elev.classList.add("is-visible", "is-hover-expanded");
        if (state.rightMenuTab === "wishlist" && elev.classList.contains("has-subpanel")) {
          renderRightMenuSubPanelContentClient(false);
          syncRightMenuBadgesClient();
          return;
        }
        await toggleRightMenuSubPanelClient("wishlist", true);
        syncRightMenuBadgesClient();
      }
      window.openUnifiedWishlistHubClient = openUnifiedWishlistHubClient;

      // Touch-Wischgesten für linke & rechte Sidebar mit strengem Fehlauslösungs-Schutz:
      // - Öffnen nur direkt am schmalen Bildschirmrand (<= 30px), nur bei streng waagerechtem, bewusstem Wisch (Winkel-Lock, Mindestweg, max. 650ms)
      // - Schließen nur bei klar waagerechtem Wisch zur jeweiligen Randseite (2-stufig: erst Untermenü, dann Sidebar)
      // - Blockiert automatisch bei Modals, Hero-Slider, Suchfeld, vertikalem Scrollen, Multi-Touch & horizontal scrollbaren Leisten
      (function initSidebarTouchSwipeGesturesClient() {
        if (typeof window === "undefined" || window.__tpSidebarTouchSwipeBound) return;
        const isTvNoTouchSidebar = Boolean(typeof document !== "undefined" && document.body && document.body.getAttribute("data-device") === "tv");
        if (isTvNoTouchSidebar) return;
        window.__tpSidebarTouchSwipeBound = true;

        const EDGE_ZONE_PX = 30;
        const TOP_SAFE_Y = 64;
        const BOTTOM_SAFE_MARGIN = 40;
        const ANGLE_LOCK_MIN_MOVE = 12;
        const MIN_HORIZ_RATIO = 1.85;
        const MAX_VERTICAL_DRIFT = 42;
        const OPEN_MIN_DX = 68;
        const OPEN_FLICK_DX = 48;
        const OPEN_FLICK_VEL = 0.42;
        const CLOSE_MIN_DX = 72;
        const CLOSE_FLICK_DX = 52;
        const CLOSE_FLICK_VEL = 0.45;
        const MAX_GESTURE_MS = 650;

        let swipe = null;

        const hasBlockingOverlayForEdgeOpen = () => {
          if (window.__tpRandomPullActive) return true;
          if (document.body && document.body.classList.contains("in-hero-slider")) return true;
          if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) return true;
          if (document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode")) return true;
          const modalRoot = document.getElementById("modalRoot");
          if (modalRoot && modalRoot.firstElementChild) {
            if (modalRoot.querySelector && modalRoot.querySelector(".tp-overlay-backdrop")) return true;
            if (!isDetailLowerZoneActiveClient()) return true;
          }
          if (document.getElementById("lightboxRoot")?.firstElementChild) return true;
          if (document.getElementById("customDialogRoot")?.firstElementChild) return true;
          if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return true;
          if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return true;
          if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return true;
          const manual900m = document.getElementById("manualNoTmdbConfirmModalOverlay");
          if (manual900m && manual900m.style.display && manual900m.style.display !== "none") return true;
          if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return true;
          if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return true;
          if (document.getElementById("topUnifiedBar")?.classList.contains("mobile-search-expanded")) return true;
          if (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient()) return true;
          return false;
        };

        const isInteractiveOrHorizScrollTarget = (targetEl, stopAtEl) => {
          let node = targetEl;
          while (node && node !== document.body && node !== stopAtEl) {
            if (node.nodeType === 1) {
              const tag = (node.tagName || "").toUpperCase();
              if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
              if (node.scrollWidth > node.clientWidth + 8) {
                const ovX = window.getComputedStyle(node).overflowX;
                if (ovX === "auto" || ovX === "scroll") return true;
              }
            }
            node = node.parentElement;
          }
          return false;
        };

        const isCoverOverviewSidebarGestureTarget = (targetEl) => {
          if (hasBlockingOverlayForEdgeOpen()) return false;
          if (!targetEl || !targetEl.closest) return false;
          if (targetEl.closest("#heroStageEl, .hero, .hero-stage-wrap, #detailCurtainShell, #detailHeroStageEl, #topUnifiedBar, .floating-filter-bar, .ff-controls-grid, .worlds-portal-tray, #filterSidebarDrawer, #tvQuickJumpElevator, .tp-cw-scroll, .detail-cast-row, .detail-similar-row, .episodes-row")) {
            return false;
          }
          if (isInteractiveOrHorizScrollTarget(targetEl, document.body)) return false;
          if (isDetailLowerZoneActiveClient()) {
            return Boolean(targetEl.closest("#detailContentBodyEl, .modal, .modal-backdrop"));
          }
          const inCatalogSurface = Boolean(
            targetEl.closest("#resultsGridContainer, #appRoot, .section, .grid, .card") ||
            targetEl === document.body ||
            targetEl === document.documentElement
          );
          if (!inCatalogSurface) return false;
          const heroEl = document.getElementById("heroStageEl");
          if (heroEl && heroEl.offsetParent !== null && !heroEl.classList.contains("is-hero-collapsed")) {
            const hRect = heroEl.getBoundingClientRect();
            const vhNow = window.innerHeight || document.documentElement.clientHeight || 0;
            if (hRect.height > 120 && hRect.bottom > vhNow * 0.72 && !targetEl.closest("#resultsGridContainer")) {
              return false;
            }
          }
          return true;
        };

        const getSidebarOpenStatesForGesture = () => {
          const sbDrawer = document.getElementById("filterSidebarDrawer");
          const isLeftOpen = Boolean((state && state.sidebarOpen) || (sbDrawer && sbDrawer.classList.contains("open")));
          const elev = document.getElementById("tvQuickJumpElevator");
          const isRightOpen = Boolean(
            elev &&
            !elev.classList.contains("is-dismissed") &&
            (elev.classList.contains("has-subpanel") || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded"))
          );
          return { sbDrawer, isLeftOpen, elev, isRightOpen };
        };

        document.addEventListener("touchstart", (ev) => {
          swipe = null;
          if (!ev.touches || ev.touches.length !== 1) return;
          const t = ev.touches[0];
          const x = t.clientX;
          const y = t.clientY;
          const vw = window.innerWidth || document.documentElement.clientWidth || 0;
          const vh = window.innerHeight || document.documentElement.clientHeight || 0;
          if (vw <= 0 || vh <= 0) return;

          const { sbDrawer, isLeftOpen, elev, isRightOpen } = getSidebarOpenStatesForGesture();

          // Fall 1: Linke Sidebar ist offen -> Wisch nach LINKS schließt (erst Subpanel, dann Sidebar)
          if (isLeftOpen) {
            const target = ev.target;
            const inDrawer = Boolean(target && target.closest && target.closest("#filterSidebarDrawer"));
            const inBackdrop = Boolean(target && target.closest && target.closest("#sidebarBackdrop"));
            if (!inDrawer && !inBackdrop) return;
            if (inDrawer && isInteractiveOrHorizScrollTarget(target, sbDrawer)) return;
            const startedInSub = Boolean(target && target.closest && target.closest("#sidebarRightSubPanel"));
            swipe = {
              mode: "close-left",
              startedInSub,
              startX: x,
              startY: y,
              startTime: performance.now(),
              lockedHorizontal: false,
              aborted: false
            };
            return;
          }

          // Fall 2: Rechte Sidebar ist offen -> Wisch nach RECHTS schließt (gespiegelt: erst Subpanel, dann Sidebar)
          if (isRightOpen) {
            const target = ev.target;
            const inElev = Boolean(target && target.closest && target.closest("#tvQuickJumpElevator"));
            const inBackdrop = Boolean(target && target.closest && target.closest("#elevatorBackdrop"));
            if (!inElev && !inBackdrop) return;
            if (inElev && isInteractiveOrHorizScrollTarget(target, elev)) return;
            const startedInSub = Boolean(target && target.closest && target.closest("#rightMenuSubPanel"));
            swipe = {
              mode: "close-right",
              startedInSub,
              startX: x,
              startY: y,
              startTime: performance.now(),
              lockedHorizontal: false,
              aborted: false
            };
            return;
          }

          // Fall 3: Keine Sidebar offen -> Öffnen am Bildschirmrand ODER überall in der Cover-Übersicht (NICHT im Hero-Slider!)
          if (y < TOP_SAFE_Y || y > vh - BOTTOM_SAFE_MARGIN) return;
          if (hasBlockingOverlayForEdgeOpen()) return;
          const target = ev.target;
          if (target && target.closest && target.closest("#heroStageEl, .hero, .hero-stage-wrap, #detailCurtainShell, #detailHeroStageEl, #topUnifiedBar")) return;
          if (isInteractiveOrHorizScrollTarget(target, document.body)) return;

          if (x <= EDGE_ZONE_PX) {
            swipe = {
              mode: "open-left",
              startX: x,
              startY: y,
              startTime: performance.now(),
              lockedHorizontal: false,
              aborted: false
            };
          } else if (x >= vw - EDGE_ZONE_PX) {
            swipe = {
              mode: "open-right",
              startX: x,
              startY: y,
              startTime: performance.now(),
              lockedHorizontal: false,
              aborted: false
            };
          } else if (isCoverOverviewSidebarGestureTarget(target)) {
            swipe = {
              mode: "cover-swipe",
              coverDir: null,
              startX: x,
              startY: y,
              startTime: performance.now(),
              lockedHorizontal: false,
              aborted: false
            };
          }
        }, { passive: true });

        document.addEventListener("touchmove", (ev) => {
          if (!swipe || swipe.aborted) return;
          if (!ev.touches || ev.touches.length !== 1) {
            swipe.aborted = true;
            return;
          }
          const t = ev.touches[0];
          const dx = t.clientX - swipe.startX;
          const dy = t.clientY - swipe.startY;
          const absDx = Math.abs(dx);
          const absDy = Math.abs(dy);

          // Vertikales Scrollen oder zu große vertikale Abweichung bricht die Geste sofort ab
          if (absDy > MAX_VERTICAL_DRIFT) {
            swipe.aborted = true;
            return;
          }

          if (!swipe.lockedHorizontal) {
            const minMovePx = swipe.mode === "cover-swipe" ? 22 : ANGLE_LOCK_MIN_MOVE;
            const minRatio = swipe.mode === "cover-swipe" ? 2.25 : MIN_HORIZ_RATIO;
            if (absDx < minMovePx && absDy < minMovePx) return;
            if (absDx < absDy * minRatio) {
              swipe.aborted = true;
              return;
            }
            if (swipe.mode === "cover-swipe") {
              swipe.coverDir = dx > 0 ? "open-left" : "open-right";
              swipe.lockedHorizontal = true;
              if (ev.cancelable) ev.preventDefault();
              return;
            }
            const wantsRight = swipe.mode === "open-left" || swipe.mode === "close-right";
            const rightDir = wantsRight ? (dx > 0) : (dx < 0);
            if (!rightDir) {
              swipe.aborted = true;
              return;
            }
            swipe.lockedHorizontal = true;
            if (ev.cancelable) ev.preventDefault();
          } else {
            // Auch nach dem Lock muss die Richtung klar horizontal bleiben
            if (absDx < absDy * 1.45) {
              swipe.aborted = true;
            } else if (swipe.mode === "cover-swipe") {
              const wantsRight = swipe.coverDir === "open-left";
              if ((wantsRight && dx <= 0) || (!wantsRight && dx >= 0)) {
                swipe.aborted = true;
              } else if (ev.cancelable) {
                ev.preventDefault();
              }
            } else if (ev.cancelable) {
              ev.preventDefault();
            }
          }
        }, { passive: false });

        document.addEventListener("touchend", (ev) => {
          const cur = swipe;
          swipe = null;
          if (!cur || cur.aborted || !cur.lockedHorizontal) return;
          if (!ev.changedTouches || !ev.changedTouches[0]) return;

          const t = ev.changedTouches[0];
          const dx = t.clientX - cur.startX;
          const dy = t.clientY - cur.startY;
          const absDx = Math.abs(dx);
          const absDy = Math.abs(dy);
          const dt = Math.max(16, performance.now() - cur.startTime);
          if (dt > MAX_GESTURE_MS || absDy > MAX_VERTICAL_DRIFT || absDx < absDy * MIN_HORIZ_RATIO) return;
          const velocity = absDx / dt;
          const effectiveMode = cur.mode === "cover-swipe" ? cur.coverDir : cur.mode;

          if (effectiveMode === "open-left") {
            if (dx > 0 && (absDx >= OPEN_MIN_DX || (absDx >= OPEN_FLICK_DX && velocity >= OPEN_FLICK_VEL))) {
              if (!state.sidebarOpen && !hasBlockingOverlayForEdgeOpen() && typeof toggleFilterSidebar === "function") {
                if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
                toggleFilterSidebar();
              }
            }
          } else if (effectiveMode === "open-right") {
            if (dx < 0 && (absDx >= OPEN_MIN_DX || (absDx >= OPEN_FLICK_DX && velocity >= OPEN_FLICK_VEL))) {
              if (!hasBlockingOverlayForEdgeOpen() && typeof openRightMenuOverlayClient === "function") {
                if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
                openRightMenuOverlayClient(true);
              }
            }
          } else if (effectiveMode === "close-left") {
            if (dx < 0 && (absDx >= CLOSE_MIN_DX || (absDx >= CLOSE_FLICK_DX && velocity >= CLOSE_FLICK_VEL))) {
              const sbDrawer = document.getElementById("filterSidebarDrawer");
              const hasSub = Boolean(state.sidebarTab || (sbDrawer && sbDrawer.classList.contains("has-subpanel")));
              if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
              if (cur.startedInSub && hasSub && typeof closeSidebarSubPanelToMain === "function") {
                closeSidebarSubPanelToMain();
              } else if (typeof closeFilterSidebar === "function") {
                closeFilterSidebar();
              }
            }
          } else if (effectiveMode === "close-right") {
            if (dx > 0 && (absDx >= CLOSE_MIN_DX || (absDx >= CLOSE_FLICK_DX && velocity >= CLOSE_FLICK_VEL))) {
              const elev = document.getElementById("tvQuickJumpElevator");
              const hasSub = Boolean(state.rightMenuTab || (elev && elev.classList.contains("has-subpanel")));
              if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
              if (cur.startedInSub && hasSub && typeof closeRightMenuSubPanelClient === "function") {
                closeRightMenuSubPanelClient(false);
              } else if (typeof closeRightMenuOverlayClient === "function") {
                closeRightMenuOverlayClient(null, true);
              }
            }
          }
        }, { passive: true });

        document.addEventListener("touchcancel", () => {
          swipe = null;
        }, { passive: true });
        window.addEventListener("blur", () => {
          swipe = null;
        });

        // Horizontales Trackpad-/Mausrad-Scrollen in der Cover-Übersicht (NICHT im Hero-Slider!) öffnet linke / rechte Sidebar
        // WICHTIG: passive: false + preventDefault() blockiert Browser-Zurück/Vorwärts-Navigation (inkl. Trackpad-Momentum-Auslauf)!
        let wheelAccumDx = 0;
        let wheelLastEventAt = 0;
        let wheelCooldownUntil = 0;
        const WHEEL_TRIGGER_DX = 56;
        const WHEEL_CLOSE_TRIGGER_DX = 64;
        const WHEEL_IDLE_RESET_MS = 220;
        const WHEEL_COOLDOWN_MS = 680;

        document.addEventListener("wheel", (ev) => {
          if (!ev || ev.ctrlKey) return;
          const rawDx = Number(ev.deltaX || 0);
          const rawDy = Number(ev.deltaY || 0);
          const absX = Math.abs(rawDx);
          const absY = Math.abs(rawDy);
          if (absX < 2 || absX <= absY * 1.35) {
            if (absY > 6) wheelAccumDx = 0;
            return;
          }

          const { sbDrawer, isLeftOpen, elev, isRightOpen } = getSidebarOpenStatesForGesture();
          const target = ev.target;
          const inCooldown = performance.now() < wheelCooldownUntil;

          // Prüfen, ob das Event auf einem echten inneren Horizontal-Scroller (z. B. Karussell/Input) liegt:
          // Falls NICHT, Browser-Back/Forward-Overscroll-Navigation strikt abfangen!
          if (isLeftOpen) {
            if (target && target.closest && target.closest("#filterSidebarDrawer") && isInteractiveOrHorizScrollTarget(target, sbDrawer)) {
              wheelAccumDx = 0;
              return;
            }
            if (ev.cancelable) ev.preventDefault();
            if (inCooldown || absX < 3 || absX <= absY * 1.65) return;
            const now = performance.now();
            if (now - wheelLastEventAt > WHEEL_IDLE_RESET_MS || (wheelAccumDx !== 0 && Math.sign(rawDx) !== Math.sign(wheelAccumDx))) {
              wheelAccumDx = 0;
            }
            wheelLastEventAt = now;
            wheelAccumDx += rawDx;
            if (wheelAccumDx >= WHEEL_CLOSE_TRIGGER_DX) {
              wheelAccumDx = 0;
              wheelCooldownUntil = now + WHEEL_COOLDOWN_MS;
              const hasSub = Boolean(state.sidebarTab || (sbDrawer && sbDrawer.classList.contains("has-subpanel")));
              const inSub = Boolean(target && target.closest && target.closest("#sidebarRightSubPanel"));
              if (inSub && hasSub && typeof closeSidebarSubPanelToMain === "function") {
                closeSidebarSubPanelToMain();
              } else if (typeof closeFilterSidebar === "function") {
                closeFilterSidebar();
              }
            }
            return;
          }

          if (isRightOpen) {
            if (target && target.closest && target.closest("#tvQuickJumpElevator") && isInteractiveOrHorizScrollTarget(target, elev)) {
              wheelAccumDx = 0;
              return;
            }
            if (ev.cancelable) ev.preventDefault();
            if (inCooldown || absX < 3 || absX <= absY * 1.65) return;
            const now = performance.now();
            if (now - wheelLastEventAt > WHEEL_IDLE_RESET_MS || (wheelAccumDx !== 0 && Math.sign(rawDx) !== Math.sign(wheelAccumDx))) {
              wheelAccumDx = 0;
            }
            wheelLastEventAt = now;
            wheelAccumDx += rawDx;
            if (wheelAccumDx <= -WHEEL_CLOSE_TRIGGER_DX) {
              wheelAccumDx = 0;
              wheelCooldownUntil = now + WHEEL_COOLDOWN_MS;
              const hasSub = Boolean(state.rightMenuTab || (elev && elev.classList.contains("has-subpanel")));
              const inSub = Boolean(target && target.closest && target.closest("#rightMenuSubPanel"));
              if (inSub && hasSub && typeof closeRightMenuSubPanelClient === "function") {
                closeRightMenuSubPanelClient(false);
              } else if (typeof closeRightMenuOverlayClient === "function") {
                closeRightMenuOverlayClient(null, true);
              }
            }
            return;
          }

          if (!isCoverOverviewSidebarGestureTarget(target)) {
            // Auch im Momentum-Auslauf direkt nach dem Schließen der Sidebar Browser-Back/Forward verhindern
            if (inCooldown && !isInteractiveOrHorizScrollTarget(target, document.body) && ev.cancelable) {
              ev.preventDefault();
            }
            wheelAccumDx = 0;
            return;
          }

          // In der Cover-Übersicht horizontales Trackpad-Scrollen immer vor Browser-Back/Forward schützen
          if (ev.cancelable) ev.preventDefault();
          if (inCooldown || absX < 3 || absX <= absY * 1.65) return;

          const now = performance.now();
          if (now - wheelLastEventAt > WHEEL_IDLE_RESET_MS || (wheelAccumDx !== 0 && Math.sign(rawDx) !== Math.sign(wheelAccumDx))) {
            wheelAccumDx = 0;
          }
          wheelLastEventAt = now;
          wheelAccumDx += rawDx;

          if (wheelAccumDx <= -WHEEL_TRIGGER_DX) {
            wheelAccumDx = 0;
            wheelCooldownUntil = now + WHEEL_COOLDOWN_MS;
            if (!state.sidebarOpen && typeof toggleFilterSidebar === "function") {
              toggleFilterSidebar();
            }
          } else if (wheelAccumDx >= WHEEL_TRIGGER_DX) {
            wheelAccumDx = 0;
            wheelCooldownUntil = now + WHEEL_COOLDOWN_MS;
            if (typeof openRightMenuOverlayClient === "function") {
              openRightMenuOverlayClient(true);
            }
          }
        }, { passive: false });
      })();

      function hasActiveRightMenuFiltersClient() {
        return Boolean(
          state.rmEra ||
          (state.rmYear && String(state.rmYear).trim()) ||
          state.rmMinRating !== "" ||
          state.rmMaxRating !== "" ||
          (state.rmFsk && state.rmFsk !== "ALL") ||
          (state.rmLetter && state.rmLetter !== "ALL") ||
          (state.rmType && state.rmType !== "all") ||
          (state.rmQuery && state.rmQuery.trim()) ||
          (state.rmSort && state.rmSort !== "added_desc")
        );
      }

      function syncRightMenuTimeFilterDomClient() {
        const eraSel = document.getElementById("rmEraSelect");
        const yrInp = document.getElementById("rmYearInput");
        const yrClr = document.getElementById("rmYearClearBtn");
        const qInp = document.getElementById("rmQueryInput");
        const qClr = document.getElementById("rmQueryClearBtn");
        const minInp = document.getElementById("rmMinRatingInput");
        const maxInp = document.getElementById("rmMaxRatingInput");
        const resetBtn = document.getElementById("rmHeaderResetBtn");
        const hasManualYear = Boolean(state.rmYear && String(state.rmYear).trim().length > 0);
        const hasEra = Boolean(state.rmEra && !hasManualYear);
        const hasQuery = Boolean(state.rmQuery && String(state.rmQuery).trim().length > 0);
        if (eraSel) {
          if (eraSel.value !== (hasEra ? state.rmEra : "")) {
            eraSel.value = hasEra ? state.rmEra : "";
          }
          eraSel.classList.toggle("rm-ctrl-active", hasEra);
          eraSel.classList.toggle("rm-ctrl-superseded", hasManualYear);
          eraSel.title = hasManualYear
            ? "Epoche automatisch deaktiviert (manuelles Jahr aktiv) – Epoche wählen zum Umschalten"
            : "Epoche / Jahrzehnt auswählen (deaktiviert manuelles Jahr automatisch)";
        }
        if (yrInp) {
          yrInp.classList.toggle("rm-ctrl-active", hasManualYear);
          yrInp.classList.toggle("rm-ctrl-superseded", hasEra);
        }
        if (yrClr) {
          yrClr.style.display = hasManualYear ? "inline-flex" : "none";
        }
        if (qInp) {
          qInp.classList.toggle("rm-ctrl-active", hasQuery);
        }
        if (qClr) {
          qClr.style.display = hasQuery ? "inline-flex" : "none";
        }
        if (minInp) {
          minInp.classList.toggle("rm-ctrl-active", Boolean(state.rmMinRating !== "" && state.rmMinRating !== undefined && state.rmMinRating !== null));
        }
        if (maxInp) {
          maxInp.classList.toggle("rm-ctrl-active", Boolean(state.rmMaxRating !== "" && state.rmMaxRating !== undefined && state.rmMaxRating !== null));
        }
        if (resetBtn) {
          resetBtn.style.display = hasActiveRightMenuFiltersClient() ? "inline-flex" : "none";
        }
        const filterToggleBtn = document.getElementById("rmFilterDrawerToggleBtn");
        if (filterToggleBtn) {
          const advCnt = countActiveRightMenuAdvancedFiltersClient();
          const isAdvOpen = Boolean(state.rmAdvancedFiltersOpen);
          filterToggleBtn.classList.toggle("is-active", advCnt > 0);
          filterToggleBtn.classList.toggle("is-open", isAdvOpen);
          filterToggleBtn.setAttribute("aria-expanded", isAdvOpen ? "true" : "false");
          const lblEl = filterToggleBtn.querySelector(".rm-filter-toggle-lbl");
          if (lblEl) {
            lblEl.textContent = advCnt > 0 ? ("Filter · " + advCnt) : "Filter";
          }
        }
      }

      function clearRightMenuQueryClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        state.rmQuery = "";
        const qInp = document.getElementById("rmQueryInput");
        if (qInp) qInp.value = "";
        syncRightMenuTimeFilterDomClient();
        renderRightMenuSubPanelEntriesOnlyClient();
        if (qInp) {
          if (shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
            setSpatialFocus(qInp, false, "left");
          } else {
            try { qInp.focus(); } catch (_e) {}
          }
        }
      }

      function clearRightMenuManualYearClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const wasOnClearBtn = Boolean(
          (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.id === "rmYearClearBtn") ||
          (document.activeElement && document.activeElement.id === "rmYearClearBtn")
        );
        state.rmYear = "";
        const yrInp = document.getElementById("rmYearInput");
        if (yrInp) yrInp.value = "";
        syncRightMenuTimeFilterDomClient();
        renderRightMenuSubPanelEntriesOnlyClient();
        if (wasOnClearBtn && yrInp && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          setSpatialFocus(yrInp, false, "left");
        }
      }

      function setRightMenuFilterFieldClient(field, val, onlyRefreshEntries = false) {
        ensureRightMenuFilterStateClient();
        const hasMountedEntries = Boolean(document.getElementById("rmEntriesScrollMount"));
        if (field === "rmEra") {
          state.rmEra = String(val || "");
          if (state.rmEra) {
            state.rmYear = "";
            const yrInp = document.getElementById("rmYearInput");
            if (yrInp && yrInp.value !== "") yrInp.value = "";
          }
          if (hasMountedEntries) {
            state.rmRenderLimit = getRightMenuPageSizeClient();
            syncRightMenuTimeFilterDomClient();
            renderRightMenuSubPanelEntriesOnlyClient();
          } else {
            renderRightMenuSubPanelContentClient(false);
          }
          return;
        }
        if (field === "rmYear") {
          const cleaned = String(val || "").replace(/[^0-9]/g, "").slice(0, 4);
          state.rmYear = cleaned;
          if (cleaned.length > 0 && state.rmEra) {
            state.rmEra = "";
          }
          const yrInp = document.getElementById("rmYearInput");
          if (yrInp && yrInp.value !== cleaned) {
            yrInp.value = cleaned;
          }
          syncRightMenuTimeFilterDomClient();
          renderRightMenuSubPanelEntriesOnlyClient();
          return;
        }
        if (field === "rmMinRating" || field === "rmMaxRating") {
          let norm = String(val || "").replace(/,/g, ".").replace(/[^0-9.]/g, "");
          const dotIdx = norm.indexOf(".");
          if (dotIdx !== -1) {
            norm = norm.slice(0, dotIdx + 1) + norm.slice(dotIdx + 1).replace(/[.]/g, "").slice(0, 1);
          }
          if (norm.length > 0 && norm !== ".") {
            const num = parseFloat(norm);
            if (!Number.isNaN(num) && num > 10) norm = "10";
          }
          state[field] = norm;
          const inpEl = document.getElementById(field === "rmMinRating" ? "rmMinRatingInput" : "rmMaxRatingInput");
          if (inpEl && inpEl.value !== norm) inpEl.value = norm;
          state.rmRenderLimit = getRightMenuPageSizeClient();
          syncRightMenuTimeFilterDomClient();
          renderRightMenuSubPanelEntriesOnlyClient();
          return;
        }
        state[field] = val;
        if (field === "rmLetter" && hasMountedEntries) {
          const nextLtr = String(val || "ALL").toUpperCase();
          const subPanel = document.getElementById("rightMenuSubPanel");
          const chips = subPanel ? subPanel.querySelectorAll(".rm-az-chip[data-rm-letter]") : null;
          if (chips && chips.length > 0) {
            for (let i = 0; i < chips.length; i++) {
              chips[i].classList.toggle("active", chips[i].getAttribute("data-rm-letter") === nextLtr);
            }
            const azToggleBtn = document.getElementById("rmAzToggleBtn");
            if (azToggleBtn) {
              const showAz = Boolean(state.rmAzExpanded);
              azToggleBtn.classList.toggle("is-active", nextLtr !== "ALL");
              azToggleBtn.setAttribute("aria-expanded", showAz ? "true" : "false");
              azToggleBtn.textContent = "A–Z" + (nextLtr !== "ALL" ? (" · " + nextLtr) : "") + (showAz ? " ▴" : " ▾");
            }
            state.rmRenderLimit = getRightMenuPageSizeClient();
            syncRightMenuTimeFilterDomClient();
            renderRightMenuSubPanelEntriesOnlyClient();
            return;
          }
        }
        if (onlyRefreshEntries || (hasMountedEntries && (field === "rmSort" || field === "rmType" || field === "rmFsk"))) {
          state.rmRenderLimit = getRightMenuPageSizeClient();
          syncRightMenuTimeFilterDomClient();
          renderRightMenuSubPanelEntriesOnlyClient();
        } else {
          renderRightMenuSubPanelContentClient(false);
        }
      }

      const _tpRightMenuDeleteInFlight = new Set();
      async function deleteWishlistItemFromRightMenuClient(ev, uid) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!uid) return;
        const key = String(uid);
        if (_tpRightMenuDeleteInFlight.has(key)) return;
        const btnEl = ev && ev.currentTarget && ev.currentTarget.tagName === "BUTTON" ? ev.currentTarget : null;
        _tpRightMenuDeleteInFlight.add(key);
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.setAttribute("aria-busy", "true");
        }
        try {
          if (typeof deleteSavedUid === "function") {
            await deleteSavedUid(uid);
            syncRightMenuBadgesClient();
            if (state.rightMenuTab === "wishlist") {
              renderRightMenuSubPanelContentClient(false);
            }
          }
        } finally {
          _tpRightMenuDeleteInFlight.delete(key);
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            btnEl.removeAttribute("aria-busy");
          }
        }
      }

      function openItemFromRightMenuClient(tc, id) {
        closeRightMenuOverlayClient(null, true);
        openDetails(tc, Number(id), false);
      }

      function buildRightMenuSingleEntryHtmlClient(it, tabMode, isTvMode) {
        const rmConn = (typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection)) || null;
        const isLiteOrSaveData = Boolean(
          isTvMode ||
          (typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) ||
          (document.body && document.body.getAttribute("data-perf") === "lite") ||
          (rmConn && rmConn.saveData)
        );
        const thumbUrl = resolvePosterUrlClient(it.poster, isLiteOrSaveData ? "w92" : "w154", "");
        const typeLabel = it.tc === "s" ? "Serie" : "Film";
        const metaParts = ['<span>' + typeLabel + '</span>'];
        if (it.yearStr) metaParts.push('<span>' + esc(it.yearStr) + '</span>');
        if (it.ratingNum > 0) metaParts.push('<span class="rm-entry-meta-rating">★ ' + it.ratingNum.toFixed(1) + '</span>');
        if (it.fskLabel) metaParts.push('<span>' + esc(it.fskLabel) + '</span>');
        if (it.epCount > 0) metaParts.push('<span class="rm-entry-meta-eps">' + it.epCount + ' Flg.</span>');
        const rmKey = String(it.uid || (it.tc + "_" + Number(it.targetId)));
        let rightActionsHtml = "";
        if (!isTvMode) {
          const plAssignBtnHtml = tabMode === "wishlist"
            ? ('<button type="button" class="btn rm-entry-pl-btn" onclick="event.stopPropagation();openWishlistFolderAssignPopupClient(\\'' + escJs(it.uid) + '\\',\\'' + escJs(it.title) + '\\',\\'' + escJs(it.folderId || "") + '\\',' + (it.tc === "s" ? "true" : "false") + ')" title="In Playlist verschieben" aria-label="In Playlist verschieben">' + uiIcoClient("folder", "ui-ico-xs") + '</button>')
            : '';
          const delActionHtml = tabMode === "wishlist"
            ? ('<button type="button" class="btn danger rm-entry-del-btn" onclick="deleteWishlistItemFromRightMenuClient(event,\\'' + escJs(it.uid) + '\\')" title="Aus Merkliste entfernen" aria-label="Aus Merkliste entfernen">' + uiIcoClient("trash", "ui-ico-xs") + '</button>')
            : ('<button type="button" class="btn danger rm-entry-del-btn" onclick="removeRecentViewedItem(event,\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ')" title="Aus Verlauf entfernen" aria-label="Aus Verlauf entfernen">' + uiIcoClient("x", "ui-ico-xs") + '</button>');
          rightActionsHtml =
            '<div class="rm-entry-actions">' +
              plAssignBtnHtml +
              '<button type="button" class="btn rm-entry-play-btn" onclick="event.stopPropagation();closeRightMenuOverlayClient(null,true);playInstantTrailerFromCard(event,\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ',\\'' + escJs(it.title) + '\\',\\'' + escJs(it.poster || "") + '\\')" title="Trailer direkt abspielen" aria-label="Trailer direkt abspielen">' + uiIcoClient("play", "ui-ico-xs") + '</button>' +
              delActionHtml +
            '</div>';
        }
        return '<div class="rm-entry-card" role="button" tabindex="0" data-rm-key="' + esc(rmKey) + '" data-rm-tc="' + esc(it.tc) + '" data-rm-id="' + Number(it.targetId) + '" data-rm-uid="' + esc(it.uid || "") + '" data-rm-title="' + esc(it.title || "") + '" data-rm-poster="' + esc(it.poster || "") + '" onclick="openItemFromRightMenuClient(\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ')">' +
          '<div class="rm-entry-main">' +
            (thumbUrl
              ? '<img class="rm-entry-poster" src="' + esc(thumbUrl) + '" width="40" height="58" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />'
              : '<div class="rm-entry-poster rm-entry-poster-fallback">' + uiIcoClient(it.tc === "s" ? "tv" : "film", "ui-ico-sm") + '</div>') +
            '<div class="rm-entry-body">' +
              '<div class="rm-entry-title">' + esc(it.title) + '</div>' +
              '<div class="rm-entry-meta">' + metaParts.join('<span aria-hidden="true">·</span>') + '</div>' +
            '</div>' +
          '</div>' +
          rightActionsHtml +
        '</div>';
      }

      function buildRightMenuLoadMoreBtnHtmlClient(renderedCount, totalCount) {
        const remaining = Math.max(0, totalCount - renderedCount);
        if (remaining <= 0) return "";
        const nextBatch = Math.min(remaining, getRightMenuPageSizeClient());
        return '<button type="button" id="rmLoadMoreBtn" class="btn rm-load-more-btn" style="width:100%;justify-content:center;padding:8px 10px;font-size:11.5px;margin-top:2px" onclick="loadMoreRightMenuEntriesClient(true)">' +
          'Weitere ' + nextBatch + ' Einträge anzeigen (' + renderedCount + ' / ' + totalCount + ')' +
        '</button>';
      }

      function buildRightMenuEntriesHtmlClient(items, tabMode) {
        if (!items.length) {
          window._rmLastFilteredItems = [];
          window._rmLastTabMode = tabMode;
          window._rmLastRenderedCount = 0;
          return '<div class="rm-empty-state">' +
            (tabMode === "wishlist"
              ? ('<div style="margin-bottom:10px">' + (isTelePortV1WatchlistAccessAllowedClient() ? 'Noch keine passenden Titel in dieser Ansicht.' : 'Erstelle sofort eine lokale Playlist oder richte dein TelePort-V1-Gerät für Cloud-Sync ein.') + '</div>' +
                 '<button type="button" class="btn blue" onclick="openPlaylistCreatorModalClient()">+ Playlist erstellen</button>')
              : 'Keine passenden Einträge unter „Zuletzt gesehen“ gefunden.') +
          '</div>';
        }
        const isTvMode = isRightMenuTvModeClient();
        const limit = Math.max(getRightMenuPageSizeClient(), Number(state.rmRenderLimit) || getRightMenuPageSizeClient());
        const visibleSlice = items.slice(0, limit);
        window._rmLastFilteredItems = items;
        window._rmLastTabMode = tabMode;
        window._rmLastRenderedCount = visibleSlice.length;
        const rowsHtml = visibleSlice.map(it => buildRightMenuSingleEntryHtmlClient(it, tabMode, isTvMode)).join("");
        const moreBtnHtml = buildRightMenuLoadMoreBtnHtmlClient(visibleSlice.length, items.length);
        return rowsHtml + moreBtnHtml;
      }

      function loadMoreRightMenuEntriesClient(focusFirstNew = false) {
        const allItems = Array.isArray(window._rmLastFilteredItems) ? window._rmLastFilteredItems : [];
        const prevCount = Number(window._rmLastRenderedCount) || 0;
        if (!allItems.length || prevCount >= allItems.length) return false;
        const listEl = document.getElementById("rmEntriesScrollMount");
        if (!listEl) return false;
        const step = getRightMenuPageSizeClient();
        const nextCount = Math.min(allItems.length, prevCount + step);
        const tabMode = window._rmLastTabMode || state.rightMenuTab || "wishlist";
        const isTvMode = isRightMenuTvModeClient();
        const slice = allItems.slice(prevCount, nextCount);
        const oldMoreBtn = document.getElementById("rmLoadMoreBtn");
        if (oldMoreBtn) oldMoreBtn.remove();
        const existingCardsCount = listEl.querySelectorAll(".rm-entry-card").length;
        const htmlChunk = slice.map(it => buildRightMenuSingleEntryHtmlClient(it, tabMode, isTvMode)).join("") +
          buildRightMenuLoadMoreBtnHtmlClient(nextCount, allItems.length);
        tpAppendSafeTemplateClient(listEl, htmlChunk);
        window._rmLastRenderedCount = nextCount;
        state.rmRenderLimit = nextCount;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (focusFirstNew && typeof setSpatialFocus === "function" && shouldUseAutoSpatialFocusClient()) {
          const cards = listEl.querySelectorAll(".rm-entry-card");
          const firstNewCard = cards[existingCardsCount] || cards[cards.length - 1];
          if (firstNewCard) setSpatialFocus(firstNewCard, true, "down");
        }
        return true;
      }
      window.loadMoreRightMenuEntriesClient = loadMoreRightMenuEntriesClient;

      function bindRightMenuEntriesScrollAutoLoadClient() {
        const listEl = document.getElementById("rmEntriesScrollMount");
        if (!listEl || listEl._rmScrollBound) return;
        listEl._rmScrollBound = true;
        listEl.addEventListener("scroll", () => {
          if (isRightMenuTvModeClient()) return;
          const allItems = Array.isArray(window._rmLastFilteredItems) ? window._rmLastFilteredItems : [];
          const rendered = Number(window._rmLastRenderedCount) || 0;
          if (rendered >= allItems.length) return;
          if ((listEl.scrollTop + listEl.clientHeight) >= (listEl.scrollHeight - 180)) {
            loadMoreRightMenuEntriesClient(false);
          }
        }, { passive: true });
      }

      function renderRightMenuSubPanelEntriesOnlyClient(preserveScroll = false) {
        const tabMode = state.rightMenuTab || "wishlist";
        state.rmRenderLimit = getRightMenuPageSizeClient();
        const { items, totalRaw } = getRightMenuFilteredAndSortedItemsClient(tabMode);
        const listEl = document.getElementById("rmEntriesScrollMount");
        const countEl = document.getElementById("rmHeaderCountBadge");
        if (listEl) {
          let prevFocusMeta = null;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && listEl.contains(currentSpatialEl)) {
            const card = currentSpatialEl.classList.contains("rm-entry-card") ? currentSpatialEl : currentSpatialEl.closest(".rm-entry-card");
            if (card) {
              const allCards = Array.from(listEl.querySelectorAll(".rm-entry-card"));
              prevFocusMeta = {
                rmKey: card.getAttribute("data-rm-key") || null,
                entryIdx: Math.max(0, allCards.indexOf(card)),
                isLoadMore: false
              };
            } else if (currentSpatialEl.id === "rmLoadMoreBtn") {
              prevFocusMeta = { isLoadMore: true };
            }
          }
          const prevScrollTop = preserveScroll ? (listEl.scrollTop || 0) : 0;
          tpMountSafeTemplateClient(listEl, buildRightMenuEntriesHtmlClient(items, tabMode));
          listEl.scrollTop = prevScrollTop;
          bindRightMenuEntriesScrollAutoLoadClient();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (prevFocusMeta && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
            let nextTarget = null;
            if (prevFocusMeta.rmKey && typeof CSS !== "undefined" && CSS.escape) {
              nextTarget = listEl.querySelector('.rm-entry-card[data-rm-key="' + CSS.escape(prevFocusMeta.rmKey) + '"]');
            }
            if (!nextTarget && typeof prevFocusMeta.entryIdx === "number") {
              const newCards = listEl.querySelectorAll(".rm-entry-card");
              if (newCards.length > 0) {
                nextTarget = newCards[Math.min(newCards.length - 1, prevFocusMeta.entryIdx)];
              }
            }
            if (!nextTarget) nextTarget = document.getElementById("rmLoadMoreBtn");
            if (nextTarget) {
              setSpatialFocus(nextTarget, false);
            } else {
              const fallbackCtrl = document.getElementById("rmQueryInput") || document.getElementById("rmSortSelect");
              if (fallbackCtrl) setSpatialFocus(fallbackCtrl, false);
            }
          }
        }
        if (countEl) {
          countEl.textContent = items.length === totalRaw ? String(totalRaw) : (items.length + " / " + totalRaw);
        }
      }

      function renderRightMenuSubPanelContentClient(jumpToFirstEntry = false) {
        const subPanel = document.getElementById("rightMenuSubPanel");
        if (!subPanel) return;
        const tabMode = state.rightMenuTab || "wishlist";
        const isWishlist = tabMode === "wishlist";
        const isTvMode = isRightMenuTvModeClient();
        state.rmRenderLimit = getRightMenuPageSizeClient();
        const { items, totalRaw, rawList } = getRightMenuFilteredAndSortedItemsClient(tabMode);

        let prevSubFocus = null;
        let prevEntriesScrollTop = 0;
        if (!jumpToFirstEntry && _lastRightMenuSubPanelTab === tabMode) {
          const prevMount = document.getElementById("rmEntriesScrollMount");
          if (prevMount) prevEntriesScrollTop = prevMount.scrollTop || 0;
        }
        if (!jumpToFirstEntry) {
          const activeCand = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && subPanel.contains(currentSpatialEl))
            ? currentSpatialEl
            : ((document.activeElement && subPanel.contains(document.activeElement)) ? document.activeElement : null);
          if (activeCand) {
            const card = (activeCand.classList && activeCand.classList.contains("rm-entry-card"))
              ? activeCand
              : (activeCand.closest ? activeCand.closest(".rm-entry-card") : null);
            if (card) {
              const allCards = Array.from(subPanel.querySelectorAll("#rmEntriesScrollMount .rm-entry-card"));
              const inlineBtns = activeCand !== card ? Array.from(card.querySelectorAll(".btn")) : [];
              prevSubFocus = {
                kind: "entry",
                rmKey: card.getAttribute("data-rm-key") || null,
                entryIdx: Math.max(0, allCards.indexOf(card)),
                btnIdx: activeCand !== card ? inlineBtns.indexOf(activeCand) : -1
              };
            } else {
              const ltr = activeCand.getAttribute ? activeCand.getAttribute("data-rm-letter") : null;
              if (ltr) {
                prevSubFocus = { kind: "letter", letter: ltr };
              } else if (activeCand.id) {
                prevSubFocus = { kind: "id", id: activeCand.id };
              }
            }
          }
        }
        _lastRightMenuSubPanelTab = tabMode;

        const rawYears = rawList.map(it => extractRightMenuItemYearClient(it)).filter(y => y > 0);
        const availableYears = isTvMode ? [] : Array.from(new Set(rawYears)).sort((a, b) => b - a);
        const eraCatalog = getRightMenuEraCatalogClient().slice().reverse();
        const hasManualYear = Boolean(state.rmYear && String(state.rmYear).trim().length > 0);
        const hasActiveEra = Boolean(state.rmEra && !hasManualYear);
        const hasActiveFilter = hasActiveRightMenuFiltersClient();

        const azLetters = ["ALL", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""), "#"];
        const curLetter = String(state.rmLetter || "ALL").toUpperCase();
        const showAzStrip = Boolean(state.rmAzExpanded);
        const hasQuery = Boolean(state.rmQuery && String(state.rmQuery).trim().length > 0);
        const hasMinRating = Boolean(state.rmMinRating !== "" && state.rmMinRating !== undefined && state.rmMinRating !== null);
        const hasMaxRating = Boolean(state.rmMaxRating !== "" && state.rmMaxRating !== undefined && state.rmMaxRating !== null);
        const azStripHtml = showAzStrip
          ? ('<div class="rm-az-strip" role="group" aria-label="Anfangsbuchstabe filtern">' +
              azLetters.map(ltr =>
                '<button type="button" data-rm-letter="' + esc(ltr) + '" class="rm-az-chip ' + (curLetter === ltr ? 'active' : '') + '" onclick="setRightMenuFilterFieldClient(\\'rmLetter\\',\\'' + ltr + '\\')">' + (ltr === "ALL" ? "Alle" : ltr) + '</button>'
              ).join("") +
            '</div>')
          : '';

        let playlistBarHtml = "";
        if (isWishlist) {
          const allWlItems = Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : [];
          const foldersArr = Array.isArray(state.cachedWishlistFolders) ? state.cachedWishlistFolders : [];
          const curWlFolder = String(state.wlFolder || "root");
          const disabledSet = new Set(foldersArr.filter(f => f && f.enabled === false).map(f => f.id));
          const enabledWl = allWlItems.filter(i => i && (!i.folderId || !disabledSet.has(i.folderId)));
          const movCnt = enabledWl.filter(i => i.contentType === "movie" || i.folderId === "cat_movies").length;
          const serCnt = enabledWl.filter(i => i.contentType === "series" || i.contentType === "episode").length;
          const activeCustomFolder = foldersArr.find(f => f && String(f.id) === curWlFolder) || null;
          playlistBarHtml =
            '<div class="rm-playlist-bar" role="tablist" aria-label="Merkliste & Playlisten">' +
              '<button type="button" id="rmPlChip_root" class="rm-pl-chip ' + (curWlFolder === "root" ? "active" : "") + '" onclick="selectUnifiedWishlistFolderClient(\\'root\\')">Alle <span class="rm-pl-chip-count">' + enabledWl.length + '</span></button>' +
              '<button type="button" id="rmPlChip_movies" class="rm-pl-chip ' + (curWlFolder === "cat_movies" ? "active" : "") + '" onclick="selectUnifiedWishlistFolderClient(\\'cat_movies\\')">Filme <span class="rm-pl-chip-count">' + movCnt + '</span></button>' +
              '<button type="button" id="rmPlChip_series" class="rm-pl-chip ' + (curWlFolder === "cat_series" ? "active" : "") + '" onclick="selectUnifiedWishlistFolderClient(\\'cat_series\\')">Serien <span class="rm-pl-chip-count">' + serCnt + '</span></button>' +
              foldersArr.map((f) => {
                if (!f || !f.id) return "";
                const fCnt = allWlItems.filter(i => i && String(i.folderId || "") === String(f.id)).length;
                const fIcon = f.icon ? (esc(f.icon) + " ") : "";
                return '<button type="button" class="rm-pl-chip ' + (curWlFolder === String(f.id) ? "active" : "") + '" onclick="selectUnifiedWishlistFolderClient(\\'' + escJs(f.id) + '\\')">' + fIcon + esc(f.name) + ' <span class="rm-pl-chip-count">' + fCnt + '</span></button>';
              }).join("") +
              (activeCustomFolder
                ? '<button type="button" id="rmPlEditActiveBtn" class="rm-pl-edit-inline" onclick="openPlaylistCreatorModalClient(\\'' + escJs(activeCustomFolder.id) + '\\')" title="Aktive Playlist bearbeiten">' + uiIcoClient("edit", "ui-ico-xs") + 'Bearbeiten</button>'
                : '') +
              '<button type="button" id="rmPlCreateBtn" class="rm-pl-chip is-add-btn" onclick="openPlaylistCreatorModalClient()" title="Neue Playlist mit wenigen Klicks erstellen">+ Playlist</button>' +
            '</div>';
        }

        const advFilterCount = countActiveRightMenuAdvancedFiltersClient();
        const isAdvFiltersOpen = Boolean(state.rmAdvancedFiltersOpen);
        const countLabel = items.length === totalRaw ? String(totalRaw) : (items.length + " / " + totalRaw);
        const advancedDrawerHtml = isAdvFiltersOpen ? (
          '<div id="rmAdvancedFiltersDrawer" class="rm-advanced-filters-drawer">' +
            '<div class="rm-filter-grid-2">' +
              '<select id="rmTypeSelect" class="rm-ctrl-select ' + (state.rmType && state.rmType !== "all" ? 'rm-ctrl-active' : '') + '" onchange="setRightMenuFilterFieldClient(\\'rmType\\',this.value)" title="Nach Film oder Serie filtern">' +
                '<option value="all"' + (state.rmType === "all" ? " selected" : "") + '>Alle Typen</option>' +
                '<option value="m"' + (state.rmType === "m" ? " selected" : "") + '>Filme</option>' +
                '<option value="s"' + (state.rmType === "s" ? " selected" : "") + '>Serien</option>' +
              '</select>' +
              '<button type="button" id="rmAzToggleBtn" class="btn rm-az-toggle-btn ' + (curLetter !== "ALL" ? 'is-active' : '') + '" aria-expanded="' + (showAzStrip ? 'true' : 'false') + '" onclick="toggleRightMenuAzStripClient()" title="A–Z Buchstabenfilter ein- oder ausblenden">' +
                'A–Z' + (curLetter !== "ALL" ? (' · ' + esc(curLetter)) : '') + (showAzStrip ? ' ▴' : ' ▾') +
              '</button>' +
            '</div>' +
            '<div class="rm-filter-grid-3">' +
              '<select id="rmFskSelect" class="rm-ctrl-select ' + (state.rmFsk && state.rmFsk !== "ALL" ? 'rm-ctrl-active' : '') + '" onchange="setRightMenuFilterFieldClient(\\'rmFsk\\',this.value)" title="Nach FSK-Altersfreigabe filtern">' +
                '<option value="ALL"' + (state.rmFsk === "ALL" ? " selected" : "") + '>Alle FSK</option>' +
                '<option value="0"' + (state.rmFsk === "0" ? " selected" : "") + '>FSK 0</option>' +
                '<option value="6"' + (state.rmFsk === "6" ? " selected" : "") + '>FSK 6</option>' +
                '<option value="12"' + (state.rmFsk === "12" ? " selected" : "") + '>FSK 12</option>' +
                '<option value="16"' + (state.rmFsk === "16" ? " selected" : "") + '>FSK 16</option>' +
                '<option value="18"' + (state.rmFsk === "18" ? " selected" : "") + '>FSK 18</option>' +
                '<option value="?"' + (state.rmFsk === "?" ? " selected" : "") + '>FSK ?</option>' +
              '</select>' +
              '<select id="rmEraSelect" class="rm-ctrl-select ' + (hasActiveEra ? 'rm-ctrl-active' : (hasManualYear ? 'rm-ctrl-superseded' : '')) + '" onchange="setRightMenuFilterFieldClient(\\'rmEra\\',this.value)" title="' + (hasManualYear ? 'Epoche automatisch deaktiviert (manuelles Jahr aktiv) – Epoche wählen zum Umschalten' : 'Epoche / Jahrzehnt auswählen (deaktiviert manuelles Jahr automatisch)') + '">' +
                '<option value=""' + (!hasActiveEra ? " selected" : "") + '>Epoche (Alle)</option>' +
                eraCatalog.map(er => {
                  const cnt = rawYears.filter(y => y >= er.min && y <= er.max).length;
                  const suffix = cnt > 0 ? (" (" + cnt + ")") : "";
                  return '<option value="' + esc(er.id) + '"' + (hasActiveEra && state.rmEra === er.id ? ' selected' : '') + '>' + esc(er.label) + suffix + '</option>';
                }).join("") +
              '</select>' +
              '<div class="rm-year-input-wrap">' +
                '<input id="rmYearInput" type="text" inputmode="numeric" maxlength="4" aria-label="Erscheinungsjahr"' + (isTvMode ? '' : ' list="rmAvailableYearsList"') + ' class="rm-ctrl-input ' + (hasManualYear ? 'rm-ctrl-active' : (hasActiveEra ? 'rm-ctrl-superseded' : '')) + '" placeholder="Jahr…" value="' + esc(state.rmYear || "") + '" oninput="setRightMenuFilterFieldClient(\\'rmYear\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();clearRightMenuManualYearClient(event);}" title="Exaktes Erscheinungsjahr eingeben (z. B. 2024 – deaktiviert Epoche automatisch)" />' +
                '<button type="button" id="rmYearClearBtn" class="rm-year-clear-btn" style="display:' + (hasManualYear ? 'inline-flex' : 'none') + '" onclick="clearRightMenuManualYearClient(event)" title="Manuelles Jahr löschen" aria-label="Manuelles Jahr löschen"><svg class="ui-ico" style="width:9.5px;height:9.5px;stroke-width:2.5" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
                (isTvMode ? '' : ('<datalist id="rmAvailableYearsList">' + availableYears.map(y => '<option value="' + y + '"></option>').join("") + '</datalist>')) +
              '</div>' +
            '</div>' +
            '<div class="rm-rating-row">' +
              '<span class="rm-rating-label"><span class="rm-rating-star" aria-hidden="true">★</span>Bewertung</span>' +
              '<div class="rm-rating-inputs">' +
                '<input id="rmMinRatingInput" type="text" inputmode="decimal" maxlength="4" aria-label="Mindest-Bewertung" class="rm-ctrl-input rm-rating-input ' + (hasMinRating ? 'rm-ctrl-active' : '') + '" placeholder="Min" value="' + esc(hasMinRating ? String(state.rmMinRating) : "") + '" oninput="setRightMenuFilterFieldClient(\\'rmMinRating\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';setRightMenuFilterFieldClient(\\'rmMinRating\\',\\'\\',true);}" title="Mindest-Bewertung (0.0 – 10.0)" />' +
                '<span class="rm-rating-sep" aria-hidden="true">–</span>' +
                '<input id="rmMaxRatingInput" type="text" inputmode="decimal" maxlength="4" aria-label="Maximal-Bewertung" class="rm-ctrl-input rm-rating-input ' + (hasMaxRating ? 'rm-ctrl-active' : '') + '" placeholder="Max" value="' + esc(hasMaxRating ? String(state.rmMaxRating) : "") + '" oninput="setRightMenuFilterFieldClient(\\'rmMaxRating\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';setRightMenuFilterFieldClient(\\'rmMaxRating\\',\\'\\',true);}" title="Maximal-Bewertung (0.0 – 10.0)" />' +
              '</div>' +
            '</div>' +
            azStripHtml +
          '</div>'
        ) : '';

        tpMountSafeTemplateClient(subPanel,
          '<div class="sidebar-subpanel-top" style="flex-shrink:0">' +
            '<div class="sidebar-subpanel-title">' +
              uiIcoClient(isWishlist ? "bookmark" : "clock", "ui-ico-sm") +
              '<span>' + (isWishlist ? 'Merkliste' : 'Zuletzt gesehen') + '</span>' +
              '<span id="rmHeaderCountBadge" class="rm-quiet-count">' + countLabel + '</span>' +
            '</div>' +
            '<div class="rm-subpanel-actions">' +
              (isWishlist
                ? '<button type="button" id="rmSubFullViewBtn" class="btn" onclick="closeRightMenuOverlayClient(event,true);loadWishlist(state.wlFolder || \\'root\\')" title="Komplette Merkliste & Playlisten-Verwaltung im Hauptfenster öffnen">' + uiIcoClient("folder", "ui-ico-xs") + 'Vollansicht</button>'
                : (totalRaw > 0 ? '<button type="button" id="rmSubClearRecentBtn" class="btn danger" onclick="clearAllRecentViewed()" title="Gesamten Verlauf leeren">' + uiIcoClient("trash", "ui-ico-xs") + 'Leeren</button>' : '')) +
              '<button type="button" id="rmHeaderResetBtn" class="btn danger" style="display:' + (hasActiveFilter ? 'inline-flex' : 'none') + '" onclick="resetRightMenuFiltersClient()" title="Alle Sortierungen & Filter zurücksetzen">' + uiIcoClient("reset", "ui-ico-xs") + 'Reset</button>' +
              '<button type="button" id="rmSubBackBtn" class="btn" onclick="closeRightMenuSubPanelClient(true)" title="Panel schließen (Pfeil rechts)">Übersicht<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>' +
            '</div>' +
          '</div>' +
          playlistBarHtml +
          '<div class="rm-compact-toolbar">' +
            '<div class="rm-search-wrap">' +
              '<svg class="ui-ico rm-search-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
              '<input id="rmQueryInput" type="search" inputmode="search" autocomplete="off" spellcheck="false" aria-label="Titel suchen" class="rm-ctrl-input ' + (hasQuery ? 'rm-ctrl-active' : '') + '" placeholder="Titel suchen…" value="' + esc(state.rmQuery || "") + '" oninput="setRightMenuFilterFieldClient(\\'rmQuery\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();clearRightMenuQueryClient(event);}" title="Einträge nach Titel durchsuchen" />' +
              '<button type="button" id="rmQueryClearBtn" class="rm-query-clear-btn" style="display:' + (hasQuery ? 'inline-flex' : 'none') + '" onclick="clearRightMenuQueryClient(event)" title="Suchtext löschen" aria-label="Suchtext löschen"><svg class="ui-ico" style="width:9.5px;height:9.5px;stroke-width:2.5" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
            '</div>' +
            '<select id="rmSortSelect" class="rm-ctrl-select ' + (state.rmSort && state.rmSort !== "added_desc" ? 'rm-ctrl-active' : '') + '" onchange="setRightMenuFilterFieldClient(\\'rmSort\\',this.value)" title="Sortierung wählen">' +
              '<option value="added_desc"' + (state.rmSort === "added_desc" ? " selected" : "") + '>Neueste zuerst</option>' +
              '<option value="added_asc"' + (state.rmSort === "added_asc" ? " selected" : "") + '>Älteste zuerst</option>' +
              '<option value="rating_desc"' + (state.rmSort === "rating_desc" ? " selected" : "") + '>Beste Bewertung</option>' +
              '<option value="rating_asc"' + (state.rmSort === "rating_asc" ? " selected" : "") + '>Niedrigste Bew.</option>' +
              '<option value="year_desc"' + (state.rmSort === "year_desc" ? " selected" : "") + '>Jahr: Neu → Alt</option>' +
              '<option value="year_asc"' + (state.rmSort === "year_asc" ? " selected" : "") + '>Jahr: Alt → Neu</option>' +
              '<option value="title_asc"' + (state.rmSort === "title_asc" ? " selected" : "") + '>Titel: A–Z</option>' +
              '<option value="title_desc"' + (state.rmSort === "title_desc" ? " selected" : "") + '>Titel: Z–A</option>' +
            '</select>' +
            '<button type="button" id="rmFilterDrawerToggleBtn" class="btn rm-filter-toggle-btn ' + (advFilterCount > 0 ? 'is-active ' : '') + (isAdvFiltersOpen ? 'is-open' : '') + '" aria-expanded="' + (isAdvFiltersOpen ? 'true' : 'false') + '" onclick="toggleRightMenuAdvancedFiltersClient()" title="Erweiterte Filter (Typ, FSK, Jahr, Bewertung, A–Z) ein- oder ausblenden">' +
              '<svg class="ui-ico ui-ico-xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>' +
              '<span class="rm-filter-toggle-lbl">' + (advFilterCount > 0 ? ('Filter · ' + advFilterCount) : 'Filter') + '</span>' +
            '</button>' +
          '</div>' +
          advancedDrawerHtml +
          '<div id="rmEntriesScrollMount" class="rm-entries-scroll">' +
            buildRightMenuEntriesHtmlClient(items, tabMode) +
          '</div>');

        const newMount = document.getElementById("rmEntriesScrollMount");
        if (newMount && prevEntriesScrollTop > 0) {
          newMount.scrollTop = prevEntriesScrollTop;
        }
        bindRightMenuEntriesScrollAutoLoadClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }

        if (jumpToFirstEntry && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          focusRightMenuSubPanelBestTarget(false);
        } else if (prevSubFocus && shouldUseAutoSpatialFocusClient() && typeof setSpatialFocus === "function") {
          const isVisRestore = (el) => Boolean(el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null);
          let restored = null;
          if (prevSubFocus.kind === "entry") {
            let card = null;
            if (prevSubFocus.rmKey && typeof CSS !== "undefined" && CSS.escape) {
              card = subPanel.querySelector('#rmEntriesScrollMount .rm-entry-card[data-rm-key="' + CSS.escape(prevSubFocus.rmKey) + '"]');
            }
            if (!card) {
              const allCards = subPanel.querySelectorAll("#rmEntriesScrollMount .rm-entry-card");
              if (allCards.length > 0) {
                card = allCards[Math.min(allCards.length - 1, Math.max(0, prevSubFocus.entryIdx))];
              }
            }
            if (card) {
              if (prevSubFocus.btnIdx >= 0) {
                const btns = card.querySelectorAll(".btn");
                if (btns[prevSubFocus.btnIdx] && isVisRestore(btns[prevSubFocus.btnIdx])) restored = btns[prevSubFocus.btnIdx];
              }
              if (!restored && isVisRestore(card)) restored = card;
            }
          } else if (prevSubFocus.kind === "letter" && typeof CSS !== "undefined" && CSS.escape) {
            const chip = subPanel.querySelector('.rm-az-chip[data-rm-letter="' + CSS.escape(prevSubFocus.letter) + '"]');
            if (isVisRestore(chip)) restored = chip;
          } else if (prevSubFocus.kind === "id" && prevSubFocus.id) {
            const byId = document.getElementById(prevSubFocus.id);
            if (byId && subPanel.contains(byId) && isVisRestore(byId)) restored = byId;
          }
          if (restored) {
            setSpatialFocus(restored, false);
          } else {
            focusRightMenuSubPanelBestTarget(true);
          }
        } else if (!shouldUseAutoSpatialFocusClient() && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      function toggleRecentViewedCollapsedClient() {
        state.recentStripCollapsed = !state.recentStripCollapsed;
        refreshRecentViewedStripDom();
      }

      function scrollRecentStripClient(dirStep) {
        const track = document.getElementById("recentViewedStripTrack") || document.querySelector(".recent-strip");
        if (!track) return;
        triggerTmaHapticClient("selection");
        const stepPx = Math.max(220, Math.round(track.clientWidth * 0.65));
        track.scrollBy({ left: (Number(dirStep) || 1) * stepPx, behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
      }

      // Verlauf „Zuletzt gesehen“ lebt zentral im rechten Schnellmenü – keine separate Leiste mehr auf der Hauptseite
      function buildRecentViewedStripHtml() {
        return "";
      }

      function refreshRecentViewedStripDom() {
        const mount = document.getElementById("recentViewedMount");
        if (mount) tpClearElClient(mount);
      }

      async function playInstantTrailerFromCard(ev, typeCode, id, titleText, posterPath) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const tc = typeCode === "s" ? "s" : "m";
        const activeStage = document.getElementById("detailHeroStageEl");
        if (activeStage && state.activeDetails && String(state.activeDetails.id) === String(id) && state.activeDetails.typeCode === tc) {
          if (typeof enterDetailForegroundTrailerModeClient === "function") {
            enterDetailForegroundTrailerModeClient(ev);
            return;
          }
        }
        const resolvedTitle = titleText || (ev?.target?.closest?.(".card")?.getAttribute("data-card-title")) || "";
        await openDetails(tc, id, true, resolvedTitle, posterPath);
      }

      function switchInstantTrailerModalProvider(sourceKey) {
        setTrailerProvider(sourceKey);
        switchEmbedSource(sourceKey, false);
        const modalBtns = document.querySelectorAll("#modalRoot button[data-tp-id]");
        modalBtns.forEach(b => {
          const pid = b.getAttribute("data-tp-id") || "";
          const tpObj = TRAILER_PROVIDERS_CLIENT.find(x => x.id === pid);
          const isMatch = pid === sourceKey;
          b.classList.add("btn");
          b.classList.toggle("blue", Boolean(isMatch));
          if (tpObj) b.textContent = tpObj.label + (isMatch ? " ✓ Standard" : "");
        });
      }

      // Universelle Client-Hilfsfunktion: Normalisiert TMDb-Poster-Pfade UND volle Fallback-URLs (OMDb, Wikidata, TVMaze, iTunes)
      function isInvalidPosterTokenClient(rawVal) {
        const s = String(rawVal || "").trim();
        if (!s) return true;
        const low = s.toLowerCase();
        return (
          low === "null" ||
          low === "undefined" ||
          low === "n/a" ||
          low === "none" ||
          low.includes("via.placeholder.com") ||
          low.includes("placehold.co")
        );
      }

      function isBlockedPrivateOrLocalImageHostClient(rawHostname) {
        const host = String(rawHostname || "").trim().toLowerCase().replace(/^\\[|\\]$/g, "");
        if (!host) return true;
        if (
          host === "localhost" ||
          host === "ip6-localhost" ||
          host === "0.0.0.0" ||
          host === "::" ||
          host === "::1" ||
          host.endsWith(".localhost") ||
          host.endsWith(".local") ||
          host.endsWith(".internal") ||
          host.endsWith(".home.arpa") ||
          !host.includes(".")
        ) {
          return true;
        }
        const v4 = host.match(/^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/);
        if (v4) {
          const a = Number(v4[1]);
          const b = Number(v4[2]);
          const c = Number(v4[3]);
          const d = Number(v4[4]);
          if (a > 255 || b > 255 || c > 255 || d > 255) return true;
          if (
            a === 0 ||
            a === 10 ||
            a === 127 ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127)
          ) {
            return true;
          }
          return false;
        }
        if (/^\\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
        if (host.includes(":")) {
          if (
            host === "::1" ||
            host.startsWith("fe80:") ||
            host.startsWith("fc") ||
            host.startsWith("fd") ||
            host.startsWith("::ffff:")
          ) {
            return true;
          }
        }
        return false;
      }

      function normalizeSafePublicHttpsImageUrlClient(rawHttpsOrHttp) {
        const unsafeRe = /[\\s"'()<>\\\\\\u0000-\\u001F\\u007F]/;
        if (!rawHttpsOrHttp || rawHttpsOrHttp.length > 2048 || unsafeRe.test(rawHttpsOrHttp)) return "";
        let cand = rawHttpsOrHttp;
        if (cand.startsWith("http://")) cand = "https://" + cand.slice(7);
        else if (cand.startsWith("//")) cand = "https:" + cand;
        if (!cand.startsWith("https://")) return "";
        try {
          const parsed = new URL(cand);
          if (parsed.protocol !== "https:") return "";
          if (parsed.username || parsed.password) return "";
          if (parsed.port && parsed.port !== "443") return "";
          if (isBlockedPrivateOrLocalImageHostClient(parsed.hostname)) return "";
          const serialized = parsed.toString();
          if (unsafeRe.test(serialized)) return "";
          return serialized;
        } catch (_e) {
          return "";
        }
      }

      function resolveTmdbImageUrl(raw, size = "w342") {
        const rawSz = String(size || "w342").trim();
        let sz = /^(?:w\\d+|h\\d+|original)$/i.test(rawSz) ? rawSz : "w342";
        if (typeof window !== "undefined" && typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) {
          const szLow = sz.toLowerCase();
          if (szLow === "original" || szLow === "w1280") {
            sz = (window.innerWidth || 1024) <= 640 ? "w500" : "w780";
          } else if (szLow === "w780" && (window.innerWidth || 1024) <= 520) {
            sz = "w500";
          } else if (szLow === "w500") {
            sz = "w342";
          }
        }
        const val = String(raw || "").trim();
        if (!val || val.length > 700000 || isInvalidPosterTokenClient(val)) return "";
        const low = val.toLowerCase();
        if (low.startsWith("data:image/")) {
          return /^data:image\\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/=]{8,680000}$/i.test(val) ? val : "";
        }
        if (/[\\s"'()<>\\\\\\u0000-\\u001F\\u007F]/.test(val)) return "";

        // Vollständige TMDB-URLs normalisieren (immer HTTPS + gewünschte speicherschonende Größe erzwingen)
        const tmdbFullMatch = val.match(/^https?:\\/\\/image\\.tmdb\\.org\\/t\\/p\\/(?:w\\d+|h\\d+|original)(\\/[A-Za-z0-9._/-]+)$/i);
        if (tmdbFullMatch) {
          const tmdbPath = tmdbFullMatch[1];
          if (tmdbPath.includes("..") || tmdbPath.includes("//")) return "";
          return "https://image.tmdb.org/t/p/" + sz + tmdbPath;
        }
        if (low.startsWith("https://") || low.startsWith("http://") || val.startsWith("//")) {
          return normalizeSafePublicHttpsImageUrlClient(val);
        }

        // Relative Pfade (/abc.jpg, abc.jpg oder t/p/w500/abc.jpg) normalisieren
        const stripped = val.replace(/^\\/?t\\/p\\/(?:w\\d+|h\\d+|original)\\/?/i, "");
        if (!stripped || /^[a-z][a-z0-9+.-]*:/i.test(stripped)) return "";
        const cleanPath = stripped.startsWith("/") ? stripped : ("/" + stripped);
        if (cleanPath.length < 4 || cleanPath.includes("..") || cleanPath.includes("//") || !/^\\/[A-Za-z0-9._/-]{3,240}$/.test(cleanPath)) return "";
        return "https://image.tmdb.org/t/p/" + sz + cleanPath;
      }

      function pickTmdbPosterRawClient(obj) {
        if (!obj || typeof obj !== "object") return "";
        const cands = [obj.poster_path, obj.poster, obj.poster_url, obj.external_poster_url];
        for (const c of cands) {
          if (resolveTmdbImageUrl(c, "w342")) return String(c).trim();
        }
        return "";
      }

      function pickTmdbBackdropRawClient(obj) {
        if (!obj || typeof obj !== "object") return "";
        const cands = [obj.backdrop_path, obj.backdrop, obj.backdrop_url];
        for (const c of cands) {
          if (resolveTmdbImageUrl(c, "w780")) return String(c).trim();
        }
        return "";
      }

      if (typeof window !== "undefined") {
        window.resolveTmdbImageUrl = resolveTmdbImageUrl;
        window.pickTmdbPosterRawClient = pickTmdbPosterRawClient;
        window.pickTmdbBackdropRawClient = pickTmdbBackdropRawClient;
      }

      function resolvePosterUrlClient(posterPathOrUrl, size, fallbackUrl) {
        const sz = size || "w342";
        return resolveTmdbImageUrl(posterPathOrUrl, sz) || resolveTmdbImageUrl(fallbackUrl, sz) || "";
      }

      function toSafeCssUrlTokenClient(rawUrl) {
        const u = String(rawUrl || "").trim();
        if (!u || /[\\s'"()<>\\\\;\\u0000-\\u001F\\u007F]/.test(u)) return "";
        if (u.startsWith("https://")) return normalizeSafePublicHttpsImageUrlClient(u);
        if (/^data:image\\/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/=]{8,680000}$/i.test(u)) return u;
        return "";
      }

      // Live-Synchronisation eines geheilten / nachgeladenen / manuell geänderten Posters zurück in Katalog-Karten, Merkliste, Similar & Hero
      function syncCardPosterInDom(typeCode, id, resolvedPosterUrl, forceReplace = false) {
        if (!id || !resolvedPosterUrl) return;
        const safeUrl = String(resolvedPosterUrl || "").trim();
        if (!safeUrl || (!safeUrl.startsWith("https://") && !safeUrl.startsWith("data:image/"))) return;
        const tc = typeCode === "s" ? "s" : "m";
        const key = tc + "_" + id;
        const shouldSwapImg = (img) => {
          if (!img) return false;
          if (forceReplace) return true;
          if (img.classList.contains("is-poster-broken")) return true;
          if (img.getAttribute("data-cover-missing") === "1") return true;
          const curSrc = String(img.getAttribute("src") || "").trim();
          const lazySrc = String(img.getAttribute("data-lazy-src") || "").trim();
          if (!curSrc || curSrc.includes("via.placeholder.com") || curSrc.includes("placehold.co") || curSrc.startsWith("data:image/svg+xml")) {
            return !lazySrc || lazySrc.startsWith("data:image/svg+xml") || lazySrc.includes("via.placeholder.com");
          }
          return false;
        };
        const applyUrlToImg = (img) => {
          if (!shouldSwapImg(img)) return;
          img.removeAttribute("data-cover-missing");
          img.removeAttribute("data-lazy-src");
          if (!img._coverTriedUrls) img._coverTriedUrls = new Set();
          if (safeUrl.startsWith("https://")) {
            img._coverTriedUrls.add(safeUrl);
            img._coverTriedUrls.add(safeUrl.split("?")[0]);
            img.dataset.coverServerHealTried = "1";
            const srcAlreadyMatches = img.getAttribute("src") === safeUrl;
            if (!img._coverLoadBound) {
              img._coverLoadBound = true;
              img.addEventListener("load", () => {
                const loadedSrc = String(img.getAttribute("src") || "");
                if (img.hasAttribute("data-lazy-src") || loadedSrc === LAZY_POSTER_PLACEHOLDER_SVG) return;
                img.classList.remove("is-loading", "is-poster-broken");
                img.classList.add("is-loaded");
                if (loadedSrc.startsWith("https://")) img.dataset.coverHealDone = "1";
                const w = img.closest ? img.closest(".card-poster-wrap") : null;
                if (w) w.classList.remove("has-poster-fallback");
              });
            }
            img.classList.remove("is-poster-broken");
            if (srcAlreadyMatches && img.complete && img.naturalWidth > 0) {
              img.dataset.coverHealDone = "1";
              img.classList.remove("is-loading");
              img.classList.add("is-loaded");
            } else {
              img.dataset.coverHealDone = "0";
              img.classList.add("is-loading");
            }
          } else {
            img.dataset.coverHealDone = "1";
            img.classList.remove("is-loading", "is-poster-broken");
            img.classList.add("is-loaded");
          }
          img._origLazyCoverSrc = safeUrl;
          const wrap = img.closest ? img.closest(".card-poster-wrap") : null;
          if (wrap) wrap.classList.remove("has-poster-fallback");
          if (img.getAttribute("src") !== safeUrl) {
            img.setAttribute("src", safeUrl);
          }
        };
        document.querySelectorAll('.card[data-card-key="' + key + '"] img, img[data-cover-key="' + key + '"]').forEach(applyUrlToImg);

        if (Array.isArray(state.items)) {
          state.items.forEach(it => {
            if (!it || String(it.id) !== String(id)) return;
            const itTc = typeof resolveHeroSlideTypeCodeClient === "function"
              ? resolveHeroSlideTypeCodeClient(it)
              : ((it.media_type === "tv" || it.media_type === "s" || it.typeCode === "s" || (it.first_air_date && !it.release_date))
                ? "s"
                : ((it.media_type === "movie" || it.media_type === "m" || it.typeCode === "m") ? "m" : state.type));
            if (itTc !== tc) return;
            if (forceReplace || (!it.poster_path && !it.external_poster_url)) {
              if (safeUrl.startsWith("https://image.tmdb.org/t/p/")) {
                const m = safeUrl.match(/\\/t\\/p\\/(?:w\\d+|original)(\\/[^?]+)/);
                it.poster_path = m ? m[1] : safeUrl;
              } else {
                it.poster_path = null;
                it.external_poster_url = safeUrl;
              }
            }
          });
        }
        if (Array.isArray(state.cachedWishlistItems)) {
          state.cachedWishlistItems.forEach(it => {
            if (!it) return;
            const isSer = it.contentType === "series" || it.contentType === "episode";
            const tid = isSer && it.contentType === "episode" ? it.seriesId : it.tmdbId;
            if ((isSer ? "s" : "m") === tc && String(tid) === String(id)) {
              if (forceReplace || isInvalidPosterTokenClient(it.poster) || String(it.poster || "").startsWith("data:image/svg+xml")) {
                it.poster = safeUrl;
              }
            }
          });
        }
        if (Array.isArray(state.heroSlides)) {
          state.heroSlides.forEach(sl => {
            if (!sl || String(sl.id) !== String(id)) return;
            const slTc = typeof resolveHeroSlideTypeCodeClient === "function"
              ? resolveHeroSlideTypeCodeClient(sl)
              : ((sl.media_type === "tv" || sl.media_type === "s" || sl.typeCode === "s" || (sl.first_air_date && !sl.release_date))
                ? "s"
                : ((sl.media_type === "movie" || sl.media_type === "m" || sl.typeCode === "m") ? "m" : state.type));
            if (slTc !== tc) return;
            if (forceReplace || (!sl.poster_path && !sl.external_poster_url)) {
              if (safeUrl.startsWith("https://image.tmdb.org/t/p/")) {
                const m = safeUrl.match(/\\/t\\/p\\/(?:w\\d+|original)(\\/[^?]+)/);
                sl.poster_path = m ? m[1] : safeUrl;
              } else {
                sl.poster_path = null;
                sl.external_poster_url = safeUrl;
              }
            }
          });
        }
      }

      // Klappt die Episodenliste (S01E01 – Titel) einer Serie in Playlisten / Merkliste / Admin-Editor auf oder zu
      function toggleSeriesEpisodesDrawerClient(ev, drawerId, triggerEl) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const safeDrawerId = String(drawerId || "").replace(/[^a-zA-Z0-9_-]/g, "_");
        if (!safeDrawerId) return;
        const box = document.getElementById("epDrawer_" + safeDrawerId);
        const icon = document.getElementById("epDrawerIcon_" + safeDrawerId);
        if (!box) return;
        const isHidden = box.style.display === "none";
        box.style.display = isHidden ? "flex" : "none";
        if (icon) icon.textContent = isHidden ? "▴" : "▾";
        const triggerBtn = (triggerEl && typeof triggerEl.setAttribute === "function")
          ? triggerEl
          : (ev && ev.currentTarget && typeof ev.currentTarget.setAttribute === "function"
              ? ev.currentTarget
              : (icon && icon.closest ? icon.closest("button") : null));
        if (triggerBtn) triggerBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      if (typeof document !== "undefined" && !window._tpSeriesDrawerDelegatedBound) {
        window._tpSeriesDrawerDelegatedBound = true;
        document.addEventListener("click", function(ev) {
          const target = ev && ev.target && typeof ev.target.closest === "function"
            ? ev.target.closest("[data-drawer-id]")
            : null;
          if (!target) return;
          const drawerId = target.getAttribute("data-drawer-id");
          if (drawerId) {
            toggleSeriesEpisodesDrawerClient(ev, drawerId, target);
          }
        });
      }

      // Live-Synchronisation des Favoriten-Badges (🔖 / ✓) zwischen Detail-Modal, Hintergrund-Grid & Cache (#6)
      function syncCardWishlistBadgeInDom(typeCode, id, isSaved, triggerPop = false) {
        const normType = (typeCode === "s" || typeCode === "tv" || typeCode === "series") ? "s" : "m";
        const key = normType + "_" + id;
        const canonicalKey = toCanonicalMediaIdClient(normType, id);
        if (isSaved) {
          savedKeysSet.add(canonicalKey);
          if (normType === "s") savedKeysSet.delete("s_" + id);
        } else {
          savedKeysSet.delete(canonicalKey);
          if (normType === "s") savedKeysSet.delete("s_" + id);
        }
        document.querySelectorAll('.card[data-card-key="' + key + '"]').forEach(cardEl => {
          cardEl.classList.toggle("card-saved", Boolean(isSaved));
          cardEl.setAttribute("data-card-saved", isSaved ? "1" : "0");
          const btn = cardEl.querySelector(".card-quick-save");
          if (btn) {
            btn.classList.toggle("saved", Boolean(isSaved));
            btn.textContent = isSaved ? "✓" : "🔖";
            btn.setAttribute("title", isSaved ? "In deiner Merkliste gespeichert (Tipp oder gedrückt halten zum Entfernen)" : "In Merkliste speichern (Tipp oder Karte gedrückt halten)");
            const isLitePop = Boolean(typeof document !== "undefined" && document.body && document.body.getAttribute("data-perf") === "lite");
            if (triggerPop && !isLitePop) {
              btn.classList.remove("quick-save-pop");
              void btn.offsetWidth; // Reflow erzwingen für erneute CSS-Keyframe-Animation
              btn.classList.add("quick-save-pop");
              setTimeout(() => {
                btn.classList.remove("quick-save-pop");
              }, 360);
            }
          }
        });
        // Hero-Slider Speichern-Button (#heroBtnWishlist) live mitsynchronisieren
        const heroWlBtn = document.getElementById("heroBtnWishlist");
        if (heroWlBtn && heroWlBtn.getAttribute("data-hero-wl-key") === key) {
          const heroWlTxt = isSaved ? "Gespeichert" : "Speichern";
          heroWlBtn.classList.toggle("saved", Boolean(isSaved));
          heroWlBtn.setAttribute("aria-label", heroWlTxt);
          heroWlBtn.replaceChildren(
            tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("path", { d: isSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
            ]),
            tpElClient("span", { "class": "act-btn-label", text: heroWlTxt })
          );
          heroWlBtn.setAttribute("title", isSaved ? "Aus deiner Merkliste entfernen" : "Direkt in deiner Merkliste speichern");
          if (typeof window.scheduleSmartActionBarSyncClient === "function") {
            window.scheduleSmartActionBarSyncClient(document.getElementById("heroActionsBox"));
          }
        }
        // Detail-Modal Buttons mitsynchronisieren, falls Modal für diesen Titel aktuell geöffnet ist
        if (state && state.activeDetails && String(state.activeDetails.id) === String(id) && state.activeDetails.typeCode === normType) {
          state.activeDetails.isSaved = Boolean(isSaved);
          const modalBtn = document.getElementById("modalWishlistBtn");
          if (modalBtn) {
            const modalWlTxt = isSaved ? "Gespeichert" : "Speichern";
            modalBtn.classList.add("detail-btn-glass");
            modalBtn.classList.toggle("saved", Boolean(isSaved));
            modalBtn.setAttribute("aria-pressed", isSaved ? "true" : "false");
            modalBtn.setAttribute("aria-label", modalWlTxt);
            modalBtn.setAttribute("title", isSaved ? "Aus Merkliste entfernen" : "In Merkliste speichern");
            modalBtn.replaceChildren(
              tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: isSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
              ]),
              tpElClient("span", { "class": "act-btn-label", text: modalWlTxt })
            );
            if (typeof window.scheduleSmartActionBarSyncClient === "function") {
              window.scheduleSmartActionBarSyncClient(document.getElementById("detailActionPrimaryGroupEl"));
            }
          }
          const stickyModalBtn = document.getElementById("modalStickyWishlistBtn");
          if (stickyModalBtn) {
            stickyModalBtn.classList.add("detail-btn-glass");
            stickyModalBtn.classList.toggle("saved", Boolean(isSaved));
            stickyModalBtn.setAttribute("aria-label", isSaved ? "Gespeichert" : "Speichern");
            stickyModalBtn.replaceChildren(
              tpSvgElClient("svg", { "class": "ui-ico ui-ico-sm", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: isSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
              ]),
              tpElClient("span", { "class": "sticky-btn-label", text: isSaved ? "Gespeichert" : "Speichern" })
            );
          }
        }
        for (const [cKey, cVal] of clientDetailsCache.entries()) {
          if (cKey.startsWith(key + "_") && cVal && cVal.data) {
            cVal.data.isSaved = Boolean(isSaved);
          }
        }
        if (typeof syncRightMenuBadgesClient === "function") {
          syncRightMenuBadgesClient();
        }
        if (typeof syncCatalogFocusInfoBarClient === "function") {
          syncCatalogFocusInfoBarClient();
        }
      }
