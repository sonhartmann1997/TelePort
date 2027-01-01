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
      const _rawBootWorkerOrigin = String((__TMA_BOOT && __TMA_BOOT.workerOrigin) || "").trim();
      function _tpNormalizeValidatedOriginClient(raw) {
        const s = String(raw || "").trim();
        if (!s || s === "null" || s.includes("__TP_WORKER_ORIGIN__")) return "";
        try {
          const u = new URL(s);
          const h = String(u.hostname || "").toLowerCase();
          if (!h || h === "appassets.androidplatform.net" || h.endsWith(".androidplatform.net")) return "";
          const isLocal = h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
          if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal)) return "";
          return u.origin.replace(/\\/+$/, "");
        } catch (_e) {
          return "";
        }
      }
      const _safeBootWorkerOrigin = _tpNormalizeValidatedOriginClient(_rawBootWorkerOrigin);
      function getSafeWorkerOriginClient() {
        const boot = (typeof window !== "undefined" && window.__TMA_BOOTSTRAP__) || __TMA_BOOT || {};
        const fromBoot = _tpNormalizeValidatedOriginClient(boot.workerOrigin || _safeBootWorkerOrigin);
        if (fromBoot) return fromBoot;
        const fromLoc = (typeof location !== "undefined" && location && location.origin) ? _tpNormalizeValidatedOriginClient(location.origin) : "";
        return fromLoc || "";
      }
      const API_BASE = getSafeWorkerOriginClient() + "/api/tma";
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

      let _tpSharedDomParserClient = null;
      function getTpSharedDomParserClient() {
        if (!_tpSharedDomParserClient && typeof DOMParser !== "undefined") {
          _tpSharedDomParserClient = new DOMParser();
        }
        return _tpSharedDomParserClient;
      }

      function tpSvgNodeFromStaticMarkupClient(svgMarkup) {
        const str = String(svgMarkup || "").trim();
        const parser = getTpSharedDomParserClient();
        if (!str || !parser) return document.createDocumentFragment();
        const doc = parser.parseFromString(str, "image/svg+xml");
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
        const parser = getTpSharedDomParserClient();
        if (!str || !parser) return frag;
        const parsed = parser.parseFromString(str, "text/html");
        const body = parsed && parsed.body;
        if (!body) return frag;
        const sanitizeInPlace = (node, inSvg) => {
          if (node.nodeType === 3) return true;
          if (node.nodeType !== 1) return false;
          const tag = String(node.localName || node.tagName || "").toLowerCase();
          if (TP_SAFE_HTML_BLOCKED_TAGS_CLIENT.has(tag)) return false;
          const isSvgCtx = inSvg || tag === "svg";
          if (isSvgCtx && !TP_SVG_ALLOWED_TAGS_CLIENT.has(tag)) return false;
          const attrs = node.attributes;
          if (attrs && attrs.length) {
            for (let i = attrs.length - 1; i >= 0; i--) {
              const a = attrs[i];
              const aName = String(a.name || "");
              const aLow = aName.toLowerCase();
              const aVal = String(a.value || "");
              if (aLow === "srcdoc" || (isSvgCtx && aLow.startsWith("on"))) {
                node.removeAttribute(aName);
                continue;
              }
              if (aLow === "href" || aLow === "src" || aLow === "xlink:href" || aLow === "action" || aLow === "formaction") {
                const normalizedScheme = aVal.replace(/[\\u0000-\\u0020\\u007f]+/g, "").toLowerCase();
                if (/^(javascript|vbscript):/i.test(normalizedScheme)) {
                  node.removeAttribute(aName);
                  continue;
                }
                if (normalizedScheme.startsWith("data:")) {
                  const allowImgDataUri = aLow === "src" && tag === "img" && !isSvgCtx && /^data:image\\/(svg\\+xml|png|jpe?g|webp|gif)(;|,)/i.test(normalizedScheme);
                  if (!allowImgDataUri) {
                    node.removeAttribute(aName);
                    continue;
                  }
                }
              }
            }
          }
          let ch = node.firstChild;
          while (ch) {
            const next = ch.nextSibling;
            if (!sanitizeInPlace(ch, isSvgCtx)) {
              node.removeChild(ch);
            }
            ch = next;
          }
          return true;
        };
        let topCh = body.firstChild;
        while (topCh) {
          const nextTop = topCh.nextSibling;
          if (sanitizeInPlace(topCh, false)) {
            try {
              frag.appendChild(document.adoptNode ? document.adoptNode(topCh) : topCh);
            } catch (_adoptErr) {
              frag.appendChild(topCh);
            }
          } else {
            body.removeChild(topCh);
          }
          topCh = nextTop;
        }
        return frag;
      }

      const TP_BODY_STATE_MOUNT_IDS = new Set([
        "appRoot",
        "modalRoot",
        "customDialogRoot",
        "personSpotlightOverlayRoot",
        "heroBannerSlot"
      ]);

      function syncTelePortBodyUiStateClassesClient() {
        const body = document.body;
        if (!body || !body.classList) return;
        const setCls = (cls, on) => {
          const want = Boolean(on);
          if (body.classList.contains(cls) !== want) {
            body.classList.toggle(cls, want);
          }
        };
        const sb = document.getElementById("filterSidebarDrawer");
        const elev = document.getElementById("tvQuickJumpElevator");
        const modalRoot = document.getElementById("modalRoot");
        const dialogRoot = document.getElementById("customDialogRoot");
        const spotRoot = document.getElementById("personSpotlightOverlayRoot");
        const heroStage = document.getElementById("heroStageEl");
        const detailStage = document.getElementById("detailHeroStageEl");
        const acBox = document.getElementById("searchAutocompleteBox");
        const genreDd = document.getElementById("searchGenreDropdownOverlay");

        const inHeroFront = Boolean(document.body && document.body.classList.contains("in-hero-slider"));
        const elevActive = Boolean(
          elev &&
          !elev.classList.contains("is-dismissed") &&
          (!inHeroFront || elev.classList.contains("is-forced-overlay"))
        );
        const rightSubOpen = Boolean(elevActive && elev.classList.contains("has-subpanel"));
        const rightMenuOpen = Boolean(
          elevActive && (rightSubOpen || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded"))
        );
        const modalHasChild = Boolean(modalRoot && modalRoot.firstElementChild);
        const modalBackdropOpen = Boolean(
          modalHasChild && (
            (modalRoot.firstElementChild.classList && modalRoot.firstElementChild.classList.contains("modal-backdrop")) ||
            (modalRoot.querySelector && modalRoot.querySelector(".modal-backdrop"))
          )
        );
        const overlayBackdropOpen = Boolean(
          modalHasChild && modalRoot.querySelector && modalRoot.querySelector(".tp-overlay-backdrop")
        );
        const dialogHasChild = Boolean(dialogRoot && dialogRoot.firstElementChild);
        const dialogOpen = Boolean(
          dialogHasChild && (
            (dialogRoot.firstElementChild.classList && dialogRoot.firstElementChild.classList.contains("page-jump-modal-backdrop")) ||
            (dialogRoot.querySelector && dialogRoot.querySelector(".page-jump-modal-backdrop"))
          )
        );
        const heroFgOpen = Boolean(heroStage && heroStage.classList.contains("is-trailer-foreground-mode"));
        const detailFgOpen = Boolean(detailStage && detailStage.classList.contains("is-trailer-foreground-mode"));
        const leftSidebarOpen = Boolean(sb && sb.classList.contains("open"));
        const spotOpen = Boolean(spotRoot && spotRoot.firstElementChild);
        const detailBodyEl = modalBackdropOpen ? document.getElementById("detailContentBodyEl") : null;
        const detailCurtainEl = modalBackdropOpen ? document.getElementById("detailCurtainShell") : null;
        const detailModalOpen = Boolean(modalBackdropOpen && detailBodyEl);
        let detailPastHero = Boolean(
          detailModalOpen && (
            body.classList.contains("detail-scrolled") ||
            (detailCurtainEl && detailCurtainEl.classList.contains("is-collapsed"))
          )
        );
        if (!detailPastHero && detailModalOpen && detailBodyEl && typeof detailBodyEl.getBoundingClientRect === "function") {
          const vhNow = window.innerHeight || document.documentElement.clientHeight || 0;
          const bRect = detailBodyEl.getBoundingClientRect();
          if (vhNow > 0 && bRect.top < vhNow * 0.62) {
            detailPastHero = true;
          }
        }
        const detailLowerZone = Boolean(
          detailModalOpen &&
          detailPastHero &&
          !detailFgOpen &&
          !heroFgOpen &&
          !overlayBackdropOpen &&
          !dialogOpen &&
          !spotOpen
        );
        if (!leftSidebarOpen) {
          if (sb && sb.classList.contains("is-forced-overlay")) {
            sb.classList.remove("is-forced-overlay");
          }
          const sbBackdrop = document.getElementById("sidebarBackdrop");
          if (sbBackdrop && sbBackdrop.classList.contains("is-forced-overlay")) {
            sbBackdrop.classList.remove("is-forced-overlay");
          }
        }

        setCls("tp-has-hero-curtain", Boolean(document.getElementById("heroCurtainShell")));
        setCls("tp-left-sidebar-open", leftSidebarOpen);
        setCls("tp-right-menu-open", rightMenuOpen);
        setCls("tp-right-subpanel-open", rightSubOpen);
        setCls("tp-modal-open", modalBackdropOpen);
        setCls("tp-detail-modal-open", detailModalOpen);
        setCls("tp-detail-lower-zone", detailLowerZone);
        setCls("tp-overlay-open", overlayBackdropOpen);
        setCls("tp-dialog-open", dialogOpen);
        setCls("tp-spotlight-open", spotOpen);
        setCls("tp-hero-trailer-fg-open", heroFgOpen);
        setCls("tp-trailer-fg-open", heroFgOpen || detailFgOpen);
        setCls("tp-search-dd-open", Boolean((acBox && acBox.classList.contains("open")) || (genreDd && genreDd.classList.contains("open"))));
        if (document.documentElement && document.documentElement.classList) {
          const wantScrollLock = Boolean(leftSidebarOpen || rightMenuOpen);
          const wasScrollLocked = document.documentElement.classList.contains("tp-scroll-locked");
          document.documentElement.classList.toggle("tp-scroll-locked", wantScrollLock);
          if (wasScrollLocked && !wantScrollLock) {
            // Mobile WebView / iOS Safari Guard: sicherstellen, dass kein verwaistes inline overflow den Scroll-Container einfriert
            if (document.documentElement.style && document.documentElement.style.overflow === "hidden") {
              document.documentElement.style.overflow = "";
            }
            if (body.style && body.style.overflow === "hidden") {
              body.style.overflow = "";
            }
          }
        }
        if (typeof MutationObserver !== "undefined" && !window._tpSidebarsStateObserverBound) {
          const sbNode = document.getElementById("filterSidebarDrawer");
          const elevNode = document.getElementById("tvQuickJumpElevator");
          if (sbNode || elevNode) {
            window._tpSidebarsStateObserverBound = true;
            let pendingSync = false;
            const obs = new MutationObserver(() => {
              if (pendingSync) return;
              pendingSync = true;
              const runSync = () => {
                pendingSync = false;
                try { syncTelePortBodyUiStateClassesClient(); } catch (_obsErr) {}
              };
              if (typeof queueMicrotask === "function") queueMicrotask(runSync);
              else Promise.resolve().then(runSync);
            });
            if (sbNode) obs.observe(sbNode, { attributes: true, attributeFilter: ["class"] });
            if (elevNode) obs.observe(elevNode, { attributes: true, attributeFilter: ["class"] });
          }
        }
      }

      function tpMountSafeTemplateClient(targetEl, markup) {
        if (!targetEl) return;
        tpClearElClient(targetEl);
        targetEl.appendChild(tpBuildSafeFragmentFromTrustedTemplateClient(markup));
        if (targetEl.id && TP_BODY_STATE_MOUNT_IDS.has(targetEl.id)) {
          syncTelePortBodyUiStateClassesClient();
        }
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
        window.syncTelePortBodyUiStateClassesClient = syncTelePortBodyUiStateClassesClient;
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
              setTelePortBackgroundSleepStateClient(true, "tg_deactivated");
            });
            tg.onEvent("activated", function() {
              window._tmaAppDeactivated = false;
              setTelePortBackgroundSleepStateClient(false, "tg_activated");
              syncTelegramSafeAreaInsetsClient(true);
            });
          }
        } catch (e) {}
      }

      // =========================================================================
      // ENERGIESPAR-RUHEMODUS (Telegram Mini-App, Android/TV APK, Apple WebApp/PWA)
      // Legt Animationen, Trailer, Slider-Timer & Hintergrund-Polls bei Minimierung schlafen
      // =========================================================================
      const TP_BG_SLEEP_STORAGE_KEY = "tma_bg_sleep_enabled";

      function isTelePortBackgroundSleepEnabledClient() {
        try {
          const raw = localStorage.getItem(TP_BG_SLEEP_STORAGE_KEY);
          if (raw === "0") return false;
          if (raw === "1") return true;
        } catch (_e) {}
        try {
          if (window.TelePortNative && typeof window.TelePortNative.isBackgroundSleepEnabled === "function") {
            return Boolean(window.TelePortNative.isBackgroundSleepEnabled());
          }
        } catch (_ne) {}
        return true;
      }

      function setTelePortBackgroundSleepStateClient(sleeping, reason) {
        const wantSleep = Boolean(sleeping);
        const sleepReason = String(reason || (wantSleep ? "background" : "foreground"));
        const enabled = isTelePortBackgroundSleepEnabledClient();

        if (wantSleep) {
          try {
            if (typeof window.__tpResetAllTouchScrollLocksClient === "function") {
              window.__tpResetAllTouchScrollLocksClient();
            }
          } catch (_re) {}
          try {
            if (typeof cancelSideMenuHoverTimersClient === "function") {
              cancelSideMenuHoverTimersClient();
            }
          } catch (_he) {}
          if (!enabled) {
            try {
              if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient();
            } catch (_e) {}
            return false;
          }
          const wasSleeping = Boolean(window._tpAppSleeping);
          window._tpAppSleeping = true;
          window._tpAppSleepReason = sleepReason;
          if (document.body) {
            document.body.classList.add("tp-app-sleeping");
          }
          try { if (typeof stopHeroRotationTimer === "function") stopHeroRotationTimer(); } catch (_e) {}
          try { if (typeof stopHeroBackgroundVideoTeaserClient === "function") stopHeroBackgroundVideoTeaserClient(); } catch (_e) {}
          try { if (typeof stopDetailBackgroundVideoTeaserClient === "function") stopDetailBackgroundVideoTeaserClient(); } catch (_e) {}
          try {
            document.querySelectorAll("video, audio").forEach(function(mediaEl) {
              try {
                if (mediaEl && !mediaEl.paused && mediaEl.getAttribute("data-tp-keep-bg-audio") !== "1") {
                  mediaEl.pause();
                }
              } catch (_me) {}
            });
          } catch (_qe) {}
          if (!wasSleeping && typeof window.dispatchEvent === "function") {
            try {
              window.dispatchEvent(new CustomEvent("tp:app-sleep-change", { detail: { sleeping: true, reason: sleepReason } }));
            } catch (_ce) {}
          }
          return true;
        }

        const wasSleeping = Boolean(window._tpAppSleeping);
        window._tpAppSleeping = false;
        window._tpAppSleepReason = "";
        if (document.body) {
          document.body.classList.remove("tp-app-sleeping");
        }
        try {
          if (typeof window.__tpResetAllTouchScrollLocksClient === "function") {
            window.__tpResetAllTouchScrollLocksClient();
          }
        } catch (_re2) {}
        try { syncTelePortBodyUiStateClassesClient(); } catch (_se) {}
        try { syncTelegramSafeAreaInsetsClient(true); } catch (_sae) {}
        if (wasSleeping) {
          try {
            if (!document.hidden && !window._tmaAppDeactivated && typeof startHeroRotationTimer === "function") {
              startHeroRotationTimer();
            }
          } catch (_he2) {}
          if (typeof window.dispatchEvent === "function") {
            try {
              window.dispatchEvent(new CustomEvent("tp:app-sleep-change", { detail: { sleeping: false, reason: sleepReason } }));
            } catch (_ce2) {}
          }
        }
        return false;
      }

      function toggleTelePortBackgroundSleepEnabledClient(forceVal) {
        const nextEnabled = typeof forceVal === "boolean" ? forceVal : !isTelePortBackgroundSleepEnabledClient();
        try { localStorage.setItem(TP_BG_SLEEP_STORAGE_KEY, nextEnabled ? "1" : "0"); } catch (_e) {}
        try {
          if (window.TelePortNative && typeof window.TelePortNative.setBackgroundSleepEnabled === "function") {
            window.TelePortNative.setBackgroundSleepEnabled(nextEnabled);
          }
        } catch (_ne) {}
        if (!nextEnabled && window._tpAppSleeping) {
          setTelePortBackgroundSleepStateClient(false, "setting_disabled");
        }
        if (typeof state !== "undefined" && state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
          renderFilterSidebarContent(false, { subPanelOnly: true });
        }
        if (typeof showHudToast === "function") {
          showHudToast(
            nextEnabled
              ? "🌙 Energiespar-Ruhemodus aktiv (App schläft beim Minimieren)"
              : "⚡ Energiespar-Ruhemodus deaktiviert"
          );
        }
        return nextEnabled;
      }

      if (typeof window !== "undefined") {
        window.isTelePortBackgroundSleepEnabledClient = isTelePortBackgroundSleepEnabledClient;
        window.setTelePortBackgroundSleepStateClient = setTelePortBackgroundSleepStateClient;
        window.toggleTelePortBackgroundSleepEnabledClient = toggleTelePortBackgroundSleepEnabledClient;
        window.__tpOnNativeBackgroundSleep = function(sleeping, reason) {
          return setTelePortBackgroundSleepStateClient(Boolean(sleeping), String(reason || "native"));
        };
        if (!window._tpBgSleepLifecycleBound) {
          window._tpBgSleepLifecycleBound = true;
          const isStandaloneWebAppClient = function() {
            try {
              return Boolean(
                (window.navigator && window.navigator.standalone === true) ||
                (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
              );
            } catch (_e) {
              return false;
            }
          };
          document.addEventListener("visibilitychange", function() {
            if (document.hidden) {
              setTelePortBackgroundSleepStateClient(true, "visibility_hidden");
            } else if (!window._tmaAppDeactivated) {
              setTelePortBackgroundSleepStateClient(false, "visibility_visible");
            }
          });
          window.addEventListener("pagehide", function() {
            setTelePortBackgroundSleepStateClient(true, "pagehide");
          });
          window.addEventListener("pageshow", function() {
            if (!document.hidden && !window._tmaAppDeactivated) {
              setTelePortBackgroundSleepStateClient(false, "pageshow");
            }
          });
          document.addEventListener("freeze", function() {
            setTelePortBackgroundSleepStateClient(true, "lifecycle_freeze");
          });
          document.addEventListener("resume", function() {
            if (!document.hidden && !window._tmaAppDeactivated) {
              setTelePortBackgroundSleepStateClient(false, "lifecycle_resume");
            }
          });
          window.addEventListener("blur", function() {
            if (isStandaloneWebAppClient()) {
              setTelePortBackgroundSleepStateClient(true, "webapp_blur");
            }
          });
          window.addEventListener("focus", function() {
            if (!document.hidden && !window._tmaAppDeactivated && window._tpAppSleeping) {
              setTelePortBackgroundSleepStateClient(false, "window_focus");
            }
          });
          try {
            if (window.TelePortNative && typeof window.TelePortNative.setBackgroundSleepEnabled === "function") {
              window.TelePortNative.setBackgroundSleepEnabled(isTelePortBackgroundSleepEnabledClient());
            }
          } catch (_syncNe) {}
        }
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
            (_tpK3OnboardingState.postUnlockTipsVisible || _tpK3OnboardingState.liveTicket || _tpK3OnboardingState.tofuCompare || _tpK3OnboardingState.expanded)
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

      function clearAllActiveStreamsClient() {
        for (const [, src] of _tpActiveStreamsMap.entries()) {
          try {
            if (src && typeof src === "object") {
              src.stream_key = "";
              src.stream_iv = "";
            }
          } catch (_e) {}
        }
        _tpActiveStreamsMap.clear();
        for (const [, ctrl] of _tpInFlightChunkAborts.entries()) {
          try { if (ctrl && typeof ctrl.abort === "function") ctrl.abort(); } catch (_e) {}
        }
        _tpInFlightChunkAborts.clear();
      }
      if (typeof window !== "undefined") {
        window.tpClearAllActiveStreamsClient = clearAllActiveStreamsClient;
      }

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

            if (data.type === "TP_OPEN_MEDIA_DETAIL") {
              if (typeof window.__tpOpenMediaFromNativeNotification === "function") {
                window.__tpOpenMediaFromNativeNotification(data.typeCode, data.tmdbId);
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

            const isTvSw = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
            const banner = tpElClient("div", {
              id: "tpSwUpdateBanner",
              role: "status",
              "aria-live": "polite",
              style: "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));z-index:100250;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 24px);padding:8px 12px 8px 14px;border-radius:14px;background:rgba(15,23,42,0.96);border:1px solid rgba(56,189,248,0.45);box-shadow:" + (isTvSw ? "none" : "0 12px 32px rgba(0,0,0,0.48)") + ";" + (isTvSw ? "" : "backdrop-filter:blur(12px);") + "color:#f8fafc;font-size:12.5px;font-weight:700"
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
        const nowMs = Date.now();
        const status = Number(info.status || 429);
        const code = String(info.code || (status === 503 ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : "RATE_LIMITED")).trim();
        const isD1 = code.toUpperCase().includes("D1_DAILY_WRITE_LIMIT_EXCEEDED");
        const retryMs = Math.max(3000, Math.min(300000, Number(info.retryAfterMs || (isD1 ? 60000 : 15000))));
        const nextUntil = Math.max(nowMs + 3000, Number(info.untilMs || (nowMs + retryMs)));
        const st = window._tpRateLimitCooldownState;
        const prevUntil = Number(st.untilMs || 0);
        const alreadyActive = Boolean(st.active && prevUntil > nowMs);
        const prevIsD1 = String(st.code || "").toUpperCase().includes("D1_DAILY_WRITE_LIMIT_EXCEEDED");
        // Verhindert, dass parallele/überlappende 429-Antworten den laufenden Countdown
        // immer wieder vor 0 zurücksetzen (nur echte Eskalationen wie D1-503 oder deutlich
        // längeres Retry-After dürfen den aktiven Timer verlängern).
        if (alreadyActive && !(isD1 && !prevIsD1) && nextUntil < prevUntil + 15000) {
          if (!_tpRateLimitCountdownInterval) {
            _tpRateLimitCountdownInterval = setInterval(paintTelePortRateLimitCountdownNodesClient, 1000);
          }
          return;
        }
        st.active = true;
        st.status = status;
        st.code = isD1 ? "D1_DAILY_WRITE_LIMIT_EXCEEDED" : code;
        st.untilMs = Math.max(prevUntil, nextUntil);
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
          activateBotDeliveryCooldownClient(Math.max(1000, st.untilMs - nowMs), "429");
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
                if (res && res.bootstrap_error_code) {
                  if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                    window.notifyTelePortAccountLinkFailureClient(res, "silent_401_reauth");
                  }
                } else if (res && res.ok) {
                  if (typeof window.clearTelePortAccountLinkErrorClient === "function") {
                    window.clearTelePortAccountLinkErrorClient();
                  }
                }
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
            const healthOriginBase = getSafeWorkerOriginClient();
            if (!healthOriginBase) {
              throw new Error("WORKER_ORIGIN_MISSING");
            }
            const r = await fetch(healthOriginBase + "/health", { method: "GET", cache: "no-store" });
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
        const isTvRev = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        overlay.style.cssText = "position:fixed;inset:0;z-index:9998;display:flex;align-items:center;justify-content:center;padding:max(20px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(20px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));background:rgba(7,10,18," + (isTvRev ? "0.96" : "0.88") + ")" + (isTvRev ? "" : ";backdrop-filter:blur(8px)");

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
      let _tpAutoVisibilityCatalogSyncAt = 0;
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
          return;
        }
        if (
          now - _tpAutoVisibilityCatalogSyncAt >= 60000 &&
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.syncCatalogDelta === "function" &&
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.hasLiveAppKey === "function" &&
          window.TelePortKeyring.hasLiveAppKey()
        ) {
          _tpAutoVisibilityCatalogSyncAt = now;
          window.TelePortCatalog.syncCatalogDelta({ forceFull: false }).catch(() => {});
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

      /* Universeller, bleed-freier Custom-Dropdown-Controller für alle Mini-App <select>-Elemente */
      (function initTpUnifiedSelectPopoversClient() {
        if (typeof document === "undefined" || window.__tpUnifiedSelectInitDone) return;
        window.__tpUnifiedSelectInitDone = true;

        const SELECT_SELECTOR = "select.mode-filter-select, select.new-filter-select, select.sort-select, select.rm-ctrl-select, select.detail-version-select, select.tma-select";
        let popoverEl = null;
        let listEl = null;
        let activeSelectEl = null;
        let highlightedIdx = -1;
        let visibleOptions = [];

        function isManagedSelect(el) {
          return Boolean(
            el &&
            el.tagName === "SELECT" &&
            !el.disabled &&
            !el.multiple &&
            el.getAttribute("data-native-select") !== "1" &&
            typeof el.matches === "function" &&
            el.matches(SELECT_SELECTOR)
          );
        }

        function ensurePopoverDom() {
          if (popoverEl && popoverEl.isConnected) return popoverEl;
          listEl = tpElClient("div", { "class": "tp-select-popover-list", role: "listbox" });
          popoverEl = tpElClient("div", {
            id: "tpUnifiedSelectPopover",
            "class": "tp-select-popover",
            "aria-hidden": "true"
          }, [listEl]);
          document.body.appendChild(popoverEl);
          return popoverEl;
        }

        function positionPopover(sel) {
          if (!popoverEl || !sel || !sel.isConnected) return;
          const rect = sel.getBoundingClientRect();
          const vw = window.innerWidth || 1024;
          const vh = window.innerHeight || 768;
          const margin = 10;
          const gap = 6;
          const desiredW = Math.min(Math.max(Math.round(rect.width), 178), Math.min(320, vw - margin * 2));
          popoverEl.style.width = desiredW + "px";

          const estHeight = Math.min(330, Math.max(48, visibleOptions.length * 38 + 12), Math.floor(vh * 0.52));
          const spaceBelow = vh - rect.bottom - margin;
          const spaceAbove = rect.top - margin;
          const shouldFlip = spaceBelow < Math.min(estHeight, 180) && spaceAbove > spaceBelow;
          popoverEl.classList.toggle("is-flipped", shouldFlip);

          let left = Math.round(rect.left);
          if (left + desiredW > vw - margin) {
            left = Math.max(margin, Math.round(rect.right - desiredW));
          }
          if (left < margin) left = margin;
          popoverEl.style.left = left + "px";

          if (shouldFlip) {
            popoverEl.style.top = "auto";
            popoverEl.style.bottom = Math.max(margin, Math.round(vh - rect.top + gap)) + "px";
          } else {
            popoverEl.style.bottom = "auto";
            popoverEl.style.top = Math.max(margin, Math.round(rect.bottom + gap)) + "px";
          }
        }

        function setHighlightedOption(nextIdx, scrollIntoView) {
          if (!listEl) return;
          const btns = listEl.querySelectorAll(".tp-select-option");
          if (!btns.length) return;
          let idx = Math.max(0, Math.min(btns.length - 1, nextIdx));
          highlightedIdx = idx;
          for (let i = 0; i < btns.length; i++) {
            const isHi = i === idx;
            btns[i].classList.toggle("is-highlighted", isHi);
          }
          if (scrollIntoView && btns[idx] && typeof btns[idx].scrollIntoView === "function") {
            btns[idx].scrollIntoView({ block: "nearest" });
          }
        }

        function closePopover(restoreFocus) {
          const prevSel = activeSelectEl;
          activeSelectEl = null;
          highlightedIdx = -1;
          visibleOptions = [];
          if (prevSel) {
            prevSel.classList.remove("is-tp-select-open");
            prevSel.setAttribute("aria-expanded", "false");
          }
          if (popoverEl) {
            popoverEl.classList.remove("is-open", "is-flipped");
            popoverEl.setAttribute("aria-hidden", "true");
          }
          if (restoreFocus && prevSel && prevSel.isConnected) {
            try { prevSel.focus({ preventScroll: true }); } catch (_e) {}
          }
        }

        function selectOptionAt(idx) {
          const sel = activeSelectEl;
          const opt = visibleOptions[idx];
          if (!sel || !opt || opt.disabled) return;
          const changed = sel.value !== opt.value;
          sel.value = opt.value;
          closePopover(true);
          if (changed) {
            sel.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }

        function openPopover(sel) {
          if (!isManagedSelect(sel)) return false;
          if (activeSelectEl === sel && popoverEl && popoverEl.classList.contains("is-open")) {
            closePopover(true);
            return true;
          }
          closePopover(false);
          ensurePopoverDom();
          const opts = Array.from(sel.options || []).filter((o) => !o.hidden);
          if (!opts.length) return false;
          activeSelectEl = sel;
          visibleOptions = opts;
          tpClearElClient(listEl);

          const frag = document.createDocumentFragment();
          let selectedIdx = 0;
          opts.forEach((opt, i) => {
            const isSel = opt.value === sel.value;
            if (isSel) selectedIdx = i;
            const checkSvg = tpSvgElClient("svg", {
              "class": "tp-select-option-check",
              viewBox: "0 0 24 24",
              fill: "none",
              stroke: "currentColor",
              "stroke-width": "2.6",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
              "aria-hidden": "true"
            }, [tpSvgElClient("path", { d: "M20 6 9 17l-5-5" })]);

            const btn = tpElClient("button", {
              type: "button",
              "class": "tp-select-option" + (isSel ? " is-selected" : ""),
              role: "option",
              "aria-selected": isSel ? "true" : "false",
              disabled: opt.disabled ? true : false,
              onMouseDown: (ev) => { ev.preventDefault(); },
              onMouseEnter: () => { if (!opt.disabled) setHighlightedOption(i, false); },
              onClick: (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                selectOptionAt(i);
              }
            }, [
              tpElClient("span", { "class": "tp-select-option-label", text: String(opt.textContent || opt.label || opt.value) }),
              checkSvg
            ]);
            frag.appendChild(btn);
          });
          listEl.appendChild(frag);
          sel.classList.add("is-tp-select-open");
          sel.setAttribute("aria-expanded", "true");
          positionPopover(sel);
          popoverEl.setAttribute("aria-hidden", "false");
          popoverEl.classList.add("is-open");
          setHighlightedOption(selectedIdx, true);
          return true;
        }

        let lastTouchSelectAt = 0;
        let touchSelectState = null;

        document.addEventListener("mousedown", function(ev) {
          if (ev.button !== 0) return;
          if (Date.now() - lastTouchSelectAt < 700) return;
          const target = ev.target;
          if (popoverEl && popoverEl.contains(target)) return;
          if (isManagedSelect(target)) {
            ev.preventDefault();
            openPopover(target);
            return;
          }
          if (activeSelectEl) {
            closePopover(false);
          }
        }, true);

        // Wichtig für Android/iOS Touch-Scrolling (insb. .ff-controls-grid & Startseite):
        // NIEMALS ev.preventDefault() im touchstart aufrufen, damit horizontales & vertikales Scrollen
        // über Dropdown-Trigger hinweg nativ funktioniert! Erst bei sauberem Tap (touchend ohne Zug) öffnen.
        document.addEventListener("touchstart", function(ev) {
          touchSelectState = null;
          if (!ev.touches || ev.touches.length !== 1) return;
          const target = ev.target;
          if (popoverEl && popoverEl.contains(target)) return;
          if (isManagedSelect(target)) {
            const scrollParent = target.closest ? target.closest(".ff-controls-grid, .sidebar-body, .rm-entries-scroll, .submodal-box") : null;
            touchSelectState = {
              target: target,
              startX: ev.touches[0].clientX,
              startY: ev.touches[0].clientY,
              startScrollY: window.scrollY || window.pageYOffset || 0,
              scrollParent: scrollParent,
              startScrollLeft: scrollParent ? (scrollParent.scrollLeft || 0) : 0,
              startScrollTop: scrollParent ? (scrollParent.scrollTop || 0) : 0,
              moved: false
            };
            return;
          }
          if (activeSelectEl) {
            closePopover(false);
          }
        }, { capture: true, passive: true });

        document.addEventListener("touchmove", function(ev) {
          if (!touchSelectState || touchSelectState.moved) return;
          if (!ev.touches || ev.touches.length !== 1) {
            touchSelectState.moved = true;
            return;
          }
          const dx = Math.abs(ev.touches[0].clientX - touchSelectState.startX);
          const dy = Math.abs(ev.touches[0].clientY - touchSelectState.startY);
          if (dx > 8 || dy > 8) {
            touchSelectState.moved = true;
          }
        }, { capture: true, passive: true });

        document.addEventListener("touchend", function(ev) {
          const st = touchSelectState;
          touchSelectState = null;
          if (!st || st.moved) return;
          const curScrollY = window.scrollY || window.pageYOffset || 0;
          if (Math.abs(curScrollY - st.startScrollY) > 3) return;
          if (st.scrollParent) {
            if (Math.abs((st.scrollParent.scrollLeft || 0) - st.startScrollLeft) > 3) return;
            if (Math.abs((st.scrollParent.scrollTop || 0) - st.startScrollTop) > 3) return;
          }
          if (!isManagedSelect(st.target)) return;
          lastTouchSelectAt = Date.now();
          if (ev.cancelable) ev.preventDefault();
          openPopover(st.target);
        }, { capture: true, passive: false });

        document.addEventListener("touchcancel", function() {
          touchSelectState = null;
        }, { capture: true, passive: true });

        document.addEventListener("keydown", function(ev) {
          if (activeSelectEl && popoverEl && popoverEl.classList.contains("is-open")) {
            if (ev.key === "Escape") {
              ev.preventDefault();
              ev.stopPropagation();
              closePopover(true);
              return;
            }
            if (ev.key === "ArrowDown") {
              ev.preventDefault();
              ev.stopPropagation();
              setHighlightedOption(highlightedIdx + 1, true);
              return;
            }
            if (ev.key === "ArrowUp") {
              ev.preventDefault();
              ev.stopPropagation();
              setHighlightedOption(highlightedIdx - 1, true);
              return;
            }
            if (ev.key === "Home") {
              ev.preventDefault();
              ev.stopPropagation();
              setHighlightedOption(0, true);
              return;
            }
            if (ev.key === "End") {
              ev.preventDefault();
              ev.stopPropagation();
              setHighlightedOption(visibleOptions.length - 1, true);
              return;
            }
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              ev.stopPropagation();
              selectOptionAt(highlightedIdx >= 0 ? highlightedIdx : 0);
              return;
            }
            if (ev.key === "Tab") {
              closePopover(false);
              return;
            }
          } else if (isManagedSelect(ev.target)) {
            if (ev.key === "Enter" || ev.key === " " || ev.key === "ArrowDown") {
              ev.preventDefault();
              ev.stopPropagation();
              openPopover(ev.target);
            }
          }
        }, true);

        window.addEventListener("resize", function() {
          if (activeSelectEl && popoverEl && popoverEl.classList.contains("is-open")) {
            positionPopover(activeSelectEl);
          }
        }, { passive: true });

        window.addEventListener("scroll", function(ev) {
          if (!activeSelectEl || !popoverEl || !popoverEl.classList.contains("is-open")) return;
          if (ev && ev.target && popoverEl.contains(ev.target)) return;
          closePopover(false);
        }, { capture: true, passive: true });

        window.openTpUnifiedSelectPopoverClient = openPopover;
        window.closeTpUnifiedSelectPopoverClient = closePopover;
      })();

