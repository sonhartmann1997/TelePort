      /* @TMA_LAZY_MODALS_JS_START */
      // =========================================================================
      // GRANULARER "FOLGEN KORRIGIEREN"-DIALOG & "FEHLER MELDEN"-MODAL (CLIENT)
      // =========================================================================
      let activeEpisodeCorrectionState = null;
      let activeMediaReportState = null;
      let activeEpisodeStoryState = null;
      let lastSubModalTriggerEl = null;

      function ensureSubModalMountClient() {
        let el = document.getElementById("subModalOverlayRoot");
        if (!el) {
          el = document.createElement("div");
          el.id = "subModalOverlayRoot";
          document.body.appendChild(el);
        }
        if (!el.firstElementChild) {
          const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
          if (curEl && curEl !== document.body && !el.contains(curEl)) {
            lastSubModalTriggerEl = curEl;
          }
        }
        return el;
      }

      function closeSubModalOverlayClient() {
        const el = document.getElementById("subModalOverlayRoot");
        const spatialWasInSubModal = Boolean(
          el &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          el.contains(currentSpatialEl)
        );
        if (el) tpClearElClient(el);
        if (typeof epCorrSearchReqSeq === "number") epCorrSearchReqSeq++;
        activeEpisodeCorrectionState = null;
        activeMediaReportState = null;
        activeEpisodeStoryState = null;
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const restoreEl = lastSubModalTriggerEl;
        lastSubModalTriggerEl = null;
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          setTimeout(() => {
            if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return;
            if (typeof shouldUseAutoSpatialFocusClient === "function" && !shouldUseAutoSpatialFocusClient()) return;
            const isUsable = (node) => Boolean(
              node &&
              node.isConnected &&
              !node.disabled &&
              (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(node))
            );
            if (isUsable(restoreEl)) {
              jumpSpatialFocus(restoreEl, false);
              return;
            }
            const modalRoot = document.getElementById("modalRoot");
            if (modalRoot && modalRoot.firstElementChild) {
              const fb = [
                modalRoot.querySelector("#detailPrimaryPlayBtn"),
                modalRoot.querySelector("#detailTrailerBtn"),
                modalRoot.querySelector("#modalWishlistBtn"),
                modalRoot.querySelector(".ep-row button, .btn, .tp-close-btn")
              ].find(isUsable) || null;
              if (fb) {
                jumpSpatialFocus(fb, false);
                return;
              }
            }
            if (spatialWasInSubModal) {
              if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
              if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
            }
          }, 20);
        } else if (spatialWasInSubModal) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function stepEpisodeCorrectionNumberClient(inputId, delta, minVal = 1, maxVal = 999) {
        const inp = document.getElementById(inputId);
        if (!inp) return;
        const parsedCur = Number(inp.value);
        const cur = (inp.value !== "" && Number.isFinite(parsedCur)) ? parsedCur : minVal;
        const nextVal = Math.min(maxVal, Math.max(minVal, cur + Number(delta || 0)));
        inp.value = String(nextVal);
        updateEpisodeCorrectionLivePreviewClient();
      }

      function switchEpisodeCorrectionTargetFileClient(fileIndexStr) {
        if (!activeEpisodeCorrectionState) return;
        const idx = Number(fileIndexStr);
        const allAdminFiles = (Array.isArray(state.activeDetails?.allStreamFiles) ? state.activeDetails.allStreamFiles : [])
          .slice()
          .sort((a, b) => {
            const sa = Number(a.season_number ?? 1);
            const sb = Number(b.season_number ?? 1);
            if (sa !== sb) return sa - sb;
            return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
          });
        const f = allAdminFiles[idx];
        if (!f) return;
        const sNum = Math.max(0, Number(f.season_number ?? 1));
        const eNum = Math.max(0, Number(f.episode_number ?? 1));
        const epTitle = resolveClientEpisodeTitle(activeEpisodeCorrectionState.tmdbId, sNum, eNum, f);
        activeEpisodeCorrectionState.season = sNum;
        activeEpisodeCorrectionState.episode = eNum;
        activeEpisodeCorrectionState.targetSeason = sNum;
        activeEpisodeCorrectionState.targetEpisode = eNum;
        activeEpisodeCorrectionState.episodeTitle = epTitle;
        activeEpisodeCorrectionState.telegramFileId = String(f.telegram_file_id || "");
        activeEpisodeCorrectionState.versionLabel = String(f.versionLabel || f.version_label || f.tags || "Originalfassung");
        activeEpisodeCorrectionState.targetVersionLabel = activeEpisodeCorrectionState.versionLabel;
        activeEpisodeCorrectionState.quality = String(f.quality || "1080p");
        activeEpisodeCorrectionState.rawFilename = String(f.raw_filename || "");
        activeEpisodeCorrectionState.messageLink = String(f.message_link || "");
        renderEpisodeCorrectionModalDomClient();
      }

      function updateEpisodeCorrectionLivePreviewClient() {
        const st = activeEpisodeCorrectionState;
        if (!st) return;
        if (st.mode === "move_se") {
          const sValRaw = document.getElementById("epCorrNewSeasonInp")?.value;
          const eValRaw = document.getElementById("epCorrNewEpisodeInp")?.value;
          st.targetSeason = Math.max(0, (sValRaw !== undefined && sValRaw !== "") ? Number(sValRaw) : Number(st.season ?? 1));
          st.targetEpisode = Math.max(1, (eValRaw !== undefined && eValRaw !== "") ? Number(eValRaw) : Number(st.episode ?? 1));
        } else if (st.mode === "change_version") {
          st.targetVersionLabel = String(document.getElementById("epCorrVersionInp")?.value || st.versionLabel || "Originalfassung").trim();
          const subRoot = document.getElementById("subModalOverlayRoot");
          if (subRoot) {
            subRoot.querySelectorAll("[data-ep-corr-ver-preset]").forEach(btn => {
              const isAct = btn.getAttribute("data-ep-corr-ver-preset") === st.targetVersionLabel;
              btn.classList.toggle("active", isAct);
              btn.setAttribute("aria-pressed", isAct ? "true" : "false");
            });
          }
        } else if (st.mode === "relink_tmdb") {
          st.selectedNewTypeCode = document.getElementById("epCorrNewTypeSel")?.value === "m" ? "m" : "s";
          st.selectedNewTmdbId = Number(document.getElementById("epCorrNewTmdbIdInp")?.value || st.selectedNewTmdbId || 0);
          const rsValRaw = document.getElementById("epCorrRelinkSeasonInp")?.value;
          const reValRaw = document.getElementById("epCorrRelinkEpisodeInp")?.value;
          st.targetSeason = Math.max(0, (rsValRaw !== undefined && rsValRaw !== "") ? Number(rsValRaw) : Number(st.season ?? 1));
          st.targetEpisode = Math.max(1, (reValRaw !== undefined && reValRaw !== "") ? Number(reValRaw) : Number(st.episode ?? 1));
        }
        const previewEl = document.getElementById("epCorrTargetPreviewCard");
        if (previewEl) {
          tpMountSafeTemplateClient(previewEl, buildEpisodeCorrectionTargetCardInnerHtmlClient(st));
          if (typeof window.refreshModalAndEpisodeMarquees === "function") {
            window.refreshModalAndEpisodeMarquees(previewEl);
          }
        }
      }

      function buildEpisodeCorrectionTargetCardInnerHtmlClient(st) {
        const nextS = Number(st.targetSeason ?? st.season ?? 1);
        const nextE = Number(st.targetEpisode ?? st.episode ?? 1);
        const nextCode = st.typeCode === "s" ? ("S" + String(nextS).padStart(2, "0") + "E" + String(nextE).padStart(2, "0")) : "🎬 Film";
        const nextVer = String(st.targetVersionLabel || st.versionLabel || "Originalfassung");

        if (st.mode === "move_se") {
          const resolvedTargetEpTitle = resolveClientEpisodeTitle(st.tmdbId, nextS, nextE, null);
          const hasChanged = nextS !== st.season || nextE !== st.episode;
          return '<div style="font-size:10px;font-weight:800;color:#38bdf8;text-transform:uppercase;letter-spacing:0.4px">🎯 Neues Ziel (Nachher)</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span class="ep-code-badge" style="' + (hasChanged ? 'background:rgba(16,185,129,0.2);border-color:#10b981;color:#10b981' : '') + '">' + esc(nextCode) + '</span>' +
              '<div class="inline-marquee-wrap" data-marquee-always="1"><span class="inline-marquee-text" style="font-size:12.5px">' + esc(resolvedTargetEpTitle) + '</span></div>' +
            '</div>' +
            '<div style="font-size:11px;color:var(--muted)">Serie: <b>' + esc(st.title) + '</b> • Fassung bleibt: <b>' + esc(st.versionLabel) + '</b></div>' +
            (hasChanged
              ? '<div style="font-size:11px;color:#10b981;font-weight:700">✓ Verschiebt S' + String(st.season).padStart(2, '0') + 'E' + String(st.episode).padStart(2, '0') + ' ➔ ' + esc(nextCode) + '</div>'
              : '<div style="font-size:11px;color:var(--muted)">Wähle unten die gewünschte Ziel-Staffel & Ziel-Folge.</div>');
        }
        if (st.mode === "change_version") {
          const hasChanged = nextVer !== st.versionLabel;
          return '<div style="font-size:10px;font-weight:800;color:#38bdf8;text-transform:uppercase;letter-spacing:0.4px">🎯 Neues Ziel (Nachher)</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span class="ep-code-badge">' + esc(nextCode) + '</span>' +
              '<span class="flix-version-badge">🎞️ ' + esc(nextVer) + '</span>' +
            '</div>' +
            '<div style="font-size:11px;color:var(--muted)">Folge: <b>' + esc(st.episodeTitle || nextCode) + '</b> (' + esc(st.quality) + ')</div>' +
            (hasChanged
              ? '<div style="font-size:11px;color:#10b981;font-weight:700">✓ Neue Schnittfassung: ' + esc(nextVer) + '</div>'
              : '<div style="font-size:11px;color:var(--muted)">Wähle unten eine Vorlage oder gib einen eigenen Versionsnamen ein.</div>');
        }
        const scopeTxt = st.relinkScope === "entire_series"
          ? "📦 Ganze Serie / Alle Folgen umziehen"
          : ("🎯 Nur " + esc(nextCode) + " einzeln zuweisen");
        const targetCodeBadge = st.selectedNewTypeCode === "s"
          ? ("S" + String(nextS).padStart(2, "0") + "E" + String(nextE).padStart(2, "0"))
          : "🎬 Spielfilm";
        return '<div style="font-size:10px;font-weight:800;color:#38bdf8;text-transform:uppercase;letter-spacing:0.4px">🎯 Neues Ziel (Nachher)</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<span class="ep-code-badge" style="background:rgba(16,185,129,0.2);border-color:#10b981;color:#10b981">' + esc(targetCodeBadge) + '</span>' +
            '<div class="inline-marquee-wrap" data-marquee-always="1"><span class="inline-marquee-text" style="font-size:12.5px">' + esc(st.selectedNewTitle || "Ziel wählen") + ' (#' + Number(st.selectedNewTmdbId || 0) + ')</span></div>' +
          '</div>' +
          '<div style="font-size:11px;color:#38bdf8;font-weight:700">' + scopeTxt + '</div>';
      }

      function openEpisodeCorrectionModal(opts) {
        if (!state.authUser?.isAdmin) {
          showHudToast("⛔ Nur Administratoren können Folgen und Dateien umsortieren.");
          return;
        }
        const typeCode = opts?.typeCode === "m" ? "m" : "s";
        const tmdbId = Number(opts?.tmdbId || state.activeDetails?.id || 0);
        const title = String(opts?.title || state.activeDetails?.title || "Titel");
        const rawModalSeason = (opts?.season !== undefined && opts?.season !== null && opts?.season !== "") ? Number(opts.season) : 1;
        const rawModalEp = (opts?.episode !== undefined && opts?.episode !== null && opts?.episode !== "") ? Number(opts.episode) : 1;
        const season = Number.isFinite(rawModalSeason) ? Math.max(0, Math.floor(rawModalSeason)) : 1;
        const episode = Number.isFinite(rawModalEp) ? Math.max(1, Math.floor(rawModalEp)) : 1;
        const telegramFileId = String(opts?.telegramFileId || "");
        const versionLabel = String(opts?.versionLabel || "Originalfassung");
        const quality = String(opts?.quality || "1080p");
        const reportId = Number(opts?.reportId || 0);

        let rawFilename = String(opts?.rawFilename || "");
        let messageLink = String(opts?.messageLink || "");
        const allAdminFiles = Array.isArray(state.activeDetails?.allStreamFiles) ? state.activeDetails.allStreamFiles : [];
        const matchedRow = allAdminFiles.find(f =>
          (telegramFileId && String(f.telegram_file_id) === telegramFileId) ||
          (typeCode === "s" && Number(f.season_number) === season && Number(f.episode_number) === episode)
        );
        if (matchedRow) {
          if (!rawFilename && matchedRow.raw_filename) rawFilename = matchedRow.raw_filename;
          if (!messageLink && matchedRow.message_link) messageLink = matchedRow.message_link;
        }

        const episodeTitle = String(opts?.episodeTitle || "").trim() ||
          (typeCode === "s" ? resolveClientEpisodeTitle(tmdbId, season, episode, matchedRow) : title);

        const initialMode = typeCode === "m" ? "relink_tmdb" : (opts?.initialMode || "move_se");
        activeEpisodeCorrectionState = {
          typeCode,
          tmdbId,
          title,
          season,
          episode,
          targetSeason: season,
          targetEpisode: episode,
          episodeTitle,
          telegramFileId,
          versionLabel,
          targetVersionLabel: versionLabel,
          quality,
          rawFilename,
          messageLink,
          reportId,
          mode: initialMode,
          relinkScope: "single_episode",
          selectedNewTmdbId: tmdbId,
          selectedNewTypeCode: typeCode,
          selectedNewTitle: title
        };

        renderEpisodeCorrectionModalDomClient();
      }

      function switchEpisodeCorrectionModeClient(nextMode) {
        if (!activeEpisodeCorrectionState) return;
        activeEpisodeCorrectionState.mode = nextMode;
        renderEpisodeCorrectionModalDomClient();
      }

      function renderEpisodeCorrectionModalDomClient() {
        const st = activeEpisodeCorrectionState;
        if (!st) return;
        const mount = ensureSubModalMountClient();
        const hadSpatialFocusInMount = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && mount.contains(currentSpatialEl));
        const epCodeOnly = st.typeCode === "s"
          ? ('S' + String(st.season).padStart(2, '0') + 'E' + String(st.episode).padStart(2, '0'))
          : 'Film';

        const allAdminFiles = (Array.isArray(state.activeDetails?.allStreamFiles) ? state.activeDetails.allStreamFiles : [])
          .slice()
          .sort((a, b) => {
            const sa = Number(a.season_number ?? 1);
            const sb = Number(b.season_number ?? 1);
            if (sa !== sb) return sa - sb;
            return Number(a.episode_number ?? 1) - Number(b.episode_number ?? 1);
          });

        const directEpisodeSwitcherHtml = (st.typeCode === "s" && allAdminFiles.length > 1) ? (
          '<div class="admin-sub-box" style="margin-bottom:10px;padding:8px 10px;border-radius:9px">' +
            '<label class="ui-inline" style="font-size:11px;font-weight:800;color:#7dd3fc;margin-bottom:4px">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Folge / Datei direkt wechseln (' + allAdminFiles.length + ' Dateien in dieser Serie):</span></label>' +
            '<select class="tma-select" style="width:100%;padding:7px 9px;font-size:12px;font-weight:700" onchange="switchEpisodeCorrectionTargetFileClient(this.value)">' +
              allAdminFiles.map((f, idx) => {
                const sn = Number(f.season_number ?? 1);
                const en = Number(f.episode_number ?? 1);
                const code = "S" + String(sn).padStart(2, "0") + "E" + String(en).padStart(2, "0");
                const epT = resolveClientEpisodeTitle(st.tmdbId, sn, en, f);
                const isCur = (st.telegramFileId && String(f.telegram_file_id) === String(st.telegramFileId)) ||
                  (!st.telegramFileId && sn === st.season && en === st.episode);
                const fnShort = f.raw_filename ? (" • " + f.raw_filename) : "";
                return '<option value="' + idx + '" ' + (isCur ? 'selected' : '') + '>' +
                  esc(code + " – " + epT + " [" + (f.quality || "1080p") + " · " + (f.versionLabel || f.version_label || "Originalfassung") + "]" + fnShort) +
                '</option>';
              }).join("") +
            '</select>' +
          '</div>'
        ) : '';

        const VERSION_PRESETS = [
          "Netflix-Fassung",
          "Originalfassung",
          "TV-Schnitt",
          "DVD-Fassung",
          "Extended Cut",
          "Director's Cut",
          "Uncut"
        ];

        tpMountSafeTemplateClient(mount, '<div class="submodal-backdrop" onclick="if(event.target===this)closeSubModalOverlayClient()">' +
            '<div class="submodal-box" role="dialog" aria-modal="true" aria-label="Folge oder Datei gezielt zuordnen" style="max-width:580px">' +
              '<div class="tp-overlay-header">' +
                '<div class="tp-overlay-title ui-inline">' + uiIcoClient("edit", "ui-ico-sm") + '<span>Folge / Datei gezielt zuordnen</span></div>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +

              directEpisodeSwitcherHtml +

              /* Klare Vorher -> Nachher Vergleichsbox */
              '<div class="ep-remap-compare-grid">' +
                '<div class="ep-remap-card">' +
                  '<div class="ui-inline" style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:0.4px">' + uiIcoClient("pin", "ui-ico-xs") + '<span>Aktuell zugeordnet (Vorher)</span></div>' +
                  '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                    '<span class="ep-code-badge ui-inline">' + (st.typeCode === "s" ? esc(epCodeOnly) : (uiIcoClient("film", "ui-ico-xs") + '<span>Film</span>')) + '</span>' +
                    '<div class="inline-marquee-wrap" data-marquee-always="1"><span class="inline-marquee-text" style="font-size:12.5px">' + esc(st.episodeTitle || st.title) + '</span></div>' +
                  '</div>' +
                  '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-top:2px">' +
                    formatQualityBadgeHtmlClient(st.quality) +
                    '<span class="stream-meta-pill">' + esc(st.versionLabel) + '</span>' +
                    (st.reportId ? '<span class="stream-meta-pill" style="border-color:#10b981;color:#34d399">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Meldung #' + st.reportId + '</span></span>' : '') +
                  '</div>' +
                  (st.rawFilename ? '<div class="ui-inline" style="margin-top:4px;font-family:monospace;font-size:10.5px;color:var(--text);word-break:break-all">' + uiIcoClient("file", "ui-ico-xs") + '<span>' + esc(st.rawFilename) + '</span></div>' : '<div style="margin-top:4px;font-size:10.5px;color:var(--muted)">Serie: <b>' + esc(st.title) + '</b></div>') +
                  (st.messageLink ? '<div style="margin-top:2px"><a class="ui-inline" href="' + esc(safeHttpUrl(st.messageLink)) + '" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;font-size:11px;text-decoration:underline">' + uiIcoClient("link", "ui-ico-xs") + '<span>Original-Nachricht in Telegram öffnen</span></a></div>' : '') +
                '</div>' +
                '<div class="ep-remap-compare-arrow">➔</div>' +
                '<div id="epCorrTargetPreviewCard" class="ep-remap-card target">' +
                  buildEpisodeCorrectionTargetCardInnerHtmlClient(st) +
                '</div>' +
              '</div>' +

              /* Modus-Umschalter im Ozean-Blau-Design */
              '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">' +
                (st.typeCode === "s" ? (
                  '<button type="button" class="season-tab-btn ' + (st.mode === 'move_se' ? 'active' : '') + '" aria-pressed="' + (st.mode === 'move_se' ? 'true' : 'false') + '" onclick="switchEpisodeCorrectionModeClient(\\'move_se\\')">' + uiIcoClient("hash", "ui-ico-xs") + '<span>Staffel & Folge anpassen</span></button>'
                ) : '') +
                '<button type="button" class="season-tab-btn ' + (st.mode === 'change_version' ? 'active' : '') + '" aria-pressed="' + (st.mode === 'change_version' ? 'true' : 'false') + '" onclick="switchEpisodeCorrectionModeClient(\\'change_version\\')">' + uiIcoClient("film", "ui-ico-xs") + '<span>Version / Schnittfassung</span></button>' +
                '<button type="button" class="season-tab-btn ' + (st.mode === 'relink_tmdb' ? 'active' : '') + '" aria-pressed="' + (st.mode === 'relink_tmdb' ? 'true' : 'false') + '" onclick="switchEpisodeCorrectionModeClient(\\'relink_tmdb\\')">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Andere TMDb-ID</span></button>' +
              '</div>' +

              /* MODUS 1: Staffel & Folge anpassen */
              (st.mode === "move_se" ? (
                '<div class="admin-sub-box" style="padding:12px;margin-bottom:12px">' +
                  '<div style="font-size:12px;color:var(--text);margin-bottom:8px">Wähle die korrekte <b>Ziel-Staffel</b> und <b>Ziel-Folge</b> für <b>' + esc(epCodeOnly + ' – ' + (st.episodeTitle || st.title)) + '</b>:</div>' +
                  '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
                    '<div>' +
                      '<label style="font-size:11px;color:var(--muted);font-weight:700;display:block;margin-bottom:4px">Ziel-Staffel (0 = Special)</label>' +
                      '<div style="display:flex;gap:4px;align-items:center">' +
                        '<button type="button" class="btn" style="padding:7px 10px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrNewSeasonInp\\',-1,0,99)" title="Staffel -1" aria-label="Staffel um 1 verringern">−</button>' +
                        '<input id="epCorrNewSeasonInp" class="tma-input" type="number" min="0" max="99" value="' + Number(st.targetSeason ?? st.season ?? 1) + '" oninput="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:8px 10px;font-size:13px;font-weight:800;text-align:center" />' +
                        '<button type="button" class="btn" style="padding:7px 10px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrNewSeasonInp\\',1,0,99)" title="Staffel +1" aria-label="Staffel um 1 erhöhen">＋</button>' +
                      '</div>' +
                    '</div>' +
                    '<div>' +
                      '<label style="font-size:11px;color:var(--muted);font-weight:700;display:block;margin-bottom:4px">Ziel-Folge</label>' +
                      '<div style="display:flex;gap:4px;align-items:center">' +
                        '<button type="button" class="btn" style="padding:7px 10px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrNewEpisodeInp\\',-1,1,999)" title="Folge -1" aria-label="Folge um 1 verringern">−</button>' +
                        '<input id="epCorrNewEpisodeInp" class="tma-input" type="number" min="1" max="999" value="' + Number(st.targetEpisode || st.episode) + '" oninput="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:8px 10px;font-size:13px;font-weight:800;text-align:center" />' +
                        '<button type="button" class="btn" style="padding:7px 10px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrNewEpisodeInp\\',1,1,999)" title="Folge +1" aria-label="Folge um 1 erhöhen">＋</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                '</div>'
              ) : '') +

              /* MODUS 2: Version / Schnittfassung wechseln */
              (st.mode === "change_version" ? (
                '<div class="admin-sub-box" style="padding:12px;margin-bottom:12px">' +
                  '<div style="font-size:12px;color:var(--text);margin-bottom:8px">Ordne <b>' + esc(epCodeOnly + ' – ' + (st.episodeTitle || st.title)) + '</b> einer Schnittfassung / Version zu:</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
                    VERSION_PRESETS.map(vp => {
                      const isPresetAct = (st.targetVersionLabel || st.versionLabel) === vp;
                      return '<button type="button" data-ep-corr-ver-preset="' + esc(vp) + '" class="season-tab-btn ' + (isPresetAct ? 'active' : '') + '" aria-pressed="' + (isPresetAct ? 'true' : 'false') + '" style="padding:4px 9px;font-size:11.5px" onclick="document.getElementById(\\'epCorrVersionInp\\').value=\\'' + escJs(vp) + '\\';updateEpisodeCorrectionLivePreviewClient()">' + esc(vp) + '</button>';
                    }).join("") +
                  '</div>' +
                  '<input id="epCorrVersionInp" class="tma-input" value="' + esc(st.targetVersionLabel || st.versionLabel) + '" oninput="updateEpisodeCorrectionLivePreviewClient()" placeholder="Eigene Versions-Bezeichnung (z.B. Netflix-Fassung)..." style="width:100%;padding:8px 10px;font-size:12.5px" />' +
                '</div>'
              ) : '') +

              /* MODUS 3: Mit anderer TMDb-ID (Serie + Staffel/Folge oder Film) verknüpfen */
              (st.mode === "relink_tmdb" ? (
                '<div class="admin-sub-box" style="padding:12px;margin-bottom:12px">' +
                  '<div style="font-size:12px;color:var(--text);margin-bottom:8px"><b>Umfang der Neu-Verknüpfung:</b></div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
                    '<button type="button" class="season-tab-btn ' + (st.relinkScope === 'single_episode' ? 'active' : '') + '" aria-pressed="' + (st.relinkScope === 'single_episode' ? 'true' : 'false') + '" onclick="activeEpisodeCorrectionState.relinkScope=\\'single_episode\\';renderEpisodeCorrectionModalDomClient()">' + uiIcoClient("target", "ui-ico-xs") + '<span>Nur ' + esc(epCodeOnly) + ' einzeln zuweisen</span></button>' +
                    '<button type="button" class="season-tab-btn ' + (st.relinkScope === 'entire_series' ? 'active' : '') + '" aria-pressed="' + (st.relinkScope === 'entire_series' ? 'true' : 'false') + '" onclick="activeEpisodeCorrectionState.relinkScope=\\'entire_series\\';renderEpisodeCorrectionModalDomClient()">' + uiIcoClient("box", "ui-ico-xs") + '<span>Ganze Serie / Alle Folgen umziehen</span></button>' +
                  '</div>' +

                  '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">' +
                    '<input id="epCorrTmdbSearchInp" class="tma-input" value="' + esc(st.title) + '" placeholder="Richtigen Titel oder TMDb-ID suchen..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();searchEpisodeCorrectionTmdbClient()}" style="flex:1;min-width:170px;padding:8px 10px;font-size:12px" />' +
                    '<button type="button" class="btn blue ui-inline" onclick="searchEpisodeCorrectionTmdbClient()">' + uiIcoClient("search", "ui-ico-xs") + '<span>Suchen</span></button>' +
                  '</div>' +

                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;margin-bottom:8px">' +
                    '<div>' +
                      '<label style="font-size:10.5px;color:var(--muted);display:block;margin-bottom:2px">Ziel-Typ</label>' +
                      '<select id="epCorrNewTypeSel" class="tma-select" onchange="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:7px;font-size:12px">' +
                        '<option value="s" ' + (st.selectedNewTypeCode === 's' ? 'selected' : '') + '>Serie</option>' +
                        '<option value="m" ' + (st.selectedNewTypeCode === 'm' ? 'selected' : '') + '>Film</option>' +
                      '</select>' +
                    '</div>' +
                    '<div>' +
                      '<label style="font-size:10.5px;color:var(--muted);display:block;margin-bottom:2px">Ziel TMDb-ID</label>' +
                      '<input id="epCorrNewTmdbIdInp" class="tma-input" type="number" value="' + st.selectedNewTmdbId + '" oninput="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:7px;font-size:12px;font-weight:800" />' +
                    '</div>' +
                    '<div>' +
                      '<label style="font-size:10.5px;color:var(--muted);display:block;margin-bottom:2px">Ziel-Staffel (0 = Special)</label>' +
                      '<div style="display:flex;gap:3px;align-items:center">' +
                        '<button type="button" class="btn" style="padding:5px 7px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrRelinkSeasonInp\\',-1,0,99)" title="Staffel -1" aria-label="Ziel-Staffel um 1 verringern">−</button>' +
                        '<input id="epCorrRelinkSeasonInp" class="tma-input" type="number" min="0" max="99" value="' + Number(st.targetSeason ?? st.season ?? 1) + '" oninput="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:7px 4px;font-size:12px;font-weight:800;text-align:center" />' +
                        '<button type="button" class="btn" style="padding:5px 7px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrRelinkSeasonInp\\',1,0,99)" title="Staffel +1" aria-label="Ziel-Staffel um 1 erhöhen">＋</button>' +
                      '</div>' +
                    '</div>' +
                    '<div>' +
                      '<label style="font-size:10.5px;color:var(--muted);display:block;margin-bottom:2px">Ziel-Folge</label>' +
                      '<div style="display:flex;gap:3px;align-items:center">' +
                        '<button type="button" class="btn" style="padding:5px 7px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrRelinkEpisodeInp\\',-1,1,999)" title="Folge -1" aria-label="Ziel-Folge um 1 verringern">−</button>' +
                        '<input id="epCorrRelinkEpisodeInp" class="tma-input" type="number" min="1" max="999" value="' + Number(st.targetEpisode || st.episode) + '" oninput="updateEpisodeCorrectionLivePreviewClient()" style="width:100%;padding:7px 4px;font-size:12px;font-weight:800;text-align:center" />' +
                        '<button type="button" class="btn" style="padding:5px 7px;font-weight:900" onclick="stepEpisodeCorrectionNumberClient(\\'epCorrRelinkEpisodeInp\\',1,1,999)" title="Folge +1" aria-label="Ziel-Folge um 1 erhöhen">＋</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +

                  '<div id="epCorrTmdbResultsBox" style="max-height:190px;overflow-y:auto;display:flex;flex-direction:column;gap:5px"></div>' +
                '</div>'
              ) : '') +

              '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn close-slate" onclick="closeSubModalOverlayClient()">Abbrechen</button>' +
                '<button type="button" class="btn green ui-inline" onclick="submitEpisodeCorrectionClient()">' + uiIcoClient("save", "ui-ico-xs") + '<span>Korrektur speichern</span></button>' +
              '</div>' +
            '</div>' +
          '</div>');

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          const curInMount = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected && mount.contains(currentSpatialEl));
          if (!curInMount) {
            const initFocus = mount.querySelector(".season-tab-btn.active, .btn.blue, .btn.green, .tp-close-btn");
            if (initFocus) setTimeout(() => { if (initFocus.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(initFocus, false); }, 20);
          }
        } else if (hadSpatialFocusInMount) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => { if (mount.isConnected && mount.firstElementChild) window.refreshModalAndEpisodeMarquees(mount); }, 40);
        }
      }

      let epCorrSearchReqSeq = 0;

      async function searchEpisodeCorrectionTmdbClient() {
        const q = (document.getElementById("epCorrTmdbSearchInp")?.value || "").trim();
        const resBox = document.getElementById("epCorrTmdbResultsBox");
        if (!q || !resBox) return;
        const isZeroWorkerCorr = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        const hasLocalTmdbCorr = Boolean(
          typeof hasLocalTmdbApiKeyClient === "function" &&
          hasLocalTmdbApiKeyClient() &&
          typeof fetchLocalTmdbSearchFallbackClient === "function"
        );
        if (isZeroWorkerCorr && !hasLocalTmdbCorr) {
          tpMountSafeTemplateClient(resBox, '<div class="ui-inline" style="font-size:11.5px;color:var(--muted);padding:6px">' + uiIcoClient("info", "ui-ico-xs") + '<span>Suche im lokalen 0-Worker-Modus nur mit lokalem TMDB-API-Key verfügbar.</span></div>');
          return;
        }
        const reqSeq = ++epCorrSearchReqSeq;
        tpMountSafeTemplateClient(resBox, '<div class="ui-inline" style="font-size:11.5px;color:#0284c7;padding:6px">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Suche auf TMDb & Fallback-APIs...</span></div>');
        try {
          const useDirectCorr = Boolean(
            isZeroWorkerCorr ||
            (typeof shouldUseDirectLocalTmdbFastPathClient === "function" && shouldUseDirectLocalTmdbFastPathClient())
          );
          let r = null;
          if (useDirectCorr && hasLocalTmdbCorr) {
            r = await fetchLocalTmdbSearchFallbackClient(q, "all", 1).catch(() => null);
          } else {
            try {
              r = await apiFetchJson(API_BASE + "/search?q=" + encodeURIComponent(q) + "&bypass=1");
            } catch (_corrErr) {
              r = null;
            }
            if ((!r || r.ok === false || !Array.isArray(r.items)) && hasLocalTmdbCorr) {
              r = await fetchLocalTmdbSearchFallbackClient(q, "all", 1).catch(() => null);
            }
          }
          if (reqSeq !== epCorrSearchReqSeq || !activeEpisodeCorrectionState) return;
          const liveResBox = document.getElementById("epCorrTmdbResultsBox");
          if (!liveResBox) return;
          if (!r || r.ok === false || r._httpStatus === 401 || r._httpStatus === 403) {
            tpMountSafeTemplateClient(liveResBox, '<div class="ui-inline" style="font-size:11.5px;color:#f87171;padding:6px">' + uiIcoClient("alert", "ui-ico-xs") + '<span>' + esc(r?.error || "Suche fehlgeschlagen.") + '</span></div>');
            return;
          }
          const items = r?.items || [];
          if (items.length === 0) {
            tpMountSafeTemplateClient(liveResBox, '<div style="font-size:11.5px;color:#f87171;padding:6px">Keine Treffer gefunden.</div>');
            return;
          }
          tpMountSafeTemplateClient(liveResBox, items.slice(0, 10).map(item => {
            const tc = item.media_type === "tv" ? "s" : "m";
            const yr = String(item.release_date || item.first_air_date || "").split("-")[0] || "k.A.";
            const tName = item.title || item.name || "Unbekannt";
            const pUrl = resolvePosterUrlClient(item.poster_path, "w92", item.external_poster_url || "");
            const isSel = activeEpisodeCorrectionState &&
              Number(activeEpisodeCorrectionState.selectedNewTmdbId) === Number(item.id) &&
              activeEpisodeCorrectionState.selectedNewTypeCode === tc;
            return '<div class="admin-sub-box" data-cand-id="' + Number(item.id) + '" data-cand-type="' + tc + '" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-color:' + (isSel ? '#38bdf8' : 'rgba(148,163,184,0.2)') + ';background:' + (isSel ? 'rgba(14,165,233,0.16)' : '') + '">' +
              '<div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">' +
                (pUrl ? '<img src="' + esc(pUrl) + '" alt="' + esc(tName) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="width:28px;height:42px;object-fit:cover;border-radius:4px;flex-shrink:0" />' : '') +
                '<div style="min-width:0;flex:1">' +
                  '<div style="font-size:12px;font-weight:800;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + (tc === "s" ? "📺 " : "🎬 ") + esc(tName) + ' (' + esc(yr) + ')</div>' +
                  '<div style="font-size:10.5px;color:#38bdf8">TMDb #' + Number(item.id) + '</div>' +
                '</div>' +
              '</div>' +
              '<button type="button" class="season-tab-btn ' + (isSel ? 'active' : '') + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" style="padding:4px 9px;font-size:11px" onclick="selectEpisodeCorrectionTmdbCandidateClient(\\'' + tc + '\\',' + Number(item.id) + ',\\'' + escJs(tName) + '\\')">' + (isSel ? '✓ Gewählt' : 'Auswählen') + '</button>' +
            '</div>';
          }).join(""));
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
        } catch (e) {
          if (reqSeq !== epCorrSearchReqSeq) return;
          const liveResBox = document.getElementById("epCorrTmdbResultsBox");
          if (liveResBox) tpMountSafeTemplateClient(liveResBox, '<div style="font-size:11.5px;color:#f87171;padding:6px">⚠️ Suche fehlgeschlagen.</div>');
        }
      }

      function selectEpisodeCorrectionTmdbCandidateClient(newTypeCode, newTmdbId, newTitle) {
        if (!activeEpisodeCorrectionState) return;
        activeEpisodeCorrectionState.selectedNewTypeCode = newTypeCode;
        activeEpisodeCorrectionState.selectedNewTmdbId = Number(newTmdbId);
        activeEpisodeCorrectionState.selectedNewTitle = newTitle;
        const typeSel = document.getElementById("epCorrNewTypeSel");
        const idInp = document.getElementById("epCorrNewTmdbIdInp");
        if (typeSel) typeSel.value = newTypeCode;
        if (idInp) idInp.value = String(newTmdbId);
        updateEpisodeCorrectionLivePreviewClient();
        const resBox = document.getElementById("epCorrTmdbResultsBox");
        if (resBox) {
          resBox.querySelectorAll(".admin-sub-box[data-cand-id]").forEach(row => {
            const isMatch = Number(row.getAttribute("data-cand-id")) === Number(newTmdbId) &&
              (row.getAttribute("data-cand-type") || "") === String(newTypeCode || "");
            row.style.borderColor = isMatch ? "#38bdf8" : "rgba(148,163,184,0.2)";
            row.style.background = isMatch ? "rgba(14,165,233,0.16)" : "";
            const btn = row.querySelector("button");
            if (btn) {
              btn.classList.toggle("active", isMatch);
              btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
              btn.textContent = isMatch ? "✓ Gewählt" : "Auswählen";
            }
          });
        }
        showHudToast("🎯 Ziel gewählt: " + newTitle + " (#" + newTmdbId + ") – Vorschau oben aktualisiert!");
      }

      let epCorrSubmitInFlight = false;

      async function submitEpisodeCorrectionClient() {
        const st = activeEpisodeCorrectionState;
        if (!st || epCorrSubmitInFlight) return;
        const isZeroWorkerSubmitCorr = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerSubmitCorr) {
          showHudToast("📴 Offline-Modus: Korrekturen erfordern eine aktive Server-Verbindung.");
          return;
        }
        epCorrSubmitInFlight = true;
        const payload = {
          mode: st.mode,
          scope: st.relinkScope || "single_episode",
          oldTypeCode: st.typeCode,
          oldTmdbId: st.tmdbId,
          seriesId: st.tmdbId,
          oldSeason: st.season,
          oldEpisode: st.episode,
          telegramFileId: st.telegramFileId,
          reportId: st.reportId || 0,
          autoResolveReport: true
        };

        if (st.mode === "move_se") {
          const sRaw = document.getElementById("epCorrNewSeasonInp")?.value;
          const eRaw = document.getElementById("epCorrNewEpisodeInp")?.value;
          payload.newSeason = Math.max(0, (sRaw !== undefined && sRaw !== "") ? Number(sRaw) : Number(st.season ?? 1));
          payload.newEpisode = Math.max(1, (eRaw !== undefined && eRaw !== "") ? Number(eRaw) : Number(st.episode ?? 1));
        } else if (st.mode === "change_version") {
          payload.newVersionLabel = String(document.getElementById("epCorrVersionInp")?.value || st.versionLabel || "Originalfassung").trim();
        } else if (st.mode === "relink_tmdb") {
          payload.newTypeCode = document.getElementById("epCorrNewTypeSel")?.value === "m" ? "m" : "s";
          payload.newTmdbId = Number(document.getElementById("epCorrNewTmdbIdInp")?.value || st.selectedNewTmdbId || 0);
          const rsRaw = document.getElementById("epCorrRelinkSeasonInp")?.value;
          const reRaw = document.getElementById("epCorrRelinkEpisodeInp")?.value;
          payload.newSeason = Math.max(0, (rsRaw !== undefined && rsRaw !== "") ? Number(rsRaw) : Number(st.season ?? 1));
          payload.newEpisode = Math.max(1, (reRaw !== undefined && reRaw !== "") ? Number(reRaw) : Number(st.episode ?? 1));
        }

        setBusyState(true, "💾 Speichere Korrektur in D1 & aktualisiere Episoden...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/reassign-episode", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Korrektur konnte nicht gespeichert werden."));
            return;
          }
          if (st.reportId) {
            if (Array.isArray(window._adminReportsCache)) {
              window._adminReportsCache = window._adminReportsCache.map(rep =>
                rep && Number(rep.id) === Number(st.reportId)
                  ? { ...rep, status: "resolved", resolved_at: Date.now() }
                  : rep
              );
            }
            if (window._lastAdminOverviewCache && Array.isArray(window._lastAdminOverviewCache.reports)) {
              window._lastAdminOverviewCache.reports = window._adminReportsCache;
              window._lastAdminOverviewCache.openReportsCount = (window._adminReportsCache || []).filter(rep => rep && rep.status === "open").length;
            }
          }
          clearClientMediaCaches();
          closeSubModalOverlayClient();
          showHudToast("✅ Folge erfolgreich korrigiert" + (st.reportId ? " & Fehlermeldung automatisch als gelöst markiert!" : "!"));

          if (st.mode === "relink_tmdb" && r.newTmdbId && (r.scope === "entire_series" || Number(r.newTmdbId) !== Number(st.tmdbId))) {
            await openDetails(r.newTypeCode || "s", r.newTmdbId, false, "", "", r.newSeason ?? 1);
          } else if (st.typeCode === "s") {
            const targetSeasonToLoad = st.mode === "move_se" ? Number(payload.newSeason ?? st.season) : st.season;
            await openDetails("s", st.tmdbId, false, "", "", targetSeasonToLoad);
          } else {
            await openDetails("m", st.tmdbId, false);
          }
          if (state.currentView === "admin") {
            await loadAdminPanelView(true);
          }
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Korrektur konnte nicht gespeichert werden."));
        } finally {
          epCorrSubmitInFlight = false;
          setBusyState(false);
        }
      }

      // "Fehler melden"-Modal (für freigeschaltete VIP-Mitglieder und Admins)
      function openMediaReportModal(opts) {
        const vipAllowed = isCurrentUserVip();
        if (!vipAllowed && !state.authUser?.isAdmin) {
          showHudToast("🔒 Diese Funktion ist für dieses Konto nicht verfügbar.");
          return;
        }
        const typeCode = opts?.typeCode === "s" ? "s" : "m";
        const tmdbId = Number(opts?.tmdbId || state.activeDetails?.id || 0);
        const title = String(opts?.title || state.activeDetails?.title || "Unbekannt");
        const season = opts?.season != null ? Number(opts.season) : null;
        const episode = opts?.episode != null ? Number(opts.episode) : null;
        const episodeTitle = String(opts?.episodeTitle || "");
        const telegramFileId = String(opts?.telegramFileId || "");
        const versionLabel = String(opts?.versionLabel || "");

        activeMediaReportState = {
          typeCode,
          tmdbId,
          title,
          season,
          episode,
          episodeTitle,
          telegramFileId,
          versionLabel,
          reasonCode: typeCode === "s" && season != null ? "wrong_episode" : "wrong_media",
          draftNote: ""
        };

        renderMediaReportModalDomClient();
      }

      function selectMediaReportReasonClient(nextCode) {
        if (!activeMediaReportState) return;
        const noteEl = document.getElementById("mediaReportNoteInp");
        if (noteEl) {
          activeMediaReportState.draftNote = noteEl.value;
        }
        activeMediaReportState.reasonCode = nextCode;
        renderMediaReportModalDomClient();
      }

      function renderMediaReportModalDomClient() {
        const st = activeMediaReportState;
        if (!st) return;
        const mount = ensureSubModalMountClient();
        const hadSpatialFocusInReport = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && mount.contains(currentSpatialEl));
        const epTag = st.typeCode === "s" && st.season != null
          ? (' • S' + String(st.season).padStart(2, '0') + 'E' + String(st.episode || 1).padStart(2, '0') + (st.episodeTitle ? (' (' + esc(st.episodeTitle) + ')') : ''))
          : '';

        const REASONS = [
          { code: "wrong_media", ico: "film", label: "Falscher Film / Falsche Serie" },
          { code: "wrong_episode", ico: "hash", label: "Falsche Staffel- oder Folgennummer" },
          { code: "broken_video", ico: "x", label: "Video defekt / Lädt nicht" },
          { code: "audio_sub", ico: "mute", label: "Tonspur / Sprache fehlt oder asynchron" },
          { code: "other", ico: "chat", label: "Sonstiges" }
        ];

        tpMountSafeTemplateClient(mount, '<div class="submodal-backdrop" onclick="if(event.target===this)closeSubModalOverlayClient()">' +
            '<div class="submodal-box" role="dialog" aria-modal="true" aria-label="Fehler melden">' +
              '<div class="tp-overlay-header">' +
                '<div class="tp-overlay-title ui-inline" style="color:#f59e0b">' + uiIcoClient("alert", "ui-ico-sm") + '<span>Fehler melden</span></div>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +

              '<div style="padding:9px 11px;border-radius:8px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);margin-bottom:12px;font-size:12px">' +
                '<div style="font-weight:800;color:var(--text)">' + esc(st.title) + '<span style="color:#f59e0b">' + epTag + '</span></div>' +
                (st.versionLabel ? '<div style="font-size:11px;color:var(--muted);margin-top:2px">Version: <b>' + esc(st.versionLabel) + '</b></div>' : '') +
              '</div>' +

              '<div style="font-size:12px;color:var(--text);font-weight:700;margin-bottom:6px">Was stimmt mit diesem Eintrag nicht?</div>' +
              '<div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">' +
                REASONS.map(r => {
                  const isSel = st.reasonCode === r.code;
                  return '<button type="button" class="btn ui-inline ' + (isSel ? 'red' : '') + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" style="justify-content:flex-start;padding:9px 12px;font-size:12.5px;text-align:left;' + (isSel ? '' : 'background:var(--card);') + '" onclick="selectMediaReportReasonClient(\\'' + r.code + '\\')">' +
                    uiIcoClient(isSel ? "radio_on" : "radio_off", "ui-ico-xs") +
                    uiIcoClient(r.ico, "ui-ico-xs") +
                    '<span>' + esc(r.label) + '</span>' +
                  '</button>';
                }).join("") +
              '</div>' +

              '<div style="margin-bottom:12px">' +
                '<label style="font-size:11.5px;color:var(--muted);font-weight:700;display:block;margin-bottom:4px">Kurze Notiz (optional, z.B. „Ist eigentlich Staffel 2 Folge 5“):</label>' +
                '<textarea id="mediaReportNoteInp" class="tma-textarea" rows="2" placeholder="Optionale Hinweise für den Admin..." oninput="if(activeMediaReportState)activeMediaReportState.draftNote=this.value" style="width:100%;padding:8px 10px;border-radius:8px;font-size:12px;resize:vertical">' + esc(st.draftNote || '') + '</textarea>' +
              '</div>' +

              '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn" onclick="closeSubModalOverlayClient()">Abbrechen</button>' +
                '<button type="button" class="btn amber ui-inline" onclick="submitMediaReportClient()">' + uiIcoClient("send", "ui-ico-xs") + '<span>Meldung absenden</span></button>' +
              '</div>' +
            '</div>' +
          '</div>');
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          const initFocus = mount.querySelector(".btn.red") || mount.querySelector(".btn.amber, .tp-close-btn");
          if (initFocus) setTimeout(() => { if (initFocus.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(initFocus, false); }, 20);
        } else if (hadSpatialFocusInReport) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      let mediaReportSubmitInFlight = false;

      async function submitMediaReportClient() {
        const st = activeMediaReportState;
        if (!st || mediaReportSubmitInFlight) return;
        const isZeroWorkerReport = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerReport) {
          showHudToast("📴 Offline-Modus: Fehlermeldungen benötigen eine Verbindung zum Worker-Server.");
          return;
        }
        mediaReportSubmitInFlight = true;
        const note = String(document.getElementById("mediaReportNoteInp")?.value || "").trim();
        setBusyState(true, "Sende Fehlermeldung an Admin...");
        try {
          const r = await apiFetchJson(API_BASE + "/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              typeCode: st.typeCode,
              tmdbId: st.tmdbId,
              title: st.title,
              seasonNumber: st.season,
              episodeNumber: st.episode,
              episodeTitle: st.episodeTitle,
              telegramFileId: st.telegramFileId,
              versionLabel: st.versionLabel,
              reasonCode: st.reasonCode,
              note
            })
          });
          if (!r || !r.ok) {
            showHudToast(r?.error || "Meldung konnte nicht gesendet werden.");
            return;
          }
          closeSubModalOverlayClient();
          showHudToast("Danke! Deine Fehlermeldung wurde gespeichert und an den Admin gemeldet.");
        } catch (err) {
          showHudToast(err?.message || "Meldung konnte nicht gesendet werden.");
        } finally {
          mediaReportSubmitInFlight = false;
          setBusyState(false);
        }
      }

      async function openReportCorrectionWorkflowClient(reportObj) {
        if (!reportObj) return;
        const tc = reportObj.type_code === "s" ? "s" : "m";
        const tid = Number(reportObj.tmdb_id || 0);
        const sNum = Math.max(0, Number(reportObj.season_number ?? 1));
        const eNum = Math.max(0, Number(reportObj.episode_number ?? 1));
        const initialMode = reportObj.reason_code === "wrong_media" ? "relink_tmdb" : (tc === "s" ? "move_se" : "relink_tmdb");
        window._pendingEpisodeCorrectionArgs = {
          typeCode: tc,
          tmdbId: tid,
          title: reportObj.title || "Titel",
          season: sNum,
          episode: eNum,
          episodeTitle: reportObj.episode_title || "",
          telegramFileId: reportObj.telegram_file_id || "",
          versionLabel: reportObj.version_label || "Originalfassung",
          reportId: Number(reportObj.id || 0),
          initialMode
        };
        await openDetails(tc, tid, false, reportObj.title || "", "", tc === "s" ? sNum : null);
      }

      function syncAdminReportsCacheClient(reportsList) {
        const cleanList = Array.isArray(reportsList) ? reportsList : [];
        window._adminReportsCache = cleanList;
        if (window._lastAdminOverviewCache && typeof window._lastAdminOverviewCache === "object") {
          window._lastAdminOverviewCache.reports = cleanList;
          window._lastAdminOverviewCache.openReportsCount = cleanList.filter(rep => rep && rep.status === "open").length;
        }
      }

      let adminReportMutationInFlight = false;

      async function adminResolveMediaReportClient(reportId) {
        const isZeroWorkerRepMut = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerRepMut) {
          showHudToast("📴 Offline-Modus: Admin-Meldungen benötigen eine Verbindung zum Worker-Server.");
          return;
        }
        if (adminReportMutationInFlight) return;
        adminReportMutationInFlight = true;
        setBusyState(true, "✅ Markiere Meldung als gelöst...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "resolve", reportId: Number(reportId) })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Meldung konnte nicht als gelöst markiert werden."));
            return;
          }
          if (Array.isArray(r.reports)) {
            syncAdminReportsCacheClient(r.reports);
          } else if (Array.isArray(window._adminReportsCache)) {
            syncAdminReportsCacheClient(
              window._adminReportsCache.map(rep =>
                rep && (Number(rep.id) === Number(reportId) || Number(rep.created_at) === Number(reportId))
                  ? { ...rep, status: "resolved", resolved_at: Date.now() }
                  : rep
              )
            );
          }
          showHudToast("✅ Meldung #" + reportId + " als gelöst markiert.");
          await loadAdminPanelView(true);
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Meldung konnte nicht als gelöst markiert werden."));
        } finally {
          adminReportMutationInFlight = false;
          setBusyState(false);
        }
      }

      async function adminDeleteMediaReportClient(reportId) {
        const isZeroWorkerRepDel = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerRepDel) {
          showHudToast("📴 Offline-Modus: Admin-Meldungen benötigen eine Verbindung zum Worker-Server.");
          return;
        }
        if (adminReportMutationInFlight) return;
        adminReportMutationInFlight = true;
        setBusyState(true, "🗑️ Lösche Meldung...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "delete", reportId: Number(reportId) })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Meldung konnte nicht gelöscht werden."));
            return;
          }
          if (Array.isArray(r.reports)) {
            syncAdminReportsCacheClient(r.reports);
          } else if (Array.isArray(window._adminReportsCache)) {
            syncAdminReportsCacheClient(
              window._adminReportsCache.filter(rep => rep && Number(rep.id) !== Number(reportId) && Number(rep.created_at) !== Number(reportId))
            );
          }
          showHudToast("🗑️ Meldung gelöscht.");
          await loadAdminPanelView(true);
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Meldung konnte nicht gelöscht werden."));
        } finally {
          adminReportMutationInFlight = false;
          setBusyState(false);
        }
      }

      async function adminClearAllMediaReportsClient(onlyResolved = false) {
        const isZeroWorkerRepClr = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerRepClr) {
          showHudToast("📴 Offline-Modus: Admin-Meldungen benötigen eine Verbindung zum Worker-Server.");
          return;
        }
        if (adminReportMutationInFlight) return;
        const label = onlyResolved ? "alle bereits gelösten Fehlermeldungen" : "ALLE Fehlermeldungen (offene & gelöste)";
        const ok = await showCustomConfirm("Möchtest du wirklich " + label + " unwiderruflich aus D1 löschen?", "🗑️ Jetzt löschen");
        if (!ok || adminReportMutationInFlight) return;
        adminReportMutationInFlight = true;
        setBusyState(true, "🗑️ Bereinige Fehlermeldungen in D1...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: onlyResolved ? "clear_resolved" : "clear_all" })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Fehlermeldungen konnten nicht bereinigt werden."));
            return;
          }
          if (Array.isArray(r.reports)) {
            syncAdminReportsCacheClient(r.reports);
          } else {
            syncAdminReportsCacheClient(onlyResolved ? (window._adminReportsCache || []).filter(rep => rep && rep.status !== "resolved") : []);
          }
          showHudToast(onlyResolved ? "🧹 Alle gelösten Meldungen entfernt." : "🗑️ Alle Fehlermeldungen komplett zurückgesetzt.");
          await loadAdminPanelView(true);
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Fehlermeldungen konnten nicht bereinigt werden."));
        } finally {
          adminReportMutationInFlight = false;
          setBusyState(false);
        }
      }

      function renderEpisodeStoryModalDomClient() {
        const st = activeEpisodeStoryState;
        if (!st) return;
        const mount = ensureSubModalMountClient();
        const hadSpatialFocusInStory = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && mount.contains(currentSpatialEl));
        const prevNavDir = (() => {
          const cur = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && mount.contains(currentSpatialEl))
            ? currentSpatialEl
            : (document.activeElement && mount.contains(document.activeElement) ? document.activeElement : null);
          return cur && cur.getAttribute ? (cur.getAttribute("data-ep-story-nav") || "") : "";
        })();
        const epCode = 'S' + String(st.season).padStart(2, '0') + 'E' + String(st.episode).padStart(2, '0');
        const seasonCacheMatchesStory = Boolean(
          Array.isArray(activeSeasonCacheEpisodes) &&
          typeof activeSeasonCacheSeriesId !== "undefined" &&
          Number(activeSeasonCacheSeriesId) === Number(st.seriesId) &&
          (typeof activeSeasonCacheSeason === "undefined" || activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === Number(st.season))
        );
        const cachedList = seasonCacheMatchesStory ? activeSeasonCacheEpisodes : [];
        const curIdx = cachedList.findIndex(e => Number(e.episode_number) === Number(st.episode));
        const prevEp = curIdx > 0 ? cachedList[curIdx - 1] : null;
        const nextEp = (curIdx >= 0 && curIdx < cachedList.length - 1) ? cachedList[curIdx + 1] : null;
        const cachedEpObj = curIdx >= 0 ? cachedList[curIdx] : null;

        const isTvEpStory = Boolean(document.body && document.body.dataset && document.body.dataset.device === "tv");
        const storyImgSize = isTvEpStory ? "w500" : "w780";
        const activeSeriesDetail = (
          state.activeDetails &&
          String(state.activeDetails.id) === String(st.seriesId) &&
          (state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s")
        ) ? state.activeDetails : null;
        const seriesFallbackImg = activeSeriesDetail
          ? resolvePosterUrlClient(
              activeSeriesDetail.backdrop_path || activeSeriesDetail.backdrop || activeSeriesDetail.poster_path || activeSeriesDetail.poster || "",
              storyImgSize,
              activeSeriesDetail.backdropUrl || activeSeriesDetail.posterUrl || activeSeriesDetail.external_poster_url || ""
            )
          : "";
        const stillUrl = resolvePosterUrlClient(st.stillPath, storyImgSize, seriesFallbackImg);

        const v1StoryHit = typeof isTelePortV1TitleObjClient === "function"
          ? isTelePortV1TitleObjClient(state.activeDetails, "s", st.seriesId || state.activeDetails?.id)
          : false;
        const vipAllowed = isCurrentUserVip() || Boolean(v1StoryHit);
        const activeFile = cachedEpObj?._resolvedActiveFile || (Array.isArray(cachedEpObj?.files) && cachedEpObj.files[0]) || null;
        const activeFid = String(activeFile?.telegram_file_id || activeFile?.file_id || "");
        const activeQual = String(activeFile?.quality || "1080p");
        const activeSizeStr = activeFile ? formatFileSizeClient(activeFile.file_size) : "";
        const activeVerLbl = activeFile ? (cleanUserVisibleStreamTagsClient(activeFile.versionLabel || activeFile.tags || "Originalfassung") || "Originalfassung") : "";
        const isActiveFileRar = Boolean(
          activeFile && (
            String(activeFile.codec || "").toUpperCase() === "RAR" ||
            /^RAR/i.test(String(activeFile.part || "")) ||
            /\\.rar$/i.test(String(activeFile.raw_filename || ""))
          )
        );
        const isV1EpStoryBtn = Boolean(!isActiveFileRar && activeFile && typeof isTelePortV1StreamFileClient === "function" && isTelePortV1StreamFileClient(activeFile, state.activeDetails));
        const storyEpSaveKey = "ep_" + Number(st.seriesId) + "_" + Number(st.season) + "_" + Number(st.episode);
        const isSavedEp = Boolean(cachedEpObj?.isSaved || (typeof savedKeysSet !== "undefined" && savedKeysSet.has(storyEpSaveKey)));
        const seasonBannerLabel = Number(st.season) === 0 ? "Specials" : ("Staffel " + Number(st.season));

        tpMountSafeTemplateClient(mount, '<div class="submodal-backdrop" onclick="if(event.target===this)closeSubModalOverlayClient()">' +
            '<div class="submodal-box" role="dialog" aria-modal="true" aria-label="' + esc(epCode + ' – ' + (st.epName || ('Folge ' + st.episode))) + '" style="max-width:560px;padding:0;overflow:hidden">' +
              (stillUrl ? (
                '<div class="tp-dark-showcase-card" style="position:relative;width:100%;height:175px;background:#050814;overflow:hidden;border-bottom:1px solid rgba(56,189,248,0.22)">' +
                  '<img src="' + esc(stillUrl) + '" alt="' + esc(st.epName) + '" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display=\\'none\\'" style="width:100%;height:100%;object-fit:cover;opacity:0.86" />' +
                  '<div style="position:absolute;inset:0;background:linear-gradient(to top, rgba(7,12,26,0.98) 4%, rgba(7,12,26,0.35) 55%, rgba(7,12,26,0.65) 100%)"></div>' +
                  '<div style="position:absolute;top:12px;left:14px;right:14px;display:flex;justify-content:space-between;align-items:center;gap:10px">' +
                    '<span class="ep-code-badge" style="font-size:12px;padding:4px 10px;background:rgba(2,132,199,0.9);color:#fff">' + esc(epCode) + '</span>' +
                    '<button type="button" id="epStoryCloseBtn" class="btn close-slate tp-close-btn is-glass" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
                  '</div>' +
                  '<div style="position:absolute;bottom:12px;left:16px;right:16px">' +
                    '<div style="font-size:11px;color:#7dd3fc;font-weight:700;margin-bottom:2px">' + esc(state.activeDetails?.title || "Serie") + ' · ' + esc(seasonBannerLabel) + '</div>' +
                    '<div style="font-size:17px;font-weight:900;color:#fff;line-height:1.25">' + esc(st.epName || ("Folge " + st.episode)) + '</div>' +
                  '</div>' +
                '</div>'
              ) : (
                '<div class="tp-overlay-header" style="padding:16px 20px 12px;margin-bottom:0">' +
                  '<div style="display:flex;align-items:center;gap:10px;min-width:0">' +
                    '<span class="ep-code-badge">' + esc(epCode) + '</span>' +
                    '<div class="tp-overlay-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(st.epName || ("Folge " + st.episode)) + '</div>' +
                  '</div>' +
                  '<button type="button" id="epStoryCloseBtn" class="btn close-slate tp-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
                '</div>'
              )) +

              '<div style="padding:14px 16px;display:flex;flex-direction:column;gap:12px">' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:11.5px;color:var(--muted)">' +
                  (st.airDate ? '<span class="stream-meta-pill">📅 ' + esc(st.airDate) + '</span>' : '') +
                  (st.runtime > 0 ? '<span class="stream-meta-pill">⏱️ ' + Number(st.runtime) + ' Min.</span>' : '') +
                  (st.voteAverage > 0 ? '<span class="stream-meta-pill tags">⭐ ' + Number(st.voteAverage).toFixed(1) + '</span>' : '') +
                  ((typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(activeFid, "s_" + Number(st.seriesId) + "_" + Number(st.season) + "_" + Number(st.episode))) ? '<span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>' : '') +
                  '<span class="ep-progress-badge">👁️ Als gesehen markiert</span>' +
                '</div>' +

                '<div class="ep-story-body-box">' +
                  (st.loading && !st.overview
                    ? '<span style="color:var(--accent-primary)">⏳ Lade deutsche Episoden-Beschreibung...</span>'
                    : esc(st.overview || "Für diese Episode liegt aktuell noch keine ausführliche deutsche Inhaltsangabe vor.")) +
                '</div>' +

                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                    ((vipAllowed && activeFid) ? (
                      ((isActiveFileRar || (typeof isRealBotSendableFileClient === "function" ? isRealBotSendableFileClient(activeFile) : !activeFid.startsWith("tpv1:"))) ? (
                        '<button type="button" id="epStoryPlayBtn" class="' + (isActiveFileRar ? 'btn amber' : 'btn-stream-clean is-bot-send') + '" ' + (isActiveFileRar ? 'data-archive="1" ' : '') + 'data-bot-send-btn="1" data-delivery-mode="bot" data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + st.epName) + '" data-qual="' + esc(activeQual) + '" data-sid="' + Number(st.seriesId) + '" data-sn="' + Number(st.season) + '" data-en="' + Number(st.episode) + '" data-epname="' + esc(st.epName) + '" data-size="' + esc(activeSizeStr) + '" data-tags="' + esc(activeVerLbl) + '" onclick="closeSubModalOverlayClient();requestTelegramStreamFromBtn(this)">' +
                          (isActiveFileRar ? '📦 RAR senden' : ('▶ Senden (' + esc(activeQual) + ')')) +
                        '</button>'
                      ) : '') +
                      (isV1EpStoryBtn ? (
                        '<button type="button" id="epStoryDirectPlayBtn" class="btn-stream-clean is-direct-play' + ((typeof hasTelePortDirectPlayApiKeysClient === "function" && !hasTelePortDirectPlayApiKeysClient()) ? ' is-direct-needs-key' : '') + '" data-tpv1-direct-play="1" data-delivery-mode="direct" data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + st.epName) + '" data-qual="' + esc(activeQual) + '" data-sid="' + Number(st.seriesId) + '" data-sn="' + Number(st.season) + '" data-en="' + Number(st.episode) + '" data-epname="' + esc(st.epName) + '" data-size="' + esc(activeSizeStr) + '" data-tags="' + esc(activeVerLbl) + '" onclick="closeSubModalOverlayClient();requestTelegramStreamFromBtn(this)">' +
                          '▶ Direkt abspielen (' + esc(activeQual) + ')' +
                        '</button>'
                      ) : '')
                    ) : '') +
                    '<button type="button" class="btn" aria-pressed="' + (isSavedEp ? 'true' : 'false') + '" data-ep-story-save-key="' + storyEpSaveKey + '" onclick="toggleEpisodeSave(' + Number(st.seriesId) + ',' + Number(st.season) + ',' + Number(st.episode) + ')">' +
                      (isSavedEp ? '✓ Gemerkt' : '🔖 Folge merken') +
                    '</button>' +
                  '</div>' +

                  '<div style="display:flex;gap:6px;align-items:center">' +
                    (prevEp ? (
                      '<button type="button" data-ep-story-nav="prev" class="season-tab-btn" style="padding:5px 10px;font-size:11.5px" data-sid="' + Number(st.seriesId) + '" data-sn="' + Number(st.season) + '" data-en="' + Number(prevEp.episode_number) + '" data-epname="' + esc(prevEp.name || '') + '" onclick="openEpisodeStoryFromEl(this)" title="Vorherige Folge: ' + esc(prevEp.name || '') + '">◀ S' + String(st.season).padStart(2,'0') + 'E' + String(prevEp.episode_number).padStart(2,'0') + '</button>'
                    ) : '') +
                    (nextEp ? (
                      '<button type="button" data-ep-story-nav="next" class="season-tab-btn" style="padding:5px 10px;font-size:11.5px" data-sid="' + Number(st.seriesId) + '" data-sn="' + Number(st.season) + '" data-en="' + Number(nextEp.episode_number) + '" data-epname="' + esc(nextEp.name || '') + '" onclick="openEpisodeStoryFromEl(this)" title="Nächste Folge: ' + esc(nextEp.name || '') + '">S' + String(st.season).padStart(2,'0') + 'E' + String(nextEp.episode_number).padStart(2,'0') + ' ▶</button>'
                    ) : '') +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>');

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const preferredNavBtn = prevNavDir
          ? (mount.querySelector('[data-ep-story-nav="' + prevNavDir + '"]') || mount.querySelector('[data-ep-story-nav]'))
          : null;
        const focusTarget = preferredNavBtn || document.getElementById("epStoryPlayBtn") || document.getElementById("epStoryCloseBtn");
        if (focusTarget && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          setTimeout(() => { if (focusTarget.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(focusTarget, false); }, 25);
        } else if (hadSpatialFocusInStory) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function openEpisodeStoryFromEl(el) {
        if (!el) return;
        const sid = Number(el.getAttribute("data-sid") || 0);
        const sn = Number(el.getAttribute("data-sn") || 0);
        const en = Number(el.getAttribute("data-en") || 0);
        const epName = String(el.getAttribute("data-epname") || "");
        openEpisodeStory(sid, sn, en, epName);
      }

      const clientEpisodeStoryCache = new Map();
      const clientEpisodeStoryInflight = new Map();

      async function openEpisodeStory(seriesId, season, episode, epName = "") {
        setSeriesProgress(seriesId, season, episode, epName);
        const epStoryCacheKey = String(Number(seriesId)) + ":" + String(Number(season)) + ":" + String(Number(episode));
        const cachedStoryHit = clientEpisodeStoryCache.get(epStoryCacheKey);
        const hasFreshStoryHit = Boolean(cachedStoryHit && (Date.now() - cachedStoryHit.ts) < 1800000);
        const seasonCacheMatchesOpen = Boolean(
          Array.isArray(activeSeasonCacheEpisodes) &&
          typeof activeSeasonCacheSeriesId !== "undefined" &&
          Number(activeSeasonCacheSeriesId) === Number(seriesId) &&
          (typeof activeSeasonCacheSeason === "undefined" || activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === Number(season))
        );
        const cachedList = seasonCacheMatchesOpen ? activeSeasonCacheEpisodes : [];
        const cachedEp = cachedList.find(e => Number(e.episode_number) === Number(episode)) || null;
        const skipServerEpStory = Boolean(
          hasFreshStoryHit ||
          window._tpServerDetailsUnavailable ||
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          (typeof isLocalTmdbPreferDirectEnabledClient === "function" && isLocalTmdbPreferDirectEnabledClient()) ||
          state._v1OnlyDiscoverMode ||
          state._v1OnlySearchMode
        );
        activeEpisodeStoryState = {
          seriesId: Number(seriesId),
          season: Number(season),
          episode: Number(episode),
          epName: String((hasFreshStoryHit && cachedStoryHit.episode?.name) || epName || cachedEp?.name || ("Folge " + episode)),
          overview: String((hasFreshStoryHit && cachedStoryHit.episode?.overview) || cachedEp?.overview || ""),
          airDate: String((hasFreshStoryHit && cachedStoryHit.episode?.air_date) || cachedEp?.air_date || ""),
          stillPath: String((hasFreshStoryHit && cachedStoryHit.episode?.still_path) || cachedEp?.still_path || ""),
          voteAverage: Number((hasFreshStoryHit && cachedStoryHit.episode?.vote_average) || cachedEp?.vote_average || 0),
          runtime: Number((hasFreshStoryHit && cachedStoryHit.episode?.runtime) || cachedEp?.runtime || 0),
          loading: !skipServerEpStory
        };
        renderEpisodeStoryModalDomClient();
        const curSeasonBox = document.getElementById("seasonBox");
        const expectedSeasonKey = String(seriesId) + "_" + String(season);
        const seasonAlreadyRendered = Boolean(
          curSeasonBox &&
          curSeasonBox.querySelector("#seasonEpisodesListWrap") &&
          (
            curSeasonBox.dataset.renderedSeasonKey === expectedSeasonKey ||
            (state.activeDetails && String(state.activeDetails.id) === String(seriesId) && Number(state.activeDetails._activeLoadedSeason) === Number(season))
          )
        );
        const canSyncSeasonInBackground = Boolean(
          curSeasonBox &&
          state.activeDetails &&
          state.activeDetails.typeCode === "s" &&
          String(state.activeDetails.id) === String(seriesId)
        );
        if (!seasonAlreadyRendered && canSyncSeasonInBackground) {
          loadSeason(seriesId, season, false, false);
        }
        if (skipServerEpStory) {
          return;
        }
        try {
          let p = clientEpisodeStoryInflight.get(epStoryCacheKey);
          if (!p) {
            p = apiFetchJson(
              API_BASE + "/episode-story?seriesId=" + encodeURIComponent(seriesId) +
              "&season=" + encodeURIComponent(season) +
              "&episode=" + encodeURIComponent(episode)
            ).finally(() => {
              clientEpisodeStoryInflight.delete(epStoryCacheKey);
            });
            clientEpisodeStoryInflight.set(epStoryCacheKey, p);
          }
          const r = await p;
          const hasStoryPayload = Boolean(
            r && r.ok && (
              (r.episode && String(r.episode.overview || "").trim())
            )
          );
          if (hasStoryPayload) {
            if (clientEpisodeStoryCache.size >= 60) {
              const oldestKey = clientEpisodeStoryCache.keys().next().value;
              if (oldestKey !== undefined) clientEpisodeStoryCache.delete(oldestKey);
            }
            clientEpisodeStoryCache.set(epStoryCacheKey, {
              ts: Date.now(),
              episode: r.episode || null
            });
          }
          if (
            activeEpisodeStoryState &&
            Number(activeEpisodeStoryState.seriesId) === Number(seriesId) &&
            Number(activeEpisodeStoryState.season) === Number(season) &&
            Number(activeEpisodeStoryState.episode) === Number(episode)
          ) {
            activeEpisodeStoryState.loading = false;
            if (r?.episode) {
              if (r.episode.name) activeEpisodeStoryState.epName = String(r.episode.name);
              if (r.episode.overview) activeEpisodeStoryState.overview = String(r.episode.overview);
              if (r.episode.air_date) activeEpisodeStoryState.airDate = String(r.episode.air_date);
              if (r.episode.still_path) activeEpisodeStoryState.stillPath = String(r.episode.still_path);
              if (r.episode.vote_average) activeEpisodeStoryState.voteAverage = Number(r.episode.vote_average);
              if (r.episode.runtime) activeEpisodeStoryState.runtime = Number(r.episode.runtime);
            }
            renderEpisodeStoryModalDomClient();
          }
        } catch (e) {
          if (
            activeEpisodeStoryState &&
            Number(activeEpisodeStoryState.seriesId) === Number(seriesId) &&
            Number(activeEpisodeStoryState.season) === Number(season) &&
            Number(activeEpisodeStoryState.episode) === Number(episode)
          ) {
            activeEpisodeStoryState.loading = false;
            renderEpisodeStoryModalDomClient();
          }
        }
      }

      function filterSeasonEpisodesInlineClient(rawQuery) {
        const q = String(rawQuery || "").trim().toLowerCase();
        const clearBtn = document.getElementById("seasonEpQuickSearchClearBtn");
        if (clearBtn) clearBtn.style.display = q ? "inline-block" : "none";
        const wrap = document.getElementById("seasonEpisodesListWrap") || document.getElementById("seasonBox");
        if (!wrap) return;
        const rows = wrap.querySelectorAll(".ep-row[data-ep-search]");
        let visibleCount = 0;
        rows.forEach(row => {
          if (!q) {
            row.style.display = "";
            visibleCount++;
            return;
          }
          const hay = String(row.getAttribute("data-ep-search") || "");
          const epNumStr = String(row.getAttribute("data-ep-num") || "");
          const normEpQuery = q.replace(/^(?:s\\d+\\s*)?e?0*/i, "");
          const isMatch = hay.includes(q) || (normEpQuery !== "" && epNumStr === normEpQuery);
          row.style.display = isMatch ? "" : "none";
          if (isMatch) visibleCount++;
        });
        const emptyEl = document.getElementById("seasonEpQuickSearchEmptyEl");
        if (emptyEl) {
          emptyEl.style.display = (q && rows.length > 0 && visibleCount === 0) ? "block" : "none";
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function scrollToActiveProgressEpisodeClient() {
        const box = document.getElementById("seasonBox");
        if (!box) return;
        const targetRow = box.querySelector(".ep-row.ep-next-up, .ep-row.ep-watched");
        if (targetRow) {
          if (targetRow.style.display === "none") {
            const filterInp = document.getElementById("seasonEpQuickSearchInp");
            if (filterInp) filterInp.value = "";
            filterSeasonEpisodesInlineClient("");
          }
          try { targetRow.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "center" }); } catch (_e) {}
          const focusEl = targetRow.querySelector(".btn-stream-clean, .ep-title");
          if (focusEl && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            setTimeout(() => { if (focusEl.isConnected && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(focusEl, false); }, 120);
          }
        }
      }

      function syncEpisodeSavedStateInDomClient(seriesId, season, episode, isSaved) {
        const sNum = Number(season);
        const eNum = Number(episode);
        const epKey = "ep_" + seriesId + "_" + sNum + "_" + eNum;
        if (typeof savedKeysSet !== "undefined") {
          if (isSaved) {
            savedKeysSet.add(epKey);
            savedKeysSet.add("tv_" + seriesId);
          } else {
            savedKeysSet.delete(epKey);
          }
        }
        if (
          typeof activeSeasonCacheEpisodes !== "undefined" &&
          Array.isArray(activeSeasonCacheEpisodes) &&
          typeof activeSeasonCacheSeriesId !== "undefined" &&
          Number(activeSeasonCacheSeriesId) === Number(seriesId) &&
          (typeof activeSeasonCacheSeason === "undefined" || activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === sNum)
        ) {
          const activeTargetEp = activeSeasonCacheEpisodes.find((ep) => Number(ep.episode_number) === eNum);
          if (activeTargetEp) activeTargetEp.isSaved = Boolean(isSaved);
        }
        if (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) {
          ["_vip", "_std"].forEach((sfx) => {
            const entry = clientSeasonCache.get(seriesId + "_" + sNum + sfx);
            if (entry && entry.data && Array.isArray(entry.data.episodes)) {
              const targetEp = entry.data.episodes.find((ep) => Number(ep.episode_number) === eNum);
              if (targetEp) targetEp.isSaved = Boolean(isSaved);
            }
          });
        }
        document.querySelectorAll('[data-ep-save-key="' + epKey + '"]').forEach((btn) => {
          btn.classList.toggle("saved", Boolean(isSaved));
          btn.setAttribute("aria-pressed", isSaved ? "true" : "false");
          tpMountSafeTemplateClient(btn, isSaved
            ? (uiIcoClient("check", "ui-ico-xs") + "<span>Gemerkt</span>")
            : (uiIcoClient("bookmark", "ui-ico-xs") + "<span>Merken</span>"));
          btn.setAttribute("title", isSaved ? "Folge aus Merkliste entfernen" : "Folge auf Merkliste speichern");
        });
        document.querySelectorAll('[data-ep-story-save-key="' + epKey + '"]').forEach((btn) => {
          btn.setAttribute("aria-pressed", isSaved ? "true" : "false");
          btn.textContent = isSaved ? "✓ Gemerkt" : "🔖 Folge merken";
        });
        if (isSaved && typeof syncCardWishlistBadgeInDom === "function") {
          syncCardWishlistBadgeInDom("s", seriesId, true, false);
        }
      }

      function buildClientEpisodeMetaPayload(seriesId, season, episode) {
        const sNum = Number(season);
        const eNum = Number(episode);
        const det = (state && state.activeDetails && String(state.activeDetails.id) === String(seriesId) && state.activeDetails.typeCode === "s")
          ? state.activeDetails
          : null;
        let epObj = null;
        if (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) {
          const entry = clientSeasonCache.get(seriesId + "_" + sNum + "_vip") || clientSeasonCache.get(seriesId + "_" + sNum + "_std");
          if (entry && entry.data && Array.isArray(entry.data.episodes)) {
            epObj = entry.data.episodes.find((ep) => Number(ep.episode_number) === eNum) || null;
          }
        }
        const seriesTitle = String(det?.title || "").trim();
        const episodeName = String(
          epObj?.name ||
          ((typeof activeEpisodeStoryState !== "undefined" && activeEpisodeStoryState && Number(activeEpisodeStoryState.episode) === eNum) ? activeEpisodeStoryState.epName : "") ||
          ""
        ).trim();
        if (!seriesTitle && !episodeName) return null;
        const airDate = String(epObj?.air_date || "").trim();
        const seriesDate = String(det?.releaseDate || det?.year || "").trim();
        const poster = String(det?.poster_path || det?.external_poster_url || "").trim();
        const vote = Number(det?.vote || det?.vote_average || 0);
        return {
          seriesTitle: seriesTitle.slice(0, 180),
          episodeName: episodeName.slice(0, 180),
          airYear: (airDate ? airDate.slice(0, 4) : (seriesDate ? seriesDate.slice(0, 4) : "")).slice(0, 16),
          seriesYear: (seriesDate ? seriesDate.slice(0, 4) : "").slice(0, 16),
          fsk: String(det?.fsk || "").trim().slice(0, 32),
          genres: String(det?.genres || "").trim().slice(0, 160),
          poster_path: poster.slice(0, 240),
          vote_average: Number.isFinite(vote) && vote > 0 ? Math.min(10, Math.max(0, vote)) : 0
        };
      }

      async function toggleEpisodeSave(seriesId, season, episode) {
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        if (!canUseWl) { openAccountModal(); return; }
        const sNum = Number(season);
        const eNum = Number(episode);
        const epKey = "ep_" + seriesId + "_" + sNum + "_" + eNum;
        if (typeof wishlistTogglesInFlight !== "undefined" && wishlistTogglesInFlight.has(epKey)) return;
        if (typeof wishlistTogglesInFlight !== "undefined") wishlistTogglesInFlight.add(epKey);

        let prevSaved = typeof savedKeysSet !== "undefined" && savedKeysSet.has(epKey);
        if (!prevSaved && typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map) {
          const entry = clientSeasonCache.get(seriesId + "_" + sNum + "_vip") || clientSeasonCache.get(seriesId + "_" + sNum + "_std");
          const epObj = entry?.data?.episodes?.find((ep) => Number(ep.episode_number) === eNum);
          if (epObj && epObj.isSaved) prevSaved = true;
        }
        const nextSaved = !prevSaved;
        const epMeta = nextSaved ? buildClientEpisodeMetaPayload(seriesId, sNum, eNum) : null;

        // Sofortiges optimistisches In-Place-Update ohne komplettes Staffel-Neuladen (behält TV-Fokus & Scrollposition!)
        syncEpisodeSavedStateInDomClient(seriesId, sNum, eNum, nextSaved);
        showHudToast(nextSaved ? "✓ Folge gemerkt" : "🗑️ Folge aus Merkliste entfernt");
        if (typeof triggerTmaHapticClient === "function") {
          triggerTmaHapticClient("light");
        }

        const isLocalZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        try {
          if (nextSaved && window.TelePortCatalog && typeof window.TelePortCatalog.setWatchlistItem === "function") {
            const canonicalSeriesId = typeof toCanonicalMediaIdClient === "function"
              ? toCanonicalMediaIdClient("s", seriesId)
              : ("tv_" + seriesId);
            await window.TelePortCatalog.setWatchlistItem({
              media_id: canonicalSeriesId,
              is_deleted: 0,
              item: {
                title: (epMeta && epMeta.seriesTitle) || state.activeDetails?.title || ("Serie #" + seriesId),
                media_type: "tv",
                tmdb_id: Number(seriesId || 0),
                year: epMeta ? (epMeta.seriesYear || epMeta.airYear || "") : String(state.activeDetails?.year || ""),
                poster_path: epMeta ? (epMeta.poster_path || "") : String(state.activeDetails?.poster_path || ""),
                vote_average: epMeta ? Number(epMeta.vote_average || 0) : Number(state.activeDetails?.vote_average || 0),
                genres: epMeta ? (epMeta.genres || "") : String(state.activeDetails?.genres || "")
              }
            }, !isLocalZeroWorker);
            if (typeof syncWishlistFromTelePortV1Client === "function") {
              syncWishlistFromTelePortV1Client();
            }
          }
        } catch (e) {
          syncEpisodeSavedStateInDomClient(seriesId, sNum, eNum, prevSaved);
          showHudToast("⚠️ Fehler beim Aktualisieren der Folge");
        } finally {
          if (typeof wishlistTogglesInFlight !== "undefined") {
            setTimeout(() => wishlistTogglesInFlight.delete(epKey), 250);
          }
        }
      }

      async function toggleWishlistItem(type, id) {
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        if (!canUseWl) { openAccountModal(); return; }
        const normType = (type === "s" || type === "tv" || type === "series") ? "s" : "m";
        const canonicalMediaId = typeof toCanonicalMediaIdClient === "function"
          ? toCanonicalMediaIdClient(normType, id)
          : ((normType === "s" ? "tv_" : "m_") + id);
        if (typeof wishlistTogglesInFlight !== "undefined" && wishlistTogglesInFlight.has(canonicalMediaId)) return;
        if (typeof wishlistTogglesInFlight !== "undefined") wishlistTogglesInFlight.add(canonicalMediaId);

        const prevSaved = typeof isMediaSavedInWatchlistClient === "function"
          ? isMediaSavedInWatchlistClient(normType, id)
          : Boolean(
              (state.activeDetails && String(state.activeDetails.id) === String(id) && state.activeDetails.typeCode === normType)
                ? state.activeDetails.isSaved
                : (typeof savedKeysSet !== "undefined" && (savedKeysSet.has(canonicalMediaId) || savedKeysSet.has(normType + "_" + id)))
            );
        const nextSaved = !prevSaved;
        const clientMeta = nextSaved && typeof buildClientWishlistMetaPayload === "function"
          ? buildClientWishlistMetaPayload(normType, id, state.activeDetails?.title || "")
          : null;

        // Sofortiges optimistisches UI-Update (Detail-Button, Sticky-Button, Cover-Badge & Haptik)
        syncCardWishlistBadgeInDom(normType, id, nextSaved, true);
        showHudToast(nextSaved ? "✓ Gespeichert" : "🗑️ Aus Merkliste entfernt");
        if (typeof triggerTmaHapticClient === "function") {
          triggerTmaHapticClient("medium");
        }

        const isLocalZeroWorker = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        try {
          if (!window.TelePortCatalog || typeof window.TelePortCatalog.setWatchlistItem !== "function") {
            throw new Error("TelePortCatalog nicht verfügbar");
          }
          await window.TelePortCatalog.setWatchlistItem({
            media_id: canonicalMediaId,
            is_deleted: nextSaved ? 0 : 1,
            item: {
              title: String(state.activeDetails?.title || (clientMeta && clientMeta.title) || ""),
              media_type: normType === "s" ? "tv" : "movie",
              tmdb_id: Number(id || 0),
              year: clientMeta ? clientMeta.year : String(state.activeDetails?.year || ""),
              poster_path: clientMeta ? clientMeta.poster_path : String(state.activeDetails?.poster_path || ""),
              vote_average: clientMeta ? clientMeta.vote_average : Number(state.activeDetails?.vote_average || 0),
              genres: clientMeta ? clientMeta.genres : String(state.activeDetails?.genres || "")
            }
          }, !isLocalZeroWorker);
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            syncWishlistFromTelePortV1Client();
          }
        } catch (e) {
          syncCardWishlistBadgeInDom(normType, id, prevSaved, false);
          showHudToast("⚠️ Fehler beim Aktualisieren der Merkliste");
        } finally {
          if (typeof wishlistTogglesInFlight !== "undefined") {
            setTimeout(() => wishlistTogglesInFlight.delete(canonicalMediaId), 250);
          }
        }
      }

      // Schnell-Filterung, A-Z Sprungleiste (#20) & Sortierung innerhalb der eigenen Merkliste (#7)
      function setWishlistQuickFilter(nextType) {
        state.wlFilterType = nextType || "all";
        renderWishlistViewDomOnly();
      }

      function setWishlistQuickSort(nextSort) {
        state.wlSort = nextSort || "added_desc";
        renderWishlistViewDomOnly();
      }

      function setWishlistLetter(nextLetter) {
        state.wlLetter = nextLetter || "ALL";
        if (state.wlLetter !== "ALL") state.wlAzOpen = true;
        renderWishlistViewDomOnly();
      }

      function toggleWishlistAzBarClient() {
        state.wlAzOpen = !state.wlAzOpen;
        renderWishlistViewDomOnly();
      }

      function resetWishlistFiltersQuickClient() {
        state.wlFilterType = "all";
        state.wlLetter = "ALL";
        state.wlSearchQuery = "";
        state.wlSort = "added_desc";
        renderWishlistViewDomOnly();
        showHudToast("↺ Merklisten-Filter zurückgesetzt");
      }

      function onWishlistSearchInput(val) {
        state.wlSearchQuery = String(val || "");
        const clearBtn = document.getElementById("wishlistSearchClearBtn");
        if (clearBtn) clearBtn.style.display = state.wlSearchQuery.trim() ? "inline-flex" : "none";
        renderWishlistListItemsMountOnly();
      }

      function clearWishlistSearchQuickClient() {
        const spatialWasOnClearBtn = Boolean(
          typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.id === "wishlistSearchClearBtn"
        );
        const wasOnClearBtn = Boolean(
          spatialWasOnClearBtn ||
          (document.activeElement && document.activeElement.id === "wishlistSearchClearBtn")
        );
        state.wlSearchQuery = "";
        const inp = document.getElementById("wishlistSearchInp");
        if (inp) {
          inp.value = "";
          inp.focus();
        }
        const clearBtn = document.getElementById("wishlistSearchClearBtn");
        if (clearBtn) clearBtn.style.display = "none";
        renderWishlistListItemsMountOnly();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (wasOnClearBtn && inp && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(inp, false, "left");
        } else if (spatialWasOnClearBtn) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      let wishlistFolderMutationInFlight = false;
      const TP_LOCAL_PLAYLISTS_PREFIX = "tp_playlists_v1_";
      const TP_PL_CREATOR_PRESETS = [
        { icon: "🎬", name: "Filmabend" },
        { icon: "🍿", name: "Wochenende" },
        { icon: "🔥", name: "Favoriten" },
        { icon: "👨‍👩‍👧", name: "Familie" },
        { icon: "📺", name: "Binge-Serien" },
        { icon: "✨", name: "Klassiker" }
      ];
      const TP_PL_CREATOR_ICONS = ["🎬", "🍿", "🔥", "⭐", "📺", "👨‍👩‍👧", "🚀", "🌙"];
      let _tpPlCreatorDraft = null;

      function getLocalPlaylistsStorageKeyClient() {
        const cleanCid = String(chatId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
        return TP_LOCAL_PLAYLISTS_PREFIX + (cleanCid || "local");
      }

      function normalizeCanonicalPlaylistItemIdClient(rawUid, isSerHint = false) {
        const s = String(rawUid || "").trim();
        if (!s) return "";
        if (typeof toCanonicalMediaIdClient === "function") {
          if (s.startsWith("m_") || s.startsWith("tv_") || s.startsWith("s_")) {
            return toCanonicalMediaIdClient(s);
          }
          if (/^[0-9]+$/.test(s)) {
            return toCanonicalMediaIdClient(isSerHint ? "s" : "m", s);
          }
        }
        if (s.startsWith("s_")) return "tv_" + s.slice(2);
        return s;
      }

      function loadLocalPlaylistsStoreClient() {
        try {
          const raw = localStorage.getItem(getLocalPlaylistsStorageKeyClient());
          if (!raw) return { playlists: [] };
          const parsed = JSON.parse(raw);
          if (!parsed || !Array.isArray(parsed.playlists)) return { playlists: [] };
          const cleaned = parsed.playlists
            .filter(p => p && typeof p.id === "string" && typeof p.name === "string" && p.name.trim())
            .map(p => ({
              id: String(p.id),
              name: String(p.name).trim().slice(0, 48),
              icon: String(p.icon || "🎬").slice(0, 6),
              type: "playlist",
              isJsonPlaylist: true,
              enabled: p.enabled !== false,
              createdAt: Number(p.createdAt || Date.now()),
              itemIds: Array.isArray(p.itemIds)
                ? Array.from(new Set(p.itemIds.map(x => normalizeCanonicalPlaylistItemIdClient(x)).filter(Boolean)))
                : []
            }));
          return { playlists: cleaned };
        } catch (_e) {
          return { playlists: [] };
        }
      }

      function saveLocalPlaylistsStoreClient(store) {
        try {
          const list = store && Array.isArray(store.playlists) ? store.playlists : [];
          const sanitized = list.map(p => ({
            id: String(p.id),
            name: String(p.name || "Playlist").trim().slice(0, 48),
            icon: String(p.icon || "🎬").slice(0, 6),
            enabled: p.enabled !== false,
            createdAt: Number(p.createdAt || Date.now()),
            itemIds: Array.isArray(p.itemIds)
              ? Array.from(new Set(p.itemIds.map(x => normalizeCanonicalPlaylistItemIdClient(x)).filter(Boolean)))
              : []
          }));
          localStorage.setItem(getLocalPlaylistsStorageKeyClient(), JSON.stringify({ playlists: sanitized }));
        } catch (_e) {}
      }

      function resolveCatalogMetaByCanonicalIdClient(canonId) {
        const cleanId = normalizeCanonicalPlaylistItemIdClient(canonId);
        if (!cleanId) return null;
        const isTv = cleanId.startsWith("tv_");
        const numId = Number(cleanId.replace(/^(?:m_|tv_|s_)/, "")) || 0;
        if (!numId) return null;
        const existing = (Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : []).find(it => {
          if (!it) return false;
          const itCanon = normalizeCanonicalPlaylistItemIdClient(it.media_id || it.uid || ((it.contentType === "series" ? "tv_" : "m_") + it.tmdbId));
          return itCanon === cleanId;
        });
        if (existing) return existing;
        const pools = [];
        if (state.activeDetails && Number(state.activeDetails.id) === numId) {
          const adTv = state.activeDetails.typeCode === "s";
          if (adTv === isTv) pools.push(state.activeDetails);
        }
        if (Array.isArray(recentViewedList)) pools.push(...recentViewedList);
        if (Array.isArray(state.items)) pools.push(...state.items);
        if (Array.isArray(state.heroSlides)) pools.push(...state.heroSlides);
        if (Array.isArray(state.lastRenderedItems)) pools.push(...state.lastRenderedItems);
        if (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function") {
          try {
            const direct = window.TelePortCatalog.getCatalogItem(cleanId);
            if (direct) pools.push(direct);
          } catch (_e) {}
        }
        if (!pools.length && window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function") {
          try {
            const catAll = window.TelePortCatalog.getAllCatalogItems();
            if (Array.isArray(catAll)) pools.push(...catAll);
          } catch (_e) {}
        }
        for (let i = 0; i < pools.length; i++) {
          const c = pools[i];
          if (!c) continue;
          const cId = Number(c.tmdbId || c.tmdb_id || c.id || 0);
          if (cId !== numId) continue;
          const cIsTv = Boolean(c.contentType === "series" || c.media_type === "tv" || c.media_type === "series" || c.mediaType === "tv" || c.mediaType === "series" || c.type === "s" || c.type === "series" || c.typeCode === "s");
          if (cIsTv !== isTv) continue;
          const yrRaw = String(c.year || c.release_year || c.release_date || c.first_air_date || c.releaseDate || "").slice(0, 4);
          return {
            uid: cleanId,
            media_id: cleanId,
            contentType: isTv ? "series" : "movie",
            tmdbId: numId,
            title: String(c.title || c.name || ("Titel #" + numId)),
            year: /^[0-9]{4}$/.test(yrRaw) ? yrRaw : "K. A.",
            fsk: String(c.fsk || ""),
            rating: Number(c.vote_average || c.rating || 0) || 0,
            vote_average: Number(c.vote_average || c.rating || 0) || 0,
            poster_path: String(c.poster_path || ""),
            poster: String(c.poster || c.poster_path || ""),
            addedAt: Number(c.addedAt || Date.now())
          };
        }
        return null;
      }

      function mergeLocalPlaylistsIntoStateClient() {
        const store = loadLocalPlaylistsStoreClient();
        const existingFolders = Array.isArray(state.cachedWishlistFolders) ? state.cachedWishlistFolders : [];
        const byId = new Map();
        for (let i = 0; i < existingFolders.length; i++) {
          const f = existingFolders[i];
          if (f && f.id) byId.set(String(f.id), { ...f });
        }
        for (let i = 0; i < store.playlists.length; i++) {
          const lp = store.playlists[i];
          if (!lp || !lp.id) continue;
          const prev = byId.get(String(lp.id)) || {};
          byId.set(String(lp.id), {
            ...prev,
            id: String(lp.id),
            name: lp.name,
            icon: lp.icon || prev.icon || "🎬",
            type: "playlist",
            isJsonPlaylist: true,
            enabled: lp.enabled !== false,
            createdAt: lp.createdAt || prev.createdAt || Date.now(),
            itemIds: lp.itemIds
          });
        }
        const mergedFolders = Array.from(byId.values());
        state.cachedWishlistFolders = mergedFolders;

        const itemToFolder = new Map();
        for (let i = 0; i < store.playlists.length; i++) {
          const lp = store.playlists[i];
          const ids = Array.isArray(lp.itemIds) ? lp.itemIds : [];
          for (let j = 0; j < ids.length; j++) {
            itemToFolder.set(ids[j], lp.id);
          }
        }
        const curItems = Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems.slice() : [];
        const presentIds = new Set();
        for (let i = 0; i < curItems.length; i++) {
          const it = curItems[i];
          if (!it) continue;
          const isSer = it.contentType === "series" || it.contentType === "episode" || it.type === "s";
          const canon = normalizeCanonicalPlaylistItemIdClient(it.media_id || it.uid || ((isSer ? "tv_" : "m_") + (it.tmdbId || it.id || "")), isSer);
          if (canon) {
            presentIds.add(canon);
            const assignedFolder = itemToFolder.get(canon);
            if (assignedFolder) {
              it.folderId = assignedFolder;
            } else if (it.folderId && !byId.has(String(it.folderId)) && it.folderId !== "cat_movies" && it.folderId !== "cat_series") {
              it.folderId = isSer ? "cat_series" : "cat_movies";
            }
          }
        }
        // Hydrate any playlist-assigned catalog items that are present locally (e.g. preview/offline)
        itemToFolder.forEach((folderId, canonId) => {
          if (presentIds.has(canonId)) return;
          const resolved = resolveCatalogMetaByCanonicalIdClient(canonId);
          if (resolved) {
            resolved.folderId = folderId;
            curItems.unshift(resolved);
            presentIds.add(canonId);
          }
        });
        state.cachedWishlistItems = curItems;
        return mergedFolders;
      }
      window.mergeLocalPlaylistsIntoStateClient = mergeLocalPlaylistsIntoStateClient;

      function refreshUnifiedWishlistViewsClient() {
        mergeLocalPlaylistsIntoStateClient();
        if (typeof syncRightMenuBadgesClient === "function") {
          syncRightMenuBadgesClient();
        }
        if (state.rightMenuTab === "wishlist" && typeof renderRightMenuSubPanelContentClient === "function") {
          renderRightMenuSubPanelContentClient(false);
        }
        if (state.currentView === "wishlist" && typeof renderWishlistViewDomOnly === "function") {
          renderWishlistViewDomOnly();
        }
      }

      async function moveWishlistItemToFolderClient(uid, targetFolderId) {
        if (!uid || wishlistFolderMutationInFlight) return;
        const cleanTarget = String(targetFolderId || "cat_movies");
        const matched = (Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : []).find(
          i => i && (String(i.uid) === String(uid) || String(i.media_id) === String(uid))
        );
        const isSerHint = Boolean(matched && (matched.contentType === "series" || matched.contentType === "episode"));
        const canonId = normalizeCanonicalPlaylistItemIdClient(matched ? (matched.media_id || matched.uid) : uid, isSerHint);

        // 1. Sofort lokal im Zero-Knowledge-Store speichern (funktioniert sofort, offline & auf Fire TV)
        const store = loadLocalPlaylistsStoreClient();
        for (let i = 0; i < store.playlists.length; i++) {
          const p = store.playlists[i];
          p.itemIds = (Array.isArray(p.itemIds) ? p.itemIds : []).filter(x => x !== canonId);
          if (String(p.id) === cleanTarget && canonId) {
            p.itemIds.push(canonId);
          }
        }
        saveLocalPlaylistsStoreClient(store);

        if (Array.isArray(state.cachedWishlistItems) && matched) {
          matched.folderId = cleanTarget;
        }
        const folders = mergeLocalPlaylistsIntoStateClient();
        const fObj = folders.find(f => String(f.id) === cleanTarget);
        showHudToast("📁 Zugewiesen: " + (fObj ? ((fObj.icon ? fObj.icon + " " : "") + fObj.name) : "Standard-Merkliste"));
        closeSubModalOverlayClient();
        refreshUnifiedWishlistViewsClient();

        // 2. Best-Effort Server-Sync wenn eingeloggt & online
        if (state.isAuthenticated && !isWishlistFolderWorkerOfflineClient()) {
          wishlistFolderMutationInFlight = true;
          try {
            await apiFetchJson(API_BASE + "/wishlist", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, action: "move_item_folder", uid, targetFolderId: cleanTarget })
            }).catch(() => null);
          } finally {
            wishlistFolderMutationInFlight = false;
          }
        }
      }

      function openWishlistFolderAssignPopupClient(uid, title, currentFolderId, isSer) {
        const folders = mergeLocalPlaylistsIntoStateClient();
        const mount = ensureSubModalMountClient();
        const defaultCat = isSer ? "cat_series" : "cat_movies";
        const curFolder = currentFolderId || defaultCat;
        const canonUid = normalizeCanonicalPlaylistItemIdClient(uid, Boolean(isSer));
        tpMountSafeTemplateClient(mount, '<div class="submodal-backdrop" onclick="if(event.target===this)closeSubModalOverlayClient()">' +
            '<div class="submodal-box" role="dialog" aria-modal="true" aria-label="Playlist oder Ordner zuweisen" style="max-width:440px">' +
              '<div class="tp-overlay-header">' +
                '<div class="tp-overlay-title ui-inline" style="color:#38bdf8">' + uiIcoClient("folder", "ui-ico-sm") + '<span>In Playlist einordnen</span></div>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
              '<div style="font-size:12px;color:var(--muted);margin-bottom:10px">Wähle eine Playlist für <b style="color:var(--text)">' + esc(title) + '</b>:</div>' +
              '<div style="display:flex;flex-direction:column;gap:6px;max-height:280px;overflow-y:auto;margin-bottom:12px">' +
                '<button type="button" class="btn ' + ((curFolder === "cat_movies" || curFolder === "cat_series" || !curFolder) ? "blue" : "") + '" style="justify-content:space-between;padding:9px 12px" onclick="moveWishlistItemToFolderClient(\\'' + escJs(uid) + '\\',\\'' + defaultCat + '\\')">' +
                  '<span>' + (isSer ? '📺 Standard (Serien)' : '🎬 Standard (Filme)') + '</span>' +
                  '<span>' + ((curFolder === "cat_movies" || curFolder === "cat_series" || !curFolder) ? "✓ Aktiv" : "Wählen") + '</span>' +
                '</button>' +
                folders.map(f => {
                  const isAct = curFolder === f.id;
                  const fIcon = f.icon || ((f.type === "playlist" || f.isJsonPlaylist) ? "🎵" : "📁");
                  return '<button type="button" class="btn ' + (isAct ? "blue" : "") + '" style="justify-content:space-between;padding:9px 12px" onclick="moveWishlistItemToFolderClient(\\'' + escJs(uid) + '\\',\\'' + escJs(f.id) + '\\')">' +
                    '<span>' + esc(fIcon) + ' ' + esc(f.name) + '</span>' +
                    '<span>' + (isAct ? "✓ Aktiv" : "Wählen") + '</span>' +
                  '</button>';
                }).join("") +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn blue" onclick="closeSubModalOverlayClient();openPlaylistCreatorModalClient(null,{preselectMediaId:\\'' + escJs(canonUid) + '\\'})">➕ Neue Playlist</button>' +
                '<button type="button" class="btn close-slate" onclick="closeSubModalOverlayClient()">Schließen</button>' +
              '</div>' +
            '</div>' +
          '</div>');
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          const initFocus = mount.querySelector(".btn.blue") || mount.querySelector(".submodal-box .btn");
          if (initFocus) setTimeout(() => { if (initFocus.isConnected && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(initFocus, false); }, 20);
        }
      }

      async function openDetailPlaylistAssignClient(type, id) {
        const normType = (type === "s" || type === "tv" || type === "series") ? "s" : "m";
        const canonId = normalizeCanonicalPlaylistItemIdClient((normType === "s" ? "tv_" : "m_") + String(id || ""), normType === "s");
        const title = String((state.activeDetails && Number(state.activeDetails.id) === Number(id) && state.activeDetails.title) || ("Titel #" + id));
        const folders = mergeLocalPlaylistsIntoStateClient();
        const existing = (Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : []).find(
          it => it && normalizeCanonicalPlaylistItemIdClient(it.media_id || it.uid) === canonId
        );
        if (!existing) {
          const resolved = resolveCatalogMetaByCanonicalIdClient(canonId);
          if (resolved) {
            state.cachedWishlistItems = [resolved].concat(Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : []);
          }
          if (typeof isTelePortV1WatchlistAccessAllowedClient === "function" && isTelePortV1WatchlistAccessAllowedClient() && typeof toggleWishlistItem === "function") {
            const alreadySaved = typeof isMediaSavedInWatchlistClient === "function" ? isMediaSavedInWatchlistClient(normType, id) : false;
            if (!alreadySaved) {
              await toggleWishlistItem(normType, id);
            }
          }
        }
        if (!folders.length) {
          openPlaylistCreatorModalClient(null, { preselectMediaId: canonId });
          return;
        }
        openWishlistFolderAssignPopupClient(canonId, title, existing ? existing.folderId : "", normType === "s");
      }
      window.openDetailPlaylistAssignClient = openDetailPlaylistAssignClient;

      function getPlaylistCreatorCandidatesClient(extraSelectedIds) {
        const byCanon = new Map();
        const pushCand = (raw, sourceTag) => {
          if (!raw) return;
          const isEp = raw.contentType === "episode";
          const isSer = Boolean(raw.contentType === "series" || isEp || raw.media_type === "tv" || raw.type === "s" || raw.typeCode === "s");
          const numId = Number(isEp ? raw.seriesId : (raw.tmdbId || raw.tmdb_id || raw.id || 0));
          if (!numId) return;
          const canonId = (isSer ? "tv_" : "m_") + String(numId);
          if (byCanon.has(canonId)) return;
          if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
            if (!window.isMediaAllowedByActiveProfileClient(raw, isSer ? "s" : "m", numId)) return;
          }
          const yrRaw = String(raw.year || raw.release_date || raw.first_air_date || raw.releaseDate || "").slice(0, 4);
          byCanon.set(canonId, {
            canonId,
            tmdbId: numId,
            isSer,
            title: String(raw.title || raw.name || ("Titel #" + numId)),
            year: /^[0-9]{4}$/.test(yrRaw) ? yrRaw : "",
            rating: Number(raw.vote_average || raw.rating || 0) || 0,
            poster: String(raw.poster || raw.poster_path || ""),
            sourceTag
          });
        };
        if (Array.isArray(extraSelectedIds)) {
          for (let i = 0; i < extraSelectedIds.length; i++) {
            const meta = resolveCatalogMetaByCanonicalIdClient(extraSelectedIds[i]);
            if (meta) pushCand(meta, "Merkliste");
          }
        }
        const wlItems = getProfileSafeWishlistItemsClient();
        for (let i = 0; i < wlItems.length; i++) pushCand(wlItems[i], "Merkliste");
        if (Array.isArray(recentViewedList)) {
          for (let i = 0; i < recentViewedList.length; i++) pushCand(recentViewedList[i], "Zuletzt");
        }
        if (Array.isArray(state.items)) {
          for (let i = 0; i < state.items.length && byCanon.size < 45; i++) {
            pushCand(state.items[i], "Katalog");
          }
        }
        if (Array.isArray(state.heroSlides)) {
          for (let i = 0; i < state.heroSlides.length && byCanon.size < 45; i++) {
            pushCand(state.heroSlides[i], "Highlight");
          }
        }
        if (Array.isArray(state.lastRenderedItems)) {
          for (let i = 0; i < state.lastRenderedItems.length && byCanon.size < 45; i++) {
            pushCand(state.lastRenderedItems[i], "Katalog");
          }
        }
        if (byCanon.size < 35 && window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function") {
          try {
            const catItems = window.TelePortCatalog.getAllCatalogItems();
            if (Array.isArray(catItems)) {
              for (let i = 0; i < catItems.length && byCanon.size < 45; i++) {
                pushCand(catItems[i], "Katalog");
              }
            }
          } catch (_e) {}
        }
        return Array.from(byCanon.values());
      }

      function renderPlaylistCreatorPickListOnlyClient() {
        const draft = _tpPlCreatorDraft;
        const listEl = document.getElementById("tpPlCreatorPickList");
        const cntEl = document.getElementById("tpPlCreatorSelCount");
        if (cntEl && draft) {
          cntEl.textContent = String(draft.selectedIds.size) + " gewählt";
        }
        if (!listEl || !draft) return;
        const q = String(draft.filterQuery || "").trim().toLowerCase();
        const filtered = q
          ? draft.candidates.filter(c => c.title.toLowerCase().includes(q) || c.year.includes(q))
          : draft.candidates;
        if (!filtered.length) {
          tpMountSafeTemplateClient(listEl, '<div style="font-size:12px;color:var(--muted);padding:10px 6px;text-align:center">Keine passenden Titel gefunden – du kannst die Playlist auch leer anlegen und später füllen.</div>');
          return;
        }
        const isTv = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        tpMountSafeTemplateClient(listEl, filtered.slice(0, isTv ? 20 : 40).map((c) => {
          const isChecked = draft.selectedIds.has(c.canonId);
          const thumb = resolvePosterUrlClient(c.poster, "w92", "");
          return '<button type="button" class="tp-pl-pick-row ' + (isChecked ? 'is-checked' : '') + '" data-pl-cid="' + esc(c.canonId) + '" aria-pressed="' + (isChecked ? 'true' : 'false') + '" onclick="tpPlCreatorToggleItemClient(\\'' + escJs(c.canonId) + '\\',this)">' +
            '<span style="display:flex;align-items:center;gap:9px;min-width:0;flex:1">' +
              (thumb
                ? '<img src="' + esc(thumb) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="width:28px;height:40px;object-fit:cover;border-radius:5px;flex-shrink:0;background:var(--bg-elevated)" />'
                : '<span style="width:28px;height:40px;border-radius:5px;background:var(--bg-elevated);display:inline-flex;align-items:center;justify-content:center;font-size:13px;flex-shrink:0">' + (c.isSer ? "📺" : "🎬") + '</span>') +
              '<span style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px">' +
                '<span style="font-size:12.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(c.title) + '</span>' +
                '<span style="font-size:10.5px;color:var(--muted)">' + (c.isSer ? 'Serie' : 'Film') + (c.year ? (' · ' + esc(c.year)) : '') + (c.rating > 0 ? (' · ★ ' + c.rating.toFixed(1)) : '') + ' · ' + esc(c.sourceTag) + '</span>' +
              '</span>' +
            '</span>' +
            '<span class="tp-pl-pick-check" aria-hidden="true">' + (isChecked ? '✓' : '') + '</span>' +
          '</button>';
        }).join(""));
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
      }

      function tpPlCreatorPickPresetClient(idx) {
        if (!_tpPlCreatorDraft) return;
        const p = TP_PL_CREATOR_PRESETS[Number(idx)];
        if (!p) return;
        _tpPlCreatorDraft.name = p.name;
        _tpPlCreatorDraft.icon = p.icon;
        const nameInp = document.getElementById("tpPlCreatorNameInp");
        if (nameInp) nameInp.value = p.name;
        document.querySelectorAll(".tp-pl-preset-btn").forEach((el, i) => {
          el.classList.toggle("is-selected", i === Number(idx));
        });
        document.querySelectorAll(".tp-pl-icon-btn").forEach((el) => {
          el.classList.toggle("is-selected", el.getAttribute("data-pl-icon") === p.icon);
        });
      }
      window.tpPlCreatorPickPresetClient = tpPlCreatorPickPresetClient;

      function tpPlCreatorPickIconClient(iconStr) {
        if (!_tpPlCreatorDraft) return;
        _tpPlCreatorDraft.icon = String(iconStr || "🎬");
        document.querySelectorAll(".tp-pl-icon-btn").forEach((el) => {
          el.classList.toggle("is-selected", el.getAttribute("data-pl-icon") === _tpPlCreatorDraft.icon);
        });
      }
      window.tpPlCreatorPickIconClient = tpPlCreatorPickIconClient;

      function tpPlCreatorFilterListClient(val) {
        if (!_tpPlCreatorDraft) return;
        _tpPlCreatorDraft.filterQuery = String(val || "");
        renderPlaylistCreatorPickListOnlyClient();
      }
      window.tpPlCreatorFilterListClient = tpPlCreatorFilterListClient;

      function tpPlCreatorToggleItemClient(canonId, btnEl) {
        if (!_tpPlCreatorDraft || !canonId) return;
        const nextChecked = !_tpPlCreatorDraft.selectedIds.has(canonId);
        if (nextChecked) _tpPlCreatorDraft.selectedIds.add(canonId);
        else _tpPlCreatorDraft.selectedIds.delete(canonId);
        if (btnEl) {
          btnEl.classList.toggle("is-checked", nextChecked);
          btnEl.setAttribute("aria-pressed", nextChecked ? "true" : "false");
          const chk = btnEl.querySelector(".tp-pl-pick-check");
          if (chk) chk.textContent = nextChecked ? "✓" : "";
        }
        const cntEl = document.getElementById("tpPlCreatorSelCount");
        if (cntEl) cntEl.textContent = String(_tpPlCreatorDraft.selectedIds.size) + " gewählt";
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("light");
      }
      window.tpPlCreatorToggleItemClient = tpPlCreatorToggleItemClient;

      async function savePlaylistFromCreatorClient() {
        const draft = _tpPlCreatorDraft;
        if (!draft) return;
        const nameInp = document.getElementById("tpPlCreatorNameInp");
        const finalName = String((nameInp ? nameInp.value : draft.name) || "").trim().slice(0, 48);
        if (!finalName) {
          showHudToast("⚠️ Bitte einen Playlist-Namen wählen oder eine Vorlage antippen.");
          if (nameInp) {
            try { nameInp.focus(); } catch (_e) {}
          }
          return;
        }
        const selectedArr = Array.from(draft.selectedIds);
        const store = loadLocalPlaylistsStoreClient();
        const isEdit = Boolean(draft.editFolderId);
        const plId = isEdit
          ? String(draft.editFolderId)
          : ("pl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7));

        // Remove selected items from other custom playlists so each item has a clear primary playlist
        for (let i = 0; i < store.playlists.length; i++) {
          const p = store.playlists[i];
          if (String(p.id) !== plId && Array.isArray(p.itemIds)) {
            p.itemIds = p.itemIds.filter(x => !draft.selectedIds.has(x));
          }
        }
        const existingIdx = store.playlists.findIndex(p => String(p.id) === plId);
        const nextRec = {
          id: plId,
          name: finalName,
          icon: draft.icon || "🎬",
          enabled: existingIdx !== -1 ? (store.playlists[existingIdx].enabled !== false) : true,
          createdAt: existingIdx !== -1 ? store.playlists[existingIdx].createdAt : Date.now(),
          itemIds: selectedArr
        };
        if (existingIdx !== -1) store.playlists[existingIdx] = nextRec;
        else store.playlists.push(nextRec);
        saveLocalPlaylistsStoreClient(store);

        // If user has active TelePort V1 watchlist, persist any newly selected catalog items into V1 watchlist too
        const canV1Write = Boolean(
          typeof isTelePortV1WatchlistAccessAllowedClient === "function" &&
          isTelePortV1WatchlistAccessAllowedClient() &&
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.setWatchlistItem === "function"
        );
        if (canV1Write && selectedArr.length > 0) {
          const isLocalZeroWorker = isWishlistFolderWorkerOfflineClient();
          for (let i = 0; i < selectedArr.length; i++) {
            const cid = selectedArr[i];
            const isTv = cid.startsWith("tv_");
            const numId = Number(cid.replace(/^(?:m_|tv_|s_)/, "")) || 0;
            const alreadySaved = typeof isMediaSavedInWatchlistClient === "function" ? isMediaSavedInWatchlistClient(isTv ? "s" : "m", numId) : false;
            if (!alreadySaved && numId > 0) {
              const cand = draft.candidates.find(c => c.canonId === cid) || resolveCatalogMetaByCanonicalIdClient(cid);
              if (cand) {
                try {
                  await window.TelePortCatalog.setWatchlistItem({
                    media_id: cid,
                    is_deleted: 0,
                    item: {
                      title: String(cand.title || ""),
                      media_type: isTv ? "tv" : "movie",
                      tmdb_id: numId,
                      year: String(cand.year || ""),
                      poster_path: String(cand.poster || ""),
                      vote_average: Number(cand.rating || 0),
                      genres: ""
                    }
                  }, !isLocalZeroWorker);
                } catch (_e) {}
              }
            }
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
          }
        }

        // Best-effort server create/rename sync when authenticated & online
        if (state.isAuthenticated && !isWishlistFolderWorkerOfflineClient()) {
          apiFetchJson(API_BASE + "/wishlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              action: isEdit ? "rename_playlist" : "create_folder",
              folderId: isEdit ? plId : undefined,
              name: finalName,
              isPlaylist: true
            })
          }).catch(() => null);
        }

        state.wlFolder = plId;
        _tpPlCreatorDraft = null;
        closeSubModalOverlayClient();
        refreshUnifiedWishlistViewsClient();
        showHudToast((nextRec.icon || "🎬") + " Playlist „" + finalName + "“ " + (isEdit ? "gespeichert" : "erstellt") + " (" + selectedArr.length + " Titel)");
      }
      window.savePlaylistFromCreatorClient = savePlaylistFromCreatorClient;

      async function deletePlaylistFromCreatorClient() {
        const draft = _tpPlCreatorDraft;
        if (!draft || !draft.editFolderId) return;
        const fid = draft.editFolderId;
        const fname = draft.name;
        closeSubModalOverlayClient();
        await deletePlaylistFolderTma(fid, fname);
      }
      window.deletePlaylistFromCreatorClient = deletePlaylistFromCreatorClient;

      function openPlaylistCreatorModalClient(editFolderId = null, opts = {}) {
        const options = (opts && typeof opts === "object") ? opts : {};
        const folders = mergeLocalPlaylistsIntoStateClient();
        const existingFolder = editFolderId
          ? (folders.find(f => f && String(f.id) === String(editFolderId)) || null)
          : null;
        const selectedIds = new Set();
        if (existingFolder) {
          const store = loadLocalPlaylistsStoreClient();
          const lp = store.playlists.find(p => String(p.id) === String(existingFolder.id));
          if (lp && Array.isArray(lp.itemIds)) {
            lp.itemIds.forEach(id => selectedIds.add(id));
          }
          (Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : []).forEach(it => {
            if (it && String(it.folderId || "") === String(existingFolder.id)) {
              const isSer = it.contentType === "series" || it.contentType === "episode";
              const cid = normalizeCanonicalPlaylistItemIdClient(it.media_id || it.uid || ((isSer ? "tv_" : "m_") + it.tmdbId), isSer);
              if (cid) selectedIds.add(cid);
            }
          });
        }
        if (options.preselectMediaId) {
          const cid = normalizeCanonicalPlaylistItemIdClient(options.preselectMediaId);
          if (cid) selectedIds.add(cid);
        }
        const candidates = getPlaylistCreatorCandidatesClient(Array.from(selectedIds));
        _tpPlCreatorDraft = {
          editFolderId: existingFolder ? String(existingFolder.id) : null,
          name: existingFolder ? String(existingFolder.name || "") : "",
          icon: existingFolder ? String(existingFolder.icon || "🎬") : "🎬",
          filterQuery: "",
          selectedIds,
          candidates
        };

        const isTv = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
        const mount = ensureSubModalMountClient();
        tpMountSafeTemplateClient(mount,
          '<div class="submodal-backdrop" onclick="if(event.target===this)closeSubModalOverlayClient()">' +
            '<div class="submodal-box tp-pl-creator-box" role="dialog" aria-modal="true" aria-label="' + (existingFolder ? 'Playlist bearbeiten' : 'Neue Playlist erstellen') + '">' +
              '<div class="tp-overlay-header">' +
                '<div class="tp-overlay-title ui-inline" style="color:var(--accent-primary,#38bdf8)">' +
                  '<span>' + (existingFolder ? 'Playlist bearbeiten' : 'Playlist-Creator') + '</span>' +
                '</div>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="closeSubModalOverlayClient()" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
              '<div>' +
                '<div class="tp-pl-section-label"><span>Schnell-Vorlagen (1 Klick · ohne Tippen)</span></div>' +
                '<div class="tp-pl-presets-row">' +
                  TP_PL_CREATOR_PRESETS.map((p, idx) =>
                    '<button type="button" class="tp-pl-preset-btn ' + (_tpPlCreatorDraft.name === p.name ? 'is-selected' : '') + '" onclick="tpPlCreatorPickPresetClient(' + idx + ')">' +
                      '<span>' + esc(p.icon) + '</span><span>' + esc(p.name) + '</span>' +
                    '</button>'
                  ).join("") +
                '</div>' +
              '</div>' +
              '<div>' +
                '<div class="tp-pl-section-label"><span>Name &amp; Symbol</span></div>' +
                '<input id="tpPlCreatorNameInp" class="tma-input" type="text" maxlength="48" autocomplete="off" placeholder="z. B. Sci-Fi Abend, Lieblingsserien..." value="' + esc(_tpPlCreatorDraft.name) + '" oninput="if(_tpPlCreatorDraft)_tpPlCreatorDraft.name=this.value" onkeydown="if(event.key===\\'Enter\\'){event.preventDefault();const sb=document.getElementById(\\'tpPlCreatorSaveBtn\\');if(sb)sb.focus();}" style="width:100%;box-sizing:border-box;margin-bottom:8px;padding:9px 12px;font-size:13px" />' +
                '<div class="tp-pl-icon-row" role="group" aria-label="Symbol wählen">' +
                  TP_PL_CREATOR_ICONS.map((ic) =>
                    '<button type="button" class="tp-pl-icon-btn ' + (_tpPlCreatorDraft.icon === ic ? 'is-selected' : '') + '" data-pl-icon="' + esc(ic) + '" onclick="tpPlCreatorPickIconClient(\\'' + escJs(ic) + '\\')" aria-label="Symbol ' + esc(ic) + '">' + esc(ic) + '</button>'
                  ).join("") +
                '</div>' +
              '</div>' +
              '<div>' +
                '<div class="tp-pl-section-label"><span>Titel hinzufügen</span><span id="tpPlCreatorSelCount" style="color:var(--accent-primary,#38bdf8)">' + selectedIds.size + ' gewählt</span></div>' +
                (!isTv ? '<input id="tpPlCreatorPickFilterInp" class="tma-input" type="search" inputmode="search" autocomplete="off" placeholder="Titel filtern..." oninput="tpPlCreatorFilterListClient(this.value)" style="width:100%;box-sizing:border-box;margin-bottom:7px;padding:7px 10px;font-size:12px" />' : '') +
                '<div id="tpPlCreatorPickList" class="tp-pl-pick-list"></div>' +
              '</div>' +
              '<div class="tp-pl-creator-footer">' +
                '<div style="display:flex;gap:6px;align-items:center">' +
                  (existingFolder ? '<button type="button" class="btn danger" onclick="deletePlaylistFromCreatorClient()">' + uiIcoClient("trash", "ui-ico-xs") + 'Löschen</button>' : '') +
                '</div>' +
                '<div style="display:flex;gap:8px;align-items:center;margin-left:auto">' +
                  '<button type="button" class="btn close-slate" onclick="closeSubModalOverlayClient()">Abbrechen</button>' +
                  '<button type="button" id="tpPlCreatorSaveBtn" class="btn blue" onclick="savePlaylistFromCreatorClient()">' + (existingFolder ? 'Änderungen speichern' : 'Playlist erstellen') + '</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>'
        );

        renderPlaylistCreatorPickListOnlyClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          const firstPreset = mount.querySelector(".tp-pl-preset-btn") || document.getElementById("tpPlCreatorSaveBtn");
          if (firstPreset) {
            setTimeout(() => { if (firstPreset.isConnected && shouldUseAutoSpatialFocusClient()) jumpSpatialFocus(firstPreset, false); }, 25);
          }
        } else if (!isTv) {
          const nameInp = document.getElementById("tpPlCreatorNameInp");
          if (nameInp && !existingFolder) {
            setTimeout(() => { try { nameInp.focus(); } catch (_e) {} }, 25);
          }
        }
      }
      window.openPlaylistCreatorModalClient = openPlaylistCreatorModalClient;

      function getProfileSafeWishlistItemsClient() {
        const raw = Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : [];
        return raw.filter((it) => {
          if (!it) return false;
          const isEp = it.contentType === "episode";
          const isSer = it.contentType === "series" || isEp || it.type === "s";
          const tc = isSer ? "s" : "m";
          const targetId = Number(isEp ? it.seriesId : (it.tmdbId || it.id)) || 0;
          if (typeof window.isMediaTombstonedClient === "function") {
            if (window.isMediaTombstonedClient({ ...it, id: targetId, tmdbId: targetId, typeCode: tc }, tc)) {
              return false;
            }
          }
          if (typeof window.isMediaAllowedByActiveProfileClient === "function") {
            return window.isMediaAllowedByActiveProfileClient(it, tc, targetId);
          }
          return true;
        });
      }

      function getFilteredAndSortedWishlistItems() {
        const allItems = getProfileSafeWishlistItemsClient();
        const folders = state.cachedWishlistFolders || [];
        const cur = state.wlFolder || "root";
        const disabledFolderIds = new Set(folders.filter(f => f.enabled === false).map(f => f.id));
        const enabledItems = allItems.filter(i => !i.folderId || !disabledFolderIds.has(i.folderId));

        let list = cur === "root"
          ? enabledItems
          : cur === "cat_movies"
            ? enabledItems.filter(i => i.contentType === "movie" || i.folderId === "cat_movies")
            : cur === "cat_series"
              ? enabledItems.filter(i => i.contentType === "series" || i.contentType === "episode")
              : allItems.filter(i => i.folderId === cur);

        const applySubTypeFilter = cur !== "cat_movies" && cur !== "cat_series";
        if (applySubTypeFilter && state.wlFilterType === "m") {
          list = list.filter(i => i.contentType === "movie");
        } else if (applySubTypeFilter && state.wlFilterType === "s") {
          list = list.filter(i => i.contentType === "series" || i.contentType === "episode");
        }

        const activeLetter = String(state.wlLetter || "ALL").toUpperCase();
        if (activeLetter && activeLetter !== "ALL") {
          list = list.filter(i => {
            const cleanTitle = String(i.title || "").trim().replace(/^[^a-zA-Z0-9äöüÄÖÜ]+/, "");
            const firstChar = (cleanTitle[0] || "").toUpperCase();
            if (activeLetter === "#") {
              return !/^[A-ZÄÖÜ]$/.test(firstChar);
            }
            if (activeLetter === "A" && firstChar === "Ä") return true;
            if (activeLetter === "O" && firstChar === "Ö") return true;
            if (activeLetter === "U" && firstChar === "Ü") return true;
            return firstChar === activeLetter;
          });
        }

        const q = String(state.wlSearchQuery || "").trim().toLowerCase();
        if (q) {
          list = list.filter(i => String(i.title || "").toLowerCase().includes(q) || String(i.year || "").includes(q));
        }

        const sorted = [...list];
        const cmpTitle = (a, b) => String(a.title || "").localeCompare(String(b.title || ""), "de");
        if (state.wlSort === "added_asc") {
          sorted.sort((a, b) => ((Number(a.addedAt) || 0) - (Number(b.addedAt) || 0)) || cmpTitle(a, b));
        } else if (state.wlSort === "rating_desc") {
          sorted.sort((a, b) => ((Number(b.rating || b.vote_average) || 0) - (Number(a.rating || a.vote_average) || 0)) || cmpTitle(a, b));
        } else if (state.wlSort === "rating_asc") {
          sorted.sort((a, b) => ((Number(a.rating || a.vote_average) || 0) - (Number(b.rating || b.vote_average) || 0)) || cmpTitle(a, b));
        } else if (state.wlSort === "title_asc") {
          sorted.sort((a, b) => cmpTitle(a, b));
        } else if (state.wlSort === "title_desc") {
          sorted.sort((a, b) => cmpTitle(b, a));
        } else if (state.wlSort === "year_desc") {
          sorted.sort((a, b) => ((parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0)) || cmpTitle(a, b));
        } else if (state.wlSort === "year_asc") {
          sorted.sort((a, b) => ((parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999)) || cmpTitle(a, b));
        } else {
          sorted.sort((a, b) => ((Number(b.addedAt) || 0) - (Number(a.addedAt) || 0)) || cmpTitle(a, b));
        }
        return sorted;
      }

      function setWishlistViewMode(nextMode) {
        state.wlViewMode = nextMode === "list" ? "list" : "grid";
        try { localStorage.setItem("tma_wl_view_mode", state.wlViewMode); } catch (e) {}
        renderWishlistViewDomOnly();
      }

      function renderWishlistListItemsMountOnly() {
        const mount = document.getElementById("wishlistItemsMount");
        const countEl = document.getElementById("wishlistCountSpan");
        if (!mount) return;
        const folders = state.cachedWishlistFolders || [];
        const folderByIdMap = new Map();
        for (let fi = 0; fi < folders.length; fi++) {
          if (folders[fi] && folders[fi].id) folderByIdMap.set(folders[fi].id, folders[fi]);
        }
        const filteredItems = getFilteredAndSortedWishlistItems();
        if (countEl) countEl.textContent = String(filteredItems.length);
        if (filteredItems.length === 0) {
          const curWlF = state.wlFolder || "root";
          const showSubTypeHere = curWlF !== "cat_movies" && curWlF !== "cat_series";
          const hasSubFilter = Boolean(
            (state.wlSearchQuery && state.wlSearchQuery.trim()) ||
            (state.wlLetter && state.wlLetter !== "ALL") ||
            (showSubTypeHere && state.wlFilterType && state.wlFilterType !== "all")
          );
          tpMountSafeTemplateClient(mount, '<div class="panel-box" style="color:var(--text-muted);font-size:12.5px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
            '<span>Keine passenden Einträge in dieser Merklisten-Ansicht gefunden.</span>' +
            (hasSubFilter ? '<button type="button" class="btn danger" style="padding:4px 10px;font-size:11.5px" onclick="resetWishlistFiltersQuickClient()">↺ Filter zurücksetzen</button>' : '') +
          '</div>');
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          return;
        }

        const isGridMode = state.wlViewMode !== "list";
        if (isGridMode) {
          tpMountSafeTemplateClient(mount, '<div class="carousel">' + filteredItems.map(it => {
            const isEp = it.contentType === 'episode';
            const isSer = it.contentType === 'series' || isEp;
            const tc = isSer ? 's' : 'm';
            const targetId = Number(isEp ? it.seriesId : it.tmdbId) || 0;
            const cardKey = tc + "_" + targetId;
            const itemTitleSafe = esc(it.title || 'Titel');
            const resolvedCardPoster = resolvePosterUrlClient(it.poster, 'w342', '');
            const yrStr = esc((it.year && it.year !== 'K. A.') ? String(it.year).slice(0, 4) : '–');
            const ratStr = it.rating ? Number(it.rating).toFixed(1) : '';
            const mediaLabel = isSer ? 'Serie' : 'Film';
            const epsList = Array.isArray(it.episodes) ? it.episodes : [];
            const plObj = it.folderId ? (folderByIdMap.get(it.folderId) || null) : null;
            const epCountBadgeHtml = (isSer && epsList.length > 0)
              ? ('<span class="card-type-badge ui-inline" title="' + epsList.length + ' gespeicherte Folge(n) – Tipp für Liste" onclick="event.stopPropagation();setWishlistViewMode(\\'list\\')">' + uiIcoClient("tv", "ui-ico-xs") + '<span>' + epsList.length + ' Flg.</span></span>')
              : '';
            const subLeftHtml = folders.length > 0
              ? ('<span class="card-wl-folder-link ui-inline" title="Antippen, um Playlist / Ordner zuzuweisen" onclick="event.stopPropagation();openWishlistFolderAssignPopupClient(\\'' + escJs(it.uid) + '\\',\\'' + escJs(it.title || 'Titel') + '\\',\\'' + escJs(it.folderId || '') + '\\',' + (isSer ? 'true' : 'false') + ')">' + uiIcoClient("folder", "ui-ico-xs") + '<span>' + (plObj ? (esc(plObj.name.slice(0, 11)) + ' ▾') : (mediaLabel + ' ▾')) + '</span></span>')
              : ('<span class="ui-inline">' + (plObj ? (uiIcoClient("folder", "ui-ico-xs") + '<span>' + esc(plObj.name.slice(0, 12)) + '</span>') : mediaLabel) + '</span>');
            const isWlCoverMissing = !resolvedCardPoster;
            const wlPosterSrc = resolvedCardPoster ? esc(resolvedCardPoster) : buildPosterFallbackSvg(it.title, isSer ? 'SERIE' : 'FILM', it.year);
            return '<div class="card card-saved" tabindex="0" data-card-key="' + esc(cardKey) + '" data-card-type="' + tc + '" data-card-id="' + targetId + '" data-card-title="' + itemTitleSafe + '" data-card-year="' + yrStr + '" data-card-rating="' + esc(ratStr) + '" data-card-vip="" data-card-saved="1" data-card-media-label="' + mediaLabel + '" data-wl-uid="' + esc(it.uid || '') + '" onclick="openDetails(\\'' + tc + '\\',' + targetId + ')">' +
              '<div class="card-poster-wrap">' +
                '<div class="card-top-left-stack">' +
                  epCountBadgeHtml +
                '</div>' +
                '<button type="button" class="card-quick-save saved" onclick="event.stopPropagation();deleteSavedUid(\\'' + escJs(it.uid) + '\\')" title="Aus Merkliste entfernen">' + uiIcoClient("trash", "ui-ico-xs") + '</button>' +
                '<button type="button" class="card-hover-play-btn" onclick="playInstantTrailerFromCard(event,\\'' + tc + '\\',' + targetId + ')" aria-label="Trailer abspielen" title="Instant-Trailer abspielen">' +
                  '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.2 2.6a.9.9 0 0 1 1.37-.77l8.2 5.4a.9.9 0 0 1 0 1.54l-8.2 5.4A.9.9 0 0 1 4.2 13.4V2.6z"/></svg>' +
                '</button>' +
                '<img class="lazy-cover-img is-loading" src="' + LAZY_POSTER_PLACEHOLDER_SVG + '" data-lazy-src="' + wlPosterSrc + '" data-cover-key="' + esc(cardKey) + '" data-cover-type="' + tc + '" data-cover-id="' + targetId + '" data-cover-title="' + itemTitleSafe + '" data-cover-year="' + yrStr + '"' + (isWlCoverMissing ? ' data-cover-missing="1"' : '') + ' decoding="async" referrerpolicy="no-referrer" draggable="false" alt="' + itemTitleSafe + '" />' +
              '</div>' +
              '<div class="card-body">' +
                '<div class="card-title"><span class="card-title-text">' + itemTitleSafe + '</span></div>' +
                '<div class="card-sub">' + subLeftHtml + '<span>' + yrStr + '</span></div>' +
              '</div>' +
            '</div>';
          }).join("") + '</div>');
          unlockCatalogCoversLoadingClient(false);
          observeLazyCoversInContainerClient(mount);
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          return;
        }

        tpMountSafeTemplateClient(mount, filteredItems.map((it, idx) => {
          const isEp = it.contentType === 'episode';
          const isSer = it.contentType === 'series' || isEp;
          const targetId = isEp ? it.seriesId : it.tmdbId;
          const badge = isEp
            ? (uiIcoClient("tv", "ui-ico-xs") + '<span>Folge</span>')
            : isSer
              ? (uiIcoClient("tv", "ui-ico-xs") + '<span>Serie</span>')
              : (uiIcoClient("film", "ui-ico-xs") + '<span>Film</span>');
          const plObj = it.folderId ? (folderByIdMap.get(it.folderId) || null) : null;
          const plTag = plObj ? ' <span style="color:var(--blue);font-size:10.5px">[' + esc(plObj.name) + ']</span>' : '';
          const thumbUrl = resolvePosterUrlClient(it.poster, 'w185', '');
          const epsList = Array.isArray(it.episodes) ? it.episodes : [];
          const drawerId = 'wl_' + String(it.uid || (targetId + '_' + idx)).replace(/[^a-zA-Z0-9_-]/g, '_');
          const epPreviewCodes = epsList.slice(0, 3).map(e => e.code || ('S' + String(e.season !== undefined && e.season !== null ? e.season : 1).padStart(2, '0') + 'E' + String(e.episode || 1).padStart(2, '0'))).join(', ');
          const epSummaryBtnHtml = (isSer && epsList.length > 0)
            ? ('<button type="button" class="btn ui-inline" aria-expanded="false" data-drawer-id="' + esc(drawerId) + '" style="padding:3px 8px;font-size:11px;background:rgba(56,189,248,0.14);border-color:rgba(56,189,248,0.45);color:var(--blue)">' + uiIcoClient("tv", "ui-ico-xs") + '<span>' + epsList.length + ' Folge' + (epsList.length === 1 ? '' : 'n') + ' (' + esc(epPreviewCodes) + (epsList.length > 3 ? '…' : '') + ')</span><span id="epDrawerIcon_' + esc(drawerId) + '">▾</span></button>')
            : '';
          const defaultFolderVal = isSer ? "cat_series" : "cat_movies";
          const curFolderVal = (it.folderId && folderByIdMap.has(it.folderId)) ? it.folderId : defaultFolderVal;
          const folderSelectHtml = folders.length > 0 ? (
            '<select class="mode-filter-select" style="padding:3px 7px;font-size:11px;max-width:155px" onchange="moveWishlistItemToFolderClient(\\'' + escJs(it.uid) + '\\',this.value)" title="In Playlist oder Ordner verschieben">' +
              '<option value="' + defaultFolderVal + '"' + (curFolderVal === defaultFolderVal ? ' selected' : '') + '>Standard (' + (isSer ? 'Serien' : 'Filme') + ')</option>' +
              folders.map(f => {
                const fPrefix = (f.type === 'playlist' || f.isJsonPlaylist) ? 'Playlist: ' : '';
                return '<option value="' + esc(f.id) + '"' + (curFolderVal === f.id ? ' selected' : '') + '>' + fPrefix + esc(f.name) + '</option>';
              }).join('') +
            '</select>'
          ) : '';
          const epDrawerHtml = (isSer && epsList.length > 0)
            ? ('<div id="epDrawer_' + esc(drawerId) + '" style="display:none;flex-direction:column;gap:4px;margin-top:6px;padding:8px;border-radius:8px;background:var(--surface);border:1px solid rgba(56,189,248,0.3)">' +
                epsList.map(ep => {
                  const sVal = (ep.season !== undefined && ep.season !== null) ? Number(ep.season) : 1;
                  const epCode = ep.code || ('S' + String(sVal).padStart(2, '0') + 'E' + String(ep.episode || 1).padStart(2, '0'));
                  const epTitle = ep.title || ('Folge ' + (ep.episode || 1));
                  const qStr = [ep.quality || '1080p', ep.codec || ''].filter(Boolean).join(' • ');
                  return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 8px;border-radius:6px;background:var(--card);border:1px solid rgba(148,163,184,0.12);font-size:11.5px">' +
                    '<div style="cursor:pointer;flex:1" onclick="openDetails(\\'s\\',' + Number(targetId) + ',false,\\'\\',\\'\\',' + sVal + ')">' +
                      '<b style="color:var(--blue)">' + esc(epCode) + '</b> – <span style="color:var(--text)">' + esc(epTitle) + '</span>' +
                      (qStr ? ' <span style="color:var(--text-muted);font-size:10.5px">[' + esc(qStr) + ']</span>' : '') +
                    '</div>' +
                    '<button type="button" class="btn" style="padding:2px 7px;font-size:10.5px" onclick="openDetails(\\'s\\',' + Number(targetId) + ',false,\\'\\',\\'\\',' + sVal + ')">' + (sVal === 0 ? 'Specials' : ('Staffel ' + sVal)) + ' öffnen</button>' +
                  '</div>';
                }).join('') +
              '</div>')
            : '';
          return '<div class="ep-row" style="flex-direction:column;align-items:stretch">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<div class="ep-title" role="button" style="display:flex;align-items:center;gap:8px;flex:1;min-width:180px;cursor:pointer" tabindex="0" onclick="openDetails(\\''+(isSer?'s':'m')+'\\','+targetId+',false)" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openDetails(\\''+(isSer?'s':'m')+'\\','+targetId+',false);}">' +
                (thumbUrl
                  ? '<img class="lazy-cover-img is-loading" src="' + LAZY_POSTER_PLACEHOLDER_SVG + '" data-lazy-src="' + esc(thumbUrl) + '" data-cover-key="' + esc((isSer ? 's' : 'm') + '_' + Number(targetId || 0)) + '" data-cover-type="' + (isSer ? 's' : 'm') + '" data-cover-id="' + Number(targetId || 0) + '" data-cover-title="' + esc(it.title || 'Titel') + '" data-cover-year="' + esc((it.year && it.year !== 'K. A.') ? String(it.year).slice(0, 4) : '') + '" decoding="async" referrerpolicy="no-referrer" style="width:32px;height:46px;object-fit:cover;border-radius:4px;flex-shrink:0" alt="" />'
                  : '<img class="lazy-cover-img is-loading" src="' + LAZY_POSTER_PLACEHOLDER_SVG + '" data-lazy-src="' + buildPosterFallbackSvg(it.title, isSer ? 'SERIE' : 'FILM', it.year) + '" data-cover-key="' + esc((isSer ? 's' : 'm') + '_' + Number(targetId || 0)) + '" data-cover-type="' + (isSer ? 's' : 'm') + '" data-cover-id="' + Number(targetId || 0) + '" data-cover-title="' + esc(it.title || 'Titel') + '" data-cover-year="' + esc((it.year && it.year !== 'K. A.') ? String(it.year).slice(0, 4) : '') + '" data-cover-missing="1" decoding="async" referrerpolicy="no-referrer" style="width:32px;height:46px;object-fit:cover;border-radius:4px;flex-shrink:0" alt="" />') +
                '<div>' +
                  '<div style="font-size:12.5px;font-weight:800;color:var(--text)"><span class="ui-inline" style="color:var(--text-muted);font-size:11px;margin-right:6px">' + badge + '</span>' + esc(it.title) + (it.year && it.year !== 'K. A.' ? ' <span style="color:var(--text-muted);font-size:11px">(' + esc(it.year) + ')</span>' : '') + plTag + '</div>' +
                  (it.allQualities || it.quality ? '<div style="font-size:10.5px;color:var(--text-muted);margin-top:2px">' + esc(it.allQualities || it.quality) + '</div>' : '') +
                '</div>' +
              '</div>' +
              '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">' +
                folderSelectHtml +
                epSummaryBtnHtml +
                '<button class="btn danger ui-inline" onclick="deleteSavedUid(\\''+escJs(it.uid)+'\\')" title="Aus Merkliste entfernen">' + uiIcoClient("trash", "ui-ico-xs") + '</button>' +
              '</div>' +
            '</div>' +
            epDrawerHtml +
          '</div>';
        }).join(""));
        unlockCatalogCoversLoadingClient(false);
        observeLazyCoversInContainerClient(mount);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
      }

      function toggleWishlistFoldersManager() {
        state.wlManageFoldersOpen = !state.wlManageFoldersOpen;
        renderWishlistViewDomOnly();
      }

      function renderWishlistViewDomOnly() {
        const root = document.getElementById("appRoot");
        if (!root) return;
        const prevFocusEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && root.contains(currentSpatialEl))
          ? currentSpatialEl
          : (document.activeElement && root.contains(document.activeElement) ? document.activeElement : null);
        const prevFocusMeta = prevFocusEl ? {
          id: String(prevFocusEl.id || ""),
          onclick: String(prevFocusEl.getAttribute && prevFocusEl.getAttribute("onclick") || ""),
          onchange: String(prevFocusEl.getAttribute && prevFocusEl.getAttribute("onchange") || ""),
          wasResetBtn: Boolean(prevFocusEl.getAttribute && String(prevFocusEl.getAttribute("onclick") || "").includes("resetWishlistFiltersQuickClient"))
        } : null;
        mergeLocalPlaylistsIntoStateClient();
        const allItems = getProfileSafeWishlistItemsClient();
        const folders = state.cachedWishlistFolders || [];
        const cur = state.wlFolder || "root";
        const disabledFolderIds = new Set(folders.filter(f => f.enabled === false).map(f => f.id));
        const enabledItems = allItems.filter(i => !i.folderId || !disabledFolderIds.has(i.folderId));
        const filteredItems = getFilteredAndSortedWishlistItems();
        const activeFolderObj = folders.find(f => f.id === cur) || null;
        const isGridMode = state.wlViewMode !== "list";
        const isManageOpen = Boolean(state.wlManageFoldersOpen);

        const moviesCount = enabledItems.filter(i => i.contentType === "movie" || i.folderId === "cat_movies").length;
        const seriesCount = enabledItems.filter(i => i.contentType === "series" || i.contentType === "episode").length;

        const folderBtns = [
          '<button type="button" class="rm-pl-chip '+(cur==='root'?'active':'')+'" onclick="loadWishlist(\\'root\\')">Alle <span class="rm-pl-chip-count">'+enabledItems.length+'</span></button>',
          '<button type="button" class="rm-pl-chip '+(cur==='cat_movies'?'active':'')+'" onclick="loadWishlist(\\'cat_movies\\')">Filme <span class="rm-pl-chip-count">'+moviesCount+'</span></button>',
          '<button type="button" class="rm-pl-chip '+(cur==='cat_series'?'active':'')+'" onclick="loadWishlist(\\'cat_series\\')">Serien <span class="rm-pl-chip-count">'+seriesCount+'</span></button>',
          ...folders.map(f => {
            const isEn = f.enabled !== false;
            const fCount = allItems.filter(i => i.folderId === f.id).length;
            const fIconLead = f.icon
              ? ('<span>' + esc(f.icon) + '</span>')
              : uiIcoClient(!isEn ? 'radio_off' : ((f.type === 'playlist' || f.isJsonPlaylist) ? 'music' : 'folder'), "ui-ico-xs");
            return '<button type="button" class="rm-pl-chip '+(cur===f.id?'active':'')+'" style="'+(isEn?'':'opacity:0.65;border-style:dashed')+'" onclick="loadWishlist(\\''+escJs(f.id)+'\\')">' + fIconLead + '<span>' + esc(f.name) + '</span><span class="rm-pl-chip-count">' + fCount + '</span></button>';
          })
        ].join(" ");

        const smartPlaylistsPanelHtml = isManageOpen ? (
          '<div class="panel-box" style="margin-bottom:10px;border-color:rgba(14,165,233,0.35)">' +
            '<div class="tp-subbox-header">' +
              '<span class="ui-inline" style="font-size:13.5px;font-weight:800;color:var(--text)">' + uiIcoClient("music", "ui-ico-sm") + '<span>Playlisten &amp; Ordner verwalten (' + folders.length + ')</span></span>' +
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn ui-inline" style="padding:4px 9px;font-size:11.5px" onclick="createNewFolderPrompt(false)">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Neuer Ordner</span></button>' +
                '<button type="button" class="btn close-slate tp-close-btn is-compact" onclick="toggleWishlistFoldersManager()" title="Verwaltung schließen" aria-label="Verwaltung schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
            (folders.length > 0 ? folders.map(f => {
              const isEn = f.enabled !== false;
              const count = allItems.filter(i => i.folderId === f.id).length;
              const badgeType = (f.type === 'playlist' || f.isJsonPlaylist) ? 'Playlist' : 'Ordner';
              return '<div class="ep-row" style="' + (isEn ? '' : 'opacity:0.68;') + '">' +
                '<div class="ep-title" role="button" tabindex="0" onclick="loadWishlist(\\'' + escJs(f.id) + '\\')" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();loadWishlist(\\'' + escJs(f.id) + '\\');}">' +
                  '<span class="ui-inline" style="font-size:11px;padding:2px 7px;border-radius:999px;margin-right:6px;background:' + (isEn ? 'rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(16,185,129,0.4)' : 'rgba(148,163,184,0.18);color:var(--text-muted);border:1px solid rgba(148,163,184,0.3)') + '">' +
                    uiIcoClient(isEn ? "dot" : "radio_off", "ui-ico-xs") + '<span>' + (isEn ? 'Aktiv' : 'Pausiert') + '</span>' +
                  '</span>' +
                  '<b style="color:var(--text)">' + esc(f.name) + '</b> <span style="color:var(--text-muted);font-size:11px">(' + count + ' Titel • ' + badgeType + ')</span>' +
                '</div>' +
                '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
                  '<button class="btn ui-inline ' + (isEn ? 'green' : '') + '" onclick="togglePlaylistFolderTma(\\'' + escJs(f.id) + '\\')">' + uiIcoClient(isEn ? "dot" : "radio_off", "ui-ico-xs") + '<span>' + (isEn ? 'Ein' : 'Aus') + '</span></button>' +
                  '<button class="btn ui-inline" onclick="loadWishlist(\\'' + escJs(f.id) + '\\')">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Öffnen</span></button>' +
                  '<button class="btn ui-inline" onclick="renamePlaylistFolderTma(\\'' + escJs(f.id) + '\\',\\'' + escJs(f.name) + '\\')">' + uiIcoClient("edit", "ui-ico-xs") + '<span>Name</span></button>' +
                  '<button class="btn danger ui-inline" onclick="deletePlaylistFolderTma(\\'' + escJs(f.id) + '\\',\\'' + escJs(f.name) + '\\')" title="Löschen">' + uiIcoClient("trash", "ui-ico-xs") + '</button>' +
                '</div>' +
              '</div>';
            }).join("") : '<div style="font-size:12px;color:var(--text-muted)">Noch keine eigenen Playlisten oder Ordner angelegt.</div>') +
          '</div>'
        ) : '';

        const activeFolderBannerHtml = activeFolderObj ? (
          '<div class="panel-box" style="margin-bottom:10px;border-color:' + (activeFolderObj.enabled !== false ? 'rgba(16,185,129,0.4)' : 'rgba(148,163,184,0.35)') + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<div>' +
                '<div class="ui-inline" style="font-size:13.5px;font-weight:800;color:var(--text)">' + uiIcoClient((activeFolderObj.type === 'playlist' || activeFolderObj.isJsonPlaylist) ? "music" : "folder", "ui-ico-sm") + '<span>' + ((activeFolderObj.type === 'playlist' || activeFolderObj.isJsonPlaylist) ? 'Playlist: ' : 'Ordner: ') + esc(activeFolderObj.name) + '</span></div>' +
                '<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">' +
                  'Status: <b class="ui-inline" style="color:' + (activeFolderObj.enabled !== false ? '#10b981' : 'var(--text-muted)') + '">' + uiIcoClient(activeFolderObj.enabled !== false ? "dot" : "radio_off", "ui-ico-xs") + '<span>' + (activeFolderObj.enabled !== false ? 'In Haupt-Merkliste sichtbar' : 'Ausgeblendet') + '</span></b>' +
                  (activeFolderObj.sourceLabel ? ' • Quelle: ' + esc(activeFolderObj.sourceLabel) : '') +
                '</div>' +
              '</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (activeFolderObj.linked && activeFolderObj.tmdbRefId && activeFolderObj.type === 'collection'
                  ? '<button class="btn purple ui-inline" onclick="openCollectionView(' + Number(activeFolderObj.tmdbRefId) + ')">' + uiIcoClient("layers", "ui-ico-xs") + '<span>Komplette Filmreihe</span></button>'
                  : '') +
                (activeFolderObj.linked && activeFolderObj.tmdbRefId && activeFolderObj.type === 'universe'
                  ? '<button class="btn purple ui-inline" onclick="openUniverseView(\\'' + escJs(activeFolderObj.tmdbRefId) + '\\')">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>Komplettes Universum</span></button>'
                  : '') +
                '<button class="btn ui-inline ' + (activeFolderObj.enabled !== false ? 'green' : 'blue') + '" onclick="togglePlaylistFolderTma(\\'' + escJs(activeFolderObj.id) + '\\')">' + uiIcoClient(activeFolderObj.enabled !== false ? "dot" : "radio_off", "ui-ico-xs") + '<span>' + (activeFolderObj.enabled !== false ? 'Ausschalten' : 'Einschalten') + '</span></button>' +
                '<button class="btn ui-inline" onclick="renamePlaylistFolderTma(\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(activeFolderObj.name) + '\\')">' + uiIcoClient("edit", "ui-ico-xs") + '<span>Umbenennen</span></button>' +
                '<button class="btn danger ui-inline" onclick="deletePlaylistFolderTma(\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(activeFolderObj.name) + '\\')">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Löschen</span></button>' +
              '</div>' +
            '</div>' +
          '</div>'
        ) : '';

        const azLetters = ["ALL", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""), "#"];
        const curWlLetter = String(state.wlLetter || "ALL").toUpperCase();
        const isAzVisible = Boolean(state.wlAzOpen || curWlLetter !== "ALL");
        const showSubTypeSelect = (cur !== "cat_movies" && cur !== "cat_series");
        const hasActiveWlFilters = Boolean(
          curWlLetter !== "ALL" ||
          (showSubTypeSelect && state.wlFilterType && state.wlFilterType !== "all") ||
          (state.wlSearchQuery && state.wlSearchQuery.trim())
        );
        const azBarHtml = isAzVisible ? (
          '<div class="wl-az-bar" style="margin-bottom:10px">' +
            azLetters.map(ltr =>
              '<button type="button" class="wl-az-btn ' + (curWlLetter === ltr ? 'active' : '') + '" onclick="setWishlistLetter(\\'' + ltr + '\\')">' + (ltr === "ALL" ? "Alle" : ltr) + '</button>'
            ).join("") +
          '</div>'
        ) : '';

        const hasSearchTxt = Boolean(state.wlSearchQuery && state.wlSearchQuery.trim());
        const quickFilterBarHtml = '<div class="floating-filter-bar" style="margin-bottom:12px;padding:8px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between">' +
          '<div style="position:relative;display:flex;align-items:center;min-width:160px;flex:1 1 190px">' +
            '<input id="wishlistSearchInp" class="tma-input" type="search" inputmode="search" autocomplete="off" aria-label="In Merkliste suchen" value="' + esc(state.wlSearchQuery || '') + '" oninput="onWishlistSearchInput(this.value)" onkeydown="if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();clearWishlistSearchQuickClient();}" placeholder="In Merkliste suchen..." style="width:100%;padding:6px 28px 6px 10px;border-radius:8px;font-size:12px" />' +
            '<button type="button" id="wishlistSearchClearBtn" style="position:absolute;right:6px;display:' + (hasSearchTxt ? 'inline-flex' : 'none') + ';align-items:center;justify-content:center;background:transparent;border:none;color:var(--muted);cursor:pointer;font-size:12px;padding:2px 4px" onclick="clearWishlistSearchQuickClient()" title="Suchtext löschen" aria-label="Suchtext löschen">✕</button>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
            (showSubTypeSelect ? (
              '<select class="mode-filter-select" onchange="setWishlistQuickFilter(this.value)" title="Medientyp in diesem Ordner filtern">' +
                '<option value="all"' + (state.wlFilterType === "all" || !state.wlFilterType ? " selected" : "") + '>Alle Typen</option>' +
                '<option value="m"' + (state.wlFilterType === "m" ? " selected" : "") + '>Nur Filme</option>' +
                '<option value="s"' + (state.wlFilterType === "s" ? " selected" : "") + '>Nur Serien</option>' +
              '</select>'
            ) : '') +
            '<select class="sort-select" onchange="setWishlistQuickSort(this.value)" title="Merkliste sortieren">' +
              '<option value="added_desc"' + (state.wlSort === "added_desc" || !state.wlSort ? " selected" : "") + '>Hinzugefügt: Neueste</option>' +
              '<option value="added_asc"' + (state.wlSort === "added_asc" ? " selected" : "") + '>Hinzugefügt: Älteste</option>' +
              '<option value="rating_desc"' + (state.wlSort === "rating_desc" ? " selected" : "") + '>Bewertung (Höchste)</option>' +
              '<option value="rating_asc"' + (state.wlSort === "rating_asc" ? " selected" : "") + '>Bewertung (Niedrigste)</option>' +
              '<option value="year_desc"' + (state.wlSort === "year_desc" ? " selected" : "") + '>Erscheinungsjahr (Neueste)</option>' +
              '<option value="year_asc"' + (state.wlSort === "year_asc" ? " selected" : "") + '>Erscheinungsjahr (Älteste)</option>' +
              '<option value="title_asc"' + (state.wlSort === "title_asc" ? " selected" : "") + '>Alphabetisch (A–Z)</option>' +
              '<option value="title_desc"' + (state.wlSort === "title_desc" ? " selected" : "") + '>Alphabetisch (Z–A)</option>' +
            '</select>' +
            '<button type="button" class="btn ' + (isAzVisible ? 'active' : '') + '" style="padding:5px 10px;font-size:11.5px" onclick="toggleWishlistAzBarClient()" title="Alphabetischen A–Z Schnellfilter ein-/ausblenden">A–Z' + (curWlLetter !== "ALL" ? ' (' + curWlLetter + ')' : ' ▾') + '</button>' +
            '<button type="button" class="btn ' + (isGridMode ? 'active' : '') + '" style="padding:5px 10px;font-size:11.5px" onclick="setWishlistViewMode(\\'grid\\')" title="Als Poster-Raster anzeigen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>Poster</button>' +
            '<button type="button" class="btn ' + (!isGridMode ? 'active' : '') + '" style="padding:5px 10px;font-size:11.5px" onclick="setWishlistViewMode(\\'list\\')" title="Als kompakte Liste mit Episoden-Auswahl anzeigen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>Liste</button>' +
            (hasActiveWlFilters ? '<button type="button" class="btn danger" style="padding:5px 10px;font-size:11.5px" onclick="resetWishlistFiltersQuickClient()" title="Suchtext & Filter zurücksetzen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Reset</button>' : '') +
          '</div>' +
        '</div>';

        tpMountSafeTemplateClient(root, '<div class="section">' +
          '<div class="section-title tp-view-header">' +
            '<span class="tp-view-header-title"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg><span>Merkliste &amp; Playlisten (<span id="wishlistCountSpan">' + filteredItems.length + '</span> Einträge)</span></span>' +
            '<div class="tp-view-header-actions">' +
              '<button type="button" id="wlFullscreenCreateBtn" class="btn blue" onclick="openPlaylistCreatorModalClient()">+ Playlist</button>' +
              '<button type="button" class="btn" onclick="openUnifiedWishlistHubClient({forceOpen:true})" title="Kompakte Seitenleiste öffnen">Seitenleiste</button>' +
              (folders.length > 0 ? '<button type="button" class="btn ' + (isManageOpen ? 'active' : '') + '" onclick="toggleWishlistFoldersManager()"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>Verwalten (' + folders.length + ') ' + (isManageOpen ? '▴' : '▾') + '</button>' : '') +
              '<button type="button" class="btn close-slate tp-close-btn" onclick="const q=(document.getElementById(\\'searchInput\\')?.value||\\'\\').trim();if(q){state.currentView=\\'discover\\';runSearch(false,q);}else{goHome();}" title="Ansicht schließen · Zurück zum Katalog" aria-label="Ansicht schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="rm-playlist-bar" style="margin-bottom:10px" role="tablist" aria-label="Merkliste & Playlisten">' + folderBtns + '</div>' +
          smartPlaylistsPanelHtml +
          activeFolderBannerHtml +
          quickFilterBarHtml +
          azBarHtml +
          '<div id="wishlistItemsMount"></div>' +
        '</div>');

        renderWishlistListItemsMountOnly();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowWlAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (allowWlAutoFocus && typeof jumpSpatialFocus === "function") {
          let restoredEl = null;
          if (prevFocusMeta) {
            if (prevFocusMeta.id) {
              restoredEl = document.getElementById(prevFocusMeta.id);
            }
            if (!restoredEl && prevFocusMeta.onclick) {
              restoredEl = Array.from(root.querySelectorAll("button, [onclick]")).find(el => el.getAttribute("onclick") === prevFocusMeta.onclick) || null;
            }
            if (!restoredEl && prevFocusMeta.onchange) {
              restoredEl = Array.from(root.querySelectorAll("select, input, [onchange]")).find(el => el.getAttribute("onchange") === prevFocusMeta.onchange) || null;
            }
            if (!restoredEl && prevFocusMeta.wasResetBtn) {
              restoredEl = document.getElementById("wishlistSearchInp");
            }
            if (!restoredEl) {
              restoredEl = root.querySelector(".chip-grid .btn.active") || root.querySelector("#wishlistItemsMount .card, #wishlistItemsMount .ep-title") || document.getElementById("wishlistSearchInp");
            }
            if (restoredEl) {
              jumpSpatialFocus(restoredEl, false);
            }
          } else {
            const curStillConnected = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.isConnected);
            if (!curStillConnected) {
              const initWlEl = root.querySelector("#wishlistItemsMount .card, #wishlistItemsMount .ep-title") || root.querySelector(".chip-grid .btn.active") || document.getElementById("wishlistSearchInp");
              if (initWlEl) jumpSpatialFocus(initWlEl, false);
            }
          }
        } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      let wishlistCacheLoadedAt = 0;
      let wishlistCacheChatId = "";
      const WISHLIST_FRESH_TTL_MS = 600000;
      function isClientWishlistCacheFresh(cid) {
        const curCid = String(cid !== undefined ? cid : (chatId || ""));
        return Boolean(
          curCid &&
          wishlistCacheLoadedAt > 0 &&
          wishlistCacheChatId === curCid &&
          (Date.now() - wishlistCacheLoadedAt) < WISHLIST_FRESH_TTL_MS
        );
      }
      function markClientWishlistCacheFresh(cid) {
        wishlistCacheLoadedAt = Date.now();
        wishlistCacheChatId = String(cid !== undefined ? cid : (chatId || ""));
      }
      const WISHLIST_LS_PREFIX = "tma_wl_swr_v1_";
      const WISHLIST_LS_MAX_AGE_MS = 1800000;
      function getWishlistStorageKey(cid) {
        const cleanCid = String(cid || "").trim();
        return cleanCid && cleanCid !== "guest" ? (WISHLIST_LS_PREFIX + cleanCid) : "";
      }
      function readPersistedWishlistSwrClient(cid) {
        const key = getWishlistStorageKey(cid);
        if (!key) return null;
        try {
          const raw = localStorage.getItem(key);
          if (!raw) return null;
          const parsed = JSON.parse(raw);
          if (!parsed || !Array.isArray(parsed.items) || !parsed.ts) return null;
          if ((Date.now() - Number(parsed.ts)) > WISHLIST_LS_MAX_AGE_MS) return null;
          return parsed;
        } catch (_e) {
          return null;
        }
      }
      function writePersistedWishlistSwrClient(cid, items, folders) {
        const key = getWishlistStorageKey(cid);
        if (!key) return;
        try {
          if (Array.isArray(items) && items.length <= 1200) {
            localStorage.setItem(key, JSON.stringify({
              ts: Date.now(),
              items,
              folders: Array.isArray(folders) ? folders : []
            }));
          }
        } catch (_e) {}
      }
      function computeWishlistSignatureClient(items, folders) {
        const arr = Array.isArray(items) ? items : [];
        const fArr = Array.isArray(folders) ? folders : [];
        const parts = [String(arr.length), String(fArr.length)];
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (it) parts.push(String(it.uid || it.tmdbId || "") + ":" + String(it.folderId || ""));
        }
        return parts.join("|");
      }
      function syncSavedKeysFromWishlistItemsClient(itemsArr) {
        const preservedEpKeys = [];
        savedKeysSet.forEach((k) => {
          if (String(k || "").startsWith("ep_")) preservedEpKeys.push(k);
        });
        savedKeysSet.clear();
        preservedEpKeys.forEach((k) => savedKeysSet.add(k));
        (Array.isArray(itemsArr) ? itemsArr : []).forEach(it => {
          if (!it) return;
          if (it.media_id) {
            savedKeysSet.add(typeof toCanonicalMediaIdClient === "function" ? toCanonicalMediaIdClient(it.media_id) : it.media_id);
          } else if (it.contentType === "movie" && it.tmdbId) {
            savedKeysSet.add("m_" + it.tmdbId);
          } else if (it.contentType === "series" && it.tmdbId) {
            savedKeysSet.add("tv_" + it.tmdbId);
          } else if (it.contentType === "episode" && it.seriesId != null && it.seasonNumber != null && it.episodeNumber != null) {
            savedKeysSet.add("ep_" + it.seriesId + "_" + Number(it.seasonNumber) + "_" + Number(it.episodeNumber));
          }
        });
        savedKeysHydratedChatId = String(chatId || "v1");
      }
      function hydrateWishlistFromStorageSyncClient(_cid) {
        if (typeof syncWishlistFromTelePortV1Client === "function" && window.TelePortCatalog && typeof window.TelePortCatalog.getActiveWatchlist === "function") {
          syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
          wishlistCacheChatId = String(chatId || "v1");
          wishlistCacheLoadedAt = Date.now();
          return true;
        }
        return false;
      }
      function invalidateClientWishlistCache() {
        const prevCid = wishlistCacheChatId || String(chatId || "");
        wishlistCacheLoadedAt = 0;
        wishlistCacheChatId = "";
        try {
          const k = getWishlistStorageKey(prevCid);
          if (k) localStorage.removeItem(k);
        } catch (_e) {}
      }

      let wishlistFetchInflightPromise = null;
      let wishlistFetchInflightChatId = "";

      async function ensureWishlistDataCachedClient(opts) {
        const options = opts && typeof opts === "object" ? opts : {};
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        if (!canUseWl || !window.TelePortCatalog || typeof window.TelePortCatalog.getActiveWatchlist !== "function") {
          return { ok: false, changed: false, fromCache: true };
        }
        const prevSig = computeWishlistSignatureClient(state.cachedWishlistItems, state.cachedWishlistFolders);
        try {
          if (typeof window.TelePortCatalog.init === "function") {
            await window.TelePortCatalog.init();
          }
          const isOffline = Boolean(
            window._tpLastWorkerOffline ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );
          if (!isOffline && typeof window.TelePortCatalog.pullUserStateOnce === "function") {
            await window.TelePortCatalog.pullUserStateOnce(Boolean(options.forceRefresh)).catch(() => null);
          }
          const allItems = typeof syncWishlistFromTelePortV1Client === "function"
            ? syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true })
            : [];
          wishlistCacheLoadedAt = Date.now();
          wishlistCacheChatId = String(chatId || "v1");
          const nextSig = computeWishlistSignatureClient(allItems, []);
          const changed = nextSig !== prevSig;
          if (changed && typeof options.onUpdated === "function") {
            options.onUpdated(allItems, []);
          }
          return { ok: true, changed, fromCache: false };
        } catch (_e) {
          return { ok: false, changed: false, fromCache: false };
        }
      }
      window.isClientWishlistCacheFresh = isClientWishlistCacheFresh;
      window.markClientWishlistCacheFresh = markClientWishlistCacheFresh;
      window.invalidateClientWishlistCache = invalidateClientWishlistCache;
      window.computeWishlistSignatureClient = computeWishlistSignatureClient;
      window.hydrateWishlistFromStorageSyncClient = hydrateWishlistFromStorageSyncClient;
      window.ensureWishlistDataCachedClient = ensureWishlistDataCachedClient;

      async function loadWishlist(folderFilter, forceRefresh = false) {
        const myViewReqSeq = typeof catalogViewReqSeq === "number" ? ++catalogViewReqSeq : 0;
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else if (document.getElementById("modalRoot")?.firstElementChild) {
          closeDetailModal();
        }
        if (folderFilter !== undefined) state.wlFolder = folderFilter;
        state.currentView = "wishlist";
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        if (typeof window.notifyTvSyncViewChangedClient === "function") {
          window.notifyTvSyncViewChangedClient("wishlist", { refId: state.wlFolder || "root" });
        }
        const root = document.getElementById("appRoot");
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        const mergedLocalFolders = typeof mergeLocalPlaylistsIntoStateClient === "function"
          ? mergeLocalPlaylistsIntoStateClient()
          : [];
        const hasLocalPlaylistsOrItems = Boolean(
          mergedLocalFolders.length > 0 ||
          (Array.isArray(state.cachedWishlistItems) && state.cachedWishlistItems.length > 0)
        );
        if (!canUseWl && hasLocalPlaylistsOrItems) {
          renderWishlistViewDomOnly();
          return;
        }
        if (!canUseWl) {
          tpMountSafeTemplateClient(root, '<div class="section">' +
            '<div class="panel-box" style="border-color:rgba(14,165,233,0.4)">' +
              '<div class="section-title"><span>🔒 Merkliste &amp; Playlisten</span></div>' +
              '<p style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:12px">' +
                'Richte dein TelePort-V1-Gerät ein, um deine Merkliste über alle Geräte zu synchronisieren – oder erstelle sofort lokal deine erste eigene Playlist.' +
              '</p>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                '<button id="wlGuestCreatePlBtn" class="btn blue" onclick="openPlaylistCreatorModalClient()">➕ Playlist erstellen</button>' +
                '<button id="wlGuestLoginBtn" class="btn" onclick="openAccountModal()">🔐 Gerät einrichten / anmelden</button>' +
                '<button class="btn" onclick="goHome()">🏠 Zurück zum Katalog</button>' +
              '</div>' +
            '</div>' +
          '</div>');
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          const guestBtn = document.getElementById("wlGuestCreatePlBtn") || document.getElementById("wlGuestLoginBtn");
          if (guestBtn && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            jumpSpatialFocus(guestBtn, false);
          } else if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
          return;
        }

        const hasLocalV1Items = Boolean(
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.getActiveWatchlist === "function" &&
          typeof syncWishlistFromTelePortV1Client === "function"
        );
        if (hasLocalV1Items) {
          syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
          renderWishlistViewDomOnly();
        } else {
          setBusyState(true, "💾 Lade E2E-Merkliste...");
        }

        try {
          if (window.TelePortCatalog && typeof window.TelePortCatalog.init === "function") {
            await window.TelePortCatalog.init();
          }
          const isOffline = Boolean(
            window._tpLastWorkerOffline ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );
          if (!isOffline && window.TelePortCatalog && typeof window.TelePortCatalog.pullUserStateOnce === "function") {
            await window.TelePortCatalog.pullUserStateOnce(Boolean(forceRefresh)).catch(() => null);
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            syncWishlistFromTelePortV1Client({ skipWishlistViewRender: true });
          }
          wishlistCacheLoadedAt = Date.now();
          wishlistCacheChatId = String(chatId || "v1");
          const isStillWishlistView = (typeof catalogViewReqSeq !== "number" || myViewReqSeq === catalogViewReqSeq) && state.currentView === "wishlist";
          if (isStillWishlistView) {
            renderWishlistViewDomOnly();
          }
        } catch (_wlErr) {
          if (!hasLocalV1Items && (typeof catalogViewReqSeq !== "number" || myViewReqSeq === catalogViewReqSeq)) {
            showHudToast("⚠️ Merkliste konnte nicht geladen werden.");
          }
        } finally {
          if (!hasLocalV1Items && (typeof catalogViewReqSeq !== "number" || myViewReqSeq === catalogViewReqSeq)) {
            setBusyState(false);
          }
        }
      }

      function commitLocalWishlistCacheMutationClient(nextItems, nextFolders) {
        const curCid = String(chatId || "v1");
        const itemsArr = Array.isArray(nextItems) ? nextItems : [];
        const foldersArr = Array.isArray(nextFolders) ? nextFolders : [];
        state.cachedWishlistItems = itemsArr;
        state.cachedWishlistFolders = foldersArr;
        wishlistCacheLoadedAt = Date.now();
        wishlistCacheChatId = curCid;
        syncSavedKeysFromWishlistItemsClient(itemsArr);
        if (state.currentView === "wishlist") {
          renderWishlistViewDomOnly();
        }
      }

      function patchLocalWishlistToggleClient(opts) {
        if (!opts || !Array.isArray(state.cachedWishlistItems)) {
          invalidateClientWishlistCache();
          return;
        }
        const curFolders = Array.isArray(state.cachedWishlistFolders) ? state.cachedWishlistFolders : [];
        if (opts.kind === "item") {
          const normType = opts.type === "s" ? "s" : "m";
          const contentType = normType === "s" ? "series" : "movie";
          const idStr = String(opts.id || "");
          if (!opts.saved) {
            const nextItems = state.cachedWishlistItems.filter(it =>
              !(it && it.contentType === contentType && String(it.tmdbId) === idStr)
            );
            commitLocalWishlistCacheMutationClient(nextItems, curFolders);
            return;
          }
          const m = opts.meta && typeof opts.meta === "object" ? opts.meta : null;
          if (!m || !m.title) {
            invalidateClientWishlistCache();
            return;
          }
          const already = state.cachedWishlistItems.some(it => it && it.contentType === contentType && String(it.tmdbId) === idStr);
          if (already) return;
          const canonicalUid = typeof toCanonicalMediaIdClient === "function" ? toCanonicalMediaIdClient(normType, idStr) : ((normType === "s" ? "tv_" : "m_") + idStr);
          const newEntry = {
            uid: canonicalUid,
            media_id: canonicalUid,
            contentType,
            tmdbId: Number(idStr) || idStr,
            folderId: contentType === "series" ? "cat_series" : "cat_movies",
            title: String(m.title),
            year: String(m.year || "K. A."),
            fsk: String(m.fsk || "Ungeprüft"),
            vote_average: Number(m.vote_average ?? m.rating ?? 0) || 0,
            rating: Number(m.vote_average ?? m.rating ?? 0) || 0,
            poster_path: String(m.poster_path || ""),
            poster: String(m.poster || m.poster_path || ""),
            genres: String(m.genres || ""),
            savedAt: Date.now()
          };
          commitLocalWishlistCacheMutationClient([newEntry].concat(state.cachedWishlistItems), curFolders);
          return;
        }
        if (opts.kind === "episode") {
          const sidStr = String(opts.seriesId || "");
          const sNum = Number(opts.season);
          const eNum = Number(opts.episode);
          if (!opts.saved) {
            const nextItems = state.cachedWishlistItems.filter(it =>
              !(it && it.contentType === "episode" && String(it.seriesId) === sidStr && Number(it.seasonNumber) === sNum && Number(it.episodeNumber) === eNum)
            );
            commitLocalWishlistCacheMutationClient(nextItems, curFolders);
            return;
          }
          const targetFolderId = String(opts.folderId || "");
          const folderExists = Boolean(targetFolderId && curFolders.some(f => f && String(f.id) === targetFolderId));
          const m = opts.meta && typeof opts.meta === "object" ? opts.meta : null;
          if (!folderExists || !m || (!m.seriesTitle && !m.episodeName)) {
            invalidateClientWishlistCache();
            return;
          }
          const sCode = "S" + String(sNum).padStart(2, "0") + "E" + String(eNum).padStart(2, "0");
          const epEntry = {
            uid: "ep_" + sidStr + "_" + sNum + "_" + eNum + "_" + targetFolderId,
            contentType: "episode",
            seriesId: Number(sidStr) || sidStr,
            tmdbId: Number(sidStr) || sidStr,
            seasonNumber: sNum,
            episodeNumber: eNum,
            folderId: targetFolderId,
            title: sCode + " – " + String(m.episodeName || ("Folge " + eNum)),
            seriesTitle: String(m.seriesTitle || ""),
            year: String(m.airYear || m.seriesYear || "K. A."),
            fsk: String(m.fsk || "K. A."),
            genres: String(m.genres || "Serie"),
            poster_path: String(m.poster || ""),
            poster: String(m.poster || ""),
            vote_average: Number(m.vote_average || 0) || 0,
            savedAt: Date.now()
          };
          const filtered = state.cachedWishlistItems.filter(it =>
            !(it && it.contentType === "episode" && String(it.seriesId) === sidStr && Number(it.seasonNumber) === sNum && Number(it.episodeNumber) === eNum)
          );
          commitLocalWishlistCacheMutationClient([epEntry].concat(filtered), curFolders);
        }
      }
      window.patchLocalWishlistToggleClient = patchLocalWishlistToggleClient;

      function isWishlistFolderWorkerOfflineClient() {
        return Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
      }

      async function createNewFolderPrompt(_isPlaylist = true) {
        openPlaylistCreatorModalClient();
      }

      async function togglePlaylistFolderTma(folderId) {
        if (!folderId || wishlistFolderMutationInFlight) return;
        const store = loadLocalPlaylistsStoreClient();
        const lp = store.playlists.find(p => String(p.id) === String(folderId));
        if (lp) {
          lp.enabled = !(lp.enabled !== false);
          saveLocalPlaylistsStoreClient(store);
        }
        if (Array.isArray(state.cachedWishlistFolders)) {
          state.cachedWishlistFolders = state.cachedWishlistFolders.map(f =>
            (f && String(f.id) === String(folderId)) ? { ...f, enabled: !(f.enabled !== false) } : f
          );
        }
        refreshUnifiedWishlistViewsClient();
        if (state.isAuthenticated && !isWishlistFolderWorkerOfflineClient()) {
          wishlistFolderMutationInFlight = true;
          try {
            await apiFetchJson(API_BASE + "/wishlist", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, action: "toggle_playlist", folderId })
            }).catch(() => null);
          } finally {
            wishlistFolderMutationInFlight = false;
          }
        }
      }

      async function renamePlaylistFolderTma(folderId, _currentName) {
        if (!folderId) return;
        openPlaylistCreatorModalClient(folderId);
      }

      async function deletePlaylistFolderTma(folderId, currentName) {
        if (!folderId || wishlistFolderMutationInFlight) return;
        const ok = await showCustomConfirm('Playlist "' + (currentName || folderId) + '" wirklich entfernen? (Gespeicherte Titel bleiben in deiner Merkliste erhalten.)', '🗑️ Entfernen');
        if (!ok || wishlistFolderMutationInFlight) return;
        const store = loadLocalPlaylistsStoreClient();
        store.playlists = store.playlists.filter(p => String(p.id) !== String(folderId));
        saveLocalPlaylistsStoreClient(store);
        if (state.wlFolder === folderId) state.wlFolder = "root";
        if (Array.isArray(state.cachedWishlistItems)) {
          state.cachedWishlistItems.forEach(i => {
            if (i && String(i.folderId || "") === String(folderId)) {
              i.folderId = (i.contentType === "series" || i.contentType === "episode") ? "cat_series" : "cat_movies";
            }
          });
        }
        if (Array.isArray(state.cachedWishlistFolders)) {
          state.cachedWishlistFolders = state.cachedWishlistFolders.filter(f => f && String(f.id) !== String(folderId));
        }
        showHudToast("🗑️ Playlist entfernt");
        refreshUnifiedWishlistViewsClient();
        if (state.isAuthenticated && !isWishlistFolderWorkerOfflineClient()) {
          wishlistFolderMutationInFlight = true;
          try {
            await apiFetchJson(API_BASE + "/wishlist", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, action: "delete_playlist", folderId })
            }).catch(() => null);
          } finally {
            wishlistFolderMutationInFlight = false;
          }
        }
      }

      async function deleteSavedUid(uid) {
        const canUseWl = typeof isTelePortV1WatchlistAccessAllowedClient === "function"
          ? isTelePortV1WatchlistAccessAllowedClient()
          : Boolean(state.isAuthenticated);
        if (!canUseWl || wishlistFolderMutationInFlight) return;
        wishlistFolderMutationInFlight = true;
        try {
          const matched = (Array.isArray(state.cachedWishlistItems) ? state.cachedWishlistItems : [])
            .find(i => i && (String(i.uid) === String(uid) || String(i.media_id) === String(uid))) || null;
          const rawTargetId = matched
            ? (matched.media_id || ((matched.contentType === "series" ? "tv_" : "m_") + matched.tmdbId))
            : String(uid || "");
          const canonicalMediaId = typeof toCanonicalMediaIdClient === "function"
            ? toCanonicalMediaIdClient(rawTargetId)
            : rawTargetId;
          const isTv = canonicalMediaId.startsWith("tv_") || (matched && matched.contentType === "series");
          const tmdbNum = Number(
            (matched && matched.tmdbId) ||
            canonicalMediaId.replace(/^(?:m|s|tv)_/i, "") ||
            0
          );
          const isLocalZeroWorker = Boolean(
            window._tpLastWorkerOffline ||
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment())
          );
          if (!window.TelePortCatalog || typeof window.TelePortCatalog.setWatchlistItem !== "function") {
            throw new Error("TelePortCatalog nicht verfügbar");
          }
          await window.TelePortCatalog.setWatchlistItem({
            media_id: canonicalMediaId,
            is_deleted: 1,
            item: {
              title: String((matched && matched.title) || ""),
              media_type: isTv ? "tv" : "movie",
              tmdb_id: tmdbNum || undefined
            }
          }, !isLocalZeroWorker);
          if (tmdbNum && typeof syncCardWishlistBadgeInDom === "function") {
            syncCardWishlistBadgeInDom(isTv ? "s" : "m", tmdbNum, false, false);
          }
          if (typeof syncWishlistFromTelePortV1Client === "function") {
            syncWishlistFromTelePortV1Client();
          }
          showHudToast("🗑️ Aus Merkliste entfernt");
        } catch (err) {
          showHudToast("⚠️ " + (err?.message || "Eintrag konnte nicht entfernt werden."));
        } finally {
          wishlistFolderMutationInFlight = false;
        }
      }

      let activeSettingsSectionTab = "general";
      let settingsDeliveryWidgetsLoadedForRender = false;
      let settingsLastOfflineFlag = false;

      function maybeLoadSettingsDeliveryWidgetsClient() {
        if (settingsDeliveryWidgetsLoadedForRender || settingsLastOfflineFlag) return;
        if (activeSettingsSectionTab !== "delivery" && activeSettingsSectionTab !== "all") return;
        settingsDeliveryWidgetsLoadedForRender = true;
        if (typeof loadTmaActivityLogPreviewClient === "function") {
          loadTmaActivityLogPreviewClient();
        }
        if (typeof pollAntiSpamQueueClient === "function") {
          pollAntiSpamQueueClient(true);
        }
      }

      function focusFirstVisibleSettingsOptionClient() {
        const root = document.getElementById("appRoot");
        if (!root || state.currentView !== "settings") return false;
        const isPickable = (el) => Boolean(
          el && !el.disabled && !el.hidden && el.style.display !== "none" && el.offsetParent !== null &&
          !(el.closest && el.closest(".tp-view-header"))
        );
        const targetSec = activeSettingsSectionTab && activeSettingsSectionTab !== "all"
          ? root.querySelector('[data-settings-sec="' + activeSettingsSectionTab + '"]')
          : root;
        const searchScopes = targetSec && targetSec !== root ? [targetSec, root] : [root];
        for (let i = 0; i < searchScopes.length; i++) {
          const scope = searchScopes[i];
          if (!scope) continue;
          const candidates = Array.from(scope.querySelectorAll("button.btn, input.tma-input, select.tma-select, summary, input[type='checkbox']")).filter(isPickable);
          if (candidates.length > 0) {
            const preferred = candidates.find(el => el.classList && (el.classList.contains("blue") || el.classList.contains("green"))) || candidates[0];
            if (preferred && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(preferred, true, "down");
              return true;
            }
          }
        }
        return false;
      }

      function switchSettingsSectionTabClient(tabId, jumpIntoContent = true) {
        triggerTmaHapticClient("selection");
        activeSettingsSectionTab = tabId || "general";
        document.querySelectorAll("[data-settings-tab-btn]").forEach(btn => {
          const isAct = btn.getAttribute("data-settings-tab-btn") === activeSettingsSectionTab;
          btn.classList.toggle("blue", isAct);
          btn.setAttribute("aria-pressed", isAct ? "true" : "false");
        });
        document.querySelectorAll("[data-settings-sec]").forEach(sec => {
          const secKey = sec.getAttribute("data-settings-sec");
          sec.style.display = (activeSettingsSectionTab === "all" || secKey === activeSettingsSectionTab) ? "block" : "none";
        });
        maybeLoadSettingsDeliveryWidgetsClient();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (jumpIntoContent && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          if (!focusFirstVisibleSettingsOptionClient()) {
            const activeTabBtn = document.querySelector('[data-settings-tab-btn="' + activeSettingsSectionTab + '"]');
            if (activeTabBtn && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(activeTabBtn, false);
            }
          }
        }
      }

      async function loadSettingsView(skipRemoteFetch = false) {
        const myViewReqSeq = typeof catalogViewReqSeq === "number" ? ++catalogViewReqSeq : 0;
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else if (document.getElementById("modalRoot")?.firstElementChild) {
          closeDetailModal();
        }
        state.currentView = "settings";
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
        if (typeof updateFloatingImportStatusBarDom === "function") updateFloatingImportStatusBarDom();
        updateMediaModeIndicatorDom();
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
        if (!skipRemoteFetch) {
          setBusyState(true, "Lade Einstellungen...");
        }
        try {
          let r = skipRemoteFetch ? (window._lastSettingsApiMeta || null) : null;
          let offlineSettingsMode = skipRemoteFetch ? Boolean(settingsLastOfflineFlag) : false;
          let settingsNoticeMsg = skipRemoteFetch ? String(window._lastSettingsNoticeMsg || "") : "";
          const isZeroWorkerEnv =
            (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
            (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment());
          if (!skipRemoteFetch) {
            if (isZeroWorkerEnv) {
              offlineSettingsMode = true;
              settingsNoticeMsg = "0-Worker-Offline-Modus aktiv. Lokale Status-Ampel, Telegram-API-Einstellungen & Cache-Werkzeuge bleiben voll nutzbar.";
            } else {
              try {
                r = await apiFetchJson(API_BASE + "/settings");
              } catch (netErr) {
                offlineSettingsMode = true;
                window._tpLastWorkerOffline = true;
                settingsNoticeMsg = "Server aktuell nicht erreichbar (" + (netErr?.message || "Offline-Modus") + "). Lokale Status-Ampel & Cache-Werkzeuge bleiben voll nutzbar.";
              }
            }
            if ((typeof catalogViewReqSeq === "number" && myViewReqSeq !== catalogViewReqSeq) || state.currentView !== "settings") {
              return;
            }
            if (!r || r.ok === false || r._httpStatus === 401 || r._httpStatus === 403) {
              offlineSettingsMode = true;
              if (!settingsNoticeMsg) {
                const isVipNoticeCtx = Boolean(typeof isCurrentUserVip === "function" && isCurrentUserVip());
                settingsNoticeMsg = r?.error
                  ? String(r.error)
                  : (r?._httpStatus === 401 || r?._httpStatus === 403
                      ? (isVipNoticeCtx
                          ? "Du bist aktuell nicht am Server angemeldet. Über die Status-Ampel kannst du dich direkt anmelden oder deinen Katalog-Schlüssel einrichten."
                          : "Du bist aktuell nicht am Server angemeldet. Lokale Anzeige- und Filtereinstellungen bleiben nutzbar.")
                      : "Server-Einstellungen vorübergehend nicht erreichbar (Offline-Modus).");
              }
            } else {
              window._tpLastWorkerOffline = false;
              window._lastSettingsApiMeta = r;
            }
            window._lastSettingsNoticeMsg = settingsNoticeMsg;
          }
          settingsLastOfflineFlag = offlineSettingsMode;
          const root = document.getElementById("appRoot");
          const s = (!skipRemoteFetch && r && r.settings) ? r.settings : (state.settings || {});
          state.settings = s;
          const fskList = (r && r.fskOptions) || [];
          const genreList = (r && r.allGenres) || [];
          const eraList = (r && r.eraOptions) || [];
          const studioList = (r && r.studioOptions) || [];
          const platformList = (r && r.platformOptions) || [];
          const sync = s.tmdbSync || {};

          if (state.sidebarOpen) renderFilterSidebarContent();

          const isAuth = Boolean(state.isAuthenticated && state.authUser);
          const u = state.authUser || {};
          const prevSettingsFocusDfId = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.getAttribute)
            ? currentSpatialEl.getAttribute("data-df-id")
            : null;
          const prevSettingsFocusKey = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && currentSpatialEl.getAttribute)
            ? (currentSpatialEl.getAttribute("data-settings-focus-id") || currentSpatialEl.getAttribute("data-settings-tab-btn") || currentSpatialEl.id || null)
            : null;
          const isInTelegram = typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient();
          const krStSet = (typeof getTeleportSystemStatusSnapshotClient === "function")
            ? getTeleportSystemStatusSnapshotClient()
            : null;
          const canSeeVipSettings = Boolean(
            (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
            u.isVip ||
            u.isAdmin ||
            u.isV1Session ||
            (krStSet && (krStSet.keyReady || krStSet.hasSavedPsk || krStSet.deviceRegistered))
          );
          const rawCurTab = (activeSettingsSectionTab && activeSettingsSectionTab !== "filters") ? activeSettingsSectionTab : "general";
          const curTab = (!canSeeVipSettings && rawCurTab === "delivery") ? "general" : rawCurTab;
          const showSec = (key) => (curTab === "all" || curTab === key) ? "block" : "none";
          const statusAmpelCardHtml = (canSeeVipSettings && typeof renderTeleportStatusAmpelHtmlClient === "function")
            ? renderTeleportStatusAmpelHtmlClient({ bannerMode: false })
            : "";

          if (!root) return;
          tpMountSafeTemplateClient(root, '<div class="section">' +
            '<div class="section-title tp-view-header">' +
              '<span class="tp-view-header-title">' + uiIcoClient("sliders", "ui-ico") + '<span>Einstellungen</span></span>' +
              '<div class="tp-view-header-actions">' +
                '<button type="button" class="btn ui-inline ' + (curTab === 'general' ? 'blue' : '') + '" aria-pressed="' + (curTab === 'general' ? 'true' : 'false') + '" data-settings-tab-btn="general" onclick="switchSettingsSectionTabClient(\\'general\\')">' + uiIcoClient("sliders", "ui-ico-xs") + '<span>Allgemein &amp; Account</span></button>' +
                (canSeeVipSettings
                  ? '<button type="button" class="btn ui-inline ' + (curTab === 'delivery' ? 'blue' : '') + '" aria-pressed="' + (curTab === 'delivery' ? 'true' : 'false') + '" data-settings-tab-btn="delivery" onclick="switchSettingsSectionTabClient(\\'delivery\\')">' + uiIcoClient("send", "ui-ico-xs") + '<span>Telegram-Versand</span></button>'
                  : '') +
                '<button type="button" class="btn ui-inline ' + (curTab === 'shortcuts' ? 'blue' : '') + '" aria-pressed="' + (curTab === 'shortcuts' ? 'true' : 'false') + '" data-settings-tab-btn="shortcuts" onclick="switchSettingsSectionTabClient(\\'shortcuts\\')">' + uiIcoClient("bolt", "ui-ico-xs") + '<span>Bot-Befehle</span></button>' +
                '<button type="button" class="btn ui-inline ' + (curTab === 'all' ? 'blue' : '') + '" aria-pressed="' + (curTab === 'all' ? 'true' : 'false') + '" data-settings-tab-btn="all" onclick="switchSettingsSectionTabClient(\\'all\\')">' + uiIcoClient("list", "ui-ico-xs") + '<span>Alle zeigen</span></button>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="goHome()" title="Einstellungen schließen · Zurück zum Katalog" aria-label="Einstellungen schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +

            statusAmpelCardHtml +
            (offlineSettingsMode && settingsNoticeMsg ? (
              '<div class="panel-box" style="border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.08)">' +
                '<div style="font-size:12px;color:var(--text);line-height:1.45">⚠️ ' + esc(settingsNoticeMsg) + '</div>' +
              '</div>'
            ) : '') +

            '<div data-settings-sec="general" style="display:' + showSec('general') + '">' +
            '<div class="panel-box">' +
              '<div class="section-title">' +
                '<span class="ui-inline">' + uiIcoClient("lock", "ui-ico-sm") + '<span>Account & Sicherheit (' + (isAuth ? ('Verbunden: ID ' + esc(u.telegramId)) : 'Gast-Modus') + ')</span></span>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  (u.isAdmin ? '<button class="btn blue ui-inline" onclick="loadAdminPanelView()">' + uiIcoClient("crown", "ui-ico-xs") + '<span>Admin-Werkzeuge</span></button>' : '') +
                  '<button class="btn purple ui-inline" onclick="openAccountModal()">' + uiIcoClient("key", "ui-ico-xs") + '<span>' + (isAuth ? (u.hasPasswordAccount ? 'Zugangsdaten verwalten' : 'Passwort festlegen') : 'Jetzt einloggen') + '</span></button>' +
                '</div>' +
              '</div>' +
              '<p style="font-size:12px;color:var(--muted);line-height:1.5">' +
                (isAuth
                  ? (u.hasPasswordAccount
                      ? 'Dein Account ist als <b>' + esc(u.customUsername) + '</b> mit Passwort geschützt. Du kannst dich von jedem Gerät und Browser einloggen.'
                      : 'Du bist über Telegram angemeldet. Lege optional einen <b>Benutzernamen & Passwort</b> fest, um dich auch im normalen Webbrowser einzuloggen.')
                  : 'Im Gast-Modus wird keine persönliche Merkliste synchronisiert. Melde dich an, um deine Favoriten und Einstellungen dauerhaft zu speichern.') +
              '</p>' +
            '</div>' +
            '</div>' +

            (canSeeVipSettings ? (
            '<div data-settings-sec="delivery" style="display:' + showSec('delivery') + '">' +
            (function() {
              const deliv = getDeliveryPreferencesClient();
              const dMode = deliv.targetMode || "dm";
              const _safeHookOrigin = (typeof getSafeWorkerOriginClient === "function" ? getSafeWorkerOriginClient() : String((__TMA_BOOT && __TMA_BOOT.workerOrigin) || "").replace(/\\/+$/, ""));
              const customHookUrl = (_safeHookOrigin ? (_safeHookOrigin + "/api/telegram/custom-webhook") : "/api/telegram/custom-webhook");
              return '<div class="panel-box">' +
                '<div class="section-title">' +
                  '<span class="ui-inline">' + uiIcoClient("send", "ui-ico-sm") + '<span>Standard-Versandziel & Gruppen-Zustellung</span></span>' +
                  '<span style="font-size:11px;color:#0284c7;font-weight:700">Tipp: /id in Gruppe zeigt Chat-ID</span>' +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);line-height:1.5;margin-bottom:10px">' +
                  'Bestimme, wohin Filme & Serien standardmäßig gesendet werden: in deinen <b>Bot-Privatchat</b>, in eine <b>eigene Ziel-Gruppe</b> oder über deinen <b>eigenen Telegram-Bot</b>.' +
                '</p>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
                  '<button class="btn ui-inline ' + (dMode === 'dm' ? 'blue' : '') + '" data-settings-focus-id="deliv_mode_dm" onclick="saveDeliveryPreferencesClient({targetMode:\\'dm\\'});loadSettingsView(true)">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Bot-Privatchat</span></button>' +
                  '<button class="btn ui-inline ' + (dMode === 'group' ? 'blue' : '') + '" data-settings-focus-id="deliv_mode_group" onclick="saveDeliveryPreferencesClient({targetMode:\\'group\\'});loadSettingsView(true)">' + uiIcoClient("users", "ui-ico-xs") + '<span>Eigene Ziel-Gruppe</span></button>' +
                  '<button class="btn ui-inline ' + (dMode === 'custom_bot' ? 'blue' : '') + '" data-settings-focus-id="deliv_mode_custom_bot" onclick="saveDeliveryPreferencesClient({targetMode:\\'custom_bot\\'});loadSettingsView(true)">' + uiIcoClient("bot", "ui-ico-xs") + '<span>Eigener Bot</span></button>' +
                '</div>' +
                (isInTelegram ? (
                  '<div style="margin-bottom:12px;padding:9px 10px;border-radius:10px;background:rgba(14,165,233,0.06);border:1px solid rgba(56,189,248,0.18)">' +
                    '<div class="ui-inline" style="font-size:11.5px;font-weight:700;color:var(--text);margin-bottom:4px">' + uiIcoClient("phone", "ui-ico-xs") + '<span>Verhalten direkt nach dem Senden (Telegram Mini-App)</span></div>' +
                    '<div style="font-size:11px;color:var(--muted);margin-bottom:7px">Springt automatisch zur gesendeten Nachricht im Telegram-Chat, damit man sofort sieht, dass der Bot geliefert hat.</div>' +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                      '<button class="btn ui-inline ' + ((deliv.afterSendAction || 'open_minimize') === 'open_minimize' ? 'blue' : '') + '" data-settings-focus-id="after_send_open_minimize" style="padding:5px 10px;font-size:11.5px" onclick="saveDeliveryPreferencesClient({afterSendAction:\\'open_minimize\\'});loadSettingsView(true)">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Nachricht öffnen &amp; Minimieren</span></button>' +
                      '<button class="btn ui-inline ' + (deliv.afterSendAction === 'open_close' ? 'blue' : '') + '" data-settings-focus-id="after_send_open_close" style="padding:5px 10px;font-size:11.5px" onclick="saveDeliveryPreferencesClient({afterSendAction:\\'open_close\\'});loadSettingsView(true)">' + uiIcoClient("x", "ui-ico-xs") + '<span>Öffnen &amp; Mini-App schließen</span></button>' +
                      '<button class="btn ui-inline ' + (deliv.afterSendAction === 'stay' ? 'blue' : '') + '" data-settings-focus-id="after_send_stay" style="padding:5px 10px;font-size:11.5px" onclick="saveDeliveryPreferencesClient({afterSendAction:\\'stay\\'});loadSettingsView(true)">' + uiIcoClient("pin", "ui-ico-xs") + '<span>In Mini-App bleiben</span></button>' +
                    '</div>' +
                  '</div>'
                ) : '') +
                (() => {
                  const tMode = String(deliv.topicRoutingMode || 'off');
                  const rawMap = (deliv.topicMap && typeof deliv.topicMap === 'object') ? deliv.topicMap : {};
                  const allTopics = [];
                  Object.entries(rawMap).forEach(([cKey, entries]) => {
                    if (!entries || typeof entries !== 'object') return;
                    Object.entries(entries).forEach(([tKey, val]) => {
                      if (val && val.threadId) allTopics.push({ chatKey: cKey, key: tKey, name: val.name || tKey, threadId: val.threadId });
                    });
                  });
                  return '<div style="margin-bottom:12px;padding:9px 10px;border-radius:10px;background:rgba(139,92,246,0.08);border:1px solid rgba(167,139,250,0.24)">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
                      '<div class="ui-inline" style="font-size:11.5px;font-weight:700;color:var(--text)">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Automatisches Themen-Routing (Bot API 9.3–10.5)</span></div>' +
                      (allTopics.length > 0 ? '<button type="button" class="btn danger ui-inline" style="padding:3px 8px;font-size:10.5px" onclick="resetDeliveryTopicMapClient(true)">' + uiIcoClient("reset", "ui-ico-xs") + '<span>Zuordnung zurücksetzen (' + allTopics.length + ')</span></button>' : '') +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--muted);margin-bottom:7px">Sortiert gesendete Filme &amp; Serien automatisch in eigene Telegram-Themen (Privatchat-Topics oder Forum-Zielgruppe). Im Bot steuerbar über <code>/themen</code>.</div>' +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:' + (allTopics.length > 0 ? '8px' : '0') + '">' +
                      '<button type="button" class="btn ui-inline ' + (tMode === 'off' ? 'blue' : '') + '" data-settings-focus-id="topic_mode_off" style="padding:5px 10px;font-size:11.5px" onclick="switchTopicRoutingModeClient(\\'off\\',true)">' + uiIcoClient("radio_off", "ui-ico-xs") + '<span>Aus / Manuell</span></button>' +
                      '<button type="button" class="btn ui-inline ' + (tMode === 'by_type' ? 'blue' : '') + '" data-settings-focus-id="topic_mode_by_type" style="padding:5px 10px;font-size:11.5px" onclick="switchTopicRoutingModeClient(\\'by_type\\',true)">' + uiIcoClient("film", "ui-ico-xs") + '<span>Filme &amp;</span>' + uiIcoClient("tv", "ui-ico-xs") + '<span>Serien</span></button>' +
                      '<button type="button" class="btn ui-inline ' + (tMode === 'per_series' ? 'blue' : '') + '" data-settings-focus-id="topic_mode_per_series" style="padding:5px 10px;font-size:11.5px" onclick="switchTopicRoutingModeClient(\\'per_series\\',true)">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Pro Serie ein Thema</span></button>' +
                    '</div>' +
                    (allTopics.length > 0 ? (
                      '<div style="display:flex;gap:5px;flex-wrap:wrap;padding-top:6px;border-top:1px solid rgba(148,163,184,0.22)">' +
                        allTopics.slice(0, 10).map(t => '<span class="admin-code-pill" style="font-size:10.5px;padding:2px 7px;border-radius:6px">' + esc(t.name) + ' <code>#' + esc(String(t.threadId)) + '</code></span>').join('') +
                        (allTopics.length > 10 ? '<span style="font-size:10.5px;color:var(--muted)">+' + (allTopics.length - 10) + ' weitere</span>' : '') +
                      '</div>'
                    ) : '') +
                  '</div>';
                })() +
                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-bottom:10px">' +
                  '<div>' +
                    '<div class="ui-inline" style="font-size:11px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("users", "ui-ico-xs") + '<span>Ziel-Gruppen Chat-ID (z.B. -100...):</span></div>' +
                    '<input id="settingsTargetGroupIdInp" class="tma-input" value="' + esc(deliv.targetGroupChatId || '') + '" placeholder="-1001234567890" style="width:100%" />' +
                  '</div>' +
                  '<div>' +
                    '<div class="ui-inline" style="font-size:11px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("hash", "ui-ico-xs") + '<span>Topic / Thread-ID in Ziel-Gruppe (optional):</span></div>' +
                    '<input id="settingsTargetTopicIdInp" class="tma-input" value="' + esc(deliv.targetTopicId || '') + '" placeholder="z.B. 42" style="width:100%" />' +
                  '</div>' +
                  '<div>' +
                    '<div class="ui-inline" style="font-size:11px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("box", "ui-ico-xs") + '<span>Quellgruppen-ID (optional):</span></div>' +
                    '<input id="settingsSourceBridgeIdInp" class="tma-input" value="' + esc(deliv.sourceBridgeChatId || '') + '" placeholder="Automatisch oder ID eintragen" style="width:100%" />' +
                  '</div>' +
                  '<div>' +
                    '<div class="ui-inline" style="font-size:11px;color:var(--muted);margin-bottom:3px">' + uiIcoClient("bot", "ui-ico-xs") + '<span>Eigenes Bot-Token (@BotFather, optional):</span></div>' +
                    '<div style="display:flex;gap:4px;align-items:center">' +
                      '<input id="settingsCustomBotTokenInp" class="tma-input" type="password" value="' + esc(deliv.customBotToken || '') + '" placeholder="123456789:ABCdef..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();verifyAndConnectCustomBotInSettingsClient();}" style="width:100%" />' +
                      '<button type="button" class="btn ui-inline" aria-pressed="false" aria-label="Bot-Token ein-/ausblenden" style="padding:7px 9px;font-size:12px" onclick="togglePasswordVisibilityClient(\\'settingsCustomBotTokenInp\\',this)" title="Bot-Token ein-/ausblenden">' + uiIcoClient("eye", "ui-ico-xs") + '</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                  '<button type="button" class="btn green ui-inline" onclick="verifyAndConnectCustomBotInSettingsClient()">' + uiIcoClient("save", "ui-ico-xs") + '<span>Einstellungen speichern & Bot verbinden</span></button>' +
                  '<span style="font-size:11px;color:var(--muted)">Webhook: <code>' + esc(customHookUrl) + '</code></span>' +
                '</div>' +
                '<div id="customBotVerifyStatus" class="ui-inline" style="font-size:12px;color:#0284c7;margin-top:6px">' +
                  (deliv.customBotUsername ? (uiIcoClient("check", "ui-ico-xs") + '<span>Aktiver eigener Bot: @' + esc(deliv.customBotUsername) + '</span>') : '') +
                '</div>' +
                '<div class="sidebar-sub-divider" style="margin-top:12px;padding-top:10px">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
                    '<div>' +
                      '<div class="ui-inline" style="font-size:12px;font-weight:700;color:var(--text)">' + uiIcoClient("clock", "ui-ico-xs") + '<span>Aufbewahrungsdauer für Zustell-Protokolle</span></div>' +
                      '<div style="font-size:11px;color:var(--muted)">Ältere Zustell-Einträge werden nach Ablauf automatisch bereinigt.</div>' +
                    '</div>' +
                    '<div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">' +
                      '<button type="button" class="btn ' + (Number(deliv.retentionDays || 30) === 7 ? 'blue' : '') + '" aria-pressed="' + (Number(deliv.retentionDays || 30) === 7 ? 'true' : 'false') + '" style="padding:4px 9px;font-size:11px" onclick="setTmaRetentionPolicyClient(7)">7 Tage</button>' +
                      '<button type="button" class="btn ' + (Number(deliv.retentionDays || 30) === 30 ? 'blue' : '') + '" aria-pressed="' + (Number(deliv.retentionDays || 30) === 30 ? 'true' : 'false') + '" style="padding:4px 9px;font-size:11px" onclick="setTmaRetentionPolicyClient(30)">30 Tage</button>' +
                      '<button type="button" class="btn ' + (Number(deliv.retentionDays || 30) === 90 ? 'blue' : '') + '" aria-pressed="' + (Number(deliv.retentionDays || 30) === 90 ? 'true' : 'false') + '" style="padding:4px 9px;font-size:11px" onclick="setTmaRetentionPolicyClient(90)">90 Tage</button>' +
                      '<button type="button" class="btn danger ui-inline" style="padding:4px 8px;font-size:11px" onclick="clearTmaActivityLogClient()" title="Zustellprotokoll sofort leeren">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Protokoll leeren</span></button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="ui-inline" style="font-size:10.5px;color:#0284c7;margin-bottom:6px">' + uiIcoClient("bolt", "ui-ico-xs") + '<span>Aktive KV-TTL: <code>' + (Number(deliv.retentionDays || 30) * 86400) + 's</code> (' + Number(deliv.retentionDays || 30) + ' Tage Auto-Prune in <code>env.MOVIE_SAVED</code>)</span></div>' +
                  '<div id="tmaActivityLogMount"><div style="font-size:11px;color:var(--muted)">Lade letzte Zustell-Aktivitäten...</div></div>' +
                '</div>' +
              '</div>' +
              buildAntiSpamCockpitBoxHtmlClient();
            })() +
            '</div>'
            ) : '') +

            '<div data-settings-sec="shortcuts" style="display:' + showSec('shortcuts') + '">' +
            '<div class="panel-box">' +
              '<div class="section-title">' +
                '<span class="ui-inline">' + uiIcoClient("bolt", "ui-ico-sm") + '<span>Telegram-Bot Schnellbefehls-Übersicht</span></span>' +
                '<span style="font-size:11px;color:#0284c7;font-weight:700">f = Film • s = Serie</span>' +
              '</div>' +
              '<p style="font-size:12px;color:var(--muted);margin-bottom:6px">Nutze diese Kurzbefehle jederzeit direkt im Telegram-Bot-Chat (optional auch mit Genre dahinter, z. B. <code>/t f Action</code>):</p>' +
              '<div class="shortcut-cheat-grid">' +
                '<div class="shortcut-cheat-card"><b class="ui-inline">' + uiIcoClient("flame", "ui-ico-xs") + '<span>Trending (Filme & Serien)</span></b><code>/t f   • /trnd f   • /trend f   • /trending f</code><br><code>/t s   • /trnd s   • /trend s   • /trending s</code></div>' +
                '<div class="shortcut-cheat-card"><b class="ui-inline">' + uiIcoClient("star", "ui-ico-xs") + '<span>Populär / Beliebt</span></b><code>/p f   • /pop f    • /popular f • /populär f</code><br><code>/p s   • /pop s    • /popular s • /populär s</code></div>' +
                '<div class="shortcut-cheat-card"><b class="ui-inline">' + uiIcoClient("gem", "ui-ico-xs") + '<span>Geheimtipps (Secret Gems)</span></b><code>/sc f  • /sec f    • /secret f  • /geheim f</code><br><code>/sc s  • /sec s    • /secret s  • /geheim s</code></div>' +
                '<div class="shortcut-cheat-card"><b class="ui-inline">' + uiIcoClient("dice", "ui-ico-xs") + '<span>Zufalls-Tipp (mit Genre optional)</span></b><code>/r f   • /rand f   • /random f  • /r f Action</code><br><code>/r s   • /rand s   • /random s  • /r s Sci-Fi</code></div>' +
                '<div class="shortcut-cheat-card"><b class="ui-inline">' + uiIcoClient("folder", "ui-ico-xs") + '<span>Themen &amp; Chat-IDs (Bot API 9.3–10.5)</span></b><code>/themen • /topics</code> (Auto-Themen steuern)<br><code>/id     • /chatid</code> (Chat- &amp; Topic-ID kopieren)</div>' +
              '</div>' +
            '</div>' +
            '</div>' +

            '<div data-settings-sec="general" style="display:' + showSec('general') + '">' +
            '<div class="panel-box">' +
              '<div class="section-title">' +
                '<span class="ui-inline">' + uiIcoClient("film", "ui-ico-sm") + '<span>Instant-Trailer Provider (Direktwiedergabe aus der Übersicht)</span></span>' +
                '<span style="font-size:11.5px;color:var(--muted);font-weight:700">Aktiv: <b style="color:var(--text)">' + esc(getTrailerProviderLabel(trailerProvider)) + '</b></span>' +
              '</div>' +
              '<p style="font-size:12px;color:var(--muted);margin-bottom:8px">Wähle deinen bevorzugten Video-Anbieter, wenn du auf einer Film-/Serienkarte direkt auf <b>▶ Trailer</b> tippst:</p>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                TRAILER_PROVIDERS_CLIENT.map(tp =>
                  '<button class="btn ' + (trailerProvider === tp.id ? 'blue' : '') + '" data-settings-focus-id="trailer_prov_' + esc(tp.id) + '" onclick="setTrailerProvider(\\'' + escJs(tp.id) + '\\');loadSettingsView(true)">' + esc(tp.label) + (trailerProvider === tp.id ? ' ✓' : '') + '</button>'
                ).join("") +
              '</div>' +
            '</div>' +
            (function() {
              const perfPref = typeof window.getTeleportPerfModePrefClient === "function" ? window.getTeleportPerfModePrefClient() : "auto";
              const perfActiveLite = typeof window.isTeleportLitePerfClient === "function" ? window.isTeleportLitePerfClient() : false;
              const perfReason = typeof window.getTeleportPerfStatusLabelClient === "function"
                ? window.getTeleportPerfStatusLabelClient()
                : (perfActiveLite ? "Lite aktiv" : "Voll-Modus aktiv");
              return '<div class="panel-box">' +
                '<div class="section-title">' +
                  '<span class="ui-inline">' + uiIcoClient("bolt", "ui-ico-sm") + '<span>Leistung &amp; Energiespar-Modus (Lite-Modus)</span></span>' +
                  '<span class="tp-perf-status-pill ' + (perfActiveLite ? 'is-lite' : 'is-full') + '">' + esc(perfReason) + '</span>' +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);line-height:1.5;margin-bottom:9px">' +
                  'Wie im Smart-TV-Profil: Deaktiviert aufwendige Blur-Effekte, Schatten &amp; Hintergrund-Animationen und lädt kompaktere Poster für <b>schnellere Ladezeiten &amp; weniger Akkuverbrauch</b> auf älteren Smartphones.' +
                '</p>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn ui-inline ' + (perfPref === 'auto' ? 'blue' : '') + '" aria-pressed="' + (perfPref === 'auto' ? 'true' : 'false') + '" data-settings-focus-id="perf_mode_auto" onclick="setTeleportPerfModePrefClient(\\'auto\\');loadSettingsView(true)">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>Automatisch (Smart)</span></button>' +
                  '<button type="button" class="btn ui-inline ' + (perfPref === 'lite' ? 'blue' : '') + '" aria-pressed="' + (perfPref === 'lite' ? 'true' : 'false') + '" data-settings-focus-id="perf_mode_lite" onclick="setTeleportPerfModePrefClient(\\'lite\\');loadSettingsView(true)">' + uiIcoClient("bolt", "ui-ico-xs") + '<span>Lite-Modus (Schnell &amp; Sparsam)</span></button>' +
                  '<button type="button" class="btn ui-inline ' + (perfPref === 'full' ? 'blue' : '') + '" aria-pressed="' + (perfPref === 'full' ? 'true' : 'false') + '" data-settings-focus-id="perf_mode_full" onclick="setTeleportPerfModePrefClient(\\'full\\');loadSettingsView(true)">' + uiIcoClient("film", "ui-ico-xs") + '<span>Voll (Kino-Effekte)</span></button>' +
                '</div>' +
              '</div>';
            })() +
            ((typeof isTeleportTvDeviceClient !== "function" || !isTeleportTvDeviceClient()) ? (
              '<div class="panel-box">' +
                '<div class="section-title">' +
                  '<span class="ui-inline">' + uiIcoClient("dice", "ui-ico-sm") + '<span>Schütteln für Zufalls-Titel (Smartphone)</span></span>' +
                  '<button type="button" class="btn ' + ((typeof isShakeRandomEnabledClient === "function" && isShakeRandomEnabledClient()) ? 'blue' : '') + '" data-settings-focus-id="shake_random_toggle" onclick="toggleShakeRandomEnabledClient();loadSettingsView(true)">' +
                    ((typeof isShakeRandomEnabledClient === "function" && isShakeRandomEnabledClient()) ? 'Aktiv' : 'Aus') +
                  '</button>' +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);margin:0">Wenn aktiv, lädt ein deutliches Schütteln des Smartphones sofort einen zufälligen Film oder eine Serie passend zu deinen aktiven Filtern. Alternativ klappt auch Hochziehen oder 2× Pfeil hoch aus der Suche.</p>' +
              '</div>'
            ) : '') +
            '</div>' +
            '<div data-settings-sec="general" style="display:' + showSec('general') + '">' +
            (() => {
              const vipEligibleOwned = Boolean(
                (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
                (typeof hasVipCatalogUnlockedForDefaultClient === "function" && hasVipCatalogUnlockedForDefaultClient())
              );
              const rawOwnedIds = typeof getOwnedPlatformsClient === "function" ? getOwnedPlatformsClient() : [];
              const ownedIds = vipEligibleOwned ? rawOwnedIds : rawOwnedIds.filter(id => id !== "vip");
              const ownedSet = new Set(ownedIds);
              const ownedSummaryText = ownedIds.length > 0
                ? ownedIds.map(id => (id === "vip" ? "VIP-Katalog" : (typeof getPlatformDisplayLabelClient === "function" ? getPlatformDisplayLabelClient(id) : id))).join(", ")
                : "Alle Anbieter";
              const vipOwnedChipHtml = vipEligibleOwned
                ? ('<button type="button" class="btn tp-owned-sub-chip ' + (ownedSet.has("vip") ? 'green' : '') + '" data-settings-focus-id="owned_plat_vip" aria-pressed="' + (ownedSet.has("vip") ? 'true' : 'false') + '" onclick="toggleOwnedPlatformInProfileClient(\\'vip\\')">' +
                    '<span class="ff-quick-vip-dot" style="' + (ownedSet.has("vip") ? 'background:#34d399' : '') + '" aria-hidden="true"></span>' +
                    '<span>VIP-Katalog</span>' +
                    (ownedSet.has("vip") ? '<span>✓</span>' : '') +
                  '</button>')
                : '';
              return '<div class="panel-box" id="tpSettingsOwnedPlatformsCard">' +
                '<div class="section-title">' +
                  '<span class="ui-inline">' + uiIcoClient("tv", "ui-ico-sm") + '<span>Meine Streaming-Abos (Standard)</span></span>' +
                  '<span style="font-size:11.5px;color:var(--muted);font-weight:700">Standard: <b style="color:var(--text)">' + esc(ownedSummaryText) + '</b></span>' +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);margin:0 0 6px">' + (vipEligibleOwned
                  ? 'Sobald dein <b>VIP-Katalog</b> entschlüsselt ist, gilt er automatisch als Standard-Abo. Wähle hier zusätzlich oder alternativ deine Streaming-Anbieter (z. B. Netflix, Disney+) – Katalog &amp; Suche richten sich automatisch danach (inkl. Fallback auf alle Anbieter).'
                  : 'Wähle hier deine Streaming-Anbieter (z. B. Netflix, Disney+, Prime Video) – Katalog &amp; Suche richten sich automatisch nach deinen Abos (inkl. Fallback auf alle Anbieter).') + '</p>' +
                '<div class="tp-owned-sub-grid">' +
                  vipOwnedChipHtml +
                  (Array.isArray(PLATFORM_OPTIONS_CLIENT) ? PLATFORM_OPTIONS_CLIENT.map(pl => {
                    const isOwned = ownedSet.has(pl.id);
                    return '<button type="button" class="btn tp-owned-sub-chip ' + (isOwned ? 'blue' : '') + '" data-settings-focus-id="owned_plat_' + esc(pl.id) + '" aria-pressed="' + (isOwned ? 'true' : 'false') + '" onclick="toggleOwnedPlatformInProfileClient(\\'' + escJs(pl.id) + '\\')">' +
                      (typeof getPlatformIconSvgClient === "function" ? getPlatformIconSvgClient(pl.id) : '') +
                      '<span>' + esc(pl.label) + '</span>' +
                      (isOwned ? '<span>✓</span>' : '') +
                    '</button>';
                  }).join("") : '') +
                '</div>' +
              '</div>';
            })() +
            (isAuth ? (
              '<div class="panel-box">' +
                '<div class="section-title"><span class="ui-inline">' + uiIcoClient("globe", "ui-ico-sm") + '<span>Optionale TMDB-Konto Synchronisierung</span></span>' +
                  (sync.enabled ? '<span class="ui-inline" style="color:#10b981;font-size:12px">' + uiIcoClient("check", "ui-ico-xs") + '<span>Verbunden als ' + esc(sync.username || 'TMDB-User') + '</span></span>' : '<span style="color:var(--muted);font-size:12px">Optional</span>') +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);margin-bottom:10px">Verbinde optional dein persönliches TheMovieDB-Konto, um deine TMDB-Watchlist & Favoriten automatisch mit deiner Bot-Merkliste zu synchronisieren.</p>' +
                (sync.enabled ? (
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<button class="btn green ui-inline" onclick="runTmdbSyncNow()">' + uiIcoClient("sync", "ui-ico-xs") + '<span>Jetzt Watchlist & Favoriten synchronisieren</span></button>' +
                    '<button class="btn danger ui-inline" onclick="disconnectTmdbSync()">' + uiIcoClient("unlink", "ui-ico-xs") + '<span>TMDB-Verbindung trennen</span></button>' +
                  '</div>'
                ) : (
                  '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                    '<button class="btn red ui-inline" onclick="startTmdbAuth()">' + uiIcoClient("link", "ui-ico-xs") + '<span>1. Mit TMDB verbinden (Login öffnen)</span></button>' +
                    (state.pendingTmdbToken ? '<button class="btn green ui-inline" onclick="completeTmdbAuth()">' + uiIcoClient("check", "ui-ico-xs") + '<span>2. Nach Freigabe hier bestätigen</span></button>' : '') +
                  '</div>'
                )) +
                '<div id="tmdbSyncStatus" style="font-size:12px;color:var(--accent);margin-top:8px"></div>' +
              '</div>'
            ) : '') +
            '<details id="tpSettingsAdvancedDetails" class="panel-box">' +
              '<summary tabindex="0" style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
                '<span class="ui-inline" style="font-size:13.5px;font-weight:800;color:var(--text)">' + uiIcoClient("sliders", "ui-ico-sm") + '<span>Erweitert (Optional)</span></span>' +
                '<span style="font-size:11.5px;color:var(--muted)">' + (canSeeVipSettings ? 'Lokaler TMDB-Fallback &amp; eigene Telegram Client-API ▾' : 'Lokaler TMDB-Fallback ▾') + '</span>' +
              '</summary>' +
              '<div style="margin-top:12px;display:flex;flex-direction:column;gap:10px">' +
                '<div id="tpLocalTmdbFallbackMountSettings">' +
                  (typeof renderLocalTmdbFallbackCardHtmlClient === "function" ? renderLocalTmdbFallbackCardHtmlClient("settings") : '') +
                '</div>' +
                (canSeeVipSettings
                  ? ('<div id="tpTgApiCredsMountSettings">' +
                      (typeof renderTgApiCredentialsCardHtmlClient === "function" ? renderTgApiCredentialsCardHtmlClient("settings") : '') +
                    '</div>')
                  : '') +
              '</div>' +
            '</details>' +
            '</div>' +
          '</div>');
          settingsDeliveryWidgetsLoadedForRender = false;
          maybeLoadSettingsDeliveryWidgetsClient();
          if (canSeeVipSettings && !skipRemoteFetch && typeof refreshServerTgApiConfigStatusClient === "function") {
            refreshServerTgApiConfigStatusClient(false);
          }
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          const allowSettingsAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          let restoredSettingsFocus = false;
          if (allowSettingsAutoFocus && prevSettingsFocusDfId && typeof CSS !== "undefined" && CSS.escape) {
            const restoredEl = root.querySelector('[data-df-id="' + CSS.escape(prevSettingsFocusDfId) + '"]');
            if (restoredEl && typeof setSpatialFocus === "function") {
              setSpatialFocus(restoredEl, false);
              restoredSettingsFocus = true;
            }
          }
          if (allowSettingsAutoFocus && !restoredSettingsFocus && prevSettingsFocusKey && typeof CSS !== "undefined" && CSS.escape) {
            const safeKey = CSS.escape(prevSettingsFocusKey);
            const restoredByKey =
              root.querySelector('[data-settings-focus-id="' + safeKey + '"]') ||
              root.querySelector('[data-settings-tab-btn="' + safeKey + '"]') ||
              document.getElementById(prevSettingsFocusKey);
            if (restoredByKey && root.contains(restoredByKey) && restoredByKey.offsetParent !== null && typeof setSpatialFocus === "function") {
              setSpatialFocus(restoredByKey, false);
              restoredSettingsFocus = true;
            }
          }
          if (allowSettingsAutoFocus && !restoredSettingsFocus) {
            const activeTabBtn = root.querySelector('[data-settings-tab-btn="' + curTab + '"]') || root.querySelector("[data-settings-tab-btn]");
            if (activeTabBtn && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(activeTabBtn, false);
            }
          } else if (!allowSettingsAutoFocus && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
        } finally {
          if (typeof catalogViewReqSeq !== "number" || myViewReqSeq === catalogViewReqSeq) {
            setBusyState(false);
          }
        }
      }
      /* @TMA_LAZY_MODALS_JS_END */

      /* @TMA_LAZY_ADMIN_JS_START */
