    <script>
      window.__TMA_BOOTSTRAP__ = {
        workerOrigin: ${JSON.stringify(workerOrigin).replace(/</g, String.fromCharCode(92) + "u003c")},
        GENRE_EMOJIS: ${JSON.stringify(GENRE_EMOJIS).replace(/</g, String.fromCharCode(92) + "u003c")},
        MOVIE_GENRES: ${JSON.stringify(MOVIE_GENRES).replace(/</g, String.fromCharCode(92) + "u003c")},
        SERIES_GENRES: ${JSON.stringify(SERIES_GENRES).replace(/</g, String.fromCharCode(92) + "u003c")},
        PLATFORM_OPTIONS: ${JSON.stringify(PLATFORM_OPTIONS).replace(/</g, String.fromCharCode(92) + "u003c")},
        STUDIO_OPTIONS: ${JSON.stringify(STUDIO_OPTIONS).replace(/</g, String.fromCharCode(92) + "u003c")},
        ERA_OPTIONS: ${JSON.stringify(ERA_OPTIONS).replace(/</g, String.fromCharCode(92) + "u003c")},
        FSK_OPTIONS: ${JSON.stringify(FSK_OPTIONS).replace(/</g, String.fromCharCode(92) + "u003c")},
        FEATURED_COLLECTIONS: ${JSON.stringify(FEATURED_COLLECTIONS).replace(/</g, String.fromCharCode(92) + "u003c")},
        CINEMATIC_UNIVERSES: ${JSON.stringify(CINEMATIC_UNIVERSES).replace(/</g, String.fromCharCode(92) + "u003c")}
      };
    </script>
    <!-- @TMA_STATIC_JS_START -->
    <script>
      const __TMA_BOOT = (typeof window !== "undefined" && window.__TMA_BOOTSTRAP__) || {};
      const API_BASE = (__TMA_BOOT.workerOrigin || (typeof location !== "undefined" ? location.origin : "")) + "/api/tma";
      const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
      window._tmaHomeScreenStatus = "unknown";
      window._tmaAppDeactivated = false;

      const TP_SVG_NS_CLIENT = "http://www.w3.org/2000/svg";
      const TP_SVG_ALLOWED_TAGS_CLIENT = new Set(["svg", "path", "circle", "rect", "polygon", "ellipse", "line", "polyline", "text", "g"]);
      const TP_SAFE_HTML_BLOCKED_TAGS_CLIENT = new Set(["script", "iframe", "object", "embed", "applet", "base", "meta", "link", "style"]);

      function tpClearElClient(el) {
        if (!el) return;
        if (typeof el.replaceChildren === "function") el.replaceChildren();
        else while (el.firstChild) el.removeChild(el.firstChild);
      }

      function tpElClient(tag, attrs, children) {
        const node = document.createElement(tag);
        if (attrs && typeof attrs === "object") {
          for (const [k, v] of Object.entries(attrs)) {
            if (v === null || v === undefined || v === false) continue;
            if (k === "class" || k === "className") {
              node.className = String(v);
            } else if (k === "text") {
              node.textContent = String(v);
            } else if (k === "style" && typeof v === "string") {
              node.style.cssText = v;
            } else if (k.startsWith("on") && typeof v === "function") {
              node.addEventListener(k.slice(2).toLowerCase(), v);
            } else if (v === true) {
              node.setAttribute(k, "");
            } else {
              node.setAttribute(k, String(v));
            }
          }
        }
        const appendChildSafe = (c) => {
          if (c === null || c === undefined || c === false) return;
          if (Array.isArray(c)) {
            c.forEach(appendChildSafe);
          } else if (typeof Node !== "undefined" && c instanceof Node) {
            node.appendChild(c);
          } else {
            node.appendChild(document.createTextNode(String(c)));
          }
        };
        if (children !== undefined) appendChildSafe(children);
        return node;
      }

      function tpSvgElClient(tag, attrs, children) {
        const node = document.createElementNS(TP_SVG_NS_CLIENT, tag);
        if (attrs && typeof attrs === "object") {
          for (const [k, v] of Object.entries(attrs)) {
            if (v === null || v === undefined || v === false) continue;
            node.setAttribute(k, String(v));
          }
        }
        if (Array.isArray(children)) {
          children.forEach((c) => {
            if (c && typeof Node !== "undefined" && c instanceof Node) node.appendChild(c);
            else if (c !== null && c !== undefined && c !== false) node.appendChild(document.createTextNode(String(c)));
          });
        } else if (children !== undefined && children !== null && children !== false) {
          if (typeof Node !== "undefined" && children instanceof Node) node.appendChild(children);
          else node.appendChild(document.createTextNode(String(children)));
        }
        return node;
      }

      function tpSvgNodeFromStaticMarkupClient(svgMarkup) {
        const str = String(svgMarkup || "").trim();
        if (!str || typeof DOMParser === "undefined") return document.createDocumentFragment();
        const doc = new DOMParser().parseFromString(str, "image/svg+xml");
        const srcRoot = doc && doc.documentElement;
        if (!srcRoot || String(srcRoot.localName || "").toLowerCase() !== "svg") {
          return document.createDocumentFragment();
        }
        const cloneSvgNode = (src) => {
          if (src.nodeType === 3) return document.createTextNode(src.nodeValue || "");
          if (src.nodeType !== 1) return null;
          const tag = String(src.localName || src.tagName || "").toLowerCase();
          if (!TP_SVG_ALLOWED_TAGS_CLIENT.has(tag)) return null;
          const out = document.createElementNS(TP_SVG_NS_CLIENT, tag);
          if (src.attributes) {
            for (let i = 0; i < src.attributes.length; i++) {
              const a = src.attributes[i];
              const aName = String(a.name || "");
              const aLow = aName.toLowerCase();
              if (aLow.startsWith("on") || aLow === "href" || aLow === "xlink:href") continue;
              out.setAttribute(aName, a.value);
            }
          }
          for (let i = 0; i < src.childNodes.length; i++) {
            const ch = cloneSvgNode(src.childNodes[i]);
            if (ch) out.appendChild(ch);
          }
          return out;
        };
        return cloneSvgNode(srcRoot) || document.createDocumentFragment();
      }

      function tpUiIcoNodeClient(name, extraCls) {
        return tpSvgNodeFromStaticMarkupClient(uiIcoClient(name, extraCls));
      }

      function tpGenreIcoNodeClient(name, extraCls) {
        return tpSvgNodeFromStaticMarkupClient(getGenreIconSvgClient(name, extraCls));
      }

      function tpCloseIcoNodeClient(extraCls) {
        return tpSvgElClient("svg", {
          "class": extraCls || "ui-ico tp-close-ico",
          viewBox: "0 0 24 24",
          "aria-hidden": "true"
        }, [
          tpSvgElClient("path", { d: "M18 6 6 18M6 6l12 12" })
        ]);
      }

      function tpBuildSafeFragmentFromTrustedTemplateClient(markup) {
        const frag = document.createDocumentFragment();
        const str = String(markup || "");
        if (!str || typeof DOMParser === "undefined") return frag;
        const parsed = new DOMParser().parseFromString(str, "text/html");
        const body = parsed && parsed.body;
        if (!body) return frag;
        const cloneSafe = (src, inSvg) => {
          if (src.nodeType === 3) return document.createTextNode(src.nodeValue || "");
          if (src.nodeType !== 1) return null;
          const tag = String(src.localName || src.tagName || "").toLowerCase();
          if (TP_SAFE_HTML_BLOCKED_TAGS_CLIENT.has(tag)) return null;
          const isSvgCtx = inSvg || tag === "svg";
          if (isSvgCtx && !TP_SVG_ALLOWED_TAGS_CLIENT.has(tag)) return null;
          const out = isSvgCtx ? document.createElementNS(TP_SVG_NS_CLIENT, tag) : document.createElement(tag);
          if (src.attributes) {
            for (let i = 0; i < src.attributes.length; i++) {
              const a = src.attributes[i];
              const aName = String(a.name || "");
              const aLow = aName.toLowerCase();
              const aVal = String(a.value || "");
              if (aLow === "srcdoc") continue;
              if (aLow === "href" || aLow === "src" || aLow === "xlink:href" || aLow === "action" || aLow === "formaction") {
                const normalizedScheme = aVal.replace(/[\\u0000-\\u0020\\u007f]+/g, "").toLowerCase();
                if (/^(javascript|vbscript|data):/i.test(normalizedScheme)) continue;
              }
              if (isSvgCtx && aLow.startsWith("on")) continue;
              out.setAttribute(aName, aVal);
            }
          }
          for (let i = 0; i < src.childNodes.length; i++) {
            const ch = cloneSafe(src.childNodes[i], isSvgCtx);
            if (ch) out.appendChild(ch);
          }
          return out;
        };
        for (let i = 0; i < body.childNodes.length; i++) {
          const ch = cloneSafe(body.childNodes[i], false);
          if (ch) frag.appendChild(ch);
        }
        return frag;
      }

      function tpMountSafeTemplateClient(targetEl, markup) {
        if (!targetEl) return;
        tpClearElClient(targetEl);
        targetEl.appendChild(tpBuildSafeFragmentFromTrustedTemplateClient(markup));
      }

      function tpAppendSafeTemplateClient(targetEl, markup) {
        if (!targetEl) return;
        targetEl.appendChild(tpBuildSafeFragmentFromTrustedTemplateClient(markup));
      }

      function tpReplaceOuterSafeTemplateClient(targetEl, markup) {
        if (!targetEl || !targetEl.parentNode) return;
        targetEl.parentNode.replaceChild(tpBuildSafeFragmentFromTrustedTemplateClient(markup), targetEl);
      }

      if (typeof window !== "undefined") {
        window.tpClearElClient = tpClearElClient;
        window.tpElClient = tpElClient;
        window.tpBuildSafeFragmentFromTrustedTemplateClient = tpBuildSafeFragmentFromTrustedTemplateClient;
        window.tpMountSafeTemplateClient = tpMountSafeTemplateClient;
        window.tpAppendSafeTemplateClient = tpAppendSafeTemplateClient;
        window.tpReplaceOuterSafeTemplateClient = tpReplaceOuterSafeTemplateClient;
      }

      (function runEarlySecureContextBootGuard() {
        try {
          const isSecure = Boolean(typeof window !== "undefined" && window.isSecureContext && window.crypto && window.crypto.subtle);
          if (isSecure) return;
          const renderWarn = function() {
            if (!document.body || document.getElementById("tpSecureContextGuardModal")) return;
            const backdrop = document.createElement("div");
            backdrop.id = "tpSecureContextGuardModal";
            backdrop.className = "tp-overlay-backdrop";
            backdrop.style.zIndex = "999999";
            backdrop.setAttribute("role", "alertdialog");
            backdrop.setAttribute("aria-modal", "true");
            backdrop.setAttribute("aria-label", "HTTPS-Verbindung erforderlich");
            const card = document.createElement("div");
            card.className = "tp-overlay-card is-warn";
            const header = document.createElement("div");
            header.className = "tp-overlay-header";
            const h = document.createElement("div");
            h.className = "tp-overlay-title";
            h.style.color = "#f87171";
            h.textContent = "HTTPS-Verbindung erforderlich";
            const onGuardKeyDown = function(ev) {
              if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                dismissGuard();
              }
            };
            const dismissGuard = function() {
              window.removeEventListener("keydown", onGuardKeyDown, true);
              backdrop.remove();
              if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
            };
            const closeBtn = document.createElement("button");
            closeBtn.id = "tpSecureCtxDismissBtn";
            closeBtn.type = "button";
            closeBtn.className = "btn close-slate tp-close-btn";
            closeBtn.title = "Schließen (Esc)";
            closeBtn.setAttribute("aria-label", "Schließen");
            closeBtn.replaceChildren(tpCloseIcoNodeClient());
            closeBtn.addEventListener("click", dismissGuard);
            header.appendChild(h);
            header.appendChild(closeBtn);
            const p = document.createElement("p");
            p.className = "tp-overlay-desc";
            p.textContent = "TelePort benötigt HTTPS (window.isSecureContext & WebCrypto crypto.subtle) für die Ende-zu-Ende-Verschlüsselung. Bitte öffne die App über https:// statt über unverschlüsseltes HTTP.";
            const actions = document.createElement("div");
            actions.className = "tp-overlay-actions";
            if (window.location && window.location.protocol === "http:" && window.location.host) {
              const a = document.createElement("a");
              a.href = "https://" + window.location.host + window.location.pathname + window.location.search + window.location.hash;
              a.className = "btn blue";
              a.style.textDecoration = "none";
              a.textContent = "Mit HTTPS öffnen";
              actions.appendChild(a);
            }
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn";
            btn.textContent = "Verstanden";
            btn.addEventListener("click", dismissGuard);
            actions.appendChild(btn);
            card.appendChild(header);
            card.appendChild(p);
            card.appendChild(actions);
            backdrop.appendChild(card);
            backdrop.addEventListener("click", function(ev) { if (ev.target === backdrop) dismissGuard(); });
            window.addEventListener("keydown", onGuardKeyDown, true);
            document.body.appendChild(backdrop);
          };
          if (document.body) renderWarn();
          else document.addEventListener("DOMContentLoaded", renderWarn, { once: true });
        } catch (_e) {}
      })();

      let _tmaSafeSyncRaf = 0;
      let _tmaSafeSyncTimer = null;

      function isRealTelegramMiniAppClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          if (!liveTg) return false;
          const plat = String(liveTg.platform || "").toLowerCase();
          const hasPlatform = Boolean(plat && plat !== "unknown");
          const hasInitData = Boolean(typeof liveTg.initData === "string" && liveTg.initData.trim().length > 0);
          const hasUnsafe = Boolean(liveTg.initDataUnsafe && (liveTg.initDataUnsafe.user || liveTg.initDataUnsafe.query_id || liveTg.initDataUnsafe.chat_instance));
          return Boolean(hasPlatform || hasInitData || hasUnsafe || liveTg.isFullscreen);
        } catch (_e) {
          return false;
        }
      }

      function readTelegramCssInsetPxClient(varName) {
        try {
          const raw = window.getComputedStyle(document.documentElement).getPropertyValue(varName);
          const parsed = parseFloat(String(raw || "").trim());
          return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        } catch (_e) {
          return 0;
        }
      }

      function syncTelegramSafeAreaInsetsClient(scheduleRecheck = true) {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          const root = document.documentElement;
          if (!root) return;
          const isTma = isRealTelegramMiniAppClient();
          const isFs = Boolean(liveTg && liveTg.isFullscreen);
          const sa = (liveTg && liveTg.safeAreaInset && typeof liveTg.safeAreaInset === "object") ? liveTg.safeAreaInset : {};
          const csa = (liveTg && liveTg.contentSafeAreaInset && typeof liveTg.contentSafeAreaInset === "object") ? liveTg.contentSafeAreaInset : {};

          const jsTop = Number(sa.top || 0) + Number(csa.top || 0);
          const jsBottom = Number(sa.bottom || 0) + Number(csa.bottom || 0);
          const jsLeft = Number(sa.left || 0) + Number(csa.left || 0);
          const jsRight = Number(sa.right || 0) + Number(csa.right || 0);

          const cssSaTop = readTelegramCssInsetPxClient("--tg-safe-area-inset-top");
          const cssCsaTop = readTelegramCssInsetPxClient("--tg-content-safe-area-inset-top");
          const cssTop = cssSaTop + cssCsaTop;
          const cssBottom = readTelegramCssInsetPxClient("--tg-safe-area-inset-bottom") + readTelegramCssInsetPxClient("--tg-content-safe-area-inset-bottom");
          const cssLeft = readTelegramCssInsetPxClient("--tg-safe-area-inset-left") + readTelegramCssInsetPxClient("--tg-content-safe-area-inset-left");
          const cssRight = readTelegramCssInsetPxClient("--tg-safe-area-inset-right") + readTelegramCssInsetPxClient("--tg-content-safe-area-inset-right");

          const mergedTop = Math.max(0, Math.round(Math.max(jsTop, cssTop)));
          const mergedBottom = Math.max(0, Math.round(Math.max(jsBottom, cssBottom)));
          const mergedLeft = Math.max(0, Math.round(Math.max(jsLeft, cssLeft)));
          const mergedRight = Math.max(0, Math.round(Math.max(jsRight, cssRight)));

          const plat = String((liveTg && liveTg.platform) || "").toLowerCase();
          const isMobileLike = plat === "ios" || plat === "android" || (typeof window !== "undefined" && window.innerWidth <= 760);

          let topCssValue = "env(safe-area-inset-top, 0px)";
          if (isFs) {
            if (mergedTop >= 24) {
              topCssValue = "max(env(safe-area-inset-top, 0px), " + mergedTop + "px)";
            } else {
              topCssValue = isMobileLike ? "calc(env(safe-area-inset-top, 0px) + 52px)" : "44px";
            }
          } else if (isTma && (Number(csa.top || 0) > 0 || cssCsaTop > 0 || mergedTop > 0)) {
            topCssValue = "max(env(safe-area-inset-top, 0px), " + mergedTop + "px)";
          }

          root.style.setProperty("--tg-safe-top", topCssValue);
          root.style.setProperty(
            "--tg-safe-bottom",
            isTma && mergedBottom > 0 ? ("max(env(safe-area-inset-bottom, 0px), " + mergedBottom + "px)") : "env(safe-area-inset-bottom, 0px)"
          );
          root.style.setProperty(
            "--tg-safe-left",
            isTma && mergedLeft > 0 ? ("max(env(safe-area-inset-left, 0px), " + mergedLeft + "px)") : "env(safe-area-inset-left, 0px)"
          );
          root.style.setProperty(
            "--tg-safe-right",
            isTma && mergedRight > 0 ? ("max(env(safe-area-inset-right, 0px), " + mergedRight + "px)") : "env(safe-area-inset-right, 0px)"
          );

          if (document.body) {
            document.body.classList.toggle("tg-miniapp-active", isTma);
            document.body.classList.toggle("tg-fullscreen-active", isFs);
          }
          if (isTma && typeof syncTelegramWebAppColorsClient === "function") {
            syncTelegramWebAppColorsClient(typeof appTheme !== "undefined" ? appTheme : "dark");
          }
          if (typeof syncStickyHeaderCssVars === "function") {
            syncStickyHeaderCssVars();
          }
          if (scheduleRecheck && typeof window !== "undefined") {
            if (_tmaSafeSyncRaf && typeof window.cancelAnimationFrame === "function") {
              window.cancelAnimationFrame(_tmaSafeSyncRaf);
            }
            if (typeof window.requestAnimationFrame === "function") {
              _tmaSafeSyncRaf = window.requestAnimationFrame(function() {
                _tmaSafeSyncRaf = 0;
                if (typeof syncStickyHeaderCssVars === "function") syncStickyHeaderCssVars();
              });
            }
            if (_tmaSafeSyncTimer) clearTimeout(_tmaSafeSyncTimer);
            _tmaSafeSyncTimer = setTimeout(function() {
              _tmaSafeSyncTimer = null;
              syncTelegramSafeAreaInsetsClient(false);
            }, 180);
          }
        } catch (_e) {}
      }

      function hideTmaMobileKeyboardClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          if (liveTg && typeof liveTg.hideKeyboard === "function") {
            liveTg.hideKeyboard();
          }
        } catch (_e) {}
        try {
          const ae = document.activeElement;
          if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA") && typeof ae.blur === "function") {
            ae.blur();
          }
        } catch (_e) {}
      }

      function refreshTelegramHomeScreenStatusClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          if (!liveTg) return;
          if (typeof liveTg.checkHomeScreenStatus === "function") {
            liveTg.checkHomeScreenStatus(function(status) {
              const norm = String(status || "unknown").toLowerCase();
              window._tmaHomeScreenStatus = norm;
              if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
                renderFilterSidebarContent(false);
              }
            });
          } else if (typeof liveTg.addToHomeScreen !== "function") {
            window._tmaHomeScreenStatus = "unsupported";
          }
        } catch (_e) {}
      }

      if (tg) {
        try {
          tg.ready();
          tg.expand();
          if (typeof tg.disableVerticalSwipes === "function") {
            tg.disableVerticalSwipes();
          }
          syncTelegramSafeAreaInsetsClient();
          refreshTelegramHomeScreenStatusClient();
          if (typeof tg.onEvent === "function" && !window._tmaWebAppEventsBound) {
            window._tmaWebAppEventsBound = true;
            const onSafeOrFsChange = function() {
              syncTelegramSafeAreaInsetsClient();
              if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
                renderFilterSidebarContent(false);
              }
            };
            tg.onEvent("safeAreaChanged", onSafeOrFsChange);
            tg.onEvent("contentSafeAreaChanged", onSafeOrFsChange);
            tg.onEvent("fullscreenChanged", onSafeOrFsChange);
            tg.onEvent("viewportChanged", onSafeOrFsChange);
            tg.onEvent("homeScreenAdded", function() {
              window._tmaHomeScreenStatus = "added";
              if (typeof showHudToast === "function") {
                showHudToast("✅ TelePort wurde zum Startbildschirm hinzugefügt!");
              }
              if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
                renderFilterSidebarContent(false);
              }
            });
            tg.onEvent("deactivated", function() {
              window._tmaAppDeactivated = true;
              try {
                if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
              } catch (_e) {}
              try {
                if (typeof stopDetailBackgroundVideoTeaserClient === "function") stopDetailBackgroundVideoTeaserClient();
              } catch (_e) {}
            });
            tg.onEvent("activated", function() {
              window._tmaAppDeactivated = false;
              syncTelegramSafeAreaInsetsClient(true);
            });
          }
        } catch (e) {}
      }
      if (typeof document !== "undefined") {
        document.addEventListener("DOMContentLoaded", function() {
          syncTelegramSafeAreaInsetsClient(true);
          syncTelegramBackButtonClient();
          if (typeof window.renderQuickFilterPillsBarClient === "function") {
            try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
          }
          if (typeof window !== "undefined" && !window._tpHydratedSwrListenerBound) {
            window._tpHydratedSwrListenerBound = true;
            window.addEventListener("tp:v1-catalog-hydrated", function(ev) {
              if (typeof window.handleTelePortCatalogHydratedSwrClient === "function") {
                try { window.handleTelePortCatalogHydratedSwrClient(ev && ev.detail ? ev.detail : null); } catch (_he) {}
              }
            });
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.bootstrap === "function") {
            window.TelePortCatalog.bootstrap().catch(function() {});
          }
        });
      }
      if (typeof window !== "undefined") {
        window.addEventListener("orientationchange", function() {
          syncTelegramSafeAreaInsetsClient(true);
        }, { passive: true });
      }

      let _tgBackBtnLastVisible = null;
      let _tgBackBtnBound = false;
      let _tpBrowserBackGuardArmed = false;

      function hasAnyTelePortBackTargetClient() {
        try {
          if (
            document.getElementById("tpSecureContextGuardModal") ||
            document.getElementById("tpTofuDiagnosisModalOverlay") ||
            document.getElementById("tpEmergencyVaultConfigOverlay") ||
            document.getElementById("tpLocalTmdbFallbackOverlay") ||
            document.getElementById("tpMtprotoLoginModalOverlay") ||
            document.getElementById("tpBotNotStartedModal") ||
            document.getElementById("tpVaultOpenBrowserModal") ||
            document.getElementById("tpIosWebStreamGuardModal") ||
            document.getElementById("tpWebCodecHintOverlay") ||
            document.getElementById("tpWebStreamPlayerOverlay") ||
            document.getElementById("tpV1KeyringModalOverlay") ||
            document.getElementById("tpProfilePinModalOverlay")
          ) return true;
          const detailStage = document.getElementById("detailHeroStageEl");
          const heroStage = document.getElementById("heroStageEl");
          if (
            (detailStage && detailStage.classList.contains("is-trailer-foreground-mode")) ||
            (heroStage && heroStage.classList.contains("is-trailer-foreground-mode"))
          ) return true;
          const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
          if (manual900mEl && manual900mEl.style.display && manual900mEl.style.display !== "none") return true;
          const lightboxRoot = document.getElementById("lightboxRoot");
          if (lightboxRoot && lightboxRoot.firstElementChild) return true;
          const customDialogRoot = document.getElementById("customDialogRoot");
          if (customDialogRoot && customDialogRoot.firstElementChild) return true;
          const spotlightRoot = document.getElementById("personSpotlightOverlayRoot");
          if (spotlightRoot && spotlightRoot.firstElementChild) return true;
          const subModalRoot = document.getElementById("subModalOverlayRoot");
          if (subModalRoot && subModalRoot.firstElementChild) return true;
          const pageJumpRoot = document.getElementById("pageJumpModalRoot");
          if (pageJumpRoot && pageJumpRoot.firstElementChild) return true;
          if (document.querySelector(".expandable-desc-box.is-expanded")) return true;
          const sidebarDrawer = document.getElementById("filterSidebarDrawer");
          if ((typeof state !== "undefined" && state && state.sidebarOpen) || (sidebarDrawer && sidebarDrawer.classList.contains("open"))) return true;
          const genreDd = document.getElementById("searchGenreDropdownOverlay");
          if (genreDd && genreDd.classList.contains("open")) return true;
          const acBox = document.getElementById("searchAutocompleteBox");
          if (acBox && acBox.classList.contains("open")) return true;
          const topBar = document.getElementById("topUnifiedBar");
          if (topBar && topBar.classList.contains("mobile-search-expanded")) return true;
          const modalRoot = document.getElementById("modalRoot");
          if (modalRoot && modalRoot.firstElementChild) return true;
          const elev = document.getElementById("tvQuickJumpElevator");
          if (
            elev &&
            !elev.classList.contains("is-dismissed") && (
              elev.classList.contains("has-subpanel") ||
              elev.classList.contains("is-visible") ||
              elev.classList.contains("is-hover-expanded")
            )
          ) return true;
          if (
            typeof _tpK3OnboardingState !== "undefined" &&
            _tpK3OnboardingState &&
            (_tpK3OnboardingState.liveTicket || _tpK3OnboardingState.tofuCompare)
          ) return true;
          if (
            typeof state !== "undefined" && state && (
              (state.currentView && state.currentView !== "discover") ||
              state.isSearchMode ||
              (Array.isArray(state.history) && state.history.length > 0) ||
              (state.genreId && state.genreId !== "all")
            )
          ) return true;
        } catch (_e) {}
        return false;
      }

      function syncBrowserBackGuardClient(shouldShowBack) {
        try {
          if (typeof window === "undefined" || !window.history || typeof window.history.pushState !== "function") return;
          if (isRealTelegramMiniAppClient()) return;
          if (typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient()) return;
          if (shouldShowBack && !_tpBrowserBackGuardArmed) {
            if (!(window.history.state && window.history.state.__tpBackGuard)) {
              window.history.pushState({ __tpBackGuard: true }, "");
            }
            _tpBrowserBackGuardArmed = true;
          } else if (!shouldShowBack) {
            _tpBrowserBackGuardArmed = false;
          }
        } catch (_e) {}
      }

      if (typeof window !== "undefined" && !window._tpPopstateBackBound) {
        window._tpPopstateBackBound = true;
        window.addEventListener("popstate", function() {
          try {
            if (isRealTelegramMiniAppClient()) return;
            if (typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient()) return;
            _tpBrowserBackGuardArmed = false;
            if (hasAnyTelePortBackTargetClient() && typeof window.handleTelePortNativeBack === "function") {
              const handled = window.handleTelePortNativeBack(true);
              if (handled) {
                const stillHasTarget = hasAnyTelePortBackTargetClient();
                if (stillHasTarget) {
                  syncBrowserBackGuardClient(true);
                }
                syncTelegramBackButtonClient();
              }
            }
            if (typeof window.enforceActiveProfileOnCurrentViewClient === "function") {
              window.enforceActiveProfileOnCurrentViewClient("back");
            }
          } catch (_e) {}
        });
      }

      function syncTelegramBackButtonClient() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          const isRealTma = isRealTelegramMiniAppClient();
          const shouldShowBack = hasAnyTelePortBackTargetClient();

          if (!isRealTma || !liveTg || !liveTg.BackButton) {
            if (document.body) document.body.classList.remove("tg-native-back-active");
            syncBrowserBackGuardClient(shouldShowBack);
            return;
          }

          if (shouldShowBack) {
            if (!_tgBackBtnBound) {
              if (typeof liveTg.BackButton.offClick === "function") {
                liveTg.BackButton.offClick(handleTelegramBackButtonClickClient);
              }
              liveTg.BackButton.onClick(handleTelegramBackButtonClickClient);
              _tgBackBtnBound = true;
            }
            if (_tgBackBtnLastVisible !== true || !liveTg.BackButton.isVisible) {
              liveTg.BackButton.show();
              _tgBackBtnLastVisible = true;
            }
            if (document.body) document.body.classList.add("tg-native-back-active");
          } else {
            if (_tgBackBtnLastVisible !== false || liveTg.BackButton.isVisible) {
              liveTg.BackButton.hide();
              _tgBackBtnLastVisible = false;
            }
            if (_tgBackBtnBound && typeof liveTg.BackButton.offClick === "function") {
              liveTg.BackButton.offClick(handleTelegramBackButtonClickClient);
              _tgBackBtnBound = false;
            }
            if (document.body) document.body.classList.remove("tg-native-back-active");
          }
        } catch (e) {}
      }

      let _tgBackSyncMicrotaskScheduled = false;
      function scheduleSyncTelegramBackButtonClient() {
        if (_tgBackSyncMicrotaskScheduled) return;
        _tgBackSyncMicrotaskScheduled = true;
        Promise.resolve().then(() => {
          _tgBackSyncMicrotaskScheduled = false;
          syncTelegramBackButtonClient();
        });
      }

      function handleTelegramBackButtonClickClient() {
        try {
          if (typeof handleK3OnboardingBackActionClient === "function" && handleK3OnboardingBackActionClient()) {
            syncTelegramBackButtonClient();
            return;
          }
          if (typeof window.handleTelePortNativeBack === "function") {
            const handled = window.handleTelePortNativeBack(true);
            if (handled) {
              syncTelegramBackButtonClient();
              return;
            }
          }
          if (typeof goBack === "function") {
            goBack();
            syncTelegramBackButtonClient();
            return;
          }
          if (typeof state !== "undefined" && state.currentView && state.currentView !== "discover" && typeof loadDiscover === "function") {
            loadDiscover(state.type, state.genreId, state.mode, state.sort, false, false, 1);
            syncTelegramBackButtonClient();
          }
        } catch (e) {}
      }

      const _tpActiveStreamsMap = new Map();
      const _tpInFlightChunkAborts = new Map();

      function showTelePortBrowserStreamRequiredDialogClient() {
        const msg = "Verschlüsseltes Web-Streaming benötigt einen aktiven Service Worker, der in dieser eingeschränkten In-App-Ansicht (z. B. iOS Telegram Mini App) nicht verfügbar ist. Bitte öffne TelePort direkt im Browser.";
        try {
          const dialogRoot = document.getElementById("customDialogRoot") || document.body;
          if (dialogRoot) {
            const existing = document.getElementById("tpIosWebStreamGuardModal");
            if (existing) existing.remove();
            const prevTriggerEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected && !dialogRoot.contains(currentSpatialEl))
              ? currentSpatialEl
              : (document.activeElement && document.activeElement !== document.body && !dialogRoot.contains(document.activeElement) ? document.activeElement : null);
            const overlay = document.createElement("div");
            overlay.id = "tpIosWebStreamGuardModal";
            overlay.className = "tp-overlay-backdrop";
            overlay.style.zIndex = "100500";
            overlay.setAttribute("role", "dialog");
            overlay.setAttribute("aria-modal", "true");

            const closeGuardDialog = function() {
              const spatialWasInOverlay = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlay.contains(currentSpatialEl));
              overlay.remove();
              if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
              if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
              if (
                prevTriggerEl &&
                prevTriggerEl.isConnected &&
                typeof jumpSpatialFocus === "function" &&
                typeof shouldUseAutoSpatialFocusClient === "function" &&
                shouldUseAutoSpatialFocusClient() &&
                (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(prevTriggerEl))
              ) {
                jumpSpatialFocus(prevTriggerEl, false);
              } else if (spatialWasInOverlay) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
              }
            };

            const card = document.createElement("div");
            card.className = "tp-overlay-card is-compact is-warn";

            const headerEl = document.createElement("div");
            headerEl.className = "tp-overlay-header";

            const titleEl = document.createElement("div");
            titleEl.className = "tp-overlay-title";
            titleEl.textContent = "Browser-Streaming nicht verfügbar";

            const headerCloseBtn = document.createElement("button");
            headerCloseBtn.type = "button";
            headerCloseBtn.id = "tpIosCloseDialogBtn";
            headerCloseBtn.className = "btn close-slate tp-close-btn";
            headerCloseBtn.title = "Schließen (Esc)";
            headerCloseBtn.setAttribute("aria-label", "Schließen");
            headerCloseBtn.replaceChildren(tpCloseIcoNodeClient());
            headerCloseBtn.addEventListener("click", closeGuardDialog);
            headerEl.appendChild(titleEl);
            headerEl.appendChild(headerCloseBtn);

            const bodyEl = document.createElement("p");
            bodyEl.className = "tp-overlay-desc";
            bodyEl.textContent = msg;

            const actionsEl = document.createElement("div");
            actionsEl.className = "tp-overlay-actions";

            const currentHref = String((typeof window !== "undefined" && window.location && window.location.href) || "/");
            const safeOpenHref = /^https?:\\/\\//i.test(currentHref) ? currentHref : "/";
            const openBrowserLink = document.createElement("a");
            openBrowserLink.id = "tpOpenInBrowserBtn";
            openBrowserLink.href = safeOpenHref;
            openBrowserLink.target = "_blank";
            openBrowserLink.rel = "noopener noreferrer";
            openBrowserLink.className = "btn blue";
            openBrowserLink.style.textDecoration = "none";
            openBrowserLink.textContent = "Im Browser öffnen";
            openBrowserLink.addEventListener("click", function(ev) {
              if (tg && typeof tg.openLink === "function" && /^https?:\\/\\//i.test(safeOpenHref)) {
                ev.preventDefault();
                try { tg.openLink(safeOpenHref); } catch (_e) {}
              }
              closeGuardDialog();
            });
            actionsEl.appendChild(openBrowserLink);

            if (tg && typeof tg.addToHomeScreen === "function") {
              const addHomeBtn = document.createElement("button");
              addHomeBtn.type = "button";
              addHomeBtn.id = "tpIosAddHomeBtn";
              addHomeBtn.className = "btn";
              addHomeBtn.textContent = "Zum Home-Bildschirm";
              addHomeBtn.addEventListener("click", function() {
                try { tg.addToHomeScreen(); } catch (_e) {}
                closeGuardDialog();
              });
              actionsEl.appendChild(addHomeBtn);
            }

            const dismissBtn = document.createElement("button");
            dismissBtn.type = "button";
            dismissBtn.className = "btn";
            dismissBtn.textContent = "Verstanden";
            dismissBtn.addEventListener("click", closeGuardDialog);
            actionsEl.appendChild(dismissBtn);

            card.appendChild(headerEl);
            card.appendChild(bodyEl);
            card.appendChild(actionsEl);
            overlay.appendChild(card);
            overlay.addEventListener("click", function(ev) {
              if (ev.target === overlay) closeGuardDialog();
            });
            dialogRoot.appendChild(overlay);
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              setTimeout(function() {
                if (openBrowserLink.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                  jumpSpatialFocus(openBrowserLink, false);
                }
              }, 25);
            }
          }
        } catch (_e) {}
        if (typeof showHudToast === "function") {
          showHudToast(msg);
        }
        return false;
      }

      function isTelePortServiceWorkerEnvironmentSupportedClient() {
        if (typeof window !== "undefined" && window.TelePortNative) return true;
        if (typeof window === "undefined" || !window.isSecureContext) return false;
        if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !navigator.serviceWorker) return false;
        return true;
      }

      async function ensureTelePortWebPlayReadyClient(timeoutMs = 4000) {
        if (typeof window !== "undefined" && window.TelePortNative) return true;
        if (!isTelePortServiceWorkerEnvironmentSupportedClient()) {
          return showTelePortBrowserStreamRequiredDialogClient();
        }
        const swContainer = navigator.serviceWorker;
        if (Boolean(swContainer.controller)) {
          return true;
        }

        try {
          const existingReg = await swContainer.getRegistration("/").catch(function() { return undefined; })
            || await swContainer.getRegistration().catch(function() { return undefined; });
          if (!existingReg) {
            await swContainer.register("/sw.js", { scope: "/" }).catch(function() { return null; });
          } else if (existingReg.waiting && !existingReg.active) {
            try { existingReg.waiting.postMessage({ type: "TP_SKIP_WAITING" }); } catch (_e) {}
          } else if (existingReg.active && !swContainer.controller) {
            try { existingReg.active.postMessage({ type: "TP_CLAIM_CLIENTS" }); } catch (_e) {}
          }
        } catch (_regErr) {}

        if (Boolean(swContainer.controller)) {
          return true;
        }

        const waitBudgetMs = Math.max(500, Number(timeoutMs) || 4000);
        const controllerReady = await new Promise(function(resolve) {
          let settled = false;
          let timerId = null;
          let pollId = null;

          const finish = function(ok) {
            if (settled) return;
            settled = true;
            if (timerId) clearTimeout(timerId);
            if (pollId) clearInterval(pollId);
            try { swContainer.removeEventListener("controllerchange", onControllerChange); } catch (_e) {}
            resolve(Boolean(ok));
          };

          const onControllerChange = function() {
            if (Boolean(swContainer.controller)) {
              finish(true);
            }
          };

          try {
            swContainer.addEventListener("controllerchange", onControllerChange);
          } catch (_e) {}

          timerId = setTimeout(function() {
            finish(Boolean(swContainer.controller));
          }, waitBudgetMs);

          pollId = setInterval(function() {
            if (Boolean(swContainer.controller)) {
              finish(true);
            }
          }, 120);

          Promise.resolve(swContainer.ready).then(function(reg) {
            if (Boolean(swContainer.controller)) {
              finish(true);
              return;
            }
            if (reg && reg.waiting && !reg.active) {
              try { reg.waiting.postMessage({ type: "TP_SKIP_WAITING" }); } catch (_e) {}
            } else if (reg && reg.active && !swContainer.controller) {
              try { reg.active.postMessage({ type: "TP_CLAIM_CLIENTS" }); } catch (_e) {}
            }
          }).catch(function() {});
        });

        if (controllerReady || Boolean(swContainer.controller)) {
          return true;
        }
        return showTelePortBrowserStreamRequiredDialogClient();
      }

      function ensureTelePortWebPlaySupportedClient() {
        if (typeof window !== "undefined" && window.TelePortNative) return true;
        if (!isTelePortServiceWorkerEnvironmentSupportedClient()) {
          return showTelePortBrowserStreamRequiredDialogClient();
        }
        if (!Boolean(navigator.serviceWorker.controller)) {
          try {
            navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function() {});
          } catch (_e) {}
        }
        return true;
      }
      window.ensureTelePortWebPlayReadyClient = ensureTelePortWebPlayReadyClient;
      window.ensureTelePortWebPlaySupportedClient = ensureTelePortWebPlaySupportedClient;
      window.showTelePortBrowserStreamRequiredDialogClient = showTelePortBrowserStreamRequiredDialogClient;

      if (typeof document !== "undefined" && !window._tpWebPlayClickGuardBound) {
        window._tpWebPlayClickGuardBound = true;
        document.addEventListener("click", function(ev) {
          const target = ev && ev.target && typeof ev.target.closest === "function"
            ? ev.target.closest("[data-tp-web-play], [data-action='web-play'], .tp-web-play-btn")
            : null;
          if (!target) return;
          if (!ensureTelePortWebPlaySupportedClient()) {
            ev.preventDefault();
            ev.stopPropagation();
          }
        }, true);
      }

      window.TelePortStreamBridge = {
        ensureWebPlaySupported: ensureTelePortWebPlaySupportedClient,
        ensureWebPlayReady: ensureTelePortWebPlayReadyClient,
        registerStream: function(streamId, sourceMeta) {
          if (!ensureTelePortWebPlaySupportedClient()) return null;
          const id = String(streamId || (sourceMeta && sourceMeta.source_id) || "").trim();
          if (!id || !sourceMeta) return null;
          _tpActiveStreamsMap.set(id, sourceMeta);
          const postRegister = function(ctrl) {
            if (!ctrl) return;
            try {
              ctrl.postMessage({
                type: "TP_REGISTER_STREAM",
                streamId: id,
                source: sourceMeta
              });
            } catch (_e) {}
          };
          if (navigator.serviceWorker && navigator.serviceWorker.controller) {
            postRegister(navigator.serviceWorker.controller);
          } else {
            ensureTelePortWebPlayReadyClient(4000).then(function(ok) {
              if (ok && navigator.serviceWorker && navigator.serviceWorker.controller) {
                postRegister(navigator.serviceWorker.controller);
              }
            }).catch(function() {});
          }
          return "/__tp_stream/" + encodeURIComponent(id);
        },
        unregisterStream: function(streamId) {
          const id = String(streamId || "").trim();
          if (!id) return;
          _tpActiveStreamsMap.delete(id);
          try {
            if (navigator.serviceWorker && navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({
                type: "TP_UNREGISTER_STREAM",
                streamId: id
              });
            }
          } catch (_e) {}
        },
        getStreamMeta: function(streamId) {
          return _tpActiveStreamsMap.get(String(streamId || "").trim()) || null;
        },
        chunkDownloader: null
      };

      if (typeof window !== "undefined" && "serviceWorker" in navigator && navigator.serviceWorker) {
        if (window.TelePortNative) {
          navigator.serviceWorker.getRegistrations().then(function(r) {
            r.forEach(function(x) { x.unregister(); });
          }).catch(function() {});
        } else {
          navigator.serviceWorker.addEventListener("message", function(event) {
            const data = event && event.data;
            if (!data || typeof data !== "object") return;
            const replyPort = (event.ports && event.ports[0]) || null;
            const claimedSet = window.__tpSwMessageClaimed || (window.__tpSwMessageClaimed = new WeakSet());

            if (data.type === "TP_GET_STREAM_META" || data.type === "TP_REHYDRATE_STREAM") {
              if (claimedSet.has(event)) return;
              const streamId = String(data.streamId || "").trim();
              const source = _tpActiveStreamsMap.get(streamId) || null;
              if (source) {
                claimedSet.add(event);
                if (replyPort) {
                  try {
                    replyPort.postMessage({
                      ok: true,
                      type: "TP_REHYDRATE_STREAM_RESPONSE",
                      streamId: streamId,
                      source: source,
                      stream_enc: source.stream_enc,
                      stream_key: source.stream_key,
                      stream_iv: source.stream_iv,
                      orig_mime_type: source.orig_mime_type,
                      total_size: source.total_size,
                      chunks: source.chunks
                    });
                  } finally {
                    try { replyPort.close(); } catch (_e) {}
                  }
                } else {
                  try {
                    const targetSw = event.source || navigator.serviceWorker.controller;
                    if (targetSw) {
                      targetSw.postMessage({
                        type: "TP_REGISTER_STREAM",
                        streamId: streamId,
                        source: source
                      });
                    }
                  } catch (_e) {}
                }
              } else if (!window.TelePortVault && replyPort) {
                claimedSet.add(event);
                try {
                  replyPort.postMessage({ ok: false, error: "STREAM_NOT_FOUND" });
                } finally {
                  try { replyPort.close(); } catch (_e) {}
                }
              }
              return;
            }

            if (data.type === "TP_ABORT_CHUNK_RANGE") {
              const reqId = String(data.requestId || "");
              const ctrl = _tpInFlightChunkAborts.get(reqId);
              if (ctrl) {
                _tpInFlightChunkAborts.delete(reqId);
                try { ctrl.abort(); } catch (_e) {}
              }
              return;
            }

            if (data.type === "TP_FETCH_CHUNK_RANGE" && replyPort) {
              if (claimedSet.has(event)) return;
              const downloader = (window.TelePortStreamBridge && typeof window.TelePortStreamBridge.chunkDownloader === "function")
                ? window.TelePortStreamBridge.chunkDownloader
                : (window.TelePortMTProto && typeof window.TelePortMTProto.fetchChunkRange === "function"
                  ? window.TelePortMTProto.fetchChunkRange.bind(window.TelePortMTProto)
                  : null);

              if (!downloader) {
                // Wenn TelePortVault (tma-vault.ts) aktiv ist, bedient dessen eigener SW-Listener den replyPort exklusiv.
                if (window.TelePortVault) return;
                claimedSet.add(event);
                try {
                  replyPort.postMessage({ ok: false, error: "MTPROTO_DOWNLOADER_UNAVAILABLE" });
                } finally {
                  try { replyPort.close(); } catch (_e) {}
                }
                return;
              }

              claimedSet.add(event);
              const reqId = String(data.requestId || "");
              const abortCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
              if (reqId && abortCtrl) _tpInFlightChunkAborts.set(reqId, abortCtrl);

              replyPort.onmessage = function(portMsg) {
                const pData = portMsg && portMsg.data;
                if (pData && pData.type === "TP_ABORT_CHUNK_RANGE") {
                  _tpInFlightChunkAborts.delete(reqId);
                  if (abortCtrl) {
                    try { abortCtrl.abort(); } catch (_e) {}
                  }
                }
              };

              Promise.resolve(downloader({
                streamId: data.streamId,
                sourceId: data.sourceId,
                chunkIndex: data.chunkIndex,
                uri: data.uri,
                chunkOffset: data.chunkOffset,
                chunkSize: data.chunkSize,
                byteOffset: data.byteOffset,
                byteLength: data.byteLength,
                signal: abortCtrl ? abortCtrl.signal : undefined
              })).then(function(result) {
                _tpInFlightChunkAborts.delete(reqId);
                try {
                  if (abortCtrl && abortCtrl.signal.aborted) {
                    replyPort.postMessage({ ok: false, aborted: true, error: "Aborted" });
                    return;
                  }
                  let transferBuf = null;
                  if (result instanceof ArrayBuffer) {
                    transferBuf = result;
                  } else if (ArrayBuffer.isView(result)) {
                    transferBuf = (result.byteOffset === 0 && result.byteLength === result.buffer.byteLength)
                      ? result.buffer
                      : result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
                  }
                  if (!transferBuf) {
                    replyPort.postMessage({ ok: false, error: "INVALID_CHUNK_ARRAYBUFFER" });
                    return;
                  }
                  replyPort.postMessage({ ok: true, buffer: transferBuf }, [transferBuf]);
                } finally {
                  try { replyPort.close(); } catch (_e) {}
                }
              }).catch(function(err) {
                _tpInFlightChunkAborts.delete(reqId);
                const isAborted = Boolean((abortCtrl && abortCtrl.signal.aborted) || (err && err.name === "AbortError"));
                try {
                  replyPort.postMessage({
                    ok: false,
                    aborted: isAborted,
                    error: String((err && err.message) || err || "CHUNK_FETCH_ERROR")
                  });
                } finally {
                  try { replyPort.close(); } catch (_e) {}
                }
              });
            }
          });

          let _tpSwWaitingWorker = null;
          let _tpSwUpdateBannerDismissed = false;
          let _tpSwUserRequestedReload = false;
          let _tpSwControllerReloadBound = false;

          function isTelePortStreamCurrentlyActiveClient() {
            try {
              if (typeof _tpActiveStreamsMap !== "undefined" && _tpActiveStreamsMap && _tpActiveStreamsMap.size > 0) {
                return true;
              }
              const playerOv = document.getElementById("tpWebStreamPlayerOverlay");
              if (playerOv && playerOv.style.display !== "none" && playerOv.offsetParent !== null) {
                return true;
              }
              const vids = document.querySelectorAll("video");
              for (let i = 0; i < vids.length; i++) {
                const v = vids[i];
                if (v && !v.paused && !v.ended && v.readyState > 0 && !v.closest(".hero-bg-video, .detail-bg-teaser")) {
                  return true;
                }
              }
            } catch (_e) {}
            return false;
          }
          window.isTelePortStreamCurrentlyActiveClient = isTelePortStreamCurrentlyActiveClient;

          function removeTelePortSwUpdateBannerClient() {
            const existing = document.getElementById("tpSwUpdateBanner");
            if (existing && existing.parentNode) {
              existing.parentNode.removeChild(existing);
              if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
                try { invalidateSpatialVisibleFocusablesCache(); } catch (_e) {}
              }
            }
          }

          function mountTelePortSwUpdateBannerClient(waitingWorker) {
            if (window.TelePortNative) return;
            if (!waitingWorker) return;
            _tpSwWaitingWorker = waitingWorker;
            if (_tpSwUpdateBannerDismissed) return;
            if (!document.body) {
              window.addEventListener("DOMContentLoaded", function() {
                mountTelePortSwUpdateBannerClient(_tpSwWaitingWorker);
              }, { once: true });
              return;
            }
            if (document.getElementById("tpSwUpdateBanner")) return;

            const updateBtn = tpElClient("button", {
              type: "button",
              id: "tpSwUpdateApplyBtn",
              "class": "btn blue ui-inline",
              style: "min-height:44px;padding:7px 14px;font-size:12.5px;font-weight:800;white-space:nowrap",
              text: "Jetzt aktualisieren",
              onClick: function() {
                if (!_tpSwWaitingWorker || _tpSwWaitingWorker.state === "redundant") {
                  _tpSwWaitingWorker = null;
                  removeTelePortSwUpdateBannerClient();
                  return;
                }
                const streamActiveNow = isTelePortStreamCurrentlyActiveClient();
                if (streamActiveNow) {
                  updateBtn.disabled = true;
                  updateBtn.setAttribute("aria-busy", "false");
                  updateBtn.replaceChildren(tpElClient("span", { text: "Nach Stream aktiv" }));
                } else if (typeof tpSetButtonBusyClient === "function") {
                  tpSetButtonBusyClient(updateBtn, true, "Aktualisiere…");
                } else {
                  updateBtn.disabled = true;
                  updateBtn.textContent = "Aktualisiere…";
                }
                _tpSwUserRequestedReload = true;
                try {
                  _tpSwWaitingWorker.postMessage({ type: "TP_SKIP_WAITING" });
                } catch (_e) {}
                if (streamActiveNow && typeof showHudToast === "function") {
                  showHudToast("ℹ️ Update vorgemerkt – wird erst nach dem laufenden Stream aktiviert.");
                }
              }
            });

            const closeBtn = tpElClient("button", {
              type: "button",
              "class": "btn close-slate tp-close-btn is-compact",
              style: "min-height:44px;min-width:44px",
              title: "Später aktualisieren",
              "aria-label": "Update-Hinweis schließen",
              onClick: function() {
                _tpSwUpdateBannerDismissed = true;
                removeTelePortSwUpdateBannerClient();
              }
            }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")]);

            const banner = tpElClient("div", {
              id: "tpSwUpdateBanner",
              role: "status",
              "aria-live": "polite",
              style: "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));z-index:100250;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 24px);padding:8px 12px 8px 14px;border-radius:14px;background:rgba(15,23,42,0.96);border:1px solid rgba(56,189,248,0.45);box-shadow:0 12px 32px rgba(0,0,0,0.48);backdrop-filter:blur(12px);color:#f8fafc;font-size:12.5px;font-weight:700"
            }, [
              tpElClient("span", {
                "class": "ui-inline",
                style: "gap:7px;color:#e0f2fe"
              }, [
                tpUiIcoNodeClient("sync", "ui-ico-xs"),
                tpElClient("span", { text: "Neue App-Version bereit" })
              ]),
              updateBtn,
              closeBtn
            ]);
            document.body.appendChild(banner);
            if (!waitingWorker._tpRedundantBound) {
              waitingWorker._tpRedundantBound = true;
              waitingWorker.addEventListener("statechange", function() {
                if (waitingWorker.state === "redundant") {
                  if (_tpSwWaitingWorker === waitingWorker) _tpSwWaitingWorker = null;
                  removeTelePortSwUpdateBannerClient();
                }
              });
            }
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
              try { invalidateSpatialVisibleFocusablesCache(); } catch (_e) {}
            }
          }

          function bindServiceWorkerUpdateWatcherClient(reg) {
            if (!reg || window.TelePortNative) return;
            if (reg.waiting && navigator.serviceWorker.controller) {
              mountTelePortSwUpdateBannerClient(reg.waiting);
            }
            if (reg._tpUpdateFoundBound) return;
            reg._tpUpdateFoundBound = true;
            reg.addEventListener("updatefound", function() {
              const installing = reg.installing;
              if (!installing) return;
              installing.addEventListener("statechange", function() {
                if (installing.state === "installed" && navigator.serviceWorker.controller) {
                  mountTelePortSwUpdateBannerClient(reg.waiting || installing);
                }
              });
            });
          }

          if (!_tpSwControllerReloadBound) {
            _tpSwControllerReloadBound = true;
            navigator.serviceWorker.addEventListener("controllerchange", function() {
              if (!_tpSwUserRequestedReload) return;
              if (isTelePortStreamCurrentlyActiveClient()) {
                removeTelePortSwUpdateBannerClient();
                return;
              }
              _tpSwUserRequestedReload = false;
              try { window.location.reload(); } catch (_e) {}
            });
          }

          const registerSwEarlyClient = function() {
            if (window.TelePortNative) {
              navigator.serviceWorker.getRegistrations().then(function(r) {
                r.forEach(function(x) { x.unregister(); });
              }).catch(function() {});
              return;
            }
            if (window.isSecureContext) {
              navigator.serviceWorker.register("/sw.js", { scope: "/" })
                .then(function(reg) { bindServiceWorkerUpdateWatcherClient(reg); })
                .catch(function() {});
            }
          };
          registerSwEarlyClient();
          window.addEventListener("load", registerSwEarlyClient);
        }
      }

      // =========================================================================
      // ZENTRALE EDGE-CASE-HARDENING-HELFER (Spinner, Quota, 429/503, 401, Sync-Resume)
      // =========================================================================
      function tpCreateInlineSpinnerNodeClient() {
        return tpElClient("span", {
          "class": "tp-inline-spinner",
          "aria-hidden": "true",
          style: "display:inline-block;width:13px;height:13px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:spin 0.72s linear infinite;flex-shrink:0;vertical-align:middle"
        });
      }
      function tpInlineSpinnerHtmlClient() {
        return '<span class="tp-inline-spinner" aria-hidden="true" style="display:inline-block;width:13px;height:13px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:spin 0.72s linear infinite;flex-shrink:0;vertical-align:middle"></span>';
      }
      function tpSetButtonBusyClient(btnEl, isBusy, busyLabel) {
        if (!btnEl || typeof btnEl !== "object") return;
        if (isBusy) {
          if (!btnEl._tpBusySavedNodes) {
            btnEl._tpBusySavedNodes = Array.from(btnEl.childNodes).map((n) => n.cloneNode(true));
          }
          btnEl.disabled = true;
          btnEl.setAttribute("aria-busy", "true");
          const labelSpan = tpElClient("span", { text: String(busyLabel || "Wird gesendet…") });
          btnEl.replaceChildren(tpCreateInlineSpinnerNodeClient(), labelSpan);
        } else {
          btnEl.disabled = false;
          btnEl.removeAttribute("aria-busy");
          if (btnEl.isConnected && Array.isArray(btnEl._tpBusySavedNodes) && btnEl._tpBusySavedNodes.length > 0) {
            btnEl.replaceChildren(...btnEl._tpBusySavedNodes);
          }
          btnEl._tpBusySavedNodes = null;
        }
      }
      function isTelePortCatalogSyncLockedClient() {
        return Boolean(
          window._tpCatalogSyncActionInFlight ||
          (window._tpCatalogSyncProgressState && window._tpCatalogSyncProgressState.active)
        );
      }
      window.tpCreateInlineSpinnerNodeClient = tpCreateInlineSpinnerNodeClient;
      window.tpInlineSpinnerHtmlClient = tpInlineSpinnerHtmlClient;
      window.tpSetButtonBusyClient = tpSetButtonBusyClient;
      window.isTelePortCatalogSyncLockedClient = isTelePortCatalogSyncLockedClient;

      // 1. QuotaExceededError / Privater Browser-Modus
      window._tpStorageQuotaState = window._tpStorageQuotaState || {
        degraded: false,
        at: 0,
        lastToastAt: 0,
        dismissed: false,
        source: ""
      };
      function tpIsQuotaExceededErrorClient(err) {
        if (!err || typeof err !== "object") return false;
        const name = String(err.name || "");
        const code = Number(err.code || 0);
        const msg = String(err.message || "");
        return (
          name === "QuotaExceededError" ||
          name === "NS_ERROR_DOM_QUOTA_REACHED" ||
          code === 22 ||
          code === 1014 ||
          /quota|storage.*full|private.*brows/i.test(msg)
        );
      }
      function tpReduceLocalCachesForQuotaClient() {
        try {
          if (typeof localStorage !== "undefined") {
            const droppableExact = [
              "tma_details_cache_v1",
              "tma_cover_heal_v1",
              "tma_discover_cache_v1"
            ];
            for (let i = 0; i < droppableExact.length; i++) {
              try { localStorage.removeItem(droppableExact[i]); } catch (_e) {}
            }
            const toRemove = [];
            for (let j = 0; j < localStorage.length; j++) {
              const k = localStorage.key(j);
              if (k && (k.startsWith("tma_api_c_") || k.startsWith("tma_cache_"))) {
                toRemove.push(k);
              }
            }
            for (let r = 0; r < toRemove.length; r++) {
              try { localStorage.removeItem(toRemove[r]); } catch (_e) {}
            }
          }
        } catch (_e) {}
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.removeItem("tp_v1_local_tmdb_resp_cache_v1");
          }
        } catch (_e) {}
      }
      function tpHandleStorageQuotaExceededClient(source, err) {
        const st = window._tpStorageQuotaState;
        const now = Date.now();
        st.degraded = true;
        st.at = now;
        st.source = String(source || "storage");
        st.dismissed = false;
        tpReduceLocalCachesForQuotaClient();
        if (now - Number(st.lastToastAt || 0) > 60000) {
          st.lastToastAt = now;
          if (typeof showHudToast === "function") {
            showHudToast("⚠️ Privater Modus / Speicher voll — lokale Cache-Größe reduziert.");
          }
        }
        window._tpStatusBannerDismissed = false;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
      }
      function tpSafeLocalStorageSetClient(key, value, opts) {
        const sourceLabel = typeof opts === "string"
          ? (opts || key)
          : String((opts && opts.source) || key);
        const allowRetry = !(opts && typeof opts === "object" && opts.retryAfterEvict === false);
        try {
          localStorage.setItem(key, value);
          return true;
        } catch (err) {
          if (tpIsQuotaExceededErrorClient(err)) {
            tpHandleStorageQuotaExceededClient(sourceLabel, err);
            if (allowRetry) {
              try {
                localStorage.setItem(key, value);
                return true;
              } catch (_retryErr) {}
            }
          }
          return false;
        }
      }
      function dismissTelePortStorageQuotaNoticeClient() {
        window._tpStorageQuotaState.dismissed = true;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.tpIsQuotaExceededErrorClient = tpIsQuotaExceededErrorClient;
      window.tpHandleStorageQuotaExceededClient = tpHandleStorageQuotaExceededClient;
      window.tpSafeLocalStorageSetClient = tpSafeLocalStorageSetClient;
      window.dismissTelePortStorageQuotaNoticeClient = dismissTelePortStorageQuotaNoticeClient;
      window.addEventListener("tp:v1-storage-quota-exceeded", function(ev) {
        const detail = (ev && ev.detail) || {};
        tpHandleStorageQuotaExceededClient(detail.source || "keyring", detail);
      });

      // 2. Zentrale 429 Retry-After & 503 D1_DAILY_WRITE_LIMIT_EXCEEDED Countdown-Engine
      window._tpRateLimitCooldownState = window._tpRateLimitCooldownState || {
        active: false,
        status: 0,
        code: "",
        untilMs: 0,
        message: "",
        source: ""
      };
      let _tpRateLimitCountdownInterval = null;
      function stopTelePortRateLimitTimerClient() {
        if (_tpRateLimitCountdownInterval) {
          clearInterval(_tpRateLimitCountdownInterval);
          _tpRateLimitCountdownInterval = null;
        }
      }
      function getTelePortRateLimitRemainingSecClient() {
        const st = window._tpRateLimitCooldownState;
        if (!st || !st.active || !st.untilMs) return 0;
        const rem = Math.ceil((st.untilMs - Date.now()) / 1000);
        return rem > 0 ? rem : 0;
      }
      function paintTelePortRateLimitCountdownNodesClient() {
        const remSec = getTelePortRateLimitRemainingSecClient();
        if (remSec <= 0) {
          window._tpRateLimitCooldownState.active = false;
          window._tpRateLimitCooldownState.untilMs = 0;
          stopTelePortRateLimitTimerClient();
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient();
          }
          return;
        }
        const label = "Nächster Versuch in " + remSec + " s…";
        const nodes = document.querySelectorAll("[data-tp-rate-limit-countdown]");
        for (let i = 0; i < nodes.length; i++) {
          if (nodes[i].textContent !== label) nodes[i].textContent = label;
        }
        if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
          paintBotDeliveryCooldownButtonsClient();
        }
      }
      function notifyTelePortRateLimitClient(info) {
        if (!info || typeof info !== "object") return;
        const status = Number(info.status || 429);
        const code = String(info.code || (status === 503 ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : "RATE_LIMITED")).trim();
        const isD1 = code.toUpperCase().includes("D1_DAILY_WRITE_LIMIT_EXCEEDED");
        const retryMs = Math.max(3000, Math.min(300000, Number(info.retryAfterMs || (isD1 ? 60000 : 15000))));
        const nextUntil = Math.max(Date.now() + 3000, Number(info.untilMs || (Date.now() + retryMs)));
        const st = window._tpRateLimitCooldownState;
        st.active = true;
        st.status = status;
        st.code = isD1 ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : code;
        st.untilMs = Math.max(Number(st.untilMs || 0), nextUntil);
        st.message = String(info.message || "").trim();
        st.source = String(info.source || "").trim();
        window._tpStatusBannerDismissed = false;
        if (!_tpRateLimitCountdownInterval) {
          _tpRateLimitCountdownInterval = setInterval(paintTelePortRateLimitCountdownNodesClient, 1000);
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        if (status === 429 || /RATE_LIMIT|FLOOD/i.test(code)) {
          activateBotDeliveryCooldownClient(Math.max(1000, st.untilMs - Date.now()), "429");
        }
        paintTelePortRateLimitCountdownNodesClient();
      }
      function dismissTelePortRateLimitBannerClient() {
        window._tpRateLimitCooldownState.active = false;
        window._tpRateLimitCooldownState.untilMs = 0;
        stopTelePortRateLimitTimerClient();
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
          paintBotDeliveryCooldownButtonsClient();
        }
      }
      window.notifyTelePortRateLimitClient = notifyTelePortRateLimitClient;
      window.getTelePortRateLimitRemainingSecClient = getTelePortRateLimitRemainingSecClient;
      window.dismissTelePortRateLimitBannerClient = dismissTelePortRateLimitBannerClient;
      window.addEventListener("tp:v1-rate-limit", function(ev) {
        if (ev && ev.detail) notifyTelePortRateLimitClient(ev.detail);
      });

      // 2b. Session-Persistenz für Bot-Delivery („✓ Gesendet“-Badges, Bestätigungs-Banner & Binge-Status)
      const TP_BOT_SENT_SESSION_KEY = "tp_bot_sent_session_v1";
      const _tpBotSentSessionMap = new Map();
      const _tpBotDeliveryConfirmByDetail = new Map();
      window._tpLastSentEpisodeBySeries = window._tpLastSentEpisodeBySeries || {};

      function loadBotDeliverySentSessionStoreClient() {
        if (_tpBotSentSessionMap.size > 0) return;
        try {
          const raw = sessionStorage.getItem(TP_BOT_SENT_SESSION_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            const entries = Object.entries(parsed);
            for (let i = 0; i < entries.length; i++) {
              const k = String(entries[i][0] || "").trim();
              const v = entries[i][1];
              if (k && v && typeof v === "object") {
                _tpBotSentSessionMap.set(k, v);
              }
            }
          }
        } catch (_e) {}
      }
      loadBotDeliverySentSessionStoreClient();

      function persistBotDeliverySentSessionStoreClient() {
        try {
          const out = {};
          const keys = Array.from(_tpBotSentSessionMap.keys());
          const lruCap = typeof TP_HISTORY_LRU_MAX === "number" && TP_HISTORY_LRU_MAX > 0 ? TP_HISTORY_LRU_MAX : 100;
          const startIdx = Math.max(0, keys.length - lruCap);
          for (let i = startIdx; i < keys.length; i++) {
            out[keys[i]] = _tpBotSentSessionMap.get(keys[i]);
          }
          sessionStorage.setItem(TP_BOT_SENT_SESSION_KEY, JSON.stringify(out));
        } catch (_e) {}
      }

      function buildBotSentEpisodeRowKeyClient(seriesId, season, episode) {
        if (!seriesId || season === undefined || season === null || !episode) return "";
        return "s_" + String(Number(seriesId)) + "_" + String(Number(season)) + "_" + String(Number(episode));
      }

      function recordBotDeliverySentSessionClient(entry) {
        if (!entry || typeof entry !== "object") return null;
        loadBotDeliverySentSessionStoreClient();
        const fid = String(entry.fileId || "").trim();
        const epRowKey = entry.rowKey
          ? String(entry.rowKey).trim()
          : buildBotSentEpisodeRowKeyClient(entry.seriesId, entry.season, entry.episode);
        const rec = {
          ts: Date.now(),
          fileId: fid,
          rowKey: epRowKey,
          typeCode: String(entry.typeCode || (entry.seriesId ? "s" : "m")),
          tmdbId: Number(entry.tmdbId || entry.seriesId || 0) || 0,
          seriesId: Number(entry.seriesId || 0) || 0,
          season: entry.season !== undefined && entry.season !== null && entry.season !== "" ? Number(entry.season) : null,
          episode: entry.episode !== undefined && entry.episode !== null && entry.episode !== "" ? Number(entry.episode) : null,
          epName: String(entry.epName || "").trim(),
          title: String(entry.title || "").trim(),
          quality: String(entry.quality || "").trim(),
          destLabel: String(entry.destLabel || "").trim(),
          openUrl: String(entry.openUrl || "").trim(),
          isDirectMessageLink: Boolean(entry.isDirectMessageLink),
          botUsername: String(entry.botUsername || "").trim(),
          targetMode: String(entry.targetMode || "dm"),
          queued: Boolean(entry.queued),
          queuePos: Number(entry.queuePos || 0) || 0,
          etaSec: Number(entry.etaSec || 0) || 0
        };
        if (fid) _tpBotSentSessionMap.set("fid:" + fid, rec);
        if (epRowKey) _tpBotSentSessionMap.set("row:" + epRowKey, rec);
        if (rec.seriesId && rec.season !== null && rec.episode !== null) {
          window._tpLastSentEpisodeBySeries[String(rec.seriesId)] = {
            seriesId: rec.seriesId,
            season: rec.season,
            episode: rec.episode,
            ts: rec.ts
          };
        }
        const detailKey = rec.tmdbId ? (rec.typeCode + "_" + String(rec.tmdbId)) : "";
        if (detailKey) {
          _tpBotDeliveryConfirmByDetail.set(detailKey, rec);
        }
        const lruMax = typeof TP_HISTORY_LRU_MAX === "number" ? TP_HISTORY_LRU_MAX : 100;
        if (_tpBotSentSessionMap.size > lruMax) {
          const oldestKeys = Array.from(_tpBotSentSessionMap.entries())
            .sort((a, b) => Number(a[1]?.ts || 0) - Number(b[1]?.ts || 0))
            .slice(0, _tpBotSentSessionMap.size - lruMax);
          for (let oi = 0; oi < oldestKeys.length; oi++) {
            _tpBotSentSessionMap.delete(oldestKeys[oi][0]);
          }
        }
        persistBotDeliverySentSessionStoreClient();
        // Dauerhafte „Zuletzt gesendet“-Liste (localStorage) für die horizontale Weiter-schauen-Zeile (LRU max. 100)
        if (rec.tmdbId > 0) {
          try {
            const recentSentKey = "tma_recent_sent_v1";
            const rawRecent = localStorage.getItem(recentSentKey);
            const parsedRecent = rawRecent ? JSON.parse(rawRecent) : [];
            const list = Array.isArray(parsedRecent) ? parsedRecent : [];
            const tcNorm = rec.typeCode === "s" ? "s" : "m";
            const mediaIdNorm = (tcNorm === "s" ? "tv_" : "m_") + String(rec.tmdbId);
            const filtered = list.filter(x => x && String(x.mediaId || "") !== mediaIdNorm);
            filtered.unshift({
              mediaId: mediaIdNorm,
              typeCode: tcNorm,
              tmdbId: rec.tmdbId,
              title: rec.title || "",
              season: rec.season !== null ? rec.season : 0,
              episode: rec.episode !== null ? rec.episode : 0,
              quality: rec.quality || "",
              sentAt: rec.ts
            });
            localStorage.setItem(recentSentKey, JSON.stringify(filtered.slice(0, lruMax)));
          } catch (_rsErr) {}
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwErr) {}
          }
        }
        return rec;
      }

      function getBotDeliverySentInfoClient(fileId, rowKey) {
        loadBotDeliverySentSessionStoreClient();
        const fid = String(fileId || "").trim();
        const rk = String(rowKey || "").trim();
        if (fid && _tpBotSentSessionMap.has("fid:" + fid)) {
          return _tpBotSentSessionMap.get("fid:" + fid);
        }
        if (rk && _tpBotSentSessionMap.has("row:" + rk)) {
          return _tpBotSentSessionMap.get("row:" + rk);
        }
        return null;
      }

      function isBotDeliverySentInSessionClient(fileId, rowKey) {
        return Boolean(getBotDeliverySentInfoClient(fileId, rowKey));
      }

      function getLatestBotDeliveryConfirmClient(detailKey) {
        const k = String(detailKey || "").trim();
        if (!k) return null;
        return _tpBotDeliveryConfirmByDetail.get(k) || null;
      }

      function dismissBotDeliveryConfirmClient(detailKey) {
        const k = String(detailKey || "").trim();
        if (k) _tpBotDeliveryConfirmByDetail.delete(k);
        const mount = document.getElementById("tpBotDeliveryConfirmMount");
        const hadFocus = Boolean(mount && typeof currentSpatialEl !== "undefined" && currentSpatialEl && mount.contains(currentSpatialEl));
        if (mount) {
          delete mount.dataset.tpConfirmSig;
          tpClearElClient(mount);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (hadFocus && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          const modalRoot = document.getElementById("modalRoot");
          const nextTarget = modalRoot && modalRoot.querySelector(".ep-row.ep-next-up .ep-title, .btn-stream-clean:not(:disabled), .detail-btn-play-white, .detail-back-btn");
          if (nextTarget) jumpSpatialFocus(nextTarget, false);
        }
      }

      window.buildBotSentEpisodeRowKeyClient = buildBotSentEpisodeRowKeyClient;
      window.recordBotDeliverySentSessionClient = recordBotDeliverySentSessionClient;
      window.getBotDeliverySentInfoClient = getBotDeliverySentInfoClient;
      window.isBotDeliverySentInSessionClient = isBotDeliverySentInSessionClient;
      window.getLatestBotDeliveryConfirmClient = getLatestBotDeliveryConfirmClient;
      window.dismissBotDeliveryConfirmClient = dismissBotDeliveryConfirmClient;

      // 2c. Einheitlicher 429 Retry-After & Anti-Spam-Cooldown-Countdown direkt auf Bot-Senden-Buttons
      window._tpBotDeliveryCooldown = window._tpBotDeliveryCooldown || {
        untilMs: 0,
        reason: ""
      };
      let _tpBotDeliveryCooldownTimer = null;
      let _tpLastPaintedBotCooldownSec = -1;

      function stopBotDeliveryCooldownTimerClient() {
        if (_tpBotDeliveryCooldownTimer) {
          clearInterval(_tpBotDeliveryCooldownTimer);
          _tpBotDeliveryCooldownTimer = null;
        }
      }

      function getBotDeliveryCooldownRemainingSecClient() {
        const st = window._tpBotDeliveryCooldown;
        const ownMs = st && st.untilMs ? Math.max(0, Number(st.untilMs) - Date.now()) : 0;
        const ownSec = ownMs > 0 ? Math.ceil(ownMs / 1000) : 0;
        const rlState = window._tpRateLimitCooldownState;
        const rlIs429 = Boolean(rlState && rlState.active && (Number(rlState.status) === 429 || /RATE_LIMIT|FLOOD/i.test(String(rlState.code || ""))));
        const rlSec = rlIs429 ? getTelePortRateLimitRemainingSecClient() : 0;
        return Math.max(ownSec, rlSec);
      }

      function paintBotDeliveryCooldownButtonsClient(force = true) {
        const remSec = getBotDeliveryCooldownRemainingSecClient();
        const prevSec = _tpLastPaintedBotCooldownSec;
        if (!force && remSec === prevSec) {
          if (remSec <= 0) stopBotDeliveryCooldownTimerClient();
          return;
        }
        _tpLastPaintedBotCooldownSec = remSec;
        const btns = document.querySelectorAll('[data-bot-send-btn="1"]');
        let changedDisabledState = false;
        if (remSec <= 0) {
          if (window._tpBotDeliveryCooldown) {
            window._tpBotDeliveryCooldown.untilMs = 0;
            window._tpBotDeliveryCooldown.reason = "";
          }
          stopBotDeliveryCooldownTimerClient();
          for (let i = 0; i < btns.length; i++) {
            const btn = btns[i];
            if (!btn || btn.getAttribute("aria-busy") === "true") continue;
            if (btn.dataset && btn.dataset.tpCooldownActive === "1") {
              if (Array.isArray(btn._tpCooldownSavedNodes) && btn._tpCooldownSavedNodes.length > 0) {
                btn.replaceChildren(...btn._tpCooldownSavedNodes);
              }
              btn._tpCooldownSavedNodes = null;
              delete btn.dataset.tpCooldownActive;
              btn.disabled = false;
              btn.removeAttribute("aria-disabled");
              btn.classList.remove("is-cooldown");
              if (btn._tpCooldownSavedTitle !== undefined) {
                btn.setAttribute("title", btn._tpCooldownSavedTitle);
                delete btn._tpCooldownSavedTitle;
              }
              changedDisabledState = true;
            }
          }
          if (changedDisabledState && typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          return;
        }
        const waitText = "Warte " + remSec + " s…";
        const reasonTip = window._tpBotDeliveryCooldown?.reason === "429"
          ? ("Telegram 429 Retry-After aktiv — automatisch bereit in " + remSec + " s")
          : ("Anti-Spam-Schutz aktiv — automatisch bereit in " + remSec + " s");
        for (let i = 0; i < btns.length; i++) {
          const btn = btns[i];
          if (!btn || btn.getAttribute("aria-busy") === "true") continue;
          if (!btn.dataset || btn.dataset.tpCooldownActive !== "1") {
            btn._tpCooldownSavedNodes = Array.from(btn.childNodes).map((n) => n.cloneNode(true));
            btn._tpCooldownSavedTitle = btn.getAttribute("title") || "";
            if (btn.dataset) btn.dataset.tpCooldownActive = "1";
            btn.disabled = true;
            btn.setAttribute("aria-disabled", "true");
            btn.classList.add("is-cooldown");
            changedDisabledState = true;
          }
          if (btn.textContent !== waitText) {
            btn.textContent = waitText;
          }
          btn.setAttribute("title", reasonTip);
        }
        if (changedDisabledState && typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function activateBotDeliveryCooldownClient(durationMs, reason = "antispam") {
        const ms = Math.max(0, Math.min(180000, Math.round(Number(durationMs || 0))));
        if (ms < 400) {
          paintBotDeliveryCooldownButtonsClient(true);
          return;
        }
        const nextUntil = Date.now() + ms;
        const st = window._tpBotDeliveryCooldown || { untilMs: 0, reason: "" };
        if (nextUntil > Number(st.untilMs || 0)) {
          st.untilMs = nextUntil;
          st.reason = String(reason || "antispam");
        } else if (reason === "429") {
          st.reason = "429";
        }
        window._tpBotDeliveryCooldown = st;
        if (!_tpBotDeliveryCooldownTimer) {
          _tpBotDeliveryCooldownTimer = setInterval(() => paintBotDeliveryCooldownButtonsClient(false), 500);
        }
        paintBotDeliveryCooldownButtonsClient(true);
      }

      function syncBotDeliveryCooldownFromAntiSpamClient(snap, targetMode = "") {
        if (!snap || typeof snap !== "object") {
          paintBotDeliveryCooldownButtonsClient(true);
          return;
        }
        const flood429 = snap.gauges && snap.gauges.floodWait429 ? snap.gauges.floodWait429 : null;
        const pacing = snap.gauges && snap.gauges.singleChatPacing ? snap.gauges.singleChatPacing : null;
        const groupGauge = snap.gauges && snap.gauges.groupPerMin ? snap.gauges.groupPerMin : null;
        const floodSec = (flood429 && flood429.active) ? Number(flood429.remainingSec || 0) : 0;
        const pacingMs = pacing ? Number(pacing.cooldownMs || 0) : 0;
        const groupUsed = groupGauge ? Number(groupGauge.used || 0) : 0;
        const firstJobEtaSec = (Array.isArray(snap.queue) && snap.queue[0]) ? Number(snap.queue[0].etaSec || 0) : 0;
        if (floodSec > 0) {
          activateBotDeliveryCooldownClient(floodSec * 1000, "429");
        } else if (targetMode === "group" && groupUsed >= 14) {
          activateBotDeliveryCooldownClient(Math.max(pacingMs, 3500), "antispam");
        } else if (pacingMs >= 400) {
          activateBotDeliveryCooldownClient(pacingMs, "antispam");
        } else if (Number(snap.queueCount || 0) > 0 && firstJobEtaSec > 0) {
          activateBotDeliveryCooldownClient(firstJobEtaSec * 1000, "antispam");
        } else {
          paintBotDeliveryCooldownButtonsClient(true);
        }
      }

      window.getBotDeliveryCooldownRemainingSecClient = getBotDeliveryCooldownRemainingSecClient;
      window.paintBotDeliveryCooldownButtonsClient = paintBotDeliveryCooldownButtonsClient;
      window.activateBotDeliveryCooldownClient = activateBotDeliveryCooldownClient;
      window.syncBotDeliveryCooldownFromAntiSpamClient = syncBotDeliveryCooldownFromAntiSpamClient;


      // 3. Abgelaufene Session (401): Erst stilles Re-Auth via Telegram.WebApp.initData, sonst dezentes Banner (Offline-Katalog bleibt sichtbar!)
      window._tpSessionExpiredState = window._tpSessionExpiredState || {
        expired: false,
        at: 0,
        lastSilentAttemptAt: 0,
        reauthInFlight: false,
        dismissed: false
      };
      const TP_EXPLICIT_LOGOUT_STORAGE_KEY = "tp_explicit_logout_v1";
      window._tpClientAuthEpoch = Number(window._tpClientAuthEpoch || 0);
      function isExplicitLogoutActiveClient() {
        if (window._tpExplicitLogoutActive === true) return true;
        try {
          if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(TP_EXPLICIT_LOGOUT_STORAGE_KEY) === "1") {
            return true;
          }
        } catch (_e) {}
        return false;
      }
      function setExplicitLogoutActiveClient(active) {
        const flag = Boolean(active);
        window._tpExplicitLogoutActive = flag;
        try {
          if (typeof sessionStorage !== "undefined") {
            if (flag) {
              sessionStorage.setItem(TP_EXPLICIT_LOGOUT_STORAGE_KEY, "1");
            } else {
              sessionStorage.removeItem(TP_EXPLICIT_LOGOUT_STORAGE_KEY);
            }
          }
        } catch (_e) {}
      }
      function bumpClientAuthEpochClient() {
        window._tpClientAuthEpoch = Number(window._tpClientAuthEpoch || 0) + 1;
        return window._tpClientAuthEpoch;
      }
      function getClientAuthEpochClient() {
        return Number(window._tpClientAuthEpoch || 0);
      }
      window.isExplicitLogoutActiveClient = isExplicitLogoutActiveClient;
      window.setExplicitLogoutActiveClient = setExplicitLogoutActiveClient;
      window.bumpClientAuthEpochClient = bumpClientAuthEpochClient;
      window.getClientAuthEpochClient = getClientAuthEpochClient;
      let _tpSilent401ReauthPromise = null;
      async function handleTelePortSessionExpiredClient(detail) {
        const st = window._tpSessionExpiredState;
        if (isExplicitLogoutActiveClient() || (!(state && state.isAuthenticated) && !sessionToken)) {
          st.expired = false;
          st.dismissed = false;
          return false;
        }
        const now = Date.now();
        if (_tpSilent401ReauthPromise) return _tpSilent401ReauthPromise;
        const authEpoch = getClientAuthEpochClient();
        const alreadyRetried = Boolean(detail && detail.alreadyRetriedSilentReauth);
        const canTrySilent = !alreadyRetried && (now - Number(st.lastSilentAttemptAt || 0)) > 25000;
        const liveInitData = (!isExplicitLogoutActiveClient() && typeof extractClientTelegramInitData === "function") ? extractClientTelegramInitData() : "";
        if (canTrySilent && liveInitData) {
          st.lastSilentAttemptAt = now;
          st.reauthInFlight = true;
          _tpSilent401ReauthPromise = (async () => {
            try {
              let ok = false;
              if (window.TelePortKeyring && typeof window.TelePortKeyring.authenticateTmaSession === "function") {
                const res = await window.TelePortKeyring.authenticateTmaSession(liveInitData);
                if (isExplicitLogoutActiveClient() || authEpoch !== getClientAuthEpochClient()) return false;
                ok = Boolean(res && res.ok);
              }
              if (!ok && typeof refreshTmaSessionSingleFlight === "function") {
                const refreshRes = await refreshTmaSessionSingleFlight();
                if (isExplicitLogoutActiveClient() || authEpoch !== getClientAuthEpochClient()) return false;
                ok = Boolean(refreshRes && refreshRes.ok);
              }
              if (ok) {
                st.expired = false;
                st.dismissed = false;
                if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                  refreshTeleportStatusAmpelBannerClient();
                }
                if (window._tpCatalogSyncResumeState && window._tpCatalogSyncResumeState.interrupted && typeof window.resumeTeleportCatalogSyncClient === "function") {
                  window.resumeTeleportCatalogSyncClient(null, { auto: true }).catch(() => {});
                }
                return true;
              }
            } catch (_e) {}
            if (isExplicitLogoutActiveClient() || authEpoch !== getClientAuthEpochClient()) {
              return false;
            }
            st.expired = true;
            st.at = Date.now();
            st.dismissed = false;
            window._tpStatusBannerDismissed = false;
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              refreshTeleportStatusAmpelBannerClient();
            }
            return false;
          })().finally(() => {
            st.reauthInFlight = false;
            _tpSilent401ReauthPromise = null;
          });
          return _tpSilent401ReauthPromise;
        }
        st.expired = true;
        st.at = now;
        st.dismissed = false;
        window._tpStatusBannerDismissed = false;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        return false;
      }
      function clearTelePortSessionExpiredClient() {
        const st = window._tpSessionExpiredState;
        const wasExpired = Boolean(st && st.expired);
        st.expired = false;
        st.dismissed = false;
        if (wasExpired && typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      function dismissTelePortSessionExpiredBannerClient() {
        window._tpSessionExpiredState.dismissed = true;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.handleTelePortSessionExpiredClient = handleTelePortSessionExpiredClient;
      window.clearTelePortSessionExpiredClient = clearTelePortSessionExpiredClient;
      window.dismissTelePortSessionExpiredBannerClient = dismissTelePortSessionExpiredBannerClient;
      window.addEventListener("tp:v1-session-expired", function(ev) {
        handleTelePortSessionExpiredClient((ev && ev.detail) || {});
      });
      window.addEventListener("tp:v1-session-restored", function() {
        clearTelePortSessionExpiredClient();
      });

      // 4. Sync-Resume-Zustand (bei Funkloch / Abbruch ab letzter lokaler revision_id fortsetzen)
      window._tpCatalogSyncResumeState = window._tpCatalogSyncResumeState || {
        interrupted: false,
        reason: "",
        currentRev: 0,
        headRev: 0,
        loadedCount: 0,
        totalEstimate: 0,
        at: 0,
        dismissed: false
      };
      function dismissTelePortSyncResumeBannerClient() {
        window._tpCatalogSyncResumeState.dismissed = true;
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.dismissTelePortSyncResumeBannerClient = dismissTelePortSyncResumeBannerClient;

      // 5. Clock-Skew-Prüfung (> 180 s), 403 DEVICE_REVOKED & Key-Rotation-Lifecycle (reines DOM-API)
      window._tpClockSkewState = window._tpClockSkewState || {
        active: false,
        offsetMs: 0,
        skewMinutes: 0,
        checking: false
      };
      window._tpDeviceRevokedState = window._tpDeviceRevokedState || {
        revoked: false,
        detail: "",
        at: 0
      };
      window._tpKeyRotationState = window._tpKeyRotationState || {
        pendingVersion: 0,
        checking: false,
        rotatedVersion: 0,
        rotatedUntilMs: 0
      };

      function formatTelePortClockSkewDeClient(offsetMs, fallbackMins) {
        const absMs = Math.abs(Number(offsetMs || 0));
        const mins = absMs > 0 ? Math.max(3, Math.round(absMs / 60000)) : Math.max(3, Number(fallbackMins || 3));
        if (mins >= 1440) {
          return "mehr als 24 Std (Datum/Jahr verstellt)";
        }
        if (mins >= 60) {
          const hrs = Math.floor(mins / 60);
          const rem = mins % 60;
          return rem > 0 ? ("ca. " + hrs + " Std " + rem + " Min") : ("ca. " + hrs + " Std");
        }
        return "ca. " + mins + " Min";
      }

      function stopAllTelePortLifecyclePollsClient() {
        try { if (typeof stopDeviceOnboardingTimersClient === "function") stopDeviceOnboardingTimersClient(); } catch (_e) {}
        try { if (typeof stopTelePortRateLimitTimerClient === "function") stopTelePortRateLimitTimerClient(); } catch (_e) {}
        try { if (typeof stopAntiSpamPollClient === "function") stopAntiSpamPollClient(); } catch (_e) {}
        try { if (typeof window.stopTelePortStreamErrorCountdownClient === "function") window.stopTelePortStreamErrorCountdownClient(); } catch (_e) {}
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
            window.TelePortKeyring.stopNewDevicePairingPoll();
          }
        } catch (_e) {}
        try {
          if (typeof window.closeTelePortWebStreamOverlayClient === "function") {
            window.closeTelePortWebStreamOverlayClient();
          }
          const vids = document.querySelectorAll("video");
          for (let vi = 0; vi < vids.length; vi++) {
            try { vids[vi].pause(); } catch (_vp) {}
          }
        } catch (_e) {}
      }

      async function recheckTelePortClockSkewClient(btnEl) {
        const st = window._tpClockSkewState;
        const nowMs = Date.now();
        if (st.checking || (st.lastCheckedAt && nowMs - st.lastCheckedAt < 3000)) return;
        st.checking = true;
        st.lastCheckedAt = nowMs;
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Prüfe Uhrzeit…";
        }
        try {
          let skewDetected = false;
          let skewMin = 0;
          let offsetMs = 0;
          if (window.TelePortKeyring && typeof window.TelePortKeyring.recheckServerClock === "function") {
            const res = await window.TelePortKeyring.recheckServerClock();
            skewDetected = Boolean(res && res.skewDetected);
            skewMin = Number((res && res.skewMinutes) || 0);
            offsetMs = Number((res && res.offsetMs) || 0);
          } else {
            const t0 = Date.now();
            const r = await fetch("/health", { method: "GET", cache: "no-store" });
            const t1 = Date.now();
            const d = await r.json().catch(() => null);
            if (d && typeof d.server_time_ms === "number" && Number.isFinite(d.server_time_ms)) {
              offsetMs = Math.round(d.server_time_ms - (t1 - Math.round((t1 - t0) / 2)));
              const absMs = Math.abs(offsetMs);
              skewDetected = absMs > 180000;
              skewMin = skewDetected ? Math.max(3, Math.round(absMs / 60000)) : 0;
            }
          }
          st.active = skewDetected;
          st.offsetMs = offsetMs;
          st.skewMinutes = skewMin;
          if (typeof renderTelePortLifecycleCardsIntoMountsClient === "function") {
            renderTelePortLifecycleCardsIntoMountsClient();
          }
          if (!skewDetected) {
            if (typeof showHudToast === "function") {
              showHudToast("✅ Systemuhr stimmt wieder mit der Server-Zeit überein.");
            }
          } else if (typeof showHudToast === "function") {
            showHudToast("⏰ Systemuhr weicht weiterhin um " + formatTelePortClockSkewDeClient(offsetMs, skewMin) + " ab.");
          }
        } catch (_err) {
          if (typeof showHudToast === "function") {
            showHudToast("⚠️ Server-Zeit konnte gerade nicht geprüft werden (lokale Schlüssel bleiben erhalten).");
          }
        } finally {
          st.checking = false;
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            btnEl.textContent = "Erneut prüfen";
          }
        }
      }

      async function recheckTelePortKeyRotationClient(btnEl) {
        const st = window._tpKeyRotationState;
        const nowMs = Date.now();
        if (st.checking || (st.lastCheckedAt && nowMs - st.lastCheckedAt < 3000)) return;
        st.checking = true;
        st.lastCheckedAt = nowMs;
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "Prüfe Freigabe…";
        }
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.refreshSelfEnvelopes === "function") {
            await window.TelePortKeyring.refreshSelfEnvelopes();
          }
          if (window._tpDeviceRevokedState && window._tpDeviceRevokedState.revoked) {
            return;
          }
          const reqKv = Number(st.pendingVersion || 0);
          let hasReqKey = false;
          if (reqKv > 0 && window.TelePortKeyring && typeof window.TelePortKeyring.hasLiveAppKey === "function") {
            try {
              hasReqKey = Boolean(window.TelePortKeyring.hasLiveAppKey(reqKv));
            } catch (_kErr) {
              hasReqKey = false;
            }
          }
          if (hasReqKey) {
            st.pendingVersion = 0;
            st.rotatedVersion = reqKv;
            st.rotatedUntilMs = Date.now() + 5500;
            if (typeof showHudToast === "function") {
              showHudToast("🔑 Schlüssel auf v" + reqKv + " aktualisiert");
            }
            if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
              window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
            }
          } else if (typeof showHudToast === "function") {
            showHudToast("⏳ Freigabe für Key v" + Math.max(1, reqKv) + " noch ausstehend – bitte im Setup Studio freigeben.");
          }
          if (typeof renderTelePortLifecycleCardsIntoMountsClient === "function") {
            renderTelePortLifecycleCardsIntoMountsClient();
          }
        } catch (_err) {
          if (!(window._tpDeviceRevokedState && window._tpDeviceRevokedState.revoked) && typeof showHudToast === "function") {
            showHudToast("⚠️ Schlüssel-Status konnte gerade nicht geprüft werden.");
          }
        } finally {
          st.checking = false;
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            btnEl.textContent = "Erneut prüfen";
          }
        }
      }

      function dismissTelePortDeviceRevokedScreenClient() {
        const existing = document.getElementById("tpDeviceRevokedOverlay");
        if (existing && existing.parentNode) {
          existing.parentNode.removeChild(existing);
        }
      }

      function showTelePortDeviceRevokedScreenClient(detail) {
        stopAllTelePortLifecyclePollsClient();
        window._tpDeviceRevokedState.revoked = true;
        window._tpDeviceRevokedState.detail = String((detail && detail.detail) || "Dieses Gerät wurde abgemeldet.");
        window._tpDeviceRevokedState.at = Date.now();
        window._tpV1MovieSourcesCache = null;
        window.__lastResolvedTelePortV1Source = null;
        if (typeof setBusyState === "function") {
          try { setBusyState(false); } catch (_bErr) {}
        }
        dismissTelePortDeviceRevokedScreenClient();

        const overlay = document.createElement("div");
        overlay.id = "tpDeviceRevokedOverlay";
        overlay.setAttribute("role", "alertdialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-labelledby", "tpDeviceRevokedTitle");
        overlay.style.cssText = "position:fixed;inset:0;z-index:9998;display:flex;align-items:center;justify-content:center;padding:max(20px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(20px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));background:rgba(7,10,18,0.88);backdrop-filter:blur(8px)";

        const card = document.createElement("div");
        card.className = "panel-box";
        card.style.cssText = "max-width:460px;width:100%;padding:24px;border:1px solid rgba(148,163,184,0.32);border-radius:16px;background:var(--panel-bg,#0f172a);box-shadow:0 24px 60px rgba(0,0,0,0.55);text-align:center";

        const badge = document.createElement("div");
        badge.style.cssText = "font-size:34px;line-height:1;margin-bottom:12px";
        badge.setAttribute("aria-hidden", "true");
        badge.textContent = "🔒";

        const title = document.createElement("h2");
        title.id = "tpDeviceRevokedTitle";
        title.style.cssText = "margin:0 0 8px;font-size:19px;font-weight:800;color:var(--text,#f8fafc)";
        title.textContent = "Dieses Gerät wurde abgemeldet";

        const desc = document.createElement("p");
        desc.style.cssText = "margin:0 0 18px;font-size:13.5px;line-height:1.5;color:var(--muted,#cbd5e1)";
        desc.textContent = "Alle lokalen Film-Schlüssel wurden aus Sicherheitsgründen aus dem Speicher dieses Geräts entfernt. Du kannst das Gerät jederzeit neu koppeln.";

        const actions = document.createElement("div");
        actions.style.cssText = "display:flex;gap:10px;justify-content:center;flex-wrap:wrap";

        const pairBtn = document.createElement("button");
        pairBtn.type = "button";
        pairBtn.className = "btn green";
        pairBtn.style.cssText = "min-height:46px;min-width:170px;padding:10px 18px;font-size:14px;font-weight:800";
        pairBtn.textContent = "Neu koppeln";
        pairBtn.addEventListener("click", function() {
          window._tpDeviceRevokedState.revoked = false;
          dismissTelePortDeviceRevokedScreenClient();
          if (typeof openTeleportKeySetupDirectClient === "function") {
            openTeleportKeySetupDirectClient();
          }
        });

        actions.appendChild(pairBtn);
        card.appendChild(badge);
        card.appendChild(title);
        card.appendChild(desc);
        card.appendChild(actions);
        overlay.appendChild(card);
        if (document.body) {
          document.body.appendChild(overlay);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(pairBtn, false);
        } else {
          try { pairBtn.focus({ preventScroll: true }); } catch (_fe) {}
        }
      }

      function buildTelePortLifecycleCardsContainerClient() {
        const frag = document.createDocumentFragment();
        const clockSt = window._tpClockSkewState;
        const rotSt = window._tpKeyRotationState;

        if (clockSt && clockSt.active) {
          const skewHuman = formatTelePortClockSkewDeClient(clockSt.offsetMs, clockSt.skewMinutes);
          const box = document.createElement("div");
          box.id = "tpClockSkewWarnCard";
          box.className = "tp-status-ampel-banner is-warn";
          box.setAttribute("role", "alert");
          box.style.cssText = "margin-bottom:8px;align-items:center;justify-content:space-between;gap:10px";

          const left = document.createElement("div");
          left.className = "tp-status-ampel-banner-items";
          left.style.cssText = "flex:1;min-width:220px";

          const chip = document.createElement("span");
          chip.className = "tp-status-ampel-chip is-warn";
          const dot = document.createElement("span");
          dot.className = "tp-status-dot is-warn";
          dot.setAttribute("aria-hidden", "true");
          const lbl = document.createElement("span");
          lbl.className = "tp-status-ampel-chip-label";
          lbl.textContent = "Systemuhr weicht um " + skewHuman + " ab";
          chip.appendChild(dot);
          chip.appendChild(lbl);

          const sub = document.createElement("span");
          sub.style.cssText = "font-size:12px;color:var(--text,#f8fafc);line-height:1.45";
          sub.textContent = "Systemuhr weicht um " + skewHuman + " ab — bitte „Automatische Uhrzeit“ in den Geräte-Einstellungen aktivieren. Bestehende Schlüssel bleiben sicher erhalten.";

          left.appendChild(chip);
          left.appendChild(sub);

          const right = document.createElement("div");
          right.className = "tp-status-ampel-banner-actions";
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "btn amber";
          retryBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
          retryBtn.textContent = clockSt.checking ? "Prüfe Uhrzeit…" : "Erneut prüfen";
          retryBtn.disabled = Boolean(clockSt.checking);
          retryBtn.addEventListener("click", function() {
            recheckTelePortClockSkewClient(retryBtn);
          });
          right.appendChild(retryBtn);

          box.appendChild(left);
          box.appendChild(right);
          frag.appendChild(box);
        }

        if (rotSt && Number(rotSt.pendingVersion || 0) > 0) {
          const reqKv = Number(rotSt.pendingVersion);
          const box = document.createElement("div");
          box.id = "tpKeyRotationPendingCard";
          box.className = "tp-status-ampel-banner is-warn";
          box.setAttribute("role", "status");
          box.setAttribute("aria-live", "polite");
          box.style.cssText = "margin-bottom:8px;align-items:center;justify-content:space-between;gap:10px";

          const left = document.createElement("div");
          left.className = "tp-status-ampel-banner-items";
          left.style.cssText = "flex:1;min-width:220px";

          const chip = document.createElement("span");
          chip.className = "tp-status-ampel-chip is-warn";
          const dot = document.createElement("span");
          dot.className = "tp-status-dot is-warn";
          dot.setAttribute("aria-hidden", "true");
          const lbl = document.createElement("span");
          lbl.className = "tp-status-ampel-chip-label";
          lbl.textContent = "Warte auf neue Freigabe (Key v" + reqKv + ") im Setup Studio";
          chip.appendChild(dot);
          chip.appendChild(lbl);

          const sub = document.createElement("span");
          sub.style.cssText = "font-size:12px;color:var(--muted,#cbd5e1);line-height:1.45";
          sub.textContent = "Der Katalog-Fortschritt wurde sicher pausiert, bis dieses Gerät den aktualisierten Schlüssel v" + reqKv + " erhält.";

          left.appendChild(chip);
          left.appendChild(sub);

          const right = document.createElement("div");
          right.className = "tp-status-ampel-banner-actions";
          const checkBtn = document.createElement("button");
          checkBtn.type = "button";
          checkBtn.className = "btn blue";
          checkBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
          checkBtn.textContent = rotSt.checking ? "Prüfe Freigabe…" : "Erneut prüfen";
          checkBtn.disabled = Boolean(rotSt.checking);
          checkBtn.addEventListener("click", function() {
            recheckTelePortKeyRotationClient(checkBtn);
          });
          right.appendChild(checkBtn);

          box.appendChild(left);
          box.appendChild(right);
          frag.appendChild(box);
        } else if (rotSt && Number(rotSt.rotatedVersion || 0) > 0 && Number(rotSt.rotatedUntilMs || 0) > Date.now()) {
          const okBox = document.createElement("div");
          okBox.id = "tpKeyRotatedToastBanner";
          okBox.className = "tp-key-received-banner";
          okBox.setAttribute("role", "status");
          okBox.setAttribute("aria-live", "polite");
          okBox.style.cssText = "margin-bottom:8px";
          okBox.textContent = "🔑 Schlüssel auf v" + Number(rotSt.rotatedVersion) + " aktualisiert";
          frag.appendChild(okBox);
        }

        return frag;
      }

      function renderTelePortLifecycleCardsIntoMountsClient() {
        const mountIds = ["tpLifecycleCardsBannerMount", "tpLifecycleCardsSettingsMount"];
        for (let i = 0; i < mountIds.length; i++) {
          const el = document.getElementById(mountIds[i]);
          if (!el) continue;
          tpClearElClient(el);
          el.appendChild(buildTelePortLifecycleCardsContainerClient());
        }
        const topMount = document.getElementById("tpStatusAmpelBannerMount");
        if (topMount && !document.getElementById("tpLifecycleCardsBannerMount")) {
          const host = document.createElement("div");
          host.id = "tpLifecycleCardsBannerMount";
          host.appendChild(buildTelePortLifecycleCardsContainerClient());
          topMount.insertBefore(host, topMount.firstChild);
        }
      }

      window.recheckTelePortClockSkewClient = recheckTelePortClockSkewClient;
      window.recheckTelePortKeyRotationClient = recheckTelePortKeyRotationClient;
      window.showTelePortDeviceRevokedScreenClient = showTelePortDeviceRevokedScreenClient;
      window.renderTelePortLifecycleCardsIntoMountsClient = renderTelePortLifecycleCardsIntoMountsClient;
      window.stopAllTelePortLifecyclePollsClient = stopAllTelePortLifecyclePollsClient;

      window.addEventListener("tp:v1-clock-skew", function(ev) {
        const detail = (ev && ev.detail) || {};
        window._tpClockSkewState.active = Boolean(detail.active);
        window._tpClockSkewState.offsetMs = Number(detail.offsetMs || 0);
        window._tpClockSkewState.skewMinutes = Number(detail.skewMinutes || 0);
        if (detail.active) {
          window._tpStatusBannerDismissed = false;
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        } else {
          renderTelePortLifecycleCardsIntoMountsClient();
        }
      });

      window.addEventListener("tp:v1-device-revoked", function(ev) {
        showTelePortDeviceRevokedScreenClient((ev && ev.detail) || {});
      });

      window.addEventListener("tp:v1-key-rotated", function(ev) {
        const detail = (ev && ev.detail) || {};
        const kv = Number(detail.keyVersion || 0);
        if (kv >= 1) {
          window._tpKeyRotationState.pendingVersion = 0;
          window._tpKeyRotationState.rotatedVersion = kv;
          window._tpKeyRotationState.rotatedUntilMs = Date.now() + 5500;
          if (typeof showHudToast === "function") {
            showHudToast("🔑 Schlüssel auf v" + kv + " aktualisiert");
          }
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          } else {
            renderTelePortLifecycleCardsIntoMountsClient();
          }
          setTimeout(function() {
            if (window._tpKeyRotationState.rotatedUntilMs <= Date.now()) {
              window._tpKeyRotationState.rotatedVersion = 0;
              renderTelePortLifecycleCardsIntoMountsClient();
            }
          }, 5800);
        }
      });

      window.addEventListener("tp:v1-key-rotation-pending", function(ev) {
        const detail = (ev && ev.detail) || {};
        if (detail.resolved) {
          window._tpKeyRotationState.pendingVersion = 0;
        } else {
          const reqKv = Number(detail.requiredKeyVersion || 0);
          if (reqKv >= 1) {
            window._tpKeyRotationState.pendingVersion = reqKv;
            window._tpStatusBannerDismissed = false;
          }
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        } else {
          renderTelePortLifecycleCardsIntoMountsClient();
        }
      });

      let _tpAutoVisibilityRecheckAt = 0;
      document.addEventListener("visibilitychange", function() {
        if (document.visibilityState !== "visible") return;
        if (window._tpDeviceRevokedState && window._tpDeviceRevokedState.revoked) return;
        const now = Date.now();
        if (now - _tpAutoVisibilityRecheckAt < 10000) return;
        const rotSt = window._tpKeyRotationState;
        const clockSt = window._tpClockSkewState;
        if (rotSt && rotSt.pendingVersion > 0 && !rotSt.checking) {
          _tpAutoVisibilityRecheckAt = now;
          recheckTelePortKeyRotationClient(null);
          return;
        }
        if (clockSt && clockSt.active && !clockSt.checking) {
          _tpAutoVisibilityRecheckAt = now;
          recheckTelePortClockSkewClient(null);
        }
      });

      window.addEventListener("offline", function() {
        if (typeof showHudToast === "function") {
          showHudToast("📡 Offline – Gecachte Filme & Merkliste bleiben verfügbar.");
        }
      });
      window.addEventListener("online", function() {
        if (typeof showHudToast === "function") {
          showHudToast("🟢 Verbindung wiederhergestellt");
        }
      });
      function extractClientTelegramInitData() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          if (liveTg && typeof liveTg.initData === "string" && liveTg.initData.trim().length > 0) {
            return liveTg.initData.trim();
          }
        } catch (e) {}
        try {
          const hashStr = String(window.location.hash || "").replace(/^#/, "");
          if (hashStr) {
            const hashParams = new URLSearchParams(hashStr);
            const fromHash = hashParams.get("tgWebAppData");
            if (fromHash && fromHash.trim().length > 0) return fromHash.trim();
          }
        } catch (e) {}
        try {
          const searchParams = new URLSearchParams(window.location.search || "");
          const fromSearch = searchParams.get("tgWebAppData");
          if (fromSearch && fromSearch.trim().length > 0) return fromSearch.trim();
        } catch (e) {}
        return "";
      }
      function extractClientTelegramLaunchToken() {
        try {
          const searchParams = new URLSearchParams(window.location.search || "");
          const fromSearch = searchParams.get("tgLaunch");
          if (fromSearch && fromSearch.trim().length > 0) return fromSearch.trim();
        } catch (e) {}
        try {
          const hashStr = String(window.location.hash || "").replace(/^#/, "");
          if (hashStr) {
            const hashParams = new URLSearchParams(hashStr);
            const fromHash = hashParams.get("tgLaunch");
            if (fromHash && fromHash.trim().length > 0) return fromHash.trim();
          }
        } catch (e) {}
        return "";
      }
      let rawInitData = isExplicitLogoutActiveClient() ? "" : extractClientTelegramInitData();
      let rawLaunchToken = isExplicitLogoutActiveClient() ? "" : extractClientTelegramLaunchToken();
      (function scrubSensitiveAuthParamsFromUrlClient() {
        try {
          if (typeof window === "undefined" || !window.history || typeof window.history.replaceState !== "function") return;
          const curUrl = new URL(window.location.href);
          let mutated = false;
          if (curUrl.searchParams.has("tgLaunch")) {
            curUrl.searchParams.delete("tgLaunch");
            mutated = true;
          }
          if (curUrl.searchParams.has("tgWebAppData")) {
            curUrl.searchParams.delete("tgWebAppData");
            mutated = true;
          }
          if (curUrl.searchParams.has("tp_reset")) {
            curUrl.searchParams.delete("tp_reset");
            mutated = true;
          }
          const rawHash = String(curUrl.hash || "").replace(/^#/, "");
          if (rawHash && (rawHash.includes("tgLaunch=") || rawHash.includes("tgWebAppData="))) {
            const hashParams = new URLSearchParams(rawHash);
            if (hashParams.has("tgLaunch")) {
              hashParams.delete("tgLaunch");
              mutated = true;
            }
            if (hashParams.has("tgWebAppData")) {
              hashParams.delete("tgWebAppData");
              mutated = true;
            }
            const nextHash = hashParams.toString();
            curUrl.hash = nextHash ? ("#" + nextHash) : "";
          }
          if (mutated) {
            window.history.replaceState(window.history.state, "", curUrl.pathname + curUrl.search + curUrl.hash);
          }
        } catch (_scrubErr) {}
      })();
      let sessionToken = "";
      try {
        const rawStoredSession = String(localStorage.getItem("tma_session_token") || "").trim();
        if (rawStoredSession.startsWith("tp1s.")) {
          try { localStorage.removeItem("tma_session_token"); } catch (_rmErr) {}
          sessionToken = "";
        } else {
          sessionToken = rawStoredSession;
        }
      } catch (e) {}
      let chatId = "guest";

      const GENRE_EMOJIS = __TMA_BOOT.GENRE_EMOJIS || {};
      const MOVIE_GENRES_CLIENT = __TMA_BOOT.MOVIE_GENRES || {};
      const SERIES_GENRES_CLIENT = __TMA_BOOT.SERIES_GENRES || {};
      const PLATFORM_OPTIONS_CLIENT = __TMA_BOOT.PLATFORM_OPTIONS || [];
      const STUDIO_OPTIONS_CLIENT = __TMA_BOOT.STUDIO_OPTIONS || [];
      const ERA_OPTIONS_CLIENT = __TMA_BOOT.ERA_OPTIONS || [];
      const FSK_OPTIONS_CLIENT = __TMA_BOOT.FSK_OPTIONS || [];
      const FEATURED_COLLECTIONS_CLIENT = __TMA_BOOT.FEATURED_COLLECTIONS || [];
      const CINEMATIC_UNIVERSES_CLIENT = __TMA_BOOT.CINEMATIC_UNIVERSES || [];

      function genreEmoji(name) {
        return GENRE_EMOJIS[name] || "🎞️";
      }

      function wrapUiSvgClient(inner, extraCls) {
        return '<svg class="ui-ico ' + (extraCls || 'ui-ico-sm') + '" viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>';
      }

      const UI_SVG_PATHS_CLIENT = {
        film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/>',
        tv: '<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M8 2l4 4 4-4"/>',
        star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
        flame: '<path d="M12 2c2.5 3.5 6 6.2 6 11a6 6 0 0 1-12 0c0-2.5 1.3-4.7 2.8-6.4.4 1.8 1.5 2.7 2.7 2.9-.5-2.6.2-5.4.5-7.5z"/>',
        trophy: '<path d="M8 21h8M12 17v4M7 4h10v6a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
        gem: '<polygon points="6 3 18 3 22 9 12 21 2 9 6 3"/><path d="M2 9h20M12 21 8.5 9 12 3l3.5 6z"/>',
        sparkles: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        home: '<path d="M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
        bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
        music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
        trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14"/>',
        edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
        alert: '<path d="M10.3 3.9 1.8 18.2A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        x: '<path d="M18 6 6 18M6 6l12 12"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
        sync: '<path d="M21 12a9 9 0 0 0-15.5-6.3L3 8M3 3v5h5M3 12a9 9 0 0 0 15.5 6.3L21 16M21 21v-5h-5"/>',
        send: '<path d="m22 2-7 20-4-9-9-4 20-7z"/><path d="M22 2 11 13"/>',
        share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
        chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14a5 5 0 0 1 5 6"/>',
        bot: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V4M9 4h6M9 14h.01M15 14h.01"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
        lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
        unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.7-1.5"/>',
        key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2"/>',
        shield: '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/>',
        user: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
        crown: '<path d="m3 18 1.5-10 4.5 4 3-6 3 6 4.5-4L21 18H3z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
        eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
        eye_off: '<path d="M17.9 17.9A10.6 10.6 0 0 1 12 18c-6.5 0-10-6-10-6a18.5 18.5 0 0 1 5.1-5.2M9.9 4.2A10.7 10.7 0 0 1 12 4c6.5 0 10 6 10 6a18.5 18.5 0 0 1-2.2 3.1M2 2l20 20"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
        link: '<path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11.2 4.7"/><path d="M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 0 0 7.1 7.1l1.6-1.6"/>',
        unlink: '<path d="m18.8 12.2 1.1-1.1a5 5 0 0 0-7.1-7.1l-1.1 1.1M5.2 11.8l-1.1 1.1a5 5 0 0 0 7.1 7.1l1.1-1.1M2 2l20 20"/>',
        file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
        box: '<path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
        target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
        pin: '<path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z"/><circle cx="12" cy="11" r="2"/>',
        layers: '<path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/>',
        building: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M9 21v-3h6v3"/>',
        bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
        menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
        dice: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/>',
        phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
        monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        arrow_left: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
        chevron_right: '<path d="m9 18 6-6-6-6"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
        mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="m22 9-6 6M16 9l6 6"/>',
        save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
        image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5L5 20"/>',
        hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
        radio_on: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
        radio_off: '<circle cx="12" cy="12" r="8"/>',
        dot: '<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
        play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>'
      };

      function uiIcoClient(name, extraCls) {
        const inner = UI_SVG_PATHS_CLIENT[name] || UI_SVG_PATHS_CLIENT.info;
        return wrapUiSvgClient(inner, extraCls || 'ui-ico-sm');
      }

      const GENRE_SVG_PATHS_CLIENT = {
        "action": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "action & adventure": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "abenteuer": '<circle cx="12" cy="12" r="9"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/>',
        "animation": '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
        "dokumentation": '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3z"/>',
        "dokumentarfilm": '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3z"/>',
        "drama": '<path d="M4 5h16v7a8 8 0 0 1-16 0V5z"/><path d="M9 10h.01M15 10h.01M9 15c1.5-1.2 4.5-1.2 6 0"/>',
        "familie": '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14a5 5 0 0 1 5 6"/>',
        "kids": '<polygon points="12 2 15 8.5 22 9.3 17 14 18.3 21 12 17.6 5.7 21 7 14 2 9.3 9 8.5 12 2"/>',
        "fantasy": '<path d="m3 21 10-10"/><path d="M15 4v3M15 11v3M10 9h3M17 9h3"/>',
        "sci-fi & fantasy": '<circle cx="12" cy="12" r="4.5"/><ellipse cx="12" cy="12" rx="10" ry="3.8" transform="rotate(-24 12 12)"/>',
        "historie": '<path d="M3 21h18M4 18h16M6 18V9M10 18V9M14 18V9M18 18V9M3 9l9-6 9 6H3z"/>',
        "horror": '<path d="M12 3a7 7 0 0 0-7 7v9l2.5-2 2.2 2 2.3-2 2.3 2 2.2-2 2.5 2v-9a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="10.5" r="1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="10.5" r="1" fill="currentColor" stroke="none"/>',
        "komödie": '<circle cx="12" cy="12" r="9"/><path d="M9 9.5h.01M15 9.5h.01M8.5 14c1 2 6 2 7 0"/>',
        "kriegsfilm": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M12 8v8M8 12h8"/>',
        "war & politics": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M12 8v8M8 12h8"/>',
        "krimi": '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2M11 8v3l2 1.5"/>',
        "liebesfilm": '<path d="M12 21s-7-4.5-9-9a5.2 5.2 0 0 1 9-3.5A5.2 5.2 0 0 1 21 12c-2 4.5-9 9-9 9z"/>',
        "musik": '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
        "mystery": '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
        "sci-fi": '<path d="M4.5 16.5c-1.5 1.3-2 4.5-2 4.5s3.2-.5 4.5-2c.7-.8.7-2 0-2.6-.7-.7-1.8-.6-2.5.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.8 12.8 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/>',
        "science fiction": '<path d="M4.5 16.5c-1.5 1.3-2 4.5-2 4.5s3.2-.5 4.5-2c.7-.8.7-2 0-2.6-.7-.7-1.8-.6-2.5.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.8 12.8 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/>',
        "thriller": '<path d="M2 12h4l2.5-6 4 12 2.5-6H22"/>',
        "western": '<polygon points="12 2 14.4 8.2 21 8.8 16 13.2 17.5 19.8 12 16.3 6.5 19.8 8 13.2 3 8.8 9.6 8.2 12 2"/><circle cx="12" cy="12" r="2"/>',
        "news": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h6M7 12h10M7 16h10"/>',
        "reality": '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/>',
        "soap": '<circle cx="9.5" cy="12" r="5"/><circle cx="14.5" cy="12" r="5"/>',
        "talk": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>'
      };

      const PLATFORM_SVG_PATHS_CLIENT = {
        "netflix": '<path d="M6 20V4h3.2l5.6 10.5V4H18v16h-3.2L9.2 9.5V20H6z" fill="currentColor" stroke="none"/>',
        "disneyplus": '<path d="M3 10.5C6.5 5 14 4.5 19.5 8"/><path d="M5 18v-7h3.5a3.5 3.5 0 0 1 0 7H5z"/><path d="M17.5 11.5v5M15 14h5"/>',
        "prime": '<path d="M4 15.5c4.5 3 11.5 3 16 0"/><path d="m17 14 3.2 1.1-1.1 3.2"/><polygon points="9.5 6 15.5 9.5 9.5 13 9.5 6"/>',
        "appletv": '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M12 9v6M9 12h6"/>',
        "wow": '<path d="M2.5 8.5 5.5 16.5 8.5 10.5 11.5 16.5 14.5 8.5"/><circle cx="18.5" cy="12.5" r="3"/>',
        "paramountplus": '<path d="M3 19 10.5 7l4 6.5 2.5-3.5L21 19H3z"/><circle cx="12" cy="4" r="1" fill="currentColor" stroke="none"/><circle cx="7" cy="6" r="0.9" fill="currentColor" stroke="none"/><circle cx="17" cy="6" r="0.9" fill="currentColor" stroke="none"/>',
        "crunchyroll": '<circle cx="12" cy="12" r="9"/><circle cx="13.5" cy="12" r="4.5"/><circle cx="15" cy="10.5" r="1.4" fill="currentColor" stroke="none"/>',
        "rtlplus": '<rect x="2.5" y="7" width="4.5" height="10" rx="1"/><rect x="9" y="7" width="4.5" height="10" rx="1"/><path d="M18.5 9v6M15.5 12h6"/>',
        "joyn": '<path d="M15 5v10a4 4 0 0 1-8 0v-1"/><circle cx="15" cy="5" r="1.3" fill="currentColor" stroke="none"/>',
        "magentatv": '<path d="M6 5h12M12 5v14"/><circle cx="6.5" cy="13" r="1.2" fill="currentColor" stroke="none"/><circle cx="17.5" cy="13" r="1.2" fill="currentColor" stroke="none"/>',
        "ard_zdf": '<circle cx="12" cy="12" r="9"/><path d="M10.5 9 13 7.5v9M10.5 16.5h5"/>',
        "mubi": '<circle cx="7" cy="7" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1.7" fill="currentColor" stroke="none"/><circle cx="7" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="17" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="7" cy="17" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1.7" fill="currentColor" stroke="none"/>',
        "vip": '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 6 3.5-6 3.5z" fill="currentColor" stroke="none"/>'
      };

      const STUDIO_SVG_PATHS_CLIENT = {
        "marvel": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M9 12h6M12 9v6"/>',
        "disney": '<path d="M4 20h16M6 20V11l2-2 2 2v9M14 20V11l2-2 2 2v9M10 20V8l2-4 2 4v12"/>',
        "pixar": '<path d="M8 20h8M12 20v-4l-4-5 5-4 4 3-3 3"/>',
        "warner": '<path d="M5 4h14v9c0 4-3 6.5-7 8-4-1.5-7-4-7-8V4z"/><path d="M8 9l1.5 5L12 10l2.5 4L16 9"/>',
        "dc": '<circle cx="12" cy="12" r="9"/><path d="M7.5 9h2a3 3 0 0 1 0 6h-2V9zM16.5 9.8a3 3 0 1 0 0 4.4"/>',
        "universal": '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a12 12 0 0 1 0 16M12 4a12 12 0 0 0 0 16"/>',
        "paramount": '<path d="M3 19 12 5l9 14H3z"/><path d="M8.5 14 12 10l3.5 4"/>',
        "sony": '<path d="M12 3v4M9 7h6l-1 4h-4L9 7zM10 11v9h4v-9M8 20h8"/>',
        "fox": '<path d="M4 20h16M7 20l4-14M17 20l-4-14M5 10l6-4M19 10l-6-4"/>',
        "a24": '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><text x="12" y="14.8" text-anchor="middle" font-size="8.2" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">A24</text>',
        "blumhouse": '<path d="M3 12 12 4l9 8"/><path d="M5 10.5V20h14v-9.5"/><path d="M10 20v-5h4v5"/>',
        "lionsgate": '<path d="M4 20V7l8-4 8 4v13"/><path d="M9 20v-7a3 3 0 0 1 6 0v7"/>',
        "dreamworks": '<path d="M18 14.5A7.5 7.5 0 1 1 9.5 6a6 6 0 0 0 8.5 8.5z"/><circle cx="17" cy="6" r="1.2" fill="currentColor" stroke="none"/>',
        "ghibli": '<path d="M12 21V11"/><path d="M12 13C7 13 5 9 5 5c4 0 7 2 7 8z"/><path d="M12 11c0-4 3-6 7-6 0 4-2 6-7 6z"/>',
        "lucasfilm": '<path d="m4 20 16-16M4 4l16 16M7 17l-2 2M17 17l2 2"/>',
        "mgm": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>'
      };

      const ERA_SVG_PATHS_CLIENT = {
        "pre_1990": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/><circle cx="7" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="17" cy="12" r="1" fill="currentColor" stroke="none"/>',
        "1990_1999": '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/><path d="M10 12h4"/>',
        "2000_2009": '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
        "2010_2019": '<rect x="2" y="5" width="20" height="13" rx="2"/><path d="M8 21h8M12 18v3"/>',
        "2020_plus": '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'
      };

      function getGenreIconSvgClient(name, extraCls) {
        const key = String(name || "").trim().toLowerCase();
        const inner = GENRE_SVG_PATHS_CLIENT[key] || '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function getPlatformIconSvgClient(pid, extraCls) {
        const key = (typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient(pid) : String(pid || "").trim().toLowerCase());
        const inner = PLATFORM_SVG_PATHS_CLIENT[key] || '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function getStudioIconSvgClient(sid, extraCls) {
        const key = String(sid || "").trim().toLowerCase();
        let inner = STUDIO_SVG_PATHS_CLIENT[key];
        if (!inner && key) {
          const matchedOpt = (STUDIO_OPTIONS_CLIENT || []).find((st) => {
            const stId = String(st && st.id || "").toLowerCase();
            const stLbl = String(st && st.label || "").toLowerCase();
            if (stId === key || stLbl === key || (stLbl && key.includes(stLbl))) return true;
            const terms = Array.isArray(st && st.match) ? st.match : (Array.isArray(st && st.keywords) ? st.keywords : []);
            return terms.some((t) => t && key.includes(String(t).toLowerCase()));
          });
          if (matchedOpt && STUDIO_SVG_PATHS_CLIENT[String(matchedOpt.id || "").toLowerCase()]) {
            inner = STUDIO_SVG_PATHS_CLIENT[String(matchedOpt.id || "").toLowerCase()];
          } else {
            const directSub = Object.keys(STUDIO_SVG_PATHS_CLIENT).find((k) => k.length > 2 && key.includes(k));
            if (directSub) inner = STUDIO_SVG_PATHS_CLIENT[directSub];
          }
        }
        return wrapUiSvgClient(
          inner || '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/>',
          extraCls
        );
      }

      function getEraIconSvgClient(eid, extraCls) {
        const key = String(eid || "").trim().toLowerCase();
        const inner = ERA_SVG_PATHS_CLIENT[key] || '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function formatFskDisplayLabelClient(fskLabel) {
        const raw = String(fskLabel || "").trim();
        if (!raw || /keine angabe|unbekannt|ungeprüft|k\\.\\s*a\\.|\\?/i.test(raw)) {
          return "FSK ?";
        }
        return raw;
      }
      window.formatFskDisplayLabelClient = formatFskDisplayLabelClient;

      function getFskIconSvgClient(fskLabel, extraCls) {
        const raw = String(fskLabel || "").trim();
        if (raw.toLowerCase() === "unreleased") {
          return wrapUiSvgClient('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M12 14v3l2 1"/>', extraCls);
        }
        const m = raw.match(/\\d+/);
        const badgeTxt = m ? m[0] : "?";
        const fSize = badgeTxt.length > 1 ? "9.5" : "11";
        return wrapUiSvgClient(
          '<rect x="2.5" y="2.5" width="19" height="19" rx="4.5"/><text x="12" y="15.4" text-anchor="middle" font-size="' + fSize + '" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">' + badgeTxt + '</text>',
          extraCls
        );
      }

      function getWorldIconSvgClient(kind, idOrName, extraCls) {
        const s = String(idOrName || "").toLowerCase();
        const cls = extraCls || 'ui-ico';
        if (s.includes("weihnacht") || s.includes("christmas") || s.includes("santa") || s.includes("kevin")) {
          return wrapUiSvgClient('<path d="M12 2v20M4.93 6.93l14.14 10.14M19.07 6.93 4.93 17.07M12 2l2 3M12 2l-2 3M12 22l2-3M12 22l-2-3"/>', cls);
        }
        if (s.includes("parodi") || s.includes("spoof") || s.includes("scary movie") || s.includes("austin powers") || s.includes("johnny english")) {
          return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8 14c1.1 1.7 2.5 2.5 4 2.5s2.9-.8 4-2.5"/>', cls);
        }
        if (s.includes("halloween") || s.includes("grusel") || s.includes("conjuring") || s.includes("horror") || s.includes("monster")) {
          return getGenreIconSvgClient("horror", cls);
        }
        if (kind === "collection") {
          return wrapUiSvgClient('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/>', cls);
        }
        if (s.includes("mcu") || s.includes("marvel") || s.includes("spider")) return getStudioIconSvgClient("marvel", cls);
        if (s.includes("dc")) return getStudioIconSvgClient("dc", cls);
        if (s.includes("star") || s.includes("trek")) return getStudioIconSvgClient("lucasfilm", cls);
        if (s.includes("ghibli")) return getStudioIconSvgClient("ghibli", cls);
        if (s.includes("pixar")) return getStudioIconSvgClient("pixar", cls);
        if (s.includes("disney") || s.includes("minions") || s.includes("shrek")) return getStudioIconSvgClient("disney", cls);
        if (s.includes("timetravel") || s.includes("zeitreise")) return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2M3 12h2M19 12h2"/>', cls);
        if (s.includes("space") || s.includes("weltraum")) return wrapUiSvgClient('<circle cx="12" cy="12" r="5"/><path d="M2 12c2.5-4.5 17.5-4.5 20 0M12 2v2M12 20v2"/>', cls);
        if (s.includes("mindbend") || s.includes("mindfuck")) return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M12 8a4 4 0 1 1-4 4 2 2 0 1 1 2-2"/>', cls);
        if (s.includes("heist") || s.includes("raub")) return wrapUiSvgClient('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 12h.01M17 12h.01"/>', cls);
        if (s.includes("dystop") || s.includes("postapok")) return wrapUiSvgClient('<path d="M3 20h18M5 20V9l4-3v14M11 20V5l5 2v13M18 20v-7l2-1v8"/>', cls);
        if (s.includes("zombie") || s.includes("untot")) return wrapUiSvgClient('<circle cx="12" cy="10" r="6"/><path d="M9 16v3a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-3M9.5 10h.01M14.5 10h.01"/>', cls);
        if (s.includes("anime")) return wrapUiSvgClient('<path d="m12 3 2.2 5.4L20 9.2l-4.4 3.8 1.4 5.7L12 15.6 7 18.7l1.4-5.7L4 9.2l5.8-.8L12 3z"/>', cls);
        if (s.includes("mystery") || s.includes("whodunit") || s.includes("detektiv") || s.includes("knives")) return wrapUiSvgClient('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', cls);
        if (s.includes("truestory") || s.includes("biopic") || s.includes("wahre")) return wrapUiSvgClient('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>', cls);
        if (s.includes("disaster") || s.includes("katastroph")) return wrapUiSvgClient('<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>', cls);
        if (s.includes("deutsch")) return wrapUiSvgClient('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M3 14h18"/>', cls);
        if (s.includes("bond") || s.includes("007")) return wrapUiSvgClient('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>', cls);
        if (s.includes("toystory") || s.includes("madagascar")) return getStudioIconSvgClient("pixar", cls);
        if (s.includes("quietplace") || s.includes("unbreakable")) return getGenreIconSvgClient("thriller", cls);
        if (s.includes("lotr") || s.includes("ring") || s.includes("harry") || s.includes("wizarding") || s.includes("middleearth")) return getGenreIconSvgClient("fantasy", cls);
        return wrapUiSvgClient('<path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/>', cls);
      }

      function normalizeCompareString(str) {
        if (window.TelePortCatalog && typeof window.TelePortCatalog.searchLocalCatalog === "function" && typeof String.prototype.normalize === "function") {
          return String(str || "")
            .normalize("NFKD")
            .replace(/[\\u0300-\\u036f]/g, "")
            .toLowerCase()
            .replace(/ß/g, "ss")
            .replace(/&/g, " and ")
            .replace(/[^a-z0-9\\s]/g, " ")
            .replace(/\\s+/g, " ")
            .trim();
        }
        return String(str || "")
          .toLowerCase()
          .replace(/ä/g, "ae")
          .replace(/ö/g, "oe")
          .replace(/ü/g, "ue")
          .replace(/ß/g, "ss")
          .replace(/&/g, " and ")
          .replace(/[^a-z0-9\\s]/g, " ")
          .replace(/\\s+/g, " ")
          .trim();
      }
      window.normalizeCompareString = normalizeCompareString;

      function openExternalUrlSafe(url) {
        const cleanUrl = String(url || "").trim();
        if (!cleanUrl) return false;
        let parsed = null;
        try {
          parsed = new URL(cleanUrl);
        } catch (_urlErr) {
          return false;
        }
        if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
          return false;
        }
        const safeHref = parsed.href;
        if (window.TelePortNative && typeof window.TelePortNative.openExternalUrl === "function") {
          try { window.TelePortNative.openExternalUrl(safeHref); return true; } catch (_e) {}
        }
        try { window.open(safeHref, "_blank", "noopener,noreferrer"); return true; } catch (_e) {}
        return false;
      }
      window.openExternalUrlSafe = openExternalUrlSafe;

      function openInBot(startPayload) {
        const botName = (state && state.botUsername) ? state.botUsername : "";
        const cleanPayload = String(startPayload || "").trim();
        const url = botName
          ? ("https://t.me/" + botName + (cleanPayload ? ("?start=" + encodeURIComponent(cleanPayload)) : ""))
          : ("https://t.me/");
        if (isRealTelegramMiniAppClient() && tg && typeof tg.openTelegramLink === "function" && botName) {
          try { tg.openTelegramLink(url); return; } catch (e) {}
        }
        openExternalUrlSafe(url);
      }

      function openCurrentViewInBot() {
        const modalEl = document.getElementById("modalRoot");
        if (modalEl && modalEl.firstElementChild && state.activeDetails && state.activeDetails.id) {
          const tc = state.activeDetails.typeCode || state.type || "m";
          openInBot(tc + "_" + state.activeDetails.id);
          return;
        }
        if (state.currentView === "person" && state.currentPersonId) {
          openInBot("pcr_" + state.currentPersonId + "_1");
          return;
        }
        if (state.currentView === "collection" && state.currentCollectionId) {
          openInBot("bcol_" + state.currentCollectionId);
          return;
        }
        if (state.currentView === "universe" && state.currentUniverseId) {
          openInBot("buni_" + state.currentUniverseId);
          return;
        }
        if (state.currentView === "franchises") {
          openInBot(state.franchiseTab === "universes" ? "discover_universes" : "discover_collections");
          return;
        }
        if (state.currentView === "wishlist") {
          if (state.wlFolder && state.wlFolder !== "root") {
            openInBot("wlo_" + state.wlFolder);
          } else {
            openInBot("wishlist");
          }
          return;
        }
        if (state.currentView === "settings") {
          openInBot("settings");
          return;
        }
        if (state.currentView === "admin") {
          openInBot("admin");
          return;
        }
        if (state.isSearchMode && state.searchQuery) {
          openInBot("search_" + state.searchQuery.slice(0, 36));
          return;
        }
        openInBot(state.type === "s" ? "discover_series" : "discover_movies");
      }

      let shareActionInFlight = false;

      async function shareItemFromTma(typeCode, id) {
        if (shareActionInFlight) return;
        const d = state.activeDetails;
        const botName = state.botUsername || "";
        const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
        const inRealTg = isRealTelegramMiniAppClient();
        if (inRealTg && liveTg && typeof liveTg.shareMessage === "function" && state && state.isAuthenticated) {
          shareActionInFlight = true;
          setBusyState(true, "📤 Bereite 1-Klick-Empfehlung vor...");
          try {
            const prep = await apiFetchJson(API_BASE + "/prepare-share", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ typeCode, id })
            });
            if (prep && prep.ok && prep.preparedMessageId) {
              setBusyState(false);
              liveTg.shareMessage(prep.preparedMessageId, function(sent) {
                if (sent && typeof showHudToast === "function") {
                  showHudToast("✅ Empfehlung erfolgreich geteilt!");
                }
              });
              return;
            }
          } catch (_e) {
          } finally {
            shareActionInFlight = false;
            setBusyState(false);
          }
        }
        const inlineQuery = "share_" + typeCode + "_" + id;
        if (inRealTg && liveTg && typeof liveTg.switchInlineQuery === "function") {
          try { liveTg.switchInlineQuery(inlineQuery, ["users", "groups", "channels"]); return; } catch (e) {}
        }
        const shareTargetUrl = (d && d.shareData && d.shareData.targetTitleUrl)
          ? d.shareData.targetTitleUrl
          : (botName ? ("https://t.me/" + botName + "?start=" + typeCode + "_" + id) : window.location.href);
        const sharePlain = (d && d.shareData && d.shareData.plainShareText)
          ? d.shareData.plainShareText
          : ("🎬 " + (d?.title || "Empfehlung") + " – Im Film & Serien Bot öffnen!");
        const tgShareUrl = "https://t.me/share/url?url=" + encodeURIComponent(shareTargetUrl) + "&text=" + encodeURIComponent(sharePlain);
        if (inRealTg && liveTg && typeof liveTg.openTelegramLink === "function") {
          try { liveTg.openTelegramLink(tgShareUrl); return; } catch (e) {}
        }
        openExternalUrlSafe(tgShareUrl);
      }

      function shareItemToStoryFromTma(typeCode, id) {
        const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
        if (!liveTg || typeof liveTg.shareToStory !== "function") {
          showHudToast("ℹ️ Story-Teilen ist nur in der offiziellen Telegram-App verfügbar.");
          return;
        }
        const d = state.activeDetails || {};
        const posterUrl = resolvePosterUrlClient(d.poster_path, "w780", d.external_poster_url || "");
        if (!posterUrl) {
          showHudToast("⚠️ Kein Cover-Bild für die Story verfügbar.");
          return;
        }
        const title = String(d.title || "Empfehlung").trim();
        const year = d.releaseDate && d.releaseDate !== "Keine Angabe" ? String(d.releaseDate).split("-")[0] : "";
        const rating = d.vote_average ? ("⭐ " + (Math.round(Number(d.vote_average) * 10) / 10) + "/10") : "";
        const storyText = ("🎬 " + title + (year ? " (" + year + ")" : "") + (rating ? " · " + rating : "")).slice(0, 200);
        const botName = state.botUsername || "";
        const deepLink = (d.shareData && d.shareData.tmaDeepLink)
          || (botName ? ("https://t.me/" + botName + "?startapp=" + typeCode + "_" + id) : "");
        const storyOpts = { text: storyText };
        if (deepLink) {
          storyOpts.widget_link = { url: deepLink, name: "🎬 In TelePort öffnen" };
        }
        try {
          liveTg.shareToStory(posterUrl, storyOpts);
        } catch (_e) {
          showHudToast("⚠️ Story-Editor konnte nicht geöffnet werden.");
        }
      }

      async function sendSharePostToBotChat(typeCode, id) {
        if (shareActionInFlight) return;
        const isOfflineShare = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        if (isOfflineShare) {
          openInBot("sh_" + typeCode + "_" + id);
          return;
        }
        shareActionInFlight = true;
        setBusyState(true, "📤 Sende einheitlichen Teilen-Post in deinen Bot-Chat...");
        try {
          const r = await apiFetchJson(API_BASE + "/share-in-bot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ typeCode, id })
          });
          if (r && r.ok) {
            showHudToast("✅ Einheitlicher Teilen-Post in deinen Bot-Chat gesendet!");
          } else {
            openInBot("sh_" + typeCode + "_" + id);
          }
        } catch (e) {
          openInBot("sh_" + typeCode + "_" + id);
        } finally {
          shareActionInFlight = false;
          setBusyState(false);
        }
      }

      function shareCollectionOrUniverseFromTma(kind, id, titleText) {
        const botName = state.botUsername || "";
        const inRealTg = isRealTelegramMiniAppClient();
        const inlineQuery = kind === "col" ? ("share_col_" + id) : ("share_uni_" + id);
        if (inRealTg && tg && typeof tg.switchInlineQuery === "function") {
          try { tg.switchInlineQuery(inlineQuery, ["users", "groups", "channels"]); return; } catch (e) {}
        }
        const deepParam = kind === "col" ? ("bcol_" + id) : ("buni_" + id);
        const targetUrl = botName ? ("https://t.me/" + botName + "?start=" + deepParam) : window.location.href;
        const text = (kind === "col" ? "🍿 Filmreihe: " : "🌌 Filmuniversum: ") + (titleText || id) + "\\n👉 Im Film & Serien Bot öffnen: " + targetUrl;
        const shareUrl = "https://t.me/share/url?url=" + encodeURIComponent(targetUrl) + "&text=" + encodeURIComponent(text);
        if (inRealTg && tg && typeof tg.openTelegramLink === "function") {
          try { tg.openTelegramLink(shareUrl); return; } catch (e) {}
        }
        openExternalUrlSafe(shareUrl);
      }

      function shareCollectionOrUniverseFromBtn(btn) {
        if (!btn) return;
        const kind = btn.getAttribute("data-kind") || "col";
        const id = btn.getAttribute("data-id") || "";
        const title = btn.getAttribute("data-title") || "";
        shareCollectionOrUniverseFromTma(kind, id, title);
      }

      function updateSyncBadge() {
        const b = document.getElementById("syncBadge");
        const admBtn = document.getElementById("adminHeaderBtn");
        if (b) {
          b.style.color = "";
          b.style.borderColor = "";
          if (state && state.isAuthenticated && state.authUser) {
            const u = state.authUser;
            const label = u.customUsername || (u.tgUsername ? "@" + u.tgUsername : ("ID " + u.telegramId));
            b.classList.add("btn", "sidebar-account-btn", "is-auth");
            b.classList.remove("is-guest");
            const leftChildren = [tpUiIcoNodeClient("dot", "ui-ico-xs"), String(label)];
            const isVipBadge = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));
            if (isVipBadge) {
              leftChildren.push(" ", tpUiIcoNodeClient("star", "ui-ico-xs"), "VIP");
            }
            if (u.isAdmin) {
              leftChildren.push(" ", tpUiIcoNodeClient("crown", "ui-ico-xs"));
            }
            b.replaceChildren(
              tpElClient("span", { "class": "ui-inline" }, leftChildren),
              tpElClient("span", { "class": "sidebar-account-cta ui-inline" }, [tpUiIcoNodeClient("lock", "ui-ico-xs"), "Konto öffnen"])
            );
            if (admBtn) admBtn.style.display = u.isAdmin ? "inline-flex" : "none";
          } else {
            b.classList.add("btn", "sidebar-account-btn", "is-guest");
            b.classList.remove("is-auth");
            b.replaceChildren(
              tpElClient("span", { "class": "ui-inline" }, [tpUiIcoNodeClient("user", "ui-ico-xs"), "Gast • Login"]),
              tpElClient("span", { "class": "sidebar-account-cta ui-inline" }, [tpUiIcoNodeClient("lock", "ui-ico-xs"), "Konto öffnen"])
            );
            if (admBtn) admBtn.style.display = "none";
          }
        }
        if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
          renderFilterSidebarContent(false);
        }
        if (typeof window.onTelePortAuthChanged === "function") {
          try { window.onTelePortAuthChanged(); } catch (_e) {}
        }
        if (state && state.isAuthenticated && state.authUser && typeof refreshServerTgApiConfigStatusClient === "function") {
          const cfgSt = window._tpServerTgApiConfigState || {};
          if (!cfgSt.fetched || cfgSt.auth_required) {
            try { refreshServerTgApiConfigStatusClient(true); } catch (_e) {}
          }
        }
        if (typeof updateHeaderVipBadgeClient === "function") {
          try { updateHeaderVipBadgeClient(); } catch (_vb) {}
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
        if (typeof window.updateHeaderProfileBadgeDomClient === "function") {
          try { window.updateHeaderProfileBadgeDomClient(); } catch (_e) {}
        }
      }

      // =========================================================================
      // 0b. STATUS-AMPEL (SERVER / TELEGRAM / KATALOG-SCHLÜSSEL) & 1-KLICK CACHE-RELOAD
      // =========================================================================
      function hasLocalLiveAppKeyClient() {
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasLiveAppKey === "function" && window.TelePortKeyring.hasLiveAppKey()) {
              return true;
            }
            if (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" && window.TelePortKeyring.getAllLiveAppKeysMap().size > 0) {
              return true;
            }
          }
        } catch (_e) {}
        try {
          let ns = null;
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
            ns = window.TelePortCatalog.getNativeConnectionStatus();
          } else if (window.TelePortNative && typeof window.TelePortNative.getNativeAuthStatus === "function") {
            const raw = window.TelePortNative.getNativeAuthStatus();
            ns = typeof raw === "string" ? JSON.parse(raw) : raw;
          }
          if (ns && (ns.has_app_key || ns.has_k_cat || ns.has_k_app || ns.paired)) {
            return true;
          }
        } catch (_e) {}
        return false;
      }
      window.hasLocalLiveAppKeyClient = hasLocalLiveAppKeyClient;

      function getTeleportSystemStatusClient() {
        let nativeStatus = null;
        try {
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
            nativeStatus = window.TelePortCatalog.getNativeConnectionStatus();
          } else if (window.TelePortNative && typeof window.TelePortNative.getNativeAuthStatus === "function") {
            const raw = window.TelePortNative.getNativeAuthStatus();
            nativeStatus = typeof raw === "string" ? JSON.parse(raw) : raw;
          }
        } catch (_e) {}

        let catalogItemsCount = 0;
        let catalogMovieCount = 0;
        let catalogSeriesCount = 0;
        try {
          const allRawItems = (window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function")
            ? window.TelePortCatalog.getAllCatalogItems()
            : ((window.TelePortCatalog && typeof window.TelePortCatalog.getAllLocalCatalogItems === "function")
                ? window.TelePortCatalog.getAllLocalCatalogItems()
                : []);
          if (Array.isArray(allRawItems)) {
            for (let i = 0; i < allRawItems.length; i++) {
              const entry = allRawItems[i];
              if (!entry || entry.is_deleted) continue;
              catalogItemsCount++;
              const mType = String(entry.media_type || (entry.meta && entry.meta.media_type) || "").toLowerCase();
              const mId = String(entry.media_id || "");
              if (mType === "tv" || mType === "s" || mType === "series" || mId.startsWith("tv_") || mId.startsWith("s_")) {
                catalogSeriesCount++;
              } else {
                catalogMovieCount++;
              }
            }
          }
        } catch (_e) {}
        const nativeCatalogCount = Number(nativeStatus?.catalog_count || nativeStatus?.cached_catalog_count || 0);
        if (nativeCatalogCount > catalogItemsCount) {
          catalogItemsCount = nativeCatalogCount;
        }

        const isLocalZeroWorker = Boolean(
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
          window.TelePortCatalog.isLocalZeroWorkerEnvironment()
        );
        const browserOnline = typeof navigator !== "undefined" ? (navigator.onLine !== false) : true;
        const serverOnline = Boolean(browserOnline && !isLocalZeroWorker && window._tpLastWorkerOffline !== true);

        const isNativeApk = Boolean(window.TelePortNative);
        const hasKeyringSession = Boolean(
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.getSessionToken === "function" &&
          window.TelePortKeyring.getSessionToken()
        );
        const tdlibAuthorized = Boolean(nativeStatus && nativeStatus.tdlib_authorized);
        const tdlibNeedsApiCreds = Boolean(
          isNativeApk &&
          !tdlibAuthorized &&
          nativeStatus &&
          (nativeStatus.tdlib_state === "WaitingForApiCredentials" || nativeStatus.tg_api_source === "none")
        );
        const telegramConnected = isNativeApk
          ? tdlibAuthorized
          : Boolean(
              !isExplicitLogoutActiveClient() && (
                (state && state.isAuthenticated && state.authUser) ||
                tdlibAuthorized ||
                hasKeyringSession
              )
            );

        let webKeyMapSize = 0;
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function") {
            webKeyMapSize = Number(window.TelePortKeyring.getAllLiveAppKeysMap().size || 0);
          }
        } catch (_e) {}
        const nativeHasKey = Boolean(nativeStatus && (nativeStatus.has_app_key || nativeStatus.has_k_cat || nativeStatus.has_k_app || nativeStatus.paired));
        const hasLocalLiveAppKey = Boolean(nativeHasKey || webKeyMapSize > 0);
        const keyReady = hasLocalLiveAppKey;

        const loggedInAwaitingKey = Boolean(telegramConnected && !keyReady && !isNativeApk);

        const tgApiStatus = typeof getTgApiCredsStatusClient === "function"
          ? getTgApiCredsStatusClient()
          : { is_native: isNativeApk, fetched: false, source: "none", has_custom: false, server_configured: false, auth_required: false };
        const swEnvSupported = isNativeApk
          ? true
          : (typeof isTelePortServiceWorkerEnvironmentSupportedClient === "function"
              ? isTelePortServiceWorkerEnvironmentSupportedClient()
              : Boolean(typeof window !== "undefined" && window.isSecureContext && typeof navigator !== "undefined" && navigator.serviceWorker));
        const swControllerActive = isNativeApk
          ? true
          : Boolean(typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller);

        let playbackState = "warn";
        let playbackReason = "checking";
        if (isNativeApk) {
          if (tdlibNeedsApiCreds || (tgApiStatus && tgApiStatus.fetched && tgApiStatus.source === "none")) {
            playbackState = "warn";
            playbackReason = "needs_api_wizard";
          } else if (!tdlibAuthorized) {
            playbackState = "warn";
            playbackReason = "needs_tdlib_login";
          } else {
            playbackState = "ok";
            playbackReason = "ready";
          }
        } else if (!swEnvSupported) {
          playbackState = "err";
          playbackReason = "sw_unsupported";
        } else if (tgApiStatus && (tgApiStatus.source === "server" || tgApiStatus.source === "custom")) {
          if (!swControllerActive) {
            playbackState = "warn";
            playbackReason = "sw_activating";
          } else {
            playbackState = "ok";
            playbackReason = "ready";
          }
        } else if (tgApiStatus && tgApiStatus.fetched && tgApiStatus.source === "none") {
          playbackState = "warn";
          playbackReason = "needs_api_wizard";
        } else if (!telegramConnected) {
          playbackState = "warn";
          playbackReason = "needs_account";
        } else if (!serverOnline) {
          playbackState = "warn";
          playbackReason = "offline_api_optional";
        } else {
          playbackState = "warn";
          playbackReason = "checking";
        }

        const playbackReady = playbackState === "ok";

        return {
          serverOnline,
          telegramConnected,
          tdlibNeedsApiCreds,
          keyReady,
          loggedInAwaitingKey,
          catalogItemsCount,
          catalogMovieCount,
          catalogSeriesCount,
          playbackReady,
          playbackState,
          playbackReason,
          tgApiStatus,
          swEnvSupported,
          swControllerActive,
          isNativeApk,
          nativeStatus,
          hasAnyMissing: Boolean(!serverOnline || !telegramConnected || !keyReady)
        };
      }

      function isDeviceLoggedInWithoutFilmKeyClient() {
        try {
          const st = getTeleportSystemStatusClient();
          if (st.loggedInAwaitingKey) return true;
        } catch (_e) {}
        try {
          if (
            !window.TelePortNative &&
            window.TelePortKeyring &&
            typeof window.TelePortKeyring.isLoggedInWithoutFilmKey === "function" &&
            window.TelePortKeyring.isLoggedInWithoutFilmKey()
          ) {
            return true;
          }
        } catch (_e) {}
        return false;
      }
      window.isDeviceLoggedInWithoutFilmKeyClient = isDeviceLoggedInWithoutFilmKeyClient;

      // =========================================================================
      // 0c. LOKALER OFFLINE-QR-CODE-GENERATOR (ISO/IEC 18004, BYTE-MODE, ECC-L, V1-10)
      //     Erzeugt QR-Codes rein im Browser als SVG (0 Netzwerk-Requests, pair_psk bleibt lokal im #fragment).
      // =========================================================================
      const _TP_QR_VER_SPECS = [
        null,
        { size: 21, ecPerBlock: 7, blocks: [[1, 19]], align: [] },
        { size: 25, ecPerBlock: 10, blocks: [[1, 34]], align: [6, 18] },
        { size: 29, ecPerBlock: 15, blocks: [[1, 55]], align: [6, 22] },
        { size: 33, ecPerBlock: 20, blocks: [[1, 80]], align: [6, 26] },
        { size: 37, ecPerBlock: 26, blocks: [[1, 108]], align: [6, 30] },
        { size: 41, ecPerBlock: 18, blocks: [[2, 68]], align: [6, 34] },
        { size: 45, ecPerBlock: 20, blocks: [[2, 78]], align: [6, 22, 38] },
        { size: 49, ecPerBlock: 24, blocks: [[2, 97]], align: [6, 24, 42] },
        { size: 53, ecPerBlock: 30, blocks: [[2, 116]], align: [6, 26, 46] },
        { size: 57, ecPerBlock: 18, blocks: [[2, 68], [2, 69]], align: [6, 28, 50] }
      ];

      function buildLocalQrMatrixClient(text) {
        const bytes = typeof TextEncoder !== "undefined"
          ? Array.from(new TextEncoder().encode(String(text || "")))
          : Array.from(String(text || ""), (ch) => ch.charCodeAt(0) & 255);
        let ver = 0;
        let totalDataCodewords = 0;
        for (let v = 1; v < _TP_QR_VER_SPECS.length; v++) {
          const sp = _TP_QR_VER_SPECS[v];
          const dcw = sp.blocks.reduce((acc, b) => acc + b[0] * b[1], 0);
          const countBits = v >= 10 ? 16 : 8;
          const capBytes = Math.floor((dcw * 8 - 4 - countBits) / 8);
          if (bytes.length <= capBytes) {
            ver = v;
            totalDataCodewords = dcw;
            break;
          }
        }
        if (!ver) return null;
        const spec = _TP_QR_VER_SPECS[ver];
        const size = spec.size;

        // 1. Bitstream: Byte-Mode (0100) + length + payload + terminator + padding
        const bits = [];
        const pushBits = (val, len) => {
          for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
        };
        pushBits(4, 4);
        pushBits(bytes.length, ver >= 10 ? 16 : 8);
        for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
        const maxBits = totalDataCodewords * 8;
        const termLen = Math.min(4, maxBits - bits.length);
        for (let i = 0; i < termLen; i++) bits.push(0);
        while (bits.length % 8 !== 0) bits.push(0);
        const dataCw = [];
        for (let i = 0; i < bits.length; i += 8) {
          let b = 0;
          for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
          dataCw.push(b);
        }
        let padToggle = 0;
        while (dataCw.length < totalDataCodewords) {
          dataCw.push(padToggle === 0 ? 0xec : 0x11);
          padToggle ^= 1;
        }

        // 2. GF(256) Reed-Solomon Error Correction (primitive polynomial 0x11d)
        const gfExp = new Uint8Array(512);
        const gfLog = new Uint8Array(256);
        let xVal = 1;
        for (let i = 0; i < 255; i++) {
          gfExp[i] = xVal;
          gfLog[xVal] = i;
          xVal <<= 1;
          if (xVal & 256) xVal ^= 0x11d;
        }
        for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];
        const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);

        const ecCount = spec.ecPerBlock;
        let gen = [1];
        for (let i = 0; i < ecCount; i++) {
          const next = new Array(gen.length + 1).fill(0);
          const root = gfExp[i];
          for (let j = 0; j < gen.length; j++) {
            next[j] ^= gen[j];
            next[j + 1] ^= gfMul(gen[j], root);
          }
          gen = next;
        }
        const computeRsEc = (blockData) => {
          const rem = new Array(ecCount).fill(0);
          for (let i = 0; i < blockData.length; i++) {
            const factor = blockData[i] ^ rem.shift();
            rem.push(0);
            if (factor !== 0) {
              for (let j = 0; j < ecCount; j++) {
                rem[j] ^= gfMul(gen[j + 1], factor);
              }
            }
          }
          return rem;
        };

        // 3. Split blocks, compute EC, interleave
        const dataBlocks = [];
        const ecBlocks = [];
        let offset = 0;
        for (let g = 0; g < spec.blocks.length; g++) {
          const count = spec.blocks[g][0];
          const len = spec.blocks[g][1];
          for (let k = 0; k < count; k++) {
            const blk = dataCw.slice(offset, offset + len);
            offset += len;
            dataBlocks.push(blk);
            ecBlocks.push(computeRsEc(blk));
          }
        }
        const finalBytes = [];
        const maxDataLen = Math.max.apply(null, dataBlocks.map((b) => b.length));
        for (let i = 0; i < maxDataLen; i++) {
          for (let b = 0; b < dataBlocks.length; b++) {
            if (i < dataBlocks[b].length) finalBytes.push(dataBlocks[b][i]);
          }
        }
        for (let i = 0; i < ecCount; i++) {
          for (let b = 0; b < ecBlocks.length; b++) {
            finalBytes.push(ecBlocks[b][i]);
          }
        }

        // 4. Function patterns & reservation matrix
        const mods = Array.from({ length: size }, () => new Uint8Array(size));
        const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
        const setFunc = (r, c, dark) => {
          if (r < 0 || r >= size || c < 0 || c >= size) return;
          mods[r][c] = dark ? 1 : 0;
          isFunc[r][c] = 1;
        };
        const drawFinder = (r0, c0) => {
          for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
              const r = r0 + dr;
              const c = c0 + dc;
              if (r < 0 || r >= size || c < 0 || c >= size) continue;
              const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
              const isDark = inOuter && (
                dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
                (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
              );
              setFunc(r, c, isDark);
            }
          }
        };
        drawFinder(0, 0);
        drawFinder(0, size - 7);
        drawFinder(size - 7, 0);

        // Alignment patterns
        for (let i = 0; i < spec.align.length; i++) {
          for (let j = 0; j < spec.align.length; j++) {
            const ar = spec.align[i];
            const ac = spec.align[j];
            if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) continue;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
                setFunc(ar + dr, ac + dc, dark);
              }
            }
          }
        }

        // Timing patterns
        for (let i = 8; i < size - 8; i++) {
          if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
          if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
        }
        // Dark module
        setFunc(size - 8, 8, true);

        // Reserve format info cells
        for (let i = 0; i <= 8; i++) {
          if (i !== 6) {
            setFunc(8, i, false);
            setFunc(i, 8, false);
          }
        }
        for (let i = 0; i < 8; i++) {
          setFunc(8, size - 1 - i, false);
          setFunc(size - 1 - i, 8, false);
        }
        setFunc(size - 8, 8, true);

        // Version info (V >= 7): BCH(18,6) with generator 0x1f25
        if (ver >= 7) {
          let vRem = ver << 12;
          for (let i = 17; i >= 12; i--) {
            if ((vRem >>> i) & 1) vRem ^= 0x1f25 << (i - 12);
          }
          const vBits = (ver << 12) | vRem;
          for (let i = 0; i < 18; i++) {
            const bit = ((vBits >>> i) & 1) === 1;
            const a = Math.floor(i / 3);
            const b = size - 11 + (i % 3);
            setFunc(a, b, bit);
            setFunc(b, a, bit);
          }
        }

        // 5. Place data bits in zigzag columns
        let bitIdx = 0;
        const totalBits = finalBytes.length * 8;
        let upward = true;
        for (let right = size - 1; right >= 1; right -= 2) {
          if (right === 6) right = 5;
          for (let vert = 0; vert < size; vert++) {
            const r = upward ? (size - 1 - vert) : vert;
            for (let j = 0; j < 2; j++) {
              const c = right - j;
              if (isFunc[r][c]) continue;
              let dark = 0;
              if (bitIdx < totalBits) {
                dark = (finalBytes[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
              }
              mods[r][c] = dark;
              bitIdx++;
            }
          }
          upward = !upward;
        }

        // 6. Pick best mask (0..7) and write BCH(15,5) format bits for ECC-L (01)
        const maskCond = (m, r, c) => {
          if (m === 0) return (r + c) % 2 === 0;
          if (m === 1) return r % 2 === 0;
          if (m === 2) return c % 3 === 0;
          if (m === 3) return (r + c) % 3 === 0;
          if (m === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
          if (m === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
          if (m === 6) return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
          return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        };
        const applyFormatBits = (grid, maskId) => {
          const fmtData = (1 << 3) | maskId; // ECC-L = 01
          let fRem = fmtData << 10;
          for (let i = 14; i >= 10; i--) {
            if ((fRem >>> i) & 1) fRem ^= 0x537 << (i - 10);
          }
          const fmt = ((fmtData << 10) | fRem) ^ 0x5412;
          for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> (14 - i)) & 1;
          grid[8][7] = (fmt >>> 8) & 1;
          grid[8][8] = (fmt >>> 7) & 1;
          grid[7][8] = (fmt >>> 6) & 1;
          for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> (14 - i)) & 1;
          for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fmt >>> i) & 1;
          for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
          grid[size - 8][8] = 1;
        };
        const scoreGrid = (grid) => {
          let pen = 0;
          let darkCnt = 0;
          for (let r = 0; r < size; r++) {
            let runLen = 1;
            for (let c = 0; c < size; c++) {
              darkCnt += grid[r][c];
              if (c > 0) {
                if (grid[r][c] === grid[r][c - 1]) {
                  runLen++;
                } else {
                  if (runLen >= 5) pen += 3 + (runLen - 5);
                  runLen = 1;
                }
              }
              if (r < size - 1 && c < size - 1) {
                const v = grid[r][c];
                if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) pen += 3;
              }
            }
            if (runLen >= 5) pen += 3 + (runLen - 5);
          }
          for (let c = 0; c < size; c++) {
            let runLen = 1;
            for (let r = 1; r < size; r++) {
              if (grid[r][c] === grid[r - 1][c]) {
                runLen++;
              } else {
                if (runLen >= 5) pen += 3 + (runLen - 5);
                runLen = 1;
              }
            }
            if (runLen >= 5) pen += 3 + (runLen - 5);
          }
          const k = Math.floor(Math.abs(darkCnt * 20 - size * size * 10) / (size * size));
          return pen + k * 10;
        };

        let bestGrid = null;
        let bestScore = Infinity;
        for (let m = 0; m < 8; m++) {
          const cand = Array.from({ length: size }, (_, r) => {
            const row = new Uint8Array(size);
            for (let c = 0; c < size; c++) {
              row[c] = isFunc[r][c] ? mods[r][c] : (mods[r][c] ^ (maskCond(m, r, c) ? 1 : 0));
            }
            return row;
          });
          applyFormatBits(cand, m);
          const sc = scoreGrid(cand);
          if (sc < bestScore) {
            bestScore = sc;
            bestGrid = cand;
          }
        }
        return bestGrid;
      }

      function generateLocalQrSvgClient(text) {
        const grid = buildLocalQrMatrixClient(text);
        if (!grid) return "";
        const n = grid.length;
        const quiet = 4;
        const total = n + quiet * 2;
        const parts = [];
        for (let r = 0; r < n; r++) {
          let c = 0;
          while (c < n) {
            if (grid[r][c]) {
              const start = c;
              while (c < n && grid[r][c]) c++;
              parts.push("M" + (start + quiet) + " " + (r + quiet) + "h" + (c - start) + "v1h-" + (c - start) + "z");
            } else {
              c++;
            }
          }
        }
        return '<svg class="tp-onboard-qr-svg" viewBox="0 0 ' + total + ' ' + total + '" role="img" aria-label="Kopplungs-QR-Code (lokal erzeugt)">' +
          '<rect width="' + total + '" height="' + total + '" fill="#ffffff"/>' +
          '<path d="' + parts.join("") + '" fill="#0f172a"/>' +
        '</svg>';
      }
      window.generateLocalQrSvgClient = generateLocalQrSvgClient;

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
                window.location.replace(window.location.origin + "/");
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
            const res = await fetch("/api/tma/auth/tv-pair/approve", {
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
          return { kind: "welcome_link", label: "VIP-Einladungslink erkannt", requiresPassphrase: false };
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

      function handleK3OnboardingBackActionClient() {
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
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
        try {
          const res = await kr.redeemPendingMagicLink({ allowTofuReplace: Boolean(allowTofuReplace) });
          if (res && res.ok) {
            _tpK3OnboardingState.tofuCompare = null;
            _tpK3OnboardingState.feedback = res.message || "Dein VIP-Kino ist startklar!";
            _tpK3OnboardingState.feedbackKind = "ok";
            showHudToast(
              res.alreadyActive
                ? "✓ Dein VIP-Zugang ist auf diesem Gerät bereits aktiv."
                : "★ VIP-Zugang aktiviert — Katalog startet im Turbo-Modus!"
            );
            void triggerK3CatalogTurboSyncAfterUnlockClient();
          } else {
            _tpK3OnboardingState.feedback = (res && res.message) || "Aktivierung fehlgeschlagen.";
            _tpK3OnboardingState.feedbackKind = "err";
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
              showHudToast("⏳ " + _tpK3OnboardingState.feedback);
            }
          } else if (res && res.requiresPassphrase) {
            _tpK3OnboardingState.needsPassphrase = true;
            _tpK3OnboardingState.stepStatus = "";
            _tpK3OnboardingState.feedback = res.message || "Bitte gib dein Backup-Passwort ein.";
            _tpK3OnboardingState.feedbackKind = "";
          } else {
            _tpK3OnboardingState.stepStatus = "";
            _tpK3OnboardingState.feedback = (res && res.message) || "Schlüssel konnte nicht aktiviert werden.";
            _tpK3OnboardingState.feedbackKind = "err";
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
        const pendingMagic = typeof kr.getPendingMagicLink === "function" ? kr.getPendingMagicLink() : null;
        const hasKeyReady = Boolean(st && st.keyReady);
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
          return backdrop;
        };

        // 1. Magic-Link / Clubkarte Willkommenskarte (zentriertes Obsidian-Glas-Sheet, verschiebt niemals den Hero-Slider!)
        if (pendingMagic) {
          const inAppInfo = typeof kr.detectInAppBrowser === "function"
            ? kr.detectInAppBrowser()
            : { isDisposableInApp: false, appName: "", guideText: "" };

          const magicHeader = tpElClient("div", { "class": "tp-k3-header-bar" }, [
            tpElClient("div", { "class": "tp-k3-brand-lockup" }, [
              tpElClient("div", { "class": "tp-k3-crest is-vip", "aria-hidden": "true" }, [
                buildK3IconSvgClient("vault", 20)
              ]),
              tpElClient("div", { "class": "tp-k3-title-block" }, [
                tpElClient("div", { "class": "tp-k3-kicker-line" }, [
                  tpElClient("span", { "class": "tp-k3-welcome-badge" }, ["★ VIP"]),
                  tpElClient("span", { "class": "tp-k3-kicker-accent is-vip" }, ["Persönliche Einladung"])
                ]),
                tpElClient("h2", { "class": "tp-k3-title" }, ["Du wurdest als ★ VIP zu TelePort eingeladen"])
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
            cardChildren.push(
              tpElClient("p", { "class": "tp-k3-subtitle" }, [
                "Tippe unten auf den Button, um dein privates VIP-Kino direkt auf diesem Gerät zu aktivieren."
              ])
            );
            const tofuNode = buildK3TofuCompareNodeClient();
            if (tofuNode) {
              cardChildren.push(tofuNode);
            } else {
              const startBtn = tpElClient("button", {
                "type": "button",
                "id": "tpK3MagicStartBtn",
                "class": "tp-k3-primary-btn is-full"
              }, [_tpK3OnboardingState.busy ? "Aktiviere dein VIP-Kino…" : "Mein VIP-Kino jetzt starten"]);
              startBtn.disabled = Boolean(_tpK3OnboardingState.busy);
              startBtn.addEventListener("click", () => {
                void runK3MagicLinkStartClient(false);
              });
              cardChildren.push(startBtn);
            }
            if (_tpK3OnboardingState.feedback) {
              cardChildren.push(
                tpElClient("div", {
                  "class": "tp-k3-feedback " + (_tpK3OnboardingState.feedbackKind === "ok" ? "is-ok" : "is-err"),
                  "role": "status"
                }, [_tpK3OnboardingState.feedback])
              );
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
                ? (document.getElementById("tpK3OpenLivePairBtn") || document.getElementById("tpK3CloseSheetBtn"))
                : (document.getElementById("tpK3AccessCodeInput") || document.getElementById("tpK3CodeSubmitBtn"));
              if (firstTarget) {
                if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                  jumpSpatialFocus(firstTarget, false);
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
          if (_tpK3OnboardingState.liveTicket || _tpK3OnboardingState.tofuCompare) {
            handleK3OnboardingBackActionClient();
          }
          scrubK3OnboardingSecretsClient();
          _tpK3OnboardingState.expanded = false;
          _tpK3OnboardingState.feedback = "";
          _tpK3OnboardingState.feedbackKind = "";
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


