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

      const _tpPrewarmedBackdropUrlsSet = new Set();
      function isDetailPrewarmAllowedClient() {
        try {
          if (typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) return false;
          if (typeof isTeleportTvDeviceClient === "function" && isTeleportTvDeviceClient()) return false;
          if (document.body && (document.body.getAttribute("data-perf") === "lite" || document.body.getAttribute("data-device") === "tv")) return false;
          const conn = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
          if (conn && (conn.saveData || /^(slow-2g|2g|3g)$/i.test(String(conn.effectiveType || "")))) return false;
        } catch (_e) {}
        return true;
      }

      function prewarmItemDetailsClient(typeCode, id) {
        if (!id || typeof apiFetchJson !== "function") return;
        if (!isDetailPrewarmAllowedClient()) return;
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
            if (!d || d.ok === false) return;
            if (d.logo_path && typeof preloadClearLogoBitmapClient === "function") {
              preloadClearLogoBitmapClient(d.logo_path);
            }
            if (d.backdrop_path && _tpPrewarmedBackdropUrlsSet.size < 16 && typeof resolveTmdbImageUrl === "function") {
              const bdUrl = resolveTmdbImageUrl(d.backdrop_path, "w780");
              if (bdUrl && bdUrl.startsWith("http") && !_tpPrewarmedBackdropUrlsSet.has(bdUrl)) {
                _tpPrewarmedBackdropUrlsSet.add(bdUrl);
                try {
                  const img = new Image();
                  img.referrerPolicy = "no-referrer";
                  img.decoding = "async";
                  img.src = bdUrl;
                } catch (_imgErr) {}
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            prewarmedDetailKeysInFlightSet.delete(cacheKey);
          });
      }
      window.prewarmItemDetailsClient = prewarmItemDetailsClient;

      if (typeof document !== "undefined" && !window.__tpCardHoverPrewarmBound) {
        window.__tpCardHoverPrewarmBound = true;
        let _hoverPrewarmTimer = null;
        let _hoverPrewarmCard = null;
        document.addEventListener("pointerover", (ev) => {
          if (!ev || ev.pointerType !== "mouse") return;
          if (!isDetailPrewarmAllowedClient()) return;
          const card = ev.target && ev.target.closest ? ev.target.closest(".card[data-card-id], .detail-sim-card[data-cover-id]") : null;
          if (!card || card === _hoverPrewarmCard) return;
          _hoverPrewarmCard = card;
          if (_hoverPrewarmTimer) {
            clearTimeout(_hoverPrewarmTimer);
            _hoverPrewarmTimer = null;
          }
          const rawId = Number(card.getAttribute("data-card-id") || card.getAttribute("data-cover-id") || 0);
          const rawType = card.getAttribute("data-card-type") || card.getAttribute("data-cover-type") || "m";
          if (!Number.isFinite(rawId) || rawId <= 0) return;
          _hoverPrewarmTimer = setTimeout(() => {
            _hoverPrewarmTimer = null;
            if (_hoverPrewarmCard === card && document.body && document.body.contains(card)) {
              prewarmItemDetailsClient(rawType === "s" ? "s" : "m", rawId);
            }
          }, 180);
        }, { passive: true });
        document.addEventListener("pointerout", (ev) => {
          if (!_hoverPrewarmCard || !ev || ev.pointerType !== "mouse") return;
          const rel = ev.relatedTarget;
          if (rel && _hoverPrewarmCard.contains(rel)) return;
          _hoverPrewarmCard = null;
          if (_hoverPrewarmTimer) {
            clearTimeout(_hoverPrewarmTimer);
            _hoverPrewarmTimer = null;
          }
        }, { passive: true });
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
        const wraps = scope.querySelectorAll("[data-marquee-always='1']");
        if (!wraps.length) return;
        // Phase 1 (Batch Write): remove overflow classes before any layout read
        const items = [];
        for (let i = 0; i < wraps.length; i++) {
          const wrapEl = wraps[i];
          wrapEl.classList.remove("is-marquee-overflow");
          const textSpan = wrapEl.querySelector(".ep-name-text, .inline-marquee-text");
          if (textSpan) items.push({ wrapEl, textSpan, overflowPx: 0 });
        }
        // Phase 2 (Batch Read): single layout pass across all episode rows
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          it.overflowPx = Math.max(0, it.textSpan.scrollWidth - it.wrapEl.clientWidth);
        }
        // Phase 3 (Batch Write): apply overflow classes & CSS custom properties
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.overflowPx > 3) {
            const durSec = Math.max(4.2, Math.min(12.5, 2.6 + it.overflowPx / 34)).toFixed(2) + "s";
            it.wrapEl.classList.add("is-marquee-overflow");
            it.wrapEl.style.setProperty("--marquee-dist", "-" + (it.overflowPx + 16) + "px");
            it.wrapEl.style.setProperty("--marquee-dur", durSec);
          }
        }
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

        if (btnEl.disabled) return;
        const prevLabel = btnEl.textContent || "";
        if (typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(btnEl, true, "Übersetze…");
        } else {
          btnEl.disabled = true;
          btnEl.textContent = "Übersetze…";
        }
        let succeeded = false;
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
            btnEl._tpBusySavedNodes = null;
            btnEl.disabled = false;
            btnEl.removeAttribute("aria-busy");
            btnEl.textContent = "🇬🇧 Original anzeigen";
            succeeded = true;
            if (boxEl && boxEl.isConnected) requestAnimationFrame(() => syncExpandableDescriptionsOverflowClient(boxEl));
          } else {
            if (typeof showHudToast === "function") showHudToast("⚠️ Übersetzung gerade nicht verfügbar.");
          }
        } catch (_err) {
          if (typeof showHudToast === "function") showHudToast("⚠️ Übersetzung gerade nicht verfügbar.");
        } finally {
          if (!succeeded && btnEl.isConnected) {
            if (typeof tpSetButtonBusyClient === "function") {
              tpSetButtonBusyClient(btnEl, false);
            } else {
              btnEl.disabled = false;
              btnEl.textContent = prevLabel;
            }
          }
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
        const rawSourceList = (isVipDiscoverHero && Array.isArray(state.vipHeroHighlights) && state.vipHeroHighlights.length >= 2)
          ? state.vipHeroHighlights
          : (itemsList || []);
        const sourceList = typeof window.filterMediaListSafeClient === "function"
          ? window.filterMediaListSafeClient(rawSourceList, state.type || "m")
          : (typeof window.filterMediaListByActiveProfileClient === "function"
              ? window.filterMediaListByActiveProfileClient(rawSourceList, state.type || "m")
              : rawSourceList);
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
            const pool = prioritizedPool.slice(0, isVipDiscoverHero ? 16 : 24);
            const picked = [];
            const rngInt = typeof tpCryptoRandomIntClient === "function"
              ? tpCryptoRandomIntClient
              : (n) => Math.floor(Math.random() * n);
            while (picked.length < 6 && pool.length > 0) {
              const idx = rngInt(pool.length);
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

      function buildPosterFallbackSvg(titleText, isSeriesOrLabel, yearText) {
        const isSeries = isSeriesOrLabel === true || String(isSeriesOrLabel || "").trim().toUpperCase().startsWith("SER");
        const safeLabel = (typeof isSeriesOrLabel === "string" && isSeriesOrLabel.trim())
          ? isSeriesOrLabel.replace(/[<>&"']/g, "").trim().slice(0, 12).toUpperCase()
          : (isSeries ? "SERIE" : "FILM");
        const cleanTitleRaw = String(titleText || "Kein Poster")
          .replace(/[<>&"']/g, "")
          .replace(/\\s+/g, " ")
          .trim() || "Kein Poster";
        const cleanYearMatch = String(yearText || "").match(/\\b(19\\d{2}|20\\d{2})\\b/);
        const cleanYear = cleanYearMatch ? cleanYearMatch[1] : "";
        const words = cleanTitleRaw.split(" ");
        const lines = [];
        let cur = "";
        for (let i = 0; i < words.length; i++) {
          const w = words[i].slice(0, 18);
          const candidate = cur ? (cur + " " + w) : w;
          if (candidate.length <= 18) {
            cur = candidate;
          } else {
            if (cur) lines.push(cur);
            cur = w;
            if (lines.length >= 2) break;
          }
        }
        if (cur && lines.length < 3) lines.push(cur);
        if (lines.length === 0) lines.push("Kein Poster");
        if (lines.length === 3 && cleanTitleRaw.length > lines.join(" ").length) {
          lines[2] = lines[2].slice(0, 16) + "…";
        }
        const mediaIconSvg = isSeries
          ? '<g transform="translate(122,102)" fill="none" stroke="#94a3b8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="48" height="34" rx="5"/><path d="M18 4l10 6 10-6"/><path d="M18 50h20"/></g>'
          : '<g transform="translate(122,102)" fill="none" stroke="#94a3b8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="8" width="44" height="38" rx="4"/><path d="M16 8v38M40 8v38M6 18h10M6 27h10M6 36h10M40 18h10M40 27h10M40 36h10M16 27h24"/></g>';
        const titleBaseY = lines.length === 1 ? 236 : (lines.length === 2 ? 224 : 214);
        const titleTspans = lines.map((ln, idx) =>
          '<text x="150" y="' + (titleBaseY + idx * 24) + '" fill="#e2e8f0" font-family="system-ui,-apple-system,sans-serif" font-size="17" font-weight="700" letter-spacing="-0.2" text-anchor="middle">' + ln + '</text>'
        ).join("");
        const yearY = titleBaseY + lines.length * 24 + 12;
        const metaLine = [safeLabel, cleanYear].filter(Boolean).join(" · ");
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">' +
          '<defs><linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0%" stop-color="#111827"/><stop offset="55%" stop-color="#0f172a"/><stop offset="100%" stop-color="#090d16"/></linearGradient></defs>' +
          '<rect width="300" height="450" fill="url(#bg)"/>' +
          '<rect x="14" y="14" width="272" height="422" rx="12" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="1"/>' +
          mediaIconSvg +
          '<line x1="118" y1="184" x2="182" y2="184" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>' +
          titleTspans +
          '<text x="150" y="' + yearY + '" fill="#94a3b8" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="600" letter-spacing="1.4" text-anchor="middle">' + metaLine + '</text>' +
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
            const maxEntries = (window._tpStorageQuotaState && window._tpStorageQuotaState.degraded)
              ? Math.min(48, COVER_HEAL_MAX_ENTRIES)
              : COVER_HEAL_MAX_ENTRIES;
            const trimmed = fresh.slice(-maxEntries);
            if (trimmed.length === 0) {
              localStorage.removeItem(COVER_HEAL_STORAGE_KEY);
            } else {
              localStorage.setItem(COVER_HEAL_STORAGE_KEY, JSON.stringify(trimmed));
            }
          } catch (err) {
            if (typeof tpIsQuotaExceededErrorClient === "function" && tpIsQuotaExceededErrorClient(err)) {
              if (typeof tpHandleStorageQuotaExceededClient === "function") {
                tpHandleStorageQuotaExceededClient("cover_heal_cache", err);
              }
              try {
                const compact = [];
                for (const [k, v] of _clientCoverHealResultCache.entries()) {
                  if (v && Number(v.exp || 0) > Date.now()) compact.push([k, v.url || "", v.exp]);
                }
                const smaller = compact.slice(-30);
                if (smaller.length > 0) {
                  localStorage.setItem(COVER_HEAL_STORAGE_KEY, JSON.stringify(smaller));
                }
              } catch (_retryErr) {}
            }
          }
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
            const isNativeAppAssetsCoverHeal = Boolean(
              window.TelePortNative &&
              typeof window.location !== "undefined" &&
              window.location.origin === "https://appassets.androidplatform.net"
            );
            const isOfflineCoverHeal = Boolean(
              isNativeAppAssetsCoverHeal ||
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
            // Zero-Knowledge Cover-Heal: niemals Klartext-Titel/Jahr an den Worker senden!
            // Synthetische IDs (>= 8_000_000) haben ohnehin keinen TMDb-Eintrag -> direkt lokal/SVG lösen.
            if (numId >= 8000000) {
              const localSyntheticUrl = await tryLocalTmdbCoverHeal();
              commitHealedCoverClient(localSyntheticUrl, Boolean(localSyntheticUrl || hasLocalTmdbApiKeyClient()));
              return;
            }
            try {
              const qs = new URLSearchParams({ type: tc, id: String(numId), size });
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
          const fbYear = (meta && meta.year) || img.getAttribute("data-cover-year") || "";
          const fbSvg = buildPosterFallbackSvg((meta && meta.title) || img.getAttribute("alt") || "", (meta && meta.typeCode === "s"), fbYear);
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
            } else if (
              (reason !== "missing" && img.getAttribute("src") !== healedUrl) ||
              (reason === "missing" && (!img.getAttribute("src") || img.getAttribute("src") === LAZY_POSTER_PLACEHOLDER_SVG))
            ) {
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
      function tpPruneOffscreenCoversImmediateClient(centerPageNum, keepRadiusOverride) {
        const grid = document.getElementById("resultsGridContainer");
        if (!grid) return 0;
        const anchorPage = Math.max(1, Number(centerPageNum || state.visibleCatalogPage || state.page || 1));
        const obs = ensureLazyCoverIntersectionObserverClient();
        const imgs = grid.querySelectorAll("img.lazy-cover-img[data-page-num]");
        let prunedCount = 0;
        for (let i = 0; i < imgs.length; i++) {
          const img = imgs[i];
          const pNum = Number(img.getAttribute("data-page-num") || 0);
          if (!pNum || Math.abs(pNum - anchorPage) <= keepRadiusOverride) continue;
          const curSrcAttr = String(img.getAttribute("src") || "").trim();
          const origSrc = img._origLazyCoverSrc || (curSrcAttr.startsWith("https://") ? curSrcAttr : "");
          if (!origSrc || img.hasAttribute("data-lazy-src")) continue;
          const parentCard = img.closest ? img.closest(".card") : null;
          if (parentCard && parentCard.classList.contains("spatial-focus")) continue;
          img._origLazyCoverSrc = origSrc;
          img.setAttribute("data-lazy-src", origSrc);
          img.classList.remove("is-loaded");
          img.src = LAZY_POSTER_PLACEHOLDER_SVG;
          prunedCount++;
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
        return prunedCount;
      }

      function scheduleTvOffscreenCoverPruneClient(centerPageNum) {
        const isUltraLowRamTv = Boolean(
          (document.body && document.body.getAttribute("data-tv-profile") === "firetv") ||
          (typeof navigator !== "undefined" && Number(navigator.deviceMemory || 0) > 0 && Number(navigator.deviceMemory || 0) <= 2)
        );
        const isTvOrLite = Boolean(
          isUltraLowRamTv ||
          (document.body && (
            document.body.getAttribute("data-device") === "tv" ||
            document.body.getAttribute("data-perf") === "lite" ||
            document.body.classList.contains("perf-lite-mode")
          ))
        );
        const keepPageRadius = isUltraLowRamTv ? 1 : (isTvOrLite ? 2 : 3);
        const loadedSpan = (Number(state.page) || 1) - (Number(state.startPage) || 1);
        if (loadedSpan < keepPageRadius + 1) return;
        if (_tvCoverPruneTimer) clearTimeout(_tvCoverPruneTimer);
        _tvCoverPruneTimer = setTimeout(() => {
          _tvCoverPruneTimer = null;
          tpPruneOffscreenCoversImmediateClient(centerPageNum, keepPageRadius);
        }, 260);
      }
      window.scheduleTvOffscreenCoverPruneClient = scheduleTvOffscreenCoverPruneClient;

      window.__tpTrimMemoryFromNativeClient = function __tpTrimMemoryFromNativeClient(aggressive) {
        try {
          if (typeof stopHeroBackgroundVideoTeaserClient === "function") {
            stopHeroBackgroundVideoTeaserClient(true);
          }
        } catch (_e) {}
        try {
          if (typeof stopDetailBackgroundVideoTeaserClient === "function") {
            stopDetailBackgroundVideoTeaserClient(true);
          }
        } catch (_e) {}
        try {
          tpPruneOffscreenCoversImmediateClient(state.visibleCatalogPage || state.page || 1, aggressive ? 0 : 1);
        } catch (_e) {}
        if (aggressive) {
          try {
            if (typeof clientSimilarCache !== "undefined" && clientSimilarCache && typeof clientSimilarCache.clear === "function") {
              clientSimilarCache.clear();
            }
            if (typeof clientSeasonCache !== "undefined" && clientSeasonCache && typeof clientSeasonCache.clear === "function") {
              clientSeasonCache.clear();
            }
            if (typeof clientDetailsCache !== "undefined" && clientDetailsCache && clientDetailsCache.size > 12) {
              const dropCount = clientDetailsCache.size - 12;
              let dropped = 0;
              for (const k of clientDetailsCache.keys()) {
                clientDetailsCache.delete(k);
                if (++dropped >= dropCount) break;
              }
            }
          } catch (_e) {}
        }
      };

      let _tvLastScrollMoveTs = 0;

      function ensureLazyCoverIntersectionObserverClient() {
        if (lazyCoverObserver || typeof IntersectionObserver === "undefined") return lazyCoverObserver;
        const connObs = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
        const isSaveDataObs = Boolean(connObs && (connObs.saveData || connObs.effectiveType === "slow-2g" || connObs.effectiveType === "2g"));
        const isLiteObs = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
        const isTvObs = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const lazyRootMargin = (isLiteObs || isSaveDataObs)
          ? "25% 0px 30% 0px"
          : (isTvObs ? "40% 0px 40% 0px" : "65% 0px 65% 0px");
        lazyCoverObserver = new IntersectionObserver(
          (entries) => {
            const isTvMode = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
            const isLiteModeNow = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
            const isFastScrollingNow = (isTvMode || isLiteModeNow) && _tvLastScrollMoveTs > 0 && (Date.now() - _tvLastScrollMoveTs) < 220;
            for (const entry of entries) {
              const img = entry.target;
              if (!img) continue;
              if (entry.isIntersecting) {
                img._isIntersectingViewportZone = true;
                if (!catalogCoversUnlocked) {
                  pendingIntersectedCoversSet.add(img);
                  continue;
                }
                if (isFastScrollingNow) {
                  const parentCard = img.closest ? img.closest(".card") : null;
                  if (parentCard && parentCard.classList.contains("spatial-focus")) {
                    hydrateLazyCoverImageClient(img);
                  } else if (!img._dwellTimer) {
                    img._dwellTimer = setTimeout(() => {
                      img._dwellTimer = null;
                      if (!img._isIntersectingViewportZone || !catalogCoversUnlocked) return;
                      hydrateLazyCoverImageClient(img);
                    }, isTvMode ? 140 : 110);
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
            rootMargin: lazyRootMargin,
            threshold: 0.01
          }
        );
        return lazyCoverObserver;
      }

      function preloadCatalogPageCoversClient(pageNum) {
        const isTvMode = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const isLiteMode = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
        const connPre = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
        const isSaveDataPre = Boolean(connPre && (connPre.saveData || connPre.effectiveType === "slow-2g" || connPre.effectiveType === "2g"));
        const targetPageStr = String(pageNum || state.startPage || 1);
        const imgs = Array.from(
          document.querySelectorAll(
            '#resultsGridContainer img.lazy-cover-img[data-lazy-src][data-page-num="' + targetPageStr + '"]'
          )
        );
        const rawList = imgs.length > 0
          ? imgs
          : Array.from(document.querySelectorAll("#resultsGridContainer img.lazy-cover-img[data-lazy-src]")).slice(0, 20);
        const listToLoad = rawList.slice(0, (isLiteMode || isSaveDataPre) ? 6 : (isTvMode ? 8 : 12));
        if (!listToLoad.length) return;
        const batchSize = (isLiteMode || isSaveDataPre) ? 3 : (isTvMode ? 4 : 6);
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
            rootMargin: (
              (document.body && document.body.getAttribute("data-perf") === "lite") ||
              Boolean(navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection) && (navigator.connection || navigator.mozConnection || navigator.webkitConnection).saveData)
            ) ? "0px 0px 220px 0px" : "0px 0px 450px 0px",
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
        const connHeroWf = navigator && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
        const saveDataHeroWf = Boolean(connHeroWf && (connHeroWf.saveData || connHeroWf.effectiveType === "slow-2g" || connHeroWf.effectiveType === "2g"));
        const isLiteHeroWf = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
        const isTvHeroWf = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const maxWaterfallSlides = (saveDataHeroWf || isLiteHeroWf)
          ? 1
          : Math.min(slidesSnapshot.length, isTvHeroWf ? 2 : 3);
        for (let i = 1; i < maxWaterfallSlides; i++) {
          if (mySeq !== heroWaterfallSeq) return;
          if (heroCurtainScrolledToCatalog || isHeroEffectivelyHiddenClient() || !isHeroStageAvailableForCurrentViewClient()) return;
          await preloadHeroSlideAssetsPairClient(slidesSnapshot[i], false);
        }
      }

      let catalogWindowScrollRafPending = false;
      window.addEventListener("scroll", () => {
        if (document.body && (document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite")) {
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
        const inHeroFront = Boolean(document.body && document.body.classList.contains("in-hero-slider"));
        if (
          elev &&
          !elev.classList.contains("is-dismissed") &&
          (!inHeroFront || elev.classList.contains("is-forced-overlay"))
        ) {
          const hasHoverCapablePointer = Boolean(
            typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(hover: hover) and (pointer: fine)").matches
          );
          if (
            elev.classList.contains("has-subpanel") ||
            elev.classList.contains("is-visible") ||
            elev.classList.contains("is-hover-expanded") ||
            (hasHoverCapablePointer && typeof elev.matches === "function" && elev.matches(":hover"))
          ) {
            return true;
          }
        }
        return false;
      }

      function isOverlayAboveSideMenuOpenClient(ev) {
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return true;
        if (document.getElementById("customDialogRoot")?.firstElementChild) return true;
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return true;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return true;
        if (document.getElementById("pageJumpModalRoot")?.firstElementChild) return true;
        if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return true;
        if (ev && ev.target && typeof ev.target.closest === "function" && ev.target.closest("#subModalOverlayRoot, #customDialogRoot, #personSpotlightOverlayRoot, #lightboxRoot, .submodal-backdrop, .tp-overlay-backdrop, .page-jump-modal-backdrop, .search-genre-dropdown-overlay, .search-autocomplete-box")) {
          return true;
        }
        return false;
      }

      function handleSideMenuWheelLockClient(ev) {
        if (isOverlayAboveSideMenuOpenClient(ev)) return false;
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
        if (isOverlayAboveSideMenuOpenClient(ev)) return false;
        if (!isAnySideMenuOpenClient()) return false;
        const sb = document.getElementById("filterSidebarDrawer");
        const elev = document.getElementById("tvQuickJumpElevator");
        const isFixedElVisible = (el) => {
          if (!el || !el.isConnected) return false;
          try {
            const cs = window.getComputedStyle(el);
            if (!cs || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          } catch (_e) {
            return true;
          }
        };
        const sbVis = Boolean(sb && sb.classList.contains("open") && isFixedElVisible(sb));
        const elevVis = Boolean(
          elev &&
          !elev.classList.contains("is-dismissed") &&
          (elev.classList.contains("has-subpanel") || elev.classList.contains("is-visible") || elev.classList.contains("is-hover-expanded")) &&
          isFixedElVisible(elev)
        );
        if (!sbVis && !elevVis) {
          if (typeof syncTelePortBodyUiStateClassesClient === "function") {
            syncTelePortBodyUiStateClassesClient();
          }
          return false;
        }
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
          if (window.__tpRandomPullActive || (ev.target && typeof ev.target.closest === "function" && ev.target.closest("#topUnifiedBar, .floating-filter-bar, .ff-controls-grid"))) {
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

      window.__tpResetAllTouchScrollLocksClient = function() {
        heroPageTouchActive = false;
        heroCatalogDraggingDown = false;
        heroBounceLockUntil = 0;
        heroSnapAnimatingUntil = 0;
        heroMomentumDrainActive = false;
        heroMomentumDrainDir = 0;
        window.__tpRandomPullActive = false;
        try { setCatalogRubberBandOffsetClient(0, false); } catch (_e) {}
        try { setHeroRubberBandOffsetClient(0); } catch (_e2) {}
        if (document.body) {
          document.body.classList.remove("is-gesture-dragging");
        }
        if (typeof syncTelePortBodyUiStateClassesClient === "function") {
          try { syncTelePortBodyUiStateClassesClient(); } catch (_se) {}
        }
      };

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

      // =========================================================================
      // VIP-VERFÜGBARKEITS-BENACHRICHTIGUNGEN (Mini-App + PWA + Native Android)
      // Free-Tier-optimiert: 0 Extra-Requests beim Delta-Sync, ETag/304 bei Server-Sync
      // =========================================================================
      const TP_VIP_WATCH_ALERTS_STORAGE_KEY = "tp_vip_watch_alerts_v1";
      const TP_VIP_WATCH_ALERTS_ETAG_KEY = "tp_vip_watch_alerts_etag_v1";
      const TP_VIP_WATCH_ALERTS_SYNC_AT_KEY = "tp_vip_watch_alerts_last_sync_v1";
      let _tpVipAlertsEtag = "";
      let _tpVipAlertsLastServerSyncAt = 0;
      try {
        _tpVipAlertsEtag = String(sessionStorage.getItem(TP_VIP_WATCH_ALERTS_ETAG_KEY) || "");
        _tpVipAlertsLastServerSyncAt = Number(sessionStorage.getItem(TP_VIP_WATCH_ALERTS_SYNC_AT_KEY) || 0) || 0;
      } catch (_e) {}

      function setVipAlertsEtagClient(val) {
        _tpVipAlertsEtag = String(val || "");
        try {
          if (_tpVipAlertsEtag) {
            sessionStorage.setItem(TP_VIP_WATCH_ALERTS_ETAG_KEY, _tpVipAlertsEtag);
          } else {
            sessionStorage.removeItem(TP_VIP_WATCH_ALERTS_ETAG_KEY);
            _tpVipAlertsLastServerSyncAt = 0;
            sessionStorage.removeItem(TP_VIP_WATCH_ALERTS_SYNC_AT_KEY);
          }
        } catch (_e) {}
      }

      function normalizeVipAlertMediaIdClient(type, id) {
        const numId = Number(id || 0);
        if (!Number.isInteger(numId) || numId <= 0) return "";
        const isTv = type === "s" || type === "tv" || type === "series";
        return (isTv ? "tv_" : "m_") + String(numId);
      }

      function parseVipAlertMediaIdClient(mediaId) {
        const m = String(mediaId || "").trim().match(/^(m|tv)_([1-9]\\d{0,9})$/);
        if (!m) return null;
        return {
          mediaId: m[1] + "_" + m[2],
          typeCode: m[1] === "tv" ? "s" : "m",
          tmdbId: Number(m[2])
        };
      }

      function getVipWatchAlertsMapClient() {
        try {
          const raw = localStorage.getItem(TP_VIP_WATCH_ALERTS_STORAGE_KEY);
          if (!raw) return {};
          const parsed = JSON.parse(raw);
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch (_e) {
          return {};
        }
      }

      function saveVipWatchAlertsMapClient(mapObj) {
        const clean = mapObj && typeof mapObj === "object" ? mapObj : {};
        try {
          localStorage.setItem(TP_VIP_WATCH_ALERTS_STORAGE_KEY, JSON.stringify(clean));
        } catch (_e) {}
        syncWatchedVipAlertsToNativeAndroidClient(clean);
      }

      const _tpVipAlertBusyMap = new Set();

      function canCurrentUserUseVipAlertsClient() {
        if (state.authUser && (state.authUser.isGuestPass || state.authUser.is_guest)) return false;
        if (typeof isCurrentUserVip === "function") {
          return Boolean(isCurrentUserVip());
        }
        return Boolean(state.authUser && (state.authUser.isVip || state.authUser.isAdmin));
      }
      window.canCurrentUserUseVipAlertsClient = canCurrentUserUseVipAlertsClient;

      function isVipWatchAlertActiveClient(type, id) {
        if (!canCurrentUserUseVipAlertsClient()) return false;
        const mid = normalizeVipAlertMediaIdClient(type, id);
        if (!mid) return false;
        const entry = getVipWatchAlertsMapClient()[mid];
        return Boolean(entry && entry.status !== "notified" && entry.status !== "dismissed");
      }

      function syncWatchedVipAlertsToNativeAndroidClient(mapObj) {
        try {
          if (!window.TelePortNative || typeof window.TelePortNative.syncWatchedVipAlerts !== "function") return;
          if (!canCurrentUserUseVipAlertsClient()) {
            window.TelePortNative.syncWatchedVipAlerts("[]");
            return;
          }
          const entries = Object.values(mapObj || {})
            .filter(it => it && it.mediaId && it.status !== "notified" && it.status !== "dismissed")
            .slice(0, 100)
            .map(it => ({
              mediaId: String(it.mediaId),
              typeCode: it.typeCode === "s" ? "s" : "m",
              tmdbId: Number(it.tmdbId || 0),
              title: String(it.title || "").slice(0, 120)
            }));
          window.TelePortNative.syncWatchedVipAlerts(JSON.stringify(entries));
        } catch (_e) {}
      }

      function buildVipWatchAlertsAuthHeadersClient(extraHeaders) {
        const headers = Object.assign({ "Content-Type": "application/json" }, extraHeaders || {});
        try {
          const v1Tok = (window.TelePortKeyring && typeof window.TelePortKeyring.getSessionToken === "function")
            ? String(window.TelePortKeyring.getSessionToken() || "").trim()
            : "";
          if (v1Tok) headers["X-Teleport-Session"] = v1Tok;
          const devId = (window.TelePortKeyring && typeof window.TelePortKeyring.getDeviceId === "function")
            ? String(window.TelePortKeyring.getDeviceId() || "").trim()
            : String(localStorage.getItem("tp_v1_device_id") || "").trim();
          if (devId) headers["X-Device-Id"] = devId;
          const initData = (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData)
            ? String(window.Telegram.WebApp.initData).trim()
            : "";
          if (initData) headers["X-Telegram-Init-Data"] = initData;
        } catch (_e) {}
        return headers;
      }

      function canUseVipWatchAlertsApiClient() {
        if (!canCurrentUserUseVipAlertsClient()) return false;
        if (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) return false;
        const headers = buildVipWatchAlertsAuthHeadersClient();
        return Boolean(headers["X-Teleport-Session"] || headers["X-Telegram-Init-Data"]);
      }

      function createVipAlertBellSvgNodeClient(isActive, sizePx) {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        const sz = String(Number(sizePx || 16));
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", sz);
        svg.setAttribute("height", sz);
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        const p1 = document.createElementNS(ns, "path");
        p1.setAttribute("d", "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9");
        const p2 = document.createElementNS(ns, "path");
        p2.setAttribute("d", "M10.3 21a1.94 1.94 0 0 0 3.4 0");
        svg.appendChild(p1);
        svg.appendChild(p2);
        if (isActive) {
          const p3 = document.createElementNS(ns, "path");
          p3.setAttribute("d", "M9.5 11.5l1.7 1.7 3.5-3.6");
          svg.appendChild(p3);
        }
        return svg;
      }

      function updateDetailVipAlertBtnDomClient(isActive, opts) {
        const btn = document.getElementById("detailVipAlertBtn");
        if (!btn) return;
        const loading = Boolean(opts && opts.loading);
        btn.classList.toggle("is-alert-active", Boolean(isActive));
        btn.classList.toggle("is-alert-loading", loading);
        btn.disabled = loading;
        btn.setAttribute("data-alert-state", loading ? "loading" : (isActive ? "active" : "idle"));
        btn.setAttribute("aria-pressed", isActive ? "true" : "false");
        btn.setAttribute("aria-label", isActive ? "VIP-Erinnerung aktiv" : "Benachrichtigen, sobald im VIP-Katalog");
        btn.title = isActive
          ? "Erinnerung aktiv — tippen zum Ausschalten"
          : "Benachrichtigen, sobald dieser Titel im VIP-Katalog verfügbar ist";
        const curSvg = btn.querySelector("svg");
        const nextSvg = createVipAlertBellSvgNodeClient(Boolean(isActive), 16);
        if (curSvg && curSvg.parentNode) {
          curSvg.parentNode.replaceChild(nextSvg, curSvg);
        }
        const lbl = btn.querySelector(".act-btn-label");
        if (lbl) lbl.textContent = isActive ? "Erinnerung aktiv" : "Benachrichtigen";
      }

      async function toggleVipWatchAlertClient(type, id, metaTitle, metaYear) {
        if (!canCurrentUserUseVipAlertsClient()) return;
        const mid = normalizeVipAlertMediaIdClient(type, id);
        if (!mid || _tpVipAlertBusyMap.has(mid)) return;
        _tpVipAlertBusyMap.add(mid);
        const prevMap = getVipWatchAlertsMapClient();
        const prevEntry = prevMap[mid] ? Object.assign({}, prevMap[mid]) : null;
        const map = Object.assign({}, prevMap);
        const currentlyActive = Boolean(prevEntry && prevEntry.status !== "notified" && prevEntry.status !== "dismissed");
        const nextActive = !currentlyActive;

        try {
          if (nextActive) {
            map[mid] = {
              mediaId: mid,
              typeCode: type === "s" ? "s" : "m",
              tmdbId: Number(id),
              title: String(metaTitle || state.activeDetails?.title || "Titel").trim().slice(0, 120),
              year: String(metaYear || state.activeDetails?.year || "").trim().slice(0, 8),
              status: "watching",
              createdAt: Date.now(),
              notifiedAt: 0
            };
            // Native Benachrichtigungs-Berechtigung direkt im Klick-Kontext anfragen (Android oder installierte PWA)
            try {
              if (window.TelePortNative && typeof window.TelePortNative.requestNotificationPermission === "function") {
                window.TelePortNative.requestNotificationPermission();
              } else if ("Notification" in window && Notification.permission === "default" && typeof Notification.requestPermission === "function") {
                Notification.requestPermission().catch(() => {});
              }
            } catch (_permErr) {}
          } else {
            delete map[mid];
          }

          saveVipWatchAlertsMapClient(map);
          updateDetailVipAlertBtnDomClient(nextActive, { loading: canUseVipWatchAlertsApiClient() });
          triggerTmaHapticClient("selection");

          let serverBotLinked = false;
          let serverAlreadyAvailable = false;
          let serverRejected = false;
          if (canUseVipWatchAlertsApiClient()) {
            try {
              const headers = buildVipWatchAlertsAuthHeadersClient();
              const hasTgInitData = Boolean(headers["X-Telegram-Init-Data"]);
              const resp = await fetch("/api/v1/alerts", {
                method: "POST",
                headers,
                body: JSON.stringify(
                  nextActive
                    ? {
                        action: "subscribe",
                        media_id: mid,
                        type_code: type === "s" ? "s" : "m",
                        tmdb_id: Number(id),
                        notify_app: true,
                        notify_bot: hasTgInitData
                      }
                    : { action: "unsubscribe", media_id: mid }
                )
              });
              if (resp.status === 401 || resp.status === 403) {
                serverRejected = true;
                if (prevEntry) map[mid] = prevEntry;
                else delete map[mid];
                saveVipWatchAlertsMapClient(map);
                updateDetailVipAlertBtnDomClient(currentlyActive, { loading: false });
              } else {
                const data = await resp.json().catch(() => null);
                if (data && data.ok) {
                  setVipAlertsEtagClient("");
                  serverBotLinked = Boolean(data.notify_bot);
                  serverAlreadyAvailable = Boolean(data.already_available);
                  if (serverAlreadyAvailable) {
                    delete map[mid];
                    saveVipWatchAlertsMapClient(map);
                    updateDetailVipAlertBtnDomClient(false, { loading: false });
                  }
                }
              }
            } catch (_apiErr) {}
          }

          if (!serverRejected && !serverAlreadyAvailable) {
            updateDetailVipAlertBtnDomClient(nextActive, { loading: false });
          }

          if (typeof showHudToast === "function" && !serverRejected) {
            if (serverAlreadyAvailable) {
              showHudToast("Dieser Titel ist bereits im VIP-Katalog verfügbar.");
            } else if (nextActive) {
              showHudToast(
                serverBotLinked
                  ? "Erinnerung aktiv — du wirst im Bot & in der App benachrichtigt."
                  : "Erinnerung aktiv — du wirst in der App benachrichtigt."
              );
            } else {
              showHudToast("VIP-Erinnerung deaktiviert.");
            }
          }
        } finally {
          _tpVipAlertBusyMap.delete(mid);
          const btnEl = document.getElementById("detailVipAlertBtn");
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.classList.remove("is-alert-loading");
          }
        }
      }

      async function ackVipWatchAlertClient(mediaIds) {
        const list = (Array.isArray(mediaIds) ? mediaIds : [mediaIds])
          .map(x => String(x || "").trim())
          .filter(Boolean);
        if (list.length === 0) return;
        const map = getVipWatchAlertsMapClient();
        for (const mid of list) {
          if (map[mid]) {
            map[mid].status = "notified";
            map[mid].notifiedAt = Date.now();
          }
        }
        saveVipWatchAlertsMapClient(map);
        const banner = document.getElementById("tpVipAvailableBanner");
        if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
        if (canUseVipWatchAlertsApiClient()) {
          try {
            await fetch("/api/v1/alerts/ack", {
              method: "POST",
              headers: buildVipWatchAlertsAuthHeadersClient(),
              body: JSON.stringify({ media_ids: list })
            });
            setVipAlertsEtagClient("");
          } catch (_ackErr) {}
        }
      }

      function dispatchOsVipAvailableNotificationClient(item) {
        if (!canCurrentUserUseVipAlertsClient()) return;
        if (!item || !item.mediaId) return;
        const titleTxt = item.title ? String(item.title) : (item.typeCode === "s" ? "Serie #" + item.tmdbId : "Film #" + item.tmdbId);
        const qualSuffix = item.quality ? (" (" + String(item.quality) + ")") : "";
        const bodyTxt = "„" + titleTxt + "“" + qualSuffix + " ist jetzt im VIP-Katalog verfügbar!";
        try {
          if (window.TelePortNative && typeof window.TelePortNative.showVipAvailableNotification === "function") {
            window.TelePortNative.showVipAvailableNotification(
              String(item.mediaId),
              item.typeCode === "s" ? "s" : "m",
              Number(item.tmdbId || 0),
              titleTxt,
              String(item.quality || "")
            );
            return;
          }
        } catch (_natErr) {}

        try {
          if (!("Notification" in window) || Notification.permission !== "granted") return;
          const notifOpts = {
            body: bodyTxt,
            tag: "tp_vip_" + item.mediaId,
            renotify: false,
            data: {
              mediaId: String(item.mediaId),
              typeCode: item.typeCode === "s" ? "s" : "m",
              tmdbId: Number(item.tmdbId || 0)
            }
          };
          if ("serviceWorker" in navigator && navigator.serviceWorker.ready) {
            navigator.serviceWorker.ready.then((reg) => {
              if (reg && typeof reg.showNotification === "function") {
                reg.showNotification("TelePort VIP verfügbar", notifOpts).catch(() => {});
              }
            }).catch(() => {});
          } else {
            const n = new Notification("TelePort VIP verfügbar", notifOpts);
            n.onclick = () => {
              try { window.focus(); } catch (_fErr) {}
              if (typeof window.__tpOpenMediaFromNativeNotification === "function") {
                window.__tpOpenMediaFromNativeNotification(item.typeCode, item.tmdbId);
              }
            };
          }
        } catch (_webNotifErr) {}
      }

      function removeVipAvailableBannerClient() {
        const existing = document.getElementById("tpVipAvailableBanner");
        if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      }

      function renderVipAvailableBannerClient(readyItems) {
        if (!canCurrentUserUseVipAlertsClient()) {
          removeVipAvailableBannerClient();
          return;
        }
        if (!Array.isArray(readyItems) || readyItems.length === 0) return;
        const first = readyItems[0];
        const allIds = readyItems.map(x => x.mediaId);
        removeVipAvailableBannerClient();

        const banner = document.createElement("div");
        banner.id = "tpVipAvailableBanner";
        banner.className = "tp-vip-alert-banner";
        banner.setAttribute("role", "status");
        banner.setAttribute("aria-live", "polite");

        const leadWrap = document.createElement("div");
        leadWrap.className = "tp-vip-alert-banner-lead";

        const icoWrap = document.createElement("span");
        icoWrap.className = "tp-vip-alert-banner-ico";
        icoWrap.setAttribute("aria-hidden", "true");
        icoWrap.appendChild(createVipAlertBellSvgNodeClient(true, 16));
        leadWrap.appendChild(icoWrap);

        const copyWrap = document.createElement("div");
        copyWrap.className = "tp-vip-alert-banner-copy";

        const titleRow = document.createElement("div");
        titleRow.className = "tp-vip-alert-banner-title";
        const firstTitle = String(first.title || ("Titel #" + first.tmdbId));
        const label = readyItems.length === 1
          ? ("Jetzt im VIP-Katalog verfügbar: „" + firstTitle + "“")
          : (readyItems.length + " vorgemerkte Titel jetzt im VIP-Katalog verfügbar (u. a. „" + firstTitle + "“)");
        const titleSpan = document.createElement("span");
        titleSpan.textContent = label;
        titleRow.appendChild(titleSpan);

        if (first.quality) {
          const qualBadge = document.createElement("span");
          qualBadge.className = "tp-vip-alert-banner-qual";
          qualBadge.textContent = String(first.quality).slice(0, 24);
          titleRow.appendChild(qualBadge);
        }
        copyWrap.appendChild(titleRow);
        leadWrap.appendChild(copyWrap);
        banner.appendChild(leadWrap);

        const actions = document.createElement("div");
        actions.className = "tp-vip-alert-banner-actions";

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "btn primary";
        openBtn.textContent = "Jetzt öffnen";
        openBtn.addEventListener("click", () => {
          ackVipWatchAlertClient(allIds);
          if (typeof openDetails === "function") {
            openDetails(first.typeCode, first.tmdbId);
          }
        });
        actions.appendChild(openBtn);

        const dismissBtn = document.createElement("button");
        dismissBtn.type = "button";
        dismissBtn.className = "btn";
        dismissBtn.textContent = "Verstanden";
        dismissBtn.addEventListener("click", () => {
          ackVipWatchAlertClient(allIds);
        });
        actions.appendChild(dismissBtn);

        banner.appendChild(actions);
        const host = document.getElementById("appRoot") || document.body;
        if (host) host.insertBefore(banner, host.firstChild);
      }
      window.renderVipAvailableBannerClient = renderVipAvailableBannerClient;

      async function checkVipWatchAlertsAgainstCatalogClient(opts) {
        if (!canCurrentUserUseVipAlertsClient()) {
          removeVipAvailableBannerClient();
          return;
        }
        const map = getVipWatchAlertsMapClient();
        const readyItems = [];
        const readyIds = new Set();

        // 1. 0-Request lokale Katalog-Prüfung (sofort nach Delta-Sync / App-Start)
        if (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function") {
          for (const [mid, item] of Object.entries(map)) {
            if (!item || item.status === "notified" || item.status === "dismissed") continue;
            const parsed = parseVipAlertMediaIdClient(mid);
            if (!parsed) continue;
            const catHit = window.TelePortCatalog.getCatalogItem(parsed.mediaId) ||
              (parsed.typeCode === "s" ? window.TelePortCatalog.getCatalogItem("s_" + parsed.tmdbId) : null);
            if (catHit) {
              const title = item.title || (catHit.meta && catHit.meta.title) || catHit.title || "";
              const quality = (Array.isArray(catHit.quality_badges) && catHit.quality_badges[0]) || "";
              readyIds.add(parsed.mediaId);
              readyItems.push({
                mediaId: parsed.mediaId,
                typeCode: parsed.typeCode,
                tmdbId: parsed.tmdbId,
                title,
                quality
              });
            }
          }
        }

        // 2. Lazy Server-Abgleich mit ETag/304 (max. 1x alle 5 Minuten, nur wenn explizit angefordert)
        const wantServer = Boolean(opts && opts.syncServer);
        const now = Date.now();
        if (wantServer && canUseVipWatchAlertsApiClient() && (now - _tpVipAlertsLastServerSyncAt > 5 * 60 * 1000)) {
          _tpVipAlertsLastServerSyncAt = now;
          try { sessionStorage.setItem(TP_VIP_WATCH_ALERTS_SYNC_AT_KEY, String(now)); } catch (_stErr) {}
          try {
            const headers = buildVipWatchAlertsAuthHeadersClient(
              _tpVipAlertsEtag ? { "If-None-Match": _tpVipAlertsEtag } : {}
            );
            const resp = await fetch("/api/v1/alerts", { method: "GET", headers });
            if (resp.status === 200) {
              const newEtag = resp.headers.get("ETag");
              if (newEtag) setVipAlertsEtagClient(newEtag);
              const data = await resp.json().catch(() => null);
              if (data && data.ok && Array.isArray(data.alerts)) {
                let mapChanged = false;
                for (const srv of data.alerts) {
                  const parsed = parseVipAlertMediaIdClient(srv.media_id);
                  if (!parsed) continue;
                  const existing = map[parsed.mediaId];
                  if (srv.status === "watching" && !existing) {
                    map[parsed.mediaId] = {
                      mediaId: parsed.mediaId,
                      typeCode: parsed.typeCode,
                      tmdbId: parsed.tmdbId,
                      title: "",
                      year: "",
                      status: "watching",
                      createdAt: Number(srv.created_at || now),
                      notifiedAt: 0
                    };
                    mapChanged = true;
                  } else if (srv.status === "available" && srv.notify_app && Number(srv.app_acked_at || 0) === 0) {
                    if (!readyIds.has(parsed.mediaId)) {
                      const catHit = (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function")
                        ? window.TelePortCatalog.getCatalogItem(parsed.mediaId)
                        : null;
                      const title = (existing && existing.title) || (catHit && catHit.meta && catHit.meta.title) || (catHit && catHit.title) || "";
                      const quality = (catHit && Array.isArray(catHit.quality_badges) && catHit.quality_badges[0]) || "";
                      readyIds.add(parsed.mediaId);
                      readyItems.push({
                        mediaId: parsed.mediaId,
                        typeCode: parsed.typeCode,
                        tmdbId: parsed.tmdbId,
                        title,
                        quality
                      });
                    }
                  }
                }
                if (mapChanged) saveVipWatchAlertsMapClient(map);
              }
            }
          } catch (_srvErr) {}
        }

        if (readyItems.length > 0) {
          renderVipAvailableBannerClient(readyItems);
          for (const it of readyItems.slice(0, 3)) {
            if (!map[it.mediaId] || !map[it.mediaId]._osNotified) {
              dispatchOsVipAvailableNotificationClient(it);
              if (map[it.mediaId]) map[it.mediaId]._osNotified = true;
            }
          }
          saveVipWatchAlertsMapClient(map);
        }
      }

      window.__tpOpenMediaFromNativeNotification = function(typeCode, tmdbId) {
        if (!canCurrentUserUseVipAlertsClient()) return false;
        const tc = typeCode === "s" || typeCode === "tv" ? "s" : (typeCode === "m" || typeCode === "movie" ? "m" : "");
        const numId = Number(tmdbId || 0);
        if (!tc || !Number.isInteger(numId) || numId <= 0) return false;
        const mid = normalizeVipAlertMediaIdClient(tc, numId);
        if (mid) ackVipWatchAlertClient([mid]);
        if (typeof openDetails === "function") {
          openDetails(tc, numId);
          return true;
        }
        return false;
      };

      setTimeout(() => {
        try {
          if (!canCurrentUserUseVipAlertsClient()) {
            removeVipAvailableBannerClient();
            syncWatchedVipAlertsToNativeAndroidClient({});
            return;
          }
          syncWatchedVipAlertsToNativeAndroidClient(getVipWatchAlertsMapClient());
          if (document.visibilityState !== "hidden") {
            checkVipWatchAlertsAgainstCatalogClient({ syncServer: true }).catch(() => {});
          }
        } catch (_bootAlertErr) {}
      }, 4500);


