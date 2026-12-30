      // =========================================================================
      // K3: PURE-DOM VIP-WILLKOMMENSKARTE, 2-WEGE-START, 3-SYMBOL-SAS & ★ VIP BADGE
      // =========================================================================
      const _tpK3OnboardingState = {
        expanded: false,
        activeTab: "",
        busy: false,
        codeValue: "",
        passphraseValue: "",
        needsPassphrase: false,
        revealSecret: false,
        stepStatus: "",
        feedback: "",
        feedbackKind: "",
        feedbackErrorCode: "",
        magicDeferred: false,
        postUnlockTipsVisible: false,
        postUnlockTipsShown: false,
        liveTicket: null,
        liveBusy: false,
        liveStatusText: "",
        tofuCompare: null,
        tofuRetryMode: "",
        tofuRetryInput: ""
      };

      function scrubK3OnboardingSecretsClient() {
        _tpK3OnboardingState.codeValue = "";
        _tpK3OnboardingState.passphraseValue = "";
        _tpK3OnboardingState.needsPassphrase = false;
        _tpK3OnboardingState.revealSecret = false;
        _tpK3OnboardingState.stepStatus = "";
        const codeEl = document.getElementById("tpK3AccessCodeInput");
        if (codeEl && "value" in codeEl) codeEl.value = "";
        const passEl = document.getElementById("tpK3RecoveryPassInput");
        if (passEl && "value" in passEl) passEl.value = "";
      }

      function isK3SensitiveKindClient(kind) {
        return kind === "live_app_key" || kind === "tpkey1" || kind === "recovery_code";
      }

      function getK3SmartSubmitLabelClient(det) {
        const k = det && det.kind ? String(det.kind) : "";
        if (k === "live_app_key") return "Film-Schlüssel importieren & prüfen";
        if (k === "recovery_code") return "Backup entschlüsseln & importieren";
        if (k === "tpkey1") return "Sicherheits-Code (TPKEY1) aktivieren";
        if (k === "club_card") return "VIP-Clubkarte aktivieren";
        if (k === "welcome_link") return "VIP-Einladung aktivieren";
        if (k === "referral_link") return "Freundes-Einladung annehmen";
        if (k === "access_code_16") return "Zugangscode aktivieren";
        if (k === "pairing_link") return "Unter „TV freigeben“ öffnen";
        return "Schlüssel aktivieren";
      }

      async function readKeyImportFileClient(file) {
        if (!file) return { ok: false, error: "Keine Datei ausgewählt." };
        if (Number(file.size || 0) <= 0) {
          return { ok: false, error: "Die gewählte Datei ist leer." };
        }
        if (Number(file.size || 0) > 65536) {
          return { ok: false, error: "Schlüssel-Datei ist zu groß (max. 64 KiB erlaubt)." };
        }
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.parseKeyImportFileBytes !== "function") {
          return { ok: false, error: "Lokaler Datei-Importer ist noch nicht bereit." };
        }
        let u8 = null;
        try {
          const buf = await file.arrayBuffer();
          u8 = new Uint8Array(buf);
          const parsed = kr.parseKeyImportFileBytes(u8);
          if (!parsed || !parsed.text) {
            return { ok: false, error: "In dieser Datei wurde kein gültiger TelePort-Schlüssel oder Backup-Code erkannt." };
          }
          return { ok: true, text: parsed.text, detected: parsed.detected };
        } catch (_err) {
          return { ok: false, error: "Datei konnte lokal nicht gelesen werden." };
        } finally {
          if (u8) {
            try { u8.fill(0); } catch (_ze) {}
          }
        }
      }
      window.readKeyImportFileClient = readKeyImportFileClient;

      async function verifyCatalogAfterKeyImportClient(opts) {
        const cat = window.TelePortCatalog || null;
        if (!cat || typeof cat.syncCatalogDelta !== "function") {
          return { status: "skipped", totalLocal: 0 };
        }
        const localBefore = typeof cat.getLocalCount === "function" ? Number(cat.getLocalCount() || 0) : 0;
        const forceFullSync = localBefore === 0 || Boolean(opts && opts.forceVerify);
        let timeoutId = null;
        try {
          const syncPromise = cat.syncCatalogDelta({ forceFull: forceFullSync });
          const timeoutPromise = new Promise((resolve) => {
            timeoutId = setTimeout(() => resolve({ _timedOut: true }), 15000);
          });
          const res = await Promise.race([syncPromise, timeoutPromise]);
          if (timeoutId) clearTimeout(timeoutId);
          if (!res || res._timedOut) {
            return { status: "background", totalLocal: localBefore };
          }
          if (res.kcommitMismatch) {
            return {
              status: "mismatch",
              totalLocal: Number(res.totalLocal || 0),
              message: "Schlüssel passt nicht zur verschlüsselten Bibliothek (KCOMMIT-Abweichung) — bitte prüfe, ob du den aktuellen Schlüssel kopiert hast."
            };
          }
          if (res.blockedByMissingKey && Number(res.missingKeyVersion || 0) >= 1) {
            return {
              status: "version_mismatch",
              missingKeyVersion: Number(res.missingKeyVersion),
              totalLocal: Number(res.totalLocal || 0),
              message: "Der Server verwendet Key-Version v" + Number(res.missingKeyVersion) + " — dein Schlüssel wurde für eine andere Version gespeichert."
            };
          }
          if (res.offline) {
            return {
              status: "offline",
              totalLocal: Number(res.totalLocal || 0),
              message: "Schlüssel lokal gespeichert (Offline-Modus — Synchronisierung startet automatisch bei Verbindung)."
            };
          }
          if (res.ok) {
            return {
              status: "ok",
              totalLocal: Number(res.totalLocal || 0),
              upserted: Number(res.upserted || 0)
            };
          }
          return {
            status: "warn",
            totalLocal: Number(res.totalLocal || 0),
            message: String(res.error || "")
          };
        } catch (_syncErr) {
          if (timeoutId) clearTimeout(timeoutId);
          return { status: "background", totalLocal: localBefore };
        }
      }
      window.verifyCatalogAfterKeyImportClient = verifyCatalogAfterKeyImportClient;
      window.getK3SmartSubmitLabelClient = getK3SmartSubmitLabelClient;
      window.isK3SensitiveKindClient = isK3SensitiveKindClient;

      function updateHeaderVipBadgeClient() {
        const badge = document.getElementById("tpHeaderVipBadge");
        const kr = window.TelePortKeyring || null;
        const isVip = Boolean(
          (state && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) ||
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          (kr && typeof kr.isVipUser === "function" && kr.isVipUser())
        );
        if (badge) {
          badge.style.display = isVip ? "inline-flex" : "none";
        }
        const brandLogo = document.getElementById("headerBrandLogo");
        if (brandLogo) {
          brandLogo.title = isVip ? "TelePort VIP – Zur Hauptseite" : "TelePort – Zur Hauptseite";
        }
      }
      window.updateHeaderVipBadgeClient = updateHeaderVipBadgeClient;

      function detectK3KeyImportFormatClient(raw) {
        const clean = String(raw || "").trim();
        if (!clean) return { kind: "empty", label: "", requiresPassphrase: false };
        const kr = window.TelePortKeyring || null;
        if (kr && typeof kr.detectKeyImportFormat === "function") {
          try {
            return kr.detectKeyImportFormat(clean);
          } catch (_e) {}
        }
        if (/TPR1-/i.test(clean)) {
          return { kind: "recovery_code", label: "Verschlüsseltes Backup (TPR1) erkannt — Passwort erforderlich", requiresPassphrase: true };
        }
        if (/TPKEY1(?::|%3A)|tp_invite=/i.test(clean)) {
          return { kind: "tpkey1", label: "Sicherheits-Code (TPKEY1) erkannt", requiresPassphrase: false };
        }
        if (/TPCARD1:|#card=/i.test(clean)) {
          return { kind: "club_card", label: "VIP-Clubkarte erkannt", requiresPassphrase: false };
        }
        if (/#inv=/i.test(clean)) {
          return { kind: "welcome_link", label: "VIP-Einladungslink erkannt (schon ein Telegram-Konto? In Telegram öffnen oder 6-Ziffern-Pairing nutzen)", requiresPassphrase: false };
        }
        if (/#ref=/i.test(clean)) {
          return { kind: "referral_link", label: "Freundes-Einladung (Bürgschaft) erkannt", requiresPassphrase: false };
        }
        if (/#gp=|\\btpgp_[A-Za-z0-9_-]{16,128}\\b/i.test(clean)) {
          return { kind: "guest_pass", label: "Gast-Pass (tpgp_…) erkannt", requiresPassphrase: false };
        }
        return { kind: "unknown", label: "", requiresPassphrase: false };
      }

      function formatK3AccessCodeInputClient(raw) {
        const trimmed = String(raw || "")
          .replace(/[\\u200B-\\u200F\\u202A-\\u202E\\u2060\\uFEFF]/g, "")
          .replace(/\\u00A0/g, " ")
          .trim();
        if (!trimmed) return "";
        if (
          /TPKEY1|TPCARD1|TPR1-/i.test(trimmed) ||
          trimmed.indexOf("://") >= 0 ||
          trimmed.indexOf("#") >= 0 ||
          trimmed.indexOf(".") >= 0 ||
          trimmed.indexOf(":") >= 0 ||
          trimmed.indexOf("=") >= 0 ||
          trimmed.indexOf("_") >= 0 ||
          trimmed.indexOf("/") >= 0 ||
          trimmed.indexOf("+") >= 0 ||
          /^0x[0-9a-fA-F]/i.test(trimmed)
        ) {
          return trimmed;
        }
        const stripped = trimmed.replace(/[\\s\\u2010-\\u2015\\u2212-]+/g, "");
        if (stripped.length > 16) {
          return trimmed;
        }
        const cleaned = stripped
          .toUpperCase()
          .replace(/O/g, "0")
          .replace(/[IL]/g, "1")
          .replace(/[^0-9A-HJKMNP-TV-Z]/g, "")
          .slice(0, 16);
        const parts = [];
        for (let i = 0; i < cleaned.length; i += 4) {
          parts.push(cleaned.slice(i, i + 4));
        }
        return parts.join("-");
      }

      function formatK3SixDigitsClient(code) {
        const digits = String(code || "").replace(/\\D+/g, "").slice(0, 6);
        if (digits.length <= 3) return digits;
        return digits.slice(0, 3) + " " + digits.slice(3);
      }

      function buildK3Sas3StripNodeClient(sas3Obj) {
        const syms = sas3Obj && Array.isArray(sas3Obj.symbols) ? sas3Obj.symbols : [];
        if (syms.length === 0) return null;
        const chips = syms.map((s) =>
          tpElClient("span", { "class": "tp-k3-sas3-chip" }, [
            tpElClient("span", { "aria-hidden": "true" }, [String(s.emoji || "")]),
            tpElClient("span", null, [String(s.word || s.wordDe || "")])
          ])
        );
        return tpElClient("div", { "class": "tp-k3-sas3-strip", "aria-label": "Sicherheits-Symbole" }, chips);
      }

      function requestPersistentStorageSafeClient() {
        try {
          if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
            void navigator.storage.persist().catch(() => {});
          }
        } catch (_psErr) {}
      }

      function isIosSafariNonStandaloneClient() {
        try {
          const ua = String((navigator && navigator.userAgent) || "");
          const isIos = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(navigator.maxTouchPoints || 0) > 1);
          if (!isIos) return false;
          const isStandalone = Boolean(
            (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
            navigator.standalone === true
          );
          return !isStandalone;
        } catch (_ioErr) {
          return false;
        }
      }

      function extractK3ErrorCodeClient(err, res) {
        return String(
          (err && (err.errorCode || err.code)) ||
          (res && (res.errorCode || res.error || res.code)) ||
          ""
        ).trim().toUpperCase();
      }

      function buildK3ErrorActionsNodeClient(errorCode, isMagicContext) {
        const code = String(errorCode || "").trim().toUpperCase();
        if (!code) return null;
        const buttons = [];
        const addBtn = (id, label, cls, onClick) => {
          const b = tpElClient("button", { "type": "button", "id": id, "class": cls }, [label]);
          b.addEventListener("click", onClick);
          buttons.push(b);
        };
        const clearDeadMagicIfTerminal = () => {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.clearPendingMagicLink === "function") {
            try { window.TelePortKeyring.clearPendingMagicLink(); } catch (_cmErr) {}
          }
        };
        const openTelegramLogin = () => {
          _tpK3OnboardingState.magicDeferred = true;
          _tpK3OnboardingState.expanded = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
          if (typeof state === "object" && state) state.loginModalTab = "telegram";
          if (typeof openAccountModal === "function") openAccountModal();
        };
        const openExistingLogin = (dropMagic) => {
          if (dropMagic) clearDeadMagicIfTerminal();
          _tpK3OnboardingState.magicDeferred = true;
          _tpK3OnboardingState.expanded = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
          if (typeof state === "object" && state) state.loginModalTab = "password";
          if (typeof openAccountModal === "function") openAccountModal();
        };
        const openCodeSheet = (tabName, dropMagic) => {
          if (dropMagic) clearDeadMagicIfTerminal();
          _tpK3OnboardingState.magicDeferred = true;
          _tpK3OnboardingState.expanded = true;
          _tpK3OnboardingState.activeTab = tabName || "pair";
          _tpK3OnboardingState.feedback = "";
          _tpK3OnboardingState.feedbackKind = "";
          _tpK3OnboardingState.feedbackErrorCode = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        };
        const closeMagicCard = () => {
          clearDeadMagicIfTerminal();
          _tpK3OnboardingState.magicDeferred = false;
          _tpK3OnboardingState.feedback = "";
          _tpK3OnboardingState.feedbackKind = "";
          _tpK3OnboardingState.feedbackErrorCode = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        };
        if (code === "TELEGRAM_AUTH_REQUIRED") {
          addBtn("tpK3ErrTgLoginBtn", "Jetzt mit Telegram anmelden", "tp-k3-primary-btn is-full", openTelegramLogin);
          if (isMagicContext) {
            addBtn("tpK3ErrDismissBtn", "Einladung verwerfen", "tp-k3-secondary-btn", closeMagicCard);
          }
        } else if (code === "INVITE_ALREADY_USED" || code === "INVITE_ALREADY_CLAIMED" || code === "INVITE_COMPLETED" || code === "CARD_MAX_CLAIMS_REACHED") {
          addBtn("tpK3ErrLoginBtn", "Mit bestehendem Konto anmelden", "tp-k3-primary-btn is-full", () => openExistingLogin(true));
          addBtn("tpK3ErrPairBtn", "Zweitgerät per 6-Ziffern-Code koppeln", "tp-k3-secondary-btn", () => openCodeSheet("pair", true));
        } else if (code === "TRUSTED_INVITE_REQUIRES_LIVE_PAIRING") {
          addBtn("tpK3ErrLivePairBtn", "Zweitgerät per Code koppeln", "tp-k3-primary-btn is-full", () => openCodeSheet("pair", true));
          addBtn("tpK3ErrLoginBtn", "Mit Konto anmelden", "tp-k3-secondary-btn", () => openExistingLogin(true));
        } else if (
          code === "INVITE_EXPIRED" ||
          code === "INVITE_REVOKED" ||
          code === "INVITE_BURNED" ||
          code === "INVITE_NOT_FOUND" ||
          code === "INVITE_STRICT_TARGET_MISMATCH" ||
          code === "CARD_EXPIRED" ||
          code === "CARD_REVOKED" ||
          code === "CARD_BURNED" ||
          code === "CARD_NOT_FOUND" ||
          code === "REFERRAL_EXPIRED" ||
          code === "REFERRAL_REVOKED" ||
          code === "REFERRAL_NOT_AVAILABLE" ||
          code === "SPONSOR_REVOKED_OR_FROZEN" ||
          code === "CANNOT_CLAIM_OWN_REFERRAL"
        ) {
          if (isMagicContext) {
            addBtn("tpK3ErrCodeBtn", "Neuen Code eingeben", "tp-k3-primary-btn is-full", () => openCodeSheet("code", true));
            addBtn("tpK3ErrDismissBtn", "Einladung schließen", "tp-k3-secondary-btn", closeMagicCard);
          } else {
            addBtn("tpK3ErrLoginBtn", "Mit bestehendem Konto anmelden", "tp-k3-secondary-btn", () => openExistingLogin(false));
          }
        } else if (isMagicContext) {
          addBtn("tpK3ErrDismissBtn", "Einladung schließen", "tp-k3-secondary-btn", closeMagicCard);
        }
        if (buttons.length === 0) return null;
        return tpElClient("div", {
          "class": "tp-k3-err-actions",
          "style": "display:flex;flex-direction:column;gap:8px;margin-top:8px"
        }, buttons);
      }

      function handleK3OnboardingBackActionClient() {
        if (_tpK3OnboardingState.postUnlockTipsVisible) {
          _tpK3OnboardingState.postUnlockTipsVisible = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return true;
        }
        if (_tpK3OnboardingState.tofuCompare) {
          _tpK3OnboardingState.tofuCompare = null;
          _tpK3OnboardingState.tofuRetryMode = "";
          _tpK3OnboardingState.tofuRetryInput = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return true;
        }
        if (_tpK3OnboardingState.liveTicket) {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.stopLivePairingPoll === "function") {
            try { window.TelePortKeyring.stopLivePairingPoll(); } catch (_e) {}
          }
          _tpK3OnboardingState.liveTicket = null;
          _tpK3OnboardingState.liveStatusText = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return true;
        }
        if (_tpK3OnboardingState.expanded) {
          scrubK3OnboardingSecretsClient();
          _tpK3OnboardingState.expanded = false;
          _tpK3OnboardingState.feedback = "";
          _tpK3OnboardingState.feedbackKind = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return true;
        }
        return false;
      }

      async function triggerK3CatalogTurboSyncAfterUnlockClient() {
        try {
          if (typeof apiFetchJson === "function" && typeof API_BASE === "string" && API_BASE) {
            try {
              const meRes = await apiFetchJson(API_BASE + "/auth/me", { method: "GET" });
              if (meRes && meRes.ok && meRes.user && typeof state === "object" && state) {
                state.isAuthenticated = true;
                state.authUser = meRes.user;
              }
            } catch (_meErr) {}
          }
          if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
          if (typeof updateSyncBadge === "function") updateSyncBadge();
          if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
            await window.TelePortCatalog.syncCatalogDelta({ forceFull: false });
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.pullUserStateOnce === "function") {
            await window.TelePortCatalog.pullUserStateOnce(true).catch(() => {});
          }
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (typeof loadCatalog === "function") {
            try { await loadCatalog(); } catch (_catErr) {}
          }
        } catch (_syncErr) {}
      }

      async function runK3MagicLinkStartClient(allowTofuReplace) {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.redeemPendingMagicLink !== "function") return;
        if (_tpK3OnboardingState.busy) return;
        _tpK3OnboardingState.busy = true;
        _tpK3OnboardingState.feedback = "";
        _tpK3OnboardingState.feedbackKind = "";
        _tpK3OnboardingState.feedbackErrorCode = "";
        requestPersistentStorageSafeClient();
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        try {
          const res = await kr.redeemPendingMagicLink({ allowTofuReplace: Boolean(allowTofuReplace) });
          if (res && res.ok) {
            _tpK3OnboardingState.tofuCompare = null;
            _tpK3OnboardingState.feedbackErrorCode = "";
            _tpK3OnboardingState.feedback = res.message || "Dein VIP-Kino ist startklar!";
            _tpK3OnboardingState.feedbackKind = "ok";
            if (!_tpK3OnboardingState.postUnlockTipsShown && !res.alreadyActive) {
              _tpK3OnboardingState.postUnlockTipsShown = true;
              _tpK3OnboardingState.postUnlockTipsVisible = true;
            }
            requestPersistentStorageSafeClient();
            showHudToast(
              res.alreadyActive
                ? "✓ Dein VIP-Zugang ist auf diesem Gerät bereits aktiv."
                : "★ VIP-Zugang aktiviert — Katalog startet im Turbo-Modus!"
            );
            void triggerK3CatalogTurboSyncAfterUnlockClient();
          } else {
            _tpK3OnboardingState.feedback = (res && res.message) || "Aktivierung fehlgeschlagen.";
            _tpK3OnboardingState.feedbackKind = "err";
            _tpK3OnboardingState.feedbackErrorCode = extractK3ErrorCodeClient(null, res);
          }
        } catch (err) {
          if (err && err.code === "TOFU_ADMIN_KEY_MISMATCH" && err.details) {
            _tpK3OnboardingState.tofuCompare = {
              pinnedSas3: err.details.pinnedSas3 || null,
              incomingSas3: err.details.incomingSas3 || null
            };
            _tpK3OnboardingState.tofuRetryMode = "magic_link";
            _tpK3OnboardingState.tofuRetryInput = "";
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          } else {
            _tpK3OnboardingState.feedback = (err && err.message) || "Aktivierung momentan nicht möglich.";
            _tpK3OnboardingState.feedbackKind = "err";
            _tpK3OnboardingState.feedbackErrorCode = extractK3ErrorCodeClient(err, null);
          }
        } finally {
          _tpK3OnboardingState.busy = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        }
      }

      async function runK3AccessCodeSubmitClient(rawValue, allowTofuReplace, rawPassphrase) {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.redeemAccessCodeSmart !== "function") return;
        if (_tpK3OnboardingState.busy) return;
        const val = String(rawValue !== undefined ? rawValue : _tpK3OnboardingState.codeValue || "").trim();
        const passVal = String(rawPassphrase !== undefined ? rawPassphrase : _tpK3OnboardingState.passphraseValue || "");
        if (!val) {
          _tpK3OnboardingState.feedback = "Bitte füge deinen Schlüssel, Einladungslink oder Zugangscode ein.";
          _tpK3OnboardingState.feedbackKind = "err";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return;
        }
        const detected = detectK3KeyImportFormatClient(val);
        if (detected.kind === "pairing_link") {
          if (kr && typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey() && typeof openTeleportV1KeyringModalClient === "function") {
            scrubK3OnboardingSecretsClient();
            _tpK3OnboardingState.expanded = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            void openTeleportV1KeyringModalClient("pair_phone", val);
            return;
          }
          _tpK3OnboardingState.feedback = "Das ist ein TV-Kopplungslink. Öffne auf deinem bereits eingerichteten Hauptgerät „Keyring → TV freigeben“ und füge diesen Link dort ein.";
          _tpK3OnboardingState.feedbackKind = "err";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          return;
        }
        if (detected.requiresPassphrase && !passVal.trim()) {
          _tpK3OnboardingState.needsPassphrase = true;
          _tpK3OnboardingState.feedback = "Backup-Code (TPR1) erkannt — bitte gib jetzt das Backup-Passwort ein.";
          _tpK3OnboardingState.feedbackKind = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          setTimeout(() => {
            const pInp = document.getElementById("tpK3RecoveryPassInput");
            if (pInp && typeof pInp.focus === "function") {
              try { pInp.focus({ preventScroll: true }); } catch (_fe) {}
            }
          }, 30);
          return;
        }
        _tpK3OnboardingState.busy = true;
        _tpK3OnboardingState.stepStatus = detected.kind === "recovery_code"
          ? "1/2 Entschlüssele Backup lokal…"
          : "1/2 Prüfe & speichere Schlüssel lokal…";
        _tpK3OnboardingState.feedback = "";
        _tpK3OnboardingState.feedbackKind = "";
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        try {
          const res = await kr.redeemAccessCodeSmart(val, {
            allowTofuReplace: Boolean(allowTofuReplace),
            passphrase: passVal || undefined
          });
          if (res && res.ok) {
            _tpK3OnboardingState.tofuCompare = null;
            const hasKeyNow = res.hasLiveAppKey !== false;
            const isManualKeyImport = res.source === "manual_key";
            if (hasKeyNow) {
              _tpK3OnboardingState.stepStatus = "2/2 Verifiziere Schlüssel & entschlüssele Bibliothek…";
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
              if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
              if (typeof updateSyncBadge === "function") updateSyncBadge();
              let verifyRes = await verifyCatalogAfterKeyImportClient({ forceVerify: isManualKeyImport });
              // Cryptographic auto-rekey: if server uses higher key_version & user pasted raw key without explicit vN:
              if (
                verifyRes.status === "version_mismatch" &&
                isManualKeyImport &&
                !detected.keyVersionHint &&
                typeof kr.rekeyPendingManualImportVersion === "function" &&
                Number(verifyRes.missingKeyVersion || 0) > Number(res.importedKeyVersion || 1)
              ) {
                const mvTry = Number(verifyRes.missingKeyVersion);
                _tpK3OnboardingState.stepStatus = "2/2 Prüfe Schlüssel gegen Key-Version v" + mvTry + "…";
                if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                  refreshTeleportStatusAmpelBannerClient();
                }
                const rekeyed = await kr.rekeyPendingManualImportVersion(mvTry);
                if (rekeyed) {
                  verifyRes = await verifyCatalogAfterKeyImportClient({ forceVerify: true });
                }
              }
              if (verifyRes.status === "mismatch" || verifyRes.status === "version_mismatch") {
                if (isManualKeyImport && typeof kr.rollbackPendingManualImport === "function") {
                  await kr.rollbackPendingManualImport().catch(() => {});
                  if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
                  if (typeof updateSyncBadge === "function") updateSyncBadge();
                }
                scrubK3OnboardingSecretsClient();
                _tpK3OnboardingState.feedback = verifyRes.status === "mismatch"
                  ? verifyRes.message
                  : ("Server nutzt Key-Version v" + Number(verifyRes.missingKeyVersion || 2) + " — dein Schlüssel konnte dafür nicht verifiziert werden.");
                _tpK3OnboardingState.feedbackKind = "err";
                showHudToast(verifyRes.status === "mismatch" ? "⛔ Schlüssel passt nicht zur Bibliothek." : "⚠️ Key-Version passt nicht.");
              } else {
                if (isManualKeyImport && typeof kr.commitPendingManualImport === "function") {
                  kr.commitPendingManualImport();
                }
                scrubK3OnboardingSecretsClient();
                _tpK3OnboardingState.expanded = false;
                _tpK3OnboardingState.feedbackErrorCode = "";
                requestPersistentStorageSafeClient();
                if (!_tpK3OnboardingState.postUnlockTipsShown) {
                  _tpK3OnboardingState.postUnlockTipsShown = true;
                  _tpK3OnboardingState.postUnlockTipsVisible = true;
                }
                const okToast = verifyRes.status === "offline"
                  ? verifyRes.message
                  : (verifyRes.totalLocal > 0
                    ? ("Schlüssel verifiziert — " + verifyRes.totalLocal + " Titel entschlüsselt!")
                    : (res.message || "Schlüssel verifiziert & aktiv!"));
                _tpK3OnboardingState.feedback = okToast;
                _tpK3OnboardingState.feedbackKind = "ok";
                showHudToast("✅ " + okToast);
              }
            } else {
              scrubK3OnboardingSecretsClient();
              _tpK3OnboardingState.feedback = res.message || "Gerät angemeldet — warte auf Freigabe im Setup Studio.";
              _tpK3OnboardingState.feedbackKind = "ok";
              _tpK3OnboardingState.feedbackErrorCode = "";
              showHudToast("⏳ " + _tpK3OnboardingState.feedback);
            }
          } else if (res && res.requiresPassphrase) {
            _tpK3OnboardingState.needsPassphrase = true;
            _tpK3OnboardingState.stepStatus = "";
            _tpK3OnboardingState.feedback = res.message || "Bitte gib dein Backup-Passwort ein.";
            _tpK3OnboardingState.feedbackKind = "";
            _tpK3OnboardingState.feedbackErrorCode = "";
          } else {
            _tpK3OnboardingState.stepStatus = "";
            _tpK3OnboardingState.feedback = (res && res.message) || "Schlüssel konnte nicht aktiviert werden.";
            _tpK3OnboardingState.feedbackKind = "err";
            _tpK3OnboardingState.feedbackErrorCode = extractK3ErrorCodeClient(null, res);
          }
        } catch (err) {
          _tpK3OnboardingState.stepStatus = "";
          if (err && err.code === "TOFU_ADMIN_KEY_MISMATCH" && err.details) {
            _tpK3OnboardingState.tofuCompare = {
              pinnedSas3: err.details.pinnedSas3 || null,
              incomingSas3: err.details.incomingSas3 || null
            };
            _tpK3OnboardingState.tofuRetryMode = "code";
            _tpK3OnboardingState.tofuRetryInput = val;
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          } else {
            _tpK3OnboardingState.feedback = (err && err.message) || "Import fehlgeschlagen.";
            _tpK3OnboardingState.feedbackKind = "err";
            _tpK3OnboardingState.feedbackErrorCode = extractK3ErrorCodeClient(err, null);
          }
        } finally {
          _tpK3OnboardingState.passphraseValue = "";
          _tpK3OnboardingState.busy = false;
          _tpK3OnboardingState.stepStatus = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        }
      }

      async function startK3LivePairingClient() {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.openLivePairingTicket !== "function") return;
        if (_tpK3OnboardingState.liveBusy) return;
        _tpK3OnboardingState.liveBusy = true;
        _tpK3OnboardingState.feedback = "";
        _tpK3OnboardingState.liveStatusText = "Erstelle Verbindungscode…";
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        try {
          const ticket = await kr.openLivePairingTicket();
          _tpK3OnboardingState.liveTicket = ticket;
          _tpK3OnboardingState.liveStatusText = "Warte auf Bestätigung…";
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          if (typeof kr.startLivePairingAutoPoll === "function") {
            kr.startLivePairingAutoPoll((ev) => {
              if (!ev) return;
              if (ev.status === "approved") {
                _tpK3OnboardingState.liveTicket = null;
                _tpK3OnboardingState.liveStatusText = "";
                showHudToast("★ Gerät erfolgreich als VIP verbunden!");
                void triggerK3CatalogTurboSyncAfterUnlockClient();
              } else if (ev.status === "expired") {
                if (_tpK3OnboardingState.liveTicket) {
                  _tpK3OnboardingState.liveTicket.status = "expired";
                }
                _tpK3OnboardingState.liveStatusText = "Code abgelaufen — fordere einfach einen neuen an.";
              } else if (ev.status === "error") {
                if (ev.errorCode === "TOFU_ADMIN_KEY_MISMATCH" && ev.tofuDetails) {
                  _tpK3OnboardingState.tofuCompare = {
                    pinnedSas3: ev.tofuDetails.pinnedSas3 || null,
                    incomingSas3: ev.tofuDetails.incomingSas3 || null
                  };
                  _tpK3OnboardingState.tofuRetryMode = "live_pairing";
                  _tpK3OnboardingState.tofuRetryInput = "";
                  _tpK3OnboardingState.liveStatusText = "Bitte bestätige kurz die neuen Sicherheitssymbole.";
                  if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
                } else if (ev.errorCode === "DEVICE_REVOKED" || ev.errorCode === "USER_REVOKED_OR_INACTIVE") {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = ev.errorCode === "USER_REVOKED_OR_INACTIVE"
                    ? "Dieses Konto ist aktuell gesperrt oder inaktiv."
                    : "Dieses Gerät wurde abgemeldet oder gesperrt.";
                  _tpK3OnboardingState.feedbackKind = "err";
                } else if (ev.errorCode === "MAX_ACTIVE_DEVICES_REACHED") {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = "Maximale Geräteanzahl für dieses Konto erreicht. Bitte zuerst ein altes Gerät unter „Meine Geräte“ entfernen.";
                  _tpK3OnboardingState.feedbackKind = "err";
                } else if (ev.errorCode === "DEVICE_ID_CONFLICT") {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = "Diese Geräte-ID gehört bereits zu einem anderen Konto. Bitte fordere einfach einen neuen Code an — TelePort erstellt dabei automatisch eine frische Geräte-ID.";
                  _tpK3OnboardingState.feedbackKind = "err";
                } else if (ev.errorCode === "TICKET_ALREADY_CONSUMED") {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = "Dieser Verbindungscode wurde bereits vollständig abgeschlossen. Falls dein Katalog noch nicht sichtbar ist, fordere einfach einen neuen Code an.";
                  _tpK3OnboardingState.feedbackKind = "err";
                } else if (ev.errorCode === "WELCOME_UNWRAP_FAILED") {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = "Schlüsselpaket konnte nicht entschlüsselt werden. Bitte fordere einen neuen Code an.";
                  _tpK3OnboardingState.feedbackKind = "err";
                } else {
                  _tpK3OnboardingState.liveTicket = null;
                  _tpK3OnboardingState.liveStatusText = "";
                  _tpK3OnboardingState.feedback = (ev && ev.message) || "Verbindung unterbrochen. Bitte fordere einen neuen Code an.";
                  _tpK3OnboardingState.feedbackKind = "err";
                }
              }
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
            });
          }
        } catch (err) {
          _tpK3OnboardingState.liveStatusText = "";
          _tpK3OnboardingState.feedback = (err && err.message) || "Verbindungscode konnte gerade nicht erstellt werden.";
          _tpK3OnboardingState.feedbackKind = "err";
        } finally {
          _tpK3OnboardingState.liveBusy = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        }
      }

      async function startDeviceOnboardingSetupStudioLiveClient() {
        if (typeof stopDeviceOnboardingPairingClient === "function") {
          try { stopDeviceOnboardingPairingClient(); } catch (_e) {}
        }
        await startK3LivePairingClient();
      }
      window.startDeviceOnboardingSetupStudioLiveClient = startDeviceOnboardingSetupStudioLiveClient;

      function openK3DirectOnboardingFromAccountClient(mode) {
        if (typeof closeAccountModalClient === "function") {
          try { closeAccountModalClient(false); } catch (_e) {}
        }
        window._tpStatusBannerDismissed = false;
        _tpK3OnboardingState.feedback = "";
        _tpK3OnboardingState.feedbackKind = "";
        if (mode === "code") {
          _tpK3OnboardingState.expanded = true;
          _tpK3OnboardingState.activeTab = "code";
          if (typeof _tpDeviceOnboardingState === "object" && _tpDeviceOnboardingState) {
            _tpDeviceOnboardingState.importOpen = true;
          }
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          setTimeout(() => {
            const inp =
              document.getElementById("tpK3AccessCodeInput") ||
              document.getElementById("tpOnboardManualKeyInp") ||
              document.querySelector("#tpK3VipOnboardingCard input, #tpK3VipOnboardingCard textarea");
            if (inp && typeof inp.focus === "function") {
              try { inp.focus({ preventScroll: false }); } catch (_e) {}
            }
          }, 80);
          return;
        }
        _tpK3OnboardingState.expanded = true;
        _tpK3OnboardingState.activeTab = "pair";
        void startDeviceOnboardingSetupStudioLiveClient();
      }
      window.openK3DirectOnboardingFromAccountClient = openK3DirectOnboardingFromAccountClient;

      function cancelDeviceOnboardingLivePairingClient() {
        if (window.TelePortKeyring && typeof window.TelePortKeyring.stopLivePairingPoll === "function") {
          try { window.TelePortKeyring.stopLivePairingPoll(); } catch (_e) {}
        }
        _tpK3OnboardingState.liveTicket = null;
        _tpK3OnboardingState.liveStatusText = "";
        _tpK3OnboardingState.tofuCompare = null;
        _tpK3OnboardingState.tofuRetryMode = "";
        _tpK3OnboardingState.feedback = "";
        _tpK3OnboardingState.feedbackKind = "";
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.cancelDeviceOnboardingLivePairingClient = cancelDeviceOnboardingLivePairingClient;

      async function copyDeviceOnboardingLiveCodeClient() {
        const code = String((_tpK3OnboardingState && _tpK3OnboardingState.liveTicket && _tpK3OnboardingState.liveTicket.ticket_code) || "").trim();
        if (!code) return;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(code);
            showHudToast("📋 6-stelliger Setup-Studio-Code kopiert!");
          }
        } catch (_e) {}
      }
      window.copyDeviceOnboardingLiveCodeClient = copyDeviceOnboardingLiveCodeClient;

      async function confirmDeviceOnboardingLivePairingTofuClient() {
        const kr = window.TelePortKeyring || null;
        if (!kr || typeof kr.confirmPendingLivePairingTofu !== "function") return;
        _tpK3OnboardingState.busy = true;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        try {
          const r = await kr.confirmPendingLivePairingTofu();
          if (r && r.ok) {
            _tpK3OnboardingState.tofuCompare = null;
            _tpK3OnboardingState.liveTicket = null;
            _tpK3OnboardingState.liveStatusText = "";
            showHudToast("★ Gerät erfolgreich als VIP verbunden!");
            void triggerK3CatalogTurboSyncAfterUnlockClient();
          } else {
            _tpK3OnboardingState.feedback = (r && r.message) || "Bestätigung fehlgeschlagen.";
            _tpK3OnboardingState.feedbackKind = "err";
          }
        } catch (err) {
          _tpK3OnboardingState.feedback = (err && err.message) || "Bestätigung fehlgeschlagen.";
          _tpK3OnboardingState.feedbackKind = "err";
        } finally {
          _tpK3OnboardingState.busy = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.confirmDeviceOnboardingLivePairingTofuClient = confirmDeviceOnboardingLivePairingTofuClient;

      function buildK3TofuCompareNodeClient() {
        const cmp = _tpK3OnboardingState.tofuCompare;
        if (!cmp) return null;
        const oldStrip = buildK3Sas3StripNodeClient(cmp.pinnedSas3);
        const newStrip = buildK3Sas3StripNodeClient(cmp.incomingSas3);
        const confirmBtn = tpElClient("button", {
          "type": "button",
          "class": "tp-k3-primary-btn",
          "id": "tpK3TofuConfirmBtn"
        }, ["Neuen Zugang bestätigen & starten"]);
        confirmBtn.disabled = Boolean(_tpK3OnboardingState.busy);
        confirmBtn.addEventListener("click", async () => {
          if (_tpK3OnboardingState.tofuRetryMode === "magic_link") {
            void runK3MagicLinkStartClient(true);
          } else if (_tpK3OnboardingState.tofuRetryMode === "live_pairing") {
            const kr = window.TelePortKeyring || null;
            if (!kr || typeof kr.confirmPendingLivePairingTofu !== "function") return;
            _tpK3OnboardingState.busy = true;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            try {
              const r = await kr.confirmPendingLivePairingTofu();
              if (r && r.ok) {
                _tpK3OnboardingState.tofuCompare = null;
                _tpK3OnboardingState.liveTicket = null;
                _tpK3OnboardingState.liveStatusText = "";
                showHudToast("★ Gerät erfolgreich als VIP verbunden!");
                void triggerK3CatalogTurboSyncAfterUnlockClient();
              } else {
                _tpK3OnboardingState.feedback = (r && r.message) || "Bestätigung fehlgeschlagen.";
                _tpK3OnboardingState.feedbackKind = "err";
              }
            } catch (err) {
              _tpK3OnboardingState.feedback = (err && err.message) || "Bestätigung fehlgeschlagen.";
              _tpK3OnboardingState.feedbackKind = "err";
            } finally {
              _tpK3OnboardingState.busy = false;
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            }
          } else {
            void runK3AccessCodeSubmitClient(_tpK3OnboardingState.tofuRetryInput, true);
          }
        });
        const cancelBtn = tpElClient("button", {
          "type": "button",
          "class": "tp-k3-secondary-btn"
        }, ["Abbrechen"]);
        cancelBtn.addEventListener("click", () => {
          handleK3OnboardingBackActionClient();
        });
        const children = [
          tpElClient("strong", null, ["Server-Schlüssel wurde erneuert"]),
          tpElClient("p", { "class": "tp-k3-path-desc" }, [
            "Vergleiche kurz die 3 neuen Symbole mit deinem Gastgeber und bestätige dann mit einem Tipp:"
          ])
        ];
        if (oldStrip) {
          children.push(tpElClient("div", { "class": "tp-k3-path-desc" }, ["Bisher gespeichert:"]), oldStrip);
        }
        if (newStrip) {
          children.push(tpElClient("div", { "class": "tp-k3-path-desc" }, ["Neu erhalten:"]), newStrip);
        }
        children.push(tpElClient("div", { "class": "tp-k3-code-row" }, [confirmBtn, cancelBtn]));
        return tpElClient("div", { "class": "tp-k3-tofu-compare", "role": "alert" }, children);
      }

      function buildK3IconSvgClient(kind, size) {
        const px = Number(size) || 18;
        const svgAttrs = {
          "viewBox": "0 0 24 24",
          "width": String(px),
          "height": String(px),
          "fill": "none",
          "stroke": "currentColor",
          "stroke-width": "1.9",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true"
        };
        if (kind === "vault") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("path", { "d": "M12 2.5L4.5 5.8v5.7c0 4.9 3.2 9.1 7.5 10.5 4.3-1.4 7.5-5.6 7.5-10.5V5.8L12 2.5z" }),
            tpSvgElClient("circle", { "cx": "12", "cy": "10.8", "r": "2.1" }),
            tpSvgElClient("path", { "d": "M12 12.9v3.1" })
          ]);
        }
        if (kind === "key") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("circle", { "cx": "7.5", "cy": "15.5", "r": "4" }),
            tpSvgElClient("path", { "d": "M10.8 12.2L20 3" }),
            tpSvgElClient("path", { "d": "M16.5 6.5l2.5 2.5" }),
            tpSvgElClient("path", { "d": "M14 9l2.2 2.2" })
          ]);
        }
        if (kind === "tv") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("rect", { "x": "2.5", "y": "4.5", "width": "19", "height": "13", "rx": "2.2" }),
            tpSvgElClient("path", { "d": "M8 20.5h8" }),
            tpSvgElClient("path", { "d": "M12 17.5v3" })
          ]);
        }
        if (kind === "status") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("path", { "d": "M4 6h16" }),
            tpSvgElClient("path", { "d": "M4 12h16" }),
            tpSvgElClient("path", { "d": "M4 18h16" }),
            tpSvgElClient("circle", { "cx": "9", "cy": "6", "r": "2", "fill": "currentColor" }),
            tpSvgElClient("circle", { "cx": "15", "cy": "12", "r": "2", "fill": "currentColor" }),
            tpSvgElClient("circle", { "cx": "11", "cy": "18", "r": "2", "fill": "currentColor" })
          ]);
        }
        if (kind === "eye") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("path", { "d": "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" }),
            tpSvgElClient("circle", { "cx": "12", "cy": "12", "r": "2.6" })
          ]);
        }
        if (kind === "eye_off") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("path", { "d": "M3 3l18 18" }),
            tpSvgElClient("path", { "d": "M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8" }),
            tpSvgElClient("path", { "d": "M9.9 5.2A10.2 10.2 0 0 1 12 5c6 0 9.5 7 9.5 7a16.8 16.8 0 0 1-3.3 4.1" }),
            tpSvgElClient("path", { "d": "M6.5 6.8C4.1 8.5 2.5 12 2.5 12s3.5 7 9.5 7c1.6 0 3.1-.4 4.3-1" })
          ]);
        }
        if (kind === "file") {
          return tpSvgElClient("svg", svgAttrs, [
            tpSvgElClient("path", { "d": "M14 2.5H6.5A2 2 0 0 0 4.5 4.5v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z" }),
            tpSvgElClient("path", { "d": "M14 2.5V8h5.5" })
          ]);
        }
        return tpSvgElClient("svg", svgAttrs, [
          tpSvgElClient("path", { "d": "M18 6L6 18" }),
          tpSvgElClient("path", { "d": "M6 6l12 12" })
        ]);
      }

      function buildK3StatusStripNodeClient(st, opts) {
        const isMagic = Boolean(opts && opts.isMagic);
        const serverOk = Boolean(st && st.serverOnline);
        const authUserLabel = (state && state.authUser)
          ? (state.authUser.tgUsername ? ("@" + state.authUser.tgUsername) : (state.authUser.firstName || "Verbunden"))
          : "";
        const tgOk = Boolean(st && st.telegramConnected);
        const kontoText = tgOk ? (authUserLabel || "Verbunden") : "Gast-Modus";
        const kontoCls = tgOk ? "is-ok" : "is-warn";
        const keyText = isMagic ? "Einladung bereit" : (_tpK3OnboardingState.liveTicket ? "Kopplung aktiv" : "Fehlt lokal");
        const keyCls = (isMagic || _tpK3OnboardingState.liveTicket) ? "is-warn" : "is-err";
        const isTv = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const devLabel = isTv
          ? (document.body && document.body.getAttribute("data-tv-profile") === "firetv" ? "Fire TV" : "Android TV")
          : (typeof formatShortOnboardingDeviceLabelClient === "function" ? formatShortOnboardingDeviceLabelClient() : "Browser");

        const mkCell = (label, val, stateCls) =>
          tpElClient("div", { "class": "tp-k3-status-cell " + stateCls }, [
            tpElClient("span", { "class": "tp-k3-status-label" }, [label]),
            tpElClient("span", { "class": "tp-k3-status-val" }, [
              tpElClient("span", { "class": "tp-status-dot " + stateCls, "aria-hidden": "true" }),
              tpElClient("span", { "class": "tp-k3-status-val-text" }, [val])
            ])
          ]);

        return tpElClient("div", {
          "class": "tp-k3-status-strip",
          "role": "status",
          "aria-label": "Verbindungs- und Schlüsselstatus"
        }, [
          mkCell("Server", serverOk ? "Online" : "Offline", serverOk ? "is-ok" : "is-warn"),
          mkCell("Konto", kontoText, kontoCls),
          mkCell("Film-Schlüssel", keyText, keyCls),
          mkCell("Gerät", devLabel, "is-ok")
        ]);
      }

      function buildK3SegmentedDigitsNodeClient(rawCode) {
        const cleanDigits = String(rawCode || "").replace(/\\D+/g, "").slice(0, 6);
        const readable = formatK3SixDigitsClient(rawCode);
        const children = [];
        for (let i = 0; i < cleanDigits.length; i++) {
          if (i === 3) {
            children.push(tpElClient("span", { "class": "tp-k3-digit-sep", "aria-hidden": "true" }, ["·"]));
          }
          children.push(tpElClient("span", { "class": "tp-k3-digit-cell" }, [cleanDigits.charAt(i)]));
        }
        if (children.length === 0) {
          children.push(readable || "------");
        }
        return tpElClient("div", {
          "class": "tp-k3-live-digits",
          "id": "tpK3LiveDigits",
          "aria-label": "6-stelliger Verbindungscode " + readable
        }, children);
      }

      function buildK3VipOnboardingCardNodeClient(st) {
        const kr = window.TelePortKeyring || null;
        if (!kr) return null;
        if (window.TelePortNative) return null;
        const rawPendingMagic = typeof kr.getPendingMagicLink === "function" ? kr.getPendingMagicLink() : null;
        const pendingMagic = _tpK3OnboardingState.magicDeferred ? null : rawPendingMagic;
        const hasKeyReady = Boolean(st && st.keyReady);
        const isTvOuter = Boolean(
          (document.body && document.body.getAttribute("data-device") === "tv") ||
          (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient())
        );
        if (_tpK3OnboardingState.postUnlockTipsVisible && hasKeyReady) {
          const isLeafAfterUnlock = Boolean(
            (typeof kr.isLeafDevice === "function" && kr.isLeafDevice()) ||
            (typeof kr.hasUserPrivateKey === "function" && kr.hasUserPrivateKey() && typeof kr.hasUserPsk === "function" && !kr.hasUserPsk())
          );
          const uAfter = (typeof state === "object" && state && state.authUser) || {};
          const needsPasswordSave = Boolean(!uAfter.hasPasswordAccount && !isLeafAfterUnlock && !isTvOuter);
          const canSelfPairSecond = Boolean(!isTvOuter && !isLeafAfterUnlock);
          const tipChildren = [
            tpElClient("div", { "class": "tp-k3-header-bar" }, [
              tpElClient("div", { "class": "tp-k3-brand-lockup" }, [
                tpElClient("div", { "class": "tp-k3-crest is-vip", "aria-hidden": "true" }, [buildK3IconSvgClient("vault", 20)]),
                tpElClient("div", { "class": "tp-k3-title-block" }, [
                  tpElClient("div", { "class": "tp-k3-kicker-line" }, [
                    tpElClient("span", { "class": "tp-k3-welcome-badge" }, ["★ Aktiv"]),
                    tpElClient("span", { "class": "tp-k3-kicker-accent is-vip" }, ["Katalog lädt im Hintergrund"])
                  ]),
                  tpElClient("h2", { "class": "tp-k3-title" }, ["Willkommen bei TelePort!"])
                ])
              ])
            ]),
            tpElClient("p", { "class": "tp-k3-subtitle" }, [
              "Stöbern & Merkliste funktionieren sofort ohne Telegram. Zum Abspielen von Videos brauchst du später Telegram (oder einen Haushalts-Host im WLAN)."
            ])
          ];
          if (isIosSafariNonStandaloneClient()) {
            tipChildren.push(
              tpElClient("div", { "class": "tp-k3-inapp-guide", "role": "note" }, [
                tpElClient("div", { "class": "tp-k3-inapp-arrow" }, ["iPhone / iPad-Tipp: Zum Home-Bildschirm"]),
                tpElClient("div", null, ["Tippe in Safari auf Teilen → „Zum Home-Bildschirm“, damit dein Zugang nicht nach 7 Tagen gelöscht wird."])
              ])
            );
          }
          const actionCol = [];
          if (needsPasswordSave) {
            const pwBtn = tpElClient("button", {
              "type": "button",
              "id": "tpK3PostUnlockSavePwBtn",
              "class": "tp-k3-primary-btn is-full"
            }, ["Konto sichern (Username & Passwort)"]);
            pwBtn.addEventListener("click", () => {
              _tpK3OnboardingState.postUnlockTipsVisible = false;
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
              if (typeof state === "object" && state) state.accountSecurityOpen = true;
              if (typeof openAccountModal === "function") openAccountModal();
            });
            actionCol.push(pwBtn);
          }
          if (canSelfPairSecond) {
            const pairBtn = tpElClient("button", {
              "type": "button",
              "id": "tpK3PostUnlockPairSecondBtn",
              "class": needsPasswordSave ? "tp-k3-secondary-btn" : "tp-k3-primary-btn is-full"
            }, ["Zweitgerät / TV selbst koppeln"]);
            pairBtn.addEventListener("click", () => {
              _tpK3OnboardingState.postUnlockTipsVisible = false;
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
              if (typeof openTeleportV1FromAccountModalClient === "function") {
                openTeleportV1FromAccountModalClient("pair_phone");
              }
            });
            actionCol.push(pairBtn);
          }
          const doneBtn = tpElClient("button", {
            "type": "button",
            "id": "tpK3PostUnlockDoneBtn",
            "class": actionCol.length > 0 ? "tp-k3-footer-link" : "tp-k3-primary-btn is-full"
          }, ["Fertig · Katalog ansehen"]);
          doneBtn.addEventListener("click", () => {
            _tpK3OnboardingState.postUnlockTipsVisible = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            if (typeof focusFirstResultCard === "function") {
              setTimeout(() => {
                if (!document.getElementById("tpK3SheetBackdrop") && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                  focusFirstResultCard(false);
                }
              }, 30);
            }
          });
          actionCol.push(doneBtn);
          tipChildren.push(
            tpElClient("div", { "style": "display:flex;flex-direction:column;gap:8px;margin-top:4px" }, actionCol)
          );
          const tipsCard = tpElClient("section", {
            "id": "tpK3PostUnlockTipsCard",
            "class": "tp-k3-onboard-card tp-k3-welcome-card is-sheet",
            "aria-label": "Willkommen bei TelePort"
          }, tipChildren);
          const tipsBackdrop = tpElClient("div", {
            "id": "tpK3SheetBackdrop",
            "class": "tp-k3-sheet-backdrop",
            "role": "dialog",
            "aria-modal": "true",
            "aria-label": "Willkommen bei TelePort"
          }, [tipsCard]);
          tipsBackdrop.addEventListener("click", (ev) => {
            if (ev.target === tipsBackdrop) {
              _tpK3OnboardingState.postUnlockTipsVisible = false;
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
            }
          });
          setTimeout(() => {
            const focusId = needsPasswordSave
              ? "tpK3PostUnlockSavePwBtn"
              : (canSelfPairSecond ? "tpK3PostUnlockPairSecondBtn" : "tpK3PostUnlockDoneBtn");
            const el = document.getElementById(focusId);
            if (!el) return;
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              try { jumpSpatialFocus(el, false); } catch (_fe) {}
            }
            try { el.focus({ preventScroll: true }); } catch (_fe2) {}
          }, 35);
          return tipsBackdrop;
        }
        if (!pendingMagic && hasKeyReady) {
          _tpK3OnboardingState.expanded = false;
          return null;
        }
        if (!pendingMagic && window._tpStatusBannerDismissed) {
          _tpK3OnboardingState.expanded = false;
          return null;
        }

        const isTv = Boolean(
          (document.body && document.body.getAttribute("data-device") === "tv") ||
          (typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient())
        );

        const focusK3SheetInitialTargetClient = (backdropEl) => {
          if (!backdropEl || !backdropEl.isConnected) return;
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            try { invalidateSpatialVisibleFocusablesCache(); } catch (_ic) {}
          }
          const isValidTarget = (el) => Boolean(el && backdropEl.contains(el) && !el.disabled && !el.hidden);
          const pick = (id) => {
            const el = document.getElementById(id);
            return isValidTarget(el) ? el : null;
          };
          const target =
            pick("tpK3TofuConfirmBtn") ||
            pick("tpK3MagicKeepCurrentBtn") ||
            pick("tpK3RefTgLoginBtn") ||
            pick("tpK3MagicStartBtn") ||
            pick("tpK3RefreshTicketBtn") ||
            (isTv
              ? (pick("tpK3PairWithPhoneQrBtn") || pick("tpK3OpenLivePairBtn") || pick("tpK3CodeSubmitBtn") || pick("tpK3CloseSheetBtn"))
              : (pick("tpK3AccessCodeInput") || pick("tpK3PairWithPhoneQrBtn") || pick("tpK3CodeSubmitBtn") || pick("tpK3CloseSheetBtn"))) ||
            backdropEl.querySelector("button:not(:disabled), input:not(:disabled)") ||
            null;
          if (!target) return;
          const autoSpatial = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (autoSpatial && typeof jumpSpatialFocus === "function") {
            try { jumpSpatialFocus(target, false); } catch (_fe) {}
            if (!isTv || target.tagName !== "INPUT") {
              try { target.focus({ preventScroll: true }); } catch (_fe2) {}
            }
          } else if (!isTv) {
            try { target.focus({ preventScroll: true }); } catch (_fe3) {}
          }
        };

        const wrapInFixedSheetBackdrop = (cardEl, canDismissBackdrop) => {
          const backdrop = tpElClient("div", {
            "id": "tpK3SheetBackdrop",
            "class": "tp-k3-sheet-backdrop",
            "role": "dialog",
            "aria-modal": "true",
            "aria-label": pendingMagic ? "VIP-Einladung" : "TelePort freischalten"
          }, [cardEl]);
          if (canDismissBackdrop) {
            backdrop.addEventListener("click", (ev) => {
              if (ev.target === backdrop) {
                handleK3OnboardingBackActionClient();
              }
            });
          }
          setTimeout(() => {
            if (!backdrop.isConnected) return;
            const activeEl = document.activeElement;
            const spatialCur = typeof currentSpatialEl !== "undefined" ? currentSpatialEl : null;
            const hasActiveInside = Boolean(
              (activeEl && activeEl !== document.body && backdrop.contains(activeEl) && !activeEl.disabled) ||
              (spatialCur && backdrop.contains(spatialCur) && !spatialCur.disabled)
            );
            if (!hasActiveInside) {
              focusK3SheetInitialTargetClient(backdrop);
            }
          }, 0);
          return backdrop;
        };

        // 1. Magic-Link / Clubkarte Willkommenskarte (zentriertes Obsidian-Glas-Sheet, verschiebt niemals den Hero-Slider!)
        if (pendingMagic) {
          const inAppInfo = typeof kr.detectInAppBrowser === "function"
            ? kr.detectInAppBrowser()
            : { isDisposableInApp: false, appName: "", guideText: "" };

          const isReferralMagic = pendingMagic.kind === "referral";
          const magicHeader = tpElClient("div", { "class": "tp-k3-header-bar" }, [
            tpElClient("div", { "class": "tp-k3-brand-lockup" }, [
              tpElClient("div", { "class": "tp-k3-crest is-vip", "aria-hidden": "true" }, [
                buildK3IconSvgClient("vault", 20)
              ]),
              tpElClient("div", { "class": "tp-k3-title-block" }, [
                tpElClient("div", { "class": "tp-k3-kicker-line" }, [
                  tpElClient("span", { "class": "tp-k3-welcome-badge" }, [isReferralMagic ? "Bürgschaft" : "★ VIP"]),
                  tpElClient("span", { "class": "tp-k3-kicker-accent is-vip" }, [isReferralMagic ? "Freundes-Einladung" : "Persönliche Einladung"])
                ]),
                tpElClient("h2", { "class": "tp-k3-title" }, [isReferralMagic ? "Ein Freund lädt dich zu TelePort ein" : "Du wurdest als ★ VIP zu TelePort eingeladen"])
              ])
            ])
          ]);

          const cardChildren = [magicHeader];

          if (inAppInfo && inAppInfo.isDisposableInApp) {
            cardChildren.push(
              tpElClient("div", { "class": "tp-k3-inapp-guide", "role": "note" }, [
                tpElClient("div", { "class": "tp-k3-inapp-arrow" }, ["↗ Öffne diesen Link kurz in deinem normalen Browser"]),
                tpElClient("div", null, [
                  inAppInfo.guideText || "Tippe oben auf ⋮ und wähle „In Chrome / Safari öffnen“, damit dein VIP-Zugang dauerhaft gespeichert bleibt."
                ])
              ])
            );
          } else {
            const isGuestSessionNow = Boolean(
              (typeof kr.isGuestSession === "function" && kr.isGuestSession()) ||
              (typeof state === "object" && state && state.authUser && state.authUser.isGuestPass)
            );
            const isAlreadyAuth = Boolean(typeof state === "object" && state && state.isAuthenticated && !isGuestSessionNow);
            const hasPermanentKeyReady = Boolean(hasKeyReady && !isGuestSessionNow);
            const clearMagicAndCloseClient = () => {
              if (typeof kr.clearPendingMagicLink === "function") {
                try { kr.clearPendingMagicLink(); } catch (_cmErr) {}
              }
              _tpK3OnboardingState.magicDeferred = false;
              _tpK3OnboardingState.feedback = "";
              _tpK3OnboardingState.feedbackErrorCode = "";
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
            };
            const hasTgAuthForReferral = Boolean(
              (typeof state === "object" && state && state.authUser && state.authUser.telegramId) ||
              (typeof extractClientTelegramInitData === "function" && extractClientTelegramInitData()) ||
              (typeof kr.hasValidNonBrSessionToken === "function" && kr.hasValidNonBrSessionToken())
            );
            if (hasPermanentKeyReady) {
              cardChildren.push(
                tpElClient("p", { "class": "tp-k3-subtitle" }, [
                  "Auf diesem Gerät ist bereits ein aktiver Film-Schlüssel eingerichtet. Möchtest du dein aktuelles Konto behalten oder es durch diese neue Einladung ersetzen?"
                ])
              );
            } else if (isReferralMagic && !hasTgAuthForReferral) {
              cardChildren.push(
                tpElClient("p", { "class": "tp-k3-subtitle" }, [
                  "Für diese Freundes-Einladung (mit Bürgschaft) ist zuerst deine Anmeldung mit Telegram erforderlich. Nach der Anmeldung kehrst du hierher zurück."
                ])
              );
            } else if (isAlreadyAuth || (isReferralMagic && hasTgAuthForReferral)) {
              cardChildren.push(
                tpElClient("p", { "class": "tp-k3-subtitle" }, [
                  isReferralMagic
                    ? "Du bist mit Telegram angemeldet. Nimm diese Freundes-Einladung an, um dein eigenes Konto auf diesem Gerät freizuschalten."
                    : "Du bist bereits angemeldet. Aktiviere diesen VIP-Zugang jetzt direkt für dein angemeldetes Konto."
                ])
              );
            } else {
              cardChildren.push(
                tpElClient("p", { "class": "tp-k3-subtitle" }, [
                  "Starte sofort ohne Telegram — Stöbern & Sync klappen direkt. Zum Abspielen von Videos brauchst du später Telegram (oder einen Haushalts-Host im WLAN)."
                ])
              );
            }
            const tofuNode = buildK3TofuCompareNodeClient();
            if (tofuNode) {
              cardChildren.push(tofuNode);
            } else if (hasPermanentKeyReady) {
              const keepCurrentBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3MagicKeepCurrentBtn",
                "class": "tp-k3-primary-btn is-full"
              }, ["Aktuelles Konto behalten"]);
              keepCurrentBtn.disabled = Boolean(_tpK3OnboardingState.busy);
              keepCurrentBtn.addEventListener("click", clearMagicAndCloseClient);

              const replaceBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3MagicStartBtn",
                "class": "tp-k3-secondary-btn is-full"
              }, [_tpK3OnboardingState.busy ? "Aktiviere neuen Zugang…" : "Trotzdem einlösen & Konto ersetzen"]);
              replaceBtn.disabled = Boolean(_tpK3OnboardingState.busy);
              replaceBtn.addEventListener("click", () => {
                void runK3MagicLinkStartClient(false);
              });
              cardChildren.push(
                tpElClient("div", { "style": "display:flex;flex-direction:column;gap:8px" }, [
                  keepCurrentBtn,
                  replaceBtn
                ])
              );
            } else if (isReferralMagic && !hasTgAuthForReferral) {
              const tgBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3RefTgLoginBtn",
                "class": "tp-k3-primary-btn is-full"
              }, ["Jetzt mit Telegram anmelden"]);
              tgBtn.addEventListener("click", () => {
                _tpK3OnboardingState.magicDeferred = true;
                if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
                if (typeof state === "object" && state) state.loginModalTab = "telegram";
                if (typeof openAccountModal === "function") openAccountModal();
              });
              const dismissBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3MagicCancelBtn",
                "class": "tp-k3-footer-link"
              }, ["Einladung verwerfen"]);
              dismissBtn.addEventListener("click", clearMagicAndCloseClient);
              cardChildren.push(tgBtn);
              cardChildren.push(
                tpElClient("div", {
                  "class": "tp-k3-sheet-footer",
                  "style": "margin-top:8px;justify-content:center;gap:16px;flex-wrap:wrap"
                }, [dismissBtn])
              );
            } else {
              const primaryLabel = _tpK3OnboardingState.busy
                ? (isReferralMagic ? "Aktiviere dein Konto…" : "Aktiviere dein VIP-Kino…")
                : (isReferralMagic ? "Freundes-Einladung annehmen" : (isAlreadyAuth ? "✨ VIP-Zugang für mein Konto aktivieren" : "Ohne Telegram weiter · VIP starten"));
              const startBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3MagicStartBtn",
                "class": "tp-k3-primary-btn is-full"
              }, [primaryLabel]);
              startBtn.disabled = Boolean(_tpK3OnboardingState.busy);
              startBtn.addEventListener("click", () => {
                void runK3MagicLinkStartClient(false);
              });
              cardChildren.push(startBtn);
              const altRowChildren = [];
              if (isAlreadyAuth) {
                const cancelMagicBtn = tpElClient("button", {
                  "type": "button",
                  "id": "tpK3MagicCancelBtn",
                  "class": "tp-k3-footer-link"
                }, ["Einladung verwerfen"]);
                cancelMagicBtn.addEventListener("click", clearMagicAndCloseClient);
                altRowChildren.push(cancelMagicBtn);
              } else {
                if (!isTv) {
                  const tgStartBtn = tpElClient("button", {
                    "type": "button",
                    "id": "tpK3MagicTgStartBtn",
                    "class": "tp-k3-footer-link"
                  }, ["Mit Telegram starten"]);
                  tgStartBtn.addEventListener("click", () => {
                    _tpK3OnboardingState.magicDeferred = true;
                    if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
                    if (typeof state === "object" && state) state.loginModalTab = "telegram";
                    if (typeof openAccountModal === "function") openAccountModal();
                  });
                  altRowChildren.push(tgStartBtn);
                }
                const haveAccBtn = tpElClient("button", {
                  "type": "button",
                  "id": "tpK3MagicHaveAccountBtn",
                  "class": "tp-k3-footer-link"
                }, ["Ich habe schon ein Konto"]);
                haveAccBtn.addEventListener("click", () => {
                  _tpK3OnboardingState.magicDeferred = true;
                  if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
                  if (typeof state === "object" && state) state.loginModalTab = "password";
                  if (typeof openAccountModal === "function") openAccountModal();
                });
                altRowChildren.push(haveAccBtn);
              }
              cardChildren.push(
                tpElClient("div", {
                  "class": "tp-k3-sheet-footer",
                  "style": "margin-top:8px;justify-content:center;gap:16px;flex-wrap:wrap"
                }, altRowChildren)
              );
            }
            if (_tpK3OnboardingState.feedback) {
              cardChildren.push(
                tpElClient("div", {
                  "class": "tp-k3-feedback " + (_tpK3OnboardingState.feedbackKind === "ok" ? "is-ok" : "is-err"),
                  "role": "status"
                }, [_tpK3OnboardingState.feedback])
              );
              const errActions = _tpK3OnboardingState.feedbackKind === "err"
                ? buildK3ErrorActionsNodeClient(_tpK3OnboardingState.feedbackErrorCode, true)
                : null;
              if (errActions) cardChildren.push(errActions);
            }
          }
          cardChildren.push(
            tpElClient("div", { "class": "tp-k3-tv-hint-bar", "aria-hidden": "true" }, [
              tpElClient("span", null, ["Fernbedienung: Pfeiltasten zum Wählen · OK zum Bestätigen"])
            ])
          );
          const welcomeCard = tpElClient("section", {
            "id": "tpK3VipOnboardingCard",
            "class": "tp-k3-onboard-card tp-k3-welcome-card is-sheet",
            "aria-label": "VIP-Einladung"
          }, cardChildren);
          return wrapInFixedSheetBackdrop(welcomeCard, false);
        }

        // 2. Standard-Ansicht auf der Hauptseite: Ultra-dezente, einzeilige Floating-Glas-Leiste (0px Layout-Shift, Hero-Slider bleibt 100% intakt!)
        const shouldShowSheet = Boolean(
          _tpK3OnboardingState.expanded ||
          _tpK3OnboardingState.liveTicket ||
          _tpK3OnboardingState.tofuCompare
        );

        if (!shouldShowSheet) {
          const openSheet = () => {
            _tpK3OnboardingState.expanded = true;
            if (!_tpK3OnboardingState.activeTab) {
              _tpK3OnboardingState.activeTab = isTv ? "pair" : "code";
            }
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              refreshTeleportStatusAmpelBannerClient();
            }
            setTimeout(() => {
              const firstTarget = isTv
                ? (
                    document.getElementById("tpK3TofuConfirmBtn") ||
                    document.getElementById("tpK3RefreshTicketBtn") ||
                    document.getElementById("tpK3PairWithPhoneQrBtn") ||
                    document.getElementById("tpK3OpenLivePairBtn") ||
                    document.getElementById("tpK3CodeSubmitBtn") ||
                    document.getElementById("tpK3CloseSheetBtn")
                  )
                : (
                    document.getElementById("tpK3TofuConfirmBtn") ||
                    document.getElementById("tpK3RefreshTicketBtn") ||
                    document.getElementById("tpK3AccessCodeInput") ||
                    document.getElementById("tpK3PairWithPhoneQrBtn") ||
                    document.getElementById("tpK3CodeSubmitBtn")
                  );
              if (firstTarget && !firstTarget.disabled) {
                if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                  jumpSpatialFocus(firstTarget, false);
                  if (!isTv || firstTarget.tagName !== "INPUT") {
                    try { firstTarget.focus({ preventScroll: true }); } catch (_fe0) {}
                  }
                } else if (!isTv && firstTarget.tagName === "INPUT") {
                  try { firstTarget.focus({ preventScroll: true }); } catch (_fe) {}
                }
              }
            }, 35);
          };

          const triggerBtn = tpElClient("button", {
            "type": "button",
            "class": "tp-k3-compact-trigger",
            "title": "Film-Schlüssel einrichten oder Gerät koppeln"
          }, [
            tpElClient("span", { "class": "tp-status-dot is-warn", "aria-hidden": "true" }),
            tpElClient("span", { "class": "tp-k3-compact-label" }, ["Film-Schlüssel fehlt"]),
            tpElClient("span", { "class": "tp-k3-compact-hint" }, [isTv ? "· Per 6-stelligem Code verbinden" : "· Code oder TV-Kopplung"])
          ]);
          triggerBtn.addEventListener("click", openSheet);

          const ctaBtn = tpElClient("button", {
            "type": "button",
            "id": "tpK3OpenSheetBtn",
            "class": "tp-k3-compact-cta"
          }, [buildK3IconSvgClient("key", 13), tpElClient("span", null, ["Freischalten"])]);
          ctaBtn.addEventListener("click", openSheet);

          const dismissBtn = tpElClient("button", {
            "type": "button",
            "id": "tpK3DismissBtn",
            "class": "btn close-slate tp-close-btn tp-k3-compact-close",
            "title": "Hinweis vorübergehend ausblenden",
            "aria-label": "Hinweis ausblenden"
          }, [typeof tpCloseIcoNodeClient === "function" ? tpCloseIcoNodeClient() : buildK3IconSvgClient("close", 15)]);
          dismissBtn.addEventListener("click", () => {
            if (typeof dismissTeleportStatusBannerClient === "function") dismissTeleportStatusBannerClient();
          });

          return tpElClient("section", {
            "id": "tpK3VipOnboardingCard",
            "class": "tp-k3-onboard-card is-compact",
            "aria-label": "TelePort Film-Schlüssel einrichten"
          }, [
            triggerBtn,
            tpElClient("div", { "class": "tp-k3-compact-actions" }, [ctaBtn, dismissBtn])
          ]);
        }

        // 3. Aufgeklapptes Tresor-Sheet (zentriertes Obsidian-Glas-Overlay mit 2-Tab-Umschalter — 0% Hero-Slider-Konflikt!)
        const activeTab = _tpK3OnboardingState.liveTicket
          ? "pair"
          : (_tpK3OnboardingState.activeTab || (isTv ? "pair" : "code"));

        const closeSheetBtn = tpElClient("button", {
          "type": "button",
          "id": "tpK3CloseSheetBtn",
          "class": "btn close-slate tp-close-btn",
          "title": "Schließen (Esc)",
          "aria-label": "Schließen"
        }, [typeof tpCloseIcoNodeClient === "function" ? tpCloseIcoNodeClient() : buildK3IconSvgClient("close", 16)]);
        closeSheetBtn.addEventListener("click", () => {
          if (_tpK3OnboardingState.tofuCompare) {
            _tpK3OnboardingState.tofuCompare = null;
            _tpK3OnboardingState.tofuRetryMode = "";
            _tpK3OnboardingState.tofuRetryInput = "";
          }
          if (_tpK3OnboardingState.liveTicket) {
            if (window.TelePortKeyring && typeof window.TelePortKeyring.stopLivePairingPoll === "function") {
              try { window.TelePortKeyring.stopLivePairingPoll(); } catch (_e) {}
            }
            _tpK3OnboardingState.liveTicket = null;
            _tpK3OnboardingState.liveStatusText = "";
          }
          scrubK3OnboardingSecretsClient();
          _tpK3OnboardingState.expanded = false;
          _tpK3OnboardingState.feedback = "";
          _tpK3OnboardingState.feedbackKind = "";
          _tpK3OnboardingState.feedbackErrorCode = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        });

        const headerBar = tpElClient("div", { "class": "tp-k3-header-bar" }, [
          tpElClient("div", { "class": "tp-k3-brand-lockup" }, [
            tpElClient("div", { "class": "tp-k3-crest", "aria-hidden": "true" }, [
              buildK3IconSvgClient("vault", 19)
            ]),
            tpElClient("div", { "class": "tp-k3-title-block" }, [
              tpElClient("div", { "class": "tp-k3-kicker-line" }, [
                tpElClient("span", { "class": "tp-k3-kicker-accent" }, ["Zero-Knowledge Tresor · Lokal verschlüsselt"])
              ]),
              tpElClient("h2", { "class": "tp-k3-title" }, ["Willkommen bei TelePort"])
            ])
          ]),
          closeSheetBtn
        ]);

        const tabCodeBtn = tpElClient("button", {
          "type": "button",
          "role": "tab",
          "aria-selected": activeTab === "code" ? "true" : "false",
          "class": "tp-k3-seg-btn" + (activeTab === "code" ? " is-active" : "")
        }, [buildK3IconSvgClient("key", 14), tpElClient("span", null, ["Zugangscode"])]);
        tabCodeBtn.addEventListener("click", () => {
          _tpK3OnboardingState.activeTab = "code";
          _tpK3OnboardingState.feedback = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        });

        const tabPairBtn = tpElClient("button", {
          "type": "button",
          "role": "tab",
          "aria-selected": activeTab === "pair" ? "true" : "false",
          "class": "tp-k3-seg-btn" + (activeTab === "pair" ? " is-active" : "")
        }, [buildK3IconSvgClient("tv", 14), tpElClient("span", null, [isTv ? "6-Stellen-Code" : "Gerät koppeln"])]);
        tabPairBtn.addEventListener("click", () => {
          scrubK3OnboardingSecretsClient();
          _tpK3OnboardingState.activeTab = "pair";
          _tpK3OnboardingState.feedback = "";
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
        });

        const segTabs = tpElClient("div", {
          "class": "tp-k3-seg",
          "role": "tablist",
          "aria-label": "Freischalt-Methode"
        }, isTv ? [tabPairBtn, tabCodeBtn] : [tabCodeBtn, tabPairBtn]);

        let panelNode = null;
        if (activeTab === "code") {
          const currentDet = detectK3KeyImportFormatClient(_tpK3OnboardingState.codeValue || "");
          const showPassRow = Boolean(_tpK3OnboardingState.needsPassphrase || currentDet.requiresPassphrase);
          const initialSensitive = isK3SensitiveKindClient(currentDet.kind);
          const initialMasked = initialSensitive && !_tpK3OnboardingState.revealSecret;

          const initialChipText = currentDet.label
            ? ("✓ " + currentDet.label)
            : (currentDet.warningLabel ? ("⚠ " + currentDet.warningLabel) : "");
          const detectedChipEl = tpElClient("div", {
            "id": "tpK3DetectedHint",
            "class": "tp-k3-detected-chip" + ((currentDet.requiresPassphrase || (!currentDet.label && currentDet.warningLabel)) ? " is-warn" : ""),
            "role": "status",
            "style": initialChipText ? "" : "display:none"
          }, [initialChipText]);

          const passWrapEl = tpElClient("div", {
            "id": "tpK3RecoveryPassWrap",
            "class": "tp-k3-pass-row",
            "style": showPassRow ? "" : "display:none"
          });
          const passInputEl = tpElClient("input", {
            "id": "tpK3RecoveryPassInput",
            "type": "password",
            "class": "tp-k3-code-input",
            "placeholder": "Backup-Passwort zum Entschlüsseln…",
            "autocomplete": "off",
            "spellcheck": "false",
            "aria-label": "Backup-Passwort"
          });
          passInputEl.value = _tpK3OnboardingState.passphraseValue || "";
          passInputEl.addEventListener("input", () => {
            _tpK3OnboardingState.passphraseValue = passInputEl.value;
          });
          passInputEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              void runK3AccessCodeSubmitClient(inputEl.value, false, passInputEl.value);
            }
          });
          passWrapEl.appendChild(passInputEl);

          const submitBtn = tpElClient("button", {
            "type": "button",
            "class": "tp-k3-primary-btn is-full",
            "id": "tpK3CodeSubmitBtn"
          }, [_tpK3OnboardingState.busy ? (_tpK3OnboardingState.stepStatus || "Importiere…") : getK3SmartSubmitLabelClient(currentDet)]);
          submitBtn.disabled = Boolean(_tpK3OnboardingState.busy);

          const inputEl = tpElClient("input", {
            "id": "tpK3AccessCodeInput",
            "type": initialMasked ? "password" : "text",
            "class": "tp-k3-code-input",
            "placeholder": "★ VIP-Einladungslink, Zugangscode, Clubkarte oder TPR1-…",
            "autocomplete": "off",
            "autocorrect": "off",
            "autocapitalize": "off",
            "spellcheck": "false",
            "aria-label": "VIP-Einladungslink, Zugangscode oder Schlüssel"
          });
          inputEl.value = _tpK3OnboardingState.codeValue || "";

          const eyeBtn = tpElClient("button", {
            "type": "button",
            "id": "tpK3SecretEyeBtn",
            "class": "tp-k3-eye-btn",
            "title": initialMasked ? "Eingabe anzeigen" : "Eingabe verbergen",
            "aria-label": initialMasked ? "Eingabe anzeigen" : "Eingabe verbergen",
            "style": initialSensitive ? "" : "display:none"
          }, [buildK3IconSvgClient(initialMasked ? "eye" : "eye_off", 17)]);

          const syncMaskUi = (det) => {
            const sensitive = isK3SensitiveKindClient(det && det.kind);
            const shouldMask = sensitive && !_tpK3OnboardingState.revealSecret;
            inputEl.type = shouldMask ? "password" : "text";
            eyeBtn.style.display = sensitive ? "inline-flex" : "none";
            eyeBtn.title = shouldMask ? "Eingabe anzeigen" : "Eingabe verbergen";
            eyeBtn.setAttribute("aria-label", eyeBtn.title);
            eyeBtn.replaceChildren(buildK3IconSvgClient(shouldMask ? "eye" : "eye_off", 17));
          };

          eyeBtn.addEventListener("click", () => {
            _tpK3OnboardingState.revealSecret = !_tpK3OnboardingState.revealSecret;
            syncMaskUi(detectK3KeyImportFormatClient(inputEl.value));
          });

          const syncDetectedUi = (rawVal) => {
            const det = detectK3KeyImportFormatClient(rawVal);
            if (det && det.label) {
              detectedChipEl.textContent = "✓ " + det.label;
              detectedChipEl.className = "tp-k3-detected-chip" + (det.requiresPassphrase ? " is-warn" : "");
              detectedChipEl.style.display = "inline-flex";
            } else if (det && det.warningLabel) {
              detectedChipEl.textContent = "⚠ " + det.warningLabel;
              detectedChipEl.className = "tp-k3-detected-chip is-warn";
              detectedChipEl.style.display = "inline-flex";
            } else {
              detectedChipEl.textContent = "";
              detectedChipEl.style.display = "none";
            }
            const wantPass = Boolean(det && det.requiresPassphrase);
            _tpK3OnboardingState.needsPassphrase = wantPass;
            passWrapEl.style.display = wantPass ? "flex" : "none";
            syncMaskUi(det);
            if (!_tpK3OnboardingState.busy) {
              submitBtn.textContent = getK3SmartSubmitLabelClient(det);
            }
            return det;
          };

          const applyImportedTextToK3 = (rawText, autoSubmitIfReady) => {
            const formatted = formatK3AccessCodeInputClient(rawText);
            inputEl.value = formatted;
            _tpK3OnboardingState.codeValue = formatted;
            const det = syncDetectedUi(formatted);
            if (det && det.requiresPassphrase) {
              passInputEl.focus();
              showHudToast("🔐 Backup erkannt — bitte Passwort eingeben");
            } else if (autoSubmitIfReady && det && det.kind && det.kind !== "empty" && det.kind !== "unknown" && det.kind !== "access_code_16") {
              showHudToast("✓ " + det.label);
              void runK3AccessCodeSubmitClient(formatted, false, passInputEl.value);
            } else {
              inputEl.focus();
              showHudToast(det && det.label ? ("✓ " + det.label) : "Code eingefügt ✓");
            }
          };

          inputEl.addEventListener("input", () => {
            const formatted = formatK3AccessCodeInputClient(inputEl.value);
            if (formatted !== inputEl.value) {
              inputEl.value = formatted;
            }
            _tpK3OnboardingState.codeValue = inputEl.value;
            syncDetectedUi(inputEl.value);
          });
          inputEl.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              void runK3AccessCodeSubmitClient(inputEl.value, false, passInputEl.value);
            }
          });
          submitBtn.addEventListener("click", () => {
            void runK3AccessCodeSubmitClient(inputEl.value, false, passInputEl.value);
          });

          const pasteBtn = tpElClient("button", {
            "type": "button",
            "class": "tp-k3-secondary-btn",
            "id": "tpK3PasteCodeBtn"
          }, ["Einfügen"]);
          pasteBtn.addEventListener("click", async () => {
            try {
              if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
                const txt = await navigator.clipboard.readText();
                if (txt && String(txt).trim()) {
                  applyImportedTextToK3(txt, true);
                  return;
                }
              }
            } catch (_clipErr) {}
            inputEl.focus();
            showHudToast("Tipp: Halte das Eingabefeld kurz gedrückt und wähle „Einfügen“.");
          });

          const fileInputEl = tpElClient("input", {
            "id": "tpK3KeyFileInput",
            "type": "file",
            "accept": ".key,.txt,.json,.env,text/plain,application/json",
            "style": "display:none",
            "aria-hidden": "true"
          });
          const handleK3LocalFile = async (file) => {
            const res = await readKeyImportFileClient(file);
            if (!res.ok) {
              _tpK3OnboardingState.feedback = res.error || "Datei konnte nicht importiert werden.";
              _tpK3OnboardingState.feedbackKind = "err";
              showHudToast("⚠️ " + _tpK3OnboardingState.feedback);
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
              return;
            }
            applyImportedTextToK3(res.text, true);
          };
          fileInputEl.addEventListener("change", () => {
            const f = fileInputEl.files && fileInputEl.files[0];
            fileInputEl.value = "";
            if (f) void handleK3LocalFile(f);
          });

          const fileBtn = tpElClient("button", {
            "type": "button",
            "class": "tp-k3-secondary-btn",
            "id": "tpK3ImportFileBtn",
            "title": "Schlüssel-Datei (.key, .txt, .json) lokal im Browser einlesen"
          }, [buildK3IconSvgClient("file", 14), tpElClient("span", null, ["Datei"])]);
          fileBtn.addEventListener("click", () => {
            fileInputEl.click();
          });

          const tgAppK3 = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
          const toolbarChildren = [pasteBtn, fileBtn];
          if (tgAppK3 && typeof tgAppK3.showScanQrPopup === "function") {
            const qrBtn = tpElClient("button", {
              "type": "button",
              "class": "tp-k3-secondary-btn",
              "id": "tpK3ScanQrBtn",
              "title": "QR-Code scannen"
            }, ["QR"]);
            qrBtn.addEventListener("click", () => {
              tgAppK3.showScanQrPopup({ text: "Scanne deinen TelePort QR-Code" }, (scannedText) => {
                if (scannedText && String(scannedText).trim()) {
                  try { tgAppK3.closeScanQrPopup(); } catch (_qe) {}
                  applyImportedTextToK3(scannedText, true);
                  return true;
                }
                return false;
              });
            });
            toolbarChildren.push(qrBtn);
          }

          const inputWrapEl = tpElClient("div", { "class": "tp-k3-input-wrap" }, [inputEl, eyeBtn]);
          const panelChildren = [
            tpElClient("p", { "class": "tp-k3-path-desc" }, [
              "Füge deinen ★ VIP-Einladungslink, Zugangscode, deine Clubkarte oder dein TPR1-Backup ein — oder ziehe eine Schlüssel-Datei direkt hierher."
            ]),
            tpElClient("div", { "class": "tp-k3-code-row" }, [inputWrapEl]),
            tpElClient("div", { "class": "tp-k3-toolbar-row" }, toolbarChildren),
            fileInputEl,
            detectedChipEl,
            passWrapEl
          ];
          if (_tpK3OnboardingState.stepStatus) {
            panelChildren.push(
              tpElClient("div", { "class": "tp-k3-step-status", "role": "status" }, [_tpK3OnboardingState.stepStatus])
            );
          }
          panelChildren.push(
            submitBtn,
            tpElClient("div", { "class": "tp-k3-drop-hint" }, [
              "🔒 100 % lokal im Gerät — geheime Schlüssel werden automatisch ausgeblendet und nie an den Server gesendet."
            ])
          );

          panelNode = tpElClient("div", { "class": "tp-k3-panel tp-key-dropzone" }, panelChildren);
          panelNode.addEventListener("dragover", (ev) => {
            ev.preventDefault();
            panelNode.classList.add("is-dragover");
          });
          panelNode.addEventListener("dragleave", () => {
            panelNode.classList.remove("is-dragover");
          });
          panelNode.addEventListener("drop", (ev) => {
            ev.preventDefault();
            panelNode.classList.remove("is-dragover");
            const dt = ev.dataTransfer;
            if (!dt) return;
            if (dt.files && dt.files[0]) {
              void handleK3LocalFile(dt.files[0]);
              return;
            }
            const droppedText = dt.getData && dt.getData("text/plain");
            if (droppedText && String(droppedText).trim()) {
              applyImportedTextToK3(droppedText, false);
            }
          });
        } else {
          const pairChildren = [
            tpElClient("p", { "class": "tp-k3-path-desc" }, [
              "Bereits auf Android oder einem anderen Gerät angemeldet? Kopple diesen PC/TV per QR-Code — Katalog, Weiterschauen & Merkliste werden automatisch synchronisiert."
            ])
          ];
          if (_tpK3OnboardingState.liveTicket) {
            const ticket = _tpK3OnboardingState.liveTicket;
            const sasStrip = buildK3Sas3StripNodeClient(ticket.sas3);
            const liveBoxChildren = [buildK3SegmentedDigitsNodeClient(ticket.ticket_code)];
            if (sasStrip) liveBoxChildren.push(sasStrip);
            liveBoxChildren.push(
              tpElClient("div", { "class": "tp-k3-live-status" }, [
                _tpK3OnboardingState.liveStatusText || "Warte auf Bestätigung…"
              ])
            );
            const refreshTicketBtn = tpElClient("button", {
              "type": "button",
              "id": "tpK3RefreshTicketBtn",
              "class": "tp-k3-secondary-btn"
            }, [ticket.status === "expired" ? "Neuen Code anfordern" : "Code erneuern"]);
            refreshTicketBtn.disabled = Boolean(_tpK3OnboardingState.liveBusy);
            refreshTicketBtn.addEventListener("click", () => {
              void startK3LivePairingClient();
            });
            const cancelLiveBtn = tpElClient("button", {
              "type": "button",
              "id": "tpK3CancelLivePairBtn",
              "class": "tp-k3-secondary-btn"
            }, ["Abbrechen"]);
            cancelLiveBtn.addEventListener("click", () => {
              handleK3OnboardingBackActionClient();
            });
            liveBoxChildren.push(
              tpElClient("div", { "class": "tp-k3-actions-row" }, [refreshTicketBtn, cancelLiveBtn])
            );
            pairChildren.push(tpElClient("div", { "class": "tp-k3-live-box" }, liveBoxChildren));
          } else {
            const pairWithPhoneBtn = tpElClient("button", {
              "type": "button",
              "class": "tp-k3-primary-btn is-full",
              "id": "tpK3PairWithPhoneQrBtn"
            }, [buildK3IconSvgClient("tv", 15), tpElClient("span", null, ["Mit Android / Handy koppeln (QR & Link)"])]);
            pairWithPhoneBtn.addEventListener("click", () => {
              _tpK3OnboardingState.expanded = false;
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
              if (typeof window.openTeleportV1KeyringModalClient === "function") {
                void window.openTeleportV1KeyringModalClient("pair_tv");
              }
            });
            const openLiveBtn = tpElClient("button", {
              "type": "button",
              "class": "tp-k3-secondary-btn is-full",
              "id": "tpK3OpenLivePairBtn"
            }, [_tpK3OnboardingState.liveBusy ? "Erstelle Code…" : "6-stelligen Code anzeigen (Admin / Setup Studio)"]);
            openLiveBtn.disabled = Boolean(_tpK3OnboardingState.liveBusy);
            openLiveBtn.addEventListener("click", () => {
              void startK3LivePairingClient();
            });
            pairChildren.push(pairWithPhoneBtn, openLiveBtn);
          }
          panelNode = tpElClient("div", { "class": "tp-k3-panel" }, pairChildren);
        }

        const keyringLinkBtn = tpElClient("button", {
          "type": "button",
          "id": "tpK3KeyringBtn",
          "class": "tp-k3-footer-link"
        }, [buildK3IconSvgClient("key", 13), tpElClient("span", null, ["Keyring"])]);
        keyringLinkBtn.addEventListener("click", () => {
          _tpK3OnboardingState.expanded = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
          if (typeof openTeleportKeySetupDirectClient === "function") openTeleportKeySetupDirectClient();
        });

        const statusLinkBtn = tpElClient("button", {
          "type": "button",
          "id": "tpK3StatusBtn",
          "class": "tp-k3-footer-link"
        }, [buildK3IconSvgClient("status", 13), tpElClient("span", null, ["Systemstatus"])]);
        statusLinkBtn.addEventListener("click", () => {
          _tpK3OnboardingState.expanded = false;
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
          if (typeof loadSettingsView === "function") loadSettingsView();
        });

        const rootChildren = [headerBar, segTabs, panelNode];

        const tofuNode = buildK3TofuCompareNodeClient();
        if (tofuNode) {
          rootChildren.push(tofuNode);
        }
        if (_tpK3OnboardingState.feedback) {
          rootChildren.push(
            tpElClient("div", {
              "class": "tp-k3-feedback " + (_tpK3OnboardingState.feedbackKind === "ok" ? "is-ok" : "is-err"),
              "role": "status"
            }, [_tpK3OnboardingState.feedback])
          );
          const errActionsSheet = _tpK3OnboardingState.feedbackKind === "err"
            ? buildK3ErrorActionsNodeClient(_tpK3OnboardingState.feedbackErrorCode, false)
            : null;
          if (errActionsSheet) rootChildren.push(errActionsSheet);
        }

        rootChildren.push(
          tpElClient("div", { "class": "tp-k3-sheet-footer" }, [keyringLinkBtn, statusLinkBtn])
        );
        rootChildren.push(
          tpElClient("div", { "class": "tp-k3-tv-hint-bar", "aria-hidden": "true" }, [
            tpElClient("span", null, ["Fernbedienung: Pfeiltasten zum Wählen · OK zum Bestätigen · Zurück zum Schließen"])
          ])
        );

        const sheetCard = tpElClient("section", {
          "id": "tpK3VipOnboardingCard",
          "class": "tp-k3-onboard-card is-sheet",
          "aria-label": "TelePort starten"
        }, rootChildren);

        return wrapInFixedSheetBackdrop(sheetCard, true);
      }

      function mountK3VipOnboardingBannerClient(mountEl, st) {
        if (!mountEl) return false;
        const card = buildK3VipOnboardingCardNodeClient(st);
        if (!card) return false;
        const frag = document.createDocumentFragment();
        const prog = window._tpCatalogSyncProgressState;
        if (prog && prog.active) {
          frag.appendChild(tpBuildSafeFragmentFromTrustedTemplateClient(renderTeleportCatalogSyncProgressHtmlClient(prog)));
        }
        frag.appendChild(card);
        mountEl.replaceChildren(frag);
        return true;
      }
      window.mountK3VipOnboardingBannerClient = mountK3VipOnboardingBannerClient;
      window._tpResetK3MagicDeferredClient = function() {
        if (!_tpK3OnboardingState.magicDeferred) return;
        _tpK3OnboardingState.magicDeferred = false;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      };
      if (typeof window.addEventListener === "function") {
        window.addEventListener("hashchange", function() {
          if (_tpK3OnboardingState.magicDeferred) {
            _tpK3OnboardingState.magicDeferred = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              refreshTeleportStatusAmpelBannerClient();
            }
          }
        });
      }


