      async function autoLoadSimilarInDetailClient(type, id) {
        const wrap = document.getElementById("detailSimilarSectionWrap");
        const track = document.getElementById("detailSimilarTrackEl");
        if (!track) return;
        const onlyVipFlag = state.settings?.onlyVipStreams ? "1" : "0";
        const buildLocalV1SimilarItemsClient = () => {
          if (typeof window === "undefined" || !window.TelePortCatalog) return [];
          const getAllFn = typeof window.TelePortCatalog.getAllCatalogItems === "function"
            ? window.TelePortCatalog.getAllCatalogItems.bind(window.TelePortCatalog)
            : (typeof window.TelePortCatalog.getAllLocalCatalogItems === "function"
                ? window.TelePortCatalog.getAllLocalCatalogItems.bind(window.TelePortCatalog)
                : null);
          if (!getAllFn) return [];
          const allRaw = getAllFn() || [];
          if (!Array.isArray(allRaw) || allRaw.length === 0) return [];
          const targetType = type === "s" ? "tv" : "movie";
          const curIdNum = Number(id || 0);
          const curHit = typeof lookupTelePortV1CatalogEntryClient === "function"
            ? lookupTelePortV1CatalogEntryClient(type, curIdNum)
            : null;
          const curMeta = (curHit && curHit.entry && curHit.entry.meta) ? curHit.entry.meta : {};
          const curGenreIds = new Set(Array.isArray(curMeta.genre_ids) ? curMeta.genre_ids.map(Number).filter(Number.isFinite) : []);
          const curGenreNames = new Set(
            (Array.isArray(curMeta.genres) ? curMeta.genres : String(curMeta.genres || state.activeDetails?.genres || "").split(","))
              .map(s => String(s || "").trim().toLowerCase())
              .filter(s => s && s !== "keine angabe")
          );
          const scored = [];
          for (const ent of allRaw) {
            if (!ent || !ent.tmdb_id || Number(ent.tmdb_id) === curIdNum) continue;
            const entType = (ent.media_type === "tv" || String(ent.media_id || "").startsWith("tv_") || String(ent.media_id || "").startsWith("s_")) ? "tv" : "movie";
            if (entType !== targetType) continue;
            const m = (ent.meta && typeof ent.meta === "object") ? ent.meta : {};
            let overlap = 0;
            if (curGenreIds.size > 0 && Array.isArray(m.genre_ids)) {
              for (const gid of m.genre_ids) {
                if (curGenreIds.has(Number(gid))) overlap += 2;
              }
            }
            if (overlap === 0 && curGenreNames.size > 0) {
              const gList = Array.isArray(m.genres) ? m.genres : String(m.genres || "").split(",");
              for (const gn of gList) {
                if (curGenreNames.has(String(gn || "").trim().toLowerCase())) overlap += 2;
              }
            }
            if (curGenreIds.size > 0 || curGenreNames.size > 0) {
              if (overlap === 0) continue;
            }
            scored.push({ ent, score: overlap * 10 + (Number(m.vote_average) || 0) });
          }
          scored.sort((a, b) => b.score - a.score);
          return scored.slice(0, 16).map(x => convertTelePortV1CatalogEntryToUiItemClient(x.ent, 1)).filter(Boolean);
        };
        try {
          const targetNormType = type === "s" ? "s" : "m";
          const isSameActiveDetail = () => {
            const ad = state.activeDetails;
            if (!ad || !track.isConnected || String(ad.id) !== String(id)) return false;
            const adType = (ad.typeCode === "s" || ad.media_type === "tv" || ad.type === "s") ? "s" : "m";
            return adType === targetNormType;
          };
          let items = [];
          const isZeroWorkerSimilar = Boolean(
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
            window._tpLastWorkerOffline
          );
          const hasLocalTmdbSimilar = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
          const useDirectLocalSimilar = Boolean(
            hasLocalTmdbSimilar &&
            typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
            shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true })
          );
          const enrichAndFilterSimilarItemsClient = (rawList) => {
            let list = (Array.isArray(rawList) ? rawList : []).map(it => {
              if (!it || !it.id) return null;
              const tc = (it.media_type === "tv" || it.media_type === "s" || it.type === "s" || it.typeCode === "s") ? "s" : targetNormType;
              return typeof enrichUiItemWithTelePortV1BadgeClient === "function"
                ? enrichUiItemWithTelePortV1BadgeClient(it, tc)
                : it;
            }).filter(Boolean);
            if (state.settings?.onlyVipStreams) {
              list = list.filter(it => Boolean(it.vipQuality || it.hasVipStreams || it.hasVipStream));
            }
            return list;
          };
          if (isZeroWorkerSimilar || useDirectLocalSimilar || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode) {
            if (hasLocalTmdbSimilar && typeof fetchLocalTmdbSimilarFallbackClient === "function") {
              try {
                const localSim = await fetchLocalTmdbSimilarFallbackClient(type, id);
                if (!isSameActiveDetail()) return;
                if (localSim && Array.isArray(localSim.items) && localSim.items.length > 0) {
                  items = enrichAndFilterSimilarItemsClient(localSim.items);
                }
              } catch (_localSimErr) {}
            }
            if (items.length === 0) {
              items = buildLocalV1SimilarItemsClient();
            }
          } else if (state.settings?.onlyVipStreams) {
            const localVipSim = buildLocalV1SimilarItemsClient();
            if (localVipSim.length >= 4) {
              items = localVipSim;
            }
          }
          if (items.length === 0 && !(isZeroWorkerSimilar || useDirectLocalSimilar || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode)) {
            try {
              const r = typeof fetchSimilarDedupClient === "function"
                ? await fetchSimilarDedupClient(type, id, onlyVipFlag)
                : await apiFetchJson(
                    API_BASE + "/similar?type=" + encodeURIComponent(type) +
                    "&id=" + encodeURIComponent(id) +
                    "&onlyVip=" + onlyVipFlag
                  );
              if (!isSameActiveDetail()) return;
              items = enrichAndFilterSimilarItemsClient(r?.items);
            } catch (_srvSimErr) {
              if (!isSameActiveDetail()) return;
              if (hasLocalTmdbSimilar && typeof fetchLocalTmdbSimilarFallbackClient === "function") {
                try {
                  const localSim = await fetchLocalTmdbSimilarFallbackClient(type, id);
                  if (!isSameActiveDetail()) return;
                  if (localSim && Array.isArray(localSim.items) && localSim.items.length > 0) {
                    items = enrichAndFilterSimilarItemsClient(localSim.items);
                  }
                } catch (_localSimCatchErr) {}
              }
            }
            if (items.length === 0) {
              items = buildLocalV1SimilarItemsClient();
            }
          }
          if (!isSameActiveDetail()) return;
          if (typeof window.filterMediaListSafeClient === "function") {
            items = window.filterMediaListSafeClient(items, targetNormType);
          }
          if (items.length === 0) {
            if (wrap) wrap.style.display = "none";
            return;
          }
          if (wrap) wrap.style.display = "flex";
          const isLiteSim = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
          const isCompactSim = isLiteSim || !!(document.body && document.body.dataset && document.body.dataset.device === "tv") || (window.innerWidth || 1024) <= 640;
          const simPosterSize = isCompactSim ? "w185" : "w342";
          const simLimit = isLiteSim ? 10 : 16;
          tpMountSafeTemplateClient(track, items.slice(0, simLimit).map(it => {
            const tc = (it.media_type === "tv" || it.media_type === "s" || it.type === "s" || it.typeCode === "s")
              ? "s"
              : ((it.media_type === "movie" || it.media_type === "m" || it.type === "m" || it.typeCode === "m") ? "m" : type);
            const itemTitle = String(it.title || it.name || "Titel").trim();
            const yearStr = String(it.release_date || it.first_air_date || "").slice(0, 4);
            const fbSvg = buildPosterFallbackSvg(itemTitle, tc === "s", yearStr);
            const resolvedSim = resolveTmdbImageUrl(typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(it) : (it.poster_path || it.poster || it.poster_url || it.external_poster_url || ""), simPosterSize);
            const simPoster = resolvedSim || fbSvg;
            const voteStr = it.vote_average ? Number(it.vote_average).toFixed(1) : "";
            const typeWord = tc === "s" ? "Serie" : "Film";
            const subParts = [voteStr, yearStr, typeWord].filter(Boolean).join(" · ");
            return '<div class="detail-sim-card" role="button" tabindex="0" data-card-title="' + esc(itemTitle) + '" onclick="saveLastClosedDetailItemClient();openDetails(\\'' + tc + '\\',' + Number(it.id) + ')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();saveLastClosedDetailItemClient();openDetails(\\'' + tc + '\\',' + Number(it.id) + ');}">' +
              '<img class="detail-sim-poster lazy-cover-img is-loaded" src="' + esc(simPoster) + '" width="150" height="225" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="healBrokenCoverImageClient(this,\\'error\\')" data-cover-key="' + esc(tc + "_" + Number(it.id)) + '" data-cover-type="' + tc + '" data-cover-id="' + Number(it.id) + '" data-cover-title="' + esc(itemTitle) + '" data-cover-year="' + esc(yearStr) + '"' + (!resolvedSim ? ' data-cover-missing="1"' : '') + ' alt="' + esc(itemTitle) + '" draggable="false" oncontextmenu="return false;" />' +
              '<div class="detail-sim-overlay">' +
                '<div class="detail-sim-title">' + esc(itemTitle) + '</div>' +
                '<div class="detail-sim-sub">' + esc(subParts) + '</div>' +
              '</div>' +
            '</div>';
          }).join(""));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          unlockCatalogCoversLoadingClient(false);
          observeLazyCoversInContainerClient(track);
          syncDetailCarouselSideButtonsClient(track);
          setTimeout(() => { if (track.isConnected) syncDetailCarouselSideButtonsClient(track); }, 120);
        } catch (_err) {
          if (wrap && wrap.isConnected) wrap.style.display = "none";
        }
      }

      async function autoLoadCollectionInDetailClient(colId, currentMovieId) {
        const wrap = document.getElementById("detailCollectionSectionWrap");
        const track = document.getElementById("detailCollectionTrackEl");
        if (!track || !colId) return;
        const isZeroWorkerCol = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        const hasLocalTmdbCol = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        const useDirectLocalCol = Boolean(
          hasLocalTmdbCol &&
          typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
          shouldUseDirectLocalTmdbFastPathClient()
        );
        if (!hasLocalTmdbCol && (isZeroWorkerCol || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode)) {
          if (wrap) wrap.style.display = "none";
          return;
        }
        try {
          let r = null;
          const preferLocalCol = Boolean(
            (isZeroWorkerCol || useDirectLocalCol || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode) &&
            hasLocalTmdbCol &&
            typeof fetchLocalTmdbCollectionFallbackClient === "function"
          );
          if (preferLocalCol) {
            r = await fetchLocalTmdbCollectionFallbackClient(colId);
          } else {
            try {
              r = await fetchCollectionDetailCanonicalClient(colId);
            } catch (_srvColErr) {
              if (hasLocalTmdbCol && typeof fetchLocalTmdbCollectionFallbackClient === "function") {
                r = await fetchLocalTmdbCollectionFallbackClient(colId);
              }
            }
          }
          if (!track.isConnected || !state.activeDetails || !state.activeDetails.collection || String(state.activeDetails.collection.id) !== String(colId) || String(state.activeDetails.id) !== String(currentMovieId)) return;
          const rawColItems = Array.isArray(r?.items) ? r.items : [];
          const items = typeof window.filterMediaListSafeClient === "function"
            ? window.filterMediaListSafeClient(rawColItems, "m")
            : rawColItems;
          if (items.length <= 1) {
            if (wrap) wrap.style.display = "none";
            return;
          }
          if (wrap) wrap.style.display = "flex";
          const isLiteCol = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
          const isCompactCol = isLiteCol || !!(document.body && document.body.dataset && document.body.dataset.device === "tv") || (window.innerWidth || 1024) <= 640;
          const colPosterSize = isCompactCol ? "w185" : "w342";
          tpMountSafeTemplateClient(track, items.map(it => {
            const tc = (it.media_type === "tv" || it.media_type === "s" || it.type === "s" || it.typeCode === "s") ? "s" : "m";
            const itemTitle = String(it.title || it.name || "Titel").trim();
            const isCurPart = String(it.id) === String(currentMovieId);
            const yearStr = String(it.release_date || it.first_air_date || "").slice(0, 4);
            const fbSvg = buildPosterFallbackSvg(itemTitle, tc === "s", yearStr);
            const resolvedCol = resolveTmdbImageUrl(typeof pickTmdbPosterRawClient === "function" ? pickTmdbPosterRawClient(it) : (it.poster_path || it.poster || it.poster_url || it.external_poster_url || ""), colPosterSize);
            const colPoster = resolvedCol || fbSvg;
            const voteStr = it.vote_average ? ("★ " + Number(it.vote_average).toFixed(1)) : "";
            const subParts = [yearStr, voteStr].filter(Boolean).join(" · ");
            const colCardActionJs = isCurPart
              ? 'scrollDetailModalToHeroStageTopClient()'
              : ('saveLastClosedDetailItemClient();openDetails(\\'' + tc + '\\',' + Number(it.id) + ')');
            return '<div class="detail-sim-card' + (isCurPart ? ' is-current-part' : '') + '" role="button" tabindex="0" data-card-title="' + esc(itemTitle) + '" onclick="' + colCardActionJs + '" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();' + colCardActionJs + ';}">' +
              (isCurPart ? '<span class="detail-sim-current-badge">Aktuell</span>' : '') +
              '<img class="detail-sim-poster lazy-cover-img is-loaded" src="' + esc(colPoster) + '" width="150" height="225" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="healBrokenCoverImageClient(this,\\'error\\')" data-cover-key="' + esc(tc + "_" + Number(it.id)) + '" data-cover-type="' + tc + '" data-cover-id="' + Number(it.id) + '" data-cover-title="' + esc(itemTitle) + '" data-cover-year="' + esc(yearStr) + '"' + (!resolvedCol ? ' data-cover-missing="1"' : '') + ' alt="' + esc(itemTitle) + '" draggable="false" oncontextmenu="return false;" />' +
              '<div class="detail-sim-overlay">' +
                '<div class="detail-sim-title">' + esc(itemTitle) + '</div>' +
                '<div class="detail-sim-sub">' + esc(subParts) + '</div>' +
              '</div>' +
            '</div>';
          }).join(""));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          unlockCatalogCoversLoadingClient(false);
          observeLazyCoversInContainerClient(track);
          syncDetailCarouselSideButtonsClient(track);
          setTimeout(() => { if (track.isConnected) syncDetailCarouselSideButtonsClient(track); }, 120);
        } catch (_err) {
          if (wrap && wrap.isConnected) wrap.style.display = "none";
        }
      }

      async function loadSimilarInTma(type, id) {
        return autoLoadSimilarInDetailClient(type, id);
      }

      function saveLastClosedDetailItemClient() {
        const d = state.activeDetails;
        if (!d || !d.id) return;
        state.lastClosedDetailItem = {
          typeCode: d.typeCode || state.type || "m",
          id: d.id,
          title: d.title || d.name || "Titel",
          poster_path: d.poster_path || d.external_poster_url || ""
        };
      }

      function reopenLastClosedDetailItemClient() {
        const last = state.lastClosedDetailItem;
        if (!last || !last.id) return;
        openDetails(last.typeCode || "m", last.id, false, last.title || "", last.poster_path || "");
      }

      function dismissLastClosedDetailItemClient(ev) {
        if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
        state.lastClosedDetailItem = null;
        const fm = document.getElementById("floatingFilterMount");
        const focusWasInFm = Boolean(fm && typeof currentSpatialEl !== "undefined" && currentSpatialEl && fm.contains(currentSpatialEl));
        if (fm) tpMountSafeTemplateClient(fm, buildFloatingFilterBarHtml());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (focusWasInFm) {
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            const nextEl = (fm && fm.querySelector("button:not(:disabled), [tabindex='0']")) || document.getElementById("searchInput");
            if (nextEl) {
              jumpSpatialFocus(nextEl, false);
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          } else {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        }
      }

      // Wischgesten (Swipe Touch + Maus + Trackpad) und Pfeil-Wechsel (◀ / ▶) zum nächsten/vorherigen Titel basierend auf der Herkunftsliste (#10)
      function getActiveDetailNavigationPoolClient() {
        if (state.currentView === "wishlist" && Array.isArray(state.cachedWishlistItems) && state.cachedWishlistItems.length > 1) {
          return state.cachedWishlistItems;
        }
        if (Array.isArray(state.items) && state.items.length > 1) {
          return state.items;
        }
        return [];
      }

      function resolveAdjacentCandidateTypeCodeClient(cand) {
        if (!cand) return state.type;
        const raw = String(cand.typeCode || cand.media_type || cand.type || "").toLowerCase();
        if (raw === "tv" || raw === "s" || raw === "series") return "s";
        if (raw === "movie" || raw === "m") return "m";
        return state.type;
      }

      function getAdjacentDetailItem(step) {
        const pool = getActiveDetailNavigationPoolClient();
        if (!state.activeDetails || pool.length <= 1) return null;
        const curId = String(state.activeDetails.id);
        const curType = resolveAdjacentCandidateTypeCodeClient(state.activeDetails);
        let idx = pool.findIndex(x => x && String(x.id || x.tmdb_id) === curId && resolveAdjacentCandidateTypeCodeClient(x) === curType);
        if (idx === -1) {
          idx = pool.findIndex(x => x && String(x.id || x.tmdb_id) === curId && !x.typeCode && !x.media_type && !x.type);
        }
        if (idx === -1) return null;
        const nextIdx = (idx + step + pool.length) % pool.length;
        const cand = pool[nextIdx];
        const candId = cand && (cand.id || cand.tmdb_id);
        if (!cand || !candId) return null;
        const tc = resolveAdjacentCandidateTypeCodeClient(cand);
        return {
          typeCode: tc,
          id: candId,
          title: cand.title || cand.name || "",
          poster_path: cand.poster_path || cand.poster || "",
          index: nextIdx,
          total: pool.length
        };
      }

      let isDetailAdjacentTransitionBusy = false;
      function navigateDetailModalAdjacent(step) {
        if (isDetailAdjacentTransitionBusy) return;
        const adj = getAdjacentDetailItem(step);
        if (!adj) return;
        const originId = state.activeDetails ? String(state.activeDetails.id || "") : "";
        const originType = state.activeDetails ? resolveAdjacentCandidateTypeCodeClient(state.activeDetails) : "";
        triggerTmaHapticClient("selection");
        const isTvInstantAdj = Boolean(typeof window.isCurrentDeviceTvModeClient === "function" && window.isCurrentDeviceTvModeClient());
        if (isTvInstantAdj) {
          openDetails(adj.typeCode, adj.id, false, adj.title, adj.poster_path);
          return;
        }
        const stageEl = document.getElementById("detailHeroStageEl");
        const bodyEl = document.querySelector("#modalRoot .detail-content-body");
        if (stageEl) {
          isDetailAdjacentTransitionBusy = true;
          const slideDir = step > 0 ? "-18px" : "18px";
          stageEl.style.setProperty("--adj-slide-dir", slideDir);
          stageEl.classList.add("detail-stage-transitioning");
          if (bodyEl) {
            bodyEl.style.setProperty("--adj-slide-dir", slideDir);
            bodyEl.classList.add("detail-stage-transitioning");
          }
          setTimeout(() => {
            isDetailAdjacentTransitionBusy = false;
            if (!state.activeDetails || !document.querySelector("#modalRoot .modal-backdrop")) return;
            if (originId && (String(state.activeDetails.id || "") !== originId || resolveAdjacentCandidateTypeCodeClient(state.activeDetails) !== originType)) return;
            openDetails(adj.typeCode, adj.id, false, adj.title, adj.poster_path);
          }, 145);
          return;
        }
        openDetails(adj.typeCode, adj.id, false, adj.title, adj.poster_path);
      }

      let lastModalHorizontalWheelAt = 0;
      function onModalWheelHorizontalClient(ev) {
        if (!ev || !isDetailCurtainCouplingActiveClient()) return;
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
        const deltaMult = ev.deltaMode === 1 ? 24 : (ev.deltaMode === 2 ? 360 : 1);
        const rawDx = (Number(ev.deltaX) || 0) * deltaMult;
        const rawDy = (Number(ev.deltaY) || 0) * deltaMult;
        const dx = Math.abs(rawDx) > 0.5 ? rawDx : (ev.shiftKey ? rawDy : 0);
        const dy = ev.shiftKey && Math.abs(rawDx) <= 0.5 ? 0 : rawDy;

        const inHorizTrack = Boolean(targetEl && typeof targetEl.closest === "function" && targetEl.closest(".detail-cast-track, .detail-similar-track, .season-toolbar-row"));
        if (!inHorizTrack && Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          if (now - lastModalHorizontalWheelAt < 450) return;
          lastModalHorizontalWheelAt = now;
          if (ev.cancelable) ev.preventDefault();
          navigateDetailModalAdjacent(dx > 0 ? 1 : -1);
          return;
        }

        const gapMs = now - detailLastWheelEventAt;
        detailLastWheelEventAt = now;
        const absDy = Math.abs(dy);

        if (now < detailSnapAnimatingUntil) {
          if (detailMomentumDrainActive && ((detailMomentumDrainDir > 0 && dy > 0) || (detailMomentumDrainDir < 0 && dy < 0)) && absDy > 0) {
            detailMomentumDrainMinAbsDy = detailMomentumDrainMinAbsDy > 0
              ? Math.min(detailMomentumDrainMinAbsDy, absDy)
              : absDy;
          }
          if (ev.cancelable) ev.preventDefault();
          return;
        }
        if (detailMomentumDrainActive) {
          const sameDir = (detailMomentumDrainDir > 0 && dy > 0) || (detailMomentumDrainDir < 0 && dy < 0);
          const drainElapsed = now - detailMomentumDrainStartedAt;
          const isDeliberateNewBurst =
            drainElapsed > 360 &&
            detailMomentumDrainMinAbsDy > 0 &&
            absDy > Math.max(24, detailMomentumDrainMinAbsDy * 2.2);
          if (sameDir && gapMs < 230 && drainElapsed < 1600 && !isDeliberateNewBurst) {
            if (absDy > 0) {
              detailMomentumDrainMinAbsDy = detailMomentumDrainMinAbsDy > 0
                ? Math.min(detailMomentumDrainMinAbsDy, absDy)
                : absDy;
            }
            if (ev.cancelable) ev.preventDefault();
            return;
          }
          detailMomentumDrainActive = false;
          detailMomentumDrainDir = 0;
          detailMomentumDrainStartedAt = 0;
          detailMomentumDrainMinAbsDy = 0;
        }

        if (Math.abs(dy) < 1) return;

        const DOWN_THRESHOLD = 105;
        const UP_THRESHOLD = 105;

        // Zone 0 (Übersicht offen): Nach unten scrollen baut Gummiband auf & klappt Vorhang zu (1:1 wie Hero Slider)
        if (!detailCurtainCollapsed) {
          if (dy > 0) {
            if (ev.cancelable) ev.preventDefault();
            detailWheelUpAccum = 0;
            const velocityBoost = Math.abs(dy) > 55 ? 1.12 : 0.85;
            const step = Math.min(78, Math.max(12, Math.abs(dy) * velocityBoost));
            detailWheelDownAccum += step;

            if (detailWheelDecayTimer) clearTimeout(detailWheelDecayTimer);
            if (detailWheelDownAccum >= DOWN_THRESHOLD) {
              setDetailCurtainZoneClient(true);
              return;
            }
            const ratio = Math.min(1, detailWheelDownAccum / DOWN_THRESHOLD);
            const rubberOffset = -Math.round(Math.pow(ratio, 0.85) * 34);
            setDetailStageRubberBandOffsetClient(rubberOffset, ratio * 0.32);
            const hintBtn = document.getElementById("detailScrollDownHintBtn");
            if (hintBtn) {
              hintBtn.style.transform = "translate3d(0, " + Math.round(ratio * 10) + "px, 0) scale(" + (1 + ratio * 0.14).toFixed(2) + ")";
            }
            detailWheelDecayTimer = setTimeout(resetDetailCurtainResistancePreviewClient, 240);
          } else if (dy < 0 && ev.cancelable) {
            ev.preventDefault();
          }
          return;
        }

        // Zone 1 (Details/Cast bei scrollTop <= 6): Hochscrollen baut Gummiband auf & öffnet Übersicht wieder!
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const st = modalBackdrop ? (modalBackdrop.scrollTop || 0) : 0;
        if (detailCurtainCollapsed && st <= 6 && dy < 0) {
          if (ev.cancelable) ev.preventDefault();
          detailWheelDownAccum = 0;
          const velocityBoost = Math.abs(dy) > 55 ? 1.12 : 0.85;
          const step = Math.min(78, Math.max(12, Math.abs(dy) * velocityBoost));
          detailWheelUpAccum += step;

          if (detailWheelDecayTimer) clearTimeout(detailWheelDecayTimer);
          if (detailWheelUpAccum >= UP_THRESHOLD) {
            setDetailCurtainZoneClient(false);
            return;
          }
          const ratio = Math.min(1, detailWheelUpAccum / UP_THRESHOLD);
          const bodyRubber = Math.round(Math.pow(ratio, 0.85) * 32);
          setDetailBodyRubberBandOffsetClient(bodyRubber, true);
          detailWheelDecayTimer = setTimeout(resetDetailCurtainResistancePreviewClient, 240);
        }
      }

      let detailTouchActive = false;
      let detailTouchDraggingZone = "";
      let detailTouchStartX = 0;
      let detailTouchStartY = 0;
      let detailTouchLastY = 0;
      let detailTouchStartTime = 0;
      let detailTouchLastTime = 0;
      let detailTouchInstantVy = 0;

      window.addEventListener("wheel", (ev) => {
        if (window.__tpRandomPullActive) return;
        if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return;
        if (document.getElementById("customDialogRoot")?.firstElementChild) return;
        if (document.getElementById("personSpotlightOverlayRoot")?.firstElementChild) return;
        if (document.getElementById("lightboxRoot")?.firstElementChild) return;
        if (typeof getTopTpVaultOverlayClient === "function" && getTopTpVaultOverlayClient()) return;
        if (ev.target && typeof ev.target.closest === "function" && ev.target.closest("#subModalOverlayRoot, .submodal-backdrop, .tp-overlay-backdrop, #customDialogRoot, #personSpotlightOverlayRoot, #lightboxRoot")) return;
        if (!document.querySelector("#modalRoot .modal-backdrop")) return;
        if (typeof handleSideMenuWheelLockClient === "function" && handleSideMenuWheelLockClient(ev)) return;
        onModalWheelHorizontalClient(ev);
      }, { passive: false });

      window.addEventListener("touchstart", (ev) => {
        if (window.__tpRandomPullActive || (ev.target && typeof ev.target.closest === "function" && ev.target.closest("#topUnifiedBar"))) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          return;
        }
        if (!isDetailCurtainCouplingActiveClient()) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          return;
        }
        if (performance.now() < detailBounceLockUntil) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          return;
        }
        if (ev.target && typeof ev.target.closest === "function" && ev.target.closest(".expandable-desc-box.is-expanded")) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          return;
        }
        if (ev.touches && ev.touches[0]) {
          detailTouchActive = true;
          detailTouchDraggingZone = "";
          detailTouchStartX = ev.touches[0].clientX;
          detailTouchStartY = ev.touches[0].clientY;
          detailTouchLastY = ev.touches[0].clientY;
          detailTouchStartTime = performance.now();
          detailTouchLastTime = detailTouchStartTime;
          detailTouchInstantVy = 0;
        }
      }, { passive: true });

      window.addEventListener("touchmove", (ev) => {
        if (window.__tpRandomPullActive) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          resetDetailCurtainResistancePreviewClient();
          return;
        }
        const nowPerf = performance.now();
        const nowMsTouch = Date.now();
        if (
          (nowPerf < detailBounceLockUntil || nowMsTouch < detailSnapAnimatingUntil || (detailScrollZeroLockUntil > 0 && nowMsTouch < detailScrollZeroLockUntil)) &&
          isDetailCurtainCouplingActiveClient() &&
          ev.target && typeof ev.target.closest === "function" && ev.target.closest("#modalRoot .modal-backdrop")
        ) {
          if (ev.cancelable) ev.preventDefault();
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          resetDetailCurtainResistancePreviewClient();
          return;
        }
        if (!detailTouchActive || !ev.touches || !ev.touches[0]) return;
        if (!isDetailCurtainCouplingActiveClient()) {
          detailTouchActive = false;
          detailTouchDraggingZone = "";
          resetDetailCurtainResistancePreviewClient();
          return;
        }
        const curTouchY = ev.touches[0].clientY;
        const dx = ev.touches[0].clientX - detailTouchStartX;
        const dy = curTouchY - detailTouchStartY;
        const stepDt = Math.max(8, nowPerf - detailTouchLastTime);
        const totalDt = Math.max(12, nowPerf - detailTouchStartTime);
        const instVy = (curTouchY - detailTouchLastY) / stepDt;
        const avgVy = dy / totalDt;
        detailTouchInstantVy = Math.abs(instVy) > Math.abs(avgVy) ? instVy : avgVy;
        detailTouchLastY = curTouchY;
        detailTouchLastTime = nowPerf;

        // Zone 0 -> Zone 1 (Nach oben wischen auf der Übersicht)
        if (!detailCurtainCollapsed) {
          if ((dy < -4 || detailTouchDraggingZone === "down") && dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.1) {
            if (ev.cancelable) ev.preventDefault();
            if (Math.abs(dy) >= DETAIL_BOUNCE_LOCK_MIN_DIST && Math.abs(detailTouchInstantVy) >= DETAIL_BOUNCE_LOCK_VELOCITY && Math.abs(dy) > Math.abs(dx) * 1.15) {
              detailTouchActive = false;
              detailTouchDraggingZone = "";
              setDetailCurtainZoneClient(true, { bounceLock: true });
              return;
            }
            detailTouchDraggingZone = "down";
            const rubberPx = -Math.round(Math.min(38, Math.pow(Math.max(0, Math.abs(dy) - 4), 0.76) * 1.28));
            const ratio = Math.min(1, Math.abs(dy) / 110);
            setDetailStageRubberBandOffsetClient(rubberPx, ratio * 0.32);
          } else if (detailTouchDraggingZone === "down" && dy >= 0) {
            detailTouchDraggingZone = "";
            setDetailStageRubberBandOffsetClient(0, 0);
          }
          return;
        }

        // Zone 1 -> Zone 0 (Am oberen Rand scrollTop <= 6 nach unten ziehen)
        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const curSt = modalBackdrop ? (modalBackdrop.scrollTop || 0) : 0;
        if (detailCurtainCollapsed && (curSt <= 6 || detailTouchDraggingZone === "up") && dy > 4 && dy > Math.abs(dx) * 1.05) {
          if (ev.cancelable) ev.preventDefault();
          if (dy >= DETAIL_BOUNCE_LOCK_MIN_DIST && detailTouchInstantVy >= DETAIL_BOUNCE_LOCK_VELOCITY && dy > Math.abs(dx) * 1.15) {
            detailTouchActive = false;
            detailTouchDraggingZone = "";
            setDetailBodyRubberBandOffsetClient(0, false);
            setDetailCurtainZoneClient(false, { bounceLock: true });
            return;
          }
          detailTouchDraggingZone = "up";
          const rubberPx = Math.round(Math.min(38, Math.pow(Math.max(0, dy - 4), 0.76) * 1.28));
          setDetailBodyRubberBandOffsetClient(rubberPx, true);
        } else if (detailTouchDraggingZone === "up" && dy <= 0) {
          detailTouchDraggingZone = "";
          setDetailBodyRubberBandOffsetClient(0, false);
        }
      }, { passive: false });

      window.addEventListener("touchend", (ev) => {
        const wasDraggingZone = detailTouchDraggingZone;
        const wasActive = detailTouchActive;
        detailTouchActive = false;
        detailTouchDraggingZone = "";
        setDetailStageRubberBandOffsetClient(0, 0);
        setDetailBodyRubberBandOffsetClient(0, false);

        if (window.__tpRandomPullActive || (window.__tpRandomPullJustEndedAt && (Date.now() - window.__tpRandomPullJustEndedAt) < 320)) return;
        if (!wasActive || performance.now() < detailBounceLockUntil) return;
        if (!isDetailCurtainCouplingActiveClient() || Date.now() < detailSnapAnimatingUntil) return;

        const dyTouch = (ev.changedTouches && ev.changedTouches[0]) ? (ev.changedTouches[0].clientY - detailTouchStartY) : 0;
        const dxTouch = (ev.changedTouches && ev.changedTouches[0]) ? (ev.changedTouches[0].clientX - detailTouchStartX) : 0;
        const dtTouch = Math.max(16, performance.now() - (detailTouchStartTime || performance.now()));
        const avgVyTouch = dyTouch / dtTouch;
        const vyTouch = Math.abs(detailTouchInstantVy) > Math.abs(avgVyTouch) ? detailTouchInstantVy : avgVyTouch;

        if (!detailCurtainCollapsed && (wasDraggingZone === "down" || dyTouch < -24)) {
          if (Math.abs(dyTouch) >= DETAIL_BOUNCE_LOCK_MIN_DIST && Math.abs(vyTouch) >= DETAIL_BOUNCE_LOCK_VELOCITY && Math.abs(dyTouch) > Math.abs(dxTouch) * 1.15) {
            setDetailCurtainZoneClient(true, { bounceLock: true });
            return;
          }
          if ((dyTouch <= -52 || (dyTouch <= -34 && vyTouch <= -0.42)) && Math.abs(dyTouch) > Math.abs(dxTouch) * 1.12) {
            setDetailCurtainZoneClient(true);
          }
          return;
        }

        const modalBackdrop = document.querySelector("#modalRoot .modal-backdrop");
        const curSt = modalBackdrop ? (modalBackdrop.scrollTop || 0) : 0;
        if (detailCurtainCollapsed && (curSt <= 8 || wasDraggingZone === "up")) {
          if (dyTouch >= DETAIL_BOUNCE_LOCK_MIN_DIST && vyTouch >= DETAIL_BOUNCE_LOCK_VELOCITY && dyTouch > Math.abs(dxTouch) * 1.15) {
            setDetailCurtainZoneClient(false, { bounceLock: true });
            return;
          }
          if ((dyTouch >= 56 || (dyTouch >= 36 && vyTouch >= 0.45)) && dyTouch > Math.abs(dxTouch) * 1.12) {
            setDetailCurtainZoneClient(false);
          }
        }
      }, { passive: true });

      window.addEventListener("touchcancel", () => {
        detailTouchActive = false;
        detailTouchDraggingZone = "";
        setDetailStageRubberBandOffsetClient(0, 0);
        setDetailBodyRubberBandOffsetClient(0, false);
      }, { passive: true });

      let modalTouchStartY = 0;
      let modalTouchStartTime = 0;
      let modalLastTouchTapAt = 0;
      let modalPointerStartX = 0;
      let modalPointerStartY = 0;

      function isInteractiveDetailHeroControl(target) {
        if (!target || typeof target.closest !== "function") return false;
        return Boolean(
          target.closest(
            "button, a, select, input, .detail-foreground-stage-catcher, .detail-cinema-player-dock, .cinema-top-hud, .cinema-pause-bottom-curtain, .detail-kicker-link, .return-last-detail-chip, .expandable-desc-box, .hero-scroll-down-hint, .detail-cast-track, .detail-similar-track, #modalPosterPickerBox, #modalRemapMediaBox, #modalMoreActionsBox, #detailDeliveryPopoverEl, #modalDeliveryTargetMount"
          )
        );
      }

      function tryToggleTrailerForegroundOnStageTapClient(ev) {
        const stageEl = document.getElementById("detailHeroStageEl");
        if (!stageEl) return false;
        if (stageEl.classList.contains("is-trailer-foreground-mode")) {
          exitDetailForegroundTrailerModeClient(ev);
          return true;
        }
        // Einheitliches Schließen per Klick außerhalb: Ist ein Bühnen-Untermenü (Mehr, Versandziel, Poster, Remap) offen, schließt ein Tap auf die freie Fläche erst das Menü statt direkt den Vollbild-Trailer zu starten!
        const hasOpenStageSubPanel = Boolean(
          (document.getElementById("modalMoreActionsBox") && document.getElementById("modalMoreActionsBox").style.display !== "none") ||
          (document.getElementById("modalPosterPickerBox") && document.getElementById("modalPosterPickerBox").style.display !== "none") ||
          (document.getElementById("modalRemapMediaBox") && document.getElementById("modalRemapMediaBox").style.display !== "none") ||
          (typeof modalDeliveryConfigExpanded !== "undefined" && modalDeliveryConfigExpanded)
        );
        if (hasOpenStageSubPanel && typeof closeOpenDetailSubPanelClient === "function" && closeOpenDetailSubPanelClient()) {
          return true;
        }
        // Jeder Tipp/Klick auf das freie Szenenbild (Backdrop-Foto) oder den Hintergrund-Trailer blendet alle Details aus & holt den Trailer in den Vordergrund!
        enterDetailForegroundTrailerModeClient(ev, true);
        return true;
      }

      function onModalHeroTouchStart(ev) {
        if (isInteractiveDetailHeroControl(ev.target)) {
          modalTouchStartX = 0;
          modalTouchStartY = 0;
          modalTouchStartTime = 0;
          return;
        }
        if (ev.touches && ev.touches[0]) {
          modalTouchStartX = ev.touches[0].clientX;
          modalTouchStartY = ev.touches[0].clientY;
          modalTouchStartTime = Date.now();
        }
      }

      function onModalHeroTouchEnd(ev) {
        if (window.__tpRandomPullActive || (window.__tpRandomPullJustEndedAt && (Date.now() - window.__tpRandomPullJustEndedAt) < 320)) {
          modalTouchStartX = 0;
          modalTouchStartY = 0;
          modalTouchStartTime = 0;
          return;
        }
        if (!modalTouchStartX || !ev.changedTouches || !ev.changedTouches[0]) return;
        const dx = ev.changedTouches[0].clientX - modalTouchStartX;
        const dy = ev.changedTouches[0].clientY - (modalTouchStartY || ev.changedTouches[0].clientY);
        const dt = Date.now() - (modalTouchStartTime || Date.now());
        modalTouchStartX = 0;
        modalTouchStartY = 0;
        modalTouchStartTime = 0;
        const isFgTrailerTouchNow = Boolean(document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode"));
        if (!isFgTrailerTouchNow && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          navigateDetailModalAdjacent(dx < 0 ? 1 : -1);
          return;
        }
        // Kurzes Antippen (<14px Bewegung auf Tablet/Smartphone) auf das Szenenbild oder Video -> Alle Details ausblenden & Trailer in den Vordergrund!
        if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 450 && !isInteractiveDetailHeroControl(ev.target)) {
          modalLastTouchTapAt = Date.now();
          tryToggleTrailerForegroundOnStageTapClient(ev);
        }
      }

      function onModalHeroMouseDown(ev) {
        if (ev.button !== 0 || isInteractiveDetailHeroControl(ev.target)) {
          modalPointerStartX = 0;
          modalPointerStartY = 0;
          return;
        }
        if (ev.cancelable) ev.preventDefault();
        try { window.getSelection()?.removeAllRanges(); } catch (_e) {}
        modalPointerStartX = ev.clientX;
        modalPointerStartY = ev.clientY;
      }

      function onModalHeroMouseUp(ev) {
        if (!modalPointerStartX) return;
        const dx = ev.clientX - modalPointerStartX;
        const dy = ev.clientY - (modalPointerStartY || ev.clientY);
        modalPointerStartX = 0;
        modalPointerStartY = 0;
        if (Date.now() - modalLastTouchTapAt < 450) return;
        const isFgTrailerMouseNow = Boolean(document.getElementById("detailHeroStageEl")?.classList.contains("is-trailer-foreground-mode"));
        if (!isFgTrailerMouseNow && Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          navigateDetailModalAdjacent(dx < 0 ? 1 : -1);
          return;
        }
        // Klick (<10px Bewegung) auf das Szenenbild oder Video -> Alle Details ausblenden & Trailer in den Vordergrund!
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && !isInteractiveDetailHeroControl(ev.target)) {
          tryToggleTrailerForegroundOnStageTapClient(ev);
        }
      }

      function getDetailBackButtonLabelClient(typeCode) {
        if (state.isSearchMode) return "← Zurück";
        if (state.currentView === "wishlist") return "← Merkliste";
        if (state.currentCollectionId) return "← Filmreihe";
        if (state.currentUniverseId) return "← Universum";
        if (state.currentPersonId) return "← " + (state.currentPersonName || "Person");
        if (state.currentCompanyId) return "← " + (state.currentCompanyName || "Studio");
        return "← Zurück";
      }

      function lookupTelePortV1CatalogEntryClient(type, id) {
        if (typeof window === "undefined" || !window.TelePortCatalog) return null;
        const cleanId = Number(id || 0);
        if (!cleanId) return null;
        const isSeries = type === "s" || type === "tv";
        const canonicalMediaId = (isSeries ? "tv_" : "m_") + cleanId;
        const getFn =
          typeof window.TelePortCatalog.getCatalogItem === "function"
            ? window.TelePortCatalog.getCatalogItem.bind(window.TelePortCatalog)
            : typeof window.TelePortCatalog.getLocalCatalogEntry === "function"
              ? window.TelePortCatalog.getLocalCatalogEntry.bind(window.TelePortCatalog)
              : null;
        if (!getFn) return null;
        let entry = getFn(canonicalMediaId);
        if (!entry && isSeries) {
          entry = getFn("s_" + cleanId);
        }
        if (!entry && typeof window.TelePortCatalog.getLocalCatalogEntryByTmdb === "function") {
          entry = window.TelePortCatalog.getLocalCatalogEntryByTmdb(cleanId, isSeries ? "tv" : "movie");
        }
        if (!entry) return null;
        return {
          entry,
          mediaId: String(entry.media_id || canonicalMediaId)
        };
      }
      window.lookupTelePortV1CatalogEntryClient = lookupTelePortV1CatalogEntryClient;

      function extractTelePortV1QualityBadgesClient(entry) {
        if (!entry || typeof entry !== "object") return [];
        const raw = entry.quality_badges;
        if (Array.isArray(raw)) {
          return raw.map(v => String(v || "").trim()).filter(Boolean);
        }
        if (raw && typeof raw === "object") {
          const out = [];
          if (Array.isArray(raw.badges)) {
            for (const b of raw.badges) {
              const s = String(b || "").trim();
              if (s) out.push(s);
            }
          }
          if (out.length === 0) {
            if (raw.resolution) out.push(String(raw.resolution).trim());
            else if (raw.is4k) out.push("4K");
            if (raw.hdr) out.push(String(raw.hdr).trim());
          }
          return out.filter(Boolean);
        }
        return [];
      }

      function convertTelePortV1CatalogEntryToUiItemClient(entry, pageNum = 1) {
        if (!entry || !entry.tmdb_id) return null;
        const meta = entry.meta && typeof entry.meta === "object" ? entry.meta : {};
        const isTv =
          entry.media_type === "tv" ||
          String(entry.media_id || "").startsWith("tv_") ||
          String(entry.media_id || "").startsWith("s_");
        const typeCode = isTv ? "s" : "m";
        const tmdbId = Number(entry.tmdb_id || meta.tmdb_id || 0);
        if (!tmdbId) return null;
        const mediaId = String(entry.media_id || ((isTv ? "tv_" : "m_") + tmdbId));
        const playable = typeof hasTelePortV1PlayableSourcesClient === "function"
          ? hasTelePortV1PlayableSourcesClient(entry)
          : true;
        const badges = extractTelePortV1QualityBadgesClient(entry);
        const vipQuality = playable ? (badges[0] || String(meta.quality || "1080p")) : "";
        const genresArr = Array.isArray(meta.genres)
          ? meta.genres.map(String).filter(Boolean)
          : typeof meta.genres === "string"
            ? meta.genres.split(",").map(s => s.trim()).filter(Boolean)
            : [];
        const genreIdsArr = Array.isArray(meta.genre_ids)
          ? meta.genre_ids.map(Number).filter(Number.isFinite)
          : [];
        const relDate = String(meta.release_date || meta.first_air_date || "");
        const yearNum = Number(meta.year || (relDate.length >= 4 ? relDate.slice(0, 4) : 0)) || 0;
        const isSavedLocal = typeof isMediaSavedInWatchlistClient === "function"
          ? isMediaSavedInWatchlistClient(typeCode, tmdbId)
          : ((typeof savedKeysSet !== "undefined" && (savedKeysSet.has(mediaId) || savedKeysSet.has(typeCode + "_" + tmdbId))) ||
              Boolean(window.TelePortCatalog && typeof window.TelePortCatalog.isInWatchlist === "function" && window.TelePortCatalog.isInWatchlist(mediaId)));
        const resolvedPoster = typeof pickTmdbPosterRawClient === "function"
          ? (pickTmdbPosterRawClient(meta) || pickTmdbPosterRawClient(entry) || "")
          : String(meta.poster_path || meta.poster || meta.poster_url || "");
        const resolvedBackdrop = typeof pickTmdbBackdropRawClient === "function"
          ? (pickTmdbBackdropRawClient(meta) || pickTmdbBackdropRawClient(entry) || "")
          : String(meta.backdrop_path || meta.backdrop || meta.backdrop_url || "");
        const epIdxObj = (isTv && meta.episodes_index && typeof meta.episodes_index === "object") ? meta.episodes_index : null;
        let firstVipSeasonNum = undefined;
        if (isTv && epIdxObj) {
          const sKeys = Object.keys(epIdxObj)
            .map(k => Number(k))
            .filter(n => Number.isFinite(n) && n >= 0 && Array.isArray(epIdxObj[String(n)]) && epIdxObj[String(n)].length > 0)
            .sort((a, b) => a - b);
          const posKeys = sKeys.filter(n => n > 0);
          if (posKeys.length > 0) firstVipSeasonNum = posKeys[0];
          else if (sKeys.length > 0) firstVipSeasonNum = sKeys[0];
        }
        return {
          id: tmdbId,
          tmdb_id: tmdbId,
          media_id: mediaId,
          media_type: isTv ? "tv" : "movie",
          typeCode,
          title: String(meta.title || meta.name || ("Titel #" + tmdbId)),
          original_title: String(meta.original_title || ""),
          year: yearNum ? String(yearNum) : "K.A.",
          releaseDate: relDate,
          release_date: isTv ? "" : relDate,
          first_air_date: isTv ? relDate : "",
          overview: String(meta.overview || ""),
          poster_path: resolvedPoster,
          backdrop_path: resolvedBackdrop,
          ...(epIdxObj ? { episodes_index: epIdxObj } : {}),
          ...(firstVipSeasonNum !== undefined ? { firstVipSeason: firstVipSeasonNum } : {}),
          vote_average: Number(meta.vote_average || 0),
          vote_count: Number(meta.vote_count || 0),
          popularity: Number(meta.popularity || 0),
          fsk: String(meta.fsk || "FSK k.A."),
          genres: genresArr.join(", "),
          genre_ids: genreIdsArr,
          vipStreamCount: playable ? Math.max(1, Number(meta.source_count || 1)) : 0,
          vipQuality,
          hasVipStreams: playable,
          isSaved: isSavedLocal,
          isTelePortV1Catalog: true,
          latest_stream_at: Number(entry.latest_stream_at || meta.latest_stream_at || entry.updated_at || meta.updated_at || 0),
          updated_at: Number(entry.updated_at || meta.updated_at || Date.now()),
          _pageNum: pageNum
        };
      }
      window.convertTelePortV1CatalogEntryToUiItemClient = convertTelePortV1CatalogEntryToUiItemClient;

      function enrichUiItemWithTelePortV1BadgeClient(item, fallbackType = "m") {
        if (!item || typeof item !== "object" || !item.id) return item;
        const isTv =
          item.typeCode === "s" ||
          item.media_type === "tv" ||
          item.media_type === "s" ||
          (!item.typeCode && !item.media_type && fallbackType === "s");
        const tc = isTv ? "s" : "m";
        const v1Lookup = typeof lookupTelePortV1CatalogEntryClient === "function"
          ? lookupTelePortV1CatalogEntryClient(tc, item.id)
          : null;
        if (!v1Lookup || !v1Lookup.entry) return item;
        const entry = v1Lookup.entry;
        if (typeof hasTelePortV1PlayableSourcesClient === "function" && !hasTelePortV1PlayableSourcesClient(entry)) {
          return item;
        }
        const meta = entry.meta && typeof entry.meta === "object" ? entry.meta : {};
        const badges = extractTelePortV1QualityBadgesClient(entry);
        const v1Quality = badges[0] || String(meta.quality || "1080p");
        const curQuality = String(item.vipQuality || "").trim();
        const nextQuality = (!curQuality || curQuality.toUpperCase() === "VIP") ? v1Quality : curQuality;
        const nextStreamCount = Math.max(1, Number(item.vipStreamCount || 0), Number(meta.source_count || 1));
        const nextPoster = item.poster_path || String(meta.poster_path || "");
        const nextBackdrop = item.backdrop_path || String(meta.backdrop_path || "");
        return {
          ...item,
          media_id: item.media_id || v1Lookup.mediaId,
          hasVipStreams: true,
          vipQuality: nextQuality,
          vipStreamCount: nextStreamCount,
          poster_path: nextPoster,
          backdrop_path: nextBackdrop,
          isTelePortV1Catalog: true
        };
      }
      window.enrichUiItemWithTelePortV1BadgeClient = enrichUiItemWithTelePortV1BadgeClient;

      const TELEPORT_V1_PAGE_SIZE = 40;
      let _tpV1SearchResultCache = { key: "", entries: [] };
      let _tpV1DiscoverResultCache = { key: "", entries: [] };

      function sortTelePortV1RawEntriesClient(entries, sortMode, viewMode) {
        const rawMode = String(sortMode || "default").toLowerCase();
        const vm = String(viewMode || (state && state.mode) || "trend").toLowerCase();
        const mode = rawMode === "dir_asc"
          ? ((vm === "top" || vm === "gems" || vm === "secret")
              ? "rating_asc"
              : ((vm === "new" || vm === "now_playing") ? "year_asc" : (vm === "pop" ? "pop_asc" : "added_asc")))
          : (rawMode === "default"
              ? ((vm === "top" || vm === "gems" || vm === "secret")
                  ? "rating_desc"
                  : ((vm === "new" || vm === "now_playing")
                      ? "year_desc"
                      : (vm === "pop" ? "pop_desc" : "added_desc")))
              : rawMode);
        const getEntryYear = (m) => Number(m.year || String(m.release_date || m.first_air_date || "").slice(0, 4) || 0);
        const getEntryDateStr = (m) => String(m.release_date || m.first_air_date || (m.year ? (String(m.year) + "-01-01") : "") || "");
        const getEntryPop = (e, m) => {
          const explicitPop = Number(m.popularity || m.vote_count || 0);
          if (explicitPop > 0) return explicitPop;
          const rating = Number(m.vote_average || 0);
          const yr = getEntryYear(m);
          const recency = yr >= 1950 ? Math.max(0, yr - 1950) * 0.04 : 0;
          return (rating > 0 ? (rating * 10 + recency) : recency);
        };
        const getEntryAdded = (e, m) => Number(e.updated_at || m.updated_at || e.added_at || m.added_at || 0);
        entries.sort((a, b) => {
          const ma = (a && a.meta && typeof a.meta === "object") ? a.meta : {};
          const mb = (b && b.meta && typeof b.meta === "object") ? b.meta : {};
          if (mode === "rating" || mode === "rating_desc") {
            const diff = (Number(mb.vote_average) || 0) - (Number(ma.vote_average) || 0);
            return diff !== 0 ? diff : (getEntryPop(b, mb) - getEntryPop(a, ma));
          }
          if (mode === "rating_asc") {
            const va = Number(ma.vote_average) || 99;
            const vb = Number(mb.vote_average) || 99;
            const diff = va - vb;
            return diff !== 0 ? diff : (getEntryPop(a, ma) - getEntryPop(b, mb));
          }
          if (mode === "year" || mode === "year_desc" || mode === "newest") {
            const cmp = getEntryDateStr(mb).localeCompare(getEntryDateStr(ma));
            return cmp !== 0 ? cmp : (getEntryYear(mb) - getEntryYear(ma));
          }
          if (mode === "year_asc" || mode === "oldest") {
            const ya = getEntryYear(ma) || 9999;
            const yb = getEntryYear(mb) || 9999;
            if (ya !== yb) return ya - yb;
            return (getEntryDateStr(ma) || "9999-99-99").localeCompare(getEntryDateStr(mb) || "9999-99-99");
          }
          if (mode === "pop_desc") return getEntryPop(b, mb) - getEntryPop(a, ma);
          if (mode === "pop_asc") return getEntryPop(a, ma) - getEntryPop(b, mb);
          if (mode === "added_asc") return getEntryAdded(a, ma) - getEntryAdded(b, mb);
          if (mode === "added_desc") return getEntryAdded(b, mb) - getEntryAdded(a, ma);
          if (mode === "title" || mode === "title_asc") {
            return String(ma.title || ma.name || "").localeCompare(String(mb.title || mb.name || ""), "de");
          }
          if (mode === "title_desc") {
            return String(mb.title || mb.name || "").localeCompare(String(ma.title || ma.name || ""), "de");
          }
          return getEntryAdded(b, mb) - getEntryAdded(a, ma);
        });
        return entries;
      }

      function buildTelePortV1UserFilterMatcherClient(bypass) {
        if (bypass) return null;
        const s = (state && state.settings && typeof state.settings === "object") ? state.settings : null;
        if (!s) return null;
        const showUnreleased = Boolean(s.showUnreleased);
        const todayStr = showUnreleased ? "" : new Date().toISOString().slice(0, 10);
        const filtersOn = s.filtersActive !== false;

        const buildGenreMatcherForType = (tc) => {
          const genreMap = tc === "s"
            ? (typeof SERIES_GENRES_CLIENT === "object" && SERIES_GENRES_CLIENT ? SERIES_GENRES_CLIENT : {})
            : (typeof MOVIE_GENRES_CLIENT === "object" && MOVIE_GENRES_CLIENT ? MOVIE_GENRES_CLIENT : {});
          const resolveNamesToSets = (namesArr) => {
            const ids = new Set();
            const names = new Set();
            if (!Array.isArray(namesArr) || namesArr.length === 0) return { ids, names };
            for (let i = 0; i < namesArr.length; i++) {
              const raw = String(namesArr[i] || "").trim();
              if (!raw) continue;
              names.add(raw.toLowerCase());
              if (typeof normalizeGenreNameForClient === "function") {
                const mapped = String(normalizeGenreNameForClient(raw, tc) || "").trim();
                if (mapped) names.add(mapped.toLowerCase());
              }
            }
            for (const [gNameRaw, gIdRaw] of Object.entries(genreMap)) {
              const gNameLow = String(gNameRaw || "").trim().toLowerCase();
              const gNum = Number(gIdRaw);
              if (gNameLow && names.has(gNameLow) && Number.isFinite(gNum) && gNum > 0) {
                ids.add(gNum);
                names.add(gNameLow);
              }
            }
            return { ids, names };
          };
          const inc = resolveNamesToSets(s.includedGenres);
          const exc = resolveNamesToSets(s.excludedGenres);
          for (const id of inc.ids) exc.ids.delete(id);
          for (const nm of inc.names) exc.names.delete(nm);
          return { inc, exc };
        };

        const movieG = filtersOn ? buildGenreMatcherForType("m") : { inc: { ids: new Set(), names: new Set() }, exc: { ids: new Set(), names: new Set() } };
        const seriesG = filtersOn ? buildGenreMatcherForType("s") : { inc: { ids: new Set(), names: new Set() }, exc: { ids: new Set(), names: new Set() } };

        const incErasRaw = filtersOn && Array.isArray(s.includedEras) ? s.includedEras : [];
        const excErasRaw = filtersOn && Array.isArray(s.excludedEras) ? s.excludedEras : [];
        const eraList = (typeof ERA_OPTIONS_CLIENT !== "undefined" && Array.isArray(ERA_OPTIONS_CLIENT)) ? ERA_OPTIONS_CLIENT : [];
        const incEraRanges = incErasRaw.length > 0
          ? eraList.filter(e => e && incErasRaw.includes(e.id) && !excErasRaw.includes(e.id))
          : [];
        const excEraRanges = excErasRaw.length > 0
          ? eraList.filter(e => e && excErasRaw.includes(e.id))
          : [];

        const normalizeFskNumClient = (rawVal) => {
          const m = String(rawVal || "").match(/(?:fsk\\s*)?(0|6|12|16|18)\\b/i);
          return m ? m[1] : "";
        };
        const incFskSet = new Set(filtersOn && Array.isArray(s.includedFsk) ? s.includedFsk.map(normalizeFskNumClient).filter(Boolean) : []);
        const excFskSet = new Set(filtersOn && Array.isArray(s.excludedFsk) ? s.excludedFsk.map(normalizeFskNumClient).filter(Boolean) : []);
        for (const f of incFskSet) excFskSet.delete(f);

        const studioOpts = (typeof STUDIO_OPTIONS_CLIENT !== "undefined" && Array.isArray(STUDIO_OPTIONS_CLIENT)) ? STUDIO_OPTIONS_CLIENT : [];
        const incStudioIdsRaw = filtersOn && Array.isArray(s.includedStudios) ? s.includedStudios : [];
        const excStudioIdsRaw = filtersOn && Array.isArray(s.excludedStudios) ? s.excludedStudios : [];
        const incStudioOpts = incStudioIdsRaw.length > 0 ? studioOpts.filter(st => st && incStudioIdsRaw.includes(st.id)) : [];
        const excStudioOpts = excStudioIdsRaw.length > 0 ? studioOpts.filter(st => st && excStudioIdsRaw.includes(st.id)) : [];

        const platOpts = (typeof PLATFORM_OPTIONS_CLIENT !== "undefined" && Array.isArray(PLATFORM_OPTIONS_CLIENT)) ? PLATFORM_OPTIONS_CLIENT : [];
        const normPlatFn = typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient : (v => String(v || ""));
        const incPlatIdsRaw = filtersOn && Array.isArray(s.includedPlatforms) ? s.includedPlatforms.map(normPlatFn) : [];
        const excPlatIdsRaw = filtersOn && Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms.map(normPlatFn) : [];
        const incPlatOpts = incPlatIdsRaw.length > 0 ? platOpts.filter(pl => pl && incPlatIdsRaw.includes(pl.id)) : [];
        const excPlatOpts = excPlatIdsRaw.length > 0 ? platOpts.filter(pl => pl && excPlatIdsRaw.includes(pl.id)) : [];

        const activeQualityQuick = typeof getActiveQuickQualityClient === "function"
          ? getActiveQuickQualityClient(s)
          : (s.quickFilter4k ? "4k" : "");
        const onlyDeQuick = Boolean(s.quickFilterDe);
        const kidsProfileActive = typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient();
        const hasTombstonesSet = window._tpDeletedMediaIdsSet instanceof Set && window._tpDeletedMediaIdsSet.size > 0;

        const hasAnyFilter = Boolean(
          kidsProfileActive ||
          hasTombstonesSet ||
          !showUnreleased ||
          Boolean(activeQualityQuick) ||
          onlyDeQuick ||
          movieG.inc.ids.size > 0 || movieG.inc.names.size > 0 || movieG.exc.ids.size > 0 || movieG.exc.names.size > 0 ||
          seriesG.inc.ids.size > 0 || seriesG.inc.names.size > 0 || seriesG.exc.ids.size > 0 || seriesG.exc.names.size > 0 ||
          incEraRanges.length > 0 || excEraRanges.length > 0 ||
          incFskSet.size > 0 || excFskSet.size > 0 ||
          incStudioOpts.length > 0 || excStudioOpts.length > 0 ||
          incPlatOpts.length > 0 || excPlatOpts.length > 0
        );
        if (!hasAnyFilter) return null;

        return (entry, entryTc) => {
          if (!entry || entry.is_deleted) return false;
          if (hasTombstonesSet) {
            const mId = String(entry.media_id || ((entryTc === "s" ? "tv_" : "m_") + String(entry.tmdb_id || "")));
            if (window._tpDeletedMediaIdsSet.has(mId)) return false;
          }
          if (kidsProfileActive && typeof window.isMediaAllowedByActiveProfileClient === "function") {
            if (!window.isMediaAllowedByActiveProfileClient(entry, entryTc, entry.tmdb_id)) {
              return false;
            }
          }
          const meta = (entry && entry.meta && typeof entry.meta === "object") ? entry.meta : {};
          if (activeQualityQuick && !entryMatchesQuickQualityClient(entry, activeQualityQuick)) {
            return false;
          }
          if (onlyDeQuick && !entryMatchesQuickGermanClient(entry)) {
            return false;
          }
          const rawDate = String(meta.release_date || meta.first_air_date || "").trim();
          if (todayStr && rawDate.length >= 10 && rawDate.slice(0, 10) > todayStr) {
            return false;
          }
          if (incEraRanges.length > 0 || excEraRanges.length > 0) {
            const yr = Number(meta.year || rawDate.slice(0, 4) || 0);
            if (incEraRanges.length > 0) {
              if (!yr || !incEraRanges.some(er => yr >= Number(er.min || 0) && yr <= Number(er.max || 9999))) {
                return false;
              }
            }
            if (excEraRanges.length > 0 && yr > 0) {
              if (excEraRanges.some(er => yr >= Number(er.min || 0) && yr <= Number(er.max || 9999))) {
                return false;
              }
            }
          }
          const gm = entryTc === "s" ? seriesG : movieG;
          if (gm.inc.ids.size > 0 || gm.inc.names.size > 0 || gm.exc.ids.size > 0 || gm.exc.names.size > 0) {
            const gIds = Array.isArray(meta.genre_ids) ? meta.genre_ids.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
            const gNamesArr = Array.isArray(meta.genres)
              ? meta.genres.map(g => String(g && typeof g === "object" ? (g.name || "") : g).trim().toLowerCase()).filter(Boolean)
              : String(meta.genres || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
            if (gm.inc.ids.size > 0 || gm.inc.names.size > 0) {
              const okInc = gIds.some(id => gm.inc.ids.has(id)) || gNamesArr.some(nm => gm.inc.names.has(nm));
              if (!okInc) return false;
            }
            if (gm.exc.ids.size > 0 || gm.exc.names.size > 0) {
              const hitExc = gIds.some(id => gm.exc.ids.has(id)) || gNamesArr.some(nm => gm.exc.names.has(nm));
              if (hitExc) return false;
            }
          }
          if (incFskSet.size > 0 || excFskSet.size > 0) {
            const entryFsk = normalizeFskNumClient(meta.fsk || meta.certification || "");
            if (entryFsk) {
              if (incFskSet.size > 0 && !incFskSet.has(entryFsk)) return false;
              if (excFskSet.size > 0 && excFskSet.has(entryFsk)) return false;
            } else if (incFskSet.size > 0) {
              return false;
            }
          }
          if (incStudioOpts.length > 0 || excStudioOpts.length > 0) {
            const stList = Array.isArray(meta.studiosList) ? meta.studiosList : (Array.isArray(meta.production_companies) ? meta.production_companies : []);
            const stIds = new Set([
              ...(Array.isArray(meta.companyIds) ? meta.companyIds.map(Number) : []),
              ...stList.map(x => Number(x && typeof x === "object" ? x.id : x))
            ].filter(n => Number.isFinite(n) && n > 0));
            const stText = (String(meta.studios || "") + " " + stList.map(x => (x && typeof x === "object" ? (x.name || "") : "")).join(" ")).toLowerCase().trim();
            const hasStudioMeta = stIds.size > 0 || stText.length > 0;
            const matchSt = (opt) => {
              if (Array.isArray(opt.companyIds) && opt.companyIds.some(cid => stIds.has(Number(cid)))) return true;
              const matchWords = Array.isArray(opt.match) ? opt.match : [String(opt.label || opt.id || "").toLowerCase()];
              return Boolean(stText && matchWords.some(w => w && stText.includes(String(w).toLowerCase())));
            };
            if (hasStudioMeta) {
              if (excStudioOpts.length > 0 && excStudioOpts.some(matchSt)) return false;
              if (incStudioOpts.length > 0 && !incStudioOpts.some(matchSt)) return false;
            }
          }
          if (incPlatOpts.length > 0 || excPlatOpts.length > 0) {
            const pIds = new Set((Array.isArray(meta.providerIds) ? meta.providerIds : []).map(Number).filter(n => Number.isFinite(n) && n > 0));
            const pText = String(meta.allProviders || meta.providers || "").toLowerCase().trim();
            const hasProvMeta = pIds.size > 0 || pText.length > 0;
            const matchPl = (opt) => {
              if (Array.isArray(opt.providerIds) && opt.providerIds.some(pid => pIds.has(Number(pid)))) return true;
              const matchWords = Array.isArray(opt.match) ? opt.match : [String(opt.label || opt.id || "").toLowerCase()];
              return Boolean(pText && matchWords.some(w => w && pText.includes(String(w).toLowerCase())));
            };
            if (hasProvMeta) {
              if (excPlatOpts.length > 0 && excPlatOpts.some(matchPl)) return false;
              if (incPlatOpts.length > 0 && !incPlatOpts.some(matchPl)) return false;
            }
          }
          return true;
        };
      }

      function getPaginatedTelePortV1DiscoverPageClient(type, genreId, sort, bypass, pageNum = 1, pageSize = TELEPORT_V1_PAGE_SIZE, opts = null) {
        const safePage = Math.max(1, Number(pageNum) || 1);
        const safePageSize = Math.max(1, Number(pageSize) || TELEPORT_V1_PAGE_SIZE);
        const emptyRes = { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum: safePage, pageSize: safePageSize };
        if (typeof window === "undefined") return emptyRes;
        const targetTc = type === "s" ? "s" : "m";
        const targetType = targetTc === "s" ? "tv" : "movie";
        const activeGenreIdStr = String(genreId || "all").trim();
        const requirePlayableSources = Boolean(
          (opts && opts.onlyPlayableSources) ||
          (!bypass && state && state.settings && state.settings.onlyVipStreams)
        );
        const sObj = (!bypass && state && state.settings && typeof state.settings === "object") ? state.settings : null;
        const fOn = Boolean(sObj && sObj.filtersActive !== false);
        const hasTombstonesSet = window._tpDeletedMediaIdsSet instanceof Set && window._tpDeletedMediaIdsSet.size > 0;
        const kidsActive = Boolean(typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient());
        const hasComplexNativeBypassFilter = Boolean(
          !bypass && (
            activeGenreIdStr !== "all" ||
            requirePlayableSources ||
            kidsActive ||
            hasTombstonesSet ||
            (sObj && (sObj.quickFilterQuality || sObj.quickFilter4k || sObj.quickFilterDe || !sObj.showUnreleased)) ||
            (fOn && (
              (Array.isArray(sObj.includedGenres) && sObj.includedGenres.length > 0) ||
              (Array.isArray(sObj.excludedGenres) && sObj.excludedGenres.length > 0) ||
              (Array.isArray(sObj.includedEras) && sObj.includedEras.length > 0) ||
              (Array.isArray(sObj.excludedEras) && sObj.excludedEras.length > 0) ||
              (Array.isArray(sObj.includedFsk) && sObj.includedFsk.length > 0) ||
              (Array.isArray(sObj.excludedFsk) && sObj.excludedFsk.length > 0) ||
              (Array.isArray(sObj.includedStudios) && sObj.includedStudios.length > 0) ||
              (Array.isArray(sObj.excludedStudios) && sObj.excludedStudios.length > 0) ||
              (Array.isArray(sObj.includedPlatforms) && sObj.includedPlatforms.length > 0) ||
              (Array.isArray(sObj.excludedPlatforms) && sObj.excludedPlatforms.length > 0)
            ))
          )
        );
        if (
          !hasComplexNativeBypassFilter &&
          window.TelePortNative &&
          typeof window.TelePortNative.getLocalCatalogSortedPage === "function" &&
          typeof window.TelePortNative.getLocalCatalogCount === "function"
        ) {
          try {
            const totalNative = Number(window.TelePortNative.getLocalCatalogCount(targetType) || 0);
            if (Number.isFinite(totalNative) && totalNative > 0) {
              const totalPagesNative = Math.max(1, Math.ceil(totalNative / safePageSize));
              const startIdxNative = (safePage - 1) * safePageSize;
              if (startIdxNative >= totalNative) {
                return { items: [], totalResults: totalNative, totalPages: totalPagesNative, hasMore: false, pageNum: safePage, pageSize: safePageSize };
              }
              const rawPageJson = window.TelePortNative.getLocalCatalogSortedPage(
                targetType,
                String(sort || "default"),
                safePageSize,
                startIdxNative
              );
              const parsedRows = JSON.parse(rawPageJson || "[]");
              if (Array.isArray(parsedRows) && parsedRows.length > 0) {
                const uiItemsNative = parsedRows
                  .filter(r => r && typeof r === "object" && Number(r.tmdb_id || (r.meta && r.meta.tmdb_id) || 0) > 0)
                  .map(r => {
                    const metaObj = (r.meta && typeof r.meta === "object") ? { ...r.meta } : {};
                    if (!metaObj.title && r.title) metaObj.title = r.title;
                    if (!metaObj.original_title && r.original_title) metaObj.original_title = r.original_title;
                    if (!metaObj.overview && r.overview) metaObj.overview = r.overview;
                    if (!metaObj.poster_path && r.poster_path) metaObj.poster_path = r.poster_path;
                    if (!metaObj.backdrop_path && r.backdrop_path) metaObj.backdrop_path = r.backdrop_path;
                    if (!metaObj.genres && r.genres_text) metaObj.genres = r.genres_text;
                    if (!metaObj.year && Number(r.release_year || 0) > 0) metaObj.year = Number(r.release_year);
                    if (metaObj.vote_average === undefined && Number(r.rating || 0) > 0) metaObj.vote_average = Number(r.rating);
                    return convertTelePortV1CatalogEntryToUiItemClient({
                      media_id: String(r.media_id || ""),
                      tmdb_id: Number(r.tmdb_id || metaObj.tmdb_id || 0),
                      media_type: String(r.media_type || targetType),
                      revision_id: Number(r.revision_id || 0),
                      key_version: Number(r.key_version || 1),
                      updated_at: Number(r.updated_at || 0),
                      meta: metaObj
                    }, safePage);
                  })
                  .filter(Boolean);
                if (uiItemsNative.length > 0) {
                  return {
                    items: uiItemsNative,
                    totalResults: totalNative,
                    totalPages: totalPagesNative,
                    hasMore: (startIdxNative + parsedRows.length) < totalNative,
                    pageNum: safePage,
                    pageSize: safePageSize
                  };
                }
              }
            }
          } catch (_natPageErr) {}
        }
        if (!window.TelePortCatalog) return emptyRes;
        const getAllFn =
          typeof window.TelePortCatalog.getAllCatalogItems === "function"
            ? window.TelePortCatalog.getAllCatalogItems.bind(window.TelePortCatalog)
            : typeof window.TelePortCatalog.getAllLocalCatalogItems === "function"
              ? window.TelePortCatalog.getAllLocalCatalogItems.bind(window.TelePortCatalog)
              : null;
        if (!getAllFn) return emptyRes;
        const rawEntries = getAllFn() || [];
        if (!Array.isArray(rawEntries) || rawEntries.length === 0) return emptyRes;
        const activeGenreNum = activeGenreIdStr !== "all" ? Number(activeGenreIdStr) : 0;
        const curViewMode = String((state && state.mode) || "trend").toLowerCase();
        const curProfileTag = typeof window.getActiveProfileCacheTagClient === "function"
          ? window.getActiveProfileCacheTagClient()
          : "std";
        const curFilterHash = bypass
          ? ("bypass:" + curProfileTag)
          : (typeof buildClientFilterHashForCacheClient === "function" ? buildClientFilterHashForCacheClient(true) : ("def:" + curProfileTag));
        const discoverCacheKey = [
          rawEntries.length,
          targetTc,
          activeGenreIdStr,
          curViewMode,
          String(sort || "default"),
          requirePlayableSources ? "1" : "0",
          curProfileTag,
          curFilterHash
        ].join("|");

        let matchedEntries = null;
        if (_tpV1DiscoverResultCache.key === discoverCacheKey && Array.isArray(_tpV1DiscoverResultCache.entries)) {
          matchedEntries = _tpV1DiscoverResultCache.entries;
        } else {
          const genreMap = targetTc === "s"
            ? (typeof SERIES_GENRES_CLIENT === "object" && SERIES_GENRES_CLIENT ? SERIES_GENRES_CLIENT : {})
            : (typeof MOVIE_GENRES_CLIENT === "object" && MOVIE_GENRES_CLIENT ? MOVIE_GENRES_CLIENT : {});
          let activeGenreName = "";
          if (activeGenreNum > 0) {
            for (const [gNameRaw, gIdRaw] of Object.entries(genreMap)) {
              if (Number(gIdRaw) === activeGenreNum) {
                activeGenreName = String(gNameRaw || "").trim().toLowerCase();
                break;
              }
            }
          }
          const userFilterMatcher = buildTelePortV1UserFilterMatcherClient(Boolean(bypass));
          matchedEntries = [];
          for (const entry of rawEntries) {
            if (!entry || !entry.tmdb_id) continue;
            if (requirePlayableSources && typeof hasTelePortV1PlayableSourcesClient === "function" && !hasTelePortV1PlayableSourcesClient(entry)) {
              continue;
            }
            const entryType =
              entry.media_type === "tv" ||
              String(entry.media_id || "").startsWith("tv_") ||
              String(entry.media_id || "").startsWith("s_")
                ? "tv"
                : "movie";
            if (entryType !== targetType) continue;
            if (!bypass && activeGenreIdStr !== "all") {
              const meta = (entry.meta && typeof entry.meta === "object") ? entry.meta : {};
              const gIds = Array.isArray(meta.genre_ids) ? meta.genre_ids : [];
              const hasGenreId = activeGenreNum > 0 && gIds.some(g => Number(g) === activeGenreNum);
              const gStr = Array.isArray(meta.genres)
                ? meta.genres.map(g => (g && typeof g === "object" ? (g.name || "") : String(g || ""))).join(", ")
                : String(meta.genres || "");
              const hasGenreName = Boolean(activeGenreName && gStr.toLowerCase().includes(activeGenreName));
              if (!hasGenreId && !hasGenreName) continue;
            }
            if (userFilterMatcher && !userFilterMatcher(entry, targetTc)) continue;
            matchedEntries.push(entry);
          }
          if (!bypass && matchedEntries.length > 0) {
            if (curViewMode === "new" || curViewMode === "now_playing") {
              const minNewYr = new Date().getFullYear() - 2;
              const recentSlice = matchedEntries.filter(e => {
                const m = (e && e.meta && typeof e.meta === "object") ? e.meta : {};
                const yr = Number(m.year || String(m.release_date || m.first_air_date || "").slice(0, 4) || 0);
                return yr >= minNewYr;
              });
              if (recentSlice.length > 0) matchedEntries = recentSlice;
            } else if (curViewMode === "gems" || curViewMode === "secret") {
              const gemSlice = matchedEntries.filter(e => {
                const m = (e && e.meta && typeof e.meta === "object") ? e.meta : {};
                const r = Number(m.vote_average || 0);
                return r >= 7.0 && r <= 8.2;
              });
              if (gemSlice.length > 0) matchedEntries = gemSlice;
            }
          }
          if (matchedEntries.length > 1) {
            sortTelePortV1RawEntriesClient(matchedEntries, sort, curViewMode);
          }
          _tpV1DiscoverResultCache = { key: discoverCacheKey, entries: matchedEntries };
        }

        const totalResults = matchedEntries.length;
        if (totalResults === 0) return emptyRes;

        const totalPages = Math.max(1, Math.ceil(totalResults / safePageSize));
        const startIdx = (safePage - 1) * safePageSize;
        if (startIdx >= totalResults) {
          return { items: [], totalResults, totalPages, hasMore: false, pageNum: safePage, pageSize: safePageSize };
        }
        const pageSlice = matchedEntries.slice(startIdx, startIdx + safePageSize);
        const uiItems = pageSlice
          .map(e => convertTelePortV1CatalogEntryToUiItemClient(e, safePage))
          .filter(Boolean);
        return {
          items: uiItems,
          totalResults,
          totalPages,
          hasMore: (startIdx + pageSlice.length) < totalResults,
          pageNum: safePage,
          pageSize: safePageSize
        };
      }
      window.getPaginatedTelePortV1DiscoverPageClient = getPaginatedTelePortV1DiscoverPageClient;

      function getMatchingTelePortV1DiscoverItemsClient(type, genreId, sort, bypass, pageNum = 1, pageSize = TELEPORT_V1_PAGE_SIZE, opts = null) {
        return getPaginatedTelePortV1DiscoverPageClient(type, genreId, sort, bypass, pageNum, pageSize, opts).items;
      }
      window.getMatchingTelePortV1DiscoverItemsClient = getMatchingTelePortV1DiscoverItemsClient;

      function entryMatchesCompanyIdV1Client(entry, companyIdRaw) {
        const cid = String(companyIdRaw || "").trim();
        if (!cid) return true;
        const meta = (entry && entry.meta && typeof entry.meta === "object") ? entry.meta : {};
        const cidNum = Number(cid);
        const companies = Array.isArray(meta.production_companies)
          ? meta.production_companies
          : (Array.isArray(meta.companies) ? meta.companies : []);
        for (const c of companies) {
          if (c && typeof c === "object") {
            if (Number(c.id) === cidNum || String(c.id || "") === cid) return true;
          } else if (String(c || "").trim() === cid) {
            return true;
          }
        }
        const networks = Array.isArray(meta.networks) ? meta.networks : [];
        for (const n of networks) {
          if (n && typeof n === "object" && (Number(n.id) === cidNum || String(n.id || "") === cid)) return true;
        }
        let targetStudioName = "";
        if (typeof STUDIO_OPTIONS_CLIENT !== "undefined" && Array.isArray(STUDIO_OPTIONS_CLIENT)) {
          const found = STUDIO_OPTIONS_CLIENT.find(st => String(st.id) === cid);
          if (found && found.label) targetStudioName = String(found.label).trim().toLowerCase();
        }
        if (targetStudioName) {
          const haystack = [
            meta.studio,
            meta.studios,
            ...companies.map(c => (c && typeof c === "object" ? (c.name || "") : String(c || ""))),
            ...networks.map(n => (n && typeof n === "object" ? (n.name || "") : String(n || "")))
          ].filter(Boolean).join(" ").toLowerCase();
          if (haystack && haystack.includes(targetStudioName)) return true;
        }
        return false;
      }

      function pickRandomTelePortV1DiscoverItemClient(type, genreId, bypass, opts = null) {
        const targetTc = type === "s" ? "s" : "m";
        const targetType = targetTc === "s" ? "tv" : "movie";
        const activeGenreIdStr = String(genreId || "all").trim();
        const requirePlayableSources = Boolean(opts && opts.onlyPlayableSources);
        const companyIdStr = (!bypass && opts && opts.companyId) ? String(opts.companyId).trim() : "";
        const excludeKeys = (opts && opts.excludeKeys instanceof Set) ? opts.excludeKeys : new Set();
        const currentOpenKey = (opts && opts.currentOpenKey) ? String(opts.currentOpenKey) : "";
        const rngInt = typeof tpCryptoRandomIntClient === "function"
          ? tpCryptoRandomIntClient
          : (n) => Math.floor(Math.random() * n);

        // 1) Android Native SQLite Random-Page Fast-Path (0 RAM-Scan bei einfachen Filtern)
        const hasComplexV1ClientFilter = Boolean(
          companyIdStr ||
          (!bypass && (
            (typeof isKidsProfileActiveClient === "function" && isKidsProfileActiveClient()) ||
            (state && state.settings && (
              (Array.isArray(state.settings.includedGenres) && state.settings.includedGenres.length > 0) ||
              (Array.isArray(state.settings.excludedGenres) && state.settings.excludedGenres.length > 0) ||
              (Array.isArray(state.settings.includedPlatforms) && state.settings.includedPlatforms.length > 0) ||
              (Array.isArray(state.settings.excludedPlatforms) && state.settings.excludedPlatforms.length > 0) ||
              (Array.isArray(state.settings.includedEras) && state.settings.includedEras.length > 0) ||
              (Array.isArray(state.settings.excludedEras) && state.settings.excludedEras.length > 0) ||
              (Array.isArray(state.settings.includedFsk) && state.settings.includedFsk.length > 0) ||
              (Array.isArray(state.settings.excludedFsk) && state.settings.excludedFsk.length > 0) ||
              (Array.isArray(state.settings.includedStudios) && state.settings.includedStudios.length > 0) ||
              (Array.isArray(state.settings.excludedStudios) && state.settings.excludedStudios.length > 0) ||
              Number(state.settings.minRating || 0) > 0 ||
              Number(state.settings.maxFsk || 18) < 18
            )) ||
            (state && (state.quickFilter4k || state.quickFilterDe || state.quickFilterQuality))
          ))
        );
        if (
          !requirePlayableSources &&
          !hasComplexV1ClientFilter &&
          (bypass || activeGenreIdStr === "all") &&
          typeof window !== "undefined" &&
          window.TelePortNative &&
          typeof window.TelePortNative.getLocalCatalogSortedPage === "function" &&
          typeof window.TelePortNative.getLocalCatalogCount === "function"
        ) {
          try {
            const totalNative = Math.max(0, Number(window.TelePortNative.getLocalCatalogCount(targetType) || 0));
            if (Number.isFinite(totalNative) && totalNative > 0) {
              const windowSize = Math.min(totalNative, 24);
              const maxOffset = Math.max(0, totalNative - windowSize);
              const randOffset = maxOffset > 0 ? rngInt(maxOffset + 1) : 0;
              const pageRaw = window.TelePortNative.getLocalCatalogSortedPage(targetType, "default", windowSize, randOffset);
              const rows = JSON.parse(pageRaw || "[]");
              const mapped = (Array.isArray(rows) ? rows : [])
                .filter(r => r && typeof r === "object" && Number(r.tmdb_id || (r.meta && r.meta.tmdb_id) || 0) > 0)
                .map(r => {
                  const metaObj = (r.meta && typeof r.meta === "object") ? { ...r.meta } : {};
                  if (!metaObj.title && r.title) metaObj.title = r.title;
                  if (!metaObj.original_title && r.original_title) metaObj.original_title = r.original_title;
                  if (!metaObj.overview && r.overview) metaObj.overview = r.overview;
                  if (!metaObj.poster_path && r.poster_path) metaObj.poster_path = r.poster_path;
                  if (!metaObj.backdrop_path && r.backdrop_path) metaObj.backdrop_path = r.backdrop_path;
                  if (!metaObj.genres && r.genres_text) metaObj.genres = r.genres_text;
                  if (!metaObj.year && Number(r.release_year || 0) > 0) metaObj.year = Number(r.release_year);
                  if (metaObj.vote_average === undefined && Number(r.rating || 0) > 0) metaObj.vote_average = Number(r.rating);
                  return convertTelePortV1CatalogEntryToUiItemClient({
                    media_id: String(r.media_id || ""),
                    tmdb_id: Number(r.tmdb_id || metaObj.tmdb_id || 0),
                    media_type: String(r.media_type || targetType),
                    revision_id: Number(r.revision_id || 0),
                    key_version: Number(r.key_version || 1),
                    updated_at: Number(r.updated_at || 0),
                    meta: metaObj
                  }, 1);
                }).filter(Boolean);
              const safeNat = typeof window.filterMediaListSafeClient === "function"
                ? window.filterMediaListSafeClient(mapped, targetTc)
                : mapped;
              const freshNat = safeNat.filter(it => it && it.id && !excludeKeys.has(targetTc + "_" + it.id));
              const poolNat = freshNat.length > 0 ? freshNat : safeNat.filter(it => it && it.id && (targetTc + "_" + it.id) !== currentOpenKey);
              if (poolNat.length > 0) {
                return { item: poolNat[rngInt(poolNat.length)], poolSize: totalNative };
              }
            }
          } catch (_natRandErr) {}
        }

        // 2) Vollständiger In-Memory-V1-Katalog (alle N Treffer, NICHT auf Top-200 begrenzt!)
        // Prime/reuse _tpV1DiscoverResultCache für exakt dieselbe Filterkombination
        getPaginatedTelePortV1DiscoverPageClient(targetTc, activeGenreIdStr, "default", Boolean(bypass), 1, 1, {
          onlyPlayableSources: requirePlayableSources
        });
        let fullEntries = (_tpV1DiscoverResultCache && Array.isArray(_tpV1DiscoverResultCache.entries))
          ? _tpV1DiscoverResultCache.entries
          : [];
        if (companyIdStr && fullEntries.length > 0) {
          fullEntries = fullEntries.filter(e => entryMatchesCompanyIdV1Client(e, companyIdStr));
        }
        if (fullEntries.length === 0) return { item: null, poolSize: 0 };

        // Gleichverteilt über ALLE Treffer ohne erst 10.000 UI-Objekte zu allozieren:
        // Bei großen Pools direkt zufällige Indizes prüfen, bei kleinen Pools deterministisch filtern.
        const poolSize = fullEntries.length;
        const sampleAttempts = Math.min(poolSize, 48);
        const triedIndices = new Set();
        const fallbackCandidates = [];
        const pickUiIfSafe = (entry) => {
          const ui = convertTelePortV1CatalogEntryToUiItemClient(entry, 1);
          if (!ui || !ui.id) return null;
          if (typeof window.filterMediaListSafeClient === "function") {
            const safeArr = window.filterMediaListSafeClient([ui], targetTc);
            if (!safeArr || safeArr.length === 0) return null;
            return safeArr[0];
          }
          return ui;
        };

        if (poolSize > 80) {
          for (let k = 0; k < sampleAttempts; k++) {
            const idx = rngInt(poolSize);
            if (triedIndices.has(idx)) continue;
            triedIndices.add(idx);
            const entry = fullEntries[idx];
            if (!entry || !entry.tmdb_id) continue;
            const key = targetTc + "_" + entry.tmdb_id;
            const ui = pickUiIfSafe(entry);
            if (!ui) continue;
            if (!excludeKeys.has(key)) {
              return { item: ui, poolSize };
            }
            if (key !== currentOpenKey) fallbackCandidates.push(ui);
          }
        }

        // Exakter vollständiger Scan für kleine Pools oder wenn Stichprobe nur kürzlich gezogene Titel traf
        const freshPool = [];
        const allSafe = [];
        for (let i = 0; i < poolSize; i++) {
          const entry = fullEntries[i];
          if (!entry || !entry.tmdb_id) continue;
          const key = targetTc + "_" + entry.tmdb_id;
          if (!excludeKeys.has(key)) {
            const ui = pickUiIfSafe(entry);
            if (ui) {
              freshPool.push(ui);
              allSafe.push(ui);
            }
          } else if (freshPool.length === 0 && fallbackCandidates.length < 32) {
            const ui = pickUiIfSafe(entry);
            if (ui) allSafe.push(ui);
          }
        }
        if (freshPool.length > 0) {
          return { item: freshPool[rngInt(freshPool.length)], poolSize };
        }
        const nonCurrent = (allSafe.length > 0 ? allSafe : fallbackCandidates).filter(it => (targetTc + "_" + it.id) !== currentOpenKey);
        if (nonCurrent.length > 0) {
          return { item: nonCurrent[rngInt(nonCurrent.length)], poolSize };
        }
        if (allSafe.length > 0) {
          return { item: allSafe[rngInt(allSafe.length)], poolSize };
        }
        return { item: null, poolSize: 0 };
      }
      window.pickRandomTelePortV1DiscoverItemClient = pickRandomTelePortV1DiscoverItemClient;

      function resolveActiveSearchGenreNameClient(genreId, mediaTypeFilter) {
        const gidStr = String(genreId || "all").trim();
        if (!gidStr || gidStr === "all") return "";
        const gNum = Number(gidStr);
        if (!Number.isFinite(gNum) || gNum <= 0) return "";
        const maps = mediaTypeFilter === "tv"
          ? [typeof SERIES_GENRES_CLIENT === "object" && SERIES_GENRES_CLIENT ? SERIES_GENRES_CLIENT : {}]
          : (mediaTypeFilter === "movie"
              ? [typeof MOVIE_GENRES_CLIENT === "object" && MOVIE_GENRES_CLIENT ? MOVIE_GENRES_CLIENT : {}]
              : [
                  typeof MOVIE_GENRES_CLIENT === "object" && MOVIE_GENRES_CLIENT ? MOVIE_GENRES_CLIENT : {},
                  typeof SERIES_GENRES_CLIENT === "object" && SERIES_GENRES_CLIENT ? SERIES_GENRES_CLIENT : {}
                ]);
        for (const gm of maps) {
          for (const [gNameRaw, gIdRaw] of Object.entries(gm)) {
            if (Number(gIdRaw) === gNum) {
              return String(gNameRaw || "").trim();
            }
          }
        }
        return "";
      }

      function getPaginatedTelePortV1SearchPageClient(query, searchScope, sort, bypass, pageNum = 1, pageSize = TELEPORT_V1_PAGE_SIZE, opts = null) {
        const safePage = Math.max(1, Number(pageNum) || 1);
        const safePageSize = Math.max(1, Math.min(40, Number(pageSize) || TELEPORT_V1_PAGE_SIZE));
        const emptyRes = { items: [], totalResults: 0, totalPages: 1, hasMore: false, pageNum: safePage, pageSize: safePageSize };
        if (typeof window === "undefined" || !window.TelePortCatalog) return emptyRes;
        const q = String(query || "").trim();
        if (!q) return emptyRes;
        const scope = String(searchScope || "all").toLowerCase();
        const strictLocalActive = Boolean(
          typeof isStrictLocalCatalogSearchActiveClient === "function"
            ? isStrictLocalCatalogSearchActiveClient()
            : (typeof getLocalTeleportCatalogCountClient === "function" && getLocalTeleportCatalogCountClient() > 0)
        );
        if ((scope === "person" || scope === "collection") && !strictLocalActive) return emptyRes;
        const mediaTypeFilter = (scope === "m" || scope === "movie")
          ? "movie"
          : ((scope === "s" || scope === "tv" || scope === "series") ? "tv" : "all");
        const activeGenreIdStr = (!bypass && state && state.genreId && String(state.genreId) !== "all")
          ? String(state.genreId).trim()
          : "all";
        const activeGenreName = activeGenreIdStr !== "all"
          ? resolveActiveSearchGenreNameClient(activeGenreIdStr, mediaTypeFilter)
          : "";
        const requirePlayableSources = Boolean(
          (opts && opts.onlyPlayableSources) ||
          (!bypass && state && state.settings && state.settings.onlyVipStreams)
        );
        const sortMode = String(sort || "default");
        const startIdx = (safePage - 1) * safePageSize;

        // Fire TV / Android SQLCipher FTS5 Direkt-Pagination: Vermeidet 32k-RAM-Kopie über WebView-Bridge
        const hasNativeFtsPaged = Boolean(
          window.TelePortNative &&
          typeof window.TelePortNative.searchLocalCatalogFiltered === "function" &&
          typeof window.TelePortCatalog.searchLocalCatalog === "function" &&
          sortMode === "default" &&
          !requirePlayableSources
        );
        const userFilterMatcher = buildTelePortV1UserFilterMatcherClient(Boolean(bypass));
        if (hasNativeFtsPaged && !userFilterMatcher) {
          const nativeChunk = window.TelePortCatalog.searchLocalCatalog(q, {
            mediaType: mediaTypeFilter,
            genre: activeGenreName || undefined,
            limit: safePageSize + 1,
            offset: startIdx
          }) || [];
          const hasMoreNative = nativeChunk.length > safePageSize;
          const pageSliceNative = hasMoreNative ? nativeChunk.slice(0, safePageSize) : nativeChunk;
          const uiItemsNative = pageSliceNative
            .map(e => convertTelePortV1CatalogEntryToUiItemClient(e, safePage))
            .filter(Boolean);
          const estTotal = startIdx + uiItemsNative.length + (hasMoreNative ? safePageSize : 0);
          const estPages = Math.max(safePage + (hasMoreNative ? 1 : 0), Math.ceil(estTotal / safePageSize));
          return {
            items: uiItemsNative,
            totalResults: estTotal,
            totalPages: Math.max(1, estPages),
            hasMore: hasMoreNative,
            pageNum: safePage,
            pageSize: safePageSize
          };
        }

        const localCountKey = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        const searchProfileTag = typeof window.getActiveProfileCacheTagClient === "function"
          ? window.getActiveProfileCacheTagClient()
          : "std";
        const filterSig = bypass ? ("bypass:" + searchProfileTag) : JSON.stringify({
          p: searchProfileTag,
          g: activeGenreIdStr,
          vip: requirePlayableSources,
          q4k: Boolean(state && state.settings && state.settings.quickFilter4k),
          qq: typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(state && state.settings) : "",
          qde: Boolean(state && state.settings && state.settings.quickFilterDe),
          fa: Boolean(state && state.settings && state.settings.filtersActive !== false),
          su: Boolean(state && state.settings && state.settings.showUnreleased),
          ig: (state && state.settings && state.settings.includedGenres) || [],
          eg: (state && state.settings && state.settings.excludedGenres) || [],
          ie: (state && state.settings && state.settings.includedEras) || [],
          ee: (state && state.settings && state.settings.excludedEras) || []
        });
        const cacheKey = [localCountKey, q.toLowerCase(), mediaTypeFilter, sortMode, searchProfileTag, filterSig].join("|");
        let entries = null;
        if (_tpV1SearchResultCache.key === cacheKey && Array.isArray(_tpV1SearchResultCache.entries)) {
          entries = _tpV1SearchResultCache.entries;
        } else {
          if (typeof window.TelePortCatalog.searchLocalCatalog === "function") {
            const isNativeBridgeSearch = Boolean(
              window.TelePortNative &&
              (typeof window.TelePortNative.searchLocalCatalogFiltered === "function" || typeof window.TelePortNative.searchLocalCatalog === "function")
            );
            entries = window.TelePortCatalog.searchLocalCatalog(q, {
              mediaType: mediaTypeFilter,
              genre: activeGenreName || undefined,
              limit: isNativeBridgeSearch ? 2000 : 50000,
              offset: 0
            }) || [];
          } else if (typeof window.TelePortCatalog.getAllCatalogItems === "function") {
            const qFold = normalizeLocalSearchFoldClient(q);
            const qDe = normalizeLocalSearchGermanClient(q);
            const qTokens = qFold ? qFold.split(" ").filter(Boolean) : [];
            const qDeTokens = qDe ? qDe.split(" ").filter(Boolean) : [];
            entries = (window.TelePortCatalog.getAllCatalogItems() || []).filter(e => {
              if (!e || !e.tmdb_id) return false;
              const entryType =
                e.media_type === "tv" ||
                String(e.media_id || "").startsWith("tv_") ||
                String(e.media_id || "").startsWith("s_")
                  ? "tv"
                  : "movie";
              if (mediaTypeFilter !== "all" && entryType !== mediaTypeFilter) return false;
              const meta = (e.meta && typeof e.meta === "object") ? e.meta : {};
              const yr = String(meta.year || String(meta.release_date || meta.first_air_date || "").slice(0, 4));
              const rawHay = [meta.title || meta.name || "", meta.original_title || meta.original_name || "", yr].join(" ");
              const hayFold = normalizeLocalSearchFoldClient(rawHay);
              const hayDe = normalizeLocalSearchGermanClient(rawHay);
              if (qTokens.length === 0) return true;
              for (let ti = 0; ti < qTokens.length; ti++) {
                const tf = qTokens[ti];
                const td = qDeTokens[ti] || tf;
                if (!hayFold.includes(tf) && !hayDe.includes(td) && !hayFold.includes(td) && !(yr && (yr === tf || yr === td))) {
                  return false;
                }
              }
              return true;
            });
          } else {
            entries = [];
          }
          if (activeGenreIdStr !== "all" && entries.length > 0) {
            const activeGenreNum = Number(activeGenreIdStr);
            const activeGenreLow = activeGenreName.toLowerCase();
            entries = entries.filter(e => {
              const meta = (e && e.meta && typeof e.meta === "object") ? e.meta : {};
              const gIds = Array.isArray(meta.genre_ids) ? meta.genre_ids : [];
              if (activeGenreNum > 0 && gIds.some(g => Number(g) === activeGenreNum)) return true;
              if (!activeGenreLow) return false;
              const gStr = Array.isArray(meta.genres)
                ? meta.genres.map(g => (g && typeof g === "object" ? (g.name || "") : String(g || ""))).join(", ").toLowerCase()
                : String(meta.genres || "").toLowerCase();
              return gStr.includes(activeGenreLow);
            });
          }
          if (requirePlayableSources && entries.length > 0 && typeof hasTelePortV1PlayableSourcesClient === "function") {
            entries = entries.filter(e => hasTelePortV1PlayableSourcesClient(e));
          }
          if (userFilterMatcher && entries.length > 0) {
            entries = entries.filter(e => {
              const eTc =
                e.media_type === "tv" ||
                String(e.media_id || "").startsWith("tv_") ||
                String(e.media_id || "").startsWith("s_")
                  ? "s"
                  : "m";
              return userFilterMatcher(e, eTc);
            });
          }
          if (sortMode !== "default" && entries.length > 1) {
            entries = entries.slice();
            sortTelePortV1RawEntriesClient(entries, sortMode, state && state.mode);
          }
          _tpV1SearchResultCache = { key: cacheKey, entries };
        }
        const totalResults = entries.length;
        if (totalResults === 0) return emptyRes;
        const totalPages = Math.max(1, Math.ceil(totalResults / safePageSize));
        if (startIdx >= totalResults) {
          return { items: [], totalResults, totalPages, hasMore: false, pageNum: safePage, pageSize: safePageSize };
        }
        const pageSlice = entries.slice(startIdx, startIdx + safePageSize);
        const uiItems = pageSlice
          .map(e => convertTelePortV1CatalogEntryToUiItemClient(e, safePage))
          .filter(Boolean);
        return {
          items: uiItems,
          totalResults,
          totalPages,
          hasMore: (startIdx + pageSlice.length) < totalResults,
          pageNum: safePage,
          pageSize: safePageSize
        };
      }
      window.getPaginatedTelePortV1SearchPageClient = getPaginatedTelePortV1SearchPageClient;

      function getMatchingTelePortV1SearchItemsClient(query, searchScope, sort, bypass, pageNum = 1, pageSize = TELEPORT_V1_PAGE_SIZE, opts = null) {
        return getPaginatedTelePortV1SearchPageClient(query, searchScope, sort, bypass, pageNum, pageSize, opts).items;
      }
      window.getMatchingTelePortV1SearchItemsClient = getMatchingTelePortV1SearchItemsClient;

      function normalizeLocalSearchFoldClient(str) {
        return String(str || "")
          .normalize("NFKD")
          .replace(/[\\u0300-\\u036f]/g, "")
          .toLowerCase()
          .replace(/\\s+/g, " ")
          .trim();
      }

      function normalizeLocalSearchGermanClient(str) {
        return String(str || "")
          .toLowerCase()
          .replace(/ä/g, "ae")
          .replace(/ö/g, "oe")
          .replace(/ü/g, "ue")
          .replace(/ß/g, "ss")
          .normalize("NFKD")
          .replace(/[\\u0300-\\u036f]/g, "")
          .replace(/\\s+/g, " ")
          .trim();
      }

      const QUALITY_FILTER_OPTIONS_CLIENT = [
        { id: "", label: "Alle Qualitäten", shortLabel: "Qualität" },
        { id: "4k", label: "4K / UHD", shortLabel: "4K / UHD" },
        { id: "1080p", label: "1080p Full HD", shortLabel: "1080p" },
        { id: "720p", label: "720p HD", shortLabel: "720p" },
        { id: "sd", label: "SD / Sonstige", shortLabel: "SD" }
      ];
      window.QUALITY_FILTER_OPTIONS_CLIENT = QUALITY_FILTER_OPTIONS_CLIENT;

      function normalizeQuickQualityKeyClient(rawVal) {
        const v = String(rawVal || "").trim().toLowerCase();
        if (v === "4k" || v === "2160p" || v === "uhd") return "4k";
        if (v === "1080p" || v === "fhd" || v === "fullhd") return "1080p";
        if (v === "720p" || v === "hd") return "720p";
        if (v === "sd" || v === "480p" || v === "other") return "sd";
        return "";
      }
      window.normalizeQuickQualityKeyClient = normalizeQuickQualityKeyClient;

      function getActiveQuickQualityClient(settingsObj) {
        const s = (settingsObj && typeof settingsObj === "object") ? settingsObj : (state && state.settings ? state.settings : {});
        const explicit = normalizeQuickQualityKeyClient(s.quickFilterQuality || "");
        if (explicit) return explicit;
        return s.quickFilter4k ? "4k" : "";
      }
      window.getActiveQuickQualityClient = getActiveQuickQualityClient;

      function getQuickQualityDisplayLabelClient(qKey, shortForm) {
        const k = normalizeQuickQualityKeyClient(qKey);
        const opt = QUALITY_FILTER_OPTIONS_CLIENT.find(o => o.id === k) || QUALITY_FILTER_OPTIONS_CLIENT[0];
        return shortForm ? opt.shortLabel : opt.label;
      }
      window.getQuickQualityDisplayLabelClient = getQuickQualityDisplayLabelClient;

      function collectEntryQualityTokensClient(entry) {
        if (!entry || typeof entry !== "object") return [];
        const meta = (entry.meta && typeof entry.meta === "object") ? entry.meta : {};
        const raw = [];
        if (typeof extractTelePortV1QualityBadgesClient === "function") {
          const qb = extractTelePortV1QualityBadgesClient(entry);
          if (Array.isArray(qb)) raw.push(...qb);
        }
        if (meta.resolution) raw.push(String(meta.resolution));
        if (meta.quality) raw.push(String(meta.quality));
        if (Array.isArray(meta.resolutions)) raw.push(...meta.resolutions.map(String));
        if (Array.isArray(meta.qualities)) raw.push(...meta.qualities.map(String));
        if (Array.isArray(meta.badges)) raw.push(...meta.badges.map(String));
        const tokens = [];
        for (let i = 0; i < raw.length; i++) {
          const parts = String(raw[i] || "").split(/[|,;/]+/);
          for (let j = 0; j < parts.length; j++) {
            const t = parts[j].trim();
            if (t) tokens.push(t);
          }
        }
        return tokens;
      }

      function collectEntryQualityPoolStrClient(entry) {
        return collectEntryQualityTokensClient(entry).join(" ");
      }

      function entryMatchesQuick4kClient(entry) {
        if (!entry || typeof entry !== "object") return false;
        const meta = (entry.meta && typeof entry.meta === "object") ? entry.meta : {};
        if (meta.is_4k === true) return true;
        return collectEntryQualityTokensClient(entry).some(t => /(?:^|\\b)(?:4k|2160p|uhd)(?:\\b|$)/i.test(t));
      }
      window.entryMatchesQuick4kClient = entryMatchesQuick4kClient;

      function entryMatchesQuickQualityClient(entry, qualityKey) {
        const k = normalizeQuickQualityKeyClient(qualityKey);
        if (!k) return true;
        if (!entry || typeof entry !== "object") return false;
        if (k === "4k") return entryMatchesQuick4kClient(entry);
        const tokens = collectEntryQualityTokensClient(entry);
        if (k === "1080p") {
          return tokens.some(t => /(?:1080p|\\bfhd\\b|full\\s*hd)/i.test(t));
        }
        if (k === "720p") {
          return tokens.some(t => /720p/i.test(t) || /^hd$/i.test(t));
        }
        if (k === "sd") {
          return tokens.some(t => /(?:480p|576p|360p|\\bdvd\\b|\\bsd\\b|xvid|divx|\\bcam\\b)/i.test(t));
        }
        return true;
      }
      window.entryMatchesQuickQualityClient = entryMatchesQuickQualityClient;

      function doesItemMatchLocalStreamFiltersClient(item, fallbackType, opts) {
        if (!item || typeof item !== "object" || !item.id) return null;
        const isTv = item.typeCode === "s" || item.media_type === "tv" || item.media_type === "s" || (!item.typeCode && !item.media_type && fallbackType === "s");
        const tc = isTv ? "s" : "m";
        const v1Lookup = typeof lookupTelePortV1CatalogEntryClient === "function"
          ? lookupTelePortV1CatalogEntryClient(tc, item.id)
          : null;
        if (!v1Lookup || !v1Lookup.entry) return null;
        const entry = v1Lookup.entry;
        const cfg = (opts && typeof opts === "object") ? opts : {};
        const reqPlayable = cfg.requireVip !== false;
        if (reqPlayable && typeof hasTelePortV1PlayableSourcesClient === "function" && !hasTelePortV1PlayableSourcesClient(entry)) {
          return null;
        }
        const qKey = normalizeQuickQualityKeyClient(cfg.quality || "");
        if (qKey && !entryMatchesQuickQualityClient(entry, qKey)) return null;
        if (cfg.onlyDe && !entryMatchesQuickGermanClient(entry)) return null;
        if (typeof window.isKidsProfileActiveClient === "function" && window.isKidsProfileActiveClient()) {
          if (typeof window.isMediaAllowedByActiveProfileClient === "function" && !window.isMediaAllowedByActiveProfileClient(entry, tc, entry.tmdb_id)) {
            return null;
          }
        }
        return typeof enrichUiItemWithTelePortV1BadgeClient === "function"
          ? enrichUiItemWithTelePortV1BadgeClient(item, tc)
          : item;
      }
      window.doesItemMatchLocalStreamFiltersClient = doesItemMatchLocalStreamFiltersClient;

      const TP_OWNED_PLATFORMS_STORAGE_KEY = "tma_owned_platforms_v1";

      function hasVipCatalogUnlockedForDefaultClient() {
        const count = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
        if (count > 0) return true;
        if (typeof hasCatalogKeyVipClient === "function" && hasCatalogKeyVipClient()) return true;
        return false;
      }
      window.hasVipCatalogUnlockedForDefaultClient = hasVipCatalogUnlockedForDefaultClient;

      function isOwnedPlatformsConfiguredClient() {
        if (state && state.settings && state.settings.ownedPlatformsConfigured === true) return true;
        if (state && state.settings && Array.isArray(state.settings.ownedPlatforms) && state.settings.ownedPlatforms.length > 0) return true;
        try {
          if (localStorage.getItem(TP_OWNED_PLATFORMS_STORAGE_KEY) !== null) return true;
        } catch (_e) {}
        return false;
      }
      window.isOwnedPlatformsConfiguredClient = isOwnedPlatformsConfiguredClient;

      function normalizeOwnedSubscriptionListClient(rawList) {
        const normFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v => String(v || "").trim().toLowerCase());
        const validIds = new Set(Array.isArray(PLATFORM_OPTIONS_CLIENT) ? PLATFORM_OPTIONS_CLIENT.map(p => p.id) : []);
        const vipCap = Boolean(
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          hasVipCatalogUnlockedForDefaultClient()
        );
        const out = [];
        const seen = new Set();
        let hasVip = false;
        (Array.isArray(rawList) ? rawList : []).forEach(v => {
          const id = normFn(v);
          if (!id || seen.has(id)) return;
          if (id === "vip") {
            if (vipCap) {
              hasVip = true;
              seen.add("vip");
            }
            return;
          }
          if (validIds.size === 0 || validIds.has(id)) {
            seen.add(id);
            out.push(id);
          }
        });
        return hasVip ? ["vip", ...out] : out;
      }

      function getOwnedPlatformsClient() {
        let rawList = null;
        if (state && state.settings && (state.settings.ownedPlatformsConfigured === true || (Array.isArray(state.settings.ownedPlatforms) && state.settings.ownedPlatforms.length > 0))) {
          rawList = Array.isArray(state.settings.ownedPlatforms) ? state.settings.ownedPlatforms : [];
        } else {
          try {
            const stored = localStorage.getItem(TP_OWNED_PLATFORMS_STORAGE_KEY);
            if (stored !== null) {
              const parsed = JSON.parse(stored);
              if (Array.isArray(parsed)) rawList = parsed;
            }
          } catch (_e) {}
        }
        const canUseVipOwned = Boolean(
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          hasVipCatalogUnlockedForDefaultClient()
        );
        if (rawList === null) {
          // Automatischer Standard: Sobald der VIP-Katalog entschlüsselt ist, gilt VIP automatisch als Standard-Abo!
          return canUseVipOwned ? ["vip"] : [];
        }
        const normalizedOwned = normalizeOwnedSubscriptionListClient(rawList);
        return canUseVipOwned ? normalizedOwned : normalizedOwned.filter(id => id !== "vip");
      }
      window.getOwnedPlatformsClient = getOwnedPlatformsClient;

      function saveOwnedPlatformsClient(nextList) {
        const clean = normalizeOwnedSubscriptionListClient(nextList);
        const s = (state && state.settings) ? state.settings : (state.settings = {});
        s.ownedPlatforms = clean;
        s.ownedPlatformsConfigured = true;
        try {
          // Immer speichern (auch "[]"), damit bewusstes Abwählen von VIP dauerhaft gemerkt wird!
          localStorage.setItem(TP_OWNED_PLATFORMS_STORAGE_KEY, JSON.stringify(clean));
          localStorage.removeItem("tma_cached_settings");
        } catch (_e) {}
        return clean;
      }
      window.saveOwnedPlatformsClient = saveOwnedPlatformsClient;

      function arePlatformListsEqualClient(a, b) {
        const normFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v => String(v || "").trim().toLowerCase());
        const sa = Array.from(new Set((Array.isArray(a) ? a : []).map(normFn).filter(Boolean))).sort();
        const sb = Array.from(new Set((Array.isArray(b) ? b : []).map(normFn).filter(Boolean))).sort();
        if (sa.length !== sb.length) return false;
        for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return false;
        return true;
      }
      window.arePlatformListsEqualClient = arePlatformListsEqualClient;

      function applyOwnedPlatformsSelectionToSettingsClient(ownedList, targetSettings) {
        const normFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v => String(v || "").trim().toLowerCase());
        const s = (targetSettings && typeof targetSettings === "object")
          ? targetSettings
          : ((state && state.settings) ? state.settings : (state.settings = {}));
        const cleanOwned = normalizeOwnedSubscriptionListClient(ownedList);
        const hasVip = cleanOwned.includes("vip");
        const streamPlats = cleanOwned.filter(id => id !== "vip");
        s.ownedPlatforms = cleanOwned;
        if (hasVip && streamPlats.length === 0) {
          s.onlyVipStreams = true;
          s.ownedVipUnion = false;
          s.includedPlatforms = [];
        } else if (hasVip && streamPlats.length > 0) {
          s.onlyVipStreams = false;
          s.ownedVipUnion = true;
          s.includedPlatforms = streamPlats.slice();
        } else {
          s.onlyVipStreams = false;
          s.ownedVipUnion = false;
          s.includedPlatforms = streamPlats.slice();
        }
        s.excludedPlatforms = (Array.isArray(s.excludedPlatforms) ? s.excludedPlatforms : [])
          .map(normFn)
          .filter(x => x && !streamPlats.includes(x));
        s.filtersActive = true;
        return cleanOwned;
      }
      window.applyOwnedPlatformsSelectionToSettingsClient = applyOwnedPlatformsSelectionToSettingsClient;

      function isCurrentSettingsMatchingOwnedStandardClient(settingsObj) {
        const owned = getOwnedPlatformsClient();
        if (owned.length === 0) return false;
        const s = (settingsObj && typeof settingsObj === "object")
          ? settingsObj
          : ((state && state.settings) || {});
        const normFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v => String(v || "").trim().toLowerCase());
        const inc = (Array.isArray(s.includedPlatforms) ? s.includedPlatforms : []).map(normFn).filter(Boolean);
        const hasVip = owned.includes("vip");
        const streamPlats = owned.filter(id => id !== "vip");
        if (hasVip && streamPlats.length === 0) {
          return Boolean(s.onlyVipStreams && inc.length === 0);
        }
        if (hasVip && streamPlats.length > 0) {
          return Boolean(!s.onlyVipStreams && s.ownedVipUnion && arePlatformListsEqualClient(inc, streamPlats));
        }
        return Boolean(!s.onlyVipStreams && !s.ownedVipUnion && arePlatformListsEqualClient(inc, streamPlats));
      }
      window.isCurrentSettingsMatchingOwnedStandardClient = isCurrentSettingsMatchingOwnedStandardClient;

      function formatOwnedStandardDropdownLabelClient(ownedList) {
        const rawList = Array.isArray(ownedList) ? ownedList : getOwnedPlatformsClient();
        const canUseVipOwned = Boolean(
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          hasVipCatalogUnlockedForDefaultClient()
        );
        const list = canUseVipOwned ? rawList : rawList.filter(id => id !== "vip");
        if (list.length === 0) return "Alle Anbieter";
        const lblFor = (id) => {
          if (id === "vip") return "VIP";
          const pl = Array.isArray(PLATFORM_OPTIONS_CLIENT) ? PLATFORM_OPTIONS_CLIENT.find(p => p && p.id === id) : null;
          if (pl && pl.shortLabel) return pl.shortLabel;
          return typeof getPlatformDisplayLabelClient === "function" ? getPlatformDisplayLabelClient(id) : id;
        };
        if (list.length === 1) return "Meine Abos (" + lblFor(list[0]) + ")";
        if (list.length === 2) return "Meine Abos (" + lblFor(list[0]) + " + " + lblFor(list[1]) + ")";
        return "Meine Abos (" + list.length + ")";
      }
      window.formatOwnedStandardDropdownLabelClient = formatOwnedStandardDropdownLabelClient;

      function applyOwnedPlatformsDefaultIfUnsetClient(forceApply) {
        const owned = getOwnedPlatformsClient();
        const s = (state && state.settings) ? state.settings : (state.settings = {});
        s.ownedPlatforms = owned;
        if (owned.length === 0) return false;
        if (!forceApply && window._tpProviderExplicitOverride) return false;
        const curInc = Array.isArray(s.includedPlatforms) ? s.includedPlatforms : [];
        const hasNoActiveProviderYet = !Boolean(s.onlyVipStreams) && !Boolean(s.ownedVipUnion) && curInc.length === 0;
        if (forceApply || hasNoActiveProviderYet) {
          applyOwnedPlatformsSelectionToSettingsClient(owned, s);
          return true;
        }
        return false;
      }
      window.applyOwnedPlatformsDefaultIfUnsetClient = applyOwnedPlatformsDefaultIfUnsetClient;

      async function toggleOwnedPlatformInProfileClient(platId) {
        const normFn = typeof normalizePlatformIdClient === "function"
          ? normalizePlatformIdClient
          : (v => String(v || "").trim().toLowerCase());
        const pid = normFn(platId);
        if (!pid) return;
        const cur = getOwnedPlatformsClient();
        const exists = cur.includes(pid);
        const next = exists ? cur.filter(x => x !== pid) : [...cur, pid];
        const saved = saveOwnedPlatformsClient(next);
        window._tpProviderExplicitOverride = false;
        const s = state.settings || (state.settings = {});
        applyOwnedPlatformsSelectionToSettingsClient(saved, s);
        window._tpLocalFilterSeq = (Number(window._tpLocalFilterSeq || 0) + 1);
        _tpV1DiscoverResultCache = { key: "", entries: [] };
        _tpV1SearchResultCache = { key: "", entries: [] };
        if (typeof scheduleDebouncedSettingsPersistClient === "function") {
          scheduleDebouncedSettingsPersistClient({ action: "set_owned_platforms" }, 900);
        }
        if (typeof showHudToast === "function") {
          const label = pid === "vip"
            ? "VIP-Katalog"
            : (typeof getPlatformDisplayLabelClient === "function" ? getPlatformDisplayLabelClient(pid) : pid);
          showHudToast(exists
            ? (label + " aus deinen Standard-Abos entfernt")
            : (label + " als Standard-Abo gespeichert"));
        }
        if (state.currentView === "settings" && typeof loadSettingsView === "function") {
          await loadSettingsView(true);
        } else {
          renderQuickFilterPillsBarClient();
          if (state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
            await runSearch(false, state.searchQuery, state.searchScope || "all", false, 1);
          } else if (typeof loadDiscover === "function") {
            await loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1);
          }
        }
      }
      window.toggleOwnedPlatformInProfileClient = toggleOwnedPlatformInProfileClient;

      async function saveCurrentProvidersAsOwnedStandardClient() {
        const s = state.settings || (state.settings = {});
        const curInc = Array.isArray(s.includedPlatforms) ? s.includedPlatforms.slice() : [];
        const canUseVipOwned = Boolean(
          (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
          hasVipCatalogUnlockedForDefaultClient()
        );
        if (canUseVipOwned && (s.onlyVipStreams || s.ownedVipUnion)) curInc.unshift("vip");
        const saved = saveOwnedPlatformsClient(curInc);
        window._tpProviderExplicitOverride = false;
        applyOwnedPlatformsSelectionToSettingsClient(saved, s);
        if (typeof scheduleDebouncedSettingsPersistClient === "function") {
          scheduleDebouncedSettingsPersistClient({ action: "set_owned_platforms" }, 800);
        }
        renderQuickFilterPillsBarClient();
        if (typeof showHudToast === "function") {
          showHudToast(saved.length > 0
            ? (formatOwnedStandardDropdownLabelClient(saved) + " als Standard gespeichert")
            : "Standard-Abos zurückgesetzt (Alle Anbieter)");
        }
      }
      window.saveCurrentProvidersAsOwnedStandardClient = saveCurrentProvidersAsOwnedStandardClient;

      async function setQuickQualityFilterClient(qVal) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        if (typeof window.bumpLocalSearchGenClient === "function") window.bumpLocalSearchGenClient();
        const s = (state && state.settings) ? state.settings : (state.settings = {});
        const normQ = normalizeQuickQualityKeyClient(qVal);
        s.quickFilterQuality = normQ;
        s.quickFilter4k = normQ === "4k";
        s.filtersActive = true;
        state.bypassFilters = false;
        if (typeof sanitizeSortForCurrentContextClient === "function") {
          state.sort = sanitizeSortForCurrentContextClient(state.sort);
        }
        window._tpLocalFilterSeq = (Number(window._tpLocalFilterSeq || 0) + 1);
        _tpV1DiscoverResultCache = { key: "", entries: [] };
        _tpV1SearchResultCache = { key: "", entries: [] };
        try { localStorage.removeItem("tma_cached_settings"); } catch (_lsErr) {}
        renderQuickFilterPillsBarClient();
        if (state.currentView === "settings" && typeof loadSettingsView === "function") {
          await loadSettingsView(true);
        } else if (state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
          await runSearch(false, state.searchQuery, state.searchScope || "all", false, 1);
        } else if (typeof loadDiscover === "function") {
          await loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1);
        }
      }
      window.setQuickQualityFilterClient = setQuickQualityFilterClient;

      async function cycleQuickQualityFilterClient() {
        const cur = getActiveQuickQualityClient(state && state.settings);
        const order = ["", "4k", "1080p", "720p", "sd"];
        const idx = order.indexOf(cur);
        const next = order[(idx + 1) % order.length];
        await setQuickQualityFilterClient(next);
      }
      window.cycleQuickQualityFilterClient = cycleQuickQualityFilterClient;

      function entryMatchesQuickGermanClient(entry) {
        if (!entry || typeof entry !== "object") return false;
        const meta = (entry.meta && typeof entry.meta === "object") ? entry.meta : {};
        const langPool = [];
        if (Array.isArray(meta.languages)) langPool.push(meta.languages.join(" "));
        else if (meta.languages) langPool.push(String(meta.languages));
        if (Array.isArray(meta.audio_languages)) langPool.push(meta.audio_languages.join(" "));
        else if (meta.audio_languages) langPool.push(String(meta.audio_languages));
        if (Array.isArray(meta.badges)) langPool.push(meta.badges.join(" "));
        if (meta.original_language) langPool.push(String(meta.original_language));
        if (meta.quality) langPool.push(String(meta.quality));
        if (typeof extractTelePortV1QualityBadgesClient === "function") {
          const qb = extractTelePortV1QualityBadgesClient(entry);
          if (Array.isArray(qb) && qb.length > 0) langPool.push(qb.join(" "));
        }
        const joined = langPool.join(" ").trim();
        if (!joined) return false;
        return /(?:\\bde\\b|\\bger\\b|\\bdeu\\b|deutsch|german|\\bdl\\b|\\bml\\b)/i.test(joined);
      }
      window.entryMatchesQuickGermanClient = entryMatchesQuickGermanClient;

      // Synchronisiert aktive Filter-Pills, Topbar-Zähler und offene Filter-Seitenleiste (4K / Deutsch)
      function renderQuickFilterPillsBarClient() {
        const fm = document.getElementById("floatingFilterMount");
        if (fm && typeof buildFloatingFilterBarHtml === "function" && typeof tpMountSafeTemplateClient === "function") {
          const focusedInFilterMount = Boolean(
            typeof currentSpatialEl !== "undefined" &&
            currentSpatialEl &&
            fm.contains(currentSpatialEl)
          );
          const prevChipId = focusedInFilterMount ? (currentSpatialEl.id || "") : "";
          const prevChipOnclick = focusedInFilterMount ? (currentSpatialEl.getAttribute("onclick") || "") : "";
          const prevChipIdx = focusedInFilterMount
            ? Array.from(fm.querySelectorAll("button, .btn, .f-pill, select")).indexOf(currentSpatialEl)
            : -1;
          tpMountSafeTemplateClient(fm, buildFloatingFilterBarHtml());
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (focusedInFilterMount) {
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              const nextControls = Array.from(fm.querySelectorAll("button, .btn, .f-pill, select"));
              const restoredChip =
                (prevChipId ? document.getElementById(prevChipId) : null) ||
                (prevChipOnclick ? nextControls.find(el => el.getAttribute("onclick") === prevChipOnclick) : null) ||
                (prevChipIdx >= 0 && nextControls.length ? nextControls[Math.min(prevChipIdx, nextControls.length - 1)] : null) ||
                nextControls[0] ||
                null;
              if (restoredChip) {
                jumpSpatialFocus(restoredChip, false);
              }
            } else {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }
        } else if (typeof syncTopBarFilterIndicatorsClient === "function") {
          syncTopBarFilterIndicatorsClient();
        }
        if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
          renderFilterSidebarContent(false);
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }
      window.renderQuickFilterPillsBarClient = renderQuickFilterPillsBarClient;

      async function toggleQuickFilterPillClient(pillId) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
        if (typeof window.bumpLocalSearchGenClient === "function") window.bumpLocalSearchGenClient();
        const s = (state && state.settings) ? state.settings : (state.settings = {});
        if (pillId === "vip") {
          const nextVip = !Boolean(s.onlyVipStreams);
          if (typeof setDirectFilter === "function") {
            await setDirectFilter("vip_streams", "", nextVip ? "force_include" : "exclude");
          } else {
            s.onlyVipStreams = nextVip;
          }
          renderQuickFilterPillsBarClient();
          return;
        }
        if (pillId === "movies" || pillId === "series") {
          if (state.isSearchMode && state.searchQuery) {
            const targetScope = pillId === "movies" ? "movie" : "series";
            state.searchScope = state.searchScope === targetScope ? "all" : targetScope;
            renderQuickFilterPillsBarClient();
            await runSearch(Boolean(state.bypassFilters), state.searchQuery, state.searchScope, false, 1);
            return;
          }
          const targetType = pillId === "movies" ? "m" : "s";
          if (typeof switchType === "function" && (state.type !== targetType || state.currentView !== "discover")) {
            await switchType(targetType);
          }
          renderQuickFilterPillsBarClient();
          return;
        }
        if (pillId === "4k" || pillId === "de") {
          if (pillId === "4k") {
            const next4k = !Boolean(s.quickFilter4k);
            s.quickFilter4k = next4k;
            s.quickFilterQuality = next4k ? "4k" : "";
          }
          if (pillId === "de") s.quickFilterDe = !Boolean(s.quickFilterDe);
          s.filtersActive = true;
          state.bypassFilters = false;
          if (typeof sanitizeSortForCurrentContextClient === "function") {
            state.sort = sanitizeSortForCurrentContextClient(state.sort);
          }
          window._tpLocalFilterSeq = (Number(window._tpLocalFilterSeq || 0) + 1);
          _tpV1DiscoverResultCache = { key: "", entries: [] };
          _tpV1SearchResultCache = { key: "", entries: [] };
          try {
            localStorage.removeItem("tma_cached_settings");
          } catch (_lsErr) {}
          renderQuickFilterPillsBarClient();
          if (state.currentView === "settings" && typeof loadSettingsView === "function") {
            await loadSettingsView();
          } else if (state.isSearchMode && state.searchQuery) {
            await runSearch(false, state.searchQuery, state.searchScope || "all", false, 1);
          } else if (typeof loadDiscover === "function") {
            await loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1);
          }
        }
      }
      window.toggleQuickFilterPillClient = toggleQuickFilterPillClient;

      // Stale-While-Revalidate (0-ms-Start) & dezentes klickbares Delta-Sync Mini-Badge
      window._tpPendingDeltaSyncBadgeState = window._tpPendingDeltaSyncBadgeState || { upserted: 0, newlyAdded: 0, updated: 0, deleted: 0 };

      function renderDeltaSyncUpdateBadgeClient() {
        const mount = document.getElementById("tpDeltaSyncBadgeMount");
        if (!mount) return;
        const st = window._tpPendingDeltaSyncBadgeState || { upserted: 0, newlyAdded: 0, updated: 0, deleted: 0 };
        const count = Math.max(0, Number(st.upserted || 0));
        const newlyAdded = Math.max(0, Number(st.newlyAdded || 0));
        const updated = Math.max(0, Number(st.updated || 0));
        if (count <= 0) {
          tpClearElClient(mount);
          return;
        }
        let label = "";
        if (newlyAdded > 0 && updated === 0) {
          label = "+" + newlyAdded.toLocaleString("de-DE") + (newlyAdded === 1 ? " neuer Titel · Aktualisieren" : " neue Titel · Aktualisieren");
        } else if (newlyAdded > 0 && updated > 0) {
          label = "+" + newlyAdded.toLocaleString("de-DE") + " neue & " + updated.toLocaleString("de-DE") + " aktualisierte Titel · Anzeigen";
        } else if (updated > 0) {
          label = "Katalog aktualisiert (" + updated.toLocaleString("de-DE") + " Titel) · Aktualisieren";
        } else {
          label = "Katalog aktualisiert (" + count.toLocaleString("de-DE") + ") · Aktualisieren";
        }
        const btn = tpElClient("button", {
          type: "button",
          id: "tpDeltaSyncMiniBadge",
          "class": "tp-delta-sync-badge",
          title: "Neue Titel aus dem Hintergrund-Sync jetzt anzeigen"
        }, [
          tpElClient("span", { "class": "tp-delta-sync-pulse", "aria-hidden": "true" }),
          tpElClient("span", { text: label })
        ]);
        btn.addEventListener("click", () => {
          applyPendingDeltaSyncRefreshClient();
        });
        mount.replaceChildren(btn);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }
      window.renderDeltaSyncUpdateBadgeClient = renderDeltaSyncUpdateBadgeClient;

      function applyPendingDeltaSyncRefreshClient() {
        window._tpPendingDeltaSyncBadgeState = { upserted: 0, deleted: 0 };
        _tpV1DiscoverResultCache = { key: "", entries: [] };
        _tpV1SearchResultCache = { key: "", entries: [] };
        renderDeltaSyncUpdateBadgeClient();
        if (state.isSearchMode && state.searchQuery && typeof runSearch === "function") {
          runSearch(Boolean(state.bypassFilters), state.searchQuery, state.searchScope || "all", false, 1);
        } else if (state._v1OnlyDiscoverMode && !state.currentCompanyId && typeof getPaginatedTelePortV1DiscoverPageClient === "function") {
          // 0-Worker-Refresh direkt aus entschlüsselter IndexedDB
          const isOnlyVipRef = Boolean(!state.bypassFilters && state.settings && state.settings.onlyVipStreams);
          const freshLocal = getPaginatedTelePortV1DiscoverPageClient(
            state.type || "m",
            state.genreId || "all",
            state.sort || "default",
            Boolean(state.bypassFilters),
            1,
            TELEPORT_V1_PAGE_SIZE,
            { onlyPlayableSources: isOnlyVipRef }
          );
          if (freshLocal && Array.isArray(freshLocal.items)) {
            state.items = freshLocal.items;
            state.startPage = 1;
            state.page = 1;
            state.visibleCatalogPage = 1;
            state.totalPages = Math.max(1, Number(freshLocal.totalPages) || 1);
            state.totalResults = Math.max(freshLocal.items.length, Number(freshLocal.totalResults) || freshLocal.items.length);
            state.hasMorePages = Boolean(freshLocal.hasMore || (1 < state.totalPages));
            if (typeof rebuildHeroSlides === "function") rebuildHeroSlides(state.items);
            if (typeof renderDiscover === "function") renderDiscover();
          }
        } else if (typeof loadDiscover === "function") {
          loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", Boolean(state.bypassFilters), false, 1);
        }
        if (typeof showHudToast === "function") {
          showHudToast("✅ Katalog aktualisiert");
        }
      }
      window.applyPendingDeltaSyncRefreshClient = applyPendingDeltaSyncRefreshClient;

      function handleTelePortCatalogHydratedSwrClient(detail) {
        if (typeof window === "undefined" || typeof document === "undefined") return;
        const localCount = Number(detail?.catalogCount || 0) || (typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0);
        let appliedOwnedDefaultNow = false;
        if (localCount > 0 && !state.bypassFilters && typeof applyOwnedPlatformsDefaultIfUnsetClient === "function") {
          appliedOwnedDefaultNow = applyOwnedPlatformsDefaultIfUnsetClient(false);
        }
        if (typeof renderQuickFilterPillsBarClient === "function") {
          try { renderQuickFilterPillsBarClient(); } catch (_e) {}
        }
        if (localCount <= 0) return;
        if (window._tpHasInitialDeepLink) return;
        const hasRenderedRealCards = Boolean(document.querySelector("#resultsGridContainer .card"));
        if (hasRenderedRealCards) {
          if (typeof window.mountContinueWatchingRowClient === "function") {
            try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
          }
          if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
          // Falls der VIP-Katalog gerade erst nach dem ersten TMDB-Paint entschlüsselt wurde, einmalig sauber auf Meine Abos (VIP) wechseln:
          if (appliedOwnedDefaultNow && !window._tpProviderExplicitOverride && state.currentView === "discover" && !state.isSearchMode && typeof loadDiscover === "function") {
            try { loadDiscover(state.type || "m", state.genreId || "all", state.mode || "trend", state.sort || "default", false, false, 1); } catch (_ld) {}
          }
          return;
        }
        const targetType = state.type || "m";
        const isOnlyVipBoot = Boolean(!state.bypassFilters && state.settings && state.settings.onlyVipStreams);
        const v1BootPage = getPaginatedTelePortV1DiscoverPageClient(
          targetType,
          state.genreId || "all",
          state.sort || "default",
          Boolean(state.bypassFilters),
          1,
          TELEPORT_V1_PAGE_SIZE,
          { onlyPlayableSources: isOnlyVipBoot }
        );
        if (!v1BootPage || !Array.isArray(v1BootPage.items) || v1BootPage.items.length === 0) return;
        state.currentView = "discover";
        state.isSearchMode = false;
        state._v1OnlyDiscoverMode = true;
        state.items = v1BootPage.items;
        state.startPage = 1;
        state.page = 1;
        state.visibleCatalogPage = 1;
        state.totalPages = Math.max(1, Number(v1BootPage.totalPages) || 1);
        state.totalResults = Math.max(v1BootPage.items.length, Number(v1BootPage.totalResults) || v1BootPage.items.length);
        state.hasMorePages = Boolean(v1BootPage.hasMore || (1 < state.totalPages));
        window._tpSwrLocalBootRendered = true;
        if (typeof rebuildHeroSlides === "function") rebuildHeroSlides(state.items);
        if (typeof renderDiscover === "function") renderDiscover();
        if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
      }
      window.handleTelePortCatalogHydratedSwrClient = handleTelePortCatalogHydratedSwrClient;

      function gentlyRefreshDiscoverPageOneAfterV1SyncClient(ev) {
        _tpV1DiscoverResultCache = { key: "", entries: [] };
        _tpV1SearchResultCache = { key: "", entries: [] };
        if (typeof window === "undefined" || typeof document === "undefined") return;
        const detail = ev && ev.detail ? ev.detail : (ev && typeof ev === "object" && ev.syncResult ? ev : null);
        const syncRes = detail && detail.syncResult ? detail.syncResult : null;
        const deltaUpserted = Math.max(0, Number(syncRes && syncRes.upserted || 0));
        if (typeof renderQuickFilterPillsBarClient === "function") {
          try { renderQuickFilterPillsBarClient(); } catch (_qfe) {}
        }
        if (typeof window.mountContinueWatchingRowClient === "function") {
          try { window.mountContinueWatchingRowClient(); } catch (_cwe) {}
        }
        if (state.currentView !== "discover") return;
        if (document.getElementById("modalRoot")?.firstElementChild) return;

        // Stale-While-Revalidate: Wenn bereits Karten gerendert sind, UI NICHT ruckartig überschreiben —
        // nur bei echten Neuerungen (upserted > 0) dezentes klickbares Mini-Badge zeigen!
        const hasRenderedCards = Boolean(document.querySelector("#resultsGridContainer .card"));
        const hasMountedVipEmpty = Boolean(document.getElementById("tpVipEmptyLibraryCard"));
        const hasEpochOrDeletionChange = Boolean(
          syncRes && (syncRes.epochReset === true || Number(syncRes.deleted || 0) > 0)
        );
        if (hasRenderedCards && !hasMountedVipEmpty && !hasEpochOrDeletionChange) {
          if (deltaUpserted > 0 && syncRes && !syncRes._tpBadgeConsumed) {
            syncRes._tpBadgeConsumed = true;
            const deltaNew = Math.max(0, Number(syncRes.newlyAdded || 0));
            const deltaUpd = Math.max(0, Number(syncRes.updatedExisting || 0));
            window._tpPendingDeltaSyncBadgeState = window._tpPendingDeltaSyncBadgeState || { upserted: 0, newlyAdded: 0, updated: 0, deleted: 0 };
            window._tpPendingDeltaSyncBadgeState.upserted = Number(window._tpPendingDeltaSyncBadgeState.upserted || 0) + deltaUpserted;
            window._tpPendingDeltaSyncBadgeState.newlyAdded = Number(window._tpPendingDeltaSyncBadgeState.newlyAdded || 0) + deltaNew;
            window._tpPendingDeltaSyncBadgeState.updated = Number(window._tpPendingDeltaSyncBadgeState.updated || 0) + (deltaNew === 0 && deltaUpd === 0 ? deltaUpserted : deltaUpd);
            renderDeltaSyncUpdateBadgeClient();
          }
          return;
        }
        if (hasEpochOrDeletionChange && typeof loadDiscover === "function") {
          try { loadDiscover(state.type, state.genreId, state.mode, state.sort); } catch (_de) {}
          return;
        }

        const currentList = Array.isArray(state.items) ? state.items : [];
        const fallbackType = state.type || "m";
        const isOnlyVipSyncNow = Boolean(!state.bypassFilters && state.settings && state.settings.onlyVipStreams);
        let changed = false;
        const enrichedList = currentList.map(it => {
          if (!it || !it.id) return it;
          const tCode = (it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : (it.typeCode === "m" || it.media_type === "movie" ? "m" : fallbackType);
          const next = enrichUiItemWithTelePortV1BadgeClient(it, tCode);
          if (next !== it && (
            Boolean(next.hasVipStreams) !== Boolean(it.hasVipStreams) ||
            String(next.vipQuality || "") !== String(it.vipQuality || "") ||
            Boolean(next.isTelePortV1Catalog) !== Boolean(it.isTelePortV1Catalog)
          )) {
            changed = true;
          }
          return next;
        });

        if (state.isSearchMode && state.searchQuery) {
          let nextItems = enrichedList;
          const shouldPopulateV1Search = Boolean(
            isOnlyVipSyncNow ||
            state._v1OnlySearchMode ||
            enrichedList.length === 0
          );
          if (shouldPopulateV1Search && Number(state.page || 1) === 1) {
            const v1SearchPage = getPaginatedTelePortV1SearchPageClient(
              state.searchQuery,
              state.searchScope || "all",
              state.sort || "default",
              Boolean(state.bypassFilters),
              1,
              TELEPORT_V1_PAGE_SIZE,
              { onlyPlayableSources: isOnlyVipSyncNow }
            );
            const v1SearchHits = v1SearchPage.items || [];
            if (v1SearchHits.length > 0) {
              const existingKeys = new Set(
                enrichedList
                  .filter(it => it && it.id)
                  .map(it => ((it.typeCode === "s" || it.media_type === "tv" || it.media_type === "s") ? "s" : "m") + "_" + Number(it.id))
              );
              const addedHits = v1SearchHits.filter(vIt => !existingKeys.has((vIt.typeCode || "m") + "_" + Number(vIt.id)));
              if (addedHits.length > 0) {
                nextItems = isOnlyVipSyncNow ? v1SearchHits : [...addedHits, ...enrichedList];
                if (enrichedList.length === 0 || isOnlyVipSyncNow) state._v1OnlySearchMode = true;
                changed = true;
              }
              const nextTotPages = Math.max(Number(state.totalPages) || 1, v1SearchPage.totalPages);
              const nextTotRes = Math.max(nextItems.length, Number(state.totalResults) || 0, v1SearchPage.totalResults);
              const nextHasMore = Boolean(state.hasMorePages || v1SearchPage.hasMore || (1 < nextTotPages));
              if (nextTotPages !== Number(state.totalPages || 1) || nextTotRes !== Number(state.totalResults || 0) || nextHasMore !== Boolean(state.hasMorePages)) {
                changed = true;
              }
              state.totalPages = nextTotPages;
              state.totalResults = nextTotRes;
              state.hasMorePages = nextHasMore;
            }
          }
          if (!changed) return;
          state.items = nextItems;
          renderDiscover("🔍 Live-Suche: " + state.searchQuery);
          return;
        }

        let nextItems = enrichedList;
        const shouldUseV1ListDirectly = Boolean(
          !state.currentCompanyId && (
            isOnlyVipSyncNow ||
            state._v1OnlyDiscoverMode ||
            enrichedList.length === 0
          )
        );
        if (shouldUseV1ListDirectly && Number(state.page || 1) === 1) {
          const v1Page = getPaginatedTelePortV1DiscoverPageClient(
            state.type || "m",
            state.genreId || "all",
            state.sort || "default",
            Boolean(state.bypassFilters),
            1,
            TELEPORT_V1_PAGE_SIZE,
            { onlyPlayableSources: isOnlyVipSyncNow }
          );
          const v1Items = v1Page.items || [];
          if (v1Items.length > 0) {
            nextItems = v1Items;
            state._v1OnlyDiscoverMode = true;
            state.totalPages = Math.max(1, v1Page.totalPages);
            state.totalResults = Math.max(v1Items.length, v1Page.totalResults);
            state.hasMorePages = Boolean(v1Page.hasMore || (1 < state.totalPages));
            changed = true;
          }
        }
        if (!changed) return;
        state.items = nextItems;
        if (Number(state.page || 1) === 1) rebuildHeroSlides(state.items);
        renderDiscover();
        if (typeof dismissBootSplashscreen === "function") dismissBootSplashscreen();
      }
      window.__onTelePortV1CatalogSynced = gentlyRefreshDiscoverPageOneAfterV1SyncClient;
      if (typeof window !== "undefined" && !window._tpV1SyncListenerBound) {
        window._tpV1SyncListenerBound = true;
        window.addEventListener("tp:v1-catalog-synced", gentlyRefreshDiscoverPageOneAfterV1SyncClient);
      }

      function getPlayableMovieFilesForHeroClient(d) {
        const allRawFiles = Array.isArray(d?.files) ? d.files.filter(f => f && f.telegram_file_id) : [];
        const isArch = (f) => Boolean(
          f.is_download_only || f.isArchive || f.type === "archive" ||
          /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$|\\.(?:7z|zip|rar)\\.\\d{3}$/i.test(String(f.raw_filename || f.file_name || "")) ||
          String(f.codec || "").toUpperCase() === "RAR"
        );
        const playable = allRawFiles.filter(f => !isArch(f));
        if (playable.length > 0) return playable;
        const v1Lookup = d && d.id ? lookupTelePortV1CatalogEntryClient(d.typeCode || "m", d.id) : null;
        if (v1Lookup && (d.typeCode || "m") === "m") {
          const qual = d.vipQuality || (Array.isArray(v1Lookup.entry?.quality_badges) && v1Lookup.entry.quality_badges[0]) || "1080p";
          return [{
            telegram_file_id: "tpv1:" + v1Lookup.mediaId,
            quality: qual,
            codec: "E2E",
            tags: "TelePort V1 Direkt-Stream",
            versionLabel: "TelePort V1 Direkt-Stream",
            _isTelePortV1Synthetic: true,
            _tpV1MediaId: v1Lookup.mediaId
          }];
        }
        return playable;
      }

      function getSeriesVersionProfilesForHeroClient(d) {
        const files = Array.isArray(d?.allStreamFiles) && d.allStreamFiles.length > 0
          ? d.allStreamFiles
          : (Array.isArray(d?.files) ? d.files : []);
        const map = new Map();
        for (const f of files) {
          if (!f || f.is_download_only || f.isDownloadOnly) continue;
          const vLbl = String(f.versionLabel || f.version_label || cleanUserVisibleStreamTagsClient(f.tags || "") || "Originalfassung").trim() || "Originalfassung";
          const qLbl = String(f.quality || "1080p").trim() || "1080p";
          const key = qLbl + " · " + vLbl;
          map.set(key, (map.get(key) || 0) + 1);
        }
        if (map.size === 0 && Array.isArray(d?.availableVersions)) {
          for (const v of d.availableVersions) {
            if (!v) continue;
            const key = (d.vipQuality || "1080p") + " · " + String(v).trim();
            map.set(key, 1);
          }
        }
        return Array.from(map.entries()).map(([key, count]) => ({ key, count }));
      }

      function onDetailHeroVersionChangeClient(selectEl) {
        if (!selectEl || !state.activeDetails) return;
        const val = String(selectEl.value || "");
        const d = state.activeDetails;
        const type = d.typeCode || "m";
        state.activeDetails._selectedHeroVersionValue = val;
        if (type === "s") {
          const curSeason = Number(state.activeDetails._activeLoadedSeason ?? d.firstVipSeason ?? 1);
          selectSeasonPreferredProfileClient(d.id, curSeason, val || "auto");
        }
      }

      function triggerDetailHeroPrimaryPlayClient() {
        const d = state.activeDetails;
        if (!d) return;
        const type = d.typeCode || "m";
        const v1Lookup = lookupTelePortV1CatalogEntryClient(type, d.id);
        const vipAllowed = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || Boolean(v1Lookup);
        if (!vipAllowed) {
          const poster = resolvePosterUrlClient(d.poster_path, "w342", d.external_poster_url || "");
          playInstantTrailerFromCard(null, type, d.id, d.title, poster);
          return;
        }
        const selectEl = document.getElementById("detailHeroVersionSelect");
        const selectedVal = selectEl ? String(selectEl.value || "0") : String(d._selectedHeroVersionValue || "0");

        if (type === "m") {
          const movieFiles = getPlayableMovieFilesForHeroClient(d);
          if (movieFiles.length === 0) {
            if (v1Lookup) {
              requestTelegramStream("tpv1:" + v1Lookup.mediaId, d.title, "auto", {
                useTelePortV1Sources: true,
                typeCode: "m",
                tmdbId: Number(d.id),
                season: 0,
                episode: 0
              });
              return;
            }
            if (typeof scrollToDetailBelowFoldClient === "function") {
              scrollToDetailBelowFoldClient(null, "detailStreamsSection");
            } else {
              const seasonSec = document.getElementById("detailStreamsSection");
              if (seasonSec) seasonSec.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
            }
            return;
          }
          const idx = Math.max(0, Math.min(movieFiles.length - 1, Number(selectedVal) || 0));
          const f = movieFiles[idx] || movieFiles[0];
          if (String(f.telegram_file_id || "").startsWith("tpv1:")) {
            requestTelegramStream(f.telegram_file_id, d.title, f.quality || "auto", {
              useTelePortV1Sources: true,
              typeCode: "m",
              tmdbId: Number(d.id),
              season: 0,
              episode: 0
            });
            return;
          }
          const sizeLabel = formatFileSizeClient(f.file_size);
          const partLabel = normalizeClientPartLabel(f.part, f.raw_filename || "");
          const tagsLabel = cleanUserVisibleStreamTagsClient(f.tags || f.versionLabel || f.version_label || "");
          const heroHasDirectKeys = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
          const heroHasLocalKey = typeof hasLocalLiveAppKeyClient === "function" ? hasLocalLiveAppKeyClient() : Boolean(window.TelePortNative);
          const heroUseDirect = Boolean(v1Lookup && heroHasLocalKey && (heroHasDirectKeys || Boolean(window.TelePortNative)));
          requestTelegramStream(
            f.telegram_file_id,
            d.title + (partLabel ? " (" + partLabel + ")" : ""),
            f.quality || "1080p",
            {
              fileSize: sizeLabel,
              tags: tagsLabel,
              typeCode: "m",
              tmdbId: Number(d.id),
              deliveryMode: heroUseDirect ? "direct" : "bot"
            }
          );
          return;
        }

        // Serie: Spiele gespeicherte Fortschritts-Folge oder erste verfügbare Folge in der gewählten Version ab
        const prog = getSeriesProgress(d.id);
        const seasonCacheBelongsToSeries = typeof activeSeasonCacheSeriesId !== "undefined" && activeSeasonCacheSeriesId !== null && Number(activeSeasonCacheSeriesId) === Number(d.id);
        const episodes = (seasonCacheBelongsToSeries && Array.isArray(activeSeasonCacheEpisodes)) ? activeSeasonCacheEpisodes : [];
        let targetEp = null;
        const loadedSeasonNum = Number(
          (seasonCacheBelongsToSeries && typeof activeSeasonCacheSeason !== "undefined" && activeSeasonCacheSeason !== null)
            ? activeSeasonCacheSeason
            : (d._activeLoadedSeason ?? d.firstVipSeason ?? 1)
        );
        if (prog && prog.episode) {
          const progSeasonNum = Number(prog.season ?? loadedSeasonNum);
          targetEp = episodes.find(e =>
            Number(e.season_number ?? loadedSeasonNum) === progSeasonNum &&
            Number(e.episode_number) === Number(prog.episode) &&
            Array.isArray(e.files) && e.files.length > 0
          );
          if (!targetEp && (Number(loadedSeasonNum) !== progSeasonNum || episodes.length === 0)) {
            const progSeasonAllFile = (Array.isArray(d.allStreamFiles) ? d.allStreamFiles : []).find(f =>
              f && f.telegram_file_id && !isTelePortV1ArchiveFileClient(f) &&
              Number(f.season_number ?? 1) === progSeasonNum &&
              Number(f.episode_number ?? 1) === Number(prog.episode)
            );
            if (progSeasonAllFile) {
              targetEp = {
                season_number: progSeasonNum,
                episode_number: Number(prog.episode),
                name: resolveClientEpisodeTitle(d.id, progSeasonNum, Number(prog.episode), progSeasonAllFile),
                files: [progSeasonAllFile],
                _resolvedActiveFile: progSeasonAllFile
              };
            } else if (v1Lookup) {
              const epCodeV1 = "S" + String(progSeasonNum).padStart(2, "0") + "E" + String(prog.episode).padStart(2, "0");
              setSeriesProgress(d.id, progSeasonNum, Number(prog.episode), prog.epName || ("Folge " + prog.episode));
              requestTelegramStream("tpv1:" + v1Lookup.mediaId, d.title + " " + epCodeV1, "auto", {
                useTelePortV1Sources: true,
                typeCode: "s",
                tmdbId: Number(d.id),
                season: progSeasonNum,
                episode: Number(prog.episode),
                seriesId: Number(d.id),
                seasonNumber: progSeasonNum,
                episodeNumber: Number(prog.episode),
                epName: prog.epName || ""
              });
              return;
            }
          }
        }
        if (!targetEp) {
          targetEp = episodes.find(e => Array.isArray(e.files) && e.files.length > 0) || null;
        }
        if (targetEp && Array.isArray(targetEp.files) && targetEp.files.length > 0) {
          let chosenFile = targetEp._resolvedActiveFile || targetEp.files[0];
          if (selectedVal && selectedVal !== "auto") {
            const matched = targetEp.files.find(f => {
              const vLbl = String(f.versionLabel || f.version_label || cleanUserVisibleStreamTagsClient(f.tags || "") || "Originalfassung").trim() || "Originalfassung";
              const qLbl = String(f.quality || "1080p").trim() || "1080p";
              return (qLbl + " · " + vLbl) === selectedVal;
            });
            if (matched) chosenFile = matched;
          }
          const curSeason = Number(targetEp.season_number ?? loadedSeasonNum ?? prog?.season ?? d.firstVipSeason ?? 1);
          const curEpisode = Number(targetEp.episode_number ?? 1);
          const epCode = "S" + String(curSeason).padStart(2, "0") + "E" + String(curEpisode).padStart(2, "0");
          const sizeLabel = formatFileSizeClient(chosenFile.file_size);
          const tagsLabel = cleanUserVisibleStreamTagsClient(chosenFile.tags || chosenFile.versionLabel || chosenFile.version_label || "");
          setSeriesProgress(d.id, curSeason, curEpisode, targetEp.name || "");
          const chosenFid = String(chosenFile.telegram_file_id || chosenFile.file_id || "");
          if (chosenFid.startsWith("tpv1:")) {
            requestTelegramStream(
              chosenFid,
              d.title + " " + epCode + (targetEp.name ? " - " + targetEp.name : ""),
              chosenFile.quality || "auto",
              { useTelePortV1Sources: true, typeCode: "s", tmdbId: Number(d.id), season: curSeason, episode: curEpisode, seriesId: Number(d.id), seasonNumber: curSeason, episodeNumber: curEpisode, epName: targetEp.name || "" }
            );
            return;
          }
          const heroEpHasDirectKeys = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
          const heroEpHasLocalKey = typeof hasLocalLiveAppKeyClient === "function" ? hasLocalLiveAppKeyClient() : Boolean(window.TelePortNative);
          const heroEpUseDirect = Boolean(v1Lookup && heroEpHasLocalKey && (heroEpHasDirectKeys || Boolean(window.TelePortNative)));
          requestTelegramStream(
            chosenFid,
            d.title + " " + epCode + (targetEp.name ? " - " + targetEp.name : ""),
            chosenFile.quality || "1080p",
            {
              fileSize: sizeLabel,
              tags: tagsLabel,
              typeCode: "s",
              tmdbId: Number(d.id),
              seriesId: Number(d.id),
              season: curSeason,
              episode: curEpisode,
              seasonNumber: curSeason,
              episodeNumber: curEpisode,
              epName: targetEp.name || "",
              deliveryMode: heroEpUseDirect ? "direct" : "bot"
            }
          );
          return;
        }
        const allSeriesFiles = Array.isArray(d.allStreamFiles)
          ? d.allStreamFiles.filter(f =>
              f && f.telegram_file_id && !isTelePortV1ArchiveFileClient(f)
            )
          : [];
        if (allSeriesFiles.length > 0) {
          const f0 = allSeriesFiles[0];
          const sNum = Number(f0.season_number ?? 1);
          const eNum = Number(f0.episode_number ?? 1);
          const epCode = "S" + String(sNum).padStart(2, "0") + "E" + String(eNum).padStart(2, "0");
          const epName0 = resolveClientEpisodeTitle(d.id, sNum, eNum, f0);
          setSeriesProgress(d.id, sNum, eNum, epName0);
          const f0Fid = String(f0.telegram_file_id || f0.file_id || "");
          if (f0Fid.startsWith("tpv1:")) {
            requestTelegramStream(
              f0Fid,
              d.title + " " + epCode + (epName0 ? (" - " + epName0) : ""),
              f0.quality || "auto",
              { useTelePortV1Sources: true, typeCode: "s", tmdbId: Number(d.id), season: sNum, episode: eNum, seriesId: Number(d.id), seasonNumber: sNum, episodeNumber: eNum, epName: epName0 }
            );
            return;
          }
          const heroAllHasDirectKeys = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
          const heroAllHasLocalKey = typeof hasLocalLiveAppKeyClient === "function" ? hasLocalLiveAppKeyClient() : Boolean(window.TelePortNative);
          const heroAllUseDirect = Boolean(v1Lookup && heroAllHasLocalKey && (heroAllHasDirectKeys || Boolean(window.TelePortNative)));
          requestTelegramStream(
            f0Fid,
            d.title + " " + epCode + (epName0 ? (" - " + epName0) : ""),
            f0.quality || "1080p",
            {
              fileSize: formatFileSizeClient(f0.file_size),
              tags: cleanUserVisibleStreamTagsClient(f0.tags || ""),
              typeCode: "s",
              tmdbId: Number(d.id),
              seriesId: Number(d.id),
              season: sNum,
              episode: eNum,
              seasonNumber: sNum,
              episodeNumber: eNum,
              epName: epName0,
              deliveryMode: heroAllUseDirect ? "direct" : "bot"
            }
          );
          return;
        }
        if (v1Lookup) {
          const v1Season = Number(prog?.season ?? d._activeLoadedSeason ?? d.firstVipSeason ?? 1);
          const v1Episode = Number(prog?.episode ?? 1);
          setSeriesProgress(d.id, v1Season, v1Episode, "Folge " + v1Episode);
          requestTelegramStream("tpv1:" + v1Lookup.mediaId, d.title, "auto", {
            useTelePortV1Sources: true,
            typeCode: "s",
            tmdbId: Number(d.id),
            season: v1Season,
            episode: v1Episode,
            seriesId: Number(d.id),
            seasonNumber: v1Season,
            episodeNumber: v1Episode
          });
          return;
        }
        if (typeof scrollToDetailBelowFoldClient === "function") {
          scrollToDetailBelowFoldClient(null, "seasonBox");
        } else {
          const seasonBox = document.getElementById("seasonBox");
          if (seasonBox) seasonBox.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth" });
        }
      }

      function prepareDiscoverContextFromModal() {
        const prevDetailType = (state.activeDetails && (state.activeDetails.typeCode === "m" || state.activeDetails.typeCode === "s"))
          ? state.activeDetails.typeCode
          : null;
        saveLastClosedDetailItemClient();
        closeDetailModalForViewNavigationClient();
        closeAutocomplete();
        if (prevDetailType) {
          state.type = prevDetailType;
        }
        state.isSearchMode = false;
        state.searchFocused = false;
        state.searchQuery = "";
        state.currentView = "discover";
        state.currentCollectionId = null;
        state.currentUniverseId = null;
        state.currentPersonId = null;
        state.currentCompanyId = null;
        state.currentCompanyName = "";
        state.genreId = "all";
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = "";
        updateSearchClearBtnVisibility();
        document.body.classList.remove("search-active-dim");
        updateMediaModeIndicatorDom();
        syncSearchGenreSelectDom();
      }

      function filterByCategoryFromModal(category, value) {
        prepareDiscoverContextFromModal();
        const normalizedVal = category === "genre" ? normalizeGenreNameForClient(value, state.type) : value;
        setDirectFilter(category, normalizedVal, "force_include");
      }

      function searchByYearFromModal(yearVal) {
        const y = String(yearVal || "").trim();
        if (!y) return;
        saveLastClosedDetailItemClient();
        closeDetailModalForViewNavigationClient();
        runSearch(false, "(" + y + ")", "all");
      }

      function filterOrSearchStudioFromModal(studioName, companyId = "") {
        saveLastClosedDetailItemClient();
        if (companyId) {
          closeDetailModalForViewNavigationClient();
          openStudioView(companyId, studioName);
          return;
        }
        const norm = String(studioName || "").toLowerCase();
        const matched = STUDIO_OPTIONS_CLIENT.find(st =>
          norm.includes(st.label.toLowerCase()) ||
          st.label.toLowerCase().includes(norm) ||
          (Array.isArray(st.match) && st.match.some(m => norm.includes(String(m).toLowerCase())))
        );
        if (matched) {
          prepareDiscoverContextFromModal();
          setDirectFilter("studio", matched.id, "force_include");
        } else {
          closeDetailModalForViewNavigationClient();
          runSearch(false, studioName, "all");
        }
      }

      function filterOrSearchProviderFromModal(provName) {
        saveLastClosedDetailItemClient();
        const norm = String(provName || "").toLowerCase();
        const matched = PLATFORM_OPTIONS_CLIENT.find(pl =>
          norm.includes(pl.label.toLowerCase()) ||
          pl.label.toLowerCase().includes(norm) ||
          (Array.isArray(pl.match) && pl.match.some(m => norm.includes(String(m).toLowerCase())))
        );
        if (matched) {
          prepareDiscoverContextFromModal();
          setDirectFilter("platform", matched.id, "force_include");
        } else {
          closeDetailModalForViewNavigationClient();
          runSearch(false, provName, "all");
        }
      }

      function buildMutedActiveFiltersForDetailHtml() {
        const s = state.settings || {};
        const chips = [];
        if (state.isSearchMode && state.searchQuery) {
          chips.push('<span class="detail-active-filter-chip muted" title="Aktive Suche">' + uiIcoClient("search", "ui-ico-xs") + '„' + esc(state.searchQuery) + '“</span>');
        }
        if (state.currentCompanyId && state.currentCompanyName) {
          chips.push('<span class="detail-active-filter-chip muted" title="Aktives Studio">' + getStudioIconSvgClient(state.currentCompanyName, "ui-ico-xs") + esc(state.currentCompanyName) + '</span>');
        }
        if (state.currentPersonId && state.currentPersonName) {
          chips.push('<span class="detail-active-filter-chip muted" title="Aktive Person">' + uiIcoClient("user", "ui-ico-xs") + esc(state.currentPersonName) + '</span>');
        }
        if (state.genreId && state.genreId !== "all") {
          const genreMap = (Object.keys(state.genres || {}).length > 0)
            ? state.genres
            : (state.type === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT);
          const gEntry = Object.entries(genreMap).find(([, id]) => String(id) === String(state.genreId));
          if (gEntry) {
            chips.push('<span class="detail-active-filter-chip muted">' + getGenreIconSvgClient(gEntry[0], "ui-ico-xs") + esc(gEntry[0]) + '</span>');
          }
        }
        (s.includedGenres || []).slice(0, 3).forEach(g => {
          chips.push('<span class="detail-active-filter-chip muted">' + getGenreIconSvgClient(g, "ui-ico-xs") + esc(g) + '</span>');
        });
        const rawIncPlatforms = Array.isArray(s.includedPlatforms) ? s.includedPlatforms : [];
        const incPlatforms = Array.from(new Set(rawIncPlatforms.map(normalizePlatformIdClient).filter(Boolean)));
        incPlatforms.slice(0, 2).forEach(pid => {
          chips.push('<span class="detail-active-filter-chip muted">' + getPlatformIconSvgClient(pid, "ui-ico-xs") + esc(getPlatformDisplayLabelClient(pid)) + '</span>');
        });
        (s.includedEras || []).slice(0, 2).forEach(eid => {
          const er = ERA_OPTIONS_CLIENT.find(e => e.id === eid);
          chips.push('<span class="detail-active-filter-chip muted">' + getEraIconSvgClient(eid, "ui-ico-xs") + esc(er ? er.label : eid) + '</span>');
        });
        (s.includedStudios || []).slice(0, 2).forEach(sid => {
          const st = STUDIO_OPTIONS_CLIENT.find(x => x.id === sid);
          chips.push('<span class="detail-active-filter-chip muted">' + getStudioIconSvgClient(sid, "ui-ico-xs") + esc(st ? st.label : sid) + '</span>');
        });
        (s.includedFsk || []).slice(0, 1).forEach(f => {
          const dispFsk = typeof formatFskDisplayLabelClient === "function" ? formatFskDisplayLabelClient(f) : f;
          chips.push('<span class="detail-active-filter-chip muted">' + getFskIconSvgClient(f, "ui-ico-xs") + esc(dispFsk) + '</span>');
        });
        if (s.onlyVipStreams && isCurrentUserVip()) {
          chips.push('<span class="detail-active-filter-chip muted">' + uiIcoClient("star", "ui-ico-xs") + 'Nur Streams</span>');
        }
        const activeDetailQual = typeof getActiveQuickQualityClient === "function" ? getActiveQuickQualityClient(s) : (s.quickFilter4k ? "4k" : "");
        if (activeDetailQual) {
          const qualChipLbl = typeof getQuickQualityDisplayLabelClient === "function" ? getQuickQualityDisplayLabelClient(activeDetailQual) : "4K";
          chips.push('<span class="detail-active-filter-chip muted">' + esc(qualChipLbl) + '</span>');
        }
        if (s.quickFilterDe) {
          chips.push('<span class="detail-active-filter-chip muted">Deutsch</span>');
        }
        return chips.slice(0, 6).join("");
      }

      function switchEmbedSource(sourceKey, saveAsDefault = true) {
        const activeKey = sourceKey || trailerProvider || "youtube";
        if (saveAsDefault && sourceKey) {
          setTrailerProvider(sourceKey);
          const detailBtns = document.querySelectorAll("#modalRoot button[data-detail-tp-id]");
          detailBtns.forEach(b => {
            const pid = b.getAttribute("data-detail-tp-id") || "";
            const tpObj = TRAILER_PROVIDERS_CLIENT.find(x => x.id === pid);
            const isMatch = pid === activeKey;
            b.classList.add("btn");
            b.classList.toggle("blue", Boolean(isMatch));
            if (tpObj) b.textContent = tpObj.label + (isMatch ? " ✓ Standard" : "");
          });
        }
        const d = state.activeDetails;
        if (!d || !d.trailers || !d.trailers.embeds) return;
        const embedUrl = d.trailers.embeds[activeKey] || d.trailers.embeds.youtube;
        const box = document.getElementById("trailerEmbedContainer");
        if (box) {
          box.replaceChildren();
          try {
            const parsedEmbed = new URL(String(embedUrl || ""), window.location.origin);
            if (parsedEmbed.protocol === "https:" && /(?:^|\\.)(?:youtube-nocookie\\.com|youtube\\.com|youtu\\.be|vimeo\\.com|dailymotion\\.com)$/i.test(parsedEmbed.hostname)) {
              const wrap = document.createElement("div");
              wrap.className = "embed-box";
              const ifr = document.createElement("iframe");
              ifr.className = "embed-frame";
              ifr.src = parsedEmbed.href;
              ifr.setAttribute("frameborder", "0");
              ifr.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
              ifr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
              ifr.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
              ifr.setAttribute("playsinline", "1");
              ifr.setAttribute("webkit-playsinline", "1");
              wrap.appendChild(ifr);
              box.appendChild(wrap);
            }
          } catch (_e) {}
          return;
        }
        const activeIframe = document.getElementById("detailBgVideoIframe");
        if (activeIframe && embedUrl) {
          try {
            const parsedActive = new URL(String(embedUrl || ""), window.location.origin);
            if (parsedActive.protocol === "https:" && /(?:^|\\.)(?:youtube-nocookie\\.com|youtube\\.com|youtu\\.be|vimeo\\.com|dailymotion\\.com)$/i.test(parsedActive.hostname)) {
              activeIframe.src = parsedActive.href;
            }
          } catch (_e) {}
        }
      }

      // Client-Hilfsfunktion: Dateigröße in MB / GB formatieren (tabular-nums)
      function formatFileSizeClient(bytesInput) {
        if (bytesInput === null || bytesInput === undefined || bytesInput === "") return "";
        const b = Number(bytesInput);
        if (!Number.isFinite(b) || b <= 0) {
          const s = String(bytesInput).trim();
          return /\\b(?:gb|mb|gib|mib)\\b/i.test(s) ? s : "";
        }
        const gb = b / (1024 * 1024 * 1024);
        if (gb >= 1) return gb.toFixed(2) + " GB";
        const mb = b / (1024 * 1024);
        if (mb >= 1) return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB";
        return Math.max(1, Math.round(b / 1024)) + " KB";
      }

      // Optimierung #14: Serien-Fortschritt lokal merken (Staffel & Folge pro Serie)
      function getSeriesProgressMap() {
        try {
          const raw = localStorage.getItem("tma_series_progress");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") return parsed;
          }
        } catch (e) {}
        return {};
      }

      function getSeriesProgress(seriesId) {
        if (!seriesId) return null;
        const map = getSeriesProgressMap();
        return map[String(seriesId)] || null;
      }

      function setSeriesProgress(seriesId, season, episode, epName = "") {
        const sNum = (season !== undefined && season !== null && String(season).trim() !== "") ? Number(season) : NaN;
        const eNum = Number(episode);
        if (!seriesId || !Number.isFinite(sNum) || sNum < 0 || !Number.isFinite(eNum) || eNum <= 0) return;
        try {
          const map = getSeriesProgressMap();
          map[String(seriesId)] = {
            season: sNum,
            episode: eNum,
            epName: String(epName || "").slice(0, 80),
            updatedAt: Date.now()
          };
          localStorage.setItem("tma_series_progress", JSON.stringify(map));
        } catch (e) {}
      }

      function cleanAndDedupeProvidersClient(rawProvidersStr) {
        if (!rawProvidersStr || rawProvidersStr === "Keine Angabe" || rawProvidersStr === "Derzeit keine Flatrate bekannt") {
          return [];
        }
        const parts = String(rawProvidersStr).split(",").map(s => s.trim()).filter(Boolean);
        const seen = new Set();
        const out = [];
        for (const p of parts) {
          let cleaned = p
            .replace(/\\s+(?:standard\\s+with\\s+ads|basic\\s+with\\s+ads|with\\s+ads|amazon\\s+channel|apple\\s+tv\\s+channel|plus\\s+channel|channel)$/i, "")
            .trim();
          const low = cleaned.toLowerCase();
          for (const pl of PLATFORM_OPTIONS_CLIENT) {
            const matchHit = Array.isArray(pl.match) && pl.match.some(m => {
              const kw = String(m || "").toLowerCase().trim();
              if (!kw) return false;
              const rx = new RegExp("(?:^|[^a-z0-9äöüß])" + kw.replace(/[.*+?^()|[\\]\\\\{}]/g, "\\\\$&") + "(?:$|[^a-z0-9äöüß])", "i");
              return rx.test(low);
            });
            if (matchHit || low === pl.label.toLowerCase()) {
              cleaned = pl.shortLabel || pl.label;
              break;
            }
          }
          const key = cleaned.toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push(cleaned);
        }
        return out;
      }

      function toggleModalCreditsBox() {}

      function toggleModalMoreActions() {
        const box = document.getElementById("modalMoreActionsBox");
        const btn = document.getElementById("modalMoreActionsBtn");
        if (!box) return;
        const willOpen = box.style.display === "none";
        box.style.display = willOpen ? "flex" : "none";
        if (willOpen) {
          ["modalPosterPickerBox", "modalRemapMediaBox"].forEach(pId => {
            const pEl = document.getElementById(pId);
            if (pEl && pEl.style.display !== "none") {
              pEl.style.display = "none";
              if (pId === "modalPosterPickerBox" && typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
              if (pId === "modalRemapMediaBox" && typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
            }
          });
          if (typeof modalDeliveryConfigExpanded !== "undefined" && modalDeliveryConfigExpanded) {
            modalDeliveryConfigExpanded = false;
            if (typeof refreshModalDeliveryTargetUiClient === "function") {
              refreshModalDeliveryTargetUiClient();
            }
          }
        }
        if (btn) {
          tpMountSafeTemplateClient(btn, willOpen
            ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>Weniger'
            : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/></svg>Mehr');
          btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof jumpSpatialFocus === "function") {
          const allowMoreAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (willOpen) {
            if (allowMoreAutoFocus) {
              const firstMoreBtn = box.querySelector("button:not(:disabled), a.btn, .btn, .detail-btn-glass");
              if (firstMoreBtn) jumpSpatialFocus(firstMoreBtn, true, "down");
            }
          } else if (btn && allowMoreAutoFocus) {
            jumpSpatialFocus(btn, false, "up");
          } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && box.contains(currentSpatialEl)) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            currentSpatialEl = null;
          }
        }
      }

      function closeOpenDetailSubPanelClient() {
        const mRoot = document.getElementById("modalRoot");
        if (!mRoot || !mRoot.firstElementChild) return false;
        const allowFocus = Boolean(
          typeof shouldUseAutoSpatialFocusClient === "function"
            ? shouldUseAutoSpatialFocusClient()
            : (document.body && (document.body.classList.contains("kb-nav-active") || document.body.getAttribute("data-device") === "tv"))
        );
        const clearStaleSpatialElClient = () => {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        };
        const posterBox = document.getElementById("modalPosterPickerBox");
        if (posterBox && posterBox.style.display && posterBox.style.display !== "none") {
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && posterBox.contains(currentSpatialEl));
          if (typeof modalPosterPickerReqSeq === "number") modalPosterPickerReqSeq++;
          posterBox.style.display = "none";
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (allowFocus && typeof jumpSpatialFocus === "function") {
            const moreBox = document.getElementById("modalMoreActionsBox");
            const fallbackBtn = (moreBox && moreBox.style.display !== "none" && moreBox.querySelector("button, .btn, .detail-btn-glass"))
              || document.getElementById("modalMoreActionsBtn");
            if (fallbackBtn) jumpSpatialFocus(fallbackBtn, false, "up");
          } else if (focusWasIn) {
            clearStaleSpatialElClient();
          }
          return true;
        }
        const remapBox = document.getElementById("modalRemapMediaBox");
        if (remapBox && remapBox.style.display && remapBox.style.display !== "none") {
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && remapBox.contains(currentSpatialEl));
          if (typeof modalRemapSearchReqSeq === "number") modalRemapSearchReqSeq++;
          remapBox.style.display = "none";
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (allowFocus && typeof jumpSpatialFocus === "function") {
            const moreBox = document.getElementById("modalMoreActionsBox");
            const fallbackBtn = (moreBox && moreBox.style.display !== "none" && moreBox.querySelector("button, .btn, .detail-btn-glass"))
              || document.getElementById("modalMoreActionsBtn");
            if (fallbackBtn) jumpSpatialFocus(fallbackBtn, false, "up");
          } else if (focusWasIn) {
            clearStaleSpatialElClient();
          }
          return true;
        }
        const moreBox = document.getElementById("modalMoreActionsBox");
        if (moreBox && moreBox.style.display && moreBox.style.display !== "none") {
          toggleModalMoreActions();
          return true;
        }
        if (typeof modalDeliveryConfigExpanded !== "undefined" && modalDeliveryConfigExpanded) {
          const popMount = document.getElementById("detailDeliveryPopoverMount");
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && popMount && popMount.contains(currentSpatialEl));
          modalDeliveryConfigExpanded = false;
          if (typeof refreshModalDeliveryTargetUiClient === "function") {
            refreshModalDeliveryTargetUiClient();
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (allowFocus && typeof jumpSpatialFocus === "function") {
            const chipBtn = document.getElementById("detailDeliveryChipBtn");
            if (chipBtn) jumpSpatialFocus(chipBtn, false, "up");
          } else if (focusWasIn) {
            clearStaleSpatialElClient();
          }
          return true;
        }
        const tpV1QualMount = document.getElementById("tpV1MovieQualitiesMount");
        if (tpV1QualMount && tpV1QualMount.firstElementChild) {
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && tpV1QualMount.contains(currentSpatialEl));
          if (typeof closeTelePortV1MovieQualitiesClient === "function") {
            closeTelePortV1MovieQualitiesClient(allowFocus);
          } else {
            tpV1QualMount.style.display = "none";
            if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
            if (!allowFocus && focusWasIn) clearStaleSpatialElClient();
          }
          return true;
        }
        const openStreamRow = mRoot.querySelector(".ep-row.is-drawer-open");
        if (openStreamRow) {
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && openStreamRow.contains(currentSpatialEl));
          if (typeof resetDetailStreamDrawersStateClient === "function") resetDetailStreamDrawersStateClient();
          openStreamRow.classList.remove("is-drawer-open");
          const moreStreamBtn = openStreamRow.querySelector(".stream-more-btn");
          if (moreStreamBtn) {
            moreStreamBtn.classList.remove("is-open");
            moreStreamBtn.setAttribute("aria-expanded", "false");
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (allowFocus && moreStreamBtn && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(moreStreamBtn, false, "up");
          } else if (focusWasIn) {
            clearStaleSpatialElClient();
          }
          return true;
        }
        const seasonOptsDrawer = document.getElementById("seasonOptionsDrawerEl");
        if (seasonOptsDrawer && seasonOptsDrawer.classList.contains("is-open")) {
          const focusWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && seasonOptsDrawer.contains(currentSpatialEl));
          const seasonOptsBtn = document.getElementById("seasonOptionsToggleBtn");
          seasonOptsDrawer.classList.remove("is-open");
          if (typeof seasonOptionsOpenMap !== "undefined" && seasonOptionsOpenMap && typeof seasonOptionsOpenMap === "object") {
            Object.keys(seasonOptionsOpenMap).forEach(k => { seasonOptionsOpenMap[k] = false; });
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (seasonOptsBtn) {
            seasonOptsBtn.classList.remove("is-open");
            seasonOptsBtn.setAttribute("aria-expanded", "false");
            const caretEl = seasonOptsBtn.querySelector(".season-options-caret");
            if (caretEl) caretEl.textContent = "▾";
            if (allowFocus && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(seasonOptsBtn, false, "up");
            } else if (focusWasIn) {
              clearStaleSpatialElClient();
            }
          } else if (focusWasIn) {
            clearStaleSpatialElClient();
          }
          return true;
        }
        return false;
      }

      function findPreloadedSeedItemClient(typeCode, id, preTitle = "", prePoster = "") {
        const tc = typeCode === "s" ? "s" : "m";
        const idStr = String(id || "");
        const pools = [
          Array.isArray(state.heroSlides) ? state.heroSlides : [],
          Array.isArray(state.items) ? state.items : [],
          Array.isArray(state.collectionItems) ? state.collectionItems : [],
          Array.isArray(state.universeItems) ? state.universeItems : []
        ];
        let hit = null;
        for (const list of pools) {
          const found = list.find(it => {
            if (!it || String(it.id || it.tmdbId || "") !== idStr) return false;
            const rawItType = String(it.typeCode || it.media_type || it.type || "").toLowerCase();
            if (rawItType) {
              const itTc = (rawItType === "tv" || rawItType === "s" || rawItType === "series") ? "s" : "m";
              return itTc === tc;
            }
            return true;
          });
          if (found) {
            hit = found;
            break;
          }
        }
        if (!hit && !preTitle && !prePoster) return null;
        const rawTitle = String(hit?.title || hit?.name || preTitle || "").replace(/\\s*\\(\\d{4}\\)$/, "").trim();
        if (!rawTitle) return null;
        const posterPath = hit?.poster_path || hit?.poster || prePoster || "";
        const backdropPath = hit?.backdrop_path || "";
        const extPoster = hit?.external_poster_url || "";
        if (!posterPath && !backdropPath && !extPoster) return null;

        const rawDate = String(hit?.release_date || hit?.first_air_date || hit?.year || "");
        const yearStr = rawDate.slice(0, 4) || "K.A.";
        const voteNum = Number(hit?.vote_average || hit?.vote || 0);
        const voteStr = voteNum > 0 ? String(Math.round(voteNum * 10) / 10) : "–";
        const cardKey = tc + "_" + idStr;
        const logoPath = hit?.logo_path || (typeof clientClearLogoCache !== "undefined" ? (clientClearLogoCache.get(cardKey) || "") : "");

        let genresStr = "";
        if (typeof hit?.genres === "string" && hit.genres) {
          genresStr = hit.genres;
        } else if (Array.isArray(hit?.genre_ids) && hit.genre_ids.length > 0) {
          const baseGenreMap = tc === "s" ? SERIES_GENRES_CLIENT : MOVIE_GENRES_CLIENT;
          const idToName = {};
          if (baseGenreMap && typeof baseGenreMap === "object") {
            for (const [gName, gId] of Object.entries(baseGenreMap)) {
              idToName[String(gId)] = gName;
            }
          }
          if (state.genres && typeof state.genres === "object") {
            for (const [gKey, gVal] of Object.entries(state.genres)) {
              if (typeof gVal === "number" || /^\\d+$/.test(String(gVal || ""))) {
                idToName[String(gVal)] = gKey;
              } else if (/^\\d+$/.test(String(gKey || "")) && typeof gVal === "string") {
                idToName[String(gKey)] = gVal;
              }
            }
          }
          genresStr = hit.genre_ids.map(gid => idToName[String(gid)] || "").filter(Boolean).slice(0, 3).join(", ");
        }

        return {
          id: Number(id) || id,
          typeCode: tc,
          title: rawTitle,
          year: yearStr,
          vote: voteStr,
          fsk: "",
          runtime: "",
          country: "",
          statusText: "",
          numberOfSeasons: 0,
          numberOfEpisodes: 0,
          genres: genresStr,
          studios: "",
          studiosList: [],
          providers: "",
          providerButtons: [],
          directors: "",
          directorsList: [],
          casts: "",
          castList: [],
          overview: String(hit?.overview || "").trim(),
          _originalOverviewEn: hit?._originalOverviewEn || "",
          _translatedOverviewDe: hit?._translatedOverviewDe || "",
          _showTranslatedOverviewDe: Boolean(hit?._showTranslatedOverviewDe),
          poster_path: posterPath,
          external_poster_url: extPoster,
          backdrop_path: backdropPath,
          logo_path: logoPath,
          collection: null,
          universe: null,
          telegraphUrl: "",
          tmdbDeUrl: "https://www.themoviedb.org/" + (tc === "m" ? "movie" : "tv") + "/" + idStr + "?language=de-DE",
          isSaved: typeof isMediaSavedInWatchlistClient === "function"
            ? isMediaSavedInWatchlistClient(tc, idStr)
            : (typeof savedKeysSet !== "undefined" && savedKeysSet.has(cardKey)),
          trailers: null,
          files: [],
          downloads: [],
          allStreamFiles: [],
          availableVersions: hit?.vipQuality ? [String(hit.vipQuality)] : [],
          primaryVersionLabel: hit?.vipQuality ? String(hit.vipQuality) : "",
          _isSeedStageOnly: true
        };
      }

      /* ===== DESKTOP SUCH-KURZBEFEHL (⌘K / Ctrl+K / /) & SPECULAR-GLANZ (STRIKT OHNE TV) ===== */
      function isTeleportTvDeviceClient() {
        return Boolean(document.body && document.body.getAttribute("data-device") === "tv");
      }

      function prefersTeleportReducedMotionClient() {
        try {
          return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
        } catch (_e) {
          return false;
        }
      }

      if (!window.__tpSearchFocusShortcutBound) {
        window.__tpSearchFocusShortcutBound = true;
        document.addEventListener("keydown", (ev) => {
          if (isTeleportTvDeviceClient()) return;
          const isCmdK = (ev.metaKey || ev.ctrlKey) && String(ev.key || "").toLowerCase() === "k";
          const isSlash = ev.key === "/" && !ev.metaKey && !ev.ctrlKey && !ev.altKey;
          if (!isCmdK && !isSlash) return;
          const tag = (ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "");
          if (isSlash && (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (ev.target && ev.target.isContentEditable))) return;
          const hasBlockingOverlay = Boolean(
            document.getElementById("customDialogRoot")?.firstElementChild ||
            document.getElementById("lightboxRoot")?.firstElementChild ||
            document.getElementById("personSpotlightOverlayRoot")?.firstElementChild ||
            document.getElementById("subModalOverlayRoot")?.firstElementChild ||
            document.getElementById("pageJumpModalRoot")?.firstElementChild ||
            document.getElementById("tpWebStreamPlayerOverlay") ||
            document.getElementById("tpWebCodecHintOverlay") ||
            document.getElementById("tpMtprotoLoginModalOverlay") ||
            document.getElementById("tpEmergencyVaultConfigOverlay") ||
            document.getElementById("tpLocalTmdbFallbackOverlay") ||
            document.getElementById("tpSecureContextGuardModal") ||
            document.getElementById("tpBotNotStartedModal") ||
            document.getElementById("tpVaultOpenBrowserModal") ||
            document.getElementById("tpV1KeyringModalOverlay")
          );
          if (hasBlockingOverlay) return;
          const manual900mEl = document.getElementById("manualNoTmdbConfirmModalOverlay");
          if (manual900mEl && manual900mEl.style.display && manual900mEl.style.display !== "none") return;
          const modalRootEl = document.getElementById("modalRoot");
          if (modalRootEl && modalRootEl.childNodes.length > 0) return;
          if (isSlash && (state?.sidebarOpen || document.getElementById("filterSidebarDrawer")?.classList.contains("open"))) return;
          ev.preventDefault();
          if (typeof focusSearchWithoutScrollClient === "function") {
            focusSearchWithoutScrollClient(ev);
          } else {
            const inp = document.getElementById("searchInput");
            if (inp) {
              if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(inp, false);
              inp.focus({ preventScroll: true });
              if (typeof inp.select === "function") inp.select();
            }
          }
        });
      }

      let _tpSheenBound = false;
      let _tpSheenRaf = 0;
      let _tpSheenTarget = null;
      let _tpSheenRect = null;
      let _tpSheenX = 50;
      let _tpSheenY = 20;

      function initDesktopCardSpecularSheenClient() {
        const isLitePerf = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");
        if (_tpSheenBound || isTeleportTvDeviceClient() || isLitePerf || prefersTeleportReducedMotionClient()) return;
        const canFineHover = Boolean(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
        if (!canFineHover) return;
        const appRootEl = document.getElementById("appRoot");
        if (!appRootEl) return;
        _tpSheenBound = true;
        const clearSheenRectCache = () => { _tpSheenRect = null; };
        window.addEventListener("scroll", clearSheenRectCache, { passive: true });
        window.addEventListener("resize", clearSheenRectCache, { passive: true });
        appRootEl.addEventListener("pointermove", (ev) => {
          if (isTeleportTvDeviceClient() || (document.body && document.body.getAttribute("data-perf") === "lite") || ev.pointerType !== "mouse") return;
          const wrap = ev.target && ev.target.closest ? ev.target.closest(".card-poster-wrap") : null;
          if (!wrap) {
            _tpSheenTarget = null;
            _tpSheenRect = null;
            return;
          }
          if (wrap !== _tpSheenTarget || !_tpSheenRect) {
            _tpSheenTarget = wrap;
            _tpSheenRect = wrap.getBoundingClientRect();
          }
          const rect = _tpSheenRect;
          if (!rect || rect.width <= 0 || rect.height <= 0) return;
          _tpSheenX = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
          _tpSheenY = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
          if (!_tpSheenRaf) {
            _tpSheenRaf = window.requestAnimationFrame(() => {
              _tpSheenRaf = 0;
              if (_tpSheenTarget && _tpSheenTarget.style) {
                _tpSheenTarget.style.setProperty("--sheen-x", _tpSheenX.toFixed(1) + "%");
                _tpSheenTarget.style.setProperty("--sheen-y", _tpSheenY.toFixed(1) + "%");
              }
            });
          }
        }, { passive: true });
      }

      function extractSeasonsFromEpisodesIndexClient(episodesIndex) {
        if (!episodesIndex || typeof episodesIndex !== "object") return [];
        return Object.keys(episodesIndex)
          .map(k => Number(k))
          .filter(n => Number.isFinite(n) && n >= 0 && Array.isArray(episodesIndex[String(n)]) && episodesIndex[String(n)].length > 0)
          .sort((a, b) => a - b);
      }

      function isTelePortV1ArchiveFileClient(f) {
        if (!f || typeof f !== "object") return false;
        const fn = String(f.raw_filename || f.file_name || "");
        return Boolean(
          f.is_download_only ||
          f.isArchive ||
          f.type === "archive" ||
          String(f.codec || "").toUpperCase() === "RAR" ||
          /^RAR/i.test(String(f.part || "")) ||
          /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$|\\.(?:7z|zip|rar)\\.\\d{3}$/i.test(fn)
        );
      }

      function isTelePortV1TitleObjClient(d, typeOverride = "", idOverride = null, v1HitOverride = null) {
        if (v1HitOverride) return true;
        if (!d || typeof d !== "object") return false;
        if (d._tpV1MediaId) return true;
        const tc = typeOverride || d.typeCode || (d.seasons ? "s" : "m");
        const tid = idOverride !== null && idOverride !== undefined && idOverride !== "" ? idOverride : (d.id || d.tmdb_id);
        if (tid && typeof window.lookupTelePortV1CatalogEntryClient === "function") {
          if (window.lookupTelePortV1CatalogEntryClient(tc, tid)) return true;
        }
        if (tid && window.TelePortCatalog && typeof window.TelePortCatalog.getLocalCatalogEntryByTmdb === "function") {
          if (window.TelePortCatalog.getLocalCatalogEntryByTmdb(tid, tc === "s" ? "tv" : "movie")) return true;
        }
        if (Array.isArray(d.files) && d.files.some(f => f && (f._isTelePortV1Synthetic || String(f.telegram_file_id || "").startsWith("tpv1:")))) {
          return true;
        }
        if (Array.isArray(d.allStreamFiles) && d.allStreamFiles.some(f => f && (f._isTelePortV1Synthetic || String(f.telegram_file_id || "").startsWith("tpv1:")))) {
          return true;
        }
        return false;
      }

      function isTelePortV1StreamFileClient(f, d) {
        if (!f || typeof f !== "object") return false;
        if (isTelePortV1ArchiveFileClient(f)) return false;
        const fid = String(f.telegram_file_id || f.file_id || "");
        if (fid.startsWith("tpv1:") || f._isTelePortV1Synthetic || f._tpV1MediaId) return true;
        return isTelePortV1TitleObjClient(d);
      }

      function hasActiveDetailArchiveDownloadsClient(d) {
        if (!d || typeof d !== "object") return false;
        if (Array.isArray(d.downloads) && d.downloads.length > 0) return true;
        if (Array.isArray(d.files) && d.files.some(isTelePortV1ArchiveFileClient)) return true;
        return false;
      }
