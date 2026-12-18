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
            document.getElementById("tpEmergencyVaultConfigOverlay") ||
            document.getElementById("tpLocalTmdbFallbackOverlay") ||
            document.getElementById("tpMtprotoLoginModalOverlay") ||
            document.getElementById("tpBotNotStartedModal") ||
            document.getElementById("tpVaultOpenBrowserModal") ||
            document.getElementById("tpWebCodecHintOverlay") ||
            document.getElementById("tpWebStreamPlayerOverlay") ||
            document.getElementById("tpV1KeyringModalOverlay")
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

            if (data.type === "TP_GET_STREAM_META" || data.type === "TP_REHYDRATE_STREAM") {
              const streamId = String(data.streamId || "").trim();
              const source = _tpActiveStreamsMap.get(streamId) || null;
              if (source && replyPort) {
                replyPort.postMessage({ ok: true, streamId: streamId, source: source });
              } else if (!window.TelePortVault && replyPort) {
                replyPort.postMessage({ ok: false, error: "STREAM_NOT_FOUND" });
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
              const downloader = (window.TelePortStreamBridge && typeof window.TelePortStreamBridge.chunkDownloader === "function")
                ? window.TelePortStreamBridge.chunkDownloader
                : (window.TelePortMTProto && typeof window.TelePortMTProto.fetchChunkRange === "function"
                  ? window.TelePortMTProto.fetchChunkRange.bind(window.TelePortMTProto)
                  : null);

              if (!downloader) {
                // Wenn TelePortVault (tma-vault.ts) aktiv ist, bedient dessen eigener SW-Listener den replyPort exklusiv.
                if (window.TelePortVault) return;
                replyPort.postMessage({ ok: false, error: "MTPROTO_DOWNLOADER_UNAVAILABLE" });
                return;
              }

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
              }).catch(function(err) {
                _tpInFlightChunkAborts.delete(reqId);
                const isAborted = Boolean((abortCtrl && abortCtrl.signal.aborted) || (err && err.name === "AbortError"));
                replyPort.postMessage({
                  ok: false,
                  aborted: isAborted,
                  error: String((err && err.message) || err || "CHUNK_FETCH_ERROR")
                });
              });
            }
          });

          const registerSwEarlyClient = function() {
            if (window.TelePortNative) {
              navigator.serviceWorker.getRegistrations().then(function(r) {
                r.forEach(function(x) { x.unregister(); });
              }).catch(function() {});
              return;
            }
            if (window.isSecureContext) {
              navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function() {});
            }
          };
          registerSwEarlyClient();
          window.addEventListener("load", registerSwEarlyClient);
        }
      }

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
      let rawInitData = extractClientTelegramInitData();
      let rawLaunchToken = extractClientTelegramLaunchToken();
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
            if (u.isVip) {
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
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
      }

      // =========================================================================
      // 0b. STATUS-AMPEL (SERVER / TELEGRAM / KATALOG-SCHLÜSSEL) & 1-KLICK CACHE-RELOAD
      // =========================================================================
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
              (state && state.isAuthenticated && state.authUser) ||
              tdlibAuthorized ||
              hasKeyringSession
            );

        let webKeyMapSize = 0;
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function") {
            webKeyMapSize = Number(window.TelePortKeyring.getAllLiveAppKeysMap().size || 0);
          }
        } catch (_e) {}
        const nativeHasKey = Boolean(nativeStatus && (nativeStatus.has_app_key || nativeStatus.has_k_cat || nativeStatus.has_k_app || nativeStatus.paired));
        const keyReady = Boolean(nativeHasKey || webKeyMapSize > 0 || catalogItemsCount > 0);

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
      // 0d. RUHIGE 1-2-3-STARTKARTE FUER NEUE, ANGEMELDETE GERAETE OHNE SCHLUESSEL
      // =========================================================================
      const _tpDeviceOnboardingState = {
        activeOption: "none",
        pairingState: null,
        pairingBusy: false,
        pairingError: "",
        importOpen: false,
        importBusy: false,
        importMsg: "",
        importKind: "",
        waitAutoEnabled: true,
        waitChecking: false,
        waitLastCheckedAt: 0,
        waitMsg: "",
        waitTimer: null
      };

      function stopDeviceOnboardingTimersClient() {
        if (_tpDeviceOnboardingState.waitTimer) {
          clearInterval(_tpDeviceOnboardingState.waitTimer);
          _tpDeviceOnboardingState.waitTimer = null;
        }
        if (window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          try { window.TelePortKeyring.stopNewDevicePairingPoll(); } catch (_e) {}
        }
      }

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

      function syncDeviceOnboardingAutoCheckClient() {
        const awaiting = isDeviceLoggedInWithoutFilmKeyClient();
        const pairingActive = Boolean(
          _tpDeviceOnboardingState.pairingBusy ||
          (_tpDeviceOnboardingState.pairingState &&
            (_tpDeviceOnboardingState.pairingState.status === "pending" || _tpDeviceOnboardingState.pairingState.status === "sas_ready"))
        );
        const shouldPollWait = Boolean(
          awaiting &&
          _tpDeviceOnboardingState.waitAutoEnabled &&
          !window._tpStatusBannerDismissed &&
          !pairingActive &&
          !(state && state.currentView === "settings")
        );
        if (shouldPollWait && !_tpDeviceOnboardingState.waitTimer) {
          _tpDeviceOnboardingState.waitTimer = setInterval(() => {
            if (typeof document !== "undefined" && document.hidden) return;
            if (!isDeviceLoggedInWithoutFilmKeyClient()) {
              stopDeviceOnboardingTimersClient();
              return;
            }
            checkDeviceOnboardingAdminGrantClient({ silent: true }).catch(() => {});
          }, 15000);
        } else if (!shouldPollWait && _tpDeviceOnboardingState.waitTimer) {
          clearInterval(_tpDeviceOnboardingState.waitTimer);
          _tpDeviceOnboardingState.waitTimer = null;
        }
      }

      async function startDeviceOnboardingPairingClient() {
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.startNewDevicePairing !== "function") {
          _tpDeviceOnboardingState.pairingError = "Geräte-Kopplung ist in diesem Browser-Modus gerade nicht verfügbar.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        if (_tpDeviceOnboardingState.pairingBusy) return;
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
              _tpDeviceOnboardingState.pairingError = "";
              showHudToast("✅ Gerät erfolgreich verbunden! Deine Filme werden jetzt automatisch geladen…");
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                window.TelePortCatalog.syncCatalogDelta({ forceFull: true }).then(() => {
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
        refreshTeleportStatusAmpelBannerClient();
      }
      window.toggleDeviceOnboardingImportClient = toggleDeviceOnboardingImportClient;

      async function submitDeviceOnboardingManualKeyClient(ev, directRawValue) {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        if (_tpDeviceOnboardingState.importBusy) return;
        const keyInp = document.getElementById("tpOnboardManualKeyInp");
        const verInp = document.getElementById("tpOnboardManualKeyVerInp");
        const rawKey = String(directRawValue !== undefined ? directRawValue : (keyInp?.value || "")).trim();
        const verRaw = String(verInp?.value || "1").trim();
        if (keyInp) keyInp.value = "";
        if (!rawKey) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Bitte gib deinen Einladungs-Code (TPKEY1:…) oder 256-Bit Film-Schlüssel ein.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const isTpKeyInvite = rawKey.startsWith("TPKEY1:") || rawKey.includes("tp_invite=");
        if (isTpKeyInvite) {
          if (!window.TelePortKeyring || typeof window.TelePortKeyring.importInviteBundleTpKey1 !== "function") {
            _tpDeviceOnboardingState.importKind = "err";
            _tpDeviceOnboardingState.importMsg = "Einladungs-Schlüssel-Import ist in diesem Browser-Modus gerade nicht verfügbar.";
            refreshTeleportStatusAmpelBannerClient();
            return;
          }
          _tpDeviceOnboardingState.importBusy = true;
          _tpDeviceOnboardingState.importKind = "info";
          _tpDeviceOnboardingState.importMsg = "Prüfe Einladungs-Schlüssel (TPKEY1) & verifiziere Gerät kryptografisch…";
          refreshTeleportStatusAmpelBannerClient();
          try {
            const invRes = await window.TelePortKeyring.importInviteBundleTpKey1(rawKey, { autoBootstrap: true });
            _tpDeviceOnboardingState.importBusy = false;
            _tpDeviceOnboardingState.importKind = "ok";
            _tpDeviceOnboardingState.importMsg = invRes.message || "Einladungs-Schlüssel gespeichert.";
            if (invRes.hasLiveAppKey) {
              stopDeviceOnboardingTimersClient();
              _tpDeviceOnboardingState.importOpen = false;
              showHudToast("✅ Einladungs-Schlüssel aktiv & Mediathek entschlüsselt!");
            } else {
              _tpDeviceOnboardingState.waitAutoEnabled = true;
              _tpDeviceOnboardingState.waitMsg = "Gerät verifiziert (reg_mac) – warte auf „Schlüssel verteilen“ im Setup Studio…";
              syncDeviceOnboardingAutoCheckClient();
              showHudToast("✅ Einladungs-Schlüssel gespeichert & Gerät verifiziert!");
            }
            if (typeof window.syncTvReceiverLifecycleClient === "function") {
              try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
            }
            refreshTeleportStatusAmpelBannerClient();
          } catch (err) {
            _tpDeviceOnboardingState.importBusy = false;
            _tpDeviceOnboardingState.importKind = "err";
            _tpDeviceOnboardingState.importMsg = String(err?.message || "Ungültiger Einladungs-Code (TPKEY1).");
            refreshTeleportStatusAmpelBannerClient();
          }
          return;
        }
        if (!/^[1-9]\\d{0,5}$/.test(verRaw)) {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Ungültige Key-Version (bitte eine ganze Zahl ab 1 angeben).";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        const keyVersion = Number(verRaw);
        if (!window.TelePortKeyring || typeof window.TelePortKeyring.importManualLiveAppKey !== "function") {
          _tpDeviceOnboardingState.importKind = "err";
          _tpDeviceOnboardingState.importMsg = "Lokaler Schlüssel-Import ist in diesem Browser-Modus gerade nicht verfügbar.";
          refreshTeleportStatusAmpelBannerClient();
          return;
        }
        _tpDeviceOnboardingState.importBusy = true;
        _tpDeviceOnboardingState.importKind = "info";
        _tpDeviceOnboardingState.importMsg = "Speichere Film-Schlüssel lokal und starte automatische Katalog-Entschlüsselung…";
        refreshTeleportStatusAmpelBannerClient();
        try {
          await window.TelePortKeyring.importManualLiveAppKey(rawKey, keyVersion);
          stopDeviceOnboardingTimersClient();
          _tpDeviceOnboardingState.importBusy = false;
          _tpDeviceOnboardingState.importOpen = false;
          _tpDeviceOnboardingState.importKind = "ok";
          _tpDeviceOnboardingState.importMsg = "Film-Schlüssel lokal gespeichert – Katalog wird jetzt automatisch entschlüsselt…";
          showHudToast("✅ Film-Schlüssel lokal gespeichert! Deine Mediathek wird automatisch geladen…");
          if (typeof window.syncTvReceiverLifecycleClient === "function") {
            try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
          }
          refreshTeleportStatusAmpelBannerClient();
        } catch (err) {
          _tpDeviceOnboardingState.importBusy = false;
          _tpDeviceOnboardingState.importKind = "err";
          const rawMsg = String(err?.message || "");
          _tpDeviceOnboardingState.importMsg = rawMsg && !/[A-Z0-9_]{6,}/.test(rawMsg)
            ? rawMsg
            : "Der eingegebene Schlüssel konnte nicht gelesen werden. Bitte prüfe, ob der TPKEY1-Code oder die 43 Base64URL-/64 Hex-Zeichen vollständig kopiert wurden.";
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.submitDeviceOnboardingManualKeyClient = submitDeviceOnboardingManualKeyClient;

      function scanDeviceOnboardingInviteQrClient() {
        const tgApp = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
        if (tgApp && typeof tgApp.showScanQrPopup === "function") {
          tgApp.showScanQrPopup({ text: "Scanne den Einladungs-QR-Code (TPKEY1) vom Admin" }, (scannedText) => {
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
          refreshTeleportStatusAmpelBannerClient();
          showHudToast("ℹ️ Kamera-QR-Scanner nur in der Telegram Mobile App – bitte TPKEY1-Code oder Link einfügen.");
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
          _tpDeviceOnboardingState.waitMsg = "Prüfe, ob bereits ein Film-Schlüssel für dieses Gerät bereitliegt…";
          refreshTeleportStatusAmpelBannerClient();
        }
        try {
          const ok = await window.TelePortKeyring.refreshSelfEnvelopes();
          _tpDeviceOnboardingState.waitLastCheckedAt = Date.now();
          const hasKeyNow = Boolean(
            typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" &&
            window.TelePortKeyring.getAllLiveAppKeysMap().size > 0
          );
          if (hasKeyNow) {
            stopDeviceOnboardingTimersClient();
            _tpDeviceOnboardingState.waitChecking = false;
            _tpDeviceOnboardingState.waitMsg = "Film-Schlüssel empfangen! Deine Filme werden jetzt automatisch geladen…";
            showHudToast("✅ Film-Schlüssel durch Administrator freigegeben! Mediathek wird automatisch geladen…");
            if (typeof window.syncTvReceiverLifecycleClient === "function") {
              try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
            }
            refreshTeleportStatusAmpelBannerClient();
            return true;
          }
          const devReg = typeof window.TelePortKeyring.isDeviceRegisteredOnServer === "function"
            ? window.TelePortKeyring.isDeviceRegisteredOnServer()
            : null;
          if (!ok) {
            _tpDeviceOnboardingState.waitMsg = "Prüfung gerade pausiert (Server kurz nicht erreichbar) – wir versuchen es automatisch erneut.";
          } else if (devReg === false) {
            _tpDeviceOnboardingState.waitMsg = "Noch kein Schlüssel hinterlegt. Hinweis: Falls dieses neue Gerät noch nicht im Setup Studio erscheint, verbinde es einmalig über Option 1 (Hauptgerät) oder importiere den Schlüssel direkt über Option 2.";
          } else {
            _tpDeviceOnboardingState.waitMsg = "Noch kein Schlüssel verteilt – wir prüfen automatisch weiter, sobald im Setup Studio „Schlüssel verteilen“ geklickt wird.";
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
          refreshTeleportStatusAmpelBannerClient();
        }
      }
      window.checkDeviceOnboardingAdminGrantClient = checkDeviceOnboardingAdminGrantClient;

      function toggleDeviceOnboardingAutoWaitClient() {
        _tpDeviceOnboardingState.waitAutoEnabled = !_tpDeviceOnboardingState.waitAutoEnabled;
        syncDeviceOnboardingAutoCheckClient();
        refreshTeleportStatusAmpelBannerClient();
      }
      window.toggleDeviceOnboardingAutoWaitClient = toggleDeviceOnboardingAutoWaitClient;

      function renderDeviceKeyOnboardingCardHtmlClient(st) {
        const ob = _tpDeviceOnboardingState;
        const devLabel = formatShortOnboardingDeviceLabelClient();
        const userLabel = state && state.authUser
          ? (state.authUser.tgUsername ? ("@" + state.authUser.tgUsername) : (state.authUser.firstName || "Angemeldet"))
          : "Angemeldet";
        const pairSt = ob.pairingState;
        const pairActive = Boolean(pairSt && (pairSt.status === "pending" || pairSt.status === "sas_ready"));
        const qrSvg = pairSt && pairSt.qr_url && pairActive ? generateLocalQrSvgClient(pairSt.qr_url) : "";
        const lastCheckLabel = ob.waitLastCheckedAt
          ? ("Zuletzt geprüft: " + new Date(ob.waitLastCheckedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" }))
          : "Automatische Prüfung bereit";

        let pairPanelHtml = "";
        if (ob.pairingBusy) {
          pairPanelHtml = '<div class="tp-onboard-panel"><div class="tp-onboard-status-note">Erzeuge sicheren Verbindungscode und QR-Code direkt in deinem Browser…</div></div>';
        } else if (pairSt && pairActive) {
          const sasHtml = pairSt.status === "sas_ready" && pairSt.sas_code
            ? ('<div class="tp-onboard-sas-box"><div>Prüfcode vergleichen und auf deinem Hauptgerät bestätigen:</div><div class="tp-onboard-sas-code">' + esc(pairSt.sas_code) + '</div></div>')
            : '<div class="tp-onboard-status-note">Warte auf Bestätigung durch dein Hauptgerät… Sobald du dort bestätigst, erscheinen deine Filme automatisch.</div>';
          pairPanelHtml = '<div class="tp-onboard-panel">' +
            '<div class="tp-onboard-qr-wrap">' +
              (qrSvg ? ('<div class="tp-onboard-qr-box">' + qrSvg + '</div>') : '') +
              '<div class="tp-onboard-code-box">' +
                '<div class="tp-onboard-step-tag">8-stelliger Kopplungscode</div>' +
                '<div class="tp-onboard-pair-code">' + esc(formatPairingCodeReadableClient(pairSt.pairing_code)) + '</div>' +
                '<div class="tp-onboard-actions">' +
                  '<button type="button" class="btn ui-inline" style="padding:5px 9px;font-size:11.5px" onclick="copyDeviceOnboardingPairLinkClient()">Link kopieren</button>' +
                  '<button type="button" class="btn ui-inline" style="padding:5px 9px;font-size:11.5px" onclick="stopDeviceOnboardingPairingClient()">Abbrechen</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            sasHtml +
          '</div>';
        } else if (pairSt && pairSt.status === "expired") {
          pairPanelHtml = '<div class="tp-onboard-panel">' +
            '<div class="tp-onboard-status-note is-err">Der Verbindungscode ist nach 2 Minuten abgelaufen. Erzeuge einfach einen neuen Code.</div>' +
          '</div>';
        } else if (ob.pairingError) {
          pairPanelHtml = '<div class="tp-onboard-panel"><div class="tp-onboard-status-note is-err">' + esc(ob.pairingError) + '</div></div>';
        }

        const hasTgQrScanner = Boolean(window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.showScanQrPopup === "function");
        const importPanelHtml = ob.importOpen
          ? ('<form class="tp-onboard-panel" onsubmit="submitDeviceOnboardingManualKeyClient(event)">' +
              '<div class="tp-onboard-input-row">' +
                '<input id="tpOnboardManualKeyInp" class="tp-onboard-input" type="password" autocomplete="off" spellcheck="false" placeholder="TPKEY1:… Einladungs-Code/Link oder 256-Bit Film-Schlüssel" aria-label="Einladungs-Code oder Film-Schlüssel" />' +
                '<input id="tpOnboardManualKeyVerInp" class="tp-onboard-input" style="width:62px;flex-shrink:0;text-align:center" type="number" min="1" step="1" value="1" title="Schlüssel-Version (nur für rohen Film-Schlüssel)" aria-label="Schlüssel-Version" />' +
              '</div>' +
              '<div class="tp-onboard-actions">' +
                '<button type="submit" class="btn green ui-inline" style="padding:6px 11px;font-size:12px"' + (ob.importBusy ? ' disabled' : '') + '>' + (ob.importBusy ? 'Speichere…' : 'Code prüfen &amp; speichern') + '</button>' +
                (hasTgQrScanner ? '<button type="button" class="btn blue ui-inline" style="padding:6px 10px;font-size:12px" onclick="scanDeviceOnboardingInviteQrClient()">QR scannen</button>' : '') +
                '<button type="button" class="btn ui-inline" style="padding:6px 10px;font-size:12px" onclick="toggleDeviceOnboardingImportClient()">Schließen</button>' +
              '</div>' +
              (ob.importMsg ? ('<div class="tp-onboard-status-note ' + (ob.importKind === 'ok' ? 'is-ok' : (ob.importKind === 'err' ? 'is-err' : '')) + '">' + esc(ob.importMsg) + '</div>') : '') +
            '</form>')
          : (ob.importMsg ? ('<div class="tp-onboard-status-note ' + (ob.importKind === 'ok' ? 'is-ok' : (ob.importKind === 'err' ? 'is-err' : '')) + '">' + esc(ob.importMsg) + '</div>') : '');

        return '<section class="tp-device-onboarding-card" id="tpDeviceKeyOnboardingCard" role="region" aria-label="Film-Schlüssel für dieses Gerät einrichten">' +
          '<div class="tp-onboard-head">' +
            '<div class="tp-onboard-head-copy">' +
              '<div class="tp-onboard-kicker">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Angemeldet als ' + esc(userLabel) + ' · Nur noch 1 Schritt</span></div>' +
              '<h2 class="tp-onboard-title">Diesem Gerät fehlt noch dein Film-Schlüssel</h2>' +
              '<p class="tp-onboard-subtitle">Dein Konto ist verbunden, aber aus Datenschutzgründen kennt der Server deinen Film-Schlüssel nicht. Wähle einen der drei Wege, damit deine Mediathek sofort erscheint:</p>' +
            '</div>' +
            '<div class="tp-onboard-meta">' +
              '<span class="tp-onboard-device-tag" title="Lokale Geräte-Kennung">' + esc(devLabel) + '</span>' +
              '<button type="button" class="btn ui-inline" style="padding:5px 9px;font-size:11.5px" onclick="loadSettingsView()">' + uiIcoClient("settings", "ui-ico-xs") + '<span>Status</span></button>' +
              '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTeleportStatusBannerClient()" title="Startkarte vorübergehend ausblenden" aria-label="Startkarte ausblenden"><svg class="tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
            '</div>' +
          '</div>' +
          '<div class="tp-onboard-steps">' +
            '<div class="tp-onboard-step is-primary' + (pairActive ? ' is-active' : '') + '">' +
              '<div>' +
                '<div class="tp-onboard-step-head">' +
                  '<span class="tp-onboard-step-num">1</span>' +
                  '<div>' +
                    '<div class="tp-onboard-step-title">Mit deinem Hauptgerät verbinden</div>' +
                    '<div class="tp-onboard-step-tag">Normaler Weg · Empfohlen</div>' +
                  '</div>' +
                '</div>' +
                '<div class="tp-onboard-step-desc" style="margin-top:7px">Zeigt einen lokal erzeugten QR-Code und einen 8-stelligen Code. Bestätige ihn auf deinem bereits eingerichteten Handy – danach laden alle Filme automatisch.</div>' +
                pairPanelHtml +
              '</div>' +
              (!pairActive ? (
                '<div class="tp-onboard-actions">' +
                  '<button type="button" class="btn blue ui-inline" style="padding:7px 12px;font-size:12px" onclick="startDeviceOnboardingPairingClient()"' + (ob.pairingBusy ? ' disabled' : '') + '>' + uiIcoClient("tv", "ui-ico-xs") + '<span>' + (pairSt && pairSt.status === 'expired' ? 'Neuen Code erzeugen' : 'QR-Code &amp; Code anzeigen') + '</span></button>' +
                '</div>'
              ) : '') +
            '</div>' +
            '<div class="tp-onboard-step' + (ob.importOpen ? ' is-active' : '') + '">' +
              '<div>' +
                '<div class="tp-onboard-step-head">' +
                  '<span class="tp-onboard-step-num">2</span>' +
                  '<div>' +
                    '<div class="tp-onboard-step-title">Schlüssel direkt lokal importieren (TPKEY1 / Film-Schlüssel)</div>' +
                    '<div class="tp-onboard-step-tag">Ersteinrichtung · QR / Code</div>' +
                  '</div>' +
                '</div>' +
                '<div class="tp-onboard-step-desc" style="margin-top:7px">Füge den vom Admin erhaltenen <b>TPKEY1-Code</b> (oder QR-Code) ein, um dieses Gerät quantensicher zu verifizieren – oder importiere direkt einen 256-Bit Film-Schlüssel.</div>' +
                importPanelHtml +
              '</div>' +
              (!ob.importOpen ? (
                '<div class="tp-onboard-actions">' +
                  '<button type="button" class="btn amber ui-inline" style="padding:7px 12px;font-size:12px" onclick="toggleDeviceOnboardingImportClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Code / Schlüssel eingeben</span></button>' +
                  (hasTgQrScanner ? '<button type="button" class="btn blue ui-inline" style="padding:7px 11px;font-size:12px" onclick="scanDeviceOnboardingInviteQrClient()"><span>QR scannen</span></button>' : '') +
                '</div>'
              ) : '') +
            '</div>' +
            '<div class="tp-onboard-step">' +
              '<div>' +
                '<div class="tp-onboard-step-head">' +
                  '<span class="tp-onboard-step-num">3</span>' +
                  '<div>' +
                    '<div class="tp-onboard-step-title">Auf Admin-Freigabe warten</div>' +
                    '<div class="tp-onboard-step-tag">' + (ob.waitAutoEnabled ? 'Automatische Prüfung aktiv' : 'Automatische Prüfung pausiert') + '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="tp-onboard-step-desc" style="margin-top:7px">Sobald der Administrator im Setup Studio auf „Schlüssel verteilen“ geklickt hat, lädt dieses Gerät den Katalog automatisch ohne manuelles Neuladen.</div>' +
                '<div class="tp-onboard-panel">' +
                  '<div class="tp-onboard-status-note">' + esc(ob.waitMsg || lastCheckLabel) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="tp-onboard-actions">' +
                '<button type="button" class="btn green ui-inline" style="padding:7px 12px;font-size:12px" onclick="checkDeviceOnboardingAdminGrantClient({silent:false})"' + (ob.waitChecking ? ' disabled' : '') + '>' + uiIcoClient("sync", "ui-ico-xs") + '<span>' + (ob.waitChecking ? 'Prüfe…' : 'Jetzt prüfen') + '</span></button>' +
                '<button type="button" class="btn ui-inline" style="padding:7px 10px;font-size:11.5px" onclick="toggleDeviceOnboardingAutoWaitClient()">' + (ob.waitAutoEnabled ? 'Auto-Prüfung pausieren' : 'Auto-Prüfung starten') + '</button>' +
              '</div>' +
            '</div>' +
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
            window.openTeleportV1KeyringModalClient("devices");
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

      function renderTeleportCatalogSyncProgressHtmlClient(progress) {
        if (!progress || !progress.active) return "";
        const loadedCount = Math.max(0, Number(progress.loadedCount || 0));
        const headRev = Math.max(0, Number(progress.headRev || 0));
        const pct = Math.max(2, Math.min(99, Math.round(Number(progress.percent || 0))));
        const hasDeterminatePct = headRev > 0 && pct >= 3;
        const labelText = "Katalog wird lokal entschlüsselt: " + loadedCount + " Titel geladen…";
        return '<div class="tp-catalog-sync-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + (hasDeterminatePct ? pct : 0) + '" aria-label="Katalog-Synchronisierung">' +
          '<div class="tp-catalog-sync-progress-head">' +
            '<span class="tp-catalog-sync-progress-label">' + esc(labelText) + '</span>' +
            '<span class="tp-catalog-sync-progress-pct">' + (hasDeterminatePct ? (pct + " %") : "Synchronisiere…") + '</span>' +
          '</div>' +
          '<div class="tp-catalog-sync-progress-track">' +
            '<div class="tp-catalog-sync-progress-fill' + (hasDeterminatePct ? '' : ' is-indeterminate') + '" style="width:' + (hasDeterminatePct ? pct : 38) + '%"></div>' +
          '</div>' +
        '</div>';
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
              percent: Math.max(0, Math.min(100, Number(progress.percent || 0))),
              isInitialSync: Boolean(progress.isInitialSync)
            }
          : null;
        window._tpCatalogSyncProgressState = nextState;

        if (!nextState) return;
        const nodes = document.querySelectorAll(".tp-catalog-sync-progress");
        if (nextState.active && nodes.length > 0 && prevActive) {
          const loadedCount = nextState.loadedCount;
          const hasDeterminatePct = nextState.headRev > 0 && nextState.percent >= 3;
          const pct = Math.max(2, Math.min(99, Math.round(nextState.percent)));
          const labelText = "Katalog wird lokal entschlüsselt: " + loadedCount + " Titel geladen…";
          nodes.forEach((box) => {
            box.setAttribute("aria-valuenow", String(hasDeterminatePct ? pct : 0));
            const lbl = box.querySelector(".tp-catalog-sync-progress-label");
            if (lbl) lbl.textContent = labelText;
            const pctEl = box.querySelector(".tp-catalog-sync-progress-pct");
            if (pctEl) pctEl.textContent = hasDeterminatePct ? (pct + " %") : "Synchronisiere…";
            const fillEl = box.querySelector(".tp-catalog-sync-progress-fill");
            if (fillEl) {
              fillEl.classList.toggle("is-indeterminate", !hasDeterminatePct);
              fillEl.style.width = (hasDeterminatePct ? pct : 38) + "%";
            }
          });
          return;
        }
        if (nextState.active) {
          window._tpStatusBannerDismissed = false;
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          refreshTeleportStatusAmpelBannerClient();
        }
      }

      function renderTeleportStatusAmpelHtmlClient(opts) {
        const bannerMode = Boolean(opts && opts.bannerMode);
        const st = getTeleportSystemStatusClient();
        const syncProg = getTeleportCatalogSyncProgressClient();
        const syncActive = Boolean(syncProg && syncProg.active);
        const syncBarHtml = renderTeleportCatalogSyncProgressHtmlClient(syncProg);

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
          if (st.loggedInAwaitingKey && !syncActive) {
            if (window._tpStatusBannerDismissed) return "";
            return renderDeviceKeyOnboardingCardHtmlClient(st);
          }
          const showEmptyKeyResyncHint = Boolean(st.keyReady && effectiveCatalogCount === 0 && st.serverOnline);
          if ((!st.hasAnyMissing && !syncActive && !showEmptyKeyResyncHint) || (window._tpStatusBannerDismissed && !syncActive)) return "";
          return '<div class="tp-status-ampel-banner ' + (syncActive && !hasAnyError ? 'is-warn' : bannerSeverityClass) + '" role="status">' +
            '<div class="tp-status-ampel-banner-items">' +
              '<span class="tp-status-ampel-chip ' + serverClass + '">' +
                '<span class="tp-status-dot ' + serverClass + '" aria-hidden="true"></span>' +
                '<span class="tp-status-ampel-chip-label">Server</span>' +
                '<span>' + esc(serverLabel) + '</span>' +
                (!st.serverOnline && st.isNativeApk ? '<button type="button" class="btn amber" style="padding:3px 8px;font-size:11px" onclick="openNativeApkServerSettingsClient()">Server-URL</button>' : '') +
              '</span>' +
              '<span class="tp-status-ampel-chip ' + kontoClass + '">' +
                '<span class="tp-status-dot ' + kontoClass + '" aria-hidden="true"></span>' +
                '<span class="tp-status-ampel-chip-label">Konto</span>' +
                '<span>' + esc(kontoLabel) + '</span>' +
                (!st.telegramConnected ? '<button type="button" class="btn blue" style="padding:3px 8px;font-size:11px" onclick="openTeleportTelegramLoginDirectClient()">Anmelden</button>' : '') +
              '</span>' +
              '<span class="tp-status-ampel-chip ' + libraryClass + '">' +
                '<span class="tp-status-dot ' + libraryClass + '" aria-hidden="true"></span>' +
                '<span class="tp-status-ampel-chip-label">Bibliothek</span>' +
                '<span>' + esc(libraryLabel) + '</span>' +
                (!st.keyReady
                  ? '<button type="button" class="btn amber" style="padding:3px 8px;font-size:11px" onclick="openTeleportKeySetupDirectClient()">Einrichten</button>'
                  : (showEmptyKeyResyncHint && !syncActive
                      ? '<button type="button" class="btn blue" style="padding:3px 8px;font-size:11px" onclick="forceFullTeleportCatalogResyncClient(this)">Jetzt synchronisieren</button>'
                      : '')) +
              '</span>' +
            '</div>' +
            '<div class="tp-status-ampel-banner-actions">' +
              '<button type="button" class="btn ui-inline" style="padding:5px 9px;font-size:11.5px" onclick="reloadTeleportUiCacheAndCatalogClient(this)" title="UI-Cache leeren und Bibliothek neu synchronisieren">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Neu laden</span></button>' +
              '<button type="button" class="btn ui-inline" style="padding:5px 9px;font-size:11.5px" onclick="loadSettingsView()" title="Vollständigen Verbindungsstatus &amp; Einstellungen öffnen">' + uiIcoClient("settings", "ui-ico-xs") + '<span>Status</span></button>' +
              '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="dismissTeleportStatusBannerClient()" title="Status-Hinweis vorübergehend ausblenden" aria-label="Status-Hinweis ausblenden"><svg class="tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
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

      async function repairTeleportPlaybackReadyClient(btnEl) {
        const origNodes = btnEl ? Array.from(btnEl.childNodes).map((n) => n.cloneNode(true)) : [];
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "⏳ Prüfe…";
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
          if (btnEl) {
            btnEl.disabled = false;
            if (origNodes.length) btnEl.replaceChildren(...origNodes);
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
        const wasFocusedInMount = Boolean(curFocused && mount && mount.contains(curFocused));
        const mountFocusOnclick = wasFocusedInMount ? (curFocused.getAttribute("onclick") || "") : "";
        if (mount) {
          // Im Einstellungs-Tab selbst wird die vollständige Ampel angezeigt – dort kein doppeltes Banner
          if (state && state.currentView === "settings") {
            tpClearElClient(mount);
          } else {
            tpMountSafeTemplateClient(mount, renderTeleportStatusAmpelHtmlClient({ bannerMode: true }));
          }
        }
        syncDeviceOnboardingAutoCheckClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof jumpSpatialFocus === "function") {
          if (wasFocusedInSettings) {
            const freshCard = document.getElementById("tpStatusAmpelSettingsCard");
            const btns = freshCard ? Array.from(freshCard.querySelectorAll("button:not(:disabled)")) : [];
            const target = btns.find(b => settingsFocusOnclick && b.getAttribute("onclick") === settingsFocusOnclick) || btns[0] || null;
            if (target) jumpSpatialFocus(target, false);
          } else if (wasFocusedInMount && mount && mount.firstElementChild) {
            const btns = Array.from(mount.querySelectorAll("button:not(:disabled)"));
            const target = btns.find(b => mountFocusOnclick && b.getAttribute("onclick") === mountFocusOnclick) || btns[0] || null;
            if (target) jumpSpatialFocus(target, false);
          }
        }
      }

      let _tpCacheReloadInFlight = false;
      async function reloadTeleportUiCacheAndCatalogClient(btnEl) {
        if (_tpCacheReloadInFlight) {
          showHudToast("⏳ Cache & Katalog werden bereits neu geladen…");
          return;
        }
        _tpCacheReloadInFlight = true;
        const origNodes = btnEl ? Array.from(btnEl.childNodes).map((n) => n.cloneNode(true)) : [];
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "⏳ Lade neu…";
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

          // 4. Frischen Delta-Sync anstoßen
          let syncSummary = "";
          if (window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
            const syncRes = await window.TelePortCatalog.syncCatalogDelta({ forceFull: false });
            if (syncRes && syncRes.offline) {
              window._tpLastWorkerOffline = true;
              syncSummary = "🟠 Offline-Modus: UI-Cache geleert, lokale Katalogdaten bleiben aktiv.";
            } else if (syncRes && syncRes.ok) {
              window._tpLastWorkerOffline = false;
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
          if (btnEl) {
            btnEl.disabled = false;
            if (origNodes.length) btnEl.replaceChildren(...origNodes);
          }
        }
      }

      let _tpFullCatalogResyncInFlight = false;
      async function forceFullTeleportCatalogResyncClient(btnEl) {
        if (_tpFullCatalogResyncInFlight) {
          showHudToast("⏳ Vollständige Katalog-Synchronisierung läuft bereits…");
          return;
        }
        _tpFullCatalogResyncInFlight = true;
        const origNodes = btnEl ? Array.from(btnEl.childNodes).map((n) => n.cloneNode(true)) : [];
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "⏳ Synchronisiere ab 0…";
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
          if (btnEl) {
            btnEl.disabled = false;
            if (origNodes.length) btnEl.replaceChildren(...origNodes);
          }
        }
      }

      const TP_LOCAL_SEARCH_DEBOUNCE_MS = 150;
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
        const origText = btnEl ? String(btnEl.textContent || "") : "";
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = "⏳ Verschlüssele & sende ans Wunsch-Board…";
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
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.textContent = origText || "Diesen Film aufs ❤️ Wunsch-Board setzen";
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
        window.addEventListener("tp:v1-live-app-key-available", () => {
          stopDeviceOnboardingTimersClient();
          _tpDeviceOnboardingState.pairingState = null;
          _tpDeviceOnboardingState.pairingBusy = false;
          _tpDeviceOnboardingState.importOpen = false;
          window._tpStatusBannerDismissed = false;
          refreshTeleportStatusAmpelBannerClient();
          if (typeof window.syncTvReceiverLifecycleClient === "function") {
            try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
          }
        });
        window.addEventListener("tp:v1-catalog-synced", () => {
          refreshTeleportStatusAmpelBannerClient();
          if (
            state &&
            state.currentView === "discover" &&
            typeof loadDiscover === "function" &&
            window.TelePortCatalog &&
            typeof window.TelePortCatalog.getAllCatalogItems === "function" &&
            window.TelePortCatalog.getAllCatalogItems().length > 0
          ) {
            const hasRenderedCards = Boolean(document.querySelector("#discoverGrid .card, #catalogGrid .card, .media-card"));
            if (!hasRenderedCards) {
              try { loadDiscover(state.type, state.genreId, state.mode, state.sort); } catch (_de) {}
            }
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
        window.addEventListener("tp:v1-tg-api-creds-changed", () => {
          if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
            try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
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
          refreshTeleportStatusAmpelBannerClient();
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
          headerColor: "#0B1021",
          backgroundColor: "#070B19",
          bottomBarColor: "#090D1C",
          accentCyan: "#00F0FF",
          accentViolet: "#8B5CF6"
        },
        dark: {
          name: "🌙 Classic Dark Cinema",
          headerColor: "#0E0E16",
          backgroundColor: "#08080C",
          bottomBarColor: "#0C0C12",
          accentCyan: "#38BDF8",
          accentViolet: "#E50914"
        },
        light: {
          name: "☀️ Daylight Studio",
          headerColor: "#F1F5F9",
          backgroundColor: "#F8FAFC",
          bottomBarColor: "#E2E8F0",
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
        document.body.setAttribute("data-theme", appTheme || "dark");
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
        root.style.setProperty("--desktop-cinema-boost", desktopCinemaBoost.toFixed(3));
        root.style.setProperty("--scale-all", (sAll * desktopCinemaBoost).toFixed(3));
        root.style.setProperty("--scale-text", (sText * sAll * desktopCinemaBoost).toFixed(3));
        root.style.setProperty("--scale-cover", (sCover * sAll * desktopCinemaBoost).toFixed(3));
        root.style.setProperty("--scale-menu", (sMenu * sAll * menuBoost).toFixed(3));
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
        // Automatische Leistungsstufe (Lite-Profil für schwache Geräte, wenig RAM/CPU, Datensparmodus, Reduced Motion oder TV)
        let isLitePerf = devType === "tv";
        if (!isLitePerf) {
          try {
            const reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            const cpuCores = Number(navigator.hardwareConcurrency || 0);
            const devMemGb = Number(navigator.deviceMemory || 0);
            const saveData = Boolean(navigator.connection && navigator.connection.saveData);
            if (reducedMotion || saveData || (cpuCores > 0 && cpuCores <= 4) || (devMemGb > 0 && devMemGb <= 4)) {
              isLitePerf = true;
            }
          } catch (_e) {}
        }
        document.body.setAttribute("data-perf", isLitePerf ? "lite" : "full");
        if (devType === "tv") {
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
      function isTeleportLitePerfClient() {
        return Boolean(
          document.body &&
          (document.body.getAttribute("data-perf") === "lite" || document.body.getAttribute("data-device") === "tv")
        );
      }
      window.isTeleportLitePerfClient = isTeleportLitePerfClient;
      detectClientDeviceAndAdapt();
      if (!window.__tpReducedMotionListenerBound && typeof window.matchMedia === "function") {
        window.__tpReducedMotionListenerBound = true;
        try {
          const rmMq = window.matchMedia("(prefers-reduced-motion: reduce)");
          if (rmMq && typeof rmMq.addEventListener === "function") {
            rmMq.addEventListener("change", detectClientDeviceAndAdapt);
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
        if (drawer) drawer.classList.add("open");
        if (backdrop) backdrop.classList.add("open");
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
        syncTelegramBackButtonClient();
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
          drawer.classList.remove("open", "has-subpanel");
        }
        if (backdrop) backdrop.classList.remove("open");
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
        renderFilterSidebarContent(shouldJump);
        if (tabName === "tvsync" && typeof window.refreshTvSyncDevicesLazyClient === "function") {
          window.refreshTvSyncDevicesLazyClient(false);
        }
        syncTelegramBackButtonClient();
      }

      function toggleSidebarExtraSection(secName) {
        switchSidebarCategoryTab(secName, true);
      }

      function toggleTmaFullscreenClient() {
        try {
          const tgWebApp = window.Telegram && window.Telegram.WebApp;
          if (tgWebApp && typeof tgWebApp.requestFullscreen === "function") {
            if (tgWebApp.isFullscreen && typeof tgWebApp.exitFullscreen === "function") {
              tgWebApp.exitFullscreen();
              showHudToast("Telegram Vollbild-Modus beendet.");
            } else {
              tgWebApp.requestFullscreen();
              showHudToast("Telegram Vollbild-Modus aktiviert.");
            }
            syncTelegramSafeAreaInsetsClient(true);
            setTimeout(function() { syncTelegramSafeAreaInsetsClient(true); }, 360);
            return;
          }
          if (tgWebApp && typeof tgWebApp.expand === "function") {
            tgWebApp.expand();
          }
          if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen().then(() => {
              showHudToast("Vollbild-Modus aktiviert.");
            }).catch(() => {
              showHudToast("Mini-App auf maximale Höhe erweitert.");
            });
          } else if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
            showHudToast("Vollbild-Modus beendet.");
          } else {
            showHudToast("Mini-App auf maximale Höhe erweitert.");
          }
        } catch (e) {
          showHudToast("Vollbild-Umschaltung ausgeführt.");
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
          !jumpToOptions &&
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

        const themeBadge = appTheme === "light" ? "Light" : appTheme === "cyberpunk" ? "Cyber" : "Dark";
        const scaleBadge = Number(uiScale.all || 100) + "%";
        const isAuth = Boolean(state && state.isAuthenticated && state.authUser);
        const u = (state && state.authUser) || {};
        const accNameText = isAuth
          ? ((u.customUsername || (u.tgUsername ? "@" + u.tgUsername : ("ID " + u.telegramId))) + (u.isVip ? " · VIP" : "") + (u.isAdmin ? " · Admin" : ""))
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

        const totalCatFilters = gCount + pCount + eCount + stCount + fCount + (s.onlyVipStreams ? 1 : 0);
        const hdrResetBtn = document.getElementById("sidebarHeaderResetBtn");
        if (hdrResetBtn) hdrResetBtn.style.display = totalCatFilters > 0 ? "" : "none";
        const isInTelegram = typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient();
        const isTvDev = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const isNativeApk = typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient();
        const hasFinePointer = (typeof window !== "undefined" && typeof window.matchMedia === "function")
          ? window.matchMedia("(hover: hover) and (pointer: fine)").matches
          : !isTvDev;
        const canShowSidebarBackBtn = !isInTelegram && !isNativeApk && Array.isArray(state.history) && state.history.length > 0;

        // Linke Hauptspalte: Im Preview-/Subpanel-Only-Modus keinen DOM-Rebuild auslösen (0 Layout-Thrash auf TV)
        if (isPreviewOnlyUpdate) {
          const catRows = body.querySelectorAll(".sidebar-menu-row[data-sb-cat]");
          for (let i = 0; i < catRows.length; i++) {
            const row = catRows[i];
            row.classList.toggle("active", row.getAttribute("data-sb-cat") === curTab);
          }
        } else if (isSubPanelOnlyUpdate) {
          const designBadgeEl = document.querySelector("#sidebarSecBtn_design .sidebar-menu-row-right");
          if (designBadgeEl && designBadgeEl.firstChild && designBadgeEl.firstChild.nodeType === 3) {
            designBadgeEl.firstChild.nodeValue = themeBadge;
          }
          const scaleBadgeEl = document.querySelector("#sidebarSecBtn_scale .sidebar-menu-row-right");
          if (scaleBadgeEl && scaleBadgeEl.firstChild && scaleBadgeEl.firstChild.nodeType === 3) {
            scaleBadgeEl.firstChild.nodeValue = scaleBadge;
          }
        } else {
        tpMountSafeTemplateClient(body,
          /* 0. Konto & Schnell-Entdecken */
          '<div class="sidebar-section">' +
            '<div class="sidebar-nav-grid">' +
              '<button id="syncBadge" class="btn sidebar-account-btn ' + (isAuth ? 'is-auth' : 'is-guest') + '" style="grid-column:1 / -1;justify-content:space-between" onclick="closeFilterSidebar();openAccountModal()">' +
                '<span style="display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis">' + accLeadingHtml + '<span>' + esc(accNameText) + '</span></span><span class="sidebar-account-cta">Konto</span>' +
              '</button>' +
              (u.isAdmin ? (
                '<button id="adminHeaderBtn" class="btn blue" style="grid-column:1 / -1;justify-content:center" onclick="closeFilterSidebar();loadAdminPanelView()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>Admin-Werkzeuge</button>'
              ) : '') +
              '<button id="sidebarRandomBtn" class="btn" onclick="closeFilterSidebar();triggerRandom()" title="Zufälligen Titel mit aktiven Filtern ziehen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>' +
                (state.type === 's' ? 'Zufalls-Serie' : 'Zufalls-Film') +
              '</button>' +
              '<button id="sidebarFranchisesBtn" class="btn" onclick="closeFilterSidebar();loadFranchisesHub()" title="Alle Filmreihen & Filmuniversen öffnen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg>Welten & Reihen' +
              '</button>' +
            '</div>' +
          '</div>' +

          /* 1. Katalog-Filter direkt im oberen Hauptblickfeld (Rechts öffnen sich die Optionen nach Auswahl) */
          '<div class="sidebar-section">' +
            '<div class="sidebar-section-title">' +
              '<span>Katalog-Filter' + (totalCatFilters > 0 ? (' (' + totalCatFilters + ' aktiv)') : '') + '</span>' +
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
              '<button type="button" id="sidebarCatTab_fsk" data-sb-cat="fsk" class="sidebar-menu-row ' + (curTab === 'fsk' ? 'active' : '') + (fCount ? ' has-inc' : '') + '" onclick="switchSidebarCategoryTab(\\'fsk\\',\\'toggle\\')">' +
                '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>Altersfreigabe (FSK)</span>' +
                '<span class="sidebar-menu-row-right">' + (fCount ? (fCount + ' aktiv') : '') + '<svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M2 1.5L7.5 5.5L2 9.5Z"/></svg></span>' +
              '</button>' +
              (isCurrentUserVip() ? (
                '<button type="button" id="sidebarVipStreamsOnlyBtn" class="sidebar-menu-row ' + (s.onlyVipStreams ? 'active has-inc' : '') + '" onclick="setDirectFilter(\\'vip_streams\\',\\'\\',\\'toggle\\')">' +
                  '<span class="sidebar-menu-row-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8.5 6 3.5-6 3.5z"/></svg>Nur mit verfügbarem Stream</span>' +
                  '<span class="sidebar-menu-row-right">' + (s.onlyVipStreams ? 'AKTIV ✓' : 'ALLE') + '</span>' +
                '</button>'
              ) : '') +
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
              '<button id="sidebarSettingsBtn" class="btn" onclick="closeFilterSidebar();loadSettingsView()" title="Alle Einstellungen öffnen">' +
                '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>Einstellungen' +
              '</button>' +
              (!isTvDev ? (
                '<button id="sidebarOpenInBotBtn" class="btn" onclick="closeFilterSidebar();openCurrentViewInBot()" title="Aktuelle Ansicht im Telegram-Bot öffnen">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>Im Bot öffnen' +
                '</button>'
              ) : '') +
              (isInTelegram ? (
                '<button id="sidebarFullscreenBtn" class="btn" onclick="closeFilterSidebar();toggleTmaFullscreenClient()" title="Bot API 8.0 Vollbild-Modus ein-/ausschalten">' +
                  '<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>' +
                  ((window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.isFullscreen) ? 'Vollbild aus' : 'Vollbild') +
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
                '<a id="sidebarApkDownloadBtn" class="btn" href="/apk" target="_blank" rel="noopener noreferrer" onclick="closeFilterSidebar();if(isRealTelegramMiniAppClient()&&tg&&typeof tg.openLink===\\'function\\'){event.preventDefault();tg.openLink(window.location.origin+\\'/apk\\');}" title="TelePort Universal-APK für Android, Android TV & Fire TV Stick laden" style="text-decoration:none">' +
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
              subContentHtml = '<div class="direct-filter-grid">' +
                PLATFORM_OPTIONS_CLIENT.map(pl => {
                  const isInc = incPlatformsSet.has(pl.id);
                  const isExc = excPlatformsSet.has(pl.id);
                  return renderDirectFilterOptionCard("platform", pl.id, getPlatformIconSvgClient(pl.id) + '<span>' + esc(pl.label) + '</span>', isInc, isExc);
                }).join("") +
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
              subContentHtml = '<div class="direct-filter-grid">' +
                STUDIO_OPTIONS_CLIENT.map(st => {
                  const isInc = (s.includedStudios || []).includes(st.id);
                  const isExc = (s.excludedStudios || []).includes(st.id);
                  return renderDirectFilterOptionCard("studio", st.id, getStudioIconSvgClient(st.id) + '<span>' + esc(st.label) + '</span>', isInc, isExc);
                }).join("") +
              '</div>';
            } else if (curTab === "fsk") {
              subTitle = "Altersfreigabe (FSK)";
              catActiveCount = fCount;
              subContentHtml = '<div class="direct-filter-grid">' +
                FSK_OPTIONS_CLIENT.map(f => {
                  const isInc = (s.includedFsk || []).includes(f);
                  const isExc = (s.excludedFsk || []).includes(f);
                  const dispFsk = formatFskDisplayLabelClient(f);
                  return renderDirectFilterOptionCard("fsk", f, getFskIconSvgClient(f) + '<span>' + esc(dispFsk) + '</span>', isInc, isExc);
                }).join("") +
              '</div>';
            } else if (curTab === "design") {
              subTitle = "Darstellung & Komfort";
              subContentHtml =
                '<div id="sidebarDesignBody" style="display:flex;flex-direction:column;gap:7px">' +
                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(95px,1fr));gap:6px">' +
                    '<button id="sidebarThemeBtn_dark" class="btn ' + (appTheme === 'dark' ? 'blue' : '') + '" onclick="setAppTheme(\\'dark\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>Dark</button>' +
                    '<button id="sidebarThemeBtn_light" class="btn ' + (appTheme === 'light' ? 'blue' : '') + '" onclick="setAppTheme(\\'light\\')"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>Light</button>' +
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
          } else if (prevFocusElId === "sidebarHeaderResetBtn") {
            const fb = document.getElementById("sidebarCatTab_genres") || document.getElementById("sidebarHeaderCloseBtn") || document.getElementById("sidebarBrandLogo");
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
        const bar = document.getElementById("busyOverlayBar");
        const txt = document.getElementById("busyOverlayText");
        const grid = document.getElementById("resultsGridContainer");
        if (txt && messageText) {
          txt.textContent = String(messageText).replace(/^[⏳🔄🎲📤✨🚀⚡\\s]+/u, "").trim() || "Lade…";
        }
        if (bar) bar.classList.toggle("visible", Boolean(isBusy));
        if (grid) grid.classList.toggle("results-busy", Boolean(isBusy));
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
          sessionToken = r.sessionToken || "";
          try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
          if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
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
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
              }
            }).catch(() => {});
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

      async function startBotCodeLoginChallengeClient() {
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
            sessionToken = r.sessionToken;
            try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
            if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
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
                refreshTeleportStatusAmpelBannerClient();
                if (typeof window.syncTvReceiverLifecycleClient === "function") {
                  try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
                }
                if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                  return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
                }
              }).catch(() => {});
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

      function toggleAccountSecurityDrawerClient() {
        state.accountSecurityOpen = !state.accountSecurityOpen;
        window._tpAccountModalPendingFocusSel = 'button[onclick*="toggleAccountSecurityDrawerClient"]';
        openAccountModal();
      }

      function toggleAccountTgApiDrawerClient() {
        state.accountTgApiOpen = !state.accountTgApiOpen;
        window._tpAccountModalPendingFocusSel = 'button[onclick*="toggleAccountTgApiDrawerClient"]';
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
        if (typeof stopBotCodePollClient === "function") {
          stopBotCodePollClient();
        }
        const m = document.getElementById("modalRoot");
        if (m) tpClearElClient(m);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const allowAccountRestore = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (restoreFocus && allowAccountRestore && _lastAccountModalTriggerEl && document.body.contains(_lastAccountModalTriggerEl) && typeof jumpSpatialFocus === "function") {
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

      function openAccountModal() {
        const m = document.getElementById("modalRoot");
        if (!m) return;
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
        const canCreateOrUpdateAccount = Boolean(state.hasInitData || (isAuth && u.hasPasswordAccount));
        const activeTab = state.loginModalTab || "telegram";
        const isSecOpen = Boolean(state.accountSecurityOpen || !isAuth);
        const isTgApiOpen = Boolean(state.accountTgApiOpen);

        const isTvDev = typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient();
        const isNativeApk = typeof window.isRunningInTelePortApkClient === "function" && window.isRunningInTelePortApkClient();

        let bodyHtml = "";
        if (isAuth) {
          stopBotCodePollClient();
          bodyHtml += '<div class="panel-box" style="border-color:rgba(16,185,129,0.35)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<div class="ui-inline" style="font-size:14px;font-weight:800;color:#34d399">' + uiIcoClient("check", "ui-ico-sm") + 'Angemeldet ' + (u.tgUsername ? ('als @' + esc(u.tgUsername)) : ('(ID: ' + esc(u.telegramId) + ')')) + '</div>' +
              '<span class="ui-inline' + (u.isVip ? '' : ' account-tier-pill-std') + '" style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;' + (u.isVip ? 'background:rgba(251,191,36,0.18);color:#fbbf24;border:1px solid rgba(251,191,36,0.4)' : '') + '">' +
                (u.isVip ? (uiIcoClient("star", "ui-ico-xs") + 'VIP Aktiv') : 'Standard-Konto') +
              '</span>' +
            '</div>' +
            '<div class="account-info-grid">' +
              '<div class="ui-inline">' + uiIcoClient("user", "ui-ico-xs") + '<b>Telegram-ID:</b> ' + esc(u.telegramId) + '</div>' +
              '<div class="ui-inline">' + uiIcoClient("lock", "ui-ico-xs") + '<b>Web-Login:</b> ' + (u.hasPasswordAccount ? ('<span style="color:#34d399"><b>' + esc(u.customUsername) + '</b></span>') : '<span style="color:#fbbf24">Noch kein Passwort</span>') + '</div>' +
              '<div class="ui-inline">' + uiIcoClient("shield", "ui-ico-xs") + '<b>2FA-Schutz:</b> ' + (u.totpEnabled ? '<span class="ui-inline" style="color:#34d399;font-weight:800">' + uiIcoClient("dot", "ui-ico-xs") + 'Aktiv</span>' : '<span style="color:var(--muted)">Optional</span>') + '</div>' +
              (u.isAdmin ? '<div class="ui-inline">' + uiIcoClient("crown", "ui-ico-xs") + '<b>Rolle:</b> <span style="color:#f87171;font-weight:800">Administrator</span></div>' : '') +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn ' + (isSecOpen ? 'active' : 'blue') + '" onclick="toggleAccountSecurityDrawerClient()">' + uiIcoClient("settings", "ui-ico-sm") + 'Passwort &amp; 2FA ' + (isSecOpen ? '▴' : '▾') + '</button>' +
                (u.isAdmin ? '<button class="btn amber" onclick="closeAccountModalClient(false);loadAdminPanelView()">' + uiIcoClient("crown", "ui-ico-sm") + 'Admin-Werkzeuge</button>' : '') +
              '</div>' +
              '<button class="btn danger" onclick="logoutWebSession()">' + uiIcoClient("logout", "ui-ico-sm") + 'Abmelden</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-box" style="border-color:rgba(16,185,129,0.42);background:rgba(16,185,129,0.06)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<div class="ui-inline" style="font-size:13px;font-weight:800;color:#34d399">' + uiIcoClient("shield", "ui-ico-sm") + 'TelePort-V1 E2E-Gerätekopplung (8-stelliger SAS-Code)</div>' +
              '<span style="font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(52,211,153,0.38)">X25519 + SAS</span>' +
            '</div>' +
            '<p style="font-size:11.5px;color:var(--muted);line-height:1.45;margin:0 0 10px 0">' +
              (isTvDev
                ? 'Kopple diesen Fernseher per <b>8-stelligem V1-SAS-Code</b> direkt mit deinem Smartphone. Alle <code>Live-App-Keys</code> &amp; dein <code>User-Private-Key</code> werden Ende-zu-Ende-verschlüsselt übertragen.'
                : 'Verbinde deinen Fire TV / Android TV oder eine Zweit-PWA über den <b>8-stelligen TelePort-V1-SAS-Code</b> (inkl. 5-stelligem Sicherheitsvergleich), damit das Zielgerät die verschlüsselte V1-Mediathek entschlüsseln kann.') +
            '</p>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              (!isTvDev ? (
                '<button type="button" class="btn green" onclick="openTeleportV1FromAccountModalClient(\\'pair_phone\\')">' + uiIcoClient("tv", "ui-ico-sm") + 'Fernseher verbinden (8-stellig)</button>' +
                '<button type="button" class="btn blue" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("phone", "ui-ico-sm") + 'Dieses Gerät als TV/PWA koppeln</button>'
              ) : (
                '<button type="button" class="btn green" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '8-stelligen V1-SAS-Code erzeugen</button>'
              )) +
              '<button type="button" class="btn" onclick="openTeleportV1FromAccountModalClient(\\'devices\\')">' + uiIcoClient("shield", "ui-ico-sm") + 'Meine Geräte &amp; Backup</button>' +
              '<button type="button" class="btn ' + (isTgApiOpen ? 'active' : '') + '" onclick="toggleAccountTgApiDrawerClient()">' + uiIcoClient("key", "ui-ico-sm") + '⚙️ Telegram Client-API (api_id / api_hash) ' + (isTgApiOpen ? '▴' : '▾') + '</button>' +
            '</div>' +
          '</div>' +
          (isTgApiOpen ? (
            '<div id="tpTgApiCredsMountAccount">' +
              (typeof renderTgApiCredentialsCardHtmlClient === "function" ? renderTgApiCredentialsCardHtmlClient("account") : '') +
            '</div>' +
            '<div id="tpLocalTmdbFallbackMountAccount">' +
              (typeof renderLocalTmdbFallbackCardHtmlClient === "function" ? renderLocalTmdbFallbackCardHtmlClient("account") : '') +
            '</div>'
          ) : '');
        } else {
          const tvPairBoxHtml =
            '<div style="background:rgba(16,185,129,0.08);border:1px solid rgba(52,211,153,0.42);border-radius:10px;padding:11px">' +
              '<div class="ui-inline" style="font-size:12.5px;font-weight:800;color:#34d399;margin-bottom:4px">' + uiIcoClient("tv", "ui-ico-sm") + 'TelePort-V1 E2E-TV-Kopplung (8-stelliger SAS-Code · Empfohlen)</div>' +
              '<div class="account-sub-note" style="font-size:11.5px;line-height:1.45;margin-bottom:8px">' +
                'Erzeugt einen <b>8-stelligen E2E-Kopplungscode</b> (inkl. 5-stelligem SAS-Sicherheitsvergleich) und überträgt <code>Live-App-Keys</code> &amp; <code>User-Private-Key</code> verschlüsselt von deinem Handy auf diesen Fernseher:' +
              '</div>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn green" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '8-stelligen V1-SAS-Code erzeugen</button>' +
                '<button type="button" class="btn" onclick="openTeleportV1FromAccountModalClient(\\'devices\\')">' + uiIcoClient("shield", "ui-ico-sm") + 'Meine Geräte &amp; Keyring</button>' +
              '</div>' +
            '</div>';
          const pwaPairBoxHtml = !isTvDev ? (
            '<div style="background:rgba(16,185,129,0.07);border:1px solid rgba(52,211,153,0.35);border-radius:10px;padding:10px">' +
              '<div class="ui-inline" style="font-size:12px;font-weight:800;color:#34d399;margin-bottom:4px">' + uiIcoClient("shield", "ui-ico-sm") + 'TelePort-V1 Zweitgerät / PWA per 8-stelligem SAS-Code koppeln</div>' +
              '<div class="account-sub-note" style="font-size:11.5px;line-height:1.45;margin-bottom:8px">' +
                'Überträgt alle E2E-Schlüssel sicher von deinem bereits eingerichteten Hauptgerät auf diesen Browser oder dieses Gerät:' +
              '</div>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn green" onclick="openTeleportV1FromAccountModalClient(\\'pair_tv\\')">' + uiIcoClient("tv", "ui-ico-sm") + '8-stelligen V1-SAS-Code erzeugen</button>' +
                '<button type="button" class="btn" onclick="openTeleportV1FromAccountModalClient(\\'recovery\\')">' + uiIcoClient("key", "ui-ico-sm") + 'Recovery-Backup importieren</button>' +
              '</div>' +
            '</div>'
          ) : '';
          const botCodeBoxHtml =
            '<div style="background:rgba(14,165,233,0.08);border:1px solid rgba(56,189,248,0.35);border-radius:10px;padding:11px">' +
              '<div class="ui-inline" style="font-size:12.5px;font-weight:800;color:#38bdf8;margin-bottom:4px">' + uiIcoClient("phone", "ui-ico-sm") + (isTvDev ? 'Alternative: Direkt über den Telegram-Bot anmelden' : 'Schnell-Login per Telegram-Bot (Empfohlen)') + '</div>' +
              '<div class="account-sub-note" style="font-size:11.5px;line-height:1.45;margin-bottom:8px">' +
                (isTvDev
                  ? 'Falls du am Handy noch nicht in TelePort eingeloggt bist, sende diesen Code direkt an deinen Telegram-Bot:'
                  : 'Funktioniert sofort auf Smartphone, PC &amp; in der Android-APK ohne Drittanbieter-Cookies:') +
              '</div>' +
              '<button type="button" class="btn blue" onclick="startBotCodeLoginChallengeClient()">' + uiIcoClient("phone", "ui-ico-sm") + '6-stelligen Bot-Code anfordern</button>' +
              '<div id="botCodeChallengeBox"></div>' +
            '</div>';
          const tgWidgetBoxHtml = (!isTvDev && !isNativeApk) ? (
            '<div style="background:rgba(139,92,246,0.06);border:1px solid rgba(139,92,246,0.28);border-radius:10px;padding:10px">' +
              '<div class="ui-inline" style="font-size:12px;font-weight:800;color:#8b5cf6;margin-bottom:4px">' + uiIcoClient("globe", "ui-ico-sm") + 'Alternativ: Browser-Login über Telegram Widget</div>' +
              '<div id="tgLoginWidgetContainer" style="min-height:34px;display:flex;align-items:center;gap:8px;flex-wrap:wrap"></div>' +
            '</div>'
          ) : '';

          bodyHtml += '<div class="panel-box account-login-shell">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
              '<div class="ui-inline" style="font-size:13.5px;font-weight:800;color:#38bdf8">' + uiIcoClient(isTvDev ? "tv" : "lock", "ui-ico-sm") + (isTvDev ? 'Fernseher anmelden' : 'Anmeldung für Smartphone, Browser &amp; PC') + '</div>' +
              '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
                '<button type="button" class="btn ' + (activeTab === "telegram" ? "active" : "") + '" style="padding:4px 10px;font-size:11.5px" onclick="switchLoginModalTabClient(\\'telegram\\')">' + uiIcoClient(isTvDev ? "tv" : "phone", "ui-ico-xs") + (isTvDev ? 'V1-SAS &amp; Bot' : 'Per Telegram &amp; V1-SAS') + '</button>' +
                '<button type="button" class="btn ' + (activeTab === "password" ? "active" : "") + '" style="padding:4px 10px;font-size:11.5px" onclick="switchLoginModalTabClient(\\'password\\')">' + uiIcoClient("key", "ui-ico-xs") + 'Username &amp; Passwort</button>' +
              '</div>' +
            '</div>' +
            (activeTab === "telegram" ? (
              '<div style="display:flex;flex-direction:column;gap:10px">' +
                (isTvDev ? (tvPairBoxHtml + botCodeBoxHtml) : (botCodeBoxHtml + pwaPairBoxHtml + tgWidgetBoxHtml)) +
                '<div id="tpTgApiCredsMountLogin">' + (typeof renderTgApiCredentialsCardHtmlClient === "function" ? renderTgApiCredentialsCardHtmlClient("login") : '') + '</div>' +
                '<div id="loginModalFeedback" style="font-size:12px;color:#f87171"></div>' +
              '</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:8px">' +
                '<p class="account-sub-note" style="font-size:12px;line-height:1.45;margin:0 0 4px 0">' +
                  'Melde dich mit deinem gespeicherten <b>Username &amp; Passwort</b> an:' +
                '</p>' +
                '<input id="loginUsernameInp" class="tma-input" placeholder="Username" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const p=document.getElementById(\\'loginPasswordInp\\');if(p&&!p.value){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(p,false);p.focus();}else submitWebLogin();}" style="padding:8px 10px;font-size:13px" />' +
                '<div style="display:flex;gap:6px;align-items:center">' +
                  '<input id="loginPasswordInp" class="tma-input" type="password" placeholder="Passwort" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();submitWebLogin();}" style="flex:1;padding:8px 10px;font-size:13px" />' +
                  '<button type="button" class="btn" aria-pressed="false" aria-label="Passwort ein-/ausblenden" style="padding:8px 10px" onclick="togglePasswordVisibilityClient(\\'loginPasswordInp\\',this)" title="Passwort ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
                '</div>' +
                '<div id="login2faWrap" style="display:none;flex-direction:column;gap:6px;padding:8px;border-radius:6px;background:rgba(91,70,245,0.14);border:1px solid rgba(91,70,245,0.4)">' +
                  '<div class="ui-inline" style="font-size:11.5px;font-weight:700;color:#c4b5fd">' + uiIcoClient("shield", "ui-ico-xs") + '2FA-Schutz aktiv: Bitte 6-stelligen Authenticator-Code eingeben</div>' +
                  '<input id="loginTotpInp" class="tma-input" placeholder="6-stelliger 2FA-Code (z. B. 123456)" maxlength="6" inputmode="numeric" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();submitWebLogin();}" style="padding:8px 10px;border-color:rgba(167,139,250,0.5);font-size:14px;letter-spacing:3px;font-weight:800;text-align:center" />' +
                '</div>' +
                '<button class="btn green" onclick="submitWebLogin()">' + uiIcoClient("key", "ui-ico-sm") + 'Einloggen</button>' +
                '<div id="loginModalFeedback" style="font-size:12px;color:#f87171"></div>' +
              '</div>'
            )) +
          '</div>';
        }

        if ((canCreateOrUpdateAccount || isAuth) && isSecOpen) {
          bodyHtml += '<div class="panel-box">' +
            '<div class="ui-inline" style="font-size:13px;font-weight:800;color:var(--text);margin-bottom:6px">' + uiIcoClient("lock", "ui-ico-sm") + (u.hasPasswordAccount ? 'Username &amp; Passwort ändern' : 'Web-Zugang (Username &amp; Passwort) einrichten') + '</div>' +
            '<p style="font-size:11.5px;color:var(--muted);margin-bottom:10px">Ermöglicht den bequemen Login im Browser und auf dem Smart-TV auch ohne Telegram auf dem Zweitgerät.</p>' +
            '<div style="display:flex;flex-direction:column;gap:8px">' +
              '<input id="setAccUsernameInp" class="tma-input" value="' + esc(u.customUsername || u.tgUsername || '') + '" placeholder="Gewünschter Username (3–32 Zeichen)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();const p=document.getElementById(\\'setAccPasswordInp\\');if(p&&!p.value){if(typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient()&&typeof jumpSpatialFocus===\\'function\\')jumpSpatialFocus(p,false);p.focus();}else submitSaveAccountCredentials();}" style="padding:8px 10px;font-size:13px" />' +
              '<div style="display:flex;gap:6px;align-items:center">' +
                '<input id="setAccPasswordInp" class="tma-input" type="password" placeholder="Neues sicheres Passwort (mind. 6 Zeichen)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();submitSaveAccountCredentials();}" style="flex:1;padding:8px 10px;font-size:13px" />' +
                '<button type="button" class="btn" aria-pressed="false" aria-label="Passwort ein-/ausblenden" style="padding:8px 10px" onclick="togglePasswordVisibilityClient(\\'setAccPasswordInp\\',this)" title="Passwort ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-sm") + '</button>' +
              '</div>' +
              '<button class="btn purple" onclick="submitSaveAccountCredentials()">' + uiIcoClient("save", "ui-ico-sm") + 'Zugangsdaten speichern</button>' +
              '<div id="setAccFeedback" style="font-size:12px;color:#fbbf24"></div>' +
            '</div>' +
          '</div>';

          bodyHtml += '<div class="panel-box" style="border-color:rgba(91,70,245,0.35)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<div class="ui-inline" style="font-size:13px;font-weight:800;color:#c4b5fd">' + uiIcoClient("shield", "ui-ico-sm") + 'Zwei-Faktor-Schutz (TOTP 2FA)</div>' +
              '<span class="ui-inline" style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:' + (u.totpEnabled ? 'rgba(16,185,129,0.2);color:#34d399' : 'rgba(148,163,184,0.16);color:var(--muted)') + '">' +
                (u.totpEnabled ? (uiIcoClient("dot", "ui-ico-xs") + '2FA AKTIV') : 'OPTIONAL') +
              '</span>' +
            '</div>' +
            '<p style="font-size:11.5px;color:var(--muted);margin-bottom:10px">Zusätzlicher Schutz per 6-stelligem Einmalcode (Google Authenticator, Authy, 1Password, Apple Passwörter).</p>' +
            (u.totpEnabled ? (
              '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                '<input id="disable2faCodeInp" class="tma-input" placeholder="6-stelliger 2FA-Code zur Bestätigung" maxlength="6" inputmode="numeric" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();disable2faProtection();}" style="padding:7px 10px;font-size:12.5px;width:230px" />' +
                '<button class="btn danger" onclick="disable2faProtection()">' + uiIcoClient("unlock", "ui-ico-sm") + '2FA deaktivieren</button>' +
              '</div>'
            ) : (
              '<div>' +
                '<button class="btn blue" onclick="start2faQrSetup()">' + uiIcoClient("phone", "ui-ico-sm") + '2FA mit QR-Code einrichten</button>' +
                '<div id="totpSetupMount" style="margin-top:10px"></div>' +
              '</div>'
            )) +
            '<div id="totpFeedback" style="font-size:12px;color:#fbbf24;margin-top:8px"></div>' +
          '</div>';
        }

          bodyHtml += '<div class="panel-box" style="border-color:rgba(239,68,68,0.42);background:rgba(239,68,68,0.06)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<div class="ui-inline" style="font-size:13px;font-weight:800;color:#fca5a5">' + uiIcoClient("shield", "ui-ico-sm") + 'Session &amp; Gerät komplett zurücksetzen</div>' +
              '<span style="font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(239,68,68,0.18);color:#fca5a5;border:1px solid rgba(239,68,68,0.45)">WARNSTUFE</span>' +
            '</div>' +
            '<p style="font-size:11.5px;color:var(--muted);line-height:1.45;margin:0 0 10px 0">' +
              'Löscht auf <b>diesem Gerät</b> deinen Login, den lokalen Schlüsselbund (inkl. gepinntem Admin-Key / TOFU-Alarm) sowie alle zwischengespeicherten Katalog-Daten. Hilfreich bei Schlüssel-Wechsel oder Login-Problemen.' +
            '</p>' +
            '<div id="tpFullResetStep1">' +
              '<button type="button" class="btn danger" onclick="toggleAccountFullResetWarningClient(true)">' + uiIcoClient("logout", "ui-ico-sm") + 'Session &amp; lokale Daten zurücksetzen…</button>' +
            '</div>' +
            '<div id="tpFullResetStep2" style="display:none;margin-top:8px;padding:10px;border-radius:8px;background:rgba(127,29,29,0.32);border:1px solid rgba(248,113,113,0.6)">' +
              '<div style="font-size:12.5px;font-weight:800;color:#fecaca;margin-bottom:6px">⚠️ Achtung — Unwiderruflicher lokaler Reset:</div>' +
              '<ul style="margin:0 0 10px 18px;padding:0;font-size:11.5px;color:#fee2e2;line-height:1.5">' +
                '<li>Meldet dich sofort ab und löscht alle Session-Tokens (<code>localStorage</code> / <code>sessionStorage</code>).</li>' +
                '<li>Entfernt lokale Schlüssel, Geräte-ID &amp; TOFU-Pin (<code>IndexedDB</code> / Telegram <code>SecureStorage</code>).</li>' +
                '<li>Leert den lokalen Katalog- &amp; App-Cache — dein Konto &amp; deine Cloud-Datenbank bleiben auf dem Server erhalten.</li>' +
              '</ul>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                '<button type="button" id="tpFullResetConfirmBtn" class="btn danger" style="font-weight:800" onclick="executeFullLocalSessionResetClient()">🗑️ Ja, wirklich alles lokal zurücksetzen</button>' +
                '<button type="button" class="btn" onclick="toggleAccountFullResetWarningClient(false)">Abbrechen</button>' +
              '</div>' +
              '<div id="tpFullResetFeedback" style="font-size:11.5px;color:#fde68a;margin-top:8px"></div>' +
            '</div>' +
          '</div>';

        tpMountSafeTemplateClient(m, '<div class="tp-overlay-backdrop" style="z-index:250" role="dialog" aria-modal="true" aria-label="Konto und Anmeldung" onclick="if(event.target===this)closeAccountModalClient(true)">' +
          '<div class="tp-overlay-card is-wide">' +
            '<div class="tp-overlay-header">' +
              '<h2 class="tp-overlay-title ui-inline" style="margin:0">' + uiIcoClient("user", "ui-ico") + '<span>Konto &amp; Anmeldung</span></h2>' +
              '<button type="button" id="accountModalCloseBtn" class="btn close-slate tp-close-btn" title="Schließen (Esc)" aria-label="Schließen" onclick="closeAccountModalClient(true)">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
            bodyHtml +
          '</div>' +
        '</div>');
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }

        if (typeof refreshServerTgApiConfigStatusClient === "function") {
          refreshServerTgApiConfigStatusClient(false);
        }
        if (!isAuth && activeTab === "telegram" && !isTvDev && !isNativeApk) {
          setTimeout(mountTelegramLoginWidgetClient, 40);
        } else if (!isAuth && activeTab === "password") {
          setTimeout(() => {
            const uInp = document.getElementById("loginUsernameInp");
            if (uInp) {
              if (shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(uInp, false);
              }
              uInp.focus();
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
              m.querySelector(".tp-overlay-card .btn.green") ||
              m.querySelector(".tp-overlay-card .btn.blue") ||
              m.querySelector(".tp-overlay-card .btn.active") ||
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
        try {
          localStorage.setItem(TP_CUSTOM_TG_API_STORAGE_KEY, serializedRec);
        } catch (_lsErr) {}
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
                localStorage.setItem(TP_CUSTOM_TG_API_STORAGE_KEY, JSON.stringify(sanitized));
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
      }
      if (typeof window !== "undefined") {
        window.rerenderMountedTgApiCredsCardsClient = rerenderMountedTgApiCredsCardsClient;
      }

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
        if (!force && (st.fetched || st.fetching)) return;
        st.fetching = true;
        window._tpServerTgApiConfigState = st;
        try {
          let data = null;
          let httpStatus = 0;

          if (window.TelePortKeyring && typeof window.TelePortKeyring.fetchWithKeyringAuth === "function") {
            try {
              const krResp = await window.TelePortKeyring.fetchWithKeyringAuth("/api/tma/vault/config", {
                method: "GET",
                headers: { "Accept": "application/json" }
              });
              httpStatus = krResp ? Number(krResp.status || 0) : 0;
              if (krResp && krResp.ok) {
                data = await krResp.json().catch(() => null);
              }
            } catch (_krErr) {}
          }

          if (!data && httpStatus !== 200 && typeof window.apiFetchJson === "function") {
            try {
              const apiData = await window.apiFetchJson("/api/tma/vault/config", {
                method: "GET",
                headers: { "Accept": "application/json" }
              });
              if (apiData && typeof apiData === "object" && apiData.ok !== false) {
                data = apiData;
                httpStatus = 200;
              }
            } catch (apiErr) {
              httpStatus = Number((apiErr && (apiErr.httpStatus || apiErr.status)) || httpStatus || 0);
            }
          }

          if (!data && httpStatus === 0) {
            const headers = { "Accept": "application/json" };
            try {
              const initData = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData;
              if (initData) headers["X-Telegram-Init-Data"] = String(initData);
            } catch (_e) {}
            const resp = await fetch("/api/tma/vault/config", {
              method: "GET",
              credentials: "include",
              headers
            });
            httpStatus = resp ? Number(resp.status || 0) : 0;
            if (resp && resp.ok) {
              data = await resp.json().catch(() => null);
            }
          }

          if (data && typeof data === "object") {
            window._tpLastWorkerOffline = false;
            const apiIdNum = Number(data.api_id || 0);
            const apiHashStr = String(data.api_hash || "").trim();
            const configured = typeof data.tg_api_configured === "boolean"
              ? data.tg_api_configured
              : Boolean(apiIdNum > 0 && /^[a-fA-F0-9]{32}$/.test(apiHashStr));
            st.tg_api_configured = configured;
            st.server_api_id = configured && apiIdNum > 0 ? apiIdNum : null;
            st.fetched = true;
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
            window._tpLastWorkerOffline = true;
          }
        } catch (_e) {
          // Offline / Worker nicht erreichbar
          window._tpLastWorkerOffline = true;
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

      async function saveCustomTgApiCredsClient(contextId) {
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

        if (saveBtn) saveBtn.disabled = true;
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
          if (saveBtn) saveBtn.disabled = false;
        }
      }

      async function clearCustomTgApiCredsClient(contextId) {
        const fbEl = document.getElementById("tpTgApiFeedback_" + contextId);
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
              (isCustom ? '<button type="button" class="btn danger ui-inline" onclick="clearCustomTgApiCredsClient(\\'' + ctx + '\\')">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Entfernen / zurücksetzen</span></button>' : '') +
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
              '<button type="button" class="btn danger ui-inline" style="padding:5px 10px;font-size:11.5px" onclick="clearCustomTgApiCredsClient(\\'' + ctx + '\\')">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Zurücksetzen</span></button>' +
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
            const v = updateValidation();
            idInp.value = v.cleanId;
            hashInp.value = v.cleanHash;
            if (!v.valid) return;
            saveBtn.disabled = true;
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
              saveBtn.disabled = false;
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
            const trimmed = entries.slice(-45);
            let serialized = JSON.stringify(trimmed);
            while (serialized.length > 220000 && trimmed.length > 8) {
              trimmed.shift();
              serialized = JSON.stringify(trimmed);
            }
            if (serialized.length <= 240000) {
              sessionStorage.setItem(TP_LOCAL_TMDB_SESSION_CACHE_KEY, serialized);
            }
          } catch (_e) {}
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
        try {
          localStorage.setItem(TP_CUSTOM_TMDB_API_STORAGE_KEY, serializedTmdbRec);
        } catch (_lsErr) {}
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
        const flatrate = (deWatch?.flatrate || []).slice(0, 4).map(p => p.provider_name).join(", ") || null;
        const deWatchAll = [
          ...(deWatch?.flatrate || []),
          ...(deWatch?.free || []),
          ...(deWatch?.ads || []),
          ...(deWatch?.rent || []),
          ...(deWatch?.buy || [])
        ];
        const allProviders = Array.from(new Set(deWatchAll.map(p => p.provider_name).filter(Boolean))).join(", ") || flatrate || "";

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
            params.with_companies = Array.from(new Set(companyIds.map(String))).join("|");
          }
          if (excStudios.length > 0 && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
            const excComp = [];
            STUDIO_OPTIONS_CLIENT.filter(st => st && excStudios.includes(st.id)).forEach(st => {
              if (Array.isArray(st.companyIds)) excComp.push(...st.companyIds);
            });
            if (excComp.length > 0) {
              params.without_companies = Array.from(new Set(excComp.map(String))).join("|");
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
                params.with_watch_providers = Array.from(new Set(pIds.map(String))).join("|");
                hasRestrictiveFilter = true;
              }
            }
            if (excP.length > 0) {
              const pIds = [];
              PLATFORM_OPTIONS_CLIENT.filter(pl => pl && excP.includes(pl.id)).forEach(pl => {
                if (Array.isArray(pl.providerIds)) pIds.push(...pl.providerIds);
              });
              if (pIds.length > 0) {
                params.without_watch_providers = Array.from(new Set(pIds.map(String))).join("|");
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
          params.with_genres = Array.from(incGenreIds).join("|");
        }
        if (!showUnreleased && !params["primary_release_date.lte"] && !params["first_air_date.lte"]) {
          if (isMovie) params["primary_release_date.lte"] = todayStr;
          else params["first_air_date.lte"] = todayStr;
        }
        return hasRestrictiveFilter;
      }

      async function fetchLocalTmdbDiscoverFallbackClient(typeCode, genreId, mode, sort, pageNum, companyId, bypassFilters) {
        const tc = typeCode === "s" ? "s" : "m";
        const pathType = tc === "s" ? "tv" : "movie";
        const p = Math.max(1, Number(pageNum) || 1);
        let endpoint = "/discover/" + pathType;
        const params = { language: "de-DE", page: p, include_adult: "false" };

        const sortMap = {
          pop_desc: "popularity.desc",
          pop_asc: "popularity.asc",
          rating_desc: "vote_average.desc",
          rating_asc: "vote_average.asc",
          year_desc: tc === "s" ? "first_air_date.desc" : "primary_release_date.desc",
          year_asc: tc === "s" ? "first_air_date.asc" : "primary_release_date.asc",
          newest: tc === "s" ? "first_air_date.desc" : "primary_release_date.desc",
          oldest: tc === "s" ? "first_air_date.asc" : "primary_release_date.asc",
          title_asc: tc === "s" ? "name.asc" : "title.asc"
        };
        const mStr = String(mode || "trend").toLowerCase();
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

        if (isRandomMode) {
          params.page = p > 1 ? p : (1 + Math.floor(Math.random() * 5));
          params.sort_by = sortMap[effectiveSort] || "popularity.desc";
          params["vote_count.gte"] = 50;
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
          params.sort_by = sortMap[effectiveSort] || (mStr === "top" || mStr === "gems" ? "vote_average.desc" : (mStr === "new" ? (tc === "s" ? "first_air_date.desc" : "primary_release_date.desc") : "popularity.desc"));
          if (mStr === "top" || effectiveSort === "rating_desc" || effectiveSort === "rating_asc") {
            params["vote_count.gte"] = 150;
          } else if (mStr === "secret" || mStr === "gems") {
            params["vote_average.gte"] = 7.2;
            params["vote_count.gte"] = 25;
            params["vote_count.lte"] = 650;
          }
        }

        let data = await tpDirectTmdbFetchJsonClient(endpoint, params, { ttlMs: isRandomMode ? (30 * 1000) : (5 * 60 * 1000) });
        if (isRandomMode && (!data || !Array.isArray(data.results) || data.results.length === 0) && params.page > 1) {
          params.page = 1;
          data = await tpDirectTmdbFetchJsonClient(endpoint, params, { ttlMs: 30 * 1000 });
        }
        if (!data || !Array.isArray(data.results)) return null;
        const items = data.results.map(r => mapLocalTmdbListItemClient(r, tc)).filter(Boolean);
        if (isRandomMode && items.length > 1) {
          for (let i = items.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = items[i];
            items[i] = items[j];
            items[j] = tmp;
          }
        }
        const totalPages = Math.min(500, Math.max(1, Number(data.total_pages || 1)));
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          items,
          totalPages,
          totalResults: Number(data.total_results || items.length),
          hasMore: p < totalPages
        };
      }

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
        return {
          ok: true,
          _fromLocalTmdbFallback: true,
          items,
          persons: persons.slice(0, 6),
          collections: [],
          universes: [],
          studios: [],
          filteredOutCount,
          totalPages,
          totalResults: Number(data.total_results || items.length),
          hasMore: p < totalPages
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

      async function testLocalTmdbKeyFromFormClient(contextId) {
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
        if (testBtn) testBtn.disabled = true;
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
          if (testBtn) testBtn.disabled = false;
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        }
      }

      async function saveLocalTmdbKeyFromFormClient(contextId) {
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
        if (saveBtn) saveBtn.disabled = true;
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
          if (saveBtn) saveBtn.disabled = false;
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        }
      }

      async function removeLocalTmdbKeyFromFormClient(contextId) {
        const fbEl = document.getElementById("tpLocalTmdbFeedback_" + contextId);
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
              (isCustom ? '<button type="button" class="btn danger ui-inline" onclick="removeLocalTmdbKeyFromFormClient(\\'' + ctx + '\\')">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Lokalen Key entfernen</span></button>' : '') +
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
              '<button type="button" class="btn danger ui-inline" style="padding:5px 10px;font-size:11.5px" onclick="removeLocalTmdbKeyFromFormClient(\\'' + ctx + '\\')">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Entfernen</span></button>' +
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

      async function start2faQrSetup() {
        if (authActionInFlight) return;
        const mount = document.getElementById("totpSetupMount");
        const fb = document.getElementById("totpFeedback");
        authActionInFlight = true;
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
            verifyInp.addEventListener("keydown", (ev) => {
              if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
                ev.preventDefault();
                ev.stopPropagation();
                confirm2faSetupEnable();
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
                tpElClient("button", {
                  "class": "btn green",
                  onClick: () => confirm2faSetupEnable()
                }, [tpUiIcoNodeClient("check", "ui-ico-sm"), "Code prüfen & 2FA aktivieren"])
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
        }
      }

      async function confirm2faSetupEnable() {
        if (authActionInFlight) return;
        const inp = document.getElementById("verifyTotpSetupInp");
        const fb = document.getElementById("totpFeedback");
        const code = (inp ? inp.value : "").trim();
        if (!/^\\d{6}$/.test(code)) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Bitte einen gültigen 6-stelligen Zahlencode eingeben."; }
          return;
        }
        authActionInFlight = true;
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
        }
      }

      async function disable2faProtection() {
        if (authActionInFlight) return;
        const inp = document.getElementById("disable2faCodeInp");
        const fb = document.getElementById("totpFeedback");
        const code = (inp ? inp.value : "").trim();
        authActionInFlight = true;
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
        }
      }

      async function submitWebLogin() {
        if (authActionInFlight) return;
        const uInp = document.getElementById("loginUsernameInp");
        const pInp = document.getElementById("loginPasswordInp");
        const tInp = document.getElementById("loginTotpInp");
        const tWrap = document.getElementById("login2faWrap");
        const fb = document.getElementById("loginModalFeedback");
        const username = (uInp ? uInp.value : "").trim();
        const password = pInp ? pInp.value : "";
        const totpCode = (tInp ? tInp.value : "").trim();
        if (!username || !password) {
          if (fb) fb.textContent = "⚠️ Bitte Username und Passwort eingeben.";
          return;
        }
        authActionInFlight = true;
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Prüfe Zugangsdaten..."; }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password, totpCode })
          });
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
          sessionToken = r.sessionToken || "";
          try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
          if (typeof window.saveCachedAuthUserSnapshot === "function") window.saveCachedAuthUserSnapshot(sessionToken, r.user, false);
          state.isAuthenticated = true;
          state.authUser = r.user;
          chatId = String(r.user.telegramId);
          clearClientMediaCaches();
          updateSyncBadge();
          closeAccountModalClient(false);
          if (sessionToken && window.TelePortKeyring && typeof window.TelePortKeyring.authenticateWebSession === "function") {
            window.TelePortKeyring.authenticateWebSession(sessionToken).then((v1Res) => {
              window._tpStatusBannerDismissed = false;
              refreshTeleportStatusAmpelBannerClient();
              if (typeof window.syncTvReceiverLifecycleClient === "function") {
                try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
              }
              if (v1Res && v1Res.ok && !isDeviceLoggedInWithoutFilmKeyClient() && window.TelePortCatalog && typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                return window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
              }
            }).catch(() => {});
          }
          loadDiscover(state.type, state.genreId, state.mode, state.sort);
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          authActionInFlight = false;
        }
      }

      async function submitSaveAccountCredentials() {
        if (authActionInFlight) return;
        const uInp = document.getElementById("setAccUsernameInp");
        const pInp = document.getElementById("setAccPasswordInp");
        const fb = document.getElementById("setAccFeedback");
        const customUsername = (uInp ? uInp.value : "").trim();
        const password = pInp ? pInp.value : "";
        if (!customUsername || password.length < 6) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "⚠️ Username (mind. 3 Zeichen) und Passwort (mind. 6 Zeichen) erforderlich."; }
          return;
        }
        authActionInFlight = true;
        if (fb) { fb.style.color = "#fbbf24"; fb.textContent = "⏳ Verschlüssele Passwort (PBKDF2-SHA256) & sichere Account..."; }
        try {
          const r = await apiFetchJson(API_BASE + "/auth/set-account", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ customUsername, password })
          });
          if (!r || !r.ok) {
            if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + (r?.error || "Speichern fehlgeschlagen."); }
            return;
          }
          if (r.sessionToken) {
            sessionToken = r.sessionToken;
            try { localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
          }
          state.authUser = r.user;
          if (sessionToken && r.user && typeof window.saveCachedAuthUserSnapshot === "function") {
            window.saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(state.hasInitData));
          }
          updateSyncBadge();
          if (fb) { fb.style.color = "#34d399"; fb.textContent = "✅ Account erfolgreich abgesichert! Du kannst dich jetzt von überall (auch ohne Telegram initData) als „" + customUsername + "“ einloggen."; }
        } catch (err) {
          if (fb) { fb.style.color = "#f87171"; fb.textContent = "❌ " + err.message; }
        } finally {
          authActionInFlight = false;
        }
      }

      function logoutWebSession() {
        if (typeof window.unregisterTvPresenceBeforeLogoutClient === "function") {
          try { window.unregisterTvPresenceBeforeLogoutClient(); } catch (_e) {}
        }
        sessionToken = "";
        if (typeof rawLaunchToken !== "undefined") rawLaunchToken = "";
        try { localStorage.removeItem("tma_session_token"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_session"); } catch (e) {}
        try { localStorage.removeItem("tp_v1_session_token"); } catch (e) {}
        try { localStorage.removeItem("tma_auth_user_v1"); } catch (e) {}
        try { sessionStorage.removeItem("tma_launch_token"); } catch (e) {}
        stopDeviceOnboardingTimersClient();
        _tpDeviceOnboardingState.activeOption = "none";
        _tpDeviceOnboardingState.pairingState = null;
        _tpDeviceOnboardingState.pairingBusy = false;
        _tpDeviceOnboardingState.pairingError = "";
        _tpDeviceOnboardingState.importOpen = false;
        _tpDeviceOnboardingState.importMsg = "";
        _tpDeviceOnboardingState.waitMsg = "";
        _tpDeviceOnboardingState.waitLastCheckedAt = 0;
        if (window.TelePortKeyring && typeof window.TelePortKeyring.setSessionToken === "function") {
          try { window.TelePortKeyring.setSessionToken(""); } catch (_e) {}
        }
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
        if (typeof backupImportJob === "object" && backupImportJob && backupImportJob.running) {
          backupImportJob.running = false;
          backupImportJob.paused = true;
        }
        if (!rawInitData) {
          state.isAuthenticated = false;
          state.authUser = null;
          chatId = "guest";
          if (typeof savedKeysSet !== "undefined" && savedKeysSet && typeof savedKeysSet.clear === "function") savedKeysSet.clear();
          if (window.TelePortKeyring && typeof window.TelePortKeyring.clearUserSession === "function") {
            try { window.TelePortKeyring.clearUserSession().catch(() => {}); } catch (_e) {}
          }
          if (window.TelePortCatalog && typeof window.TelePortCatalog.clearUserSessionState === "function") {
            try { window.TelePortCatalog.clearUserSessionState().catch(() => {}); } catch (_e) {}
          }
        }
        savedKeysHydratedChatId = "";
        settingsHydratedChatId = "";
        if (typeof window.invalidateClientWishlistCache === "function") window.invalidateClientWishlistCache();
        window._lastAdminOverviewCache = null;
        window._adminReportsCache = [];
        window._adminBackupPlaylistsByChatId = {};
        if (typeof stopFloatingImportStatusPolling === "function") stopFloatingImportStatusPolling();
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        clearClientMediaCaches();
        if (typeof rerenderMountedTgApiCredsCardsClient === "function") {
          try { rerenderMountedTgApiCredsCardsClient(); } catch (_e) {}
        }
        updateSyncBadge();
        closeAccountModalClient(false);
        goHome();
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
        if (btn) btn.disabled = true;
        if (fb) fb.textContent = "⏳ Lösche Session, Schlüsselbund & lokalen Cache…";
        try {
          if (typeof window.unregisterTvPresenceBeforeLogoutClient === "function") {
            try { window.unregisterTvPresenceBeforeLogoutClient(); } catch (_e) {}
          }
          try {
            if (window.TelePortKeyring && typeof window.TelePortKeyring.clearAllLocalData === "function") {
              await window.TelePortKeyring.clearAllLocalData();
            } else if (window.TelePortKeyring && typeof window.TelePortKeyring.clearUserSession === "function") {
              await window.TelePortKeyring.clearUserSession();
            }
          } catch (_e) {}
          try {
            if (window.TelePortCatalog && typeof window.TelePortCatalog.clearUserSessionState === "function") {
              await window.TelePortCatalog.clearUserSessionState();
            }
          } catch (_e) {}
          try {
            const tgWebApp = window.Telegram && window.Telegram.WebApp;
            if (tgWebApp && tgWebApp.SecureStorage && typeof tgWebApp.SecureStorage.clear === "function") {
              await new Promise((resolve) => {
                try { tgWebApp.SecureStorage.clear(() => resolve()); } catch (_e) { resolve(); }
                setTimeout(resolve, 400);
              });
            }
            if (tgWebApp && tgWebApp.DeviceStorage && typeof tgWebApp.DeviceStorage.clear === "function") {
              await new Promise((resolve) => {
                try { tgWebApp.DeviceStorage.clear(() => resolve()); } catch (_e) { resolve(); }
                setTimeout(resolve, 400);
              });
            }
          } catch (_e) {}
          try { localStorage.clear(); } catch (_e) {}
          try { sessionStorage.clear(); } catch (_e) {}
          try {
            const dbNames = new Set([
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
                setTimeout(resolve, 600);
              } catch (_e) {
                resolve();
              }
            }));
            await Promise.all(deletions);
          } catch (_e) {}
          try {
            if (window.caches && typeof window.caches.keys === "function") {
              const keys = await window.caches.keys();
              await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
            }
          } catch (_e) {}
          if (fb) fb.textContent = "✅ Alles lokal zurückgesetzt — lade TelePort sauber neu…";
          setTimeout(() => {
            try {
              window.location.replace(window.location.origin + "/");
            } catch (_e) {
              window.location.href = "/";
            }
          }, 250);
        } catch (err) {
          if (btn) btn.disabled = false;
          if (fb) fb.textContent = "❌ Fehler beim Zurücksetzen: " + String(err && err.message ? err.message : err);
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

      // Clientseitiger Instant-Cache (5 Min TTL für Staffeln/Ähnliche, 15 Min + localStorage für die letzten 12 Titel-Details)
      const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
      const CLIENT_DETAILS_TTL_MS = 15 * 60 * 1000;
      const CLIENT_DETAILS_CACHE_MAX = 24;
      const CLIENT_SEASON_CACHE_MAX = 18;
      const PERSISTENT_DETAILS_CACHE_KEY = "tma_details_cache_v1";
      const PERSISTENT_DETAILS_MAX = 10;
      const PERSISTENT_DETAILS_MAX_BYTES = 140000;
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
            let slice = fresh.slice(-PERSISTENT_DETAILS_MAX);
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
          } catch (_e) {}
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

      // Prüft strikt, ob der aktuelle Nutzer VIP-Mitglied (oder Admin) oder ein authentifizierter TelePort-V1-Nutzer ist:
      // Qualitäten & Streams werden ausschließlich VIP-Mitgliedern bzw. freigeschalteten V1-Geräten angezeigt!
      function isCurrentUserVip() {
        if (state && state.isAuthenticated && state.authUser && (state.authUser.isVip || state.authUser.isAdmin)) {
          return true;
        }
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasUserPrivateKey === "function" && window.TelePortKeyring.hasUserPrivateKey()) return true;
            const v1Tok = typeof window.TelePortKeyring.getSessionToken === "function" ? String(window.TelePortKeyring.getSessionToken() || "") : "";
            if (v1Tok.startsWith("tp1s.")) return true;
            if (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" && window.TelePortKeyring.getAllLiveAppKeysMap().size > 0) return true;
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

      function saveModalReturnFocusTarget(typeCode, id) {
        const modalEl = document.getElementById("modalRoot");
        const modalAlreadyOpen = Boolean(modalEl && modalEl.firstElementChild);
        if (!modalAlreadyOpen) {
          lastModalTriggerKey = (typeCode && id) ? (typeCode + "_" + id) : "";
          lastModalTriggerEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : null;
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
        } else if (typeCode && id) {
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
        const isHeroEffHidden = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        const allowDetailCloseFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (!allowDetailCloseFocus) {
          lastModalHeroReturnId = "";
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
          return;
        }
        if (lastModalHeroReturnId && !heroCurtainScrolledToCatalog && !isHeroEffHidden) {
          const heroReturnBtn = document.getElementById(lastModalHeroReturnId) || document.getElementById("heroBtnDetails");
          lastModalHeroReturnId = "";
          if (heroReturnBtn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(heroReturnBtn, false);
            return;
          }
        }
        lastModalHeroReturnId = "";
        if (lastModalTriggerEl && document.body.contains(lastModalTriggerEl) && lastModalTriggerEl.closest && lastModalTriggerEl.closest(".hero") && !heroCurtainScrolledToCatalog && !isHeroEffHidden) {
          const heroDetailsBtn = document.getElementById("heroBtnDetails") || lastModalTriggerEl;
          if (typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(heroDetailsBtn, false);
            return;
          }
        }
        if (lastModalTriggerKey) {
          const cardEl = document.querySelector('.card[data-card-key="' + lastModalTriggerKey + '"]');
          if (cardEl && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(cardEl)) && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(cardEl, true);
            return;
          }
        }
        if (lastModalTriggerEl && document.body.contains(lastModalTriggerEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(lastModalTriggerEl)) && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(lastModalTriggerEl, true);
          return;
        }
        if (typeof focusFirstResultCard === "function") {
          focusFirstResultCard(false);
        }
      }

      let recentViewedList = (function() {
        try {
          const r = JSON.parse(localStorage.getItem("tma_recent_viewed") || "[]");
          return Array.isArray(r) ? r.slice(0, 40) : [];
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
        const mappedItems = mapV1WatchlistRecordsToUiItemsClient(activeRecords);
        state.cachedWishlistItems = mappedItems;
        state.cachedWishlistFolders = [];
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
        recentViewedList = [entry, ...recentViewedList.filter(x => !(x.id === entry.id && x.type === entry.type))].slice(0, 40);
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
            try { localStorage.setItem("tma_recent_viewed", JSON.stringify(recentViewedList)); } catch (_e) {}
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
        const v1WlCount = (window.TelePortCatalog && typeof window.TelePortCatalog.getActiveWatchlist === "function")
          ? window.TelePortCatalog.getActiveWatchlist().length
          : -1;
        const wlCount = v1WlCount >= 0
          ? v1WlCount
          : ((Array.isArray(state.cachedWishlistItems) && state.cachedWishlistItems.length > 0)
              ? state.cachedWishlistItems.length
              : savedKeysSet.size);
        const recCount = Array.isArray(recentViewedList) ? recentViewedList.length : 0;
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
        if (isRightMenuTvModeClient()) return 24;
        if (typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) return 28;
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
        if (state.rmAzExpanded === undefined) state.rmAzExpanded = !isRightMenuTvModeClient();
      }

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
          const allItems = Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : [];
          const folders = Array.isArray(state.cachedWishlistFolders) ? state.cachedWishlistFolders : [];
          const disabledFolderIds = new Set(folders.filter(f => f.enabled === false).map(f => f.id));
          rawList = allItems.filter(i => i && (!i.folderId || !disabledFolderIds.has(i.folderId)));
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

        return { items: list, totalRaw: rawList.length, rawList };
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

      function canTriggerSideMenuEdgeHoverClient() {
        if (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus())) return false;
        if (document.body && document.body.classList.contains("in-hero-slider")) return false;
        if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        if (document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        if (document.getElementById("modalRoot")?.firstElementChild) return false;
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
        if (document.getElementById("modalRoot")?.firstElementChild) return;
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
        if (state.sidebarOpen && typeof closeFilterSidebar === "function") {
          closeFilterSidebar(true);
        }
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !elev.contains(currentSpatialEl) && document.body.contains(currentSpatialEl)) {
          if (typeof lastElevatorReturnEl !== "undefined" && !lastElevatorReturnEl) {
            lastElevatorReturnEl = currentSpatialEl;
          }
        }
        window.__rmDismissedUntil = 0;
        elev.classList.remove("is-dismissed");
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
        syncTelegramBackButtonClient();
      }

      function closeRightMenuOverlayClient(ev = null, suppressHoverUntilLeave = true) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const elev = document.getElementById("tvQuickJumpElevator");
        const wasOpen = Boolean(
          elev && (
            elev.classList.contains("has-subpanel") ||
            elev.classList.contains("is-visible") ||
            elev.classList.contains("is-hover-expanded")
          )
        );
        state.rightMenuTab = null;
        if (elev) {
          elev.classList.remove("has-subpanel", "is-visible", "is-hover-expanded");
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
        syncTelegramBackButtonClient();
      }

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
          if (document.getElementById("modalRoot")?.firstElementChild) return true;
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

        document.addEventListener("touchstart", (ev) => {
          swipe = null;
          if (!ev.touches || ev.touches.length !== 1) return;
          const t = ev.touches[0];
          const x = t.clientX;
          const y = t.clientY;
          const vw = window.innerWidth || document.documentElement.clientWidth || 0;
          const vh = window.innerHeight || document.documentElement.clientHeight || 0;
          if (vw <= 0 || vh <= 0) return;

          const sbDrawer = document.getElementById("filterSidebarDrawer");
          const isLeftOpen = Boolean((state && state.sidebarOpen) || (sbDrawer && sbDrawer.classList.contains("open")));
          const elev = document.getElementById("tvQuickJumpElevator");
          const isRightOpen = Boolean(
            elev &&
            !elev.classList.contains("is-dismissed") &&
            (elev.classList.contains("has-subpanel") || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded"))
          );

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

          // Fall 3: Keine Sidebar offen -> Öffnen nur aus der schmalen Randzone (<= 30px) & im sicheren Vertikalbereich
          if (y < TOP_SAFE_Y || y > vh - BOTTOM_SAFE_MARGIN) return;
          if (hasBlockingOverlayForEdgeOpen()) return;
          const target = ev.target;
          if (target && target.closest && target.closest("#heroStageEl, .hero, #topUnifiedBar")) return;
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
            if (absDx < ANGLE_LOCK_MIN_MOVE && absDy < ANGLE_LOCK_MIN_MOVE) return;
            const wantsRight = swipe.mode === "open-left" || swipe.mode === "close-right";
            const rightDir = wantsRight ? (dx > 0) : (dx < 0);
            if (!rightDir || absDx < absDy * MIN_HORIZ_RATIO) {
              swipe.aborted = true;
              return;
            }
            swipe.lockedHorizontal = true;
          } else {
            // Auch nach dem Lock muss die Richtung klar horizontal bleiben
            if (absDx < absDy * 1.45) {
              swipe.aborted = true;
            }
          }
        }, { passive: true });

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

          if (cur.mode === "open-left") {
            if (dx > 0 && (absDx >= OPEN_MIN_DX || (absDx >= OPEN_FLICK_DX && velocity >= OPEN_FLICK_VEL))) {
              if (!state.sidebarOpen && !hasBlockingOverlayForEdgeOpen() && typeof toggleFilterSidebar === "function") {
                if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
                toggleFilterSidebar();
              }
            }
          } else if (cur.mode === "open-right") {
            if (dx < 0 && (absDx >= OPEN_MIN_DX || (absDx >= OPEN_FLICK_DX && velocity >= OPEN_FLICK_VEL))) {
              if (!hasBlockingOverlayForEdgeOpen() && typeof openRightMenuOverlayClient === "function") {
                if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
                openRightMenuOverlayClient(true);
              }
            }
          } else if (cur.mode === "close-left") {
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
          } else if (cur.mode === "close-right") {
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
        const resetBtn = document.getElementById("rmHeaderResetBtn");
        const hasManualYear = Boolean(state.rmYear && String(state.rmYear).trim().length > 0);
        const hasEra = Boolean(state.rmEra && !hasManualYear);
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
        if (resetBtn) {
          resetBtn.style.display = hasActiveRightMenuFiltersClient() ? "inline-flex" : "none";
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
        if (field === "rmEra") {
          state.rmEra = String(val || "");
          if (state.rmEra) {
            state.rmYear = "";
          }
          renderRightMenuSubPanelContentClient(false);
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
        state[field] = val;
        if (onlyRefreshEntries) {
          syncRightMenuTimeFilterDomClient();
          renderRightMenuSubPanelEntriesOnlyClient();
        } else {
          renderRightMenuSubPanelContentClient(false);
        }
      }

      async function deleteWishlistItemFromRightMenuClient(ev, uid) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (!uid) return;
        if (typeof deleteSavedUid === "function") {
          await deleteSavedUid(uid);
          syncRightMenuBadgesClient();
          if (state.rightMenuTab === "wishlist") {
            renderRightMenuSubPanelContentClient(false);
          }
        }
      }

      function openItemFromRightMenuClient(tc, id) {
        closeRightMenuOverlayClient(null, true);
        openDetails(tc, Number(id), false);
      }

      function buildRightMenuSingleEntryHtmlClient(it, tabMode, isTvMode) {
        const thumbUrl = resolvePosterUrlClient(it.poster, isTvMode ? "w92" : "w185", "");
        const typeBadge = it.tc === "s" ? "📺 Serie" : "🎬 Film";
        const ratingBadge = it.ratingNum > 0 ? ('<span style="color:#fbbf24;font-weight:800">★ ' + it.ratingNum.toFixed(1) + '</span>') : '';
        const fskBadge = it.fskLabel ? ('<span style="padding:1px 5px;border-radius:4px;background:rgba(148,163,184,0.18);border:1px solid rgba(148,163,184,0.3);font-size:10px">' + esc(it.fskLabel) + '</span>') : '';
        const epBadge = it.epCount > 0 ? ('<span style="color:#38bdf8;font-size:10.5px;font-weight:700">• ' + it.epCount + ' Flg.</span>') : '';
        const rmKey = String(it.uid || (it.tc + "_" + Number(it.targetId)));
        let rightActionsHtml = "";
        if (!isTvMode) {
          const delActionHtml = tabMode === "wishlist"
            ? ('<button type="button" class="btn danger rm-entry-del-btn" onclick="deleteWishlistItemFromRightMenuClient(event,\\'' + escJs(it.uid) + '\\')" title="Aus Merkliste entfernen" aria-label="Aus Merkliste entfernen">' + uiIcoClient("trash", "ui-ico-xs") + '</button>')
            : ('<button type="button" class="btn danger rm-entry-del-btn" onclick="removeRecentViewedItem(event,\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ')" title="Aus Verlauf entfernen" aria-label="Aus Verlauf entfernen">' + uiIcoClient("x", "ui-ico-xs") + '</button>');
          rightActionsHtml =
            '<div style="display:flex;align-items:center;gap:5px;flex-shrink:0">' +
              '<button type="button" class="btn rm-entry-play-btn" onclick="event.stopPropagation();closeRightMenuOverlayClient(null,true);playInstantTrailerFromCard(event,\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ',\\'' + escJs(it.title) + '\\',\\'' + escJs(it.poster || "") + '\\')" title="Trailer direkt abspielen" aria-label="Trailer direkt abspielen">' + uiIcoClient("play", "ui-ico-xs") + '</button>' +
              delActionHtml +
            '</div>';
        }
        return '<div class="rm-entry-card" role="button" tabindex="0" data-rm-key="' + esc(rmKey) + '" data-rm-tc="' + esc(it.tc) + '" data-rm-id="' + Number(it.targetId) + '" data-rm-uid="' + esc(it.uid || "") + '" data-rm-title="' + esc(it.title || "") + '" data-rm-poster="' + esc(it.poster || "") + '" onclick="openItemFromRightMenuClient(\\'' + escJs(it.tc) + '\\',' + Number(it.targetId) + ')">' +
          '<div style="display:flex;align-items:center;gap:9px;min-width:0;flex:1">' +
            (thumbUrl
              ? '<img src="' + esc(thumbUrl) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="width:36px;height:52px;object-fit:cover;border-radius:6px;flex-shrink:0;background:var(--bg-elevated)" />'
              : '<div style="width:36px;height:52px;border-radius:6px;background:var(--bg-elevated);display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0">' + (it.tc === "s" ? "📺" : "🎬") + '</div>') +
            '<div style="min-width:0;flex:1">' +
              '<div style="font-size:12.5px;font-weight:800;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(it.title) + '</div>' +
              '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:3px;font-size:11px;color:var(--muted)">' +
                '<span>' + typeBadge + '</span>' +
                (it.yearStr ? '<span>• ' + esc(it.yearStr) + '</span>' : '') +
                ratingBadge +
                fskBadge +
                epBadge +
              '</div>' +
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
          return '<div style="padding:18px 12px;text-align:center;color:var(--text-muted);font-size:12px;background:var(--bg-elevated);border-radius:10px;border:1px dashed var(--border-subtle)">' +
            (tabMode === "wishlist"
              ? (isTelePortV1WatchlistAccessAllowedClient() ? 'Keine passenden Einträge in deiner Merkliste gefunden.' : '🔒 Richte dein TelePort-V1-Gerät ein oder logge dich ein, um deine Merkliste zu nutzen.')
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
          countEl.textContent = items.length + " / " + totalRaw;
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
        const showAzStrip = !isTvMode || Boolean(state.rmAzExpanded) || curLetter !== "ALL";
        const azSectionHtml = isTvMode
          ? (
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                '<button type="button" id="rmAzToggleBtn" class="btn rm-az-toggle-btn" style="padding:3px 8px;font-size:10.5px" onclick="toggleRightMenuAzStripClient()">' +
                  'A–Z' + (curLetter !== "ALL" ? (' (' + esc(curLetter) + ')') : '') + (showAzStrip ? ' ▴' : ' ▾') +
                '</button>' +
              '</div>' +
              (showAzStrip
                ? '<div class="rm-az-strip">' +
                    azLetters.map(ltr =>
                      '<button type="button" data-rm-letter="' + esc(ltr) + '" class="rm-az-chip ' + (curLetter === ltr ? 'active' : '') + '" onclick="setRightMenuFilterFieldClient(\\'rmLetter\\',\\'' + ltr + '\\')">' + (ltr === "ALL" ? "Alle" : ltr) + '</button>'
                    ).join("") +
                  '</div>'
                : '')
            )
          : (
              '<div class="rm-az-strip">' +
                azLetters.map(ltr =>
                  '<button type="button" data-rm-letter="' + esc(ltr) + '" class="rm-az-chip ' + (curLetter === ltr ? 'active' : '') + '" onclick="setRightMenuFilterFieldClient(\\'rmLetter\\',\\'' + ltr + '\\')">' + (ltr === "ALL" ? "Alle" : ltr) + '</button>'
                ).join("") +
              '</div>'
            );

        tpMountSafeTemplateClient(subPanel,
          '<div class="sidebar-subpanel-top" style="flex-shrink:0">' +
            '<div class="sidebar-subpanel-title">' +
              uiIcoClient(isWishlist ? "bookmark" : "clock", "ui-ico-sm") +
              '<span>' + (isWishlist ? 'Merkliste' : 'Zuletzt gesehen') + '</span>' +
              '<span id="rmHeaderCountBadge" class="tv-elev-count-badge">' + items.length + ' / ' + totalRaw + '</span>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              (isWishlist
                ? '<button type="button" id="rmSubFullViewBtn" class="btn blue" style="padding:3px 8px;font-size:10.5px" onclick="closeRightMenuOverlayClient(event,true);loadWishlist(\\'root\\')" title="Komplette Merkliste & Playlisten-Verwaltung im Hauptfenster öffnen">' + uiIcoClient("folder", "ui-ico-xs") + 'Vollansicht</button>'
                : (totalRaw > 0 ? '<button type="button" id="rmSubClearRecentBtn" class="btn danger" style="padding:3px 8px;font-size:10.5px" onclick="clearAllRecentViewed()" title="Gesamten Verlauf leeren">' + uiIcoClient("trash", "ui-ico-xs") + 'Leeren</button>' : '')) +
              '<button type="button" id="rmHeaderResetBtn" class="btn danger" style="padding:3px 8px;font-size:10.5px;display:' + (hasActiveFilter ? 'inline-flex' : 'none') + '" onclick="resetRightMenuFiltersClient()" title="Alle Sortierungen & Filter zurücksetzen">' + uiIcoClient("reset", "ui-ico-xs") + 'Reset</button>' +
              '<button type="button" id="rmSubBackBtn" class="btn" onclick="closeRightMenuSubPanelClient(true)" title="Panel schließen (Pfeil rechts)">Übersicht<svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>' +
            '</div>' +
          '</div>' +
          '<div class="rm-filter-panel">' +
            '<div class="rm-filter-row">' +
              '<select id="rmSortSelect" class="rm-ctrl-select" style="flex:1 1 175px" onchange="setRightMenuFilterFieldClient(\\'rmSort\\',this.value)" title="Sortierung wählen">' +
                '<option value="added_desc"' + (state.rmSort === "added_desc" ? " selected" : "") + '>Hinzugefügt: Neueste zuerst</option>' +
                '<option value="added_asc"' + (state.rmSort === "added_asc" ? " selected" : "") + '>Hinzugefügt: Älteste zuerst</option>' +
                '<option value="rating_desc"' + (state.rmSort === "rating_desc" ? " selected" : "") + '>TMDb-Bewertung (Höchste)</option>' +
                '<option value="rating_asc"' + (state.rmSort === "rating_asc" ? " selected" : "") + '>TMDb-Bewertung (Niedrigste)</option>' +
                '<option value="year_desc"' + (state.rmSort === "year_desc" ? " selected" : "") + '>Erscheinungsjahr (Neueste)</option>' +
                '<option value="year_asc"' + (state.rmSort === "year_asc" ? " selected" : "") + '>Erscheinungsjahr (Älteste)</option>' +
                '<option value="title_asc"' + (state.rmSort === "title_asc" ? " selected" : "") + '>Alphabetisch (A–Z)</option>' +
                '<option value="title_desc"' + (state.rmSort === "title_desc" ? " selected" : "") + '>Alphabetisch (Z–A)</option>' +
              '</select>' +
              '<select id="rmTypeSelect" class="rm-ctrl-select" onchange="setRightMenuFilterFieldClient(\\'rmType\\',this.value)" title="Nach Film oder Serie filtern">' +
                '<option value="all"' + (state.rmType === "all" ? " selected" : "") + '>Alle Typen</option>' +
                '<option value="m"' + (state.rmType === "m" ? " selected" : "") + '>Filme</option>' +
                '<option value="s"' + (state.rmType === "s" ? " selected" : "") + '>Serien</option>' +
              '</select>' +
              '<select id="rmFskSelect" class="rm-ctrl-select" onchange="setRightMenuFilterFieldClient(\\'rmFsk\\',this.value)" title="Nach FSK-Altersfreigabe filtern">' +
                '<option value="ALL"' + (state.rmFsk === "ALL" ? " selected" : "") + '>Alle FSK</option>' +
                '<option value="0"' + (state.rmFsk === "0" ? " selected" : "") + '>FSK 0</option>' +
                '<option value="6"' + (state.rmFsk === "6" ? " selected" : "") + '>FSK 6</option>' +
                '<option value="12"' + (state.rmFsk === "12" ? " selected" : "") + '>FSK 12</option>' +
                '<option value="16"' + (state.rmFsk === "16" ? " selected" : "") + '>FSK 16</option>' +
                '<option value="18"' + (state.rmFsk === "18" ? " selected" : "") + '>FSK 18</option>' +
                '<option value="?"' + (state.rmFsk === "?" ? " selected" : "") + '>FSK ?</option>' +
              '</select>' +
            '</div>' +
            '<div class="rm-filter-row">' +
              '<div class="rm-time-filter-group">' +
                '<select id="rmEraSelect" class="rm-ctrl-select ' + (hasActiveEra ? 'rm-ctrl-active' : (hasManualYear ? 'rm-ctrl-superseded' : '')) + '" onchange="setRightMenuFilterFieldClient(\\'rmEra\\',this.value)" title="' + (hasManualYear ? 'Epoche automatisch deaktiviert (manuelles Jahr aktiv) – Epoche wählen zum Umschalten' : 'Epoche / Jahrzehnt auswählen (deaktiviert manuelles Jahr automatisch)') + '">' +
                  '<option value=""' + (!hasActiveEra ? " selected" : "") + '>Epoche (Alle)</option>' +
                  eraCatalog.map(er => {
                    const cnt = rawYears.filter(y => y >= er.min && y <= er.max).length;
                    const suffix = cnt > 0 ? (" (" + cnt + ")") : "";
                    return '<option value="' + esc(er.id) + '"' + (hasActiveEra && state.rmEra === er.id ? ' selected' : '') + '>' + esc(er.label) + suffix + '</option>';
                  }).join("") +
                '</select>' +
                '<div class="rm-year-input-wrap">' +
                  '<input id="rmYearInput" type="text" inputmode="numeric" maxlength="4" aria-label="Erscheinungsjahr"' + (isTvMode ? '' : ' list="rmAvailableYearsList"') + ' class="rm-ctrl-input ' + (hasManualYear ? 'rm-ctrl-active' : (hasActiveEra ? 'rm-ctrl-superseded' : '')) + '" style="width:82px;padding-right:22px" placeholder="od. Jahr..." value="' + esc(state.rmYear || "") + '" oninput="setRightMenuFilterFieldClient(\\'rmYear\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();clearRightMenuManualYearClient(event);}" title="Exaktes Erscheinungsjahr eingeben (z. B. 2024 – deaktiviert Epoche automatisch)" />' +
                  '<button type="button" id="rmYearClearBtn" class="rm-year-clear-btn" style="display:' + (hasManualYear ? 'inline-flex' : 'none') + '" onclick="clearRightMenuManualYearClient(event)" title="Manuelles Jahr löschen" aria-label="Manuelles Jahr löschen"><svg class="ui-ico" style="width:9.5px;height:9.5px;stroke-width:2.5" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
                '</div>' +
                (isTvMode ? '' : ('<datalist id="rmAvailableYearsList">' + availableYears.map(y => '<option value="' + y + '"></option>').join("") + '</datalist>')) +
              '</div>' +
              '<div style="display:inline-flex;align-items:center;gap:4px;background:var(--bg-elevated);padding:2px 6px;border-radius:7px;border:1px solid rgba(148,163,184,0.22)">' +
                '<span style="font-size:10.5px;color:#fbbf24;font-weight:800">★</span>' +
                '<input id="rmMinRatingInput" type="number" aria-label="Mindest-Bewertung" class="rm-ctrl-input" style="width:48px;padding:2px 4px;border:none;background:transparent" min="0" max="10" step="0.5" placeholder="Min" value="' + esc(state.rmMinRating !== undefined && state.rmMinRating !== null ? String(state.rmMinRating) : "") + '" oninput="setRightMenuFilterFieldClient(\\'rmMinRating\\',this.value,true)" title="Mindest-Bewertung (0.0 – 10.0)" />' +
                '<span style="font-size:10px;color:var(--muted)">–</span>' +
                '<input id="rmMaxRatingInput" type="number" aria-label="Maximal-Bewertung" class="rm-ctrl-input" style="width:48px;padding:2px 4px;border:none;background:transparent" min="0" max="10" step="0.5" placeholder="Max" value="' + esc(state.rmMaxRating !== undefined && state.rmMaxRating !== null ? String(state.rmMaxRating) : "") + '" oninput="setRightMenuFilterFieldClient(\\'rmMaxRating\\',this.value,true)" title="Maximal-Bewertung (0.0 – 10.0)" />' +
              '</div>' +
              '<input id="rmQueryInput" type="search" inputmode="search" autocomplete="off" aria-label="Titel filtern" class="rm-ctrl-input" style="flex:1 1 110px;min-width:95px" placeholder="Titel filtern..." value="' + esc(state.rmQuery || "") + '" oninput="setRightMenuFilterFieldClient(\\'rmQuery\\',this.value,true)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';setRightMenuFilterFieldClient(\\'rmQuery\\',\\'\\',true);}" title="Einträge nach Titel durchsuchen" />' +
            '</div>' +
            azSectionHtml +
          '</div>' +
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
        const sz = /^(?:w\\d+|h\\d+|original)$/i.test(rawSz) ? rawSz : "w342";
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
      function toggleSeriesEpisodesDrawerClient(ev, drawerId) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const box = document.getElementById("epDrawer_" + drawerId);
        const icon = document.getElementById("epDrawerIcon_" + drawerId);
        if (!box) return;
        const isHidden = box.style.display === "none";
        box.style.display = isHidden ? "flex" : "none";
        if (icon) icon.textContent = isHidden ? "▴" : "▾";
        const triggerBtn = ev && ev.currentTarget && typeof ev.currentTarget.setAttribute === "function"
          ? ev.currentTarget
          : (icon && icon.closest ? icon.closest("button") : null);
        if (triggerBtn) triggerBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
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
          heroWlBtn.classList.toggle("saved", Boolean(isSaved));
          heroWlBtn.replaceChildren(
            tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
              tpSvgElClient("path", { d: isSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
            ]),
            document.createTextNode(isSaved ? "Gespeichert" : "Speichern")
          );
          heroWlBtn.setAttribute("title", isSaved ? "Aus deiner Merkliste entfernen" : "Direkt in deiner Merkliste speichern");
        }
        // Detail-Modal Buttons mitsynchronisieren, falls Modal für diesen Titel aktuell geöffnet ist
        if (state && state.activeDetails && String(state.activeDetails.id) === String(id) && state.activeDetails.typeCode === normType) {
          state.activeDetails.isSaved = Boolean(isSaved);
          const modalBtn = document.getElementById("modalWishlistBtn");
          if (modalBtn) {
            modalBtn.classList.add("detail-btn-glass");
            modalBtn.classList.toggle("saved", Boolean(isSaved));
            modalBtn.replaceChildren(
              tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: isSaved ? "M20 6 9 17l-5-5" : "M12 5v14M5 12h14" })
              ]),
              document.createTextNode(isSaved ? "Gespeichert" : "Speichern")
            );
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

      function buildClientWishlistMetaPayload(typeCode, id, fallbackTitle = "") {
        const normType = typeCode === "s" ? "s" : "m";
        const idStr = String(id || "").trim();
        const keyPrefix = normType + "_" + idStr + "_";
        let src = null;
        if (state && state.activeDetails && String(state.activeDetails.id) === idStr && state.activeDetails.typeCode === normType) {
          src = state.activeDetails;
        }
        if (!src && typeof clientDetailsCache !== "undefined") {
          for (const [cKey, cVal] of clientDetailsCache.entries()) {
            if (cKey.startsWith(keyPrefix) && cVal && cVal.data && cVal.data.title) {
              src = cVal.data;
              break;
            }
          }
        }
        if (!src && state) {
          const pools = [state.items, state.heroSlides, state.similarItems, state.collectionItems, state.universeItems];
          for (let p = 0; p < pools.length && !src; p++) {
            const arr = pools[p];
            if (!Array.isArray(arr)) continue;
            for (let i = 0; i < arr.length; i++) {
              const it = arr[i];
              if (!it || String(it.id) !== idStr) continue;
              const itType = typeof resolveHeroSlideTypeCodeClient === "function"
                ? resolveHeroSlideTypeCodeClient(it)
                : ((it.media_type === "tv" || it.media_type === "s" || it.typeCode === "s" || Boolean(it.first_air_date && !it.release_date))
                  ? "s"
                  : ((it.media_type === "movie" || it.media_type === "m" || it.typeCode === "m") ? "m" : (state && state.type === "s" ? "s" : "m")));
              if (itType === normType) {
                src = it;
                break;
              }
            }
          }
        }
        const title = String(src?.title || src?.name || fallbackTitle || "").trim();
        if (!title) return null;
        const rawDate = String(src?.releaseDate || src?.release_date || src?.first_air_date || src?.year || "").trim();
        const year = rawDate ? rawDate.slice(0, 4) : "K. A.";
        const vote = Number(src?.vote || src?.vote_average || src?.rating || 0);
        const poster = String(src?.poster_path || src?.external_poster_url || src?.poster || "").trim();
        let genres = "";
        if (typeof src?.genres === "string") {
          genres = src.genres.trim();
        } else if (Array.isArray(src?.genres)) {
          genres = src.genres.map((g) => (typeof g === "string" ? g : (g && g.name ? g.name : ""))).filter(Boolean).join(", ");
        }
        return {
          title: title.slice(0, 180),
          year: year.slice(0, 16),
          fsk: String(src?.fsk || "").trim().slice(0, 32),
          vote_average: Number.isFinite(vote) && vote > 0 ? Math.min(10, Math.max(0, vote)) : 0,
          poster_path: poster.slice(0, 240),
          genres: genres.slice(0, 160)
        };
      }

      const wishlistTogglesInFlight = new Set();

      async function quickToggleCardWishlist(ev, typeCode, id, titleText) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        const isLocalZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
          typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
          window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (!isTelePortV1WatchlistAccessAllowedClient()) { openAccountModal(); return; }

        const normType = (typeCode === "s" || typeCode === "tv" || typeCode === "series") ? "s" : "m";
        const canonicalMediaId = toCanonicalMediaIdClient(normType, id);
        if (wishlistTogglesInFlight.has(canonicalMediaId)) return;
        wishlistTogglesInFlight.add(canonicalMediaId);

        const matchesWlType = (obj) => {
          if (!obj || String(obj.id) !== String(id)) return false;
          const objTc = typeof resolveHeroSlideTypeCodeClient === "function"
            ? resolveHeroSlideTypeCodeClient(obj)
            : ((obj.typeCode === "s" || obj.media_type === "tv" || obj.media_type === "s" || (obj.first_air_date && !obj.release_date))
              ? "s"
              : ((obj.typeCode === "m" || obj.media_type === "movie" || obj.media_type === "m") ? "m" : state.type));
          return objTc === normType;
        };
        const matchedHeroForWl = Array.isArray(state.heroSlides)
          ? state.heroSlides.find(matchesWlType)
          : null;
        const matchedItemForWl = (!matchedHeroForWl && Array.isArray(state.items))
          ? state.items.find(matchesWlType)
          : null;
        const resolvedTitle = String(
          titleText ||
          (ev?.target?.closest?.(".card")?.getAttribute("data-card-title")) ||
          (matchedHeroForWl && (matchedHeroForWl.title || matchedHeroForWl.name)) ||
          (matchedItemForWl && (matchedItemForWl.title || matchedItemForWl.name)) ||
          ""
        ).trim();
        const prevSaved = isMediaSavedInWatchlistClient(normType, id);
        const nextSaved = !prevSaved;
        const clientMeta = nextSaved ? buildClientWishlistMetaPayload(normType, id, resolvedTitle) : null;

        // 1. Sofortiges optimistisches UI-Update und Pop-Animation auf dem Cover
        syncCardWishlistBadgeInDom(normType, id, nextSaved, true);
        showHudToast((nextSaved ? "💾 Gespeichert: " : "🗑️ Entfernt: ") + (resolvedTitle || "Titel"));

        // 2. Sofortiges Haptik-Feedback (Android-APK, Telegram & Browser vereinheitlicht)
        triggerTmaHapticClient("medium");

        // 3. Ausschließlich TelePort V1 IndexedDB + E2E/OCC Watchlist Sync (kein Klartext-POST an Legacy /api/tma/wishlist)
        try {
          if (!window.TelePortCatalog || typeof window.TelePortCatalog.setWatchlistItem !== "function") {
            throw new Error("TelePortCatalog nicht verfügbar");
          }
          await window.TelePortCatalog.setWatchlistItem({
            media_id: canonicalMediaId,
            is_deleted: nextSaved ? 0 : 1,
            item: {
              title: resolvedTitle || (clientMeta && clientMeta.title) || "",
              media_type: normType === "s" ? "tv" : "movie",
              tmdb_id: Number(id || 0),
              year: clientMeta ? clientMeta.year : "",
              poster_path: clientMeta ? clientMeta.poster_path : "",
              vote_average: clientMeta ? clientMeta.vote_average : 0,
              genres: clientMeta ? clientMeta.genres : ""
            }
          }, !isLocalZeroWorker);
          syncWishlistFromTelePortV1Client();
        } catch (e) {
          syncCardWishlistBadgeInDom(normType, id, prevSaved, false);
          showHudToast("⚠️ Fehler beim Aktualisieren der Merkliste");
        } finally {
          setTimeout(() => wishlistTogglesInFlight.delete(canonicalMediaId), 250);
        }
      }

      // Mobile Long-Press (~420ms) auf Katalog-Karten zum direkten Speichern/Entfernen in der Merkliste
      let cardLongPressTimer = null;
      let cardLongPressStartX = 0;
      let cardLongPressStartY = 0;
      let cardLongPressTarget = null;
      let cardLongPressTriggered = false;
      let lastCardLongPressAt = 0;

      function clearCardLongPressTimer() {
        if (cardLongPressTimer) {
          clearTimeout(cardLongPressTimer);
          cardLongPressTimer = null;
        }
        if (cardLongPressTarget) {
          cardLongPressTarget.classList.remove("long-press-active");
          cardLongPressTarget = null;
        }
      }

      // Unterdrückt das native Browser-/OS-Bildmenü ("Öffnen in... / Download / Link kopieren") und Textmarkierung auf Karten
      document.addEventListener("contextmenu", function(ev) {
        const card = ev.target && ev.target.closest ? ev.target.closest(".card") : null;
        if (card) {
          ev.preventDefault();
          ev.stopPropagation();
          return false;
        }
      }, { capture: true, passive: false });

      document.addEventListener("selectstart", function(ev) {
        const el = ev.target && ev.target.nodeType === 1 ? ev.target : (ev.target && ev.target.parentElement ? ev.target.parentElement : null);
        if (el && el.closest && el.closest(".card")) {
          ev.preventDefault();
        }
      }, { passive: false });

      // Intelligenter Lauftext (Marquee) für überlange Kartentitel, Folgennamen & Modal-Titel bei Hover, Fokus oder Auswahl
      const prewarmedDetailKeysInFlightSet = new Set();

      function prewarmItemDetailsClient(typeCode, id) {
        if (!id || typeof apiFetchJson !== "function") return;
        if (typeof backupImportJob !== "undefined" && backupImportJob && backupImportJob.running) return;
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline ||
          window._tpServerDetailsUnavailable ||
          (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient()) ||
          (typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })) ||
          state._v1OnlyDiscoverMode ||
          state._v1OnlySearchMode
        ) return;
        const tc = typeCode === "s" ? "s" : "m";
        const v1Hit = Boolean(typeof window.lookupTelePortV1CatalogEntryClient === "function" && window.lookupTelePortV1CatalogEntryClient(tc, id));
        const vipAllowed = (typeof isCurrentUserVip === "function" ? isCurrentUserVip() : false) || v1Hit;
        const cacheKey = tc + "_" + id + "_" + (vipAllowed ? "vip" : "std");
        if (typeof clientDetailsCache !== "undefined" && clientDetailsCache instanceof Map) {
          const existing = clientDetailsCache.get(cacheKey);
          if (existing && (Date.now() - existing.ts < CLIENT_CACHE_TTL_MS)) return;
        }
        if (prewarmedDetailKeysInFlightSet.has(cacheKey)) return;
        prewarmedDetailKeysInFlightSet.add(cacheKey);
        fetchMediaDetailsDedupClient(tc, id)
          .then((d) => {
            if (d && d.ok !== false && d.logo_path && typeof preloadClearLogoBitmapClient === "function") {
              preloadClearLogoBitmapClient(d.logo_path);
            }
          })
          .catch(() => {})
          .finally(() => {
            prewarmedDetailKeysInFlightSet.delete(cacheKey);
          });
      }

      function activateCardTitleMarquee(card) {
        if (!card || !card.querySelector || card._noMarqueeNeeded) return;
        if (document.body && document.body.getAttribute("data-perf") === "lite") return;
        const titleEl = card.querySelector(".card-title");
        if (!titleEl || titleEl.classList.contains("is-marquee-overflow")) return;
        const rawText = (card.getAttribute("data-card-title") || titleEl.textContent || "").trim();
        if (rawText.length <= 20) {
          card._noMarqueeNeeded = true;
          return;
        }
        const isClamped = (titleEl.scrollHeight > titleEl.clientHeight + 2) || (rawText.length > 30);
        if (!isClamped) {
          card._noMarqueeNeeded = true;
          return;
        }
        let textSpan = titleEl.querySelector(".card-title-text");
        if (!textSpan) {
          textSpan = tpElClient("span", { "class": "card-title-text", text: rawText });
          titleEl.replaceChildren(textSpan);
        }
        titleEl.classList.add("is-marquee-overflow");
        const overflowPx = Math.max(0, (textSpan ? textSpan.scrollWidth : titleEl.scrollWidth) - titleEl.clientWidth);
        if (overflowPx > 4) {
          const durSec = Math.max(4.2, Math.min(11.5, 2.5 + overflowPx / 36)).toFixed(2) + "s";
          titleEl.style.setProperty("--marquee-dist", "-" + (overflowPx + 10) + "px");
          titleEl.style.setProperty("--marquee-dur", durSec);
        } else {
          titleEl.classList.remove("is-marquee-overflow");
          card._noMarqueeNeeded = true;
        }
      }

      function deactivateCardTitleMarquee(card) {
        if (!card || !card.querySelector) return;
        const titleEl = card.querySelector(".card-title");
        if (!titleEl || !titleEl.classList.contains("is-marquee-overflow")) return;
        titleEl.classList.remove("is-marquee-overflow");
        titleEl.style.removeProperty("--marquee-dist");
        titleEl.style.removeProperty("--marquee-dur");
      }

      function activateInlineTextMarquee(wrapEl) {
        if (!wrapEl || wrapEl.classList.contains("is-marquee-overflow")) return;
        const textSpan = wrapEl.querySelector(".ep-name-text, .inline-marquee-text");
        if (!textSpan) return;
        const overflowPx = Math.max(0, textSpan.scrollWidth - wrapEl.clientWidth);
        if (overflowPx > 3) {
          const durSec = Math.max(4.2, Math.min(12.5, 2.6 + overflowPx / 34)).toFixed(2) + "s";
          wrapEl.classList.add("is-marquee-overflow");
          wrapEl.style.setProperty("--marquee-dist", "-" + (overflowPx + 16) + "px");
          wrapEl.style.setProperty("--marquee-dur", durSec);
        }
      }

      function deactivateInlineTextMarquee(wrapEl) {
        if (!wrapEl || !wrapEl.classList.contains("is-marquee-overflow")) return;
        if (wrapEl.hasAttribute("data-marquee-always")) return;
        wrapEl.classList.remove("is-marquee-overflow");
        wrapEl.style.removeProperty("--marquee-dist");
        wrapEl.style.removeProperty("--marquee-dur");
      }

      window.refreshModalAndEpisodeMarquees = function(rootNode) {
        const scope = rootNode || document;
        if (!scope || !scope.querySelectorAll) return;
        scope.querySelectorAll("[data-marquee-always='1']").forEach(wrapEl => {
          wrapEl.classList.remove("is-marquee-overflow");
          activateInlineTextMarquee(wrapEl);
        });
      };

      let _activeMarqueeCardEl = null;
      let _activeMarqueeInlineWraps = [];
      let _activeCardMarqueeTimer = null;

      window.syncActiveCardMarquee = function(focusedEl) {
        if (_activeCardMarqueeTimer) {
          clearTimeout(_activeCardMarqueeTimer);
          _activeCardMarqueeTimer = null;
        }
        const activeCard = focusedEl && focusedEl.closest ? focusedEl.closest(".card") : null;
        if (_activeMarqueeCardEl && _activeMarqueeCardEl !== activeCard) {
          try {
            if (!_activeMarqueeCardEl.matches || !_activeMarqueeCardEl.matches(":hover")) {
              deactivateCardTitleMarquee(_activeMarqueeCardEl);
            }
          } catch (_e) {
            deactivateCardTitleMarquee(_activeMarqueeCardEl);
          }
          _activeMarqueeCardEl = null;
        }
        const activeEpRow = focusedEl && focusedEl.closest ? focusedEl.closest(".ep-row, .inline-marquee-wrap") : null;
        if (_activeMarqueeInlineWraps.length > 0) {
          const remaining = [];
          for (let i = 0; i < _activeMarqueeInlineWraps.length; i++) {
            const wEl = _activeMarqueeInlineWraps[i];
            if (!wEl || !document.body.contains(wEl)) continue;
            if (wEl.hasAttribute("data-marquee-always")) continue;
            const parentRow = wEl.closest ? (wEl.closest(".ep-row") || wEl) : wEl;
            if (parentRow !== activeEpRow) {
              let keepHover = false;
              try { keepHover = Boolean(parentRow.matches && parentRow.matches(":hover")); } catch (_e) {}
              if (!keepHover) {
                deactivateInlineTextMarquee(wEl);
                continue;
              }
            }
            remaining.push(wEl);
          }
          _activeMarqueeInlineWraps = remaining;
        }
        if (!activeCard && !activeEpRow) return;
        const isTvMarqueeSkip = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        // Am TV zeigt die Fokus-Info-Leiste bereits den vollen Titel -> kein Karten-Marquee-Reflow/innerHTML beim Zappen!
        if (isTvMarqueeSkip && !activeEpRow) return;
        const settleDelayMs = isTvMarqueeSkip ? 190 : 120;
        _activeCardMarqueeTimer = setTimeout(() => {
          _activeCardMarqueeTimer = null;
          if (!isTvMarqueeSkip && activeCard && document.body && document.body.contains(activeCard)) {
            activateCardTitleMarquee(activeCard);
            _activeMarqueeCardEl = activeCard;
          }
          if (activeEpRow && document.body && document.body.contains(activeEpRow)) {
            const wraps = activeEpRow.classList && (activeEpRow.classList.contains("ep-name-wrap") || activeEpRow.classList.contains("inline-marquee-wrap"))
              ? [activeEpRow]
              : Array.from(activeEpRow.querySelectorAll(".ep-name-wrap, .inline-marquee-wrap"));
            wraps.forEach(w => {
              activateInlineTextMarquee(w);
              if (!_activeMarqueeInlineWraps.includes(w)) {
                _activeMarqueeInlineWraps.push(w);
              }
            });
          }
        }, settleDelayMs);
      };

      if (!(document.body && document.body.getAttribute("data-device") === "tv")) {
        let lastMouseOverCardEl = null;
        document.addEventListener("mouseover", function(ev) {
          const card = ev.target && ev.target.closest ? ev.target.closest(".card") : null;
          if (card) {
            if (card !== lastMouseOverCardEl) {
              lastMouseOverCardEl = card;
              activateCardTitleMarquee(card);
            }
          }
          const epRow = ev.target && ev.target.closest ? ev.target.closest(".ep-row, .inline-marquee-wrap") : null;
          if (epRow) {
            if (epRow.classList.contains("inline-marquee-wrap")) {
              activateInlineTextMarquee(epRow);
            } else {
              epRow.querySelectorAll(".ep-name-wrap, .inline-marquee-wrap").forEach(w => activateInlineTextMarquee(w));
            }
          }
        }, { passive: true });

        document.addEventListener("mouseout", function(ev) {
          const card = ev.target && ev.target.closest ? ev.target.closest(".card") : null;
          if (card) {
            const rel = ev.relatedTarget;
            if (!rel || !card.contains(rel)) {
              if (lastMouseOverCardEl === card) lastMouseOverCardEl = null;
              if (!card.classList.contains("spatial-focus") && !card.classList.contains("card-subnav-active")) {
                deactivateCardTitleMarquee(card);
              }
            }
          }
          const epRow = ev.target && ev.target.closest ? ev.target.closest(".ep-row, .inline-marquee-wrap") : null;
          if (epRow) {
            const rel = ev.relatedTarget;
            if (!rel || !epRow.contains(rel)) {
              if (epRow.classList.contains("inline-marquee-wrap")) {
                deactivateInlineTextMarquee(epRow);
              } else {
                epRow.querySelectorAll(".ep-name-wrap, .inline-marquee-wrap").forEach(w => deactivateInlineTextMarquee(w));
              }
            }
          }
        }, { passive: true });
      }

      if (!(document.body && document.body.getAttribute("data-device") === "tv")) {
        document.addEventListener("touchstart", function(ev) {
          if (!ev.touches || ev.touches.length !== 1) return;
          const epTouch = ev.target && ev.target.closest ? ev.target.closest(".ep-row, .inline-marquee-wrap") : null;
          if (epTouch && typeof window.syncActiveCardMarquee === "function") {
            window.syncActiveCardMarquee(epTouch);
          }
          if (ev.target && ev.target.closest && ev.target.closest("button, a, select, input")) return;
          const card = ev.target && ev.target.closest ? ev.target.closest(".card[data-card-key]") : null;
          if (!card) return;
          if (typeof window.syncActiveCardMarquee === "function") window.syncActiveCardMarquee(card);
          const rawKey = card.getAttribute("data-card-key") || "";
          const parts = rawKey.split("_");
          if (parts.length < 2) return;
          const tc = parts[0] === "s" ? "s" : "m";
          const idNum = Number(parts[1]);
          if (!idNum) return;
          const titleEl = card.querySelector(".card-title");
          const titleTxt = card.getAttribute("data-card-title") || (titleEl ? titleEl.textContent : "") || "Titel";

          clearCardLongPressTimer();
          cardLongPressTriggered = false;
          cardLongPressStartX = ev.touches[0].clientX;
          cardLongPressStartY = ev.touches[0].clientY;
          cardLongPressTarget = card;

          cardLongPressTimer = setTimeout(function() {
            cardLongPressTimer = null;
            cardLongPressTriggered = true;
            lastCardLongPressAt = Date.now();
            if (cardLongPressTarget) {
              cardLongPressTarget.classList.add("long-press-active");
              setTimeout(() => {
                if (card) card.classList.remove("long-press-active");
              }, 240);
            }
            quickToggleCardWishlist(null, tc, idNum, titleTxt);
          }, 420);
        }, { passive: true });

        document.addEventListener("touchmove", function(ev) {
          if (!cardLongPressTimer || !ev.touches || !ev.touches[0]) return;
          const dx = ev.touches[0].clientX - cardLongPressStartX;
          const dy = ev.touches[0].clientY - cardLongPressStartY;
          // Euklidische Distanz: 22px Bewegungstoleranz (dx² + dy² > 484) gegen Android-Finger-Mikrojitter
          if ((dx * dx + dy * dy) > 484) {
            clearCardLongPressTimer();
          }
        }, { passive: true });

        document.addEventListener("touchend", function(ev) {
          if (cardLongPressTriggered) {
            lastCardLongPressAt = Date.now();
            cardLongPressTriggered = false;
            if (ev && ev.cancelable) ev.preventDefault();
          }
          clearCardLongPressTimer();
        }, { passive: false });

        document.addEventListener("touchcancel", function() {
          cardLongPressTriggered = false;
          clearCardLongPressTimer();
        }, { passive: true });
      }

      // Desktop Mouse Long-Press (~420ms) auf Katalog-Karten zum direkten Speichern/Entfernen in der Merkliste (am TV unnötig)
      if (!(document.body && document.body.getAttribute("data-device") === "tv")) {
        document.addEventListener("mousedown", function(ev) {
          if (ev.button !== 0) return;
          if (ev.target && ev.target.closest && ev.target.closest("button, a, select, input")) return;
          const card = ev.target && ev.target.closest ? ev.target.closest(".card[data-card-key]") : null;
          if (!card) return;
          const rawKey = card.getAttribute("data-card-key") || "";
          const parts = rawKey.split("_");
          if (parts.length < 2) return;
          const tc = parts[0] === "s" ? "s" : "m";
          const idNum = Number(parts[1]);
          if (!idNum) return;
          const titleEl = card.querySelector(".card-title");
          const titleTxt = card.getAttribute("data-card-title") || (titleEl ? titleEl.textContent : "") || "Titel";

          clearCardLongPressTimer();
          cardLongPressTriggered = false;
          cardLongPressStartX = ev.clientX;
          cardLongPressStartY = ev.clientY;
          cardLongPressTarget = card;

          cardLongPressTimer = setTimeout(function() {
            cardLongPressTimer = null;
            cardLongPressTriggered = true;
            lastCardLongPressAt = Date.now();
            if (cardLongPressTarget) {
              cardLongPressTarget.classList.add("long-press-active");
              setTimeout(() => {
                if (card) card.classList.remove("long-press-active");
              }, 240);
            }
            quickToggleCardWishlist(null, tc, idNum, titleTxt);
          }, 420);
        }, { passive: true });

        document.addEventListener("mousemove", function(ev) {
          if (!cardLongPressTimer) return;
          const dx = ev.clientX - cardLongPressStartX;
          const dy = ev.clientY - cardLongPressStartY;
          if ((dx * dx + dy * dy) > 256) {
            clearCardLongPressTimer();
          }
        }, { passive: true });

        document.addEventListener("mouseup", function() {
          if (cardLongPressTriggered) {
            lastCardLongPressAt = Date.now();
            cardLongPressTriggered = false;
          }
          clearCardLongPressTimer();
        }, { passive: true });
      }

      let state = {
        type: "m",
        genreId: "all",
        mode: "trend",
        sort: "default",
        startPage: 1,
        page: 1,
        totalPages: 1,
        totalResults: 0,
        hasMorePages: false,
        loadingMore: false,
        visibleCatalogPage: 1,
        items: [],
        genres: {},
        settings: {},
        history: [],
        wlFolder: "root",
        wlFilterType: "all",
        wlSort: "added_desc",
        wlSearchQuery: "",
        wlLetter: "ALL",
        wlViewMode: (function() {
          try { return localStorage.getItem("tma_wl_view_mode") || "grid"; } catch (e) { return "grid"; }
        })(),
        cachedWishlistItems: [],
        cachedWishlistFolders: [],
        activeDetails: null,
        pendingTmdbToken: "",
        franchiseTab: "collections",
        worldsTrayOpen: false,
        worldsTrayTab: "universes",
        worldsTrayQuery: "",
        worldsTrayRemoteCols: [],
        openFilterDropdown: null,
        sidebarOpen: false,
        sidebarTab: null,
        sidebarDesignOpen: false,
        sidebarScaleOpen: false,
        isSearchMode: false,
        searchFocused: false,
        searchQuery: "",
        searchScope: "all",
        searchMatchedCollections: [],
        searchMatchedUniverses: [],
        searchMatchedPersons: [],
        searchMatchedStudios: [],
        searchEntitiesExpanded: false,
        filtersCollapsedInSearch: false,
        scalePanelOpen: false,
        heroSlides: [],
        heroIndex: 0,
        heroActionsEngaged: false,
        heroHidden: (function() {
          try { return localStorage.getItem("tma_hero_hidden") === "1"; } catch (e) { return false; }
        })(),
        isAuthenticated: false,
        hasInitData: Boolean(rawInitData),
        authUser: null,
        adminTab: "users",
        adminMediaType: "m",
        currentView: "discover",
        currentCollectionId: null,
        currentCollectionName: "",
        currentUniverseId: null,
        currentUniverseName: "",
        currentPersonId: null,
        currentPersonName: "",
        currentCompanyId: null,
        currentCompanyName: "",
        botUsername: ""
      };

      // =========================================================================
      // 3. KINO-SPOTLIGHT HERO-SHOWCASE (POSTER-KARTE + CROSSFADE/ZOOM + MINIATUR-LEISTE)
      // =========================================================================
      let heroRotationTimer = null;
      let heroPointerHovered = false;
      const OVERVIEW_TRANSLATION_CACHE_MAX = 80;
      const overviewTranslationCacheClient = new Map();
      const overviewTranslationInflightClient = new Map();
      const heroDetailsOverviewBackfillSet = new Set();

      function isGenericPlaceholderOverviewClient(text) {
        const t = String(text || "").trim();
        if (!t) return true;
        return t.indexOf("Tippe auf Details für Trailer") !== -1 || t === "Keine deutsche Beschreibung hinterlegt.";
      }

      function isLikelyEnglishOverviewClient(text) {
        const raw = String(text || "").trim();
        if (!raw || raw.length < 24 || isGenericPlaceholderOverviewClient(raw)) return false;
        const lower = " " + raw.toLowerCase().replace(/[^a-zäöüß\\s]/g, " ") + " ";
        const enMatches = lower.match(/\\b(the|and|with|from|when|after|into|their|while|who|his|her|they|that|this|for|about|between|against|through|during|before|under|around|world|family|life|young|story|years|discover|discovers|finds|must|new|two|one|three|first|last)\\b/g);
        const deMatches = lower.match(/\\b(und|der|die|das|ein|eine|einer|einem|einen|mit|auf|für|von|sich|nicht|auch|als|nach|wird|werden|wurde|über|durch|gegen|zwischen|während|oder|aber|wenn|wie|noch|nur|schon|mehr|seiner|seinem|ihrer|ihrem|ihren|dieser|diese|dieses)\\b/g);
        const enCount = enMatches ? enMatches.length : 0;
        const deCount = deMatches ? deMatches.length : 0;
        return enCount >= 2 && enCount > deCount * 1.5;
      }

      function buildContextualHeroFallbackOverviewClient(hero, isMovie) {
        if (!hero) return "Exklusives Highlight im Katalog – entdecke Trailer, Streams, Besetzung und alle Filmreihen-Details.";
        const titleRaw = String(hero.title || hero.name || "Dieses Highlight").trim();
        const yearStr = String(hero.release_date || hero.first_air_date || "").slice(0, 4);
        const voteNum = Number(hero.vote_average || 0);
        const voteStr = voteNum > 0 ? voteNum.toFixed(1) : "";
        const genres = typeof resolveHeroGenreItemsClient === "function"
          ? resolveHeroGenreItemsClient(hero, isMovie).map(g => g.name).filter(Boolean)
          : [];
        const genreText = genres.length > 0 ? genres.slice(0, 3).join(", ") : (isMovie ? "Kino-Highlight" : "Serien-Highlight");
        const typeWord = isMovie ? "Spielfilm" : "Serie";
        return "„" + titleRaw + "“" + (yearStr ? (" (" + yearStr + ")") : "") +
          " zählt zu den ausgewählten " + typeWord + "-Empfehlungen im Bereich " + genreText +
          (voteStr ? (" und überzeugt mit einer TMDb-Wertung von ★ " + voteStr) : "") +
          ". Starte direkt den Trailer oder öffne die Detailansicht für Streams, Episoden und Besetzung.";
      }

      function resolveHeroOverviewTextClient(hero, isMovie) {
        if (!hero) return "";
        if (hero._showTranslatedOverviewDe && hero._translatedOverviewDe) {
          return String(hero._translatedOverviewDe).trim();
        }
        const raw = String(hero.overview || "").trim();
        if (raw && !isGenericPlaceholderOverviewClient(raw)) {
          return raw;
        }
        return buildContextualHeroFallbackOverviewClient(hero, isMovie);
      }

      async function ensureHeroSlidesOverviewsClient() {
        if (!Array.isArray(state.heroSlides) || state.heroSlides.length === 0) return;
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          window._tpServerDetailsUnavailable ||
          state._v1OnlyDiscoverMode ||
          state._v1OnlySearchMode
        ) return;
        // Free-Plan Schutz: Niemals blind alle 6-8 Hero-Slides im Hintergrund per /details abfragen,
        // sondern ausschließlich den aktuell sichtbaren Slide (falls /discover keinen Overview lieferte).
        const sl = state.heroSlides[state.heroIndex] || state.heroSlides[0];
        if (!sl || !sl.id) return;
        const rawOv = String(sl.overview || "").trim();
        if (rawOv && !isGenericPlaceholderOverviewClient(rawOv)) return;
        const slType = typeof resolveHeroSlideTypeCodeClient === "function"
          ? resolveHeroSlideTypeCodeClient(sl)
          : ((sl.typeCode === "m" || sl.media_type === "movie") ? "m" : ((sl.typeCode === "s" || sl.media_type === "tv" || sl.media_type === "s") ? "s" : (state.type === "s" ? "s" : "m")));
        const key = slType + "_" + sl.id;
        if (heroDetailsOverviewBackfillSet.has(key)) return;
        heroDetailsOverviewBackfillSet.add(key);
        try {
          const det = await fetchMediaDetailsDedupClient(slType, sl.id);
          const fetchedOv = String(det?.overview || "").trim();
          if (fetchedOv && !isGenericPlaceholderOverviewClient(fetchedOv)) {
            sl.overview = fetchedOv;
            const curHero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
            if (curHero && Number(curHero.id) === Number(sl.id)) {
              updateHeroBannerDomOnly(false);
            }
          }
        } catch (_e) {}
      }

      let _tpLastHapticAt = 0;
      function triggerTmaHapticClient(style) {
        try {
          const s = String(style || "light").toLowerCase();
          const now = Date.now();
          if (s === "selection" && (now - _tpLastHapticAt) < 42) return;
          _tpLastHapticAt = now;
          if (typeof isTeleportTvDeviceClient === "function" && isTeleportTvDeviceClient()) return;

          // 1. Native TelePort Android APK Bridge (echte System-Vibration via VibrationEffect)
          if (typeof window !== "undefined" && window.TelePortNative && typeof window.TelePortNative.triggerHaptic === "function") {
            window.TelePortNative.triggerHaptic(s);
            return;
          }

          // 2. Echte Telegram Mini App (nicht das leere Stub-Skript im Browser/APK!)
          const isRealTg = (typeof isRealTelegramMiniAppClient === "function")
            ? isRealTelegramMiniAppClient()
            : Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
          if (isRealTg && tg && tg.HapticFeedback) {
            if (s === "selection" && typeof tg.HapticFeedback.selectionChanged === "function") {
              tg.HapticFeedback.selectionChanged();
              return;
            }
            if ((s === "success" || s === "warning" || s === "error") && typeof tg.HapticFeedback.notificationOccurred === "function") {
              tg.HapticFeedback.notificationOccurred(s);
              return;
            }
            if (typeof tg.HapticFeedback.impactOccurred === "function") {
              tg.HapticFeedback.impactOccurred(s === "heavy" ? "heavy" : s === "medium" ? "medium" : "light");
              return;
            }
          }

          // 3. Browser / PWA Fallback
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            if (s === "success") navigator.vibrate([12, 36, 18]);
            else navigator.vibrate(s === "heavy" ? 24 : s === "medium" ? 16 : s === "selection" ? 7 : 11);
          }
        } catch (_e) {}
      }

      if (typeof document !== "undefined" && !window.__tpTouchHapticTapBound) {
        window.__tpTouchHapticTapBound = true;
        document.addEventListener("pointerdown", (ev) => {
          if (!ev || ev.pointerType !== "touch") return;
          if (typeof isTeleportTvDeviceClient === "function" && isTeleportTvDeviceClient()) return;
          const target = ev.target && ev.target.closest
            ? ev.target.closest("button, .media-mode-tab, .f-pill, .ff-tab-btn, .sidebar-menu-row, .season-tab-btn, .delivery-pill-btn, .detail-btn-play-white, .hero-btn-play")
            : null;
          if (!target || target.disabled) return;
          const isPrimary = target.classList.contains("hero-btn-play") || target.classList.contains("detail-btn-play-white") || target.classList.contains("btn-stream-clean");
          triggerTmaHapticClient(isPrimary ? "light" : "selection");
        }, { passive: true, capture: true });
      }

      async function translateOverviewTextClient(ev, itemKey, boxId, textElId, btnId) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("light");
        const textEl = document.getElementById(textElId);
        const btnEl = document.getElementById(btnId);
        const boxEl = document.getElementById(boxId);
        if (!textEl || !btnEl) return;

        // Ziel-Objekt (Hero-Slide oder Detail-Modal) ermitteln
        let targetObj = null;
        if (itemKey === "activeDetails" && state.activeDetails) {
          targetObj = state.activeDetails;
        } else if (Array.isArray(state.heroSlides)) {
          targetObj = state.heroSlides.find(s => {
            if (!s) return false;
            const sType = typeof resolveHeroSlideTypeCodeClient === "function"
              ? resolveHeroSlideTypeCodeClient(s)
              : ((s.typeCode === "m" || s.media_type === "movie") ? "m" : ((s.typeCode === "s" || s.media_type === "tv" || s.media_type === "s") ? "s" : (state.type === "s" ? "s" : "m")));
            return (sType + "_" + s.id) === itemKey;
          }) || state.heroSlides[state.heroIndex];
        }
        const origText = String(targetObj?._originalOverviewEn || targetObj?.overview || textEl.getAttribute("data-orig-overview") || textEl.textContent || "").trim();
        if (!origText) return;
        if (targetObj && !targetObj._originalOverviewEn) {
          targetObj._originalOverviewEn = origText;
        }
        textEl.setAttribute("data-orig-overview", origText);

        // Toggle zurück auf Englisch, falls bereits übersetzt
        if (btnEl.classList.contains("is-translated")) {
          btnEl.classList.remove("is-translated");
          btnEl.textContent = "🌐 Auf Deutsch übersetzen";
          textEl.textContent = origText;
          if (targetObj) targetObj._showTranslatedOverviewDe = false;
          if (boxEl) requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(boxEl));
          return;
        }

        // Aus Cache laden, falls schon übersetzt
        const cachedDe = (targetObj && targetObj._translatedOverviewDe) || overviewTranslationCacheClient.get(origText);
        if (cachedDe) {
          if (targetObj) {
            targetObj._translatedOverviewDe = cachedDe;
            targetObj._showTranslatedOverviewDe = true;
          }
          textEl.textContent = cachedDe;
          btnEl.classList.add("is-translated");
          btnEl.textContent = "🇬🇧 Original anzeigen";
          if (boxEl) requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(boxEl));
          return;
        }

        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          if (typeof showHudToast === "function") {
            showHudToast("ℹ️ Offline-Modus: Übersetzung erfordert Server-Verbindung.");
          }
          return;
        }

        const prevLabel = btnEl.textContent || "";
        btnEl.disabled = true;
        btnEl.textContent = "⏳ Übersetze…";
        try {
          let reqPromise = overviewTranslationInflightClient.get(origText);
          if (!reqPromise) {
            reqPromise = apiFetchJson(API_BASE + "/translate?text=" + encodeURIComponent(origText) + "&sl=en&tl=de")
              .finally(() => {
                if (overviewTranslationInflightClient.get(origText) === reqPromise) {
                  overviewTranslationInflightClient.delete(origText);
                }
              });
            overviewTranslationInflightClient.set(origText, reqPromise);
          }
          const res = await reqPromise;
          const translated = String(res?.translatedText || "").trim();
          if (translated) {
            if (typeof setLruMapEntryClient === "function") {
              setLruMapEntryClient(overviewTranslationCacheClient, origText, translated, OVERVIEW_TRANSLATION_CACHE_MAX);
            } else {
              if (overviewTranslationCacheClient.size >= OVERVIEW_TRANSLATION_CACHE_MAX) {
                const oldestKey = overviewTranslationCacheClient.keys().next().value;
                if (oldestKey !== undefined) overviewTranslationCacheClient.delete(oldestKey);
              }
              overviewTranslationCacheClient.set(origText, translated);
            }
            if (targetObj) {
              targetObj._translatedOverviewDe = translated;
              targetObj._showTranslatedOverviewDe = true;
            }
            if (!textEl.isConnected || !btnEl.isConnected) return;
            if (String(textEl.getAttribute("data-orig-overview") || "").trim() !== origText) return;
            textEl.textContent = translated;
            btnEl.classList.add("is-translated");
            btnEl.textContent = "🇬🇧 Original anzeigen";
            if (boxEl && boxEl.isConnected) requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(boxEl));
          } else {
            if (btnEl.isConnected) btnEl.textContent = prevLabel;
            if (typeof showHudToast === "function") showHudToast("⚠️ Übersetzung gerade nicht verfügbar.");
          }
        } catch (_err) {
          if (btnEl.isConnected) btnEl.textContent = prevLabel;
          if (typeof showHudToast === "function") showHudToast("⚠️ Übersetzung gerade nicht verfügbar.");
        } finally {
          if (btnEl.isConnected) btnEl.disabled = false;
        }
      }

      function rebuildHeroSlides(itemsList) {
        if (typeof heroManualPeekOpen !== "undefined") heroManualPeekOpen = false;
        const isVipDiscoverHero = Boolean(
          !state.isSearchMode &&
          state.currentView === "discover" &&
          state.settings &&
          state.settings.onlyVipStreams &&
          typeof isCurrentUserVip === "function" &&
          isCurrentUserVip()
        );
        const sourceList = (isVipDiscoverHero && Array.isArray(state.vipHeroHighlights) && state.vipHeroHighlights.length >= 2)
          ? state.vipHeroHighlights
          : (itemsList || []);
        const withBackdrop = sourceList.filter(i => i && (i.backdrop_path || i.poster_path || i.external_poster_url || i.poster || i.poster_url || i.backdrop || i.backdrop_url));
        if (state.isSearchMode) {
          // Bei Suchergebnissen exakte Relevanz-Reihenfolge der besten Treffer (ab 2 Treffern, bis zu 6 Slides)
          state.heroSlides = withBackdrop.length >= 2 ? withBackdrop.slice(0, 6) : [];
        } else {
          const withOverview = withBackdrop.filter(i => i.overview && !isGenericPlaceholderOverviewClient(i.overview));
          const withoutOverview = withBackdrop.filter(i => !i.overview || isGenericPlaceholderOverviewClient(i.overview));
          const prioritizedPool = withOverview.concat(withoutOverview);
          if (prioritizedPool.length <= 6) {
            state.heroSlides = prioritizedPool.slice(0, 6);
          } else {
            const pool = prioritizedPool.slice(0, isVipDiscoverHero ? 10 : 14);
            const picked = [];
            while (picked.length < 6 && pool.length > 0) {
              const idx = Math.floor(Math.random() * pool.length);
              picked.push(pool.splice(idx, 1)[0]);
            }
            state.heroSlides = picked;
          }
        }
        state.heroIndex = 0;
        state.heroActionsEngaged = false;
        startHeroRotationTimer();
        if (window._heroLogoPrewarmTimer) {
          clearTimeout(window._heroLogoPrewarmTimer);
          window._heroLogoPrewarmTimer = null;
        }
        const isHeroHiddenForLogo = typeof isHeroEffectivelyHiddenClient === "function" ? isHeroEffectivelyHiddenClient() : Boolean(state.heroHidden);
        if (!isHeroHiddenForLogo && !heroCurtainScrolledToCatalog) {
          window._heroLogoPrewarmTimer = setTimeout(() => {
            window._heroLogoPrewarmTimer = null;
            if (typeof prewarmAllHeroSlidesClearLogosClient === "function") {
              prewarmAllHeroSlidesClearLogosClient();
            }
          }, 40);
        }
      }

      // =========================================================================
      // 3b. GESTAFFELTE BILD-LADEPIPELINE (SLIDER 1 -> SLIDER 2..N + SEITE 1 COVER -> INTERSECTIONOBSERVER)
      //     INKLUSIVE SCHNELL-SCROLL-SCHUTZ, AUTO-PAGINATION & SMART-SEITENINDIKATOR
      // =========================================================================
      const LAZY_POSTER_PLACEHOLDER_SVG =
        "data:image/svg+xml;utf8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22450%22 viewBox=%220 0 300 450%22%3E%3Crect width=%22300%22 height=%22450%22 fill=%22%230f172a%22/%3E%3C/svg%3E";
      const LAZY_POSTER_FALLBACK_SVG =
        "data:image/svg+xml;utf8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22450%22 viewBox=%220 0 300 450%22%3E%3Crect width=%22300%22 height=%22450%22 fill=%22%230f172a%22/%3E%3Ctext x=%22150%22 y=%22225%22 fill=%22%2364748b%22 font-family=%22sans-serif%22 font-size=%2216%22 text-anchor=%22middle%22%3EKein Poster%3C/text%3E%3C/svg%3E";

      function buildPosterFallbackSvg(titleText, isSeriesOrLabel) {
        const safeLabel = (typeof isSeriesOrLabel === "string" && isSeriesOrLabel.trim())
          ? isSeriesOrLabel.trim().slice(0, 12).toUpperCase()
          : (isSeriesOrLabel ? "SERIE" : "FILM");
        const cleanTitle = String(titleText || "Kein Poster")
          .replace(/[<>&"']/g, "")
          .trim()
          .slice(0, 26);
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">' +
          '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs>' +
          '<rect width="300" height="450" fill="url(#bg)"/>' +
          '<rect x="95" y="160" width="110" height="28" rx="6" fill="rgba(56,189,248,0.16)" stroke="rgba(56,189,248,0.45)"/>' +
          '<text x="150" y="179" fill="#7dd3fc" font-family="sans-serif" font-size="12" font-weight="700" text-anchor="middle">' + safeLabel + '</text>' +
          '<text x="150" y="230" fill="#e2e8f0" font-family="sans-serif" font-size="15" font-weight="700" text-anchor="middle">' + (cleanTitle || "Kein Poster") + '</text>' +
          '</svg>';
        return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      }

      let heroWaterfallSeq = 0;
      let catalogCoversUnlocked = false;
      let lazyCoverObserver = null;
      let infiniteScrollSentinelObserver = null;
      let catalogPageTrackObserver = null;
      let smartPageIndicatorIdleTimer = null;
      const pendingIntersectedCoversSet = new Set();
      const preloadedHeroSlideUrlsSet = new Set();

      // --- Selbstheilende Cover-Engine (Tier 1: Client-Größen-/Fallback-Retry | Tier 2: /api/tma/heal-cover + D1 | Tier 3: Titel-SVG) ---
      const COVER_HEAL_STORAGE_KEY = "tma_cover_heal_v1";
      const COVER_HEAL_HIT_TTL_MS = 24 * 60 * 60 * 1000;
      const COVER_HEAL_MISS_TTL_MS = 6 * 60 * 60 * 1000;
      const COVER_HEAL_MAX_ENTRIES = 240;
      const _clientCoverHealResultCache = new Map();
      const _clientCoverHealInflight = new Map();
      const _clientCoverHealQueue = [];
      let _clientCoverHealActiveCount = 0;
      let _coverHealPersistTimer = null;
      const MAX_CONCURRENT_COVER_HEALS = 2;

      function hydrateCoverHealStorageClient() {
        try {
          const raw = localStorage.getItem(COVER_HEAL_STORAGE_KEY);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return;
          const now = Date.now();
          for (const entry of parsed) {
            if (!Array.isArray(entry) || entry.length < 3) continue;
            const k = String(entry[0] || "");
            const url = typeof entry[1] === "string" ? entry[1] : "";
            const exp = Number(entry[2] || 0);
            if (!k || exp <= now) continue;
            if (url && !url.startsWith("https://")) continue;
            _clientCoverHealResultCache.set(k, { url, exp });
            if (_clientCoverHealResultCache.size >= COVER_HEAL_MAX_ENTRIES) break;
          }
        } catch (_e) {}
      }

      function schedulePersistCoverHealStorageClient() {
        if (_coverHealPersistTimer) return;
        _coverHealPersistTimer = setTimeout(() => {
          _coverHealPersistTimer = null;
          try {
            const now = Date.now();
            const fresh = [];
            for (const [k, v] of _clientCoverHealResultCache.entries()) {
              if (!v || Number(v.exp || 0) <= now) {
                _clientCoverHealResultCache.delete(k);
                continue;
              }
              fresh.push([k, v.url || "", v.exp]);
            }
            const trimmed = fresh.slice(-COVER_HEAL_MAX_ENTRIES);
            if (trimmed.length === 0) {
              localStorage.removeItem(COVER_HEAL_STORAGE_KEY);
            } else {
              localStorage.setItem(COVER_HEAL_STORAGE_KEY, JSON.stringify(trimmed));
            }
          } catch (_e) {}
        }, 500);
      }

      hydrateCoverHealStorageClient();

      function extractCoverMetaFromImgClient(img) {
        const card = img && img.closest ? img.closest(".card[data-card-key], [data-card-id]") : null;
        const rawType = (img && img.getAttribute("data-cover-type")) || (card && card.getAttribute("data-card-type")) || "";
        const rawId = (img && img.getAttribute("data-cover-id")) || (card && card.getAttribute("data-card-id")) || "";
        const typeCode = rawType === "s" ? "s" : (rawType === "m" ? "m" : (state && state.type === "s" ? "s" : "m"));
        const mediaId = Number(rawId || 0);
        const title = String(
          (img && img.getAttribute("data-cover-title")) ||
          (card && card.getAttribute("data-card-title")) ||
          (img && img.getAttribute("alt")) ||
          ""
        ).trim();
        const yearRaw = String(
          (img && img.getAttribute("data-cover-year")) ||
          (card && card.getAttribute("data-card-year")) ||
          ""
        ).trim();
        const year = /^\\d{4}$/.test(yearRaw) ? yearRaw : "";
        const fallbackSrc = String((img && img.getAttribute("data-fallback-src")) || "").trim();
        return { typeCode, mediaId, title, year, fallbackSrc };
      }

      function computeNextClientCoverRetryUrl(curUrl, fallbackSrc, triedSet, isCastPhoto = false) {
        const cleanUrl = String(curUrl || "").split("?")[0].trim();
        if (fallbackSrc && fallbackSrc.startsWith("https://") && !triedSet.has(fallbackSrc) && fallbackSrc !== cleanUrl) {
          return fallbackSrc;
        }
        // TMDb Auflösungs-Fallback + SW-Cache-Bypass (?_heal=1)
        // WICHTIG: TMDb Personen-Profile unterstützen NUR w45, w185, h632 und original (NICHT w342/w500)!
        const tmdbM = cleanUrl.match(/^https:\\/\\/image\\.tmdb\\.org\\/t\\/p\\/(w\\d+|h\\d+|original)(\\/[^\\s"'<>]+)$/);
        if (tmdbM) {
          const curSz = tmdbM[1];
          const pathPart = tmdbM[2];
          const altSizes = isCastPhoto
            ? (curSz === "w185"
                ? ["h632", "original"]
                : (curSz === "h632"
                    ? ["original", "w185"]
                    : (curSz === "original" ? ["w185", "h632"] : ["w185", "h632", "original"])))
            : (curSz === "w185"
                ? ["w342", "w500", "original"]
                : (curSz === "w342"
                  ? ["w500", "original"]
                  : (curSz === "w500"
                    ? ["w780", "original"]
                    : (curSz === "w780"
                      ? ["w1280", "original"]
                      : (curSz === "w1280"
                        ? ["w780", "original"]
                        : (curSz === "original" ? ["w780", "w500"] : []))))));
          for (const nextSz of altSizes) {
            const cand = "https://image.tmdb.org/t/p/" + nextSz + pathPart + "?_heal=1";
            if (!triedSet.has(cand)) return cand;
          }
        }
        // OMDb / Amazon High-Res Downgrade (_V1_SX1000 -> _V1_SX300)
        if (/_V1_SX(?:700|1000|1200)\\./i.test(cleanUrl)) {
          const downgraded = cleanUrl.replace(/_V1_SX\\d+\\./i, "_V1_SX300.");
          if (!triedSet.has(downgraded)) return downgraded;
        }
        return "";
      }

      function drainCoverHealQueueClient() {
        while (_clientCoverHealActiveCount < MAX_CONCURRENT_COVER_HEALS && _clientCoverHealQueue.length > 0) {
          const job = _clientCoverHealQueue.shift();
          if (!job) continue;
          _clientCoverHealActiveCount++;
          job().finally(() => {
            _clientCoverHealActiveCount = Math.max(0, _clientCoverHealActiveCount - 1);
            drainCoverHealQueueClient();
          });
        }
      }

      function requestServerCoverHealClient(typeCode, mediaId, opts = {}) {
        const tc = typeCode === "s" ? "s" : "m";
        const numId = Number(mediaId || 0);
        if (!Number.isInteger(numId) || numId <= 0) return Promise.resolve("");
        if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve("");
        const hasLocalTmdbKeyHeal = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        if (!hasLocalTmdbKeyHeal && window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) {
          return Promise.resolve("");
        }
        const brokenUrl = String(opts.brokenUrl || "").split("?")[0].trim();
        const size = String(opts.size || "w342").trim();
        const cacheKey = tc + "_" + numId + "_" + (brokenUrl ? brokenUrl.slice(-36) : "missing");
        if (_clientCoverHealResultCache.has(cacheKey)) {
          const cached = _clientCoverHealResultCache.get(cacheKey);
          if (cached && Number(cached.exp || 0) > Date.now()) {
            return Promise.resolve(cached.url || "");
          }
          _clientCoverHealResultCache.delete(cacheKey);
        }
        if (_clientCoverHealInflight.has(cacheKey)) {
          return _clientCoverHealInflight.get(cacheKey);
        }

        const p = new Promise((resolve) => {
          const runTask = async () => {
            const commitHealedCoverClient = (healedUrl, shouldCache) => {
              if (shouldCache) {
                if (_clientCoverHealResultCache.size >= COVER_HEAL_MAX_ENTRIES) {
                  const oldest = _clientCoverHealResultCache.keys().next().value;
                  if (oldest !== undefined) _clientCoverHealResultCache.delete(oldest);
                }
                const ttlMs = healedUrl ? COVER_HEAL_HIT_TTL_MS : COVER_HEAL_MISS_TTL_MS;
                _clientCoverHealResultCache.set(cacheKey, { url: healedUrl, exp: Date.now() + ttlMs });
                schedulePersistCoverHealStorageClient();
              }
              if (healedUrl) {
                syncCardPosterInDom(tc, numId, healedUrl, true);
              }
              resolve(healedUrl);
            };
            const tryLocalTmdbCoverHeal = async () => {
              if (!hasLocalTmdbApiKeyClient()) return "";
              try {
                return await fetchLocalTmdbCoverHealFallbackClient(tc, numId, size, brokenUrl);
              } catch (_localHealErr) {
                return "";
              }
            };
            const isOfflineCoverHeal = Boolean(
              (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
              (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
              window._tpLastWorkerOffline ||
              isLocalTmdbPreferDirectEnabledClient()
            );
            if (isOfflineCoverHeal) {
              const localHealedUrl = await tryLocalTmdbCoverHeal();
              commitHealedCoverClient(localHealedUrl, Boolean(localHealedUrl || hasLocalTmdbApiKeyClient()));
              return;
            }
            try {
              const qs = new URLSearchParams({ type: tc, id: String(numId), size });
              if (opts.title) qs.set("title", String(opts.title).slice(0, 120));
              if (opts.year) qs.set("year", String(opts.year).slice(0, 4));
              if (brokenUrl && brokenUrl.startsWith("https://")) qs.set("broken", brokenUrl.slice(0, 260));
              const res = await fetch(API_BASE + "/heal-cover?" + qs.toString(), {
                method: "GET",
                credentials: "omit",
                headers: { Accept: "application/json" }
              });
              if (!res || !res.ok) {
                const localHealedUrl = await tryLocalTmdbCoverHeal();
                commitHealedCoverClient(localHealedUrl, Boolean(localHealedUrl));
                return;
              }
              const data = await res.json().catch(() => null);
              let healedUrl = (data && data.ok && data.healed && typeof data.url === "string" && data.url.startsWith("https://"))
                ? data.url.trim()
                : "";
              if (!healedUrl && (!data || !data.ok) && hasLocalTmdbApiKeyClient()) {
                healedUrl = await tryLocalTmdbCoverHeal();
              }
              commitHealedCoverClient(healedUrl, Boolean((data && data.ok && !data.transient) || healedUrl));
            } catch (_e) {
              const localHealedUrl = await tryLocalTmdbCoverHeal();
              commitHealedCoverClient(localHealedUrl, Boolean(localHealedUrl));
            }
          };

          if (_clientCoverHealQueue.length >= 28) {
            resolve("");
            return;
          }
          _clientCoverHealQueue.push(runTask);
          drainCoverHealQueueClient();
        }).finally(() => {
          _clientCoverHealInflight.delete(cacheKey);
        });

        _clientCoverHealInflight.set(cacheKey, p);
        return p;
      }

      function applyGracefulPosterSvgFallbackClient(img, meta) {
        if (!img || !(img instanceof Element)) return;
        img.dataset.coverHealDone = "1";
        img.classList.remove("is-loading");
        const isCastPhoto = img.classList.contains("detail-cast-photo") || img.classList.contains("person-spotlight-avatar");
        if (isCastPhoto) {
          const customAvatar = String(img.getAttribute("data-fallback-avatar") || "").trim();
          const avatarSvg = (customAvatar && customAvatar.startsWith("data:image/"))
            ? customAvatar
            : (typeof buildActorAvatarFallbackSvgClient === "function"
                ? buildActorAvatarFallbackSvgClient(img.getAttribute("alt") || (meta && meta.title) || "Cast")
                : "");
          if (avatarSvg) {
            img.classList.remove("is-poster-broken");
            img.classList.add("is-loaded");
            img.src = avatarSvg;
            return;
          }
        }
        if (!isCastPhoto && typeof buildPosterFallbackSvg === "function") {
          const fbSvg = buildPosterFallbackSvg((meta && meta.title) || img.getAttribute("alt") || "", (meta && meta.typeCode === "s"));
          img.classList.remove("is-poster-broken");
          img.classList.add("is-loaded");
          const wrap = img.closest ? img.closest(".card-poster-wrap") : null;
          if (wrap) wrap.classList.remove("has-poster-fallback");
          img.src = fbSvg;
        } else {
          img.classList.remove("is-loaded");
          img.classList.add("is-poster-broken");
          const wrap = img.closest ? img.closest(".card-poster-wrap") : null;
          if (wrap) wrap.classList.add("has-poster-fallback");
        }
      }

      function healBrokenCoverImageClient(img, reason = "error") {
        if (!img || !(img instanceof Element)) return;
        if (img.dataset.coverHealDone === "1") return;
        const curSrc = String(img.getAttribute("src") || "").trim();
        if (reason !== "missing" && curSrc.startsWith("data:image/")) return;

        if (!img._coverTriedUrls) img._coverTriedUrls = new Set();
        if (curSrc && curSrc.startsWith("http")) {
          img._coverTriedUrls.add(curSrc);
          img._coverTriedUrls.add(curSrc.split("?")[0]);
        }

        const isCastPhoto = img.classList.contains("detail-cast-photo") || img.classList.contains("person-spotlight-avatar");
        const meta = extractCoverMetaFromImgClient(img);
        const step = Number(img.dataset.coverHealStep || 0);

        // Tier 1: Sofortiger Client-Retry (Fallback-URL, alternative TMDb-Auflösung + SW-Bypass, Amazon-Downgrade)
        if (reason !== "missing" && step < 2) {
          const nextClientUrl = computeNextClientCoverRetryUrl(curSrc, meta.fallbackSrc, img._coverTriedUrls, isCastPhoto);
          if (nextClientUrl) {
            img.dataset.coverHealStep = String(step + 1);
            img._coverTriedUrls.add(nextClientUrl);
            img.classList.remove("is-poster-broken");
            img.classList.add("is-loading");
            img.src = nextClientUrl;
            return;
          }
        }

        // Tier 2: Serverseitige Selbstheilung (/api/tma/heal-cover -> D1 -> TMDb -> TVMaze -> iTunes -> OMDb + D1-Persistenz)
        if (!isCastPhoto && img.dataset.coverServerHealTried !== "1" && meta.mediaId > 0) {
          img.dataset.coverServerHealTried = "1";
          const isTvGrid = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
          requestServerCoverHealClient(meta.typeCode, meta.mediaId, {
            title: meta.title,
            year: meta.year,
            size: isTvGrid ? "w185" : "w342",
            brokenUrl: reason === "missing" ? "" : curSrc
          }).then((healedUrl) => {
            if (!img.isConnected) return;
            if (healedUrl && !img._coverTriedUrls.has(healedUrl) && !img._coverTriedUrls.has(healedUrl.split("?")[0])) {
              img._coverTriedUrls.add(healedUrl);
              img._coverTriedUrls.add(healedUrl.split("?")[0]);
              img.dataset.coverHealDone = "0";
              img.removeAttribute("data-cover-missing");
              img._origLazyCoverSrc = healedUrl;
              img.classList.remove("is-poster-broken");
              img.classList.add("is-loading");
              const wrap = img.closest ? img.closest(".card-poster-wrap") : null;
              if (wrap) wrap.classList.remove("has-poster-fallback");
              if (img.getAttribute("src") !== healedUrl) {
                img.src = healedUrl;
              }
            } else if (reason !== "missing" && img.getAttribute("src") !== healedUrl) {
              applyGracefulPosterSvgFallbackClient(img, meta);
            }
          });
          return;
        }

        // Tier 3: Sauberer Titel-/Initialen-SVG-Fallback (niemals defektes Bild-Icon)
        applyGracefulPosterSvgFallbackClient(img, meta);
      }

      if (typeof document !== "undefined" && !window.__tmaGlobalCoverHealListenerBound) {
        window.__tmaGlobalCoverHealListenerBound = true;
        document.addEventListener("error", (ev) => {
          const target = ev && ev.target;
          if (!target || target.tagName !== "IMG") return;
          if (target.dataset && target.dataset.coverHealDone === "1") return;
          const inlineErrAttr = target.getAttribute ? String(target.getAttribute("onerror") || "") : "";
          if (inlineErrAttr.includes("healBrokenCoverImageClient")) return;
          const src = String(target.getAttribute("src") || "");
          if (!src || src.startsWith("data:")) return;
          const isManagedCover = Boolean(
            target.classList.contains("lazy-cover-img") ||
            target.classList.contains("detail-cast-photo") ||
            target.classList.contains("person-spotlight-avatar") ||
            target.hasAttribute("data-cover-id") ||
            target.closest(".card-poster-wrap") ||
            target.closest(".detail-sim-card") ||
            src.includes("image.tmdb.org/t/p/")
          );
          if (!isManagedCover) return;
          healBrokenCoverImageClient(target, "error");
        }, true);
      }

      function hydrateLazyCoverImageClient(img) {
        if (!img || !(img instanceof Element)) return;
        if (img._dwellTimer) {
          clearTimeout(img._dwellTimer);
          img._dwellTimer = null;
        }
        pendingIntersectedCoversSet.delete(img);
        const targetSrc = img.getAttribute("data-lazy-src");
        const isMissingCover = img.getAttribute("data-cover-missing") === "1";
        if (!targetSrc) {
          if (lazyCoverObserver) {
            try { lazyCoverObserver.unobserve(img); } catch (_e) {}
          }
          img.classList.remove("is-loading");
          img.classList.add("is-loaded");
          if (isMissingCover) healBrokenCoverImageClient(img, "missing");
          return;
        }
        img._origLazyCoverSrc = targetSrc;
        img.removeAttribute("data-lazy-src");
        if (lazyCoverObserver) {
          try { lazyCoverObserver.unobserve(img); } catch (_e) {}
        }
        try { img.decoding = "async"; } catch (_e) {}
        try { img.referrerPolicy = "no-referrer"; img.setAttribute("referrerpolicy", "no-referrer"); } catch (_e) {}
        const finalizeLoaded = () => {
          const loadedSrc = String(img.getAttribute("src") || "");
          if (img.hasAttribute("data-lazy-src") || loadedSrc === LAZY_POSTER_PLACEHOLDER_SVG) return;
          img.classList.remove("is-loading", "is-poster-broken");
          img.classList.add("is-loaded");
          if (loadedSrc.startsWith("https://")) {
            img.dataset.coverHealDone = "1";
          }
          const wrap = img.closest ? img.closest(".card-poster-wrap") : null;
          if (wrap) wrap.classList.remove("has-poster-fallback");
        };
        if (!img._coverLoadBound) {
          img._coverLoadBound = true;
          img.addEventListener("load", finalizeLoaded);
        }
        img.src = targetSrc;
        if (isMissingCover) {
          healBrokenCoverImageClient(img, "missing");
        }
      }

      let _tvCoverPruneTimer = null;
      function scheduleTvOffscreenCoverPruneClient(centerPageNum) {
        const isTvOrLite = Boolean(
          document.body && (
            document.body.getAttribute("data-device") === "tv" ||
            document.body.getAttribute("data-perf") === "lite" ||
            document.body.classList.contains("perf-lite-mode")
          )
        );
        const keepPageRadius = isTvOrLite ? 2 : 3;
        const loadedSpan = (Number(state.page) || 1) - (Number(state.startPage) || 1);
        if (loadedSpan < keepPageRadius + 1) return;
        if (_tvCoverPruneTimer) clearTimeout(_tvCoverPruneTimer);
        _tvCoverPruneTimer = setTimeout(() => {
          _tvCoverPruneTimer = null;
          const grid = document.getElementById("resultsGridContainer");
          if (!grid) return;
          const anchorPage = Math.max(1, Number(centerPageNum || state.visibleCatalogPage || state.page || 1));
          const obs = ensureLazyCoverIntersectionObserverClient();
          const imgs = grid.querySelectorAll("img.lazy-cover-img[data-page-num]");
          for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            const pNum = Number(img.getAttribute("data-page-num") || 0);
            if (!pNum || Math.abs(pNum - anchorPage) <= keepPageRadius) continue;
            const curSrcAttr = String(img.getAttribute("src") || "").trim();
            const origSrc = img._origLazyCoverSrc || (curSrcAttr.startsWith("https://") ? curSrcAttr : "");
            if (!origSrc || img.hasAttribute("data-lazy-src")) continue;
            const parentCard = img.closest ? img.closest(".card") : null;
            if (parentCard && parentCard.classList.contains("spatial-focus")) continue;
            img._origLazyCoverSrc = origSrc;
            img.setAttribute("data-lazy-src", origSrc);
            img.classList.remove("is-loaded");
            img.src = LAZY_POSTER_PLACEHOLDER_SVG;
            if (_observedLazyCoverImgs) {
              try { _observedLazyCoverImgs.delete(img); } catch (_e) {}
            }
            if (obs) {
              try {
                obs.observe(img);
                if (_observedLazyCoverImgs) _observedLazyCoverImgs.add(img);
              } catch (_e) {}
            }
          }
        }, 260);
      }
      window.scheduleTvOffscreenCoverPruneClient = scheduleTvOffscreenCoverPruneClient;

      let _tvLastScrollMoveTs = 0;

      function ensureLazyCoverIntersectionObserverClient() {
        if (lazyCoverObserver || typeof IntersectionObserver === "undefined") return lazyCoverObserver;
        lazyCoverObserver = new IntersectionObserver(
          (entries) => {
            const isTvMode = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
            const isTvFastScrolling = isTvMode && _tvLastScrollMoveTs > 0 && (Date.now() - _tvLastScrollMoveTs) < 220;
            for (const entry of entries) {
              const img = entry.target;
              if (!img) continue;
              if (entry.isIntersecting) {
                img._isIntersectingViewportZone = true;
                if (!catalogCoversUnlocked) {
                  pendingIntersectedCoversSet.add(img);
                  continue;
                }
                if (isTvFastScrolling) {
                  const parentCard = img.closest ? img.closest(".card") : null;
                  if (parentCard && parentCard.classList.contains("spatial-focus")) {
                    hydrateLazyCoverImageClient(img);
                  } else if (!img._dwellTimer) {
                    img._dwellTimer = setTimeout(() => {
                      img._dwellTimer = null;
                      if (!img._isIntersectingViewportZone || !catalogCoversUnlocked) return;
                      hydrateLazyCoverImageClient(img);
                    }, 140);
                  }
                } else {
                  hydrateLazyCoverImageClient(img);
                }
              } else {
                img._isIntersectingViewportZone = false;
                pendingIntersectedCoversSet.delete(img);
                if (img._dwellTimer) {
                  clearTimeout(img._dwellTimer);
                  img._dwellTimer = null;
                }
              }
            }
          },
          {
            root: null,
            rootMargin: (document.body && document.body.getAttribute("data-device") === "tv") ? "40% 0px 40% 0px" : "65% 0px 65% 0px",
            threshold: 0.01
          }
        );
        return lazyCoverObserver;
      }

      function preloadCatalogPageCoversClient(pageNum) {
        const isTvMode = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const targetPageStr = String(pageNum || state.startPage || 1);
        const imgs = Array.from(
          document.querySelectorAll(
            '#resultsGridContainer img.lazy-cover-img[data-lazy-src][data-page-num="' + targetPageStr + '"]'
          )
        );
        const rawList = imgs.length > 0
          ? imgs
          : Array.from(document.querySelectorAll("#resultsGridContainer img.lazy-cover-img[data-lazy-src]")).slice(0, 20);
        const listToLoad = rawList.slice(0, isTvMode ? 8 : 12);
        if (!listToLoad.length) return;
        const batchSize = isTvMode ? 4 : 6;
        let idx = 0;
        const loadBatch = () => {
          if (!catalogCoversUnlocked) return;
          const slice = listToLoad.slice(idx, idx + batchSize);
          idx += batchSize;
          for (const img of slice) {
            hydrateLazyCoverImageClient(img);
          }
          if (idx < listToLoad.length) {
            requestAnimationFrame(loadBatch);
          }
        };
        loadBatch();
      }

      function unlockCatalogCoversLoadingClient(preloadFirstPage = true) {
        const wasLocked = !catalogCoversUnlocked;
        catalogCoversUnlocked = true;
        if (pendingIntersectedCoversSet.size > 0) {
          const queued = Array.from(pendingIntersectedCoversSet);
          pendingIntersectedCoversSet.clear();
          queued.forEach((img) => hydrateLazyCoverImageClient(img));
        }
        if (wasLocked && preloadFirstPage) {
          preloadCatalogPageCoversClient(state.startPage || 1);
        }
      }

      function preloadSingleImageUrlClient(url, highPriority = false) {
        return new Promise((resolve) => {
          if (!url || preloadedHeroSlideUrlsSet.has(url)) {
            resolve(true);
            return;
          }
          let settled = false;
          const finish = (loadedOk) => {
            if (settled) return;
            settled = true;
            if (loadedOk) {
              if (preloadedHeroSlideUrlsSet.size >= 24) {
                const oldestUrl = preloadedHeroSlideUrlsSet.values().next().value;
                if (oldestUrl !== undefined) preloadedHeroSlideUrlsSet.delete(oldestUrl);
              }
              preloadedHeroSlideUrlsSet.add(url);
            }
            resolve(Boolean(loadedOk));
          };
          const timer = setTimeout(() => finish(false), highPriority ? 360 : 900);
          try {
            const img = new Image();
            img.referrerPolicy = "no-referrer";
            if (highPriority && "fetchPriority" in img) {
              try { img.fetchPriority = "high"; } catch (_e) {}
            }
            img.onload = () => { clearTimeout(timer); finish(true); };
            img.onerror = () => { clearTimeout(timer); finish(false); };
            img.src = url;
          } catch (_err) {
            clearTimeout(timer);
            finish(false);
          }
        });
      }

      async function preloadHeroSlideAssetsPairClient(slideObj, highPriority = false) {
        if (!slideObj) return;
        const slideType = typeof resolveHeroSlideTypeCodeClient === "function"
          ? resolveHeroSlideTypeCodeClient(slideObj)
          : ((slideObj.typeCode === "m" || slideObj.media_type === "movie" || slideObj.media_type === "m")
              ? "m"
              : ((slideObj.typeCode === "s" || slideObj.media_type === "tv" || slideObj.media_type === "s" || (slideObj.first_air_date && !slideObj.release_date)) ? "s" : (state.type === "s" ? "s" : "m")));
        if (typeof ensureHeroSlideClearLogoClient === "function") {
          ensureHeroSlideClearLogoClient(slideObj, slideType);
        }
        const bpUrl = typeof resolveHeroSlideBackdropUrlClient === "function" ? resolveHeroSlideBackdropUrlClient(slideObj) : "";
        const posterUrl = typeof resolveHeroSlidePosterUrlClient === "function" ? resolveHeroSlidePosterUrlClient(slideObj, "w780") : "";
        const isPortraitViewport = (window.innerHeight || 768) > (window.innerWidth || 1024);
        const primaryUrl = isPortraitViewport ? (posterUrl || bpUrl) : (bpUrl || posterUrl);
        if (primaryUrl) {
          await preloadSingleImageUrlClient(primaryUrl, highPriority);
        }
      }

      const _observedLazyCoverImgs = typeof WeakSet !== "undefined" ? new WeakSet() : null;

      function hydrateAllLazyCoversInContainerClient(rootEl, maxCount = 24) {
        const scope = rootEl || document;
        if (!scope || typeof scope.querySelectorAll !== "function") return;
        const imgs = scope.querySelectorAll("img.lazy-cover-img[data-lazy-src]");
        const limit = Math.min(imgs.length, Math.max(1, Number(maxCount || 24)));
        for (let i = 0; i < limit; i++) {
          hydrateLazyCoverImageClient(imgs[i]);
        }
      }

      function observeLazyCoversInContainerClient(rootEl) {
        const scope = rootEl || document;
        if (!scope || typeof scope.querySelectorAll !== "function") return;
        const obs = ensureLazyCoverIntersectionObserverClient();
        const imgs = scope.querySelectorAll('img.lazy-cover-img[data-lazy-src], img.lazy-cover-img[data-cover-missing="1"]');
        if (!obs) {
          for (let i = 0; i < imgs.length; i++) hydrateLazyCoverImageClient(imgs[i]);
          return;
        }
        for (let i = 0; i < imgs.length; i++) {
          const img = imgs[i];
          if (_observedLazyCoverImgs) {
            if (_observedLazyCoverImgs.has(img)) continue;
            _observedLazyCoverImgs.add(img);
          }
          obs.observe(img);
        }
      }

      let _observedInfiniteSentinelEl = null;

      function ensureInfiniteScrollSentinelObserverClient() {
        if (typeof IntersectionObserver === "undefined") return;
        const sentinelEl = document.getElementById("infiniteScrollSentinel");
        if (!sentinelEl) {
          if (infiniteScrollSentinelObserver) infiniteScrollSentinelObserver.disconnect();
          _observedInfiniteSentinelEl = null;
          return;
        }
        if (infiniteScrollSentinelObserver && _observedInfiniteSentinelEl === sentinelEl) {
          return;
        }
        if (infiniteScrollSentinelObserver) {
          infiniteScrollSentinelObserver.disconnect();
        }
        infiniteScrollSentinelObserver = new IntersectionObserver(
          (entries) => {
            if (typeof document !== "undefined" && document.hidden) return;
            if (state.currentView !== "discover" && !state.isSearchMode) return;
            if (Date.now() < (window._tpLoadMoreAutoCooldownUntil || 0)) return;
            if (
              document.getElementById("modalRoot")?.firstElementChild ||
              document.getElementById("subModalOverlayRoot")?.firstElementChild ||
              document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
              document.getElementById("lightboxRoot")?.firstElementChild ||
              document.querySelector(".tp-overlay-backdrop") ||
              document.getElementById("customDialogRoot")?.firstElementChild ||
              (typeof isAnySideMenuOpenClient === "function" && isAnySideMenuOpenClient()) ||
              (typeof window.isPhoneControllingTvClient === "function" && window.isPhoneControllingTvClient())
            ) {
              return;
            }
            for (const entry of entries) {
              if (entry.isIntersecting && state.hasMorePages && !state.loadingMore) {
                const sliderBlocking = Boolean(
                  isHeroStageAvailableForCurrentViewClient() &&
                  !heroCurtainScrolledToCatalog
                );
                if (!sliderBlocking && typeof loadMoreResults === "function") {
                  loadMoreResults(true);
                }
              }
            }
          },
          {
            root: null,
            rootMargin: "0px 0px 450px 0px",
            threshold: 0.01
          }
        );
        _observedInfiniteSentinelEl = sentinelEl;
        infiniteScrollSentinelObserver.observe(sentinelEl);
      }

      let catalogPageTrackObservedGridEl = null;
      const catalogPageTrackObservedPages = new Set();

      function ensureCatalogPageTrackObserverClient(rootEl) {
        if (typeof IntersectionObserver === "undefined") return;
        if (!catalogPageTrackObserver) {
          catalogPageTrackObserver = new IntersectionObserver(
            (entries) => {
              let bestPage = null;
              let bestTop = Infinity;
              for (const entry of entries) {
                if (entry.isIntersecting) {
                  const pAttr = Number(entry.target.getAttribute("data-page-num") || 0);
                  if (pAttr > 0 && entry.boundingClientRect.top < bestTop) {
                    bestTop = entry.boundingClientRect.top;
                    bestPage = pAttr;
                  }
                }
              }
              if (bestPage && bestPage !== state.visibleCatalogPage) {
                state.visibleCatalogPage = bestPage;
                syncSmartPageIndicatorDomClient(true);
                scheduleTvOffscreenCoverPruneClient(bestPage);
              }
            },
            {
              root: null,
              rootMargin: "-15% 0px -55% 0px",
              threshold: 0.05
            }
          );
        }
        const scope = rootEl || document.getElementById("resultsGridContainer");
        if (!scope || typeof scope.querySelectorAll !== "function") return;
        if (scope !== catalogPageTrackObservedGridEl) {
          catalogPageTrackObserver.disconnect();
          catalogPageTrackObservedGridEl = scope;
          catalogPageTrackObservedPages.clear();
        }
        // Pro Katalog-Seite nur erste & letzte Anker-Karte beobachten (statt alle 20+ Karten) -> ~90 % weniger Observer-Last beim TV-Scrollen
        const cards = scope.querySelectorAll(".card[data-page-num]");
        const pageBounds = new Map();
        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const pNum = Number(card.getAttribute("data-page-num") || 0);
          if (!pNum || catalogPageTrackObservedPages.has(pNum)) continue;
          const entry = pageBounds.get(pNum);
          if (!entry) {
            pageBounds.set(pNum, { first: card, last: card });
          } else {
            entry.last = card;
          }
        }
        pageBounds.forEach((bounds, pNum) => {
          catalogPageTrackObservedPages.add(pNum);
          catalogPageTrackObserver.observe(bounds.first);
          if (bounds.last && bounds.last !== bounds.first) {
            catalogPageTrackObserver.observe(bounds.last);
          }
        });
      }

      let lastPageIndicatorDomSig = "";
      function syncSmartPageIndicatorDomClient(pulseActive = false) {
        const totPages = Math.max(1, Number(state.totalPages) || 1);
        const curLoadedMaxPage = Math.max(1, Number(state.page) || 1);
        const startP = Math.max(1, Math.min(curLoadedMaxPage, Number(state.startPage) || 1));
        const visPage = Math.max(startP, Math.min(curLoadedMaxPage, Number(state.visibleCatalogPage) || curLoadedMaxPage));

        const isCatalogVisible = Boolean(
          (state.currentView === "discover" || state.isSearchMode) &&
          !state.currentCollectionId &&
          !state.currentUniverseId &&
          !state.currentPersonId &&
          totPages > 1 &&
          state.items.length > 0 &&
          !(document.body && document.body.classList.contains("in-hero-slider")) &&
          (!isHeroStageAvailableForCurrentViewClient() || heroCurtainScrolledToCatalog || (window.scrollY || window.pageYOffset || 0) > 20)
        );

        let floatBtn = document.getElementById("smartPageIndicatorBtn");
        if (!floatBtn && document.body) {
          floatBtn = document.createElement("button");
          floatBtn.type = "button";
          floatBtn.id = "smartPageIndicatorBtn";
          floatBtn.setAttribute("onclick", "openPageJumpModalClient()");
          floatBtn.setAttribute("title", "Aktuelle Seite – Klicken oder Enter für direkte Seitenwahl (TV & Touch)");
          document.body.appendChild(floatBtn);
        }

        const nextSig = visPage + "|" + totPages + "|" + startP + "|" + curLoadedMaxPage + "|" + (state.hasMorePages ? "1" : "0") + "|" + (isCatalogVisible ? "1" : "0");
        const topPill = document.getElementById("sectionPageCounterPill");
        if (nextSig !== lastPageIndicatorDomSig || (topPill && !topPill._sigSynced)) {
          lastPageIndicatorDomSig = nextSig;
          if (topPill) {
            topPill.replaceChildren(
              tpUiIcoNodeClient("file", "ui-ico-xs"),
              document.createTextNode("Seite " + visPage + " / " + totPages + " ▾")
            );
            topPill._sigSynced = true;
          }

          const sentinelInfo = document.getElementById("infiniteScrollStatusLabel");
          if (sentinelInfo) {
            if (state.hasMorePages && curLoadedMaxPage < totPages) {
              sentinelInfo.replaceChildren(
                tpElClient("span", { "class": "ui-inline" }, [
                  tpUiIcoNodeClient("file", "ui-ico-xs"),
                  "Seiten " + startP + (curLoadedMaxPage > startP ? ("–" + curLoadedMaxPage) : "") + " von " + totPages + " geladen"
                ])
              );
            } else if (totPages > 1) {
              sentinelInfo.replaceChildren(
                tpElClient("span", { "class": "ui-inline" }, [
                  tpUiIcoNodeClient("check", "ui-ico-xs"),
                  "Alle " + totPages + " Seiten geladen"
                ])
              );
            }
          }
          const manualMoreBtn = document.getElementById("manualLoadMoreBtn");
          if (manualMoreBtn) {
            if (state.hasMorePages && curLoadedMaxPage < totPages) {
              manualMoreBtn.style.display = "inline-flex";
              manualMoreBtn.replaceChildren(
                tpUiIcoNodeClient("plus", "ui-ico-xs"),
                document.createTextNode("Seite " + (curLoadedMaxPage + 1) + " laden")
              );
            } else {
              const wasFocusedMore = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl === manualMoreBtn);
              manualMoreBtn.style.display = "none";
              if (wasFocusedMore) {
                if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
                const fallbackBottom = document.getElementById("bottomPageCounterPill");
                const fallbackCards = document.querySelectorAll("#resultsGridContainer .card");
                const fallbackLastCard = fallbackCards.length ? fallbackCards[fallbackCards.length - 1] : null;
                const nextTarget = (fallbackBottom && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(fallbackBottom)))
                  ? fallbackBottom
                  : fallbackLastCard;
                if (nextTarget && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
                  jumpSpatialFocus(nextTarget, false);
                } else {
                  if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                  currentSpatialEl = null;
                }
              }
            }
          }
          const bottomPill = document.getElementById("bottomPageCounterPill");
          if (bottomPill) {
            bottomPill.replaceChildren(
              tpUiIcoNodeClient("target", "ui-ico-xs"),
              document.createTextNode("Seite wählen (" + visPage + " / " + totPages + ") ▾")
            );
          }

          if (floatBtn) {
            if (!isCatalogVisible) {
              const wasFocusedFloat = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl === floatBtn);
              floatBtn.style.display = "none";
              if (wasFocusedFloat) {
                if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
                if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && !(typeof isUserInHeroSliderFront === "function" && isUserInHeroSliderFront()) && typeof focusFirstResultCard === "function") {
                  focusFirstResultCard(false);
                } else {
                  if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                  currentSpatialEl = null;
                }
              }
            } else {
              floatBtn.style.display = "inline-flex";
              floatBtn.replaceChildren(
                tpElClient("span", { "class": "ui-inline" }, [
                  tpUiIcoNodeClient("file", "ui-ico-xs"),
                  "Seite " + visPage + " / " + totPages
                ]),
                tpElClient("span", { style: "font-size:10px;opacity:0.8", text: "▾" })
              );
            }
          }
        }

        if (pulseActive && floatBtn && isCatalogVisible) {
          if (!floatBtn.classList.contains("is-scrolling-active")) {
            floatBtn.classList.add("is-scrolling-active");
          }
          if (smartPageIndicatorIdleTimer) clearTimeout(smartPageIndicatorIdleTimer);
          smartPageIndicatorIdleTimer = setTimeout(() => {
            floatBtn.classList.remove("is-scrolling-active");
          }, 1400);
        }
      }

      let pendingModalJumpPage = 1;

      function updatePageJumpModalDomValueClient(nextVal) {
        const totPages = Math.max(1, Number(state.totalPages) || 1);
        pendingModalJumpPage = Math.max(1, Math.min(totPages, Math.round(Number(nextVal) || 1)));
        const titleNumEl = document.getElementById("pageJumpLiveTargetLabel");
        if (titleNumEl) titleNumEl.textContent = "Seite " + pendingModalJumpPage + " von " + totPages;
        const sliderEl = document.getElementById("pageJumpRangeSlider");
        if (sliderEl && Number(sliderEl.value) !== pendingModalJumpPage) {
          sliderEl.value = String(pendingModalJumpPage);
        }
        const numInp = document.getElementById("pageJumpNumberInput");
        if (numInp && document.activeElement !== numInp) {
          numInp.value = String(pendingModalJumpPage);
        }
        const confirmBtn = document.getElementById("pageJumpConfirmBtn");
        if (confirmBtn) {
          confirmBtn.textContent = "🚀 Zu Seite " + pendingModalJumpPage + " springen";
        }
      }

      function adjustPageJumpModalValueClient(deltaOrTarget, isAbsolute = false) {
        triggerTmaHapticClient("selection");
        const nextVal = isAbsolute ? Number(deltaOrTarget) : (pendingModalJumpPage + Number(deltaOrTarget));
        updatePageJumpModalDomValueClient(nextVal);
      }

      function closePageJumpModalClient() {
        const dialogRoot = document.getElementById("customDialogRoot");
        if (dialogRoot) tpClearElClient(dialogRoot);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        const savedReturnEl = window._tpPageJumpReturnEl || null;
        window._tpPageJumpReturnEl = null;
        const isUsable = (el) => Boolean(
          el &&
          el.isConnected &&
          !el.disabled &&
          (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(el))
        );
        const inHero = Boolean(document.body && document.body.classList.contains("in-hero-slider"));
        const fallbackCands = inHero
          ? [document.getElementById("heroBtnPlay"), document.getElementById("heroBtnTrailer"), document.getElementById("heroBtnDetails")]
          : [
              document.querySelector("#resultsGridContainer .card.spatial-focus"),
              document.querySelector("#resultsGridContainer .card"),
              document.getElementById("smartPageIndicatorBtn"),
              document.getElementById("sectionPageCounterPill")
            ];
        const returnBtn = isUsable(savedReturnEl) ? savedReturnEl : (fallbackCands.find(isUsable) || null);
        if (returnBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(returnBtn, false);
        } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          currentSpatialEl = null;
        }
      }

      async function confirmPageJumpModalClient(targetOverride = null) {
        const totPages = Math.max(1, Number(state.totalPages) || 1);
        const rawTarget = targetOverride !== null ? Number(targetOverride) : pendingModalJumpPage;
        const targetP = Math.max(1, Math.min(totPages, Math.round(Number.isFinite(rawTarget) ? rawTarget : pendingModalJumpPage) || 1));
        const dialogRoot = document.getElementById("customDialogRoot");
        if (dialogRoot) tpClearElClient(dialogRoot);
        window._tpPageJumpReturnEl = null;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        triggerTmaHapticClient("medium");
        // Falls die Seite bereits im aktuellen Endlos-Grid geladen ist, direkt weich zur ersten Karte dieser Seite scrollen!
        const firstCardOnPage = document.querySelector('#resultsGridContainer .card[data-page-num="' + targetP + '"]');
        if (firstCardOnPage) {
          if (!heroCurtainScrolledToCatalog && isHeroStageAvailableForCurrentViewClient()) {
            animateHeroCatalogSnapScrollClient(getHeroCatalogSnapScrollYClient());
          }
          state.visibleCatalogPage = targetP;
          syncSmartPageIndicatorDomClient(true);
          if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(firstCardOnPage, true);
          } else {
            if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              currentSpatialEl = null;
            }
            firstCardOnPage.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "start" });
          }
          return;
        }
        if (typeof jumpToPage === "function") {
          await jumpToPage(targetP);
        }
      }

      function openPageJumpModalClient() {
        const totPages = Math.max(1, Number(state.totalPages) || 1);
        if (totPages <= 1) return;
        triggerTmaHapticClient("light");
        const curPage = Math.max(1, Math.min(totPages, Number(state.visibleCatalogPage || state.page) || 1));
        const curLoadedMax = Math.max(1, Number(state.page) || 1);
        const startLoaded = Math.max(1, Math.min(curLoadedMax, Number(state.startPage) || 1));
        pendingModalJumpPage = curPage;
        const dialogRoot = document.getElementById("customDialogRoot");
        if (!dialogRoot) return;
        const prevTriggerEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected && !dialogRoot.contains(currentSpatialEl))
          ? currentSpatialEl
          : (document.activeElement && document.activeElement !== document.body && !dialogRoot.contains(document.activeElement) ? document.activeElement : null);
        window._tpPageJumpReturnEl = prevTriggerEl;

        // 1-Klick-Schnellwahl-Seiten (Anfang, Nachbarseiten, Mitte, Ende) berechnen
        const quickSet = new Set([1, totPages]);
        if (totPages >= 4) quickSet.add(Math.max(1, Math.round(totPages / 2)));
        if (totPages >= 8) {
          quickSet.add(Math.max(1, Math.round(totPages * 0.25)));
          quickSet.add(Math.max(1, Math.round(totPages * 0.75)));
        }
        for (let d = -2; d <= 2; d++) {
          const p = curPage + d;
          if (p >= 1 && p <= totPages) quickSet.add(p);
        }
        const quickPages = Array.from(quickSet).sort((a, b) => a - b);
        const quickButtonNodes = quickPages.map((p) => tpElClient("button", {
          type: "button",
          "class": "page-jump-btn" + (p === curPage ? " active" : ""),
          title: "Direkt zu Seite " + p + " springen",
          text: p === 1 && curPage !== 1 ? "⏮ 1" : (p === totPages && curPage !== totPages ? (totPages + " ⏭") : String(p)),
          onClick: () => confirmPageJumpModalClient(p)
        }));

        const loadedRangeText = startLoaded === curLoadedMax
          ? ("Seite " + startLoaded + " im Stream geladen")
          : ("Seiten " + startLoaded + "–" + curLoadedMax + " im Stream geladen");

        const numInpEl = tpElClient("input", {
          id: "pageJumpNumberInput",
          type: "number",
          min: "1",
          max: String(totPages),
          "class": "page-jump-number-inp"
        });
        numInpEl.value = String(curPage);
        numInpEl.addEventListener("input", () => updatePageJumpModalDomValueClient(numInpEl.value));
        numInpEl.addEventListener("keydown", (ev) => {
          if (!ev.isComposing && ev.keyCode !== 229 && ev.key === "Enter") {
            ev.preventDefault();
            ev.stopPropagation();
            confirmPageJumpModalClient(numInpEl.value);
          }
        });

        const rangeEl = tpElClient("input", {
          id: "pageJumpRangeSlider",
          type: "range",
          min: "1",
          max: String(totPages),
          "class": "page-jump-slider"
        });
        rangeEl.value = String(curPage);
        rangeEl.addEventListener("input", () => updatePageJumpModalDomValueClient(rangeEl.value));

        const stepBtns = [
          { lbl: "⏮ 1", val: 1, abs: true },
          { lbl: "-10", val: -10, abs: false },
          { lbl: "-5", val: -5, abs: false },
          { lbl: "-1", val: -1, abs: false },
          { lbl: "+1", val: 1, abs: false },
          { lbl: "+5", val: 5, abs: false },
          { lbl: "+10", val: 10, abs: false },
          { lbl: totPages + " ⏭", val: totPages, abs: true }
        ].map((st) => tpElClient("button", {
          type: "button",
          "class": "page-step-btn",
          text: st.lbl,
          onClick: () => adjustPageJumpModalValueClient(st.val, st.abs)
        }));

        const footerBtns = [
          tpElClient("button", {
            type: "button",
            id: "pageJumpConfirmBtn",
            "class": "btn blue",
            style: "flex:1;padding:10px 14px;font-size:13px;font-weight:900;justify-content:center",
            text: "🚀 Zu Seite " + curPage + " springen",
            onClick: () => confirmPageJumpModalClient()
          })
        ];
        if (curPage > 1) {
          footerBtns.push(tpElClient("button", {
            type: "button",
            "class": "btn",
            style: "padding:10px 12px;font-size:12px",
            text: "⬆ Seite 1",
            onClick: () => confirmPageJumpModalClient(1)
          }));
        }

        const pjBackdrop = tpElClient("div", {
          "class": "page-jump-modal-backdrop",
          onClick: (ev) => { if (ev.target === pjBackdrop) closePageJumpModalClient(); }
        }, [
          tpElClient("div", {
            "class": "page-jump-modal-box",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": "Seiten-Schnellwahl"
          }, [
            tpElClient("div", { "class": "tp-overlay-header is-top-aligned" }, [
              tpElClient("div", { "class": "tp-overlay-title-wrap" }, [
                tpElClient("div", { "class": "tp-overlay-title", text: "🎯 Seiten-Schnellwahl" }),
                tpElClient("div", { "class": "tp-overlay-subtitle", text: loadedRangeText + " • " + totPages + " Seiten gesamt" })
              ]),
              tpElClient("button", {
                type: "button",
                "class": "btn close-slate tp-close-btn",
                title: "Schließen (Esc)",
                "aria-label": "Schließen",
                onClick: () => closePageJumpModalClient()
              }, [tpUiIcoNodeClient("x", "ui-ico tp-close-ico")])
            ]),
            tpElClient("div", { style: "display:flex;flex-direction:column;gap:6px" }, [
              tpElClient("div", { style: "font-size:11px;color:var(--muted);font-weight:800;letter-spacing:0.3px", text: "DIREKT-SPRUNG" }),
              tpElClient("div", { "class": "page-jump-row", style: "justify-content:flex-start" }, quickButtonNodes)
            ]),
            tpElClient("div", { "class": "page-jump-target-card" }, [
              tpElClient("div", null, [
                tpElClient("div", { style: "font-size:11px;color:var(--muted);font-weight:700", text: "ZIELSEITE WÄHLEN" }),
                tpElClient("div", {
                  id: "pageJumpLiveTargetLabel",
                  style: "font-size:17px;font-weight:900;color:var(--accent);margin-top:2px",
                  text: "Seite " + curPage + " von " + totPages
                })
              ]),
              tpElClient("div", { style: "display:flex;align-items:center;gap:6px" }, [
                tpElClient("span", { style: "font-size:11.5px;color:var(--text);font-weight:700", text: "Nr.:" }),
                numInpEl
              ])
            ]),
            tpElClient("div", { style: "display:flex;flex-direction:column;gap:6px" }, [
              rangeEl,
              tpElClient("div", { style: "display:flex;justify-content:space-between;font-size:11px;color:var(--muted);font-weight:700" }, [
                tpElClient("span", { text: "Seite 1" }),
                tpElClient("span", { text: "Mitte (" + Math.max(1, Math.round(totPages / 2)) + ")" }),
                tpElClient("span", { text: "Seite " + totPages })
              ])
            ]),
            tpElClient("div", { "class": "page-step-grid" }, stepBtns),
            tpElClient("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-top:2px" }, footerBtns)
          ])
        ]);
        dialogRoot.replaceChildren(pjBackdrop);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        const confirmBtn = document.getElementById("pageJumpConfirmBtn");
        if (confirmBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          setTimeout(() => {
            if (confirmBtn.isConnected && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(confirmBtn, false);
          }, 30);
        }
      }

      async function preloadHeroSlidesAndUnlockCoversClient() {
        const mySeq = ++heroWaterfallSeq;
        const gridEl = document.getElementById("resultsGridContainer");
        observeLazyCoversInContainerClient(gridEl || document);
        ensureInfiniteScrollSentinelObserverClient();
        ensureCatalogPageTrackObserverClient(gridEl);
        syncSmartPageIndicatorDomClient(false);

        const sliderIsActiveFront = Boolean(
          isHeroStageAvailableForCurrentViewClient() &&
          !heroCurtainScrolledToCatalog
        );

        if (!sliderIsActiveFront) {
          unlockCatalogCoversLoadingClient(true);
          return;
        }

        // Stufe 1: Zuerst exklusiv Slide 1 laden (Katalog-Cover warten kurz, sofern der Nutzer nicht bereits runterscrollt)
        catalogCoversUnlocked = false;
        const slidesSnapshot = state.heroSlides.slice();
        await preloadHeroSlideAssetsPairClient(slidesSnapshot[0], true);
        if (mySeq !== heroWaterfallSeq) return;

        // Stufe 2: Ab Slide 2 parallel die sichtbaren Katalog-Cover vorladen + IntersectionObserver freischalten,
        // während weitere Slides nacheinander geladen werden (universal begrenzt: max. 3 Slides vorab auf Desktop/Mobil, 2 auf TV).
        unlockCatalogCoversLoadingClient(true);
        const isTvOrLiteHeroWaterfall = Boolean(
          document.body &&
          (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite")
        );
        const maxWaterfallSlides = Math.min(slidesSnapshot.length, isTvOrLiteHeroWaterfall ? 2 : 3);
        for (let i = 1; i < maxWaterfallSlides; i++) {
          if (mySeq !== heroWaterfallSeq) return;
          if (heroCurtainScrolledToCatalog || isHeroEffectivelyHiddenClient() || !isHeroStageAvailableForCurrentViewClient()) return;
          await preloadHeroSlideAssetsPairClient(slidesSnapshot[i], false);
        }
      }

      let catalogWindowScrollRafPending = false;
      window.addEventListener("scroll", () => {
        if (document.body && document.body.getAttribute("data-device") === "tv") {
          _tvLastScrollMoveTs = Date.now();
        }
        if (catalogWindowScrollRafPending) return;
        catalogWindowScrollRafPending = true;
        requestAnimationFrame(() => {
          catalogWindowScrollRafPending = false;
          const y = window.scrollY || window.pageYOffset || 0;
          if (typeof syncHeroScrollFadeAndTopBarStateClient === "function") {
            syncHeroScrollFadeAndTopBarStateClient();
          }
          if (y > 8 || heroCurtainScrolledToCatalog) {
            if (!catalogCoversUnlocked) {
              unlockCatalogCoversLoadingClient(true);
            }
            syncSmartPageIndicatorDomClient(true);
          } else {
            syncSmartPageIndicatorDomClient(false);
          }
        });
      }, { passive: true });

      function setHeroPointerHover(isHovered) {
        heroPointerHovered = Boolean(isHovered);
      }

      function formatCollapsedHeroSearchPlaceholderClient(hero, isCompactMobilePill) {
        if (!hero) return isCompactMobilePill ? "Suchen…" : "Film, Serie, Studio, Person oder (Jahr)...";
        const heroType = typeof resolveHeroSlideTypeCodeClient === "function"
          ? resolveHeroSlideTypeCodeClient(hero)
          : ((hero.typeCode === "m" || hero.media_type === "movie" || hero.media_type === "m")
              ? "m"
              : ((hero.typeCode === "s" || hero.media_type === "tv" || hero.media_type === "s" || (hero.first_air_date && !hero.release_date)) ? "s" : (state.type === "s" ? "s" : "m")));
        const isMovie = heroType === "m";
        const titleRaw = String(hero.title || hero.name || "").trim();
        if (!titleRaw) return isCompactMobilePill ? "Suchen…" : "Film, Serie, Studio, Person oder (Jahr)...";
        if (isCompactMobilePill) {
          return "💡 " + titleRaw;
        }
        const voteStr = hero.vote_average ? ("★ " + hero.vote_average.toFixed(1)) : "";
        const yearStr = String(hero.release_date || hero.first_air_date || "").slice(0, 4);
        const typeLabel = isMovie ? "Film" : "Serie";
        const genreItems = typeof resolveHeroGenreItemsClient === "function"
          ? resolveHeroGenreItemsClient(hero, isMovie).slice(0, 2)
          : [];
        const genreStr = genreItems.length ? genreItems.map(g => g.name).join(", ") : "";
        const metaParts = [voteStr, yearStr, typeLabel, genreStr].filter(Boolean);
        return "💡 " + titleRaw + (metaParts.length ? (" · " + metaParts.join(" · ")) : "") + " — Tippen zum Suchen…";
      }

      function isMobileCompactSearchPillActiveClient() {
        const w = window.innerWidth || document.documentElement.clientWidth || 1024;
        if (w > 760) return false;
        const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
        return !(hdr && hdr.classList.contains("mobile-search-expanded"));
      }

      let heroManualPeekOpen = false;

      function isHeroEffectivelyHiddenClient() {
        return Boolean(state && state.heroHidden && !heroManualPeekOpen);
      }

      function isHeroStageAvailableForCurrentViewClient() {
        if (!document.body || isHeroEffectivelyHiddenClient()) return false;
        if (!Array.isArray(state.heroSlides) || state.heroSlides.length === 0) return false;
        if (state.isSearchMode) {
          return Array.isArray(state.items) && state.items.length >= 2;
        }
        return !state.currentView || state.currentView === "discover";
      }

      function isUserInHeroSliderFront() {
        if (!isHeroStageAvailableForCurrentViewClient()) return false;
        if (heroCurtainScrolledToCatalog || document.body.classList.contains("hero-scrolled-past")) return false;
        const y = window.scrollY || window.pageYOffset || 0;
        return y <= 20;
      }

      let smoothContainerScrollRafMap = typeof WeakMap !== "undefined" ? new WeakMap() : null;

      function animateContainerScrollTopSmoothClient(scrollEl, targetTop, durationMs = 380) {
        if (!scrollEl) return;
        const clampedTarget = Math.max(0, Number(targetTop) || 0);
        const startTop = Number(scrollEl.scrollTop) || 0;
        const delta = clampedTarget - startTop;
        if (Math.abs(delta) < 2) {
          scrollEl.scrollTop = clampedTarget;
          return;
        }
        const prefersReduced = Boolean(
          typeof window !== "undefined" &&
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
        );
        const isTvSnap = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        if (smoothContainerScrollRafMap && smoothContainerScrollRafMap.has(scrollEl)) {
          cancelAnimationFrame(smoothContainerScrollRafMap.get(scrollEl));
          smoothContainerScrollRafMap.delete(scrollEl);
        }
        if (prefersReduced || isTvSnap || durationMs <= 0) {
          scrollEl.scrollTop = clampedTarget;
          return;
        }
        const startTime = performance.now();
        const step = (now) => {
          const elapsed = now - startTime;
          const progress = Math.max(0, Math.min(1, elapsed / durationMs));
          // Sanfte Kino-Vorhang-Kurve (easeOutQuint-inspiriert wie Hero-Slider)
          const eased = 1 - Math.pow(1 - progress, 4);
          scrollEl.scrollTop = startTop + delta * eased;
          if (progress < 1) {
            const rafId = requestAnimationFrame(step);
            if (smoothContainerScrollRafMap) smoothContainerScrollRafMap.set(scrollEl, rafId);
          } else {
            scrollEl.scrollTop = clampedTarget;
            if (smoothContainerScrollRafMap) smoothContainerScrollRafMap.delete(scrollEl);
          }
        };
        const firstRaf = requestAnimationFrame(step);
        if (smoothContainerScrollRafMap) smoothContainerScrollRafMap.set(scrollEl, firstRaf);
      }

      function scrollDetailModalToHeroStageTopClient() {
        if (typeof setDetailCurtainZoneClient === "function") {
          setDetailCurtainZoneClient(false);
          return;
        }
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        if (!modalBackdrop || modalBackdrop.scrollTop <= 1) return;
        animateContainerScrollTopSmoothClient(modalBackdrop, 0, 380);
      }

      function syncHeroSearchPlaceholderAndToggleBtnClient() {
        if (document.body) {
          document.body.classList.toggle("in-hero-slider", isUserInHeroSliderFront());
        }
        const hideBtn = document.getElementById("heroHideBtn");
        const isEffectivelyHidden = isHeroEffectivelyHiddenClient();
        const isScrolledPast = Boolean(
          heroCurtainScrolledToCatalog ||
          (document.body && document.body.classList.contains("hero-scrolled-past"))
        );
        const isCollapsed = Boolean(isEffectivelyHidden || isScrolledPast);
        const showCompactSpotlightHint = isCollapsed;
        if (hideBtn && hideBtn._lastCollapsed !== isCollapsed) {
          hideBtn._lastCollapsed = isCollapsed;
          hideBtn.classList.toggle("is-collapsed-state", isCollapsed);
          hideBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
          hideBtn.setAttribute(
            "title",
            isCollapsed
              ? "Hero-Slider dauerhaft ausklappen"
              : "Hero-Slider dauerhaft einklappen"
          );
          hideBtn.replaceChildren(
            tpElClient("span", { "class": "top-btn-icon" }, [
              tpSvgElClient("svg", { "class": "ui-ico", viewBox: "0 0 24 24", "aria-hidden": "true" }, [
                tpSvgElClient("path", { d: isCollapsed ? "m6 9 6 6 6-6" : "m18 15-6-6-6 6" })
              ])
            ]),
            tpElClient("span", { "class": "top-btn-label", text: isCollapsed ? "Ausklappen" : "Einklappen" })
          );
        }
        const inp = document.getElementById("searchInput");
        if (!inp) return;
        const compactPill = isMobileCompactSearchPillActiveClient();
        const onHeroCapableView = (!state.currentView || state.currentView === "discover") && !state.isSearchMode;
        if (showCompactSpotlightHint && onHeroCapableView && Array.isArray(state.heroSlides) && state.heroSlides.length > 0) {
          const hero = state.heroSlides[state.heroIndex] || state.heroSlides[0];
          const nextPh = formatCollapsedHeroSearchPlaceholderClient(hero, compactPill);
          if (inp.placeholder !== nextPh) inp.placeholder = nextPh;
          inp.classList.add("hero-placeholder-active");
          if (!(document.body && (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite"))) {
            const bpUrl = resolveHeroSlideBackdropUrlClient(hero);
            if (bpUrl) applyDynamicHeroAmbilightClient(bpUrl, "hero");
          }
        } else {
          const defaultPh = compactPill ? "Suchen…" : "Film, Serie, Studio, Person oder (Jahr)...";
          if (inp.placeholder !== defaultPh) inp.placeholder = defaultPh;
          inp.classList.remove("hero-placeholder-active");
        }
      }

      let windowResizeDebounceTimer = null;
      window.addEventListener("resize", () => {
        if (windowResizeDebounceTimer) clearTimeout(windowResizeDebounceTimer);
        windowResizeDebounceTimer = setTimeout(() => {
          windowResizeDebounceTimer = null;
          if ((window.innerWidth || 1024) > 760) {
            const hdr = document.getElementById("topUnifiedBar") || document.querySelector("header");
            if (hdr && hdr.classList.contains("mobile-search-expanded")) {
              hdr.classList.remove("mobile-search-expanded");
            }
          }
          syncHeroSearchPlaceholderAndToggleBtnClient();
          syncExpandableDescriptionsOverflowClient();
        }, 90);
      }, { passive: true });

      let heroWheelDownAccum = 0;
      let heroWheelUpAccum = 0;
      let heroWheelDecayTimer = null;
      let heroSnapAnimatingUntil = 0;
      let heroTouchSettleTimer = null;
      let heroSpringRafId = 0;
      let heroMomentumDrainActive = false;
      let heroMomentumDrainDir = 0;
      let heroLastWheelEventAt = 0;
      let heroPageTouchActive = false;
      let heroTouchStartTime = 0;
      let heroTouchStartScrollY = 0;
      let heroLastCatalogScrollY = 0;
      let heroCurrentZone = 0; // 0 = Vollbild-Slider (Vorhang offen), 1 = Katalog-Cover (Vorhang weggeglitten, Cover starten bei scrollY=0)
      let heroCurtainScrolledToCatalog = false;

      function getHeroCatalogSnapScrollYClient() {
        const stageWrap = document.getElementById("heroStageWrapEl");
        const topBarH = (document.getElementById("topUnifiedBar")?.offsetHeight) || 54;
        const heroH = (stageWrap && stageWrap.offsetHeight > 120) ? stageWrap.offsetHeight : (window.innerHeight || 640);
        return Math.max(200, heroH - topBarH);
      }

      function isAnySideMenuOpenClient() {
        if (state.sidebarOpen) return true;
        if (document.getElementById("filterSidebarDrawer")?.classList.contains("open")) return true;
        const elev = document.getElementById("tvQuickJumpElevator");
        if (elev && (
          elev.classList.contains("has-subpanel") ||
          elev.classList.contains("is-visible") ||
          elev.classList.contains("is-hover-expanded") ||
          (typeof elev.matches === "function" && elev.matches(":hover"))
        )) {
          return true;
        }
        return false;
      }

      function handleSideMenuWheelLockClient(ev) {
        if (!isAnySideMenuOpenClient()) return false;
        const scrollHost = ev.target && typeof ev.target.closest === "function"
          ? ev.target.closest(".sidebar-body, .sidebar-right-subpanel, .rm-entries-scroll")
          : null;
        if (!scrollHost) {
          if (ev.cancelable) ev.preventDefault();
          return true;
        }
        const dy = Number(ev.deltaY) || 0;
        const atTop = scrollHost.scrollTop <= 0 && dy < 0;
        const atBottom = (scrollHost.scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 1) && dy > 0;
        if (atTop || atBottom) {
          if (ev.cancelable) ev.preventDefault();
        }
        return true;
      }

      function handleSideMenuTouchMoveLockClient(ev) {
        if (!isAnySideMenuOpenClient()) return false;
        const scrollHost = ev.target && typeof ev.target.closest === "function"
          ? ev.target.closest(".sidebar-body, .sidebar-right-subpanel, .rm-entries-scroll")
          : null;
        if (!scrollHost && ev.cancelable) {
          ev.preventDefault();
        }
        return true;
      }

      function isHeroScrollCouplingActiveClient() {
        if (!isHeroStageAvailableForCurrentViewClient()) return false;
        if (isAnySideMenuOpenClient()) return false;
        if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return false;
        if (typeof isManualNoTmdbModalOpenClient === "function" && isManualNoTmdbModalOpenClient()) return false;
        if (document.getElementById("heroStageEl")?.classList.contains("is-trailer-foreground-mode")) return false;
        if (document.getElementById("modalRoot")?.firstElementChild) return false;
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return false;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return false;
        if (document.getElementById("customDialogRoot")?.firstElementChild) return false;
        if (document.getElementById("searchGenreDropdownOverlay")?.classList.contains("open")) return false;
        if (document.getElementById("searchAutocompleteBox")?.classList.contains("open")) return false;
        return true;
      }

      function syncExpandableDescScrollFadeClient(box) {
        if (!box || !box.classList) return;
        const scrollEl = box.querySelector(".expandable-desc-scroll");
        if (!scrollEl || !box.classList.contains("is-expanded")) {
          box.classList.remove("has-more-below");
          return;
        }
        const remaining = scrollEl.scrollHeight - scrollEl.clientHeight - scrollEl.scrollTop;
        box.classList.toggle("has-more-below", remaining > 4);
      }
      window.syncExpandableDescScrollFadeClient = syncExpandableDescScrollFadeClient;

      // Echte DOM-Überlaufmessung für 3-Zeilen-Clamp: erst alle Messungen lesen, dann gebündelt schreiben (kein Layout-Thrashing)
      function syncExpandableDescriptionsOverflowClient(rootEl) {
        const scope = rootEl || document;
        if (!scope) return;
        const boxes = (scope.classList && scope.classList.contains("expandable-desc-box"))
          ? [scope]
          : Array.from(scope.querySelectorAll ? scope.querySelectorAll(".expandable-desc-box") : []);
        if (!boxes.length) return;
        const measurements = [];
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i];
          const scrollEl = box.querySelector(".expandable-desc-scroll");
          if (!scrollEl) continue;
          const isExpanded = box.classList.contains("is-expanded");
          const isTruncated = isExpanded ? true : ((scrollEl.scrollHeight - scrollEl.clientHeight) > 2);
          measurements.push({ box, scrollEl, isExpanded, isTruncated });
        }
        for (let i = 0; i < measurements.length; i++) {
          const m = measurements[i];
          if (m.scrollEl && m.scrollEl.dataset.fadeScrollBound !== "1") {
            m.scrollEl.dataset.fadeScrollBound = "1";
            m.scrollEl.addEventListener("scroll", () => syncExpandableDescScrollFadeClient(m.box), { passive: true });
          }
          if (m.isExpanded) {
            m.box.classList.add("is-long-desc");
            m.box.setAttribute("tabindex", "0");
            syncExpandableDescScrollFadeClient(m.box);
            continue;
          }
          m.box.classList.toggle("is-long-desc", m.isTruncated);
          m.box.classList.remove("has-more-below");
          m.box.setAttribute("tabindex", m.isTruncated ? "0" : "-1");
          if (m.isTruncated) {
            m.box.setAttribute("title", "Klicken oder Enter für vollständige Beschreibung");
          } else {
            m.box.removeAttribute("title");
          }
        }
      }

      function toggleExpandableDescriptionClient(ev, boxId, forceExpand) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        const box = document.getElementById(boxId);
        if (!box) return;
        const scrollEl = box.querySelector(".expandable-desc-scroll");
        const isCurrentlyExpanded = box.classList.contains("is-expanded");
        const willExpand = typeof forceExpand === "boolean" ? forceExpand : !isCurrentlyExpanded;
        if (willExpand === isCurrentlyExpanded) {
          syncExpandableDescScrollFadeClient(box);
          return;
        }
        if (willExpand) {
          const isTruncated = scrollEl ? ((scrollEl.scrollHeight - scrollEl.clientHeight) > 2) : box.classList.contains("is-long-desc");
          if (!isTruncated) {
            box.classList.remove("is-long-desc");
            box.setAttribute("tabindex", "-1");
            return;
          }
          box.classList.add("is-long-desc");
        }
        if (ev) triggerTmaHapticClient("light");
        box.classList.toggle("is-expanded", willExpand);
        box.setAttribute("aria-expanded", willExpand ? "true" : "false");
        const hintEl = box.querySelector(".desc-expand-hint");
        if (hintEl) {
          hintEl.textContent = willExpand ? "▴ Einklappen" : "▾ Mehr lesen";
        }
        if (willExpand) {
          requestAnimationFrame(() => syncExpandableDescScrollFadeClient(box));
        } else {
          box.classList.remove("has-more-below");
          if (scrollEl) {
            scrollEl.scrollTop = 0;
            requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(box));
          }
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
      }

      function clearHeroDescTransientFocusClient() {
        const descEl = document.getElementById("heroDescEl");
        if (!descEl) return;
        descEl.classList.remove("spatial-focus");
        if (document.activeElement === descEl && typeof descEl.blur === "function") {
          try { descEl.blur(); } catch (_e) {}
        }
        if (typeof currentSpatialEl !== "undefined" && currentSpatialEl === descEl) {
          currentSpatialEl = null;
        }
      }

      function setHeroRubberBandOffsetClient(px) {
        const stageWrap = document.getElementById("heroStageWrapEl");
        if (stageWrap) {
          stageWrap.style.setProperty("--hero-rubber-y", Math.round(px) + "px");
        }
      }

      function setCatalogRubberBandOffsetClient(px, isDragging) {
        const catSec = document.querySelector("#heroBannerSlot + .section");
        if (catSec) {
          catSec.classList.toggle("is-rubber-dragging", Boolean(isDragging && px !== 0));
          catSec.style.setProperty("--catalog-rubber-y", Math.round(px) + "px");
        }
      }

      function resetHeroResistancePreviewClient() {
        heroWheelDownAccum = 0;
        heroWheelUpAccum = 0;
        setHeroRubberBandOffsetClient(0);
        setCatalogRubberBandOffsetClient(0, false);
        const hintBtn = document.getElementById("heroScrollDownHintBtn");
        if (hintBtn) {
          hintBtn.style.transform = "";
        }
        syncHeroScrollFadeAndTopBarStateClient();
      }

      function cancelHeroSpringScrollClient() {
        if (heroSpringRafId) {
          cancelAnimationFrame(heroSpringRafId);
          heroSpringRafId = 0;
        }
      }

      let heroBounceLockUntil = 0;
      let heroBounceLockTimer = null;
      const HERO_BOUNCE_LOCK_VELOCITY = 1.15; // px/ms
      const HERO_BOUNCE_LOCK_MIN_DIST = 34; // px
      const HERO_BOUNCE_LOCK_COOLDOWN_MS = 400; // ms

      // Vorhang-Bühnen-Übergang: Slider gleitet als Vorhang weg, Filmcover starten physisch bei scrollY = 0 (kein Nachruckeln!)
      // Unterstützt zusätzlich Bounce-Lock ({ bounceLock: true }): bricht bei zu schnellem Wischen die Animation sofort ab und fixiert den Endzustand für 400ms.
      function animateHeroCatalogSnapScrollClient(targetY, opts) {
        const isBounceLock = Boolean(opts && opts.bounceLock);
        cancelHeroSpringScrollClient();
        heroWheelDownAccum = 0;
        heroWheelUpAccum = 0;
        if (heroWheelDecayTimer) {
          clearTimeout(heroWheelDecayTimer);
          heroWheelDecayTimer = null;
        }
        if (heroTouchSettleTimer) {
          clearTimeout(heroTouchSettleTimer);
          heroTouchSettleTimer = null;
        }
        setHeroRubberBandOffsetClient(0);
        setCatalogRubberBandOffsetClient(0, false);
        clearHeroDescTransientFocusClient();
        const stageWrap = document.getElementById("heroStageWrapEl");
        if (stageWrap) {
          stageWrap.style.setProperty("--hero-scroll-fade", "0");
          stageWrap.style.setProperty("--hero-rubber-y", "0px");
        }
        const hintBtn = document.getElementById("heroScrollDownHintBtn");
        if (hintBtn) hintBtn.style.transform = "";

        const goingToCatalog = Number(targetY) > 10;
        const zoneChanged = heroCurtainScrolledToCatalog !== goingToCatalog;
        heroCurtainScrolledToCatalog = goingToCatalog;
        heroCurrentZone = goingToCatalog ? 1 : 0;
        heroLastCatalogScrollY = 0;

        if (zoneChanged) {
          triggerTmaHapticClient(isBounceLock ? "heavy" : "medium");
        }

        const nowMs = Date.now();
        heroMomentumDrainActive = true;
        heroMomentumDrainDir = goingToCatalog ? 1 : -1;
        heroLastWheelEventAt = nowMs;
        heroSnapAnimatingUntil = nowMs + (isBounceLock ? HERO_BOUNCE_LOCK_COOLDOWN_MS : 420);

        const curtainEl = document.getElementById("heroCurtainShell");
        const catSecEl = document.querySelector("#heroBannerSlot + .section");
        if (isBounceLock) {
          heroBounceLockUntil = performance.now() + HERO_BOUNCE_LOCK_COOLDOWN_MS;
          if (heroBounceLockTimer) {
            clearTimeout(heroBounceLockTimer);
            heroBounceLockTimer = null;
          }
          if (curtainEl) curtainEl.classList.add("is-bounce-locked");
          if (catSecEl) catSecEl.classList.add("is-bounce-locked");
          heroBounceLockTimer = setTimeout(() => {
            if (curtainEl) curtainEl.classList.remove("is-bounce-locked");
            if (catSecEl) catSecEl.classList.remove("is-bounce-locked");
            heroBounceLockTimer = null;
          }, HERO_BOUNCE_LOCK_COOLDOWN_MS);
        }

        if (goingToCatalog) {
          heroManualPeekOpen = false;
          if (typeof stopHeroRotationTimer === "function") {
            stopHeroRotationTimer();
          }
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") {
            stopHeroBackgroundVideoTeaserClient();
          }
          if (document.body) {
            document.body.classList.add("hero-scrolled-past", "page-scrolled");
          }
          if (curtainEl) {
            curtainEl.classList.add("is-collapsed");
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if ((window.scrollY || window.pageYOffset || 0) !== 0) {
            window.scrollTo(0, 0);
          }
          unlockCatalogCoversLoadingClient(true);
          {
            const curEl = typeof currentSpatialEl !== "undefined" ? currentSpatialEl : null;
            const inCollapsedHero = Boolean(curEl && curEl.closest && (curEl.closest(".hero") || curEl.closest("#heroBannerSlot")));
            if (!curEl || !curEl.isConnected || inCollapsedHero) {
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof focusFirstResultCard === "function") {
                focusFirstResultCard(false);
              } else if (curEl) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                currentSpatialEl = null;
              }
            }
          }
          // Beim ersten Betreten der Cover-Ansicht Seiten-Hinweise einmalig synchron für 5s anzeigen
          if (!window._sideEdgeIntroHintShown && typeof triggerSideEdgeHintsAutoFadeClient === "function") {
            setTimeout(() => triggerSideEdgeHintsAutoFadeClient(5000, "intro"), 120);
          }
          // Seite 2 wird sauber über den IntersectionObserver beim echten Scrollen nachgeladen (kein vorzeitiger 120ms-Prefetch).
        } else {
          if (document.body) {
            document.body.classList.remove("hero-scrolled-past", "page-scrolled");
            if (isHeroStageAvailableForCurrentViewClient()) {
              document.body.classList.add("in-hero-slider");
            }
          }
          if (curtainEl && !isHeroEffectivelyHiddenClient()) {
            curtainEl.classList.remove("is-collapsed");
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if ((window.scrollY || window.pageYOffset || 0) !== 0) {
            window.scrollTo(0, 0);
          }
          {
            const curEl = typeof currentSpatialEl !== "undefined" ? currentSpatialEl : null;
            const inHeroSlot = Boolean(curEl && curEl.isConnected && curEl.closest && (curEl.closest(".hero") || curEl.closest("#heroBannerSlot")));
            if (!inHeroSlot) {
              if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof focusFirstResultCard === "function") {
                focusFirstResultCard(false);
              } else if (curEl) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                currentSpatialEl = null;
              }
            }
          }
          requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient());
          if (typeof startHeroRotationTimer === "function") {
            startHeroRotationTimer();
          }
          if (typeof prewarmAllHeroSlidesClearLogosClient === "function") {
            prewarmAllHeroSlidesClearLogosClient();
          }
          if (typeof scheduleHeroBackgroundVideoTeaserClient === "function") {
            scheduleHeroBackgroundVideoTeaserClient(false);
          }
        }
        syncHeroScrollFadeAndTopBarStateClient();
        syncHeroSearchPlaceholderAndToggleBtnClient();
        syncSmartPageIndicatorDomClient(goingToCatalog);
      }

      let heroLastHorizWheelAt = 0;

      function onHeroCatalogWheelClient(ev) {
        if (!isHeroScrollCouplingActiveClient()) return;
        const targetEl = ev.target;
        if (targetEl && typeof targetEl.closest === "function") {
          const expDesc = targetEl.closest(".expandable-desc-box.is-expanded");
          if (expDesc) {
            const sc = expDesc.querySelector(".expandable-desc-scroll");
            if (sc && sc.scrollHeight > sc.clientHeight + 2) {
              return;
            }
          }
        }
        const now = Date.now();
        // Linux Firefox sendet bei Mausrädern/Trackpads häufig deltaMode === 1 (DOM_DELTA_LINE statt Pixel) -> auf Pixel-Skala normieren!
        const deltaMult = ev.deltaMode === 1 ? 24 : (ev.deltaMode === 2 ? 360 : 1);
        const rawDx = (Number(ev.deltaX) || 0) * deltaMult;
        const rawDy = (Number(ev.deltaY) || 0) * deltaMult;
        const dx = Math.abs(rawDx) > 0.5 ? rawDx : (ev.shiftKey ? rawDy : 0);
        const dy = ev.shiftKey && Math.abs(rawDx) <= 0.5 ? 0 : rawDy;

        // Horizontal Wheel / Trackpad Scroll Left & Right im geöffneten Slider: Blättert direkt durch die Slides!
        if (!heroCurtainScrolledToCatalog && !isHeroEffectivelyHiddenClient() && Array.isArray(state.heroSlides) && state.heroSlides.length > 1) {
          if (Math.abs(dx) >= 14 && Math.abs(dx) > Math.abs(dy) * 1.15) {
            ev.preventDefault();
            if (now - heroLastHorizWheelAt >= 260) {
              heroLastHorizWheelAt = now;
              triggerTmaHapticClient("selection");
              setHeroSlideIndex(state.heroIndex + (dx > 0 ? 1 : -1));
            }
            return;
          }
        }

        const gapMs = now - heroLastWheelEventAt;
        heroLastWheelEventAt = now;

        if (now < heroSnapAnimatingUntil) {
          ev.preventDefault();
          return;
        }
        if (heroMomentumDrainActive) {
          const sameDirection = (heroMomentumDrainDir > 0 && dy > 0) || (heroMomentumDrainDir < 0 && dy < 0);
          if (sameDirection && gapMs < 130) {
            ev.preventDefault();
            return;
          }
          heroMomentumDrainActive = false;
          heroMomentumDrainDir = 0;
        }

        if (Math.abs(dy) < 1) return;

        const y = window.scrollY || window.pageYOffset || 0;
        const DOWN_THRESHOLD = 105;
        const UP_THRESHOLD = 105;

        // 1. Zone 0 (Vollbild-Slider offen): Sanfter, angenehm erreichbarer Übergang zum Katalog (DOWN_THRESHOLD = 105)
        if (!heroCurtainScrolledToCatalog) {
          if (dy > 0) {
            ev.preventDefault();
            heroWheelUpAccum = 0;
            const velocityBoost = Math.abs(dy) > 55 ? 1.12 : 0.85;
            const step = Math.min(78, Math.max(12, Math.abs(dy) * velocityBoost));
            heroWheelDownAccum += step;

            if (heroWheelDecayTimer) clearTimeout(heroWheelDecayTimer);
            if (heroWheelDownAccum >= DOWN_THRESHOLD) {
              animateHeroCatalogSnapScrollClient(getHeroCatalogSnapScrollYClient());
              return;
            }

            const ratio = Math.min(1, heroWheelDownAccum / DOWN_THRESHOLD);
            const rubberOffset = -Math.round(Math.pow(ratio, 0.85) * 34);
            setHeroRubberBandOffsetClient(rubberOffset);
            const stageWrap = document.getElementById("heroStageWrapEl");
            if (stageWrap) {
              stageWrap.style.setProperty("--hero-scroll-fade", (ratio * 0.32).toFixed(3));
            }
            const hintBtn = document.getElementById("heroScrollDownHintBtn");
            if (hintBtn) {
              hintBtn.style.transform = "translate3d(0, " + Math.round(ratio * 10) + "px, 0) scale(" + (1 + ratio * 0.14).toFixed(2) + ")";
            }
            heroWheelDecayTimer = setTimeout(resetHeroResistancePreviewClient, 240);
          }
          return;
        }

        // 2. Zone 1 (Katalog-Cover bei scrollY = 0): Am oberen Rand erfordert Weiter-Hochscrollen ebenfalls spürbaren Gummiband-Widerstand (UP_THRESHOLD = 210)
        if (heroCurtainScrolledToCatalog && y <= 6 && dy < 0) {
          ev.preventDefault();
          heroWheelDownAccum = 0;
          const velocityBoost = Math.abs(dy) > 55 ? 1.12 : 0.85;
          const step = Math.min(78, Math.max(12, Math.abs(dy) * velocityBoost));
          heroWheelUpAccum += step;

          if (heroWheelDecayTimer) clearTimeout(heroWheelDecayTimer);
          if (heroWheelUpAccum >= UP_THRESHOLD) {
            animateHeroCatalogSnapScrollClient(0);
            return;
          }

          const ratio = Math.min(1, heroWheelUpAccum / UP_THRESHOLD);
          const catalogRubber = Math.round(Math.pow(ratio, 0.85) * 32);
          setCatalogRubberBandOffsetClient(catalogRubber, true);
          heroWheelDecayTimer = setTimeout(resetHeroResistancePreviewClient, 240);
          return;
        }
      }

      let heroCatalogDraggingDown = false;
      let heroTouchLastY = 0;
      let heroTouchLastTime = 0;
      let heroTouchInstantVy = 0;

      if (!(document.body && document.body.getAttribute("data-device") === "tv")) {
        window.addEventListener("wheel", (ev) => {
          if (window.__tpRandomPullActive) return;
          if (handleSideMenuWheelLockClient(ev)) return;
          onHeroCatalogWheelClient(ev);
        }, { passive: false });
        window.addEventListener("touchstart", (ev) => {
          if (performance.now() < heroBounceLockUntil) {
            heroPageTouchActive = false;
            heroCatalogDraggingDown = false;
            return;
          }
          if (window.__tpRandomPullActive || (ev.target && typeof ev.target.closest === "function" && ev.target.closest("#topUnifiedBar"))) {
            heroPageTouchActive = false;
            heroCatalogDraggingDown = false;
            return;
          }
          if (ev.target && typeof ev.target.closest === "function" && ev.target.closest(".expandable-desc-box.is-expanded")) {
            heroPageTouchActive = false;
            heroCatalogDraggingDown = false;
            return;
          }
          heroPageTouchActive = true;
          heroCatalogDraggingDown = false;
          heroTouchStartScrollY = window.scrollY || window.pageYOffset || 0;
          if (ev.touches && ev.touches[0]) {
            heroTouchStartX = ev.touches[0].clientX;
            heroTouchStartY = ev.touches[0].clientY;
            heroTouchLastY = ev.touches[0].clientY;
            heroTouchStartTime = performance.now();
            heroTouchLastTime = heroTouchStartTime;
            heroTouchInstantVy = 0;
          }
        }, { passive: true });

        // Aktiver TouchMove-Wächter (Seitenmenü-Lock + oberer Katalogrand scrollY <= 6):
        // Blockiert Browser-Pull-to-Refresh ("Seite aktualisieren") sofort, baut Gummiband-Widerstand auf und löst bei zu schnellem Wischen direkt den Bounce-Lock aus!
        window.addEventListener("touchmove", (ev) => {
          if (window.__tpRandomPullActive) {
            heroPageTouchActive = false;
            heroCatalogDraggingDown = false;
            setCatalogRubberBandOffsetClient(0, false);
            return;
          }
          if (handleSideMenuTouchMoveLockClient(ev)) return;
          if (!heroPageTouchActive || !ev.touches || !ev.touches[0]) return;
          const nowPerf = performance.now();
          if (nowPerf < heroBounceLockUntil) {
            heroPageTouchActive = false;
            heroCatalogDraggingDown = false;
            setCatalogRubberBandOffsetClient(0, false);
            return;
          }
          if (ev.target && typeof ev.target.closest === "function" && ev.target.closest(".expandable-desc-box.is-expanded")) {
            return;
          }
          if (!heroCurtainScrolledToCatalog || !isHeroScrollCouplingActiveClient() || Date.now() < heroSnapAnimatingUntil) return;
          const curY = window.scrollY || window.pageYOffset || 0;
          const curTouchY = ev.touches[0].clientY;
          const dx = ev.touches[0].clientX - (heroTouchStartX || ev.touches[0].clientX);
          const dy = curTouchY - (heroTouchStartY || curTouchY);
          const stepDt = Math.max(8, nowPerf - (heroTouchLastTime || nowPerf));
          const totalDt = Math.max(12, nowPerf - (heroTouchStartTime || nowPerf));
          const instVy = (curTouchY - (heroTouchLastY || curTouchY)) / stepDt;
          const avgVy = dy / totalDt;
          heroTouchInstantVy = Math.abs(instVy) > Math.abs(avgVy) ? instVy : avgVy;
          heroTouchLastY = curTouchY;
          heroTouchLastTime = nowPerf;

          if ((curY <= 6 || heroCatalogDraggingDown) && dy > 4 && dy > Math.abs(dx) * 1.05) {
            if (ev.cancelable) {
              ev.preventDefault();
            }
            // Mid-Gesture Bounce-Lock (Vollständig geöffnet): Bei zu schnellem Wischen nach unten sofort Animation abbrechen & Slider fixieren!
            if (dy >= HERO_BOUNCE_LOCK_MIN_DIST && heroTouchInstantVy >= HERO_BOUNCE_LOCK_VELOCITY && dy > Math.abs(dx) * 1.15) {
              heroPageTouchActive = false;
              heroCatalogDraggingDown = false;
              setCatalogRubberBandOffsetClient(0, false);
              animateHeroCatalogSnapScrollClient(0, { bounceLock: true });
              return;
            }
            heroCatalogDraggingDown = true;
            // Logarithmische Gummiband-Kurve: spürbarer Widerstand beim Ziehen nach unten an der Katalog-Oberkante
            const rubberPx = Math.round(Math.min(38, Math.pow(Math.max(0, dy - 4), 0.76) * 1.28));
            setCatalogRubberBandOffsetClient(rubberPx, true);
          } else if (heroCatalogDraggingDown && dy <= 0) {
            heroCatalogDraggingDown = false;
            setCatalogRubberBandOffsetClient(0, false);
          }
        }, { passive: false });

        window.addEventListener("touchend", (ev) => {
          const wasDraggingCatalogDown = heroCatalogDraggingDown;
          heroPageTouchActive = false;
          heroCatalogDraggingDown = false;
          setCatalogRubberBandOffsetClient(0, false);

          if (window.__tpRandomPullActive || (window.__tpRandomPullJustEndedAt && (Date.now() - window.__tpRandomPullJustEndedAt) < 320)) return;
          if (performance.now() < heroBounceLockUntil) return;
          if (!isHeroScrollCouplingActiveClient() || Date.now() < heroSnapAnimatingUntil) return;
          const curY = window.scrollY || window.pageYOffset || 0;

          // Katalog -> Vollbild-Slider: Erst wenn der Gummiband-Widerstand überwunden wurde (dy >= 88px ODER kräftiger Flick dy >= 48px mit vy >= 0.55)
          if (heroCurtainScrolledToCatalog && (curY <= 8 || wasDraggingCatalogDown)) {
            const dyTouch = (ev.changedTouches && ev.changedTouches[0] && heroTouchStartY)
              ? (ev.changedTouches[0].clientY - heroTouchStartY)
              : 0;
            const dxTouch = (ev.changedTouches && ev.changedTouches[0] && heroTouchStartX)
              ? (ev.changedTouches[0].clientX - heroTouchStartX)
              : 0;
            const dtTouch = Math.max(16, performance.now() - (heroTouchStartTime || performance.now()));
            const avgVyTouch = dyTouch / dtTouch;
            const vyTouch = Math.abs(heroTouchInstantVy) > Math.abs(avgVyTouch) ? heroTouchInstantVy : avgVyTouch;
            if (dyTouch >= HERO_BOUNCE_LOCK_MIN_DIST && vyTouch >= HERO_BOUNCE_LOCK_VELOCITY && dyTouch > Math.abs(dxTouch) * 1.15) {
              animateHeroCatalogSnapScrollClient(0, { bounceLock: true });
              return;
            }
            if ((dyTouch >= 56 || (dyTouch >= 36 && vyTouch >= 0.45)) && dyTouch > Math.abs(dxTouch) * 1.12) {
              animateHeroCatalogSnapScrollClient(0);
            }
          }
        }, { passive: true });

        window.addEventListener("touchcancel", () => {
          heroPageTouchActive = false;
          heroCatalogDraggingDown = false;
          setCatalogRubberBandOffsetClient(0, false);
        }, { passive: true });
      }

      function syncHeroScrollFadeAndTopBarStateClient() {
        if (!document.body) return;
        const prevInFrontHero = document.body.classList.contains("in-hero-slider");
        const inFrontHero = typeof isUserInHeroSliderFront === "function" ? isUserInHeroSliderFront() : false;
        document.body.classList.toggle("in-hero-slider", inFrontHero);
        if (inFrontHero && typeof syncCatalogFocusInfoBarClient === "function") {
          syncCatalogFocusInfoBarClient(null);
        }
        if (inFrontHero !== prevInFrontHero && typeof syncSmartPageIndicatorDomClient === "function") {
          syncSmartPageIndicatorDomClient(false);
        }
        if (!inFrontHero && typeof stopHeroBackgroundVideoTeaserClient === "function") {
          const bgLayer = document.getElementById("heroBgVideoLayer");
          const hasPendingHeroTeaser = Boolean(
            (typeof heroBgTeaserActiveKey !== "undefined" && heroBgTeaserActiveKey) ||
            (typeof heroBgTeaserTimer !== "undefined" && heroBgTeaserTimer) ||
            (typeof heroBgTeaserDeferTimer !== "undefined" && heroBgTeaserDeferTimer) ||
            (typeof heroBgTeaserIdleHandle !== "undefined" && heroBgTeaserIdleHandle) ||
            (bgLayer && bgLayer.childNodes.length > 0)
          );
          if (hasPendingHeroTeaser) {
            stopHeroBackgroundVideoTeaserClient();
          }
        }
        const y = window.scrollY || window.pageYOffset || 0;
        document.body.classList.toggle("catalog-deep-scrolled", y > 420);
        const stageWrap = document.getElementById("heroStageWrapEl");
        const setStageVarIfChanged = (el, prop, val) => {
          if (!el || !el.style) return;
          if (el.style.getPropertyValue(prop) !== val) {
            el.style.setProperty(prop, val);
          }
        };
        if (!stageWrap || !isHeroStageAvailableForCurrentViewClient()) {
          document.body.classList.remove("hero-slider-expanded");
          document.body.classList.toggle("page-scrolled", y > 10);
          if (stageWrap) {
            setStageVarIfChanged(stageWrap, "--hero-scroll-fade", "0");
            setStageVarIfChanged(stageWrap, "--hero-rubber-y", "0px");
          }
          if (document.body.classList.contains("hero-scrolled-past")) {
            document.body.classList.remove("hero-scrolled-past");
            syncHeroSearchPlaceholderAndToggleBtnClient();
          }
          return;
        }

        if (heroCurtainScrolledToCatalog) {
          heroLastCatalogScrollY = y;
          heroCurrentZone = 1;
          document.body.classList.add("page-scrolled");
          if (!document.body.classList.contains("hero-scrolled-past")) {
            document.body.classList.add("hero-scrolled-past");
            syncHeroSearchPlaceholderAndToggleBtnClient();
          }
          setStageVarIfChanged(stageWrap, "--hero-scroll-fade", "0");
          return;
        }

        heroLastCatalogScrollY = 0;
        heroCurrentZone = 0;
        document.body.classList.toggle("page-scrolled", y > 10);
        if (document.body.classList.contains("hero-scrolled-past")) {
          document.body.classList.remove("hero-scrolled-past");
          syncHeroSearchPlaceholderAndToggleBtnClient();
        }
        if (!inFrontHero && typeof syncCatalogFocusInfoBarClient === "function") {
          syncCatalogFocusInfoBarClient(null);
        }
        setStageVarIfChanged(stageWrap, "--hero-scroll-fade", "0");
      }

      function returnToHeroSpotlightFromCatalogClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("selection");
        if (state.heroHidden) {
          window.scrollTo({ top: 0, behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
          return;
        }
        animateHeroCatalogSnapScrollClient(0);
      }

      function scrollCatalogBackToTopOrSpotlightClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        triggerTmaHapticClient("light");
        const y = window.scrollY || window.pageYOffset || 0;
        if (y > 60 || state.heroHidden) {
          window.scrollTo({ top: 0, behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
        } else {
          returnToHeroSpotlightFromCatalogClient(ev);
        }
      }
