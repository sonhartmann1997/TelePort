      async function encryptCustomTgApiHashEnvelopeClient(apiId, apiHash) {
        const resolved = await resolveLocalVaultAesKeyClient();
        if (!resolved || !resolved.key || typeof crypto === "undefined" || !crypto.subtle) return null;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = new TextEncoder().encode(JSON.stringify({
          custom_tg_api_id: apiId,
          custom_tg_api_hash: apiHash
        }));
        const aad = new TextEncoder().encode("tp-v1-custom-tg-api-creds:" + String(apiId));
        const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv, additionalData: aad }, resolved.key, plain);
        const combined = new Uint8Array(12 + cipherBuf.byteLength);
        combined.set(iv, 0);
        combined.set(new Uint8Array(cipherBuf), 12);
        let bin = "";
        for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
        return {
          cipherB64u: btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""),
          keyMode: resolved.keyMode
        };
      }

      async function saveEncryptedCustomTgApiRecordClient(apiId, apiHash, updatedAt, opts) {
        const enc = await encryptCustomTgApiHashEnvelopeClient(apiId, apiHash);
        if (!enc || !enc.cipherB64u) {
          throw new Error("Sichere Verschlüsselung (HTTPS / WebCrypto) erforderlich, um API-Zugangsdaten lokal zu speichern.");
        }
        const cipherB64u = enc.cipherB64u;
        const keyMode = enc.keyMode;
        const isLegacyRecordStillPresent = function() {
          try {
            const curRaw = localStorage.getItem(TP_CUSTOM_TG_API_STORAGE_KEY);
            if (!curRaw) return false;
            const curParsed = JSON.parse(curRaw);
            return Boolean(
              curParsed &&
              typeof curParsed === "object" &&
              curParsed.v !== 2 &&
              typeof curParsed.custom_tg_api_hash === "string" &&
              curParsed.custom_tg_api_hash.trim()
            );
          } catch (_e) {
            return false;
          }
        };
        if (opts && opts.expectedMutationGen !== undefined && _tpCustomTgApiMutationGen !== opts.expectedMutationGen) {
          return false;
        }
        if (opts && opts.onlyIfLegacyUnchanged && !isLegacyRecordStillPresent()) {
          return false;
        }
        const ts = Number(updatedAt || 0) || Date.now();
        const storedInSecureStorage = await tgSecureStorageSetClient(TP_CUSTOM_TG_API_SECURE_STORAGE_KEY, cipherB64u);
        const storedInDeviceStorage = storedInSecureStorage
          ? false
          : await tgDeviceStorageSetClient(TP_CUSTOM_TG_API_SECURE_STORAGE_KEY, cipherB64u);
        if (
          (opts && opts.expectedMutationGen !== undefined && _tpCustomTgApiMutationGen !== opts.expectedMutationGen) ||
          (opts && opts.onlyIfLegacyUnchanged && !isLegacyRecordStillPresent())
        ) {
          return false;
        }
        const record = {
          v: 2,
          has_custom: true,
          custom_tg_api_id: apiId,
          masked_hash: maskTgApiHashClient(apiHash),
          enc_alg: "AES-256-GCM",
          key_mode: keyMode,
          updated_at: ts
        };
        if (storedInSecureStorage) {
          record.secure_storage = true;
          await tgDeviceStorageRemoveClient(TP_CUSTOM_TG_API_SECURE_STORAGE_KEY);
        } else if (storedInDeviceStorage) {
          record.device_storage = true;
        } else {
          record.encrypted_api_hash_b64u = cipherB64u;
        }
        const serializedRec = JSON.stringify(record);
        if (typeof tpSafeLocalStorageSetClient === "function") {
          tpSafeLocalStorageSetClient(TP_CUSTOM_TG_API_STORAGE_KEY, serializedRec, { source: "custom_tg_api" });
        } else {
          try {
            localStorage.setItem(TP_CUSTOM_TG_API_STORAGE_KEY, serializedRec);
          } catch (_lsErr) {}
        }
        await tgDeviceStorageSetClient(TP_CUSTOM_TG_API_STORAGE_KEY, serializedRec);
        if (keyMode === "idb_non_extractable") {
          cleanupLegacyVaultSeedIfSafeClient();
        }
        return true;
      }

      function scheduleLegacyCustomTgApiMigrationClient(apiId, apiHash, updatedAt) {
        if (_tpLegacyCustomTgApiMigrationPromise) return;
        const startGen = _tpCustomTgApiMutationGen;
        _tpLegacyCustomTgApiMigrationPromise = saveEncryptedCustomTgApiRecordClient(apiId, apiHash, updatedAt, {
          onlyIfLegacyUnchanged: true,
          expectedMutationGen: startGen
        })
          .catch(function() {})
          .finally(function() {
            _tpLegacyCustomTgApiMigrationPromise = null;
          });
      }

      function readLocalCustomTgApiCredsClient(skipMigration) {
        try {
          const raw = localStorage.getItem(TP_CUSTOM_TG_API_STORAGE_KEY);
          if (!raw) return null;
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object") return null;

          // 1. Neues verschlüsseltes v2-Format: nur unkritische Metainfo + Ciphertext-Envelope / SecureStorage-/DeviceStorage-Verweis
          const hasEncryptedBacking = Boolean(
            (typeof parsed.encrypted_api_hash_b64u === "string" && parsed.encrypted_api_hash_b64u.trim().length > 16) ||
            parsed.secure_storage === true ||
            parsed.device_storage === true
          );
          const idStr = String(parsed.custom_tg_api_id == null ? "" : parsed.custom_tg_api_id).trim();
          if (parsed.v === 2 && parsed.has_custom === true && hasEncryptedBacking && /^\\d{4,12}$/.test(idStr)) {
            const parsedId = Number.parseInt(idStr, 10);
            if (!Number.isSafeInteger(parsedId) || parsedId <= 0) return null;
            if (Object.prototype.hasOwnProperty.call(parsed, "custom_tg_api_hash")) {
              try {
                const sanitized = Object.assign({}, parsed);
                delete sanitized.custom_tg_api_hash;
                const sanitizedJson = JSON.stringify(sanitized);
                if (typeof tpSafeLocalStorageSetClient === "function") {
                  tpSafeLocalStorageSetClient(TP_CUSTOM_TG_API_STORAGE_KEY, sanitizedJson, { source: "custom_tg_api_sanitize" });
                } else {
                  localStorage.setItem(TP_CUSTOM_TG_API_STORAGE_KEY, sanitizedJson);
                }
              } catch (_e) {}
            }
            return {
              has_custom: true,
              custom_tg_api_id: parsedId,
              masked_hash: String(parsed.masked_hash || "").trim(),
              updated_at: Number(parsed.updated_at || 0) || 0
            };
          }

          // 2. Legacy-Klartext-Eintrag (v1): einmalig beim Lesen automatisch verschlüsseln & Klartextfeld löschen
          const v = validateTgApiCredsClient(parsed && parsed.custom_tg_api_id, parsed && parsed.custom_tg_api_hash);
          if (!v.valid) return null;
          const updatedAt = Number(parsed && parsed.updated_at ? parsed.updated_at : 0) || Date.now();
          if (!skipMigration) {
            scheduleLegacyCustomTgApiMigrationClient(v.parsedId, v.cleanHash, updatedAt);
          }
          return {
            has_custom: true,
            custom_tg_api_id: v.parsedId,
            masked_hash: maskTgApiHashClient(v.cleanHash),
            updated_at: updatedAt
          };
        } catch (_e) {
          return null;
        }
      }

      function getTgApiCredsStatusClient() {
        if (hasNativeTgApiBridgeClient()) {
          try {
            const raw = window.TelePortNative.getTgApiCredentialStatus();
            const parsed = JSON.parse(raw || "{}");
            const source = parsed.source === "custom" || parsed.source === "server" ? parsed.source : "none";
            return {
              is_native: true,
              fetched: true,
              source,
              has_custom: Boolean(parsed.has_custom),
              custom_api_id: parsed.custom_api_id ? Number(parsed.custom_api_id) : null,
              custom_api_hash_masked: String(parsed.custom_api_hash_masked || ""),
              server_configured: Boolean(parsed.server_configured),
              server_api_id: parsed.server_api_id ? Number(parsed.server_api_id) : null,
              effective_api_id: parsed.effective_api_id ? Number(parsed.effective_api_id) : null,
              tdlib_state: String(parsed.tdlib_state || "")
            };
          } catch (_e) {}
        }

        let vaultStatus = null;
        try {
          if (window.TelePortVault && typeof window.TelePortVault.getTgApiCredentialStatus === "function") {
            vaultStatus = window.TelePortVault.getTgApiCredentialStatus();
          }
        } catch (_e) {}

        const localCustom = readLocalCustomTgApiCredsClient(Boolean(vaultStatus && vaultStatus.has_custom));
        const serverState = window._tpServerTgApiConfigState || {};
        const hasCustom = Boolean(
          (vaultStatus && vaultStatus.has_custom) ||
          localCustom
        );
        const customApiId = (vaultStatus && (vaultStatus.custom_tg_api_id || vaultStatus.custom_api_id)) || (localCustom ? localCustom.custom_tg_api_id : null);
        const customHashMasked = String(
          (vaultStatus && vaultStatus.custom_api_hash_masked) ||
          (localCustom && localCustom.masked_hash) ||
          ""
        );
        const serverConfigured = vaultStatus && typeof vaultStatus.server_configured === "boolean" && vaultStatus.server_configured
          ? true
          : Boolean(serverState.tg_api_configured === true);
        const serverApiId = (vaultStatus && vaultStatus.server_api_id) || serverState.server_api_id || null;
        const fetched = Boolean(
          serverState.fetched ||
          (vaultStatus && (vaultStatus.server_loaded === true || vaultStatus.server_configured === true))
        );
        const authRequired = Boolean(!fetched && serverState.auth_required);
        const source = hasCustom ? "custom" : (serverConfigured ? "server" : "none");

        return {
          is_native: false,
          fetched,
          auth_required: authRequired,
          source,
          has_custom: hasCustom,
          custom_api_id: customApiId,
          custom_api_hash_masked: customHashMasked,
          server_configured: serverConfigured,
          server_api_id: serverApiId,
          effective_api_id: hasCustom ? customApiId : (serverConfigured ? serverApiId : null),
          tdlib_state: ""
        };
      }

      function hasTelePortDirectPlayApiKeysClient() {
        try {
          const st = getTgApiCredsStatusClient();
          return Boolean(st && (st.source === "custom" || st.source === "server"));
        } catch (_e) {
          return false;
        }
      }

      function refreshDirectPlayButtonsApiKeyStateClient() {
        const hasKeys = hasTelePortDirectPlayApiKeysClient();
        const btns = document.querySelectorAll('[data-tpv1-direct-play="1"]');
        for (let i = 0; i < btns.length; i++) {
          const btn = btns[i];
          if (!btn || btn.getAttribute("aria-busy") === "true") continue;
          btn.classList.toggle("is-direct-needs-key", !hasKeys);
          const hasUt = btn.getAttribute("data-has-ut") === "1";
          const utSuffix = hasUt ? " + UT" : "";
          btn.setAttribute(
            "title",
            hasKeys
              ? ("Direkt im integrierten TelePort-Player abspielen" + utSuffix)
              : ("Direkt abspielen erfordert Telegram API-Keys (api_id & api_hash) — zum Einrichten antippen")
          );
        }
      }
      window.hasTelePortDirectPlayApiKeysClient = hasTelePortDirectPlayApiKeysClient;
      window.refreshDirectPlayButtonsApiKeyStateClient = refreshDirectPlayButtonsApiKeyStateClient;

      function rerenderMountedTgApiCredsCardsClient() {
        const targets = [
          { id: "tpTgApiCredsMountSettings", ctx: "settings" },
          { id: "tpTgApiCredsMountLogin", ctx: "login" },
          { id: "tpTgApiCredsMountAccount", ctx: "account" }
        ];
        for (const t of targets) {
          const el = document.getElementById(t.id);
          if (el) {
            tpMountSafeTemplateClient(el, renderTgApiCredentialsCardHtmlClient(t.ctx));
          }
        }
        if (typeof refreshAccountStatusDiagnosisMountClient === "function" && document.getElementById("tpAccountDiagMount")) {
          refreshAccountStatusDiagnosisMountClient();
        }
      }
      if (typeof window !== "undefined") {
        window.rerenderMountedTgApiCredsCardsClient = rerenderMountedTgApiCredsCardsClient;
      }

      const TP_VAULT_CONFIG_TTL_MS = 45000;
      let _tpVaultConfigStatusInFlight = null;

      async function refreshServerTgApiConfigStatusClient(force) {
        if (hasNativeTgApiBridgeClient()) {
          rerenderMountedTgApiCredsCardsClient();
          if (typeof rerenderMountedLocalTmdbCardsClient === "function") {
            rerenderMountedLocalTmdbCardsClient();
          }
          if (typeof scheduleAutoPromptLocalTmdbFallbackClient === "function") {
            scheduleAutoPromptLocalTmdbFallbackClient();
          }
          return;
        }
        const st = window._tpServerTgApiConfigState || {};
        const nowMs = Date.now();
        if (
          !force &&
          st.fetched &&
          !st.auth_required &&
          Number(st.fetchedAt || 0) > 0 &&
          (nowMs - Number(st.fetchedAt || 0)) < TP_VAULT_CONFIG_TTL_MS
        ) {
          return st;
        }
        if (_tpVaultConfigStatusInFlight) {
          return _tpVaultConfigStatusInFlight;
        }
        let hasTgInitData = false;
        try {
          hasTgInitData = Boolean(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData);
        } catch (_e) {}
        let hasKeyringToken = false;
        try {
          hasKeyringToken = Boolean(
            window.TelePortKeyring &&
            typeof window.TelePortKeyring.getSessionToken === "function" &&
            String(window.TelePortKeyring.getSessionToken() || "").trim()
          );
        } catch (_e) {}
        let hasLegacySessionToken = false;
        try {
          hasLegacySessionToken = Boolean(String(localStorage.getItem("tma_session_token") || "").trim());
        } catch (_e) {}
        const hasAnyClientAuthSignal = Boolean(
          (typeof state !== "undefined" && state && (state.isAuthenticated || state.hasInitData)) ||
          hasTgInitData ||
          hasKeyringToken ||
          hasLegacySessionToken
        );
        if (!force && !hasAnyClientAuthSignal) {
          st.auth_required = true;
          window._tpServerTgApiConfigState = st;
          return st;
        }
        st.fetching = true;
        window._tpServerTgApiConfigState = st;
        const task = (async () => {
          try {
            let data = null;
            let httpStatus = 0;

            const fetchVaultConfigRaw = async () => {
              let localData = null;
              let localStatus = 0;
              if (hasKeyringToken && window.TelePortKeyring) {
                try {
                  if (
                    typeof window.TelePortKeyring.fetchVaultConfigAndPinTofu === "function" &&
                    typeof window.TelePortKeyring.getLastVaultConfigPayload === "function"
                  ) {
                    await window.TelePortKeyring.fetchVaultConfigAndPinTofu({
                      force: Boolean(force),
                      ttlMs: TP_VAULT_CONFIG_TTL_MS
                    });
                    const sharedPayload = window.TelePortKeyring.getLastVaultConfigPayload();
                    if (sharedPayload && typeof sharedPayload === "object") {
                      localData = sharedPayload;
                      localStatus = 200;
                    }
                  }
                  if (!localData && typeof window.TelePortKeyring.fetchWithKeyringAuth === "function") {
                    const krResp = await window.TelePortKeyring.fetchWithKeyringAuth("/api/tma/vault/config", {
                      method: "GET",
                      headers: { "Accept": "application/json" }
                    });
                    localStatus = krResp ? Number(krResp.status || 0) : 0;
                    if (krResp && krResp.ok) {
                      localData = await krResp.json().catch(() => null);
                    }
                  }
                } catch (_krErr) {}
              }

              const hasDistinctApiFallbackAuth = Boolean(
                (typeof state !== "undefined" && state && (state.isAuthenticated || state.hasInitData)) ||
                hasTgInitData ||
                hasLegacySessionToken
              );
              if (
                !localData &&
                localStatus !== 200 &&
                (localStatus === 0 || hasDistinctApiFallbackAuth) &&
                typeof window.apiFetchJson === "function"
              ) {
                try {
                  const apiData = await window.apiFetchJson(API_BASE + "/vault/config", {
                    method: "GET",
                    headers: { "Accept": "application/json" }
                  });
                  if (apiData && typeof apiData === "object" && apiData.ok !== false) {
                    localData = apiData;
                    localStatus = 200;
                  }
                } catch (apiErr) {
                  localStatus = Number((apiErr && (apiErr.httpStatus || apiErr.status)) || localStatus || 0);
                }
              }

              if (!localData && localStatus === 0 && hasAnyClientAuthSignal) {
                const headers = { "Accept": "application/json" };
                try {
                  const initData = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData;
                  if (initData) headers["X-Telegram-Init-Data"] = String(initData);
                } catch (_e) {}
                const resp = await fetch(API_BASE + "/vault/config", {
                  method: "GET",
                  credentials: "include",
                  headers
                });
                localStatus = resp ? Number(resp.status || 0) : 0;
                if (resp && resp.ok) {
                  localData = await resp.json().catch(() => null);
                }
              }
              return { data: localData, httpStatus: localStatus };
            };

            const resObj = typeof window.tpDedupCachedRequestClient === "function"
              ? await window.tpDedupCachedRequestClient(
                  "GET:/api/tma/vault/config",
                  fetchVaultConfigRaw,
                  { ttlMs: TP_VAULT_CONFIG_TTL_MS, force: Boolean(force), shouldCache: (r) => Boolean(r && r.data && typeof r.data === "object") }
                )
              : await fetchVaultConfigRaw();

            data = resObj ? resObj.data : null;
            httpStatus = resObj ? Number(resObj.httpStatus || 0) : 0;

            if (data && typeof data === "object") {
              window._tpLastWorkerOffline = false;
              const apiIdNum = Number(data.api_id || 0);
              const apiHashStr = String(data.api_hash || "").trim();
              const configured = typeof data.tg_api_configured === "boolean"
                ? data.tg_api_configured
                : Boolean(apiIdNum > 0 && /^[a-fA-F0-9]{32}$/.test(apiHashStr));
              st.tg_api_configured = configured;
              st.server_api_id = configured && apiIdNum > 0 ? apiIdNum : null;
              if (typeof data.admin_ed25519_pubkey === "string" && data.admin_ed25519_pubkey.trim()) {
                st.admin_ed25519_pubkey = data.admin_ed25519_pubkey.trim();
              }
              if (typeof data.r2_snapshot_public_url === "string" && data.r2_snapshot_public_url.trim().startsWith("https://")) {
                let r2UrlClean = data.r2_snapshot_public_url.trim();
                while (r2UrlClean.endsWith("/")) r2UrlClean = r2UrlClean.slice(0, -1);
                st.r2_snapshot_public_url = r2UrlClean;
              } else if (data.r2_snapshot_public_url === null) {
                st.r2_snapshot_public_url = null;
              }
              st.fetched = true;
              st.fetchedAt = Date.now();
              st.auth_required = false;
              if (typeof data.tmdb_configured === "boolean") {
                window._tpServerTmdbConfigState = {
                  fetched: true,
                  tmdb_configured: data.tmdb_configured
                };
              }
            } else if (httpStatus === 401 || httpStatus === 403) {
              window._tpLastWorkerOffline = false;
              st.auth_required = true;
            } else if (httpStatus === 0 || httpStatus >= 502) {
              const isEmbeddedShellOnline = typeof location !== "undefined" && location.hostname === "appassets.androidplatform.net" && typeof navigator !== "undefined" && navigator.onLine !== false;
              if (!(httpStatus === 0 && isEmbeddedShellOnline)) {
                window._tpLastWorkerOffline = true;
              }
            }
          } catch (_e) {
            // Offline / Worker nicht erreichbar
            const isEmbeddedShellOnline = typeof location !== "undefined" && location.hostname === "appassets.androidplatform.net" && typeof navigator !== "undefined" && navigator.onLine !== false;
            if (!isEmbeddedShellOnline) {
              window._tpLastWorkerOffline = true;
            }
          } finally {
            st.fetching = false;
            window._tpServerTgApiConfigState = st;
            rerenderMountedTgApiCredsCardsClient();
            if (typeof rerenderMountedLocalTmdbCardsClient === "function") {
              rerenderMountedLocalTmdbCardsClient();
            }
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
            }
            if (typeof scheduleAutoPromptLocalTmdbFallbackClient === "function") {
              scheduleAutoPromptLocalTmdbFallbackClient();
            }
          }
          return st;
        })();
        _tpVaultConfigStatusInFlight = task;
        try {
          return await task;
        } finally {
          if (_tpVaultConfigStatusInFlight === task) {
            _tpVaultConfigStatusInFlight = null;
          }
        }
      }

      async function clearLocalMtprotoIndexedDbFallbackClient() {
        try { localStorage.removeItem(TP_DELIVERY_BOT_PEER_CACHE_KEY); } catch (_e) {}
        try { localStorage.removeItem(TP_MTPROTO_SESSION_API_ID_KEY); } catch (_e) {}
        if (typeof indexedDB === "undefined" || !indexedDB) return;
        const baseNames = [
          "teleport_mtproto_v1_main",
          "teleport_mtproto_v1_dc1",
          "teleport_mtproto_v1_dc2",
          "teleport_mtproto_v1_dc3",
          "teleport_mtproto_v1_dc4",
          "teleport_mtproto_v1_dc5"
        ];
        await Promise.all(baseNames.map((name) => new Promise((resolve) => {
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve(true);
            req.onerror = () => resolve(false);
            req.onblocked = () => resolve(false);
          } catch (_e) {
            resolve(false);
          }
        })));
      }

      function onTgApiCredsInputClient(contextId) {
        const idInp = document.getElementById("tpTgApiIdInp_" + contextId);
        const hashInp = document.getElementById("tpTgApiHashInp_" + contextId);
        const hintEl = document.getElementById("tpTgApiLiveHint_" + contextId);
        const saveBtn = document.getElementById("tpTgApiSaveBtn_" + contextId);
        if (!idInp || !hashInp) return;
        const v = validateTgApiCredsClient(idInp.value, hashInp.value);
        if (hintEl) {
          if (!v.cleanId && !v.cleanHash) {
            hintEl.style.color = "var(--muted)";
            hintEl.textContent = "API-ID (4–12 Ziffern) und API-Hash (32 Hex-Zeichen) werden ausschließlich lokal auf diesem Gerät gespeichert.";
          } else if (v.valid) {
            hintEl.style.color = "#34d399";
            hintEl.textContent = "✓ Format gültig (API-ID " + v.cleanId + " · API-Hash 32 Hex-Zeichen).";
          } else {
            hintEl.style.color = "#fbbf24";
            hintEl.textContent = "⚠️ " + v.error;
          }
        }
        if (saveBtn) {
          saveBtn.setAttribute("aria-disabled", v.valid ? "false" : "true");
          saveBtn.style.opacity = v.valid ? "" : "0.78";
        }
      }

      let _tpTgApiActionInFlight = false;
      async function saveCustomTgApiCredsClient(contextId) {
        if (_tpTgApiActionInFlight) return;
        const idInp = document.getElementById("tpTgApiIdInp_" + contextId);
        const hashInp = document.getElementById("tpTgApiHashInp_" + contextId);
        const fbEl = document.getElementById("tpTgApiFeedback_" + contextId);
        const saveBtn = document.getElementById("tpTgApiSaveBtn_" + contextId);
        if (!idInp || !hashInp) return;

        const v = validateTgApiCredsClient(idInp.value, hashInp.value);
        idInp.value = v.cleanId;
        hashInp.value = v.cleanHash;
        if (!v.valid) {
          if (fbEl) {
            fbEl.style.color = "#f87171";
            fbEl.textContent = "⚠️ " + v.error;
          }
          return;
        }

        _tpTgApiActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(saveBtn, true, "Wird gespeichert…");
        } else if (saveBtn) {
          saveBtn.disabled = true;
        }
        if (fbEl) {
          fbEl.style.color = "#fbbf24";
          fbEl.textContent = "Speichere eigene API-Daten lokal…";
        }

        try {
          let sessionReset = false;
          if (hasNativeTgApiBridgeClient()) {
            const rawRes = window.TelePortNative.setCustomTgApiCredentials(v.cleanId, v.cleanHash);
            const parsed = JSON.parse(rawRes || "{}");
            if (!parsed.ok) {
              throw new Error(parsed.error || "Speichern im nativen Keystore fehlgeschlagen.");
            }
            sessionReset = Boolean(parsed.session_reset);
          } else if (window.TelePortVault && typeof window.TelePortVault.setCustomTgApiCredentials === "function") {
            const res = await window.TelePortVault.setCustomTgApiCredentials(v.parsedId, v.cleanHash);
            if (!res || res.ok === false) {
              throw new Error((res && res.error) || "Speichern im Browser-Speicher fehlgeschlagen.");
            }
            sessionReset = Boolean(res.sessionReset);
          } else {
            _tpCustomTgApiMutationGen++;
            const prevLocal = readLocalCustomTgApiCredsClient(true);
            const prevServerId = (window._tpServerTgApiConfigState && window._tpServerTgApiConfigState.tg_api_configured)
              ? Number(window._tpServerTgApiConfigState.server_api_id || 0)
              : 0;
            const prevSessionApiId = Number(localStorage.getItem(TP_MTPROTO_SESSION_API_ID_KEY) || 0);
            const prevEffective = (prevLocal ? prevLocal.custom_tg_api_id : prevServerId) || prevSessionApiId || 0;
            await saveEncryptedCustomTgApiRecordClient(v.parsedId, v.cleanHash, Date.now());
            if (prevEffective > 0 && prevEffective !== v.parsedId) {
              await clearLocalMtprotoIndexedDbFallbackClient();
              sessionReset = true;
            }
          }

          showHudToast(
            sessionReset
              ? "✅ Eigene Telegram API-Daten gespeichert. Bestehende Sitzung wurde zurückgesetzt – bitte neu bei Telegram anmelden."
              : "✅ Eigene Telegram API-Daten lokal gespeichert."
          );
          rerenderMountedTgApiCredsCardsClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        } catch (err) {
          if (fbEl) {
            fbEl.style.color = "#f87171";
            fbEl.textContent = "❌ " + (err && err.message ? err.message : "Fehler beim Speichern.");
          }
        } finally {
          _tpTgApiActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(saveBtn, false);
          } else if (saveBtn && saveBtn.isConnected) {
            saveBtn.disabled = false;
          }
        }
      }

      async function clearCustomTgApiCredsClient(contextId, btnEl) {
        if (_tpTgApiActionInFlight) return;
        const fbEl = document.getElementById("tpTgApiFeedback_" + contextId);
        _tpTgApiActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Wird entfernt…");
        } else if (btnEl) {
          btnEl.disabled = true;
        }
        if (fbEl) {
          fbEl.style.color = "#fbbf24";
          fbEl.textContent = "Entferne eigene API-Daten & setze Sitzung sauber zurück…";
        }
        try {
          let sessionReset = false;
          if (hasNativeTgApiBridgeClient()) {
            const rawRes = window.TelePortNative.clearCustomTgApiCredentials();
            const parsed = JSON.parse(rawRes || "{}");
            if (!parsed.ok) {
              throw new Error(parsed.error || "Zurücksetzen im nativen Keystore fehlgeschlagen.");
            }
            sessionReset = Boolean(parsed.session_reset);
          } else if (window.TelePortVault && typeof window.TelePortVault.clearCustomTgApiCredentials === "function") {
            const res = await window.TelePortVault.clearCustomTgApiCredentials();
            if (!res || res.ok === false) {
              throw new Error((res && res.error) || "Zurücksetzen im Browser-Speicher fehlgeschlagen.");
            }
            sessionReset = Boolean(res.sessionReset);
          } else {
            _tpCustomTgApiMutationGen++;
            const prevCustom = readLocalCustomTgApiCredsClient(true);
            localStorage.removeItem(TP_CUSTOM_TG_API_STORAGE_KEY);
            await tgSecureStorageRemoveClient(TP_CUSTOM_TG_API_SECURE_STORAGE_KEY);
            await tgDeviceStorageRemoveClient(TP_CUSTOM_TG_API_SECURE_STORAGE_KEY);
            await tgDeviceStorageRemoveClient(TP_CUSTOM_TG_API_STORAGE_KEY);
            const serverId = (window._tpServerTgApiConfigState && window._tpServerTgApiConfigState.server_api_id) || 0;
            if (prevCustom && prevCustom.custom_tg_api_id !== serverId) {
              await clearLocalMtprotoIndexedDbFallbackClient();
              sessionReset = true;
            }
          }

          showHudToast(
            sessionReset
              ? "🔄 Eigene Telegram API-Daten entfernt. Bestehende Sitzung wurde zurückgesetzt – bitte neu bei Telegram anmelden."
              : "🔄 Eigene Telegram API-Daten entfernt."
          );
          rerenderMountedTgApiCredsCardsClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
        } catch (err) {
          if (fbEl) {
            fbEl.style.color = "#f87171";
            fbEl.textContent = "❌ " + (err && err.message ? err.message : "Fehler beim Zurücksetzen.");
          }
        } finally {
          _tpTgApiActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          } else if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
          }
        }
      }

      function renderTgApiCredentialsCardHtmlClient(contextId) {
        const ctx = esc(String(contextId || "settings"));
        const st = getTgApiCredsStatusClient();
        const isMissingBoth = Boolean(st.fetched && st.source === "none");
        const isCustom = st.source === "custom";
        const isServer = st.source === "server";

        if (ctx === "login" && !isCustom) {
          return "";
        }

        const badgeHtml = isCustom
          ? '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(52,211,153,0.4)">Eigene API-ID: ' + esc(String(st.custom_api_id || "")) + '</span>'
          : isServer
            ? '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.38)">Server-API aktiv' + (st.server_api_id ? (' (#' + esc(String(st.server_api_id)) + ')') : '') + '</span>'
            : isMissingBoth
              ? '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.14);color:#7dd3fc;border:1px solid rgba(56,189,248,0.3)">Erst beim 1. Stream nötig</span>'
              : '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(148,163,184,0.16);color:var(--muted)">Optional</span>';

        const guideHtml =
          '<div class="tp-overlay-guide" style="margin-bottom:9px">' +
            '<div style="font-weight:700;color:var(--text);margin-bottom:3px">In 3 einfachen Schritten zu deiner persönlichen Telegram Client-API:</div>' +
            '<div>1. Öffne <a href="https://my.telegram.org" target="_blank" rel="noopener noreferrer" onclick="event.preventDefault();openExternalUrlSafe(\\'https://my.telegram.org\\')">https://my.telegram.org</a> und melde dich mit deiner Telefonnummer an.</div>' +
            '<div>2. Tippe auf <b>API development tools</b> und erstelle bei Bedarf eine App (Name &amp; Plattform beliebig).</div>' +
            '<div>3. Kopiere <b>App api_id</b> (4–12 Ziffern) und <b>App api_hash</b> (32 Hex-Zeichen) hier hinein.</div>' +
          '</div>';

        const privacyNoticeHtml =
          '<div style="font-size:11.5px;color:#7dd3fc;line-height:1.45;margin-bottom:8px;padding:7px 9px;border-radius:8px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.22)">' +
            '🔒 Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert' + (st.is_native ? ' (Android Hardware-Keystore)' : '') + ' und niemals an den Server gesendet.' +
          '</div>';

        const formHtml =
          guideHtml +
          privacyNoticeHtml +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<div>' +
              '<div style="font-size:11px;color:var(--muted);margin-bottom:3px">Telegram API-ID (4–12 Ziffern):</div>' +
              '<input id="tpTgApiIdInp_' + ctx + '" class="tma-input" inputmode="numeric" autocomplete="off" spellcheck="false" value="' + esc(isCustom && st.custom_api_id ? String(st.custom_api_id) : '') + '" placeholder="z. B. 12345678" oninput="onTgApiCredsInputClient(\\'' + ctx + '\\')" onchange="onTgApiCredsInputClient(\\'' + ctx + '\\')" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const h=document.getElementById(\\'tpTgApiHashInp_' + ctx + '\\');if(h){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(h,false);h.focus();}}" style="width:100%;padding:8px 10px;font-size:13px" />' +
            '</div>' +
            '<div>' +
              '<div style="font-size:11px;color:var(--muted);margin-bottom:3px">Telegram API-Hash (32 Zeichen Hex):</div>' +
              '<div style="display:flex;gap:6px;align-items:center">' +
                '<input id="tpTgApiHashInp_' + ctx + '" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="' + (isCustom && st.custom_api_hash_masked ? ('Gespeichert: ' + esc(st.custom_api_hash_masked)) : '32-stelliger Hex-Hash') + '" oninput="onTgApiCredsInputClient(\\'' + ctx + '\\')" onchange="onTgApiCredsInputClient(\\'' + ctx + '\\')" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();saveCustomTgApiCredsClient(\\'' + ctx + '\\');}" style="flex:1;padding:8px 10px;font-size:13px;font-family:monospace" />' +
                '<button type="button" class="btn" aria-pressed="false" aria-label="API-Hash ein-/ausblenden" style="padding:8px 10px" onclick="togglePasswordVisibilityClient(\\'tpTgApiHashInp_' + ctx + '\\',this)" title="API-Hash ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
              '</div>' +
            '</div>' +
            '<div id="tpTgApiLiveHint_' + ctx + '" style="font-size:11px;color:var(--muted)">Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert.</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              '<button id="tpTgApiSaveBtn_' + ctx + '" type="button" class="btn green ui-inline" aria-disabled="true" style="opacity:0.78" onclick="saveCustomTgApiCredsClient(\\'' + ctx + '\\')">' + uiIcoClient("save", "ui-ico-xs") + '<span>Lokal verschlüsselt speichern</span></button>' +
              (isCustom ? '<button type="button" class="btn danger ui-inline" onclick="clearCustomTgApiCredsClient(\\'' + ctx + '\\', this)">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Entfernen / zurücksetzen</span></button>' : '') +
            '</div>' +
          '</div>';

        const borderColor = isCustom
          ? 'rgba(52,211,153,0.40)'
          : 'rgba(148,163,184,0.24)';

        return '<div class="panel-box" style="border-color:' + borderColor + '">' +
          '<div class="section-title" style="margin-bottom:6px">' +
            '<span class="ui-inline">' + uiIcoClient("key", "ui-ico-sm") + '<span>Telegram Client-API (Direkt-Wiedergabe)</span></span>' +
            badgeHtml +
          '</div>' +
          (isCustom ? (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<span style="font-size:12px;color:var(--muted)">Eigene Client-API lokal verschlüsselt gespeichert' + (st.custom_api_hash_masked ? (' · Hash: <code>' + esc(st.custom_api_hash_masked) + '</code>') : '') + '.</span>' +
              '<button type="button" class="btn danger ui-inline" style="padding:5px 10px;font-size:11.5px" onclick="clearCustomTgApiCredsClient(\\'' + ctx + '\\', this)">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Zurücksetzen</span></button>' +
            '</div>'
          ) : isServer ? (
            '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Die Telegram-Konfiguration des Servers ist aktiv. Du brauchst hier nichts einzurichten – optional kannst du jederzeit eigene Zugangsdaten lokal hinterlegen.</div>'
          ) : isMissingBoth ? (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">' +
              '<span style="font-size:12px;color:var(--muted);line-height:1.45;flex:1;min-width:200px">Wird erst beim ersten Direkt-Stream benötigt. Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert.</span>' +
              '<button type="button" class="btn blue ui-inline" style="padding:6px 11px;font-size:12px" onclick="openTgApiSetupWizardClient({reason:\\'settings\\'})">' + uiIcoClient("key", "ui-ico-xs") + '<span>3-Schritt-Assistent öffnen</span></button>' +
            '</div>'
          ) : (
            '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Wird bei Bedarf automatisch beim ersten Stream eingerichtet. Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert.</div>'
          )) +
          '<details style="margin-top:4px" ontoggle="if(typeof invalidateSpatialVisibleFocusablesCache===\\'function\\')invalidateSpatialVisibleFocusablesCache()">' +
            '<summary style="cursor:pointer;font-size:12px;font-weight:700;color:#38bdf8;user-select:none;padding:4px 0">' +
              (isCustom ? 'Eigene Telegram Client-API bearbeiten' : 'Manuell direkt eingeben') +
            '</summary>' +
            '<div style="margin-top:8px">' + formHtml + '</div>' +
          '</details>' +
          '<div id="tpTgApiFeedback_' + ctx + '" style="font-size:12px;margin-top:6px"></div>' +
        '</div>';
      }

      let _tpTgApiWizardActiveCleanup = null;

      function openTgApiSetupWizardClient(opts) {
        return new Promise((resolve) => {
          if (typeof document === "undefined" || !document.body) {
            resolve(false);
            return;
          }
          if (_tpTgApiWizardActiveCleanup) {
            try { _tpTgApiWizardActiveCleanup(); } catch (_e) {}
          }
          const existingOverlay = document.getElementById("tpEmergencyVaultConfigOverlay");
          if (existingOverlay && existingOverlay.parentNode) {
            existingOverlay.parentNode.removeChild(existingOverlay);
          }

          const reason = String((opts && opts.reason) || "stream_start");
          const isStreamStart = reason === "stream_start";
          const st = getTgApiCredsStatusClient();
          const curFocus = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected)
            ? currentSpatialEl
            : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);

          let currentStep = 1;
          let finished = false;

          const overlay = tpElClient("div", {
            id: "tpEmergencyVaultConfigOverlay",
            className: "tp-overlay-backdrop",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": "Direkt-Wiedergabe einrichten (3 Schritte)",
            style: "z-index:100460"
          });

          const finish = (savedOk) => {
            if (finished) return;
            finished = true;
            window.removeEventListener("keydown", onEsc, true);
            if (_tpTgApiWizardActiveCleanup === cancelWizard) {
              _tpTgApiWizardActiveCleanup = null;
            }
            if (hashInp) hashInp.value = "";
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
            const allowRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
            if (allowRestore && curFocus && curFocus.isConnected && typeof jumpSpatialFocus === "function") {
              setTimeout(() => {
                if (shouldUseAutoSpatialFocusClient() && curFocus.isConnected) {
                  jumpSpatialFocus(curFocus, false);
                }
              }, 25);
            }
            resolve(Boolean(savedOk));
          };
          const cancelWizard = () => finish(false);
          _tpTgApiWizardActiveCleanup = cancelWizard;

          const onEsc = (ev) => {
            if (ev && ev.key === "Escape") {
              ev.preventDefault();
              ev.stopPropagation();
              finish(false);
            }
          };
          window.addEventListener("keydown", onEsc, true);
          overlay.addEventListener("click", (ev) => {
            if (ev.target === overlay) finish(false);
          });

          const titleWrap = tpElClient("div", { className: "tp-overlay-title ui-inline" }, [
            tpUiIcoNodeClient("key", "ui-ico-sm"),
            tpElClient("span", { text: "Direkt-Wiedergabe einmalig einrichten" })
          ]);
          const closeBtn = tpElClient("button", {
            type: "button",
            id: "tpEmergCloseBtn",
            className: "btn close-slate tp-close-btn",
            title: "Schließen (Esc)",
            "aria-label": "Schließen",
            onClick: () => finish(false)
          }, [tpCloseIcoNodeClient()]);

          const headerEl = tpElClient("div", { className: "tp-overlay-header" }, [titleWrap, closeBtn]);

          const privacyBanner = tpElClient("div", {
            style: "display:flex;align-items:flex-start;gap:8px;padding:9px 11px;border-radius:10px;background:rgba(56,189,248,0.09);border:1px solid rgba(56,189,248,0.26);font-size:12px;color:var(--text);line-height:1.45;margin-bottom:12px"
          }, [
            tpUiIcoNodeClient("shield", "ui-ico-sm"),
            tpElClient("div", undefined, [
              tpElClient("strong", { text: "Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert. " }),
              "Deine Telegram Client-API verlässt niemals dieses Gerät und wird nicht an den Server übertragen."
            ])
          ]);

          const stepTabs = [];
          const stepTabLabels = [
            "1. Portal öffnen",
            "2. Schlüssel erstellen",
            "3. Lokal speichern"
          ];
          const stepperRow = tpElClient("div", {
            style: "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:12px"
          });

          const stepPanels = [];

          // Schritt 1
          const step1Panel = tpElClient("div", {
            style: "padding:12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(148,163,184,0.2);margin-bottom:12px"
          }, [
            tpElClient("div", { style: "font-size:13.5px;font-weight:800;color:var(--text);margin-bottom:6px", text: "Schritt 1 von 3 · Bei Telegram anmelden" }),
            tpElClient("p", {
              style: "font-size:12.5px;color:var(--muted);line-height:1.5;margin:0 0 10px 0",
              text: isStreamStart
                ? "Auf diesem Server sind keine Telegram API-Daten hinterlegt. Für die direkte Wiedergabe holst du dir einmalig deinen kostenlosen persönlichen Zugang direkt bei Telegram:"
                : "Öffne das offizielle Telegram-Entwicklerportal und melde dich dort kurz mit deiner Telefonnummer an:"
            }),
            tpElClient("div", { style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center" }, [
              tpElClient("a", {
                href: "https://my.telegram.org",
                target: "_blank",
                rel: "noopener noreferrer",
                className: "btn blue ui-inline",
                style: "text-decoration:none",
                onClick: (ev) => {
                  if (typeof openExternalUrlSafe === "function") {
                    ev.preventDefault();
                    openExternalUrlSafe("https://my.telegram.org");
                  }
                }
              }, [tpUiIcoNodeClient("globe", "ui-ico-xs"), tpElClient("span", { text: "my.telegram.org öffnen ↗" })]),
              tpElClient("button", {
                type: "button",
                className: "btn",
                text: "Ich habe meine Daten schon →",
                onClick: () => goToStep(3)
              })
            ])
          ]);

          // Schritt 2
          const step2Panel = tpElClient("div", {
            style: "display:none;padding:12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(148,163,184,0.2);margin-bottom:12px"
          }, [
            tpElClient("div", { style: "font-size:13.5px;font-weight:800;color:var(--text);margin-bottom:6px", text: "Schritt 2 von 3 · API-ID & API-Hash kopieren" }),
            tpElClient("div", { style: "display:flex;flex-direction:column;gap:7px;font-size:12.5px;color:var(--muted);line-height:1.5" }, [
              tpElClient("div", undefined, [
                "• Tippe auf my.telegram.org auf ",
                tpElClient("strong", { style: "color:var(--text)", text: "API development tools" }),
                "."
              ]),
              tpElClient("div", undefined, [
                "• Falls noch keine App existiert, vergib einen beliebigen Namen (z. B. ",
                tpElClient("strong", { style: "color:var(--text)", text: "TelePort" }),
                ") und wähle Plattform ",
                tpElClient("strong", { style: "color:var(--text)", text: "Web" }),
                "."
              ]),
              tpElClient("div", undefined, [
                "• Kopiere dir deine persönliche ",
                tpElClient("strong", { style: "color:var(--text)", text: "App api_id" }),
                " (nur Ziffern) und den ",
                tpElClient("strong", { style: "color:var(--text)", text: "App api_hash" }),
                " (32 Zeichen)."
              ])
            ])
          ]);

          // Schritt 3
          const idInp = tpElClient("input", {
            id: "tpEmergApiIdInp",
            className: "tma-input",
            type: "text",
            inputmode: "numeric",
            autocomplete: "off",
            spellcheck: "false",
            placeholder: "z. B. 12345678",
            style: "width:100%;box-sizing:border-box;padding:9px 11px;font-size:13.5px"
          });
          if (st.has_custom && st.custom_api_id) {
            idInp.value = String(st.custom_api_id);
          }

          const hashInp = tpElClient("input", {
            id: "tpEmergApiHashInp",
            className: "tma-input",
            type: "password",
            autocomplete: "off",
            spellcheck: "false",
            placeholder: st.has_custom && st.custom_api_hash_masked
              ? ("Gespeichert: " + st.custom_api_hash_masked + " (neu eingeben zum Ändern)")
              : "32-stelliger Hex-Hash (a–f, 0–9)",
            style: "flex:1;padding:9px 11px;font-size:13.5px;font-family:monospace"
          });
          hashInp.value = "";

          const hashToggleBtn = tpElClient("button", {
            type: "button",
            className: "btn",
            "aria-pressed": "false",
            "aria-label": "API-Hash ein- oder ausblenden",
            title: "API-Hash ein-/ausblenden",
            style: "padding:9px 11px",
            onClick: () => {
              const isPwd = hashInp.type === "password";
              hashInp.type = isPwd ? "text" : "password";
              hashToggleBtn.setAttribute("aria-pressed", isPwd ? "true" : "false");
            }
          }, [tpUiIcoNodeClient("eye", "ui-ico-sm")]);

          const valMsgEl = tpElClient("div", {
            id: "tpEmergValidationMsg",
            style: "font-size:11.5px;color:var(--muted);min-height:18px;margin-top:4px",
            text: "Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert."
          });

          const step3Panel = tpElClient("div", {
            style: "display:none;padding:12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(148,163,184,0.2);margin-bottom:12px"
          }, [
            tpElClient("div", { style: "font-size:13.5px;font-weight:800;color:var(--text);margin-bottom:8px", text: "Schritt 3 von 3 · Lokal verschlüsselt speichern" }),
            tpElClient("div", { style: "display:flex;flex-direction:column;gap:8px" }, [
              tpElClient("label", { className: "tp-overlay-label", for: "tpEmergApiIdInp", text: "App api_id (4–12 Ziffern):" }),
              idInp,
              tpElClient("label", { className: "tp-overlay-label", for: "tpEmergApiHashInp", text: "App api_hash (32 Hex-Zeichen):" }),
              tpElClient("div", { style: "display:flex;gap:6px;align-items:center" }, [hashInp, hashToggleBtn]),
              valMsgEl
            ])
          ]);

          stepPanels.push(step1Panel, step2Panel, step3Panel);

          const backStepBtn = tpElClient("button", {
            type: "button",
            className: "btn",
            text: "← Zurück",
            style: "display:none",
            onClick: () => goToStep(Math.max(1, currentStep - 1))
          });
          const cancelBtn = tpElClient("button", {
            type: "button",
            id: "tpEmergCancelBtn",
            className: "btn",
            text: "Später",
            onClick: () => finish(false)
          });
          const nextStepBtn = tpElClient("button", {
            type: "button",
            className: "btn blue",
            text: "Weiter zu Schritt 2 →",
            onClick: () => goToStep(Math.min(3, currentStep + 1))
          });
          const saveBtn = tpElClient("button", {
            type: "button",
            id: "tpEmergSaveBtn",
            className: "btn green ui-inline",
            style: "display:none;opacity:0.78",
            "aria-disabled": "true"
          }, [
            tpUiIcoNodeClient("save", "ui-ico-xs"),
            tpElClient("span", { text: isStreamStart ? "Lokal speichern & Stream starten" : "Lokal verschlüsselt speichern" })
          ]);

          const updateValidation = () => {
            const v = validateTgApiCredsClient(idInp.value, hashInp.value);
            idInp.style.borderColor = !v.cleanId ? "" : (/^\\d{4,12}$/.test(v.cleanId) ? "#10b981" : "#f59e0b");
            hashInp.style.borderColor = !v.cleanHash ? "" : (/^[a-fA-F0-9]{32}$/.test(v.cleanHash) ? "#10b981" : "#f59e0b");
            saveBtn.setAttribute("aria-disabled", v.valid ? "false" : "true");
            saveBtn.style.opacity = v.valid ? "1" : "0.78";
            if (!v.cleanId && !v.cleanHash) {
              valMsgEl.style.color = "var(--muted)";
              valMsgEl.textContent = "Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert.";
            } else if (v.valid) {
              valMsgEl.style.color = "#34d399";
              valMsgEl.textContent = "✓ Format gültig – bereit zum lokalen verschlüsselten Speichern.";
            } else {
              valMsgEl.style.color = "#fbbf24";
              valMsgEl.textContent = v.error;
            }
            return v;
          };

          idInp.addEventListener("input", updateValidation);
          idInp.addEventListener("change", updateValidation);
          hashInp.addEventListener("input", updateValidation);
          hashInp.addEventListener("change", updateValidation);
          idInp.addEventListener("keydown", (ev) => {
            if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
              ev.preventDefault();
              ev.stopPropagation();
              hashInp.focus();
            }
          });
          hashInp.addEventListener("keydown", (ev) => {
            if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
              ev.preventDefault();
              ev.stopPropagation();
              saveBtn.click();
            }
          });

          saveBtn.addEventListener("click", async () => {
            if (saveBtn.disabled) return;
            const v = updateValidation();
            idInp.value = v.cleanId;
            hashInp.value = v.cleanHash;
            if (!v.valid) return;
            if (typeof tpSetButtonBusyClient === "function") {
              tpSetButtonBusyClient(saveBtn, true, "Wird gespeichert…");
            } else {
              saveBtn.disabled = true;
            }
            valMsgEl.style.color = "#38bdf8";
            valMsgEl.textContent = "Verschlüssele & speichere lokal im Browser…";
            try {
              if (hasNativeTgApiBridgeClient()) {
                const rawRes = window.TelePortNative.setCustomTgApiCredentials(v.cleanId, v.cleanHash);
                const parsed = JSON.parse(rawRes || "{}");
                if (!parsed.ok) throw new Error(parsed.error || "Speichern im Keystore fehlgeschlagen.");
              } else if (window.TelePortVault && typeof window.TelePortVault.setCustomTgApiCredentials === "function") {
                const res = await window.TelePortVault.setCustomTgApiCredentials(v.parsedId, v.cleanHash);
                if (!res || res.ok === false) throw new Error((res && res.error) || "Speichern im Browser fehlgeschlagen.");
              } else {
                _tpCustomTgApiMutationGen++;
                const prevLocal = readLocalCustomTgApiCredsClient(true);
                const prevServerId = (window._tpServerTgApiConfigState && window._tpServerTgApiConfigState.tg_api_configured)
                  ? Number(window._tpServerTgApiConfigState.server_api_id || 0)
                  : 0;
                const prevSessionApiId = Number(localStorage.getItem(TP_MTPROTO_SESSION_API_ID_KEY) || 0);
                const prevEffective = (prevLocal ? prevLocal.custom_tg_api_id : prevServerId) || prevSessionApiId || 0;
                await saveEncryptedCustomTgApiRecordClient(v.parsedId, v.cleanHash, Date.now());
                if (prevEffective > 0 && prevEffective !== v.parsedId) {
                  await clearLocalMtprotoIndexedDbFallbackClient();
                }
              }
              rerenderMountedTgApiCredsCardsClient();
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
              showHudToast("✅ Client-API lokal verschlüsselt gespeichert.");
              finish(true);
            } catch (err) {
              if (typeof tpSetButtonBusyClient === "function") {
                tpSetButtonBusyClient(saveBtn, false);
              } else {
                saveBtn.disabled = false;
              }
              valMsgEl.style.color = "#f87171";
              valMsgEl.textContent = (err && err.message) ? String(err.message) : "Fehler beim lokalen Speichern.";
            }
          });

          const goToStep = (stepNum) => {
            currentStep = Math.max(1, Math.min(3, Number(stepNum) || 1));
            stepPanels.forEach((p, idx) => {
              p.style.display = (idx + 1 === currentStep) ? "block" : "none";
            });
            stepTabs.forEach((btn, idx) => {
              const active = (idx + 1 === currentStep);
              const done = (idx + 1 < currentStep);
              btn.className = "btn" + (active ? " blue" : (done ? " green" : ""));
              btn.setAttribute("aria-current", active ? "step" : "false");
            });
            backStepBtn.style.display = currentStep > 1 ? "" : "none";
            nextStepBtn.style.display = currentStep < 3 ? "" : "none";
            nextStepBtn.textContent = currentStep === 1 ? "Weiter zu Schritt 2 →" : "Weiter zu Schritt 3 →";
            saveBtn.style.display = currentStep === 3 ? "" : "none";
            if (currentStep === 3) {
              updateValidation();
              setTimeout(() => {
                if (idInp.isConnected) {
                  try { idInp.focus({ preventScroll: true }); } catch (_e) {}
                }
              }, 30);
            }
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
          };

          stepTabLabels.forEach((label, idx) => {
            const tabBtn = tpElClient("button", {
              type: "button",
              className: idx === 0 ? "btn blue" : "btn",
              style: "font-size:11.5px;padding:6px 8px;justify-content:center",
              text: label,
              onClick: () => goToStep(idx + 1)
            });
            stepTabs.push(tabBtn);
            stepperRow.appendChild(tabBtn);
          });

          const actionsEl = tpElClient("div", {
            className: "tp-overlay-actions",
            style: "justify-content:space-between;flex-wrap:wrap"
          }, [
            tpElClient("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, [backStepBtn, cancelBtn]),
            tpElClient("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, [nextStepBtn, saveBtn])
          ]);

          const cardEl = tpElClient("div", { className: "tp-overlay-card is-wide" }, [
            headerEl,
            privacyBanner,
            stepperRow,
            step1Panel,
            step2Panel,
            step3Panel,
            actionsEl
          ]);
          overlay.appendChild(cardEl);
          document.body.appendChild(overlay);
          goToStep(1);
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        });
      }
      if (typeof window !== "undefined") {
        window.openTgApiSetupWizardClient = openTgApiSetupWizardClient;
      }

      // =========================================================================
      // LOKALER TMDB-FALLBACK (ENCRYPTED STORAGE, DIREKT-API & AUTO/OPTIONAL PROMPT)
      // =========================================================================
      const TP_CUSTOM_TMDB_API_STORAGE_KEY = "tp_v1_custom_tmdb_api_key_v2";
      const TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY = "tp_v1_custom_tmdb_api_key_enc_v2";
      const TP_LEGACY_ADMIN_TMDB_KEY_STORAGE = "tp_v1_admin_tmdb_api_key";
      const TP_LOCAL_TMDB_OPT_DISMISSED_KEY = "tp_v1_local_tmdb_opt_prompt_dismissed";
      const TP_LOCAL_TMDB_PREFER_DIRECT_KEY = "tp_v1_local_tmdb_prefer_direct";
      const TP_LOCAL_TMDB_SESSION_CACHE_KEY = "tp_v1_local_tmdb_resp_cache_v1";
      const TP_LOCAL_TMDB_AAD = "tp-v1-local-tmdb-api-key:v2";
      let _tpCachedCustomTmdbKeyPlain = "";
      let _tpLocalTmdbDecryptPromise = null;
      let _tpLocalTmdbModalOnSavedCb = null;
      let _tpLocalTmdbModalPrevFocusEl = null;
      let _tpLocalTmdbAutoPromptTimer = null;
      let _tpLocalTmdbSessionSaveTimer = null;
      let _tpLocalTmdbCooldownUntil = 0;
      let _tpWorkerRecoveryLastProbeAt = 0;
      let _tpWorkerRecoveryInFlight = false;
      const _tpLocalTmdbApiRespCache = new Map();
      const _tpLocalTmdbInflightMap = new Map();

      function hydrateLocalTmdbSessionCacheClient() {
        try {
          if (typeof sessionStorage === "undefined") return;
          const raw = sessionStorage.getItem(TP_LOCAL_TMDB_SESSION_CACHE_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return;
          const now = Date.now();
          for (const entry of parsed) {
            if (!Array.isArray(entry) || entry.length < 3) continue;
            const k = String(entry[0] || "");
            const ts = Number(entry[1] || 0);
            const data = entry[2];
            if (!k || !data || typeof data !== "object") continue;
            if (now - ts > 30 * 60 * 1000) continue;
            if (!_tpLocalTmdbApiRespCache.has(k)) {
              _tpLocalTmdbApiRespCache.set(k, { data, ts });
            }
          }
        } catch (_e) {}
      }

      function schedulePersistLocalTmdbSessionCacheClient() {
        if (typeof sessionStorage === "undefined") return;
        if (_tpLocalTmdbSessionSaveTimer) return;
        _tpLocalTmdbSessionSaveTimer = setTimeout(() => {
          _tpLocalTmdbSessionSaveTimer = null;
          try {
            const now = Date.now();
            const entries = [];
            for (const [k, v] of _tpLocalTmdbApiRespCache.entries()) {
              if (!v || !v.data || (now - Number(v.ts || 0)) > 25 * 60 * 1000) continue;
              entries.push([k, Number(v.ts || now), v.data]);
            }
            const maxEntries = (window._tpStorageQuotaState && window._tpStorageQuotaState.degraded) ? 12 : 45;
            const trimmed = entries.slice(-maxEntries);
            let serialized = JSON.stringify(trimmed);
            while (serialized.length > 220000 && trimmed.length > 8) {
              trimmed.shift();
              serialized = JSON.stringify(trimmed);
            }
            if (serialized.length <= 240000) {
              sessionStorage.setItem(TP_LOCAL_TMDB_SESSION_CACHE_KEY, serialized);
            }
          } catch (err) {
            if (typeof tpIsQuotaExceededErrorClient === "function" && tpIsQuotaExceededErrorClient(err)) {
              try { sessionStorage.removeItem(TP_LOCAL_TMDB_SESSION_CACHE_KEY); } catch (_re) {}
              if (typeof tpHandleStorageQuotaExceededClient === "function") {
                tpHandleStorageQuotaExceededClient("tmdb_session_cache", err);
              }
            }
          }
        }, 1200);
      }

      function clearLocalTmdbRespCacheClient() {
        _tpLocalTmdbApiRespCache.clear();
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.removeItem(TP_LOCAL_TMDB_SESSION_CACHE_KEY);
          }
        } catch (_e) {}
      }

      function isLocalTmdbPreferDirectEnabledClient() {
        if (!hasLocalTmdbApiKeyClient()) return false;
        try {
          return localStorage.getItem(TP_LOCAL_TMDB_PREFER_DIRECT_KEY) === "1";
        } catch (_e) {
          return false;
        }
      }

      function setLocalTmdbPreferDirectEnabledClient(enabled) {
        const next = Boolean(enabled) && hasLocalTmdbApiKeyClient();
        try {
          if (next) {
            localStorage.setItem(TP_LOCAL_TMDB_PREFER_DIRECT_KEY, "1");
          } else {
            localStorage.removeItem(TP_LOCAL_TMDB_PREFER_DIRECT_KEY);
          }
        } catch (_e) {}
        rerenderMountedLocalTmdbCardsClient();
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        showHudToast(next
          ? "⚡ Lokaler TMDB-Direktmodus aktiv (spart Worker-Quota)."
          : "☁️ Standard-Modus aktiv (Worker zuerst, lokaler Key als Offline-Fallback).");
        return next;
      }

      function shouldUseDirectLocalTmdbFastPathClient(opts) {
        if (opts && opts.respectOnlyVip && state && state.settings && state.settings.onlyVipStreams) {
          return false;
        }
        if (!hasLocalTmdbApiKeyClient()) return false;
        const isZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorker || window._tpLastWorkerOffline === true || window._tpServerDetailsUnavailable === true) {
          if (window._tpLastWorkerOffline === true && !isZeroWorker) {
            maybeProbeWorkerRecoveryBackgroundClient(false);
          }
          return true;
        }
        if (isLocalTmdbPreferDirectEnabledClient()) {
          return true;
        }
        return false;
      }

      function maybeProbeWorkerRecoveryBackgroundClient(forceNow) {
        if (window._tpLastWorkerOffline !== true) return;
        const isZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorker) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;
        const now = Date.now();
        if (_tpWorkerRecoveryInFlight) return;
        if (!forceNow && (now - _tpWorkerRecoveryLastProbeAt) < 45000) return;
        _tpWorkerRecoveryLastProbeAt = now;
        _tpWorkerRecoveryInFlight = true;
        Promise.resolve()
          .then(() => {
            if (typeof refreshServerTgApiConfigStatusClient === "function") {
              return refreshServerTgApiConfigStatusClient(true);
            }
            return null;
          })
          .catch(() => {})
          .finally(() => {
            _tpWorkerRecoveryInFlight = false;
          });
      }

      window._tpServerTmdbConfigState = window._tpServerTmdbConfigState || {
        fetched: false,
        tmdb_configured: null
      };

      function validateTmdbApiKeyClient(rawKey) {
        const clean = String(rawKey == null ? "" : rawKey).trim().replace(/^Bearer\\s+/i, "");
        if (!clean) {
          return {
            valid: false,
            clean: "",
            keyType: "none",
            error: "Bitte einen TMDB API-Key (v3, 32 Hex-Zeichen) oder Read Access Token (v4) eingeben."
          };
        }
        const isV3 = /^[a-fA-F0-9]{32}$/.test(clean);
        const isV4 = clean.length >= 60 && /^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$/.test(clean);
        if (isV3) {
          return { valid: true, clean, keyType: "v3", error: "" };
        }
        if (isV4) {
          return { valid: true, clean, keyType: "v4", error: "" };
        }
        return {
          valid: false,
          clean,
          keyType: "invalid",
          error: "Format ungültig: Erwartet wird ein TMDB v3 API-Key (32 Hex-Zeichen) oder ein v4 Read Access Token (JWT mit 2 Punkten)."
        };
      }

      function maskTmdbApiKeyClient(rawKey) {
        const s = String(rawKey || "").trim();
        if (s.length < 10) return "";
        return s.slice(0, 4) + "••••••••••••" + s.slice(-4);
      }

      function readLocalTmdbKeyMetaClient() {
        try {
          const raw = localStorage.getItem(TP_CUSTOM_TMDB_API_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object" && parsed.v === 2 && parsed.has_custom === true) {
              const hasBacking = Boolean(
                (typeof parsed.encrypted_key_b64u === "string" && parsed.encrypted_key_b64u.trim().length > 16) ||
                parsed.secure_storage === true ||
                parsed.device_storage === true
              );
              if (hasBacking) {
                return {
                  has_custom: true,
                  masked_key: String(parsed.masked_key || "").trim(),
                  key_type: parsed.key_type === "v4" ? "v4" : "v3",
                  key_mode: String(parsed.key_mode || "idb_non_extractable"),
                  secure_storage: Boolean(parsed.secure_storage),
                  device_storage: Boolean(parsed.device_storage),
                  encrypted_key_b64u: typeof parsed.encrypted_key_b64u === "string" ? parsed.encrypted_key_b64u : "",
                  updated_at: Number(parsed.updated_at || 0) || 0
                };
              }
            }
          }
          // Legacy-Klartext aus E2E-Importer (tp_v1_admin_tmdb_api_key) erkennen & nahtlos verschlüsselt migrieren
          const legacyRaw = String(localStorage.getItem(TP_LEGACY_ADMIN_TMDB_KEY_STORAGE) || "").trim();
          if (legacyRaw) {
            const v = validateTmdbApiKeyClient(legacyRaw);
            if (v.valid) {
              _tpCachedCustomTmdbKeyPlain = v.clean;
              if (!window._tpLegacyTmdbMigrationInFlight) {
                window._tpLegacyTmdbMigrationInFlight = true;
                saveLocalTmdbApiKeyClient(v.clean, { silent: true })
                  .catch(function() {})
                  .finally(function() { window._tpLegacyTmdbMigrationInFlight = false; });
              }
              return {
                has_custom: true,
                masked_key: maskTmdbApiKeyClient(v.clean),
                key_type: v.keyType,
                key_mode: "legacy_migrating",
                secure_storage: false,
                encrypted_key_b64u: "",
                updated_at: Date.now()
              };
            }
          }
        } catch (_e) {}
        return null;
      }

      async function encryptLocalTmdbKeyEnvelopeClient(cleanKey) {
        const resolved = await resolveLocalVaultAesKeyClient();
        if (!resolved || !resolved.key || typeof crypto === "undefined" || !crypto.subtle) return null;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = new TextEncoder().encode(JSON.stringify({ tmdb_key: cleanKey }));
        const aad = new TextEncoder().encode(TP_LOCAL_TMDB_AAD);
        const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv, additionalData: aad }, resolved.key, plain);
        const combined = new Uint8Array(12 + cipherBuf.byteLength);
        combined.set(iv, 0);
        combined.set(new Uint8Array(cipherBuf), 12);
        let bin = "";
        for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
        return {
          cipherB64u: btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""),
          keyMode: resolved.keyMode
        };
      }

      async function decryptLocalTmdbKeyEnvelopeClient(cipherB64u, preferredKeyMode) {
        if (!cipherB64u || typeof crypto === "undefined" || !crypto.subtle) return "";
        const b64 = String(cipherB64u).replace(/-/g, "+").replace(/_/g, "/");
        const padLen = (4 - (b64.length % 4)) % 4;
        const bin = atob(b64 + "=".repeat(padLen));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
        if (bytes.length <= 16) return "";
        const iv = bytes.slice(0, 12);
        const cipher = bytes.slice(12);
        const aad = new TextEncoder().encode(TP_LOCAL_TMDB_AAD);

        const tryDecryptWithKey = async (aesKey) => {
          if (!aesKey) return "";
          try {
            const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv, additionalData: aad }, aesKey, cipher);
            const parsed = JSON.parse(new TextDecoder().decode(plainBuf));
            return String(parsed && parsed.tmdb_key ? parsed.tmdb_key : "").trim();
          } catch (_e) {
            return "";
          }
        };

        const idbKey = await getOrCreateNonExtractableWrapKeyClient();
        cleanupLegacyVaultSeedIfSafeClient();
        return await tryDecryptWithKey(idbKey);
      }

      async function getLocalTmdbApiKeyAsyncClient() {
        if (_tpCachedCustomTmdbKeyPlain) return _tpCachedCustomTmdbKeyPlain;
        if (_tpLocalTmdbDecryptPromise) return _tpLocalTmdbDecryptPromise;
        _tpLocalTmdbDecryptPromise = (async () => {
          try {
            let meta = readLocalTmdbKeyMetaClient();
            if (!meta) {
              const dsRawMeta = await tgDeviceStorageGetClient(TP_CUSTOM_TMDB_API_STORAGE_KEY);
              if (dsRawMeta) {
                try {
                  const dsParsed = JSON.parse(dsRawMeta);
                  if (dsParsed && typeof dsParsed === "object" && dsParsed.v === 2 && dsParsed.has_custom === true) {
                    meta = {
                      has_custom: true,
                      masked_key: String(dsParsed.masked_key || "").trim(),
                      key_type: dsParsed.key_type === "v4" ? "v4" : "v3",
                      key_mode: String(dsParsed.key_mode || "idb_non_extractable"),
                      secure_storage: Boolean(dsParsed.secure_storage),
                      device_storage: Boolean(dsParsed.device_storage),
                      encrypted_key_b64u: typeof dsParsed.encrypted_key_b64u === "string" ? dsParsed.encrypted_key_b64u : "",
                      updated_at: Number(dsParsed.updated_at || 0) || 0
                    };
                  }
                } catch (_dsErr) {}
              }
            }
            if (_tpCachedCustomTmdbKeyPlain) return _tpCachedCustomTmdbKeyPlain;
            if (!meta || !meta.has_custom) return "";
            let cipherB64u = meta.encrypted_key_b64u || "";
            if (!cipherB64u && meta.secure_storage) {
              cipherB64u = await tgSecureStorageGetClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY);
            }
            if (!cipherB64u && meta.device_storage) {
              cipherB64u = await tgDeviceStorageGetClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY);
            }
            if (!cipherB64u) return "";
            const decrypted = await decryptLocalTmdbKeyEnvelopeClient(cipherB64u, meta.key_mode);
            if (decrypted) {
              _tpCachedCustomTmdbKeyPlain = decrypted;
              return decrypted;
            }
            return "";
          } catch (_e) {
            return "";
          } finally {
            _tpLocalTmdbDecryptPromise = null;
          }
        })();
        return _tpLocalTmdbDecryptPromise;
      }

      function getLocalTmdbApiKeySyncClient() {
        if (_tpCachedCustomTmdbKeyPlain) return _tpCachedCustomTmdbKeyPlain;
        try {
          const legacyRaw = String(localStorage.getItem(TP_LEGACY_ADMIN_TMDB_KEY_STORAGE) || "").trim();
          if (legacyRaw) {
            _tpCachedCustomTmdbKeyPlain = legacyRaw;
            return legacyRaw;
          }
        } catch (_e) {}
        return "";
      }

      function hasLocalTmdbApiKeyClient() {
        if (_tpCachedCustomTmdbKeyPlain) return true;
        const meta = readLocalTmdbKeyMetaClient();
        return Boolean(meta && meta.has_custom);
      }

      async function saveLocalTmdbApiKeyClient(rawKey, opts) {
        const v = validateTmdbApiKeyClient(rawKey);
        if (!v.valid) {
          throw new Error(v.error);
        }
        const enc = await encryptLocalTmdbKeyEnvelopeClient(v.clean);
        if (!enc || !enc.cipherB64u) {
          throw new Error("Sichere Verschlüsselung (HTTPS / WebCrypto) erforderlich, um den TMDB-Key lokal zu speichern.");
        }
        const storedInSecureStorage = await tgSecureStorageSetClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY, enc.cipherB64u);
        const storedInDeviceStorage = storedInSecureStorage
          ? false
          : await tgDeviceStorageSetClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY, enc.cipherB64u);
        const record = {
          v: 2,
          has_custom: true,
          key_type: v.keyType,
          masked_key: maskTmdbApiKeyClient(v.clean),
          enc_alg: "AES-256-GCM",
          key_mode: enc.keyMode,
          updated_at: Date.now()
        };
        if (storedInSecureStorage) {
          record.secure_storage = true;
          await tgDeviceStorageRemoveClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY);
        } else if (storedInDeviceStorage) {
          record.device_storage = true;
        } else {
          record.encrypted_key_b64u = enc.cipherB64u;
        }
        const serializedTmdbRec = JSON.stringify(record);
        if (typeof tpSafeLocalStorageSetClient === "function") {
          tpSafeLocalStorageSetClient(TP_CUSTOM_TMDB_API_STORAGE_KEY, serializedTmdbRec, { source: "local_tmdb_key" });
        } else {
          try { localStorage.setItem(TP_CUSTOM_TMDB_API_STORAGE_KEY, serializedTmdbRec); } catch (_lsErr) {}
        }
        await tgDeviceStorageSetClient(TP_CUSTOM_TMDB_API_STORAGE_KEY, serializedTmdbRec);
        try { localStorage.removeItem(TP_LEGACY_ADMIN_TMDB_KEY_STORAGE); } catch (_e) {}
        _tpCachedCustomTmdbKeyPlain = v.clean;
        clearLocalTmdbRespCacheClient();
        if (enc.keyMode === "idb_non_extractable") {
          cleanupLegacyVaultSeedIfSafeClient();
        }
        if (!(opts && opts.silent)) {
          rerenderMountedLocalTmdbCardsClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (typeof updateV1E2eImporterCardDom === "function") {
            try { updateV1E2eImporterCardDom(); } catch (_e) {}
          }
        }
        return { ok: true, key_type: v.keyType, masked_key: record.masked_key };
      }

      async function clearLocalTmdbApiKeyClient(opts) {
        _tpCachedCustomTmdbKeyPlain = "";
        clearLocalTmdbRespCacheClient();
        try { localStorage.removeItem(TP_CUSTOM_TMDB_API_STORAGE_KEY); } catch (_e) {}
        try { localStorage.removeItem(TP_LEGACY_ADMIN_TMDB_KEY_STORAGE); } catch (_e) {}
        try { localStorage.removeItem(TP_LOCAL_TMDB_PREFER_DIRECT_KEY); } catch (_e) {}
        await tgSecureStorageRemoveClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY);
        await tgDeviceStorageRemoveClient(TP_CUSTOM_TMDB_API_SECURE_STORAGE_KEY);
        await tgDeviceStorageRemoveClient(TP_CUSTOM_TMDB_API_STORAGE_KEY);
        if (!(opts && opts.silent)) {
          rerenderMountedLocalTmdbCardsClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (typeof updateV1E2eImporterCardDom === "function") {
            try { updateV1E2eImporterCardDom(); } catch (_e) {}
          }
        }
        return { ok: true };
      }

      function getLocalTmdbApiKeyStatusClient() {
        const meta = readLocalTmdbKeyMetaClient();
        const hasCustom = Boolean(meta && meta.has_custom);
        const preferDirect = hasCustom && isLocalTmdbPreferDirectEnabledClient();
        const srv = window._tpServerTmdbConfigState || {};
        const isZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        const browserOnline = typeof navigator !== "undefined" ? (navigator.onLine !== false) : true;
        const serverOnline = Boolean(browserOnline && !isZeroWorker && window._tpLastWorkerOffline !== true);
        const serverConfigured = typeof srv.tmdb_configured === "boolean" ? srv.tmdb_configured : null;
        const serverChecked = Boolean(srv.fetched);
        const activeMode = (!serverOnline || serverConfigured === false || window._tpServerDetailsUnavailable || preferDirect)
          ? (hasCustom ? "local_active" : "missing")
          : (hasCustom ? "server_with_local_fallback" : (serverConfigured === true ? "server_only" : "checking"));
        return {
          has_custom: hasCustom,
          prefer_direct: preferDirect,
          masked_key: meta ? meta.masked_key : "",
          key_type: meta ? meta.key_type : "none",
          server_configured: serverConfigured,
          server_checked: serverChecked,
          server_online: serverOnline,
          is_zero_worker: isZeroWorker,
          active_mode: activeMode
        };
      }

      async function probeLocalTmdbApiKeyLiveClient(rawKey) {
        const v = validateTmdbApiKeyClient(rawKey);
        if (!v.valid) return { ok: false, error: v.error };
        const url = new URL("https://api.themoviedb.org/3/configuration");
        const headers = { "Accept": "application/json" };
        if (v.keyType === "v4") {
          headers["Authorization"] = "Bearer " + v.clean;
        } else {
          url.searchParams.set("api_key", v.clean);
        }
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_e) {} }, 6000) : null;
        try {
          const res = await fetch(url.toString(), { method: "GET", headers, signal: ctrl ? ctrl.signal : undefined });
          if (res.status === 200) return { ok: true, keyType: v.keyType };
          if (res.status === 401 || res.status === 403) {
            return { ok: false, error: "TMDB hat den Key abgelehnt (HTTP " + res.status + "). Bitte Key prüfen." };
          }
          return { ok: false, error: "TMDB-Prüfung ergab HTTP " + res.status + "." };
        } catch (err) {
          return { ok: false, networkError: true, error: "TMDB aktuell nicht erreichbar (" + (err?.message || "Netzwerkfehler") + ")." };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      // Direkter Client-TMDB-Abruf (v3 API-Key oder v4 Bearer-Token) mit In-Flight-Dedup, Session-Cache & 429-Backoff
      async function tpDirectTmdbFetchJsonClient(endpointPath, queryParams, opts) {
        const apiKey = await getLocalTmdbApiKeyAsyncClient();
        if (!apiKey) return null;
        const v = validateTmdbApiKeyClient(apiKey);
        if (!v.valid) return null;

        const url = new URL("https://api.themoviedb.org/3" + endpointPath);
        if (queryParams && typeof queryParams === "object") {
          for (const k of Object.keys(queryParams).sort()) {
            const val = queryParams[k];
            if (val !== undefined && val !== null && String(val) !== "") {
              url.searchParams.set(k, String(val));
            }
          }
        }
        const cacheKey = url.pathname + url.search;
        const ttlMs = Number(opts && opts.ttlMs) || (10 * 60 * 1000);
        if (!(opts && opts.bypassCache)) {
          const hit = _tpLocalTmdbApiRespCache.get(cacheKey);
          if (hit && (Date.now() - hit.ts) < ttlMs) {
            return hit.data;
          }
          const inflight = _tpLocalTmdbInflightMap.get(cacheKey);
          if (inflight) return inflight;
        }

        const headers = { "Accept": "application/json" };
        if (v.keyType === "v4") {
          headers["Authorization"] = "Bearer " + v.clean;
        } else {
          url.searchParams.set("api_key", v.clean);
        }

        const fetchOnceWithTimeout = async (timeoutMs) => {
          const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_e) {} }, timeoutMs) : null;
          try {
            return await fetch(url.toString(), { method: "GET", headers, signal: ctrl ? ctrl.signal : undefined });
          } finally {
            if (timer) clearTimeout(timer);
          }
        };

        const taskPromise = (async () => {
          try {
            const nowMs = Date.now();
            if (_tpLocalTmdbCooldownUntil > nowMs) {
              const waitCd = Math.min(2000, _tpLocalTmdbCooldownUntil - nowMs);
              await new Promise(r => setTimeout(r, waitCd));
            }
            const timeoutMs = Number(opts && opts.timeoutMs) || 7500;
            let res = await fetchOnceWithTimeout(timeoutMs);
            if (res && res.status === 429) {
              const retryAfterSec = Number(res.headers && res.headers.get ? res.headers.get("Retry-After") : 0);
              const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
                ? Math.min(2000, Math.max(300, Math.round(retryAfterSec * 1000)))
                : 750;
              await new Promise(r => setTimeout(r, waitMs));
              res = await fetchOnceWithTimeout(timeoutMs);
              if (res && res.status === 429) {
                _tpLocalTmdbCooldownUntil = Date.now() + 2500;
                return null;
              }
            }
            if (!res) return null;
            if (res.status === 401 || res.status === 403) {
              if (!window._tpLocalTmdbAuthErrToasted) {
                window._tpLocalTmdbAuthErrToasted = true;
                showHudToast("⚠️ Dein lokaler TMDB-Key wurde abgelehnt (HTTP " + res.status + "). Bitte in den Einstellungen prüfen.");
                setTimeout(() => { window._tpLocalTmdbAuthErrToasted = false; }, 30000);
              }
              return null;
            }
            if (!res.ok) return null;
            const json = await res.json();
            if (_tpLocalTmdbApiRespCache.size >= 160) {
              const firstKey = _tpLocalTmdbApiRespCache.keys().next().value;
              if (firstKey !== undefined) _tpLocalTmdbApiRespCache.delete(firstKey);
            }
            _tpLocalTmdbApiRespCache.set(cacheKey, { data: json, ts: Date.now() });
            schedulePersistLocalTmdbSessionCacheClient();
            return json;
          } catch (_err) {
            return null;
          } finally {
            _tpLocalTmdbInflightMap.delete(cacheKey);
          }
        })();

        if (!(opts && opts.bypassCache)) {
          _tpLocalTmdbInflightMap.set(cacheKey, taskPromise);
        }
        return taskPromise;
      }

      function pickBestClearLogoFromTmdbImagesClient(imagesObj) {
        const logos = Array.isArray(imagesObj && imagesObj.logos) ? imagesObj.logos : [];
        if (logos.length === 0) return "";
        const valid = logos.filter(l => l && l.file_path && !/\\.svg$/i.test(String(l.file_path)));
        const pool = valid.length > 0 ? valid : logos.filter(l => l && l.file_path);
        if (pool.length === 0) return "";
        const scoreLogo = (l) => {
          const lang = String(l.iso_639_1 || "").toLowerCase();
          let sc = lang === "de" ? 300 : (lang === "en" ? 200 : (!lang ? 100 : 10));
          sc += Math.min(50, Number(l.vote_average || 0) * 5);
          sc += Math.min(20, Math.log10(Number(l.vote_count || 0) + 1) * 10);
          return sc;
        };
        pool.sort((a, b) => scoreLogo(b) - scoreLogo(a));
        return String(pool[0].file_path || "");
      }

      function extractTrailersFromTmdbVideosClient(videosObj) {
        const list = Array.isArray(videosObj && videosObj.results) ? videosObj.results : [];
        const yt = list.filter(v => v && String(v.site || "").toLowerCase() === "youtube" && v.key && /^[A-Za-z0-9_-]{6,20}$/.test(String(v.key)));
        if (yt.length === 0) return null;
        const scoreVid = (v) => {
          const lang = String(v.iso_639_1 || "").toLowerCase();
          const vType = String(v.type || "").toLowerCase();
          let sc = 0;
          if (lang === "de") sc += 200;
          else if (lang === "en") sc += 100;
          if (vType === "trailer") sc += 80;
          else if (vType === "teaser") sc += 40;
          if (v.official) sc += 20;
          return sc;
        };
        yt.sort((a, b) => scoreVid(b) - scoreVid(a));
        const seen = new Set();
        const keys = [];
        const meta = {};
        for (const v of yt) {
          const k = String(v.key).trim();
          if (seen.has(k)) continue;
          seen.add(k);
          keys.push(k);
          meta[k] = {
            lang: String(v.iso_639_1 || "").toLowerCase(),
            name: String(v.name || "").trim(),
            type: String(v.type || "Trailer").trim()
          };
          if (keys.length >= 6) break;
        }
        if (keys.length === 0) return null;
        return {
          key: keys[0],
          candidates: keys,
          lang: meta[keys[0]] ? meta[keys[0]].lang : "",
          meta
        };
      }

      async function fetchLocalTmdbDetailsFallbackClient(typeCode, rawId) {
        const numId = Number(rawId);
        if (!Number.isInteger(numId) || numId <= 0 || numId >= 8000000) return null;
        const tc = typeCode === "s" ? "s" : "m";
        const pathPrefix = tc === "s" ? "/tv/" : "/movie/";
        const append = tc === "s"
          ? "credits,aggregate_credits,content_ratings,images,watch/providers,videos"
          : "credits,release_dates,images,watch/providers,videos";
        const data = await tpDirectTmdbFetchJsonClient(pathPrefix + numId, {
          append_to_response: append,
          include_image_language: "de,en,null",
          include_video_language: "de,en,null",
          language: "de-DE"
        }, { ttlMs: 15 * 60 * 1000 });
        if (!data || !data.id) return null;

        let overview = String(data.overview || "").trim();
        let isEnglishFallback = false;
        if (!overview) {
          const enData = await tpDirectTmdbFetchJsonClient(pathPrefix + numId, { language: "en-US" }, { ttlMs: 30 * 60 * 1000 });
          if (enData && enData.overview && String(enData.overview).trim()) {
            overview = String(enData.overview).trim();
            isEnglishFallback = true;
          }
        }

        let fsk = "FSK Keine Angabe";
        if (tc === "m") {
          const deRel = (data.release_dates?.results || []).find(r => r && r.iso_3166_1 === "DE");
          const cert = (deRel?.release_dates || []).find(x => x && String(x.certification || "").trim())?.certification || "";
          if (cert) {
            const c = String(cert).trim();
            fsk = c.toUpperCase().startsWith("FSK") ? c : ("FSK " + c);
          }
        } else {
          const deRat = (data.content_ratings?.results || []).find(r => r && r.iso_3166_1 === "DE");
          if (deRat && deRat.rating) {
            const r = String(deRat.rating).trim();
            fsk = r.toUpperCase().startsWith("FSK") ? r : ("FSK " + r);
          }
        }

        let statusText = "Unbekannt";
        if (tc === "s") {
          if (data.status === "Returning Series" || data.status === "In Production") statusText = "🟢 Läuft noch";
          else if (data.status === "Ended") statusText = "🔴 Beendet";
          else if (data.status === "Canceled") statusText = "❌ Abgebrochen";
          else if (data.status) statusText = String(data.status);
        }

        const relDate = String(tc === "s" ? (data.first_air_date || "") : (data.release_date || "")).trim();
        const yearStr = relDate.length >= 4 ? relDate.slice(0, 4) : "K.A.";
        const genresList = (data.genres || []).filter(g => g && g.name).map(g => ({ id: g.id, name: g.name }));
        const rawCast = Array.isArray(data.credits?.cast) && data.credits.cast.length > 0
          ? data.credits.cast
          : (Array.isArray(data.aggregate_credits?.cast) ? data.aggregate_credits.cast : []);
        const castList = rawCast.slice(0, 14).filter(c => c && c.name).map(c => ({
          id: c.id || null,
          name: String(c.name).trim(),
          character: String(c.character || (Array.isArray(c.roles) && c.roles[0]?.character) || "").trim(),
          profile_path: String(c.profile_path || "").trim()
        }));

        const rawDirs = tc === "s"
          ? [...(data.created_by || []), ...(data.credits?.crew || []).filter(c => c && (c.job === "Director" || c.job === "Series Director" || c.job === "Executive Producer"))]
          : (data.credits?.crew || []).filter(c => c && c.job === "Director");
        const seenDir = new Set();
        const directorsList = [];
        for (const dr of rawDirs) {
          if (!dr || !dr.name) continue;
          const dk = dr.id || dr.name;
          if (seenDir.has(dk)) continue;
          seenDir.add(dk);
          directorsList.push({ id: dr.id || null, name: String(dr.name).trim(), profile_path: String(dr.profile_path || "").trim() });
          if (directorsList.length >= 3) break;
        }

        const studiosList = [...(data.production_companies || []), ...(tc === "s" ? (data.networks || []) : [])]
          .filter(c => c && c.name)
          .slice(0, 6)
          .map(c => ({ id: c.id, name: c.name }));

        const deWatch = data["watch/providers"]?.results?.DE;
        const deFlatList = Array.isArray(deWatch?.flatrate) ? deWatch.flatrate : [];
        const deFreeList = Array.isArray(deWatch?.free) ? deWatch.free : [];
        const deAdsList = Array.isArray(deWatch?.ads) ? deWatch.ads : [];
        const deRentList = Array.isArray(deWatch?.rent) ? deWatch.rent : [];
        const deBuyList = Array.isArray(deWatch?.buy) ? deWatch.buy : [];
        const deIncludedList = [...deFlatList, ...deFreeList, ...deAdsList];
        const flatrate = Array.from(new Set(deIncludedList.map(p => p?.provider_name).filter(Boolean))).slice(0, 5).join(", ") || null;
        const includedIdSet = new Set(deIncludedList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0));
        const paidOnlyProviders = Array.from(new Set(
          [...deRentList, ...deBuyList]
            .filter(p => p && !includedIdSet.has(Number(p.provider_id)))
            .map(p => p.provider_name)
            .filter(Boolean)
        )).slice(0, 6).join(", ");
        const providerMonetization = {
          flatrate: Array.from(new Set(deFlatList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
          free: Array.from(new Set(deFreeList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
          ads: Array.from(new Set(deAdsList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
          rent: Array.from(new Set(deRentList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0))),
          buy: Array.from(new Set(deBuyList.map(p => Number(p?.provider_id)).filter(n => Number.isFinite(n) && n > 0)))
        };
        const deWatchAll = [...deIncludedList, ...deRentList, ...deBuyList];
        const allProviders = Array.from(new Set(deWatchAll.map(p => p?.provider_name).filter(Boolean))).join(", ") || flatrate || "";

        const posterPath = data.poster_path || (data.images?.posters?.[0]?.file_path) || "";
        const backdropPath = data.backdrop_path || (data.images?.backdrops?.[0]?.file_path) || "";
        const logoPath = pickBestClearLogoFromTmdbImagesClient(data.images);
        const trailers = extractTrailersFromTmdbVideosClient(data.videos);
        const epRuntime = Array.isArray(data.episode_run_time) && data.episode_run_time[0] ? data.episode_run_time[0] : (data.last_episode_to_air?.runtime || 0);
        const runtimeStr = tc === "m"
          ? (data.runtime ? (data.runtime + " Min.") : "Keine Angabe")
          : (epRuntime ? (epRuntime + " Min. pro Folge") : "Keine Angabe");

        const seasonsArr = tc === "s"
          ? (Array.isArray(data.seasons)
              ? data.seasons.filter(s => s && Number.isFinite(Number(s.season_number))).map(s => Number(s.season_number)).sort((a, b) => a - b)
              : [1])
          : undefined;
        const seasonCounts = {};
        if (tc === "s" && Array.isArray(data.seasons)) {
          data.seasons.forEach(s => {
            if (s && Number.isFinite(Number(s.season_number))) {
              seasonCounts[String(s.season_number)] = Number(s.episode_count || 0);
            }
          });
        }

        const isSaved = typeof isMediaSavedInWatchlistClient === "function"
          ? isMediaSavedInWatchlistClient(tc, numId)
          : false;

        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          id: Number(data.id || numId),
          tmdb_id: Number(data.id || numId),
          typeCode: tc,
          title: String(tc === "s" ? (data.name || data.original_name || ("Serie #" + numId)) : (data.title || data.original_title || ("Film #" + numId))),
          original_title: String(tc === "s" ? (data.original_name || "") : (data.original_title || "")),
          year: yearStr,
          releaseDate: relDate || "Keine Angabe",
          overview: overview || "Keine Beschreibung verfügbar.",
          isEnglishFallback,
          poster_path: posterPath,
          backdrop_path: backdropPath,
          logo_path: logoPath,
          vote: Number(data.vote_average || 0) > 0 ? Number(data.vote_average).toFixed(1) : "0.0",
          vote_average: Number(data.vote_average || 0),
          runtime: runtimeStr,
          country: String(data.production_countries?.[0]?.name || data.origin_country?.[0] || "Keine Angabe"),
          fsk,
          statusText: tc === "s" ? statusText : undefined,
          genres: genresList.map(g => g.name).join(", ") || "Keine Angabe",
          genresList,
          directors: directorsList.map(d => d.name).join(", ") || "Keine Angabe",
          directorsList,
          casts: castList.map(c => c.name).join(", ") || "Keine Angabe",
          castList,
          studios: studiosList.map(s => s.name).join(", ") || "Keine Angabe",
          studiosList,
          providers: flatrate,
          paidOnlyProviders,
          providerMonetization,
          allProviders,
          collection: tc === "m" && data.belongs_to_collection ? { id: data.belongs_to_collection.id, name: data.belongs_to_collection.name } : null,
          seasons: seasonsArr,
          seasonCounts: tc === "s" ? seasonCounts : undefined,
          numberOfSeasons: tc === "s" ? Number(data.number_of_seasons || (seasonsArr ? seasonsArr.filter(n => n > 0).length : 1)) : undefined,
          numberOfEpisodes: tc === "s" ? Number(data.number_of_episodes || 0) : undefined,
          firstVipSeason: tc === "s" ? ((seasonsArr && seasonsArr.find(n => n > 0)) || (seasonsArr && seasonsArr[0]) || 1) : undefined,
          trailers,
          hasTrailer: Boolean(trailers && trailers.key),
          trailerKey: trailers ? trailers.key : null,
          tmdbDeUrl: "https://www.themoviedb.org/" + (tc === "s" ? "tv" : "movie") + "/" + numId + "?language=de-DE",
          isSaved,
          files: []
        };
      }

      async function fetchLocalTmdbSeasonFallbackClient(seriesId, seasonNum) {
        const sid = Number(seriesId);
        const sNum = Number(seasonNum);
        if (!Number.isInteger(sid) || sid <= 0 || sid >= 8000000 || !Number.isFinite(sNum) || sNum < 0) return null;
        const data = await tpDirectTmdbFetchJsonClient("/tv/" + sid + "/season/" + sNum, { language: "de-DE" }, { ttlMs: 15 * 60 * 1000 });
        if (!data || !Array.isArray(data.episodes)) return null;
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          id: data.id || (sid + "_" + sNum),
          season_number: sNum,
          name: String(data.name || ("Staffel " + sNum)),
          seasonEpisodeCount: data.episodes.length,
          episodes: data.episodes.map(ep => ({
            id: ep.id,
            episode_number: Number(ep.episode_number || 0),
            season_number: Number(ep.season_number != null ? ep.season_number : sNum),
            name: String(ep.name || ("Folge " + ep.episode_number)),
            air_date: String(ep.air_date || ""),
            runtime: ep.runtime ? (ep.runtime + " Min.") : "",
            vote_average: Number(ep.vote_average || 0),
            still_path: String(ep.still_path || ""),
            overview: String(ep.overview || ""),
            files: [],
            versions: []
          }))
        };
      }

      function mapLocalTmdbListItemClient(raw, fallbackTypeCode) {
        if (!raw || !raw.id) return null;
        const mt = String(raw.media_type || "").toLowerCase();
        if (mt === "person") return null;
        const tc = (mt === "tv" || (!mt && fallbackTypeCode === "s")) ? "s" : "m";
        return {
          id: Number(raw.id),
          tmdb_id: Number(raw.id),
          typeCode: tc,
          media_type: tc === "s" ? "tv" : "movie",
          title: String(tc === "s" ? (raw.name || raw.original_name || raw.title || "") : (raw.title || raw.original_title || raw.name || "")),
          name: String(tc === "s" ? (raw.name || raw.title || "") : (raw.title || raw.name || "")),
          overview: String(raw.overview || ""),
          poster_path: String(raw.poster_path || ""),
          backdrop_path: String(raw.backdrop_path || ""),
          vote_average: Number(raw.vote_average || 0),
          vote_count: Number(raw.vote_count || 0),
          release_date: String(raw.release_date || ""),
          first_air_date: String(raw.first_air_date || ""),
          genre_ids: Array.isArray(raw.genre_ids) ? raw.genre_ids : [],
          popularity: Number(raw.popularity || 0),
          _fromLocalTmdbFallback: true
        };
      }

      function applyUserSettingsToLocalTmdbDiscoverParamsClient(params, tc, explicitGenreId, explicitCompanyId, bypassFilters) {
        const isMovie = tc !== "s";
        const todayStr = new Date().toISOString().slice(0, 10);
        const s = (!bypassFilters && state && state.settings && typeof state.settings === "object") ? state.settings : null;
        const showUnreleased = Boolean(s && s.showUnreleased);
        const filtersOn = Boolean(s && s.filtersActive !== false);
        let hasRestrictiveFilter = false;

        const incGenreIds = new Set();
        const gStr = String(explicitGenreId || "all").trim();
        if (gStr && gStr !== "all" && /^\\d+$/.test(gStr)) {
          incGenreIds.add(gStr);
        }

        const genreMapObj = isMovie ? (MOVIE_GENRES_CLIENT || {}) : (SERIES_GENRES_CLIENT || {});
        const nameToGenreIds = (namesArr) => {
          const out = new Set();
          if (!Array.isArray(namesArr) || namesArr.length === 0) return out;
          const lowerNeedles = new Set();
          for (let i = 0; i < namesArr.length; i++) {
            const raw = String(namesArr[i] || "").trim();
            if (!raw) continue;
            lowerNeedles.add(raw.toLowerCase());
            if (typeof normalizeGenreNameForClient === "function") {
              const mapped = String(normalizeGenreNameForClient(raw, tc) || "").trim();
              if (mapped) lowerNeedles.add(mapped.toLowerCase());
            }
          }
          for (const [gNameRaw, gIdRaw] of Object.entries(genreMapObj)) {
            const gName = String(gNameRaw || "").trim().toLowerCase();
            const gId = String(gIdRaw == null ? "" : gIdRaw).trim();
            if (gName && gId && lowerNeedles.has(gName)) out.add(gId);
          }
          return out;
        };

        if (filtersOn && s) {
          const incG = nameToGenreIds(s.includedGenres);
          for (const id of incG) { incGenreIds.add(id); hasRestrictiveFilter = true; }
          const excG = nameToGenreIds(s.excludedGenres);
          for (const incId of incGenreIds) excG.delete(incId);
          if (excG.size > 0) {
            params.without_genres = Array.from(excG).join(",");
            hasRestrictiveFilter = true;
          }

          const incStudios = Array.isArray(s.includedStudios) ? s.includedStudios : [];
          const excStudios = Array.isArray(s.excludedStudios) ? s.excludedStudios : [];
          const companyIds = [];
          if (incStudios.length > 0 && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
            STUDIO_OPTIONS_CLIENT.filter(st => st && incStudios.includes(st.id)).forEach(st => {
              if (Array.isArray(st.companyIds)) companyIds.push(...st.companyIds);
            });
            if (companyIds.length > 0) hasRestrictiveFilter = true;
          }
          const cStr = String(explicitCompanyId || "").trim();
          if (cStr && /^\\d+$/.test(cStr)) companyIds.push(cStr);
          if (companyIds.length > 0) {
            params.with_companies = Array.from(new Set(companyIds.map(String))).sort().join("|");
          }
          if (excStudios.length > 0 && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
            const excComp = [];
            STUDIO_OPTIONS_CLIENT.filter(st => st && excStudios.includes(st.id)).forEach(st => {
              if (Array.isArray(st.companyIds)) excComp.push(...st.companyIds);
            });
            if (excComp.length > 0) {
              params.without_companies = Array.from(new Set(excComp.map(String))).sort().join("|");
              hasRestrictiveFilter = true;
            }
          }

          const incPlatRaw = Array.isArray(s.includedPlatforms) ? s.includedPlatforms : [];
          const excPlatRaw = Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms : [];
          if ((incPlatRaw.length > 0 || excPlatRaw.length > 0) && Array.isArray(PLATFORM_OPTIONS_CLIENT)) {
            const normPlat = (p) => (typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient(p) : String(p || ""));
            const incP = incPlatRaw.map(normPlat);
            const excP = excPlatRaw.map(normPlat);
            params.watch_region = "DE";
            if (incP.length > 0) {
              const pIds = [];
              PLATFORM_OPTIONS_CLIENT.filter(pl => pl && incP.includes(pl.id)).forEach(pl => {
                if (Array.isArray(pl.providerIds)) pIds.push(...pl.providerIds);
              });
              if (pIds.length > 0) {
                params.with_watch_providers = Array.from(new Set(pIds.map(String))).sort().join("|");
                params.with_watch_monetization_types = "flatrate|free|ads";
                hasRestrictiveFilter = true;
              }
            }
            if (excP.length > 0) {
              const pIds = [];
              PLATFORM_OPTIONS_CLIENT.filter(pl => pl && excP.includes(pl.id)).forEach(pl => {
                if (Array.isArray(pl.providerIds)) pIds.push(...pl.providerIds);
              });
              if (pIds.length > 0) {
                params.without_watch_providers = Array.from(new Set(pIds.map(String))).sort().join("|");
                hasRestrictiveFilter = true;
              }
            }
          }

          const incFsk = Array.isArray(s.includedFsk) ? s.includedFsk : [];
          const excFsk = Array.isArray(s.excludedFsk) ? s.excludedFsk : [];
          if (isMovie && (incFsk.length > 0 || excFsk.length > 0)) {
            const fskMap = [
              { label: "FSK 0", cert: "0" },
              { label: "FSK 6", cert: "6" },
              { label: "FSK 12", cert: "12" },
              { label: "FSK 16", cert: "16" },
              { label: "FSK 18", cert: "18" }
            ];
            let allowed = incFsk.length > 0
              ? fskMap.filter(f => incFsk.includes(f.label)).map(f => f.cert)
              : fskMap.map(f => f.cert);
            if (excFsk.length > 0) {
              const blocked = new Set(fskMap.filter(f => excFsk.includes(f.label)).map(f => f.cert));
              allowed = allowed.filter(c => !blocked.has(c));
            }
            if (allowed.length > 0 && allowed.length < fskMap.length) {
              params.certification_country = "DE";
              params.certification = allowed.join("|");
              hasRestrictiveFilter = true;
            }
          }

          const incEras = Array.isArray(s.includedEras) ? s.includedEras : [];
          const excEras = Array.isArray(s.excludedEras) ? s.excludedEras : [];
          if ((incEras.length > 0 || excEras.length > 0) && Array.isArray(ERA_OPTIONS_CLIENT) && ERA_OPTIONS_CLIENT.length > 0) {
            const activeEras = incEras.length > 0
              ? ERA_OPTIONS_CLIENT.filter(e => e && incEras.includes(e.id) && !excEras.includes(e.id))
              : ERA_OPTIONS_CLIENT.filter(e => e && !excEras.includes(e.id));
            if (activeEras.length > 0) {
              const minYr = Math.max(1900, Math.min(...activeEras.map(e => Number(e.min || 1900))));
              const maxYr = Math.max(...activeEras.map(e => Number(e.max || 9999)));
              const minDate = minYr + "-01-01";
              const maxDate = (maxYr >= 9000 || (!showUnreleased && (maxYr + "-12-31") > todayStr)) ? todayStr : (maxYr + "-12-31");
              if (isMovie) {
                params["primary_release_date.gte"] = minDate;
                if (!(maxYr >= 9000 && showUnreleased)) params["primary_release_date.lte"] = maxDate;
              } else {
                params["first_air_date.gte"] = minDate;
                if (!(maxYr >= 9000 && showUnreleased)) params["first_air_date.lte"] = maxDate;
              }
              hasRestrictiveFilter = true;
            }
          }
        } else {
          const cStr = String(explicitCompanyId || "").trim();
          if (cStr && /^\\d+$/.test(cStr)) params.with_companies = cStr;
        }

        if (incGenreIds.size > 0) {
          params.with_genres = Array.from(incGenreIds).sort((a, b) => a - b).join("|");
        }
        if (!showUnreleased && !params["primary_release_date.lte"] && !params["first_air_date.lte"]) {
          if (isMovie) params["primary_release_date.lte"] = todayStr;
          else params["first_air_date.lte"] = todayStr;
        }
        return hasRestrictiveFilter;
      }

      function tpCryptoRandomIntClient(maxExclusive) {
        const limit = Math.floor(Number(maxExclusive) || 0);
        if (limit <= 1) return 0;
        try {
          if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
            const buf = new Uint32Array(1);
            const maxUnbiased = Math.floor(0x100000000 / limit) * limit;
            for (let attempt = 0; attempt < 8; attempt++) {
              crypto.getRandomValues(buf);
              if (buf[0] < maxUnbiased) return buf[0] % limit;
            }
            return buf[0] % limit;
          }
        } catch (_rngErr) {}
        return Math.floor(Math.random() * limit);
      }
      if (typeof window !== "undefined") window.tpCryptoRandomIntClient = tpCryptoRandomIntClient;

      function tpCryptoShuffleArrayClient(arr) {
        if (!Array.isArray(arr) || arr.length <= 1) return arr;
        for (let i = arr.length - 1; i > 0; i--) {
          const j = tpCryptoRandomIntClient(i + 1);
          const tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
        }
        return arr;
      }
      if (typeof window !== "undefined") window.tpCryptoShuffleArrayClient = tpCryptoShuffleArrayClient;

      const _tpLocalTmdbRandomMetaCache = new Map();

      async function fetchLocalTmdbDiscoverFallbackClient(typeCode, genreId, mode, sort, pageNum, companyId, bypassFilters, randomOpts) {
        const tc = typeCode === "s" ? "s" : "m";
        const pathType = tc === "s" ? "tv" : "movie";
        const uiPage = Math.max(1, Number(pageNum) || 1);
        let endpoint = "/discover/" + pathType;
        const params = { language: "de-DE", page: uiPage, include_adult: "false" };

        const mStr = String(mode || "trend").toLowerCase();
        const sortMap = {
          pop_desc: mStr === "pop" ? "vote_count.desc" : "popularity.desc",
          pop_asc: mStr === "pop" ? "vote_count.asc" : "popularity.asc",
          rating_desc: "vote_average.desc",
          rating_asc: "vote_average.asc",
          added_desc: tc === "s" ? "first_air_date.desc" : "primary_release_date.desc",
          added_asc: tc === "s" ? "first_air_date.asc" : "primary_release_date.asc",
          year_desc: tc === "s" ? "first_air_date.desc" : "primary_release_date.desc",
          year_asc: tc === "s" ? "first_air_date.asc" : "primary_release_date.asc",
          newest: tc === "s" ? "first_air_date.desc" : "primary_release_date.desc",
          oldest: tc === "s" ? "first_air_date.asc" : "primary_release_date.asc",
          title_asc: tc === "s" ? "name.asc" : "title.asc",
          title_desc: tc === "s" ? "name.desc" : "title.desc"
        };
        const rawSort = String(sort || "default");
        const effectiveSort = rawSort === "dir_asc"
          ? ((mStr === "top" || mStr === "gems" || mStr === "secret")
              ? "rating_asc"
              : ((mStr === "new" || mStr === "now_playing") ? "year_asc" : "pop_asc"))
          : rawSort;
        const gStr = String(genreId || "all").trim();
        const hasGenre = gStr && gStr !== "all" && /^\\d+$/.test(gStr);
        const cStr = String(companyId || "").trim();
        const hasCompany = Boolean(cStr && /^\\d+$/.test(cStr));
        const isRandomMode = mStr === "random";
        const hasUserFilters = applyUserSettingsToLocalTmdbDiscoverParamsClient(params, tc, genreId, companyId, Boolean(bypassFilters));
        const isNarrowFiltered = Boolean(hasGenre || hasCompany || hasUserFilters);

        if (isRandomMode) {
          const randomSortPool = tc === "s"
            ? ["popularity.desc", "vote_count.desc", "vote_average.desc", "first_air_date.desc"]
            : ["popularity.desc", "vote_count.desc", "vote_average.desc", "primary_release_date.desc"];
          params.sort_by = sortMap[effectiveSort] || randomSortPool[tpCryptoRandomIntClient(randomSortPool.length)];
          params["vote_count.gte"] = isNarrowFiltered ? 15 : 40;
          if (params.sort_by === "vote_average.desc" && !isNarrowFiltered) {
            params["vote_count.gte"] = 120;
          }
        } else if (mStr === "trend" && !hasGenre && !hasCompany && !hasUserFilters && (!effectiveSort || effectiveSort === "default" || effectiveSort === "pop_desc")) {
          endpoint = "/trending/" + pathType + "/week";
          delete params["primary_release_date.lte"];
          delete params["first_air_date.lte"];
        } else if ((mStr === "new" || mStr === "now_playing") && !hasGenre && !hasCompany && !hasUserFilters && (!effectiveSort || effectiveSort === "default")) {
          endpoint = tc === "s" ? "/tv/on_the_air" : "/movie/now_playing";
          delete params["primary_release_date.lte"];
          delete params["first_air_date.lte"];
          if (tc === "m") params.region = "DE";
        } else {
          params.sort_by = sortMap[effectiveSort] || (
            mStr === "top" || mStr === "gems" || mStr === "secret"
              ? "vote_average.desc"
              : (mStr === "pop"
                  ? "vote_count.desc"
                  : (mStr === "new" || mStr === "now_playing"
                      ? (tc === "s" ? "first_air_date.desc" : "primary_release_date.desc")
                      : "popularity.desc"))
          );
          const isRatingSortLocal = params.sort_by === "vote_average.desc" || params.sort_by === "vote_average.asc";
          if (mStr === "new" || mStr === "now_playing") {
            const minRecentStr = new Date(Date.now() - 150 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
            if (tc === "m" && !params["primary_release_date.gte"]) params["primary_release_date.gte"] = minRecentStr;
            if (tc === "s" && !params["first_air_date.gte"]) params["first_air_date.gte"] = minRecentStr;
            params["vote_count.gte"] = isRatingSortLocal ? 10 : 1;
          } else if (mStr === "pop" || mStr === "top") {
            params["vote_count.gte"] = 150;
          } else if (mStr === "secret" || mStr === "gems") {
            params["vote_average.gte"] = 7.2;
            params["vote_count.gte"] = 25;
            params["vote_count.lte"] = 650;
          } else {
            params["vote_count.gte"] = isRatingSortLocal ? 100 : 10;
          }
        }

        // Im direkten Browser-TMDB-Modus (0 Cloudflare-Worker-Requests!) laden wir 2 TMDB-Seiten parallel (= 40 Titel pro Ladevorgang,
        // TMDB liefert 20 Titel/Seite bis Seite 500 = 10.000 Titel).
        // Im Random-Modus samplen wir echt zufällig über alle verfügbaren TMDB-Seiten (bis Tiefe 45) statt nur Seite 1..5!
        const batchFactor = isRandomMode ? 1 : 2;
        let tmdbPageStart = (((uiPage - 1) * batchFactor) + 1);
        let randomMetaKey = "";
        let randomMetaEntry = null;
        if (isRandomMode) {
          const sigParams = { ...params };
          delete sigParams.page;
          randomMetaKey = endpoint + "|" + Object.keys(sigParams).sort().map(k => k + "=" + String(sigParams[k])).join("&");
          const cachedMeta = _tpLocalTmdbRandomMetaCache.get(randomMetaKey);
          if (cachedMeta && (Date.now() - cachedMeta.ts) < (10 * 60 * 1000) && cachedMeta.totalPages >= 1) {
            randomMetaEntry = cachedMeta;
          }
          if (uiPage > 1) {
            tmdbPageStart = uiPage;
          } else if (randomMetaEntry) {
            const maxDepth = Math.max(1, Math.min(randomMetaEntry.totalPages, isNarrowFiltered ? 25 : 45));
            const recentPages = Array.isArray(randomMetaEntry.recentPages) ? randomMetaEntry.recentPages : [];
            const freshPages = [];
            for (let p = 1; p <= maxDepth; p++) {
              if (!recentPages.includes(p)) freshPages.push(p);
            }
            const pagePool = freshPages.length > 0 ? freshPages : Array.from({ length: maxDepth }, (_, idx) => idx + 1);
            tmdbPageStart = pagePool[tpCryptoRandomIntClient(pagePool.length)];
          } else {
            tmdbPageStart = 1;
          }
        }

        if (tmdbPageStart > 500) {
          return { ok: true, _fromLocalTmdbFallback: true, items: [], totalPages: Math.ceil(500 / batchFactor), totalResults: 0, hasMore: false };
        }
        const firstParams = { ...params, page: tmdbPageStart };
        const secondPageNum = (!isRandomMode && (tmdbPageStart + 1) <= 500) ? (tmdbPageStart + 1) : 0;
        const reqTtlMs = isRandomMode ? (20 * 1000) : (5 * 60 * 1000);
        const [data1, data2] = await Promise.all([
          tpDirectTmdbFetchJsonClient(endpoint, firstParams, { ttlMs: reqTtlMs }),
          secondPageNum > 0
            ? tpDirectTmdbFetchJsonClient(endpoint, { ...params, page: secondPageNum }, { ttlMs: reqTtlMs }).catch(() => null)
            : Promise.resolve(null)
        ]);
        let data = data1;
        if (isRandomMode && data && Number(data.total_pages || 0) >= 1) {
          const learnedTotal = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
          const maxDepth = Math.max(1, Math.min(learnedTotal, isNarrowFiltered ? 25 : 45));
          const recentPages = (randomMetaEntry && Array.isArray(randomMetaEntry.recentPages)) ? randomMetaEntry.recentPages.slice() : [];
          // Wenn das der erste Probe-Aufruf auf Seite 1 war und es mehr als 1 Seite gibt, ziehe direkt eine echte zufällige Seite!
          if (!randomMetaEntry && tmdbPageStart === 1 && maxDepth > 1) {
            const deepPage = 1 + tpCryptoRandomIntClient(maxDepth);
            if (deepPage > 1) {
              const deepData = await tpDirectTmdbFetchJsonClient(endpoint, { ...params, page: deepPage }, { ttlMs: 15 * 1000 }).catch(() => null);
              if (deepData && Array.isArray(deepData.results) && deepData.results.length > 0) {
                data = deepData;
                tmdbPageStart = deepPage;
              }
            }
          }
          recentPages.push(tmdbPageStart);
          while (recentPages.length > Math.min(12, Math.max(2, maxDepth - 1))) recentPages.shift();
          if (_tpLocalTmdbRandomMetaCache.size > 40) {
            const oldestKey = _tpLocalTmdbRandomMetaCache.keys().next().value;
            if (oldestKey) _tpLocalTmdbRandomMetaCache.delete(oldestKey);
          }
          _tpLocalTmdbRandomMetaCache.set(randomMetaKey, { totalPages: learnedTotal, recentPages, ts: Date.now() });
        }
        if (isRandomMode && (!data || !Array.isArray(data.results) || data.results.length === 0) && firstParams.page > 1) {
          data = await tpDirectTmdbFetchJsonClient(endpoint, { ...params, page: 1 }, { ttlMs: 20 * 1000 });
        }
        if (!data || !Array.isArray(data.results)) return null;
        const rawMerged = [];
        const seenLocalIds = new Set();
        const excludeSet = (randomOpts && randomOpts.excludeKeys instanceof Set) ? randomOpts.excludeKeys : null;
        const appendUnique = (arr) => {
          if (!Array.isArray(arr)) return;
          for (let i = 0; i < arr.length; i++) {
            const r = arr[i];
            if (!r || !r.id || seenLocalIds.has(r.id)) continue;
            seenLocalIds.add(r.id);
            rawMerged.push(r);
          }
        };
        appendUnique(data.results);
        if (data2 && Array.isArray(data2.results) && tmdbPageStart < Math.min(500, Number(data.total_pages || 1))) {
          appendUnique(data2.results);
        }
        let items = rawMerged.map(r => mapLocalTmdbListItemClient(r, tc)).filter(Boolean);
        if (isRandomMode && items.length > 1) {
          tpCryptoShuffleArrayClient(items);
          if (excludeSet && excludeSet.size > 0) {
            const freshItems = items.filter(it => !excludeSet.has(tc + "_" + it.id));
            if (freshItems.length > 0) items = freshItems;
          }
        }
        const rawTmdbTotalPages = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
        const uiTotalPages = Math.max(1, Math.ceil(rawTmdbTotalPages / batchFactor));
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          items,
          totalPages: uiTotalPages,
          totalResults: Number(data.total_results || items.length),
          hasMore: uiPage < uiTotalPages
        };
      }

      async function fetchLocalTmdbDiscoverIntersectedWithV1Client(typeCode, genreId, mode, sort, startUiPage, companyId, bypassFilters, localFilterOpts) {
        const tc = typeCode === "s" ? "s" : "m";
        const startP = Math.max(1, Number(startUiPage) || 1);
        const maxBatches = 5;
        const targetMatches = 24;
        const collected = [];
        const seenIds = new Set();
        let scanPage = startP;
        let lastTotalPages = 1;
        let reachedEnd = false;

        for (let b = 0; b < maxBatches; b++) {
          const pageRes = await fetchLocalTmdbDiscoverFallbackClient(tc, genreId, mode, sort, scanPage, companyId, bypassFilters);
          if (!pageRes || pageRes.ok === false || !Array.isArray(pageRes.items)) {
            if (b === 0) return null;
            reachedEnd = true;
            break;
          }
          lastTotalPages = Math.max(1, Number(pageRes.totalPages || 1));
          for (let i = 0; i < pageRes.items.length; i++) {
            const it = pageRes.items[i];
            if (!it || !it.id || seenIds.has(it.id)) continue;
            const matched = typeof doesItemMatchLocalStreamFiltersClient === "function"
              ? doesItemMatchLocalStreamFiltersClient(it, tc, localFilterOpts)
              : null;
            if (matched) {
              seenIds.add(it.id);
              collected.push(matched);
            }
          }
          scanPage += 1;
          if (!pageRes.hasMore || scanPage > lastTotalPages || pageRes.items.length === 0) {
            reachedEnd = true;
            break;
          }
          if (collected.length >= targetMatches) break;
        }

        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          _isIntersectionResult: true,
          _nextScanUiPage: scanPage,
          items: collected,
          totalPages: reachedEnd ? Math.max(1, startP) : Math.max(startP + 1, lastTotalPages),
          totalResults: collected.length,
          hasMore: !reachedEnd && scanPage <= lastTotalPages
        };
      }
      window.fetchLocalTmdbDiscoverIntersectedWithV1Client = fetchLocalTmdbDiscoverIntersectedWithV1Client;

      const _tpLocalTmdbProvMetaCache = new Map();

      async function fetchLocalTmdbProviderAndStudioMetaClient(tc, tmdbId, needsStudios) {
        const numId = Number(tmdbId);
        if (!Number.isInteger(numId) || numId <= 0) return null;
        const typeKey = tc === "s" ? "s" : "m";
        const wantStudios = Boolean(needsStudios);
        const cacheKey = typeKey + "_" + numId;
        const cached = _tpLocalTmdbProvMetaCache.get(cacheKey);
        if (cached && (Date.now() - cached.ts) < 30 * 60 * 1000 && (!wantStudios || cached.hasStudios)) {
          return cached.data;
        }
        const pathType = typeKey === "s" ? "tv" : "movie";
        const providerIds = new Set();
        const companyIds = new Set();
        const addProvList = (arr) => {
          if (!Array.isArray(arr)) return;
          for (let i = 0; i < arr.length; i++) {
            const pid = Number(arr[i] && arr[i].provider_id);
            if (Number.isFinite(pid) && pid > 0) providerIds.add(pid);
          }
        };

        if (!wantStudios) {
          // Direkt-Endpunkt /movie|tv/{id}/watch/providers (klein, blitzschnell, 100% eindeutig ohne append_to_response-Encoding)
          const wp = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId + "/watch/providers", {}, {
            ttlMs: 30 * 60 * 1000
          }).catch(() => null);
          if (!wp || typeof wp !== "object") return null;
          const deProv = wp.results && wp.results.DE ? wp.results.DE : null;
          if (deProv) {
            addProvList(deProv.flatrate);
            addProvList(deProv.free);
            addProvList(deProv.ads);
          }
        } else {
          const det = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId, {
            language: "de-DE",
            append_to_response: "watch/providers"
          }, { ttlMs: 30 * 60 * 1000 }).catch(() => null);
          if (!det || typeof det !== "object") return null;
          const deProv = det["watch/providers"] && det["watch/providers"].results && det["watch/providers"].results.DE
            ? det["watch/providers"].results.DE
            : null;
          if (deProv) {
            addProvList(deProv.flatrate);
            addProvList(deProv.free);
            addProvList(deProv.ads);
          }
          if (Array.isArray(det.production_companies)) {
            for (let i = 0; i < det.production_companies.length; i++) {
              const cid = Number(det.production_companies[i] && det.production_companies[i].id);
              if (Number.isFinite(cid) && cid > 0) companyIds.add(cid);
            }
          }
          if (Array.isArray(det.networks)) {
            for (let i = 0; i < det.networks.length; i++) {
              const nid = Number(det.networks[i] && det.networks[i].id);
              if (Number.isFinite(nid) && nid > 0) companyIds.add(nid);
            }
          }
        }

        const metaOut = {
          providerIds: Array.from(providerIds),
          companyIds: Array.from(companyIds)
        };
        if (_tpLocalTmdbProvMetaCache.size > 400) {
          const oldest = _tpLocalTmdbProvMetaCache.keys().next().value;
          if (oldest !== undefined) _tpLocalTmdbProvMetaCache.delete(oldest);
        }
        _tpLocalTmdbProvMetaCache.set(cacheKey, { ts: Date.now(), hasStudios: wantStudios, data: metaOut });
        return metaOut;
      }
      window.fetchLocalTmdbProviderAndStudioMetaClient = fetchLocalTmdbProviderAndStudioMetaClient;

      async function fetchLocalTmdbSearchFallbackClient(query, scope, pageNum, opts) {
        const cleanQ = String(query || "").trim();
        if (!cleanQ) return null;
        const p = Math.max(1, Number(pageNum) || 1);
        const sc = String(scope || "all").toLowerCase();

        if (sc === "collection") {
          const data = await tpDirectTmdbFetchJsonClient("/search/collection", {
            query: cleanQ,
            language: "de-DE",
            include_adult: "false",
            page: p
          }, { ttlMs: 5 * 60 * 1000 });
          if (!data || !Array.isArray(data.results)) return null;
          const collections = data.results
            .filter(c => c && Number(c.id) > 0 && c.name)
            .slice(0, 20)
            .map(c => ({
              id: Number(c.id),
              name: String(c.name || "").trim(),
              poster_path: String(c.poster_path || "").trim(),
              backdrop_path: String(c.backdrop_path || "").trim(),
              overview: String(c.overview || "").trim()
            }));
          const totalPages = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
          return {
            ok: true,
            _fromLocalTmdbFallback: true,
            items: [],
            persons: [],
            collections,
            universes: [],
            studios: [],
            filteredOutCount: 0,
            totalPages,
            totalResults: Number(data.total_results || collections.length),
            hasMore: p < totalPages
          };
        }

        if (sc === "person") {
          const data = await tpDirectTmdbFetchJsonClient("/search/person", {
            query: cleanQ,
            language: "de-DE",
            include_adult: "false",
            page: p
          }, { ttlMs: 5 * 60 * 1000 });
          if (!data || !Array.isArray(data.results)) return null;
          const persons = data.results
            .filter(r => r && Number(r.id) > 0 && r.name)
            .slice(0, 20)
            .map(r => ({
              id: Number(r.id),
              name: String(r.name || "").trim(),
              profile_path: String(r.profile_path || "").trim(),
              known_for: String(r.known_for_department || ""),
              known_for_department: String(r.known_for_department || "")
            }));
          const totalPages = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
          return {
            ok: true,
            _fromLocalTmdbFallback: true,
            items: [],
            persons,
            collections: [],
            universes: [],
            studios: [],
            filteredOutCount: 0,
            totalPages,
            totalResults: Number(data.total_results || persons.length),
            hasMore: p < totalPages
          };
        }

        const isSeriesScope = sc === "s" || sc === "tv" || sc === "series";
        const endpoint = sc === "m" || sc === "movie"
          ? "/search/movie"
          : (isSeriesScope ? "/search/tv" : "/search/multi");
        const data = await tpDirectTmdbFetchJsonClient(endpoint, {
          query: cleanQ,
          language: "de-DE",
          include_adult: "false",
          page: p
        }, { ttlMs: 3 * 60 * 1000 });
        if (!data || !Array.isArray(data.results)) return null;
        const fallbackTc = isSeriesScope ? "s" : "m";
        let items = [];
        const persons = [];
        for (const r of data.results) {
          if (!r || !r.id) continue;
          if (String(r.media_type || "").toLowerCase() === "person") {
            persons.push({
              id: Number(r.id),
              name: String(r.name || "").trim(),
              profile_path: String(r.profile_path || "").trim(),
              known_for: String(r.known_for_department || ""),
              known_for_department: String(r.known_for_department || "")
            });
            continue;
          }
          const mapped = mapLocalTmdbListItemClient(r, fallbackTc);
          if (mapped) items.push(mapped);
        }

        let filteredOutCount = 0;
        let providerFallbackUsed = false;
        let providerFallbackLabel = "";
        let appliedStrictSearchFilter = false;
        const applyUserFilters = Boolean(opts && opts.applyUserFilters);
        const bypassFilters = Boolean(opts && opts.bypassFilters);
        if (applyUserFilters && !bypassFilters && items.length > 0 && state && state.settings && typeof state.settings === "object") {
          const s = state.settings;
          const showUnreleased = Boolean(s.showUnreleased);
          const todayStr = showUnreleased ? "" : new Date().toISOString().slice(0, 10);
          const filtersOn = s.filtersActive !== false;

          const buildGenreIdsForType = (tc) => {
            const genreMapObj = tc === "s" ? (SERIES_GENRES_CLIENT || {}) : (MOVIE_GENRES_CLIENT || {});
            const resolveIds = (namesArr) => {
              const out = new Set();
              if (!Array.isArray(namesArr) || namesArr.length === 0) return out;
              const needles = new Set();
              for (let i = 0; i < namesArr.length; i++) {
                const raw = String(namesArr[i] || "").trim();
                if (!raw) continue;
                needles.add(raw.toLowerCase());
                if (typeof normalizeGenreNameForClient === "function") {
                  const mapped = String(normalizeGenreNameForClient(raw, tc) || "").trim();
                  if (mapped) needles.add(mapped.toLowerCase());
                }
              }
              for (const [gNameRaw, gIdRaw] of Object.entries(genreMapObj)) {
                const gName = String(gNameRaw || "").trim().toLowerCase();
                const gNum = Number(gIdRaw);
                if (gName && needles.has(gName) && Number.isFinite(gNum) && gNum > 0) out.add(gNum);
              }
              return out;
            };
            const inc = resolveIds(s.includedGenres);
            const exc = resolveIds(s.excludedGenres);
            for (const id of inc) exc.delete(id);
            return { inc, exc };
          };

          const mGenres = filtersOn ? buildGenreIdsForType("m") : { inc: new Set(), exc: new Set() };
          const sGenres = filtersOn ? buildGenreIdsForType("s") : { inc: new Set(), exc: new Set() };
          const incEras = filtersOn && Array.isArray(s.includedEras) ? s.includedEras : [];
          const excEras = filtersOn && Array.isArray(s.excludedEras) ? s.excludedEras : [];
          const eraOpts = Array.isArray(ERA_OPTIONS_CLIENT) ? ERA_OPTIONS_CLIENT : [];
          const incEraRanges = incEras.length > 0 ? eraOpts.filter(e => e && incEras.includes(e.id) && !excEras.includes(e.id)) : [];
          const excEraRanges = excEras.length > 0 ? eraOpts.filter(e => e && excEras.includes(e.id)) : [];

          const beforeLen = items.length;
          items = items.filter(it => {
            const rawDate = String(it.release_date || it.first_air_date || "").trim();
            if (todayStr && rawDate.length >= 10 && rawDate.slice(0, 10) > todayStr) return false;
            if (incEraRanges.length > 0 || excEraRanges.length > 0) {
              const yr = Number(rawDate.slice(0, 4) || 0);
              if (incEraRanges.length > 0 && (!yr || !incEraRanges.some(er => yr >= Number(er.min || 0) && yr <= Number(er.max || 9999)))) return false;
              if (excEraRanges.length > 0 && yr > 0 && excEraRanges.some(er => yr >= Number(er.min || 0) && yr <= Number(er.max || 9999))) return false;
            }
            const gSet = it.typeCode === "s" ? sGenres : mGenres;
            if (gSet.inc.size > 0 || gSet.exc.size > 0) {
              const gIds = Array.isArray(it.genre_ids) ? it.genre_ids.map(Number) : [];
              if (gSet.inc.size > 0 && !gIds.some(id => gSet.inc.has(id))) return false;
              if (gSet.exc.size > 0 && gIds.some(id => gSet.exc.has(id))) return false;
            }
            return true;
          });

          // Lokale Stream-Filter (VIP / Qualität / DE) vorab anwenden, damit wir nur relevante Kandidaten auf Anbieter prüfen
          const activeQualitySrch = typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : "");
          const ignoreOnlyVipOpt = Boolean(opts && opts.ignoreOnlyVip);
          const effectiveOnlyVipSrch = Boolean(!ignoreOnlyVipOpt && s.onlyVipStreams);
          const hasLocalStreamSrch = Boolean(effectiveOnlyVipSrch || activeQualitySrch || s.quickFilterDe);
          if (hasLocalStreamSrch) appliedStrictSearchFilter = true;
          if (hasLocalStreamSrch && items.length > 0 && typeof doesItemMatchLocalStreamFiltersClient === "function") {
            const matchedLocal = [];
            for (let i = 0; i < items.length; i++) {
              const m = doesItemMatchLocalStreamFiltersClient(items[i], items[i].typeCode || fallbackTc, {
                requireVip: true,
                quality: activeQualitySrch,
                onlyDe: Boolean(s.quickFilterDe)
              });
              if (m) matchedLocal.push(m);
            }
            items = matchedLocal;
          }

          // Simultan-Prüfung für Streaming-Anbieter (z. B. Netflix / Disney+, oder Meine Abos: VIP ODER Netflix) & Studios inkl. Fallback
          const normPlat = (v) => (typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient(v) : String(v || "").trim().toLowerCase());
          const incPlats = filtersOn && Array.isArray(s.includedPlatforms) ? Array.from(new Set(s.includedPlatforms.map(normPlat).filter(Boolean))) : [];
          const excPlats = filtersOn && Array.isArray(s.excludedPlatforms) ? Array.from(new Set(s.excludedPlatforms.map(normPlat).filter(Boolean))) : [];
          const incStudios = filtersOn && Array.isArray(s.includedStudios) ? s.includedStudios.filter(Boolean) : [];
          const excStudios = filtersOn && Array.isArray(s.excludedStudios) ? s.excludedStudios.filter(Boolean) : [];
          const needsStudiosCheck = incStudios.length > 0 || excStudios.length > 0;
          const needsProvCheck = incPlats.length > 0 || excPlats.length > 0 || needsStudiosCheck;
          const canUseVipUnionSrch = Boolean(
            (typeof canDisplayVipGreenDotClient === "function" && canDisplayVipGreenDotClient()) ||
            (typeof isCurrentUserVip === "function" && isCurrentUserVip())
          );
          const allowVipUnionMatch = Boolean(canUseVipUnionSrch && s.ownedVipUnion && !hasLocalStreamSrch && incPlats.length > 0);
          if (needsProvCheck) appliedStrictSearchFilter = true;

          if (needsProvCheck && items.length > 0) {
            const incProvIds = new Set();
            const excProvIds = new Set();
            if (Array.isArray(PLATFORM_OPTIONS_CLIENT)) {
              PLATFORM_OPTIONS_CLIENT.forEach(pl => {
                if (!pl || !Array.isArray(pl.providerIds)) return;
                if (incPlats.includes(pl.id)) pl.providerIds.forEach(pid => incProvIds.add(Number(pid)));
                if (excPlats.includes(pl.id)) pl.providerIds.forEach(pid => excProvIds.add(Number(pid)));
              });
            }
            const incCompIds = new Set();
            const excCompIds = new Set();
            if (Array.isArray(STUDIO_OPTIONS_CLIENT)) {
              STUDIO_OPTIONS_CLIENT.forEach(st => {
                if (!st || !Array.isArray(st.companyIds)) return;
                if (incStudios.includes(st.id)) st.companyIds.forEach(cid => incCompIds.add(Number(cid)));
                if (excStudios.includes(st.id)) st.companyIds.forEach(cid => excCompIds.add(Number(cid)));
              });
            }

            const preProviderItems = items.slice();
            const toVerify = preProviderItems.slice(0, 18);
            const verifiedItems = [];
            for (let offset = 0; offset < toVerify.length; offset += 6) {
              const chunk = toVerify.slice(offset, offset + 6);
              const metas = await Promise.all(
                chunk.map(it => fetchLocalTmdbProviderAndStudioMetaClient(it.typeCode || fallbackTc, it.id, needsStudiosCheck))
              );
              for (let j = 0; j < chunk.length; j++) {
                const it = chunk[j];
                const meta = metas[j];
                const pIds = (meta && Array.isArray(meta.providerIds)) ? meta.providerIds : [];
                const cIds = (meta && Array.isArray(meta.companyIds)) ? meta.companyIds : [];
                if (excProvIds.size > 0 && pIds.some(pid => excProvIds.has(Number(pid)))) continue;
                if (incCompIds.size > 0 && !cIds.some(cid => incCompIds.has(Number(cid)))) continue;
                if (excCompIds.size > 0 && cIds.some(cid => excCompIds.has(Number(cid)))) continue;
                const matchedProvider = incProvIds.size === 0 || pIds.some(pid => incProvIds.has(Number(pid)));
                const matchedVipUnion = allowVipUnionMatch && typeof doesItemMatchLocalStreamFiltersClient === "function"
                  ? Boolean(doesItemMatchLocalStreamFiltersClient(it, it.typeCode || fallbackTc, { requireVip: true }))
                  : false;
                if (!matchedProvider && !matchedVipUnion) continue;
                verifiedItems.push(it);
              }
            }
            if (verifiedItems.length > 0) {
              items = verifiedItems;
            } else if (preProviderItems.length > 0 && incPlats.length > 0 && !(opts && opts.noProviderFallback)) {
              // Sauberer Fallback: Wenn der Titel z. B. nicht bei Netflix/Meine Abos verfügbar ist, trotzdem Treffer anzeigen + transparenten Hinweis einblenden
              providerFallbackUsed = true;
              const platNames = incPlats
                .map(id => (typeof getPlatformDisplayLabelClient === "function" ? getPlatformDisplayLabelClient(id) : id))
                .join(", ");
              providerFallbackLabel = allowVipUnionMatch ? ("VIP-Katalog, " + platNames) : platNames;
              items = preProviderItems;
            } else {
              items = verifiedItems;
            }
          }
          filteredOutCount = Math.max(0, beforeLen - items.length);
        }

        const sortOpt = String((opts && opts.sort) || "default").toLowerCase();
        if (applyUserFilters && sortOpt && sortOpt !== "default" && items.length > 1) {
          const effSort = sortOpt === "dir_asc" ? "pop_asc" : sortOpt;
          const getYr = (it) => Number(String(it.release_date || it.first_air_date || "").slice(0, 4) || 0);
          items.sort((a, b) => {
            if (effSort === "pop_desc") return (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
            if (effSort === "pop_asc") return (Number(a.popularity) || 0) - (Number(b.popularity) || 0);
            if (effSort === "rating_desc" || effSort === "rating") return (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0);
            if (effSort === "rating_asc") return (Number(a.vote_average) || 0) - (Number(b.vote_average) || 0);
            if (effSort === "year_desc" || effSort === "newest" || effSort === "year") return getYr(b) - getYr(a);
            if (effSort === "year_asc" || effSort === "oldest") return (getYr(a) || 9999) - (getYr(b) || 9999);
            if (effSort === "title_asc" || effSort === "title") return String(a.title || a.name || "").localeCompare(String(b.title || b.name || ""), "de");
            return 0;
          });
        }

        const totalPages = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
        const effectiveTotalResults = (providerFallbackUsed || appliedStrictSearchFilter)
          ? items.length
          : Number(data.total_results || items.length);
        const effectiveTotalPages = providerFallbackUsed
          ? 1
          : (appliedStrictSearchFilter ? (p < totalPages && items.length > 0 ? Math.min(totalPages, p + 1) : p) : totalPages);
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          _providerFallbackUsed: providerFallbackUsed,
          _providerFallbackLabel: providerFallbackLabel,
          items,
          persons: persons.slice(0, 6),
          collections: [],
          universes: [],
          studios: [],
          filteredOutCount,
          totalPages: effectiveTotalPages,
          totalResults: effectiveTotalResults,
          hasMore: !providerFallbackUsed && p < effectiveTotalPages
        };
      }

      async function fetchLocalTmdbSimilarFallbackClient(typeCode, rawId) {
        const numId = Number(rawId);
        if (!Number.isInteger(numId) || numId <= 0 || numId >= 8000000) return null;
        const tc = typeCode === "s" ? "s" : "m";
        const pathType = tc === "s" ? "tv" : "movie";
        let data = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId + "/recommendations", { language: "de-DE", page: 1 }, { ttlMs: 15 * 60 * 1000 });
        if (!data || !Array.isArray(data.results) || data.results.length === 0) {
          data = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId + "/similar", { language: "de-DE", page: 1 }, { ttlMs: 15 * 60 * 1000 });
        }
        if (!data || !Array.isArray(data.results)) return null;
        const items = data.results.slice(0, 16).map(r => mapLocalTmdbListItemClient(r, tc)).filter(Boolean);
        return { ok: true, _fromLocalTmdbFallback: true, items };
      }

      async function fetchLocalTmdbCollectionFallbackClient(colId) {
        const cid = Number(colId);
        if (!Number.isInteger(cid) || cid <= 0) return null;
        const data = await tpDirectTmdbFetchJsonClient("/collection/" + cid, { language: "de-DE" }, { ttlMs: 30 * 60 * 1000 });
        if (!data || !Array.isArray(data.parts)) return null;
        const items = data.parts
          .map(r => mapLocalTmdbListItemClient(r, "m"))
          .filter(Boolean)
          .sort((a, b) => String(a.release_date || "9999").localeCompare(String(b.release_date || "9999")));
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          id: Number(data.id || cid),
          name: String(data.name || ""),
          overview: String(data.overview || ""),
          poster_path: String(data.poster_path || ""),
          backdrop_path: String(data.backdrop_path || ""),
          items
        };
      }

      async function fetchLocalTmdbCollectionSearchFallbackClient(query) {
        const cleanQ = String(query || "").trim();
        if (!cleanQ) return { ok: true, _fromLocalTmdbFallback: true, results: [] };
        const data = await tpDirectTmdbFetchJsonClient("/search/collection", {
          query: cleanQ,
          language: "de-DE",
          include_adult: "false",
          page: 1
        }, { ttlMs: 10 * 60 * 1000 });
        if (!data || !Array.isArray(data.results)) return null;
        const results = data.results
          .filter(c => c && Number(c.id) > 0 && c.name)
          .slice(0, 20)
          .map(c => ({
            id: Number(c.id),
            name: String(c.name || "").trim(),
            poster_path: String(c.poster_path || "").trim(),
            backdrop_path: String(c.backdrop_path || "").trim(),
            overview: String(c.overview || "").trim()
          }));
        return { ok: true, _fromLocalTmdbFallback: true, results };
      }

      async function fetchLocalTmdbUniverseFallbackClient(uniId) {
        const cleanId = String(uniId || "").trim();
        const uni = (CINEMATIC_UNIVERSES_CLIENT || []).find(u => u && String(u.id) === cleanId);
        if (!uni) return null;
        const colIds = Array.isArray(uni.collectionIds) ? uni.collectionIds : [];
        const movIds = Array.isArray(uni.movieIds || uni.extraMovieIds) ? (uni.movieIds || uni.extraMovieIds) : [];
        const byId = new Map();
        const pushMovieRaw = (raw) => {
          if (!raw || !raw.id) return;
          const numId = Number(raw.id);
          if (!Number.isInteger(numId) || numId <= 0 || byId.has(numId)) return;
          let mapped = raw._fromLocalTmdbFallback ? raw : mapLocalTmdbListItemClient(raw, "m");
          if (!mapped) return;
          if (typeof enrichUiItemWithTelePortV1BadgeClient === "function") {
            mapped = enrichUiItemWithTelePortV1BadgeClient(mapped, "m");
          }
          byId.set(numId, mapped);
        };

        for (let i = 0; i < colIds.length; i += 4) {
          const batch = colIds.slice(i, i + 4);
          const batchRes = await Promise.all(batch.map(cid => fetchLocalTmdbCollectionFallbackClient(cid).catch(() => null)));
          for (const col of batchRes) {
            if (col && Array.isArray(col.items)) {
              for (const it of col.items) pushMovieRaw(it);
            }
          }
        }

        if (uni.discoverParams) {
          const maxPages = Math.max(1, Math.min(2, Number(uni.discoverPages || 2)));
          const extraParams = {};
          try {
            const sp = new URLSearchParams(String(uni.discoverParams));
            sp.forEach((v, k) => { extraParams[k] = v; });
          } catch (_e) {}
          for (let p = 1; p <= maxPages; p++) {
            const dData = await tpDirectTmdbFetchJsonClient("/discover/movie", {
              language: "de-DE",
              include_adult: "false",
              ...extraParams,
              page: p
            }, { ttlMs: 30 * 60 * 1000 }).catch(() => null);
            if (!dData || !Array.isArray(dData.results) || dData.results.length === 0) break;
            for (const r of dData.results) pushMovieRaw(r);
            if (dData.results.length < 20) break;
          }
        }

        const missingMovIds = movIds.map(Number).filter(mid => Number.isInteger(mid) && mid > 0 && !byId.has(mid)).slice(0, 12);
        for (let i = 0; i < missingMovIds.length; i += 4) {
          const batch = missingMovIds.slice(i, i + 4);
          const batchRes = await Promise.all(batch.map(mid => tpDirectTmdbFetchJsonClient("/movie/" + mid, { language: "de-DE" }, { ttlMs: 30 * 60 * 1000 }).catch(() => null)));
          for (const m of batchRes) {
            if (m && m.id) pushMovieRaw(m);
          }
        }

        const items = Array.from(byId.values()).sort((a, b) => String(a.release_date || "9999").localeCompare(String(b.release_date || "9999")));
        if (items.length === 0) return null;
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          id: uni.id,
          name: String(uni.name || "Filmuniversum"),
          icon: String(uni.icon || "🌌"),
          category: String(uni.category || "universe"),
          defaultSort: String(uni.defaultSort || "year_asc"),
          items
        };
      }

      async function fetchLocalTmdbLogoFallbackClient(typeCode, rawId) {
        const numId = Number(rawId);
        if (!Number.isInteger(numId) || numId <= 0 || numId >= 8000000) return null;
        const pathType = typeCode === "s" ? "tv" : "movie";
        const data = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId + "/images", { include_image_language: "de,en,null" }, { ttlMs: 30 * 60 * 1000 });
        if (!data) return null;
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          logo_path: pickBestClearLogoFromTmdbImagesClient(data)
        };
      }

      async function fetchLocalTmdbPersonCreditsFallbackClient(personId, personName) {
        let pid = Number(personId);
        const cleanName = String(personName || "").trim();
        if (!Number.isInteger(pid) || pid <= 0) {
          if (!cleanName) return null;
          const searchData = await tpDirectTmdbFetchJsonClient("/search/person", {
            query: cleanName,
            language: "de-DE",
            include_adult: "false",
            page: 1
          }, { ttlMs: 10 * 60 * 1000 });
          const firstMatch = searchData && Array.isArray(searchData.results)
            ? searchData.results.find(r => r && Number(r.id) > 0)
            : null;
          if (!firstMatch) return null;
          pid = Number(firstMatch.id);
        }
        const data = await tpDirectTmdbFetchJsonClient("/person/" + pid, {
          language: "de-DE",
          append_to_response: "combined_credits"
        }, { ttlMs: 15 * 60 * 1000 });
        if (!data || !data.id) return null;
        let bioText = String(data.biography || "").trim();
        if (!bioText) {
          const enData = await tpDirectTmdbFetchJsonClient("/person/" + pid, { language: "en-US" }, { ttlMs: 30 * 60 * 1000 }).catch(() => null);
          if (enData && enData.biography) bioText = String(enData.biography || "").trim();
        }
        const credits = data.combined_credits && typeof data.combined_credits === "object" ? data.combined_credits : {};
        const rawEntries = [
          ...(Array.isArray(credits.cast) ? credits.cast : []),
          ...(Array.isArray(credits.crew) ? credits.crew : [])
        ];
        const seenKeys = new Set();
        const items = [];
        for (const raw of rawEntries) {
          if (!raw || !raw.id) continue;
          const mt = String(raw.media_type || "").toLowerCase();
          if (mt !== "movie" && mt !== "tv") continue;
          const tc = mt === "tv" ? "s" : "m";
          const dedupKey = tc + "_" + Number(raw.id);
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);
          let mapped = mapLocalTmdbListItemClient(raw, tc);
          if (!mapped) continue;
          if (typeof enrichUiItemWithTelePortV1BadgeClient === "function") {
            mapped = enrichUiItemWithTelePortV1BadgeClient(mapped, tc);
          }
          items.push(mapped);
        }
        items.sort((a, b) => {
          const pDiff = (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
          if (pDiff !== 0) return pDiff;
          return (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0);
        });
        const resolvedName = String(data.name || cleanName || "Person").trim();
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          personName: resolvedName,
          persons: [{
            id: Number(data.id),
            name: resolvedName,
            profile_path: String(data.profile_path || "").trim(),
            biography: bioText,
            birthday: String(data.birthday || "").trim(),
            place_of_birth: String(data.place_of_birth || "").trim(),
            known_for_department: String(data.known_for_department || "").trim()
          }],
          items: items.slice(0, 80)
        };
      }

      async function fetchLocalTmdbCoverHealFallbackClient(typeCode, rawId, size, brokenUrl) {
        const numId = Number(rawId);
        if (!Number.isInteger(numId) || numId <= 0 || numId >= 8000000) return "";
        const pathType = typeCode === "s" ? "tv" : "movie";
        const allowedSizes = { w92: 1, w154: 1, w185: 1, w342: 1, w500: 1, w780: 1 };
        const safeSize = allowedSizes[String(size || "").trim()] ? String(size).trim() : "w342";
        const brokenClean = String(brokenUrl || "").split("?")[0].trim();
        const brokenFile = brokenClean ? String(brokenClean.split("/").pop() || "").trim() : "";
        const data = await tpDirectTmdbFetchJsonClient("/" + pathType + "/" + numId, {
          language: "de-DE",
          append_to_response: "images",
          include_image_language: "de,en,null"
        }, { ttlMs: 30 * 60 * 1000 });
        if (!data) return "";
        const candidates = [];
        if (typeof data.poster_path === "string" && data.poster_path.startsWith("/")) {
          candidates.push(data.poster_path.trim());
        }
        const imgPosters = data.images && Array.isArray(data.images.posters) ? data.images.posters : [];
        for (const p of imgPosters) {
          if (p && typeof p.file_path === "string" && p.file_path.startsWith("/")) {
            candidates.push(p.file_path.trim());
          }
        }
        let chosen = "";
        for (const c of candidates) {
          const fname = String(c.split("/").pop() || "").trim();
          if (!fname) continue;
          if (!brokenFile || fname !== brokenFile) {
            chosen = c;
            break;
          }
        }
        if (!chosen) return "";
        return "https://image.tmdb.org/t/p/" + safeSize + chosen;
      }

      function onLocalTmdbKeyInputClient(contextId) {
        const inp = document.getElementById("tpLocalTmdbKeyInp_" + contextId);
        const hintEl = document.getElementById("tpLocalTmdbLiveHint_" + contextId);
        const saveBtn = document.getElementById("tpLocalTmdbSaveBtn_" + contextId);
        const testBtn = document.getElementById("tpLocalTmdbTestBtn_" + contextId);
        if (!inp) return;
        const v = validateTmdbApiKeyClient(inp.value);
        if (hintEl) {
          if (!v.clean) {
            hintEl.style.color = "var(--muted)";
            hintEl.textContent = "Unterstützt TMDB v3 API-Key (32 Hex-Zeichen) und v4 Read Access Token (JWT). Bleibt verschlüsselt lokal auf diesem Gerät.";
          } else if (v.valid) {
            hintEl.style.color = "#34d399";
            hintEl.textContent = "✓ Format gültig (" + (v.keyType === "v4" ? "TMDB v4 Read Access Token" : "TMDB v3 API-Key") + ").";
          } else {
            hintEl.style.color = "#fbbf24";
            hintEl.textContent = "⚠️ " + v.error;
          }
        }
        if (saveBtn) {
          saveBtn.setAttribute("aria-disabled", v.valid ? "false" : "true");
          saveBtn.style.opacity = v.valid ? "" : "0.78";
        }
        if (testBtn) {
          testBtn.setAttribute("aria-disabled", v.valid ? "false" : "true");
          testBtn.style.opacity = v.valid ? "" : "0.78";
        }
      }

      let _tpLocalTmdbFormActionInFlight = false;
      async function testLocalTmdbKeyFromFormClient(contextId) {
        if (_tpLocalTmdbFormActionInFlight) return;
        const inp = document.getElementById("tpLocalTmdbKeyInp_" + contextId);
        const fbEl = document.getElementById("tpLocalTmdbFeedback_" + contextId);
        const testBtn = document.getElementById("tpLocalTmdbTestBtn_" + contextId);
        if (!inp) return;
        const raw = String(inp.value || "").trim();
        const v = validateTmdbApiKeyClient(raw);
        if (!v.valid) {
          if (fbEl) { fbEl.style.color = "#f87171"; fbEl.textContent = "⚠️ " + v.error; }
          return;
        }
        _tpLocalTmdbFormActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(testBtn, true, "Prüfe…");
        } else if (testBtn) {
          testBtn.disabled = true;
        }
        if (fbEl) { fbEl.style.color = "#fbbf24"; fbEl.textContent = "⏳ Prüfe Key direkt bei TMDB…"; }
        try {
          const probe = await probeLocalTmdbApiKeyLiveClient(v.clean);
          if (fbEl) {
            if (probe.ok) {
              fbEl.style.color = "#34d399";
              fbEl.textContent = "✅ TMDB-Key ist gültig & sofort einsatzbereit (" + (probe.keyType === "v4" ? "v4 Token" : "v3 Key") + ").";
            } else {
              fbEl.style.color = "#f87171";
              fbEl.textContent = "❌ " + (probe.error || "Key-Prüfung fehlgeschlagen.");
            }
          }
        } finally {
          _tpLocalTmdbFormActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(testBtn, false);
          } else if (testBtn) {
            testBtn.disabled = false;
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        }
      }

      async function saveLocalTmdbKeyFromFormClient(contextId) {
        if (_tpLocalTmdbFormActionInFlight) return;
        const inp = document.getElementById("tpLocalTmdbKeyInp_" + contextId);
        const fbEl = document.getElementById("tpLocalTmdbFeedback_" + contextId);
        const saveBtn = document.getElementById("tpLocalTmdbSaveBtn_" + contextId);
        if (!inp) return;
        const v = validateTmdbApiKeyClient(inp.value);
        inp.value = v.clean;
        if (!v.valid) {
          if (fbEl) { fbEl.style.color = "#f87171"; fbEl.textContent = "⚠️ " + v.error; }
          return;
        }
        _tpLocalTmdbFormActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(saveBtn, true, "Wird gespeichert…");
        } else if (saveBtn) {
          saveBtn.disabled = true;
        }
        if (fbEl) { fbEl.style.color = "#fbbf24"; fbEl.textContent = "⏳ Verschlüssele & speichere TMDB-Key lokal…"; }
        try {
          await saveLocalTmdbApiKeyClient(v.clean);
          showHudToast("✅ Lokaler TMDB-Fallback verschlüsselt auf diesem Gerät gespeichert.");
          if (contextId === "modal") {
            const cb = _tpLocalTmdbModalOnSavedCb;
            closeLocalTmdbFallbackModalClient(false);
            if (typeof cb === "function") {
              try { cb(); } catch (_e) {}
            }
          } else {
            rerenderMountedLocalTmdbCardsClient();
          }
        } catch (err) {
          if (fbEl) {
            fbEl.style.color = "#f87171";
            fbEl.textContent = "❌ " + (err?.message || "Fehler beim lokalen Speichern.");
          }
        } finally {
          _tpLocalTmdbFormActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(saveBtn, false);
          } else if (saveBtn && saveBtn.isConnected) {
            saveBtn.disabled = false;
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        }
      }

      async function removeLocalTmdbKeyFromFormClient(contextId, btnEl) {
        if (_tpLocalTmdbFormActionInFlight) return;
        const fbEl = document.getElementById("tpLocalTmdbFeedback_" + contextId);
        _tpLocalTmdbFormActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Wird entfernt…");
        }
        if (fbEl) { fbEl.style.color = "#fbbf24"; fbEl.textContent = "Entferne lokalen TMDB-Key…"; }
        try {
          await clearLocalTmdbApiKeyClient();
          showHudToast("🗑️ Lokaler TMDB-Key entfernt.");
          rerenderMountedLocalTmdbCardsClient();
        } catch (err) {
          if (fbEl) {
            fbEl.style.color = "#f87171";
            fbEl.textContent = "❌ " + (err?.message || "Fehler beim Entfernen.");
          }
        } finally {
          _tpLocalTmdbFormActionInFlight = false;
          if (typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(btnEl, false);
          }
        }
      }

      function renderLocalTmdbFallbackCardHtmlClient(contextId) {
        const ctx = esc(String(contextId || "settings"));
        const st = getLocalTmdbApiKeyStatusClient();
        const isCustom = st.has_custom;
        const isServerReady = Boolean(st.server_online && st.server_configured === true);

        const badgeHtml = isCustom
          ? (isServerReady
              ? '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(52,211,153,0.4)">Server + Lokal bereit (' + esc(st.key_type.toUpperCase()) + ')</span>'
              : '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(52,211,153,0.4)">Lokaler TMDB-Fallback aktiv (' + esc(st.key_type.toUpperCase()) + ')</span>')
          : isServerReady
            ? '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.14);color:#7dd3fc;border:1px solid rgba(56,189,248,0.3)">Server aktiv · Optional</span>'
            : '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(148,163,184,0.16);color:var(--muted)">Optional (Offline-Fallback)</span>';

        const guideHtml =
          '<div class="tp-overlay-guide" style="margin-bottom:9px">' +
            '<div style="font-weight:700;color:var(--text);margin-bottom:3px">So erhältst du kostenlos deinen eigenen TMDB API-Key (3 Schritte):</div>' +
            '<div>1. Öffne <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer" onclick="event.preventDefault();openExternalUrlSafe(\\'https://www.themoviedb.org/settings/api\\')">themoviedb.org/settings/api</a> (kostenloses Konto genügt).</div>' +
            '<div>2. Wähle <b>Developer</b> und kopiere deinen <b>API-Schlüssel (v3 auth)</b> oder dein <b>API-Lesezugriffstoken (v4)</b>.</div>' +
            '<div>3. Füge den Key hier ein – wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert und niemals an den Server gesendet.</div>' +
          '</div>';

        const formHtml =
          guideHtml +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<div>' +
              '<div style="font-size:11px;color:var(--muted);margin-bottom:3px">Lokaler TMDB API-Key (v3 32-Hex oder v4 Read Access Token):</div>' +
              '<div style="display:flex;gap:6px;align-items:center">' +
                '<input id="tpLocalTmdbKeyInp_' + ctx + '" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="' + (isCustom && st.masked_key ? ('Gespeichert: ' + esc(st.masked_key)) : 'TMDB v3 API-Key oder v4 Bearer-Token…') + '" oninput="onLocalTmdbKeyInputClient(\\'' + ctx + '\\')" onchange="onLocalTmdbKeyInputClient(\\'' + ctx + '\\')" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();saveLocalTmdbKeyFromFormClient(\\'' + ctx + '\\');}" style="flex:1;padding:8px 10px;font-size:13px;font-family:monospace" />' +
                '<button type="button" class="btn" aria-pressed="false" aria-label="TMDB-Key ein-/ausblenden" style="padding:8px 10px" onclick="togglePasswordVisibilityClient(\\'tpLocalTmdbKeyInp_' + ctx + '\\',this)" title="TMDB-Key ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
              '</div>' +
            '</div>' +
            '<div id="tpLocalTmdbLiveHint_' + ctx + '" style="font-size:11px;color:var(--muted)">Unterstützt TMDB v3 API-Key (32 Hex-Zeichen) und v4 Read Access Token (JWT). Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert.</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              '<button id="tpLocalTmdbSaveBtn_' + ctx + '" type="button" class="btn green ui-inline" aria-disabled="true" style="opacity:0.78" onclick="saveLocalTmdbKeyFromFormClient(\\'' + ctx + '\\')">' + uiIcoClient("save", "ui-ico-xs") + '<span>TMDB-Key lokal speichern</span></button>' +
              '<button id="tpLocalTmdbTestBtn_' + ctx + '" type="button" class="btn ui-inline" aria-disabled="true" style="opacity:0.78" onclick="testLocalTmdbKeyFromFormClient(\\'' + ctx + '\\')">' + uiIcoClient("check", "ui-ico-xs") + '<span>Key testen</span></button>' +
              (isCustom ? '<button type="button" class="btn danger ui-inline" onclick="removeLocalTmdbKeyFromFormClient(\\'' + ctx + '\\', this)">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Lokalen Key entfernen</span></button>' : '') +
            '</div>' +
          '</div>';

        const borderColor = isCustom
          ? 'rgba(52,211,153,0.40)'
          : 'rgba(148,163,184,0.24)';

        return '<div class="panel-box" style="border-color:' + borderColor + '">' +
          '<div class="section-title" style="margin-bottom:6px">' +
            '<span class="ui-inline">' + uiIcoClient("globe", "ui-ico-sm") + '<span>Lokaler TMDB-Fallback (Offline-Absicherung)</span></span>' +
            badgeHtml +
          '</div>' +
          (isCustom ? (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<span style="font-size:12px;color:var(--muted)">Verschlüsselter lokaler TMDB-Key bereit' + (st.masked_key ? (' · <code>' + esc(st.masked_key) + '</code>') : '') + ' – springt automatisch ein, falls der Server offline ist.</span>' +
              '<button type="button" class="btn danger ui-inline" style="padding:5px 10px;font-size:11.5px" onclick="removeLocalTmdbKeyFromFormClient(\\'' + ctx + '\\', this)">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Entfernen</span></button>' +
            '</div>' +
            '<label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text);cursor:pointer;margin-bottom:8px;padding:7px 9px;border-radius:8px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.22)">' +
              '<input type="checkbox" ' + (st.prefer_direct ? 'checked ' : '') + 'onchange="setLocalTmdbPreferDirectEnabledClient(this.checked)" style="accent-color:#38bdf8;width:15px;height:15px;cursor:pointer" />' +
              '<span><b>TMDB direkt im Browser laden</b> <span style="color:var(--muted)">(spart Worker-Quota · V1-Streams bleiben aktiv)</span></span>' +
            '</label>'
          ) : isServerReady ? (
            '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Der Server stellt bereits alle Metadaten bereit. Optional kannst du hier einen eigenen lokalen TMDB-Key hinterlegen, damit Details &amp; Suche auch offline verfügbar bleiben.</div>'
          ) : (
            '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Optional: Hinterlege einen lokalen TMDB-Key als Ausfallsicherheit für Offline-Modus, 0-Worker-Start &amp; E2E-Importer.</div>'
          )) +
          '<details style="margin-top:4px" ontoggle="if(typeof invalidateSpatialVisibleFocusablesCache===\\'function\\')invalidateSpatialVisibleFocusablesCache()">' +
            '<summary style="cursor:pointer;font-size:12px;font-weight:700;color:#38bdf8;user-select:none;padding:4px 0">' +
              (isCustom ? 'Lokalen TMDB-Key ändern / prüfen' : 'Optional: Eigenen lokalen TMDB-Key hinterlegen') +
            '</summary>' +
            '<div style="margin-top:8px">' + formHtml + '</div>' +
          '</details>' +
          '<div id="tpLocalTmdbFeedback_' + ctx + '" style="font-size:12px;margin-top:6px"></div>' +
        '</div>';
      }

      function rerenderMountedLocalTmdbCardsClient() {
        const targets = [
          { id: "tpLocalTmdbFallbackMountSettings", ctx: "settings" },
          { id: "tpLocalTmdbFallbackMountAccount", ctx: "account" }
        ];
        let didRender = false;
        for (const t of targets) {
          const el = document.getElementById(t.id);
          if (el) {
            tpMountSafeTemplateClient(el, renderLocalTmdbFallbackCardHtmlClient(t.ctx));
            didRender = true;
          }
        }
        if (didRender && typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function closeLocalTmdbFallbackModalClient(markDismissedSession, markOptNeverAsk) {
        if (markDismissedSession) {
          if (window._tpLocalTmdbPromptReason === "optional_server_ready") {
            window._tpLocalTmdbOptPromptShownSession = true;
          } else {
            window._tpLocalTmdbOfflinePromptDismissedSession = true;
          }
        }
        if (markOptNeverAsk) {
          window._tpLocalTmdbOptPromptShownSession = true;
          try { localStorage.setItem(TP_LOCAL_TMDB_OPT_DISMISSED_KEY, "1"); } catch (_e) {}
        }
        _tpLocalTmdbModalOnSavedCb = null;
        window._tpLocalTmdbPromptOpen = false;
        window._tpLocalTmdbPromptReason = "";
        const existing = document.getElementById("tpLocalTmdbFallbackOverlay");
        if (existing && existing.parentNode) {
          existing.parentNode.removeChild(existing);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const restoreEl = _tpLocalTmdbModalPrevFocusEl;
        _tpLocalTmdbModalPrevFocusEl = null;
        const allowRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (restoreEl && restoreEl.isConnected && allowRestore) {
          setTimeout(() => {
            if (shouldUseAutoSpatialFocusClient() && restoreEl.isConnected && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(restoreEl)) && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(restoreEl, false);
            }
          }, 25);
        } else if (!allowRestore && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      function openLocalTmdbFallbackModalClient(opts) {
        const reason = String((opts && opts.reason) || "manual");
        const isOptional = reason === "optional_server_ready";
        const isOffline = reason === "offline" || reason === "worker_unavailable";
        const isServerMissing = reason === "server_missing";
        const st = getLocalTmdbApiKeyStatusClient();

        closeLocalTmdbFallbackModalClient(false, false);
        _tpLocalTmdbModalOnSavedCb = (opts && typeof opts.onSaved === "function") ? opts.onSaved : null;
        const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
        _tpLocalTmdbModalPrevFocusEl = (curEl && curEl !== document.body) ? curEl : null;
        window._tpLocalTmdbPromptOpen = true;
        window._tpLocalTmdbPromptReason = reason;

        const titleText = isOptional
          ? "Optional: Lokaler TMDB-Fallback"
          : isOffline
            ? "Worker offline – Lokaler TMDB-Fallback"
            : isServerMissing
              ? "Kein Server-TMDB – Lokalen Key einrichten"
              : "Lokaler TMDB-Fallback";

        const badgeHtml = isOptional
          ? '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.38)">Optional · Server-TMDB aktiv</span>'
          : '<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.45)">Offline- &amp; Ausfallschutz</span>';

        const descText = isOptional
          ? "Im Worker ist bereits ein TMDB-Key hinterlegt. Du kannst optional schon jetzt einen eigenen lokalen TMDB-Key auf diesem Gerät speichern – dann funktionieren Suche, Details, Episoden, Cast &amp; Trailer nahtlos weiter, selbst wenn der Worker einmal offline ist."
          : isOffline
            ? "Der Worker ist aktuell nicht erreichbar. Wenn du deinen eigenen TMDB API-Key lokal hinterlegst, lädt TelePort alle Filmdetails, Staffeln, Cover, Suche &amp; Trailer direkt von TMDB – komplett ohne Worker."
            : isServerMissing
              ? "Auf diesem Server ist kein TMDB_API_KEY konfiguriert. Hinterlege deinen eigenen kostenlosen TMDB API-Key lokal auf diesem Gerät, um alle Metadaten, Suche &amp; Trailer freizuschalten."
              : "Hinterlege deinen kostenlosen TMDB API-Key (v3 oder v4 Token) verschlüsselt auf diesem Gerät. Er wird automatisch genutzt, sobald der Worker offline ist oder keinen eigenen TMDB-Key hat.";

        const overlay = document.createElement("div");
        overlay.id = "tpLocalTmdbFallbackOverlay";
        overlay.className = "tp-overlay-backdrop";
        overlay.style.zIndex = "100450";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", titleText);
        overlay.onclick = function(ev) {
          if (ev.target === overlay) closeLocalTmdbFallbackModalClient(true, false);
        };
        tpMountSafeTemplateClient(overlay,
          '<div class="tp-overlay-card is-wide' + (isOffline || isServerMissing ? ' is-warn' : '') + '">' +
            '<div class="tp-overlay-header">' +
              '<div class="tp-overlay-title ui-inline">' + uiIcoClient("globe", "ui-ico-sm") + '<span>' + esc(titleText) + '</span></div>' +
              '<button type="button" class="btn close-slate tp-close-btn" title="Schließen (Esc)" aria-label="Schließen" onclick="closeLocalTmdbFallbackModalClient(true,false)">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' + badgeHtml + '</div>' +
            '<p class="tp-overlay-desc" style="margin-bottom:10px">' + descText + '</p>' +
            '<div class="tp-overlay-guide" style="margin-bottom:10px">' +
              '<div style="font-weight:700;color:var(--text);margin-bottom:3px">Kostenlosen Key in 1 Minute holen:</div>' +
              '<div>1. Öffne <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer" onclick="event.preventDefault();openExternalUrlSafe(\\'https://www.themoviedb.org/settings/api\\')">themoviedb.org/settings/api</a></div>' +
              '<div>2. Kopiere deinen <b>API-Schlüssel (v3 auth)</b> oder dein <b>API-Lesezugriffstoken (v4)</b>.</div>' +
              '<div>3. Der Key wird ausschließlich AES-256-GCM-verschlüsselt lokal gespeichert und niemals an den Worker gesendet.</div>' +
            '</div>' +
            '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px">' +
              '<div style="display:flex;gap:6px;align-items:center">' +
                '<input id="tpLocalTmdbKeyInp_modal" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="' + (st.has_custom && st.masked_key ? ('Gespeichert: ' + esc(st.masked_key)) : 'TMDB v3 API-Key (32 Hex) oder v4 Token…') + '" oninput="onLocalTmdbKeyInputClient(\\'modal\\')" onchange="onLocalTmdbKeyInputClient(\\'modal\\')" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();saveLocalTmdbKeyFromFormClient(\\'modal\\');}else if(event.key===\\'Escape\\'){event.preventDefault();event.stopPropagation();closeLocalTmdbFallbackModalClient(true,false);}" style="flex:1;padding:9px 11px;font-size:13.5px;font-family:monospace" />' +
                '<button type="button" class="btn" aria-pressed="false" aria-label="TMDB-Key ein-/ausblenden" style="padding:9px 11px" onclick="togglePasswordVisibilityClient(\\'tpLocalTmdbKeyInp_modal\\',this)" title="TMDB-Key ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
              '</div>' +
              '<div id="tpLocalTmdbLiveHint_modal" style="font-size:11px;color:var(--muted)">Unterstützt TMDB v3 API-Key (32 Hex-Zeichen) und v4 Read Access Token (JWT).</div>' +
              '<div id="tpLocalTmdbFeedback_modal" style="font-size:12px"></div>' +
            '</div>' +
            '<div class="tp-overlay-actions" style="justify-content:space-between;flex-wrap:wrap">' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn" onclick="closeLocalTmdbFallbackModalClient(true,false)">Später</button>' +
                (isOptional ? '<button type="button" class="btn" onclick="closeLocalTmdbFallbackModalClient(true,true)">Nicht mehr fragen</button>' : '') +
              '</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button id="tpLocalTmdbTestBtn_modal" type="button" class="btn ui-inline" aria-disabled="true" style="opacity:0.78" onclick="testLocalTmdbKeyFromFormClient(\\'modal\\')">' + uiIcoClient("check", "ui-ico-xs") + '<span>Testen</span></button>' +
                '<button id="tpLocalTmdbSaveBtn_modal" type="button" class="btn green ui-inline" aria-disabled="true" style="opacity:0.78" onclick="saveLocalTmdbKeyFromFormClient(\\'modal\\')">' + uiIcoClient("save", "ui-ico-xs") + '<span>' + (isOptional ? 'Optional lokal speichern' : 'Lokal speichern &amp; aktivieren') + '</span></button>' +
              '</div>' +
            '</div>' +
          '</div>');

        document.body.appendChild(overlay);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        setTimeout(() => {
          const inp = document.getElementById("tpLocalTmdbKeyInp_modal");
          if (inp) {
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(inp, false);
            }
            try { inp.focus({ preventScroll: true }); } catch (_e) {}
          }
        }, 40);
      }

      function maybePromptLocalTmdbFallbackModalClient(opts) {
        // Kein unaufgefordertes TMDB-Fallback-Modal beim Erst-Start oder beim normalen Stöbern:
        // Die Option lebt ruhig in den Einstellungen unter "Erweitert (Optional)" und öffnet sich nur auf explizite Nutzeraktion.
        if (!opts || opts.explicitUserAction !== true) return false;
        if (hasLocalTmdbApiKeyClient()) return false;
        if (window._tpLocalTmdbPromptOpen) return false;

        const existingOverlay = document.querySelector(".tp-overlay-backdrop");
        if (existingOverlay && existingOverlay.id !== "tpLocalTmdbFallbackOverlay") {
          return false;
        }
        openLocalTmdbFallbackModalClient(opts);
        return true;
      }

      function scheduleAutoPromptLocalTmdbFallbackClient() {
        // Bewusst deaktiviert: Niemals unaufgefordert ein TMDB-Fallback-Popup beim Erst-Start öffnen.
        if (_tpLocalTmdbAutoPromptTimer) {
          clearTimeout(_tpLocalTmdbAutoPromptTimer);
          _tpLocalTmdbAutoPromptTimer = null;
        }
      }

      // Beim Start lokalen verschlüsselten TMDB-Key still in den RAM laden (für 0ms-Zugriff im Offline-Fall & E2E-Importer)
      if (typeof window !== "undefined") {
        window.validateTmdbApiKeyClient = validateTmdbApiKeyClient;
        window.getLocalTmdbApiKeyStatusClient = getLocalTmdbApiKeyStatusClient;
        window.getLocalTmdbApiKeyAsyncClient = getLocalTmdbApiKeyAsyncClient;
        window.getLocalTmdbApiKeySyncClient = getLocalTmdbApiKeySyncClient;
        window.hasLocalTmdbApiKeyClient = hasLocalTmdbApiKeyClient;
        window.saveLocalTmdbApiKeyClient = saveLocalTmdbApiKeyClient;
        window.clearLocalTmdbApiKeyClient = clearLocalTmdbApiKeyClient;
        window.fetchLocalTmdbDetailsFallbackClient = fetchLocalTmdbDetailsFallbackClient;
        window.fetchLocalTmdbSeasonFallbackClient = fetchLocalTmdbSeasonFallbackClient;
        window.fetchLocalTmdbDiscoverFallbackClient = fetchLocalTmdbDiscoverFallbackClient;
        window.fetchLocalTmdbSearchFallbackClient = fetchLocalTmdbSearchFallbackClient;
        window.fetchLocalTmdbSimilarFallbackClient = fetchLocalTmdbSimilarFallbackClient;
        window.fetchLocalTmdbCollectionFallbackClient = fetchLocalTmdbCollectionFallbackClient;
        window.fetchLocalTmdbCollectionSearchFallbackClient = fetchLocalTmdbCollectionSearchFallbackClient;
        window.fetchLocalTmdbUniverseFallbackClient = fetchLocalTmdbUniverseFallbackClient;
        window.fetchLocalTmdbLogoFallbackClient = fetchLocalTmdbLogoFallbackClient;
        window.fetchLocalTmdbPersonCreditsFallbackClient = fetchLocalTmdbPersonCreditsFallbackClient;
        window.fetchLocalTmdbCoverHealFallbackClient = fetchLocalTmdbCoverHealFallbackClient;
        window.isLocalTmdbPreferDirectEnabledClient = isLocalTmdbPreferDirectEnabledClient;
        window.setLocalTmdbPreferDirectEnabledClient = setLocalTmdbPreferDirectEnabledClient;
        window.shouldUseDirectLocalTmdbFastPathClient = shouldUseDirectLocalTmdbFastPathClient;
        window.maybeProbeWorkerRecoveryBackgroundClient = maybeProbeWorkerRecoveryBackgroundClient;
        window.renderLocalTmdbFallbackCardHtmlClient = renderLocalTmdbFallbackCardHtmlClient;
        window.rerenderMountedLocalTmdbCardsClient = rerenderMountedLocalTmdbCardsClient;
        window.openLocalTmdbFallbackModalClient = openLocalTmdbFallbackModalClient;
        window.closeLocalTmdbFallbackModalClient = closeLocalTmdbFallbackModalClient;
        window.maybePromptLocalTmdbFallbackModalClient = maybePromptLocalTmdbFallbackModalClient;
        window.scheduleAutoPromptLocalTmdbFallbackClient = scheduleAutoPromptLocalTmdbFallbackClient;
        hydrateLocalTmdbSessionCacheClient();
        getLocalTmdbApiKeyAsyncClient().catch(function() {});
        window.addEventListener("online", function() {
          maybeProbeWorkerRecoveryBackgroundClient(true);
        });
        window.addEventListener("keydown", function(ev) {
          if (ev && ev.key === "Escape" && window._tpLocalTmdbPromptOpen) {
            if (
              document.getElementById("tpSecureContextGuardModal") ||
              document.getElementById("tpTofuDiagnosisModalOverlay") ||
              document.getElementById("customDialogRoot")?.firstElementChild ||
              document.getElementById("tpEmergencyVaultConfigOverlay")
            ) {
              return;
            }
            ev.preventDefault();
            ev.stopPropagation();
            closeLocalTmdbFallbackModalClient(true, false);
          }
        }, true);
      }

      async function start2faQrSetup(btnEl) {
        if (authActionInFlight) return;
        const mount = document.getElementById("totpSetupMount");
        const fb = document.getElementById("totpFeedback");
        const targetBtn = btnEl || document.getElementById("start2faSetupBtn");
        authActionInFlight = true;
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(targetBtn, true, "Wird geladen…");
        }
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "Generiere TOTP-Schlüssel & Setup-Daten..."; }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/2fa", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "setup" })
          });
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = r?.error || "2FA-Setup fehlgeschlagen."; }
            return;
          }
          if (fb) fb.textContent = "";
          if (mount) {
            const verifyInp = tpElClient("input", {
              id: "verifyTotpSetupInp",
              "class": "tma-input",
              placeholder: "123456",
              maxlength: "6",
              inputmode: "numeric",
              style: "padding:8px 12px;border-color:rgba(16,185,129,0.5);font-size:15px;letter-spacing:3px;font-weight:800;width:140px;text-align:center"
            });
            const confirmBtn = tpElClient("button", {
              type: "button",
              id: "confirm2faEnableBtn",
              "class": "btn green ui-inline",
              onClick: () => confirm2faSetupEnable(confirmBtn)
            }, [tpUiIcoNodeClient("check", "ui-ico-sm"), tpElClient("span", { text: "Code prüfen & 2FA aktivieren" })]);
            verifyInp.addEventListener("keydown", (ev) => {
              if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
                ev.preventDefault();
                ev.stopPropagation();
                confirm2faSetupEnable(confirmBtn);
              }
            });
            const boxChildren = [
              tpElClient("div", {
                style: "font-size:12px;color:var(--text);font-weight:700",
                text: "1. Richte 2FA sicher lokal in deiner Authenticator-App (Google Authenticator, Authy, 1Password) ein:"
              })
            ];
            if (r.otpauthUrl) {
              boxChildren.push(tpElClient("a", {
                href: safeHttpUrl(r.otpauthUrl, true),
                "class": "btn blue",
                style: "text-decoration:none"
              }, [tpUiIcoNodeClient("lock", "ui-ico-sm"), "Direkt in Authenticator-App öffnen"]));
            }
            boxChildren.push(
              tpElClient("div", { style: "font-size:11px;color:var(--muted)" }, [
                "Manueller Setup-Schlüssel (Base32 – wird niemals an externe QR-Server gesendet):",
                tpElClient("br"),
                tpElClient("code", {
                  style: "color:#fbbf24;font-size:12px;user-select:all;letter-spacing:1px",
                  text: String(r.secret || "")
                })
              ]),
              tpElClient("div", {
                style: "font-size:12px;color:var(--text);font-weight:700;margin-top:4px",
                text: "2. Gib zur Aktivierung den 6-stelligen Code aus der App ein:"
              }),
              tpElClient("div", { style: "display:flex;gap:8px;flex-wrap:wrap;justify-content:center" }, [
                verifyInp,
                confirmBtn
              ])
            );
            mount.replaceChildren(
              tpElClient("div", {
                "class": "admin-sub-box",
                style: "padding:12px;display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center"
              }, boxChildren)
            );
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              invalidateSpatialVisibleFocusablesCache();
            }
            setTimeout(() => {
              const vInp = document.getElementById("verifyTotpSetupInp");
              if (vInp) {
                if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                  jumpSpatialFocus(vInp, false);
                }
                try { vInp.focus({ preventScroll: true }); } catch (_e) {}
              }
            }, 40);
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

      // =========================================================================
      // HAUSHALTS-PROFILE & WASSERDICHTER FSK-PIN / KINDER-SCHUTZ (FAIL-CLOSED)
      // Blockiert im Kinder-Profil strikt FSK 16, FSK 18 UND unbekannte FSK ("FSK ?")
      // =========================================================================
      const TP_HOUSEHOLD_PROFILE_STORAGE_KEY = "tp_household_profile_v1";
      const TP_KIDS_MAX_FSK_PRESETS = [0, 6, 12];
      const TP_PIN_LENGTH = 4;
      const TP_PIN_MAX_FAILED_ATTEMPTS = 5;
      const TP_PIN_LOCKOUT_MS = 30000;

      let _tpHouseholdProfileState = null;

      function getDefaultHouseholdProfileStateClient() {
        return {
          activeProfileId: "standard",
          kidsMaxFsk: 12,
          pinHashHex: "",
          pinSaltHex: "",
          pinFailedCount: 0,
          pinLockedUntil: 0,
          updatedAt: 0
        };
      }

      function loadHouseholdProfileStateClient() {
        if (_tpHouseholdProfileState && typeof _tpHouseholdProfileState === "object") {
          return _tpHouseholdProfileState;
        }
        const def = getDefaultHouseholdProfileStateClient();
        try {
          const raw = localStorage.getItem(TP_HOUSEHOLD_PROFILE_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
              const rawMax = Number(parsed.kidsMaxFsk);
              const safeMax = TP_KIDS_MAX_FSK_PRESETS.includes(rawMax) ? rawMax : 12;
              const safeProfile = parsed.activeProfileId === "kids" ? "kids" : "standard";
              _tpHouseholdProfileState = {
                activeProfileId: safeProfile,
                kidsMaxFsk: safeMax,
                pinHashHex: typeof parsed.pinHashHex === "string" && /^[a-f0-9]{64}$/i.test(parsed.pinHashHex) ? parsed.pinHashHex.toLowerCase() : "",
                pinSaltHex: typeof parsed.pinSaltHex === "string" && /^[a-f0-9]{16,64}$/i.test(parsed.pinSaltHex) ? parsed.pinSaltHex.toLowerCase() : "",
                pinFailedCount: Math.max(0, Number(parsed.pinFailedCount || 0) || 0),
                pinLockedUntil: Math.max(0, Number(parsed.pinLockedUntil || 0) || 0),
                updatedAt: Math.max(0, Number(parsed.updatedAt || 0) || 0)
              };
              return _tpHouseholdProfileState;
            }
          }
        } catch (_e) {}
        _tpHouseholdProfileState = def;
        return _tpHouseholdProfileState;
      }

      function persistHouseholdProfileStateClient(nextState) {
        const st = nextState && typeof nextState === "object" ? nextState : loadHouseholdProfileStateClient();
        st.updatedAt = Date.now();
        _tpHouseholdProfileState = st;
        const json = JSON.stringify(st);
        if (typeof tpSafeLocalStorageSetClient === "function") {
          tpSafeLocalStorageSetClient(TP_HOUSEHOLD_PROFILE_STORAGE_KEY, json, { source: "household_profile" });
        } else {
          try { localStorage.setItem(TP_HOUSEHOLD_PROFILE_STORAGE_KEY, json); } catch (_e) {}
        }
        return st;
      }

      function resetHouseholdProfileStateClient() {
        _tpHouseholdProfileState = null;
      }

      function getActiveHouseholdProfileClient() {
        return loadHouseholdProfileStateClient();
      }

      function isKidsProfileActiveClient() {
        const st = loadHouseholdProfileStateClient();
        return st.activeProfileId === "kids";
      }

      function getActiveProfileMaxFskClient() {
        const st = loadHouseholdProfileStateClient();
        if (st.activeProfileId !== "kids") return 99;
        return TP_KIDS_MAX_FSK_PRESETS.includes(Number(st.kidsMaxFsk)) ? Number(st.kidsMaxFsk) : 12;
      }

      function getActiveProfileCacheTagClient() {
        const st = loadHouseholdProfileStateClient();
        return st.activeProfileId === "kids" ? ("kids_" + String(getActiveProfileMaxFskClient())) : "std";
      }

      function hasHouseholdFskPinConfiguredClient() {
        const st = loadHouseholdProfileStateClient();
        return Boolean(st.pinHashHex && st.pinSaltHex);
      }

      function bytesToHexLowerClient(u8) {
        let out = "";
        for (let i = 0; i < u8.length; i++) {
          out += u8[i].toString(16).padStart(2, "0");
        }
        return out;
      }

      function generatePinSaltHexClient() {
        const buf = new Uint8Array(16);
        try {
          if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
            crypto.getRandomValues(buf);
            return bytesToHexLowerClient(buf);
          }
        } catch (_e) {}
        for (let i = 0; i < buf.length; i++) {
          buf[i] = Math.floor(Math.random() * 256);
        }
        return bytesToHexLowerClient(buf);
      }

      async function hashHouseholdPinHexClient(pinStr, saltHex) {
        const cleanPin = String(pinStr || "").replace(/[^0-9]/g, "");
        const cleanSalt = String(saltHex || "").trim().toLowerCase();
        const material = "tp-fsk-pin-v1:" + cleanSalt + ":" + cleanPin;
        try {
          if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
            const bytes = new TextEncoder().encode(material);
            let digest = await crypto.subtle.digest("SHA-256", bytes);
            // Mehrfaches Stretching verhindert triviale Offline-Tabellen für 4-stellige PINs
            for (let round = 0; round < 32; round++) {
              const prev = new Uint8Array(digest);
              const combined = new Uint8Array(prev.length + bytes.length);
              combined.set(prev, 0);
              combined.set(bytes, prev.length);
              digest = await crypto.subtle.digest("SHA-256", combined);
            }
            return bytesToHexLowerClient(new Uint8Array(digest));
          }
        } catch (_e) {}
        // Deterministischer Fallback falls WebCrypto in lokalem HTTP-Kontext nicht verfügbar ist (niemals Klartext-PIN)
        let h1 = 0x811c9dc5;
        let h2 = 0x9e3779b9;
        for (let r = 0; r < 64; r++) {
          const s = material + ":" + r;
          for (let i = 0; i < s.length; i++) {
            const c = s.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
            h2 = Math.imul(h2 ^ ((c + r) & 255), 2246822519) >>> 0;
          }
        }
        return (
          h1.toString(16).padStart(8, "0") +
          h2.toString(16).padStart(8, "0") +
          ((h1 ^ h2) >>> 0).toString(16).padStart(8, "0") +
          (Math.imul(h1, 2654435761) >>> 0).toString(16).padStart(8, "0") +
          (Math.imul(h2, 1597334677) >>> 0).toString(16).padStart(8, "0") +
          (((h1 >>> 3) ^ (h2 << 5)) >>> 0).toString(16).padStart(8, "0") +
          (((h1 + h2) >>> 0)).toString(16).padStart(8, "0") +
          (((h1 ^ 0xa5a5a5a5) >>> 0)).toString(16).padStart(8, "0")
        );
      }

      /**
       * Strenge FSK-Alters-Auswertung für Kindersicherung:
       * - Liefert 0 / 6 / 12 / 16 / 18 bei eindeutig bekannter Altersfreigabe.
       * - Liefert 18 bei Adult-Flag oder US-Adult-Ratings (R, NC-17, TV-MA, 18+, X).
       * - Liefert null bei unbekannter/fehlender Freigabe ("FSK ?", "K. A.", "", "NR", "Unrated").
       */
      function parseStrictFskAgeClient(itemOrRawFsk) {
        if (itemOrRawFsk === null || itemOrRawFsk === undefined) return null;
        if (typeof itemOrRawFsk === "number") {
          if (!Number.isFinite(itemOrRawFsk) || itemOrRawFsk < 0 || itemOrRawFsk > 21) return null;
          return Math.floor(itemOrRawFsk);
        }
        let rawVal = "";
        if (typeof itemOrRawFsk === "object") {
          const obj = itemOrRawFsk;
          const meta = (obj.meta && typeof obj.meta === "object") ? obj.meta : null;
          const rawSub = (obj._raw && typeof obj._raw === "object") ? obj._raw : null;
          if (obj.adult === true || (meta && meta.adult === true) || (rawSub && rawSub.adult === true)) {
            return 18;
          }
          const candidates = [
            obj.fsk,
            obj.certification,
            obj.age_rating,
            obj.fskLabel,
            obj.fskCode,
            meta && meta.fsk,
            meta && meta.certification,
            meta && meta.age_rating,
            rawSub && rawSub.fsk,
            rawSub && rawSub.certification
          ];
          for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (typeof c === "number" && Number.isFinite(c) && c >= 0 && c <= 21) {
              return Math.floor(c);
            }
            const s = String(c == null ? "" : c).trim();
            if (s && s !== "?" && s.toLowerCase() !== "k. a." && s.toLowerCase() !== "fsk ?") {
              rawVal = s;
              break;
            }
          }
          if (!rawVal) return null;
        } else {
          rawVal = String(itemOrRawFsk).trim();
        }
        if (!rawVal) return null;
        const low = rawVal.toLowerCase().replace(/\\s+/g, " ").trim();
        if (
          low === "?" ||
          low === "fsk ?" ||
          low === "fsk?" ||
          low === "k. a." ||
          low === "k.a." ||
          low === "n/a" ||
          low === "na" ||
          low === "nr" ||
          low === "not rated" ||
          low === "unrated" ||
          low === "unknown" ||
          low === "unbekannt" ||
          low === "-" ||
          low === "--"
        ) {
          return null;
        }
        if (
          low === "r" ||
          low === "nc-17" ||
          low === "nc17" ||
          low === "tv-ma" ||
          low === "tvma" ||
          low === "x" ||
          low === "xxx" ||
          low === "kj" ||
          low === "sjk" ||
          low === "indiziert" ||
          low.includes("18+") ||
          low.includes("ab 18")
        ) {
          return 18;
        }
        if (low === "g" || low === "tv-g" || low === "tv-y" || low === "o.al.") {
          return 0;
        }
        const m = low.match(/(?:^|\\b)(?:fsk\\s*|ab\\s*)?(0|6|12|16|18)(?:\\b|\\+|$)/);
        if (m) {
          return Number(m[1]);
        }
        const genericNum = low.match(/^(\\d{1,2})\\+?$/);
        if (genericNum) {
          const n = Number(genericNum[1]);
          if (Number.isFinite(n) && n >= 0 && n <= 21) return n;
        }
        return null;
      }

      function resolveFskAgeForMediaClient(typeCode, tmdbId, candidateItem) {
        const direct = parseStrictFskAgeClient(candidateItem);
        if (direct !== null) return direct;
        const idNum = Number(tmdbId || (candidateItem && (candidateItem.tmdbId || candidateItem.tmdb_id || candidateItem.id)) || 0);
        if (!idNum) return null;
        const tc = (typeCode === "s" || typeCode === "tv" || typeCode === "series" || (candidateItem && (candidateItem.typeCode === "s" || candidateItem.media_type === "tv" || candidateItem.contentType === "series"))) ? "s" : "m";
        try {
          if (typeof lookupTelePortV1CatalogEntryClient === "function") {
            const hit = lookupTelePortV1CatalogEntryClient(tc, idNum);
            if (hit && hit.entry) {
              const catFsk = parseStrictFskAgeClient(hit.entry);
              if (catFsk !== null) return catFsk;
            }
          }
        } catch (_e) {}
        try {
          if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) {
            const cVip = clientDetailsCache.get(tc + "_" + idNum + "_vip");
            const cStd = clientDetailsCache.get(tc + "_" + idNum + "_std");
            const cachedObj = (cVip && cVip.data) || (cStd && cStd.data) || null;
            if (cachedObj) {
              const cachedFsk = parseStrictFskAgeClient(cachedObj);
              if (cachedFsk !== null) return cachedFsk;
            }
          }
        } catch (_e) {}
        return null;
      }

      /**
       * Fail-Closed FSK-Prüfung für das aktive Profil:
       * - Standard-Profil: alles erlaubt.
       * - Kinder-Profil (FSK 0 / 6 / 12): NUR explizit verifizierte FSK <= maxFsk erlaubt!
       *   FSK 16, FSK 18 UND unbekannte/fehlende FSK ("FSK ?") werden STRIKT blockiert!
       */
      function isMediaAllowedByActiveProfileClient(itemOrFsk, typeCodeOverride, tmdbIdOverride) {
        if (!isKidsProfileActiveClient()) return true;
        const maxFsk = getActiveProfileMaxFskClient();
        const age = (typeof itemOrFsk === "object" && itemOrFsk !== null)
          ? resolveFskAgeForMediaClient(typeCodeOverride || itemOrFsk.typeCode || itemOrFsk.media_type, tmdbIdOverride || itemOrFsk.tmdbId || itemOrFsk.id, itemOrFsk)
          : parseStrictFskAgeClient(itemOrFsk);
        if (age === null) {
          // Fail-Closed: Unbekannte FSK ("FSK ?") ist potenziell gefährlich für Kinder -> strikt blockieren!
          return false;
        }
        return age <= maxFsk;
      }

      function getKidsProfileBlockReasonClient(itemOrFsk, typeCodeOverride, tmdbIdOverride) {
        const age = (typeof itemOrFsk === "object" && itemOrFsk !== null)
          ? resolveFskAgeForMediaClient(typeCodeOverride || itemOrFsk.typeCode || itemOrFsk.media_type, tmdbIdOverride || itemOrFsk.tmdbId || itemOrFsk.id, itemOrFsk)
          : parseStrictFskAgeClient(itemOrFsk);
        if (age === null) {
          return "FSK unbekannt (FSK ?)";
        }
        return "FSK " + String(age);
      }

      function filterMediaListByActiveProfileClient(items, fallbackTypeCode) {
        const arr = Array.isArray(items) ? items : [];
        if (!isKidsProfileActiveClient()) return arr;
        return arr.filter((it) => it && isMediaAllowedByActiveProfileClient(it, fallbackTypeCode || it.typeCode || it.media_type, it.tmdbId || it.id));
      }

      function isMediaTombstonedClient(item, fallbackTypeCode) {
        if (!item) return true;
        if (item.is_deleted === 1 || item.is_deleted === true || item.isDeleted === true) return true;
        const delSet = (typeof window !== "undefined" && window._tpDeletedMediaIdsSet instanceof Set)
          ? window._tpDeletedMediaIdsSet
          : null;
        if (!delSet || delSet.size === 0) return false;
        const rawMid = String(item.media_id || item._tpV1MediaId || "").trim();
        if (rawMid && delSet.has(rawMid)) return true;
        const idNum = Number(item.tmdbId || item.tmdb_id || item.id || 0);
        if (Number.isFinite(idNum) && idNum > 0) {
          const tc = (item.typeCode === "s" || item.media_type === "tv" || item.media_type === "s" || item.type === "s" || fallbackTypeCode === "s" || fallbackTypeCode === "tv")
            ? "s"
            : "m";
          if (tc === "s") {
            if (delSet.has("tv_" + idNum) || delSet.has("s_" + idNum)) return true;
          } else {
            if (delSet.has("m_" + idNum)) return true;
          }
        }
        return false;
      }

      function filterMediaListSafeClient(items, fallbackTypeCode) {
        const arr = Array.isArray(items) ? items : [];
        const liveOnly = arr.filter((it) => it && !isMediaTombstonedClient(it, fallbackTypeCode));
        return filterMediaListByActiveProfileClient(liveOnly, fallbackTypeCode);
      }

      function scrubBlockedDeepLinkUrlParamsClient() {
        try {
          if (typeof window === "undefined" || !window.history || typeof window.history.replaceState !== "function") return;
          const url = new URL(window.location.href);
          let changed = false;
          ["openItem", "openId", "openType", "tgWebAppStartParam", "startapp"].forEach((k) => {
            if (url.searchParams.has(k)) {
              url.searchParams.delete(k);
              changed = true;
            }
          });
          if (changed) {
            window.history.replaceState(window.history.state, "", url.pathname + (url.search || "") + (url.hash || ""));
          }
        } catch (_e) {}
      }

      function notifyKidsProfileBlockedMediaClient(reasonText, retryOnUnlockFn) {
        const maxFsk = getActiveProfileMaxFskClient();
        const reason = String(reasonText || "FSK 16/18 oder FSK ?").trim();
        if (typeof showHudToast === "function") {
          showHudToast(
            "🛡️ Kinder-Profil (bis FSK " + maxFsk + "): Titel gesperrt – " + reason + ".",
            {
              actionLabel: "PIN eingeben",
              durationMs: 5200,
              onAction: () => {
                openHouseholdProfilePinModalClient({
                  mode: "unlock_standard",
                  onUnlocked: typeof retryOnUnlockFn === "function" ? retryOnUnlockFn : null
                });
              }
            }
          );
        }
      }

      function enforceActiveProfileOnCurrentViewClient(reasonSource) {
        if (!isKidsProfileActiveClient()) return;
        // 1. Gesperrtes Detail-Modal sofort schließen
        try {
          const modalRoot = document.getElementById("modalRoot");
          if (modalRoot && modalRoot.firstElementChild && state && state.activeDetails) {
            if (!isMediaAllowedByActiveProfileClient(state.activeDetails, state.activeDetails.typeCode, state.activeDetails.id)) {
              if (typeof closeDetailModal === "function") {
                closeDetailModal();
              } else {
                tpClearElClient(modalRoot);
              }
              state.activeDetails = null;
              scrubBlockedDeepLinkUrlParamsClient();
              if (reasonSource === "back") {
                notifyKidsProfileBlockedMediaClient("FSK-geschützter Verlaufseintrag");
              }
            }
          }
        } catch (_e) {}
        // 1b. Geöffnetes Person-Spotlight schließen, damit keine ungefilterten Credits sichtbar bleiben
        try {
          const spotRoot = document.getElementById("personSpotlightOverlayRoot");
          if (spotRoot && spotRoot.firstElementChild) {
            if (typeof closePersonSpotlightOverlayClient === "function") {
              closePersonSpotlightOverlayClient(null, { skipFocusRestore: true });
            } else {
              tpClearElClient(spotRoot);
            }
          }
        } catch (_e) {}
        // 2. Navigations-Verlauf bereinigen, damit Browser-Zurück keine FSK-16/18/FSK-?-Ansichten reaktiviert
        if (reasonSource === "profile_switch" && state && Array.isArray(state.history)) {
          state.history.length = 0;
        }
        // 3. Autocomplete & Such-Cache bereinigen
        if (typeof closeAutocomplete === "function") {
          try { closeAutocomplete(); } catch (_e) {}
        }
        if (typeof liveAutocompleteCache !== "undefined" && liveAutocompleteCache && typeof liveAutocompleteCache.clear === "function") {
          liveAutocompleteCache.clear();
        }
      }

      function refreshAllViewsAfterProfileChangeClient() {
        updateHeaderProfileBadgeDomClient();
        enforceActiveProfileOnCurrentViewClient("profile_switch");
        // Nur profil-gefilterte lokale Caches invalidieren; rohe Server-Antworten in _clientApiGetCache
        // bleiben erhalten, damit der Profilwechsel 0 zusätzliche Worker-/D1-Requests auslöst (Client filtert lokal in 0ms).
        try {
          if (typeof window._tpV1DiscoverResultCache !== "undefined" && window._tpV1DiscoverResultCache) {
            window._tpV1DiscoverResultCache = { key: "", entries: null };
          }
          if (typeof window._tpV1SearchResultCache !== "undefined" && window._tpV1SearchResultCache) {
            window._tpV1SearchResultCache = { key: "", entries: null };
          }
        } catch (_ce) {}
        if (typeof window.mountContinueWatchingRowClient === "function") {
          try { window.mountContinueWatchingRowClient(); } catch (_e) {}
        }
        if (typeof syncWishlistFromTelePortV1Client === "function") {
          try { syncWishlistFromTelePortV1Client(); } catch (_e) {}
        }
        if (typeof syncRightMenuBadgesClient === "function") {
          try { syncRightMenuBadgesClient(); } catch (_e) {}
        }
        if (state && state.rightMenuTab && typeof renderRightMenuSubPanelEntriesOnlyClient === "function") {
          try { renderRightMenuSubPanelEntriesOnlyClient(false); } catch (_e) {}
        }
        // Falls ein erlaubtes Detail-Modal offen geblieben ist, Ähnliche- & Filmreihe-Karussells sofort nachfiltern (0ms aus Browser-Cache)
        try {
          const modalRoot = document.getElementById("modalRoot");
          if (modalRoot && modalRoot.firstElementChild && state && state.activeDetails && state.activeDetails.id) {
            const detType = (state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m";
            if (typeof autoLoadSimilarInDetailClient === "function") {
              autoLoadSimilarInDetailClient(detType, state.activeDetails.id);
            }
            if (state.activeDetails.collection && state.activeDetails.collection.id && typeof autoLoadCollectionInDetailClient === "function") {
              autoLoadCollectionInDetailClient(state.activeDetails.collection.id, state.activeDetails.id);
            }
          }
        } catch (_e) {}
        if (state && state.currentView === "wishlist" && typeof renderWishlistViewDomOnly === "function") {
          try { renderWishlistViewDomOnly(); } catch (_e) {}
        } else if (state && state.currentView === "collection" && state.currentCollectionId && typeof openCollectionView === "function") {
          try { state.items = []; openCollectionView(state.currentCollectionId, state.sort || null); } catch (_e) {}
        } else if (state && state.currentView === "universe" && state.currentUniverseId && typeof openUniverseView === "function") {
          try { state.items = []; openUniverseView(state.currentUniverseId, state.sort || null); } catch (_e) {}
        } else if (state && state.currentView === "person" && state.currentPersonId && typeof openPersonView === "function") {
          try { state.items = []; openPersonView(state.currentPersonId, state.currentPersonName || "", state.sort || null); } catch (_e) {}
        } else if (state && state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
          try { runSearch(false, state.searchQuery, state.searchScope || "all", false, 1); } catch (_e) {}
        } else if (state && state.currentView === "discover" && typeof loadDiscover === "function") {
          try { loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1); } catch (_e) {}
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          try { syncTelegramBackButtonClient(); } catch (_e) {}
        }
      }

      // -------------------------------------------------------------------------
      // SIDEBAR PROFIL- & FSK-SCHUTZ-STATUS (im linken Menü statt in der Topbar)
      // -------------------------------------------------------------------------
      function openSidebarFskProtectionModalClient() {
        if (typeof closeFilterSidebar === "function") {
          try { closeFilterSidebar(true); } catch (_e) {}
        }
        openHouseholdProfilePinModalClient({
          mode: "auto",
          returnFocusId: "sidebarToggleBtn"
        });
      }

      function ensureHeaderProfileBadgeMountedClient() {
        // Legacy-Topbar-Button entfernen, damit #topUnifiedBar frei bleibt
        const legacyTopBtn = document.getElementById("tpHeaderProfileBadgeBtn");
        if (legacyTopBtn && legacyTopBtn.parentNode) {
          legacyTopBtn.parentNode.removeChild(legacyTopBtn);
        }
        return document.getElementById("tpSidebarProfileBadgeBtn") || document.getElementById("sidebarToggleBtn");
      }

      function updateHeaderProfileBadgeDomClient() {
        ensureHeaderProfileBadgeMountedClient();
        const isKids = isKidsProfileActiveClient();
        const maxFsk = getActiveProfileMaxFskClient();
        const hasPin = hasHouseholdFskPinConfiguredClient();

        // Dezenter 0px-Statusindikator direkt am ☰-Menü-Button (nur bei aktivem Kinder-Profil sichtbar)
        const sbToggleBtn = document.getElementById("sidebarToggleBtn");
        if (sbToggleBtn) {
          sbToggleBtn.classList.toggle("is-kids-profile", isKids);
          sbToggleBtn.setAttribute("data-active-profile", isKids ? "kids" : "standard");
          if (typeof syncTopBarFilterIndicatorsClient === "function") {
            try { syncTopBarFilterIndicatorsClient(); } catch (_e) {}
          }
        }

        // Live-Sync des FSK-Schutz-Buttons im linken Menü (#tpSidebarProfileBadgeBtn)
        const sbProfileBtn = document.getElementById("tpSidebarProfileBadgeBtn");
        if (sbProfileBtn) {
          sbProfileBtn.classList.toggle("is-kids", isKids);
          sbProfileBtn.classList.toggle("has-pin", !isKids && hasPin);
          sbProfileBtn.classList.toggle("is-standard", !isKids && !hasPin);
          sbProfileBtn.setAttribute("data-active-profile", isKids ? "kids" : "standard");
          const labelText = isKids
            ? ("FSK-Schutz · Kinder (≤ FSK " + maxFsk + ")")
            : (hasPin ? "FSK-Schutz · Standard" : "FSK-Schutz");
          const titleText = isKids
            ? ("Aktives Profil: Kinder (bis FSK " + maxFsk + ", FSK 16/18 & FSK ? gesperrt) – zum Wechseln tippen")
            : (hasPin
                ? "Aktives Profil: Standard (FSK-PIN aktiv) – zum Kinder-Profil wechseln"
                : "Aktives Profil: Standard – Kinder-Profil & FSK-PIN einrichten");
          sbProfileBtn.title = titleText;
          sbProfileBtn.setAttribute("aria-label", titleText);
          const ctaChildren = isKids
            ? [
                tpElClient("span", { style: "display:inline-block;width:6px;height:6px;border-radius:999px;background:#34d399;flex-shrink:0" }),
                "Aktiv"
              ]
            : [hasPin ? "PIN bereit" : "Einrichten"];
          sbProfileBtn.replaceChildren(
            tpElClient("span", { style: "display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis" }, [
              tpUiIcoNodeClient("shield", "ui-ico-sm"),
              tpElClient("span", { style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap", text: labelText })
            ]),
            tpElClient("span", { className: "sidebar-profile-cta" }, ctaChildren)
          );
        }

        if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
          try { renderFilterSidebarContent(false); } catch (_e) {}
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      // -------------------------------------------------------------------------
      // PROFIL- & PIN-EINGABE-MODAL (große Touch-/D-Pad-Tasten + Recovery-Hinweis)
      // -------------------------------------------------------------------------
      let _tpPinModalKeydownHandler = null;
      let _tpPinModalReturnFocusEl = null;

      function closeHouseholdProfilePinModalClient(restoreFocus = true) {
        if (_tpPinModalKeydownHandler) {
          try { window.removeEventListener("keydown", _tpPinModalKeydownHandler, true); } catch (_e) {}
          _tpPinModalKeydownHandler = null;
        }
        const ov = document.getElementById("tpProfilePinModalOverlay");
        if (ov) ov.remove();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        let ret = _tpPinModalReturnFocusEl;
        _tpPinModalReturnFocusEl = null;
        const sbDrawer = document.getElementById("filterSidebarDrawer");
        if (ret && sbDrawer && sbDrawer.contains(ret) && !sbDrawer.classList.contains("open")) {
          ret = document.getElementById("sidebarToggleBtn");
        }
        if (restoreFocus && ret && ret.isConnected) {
          setTimeout(() => {
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(ret, false);
            } else if (typeof ret.focus === "function") {
              try { ret.focus({ preventScroll: true }); } catch (_e) {}
            }
          }, 25);
        }
      }

      function openHouseholdProfilePinModalClient(options) {
        const opts = (options && typeof options === "object") ? options : {};
        closeHouseholdProfilePinModalClient(false);
        const explicitReturnEl = opts.returnFocusId ? document.getElementById(String(opts.returnFocusId)) : null;
        const curFocus = explicitReturnEl || (
          (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected)
            ? currentSpatialEl
            : (document.activeElement && document.activeElement !== document.body ? document.activeElement : null)
        );
        _tpPinModalReturnFocusEl = curFocus;

        const st = loadHouseholdProfileStateClient();
        let selectedKidsMaxFsk = TP_KIDS_MAX_FSK_PRESETS.includes(Number(st.kidsMaxFsk)) ? Number(st.kidsMaxFsk) : 12;
        const isKidsNow = st.activeProfileId === "kids";
        const hasPinNow = hasHouseholdFskPinConfiguredClient();

        // Modal-Modi: "overview" | "setup_pin_1" | "setup_pin_2" | "verify_unlock" | "verify_change_pin"
        let currentStep = "overview";
        if (opts.mode === "unlock_standard" && isKidsNow && hasPinNow) {
          currentStep = "verify_unlock";
        } else if (opts.mode === "setup_kids") {
          currentStep = hasPinNow ? "overview" : "setup_pin_1";
        }

        let pinBuffer = "";
        let firstSetupPin = "";
        let statusMsg = "";
        let statusTone = "muted"; // "muted" | "ok" | "error"
        let recoveryOpen = false;
        let busyVerify = false;

        const overlay = tpElClient("div", {
          id: "tpProfilePinModalOverlay",
          className: "tp-overlay-backdrop",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": "Profil & FSK-PIN",
          style: "z-index:100450;padding:16px",
          onClick: (ev) => {
            if (ev.target === overlay) closeHouseholdProfilePinModalClient(true);
          }
        });

        const card = tpElClient("div", {
          className: "tp-overlay-card",
          style: "max-width:440px;width:100%;max-height:92vh;overflow-y:auto"
        });
        overlay.appendChild(card);

        const renderCard = () => {
          const liveSt = loadHouseholdProfileStateClient();
          const liveIsKids = liveSt.activeProfileId === "kids";
          const liveHasPin = hasHouseholdFskPinConfiguredClient();
          const nowMs = Date.now();
          const lockRemainSec = liveSt.pinLockedUntil > nowMs ? Math.ceil((liveSt.pinLockedUntil - nowMs) / 1000) : 0;

          const header = tpElClient("div", { className: "tp-overlay-header" }, [
            tpElClient("div", { className: "tp-overlay-title ui-inline" }, [
              tpUiIcoNodeClient("shield", "ui-ico-sm"),
              tpElClient("span", {
                text: currentStep === "overview"
                  ? "Profile & Jugendschutz (FSK)"
                  : (currentStep === "verify_unlock"
                      ? "FSK-PIN eingeben"
                      : (currentStep === "setup_pin_2" ? "PIN wiederholen" : "FSK-PIN festlegen"))
              })
            ]),
            tpElClient("button", {
              type: "button",
              id: "tpProfilePinCloseBtn",
              className: "btn close-slate tp-close-btn",
              style: "min-width:44px;min-height:44px",
              title: "Schließen (Esc)",
              "aria-label": "Schließen",
              onClick: () => closeHouseholdProfilePinModalClient(true)
            }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
          ]);

          const bodyChildren = [header];

          // Aktives Profil Status-Banner
          bodyChildren.push(
            tpElClient("div", {
              style: "display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;margin-bottom:12px;" +
                (liveIsKids
                  ? "background:rgba(16,185,129,0.14);border:1px solid rgba(52,211,153,0.45);color:#d1fae5"
                  : "background:rgba(56,189,248,0.10);border:1px solid rgba(56,189,248,0.32);color:var(--text)")
            }, [
              tpElClient("div", { style: "display:flex;align-items:center;gap:8px;min-width:0" }, [
                tpUiIcoNodeClient(liveIsKids ? "shield" : "user", "ui-ico-sm"),
                tpElClient("div", undefined, [
                  tpElClient("div", {
                    style: "font-size:13px;font-weight:800",
                    text: liveIsKids
                      ? ("Aktiv: Kinder-Profil (bis FSK " + getActiveProfileMaxFskClient() + ")")
                      : "Aktiv: Standard-Profil (Alle FSK)"
                  }),
                  tpElClient("div", {
                    style: "font-size:11.5px;opacity:0.86;margin-top:2px",
                    text: liveIsKids
                      ? "FSK 16, FSK 18 & unbekannte FSK (?) sind überall gesperrt."
                      : (liveHasPin ? "FSK-PIN ist eingerichtet. 1-Klick-Wechsel ins Kinder-Profil möglich." : "Noch keine FSK-PIN gesetzt.")
                  })
                ])
              ])
            ])
          );

          if (currentStep === "overview") {
            // FSK-Altersgrenze fürs Kinder-Profil (nur im Standard-Profil oder nach PIN änderbar)
            const presetRow = tpElClient("div", {
              style: "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:8px 0 12px 0"
            }, TP_KIDS_MAX_FSK_PRESETS.map((fskVal) => {
              const isSelected = selectedKidsMaxFsk === fskVal;
              return tpElClient("button", {
                type: "button",
                className: "btn" + (isSelected ? " blue" : ""),
                disabled: liveIsKids,
                style: "min-height:46px;font-weight:800;font-size:13px;justify-content:center" + (liveIsKids ? ";opacity:0.65;cursor:not-allowed" : ""),
                text: "bis FSK " + fskVal,
                onClick: () => {
                  if (liveIsKids) return;
                  selectedKidsMaxFsk = fskVal;
                  const cur = loadHouseholdProfileStateClient();
                  cur.kidsMaxFsk = fskVal;
                  persistHouseholdProfileStateClient(cur);
                  renderCard();
                }
              });
            }));

            bodyChildren.push(
              tpElClient("div", {
                style: "padding:12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(148,163,184,0.22);margin-bottom:12px"
              }, [
                tpElClient("div", { style: "font-size:12.5px;font-weight:800;color:var(--text)", text: "Altersgrenze im Kinder-Profil" }),
                tpElClient("div", {
                  style: "font-size:11.5px;color:var(--muted);margin-top:3px;line-height:1.45",
                  text: "Im Kinder-Profil werden Titel über dieser Altersgrenze sowie unbewertete Titel (FSK ?) in Suche, Weiter schauen, Merkliste, Deep-Links und Zurück-Verlauf strikt ausgeblendet."
                }),
                presetRow
              ])
            );

            const actionBtns = [];
            if (!liveIsKids) {
              actionBtns.push(
                tpElClient("button", {
                  type: "button",
                  id: "tpProfileActivateKidsBtn",
                  className: "btn green",
                  style: "min-height:48px;width:100%;justify-content:center;font-weight:800;font-size:14px",
                  text: liveHasPin
                    ? ("🛡️ Kinder-Profil aktivieren (bis FSK " + selectedKidsMaxFsk + ")")
                    : ("🔐 FSK-PIN festlegen & Kinder-Profil aktivieren"),
                  onClick: () => {
                    if (liveHasPin) {
                      const next = loadHouseholdProfileStateClient();
                      next.activeProfileId = "kids";
                      next.kidsMaxFsk = selectedKidsMaxFsk;
                      persistHouseholdProfileStateClient(next);
                      closeHouseholdProfilePinModalClient(true);
                      refreshAllViewsAfterProfileChangeClient();
                      if (typeof showHudToast === "function") {
                        showHudToast("🛡️ Kinder-Profil aktiv (bis FSK " + selectedKidsMaxFsk + ", FSK 16/18 & FSK ? gesperrt).");
                      }
                    } else {
                      pinBuffer = "";
                      firstSetupPin = "";
                      statusMsg = "Wähle eine 4-stellige Eltern-PIN, um das Kinder-Profil abzusichern.";
                      statusTone = "muted";
                      currentStep = "setup_pin_1";
                      renderCard();
                    }
                  }
                })
              );
              if (liveHasPin) {
                actionBtns.push(
                  tpElClient("button", {
                    type: "button",
                    className: "btn",
                    style: "min-height:44px;width:100%;justify-content:center;font-size:12.5px",
                    text: "🔑 FSK-PIN ändern",
                    onClick: () => {
                      pinBuffer = "";
                      firstSetupPin = "";
                      statusMsg = "Gib zuerst deine aktuelle 4-stellige FSK-PIN ein.";
                      statusTone = "muted";
                      currentStep = "verify_change_pin";
                      renderCard();
                    }
                  })
                );
              }
            } else {
              actionBtns.push(
                tpElClient("button", {
                  type: "button",
                  id: "tpProfileUnlockStandardBtn",
                  className: "btn blue",
                  style: "min-height:48px;width:100%;justify-content:center;font-weight:800;font-size:14px",
                  text: "🔓 Mit FSK-PIN zum Standard-Profil wechseln",
                  onClick: () => {
                    pinBuffer = "";
                    statusMsg = "Gib deine 4-stellige Eltern-PIN ein, um alle Titel wieder freizugeben.";
                    statusTone = "muted";
                    currentStep = "verify_unlock";
                    renderCard();
                  }
                })
              );
            }
            bodyChildren.push(
              tpElClient("div", { style: "display:flex;flex-direction:column;gap:8px;margin-bottom:10px" }, actionBtns)
            );
          } else {
            // PIN-Eingabe-Ansicht mit großen Touch- & D-Pad-Tasten
            const subtitleText = currentStep === "setup_pin_1"
              ? "Neue 4-stellige Eltern-PIN eingeben"
              : (currentStep === "setup_pin_2"
                  ? "Neue 4-stellige PIN zur Bestätigung wiederholen"
                  : (currentStep === "verify_change_pin"
                      ? "Aktuelle 4-stellige FSK-PIN bestätigen"
                      : "4-stellige FSK-PIN eingeben (Standard-Profil)"));

            bodyChildren.push(
              tpElClient("div", {
                style: "text-align:center;font-size:13px;font-weight:700;color:var(--text);margin-bottom:10px",
                text: subtitleText
              })
            );

            // 4 große PIN-Punkte
            const dotNodes = [];
            for (let i = 0; i < TP_PIN_LENGTH; i++) {
              const filled = i < pinBuffer.length;
              dotNodes.push(
                tpElClient("div", {
                  "aria-hidden": "true",
                  style: "width:48px;height:48px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;transition:all 120ms ease;" +
                    (filled
                      ? "background:rgba(56,189,248,0.22);border:2px solid #38bdf8;color:#e0f2fe"
                      : "background:rgba(255,255,255,0.04);border:1.5px solid rgba(148,163,184,0.38);color:transparent"),
                  text: filled ? "●" : "○"
                })
              );
            }
            bodyChildren.push(
              tpElClient("div", {
                id: "tpPinDotsDisplay",
                style: "display:flex;justify-content:center;gap:12px;margin-bottom:12px",
                "aria-label": pinBuffer.length + " von " + TP_PIN_LENGTH + " Ziffern eingegeben"
              }, dotNodes)
            );

            if (lockRemainSec > 0) {
              bodyChildren.push(
                tpElClient("div", {
                  style: "text-align:center;font-size:12.5px;font-weight:700;color:#fca5a5;margin-bottom:10px;padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35)",
                  text: "⏳ Zu viele Fehlversuche – bitte " + lockRemainSec + " Sekunden warten."
                })
              );
            } else if (statusMsg) {
              const msgColor = statusTone === "error" ? "#fca5a5" : (statusTone === "ok" ? "#86efac" : "var(--muted)");
              bodyChildren.push(
                tpElClient("div", {
                  style: "text-align:center;font-size:12px;font-weight:600;color:" + msgColor + ";margin-bottom:10px;line-height:1.4",
                  text: statusMsg
                })
              );
            }

            const submitCurrentPin = async () => {
              if (busyVerify) return;
              const cur = loadHouseholdProfileStateClient();
              if (cur.pinLockedUntil > Date.now()) {
                renderCard();
                return;
              }
              if (pinBuffer.length < TP_PIN_LENGTH) {
                statusMsg = "Bitte alle " + TP_PIN_LENGTH + " Ziffern eingeben.";
                statusTone = "error";
                renderCard();
                return;
              }
              busyVerify = true;
              try {
                if (currentStep === "setup_pin_1") {
                  firstSetupPin = pinBuffer;
                  pinBuffer = "";
                  statusMsg = "Bitte dieselbe PIN noch einmal eingeben.";
                  statusTone = "muted";
                  currentStep = "setup_pin_2";
                  renderCard();
                  return;
                }
                if (currentStep === "setup_pin_2") {
                  if (pinBuffer !== firstSetupPin) {
                    firstSetupPin = "";
                    pinBuffer = "";
                    statusMsg = "❌ PINs stimmen nicht überein – bitte erneut eingeben.";
                    statusTone = "error";
                    currentStep = "setup_pin_1";
                    renderCard();
                    return;
                  }
                  const newSalt = generatePinSaltHexClient();
                  const newHash = await hashHouseholdPinHexClient(pinBuffer, newSalt);
                  const next = loadHouseholdProfileStateClient();
                  next.pinSaltHex = newSalt;
                  next.pinHashHex = newHash;
                  next.pinFailedCount = 0;
                  next.pinLockedUntil = 0;
                  next.kidsMaxFsk = selectedKidsMaxFsk;
                  const activateKids = opts.mode !== "change_only" && !liveIsKids;
                  if (activateKids) {
                    next.activeProfileId = "kids";
                  }
                  persistHouseholdProfileStateClient(next);
                  closeHouseholdProfilePinModalClient(true);
                  refreshAllViewsAfterProfileChangeClient();
                  if (typeof showHudToast === "function") {
                    showHudToast(
                      activateKids
                        ? ("🛡️ FSK-PIN gespeichert · Kinder-Profil aktiv (bis FSK " + selectedKidsMaxFsk + ", FSK ? gesperrt).")
                        : "✅ FSK-PIN erfolgreich aktualisiert."
                    );
                  }
                  return;
                }
                if (currentStep === "verify_unlock" || currentStep === "verify_change_pin") {
                  const candidateHash = await hashHouseholdPinHexClient(pinBuffer, cur.pinSaltHex);
                  if (candidateHash && cur.pinHashHex && candidateHash === cur.pinHashHex) {
                    cur.pinFailedCount = 0;
                    cur.pinLockedUntil = 0;
                    if (currentStep === "verify_change_pin") {
                      persistHouseholdProfileStateClient(cur);
                      pinBuffer = "";
                      firstSetupPin = "";
                      statusMsg = "PIN bestätigt. Wähle jetzt eine neue 4-stellige PIN.";
                      statusTone = "ok";
                      currentStep = "setup_pin_1";
                      opts.mode = "change_only";
                      renderCard();
                      return;
                    }
                    cur.activeProfileId = "standard";
                    persistHouseholdProfileStateClient(cur);
                    closeHouseholdProfilePinModalClient(true);
                    refreshAllViewsAfterProfileChangeClient();
                    if (typeof showHudToast === "function") {
                      showHudToast("🔓 Standard-Profil freigeschaltet.");
                    }
                    if (typeof opts.onUnlocked === "function") {
                      try { opts.onUnlocked(); } catch (_ue) {}
                    }
                    return;
                  }
                  cur.pinFailedCount = Number(cur.pinFailedCount || 0) + 1;
                  if (cur.pinFailedCount >= TP_PIN_MAX_FAILED_ATTEMPTS) {
                    cur.pinFailedCount = 0;
                    cur.pinLockedUntil = Date.now() + TP_PIN_LOCKOUT_MS;
                  }
                  persistHouseholdProfileStateClient(cur);
                  pinBuffer = "";
                  const rem = Math.max(0, TP_PIN_MAX_FAILED_ATTEMPTS - cur.pinFailedCount);
                  statusMsg = cur.pinLockedUntil > Date.now()
                    ? "⛔ Falsche PIN – Eingabe für 30 Sekunden gesperrt."
                    : ("❌ Falsche PIN (" + rem + " Versuche verbleibend).");
                  statusTone = "error";
                  renderCard();
                }
              } finally {
                busyVerify = false;
              }
            };

            const pushDigit = (digitStr) => {
              if (busyVerify || lockRemainSec > 0) return;
              if (pinBuffer.length >= TP_PIN_LENGTH) return;
              pinBuffer += digitStr;
              statusMsg = "";
              renderCard();
              if (pinBuffer.length === TP_PIN_LENGTH) {
                setTimeout(() => { void submitCurrentPin(); }, 90);
              }
            };

            const keypadDefs = [
              { label: "1", act: () => pushDigit("1"), id: "tpPinKey_1" },
              { label: "2", act: () => pushDigit("2"), id: "tpPinKey_2" },
              { label: "3", act: () => pushDigit("3"), id: "tpPinKey_3" },
              { label: "4", act: () => pushDigit("4"), id: "tpPinKey_4" },
              { label: "5", act: () => pushDigit("5"), id: "tpPinKey_5" },
              { label: "6", act: () => pushDigit("6"), id: "tpPinKey_6" },
              { label: "7", act: () => pushDigit("7"), id: "tpPinKey_7" },
              { label: "8", act: () => pushDigit("8"), id: "tpPinKey_8" },
              { label: "9", act: () => pushDigit("9"), id: "tpPinKey_9" },
              { label: "⌫", title: "Letzte Ziffer löschen", act: () => { if (pinBuffer.length > 0) { pinBuffer = pinBuffer.slice(0, -1); renderCard(); } }, id: "tpPinKey_del" },
              { label: "0", act: () => pushDigit("0"), id: "tpPinKey_0" },
              { label: "✓", title: "Bestätigen", cls: "blue", act: () => { void submitCurrentPin(); }, id: "tpPinKey_ok" }
            ];

            const keypadGrid = tpElClient("div", {
              style: "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;max-width:296px;margin:0 auto 12px auto"
            }, keypadDefs.map((k) => tpElClient("button", {
              type: "button",
              id: k.id,
              className: "btn" + (k.cls ? (" " + k.cls) : ""),
              disabled: lockRemainSec > 0,
              title: k.title || ("Ziffer " + k.label),
              "aria-label": k.title || ("Ziffer " + k.label),
              style: "min-height:54px;min-width:64px;font-size:20px;font-weight:800;justify-content:center;border-radius:12px",
              text: k.label,
              onClick: k.act
            })));

            bodyChildren.push(keypadGrid);
            bodyChildren.push(
              tpElClient("div", { style: "display:flex;justify-content:center;margin-bottom:8px" }, [
                tpElClient("button", {
                  type: "button",
                  className: "btn",
                  style: "min-height:44px;font-size:12.5px",
                  text: "← Zurück zur Profil-Übersicht",
                  onClick: () => {
                    pinBuffer = "";
                    firstSetupPin = "";
                    statusMsg = "";
                    currentStep = "overview";
                    renderCard();
                  }
                })
              ])
            );
          }

          // Verständlicher Recovery-Hinweis bei vergessener PIN
          const recoveryToggle = tpElClient("button", {
            type: "button",
            className: "btn",
            style: "width:100%;min-height:44px;justify-content:space-between;font-size:12px;color:var(--muted);background:rgba(255,255,255,0.02)",
            onClick: () => {
              recoveryOpen = !recoveryOpen;
              renderCard();
            }
          }, [
            tpElClient("span", { text: "❓ FSK-PIN vergessen? (Wiederherstellungs-Hinweis)" }),
            tpElClient("span", { text: recoveryOpen ? "▲" : "▼" })
          ]);
          bodyChildren.push(recoveryToggle);

          if (recoveryOpen) {
            bodyChildren.push(
              tpElClient("div", {
                style: "margin-top:8px;padding:11px 12px;border-radius:10px;background:rgba(245,158,11,0.10);border:1px solid rgba(245,158,11,0.35);font-size:12px;color:var(--text);line-height:1.5"
              }, [
                tpElClient("div", {
                  style: "font-weight:800;margin-bottom:4px",
                  text: "So setzt du eine vergessene FSK-PIN sicher zurück:"
                }),
                tpElClient("div", {
                  style: "color:var(--muted);margin-bottom:8px",
                  text: "Die FSK-PIN wird ausschließlich als kryptografischer Hash lokal auf diesem Gerät gespeichert. Wenn du die PIN vergessen hast, melde dich über dein Telegram-Konto kurz ab und neu an — dabei wird die lokale PIN-Sperre aufgehoben, während dein verschlüsselter Katalog, deine Merkliste und dein Wiedergabe-Fortschritt erhalten bleiben."
                }),
                tpElClient("button", {
                  type: "button",
                  className: "btn danger",
                  style: "min-height:44px;width:100%;justify-content:center;font-size:12.5px;font-weight:700",
                  text: "🔄 Abmelden & lokale FSK-PIN zurücksetzen",
                  onClick: async () => {
                    const okReset = typeof showCustomConfirm === "function"
                      ? await showCustomConfirm(
                          "Möchtest du dich abmelden und die lokale FSK-PIN auf diesem Gerät zurücksetzen? Nach dem erneuten Login sind dein Katalog und dein Wiedergabe-Fortschritt wieder verfügbar.",
                          "Abmelden & PIN zurücksetzen"
                        )
                      : true;
                    if (!okReset) return;
                    persistHouseholdProfileStateClient(getDefaultHouseholdProfileStateClient());
                    closeHouseholdProfilePinModalClient(false);
                    updateHeaderProfileBadgeDomClient();
                    if (typeof logoutWebSession === "function") {
                      logoutWebSession();
                    } else {
                      refreshAllViewsAfterProfileChangeClient();
                    }
                    if (typeof showHudToast === "function") {
                      showHudToast("✅ Lokale FSK-PIN wurde zurückgesetzt. Bitte neu anmelden.");
                    }
                  }
                })
              ])
            );
          }

          card.replaceChildren(...bodyChildren);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof syncTelegramBackButtonClient === "function") {
            syncTelegramBackButtonClient();
          }
          setTimeout(() => {
            const firstTarget = document.getElementById("tpPinKey_1") ||
              document.getElementById("tpProfileUnlockStandardBtn") ||
              document.getElementById("tpProfileActivateKidsBtn") ||
              document.getElementById("tpProfilePinCloseBtn");
            if (!firstTarget || !firstTarget.isConnected) return;
            if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(firstTarget, false);
            } else if (typeof firstTarget.focus === "function") {
              try { firstTarget.focus({ preventScroll: true }); } catch (_e) {}
            }
          }, 25);
        };

        // Physische Tastatur (Ziffern 0-9, Backspace, Enter, Escape) unterstützen
        _tpPinModalKeydownHandler = (ev) => {
          if (!document.getElementById("tpProfilePinModalOverlay")) return;
          const k = String(ev.key || "");
          if (k === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            closeHouseholdProfilePinModalClient(true);
            return;
          }
          if (currentStep === "overview") return;
          if (/^[0-9]$/.test(k)) {
            ev.preventDefault();
            ev.stopPropagation();
            const btn = document.getElementById("tpPinKey_" + k);
            if (btn && !btn.disabled) btn.click();
          } else if (k === "Backspace") {
            ev.preventDefault();
            ev.stopPropagation();
            const delBtn = document.getElementById("tpPinKey_del");
            if (delBtn && !delBtn.disabled) delBtn.click();
          } else if (k === "Enter") {
            const active = document.activeElement;
            if (!active || !active.id || !active.id.startsWith("tpPinKey_")) {
              ev.preventDefault();
              ev.stopPropagation();
              const okBtn = document.getElementById("tpPinKey_ok");
              if (okBtn && !okBtn.disabled) okBtn.click();
            }
          }
        };
        window.addEventListener("keydown", _tpPinModalKeydownHandler, true);

        document.body.appendChild(overlay);
        renderCard();
      }

      if (typeof window !== "undefined") {
        window.getActiveHouseholdProfileClient = getActiveHouseholdProfileClient;
        window.isKidsProfileActiveClient = isKidsProfileActiveClient;
        window.getActiveProfileMaxFskClient = getActiveProfileMaxFskClient;
        window.getActiveProfileCacheTagClient = getActiveProfileCacheTagClient;
        window.hasHouseholdFskPinConfiguredClient = hasHouseholdFskPinConfiguredClient;
        window.parseStrictFskAgeClient = parseStrictFskAgeClient;
        window.resolveFskAgeForMediaClient = resolveFskAgeForMediaClient;
        window.isMediaAllowedByActiveProfileClient = isMediaAllowedByActiveProfileClient;
        window.getKidsProfileBlockReasonClient = getKidsProfileBlockReasonClient;
        window.filterMediaListByActiveProfileClient = filterMediaListByActiveProfileClient;
        window.isMediaTombstonedClient = isMediaTombstonedClient;
        window.filterMediaListSafeClient = filterMediaListSafeClient;
        window.scrubBlockedDeepLinkUrlParamsClient = scrubBlockedDeepLinkUrlParamsClient;
        window.notifyKidsProfileBlockedMediaClient = notifyKidsProfileBlockedMediaClient;
        window.enforceActiveProfileOnCurrentViewClient = enforceActiveProfileOnCurrentViewClient;
        window.updateHeaderProfileBadgeDomClient = updateHeaderProfileBadgeDomClient;
        window.openSidebarFskProtectionModalClient = openSidebarFskProtectionModalClient;
        window.openHouseholdProfilePinModalClient = openHouseholdProfilePinModalClient;
        window.closeHouseholdProfilePinModalClient = closeHouseholdProfilePinModalClient;
      }

      // Header-Profil-Badge beim Laden sofort einhängen
      if (typeof document !== "undefined") {
        if (document.readyState === "loading") {
          document.addEventListener("DOMContentLoaded", () => {
            try { updateHeaderProfileBadgeDomClient(); } catch (_e) {}
          }, { once: true });
        } else {
          setTimeout(() => {
            try { updateHeaderProfileBadgeDomClient(); } catch (_e) {}
          }, 0);
        }
      }

