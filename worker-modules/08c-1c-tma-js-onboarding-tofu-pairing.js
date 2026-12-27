      // =========================================================================
      // 0d. KONTEXT-SENSITIVER 1-KLICK-ASSISTENT FUER GERAETE OHNE FILM-SCHLUESSEL
      // =========================================================================
      const _tpDeviceOnboardingState = {
        activeOption: "none",
        pairingState: null,
        pairingBusy: false,
        pairingError: "",
        pairCodeInputOpen: false,
        pairCodeBusy: false,
        pairCodeFeedback: "",
        pairCodeFeedbackKind: "",
        importOpen: false,
        importBusy: false,
        importMsg: "",
        importKind: "",
        bootstrapConflict: null,
        moreOptionsOpen: false,
        waitAutoEnabled: true,
        waitChecking: false,
        waitLastCheckedAt: 0,
        waitAutoAttempts: 0,
        waitNextDelayMs: 5000,
        waitNextAt: 0,
        waitVisibleElapsedMs: 0,
        waitWindowStartedAt: 0,
        waitWindowExhausted: false,
        waitMsg: "",
        waitTimer: null,
        waitCountdownTimer: null,
        pairCountdownTimer: null,
        keyReceivedBannerUntil: 0,
        keyReceivedBannerTimer: null,
        kcommitMismatchDiag: null
      };

      function stopDeviceOnboardingWaitCountdownClient() {
        if (_tpDeviceOnboardingState.waitCountdownTimer) {
          clearInterval(_tpDeviceOnboardingState.waitCountdownTimer);
          _tpDeviceOnboardingState.waitCountdownTimer = null;
        }
      }

      function getDeviceOnboardingLiveChipStateClient() {
        const ob = _tpDeviceOnboardingState;
        const isHidden = typeof document !== "undefined" && document.visibilityState !== "visible";
        const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
        if (ob.waitChecking) {
          return { text: "Prüfe jetzt…", paused: false };
        }
        if (isOffline) {
          return { text: "Pausiert (offline)", paused: true };
        }
        if (isHidden) {
          return { text: "Pausiert (Tab verborgen)", paused: true };
        }
        if (!ob.waitAutoEnabled) {
          return {
            text: ob.waitWindowExhausted ? "Auto-Prüfung beendet (2 Min.)" : "Auto-Prüfung pausiert",
            paused: true
          };
        }
        const now = Date.now();
        const remainSec = ob.waitNextAt > now
          ? Math.max(1, Math.ceil((ob.waitNextAt - now) / 1000))
          : Math.max(1, Math.round(Number(ob.waitNextDelayMs || 5000) / 1000));
        return { text: "Prüfe automatisch in " + remainSec + " s…", paused: false };
      }

      function renderDeviceOnboardingLiveChipHtmlClient() {
        const chip = getDeviceOnboardingLiveChipStateClient();
        return '<span class="tp-onboard-live-chip' + (chip.paused ? ' is-paused' : '') + '" role="status" aria-live="polite">' +
          '<span class="tp-onboard-live-dot" aria-hidden="true"></span>' +
          '<span class="tp-onboard-live-chip-text">' + esc(chip.text) + '</span>' +
        '</span>';
      }

      function paintDeviceOnboardingLiveChipsDomClient() {
        if (typeof document === "undefined") return;
        const chips = document.querySelectorAll(".tp-onboard-live-chip");
        if (!chips || chips.length === 0) return;
        const chipState = getDeviceOnboardingLiveChipStateClient();
        chips.forEach((chipEl) => {
          chipEl.classList.toggle("is-paused", Boolean(chipState.paused));
          const textEl = chipEl.querySelector(".tp-onboard-live-chip-text");
          if (textEl && textEl.textContent !== chipState.text) {
            textEl.textContent = chipState.text;
          }
        });
      }

      function syncDeviceOnboardingWaitCountdownClient() {
        const active = Boolean(
          _tpDeviceOnboardingState.waitTimer &&
          _tpDeviceOnboardingState.waitAutoEnabled &&
          _tpDeviceOnboardingState.waitNextAt > 0 &&
          (typeof document === "undefined" || document.visibilityState === "visible")
        );
        if (!active) {
          stopDeviceOnboardingWaitCountdownClient();
          paintDeviceOnboardingLiveChipsDomClient();
          return;
        }
        paintDeviceOnboardingLiveChipsDomClient();
        if (!_tpDeviceOnboardingState.waitCountdownTimer) {
          _tpDeviceOnboardingState.waitCountdownTimer = setInterval(() => {
            if (typeof document !== "undefined" && document.visibilityState !== "visible") {
              stopDeviceOnboardingWaitCountdownClient();
              return;
            }
            if (!_tpDeviceOnboardingState.waitTimer && !_tpDeviceOnboardingState.waitChecking) {
              stopDeviceOnboardingWaitCountdownClient();
            }
            paintDeviceOnboardingLiveChipsDomClient();
          }, 1000);
        }
      }

      function isKeyReceivedBannerActiveClient() {
        return Number(_tpDeviceOnboardingState.keyReceivedBannerUntil || 0) > Date.now();
      }

      function showKeyReceivedSuccessBannerClient(durationMs) {
        const ms = Math.max(2500, Math.min(8000, Number(durationMs || 4800)));
        _tpDeviceOnboardingState.keyReceivedBannerUntil = Date.now() + ms;
        _tpDeviceOnboardingState.kcommitMismatchDiag = null;
        window._tpStatusBannerDismissed = false;
        if (_tpDeviceOnboardingState.keyReceivedBannerTimer) {
          clearTimeout(_tpDeviceOnboardingState.keyReceivedBannerTimer);
          _tpDeviceOnboardingState.keyReceivedBannerTimer = null;
        }
        _tpDeviceOnboardingState.keyReceivedBannerTimer = setTimeout(() => {
          _tpDeviceOnboardingState.keyReceivedBannerTimer = null;
          _tpDeviceOnboardingState.keyReceivedBannerUntil = 0;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        }, ms + 80);
      }

      function stopDeviceOnboardingPairCountdownClient() {
        if (_tpDeviceOnboardingState.pairCountdownTimer) {
          clearInterval(_tpDeviceOnboardingState.pairCountdownTimer);
          _tpDeviceOnboardingState.pairCountdownTimer = null;
        }
      }

      function syncDeviceOnboardingPairCountdownClient() {
        const pst = _tpDeviceOnboardingState.pairingState;
        const active = Boolean(
          pst &&
          (pst.status === "pending" || pst.status === "sas_ready") &&
          Number(pst.expires_at || 0) > 0
        );
        if (!active) {
          stopDeviceOnboardingPairCountdownClient();
          return;
        }
        const updateSpan = () => {
          if (typeof document === "undefined" || document.hidden) return;
          const el = document.getElementById("tpOnboardPairCountdownSec");
          if (!el) return;
          const cur = _tpDeviceOnboardingState.pairingState;
          if (!cur || (cur.status !== "pending" && cur.status !== "sas_ready")) {
            stopDeviceOnboardingPairCountdownClient();
            return;
          }
          const left = Math.max(0, Math.ceil((Number(cur.expires_at || 0) - Date.now()) / 1000));
          el.textContent = left > 0 ? ("noch " + left + " s gültig") : "abgelaufen";
          if (left <= 0) {
            stopDeviceOnboardingPairCountdownClient();
          }
        };
        if (!_tpDeviceOnboardingState.pairCountdownTimer) {
          _tpDeviceOnboardingState.pairCountdownTimer = setInterval(updateSpan, 1000);
        }
      }

      function stopDeviceOnboardingTimersClient() {
        if (_tpDeviceOnboardingState.waitTimer) {
          clearTimeout(_tpDeviceOnboardingState.waitTimer);
          _tpDeviceOnboardingState.waitTimer = null;
        }
        _tpDeviceOnboardingState.waitNextAt = 0;
        _tpDeviceOnboardingState.waitWindowStartedAt = 0;
        stopDeviceOnboardingWaitCountdownClient();
        stopDeviceOnboardingPairCountdownClient();
        if (window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          try { window.TelePortKeyring.stopNewDevicePairingPoll(); } catch (_e) {}
        }
      }

      function getDeviceOnboardingContextClient() {
        let krState = null;
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getDeviceOnboardingState === "function") {
            krState = window.TelePortKeyring.getDeviceOnboardingState();
          }
        } catch (_e) {}
        const activeDeviceCount =
          krState && typeof krState.active_device_count === "number" && Number.isFinite(krState.active_device_count)
            ? krState.active_device_count
            : (krState && typeof krState.activeDeviceCount === "number" && Number.isFinite(krState.activeDeviceCount)
                ? krState.activeDeviceCount
                : null);
        const deviceRegistered =
          krState && typeof krState.device_registered === "boolean"
            ? krState.device_registered
            : (krState && typeof krState.deviceRegisteredOnServer === "boolean"
                ? krState.deviceRegisteredOnServer
                : null);
        const deviceHasRegMac =
          krState && typeof krState.device_has_reg_mac === "boolean"
            ? krState.device_has_reg_mac
            : (krState && typeof krState.deviceHasRegMacOnServer === "boolean"
                ? krState.deviceHasRegMacOnServer
                : null);
        const isLeafDevice = Boolean(krState && krState.isLeafDevice);
        const needsPskUpgrade = Boolean(
          (krState && krState.needsPskUpgrade) ||
          (deviceRegistered === true && deviceHasRegMac === false && !isLeafDevice)
        );
        const hasLiveAppKey = Boolean(krState && (krState.hasLiveAppKey || krState.hasFilmKey));
        const krBootstrapErr = krState && krState.lastBootstrapError && !krState.lastBootstrapError.ok
          ? krState.lastBootstrapError
          : null;
        const conflict = _tpDeviceOnboardingState.bootstrapConflict || krBootstrapErr || null;
        return {
          krState,
          activeDeviceCount,
          deviceRegistered,
          deviceHasRegMac,
          isLeafDevice,
          needsPskUpgrade,
          hasLiveAppKey,
          conflict
        };
      }

      let _tpTofuDiagnosisModalCleanup = null;

      function formatTelePortShortFingerprintClient(rawKey) {
        const clean = String(rawKey || "").trim();
        if (!clean) return "—";
        if (clean.endsWith("…") && clean.length <= 12) return clean;
        return clean.length > 8 ? (clean.slice(0, 8) + "…") : clean;
      }

      function extractTelePortTofuErrorInfoClient(err) {
        if (!err) return null;
        const code = String((err && err.code) || (err && err.errorCode) || "").trim().toUpperCase();
        const details = (err && typeof err.details === "object" && err.details) ? err.details : {};
        const reason = String(details.reason || "").trim().toUpperCase();
        const msg = String((err && err.message) || (typeof err === "string" ? err : "") || "").trim();

        const isOutdatedInvite =
          code === "INVITE_ADMIN_KEY_OUTDATED" ||
          reason === "INVITE_ADMIN_KEY_OUTDATED" ||
          msg.includes("QR-/TPKEY1-Code ist veraltet");

        if (isOutdatedInvite) {
          const serverFp = formatTelePortShortFingerprintClient(
            details.serverFingerprint || details.serverAdminPubKeyB64u || (window._tpServerTgApiConfigState && window._tpServerTgApiConfigState.admin_ed25519_pubkey) || ""
          );
          const codeFp = formatTelePortShortFingerprintClient(
            details.codeFingerprint || details.codeAdminPubKeyB64u || details.incomingFingerprint || details.incomingAdminPubKeyB64u || ""
          );
          return {
            kind: "outdated_invite",
            code: "INVITE_ADMIN_KEY_OUTDATED",
            serverFp,
            codeFp,
            message: "Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen."
          };
        }

        const isAdminTofuMismatch =
          code === "TOFU_ADMIN_KEY_MISMATCH" ||
          reason === "TOFU_ADMIN_KEY_MISMATCH" ||
          (
            (code === "TOFU_VIOLATION" || (err && err.name === "TofuViolationError")) &&
            reason !== "TOFU_BEACON_MISMATCH" &&
            !/beacon_chat_id/i.test(msg)
          ) ||
          /TOFU_ADMIN_KEY_MISMATCH|Admin-Ed25519-Public-Key|Admin-Key-Mismatch/i.test(msg);

        if (!isAdminTofuMismatch) return null;

        let localRaw = details.pinnedFingerprint || details.pinnedAdminPubKeyB64u || "";
        let incomingRaw = details.incomingFingerprint || details.incomingAdminPubKeyB64u || "";
        if (!localRaw && window.TelePortKeyring && typeof window.TelePortKeyring.getPinnedAdminPubKey === "function") {
          try { localRaw = window.TelePortKeyring.getPinnedAdminPubKey() || ""; } catch (_e) {}
        }
        if (!localRaw || !incomingRaw) {
          const m = msg.match(/Lokal gespeichert:\\s*([^\\s]+)\\s+vs\\.\\s+Server \\/ neuer Code:\\s*([^\\s]+)/i);
          if (m) {
            if (!localRaw) localRaw = m[1];
            if (!incomingRaw) incomingRaw = m[2];
          }
        }
        return {
          kind: "tofu_mismatch",
          code: "TOFU_ADMIN_KEY_MISMATCH",
          localFp: formatTelePortShortFingerprintClient(localRaw),
          incomingFp: formatTelePortShortFingerprintClient(incomingRaw),
          source: String(details.source || "server"),
          message: msg || "TOFU-Sicherheitsalarm: Der lokal gespeicherte Admin-Schlüssel stimmt nicht mit dem Server überein."
        };
      }

      let _tpTofuResetInProgress = false;
      let _tpTofuActiveModalSignature = "";

      function closeTelePortTofuDiagnosisModalClient(force) {
        if (_tpTofuResetInProgress && !force) return;
        _tpTofuActiveModalSignature = "";
        if (typeof _tpTofuDiagnosisModalCleanup === "function") {
          try { _tpTofuDiagnosisModalCleanup(force); } catch (_e) {}
          return;
        }
        const existing = document.getElementById("tpTofuDiagnosisModalOverlay");
        if (existing) existing.remove();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
      }

      function openTelePortTofuDiagnosisModalClient(info) {
        if (typeof document === "undefined" || !document.body || !info) return false;
        const isOutdated = info.kind === "outdated_invite";
        const modalSig = [
          info.kind || "",
          isOutdated ? (info.serverFp || "") : (info.localFp || ""),
          isOutdated ? (info.codeFp || "") : (info.incomingFp || "")
        ].join("|");
        const existingOverlay = document.getElementById("tpTofuDiagnosisModalOverlay");
        if (existingOverlay && (_tpTofuResetInProgress || _tpTofuActiveModalSignature === modalSig)) {
          return true;
        }
        closeTelePortTofuDiagnosisModalClient(true);
        _tpTofuActiveModalSignature = modalSig;
        const prevTriggerEl =
          (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected)
            ? currentSpatialEl
            : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);

        const overlay = tpElClient("div", {
          id: "tpTofuDiagnosisModalOverlay",
          className: "tp-overlay-backdrop",
          role: "alertdialog",
          "aria-modal": "true",
          "aria-labelledby": "tpTofuDiagTitle",
          "aria-describedby": "tpTofuDiagDesc",
          style: "z-index:100550"
        });

        const card = tpElClient("div", {
          className: "tp-overlay-card tp-tofu-card " + (isOutdated ? "is-warn" : "is-danger")
        });

        let closed = false;
        const getFocusables = () => {
          const all = Array.from(card.querySelectorAll(
            'button:not([disabled]):not([hidden]), a[href], input:not([disabled]):not([hidden]), [tabindex]:not([tabindex="-1"])'
          ));
          return all.filter((el) => {
            if (!el || !el.isConnected) return false;
            if (el.closest("[hidden]")) return false;
            const style = typeof window.getComputedStyle === "function" ? window.getComputedStyle(el) : null;
            if (style && (style.display === "none" || style.visibility === "hidden")) return false;
            return true;
          });
        };

        const cleanupModal = (force) => {
          if (closed || (_tpTofuResetInProgress && !force)) return;
          closed = true;
          _tpTofuActiveModalSignature = "";
          window.removeEventListener("keydown", onModalKeyDown, true);
          document.removeEventListener("focusin", onModalFocusIn, true);
          if (_tpTofuDiagnosisModalCleanup === cleanupModal) {
            _tpTofuDiagnosisModalCleanup = null;
          }
          const spatialWasInside = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlay.contains(currentSpatialEl));
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          const allowAutoSpatial = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (prevTriggerEl && prevTriggerEl.isConnected) {
            setTimeout(() => {
              if (!prevTriggerEl.isConnected) return;
              if (allowAutoSpatial && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(prevTriggerEl, false);
              } else if (typeof prevTriggerEl.focus === "function") {
                try { prevTriggerEl.focus({ preventScroll: true }); } catch (_fe) {}
              }
            }, 25);
          } else if (spatialWasInside) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        };
        _tpTofuDiagnosisModalCleanup = cleanupModal;

        const onModalKeyDown = (ev) => {
          if (!ev || closed) return;
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            if (!closeBtn.disabled) cleanupModal();
            return;
          }
          if (ev.key === "Tab") {
            const focusables = getFocusables();
            if (!focusables.length) {
              ev.preventDefault();
              return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            const active = document.activeElement;
            if (ev.shiftKey) {
              if (!active || active === first || !card.contains(active)) {
                ev.preventDefault();
                last.focus();
              }
            } else {
              if (!active || active === last || !card.contains(active)) {
                ev.preventDefault();
                first.focus();
              }
            }
          }
        };

        const onModalFocusIn = (ev) => {
          if (closed || !ev || !ev.target) return;
          if (!overlay.contains(ev.target)) {
            const focusables = getFocusables();
            if (focusables.length) {
              try { focusables[0].focus({ preventScroll: true }); } catch (_fe) {}
            }
          }
        };

        const closeBtn = tpElClient("button", {
          type: "button",
          id: "tpTofuDiagCloseBtn",
          className: "btn close-slate tp-close-btn tp-tofu-close-btn",
          title: "Schließen (Esc)",
          "aria-label": "Schließen",
          onClick: () => cleanupModal()
        }, [tpCloseIcoNodeClient()]);

        const titleWrap = tpElClient("div", { className: "tp-overlay-title-wrap" }, [
          tpElClient("div", {
            id: "tpTofuDiagTitle",
            className: "tp-overlay-title ui-inline"
          }, [
            tpUiIcoNodeClient("shield", "ui-ico-sm"),
            tpElClient("span", {
              text: isOutdated
                ? "Veralteter Einladungs-Code (TPKEY1)"
                : "Admin-Schlüssel weicht ab (TOFU-Schutz)"
            })
          ])
        ]);

        const headerEl = tpElClient("div", { className: "tp-overlay-header is-top-aligned" }, [titleWrap, closeBtn]);
        card.appendChild(headerEl);

        const descEl = tpElClient("p", {
          id: "tpTofuDiagDesc",
          className: "tp-overlay-desc",
          text: isOutdated
            ? "Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen."
            : "Der Sicherheits-Schlüssel des Servers weicht von dem auf diesem Gerät gespeicherten Schlüssel ab – typisch nach einem Neu-Setup bzw. Backup-Restore oder bei einem veralteten QR-Code."
        });
        card.appendChild(descEl);

        const fpGrid = tpElClient("div", {
          className: "tp-tofu-fp-grid",
          role: "group",
          "aria-label": "Fingerprint-Vergleich"
        }, [
          tpElClient("div", {
            className: "tp-tofu-fp-col " + (isOutdated ? "is-server-ok" : "is-local")
          }, [
            tpElClient("span", {
              className: "tp-tofu-fp-label",
              text: isOutdated ? "Aktueller Server" : "Lokal gespeichert"
            }),
            tpElClient("code", {
              className: "tp-tofu-fp-badge",
              title: isOutdated ? "Fingerprint des aktuellen Servers" : "Lokal auf diesem Gerät gespeicherter Fingerprint",
              text: isOutdated ? (info.serverFp || "—") : (info.localFp || "—")
            })
          ]),
          tpElClient("div", {
            className: "tp-tofu-fp-col " + (isOutdated ? "is-outdated" : "is-incoming")
          }, [
            tpElClient("span", {
              className: "tp-tofu-fp-label",
              text: isOutdated ? "Gescannte Einladung" : "Server / neuer Code"
            }),
            tpElClient("code", {
              className: "tp-tofu-fp-badge",
              title: isOutdated ? "Fingerprint aus dem veralteten QR-/TPKEY1-Code" : "Fingerprint vom aktuellen Server bzw. neuen Code",
              text: isOutdated ? (info.codeFp || "—") : (info.incomingFp || "—")
            })
          ])
        ]);
        card.appendChild(fpGrid);

        const noteEl = tpElClient("p", {
          className: "tp-tofu-note",
          text: isOutdated
            ? "Dein lokaler Speicher ist in Ordnung — ein Zurücksetzen dieses Geräts ist nicht erforderlich. Erstelle im Setup Studio einfach einen neuen QR-/TPKEY1-Code."
            : "Aus Sicherheitsgründen überschreibt TelePort den lokal gespeicherten Admin-Schlüssel niemals automatisch. Setze den lokalen Speicher nur zurück, wenn der Server bewusst neu eingerichtet wurde."
        });
        card.appendChild(noteEl);

        let initialFocusEl = closeBtn;

        if (isOutdated) {
          const okBtn = tpElClient("button", {
            type: "button",
            id: "tpTofuOutdatedOkBtn",
            className: "btn blue tp-tofu-touch-btn",
            text: "Verstanden",
            onClick: () => cleanupModal()
          });
          const actionsEl = tpElClient("div", { className: "tp-overlay-actions" }, [okBtn]);
          card.appendChild(actionsEl);
          initialFocusEl = okBtn;
        } else {
          const feedbackEl = tpElClient("div", {
            id: "tpTofuResetFeedback",
            className: "tp-tofu-feedback",
            "aria-live": "polite"
          });

          const confirmBtn = tpElClient("button", {
            type: "button",
            id: "tpTofuResetConfirmBtn",
            className: "btn danger ui-inline tp-tofu-touch-btn"
          }, [
            tpUiIcoNodeClient("trash", "ui-ico-xs"),
            tpElClient("span", { text: "Ja, alten Schlüssel löschen & neu laden" })
          ]);

          const cancelStep2Btn = tpElClient("button", {
            type: "button",
            id: "tpTofuResetCancelStep2Btn",
            className: "btn tp-tofu-touch-btn",
            text: "Abbrechen"
          });

          const confirmBar = tpElClient("div", {
            id: "tpTofuConfirmBar",
            className: "tp-tofu-confirm-bar",
            hidden: true,
            role: "group",
            "aria-label": "Zurücksetzen bestätigen"
          }, [
            tpElClient("p", {
              className: "tp-tofu-confirm-text",
              text: "Bestätigung erforderlich: Dabei werden lokal gespeicherte Schlüssel, Sitzung und Cache dieses Geräts gelöscht und TelePort sauber neu geladen."
            }),
            tpElClient("div", {
              className: "tp-overlay-actions",
              style: "margin-top:0;justify-content:flex-start"
            }, [confirmBtn, cancelStep2Btn]),
            feedbackEl
          ]);

          const step1Btn = tpElClient("button", {
            type: "button",
            id: "tpTofuResetStep1Btn",
            className: "btn danger ui-inline tp-tofu-touch-btn"
          }, [
            tpUiIcoNodeClient("reset", "ui-ico-xs"),
            tpElClient("span", { text: "Alten lokalen Speicher zurücksetzen & neu verbinden" })
          ]);

          const dismissBtn = tpElClient("button", {
            type: "button",
            id: "tpTofuDismissBtn",
            className: "btn tp-tofu-touch-btn",
            text: "Schließen",
            onClick: () => cleanupModal()
          });

          const step1Wrap = tpElClient("div", {
            id: "tpTofuStep1Wrap",
            className: "tp-overlay-actions",
            style: "justify-content:flex-start"
          }, [step1Btn, dismissBtn]);

          step1Btn.addEventListener("click", () => {
            step1Wrap.hidden = true;
            confirmBar.hidden = false;
            feedbackEl.textContent = "";
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            setTimeout(() => {
              if (!confirmBtn.isConnected) return;
              try { confirmBar.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_se) {}
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(confirmBtn, false);
              }
              try { confirmBtn.focus({ preventScroll: true }); } catch (_fe) {}
            }, 20);
          });

          cancelStep2Btn.addEventListener("click", () => {
            if (_tpTofuResetInProgress) return;
            confirmBar.hidden = true;
            step1Wrap.hidden = false;
            feedbackEl.textContent = "";
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            setTimeout(() => {
              if (!step1Btn.isConnected) return;
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(step1Btn, false);
              }
              try { step1Btn.focus({ preventScroll: true }); } catch (_fe) {}
            }, 20);
          });

          confirmBtn.addEventListener("click", async () => {
            if (_tpTofuResetInProgress) return;
            _tpTofuResetInProgress = true;
            confirmBtn.disabled = true;
            cancelStep2Btn.disabled = true;
            closeBtn.disabled = true;
            feedbackEl.textContent = "⏳ Lösche alten Schlüssel, Sitzung & lokalen Cache…";
            try {
              if (typeof window.executeFullLocalSessionResetClient === "function") {
                const resetOk = await window.executeFullLocalSessionResetClient();
                if (resetOk === false) {
                  _tpTofuResetInProgress = false;
                  confirmBtn.disabled = false;
                  cancelStep2Btn.disabled = false;
                  closeBtn.disabled = false;
                }
              } else {
                try { localStorage.clear(); } catch (_e) {}
                try { sessionStorage.clear(); } catch (_e) {}
                const curPathReset = String(window.location.pathname || "/");
                const resetTarget = curPathReset.startsWith("/shell/") ? curPathReset : "/";
                window.location.replace(window.location.origin + resetTarget);
              }
            } catch (resetErr) {
              _tpTofuResetInProgress = false;
              confirmBtn.disabled = false;
              cancelStep2Btn.disabled = false;
              closeBtn.disabled = false;
              feedbackEl.textContent = "❌ Fehler beim Zurücksetzen: " + String(resetErr && resetErr.message ? resetErr.message : resetErr);
            }
          });

          card.appendChild(step1Wrap);
          card.appendChild(confirmBar);
          initialFocusEl = step1Btn;
        }

        overlay.appendChild(card);
        overlay.addEventListener("click", (ev) => {
          if (ev.target === overlay && !closeBtn.disabled) cleanupModal();
        });
        window.addEventListener("keydown", onModalKeyDown, true);
        document.addEventListener("focusin", onModalFocusIn, true);
        document.body.appendChild(overlay);

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        setTimeout(() => {
          if (closed || !initialFocusEl || !initialFocusEl.isConnected) return;
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(initialFocusEl, false);
          }
          try { initialFocusEl.focus({ preventScroll: true }); } catch (_fe) {}
        }, 25);
        return true;
      }

      function handleTelePortTofuSecurityErrorClient(err, opts) {
        const info = extractTelePortTofuErrorInfoClient(err);
        if (!info) return false;
        window._tpLastTofuDiagInfo = info;
        const ctxName = String((opts && opts.context) || "");
        if (info.kind === "outdated_invite") {
          _tpDeviceOnboardingState.bootstrapConflict = {
            errorCode: "INVITE_ADMIN_KEY_OUTDATED",
            httpStatus: 409,
            message: info.message,
            serverFp: info.serverFp,
            codeFp: info.codeFp
          };
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "";
          if (ctxName === "onboarding_invite") {
            window._tpStatusBannerDismissed = false;
            refreshTeleportStatusAmpelBannerClient();
          }
          openTelePortTofuDiagnosisModalClient(info);
          return true;
        }
        _tpDeviceOnboardingState.waitAutoEnabled = false;
        if (typeof stopDeviceOnboardingTimersClient === "function") {
          try { stopDeviceOnboardingTimersClient(); } catch (_te) {}
        }
        _tpDeviceOnboardingState.bootstrapConflict = {
          errorCode: "TOFU_ADMIN_KEY_MISMATCH",
          httpStatus: 409,
          message: info.message,
          localFp: info.localFp,
          incomingFp: info.incomingFp
        };
        if (ctxName === "onboarding_invite" || ctxName === "onboarding_retry") {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "";
          refreshTeleportStatusAmpelBannerClient();
        }
        openTelePortTofuDiagnosisModalClient(info);
        return true;
      }

      function openLastTelePortTofuDiagnosisClient() {
        if (window._tpLastTofuDiagInfo) {
          return openTelePortTofuDiagnosisModalClient(window._tpLastTofuDiagInfo);
        }
        const c = _tpDeviceOnboardingState && _tpDeviceOnboardingState.bootstrapConflict;
        if (c && c.errorCode === "INVITE_ADMIN_KEY_OUTDATED") {
          return openTelePortTofuDiagnosisModalClient({
            kind: "outdated_invite",
            code: "INVITE_ADMIN_KEY_OUTDATED",
            serverFp: c.serverFp || "—",
            codeFp: c.codeFp || "—",
            message: c.message || "Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen."
          });
        }
        return openTelePortTofuDiagnosisModalClient({
          kind: "tofu_mismatch",
          code: "TOFU_ADMIN_KEY_MISMATCH",
          localFp: (c && c.localFp) || "—",
          incomingFp: (c && c.incomingFp) || "—",
          message: (c && c.message) || "TOFU-Sicherheitsalarm: Der lokal gespeicherte Admin-Schlüssel stimmt nicht mit dem Server überein."
        });
      }

      if (typeof window !== "undefined") {
        window.extractTelePortTofuErrorInfoClient = extractTelePortTofuErrorInfoClient;
        window.openTelePortTofuDiagnosisModalClient = openTelePortTofuDiagnosisModalClient;
        window.closeTelePortTofuDiagnosisModalClient = closeTelePortTofuDiagnosisModalClient;
        window.handleTelePortTofuSecurityErrorClient = handleTelePortTofuSecurityErrorClient;
        window.openLastTelePortTofuDiagnosisClient = openLastTelePortTofuDiagnosisClient;
      }

      function handleDeviceOnboardingBootstrapConflictClient(res) {
        if (!res || res.ok) return false;
        const errorCode = String(res.errorCode || res.error || "BOOTSTRAP_FAILED").trim();
        const httpStatus = Number(res.httpStatus || res.status || 0);
        const message = String(res.message || "").trim() || (
          errorCode === "BOOTSTRAP_ALREADY_COMPLETED"
            ? "Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert."
            : (typeof window.formatTelePortWorkerErrorClient === "function"
                ? window.formatTelePortWorkerErrorClient(errorCode, "Geräte-Registrierung konnte nicht abgeschlossen werden.")
                : "Geräte-Registrierung konnte nicht abgeschlossen werden.")
        );
        _tpDeviceOnboardingState.bootstrapConflict = {
          errorCode,
          httpStatus,
          message
        };
        _tpDeviceOnboardingState.importKind = "err";
        _tpDeviceOnboardingState.importMsg = "";
        if (errorCode === "BOOTSTRAP_ALREADY_COMPLETED") {
          _tpDeviceOnboardingState.importOpen = false;
        }
        window._tpStatusBannerDismissed = false;
        refreshTeleportStatusAmpelBannerClient();
        return true;
      }
      window.handleDeviceOnboardingBootstrapConflictClient = handleDeviceOnboardingBootstrapConflictClient;

      function clearDeviceOnboardingConflictClient() {
        _tpDeviceOnboardingState.bootstrapConflict = null;
        if (window.TelePortKeyring && typeof window.TelePortKeyring.clearLastBootstrapError === "function") {
          try { window.TelePortKeyring.clearLastBootstrapError(); } catch (_e) {}
        }
      }
      window.clearDeviceOnboardingConflictClient = clearDeviceOnboardingConflictClient;

      function switchToOnboardingOption2InviteClient() {
        if (typeof closeAccountModalClient === "function") {
          try { closeAccountModalClient(false); } catch (_e) {}
        }
        if (typeof closeTeleportV1KeyringModalClient === "function") {
          try { closeTeleportV1KeyringModalClient(false); } catch (_e) {}
        }
        _tpDeviceOnboardingState.activeOption = "import";
        _tpDeviceOnboardingState.importOpen = true;
        _tpDeviceOnboardingState.moreOptionsOpen = true;
        window._tpStatusBannerDismissed = false;
        if (state && state.currentView === "settings" && typeof goHome === "function") {
          try { goHome(); } catch (_ge) {}
        }
        refreshTeleportStatusAmpelBannerClient();
        setTimeout(() => {
          const inp = document.getElementById("tpOnboardManualKeyInp");
          if (inp) {
            try { inp.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_se) {}
            try { inp.focus(); } catch (_fe) {}
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              try { jumpSpatialFocus(inp, false); } catch (_je) {}
            }
          }
        }, 45);
      }
      window.switchToOnboardingOption2InviteClient = switchToOnboardingOption2InviteClient;

      function switchToOnboardingOption1CodeClient() {
        if (typeof closeAccountModalClient === "function") {
          try { closeAccountModalClient(false); } catch (_e) {}
        }
        if (typeof closeTeleportV1KeyringModalClient === "function") {
          try { closeTeleportV1KeyringModalClient(false); } catch (_e) {}
        }
        _tpDeviceOnboardingState.activeOption = "pair";
        _tpDeviceOnboardingState.importOpen = false;
        _tpDeviceOnboardingState.pairCodeInputOpen = true;
        _tpDeviceOnboardingState.pairCodeFeedback = "";
        _tpDeviceOnboardingState.pairCodeFeedbackKind = "";
        window._tpStatusBannerDismissed = false;
        if (state && state.currentView === "settings" && typeof goHome === "function") {
          try { goHome(); } catch (_ge) {}
        }
        refreshTeleportStatusAmpelBannerClient();
        setTimeout(() => {
          const inp = document.getElementById("tpOnboardPairCodeInp");
          if (inp) {
            try { inp.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_se) {}
            try { inp.focus(); } catch (_fe) {}
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              try { jumpSpatialFocus(inp, false); } catch (_je) {}
            }
          }
        }, 45);
      }
      window.switchToOnboardingOption1CodeClient = switchToOnboardingOption1CodeClient;

      async function retryDeviceOnboardingBootstrapClient() {
        if (_tpDeviceOnboardingState.importBusy) return;
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.runTag0DeviceBootstrap !== "function") {
          showHudToast("⚠️ Registrierung ist in diesem Browser-Modus gerade nicht verfügbar.");
          return;
        }
        const meta = typeof window.TelePortKeyring.getMeta === "function" ? window.TelePortKeyring.getMeta() : null;
        const userHash = String(meta?.user_hash || "").trim();
        if (!userHash) {
          showHudToast("⚠️ Bitte zuerst kurz anmelden.");
          return;
        }
        _tpDeviceOnboardingState.importBusy = true;
        _tpDeviceOnboardingState.importKind = "info";
        _tpDeviceOnboardingState.importMsg = "Registriere dieses Gerät mit gespeichertem Einladungs-Schlüssel…";
        clearDeviceOnboardingConflictClient();
        refreshTeleportStatusAmpelBannerClient();
        try {
          const bootRes = await window.TelePortKeyring.runTag0DeviceBootstrap({
            userHash,
            role: meta?.role || "member",
            hasExistingKeyVersion1: false
          });
          _tpDeviceOnboardingState.importBusy = false;
          if (!bootRes || !bootRes.ok) {
            handleDeviceOnboardingBootstrapConflictClient(bootRes || { errorCode: "BOOTSTRAP_FAILED", httpStatus: 0, message: "Geräte-Registrierung fehlgeschlagen." });
            showHudToast("⚠️ " + String(bootRes?.message || "Geräte-Registrierung konnte nicht abgeschlossen werden."));
            return;
          }
          clearDeviceOnboardingConflictClient();
          _tpDeviceOnboardingState.importOpen = false;
          _tpDeviceOnboardingState.importKind = "ok";
          _tpDeviceOnboardingState.importMsg = "";
          _tpDeviceOnboardingState.waitAutoEnabled = true;
          _tpDeviceOnboardingState.waitAutoAttempts = 0;
          _tpDeviceOnboardingState.waitNextDelayMs = 15000;
          _tpDeviceOnboardingState.waitMsg = "Gerät angemeldet — warte auf Freigabe im Setup Studio.";
          syncDeviceOnboardingAutoCheckClient();
          showHudToast("✅ Gerät angemeldet — warte auf Freigabe im Setup Studio.");
          refreshTeleportStatusAmpelBannerClient();
        } catch (err) {
          _tpDeviceOnboardingState.importBusy = false;
          if (handleTelePortTofuSecurityErrorClient(err, { context: "onboarding_retry" })) {
            return;
          }
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = String(err?.message || "Geräte-Registrierung fehlgeschlagen.");
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.retryDeviceOnboardingBootstrapClient = retryDeviceOnboardingBootstrapClient;

      function openOnboardingMyDevicesClient() {
        if (typeof closeAccountModalClient === "function") {
          try { closeAccountModalClient(false); } catch (_e) {}
        }
        if (typeof window.openTeleportV1KeyringModalClient === "function") {
          window.openTeleportV1KeyringModalClient("devices");
          return;
        }
        if (typeof openAccountModal === "function") {
          openAccountModal();
        }
      }
      window.openOnboardingMyDevicesClient = openOnboardingMyDevicesClient;

      async function submitDeviceOnboardingPairCodeClient(ev) {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        if (_tpDeviceOnboardingState.pairCodeBusy) return;
        const inp = document.getElementById("tpOnboardPairCodeInp");
        const rawCode = String(inp?.value || "").trim();
        if (!rawCode) {
          startDeviceOnboardingPairingClient();
          return;
        }
        if (rawCode.startsWith("TPKEY1:") || rawCode.includes("tp_invite=")) {
          if (inp) inp.value = "";
          await submitDeviceOnboardingManualKeyClient(null, rawCode);
          return;
        }
        if (rawCode.includes("#c=") || (rawCode.includes("c=") && rawCode.includes("p="))) {
          if (inp) inp.value = "";
          if (typeof window.openTeleportV1KeyringModalClient === "function") {
            window.openTeleportV1KeyringModalClient("pair_phone", rawCode);
            return;
          }
        }
        const compactCode = rawCode.replace(/[\\s·-]+/g, "").toUpperCase();
        if (/^\\d{6}$/.test(compactCode)) {
          const rateRemSec = typeof getTelePortRateLimitRemainingSecClient === "function" ? getTelePortRateLimitRemainingSecClient() : 0;
          if (rateRemSec > 0) {
            _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
            _tpDeviceOnboardingState.pairCodeFeedback = "Kurz pausiert — nächster Versuch in " + rateRemSec + " s…";
            refreshTeleportStatusAmpelBannerClient();
            return;
          }
          if (inp) inp.value = "";
          _tpDeviceOnboardingState.pairCodeBusy = true;
          _tpDeviceOnboardingState.pairCodeFeedbackKind = "";
          _tpDeviceOnboardingState.pairCodeFeedback = "Prüfe 6-stelligen Kopplungscode…";
          refreshTeleportStatusAmpelBannerClient();
          try {
            const headers = { "Content-Type": "application/json" };
            if (typeof sessionToken !== "undefined" && sessionToken) {
              headers["X-TMA-Session"] = sessionToken;
            }
            const res = await fetch(API_BASE + "/auth/tv-pair/approve", {
              method: "POST",
              headers,
              body: JSON.stringify({ code: compactCode })
            });
            const data = await res.json().catch(() => null);
            _tpDeviceOnboardingState.pairCodeBusy = false;
            if (res.ok && data && data.ok) {
              _tpDeviceOnboardingState.pairCodeFeedbackKind = "ok";
              _tpDeviceOnboardingState.pairCodeFeedback = "6-stelliger Code bestätigt. Falls dieses Gerät noch einen Film-Schlüssel braucht, tippe unten auf „QR-Code & Code anzeigen“.";
              showHudToast("✅ 6-stelliger Kopplungscode bestätigt.");
            } else if (res.status === 429 || res.status === 503) {
              const errCode = String(data?.error || (res.status === 429 ? "RATE_LIMITED" : "SERVICE_UNAVAILABLE")).toUpperCase();
              const isD1 = errCode.includes("D1_DAILY_WRITE_LIMIT_EXCEEDED");
              const retrySec = Number(res.headers.get("Retry-After") || 0);
              const retryMs = Math.max(
                Number.isFinite(retrySec) && retrySec > 0 ? Math.round(retrySec * 1000) : 0,
                Number(data?.retry_after_ms || 0),
                isD1 ? 60000 : 15000
              );
              if (res.status === 429 || isD1) {
                notifyTelePortRateLimitClient({
                  status: res.status,
                  code: isD1 ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : errCode,
                  retryAfterMs: retryMs,
                  source: "tv_pair_approve"
                });
              }
              _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
              _tpDeviceOnboardingState.pairCodeFeedback = "Zu viele Anfragen — nächster Versuch in " + Math.ceil(retryMs / 1000) + " s…";
            } else if (res.status === 401) {
              handleTelePortSessionExpiredClient({ status: 401, source: "tv_pair_approve" });
              _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
              _tpDeviceOnboardingState.pairCodeFeedback = "Sitzung abgelaufen — bitte erneut anmelden.";
            } else {
              _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
              _tpDeviceOnboardingState.pairCodeFeedback = "6-stelliger Code ungültig oder abgelaufen. Für die Schlüssel-Übertragung auf dieses Gerät nutze einfach „QR-Code & Code anzeigen“ und bestätige ihn auf deinem Hauptgerät.";
            }
            refreshTeleportStatusAmpelBannerClient();
          } catch (_err) {
            _tpDeviceOnboardingState.pairCodeBusy = false;
            _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
            _tpDeviceOnboardingState.pairCodeFeedback = "Code konnte gerade nicht geprüft werden. Bitte erneut versuchen oder „QR-Code & Code anzeigen“ nutzen.";
            refreshTeleportStatusAmpelBannerClient();
          }
          return;
        }
        if (/^[A-Z0-9]{8}$/.test(compactCode)) {
          _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
          _tpDeviceOnboardingState.pairCodeFeedback = "Für 8-stellige V1-Kopplungscodes füge bitte den vollständigen Kopplungs-Link (#c=…&p=…) ein oder tippe auf „QR-Code & Code anzeigen“.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        _tpDeviceOnboardingState.pairCodeFeedbackKind = "err";
        _tpDeviceOnboardingState.pairCodeFeedback = "Bitte gib einen 6-stelligen Code ein oder tippe auf „QR-Code & Code anzeigen“, um dieses Gerät mit deinem Hauptgerät zu verbinden.";
        refreshTeleportStatusAmpelBannerClient();
      }
      window.submitDeviceOnboardingPairCodeClient = submitDeviceOnboardingPairCodeClient;

      function renderOnboardingBootstrapConflictCardHtmlClient(conflict) {
        if (!conflict) return "";
        const errCode = String(conflict.errorCode || "").trim().toUpperCase();
        const httpStatus = Number(conflict.httpStatus || 0);
        if (errCode === "INVITE_ADMIN_KEY_OUTDATED") {
          const fpRowHtml = (conflict.serverFp || conflict.codeFp)
            ? ('<div class="tp-onboard-conflict-fp-row">' +
                '<span class="tp-onboard-conflict-fp-pill"><span>Aktueller Server:</span> <code>' + esc(conflict.serverFp || "—") + '</code></span>' +
                '<span class="tp-onboard-conflict-fp-pill"><span>Code:</span> <code>' + esc(conflict.codeFp || "—") + '</code></span>' +
              '</div>')
            : '';
          return '<div class="tp-onboard-conflict-card" id="tpOnboardBootstrapConflictCard" role="alert">' +
            '<div class="tp-onboard-conflict-title">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Veralteter QR- / TPKEY1-Code</span></div>' +
            '<p class="tp-onboard-conflict-desc">Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen.</p>' +
            fpRowHtml +
            '<div class="tp-onboard-conflict-actions">' +
              '<button type="button" class="btn blue tp-onboard-touch-btn" onclick="openLastTelePortTofuDiagnosisClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Details &amp; Fingerprints ansehen</span></button>' +
              '<button type="button" class="btn tp-onboard-touch-btn" onclick="clearDeviceOnboardingConflictClient();switchToOnboardingOption2InviteClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Neuen Code eingeben</span></button>' +
            '</div>' +
          '</div>';
        }
        if (errCode === "TOFU_ADMIN_KEY_MISMATCH") {
          const fpRowHtml = (conflict.localFp || conflict.incomingFp)
            ? ('<div class="tp-onboard-conflict-fp-row">' +
                '<span class="tp-onboard-conflict-fp-pill"><span>Lokal gespeichert:</span> <code>' + esc(conflict.localFp || "—") + '</code></span>' +
                '<span class="tp-onboard-conflict-fp-pill"><span>Server / neuer Code:</span> <code>' + esc(conflict.incomingFp || "—") + '</code></span>' +
              '</div>')
            : '';
          return '<div class="tp-onboard-conflict-card is-danger" id="tpOnboardBootstrapConflictCard" role="alert">' +
            '<div class="tp-onboard-conflict-title">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Admin-Schlüssel weicht ab (TOFU-Schutz)</span></div>' +
            '<p class="tp-onboard-conflict-desc">Der lokal gespeicherte Admin-Schlüssel passt nicht zum aktuellen Server oder Code. Öffne die Diagnose für den sicheren 2-Schritt-Reset.</p>' +
            fpRowHtml +
            '<div class="tp-onboard-conflict-actions">' +
              '<button type="button" class="btn danger tp-onboard-touch-btn" onclick="openLastTelePortTofuDiagnosisClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Diagnose &amp; Reparatur öffnen</span></button>' +
            '</div>' +
          '</div>';
        }
        if (errCode === "BOOTSTRAP_INVITE_KEY_REQUIRED") {
          return '<div class="tp-onboard-conflict-card" id="tpOnboardBootstrapConflictCard" role="alert">' +
            '<div class="tp-onboard-conflict-title">' + uiIcoClient("key", "ui-ico-xs") + '<span>Konto aktiv — ★ VIP-Zugang benötigt</span></div>' +
            '<p class="tp-onboard-conflict-desc">Dein Konto ist freigeschaltet und hat noch kein gekoppeltes Gerät. Verbinde dich jetzt per 6-stelligem Setup-Studio-Code oder füge deinen ★ VIP-Zugangscode bzw. Einladungslink ein.</p>' +
            '<div class="tp-onboard-conflict-actions">' +
              '<button type="button" class="btn blue tp-onboard-touch-btn" onclick="clearDeviceOnboardingConflictClient();startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>6-stelligen Setup-Studio-Code anzeigen</span></button>' +
              '<button type="button" class="btn tp-onboard-touch-btn" onclick="clearDeviceOnboardingConflictClient();switchToOnboardingOption2InviteClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>★ VIP-Code / Link eingeben</span></button>' +
            '</div>' +
          '</div>';
        }
        if (errCode === "DEVICE_ID_CONFLICT") {
          return '<div class="tp-onboard-conflict-card" id="tpOnboardBootstrapConflictCard" role="alert">' +
            '<div class="tp-onboard-conflict-title">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Geräte-ID gehört zu einem anderen Konto</span></div>' +
            '<p class="tp-onboard-conflict-desc">Dieser Browser war zuvor mit einem anderen TelePort-Konto verknüpft. Starte einfach den 6-stelligen Live-Code — TelePort erzeugt dabei automatisch eine frische Geräte-Identität.</p>' +
            '<div class="tp-onboard-conflict-actions">' +
              '<button type="button" class="btn blue tp-onboard-touch-btn" onclick="clearDeviceOnboardingConflictClient();startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Frische Geräte-ID &amp; Live-Code starten</span></button>' +
              '<button type="button" class="btn tp-onboard-touch-btn" onclick="clearDeviceOnboardingConflictClient();switchToOnboardingOption2InviteClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Einladungslink / Clubkarte eingeben</span></button>' +
            '</div>' +
          '</div>';
        }
        const is409AlreadyCompleted = errCode === "BOOTSTRAP_ALREADY_COMPLETED" || (httpStatus === 409 && !errCode);
        const isDanger = Boolean(
          errCode === "DEVICE_ID_ALREADY_REVOKED" ||
          errCode === "REVOCATION_CHURN_LIMIT_EXCEEDED"
        );
        if (is409AlreadyCompleted) {
          return '<div class="tp-onboard-conflict-card" id="tpOnboardBootstrapConflictCard" role="alert">' +
            '<div class="tp-onboard-conflict-title">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Erst-Registrierung bereits abgeschlossen</span></div>' +
            '<p class="tp-onboard-conflict-desc">Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.</p>' +
            '<div class="tp-onboard-conflict-actions">' +
              '<button type="button" class="btn blue tp-onboard-touch-btn" onclick="switchToOnboardingOption1CodeClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Per 6-stelligem Code koppeln (Option 1)</span></button>' +
              '<button type="button" class="btn tp-onboard-touch-btn" onclick="openOnboardingMyDevicesClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Meine Geräte ansehen / Altes Gerät entfernen</span></button>' +
            '</div>' +
          '</div>';
        }
        const titleText = errCode === "DEVICE_ID_ALREADY_REVOKED"
          ? "Geräte-ID wurde bereits widerrufen"
          : (errCode === "REVOCATION_CHURN_LIMIT_EXCEEDED"
              ? "Gerätewechsel-Limit erreicht"
              : (errCode === "D1_DAILY_WRITE_LIMIT_EXCEEDED"
                  ? "Tages-Schreiblimit erreicht"
                  : (httpStatus === 429 || errCode.includes("RATE_LIMIT")
                      ? "Kurz pausiert (Zu viele Anfragen)"
                      : "Geräte-Registrierung nicht abgeschlossen")));
        const descText = String(conflict.message || "Die Geräte-Registrierung konnte gerade nicht abgeschlossen werden.");
        return '<div class="tp-onboard-conflict-card' + (isDanger ? ' is-danger' : '') + '" id="tpOnboardBootstrapConflictCard" role="alert">' +
          '<div class="tp-onboard-conflict-title">' + uiIcoClient("shield", "ui-ico-xs") + '<span>' + esc(titleText) + '</span></div>' +
          '<p class="tp-onboard-conflict-desc">' + esc(descText) + '</p>' +
          '<div class="tp-onboard-conflict-actions">' +
            '<button type="button" class="btn blue tp-onboard-touch-btn" onclick="switchToOnboardingOption1CodeClient()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Per 6-stelligem Code koppeln (Option 1)</span></button>' +
            '<button type="button" class="btn tp-onboard-touch-btn" onclick="openOnboardingMyDevicesClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Meine Geräte ansehen / Altes Gerät entfernen</span></button>' +
          '</div>' +
        '</div>';
      }
      window.renderOnboardingBootstrapConflictCardHtmlClient = renderOnboardingBootstrapConflictCardHtmlClient;

      function formatShortOnboardingDeviceLabelClient() {
        try {
          const st = window.TelePortKeyring && typeof window.TelePortKeyring.getDeviceOnboardingState === "function"
            ? window.TelePortKeyring.getDeviceOnboardingState()
            : null;
          const devId = String(st?.deviceId || "").trim();
          if (devId) {
            return devId.length > 14 ? (devId.slice(0, 12) + "…") : devId;
          }
        } catch (_e) {}
        return "Dieses Gerät";
      }

      function formatPairingCodeReadableClient(code) {
        const clean = String(code || "").trim().toUpperCase();
        if (clean.length === 8) return clean.slice(0, 4) + " · " + clean.slice(4);
        return clean;
      }

      const TP_ONBOARD_AUTO_POLL_DELAYS_MS = [5000, 8000, 12000, 15000];
      const TP_ONBOARD_AUTO_POLL_MAX_DURATION_MS = 120000;
      const TP_ONBOARD_AUTO_POLL_MAX_ATTEMPTS = 12;

      function getDeviceOnboardingVisibleElapsedMsClient() {
        const ob = _tpDeviceOnboardingState;
        const runningSpan = ob.waitWindowStartedAt > 0 ? Math.max(0, Date.now() - ob.waitWindowStartedAt) : 0;
        return Number(ob.waitVisibleElapsedMs || 0) + runningSpan;
      }

      function pauseDeviceOnboardingWaitWindowClockClient() {
        const ob = _tpDeviceOnboardingState;
        if (ob.waitWindowStartedAt > 0) {
          ob.waitVisibleElapsedMs = Number(ob.waitVisibleElapsedMs || 0) + Math.max(0, Date.now() - ob.waitWindowStartedAt);
          ob.waitWindowStartedAt = 0;
        }
      }

      function resetDeviceOnboardingWaitWindowClient() {
        const ob = _tpDeviceOnboardingState;
        ob.waitAutoEnabled = true;
        ob.waitAutoAttempts = 0;
        ob.waitNextDelayMs = TP_ONBOARD_AUTO_POLL_DELAYS_MS[0];
        ob.waitNextAt = 0;
        ob.waitVisibleElapsedMs = 0;
        ob.waitWindowStartedAt = 0;
        ob.waitWindowExhausted = false;
      }

      function scheduleNextDeviceOnboardingWaitCheckClient(overrideDelayMs) {
        const ob = _tpDeviceOnboardingState;
        if (ob.waitTimer) {
          clearTimeout(ob.waitTimer);
          ob.waitTimer = null;
        }
        ob.waitNextAt = 0;
        if (typeof document !== "undefined" && document.visibilityState !== "visible") {
          pauseDeviceOnboardingWaitWindowClockClient();
          stopDeviceOnboardingWaitCountdownClient();
          return;
        }
        if (ob.waitWindowStartedAt === 0) {
          ob.waitWindowStartedAt = Date.now();
        }
        const elapsedVisibleMs = getDeviceOnboardingVisibleElapsedMsClient();
        if (
          elapsedVisibleMs >= TP_ONBOARD_AUTO_POLL_MAX_DURATION_MS ||
          ob.waitAutoAttempts >= TP_ONBOARD_AUTO_POLL_MAX_ATTEMPTS
        ) {
          pauseDeviceOnboardingWaitWindowClockClient();
          ob.waitAutoEnabled = false;
          ob.waitWindowExhausted = true;
          ob.waitMsg = "Automatische Prüfung nach 2 Minuten pausiert — tippe auf „Jetzt prüfen“, sobald im Setup Studio freigegeben wurde.";
          stopDeviceOnboardingWaitCountdownClient();
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const idx = Math.min(ob.waitAutoAttempts, TP_ONBOARD_AUTO_POLL_DELAYS_MS.length - 1);
        const baseDelayMs = TP_ONBOARD_AUTO_POLL_DELAYS_MS[idx];
        const remainingBudgetMs = Math.max(1000, TP_ONBOARD_AUTO_POLL_MAX_DURATION_MS - elapsedVisibleMs);
        const requestedDelayMs = Number(overrideDelayMs || 0) > 0
          ? Math.max(baseDelayMs, Number(overrideDelayMs))
          : baseDelayMs;
        const delayMs = Math.min(requestedDelayMs, remainingBudgetMs);
        ob.waitNextDelayMs = delayMs;
        ob.waitNextAt = Date.now() + delayMs;
        ob.waitTimer = setTimeout(() => {
          ob.waitTimer = null;
          ob.waitNextAt = 0;
          if (!isDeviceLoggedInWithoutFilmKeyClient()) {
            stopDeviceOnboardingTimersClient();
            return;
          }
          const ctxNow = getDeviceOnboardingContextClient();
          // Cloudflare Free Worker Budget schonen: nur wenn device_registered && !hasLiveAppKey && Tab sichtbar
          if (ctxNow.deviceRegistered !== true || ctxNow.hasLiveAppKey || !ob.waitAutoEnabled) {
            stopDeviceOnboardingWaitCountdownClient();
            return;
          }
          if (typeof document !== "undefined" && document.visibilityState !== "visible") {
            pauseDeviceOnboardingWaitWindowClockClient();
            stopDeviceOnboardingWaitCountdownClient();
            return;
          }
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            scheduleNextDeviceOnboardingWaitCheckClient(TP_ONBOARD_AUTO_POLL_DELAYS_MS[TP_ONBOARD_AUTO_POLL_DELAYS_MS.length - 1]);
            return;
          }
          ob.waitAutoAttempts += 1;
          checkDeviceOnboardingAdminGrantClient({ silent: true }).then((checkRes) => {
            if (isDeviceLoggedInWithoutFilmKeyClient() && ob.waitAutoEnabled) {
              const retryMs = checkRes && typeof checkRes === "object" ? Number(checkRes.retryAfterMs || 0) : 0;
              scheduleNextDeviceOnboardingWaitCheckClient(retryMs);
            }
          }).catch(() => {
            if (isDeviceLoggedInWithoutFilmKeyClient() && ob.waitAutoEnabled) {
              scheduleNextDeviceOnboardingWaitCheckClient();
            }
          });
        }, delayMs);
        syncDeviceOnboardingWaitCountdownClient();
      }

      function syncDeviceOnboardingAutoCheckClient() {
        const awaiting = isDeviceLoggedInWithoutFilmKeyClient();
        const ctx = getDeviceOnboardingContextClient();
        const pairingActive = Boolean(
          _tpDeviceOnboardingState.pairingBusy ||
          (_tpDeviceOnboardingState.pairingState &&
            (_tpDeviceOnboardingState.pairingState.status === "pending" || _tpDeviceOnboardingState.pairingState.status === "sas_ready"))
        );
        const tabVisible = typeof document === "undefined" || document.visibilityState === "visible";
        const hasVisibleWaitUi = Boolean(
          !window._tpStatusBannerDismissed ||
          (typeof document !== "undefined" && (document.getElementById("tpVipEmptyLibraryCard") || document.getElementById("accountModalCloseBtn")))
        );
        // Nur pollen, wenn device_registered && !needsPskUpgrade && !hasLiveAppKey && document.visibilityState === 'visible'
        const shouldPollWait = Boolean(
          awaiting &&
          ctx.deviceRegistered === true &&
          !ctx.needsPskUpgrade &&
          !ctx.hasLiveAppKey &&
          tabVisible &&
          _tpDeviceOnboardingState.waitAutoEnabled &&
          hasVisibleWaitUi &&
          !pairingActive &&
          !(state && state.currentView === "settings")
        );
        if (shouldPollWait && !_tpDeviceOnboardingState.waitTimer && !_tpDeviceOnboardingState.waitChecking) {
          scheduleNextDeviceOnboardingWaitCheckClient();
        } else if (!shouldPollWait) {
          if (_tpDeviceOnboardingState.waitTimer) {
            clearTimeout(_tpDeviceOnboardingState.waitTimer);
            _tpDeviceOnboardingState.waitTimer = null;
          }
          _tpDeviceOnboardingState.waitNextAt = 0;
          if (!tabVisible) {
            pauseDeviceOnboardingWaitWindowClockClient();
          }
          stopDeviceOnboardingWaitCountdownClient();
        } else {
          syncDeviceOnboardingWaitCountdownClient();
        }
        syncDeviceOnboardingPairCountdownClient();
      }

      if (typeof document !== "undefined" && !window._tpOnboardVisibilityBound) {
        window._tpOnboardVisibilityBound = true;
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState !== "visible") {
            if (_tpDeviceOnboardingState.waitTimer) {
              clearTimeout(_tpDeviceOnboardingState.waitTimer);
              _tpDeviceOnboardingState.waitTimer = null;
            }
            _tpDeviceOnboardingState.waitNextAt = 0;
            pauseDeviceOnboardingWaitWindowClockClient();
            stopDeviceOnboardingWaitCountdownClient();
            return;
          }
          if (typeof navigator !== "undefined" && navigator.onLine === false) return;
          if (!isDeviceLoggedInWithoutFilmKeyClient()) return;
          const ctx = getDeviceOnboardingContextClient();
          if (ctx.deviceRegistered !== true || ctx.needsPskUpgrade || ctx.hasLiveAppKey || !_tpDeviceOnboardingState.waitAutoEnabled) return;
          const elapsed = Date.now() - Number(_tpDeviceOnboardingState.waitLastCheckedAt || 0);
          if (elapsed >= 5000 && !_tpDeviceOnboardingState.waitChecking) {
            checkDeviceOnboardingAdminGrantClient({ silent: true }).finally(() => {
              syncDeviceOnboardingAutoCheckClient();
            });
          } else {
            syncDeviceOnboardingAutoCheckClient();
          }
        });
      }

      async function startDeviceOnboardingPairingClient() {
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.startNewDevicePairing !== "function") {
          _tpDeviceOnboardingState.pairingError = "Geräte-Kopplung ist in diesem Browser-Modus gerade nicht verfügbar.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        if (_tpDeviceOnboardingState.pairingBusy) return;
        const rateRemSec = typeof getTelePortRateLimitRemainingSecClient === "function" ? getTelePortRateLimitRemainingSecClient() : 0;
        if (rateRemSec > 0) {
          _tpDeviceOnboardingState.pairingError = "Kurz pausiert — nächster Versuch in " + rateRemSec + " s…";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        _tpDeviceOnboardingState.activeOption = "pair";
        _tpDeviceOnboardingState.pairingBusy = true;
        _tpDeviceOnboardingState.pairingError = "";
        syncDeviceOnboardingAutoCheckClient();
        refreshTeleportStatusAmpelBannerClient();
        try {
          const st = await window.TelePortKeyring.startNewDevicePairing((updated) => {
            _tpDeviceOnboardingState.pairingState = updated;
            _tpDeviceOnboardingState.pairingBusy = false;
            if (updated && updated.status === "approved") {
              stopDeviceOnboardingTimersClient();
              clearDeviceOnboardingConflictClient();
              _tpDeviceOnboardingState.pairingError = "";
              const byoNote = updated.byo_tg_api_transferred ? " (+ eigene Telegram API-Daten)" : "";
              showHudToast("✅ Gerät verbunden" + byoNote + "! Lade Katalog, Weiterschauen & Merkliste…");
              if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
              if (typeof updateSyncBadge === "function") updateSyncBadge();
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (window.TelePortCatalog) {
                const tasks = [];
                if (typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                  tasks.push(window.TelePortCatalog.syncCatalogDelta({ forceFull: true }).catch(() => {}));
                }
                if (typeof window.TelePortCatalog.pullUserStateOnce === "function") {
                  tasks.push(window.TelePortCatalog.pullUserStateOnce(true).catch(() => {}));
                }
                Promise.all(tasks).then(() => {
                  if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
                  if (typeof updateSyncBadge === "function") updateSyncBadge();
                  if (typeof loadDiscover === "function") loadDiscover(state.type, state.genreId, state.mode, state.sort);
                }).catch(() => {});
              }
              return;
            }
            if (updated && updated.status === "expired") {
              syncDeviceOnboardingAutoCheckClient();
            }
            refreshTeleportStatusAmpelBannerClient();
          });
          _tpDeviceOnboardingState.pairingState = st;
          _tpDeviceOnboardingState.pairingBusy = false;
          syncDeviceOnboardingAutoCheckClient();
          refreshTeleportStatusAmpelBannerClient();
        } catch (err) {
          _tpDeviceOnboardingState.pairingBusy = false;
          const rawMsg = String(err?.message || "");
          _tpDeviceOnboardingState.pairingError = typeof window.formatTelePortWorkerErrorClient === "function"
            ? window.formatTelePortWorkerErrorClient(rawMsg, "Verbindungscode konnte gerade nicht erstellt werden. Bitte kurz erneut versuchen.")
            : "Verbindungscode konnte gerade nicht erstellt werden. Bitte kurz erneut versuchen.";
          syncDeviceOnboardingAutoCheckClient();
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.startDeviceOnboardingPairingClient = startDeviceOnboardingPairingClient;

      function stopDeviceOnboardingPairingClient() {
        if (window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          try { window.TelePortKeyring.stopNewDevicePairingPoll(); } catch (_e) {}
        }
        _tpDeviceOnboardingState.pairingState = null;
        _tpDeviceOnboardingState.pairingBusy = false;
        _tpDeviceOnboardingState.pairingError = "";
        if (_tpDeviceOnboardingState.activeOption === "pair") {
          _tpDeviceOnboardingState.activeOption = "none";
        }
        syncDeviceOnboardingAutoCheckClient();
        refreshTeleportStatusAmpelBannerClient();
      }
      window.stopDeviceOnboardingPairingClient = stopDeviceOnboardingPairingClient;

      async function copyDeviceOnboardingPairCodeClient() {
        const code = String(_tpDeviceOnboardingState.pairingState?.pairing_code || "").trim().toUpperCase();
        if (!code) {
          showHudToast("⚠️ Bitte zuerst einen Kopplungscode erzeugen.");
          return;
        }
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(code);
            showHudToast("📋 Kopplungscode " + formatPairingCodeReadableClient(code) + " kopiert.");
            return;
          }
        } catch (_e) {}
        showHudToast("ℹ️ Code: " + formatPairingCodeReadableClient(code));
      }
      window.copyDeviceOnboardingPairCodeClient = copyDeviceOnboardingPairCodeClient;

      async function copyDeviceOnboardingPairLinkClient() {
        const url = String(_tpDeviceOnboardingState.pairingState?.qr_url || "").trim();
        if (!url || !url.includes("#")) {
          showHudToast("⚠️ Bitte zuerst einen Kopplungscode erzeugen.");
          return;
        }
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(url);
            showHudToast("📋 Kopplungs-Link kopiert (Sicherheitsschlüssel bleibt lokal im #Fragment).");
            return;
          }
        } catch (_e) {}
        showHudToast("ℹ️ Bitte den 8-stelligen Code auf deinem Hauptgerät eingeben.");
      }
      window.copyDeviceOnboardingPairLinkClient = copyDeviceOnboardingPairLinkClient;

      function toggleDeviceOnboardingImportClient() {
        _tpDeviceOnboardingState.importOpen = !_tpDeviceOnboardingState.importOpen;
        _tpDeviceOnboardingState.activeOption = _tpDeviceOnboardingState.importOpen ? "import" : "none";
        _tpDeviceOnboardingState.importMsg = "";
        _tpDeviceOnboardingState.importKind = "";
        _tpDeviceOnboardingState.importReveal = false;
        if (!_tpDeviceOnboardingState.importOpen) {
          const oldInp = document.getElementById("tpOnboardManualKeyInp");
          if (oldInp) oldInp.value = "";
        }
        refreshTeleportStatusAmpelBannerClient();
      }
      window.toggleDeviceOnboardingImportClient = toggleDeviceOnboardingImportClient;

      function syncOnboardManualKeyMaskUiClient(det) {
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        const eyeBtn = document.getElementById("tpOnboardEyeBtn");
        const isSensitive = isK3SensitiveKindClient(det && det.kind);
        const shouldMask = isSensitive && !_tpDeviceOnboardingState.importReveal;
        if (keyInp) {
          keyInp.type = shouldMask ? "password" : "text";
        }
        if (eyeBtn) {
          eyeBtn.style.display = isSensitive ? "inline-flex" : "none";
          eyeBtn.title = shouldMask ? "Eingabe anzeigen" : "Eingabe verbergen";
          eyeBtn.setAttribute("aria-label", eyeBtn.title);
          eyeBtn.textContent = shouldMask ? "👁" : "🙈";
        }
      }

      function toggleOnboardManualKeyMaskClient() {
        _tpDeviceOnboardingState.importReveal = !_tpDeviceOnboardingState.importReveal;
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        const det = detectK3KeyImportFormatClient(keyInp ? keyInp.value : "");
        syncOnboardManualKeyMaskUiClient(det);
      }
      window.toggleOnboardManualKeyMaskClient = toggleOnboardManualKeyMaskClient;

      function onOnboardManualKeyInputChangeClient() {
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        const chipEl = document.getElementById("tpOnboardDetectedChip");
        const submitLbl = document.getElementById("tpOnboardSubmitBtnLabel");
        const raw = String(keyInp ? keyInp.value : "").trim();
        const det = detectK3KeyImportFormatClient(raw);
        if (chipEl) {
          if (det && det.label) {
            chipEl.textContent = "✓ " + det.label;
            chipEl.className = "tp-k3-detected-chip" + (det.requiresPassphrase ? " is-warn" : "");
            chipEl.style.display = "inline-flex";
          } else if (det && det.warningLabel) {
            chipEl.textContent = "⚠ " + det.warningLabel;
            chipEl.className = "tp-k3-detected-chip is-warn";
            chipEl.style.display = "inline-flex";
          } else {
            chipEl.textContent = "";
            chipEl.style.display = "none";
          }
        }
        if (submitLbl && !_tpDeviceOnboardingState.importBusy) {
          submitLbl.textContent = getK3SmartSubmitLabelClient(det);
        }
        syncOnboardManualKeyMaskUiClient(det);
        return det;
      }
      window.onOnboardManualKeyInputChangeClient = onOnboardManualKeyInputChangeClient;

      async function handleOnboardManualKeyFileClient(file) {
        if (!file || _tpDeviceOnboardingState.importBusy) return;
        const res = await readKeyImportFileClient(file);
        if (!res || !res.ok) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = (res && res.error) || "Datei konnte lokal nicht gelesen werden.";
          showHudToast("⚠️ " + _tpDeviceOnboardingState.importMsg);
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        if (keyInp) {
          keyInp.value = res.text;
          onOnboardManualKeyInputChangeClient();
        }
        await submitDeviceOnboardingManualKeyClient(null, res.text);
      }
      window.handleOnboardManualKeyFileClient = handleOnboardManualKeyFileClient;

      function handleOnboardManualKeyFileSelectClient(inputEl) {
        const f = inputEl && inputEl.files && inputEl.files[0];
        if (inputEl) inputEl.value = "";
        if (f) void handleOnboardManualKeyFileClient(f);
      }
      window.handleOnboardManualKeyFileSelectClient = handleOnboardManualKeyFileSelectClient;

      function handleOnboardManualKeyDragOverClient(ev, zoneEl) {
        if (ev) ev.preventDefault();
        if (zoneEl) zoneEl.classList.add("is-dragover");
      }
      window.handleOnboardManualKeyDragOverClient = handleOnboardManualKeyDragOverClient;

      function handleOnboardManualKeyDragLeaveClient(zoneEl) {
        if (zoneEl) zoneEl.classList.remove("is-dragover");
      }
      window.handleOnboardManualKeyDragLeaveClient = handleOnboardManualKeyDragLeaveClient;

      function handleOnboardManualKeyDropClient(ev, zoneEl) {
        if (ev) ev.preventDefault();
        if (zoneEl) zoneEl.classList.remove("is-dragover");
        const dt = ev && ev.dataTransfer;
        if (!dt) return;
        if (dt.files && dt.files[0]) {
          void handleOnboardManualKeyFileClient(dt.files[0]);
          return;
        }
        const droppedText = dt.getData && dt.getData("text/plain");
        if (droppedText && String(droppedText).trim()) {
          const keyInp = document.getElementById("tpOnboardManualKeyInp");
          if (keyInp) {
            keyInp.value = String(droppedText).trim();
            onOnboardManualKeyInputChangeClient();
          }
          void submitDeviceOnboardingManualKeyClient(null, droppedText);
        }
      }
      window.handleOnboardManualKeyDropClient = handleOnboardManualKeyDropClient;

      async function submitDeviceOnboardingManualKeyClient(ev, directRawValue) {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        if (_tpDeviceOnboardingState.importBusy) return;
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        const verInp = document.getElementById("tpOnboardManualKeyVerInp");
        const rawKey = String(directRawValue !== undefined ? directRawValue : (keyInp?.value || "")).trim();
        const verRaw = String(verInp?.value || "").trim();
        if (keyInp) keyInp.value = "";
        _tpDeviceOnboardingState.importReveal = false;
        if (!rawKey) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Bitte füge einen ★ VIP-Einladungslink, Zugangscode, eine Clubkarte oder ein TPR1-Backup ein.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const kr = window.TelePortKeyring || null;
        if (!kr) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Lokaler Schlüssel-Import ist in diesem Browser-Modus gerade nicht verfügbar.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const detected = detectK3KeyImportFormatClient(rawKey);

        if (detected.kind === "pairing_link") {
          if (typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey() && typeof window.openTeleportV1KeyringModalClient === "function") {
            _tpDeviceOnboardingState.importOpen = false;
            refreshTeleportStatusAmpelBannerClient();
            await window.openTeleportV1KeyringModalClient("pair_phone", rawKey);
            return;
          }
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Das ist ein TV-Kopplungslink. Öffne auf deinem bereits eingerichteten Hauptgerät „Keyring → TV freigeben“ und füge diesen Link dort ein.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }

        if (detected.kind === "recovery_code") {
          _tpDeviceOnboardingState.importKind = "info";
          _tpDeviceOnboardingState.importMsg = "Backup-Code (TPR1) erkannt — öffne Keyring zur Passwort-Eingabe…";
          refreshTeleportStatusAmpelBannerClient();
          if (typeof window.openTeleportV1KeyringModalClient === "function") {
            await window.openTeleportV1KeyringModalClient("recovery");
            const smartInp = document.getElementById("tpV1SmartKeyImportInp");
            if (smartInp) {
              smartInp.value = detected.normalizedValue || rawKey;
              if (typeof window.onTpV1SmartKeyInputChangeClient === "function") {
                window.onTpV1SmartKeyInputChangeClient();
              }
            }
            setTimeout(() => {
              const passInp = document.getElementById("tpV1RecoveryImportPassInp");
              if (passInp && typeof passInp.focus === "function") {
                try { passInp.focus({ preventScroll: true }); } catch (_fe) {}
              }
            }, 40);
          }
          return;
        }

        if (detected.kind === "tpkey1" && typeof kr.importInviteBundleTpKey1 === "function") {
          _tpDeviceOnboardingState.importBusy = true;
          _tpDeviceOnboardingState.importKind = "info";
          _tpDeviceOnboardingState.importMsg = "1/2 Prüfe Einladungs-Schlüssel (TPKEY1) & verifiziere Gerät…";
          clearDeviceOnboardingConflictClient();
          refreshTeleportStatusAmpelBannerClient();
          try {
            const invRes = await kr.importInviteBundleTpKey1(detected.normalizedValue || rawKey, { autoBootstrap: true });
            if (!invRes || !invRes.ok) {
              _tpDeviceOnboardingState.importBusy = false;
              handleDeviceOnboardingBootstrapConflictClient(invRes || { errorCode: "BOOTSTRAP_FAILED", httpStatus: 0, message: "Geräte-Registrierung fehlgeschlagen." });
              const warnText = String(invRes?.message || "Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.");
              showHudToast("⚠️ " + warnText);
              return;
            }
            clearDeviceOnboardingConflictClient();
            if (invRes.hasLiveAppKey) {
              _tpDeviceOnboardingState.importMsg = "2/2 Verifiziere Schlüssel & entschlüssele Bibliothek…";
              refreshTeleportStatusAmpelBannerClient();
              const verifyRes = await verifyCatalogAfterKeyImportClient({ forceVerify: false });
              _tpDeviceOnboardingState.importBusy = false;
              stopDeviceOnboardingTimersClient();
              _tpDeviceOnboardingState.importOpen = false;
              _tpDeviceOnboardingState.importKind = "ok";
              const okMsg = verifyRes.status === "offline"
                ? verifyRes.message
                : (verifyRes.totalLocal > 0
                  ? ("Schlüssel verifiziert — " + verifyRes.totalLocal + " Titel entschlüsselt!")
                  : (invRes.message || "Film-Schlüssel aktiv — Mediathek wird geladen!"));
              _tpDeviceOnboardingState.importMsg = okMsg;
              showHudToast("✅ " + okMsg);
            } else {
              _tpDeviceOnboardingState.importBusy = false;
              _tpDeviceOnboardingState.importOpen = false;
              _tpDeviceOnboardingState.importKind = "ok";
              _tpDeviceOnboardingState.importMsg = invRes.message || "Einladungs-Schlüssel gespeichert.";
              _tpDeviceOnboardingState.waitAutoEnabled = true;
              _tpDeviceOnboardingState.waitMsg = "⏳ Warte auf Schlüssel-Freigabe…";
              syncDeviceOnboardingAutoCheckClient();
              showHudToast("⏳ " + (invRes.bootstrapped ? "Gerät registriert — warte auf Schlüssel-Freigabe…" : _tpDeviceOnboardingState.importMsg));
            }
            if (typeof window.syncTvReceiverLifecycleClient === "function") {
              try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
            }
            refreshTeleportStatusAmpelBannerClient();
          } catch (err) {
            _tpDeviceOnboardingState.importBusy = false;
            if (handleTelePortTofuSecurityErrorClient(err, { context: "onboarding_invite" })) {
              return;
            }
            _tpDeviceOnboardingState.importKind = "err";
            _tpDeviceOnboardingState.importMsg = String(err?.message || "Ungültiger Einladungs-Code (TPKEY1).");
            refreshTeleportStatusAmpelBannerClient();
          }
          return;
        }

        if (verRaw && !/^[1-9]\\d{0,5}$/.test(verRaw)) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Ungültige Key-Version (bitte eine ganze Zahl ab 1 angeben).";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const keyVersion = verRaw ? Number(verRaw) : undefined;
        _tpDeviceOnboardingState.importBusy = true;
        _tpDeviceOnboardingState.importKind = "info";
        _tpDeviceOnboardingState.importMsg = "1/2 Prüfe & speichere Schlüssel sicher lokal…";
        refreshTeleportStatusAmpelBannerClient();
        try {
          let smartRes = null;
          if (typeof kr.redeemAccessCodeSmart === "function") {
            smartRes = await kr.redeemAccessCodeSmart(rawKey, { keyVersion });
            if (!smartRes || !smartRes.ok) {
              _tpDeviceOnboardingState.importBusy = false;
              _tpDeviceOnboardingState.importKind = "err";
              _tpDeviceOnboardingState.importMsg = String(smartRes?.message || "Schlüssel konnte nicht erkannt werden.");
              refreshTeleportStatusAmpelBannerClient();
              return;
            }
          } else if (typeof kr.importManualLiveAppKey === "function") {
            const imp = await kr.importManualLiveAppKey(rawKey, keyVersion || 1);
            smartRes = { ok: true, source: "manual_key", hasLiveAppKey: true, importedKeyVersion: imp.keyVersion };
          } else {
            throw new Error("Lokaler Schlüssel-Import ist in diesem Browser-Modus gerade nicht verfügbar.");
          }

          const hasKeyNow = smartRes.hasLiveAppKey !== false;
          const isManualKeyImport = smartRes.source === "manual_key";
          if (hasKeyNow) {
            _tpDeviceOnboardingState.importMsg = "2/2 Verifiziere Schlüssel & entschlüssele Bibliothek…";
            refreshTeleportStatusAmpelBannerClient();
            let verifyRes = await verifyCatalogAfterKeyImportClient({ forceVerify: isManualKeyImport });
            // Cryptographic auto-rekey if server uses higher key_version & user pasted raw key without explicit vN:
            if (
              verifyRes.status === "version_mismatch" &&
              isManualKeyImport &&
              !keyVersion &&
              !detected.keyVersionHint &&
              typeof kr.rekeyPendingManualImportVersion === "function" &&
              Number(verifyRes.missingKeyVersion || 0) > Number(smartRes.importedKeyVersion || 1)
            ) {
              const mvTry = Number(verifyRes.missingKeyVersion);
              _tpDeviceOnboardingState.importMsg = "2/2 Prüfe Schlüssel gegen Key-Version v" + mvTry + "…";
              refreshTeleportStatusAmpelBannerClient();
              const rekeyed = await kr.rekeyPendingManualImportVersion(mvTry);
              if (rekeyed) {
                verifyRes = await verifyCatalogAfterKeyImportClient({ forceVerify: true });
              }
            }
            if (verifyRes.status === "mismatch" || verifyRes.status === "version_mismatch") {
              if (isManualKeyImport && typeof kr.rollbackPendingManualImport === "function") {
                await kr.rollbackPendingManualImport().catch(() => {});
              }
              _tpDeviceOnboardingState.importBusy = false;
              _tpDeviceOnboardingState.importOpen = true;
              _tpDeviceOnboardingState.importKind = "err";
              _tpDeviceOnboardingState.importMsg = verifyRes.status === "mismatch"
                ? verifyRes.message
                : ("Der Server nutzt Key-Version v" + Number(verifyRes.missingKeyVersion || 2) + " — dein Schlüssel konnte dafür nicht verifiziert werden.");
              showHudToast(verifyRes.status === "mismatch" ? "⛔ Schlüssel passt nicht zur Bibliothek." : "⚠️ Key-Version passt nicht.");
              refreshTeleportStatusAmpelBannerClient();
              return;
            }
            if (isManualKeyImport && typeof kr.commitPendingManualImport === "function") {
              kr.commitPendingManualImport();
            }
            stopDeviceOnboardingTimersClient();
            clearDeviceOnboardingConflictClient();
            _tpDeviceOnboardingState.importBusy = false;
            _tpDeviceOnboardingState.importOpen = false;
            _tpDeviceOnboardingState.importKind = "ok";
            const okMsg = verifyRes.status === "offline"
              ? verifyRes.message
              : (verifyRes.totalLocal > 0
                ? ("Schlüssel verifiziert — " + verifyRes.totalLocal + " Titel entschlüsselt!")
                : (smartRes.message || "Film-Schlüssel lokal verifiziert & aktiv!"));
            _tpDeviceOnboardingState.importMsg = okMsg;
            showHudToast("✅ " + okMsg);
          } else {
            _tpDeviceOnboardingState.importBusy = false;
            _tpDeviceOnboardingState.importOpen = false;
            _tpDeviceOnboardingState.importKind = "ok";
            _tpDeviceOnboardingState.importMsg = smartRes.message || "Gerät angemeldet — warte auf Freigabe.";
            _tpDeviceOnboardingState.waitAutoEnabled = true;
            _tpDeviceOnboardingState.waitMsg = "⏳ Warte auf Schlüssel-Freigabe…";
            syncDeviceOnboardingAutoCheckClient();
            showHudToast("⏳ " + _tpDeviceOnboardingState.importMsg);
          }
          if (typeof window.syncTvReceiverLifecycleClient === "function") {
            try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
          }
          refreshTeleportStatusAmpelBannerClient();
        } catch (err) {
          _tpDeviceOnboardingState.importBusy = false;
          if (handleTelePortTofuSecurityErrorClient(err, { context: "onboarding_invite" })) {
            return;
          }
          _tpDeviceOnboardingState.importKind = "err";
          const rawMsg = String(err?.message || "");
          _tpDeviceOnboardingState.importMsg = rawMsg && !/[A-Z0-9_]{6,}/.test(rawMsg)
            ? rawMsg
            : "Der eingegebene Code konnte nicht gelesen werden. Unterstützt: ★ VIP-Einladungslink, Zugangscode, Clubkarte, Live-App-Key oder TPR1-Backup.";
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.submitDeviceOnboardingManualKeyClient = submitDeviceOnboardingManualKeyClient;

      async function pasteDeviceOnboardingInviteKeyClient() {
        if (_tpDeviceOnboardingState.importBusy) return;
        let clipText = "";
        try {
          if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
            clipText = String((await navigator.clipboard.readText()) || "").trim();
          }
        } catch (_e) {
          clipText = "";
        }
        if (clipText) {
          const keyInp = document.getElementById("tpOnboardManualKeyInp");
          if (keyInp) {
            keyInp.value = clipText;
            onOnboardManualKeyInputChangeClient();
          }
          await submitDeviceOnboardingManualKeyClient(null, clipText);
          return;
        }
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        if (keyInp) {
          try { keyInp.focus(); } catch (_fe) {}
        }
        showHudToast("ℹ️ Zwischenablage nicht freigegeben – bitte Code direkt ins Eingabefeld einfügen.");
      }
      window.pasteDeviceOnboardingInviteKeyClient = pasteDeviceOnboardingInviteKeyClient;

      function handleDeviceOnboardingKeyPasteClient(ev) {
        if (_tpDeviceOnboardingState.importBusy) return;
        let pasted = "";
        try {
          pasted = String((ev && ev.clipboardData && ev.clipboardData.getData("text")) || "").trim();
        } catch (_e) {
          pasted = "";
        }
        if (!pasted) return;
        const det = detectK3KeyImportFormatClient(pasted);
        const autoSubmit = Boolean(
          (det && (
            det.kind === "tpkey1" ||
            det.kind === "live_app_key" ||
            det.kind === "welcome_link" ||
            det.kind === "club_card" ||
            det.kind === "recovery_code" ||
            det.kind === "pairing_link"
          )) ||
          /TPKEY1(?::|%3A)|tp_invite=/i.test(pasted)
        );
        if (autoSubmit) {
          if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
          submitDeviceOnboardingManualKeyClient(null, pasted);
        }
      }
      window.handleDeviceOnboardingKeyPasteClient = handleDeviceOnboardingKeyPasteClient;

      function scanDeviceOnboardingInviteQrClient() {
        const tgApp = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
        if (tgApp && typeof tgApp.showScanQrPopup === "function") {
          tgApp.showScanQrPopup({ text: "Scanne deinen TelePort Schlüssel- oder Einladungs-QR-Code" }, (scannedText) => {
            if (scannedText) {
              try { tgApp.closeScanQrPopup(); } catch (_e) {}
              _tpDeviceOnboardingState.importOpen = true;
              submitDeviceOnboardingManualKeyClient(null, scannedText);
              return true;
            }
            return false;
          });
        } else {
          _tpDeviceOnboardingState.importOpen = true;
          _tpDeviceOnboardingState.moreOptionsOpen = true;
          refreshTeleportStatusAmpelBannerClient();
          showHudToast("ℹ️ Kamera-QR-Scanner nur in der Telegram Mobile App – bitte Code, Link oder Datei importieren.");
        }
      }
      window.scanDeviceOnboardingInviteQrClient = scanDeviceOnboardingInviteQrClient;

      async function checkDeviceOnboardingAdminGrantClient(opts) {
        const silent = Boolean(opts && opts.silent);
        if (_tpDeviceOnboardingState.waitChecking) return false;
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.refreshSelfEnvelopes !== "function") {
          if (!silent) {
            _tpDeviceOnboardingState.waitMsg = "Automatische Prüfung ist im Offline-Modus gerade nicht verfügbar.";
            refreshTeleportStatusAmpelBannerClient();
          }
          return false;
        }
        _tpDeviceOnboardingState.waitChecking = true;
        if (!silent) {
          resetDeviceOnboardingWaitWindowClient();
          _tpDeviceOnboardingState.waitMsg = "Prüfe, ob bereits ein Film-Schlüssel für dieses Gerät bereitliegt…";
          refreshTeleportStatusAmpelBannerClient();
        } else {
          paintDeviceOnboardingLiveChipsDomClient();
        }
        try {
          let detailed = null;
          let ok = false;
          const envOpts = silent ? { ttlMs: 12000 } : { force: true };
          if (typeof window.TelePortKeyring.checkSelfEnvelopesDetailed === "function") {
            detailed = await window.TelePortKeyring.checkSelfEnvelopesDetailed(envOpts);
            ok = Boolean(detailed && detailed.ok);
          } else {
            ok = await window.TelePortKeyring.refreshSelfEnvelopes(envOpts);
          }
          _tpDeviceOnboardingState.waitLastCheckedAt = Date.now();
          const hasKeyNow = Boolean(
            (detailed && detailed.hasLiveAppKey) ||
            (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" &&
              window.TelePortKeyring.getAllLiveAppKeysMap().size > 0)
          );
          const envelopesReceived = Boolean(detailed && Number(detailed.receivedCount || 0) > 0);
          if (hasKeyNow) {
            stopDeviceOnboardingTimersClient();
            clearDeviceOnboardingConflictClient();
            _tpDeviceOnboardingState.waitChecking = false;
            _tpDeviceOnboardingState.waitMsg = "Schlüssel empfangen — Bibliothek wird entschlüsselt…";
            showKeyReceivedSuccessBannerClient(4800);
            if (typeof closeAccountModalClient === "function" && document.getElementById("accountModalCloseBtn")) {
              try { closeAccountModalClient(false); } catch (_ce) {}
            }
            showHudToast("✅ Schlüssel empfangen — Bibliothek wird entschlüsselt…");
            if (typeof window.syncTvReceiverLifecycleClient === "function") {
              try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
            }
            refreshTeleportStatusAmpelBannerClient();
            if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
              const localCountNow = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
              window.TelePortCatalog.syncCatalogDelta({ forceFull: localCountNow === 0 }).catch(() => {});
            }
            return true;
          }
          const devReg = typeof window.TelePortKeyring.isDeviceRegisteredOnServer === "function"
            ? window.TelePortKeyring.isDeviceRegisteredOnServer()
            : null;
          const devHasRegMac = typeof window.TelePortKeyring.isDeviceHasRegMacOnServer === "function"
            ? window.TelePortKeyring.isDeviceHasRegMacOnServer()
            : null;
          const devOnboardingSnap = typeof window.TelePortKeyring.getDeviceOnboardingState === "function"
            ? window.TelePortKeyring.getDeviceOnboardingState()
            : null;
          const devNeedsPskUpgrade = Boolean(
            (devOnboardingSnap && devOnboardingSnap.needsPskUpgrade) ||
            (devReg === true && devHasRegMac === false && !(devOnboardingSnap && devOnboardingSnap.isLeafDevice))
          );
          if (!ok) {
            _tpDeviceOnboardingState.waitMsg = "Prüfung gerade pausiert (Server kurz nicht erreichbar) – wir versuchen es automatisch erneut.";
          } else if (envelopesReceived && detailed && detailed.unwrapErrors > 0) {
            _tpDeviceOnboardingState.waitMsg = "Schlüssel-Paket empfangen, konnte aber nicht mit diesem Geräteschlüssel entsperrt werden. Bitte im Setup Studio erneut verteilen.";
          } else if (devNeedsPskUpgrade) {
            _tpDeviceOnboardingState.waitMsg = "Dieses Gerät ist angemeldet, aber der Film-Schlüssel fehlt noch. Füge deinen ★ VIP-Zugangscode bzw. Einladungslink ein — oder nutze den 6-stelligen Live-Code.";
          } else if (devReg === false) {
            _tpDeviceOnboardingState.waitMsg = "Noch kein Schlüssel hinterlegt. Verbinde dieses Gerät über Option 1 (Hauptgerät) oder importiere den Schlüssel über Option 2.";
          } else {
            _tpDeviceOnboardingState.waitMsg = "Gerät angemeldet — warte auf Freigabe im Setup Studio.";
          }
          if (detailed && Number(detailed.retryAfterMs || 0) > 0) {
            return { ok: false, retryAfterMs: Number(detailed.retryAfterMs) };
          }
          return false;
        } catch (_err) {
          _tpDeviceOnboardingState.waitLastCheckedAt = Date.now();
          if (!silent) {
            _tpDeviceOnboardingState.waitMsg = "Konnte gerade nicht prüfen – automatische Prüfung läuft im Hintergrund weiter.";
          }
          return false;
        } finally {
          _tpDeviceOnboardingState.waitChecking = false;
          if (silent) {
            paintDeviceOnboardingLiveChipsDomClient();
          } else {
            refreshTeleportStatusAmpelBannerClient();
          }
        }
      }
      window.checkDeviceOnboardingAdminGrantClient = checkDeviceOnboardingAdminGrantClient;

      function toggleDeviceOnboardingAutoWaitClient() {
        if (_tpDeviceOnboardingState.waitAutoEnabled) {
          _tpDeviceOnboardingState.waitAutoEnabled = false;
          pauseDeviceOnboardingWaitWindowClockClient();
        } else {
          resetDeviceOnboardingWaitWindowClient();
        }
        syncDeviceOnboardingAutoCheckClient();
        refreshTeleportStatusAmpelBannerClient();
      }
      window.toggleDeviceOnboardingAutoWaitClient = toggleDeviceOnboardingAutoWaitClient;

      function renderDeviceKeyOnboardingCardHtmlClient(st) {
        const ob = _tpDeviceOnboardingState;
        const ctx = getDeviceOnboardingContextClient();
        const devLabel = formatShortOnboardingDeviceLabelClient();
        const userLabel = state && state.authUser
          ? (state.authUser.tgUsername ? ("@" + state.authUser.tgUsername) : (state.authUser.firstName || "Angemeldet"))
          : "Angemeldet";
        const pairSt = ob.pairingState;
        const pairActive = Boolean(pairSt && (pairSt.status === "pending" || pairSt.status === "sas_ready"));
        const qrSvg = pairSt && pairSt.qr_url && pairActive ? generateLocalQrSvgClient(pairSt.qr_url) : "";
        const nextDelaySec = Math.round(Number(ob.waitNextDelayMs || 5000) / 1000);
        const lastCheckLabel = ob.waitLastCheckedAt
          ? ("Zuletzt geprüft: " + new Date(ob.waitLastCheckedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) + (ctx.deviceRegistered === true && ob.waitAutoEnabled ? (" · Nächste Prüfung in ~" + nextDelaySec + "s") : ""))
          : (ctx.deviceRegistered === true ? "Automatische Prüfung aktiv (stromsparend mit Backoff)" : "Manuelle Prüfung jederzeit möglich");
        const hasTgQrScanner = Boolean(window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.showScanQrPopup === "function");

        const liveTicket = (_tpK3OnboardingState && _tpK3OnboardingState.liveTicket) || null;
        const liveActive = Boolean(
          liveTicket ||
          (_tpK3OnboardingState && _tpK3OnboardingState.liveBusy) ||
          (_tpK3OnboardingState && _tpK3OnboardingState.tofuCompare && _tpK3OnboardingState.tofuRetryMode === "live_pairing")
        );

        // Kontext-sensitiven Haupt-Schritt ermitteln:
        // 0) Aktives 6-stelliges Setup-Studio Live-Pairing -> Option 3 prominent
        // 1) needsPskUpgrade (Gerät auf Server ohne PSK/reg_mac) -> Option 2 (TPKEY1 / QR) statt Endlos-Warte-Deadlock!
        // 2) device_registered && !hasLiveAppKey -> ruhige Warte-Karte (⏳ Warte auf Schlüssel-Freigabe…)
        // 3) active_device_count === 0 oder unbekannt (&& !device_registered) -> Option 2 (1-Klick TPKEY1 / QR) prominent
        // 4) active_device_count > 0 && !device_registered (oder expliziter Wechsel zu Option 1) -> Option 1 prominent
        let primaryMode = "option1";
        if (liveActive) {
          primaryMode = "waiting";
        } else if (ob.activeOption === "pair" || pairActive) {
          primaryMode = "option1";
        } else if (ctx.needsPskUpgrade && !ctx.hasLiveAppKey) {
          primaryMode = "option2";
        } else if (ctx.deviceRegistered === true && !ctx.hasLiveAppKey) {
          primaryMode = "waiting";
        } else if ((ctx.activeDeviceCount === 0 || ctx.activeDeviceCount === null) && ctx.deviceRegistered !== true && !ctx.isLeafDevice) {
          primaryMode = "option2";
        } else {
          primaryMode = "option1";
        }

        const stepLabel = (primaryMode === "waiting" || pairActive) ? "Schritt 2 von 2" : "Letzter Schritt";

        const renderSetupStudioLivePanelHtml = () => {
          const liveBusy = Boolean(_tpK3OnboardingState && _tpK3OnboardingState.liveBusy);
          const liveStatus = String((_tpK3OnboardingState && _tpK3OnboardingState.liveStatusText) || "");
          const liveFeedback = String((_tpK3OnboardingState && _tpK3OnboardingState.feedback) || "");
          const liveFeedbackKind = String((_tpK3OnboardingState && _tpK3OnboardingState.feedbackKind) || "");
          const liveTofu = _tpK3OnboardingState && _tpK3OnboardingState.tofuCompare && _tpK3OnboardingState.tofuRetryMode === "live_pairing"
            ? _tpK3OnboardingState.tofuCompare
            : null;
          if (liveTofu) {
            const fmtSas = (sasObj) => {
              const syms = sasObj && Array.isArray(sasObj.symbols) ? sasObj.symbols : [];
              return syms.map((s) => esc(String(s.emoji || "") + " " + String(s.word || s.wordDe || ""))).join(" · ");
            };
            return '<div class="tp-onboard-panel">' +
              '<div class="tp-onboard-sas-box">' +
                '<div>Server-Schlüssel wurde erneuert — bitte die 3 neuen Symbole mit dem Setup Studio vergleichen:</div>' +
                (liveTofu.pinnedSas3 ? ('<div style="margin-top:6px;font-size:12px;opacity:0.8">Bisher: ' + fmtSas(liveTofu.pinnedSas3) + '</div>') : '') +
                (liveTofu.incomingSas3 ? ('<div class="tp-onboard-sas-code" style="font-size:18px;letter-spacing:0.02em;margin-top:4px">' + fmtSas(liveTofu.incomingSas3) + '</div>') : '') +
              '</div>' +
              '<div class="tp-onboard-actions" style="margin-top:8px">' +
                '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="confirmDeviceOnboardingLivePairingTofuClient()">Neue Symbole bestätigen &amp; starten</button>' +
                '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="cancelDeviceOnboardingLivePairingClient()">Abbrechen</button>' +
              '</div>' +
            '</div>';
          }
          if (liveBusy) {
            return '<div class="tp-onboard-panel"><div class="tp-onboard-status-note">' + tpInlineSpinnerHtmlClient() + ' Erzeuge 6-stelligen Live-Code für das Setup Studio…</div></div>';
          }
          if (liveTicket && liveTicket.ticket_code) {
            const formatted6 = typeof formatK3SixDigitsClient === "function"
              ? formatK3SixDigitsClient(liveTicket.ticket_code)
              : String(liveTicket.ticket_code);
            const syms = liveTicket.sas3 && Array.isArray(liveTicket.sas3.symbols) ? liveTicket.sas3.symbols : [];
            const sasChipsHtml = syms.length > 0
              ? ('<div class="tp-onboard-sas-box" style="margin-top:8px">' +
                  '<div>Im Setup Studio unter „6-Ziffern-Freigabe-Code“ eingeben &amp; 3 Symbole abgleichen:</div>' +
                  '<div class="tp-onboard-sas-code" style="font-size:18px;letter-spacing:0.03em;margin-top:6px">' +
                    syms.map((s) => esc(String(s.emoji || "") + " " + String(s.word || s.wordDe || ""))).join(" · ") +
                  '</div>' +
                '</div>')
              : '';
            const isExpired = liveTicket.status === "expired";
            return '<div class="tp-onboard-panel">' +
              '<div class="tp-onboard-step-tag">6-stelliger Setup-Studio Live-Code · ' + (isExpired ? 'abgelaufen' : '10 Min. gültig · automatische Übernahme') + '</div>' +
              '<div class="tp-onboard-pair-code" role="button" tabindex="0" style="cursor:pointer;margin-top:6px" title="Klicken zum Kopieren" onclick="copyDeviceOnboardingLiveCodeClient()" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'){event.preventDefault();copyDeviceOnboardingLiveCodeClient();}">' + esc(formatted6) + '</div>' +
              sasChipsHtml +
              '<div class="tp-onboard-status-note' + (isExpired ? ' is-err' : '') + '" style="margin-top:8px">' + esc(liveStatus || "Warte auf Bestätigung im Setup Studio…") + '</div>' +
              '<div class="tp-onboard-actions" style="margin-top:8px">' +
                '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="copyDeviceOnboardingLiveCodeClient()">6-Ziffern-Code kopieren</button>' +
                (isExpired ? '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingSetupStudioLiveClient()">Neuen Code erzeugen</button>' : '') +
                '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="cancelDeviceOnboardingLivePairingClient()">Abbrechen</button>' +
              '</div>' +
            '</div>';
          }
          if (liveFeedback && liveFeedbackKind === "err") {
            return '<div class="tp-onboard-panel"><div class="tp-onboard-status-note is-err">' + esc(liveFeedback) + '</div></div>';
          }
          return "";
        };

        const renderPairStatusPanelHtml = () => {
          if (ob.pairingBusy) {
            return '<div class="tp-onboard-panel"><div class="tp-onboard-status-note">Erzeuge sicheren Verbindungscode und QR-Code direkt in deinem Browser…</div></div>';
          }
          if (pairSt && pairActive) {
            const leftSec = Math.max(0, Math.ceil((Number(pairSt.expires_at || 0) - Date.now()) / 1000));
            const sasHtml = pairSt.status === "sas_ready" && pairSt.sas_code
              ? ('<div class="tp-onboard-sas-box"><div>Prüfcode vergleichen und auf deinem Hauptgerät bestätigen:</div><div class="tp-onboard-sas-code">' + esc(pairSt.sas_code) + '</div></div>')
              : '<div class="tp-onboard-status-note">Warte auf Bestätigung durch dein Hauptgerät… Sobald du dort bestätigst, erscheinen deine Filme automatisch.</div>';
            return '<div class="tp-onboard-panel">' +
              '<div class="tp-onboard-qr-wrap">' +
                (qrSvg ? ('<div class="tp-onboard-qr-box">' + qrSvg + '</div>') : '') +
                '<div class="tp-onboard-code-box">' +
                  '<div class="tp-onboard-step-tag">8-stelliger Kopplungscode · <span id="tpOnboardPairCountdownSec">' + (leftSec > 0 ? ('noch ' + leftSec + ' s gültig') : 'abgelaufen') + '</span></div>' +
                  '<div class="tp-onboard-pair-code" role="button" tabindex="0" style="cursor:pointer" title="Klicken zum Kopieren" onclick="copyDeviceOnboardingPairCodeClient()" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'){event.preventDefault();copyDeviceOnboardingPairCodeClient();}">' + esc(formatPairingCodeReadableClient(pairSt.pairing_code)) + '</div>' +
                  '<div class="tp-onboard-actions">' +
                    '<button type="button" class="btn ui-inline tp-onboard-touch-btn" onclick="copyDeviceOnboardingPairLinkClient()">Link kopieren</button>' +
                    '<button type="button" class="btn ui-inline tp-onboard-touch-btn" onclick="stopDeviceOnboardingPairingClient()">Abbrechen</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              sasHtml +
            '</div>';
          }
          if (pairSt && pairSt.status === "expired") {
            return '<div class="tp-onboard-panel">' +
              '<div class="tp-onboard-status-note is-err">Der Verbindungscode ist nach 2 Minuten abgelaufen. Erzeuge einfach einen neuen Code.</div>' +
            '</div>';
          }
          if (ob.pairingError) {
            return '<div class="tp-onboard-panel"><div class="tp-onboard-status-note is-err">' + esc(ob.pairingError) + '</div></div>';
          }
          return "";
        };

        const renderOption1CardHtml = (isPrimary) => {
          return '<div class="' + (isPrimary ? 'tp-onboard-main-card' : 'tp-onboard-step') + (pairActive ? ' is-active' : '') + '">' +
            '<div>' +
              '<div class="tp-onboard-step-head">' +
                '<span class="tp-onboard-step-num">1</span>' +
                '<div>' +
                  '<div class="tp-onboard-step-title">Mit deinem Hauptgerät verbinden</div>' +
                  '<div class="tp-onboard-step-tag">' + (isPrimary ? 'Empfohlen · QR-/Link-Kopplung (übernimmt auch Merkliste)' : 'Option 1 · Bestehendes Gerät vorhanden') + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="tp-onboard-step-desc" style="margin-top:7px">Kopple diesen Browser per lokalem QR-Code oder Kopplungs-Link über dein bereits eingerichtetes Hauptgerät (z. B. Android) – Film-Schlüssel &amp; Merkliste werden Ende-zu-Ende übertragen.</div>' +
              renderPairStatusPanelHtml() +
            '</div>' +
            (!pairActive ? (
              '<div class="tp-onboard-actions">' +
                '<button type="button" class="btn ' + (isPrimary ? 'green' : 'blue') + ' ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingPairingClient()"' + (ob.pairingBusy ? ' disabled aria-busy="true"' : '') + '>' + (ob.pairingBusy ? tpInlineSpinnerHtmlClient() : uiIcoClient("tv", "ui-ico-xs")) + '<span>' + (ob.pairingBusy ? 'Wird erzeugt…' : (pairSt && pairSt.status === 'expired' ? 'Neuen QR-Code erzeugen' : 'QR-Code &amp; Link anzeigen')) + '</span></button>' +
                '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-stelliger Setup-Studio-Code</span></button>' +
              '</div>'
            ) : '') +
          '</div>';
        };

        const renderOption2CardHtml = (isPrimary) => {
          const showForm = Boolean(isPrimary || ob.importOpen);
          const canOneClickRetrySavedInvite = Boolean(
            isPrimary &&
            ((ctx.activeDeviceCount === 0 && ctx.deviceRegistered !== true) || ctx.needsPskUpgrade) &&
            ctx.krState &&
            ctx.krState.hasUserPsk
          );
          const savedInviteQuickBtnHtml = canOneClickRetrySavedInvite
            ? ('<div class="tp-onboard-actions" style="margin-top:8px">' +
                '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" onclick="retryDeviceOnboardingBootstrapClient()"' + (ob.importBusy ? ' disabled aria-busy="true"' : '') + '>' + (ob.importBusy ? tpInlineSpinnerHtmlClient() : uiIcoClient("shield", "ui-ico-xs")) + '<span>' + (ob.importBusy ? 'Wird gesendet…' : (ctx.needsPskUpgrade ? 'Mit gespeichertem Einladungs-Schlüssel jetzt verknüpfen' : 'Mit gespeichertem Einladungs-Schlüssel jetzt registrieren')) + '</span></button>' +
              '</div>')
            : '';
          const canScanQrOnboard = Boolean(window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.showScanQrPopup === "function");
          const importPanelHtml = showForm
            ? ('<form class="tp-onboard-panel tp-key-dropzone" onsubmit="submitDeviceOnboardingManualKeyClient(event)" ondragover="handleOnboardManualKeyDragOverClient(event, this)" ondragleave="handleOnboardManualKeyDragLeaveClient(this)" ondrop="handleOnboardManualKeyDropClient(event, this)">' +
                '<div class="tp-onboard-input-row">' +
                  '<div class="tp-k3-input-wrap" style="width:100%">' +
                    '<input id="tpOnboardManualKeyInp" class="tp-onboard-input" style="min-height:44px;width:100%" type="text" autocomplete="off" spellcheck="false" oninput="onOnboardManualKeyInputChangeClient()" onpaste="handleDeviceOnboardingKeyPasteClient(event)" placeholder="★ VIP-Einladungslink, Zugangscode oder Clubkarte hier einfügen…" aria-label="VIP-Einladungslink, Zugangscode, Clubkarte oder TPR1-Backup einfügen" />' +
                    '<button type="button" id="tpOnboardEyeBtn" class="tp-k3-eye-btn" style="display:none" onclick="toggleOnboardManualKeyMaskClient()" title="Eingabe anzeigen" aria-label="Eingabe anzeigen">👁</button>' +
                  '</div>' +
                '</div>' +
                '<div id="tpOnboardDetectedChip" class="tp-k3-detected-chip" style="display:none;margin-top:8px" role="status"></div>' +
                '<input id="tpOnboardKeyFileInp" type="file" accept=".key,.txt,.json,.env,text/plain,application/json" style="display:none" onchange="handleOnboardManualKeyFileSelectClient(this)" aria-hidden="true" />' +
                '<div class="tp-onboard-actions">' +
                  '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="pasteDeviceOnboardingInviteKeyClient()"' + (ob.importBusy ? ' disabled aria-busy="true"' : '') + '>' + (ob.importBusy ? tpInlineSpinnerHtmlClient() : uiIcoClient("key", "ui-ico-xs")) + '<span>' + (ob.importBusy ? 'Prüfe &amp; aktiviere…' : 'Einfügen') + '</span></button>' +
                  '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="document.getElementById(\\'tpOnboardKeyFileInp\\').click()"' + (ob.importBusy ? ' disabled' : '') + '><span>📄 Datei</span></button>' +
                  (canScanQrOnboard ? ('<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="scanDeviceOnboardingInviteQrClient()"' + (ob.importBusy ? ' disabled' : '') + '>' + uiIcoClient("tv", "ui-ico-xs") + '<span>QR scannen</span></button>') : '') +
                  '<button type="submit" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px"' + (ob.importBusy ? ' disabled aria-busy="true"' : '') + '><span id="tpOnboardSubmitBtnLabel">Aktivieren</span></button>' +
                  (isPrimary ? '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Oder 6-Ziffern-Live-Code</span></button>' : '') +
                  (!isPrimary ? '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="toggleDeviceOnboardingImportClient()">Schließen</button>' : '') +
                '</div>' +
                '<div class="tp-k3-drop-hint" style="margin-top:6px">Unterstützt ★ VIP-Einladungslink, Zugangscode, Clubkarte, TPR1-Backup oder Schlüssel-Datei per Drag &amp; Drop · bleibt 100 % lokal.</div>' +
                (ob.importMsg ? ('<div class="tp-onboard-status-note ' + (ob.importKind === 'ok' ? 'is-ok' : (ob.importKind === 'err' ? 'is-err' : '')) + '">' + esc(ob.importMsg) + '</div>') : '') +
              '</form>')
            : (ob.importMsg ? ('<div class="tp-onboard-status-note ' + (ob.importKind === 'ok' ? 'is-ok' : (ob.importKind === 'err' ? 'is-err' : '')) + '">' + esc(ob.importMsg) + '</div>') : '');
          return '<div class="' + (isPrimary ? 'tp-onboard-main-card' : 'tp-onboard-step') + (ob.importOpen ? ' is-active' : '') + '">' +
            '<div>' +
              '<div class="tp-onboard-step-head">' +
                '<span class="tp-onboard-step-num">2</span>' +
                '<div>' +
                  '<div class="tp-onboard-step-title">' + (isPrimary ? '★ VIP-Zugangscode oder Einladungslink eingeben' : '★ VIP-Zugangscode oder Schlüssel eingeben') + '</div>' +
                  '<div class="tp-onboard-step-tag">' + (isPrimary ? 'Automatische Format-Erkennung &amp; sofortige Freischaltung' : 'Option 2 · VIP-Link / Zugangscode / Clubkarte / Backup') + '</div>' +
                '</div>' +
              '</div>' +
              (!isPrimary ? '<div class="tp-onboard-step-desc" style="margin-top:7px">Füge deinen <b>★ VIP-Einladungslink</b>, <b>Zugangscode</b>, deine <b>Clubkarte</b> oder ein <b>TPR1-Backup</b> ein — das Format wird automatisch erkannt und sofort entschlüsselt.</div>' : '') +
              savedInviteQuickBtnHtml +
              importPanelHtml +
            '</div>' +
            (!showForm ? (
              '<div class="tp-onboard-actions">' +
                '<button type="button" class="btn amber ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="toggleDeviceOnboardingImportClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Code / Schlüssel eingeben</span></button>' +
                (canScanQrOnboard ? '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="scanDeviceOnboardingInviteQrClient()"><span>QR-Code scannen</span></button>' : '') +
              '</div>'
            ) : '') +
          '</div>';
        };

        const renderOption3WaitingCardHtml = (isPrimary) => {
          const isRegistered = ctx.deviceRegistered === true;
          if (!isRegistered || liveActive) {
            return '<div class="' + (isPrimary ? 'tp-onboard-main-card is-active' : 'tp-onboard-step') + '">' +
              '<div>' +
                '<div class="tp-onboard-step-head">' +
                  '<span class="tp-onboard-step-num">3</span>' +
                  '<div>' +
                    '<div class="tp-onboard-step-title">Per 6-stelligen Code im Setup Studio freigeben</div>' +
                    '<div class="tp-onboard-step-tag">' + (isRegistered ? 'Direkte Live-Freigabe · Funktioniert sofort ohne PSK' : 'Funktioniert komplett ohne PSK · Registriert dieses Gerät direkt') + '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="tp-onboard-step-desc" style="margin-top:7px">' + (isRegistered
                  ? 'Erzeuge hier direkt einen <b>6-stelligen Live-Code</b> und gib ihn im <b>Setup Studio</b> (Schritt 4 → „6-Ziffern-Freigabe-Code“) frei — dein Film-Schlüssel wird sofort Ende-zu-Ende übertragen.'
                  : 'Dieses Gerät hat noch keinen PSK und steht deshalb noch nicht in der Admin-Geräteliste. Erzeuge hier einen <b>6-stelligen Live-Code</b> und gib ihn im <b>Setup Studio</b> (Schritt 4 → „6-Ziffern-Freigabe-Code“) frei — danach erscheinen alle Filme automatisch.') + '</div>' +
                renderSetupStudioLivePanelHtml() +
              '</div>' +
              (!liveActive ? (
                '<div class="tp-onboard-actions" style="align-items:center">' +
                  '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-stelligen Setup-Studio-Code erzeugen</span></button>' +
                  '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="checkDeviceOnboardingAdminGrantClient({silent:false})"' + (ob.waitChecking ? ' disabled aria-busy="true"' : '') + '>' + (ob.waitChecking ? tpInlineSpinnerHtmlClient() : uiIcoClient("sync", "ui-ico-xs")) + '<span>' + (ob.waitChecking ? 'Prüfe…' : 'Status prüfen') + '</span></button>' +
                '</div>'
              ) : '') +
            '</div>';
          }
          return '<div class="' + (isPrimary ? 'tp-onboard-main-card is-waiting' : 'tp-onboard-step') + '">' +
            '<div>' +
              '<div class="tp-onboard-step-head">' +
                '<span class="tp-onboard-step-num">3</span>' +
                '<div>' +
                  '<div class="tp-onboard-step-title">' + (isPrimary ? '⏳ Warte auf Schlüssel-Freigabe…' : 'Auf Admin-Freigabe warten') + '</div>' +
                  '<div class="tp-onboard-step-tag">' + (ob.waitAutoEnabled ? 'Live-Status · Automatische Prüfung aktiv' : 'Automatische Prüfung pausiert') + '</div>' +
                '</div>' +
              '</div>' +
              (isPrimary
                ? ('<div class="tp-onboard-wait-progress" style="margin-top:10px" role="progressbar" aria-label="Warte auf Schlüssel-Freigabe im Setup Studio">' +
                    '<div class="tp-onboard-wait-progress-bar' + (ob.waitAutoEnabled ? '' : ' is-paused') + '"></div>' +
                  '</div>')
                : '') +
              '<div class="tp-onboard-step-desc" style="margin-top:7px">Dein Gerät ist registriert. Sobald der Admin deinen Katalog-Schlüssel freigibt — oder du hier direkt einen 6-stelligen Setup-Studio-Code erzeugst — lädt deine Bibliothek automatisch ohne Neuladen.</div>' +
              '<div class="tp-onboard-panel">' +
                '<div class="tp-onboard-status-note">' + esc(ob.waitMsg || lastCheckLabel) + '</div>' +
              '</div>' +
            '</div>' +
            '<div class="tp-onboard-actions" style="align-items:center">' +
              '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="checkDeviceOnboardingAdminGrantClient({silent:false})"' + (ob.waitChecking ? ' disabled aria-busy="true"' : '') + '>' + (ob.waitChecking ? tpInlineSpinnerHtmlClient() : uiIcoClient("sync", "ui-ico-xs")) + '<span>' + (ob.waitChecking ? 'Prüfe…' : 'Jetzt prüfen') + '</span></button>' +
              '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="startDeviceOnboardingSetupStudioLiveClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-stelligen Setup-Studio-Code</span></button>' +
              renderDeviceOnboardingLiveChipHtmlClient() +
              '<button type="button" class="btn ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="toggleDeviceOnboardingAutoWaitClient()">' + (ob.waitAutoEnabled ? 'Auto-Prüfung pausieren' : 'Auto-Prüfung starten') + '</button>' +
            '</div>' +
          '</div>';
        };

        let mainCardHtml = "";
        let secondaryCardsHtml = "";
        let moreSummaryLabel = "Weitere Optionen anzeigen";
        let headerTitle = "Diesem Gerät fehlt noch dein Film-Schlüssel";
        let headerSubtitle = "Aus Datenschutzgründen kennt der Server deinen Film-Schlüssel nicht. Folge einfach dem nächsten Schritt:";

        if (primaryMode === "waiting") {
          headerTitle = liveActive ? "6-stellige Freigabe im Setup Studio" : "⏳ Warte auf Schlüssel-Freigabe…";
          headerSubtitle = liveActive
            ? "Gib den 6-stelligen Code im Setup Studio ein und vergleiche die 3 Symbole — danach lädt deine Mediathek automatisch."
            : "Dein Gerät ist registriert. Sobald der Admin deinen Katalog-Schlüssel freigibt, startet die Mediathek automatisch.";
          mainCardHtml = renderOption3WaitingCardHtml(true);
          secondaryCardsHtml = renderOption1CardHtml(false) + renderOption2CardHtml(false);
          moreSummaryLabel = "Andere Optionen (Hauptgerät koppeln / Schlüssel direkt importieren)";
        } else if (primaryMode === "option2") {
          headerTitle = "✅ Dein Konto ist bereit!";
          headerSubtitle = "Letzter Schritt: Füge deinen ★ VIP-Zugangscode oder Einladungslink ein — oder verbinde dich per 6-stelligem Live-Code.";
          mainCardHtml = renderOption2CardHtml(true);
          secondaryCardsHtml = renderOption3WaitingCardHtml(false) + renderOption1CardHtml(false);
          moreSummaryLabel = "Weitere Optionen (6-Ziffern-Live-Code / Mit Hauptgerät koppeln)";
        } else {
          headerTitle = "Dieses Gerät mit deinem Hauptgerät oder Setup Studio verbinden";
          headerSubtitle = "Kopple diesen Browser per QR-Code mit deinem Hauptgerät – oder nutze einen 6-stelligen Live-Code für das Setup Studio.";
          mainCardHtml = renderOption1CardHtml(true);
          secondaryCardsHtml = renderOption3WaitingCardHtml(false) + renderOption2CardHtml(false);
          moreSummaryLabel = "Weitere Optionen (6-Ziffern-Code für Setup Studio / ★ VIP-Code oder Backup eingeben)";
        }

        const conflictCardHtml = ctx.conflict ? renderOnboardingBootstrapConflictCardHtmlClient(ctx.conflict) : "";
        const shouldOpenMore = Boolean(ob.moreOptionsOpen || (primaryMode !== "option2" && ob.importOpen));
        const obServerOk = Boolean(st && st.serverOnline);
        const obKeyStatusLabel = primaryMode === "waiting" ? "Warte auf Freigabe" : "Fehlt lokal";
        const obKeyStatusClass = primaryMode === "waiting" ? "is-warn" : "is-err";
        const obRegStatusClass = ctx.deviceRegistered === true ? "is-ok" : "is-warn";

        return '<section class="tp-device-onboarding-card" id="tpDeviceKeyOnboardingCard" role="region" aria-label="Film-Schlüssel für dieses Gerät einrichten">' +
          '<div class="tp-onboard-head">' +
            '<div class="tp-onboard-head-lead">' +
              '<span class="tp-k3-crest" aria-hidden="true">' + uiIcoClient("key") + '</span>' +
              '<div class="tp-onboard-head-copy">' +
                '<div class="tp-onboard-kicker">' +
                  '<span class="tp-onboard-step-badge">' + esc(stepLabel) + '</span>' +
                  uiIcoClient("shield", "ui-ico-xs") +
                  '<span>Angemeldet als ' + esc(userLabel) + '</span>' +
                '</div>' +
                '<h2 class="tp-onboard-title">' + esc(headerTitle) + '</h2>' +
                '<p class="tp-onboard-subtitle">' + esc(headerSubtitle) + '</p>' +
              '</div>' +
            '</div>' +
            '<div class="tp-onboard-meta">' +
              '<button type="button" id="tpOnboardMyDevicesBtn" class="btn ui-inline" onclick="openOnboardingMyDevicesClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Meine Geräte</span></button>' +
              '<button type="button" id="tpOnboardStatusBtn" class="btn ui-inline" onclick="loadSettingsView()">' + uiIcoClient("settings", "ui-ico-xs") + '<span>Status</span></button>' +
              '<button type="button" id="tpOnboardDismissBtn" class="btn close-slate tp-close-btn" onclick="dismissTeleportStatusBannerClient()" title="Startkarte vorübergehend ausblenden" aria-label="Startkarte ausblenden"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
            '</div>' +
          '</div>' +
          '<div class="tp-k3-status-strip" role="status" aria-label="Verbindungs- und Schlüsselstatus">' +
            '<div class="tp-k3-status-cell ' + (obServerOk ? 'is-ok' : 'is-warn') + '">' +
              '<span class="tp-k3-status-label">Server</span>' +
              '<span class="tp-k3-status-val"><span class="tp-status-dot ' + (obServerOk ? 'is-ok' : 'is-warn') + '" aria-hidden="true"></span><span class="tp-k3-status-val-text">' + (obServerOk ? 'Verbunden' : 'Offline') + '</span></span>' +
            '</div>' +
            '<div class="tp-k3-status-cell is-ok">' +
              '<span class="tp-k3-status-label">Konto</span>' +
              '<span class="tp-k3-status-val"><span class="tp-status-dot is-ok" aria-hidden="true"></span><span class="tp-k3-status-val-text">' + esc(userLabel) + '</span></span>' +
            '</div>' +
            '<div class="tp-k3-status-cell ' + obKeyStatusClass + '">' +
              '<span class="tp-k3-status-label">Film-Schlüssel</span>' +
              '<span class="tp-k3-status-val"><span class="tp-status-dot ' + obKeyStatusClass + '" aria-hidden="true"></span><span class="tp-k3-status-val-text">' + esc(obKeyStatusLabel) + '</span></span>' +
            '</div>' +
            '<div class="tp-k3-status-cell ' + obRegStatusClass + '">' +
              '<span class="tp-k3-status-label">Gerät</span>' +
              '<span class="tp-k3-status-val"><span class="tp-status-dot ' + obRegStatusClass + '" aria-hidden="true"></span><span class="tp-k3-status-val-text">' + esc(devLabel) + '</span></span>' +
            '</div>' +
          '</div>' +
          conflictCardHtml +
          mainCardHtml +
          '<details class="tp-onboard-more-details"' + (shouldOpenMore ? ' open' : '') + ' ontoggle="_tpDeviceOnboardingState.moreOptionsOpen=this.open">' +
            '<summary class="tp-onboard-more-summary">' +
              '<span>' + esc(moreSummaryLabel) + '</span>' +
              '<span style="font-size:11px;opacity:0.8">▾</span>' +
            '</summary>' +
            '<div class="tp-onboard-more-grid">' +
              secondaryCardsHtml +
            '</div>' +
          '</details>' +
          '<div class="tp-k3-tv-hint-bar" aria-hidden="true">' +
            '<span>Fernbedienung: Pfeiltasten zum Wählen · OK zum Bestätigen · Zurück zum Ausblenden</span>' +
          '</div>' +
        '</section>';
      }

