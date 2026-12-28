      // =========================================================================
      // PERSISTENTES DIAGNOSE-LOG (D1 + Browser localStorage + KI-Analyse-Export)
      // =========================================================================
      const CLIENT_DIAG_LOG_STORAGE_KEY = "tma_import_diagnostic_logs_v1";
            let clientDiagnosticLogState = {
        logs: [],
        summaryCounts: {
          SUBREQUEST_PAUSE: 0,
          SKIPPED_HEADER: 0,
          SKIPPED_JUNK: 0
        },
        loadedFromLocal: false,
        filterStatus: "ALL",
        searchQuery: "",
        syncing: false
      };

      function loadClientDiagnosticLogsFromStorage() {
        if (clientDiagnosticLogState.loadedFromLocal) return clientDiagnosticLogState.logs;
        clientDiagnosticLogState.loadedFromLocal = true;
        try {
          const raw = localStorage.getItem(CLIENT_DIAG_LOG_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              clientDiagnosticLogState.logs = parsed
                .filter(l => l && l.status !== "SUBREQUEST_PAUSE" && l.status !== "SKIPPED_HEADER")
                .map(l => {
                  const st = String(l.status || "OK").toUpperCase();
                  if (st === "TMDB_NOT_FOUND" || st === "API_ERROR" || st === "SUBREQUEST_PAUSE") {
                    return { ...l, matchedTitle: null, tmdbId: null };
                  }
                  return l;
                })
                .slice(0, 1200);
            }
          }
        } catch (e) {}
        return clientDiagnosticLogState.logs;
      }

      let _diagLogSaveTimer = null;
      function saveClientDiagnosticLogsToStorage(immediate = true) {
        if (!immediate) {
          if (_diagLogSaveTimer) return;
          _diagLogSaveTimer = setTimeout(() => {
            _diagLogSaveTimer = null;
            try {
              localStorage.setItem(CLIENT_DIAG_LOG_STORAGE_KEY, JSON.stringify((clientDiagnosticLogState.logs || []).slice(0, 1000)));
            } catch (e) {}
          }, 900);
          return;
        }
        if (_diagLogSaveTimer) {
          clearTimeout(_diagLogSaveTimer);
          _diagLogSaveTimer = null;
        }
        try {
          localStorage.setItem(CLIENT_DIAG_LOG_STORAGE_KEY, JSON.stringify((clientDiagnosticLogState.logs || []).slice(0, 1000)));
        } catch (e) {}
      }

      function getDiagnosticLogTotalCountClient() {
        loadClientDiagnosticLogsFromStorage();
        return (clientDiagnosticLogState.logs || []).length;
      }

      function appendClientDiagnosticLogs(newEntries = [], syncToServer = true) {
        if (!Array.isArray(newEntries) || newEntries.length === 0) return;
        loadClientDiagnosticLogsFromStorage();
        if (!clientDiagnosticLogState.summaryCounts) {
          clientDiagnosticLogState.summaryCounts = { SUBREQUEST_PAUSE: 0, SKIPPED_HEADER: 0, SKIPPED_JUNK: 0 };
        }
        const existingByKey = new Map();
        (clientDiagnosticLogState.logs || []).forEach((l) => {
          const k = String(l.msgId || "") + "|" + String(l.fileName || "");
          if (!existingByKey.has(k)) existingByKey.set(k, l);
        });
        const added = [];
        const prepended = [];
        for (const raw of newEntries) {
          if (!raw) continue;
          const rawMsgVal = raw.msgId ?? raw.msg_id ?? null;
          const normMsgId = (rawMsgVal !== null && rawMsgVal !== "" && Number.isFinite(Number(rawMsgVal)) && Number(rawMsgVal) > 0)
            ? Number(rawMsgVal)
            : null;
          const rawStatusUp = String(raw.status || "OK").toUpperCase();
          const normStatus = rawStatusUp === "CONFLICT_?" ? "CONFLICT" : rawStatusUp;

          // MODUL 1.2: SUBREQUEST_PAUSE und SKIPPED_HEADER NIEMALS in das entries-Array schreiben (nur in summaryCounts hochzählen!)
          if (normStatus === "SUBREQUEST_PAUSE") {
            clientDiagnosticLogState.summaryCounts.SUBREQUEST_PAUSE = (clientDiagnosticLogState.summaryCounts.SUBREQUEST_PAUSE || 0) + 1;
            continue;
          }
          if (normStatus === "SKIPPED_HEADER") {
            clientDiagnosticLogState.summaryCounts.SKIPPED_HEADER = (clientDiagnosticLogState.summaryCounts.SKIPPED_HEADER || 0) + 1;
            continue;
          }

          // MODUL 6.3: Variablen-Leck im Logger schließen! Bei TMDB_NOT_FOUND oder API_ERROR sind matchedTitle & tmdbId zwingend null!
          const isUnmatchedStatus = normStatus === "TMDB_NOT_FOUND" || normStatus === "API_ERROR" || normStatus === "SUBREQUEST_PAUSE";
          const entry = {
            id: raw.id || ("diag_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7)),
            msgId: normMsgId,
            fileName: String(raw.fileName || raw.file_name || raw.rawFileName || "Unbekannt").slice(0, 260),
            rawText: String(raw.rawText || raw.raw_text || "").slice(0, 500),
            status: normStatus,
            reviewReasonCode: raw.reviewReasonCode || raw.review_reason_code || raw.details?.reviewReasonCode || null,
            reason: String(raw.reason || "").slice(0, 360),
            detectedType: String(raw.detectedType || raw.detected_type || "auto"),
            parsedTitle: String(raw.parsedTitle || raw.parsed_title || raw.cleanTitle || ""),
            matchedTitle: isUnmatchedStatus ? null : (String(raw.matchedTitle || raw.matched_title || raw.details?.matchedTitle || "") || null),
            seasonNumber: raw.seasonNumber ?? raw.season_number ?? raw.season ?? null,
            episodeNumber: raw.episodeNumber ?? raw.episode_number ?? raw.episode ?? null,
            tmdbId: isUnmatchedStatus ? null : (raw.tmdbId ?? raw.tmdb_id ?? null),
            details: raw.details && typeof raw.details === "object" ? raw.details : null,
            rawEntry: raw.rawEntry || raw.details?.rawEntry || (raw.raw_entry_json ? (() => { try { return JSON.parse(raw.raw_entry_json); } catch (_) { return null; } })() : null),
            createdAt: Number(raw.createdAt || raw.created_at || Date.now())
          };
          const dedupeKey = String(entry.msgId || "") + "|" + entry.fileName;
          const existingRef = existingByKey.get(dedupeKey);
          if (existingRef) {
            Object.assign(existingRef, entry, {
              matchedTitle: isUnmatchedStatus ? null : (entry.matchedTitle || existingRef.matchedTitle || null),
              tmdbId: isUnmatchedStatus ? null : (entry.tmdbId ?? existingRef.tmdbId ?? null)
            });
            added.push(existingRef);
          } else {
            existingByKey.set(dedupeKey, entry);
            prepended.push(entry);
            added.push(entry);
          }
        }
        if (prepended.length > 0) {
          clientDiagnosticLogState.logs = [...prepended.reverse(), ...(clientDiagnosticLogState.logs || [])];
        }
        // Fehler-Priorität im Log-Buffer – OK und SKIPPED_DUPLICATE dürfen niemals echte Problem-Einträge verdrängen
        if (clientDiagnosticLogState.logs.length > 1200) {
          const priorityProblemLogs = [];
          const routineLogs = [];
          for (const l of clientDiagnosticLogState.logs) {
            const st = String(l.status || "OK").toUpperCase();
            if (st === "OK" || st === "SKIPPED_DUPLICATE") {
              routineLogs.push(l);
            } else {
              priorityProblemLogs.push(l);
            }
          }
          const remainingSlots = Math.max(0, 1200 - priorityProblemLogs.length);
          clientDiagnosticLogState.logs = [
            ...priorityProblemLogs.slice(0, 1200),
            ...routineLogs.slice(0, remainingSlots)
          ];
        }
        const isImportActivelyRunning = Boolean(typeof backupImportJob !== "undefined" && backupImportJob && backupImportJob.running);
        const canSyncDiagToServer = Boolean(
          syncToServer &&
          added.length > 0 &&
          !isImportActivelyRunning &&
          state.isAuthenticated &&
          state.authUser?.isAdmin &&
          !(typeof getClientWorkerCircuitState === "function" && getClientWorkerCircuitState().cooldownUntil > Date.now())
        );
        saveClientDiagnosticLogsToStorage(Boolean(syncToServer && !isImportActivelyRunning));
        if (canSyncDiagToServer) {
          apiFetchJson(API_BASE + "/admin/import-logs", {
            method: "POST",
            noRetry: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "append", logs: added.slice(0, 120) })
          }).catch(() => {});
        }
      }

      async function syncDiagnosticLogsFromD1Client(silent = false) {
        loadClientDiagnosticLogsFromStorage();
        if (clientDiagnosticLogState.syncing) return;
        clientDiagnosticLogState.syncing = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/import-logs?limit=600");
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            if (!silent) showHudToast("⛔ Diagnose-Logs abgelehnt (HTTP " + (r._httpStatus || 403) + "): " + (r.error || "Sitzung abgelaufen."));
          } else if (r && r.ok && Array.isArray(r.logs)) {
            appendClientDiagnosticLogs(r.logs, false);
          } else if (!silent && r && r.ok === false) {
            showHudToast("⚠️ " + (r.error || "Diagnose-Logs konnten nicht synchronisiert werden."));
          }
        } catch (e) {
          if (!silent) showHudToast("⚠️ Fehler beim Laden der Diagnose-Logs.");
        } finally {
          clientDiagnosticLogState.syncing = false;
        }
        if (state.adminTab === "diaglog") loadAdminPanelView();
        else if (backupImportJob.activeSubTab === "diaglog") renderBackupImportBoxDom();
      }

      function setDiagLogFilterClient(statusVal) {
        clientDiagnosticLogState.filterStatus = statusVal || "ALL";
        refreshDiagnosticLogMountDom();
      }

      function setDiagLogSearchClient(qVal) {
        clientDiagnosticLogState.searchQuery = String(qVal || "");
        refreshDiagnosticLogMountDom(true);
      }

      function refreshDiagnosticLogMountDom(preserveSearchFocus = false) {
        const oldSearchInp = document.getElementById("diagLogSearchInp");
        const hadFocus = Boolean(preserveSearchFocus || (oldSearchInp && document.activeElement === oldSearchInp));
        const selStart = oldSearchInp && typeof oldSearchInp.selectionStart === "number" ? oldSearchInp.selectionStart : null;
        const selEnd = oldSearchInp && typeof oldSearchInp.selectionEnd === "number" ? oldSearchInp.selectionEnd : null;
        const mount = document.getElementById("diagLogStandaloneMount");
        const prevSpatialEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : null;
        const prevFocusedInsideId = (mount && prevSpatialEl && mount.contains(prevSpatialEl) && prevSpatialEl.id)
          ? prevSpatialEl.id
          : ((mount && document.activeElement && mount.contains(document.activeElement) && document.activeElement.id) ? document.activeElement.id : "");
        if (mount) {
          tpReplaceOuterSafeTemplateClient(mount, renderImportDiagnosticLogBoxHtml());
        } else {
          renderBackupImportBoxDom();
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowDiagAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (hadFocus) {
          const nextSearchInp = document.getElementById("diagLogSearchInp");
          if (nextSearchInp) {
            if (allowDiagAutoFocus && typeof jumpSpatialFocus === "function") jumpSpatialFocus(nextSearchInp, false);
            try { nextSearchInp.focus({ preventScroll: true }); } catch (_e) {}
            if (selStart !== null && selEnd !== null && typeof nextSearchInp.setSelectionRange === "function") {
              try { nextSearchInp.setSelectionRange(selStart, selEnd); } catch (_e) {}
            }
          }
        } else if (prevFocusedInsideId && allowDiagAutoFocus) {
          const restoredEl = document.getElementById(prevFocusedInsideId);
          if (restoredEl && typeof jumpSpatialFocus === "function") {
            jumpSpatialFocus(restoredEl, false);
          }
        } else if (!allowDiagAutoFocus && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      let adminDiagMutationInFlight = false;

      async function clearAllDiagnosticLogsClient() {
        if (adminDiagMutationInFlight) {
          showHudToast("⏳ Diagnose-Aktion läuft bereits...");
          return;
        }
        adminDiagMutationInFlight = true;
        try {
          const ok = await showCustomConfirm("Diagnose-Log in D1 und im Browser wirklich komplett leeren?", "🗑️ Logs leeren");
          if (!ok) return;
          setBusyState(true, "🗑️ Leere Diagnose-Logs in D1...");
          const r = await apiFetchJson(API_BASE + "/admin/import-logs", {
            method: "POST",
            noRetry: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "clear" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ Diagnose-Logs konnten nicht geleert werden: " + (r?.error || "Serverfehler"));
            return;
          }
          clientDiagnosticLogState.logs = [];
          clientDiagnosticLogState.summaryCounts = { SUBREQUEST_PAUSE: 0, SKIPPED_HEADER: 0, SKIPPED_JUNK: 0 };
          saveClientDiagnosticLogsToStorage();
          showHudToast("🗑️ Diagnose-Logs geleert");
          refreshDiagnosticLogMountDom();
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Leeren der Diagnose-Logs: " + (err?.message || "unbekannt"));
        } finally {
          adminDiagMutationInFlight = false;
          setBusyState(false);
        }
      }

      let rehealConflictsInFlight = false;

      async function rehealOldConflictsWithNewPipelineClient() {
        if (rehealConflictsInFlight) {
          showHudToast("⏳ Konflikt-Nachprüfung läuft bereits...");
          return;
        }
        rehealConflictsInFlight = true;
        loadClientDiagnosticLogsFromStorage();
        const openProblems = (clientDiagnosticLogState.logs || []).filter(l => {
          const st = String(l.status || "").toUpperCase();
          return st === "TMDB_NOT_FOUND" || st === "CONFLICT" || st === "CONFLICT_?";
        });
        setBusyState(true, "🩺 Prüfe offene Konflikte & TMDB_NOT_FOUND mit der neuen Modul 1-6 Pipeline...");
        try {
          let totalChecked = 0;
          let totalHealed = 0;
          let cursor = 0;
          let firstErrorMsg = "";
          const maxRounds = 5;
          for (let round = 0; round < maxRounds; round++) {
            const slice = openProblems.slice(cursor, cursor + 10);
            const r = await apiFetchJson(API_BASE + "/admin/reheal-conflicts", {
              method: "POST",
              noRetry: true,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                limit: 10,
                items: slice.length > 0 ? slice : undefined
              })
            });
            if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
              firstErrorMsg = "Zugriff abgelehnt (HTTP " + (r._httpStatus || 403) + "): " + (r.error || "Sitzung abgelaufen.");
              break;
            }
            if (!r || !r.ok) {
              firstErrorMsg = r?.error || "Serverfehler bei der Konflikt-Nachprüfung";
              break;
            }
            totalChecked += Number(r.checkedCount || 0);
            totalHealed += Number(r.healedCount || 0);
            if (Array.isArray(r.healedItems) && r.healedItems.length > 0) {
              for (const healed of r.healedItems) {
                const target = (clientDiagnosticLogState.logs || []).find(
                  l => (healed.msgId && Number(l.msgId) === Number(healed.msgId)) || (healed.fileName && l.fileName === healed.fileName)
                );
                if (target) {
                  target.status = "OK";
                  target.tmdbId = healed.tmdbId;
                  target.matchedTitle = healed.matchedTitle || healed.parsedTitle || "";
                  target.reason = "Automatisch geheilt (Neue Pipeline) → " + (healed.matchedTitle || healed.parsedTitle) + " (#" + healed.tmdbId + ")";
                }
              }
              saveClientDiagnosticLogsToStorage();
            }
            cursor += 10;
            if (!r.remainingCount || slice.length < 10 || cursor >= openProblems.length) break;
          }
          clearClientMediaCaches();
          refreshDiagnosticLogMountDom();
          if (firstErrorMsg && totalChecked === 0) {
            showHudToast("⚠️ Konflikt-Nachprüfung fehlgeschlagen: " + firstErrorMsg);
          } else {
            showHudToast("🩺 Nachprüfung abgeschlossen: " + totalHealed + " von " + totalChecked + " geprüften Konflikten automatisch geheilt" + (firstErrorMsg ? (" (Hinweis: " + firstErrorMsg + ")") : "!"));
          }
        } catch (e) {
          showHudToast("⚠️ Fehler bei der Konflikt-Nachprüfung: " + (e?.message || "Unbekannt"));
        } finally {
          rehealConflictsInFlight = false;
          setBusyState(false);
        }
      }

      async function exportDiagnosticLogsForAiClient(onlyProblems = true) {
        loadClientDiagnosticLogsFromStorage();
        const all = (clientDiagnosticLogState.logs || []).filter(l => l && l.status !== "SUBREQUEST_PAUSE" && l.status !== "SKIPPED_HEADER");
        const sc = clientDiagnosticLogState.summaryCounts || {};
        // Echte Problem-Einträge haben im Export-Buffer immer Vorrang vor OK und SKIPPED_DUPLICATE
        const priorityProblems = all.filter(l => l.status !== "OK" && l.status !== "SKIPPED_DUPLICATE");
        const routineItems = all.filter(l => l.status === "OK" || l.status === "SKIPPED_DUPLICATE");
        const orderedList = onlyProblems
          ? priorityProblems
          : [...priorityProblems, ...routineItems];
        const payload = {
          exportedAt: new Date().toISOString(),
          totalLogs: all.length,
          exportedCount: Math.min(250, orderedList.length),
          summaryCounts: {
            OK: all.filter(l => l.status === "OK").length,
            SKIPPED_JUNK: Math.max(Number(sc.SKIPPED_JUNK || 0), all.filter(l => l.status === "SKIPPED_JUNK").length),
            SKIPPED_HEADER: Number(sc.SKIPPED_HEADER || 0),
            SKIPPED_DUPLICATE: all.filter(l => l.status === "SKIPPED_DUPLICATE").length,
            TMDB_NOT_FOUND: all.filter(l => l.status === "TMDB_NOT_FOUND").length,
            CONFLICT: all.filter(l => l.status === "CONFLICT_?" || l.status === "CONFLICT").length,
            SUBREQUEST_PAUSE: Number(sc.SUBREQUEST_PAUSE || 0),
            API_ERROR: all.filter(l => l.status === "API_ERROR").length
          },
          entries: orderedList.slice(0, 250).map(l => {
            const st = l.status === "CONFLICT_?" ? "CONFLICT" : l.status;
            const isUnmatched = st === "TMDB_NOT_FOUND" || st === "API_ERROR" || st === "SUBREQUEST_PAUSE";
            return {
              msgId: l.msgId !== null && l.msgId !== undefined ? Number(l.msgId) : null,
              status: st,
              detectedType: l.detectedType,
              fileName: l.fileName,
              parsedTitle: l.parsedTitle,
              matchedTitle: isUnmatched ? null : (l.matchedTitle || null),
              season: l.seasonNumber,
              episode: l.episodeNumber,
              tmdbId: isUnmatched ? null : (l.tmdbId ?? null),
              reason: l.reason,
              rawText: (l.rawText || "").slice(0, 220)
            };
          })
        };
        const jsonText = JSON.stringify(payload, null, 2);
        try {
          await navigator.clipboard.writeText(jsonText);
          showHudToast("📋 Diagnose-JSON (" + payload.exportedCount + " Einträge, Fehler-Priorität aktiv) in die Zwischenablage kopiert!");
        } catch (e) {
          const blob = new Blob([jsonText], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "diagnose-log-ki-export.json";
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          setTimeout(() => {
            try { a.remove(); } catch (_re) {}
            try { URL.revokeObjectURL(url); } catch (_ue) {}
          }, 1500);
          showHudToast("💾 Diagnose-Log als JSON-Datei heruntergeladen!");
        }
      }

      async function quickAssignDiagLogEntryClient(diagIdx) {
        if (adminDiagMutationInFlight) {
          showHudToast("⏳ Diagnose-Aktion läuft bereits...");
          return;
        }
        loadClientDiagnosticLogsFromStorage();
        const item = clientDiagnosticLogState.logs[diagIdx];
        if (!item) return;
        const tmdbInp = document.getElementById("diagFixTmdb_" + diagIdx);
        const typeSel = document.getElementById("diagFixType_" + diagIdx);
        const sInp = document.getElementById("diagFixSeason_" + diagIdx);
        const eInp = document.getElementById("diagFixEp_" + diagIdx);
        const newTmdbId = Number((tmdbInp?.value ?? "").trim());
        const newTypeCode = typeSel?.value === "s" ? "s" : "m";
        const rawSeasonStr = (sInp?.value ?? "").trim();
        const rawEpStr = (eInp?.value ?? "").trim();
        const sNum = rawSeasonStr !== "" ? Number(rawSeasonStr) : Number(item.seasonNumber ?? 1);
        const eNum = rawEpStr !== "" ? Number(rawEpStr) : Number(item.episodeNumber ?? 1);
        if (!Number.isSafeInteger(newTmdbId) || newTmdbId <= 0) {
          showHudToast("⚠️ Bitte eine gültige positive TMDb-ID eingeben!");
          return;
        }
        if (newTypeCode === "s" && (!Number.isInteger(sNum) || sNum < 0 || !Number.isInteger(eNum) || eNum < 1)) {
          showHudToast("⚠️ Bitte gültige Staffel (>= 0) und Folge (>= 1) eingeben!");
          return;
        }
        adminDiagMutationInFlight = true;
        setBusyState(true, "🔧 Weise Eintrag direkt TMDb #" + newTmdbId + " zu...");
        try {
          const rawEntry = item.rawEntry && typeof item.rawEntry === "object"
            ? { ...item.rawEntry }
            : {
                filename: item.fileName,
                raw_file_name: item.fileName,
                raw_text: item.rawText,
                msg_id: item.msgId,
                message_id: item.msgId
              };
          if (newTypeCode === "s") {
            rawEntry.season = sNum;
            rawEntry.episode = eNum;
            rawEntry.isSeries = true;
          }
          const r = await apiFetchJson(API_BASE + "/admin/remap-import-item", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              newTmdbId,
              newTypeCode,
              msgId: item.msgId || null,
              oldTmdbId: item.tmdbId || null,
              oldTypeCode: item.detectedType === "series" ? "s" : "m",
              targetChatId: backupImportJob.targetPlaylistChatId || chatId,
              playlistFolderId: backupImportJob.playlistFolderId || null,
              playlistMode: backupImportJob.playlistMode || "both",
              rawEntry
            })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (r && r.ok) {
            item.status = "OK";
            item.tmdbId = newTmdbId;
            item.matchedTitle = r.matchedItem?.matchedTitle || r.matchedItem?.cleanTitle || "";
            item.detectedType = newTypeCode === "s" ? "series" : "movie";
            item.seasonNumber = newTypeCode === "s" ? sNum : null;
            item.episodeNumber = newTypeCode === "s" ? eNum : null;
            item.reason = "Manuell im Diagnose-Log zugewiesen → " + (r.matchedItem?.cleanTitle || ("TMDb #" + newTmdbId));
            saveClientDiagnosticLogsToStorage();
            await apiFetchJson(API_BASE + "/admin/import-logs", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "resolve",
                id: item.id,
                msgId: item.msgId,
                tmdbId: newTmdbId,
                reason: item.reason
              })
            }).catch(() => {});
            clearClientMediaCaches();
            showHudToast("✅ Erfolgreich verknüpft: " + (r.matchedItem?.cleanTitle || ("TMDb #" + newTmdbId)));
            refreshDiagnosticLogMountDom();
          } else {
            showHudToast("⚠️ " + (r?.error || "Zuweisung fehlgeschlagen"));
          }
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler bei der Zuweisung: " + (err?.message || "unbekannt"));
        } finally {
          adminDiagMutationInFlight = false;
          setBusyState(false);
        }
      }

      function renderImportDiagnosticLogBoxHtml() {
        loadClientDiagnosticLogsFromStorage();
        const logs = (clientDiagnosticLogState.logs || []).filter(l => l && l.status !== "SUBREQUEST_PAUSE" && l.status !== "SKIPPED_HEADER");
        const sc = clientDiagnosticLogState.summaryCounts || {};
        const fStatus = clientDiagnosticLogState.filterStatus || "ALL";
        const q = (clientDiagnosticLogState.searchQuery || "").trim().toLowerCase();

        const counts = {
          ALL: logs.length,
          OK: 0,
          SKIPPED_JUNK: 0,
          SKIPPED_HEADER: Number(sc.SKIPPED_HEADER || 0),
          SKIPPED_DUPLICATE: 0,
          SKIPPED_PRERELEASE: 0,
          TMDB_NOT_FOUND: 0,
          CONFLICT: 0,
          SUBREQUEST_PAUSE: Number(sc.SUBREQUEST_PAUSE || 0),
          API_ERROR: 0
        };
        for (const l of logs) {
          const st = String(l.status || "OK");
          if (st === "CONFLICT_?" || st === "CONFLICT") counts.CONFLICT++;
          else if (counts[st] !== undefined) counts[st]++;
        }

        const filtered = logs.filter((l) => {
          const st = String(l.status || "OK");
          if (fStatus === "PROBLEMS") {
            if (st === "OK" || st === "SKIPPED_DUPLICATE") return false;
          } else if (fStatus === "CONFLICT") {
            if (st !== "CONFLICT_?" && st !== "CONFLICT") return false;
          } else if (fStatus !== "ALL" && st !== fStatus) {
            return false;
          }
          if (q) {
            const hay = (String(l.msgId || "") + " " + String(l.fileName || "") + " " + String(l.parsedTitle || "") + " " + String(l.matchedTitle || "") + " " + String(l.reason || "") + " " + String(l.rawText || "")).toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const statusBadgeMap = {
          OK: { bg: "rgba(16,185,129,0.2)", col: "#34d399", label: "🟢 OK" },
          SKIPPED_JUNK: { bg: "rgba(148,163,184,0.2)", col: "#94a3b8", label: "🗑️ SKIPPED_JUNK" },
          SKIPPED_HEADER: { bg: "rgba(56,189,248,0.2)", col: "#38bdf8", label: "📌 SKIPPED_HEADER" },
          SKIPPED_DUPLICATE: { bg: "rgba(167,139,250,0.2)", col: "#a78bfa", label: "♻️ SKIPPED_DUPLICATE" },
          SKIPPED_PRERELEASE: { bg: "rgba(245,158,11,0.22)", col: "#fbbf24", label: "⚠️ SKIPPED_PRERELEASE" },
          TMDB_NOT_FOUND: { bg: "rgba(239,68,68,0.25)", col: "#f87171", label: "❌ TMDB_NOT_FOUND" },
          "CONFLICT_?": { bg: "rgba(245,158,11,0.25)", col: "#fbbf24", label: "⚠️ CONFLICT" },
          CONFLICT: { bg: "rgba(245,158,11,0.25)", col: "#fbbf24", label: "⚠️ CONFLICT" },
          SUBREQUEST_PAUSE: { bg: "rgba(59,130,246,0.25)", col: "#60a5fa", label: "🛡️ SUBREQUEST_PAUSE" },
          API_ERROR: { bg: "rgba(239,68,68,0.25)", col: "#fca5a5", label: "🔥 API_ERROR" }
        };

        return '<div id="diagLogStandaloneMount" style="background:#101016;border:1px solid rgba(56,189,248,0.35);border-radius:10px;padding:12px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
            '<div>' +
              '<div style="font-size:14px;font-weight:900;color:#fff">🛠️ Persistentes Import-Diagnose-Log (D1 + Browser)</div>' +
              '<div style="font-size:11.5px;color:#94a3b8">Lückenlose Nachverfolgung jeder Message-ID inkl. Grund, Typ-Weiche, Subrequest-Guard & Direkt-Korrektur</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn green" onclick="rehealOldConflictsWithNewPipelineClient()" title="Prüft alle offenen TMDB_NOT_FOUND & CONFLICT Einträge mit der neuen Modul 1-6 Pipeline nach">🩺 Alt-Konflikte mit neuer Pipeline prüfen</button>' +
              '<button type="button" class="btn" style="background:rgba(168,85,247,0.22);border:1px solid rgba(168,85,247,0.55);color:#e9d5ff" onclick="startManualNoTmdbQueueModeClient(\\'diag\\')" title="Öffnet alle offenen Nicht-erkannt-Treffer nacheinander im 900M-Modal">✨ Queue-Modus (900M-ID)</button>' +
              '<button type="button" class="btn amber" onclick="exportDiagnosticLogsForAiClient(true)">📋 Fehler-Log für KI kopieren</button>' +
              '<button type="button" class="btn blue" onclick="exportDiagnosticLogsForAiClient(false)">📋 Komplettes Log kopieren</button>' +
              '<button type="button" class="btn" onclick="syncDiagnosticLogsFromD1Client(false)">🔄 Aus D1 laden</button>' +
              '<button type="button" class="btn danger" onclick="clearAllDiagnosticLogsClient()">🗑️ Logs leeren</button>' +
            '</div>' +
          '</div>' +

          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;margin-bottom:10px;font-size:11.5px">' +
            '<div onclick="setDiagLogFilterClient(\\'ALL\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'ALL' ? 'rgba(56,189,248,0.22)' : '#181822') + ';border:1px solid rgba(255,255,255,0.1)">📋 Gesamt: <b>' + counts.ALL + '</b></div>' +
            '<div onclick="setDiagLogFilterClient(\\'PROBLEMS\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'PROBLEMS' ? 'rgba(245,158,11,0.22)' : '#181822') + ';border:1px solid rgba(245,158,11,0.35)">🚨 Alle Hinweise/Fehler: <b style="color:#fbbf24">' + (counts.ALL - counts.OK - counts.SKIPPED_DUPLICATE) + '</b></div>' +
            '<div onclick="setDiagLogFilterClient(\\'OK\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'OK' ? 'rgba(16,185,129,0.22)' : '#181822') + ';border:1px solid rgba(16,185,129,0.3)">🟢 OK: <b style="color:#34d399">' + counts.OK + '</b></div>' +
            '<div onclick="setDiagLogFilterClient(\\'TMDB_NOT_FOUND\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'TMDB_NOT_FOUND' ? 'rgba(239,68,68,0.25)' : '#181822') + ';border:1px solid rgba(239,68,68,0.35)">❌ TMDB_NOT_FOUND: <b style="color:#f87171">' + counts.TMDB_NOT_FOUND + '</b></div>' +
            '<div onclick="setDiagLogFilterClient(\\'CONFLICT\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'CONFLICT' ? 'rgba(245,158,11,0.25)' : '#181822') + ';border:1px solid rgba(245,158,11,0.35)">⚠️ CONFLICT: <b style="color:#fbbf24">' + counts.CONFLICT + '</b></div>' +
            '<div style="padding:7px 9px;border-radius:6px;background:#181822;border:1px solid rgba(56,189,248,0.3)" title="Wird nur in summaryCounts gezählt und verdrängt keine Fehler im Log">📌 Header/Poster: <b style="color:#38bdf8">' + counts.SKIPPED_HEADER + '</b></div>' +
            '<div onclick="setDiagLogFilterClient(\\'SKIPPED_DUPLICATE\\')" style="cursor:pointer;padding:7px 9px;border-radius:6px;background:' + (fStatus === 'SKIPPED_DUPLICATE' ? 'rgba(167,139,250,0.22)' : '#181822') + ';border:1px solid rgba(167,139,250,0.3)">♻️ Duplikate: <b style="color:#a78bfa">' + counts.SKIPPED_DUPLICATE + '</b></div>' +
            '<div style="padding:7px 9px;border-radius:6px;background:#181822;border:1px solid rgba(59,130,246,0.35)" title="Wird nur in summaryCounts gezählt und verdrängt keine Fehler im Log">🛡️ Subrequest-Guard: <b style="color:#60a5fa">' + counts.SUBREQUEST_PAUSE + '</b></div>' +
          '</div>' +

          '<div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
            '<input id="diagLogSearchInp" value="' + esc(clientDiagnosticLogState.searchQuery || "") + '" oninput="setDiagLogSearchClient(this.value)" placeholder="🔍 Suche nach Message-ID (z.B. 118, 303), Dateiname, Suchtitel, TMDb-Match..." style="flex:1;min-width:240px;padding:8px 10px;border-radius:6px;background:#161620;color:#fff;border:1px solid rgba(255,255,255,0.2);font-size:12px" />' +
          '</div>' +

          (filtered.length === 0 ? (
            '<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;background:#15151e;border-radius:8px">' +
              'Noch keine Einträge für diesen Filter vorhanden. Lade eine <code>result.json</code> hoch oder klicke oben auf <b>🔄 Aus D1 laden</b>.' +
            '</div>'
          ) : (
            '<div style="max-height:460px;overflow-y:auto;display:flex;flex-direction:column;gap:6px">' +
              filtered.slice(0, 180).map((item) => {
                const origIdx = (clientDiagnosticLogState.logs || []).indexOf(item);
                const badge = statusBadgeMap[item.status] || { bg: "rgba(148,163,184,0.2)", col: "#cbd5e1", label: item.status };
                const isFixable = item.status === "TMDB_NOT_FOUND" || item.status === "CONFLICT_?" || item.status === "CONFLICT" || item.status === "API_ERROR";
                const isSynthetic900m = Number(item.tmdbId || 0) >= 900000000;
                const itemReasonMeta = isFixable ? resolveClientReviewReasonMeta(item) : null;
                const seLabel = item.seasonNumber !== null && item.seasonNumber !== undefined
                  ? (' • <b style="color:#38bdf8">S' + String(item.seasonNumber).padStart(2, '0') + 'E' + String(item.episodeNumber || 1).padStart(2, '0') + '</b>')
                  : '';
                return '<div style="background:#161620;border:1px solid rgba(255,255,255,0.1);border-radius:8px;padding:9px 11px;display:flex;flex-direction:column;gap:6px">' +
                  '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">' +
                    '<div style="min-width:0;flex:1">' +
                      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                        '<span style="font-size:10.5px;font-weight:800;padding:2px 7px;border-radius:999px;background:' + badge.bg + ';color:' + badge.col + '">' + esc(badge.label) + '</span>' +
                        (itemReasonMeta ? '<span style="font-family:monospace;font-size:10px;font-weight:900;padding:2px 7px;border-radius:5px;' + itemReasonMeta.badgeStyle + '">' + itemReasonMeta.icon + ' ' + esc(itemReasonMeta.code) + '</span>' : '') +
                        (item.msgId ? '<span style="font-family:monospace;font-size:11px;background:#0f172a;color:#38bdf8;padding:2px 6px;border-radius:5px;border:1px solid rgba(56,189,248,0.3)">Msg #' + esc(item.msgId) + '</span>' : '') +
                        '<span style="font-size:11px;color:#94a3b8">[' + esc(item.detectedType || 'auto') + ']</span>' +
                        '<b style="font-size:12.5px;color:#f8fafc">' + esc(item.fileName || item.parsedTitle || 'Eintrag') + '</b>' +
                        (item.parsedTitle ? ' <span style="font-size:11px;color:#c4b5fd">🔍 Suchtitel: „' + esc(item.parsedTitle) + '“</span>' : '') +
                        (item.matchedTitle ? ' <span style="font-size:11px;color:#34d399">🎯 Match: „' + esc(item.matchedTitle) + '“</span>' : '') +
                        seLabel +
                        (item.tmdbId ? ' <span style="font-size:11px;color:' + (isSynthetic900m ? '#c4b5fd' : '#34d399') + '">(' + (isSynthetic900m ? '900M #' : 'TMDb #') + esc(item.tmdbId) + ')</span>' : '') +
                      '</div>' +
                      '<div style="font-size:11.5px;color:#cbd5e1;margin-top:3px">💬 <b>Grund:</b> ' + esc(item.reason || '–') + '</div>' +
                      (item.rawText ? '<div style="font-size:10.5px;color:#64748b;margin-top:2px;font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">📄 Roh-Text: ' + esc(item.rawText) + '</div>' : '') +
                    '</div>' +
                    (isSynthetic900m && origIdx >= 0 ? (
                      '<button type="button" class="btn blue" style="padding:4px 8px;font-size:10.5px" onclick="openManualNoTmdbConfirmForDiagItem(' + origIdx + ')">🔄 900M → TMDb migrieren</button>'
                    ) : '') +
                  '</div>' +
                  (isFixable && origIdx >= 0 ? (
                    '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:#101018;padding:7px;border-radius:6px;border:1px solid rgba(245,158,11,0.3)">' +
                      '<span style="font-size:11px;font-weight:800;color:#fbbf24">🔧 Direkt-Zuweisung:</span>' +
                      '<select id="diagFixType_' + origIdx + '" style="padding:5px 7px;border-radius:5px;background:#181824;color:#fff;border:1px solid rgba(255,255,255,0.2);font-size:11px">' +
                        '<option value="s" ' + ((item.detectedType === 'series' || (item.seasonNumber !== null && item.seasonNumber !== undefined)) ? 'selected' : '') + '>📺 Serie</option>' +
                        '<option value="m" ' + ((item.detectedType === 'movie' && (item.seasonNumber === null || item.seasonNumber === undefined)) ? 'selected' : '') + '>🎬 Film</option>' +
                      '</select>' +
                      '<input id="diagFixTmdb_' + origIdx + '" type="number" value="' + esc(item.tmdbId || '') + '" placeholder="TMDb-ID (z.B. 66732)" style="width:135px;padding:5px 7px;border-radius:5px;background:#181824;color:#fff;border:1px solid rgba(255,255,255,0.2);font-size:11px" />' +
                      '<input id="diagFixSeason_' + origIdx + '" type="number" value="' + esc(item.seasonNumber ?? 1) + '" placeholder="Staffel" style="width:68px;padding:5px 7px;border-radius:5px;background:#181824;color:#fff;border:1px solid rgba(255,255,255,0.2);font-size:11px" title="Staffel" />' +
                      '<input id="diagFixEp_' + origIdx + '" type="number" value="' + esc(item.episodeNumber || 1) + '" placeholder="Folge" style="width:68px;padding:5px 7px;border-radius:5px;background:#181824;color:#fff;border:1px solid rgba(255,255,255,0.2);font-size:11px" title="Folge" />' +
                      '<button type="button" class="btn green" style="padding:5px 9px;font-size:11px" onclick="quickAssignDiagLogEntryClient(' + origIdx + ')">💾 Jetzt verknüpfen</button>' +
                      '<button type="button" class="btn purple" style="padding:5px 9px;font-size:11px;background:rgba(168,85,247,0.22);border:1px solid rgba(168,85,247,0.55);color:#e9d5ff" onclick="openManualNoTmdbConfirmForDiagItem(' + origIdx + ')">✨ Ohne TMDb-ID bestätigen</button>' +
                    '</div>'
                  ) : '') +
                '</div>';
              }).join("") +
            '</div>'
          )) +
        '</div>';
      }

      async function startOrResumeBackupImport() {
        if (backupImportJob.running || !backupImportJob.entries.length) return;
        if (!state.isAuthenticated || !state.authUser?.isAdmin) {
          backupImportJob.authAbortError = {
            status: state.isAuthenticated ? 403 : 401,
            code: state.isAuthenticated ? "ADMIN_REQUIRED" : "AUTH_REQUIRED",
            message: state.isAuthenticated
              ? "Zugriff verweigert (HTTP 403): Dein Account hat keine Admin-Berechtigung."
              : "Nicht angemeldet (HTTP 401): Bitte zuerst als Admin einloggen.",
            telegramId: state.authUser?.telegramId || null,
            failureReason: state.isAuthenticated ? "not_in_admin_ids" : "no_credentials",
            at: Date.now()
          };
          showHudToast("⛔ Import gestoppt: " + backupImportJob.authAbortError.message);
          renderBackupImportBoxDom();
          return;
        }
        const activeChan = backupImportJob.verifiedChannelId || getSavedVerifiedChannelIdClient();
        if (!activeChan || (!activeChan.startsWith("-100") && !activeChan.startsWith("@"))) {
          showHudToast("⛔ Import gesperrt: Bitte zuerst oben in Schritt 1 die Kanal-ID (-100...) prüfen!");
          return;
        }
        backupImportJob.verifiedChannelId = activeChan;
        backupImportJob.authAbortError = null;
        backupImportJob.circuitBreakerNotice = null;
        backupImportJob.overloadStreak = 0;
        backupImportJob._zeroProgressStreak = 0;

        const inpEl = document.getElementById("backupPlaylistNameInp");
        if ( inpEl && inpEl.value.trim()) {
          backupImportJob.customPlaylistName = inpEl.value.trim().slice(0, 48);
        }
        // MODUL 6.3 + MODUL 1.1: Bei einem neuen Import ab Index 0 alte Logs & processedMsgIds sauber zurücksetzen
        if (backupImportJob.cursor === 0 && !backupImportJob._freshLogsResetDone) {
          backupImportJob._freshLogsResetDone = true;
          backupImportJob._processedMsgIds = new Set();
          clientDiagnosticLogState.logs = [];
          clientDiagnosticLogState.summaryCounts = { SUBREQUEST_PAUSE: 0, SKIPPED_HEADER: 0, SKIPPED_JUNK: 0 };
          saveClientDiagnosticLogsToStorage();
        }
        if (!(backupImportJob._processedMsgIds instanceof Set)) {
          backupImportJob._processedMsgIds = new Set();
        }
        backupImportJob.running = true;
        backupImportJob.paused = false;
        if (!backupImportJob.startedAt) backupImportJob.startedAt = Date.now();
        renderBackupImportBoxDom();

        const DEFAULT_BATCH_SIZE = getEffectiveImportBatchSizeClient();
        if (!backupImportJob.cursorRetries) backupImportJob.cursorRetries = {};

        const pushRecentImportLog = (msg) => {
          if (!msg) return;
          if (!Array.isArray(backupImportJob.recentLog)) backupImportJob.recentLog = [];
          backupImportJob.recentLog.push(String(msg));
          if (backupImportJob.recentLog.length > 160) {
            backupImportJob.recentLog = backupImportJob.recentLog.slice(-140);
          }
        };

        const trimClientResolvedTitlesCacheIfNeeded = () => {
          const cacheObj = backupImportJob.resolvedTitlesCache;
          if (!cacheObj || typeof cacheObj !== "object") return;
          const keys = Object.keys(cacheObj);
          if (keys.length <= 4500) return;
          const removeCount = keys.length - 3500;
          for (let i = 0; i < removeCount; i++) {
            delete cacheObj[keys[i]];
          }
        };

        const abortBackupImportOnAuthError = (httpStatus, serverRes, contextLabel) => {
          const st = Number(httpStatus || serverRes?._httpStatus || 403);
          const diag = serverRes?.diagnostics || {};
          const msg = String(
            serverRes?.error ||
            (st === 401
              ? "Sitzung abgelaufen oder nicht authentifiziert (HTTP 401)."
              : "Zugriff verweigert: Keine Admin-Berechtigung (HTTP 403).")
          );
          backupImportJob.running = false;
          backupImportJob.paused = true;
          backupImportJob.authAbortError = {
            status: st,
            code: serverRes?.code || (st === 401 ? "AUTH_REQUIRED" : "ADMIN_REQUIRED"),
            message: msg,
            telegramId: diag.telegramId || state.authUser?.telegramId || null,
            failureReason: diag.authFailureReason || serverRes?.code || "",
            context: contextLabel || "import-batch",
            at: Date.now()
          };
          backupImportJob.currentBatchModeLabel = "⛔ Gestoppt (HTTP " + st + " Auth-Fehler)";
          backupImportJob.currentBatchModeColor = "#ef4444";
          pushRecentImportLog(
            "⛔ IMPORT SOFORT GESTOPPT (HTTP " + st + " bei " + (contextLabel || "import-batch") + "): " + msg +
            (backupImportJob.authAbortError.telegramId ? (" [Telegram-ID: " + backupImportJob.authAbortError.telegramId + "]") : "") +
            " – keine weiteren Anfragen gesendet."
          );
          // Checkpoint NUR lokal speichern (kein Server-POST auf /admin/import-checkpoint!)
          saveBackupCheckpointClient(false);
          showHudToast("⛔ Import abgebrochen (HTTP " + st + "): " + msg);
          renderBackupImportBoxDom();
        };

        const sleepWithImportCountdown = async (totalMs, labelPrefix) => {
          const endAt = Date.now() + Math.max(400, Number(totalMs || 0));
          while (backupImportJob.running && !backupImportJob.paused) {
            const remMs = endAt - Date.now();
            if (remMs <= 0) break;
            backupImportJob.currentBatchModeLabel = labelPrefix + " (" + Math.ceil(remMs / 1000) + "s)";
            backupImportJob.currentBatchModeColor = "#f59e0b";
            renderBackupImportBoxDom();
            await new Promise(res => setTimeout(res, Math.min(500, remMs)));
          }
        };

        const isolateFailedEntryAtCursor = (reasonMsg, targetRelOffset = 0) => {
          const safeOffset = Math.max(0, Number(targetRelOffset || 0));
          const badIdx = backupImportJob.cursor + safeOffset;
          const badEntry = backupImportJob.entries[badIdx] || {};
          const rawLabel = typeof badEntry === "string"
            ? badEntry
            : (badEntry.rawInput || badEntry.filename || badEntry.file_name || badEntry.cleanTitle || ("Eintrag #" + (badIdx + 1)));
          const fallbackItem = {
            id: "rev_" + badIdx + "_" + Date.now(),
            rawInput: String(rawLabel),
            rawEntry: typeof badEntry === "object" ? badEntry : { filename: String(rawLabel) },
            status: "failed",
            ingestStatus: "failed",
            isUncertain: true,
            confidence: 0,
            typeCode: badEntry.isSeries ? "s" : "m",
            tmdbId: null,
            cleanTitle: badEntry.cleanTitle || String(rawLabel),
            year: badEntry.year || "k.A.",
            poster: "",
            quality: badEntry.quality || "1080p",
            codec: badEntry.codec || "x264",
            part: badEntry.part || null,
            season: (badEntry.season !== undefined && badEntry.season !== null) ? badEntry.season : null,
            episode: badEntry.episode || null,
            metadataSource: "Prüfung",
            reviewReasonCode: "API_ERROR",
            errorReason: "Nach Wiederholungsversuch isoliert: " + String(reasonMsg || "Unbekannter Fehler"),
            reason: "Nach Wiederholungsversuch isoliert: " + String(reasonMsg || "Unbekannter Fehler"),
            msgId: (badEntry.msg_id || badEntry.messageId || badEntry.message_id) ? Number(badEntry.msg_id || badEntry.messageId || badEntry.message_id) : null,
            messageLink: badEntry.message_link || badEntry.messageLink || "",
            rawFileName: badEntry.raw_file_name || badEntry.file_name || String(rawLabel),
            rawText: badEntry.raw_text || badEntry.rawText || "",
            sourceUsed: badEntry.source_used || "file_name",
            languages: badEntry.languages || ["de"],
            prevMessages: Array.isArray(badEntry.prev_messages || badEntry.prevMessages) ? (badEntry.prev_messages || badEntry.prevMessages) : [],
            candidates: []
          };
          backupImportJob.reviewItems.push(fallbackItem);
          backupImportJob.failedCount += 1;
          delete backupImportJob.cursorRetries[backupImportJob.cursor];
          backupImportJob.cursor += (safeOffset + 1);
          appendClientDiagnosticLogs([{
            msgId: fallbackItem.msgId,
            fileName: fallbackItem.rawFileName,
            rawText: fallbackItem.rawText,
            status: "API_ERROR",
            reviewReasonCode: "API_ERROR",
            reason: "Nach Wiederholungsversuch isoliert: " + String(reasonMsg || "Unbekannter Fehler"),
            detectedType: fallbackItem.typeCode === "s" ? "series" : "movie",
            parsedTitle: fallbackItem.cleanTitle,
            matchedTitle: null,
            seasonNumber: fallbackItem.season,
            episodeNumber: fallbackItem.episode,
            tmdbId: null,
            rawEntry: fallbackItem.rawEntry
          }], false);
          saveBackupCheckpointClient(false);
          const isOutdatedWorkerErr = String(reasonMsg || "").includes("normalizeCompareString") || String(reasonMsg || "").includes("externalFallbackCache");
          pushRecentImportLog(
            "⚠️ Eintrag #" + (badIdx + 1) + " (" + String(rawLabel).slice(0, 36) + ") zur Prüfung isoliert" +
            (isOutdatedWorkerErr ? " [Hinweis: Bitte aktualisierte worker.js in Cloudflare deployen!]" : "") +
            " – fahre bei #" + backupImportJob.cursor + " fort."
          );
        };

        if (!backupImportJob.resolvedTitlesCache || typeof backupImportJob.resolvedTitlesCache !== "object") {
          backupImportJob.resolvedTitlesCache = {};
        }
        if (!(backupImportJob._knownD1FileIds instanceof Set)) {
          backupImportJob._knownD1FileIds = new Set();
        }
        if (!(backupImportJob._knownD1Fingerprints instanceof Set)) {
          backupImportJob._knownD1Fingerprints = new Set();
        }
        if (!(backupImportJob._knownD1FileToTmdb instanceof Map)) {
          backupImportJob._knownD1FileToTmdb = new Map();
        }
        if (!(backupImportJob._knownD1FpToTmdb instanceof Map)) {
          backupImportJob._knownD1FpToTmdb = new Map();
        }
        if (!(backupImportJob._tmdbCatalogByRef instanceof Map)) {
          backupImportJob._tmdbCatalogByRef = new Map();
        }
        if (!(backupImportJob._pendingBothModePlaylistLinks instanceof Map)) {
          backupImportJob._pendingBothModePlaylistLinks = new Map();
        }

        // IndexedDB-Helfer für persistenten, speichereffizienten D1-Katalog Pre-Seed Cache im Browser (spart 1-2 MB + Full-Table-Scans bei jedem Neustart!)
        const PRESEED_IDB_NAME = "teleport_tma_cache_v1";
        const PRESEED_IDB_STORE = "kv";
        const PRESEED_IDB_KEY = "catalog_preseed_v2";
        const openPreseedIdb = () => new Promise((resolve) => {
          try {
            if (typeof indexedDB === "undefined") { resolve(null); return; }
            const req = indexedDB.open(PRESEED_IDB_NAME, 1);
            req.onupgradeneeded = () => {
              try {
                const db = req.result;
                if (!db.objectStoreNames.contains(PRESEED_IDB_STORE)) {
                  db.createObjectStore(PRESEED_IDB_STORE);
                }
              } catch (e) {}
            };
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          } catch (e) {
            resolve(null);
          }
        });
        const readPreseedIdb = async () => {
          const db = await openPreseedIdb();
          if (!db) return null;
          return await new Promise((resolve) => {
            try {
              const tx = db.transaction(PRESEED_IDB_STORE, "readonly");
              const req = tx.objectStore(PRESEED_IDB_STORE).get(PRESEED_IDB_KEY);
              req.onsuccess = () => { try { db.close(); } catch (e) {} resolve(req.result || null); };
              req.onerror = () => { try { db.close(); } catch (e) {} resolve(null); };
            } catch (e) {
              try { db.close(); } catch (e2) {}
              resolve(null);
            }
          });
        };
        const writePreseedIdb = async (snapshotObj) => {
          const db = await openPreseedIdb();
          if (!db || !snapshotObj) return false;
          return await new Promise((resolve) => {
            try {
              const tx = db.transaction(PRESEED_IDB_STORE, "readwrite");
              tx.objectStore(PRESEED_IDB_STORE).put(snapshotObj, PRESEED_IDB_KEY);
              tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(true); };
              tx.onerror = () => { try { db.close(); } catch (e) {} resolve(false); };
            } catch (e) {
              try { db.close(); } catch (e2) {}
              resolve(false);
            }
          });
        };
        let _persistPreseedIdbTimer = null;
        const schedulePersistPreseedIdb = (overrideVersion = null) => {
          if (overrideVersion) backupImportJob._preseedCatalogVersion = String(overrideVersion);
          if (_persistPreseedIdbTimer) return;
          _persistPreseedIdbTimer = setTimeout(() => {
            _persistPreseedIdbTimer = null;
            try {
              const itemsArr = Array.from(backupImportJob._tmdbCatalogByRef.values()).slice(-8000);
              const fileIdsArr = Array.from(backupImportJob._knownD1FileIds).slice(-14000);
              const fpsArr = Array.from(backupImportJob._knownD1Fingerprints).slice(-14000);
              const fileMapArr = Array.from(backupImportJob._knownD1FileToTmdb.entries()).slice(-14000);
              const fpMapArr = Array.from(backupImportJob._knownD1FpToTmdb.entries()).slice(-14000);
              writePreseedIdb({
                catalogVersion: String(backupImportJob._preseedCatalogVersion || ""),
                savedAt: Date.now(),
                items: itemsArr,
                existingFileIds: fileIdsArr,
                existingFingerprints: fpsArr,
                fileTmdbMap: fileMapArr,
                fpTmdbMap: fpMapArr,
                entityMappings: Array.isArray(backupImportJob._lastPreseedEntityMappings)
                  ? backupImportJob._lastPreseedEntityMappings.slice(-1000)
                  : []
              });
            } catch (e) {}
          }, 2200);
        };

        const PERSISTENT_BROWSER_TITLES_KEY = "tma_persistent_resolved_titles_v2";
        if (!backupImportJob._loadedPersistentBrowserTitles) {
          backupImportJob._loadedPersistentBrowserTitles = true;
          try {
            const rawSavedTitles = localStorage.getItem(PERSISTENT_BROWSER_TITLES_KEY);
            if (rawSavedTitles) {
              const parsedTitles = JSON.parse(rawSavedTitles);
              if (parsedTitles && typeof parsedTitles === "object") {
                for (const [k, v] of Object.entries(parsedTitles)) {
                  if (v && v.tmdbId && !backupImportJob.resolvedTitlesCache[k]) {
                    backupImportJob.resolvedTitlesCache[k] = v;
                  }
                }
              }
            }
          } catch (e) {}
        }
        let _persistBrowserTitlesTimer = null;
        const schedulePersistBrowserTitlesCache = () => {
          if (_persistBrowserTitlesTimer) return;
          _persistBrowserTitlesTimer = setTimeout(() => {
            _persistBrowserTitlesTimer = null;
            try {
              const entries = Object.entries(backupImportJob.resolvedTitlesCache || {}).filter(([, v]) => v && v.tmdbId);
              const trimmedObj = {};
              const startIdx = Math.max(0, entries.length - 3500);
              for (let i = startIdx; i < entries.length; i++) {
                trimmedObj[entries[i][0]] = entries[i][1];
              }
              localStorage.setItem(PERSISTENT_BROWSER_TITLES_KEY, JSON.stringify(trimmedObj));
            } catch (e) {}
          }, 1200);
        };

        const normClientTitleKey = (t) => String(t || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\\u0300-\\u036f]/g, "")
          .replace(/&/g, "and")
          .replace(/[^a-z0-9]+/g, "")
          .trim();

        const hydratePreseedPayloadIntoJob = (payload) => {
          if (!payload || typeof payload !== "object") return 0;
          let addedTitles = 0;
          if (payload.catalogVersion) {
            backupImportJob._preseedCatalogVersion = String(payload.catalogVersion);
          }
          if (Array.isArray(payload.items)) {
            for (const pItem of payload.items) {
              if (!pItem || !pItem.tmdbId || !pItem.title) continue;
              const pType = pItem.typeCode === "s" ? "s" : "m";
              const pId = Number(pItem.tmdbId);
              const pYear = pItem.year ? String(pItem.year) : "any";
              backupImportJob._tmdbCatalogByRef.set(pType + ":" + pId, {
                tmdbId: pId,
                typeCode: pType,
                title: String(pItem.title),
                year: pItem.year ? String(pItem.year) : null,
                poster: pItem.poster || ""
              });
              const pNorm = normClientTitleKey(pItem.title);
              if (!pNorm || pNorm === "unbekannt") continue;
              const cacheObj = {
                tmdbId: pId,
                typeCode: pType,
                cleanTitle: String(pItem.title),
                poster: pItem.poster || ""
              };
              backupImportJob.resolvedTitlesCache[pType + "_" + pNorm + "_" + pYear] = cacheObj;
              if (!backupImportJob.resolvedTitlesCache[pType + "_" + pNorm + "_any"]) {
                backupImportJob.resolvedTitlesCache[pType + "_" + pNorm + "_any"] = cacheObj;
              }
              addedTitles++;
            }
          }
          if (Array.isArray(payload.entityMappings)) {
            backupImportJob._lastPreseedEntityMappings = payload.entityMappings;
            for (const em of payload.entityMappings) {
              if (!em || !em.tmdbId) continue;
              const emNorm = normClientTitleKey(em.title || "");
              const emType = em.typeCode === "s" ? "s" : "m";
              const cacheObj = {
                tmdbId: Number(em.tmdbId),
                typeCode: emType,
                cleanTitle: String(em.title || ""),
                poster: em.poster || ""
              };
              if (!backupImportJob._tmdbCatalogByRef.has(emType + ":" + Number(em.tmdbId))) {
                backupImportJob._tmdbCatalogByRef.set(emType + ":" + Number(em.tmdbId), {
                  tmdbId: Number(em.tmdbId),
                  typeCode: emType,
                  title: String(em.title || ""),
                  year: null,
                  poster: em.poster || ""
                });
              }
              if (emNorm && emNorm !== "unbekannt") {
                if (!backupImportJob.resolvedTitlesCache[emType + "_" + emNorm + "_any"]) {
                  backupImportJob.resolvedTitlesCache[emType + "_" + emNorm + "_any"] = cacheObj;
                }
              }
              const strippedKey = String(em.cacheKey || "").replace(/^title_res_/, "");
              if (strippedKey && !backupImportJob.resolvedTitlesCache[strippedKey]) {
                backupImportJob.resolvedTitlesCache[strippedKey] = cacheObj;
              }
            }
          }
          if (Array.isArray(payload.existingFileIds)) {
            for (const fid of payload.existingFileIds) {
              if (fid) backupImportJob._knownD1FileIds.add(String(fid));
            }
          }
          if (Array.isArray(payload.existingFingerprints)) {
            for (const fp of payload.existingFingerprints) {
              if (fp && fp !== "0_0_0x0") backupImportJob._knownD1Fingerprints.add(String(fp));
            }
          }
          if (Array.isArray(payload.fileTmdbMap)) {
            for (const pair of payload.fileTmdbMap) {
              if (Array.isArray(pair) && pair[0] && pair[1]) {
                backupImportJob._knownD1FileToTmdb.set(String(pair[0]), String(pair[1]));
              }
            }
          }
          if (Array.isArray(payload.fpTmdbMap)) {
            for (const pair of payload.fpTmdbMap) {
              if (Array.isArray(pair) && pair[0] && pair[1]) {
                backupImportJob._knownD1FpToTmdb.set(String(pair[0]), String(pair[1]));
              }
            }
          }
          return addedTitles;
        };

        // Bulk-Flush für bereits in D1 bekannte Dateien im 'both'-Modus (0 TMDb-Calls, 1 Request für bis zu 80 Titel!)
        const flushPendingBothModePlaylistLinks = async (isFinalFlush = false) => {
          const pendingMap = backupImportJob._pendingBothModePlaylistLinks;
          if (!(pendingMap instanceof Map) || pendingMap.size === 0) return 0;
          const allEntries = Array.from(pendingMap.entries());
          pendingMap.clear();
          let totalLinked = 0;
          const CHUNK = 80;
          const requeueFrom = (startIdx) => {
            for (let ri = startIdx; ri < allEntries.length; ri++) {
              const pair = allEntries[ri];
              if (pair && !pendingMap.has(pair[0])) pendingMap.set(pair[0], pair[1]);
            }
          };
          for (let off = 0; off < allEntries.length; off += CHUNK) {
            const chunkItems = allEntries.slice(off, off + CHUNK).map(pair => pair[1]);
            const isLastChunk = isFinalFlush && (off + CHUNK >= allEntries.length);
            let chunkLinked = false;
            for (let attempt = 0; attempt < 4; attempt++) {
              try {
                const lkRes = await apiFetchJson(API_BASE + "/admin/playlist-bulk-link", {
                  method: "POST",
                  noRetry: true,
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    items: chunkItems,
                    targetChatId: backupImportJob.targetPlaylistChatId || chatId,
                    playlistFolderId: backupImportJob.playlistFolderId || null,
                    playlistName: backupImportJob.customPlaylistName || backupImportJob.fileName || "JSON-Import",
                    playlistMode: backupImportJob.playlistMode || "both",
                    sourceLabel: backupImportJob.isTelegramBackup ? ("Telegram Backup: " + backupImportJob.backupChatName) : backupImportJob.fileName,
                    deferKvWrite: true,
                    isFinalBatch: isLastChunk
                  })
                });
                if (lkRes && (lkRes._httpStatus === 401 || lkRes._httpStatus === 403 || lkRes._authError)) {
                  requeueFrom(off);
                  abortBackupImportOnAuthError(lkRes._httpStatus || 403, lkRes, "playlist-bulk-link");
                  return totalLinked;
                }
                if (lkRes && lkRes.ok) {
                  chunkLinked = true;
                  totalLinked += Number(lkRes.linkedCount || 0);
                  if (lkRes.playlistFolder?.id) {
                    backupImportJob.playlistFolderId = lkRes.playlistFolder.id;
                    backupImportJob.customPlaylistName = lkRes.playlistFolder.name;
                  }
                  break;
                }
                const stCode = Number(lkRes?._httpStatus || 0);
                const isTransient = stCode === 503 || stCode === 429 || stCode === 502 || stCode === 504 || stCode === 0 || Boolean(lkRes?.skippedDueToCooldown);
                if (!isTransient || attempt >= 3) break;
                const retrySec = Number(lkRes?.retryAfterSec || lkRes?.retry_after || 0);
                const expMs = Math.min(20000, Math.round(1500 * Math.pow(2, attempt)));
                const waitMs = Math.max(expMs, retrySec > 0 ? Math.min(20000, retrySec * 1000) : 0) + Math.floor(Math.random() * 500);
                await new Promise(resolve => setTimeout(resolve, waitMs));
              } catch (_e) {
                if (attempt >= 3) break;
                const expMs = Math.min(16000, Math.round(1500 * Math.pow(2, attempt))) + Math.floor(Math.random() * 400);
                await new Promise(resolve => setTimeout(resolve, expMs));
              }
            }
            if (!chunkLinked) {
              requeueFrom(off);
              break;
            }
          }
          if (totalLinked > 0) {
            pushRecentImportLog("⚡ Both-Modus Bulk-Link: " + totalLinked + " bereits vorhandene D1-Titel in 1 Request mit Playlist verknüpft (0 TMDb-Calls)");
          }
          return totalLinked;
        };

        // D1-Katalog Pre-Seed: IndexedDB-first + leichtgewichtige Versionsprüfung (?ifVersion=...) gegen den Worker!
        if (!backupImportJob._d1CatalogPreSeeded) {
          backupImportJob._d1CatalogPreSeeded = true;
          backupImportJob.currentBatchModeLabel = "🧠 Prüfe IndexedDB Pre-Seed...";
          backupImportJob.currentBatchModeColor = "#38bdf8";
          renderBackupImportBoxDom();
          let idbTitlesCount = 0;
          let idbCatalogVersion = "";
          try {
            const cachedIdb = await readPreseedIdb();
            if (cachedIdb && typeof cachedIdb === "object") {
              idbTitlesCount = hydratePreseedPayloadIntoJob(cachedIdb);
              idbCatalogVersion = String(cachedIdb.catalogVersion || "").trim();
              backupImportJob.d1PreSeedCount = idbTitlesCount;
            }
          } catch (idbErr) {}

          try {
            const preUrl = idbCatalogVersion
              ? (API_BASE + "/admin/catalog-preseed?ifVersion=" + encodeURIComponent(idbCatalogVersion))
              : (API_BASE + "/admin/catalog-preseed");
            const preRes = await apiFetchJson(preUrl, { method: "GET", noRetry: true });
            if (preRes && (preRes._httpStatus === 401 || preRes._httpStatus === 403 || preRes._authError)) {
              backupImportJob._d1CatalogPreSeeded = false;
              abortBackupImportOnAuthError(preRes._httpStatus || 403, preRes, "catalog-preseed");
              return;
            }
            if (preRes && preRes.ok) {
              if (preRes.notModified) {
                pushRecentImportLog(
                  "⚡ D1-Pre-Seed aus IndexedDB (aktuell, 0 MB geladen): " +
                  idbTitlesCount.toLocaleString("de-DE") + " Titel & " +
                  backupImportJob._knownD1FileIds.size.toLocaleString("de-DE") + " Datei-IDs sofort bereit!"
                );
              } else {
                const preSeedAdded = hydratePreseedPayloadIntoJob(preRes);
                backupImportJob.d1PreSeedCount = Math.max(idbTitlesCount, preSeedAdded);
                schedulePersistBrowserTitlesCache();
                writePreseedIdb({
                  catalogVersion: String(preRes.catalogVersion || ""),
                  savedAt: Date.now(),
                  items: Array.isArray(preRes.items) ? preRes.items : [],
                  existingFileIds: Array.isArray(preRes.existingFileIds) ? preRes.existingFileIds : [],
                  existingFingerprints: Array.isArray(preRes.existingFingerprints) ? preRes.existingFingerprints : [],
                  fileTmdbMap: Array.isArray(preRes.fileTmdbMap) ? preRes.fileTmdbMap : [],
                  fpTmdbMap: Array.isArray(preRes.fpTmdbMap) ? preRes.fpTmdbMap : [],
                  entityMappings: Array.isArray(preRes.entityMappings) ? preRes.entityMappings : []
                }).catch(() => {});
                if (preSeedAdded > 0 || backupImportJob._knownD1FileIds.size > 0) {
                  pushRecentImportLog(
                    "🧠 D1-Katalog Pre-Seed geladen & in IndexedDB gecacht: " +
                    preSeedAdded.toLocaleString("de-DE") + " Titel & " +
                    backupImportJob._knownD1FileIds.size.toLocaleString("de-DE") + " Datei-IDs bereit!"
                  );
                }
              }
            }
          } catch (preErr) {
            if (idbTitlesCount > 0 || backupImportJob._knownD1FileIds.size > 0) {
              pushRecentImportLog("⚡ Offline-Fallback: Nutze lokalen IndexedDB Pre-Seed (" + backupImportJob._knownD1FileIds.size.toLocaleString("de-DE") + " Datei-IDs)");
            }
          }
          renderBackupImportBoxDom();
        }

        while (backupImportJob.running && !backupImportJob.paused && backupImportJob.cursor < backupImportJob.entries.length) {
          let waitGuard = 0;
          while (window._adminPriorityRequestInFlight && waitGuard < 25) {
            await new Promise(res => setTimeout(res, 150));
            waitGuard++;
          }
          if (!backupImportJob.running || backupImportJob.paused) break;

          const curRetryCount = Number(backupImportJob.cursorRetries[backupImportJob.cursor] || 0);
          const lookaheadSlice = backupImportJob.entries.slice(backupImportJob.cursor, backupImportJob.cursor + 24);
          let lookaheadCacheHits = 0;
          let consecutivePreResolved = 0;
          let streakBroken = false;
          const seenSeriesInLookahead = new Set();
          for (const lkItem of lookaheadSlice) {
            if (!lkItem || typeof lkItem !== "object") continue;
            if (lkItem.tmdb_id || lkItem.tmdbId) {
              lookaheadCacheHits++;
              if (!streakBroken) consecutivePreResolved++;
              continue;
            }
            const lkKey = normClientTitleKey(lkItem.cleanTitle || lkItem.title || "");
            if (!lkKey) {
              streakBroken = true;
              continue;
            }
            const lkType = (lkItem.typeCode === "s" || lkItem.isSeries || (lkItem.season !== undefined && lkItem.season !== null) || lkItem.episode) ? "s" : "m";
            const lkYear = lkItem.year && lkItem.year !== "k.A." ? String(lkItem.year) : "any";
            const isResolvedInBrowser = Boolean(
              backupImportJob.resolvedTitlesCache[lkType + "_" + lkKey + "_" + lkYear]?.tmdbId ||
              backupImportJob.resolvedTitlesCache[lkType + "_" + lkKey + "_any"]?.tmdbId
            );
            if (isResolvedInBrowser) {
              lookaheadCacheHits++;
              if (!streakBroken) consecutivePreResolved++;
            } else if (lkType === "s" && seenSeriesInLookahead.has(lkKey)) {
              // Weitere Folgen derselben Serie im selben Batch benötigen 0 zusätzliche TMDb-Subrequests!
              lookaheadCacheHits++;
            } else {
              if (lkType === "s") seenSeriesInLookahead.add(lkKey);
              streakBroken = true;
            }
          }

          const healthSt = window._workerHealthMonitorState || {};
          if (healthSt.cooldownUntil && Date.now() < healthSt.cooldownUntil) {
            const waitCooldownMs = Math.min(2800, Math.max(200, healthSt.cooldownUntil - Date.now()));
            backupImportJob.currentBatchModeLabel = "🛡️ CPU-Cooldown (" + (waitCooldownMs / 1000).toFixed(1) + "s Pause)";
            backupImportJob.currentBatchModeColor = "#f59e0b";
            renderBackupImportBoxDom();
            await new Promise(r => setTimeout(r, waitCooldownMs));
          }
          const curProfileBaseSize = getEffectiveImportBatchSizeClient();
          const isPaidClientProf = (state.adminWorkerSpeedProfile || "free_turbo") === "paid_pro";
          const healthRecSize = Number(healthSt.recommendedBatchSize || 4);
          let effectiveBatchSize = Math.min(curProfileBaseSize, healthRecSize);
          let isPreResolvedFastBatch = false;
          if (curRetryCount > 0) {
            effectiveBatchSize = 1;
            backupImportJob.currentBatchModeLabel = "🔍 Einzel-Isolierung (1/Batch)";
            backupImportJob.currentBatchModeColor = "#fbbf24";
          } else if (Number(backupImportJob._postOverloadRecoveryBatches || 0) > 0) {
            effectiveBatchSize = Math.min(2, Math.max(1, curProfileBaseSize));
            backupImportJob.currentBatchModeLabel = "🛡️ Sanfter Wiederanlauf nach 503 (" + effectiveBatchSize + "/Batch)";
            backupImportJob.currentBatchModeColor = "#f59e0b";
          } else if (healthSt.throttled || backupImportJob._lastBatchHadLatencyCooldown) {
            effectiveBatchSize = Math.min(2, Math.max(1, healthRecSize));
            backupImportJob._lastBatchHadLatencyCooldown = false;
            backupImportJob.currentBatchModeLabel = "🛡️ Auto-Throttle (" + effectiveBatchSize + "/Batch • <7ms CPU Schutz)";
            backupImportJob.currentBatchModeColor = "#f59e0b";
          } else if (consecutivePreResolved >= 4) {
            effectiveBatchSize = Math.min(isPaidClientProf ? 20 : 8, consecutivePreResolved);
            isPreResolvedFastBatch = true;
            backupImportJob.currentBatchModeLabel = "⚡ Browser-Cache Fast-Batch (" + effectiveBatchSize + "/Batch • 0 Such-Calls)";
            backupImportJob.currentBatchModeColor = "#10b981";
          } else if (lookaheadCacheHits >= 3) {
            effectiveBatchSize = Math.min(isPaidClientProf ? 14 : 6, curProfileBaseSize + 2);
            isPreResolvedFastBatch = consecutivePreResolved >= 3;
            backupImportJob.currentBatchModeLabel = "🚀 Turbo (" + effectiveBatchSize + "/Batch • Cache-Hits)";
            backupImportJob.currentBatchModeColor = "#34d399";
          } else {
            effectiveBatchSize = Math.min(isPaidClientProf ? 12 : 4, curProfileBaseSize);
            const profShort = (state.adminWorkerSpeedProfile || "free_turbo") === "free_turbo" ? "🛡️ Free-Micro" : (isPaidClientProf ? "🚀 Paid Pro" : "⚖️ Ausgewogen");
            backupImportJob.currentBatchModeLabel = profShort + " (" + effectiveBatchSize + "/Batch)";
            backupImportJob.currentBatchModeColor = "#00e5ff";
          }
          const rawSlice = backupImportJob.entries.slice(backupImportJob.cursor, backupImportJob.cursor + effectiveBatchSize);

          // MODUL 1.1 + Browser-Offloading: Set-basierte Deduplizierung inkl. processedMsgIds & D1-Pre-Seed Duplikat-Vorfilter direkt im Browser (jetzt für vip_stream UND both!)
          const seenBatchItemKeys = new Set();
          const dedupedRawSlice = [];
          const dedupedOrigIndices = [];
          let batchDedupDropped = 0;
          let browserD1Skipped = 0;
          const activePlaylistMode = backupImportJob.playlistMode || "both";
          const hasKnownD1Sets = backupImportJob._knownD1FileIds.size > 0 || backupImportJob._knownD1Fingerprints.size > 0;
          const canSkipKnownD1Locally = Boolean(
            hasKnownD1Sets && (activePlaylistMode === "vip_stream" || activePlaylistMode === "both")
          );
          for (let sIdx = 0; sIdx < rawSlice.length; sIdx++) {
            const item = rawSlice[sIdx];
            if (!item || typeof item !== "object") {
              dedupedRawSlice.push(item);
              dedupedOrigIndices.push(sIdx);
              continue;
            }
            const itemMsgId = Number(item.msg_id || item.message_id || item.messageId || 0);
            if (itemMsgId > 0 && backupImportJob._processedMsgIds.has(itemMsgId)) {
              continue;
            }
            const expectedFileId = (item.telegram_file_id && !String(item.telegram_file_id).startsWith("tg_export_0_"))
              ? String(item.telegram_file_id)
              : (itemMsgId > 0 && activeChan ? ("tg_export_" + activeChan + "_" + itemMsgId) : "");
            const itemFp = String(item.fileFingerprint || item.file_fingerprint || "").trim();
            const isKnownInD1 = canSkipKnownD1Locally && (
              (expectedFileId && backupImportJob._knownD1FileIds.has(expectedFileId)) ||
              (itemFp && itemFp !== "0_0_0x0" && backupImportJob._knownD1Fingerprints.has(itemFp))
            );
            if (isKnownInD1) {
              if (activePlaylistMode === "vip_stream") {
                if (itemMsgId > 0) backupImportJob._processedMsgIds.add(itemMsgId);
                batchDedupDropped++;
                browserD1Skipped++;
                continue;
              }
              // Im 'both'-Modus: Nur dann lokal überspringen, wenn wir das TMDb-Ziel aus dem Pre-Seed kennen und per Bulk-Link verknüpfen können!
              const mappedRef = (expectedFileId && backupImportJob._knownD1FileToTmdb.get(expectedFileId))
                || (itemFp && itemFp !== "0_0_0x0" && backupImportJob._knownD1FpToTmdb.get(itemFp))
                || "";
              if (mappedRef && mappedRef.includes(":")) {
                const refParts = mappedRef.split(":");
                const refTc = refParts[0] === "s" ? "s" : "m";
                const refTmdbId = Number(refParts[1] || 0);
                if (refTmdbId > 0) {
                  const catInfo = backupImportJob._tmdbCatalogByRef.get(mappedRef) || {};
                  const linkSeason = (item.season !== undefined && item.season !== null && Number.isFinite(Number(item.season))) ? Number(item.season) : 1;
                  const linkEpisode = Number(item.episode || 1);
                  const linkKey = refTc + "_" + refTmdbId + "_" + (refTc === "s" ? (linkSeason + "_" + linkEpisode) : "0");
                  if (!backupImportJob._pendingBothModePlaylistLinks.has(linkKey)) {
                    backupImportJob._pendingBothModePlaylistLinks.set(linkKey, {
                      tmdbId: refTmdbId,
                      typeCode: refTc,
                      cleanTitle: catInfo.title || item.cleanTitle || item.title || ("Titel #" + refTmdbId),
                      year: catInfo.year || item.year || "K. A.",
                      poster: catInfo.poster || item.external_poster_url || "",
                      quality: item.quality || "1080p",
                      codec: item.codec || "x264",
                      season: linkSeason,
                      episode: linkEpisode,
                      fileId: expectedFileId || "",
                      fileSize: item.file_size || item.fileSize || null,
                      tags: item.tags || "",
                      hasValidVideoFile: true
                    });
                  }
                  if (itemMsgId > 0) backupImportJob._processedMsgIds.add(itemMsgId);
                  batchDedupDropped++;
                  browserD1Skipped++;
                  continue;
                }
              }
            }
            const rawTitle = String(item.cleanTitle || item.title || item.filename || item.file_name || item.raw_file_name || item.rawInput || "").trim();
            const normTitle = normClientTitleKey(rawTitle);
            const tgIdKey = String(itemFp || item.telegram_unique_id || item.file_unique_id || expectedFileId || item.file_id || item.msg_id || item.message_id || "").trim();
            const seKey = (item.season || item.episode) ? ("s" + (item.season || 0) + "e" + (item.episode || 0)) : "";
            const yKey = String(item.year || "").trim();
            if (tgIdKey || normTitle) {
              const compositeKey = tgIdKey + "::" + normTitle + "::" + seKey + "::" + yKey;
              if (seenBatchItemKeys.has(compositeKey)) {
                batchDedupDropped++;
                continue;
              }
              seenBatchItemKeys.add(compositeKey);
            }
            dedupedRawSlice.push(item);
            dedupedOrigIndices.push(sIdx);
          }

          if (browserD1Skipped > 0) {
            backupImportJob.browserPreFilteredCount = Number(backupImportJob.browserPreFilteredCount || 0) + browserD1Skipped;
            if (backupImportJob._pendingBothModePlaylistLinks.size >= 60) {
              await flushPendingBothModePlaylistLinks(false);
              if (backupImportJob.authAbortError) break;
            }
          }

          if (dedupedRawSlice.length === 0) {
            backupImportJob.cursor += rawSlice.length;
            backupImportJob.duplicatesInDb += batchDedupDropped;
            if (browserD1Skipped > 0 && (backupImportJob.cursor % 40 < rawSlice.length)) {
              pushRecentImportLog("⚡ Browser-Pre-Filter (" + activePlaylistMode + "): " + Number(backupImportJob.browserPreFilteredCount || browserD1Skipped) + " bereits in D1 vorhandene Dateien lokal übersprungen (0 Worker-Import-Batches)");
            }
            saveBackupCheckpointClient(false);
            renderBackupImportBoxDom();
            continue;
          }

          // 2. Browser-Titel-Cache & Browser-Normalisierung: Bereits aufgelöste TMDb-IDs + Kanal/File-ID direkt im Browser vorbereiten (spart Worker-CPU!)
          const slice = dedupedRawSlice.map(entry => {
            if (!entry || typeof entry !== "object") return entry;
            const eMsgId = Number(entry.msg_id || entry.message_id || entry.messageId || 0);
            const normalizedBase = { ...entry };
            if (activeChan) {
              if (!normalizedBase.chat_id || String(normalizedBase.chat_id) === "0") {
                normalizedBase.chat_id = activeChan;
              }
              if (eMsgId > 0 && (!normalizedBase.telegram_file_id || String(normalizedBase.telegram_file_id).startsWith("tg_export_0_"))) {
                normalizedBase.telegram_file_id = "tg_export_" + activeChan + "_" + eMsgId;
              }
            }
            if (normalizedBase.tmdb_id || normalizedBase.tmdbId || normalizedBase.knownUnmatched) return normalizedBase;
            const rawTitle = normalizedBase.cleanTitle || normalizedBase.title || "";
            const nKey = normClientTitleKey(rawTitle);
            if (!nKey || nKey === "unbekannt" || nKey.length < 2) return normalizedBase;
            const tCode = (normalizedBase.typeCode === "s" || normalizedBase.isSeries || normalizedBase.season || normalizedBase.episode) ? "s" : "m";
            const yKey = normalizedBase.year && normalizedBase.year !== "k.A." ? String(normalizedBase.year) : "any";
            const cachedHit = backupImportJob.resolvedTitlesCache[tCode + "_" + nKey + "_" + yKey]
              || (tCode === "s" ? backupImportJob.resolvedTitlesCache["s_" + nKey + "_any"] : null)
              || (yKey === "any" ? backupImportJob.resolvedTitlesCache[tCode + "_" + nKey + "_any"] : null);
            if (!cachedHit) return normalizedBase;
            if (cachedHit.knownUnmatched) {
              return { ...normalizedBase, knownUnmatched: true };
            }
            if (cachedHit.tmdbId) {
              backupImportJob.browserCacheHitsCount = Number(backupImportJob.browserCacheHitsCount || 0) + 1;
              return {
                ...normalizedBase,
                tmdb_id: cachedHit.tmdbId,
                typeCode: cachedHit.typeCode || tCode,
                isSeries: (cachedHit.typeCode || tCode) === "s",
                cleanTitle: cachedHit.cleanTitle || normalizedBase.cleanTitle,
                external_poster_url: normalizedBase.external_poster_url || cachedHit.poster || ""
              };
            }
            return normalizedBase;
          });
          const isSliceAlreadySorted = slice.every((it, idx) => {
            if (idx === 0) return true;
            const prevId = Number(slice[idx - 1]?.msg_id || slice[idx - 1]?.message_id || slice[idx - 1]?.id || 0);
            const curId = Number(it?.msg_id || it?.message_id || it?.id || 0);
            return curId >= prevId;
          });
          let hadRateWarning = false;
          let batchLatencyMs = 0;
          try {
            const isFinalBatchFlag = (backupImportJob.cursor + rawSlice.length >= backupImportJob.entries.length);
            backupImportJob._batchStepCounter = Number(backupImportJob._batchStepCounter || 0) + 1;
            const shouldPersistD1Checkpoint = isFinalBatchFlag || (backupImportJob._batchStepCounter % 10 === 0);
            const lightweightCheckpoint = shouldPersistD1Checkpoint ? {
              fileName: backupImportJob.fileName,
              total: backupImportJob.entries.length,
              cursor: backupImportJob.cursor,
              moviesSaved: backupImportJob.moviesSaved,
              seriesSaved: backupImportJob.seriesSaved,
              failedCount: backupImportJob.failedCount,
              duplicatesInDb: backupImportJob.duplicatesInDb,
              mergedQualitiesInDb: backupImportJob.mergedQualitiesInDb,
              uncertainCount: backupImportJob.uncertainCount
            } : null;
            const tBatchStartMs = Date.now();
            const r = await apiFetchJson(API_BASE + "/admin/import-batch", {
              method: "POST",
              noRetry: true,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                entries: slice,
                isPreResolvedFastBatch,
                alreadyNormalized: true,
                alreadySorted: isSliceAlreadySorted,
                batchStartCursor: backupImportJob.cursor,
                isFinalBatch: isFinalBatchFlag,
                sourceChannelId: activeChan,
                playlistName: backupImportJob.customPlaylistName || backupImportJob.fileName || "JSON-Import",
                playlistMode: backupImportJob.playlistMode || "both",
                playlistFolderId: backupImportJob.playlistFolderId || null,
                targetChatId: backupImportJob.targetPlaylistChatId || chatId,
                sourceLabel: backupImportJob.isTelegramBackup ? ("Telegram Backup: " + backupImportJob.backupChatName) : backupImportJob.fileName,
                speedProfile: state.adminWorkerSpeedProfile || "free_turbo",
                deferKvWrite: true,
                checkpoint: lightweightCheckpoint
              })
            });
            batchLatencyMs = Date.now() - tBatchStartMs;
            if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
              abortBackupImportOnAuthError(r._httpStatus || 403, r, "import-batch");
              break;
            }
            if (r && r.ok) {
              if (r.playlistFolder?.id) {
                backupImportJob.playlistFolderId = r.playlistFolder.id;
                backupImportJob.customPlaylistName = r.playlistFolder.name;
              }
              const batchStartIdx = backupImportJob.cursor;
              const isPartialAdvance = Boolean(
                r.status === "PARTIAL_BATCH" ||
                r.partialBatch ||
                (typeof r.nextStartIndex === "number" && r.nextStartIndex >= 0 && r.nextStartIndex < slice.length)
              );
              const processedSliceCount = (isPartialAdvance && typeof r.nextStartIndex === "number" && r.nextStartIndex >= 0)
                ? Math.min(slice.length, r.nextStartIndex)
                : slice.length;
              const rawAdvanceCount = (isPartialAdvance && processedSliceCount < dedupedOrigIndices.length)
                ? dedupedOrigIndices[processedSliceCount]
                : rawSlice.length;
              const processedCount = processedSliceCount;
              const isZeroProgressPartial = Boolean(isPartialAdvance && processedSliceCount === 0 && rawAdvanceCount === 0);

              if (isZeroProgressPartial) {
                const zpStreak = Number(backupImportJob._zeroProgressStreak || 0) + 1;
                backupImportJob._zeroProgressStreak = zpStreak;
                backupImportJob._postOverloadRecoveryBatches = Math.max(Number(backupImportJob._postOverloadRecoveryBatches || 0), 2);
                saveBackupCheckpointClient(false);
                if (zpStreak >= 5) {
                  backupImportJob.running = false;
                  backupImportJob.paused = true;
                  backupImportJob.circuitBreakerNotice = "⚡ Schutzpause aktiv: Worker hat " + zpStreak + "x in Folge 0 Einträge bei #" + backupImportJob.cursor + " verarbeiten können (" + (r.pauseReason || "BUDGET_GUARD") + "). Import verlustfrei pausiert – bitte kurz warten und Fortsetzen klicken.";
                  backupImportJob.currentBatchModeLabel = "⚡ Schutzpause (0-Fortschritt-Schutz)";
                  backupImportJob.currentBatchModeColor = "#f59e0b";
                  pushRecentImportLog(backupImportJob.circuitBreakerNotice);
                  showHudToast("⚡ Import nach wiederholtem 0-Fortschritt sauber pausiert.");
                  renderBackupImportBoxDom();
                  break;
                }
                const isTmdb429Pause = r.pauseReason === "TMDB_RATE_LIMIT";
                const zpBaseWait = isTmdb429Pause
                  ? Math.min(15000, Math.max(3500, Number(r.retryAfterMs || 4500)))
                  : Math.min(20000, 2500 * Math.pow(2, zpStreak - 1));
                const zpWaitMs = zpBaseWait + Math.floor(Math.random() * 600);
                pushRecentImportLog("⏳ Worker meldet 0 verarbeitete Einträge (" + (r.pauseReason || "GUARD") + ", Versuch " + zpStreak + "/5) – warte " + Math.ceil(zpWaitMs / 1000) + "s vor erneutem Versuch bei #" + backupImportJob.cursor + "...");
                await sleepWithImportCountdown(zpWaitMs, "⏳ Schutzpause (" + zpStreak + "/5)");
                continue;
              }

              backupImportJob._zeroProgressStreak = 0;
              backupImportJob.overloadStreak = 0;
              if (Number(backupImportJob._postOverloadRecoveryBatches || 0) > 0) {
                backupImportJob._postOverloadRecoveryBatches = Math.max(0, Number(backupImportJob._postOverloadRecoveryBatches) - 1);
              }
              delete backupImportJob.cursorRetries[backupImportJob.cursor];
              for (let pi = 0; pi < processedSliceCount; pi++) {
                const pEntry = slice[pi] || dedupedRawSlice[pi];
                const pMsgId = Number(pEntry?.msg_id || pEntry?.message_id || pEntry?.messageId || 0);
                if (pMsgId > 0) backupImportJob._processedMsgIds.add(pMsgId);
                const pFileId = String(pEntry?.telegram_file_id || "").trim();
                if (pFileId && !pFileId.startsWith("tg_export_0_")) backupImportJob._knownD1FileIds.add(pFileId);
                const pFp = String(pEntry?.fileFingerprint || pEntry?.file_fingerprint || "").trim();
                if (pFp && pFp !== "0_0_0x0") backupImportJob._knownD1Fingerprints.add(pFp);
              }
              backupImportJob.cursor += rawAdvanceCount;
              backupImportJob.moviesSaved += Number(r.moviesAddedCount || 0);
              backupImportJob.seriesSaved += Number(r.seriesAddedCount || 0);
              backupImportJob.failedCount += Number(r.failedCount || 0);
              backupImportJob.duplicatesInDb += Number(r.duplicatesCount || 0) + batchDedupDropped;
              backupImportJob.mergedQualitiesInDb += Number(r.mergedQualitiesCount || 0);
              backupImportJob.uncertainCount += Number(r.uncertainCount || 0);

              if (Array.isArray(r.batchItems)) {
                const batchDiagEntries = [];
                const newlyResolvedSeriesMap = {};
                for (let bi = 0; bi < r.batchItems.length; bi++) {
                  const bItem = r.batchItems[bi];
                  const isFailedItem = bItem.status === "failed" || !bItem.tmdbId;
                  if (bItem.msgId) backupImportJob._processedMsgIds.add(Number(bItem.msgId));
                  const origEntry = dedupedRawSlice[bi] || slice[bi] || bItem.rawEntry || {};
                  const rawInTitle = origEntry.cleanTitle || origEntry.title || bItem.cleanTitle || "";
                  const normInKey = normClientTitleKey(rawInTitle);
                  const normResKey = normClientTitleKey(bItem.cleanTitle || "");
                  const itemTypeCode = bItem.typeCode === "s" ? "s" : "m";
                  const itemYearKey = (origEntry.year && origEntry.year !== "k.A.") ? String(origEntry.year) : ((bItem.year && bItem.year !== "k.A.") ? String(bItem.year) : "any");
                  if (bItem.tmdbId && Number(bItem.confidence || 100) >= 75) {
                    const bRefKey = itemTypeCode + ":" + Number(bItem.tmdbId);
                    backupImportJob._tmdbCatalogByRef.set(bRefKey, {
                      tmdbId: Number(bItem.tmdbId),
                      typeCode: itemTypeCode,
                      title: bItem.cleanTitle || rawInTitle,
                      year: bItem.year && bItem.year !== "k.A." ? String(bItem.year) : null,
                      poster: bItem.poster || ""
                    });
                    const bEntryFid = String(origEntry.telegram_file_id || (bItem.msgId && activeChan ? ("tg_export_" + activeChan + "_" + bItem.msgId) : "") || "").trim();
                    if (bEntryFid && !bEntryFid.startsWith("tg_export_0_")) {
                      backupImportJob._knownD1FileIds.add(bEntryFid);
                      backupImportJob._knownD1FileToTmdb.set(bEntryFid, bRefKey);
                    }
                    const bEntryFp = String(origEntry.fileFingerprint || origEntry.file_fingerprint || "").trim();
                    if (bEntryFp && bEntryFp !== "0_0_0x0") {
                      backupImportJob._knownD1Fingerprints.add(bEntryFp);
                      backupImportJob._knownD1FpToTmdb.set(bEntryFp, bRefKey);
                    }
                    schedulePersistPreseedIdb();
                    const cacheVal = {
                      tmdbId: Number(bItem.tmdbId),
                      typeCode: itemTypeCode,
                      cleanTitle: bItem.cleanTitle || rawInTitle,
                      poster: bItem.poster || ""
                    };
                    if (normInKey && normInKey !== "unbekannt") {
                      backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normInKey + "_" + itemYearKey] = cacheVal;
                      if (itemTypeCode === "s" || itemYearKey === "any") {
                        backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normInKey + "_any"] = cacheVal;
                      }
                      newlyResolvedSeriesMap[itemTypeCode + "_" + normInKey] = cacheVal;
                    }
                    if (normResKey && normResKey !== "unbekannt") {
                      backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normResKey + "_" + itemYearKey] = cacheVal;
                      if (itemTypeCode === "s" || itemYearKey === "any") {
                        backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normResKey + "_any"] = cacheVal;
                      }
                      newlyResolvedSeriesMap[itemTypeCode + "_" + normResKey] = cacheVal;
                    }
                  } else if (isFailedItem && bItem.reviewReasonCode === "TMDB_NOT_FOUND" && normInKey && normInKey !== "unbekannt") {
                    if (!backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normInKey + "_any"]?.tmdbId) {
                      backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normInKey + "_" + itemYearKey] = { knownUnmatched: true };
                      if (itemTypeCode === "s" || itemYearKey === "any") {
                        backupImportJob.resolvedTitlesCache[itemTypeCode + "_" + normInKey + "_any"] = { knownUnmatched: true };
                      }
                    }
                  }
                  const computedReason = bItem.errorReason || (isFailedItem
                    ? "Kein TMDb-Treffer für '" + (bItem.cleanTitle || bItem.rawInput || "") + "'"
                    : bItem.isUncertain
                      ? "Unsichere Zuordnung (" + (bItem.confidence || 0) + "%) → " + (bItem.cleanTitle || "")
                      : bItem.ingestStatus === "skipped_prerelease"
                        ? "Vorabversion/TS/MD übersprungen (gute Version bereits in D1)"
                        : bItem.ingestStatus === "duplicate"
                          ? "Identische Datei (fileFingerprint) bereits in D1 vorhanden (" + (bItem.cleanTitle || "") + ")"
                          : bItem.ingestStatus === "updated"
                            ? "Bestehender Episoden-/Film-Slot per UPSERT mit neuer Datei verknüpft → " + (bItem.cleanTitle || "")
                            : "Erfolgreich zugeordnet → " + (bItem.cleanTitle || "") + (bItem.tmdbId ? " (TMDb #" + bItem.tmdbId + ")" : "") + (Number(bItem.replacedPrereleaseCount || 0) > 0 ? (" [🧹 " + bItem.replacedPrereleaseCount + " Vorabversion ersetzt!]") : ""));
                  const computedReasonCode = bItem.reviewReasonCode || (isFailedItem ? "TMDB_NOT_FOUND" : (bItem.isUncertain ? inferClientReviewReasonCode({ ...bItem, errorReason: computedReason }) : null));
                  const itemObj = {
                    ...bItem,
                    status: isFailedItem ? "failed" : bItem.status,
                    tmdbId: isFailedItem ? null : (bItem.tmdbId || null),
                    matchedTitle: isFailedItem ? null : (bItem.matchedTitle || bItem.cleanTitle || null),
                    reviewReasonCode: computedReasonCode,
                    errorReason: bItem.errorReason || (isFailedItem || bItem.isUncertain ? computedReason : null),
                    reason: computedReason,
                    msgId: bItem.msgId ? Number(bItem.msgId) : null,
                    id: "rev_" + (batchStartIdx + bi) + "_" + Date.now()
                  };
                  backupImportJob.reviewItems.push(itemObj);
                  if (bItem.tmdbId && !isFailedItem) {
                    backupImportJob.livePosterFeed.unshift(itemObj);
                  }
                  const diagStatus = isFailedItem
                    ? "TMDB_NOT_FOUND"
                    : bItem.isUncertain
                      ? "CONFLICT_?"
                      : bItem.ingestStatus === "skipped_prerelease"
                        ? "SKIPPED_PRERELEASE"
                        : bItem.ingestStatus === "duplicate"
                          ? "SKIPPED_DUPLICATE"
                          : "OK";
                  batchDiagEntries.push({
                    msgId: bItem.msgId ? Number(bItem.msgId) : null,
                    fileName: bItem.rawFileName || bItem.rawInput || bItem.cleanTitle || "Unbekannt",
                    rawText: bItem.rawText || "",
                    status: diagStatus,
                    reviewReasonCode: computedReasonCode,
                    reason: computedReason,
                    detectedType: bItem.typeCode === "s" ? "series" : "movie",
                    parsedTitle: bItem.parsedTitle || bItem.cleanTitle || "",
                    matchedTitle: isFailedItem ? null : (bItem.matchedTitle || bItem.cleanTitle || null),
                    seasonNumber: bItem.season || null,
                    episodeNumber: bItem.episode || null,
                    tmdbId: isFailedItem ? null : (bItem.tmdbId || null),
                    rawEntry: bItem.rawEntry || null
                  });
                }
                if (r.status === "PARTIAL_BATCH") {
                  const isTimeGuard = r.pauseReason === "TIME_LIMIT_GUARD";
                  const isTmdbRateLimit = r.pauseReason === "TMDB_RATE_LIMIT";
                  if (!clientDiagnosticLogState.summaryCounts) {
                    clientDiagnosticLogState.summaryCounts = { SUBREQUEST_PAUSE: 0, SKIPPED_HEADER: 0, SKIPPED_JUNK: 0 };
                  }
                  // MODUL 1.2: SUBREQUEST_PAUSE / TMDB_RATE_LIMIT NUR in summaryCounts hochzählen, NIEMALS in batchDiagEntries / entries schreiben!
                  clientDiagnosticLogState.summaryCounts.SUBREQUEST_PAUSE = (clientDiagnosticLogState.summaryCounts.SUBREQUEST_PAUSE || 0) + 1;
                  if (isTmdbRateLimit) {
                    const tmdbWaitMs = Math.min(15000, Math.max(3500, Number(r.retryAfterMs || 4500)));
                    pushRecentImportLog("⏳ TMDb Rate-Limit (429) erkannt (" + processedCount + "/" + slice.length + " im Batch) – pausiere " + Math.ceil(tmdbWaitMs / 1000) + "s und setze verlustfrei bei #" + backupImportJob.cursor + " fort...");
                    await sleepWithImportCountdown(tmdbWaitMs, "⏳ TMDb-429-Cooldown");
                  } else {
                    pushRecentImportLog("🛡️ " + (isTimeGuard ? "Zeit-Guard" : "Subrequest-Guard") + " aktiv (" + processedCount + "/" + slice.length + " im Batch verarbeitet) – setze nahtlos bei #" + backupImportJob.cursor + " fort...");
                  }
                }
                appendClientDiagnosticLogs(batchDiagEntries, false);
                trimClientResolvedTitlesCacheIfNeeded();
                schedulePersistBrowserTitlesCache();
                if (backupImportJob.reviewItems.length > 900) {
                  const priorityReviews = [];
                  const routineReviews = [];
                  for (const rv of backupImportJob.reviewItems) {
                    if (rv && (rv.status === "failed" || rv.isUncertain || rv.contextError || !rv.tmdbId || Number(rv.tmdbId) >= 900000000)) {
                      priorityReviews.push(rv);
                    } else {
                      routineReviews.push(rv);
                    }
                  }
                  const keepRoutineCount = Math.max(200, 900 - priorityReviews.length);
                  backupImportJob.reviewItems = [
                    ...priorityReviews,
                    ...routineReviews.slice(-keepRoutineCount)
                  ];
                }
                if (backupImportJob.livePosterFeed.length > 16) {
                  backupImportJob.livePosterFeed = backupImportJob.livePosterFeed.slice(0, 16);
                }

                // AUTO-NACHHEILUNG (Breaking Bad S01E01 Fix):
                // Falls eine frühere Episode derselben Serie im aktuellen Lauf wegen Subrequest-Cutoff oder temporärem Timeout
                // als TMDB_NOT_FOUND liegen geblieben ist, verknüpfe sie jetzt sofort automatisch mit der erkannten TMDb-ID!
                if (Object.keys(newlyResolvedSeriesMap).length > 0 && Array.isArray(backupImportJob.reviewItems)) {
                  const isWorkerHealthyForHeal = Number(backupImportJob.overloadStreak || 0) === 0 &&
                    Number(backupImportJob._postOverloadRecoveryBatches || 0) === 0 &&
                    !(typeof getClientWorkerCircuitState === "function" && getClientWorkerCircuitState().cooldownUntil > Date.now());
                  const orphansToHeal = [];
                  if (isWorkerHealthyForHeal) {
                    for (let ri = 0; ri < backupImportJob.reviewItems.length; ri++) {
                      const prevRev = backupImportJob.reviewItems[ri];
                      if (!prevRev || prevRev.status !== "failed" || prevRev.tmdbId || prevRev._autoHealed) continue;
                      const hasSeasonVal = prevRev.season !== undefined && prevRev.season !== null && prevRev.season !== "";
                      const pType = (prevRev.typeCode === "s" || hasSeasonVal || prevRev.episode) ? "s" : "m";
                      const pNorm = normClientTitleKey(prevRev.cleanTitle || prevRev.rawEntry?.cleanTitle || "");
                      const matchedResolved = pNorm ? newlyResolvedSeriesMap[pType + "_" + pNorm] : null;
                      if (matchedResolved && matchedResolved.tmdbId) {
                        orphansToHeal.push({ revItem: prevRev, resolved: matchedResolved });
                        if (orphansToHeal.length >= 6) break;
                      }
                    }
                  }
                  if (orphansToHeal.length > 0 && isWorkerHealthyForHeal) {
                    try {
                      const healEntries = orphansToHeal.map(o => ({
                        ...(typeof o.revItem.rawEntry === "object" && o.revItem.rawEntry ? o.revItem.rawEntry : { filename: o.revItem.rawInput }),
                        tmdb_id: o.resolved.tmdbId,
                        typeCode: o.resolved.typeCode,
                        isSeries: o.resolved.typeCode === "s",
                        cleanTitle: o.resolved.cleanTitle || o.revItem.cleanTitle,
                        external_poster_url: o.resolved.poster || "",
                        bypassNegativeTitleCache: true
                      }));
                      const healRes = await apiFetchJson(API_BASE + "/admin/import-batch", {
                        method: "POST",
                        noRetry: true,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          entries: healEntries,
                          sourceChannelId: activeChan,
                          playlistName: backupImportJob.customPlaylistName || backupImportJob.fileName || "JSON-Import",
                          playlistMode: backupImportJob.playlistMode || "both",
                          playlistFolderId: backupImportJob.playlistFolderId || null,
                          targetChatId: backupImportJob.targetPlaylistChatId || chatId,
                          sourceLabel: backupImportJob.isTelegramBackup ? ("Telegram Backup: " + backupImportJob.backupChatName) : backupImportJob.fileName,
                          deferKvWrite: true
                        })
                      });
                      if (healRes && (healRes._httpStatus === 401 || healRes._httpStatus === 403 || healRes._authError)) {
                        abortBackupImportOnAuthError(healRes._httpStatus || 403, healRes, "import-batch-heal");
                        break;
                      }
                      if (healRes && healRes.ok && Array.isArray(healRes.batchItems)) {
                        for (let hi = 0; hi < orphansToHeal.length; hi++) {
                          const healedItem = healRes.batchItems[hi];
                          const targetRev = orphansToHeal[hi].revItem;
                          targetRev._autoHealed = true;
                          if (healedItem && healedItem.tmdbId) {
                            targetRev.status = healedItem.ingestStatus || "added";
                            targetRev.isUncertain = false;
                            targetRev.contextError = false;
                            targetRev.reviewReasonCode = null;
                            targetRev.errorReason = null;
                            targetRev.tmdbId = healedItem.tmdbId;
                            targetRev.cleanTitle = healedItem.cleanTitle || targetRev.cleanTitle;
                            targetRev.year = healedItem.year || targetRev.year;
                            targetRev.poster = healedItem.poster || orphansToHeal[hi].resolved.poster || "";
                            targetRev.reason = "🩹 Automatisch nachgeheilt → " + targetRev.cleanTitle + " (TMDb #" + healedItem.tmdbId + ")";
                            backupImportJob.failedCount = Math.max(0, Number(backupImportJob.failedCount || 0) - 1);
                            if (healedItem.typeCode === "s") backupImportJob.seriesSaved++;
                            else backupImportJob.moviesSaved++;
                            if (Array.isArray(backupImportJob.clientDiagLogs)) {
                              for (const dLog of backupImportJob.clientDiagLogs) {
                                if (dLog && dLog.status === "TMDB_NOT_FOUND" &&
                                    ((targetRev.msgId && Number(dLog.msgId) === Number(targetRev.msgId)) ||
                                     dLog.fileName === (targetRev.rawFileName || targetRev.rawInput))) {
                                  dLog.status = "OK";
                                  dLog.reviewReasonCode = null;
                                  dLog.tmdbId = healedItem.tmdbId;
                                  dLog.parsedTitle = targetRev.cleanTitle;
                                  dLog.reason = targetRev.reason;
                                }
                              }
                            }
                            const hasTargetSeason = targetRev.season !== undefined && targetRev.season !== null && targetRev.season !== "";
                            const seLabel = hasTargetSeason
                              ? (" S" + String(targetRev.season).padStart(2, "0") + "E" + String(targetRev.episode || 1).padStart(2, "0"))
                              : "";
                            pushRecentImportLog("🩹 Auto-Nachheilung: " + targetRev.cleanTitle + seLabel + " nachträglich mit TMDb #" + healedItem.tmdbId + " verknüpft!");
                          }
                        }
                      } else if (healRes && (healRes._httpStatus === 503 || healRes._httpStatus === 429 || healRes._httpStatus === 502 || healRes._httpStatus === 524)) {
                        backupImportJob._postOverloadRecoveryBatches = Math.max(Number(backupImportJob._postOverloadRecoveryBatches || 0), 2);
                      }
                    } catch (healErr) {
                      const healErrSt = Number(healErr?.httpStatus || 0);
                      if (healErrSt === 401 || healErrSt === 403) {
                        abortBackupImportOnAuthError(healErrSt, { error: String(healErr?.message || "Auth-Fehler") }, "import-batch-heal");
                        break;
                      }
                      if (healErr?.isRateLimitOrHtml || healErrSt === 503 || healErrSt === 429 || healErrSt === 502 || healErrSt === 524) {
                        backupImportJob._postOverloadRecoveryBatches = Math.max(Number(backupImportJob._postOverloadRecoveryBatches || 0), 2);
                      }
                    }
                  }
                }
              }

              if (Array.isArray(r.sampleTitles) && r.sampleTitles.length > 0) {
                pushRecentImportLog("✅ Batch #" + Math.ceil(backupImportJob.cursor / DEFAULT_BATCH_SIZE) + " [" + (backupImportJob.customPlaylistName || "Playlist") + "]: " + r.sampleTitles.slice(0, 3).join(", "));
              }
              saveBackupCheckpointClient(false);
            } else {
              if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
                abortBackupImportOnAuthError(r._httpStatus || 403, r, "import-batch");
                break;
              }
              hadRateWarning = true;
              const httpSt = Number(r?._httpStatus || 0);
              const errMsg = String(r?.error || "Server-Warnung bei Batch #" + backupImportJob.cursor);
              const isOverloadResponse = httpSt === 503 || httpSt === 429 || httpSt === 502 || httpSt === 524 || /503|429|rate|limit|busy|locked|overloaded/i.test(errMsg);
              if (state.adminWorkerSpeedProfile && state.adminWorkerSpeedProfile !== "free_turbo") {
                state.adminWorkerSpeedProfile = "free_turbo";
                try { localStorage.setItem("tma_worker_speed_profile", "free_turbo"); } catch (e) {}
                pushRecentImportLog("🛡️ Automatischer Wechsel auf „Free-Tier Turbo“ nach Server-Warnung.");
              }
              if (isOverloadResponse) {
                const nextStreak = Number(backupImportJob.overloadStreak || 0) + 1;
                backupImportJob.overloadStreak = nextStreak;
                backupImportJob._postOverloadRecoveryBatches = 3;
                saveBackupCheckpointClient(false);
                if (nextStreak >= 6) {
                  backupImportJob.running = false;
                  backupImportJob.paused = true;
                  backupImportJob.circuitBreakerNotice = "⚡ Circuit Breaker aktiv: Worker/D1 meldet wiederholt Überlastung (HTTP " + (httpSt || 503) + ", " + nextStreak + "x in Folge). Import bei Eintrag #" + backupImportJob.cursor + " sauber pausiert – bitte kurz warten und dann auf Fortsetzen klicken.";
                  backupImportJob.currentBatchModeLabel = "⚡ Circuit Breaker Pause (503-Schutz)";
                  backupImportJob.currentBatchModeColor = "#f59e0b";
                  pushRecentImportLog(backupImportJob.circuitBreakerNotice);
                  showHudToast("⚡ Circuit Breaker: Import nach wiederholtem 503 sauber pausiert.");
                  renderBackupImportBoxDom();
                  break;
                }
                const expSchedule = [3500, 7000, 14000, 25000, 40000];
                const schedMs = expSchedule[Math.min(expSchedule.length - 1, nextStreak - 1)];
                const serverHintMs = Math.max(
                  Number(r?.retryAfterMs || 0),
                  Number(r?.retryAfterSec || r?.retry_after || 0) * 1000
                );
                const baseWaitMs = Math.max(schedMs, Math.min(45000, serverHintMs > 0 ? serverHintMs : 0));
                const waitMs = baseWaitMs + Math.floor(Math.random() * 1200);
                pushRecentImportLog("⏳ Exponential Backoff (" + nextStreak + "/5 • " + Math.round(waitMs / 1000) + "s Pause) bei #" + backupImportJob.cursor + ": " + errMsg);
                await sleepWithImportCountdown(waitMs, "⏳ 503-Backoff (" + nextStreak + "/5)");
              } else {
                const nextRetry = curRetryCount + 1;
                backupImportJob.cursorRetries[backupImportJob.cursor] = nextRetry;
                if (nextRetry >= 2) {
                  const failRelOffset = dedupedOrigIndices.length > 0 ? Number(dedupedOrigIndices[0] || 0) : 0;
                  isolateFailedEntryAtCursor(errMsg, failRelOffset);
                } else {
                  saveBackupCheckpointClient(false);
                  const waitMs = 2000 + Math.floor(Math.random() * 600);
                  pushRecentImportLog("⏳ Einzel-Prüfung (" + nextRetry + "/2) bei Checkpoint #" + backupImportJob.cursor + ": " + errMsg);
                  await sleepWithImportCountdown(waitMs, "🔍 Einzel-Prüfung");
                }
              }
            }
          } catch (e) {
            const errStatus = Number(e?.httpStatus || 0);
            if (errStatus === 401 || errStatus === 403) {
              abortBackupImportOnAuthError(errStatus, { error: String(e?.message || "Auth-Fehler") }, "import-batch");
              break;
            }
            hadRateWarning = true;
            const errMsg = String(e?.message || e || "Netzwerkfehler");
            const isOverloadError = Boolean(
              e?.isRateLimitOrHtml ||
              errStatus === 503 ||
              errStatus === 429 ||
              errStatus === 502 ||
              errStatus === 524 ||
              e?.name === "AbortError" ||
              /503|429|502|524|timeout|failed to fetch|network|overloaded|locked/i.test(errMsg)
            );
            if (state.adminWorkerSpeedProfile && state.adminWorkerSpeedProfile !== "free_turbo") {
              state.adminWorkerSpeedProfile = "free_turbo";
              try { localStorage.setItem("tma_worker_speed_profile", "free_turbo"); } catch (err) {}
              pushRecentImportLog("🛡️ Überlastung/Timeout erkannt – schalte automatisch auf „Free-Tier Turbo“ um!");
            }
            if (isOverloadError) {
              const nextStreak = Number(backupImportJob.overloadStreak || 0) + 1;
              backupImportJob.overloadStreak = nextStreak;
              backupImportJob._postOverloadRecoveryBatches = 3;
              saveBackupCheckpointClient(false);
              if (nextStreak >= 6) {
                backupImportJob.running = false;
                backupImportJob.paused = true;
                backupImportJob.circuitBreakerNotice = "⚡ Circuit Breaker aktiv: Cloudflare Worker/D1 meldet dauerhaft HTTP " + (errStatus || 503) + " (" + nextStreak + "x in Folge). Import bei Eintrag #" + backupImportJob.cursor + " verlustfrei pausiert – keine Daten übersprungen!";
                backupImportJob.currentBatchModeLabel = "⚡ Circuit Breaker Pause (503-Schutz)";
                backupImportJob.currentBatchModeColor = "#f59e0b";
                pushRecentImportLog(backupImportJob.circuitBreakerNotice);
                showHudToast("⚡ Circuit Breaker: Import nach wiederholtem 503 pausiert.");
                renderBackupImportBoxDom();
                break;
              }
              const expSchedule = [3500, 7000, 14000, 25000, 40000];
              const baseWaitMs = Math.max(
                expSchedule[Math.min(expSchedule.length - 1, nextStreak - 1)],
                Math.min(45000, Number(e?.retryAfterMs || 0))
              );
              const waitMs = baseWaitMs + Math.floor(Math.random() * 1400);
              pushRecentImportLog(
                "⏳ 503/Rate-Limit Exponential Backoff (" + nextStreak + "/5 • " + Math.round(waitMs / 1000) + "s Pause, kein Eintrag verworfen) bei #" + backupImportJob.cursor + ": " + errMsg
              );
              await sleepWithImportCountdown(waitMs, "⏳ 503-Backoff (" + nextStreak + "/5)");
            } else {
              const nextRetry = curRetryCount + 1;
              backupImportJob.cursorRetries[backupImportJob.cursor] = nextRetry;
              if (nextRetry >= 2) {
                const failRelOffset = dedupedOrigIndices.length > 0 ? Number(dedupedOrigIndices[0] || 0) : 0;
                isolateFailedEntryAtCursor(errMsg, failRelOffset);
              } else {
                saveBackupCheckpointClient(false);
                const waitMs = 2400 + Math.floor(Math.random() * 600);
                pushRecentImportLog("⏳ Einzel-Isolierung (" + nextRetry + "/2) bei #" + backupImportJob.cursor + ": " + errMsg);
                await sleepWithImportCountdown(waitMs, "🔍 Einzel-Prüfung");
              }
            }
          }
          renderBackupImportBoxDom();
          if (!backupImportJob.running || backupImportJob.paused) break;
          // Adaptives Pacing für Cloudflare Free-Worker: verhindert 503-Wellen bei hoher Last
          if (batchLatencyMs > 6500) {
            backupImportJob._lastBatchHadLatencyCooldown = true;
            backupImportJob.currentBatchModeLabel = "⏳ Kurz-Pause (2.5s Cooldown)";
            backupImportJob.currentBatchModeColor = "#fbbf24";
            pushRecentImportLog("⏳ Kurz-Pause (2.5s Cooldown): Hohe Worker-Batch-Latenz (" + batchLatencyMs + "ms > 6500ms) – drossele Folge-Batch");
            await sleepWithImportCountdown(2500, "⏳ Latenz-Cooldown");
          } else if (batchLatencyMs > 4500) {
            backupImportJob._lastBatchHadLatencyCooldown = true;
            await sleepWithImportCountdown(1200, "🛡️ Adaptives Pacing");
          } else if (!hadRateWarning) {
            const isFreeProf = (state.adminWorkerSpeedProfile || "free_turbo") === "free_turbo";
            const gentleGapMs = Number(backupImportJob._postOverloadRecoveryBatches || 0) > 0
              ? 1200
              : (isFreeProf ? (isPreResolvedFastBatch ? 360 : 550) : 260);
            await new Promise(res => setTimeout(res, gentleGapMs));
          }
        }

        // Restliche im Browser vorgemerkte 'both'-Modus Playlist-Verknüpfungen gesammelt nachziehen
        if (!backupImportJob.authAbortError && backupImportJob._pendingBothModePlaylistLinks instanceof Map && backupImportJob._pendingBothModePlaylistLinks.size > 0) {
          await flushPendingBothModePlaylistLinks(true);
        }
        backupImportJob.running = false;
        const remainingPendingLinks = backupImportJob._pendingBothModePlaylistLinks instanceof Map ? backupImportJob._pendingBothModePlaylistLinks.size : 0;
        if (backupImportJob.cursor >= backupImportJob.entries.length && backupImportJob.entries.length > 0 && !backupImportJob.authAbortError) {
          saveBackupCheckpointClient(true);
          clearClientMediaCaches();
          if (remainingPendingLinks > 0) {
            pushRecentImportLog("⚠️ Import verarbeitet, aber " + remainingPendingLinks + " Playlist-Verknüpfung(en) konnten wegen Worker-Überlastung (503) noch nicht gesichert werden.");
            showHudToast("⚠️ Import fertig, aber " + remainingPendingLinks + " Playlist-Verknüpfung(en) noch offen (Worker-Überlastung).");
          } else {
            showHudToast("🎉 Smart-Import 100% abgeschlossen! Alle Einträge sind dauerhaft in D1 gespeichert.");
          }
        }
        renderBackupImportBoxDom();
      }

      function pauseBackupImport() {
        backupImportJob.paused = true;
        backupImportJob.running = false;
        saveBackupCheckpointClient(true);
        showHudToast("⏸️ Pausiert & Checkpoint bei #" + backupImportJob.cursor + " gespeichert.");
        renderBackupImportBoxDom();
      }

      function resetBackupImport(clearSaved = false) {
        if (clearSaved) {
          clearBackupCheckpointClient();
          backupImportJob.savedCheckpoint = null;
        }
        backupImportJob.paused = true;
        backupImportJob.running = false;
        backupImportJob.cursor = 0;
        backupImportJob.moviesSaved = 0;
        backupImportJob.seriesSaved = 0;
        backupImportJob.duplicatesInDb = 0;
        backupImportJob.mergedQualitiesInDb = 0;
        backupImportJob.uncertainCount = 0;
        backupImportJob.failedCount = 0;
        backupImportJob.startedAt = 0;
        backupImportJob._freshLogsResetDone = false;
        backupImportJob.cursorRetries = {};
        backupImportJob.authAbortError = null;
        backupImportJob.circuitBreakerNotice = null;
        backupImportJob.overloadStreak = 0;
        backupImportJob._zeroProgressStreak = 0;
        backupImportJob._postOverloadRecoveryBatches = 0;
        backupImportJob._processedMsgIds = new Set();
        backupImportJob.recentLog = [];
        backupImportJob.livePosterFeed = [];
        backupImportJob.reviewItems = [];
        backupImportJob.activeSubTab = "dashboard";
        renderBackupImportBoxDom();
      }

      let adminD1QueueActionInFlight = false;

      async function runServerD1QueueStepAdmin(rounds = 2) {
        if (adminD1QueueActionInFlight) return;
        adminD1QueueActionInFlight = true;
        setBusyState(true, "⏳ Verarbeite nächsten Batch aus der D1-Import-Warteschlange...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/import-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "step", rounds })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "D1-Import-Batch konnte nicht ausgeführt werden."));
            return;
          }
          await loadAdminPanelView(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim D1-Import-Batch: " + (err?.message || "unbekannt"));
        } finally {
          adminD1QueueActionInFlight = false;
          setBusyState(false);
        }
      }

      async function clearServerD1QueueAdmin() {
        if (adminD1QueueActionInFlight) return;
        adminD1QueueActionInFlight = true;
        try {
          const ok = await showCustomConfirm("Gesamte D1-Import-Warteschlange wirklich leeren?", "🗑️ Queue leeren");
          if (!ok) return;
          setBusyState(true, "🗑️ Leere D1-Import-Warteschlange...");
          const r = await apiFetchJson(API_BASE + "/admin/import-queue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "clear" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "D1-Warteschlange konnte nicht geleert werden."));
            return;
          }
          showHudToast("🗑️ D1-Warteschlange geleert");
          await loadAdminPanelView(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Leeren der D1-Warteschlange: " + (err?.message || "unbekannt"));
        } finally {
          adminD1QueueActionInFlight = false;
          setBusyState(false);
        }
      }

      let adminPlaylistMutationInFlight = false;

      async function adminCreatePlaylistPrompt() {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const targetUid = state.adminPlaylistTargetChatId || chatId;
          const defaultMode = targetUid === "bot_vip" ? "vip_stream" : "both";
          const name = await showCustomPrompt("🎵 Name für die neue Custom Playlist (Ziel: " + (targetUid === "bot_vip" ? "🤖 Globale Bot-VIP-Playlist" : ("User ID " + targetUid)) + "):", "");
          if (!name || !name.trim()) return;
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "create", targetChatId: targetUid, name: name.trim(), playlistMode: defaultMode })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Playlist konnte nicht angelegt werden."));
            return;
          }
          if (r?.folder?.id) {
            state.adminEditingFolderId = r.folder.id;
          }
          showHudToast("✅ Playlist „" + name.trim() + "“ angelegt");
          await loadAdminPanelView();
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      async function adminTogglePlaylist(targetUid, folderId) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "toggle", targetChatId: targetUid, folderId })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Playlist-Status konnte nicht geändert werden."));
            return;
          }
          await loadAdminPanelView();
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      let adminPlaylistBatchOpInFlight = false;

      async function postAdminPlaylistBatchWithBackoffClient(payload, progBox, statusLabel) {
        const MAX_ATTEMPTS = 3;
        let lastRes = null;
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          let r = null;
          try {
            r = await apiFetchJson(API_BASE + "/admin/playlists", {
              method: "POST",
              noRetry: true,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload)
            });
          } catch (netErr) {
            r = {
              ok: false,
              _httpStatus: Number(netErr?.httpStatus || 0),
              retryAfterMs: Number(netErr?.retryAfterMs || 0),
              error: netErr?.message || "Netzwerkfehler"
            };
          }
          lastRes = r;
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            return {
              ok: false,
              authAborted: true,
              _httpStatus: Number(r._httpStatus || 403),
              error: "Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Sitzung abgelaufen.")
            };
          }
          if (r && r.ok) return r;
          const st = Number(r?._httpStatus || 0);
          const isTransient = st === 0 || st === 429 || st === 502 || st === 503 || st === 504 || st === 524;
          if (!isTransient || attempt >= MAX_ATTEMPTS - 1) {
            return r || { ok: false, error: "Serverfehler" };
          }
          const serverRetryMs = Math.min(
            30000,
            Math.max(
              Number(r?.retryAfterMs || 0),
              Number(r?.retryAfterSec || r?.retry_after || 0) * 1000
            )
          );
          const expWaitMs = Math.min(8000, 1500 * Math.pow(2, attempt)) + Math.floor(Math.random() * 450);
          const waitMs = Math.max(expWaitMs, serverRetryMs);
          if (progBox) {
            tpMountSafeTemplateClient(progBox, '<div style="font-size:12px;color:#fbbf24">⏳ ' + esc(statusLabel) + ': Server kurz ausgelastet (HTTP ' + (st || "Netzwerk") + '), warte ' + (waitMs / 1000).toFixed(1) + 's vor Versuch ' + (attempt + 2) + '/' + MAX_ATTEMPTS + '...</div>');
          }
          await new Promise(res => setTimeout(res, waitMs));
        }
        return lastRes || { ok: false, error: "Serverfehler" };
      }

      async function adminSetPlaylistMode(targetUid, folderId, nextMode) {
        if (adminPlaylistBatchOpInFlight) {
          showHudToast("⏳ Eine Playlist-Batch-Aktion läuft bereits...");
          return;
        }
        adminPlaylistBatchOpInFlight = true;
        const progBox = document.getElementById("adminPlaylistBatchProgressBox");
        let offset = 0;
        const limit = 25;
        let hasMore = true;
        let totalSynced = 0;
        let abortedOnError = false;
        let authAborted = false;
        let batchSteps = 0;

        if (progBox) {
          progBox.style.display = "block";
          tpMountSafeTemplateClient(progBox, '<div style="font-size:12px;color:#38bdf8">⚙️ Schalte Playlist-Modus in 25er-Batches um...</div>');
        }
        try {
          while (hasMore && batchSteps < 2000) {
            batchSteps++;
            const r = await postAdminPlaylistBatchWithBackoffClient({
              action: "set_mode",
              targetChatId: targetUid,
              folderId,
              playlistMode: nextMode,
              offset,
              limit
            }, progBox, "Modus-Wechsel");
            if (!r || !r.ok) {
              abortedOnError = true;
              authAborted = Boolean(r?.authAborted || r?._httpStatus === 401 || r?._httpStatus === 403);
              showHudToast((authAborted ? "⛔ " : "⚠️ Modus-Wechsel abgebrochen: ") + (r?.error || "Serverfehler"));
              break;
            }
            totalSynced += Number(r.syncedVipCount || 0);
            const nextOffsetVal = Number(r.nextOffset || (offset + limit));
            hasMore = Boolean(r.hasMore && Number.isFinite(nextOffsetVal) && nextOffsetVal > offset);
            offset = Number.isFinite(nextOffsetVal) && nextOffsetVal > offset ? nextOffsetVal : (offset + limit);
            const total = Math.max(1, Number(r.total || offset));
            const pct = Math.min(100, Math.round((offset / total) * 100));
            if (progBox) {
              tpMountSafeTemplateClient(progBox, '<div style="display:flex;justify-content:space-between;font-size:12px;color:#34d399;margin-bottom:4px">' +
                  '<span>⚡ Synchronisiere Playlist-Modus in 25er-Batches...</span>' +
                  '<b>' + Math.min(offset, total) + ' / ' + total + ' (' + pct + '%)</b>' +
                '</div>' +
                '<div style="width:100%;height:8px;background:#1e293b;border-radius:999px;overflow:hidden">' +
                  '<div style="width:' + pct + '%;height:100%;background:#10b981;transition:width 0.2s"></div>' +
                '</div>');
            }
            if (hasMore) await new Promise(res => setTimeout(res, 140));
          }
          if (!authAborted) {
            clearClientMediaCaches();
            if (!abortedOnError) {
              const modeLabel = nextMode === "vip_stream" ? "🌟 VIP-Stream-Playlist" : nextMode === "watchlist" ? "🔖 Merkliste" : "⚡ VIP-Stream + Merkliste";
              showHudToast("✅ Modus gesetzt: " + modeLabel + " (" + totalSynced + " Einträge in 25er-Batches verarbeitet)");
            }
            await loadAdminPanelView();
          }
        } finally {
          adminPlaylistBatchOpInFlight = false;
          setBusyState(false);
        }
      }

      async function adminCopyPlaylistBatchClient(sourceUid, sourceFolderId, sourceFolderName) {
        if (adminPlaylistBatchOpInFlight) {
          showHudToast("⏳ Eine Playlist-Batch-Aktion läuft bereits...");
          return;
        }
        const defaultName = String(sourceFolderName || "Playlist") + " (VIP-Kopie)";
        const targetName = await showCustomPrompt("📋 Name der Ziel-Playlist (wird in 25er-Batches ohne Cloudflare-Limit kopiert):", defaultName);
        if (!targetName || !targetName.trim()) return;
        if (adminPlaylistBatchOpInFlight) {
          showHudToast("⏳ Eine Playlist-Batch-Aktion läuft bereits...");
          return;
        }
        adminPlaylistBatchOpInFlight = true;

        const progBox = document.getElementById("adminPlaylistBatchProgressBox");
        let offset = 0;
        const limit = 25;
        let hasMore = true;
        let totalCopied = 0;
        let abortedOnError = false;
        let authAborted = false;
        let batchSteps = 0;

        if (progBox) {
          progBox.style.display = "block";
          tpMountSafeTemplateClient(progBox, '<div style="font-size:12px;color:#38bdf8">📋 Starte 25er-Batch-Kopie für „' + esc(targetName.trim()) + '“...</div>');
        }

        try {
          while (hasMore && batchSteps < 2000) {
            batchSteps++;
            const r = await postAdminPlaylistBatchWithBackoffClient({
              action: "copy_playlist_batch",
              sourceChatId: sourceUid,
              sourceFolderId: sourceFolderId,
              targetChatId: "bot_vip",
              targetFolderName: targetName.trim(),
              targetMode: "both",
              offset,
              limit
            }, progBox, "Batch-Kopie");
            if (!r || !r.ok) {
              abortedOnError = true;
              authAborted = Boolean(r?.authAborted || r?._httpStatus === 401 || r?._httpStatus === 403);
              showHudToast((authAborted ? "⛔ " : ("⚠️ Batch-Kopie gestoppt bei #" + offset + ": ")) + (r?.error || "Fehler"));
              break;
            }
            totalCopied += Number(r.copiedInBatch || 0);
            const nextOffsetVal = Number(r.nextOffset || (offset + limit));
            hasMore = Boolean(r.hasMore && Number.isFinite(nextOffsetVal) && nextOffsetVal > offset);
            offset = Number.isFinite(nextOffsetVal) && nextOffsetVal > offset ? nextOffsetVal : (offset + limit);
            const total = Math.max(1, Number(r.total || offset));
            const pct = Math.min(100, Math.round((offset / total) * 100));
            if (progBox) {
              tpMountSafeTemplateClient(progBox, '<div style="display:flex;justify-content:space-between;font-size:12px;color:#34d399;margin-bottom:4px">' +
                  '<span>📋 Kopiere in 25er-Batches nach „' + esc(r.targetFolderName || targetName.trim()) + '“...</span>' +
                  '<b>' + Math.min(offset, total) + ' / ' + total + ' (' + pct + '%)</b>' +
                '</div>' +
                '<div style="width:100%;height:8px;background:#1e293b;border-radius:999px;overflow:hidden">' +
                  '<div style="width:' + pct + '%;height:100%;background:linear-gradient(90deg,#0ea5e9,#10b981);transition:width 0.2s"></div>' +
                '</div>');
            }
            if (hasMore) await new Promise(res => setTimeout(res, 140));
          }

          if (!authAborted) {
            clearClientMediaCaches();
            if (!abortedOnError) {
              showHudToast("✅ Playlist komplett kopiert (" + totalCopied + " Titel in 25er-Batches übertragen)!");
            }
            await loadAdminPanelView();
          }
        } finally {
          adminPlaylistBatchOpInFlight = false;
          setBusyState(false);
        }
      }

      async function adminOpenPlaylistEditor(targetUid, folderId) {
        state.adminPlaylistTargetChatId = String(targetUid || chatId);
        state.adminEditingFolderId = String(folderId || "");
        state.adminTab = "playlists";
        await loadAdminPanelView();
      }

      async function adminOpenBotVipPlaylistDirect() {
        state.adminPlaylistTargetChatId = "bot_vip";
        state.adminEditingFolderId = "";
        state.adminTab = "playlists";
        await loadAdminPanelView();
      }

      async function adminReorderPlaylistItem(targetUid, folderId, itemUid, direction) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "reorder_item", targetChatId: targetUid, folderId, uid: itemUid, direction })
          });
          if (r && r.ok) {
            await loadAdminPanelView();
          } else {
            showHudToast("⚠️ " + (r?.error || "Reihenfolge konnte nicht geändert werden."));
          }
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      async function adminRemovePlaylistItem(targetUid, folderId, itemUid) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "remove_item", targetChatId: targetUid, folderId, uid: itemUid })
          });
          if (r && r.ok) {
            showHudToast("➖ Titel nur aus Playlist entfernt (bleibt in D1 erhalten)");
            await loadAdminPanelView();
          } else {
            showHudToast("⚠️ " + (r?.error || "Titel konnte nicht aus Playlist entfernt werden."));
          }
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      function adminDeletePlaylistItemFromBtn(btn) {
        if (!btn) return;
        const targetUid = String(btn.getAttribute("data-target-uid") || state.adminPlaylistTargetChatId || "");
        const folderId = String(btn.getAttribute("data-folder-id") || "");
        const itemUid = String(btn.getAttribute("data-item-uid") || "");
        const typeCode = String(btn.getAttribute("data-type") || "m");
        const tmdbId = Number(btn.getAttribute("data-tmdb-id") || 0);
        const title = String(btn.getAttribute("data-title") || "");
        adminDeletePlaylistItemFromD1(targetUid, folderId, itemUid, typeCode, tmdbId, title);
      }

      async function adminDeletePlaylistItemFromD1(targetUid, folderId, itemUid, typeCode, tmdbId, title) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const ok = await showCustomConfirm(
            'Möchtest du "' + (title || ('TMDb #' + tmdbId)) + '" wirklich KOMPLETT aus der D1-Datenbank & dem Telegram-Bot löschen (inkl. aller verknüpften Video-Streams) UND aus der Playlist entfernen?',
            '🗑️ Komplett aus D1 + Bot löschen'
          );
          if (!ok) return;
          setBusyState(true, "🗑️ Lösche Titel + Streams aus D1 & Playlist...");
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "delete_from_d1",
              targetChatId: targetUid,
              folderId,
              uid: itemUid,
              typeCode,
              tmdbId
            })
          });
          if (r && r.ok) {
            clearClientMediaCaches();
            showHudToast("🗑️ Titel komplett aus D1, Bot & Playlist gelöscht");
            await loadAdminPanelView();
          } else {
            showHudToast("⚠️ " + (r?.error || "Löschen aus D1 fehlgeschlagen."));
          }
        } finally {
          adminPlaylistMutationInFlight = false;
          setBusyState(false);
        }
      }

      async function adminSyncBotVipFromD1Client(forceIncludeHidden) {
        if (adminPlaylistBatchOpInFlight) {
          showHudToast("⏳ Eine Playlist-Batch-Aktion läuft bereits...");
          return;
        }
        adminPlaylistBatchOpInFlight = true;
        const progBox = document.getElementById("adminPlaylistBatchProgressBox");
        let offset = 0;
        const limit = 25;
        let hasMore = true;
        let totalAdded = 0;
        let lastTotalInPlaylist = 0;
        let abortedOnError = false;
        let authAborted = false;
        let batchSteps = 0;

        if (progBox) {
          progBox.style.display = "block";
          tpMountSafeTemplateClient(progBox, '<div style="font-size:12px;color:#38bdf8">🔄 Synchronisiere D1-Katalog in 25er-Batches (umgeht Cloudflare 50-Subrequest-Limit)...</div>');
        }
        try {
          while (hasMore && batchSteps < 2000) {
            batchSteps++;
            const r = await postAdminPlaylistBatchWithBackoffClient({
              action: "sync_d1",
              targetChatId: "bot_vip",
              folderId: state.adminEditingFolderId || "pl_bot_vip_default",
              forceIncludeHidden: Boolean(forceIncludeHidden && offset === 0),
              offset,
              limit
            }, progBox, "D1-Bot-Sync");
            if (!r || !r.ok) {
              abortedOnError = true;
              authAborted = Boolean(r?.authAborted || r?._httpStatus === 401 || r?._httpStatus === 403);
              showHudToast((authAborted ? "⛔ " : "⚠️ ") + (r?.error || "D1-Synchronisation fehlgeschlagen."));
              break;
            }
            totalAdded += Number(r.addedCount || r.syncedAddedCount || 0);
            lastTotalInPlaylist = Number(r.totalInPlaylist || lastTotalInPlaylist);
            const nextOffsetVal = Number(r.nextOffset || (offset + limit));
            hasMore = Boolean(r.hasMore && Number.isFinite(nextOffsetVal) && nextOffsetVal > offset);
            offset = Number.isFinite(nextOffsetVal) && nextOffsetVal > offset ? nextOffsetVal : (offset + limit);
            const totalInD1 = Math.max(1, Number(r.totalInD1 || offset));
            const pct = Math.min(100, Math.round((offset / totalInD1) * 100));
            if (progBox) {
              tpMountSafeTemplateClient(progBox, '<div style="display:flex;justify-content:space-between;font-size:12px;color:#38bdf8;margin-bottom:4px">' +
                  '<span>🔄 Synchronisiere D1 → Bot-VIP Playlist (25er-Batches)...</span>' +
                  '<b>' + Math.min(offset, totalInD1) + ' / ' + totalInD1 + ' (' + pct + '%)</b>' +
                '</div>' +
                '<div style="width:100%;height:8px;background:#1e293b;border-radius:999px;overflow:hidden">' +
                  '<div style="width:' + pct + '%;height:100%;background:#38bdf8;transition:width 0.2s"></div>' +
                '</div>');
            }
            if (hasMore) await new Promise(res => setTimeout(res, 140));
          }
          if (!authAborted) {
            clearClientMediaCaches();
            state.adminPlaylistTargetChatId = "bot_vip";
            if (!abortedOnError) {
              showHudToast("✅ D1-Bot-Sync abgeschlossen: " + lastTotalInPlaylist + " Titel in Bot-VIP-Playlist (" + totalAdded + " neu in 25er-Batches verknüpft)");
            }
            await loadAdminPanelView();
          }
        } finally {
          adminPlaylistBatchOpInFlight = false;
          setBusyState(false);
        }
      }

      async function adminAddPlaylistItemClient(targetUid, folderId) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        const qInp = document.getElementById("plEditorAddQueryInp");
        const tSel = document.getElementById("plEditorAddTypeSel");
        const qualInp = document.getElementById("plEditorAddQualInp");
        const query = (qInp ? qInp.value : "").trim();
        const typeCode = tSel ? tSel.value : "auto";
        const quality = (qualInp ? qualInp.value : "1080p").trim() || "1080p";
        if (!query) {
          showHudToast("⚠️ Bitte Titel oder TMDb-ID eingeben.");
          return;
        }
        adminPlaylistMutationInFlight = true;
        setBusyState(true, "➕ Suche & füge „" + query + "“ zur Playlist hinzu...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "add_item", targetChatId: targetUid, folderId, query, typeCode, quality })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Konnte Titel nicht hinzufügen."));
            return;
          }
          clearClientMediaCaches();
          if (qInp) qInp.value = "";
          showHudToast("✅ Hinzugefügt: " + (r.addedItem?.cleanTitle || query));
          await loadAdminPanelView();
        } finally {
          adminPlaylistMutationInFlight = false;
          setBusyState(false);
        }
      }

      function adminCopyPlaylistBatchFromBtn(btn) {
        if (!btn) return;
        const targetUid = String(btn.getAttribute("data-target-uid") || state.adminPlaylistTargetChatId || "");
        const folderId = String(btn.getAttribute("data-folder-id") || "");
        const name = String(btn.getAttribute("data-name") || "");
        adminCopyPlaylistBatchClient(targetUid, folderId, name);
      }

      function adminRenamePlaylistFromBtn(btn) {
        if (!btn) return;
        const targetUid = String(btn.getAttribute("data-target-uid") || state.adminPlaylistTargetChatId || "");
        const folderId = String(btn.getAttribute("data-folder-id") || "");
        const name = String(btn.getAttribute("data-name") || "");
        adminRenamePlaylist(targetUid, folderId, name);
      }

      function adminDeletePlaylistFromBtn(btn) {
        if (!btn) return;
        const targetUid = String(btn.getAttribute("data-target-uid") || state.adminPlaylistTargetChatId || "");
        const folderId = String(btn.getAttribute("data-folder-id") || "");
        const name = String(btn.getAttribute("data-name") || "");
        adminDeletePlaylist(targetUid, folderId, name);
      }

      async function adminRenamePlaylist(targetUid, folderId, currentName) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const nextName = await showCustomPrompt("✏️ Neuer Custom Name für diese Playlist:", currentName || "");
          if (!nextName || !nextName.trim()) return;
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "rename", targetChatId: targetUid, folderId, name: nextName.trim() })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Playlist konnte nicht umbenannt werden."));
            return;
          }
          showHudToast("✅ Playlist umbenannt");
          await loadAdminPanelView();
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      async function adminDeletePlaylist(targetUid, folderId, currentName) {
        if (adminPlaylistMutationInFlight || adminPlaylistBatchOpInFlight) return;
        adminPlaylistMutationInFlight = true;
        try {
          const ok = await showCustomConfirm('Playlist "' + (currentName || folderId) + '" (User ' + targetUid + ') samt aller Einträge wirklich löschen?', '🗑️ Löschen');
          if (!ok) return;
          const r = await apiFetchJson(API_BASE + "/admin/playlists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "delete", targetChatId: targetUid, folderId })
          });
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Playlist konnte nicht gelöscht werden."));
            return;
          }
          if (String(state.adminEditingFolderId) === String(folderId)) {
            state.adminEditingFolderId = "";
          }
          showHudToast("🗑️ Playlist gelöscht");
          await loadAdminPanelView();
        } finally {
          adminPlaylistMutationInFlight = false;
        }
      }

      async function copyAdminTextToClipboardClient(text, label = "Text") {
        const val = String(text || "").trim();
        if (!val) return;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(val);
            showHudToast("📋 " + label + " in die Zwischenablage kopiert!");
            return;
          }
        } catch (e) {}
        const ta = document.createElement("textarea");
        ta.value = val;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch (e) {}
        document.body.removeChild(ta);
        showHudToast("📋 " + label + " kopiert!");
      }

      let adminBotSetupInFlight = false;

      async function adminSetVideoCoverModeClient(mode) {
        if (adminBotSetupInFlight) return;
        const cleanMode = ["backdrop", "poster", "off"].includes(mode) ? mode : "backdrop";
        adminBotSetupInFlight = true;
        setBusyState(true, "🖼️ Speichere Bot API 8.3 Video-Cover-Modus (" + cleanMode + ")...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "set_cover_mode", videoCoverMode: cleanMode })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte."));
            return;
          }
          if (r && r.ok) {
            state.adminVideoCoverMode = r.videoCoverMode || cleanMode;
            if (window._lastAdminOverviewCache) {
              window._lastAdminOverviewCache.botSetup = {
                ...(window._lastAdminOverviewCache.botSetup || {}),
                videoCoverMode: state.adminVideoCoverMode
              };
            }
            const labelMap = {
              backdrop: "🖼️ 16:9 Szenenbild (TMDb Backdrop mit Poster-Fallback)",
              poster: "🎬 2:3 Filmplakat (TMDb Poster)",
              off: "⚪ Deaktiviert (Kein Cover-Embedding)"
            };
            showHudToast("✅ Bot API 8.3 Video-Cover: " + (labelMap[state.adminVideoCoverMode] || state.adminVideoCoverMode));
            loadAdminPanelView(false);
          } else {
            showHudToast("⚠️ " + (r?.error || "Konnte Cover-Modus nicht speichern."));
          }
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Speichern des Cover-Modus: " + (err?.message || "unbekannt"));
        } finally {
          adminBotSetupInFlight = false;
          setBusyState(false);
        }
      }

      function getEffectiveImportBatchSizeClient() {
        if (!state.adminWorkerSpeedProfile) {
          try {
            state.adminWorkerSpeedProfile = localStorage.getItem("tma_worker_speed_profile") || "free_turbo";
          } catch (e) {
            state.adminWorkerSpeedProfile = "free_turbo";
          }
        }
        const prof = String(state.adminWorkerSpeedProfile || "free_turbo");
        if (prof === "paid_pro") return 20;
        if (prof === "balanced") return 8;
        return 4;
      }

      async function adminSetWorkerSpeedProfileClient(profileKey) {
        if (adminBotSetupInFlight) return;
        const cleanProf = ["free_turbo", "balanced", "paid_pro"].includes(profileKey) ? profileKey : "free_turbo";
        const prevProf = state.adminWorkerSpeedProfile || "free_turbo";
        adminBotSetupInFlight = true;
        setBusyState(true, "⚡ Aktiviere Worker Geschwindigkeits-Profil (" + cleanProf + ")...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "set_speed_profile", speedProfile: cleanProf })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            state.adminWorkerSpeedProfile = prevProf;
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte."));
            return;
          }
          if (!r || !r.ok) {
            state.adminWorkerSpeedProfile = prevProf;
            showHudToast("⚠️ " + (r?.error || "Worker-Profil konnte nicht auf dem Server gespeichert werden."));
            return;
          }
          state.adminWorkerSpeedProfile = r.speedProfile || cleanProf;
          try {
            localStorage.setItem("tma_worker_speed_profile", state.adminWorkerSpeedProfile);
          } catch (e) {}
          if (window._lastAdminOverviewCache) {
            window._lastAdminOverviewCache.botSetup = {
              ...(window._lastAdminOverviewCache.botSetup || {}),
              speedProfile: state.adminWorkerSpeedProfile,
              speedProfileConfig: r.speedProfileConfig || null
            };
          }
          const labelMap = {
            free_turbo: "🛡️ Free-Tier Turbo (10ms CPU Schutz • 4er-Micro-Batch • 18 Subreq / 3.6s Guard)",
            balanced: "⚖️ Ausgewogen (8er-Batch • 26 Subreq / 4.8s Guard)",
            paid_pro: "🚀 Paid Worker Pro (20er-Batch • 40 Subreq / 6.8s Guard)"
          };
          showHudToast("⚡ Worker-Profil aktiv: " + (labelMap[state.adminWorkerSpeedProfile] || state.adminWorkerSpeedProfile));
          renderBackupImportBoxDom();
          if (state.currentView === "admin") {
            loadAdminPanelView(false);
          }
        } catch (err) {
          state.adminWorkerSpeedProfile = prevProf;
          showHudToast("⚠️ Netzwerkfehler beim Speichern des Worker-Profils: " + (err?.message || "unbekannt"));
        } finally {
          adminBotSetupInFlight = false;
          setBusyState(false);
        }
      }

      async function adminRunBotMiniAppSetupClient() {
        if (adminBotSetupInFlight) return;
        const urlInp = document.getElementById("adminBotMiniAppUrlInp");
        const btnTextInp = document.getElementById("adminBotMenuBtnTextInp");
        const _defaultWorkerOrigin = (typeof getSafeWorkerOriginClient === "function" ? getSafeWorkerOriginClient() : String((__TMA_BOOT && __TMA_BOOT.workerOrigin) || "").replace(/\\/+$/, ""));
        const webAppUrl = (urlInp && urlInp.value ? urlInp.value.trim() : _defaultWorkerOrigin).replace(/\\/+$/, "");
        const buttonText = (btnTextInp && btnTextInp.value ? btnTextInp.value.trim() : "🍿 Mediathek") || "🍿 Mediathek";
        adminBotSetupInFlight = true;
        setBusyState(true, "🚀 Aktiviere Telegram Chat-Menü-Button (setChatMenuButton) & Bot-Befehle (setMyCommands)...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "setup_miniapp_menu",
              webAppUrl,
              buttonText
            })
          });
          const statusEl = document.getElementById("adminBotSetupStatusMsg");
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            if (statusEl) {
              statusEl.style.display = "block";
              statusEl.style.color = "#f87171";
              statusEl.textContent = authTxt;
            }
            showHudToast(authTxt);
            return;
          }
          if (r && r.ok) {
            if (window._lastAdminOverviewCache) {
              window._lastAdminOverviewCache.botSetup = {
                ...(window._lastAdminOverviewCache.botSetup || {}),
                webAppUrl: r.webAppUrl || webAppUrl
              };
            }
            if (statusEl) {
              statusEl.style.display = "block";
              statusEl.style.color = "#34d399";
              tpMountSafeTemplateClient(statusEl, "✅ <b>Erfolgreich aktiviert!</b> Der permanente Button <b>„" + esc(r.buttonText || buttonText) + "“</b> unten links im Telegram-Chat (<code>setChatMenuButton</code>) sowie alle Schnellbefehle (<code>setMyCommands</code>) und der Inline-Suche-Button sind jetzt live geschaltet.");
            }
            showHudToast("🚀 Mini-App Menü-Button („" + (r.buttonText || buttonText) + "“) & Befehle live aktiviert!");
          } else {
            if (statusEl) {
              statusEl.style.display = "block";
              statusEl.style.color = "#f87171";
              statusEl.textContent = "⚠️ " + (r?.error || "Fehler bei der Telegram-Aktivierung. Prüfe, ob TELEGRAM_BOT_TOKEN in Cloudflare gesetzt ist.");
            }
            showHudToast("⚠️ " + (r?.error || "Telegram API Rückmeldung prüfen."));
          }
        } catch (err) {
          const statusEl = document.getElementById("adminBotSetupStatusMsg");
          const msg = "⚠️ Netzwerkfehler beim Aktivieren des Bot-Menüs: " + (err?.message || "unbekannt");
          if (statusEl) {
            statusEl.style.display = "block";
            statusEl.style.color = "#f87171";
            statusEl.textContent = msg;
          }
          showHudToast(msg);
        } finally {
          adminBotSetupInFlight = false;
          setBusyState(false);
        }
      }
