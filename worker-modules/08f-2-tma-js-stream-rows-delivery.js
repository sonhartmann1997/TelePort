      let _tpAntiSpamHudAutoHideTimer = null;

      function renderAntiSpamLiveHudBannerClient(snap) {
        const hud = document.getElementById("antiSpamHudMount");
        if (!hud) return;
        if (_tpAntiSpamHudAutoHideTimer) {
          clearTimeout(_tpAntiSpamHudAutoHideTimer);
          _tpAntiSpamHudAutoHideTimer = null;
        }
        if (!snap) {
          hud.style.display = "none";
          return;
        }
        const qCount = Number(snap.queueCount || 0);
        const flood429 = snap.gauges?.floodWait429 || {};
        const chatPacingMs = Number(snap.gauges?.singleChatPacing?.cooldownMs || 0);
        if (qCount === 0 && !flood429.active && chatPacingMs <= 0) {
          hud.style.display = "none";
          tpClearElClient(hud);
          return;
        }

        const firstJob = (snap.queue && snap.queue[0]) ? snap.queue[0] : null;
        const etaSec = flood429.active
          ? flood429.remainingSec
          : (firstJob ? firstJob.etaSec : Math.ceil(chatPacingMs / 1000));
        const borderColor = flood429.active
          ? "rgba(244,63,94,0.75)"
          : qCount > 0
            ? "rgba(245,158,11,0.75)"
            : "rgba(16,185,129,0.65)";
        const accentColor = flood429.active ? "#e11d48" : qCount > 0 ? "#d97706" : "#059669";
        const statusTitle = flood429.active
          ? ("🚨 Telegram 429 Flood-Wait aktiv (" + flood429.remainingSec + "s Cooldown)")
          : qCount > 0
            ? ("⏳ Automatisierte Anti-Spam Warteschleife (" + qCount + (qCount === 1 ? " Job" : " Jobs") + " eingereiht)")
            : "🛡️ Anti-Spam Pacing-Fenster aktiv (1.15s Schutz)";

        const progressPct = flood429.active
          ? Math.min(100, Math.max(10, Math.round((flood429.remainingSec / Math.max(1, flood429.lastRetryAfterSec || 5)) * 100)))
          : qCount > 0
            ? Math.min(100, Math.max(12, 100 - Math.min(90, etaSec * 12)))
            : Math.min(100, Math.max(15, Number(snap.gauges?.singleChatPacing?.pct || 35)));

        hud.style.display = "block";
        tpMountSafeTemplateClient(hud, '<div class="tp-antispam-hud-card" style="border-color:' + borderColor + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">' +
              '<div style="font-size:12px;font-weight:800;color:' + accentColor + ';display:flex;align-items:center;gap:6px">' +
                '<span>' + statusTitle + '</span>' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:6px">' +
                '<span class="tp-overlay-badge" style="padding:2px 7px;font-size:11px">ETA ' + etaSec + 's</span>' +
                (qCount > 0 ? '<button type="button" class="btn green" style="padding:2px 7px;font-size:10.5px" onclick="triggerAntiSpamQueueDrainClient(true)" title="Fällige Jobs sofort zustellen">▶️ Drain</button>' : '') +
              '</div>' +
            '</div>' +
            '<div style="height:5px;border-radius:999px;background:var(--border-subtle,rgba(148,163,184,0.2));overflow:hidden;margin-bottom:6px">' +
              '<div style="height:100%;width:' + progressPct + '%;background:' + accentColor + '"></div>' +
            '</div>' +
            (firstJob ? (
              '<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--muted);gap:8px">' +
                '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">🎬 Pos. #1: <b style="color:var(--text)">' + esc(firstJob.title) + '</b> (' + esc(firstJob.quality) + ') ➔ <code>' + esc(firstJob.chatId) + '</code></span>' +
                '<span style="color:var(--muted);font-size:10.5px;white-space:nowrap">' + esc(firstJob.reason) + '</span>' +
              '</div>'
            ) : (
              '<div style="font-size:10.5px;color:var(--muted)">Global: ' + (snap.gauges?.globalPerSec?.used || 0) + '/25 Sek. • Gruppe: ' + (snap.gauges?.groupPerMin?.used || 0) + '/18 Min. • Abgearbeitet: ' + (snap.stats?.totalDrained || 0) + '</div>'
            )) +
          '</div>');
        // Wenn nur lokales Pacing aktiv ist (keine Queue, kein 429): HUD lokal ausblenden ohne Worker-Poll
        if (qCount === 0 && !flood429.active && chatPacingMs > 0) {
          _tpAntiSpamHudAutoHideTimer = setTimeout(() => {
            _tpAntiSpamHudAutoHideTimer = null;
            const liveHud = document.getElementById("antiSpamHudMount");
            if (liveHud) {
              liveHud.style.display = "none";
              tpClearElClient(liveHud);
            }
          }, Math.min(10000, chatPacingMs + 150));
        }
      }

      function buildAntiSpamCockpitBoxHtmlClient() {
        return '<div class="panel-box" style="border-color:rgba(245,158,11,0.5)">' +
          '<div class="section-title" style="margin-bottom:6px">' +
            '<span>🛡️ Telegram Anti-Spam Engine & Automatisierte Warteschleife (Live-Cockpit)</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn green" style="padding:4px 9px;font-size:11px" onclick="triggerAntiSpamQueueDrainClient(true)">▶️ Queue jetzt abarbeiten</button>' +
              '<button type="button" class="btn amber" style="padding:4px 9px;font-size:11px" onclick="simulateAntiSpamBurstClient(5)">⚡ Burst-Test (5 Sendungen)</button>' +
              '<button type="button" class="btn danger" style="padding:4px 9px;font-size:11px" onclick="clearAntiSpamQueueClient()">🗑️ Queue leeren</button>' +
            '</div>' +
          '</div>' +
          '<p style="font-size:11.5px;color:var(--muted);margin-bottom:10px">' +
            'Erzwingt strikt die offiziellen Telegram-Grenzwerte mit Sicherheitspuffer (<b>max. 1 Msg / 1,15s pro Chat</b> • <b>max. 18 Msg / 60s pro Gruppe</b> • <b>max. 25 Msg / Sek. global</b> + <b>HTTP 429 retry_after Automatik</b>). Bei Überschreitung greift nahtlos die D1/KV-Warteschleife.' +
          '</p>' +
          '<div id="tmaAntiSpamCockpitMount"><div style="font-size:11.5px;color:var(--muted)">Lade Echtzeit-Telemetrie & Warteschleife...</div></div>' +
        '</div>';
      }

      function renderAntiSpamCockpitDomClient(snap) {
        const mount = document.getElementById("tmaAntiSpamCockpitMount");
        if (!mount || !snap) return;
        const gGlobal = snap.gauges?.globalPerSec || { used: 0, max: 25, pct: 0 };
        const gGroup = snap.gauges?.groupPerMin || { used: 0, max: 18, pct: 0, chatId: "Alle Gruppen" };
        const gChat = snap.gauges?.singleChatPacing || { cooldownMs: 0, intervalMs: 1150, pct: 0, chatId: "Bereit" };
        const g429 = snap.gauges?.floodWait429 || { active: false, remainingSec: 0, total429Hits: 0 };
        const qList = Array.isArray(snap.queue) ? snap.queue : [];
        const recentList = Array.isArray(snap.recentProcessed) ? snap.recentProcessed : [];

        const gaugeColor = (pct) => pct >= 85 ? "#e11d48" : pct >= 50 ? "#d97706" : "#059669";

        tpMountSafeTemplateClient(mount, '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:12px;font-variant-numeric:tabular-nums">' +
            // Gauge 1: Global / Sek
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">🌐 Global / Sekunde</span>' +
                '<span style="color:' + gaugeColor(gGlobal.pct) + '">' + gGlobal.used + ' / ' + gGlobal.max + ' Msg/s (' + gGlobal.pct + '%)</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + Math.max(4, gGlobal.pct) + '%;background:' + gaugeColor(gGlobal.pct) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Telegram Hard-Limit: 30/Sek. (Puffer: 25/Sek.)</div>' +
            '</div>' +
            // Gauge 2: Gruppe / Min
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">👥 Gruppe / Minute</span>' +
                '<span style="color:' + gaugeColor(gGroup.pct) + '">' + gGroup.used + ' / ' + gGroup.max + ' Msg/m (' + gGroup.pct + '%)</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + Math.max(4, gGroup.pct) + '%;background:' + gaugeColor(gGroup.pct) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Telegram Hard-Limit: 20/Min. • Ziel: <code>' + esc(gGroup.chatId) + '</code></div>' +
            '</div>' +
            // Gauge 3: Single-Chat Pacing & 429 Status
            '<div class="admin-sub-box" style="padding:10px;border-radius:10px;' + (g429.active ? 'border-color:rgba(244,63,94,0.6);' : '') + '">' +
              '<div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;margin-bottom:5px">' +
                '<span style="color:var(--text)">⏱️ Single-Chat & 429 Schutz</span>' +
                '<span style="color:' + (g429.active ? '#e11d48' : gaugeColor(gChat.pct)) + '">' +
                  (g429.active ? ('429 WAIT: ' + g429.remainingSec + 's') : (gChat.cooldownMs > 0 ? (gChat.cooldownMs + ' ms') : 'FREI (0 ms)')) +
                '</span>' +
              '</div>' +
              '<div class="tp-meter-track" style="height:7px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden">' +
                '<div style="height:100%;width:' + (g429.active ? 100 : Math.max(4, gChat.pct)) + '%;background:' + (g429.active ? '#e11d48' : gaugeColor(gChat.pct)) + ';transition:width 0.3s ease"></div>' +
              '</div>' +
              '<div style="font-size:10.5px;color:var(--muted);margin-top:5px">Intervall: 1.150ms • Sofort: ' + (snap.stats?.totalSentImmediate || 0) + ' • Gequeued: ' + (snap.stats?.totalQueued || 0) + ' • Drained: ' + (snap.stats?.totalDrained || 0) + '</div>' +
            '</div>' +
          '</div>' +

          // Warteschleifen-Pipeline
          '<div class="admin-sub-box" style="padding:10px;border-radius:10px;font-variant-numeric:tabular-nums">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px">' +
              '<span style="font-size:12px;font-weight:800;color:var(--text)">⏳ Aktive Warteschleife (' + qList.length + ' ausstehend)</span>' +
              '<span style="font-size:11px;color:#0284c7">Auto-Drain via Worker <code>waitUntil</code> + D1/KV Persistenz</span>' +
            '</div>' +
            (qList.length === 0 ? (
              '<div style="font-size:11.5px;color:#059669;padding:6px 0;font-weight:700">✅ Keine Rückstände – alle Telegram-Sendungen wurden innerhalb der Anti-Spam-Limits zugestellt.</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:6px;max-height:210px;overflow-y:auto">' +
                qList.map(item => (
                  '<div class="admin-surface-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 9px;border-radius:8px;border-color:rgba(217,119,6,0.45);font-size:11.5px">' +
                    '<div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                      '<span style="color:#d97706;font-weight:800">#' + item.position + '</span> ' +
                      '<b style="color:var(--text)">' + esc(item.title) + '</b> ' +
                      '<span style="color:#0284c7">[' + esc(item.quality) + ']</span> ' +
                      '<span style="color:var(--muted)">➔ <code>' + esc(item.chatId) + '</code> • ' + esc(item.reason) + '</span>' +
                    '</div>' +
                    '<span style="font-size:11px;font-weight:800;color:#d97706;white-space:nowrap">in ' + item.etaSec + 's</span>' +
                  '</div>'
                )).join("") +
              '</div>'
            )) +
            (recentList.length > 0 ? (
              '<div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(148,163,184,0.2)">' +
                '<div style="font-size:11px;font-weight:800;color:var(--muted);margin-bottom:5px">✅ Zuletzt automatisch aus der Warteschleife zugestellt:</div>' +
                '<div style="display:flex;flex-direction:column;gap:4px">' +
                  recentList.slice(0, 4).map(r => (
                    '<div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text);padding:3px 6px;background:rgba(16,185,129,0.10);border-radius:5px">' +
                      '<span>✅ <b>' + esc(r.title) + '</b> (' + esc(r.quality || "1080p") + ') ➔ <code>' + esc(r.chatId) + '</code></span>' +
                      '<span style="color:#059669;font-weight:700">nach ' + ((Number(r.waitedMs || 0) / 1000).toFixed(1)) + 's Pacing zugestellt</span>' +
                    '</div>'
                  )).join("") +
                '</div>' +
              '</div>'
            ) : '') +
          '</div>');
      }

      let antiSpamManualActionInFlight = false;

      async function triggerAntiSpamQueueDrainClient(forceImmediate = false) {
        const isZeroWorkerManualDrain = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerManualDrain) {
          showHudToast("ℹ️ Anti-Spam Warteschleife im lokalen 0-Worker-Modus nicht aktiv.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "drain", forceImmediate: Boolean(forceImmediate) })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("▶️ Warteschleife verarbeitet: " + (r.drainedCount || 0) + " Job(s) gesendet.");
            if (typeof loadTmaActivityLogPreviewClient === "function" && state.currentView === "settings") {
              loadTmaActivityLogPreviewClient();
            }
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Warteschleife konnte nicht verarbeitet werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Warteschleife konnte nicht verarbeitet werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      async function simulateAntiSpamBurstClient(count = 5) {
        const isZeroWorkerBurst = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerBurst) {
          showHudToast("ℹ️ Anti-Spam Burst-Test im lokalen 0-Worker-Modus nicht verfügbar.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const prefs = getDeliveryPreferencesClient();
          const targetChat = (prefs.targetMode === "group" && prefs.targetGroupChatId)
            ? prefs.targetGroupChatId
            : (chatId && chatId !== "guest" ? chatId : "-1001987654321");
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "simulate_burst",
              count: Number(count) || 5,
              chatId: targetChat,
              targetMode: prefs.targetMode || "dm"
            })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("⚡ Burst-Test: 1 sofort gesendet, " + (r.queuedCount || 0) + " in Anti-Spam Warteschleife eingereiht!");
            scheduleAntiSpamPollClient(950);
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Burst-Test konnte nicht gestartet werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Burst-Test konnte nicht gestartet werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      async function clearAntiSpamQueueClient() {
        const isZeroWorkerClearQueue = Boolean(
          window._tpLastWorkerOffline ||
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment())
        );
        if (isZeroWorkerClearQueue) {
          showHudToast("ℹ️ Anti-Spam Warteschleife im lokalen 0-Worker-Modus nicht aktiv.");
          return;
        }
        if (antiSpamManualActionInFlight) return;
        antiSpamManualActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/anti-spam-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "clear" })
          });
          if (r && r.ok && r.snapshot) {
            clientAntiSpamSnapshot = r.snapshot;
            renderAntiSpamLiveHudBannerClient(r.snapshot);
            renderAntiSpamCockpitDomClient(r.snapshot);
            showHudToast("🗑️ Anti-Spam Warteschleife geleert.");
          } else if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r.ok === false)) {
            showHudToast("⚠️ " + (r.error || "Warteschleife konnte nicht geleert werden."));
          }
        } catch (e) {
          showHudToast("⚠️ " + (e?.message || "Warteschleife konnte nicht geleert werden."));
        } finally {
          antiSpamManualActionInFlight = false;
        }
      }

      function requestTelegramStreamFromBtn(btn) {
        if (!btn) return;
        const fid = String(btn.getAttribute("data-fid") || "").trim();
        const title = String(btn.getAttribute("data-title") || state.activeDetails?.title || "Stream").trim();
        const qual = String(btn.getAttribute("data-qual") || "1080p").trim();
        const rawSidAttr = btn.getAttribute("data-sid");
        const explicitSid = rawSidAttr ? Number(rawSidAttr) : undefined;
        const season = btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined;
        const episode = btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined;
        const epName = String(btn.getAttribute("data-epname") || "").trim();
        const fileSize = String(btn.getAttribute("data-size") || "").trim();
        const tags = String(btn.getAttribute("data-tags") || "").trim();
        const isArchive = btn.getAttribute("data-archive") === "1";
        const deliveryMode = String(btn.getAttribute("data-delivery-mode") || "").trim().toLowerCase();
        const rowEl = btn.closest ? btn.closest(".ep-row[data-stream-row-key]") : null;
        const rowKey = rowEl ? String(rowEl.getAttribute("data-stream-row-key") || "").trim() : "";
        const isTpV1 = !isArchive && deliveryMode !== "bot" && (deliveryMode === "direct" || fid.startsWith("tpv1:"));
        const fidMatch = fid.match(/^tpv1:(m|tv|s)_(\\d+)$/i);
        const rawBtnType = String(btn.getAttribute("data-type") || "").trim();
        const btnTypeCode = fidMatch
          ? (fidMatch[1].toLowerCase() === "m" ? "m" : "s")
          : (rawBtnType === "s" || rawBtnType === "m")
            ? rawBtnType
            : (explicitSid || season !== undefined || episode !== undefined)
              ? "s"
              : (state.activeDetails?.typeCode === "s" ? "s" : "m");
        const btnTmdbId = Number(
          (fidMatch ? fidMatch[2] : 0) ||
          btn.getAttribute("data-tmdb-id") ||
          explicitSid ||
          state.activeDetails?.id ||
          0
        ) || undefined;
        requestTelegramStream(fid, title, isTpV1 ? (qual || "auto") : qual, {
          ...(isTpV1 ? { useTelePortV1Sources: true } : {}),
          ...(isArchive ? { isArchive: true } : {}),
          ...(deliveryMode ? { deliveryMode } : {}),
          triggerBtnEl: btn,
          rowKey,
          typeCode: btnTypeCode,
          tmdbId: btnTmdbId,
          ...(btnTypeCode === "s" ? { seriesId: explicitSid || btnTmdbId } : {}),
          season,
          episode,
          epName,
          fileSize,
          tags
        });
      }

      function requestTelegramSubtitleOnlyFromBtn(btn) {
        if (!btn) return;
        const fid = String(btn.getAttribute("data-fid") || "").trim();
        const title = String(btn.getAttribute("data-title") || state.activeDetails?.title || "Untertitel").trim();
        const rawSidAttr = btn.getAttribute("data-sid");
        const explicitSid = rawSidAttr ? Number(rawSidAttr) : undefined;
        const season = btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined;
        const episode = btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined;
        const isSeriesSub = Boolean(explicitSid || season !== undefined || episode !== undefined || state.activeDetails?.typeCode === "s");
        const tmdbId = explicitSid || Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0) || undefined;
        requestTelegramSubtitleOnly(fid, title, {
          typeCode: isSeriesSub ? "s" : "m",
          tmdbId,
          ...(isSeriesSub ? { seriesId: explicitSid || tmdbId } : {}),
          season,
          episode
        });
      }

      function openEpisodeCorrectionFromBtn(btn) {
        if (!btn) return;
        openEpisodeCorrectionModal({
          typeCode: btn.getAttribute("data-type") || (state.activeDetails?.typeCode || "m"),
          tmdbId: Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0),
          title: state.activeDetails?.title || "",
          season: btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : undefined,
          episode: btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : undefined,
          episodeTitle: btn.getAttribute("data-epname") || "",
          telegramFileId: btn.getAttribute("data-fid") || "",
          versionLabel: btn.getAttribute("data-ver") || "Originalfassung",
          quality: btn.getAttribute("data-qual") || "1080p",
          rawFilename: btn.getAttribute("data-raw") || "",
          messageLink: btn.getAttribute("data-msg") || ""
        });
      }

      function openMediaReportFromBtn(btn) {
        if (!btn) return;
        openMediaReportModal({
          typeCode: btn.getAttribute("data-type") || (state.activeDetails?.typeCode || "m"),
          tmdbId: Number(btn.getAttribute("data-tmdb-id") || state.activeDetails?.id || 0),
          title: state.activeDetails?.title || "",
          season: btn.getAttribute("data-sn") !== null && btn.getAttribute("data-sn") !== "" ? Number(btn.getAttribute("data-sn")) : null,
          episode: btn.getAttribute("data-en") !== null && btn.getAttribute("data-en") !== "" ? Number(btn.getAttribute("data-en")) : null,
          episodeTitle: btn.getAttribute("data-epname") || "",
          telegramFileId: btn.getAttribute("data-fid") || "",
          versionLabel: btn.getAttribute("data-ver") || ""
        });
      }

      async function requestTelegramSubtitleOnly(fileId, cleanTitle, extraMeta = null) {
        return requestTelegramStream(fileId, cleanTitle, "Untertitel", { ...(extraMeta || {}), subtitleOnly: true });
      }

      function validateDeliveryTargetBeforeSendClient(prefs) {
        if (!prefs || typeof prefs !== "object") return true;
        if (prefs.targetMode === "group" && !prefs.targetGroupChatId) {
          modalDeliveryConfigExpanded = true;
          refreshModalDeliveryTargetUiClient();
          showHudToast("Bitte gib unter Ziel: Gruppe deine Ziel-Gruppen Chat-ID ein (/id in deiner Gruppe senden).");
          return false;
        }
        if (prefs.targetMode === "custom_bot" && !prefs.customBotToken && !prefs.hasCustomBotToken) {
          modalDeliveryConfigExpanded = true;
          refreshModalDeliveryTargetUiClient();
          showHudToast("Bitte trage unter Ziel: Eigener Bot dein Bot-Token ein (oder wechsle auf Bot-Chat).");
          return false;
        }
        return true;
      }

      const inFlightTelegramStreamKeys = new Set();

      let __tpLastFocusBeforeStreamEl = null;
      window.__saveFocusBeforeStreamClient = function __saveFocusBeforeStreamClient(explicitEl) {
        __tpLastFocusBeforeStreamEl =
          explicitEl ||
          (typeof currentSpatialEl !== "undefined" && currentSpatialEl ? currentSpatialEl : null) ||
          (typeof document !== "undefined" ? document.activeElement : null);
      };
      window.__restoreLastFocus = function __restoreLastFocus() {
        const target =
          (__tpLastFocusBeforeStreamEl && typeof document !== "undefined" && document.contains(__tpLastFocusBeforeStreamEl))
            ? __tpLastFocusBeforeStreamEl
            : (typeof document !== "undefined"
                ? (document.getElementById("detailPrimaryPlayBtn") || document.getElementById("topBarBackBtn"))
                : null);
        if (!target) return false;
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          jumpSpatialFocus(target, false);
        } else if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof target.focus === "function") {
          try { target.focus({ preventScroll: true }); } catch (_e) {}
        }
        return true;
      };

      function scoreTelePortBrowserCodecClient(source) {
        if (!source || typeof source !== "object") return -999;
        const rawMime = String(source.orig_mime_type || "").trim().toLowerCase();
        const rawCodec = String(source.codec || "").trim().toLowerCase();
        const rawHint = [
          rawMime,
          rawCodec,
          source.label,
          source.filename,
          source.raw_filename,
          source.container,
          source.video_codec,
          source.audio_codec
        ].filter(Boolean).join(" ").toLowerCase();
        let score = 0;
        if (rawMime.includes("video/mp4") || /\\bmp4\\b|\\.mp4\\b/.test(rawHint)) score += 60;
        if (/\\b(?:h\\.?264|x264|avc1?|h264)\\b/.test(rawHint)) score += 40;
        if (/\\baac\\b|mp4a\\.40/.test(rawHint)) score += 25;
        if (rawMime.includes("matroska") || /\\b(?:mkv|matroska)\\b|\\.mkv\\b/.test(rawHint)) score -= 80;
        if (/\\b(?:hevc|h\\.?265|x265|hev1|hvc1)\\b/.test(rawHint)) score -= 45;
        if (/\\b(?:ac-?3|eac-?3|ec-?3|ddp(?:5\\.?1|7\\.?1|2\\.?0)?|dd5\\.?1|dts(?:c|e|h|l|-hd|-ma)?|truehd|atmos)\\b/.test(rawHint)) score -= 70;
        return score;
      }

      function isIosSafariOrTmaBrowserClient() {
        try {
          const tgPlat = String((window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.platform) || "").toLowerCase();
          if (tgPlat === "ios") return true;
          const ua = String((typeof navigator !== "undefined" && navigator.userAgent) || "");
          if (/iP(?:hone|ad|od)/i.test(ua)) return true;
          if (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1) return true;
        } catch (_e) {}
        return false;
      }

      function checkTelePortBrowserCanPlaySourceClient(source) {
        const mkvDtsNotice = "Dieses Format (MKV/HEVC/AC3/DTS) wird im Web-Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";
        const apkNotice = "Dieses Video-/Audio-Format (MKV, HEVC/H.265 oder AC3/DTS) wird von diesem Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";
        if (!source) return { playable: true };
        if (window.TelePortVault && typeof window.TelePortVault.checkBrowserCanPlaySource === "function") {
          return window.TelePortVault.checkBrowserCanPlaySource(source);
        }
        const rawMime = String(source.orig_mime_type || "").trim();
        const rawCodec = String(source.codec || "").trim().toLowerCase();
        const rawHint = [
          rawMime,
          rawCodec,
          source.label,
          source.filename,
          source.raw_filename,
          source.container,
          source.video_codec,
          source.audio_codec
        ].filter(Boolean).join(" ").toLowerCase();
        const lowerMime = rawMime.toLowerCase();
        const techMaskLo = Number(source.tech_mask_lo || 0);
        const hasDtsBit = Number.isFinite(techMaskLo) && (techMaskLo & 32) !== 0;
        const hasMkv = lowerMime.includes("matroska") || /\\b(?:mkv|matroska)\\b|\\.mkv\\b/.test(rawHint);
        const hasDts = hasDtsBit || /\\bdts(?:c|e|h|l|-hd|-ma)?\\b/i.test(rawHint);
        if (isIosSafariOrTmaBrowserClient() && (hasMkv || hasDts)) {
          return { playable: false, reason: hasMkv ? "mkv" : "dts", notice: mkvDtsNotice };
        }
        if (typeof document === "undefined") return { playable: true };
        const probeEl = document.createElement("video");
        const canPlay = (m) => {
          try { return HTMLVideoElement.prototype.canPlayType.call(probeEl, m) || ""; } catch (_e) { return ""; }
        };
        if (hasMkv) {
          if (!canPlay(rawMime || 'video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"')) {
            return { playable: false, reason: "mkv", notice: mkvDtsNotice };
          }
        }
        if (hasDts) {
          if (!canPlay('video/mp4; codecs="dts"') && !canPlay('video/mp4; codecs="mp4a.a9"')) {
            return { playable: false, reason: "dts", notice: mkvDtsNotice };
          }
        }
        if (/\\bec-3\\b|\\beac3\\b|\\bddp(?:5\\.?1|7\\.?1|2\\.?0)?\\b|\\bdd\\+\\b|\\bdolby\\s*digital\\s*plus\\b/i.test(rawHint)) {
          if (!canPlay('video/mp4; codecs="ec-3"')) {
            return { playable: false, reason: "ec-3", notice: apkNotice };
          }
        } else if (/\\bac-3\\b|\\bac3\\b|\\bdd5\\.?1\\b|\\bdolby\\s+digital\\b(?!\\s*plus)|\\bdolby\\s+audio\\b/i.test(rawHint)) {
          if (!canPlay('video/mp4; codecs="ac-3"')) {
            return { playable: false, reason: "ac-3", notice: apkNotice };
          }
        }
        if (/\\b(?:hevc|h\\.?265|x265|hev1|hvc1)\\b/i.test(rawHint)) {
          const hevcMime = (lowerMime.includes("hev1") || lowerMime.includes("hvc1"))
            ? rawMime
            : 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"';
          if (!canPlay(hevcMime) && !canPlay('video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"')) {
            return { playable: false, reason: "hevc", notice: apkNotice };
          }
        }
        if (rawMime && lowerMime !== "application/octet-stream" && !canPlay(rawMime)) {
          return { playable: false, reason: "mime", notice: apkNotice };
        }
        return { playable: true };
      }
      window.checkTelePortBrowserCanPlaySourceClient = checkTelePortBrowserCanPlaySourceClient;

      function showTelePortWebCodecNoticeClient(noticeText, mediaTitle) {
        const cleanMsg = String(noticeText || "Dieses Video-/Audio-Format kann im Browser nicht nativ dekodiert werden. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.");
        showHudToast("⚠️ " + cleanMsg);
        if (typeof document === "undefined") return;
        const existing = document.getElementById("tpWebCodecHintOverlay");
        if (existing) {
          if (typeof existing._tpCloseOverlay === "function") existing._tpCloseOverlay();
          else existing.remove();
        }
        const overlay = document.createElement("div");
        overlay.id = "tpWebCodecHintOverlay";
        overlay.className = "tp-overlay-backdrop";
        overlay.style.zIndex = "10060";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        const headingText = "📺 Hinweis für Web-Player" + (mediaTitle ? (" · " + String(mediaTitle)) : "");
        overlay.setAttribute("aria-label", headingText);
        const card = document.createElement("div");
        card.className = "tp-overlay-card is-warn";
        const header = document.createElement("div");
        header.className = "tp-overlay-header";
        const heading = document.createElement("div");
        heading.className = "tp-overlay-title";
        heading.textContent = headingText;
        const headerCloseBtn = document.createElement("button");
        headerCloseBtn.id = "tpWebCodecHintCloseBtn";
        headerCloseBtn.type = "button";
        headerCloseBtn.className = "btn close-slate tp-close-btn";
        tpMountSafeTemplateClient(headerCloseBtn, uiIcoClient("x", "ui-ico tp-close-ico"));
        headerCloseBtn.title = "Schließen (Esc)";
        headerCloseBtn.setAttribute("aria-label", "Hinweis schließen");
        const onEsc = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            closeOverlay();
          }
        };
        const closeOverlay = () => {
          window.removeEventListener("keydown", onEsc);
          const spatialWasIn = Boolean(typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlay.contains(currentSpatialEl));
          overlay.remove();
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
          if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
            if (typeof window.__restoreLastFocus === "function") window.__restoreLastFocus();
          } else if (spatialWasIn) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        };
        overlay._tpCloseOverlay = closeOverlay;
        headerCloseBtn.addEventListener("click", closeOverlay);
        window.addEventListener("keydown", onEsc);
        header.appendChild(heading);
        header.appendChild(headerCloseBtn);

        const body = document.createElement("div");
        body.className = "tp-overlay-desc";
        body.textContent = cleanMsg;
        const btnRow = document.createElement("div");
        btnRow.className = "tp-overlay-actions";
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "btn blue";
        closeBtn.style.cssText = "padding:8px 14px;font-size:12.5px;font-weight:700";
        closeBtn.textContent = "Verstanden";
        closeBtn.addEventListener("click", closeOverlay);
        btnRow.appendChild(closeBtn);
        card.appendChild(header);
        card.appendChild(body);
        card.appendChild(btnRow);
        overlay.appendChild(card);
        overlay.addEventListener("click", (ev) => { if (ev.target === overlay) closeOverlay(); });
        document.body.appendChild(overlay);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") invalidateSpatialVisibleFocusablesCache();
        if (typeof syncTelegramBackButtonClient === "function") syncTelegramBackButtonClient();
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          jumpSpatialFocus(closeBtn, false);
        } else {
          try { closeBtn.focus({ preventScroll: true }); } catch (_e) {}
        }
      }

      async function startTelePortV1DecryptedStreamClient(v1Res, extraMeta = {}) {
        const preferred = v1Res?.selection?.preferred || v1Res?.source || v1Res;
        if (!preferred || !preferred.source_id) return false;
        const metaObj = extraMeta && typeof extraMeta === "object" ? extraMeta : {};
        const v1MidRaw = String(v1Res?.media_id || "");
        const v1MidTc = (v1MidRaw.startsWith("tv_") || v1MidRaw.startsWith("s_")) ? "s" : (v1MidRaw.startsWith("m_") ? "m" : "");
        const rawMetaTc = metaObj.typeCode ? ((metaObj.typeCode === "s" || metaObj.typeCode === "tv") ? "s" : "m") : "";
        const tc = rawMetaTc || v1MidTc || (metaObj.seriesId ? "s" : "") || state.activeDetails?.typeCode || "m";
        const tid = Number(metaObj.tmdbId || v1Res?.tmdb_id || metaObj.seriesId || state.activeDetails?.id || 0);
        const mediaId = String(v1Res?.media_id || ((tc === "s" ? "tv_" : "m_") + tid));
        const seasonNum = Number(metaObj.season ?? v1Res?.season ?? 0);
        const episodeNum = Number(metaObj.episode ?? v1Res?.episode ?? 0);
        const activeDetailNormTc = state.activeDetails
          ? ((state.activeDetails.typeCode === "s" || state.activeDetails.media_type === "tv" || state.activeDetails.type === "s") ? "s" : "m")
          : "";
        const activeMatchesTid = Boolean(state.activeDetails && tid > 0 && Number(state.activeDetails.id || 0) === tid && activeDetailNormTc === tc);
        const titleStr = String(metaObj.title || (activeMatchesTid ? state.activeDetails?.title : "") || "Stream");
        const epTitleStr = String(metaObj.epName || "");
        let selectedSource = preferred;
        let allSources =
          Array.isArray(v1Res?.selection?.ordered) && v1Res.selection.ordered.length > 0
            ? v1Res.selection.ordered.slice()
            : Array.isArray(v1Res?.manifest?.sources) && v1Res.manifest.sources.length > 0
              ? v1Res.manifest.sources.slice()
              : Array.isArray(v1Res?.sources) && v1Res.sources.length > 0
                ? v1Res.sources.slice()
                : [preferred];

        // 1. Resume-Position aus TelePortCatalog laden, falls nicht explizit übergeben
        let forceStartFromBeginning = Boolean(metaObj.startFromBeginning);
        let resumePositionSec = forceStartFromBeginning ? 0 : Number(metaObj.resumePositionSec || 0);
        if (!forceStartFromBeginning && !(resumePositionSec > 2) && window.TelePortCatalog && typeof window.TelePortCatalog.getWatchProgress === "function") {
          try {
            const savedProg = window.TelePortCatalog.getWatchProgress(mediaId, seasonNum, episodeNum);
            const savedPos = Number(savedProg?.state?.position_sec || 0);
            if (savedProg?.state?.completed) {
              forceStartFromBeginning = true;
              resumePositionSec = 0;
            } else if (savedPos > 2) {
              resumePositionSec = savedPos;
            }
          } catch (_progErr) {}
        }

        window.__saveFocusBeforeStreamClient();

        // 2. Browser Vorab-Format-Check & asynchroner SW-Controller-Auto-Ready-Check:
        //    Bevorzuge automatisch verschlüsselte V1-Quellen (aes-256-ctr) vor Altbestand (stream_enc: null)
        //    sowie MP4/H.264/AAC im Browser/PWA; registriere & warte bis 4s auf /sw.js Controller bevor der Dialog erscheint.
        if (!Boolean(window.TelePortNative)) {
          const swReadyOk = typeof ensureTelePortWebPlayReadyClient === "function"
            ? await ensureTelePortWebPlayReadyClient(4000)
            : (typeof ensureTelePortWebPlaySupportedClient === "function" ? Boolean(await ensureTelePortWebPlaySupportedClient()) : true);
          if (!swReadyOk) {
            return true;
          }
          if (!metaObj.preferredSourceId && allSources.length > 1) {
            allSources.sort((a, b) => {
              const aPlay = checkTelePortBrowserCanPlaySourceClient(a).playable ? 1 : 0;
              const bPlay = checkTelePortBrowserCanPlaySourceClient(b).playable ? 1 : 0;
              if (aPlay !== bPlay) return bPlay - aPlay;
              const scoreDiff = scoreTelePortBrowserCodecClient(b) - scoreTelePortBrowserCodecClient(a);
              if (scoreDiff !== 0) return scoreDiff;
              const aEnc = a && (a.stream_enc === "aes-256-ctr" || a.stream_enc === "aes-256-ctr-v2") ? 1 : 0;
              const bEnc = b && (b.stream_enc === "aes-256-ctr" || b.stream_enc === "aes-256-ctr-v2") ? 1 : 0;
              if (aEnc !== bEnc) return bEnc - aEnc;
              return 0;
            });
            selectedSource = allSources[0] || selectedSource;
          }
          let fmtCheck = checkTelePortBrowserCanPlaySourceClient(selectedSource);
          if (!fmtCheck.playable && !metaObj.preferredSourceId && allSources.length > 1) {
            const playableFallback = allSources.find(
              (cand) => cand && cand.source_id && cand.source_id !== selectedSource.source_id && checkTelePortBrowserCanPlaySourceClient(cand).playable
            );
            if (playableFallback) {
              selectedSource = playableFallback;
              fmtCheck = { playable: true };
            }
          }
          if (!fmtCheck.playable) {
            const msg = fmtCheck.notice || "Dieses Video-/Audio-Format (MKV, HEVC/H.265 oder AC3/DTS) wird von diesem Browser nicht nativ unterstützt. Bitte nutze die TelePort Android- oder Fire-TV-App oder wähle eine MP4/H.264/AAC-Quelle.";
            showTelePortWebCodecNoticeClient(msg, titleStr);
            return true;
          }
        }

        const playPayload = {
          media_id: mediaId,
          tmdb_id: tid,
          media_type: tc === "s" ? "tv" : "movie",
          season: seasonNum,
          episode: episodeNum,
          title: titleStr,
          episode_title: epTitleStr,
          poster_url: String(metaObj.posterUrl || (activeMatchesTid ? (state.activeDetails?.poster || state.activeDetails?.poster_path) : "") || ""),
          backdrop_url: String(metaObj.backdropUrl || (activeMatchesTid ? (state.activeDetails?.backdrop || state.activeDetails?.backdrop_path) : "") || ""),
          resume_position_sec: resumePositionSec,
          start_from_beginning: forceStartFromBeginning,
          preferred_source_id: String(metaObj.preferredSourceId || ""),
          source: selectedSource,
          sources: allSources
        };

        // 3. Bedarfsgesteuerter 3-Schritt-Assistent für Telegram Client-API (erst beim echten Stream-Start,
        //    wenn auf dem Server keine API-Daten hinterlegt sind und noch keine lokalen Credentials vorliegen).
        if (typeof getTgApiCredsStatusClient === "function") {
          let tgApiSt = getTgApiCredsStatusClient();
          if (!Boolean(window.TelePortNative) && !tgApiSt.fetched && !tgApiSt.has_custom && typeof refreshServerTgApiConfigStatusClient === "function") {
            try {
              await refreshServerTgApiConfigStatusClient(false);
              tgApiSt = getTgApiCredsStatusClient();
            } catch (_e) {}
          }
          const needsLocalTgApiSetup = Boolean(
            tgApiSt &&
            tgApiSt.source === "none" &&
            !tgApiSt.auth_required
          );
          if (needsLocalTgApiSetup) {
            // Auto-Fallback: Unverschlüsselte Passthrough-Quellen (stream_enc == null) oder verfügbare Bot-Dateien
            // direkt per Telegram-Bot senden und (außerhalb der Mini-App) Telegram automatisch öffnen!
            const isUnencryptedSrc = Boolean(
              selectedSource &&
              selectedSource.stream_enc !== "aes-256-ctr" &&
              selectedSource.stream_enc !== "aes-256-ctr-v2"
            );
            const firstChunk = Array.isArray(selectedSource?.chunks) && selectedSource.chunks.length > 0 ? selectedSource.chunks[0] : null;
            const botChannelId = String(selectedSource?.channel_id || firstChunk?.channel_id || "").trim();
            const botMsgId = Number(selectedSource?.msg_id || selectedSource?.message_id || firstChunk?.bot_api_message_id || firstChunk?.msg_id || 0);
            let botFileRef = isUnencryptedSrc
              ? String(
                  selectedSource?.file_id ||
                  selectedSource?.tg_file_id ||
                  firstChunk?.file_id ||
                  (botChannelId && botMsgId > 0 ? ("tg_export_" + botChannelId + "_" + botMsgId) : "")
                ).trim()
              : "";
            if (!botFileRef && state?.activeDetails) {
              const candFiles = tc === "m"
                ? (Array.isArray(state.activeDetails.files) ? state.activeDetails.files : [])
                : (Array.isArray(state.activeDetails.allStreamFiles)
                    ? state.activeDetails.allStreamFiles.filter(f => f && Number(f.season_number) === Number(seasonNum) && Number(f.episode_number) === Number(episodeNum))
                    : []);
              const botCand = candFiles.find(f => f && typeof isRealBotSendableFileClient === "function" && isRealBotSendableFileClient(f));
              if (botCand) {
                botFileRef = String(botCand.telegram_file_id || botCand.file_id || "").trim();
              }
            }
            if (botFileRef && typeof requestTelegramStream === "function") {
              showHudToast("📨 Kein Telegram API-Key hinterlegt — sende über Telegram-Bot & öffne Chat…");
              await requestTelegramStream(
                botFileRef,
                titleStr,
                String(selectedSource?.resolution || "1080p"),
                {
                  deliveryMode: "bot",
                  typeCode: tc,
                  tmdbId: tid,
                  season: seasonNum,
                  episode: episodeNum,
                  epTitle: epTitleStr
                }
              );
              return true;
            }
            const isOutsideTgApp = !Boolean(tg && (tg.initData || (tg.platform && tg.platform !== "unknown")));
            if (isOutsideTgApp && typeof openInBot === "function" && state && state.botUsername) {
              showHudToast("💬 Kein Telegram API-Key hinterlegt — öffne Titel direkt im Telegram-Bot @" + state.botUsername + "…");
              openInBot(tc + "_" + tid);
              return true;
            }
            showHudToast("🔑 Direkt abspielen erfordert Telegram API-Keys (api_id & api_hash). Nutze den Bot-Versand oder hinterlege jetzt deine API-Keys.");
            if (typeof openTgApiSetupWizardClient === "function") {
              const wizardSaved = await openTgApiSetupWizardClient({
                reason: "stream_start",
                title: titleStr
              });
              if (!wizardSaved) {
                return true;
              }
            } else {
              return true;
            }
          }
        }

        // 4. Android / Fire-TV APK Weiche: Lazy-MTProto-Bundle bleibt komplett deaktiviert!
        // Nur opake Referenzen (media_id/source_id) an die native Bridge übergeben — niemals Klartext-Stream-Keys!
        if (Boolean(window.TelePortNative)) {
          if (typeof window.TelePortNative.playSource === "function") {
            const opaqueNativeRef = {
              media_id: mediaId,
              tmdb_id: tid,
              media_type: tc === "s" ? "tv" : "movie",
              season: seasonNum,
              episode: episodeNum,
              title: titleStr,
              episode_title: epTitleStr,
              resume_position_sec: resumePositionSec,
              start_from_beginning: forceStartFromBeginning,
              preferred_source_id: String(metaObj.preferredSourceId || (selectedSource && selectedSource.source_id) || "")
            };
            window.TelePortNative.playSource(JSON.stringify(opaqueNativeRef));
            return true;
          }
        }

        // 5. Lazy-Loader: Lädt dist/assets/tma-vault.<hash>.js erst beim ersten Web-Stream-Start nach
        if (typeof window.ensureTelePortVaultLoaded === "function") {
          setBusyState(true, "🔐 Initialisiere TelePort Web-Stream...");
          try {
            await window.ensureTelePortVaultLoaded();
          } catch (loadErr) {
            showHudToast("⚠️ " + String(loadErr?.message || "TelePort Web-Stream-Modul konnte nicht geladen werden."));
            return true;
          } finally {
            setBusyState(false);
          }
        }

        if (window.TelePortVault && typeof window.TelePortVault.playWebStream === "function") {
          try {
            if (typeof window.clearTelePortStreamErrorCardClient === "function") {
              window.clearTelePortStreamErrorCardClient();
            }
            const playRes = await window.TelePortVault.playWebStream(playPayload);
            if (playRes && playRes.ok === false && playRes.error && !String(playRes.error).includes("ersetzt")) {
              if (typeof window.renderTelePortStreamErrorCardClient === "function") {
                window.renderTelePortStreamErrorCardClient(playRes, {
                  title: titleStr,
                  typeCode: tc,
                  tmdbId: tid,
                  season: seasonNum,
                  episode: episodeNum,
                  sources: allSources,
                  failedSourceId: selectedSource?.source_id || "",
                  onRetry: function() {
                    startTelePortV1DecryptedStreamClient(v1Res, extraMeta);
                  },
                  onSelectAlternative: allSources.length > 1
                    ? function(altSrc) {
                        startTelePortV1DecryptedStreamClient(
                          { ...v1Res, selection: { ...(v1Res?.selection || {}), preferred: altSrc, ordered: allSources } },
                          { ...extraMeta, preferredSourceId: altSrc.source_id }
                        );
                      }
                    : null
                });
              }
              const formattedPlayResErr = typeof window.formatTelePortWorkerErrorClient === "function"
                ? window.formatTelePortWorkerErrorClient(playRes, String(playRes.error))
                : String(playRes.error);
              showHudToast("⚠️ " + formattedPlayResErr);
            }
          } catch (playErr) {
            const errMsg = typeof window.formatTelePortWorkerErrorClient === "function"
              ? window.formatTelePortWorkerErrorClient(playErr, String(playErr?.message || playErr || "Web-Stream konnte nicht gestartet werden."))
              : String(playErr?.message || playErr || "Web-Stream konnte nicht gestartet werden.");
            if (!/abgebrochen/i.test(errMsg)) {
              if (typeof window.renderTelePortStreamErrorCardClient === "function") {
                window.renderTelePortStreamErrorCardClient(playErr, {
                  title: titleStr,
                  typeCode: tc,
                  tmdbId: tid,
                  season: seasonNum,
                  episode: episodeNum,
                  sources: allSources,
                  failedSourceId: selectedSource?.source_id || "",
                  onRetry: function() {
                    startTelePortV1DecryptedStreamClient(v1Res, extraMeta);
                  },
                  onSelectAlternative: allSources.length > 1
                    ? function(altSrc) {
                        startTelePortV1DecryptedStreamClient(
                          { ...v1Res, selection: { ...(v1Res?.selection || {}), preferred: altSrc, ordered: allSources } },
                          { ...extraMeta, preferredSourceId: altSrc.source_id }
                        );
                      }
                    : null
                });
              }
              showHudToast("⚠️ " + errMsg);
            }
          } finally {
            setBusyState(false);
          }
          return true;
        }
        return false;
      }
      window.startTelePortV1DecryptedStreamClient = startTelePortV1DecryptedStreamClient;

      async function resolveTelePortV1PlaySourcesClient(typeCode, tmdbId, season, episode, prefs = {}) {
        if (!window.TelePortCatalog || typeof window.TelePortCatalog.fetchMediaSourcesOnPlay !== "function") {
          return null;
        }
        const cleanTid = String(tmdbId || "").trim();
        if (!cleanTid) return null;
        const tc = (typeCode === "s" || typeCode === "tv") ? "s" : "m";
        let mediaId = (tc === "s" ? "tv_" : "m_") + cleanTid;
        if (typeof window.lookupTelePortV1CatalogEntryClient === "function") {
          const hit = window.lookupTelePortV1CatalogEntryClient(tc, cleanTid);
          if (hit && hit.mediaId) mediaId = String(hit.mediaId);
        } else if (typeof window.TelePortCatalog.getCatalogItem === "function") {
          const ent = window.TelePortCatalog.getCatalogItem(mediaId) || (tc === "s" ? window.TelePortCatalog.getCatalogItem("s_" + cleanTid) : null);
          if (ent && ent.media_id) mediaId = String(ent.media_id);
        }
        return window.TelePortCatalog.fetchMediaSourcesOnPlay(
          mediaId,
          Number(season || 0),
          Number(episode || 0),
          prefs || {}
        );
      }
      window.resolveTelePortV1PlaySourcesClient = resolveTelePortV1PlaySourcesClient;

      function markStreamRowAsSentDomClient(triggerBtnEl, fileId, rowKey) {
        try {
          const rows = new Set();
          if (triggerBtnEl && triggerBtnEl.closest) {
            const closestRow = triggerBtnEl.closest(".ep-row");
            if (closestRow) rows.add(closestRow);
          }
          if (rowKey && typeof CSS !== "undefined" && typeof CSS.escape === "function") {
            document.querySelectorAll('.ep-row[data-stream-row-key="' + CSS.escape(rowKey) + '"]').forEach((r) => rows.add(r));
          }
          if (fileId && typeof CSS !== "undefined" && typeof CSS.escape === "function") {
            document.querySelectorAll('[data-fid="' + CSS.escape(fileId) + '"]').forEach((b) => {
              const r = b.closest ? b.closest(".ep-row") : null;
              if (r) rows.add(r);
            });
          }
          rows.forEach((row) => {
            if (!row || !row.isConnected) return;
            row.classList.add("is-bot-sent");
            if (row.querySelector('[data-tp-sent-badge="1"]')) return;
            const badgeEl = tpElClient("span", {
              "class": "tp-bot-sent-badge",
              "data-tp-sent-badge": "1",
              text: "✓ Gesendet"
            });
            const metaLine = row.querySelector(".stream-flat-meta-line");
            if (metaLine) {
              const sep = tpElClient("span", { "class": "stream-flat-sep", "aria-hidden": "true", text: "·" });
              metaLine.appendChild(sep);
              metaLine.appendChild(badgeEl);
            } else {
              const rowTop = row.querySelector(".ep-row-top");
              if (rowTop) rowTop.appendChild(badgeEl);
            }
          });
        } catch (_e) {}
      }

      async function requestTelegramStream(fileId, cleanTitle, quality, extraMeta = null) {
        const metaObj = extraMeta && typeof extraMeta === "object" ? extraMeta : {};
        const triggerBtnEl = metaObj.triggerBtnEl && typeof metaObj.triggerBtnEl === "object" ? metaObj.triggerBtnEl : null;
        const deliveryMode = String(metaObj.deliveryMode || "").trim().toLowerCase();
        const forceBotDelivery = deliveryMode === "bot";
        const forceDirectPlay = deliveryMode === "direct";
        const isSubtitleOnly = Boolean(metaObj.subtitleOnly);
        const isArchiveDownload = Boolean(
          metaObj.isArchive ||
          /^(?:RAR|ZIP|7Z|ISO|TAR|GZ)$/i.test(String(quality || "").trim()) ||
          /(?:archiv-download|rar-archiv)/i.test(String(metaObj.tags || "")) ||
          /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$/i.test(String(cleanTitle || ""))
        );
        const resolvedSeason = (metaObj.season !== undefined && metaObj.season !== null && metaObj.season !== "")
          ? Number(metaObj.season)
          : ((metaObj.seasonNumber !== undefined && metaObj.seasonNumber !== null && metaObj.seasonNumber !== "")
              ? Number(metaObj.seasonNumber)
              : undefined);
        const resolvedEpisode = (metaObj.episode !== undefined && metaObj.episode !== null && metaObj.episode !== "")
          ? Number(metaObj.episode)
          : ((metaObj.episodeNumber !== undefined && metaObj.episodeNumber !== null && metaObj.episodeNumber !== "")
              ? Number(metaObj.episodeNumber)
              : undefined);

        // Anti-Scraping Play-Hook: Bei TelePort V1 E2E-Play, bekanntem lokalem V1-Katalogeintrag oder explizitem Direct-Play
        // wird GET /api/media/:media_id/sources?season=S&episode=E STRIKT erst hier abgerufen
        // (automatische Bevorzugung von stream_enc === "aes-256-ctr" mit Fallback auf null).
        // Bei explizitem Bot-Versand (deliveryMode === "bot") wird diese Weiche bewusst übersprungen!
        const isExplicitTpV1 = Boolean(!isArchiveDownload && !forceBotDelivery && (forceDirectPlay || metaObj.useTelePortV1Sources || String(fileId || "").startsWith("tpv1:")));
        const tpV1FidMatch = String(fileId || "").match(/^tpv1:(m|tv|s)_(\\d+)$/i);
        const fidTc = tpV1FidMatch ? (tpV1FidMatch[1].toLowerCase() === "m" ? "m" : "s") : "";
        const fidTid = tpV1FidMatch ? Number(tpV1FidMatch[2]) : 0;
        const rawMetaTc = metaObj.typeCode ? ((metaObj.typeCode === "s" || metaObj.typeCode === "tv") ? "s" : "m") : "";
        const resolvedTc = rawMetaTc || fidTc || (metaObj.seriesId ? "s" : "") || state.activeDetails?.typeCode || "m";
        const resolvedTid = Number(metaObj.tmdbId || fidTid || metaObj.seriesId || state.activeDetails?.id || 0) || "";
        const hasLocalV1Entry = Boolean(
          !isSubtitleOnly &&
          !isArchiveDownload &&
          resolvedTid &&
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.getLocalCatalogEntryByTmdb === "function" &&
          window.TelePortCatalog.getLocalCatalogEntryByTmdb(resolvedTid, resolvedTc === "s" ? "tv" : "movie")
        );
        const hasLocalAppKeyNow = typeof hasLocalLiveAppKeyClient === "function"
          ? hasLocalLiveAppKeyClient()
          : Boolean(window.TelePortNative);
        const isBotSendableFid = Boolean(fileId && !String(fileId).startsWith("tpv1:"));
        if (!isSubtitleOnly && !isArchiveDownload && !forceBotDelivery && (isExplicitTpV1 || (hasLocalAppKeyNow && (Boolean(window.TelePortNative) || hasLocalV1Entry)))) {
          const tpV1LockKey = "tpv1::" + resolvedTc + "_" + String(resolvedTid || "") + "::" + Number(resolvedSeason || 0) + "_" + Number(resolvedEpisode || 0) + "::" + String(metaObj.preferredSourceId || quality || "");
          if (inFlightTelegramStreamKeys.has(tpV1LockKey)) {
            showHudToast("⏳ Stream wird bereits geladen...");
            return;
          }
          inFlightTelegramStreamKeys.add(tpV1LockKey);
          if (triggerBtnEl && typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(triggerBtnEl, true, "Starte…");
          }
          try {
            setBusyState(true, "🔐 Entschlüssle Stream-Quellen...");
            let v1Res = null;
            try {
              v1Res = await resolveTelePortV1PlaySourcesClient(resolvedTc, resolvedTid, resolvedSeason || 0, resolvedEpisode || 0, {
                preferredResolution: quality || "",
                preferredSourceId: metaObj.preferredSourceId || "",
                preferredLanguage: metaObj.preferredLanguage || ""
              }).catch(function(err) {
                return { ok: false, error: String(err?.message || err || "") };
              });
            } finally {
              setBusyState(false);
            }
            if (v1Res && v1Res.storageChannelsEmpty && typeof window.renderTelePortStreamErrorCardClient === "function") {
              window.renderTelePortStreamErrorCardClient(
                { error: "STORAGE_CHANNELS_EMPTY" },
                {
                  title: cleanTitle,
                  typeCode: resolvedTc,
                  tmdbId: Number(resolvedTid || 0),
                  season: Number(resolvedSeason || 0),
                  episode: Number(resolvedEpisode || 0),
                  onRetry: function() { requestTelegramStream(fileId, cleanTitle, quality, extraMeta); }
                }
              );
              return;
            }
            if (v1Res && v1Res.ok && v1Res.selection && v1Res.selection.preferred) {
              window.__lastResolvedTelePortV1Source = v1Res.selection.preferred;
              if (typeof window.onTelePortV1SourceSelected === "function") {
                window.onTelePortV1SourceSelected(v1Res);
                return;
              }
              const handled = await startTelePortV1DecryptedStreamClient(v1Res, {
                ...metaObj,
                season: resolvedSeason !== undefined ? resolvedSeason : metaObj.season,
                episode: resolvedEpisode !== undefined ? resolvedEpisode : metaObj.episode,
                typeCode: resolvedTc,
                tmdbId: Number(resolvedTid || 0),
                title: cleanTitle
              });
              if (handled) return;
            }
            const v1ErrStr = String((v1Res && (v1Res.error || v1Res.code || v1Res.message)) || "");
            const isMissingAppKeyErr = /Live-App-Key|MISSING_APP_KEY|LIVE_APP_KEY|KEYRING/i.test(v1ErrStr);
            if (!forceDirectPlay && isBotSendableFid && isMissingAppKeyErr) {
              // Fallback: Bot-sendbare Datei vorhanden -> statt harter Keyring-Fehlermeldung nahtlos an Bot-Delivery übergeben.
            } else if (isExplicitTpV1 || forceDirectPlay) {
              if (typeof window.renderTelePortStreamErrorCardClient === "function") {
                window.renderTelePortStreamErrorCardClient(v1Res || { error: "NO_SOURCES_FOUND" }, {
                  title: cleanTitle,
                  typeCode: resolvedTc,
                  tmdbId: Number(resolvedTid || 0),
                  season: Number(resolvedSeason || 0),
                  episode: Number(resolvedEpisode || 0),
                  onRetry: function() { requestTelegramStream(fileId, cleanTitle, quality, extraMeta); }
                });
              }
              const v1ErrMsg = (v1Res && v1Res.error)
                ? (typeof window.formatTelePortWorkerErrorClient === "function"
                    ? window.formatTelePortWorkerErrorClient(v1Res, String(v1Res.error))
                    : String(v1Res.error))
                : "TelePort-Stream-Quelle konnte nicht geladen werden (Katalog-Schlüssel fehlt oder Server nicht erreichbar).";
              showHudToast("⚠️ " + v1ErrMsg);
              return;
            }
          } finally {
            setBusyState(false);
            inFlightTelegramStreamKeys.delete(tpV1LockKey);
            if (triggerBtnEl && typeof tpSetButtonBusyClient === "function") {
              tpSetButtonBusyClient(triggerBtnEl, false);
            }
          }
        }

        if (!fileId || String(fileId).startsWith("tpv1:")) {
          showHudToast("ℹ️ Diese Quelle ist nur für direktes Abspielen (mit lokalem Katalog-Schlüssel & Telegram API-Keys) hinterlegt.");
          return;
        }
        const v1StreamHit = Boolean(
          isExplicitTpV1 ||
          hasLocalV1Entry ||
          isTelePortV1TitleObjClient(state.activeDetails, resolvedTc, resolvedTid)
        );
        const canBotStreamNow = typeof canCurrentUserRequestBotStreamClient === "function"
          ? canCurrentUserRequestBotStreamClient()
          : isCurrentUserVip();
        if (!canBotStreamNow && !v1StreamHit) {
          showHudToast("🔒 Bitte melde dich an oder löse einen Einladungs-/Gast-Pass ein, um Dateien über Telegram anzufordern.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Telegram-Bot-Versand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        const activeCooldownSec = typeof getBotDeliveryCooldownRemainingSecClient === "function"
          ? getBotDeliveryCooldownRemainingSecClient()
          : 0;
        if (activeCooldownSec > 0) {
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient();
          }
          showHudToast("⏳ Anti-Spam-Schutz aktiv — bitte noch " + activeCooldownSec + " s warten.");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const sendLockKey = String(fileId || "") + "::" + (isSubtitleOnly ? "sub" : "vid");
        if (inFlightTelegramStreamKeys.has(sendLockKey)) {
          showHudToast("⏳ Datei wird bereits an Telegram gesendet...");
          return;
        }
        inFlightTelegramStreamKeys.add(sendLockKey);
        if (triggerBtnEl && typeof tpSetButtonBusyClient === "function") {
          tpSetButtonBusyClient(triggerBtnEl, true, "Wird gesendet…");
        }
        if (!isSubtitleOnly && metaObj.seriesId && resolvedSeason !== undefined && resolvedEpisode) {
          setSeriesProgress(metaObj.seriesId, resolvedSeason, resolvedEpisode, metaObj.epName || "");
          if (window.TelePortCatalog && typeof window.TelePortCatalog.onEpisodeSwitch === "function") {
            let epMediaId = "tv_" + String(metaObj.seriesId);
            if (typeof window.lookupTelePortV1CatalogEntryClient === "function") {
              const epHit = window.lookupTelePortV1CatalogEntryClient("s", metaObj.seriesId);
              if (epHit && epHit.mediaId) epMediaId = String(epHit.mediaId);
            } else if (typeof window.TelePortCatalog.getCatalogItem === "function") {
              const epEnt = window.TelePortCatalog.getCatalogItem(epMediaId) || window.TelePortCatalog.getCatalogItem("s_" + String(metaObj.seriesId));
              if (epEnt && epEnt.media_id) epMediaId = String(epEnt.media_id);
            }
            const epSeason = Number(resolvedSeason || 0);
            const epNumber = Number(resolvedEpisode || 0);
            const existingEpProg =
              typeof window.TelePortCatalog.getWatchProgress === "function"
                ? window.TelePortCatalog.getWatchProgress(epMediaId, epSeason, epNumber)
                : null;
            window.TelePortCatalog.onEpisodeSwitch({
              media_id: epMediaId,
              media_type: "tv",
              tmdb_id: Number(metaObj.seriesId || 0),
              season: epSeason,
              episode: epNumber,
              position_sec: Number(existingEpProg?.state?.position_sec || 0),
              duration_sec: Number(existingEpProg?.state?.duration_sec || 0),
              completed: Boolean(existingEpProg?.state?.completed),
              title: String(state.activeDetails?.title || cleanTitle || ""),
              episode_title: String(metaObj.epName || "")
            }).catch(function() {});
          }
        }
        const sizeSuffix = metaObj.fileSize ? (" • " + metaObj.fileSize) : "";
        const destLabel = prefs.targetMode === "group"
          ? ("Gruppe " + prefs.targetGroupChatId)
          : prefs.targetMode === "custom_bot"
            ? ("eigenen Bot" + (prefs.customBotUsername ? " @" + prefs.customBotUsername : ""))
            : "deinen Telegram-Chat";
        setBusyState(true, (isSubtitleOnly ? "💬 Sende Untertitel für " : "📥 Sende ") + cleanTitle + (isSubtitleOnly ? "" : (" (" + quality + sizeSuffix + ")")) + " an " + destLabel + "...");
        const activeSeriesTitleMatches = Boolean(
          state.activeDetails &&
          state.activeDetails.typeCode === "s" &&
          (!metaObj.seriesId || Number(state.activeDetails.id) === Number(metaObj.seriesId))
        );
        const resolvedRowKey = String(
          metaObj.rowKey ||
          (metaObj.seriesId && resolvedSeason !== undefined && resolvedEpisode
            ? ("s_" + Number(metaObj.seriesId) + "_" + Number(resolvedSeason) + "_" + Number(resolvedEpisode))
            : "")
        );
        try {
          const r = await apiFetchJson(API_BASE + "/stream", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatId,
              fileId,
              title: cleanTitle,
              quality,
              fileSize: metaObj.fileSize || "",
              tags: metaObj.tags || "",
              subtitleOnly: isSubtitleOnly,
              targetMode: prefs.targetMode || "dm",
              targetGroupChatId: prefs.targetGroupChatId || "",
              targetTopicId: prefs.targetTopicId || "",
              topicRoutingMode: prefs.topicRoutingMode || "off",
              seriesTitle: activeSeriesTitleMatches ? String(state.activeDetails?.title || "").trim() : "",
              sourceBridgeChatId: prefs.sourceBridgeChatId || "",
              customBotToken: prefs.customBotToken || "",
              customBotUsername: prefs.customBotUsername || "",
              typeCode: resolvedTc,
              tmdbId: resolvedTid || null,
              posterUrl: metaObj.posterUrl || state.activeDetails?.poster || state.activeDetails?.poster_path || "",
              backdropUrl: metaObj.backdropUrl || state.activeDetails?.backdrop || state.activeDetails?.backdrop_path || "",
              season: resolvedSeason !== undefined ? resolvedSeason : null,
              episode: resolvedEpisode || null
            })
          });
          if (r && r.antiSpam) {
            clientAntiSpamSnapshot = r.antiSpam;
            renderAntiSpamLiveHudBannerClient(r.antiSpam);
            renderAntiSpamCockpitDomClient(r.antiSpam);
            if (typeof syncBotDeliveryCooldownFromAntiSpamClient === "function") {
              syncBotDeliveryCooldownFromAntiSpamClient(r.antiSpam, prefs.targetMode || "dm");
            }
            const needsAntiSpamServerPoll = Boolean(
              r.queued ||
              Number(r.antiSpam.queueCount || 0) > 0 ||
              r.antiSpam.gauges?.floodWait429?.active
            );
            if (needsAntiSpamServerPoll) {
              scheduleAntiSpamPollClient(1000);
            }
          }
          if (r && r.ok) {
            // Telegram Bot-Limit Schutzboden (1 Msg/s DM, ~18 Msg/Min Gruppe) auch ohne r.antiSpam einhalten
            if (!r.queued && typeof activateBotDeliveryCooldownClient === "function") {
              const pacingFloorMs = prefs.targetMode === "group" ? 1800 : 1200;
              activateBotDeliveryCooldownClient(pacingFloorMs, "antispam");
            }
            const topicNote = formatResolvedTopicToastSuffixClient(r);
            const sentMetaPayload = {
              fileId,
              rowKey: resolvedRowKey,
              title: cleanTitle,
              quality: isSubtitleOnly ? "Untertitel" : (quality || "1080p"),
              destLabel,
              typeCode: resolvedTc,
              tmdbId: Number(resolvedTid || 0) || 0,
              seriesId: Number(metaObj.seriesId || 0) || 0,
              season: resolvedSeason !== undefined ? resolvedSeason : null,
              episode: resolvedEpisode || null,
              epName: metaObj.epName || ""
            };
            if (!isSubtitleOnly) {
              markStreamRowAsSentDomClient(triggerBtnEl, fileId, resolvedRowKey);
            }
            if (r.queued && r.job) {
              const waitMsVal = Number(r.job.waitMs) || 1150;
              const etaSec = Math.max(1, Math.ceil(waitMsVal / 1000));
              if (typeof activateBotDeliveryCooldownClient === "function") {
                activateBotDeliveryCooldownClient(waitMsVal, "antispam");
              }
              handleAfterTelegramSendClient(
                r,
                "⏳ Anti-Spam Schutz: „" + cleanTitle + "“ auf Warteschleifen-Pos. #" + (r.job.position || 1) + " (Zustellung in ~" + etaSec + "s)" + topicNote,
                { skipAutoAction: true, sentMeta: sentMetaPayload }
              );
            } else if (isSubtitleOnly) {
              handleAfterTelegramSendClient(
                r,
                "💬 " + Number(r.subtitlesSentCount || 1) + " Untertitel-Datei(en) für „" + cleanTitle + "“ an " + destLabel + " gesendet" + topicNote + "!",
                { sentMeta: sentMetaPayload }
              );
            } else {
              const copyNote = r.copiedFromSourceGroup ? " (Auto-Copy)" : "";
              const coverNote = r.coverEmbedded ? " + 🖼️ Cover" : "";
              const subNote = Number(r.subtitlesSentCount || 0) > 0 ? (" + 💬 " + r.subtitlesSentCount + " UT") : "";
              handleAfterTelegramSendClient(
                r,
                "✅ „" + cleanTitle + "“ (" + quality + sizeSuffix + ") an " + destLabel + " gesendet" + copyNote + coverNote + subNote + topicNote + "!",
                { sentMeta: sentMetaPayload }
              );
            }
            if (
              !isSubtitleOnly &&
              metaObj.seriesId &&
              resolvedSeason !== undefined &&
              state.activeDetails &&
              state.activeDetails.typeCode === "s" &&
              String(state.activeDetails.id) === String(metaObj.seriesId) &&
              document.getElementById("seasonBox")
            ) {
              loadSeason(metaObj.seriesId, resolvedSeason, false, false);
            }
          } else {
            const respRetryMs = Number(r?.retryAfterMs || 0) || (Number(r?.retryAfterSec || r?.retry_after || 0) * 1000);
            if (Number(r?._httpStatus) === 429 || respRetryMs > 0) {
              if (typeof activateBotDeliveryCooldownClient === "function") {
                activateBotDeliveryCooldownClient(respRetryMs || 4000, Number(r?._httpStatus) === 429 ? "429" : "antispam");
              }
            }
            const formattedSendErr = typeof window.formatTelePortWorkerErrorClient === "function"
              ? window.formatTelePortWorkerErrorClient(r, r?.error || "Datei konnte nicht gesendet werden.")
              : (r?.error || "Datei konnte nicht gesendet werden.");
            showHudToast("⚠️ " + formattedSendErr);
          }
        } catch (err) {
          const st = Number(err?.httpStatus || 0);
          const waitMs = Number(err?.retryAfterMs || 0);
          const waitSec = waitMs ? Math.max(1, Math.ceil(waitMs / 1000)) : 0;
          if (st === 429 || waitMs > 0 || err?.isRateLimitOrHtml) {
            if (typeof activateBotDeliveryCooldownClient === "function") {
              activateBotDeliveryCooldownClient(waitMs || 4000, st === 429 ? "429" : "antispam");
            }
          }
          const knownErrCode = typeof window.extractKnownWorkerErrorCodeClient === "function"
            ? window.extractKnownWorkerErrorCodeClient(err)
            : "";
          if (knownErrCode) {
            showHudToast("⚠️ " + window.formatTelePortWorkerErrorClient(err));
          } else if (st === 429 || st === 503 || err?.isRateLimitOrHtml) {
            showHudToast("⏳ Server kurzzeitig überlastet" + (waitSec ? (" – bitte in ~" + waitSec + "s erneut versuchen.") : " – bitte kurz warten und erneut versuchen."));
          } else {
            showHudToast("⚠️ Versand fehlgeschlagen: " + String(err?.message || "Verbindungsfehler zum Server."));
          }
        } finally {
          inFlightTelegramStreamKeys.delete(sendLockKey);
          setBusyState(false);
          if (triggerBtnEl && typeof tpSetButtonBusyClient === "function") {
            tpSetButtonBusyClient(triggerBtnEl, false);
          }
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient(true);
          }
        }
      }

      function normalizeClientPartLabel(rawPart, rawFilename = "") {
        const pStr = String(rawPart || "").trim();
        if (!pStr && !rawFilename) return "";
        if (/^(?:RAR|ZIP|7Z|ISO|TAR|GZ)/i.test(pStr)) return pStr.toUpperCase();
        const m = pStr.match(/^(?:SPLIT|PART|TEIL|CD|DISC|DISK|DVD)[\\s._-]*0*([1-9]\\d?)$/i);
        if (m) return "CD " + parseInt(m[1], 10);
        if (!pStr && rawFilename) {
          const fnStr = String(rawFilename).trim();
          const fnArchPart = fnStr.match(/\\.part0*([1-9]\\d?)\\.rar$/i);
          if (fnArchPart) return "RAR-PART" + parseInt(fnArchPart[1], 10);
          const fn7zSplit = fnStr.match(/\\.(7z|zip|rar)\\.0*([1-9]\\d{0,2})$/i);
          if (fn7zSplit) return fn7zSplit[1].toUpperCase() + "-PART" + parseInt(fn7zSplit[2], 10);
          const fnR00 = fnStr.match(/\\.r0*(\\d{1,2})$/i);
          if (fnR00) return "RAR-PART" + (parseInt(fnR00[1], 10) + 2);
          const fnZ01 = fnStr.match(/\\.z0*([1-9]\\d?)$/i);
          if (fnZ01) return "ZIP-PART" + parseInt(fnZ01[1], 10);
          const fnSplit = fnStr.match(/-00([1-9])(?:\\.(?:mp4|mkv|avi|m4v|mk3d|flv|ts|mov|wmv))+$/i);
          if (fnSplit) return "CD " + parseInt(fnSplit[1], 10);
        }
        return pStr;
      }

      function extractClientPartNumber(partStr) {
        if (!partStr) return 0;
        const m = String(partStr).match(/(\\d+)/);
        return m ? parseInt(m[1], 10) : 0;
      }

      function cleanUserVisibleStreamTagsClient(rawTags = "") {
        if (!rawTags) return "";
        return String(rawTags)
          .split(/\\s*[·•|]\\s*/)
          .map(t => t.trim())
          .filter(t => t && !/^(?:SPLIT|PART|TEIL|CD|DISC|DISK|DVD)[\\s._-]*0*\\d+$/i.test(t) && !/^Originalfassung$/i.test(t))
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(" · ");
      }

      function buildArchiveDownloadsSectionHtml(d, isAdminUser) {
        const rawList = Array.isArray(d?.downloads) ? d.downloads.filter(dl => dl && (dl.telegram_file_id || dl.file_id)) : [];
        const deduped = rawList.filter((dl, idx, arr) => {
          const fid = String(dl.telegram_file_id || dl.file_id || "");
          return fid && arr.findIndex(x => String(x.telegram_file_id || x.file_id || "") === fid) === idx;
        });
        if (deduped.length === 0) {
          window._activeModalArchiveDownloads = [];
          return "";
        }
        const rawDownloads = deduped.slice().sort((a, b) => {
          const sDiff = Number(a.season_number || 0) - Number(b.season_number || 0);
          if (sDiff !== 0) return sDiff;
          const eDiff = Number(a.episode_number || 0) - Number(b.episode_number || 0);
          if (eDiff !== 0) return eDiff;
          const pA = Number(a.part_number || extractClientPartNumber(normalizeClientPartLabel(a.part, a.file_name || a.raw_filename || "")) || 1);
          const pB = Number(b.part_number || extractClientPartNumber(normalizeClientPartLabel(b.part, b.file_name || b.raw_filename || "")) || 1);
          return pA - pB;
        });
        window._activeModalArchiveDownloads = rawDownloads;
        const totalBytes = rawDownloads.reduce((acc, dl) => acc + (Number(dl.file_size) || 0), 0);
        const totalSizeStr = formatFileSizeClient(totalBytes);
        const batchBtnHtml = rawDownloads.length >= 2
          ? ('<button type="button" class="btn-action-glass ui-inline" data-bot-send-btn="1" data-delivery-mode="bot" style="padding:4px 10px;font-size:11.5px;border-color:rgba(245,158,11,0.45);color:var(--text)" onclick="sendAllArchiveDownloadsToTelegram()" title="Alle ' + rawDownloads.length + ' Archiv-Teile geordnet nacheinander an dein gewähltes Ziel senden">' +
              uiIcoClient("box", "ui-ico-xs") + '<span>Alle ' + rawDownloads.length + ' Archiv-Teile senden</span>' +
            '</button>')
          : '';
        const archiveDeliveryBtnHtml = isTelePortV1TitleObjClient(d)
          ? ('<button type="button" class="ep-ghost-btn" onclick="toggleModalDeliveryConfigBoxClient(true)" title="Telegram-Versandziel für RAR-/Archiv-Downloads wählen">' + uiIcoClient("send", "ui-ico-xs") + '<span>Versandziel</span></button>')
          : '';
        return '<div style="margin-top:10px;font-variant-numeric:tabular-nums">' +
          '<div class="season-toolbar-row" style="margin-bottom:4px">' +
            '<div class="ui-inline" style="font-size:12px;font-weight:700;color:var(--muted)">' + uiIcoClient("box", "ui-ico-xs") + '<span>Archive &amp; Zusatz-Dateien (' + rawDownloads.length + (totalSizeStr ? ' · ' + esc(totalSizeStr) : '') + ')</span></div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + archiveDeliveryBtnHtml + batchBtnHtml + '</div>' +
          '</div>' +
          '<div class="stream-flat-list">' +
            rawDownloads.map((dl, idx) => {
              const fid = dl.telegram_file_id || dl.file_id || "";
              const sizeLabel = formatFileSizeClient(dl.file_size);
              const fnLabel = dl.file_name || dl.raw_filename || "Archiv-Download";
              const codecLabel = dl.codec || (/\\.(?:zip|z\\d{2}|zip\\.\\d{3})$/i.test(fnLabel) ? "ZIP" : /\\.7z(?:\\.\\d{3})?$/i.test(fnLabel) ? "7Z" : /\\.iso$/i.test(fnLabel) ? "ISO" : /\\.(?:tar|gz)$/i.test(fnLabel) ? "TAR" : "RAR");
              const partLabel = normalizeClientPartLabel(dl.part, fnLabel);
              const partNum = Number(dl.part_number || extractClientPartNumber(partLabel) || 0);
              const hasSeEp = Number.isFinite(Number(dl.season_number)) && Number.isFinite(Number(dl.episode_number)) && Number(dl.episode_number) > 0;
              const seEpCode = hasSeEp ? ('S' + String(dl.season_number).padStart(2, '0') + 'E' + String(dl.episode_number).padStart(2, '0')) : '';
              const btnCaption = (rawDownloads.length > 1 && partNum > 0)
                ? ('▶ Teil ' + partNum)
                : (rawDownloads.length > 1 ? ('▶ Teil ' + (idx + 1)) : '▶ Archiv');
              const streamTitle = (d?.title || 'Download') + (seEpCode ? (' ' + seEpCode) : '') + (partLabel ? (' (' + partLabel + ')') : '');
              const isArchSent = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(fid, "");
              const metaItems = [
                '<span class="stream-flat-lead">' + esc(codecLabel) + '</span>',
                seEpCode ? ('<span>' + esc(seEpCode) + '</span>') : '',
                partLabel ? ('<span>' + esc(partLabel) + '</span>') : '',
                sizeLabel ? ('<span>' + esc(sizeLabel) + '</span>') : '',
                isArchSent ? '<span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>' : ''
              ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');
              return '<div class="ep-row stream-flat-row' + (isArchSent ? ' is-bot-sent' : '') + '">' +
                '<div class="ep-row-top">' +
                  '<div class="stream-row-main-col">' +
                    '<div class="stream-flat-meta-line">' + metaItems + '</div>' +
                    '<div class="stream-raw-filename" title="' + esc(fnLabel) + '">' + esc(fnLabel) + '</div>' +
                  '</div>' +
                  '<div class="stream-row-actions">' +
                    '<button type="button" class="btn-stream-clean prerelease ui-inline" data-archive="1" data-bot-send-btn="1" data-delivery-mode="bot" data-type="' + (d?.typeCode === "s" || (Array.isArray(d?.seasons) && d.seasons.length > 0) ? "s" : "m") + '" data-tmdb-id="' + Number(d?.id || 0) + '"' + (hasSeEp ? (' data-sid="' + Number(d?.id || 0) + '" data-sn="' + Number(dl.season_number) + '" data-en="' + Number(dl.episode_number) + '"') : '') + ' data-fid="' + esc(fid) + '" data-title="' + esc(streamTitle) + '" data-qual="' + esc(codecLabel) + '" data-size="' + esc(sizeLabel) + '" data-tags="Archiv-Download" onclick="requestTelegramStreamFromBtn(this)">' + esc(btnCaption) + '</button>' +
                  '</div>' +
                '</div>' +
              '</div>';
            }).join("") +
          '</div>' +
        '</div>';
      }

      let telegramBatchSendInFlight = false;

      async function sendStreamBatchClient(itemsPayload, prefs, batchLabel = "Batch-Versand") {
        if (!Array.isArray(itemsPayload) || itemsPayload.length === 0) {
          return { ok: false, sentCount: 0, queuedCount: 0, failedCount: 0, batchApiCalls: 0, lastSentRes: null, deliveredIndices: [] };
        }
        if (telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Batch-Versand läuft bereits...");
          return { ok: false, alreadyInFlight: true, error: "Batch-Versand läuft bereits.", sentCount: 0, queuedCount: 0, failedCount: 0, batchApiCalls: 0, lastSentRes: null, deliveredIndices: [] };
        }
        telegramBatchSendInFlight = true;
        let sentCount = 0;
        let queuedCount = 0;
        let failedCount = 0;
        let batchApiCalls = 0;
        let lastSentRes = null;
        let methodUsed = "";
        const deliveredIndices = [];
        try {
          const CHUNK_SIZE = 100;
          for (let offset = 0; offset < itemsPayload.length; offset += CHUNK_SIZE) {
            const chunk = itemsPayload.slice(offset, offset + CHUNK_SIZE);
            const totalChunks = Math.ceil(itemsPayload.length / CHUNK_SIZE);
            const chunkNum = Math.floor(offset / CHUNK_SIZE) + 1;
            setBusyState(true, "⚡ Batch-Versand (" + chunk.length + " Dateien" + (totalChunks > 1 ? (" · Paket " + chunkNum + "/" + totalChunks) : "") + "): " + batchLabel + "...");
            const r = await apiFetchJson(API_BASE + "/stream-batch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chatId,
                batchLabel,
                items: chunk,
                typeCode: state.activeDetails?.typeCode || chunk[0]?.typeCode || "",
                tmdbId: state.activeDetails?.id || chunk[0]?.tmdbId || null,
                seriesTitle: (state.activeDetails?.typeCode === "s" || chunk[0]?.typeCode === "s") ? String(state.activeDetails?.title || "").trim() : "",
                targetMode: prefs.targetMode || "dm",
                targetGroupChatId: prefs.targetGroupChatId || "",
                targetTopicId: prefs.targetTopicId || "",
                topicRoutingMode: prefs.topicRoutingMode || "off",
                sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                customBotToken: prefs.customBotToken || "",
                customBotUsername: prefs.customBotUsername || ""
              })
            });
            if (r && r.antiSpam) {
              clientAntiSpamSnapshot = r.antiSpam;
              renderAntiSpamLiveHudBannerClient(r.antiSpam);
              if (typeof syncBotDeliveryCooldownFromAntiSpamClient === "function") {
                syncBotDeliveryCooldownFromAntiSpamClient(r.antiSpam, prefs.targetMode || "dm");
              }
            }
            if (r && r.ok) {
              sentCount += Number(r.sentCount || 0);
              queuedCount += Number(r.queuedCount || 0);
              failedCount += Number(r.failedCount || 0);
              batchApiCalls += Number(r.batchApiCalls || 0);
              if (r.method) methodUsed = String(r.method);
              if (!lastSentRes || r.openMessageUrl) lastSentRes = r;
              if (Array.isArray(r.deliveredIndices)) {
                for (const localIdx of r.deliveredIndices) {
                  deliveredIndices.push(offset + Number(localIdx));
                }
              }
            } else {
              const respRetryMs = Number(r?.retryAfterMs || 0) || (Number(r?.retryAfterSec || r?.retry_after || 0) * 1000);
              if (Number(r?._httpStatus) === 429 || respRetryMs > 0) {
                if (typeof activateBotDeliveryCooldownClient === "function") {
                  activateBotDeliveryCooldownClient(respRetryMs || 4000, Number(r?._httpStatus) === 429 ? "429" : "antispam");
                }
              }
              return { ok: false, fallbackNeeded: Boolean(r && r._httpStatus === 404), httpStatus: Number(r?._httpStatus || 0), error: r?.error || "Batch-Versand fehlgeschlagen", sentCount, queuedCount, failedCount, batchApiCalls, lastSentRes, deliveredIndices, methodUsed };
            }
          }
          return { ok: sentCount + queuedCount > 0, sentCount, queuedCount, failedCount, batchApiCalls, lastSentRes, deliveredIndices, methodUsed };
        } catch (err) {
          const st = Number(err?.httpStatus || 0);
          const waitMs = Number(err?.retryAfterMs || 0);
          const waitSec = waitMs ? Math.max(1, Math.ceil(waitMs / 1000)) : 0;
          if (st === 429 || waitMs > 0 || err?.isRateLimitOrHtml) {
            if (typeof activateBotDeliveryCooldownClient === "function") {
              activateBotDeliveryCooldownClient(waitMs || 4000, st === 429 ? "429" : "antispam");
            }
          }
          const errText = (st === 429 || st === 503 || err?.isRateLimitOrHtml)
            ? ("Server kurzzeitig überlastet" + (waitSec ? (" – bitte in ~" + waitSec + "s erneut versuchen.") : " – bitte kurz warten."))
            : String(err?.message || "Verbindungsfehler beim Batch-Versand.");
          return {
            ok: false,
            fallbackNeeded: false,
            httpStatus: st,
            retryAfterMs: Number(err?.retryAfterMs || 0),
            error: errText,
            sentCount,
            queuedCount,
            failedCount,
            batchApiCalls,
            lastSentRes,
            deliveredIndices,
            methodUsed
          };
        } finally {
          telegramBatchSendInFlight = false;
        }
      }

      let bulkTelegramDeliveryInFlight = false;

      async function sendAllArchiveDownloadsToTelegram() {
        const v1ArchiveHit = isTelePortV1TitleObjClient(state.activeDetails);
        const canArchiveSend = typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip();
        if (!canArchiveSend && !v1ArchiveHit) {
          showHudToast("🔒 Bitte melde dich an oder löse einen Einladungs-/Gast-Pass ein.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Archiv-Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const d = state.activeDetails || {};
        const rawList = (Array.isArray(window._activeModalArchiveDownloads) && window._activeModalArchiveDownloads.length > 0)
          ? window._activeModalArchiveDownloads
          : (Array.isArray(d.downloads) ? d.downloads : []);
        const targetList = rawList.filter(dl => dl && (dl.telegram_file_id || dl.file_id));
        if (targetList.length === 0) {
          showHudToast("⚠️ Keine Archiv-Downloads zum Senden gefunden.");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        bulkTelegramDeliveryInFlight = true;
        try {
          const isSeriesModal = d.typeCode === "s" || (Array.isArray(d.seasons) && d.seasons.length > 0);
          const batchItems = targetList.map((dl, i) => {
            const fid = dl.telegram_file_id || dl.file_id || "";
            const fnLabel = dl.file_name || dl.raw_filename || "Archiv-Download";
            const codecLabel = dl.codec || (/\\.(?:zip|z\\d{2}|zip\\.\\d{3})$/i.test(fnLabel) ? "ZIP" : /\\.7z(?:\\.\\d{3})?$/i.test(fnLabel) ? "7Z" : "RAR");
            const partLabel = normalizeClientPartLabel(dl.part, fnLabel) || ("Teil " + (i + 1));
            const hasSeEp = Number.isFinite(Number(dl.season_number)) && Number.isFinite(Number(dl.episode_number)) && Number(dl.episode_number) > 0;
            const seEpCode = hasSeEp ? (' S' + String(dl.season_number).padStart(2, '0') + 'E' + String(dl.episode_number).padStart(2, '0')) : '';
            return {
              fileId: fid,
              title: (d.title || "Archiv") + seEpCode + " (" + partLabel + ")",
              quality: codecLabel,
              fileSize: formatFileSizeClient(dl.file_size),
              tags: "📦 Archiv-Download",
              typeCode: isSeriesModal ? "s" : "m",
              tmdbId: d.id || null,
              posterUrl: d.poster || d.poster_path || "",
              backdropUrl: d.backdrop || d.backdrop_path || "",
              season: (dl.season_number !== undefined && dl.season_number !== null && dl.season_number !== "") ? Number(dl.season_number) : null,
              episode: (dl.episode_number !== undefined && dl.episode_number !== null && Number(dl.episode_number) > 0) ? Number(dl.episode_number) : null
            };
          });
          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchItems.length < 2;
          if (batchItems.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(batchItems, prefs, (d.title || "Archiv") + " (" + batchItems.length + " Teile)");
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) deliveredIndexSet.add(Number(idx));
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Archiv-Teile konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchItems.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const item = batchItems[i];
                setBusyState(true, "📦 Sende Archiv " + (i + 1) + "/" + batchItems.length + ": " + item.title + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...item,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          const archiveNeedsPoll = Boolean(
            queuedCount > 0 ||
            (clientAntiSpamSnapshot && (Number(clientAntiSpamSnapshot.queueCount || 0) > 0 || clientAntiSpamSnapshot.gauges?.floodWait429?.active))
          );
          if (archiveNeedsPoll) {
            scheduleAntiSpamPollClient(950);
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const msg = queuedCount > 0
              ? ("⏳ " + sentCount + " sofort gesendet, " + queuedCount + " Archiv-Teil(e) in Warteschleife!" + batchBadge)
              : ("✅ Alle " + sentCount + "/" + targetList.length + " Archiv-Teile gesendet!" + batchBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Archiv-Teile konnten nicht gesendet werden.");
          }
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
        }
      }

      function buildMovieStreamsReleaseSectionHtml(d, isAdminUser, canReportMedia) {
        const allRawFiles = Array.isArray(d.files) ? d.files.filter(f => f && f.telegram_file_id) : [];
        const isClientArchRow = (f) => Boolean(f.is_download_only || f.isArchive || f.type === "archive" || /\\.(?:rar|zip|7z|iso|tar|gz|r\\d{2}|z\\d{2})$|\\.(?:7z|zip|rar)\\.\\d{3}$/i.test(String(f.raw_filename || f.file_name || "")));
        const rawFiles = allRawFiles.filter(f => !isClientArchRow(f));
        const inlineArchiveFiles = allRawFiles.filter(f => isClientArchRow(f));
        const combinedDownloads = [
          ...(Array.isArray(d.downloads) ? d.downloads : []),
          ...inlineArchiveFiles
        ].filter((dl, idx, arr) => {
          const fid = String(dl?.telegram_file_id || dl?.file_id || "");
          if (!fid) return false;
          return arr.findIndex(x => String(x?.telegram_file_id || x?.file_id || "") === fid) === idx;
        });

        const normalizedFiles = rawFiles.map(f => {
          const isRarFile = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(String(f.part || "")) || /\\.rar$/i.test(String(f.raw_filename || ""));
          const normPart = normalizeClientPartLabel(f.part, f.raw_filename || "");
          const partNum = extractClientPartNumber(normPart);
          const cleanTags = isRarFile ? "RAR-Archiv" : cleanUserVisibleStreamTagsClient(f.tags || f.versionLabel || f.version_label || "");
          return {
            ...f,
            _isRar: isRarFile,
            _normPart: normPart,
            _partNum: partNum,
            _cleanTags: cleanTags
          };
        });

        // Gruppiere mehrteilige Dateien desselben Releases (Qualität + Codec) in eine gemeinsame Release-Box
        const releaseBuckets = new Map();
        const orderedBlocks = [];

        for (const f of normalizedFiles) {
          if (f._normPart && f._partNum > 0) {
            const gKey = (f._isRar ? "RAR" : String(f.quality || "1080p").toUpperCase()) + "|" + String(f.codec || "x264").toUpperCase();
            if (!releaseBuckets.has(gKey)) {
              const bucket = { type: "multipart", key: gKey, files: [] };
              releaseBuckets.set(gKey, bucket);
              orderedBlocks.push(bucket);
            }
            releaseBuckets.get(gKey).files.push(f);
          } else {
            orderedBlocks.push({ type: "single", file: f });
          }
        }

        // Falls ein "multipart"-Bucket nur 1 einzige Datei hat, als normale Einzel-Zeile behandeln
        const finalBlocks = [];
        for (const blk of orderedBlocks) {
          if (blk.type === "multipart") {
            blk.files.sort((a, b) => (a._partNum - b._partNum) || String(a._normPart).localeCompare(String(b._normPart), "de", { numeric: true }));
            if (blk.files.length === 1) {
              finalBlocks.push({ type: "single", file: blk.files[0] });
            } else {
              finalBlocks.push(blk);
            }
          } else {
            finalBlocks.push(blk);
          }
        }

        const totalReleaseCount = finalBlocks.length;
        const archiveSectionHtml = combinedDownloads.length > 0
          ? buildArchiveDownloadsSectionHtml({ ...d, downloads: combinedDownloads }, isAdminUser)
          : "";

        if (totalReleaseCount === 0) {
          return '<div>' +
            archiveSectionHtml +
          '</div>';
        }

        const isV1MovieTitle = isTelePortV1TitleObjClient(d, "m", d?.id);
        const isSingleCleanRelease = totalReleaseCount === 1 && finalBlocks[0].type === "single" && combinedDownloads.length === 0;
        const v1QualityLoaderBtnHtml = isV1MovieTitle
          ? ('<button type="button" id="tpV1MovieLoadQualitiesBtn" class="ep-ghost-btn" aria-expanded="false" onclick="loadTelePortV1MovieQualitiesClient(' + Number(d.id || 0) + ',this)" title="Alle verfügbaren Auflösungen &amp; Verschlüsselungen (E2E vs. Passthrough) direkt abrufen">' + uiIcoClient("sliders", "ui-ico-xs") + '<span>Qualitäten laden / wechseln</span></button>')
          : '';
        const headerBarHtml = (isSingleCleanRelease && !isV1MovieTitle)
          ? ''
          : ('<div class="season-toolbar-row" style="margin-bottom:4px">' +
               '<div class="ui-inline" style="font-size:12px;font-weight:700;color:var(--muted)">' + uiIcoClient("film", "ui-ico-xs") + '<span>' + (isV1MovieTitle ? 'TelePort V1 Direkt-Stream' : (totalReleaseCount + ' ' + (totalReleaseCount === 1 ? 'Release' : 'Releases') + (rawFiles.length > totalReleaseCount ? (' · ' + rawFiles.length + ' Dateien') : ''))) + '</span></div>' +
               v1QualityLoaderBtnHtml +
             '</div>');

        return '<div>' +
          headerBarHtml +
          '<div class="stream-flat-list' + (isSingleCleanRelease ? ' is-single' : '') + '">' +
            finalBlocks.map((blk, blkIdx) => {
              const rowKey = "m_" + Number(d.id || 0) + "_" + blkIdx;
              const isDrawerOpen = typeof expandedStreamRowKey !== "undefined" && expandedStreamRowKey === rowKey;
              if (blk.type === "multipart") {
                const parts = blk.files;
                const first = parts[0];
                const isRar = first._isRar;
                const qual = isRar ? "RAR" : (first.quality || "1080p");
                const codec = first.codec || "x264";
                const tagsLabel = first._cleanTags || "";
                const totalBytes = parts.reduce((acc, item) => acc + (Number(item.file_size) || 0), 0);
                const totalSizeStr = formatFileSizeClient(totalBytes);
                const partWord = isRar ? "RAR-Teile" : "CDs";
                const rawFn = String(first.raw_filename || "").trim();
                const metaParts = [
                  '<span class="stream-flat-lead">' + esc(qual) + '</span>',
                  codec ? ('<span>' + esc(codec) + '</span>') : '',
                  '<span>' + parts.length + ' ' + partWord + '</span>',
                  totalSizeStr ? ('<span>' + esc(totalSizeStr) + '</span>') : '',
                  tagsLabel ? ('<span>' + esc(tagsLabel) + '</span>') : ''
                ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

                const anyPartSent = typeof isBotDeliverySentInSessionClient === "function" && parts.some(p => isBotDeliverySentInSessionClient(p.telegram_file_id, ""));
                const metaPartsWithSent = anyPartSent
                  ? (metaParts + '<span class="stream-flat-sep" aria-hidden="true">·</span><span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>')
                  : metaParts;

                return '<div class="ep-row stream-flat-row' + (isDrawerOpen ? ' is-drawer-open' : '') + (anyPartSent ? ' is-bot-sent' : '') + '" data-stream-row-key="' + esc(rowKey) + '">' +
                  '<div class="ep-row-top">' +
                    '<div class="stream-row-main-col">' +
                      '<div class="stream-flat-meta-line">' + metaPartsWithSent + '</div>' +
                      (rawFn ? ('<div class="stream-raw-filename" title="' + esc(rawFn) + '">' + esc(rawFn) + '</div>') : '') +
                    '</div>' +
                    '<div class="stream-row-actions">' +
                      '<button type="button" class="btn-stream-clean ui-inline' + (isRar ? ' prerelease' : ' is-bot-send') + '" data-bot-send-btn="1" data-delivery-mode="bot" onclick="sendAllMoviePartsToTelegram(\\'' + escJs(blk.key) + '\\')" title="Alle ' + parts.length + ' ' + partWord + ' geordnet von 1 bis ' + parts.length + ' senden">▶ Alle ' + parts.length + '</button>' +
                      '<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(rowKey) + '\\',this)" title="Einzelteile &amp; Datei-Optionen anzeigen" aria-label="Einzelteile und Datei-Optionen anzeigen" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">⋯ ' + parts.length + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="stream-row-drawer">' +
                    (rawFn ? ('<div class="stream-raw-filename-full">' + esc(rawFn) + '</div>') : '') +
                    '<div class="release-cd-grid">' +
                      parts.map(p => {
                        const pSize = formatFileSizeClient(p.file_size);
                        const pLabel = p._normPart || ("CD " + p._partNum);
                        const pSubs = Array.isArray(p.subtitles) ? p.subtitles : [];
                        const pRawFn = String(p.raw_filename || "").trim();
                        const pSent = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(p.telegram_file_id, "");
                        return '<div class="cd-part-chip-wrap">' +
                          '<button type="button" class="btn-cd-part' + (pSent ? ' is-bot-sent' : '') + '" ' + (isRar ? 'data-archive="1" ' : '') + 'data-bot-send-btn="1" data-delivery-mode="bot" data-fid="' + esc(p.telegram_file_id) + '" data-title="' + esc(d.title + ' (' + pLabel + ')') + '" data-qual="' + esc(p.quality || '1080p') + '" data-size="' + esc(pSize) + '" data-tags="' + esc(tagsLabel) + '" onclick="requestTelegramStreamFromBtn(this)" title="' + esc(d.title + ' – ' + pLabel + (pSize ? ' (' + pSize + ')' : '') + (pRawFn ? (' · ' + pRawFn) : '')) + '">' +
                            '<span>' + (pSent ? '✓ ' : '▶ ') + esc(pLabel) + '</span>' +
                            (pSize ? '<span class="cd-size-sub">· ' + esc(pSize) + '</span>' : '') +
                            (pSubs.length > 0 ? '<span class="cd-size-sub">+UT</span>' : '') +
                          '</button>' +
                          (isAdminUser ? '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-epname="' + esc(pLabel) + '" data-fid="' + esc(p.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" data-qual="' + esc(p.quality || '1080p') + '" data-raw="' + esc(pRawFn) + '" data-msg="' + esc(p.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="' + esc(pLabel) + ' bearbeiten" aria-label="' + esc(pLabel) + ' bearbeiten">' + uiIcoClient("edit", "ui-ico-xs") + '</button>' : '') +
                        '</div>';
                      }).join("") +
                    '</div>' +
                    (canReportMedia ? (
                      '<div class="stream-drawer-actions-row">' +
                        '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(first.telegram_file_id) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" onclick="openMediaReportFromBtn(this)" title="Fehler zu diesem Release melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Problem melden</span></button>' +
                      '</div>'
                    ) : '') +
                  '</div>' +
                '</div>';
              }

              const f = blk.file;
              const sizeLabel = formatFileSizeClient(f.file_size);
              const isRarFile = f._isRar;
              const tagsLabel = f._cleanTags;
              const isPrereleaseTag = tagsLabel.includes("Vorabversion") || /\\b(?:HDTS|TeleSync|HDCAM|MicDub|LineDub|Screener|DVDScr)\\b/i.test(tagsLabel);
              const partLabel = f._normPart;
              const subsList = Array.isArray(f.subtitles) ? f.subtitles : [];
              const rawFn = String(f.raw_filename || "").trim();
              const fidStr = String(f.telegram_file_id || f.file_id || "");
              const canBotSend = Boolean(isRarFile || (typeof isRealBotSendableFileClient === "function" ? isRealBotSendableFileClient(f) : (fidStr && !fidStr.startsWith("tpv1:") && !f._isTelePortV1Synthetic)));
              const canDirectPlay = Boolean(!isRarFile && isTelePortV1StreamFileClient(f, d));
              const hasDirectKeys = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
              const isRowSent = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(fidStr, rowKey);
              const commonBtnData = ' data-fid="' + esc(fidStr) + '" data-title="' + esc(d.title + (partLabel ? ' (' + partLabel + ')' : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" data-size="' + esc(sizeLabel) + '" data-tags="' + esc(tagsLabel) + '" data-has-ut="' + (subsList.length > 0 ? '1' : '0') + '"';
              const botDeliveryTitle = isRarFile
                ? "RAR-Archiv an Telegram senden"
                : (getActiveDeliveryButtonLabelClient() + (subsList.length > 0 ? " + UT" : ""));
              const directPlayTitle = hasDirectKeys
                ? ("Direkt im integrierten TelePort-Player abspielen" + (subsList.length > 0 ? " + UT" : ""))
                : "Direkt abspielen erfordert Telegram API-Keys (api_id & api_hash) — zum Einrichten antippen";
              const botSendBtnHtml = canBotSend
                ? ('<button type="button" class="btn-stream-clean ui-inline ' + (isRarFile || isPrereleaseTag ? 'prerelease' : 'is-bot-send') + '" ' + (isRarFile ? 'data-archive="1" ' : 'data-dynamic-delivery-btn="1" data-compact-play="1" ') + 'data-bot-send-btn="1" data-delivery-mode="bot"' + commonBtnData + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(botDeliveryTitle) + '">' + (isRarFile ? '▶ RAR' : '▶ Senden') + '</button>')
                : '';
              const directPlayBtnHtml = canDirectPlay
                ? ('<button type="button" class="btn-stream-clean ui-inline is-direct-play' + (!hasDirectKeys ? ' is-direct-needs-key' : '') + '" data-tpv1-direct-play="1" data-delivery-mode="direct"' + commonBtnData + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(directPlayTitle) + '">' + (canBotSend ? '▶ Direkt' : '▶ Direkt abspielen') + '</button>')
                : '';
              const metaItems = [
                '<span class="stream-flat-lead">' + esc(isRarFile ? 'RAR' : (f.quality || '1080p')) + '</span>',
                f.codec ? ('<span>' + esc(f.codec) + (partLabel ? (' · ' + esc(partLabel)) : '') + '</span>') : '',
                sizeLabel ? ('<span>' + esc(sizeLabel) + '</span>') : '',
                tagsLabel ? ('<span>' + esc(tagsLabel) + '</span>') : '',
                subsList.length > 0 ? ('<span>+' + subsList.length + ' UT</span>') : '',
                isRowSent ? '<span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>' : ''
              ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

              const hasSecondaryTools = Boolean(rawFn || subsList.length > 0 || isAdminUser || canReportMedia);
              return '<div class="ep-row stream-flat-row' + (isDrawerOpen ? ' is-drawer-open' : '') + (isRowSent ? ' is-bot-sent' : '') + '" data-stream-row-key="' + esc(rowKey) + '">' +
                '<div class="ep-row-top">' +
                  '<div class="stream-row-main-col">' +
                    '<div class="stream-flat-meta-line">' + metaItems + '</div>' +
                    (rawFn ? ('<div class="stream-raw-filename" title="' + esc(rawFn) + '">' + esc(rawFn) + '</div>') : '') +
                  '</div>' +
                  '<div class="stream-row-actions">' +
                    botSendBtnHtml +
                    directPlayBtnHtml +
                    (hasSecondaryTools ? ('<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(rowKey) + '\\',this)" title="Datei-Details &amp; weitere Aktionen" aria-label="Datei-Details und weitere Aktionen" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">⋯</button>') : '') +
                  '</div>' +
                '</div>' +
                (hasSecondaryTools ? (
                  '<div class="stream-row-drawer">' +
                    (rawFn ? ('<div class="stream-raw-filename-full">' + esc(rawFn) + '</div>') : '') +
                    '<div class="stream-drawer-actions-row">' +
                      (subsList.length > 0 ? '<button type="button" class="ep-ghost-btn" data-fid="' + esc(fidStr) + '" data-title="' + esc(d.title) + '" onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur die verknüpfte(n) Untertitel-Datei(en) einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Nur Untertitel (' + subsList.length + ')</span></button>' : '') +
                      (isAdminUser ? '<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(fidStr) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" data-qual="' + esc(f.quality || '1080p') + '" data-raw="' + esc(rawFn) + '" data-msg="' + esc(f.message_link || '') + '" onclick="openEpisodeCorrectionFromBtn(this)" title="Datei-Version ändern oder neu zuordnen">' + uiIcoClient("edit", "ui-ico-xs") + '<span>Datei zuordnen</span></button>' : '') +
                      (canReportMedia ? '<button type="button" class="ep-ghost-btn" data-type="m" data-tmdb-id="' + Number(d.id) + '" data-fid="' + esc(fidStr) + '" data-ver="' + esc(tagsLabel || 'Originalfassung') + '" onclick="openMediaReportFromBtn(this)" title="Fehler zu dieser Datei melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Problem melden</span></button>' : '') +
                    '</div>' +
                  '</div>'
                ) : '') +
              '</div>';
            }).join("") +
          '</div>' +
          '<div id="tpV1StreamErrorMount" style="margin-top:8px"></div>' +
          (isV1MovieTitle ? '<div id="tpV1MovieQualitiesMount" style="margin-top:8px"></div>' : '') +
          archiveSectionHtml +
        '</div>';
      }

      let _tpStreamErrorFloodInterval = null;
      function stopTelePortStreamErrorCountdownClient() {
        if (_tpStreamErrorFloodInterval) {
          clearInterval(_tpStreamErrorFloodInterval);
          _tpStreamErrorFloodInterval = null;
        }
      }
      window.stopTelePortStreamErrorCountdownClient = stopTelePortStreamErrorCountdownClient;

      function clearTelePortStreamErrorCardClient() {
        stopTelePortStreamErrorCountdownClient();
        const mounts = [
          document.getElementById("tpV1StreamErrorMount"),
          document.getElementById("tpV1EpisodeStreamErrorMount"),
          document.getElementById("tpV1FallbackStreamErrorMount")
        ];
        for (let i = 0; i < mounts.length; i++) {
          if (mounts[i]) tpClearElClient(mounts[i]);
        }
      }
      window.clearTelePortStreamErrorCardClient = clearTelePortStreamErrorCardClient;

      function resolveSafeTelePortBotStartInfoClient(errObj) {
        const rawBot = String(
          (errObj && (errObj.bot_username || errObj.botUsername)) ||
          (window.TelePortKeyring && typeof window.TelePortKeyring.getMeta === "function" && window.TelePortKeyring.getMeta()?.active_bot_username) ||
          (typeof __TMA_BOOT !== "undefined" && __TMA_BOOT && (__TMA_BOOT.botUsername || __TMA_BOOT.activeBotUsername)) ||
          ""
        ).trim().replace(/^@+/, "");
        const cleanBot = /^[A-Za-z0-9_]{3,64}$/.test(rawBot) ? rawBot : "";
        return {
          botUsername: cleanBot,
          startUrl: cleanBot ? ("https://t.me/" + cleanBot + "?start=play") : ""
        };
      }

      function renderTelePortStreamErrorCardClient(errOrResp, ctx = {}) {
        if (typeof setBusyState === "function") {
          try { setBusyState(false); } catch (_be) {}
        }
        stopTelePortStreamErrorCountdownClient();

        const rawCodeCandidates = [
          errOrResp && errOrResp.errorCode,
          errOrResp && errOrResp.code,
          errOrResp && errOrResp.error,
          errOrResp && errOrResp.errorMessage,
          errOrResp && errOrResp.message,
          typeof errOrResp === "string" ? errOrResp : ""
        ];
        const joinedUpper = rawCodeCandidates.map((x) => String(x || "")).join(" ").toUpperCase();
        const httpSt = Number((errOrResp && (errOrResp.httpStatus || errOrResp._httpStatus || errOrResp.status)) || 0);
        const isStorageEmpty = joinedUpper.includes("STORAGE_CHANNELS_EMPTY") || joinedUpper.includes("NO_ACTIVE_STORAGE_CHANNELS");
        const isBotNotStarted = joinedUpper.includes("BOT_CHAT_NOT_STARTED");
        const isFloodWait = httpSt === 429 || joinedUpper.includes("RATE_LIMITED") || joinedUpper.includes("FLOOD_WAIT") || joinedUpper.includes("TOO_MANY_REQUESTS");
        const isMissingAdmin = joinedUpper.includes("BOT_MISSING_CHANNEL_ADMIN");
        const isMsgNotFound = joinedUpper.includes("MESSAGE_NOT_FOUND") || joinedUpper.includes("CHUNK_SOURCE_MISSING") || httpSt === 410;
        const isMissingLiveAppKey = joinedUpper.includes("LIVE-APP-KEY") || joinedUpper.includes("LIVE_APP_KEY") || joinedUpper.includes("MISSING_APP_KEY") || (joinedUpper.includes("KEYRING") && joinedUpper.includes("FEHLT"));

        let mount = document.getElementById("tpV1StreamErrorMount") || document.getElementById("tpV1EpisodeStreamErrorMount");
        if (!mount) {
          const seasonBox = document.getElementById("seasonBox");
          if (seasonBox) {
            mount = document.createElement("div");
            mount.id = "tpV1EpisodeStreamErrorMount";
            mount.style.marginTop = "8px";
            seasonBox.insertBefore(mount, seasonBox.firstChild);
          } else {
            const detailBody = document.querySelector("#detailModal .modal-body, #detailStageContent, .detail-body");
            if (detailBody) {
              mount = document.getElementById("tpV1FallbackStreamErrorMount");
              if (!mount) {
                mount = document.createElement("div");
                mount.id = "tpV1FallbackStreamErrorMount";
                mount.style.marginTop = "8px";
                detailBody.insertBefore(mount, detailBody.firstChild);
              }
            }
          }
        }
        if (!mount) return;
        tpClearElClient(mount);

        const card = document.createElement("div");
        card.id = "tpV1StreamErrorCard";
        card.className = "tp-v1-inline-card";
        card.setAttribute("role", "alert");
        card.style.cssText = "padding:12px 14px;border-radius:12px;border:1px solid rgba(248,113,113,0.45);background:rgba(239,68,68,0.11);display:flex;flex-direction:column;gap:8px";

        const headRow = document.createElement("div");
        headRow.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px";

        const titleEl = document.createElement("div");
        titleEl.style.cssText = "font-size:13px;font-weight:800;color:var(--text,#f8fafc)";

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "ep-ghost-btn";
        closeBtn.style.cssText = "min-height:44px;min-width:44px;justify-content:center";
        closeBtn.setAttribute("aria-label", "Fehlermeldung schließen");
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", clearTelePortStreamErrorCardClient);

        const descEl = document.createElement("div");
        descEl.style.cssText = "font-size:12.5px;line-height:1.48;color:var(--muted,#cbd5e1)";

        const actionsRow = document.createElement("div");
        actionsRow.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center";

        const addAltAndReportBtns = () => {
          const allSrcs = Array.isArray(ctx.sources) ? ctx.sources : [];
          const nextAlt = allSrcs.find((s) => s && s.source_id && s.source_id !== ctx.failedSourceId);
          if (nextAlt && typeof ctx.onSelectAlternative === "function") {
            const altBtn = document.createElement("button");
            altBtn.type = "button";
            altBtn.className = "btn blue";
            altBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            altBtn.textContent = "Alternative Quelle wählen";
            altBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              ctx.onSelectAlternative(nextAlt);
            });
            actionsRow.appendChild(altBtn);
          } else if (ctx.typeCode === "m" && Number(ctx.tmdbId || 0) > 0 && typeof loadTelePortV1MovieQualitiesClient === "function") {
            const altBtn = document.createElement("button");
            altBtn.type = "button";
            altBtn.className = "btn blue";
            altBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            altBtn.textContent = "Alternative Quelle wählen";
            altBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              loadTelePortV1MovieQualitiesClient(Number(ctx.tmdbId), null);
            });
            actionsRow.appendChild(altBtn);
          }
          if (typeof openMediaReportModal === "function") {
            const repBtn = document.createElement("button");
            repBtn.type = "button";
            repBtn.className = "btn amber";
            repBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            repBtn.textContent = "Problem melden";
            repBtn.addEventListener("click", function() {
              openMediaReportModal({
                typeCode: ctx.typeCode || (state.activeDetails?.typeCode || "m"),
                tmdbId: Number(ctx.tmdbId || state.activeDetails?.id || 0),
                title: String(ctx.title || state.activeDetails?.title || "Stream"),
                season: Number(ctx.season || 0) > 0 ? Number(ctx.season) : null,
                episode: Number(ctx.episode || 0) > 0 ? Number(ctx.episode) : null,
                versionLabel: isMissingAdmin ? "BOT_MISSING_CHANNEL_ADMIN" : "MESSAGE_NOT_FOUND"
              });
            });
            actionsRow.appendChild(repBtn);
          }
        };

        if (isStorageEmpty) {
          titleEl.textContent = "⚠️ Keine aktiven Speicherkanäle konfiguriert";
          descEl.textContent = "In der Datenbank (storage_channels) ist aktuell kein aktiver Speicherkanal hinterlegt. Bitte im Setup Studio mindestens einen Speicherkanal aktivieren und danach erneut prüfen.";
          if (typeof ctx.onRetry === "function") {
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "btn blue";
            retryBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            retryBtn.textContent = "Erneut prüfen";
            retryBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              ctx.onRetry();
            });
            actionsRow.appendChild(retryBtn);
          }
        } else if (isBotNotStarted) {
          const botInfo = resolveSafeTelePortBotStartInfoClient(errOrResp);
          titleEl.textContent = "🤖 Bot-Chat noch nicht gestartet (403)";
          descEl.textContent = botInfo.botUsername
            ? ("Öffne einmalig @" + botInfo.botUsername + " in Telegram und tippe auf „Starten“, damit Streams an deinen Chat zugestellt werden können.")
            : "Öffne einmalig deinen TelePort-Bot in Telegram und tippe auf „Starten“, damit Streams zugestellt werden können.";
          if (botInfo.startUrl) {
            const startLink = document.createElement("a");
            startLink.href = botInfo.startUrl;
            startLink.target = "_blank";
            startLink.rel = "noopener noreferrer";
            startLink.className = "btn green";
            startLink.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800;display:inline-flex;align-items:center;text-decoration:none";
            startLink.textContent = "Bot starten (@" + botInfo.botUsername + ")";
            startLink.addEventListener("click", function(ev) {
              if (window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.openTelegramLink === "function") {
                ev.preventDefault();
                window.Telegram.WebApp.openTelegramLink(botInfo.startUrl);
              }
            });
            actionsRow.appendChild(startLink);
          }
          if (typeof ctx.onRetry === "function") {
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "btn blue";
            retryBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            retryBtn.textContent = "Jetzt erneut starten";
            retryBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              ctx.onRetry();
            });
            actionsRow.appendChild(retryBtn);
          }
        } else if (isFloodWait) {
          const rawSec =
            Number((errOrResp && (errOrResp.retry_after_sec || errOrResp.retryAfterSec)) || 0) ||
            (Number((errOrResp && (errOrResp.retry_after_ms || errOrResp.retryAfterMs)) || 0) > 0
              ? Math.ceil(Number(errOrResp.retry_after_ms || errOrResp.retryAfterMs) / 1000)
              : 15);
          let remSec = Math.max(1, Math.min(300, Math.ceil(rawSec)));
          titleEl.textContent = "⏳ Telegram FloodWait (429)";
          descEl.textContent = "Zu viele Stream-Anfragen in kurzer Zeit. Bitte warte " + remSec + " s, danach kannst du die Wiedergabe direkt neu starten.";
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "btn amber";
          retryBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800;font-variant-numeric:tabular-nums";
          retryBtn.disabled = true;
          retryBtn.textContent = "Warte " + remSec + " s…";
          const hasRetryCb = typeof ctx.onRetry === "function";
          if (hasRetryCb) {
            retryBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              ctx.onRetry();
            });
          } else {
            retryBtn.addEventListener("click", clearTelePortStreamErrorCardClient);
          }
          actionsRow.appendChild(retryBtn);
          _tpStreamErrorFloodInterval = setInterval(function() {
            remSec -= 1;
            if (!card.isConnected || remSec <= 0) {
              stopTelePortStreamErrorCountdownClient();
              if (card.isConnected) {
                descEl.textContent = "Wartezeit abgelaufen — du kannst den Stream jetzt erneut starten.";
                retryBtn.disabled = false;
                retryBtn.className = hasRetryCb ? "btn green" : "btn blue";
                retryBtn.textContent = hasRetryCb ? "▶ Erneut versuchen" : "Verstanden";
              }
              return;
            }
            descEl.textContent = "Zu viele Stream-Anfragen in kurzer Zeit. Bitte warte " + remSec + " s, danach kannst du die Wiedergabe direkt neu starten.";
            retryBtn.textContent = "Warte " + remSec + " s…";
          }, 1000);
        } else if (isMissingAdmin) {
          titleEl.textContent = "🔒 Liefer-Bot fehlen Admin-Rechte im Speicherkanal";
          descEl.textContent = "Der Liefer-Bot darf die Datei aus dem Speicherkanal nicht abrufen (BOT_MISSING_CHANNEL_ADMIN). Bitte Bot als Admin im Speicherkanal prüfen oder eine andere Quelle nutzen.";
          addAltAndReportBtns();
        } else if (isMsgNotFound) {
          titleEl.textContent = "⚠️ Stream-Datei nicht gefunden (MESSAGE_NOT_FOUND)";
          descEl.textContent = "Die verknüpfte Nachricht existiert im Speicherkanal oder Bot-Chat nicht mehr. Wähle eine alternative Quelle oder melde das Problem.";
          addAltAndReportBtns();
        } else if (isMissingLiveAppKey) {
          titleEl.textContent = "🔑 Lokaler Katalog-Schlüssel (Live-App-Key) fehlt";
          descEl.textContent = "Für verschlüsselte Direkt-Streams fehlt der lokale Live-App-Key im Keyring dieses Geräts. Synchronisiere deinen Schlüssel mit einem Klick oder öffne den Keyring zum Einfügen deines Einladungs-/Gast-Codes.";
          const syncKeyBtn = document.createElement("button");
          syncKeyBtn.type = "button";
          syncKeyBtn.className = "btn green";
          syncKeyBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
          syncKeyBtn.textContent = "🔑 Schlüssel jetzt synchronisieren";
          syncKeyBtn.addEventListener("click", async function() {
            syncKeyBtn.disabled = true;
            syncKeyBtn.textContent = "Synchronisiere…";
            try {
              if (window.TelePortKeyring && typeof window.TelePortKeyring.refreshSelfEnvelopes === "function") {
                await window.TelePortKeyring.refreshSelfEnvelopes({ force: true });
              }
              if (typeof hasLocalLiveAppKeyClient === "function" && hasLocalLiveAppKeyClient()) {
                clearTelePortStreamErrorCardClient();
                showHudToast("✅ Katalog-Schlüssel synchronisiert — starte Stream neu…");
                if (typeof ctx.onRetry === "function") ctx.onRetry();
                return;
              }
              showHudToast("⚠️ Noch kein Schlüssel im Keyring — bitte im Keyring-Dialog einfügen.");
            } catch (_syncErr) {
              showHudToast("⚠️ Schlüssel-Synchronisation fehlgeschlagen.");
            } finally {
              syncKeyBtn.disabled = false;
              syncKeyBtn.textContent = "🔑 Schlüssel jetzt synchronisieren";
            }
          });
          actionsRow.appendChild(syncKeyBtn);
          if (typeof openTeleportV1KeyringModalClient === "function") {
            const krBtn = document.createElement("button");
            krBtn.type = "button";
            krBtn.className = "btn blue";
            krBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            krBtn.textContent = "Keyring öffnen";
            krBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              void openTeleportV1KeyringModalClient();
            });
            actionsRow.appendChild(krBtn);
          }
        } else {
          titleEl.textContent = "⚠️ Stream konnte nicht gestartet werden";
          const formatted = typeof window.formatTelePortWorkerErrorClient === "function"
            ? window.formatTelePortWorkerErrorClient(errOrResp, String((errOrResp && (errOrResp.detail || errOrResp.error || errOrResp.message)) || "Bitte kurz erneut versuchen."))
            : String((errOrResp && (errOrResp.detail || errOrResp.error || errOrResp.message)) || "Bitte kurz erneut versuchen.");
          descEl.textContent = formatted;
          if (typeof ctx.onRetry === "function") {
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "btn blue";
            retryBtn.style.cssText = "min-height:44px;padding:6px 14px;font-size:12px;font-weight:800";
            retryBtn.textContent = "Erneut versuchen";
            retryBtn.addEventListener("click", function() {
              clearTelePortStreamErrorCardClient();
              ctx.onRetry();
            });
            actionsRow.appendChild(retryBtn);
          }
          addAltAndReportBtns();
        }

        headRow.appendChild(titleEl);
        headRow.appendChild(closeBtn);
        card.appendChild(headRow);
        card.appendChild(descEl);
        if (actionsRow.childNodes.length > 0) {
          card.appendChild(actionsRow);
        }
        mount.appendChild(card);
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        try {
          card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (_se) {}
        if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          const primaryAction = actionsRow.querySelector("a, button:not([disabled])") || closeBtn;
          if (primaryAction) jumpSpatialFocus(primaryAction, false);
        }
      }
      window.renderTelePortStreamErrorCardClient = renderTelePortStreamErrorCardClient;

      window._tpV1MovieSourcesCache = window._tpV1MovieSourcesCache || null;
      let tpV1MovieQualitiesReqSeq = 0;

      function closeTelePortV1MovieQualitiesClient(restoreFocus = true) {
        tpV1MovieQualitiesReqSeq++;
        const mount = document.getElementById("tpV1MovieQualitiesMount");
        const focusWasInMount = Boolean(
          mount &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          mount.contains(currentSpatialEl)
        );
        if (mount) {
          tpClearElClient(mount);
          mount.dataset.loadedTmdbId = "";
        }
        const loadBtn = document.getElementById("tpV1MovieLoadQualitiesBtn");
        if (loadBtn) loadBtn.setAttribute("aria-expanded", "false");
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (restoreFocus && typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
          if (loadBtn) jumpSpatialFocus(loadBtn, false, "up");
        } else if (focusWasInMount) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }
      window.closeTelePortV1MovieQualitiesClient = closeTelePortV1MovieQualitiesClient;

      async function loadTelePortV1MovieQualitiesClient(tmdbId, btnEl) {
        const mount = document.getElementById("tpV1MovieQualitiesMount");
        if (!mount || !tmdbId) return;
        const numId = Number(tmdbId);
        if (mount.dataset.loadedTmdbId === String(numId) && mount.firstElementChild) {
          closeTelePortV1MovieQualitiesClient(true);
          return;
        }
        const reqSeq = ++tpV1MovieQualitiesReqSeq;
        const renderV1MovieQualitiesList = (sourcesList) => {
          const rowsHtml = sourcesList.map((src, idx) => {
            const resLbl = String(src.resolution || "1080p").trim() || "1080p";
            const isEnc = src.stream_enc === "aes-256-ctr";
            const encBadgeHtml = isEnc
              ? '<span class="tp-overlay-badge is-ok" style="padding:1px 7px;font-size:10.5px">E2E (aes-256-ctr)</span>'
              : '<span class="stream-meta-pill" style="font-size:10.5px">Passthrough</span>';
            const codecLbl = String(src.codec || "").trim();
            const hdrLbl = String(src.hdr || "").trim();
            const langLbl = Array.isArray(src.languages) && src.languages.length > 0 ? src.languages.join(", ").toUpperCase() : "";
            const sizeLbl = formatFileSizeClient(src.total_size || 0);
            const chunkCnt = Array.isArray(src.chunks) ? src.chunks.length : 0;
            const metaParts = [
              '<span class="stream-flat-lead">' + esc(resLbl) + '</span>',
              encBadgeHtml,
              codecLbl ? ('<span>' + esc(codecLbl) + '</span>') : '',
              hdrLbl ? ('<span>' + esc(hdrLbl) + '</span>') : '',
              langLbl ? ('<span>' + esc(langLbl) + '</span>') : '',
              sizeLbl ? ('<span>' + esc(sizeLbl) + '</span>') : '',
              chunkCnt > 1 ? ('<span>' + chunkCnt + ' Chunks</span>') : ''
            ].filter(Boolean).join('<span class="stream-flat-sep" aria-hidden="true">·</span>');
            return '<div class="ep-row stream-flat-row">' +
              '<div class="ep-row-top">' +
                '<div class="stream-row-main-col">' +
                  '<div class="stream-flat-meta-line">' + metaParts + '</div>' +
                '</div>' +
                '<div class="stream-row-actions">' +
                  '<button type="button" class="btn-stream-clean ui-inline" data-tpv1-direct-play="1" onclick="playTelePortV1MovieQualityClient(' + numId + ',' + idx + ')" title="Diese Auflösung direkt im integrierten TelePort-Player abspielen">▶ Direkt abspielen</button>' +
                '</div>' +
              '</div>' +
            '</div>';
          }).join("");
          mount.dataset.loadedTmdbId = String(numId);
          tpMountSafeTemplateClient(mount, '<div class="tp-v1-inline-card is-accent">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:7px">' +
                '<span class="ui-inline" style="font-size:12px;font-weight:800;color:var(--accent-primary,#38bdf8)">' + uiIcoClient("sliders", "ui-ico-xs") + '<span>Verfügbare TelePort V1-Qualitäten (' + sourcesList.length + ')</span></span>' +
                '<button type="button" class="ep-ghost-btn" onclick="closeTelePortV1MovieQualitiesClient(true)" title="Qualitätsliste ausblenden" aria-label="Qualitätsliste ausblenden">✕ Ausblenden</button>' +
              '</div>' +
              '<div class="stream-flat-list">' + rowsHtml + '</div>' +
            '</div>');
          const loadBtn = document.getElementById("tpV1MovieLoadQualitiesBtn");
          if (loadBtn) loadBtn.setAttribute("aria-expanded", "true");
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
            const firstPlayBtn = mount.querySelector(".btn-stream-clean, button:not(:disabled)");
            if (firstPlayBtn) jumpSpatialFocus(firstPlayBtn, true, "down");
          }
        };

        const cachedV1 = window._tpV1MovieSourcesCache;
        if (cachedV1 && Number(cachedV1.tmdbId) === numId && Array.isArray(cachedV1.sources) && cachedV1.sources.length > 0 && (Date.now() - Number(cachedV1.ts || 0)) < 300000) {
          renderV1MovieQualitiesList(cachedV1.sources);
          return;
        }

        const origBtnNodes = btnEl ? Array.from(btnEl.childNodes, (n) => n.cloneNode(true)) : null;
        if (btnEl) {
          btnEl.disabled = true;
          tpMountSafeTemplateClient(btnEl, '<span>⏳ Lade Qualitäten...</span>');
        }
        mount.dataset.loadedTmdbId = "";
        tpMountSafeTemplateClient(mount, '<div class="tp-v1-inline-card is-accent" style="font-size:12px;color:var(--muted);padding:8px 10px">⏳ Entschlüssele verfügbare TelePort V1-Quellen...</div>');
        try {
          const v1Res = await resolveTelePortV1PlaySourcesClient("m", numId, 0, 0, {});
          if (reqSeq !== tpV1MovieQualitiesReqSeq) return;
          if (!state.activeDetails || Number(state.activeDetails.id) !== numId || state.activeDetails.typeCode === "s") return;
          const liveMount = document.getElementById("tpV1MovieQualitiesMount");
          if (!liveMount || liveMount !== mount) return;
          if (!v1Res || v1Res.ok === false) {
            tpClearElClient(mount);
            renderTelePortStreamErrorCardClient(v1Res || { error: "Quellen konnten nicht geladen werden." }, {
              title: String(state.activeDetails?.title || "Film"),
              typeCode: "m",
              tmdbId: numId,
              season: 0,
              episode: 0,
              onRetry: function() { loadTelePortV1MovieQualitiesClient(numId, btnEl); }
            });
            return;
          }
          if (v1Res.storageChannelsEmpty) {
            renderTelePortStreamErrorCardClient({ error: "STORAGE_CHANNELS_EMPTY" }, {
              title: String(state.activeDetails?.title || "Film"),
              typeCode: "m",
              tmdbId: numId,
              season: 0,
              episode: 0,
              onRetry: function() { loadTelePortV1MovieQualitiesClient(numId, btnEl); }
            });
          }
          const sourcesList =
            (Array.isArray(v1Res?.selection?.ordered) && v1Res.selection.ordered.length > 0)
              ? v1Res.selection.ordered.slice()
              : (Array.isArray(v1Res?.manifest?.sources) && v1Res.manifest.sources.length > 0)
                ? v1Res.manifest.sources.slice()
                : (Array.isArray(v1Res?.sources) && v1Res.sources.length > 0)
                  ? v1Res.sources.slice()
                  : [];
          if (sourcesList.length === 0) {
            tpClearElClient(mount);
            const emptyCard = document.createElement("div");
            emptyCard.style.cssText = "font-size:12px;color:var(--text);padding:8px 10px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.4)";
            emptyCard.textContent = "⚠️ Keine einzelnen V1-Quellen für diesen Film hinterlegt.";
            mount.appendChild(emptyCard);
            return;
          }
          window._tpV1MovieSourcesCache = { tmdbId: numId, ts: Date.now(), v1Res, sources: sourcesList };
          renderV1MovieQualitiesList(sourcesList);
        } catch (err) {
          if (reqSeq !== tpV1MovieQualitiesReqSeq) return;
          if (!state.activeDetails || Number(state.activeDetails.id) !== numId || state.activeDetails.typeCode === "s") return;
          tpClearElClient(mount);
          renderTelePortStreamErrorCardClient(err, {
            title: String(state.activeDetails?.title || "Film"),
            typeCode: "m",
            tmdbId: numId,
            season: 0,
            episode: 0,
            onRetry: function() { loadTelePortV1MovieQualitiesClient(numId, btnEl); }
          });
        } finally {
          if (btnEl && btnEl.isConnected) {
            btnEl.disabled = false;
            if (origBtnNodes && origBtnNodes.length > 0) {
              tpClearElClient(btnEl);
              origBtnNodes.forEach((n) => btnEl.appendChild(n));
            } else {
              tpMountSafeTemplateClient(btnEl, uiIcoClient("sliders", "ui-ico-xs") + '<span>Qualitäten laden / wechseln</span>');
            }
          }
        }
      }
      window.loadTelePortV1MovieQualitiesClient = loadTelePortV1MovieQualitiesClient;

      async function playTelePortV1MovieQualityClient(tmdbId, srcIdx) {
        const cache = window._tpV1MovieSourcesCache;
        if (!cache || Number(cache.tmdbId) !== Number(tmdbId) || !Array.isArray(cache.sources) || !cache.sources[srcIdx]) {
          showHudToast("⚠️ Quelle nicht mehr im Cache – bitte Qualitäten erneut laden.");
          return;
        }
        const chosen = cache.sources[srcIdx];
        const qLockKey = "tpv1q::" + Number(tmdbId) + "::" + String(chosen.source_id || srcIdx);
        if (inFlightTelegramStreamKeys.has(qLockKey)) {
          showHudToast("⏳ Stream wird bereits gestartet...");
          return;
        }
        inFlightTelegramStreamKeys.add(qLockKey);
        try {
          const titleStr = String(state.activeDetails?.title || "Stream");
          const v1Payload = {
            ...(cache.v1Res || {}),
            tmdb_id: Number(tmdbId),
            media_id: String(cache.v1Res?.media_id || ("m_" + Number(tmdbId))),
            selection: {
              ...((cache.v1Res && cache.v1Res.selection) || {}),
              preferred: chosen,
              ordered: cache.sources
            }
          };
          window.__lastResolvedTelePortV1Source = chosen;
          if (typeof window.onTelePortV1SourceSelected === "function") {
            window.onTelePortV1SourceSelected(v1Payload);
            return;
          }
          const handled = await startTelePortV1DecryptedStreamClient(v1Payload, {
            title: titleStr,
            typeCode: "m",
            tmdbId: Number(tmdbId),
            season: 0,
            episode: 0,
            preferredSourceId: chosen.source_id
          });
          if (!handled) {
            showHudToast("⚠️ Direkt-Wiedergabe konnte für diese Qualität nicht gestartet werden.");
          }
        } finally {
          inFlightTelegramStreamKeys.delete(qLockKey);
        }
      }
      window.playTelePortV1MovieQualityClient = playTelePortV1MovieQualityClient;

      // Mehrteilige Filme (z.B. CD 1 bis CD 5) strikt aufsteigend (1 -> 2 -> 3 -> 4 -> 5) an das gewählte Ziel senden
      async function sendAllMoviePartsToTelegram(releaseGroupKey = "") {
        const v1PartsHit = isTelePortV1TitleObjClient(state.activeDetails, "m", state.activeDetails?.id);
        const canPartsSend = typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip();
        if (!canPartsSend && !v1PartsHit) {
          showHudToast("🔒 Bitte melde dich an oder löse einen Einladungs-/Gast-Pass ein.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const d = state.activeDetails;
        if (!d || !Array.isArray(d.files)) return;
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const isSendableMovieFile = (f) => Boolean(
          f &&
          f.telegram_file_id &&
          !f._isTelePortV1Synthetic &&
          !String(f.telegram_file_id).startsWith("tpv1:")
        );
        const partFiles = d.files
          .filter(f => {
            if (!isSendableMovieFile(f)) return false;
            const normP = normalizeClientPartLabel(f.part, f.raw_filename || "");
            if (!normP) return false;
            if (releaseGroupKey) {
              const isRar = String(f.codec || "").toUpperCase() === "RAR" || /^RAR/i.test(normP) || /\\.rar$/i.test(String(f.raw_filename || ""));
              const gKey = (isRar ? "RAR" : String(f.quality || "1080p").toUpperCase()) + "|" + String(f.codec || "x264").toUpperCase();
              return gKey === releaseGroupKey;
            }
            return true;
          })
          .map(f => ({
            ...f,
            _normPart: normalizeClientPartLabel(f.part, f.raw_filename || ""),
            _partNum: extractClientPartNumber(normalizeClientPartLabel(f.part, f.raw_filename || ""))
          }))
          .sort((a, b) => (a._partNum - b._partNum) || String(a._normPart).localeCompare(String(b._normPart), "de", { numeric: true }));
        const targetList = partFiles.length >= 2 ? partFiles : d.files.filter(isSendableMovieFile);
        if (targetList.length === 0) {
          showHudToast("⚠️ Keine per Telegram-Bot versendbaren Film-Dateien gefunden.");
          return;
        }

        bulkTelegramDeliveryInFlight = true;
        try {
          const batchItems = targetList.map((f, i) => {
            const cleanPartStr = f._normPart || normalizeClientPartLabel(f.part, f.raw_filename || "") || ("CD " + (i + 1));
            return {
              fileId: f.telegram_file_id,
              title: d.title + " (" + cleanPartStr + ")",
              quality: f.quality || "1080p",
              fileSize: formatFileSizeClient(f.file_size),
              tags: cleanUserVisibleStreamTagsClient(f.tags || ""),
              typeCode: "m",
              tmdbId: d.id || null,
              posterUrl: d.poster || d.poster_path || "",
              backdropUrl: d.backdrop || d.backdrop_path || ""
            };
          });

          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchItems.length < 2;
          if (batchItems.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(batchItems, prefs, d.title + " (" + batchItems.length + " Teile)");
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) deliveredIndexSet.add(Number(idx));
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Teile konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchItems.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const item = batchItems[i];
                setBusyState(true, "📦 Sende Teil " + (i + 1) + "/" + batchItems.length + ": " + item.title + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...item,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          const moviePartsNeedsPoll = Boolean(
            queuedCount > 0 ||
            (clientAntiSpamSnapshot && (Number(clientAntiSpamSnapshot.queueCount || 0) > 0 || clientAntiSpamSnapshot.gauges?.floodWait429?.active))
          );
          if (moviePartsNeedsPoll) {
            scheduleAntiSpamPollClient(950);
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const msg = queuedCount > 0
              ? ("⏳ " + sentCount + " sofort gesendet, " + queuedCount + " CD(s) in Warteschleife!" + batchBadge)
              : ("✅ Alle " + sentCount + "/" + targetList.length + " CDs gesendet!" + batchBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Teile konnten nicht gesendet werden.");
          }
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
        }
      }

      // Optimierung #14: Ganze Staffel für VIPs nacheinander an das gewählte Ziel senden
      let activeSeasonCacheEpisodes = [];
      let activeSeasonCacheSeriesId = null;
      let activeSeasonCacheSeason = null;
      const selectedEpisodeVersionMap = {};
      const selectedSeasonPreferredProfileMap = {}; // pro seriesId_seasonNum: 'auto' oder spezifisches Profil
      const seasonOptionsOpenMap = {};
      let expandedStreamRowKey = "";

      function resetDetailStreamDrawersStateClient() {
        expandedStreamRowKey = "";
      }

      function toggleStreamRowDrawerClient(rowKey, btnEl) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        const cleanKey = String(rowKey || "").trim();
        if (!cleanKey) return;
        const nextOpen = expandedStreamRowKey !== cleanKey;
        expandedStreamRowKey = nextOpen ? cleanKey : "";
        let openedRowEl = null;
        document.querySelectorAll(".ep-row[data-stream-row-key]").forEach(row => {
          const isMatch = nextOpen && row.getAttribute("data-stream-row-key") === cleanKey;
          row.classList.toggle("is-drawer-open", isMatch);
          if (isMatch) openedRowEl = row;
          const mBtn = row.querySelector(".stream-more-btn");
          if (mBtn) {
            mBtn.classList.toggle("is-open", isMatch);
            mBtn.setAttribute("aria-expanded", isMatch ? "true" : "false");
          }
        });
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const spatialWasInAnyDrawer = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest(".stream-row-drawer")
        );
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          if (nextOpen && openedRowEl) {
            const drawerTarget =
              openedRowEl.querySelector(".stream-row-drawer .delivery-pill-btn.active, .stream-row-drawer .season-tab-btn.active, .stream-row-drawer .btn-cd-part, .stream-row-drawer .btn.blue") ||
              openedRowEl.querySelector(".stream-row-drawer button:not(:disabled), .stream-row-drawer a.btn");
            if (drawerTarget) jumpSpatialFocus(drawerTarget, true, "down");
          } else if (!nextOpen && btnEl) {
            jumpSpatialFocus(btnEl, false, "up");
          }
        } else if (!nextOpen && spatialWasInAnyDrawer) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function toggleSeasonOptionsDrawerClient(seriesId, seasonNum) {
        if (typeof triggerTmaHapticClient === "function") triggerTmaHapticClient("selection");
        const sKey = seriesId + "_" + seasonNum;
        const nextOpen = !seasonOptionsOpenMap[sKey];
        seasonOptionsOpenMap[sKey] = nextOpen;
        const drawerEl = document.getElementById("seasonOptionsDrawerEl");
        const btnEl = document.getElementById("seasonOptionsToggleBtn");
        const spatialWasInDrawer = Boolean(
          drawerEl &&
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          drawerEl.contains(currentSpatialEl)
        );
        if (drawerEl) drawerEl.classList.toggle("is-open", nextOpen);
        if (btnEl) {
          btnEl.classList.toggle("is-open", nextOpen);
          btnEl.setAttribute("aria-expanded", nextOpen ? "true" : "false");
          const caretEl = btnEl.querySelector(".season-options-caret");
          if (caretEl) caretEl.textContent = nextOpen ? "▴" : "▾";
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient() && typeof jumpSpatialFocus === "function") {
          if (nextOpen && drawerEl) {
            const firstOpt =
              drawerEl.querySelector(".delivery-pill-btn.active, .btn-stream-clean.active, .btn.active, .btn.blue") ||
              drawerEl.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled)");
            if (firstOpt) jumpSpatialFocus(firstOpt, true, "down");
          } else if (!nextOpen && btnEl) {
            jumpSpatialFocus(btnEl, false, "up");
          }
        } else if (!nextOpen && spatialWasInDrawer) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }

      function selectEpisodeVersion(seriesId, seasonNum, epNumber, versionIdx) {
        const key = seriesId + "_" + seasonNum + "_" + epNumber;
        selectedEpisodeVersionMap[key] = Number(versionIdx) || 0;
        expandedStreamRowKey = "s_" + key;
        loadSeason(seriesId, seasonNum, false, false);
      }

      function selectSeasonPreferredProfileClient(seriesId, seasonNum, profileKey) {
        const sKey = seriesId + "_" + seasonNum;
        selectedSeasonPreferredProfileMap[sKey] = String(profileKey || "auto");
        seasonOptionsOpenMap[sKey] = true;
        Object.keys(selectedEpisodeVersionMap).forEach(k => {
          if (k.startsWith(sKey + "_")) delete selectedEpisodeVersionMap[k];
        });
        loadSeason(seriesId, seasonNum, false, false);
      }

      async function sendWholeSeasonToTelegram(seriesId, seasonNum) {
        const v1SeasonActionHit = isTelePortV1TitleObjClient(state.activeDetails, "s", seriesId || state.activeDetails?.id);
        const canSeasonSend = typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip();
        if (!canSeasonSend && !v1SeasonActionHit) {
          showHudToast("🔒 Bitte melde dich an oder löse einen Einladungs-/Gast-Pass ein.");
          return;
        }
        if (
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        ) {
          showHudToast("ℹ️ Staffel-Sammelversand erfordert eine aktive Server-Verbindung (offline / 0-Worker-Modus nicht verfügbar).");
          return;
        }
        if (bulkTelegramDeliveryInFlight || telegramBatchSendInFlight) {
          showHudToast("⏳ Ein Sammel-Versand läuft bereits...");
          return;
        }
        const prefs = getDeliveryPreferencesClient();
        if (!validateDeliveryTargetBeforeSendClient(prefs)) return;
        const isSeasonCacheMatching = Number(activeSeasonCacheSeriesId) === Number(seriesId) && (activeSeasonCacheSeason === null || Number(activeSeasonCacheSeason) === Number(seasonNum));
        const episodesWithStreams = isSeasonCacheMatching
          ? (activeSeasonCacheEpisodes || []).filter(ep => Array.isArray(ep.files) && ep.files.length > 0)
          : [];
        if (episodesWithStreams.length === 0) {
          showHudToast("⚠️ Keine Episoden-Streams in dieser Staffel hinterlegt.");
          return;
        }
        bulkTelegramDeliveryInFlight = true;
        let shouldReloadSeason = false;
        try {
          const seriesTitle = state.activeDetails?.title || "Serie";
          const sSummaryPrefix = Number(seasonNum) === 0 ? "Specials" : ("Staffel " + seasonNum);
          const batchEntries = [];
          for (let i = 0; i < episodesWithStreams.length; i++) {
            const ep = episodesWithStreams[i];
            const bestFile = ep._resolvedActiveFile || (Array.isArray(ep.versions) && ep.versions[0]) || (Array.isArray(ep.files) && ep.files[0]);
            const targetFileId = bestFile?.telegram_file_id || bestFile?.file_id;
            const isSyntheticOrArchive = Boolean(
              !bestFile ||
              !targetFileId ||
              bestFile._isTelePortV1Synthetic ||
              String(targetFileId).startsWith("tpv1:") ||
              String(bestFile.codec || "").toUpperCase() === "RAR" ||
              /\\.rar$/i.test(String(bestFile.raw_filename || ""))
            );
            if (isSyntheticOrArchive) continue;
            const epCode = "S" + String(seasonNum).padStart(2, "0") + "E" + String(ep.episode_number).padStart(2, "0");
            batchEntries.push({
              ep,
              payload: {
                fileId: targetFileId,
                title: seriesTitle + " " + epCode + " - " + (ep.name || ("Folge " + ep.episode_number)),
                quality: bestFile.quality || "1080p",
                fileSize: formatFileSizeClient(bestFile.file_size),
                tags: bestFile.versionLabel || bestFile.tags || "",
                typeCode: "s",
                tmdbId: seriesId || state.activeDetails?.id || null,
                posterUrl: state.activeDetails?.poster || state.activeDetails?.poster_path || "",
                backdropUrl: ep.still || ep.still_path || state.activeDetails?.backdrop || state.activeDetails?.backdrop_path || "",
                season: (seasonNum !== undefined && seasonNum !== null && seasonNum !== "") ? Number(seasonNum) : null,
                episode: ep.episode_number || null
              }
            });
          }
          if (batchEntries.length === 0) {
            showHudToast("⚠️ Keine per Telegram-Bot versendbaren Episoden-Dateien in dieser Staffel gefunden.");
            return;
          }
          let sentCount = 0;
          let queuedCount = 0;
          let lastSentRes = null;
          let usedCopyMessages = false;
          let batchFatalError = "";
          const deliveredIndexSet = new Set();
          let needsSingleFallback = batchEntries.length < 2;
          if (batchEntries.length >= 2) {
            try {
              const bRes = await sendStreamBatchClient(
                batchEntries.map(x => x.payload),
                prefs,
                seriesTitle + " · " + sSummaryPrefix + " (" + batchEntries.length + " Folgen)"
              );
              if (bRes && bRes.alreadyInFlight) return;
              if (bRes) {
                sentCount += Number(bRes.sentCount || 0);
                queuedCount += Number(bRes.queuedCount || 0);
                if (bRes.lastSentRes) lastSentRes = bRes.lastSentRes;
                usedCopyMessages = Boolean(bRes.batchApiCalls > 0);
                for (const idx of (bRes.deliveredIndices || [])) {
                  deliveredIndexSet.add(Number(idx));
                  const deliveredEp = batchEntries[idx]?.ep;
                  if (deliveredEp) setSeriesProgress(seriesId, seasonNum, deliveredEp.episode_number, deliveredEp.name || "");
                }
              }
              const bSt = Number(bRes?.httpStatus || 0);
              if (bRes && (bSt === 401 || bSt === 403)) {
                batchFatalError = bRes.error || "Sitzung abgelaufen oder keine Berechtigung.";
              } else if (bRes && bRes.fallbackNeeded) {
                needsSingleFallback = true;
              } else if (bRes && !bRes.ok && (bSt === 0 || bSt === 429 || bSt === 502 || bSt === 503 || bSt === 504)) {
                batchFatalError = bRes.error || "Server kurzzeitig überlastet oder nicht erreichbar.";
              } else if (!bRes || (!bRes.ok && sentCount + queuedCount === 0)) {
                batchFatalError = bRes?.error || "Folgen konnten nicht gesendet werden.";
              }
            } catch (e) {
              batchFatalError = String(e?.message || "Verbindungsfehler beim Batch-Versand.");
            }
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (needsSingleFallback && !batchFatalError) {
            telegramBatchSendInFlight = true;
            try {
              for (let i = 0; i < batchEntries.length; i++) {
                if (deliveredIndexSet.has(i)) continue;
                const { ep, payload } = batchEntries[i];
                const epCode = "S" + String(seasonNum).padStart(2, "0") + "E" + String(ep.episode_number).padStart(2, "0");
                setBusyState(true, "📦 " + sSummaryPrefix + " (" + (i + 1) + "/" + batchEntries.length + "): " + epCode + "...");
                try {
                  const r = await apiFetchJson(API_BASE + "/stream", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chatId,
                      ...payload,
                      targetMode: prefs.targetMode || "dm",
                      targetGroupChatId: prefs.targetGroupChatId || "",
                      targetTopicId: prefs.targetTopicId || "",
                      topicRoutingMode: prefs.topicRoutingMode || "off",
                      seriesTitle: seriesTitle || "",
                      sourceBridgeChatId: prefs.sourceBridgeChatId || "",
                      customBotToken: prefs.customBotToken || "",
                      customBotUsername: prefs.customBotUsername || ""
                    })
                  });
                  if (r && r.antiSpam) {
                    clientAntiSpamSnapshot = r.antiSpam;
                    renderAntiSpamLiveHudBannerClient(r.antiSpam);
                  }
                  if (r && (r._httpStatus === 401 || r._httpStatus === 403)) {
                    batchFatalError = r.error || "Sitzung abgelaufen oder keine Berechtigung.";
                    break;
                  }
                  if (r && r.ok) {
                    if (!lastSentRes || (!r.queued && r.openMessageUrl)) lastSentRes = r;
                    if (r.queued) queuedCount++;
                    else sentCount++;
                    setSeriesProgress(seriesId, seasonNum, ep.episode_number, ep.name || "");
                  }
                } catch (e) {}
              }
            } finally {
              telegramBatchSendInFlight = false;
            }
          }
          const seasonNeedsPoll = Boolean(
            queuedCount > 0 ||
            (clientAntiSpamSnapshot && (Number(clientAntiSpamSnapshot.queueCount || 0) > 0 || clientAntiSpamSnapshot.gauges?.floodWait429?.active))
          );
          if (seasonNeedsPoll) {
            scheduleAntiSpamPollClient(950);
          }
          if (batchFatalError && sentCount + queuedCount === 0) {
            showHudToast("⚠️ " + batchFatalError);
            return;
          }
          if (sentCount + queuedCount > 0) {
            if (typeof recordBotDeliverySentSessionClient === "function") {
              for (const idx of deliveredIndexSet) {
                const entry = batchEntries[idx];
                if (!entry || !entry.ep) continue;
                recordBotDeliverySentSessionClient({
                  fileId: entry.payload?.fileId || "",
                  rowKey: "s_" + String(seriesId) + "_" + String(seasonNum) + "_" + String(entry.ep.episode_number),
                  title: entry.payload?.title || (sSummaryPrefix + "E" + String(entry.ep.episode_number).padStart(2, "0")),
                  quality: entry.payload?.quality || "1080p",
                  typeCode: "s",
                  tmdbId: Number(seriesId || 0) || 0,
                  seriesId: Number(seriesId || 0) || 0,
                  season: Number(seasonNum),
                  episode: Number(entry.ep.episode_number),
                  epName: entry.ep.name || ""
                });
              }
            }
            const batchBadge = usedCopyMessages ? " ⚡ Batch-API" : "";
            const topicBadge = formatResolvedTopicToastSuffixClient(lastSentRes);
            const msg = queuedCount > 0
              ? ("⏳ " + sSummaryPrefix + ": " + sentCount + " sofort, " + queuedCount + " Folge(n) in Warteschleife!" + batchBadge + topicBadge)
              : ("✅ " + sSummaryPrefix + ": " + sentCount + "/" + batchEntries.length + " Folgen gesendet!" + batchBadge + topicBadge);
            handleAfterTelegramSendClient(lastSentRes, msg, { skipAutoAction: sentCount === 0 });
          } else {
            showHudToast("⚠️ Folgen konnten nicht gesendet werden.");
          }
          shouldReloadSeason = true;
        } finally {
          bulkTelegramDeliveryInFlight = false;
          setBusyState(false);
          if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
            paintBotDeliveryCooldownButtonsClient(true);
          }
        }
        if (
          shouldReloadSeason &&
          state.activeDetails &&
          state.activeDetails.typeCode === "s" &&
          String(state.activeDetails.id) === String(seriesId) &&
          document.getElementById("seasonBox")
        ) {
          loadSeason(seriesId, seasonNum, false, false);
        }
      }

      function onSeasonTabClickClient(seriesId, seasonNum) {
        const parsedS = (seasonNum !== undefined && seasonNum !== null && String(seasonNum).trim() !== "" && !isNaN(Number(seasonNum))) ? Number(seasonNum) : 1;
        const box = document.getElementById("seasonBox");
        const targetKey = String(seriesId) + "_" + String(parsedS);
        if (box && box.dataset.renderedSeasonKey === targetKey && box.querySelector("#seasonEpisodesListWrap")) {
          if (typeof window.notifyTvSyncSeasonSelectedClient === "function") {
            window.notifyTvSyncSeasonSelectedClient(seriesId, parsedS);
          }
          const nextOrFirstEpEl = box.querySelector(".ep-row.ep-next-up .ep-title, .ep-row.ep-watched .ep-title, .ep-title");
          if (nextOrFirstEpEl) {
            if (typeof jumpSpatialFocus === "function" && typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient()) {
              jumpSpatialFocus(nextOrFirstEpEl, true);
            } else {
              try { nextOrFirstEpEl.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_se) {}
            }
          }
          return;
        }
        loadSeason(seriesId, parsedS, true, false);
      }

      async function loadSeason(seriesId, seasonNum, jumpToFirstEpisode = false, forceRefresh = false) {
        const parsedSeasonNum = (seasonNum !== undefined && seasonNum !== null && String(seasonNum).trim() !== "" && !isNaN(Number(seasonNum))) ? Number(seasonNum) : 1;
        seasonNum = parsedSeasonNum;
        const seasonReqSeq = ++activeSeasonReqSeq;
        if (state.activeDetails && String(state.activeDetails.id) === String(seriesId)) {
          state.activeDetails._activeLoadedSeason = parsedSeasonNum;
        }
        if (jumpToFirstEpisode && typeof window.notifyTvSyncSeasonSelectedClient === "function") {
          window.notifyTvSyncSeasonSelectedClient(seriesId, parsedSeasonNum);
        }
        // 0ms Optimistisches UI-Feedback beim Staffel-Tab-Wechsel
        const existingBox = document.getElementById("seasonBox");
        if (existingBox) {
          existingBox.querySelectorAll(".season-tab-btn").forEach(btn => {
            const dataS = btn.getAttribute("data-season-num");
            if (dataS !== null) {
              const isActTab = Number(dataS) === parsedSeasonNum;
              btn.classList.toggle("active", isActTab);
              btn.setAttribute("aria-pressed", isActTab ? "true" : "false");
            } else {
              const m = String(btn.textContent || "").match(/(?:Staffel\\s+(\\d+)|Specials)/i);
              if (m) {
                const sVal = m[1] !== undefined ? Number(m[1]) : 0;
                const isActTab = sVal === parsedSeasonNum;
                btn.classList.toggle("active", isActTab);
                btn.setAttribute("aria-pressed", isActTab ? "true" : "false");
              }
            }
          });
        }
        const v1SeasonHit = typeof window.lookupTelePortV1CatalogEntryClient === "function"
          ? window.lookupTelePortV1CatalogEntryClient("s", seriesId)
          : (window.TelePortCatalog && typeof window.TelePortCatalog.getCatalogItem === "function"
              ? (() => {
                  const mid = "tv_" + seriesId;
                  const ent = window.TelePortCatalog.getCatalogItem(mid) || window.TelePortCatalog.getCatalogItem("s_" + seriesId);
                  return ent ? { entry: ent, mediaId: String(ent.media_id || mid) } : null;
                })()
              : null);
        const vipAllowed = (typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || Boolean(v1SeasonHit);
        const v1EpIdx = v1SeasonHit?.entry?.meta?.episodes_index || state.activeDetails?.episodes_index || null;
        const buildV1IndexedSeasonFallbackClient = () => {
          const epIdx = v1EpIdx;
          const seasonEps = (epIdx && Array.isArray(epIdx[String(parsedSeasonNum)]))
            ? epIdx[String(parsedSeasonNum)].map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
            : [];
          const allIndexedSeasons = extractSeasonsFromEpisodesIndexClient(epIdx);
          const v1SeasonCounts = {};
          if (epIdx && typeof epIdx === "object") {
            for (const sk of Object.keys(epIdx)) {
              if (Array.isArray(epIdx[sk]) && epIdx[sk].length > 0) {
                v1SeasonCounts[sk] = epIdx[sk].length;
              }
            }
          }
          const epNumbers = seasonEps.length > 0
            ? seasonEps
            : Array.from({ length: Math.max(1, Number(v1SeasonHit?.entry?.meta?.number_of_episodes || 8) || 8) }, (_, idx) => idx + 1);
          return {
            ok: true,
            season_number: parsedSeasonNum,
            seasons: allIndexedSeasons.length > 0 ? allIndexedSeasons : [parsedSeasonNum],
            seasonCounts: v1SeasonCounts,
            episodes: epNumbers.map((epNum) => ({
              episode_number: epNum,
              season_number: parsedSeasonNum,
              name: "Folge " + epNum,
              overview: "",
              vote_average: 0,
              files: [],
              versions: []
            }))
          };
        };

        const hasV1IndexedEpisodesForSeason = Boolean(
          v1SeasonHit && v1EpIdx && Array.isArray(v1EpIdx[String(parsedSeasonNum)]) && v1EpIdx[String(parsedSeasonNum)].length > 0
        );
        const isZeroWorkerSeason = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog &&
            typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
            window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        const shouldFastPathPureV1Season = Boolean(
          v1SeasonHit && (
            isZeroWorkerSeason || (
              !forceRefresh &&
              (state.activeDetails?._isPureV1Detail || window._tpServerDetailsUnavailable || state._v1OnlyDiscoverMode || state._v1OnlySearchMode) &&
              (hasV1IndexedEpisodesForSeason || Boolean(v1EpIdx))
            )
          )
        );

        let s = null;
        const hasLocalTmdbSeason = Boolean(typeof hasLocalTmdbApiKeyClient === "function" && hasLocalTmdbApiKeyClient());
        const useDirectLocalSeason = Boolean(
          hasLocalTmdbSeason &&
          typeof fetchLocalTmdbSeasonFallbackClient === "function" &&
          typeof shouldUseDirectLocalTmdbFastPathClient === "function" &&
          shouldUseDirectLocalTmdbFastPathClient({ respectOnlyVip: true }) &&
          (!(typeof canCurrentUserRequestBotStreamClient === "function" ? canCurrentUserRequestBotStreamClient() : isCurrentUserVip()) || Boolean(v1SeasonHit))
        );
        if (shouldFastPathPureV1Season) {
          if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
            try {
              const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
              if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                s = localS;
              }
            } catch (_localSeasonErr) {}
          }
          if (!s) {
            s = buildV1IndexedSeasonFallbackClient();
          }
        } else if (isZeroWorkerSeason) {
          const cachedOfflineSeason = (typeof clientSeasonCache !== "undefined" && clientSeasonCache instanceof Map)
            ? (clientSeasonCache.get(seriesId + "_" + parsedSeasonNum + "_vip")?.data || clientSeasonCache.get(seriesId + "_" + parsedSeasonNum + "_std")?.data || null)
            : null;
          if (cachedOfflineSeason) {
            s = cachedOfflineSeason;
          } else if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
            try {
              const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
              if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                s = localS;
              }
            } catch (_localSeasonErr) {}
          }
          if (!s) {
            const offBox = document.getElementById("seasonBox");
            if (offBox) {
              offBox.dataset.renderedSeasonKey = "";
              offBox.dataset.renderedSeasonSource = "";
              tpMountSafeTemplateClient(offBox, '<div class="panel-box" style="margin-top:8px"><div class="section-title">📴 Offline-Modus aktiv</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">Für diese Staffel sind im lokalen 0-Worker-Katalog noch keine Episodendaten hinterlegt.</p><button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button></div>');
            }
            return;
          }
        } else if (useDirectLocalSeason) {
          try {
            const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
            if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
              s = localS;
            }
          } catch (_directSeasonErr) {}
          if (!s) {
            try {
              s = typeof fetchSeasonDedupClient === "function"
                ? await fetchSeasonDedupClient(seriesId, parsedSeasonNum, forceRefresh)
                : await apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(parsedSeasonNum));
            } catch (_srvSeasonErr) {
              if (v1SeasonHit && v1SeasonHit.entry) s = buildV1IndexedSeasonFallbackClient();
            }
          }
        } else {
          try {
            s = typeof fetchSeasonDedupClient === "function"
              ? await fetchSeasonDedupClient(seriesId, parsedSeasonNum, forceRefresh)
              : await apiFetchJson(API_BASE + "/season?seriesId=" + encodeURIComponent(seriesId) + "&season=" + encodeURIComponent(parsedSeasonNum));
          } catch (err) {
            if (seasonReqSeq !== activeSeasonReqSeq) return;
            if (state.activeDetails && (String(state.activeDetails.id) !== String(seriesId) || (state.activeDetails.typeCode !== "s" && state.activeDetails.media_type !== "tv" && state.activeDetails.type !== "s"))) return;
            if (hasLocalTmdbSeason && typeof fetchLocalTmdbSeasonFallbackClient === "function") {
              try {
                const localS = await fetchLocalTmdbSeasonFallbackClient(seriesId, parsedSeasonNum);
                if (localS && localS.ok !== false && Array.isArray(localS.episodes)) {
                  s = localS;
                }
              } catch (_localSeasonErr) {}
            }
            if (!s && v1SeasonHit && v1SeasonHit.entry) {
              const errStatus = Number(err?.httpStatus || 0);
              const errMsgStr = String(err?.message || "");
              if ((errStatus === 404 || errStatus === 501) && (state._v1OnlyDiscoverMode || state._v1OnlySearchMode || /tmdb_api_key|kein tmdb|no tmdb/i.test(errMsgStr))) {
                window._tpServerDetailsUnavailable = true;
              }
              s = buildV1IndexedSeasonFallbackClient();
            } else if (!s) {
              const errBox = document.getElementById("seasonBox");
              if (errBox) {
                errBox.dataset.renderedSeasonKey = "";
                errBox.dataset.renderedSeasonSource = "";
                tpMountSafeTemplateClient(errBox, '<div class="panel-box" style="margin-top:8px"><div class="section-title">⚠️ Staffel konnte nicht geladen werden</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">' + esc(err?.message || "Netzwerk- oder Serverfehler") + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true)">🔄 Erneut laden</button>' + (!hasLocalTmdbSeason ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div>');
              }
              return;
            }
          }
        }
        // Race-Condition-Schutz: Veraltete Staffel-Antwort verwerfen, falls inzwischen eine andere Staffel oder Serie geöffnet wurde
        if (seasonReqSeq !== activeSeasonReqSeq) return;
        if (state.activeDetails && (String(state.activeDetails.id) !== String(seriesId) || (state.activeDetails.typeCode !== "s" && state.activeDetails.media_type !== "tv" && state.activeDetails.type !== "s"))) return;
        // Free-Plan Schutz: Folge-Staffel erst bei explizitem Staffel-Klick laden (kein automatischer Hintergrund-Prefetch)
        const box = document.getElementById("seasonBox");
        if (!box) return;
        if (!s || s.ok === false) {
          if (v1SeasonHit && v1SeasonHit.entry) {
            s = buildV1IndexedSeasonFallbackClient();
          } else {
            box.dataset.renderedSeasonKey = "";
            box.dataset.renderedSeasonSource = "";
            tpMountSafeTemplateClient(box, '<div class="panel-box" style="margin-top:8px"><div class="section-title">⚠️ Staffel konnte nicht geladen werden</div><p style="font-size:12px;color:var(--muted);margin:4px 0 8px">' + esc(s?.error || "Keine Episoden-Daten empfangen.") + '</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn red" onclick="loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true)">🔄 Erneut laden</button>' + (!hasLocalTmdbSeason ? '<button type="button" class="btn green" onclick="openLocalTmdbFallbackModalClient({reason:\\'offline\\',onSaved:function(){loadSeason(' + Number(seriesId) + ',' + Number(parsedSeasonNum) + ',false,true);}})">🔑 Lokalen TMDB-Fallback einrichten</button>' : '') + '</div></div>');
            return;
          }
        }
        const maxAllowedEpisodes = Number(s.seasonEpisodeCount || 0);
        const rawEpisodesArray = Array.isArray(s.episodes)
          ? s.episodes.map(ep => {
              const copy = { ...ep };
              if ((s.savedSkipped || (typeof isLocalSavedKeysHydratedClient === "function" && isLocalSavedKeysHydratedClient())) && typeof savedKeysSet !== "undefined") {
                copy.isSaved = savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + Number(ep.episode_number));
              }
              return copy;
            })
          : [];

        // Smart Auto-Fill Ergänzung: Falls in allStreamFiles der Serie für diese Staffel Folgen vorliegen, die in ep.files fehlen, automatisch zusammenführen
        if (vipAllowed && Array.isArray(state.activeDetails?.allStreamFiles)) {
          const extraSeasonFiles = state.activeDetails.allStreamFiles.filter(f =>
            f && Number(f.season_number ?? 1) === parsedSeasonNum &&
            !f.is_download_only && !f.isDownloadOnly &&
            String(f.codec || "").toUpperCase() !== "RAR" &&
            !/\\.rar$/i.test(String(f.raw_filename || ""))
          );
          const epByNum = new Map(rawEpisodesArray.map(e => [Number(e.episode_number), e]));
          for (const ef of extraSeasonFiles) {
            const en = Number(ef.episode_number || 1);
            if (maxAllowedEpisodes > 0 && en > maxAllowedEpisodes) continue;
            let epObj = epByNum.get(en);
            if (!epObj) {
              epObj = {
                episode_number: en,
                season_number: seasonNum,
                name: resolveClientEpisodeTitle(seriesId, seasonNum, en, ef),
                overview: "",
                vote_average: 0,
                isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + en)),
                files: [],
                versions: []
              };
              rawEpisodesArray.push(epObj);
              epByNum.set(en, epObj);
            }
            if (!Array.isArray(epObj.files)) epObj.files = [];
            const alreadyIn = epObj.files.some(x => String(x.telegram_file_id) === String(ef.telegram_file_id));
            if (!alreadyIn) {
              epObj.files.push(ef);
            }
          }
          rawEpisodesArray.sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
        }

        if (v1SeasonHit && vipAllowed) {
          const v1Qual = (Array.isArray(v1SeasonHit.entry?.quality_badges) && v1SeasonHit.entry.quality_badges[0]) || state.activeDetails?.vipQuality || "1080p";
          const epIdx = v1SeasonHit.entry?.meta?.episodes_index || state.activeDetails?.episodes_index || null;
          const indexedEpNums = (epIdx && Array.isArray(epIdx[String(parsedSeasonNum)]))
            ? epIdx[String(parsedSeasonNum)].map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
            : [];
          const existingNums = new Set(rawEpisodesArray.map(e => Number(e.episode_number)));
          for (const epNum of indexedEpNums) {
            if (!existingNums.has(epNum)) {
              rawEpisodesArray.push({
                episode_number: epNum,
                season_number: parsedSeasonNum,
                name: "Folge " + epNum,
                overview: "",
                vote_average: 0,
                isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_" + epNum)),
                files: [],
                versions: []
              });
              existingNums.add(epNum);
            }
          }
          rawEpisodesArray.sort((a, b) => Number(a.episode_number) - Number(b.episode_number));
          if (rawEpisodesArray.length === 0) {
            rawEpisodesArray.push({
              episode_number: 1,
              season_number: parsedSeasonNum,
              name: "Folge 1",
              overview: "",
              vote_average: 0,
              isSaved: Boolean(typeof savedKeysSet !== "undefined" && savedKeysSet.has("ep_" + seriesId + "_" + parsedSeasonNum + "_1")),
              files: [],
              versions: []
            });
          }
          const indexedEpSet = indexedEpNums.length > 0 ? new Set(indexedEpNums) : null;
          for (const epObj of rawEpisodesArray) {
            const epN = Number(epObj.episode_number || 1);
            const hasV1Stream = indexedEpSet ? indexedEpSet.has(epN) : true;
            if (hasV1Stream && (!Array.isArray(epObj.files) || epObj.files.length === 0)) {
              epObj.files = [{
                telegram_file_id: "tpv1:" + v1SeasonHit.mediaId,
                quality: v1Qual,
                codec: "E2E",
                tags: "TelePort V1 Direkt-Stream",
                versionLabel: "TelePort V1 Direkt-Stream",
                season_number: parsedSeasonNum,
                episode_number: epN,
                _isTelePortV1Synthetic: true,
                _tpV1MediaId: v1SeasonHit.mediaId
              }];
            }
          }
        }

        const finalEpisodesList = maxAllowedEpisodes > 0
          ? rawEpisodesArray.filter(ep => Number(ep.episode_number) <= maxAllowedEpisodes).slice(0, maxAllowedEpisodes)
          : rawEpisodesArray;
        const episodes = finalEpisodesList;
        activeSeasonCacheEpisodes = episodes;
        activeSeasonCacheSeriesId = Number(seriesId);
        activeSeasonCacheSeason = Number(parsedSeasonNum);

        const prog = getSeriesProgress(seriesId);
        const seasonStreamableCount = vipAllowed
          ? episodes.filter(ep => Array.isArray(ep.files) && ep.files.length > 0).length
          : 0;

        // Analysiere alle vorhandenen Qualitäts-/Schnittfassungs-Profile in dieser Staffel für die automatische Auffüll-Logik (Smart Auto-Fill)
        const seasonProfileCountMap = new Map();
        if (vipAllowed) {
          for (const ep of episodes) {
            const fl = Array.isArray(ep.files) ? ep.files : [];
            const seenInEp = new Set();
            for (const f of fl) {
              if (!f) continue;
              const vLbl = String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung";
              const qLbl = String(f.quality || "1080p").trim() || "1080p";
              const pKey = qLbl + " · " + vLbl;
              if (!seenInEp.has(pKey)) {
                seenInEp.add(pKey);
                seasonProfileCountMap.set(pKey, (seasonProfileCountMap.get(pKey) || 0) + 1);
              }
            }
          }
        }
        const sortedSeasonProfiles = Array.from(seasonProfileCountMap.entries())
          .sort((a, b) => {
            if (b[1] !== a[1]) return b[1] - a[1];
            return getQualityRankScoreClient(b[0]) - getQualityRankScoreClient(a[0]);
          })
          .map(entry => ({ key: entry[0], count: entry[1] }));

        const sProfKey = seriesId + "_" + seasonNum;
        const userPrefProfile = selectedSeasonPreferredProfileMap[sProfKey] || "auto";
        const targetPrimaryProfile = (userPrefProfile !== "auto" && sortedSeasonProfiles.some(p => p.key === userPrefProfile))
          ? userPrefProfile
          : (sortedSeasonProfiles[0]?.key || "");

        const baseCounts = (s.seasonCounts && typeof s.seasonCounts === "object") ? s.seasonCounts : (state.activeDetails?.seasonCounts || {});
        const sCounts = { ...baseCounts };
        if (v1EpIdx && typeof v1EpIdx === "object") {
          for (const sk of Object.keys(v1EpIdx)) {
            const epArr = v1EpIdx[sk];
            if (Array.isArray(epArr) && epArr.length > 0) {
              const curCnt = Number(sCounts[sk] || sCounts[Number(sk)] || 0);
              if (curCnt <= 0) {
                sCounts[sk] = epArr.length;
              }
            }
          }
        }
        const mergedSeasonNumsSet = new Set(Array.isArray(s.seasons) && s.seasons.length > 0 ? s.seasons.map(Number) : [1]);
        if (v1EpIdx && typeof v1EpIdx === "object") {
          for (const indexedS of extractSeasonsFromEpisodesIndexClient(v1EpIdx)) {
            mergedSeasonNumsSet.add(indexedS);
          }
        }
        const allSeasonTabNums = Array.from(mergedSeasonNumsSet).filter(n => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
        const hasAnySeasonCountsData = Boolean(
          (sCounts && Object.keys(sCounts).length > 0) ||
          (v1EpIdx && Object.keys(v1EpIdx).length > 0) ||
          seasonStreamableCount > 0
        );
        const todayIsoDateStr = (function() {
          try {
            return new Date().toISOString().slice(0, 10);
          } catch (_e) {
            return "";
          }
        })();
        const seasonAirDateByNum = {};
        if (Array.isArray(state.activeDetails?.seasons)) {
          for (const sObj of state.activeDetails.seasons) {
            const sNo = Number(sObj?.season_number);
            const sAir = String(sObj?.air_date || "").trim().slice(0, 10);
            if (Number.isFinite(sNo) && /^\\d{4}-\\d{2}-\\d{2}$/.test(sAir)) {
              seasonAirDateByNum[String(sNo)] = sAir;
            }
          }
        }
        const sBtns = (allSeasonTabNums.length > 0 ? allSeasonTabNums : [1]).map(n => {
          const isProgSeason = prog && Number(prog.season) === Number(n);
          const indexedEpFallbackCnt = (v1EpIdx && Array.isArray(v1EpIdx[String(n)])) ? v1EpIdx[String(n)].length : 0;
          const rawCnt = vipAllowed ? Number(sCounts[n] || sCounts[String(n)] || indexedEpFallbackCnt || 0) : 0;
          const vipEpCnt = (n === seasonNum && maxAllowedEpisodes > 0) ? Math.min(rawCnt, maxAllowedEpisodes) : rawCnt;
          const sAirDate = seasonAirDateByNum[String(n)] || "";
          const isFutureSeasonAir = Boolean(todayIsoDateStr && sAirDate && sAirDate > todayIsoDateStr);
          const isSeasonEmptyNow = Boolean(
            (vipAllowed && (hasAnySeasonCountsData || n === seasonNum) && vipEpCnt === 0 && (n !== seasonNum || seasonStreamableCount === 0)) ||
            (isFutureSeasonAir && vipEpCnt === 0)
          );
          const vipBadgeTxt = vipEpCnt > 0 ? (' · ' + vipEpCnt) : '';
          const sLabel = n === 0 ? 'Specials' : ('Staffel ' + n);
          return '<button type="button" class="season-tab-btn ' + (n === seasonNum ? 'active' : '') + (isSeasonEmptyNow ? ' is-season-unavailable' : '') + '" data-season-num="' + n + '" aria-pressed="' + (n === seasonNum ? 'true' : 'false') + '" title="' + esc(isSeasonEmptyNow ? (sLabel + ' – Noch nicht verfügbar') : sLabel) + '" onclick="onSeasonTabClickClient(' + seriesId + ',' + n + ')"><span>' + esc(sLabel) + vipBadgeTxt + '</span>' + (isProgSeason ? uiIcoClient("eye", "ui-ico-xs") : '') + '</button>';
        }).join("");

        let autoFilledSeasonCount = 0;
        const episodeCardsHtml = episodes.map(ep => {
          const epCode = 'S'+String(seasonNum).padStart(2,'0')+'E'+String(ep.episode_number).padStart(2,'0');
          const epNameClean = (ep.name && !/^Folge\\s+\\d+$/i.test(ep.name))
            ? ep.name
            : resolveClientEpisodeTitle(seriesId, seasonNum, ep.episode_number, (ep.files && ep.files[0]) || null);
          ep.name = epNameClean;
          const isLastWatched = Boolean(prog && Number(prog.season) === Number(seasonNum) && Number(prog.episode) === Number(ep.episode_number));
          const isAlreadyWatched = Boolean(prog && (Number(seasonNum) < Number(prog.season) || (Number(seasonNum) === Number(prog.season) && Number(ep.episode_number) <= Number(prog.episode))));
          const isNextEpisode = Boolean(prog && Number(prog.season) === Number(seasonNum) && Number(ep.episode_number) === Number(prog.episode) + 1);
          const statusMetaHtml = isNextEpisode
            ? '<span class="stream-flat-status next">▶ Nächste</span>'
            : isLastWatched
              ? '<span class="stream-flat-status">✓ Zuletzt</span>'
              : isAlreadyWatched
                ? '<span class="stream-flat-status">✓</span>'
                : '';

          let activeFileForActions = (Array.isArray(ep.files) && ep.files[0]) ? ep.files[0] : null;
          let isEpAutoFilled = false;
          let rawVersions = [];
          let activeIdx = 0;
          let playBtnHtml = "";
          let drawerVersionsHtml = "";
          let drawerSubtitlesBtnHtml = "";
          let epMetaLineHtml = "";

          if (vipAllowed) {
            rawVersions = Array.isArray(ep.files) && ep.files.length > 0
              ? ep.files.map(f => ({
                  ...f,
                  versionLabel: String(f.versionLabel || f.version_label || f.tags || "Originalfassung").trim() || "Originalfassung",
                  file_id: f.telegram_file_id,
                  telegram_file_id: f.telegram_file_id,
                  quality: String(f.quality || "1080p").trim() || "1080p",
                  codec: f.codec || "x264",
                  file_size: f.file_size || 0,
                  tags: f.tags || "",
                  subtitles: Array.isArray(f.subtitles) ? f.subtitles : [],
                  _normPart: normalizeClientPartLabel(f.part, f.raw_filename || ""),
                  _partNum: extractClientPartNumber(normalizeClientPartLabel(f.part, f.raw_filename || ""))
                }))
              : (Array.isArray(ep.versions) ? ep.versions.map(v => ({
                  ...v,
                  versionLabel: String(v.versionLabel || "Originalfassung").trim() || "Originalfassung",
                  quality: String(v.quality || "1080p").trim() || "1080p"
                })) : []);

            rawVersions.sort((a, b) => {
              if (a._partNum > 0 && b._partNum > 0 && a._partNum !== b._partNum) return a._partNum - b._partNum;
              return getQualityRankScoreClient(b.quality) - getQualityRankScoreClient(a.quality);
            });

            if (rawVersions.length > 0) {
              const vKey = seriesId + "_" + seasonNum + "_" + ep.episode_number;
              const hasManualEpChoice = Object.prototype.hasOwnProperty.call(selectedEpisodeVersionMap, vKey);

              if (hasManualEpChoice) {
                activeIdx = Math.min(Number(selectedEpisodeVersionMap[vKey] || 0), rawVersions.length - 1);
              } else if (targetPrimaryProfile) {
                const matchIdx = rawVersions.findIndex(v => (v.quality + " · " + v.versionLabel) === targetPrimaryProfile);
                if (matchIdx >= 0) {
                  activeIdx = matchIdx;
                } else {
                  activeIdx = 0;
                  if (sortedSeasonProfiles.length > 1) {
                    isEpAutoFilled = true;
                    autoFilledSeasonCount++;
                  }
                }
              }

              const activeVer = rawVersions[activeIdx] || rawVersions[0];
              activeFileForActions = activeVer;
              ep._resolvedActiveFile = activeVer;

              const activeFid = activeVer.file_id || activeVer.telegram_file_id;
              const activeSizeStr = formatFileSizeClient(activeVer.file_size);
              const activeLabel = cleanUserVisibleStreamTagsClient(activeVer.versionLabel || activeVer.tags || "Originalfassung") || "";
              const activeSubs = Array.isArray(activeVer.subtitles) ? activeVer.subtitles : [];
              const isPrereleaseEp = activeLabel.includes("Vorabversion") || /\\b(?:HDTS|TeleSync|HDCAM|MicDub|LineDub|Screener|DVDScr)\\b/i.test(activeLabel);
              const hasMultiplePartsInEp = rawVersions.length > 1 && rawVersions.every(v => v._partNum > 0);

              const epRowKeyPre = "s_" + seriesId + "_" + seasonNum + "_" + ep.episode_number;
              const isEpSentInSession = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(activeFid, epRowKeyPre);
              const metaParts = [
                '<span class="stream-flat-lead">' + esc(activeVer.quality || "1080p") + '</span>',
                activeVer.codec ? ('<span>' + esc(activeVer.codec) + '</span>') : '',
                activeSizeStr ? ('<span>' + esc(activeSizeStr) + '</span>') : '',
                activeLabel ? ('<span>' + esc(activeLabel) + '</span>') : '',
                activeSubs.length > 0 ? ('<span>+UT</span>') : '',
                isEpAutoFilled ? ('<span class="stream-flat-status autofill" title="Automatisch ergänzt">Ergänzt</span>') : '',
                isEpSentInSession ? '<span class="tp-bot-sent-badge" data-tp-sent-badge="1">✓ Gesendet</span>' : '',
                statusMetaHtml
              ].filter(Boolean);
              epMetaLineHtml = metaParts.join('<span class="stream-flat-sep" aria-hidden="true">·</span>');

              const canEpBotSend = Boolean(
                !isZeroWorkerSeason &&
                (typeof isRealBotSendableFileClient === "function"
                  ? isRealBotSendableFileClient(activeVer)
                  : (activeFid && !String(activeFid).startsWith("tpv1:") && !activeVer._isTelePortV1Synthetic))
              );
              const canEpDirectPlay = Boolean(isTelePortV1StreamFileClient(activeVer, state.activeDetails));
              const hasDirectKeysEp = typeof hasTelePortDirectPlayApiKeysClient === "function" ? hasTelePortDirectPlayApiKeysClient() : false;
              const epCommonData = ' data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + ep.name + (hasMultiplePartsInEp && activeVer._normPart ? (' (' + activeVer._normPart + ')') : '')) + '" data-qual="' + esc(activeVer.quality || '1080p') + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-size="' + esc(activeSizeStr) + '" data-tags="' + esc(activeLabel || 'Originalfassung') + '" data-has-ut="' + (activeSubs.length > 0 ? '1' : '0') + '"';
              const epBotTitle = getActiveDeliveryButtonLabelClient() + (activeSubs.length > 0 ? " + UT" : "");
              const epDirectTitle = hasDirectKeysEp
                ? ("Direkt im integrierten TelePort-Player abspielen" + (activeSubs.length > 0 ? " + UT" : ""))
                : "Direkt abspielen erfordert Telegram API-Keys (api_id & api_hash) — zum Einrichten antippen";
              const epBotBtnHtml = canEpBotSend
                ? ('<button type="button" class="btn-stream-clean ' + (isPrereleaseEp ? 'prerelease' : 'is-bot-send') + '" data-bot-send-btn="1" data-delivery-mode="bot" data-dynamic-delivery-btn="1" data-compact-play="1"' + epCommonData + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(epBotTitle) + '" aria-label="' + esc(epCode + " " + ep.name + " – " + epBotTitle) + '">▶ Senden</button>')
                : '';
              const epDirectBtnHtml = canEpDirectPlay
                ? ('<button type="button" class="btn-stream-clean is-direct-play' + (!hasDirectKeysEp ? ' is-direct-needs-key' : '') + '" data-tpv1-direct-play="1" data-delivery-mode="direct"' + epCommonData + ' onclick="requestTelegramStreamFromBtn(this)" title="' + esc(epDirectTitle) + '" aria-label="' + esc(epCode + " " + ep.name + " – " + epDirectTitle) + '">' + (canEpBotSend ? '▶ Direkt' : '▶ Direkt abspielen') + '</button>')
                : '';
              playBtnHtml = epBotBtnHtml + epDirectBtnHtml;

              if (activeSubs.length > 0) {
                drawerSubtitlesBtnHtml = '<button type="button" class="ep-ghost-btn" data-fid="' + esc(activeFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode) + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" onclick="requestTelegramSubtitleOnlyFromBtn(this)" title="Nur Untertitel einzeln senden">' + uiIcoClient("chat", "ui-ico-xs") + '<span>Nur Untertitel (' + activeSubs.length + ')</span></button>';
              }

              if (hasMultiplePartsInEp) {
                drawerVersionsHtml = '<div class="release-cd-grid">' +
                  rawVersions.map(f => {
                    const sz = formatFileSizeClient(f.file_size);
                    const fSubs = Array.isArray(f.subtitles) ? f.subtitles : [];
                    const partPrefix = f._normPart ? f._normPart : (f.quality || '1080p');
                    const btnMeta = [partPrefix, sz ? ('· ' + sz) : ''].filter(Boolean).join(' ');
                    const fPartSent = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(f.telegram_file_id, "");
                    return '<button type="button" class="btn-cd-part' + (fPartSent ? ' is-bot-sent' : '') + '" data-bot-send-btn="1" data-delivery-mode="bot" data-fid="' + esc(f.telegram_file_id) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + epCode + ' - ' + ep.name + (f._normPart ? ' (' + f._normPart + ')' : '')) + '" data-qual="' + esc(f.quality || '1080p') + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-size="' + esc(sz) + '" data-tags="' + esc(activeLabel || 'Originalfassung') + '" onclick="requestTelegramStreamFromBtn(this)">' + (fPartSent ? '✓ ' : '▶ ') + esc(btnMeta) + (fSubs.length > 0 ? ' +UT' : '') + '</button>';
                  }).join("") +
                '</div>';
              } else if (rawVersions.length > 1) {
                drawerVersionsHtml = '<div class="stream-drawer-actions-row">' +
                  '<span style="font-size:11px;font-weight:700;color:var(--muted)">Version:</span>' +
                  rawVersions.map((v, vIdx) => {
                    const isSel = vIdx === activeIdx;
                    const vSz = formatFileSizeClient(v.file_size);
                    const pillTxt = (v.quality || "1080p") + " · " + (v.versionLabel || "Originalfassung") + (vSz ? (" (" + vSz + ")") : "");
                    return '<button type="button" class="delivery-pill-btn ' + (isSel ? 'active' : '') + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" style="padding:3px 8px;font-size:11px" onclick="selectEpisodeVersion(' + seriesId + ',' + seasonNum + ',' + ep.episode_number + ',' + vIdx + ')">' + esc(pillTxt) + '</button>';
                  }).join("") +
                '</div>';
              }
            }
          }

          if (!epMetaLineHtml && statusMetaHtml) {
            epMetaLineHtml = statusMetaHtml;
          }

          const isAdminUser = Boolean(state.authUser?.isAdmin);
          const canReportMedia = Boolean(!isZeroWorkerSeason && (isCurrentUserVip() || isAdminUser));
          const activeFidStr = String(activeFileForActions?.telegram_file_id || activeFileForActions?.file_id || "");
          const activeVerLblStr = String(activeFileForActions?.versionLabel || activeFileForActions?.version_label || activeFileForActions?.tags || "Originalfassung");
          const activeQualStr = String(activeFileForActions?.quality || "1080p");
          const activeRawFnStr = String(activeFileForActions?.raw_filename || "").trim();
          const activeMsgLinkStr = String(activeFileForActions?.message_link || "");
          const hasStreamFile = Boolean(Array.isArray(ep.files) && ep.files.length > 0);

          const adminEditBtnHtml = (isAdminUser && hasStreamFile)
            ? ('<button type="button" class="ep-ghost-btn admin-remap-btn" data-type="s" data-tmdb-id="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-fid="' + esc(activeFidStr) + '" data-ver="' + esc(activeVerLblStr) + '" data-qual="' + esc(activeQualStr) + '" data-raw="' + esc(activeRawFnStr) + '" data-msg="' + esc(activeMsgLinkStr) + '" onclick="openEpisodeCorrectionFromBtn(this)" title="Folge ' + esc(epCode) + ' (' + esc(ep.name) + ') neu zuordnen oder Schnittfassung ändern">' + uiIcoClient("edit", "ui-ico-xs") + '<span>' + esc(epCode) + ' zuordnen</span></button>')
            : '';

          const reportBtnHtml = (canReportMedia && hasStreamFile)
            ? ('<button type="button" class="ep-ghost-btn" data-type="s" data-tmdb-id="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" data-fid="' + esc(activeFidStr) + '" data-ver="' + esc(activeVerLblStr) + '" onclick="openMediaReportFromBtn(this)" title="Fehler für ' + esc(epCode) + ' melden">' + uiIcoClient("alert", "ui-ico-xs") + '<span>Melden</span></button>')
            : '';

          const epRowKey = "s_" + seriesId + "_" + seasonNum + "_" + ep.episode_number;
          const isSentRowNow = typeof isBotDeliverySentInSessionClient === "function" && isBotDeliverySentInSessionClient(activeFidStr, epRowKey);
          const lastSentEpRec = window._tpLastSentEpisodeBySeries ? window._tpLastSentEpisodeBySeries[String(seriesId)] : null;
          const isJustSentEpRow = Boolean(
            lastSentEpRec &&
            Number(lastSentEpRec.season) === Number(seasonNum) &&
            Number(lastSentEpRec.episode) === Number(ep.episode_number)
          );
          let inlineBingeNextBtnHtml = "";
          if (isJustSentEpRow && !isZeroWorkerSeason) {
            const nextCandEp = episodes.find(ne =>
              ne &&
              Number(ne.episode_number || 0) > Number(ep.episode_number || 0) &&
              Array.isArray(ne.files) &&
              ne.files.some(f => typeof isRealBotSendableFileClient === "function" ? isRealBotSendableFileClient(f) : (f && f.telegram_file_id && !String(f.telegram_file_id).startsWith("tpv1:") && !f._isTelePortV1Synthetic))
            );
            if (nextCandEp) {
              const nextFileObj = (nextCandEp._resolvedActiveFile && (typeof isRealBotSendableFileClient !== "function" || isRealBotSendableFileClient(nextCandEp._resolvedActiveFile)))
                ? nextCandEp._resolvedActiveFile
                : nextCandEp.files.find(f => typeof isRealBotSendableFileClient === "function" ? isRealBotSendableFileClient(f) : (f && f.telegram_file_id && !String(f.telegram_file_id).startsWith("tpv1:") && !f._isTelePortV1Synthetic));
              if (nextFileObj) {
                const nextEpNum = Number(nextCandEp.episode_number);
                const nextEpCode = "S" + String(seasonNum).padStart(2, "0") + "E" + String(nextEpNum).padStart(2, "0");
                const nextEpName = String(nextCandEp.name || ("Folge " + nextEpNum)).trim();
                const nextFid = String(nextFileObj.telegram_file_id || nextFileObj.file_id || "");
                const nextQual = String(nextFileObj.quality || "1080p");
                const nextSz = formatFileSizeClient(nextFileObj.file_size);
                const nextTags = cleanUserVisibleStreamTagsClient(nextFileObj.versionLabel || nextFileObj.tags || "Originalfassung") || "Originalfassung";
                inlineBingeNextBtnHtml = '<button type="button" class="tp-binge-next-btn is-inline-row" data-bot-send-btn="1" data-delivery-mode="bot" data-fid="' + esc(nextFid) + '" data-title="' + esc((state.activeDetails?.title || 'Serie') + ' ' + nextEpCode + ' - ' + nextEpName) + '" data-qual="' + esc(nextQual) + '" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + nextEpNum + '" data-epname="' + esc(nextEpName) + '" data-size="' + esc(nextSz) + '" data-tags="' + esc(nextTags) + '" onclick="requestTelegramStreamFromBtn(this)" title="' + esc('Nächste Folge senden (' + nextEpCode + '): ' + nextEpName) + '">' +
                  '<span class="tp-binge-next-label">Nächste Folge senden (' + esc(nextEpCode) + ')</span>' +
                  (nextEpName ? '<span class="tp-binge-next-preview">· ' + esc(nextEpName) + '</span>' : '') +
                '</button>';
              }
            }
          }
          const isDrawerOpen = typeof expandedStreamRowKey !== "undefined" && expandedStreamRowKey === epRowKey;
          const extraVersionsCount = Math.max(0, rawVersions.length - 1);
          const moreBtnLabel = extraVersionsCount > 0 ? ("⋯ +" + extraVersionsCount) : "⋯";

          const epAirDateRaw = String(ep.air_date || "").trim().slice(0, 10);
          const isFutureAirDate = Boolean(
            todayIsoDateStr &&
            /^\\d{4}-\\d{2}-\\d{2}$/.test(epAirDateRaw) &&
            epAirDateRaw > todayIsoDateStr
          );
          const formattedFutureAirDate = isFutureAirDate
            ? (epAirDateRaw.slice(8, 10) + "." + epAirDateRaw.slice(5, 7) + "." + epAirDateRaw.slice(0, 4))
            : "";
          const isEpUnavailable = Boolean(!playBtnHtml && ((vipAllowed && !hasStreamFile) || isFutureAirDate));
          const unavailableBadgeLabel = formattedFutureAirDate
            ? ("Noch nicht verfügbar · ab " + formattedFutureAirDate)
            : "Noch nicht verfügbar";

          const rowCls = [
            "ep-row",
            "stream-flat-row",
            isEpUnavailable ? "ep-unavailable" : "",
            isLastWatched ? "ep-watched" : (isNextEpisode ? "ep-next-up" : ""),
            isEpAutoFilled ? "ep-autofilled" : "",
            isSentRowNow ? "is-bot-sent" : "",
            isDrawerOpen ? "is-drawer-open" : ""
          ].filter(Boolean).join(" ");

          const epTitleElHtml = isEpUnavailable
            ? ('<div class="ep-title" aria-disabled="true" title="' + esc(epCode + ' – ' + ep.name + ' (' + unavailableBadgeLabel + ')') + '">' +
                '<span class="ep-code-badge">' + epCode + '</span>' +
                '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(ep.name) + '</span></div>' +
              '</div>')
            : ('<div class="ep-title" role="button" tabindex="0" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" onclick="openEpisodeStoryFromEl(this)" onkeydown="if(event.key===\\'Enter\\'||event.key===\\' \\'||event.key===\\'Select\\'||event.keyCode===23){event.preventDefault();event.stopPropagation();openEpisodeStoryFromEl(this);}" title="' + esc(epCode + ' – ' + ep.name) + ' (Antippen für Beschreibung)">' +
                '<span class="ep-code-badge">' + epCode + '</span>' +
                '<div class="ep-name-wrap"><span class="ep-name-text">' + esc(ep.name) + '</span></div>' +
              '</div>');

          return '<div class="' + rowCls + '"' + (isEpUnavailable ? ' aria-disabled="true"' : '') + ' data-stream-row-key="' + esc(epRowKey) + '" data-ep-num="' + Number(ep.episode_number) + '" data-ep-search="' + esc((epCode + ' ' + ep.name + ' ' + ep.episode_number + ' ' + activeRawFnStr).toLowerCase()) + '">' +
            '<div class="ep-row-top">' +
              '<div class="stream-row-main-col">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0">' +
                  epTitleElHtml +
                  (epMetaLineHtml ? ('<div class="stream-flat-meta-line">' + epMetaLineHtml + '</div>') : '') +
                '</div>' +
                (activeRawFnStr ? ('<div class="stream-raw-filename" title="' + esc(activeRawFnStr) + '">' + esc(activeRawFnStr) + '</div>') : '') +
              '</div>' +
              '<div class="stream-row-actions">' +
                (playBtnHtml || (isEpUnavailable ? ('<span class="ep-unavailable-badge">' + esc(unavailableBadgeLabel) + '</span>') : '')) +
                inlineBingeNextBtnHtml +
                (isEpUnavailable ? '' : ('<button type="button" class="stream-more-btn' + (isDrawerOpen ? ' is-open' : '') + '" onclick="toggleStreamRowDrawerClient(\\'' + escJs(epRowKey) + '\\',this)" title="Optionen, Versionen &amp; Details für ' + esc(epCode) + '" aria-label="Optionen, Versionen und Details für ' + esc(epCode) + '" aria-expanded="' + (isDrawerOpen ? 'true' : 'false') + '">' + moreBtnLabel + '</button>')) +
              '</div>' +
            '</div>' +
            (isEpUnavailable ? '' : (
              '<div class="stream-row-drawer">' +
                (activeRawFnStr ? ('<div class="stream-raw-filename-full">' + esc(activeRawFnStr) + '</div>') : '') +
                drawerVersionsHtml +
                '<div class="stream-drawer-actions-row">' +
                  '<button type="button" class="ep-ghost-btn '+(ep.isSaved?'saved':'')+'" aria-pressed="'+(ep.isSaved?'true':'false')+'" data-ep-save-key="ep_'+seriesId+'_'+seasonNum+'_'+ep.episode_number+'" onclick="toggleEpisodeSave('+seriesId+','+seasonNum+','+ep.episode_number+')" title="'+(ep.isSaved?'Folge aus Merkliste entfernen':'Folge auf Merkliste speichern')+'">'+(ep.isSaved?(uiIcoClient("check","ui-ico-xs")+'<span>Gemerkt</span>'):(uiIcoClient("bookmark","ui-ico-xs")+'<span>Merken</span>'))+'</button>' +
                  '<button type="button" class="ep-ghost-btn" data-sid="' + seriesId + '" data-sn="' + seasonNum + '" data-en="' + ep.episode_number + '" data-epname="' + esc(ep.name) + '" onclick="openEpisodeStoryFromEl(this)" title="Episoden-Beschreibung öffnen">' + uiIcoClient("info", "ui-ico-xs") + '<span>Beschreibung</span></button>' +
                  drawerSubtitlesBtnHtml +
                  reportBtnHtml +
                  adminEditBtnHtml +
                '</div>' +
              '</div>'
            )) +
          '</div>';
        }).join("");

        const seasonVersionFilterRowHtml = (vipAllowed && sortedSeasonProfiles.length > 1) ? (
          '<div class="season-options-row">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span class="ui-inline" style="font-size:11.5px;font-weight:700;color:var(--muted)">' + uiIcoClient("film", "ui-ico-xs") + '<span>Staffel-Qualität:</span></span>' +
              '<button type="button" class="delivery-pill-btn ' + (userPrefProfile === 'auto' ? 'active' : '') + '" aria-pressed="' + (userPrefProfile === 'auto' ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="selectSeasonPreferredProfileClient(' + seriesId + ',' + seasonNum + ',\\'auto\\')">' + uiIcoClient("sparkles", "ui-ico-xs") + '<span>Auto (' + esc(sortedSeasonProfiles[0].key) + ')</span></button>' +
              sortedSeasonProfiles.map(prof => {
                const isAct = userPrefProfile === prof.key;
                const missingCnt = Math.max(0, seasonStreamableCount - prof.count);
                return '<button type="button" class="delivery-pill-btn ' + (isAct ? 'active' : '') + '" aria-pressed="' + (isAct ? 'true' : 'false') + '" style="padding:3px 9px;font-size:11px" onclick="selectSeasonPreferredProfileClient(' + seriesId + ',' + seasonNum + ',\\'' + escJs(prof.key) + '\\')">' +
                  esc(prof.key) + ' (' + prof.count + '/' + seasonStreamableCount + (missingCnt > 0 ? (' +' + missingCnt) : '') + ')' +
                '</button>';
              }).join("") +
            '</div>' +
            (autoFilledSeasonCount > 0
              ? '<span class="stream-flat-status autofill" style="font-size:11px">' + autoFilledSeasonCount + ' fehlende Folge' + (autoFilledSeasonCount === 1 ? '' : 'n') + ' ergänzt</span>'
              : '') +
          '</div>'
        ) : '';

        const episodeQuickFilterHtml = episodes.length >= 6 ? (
          '<div class="ep-quick-search-wrap">' +
            '<span class="ui-inline" style="opacity:0.75">' + uiIcoClient("search", "ui-ico-xs") + '</span>' +
            '<input id="seasonEpQuickSearchInp" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="80" aria-label="Folgen nach Nummer oder Titel filtern" placeholder="Folge / Titel (' + episodes.length + ')..." oninput="filterSeasonEpisodesInlineClient(this.value)" onkeydown="if(event.isComposing||event.keyCode===229)return;if(event.key===\\'Escape\\'&&this.value){event.preventDefault();event.stopPropagation();this.value=\\'\\';filterSeasonEpisodesInlineClient(\\'\\');}" style="background:transparent;border:none;outline:none;color:var(--text);font-size:11.5px;width:145px;padding:3px 2px" />' +
            '<button type="button" id="seasonEpQuickSearchClearBtn" style="display:none;background:transparent;border:none;color:var(--muted);cursor:pointer;font-size:11px;padding:0 3px" onclick="const inp=document.getElementById(\\'seasonEpQuickSearchInp\\');if(inp){inp.value=\\'\\';filterSeasonEpisodesInlineClient(\\'\\');if(typeof invalidateSpatialVisibleFocusablesCache===\\'function\\')invalidateSpatialVisibleFocusablesCache();if(typeof jumpSpatialFocus===\\'function\\'&&typeof shouldUseAutoSpatialFocusClient===\\'function\\'&&shouldUseAutoSpatialFocusClient())jumpSpatialFocus(inp,false,\\'left\\');else inp.focus();}" title="Episoden-Filter zurücksetzen" aria-label="Episoden-Filter zurücksetzen">✕</button>' +
          '</div>'
        ) : '';

        const progressJumpItemHtml = prog ? (
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--muted)">' +
            '<span class="ui-inline">' + uiIcoClient("eye", "ui-ico-xs") + '<span>Zuletzt: <b style="color:var(--text)">S' + String(prog.season).padStart(2,'0') + 'E' + String(prog.episode).padStart(2,'0') + '</b></span></span>' +
            (Number(prog.season) !== Number(seasonNum)
              ? '<button type="button" class="ep-ghost-btn" onclick="loadSeason(' + seriesId + ',' + Number(prog.season) + ',true)">' + uiIcoClient("play", "ui-ico-xs") + '<span>Zu ' + (Number(prog.season) === 0 ? 'Specials' : ('Staffel ' + Number(prog.season))) + '</span></button>'
              : '<button type="button" class="ep-ghost-btn" onclick="scrollToActiveProgressEpisodeClient()">' + uiIcoClient("target", "ui-ico-xs") + '<span>Zur Folge springen</span></button>') +
          '</div>'
        ) : '';

        const hasLegacyBulkSendableSeasonFiles = Boolean(
          vipAllowed &&
          seasonStreamableCount > 0 &&
          !isZeroWorkerSeason &&
          episodes.some(ep => Array.isArray(ep.files) && ep.files.some(f => f && f.telegram_file_id && !String(f.telegram_file_id).startsWith("tpv1:") && !f._isTelePortV1Synthetic))
        );
        const hasSeasonTools = Boolean(
          hasLegacyBulkSendableSeasonFiles ||
          seasonVersionFilterRowHtml ||
          episodeQuickFilterHtml ||
          progressJumpItemHtml
        );
        const isSeasonOptsOpen = Boolean(seasonOptionsOpenMap[sProfKey]);
        const hasCustomProfileActive = Boolean(userPrefProfile && userPrefProfile !== "auto");

        const prevFocusedInSeasonBox = Boolean(
          typeof currentSpatialEl !== "undefined" &&
          currentSpatialEl &&
          box.contains(currentSpatialEl)
        );
        const prevFocusedWasProfilePill = Boolean(
          prevFocusedInSeasonBox &&
          currentSpatialEl.classList &&
          currentSpatialEl.classList.contains("delivery-pill-btn")
        );
        const prevFocusedElIdInSeason = prevFocusedInSeasonBox ? (currentSpatialEl.id || "") : "";
        const prevFocusedEpRowKey = prevFocusedInSeasonBox
          ? (currentSpatialEl.closest?.(".ep-row[data-stream-row-key]")?.getAttribute("data-stream-row-key") || "")
          : "";
        const prevFocusedWasInDrawer = Boolean(
          prevFocusedInSeasonBox &&
          currentSpatialEl.closest &&
          currentSpatialEl.closest(".stream-row-drawer, .stream-drawer-box")
        );

        box.dataset.renderedSeasonKey = String(seriesId) + "_" + String(parsedSeasonNum);
        box.dataset.renderedSeasonSource = shouldFastPathPureV1Season ? "v1_stub" : "full";
        tpMountSafeTemplateClient(box, '<div class="season-toolbar-row">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + sBtns + '</div>' +
            (hasSeasonTools ? (
              '<button type="button" id="seasonOptionsToggleBtn" class="season-options-toggle-btn' + (isSeasonOptsOpen ? ' is-open' : '') + (hasCustomProfileActive ? ' has-active-state' : '') + '" onclick="toggleSeasonOptionsDrawerClient(' + seriesId + ',' + seasonNum + ')" aria-expanded="' + (isSeasonOptsOpen ? 'true' : 'false') + '" title="Qualitäts-Profil &amp; Episoden-Suche">' +
                uiIcoClient("sliders", "ui-ico-xs") +
                '<span>Optionen' + (hasCustomProfileActive ? (' · ' + esc(userPrefProfile.split(" · ")[0])) : '') + '</span>' +
                '<span class="season-options-caret" aria-hidden="true" style="font-size:10px;opacity:0.75">' + (isSeasonOptsOpen ? '▴' : '▾') + '</span>' +
              '</button>'
            ) : '') +
          '</div>' +
          (hasSeasonTools ? (
            '<div id="seasonOptionsDrawerEl" class="season-options-drawer' + (isSeasonOptsOpen ? ' is-open' : '') + '">' +
              '<div class="season-options-row">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                  (hasLegacyBulkSendableSeasonFiles ? (
                    '<button type="button" class="btn-stream-clean ui-inline" data-bot-send-btn="1" data-delivery-mode="bot" onclick="sendWholeSeasonToTelegram(' + seriesId + ',' + seasonNum + ')" title="Alle ' + seasonStreamableCount + ' verfügbaren Folgen von ' + (Number(seasonNum) === 0 ? 'Specials' : ('Staffel ' + seasonNum)) + ' nacheinander senden">' +
                      uiIcoClient("box", "ui-ico-xs") + '<span>' + (Number(seasonNum) === 0 ? 'Specials' : ('Staffel ' + seasonNum)) + ' komplett senden (' + seasonStreamableCount + ')</span>' +
                    '</button>'
                  ) : '') +
                  episodeQuickFilterHtml +
                '</div>' +
                progressJumpItemHtml +
              '</div>' +
              seasonVersionFilterRowHtml +
            '</div>'
          ) : '') +
          ((vipAllowed && episodes.length > 0 && seasonStreamableCount === 0)
            ? '<div class="season-unavailable-banner" role="status">' + uiIcoClient("info", "ui-ico-xs") + '<span>Angekündigt · Noch nicht verfügbar – für diese Staffel sind noch keine Dateien vorhanden.</span></div>'
            : '') +
          '<div id="seasonEpisodesListWrap" class="stream-flat-list">' + episodeCardsHtml + '<div id="seasonEpQuickSearchEmptyEl" style="display:none;padding:12px;text-align:center;font-size:12px;color:var(--muted)">Keine passenden Folgen in dieser Staffel gefunden.</div></div>');

        const seriesArchMount = document.getElementById("seriesArchiveDownloadsMount");
        if (seriesArchMount) {
          if (vipAllowed) {
            const seenArchIds = new Set();
            const mergedSeriesDownloads = [
              ...(Array.isArray(state.activeDetails?.downloads) ? state.activeDetails.downloads : []),
              ...(Array.isArray(s.downloads) ? s.downloads : [])
            ].filter(dl => {
              if (!dl) return false;
              const dk = String(dl.telegram_file_id || dl.file_id || dl.raw_filename || "");
              if (!dk) return true;
              if (seenArchIds.has(dk)) return false;
              seenArchIds.add(dk);
              return true;
            });
            tpMountSafeTemplateClient(seriesArchMount, mergedSeriesDownloads.length > 0
              ? buildArchiveDownloadsSectionHtml(
                  { ...(state.activeDetails || {}), downloads: mergedSeriesDownloads },
                  Boolean(state.authUser?.isAdmin)
                )
              : "");
          } else {
            tpClearElClient(seriesArchMount);
          }
        }
        if (typeof refreshDetailModalVersionsTabDomClient === "function") {
          refreshDetailModalVersionsTabDomClient();
        }
        if (typeof renderBotDeliveryConfirmBannerClient === "function") {
          renderBotDeliveryConfirmBannerClient();
        }
        if (typeof paintBotDeliveryCooldownButtonsClient === "function") {
          paintBotDeliveryCooldownButtonsClient();
        }
        if (typeof refreshDirectPlayButtonsApiKeyStateClient === "function") {
          refreshDirectPlayButtonsApiKeyStateClient();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof window.refreshModalAndEpisodeMarquees === "function") {
          setTimeout(() => {
            if (box && box.isConnected) window.refreshModalAndEpisodeMarquees(box);
          }, 50);
        }
        const allowSeasonAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (jumpToFirstEpisode) {
          const nextOrFirstEpEl = box.querySelector(".ep-row.ep-next-up .ep-title, .ep-row.ep-watched .ep-title, .ep-title");
          const fallbackTabEl = box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active, .season-tab-btn');
          const focusTarget = nextOrFirstEpEl || fallbackTabEl;
          if (focusTarget) {
            if (allowSeasonAutoFocus && typeof jumpSpatialFocus === "function") {
              jumpSpatialFocus(focusTarget, true);
            } else {
              if (prevFocusedInSeasonBox) {
                if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
                if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
              }
              if (nextOrFirstEpEl) {
                try { nextOrFirstEpEl.scrollIntoView({ behavior: typeof getSpatialScrollBehaviorClient === "function" ? getSpatialScrollBehaviorClient() : "smooth", block: "nearest" }); } catch (_se2) {}
              }
            }
          } else if (prevFocusedInSeasonBox && !allowSeasonAutoFocus) {
            if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
            if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
          }
        } else if (prevFocusedInSeasonBox && allowSeasonAutoFocus && typeof jumpSpatialFocus === "function") {
          let restoreTarget = null;
          if (prevFocusedEpRowKey && typeof CSS !== "undefined" && CSS.escape) {
            const matchedEpRow = box.querySelector('.ep-row[data-stream-row-key="' + CSS.escape(prevFocusedEpRowKey) + '"]');
            if (matchedEpRow) {
              restoreTarget = prevFocusedWasInDrawer
                ? (matchedEpRow.querySelector(".stream-row-drawer .delivery-pill-btn.active, .stream-row-drawer .season-tab-btn.active, .stream-row-drawer .btn-cd-part, .stream-row-drawer .btn.blue, .stream-row-drawer button:not(:disabled)") || matchedEpRow.querySelector(".stream-more-btn, .ep-title"))
                : (matchedEpRow.querySelector(".tp-binge-next-btn:not(:disabled), .ep-title, .btn-stream-clean:not(:disabled), button:not(:disabled)"));
            }
          }
          if (!restoreTarget && prevFocusedElIdInSeason) {
            const byId = document.getElementById(prevFocusedElIdInSeason);
            if (byId && box.contains(byId)) restoreTarget = byId;
          }
          if (!restoreTarget) {
            restoreTarget = prevFocusedWasProfilePill
              ? (box.querySelector(".season-options-drawer .delivery-pill-btn.active, .season-options-row .delivery-pill-btn.active, .delivery-pill-btn.active") || box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active'))
              : (box.querySelector('.season-tab-btn[data-season-num="' + seasonNum + '"], .season-tab-btn.active') || box.querySelector(".ep-title"));
          }
          if (restoreTarget) {
            jumpSpatialFocus(restoreTarget, false);
          }
        } else if (prevFocusedInSeasonBox && !allowSeasonAutoFocus) {
          if (typeof clearAllSpatialFocusClasses === "function") clearAllSpatialFocusClasses(null);
          if (typeof currentSpatialEl !== "undefined") currentSpatialEl = null;
        }
      }
