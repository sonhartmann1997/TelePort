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
        const webAppUrl = (urlInp && urlInp.value ? urlInp.value.trim() : window.location.origin).replace(/\\/+$/, "");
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

      async function downloadNeonBotAssetPngClient(kind) {
        const isSplash = kind === "splash_640x360";
        const width = isSplash ? 640 : 512;
        const height = isSplash ? 360 : 512;
        const fileName = isSplash
          ? "telegram-miniapp-splashscreen-640x360.png"
          : "telegram-bot-profilbild-512x512.png";
        const srcUrl = isSplash
          ? "/assets/telegram_miniapp_splash_neon.jpg"
          : "/assets/telegram_bot_avatar_neon.jpg";

        showHudToast("🎨 Rendere hochauflösendes PNG (" + width + "×" + height + " px)...");

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          showHudToast("⚠️ Canvas wird von diesem Browser nicht unterstützt.");
          return;
        }

        // 1. Deep Neon-Cinema Background Fallback
        const bgGrad = ctx.createLinearGradient(0, 0, width, height);
        bgGrad.addColorStop(0, "#070B19");
        bgGrad.addColorStop(0.5, "#0B1021");
        bgGrad.addColorStop(1, "#12092B");
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        // 2. Load generated artwork & draw cover-fit
        const loadedImg = await new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            try {
              const scale = Math.max(width / img.width, height / img.height);
              const drawW = img.width * scale;
              const drawH = img.height * scale;
              const dx = (width - drawW) / 2;
              const dy = (height - drawH) / 2;
              ctx.drawImage(img, dx, dy, drawW, drawH);
              resolve(true);
            } catch (e) {
              resolve(false);
            }
          };
          img.onerror = () => resolve(false);
          img.src = srcUrl;
        });

        if (!loadedImg) {
          // Procedural Neon-Cinema Emblem Fallback (for standalone Worker without static assets)
          const cx = width / 2;
          const cy = isSplash ? height * 0.44 : height * 0.5;
          const rOuter = isSplash ? 76 : 145;
          const glow = ctx.createRadialGradient(cx, cy, rOuter * 0.15, cx, cy, rOuter * 1.45);
          glow.addColorStop(0, "rgba(0, 240, 255, 0.38)");
          glow.addColorStop(0.55, "rgba(139, 92, 246, 0.24)");
          glow.addColorStop(1, "rgba(7, 11, 25, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(cx, cy, rOuter * 1.45, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.strokeStyle = "#00F0FF";
          ctx.lineWidth = isSplash ? 5 : 9;
          ctx.beginPath();
          ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = "#8B5CF6";
          ctx.lineWidth = isSplash ? 3 : 6;
          ctx.beginPath();
          ctx.arc(cx, cy, rOuter * 0.76, 0, Math.PI * 2);
          ctx.stroke();

          const playGrad = ctx.createLinearGradient(cx - rOuter * 0.35, cy - rOuter * 0.4, cx + rOuter * 0.45, cy + rOuter * 0.4);
          playGrad.addColorStop(0, "#00F0FF");
          playGrad.addColorStop(1, "#8B5CF6");
          ctx.fillStyle = playGrad;
          ctx.beginPath();
          ctx.moveTo(cx - rOuter * 0.22, cy - rOuter * 0.36);
          ctx.lineTo(cx + rOuter * 0.38, cy);
          ctx.lineTo(cx - rOuter * 0.22, cy + rOuter * 0.36);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // 3. Subtle Neon-Cinema Glass Vignette & Crisp Branding Frame
        const radGrad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          width * 0.18,
          width * 0.5,
          height * 0.5,
          width * 0.72
        );
        radGrad.addColorStop(0, "rgba(7, 11, 25, 0.0)");
        radGrad.addColorStop(1, "rgba(7, 11, 25, 0.52)");
        ctx.fillStyle = radGrad;
        ctx.fillRect(0, 0, width, height);

        // Neon border glow
        ctx.save();
        ctx.strokeStyle = "rgba(0, 240, 255, 0.55)";
        ctx.lineWidth = isSplash ? 3 : 4;
        ctx.strokeRect(isSplash ? 6 : 8, isSplash ? 6 : 8, width - (isSplash ? 12 : 16), height - (isSplash ? 12 : 16));
        ctx.restore();

        if (isSplash) {
          // Bottom glass bar with crisp badge for 640x360 BotFather Mini-App Splash/Header
          const pillW = 290;
          const pillH = 38;
          const pillX = (width - pillW) / 2;
          const pillY = height - 54;
          ctx.save();
          ctx.fillStyle = "rgba(7, 11, 25, 0.82)";
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(pillX, pillY, pillW, pillH, 19);
          } else {
            ctx.rect(pillX, pillY, pillW, pillH);
          }
          ctx.fill();
          ctx.strokeStyle = "rgba(0, 240, 255, 0.65)";
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.font = "900 14px system-ui, -apple-system, sans-serif";
          ctx.fillStyle = "#F8FAFC";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("🎬 STREAMING MINI-APP • 4K UHD", width / 2, pillY + pillH / 2 + 1);
          ctx.restore();
        }

        canvas.toBlob((blob) => {
          if (!blob) {
            showHudToast("⚠️ PNG-Export fehlgeschlagen.");
            return;
          }
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = blobUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => {
            try {
              document.body.removeChild(a);
              URL.revokeObjectURL(blobUrl);
            } catch (e) {}
          }, 500);
          showHudToast("✅ " + fileName + " (" + width + "×" + height + " PNG) heruntergeladen!");
        }, "image/png");
      }

      // 1-Klick BotFather 512x512 Single-<path> SVG Download (exakt nach Telegram-Spezifikation: 512x512 + 1 einziges <path>-Element)
      function downloadBotFatherSinglePathSvgClient() {
        const singlePathSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><path fill="#00E5FF" fill-rule="evenodd" d="M256 28 C381.9 28 484 130.1 484 256 C484 381.9 381.9 484 256 484 C130.1 484 28 381.9 28 256 C28 130.1 130.1 28 256 28 Z M256 58 C146.6 58 58 146.6 58 256 C58 365.4 146.6 454 256 454 C365.4 454 454 365.4 454 256 C454 146.6 365.4 58 256 58 Z M256 96 C344.4 96 416 167.6 416 256 C416 344.4 344.4 416 256 416 C167.6 416 96 344.4 96 256 C96 167.6 167.6 96 256 96 Z M256 118 C179.8 118 118 179.8 118 256 C118 332.2 179.8 394 256 394 C332.2 394 394 332.2 394 256 C394 179.8 332.2 118 256 118 Z M136 168 L168 168 L168 200 L136 200 Z M136 240 L168 240 L168 272 L136 272 Z M136 312 L168 312 L168 344 L136 344 Z M344 168 L376 168 L376 200 L344 200 Z M344 240 L376 240 L376 272 L344 272 Z M344 312 L376 312 L376 344 L344 344 Z M210 184 L334 256 L210 328 Z"/></svg>';
        const blob = new Blob([singlePathSvg], { type: "image/svg+xml;charset=utf-8" });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = "bot-splashscreen-512x512.svg";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try {
            document.body.removeChild(a);
            URL.revokeObjectURL(blobUrl);
          } catch (e) {}
        }, 500);
        showHudToast("✅ bot-splashscreen-512x512.svg (512×512 • 1 <path>-Element) heruntergeladen!");
      }

      // 1-Klick BotFather 512x512 WEBP Download (Alternative für @BotFather Splashscreen / Icon)
      function downloadNeonBotAssetWebpClient() {
        const width = 512;
        const height = 512;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const bgGrad = ctx.createLinearGradient(0, 0, width, height);
        bgGrad.addColorStop(0, "#060A14");
        bgGrad.addColorStop(0.5, "#0B1328");
        bgGrad.addColorStop(1, "#111C38");
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        const cx = 256;
        const cy = 256;
        const glow = ctx.createRadialGradient(cx, cy, 24, cx, cy, 220);
        glow.addColorStop(0, "rgba(0, 229, 255, 0.42)");
        glow.addColorStop(0.55, "rgba(99, 102, 241, 0.25)");
        glow.addColorStop(1, "rgba(6, 10, 20, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, 220, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "#00E5FF";
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(cx, cy, 176, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "#6366F1";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(cx, cy, 132, 0, Math.PI * 2);
        ctx.stroke();

        const playGrad = ctx.createLinearGradient(195, 175, 335, 335);
        playGrad.addColorStop(0, "#00E5FF");
        playGrad.addColorStop(1, "#38BDF8");
        ctx.fillStyle = playGrad;
        ctx.beginPath();
        ctx.moveTo(212, 182);
        ctx.lineTo(334, 256);
        ctx.lineTo(212, 330);
        ctx.closePath();
        ctx.fill();

        canvas.toBlob((blob) => {
          if (!blob) {
            showHudToast("⚠️ WEBP-Export nicht unterstützt.");
            return;
          }
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = blobUrl;
          a.download = "bot-splashscreen-512x512.webp";
          document.body.appendChild(a);
          a.click();
          setTimeout(() => {
            try {
              document.body.removeChild(a);
              URL.revokeObjectURL(blobUrl);
            } catch (e) {}
          }, 500);
          showHudToast("✅ bot-splashscreen-512x512.webp (512×512 WEBP) heruntergeladen!");
        }, "image/webp", 0.94);
      }

      // Echtzeit Worker-Health-Monitor Widget (CPU-Laufzeit ms / 10ms Limit, Subrequests, Auto-Throttle & Sparkline)
      function renderWorkerHealthMonitorWidgetHtml(compact = false) {
        const st = window._workerHealthMonitorState || {
          history: [],
          lastCpuMs: 0.9,
          lastWallMs: 38,
          lastSubrequests: 1,
          lastD1Ops: 1,
          lastRoute: "/discover",
          status: "healthy",
          throttled: false,
          recommendedBatchSize: 5
        };
        const cpuMs = Number(st.lastCpuMs || 0.9);
        const cpuPct = Math.min(100, Math.max(4, Math.round((cpuMs / 10) * 100)));
        const isCrit = cpuMs >= 8.2 || st.status === "critical";
        const isWarn = !isCrit && (cpuMs >= 6.8 || st.status === "warning" || st.throttled);
        const barColor = isCrit
          ? "linear-gradient(90deg,#f59e0b,#e11d48)"
          : isWarn
            ? "linear-gradient(90deg,#0284c7,#f59e0b)"
            : "linear-gradient(90deg,#0284c7,#4f46e5,#10b981)";
        const badgeBg = isCrit
          ? "rgba(225,29,72,0.2);color:#fda4af;border:1px solid rgba(244,63,94,0.5)"
          : isWarn
            ? "rgba(245,158,11,0.2);color:#fde68a;border:1px solid rgba(245,158,11,0.5)"
            : "rgba(16,185,129,0.18);color:#34d399;border:1px solid rgba(16,185,129,0.4)";
        const badgeText = isCrit
          ? "🚨 CPU NAHE 10ms – AUTO-COOLDOWN (1/Batch)"
          : isWarn
            ? "🛡️ GEDROSSELT (" + (st.recommendedBatchSize || 2) + "/Batch)"
            : "🟢 OPTIMAL (<10ms Free-Limit)";
        const hist = Array.isArray(st.history) && st.history.length > 0
          ? st.history.slice(-14)
          : [{ cpuMs: 0.9, status: "healthy" }, { cpuMs: 1.2, status: "healthy" }, { cpuMs: cpuMs, status: st.status }];
        const sparkBars = hist.map(h => {
          const hPct = Math.min(100, Math.max(12, Math.round((Number(h.cpuMs || 1) / 10) * 100)));
          const c = h.cpuMs >= 8.2 ? "#e11d48" : h.cpuMs >= 6.8 ? "#f59e0b" : "#0ea5e9";
          return '<div title="CPU ' + Number(h.cpuMs || 0).toFixed(2) + 'ms (' + esc(h.route || '') + ')" style="flex:1;height:' + hPct + '%;background:' + c + ';border-radius:2px;min-width:5px"></div>';
        }).join("");

        return '<div class="worker-health-monitor-mount" style="background:var(--card);border:1px solid ' + (isCrit ? 'rgba(225,29,72,0.55)' : isWarn ? 'rgba(245,158,11,0.5)' : 'rgba(14,165,233,0.3)') + ';border-radius:10px;padding:' + (compact ? '10px' : '12px') + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px">' +
            '<div style="font-size:12px;font-weight:900;color:var(--text);display:flex;align-items:center;gap:6px">' +
              '<span>🩺 Echtzeit Worker-Health-Monitor</span>' +
              '<span style="font-size:10px;padding:2px 7px;border-radius:999px;' + badgeBg + '">' + badgeText + '</span>' +
            '</div>' +
            '<span style="font-size:11px;font-family:monospace;color:var(--blue);font-weight:800">' + cpuMs.toFixed(2) + ' ms / 10.0 ms CPU</span>' +
          '</div>' +
          '<div style="width:100%;height:10px;background:#050913;border-radius:999px;overflow:hidden;border:1px solid rgba(148,163,184,0.2);margin-bottom:8px;position:relative">' +
            '<div style="width:' + cpuPct + '%;height:100%;background:' + barColor + ';transition:width 0.25s ease"></div>' +
            '<div title="7ms Auto-Throttle Schwelle" style="position:absolute;left:70%;top:0;bottom:0;width:2px;background:rgba(245,158,11,0.85)"></div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;font-size:10.5px;margin-bottom:8px">' +
            '<div style="background:rgba(14,165,233,0.06);padding:5px 7px;border-radius:6px;border:1px solid rgba(148,163,184,0.14)">⚡ CPU: <b style="color:var(--blue)">' + cpuMs.toFixed(2) + 'ms</b></div>' +
            '<div style="background:rgba(14,165,233,0.06);padding:5px 7px;border-radius:6px;border:1px solid rgba(148,163,184,0.14)">⏱️ Netz: <b style="color:var(--text)">' + Number(st.lastWallMs || 40) + 'ms</b></div>' +
            '<div style="background:rgba(14,165,233,0.06);padding:5px 7px;border-radius:6px;border:1px solid rgba(148,163,184,0.14)">🔌 Subreq: <b style="color:#0ea5e9">' + Number(st.lastSubrequests || 1) + '/50</b></div>' +
            '<div style="background:rgba(14,165,233,0.06);padding:5px 7px;border-radius:6px;border:1px solid rgba(148,163,184,0.14)">📦 Batch: <b style="color:#10b981">' + Number(st.recommendedBatchSize || 5) + '/Req</b></div>' +
          '</div>' +
          '<div style="display:flex;align-items:flex-end;gap:3px;height:24px;background:#050913;padding:4px 6px;border-radius:6px;border:1px solid rgba(148,163,184,0.15)">' +
            sparkBars +
          '</div>' +
          (st.throttleReason ? '<div style="font-size:10.5px;color:#f59e0b;margin-top:6px">🛡️ ' + esc(st.throttleReason) + '</div>' : '<div style="font-size:10px;color:var(--muted);margin-top:5px">Ab 7.0ms CPU halbiert der Monitor die Batch-Größe vollautomatisch auf 1–2 und legt einen kurzen Cooldown ein.</div>') +
        '</div>';
      }

      window.updateWorkerHealthMonitorDom = function() {
        const mounts = document.querySelectorAll(".worker-health-monitor-mount");
        if (!mounts || mounts.length === 0) return;
        const freshHtml = renderWorkerHealthMonitorWidgetHtml(true);
        mounts.forEach(el => {
          const wrapper = document.createElement("div");
          tpMountSafeTemplateClient(wrapper, freshHtml);
          if (wrapper.firstElementChild) {
            el.replaceWith(wrapper.firstElementChild);
          }
        });
      };

      // Generiert ein kryptografisch starkes Webhook-Passwort (secret_token kompatibel: A-Z, a-z, 0-9, _, -)
      function generateRandomWebhookPasswordClient() {
        if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
          showHudToast("⚠️ Kryptografisch sicherer Zufallszahlengenerator (HTTPS / WebCrypto) nicht verfügbar.");
          return;
        }
        const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
        const arr = new Uint8Array(36);
        window.crypto.getRandomValues(arr);
        let token = "tp_wh_";
        for (let i = 0; i < arr.length; i++) {
          token += chars[arr[i] % chars.length];
        }
        const inp = document.getElementById("adminWebhookPasswordInp");
        if (inp) {
          inp.type = "text";
          inp.value = token;
        }
        refreshManualWebhookLinksUiClient();
        showHudToast("🔑 Sicheres Webhook-Passwort generiert – jetzt auf 'Speichern & bei Telegram registrieren' klicken!");
      }

      function computeManualWebhookLinksClient() {
        const urlInp = document.getElementById("adminWebhookUrlInp");
        const pwInp = document.getElementById("adminWebhookPasswordInp");
        const maxConnSel = document.getElementById("adminWebhookMaxConnSel");
        const dropChk = document.getElementById("adminWebhookDropPendingChk");
        const cachedSetup = window._lastAdminOverviewCache?.botSetup || {};
        const fallbackOrigin = String(location.origin || "").replace(/\\/$/, "");
        const webhookUrl = (urlInp && urlInp.value.trim()) ? urlInp.value.trim() : String(cachedSetup.webhookUrl || (fallbackOrigin + "/webhook"));
        let originBase = fallbackOrigin;
        try {
          originBase = new URL(webhookUrl).origin.replace(/\\/$/, "");
        } catch (e) {}
        const typedSecret = pwInp ? String(pwInp.value || "").trim().replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128) : "";
        const effectiveSecret = typedSecret || String(cachedSetup.activeWebhookSecret || "").trim();
        const maxConnections = maxConnSel ? Math.min(40, Math.max(1, Number(maxConnSel.value) || 8)) : (Number(cachedSetup.webhookMaxConnections) || 8);
        const dropPending = dropChk ? Boolean(dropChk.checked) : true;

        const workerParams = new URLSearchParams();
        if (dropPending) workerParams.set("drop_pending_updates", "1");
        workerParams.set("max_connections", String(maxConnections));
        const workerSetWebhookUrl = originBase + "/setwebhook?" + workerParams.toString();

        const tgParams = new URLSearchParams();
        tgParams.set("url", webhookUrl);
        tgParams.set("max_connections", String(maxConnections));
        tgParams.set("drop_pending_updates", dropPending ? "true" : "false");
        if (effectiveSecret) tgParams.set("secret_token", effectiveSecret);
        const telegramDirectApiUrl = "https://api.telegram.org/bot<DEIN_BOT_TOKEN>/setWebhook?" + tgParams.toString();

        return {
          webhookUrl,
          workerSetWebhookUrl,
          telegramDirectApiUrl,
          hasSecret: Boolean(effectiveSecret)
        };
      }

      function refreshManualWebhookLinksUiClient() {
        const links = computeManualWebhookLinksClient();
        const workerInp = document.getElementById("adminManualWorkerWebhookLinkInp");
        const tgApiInp = document.getElementById("adminManualTelegramApiLinkInp");
        const openWorkerLink = document.getElementById("adminManualWorkerOpenAnchor");
        const secretHint = document.getElementById("adminManualWorkerSecretHint");
        if (workerInp) workerInp.value = links.workerSetWebhookUrl;
        if (tgApiInp) tgApiInp.value = links.telegramDirectApiUrl;
        if (openWorkerLink) openWorkerLink.href = safeHttpUrl(links.workerSetWebhookUrl);
        if (secretHint) {
          secretHint.style.display = links.hasSecret ? "none" : "block";
        }
      }

      function copyAdminInputValueClient(inputId, label) {
        const el = document.getElementById(inputId);
        const val = el ? String(el.value || "").trim() : "";
        if (!val) {
          showHudToast("⚠️ Kein Link zum Kopieren vorhanden.");
          return;
        }
        copyAdminTextToClipboardClient(val, label || "Link");
      }

      async function adminSaveAndRegisterWebhookClient(clearPassword = false) {
        if (adminBotSetupInFlight) return;
        const pwInp = document.getElementById("adminWebhookPasswordInp");
        const maxConnSel = document.getElementById("adminWebhookMaxConnSel");
        const dropChk = document.getElementById("adminWebhookDropPendingChk");
        const urlInp = document.getElementById("adminWebhookUrlInp");
        const statusBox = document.getElementById("adminWebhookStatusBox");
        const webhookPassword = clearPassword ? "" : (pwInp ? String(pwInp.value || "").trim() : "");
        const maxConnections = maxConnSel ? Number(maxConnSel.value || 8) : 8;
        const dropPendingUpdates = Boolean(dropChk && dropChk.checked);
        const webhookUrl = urlInp ? String(urlInp.value || "").trim() : "";

        adminBotSetupInFlight = true;
        if (statusBox) {
          statusBox.style.display = "block";
          statusBox.style.color = "#38bdf8";
          tpMountSafeTemplateClient(statusBox, clearPassword
            ? "⏳ Entferne Webhook-Passwort & aktualisiere Webhook bei Telegram (<code>setWebhook</code>)..."
            : "⏳ Speichere Webhook-Konfiguration & registriere Webhook bei Telegram (<code>setWebhook</code>)...");
        }
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "save_webhook_and_register",
              webhookPassword,
              clearPassword: Boolean(clearPassword),
              maxConnections,
              dropPendingUpdates,
              webhookUrl
            })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            showHudToast(authTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>" + esc(authTxt) + "</b>");
            }
            return;
          }
          if (r && r.ok) {
            if (window._lastAdminOverviewCache && window._lastAdminOverviewCache.botSetup) {
              window._lastAdminOverviewCache.botSetup.webhookUrl = r.webhookUrl || webhookUrl;
              window._lastAdminOverviewCache.botSetup.hasWebhookPassword = Boolean(r.hasWebhookPassword);
              window._lastAdminOverviewCache.botSetup.webhookPasswordPreview = r.webhookPasswordPreview || "";
              window._lastAdminOverviewCache.botSetup.activeWebhookSecret = String(r.activeWebhookSecret || "");
              window._lastAdminOverviewCache.botSetup.webhookMaxConnections = r.maxConnections || maxConnections;
              window._lastAdminOverviewCache.botSetup.manualSetWebhookWorkerUrl = r.manualSetWebhookWorkerUrl || "";
              window._lastAdminOverviewCache.botSetup.manualTelegramApiTemplateUrl = r.manualTelegramApiTemplateUrl || "";
            }
            if (clearPassword && pwInp) pwInp.value = "";
            refreshManualWebhookLinksUiClient();
            showHudToast(r.simulated ? "💾 Webhook-Konfiguration im Simulator gespeichert!" : "🔒 Webhook erfolgreich bei Telegram registriert & verifiziert!");
            if (statusBox) {
              const info = r.webhookInfo || null;
              const liveLine = info
                ? ('<br/>📡 <b>Telegram-Bestätigung (<code>getWebhookInfo</code>):</b> URL <code>' + esc(info.url || "-") + '</code> • Wartende Updates: <b>' + Number(info.pending_update_count || 0) + '</b> • max_connections: <code>' + Number(info.max_connections || maxConnections) + '</code>' + (info.last_error_message ? (' • ⚠️ Letzter Fehler: <code>' + esc(info.last_error_message) + '</code>') : ' • ✅ Keine Fehler'))
                : '';
              statusBox.style.color = r.simulated ? "#fbbf24" : "#34d399";
              tpMountSafeTemplateClient(statusBox, (r.simulated ? "⚠️ <b>" : "✅ <b>") + esc(r.message || "Webhook registriert!") + "</b>" +
                (r.webhookPasswordPreview ? (" • Aktives Passwort: <code>" + esc(r.webhookPasswordPreview) + "</code>") : " • Passwort: <code>deaktiviert</code>") +
                liveLine);
            }
          } else {
            const errTxt = (r && (r.message || r.error)) || "Registrierung fehlgeschlagen";
            showHudToast("⚠️ " + errTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>Fehler:</b> " + esc(errTxt));
            }
          }
        } catch (e) {
          if (statusBox) {
            statusBox.style.color = "#f87171";
            tpMountSafeTemplateClient(statusBox, "❌ <b>Netzwerkfehler:</b> " + esc(e.message || String(e)));
          }
        } finally {
          adminBotSetupInFlight = false;
        }
      }

      async function adminCheckWebhookLiveStatusClient() {
        if (adminBotSetupInFlight) return;
        const statusBox = document.getElementById("adminWebhookStatusBox");
        adminBotSetupInFlight = true;
        if (statusBox) {
          statusBox.style.display = "block";
          statusBox.style.color = "#38bdf8";
          tpMountSafeTemplateClient(statusBox, "🔍 Frage Live-Status von Telegram ab (<code>getWebhookInfo</code>)...");
        }
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "get_webhook_info" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            showHudToast(authTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>" + esc(authTxt) + "</b>");
            }
            return;
          }
          if (!r || !r.ok) {
            const errTxt = r?.error || r?.message || "Webhook-Status konnte nicht abgefragt werden.";
            showHudToast("⚠️ " + errTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>" + esc(errTxt) + "</b>");
            }
            return;
          }
          const info = r?.webhookInfo || {};
          const diag = r?.diagnostics || null;
          const wDiag = r?.webhookDiag || null;
          const pending = Number(info.pending_update_count || 0);
          const lastErr = info.last_error_message ? String(info.last_error_message) : "Keine Fehler";
          const maxConn = Number(info.max_connections || 8);
          const diagWarnings = Array.isArray(diag?.warnings) ? diag.warnings : [];
          const hasProblem = Boolean(diag ? !diag.healthy : (pending > 0 || Boolean(info.last_error_message)));
          const fmtShortTime = (ts) => {
            if (!ts) return "–";
            try { return new Date(Number(ts)).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch (_e) { return "–"; }
          };
          const warnHtml = diagWarnings.length
            ? ('<div style="margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(248,113,113,0.12);border:1px solid rgba(248,113,113,0.35);color:#fca5a5;font-size:11px;line-height:1.45">' +
                '<b>⚠️ Diagnose-Hinweise:</b><br/>' +
                diagWarnings.map(w => '• ' + esc(w)).join('<br/>') +
              '</div>')
            : '<div style="margin-top:5px;color:#059669;font-size:11px;font-weight:700">✅ <b>Selbstdiagnose:</b> Webhook-URL, Gatekeeper & Verbindung sind sauber synchronisiert.</div>';
          let eventLogHtml = "";
          if (wDiag && typeof wDiag === "object") {
            const st = wDiag.stats || {};
            const evs = Array.isArray(wDiag.recentEvents) ? wDiag.recentEvents : [];
            const lastFail = wDiag.lastPersistedFailure && typeof wDiag.lastPersistedFailure === "object" ? wDiag.lastPersistedFailure : null;
            const lastFailHtml = lastFail
              ? ('<div style="margin-top:4px;padding:4px 7px;border-radius:6px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);color:#fcd34d;font-size:10.5px">' +
                  '🕵️ <b>Letzter gespeicherter Worker-Fehler (D1):</b> ' + esc(fmtShortTime(lastFail.ts)) +
                  ' • HTTP <code>' + esc(String(lastFail.status || "?")) + '</code>' +
                  ' • <code>' + esc(String(lastFail.fastPath || "")) + '</code>' +
                  (lastFail.error ? (' — ' + esc(String(lastFail.error))) : '') +
                '</div>')
              : "";
            const rowsHtml = evs.length
              ? ('<div style="margin-top:5px;max-height:130px;overflow-y:auto;font-family:monospace;font-size:10.5px;line-height:1.45;color:var(--text)">' +
                  evs.map(ev => {
                    const stNum = Number(ev.status || 200);
                    const icon = stNum === 401 ? "🔒" : (stNum >= 500 || ev.error ? "❌" : (ev.fastPath === "duplicate_skip" ? "♻️" : "✅"));
                    const color = stNum === 401 ? "#d97706" : (stNum >= 500 || ev.error ? "#e11d48" : "#059669");
                    return '<div><span style="color:' + color + ';font-weight:700">' + icon + ' ' + esc(fmtShortTime(ev.ts)) + ' [HTTP ' + stNum + ']</span> ' +
                      '<code>' + esc(String(ev.fastPath || "")) + '</code>' +
                      (ev.updateType ? (' · ' + esc(String(ev.updateType))) : '') +
                      (ev.command ? (' <b>' + esc(String(ev.command)) + '</b>') : '') +
                      (ev.updateId ? (' #' + esc(String(ev.updateId))) : '') +
                      (ev.durationMs !== null && ev.durationMs !== undefined ? (' (' + Number(ev.durationMs) + 'ms)') : '') +
                      (ev.error ? (' — <span style="color:#fca5a5">' + esc(String(ev.error)) + '</span>') : '') +
                    '</div>';
                  }).join("") +
                '</div>')
              : '<div style="margin-top:4px;font-size:10.5px;color:var(--muted)">Noch keine Webhook-Events in diesem frischen Isolate aufgezeichnet.</div>';
            eventLogHtml =
              '<div class="admin-surface-card" style="margin-top:7px;padding:7px 9px;border-radius:8px;border-color:rgba(56,189,248,0.32)">' +
                '<div style="font-size:11px;font-weight:800;color:#0284c7">🧾 Worker Webhook-Diagnose (aktuelles Isolate): ' +
                  '<span style="color:#059669">✅ ' + Number(st.totalOk || 0) + ' OK</span> · ' +
                  '<span style="color:#d97706">🔒 ' + Number(st.total401 || 0) + '× 401</span> · ' +
                  '<span style="color:#e11d48">❌ ' + Number(st.totalErrors || 0) + ' Fehler</span> · ' +
                  '<span style="color:var(--muted)">♻️ ' + Number(st.totalDuplicates || 0) + ' Duplikate</span>' +
                '</div>' +
                lastFailHtml +
                rowsHtml +
              '</div>';
          }
          if (statusBox) {
            statusBox.style.color = hasProblem ? "#d97706" : "#059669";
            tpMountSafeTemplateClient(statusBox, '📡 <b>Telegram Live-Webhook-Status:</b><br/>' +
              '• <b>Registrierte URL:</b> <code>' + esc(info.url || "Nicht gesetzt") + '</code>' +
                (diag && diag.urlMatchesExpected ? ' <span style="color:#059669;font-weight:700">(✓ stimmt)</span>' : (diag ? ' <span style="color:#e11d48;font-weight:700">(✗ abweichend)</span>' : '')) + '<br/>' +
              '• <b>Wartende Updates (Retry-Stau):</b> <b style="color:' + (pending > 0 ? '#e11d48' : '#059669') + '">' + pending + '</b> • <b>max_connections:</b> <code>' + maxConn + '</code><br/>' +
              '• <b>Passwort-Gatekeeper:</b> ' + (r?.hasWebhookPassword ? '🔒 Aktiv (<code>X-Telegram-Bot-Api-Secret-Token</code>)' : '⚠️ Kein Passwort gesetzt') +
                (diag?.configSource ? (' • <b>Quelle:</b> <code>' + esc(String(diag.configSource).toUpperCase()) + '</code>') : '') + '<br/>' +
              '• <b>Letzter Telegram-Fehler:</b> <code>' + esc(lastErr) + '</code>' +
              warnHtml +
              eventLogHtml);
          }
        } catch (e) {
          if (statusBox) {
            statusBox.style.color = "#f87171";
            tpMountSafeTemplateClient(statusBox, "❌ Fehler bei getWebhookInfo: " + esc(e.message || String(e)));
          }
        } finally {
          adminBotSetupInFlight = false;
        }
      }

      async function adminDropPendingWebhookUpdatesClient() {
        if (adminBotSetupInFlight) return;
        const statusBox = document.getElementById("adminWebhookStatusBox");
        adminBotSetupInFlight = true;
        if (statusBox) {
          statusBox.style.display = "block";
          statusBox.style.color = "#fbbf24";
          tpMountSafeTemplateClient(statusBox, "🧹 Verwerfe angestaute Telegram-Updates (<code>drop_pending_updates=true</code>)...");
        }
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "drop_pending_updates" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            showHudToast(authTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>" + esc(authTxt) + "</b>");
            }
            return;
          }
          if (!r || !r.ok) {
            const errTxt = r?.error || r?.message || "Hängende Updates konnten nicht verworfen werden.";
            showHudToast("⚠️ " + errTxt);
            if (statusBox) {
              statusBox.style.color = "#f87171";
              tpMountSafeTemplateClient(statusBox, "❌ <b>" + esc(errTxt) + "</b>");
            }
            return;
          }
          showHudToast("🧹 " + (r?.message || "Hängende Updates verworfen!"));
          if (statusBox) {
            statusBox.style.color = "#34d399";
            tpMountSafeTemplateClient(statusBox, "✅ <b>" + esc(r?.message || "Alle hängenden Updates verworfen!") + "</b>");
          }
        } catch (e) {
          if (statusBox) {
            statusBox.style.color = "#f87171";
            tpMountSafeTemplateClient(statusBox, "❌ Fehler: " + esc(e.message || String(e)));
          }
        } finally {
          adminBotSetupInFlight = false;
        }
      }

      function applyBotFullInfoToAdminDomClient(info) {
        if (!info || typeof info !== "object") return;
        const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = Boolean(val); };
        setChk("adminBot105InlineChk", info.supports_inline_queries);
        setChk("adminBot105GroupsChk", info.can_join_groups);
        setChk("adminBot105PrivacyOffChk", info.can_read_all_group_messages);
        setChk("adminBot105TopicsChk", info.has_topics_enabled);
        setChk("adminBot105TopicSidebarChk", info.has_topic_sidebar);
        const phEl = document.getElementById("adminBot105InlinePlaceholderInp");
        if (phEl && typeof info.inline_query_placeholder === "string") {
          phEl.value = info.inline_query_placeholder;
        }
        const invEl = document.getElementById("adminBot105InviteLinkInp");
        const invBtn = document.getElementById("adminBot105InviteOpenAnchor");
        if (info.inviteLink) {
          if (invEl) invEl.value = info.inviteLink;
          if (invBtn) invBtn.href = safeHttpUrl(info.inviteLink);
        }
        const badgesEl = document.getElementById("adminBot105InfoBadges");
        if (badgesEl) {
          const unameList = Array.isArray(info.active_usernames) && info.active_usernames.length > 0
            ? info.active_usernames.map(u => "@" + String(u).replace(/^@/, "")).join(", ")
            : (info.username ? ("@" + info.username) : "–");
          tpMountSafeTemplateClient(badgesEl, '<span class="admin-pill">🆔 ' + esc(unameList) + '</span>' +
            '<span class="admin-pill">' + (info.supports_inline_queries ? '✅ Inline aktiv' : '⚪ Inline aus') + '</span>' +
            '<span class="admin-pill">' + (info.can_join_groups ? '✅ Gruppen erlaubt' : '⚪ Gruppen gesperrt') + '</span>' +
            '<span class="admin-pill">' + (info.has_topics_enabled ? '🗂️ Private Topics an' : '⚪ Private Topics aus') + '</span>' +
            '<span class="admin-pill">' + (info.has_topic_sidebar ? '📑 Topic-Sidebar an' : '⚪ Topic-Sidebar aus') + '</span>');
        }
      }

      async function adminLoadBotFullInfoClient() {
        if (adminBotSetupInFlight) return;
        const statusBox = document.getElementById("adminBot105StatusBox");
        adminBotSetupInFlight = true;
        if (statusBox) {
          statusBox.style.display = "block";
          statusBox.style.color = "#38bdf8";
          tpMountSafeTemplateClient(statusBox, "🔍 Lade Live-<code>BotFullInfo</code> über <code>getMe</code> (Bot API 10.5)...");
        }
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "get_bot_full_info", forceRefresh: true })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ " + esc(authTxt)); }
            showHudToast(authTxt);
            return;
          }
          if (!r || !r.ok || !r.botFullInfo) {
            const errTxt = r?.error || "BotFullInfo konnte nicht geladen werden.";
            if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ " + esc(errTxt)); }
            showHudToast("⚠️ " + errTxt);
            return;
          }
          if (window._lastAdminOverviewCache && window._lastAdminOverviewCache.botSetup) {
            window._lastAdminOverviewCache.botSetup.botFullInfo = r.botFullInfo;
            if (r.botInviteUrl) window._lastAdminOverviewCache.botSetup.botInviteUrl = r.botInviteUrl;
          }
          applyBotFullInfoToAdminDomClient(r.botFullInfo);
          if (statusBox) {
            statusBox.style.color = "#34d399";
            tpMountSafeTemplateClient(statusBox, "✅ Live-<code>BotFullInfo</code> geladen" + (r.simulated ? " (Sandbox)" : "") + ".");
          }
          showHudToast("✅ BotFullInfo aktualisiert!");
        } catch (e) {
          if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ Fehler: " + esc(e.message || String(e))); }
        } finally {
          adminBotSetupInFlight = false;
        }
      }

      async function adminSaveBotApi105SettingsClient() {
        if (adminBotSetupInFlight) return;
        const statusBox = document.getElementById("adminBot105StatusBox");
        const settings = {
          supports_inline_queries: Boolean(document.getElementById("adminBot105InlineChk")?.checked),
          can_join_groups: Boolean(document.getElementById("adminBot105GroupsChk")?.checked),
          can_read_all_group_messages: Boolean(document.getElementById("adminBot105PrivacyOffChk")?.checked),
          has_topics_enabled: Boolean(document.getElementById("adminBot105TopicsChk")?.checked),
          has_topic_sidebar: Boolean(document.getElementById("adminBot105TopicSidebarChk")?.checked)
        };
        const phVal = String(document.getElementById("adminBot105InlinePlaceholderInp")?.value || "").trim();
        if (phVal) settings.inline_query_placeholder = phVal.slice(0, 64);
        adminBotSetupInFlight = true;
        if (statusBox) {
          statusBox.style.display = "block";
          statusBox.style.color = "#38bdf8";
          tpMountSafeTemplateClient(statusBox, "💾 Übertrage Bot-Einstellungen via <code>setMySettings</code> (Bot API 10.5)...");
        }
        try {
          const r = await apiFetchJson(API_BASE + "/admin/bot-setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "update_bot_settings", settings })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authTxt = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte.");
            if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ " + esc(authTxt)); }
            showHudToast(authTxt);
            return;
          }
          if (!r || !r.ok) {
            const errTxt = r?.error || "setMySettings fehlgeschlagen.";
            if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ " + esc(errTxt)); }
            showHudToast("⚠️ " + errTxt);
            return;
          }
          if (r.botFullInfo) {
            if (window._lastAdminOverviewCache && window._lastAdminOverviewCache.botSetup) {
              window._lastAdminOverviewCache.botSetup.botFullInfo = r.botFullInfo;
            }
            applyBotFullInfoToAdminDomClient(r.botFullInfo);
          }
          if (statusBox) {
            statusBox.style.color = "#34d399";
            tpMountSafeTemplateClient(statusBox, "✅ " + esc(r.message || "Einstellungen gespeichert!"));
          }
          showHudToast("✅ Bot API 10.5 Einstellungen übernommen!");
        } catch (e) {
          if (statusBox) { statusBox.style.color = "#f87171"; tpMountSafeTemplateClient(statusBox, "❌ Fehler: " + esc(e.message || String(e))); }
        } finally {
          adminBotSetupInFlight = false;
        }
      }

      function applyAdminTelegramPaletteLiveClient(paletteKey) {
        state.themeMode = paletteKey || "dark";
        applyThemeAndAccessibilityToDom();
        try {
          if (chatId && chatId !== "guest") {
            apiFetchJson(API_BASE + "/settings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chatId, themeMode: state.themeMode })
            }).catch(() => {});
          }
        } catch (e) {}
        const pal = (typeof TELEGRAM_THEME_PALETTES_CLIENT !== "undefined" && TELEGRAM_THEME_PALETTES_CLIENT[state.themeMode])
          ? TELEGRAM_THEME_PALETTES_CLIENT[state.themeMode]
          : { headerColor: "#060A14", bgColor: "#060A14", bottomBarColor: "#0B1222" };
        showHudToast("🎨 Mini-App Farben live gesetzt (Header " + pal.headerColor + " • Body " + pal.bgColor + ")");
        if (state.currentView === "admin") {
          loadAdminPanelView(false);
        }
      }

      let _adminPanelLoadSeq = 0;
      async function loadAdminPanelView(forceNetworkRefresh = false) {
        if (!state.isAuthenticated || !state.authUser?.isAdmin) {
          showHudToast("⛔ Zugriff verweigert: Nur für autorisierte Administratoren.");
          return;
        }
        if (typeof catalogViewReqSeq === "number") catalogViewReqSeq++;
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else if (document.getElementById("modalRoot")?.firstElementChild) {
          closeDetailModal();
        }
        const myLoadSeq = ++_adminPanelLoadSeq;
        const wasAlreadyInAdmin = state.currentView === "admin";
        state.currentView = "admin";
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") cleanupHeroStageOnLeaveDiscoverClient();
        updateFloatingImportStatusBarDom();
        if (!state.adminPlaylistTargetChatId) state.adminPlaylistTargetChatId = String(chatId);

        const hasActiveOrPausedImport = Boolean(
          Array.isArray(backupImportJob?.entries) &&
          backupImportJob.entries.length > 0 &&
          (backupImportJob.running || (backupImportJob.cursor > 0 && backupImportJob.cursor < backupImportJob.entries.length))
        );
        if (!wasAlreadyInAdmin && hasActiveOrPausedImport && state.adminTab !== "diaglog") {
          state.adminTab = "backup";
        }
        if (!state.adminTab) {
          state.adminTab = hasActiveOrPausedImport ? "backup" : "users";
        }

        // Sofort-Zugang ohne Netzwerk-Blockade: Wenn der Import läuft oder Backup/Logs geöffnet werden und ein Cache vorliegt,
        // niemals durch /admin/overview blockieren oder ein HTTP 503 riskieren!
        const canUseInstantCache = Boolean(
          !forceNetworkRefresh &&
          (backupImportJob.running || ((state.adminTab === "backup" || state.adminTab === "diaglog" || state.adminTab === "inbox" || state.adminTab === "history") && window._lastAdminOverviewCache))
        );

        let r = null;
        try {
          if (canUseInstantCache) {
            r = window._lastAdminOverviewCache || {
              ok: true,
              users: [],
              media: [],
              playlists: [],
              reports: window._adminReportsCache || [],
              _instantLocalMode: true
            };
          } else {
            window._adminPriorityRequestInFlight = true;
            setBusyState(true, "👑 Lade Admin-Dashboard, User, VIP-Playlisten & Mediendatenbank...");
            try {
              r = await apiFetchJson(
                API_BASE + "/admin/overview?mediaType=" + encodeURIComponent(state.adminMediaType || "m") +
                "&playlistChatId=" + encodeURIComponent(state.adminPlaylistTargetChatId || chatId) +
                "&folderId=" + encodeURIComponent(state.adminEditingFolderId || "") +
                "&tab=" + encodeURIComponent(state.adminTab || "users") +
                (forceNetworkRefresh ? "&refresh=1" : "")
              );
              if (r && r.ok) {
                const prevCache = window._lastAdminOverviewCache || {};
                const loaded = r.loadedSections || null;
                if (loaded && typeof loaded === "object") {
                  const merged = {
                    ...prevCache,
                    ...r,
                    users: loaded.users ? (r.users || []) : (prevCache.users || r.users || []),
                    media: loaded.media ? (r.media || []) : (prevCache.media || r.media || []),
                    queueStats: loaded.queueStats ? (r.queueStats || prevCache.queueStats) : (prevCache.queueStats || r.queueStats),
                    playlists: loaded.playlists ? (r.playlists || []) : (prevCache.playlists || r.playlists || []),
                    activeFolderId: loaded.playlists ? (r.activeFolderId || "") : (prevCache.activeFolderId || r.activeFolderId || ""),
                    activePlaylistItems: loaded.playlistItems ? (r.activePlaylistItems || []) : (prevCache.activePlaylistItems || r.activePlaylistItems || []),
                    reports: loaded.reports ? (r.reports || []) : (prevCache.reports || r.reports || []),
                    openReportsCount: loaded.reports ? Number(r.openReportsCount || 0) : Number(prevCache.openReportsCount || r.openReportsCount || 0),
                    botSetup: loaded.botSetup && r.botSetup ? r.botSetup : (prevCache.botSetup || r.botSetup || null),
                    seriesGaps: loaded.seriesGaps
                      ? r.seriesGaps
                      : ((!forceNetworkRefresh && r.seriesGaps?.lazyDeferred && prevCache.seriesGaps && !prevCache.seriesGaps.lazyDeferred)
                          ? prevCache.seriesGaps
                          : (prevCache.seriesGaps || r.seriesGaps))
                  };
                  r = merged;
                } else {
                  const prevGaps = prevCache.seriesGaps;
                  if (!forceNetworkRefresh && r.seriesGaps?.lazyDeferred && prevGaps && !prevGaps.lazyDeferred) {
                    r.seriesGaps = prevGaps;
                  }
                }
                window._lastAdminOverviewCache = r;
              }
            } catch (netErr) {
              r = null;
            } finally {
              window._adminPriorityRequestInFlight = false;
            }
          }
          // Veraltete Antworten nach schnellem Tab-Wechsel oder Verlassen des Admin-Bereichs verwerfen
          if (myLoadSeq !== _adminPanelLoadSeq || state.currentView !== "admin") {
            return;
          }

          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const authStatus = Number(r._httpStatus || 403);
            const diag = r.diagnostics || {};
            const detectedTid = diag.telegramId || state.authUser?.telegramId || "unbekannt";
            const failReason = diag.authFailureReason || r.code || (authStatus === 401 ? "AUTH_REQUIRED" : "ADMIN_REQUIRED");
            const root = document.getElementById("appRoot");
            if (root) {
              tpMountSafeTemplateClient(root, '<div class="panel-box" style="max-width:680px;margin:28px auto;padding:20px;border-radius:16px;border:1px solid rgba(239,68,68,0.45);color:var(--text);">' +
                '<div style="font-size:18px;font-weight:800;margin-bottom:8px;color:#ef4444;">⛔ Admin-Zugriff abgelehnt (HTTP ' + authStatus + ')</div>' +
                '<div style="font-size:13px;color:var(--text);line-height:1.5;margin-bottom:14px;">' + esc(r.error || "Keine gültige Admin-Sitzung.") + '</div>' +
                '<div class="account-info-grid" style="font-size:12px;margin-bottom:14px;font-family:monospace;display:block;">' +
                'Telegram-ID: ' + esc(String(detectedTid)) + '<br>' +
                'Auth-Methode: ' + esc(String(diag.authMethod || "unbekannt")) + '<br>' +
                'Ursache: ' + esc(String(failReason)) + '<br>' +
                'Admin-Env gesetzt: ' + (diag.hasAdminEnvConfigured === false ? 'NEIN (ADMIN_ID / ADMIN_IDS fehlt im Worker)' : 'Ja') +
                '</div>' +
                '<div style="display:flex;gap:10px;flex-wrap:wrap;">' +
                '<button type="button" class="btn blue" onclick="openAccountModal()">🔐 Neu anmelden</button>' +
                '<button type="button" class="btn" onclick="loadAdminPanelView(true)">🔄 Erneut prüfen</button>' +
                '<button type="button" class="btn" onclick="loadDiscover(\\'m\\',\\'all\\',\\'trend\\',\\'pop_desc\\')">← Zurück</button>' +
                '</div></div>');
            }
            showHudToast("⛔ Admin-Zugriff abgelehnt (HTTP " + authStatus + "): " + (r.error || failReason));
            setBusyState(false);
            return;
          }

          if (!r || !r.ok) {
            // Niemals das Öffnen des Admin-Panels bei transientem 503/Netzwerkfehler abbrechen! Stattdessen mit Cache/Fallback-Daten öffnen,
            // damit Backup-Import (Pause/Stopp) und Diagnose-Logs erreichbar bleiben.
            r = window._lastAdminOverviewCache || {
              ok: true,
              users: [],
              media: [],
              playlists: [],
              reports: window._adminReportsCache || [],
              _fallbackOn503: true
            };
            if (!wasAlreadyInAdmin && state.adminTab !== "diaglog") {
              state.adminTab = "backup";
            }
            showHudToast("⚡ Admin-Panel im Direkt-Modus geöffnet (Import-Steuerung & Logs sofort bereit)");
          }

          const users = r.users || [];
          const mediaList = r.media || [];
          const qStats = r.queueStats || { pendingCount: 0, processedCount: 0, moviesSaved: 0, seriesSaved: 0, failedCount: 0 };
          const adminPlaylists = r.playlists || [];
          if (!window._adminBackupPlaylistsByChatId) window._adminBackupPlaylistsByChatId = {};
          window._adminBackupPlaylistsByChatId[String(state.adminPlaylistTargetChatId || chatId)] = adminPlaylists;
          const rawSeriesGaps = r.seriesGaps || {};
          const seriesGaps = {
            totalSeriesChecked: Number(rawSeriesGaps.totalSeriesChecked ?? (Array.isArray(rawSeriesGaps.items || rawSeriesGaps.series) ? (rawSeriesGaps.items || rawSeriesGaps.series).length : 0)),
            seriesWithGapsCount: Number(rawSeriesGaps.seriesWithGapsCount ?? rawSeriesGaps.totalSeriesWithGaps ?? 0),
            seriesWithInternalGapsCount: Number(rawSeriesGaps.seriesWithInternalGapsCount ?? rawSeriesGaps.totalSeriesWithInternalGaps ?? 0),
            totalMissingInternal: Number(rawSeriesGaps.totalMissingInternal ?? rawSeriesGaps.totalInternalMissingEpisodes ?? 0),
            totalMissingTrailing: Number(rawSeriesGaps.totalMissingTrailing ?? rawSeriesGaps.totalTrailingMissingEpisodes ?? 0),
            totalPrereleaseOnly: Number(rawSeriesGaps.totalPrereleaseOnly ?? rawSeriesGaps.totalPrereleaseEpisodes ?? 0),
            incompleteMultipartMoviesCount: Number(rawSeriesGaps.incompleteMultipartMoviesCount ?? (Array.isArray(rawSeriesGaps.incompleteMultipartMovies) ? rawSeriesGaps.incompleteMultipartMovies.length : 0)),
            incompleteMultipartMovies: Array.isArray(rawSeriesGaps.incompleteMultipartMovies) ? rawSeriesGaps.incompleteMultipartMovies : [],
            items: Array.isArray(rawSeriesGaps.items) ? rawSeriesGaps.items : (Array.isArray(rawSeriesGaps.series) ? rawSeriesGaps.series : [])
          };
          const allReports = Array.isArray(r.reports) ? r.reports : (window._adminReportsCache || []);
          window._adminReportsCache = allReports;
          if (!clientDiagnosticLogState.loadedFromD1Once && !backupImportJob.running) {
            clientDiagnosticLogState.loadedFromD1Once = true;
            restoreBackupImportSessionAfterReload();
          }
          const openReportsCount = Number(r.openReportsCount ?? allReports.filter(rep => rep && rep.status === "open").length);
          const reportFilter = state.adminReportFilter || "open";
          const filteredReports = reportFilter === "all"
            ? allReports
            : allReports.filter(rep => rep && rep.status === reportFilter);
          const activeFolderId = r.activeFolderId || (adminPlaylists[0]?.id || "");
          state.adminEditingFolderId = activeFolderId;
          const activeFolderObj = adminPlaylists.find(f => String(f.id) === String(activeFolderId)) || null;
          const activeFolderItems = Array.isArray(r.activePlaylistItems) ? r.activePlaylistItems : [];
          const root = document.getElementById("appRoot");

          const userSelectOptionsHtml = [
            '<option value="bot_vip" ' + (String(state.adminPlaylistTargetChatId) === "bot_vip" ? 'selected' : '') + '>🤖 Globale Bot-VIP-Playlist (bot_vip)</option>',
            '<option value="' + esc(chatId) + '" ' + (String(state.adminPlaylistTargetChatId) === String(chatId) ? 'selected' : '') + '>👑 Eigene Admin-Merkliste (ID ' + esc(chatId) + ')</option>',
            ...users.filter(u => String(u.telegramId) !== String(chatId)).map(u =>
              '<option value="' + esc(u.telegramId) + '" ' + (String(state.adminPlaylistTargetChatId) === String(u.telegramId) ? 'selected' : '') + '>👤 ID ' + esc(u.telegramId) + (u.tgUsername ? ' (@' + esc(u.tgUsername) + ')' : '') + (u.customUsername ? ' [' + esc(u.customUsername) + ']' : '') + '</option>'
            )
          ].join("");

          const playlistEditorBoxHtml = activeFolderObj ? (
            '<div class="panel-box" style="border-color:rgba(251,191,36,0.45);margin-top:12px">' +
              '<div class="section-title">' +
                '<span>👑 Vollwertiger Playlist-Editor: <b style="color:#fbbf24">' + esc(activeFolderObj.name) + '</b> (' + activeFolderItems.length + ' Titel)</span>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  (String(state.adminPlaylistTargetChatId) === "bot_vip"
                    ? '<button class="btn amber" onclick="adminSyncBotVipFromD1Client(true)" title="Synchronisiert alle vom Telegram-Bot in D1 gespeicherten Filme & Serien in 25er-Batches">🔄 Alle D1-Bot-Filme & -Serien (25er-Batches) synchronisieren</button>'
                    : '') +
                  '<button class="btn ' + ((activeFolderObj.playlistMode || 'both') === 'vip_stream' ? 'amber' : '') + '" onclick="adminSetPlaylistMode(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'vip_stream\\')">🌟 Als VIP-Stream-Playlist</button>' +
                  '<button class="btn ' + ((activeFolderObj.playlistMode || 'both') === 'watchlist' ? 'blue' : '') + '" onclick="adminSetPlaylistMode(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'watchlist\\')">🔖 Als Merkliste</button>' +
                  '<button class="btn ' + ((activeFolderObj.playlistMode || 'both') === 'both' ? 'green' : '') + '" onclick="adminSetPlaylistMode(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'both\\')">⚡ Beides (VIP + Merkliste)</button>' +
                '</div>' +
              '</div>' +
              '<div class="admin-sub-box" style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                '<select id="plEditorAddTypeSel" class="tma-select" style="padding:7px 9px;font-size:12px">' +
                  '<option value="auto">🔄 Auto (Film/Serie)</option>' +
                  '<option value="m">🎬 Film</option>' +
                  '<option value="s">📺 Serie</option>' +
                '</select>' +
                '<input id="plEditorAddQueryInp" class="tma-input" placeholder="Titel oder TMDb-ID zur Playlist hinzufügen (z.B. Inception oder 27205)..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();adminAddPlaylistItemClient(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\')}" style="flex:1;min-width:210px;padding:7px 10px;font-size:12px" />' +
                '<input id="plEditorAddQualInp" class="tma-input" value="1080p" placeholder="Qualität (1080p/4K)" style="width:95px;padding:7px 9px;font-size:12px" />' +
                '<button class="btn green" onclick="adminAddPlaylistItemClient(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\')">➕ Titel hinzufügen</button>' +
              '</div>' +
              (activeFolderItems.length === 0 ? (
                '<div class="admin-sub-box" style="font-size:12px;color:var(--muted);padding:12px;text-align:center">Diese Playlist enthält noch keine Titel. Klicke oben auf <b>🔄 Alle D1-Bot-Filme & -Serien synchronisieren</b>, füge einen Titel per Name/TMDb-ID hinzu oder importiere ein JSON-Backup.</div>'
              ) : (
                '<div style="display:flex;flex-direction:column;gap:6px;max-height:460px;overflow-y:auto;padding-right:4px">' +
                  activeFolderItems.map((it, idx) => {
                    const tc = it.contentType === "series" ? "s" : "m";
                    const streamCountNum = Number(it.streamCount || 0);
                    const qualDisplay = esc(it.allQualities || it.quality || "1080p");
                    const pImg = resolvePosterUrlClient(it.poster, "w185", "");
                    const epsList = Array.isArray(it.episodes) ? it.episodes : [];
                    const drawerId = "adm_pl_" + esc(it.uid || (it.tmdbId + "_" + idx));
                    const epPreviewCodes = epsList.slice(0, 3).map(e => e.code || ("S" + String(e.season ?? 1).padStart(2, "0") + "E" + String(e.episode || 1).padStart(2, "0"))).join(", ");
                    const epDrawerToggleHtml = (tc === "s" && epsList.length > 0)
                      ? ('<button type="button" class="btn" aria-expanded="false" style="padding:3px 8px;font-size:11px;background:rgba(56,189,248,0.16);border-color:rgba(56,189,248,0.45);color:#38bdf8" onclick="toggleSeriesEpisodesDrawerClient(event,\\'' + drawerId + '\\')" title="Importierte Serienfolgen auf-/zuklappen">📺 ' + epsList.length + ' Folge' + (epsList.length === 1 ? '' : 'n') + ' (' + esc(epPreviewCodes) + (epsList.length > 3 ? '…' : '') + ') <span id="epDrawerIcon_' + drawerId + '">▾</span></button>')
                      : '';
                    const epDrawerBodyHtml = (tc === "s" && epsList.length > 0)
                      ? ('<div id="epDrawer_' + drawerId + '" class="admin-sub-box" style="display:none;flex-direction:column;gap:4px;margin-top:6px;padding:8px;border-radius:8px;border-color:rgba(56,189,248,0.35)">' +
                          epsList.map(ep => {
                            const epSeasonNum = (ep.season !== undefined && ep.season !== null && Number.isFinite(Number(ep.season))) ? Number(ep.season) : 1;
                            const epCode = ep.code || ("S" + String(epSeasonNum).padStart(2, "0") + "E" + String(ep.episode || 1).padStart(2, "0"));
                            const epTitle = ep.title || ("Folge " + (ep.episode || 1));
                            const qStr = [ep.quality || "1080p", ep.codec || ""].filter(Boolean).join(" • ");
                            return '<div class="admin-surface-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 8px;border-radius:6px;font-size:11.5px">' +
                              '<div style="cursor:pointer;flex:1" onclick="openDetails(\\'s\\',' + Number(it.tmdbId) + ',false,\\'\\',\\'\\',' + epSeasonNum + ')">' +
                                '<b style="color:#0284c7">' + esc(epCode) + '</b> – <span style="color:var(--text)">' + esc(epTitle) + '</span>' +
                                (qStr ? ' <span style="color:var(--muted);font-size:10.5px">[' + esc(qStr) + ']</span>' : '') +
                              '</div>' +
                              '<button type="button" class="btn" style="padding:2px 7px;font-size:10.5px" onclick="openDetails(\\'s\\',' + Number(it.tmdbId) + ',false,\\'\\',\\'\\',' + epSeasonNum + ')">' + (epSeasonNum === 0 ? 'Specials öffnen' : ('Staffel ' + epSeasonNum + ' öffnen')) + '</button>' +
                            '</div>';
                          }).join("") +
                        '</div>')
                      : '';
                    return '<div class="ep-row" style="flex-direction:column;align-items:stretch">' +
                      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
                        '<div style="display:flex;align-items:center;flex:1;min-width:180px">' +
                          '<span style="font-size:11.5px;font-weight:900;color:#64748b;width:28px;text-align:center;flex-shrink:0">#' + (idx + 1) + '</span>' +
                          (pImg
                            ? '<img src="' + esc(pImg) + '" referrerpolicy="no-referrer" style="width:32px;height:46px;object-fit:cover;border-radius:4px;margin-right:8px;flex-shrink:0" alt="" />'
                            : '<div style="width:32px;height:46px;background:#1e293b;border-radius:4px;margin-right:8px;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0">' + (tc === "s" ? "📺" : "🎬") + '</div>') +
                          '<div style="flex:1;min-width:140px;cursor:pointer" onclick="openDetails(\\'' + tc + '\\',' + Number(it.tmdbId) + ',false)">' +
                            '<div style="font-size:12.5px;font-weight:800;color:var(--text)">' +
                              (tc === "s" ? "📺 " : "🎬 ") + esc(it.title) + ' <span style="color:var(--muted);font-weight:600">(' + esc(it.year || "k.A.") + ')</span>' +
                              (it.syncedFromD1 ? ' <span style="font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.18);color:#10b981;margin-left:4px">🤖 D1-Bot</span>' : '') +
                            '</div>' +
                            '<div style="font-size:11px;color:#0284c7">' +
                              'TMDb #' + Number(it.tmdbId) + ' • ' + qualDisplay +
                              (streamCountNum > 0 ? (' • <b style="color:#fbbf24">' + streamCountNum + (tc === "s" ? (' Folge' + (streamCountNum === 1 ? '' : 'n') + '/Streams') : (' Bot-Stream' + (streamCountNum === 1 ? '' : 's'))) + '</b>') : '') +
                              (it.genres ? (' • ' + esc(it.genres)) : '') +
                            '</div>' +
                          '</div>' +
                        '</div>' +
                        '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">' +
                          epDrawerToggleHtml +
                          (idx > 0 ? '<button class="btn" style="padding:4px 7px;font-size:11px" title="Nach ganz oben" onclick="adminReorderPlaylistItem(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(it.uid) + '\\',\\'top\\')">⏫</button>' : '') +
                          (idx > 0 ? '<button class="btn" style="padding:4px 7px;font-size:11px" title="Position nach oben" onclick="adminReorderPlaylistItem(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(it.uid) + '\\',\\'up\\')">⬆️</button>' : '') +
                          (idx < activeFolderItems.length - 1 ? '<button class="btn" style="padding:4px 7px;font-size:11px" title="Position nach unten" onclick="adminReorderPlaylistItem(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(it.uid) + '\\',\\'down\\')">⬇️</button>' : '') +
                          '<button class="btn" style="padding:4px 8px;font-size:11px" title="Details & Streams öffnen" onclick="openDetails(\\'' + tc + '\\',' + Number(it.tmdbId) + ',false)">👁️</button>' +
                          '<button class="btn amber" style="padding:4px 8px;font-size:11px" title="Nur aus dieser Playlist entfernen (Film/Serie bleibt in D1 erhalten)" onclick="adminRemovePlaylistItem(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(activeFolderObj.id) + '\\',\\'' + escJs(it.uid) + '\\')">➖ Aus Playlist</button>' +
                          '<button class="btn danger" style="padding:4px 8px;font-size:11px" title="Komplett aus D1-Datenbank + Telegram-Bot UND aus Playlist löschen" data-target-uid="' + esc(state.adminPlaylistTargetChatId) + '" data-folder-id="' + esc(activeFolderObj.id) + '" data-item-uid="' + esc(it.uid) + '" data-type="' + esc(tc) + '" data-tmdb-id="' + Number(it.tmdbId) + '" data-title="' + esc(it.title) + '" onclick="adminDeletePlaylistItemFromBtn(this)">🗑️ Aus D1 + Bot</button>' +
                        '</div>' +
                      '</div>' +
                      epDrawerBodyHtml +
                    '</div>';
                  }).join("") +
                '</div>'
              )) +
            '</div>'
          ) : '';

          const playlistsManagerBoxHtml =
            '<div class="panel-box" style="border-color:rgba(16,185,129,0.4)">' +
              '<div class="section-title">' +
                '<span>🎵 Smarte Custom Playlisten, Bot-VIP-Playlist & 25er-Batch-Kopie (' + adminPlaylists.length + ')</span>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                  '<button class="btn amber" onclick="adminOpenBotVipPlaylistDirect()">🤖 Bot-VIP-Playlist öffnen</button>' +
                  '<button class="btn blue" onclick="adminSyncBotVipFromD1Client(true)" title="Synchronisiert alle in D1 gespeicherten Bot-Filme & -Serien in 25er-Batches in die Bot-VIP-Playlist">🔄 D1-Katalog (25er-Batches) synchronisieren</button>' +
                  '<select class="tma-select" onchange="state.adminPlaylistTargetChatId=this.value;state.adminEditingFolderId=\\'\\';backupImportJob.targetPlaylistChatId=this.value;loadAdminPanelView()" style="padding:6px 10px;font-size:12px">' +
                    userSelectOptionsHtml +
                  '</select>' +
                  '<button class="btn green" onclick="adminCreatePlaylistPrompt()">➕ Neue Playlist</button>' +
                '</div>' +
              '</div>' +
              '<p style="font-size:12px;color:var(--muted);margin-bottom:10px">Alle Playlisten werden automatisch in <b>25er-Batches</b> kopiert und synchronisiert – dadurch wird das <b>Cloudflare 50-Subrequest-Limit</b> niemals erreicht, egal ob 50 oder 5.000 Filme!</p>' +
              '<div id="adminPlaylistBatchProgressBox" class="admin-sub-box" style="display:none;margin-bottom:10px;padding:10px 12px;border-color:rgba(56,189,248,0.4)"></div>' +
              (adminPlaylists.length === 0
                ? '<div style="font-size:12px;color:var(--muted);padding:8px 0">Noch keine Playlisten oder Ordner für dieses Ziel vorhanden.</div>'
                : adminPlaylists.map(pl => {
                    const isEn = pl.enabled !== false;
                    const isEditingThis = String(pl.id) === String(activeFolderId);
                    const pMode = pl.playlistMode || "both";
                    const modeBadge = pMode === "vip_stream"
                      ? '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(245,158,11,0.2);color:#d97706;margin-left:6px">🌟 VIP-Stream</span>'
                      : pMode === "watchlist"
                        ? '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(2,132,199,0.16);color:#0284c7;margin-left:6px">🔖 Merkliste</span>'
                        : '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(16,185,129,0.2);color:#059669;margin-left:6px">⚡ VIP + Merkliste</span>';
                    return '<div class="ep-row" style="' + (isEn ? '' : 'opacity:0.68;') + (isEditingThis ? 'border:1px solid rgba(251,191,36,0.55);background:rgba(251,191,36,0.06);' : '') + '">' +
                      '<div style="flex:1">' +
                        '<div style="font-size:13px;font-weight:800;color:var(--text)">' +
                          '<span style="font-size:11px;padding:2px 6px;border-radius:999px;margin-right:6px;background:' + (isEn ? 'rgba(16,185,129,0.2);color:#059669' : 'rgba(148,163,184,0.2);color:var(--muted)') + '">' +
                            (isEn ? '🟢 Aktiv' : '⚪ Aus') +
                          '</span>' +
                          esc(pl.name) + ' <span style="color:#0284c7;font-size:11.5px">(' + Number(pl.itemCount || 0) + ' Titel)</span>' +
                          modeBadge +
                        '</div>' +
                        '<div style="font-size:11px;color:#94a3b8;margin-top:2px">' +
                          (pl.isJsonPlaylist || pl.type === 'playlist' ? '📦 JSON-/VIP-Playlist' : '📁 Custom Ordner') +
                          (pl.sourceLabel ? ' • Quelle: ' + esc(pl.sourceLabel) : '') +
                        '</div>' +
                      '</div>' +
                      '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
                        '<button class="btn ' + (isEditingThis ? 'amber' : 'blue') + '" onclick="adminOpenPlaylistEditor(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(pl.id) + '\\')">📂 Öffnen & Bearbeiten</button>' +
                        '<button class="btn green" data-target-uid="' + esc(state.adminPlaylistTargetChatId) + '" data-folder-id="' + esc(pl.id) + '" data-name="' + esc(pl.name) + '" onclick="adminCopyPlaylistBatchFromBtn(this)" title="Kopiert diese Playlist in 25er-Batches ohne API-Limit">📋 25er-Batch Kopie</button>' +
                        '<button class="btn ' + (isEn ? 'green' : '') + '" onclick="adminTogglePlaylist(\\'' + escJs(state.adminPlaylistTargetChatId) + '\\',\\'' + escJs(pl.id) + '\\')">' + (isEn ? '🟢 Ein' : '⚪ Aus') + '</button>' +
                        '<button class="btn" data-target-uid="' + esc(state.adminPlaylistTargetChatId) + '" data-folder-id="' + esc(pl.id) + '" data-name="' + esc(pl.name) + '" onclick="adminRenamePlaylistFromBtn(this)">✏️</button>' +
                        '<button class="btn danger" data-target-uid="' + esc(state.adminPlaylistTargetChatId) + '" data-folder-id="' + esc(pl.id) + '" data-name="' + esc(pl.name) + '" onclick="adminDeletePlaylistFromBtn(this)">🗑️</button>' +
                      '</div>' +
                    '</div>';
                  }).join("")
              ) +
              playlistEditorBoxHtml +
            '</div>';

          const savedChanVal = backupImportJob.verifiedChannelId || getSavedVerifiedChannelIdClient();
          const isChanReady = Boolean(savedChanVal && (savedChanVal.startsWith("-100") || savedChanVal.startsWith("@")));

          const botSetup = r.botSetup || window._lastAdminOverviewCache?.botSetup || {};
          const curCoverMode = state.adminVideoCoverMode || botSetup.videoCoverMode || "backdrop";
          state.adminVideoCoverMode = curCoverMode;
          if (!state.adminWorkerSpeedProfile) {
            let savedLocalProf = "";
            try { savedLocalProf = localStorage.getItem("tma_worker_speed_profile") || ""; } catch (e) {}
            state.adminWorkerSpeedProfile = savedLocalProf || botSetup.speedProfile || "free_turbo";
          }
          const curSpeedProfile = state.adminWorkerSpeedProfile || "free_turbo";
          const effMiniAppUrl = String(botSetup.webAppUrl || window.location.origin || "https://teleport.sonhartmann-1997.workers.dev").replace(/\\/+$/, "");
          const effBotUsername = String(botSetup.botUsername || "DeinBot").replace(/^@/, "");
          const botFatherCommandsBlock = [
            "start - 🍿 Hauptmenü & Netflix Mini-App öffnen",
            "search - 🔍 Film oder Serie direkt suchen",
            "filter - 🎛️ Katalog-Filter & Streaming-Dienste",
            "t - 🔥 Aktuelle Trends (z.B. /t f oder /t s)",
            "p - 🌟 Populäre Hits (z.B. /p f oder /p s)",
            "sc - 💎 Geheimtipps (z.B. /sc f oder /sc s)",
            "r - 🎲 Zufalls-Tipp (z.B. /r f oder /r s)",
            "info - ℹ️ Hilfe, Befehle & Mini-App Guide",
            "id - 🆔 Eigene Chat- / Gruppen-ID anzeigen"
          ].join("\\n");

          const botApi83CockpitHtml =
            '<div class="panel-box" style="border-color:rgba(56,189,248,0.42);margin-bottom:12px">' +
              '<div class="section-title" style="margin-bottom:6px">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                  '<span>🚀 Telegram Bot API 8.3+ & Cloudflare Anti-Timeout Cockpit</span>' +
                  '<span style="font-size:10.5px;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);color:#059669;border:1px solid rgba(16,185,129,0.38);font-weight:700">Bot API 8.0–8.3 aktiv</span>' +
                '</div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  ((typeof isRealTelegramMiniAppClient === 'function' && isRealTelegramMiniAppClient()) ? (
                    '<button type="button" class="btn" style="padding:4px 9px;font-size:11px" onclick="toggleTmaFullscreenClient()">⛶ Vollbild testen</button>' +
                    '<button type="button" class="btn" style="padding:4px 9px;font-size:11px" onclick="addTmaToHomeScreenClient()">📲 Home-Screen-Icon</button>'
                  ) : '') +
                  '<button type="button" class="btn blue" style="padding:4px 10px;font-size:11px" onclick="state.adminBotGuideOpen=!state.adminBotGuideOpen;loadAdminPanelView(false)">' +
                    (state.adminBotGuideOpen ? '📖 @BotFather Guide ausblenden ▴' : '📖 @BotFather 3-Schritte-Guide ▾') +
                  '</button>' +
                '</div>' +
              '</div>' +
              /* Anti-Timeout Worker Geschwindigkeits-Profil Umschalter */
              '<div style="background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.35);border-radius:10px;padding:10px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<div style="flex:1;min-width:240px">' +
                  '<div style="font-size:12px;font-weight:800;color:#059669">⚡ Cloudflare Worker Geschwindigkeits-Profil (Anti-Timeout & 10ms CPU Schutz)</div>' +
                  '<div style="font-size:11px;color:var(--muted);margin-top:2px">' +
                    'Verhindert Timeouts auf dem kostenlosen Cloudflare Worker durch <b>D1 Delta-Upsert</b> (0 Voll-Playlist-Reads), <b>TMDb-Direkt-Turbo</b> und parallelen 1.8s Notfall-Fallback nur bei 0 TMDb-Treffern.' +
                  '</div>' +
                '</div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn ' + (curSpeedProfile === 'free_turbo' ? 'green' : '') + '" style="font-size:11.5px;padding:6px 11px" onclick="adminSetWorkerSpeedProfileClient(\\'free_turbo\\')">' +
                    (curSpeedProfile === 'free_turbo' ? '✓ ' : '') + '🛡️ Free-Tier Turbo (Empfohlen)' +
                  '</button>' +
                  '<button type="button" class="btn ' + (curSpeedProfile === 'balanced' ? 'blue' : '') + '" style="font-size:11.5px;padding:6px 11px" onclick="adminSetWorkerSpeedProfileClient(\\'balanced\\')">' +
                    (curSpeedProfile === 'balanced' ? '✓ ' : '') + '⚖️ Ausgewogen' +
                  '</button>' +
                  '<button type="button" class="btn ' + (curSpeedProfile === 'paid_pro' ? 'amber' : '') + '" style="font-size:11.5px;padding:6px 11px" onclick="adminSetWorkerSpeedProfileClient(\\'paid_pro\\')">' +
                    (curSpeedProfile === 'paid_pro' ? '✓ ' : '') + '🚀 Paid Worker Pro' +
                  '</button>' +
                '</div>' +
              '</div>' +
              '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;align-items:stretch">' +
                /* Box 1: Bot API 8.3 Video Cover Embedding ohne Re-Upload */
                '<div class="admin-sub-box">' +
                  '<div style="font-size:12px;font-weight:800;color:var(--text);margin-bottom:4px">🖼️ Bot API 8.3 Video-Cover direkt in Dateien einbetten (0 Bytes Re-Upload)</div>' +
                  '<div style="font-size:11px;color:var(--muted);line-height:1.45;margin-bottom:8px">' +
                    'Bettet das hochauflösende TMDb-Cover via <code>cover</code>-Parameter direkt in den Telegram-Videoplayer ein – bei <code>sendVideo</code> sofort und bei <code>copyMessage</code> automatisch über <b>File-ID-Harvesting + In-Place <code>editMessageMedia</code></b>!' +
                  '</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button type="button" class="btn ' + (curCoverMode === 'backdrop' ? 'green' : '') + '" style="flex:1;min-width:130px;justify-content:center;font-size:11.5px" onclick="adminSetVideoCoverModeClient(\\'backdrop\\')">' +
                      (curCoverMode === 'backdrop' ? '✓ ' : '') + '🖼️ 16:9 Szenenbild (Backdrop)' +
                    '</button>' +
                    '<button type="button" class="btn ' + (curCoverMode === 'poster' ? 'amber' : '') + '" style="flex:1;min-width:120px;justify-content:center;font-size:11.5px" onclick="adminSetVideoCoverModeClient(\\'poster\\')">' +
                      (curCoverMode === 'poster' ? '✓ ' : '') + '🎬 2:3 Filmplakat (Poster)' +
                    '</button>' +
                    '<button type="button" class="btn ' + (curCoverMode === 'off' ? 'active' : '') + '" style="padding:6px 10px;font-size:11.5px" onclick="adminSetVideoCoverModeClient(\\'off\\')">' +
                      (curCoverMode === 'off' ? '✓ ' : '') + '⚪ Aus' +
                    '</button>' +
                  '</div>' +
                '</div>' +
                /* Box 2: 1-Klick Mini-App Menü-Button Unten Links (setChatMenuButton) */
                '<div class="admin-sub-box">' +
                  '<div style="font-size:12px;font-weight:800;color:var(--text);margin-bottom:4px">🍿 Mini-App Direktstart-Button im Bot aktivieren (setChatMenuButton)</div>' +
                  '<div style="font-size:11px;color:var(--muted);line-height:1.45;margin-bottom:8px">' +
                    'Setzt den permanenten <b>„🍿 Mediathek“</b>-Button unten links neben dem Texteingabefeld im Bot-Chat für alle Nutzer sowie den Start-Button über jeder Inline-Suche.' +
                  '</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                    '<input id="adminBotMiniAppUrlInp" class="tma-input" value="' + esc(effMiniAppUrl) + '" placeholder="https://dein-worker.workers.dev" style="flex:1;min-width:160px;padding:6px 9px;font-size:11.5px" />' +
                    '<input id="adminBotMenuBtnTextInp" class="tma-input" value="🍿 Mediathek" placeholder="Button-Text" style="width:115px;padding:6px 8px;font-size:11.5px" />' +
                    '<button type="button" class="btn green" style="font-size:11.5px" onclick="adminRunBotMiniAppSetupClient()">🚀 Jetzt 1-Klick aktivieren</button>' +
                  '</div>' +
                  '<div id="adminBotSetupStatusMsg" style="display:none;font-size:11px;margin-top:6px;line-height:1.4"></div>' +
                '</div>' +
              '</div>' +
              /* Box 3: Neon-Cinema PNG-Studio (512x512 Bot-Foto & 640x360 Mini-App Splashscreen) + Empfohlene Mini-App Farben */
              '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;align-items:stretch;margin-top:10px">' +
                /* PNG-Studio für @BotFather */
                '<div class="tp-dark-showcase-card" style="background:linear-gradient(135deg,rgba(7,11,25,0.92),rgba(18,9,43,0.88));border:1px solid rgba(0,240,255,0.32);border-radius:10px;padding:10px">' +
                  '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;flex-wrap:wrap">' +
                    '<div style="font-size:12px;font-weight:800;color:#f8fafc">🖼️ @BotFather PNG-Studio (Neon-Cinema Design)</div>' +
                    '<button type="button" class="btn" style="padding:3px 8px;font-size:10.5px;border-color:rgba(0,240,255,0.45);color:#38bdf8" onclick="previewBootSplashscreenClient()">✨ In-App Splashscreen testen</button>' +
                  '</div>' +
                  '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
                    '<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:210px;background:rgba(255,255,255,0.03);padding:7px;border-radius:8px;border:1px solid rgba(255,255,255,0.08)">' +
                      '<img src="/assets/telegram_bot_avatar_neon.jpg" alt="Bot Avatar" style="width:46px;height:46px;border-radius:10px;object-fit:cover;border:1px solid rgba(0,240,255,0.55);flex-shrink:0" />' +
                      '<div style="flex:1;min-width:110px">' +
                        '<div style="font-size:11.5px;font-weight:800;color:#fff">Bot-Profilbild (1:1)</div>' +
                        '<div style="font-size:10.5px;color:#94a3b8">Exakt 512×512 px PNG für <code>/setuserpic</code></div>' +
                        '<button type="button" class="btn blue" style="margin-top:4px;padding:4px 8px;font-size:10.5px;width:100%" onclick="downloadNeonBotAssetPngClient(\\'avatar_512\\')">⬇️ 512×512 PNG laden</button>' +
                      '</div>' +
                    '</div>' +
                    '<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:225px;background:rgba(255,255,255,0.03);padding:7px;border-radius:8px;border:1px solid rgba(255,255,255,0.08)">' +
                      '<img src="/assets/telegram_miniapp_splash_neon.jpg" alt="Mini-App Splash" style="width:74px;height:46px;border-radius:8px;object-fit:cover;border:1px solid rgba(139,92,246,0.55);flex-shrink:0" />' +
                      '<div style="flex:1;min-width:110px">' +
                        '<div style="font-size:11.5px;font-weight:800;color:#fff">Mini-App Splash (16:9)</div>' +
                        '<div style="font-size:10.5px;color:#94a3b8">Exakt 640×360 px PNG für @BotFather</div>' +
                        '<button type="button" class="btn green" style="margin-top:4px;padding:4px 8px;font-size:10.5px;width:100%" onclick="downloadNeonBotAssetPngClient(\\'splash_640x360\\')">⬇️ 640×360 PNG laden</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                /* Empfohlene Mini-App Farben (Header, Body, Bottom-Bar) & 1-Klick Copy für @BotFather */
                '<div class="tp-dark-showcase-card" style="background:linear-gradient(135deg,rgba(11,16,33,0.94),rgba(7,11,25,0.94));border:1px solid rgba(139,92,246,0.38);border-radius:10px;padding:10px">' +
                  '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;flex-wrap:wrap">' +
                    '<div style="font-size:12px;font-weight:800;color:#f8fafc">🎨 Empfohlene Mini-App Farben (Telegram SDK & @BotFather)</div>' +
                    '<button type="button" class="btn green" style="padding:3px 8px;font-size:10.5px" onclick="applyAdminTelegramPaletteLiveClient(\\'dark\\')">⚡ Neon-Cinema Farben aktivieren</button>' +
                  '</div>' +
                  '<div style="font-size:10.5px;color:#94a3b8;margin-bottom:7px;line-height:1.4">' +
                    'Werden beim Start automatisch per <code>setHeaderColor</code>, <code>setBackgroundColor</code> & <code>setBottomBarColor</code> gesetzt. Klicke auf einen Farbcode zum Kopieren für <b>@BotFather ▸ Configure Mini App</b>:' +
                  '</div>' +
                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px">' +
                    '<div onclick="copyAdminTextToClipboardClient(\\'#0B1021\\',\\'Mini-App Header-Farbe\\')" style="cursor:pointer;display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:7px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1)" title="Klicken zum Kopieren">' +
                      '<span style="width:20px;height:20px;border-radius:5px;background:#0B1021;border:1px solid #38bdf8;flex-shrink:0"></span>' +
                      '<div style="line-height:1.2"><div style="font-size:10px;color:#94a3b8">Header Color</div><div style="font-size:11px;font-weight:800;color:#fff;font-family:monospace">#0B1021 📋</div></div>' +
                    '</div>' +
                    '<div onclick="copyAdminTextToClipboardClient(\\'#070B19\\',\\'Mini-App Body-/Background-Farbe\\')" style="cursor:pointer;display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:7px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1)" title="Klicken zum Kopieren">' +
                      '<span style="width:20px;height:20px;border-radius:5px;background:#070B19;border:1px solid #8b5cf6;flex-shrink:0"></span>' +
                      '<div style="line-height:1.2"><div style="font-size:10px;color:#94a3b8">Body / Background</div><div style="font-size:11px;font-weight:800;color:#fff;font-family:monospace">#070B19 📋</div></div>' +
                    '</div>' +
                    '<div onclick="copyAdminTextToClipboardClient(\\'#090D1C\\',\\'Mini-App Bottom-Bar-Farbe\\')" style="cursor:pointer;display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:7px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1)" title="Klicken zum Kopieren">' +
                      '<span style="width:20px;height:20px;border-radius:5px;background:#090D1C;border:1px solid rgba(255,255,255,0.3);flex-shrink:0"></span>' +
                      '<div style="line-height:1.2"><div style="font-size:10px;color:#94a3b8">Bottom Bar</div><div style="font-size:11px;font-weight:800;color:#fff;font-family:monospace">#090D1C 📋</div></div>' +
                    '</div>' +
                    '<div onclick="copyAdminTextToClipboardClient(\\'#00F0FF\\',\\'Primärer Neon-Cyan Akzent\\')" style="cursor:pointer;display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:7px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1)" title="Klicken zum Kopieren">' +
                      '<span style="width:20px;height:20px;border-radius:5px;background:linear-gradient(135deg,#00F0FF,#8B5CF6);border:1px solid #fff;flex-shrink:0"></span>' +
                      '<div style="line-height:1.2"><div style="font-size:10px;color:#94a3b8">Neon-Akzent</div><div style="font-size:11px;font-weight:800;color:#38bdf8;font-family:monospace">#00F0FF 📋</div></div>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              /* Aufklappbarer @BotFather Guide für Main Mini App & Chatlisten-Öffnen */
              (state.adminBotGuideOpen ? (
                '<div class="admin-sub-box" style="margin-top:10px;padding:10px 12px;border-radius:10px;border-color:rgba(56,189,248,0.35);font-size:11.5px;color:var(--text);line-height:1.55">' +
                  '<div style="font-weight:800;color:#0284c7;margin-bottom:6px">📖 Was du direkt hier per 1-Klick erledigst vs. was einmalig im @BotFather eingestellt wird:</div>' +
                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">' +
                    '<div class="admin-surface-card" style="padding:8px 10px;border-radius:8px">' +
                      '<b style="color:#059669">1️⃣ Automatisch per Bot-API (Kein BotFather nötig):</b><br/>' +
                      '• <b>Menü-Button unten links im Chat:</b> Wird beim Klick auf <i>„🚀 Jetzt 1-Klick aktivieren“</i> (und automatisch bei <code>/start</code>) via <code>setChatMenuButton</code> gesetzt.<br/>' +
                      '• <b>Inline-Suche Start-Button:</b> Erscheint automatisch ganz oben über den Inline-Suchergebnissen.<br/>' +
                      '• <b>In-Place Video-Cover (Bot API 8.3):</b> Funktioniert vollautomatisch über den Worker.' +
                    '</div>' +
                    '<div class="admin-surface-card" style="padding:8px 10px;border-radius:8px">' +
                      '<b style="color:#d97706">2️⃣ Einmalig im @BotFather (Main Mini App, Bot-Foto, Splashscreen & Login Widget):</b><br/>' +
                      '1. Öffne <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:underline">@BotFather</a> ▸ <code>/mybots</code> ▸ <b>@' + esc(effBotUsername) + '</b>.<br/>' +
                      '2. <b>Bot-Foto:</b> <i>Edit Bot ▸ Edit Botpic</i> ▸ das <b>512×512 PNG</b> hochladen.<br/>' +
                      '3. <b>Main Mini App & Farben:</b> <i>Bot Settings ▸ Configure Mini App</i> ▸ URL einfügen, das <b>640×360 PNG</b> sowie Header <code>#0B1021</code> & Background <code>#070B19</code> eintragen.<br/>' +
                      '4. <b>Telegram Login Widget im Browser:</b> Sende <code>/setdomain</code> an @BotFather und hinterlege deine Worker-Domain:' +
                      '<div style="display:flex;gap:6px;margin-top:5px;flex-wrap:wrap">' +
                        '<button type="button" class="btn" style="padding:3px 8px;font-size:11px" onclick="copyAdminTextToClipboardClient(\\'' + escJs(effMiniAppUrl) + '\\',\\'Mini-App URL\\')">📋 Mini-App URL kopieren</button>' +
                        '<button type="button" class="btn" style="padding:3px 8px;font-size:11px" onclick="copyAdminTextToClipboardClient(' + JSON.stringify(botFatherCommandsBlock).replace(/"/g, '&quot;') + ',\\'BotFather Befehlsliste\\')">📋 Befehlsliste kopieren</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                '</div>'
              ) : '') +
            '</div>';

          const officialWebhookUrl = String(botSetup.webhookUrl || (String(effMiniAppUrl || "").replace(/\\/app$/i, "") + "/webhook"));
          const hasWebhookPw = Boolean(botSetup.hasWebhookPassword);
          const webhookPwPreview = String(botSetup.webhookPasswordPreview || "");
          const webhookMaxConn = Number(botSetup.webhookMaxConnections || 8);
          const activeWhSecretRaw = String(botSetup.activeWebhookSecret || "");
          const fallbackWorkerSetUrl = String(botSetup.manualSetWebhookWorkerUrl || (officialWebhookUrl.replace(/\\/webhook$/i, "") + "/setwebhook?drop_pending_updates=1&max_connections=" + webhookMaxConn));
          const fallbackTgApiSetUrl = String(botSetup.manualTelegramApiTemplateUrl || ("https://api.telegram.org/bot<DEIN_BOT_TOKEN>/setWebhook?url=" + encodeURIComponent(officialWebhookUrl) + "&max_connections=" + webhookMaxConn + "&drop_pending_updates=true" + (activeWhSecretRaw ? ("&secret_token=" + encodeURIComponent(activeWhSecretRaw)) : "")));

          const botAndSettingsDedicatedPageHtml =
            '<div class="golden-grid">' +
              /* Linke Hauptspalte (61.8%): Webhook-Zentrale + Passwort-Schutz + BotFather Studio + Bot API 8.3 */
              '<div style="display:flex;flex-direction:column;gap:12px;min-width:0">' +
                /* 1. Telegram Webhook-Link & Passwort-Schutz (secret_token) Zentrale */
                '<div class="panel-box" style="border-color:rgba(14,165,233,0.45)">' +
                  '<div class="section-title" style="margin-bottom:6px">' +
                    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                      '<span>🔗 Telegram Bot Webhook-Link & Passwort-Schutz (<code>secret_token</code>)</span>' +
                      '<span style="font-size:10.5px;padding:2px 8px;border-radius:999px;background:' + (hasWebhookPw ? 'rgba(16,185,129,0.2);color:#10b981;border:1px solid rgba(16,185,129,0.45)' : 'rgba(245,158,11,0.2);color:#d97706;border:1px solid rgba(245,158,11,0.45)') + '">' +
                        (hasWebhookPw ? ('🔒 Passwort aktiv (' + esc(webhookPwPreview) + ')') : '⚠️ Noch kein Webhook-Passwort gesetzt') +
                      '</span>' +
                    '</div>' +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                      '<button type="button" class="btn blue" style="padding:4px 9px;font-size:11px" onclick="adminCheckWebhookLiveStatusClient()">📡 Webhook Live-Status (getWebhookInfo)</button>' +
                      '<button type="button" class="btn amber" style="padding:4px 9px;font-size:11px" onclick="adminDropPendingWebhookUpdatesClient()" title="Verwirft alle bei Telegram angestauten Alt-Updates (stoppt Retry-Stürme sofort)">🧹 Hängende Updates verwerfen</button>' +
                    '</div>' +
                  '</div>' +
                  '<p style="font-size:11.5px;color:var(--muted);line-height:1.45;margin-bottom:10px">' +
                    'Schützt deinen Cloudflare Worker vor fremden Bot-Scannern und Telegram-Retry-Stürmen: Unautorisierte Requests ohne gültiges Webhook-Passwort werden in <b>&lt; 0.1ms (0 D1-Reads)</b> an der Edge abgewiesen.' +
                  '</p>' +
                  '<div style="display:flex;flex-direction:column;gap:8px">' +
                    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
                      '<span style="font-size:11.5px;font-weight:800;color:#0284c7;min-width:130px">🌐 Webhook-URL:</span>' +
                      '<input id="adminWebhookUrlInp" class="tma-input" value="' + esc(officialWebhookUrl) + '" oninput="refreshManualWebhookLinksUiClient()" style="flex:1;min-width:220px;padding:7px 10px;font-family:monospace;font-size:12px" />' +
                      '<button type="button" class="btn" onclick="copyAdminInputValueClient(\\'adminWebhookUrlInp\\',\\'Telegram Webhook-URL\\')">📋 Link kopieren</button>' +
                    '</div>' +
                    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
                      '<span style="font-size:11.5px;font-weight:800;color:#10b981;min-width:130px">🔑 Webhook-Passwort:</span>' +
                      '<input id="adminWebhookPasswordInp" class="tma-input" type="password" oninput="refreshManualWebhookLinksUiClient()" placeholder="' + (hasWebhookPw ? ('Aktives Passwort (' + esc(webhookPwPreview) + ') – leer lassen zum Behalten') : 'Sicheres Passwort (A-Z, 0-9, _, -) eingeben oder generieren...') + '" style="flex:1;min-width:210px;padding:7px 10px;font-family:monospace;font-size:12px" />' +
                      '<button type="button" class="btn" onclick="const el=document.getElementById(\\'adminWebhookPasswordInp\\');if(el)el.type=el.type===\\'password\\'?\\'text\\':\\'password\\'">👁️</button>' +
                      '<button type="button" class="btn purple" onclick="generateRandomWebhookPasswordClient()">🎲 Passwort generieren</button>' +
                      (hasWebhookPw ? '<button type="button" class="btn red" onclick="adminSaveAndRegisterWebhookClient(true)" title="Entfernt das Webhook-Passwort und aktualisiert den Webhook">🗑️ Entfernen</button>' : '') +
                    '</div>' +
                    '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding-top:4px">' +
                      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:11.5px;color:var(--text)">' +
                        '<label style="display:flex;align-items:center;gap:5px">⚡ Max. parallele Verbindungen:' +
                          '<select id="adminWebhookMaxConnSel" class="tma-select" onchange="refreshManualWebhookLinksUiClient()" style="padding:4px 8px;font-size:11.5px">' +
                            '<option value="6" ' + (webhookMaxConn === 6 ? 'selected' : '') + '>6 (Ultra-Safe Free-Tier)</option>' +
                            '<option value="8" ' + (webhookMaxConn === 8 ? 'selected' : '') + '>8 (Empfohlen Free-Tier)</option>' +
                            '<option value="16" ' + (webhookMaxConn === 16 ? 'selected' : '') + '>16 (Balanced)</option>' +
                            '<option value="40" ' + (webhookMaxConn === 40 ? 'selected' : '') + '>40 (Paid Worker Standard)</option>' +
                          '</select>' +
                        '</label>' +
                        '<label style="display:flex;align-items:center;gap:5px;cursor:pointer">' +
                          '<input id="adminWebhookDropPendingChk" type="checkbox" checked onchange="refreshManualWebhookLinksUiClient()" /> 🧹 Alte hängende Updates beim Setzen verwerfen' +
                        '</label>' +
                      '</div>' +
                      '<button type="button" class="btn green" onclick="adminSaveAndRegisterWebhookClient(false)">🔒 Speichern & Webhook automatisch bei Telegram registrieren</button>' +
                    '</div>' +
                    '<div id="adminWebhookStatusBox" class="admin-sub-box" style="display:none;margin-top:6px;padding:8px 10px;font-size:11.5px;line-height:1.5"></div>' +
                    /* Manueller Webhook-Eintrag (Direktlinks zum Kopieren / Aufrufen) */
                    '<div class="admin-sub-box" style="margin-top:6px;padding:10px 12px;border-color:rgba(56,189,248,0.35)">' +
                      '<div style="font-size:11.5px;font-weight:900;color:#0284c7;margin-bottom:6px">📋 Manueller Webhook-Eintrag (Direktlinks – passen sich live an deine Eingaben an)</div>' +
                      '<div style="display:flex;flex-direction:column;gap:7px">' +
                        '<div>' +
                          '<div style="font-size:10.5px;color:var(--muted);margin-bottom:3px"><b>Option A – Worker-Direktlink (<code>/setwebhook</code>):</b> Im Browser öffnen, damit dein Worker den Webhook inkl. Secret-Token setzt:</div>' +
                          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
                            '<input id="adminManualWorkerWebhookLinkInp" class="tma-input" value="' + esc(fallbackWorkerSetUrl) + '" readonly style="flex:1;min-width:220px;padding:6px 9px;font-family:monospace;font-size:11px;color:var(--text)" />' +
                            '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="copyAdminInputValueClient(\\'adminManualWorkerWebhookLinkInp\\',\\'Worker /setwebhook Link\\')">📋 Kopieren</button>' +
                            '<a id="adminManualWorkerOpenAnchor" href="' + esc(safeHttpUrl(fallbackWorkerSetUrl)) + '" target="_blank" rel="noopener noreferrer" class="btn blue" style="padding:5px 9px;font-size:11px;text-decoration:none">🌐 Öffnen</a>' +
                          '</div>' +
                          '<div id="adminManualWorkerSecretHint" style="display:' + (hasWebhookPw ? 'none' : 'block') + ';font-size:10px;color:#d97706;margin-top:3px">ℹ️ Ohne gespeichertes Webhook-Passwort erfordert <code>/setwebhook</code> eine aktive Admin-Session – oder nutze Option B direkt über die Telegram API.</div>' +
                        '</div>' +
                        '<div>' +
                          '<div style="font-size:10.5px;color:var(--muted);margin-bottom:3px"><b>Option B – Direkter Telegram Bot API Link:</b> Ersetze <code>&lt;DEIN_BOT_TOKEN&gt;</code> durch dein BotFather-Token und öffne die URL im Browser:</div>' +
                          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
                            '<input id="adminManualTelegramApiLinkInp" class="tma-input" value="' + esc(fallbackTgApiSetUrl) + '" readonly style="flex:1;min-width:220px;padding:6px 9px;font-family:monospace;font-size:11px;color:var(--text)" />' +
                            '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="copyAdminInputValueClient(\\'adminManualTelegramApiLinkInp\\',\\'Telegram API setWebhook Link\\')">📋 Kopieren</button>' +
                          '</div>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                '</div>' +

                /* 1b. Bot API 10.5 Steuerung (BotFullInfo, setMySettings & t.me/botinvite) */
                (() => {
                  const bfi = (botSetup && botSetup.botFullInfo && typeof botSetup.botFullInfo === "object") ? botSetup.botFullInfo : {};
                  const invUrl = String(botSetup.botInviteUrl || bfi.inviteLink || (effBotUsername && effBotUsername !== "DeinBot" ? ("https://t.me/botinvite/" + effBotUsername) : ""));
                  return '<div class="panel-box" style="border-color:rgba(16,185,129,0.45)">' +
                    '<div class="section-title" style="margin-bottom:6px">' +
                      '<span>🚀 Telegram Bot API 10.5 Steuerung (<code>setMySettings</code>, <code>BotFullInfo</code> &amp; <code>botinvite</code>)</span>' +
                      '<button type="button" class="btn blue" style="padding:4px 9px;font-size:11px" onclick="adminLoadBotFullInfoClient()">🤖 Bot-Profil laden (getMe / BotFullInfo)</button>' +
                    '</div>' +
                    '<div id="adminBot105InfoBadges" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;font-size:11px">' +
                      '<span class="admin-pill">🆔 @' + esc(effBotUsername) + '</span>' +
                      '<span class="admin-pill">' + (bfi.supports_inline_queries ? '✅ Inline aktiv' : 'ℹ️ Live-Status per Klick laden') + '</span>' +
                      (bfi.has_topics_enabled ? '<span class="admin-pill">🗂️ Private Topics an</span>' : '') +
                      (bfi.has_topic_sidebar ? '<span class="admin-pill">📑 Topic-Sidebar an</span>' : '') +
                    '</div>' +
                    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:6px 12px;font-size:11.5px;margin-bottom:8px">' +
                      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="adminBot105InlineChk" type="checkbox" ' + (bfi.supports_inline_queries !== false ? 'checked' : '') + ' /> 🔍 Inline-Modus (<code>supports_inline_queries</code>)</label>' +
                      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="adminBot105GroupsChk" type="checkbox" ' + (bfi.can_join_groups !== false ? 'checked' : '') + ' /> 👥 Gruppen-Beitritt (<code>can_join_groups</code>)</label>' +
                      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="adminBot105PrivacyOffChk" type="checkbox" ' + (bfi.can_read_all_group_messages ? 'checked' : '') + ' /> 👁️ Alle Gruppennachrichten lesen</label>' +
                      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="adminBot105TopicsChk" type="checkbox" ' + (bfi.has_topics_enabled ? 'checked' : '') + ' /> 🗂️ Private-Chat-Topics aktivieren</label>' +
                      '<label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="adminBot105TopicSidebarChk" type="checkbox" ' + (bfi.has_topic_sidebar ? 'checked' : '') + ' /> 📑 Topic-Sidebar anzeigen (API 10.5)</label>' +
                    '</div>' +
                    '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:8px">' +
                      '<span style="font-size:11px;color:var(--muted)">Inline-Platzhalter:</span>' +
                      '<input id="adminBot105InlinePlaceholderInp" class="tma-input" value="' + esc(bfi.inline_query_placeholder || "Film oder Serie suchen...") + '" maxlength="64" style="flex:1;min-width:180px;padding:6px 9px;font-size:11.5px" />' +
                      '<button type="button" class="btn green" onclick="adminSaveBotApi105SettingsClient()">💾 Via setMySettings speichern</button>' +
                    '</div>' +
                    '<div id="adminBot105StatusBox" class="admin-sub-box" style="display:none;margin-bottom:8px;padding:7px 10px;font-size:11.5px"></div>' +
                    '<div class="admin-sub-box" style="padding:8px 10px;border-color:rgba(16,185,129,0.35)">' +
                      '<div style="font-size:11px;font-weight:800;color:#059669;margin-bottom:4px">📨 Bot API 10.5 Gruppen-Einladungslink (bis zu 10 Nutzer gleichzeitig in den Bot einladen)</div>' +
                      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
                        '<input id="adminBot105InviteLinkInp" class="tma-input" value="' + esc(invUrl || "Bitte zuerst Bot-Username/Token setzen") + '" readonly style="flex:1;min-width:210px;padding:6px 9px;font-family:monospace;font-size:11.5px;color:var(--text)" />' +
                        (invUrl ? '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="copyAdminInputValueClient(\\'adminBot105InviteLinkInp\\',\\'Bot API 10.5 Einladungslink\\')">📋 Kopieren</button>' : '') +
                        (invUrl ? '<a id="adminBot105InviteOpenAnchor" href="' + esc(safeHttpUrl(invUrl)) + '" target="_blank" rel="noopener noreferrer" class="btn blue" style="padding:5px 9px;font-size:11px;text-decoration:none">🚀 Einladen</a>' : '') +
                      '</div>' +
                    '</div>' +
                  '</div>';
                })() +

                /* 2. @BotFather Studio inkl. 512x512 Single-<path> SVG + 512x512 WEBP + 512x512 PNG + 640x360 PNG */
                '<div class="panel-box" style="border-color:rgba(99,102,241,0.45)">' +
                  '<div class="section-title" style="margin-bottom:6px">' +
                    '<span>🎨 @BotFather Komplett-Baukasten (512×512 Single-<code>&lt;path&gt;</code> SVG, WEBP & PNGs)</span>' +
                    '<button type="button" class="btn blue" style="padding:3px 9px;font-size:11px" onclick="previewBootSplashscreenClient()">✨ In-App Splashscreen testen</button>' +
                  '</div>' +
                  '<p style="font-size:11.5px;color:var(--muted);margin-bottom:10px;line-height:1.45">' +
                    'Exakt nach der offiziellen Telegram-Anforderung (<i>„Canvas size 512×512 and a single &lt;path&gt; element inside, or a WEBP file with the same size“</i>):' +
                  '</p>' +
                  '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px">' +
                    '<div style="background:rgba(14,165,233,0.08);border:1px solid rgba(14,165,233,0.4);border-radius:9px;padding:9px;display:flex;flex-direction:column;justify-content:space-between;gap:6px">' +
                      '<div>' +
                        '<div style="font-size:12px;font-weight:900;color:#0284c7">💎 Splashscreen SVG (512×512)</div>' +
                        '<div style="font-size:10.5px;color:var(--muted);margin-top:2px">Strikte <code>512×512</code> Vektorgrafik mit exakt <b>1 einzigen <code>&lt;path&gt;</code>-Element</b> für @BotFather!</div>' +
                      '</div>' +
                      '<button type="button" class="btn green" style="width:100%;justify-content:center;font-size:11px" onclick="downloadBotFatherSinglePathSvgClient()">⬇️ 512×512 Single-Path .SVG laden</button>' +
                    '</div>' +
                    '<div style="background:rgba(99,102,241,0.09);border:1px solid rgba(99,102,241,0.42);border-radius:9px;padding:9px;display:flex;flex-direction:column;justify-content:space-between;gap:6px">' +
                      '<div>' +
                        '<div style="font-size:12px;font-weight:900;color:#4f46e5">🖼️ Splashscreen WEBP (512×512)</div>' +
                        '<div style="font-size:10.5px;color:var(--muted);margin-top:2px">Exakt <code>512×512 px</code> im verlustfreien <b>.WEBP</b> Format (Alternative für @BotFather).</div>' +
                      '</div>' +
                      '<button type="button" class="btn blue" style="width:100%;justify-content:center;font-size:11px" onclick="downloadNeonBotAssetWebpClient()">⬇️ 512×512 .WEBP laden</button>' +
                    '</div>' +
                    '<div class="admin-sub-box" style="border-radius:9px;padding:9px;display:flex;flex-direction:column;justify-content:space-between;gap:6px">' +
                      '<div>' +
                        '<div style="font-size:12px;font-weight:800;color:var(--text)">🤖 Bot-Profilbild PNG (512×512)</div>' +
                        '<div style="font-size:10.5px;color:var(--muted);margin-top:2px">Für <code>/setuserpic</code> im @BotFather.</div>' +
                      '</div>' +
                      '<button type="button" class="btn" style="width:100%;justify-content:center;font-size:11px" onclick="downloadNeonBotAssetPngClient(\\'avatar_512\\')">⬇️ 512×512 .PNG laden</button>' +
                    '</div>' +
                    '<div class="admin-sub-box" style="border-radius:9px;padding:9px;display:flex;flex-direction:column;justify-content:space-between;gap:6px">' +
                      '<div>' +
                        '<div style="font-size:12px;font-weight:800;color:var(--text)">🎬 Mini-App Header PNG (640×360)</div>' +
                        '<div style="font-size:10.5px;color:var(--muted);margin-top:2px">16:9 Vorschau-Banner für Mini-App Links.</div>' +
                      '</div>' +
                      '<button type="button" class="btn" style="width:100%;justify-content:center;font-size:11px" onclick="downloadNeonBotAssetPngClient(\\'splash_640x360\\')">⬇️ 640×360 .PNG laden</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +

                /* 3. Bot API 8.3 Cockpit (Speed-Profil, Video-Cover, Menü-Button, Farben & Befehlsliste) */
                botApi83CockpitHtml +
              '</div>' +

              /* Rechte Begleitspalte (38.2%): Echtzeit Worker-Health-Monitor + Anti-Spam Cockpit + Schnell-Aktionen */
              '<div style="display:flex;flex-direction:column;gap:12px;min-width:0">' +
                renderWorkerHealthMonitorWidgetHtml(false) +
                '<div class="panel-box" style="border-color:rgba(56,189,248,0.4)">' +
                  '<div class="section-title" style="margin-bottom:6px"><span>🔄 Cache &amp; Katalog-Synchronisierung</span></div>' +
                  '<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px">Leert ausschließlich UI- und Service-Worker-Caches und stößt einen frischen Delta-Sync an. Anmeldung und kryptografische Schlüssel bleiben unangetastet.</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<button type="button" class="btn blue" onclick="reloadTeleportUiCacheAndCatalogClient(this)">🔄 Cache &amp; Katalog neu laden</button>' +
                  '</div>' +
                '</div>' +
                buildAntiSpamCockpitBoxHtmlClient() +
                '<div class="panel-box" style="border-color:rgba(244,63,94,0.35)">' +
                  '<div class="section-title" style="margin-bottom:6px"><span>🧰 Datenbank-Wartung & Komplett-Reset</span></div>' +
                  '<div style="font-size:11.5px;color:#94a3b8;margin-bottom:8px">Defekte oder doppelte Stream-Buttons werden jetzt vollautomatisch ausgefiltert. Bei Bedarf kannst du hier einen Datenbank-Reset ausführen:</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<button type="button" class="btn danger" onclick="adminRunCompleteMediaResetClient()">🧨 Komplett-Reset (Alle Medien & Playlisten löschen)</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>';

          const adminContentTabs = ["backup", "inbox", "history", "crud", "gaps", "playlists", "reports"];
          const adminSecurityTabs = ["tpv1_security", "users"];
          const adminSystemTabs = ["bot", "diaglog"];
          const activeAdminPrimaryGroup = adminSecurityTabs.includes(state.adminTab)
            ? "security"
            : (adminSystemTabs.includes(state.adminTab) ? "system" : "content");
          const inboxPendingCount = Number(window._adminChannelInboxData?.totals?.pending || 0);
          const historyRunningCount = Array.isArray(window._adminHistoryData?.jobs)
            ? window._adminHistoryData.jobs.filter(j => j.status === "running" || j.status === "queued" || j.status === "flood_wait").length
            : 0;
          const diagLogCount = getDiagnosticLogTotalCountClient();
          const hasNativeUploader = Boolean(window.TelePortNative && typeof window.TelePortNative.openAdminUploaderDialog === "function");

          const adminSubTabsHtml = activeAdminPrimaryGroup === "content" ? (
            '<div class="tp-admin-subtabs">' +
              '<button type="button" class="btn ' + (state.adminTab === 'backup' ? 'active' : '') + '" onclick="state.adminTab=\\'backup\\';loadAdminPanelView()">📦 Backup-Parser &amp; Import</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'inbox' ? 'active' : (inboxPendingCount > 0 ? 'amber' : '')) + '" onclick="state.adminTab=\\'inbox\\';loadAdminPanelView()">📥 Kanal-Inbox' + (inboxPendingCount > 0 ? (' (' + inboxPendingCount + ')') : '') + '</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'history' ? 'active' : ((window._historyTurboState?.running || window._archiveTurboState?.running || historyRunningCount > 0) ? 'amber' : '')) + '" onclick="state.adminTab=\\'history\\';loadAdminPanelView()">📜 Verlaufs-Scan' + (historyRunningCount > 0 ? (' (' + historyRunningCount + ')') : '') + '</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'crud' ? 'active' : '') + '" onclick="state.adminTab=\\'crud\\';loadAdminPanelView()">🎬 Medien CRUD (' + mediaList.length + ')</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'gaps' ? 'active' : '') + '" onclick="state.adminTab=\\'gaps\\';loadAdminPanelView()">📉 Serien-Lücken (' + Number(seriesGaps.seriesWithGapsCount || 0) + ')</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'playlists' ? 'active' : '') + '" onclick="state.adminTab=\\'playlists\\';loadAdminPanelView()">🎵 Playlisten (' + adminPlaylists.length + ')</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'reports' ? 'active' : (openReportsCount > 0 ? 'amber' : '')) + '" onclick="state.adminTab=\\'reports\\';loadAdminPanelView()">🚨 Meldungen (' + openReportsCount + ')</button>' +
              (hasNativeUploader ? '<button type="button" class="btn green" onclick="try{window.TelePortNative.openAdminUploaderDialog();}catch(e){showHudToast(\\'⚠️ Uploader konnte nicht geöffnet werden: \\'+(e?.message||\\'unbekannt\\'));}">⬆️ Android TDLib-Uploader</button>' : '') +
            '</div>'
          ) : activeAdminPrimaryGroup === "security" ? (
            '<div class="tp-admin-subtabs">' +
              '<button type="button" class="btn ' + (state.adminTab === 'tpv1_security' ? 'active' : 'purple') + '" onclick="state.adminTab=\\'tpv1_security\\';loadAdminPanelView()">🔐 Key-Rotation, Envelopes &amp; TOFU</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'users' ? 'active' : '') + '" onclick="state.adminTab=\\'users\\';loadAdminPanelView()">👥 User &amp; VIP (' + users.length + ')</button>' +
            '</div>'
          ) : (
            '<div class="tp-admin-subtabs">' +
              '<button type="button" class="btn ' + (state.adminTab === 'bot' ? 'active' : 'blue') + '" onclick="state.adminTab=\\'bot\\';loadAdminPanelView()">🤖 Bot, System &amp; Cache</button>' +
              '<button type="button" class="btn ' + (state.adminTab === 'diaglog' ? 'active' : '') + '" onclick="state.adminTab=\\'diaglog\\';loadAdminPanelView()">📋 Diagnose-Logs (' + diagLogCount + ')</button>' +
            '</div>'
          );

          tpMountSafeTemplateClient(root, '<div class="section">' +
            '<div class="section-title tp-view-header">' +
              '<span class="tp-view-header-title">' + uiIcoClient("crown", "ui-ico") + '<span>Admin-Werkzeuge</span></span>' +
              '<div class="tp-view-header-actions">' +
                '<button type="button" class="btn blue" onclick="reloadTeleportUiCacheAndCatalogClient(this)">🔄 Cache &amp; Katalog neu laden</button>' +
                '<button type="button" class="btn" onclick="loadAdminPanelView(true)" title="Admin-Daten frisch vom Server laden">↻ Server-Daten</button>' +
                '<button type="button" class="btn close-slate tp-close-btn" onclick="goHome()" title="Admin-Werkzeuge schließen · Zurück zum Katalog" aria-label="Admin-Werkzeuge schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="tp-admin-primary-tabs" role="tablist" aria-label="Admin-Werkzeuge Bereiche">' +
              '<button type="button" role="tab" aria-selected="' + (activeAdminPrimaryGroup === 'content' ? 'true' : 'false') + '" class="tp-admin-primary-tab ' + (activeAdminPrimaryGroup === 'content' ? 'is-active' : '') + '" onclick="state.adminTab=(state.adminTab&&[\\'backup\\',\\'inbox\\',\\'history\\',\\'crud\\',\\'gaps\\',\\'playlists\\',\\'reports\\'].includes(state.adminTab))?state.adminTab:\\'backup\\';loadAdminPanelView()">' +
                '<span>1. Inhalte &amp; Upload</span>' +
                '<span style="font-size:11px;opacity:0.8">' + (inboxPendingCount + openReportsCount > 0 ? ((inboxPendingCount + openReportsCount) + ' offen') : (mediaList.length + ' Titel')) + '</span>' +
              '</button>' +
              '<button type="button" role="tab" aria-selected="' + (activeAdminPrimaryGroup === 'security' ? 'true' : 'false') + '" class="tp-admin-primary-tab ' + (activeAdminPrimaryGroup === 'security' ? 'is-active' : '') + '" onclick="state.adminTab=(state.adminTab&&[\\'tpv1_security\\',\\'users\\'].includes(state.adminTab))?state.adminTab:\\'tpv1_security\\';loadAdminPanelView()">' +
                '<span>2. Geräte &amp; Schlüssel</span>' +
                '<span style="font-size:11px;opacity:0.8">' + users.length + ' Nutzer</span>' +
              '</button>' +
              '<button type="button" role="tab" aria-selected="' + (activeAdminPrimaryGroup === 'system' ? 'true' : 'false') + '" class="tp-admin-primary-tab ' + (activeAdminPrimaryGroup === 'system' ? 'is-active' : '') + '" onclick="state.adminTab=(state.adminTab&&[\\'bot\\',\\'diaglog\\'].includes(state.adminTab))?state.adminTab:\\'bot\\';loadAdminPanelView()">' +
                '<span>3. System &amp; Cache</span>' +
                '<span style="font-size:11px;opacity:0.8">' + diagLogCount + ' Logs</span>' +
              '</button>' +
            '</div>' +
            adminSubTabsHtml +
            (state.adminTab === "tpv1_security" ? (
              renderAdminTeleportV1SecurityTabHtmlClient()
            ) : state.adminTab === "bot" ? (
              botAndSettingsDedicatedPageHtml
            ) : state.adminTab === "inbox" ? (
              buildAdminChannelInboxTabHtmlClient()
            ) : state.adminTab === "history" ? (
              buildAdminHistoryScanTabHtmlClient()
            ) : state.adminTab === "users" ? (
              '<div class="panel-box">' +
                '<div class="section-title"><span>👥 Registrierte Telegram- & Web-Nutzer (' + users.length + ')</span></div>' +
                (users.length === 0 ? '<div style="font-size:12px;color:#aaa">Noch keine Nutzer in D1 registriert.</div>' : '') +
                users.map(u => '<div class="ep-row">' +
                  '<div style="flex:1">' +
                    '<div style="font-size:13px;font-weight:800;color:var(--text)">🆔 ' + esc(u.telegramId) +
                      (u.tgUsername ? ' <span style="color:#0284c7">@' + esc(u.tgUsername) + '</span>' : '') +
                      (u.customUsername ? ' <span style="color:#10b981">[Web: ' + esc(u.customUsername) + ']</span>' : '') +
                      (u.isAdmin ? ' <span style="color:#4f46e5">👑 ADMIN</span>' : '') +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--muted)">' +
                      (u.hasPasswordAccount ? '🔐 Passwort-Account aktiv' : '📱 Nur Telegram initData') +
                      (u.totpEnabled ? ' • 🛡️ 2FA aktiv' : '') +
                      ' • Zuletzt aktiv: ' + (u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString('de-DE') : '–') +
                    '</div>' +
                  '</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button class="btn" onclick="state.adminPlaylistTargetChatId=\\'' + escJs(u.telegramId) + '\\';state.adminTab=\\'playlists\\';loadAdminPanelView()">🎵 Playlisten</button>' +
                    '<button class="btn ' + (u.isVip ? 'amber' : '') + '" onclick="toggleUserVipAdmin(\\'' + escJs(u.telegramId) + '\\',' + (!u.isVip) + ')">' +
                      (u.isVip ? '🌟 VIP AKTIV (Entziehen)' : '⚪ Kein VIP (VIP vergeben)') +
                    '</button>' +
                  '</div>' +
                '</div>').join("") +
              '</div>'
            ) : state.adminTab === "reports" ? (
              '<div class="panel-box" style="border-color:rgba(245,158,11,0.45)">' +
                '<div class="section-title">' +
                  '<span>🚨 Eingegangene Fehlermeldungen von VIPs & Admins (' + openReportsCount + ' offen / ' + allReports.length + ' gesamt)</span>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button type="button" class="btn ' + (reportFilter === 'open' ? 'amber' : '') + '" onclick="state.adminReportFilter=\\'open\\';loadAdminPanelView()">🔥 Offen (' + openReportsCount + ')</button>' +
                    '<button type="button" class="btn ' + (reportFilter === 'resolved' ? 'green' : '') + '" onclick="state.adminReportFilter=\\'resolved\\';loadAdminPanelView()">✅ Gelöst (' + (allReports.length - openReportsCount) + ')</button>' +
                    '<button type="button" class="btn ' + (reportFilter === 'all' ? 'blue' : '') + '" onclick="state.adminReportFilter=\\'all\\';loadAdminPanelView()">📋 Alle (' + allReports.length + ')</button>' +
                    ((allReports.length - openReportsCount) > 0 ? '<button type="button" class="btn amber" onclick="adminClearAllMediaReportsClient(true)">🧹 Gelöste entfernen (' + (allReports.length - openReportsCount) + ')</button>' : '') +
                    (allReports.length > 0 ? '<button type="button" class="btn danger" onclick="adminClearAllMediaReportsClient(false)">🗑️ Alle Meldungen löschen</button>' : '') +
                  '</div>' +
                '</div>' +
                '<p style="font-size:12px;color:var(--muted);margin-bottom:10px">Klicke auf <b>🔧 Jetzt korrigieren</b>, um direkt in die Detailansicht & den Folgen-Korrektur-Dialog zu springen. Sobald du die Korrektur speicherst, wird die Meldung automatisch als gelöst markiert!</p>' +
                (filteredReports.length === 0 ? (
                  '<div class="admin-sub-box" style="padding:16px;text-align:center;color:var(--muted);font-size:12.5px">🎉 Keine ' + (reportFilter === 'open' ? 'offenen ' : '') + 'Fehlermeldungen vorhanden.</div>'
                ) : (
                  filteredReports.map(rep => {
                    const isOpen = rep.status === "open";
                    const tc = rep.type_code === "s" ? "s" : "m";
                    const epStr = tc === "s" && rep.season_number != null
                      ? (' • <b style="color:#0284c7">S' + String(rep.season_number).padStart(2, '0') + 'E' + String(rep.episode_number || 1).padStart(2, '0') + '</b>' + (rep.episode_title ? (' (' + esc(rep.episode_title) + ')') : ''))
                      : '';
                    return '<div class="ep-row" style="' + (isOpen ? 'border-color:rgba(245,158,11,0.5);background:rgba(245,158,11,0.06);' : 'opacity:0.75;') + '">' +
                      '<div style="flex:1;min-width:210px">' +
                        '<div style="font-size:13px;font-weight:800;color:var(--text)">' +
                          '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;margin-right:6px;background:' + (isOpen ? 'rgba(239,68,68,0.2);color:#dc2626' : 'rgba(16,185,129,0.2);color:#059669') + '">' +
                            (isOpen ? '🚨 OFFEN' : '✅ GELÖST') +
                          '</span>' +
                          (tc === 's' ? '📺 ' : '🎬 ') + esc(rep.title) + ' <span style="color:var(--muted);font-weight:600">(TMDb #' + Number(rep.tmdb_id) + ')</span>' +
                          epStr +
                          (rep.version_label ? (' <span class="flix-version-badge" style="margin-left:6px">🎞️ ' + esc(rep.version_label) + '</span>') : '') +
                        '</div>' +
                        '<div style="font-size:12px;color:#d97706;font-weight:700;margin-top:4px">' +
                          esc(rep.reason_label || '⚠️ Fehler gemeldet') +
                          (rep.note ? (' — <span style="color:var(--text);font-weight:500">„' + esc(rep.note) + '“</span>') : '') +
                        '</div>' +
                        '<div style="font-size:11px;color:var(--muted);margin-top:3px">' +
                          '👤 Gemeldet von: <b>' + (rep.reporter_username ? ('@' + esc(rep.reporter_username) + ' (' + esc(rep.reporter_telegram_id) + ')') : esc(rep.reporter_telegram_id)) + '</b>' +
                          ' • ' + (rep.created_at ? new Date(Number(rep.created_at)).toLocaleString('de-DE') : '') +
                          (!isOpen && rep.resolved_by ? (' • Gelöst von: <b style="color:#10b981">' + esc(rep.resolved_by) + '</b>') : '') +
                        '</div>' +
                      '</div>' +
                      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                        '<button type="button" class="btn blue" onclick="openReportCorrectionWorkflowByIdClient(' + Number(rep.id) + ')">🔧 Jetzt korrigieren</button>' +
                        (isOpen ? '<button type="button" class="btn green" onclick="adminResolveMediaReportClient(' + Number(rep.id) + ')">✅ Als gelöst markieren</button>' : '') +
                        '<button type="button" class="btn danger" onclick="adminDeleteMediaReportClient(' + Number(rep.id) + ')" title="Meldung löschen">🗑️</button>' +
                      '</div>' +
                    '</div>';
                  }).join("")
                )) +
              '</div>'
            ) : state.adminTab === "playlists" ? (
              playlistsManagerBoxHtml
            ) : state.adminTab === "gaps" ? (
              '<div class="panel-box" style="border-color:rgba(245,158,11,0.5)">' +
                '<div class="section-title">' +
                  '<span>📉 Fehlende Serienfolgen & Staffel-Lücken Finder (' + Number(seriesGaps.seriesWithGapsCount || 0) + ' Serien mit Lücken von ' + Number(seriesGaps.totalSeriesChecked || 0) + ' geprüften Serien)</span>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button class="btn ' + ((state.adminGapFilter || 'all') === 'all' ? 'amber' : '') + '" onclick="state.adminGapFilter=\\'all\\';loadAdminPanelView()">📋 Alle Lücken (' + Number(seriesGaps.seriesWithGapsCount || 0) + ')</button>' +
                    '<button class="btn ' + (state.adminGapFilter === 'internal' ? 'red' : '') + '" onclick="state.adminGapFilter=\\'internal\\';loadAdminPanelView()">🚨 Nur Lücken mitten in der Staffel (' + Number(seriesGaps.seriesWithInternalGapsCount || 0) + ')</button>' +
                    '<button class="btn green" onclick="state.adminTab=\\'gaps\\';loadAdminPanelView(true)" title="Ignoriert den Cache und scannt alle Serien, Staffeln und Episoden in D1 sofort neu">🔄 Jetzt Lücken neu scannen</button>' +
                  '</div>' +
                '</div>' +
                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;margin-bottom:12px;font-size:12px">' +
                  '<div class="admin-sub-box" style="padding:9px 11px;border-color:rgba(239,68,68,0.4)">🚨 <b>Lücken mitten in Staffel/Serie (Prio 1):</b> <span style="color:#dc2626;font-weight:900">' + Number(seriesGaps.totalMissingInternal || 0) + ' Folgen</span> in ' + Number(seriesGaps.seriesWithInternalGapsCount || 0) + ' Serien</div>' +
                  '<div class="admin-sub-box" style="padding:9px 11px;border-color:rgba(56,189,248,0.35)">⏳ <b>Fehlend am Staffelende (Prio 2):</b> <span style="color:#0284c7;font-weight:900">' + Number(seriesGaps.totalMissingTrailing || 0) + ' Folgen</span></div>' +
                  '<div class="admin-sub-box" style="padding:9px 11px;border-color:rgba(99,102,241,0.45)">💿 <b>Unvollständige Mehrteiler (CD1/CD2):</b> <span style="color:#4f46e5;font-weight:900">' + Number(seriesGaps.incompleteMultipartMoviesCount || 0) + ' Filme</span></div>' +
                  '<div class="admin-sub-box" style="padding:9px 11px;border-color:rgba(245,158,11,0.4)">⚠️ <b>Nur als Vorabversion/TS/MD:</b> <span style="color:#d97706;font-weight:900">' + Number(seriesGaps.totalPrereleaseOnly || 0) + ' Folgen</span></div>' +
                '</div>' +
                ((seriesGaps.incompleteMultipartMovies && seriesGaps.incompleteMultipartMovies.length > 0) ? (
                  '<div class="admin-sub-box" style="border-color:rgba(99,102,241,0.5);padding:10px 12px;margin-bottom:12px">' +
                    '<div style="font-size:12.5px;font-weight:900;color:#4f46e5;margin-bottom:6px">💿 Unvollständige Mehrteiler-Filme (CD1 oder CD2 fehlt in D1):</div>' +
                    '<div style="display:flex;flex-direction:column;gap:6px">' +
                      seriesGaps.incompleteMultipartMovies.map(mp =>
                        '<div class="admin-surface-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 10px;border-radius:7px;font-size:12px">' +
                          '<div>' +
                            '🎬 <b>' + esc(mp.title) + '</b> <span style="color:var(--muted)">(' + esc(mp.year || 'k.A.') + ' • TMDb #' + Number(mp.tmdbId) + ')</span> — ' +
                            '<span style="color:#10b981">Vorhanden: ' + esc((mp.presentParts || []).map(p => 'CD ' + p).join(', ')) + '</span> • ' +
                            '<b style="color:#dc2626">Fehlt: ' + esc(mp.missingLabel || ((mp.missingParts || []).map(p => 'CD ' + p).join(', '))) + '</b>' +
                          '</div>' +
                          '<button type="button" class="btn blue" style="padding:4px 9px;font-size:11px" onclick="openDetails(\\'m\\',' + Number(mp.tmdbId) + ',false)">🎬 Film öffnen</button>' +
                        '</div>'
                      ).join("") +
                    '</div>' +
                  '</div>'
                ) : '') +
                '<p style="font-size:12px;color:var(--muted);margin-bottom:10px">💡 <b>Besonders wichtig (rot markiert):</b> Wenn z.B. <code>Folge 1 + 2</code> fehlen, während <code>Folge 3</code> bereits vorhanden ist, oder eine komplette Zwischen-Staffel (z.B. <code>Staffel 2</code> vor <code>Staffel 3</code>) fehlt, steht diese Serie ganz oben.</p>' +
                ((() => {
                  const gapItems = (seriesGaps.items || []).filter(item => state.adminGapFilter === "internal" ? (item.hasPriorityInternalGaps ?? item.hasInternalGaps) : true);
                  if (gapItems.length === 0) {
                    return '<div class="admin-sub-box" style="padding:18px;text-align:center;color:#10b981;font-size:12.5px;border-color:rgba(16,185,129,0.35)">🎉 Perfekt! Keine fehlenden Serienfolgen in dieser Ansicht gefunden.</div>';
                  }
                  return '<div style="display:flex;flex-direction:column;gap:10px;max-height:620px;overflow-y:auto;padding-right:4px">' +
                    gapItems.map(sItem => {
                      const seriesIdVal = Number(sItem.seriesId ?? sItem.tmdbId ?? 0);
                      const hasPrioInt = Boolean(sItem.hasPriorityInternalGaps ?? sItem.hasInternalGaps);
                      const totInt = Number(sItem.totalInternalMissing ?? sItem.internalMissingCount ?? 0);
                      const totTrail = Number(sItem.totalTrailingMissing ?? sItem.trailingMissingCount ?? 0);
                      const totPre = Number(sItem.totalPrerelease ?? sItem.prereleaseCount ?? 0);
                      const pImg = resolvePosterUrlClient(sItem.poster, "w185", "");
                      return '<div class="admin-surface-card" style="' + (hasPrioInt ? 'border-color:rgba(239,68,68,0.55);' : '') + 'padding:11px;display:flex;flex-direction:column;gap:8px">' +
                        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                          '<div style="display:flex;align-items:center;gap:10px;min-width:200px;flex:1">' +
                            (pImg
                              ? '<img src="' + esc(pImg) + '" referrerpolicy="no-referrer" style="width:38px;height:56px;object-fit:cover;border-radius:5px;flex-shrink:0" alt="" />'
                              : '<div style="width:38px;height:56px;background:#1e293b;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0">📺</div>') +
                            '<div>' +
                              '<div style="font-size:13.5px;font-weight:900;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                                esc(sItem.title) + ' <span style="color:var(--muted);font-weight:600;font-size:12px">(' + esc(sItem.year || 'k.A.') + ' • TMDb #' + seriesIdVal + ')</span>' +
                                (hasPrioInt ? '<span style="background:rgba(239,68,68,0.18);color:#dc2626;border:1px solid rgba(239,68,68,0.5);padding:2px 8px;border-radius:999px;font-size:10.5px;font-weight:800">🚨 LÜCKE MITTEN IN DER STAFFEL/SERIE (' + totInt + ' fehlt)</span>' : '') +
                              '</div>' +
                              '<div style="font-size:11.5px;color:var(--muted);margin-top:3px">' +
                                'Innerhalb der Staffel/Serie fehlend: <b style="color:#dc2626">' + totInt + '</b> • Am Staffelende offen: <b style="color:#0284c7">' + totTrail + '</b>' +
                                (totPre > 0 ? (' • Nur Vorabversion/TS/MD: <b style="color:#d97706">' + totPre + '</b>') : '') +
                              '</div>' +
                            '</div>' +
                          '</div>' +
                          '<button class="btn blue" onclick="openDetails(\\'s\\',' + seriesIdVal + ',false)">📺 Serie öffnen</button>' +
                        '</div>' +
                        '<div style="display:flex;flex-direction:column;gap:6px">' +
                          (sItem.seasons || []).map(sec => {
                            const intList = sec.internalGaps || sec.internalMissingEpisodes || [];
                            const trailList = sec.trailingMissing || sec.trailingMissingEpisodes || [];
                            const preList = sec.prereleaseEpisodes || [];
                            const upList = sec.uploadedEpisodes || sec.presentEpisodes || [];
                            const upCount = Number(sec.uploadedCount ?? sec.uploadedEpisodesCount ?? upList.length);
                            const intCodes = intList.map(epN => 'S' + String(sec.seasonNumber).padStart(2, '0') + 'E' + String(epN).padStart(2, '0'));
                            const trailCodes = trailList.map(epN => 'S' + String(sec.seasonNumber).padStart(2, '0') + 'E' + String(epN).padStart(2, '0'));
                            const preCodes = preList.map(epN => 'S' + String(sec.seasonNumber).padStart(2, '0') + 'E' + String(epN).padStart(2, '0'));
                            const upCodes = upList.map(epN => 'E' + String(epN).padStart(2, '0'));
                            const isMissingWholeSeason = Boolean(sec.isCompletelyMissingSeason);
                            return '<div class="admin-sub-box" style="' + (isMissingWholeSeason ? 'border-color:rgba(239,68,68,0.45);' : '') + 'padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                              '<div style="flex:1;min-width:210px;font-size:11.5px">' +
                                '<div style="font-weight:800;color:var(--text);margin-bottom:3px">' +
                                  'Staffel ' + Number(sec.seasonNumber) +
                                  (isMissingWholeSeason
                                    ? ' <span style="color:#dc2626;font-weight:800">(0 / ' + Number(sec.expectedTotalEpisodes) + ' Folgen vorhanden – komplette Zwischen-Staffel fehlt!)</span>'
                                    : ' <span style="color:#10b981;font-weight:700">(' + upCount + ' / ' + Number(sec.expectedTotalEpisodes) + ' Folgen vorhanden: ' + esc(upCodes.slice(0, 12).join(', ')) + (upCodes.length > 12 ? '…' : '') + ')</span>') +
                                '</div>' +
                                (intCodes.length > 0 ? (
                                  '<div style="color:#dc2626;margin-top:2px">🚨 <b>' + (isMissingWholeSeason ? ('Komplette Staffel ' + Number(sec.seasonNumber) + ' fehlt mitten in der Serie:') : ('Fehlt mitten in Staffel ' + Number(sec.seasonNumber) + ' (vor E' + String(sec.maxUploadedEp).padStart(2, '0') + '):')) + '</b> <code style="background:rgba(239,68,68,0.16);color:#dc2626;padding:1px 6px;border-radius:4px;font-weight:800">' + esc(intCodes.slice(0, 16).join(', ')) + (intCodes.length > 16 ? (' +' + (intCodes.length - 16) + ' weitere') : '') + '</code></div>'
                                ) : '') +
                                (trailCodes.length > 0 ? (
                                  '<div style="color:#0284c7;margin-top:2px">⏳ <b>Fehlt ab E' + String(Number(sec.maxUploadedEp || 0) + 1).padStart(2, '0') + ' bis Staffelende:</b> <code style="background:rgba(2,132,199,0.12);color:#0284c7;padding:1px 6px;border-radius:4px">' + esc(trailCodes.slice(0, 15).join(', ')) + (trailCodes.length > 15 ? (' +' + (trailCodes.length - 15) + ' weitere') : '') + '</code></div>'
                                ) : '') +
                                (preCodes.length > 0 ? (
                                  '<div style="color:#d97706;margin-top:2px">⚠️ <b>Nur als Vorabversion / TS / MD vorhanden (wird bei gutem Upload automatisch ersetzt):</b> <code style="background:rgba(245,158,11,0.16);color:#d97706;padding:1px 6px;border-radius:4px">' + esc(preCodes.join(', ')) + '</code></div>'
                                ) : '') +
                              '</div>' +
                              '<button class="btn" style="padding:4px 9px;font-size:11px" onclick="openDetails(\\'s\\',' + seriesIdVal + ',false,\\'\\',\\'\\',' + Number(sec.seasonNumber) + ')">Staffel ' + Number(sec.seasonNumber) + ' öffnen</button>' +
                            '</div>';
                          }).join("") +
                        '</div>' +
                      '</div>';
                    }).join("") +
                  '</div>';
                })()) +
              '</div>'
            ) : state.adminTab === "diaglog" ? (
              renderImportDiagnosticLogBoxHtml()
            ) : state.adminTab === "backup" ? (
              '<div id="adminJsonImportPanelBox" class="panel-box" style="border-color:rgba(99,102,241,0.45);transition:box-shadow 0.2s ease">' +
                '<div id="adminJsonImportDragHandle" class="admin-drag-handle" data-drag-handle="true" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid rgba(148,163,184,0.16)" title="Klicken & Ziehen zum freien Verschieben des JSON-Import-Panels">' +
                  '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                    '<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:800;padding:3px 8px;border-radius:6px;background:rgba(99,102,241,0.18);border:1px solid rgba(99,102,241,0.4);color:#a5b4fc">⠿ Verschieben</span>' +
                    '<div>' +
                      '<div style="font-size:14px;font-weight:900;color:var(--text)">🔐 TelePort V1 Zero-Knowledge Backup-Import</div>' +
                      '<div style="font-size:11.5px;color:var(--muted)">1. Telegram <code>result.json</code> wählen (Kanal-ID <code>-100…</code> auto-normalisiert) · 2. Im Browser AES-256-GCM verschlüsseln &amp; in <code>media_catalog</code> + <code>media_sources</code> laden</div>' +
                    '</div>' +
                  '</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    '<button type="button" class="btn" onclick="resetAdminJsonImportDragClient()" title="Position zurücksetzen">↺ Position</button>' +
                    '<button type="button" id="adminJsonImportCollapseBtn" class="btn" onclick="toggleAdminJsonImportCollapseClient()" title="Import-Panel kompakt einklappen">' + (adminJsonImportPanelCollapsed ? '▾ Ausklappen' : '▴ Einklappen') + '</button>' +
                    '<button type="button" class="btn" onclick="openLargeJsonHowToModalClient()">✂️ &gt;200 MB Hilfe</button>' +
                  '</div>' +
                '</div>' +
                '<div id="adminJsonImportPanelBody" style="display:' + (adminJsonImportPanelCollapsed ? 'none' : 'block') + '">' +

                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:10px;margin-bottom:10px">' +
                  '<div class="backup-step-card" style="border-color:rgba(16,185,129,0.42)">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
                      '<span style="font-size:12px;font-weight:800;color:#10b981">1️⃣ Telegram result.json auswählen</span>' +
                      '<span style="font-size:10.5px;color:var(--muted)">Kanal-ID wird automatisch auf <code>-100…</code> normalisiert</span>' +
                    '</div>' +
                    '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
                      '<input id="backupJsonFileInputEl" class="backup-input" type="file" accept=".json,application/json" onchange="handleBackupFileInput(event)" style="flex:1;min-width:200px;opacity:1" />' +
                    '</div>' +
                    '<div id="backupParseNotice" style="font-size:11.5px;color:#f59e0b;min-height:16px"></div>' +
                  '</div>' +

                  '<div class="backup-step-card">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
                      '<span style="font-size:12px;font-weight:800;color:var(--blue)">2️⃣ Quell-Kanal prüfen / überschreiben</span>' +
                      (isChanReady ? '<span style="font-size:10.5px;font-weight:800;color:#10b981">✅ Aktiv</span>' : '<span style="font-size:10.5px;color:var(--muted)">Optional (Auto aus JSON)</span>') +
                    '</div>' +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                      '<input id="backupSourceChannelInp" class="backup-input" value="' + esc(savedChanVal) + '" placeholder="-1001234567890 oder https://t.me/c/1234567890/42" style="flex:1;min-width:170px;font-family:monospace" />' +
                      '<input id="backupSampleMsgIdInp" class="backup-input" type="number" placeholder="Msg-ID (opt.)" style="width:105px;font-family:monospace" />' +
                      '<button class="btn blue" onclick="verifyBackupChannelClient()">🔍 Kanal prüfen</button>' +
                    '</div>' +
                    '<div id="backupChannelVerifyBanner" style="display:' + (isChanReady ? 'block' : 'none') + ';padding:5px 9px;border-radius:6px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);font-size:11px;color:#10b981">' +
                      (isChanReady ? ('✅ Quell-Kanal aktiv: <code>' + esc(savedChanVal) + '</code>') : '') +
                    '</div>' +
                  '</div>' +
                '</div>' +

                '<div id="backupImportLiveMount" style="margin-top:10px"></div>' +

                '<details style="margin-top:12px;padding:9px 11px;border-radius:9px;background:rgba(15,23,42,0.42);border:1px solid rgba(148,163,184,0.2)" ontoggle="if(typeof invalidateSpatialVisibleFocusablesCache===\\'function\\')invalidateSpatialVisibleFocusablesCache()">' +
                  '<summary style="cursor:pointer;font-size:11.5px;font-weight:700;color:var(--muted);user-select:none">⚙️ Optionale Legacy-Playlist- &amp; Zielsteuerung (nur für alten Klartext-Import)</summary>' +
                  '<div style="margin-top:10px">' +
                    '<div id="backupTargetControlsMount">' +
                      renderBackupTargetControlsHtml() +
                    '</div>' +
                    '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
                      '<button type="button" class="btn" onclick="runSimulatedJsonImportTestSuiteClient()" title="Testet die alte Klartext-Import-Pipeline mit 7 Testfällen">🧪 Legacy-Pipeline-Test</button>' +
                    '</div>' +
                    '<div id="e2eSimReportMount" style="display:' + (window._lastE2eSimReportHtml ? 'block' : 'none') + ';margin-top:10px">' + (window._lastE2eSimReportHtml || '') + '</div>' +
                  '</div>' +
                '</details>' +
                (qStats.pendingCount > 0 ? (
                  '<div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(148,163,184,0.18);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
                    '<div style="font-size:12px;font-weight:800;color:#f59e0b">📥 Server-Queue (vom Bot hochgeladen): ' + qStats.pendingCount + ' offen</div>' +
                    '<div style="display:flex;gap:8px">' +
                      '<button class="btn green" onclick="runServerD1QueueStepAdmin(2)">▶️ Nächste verarbeiten</button>' +
                      '<button class="btn danger" onclick="clearServerD1QueueAdmin()">🗑️ Queue leeren</button>' +
                    '</div>' +
                  '</div>'
                ) : '') +
                '</div>' +
              '</div>'
            ) : (
              '<div class="panel-box">' +
                '<div class="section-title"><span>➕ Film oder Serie in D1 anlegen / bearbeiten (CRUD)</span></div>' +
                '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:10px">' +
                  '<select id="crudTypeSel" class="tma-select" style="padding:8px">' +
                    '<option value="m" ' + (state.adminMediaType === 'm' ? 'selected' : '') + '>🎬 Film (movies)</option>' +
                    '<option value="s" ' + (state.adminMediaType === 's' ? 'selected' : '') + '>📺 Serie (series)</option>' +
                  '</select>' +
                  '<input id="crudTmdbIdInp" class="tma-input" placeholder="TMDB-ID (z.B. 603)" style="padding:8px" />' +
                  '<input id="crudTitleInp" class="tma-input" placeholder="Sauberer Titel (optional bei TMDB-Auto)" style="padding:8px" />' +
                  '<input id="crudYearInp" class="tma-input" placeholder="Release-Jahr (z.B. 1999)" style="padding:8px" />' +
                  '<input id="crudFileIdInp" class="tma-input" placeholder="Optionale telegram_file_id" style="padding:8px" />' +
                  '<input id="crudQualityInp" class="tma-input" placeholder="Qualität (z.B. 1080p / 4K)" value="1080p" style="padding:8px" />' +
                  '<input id="crudFileSizeInp" class="tma-input" placeholder="Dateigröße (z.B. 2.45 GB / 890 MB)" style="padding:8px" />' +
                  '<input id="crudTagsInp" class="tma-input" placeholder="Tags (z.B. DE · DL · HDR · BluRay)" style="padding:8px" />' +
                '</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                  '<button class="btn green" onclick="submitAdminMediaCrud()">💾 In D1 speichern / von TMDB synchronisieren</button>' +
                  '<button class="btn purple" onclick="openManualNoTmdbConfirmForCrudClient()">✨ Ohne TMDb-ID manuell anlegen</button>' +
                  '<button class="btn ' + (state.adminMediaType === 'm' ? 'active' : '') + '" onclick="state.adminMediaType=\\'m\\';loadAdminPanelView()">🎬 Filme in D1 zeigen</button>' +
                  '<button class="btn ' + (state.adminMediaType === 's' ? 'active' : '') + '" onclick="state.adminMediaType=\\'s\\';loadAdminPanelView()">📺 Serien in D1 zeigen</button>' +
                '</div>' +
                '<div style="margin-top:14px">' +
                  mediaList.map(m => '<div class="ep-row">' +
                    '<div class="ep-title" onclick="openDetails(\\'' + (state.adminMediaType || 'm') + '\\',' + m.tmdb_id + ',false)">' +
                      '<b>#' + m.tmdb_id + ' – ' + esc(m.title) + '</b> (' + esc(m.release_year || 'k.A.') + ') • ⭐ ' + Number(m.vote_average || 0).toFixed(1) + ' • ' + esc(m.genres || '') +
                    '</div>' +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                      '<button class="btn purple" onclick="openDetailsWithAdminTool(\\'' + (state.adminMediaType || 'm') + '\\',' + m.tmdb_id + ',\\'poster\\')" title="Cover/Poster ändern">🖼️ Cover</button>' +
                      '<button class="btn blue" onclick="openDetailsWithAdminTool(\\'' + (state.adminMediaType || 'm') + '\\',' + m.tmdb_id + ',\\'remap\\')" title="Titel neu zuordnen & Original-Link prüfen">🔄 Neu zuordnen</button>' +
                      '<button class="btn danger" onclick="deleteAdminMediaCrud(\\'' + (state.adminMediaType || 'm') + '\\',' + m.tmdb_id + ')">🗑️ Löschen</button>' +
                    '</div>' +
                  '</div>').join("") +
                '</div>' +
              '</div>'
            )) +
          '</div>');
          if (state.adminTab === "backup") {
            renderBackupImportBoxDom();
          }
          if (state.adminTab === "inbox") {
            refreshAdminChannelInboxClient(Boolean(forceNetworkRefresh));
          }
          if (state.adminTab === "history") {
            refreshAdminHistoryScanClient(Boolean(forceNetworkRefresh));
          }
          if (typeof pollAntiSpamQueueClient === "function") {
            pollAntiSpamQueueClient(true);
          }
        } finally {
          setBusyState(false);
        }
      }

      async function openReportCorrectionWorkflowByIdClient(reportId) {
        const list = Array.isArray(window._adminReportsCache) ? window._adminReportsCache : [];
        const found = list.find(r => Number(r?.id) === Number(reportId));
        if (!found) {
          showHudToast("⚠️ Meldung #" + reportId + " nicht im Cache gefunden.");
          return;
        }
        await openReportCorrectionWorkflowClient(found);
      }

      let adminVipToggleInFlight = false;

      async function toggleUserVipAdmin(targetTelegramId, nextVipState) {
        if (adminVipToggleInFlight) return;
        adminVipToggleInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/vip", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ telegramId: targetTelegramId, isVip: Boolean(nextVipState) })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "VIP-Status konnte nicht gespeichert werden."));
            return;
          }
          if (r.user && state.authUser && String(state.authUser.telegramId) === String(targetTelegramId)) {
            state.authUser = r.user;
            updateSyncBadge();
          }
          clearClientMediaCaches();
          showHudToast(nextVipState ? "🌟 VIP-Status aktiviert" : "⚪ VIP-Status entzogen");
          await loadAdminPanelView();
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Speichern des VIP-Status: " + (err?.message || "unbekannt"));
        } finally {
          adminVipToggleInFlight = false;
        }
      }

      let adminMediaCrudInFlight = false;

      async function submitAdminMediaCrud() {
        if (adminMediaCrudInFlight) return;
        const typeCode = document.getElementById("crudTypeSel")?.value || "m";
        const tmdbId = document.getElementById("crudTmdbIdInp")?.value.trim() || "";
        const title = document.getElementById("crudTitleInp")?.value.trim() || "";
        const year = document.getElementById("crudYearInp")?.value.trim() || "";
        const fileId = document.getElementById("crudFileIdInp")?.value.trim() || "";
        const quality = document.getElementById("crudQualityInp")?.value.trim() || "1080p";
        const fileSize = document.getElementById("crudFileSizeInp")?.value.trim() || "";
        const tags = document.getElementById("crudTagsInp")?.value.trim() || "";
        if (!tmdbId && !title) {
          showHudToast("⚠️ Bitte mindestens eine TMDB-ID oder einen Titel angeben.");
          return;
        }
        adminMediaCrudInFlight = true;
        setBusyState(true, "💾 Speichere Eintrag in D1...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/media", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "upsert", typeCode, tmdbId, title, year, fileId, quality, fileSize, tags })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte."));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Fehler beim Speichern"));
            return;
          }
          clearClientMediaCaches();
          showHudToast("✅ Eintrag in D1 gespeichert");
          state.adminMediaType = typeCode;
          await loadAdminPanelView();
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Speichern: " + (err?.message || "unbekannt"));
        } finally {
          adminMediaCrudInFlight = false;
          setBusyState(false);
        }
      }

      async function deleteAdminMediaCrud(typeCode, tmdbId) {
        if (adminMediaCrudInFlight) return;
        adminMediaCrudInFlight = true;
        try {
          const ok = await showCustomConfirm("Diesen Titel (#" + tmdbId + ") wirklich aus D1 löschen?", "🗑️ Löschen");
          if (!ok) return;
          const r = await apiFetchJson(API_BASE + "/admin/media", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "delete", typeCode, tmdbId })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte."));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Löschen aus D1 fehlgeschlagen."));
            return;
          }
          clearClientMediaCaches();
          showHudToast("🗑️ Eintrag #" + tmdbId + " gelöscht");
          await loadAdminPanelView();
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Löschen: " + (err?.message || "unbekannt"));
        } finally {
          adminMediaCrudInFlight = false;
        }
      }
      // =========================================================================
      // SCHRITT 3: KANAL- & GRUPPEN-INBOX + BROWSER-TURBO-OFFLOAD (500+ DROPS)
      // =========================================================================
      if (!window._adminChannelInboxData) {
        window._adminChannelInboxData = {
          loaded: false,
          loading: false,
          error: null,
          authErrorStatus: 0,
          chats: [],
          totals: { pending: 0, processing: 0, done: 0, review: 0, ignored: 0, reactionPending: 0 }
        };
      }
      if (!window._channelInboxTurboState) {
        window._channelInboxTurboState = {
          running: false,
          paused: false,
          stopRequested: false,
          chatId: "",
          chatTitle: "",
          initialPending: 0,
          remainingPending: 0,
          processedVideos: 0,
          added: 0,
          upgraded: 0,
          duplicates: 0,
          review: 0,
          subtitlesLinked: 0,
          reactionsSent: 0,
          reactionsDeferred: 0,
          batchSize: 6,
          statusText: "",
          lastError: "",
          authErrorStatus: 0,
          backoffMs: 0,
          seriesTmdbHints: {}
        };
      }

      function buildAdminChannelInboxTabHtmlClient() {
        const d = window._adminChannelInboxData || {};
        const t = d.totals || { pending: 0, processing: 0, done: 0, review: 0, ignored: 0, reactionPending: 0 };
        const chats = Array.isArray(d.chats) ? d.chats : [];
        const tb = window._channelInboxTurboState || {};

        const pct = tb.initialPending > 0
          ? Math.min(100, Math.max(0, Math.round(((tb.initialPending - tb.remainingPending) / tb.initialPending) * 100)))
          : (tb.processedVideos > 0 && tb.remainingPending === 0 ? 100 : 0);

        const turboBoxHtml = (tb.running || tb.paused || tb.statusText || tb.lastError) ? (
          '<div id="adminChannelInboxTurboBox" class="panel-box" style="margin-bottom:12px;border-color:' +
            (tb.authErrorStatus ? 'rgba(239,68,68,0.65);background:rgba(127,29,29,0.22)' : (tb.running ? 'rgba(56,189,248,0.55);background:rgba(14,165,233,0.08)' : 'rgba(16,185,129,0.45)')) + '">' +
            '<div class="section-title" style="margin-bottom:6px">' +
              '<span>🚀 Browser-Turbo-Offload: ' + esc(tb.chatTitle || tb.chatId || "Kanal") + '</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (tb.running && !tb.paused ? '<button type="button" class="btn amber" onclick="pauseAdminChannelInboxBrowserTurboClient()">⏸️ Pause</button>' : '') +
                (tb.paused ? '<button type="button" class="btn green" onclick="resumeAdminChannelInboxBrowserTurboClient()">▶️ Fortsetzen</button>' : '') +
                ((tb.running || tb.paused) ? '<button type="button" class="btn danger" onclick="stopAdminChannelInboxBrowserTurboClient()">⏹️ Stopp</button>' : '') +
              '</div>' +
            '</div>' +
            '<div style="height:8px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden;margin-bottom:8px">' +
              '<div style="height:100%;width:' + pct + '%;background:linear-gradient(90deg,#0ea5e9,#10b981);transition:width 0.25s ease"></div>' +
            '</div>' +
            '<div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:6px">' + esc(tb.statusText || "Bereit") + '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--muted)">' +
              '<span>⏳ Offen: <b>' + Number(tb.remainingPending || 0) + '</b></span>' +
              '<span>👍 Neu: <b style="color:#34d399">' + Number(tb.added || 0) + '</b></span>' +
              '<span>🔥 Upgrade: <b style="color:#fbbf24">' + Number(tb.upgraded || 0) + '</b></span>' +
              '<span>👌 Duplikat: <b>' + Number(tb.duplicates || 0) + '</b></span>' +
              '<span>✍ UT: <b style="color:#38bdf8">' + Number(tb.subtitlesLinked || 0) + '</b></span>' +
              '<span>👀 Review: <b style="color:#f87171">' + Number(tb.review || 0) + '</b></span>' +
              '<span>📦 Batch: <b>' + Number(tb.batchSize || 6) + '</b></span>' +
            '</div>' +
            (tb.lastError ? (
              '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);font-size:11.5px;color:#ef4444;font-weight:700">' +
                '⛔ ' + esc(tb.lastError) +
              '</div>'
            ) : '') +
          '</div>'
        ) : '';

        return '<div id="adminChannelInboxSection">' +
          '<div class="panel-box" style="border-color:rgba(14,165,233,0.4);margin-bottom:12px">' +
            '<div class="section-title" style="margin-bottom:8px">' +
              '<span>📥 Kanal- & Gruppen-Inbox (Nachträgliches Smart-Grouping & 500+ Browser-Turbo)</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn blue" onclick="refreshAdminChannelInboxClient(true)">🔄 Aktualisieren</button>' +
                (Number(t.pending || 0) > 0 ? '<button type="button" class="btn green" onclick="flushAdminChannelInboxServerClient(\\'\\')">⚡ Server-Batch (6er)</button>' : '') +
                '<button type="button" class="btn" onclick="openAdminTabDirectClient(\\'diaglog\\')">👀 Review-Logs öffnen</button>' +
              '</div>' +
            '</div>' +
            '<div style="font-size:12px;color:var(--muted);line-height:1.5;margin-bottom:10px">' +
              'Freigeschaltete Gruppen & Kanäle (<code>/ingest_on</code>) puffern neue Posts lautlos in D1. Der Cloudflare Cron verarbeitet sie alle 2 Min. automatisch mit stillen Emoji-Reaktionen (<code>👍</code> <code>🔥</code> <code>👌</code> <code>✍</code> <code>👀</code>). Bei <b>500–2.000+ Drops</b> gruppiert der <b>Browser-Turbo</b> direkt in deinem Browser ohne Worker-CPU-Limit.' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px">' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:11px;color:var(--muted)">⏳ Wartend</div><div style="font-size:20px;font-weight:900;color:#fbbf24">' + Number(t.pending || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:11px;color:var(--muted)">✅ Verarbeitet</div><div style="font-size:20px;font-weight:900;color:#34d399">' + Number(t.done || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:11px;color:var(--muted)">👀 Review</div><div style="font-size:20px;font-weight:900;color:#f87171">' + Number(t.review || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:11px;color:var(--muted)">⏱️ 429-Reaktionen</div><div style="font-size:20px;font-weight:900;color:#38bdf8">' + Number(t.reactionPending || 0) + '</div></div>' +
            '</div>' +
          '</div>' +
          turboBoxHtml +
          (d.error ? (
            '<div class="panel-box" style="border-color:rgba(239,68,68,0.55);background:rgba(239,68,68,0.12);margin-bottom:12px;color:#ef4444;font-weight:700;font-size:12.5px">' +
              '⛔ ' + esc(d.error) +
            '</div>'
          ) : '') +
          '<div class="panel-box">' +
            '<div class="section-title" style="margin-bottom:8px"><span>📡 Freigeschaltete & bekannte Kanäle / Gruppen (' + chats.length + ')</span></div>' +
            (d.loading && !d.loaded ? (
              '<div class="admin-sub-box" style="padding:14px;text-align:center;color:var(--muted)">⏳ Lade Kanal-Inbox aus D1...</div>'
            ) : chats.length === 0 ? (
              '<div class="admin-sub-box" style="padding:14px;text-align:center;color:var(--muted);font-size:12px">' +
                'Noch kein Kanal oder keine Gruppe für Auto-Ingest freigeschaltet.<br>' +
                'Sende in einer Gruppe oder einem Kanal (als Admin) einmalig <code>/ingest_on</code>.' +
              '</div>'
            ) : (
              chats.map(ch => {
                const isThisTurbo = Boolean(tb.running && String(tb.chatId) === String(ch.chatId));
                const icon = ch.type === "channel" ? "📢" : "👥";
                const archOn = Boolean(ch.archiveMirrorEnabled);
                return '<div class="ep-row" style="' + (ch.enabled ? 'border-color:rgba(16,185,129,0.38);' : 'opacity:0.75;') + '">' +
                  '<div style="flex:1;min-width:210px">' +
                    '<div style="font-size:13px;font-weight:800;color:var(--text)">' +
                      '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;margin-right:6px;background:' + (ch.enabled ? 'rgba(16,185,129,0.2);color:#10b981' : 'rgba(148,163,184,0.2);color:var(--muted)') + '">' +
                        (ch.enabled ? '🟢 Aktiv' : '⚪ Pausiert') +
                      '</span>' +
                      (archOn ? '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;margin-right:6px;background:rgba(139,92,246,0.18);color:#8b5cf6">🗂️ Live-Archiv</span>' : '') +
                      icon + ' ' + esc(ch.title || ch.chatId) +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--muted);margin-top:3px">' +
                      'ID: <code>' + esc(ch.chatId) + '</code>' +
                      ' • ⏳ Wartend: <b style="color:#fbbf24">' + Number(ch.pending || 0) + '</b>' +
                      ' • ✅ Fertig: <b style="color:#34d399">' + Number(ch.done || 0) + '</b>' +
                      ' • 👀 Review: <b style="color:#f87171">' + Number(ch.review || 0) + '</b>' +
                      (Number(ch.reactionPending || 0) > 0 ? (' • ⏱️ 429-Queue: <b>' + Number(ch.reactionPending) + '</b>') : '') +
                    '</div>' +
                  '</div>' +
                  '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                    (Number(ch.pending || 0) > 0 ? (
                      '<button type="button" class="btn ' + (isThisTurbo ? 'amber' : 'green') + '" ' + (tb.running && !isThisTurbo ? 'disabled' : '') + ' onclick="startAdminChannelInboxBrowserTurboClient(\\'' + escJs(ch.chatId) + '\\',\\'' + escJs(ch.title || ch.chatId) + '\\')">' +
                        (isThisTurbo ? '⏳ Läuft...' : '🚀 Browser-Turbo (' + Number(ch.pending) + ')') +
                      '</button>' +
                      '<button type="button" class="btn blue" ' + (tb.running ? 'disabled' : '') + ' onclick="flushAdminChannelInboxServerClient(\\'' + escJs(ch.chatId) + '\\')">⚡ 6er Server</button>'
                    ) : '') +
                    '<button type="button" class="btn ' + (archOn ? 'blue' : '') + '" title="Neue Live-Posts automatisch ins Sortierte Themen-Archiv spiegeln (/archiv_live)" onclick="toggleAdminChannelInboxArchiveMirrorClient(\\'' + escJs(ch.chatId) + '\\',' + (!archOn) + ',\\'' + escJs(ch.title || ch.chatId) + '\\',\\'' + escJs(ch.type || 'channel') + '\\')">' +
                      (archOn ? '🗂️ Live-Archiv: AN' : '🗂️ Live-Archiv: AUS') +
                    '</button>' +
                    '<button type="button" class="btn ' + (ch.enabled ? '' : 'green') + '" onclick="toggleAdminChannelInboxChatClient(\\'' + escJs(ch.chatId) + '\\',' + (!ch.enabled) + ',\\'' + escJs(ch.title || ch.chatId) + '\\',\\'' + escJs(ch.type || 'channel') + '\\')">' +
                      (ch.enabled ? '⏸️ Pausieren' : '▶️ Aktivieren') +
                    '</button>' +
                  '</div>' +
                '</div>';
              }).join("")
            )) +
          '</div>' +
        '</div>';
      }

      function renderAdminChannelInboxDomInPlace() {
        const el = document.getElementById("adminChannelInboxSection");
        if (el) {
          const activeNow = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && el.contains(currentSpatialEl))
            ? currentSpatialEl
            : (document.activeElement && el.contains(document.activeElement) ? document.activeElement : null);
          const prevId = activeNow && activeNow.id ? activeNow.id : "";
          const prevOnclick = activeNow && activeNow.getAttribute ? (activeNow.getAttribute("onclick") || "") : "";
          const prevBtns = activeNow ? Array.from(el.querySelectorAll("button, input, select")) : [];
          const prevIdx = activeNow ? prevBtns.indexOf(activeNow) : -1;
          tpReplaceOuterSafeTemplateClient(el, buildAdminChannelInboxTabHtmlClient());
          if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
            invalidateSpatialVisibleFocusablesCache();
          }
          const allowInboxAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
          if (activeNow && allowInboxAutoFocus) {
            const freshEl = document.getElementById("adminChannelInboxSection");
            if (freshEl) {
              const freshBtns = Array.from(freshEl.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled)"));
              const restored = (prevId && document.getElementById(prevId)) ||
                (prevOnclick && freshBtns.find(b => b.getAttribute("onclick") === prevOnclick)) ||
                (prevIdx >= 0 && freshBtns[Math.min(prevIdx, freshBtns.length - 1)]) ||
                freshBtns[0] ||
                null;
              if (restored && typeof jumpSpatialFocus === "function") {
                jumpSpatialFocus(restored, false);
              }
            }
          } else if (!allowInboxAutoFocus && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
        }
      }

      async function refreshAdminChannelInboxClient(forceNetwork = false) {
        const d = window._adminChannelInboxData;
        if (d.loading && !forceNetwork) return;
        d.loading = true;
        d.error = null;
        d.authErrorStatus = 0;
        renderAdminChannelInboxDomInPlace();
        try {
          const r = await apiFetchJson(API_BASE + "/admin/ingest-inbox", { bypassCache: true });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.authErrorStatus = Number(r._httpStatus || 403);
            d.error = "HTTP " + d.authErrorStatus + " – " + (r.error || "Admin-Berechtigung fehlt oder Sitzung abgelaufen.");
            return;
          }
          if (!r || !r.ok) {
            d.error = r?.error || "Kanal-Inbox konnte nicht geladen werden (HTTP " + Number(r?._httpStatus || 503) + ").";
            return;
          }
          d.loaded = true;
          d.hasArchiveForum = Boolean(r.hasArchiveForum);
          d.archiveForumLabel = String(r.archiveForumLabel || "");
          d.chats = Array.isArray(r.chats) ? r.chats : [];
          d.totals = r.totals || { pending: 0, processing: 0, done: 0, review: 0, ignored: 0, reactionPending: 0 };
        } catch (err) {
          d.error = "Netzwerkfehler beim Laden der Kanal-Inbox: " + (err?.message || "unbekannt");
        } finally {
          d.loading = false;
          renderAdminChannelInboxDomInPlace();
        }
      }

      let adminInboxActionInFlight = false;

      async function toggleAdminChannelInboxChatClient(targetChatId, nextEnabled, chatTitle, chatType) {
        if (adminInboxActionInFlight) return;
        adminInboxActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/ingest-inbox/toggle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId: targetChatId, enabled: Boolean(nextEnabled), title: chatTitle, type: chatType })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Abgebrochen (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Status konnte nicht geändert werden."));
            return;
          }
          showHudToast(nextEnabled ? "🟢 Auto-Ingest aktiviert" : "⚪ Auto-Ingest pausiert");
          await refreshAdminChannelInboxClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Umschalten des Auto-Ingest: " + (err?.message || "unbekannt"));
        } finally {
          adminInboxActionInFlight = false;
        }
      }

      async function toggleAdminChannelInboxArchiveMirrorClient(targetChatId, nextArchEnabled, chatTitle, chatType) {
        if (adminInboxActionInFlight) return;
        adminInboxActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/ingest-inbox/toggle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chatId: targetChatId, archiveMirrorEnabled: Boolean(nextArchEnabled), title: chatTitle, type: chatType })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Abgebrochen (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Live-Archiv-Status konnte nicht geändert werden."));
            return;
          }
          showHudToast(nextArchEnabled ? "🗂️ Live-Archiv für diese Quelle aktiviert" : "⚪ Live-Archiv für diese Quelle pausiert");
          await refreshAdminChannelInboxClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Umschalten des Live-Archivs: " + (err?.message || "unbekannt"));
        } finally {
          adminInboxActionInFlight = false;
        }
      }

      async function flushAdminChannelInboxServerClient(targetChatId) {
        if (adminInboxActionInFlight) return;
        adminInboxActionInFlight = true;
        setBusyState(true, "⚡ Verarbeite nächsten 6er Server-Batch...");
        try {
          const r = await apiFetchJson(API_BASE + "/admin/ingest-inbox/flush", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "server", chatId: targetChatId || null, maxResolve: 6 })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Abgebrochen (HTTP " + Number(r._httpStatus || 403) + "): " + (r.error || "Keine Admin-Rechte"));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ Server-Flush fehlgeschlagen: " + (r?.error || ("HTTP " + Number(r?._httpStatus || 503))));
            return;
          }
          const res = r.result || {};
          showHudToast("✅ Verarbeitet: " + Number(res.processedVideos || 0) + " (👍" + Number(res.added || 0) + " 🔥" + Number(res.upgraded || 0) + " 👀" + Number(res.review || 0) + ")");
          await refreshAdminChannelInboxClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Server-Flush: " + (err?.message || "unbekannt"));
        } finally {
          adminInboxActionInFlight = false;
          setBusyState(false);
        }
      }

      // Zentraler Browser-Parser-Adapter für die Kanal-Inbox (nutzt 1:1 detectAndParseClientBackupJson;
      // übernimmt morgen dein Parsing-Update automatisch mit!).
      async function extractSmartGroupedInboxWindowInBrowserClient(chatObj, rows, carryover) {
        const anchorMsgs = Array.isArray(carryover?.anchorMessages)
          ? carryover.anchorMessages.filter(m => m && typeof m === "object").slice(-2)
          : [];
        const syntheticMessages = [...anchorMsgs, ...rows.map(r => r.payload).filter(Boolean)];
        const parsed = await detectAndParseClientBackupJson(
          {
            id: chatObj?.chatId || "inbox",
            name: chatObj?.title || "Kanal-Inbox",
            type: chatObj?.type || "channel",
            messages: syntheticMessages
          },
          "channel_inbox.json",
          0
        );

        const rowByMsgId = new Map(rows.map(r => [Number(r.messageId), r]));
        const subsByReplyMsgId = new Map();
        const allSubRows = [];
        const contextRowIds = [];
        const videoRows = [];

        for (const r of rows) {
          if (r.msgKind === "video") {
            videoRows.push(r);
          } else if (r.msgKind === "subtitle") {
            allSubRows.push(r);
            if (r.replyToMessageId) {
              const arr = subsByReplyMsgId.get(Number(r.replyToMessageId)) || [];
              arr.push(r);
              subsByReplyMsgId.set(Number(r.replyToMessageId), arr);
            }
          } else {
            contextRowIds.push(r.id);
          }
        }

        const parsedEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
        const entryByMsgId = new Map();
        for (const e of parsedEntries) {
          const mid = Number(e?.msg_id || e?.message_id || 0);
          if (mid > 0 && rowByMsgId.has(mid)) {
            entryByMsgId.set(mid, e);
          }
        }

        const boundSubRowIds = new Set();
        const groupedEntries = [];

        // Chronologisch über ALLE Video-Zeilen im Fenster laufen (garantiert 0 vergessene Zeilen!)
        for (const vr of videoRows) {
          const matched = entryByMsgId.get(Number(vr.messageId)) || null;
          const replySubs = subsByReplyMsgId.get(Number(vr.messageId)) || [];
          const subRowIds = [];
          for (const sr of replySubs) {
            subRowIds.push(sr.id);
            boundSubRowIds.add(sr.id);
          }
          // Falls kein explizites Reply: direkt nachfolgende Untertitel-Datei (+1..+2) koppeln
          for (const sr of allSubRows) {
            if (boundSubRowIds.has(sr.id) || sr.replyToMessageId) continue;
            if (sr.messageId > vr.messageId && (sr.messageId - vr.messageId) <= 2) {
              subRowIds.push(sr.id);
              boundSubRowIds.add(sr.id);
            }
          }

          groupedEntries.push({
            ...(matched || {}),
            inboxRowId: vr.id,
            msg_id: vr.messageId,
            cleanTitle: matched?.cleanTitle || vr.payload?.file_name || "",
            raw_file_name: vr.payload?.file_name || matched?.raw_file_name || "",
            raw_text: vr.payload?.text || matched?.raw_text || "",
            subtitleRowIds: subRowIds
          });
        }

        const standaloneSubtitleRowIds = allSubRows
          .filter(sr => !boundSubRowIds.has(sr.id))
          .map(sr => sr.id);

        // Letzte 2 Kontext-Header für Kontext-Überhang ins nächste Fenster sichern
        const contextMsgs = rows.filter(r => r.msgKind === "context" && r.payload).map(r => r.payload);
        const nextAnchorMessages = contextMsgs.length > 0 ? contextMsgs.slice(-2) : anchorMsgs;

        return {
          groupedEntries,
          contextRowIds,
          standaloneSubtitleRowIds,
          nextContextSnapshot: {
            anchorMessages: nextAnchorMessages,
            lastSeriesNormTitle: carryover?.lastSeriesNormTitle || null,
            lastSeriesTmdbId: carryover?.lastSeriesTmdbId || null
          }
        };
      }

      function pauseAdminChannelInboxBrowserTurboClient() {
        const tb = window._channelInboxTurboState;
        tb.paused = true;
        tb.statusText = "⏸️ Pausiert. Klicke auf Fortsetzen, um nahtlos weiterzumachen.";
        renderAdminChannelInboxDomInPlace();
      }

      function resumeAdminChannelInboxBrowserTurboClient() {
        const tb = window._channelInboxTurboState;
        if (!tb.paused) return;
        tb.paused = false;
        tb.statusText = "▶️ Setze Browser-Turbo fort...";
        renderAdminChannelInboxDomInPlace();
        if (!tb.running && tb.chatId) {
          startAdminChannelInboxBrowserTurboClient(tb.chatId, tb.chatTitle, true);
        }
      }

      function stopAdminChannelInboxBrowserTurboClient() {
        const tb = window._channelInboxTurboState;
        tb.stopRequested = true;
        tb.paused = false;
        tb.running = false;
        tb.statusText = "⏹️ Browser-Turbo vom Admin gestoppt.";
        renderAdminChannelInboxDomInPlace();
      }

      async function callInboxTurboWithBackoffClient(url, opts) {
        const tb = window._channelInboxTurboState;
        const maxAttempts = 5;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (tb.stopRequested) return { ok: false, _stopped: true };
          let r = null;
          try {
            r = await apiFetchJson(url, opts);
          } catch (netErr) {
            r = {
              ok: false,
              _httpStatus: Number(netErr?.httpStatus || 0),
              retryAfterMs: Number(netErr?.retryAfterMs || 0),
              error: netErr?.message || "Netzwerkfehler"
            };
          }
          const status = Number(r?._httpStatus || (r?.ok ? 200 : 0));

          // HARTER ABBRUCH BEI HTTP 401 / 403 – niemals endlos weiterfeuern!
          if (status === 401 || status === 403 || r?._authError) {
            tb.running = false;
            tb.paused = false;
            tb.stopRequested = true;
            tb.authErrorStatus = status || 403;
            tb.lastError = "Harter Abbruch bei HTTP " + tb.authErrorStatus + ": " + (r?.error || "Sitzung abgelaufen oder keine Admin-Rechte. Bitte neu einloggen.");
            tb.statusText = "⛔ Gestoppt wegen Authentifizierungsfehler (HTTP " + tb.authErrorStatus + ").";
            renderAdminChannelInboxDomInPlace();
            showHudToast("⛔ " + tb.lastError);
            return { ok: false, _hardAuthAbort: true, _httpStatus: tb.authErrorStatus };
          }

          if (r && r.ok) {
            tb.backoffMs = 0;
            return r;
          }

          const isRetryable = status === 503 || status === 429 || status === 502 || status === 504 || (status >= 520 && status <= 524) || status === 0 || Boolean(r?.skippedDueToCooldown);
          if (!isRetryable || attempt >= maxAttempts) {
            return r || { ok: false, _httpStatus: status, error: "Unbekannter Fehler" };
          }

          // Bei 503/429 Batch-Größe automatisch verkleinern & Exponential Backoff mit Jitter warten
          if (tb.batchSize > 3) tb.batchSize = Math.max(3, tb.batchSize - 2);
          const retryAfterSec = Number(r?.retryAfterSec || r?.retry_after || 0);
          const retryAfterMs = Number(r?.retryAfterMs || 0);
          const expDelay = Math.min(24000, Math.round(1500 * Math.pow(2, attempt - 1)));
          const jitterMs = Math.floor(Math.random() * 450);
          const waitMs = Math.max(expDelay, retryAfterMs, retryAfterSec > 0 ? (retryAfterSec * 1000) : 0) + jitterMs;
          tb.backoffMs = waitMs;
          tb.statusText = "⏳ Worker/Rate-Limit (HTTP " + (status || 503) + ") – Exponential Backoff " + (waitMs / 1000).toFixed(1) + "s (Versuch " + attempt + "/" + maxAttempts + ", Batch " + tb.batchSize + ")...";
          renderAdminChannelInboxDomInPlace();
          await new Promise(resolve => setTimeout(resolve, waitMs));
        }
        return { ok: false, error: "Maximale Wiederholungen erreicht." };
      }

      async function startAdminChannelInboxBrowserTurboClient(targetChatId, targetChatTitle, isResume = false) {
        const tb = window._channelInboxTurboState;
        if (tb.running) return;
        if (!isResume) {
          const chatInfo = (window._adminChannelInboxData?.chats || []).find(c => String(c.chatId) === String(targetChatId));
          tb.chatId = String(targetChatId);
          tb.chatTitle = String(targetChatTitle || chatInfo?.title || targetChatId);
          tb.initialPending = Number(chatInfo?.pending || 0);
          tb.remainingPending = tb.initialPending;
          tb.processedVideos = 0;
          tb.added = 0;
          tb.upgraded = 0;
          tb.duplicates = 0;
          tb.review = 0;
          tb.subtitlesLinked = 0;
          tb.reactionsSent = 0;
          tb.reactionsDeferred = 0;
          tb.batchSize = 6;
          tb.seriesTmdbHints = loadBrowserSeriesTmdbHintsCacheClient();
        }
        tb.running = true;
        tb.paused = false;
        tb.stopRequested = false;
        tb.lastError = "";
        tb.authErrorStatus = 0;
        tb.statusText = "📥 Lade rohes Inbox-Fenster (bis 200 Posts) in den Browser...";
        renderAdminChannelInboxDomInPlace();

        try {
          let safetyWindows = 0;
          while (tb.running && !tb.stopRequested && safetyWindows < 80) {
            while (tb.paused && !tb.stopRequested) {
              await new Promise(resolve => setTimeout(resolve, 400));
            }
            if (tb.stopRequested) break;
            safetyWindows++;

            const winRes = await callInboxTurboWithBackoffClient(
              API_BASE + "/admin/ingest-inbox/messages?chatId=" + encodeURIComponent(tb.chatId) + "&limit=200",
              { bypassCache: true }
            );
            if (!winRes || !winRes.ok) {
              if (!winRes?._hardAuthAbort && !winRes?._stopped) {
                tb.lastError = winRes?.error || "Konnte Inbox-Fenster nicht laden.";
                tb.statusText = "⚠️ Pausiert nach Fehler beim Fenster-Abruf.";
              }
              break;
            }

            const rows = Array.isArray(winRes.rows) ? winRes.rows : [];
            tb.remainingPending = Number(winRes.totalPending || rows.length);
            if (tb.initialPending < tb.remainingPending) tb.initialPending = tb.remainingPending;

            if (rows.length === 0) {
              tb.remainingPending = 0;
              tb.statusText = "✅ Alle wartenden Posts für " + tb.chatTitle + " vollständig verarbeitet!";
              break;
            }

            tb.statusText = "🧠 Gruppiere " + rows.length + " Posts lokal im Browser (0ms Worker-CPU)...";
            renderAdminChannelInboxDomInPlace();

            const grouped = await extractSmartGroupedInboxWindowInBrowserClient(winRes.chat, rows, winRes.carryover);
            const entries = grouped.groupedEntries || [];

            if (entries.length === 0) {
              // Nur Kontext-/Untertitel-Zeilen im Fenster -> in einem einzigen Call abschließen
              const ctxRes = await callInboxTurboWithBackoffClient(API_BASE + "/admin/ingest-inbox/flush", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  mode: "browser_batch",
                  chatId: tb.chatId,
                  entries: [],
                  contextRowIds: grouped.contextRowIds,
                  standaloneSubtitleRowIds: grouped.standaloneSubtitleRowIds,
                  nextContextSnapshot: grouped.nextContextSnapshot,
                  seriesTmdbHints: tb.seriesTmdbHints
                })
              });
              if (!ctxRes || !ctxRes.ok) {
                if (!ctxRes?._hardAuthAbort && !ctxRes?._stopped) {
                  tb.lastError = ctxRes?.error || "Fehler beim Abschließen des Kontext-Fensters.";
                }
                break;
              }
              tb.remainingPending = Number(ctxRes.remainingPending || 0);
              if (tb.remainingPending === 0) {
                tb.statusText = "✅ Alle wartenden Posts für " + tb.chatTitle + " verarbeitet!";
                break;
              }
              continue;
            }

            // Gruppierte Videos in schonenden Mikro-Batches (6 -> bei 503/Subrequest-Limit automatisch 3) an den Worker senden
            let cursor = 0;
            let zeroProgressStops = 0;
            while (cursor < entries.length && !tb.stopRequested) {
              while (tb.paused && !tb.stopRequested) {
                await new Promise(resolve => setTimeout(resolve, 400));
              }
              if (tb.stopRequested) break;

              const chunkSize = Math.max(2, Math.min(6, Number(tb.batchSize || 6)));
              const slice = entries.slice(cursor, cursor + chunkSize);
              const isLastSliceInWindow = (cursor + slice.length) >= entries.length;

              tb.statusText = "⚡ Speichere Browser-Batch (" + (cursor + 1) + "–" + (cursor + slice.length) + " von " + entries.length + " im Fenster | noch " + tb.remainingPending + " offen)...";
              renderAdminChannelInboxDomInPlace();

              const batchRes = await callInboxTurboWithBackoffClient(API_BASE + "/admin/ingest-inbox/flush", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  mode: "browser_batch",
                  chatId: tb.chatId,
                  entries: slice,
                  contextRowIds: isLastSliceInWindow ? grouped.contextRowIds : [],
                  standaloneSubtitleRowIds: isLastSliceInWindow ? grouped.standaloneSubtitleRowIds : [],
                  nextContextSnapshot: isLastSliceInWindow ? grouped.nextContextSnapshot : null,
                  seriesTmdbHints: tb.seriesTmdbHints
                })
              });

              if (!batchRes || !batchRes.ok) {
                if (!batchRes?._hardAuthAbort && !batchRes?._stopped) {
                  tb.lastError = batchRes?.error || "Batch-Verarbeitung fehlgeschlagen (HTTP " + Number(batchRes?._httpStatus || 503) + ").";
                  tb.statusText = "⚠️ Browser-Turbo nach wiederholtem Fehler gestoppt.";
                }
                tb.stopRequested = true;
                break;
              }

              const s = batchRes.summary || {};
              const handledInSlice = Number(s.processedVideos || 0) + Number(s.skippedAlreadyDone || 0);
              tb.processedVideos += Number(s.processedVideos || 0);
              tb.added += Number(s.added || 0);
              tb.upgraded += Number(s.upgraded || 0);
              tb.duplicates += Number(s.duplicates || 0);
              tb.review += Number(s.review || 0);
              tb.subtitlesLinked += Number(s.subtitlesLinked || 0);
              tb.reactionsSent += Number(s.reactionsSent || 0);
              tb.reactionsDeferred += Number(s.reactionsDeferred || 0);
              tb.remainingPending = Number(batchRes.remainingPending ?? tb.remainingPending);
              if (batchRes.seriesTmdbHints && typeof batchRes.seriesTmdbHints === "object") {
                saveBrowserSeriesTmdbHintsCacheClient(batchRes.seriesTmdbHints);
                const mergedHints = { ...tb.seriesTmdbHints, ...batchRes.seriesTmdbHints };
                const hintEntries = Object.entries(mergedHints);
                tb.seriesTmdbHints = hintEntries.length > 100
                  ? Object.fromEntries(hintEntries.slice(-100))
                  : mergedHints;
              }
              if (s.stoppedByBudget) {
                if (handledInSlice <= 0) {
                  zeroProgressStops++;
                  if (tb.batchSize > 2) tb.batchSize = Math.max(2, tb.batchSize - 2);
                  if (zeroProgressStops >= 2) {
                    zeroProgressStops = 0;
                    tb.lastError = "Subrequest-Limit erreicht bevor ein Eintrag verarbeitet werden konnte – bitte kurz warten und Fortsetzen klicken.";
                    tb.paused = true;
                    tb.statusText = "⏸️ Pausiert wegen Worker-Subrequest-Limit.";
                    renderAdminChannelInboxDomInPlace();
                    continue;
                  }
                  await new Promise(resolve => setTimeout(resolve, 1500));
                } else {
                  zeroProgressStops = 0;
                  const step = Math.min(slice.length, handledInSlice);
                  cursor += step;
                  if (tb.batchSize > 3) tb.batchSize = Math.max(3, Math.min(tb.batchSize - 1, step));
                }
              } else {
                zeroProgressStops = 0;
                cursor += slice.length;
              }
              renderAdminChannelInboxDomInPlace();

              // Kurze Atempause (250ms) für Cloudflare D1 & Telegram-API
              if (!tb.stopRequested && cursor < entries.length) {
                await new Promise(resolve => setTimeout(resolve, 250));
              }
            }

            if (tb.remainingPending === 0 && !tb.stopRequested) {
              tb.statusText = "✅ Fertig! " + tb.processedVideos + " Videos verarbeitet (👍" + tb.added + " 🔥" + tb.upgraded + " 👌" + tb.duplicates + " ✍" + tb.subtitlesLinked + " 👀" + tb.review + ").";
              break;
            }
          }
        } finally {
          tb.running = false;
          renderAdminChannelInboxDomInPlace();
          if (!tb.authErrorStatus) {
            await refreshAdminChannelInboxClient(true);
          }
        }
      }

      // =========================================================================
      // ADMIN-PANEL TAB: VERLAUFS-SCAN & SORTIERTES THEMEN-ARCHIV (SCHRITT 5)
      // =========================================================================
      if (!window._adminHistoryData) {
        window._adminHistoryData = {
          loading: false,
          loaded: false,
          savingConfig: false,
          validatingPool: false,
          validatingSource: false,
          creatingJob: false,
          error: "",
          authErrorStatus: 0,
          probeChannels: [],
          archiveForum: null,
          archiveDefaults: { topicMode: "type_genre", timing: "live", pinSeriesCard: false, maxSeriesTopics: 250, notifyAdminDm: true, autoUpdateAzIndex: true },
          jobs: [],
          inboxByChat: {},
          archiveStats: { pending: 0, held: 0, posted: 0, failed: 0, total: 0, topicCount: 0 },
          archiveTopics: [],
          archiveRecent: [],
          runningHygiene: false,
          lastHygieneSummary: "",
          validationResult: null,
          sourceValidationResult: null,
          setupExpanded: null,
          pendingDeleteJobId: 0,
          cfgHydrated: false,
          cfgProbes: [
            { channelId: "", label: "Index-Kanal 1", enabled: true },
            { channelId: "", label: "Index-Kanal 2", enabled: true },
            { channelId: "", label: "Index-Kanal 3", enabled: true }
          ],
          cfgArchive: {
            channelId: "",
            label: "Themen-Archiv",
            enabled: true,
            topicMode: "type_genre",
            timing: "live",
            pinSeriesCard: false,
            maxSeriesTopics: 250,
            notifyAdminDm: true,
            autoUpdateAzIndex: true
          },
          form: {
            sourceInput: "",
            sourceTitle: "",
            startMsgId: "1",
            endMsgId: "",
            direction: "desc",
            enableReactions: false,
            cronEnabled: true,
            enableArchiveMirror: false,
            archiveTopicMode: "type_genre",
            archiveTiming: "live",
            archivePinSeriesCard: false,
            archiveMaxSeriesTopics: 250,
            detectedLinkMsgId: 0
          }
        };
      }

      if (!window._historyTurboState) {
        window._historyTurboState = {
          running: false,
          paused: false,
          stopRequested: false,
          jobId: 0,
          sourceChatId: "",
          sourceTitle: "",
          phase: "",
          statusText: "",
          lastError: "",
          authErrorStatus: 0,
          countdownSec: 0,
          batchSize: 6,
          runArchiveStep: true,
          autoDrainArchiveAfterScan: true,
          wakeLockActive: false,
          bgThrottled: false,
          stepsRun: 0,
          probesFired: 0,
          mediaFound: 0,
          skippedExisting: 0,
          videosImported: 0,
          added: 0,
          upgraded: 0,
          duplicates: 0,
          review: 0,
          archivedPosted: 0,
          newTopicsCreated: 0,
          seriesTmdbHints: {}
        };
      }

      if (!window._archiveTurboState) {
        window._archiveTurboState = {
          running: false,
          paused: false,
          stopRequested: false,
          phase: "",
          statusText: "",
          lastError: "",
          authErrorStatus: 0,
          countdownSec: 0,
          startedAt: 0,
          initialPending: 0,
          stepsRun: 0,
          postedCount: 0,
          newTopicsCreated: 0,
          recreatedTopics: 0,
          failedCount: 0,
          ratePerMin: 0,
          etaText: "",
          wakeLockActive: false,
          bgThrottled: false
        };
      }

      if (!window._turboVisListenerBound && typeof document !== "undefined") {
        window._turboVisListenerBound = true;
        document.addEventListener("visibilitychange", function() {
          const htb = window._historyTurboState;
          const atb = window._archiveTurboState;
          const anyRunning = Boolean(htb?.running || atb?.running);
          if (!anyRunning) return;
          const hidden = Boolean(document.hidden);
          if (htb?.running) htb.bgThrottled = hidden;
          if (atb?.running) atb.bgThrottled = hidden;
          if (!hidden) {
            acquireTurboWakeLockClient();
          }
          renderAdminHistoryScanDomInPlace();
        });
      }

      async function acquireTurboWakeLockClient() {
        try {
          if (typeof navigator === "undefined" || !navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return false;
          if (window._turboWakeLockSentinel && !window._turboWakeLockSentinel.released) return true;
          const sentinel = await navigator.wakeLock.request("screen");
          window._turboWakeLockSentinel = sentinel;
          if (window._historyTurboState?.running) window._historyTurboState.wakeLockActive = true;
          if (window._archiveTurboState?.running) window._archiveTurboState.wakeLockActive = true;
          sentinel.addEventListener("release", function() {
            window._turboWakeLockSentinel = null;
            if (window._historyTurboState) window._historyTurboState.wakeLockActive = false;
            if (window._archiveTurboState) window._archiveTurboState.wakeLockActive = false;
            if (window._historyTurboState?.running || window._archiveTurboState?.running) {
              renderAdminHistoryScanDomInPlace();
            }
          });
          return true;
        } catch (_e) {
          return false;
        }
      }

      async function releaseTurboWakeLockClient() {
        try {
          if (window._historyTurboState?.running || window._archiveTurboState?.running) return;
          if (window._turboWakeLockSentinel) {
            const s = window._turboWakeLockSentinel;
            window._turboWakeLockSentinel = null;
            await s.release().catch(() => {});
          }
        } catch (_e) {}
        if (window._historyTurboState) window._historyTurboState.wakeLockActive = false;
        if (window._archiveTurboState) window._archiveTurboState.wakeLockActive = false;
      }

      function loadBrowserSeriesTmdbHintsCacheClient() {
        try {
          if (typeof localStorage === "undefined") return {};
          const raw = localStorage.getItem("tma_series_tmdb_hints_v1");
          if (!raw) return {};
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object") return {};
          const now = Date.now();
          const ttlMs = 24 * 60 * 60 * 1000;
          const valid = [];
          for (const [k, v] of Object.entries(parsed)) {
            const tid = Number(v && typeof v === "object" ? v.id : v);
            const ts = Number(v && typeof v === "object" ? v.ts : now);
            if (k && tid > 0 && (now - ts) < ttlMs) {
              valid.push([k, tid, ts]);
            }
          }
          valid.sort((a, b) => b[2] - a[2]);
          const out = {};
          for (const [k, tid] of valid.slice(0, 100)) {
            out[k] = tid;
          }
          return out;
        } catch (_e) {
          return {};
        }
      }

      function saveBrowserSeriesTmdbHintsCacheClient(newHints) {
        try {
          if (typeof localStorage === "undefined" || !newHints || typeof newHints !== "object") return;
          const now = Date.now();
          const ttlMs = 24 * 60 * 60 * 1000;
          let store = {};
          try {
            const raw = localStorage.getItem("tma_series_tmdb_hints_v1");
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === "object") store = parsed;
            }
          } catch (_e) {}
          for (const [k, v] of Object.entries(newHints)) {
            const tid = Number(v && typeof v === "object" ? v.id : v);
            if (k && tid > 0) {
              store[String(k)] = { id: tid, ts: now };
            }
          }
          const pruned = Object.entries(store)
            .filter(([, v]) => v && Number(v.id) > 0 && (now - Number(v.ts || 0)) < ttlMs)
            .sort((a, b) => Number(b[1].ts || 0) - Number(a[1].ts || 0))
            .slice(0, 400);
          localStorage.setItem("tma_series_tmdb_hints_v1", JSON.stringify(Object.fromEntries(pruned)));
        } catch (_e) {}
      }

      function formatArchiveEtaClient(pendingCount, ratePerMin) {
        const rem = Math.max(0, Number(pendingCount || 0));
        const rate = Number(ratePerMin || 0);
        if (rem <= 0) return "Fertig";
        const effectiveRate = rate > 0.5 ? rate : 12.5;
        const mins = Math.ceil(rem / effectiveRate);
        if (mins <= 1) return "< 1 Min.";
        if (mins < 60) return "~" + mins + " Min.";
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return "~" + h + " Std." + (m > 0 ? (" " + m + " Min.") : "");
      }

      function formatHistoryStatusBadgeClient(status) {
        const s = String(status || "");
        if (s === "running") return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(16,185,129,0.2);color:#10b981;font-weight:700">🟢 Läuft</span>';
        if (s === "queued") return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(14,165,233,0.2);color:#0ea5e9;font-weight:700">🕒 Warteschlange</span>';
        if (s === "flood_wait") return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(245,158,11,0.22);color:#d97706;font-weight:700">⏳ 429-Pause</span>';
        if (s === "paused") return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(148,163,184,0.22);color:var(--text);font-weight:700">⏸️ Pausiert</span>';
        if (s === "completed") return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(16,185,129,0.24);color:#10b981;font-weight:700">✅ Fertig</span>';
        return '<span style="font-size:10.5px;padding:2px 7px;border-radius:6px;background:rgba(239,68,68,0.2);color:#ef4444;font-weight:700">⛔ Fehler</span>';
      }

      function computeHistoryJobProgressPctClient(job) {
        if (!job) return 0;
        if (job.status === "completed") return 100;
        const startId = Math.max(1, Number(job.startMsgId || 1));
        const endId = Math.max(startId, Number(job.endMsgId || startId));
        const totalSpan = Math.max(1, (endId - startId) + 1);
        const cur = Number(job.currentCursorId || startId);
        if (job.direction === "desc") {
          const floor = Math.max(startId, Number(job.chunkFloorId || startId));
          const ceil = Math.min(endId, floor + 49);
          const doneAboveBlock = Math.max(0, endId - ceil);
          const doneInBlock = Math.max(0, Math.min(ceil - floor + 1, cur - floor));
          return Math.max(0, Math.min(99, Math.round(((doneAboveBlock + doneInBlock) / totalSpan) * 100)));
        }
        const doneAsc = Math.max(0, cur - startId);
        return Math.max(0, Math.min(99, Math.round((doneAsc / totalSpan) * 100)));
      }

      function syncHistoryFormFromDomClient() {
        const d = window._adminHistoryData;
        if (!d) return;
        for (let i = 0; i < 3; i++) {
          const idEl = document.getElementById("histProbeId_" + i);
          const lblEl = document.getElementById("histProbeLbl_" + i);
          const enEl = document.getElementById("histProbeEn_" + i);
          if (idEl) d.cfgProbes[i].channelId = idEl.value.trim();
          if (lblEl) d.cfgProbes[i].label = lblEl.value.trim();
          if (enEl) d.cfgProbes[i].enabled = Boolean(enEl.checked);
        }
        const archIdEl = document.getElementById("histArchiveId");
        const archLblEl = document.getElementById("histArchiveLbl");
        const archEnEl = document.getElementById("histArchiveEn");
        const archModeEl = document.getElementById("histArchiveDefaultMode");
        const archTimeEl = document.getElementById("histArchiveDefaultTiming");
        const archPinEl = document.getElementById("histArchiveDefaultPin");
        const archMaxEl = document.getElementById("histArchiveDefaultMax");
        const archNotifyEl = document.getElementById("histArchiveNotifyDm");
        const archDirEl = document.getElementById("histArchiveAutoDir");
        if (archIdEl) d.cfgArchive.channelId = archIdEl.value.trim();
        if (archLblEl) d.cfgArchive.label = archLblEl.value.trim();
        if (archEnEl) d.cfgArchive.enabled = Boolean(archEnEl.checked);
        if (archModeEl) d.cfgArchive.topicMode = archModeEl.value;
        if (archTimeEl) d.cfgArchive.timing = archTimeEl.value;
        if (archPinEl) d.cfgArchive.pinSeriesCard = Boolean(archPinEl.checked);
        if (archMaxEl) d.cfgArchive.maxSeriesTopics = Math.max(10, Math.min(500, parseInt(archMaxEl.value, 10) || 250));
        if (archNotifyEl) d.cfgArchive.notifyAdminDm = Boolean(archNotifyEl.checked);
        if (archDirEl) d.cfgArchive.autoUpdateAzIndex = Boolean(archDirEl.checked);

        const srcEl = document.getElementById("histJobSourceInput");
        const startEl = document.getElementById("histJobStartId");
        const endEl = document.getElementById("histJobEndId");
        const dirEl = document.getElementById("histJobDirection");
        const reactEl = document.getElementById("histJobReactions");
        const cronEl = document.getElementById("histJobCron");
        const mirEl = document.getElementById("histJobArchiveMirror");
        const jModeEl = document.getElementById("histJobArchiveMode");
        const jTimeEl = document.getElementById("histJobArchiveTiming");
        const jPinEl = document.getElementById("histJobArchivePin");
        if (srcEl) d.form.sourceInput = srcEl.value;
        if (startEl) d.form.startMsgId = startEl.value;
        if (endEl) d.form.endMsgId = endEl.value;
        if (dirEl) d.form.direction = dirEl.value === "asc" ? "asc" : "desc";
        if (reactEl) d.form.enableReactions = Boolean(reactEl.checked);
        if (cronEl) d.form.cronEnabled = Boolean(cronEl.checked);
        if (mirEl) d.form.enableArchiveMirror = Boolean(mirEl.checked);
        if (jModeEl) d.form.archiveTopicMode = jModeEl.value;
        if (jTimeEl) d.form.archiveTiming = jTimeEl.value;
        if (jPinEl) d.form.archivePinSeriesCard = Boolean(jPinEl.checked);
      }

      function onHistorySourceInputChangedClient(rawVal) {
        const d = window._adminHistoryData;
        d.form.sourceInput = String(rawVal || "");
        const s = d.form.sourceInput.trim();
        let foundMsgId = 0;
        const mPrivate = s.match(/t\\.me\\/c\\/\\d+(?:\\/\\d+)?\\/(\\d+)/i);
        const mPublic = !mPrivate ? s.match(/t\\.me\\/[a-zA-Z][a-zA-Z0-9_]{3,}(?:\\/\\d+)?\\/(\\d+)/i) : null;
        if (mPrivate) foundMsgId = parseInt(mPrivate[1], 10) || 0;
        else if (mPublic) foundMsgId = parseInt(mPublic[1], 10) || 0;
        d.form.detectedLinkMsgId = foundMsgId;
        const endEl = document.getElementById("histJobEndId");
        if (foundMsgId > 0 && endEl && !endEl.value.trim()) {
          endEl.value = String(foundMsgId);
          d.form.endMsgId = String(foundMsgId);
        }
        const hintEl = document.getElementById("histSourceLinkHint");
        if (hintEl) {
          hintEl.textContent = foundMsgId > 0
            ? ("✅ Nachrichten-ID #" + foundMsgId + " automatisch aus Telegram-Link erkannt.")
            : "";
        }
      }

      function applyHistoryRangePresetClient(spanCount) {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        const endVal = parseInt(d.form.endMsgId, 10) || d.form.detectedLinkMsgId || 0;
        if (spanCount === 0) {
          d.form.startMsgId = "1";
          if (endVal > 0) d.form.endMsgId = String(endVal);
        } else if (endVal > 0) {
          d.form.endMsgId = String(endVal);
          d.form.startMsgId = String(Math.max(1, endVal - spanCount + 1));
        } else {
          showHudToast("ℹ️ Bitte zuerst eine Bis-ID eintragen oder einen Telegram-Nachrichtenlink oben einfügen.");
          return;
        }
        const sEl = document.getElementById("histJobStartId");
        const eEl = document.getElementById("histJobEndId");
        if (sEl) sEl.value = d.form.startMsgId;
        if (eEl) eEl.value = d.form.endMsgId;
      }

      function toggleHistorySetupExpandedClient() {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        const currentlyOpen = d.setupExpanded !== null ? Boolean(d.setupExpanded) : (d.probeChannels.length === 0);
        d.setupExpanded = !currentlyOpen;
        renderAdminHistoryScanDomInPlace();
      }

      function buildAdminHistoryScanTabHtmlClient() {
        const d = window._adminHistoryData || {};
        const tb = window._historyTurboState || {};
        const probes = Array.isArray(d.probeChannels) ? d.probeChannels : [];
        const enabledProbes = probes.filter(p => p.enabled);
        const archiveForum = d.archiveForum || null;
        const jobs = Array.isArray(d.jobs) ? d.jobs : [];
        const inboxByChat = d.inboxByChat || {};
        const aStats = d.archiveStats || { pending: 0, held: 0, posted: 0, failed: 0, total: 0, topicCount: 0 };
        const aTopics = Array.isArray(d.archiveTopics) ? d.archiveTopics : [];
        const aRecent = Array.isArray(d.archiveRecent) ? d.archiveRecent : [];
        const pendingDeletesTotal = probes.reduce((acc, p) => acc + (Array.isArray(p.pendingDeleteIds) ? p.pendingDeleteIds.length : 0), 0);
        const setupOpen = d.setupExpanded !== null ? Boolean(d.setupExpanded) : (enabledProbes.length === 0);

        const activeJobForTurbo = jobs.find(j => Number(j.id) === Number(tb.jobId)) || null;
        const turboPct = activeJobForTurbo ? computeHistoryJobProgressPctClient(activeJobForTurbo) : (tb.phase === "done" ? 100 : 0);

        const atb = window._archiveTurboState || {};
        const turboBoxHtml = (tb.running || tb.paused || tb.statusText || tb.lastError) ? (
          '<div id="adminHistoryTurboBox" class="panel-box" style="margin-bottom:12px;border-color:' +
            (tb.authErrorStatus ? 'rgba(239,68,68,0.65);background:rgba(127,29,29,0.22)' : (tb.running ? 'rgba(56,189,248,0.55);background:rgba(14,165,233,0.08)' : 'rgba(16,185,129,0.45)')) + '">' +
            '<div class="section-title" style="margin-bottom:6px">' +
              '<span>🚀 Verlaufs-Browser-Turbo (Stufe A + B Browser-Offload' + (tb.runArchiveStep ? ' + C Archiv' : '') + '): ' + esc(tb.sourceTitle || tb.sourceChatId || ("Job #" + tb.jobId)) + '</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (tb.running && !tb.paused ? '<button type="button" class="btn amber" onclick="pauseHistoryBrowserTurboClient()">⏸️ Pause</button>' : '') +
                (tb.paused ? '<button type="button" class="btn green" onclick="resumeHistoryBrowserTurboClient()">▶️ Fortsetzen</button>' : '') +
                ((tb.running || tb.paused) ? '<button type="button" class="btn danger" onclick="stopHistoryBrowserTurboClient()">⏹️ Stopp</button>' : '') +
              '</div>' +
            '</div>' +
            '<div style="height:8px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden;margin-bottom:8px">' +
              '<div style="height:100%;width:' + turboPct + '%;background:linear-gradient(90deg,#0ea5e9,#10b981);transition:width 0.25s ease"></div>' +
            '</div>' +
            '<div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:6px">' +
              esc(tb.statusText || "Bereit") +
              (tb.countdownSec > 0 ? (' <span style="color:#fbbf24">(' + Number(tb.countdownSec) + 's)</span>') : '') +
            '</div>' +
            '<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--muted)">' +
              '<span>🔍 Schritte: <b>' + Number(tb.stepsRun || 0) + '</b></span>' +
              '<span>🎞 Gefunden: <b style="color:#38bdf8">' + Number(tb.mediaFound || 0) + '</b></span>' +
              '<span>⏭️ Vorab-Skip: <b>' + Number(tb.skippedExisting || 0) + '</b></span>' +
              '<span>🧠 Importiert: <b style="color:#34d399">' + Number(tb.videosImported || 0) + '</b> (👍' + Number(tb.added || 0) + ' 🔥' + Number(tb.upgraded || 0) + ' 👌' + Number(tb.duplicates || 0) + ' 👀' + Number(tb.review || 0) + ')</span>' +
              (tb.archivedPosted > 0 ? ('<span>🗂️ Archiviert: <b style="color:#a78bfa">' + Number(tb.archivedPosted) + '</b></span>') : '') +
              '<span>📦 Batch: <b>' + Number(tb.batchSize || 6) + '</b></span>' +
              (tb.wakeLockActive ? '<span style="color:#10b981">🔋 Display wach</span>' : '') +
              (tb.bgThrottled ? '<span style="color:#f59e0b">🌙 Tab im Hintergrund</span>' : '') +
            '</div>' +
            (tb.runArchiveStep ? (
              '<label style="display:inline-flex;align-items:center;gap:6px;margin-top:8px;font-size:11px;color:var(--text);cursor:pointer">' +
                '<input type="checkbox" ' + (tb.autoDrainArchiveAfterScan !== false ? 'checked' : '') + ' onchange="window._historyTurboState.autoDrainArchiveAfterScan=Boolean(this.checked)">' +
                '<span>🗂️ Nach Scan-Ende automatisch Archiv-Turbo für offene Archiv-Posts starten</span>' +
              '</label>'
            ) : '') +
            (tb.lastError ? (
              '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);font-size:11.5px;color:#ef4444;font-weight:700">' +
                '⛔ ' + esc(tb.lastError) +
              '</div>'
            ) : '') +
          '</div>'
        ) : '';

        const renderCheckSummary = (resObj) => {
          if (!resObj) return "";
          const badge = resObj.ok
            ? '<span style="color:#34d399;font-weight:700">✅ Bereit</span>'
            : '<span style="color:#f87171;font-weight:700">⛔ Problem</span>';
          const checksHtml = Array.isArray(resObj.checks) && resObj.checks.length > 0
            ? resObj.checks.map(c => '<span style="margin-right:8px;color:' + (c.ok ? '#34d399' : '#f87171') + '">' + (c.ok ? '✓' : '✗') + ' ' + esc(c.label) + '</span>').join("")
            : '';
          const warnsHtml = Array.isArray(resObj.warnings) && resObj.warnings.length > 0
            ? ('<div style="color:#fbbf24;margin-top:3px">⚠️ ' + resObj.warnings.map(w => esc(w)).join(" · ") + '</div>')
            : '';
          const probeInfoHtml = resObj.testProbe
            ? ('<div style="margin-top:4px;color:' + (resObj.testProbe.ok ? '#34d399' : '#fbbf24') + '">' +
                (resObj.testProbe.ok
                  ? ('🧪 1-ID-Probe #' + Number(resObj.testProbe.messageId) + ' erfolgreich gelesen' + (resObj.testProbe.cleanedUp ? ' &amp; sofort im Index-Kanal gelöscht' : ' (Löschung vorgemerkt)') + (resObj.testProbe.hasMedia ? ' · 🎞 Medium erkannt' : (resObj.testProbe.hasText ? ' · 📝 Text erkannt' : '')))
                  : ('🧪 1-ID-Probe #' + Number(resObj.testProbe.messageId) + ': ' + esc(resObj.testProbe.error || 'nicht gefunden'))) +
              '</div>')
            : '';
          return '<div class="admin-surface-card" style="margin-top:6px;padding:7px 9px;border-radius:8px;font-size:11px">' +
            '<div>' + badge + ' <b>' + esc(resObj.title || resObj.canonicalChatId || resObj.chatId || "") + '</b>' + (resObj.error ? (' — <span style="color:#e11d48">' + esc(resObj.error) + '</span>') : '') + '</div>' +
            (checksHtml ? ('<div style="margin-top:3px">' + checksHtml + '</div>') : '') +
            probeInfoHtml +
            warnsHtml +
          '</div>';
        };

        const poolSpeedHint = enabledProbes.length > 0
          ? (enabledProbes.length + ' Index-Kanal' + (enabledProbes.length === 1 ? '' : 'e') + ' aktiv (~' + (enabledProbes.length * 15) + ' IDs/Min)')
          : 'Noch kein Index-Kanal aktiv';

        const setupHtml = '<div class="panel-box" style="margin-bottom:12px;border-color:' + (enabledProbes.length > 0 ? 'rgba(16,185,129,0.38)' : 'rgba(245,158,11,0.55)') + '">' +
          '<div class="section-title" style="margin-bottom:' + (setupOpen ? '10px' : '0') + '">' +
            '<span>⚙️ Einrichtung: 1–3 Private Index-Kanäle & Optionales Themen-Archiv <span style="font-size:11px;font-weight:600;color:var(--muted)">(' + esc(poolSpeedHint) + ')</span></span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              (pendingDeletesTotal > 0 ? '<button type="button" class="btn amber" onclick="flushHistoryProbeDeletesClient()">🧹 ' + pendingDeletesTotal + ' Rest-Probes löschen</button>' : '') +
              '<button type="button" class="btn" onclick="toggleHistorySetupExpandedClient()">' + (setupOpen ? '▲ Einklappen' : '▼ Einrichten / Bearbeiten') + '</button>' +
            '</div>' +
          '</div>' +
          (setupOpen ? (
            '<div style="font-size:11.5px;color:var(--muted);line-height:1.5;margin-bottom:10px">' +
              'Lege 1 bis 3 private Telegram-Kanäle an, mache deinen Bot dort zum Admin (Rechte: <b>Nachrichten senden &amp; löschen</b>) und trage ihre IDs (<code>-100...</code>) oder einen <code>t.me/c/...</code>-Link ein. Weitergeleitete Prüf-Nachrichten werden direkt im selben Schritt per <code>deleteMessages</code> wieder gelöscht.' +
            '</div>' +
            '<div style="display:grid;gap:8px;margin-bottom:12px">' +
              d.cfgProbes.map((p, idx) => {
                const saved = probes.find(sp => String(sp.channelId) === String(p.channelId) && p.channelId);
                const valRes = Array.isArray(d.validationResult?.probeResults)
                  ? (d.validationResult.probeResults.find(pr => p.channelId && (String(pr.canonicalChatId || "") === String(p.channelId) || String(pr.input || "") === String(p.channelId))) || null)
                  : null;
                const badge = saved?.verifiedCaps?.ok
                  ? '<span style="font-size:10.5px;color:#34d399;font-weight:700">✅ Verifiziert</span>'
                  : (saved?.verifiedCaps && saved.verifiedCaps.ok === false ? '<span style="font-size:10.5px;color:#f87171;font-weight:700">⛔ Prüffehler</span>' : '');
                return '<div class="admin-sub-box" style="padding:8px 10px">' +
                  '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
                    '<span style="font-size:11.5px;font-weight:800;min-width:86px;color:#38bdf8">Index #' + (idx + 1) + '</span>' +
                    '<input id="histProbeId_' + idx + '" class="inp" style="flex:1;min-width:170px" placeholder="-100... oder https://t.me/c/..." value="' + esc(p.channelId || "") + '">' +
                    '<input id="histProbeLbl_' + idx + '" class="inp" style="width:140px" placeholder="Name (optional)" value="' + esc(p.label || "") + '">' +
                    '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer"><input id="histProbeEn_' + idx + '" type="checkbox"' + (p.enabled ? ' checked' : '') + '> Aktiv</label>' +
                    badge +
                  '</div>' +
                  (valRes ? renderCheckSummary(valRes) : '') +
                '</div>';
              }).join("") +
            '</div>' +
            '<div class="admin-sub-box" style="padding:10px;border-color:rgba(167,139,250,0.35);margin-bottom:10px">' +
              '<div style="font-size:12px;font-weight:800;color:#8b5cf6;margin-bottom:6px">🗂️ Optionales Sortiertes Themen-Archiv (Private Forum-Supergruppe)</div>' +
              '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">Erstelle eine private Supergruppe mit aktivierten <b>Themen (Topics)</b> und mache den Bot dort zum Admin (inkl. Recht <code>can_manage_topics</code>). Der Bot legt automatisch saubere Themen nach Genre oder je Serie an und postet mit max. 14 Posts/Min.</div>' +
              '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">' +
                '<input id="histArchiveId" class="inp" style="flex:1;min-width:180px" placeholder="Forum-Supergruppe (-100... oder t.me/c/... Link, optional)" value="' + esc(d.cfgArchive.channelId || "") + '">' +
                '<input id="histArchiveLbl" class="inp" style="width:150px" placeholder="Bezeichnung" value="' + esc(d.cfgArchive.label || "") + '">' +
                '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer"><input id="histArchiveEn" type="checkbox"' + (d.cfgArchive.enabled ? ' checked' : '') + '> Aktiv</label>' +
              '</div>' +
              '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
                '<select id="histArchiveDefaultMode" class="inp" style="min-width:190px">' +
                  '<option value="type_genre"' + (d.cfgArchive.topicMode === "type_genre" ? ' selected' : '') + '>Themen: Typ + Genre (Standard)</option>' +
                  '<option value="per_series_plus_genre"' + (d.cfgArchive.topicMode === "per_series_plus_genre" ? ' selected' : '') + '>Themen: Eigener Thread je Serie + Film-Genres</option>' +
                  '<option value="compact_type"' + (d.cfgArchive.topicMode === "compact_type" ? ' selected' : '') + '>Themen: Kompakt (Filme / Serien / Anime)</option>' +
                '</select>' +
                '<select id="histArchiveDefaultTiming" class="inp" style="min-width:180px">' +
                  '<option value="live"' + (d.cfgArchive.timing === "live" ? ' selected' : '') + '>Zeitpunkt: Live während des Scans</option>' +
                  '<option value="after_scan"' + (d.cfgArchive.timing === "after_scan" ? ' selected' : '') + '>Zeitpunkt: Erst nach Scan-Abschluss</option>' +
                '</select>' +
                '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer"><input id="histArchiveDefaultPin" type="checkbox"' + (d.cfgArchive.pinSeriesCard ? ' checked' : '') + '> Serien-Info-Karte anpinnen</label>' +
                '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer"><input id="histArchiveAutoDir" type="checkbox"' + (d.cfgArchive.autoUpdateAzIndex !== false ? ' checked' : '') + '> 📑 📌 Inhaltsverzeichnis automatisch aktualisieren</label>' +
                '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px">Max. Serien-Topics: <input id="histArchiveDefaultMax" class="inp" type="number" min="10" max="500" style="width:72px" value="' + Number(d.cfgArchive.maxSeriesTopics || 250) + '"></label>' +
              '</div>' +
              (d.validationResult?.archiveResult ? renderCheckSummary(d.validationResult.archiveResult) : '') +
            '</div>' +
            '<div class="admin-sub-box" style="padding:8px 10px;border-color:rgba(56,189,248,0.28);margin-bottom:10px">' +
              '<label style="display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--text);cursor:pointer">' +
                '<input id="histArchiveNotifyDm" type="checkbox"' + (d.cfgArchive.notifyAdminDm !== false ? ' checked' : '') + '>' +
                '<span>🔔 <b>Lautlose Admin-Hinweise im Privat-Chat</b> (Meilensteine 25/50/75 % ab 1.000 IDs, Scan-Ende &amp; harte Fehler — nur an Job-Starter / Haupt-Admin)</span>' +
              '</label>' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<button type="button" class="btn green" ' + (d.savingConfig ? 'disabled' : '') + ' onclick="saveHistoryConfigClient()">' + (d.savingConfig ? '⏳ Speichere...' : '💾 Konfiguration speichern') + '</button>' +
              '<button type="button" class="btn blue" ' + (d.validatingPool ? 'disabled' : '') + ' onclick="validateHistoryPoolClient()">' + (d.validatingPool ? '⏳ Prüfe Telegram-Rechte...' : '🩺 Rechte & Kanäle prüfen') + '</button>' +
            '</div>'
          ) : '') +
        '</div>';

        const newJobHtml = '<div class="panel-box" style="margin-bottom:12px;border-color:rgba(14,165,233,0.4)">' +
          '<div class="section-title" style="margin-bottom:8px">' +
            '<span>➕ Neuen Gruppen- oder Kanal-Verlauf einlesen</span>' +
            '<button type="button" class="btn blue" ' + (d.validatingSource ? 'disabled' : '') + ' onclick="validateHistorySourceClient()">' + (d.validatingSource ? '⏳ Teste Quelle...' : '🔎 Quelle & 1-ID-Probe testen') + '</button>' +
          '</div>' +
          '<div style="display:grid;gap:8px">' +
            '<div>' +
              '<input id="histJobSourceInput" class="inp" style="width:100%" placeholder="Quellgruppe/Kanal: Telegram-Nachrichtenlink (https://t.me/c/.../14820), -100... oder @username" value="' + esc(d.form.sourceInput || "") + '" oninput="onHistorySourceInputChangedClient(this.value)">' +
              '<div id="histSourceLinkHint" style="font-size:11px;color:#34d399;margin-top:3px">' +
                (d.form.detectedLinkMsgId > 0 ? ('✅ Nachrichten-ID #' + Number(d.form.detectedLinkMsgId) + ' automatisch aus Telegram-Link erkannt.') : '') +
              '</div>' +
            '</div>' +
            (d.sourceValidationResult ? renderCheckSummary(d.sourceValidationResult) : '') +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
              '<label style="font-size:11.5px;color:var(--muted)">Von-ID: <input id="histJobStartId" class="inp" type="number" min="1" style="width:108px" value="' + esc(d.form.startMsgId || "1") + '"></label>' +
              '<label style="font-size:11.5px;color:var(--muted)">Bis-ID: <input id="histJobEndId" class="inp" type="number" min="1" style="width:108px" placeholder="z.B. 14820" value="' + esc(d.form.endMsgId || "") + '"></label>' +
              '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="applyHistoryRangePresetClient(500)">Letzte 500</button>' +
              '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="applyHistoryRangePresetClient(2000)">Letzte 2.000</button>' +
              '<button type="button" class="btn" style="padding:5px 9px;font-size:11px" onclick="applyHistoryRangePresetClient(0)">Komplett ab #1</button>' +
              '<select id="histJobDirection" class="inp" style="min-width:215px">' +
                '<option value="desc"' + (d.form.direction === "desc" ? ' selected' : '') + '>⬇️ Neueste zuerst (50er-Kontext-Blöcke)</option>' +
                '<option value="asc"' + (d.form.direction === "asc" ? ' selected' : '') + '>⬆️ Älteste zuerst (chronologisch)</option>' +
              '</select>' +
            '</div>' +
            '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:6px 2px">' +
              '<label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer"><input id="histJobCron" type="checkbox"' + (d.form.cronEnabled ? ' checked' : '') + '> ⏱️ Automatisch per 2-Min-Cron fortführen</label>' +
              '<label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer"><input id="histJobReactions" type="checkbox"' + (d.form.enableReactions ? ' checked' : '') + '> 👍 Emoji-Reaktionen in der Quellgruppe setzen</label>' +
              '<label style="display:flex;align-items:center;gap:6px;font-size:11.5px;cursor:pointer;' + (!archiveForum || !archiveForum.enabled ? 'opacity:0.55' : '') + '"><input id="histJobArchiveMirror" type="checkbox"' + (d.form.enableArchiveMirror && archiveForum?.enabled ? ' checked' : '') + (!archiveForum || !archiveForum.enabled ? ' disabled' : '') + ' onchange="syncHistoryFormFromDomClient();renderAdminHistoryScanDomInPlace()"> 🗂️ Ins Sortierte Themen-Archiv spiegeln</label>' +
            '</div>' +
            (d.form.enableArchiveMirror && archiveForum?.enabled ? (
              '<div class="admin-sub-box" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 10px;border-color:rgba(167,139,250,0.35)">' +
                '<span style="font-size:11px;font-weight:700;color:#8b5cf6">Archiv-Optionen für diesen Scan:</span>' +
                '<select id="histJobArchiveMode" class="inp" style="min-width:185px">' +
                  '<option value="type_genre"' + (d.form.archiveTopicMode === "type_genre" ? ' selected' : '') + '>Typ + Genre</option>' +
                  '<option value="per_series_plus_genre"' + (d.form.archiveTopicMode === "per_series_plus_genre" ? ' selected' : '') + '>Thread je Serie + Film-Genres</option>' +
                  '<option value="compact_type"' + (d.form.archiveTopicMode === "compact_type" ? ' selected' : '') + '>Kompakt (Filme/Serien/Anime)</option>' +
                '</select>' +
                '<select id="histJobArchiveTiming" class="inp" style="min-width:170px">' +
                  '<option value="live"' + (d.form.archiveTiming === "live" ? ' selected' : '') + '>Live während des Scans</option>' +
                  '<option value="after_scan"' + (d.form.archiveTiming === "after_scan" ? ' selected' : '') + '>Erst nach Scan-Abschluss</option>' +
                '</select>' +
                '<label style="display:flex;align-items:center;gap:5px;font-size:11.5px;cursor:pointer"><input id="histJobArchivePin" type="checkbox"' + (d.form.archivePinSeriesCard ? ' checked' : '') + '> Serien-Karte anpinnen</label>' +
              '</div>'
            ) : '') +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
              '<button type="button" class="btn green" ' + (d.creatingJob || enabledProbes.length === 0 ? 'disabled' : '') + ' onclick="createHistoryCrawlJobClient()">' + (d.creatingJob ? '⏳ Lege Job an...' : '🚀 Verlaufs-Scan anlegen & starten') + '</button>' +
              (enabledProbes.length === 0 ? '<span style="font-size:11px;color:#fbbf24">⚠️ Bitte oben zuerst mindestens 1 Index-Kanal speichern.</span>' : '') +
            '</div>' +
          '</div>' +
        '</div>';

        const jobsListHtml = '<div class="panel-box" style="margin-bottom:12px">' +
          '<div class="section-title" style="margin-bottom:8px">' +
            '<span>📋 Verlaufs-Scan-Jobs (' + jobs.length + ')</span>' +
            '<button type="button" class="btn blue" onclick="refreshAdminHistoryScanClient(true)">🔄 Aktualisieren</button>' +
          '</div>' +
          (d.loading && !d.loaded ? (
            '<div class="admin-sub-box" style="padding:14px;text-align:center;color:var(--muted)">⏳ Lade Verlaufs-Jobs & Archiv-Status aus D1...</div>'
          ) : jobs.length === 0 ? (
            '<div class="admin-sub-box" style="padding:14px;text-align:center;color:var(--muted);font-size:12px">Noch kein Verlaufs-Scan angelegt. Füge oben einen Telegram-Nachrichtenlink aus deiner Gruppe ein, um loszulegen.</div>'
          ) : (
            jobs.map(job => {
              const pct = computeHistoryJobProgressPctClient(job);
              const inb = inboxByChat[String(job.sourceChatId)] || { pending: 0, staging: 0, done: 0, review: 0 };
              const isThisTurbo = Boolean(tb.running && Number(tb.jobId) === Number(job.id));
              const isPendingDel = Number(d.pendingDeleteJobId) === Number(job.id);
              const canRun = job.status !== "completed";
              return '<div class="ep-row" style="flex-direction:column;align-items:stretch;gap:8px;' + (job.status === "running" ? 'border-color:rgba(16,185,129,0.45);' : '') + '">' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">' +
                  '<div style="flex:1;min-width:220px">' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:800;color:var(--text)">' +
                      formatHistoryStatusBadgeClient(job.status) +
                      '<span>#' + Number(job.id) + ' · ' + esc(job.sourceTitle || job.sourceChatId) + '</span>' +
                    '</div>' +
                    '<div style="font-size:11px;color:var(--muted);margin-top:3px">' +
                      'ID: <code>' + esc(job.sourceChatId) + '</code>' +
                      ' • Bereich: <b>#' + Number(job.startMsgId) + ' – #' + Number(job.endMsgId) + '</b>' +
                      ' • Cursor: <b>#' + Number(job.currentCursorId) + '</b>' +
                      ' • ' + (job.direction === "desc" ? '⬇️ Neueste zuerst' : '⬆️ Älteste zuerst') +
                      (job.enableReactions ? ' • 👍 Reaktionen AN' : ' • 🔇 Still') +
                      (job.enableArchiveMirror ? (' • 🗂️ Archiv (' + (job.archiveTiming === "after_scan" ? 'nach Scan' : 'Live') + ')') : '') +
                    '</div>' +
                  '</div>' +
                  '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
                    (canRun ? (
                      '<button type="button" class="btn ' + (isThisTurbo ? 'amber' : 'green') + '" ' + (tb.running && !isThisTurbo ? 'disabled' : '') + ' onclick="startHistoryBrowserTurboClient(' + Number(job.id) + ')">' +
                        (isThisTurbo ? '⏳ Turbo aktiv' : '🚀 Browser-Turbo') +
                      '</button>'
                    ) : '') +
                    (job.status === "running" || job.status === "flood_wait" || job.status === "queued" ? (
                      '<button type="button" class="btn amber" onclick="runHistoryJobActionClient(' + Number(job.id) + ',\\'pause\\')">⏸️ Pause</button>'
                    ) : (job.status === "paused" || job.status === "error") ? (
                      '<button type="button" class="btn blue" onclick="runHistoryJobActionClient(' + Number(job.id) + ',\\'resume\\')">▶️ Fortsetzen</button>'
                    ) : '') +
                    (canRun ? (
                      '<button type="button" class="btn" onclick="runHistoryJobActionClient(' + Number(job.id) + ',\\'toggle_cron\\')">' + (job.cronEnabled ? '⏱️ Cron AN' : '⏱️ Cron AUS') + '</button>'
                    ) : '') +
                    (isPendingDel ? (
                      '<button type="button" class="btn danger" onclick="runHistoryJobActionClient(' + Number(job.id) + ',\\'delete\\')">⚠️ Wirklich löschen</button>' +
                      '<button type="button" class="btn" onclick="window._adminHistoryData.pendingDeleteJobId=0;renderAdminHistoryScanDomInPlace()">Abbrechen</button>'
                    ) : (
                      '<button type="button" class="btn" onclick="window._adminHistoryData.pendingDeleteJobId=' + Number(job.id) + ';renderAdminHistoryScanDomInPlace()" title="Job entfernen">🗑️</button>'
                    )) +
                  '</div>' +
                '</div>' +
                '<div style="height:6px;border-radius:999px;background:rgba(148,163,184,0.18);overflow:hidden">' +
                  '<div style="height:100%;width:' + pct + '%;background:' + (job.status === "completed" ? '#10b981' : 'linear-gradient(90deg,#0284c7,#34d399)') + ';transition:width 0.25s ease"></div>' +
                '</div>' +
                '<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--muted)">' +
                  '<span>📊 Fortschritt: <b>' + pct + '%</b></span>' +
                  '<span>🎞 Medien: <b style="color:#38bdf8">' + Number(job.mediaFoundCount || 0) + '</b></span>' +
                  '<span>🖼️ Kontext: <b>' + Number(job.contextFoundCount || 0) + '</b></span>' +
                  '<span>⏭️ Vorab-Skip: <b>' + Number(job.skippedExistingCount || 0) + '</b></span>' +
                  '<span>🕳️ Lücken: <b>' + Number(job.missingCount || 0) + '</b></span>' +
                  '<span>📥 Inbox: <b style="color:#fbbf24">' + Number(inb.pending || 0) + '</b> wartend' + (Number(inb.staging || 0) > 0 ? (' / ' + Number(inb.staging) + ' Staging') : '') + ' · <b style="color:#34d399">' + Number(inb.done || 0) + '</b> fertig</span>' +
                '</div>' +
                (job.lastError ? (
                  '<div style="font-size:11px;color:#fca5a5;background:rgba(239,68,68,0.12);padding:5px 8px;border-radius:6px">⚠️ ' + esc(job.lastError) + '</div>'
                ) : '') +
              '</div>';
            }).join("")
          )) +
        '</div>';

        const archiveTurboDenom = Math.max(1, Number(atb.initialPending || 0), Number(atb.postedCount || 0) + Number(aStats.pending || 0));
        const archiveTurboPct = atb.phase === "done"
          ? 100
          : Math.max(0, Math.min(100, Math.round((Number(atb.postedCount || 0) / archiveTurboDenom) * 100)));
        const archiveTurboBoxHtml = (atb.running || atb.paused || atb.statusText || atb.lastError) ? (
          '<div id="adminArchiveTurboBox" class="admin-sub-box" style="margin-bottom:10px;padding:10px;border:1px solid ' +
            (atb.authErrorStatus ? 'rgba(239,68,68,0.65);background:rgba(127,29,29,0.22)' : (atb.running ? 'rgba(167,139,250,0.6);background:rgba(139,92,246,0.1)' : 'rgba(16,185,129,0.45);background:rgba(16,185,129,0.08)')) + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<span style="font-size:12px;font-weight:800;color:#ede9fe">🚀 Archiv-Browser-Turbo (Stufe C · ~12–14 Posts/Min)</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (atb.running && !atb.paused ? '<button type="button" class="btn amber" onclick="pauseArchiveBrowserTurboClient()">⏸️ Pause</button>' : '') +
                (atb.paused ? '<button type="button" class="btn green" onclick="resumeArchiveBrowserTurboClient()">▶️ Weiter</button>' : '') +
                ((atb.running || atb.paused) ? '<button type="button" class="btn danger" onclick="stopArchiveBrowserTurboClient()">⏹️ Stopp</button>' : '<button type="button" class="btn" onclick="dismissArchiveBrowserTurboBoxClient()">✖️</button>') +
              '</div>' +
            '</div>' +
            '<div style="height:7px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden;margin-bottom:7px">' +
              '<div style="height:100%;width:' + archiveTurboPct + '%;background:linear-gradient(90deg,#8b5cf6,#10b981);transition:width 0.25s ease"></div>' +
            '</div>' +
            '<div style="font-size:11.5px;font-weight:700;color:var(--text);margin-bottom:5px">' +
              esc(atb.statusText || "Bereit") +
              (atb.countdownSec > 0 ? (' <span style="color:#f59e0b">(' + Number(atb.countdownSec) + 's)</span>') : '') +
            '</div>' +
            '<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--muted)">' +
              '<span>✅ Gesendet: <b style="color:#10b981">' + Number(atb.postedCount || 0) + '</b></span>' +
              '<span>⏳ Offen: <b style="color:#f59e0b">' + Number(aStats.pending || 0) + '</b></span>' +
              (Number(atb.newTopicsCreated || 0) > 0 ? ('<span>🗂️ Neue Themen: <b style="color:#8b5cf6">' + Number(atb.newTopicsCreated) + '</b></span>') : '') +
              (Number(atb.failedCount || 0) > 0 ? ('<span>⚠️ Fehler: <b style="color:#ef4444">' + Number(atb.failedCount) + '</b></span>') : '') +
              (Number(atb.ratePerMin || 0) > 0 ? ('<span>⚡ Tempo: <b style="color:#0ea5e9">' + Number(atb.ratePerMin).toFixed(1) + ' Posts/Min</b></span>') : '') +
              (atb.etaText && Number(aStats.pending || 0) > 0 ? ('<span>⏱️ Restzeit: <b>' + esc(atb.etaText) + '</b></span>') : '') +
              (atb.wakeLockActive ? '<span style="color:#10b981">🔋 Display wach</span>' : '') +
              (atb.bgThrottled ? '<span style="color:#f59e0b">🌙 Tab im Hintergrund (Timer evtl. gedrosselt)</span>' : '') +
            '</div>' +
            ((atb.running || atb.paused) ? (
              '<div style="margin-top:6px;font-size:10.5px;color:var(--muted)">ℹ️ Du kannst jederzeit stoppen oder das Fenster schließen – der 2-Min-Cron übernimmt automatisch nahtlos den Rest.</div>'
            ) : '') +
            (atb.lastError ? (
              '<div style="margin-top:7px;padding:7px 9px;border-radius:7px;background:rgba(239,68,68,0.16);border:1px solid rgba(248,113,113,0.45);font-size:11.5px;color:#ef4444">' +
                '⛔ ' + esc(atb.lastError) +
              '</div>'
            ) : '') +
          '</div>'
        ) : '';

        const dirTopicObj = aTopics.find(t => t.topicKey === "archive_directory") || null;
        const dirChatNum = archiveForum?.channelId ? String(archiveForum.channelId).replace(/^-100/, "") : "";
        const dirDeepLink = dirTopicObj && dirChatNum && Number(dirTopicObj.messageThreadId || 0) > 0
          ? ("https://t.me/c/" + dirChatNum + "/" + Number(dirTopicObj.messageThreadId))
          : "";
        const archiveSectionHtml = (archiveForum || aStats.total > 0 || aTopics.length > 0) ? (
          '<div class="panel-box" style="border-color:rgba(167,139,250,0.4)">' +
            '<div class="section-title" style="margin-bottom:8px">' +
              '<span>🗂️ Sortiertes Themen-Archiv (Stufe C) ' + (archiveForum ? ('<span style="font-size:11px;color:var(--muted)">(' + esc(archiveForum.label || archiveForum.channelId) + ')</span>') : '') + '</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (aStats.pending > 0 && !atb.running ? '<button type="button" class="btn green" onclick="startArchiveBrowserTurboClient(false)"' + (tb.running ? ' disabled title="Läuft erst nach dem aktiven Verlaufs-Turbo"' : '') + '>🚀 Archiv-Turbo starten</button>' : '') +
                (aStats.pending > 0 ? '<button type="button" class="btn" onclick="runHistoryArchiveActionClient(\\'step\\')"' + (atb.running ? ' disabled' : '') + '>⚡ 4 Posts jetzt</button>' : '') +
                (archiveForum ? '<button type="button" class="btn blue" onclick="runHistoryArchiveActionClient(\\'sync_directory\\')">📑 Inhaltsverzeichnis aktualisieren</button>' : '') +
                (dirDeepLink ? '<a href="' + esc(dirDeepLink) + '" target="_blank" rel="noopener noreferrer" class="btn" style="text-decoration:none">📌 Verzeichnis öffnen</a>' : '') +
                (aStats.held > 0 ? '<button type="button" class="btn blue" onclick="runHistoryArchiveActionClient(\\'release_held\\')">🔓 ' + Number(aStats.held) + ' Zurückgehaltene freigeben</button>' : '') +
                (aStats.failed > 0 ? '<button type="button" class="btn amber" onclick="runHistoryArchiveActionClient(\\'retry_failed\\')">🔁 ' + Number(aStats.failed) + ' Fehler wiederholen</button>' : '') +
              '</div>' +
            '</div>' +
            archiveTurboBoxHtml +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-bottom:10px">' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:10.5px;color:var(--muted)">⏳ Wartend</div><div style="font-size:18px;font-weight:900;color:#fbbf24">' + Number(aStats.pending || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:10.5px;color:var(--muted)">📦 Bis Scan-Ende</div><div style="font-size:18px;font-weight:900;color:#38bdf8">' + Number(aStats.held || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:10.5px;color:var(--muted)">✅ Archiviert</div><div style="font-size:18px;font-weight:900;color:#34d399">' + Number(aStats.posted || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:10.5px;color:var(--muted)">⚠️ Fehler</div><div style="font-size:18px;font-weight:900;color:#f87171">' + Number(aStats.failed || 0) + '</div></div>' +
              '<div class="admin-sub-box" style="text-align:center"><div style="font-size:10.5px;color:var(--muted)">🗂️ Themen</div><div style="font-size:18px;font-weight:900;color:#8b5cf6">' + Number(aStats.topicCount || 0) + '</div></div>' +
            '</div>' +
            (aTopics.length > 0 ? (
              '<div style="margin-bottom:10px">' +
                '<div style="font-size:11.5px;font-weight:700;color:var(--text);margin-bottom:5px">Angelegte Forum-Themen (' + aTopics.length + '):</div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  aTopics.slice(0, 24).map(t => '<span style="font-size:11px;padding:3px 8px;border-radius:6px;background:rgba(139,92,246,0.14);border:1px solid rgba(139,92,246,0.35);color:var(--text)">' + esc(t.topicName || t.topicKey) + ' <span style="opacity:0.65">#' + Number(t.messageThreadId) + '</span></span>').join("") +
                '</div>' +
              '</div>'
            ) : '') +
            (aRecent.length > 0 ? (
              '<div>' +
                '<div style="font-size:11.5px;font-weight:700;color:var(--text);margin-bottom:5px">Letzte Archiv-Aktionen:</div>' +
                '<div style="display:grid;gap:5px">' +
                  aRecent.slice(0, 10).map(it => {
                    const safeLink = /^https:\\/\\/t\\.me\\/c\\/\\d+\\/\\d+(?:\\/\\d+)?$/.test(String(it.telegramLink || "")) ? it.telegramLink : "";
                    const epBadge = it.mediaType === "series" ? (' S' + String(it.seasonNumber ?? 1).padStart(2, "0") + 'E' + String(it.episodeNumber || 1).padStart(2, "0")) : '';
                    return '<div class="admin-sub-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 9px;font-size:11px">' +
                      '<div>' +
                        (it.status === "posted" ? '✅ ' : '⚠️ ') +
                        '<b>' + esc(it.topicName || it.topicKey) + '</b> · ' +
                        (it.mediaType === "series" ? 'Serie' : 'Film') + ' #' + Number(it.tmdbId) + esc(epBadge) +
                        (it.lastError ? (' <span style="color:#fca5a5">— ' + esc(it.lastError) + '</span>') : '') +
                      '</div>' +
                      (safeLink ? ('<a href="' + esc(safeLink) + '" target="_blank" rel="noopener noreferrer" class="btn" style="padding:3px 7px;font-size:10.5px;text-decoration:none">↗️ Öffnen</a>') : '') +
                    '</div>';
                  }).join("") +
                '</div>' +
              '</div>'
            ) : '') +
          '</div>'
        ) : '';

        return '<div id="adminHistoryScanSection">' +
          '<div class="panel-box" style="border-color:rgba(14,165,233,0.4);margin-bottom:12px">' +
            '<div class="section-title" style="margin-bottom:6px">' +
              '<span>📜 Gruppenverlaufs-Crawler & Sortiertes Themen-Archiv</span>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn blue" onclick="refreshAdminHistoryScanClient(true)">🔄 Aktualisieren</button>' +
                '<button type="button" class="btn" ' + (d.runningHygiene ? 'disabled' : '') + ' onclick="runHistoryD1HygieneClient()" title="Erledigte Inbox-Zeilen >30T löschen, Archiv-Texte >30T verlustfrei kompaktieren & abgelaufene Caches bereinigen">' + (d.runningHygiene ? '⏳ Bereinige...' : '🧹 D1-Hygiene (30T)') + '</button>' +
                '<button type="button" class="btn" onclick="state.adminTab=\\'inbox\\';loadAdminPanelView()">📥 Kanal-Inbox</button>' +
              '</div>' +
            '</div>' +
            '<div style="font-size:12px;color:var(--muted);line-height:1.5">' +
              'Liest bestehende Telegram-Gruppen &amp; Kanäle über 1–3 private Index-Kanäle (mit sofortiger Auto-Löschung) inkl. vollem Kontext ein, schleust alle Funde 1:1 durch den zentralen Parser und spiegelt sie auf Wunsch sortiert in ein privates Themen-Archiv. Arbeitet automatisch per 2-Min-Cron oder sofort beschleunigt über deinen Browser.' +
            '</div>' +
            (d.lastHygieneSummary ? (
              '<div style="margin-top:8px;padding:6px 9px;border-radius:7px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.38);font-size:11.5px;color:#10b981;font-weight:700">' +
                esc(d.lastHygieneSummary) +
              '</div>'
            ) : '') +
          '</div>' +
          (d.error ? (
            '<div class="panel-box" style="border-color:rgba(239,68,68,0.55);background:rgba(239,68,68,0.12);margin-bottom:12px;color:#ef4444;font-weight:700;font-size:12px">⛔ ' + esc(d.error) + '</div>'
          ) : '') +
          turboBoxHtml +
          setupHtml +
          newJobHtml +
          jobsListHtml +
          archiveSectionHtml +
        '</div>';
      }

      function renderAdminHistoryScanDomInPlace() {
        const el = document.getElementById("adminHistoryScanSection");
        if (!el) return;
        const prevCand = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && el.contains(currentSpatialEl))
          ? currentSpatialEl
          : ((document.activeElement && el.contains(document.activeElement)) ? document.activeElement : null);
        const prevId = prevCand ? (prevCand.id || "") : "";
        const wasDomFocused = Boolean(prevCand && document.activeElement === prevCand);
        const selStart = (wasDomFocused && typeof prevCand.selectionStart === "number") ? prevCand.selectionStart : null;
        const selEnd = (wasDomFocused && typeof prevCand.selectionEnd === "number") ? prevCand.selectionEnd : null;
        tpReplaceOuterSafeTemplateClient(el, buildAdminHistoryScanTabHtmlClient());
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const allowHistoryAutoFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (prevId) {
          const nextEl = document.getElementById(prevId);
          if (nextEl) {
            if (allowHistoryAutoFocus && typeof jumpSpatialFocus === "function") jumpSpatialFocus(nextEl, false);
            if (wasDomFocused && typeof nextEl.focus === "function") {
              try { nextEl.focus({ preventScroll: true }); } catch (_e) {}
              if (selStart !== null && selEnd !== null && typeof nextEl.setSelectionRange === "function") {
                try { nextEl.setSelectionRange(selStart, selEnd); } catch (_e) {}
              }
            }
          }
        }
        if (!allowHistoryAutoFocus && typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
          currentSpatialEl = null;
        }
      }

      async function refreshAdminHistoryScanClient(forceNetwork = false) {
        const d = window._adminHistoryData;
        if (d.loading && !forceNetwork) return;
        syncHistoryFormFromDomClient();
        d.loading = true;
        d.error = "";
        d.authErrorStatus = 0;
        renderAdminHistoryScanDomInPlace();
        try {
          const [jobsRes, archRes] = await Promise.all([
            apiFetchJson(API_BASE + "/admin/history-jobs", { bypassCache: true }),
            apiFetchJson(API_BASE + "/admin/history-archive", { bypassCache: true })
          ]);
          const authHit = [jobsRes, archRes].find(r => r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError));
          if (authHit) {
            d.authErrorStatus = Number(authHit._httpStatus || 403);
            d.error = "HTTP " + d.authErrorStatus + " – " + (authHit.error || "Admin-Berechtigung fehlt oder Sitzung abgelaufen.");
            return;
          }
          if (!jobsRes || !jobsRes.ok) {
            d.error = jobsRes?.error || "Verlaufs-Daten konnten nicht geladen werden (HTTP " + Number(jobsRes?._httpStatus || 503) + ").";
            return;
          }
          d.loaded = true;
          d.jobs = Array.isArray(jobsRes.jobs) ? jobsRes.jobs : [];
          d.probeChannels = Array.isArray(jobsRes.probeChannels) ? jobsRes.probeChannels : [];
          d.archiveForum = jobsRes.archiveForum || null;
          d.archiveDefaults = jobsRes.archiveDefaults || d.archiveDefaults;
          d.inboxByChat = jobsRes.inboxByChat || {};
          if (archRes && archRes.ok) {
            d.archiveStats = archRes.stats || d.archiveStats;
            d.archiveTopics = Array.isArray(archRes.topics) ? archRes.topics : [];
            d.archiveRecent = Array.isArray(archRes.recentItems) ? archRes.recentItems : [];
          }
          if (!d.cfgHydrated || forceNetwork) {
            for (let i = 0; i < 3; i++) {
              const p = d.probeChannels[i];
              d.cfgProbes[i] = p
                ? { channelId: String(p.channelId || ""), label: String(p.label || ("Index-Kanal " + (i + 1))), enabled: p.enabled !== false }
                : { channelId: "", label: "Index-Kanal " + (i + 1), enabled: true };
            }
            d.cfgArchive = {
              channelId: d.archiveForum ? String(d.archiveForum.channelId || "") : "",
              label: d.archiveForum ? String(d.archiveForum.label || "Themen-Archiv") : "Themen-Archiv",
              enabled: d.archiveForum ? (d.archiveForum.enabled !== false) : true,
              topicMode: d.archiveDefaults?.topicMode || "type_genre",
              timing: d.archiveDefaults?.timing || "live",
              pinSeriesCard: Boolean(d.archiveDefaults?.pinSeriesCard),
              maxSeriesTopics: Number(d.archiveDefaults?.maxSeriesTopics || 250),
              notifyAdminDm: d.archiveDefaults?.notifyAdminDm !== false,
              autoUpdateAzIndex: d.archiveDefaults?.autoUpdateAzIndex !== false
            };
            if (!d.cfgHydrated) {
              d.form.archiveTopicMode = d.cfgArchive.topicMode;
              d.form.archiveTiming = d.cfgArchive.timing;
              d.form.archivePinSeriesCard = d.cfgArchive.pinSeriesCard;
              d.form.archiveMaxSeriesTopics = d.cfgArchive.maxSeriesTopics;
            }
            d.cfgHydrated = true;
          }
        } catch (err) {
          d.error = "Netzwerkfehler beim Laden des Verlaufs-Scans: " + (err?.message || "unbekannt");
        } finally {
          d.loading = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      async function saveHistoryConfigClient() {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        if (d.savingConfig) return;
        d.savingConfig = true;
        d.error = "";
        renderAdminHistoryScanDomInPlace();
        try {
          const probeChannels = d.cfgProbes
            .filter(p => String(p.channelId || "").trim().length > 0)
            .map(p => ({ channelId: p.channelId.trim(), label: p.label.trim(), enabled: Boolean(p.enabled) }));
          const archiveForum = String(d.cfgArchive.channelId || "").trim()
            ? { channelId: d.cfgArchive.channelId.trim(), label: d.cfgArchive.label.trim(), enabled: Boolean(d.cfgArchive.enabled) }
            : null;
          const r = await apiFetchJson(API_BASE + "/admin/history-config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              probeChannels,
              archiveForum,
              archiveDefaults: {
                topicMode: d.cfgArchive.topicMode,
                timing: d.cfgArchive.timing,
                pinSeriesCard: Boolean(d.cfgArchive.pinSeriesCard),
                maxSeriesTopics: Number(d.cfgArchive.maxSeriesTopics || 250),
                notifyAdminDm: d.cfgArchive.notifyAdminDm !== false,
                autoUpdateAzIndex: d.cfgArchive.autoUpdateAzIndex !== false
              }
            })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.error = "⛔ HTTP " + Number(r._httpStatus || 403) + ": " + (r.error || "Keine Admin-Rechte.");
            showHudToast(d.error);
            return;
          }
          if (!r || !r.ok) {
            d.error = r?.error || "Konfiguration konnte nicht gespeichert werden.";
            showHudToast("⚠️ " + d.error);
            return;
          }
          showHudToast("✅ Index-Kanäle & Archiv-Einstellungen gespeichert!");
          d.cfgHydrated = false;
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          d.error = "Netzwerkfehler beim Speichern der Konfiguration: " + (err?.message || "unbekannt");
          showHudToast("⚠️ " + d.error);
        } finally {
          d.savingConfig = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      async function validateHistoryPoolClient() {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        if (d.validatingPool) return;
        d.validatingPool = true;
        d.error = "";
        renderAdminHistoryScanDomInPlace();
        try {
          const r = await apiFetchJson(API_BASE + "/admin/history-validate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ validatePool: true })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.error = "⛔ HTTP " + Number(r._httpStatus || 403) + ": " + (r.error || "Keine Admin-Rechte.");
            showHudToast(d.error);
            return;
          }
          if (!r || !r.ok) {
            d.error = r?.error || "Prüfung fehlgeschlagen.";
            return;
          }
          d.validationResult = r;
          showHudToast(r.readyToCrawl ? "✅ Alle aktiven Index-Kanäle bereit!" : "⚠️ Bitte Prüf-Hinweise bei den Kanälen beachten.");
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          d.error = "Netzwerkfehler bei der Kanal-Prüfung: " + (err?.message || "unbekannt");
          showHudToast("⚠️ " + d.error);
        } finally {
          d.validatingPool = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      async function validateHistorySourceClient() {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        if (d.validatingSource) return;
        const src = String(d.form.sourceInput || "").trim();
        if (!src) {
          showHudToast("ℹ️ Bitte zuerst eine Quellgruppe oder einen Telegram-Link eintragen.");
          return;
        }
        d.validatingSource = true;
        d.error = "";
        renderAdminHistoryScanDomInPlace();
        try {
          const testMsgId = parseInt(d.form.endMsgId, 10) || d.form.detectedLinkMsgId || 0;
          const r = await apiFetchJson(API_BASE + "/admin/history-validate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              validatePool: false,
              sourceInput: src,
              testMessageId: testMsgId,
              runTestProbe: testMsgId > 0
            })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.error = "⛔ HTTP " + Number(r._httpStatus || 403) + ": " + (r.error || "Keine Admin-Rechte.");
            showHudToast(d.error);
            return;
          }
          d.sourceValidationResult = r?.sourceResult || { ok: false, error: r?.error || "Quelle konnte nicht geprüft werden." };
          if (d.sourceValidationResult.ok) {
            showHudToast("✅ Quellgruppe erreichbar" + (testMsgId > 0 ? " & 1-ID-Probe erfolgreich!" : "!"));
          } else {
            showHudToast("⚠️ " + (d.sourceValidationResult.error || "Quelle hat ein Problem."));
          }
        } catch (err) {
          d.error = "Netzwerkfehler bei der Quellen-Prüfung: " + (err?.message || "unbekannt");
          showHudToast("⚠️ " + d.error);
        } finally {
          d.validatingSource = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      async function createHistoryCrawlJobClient() {
        syncHistoryFormFromDomClient();
        const d = window._adminHistoryData;
        if (d.creatingJob) return;
        const src = String(d.form.sourceInput || "").trim();
        const startId = parseInt(d.form.startMsgId, 10) || 1;
        const endId = parseInt(d.form.endMsgId, 10) || d.form.detectedLinkMsgId || 0;
        if (!src) {
          showHudToast("⚠️ Bitte eine Quellgruppe oder einen Telegram-Link angeben.");
          return;
        }
        if (!endId || endId < startId) {
          showHudToast("⚠️ Bitte eine gültige Bis-ID (>= Von-ID) angeben oder einen Nachrichtenlink einfügen.");
          return;
        }
        d.creatingJob = true;
        d.error = "";
        renderAdminHistoryScanDomInPlace();
        try {
          const r = await apiFetchJson(API_BASE + "/admin/history-jobs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceInput: src,
              startMsgId: startId,
              endMsgId: endId,
              direction: d.form.direction,
              enableReactions: Boolean(d.form.enableReactions),
              cronEnabled: Boolean(d.form.cronEnabled),
              enableArchiveMirror: Boolean(d.form.enableArchiveMirror),
              archiveTopicMode: d.form.archiveTopicMode,
              archiveTiming: d.form.archiveTiming,
              archivePinSeriesCard: Boolean(d.form.archivePinSeriesCard),
              archiveMaxSeriesTopics: Number(d.form.archiveMaxSeriesTopics || d.cfgArchive.maxSeriesTopics || 250)
            })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.error = "⛔ HTTP " + Number(r._httpStatus || 403) + ": " + (r.error || "Keine Admin-Rechte.");
            showHudToast(d.error);
            return;
          }
          if (!r || !r.ok) {
            d.error = r?.error || "Job konnte nicht angelegt werden.";
            showHudToast("⚠️ " + d.error);
            return;
          }
          showHudToast("🚀 Verlaufs-Job #" + Number(r.job?.id || 0) + " angelegt!");
          d.sourceValidationResult = null;
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          d.error = "Netzwerkfehler beim Anlegen des Jobs: " + (err?.message || "unbekannt");
          showHudToast("⚠️ " + d.error);
        } finally {
          d.creatingJob = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      let adminHistoryActionInFlight = false;

      async function runHistoryJobActionClient(jobId, action) {
        if (adminHistoryActionInFlight) return;
        adminHistoryActionInFlight = true;
        try {
          const d = window._adminHistoryData;
          if (action === "delete") d.pendingDeleteJobId = 0;
          if (action === "pause" && window._historyTurboState?.running && Number(window._historyTurboState.jobId) === Number(jobId)) {
            stopHistoryBrowserTurboClient();
          }
          const r = await apiFetchJson(API_BASE + "/admin/history-jobs/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId, action })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ HTTP " + Number(r._httpStatus || 403) + ": " + (r.error || "Keine Admin-Rechte."));
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Aktion fehlgeschlagen."));
            return;
          }
          showHudToast("✅ Job #" + jobId + " aktualisiert.");
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler bei Job-Aktion: " + (err?.message || "unbekannt"));
        } finally {
          adminHistoryActionInFlight = false;
        }
      }

      async function flushHistoryProbeDeletesClient() {
        if (adminHistoryActionInFlight) return;
        adminHistoryActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/history-jobs/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "flush_deletes" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ HTTP " + Number(r._httpStatus || 403) + ": Keine Admin-Rechte.");
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Rest-Probes konnten nicht gelöscht werden."));
            return;
          }
          showHudToast("🧹 " + Number(r?.deleted || 0) + " Rest-Probes gelöscht" + (Number(r?.remaining || 0) > 0 ? (" (" + Number(r.remaining) + " offen)") : "!"));
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Löschen der Rest-Probes: " + (err?.message || "unbekannt"));
        } finally {
          adminHistoryActionInFlight = false;
        }
      }

      async function runHistoryArchiveActionClient(action) {
        if (adminHistoryActionInFlight) return;
        adminHistoryActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/admin/history-archive/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ HTTP " + Number(r._httpStatus || 403) + ": Keine Admin-Rechte.");
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "Archiv-Aktion fehlgeschlagen."));
            return;
          }
          if (action === "step") {
            showHudToast(r.waiting
              ? ("⏳ Archiv-Pacing aktiv – bitte " + Math.ceil(Number(r.waitMs || 3000) / 1000) + "s warten.")
              : ("🗂️ " + Number(r.postedCount || 0) + " Medien ins Archiv gesendet (" + Number(r.newTopicsCreated || 0) + " neue Themen)."));
          } else if (action === "release_held") {
            showHudToast("🔓 " + Number(r.released || 0) + " zurückgehaltene Archiv-Einträge freigegeben!");
          } else if (action === "retry_failed") {
            showHudToast("🔁 " + Number(r.retried || 0) + " fehlgeschlagene Archiv-Einträge erneut eingereiht!");
          } else if (action === "sync_directory") {
            showHudToast("📌 Inhaltsverzeichnis aktualisiert (" + Number(r.topicCount || 0) + " Themen · " + Number(r.totalPostedFiles || 0) + " Dateien)!");
          }
          await refreshAdminHistoryScanClient(true);
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler bei Archiv-Aktion: " + (err?.message || "unbekannt"));
        } finally {
          adminHistoryActionInFlight = false;
        }
      }

      async function runHistoryD1HygieneClient() {
        const d = window._adminHistoryData;
        if (d.runningHygiene) return;
        d.runningHygiene = true;
        d.lastHygieneSummary = "";
        renderAdminHistoryScanDomInPlace();
        try {
          const r = await apiFetchJson(API_BASE + "/admin/history-archive/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "run_hygiene" })
          });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            d.error = "⛔ HTTP " + Number(r._httpStatus || 403) + ": Keine Admin-Rechte.";
            showHudToast(d.error);
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "D1-Hygiene fehlgeschlagen."));
            return;
          }
          const summaryMsg = "🧹 D1-Hygiene abgeschlossen: " +
            Number(r.inboxDeleted || 0) + " Inbox-Zeilen (>30T) gelöscht · " +
            Number(r.archiveCompacted || 0) + " Archiv-Texte (>30T) verlustfrei kompaktiert · " +
            Number(r.cacheDeleted || 0) + " abgelaufene Cache-Einträge bereinigt.";
          d.lastHygieneSummary = summaryMsg;
          showHudToast(summaryMsg);
        } catch (err) {
          d.error = "Netzwerkfehler bei der D1-Hygiene: " + (err?.message || "unbekannt");
          showHudToast("⚠️ " + d.error);
        } finally {
          d.runningHygiene = false;
          renderAdminHistoryScanDomInPlace();
        }
      }

      function pauseHistoryBrowserTurboClient() {
        const tb = window._historyTurboState;
        tb.paused = true;
        tb.statusText = "⏸️ Verlaufs-Browser-Turbo pausiert.";
        renderAdminHistoryScanDomInPlace();
      }

      function resumeHistoryBrowserTurboClient() {
        const tb = window._historyTurboState;
        if (!tb.paused) return;
        tb.paused = false;
        tb.statusText = "▶️ Setze Verlaufs-Browser-Turbo fort...";
        renderAdminHistoryScanDomInPlace();
        if (!tb.running && tb.jobId > 0) {
          startHistoryBrowserTurboClient(tb.jobId, true);
        }
      }

      function stopHistoryBrowserTurboClient() {
        const tb = window._historyTurboState;
        tb.stopRequested = true;
        tb.paused = false;
        tb.running = false;
        tb.countdownSec = 0;
        tb.statusText = "⏹️ Verlaufs-Browser-Turbo gestoppt.";
        releaseTurboWakeLockClient();
        renderAdminHistoryScanDomInPlace();
      }

      async function callHistoryTurboApiWithBackoffClient(url, opts) {
        const tb = window._historyTurboState;
        const maxAttempts = 5;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (tb.stopRequested) return { ok: false, _stopped: true };
          let r = null;
          try {
            r = await apiFetchJson(url, opts);
          } catch (netErr) {
            r = {
              ok: false,
              _httpStatus: Number(netErr?.httpStatus || 0),
              retryAfterMs: Number(netErr?.retryAfterMs || 0),
              error: netErr?.message || "Netzwerkfehler"
            };
          }
          const status = Number(r?._httpStatus || (r?.ok ? 200 : 0));

          // HARTER ABBRUCH BEI HTTP 401 / 403 – sofort stoppen, niemals endlos weiterfeuern!
          if (status === 401 || status === 403 || r?._authError) {
            tb.running = false;
            tb.paused = false;
            tb.stopRequested = true;
            tb.countdownSec = 0;
            tb.authErrorStatus = status || 403;
            tb.phase = "error";
            tb.lastError = "Harter Abbruch bei HTTP " + tb.authErrorStatus + ": " + (r?.error || "Sitzung abgelaufen oder keine Admin-Rechte. Bitte neu einloggen.");
            tb.statusText = "⛔ Gestoppt wegen Authentifizierungsfehler (HTTP " + tb.authErrorStatus + ").";
            renderAdminHistoryScanDomInPlace();
            showHudToast("⛔ " + tb.lastError);
            return { ok: false, _hardAuthAbort: true, _httpStatus: tb.authErrorStatus };
          }

          if (r && r.ok) return r;

          const isRetryable = status === 503 || status === 429 || status === 502 || status === 504 || (status >= 520 && status <= 524) || status === 0 || Boolean(r?.skippedDueToCooldown);
          if (!isRetryable || attempt >= maxAttempts) {
            return r || { ok: false, _httpStatus: status, error: "Unbekannter Fehler" };
          }

          if (tb.batchSize > 3) tb.batchSize = Math.max(3, tb.batchSize - 2);
          const retrySec = Number(r?.retryAfterSec || r?.retry_after || 0);
          const retryAfterMs = Number(r?.retryAfterMs || 0);
          const expMs = Math.min(25000, Math.round(1600 * Math.pow(2, attempt - 1)));
          const jitterMs = Math.floor(Math.random() * 450);
          const waitMs = Math.max(expMs, retryAfterMs, retrySec > 0 ? retrySec * 1000 : 0) + jitterMs;
          tb.phase = "wait";
          tb.statusText = "⏳ Worker/Rate-Limit (HTTP " + (status || 503) + ") – Exponential Backoff (Versuch " + attempt + "/" + maxAttempts + ", Batch " + tb.batchSize + ")";
          await waitWithHistoryTurboCountdownClient(waitMs);
        }
        return { ok: false, error: "Maximale Wiederholungen erreicht." };
      }

      async function waitWithHistoryTurboCountdownClient(totalMs) {
        const tb = window._historyTurboState;
        let remain = Math.max(0, Number(totalMs || 0));
        while (remain > 0 && !tb.stopRequested) {
          while (tb.paused && !tb.stopRequested) {
            await new Promise(resolve => setTimeout(resolve, 350));
          }
          if (tb.stopRequested) break;
          tb.countdownSec = Math.ceil(remain / 1000);
          renderAdminHistoryScanDomInPlace();
          const slice = Math.min(1000, remain);
          await new Promise(resolve => setTimeout(resolve, slice));
          remain -= slice;
        }
        tb.countdownSec = 0;
      }

      // Stufe-B Browser-Offload innerhalb des Verlaufs-Turbos (gruppiert Inbox lokal im User-Browser -> 0ms Worker-CPU!)
      async function drainHistoryInboxInBrowserClient(sourceChatId, forceFlush = false) {
        const tb = window._historyTurboState;
        const winRes = await callHistoryTurboApiWithBackoffClient(
          API_BASE + "/admin/ingest-inbox/messages?chatId=" + encodeURIComponent(sourceChatId) + "&limit=120" + (forceFlush ? "&force=1" : ""),
          { bypassCache: true }
        );
        if (!winRes || !winRes.ok) return winRes;
        const rows = Array.isArray(winRes.rows) ? winRes.rows : [];
        if (rows.length === 0) return { ok: true, remainingPending: 0 };

        tb.phase = "ingest";
        tb.statusText = "🧠 Stufe B (Browser-Offload): Gruppiere " + rows.length + " gescannte Posts lokal im Browser...";
        renderAdminHistoryScanDomInPlace();

        const grouped = await extractSmartGroupedInboxWindowInBrowserClient(winRes.chat, rows, winRes.carryover);
        const entries = grouped.groupedEntries || [];
        if (entries.length === 0) {
          return await callHistoryTurboApiWithBackoffClient(API_BASE + "/admin/ingest-inbox/flush", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "browser_batch",
              chatId: sourceChatId,
              entries: [],
              contextRowIds: grouped.contextRowIds,
              standaloneSubtitleRowIds: grouped.standaloneSubtitleRowIds,
              nextContextSnapshot: grouped.nextContextSnapshot,
              seriesTmdbHints: tb.seriesTmdbHints
            })
          });
        }

        let cursor = 0;
        let zeroProgressStops = 0;
        let lastRemaining = Number(winRes.totalPending || entries.length);
        while (cursor < entries.length && !tb.stopRequested) {
          while (tb.paused && !tb.stopRequested) {
            await new Promise(resolve => setTimeout(resolve, 350));
          }
          if (tb.stopRequested) break;
          const chunkSize = Math.max(2, Math.min(6, Number(tb.batchSize || 6)));
          const slice = entries.slice(cursor, cursor + chunkSize);
          const isLast = (cursor + slice.length) >= entries.length;

          tb.statusText = "⚡ Stufe B (Browser-Batch): Speichere " + (cursor + 1) + "–" + (cursor + slice.length) + " von " + entries.length + " erkannten Videos...";
          renderAdminHistoryScanDomInPlace();

          const bRes = await callHistoryTurboApiWithBackoffClient(API_BASE + "/admin/ingest-inbox/flush", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "browser_batch",
              chatId: sourceChatId,
              entries: slice,
              contextRowIds: isLast ? grouped.contextRowIds : [],
              standaloneSubtitleRowIds: isLast ? grouped.standaloneSubtitleRowIds : [],
              nextContextSnapshot: isLast ? grouped.nextContextSnapshot : null,
              seriesTmdbHints: tb.seriesTmdbHints
            })
          });
          if (!bRes || !bRes.ok) return bRes;

          const s = bRes.summary || {};
          const handled = Number(s.processedVideos || 0) + Number(s.skippedAlreadyDone || 0);
          tb.videosImported += Number(s.processedVideos || 0);
          tb.added += Number(s.added || 0);
          tb.upgraded += Number(s.upgraded || 0);
          tb.duplicates += Number(s.duplicates || 0);
          tb.review += Number(s.review || 0);
          lastRemaining = Number(bRes.remainingPending ?? lastRemaining);
          if (bRes.seriesTmdbHints && typeof bRes.seriesTmdbHints === "object") {
            saveBrowserSeriesTmdbHintsCacheClient(bRes.seriesTmdbHints);
            const merged = { ...tb.seriesTmdbHints, ...bRes.seriesTmdbHints };
            const ents = Object.entries(merged);
            tb.seriesTmdbHints = ents.length > 100 ? Object.fromEntries(ents.slice(-100)) : merged;
          }
          if (s.stoppedByBudget && handled > 0) {
            zeroProgressStops = 0;
            cursor += Math.min(slice.length, handled);
            if (tb.batchSize > 3) tb.batchSize = Math.max(3, tb.batchSize - 1);
          } else if (s.stoppedByBudget && handled === 0) {
            zeroProgressStops++;
            if (tb.batchSize > 2) tb.batchSize = 2;
            if (zeroProgressStops >= 2) {
              tb.lastError = "Subrequest-Limit erreicht bevor ein Eintrag verarbeitet werden konnte – bitte kurz warten und Fortsetzen klicken.";
              tb.paused = true;
              tb.statusText = "⏸️ Pausiert wegen Worker-Subrequest-Limit.";
              renderAdminHistoryScanDomInPlace();
              return { ok: false, error: tb.lastError, remainingPending: lastRemaining };
            }
            await waitWithHistoryTurboCountdownClient(2000);
          } else {
            zeroProgressStops = 0;
            cursor += slice.length;
          }
          renderAdminHistoryScanDomInPlace();
          if (!tb.stopRequested && cursor < entries.length) {
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        }
        return { ok: true, remainingPending: lastRemaining };
      }

      function pauseArchiveBrowserTurboClient() {
        const atb = window._archiveTurboState;
        atb.paused = true;
        atb.statusText = "⏸️ Archiv-Browser-Turbo pausiert.";
        renderAdminHistoryScanDomInPlace();
      }

      function resumeArchiveBrowserTurboClient() {
        const atb = window._archiveTurboState;
        if (!atb.paused) return;
        atb.paused = false;
        atb.statusText = "▶️ Setze Archiv-Browser-Turbo fort...";
        renderAdminHistoryScanDomInPlace();
        if (!atb.running) {
          startArchiveBrowserTurboClient(true);
        }
      }

      function stopArchiveBrowserTurboClient() {
        const atb = window._archiveTurboState;
        atb.stopRequested = true;
        atb.paused = false;
        atb.running = false;
        atb.countdownSec = 0;
        atb.statusText = "⏹️ Archiv-Browser-Turbo gestoppt (2-Min-Cron übernimmt den Rest).";
        releaseTurboWakeLockClient();
        renderAdminHistoryScanDomInPlace();
      }

      function dismissArchiveBrowserTurboBoxClient() {
        const atb = window._archiveTurboState;
        if (atb.running || atb.paused) return;
        atb.statusText = "";
        atb.lastError = "";
        atb.authErrorStatus = 0;
        atb.phase = "";
        renderAdminHistoryScanDomInPlace();
      }

      async function waitWithArchiveTurboCountdownClient(totalMs) {
        const atb = window._archiveTurboState;
        let remain = Math.max(0, Number(totalMs || 0));
        while (remain > 0 && !atb.stopRequested) {
          while (atb.paused && !atb.stopRequested) {
            await new Promise(resolve => setTimeout(resolve, 350));
          }
          if (atb.stopRequested) break;
          atb.countdownSec = Math.ceil(remain / 1000);
          renderAdminHistoryScanDomInPlace();
          const slice = Math.min(1000, remain);
          await new Promise(resolve => setTimeout(resolve, slice));
          remain -= slice;
        }
        atb.countdownSec = 0;
      }

      async function callArchiveTurboApiWithBackoffClient(url, opts) {
        const atb = window._archiveTurboState;
        const maxAttempts = 5;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (atb.stopRequested) return { ok: false, _stopped: true };
          let r = null;
          try {
            r = await apiFetchJson(url, opts);
          } catch (netErr) {
            r = {
              ok: false,
              _httpStatus: Number(netErr?.httpStatus || 0),
              retryAfterMs: Number(netErr?.retryAfterMs || 0),
              error: netErr?.message || "Netzwerkfehler"
            };
          }
          const status = Number(r?._httpStatus || (r?.ok ? 200 : 0));

          // HARTER ABBRUCH BEI HTTP 401 / 403 – sofort stoppen, niemals endlos weiterfeuern!
          if (status === 401 || status === 403 || r?._authError) {
            atb.running = false;
            atb.paused = false;
            atb.stopRequested = true;
            atb.countdownSec = 0;
            atb.authErrorStatus = status || 403;
            atb.phase = "error";
            atb.lastError = "Harter Abbruch bei HTTP " + atb.authErrorStatus + ": " + (r?.error || "Sitzung abgelaufen oder keine Admin-Rechte. Bitte neu einloggen.");
            atb.statusText = "⛔ Gestoppt wegen Authentifizierungsfehler (HTTP " + atb.authErrorStatus + ").";
            renderAdminHistoryScanDomInPlace();
            showHudToast("⛔ " + atb.lastError);
            return { ok: false, _hardAuthAbort: true, _httpStatus: atb.authErrorStatus };
          }

          if (r && r.ok) return r;

          const isRetryable = status === 503 || status === 429 || status === 502 || status === 504 || (status >= 520 && status <= 524) || status === 0;
          if (!isRetryable || attempt >= maxAttempts) {
            return r || { ok: false, _httpStatus: status, error: "Unbekannter Fehler" };
          }

          const retrySec = Number(r?.retryAfterSec || r?.retry_after || 0);
          const retryAfterMs = Number(r?.retryAfterMs || 0);
          const expMs = Math.min(25000, Math.round(1600 * Math.pow(2, attempt - 1)));
          const jitterMs = Math.floor(Math.random() * 450);
          const waitMs = Math.max(expMs, retryAfterMs, retrySec > 0 ? retrySec * 1000 : 0) + jitterMs;
          atb.phase = "wait";
          atb.statusText = "⏳ Worker/Rate-Limit (HTTP " + (status || 503) + ") – Exponential Backoff (Versuch " + attempt + "/" + maxAttempts + ")";
          await waitWithArchiveTurboCountdownClient(waitMs);
        }
        return { ok: false, error: "Maximale Wiederholungen erreicht." };
      }

      async function startArchiveBrowserTurboClient(isResume = false) {
        const atb = window._archiveTurboState;
        const d = window._adminHistoryData;
        if (atb.running) return;
        if (window._historyTurboState?.running) {
          showHudToast("ℹ️ Der Verlaufs-Browser-Turbo läuft bereits – der Archiv-Turbo startet danach automatisch.");
          return;
        }
        if (!isResume) {
          atb.startedAt = Date.now();
          atb.initialPending = Number(d.archiveStats?.pending || 0);
          atb.stepsRun = 0;
          atb.postedCount = 0;
          atb.newTopicsCreated = 0;
          atb.recreatedTopics = 0;
          atb.failedCount = 0;
          atb.ratePerMin = 0;
          atb.etaText = formatArchiveEtaClient(atb.initialPending, 0);
        } else if (!atb.startedAt) {
          atb.startedAt = Date.now();
        }
        atb.running = true;
        atb.paused = false;
        atb.stopRequested = false;
        atb.lastError = "";
        atb.authErrorStatus = 0;
        atb.bgThrottled = Boolean(typeof document !== "undefined" && document.hidden);
        atb.phase = "posting";
        atb.statusText = "🗂️ Starte Archiv-Browser-Turbo (max. 4 Posts / Schritt, Telegram-Pacing)...";
        renderAdminHistoryScanDomInPlace();
        await acquireTurboWakeLockClient();

        try {
          let safetyLoops = 0;
          while (atb.running && !atb.stopRequested && safetyLoops < 600) {
            while (atb.paused && !atb.stopRequested) {
              await new Promise(resolve => setTimeout(resolve, 350));
            }
            if (atb.stopRequested) break;
            safetyLoops++;

            atb.phase = "posting";
            atb.statusText = "🗂️ Sende nächsten Archiv-Batch (bis zu 4 Medien inkl. Themen-Check)...";
            renderAdminHistoryScanDomInPlace();

            const stepRes = await callArchiveTurboApiWithBackoffClient(API_BASE + "/admin/history-archive/action", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "step", maxPosts: 4, maxNewTopics: 2 })
            });
            if (!stepRes || stepRes._hardAuthAbort || stepRes._stopped) break;

            if (stepRes.stats) {
              d.archiveStats = stepRes.stats;
            }
            if (!stepRes.ok) {
              atb.phase = "error";
              atb.lastError = stepRes.error || "Archiv-Schritt fehlgeschlagen.";
              atb.statusText = "⛔ Archiv-Browser-Turbo gestoppt.";
              break;
            }

            atb.stepsRun++;
            atb.postedCount += Number(stepRes.postedCount || 0);
            atb.newTopicsCreated += Number(stepRes.newTopicsCreated || 0);
            atb.recreatedTopics += Number(stepRes.recreatedTopics || 0);
            atb.failedCount += Number(stepRes.failedCount || 0);

            const elapsedMin = Math.max(0.01, (Date.now() - Number(atb.startedAt || Date.now())) / 60000);
            if (atb.postedCount > 0 && elapsedMin >= 0.08) {
              atb.ratePerMin = Math.min(25, atb.postedCount / elapsedMin);
            }
            const remainingPending = Number(stepRes.stats?.pending ?? d.archiveStats?.pending ?? 0);
            atb.etaText = formatArchiveEtaClient(remainingPending, atb.ratePerMin);
            renderAdminHistoryScanDomInPlace();

            if (stepRes.idle || (!stepRes.waiting && remainingPending <= 0)) {
              if (atb.postedCount > 0 && d.archiveDefaults?.autoUpdateAzIndex !== false && !atb.stopRequested) {
                atb.statusText = "📑 Aktualisiere 📌 Inhaltsverzeichnis im Themen-Archiv...";
                renderAdminHistoryScanDomInPlace();
                const dirSyncRes = await callArchiveTurboApiWithBackoffClient(API_BASE + "/admin/history-archive/action", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "sync_directory" })
                }).catch(() => null);
                if (dirSyncRes?._hardAuthAbort || atb.stopRequested) break;
              }
              atb.phase = "done";
              atb.etaText = "Fertig";
              atb.statusText = "✅ Themen-Archiv vollständig abgearbeitet (" + atb.postedCount + " Posts gesendet" + (atb.newTopicsCreated > 0 ? (", " + atb.newTopicsCreated + " neue Themen") : "") + ")!";
              showHudToast("🎉 Archiv-Turbo fertig: " + atb.postedCount + " Medien ins Themen-Archiv gesendet!");
              break;
            }

            let waitMs = Math.max(1200, Number(stepRes.waitMs || 4000));
            if (stepRes.rateLimited) {
              waitMs = Math.max(waitMs, Number(stepRes.retryAfterSec || 10) * 1000, 3000);
              atb.phase = "wait";
              atb.statusText = "⏳ Telegram 429-Schutzpause fürs Themen-Archiv aktiv – weiter in";
            } else if (stepRes.waiting) {
              atb.phase = "wait";
              atb.statusText = "⏱️ Telegram Gruppen-Pacing (max. 20/Min) – nächster Archiv-Batch in";
            } else {
              atb.phase = "wait";
              atb.statusText = "⏱️ " + Number(stepRes.postedCount || 0) + " Posts gesendet – Pacing-Pause vor nächstem Batch";
            }
            await waitWithArchiveTurboCountdownClient(waitMs);
          }
        } catch (err) {
          atb.phase = "error";
          atb.lastError = "Unerwarteter Fehler im Archiv-Turbo: " + (err?.message || "unbekannt");
          atb.statusText = "⛔ Archiv-Browser-Turbo gestoppt.";
          showHudToast("⚠️ " + atb.lastError);
        } finally {
          atb.running = false;
          atb.countdownSec = 0;
          atb.bgThrottled = false;
          await releaseTurboWakeLockClient();
          renderAdminHistoryScanDomInPlace();
          if (!atb.authErrorStatus) {
            await refreshAdminHistoryScanClient(true);
          }
        }
      }

      async function startHistoryBrowserTurboClient(jobId, isResume = false) {
        const tb = window._historyTurboState;
        const d = window._adminHistoryData;
        if (tb.running) return;
        if (window._archiveTurboState?.running) {
          stopArchiveBrowserTurboClient();
        }
        const job = (d.jobs || []).find(j => Number(j.id) === Number(jobId));
        if (!isResume) {
          tb.jobId = Number(jobId);
          tb.sourceChatId = String(job?.sourceChatId || "");
          tb.sourceTitle = String(job?.sourceTitle || tb.sourceChatId || ("Job #" + jobId));
          tb.runArchiveStep = Boolean(job?.enableArchiveMirror);
          if (typeof tb.autoDrainArchiveAfterScan !== "boolean") tb.autoDrainArchiveAfterScan = true;
          tb.stepsRun = 0;
          tb.probesFired = 0;
          tb.mediaFound = 0;
          tb.skippedExisting = 0;
          tb.videosImported = 0;
          tb.added = 0;
          tb.upgraded = 0;
          tb.duplicates = 0;
          tb.review = 0;
          tb.archivedPosted = 0;
          tb.newTopicsCreated = 0;
          tb.batchSize = 6;
          tb.seriesTmdbHints = loadBrowserSeriesTmdbHintsCacheClient();
        }
        tb.running = true;
        tb.paused = false;
        tb.stopRequested = false;
        tb.lastError = "";
        tb.authErrorStatus = 0;
        tb.bgThrottled = Boolean(typeof document !== "undefined" && document.hidden);
        tb.phase = "crawl";
        tb.statusText = "🔍 Starte Stufe A (Verlaufs-Scan mit 45s Browser-Lease)...";
        renderAdminHistoryScanDomInPlace();
        await acquireTurboWakeLockClient();

        let shouldAutoStartArchiveTurbo = false;
        try {
          // Falls pausiert/fehlerhaft -> Job sauber auf 'running' stellen
          if (job && (job.status === "paused" || job.status === "error")) {
            const resResume = await callHistoryTurboApiWithBackoffClient(API_BASE + "/admin/history-jobs/action", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jobId: tb.jobId, action: "resume" })
            });
            if (!resResume || !resResume.ok) {
              tb.running = false;
              return;
            }
          }

          let safetyLoops = 0;
          while (tb.running && !tb.stopRequested && safetyLoops < 400) {
            while (tb.paused && !tb.stopRequested) {
              await new Promise(resolve => setTimeout(resolve, 350));
            }
            if (tb.stopRequested) break;
            safetyLoops++;

            // 1. STUFE A: Verlaufs-Schritt über 1–3 Index-Kanäle + Auto-Löschung
            tb.phase = "crawl";
            tb.statusText = "🔍 Stufe A: Scanne nächsten Verlaufs-Abschnitt über Index-Kanal-Pool...";
            renderAdminHistoryScanDomInPlace();

            const stepRes = await callHistoryTurboApiWithBackoffClient(API_BASE + "/admin/history-crawl/step", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jobId: tb.jobId, maxHitsPerStep: 14, maxProbesPerStep: 20 })
            });
            if (!stepRes || stepRes._hardAuthAbort || stepRes._stopped) break;

            if (stepRes.job) {
              tb.sourceChatId = String(stepRes.job.sourceChatId || tb.sourceChatId);
              tb.sourceTitle = String(stepRes.job.sourceTitle || tb.sourceTitle);
              const idx = d.jobs.findIndex(j => Number(j.id) === Number(stepRes.job.id));
              if (idx >= 0) d.jobs[idx] = stepRes.job;
            }
            if (!stepRes.ok) {
              tb.phase = "error";
              tb.lastError = stepRes.error || "Verlaufs-Schritt fehlgeschlagen.";
              tb.statusText = "⛔ Verlaufs-Scan gestoppt.";
              break;
            }

            tb.stepsRun++;
            const st = stepRes.stats || {};
            tb.probesFired += Number(st.probesFired || 0);
            tb.mediaFound += Number(st.mediaFound || 0);
            tb.skippedExisting += Number(st.skippedExistingCount || stepRes.skippedExisting || 0);
            renderAdminHistoryScanDomInPlace();

            // 2. STUFE B (BROWSER-OFFLOAD): Wartende Inbox-Posts sofort lokal im Browser gruppieren & importieren!
            const pendingInb = Number(stepRes.pendingInboxCount || 0);
            const isBackpressured = Boolean(stepRes.backpressured || stepRes.backpressure);
            if ((pendingInb >= 4 || stepRes.jobCompleted || isBackpressured) && tb.sourceChatId && !tb.stopRequested) {
              const maxDrainPasses = stepRes.jobCompleted ? 3 : 1;
              let abortOuter = false;
              for (let dp = 0; dp < maxDrainPasses && !tb.stopRequested; dp++) {
                const drainRes = await drainHistoryInboxInBrowserClient(tb.sourceChatId, Boolean(stepRes.jobCompleted || isBackpressured));
                if (drainRes && (drainRes._hardAuthAbort || drainRes._stopped)) {
                  abortOuter = true;
                  break;
                }
                if (drainRes && !drainRes.ok) {
                  tb.lastError = drainRes.error || "Fehler bei Stufe B (Browser-Import).";
                  break;
                }
                if (Number(drainRes?.remainingPending || 0) <= 0) break;
              }
              if (abortOuter) break;
            }

            // 3. STUFE C (ARCHIV): Falls Live-Archiv aktiv oder Job gerade abgeschlossen -> kleinen Archiv-Schritt mitziehen
            if (tb.runArchiveStep && !tb.stopRequested && (stepRes.jobCompleted || tb.stepsRun % 2 === 0)) {
              tb.phase = "archive";
              tb.statusText = "🗂️ Stufe C: Spiegele sortierte Treffer ins Themen-Archiv...";
              renderAdminHistoryScanDomInPlace();
              const archStep = await callHistoryTurboApiWithBackoffClient(API_BASE + "/admin/history-archive/action", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "step", maxPosts: 3, maxNewTopics: 2 })
              });
              if (archStep && (archStep._hardAuthAbort || archStep._stopped)) break;
              if (archStep && archStep.ok) {
                tb.archivedPosted += Number(archStep.postedCount || 0);
                tb.newTopicsCreated += Number(archStep.newTopicsCreated || 0);
                if (archStep.stats) d.archiveStats = archStep.stats;
              }
            }

            if (stepRes.jobCompleted || stepRes.idle) {
              tb.phase = "done";
              tb.statusText = "✅ Verlaufs-Scan für " + tb.sourceTitle + " vollständig abgeschlossen!";
              showHudToast("🎉 Verlaufs-Scan abgeschlossen (" + tb.videosImported + " Videos verarbeitet)!");
              if (tb.runArchiveStep && tb.autoDrainArchiveAfterScan !== false && !tb.stopRequested) {
                shouldAutoStartArchiveTurbo = true;
              }
              break;
            }

            const waitMs = Math.max(700, Number(stepRes.waitMs || 3500));
            tb.phase = "wait";
            tb.statusText = stepRes.rateLimited
              ? ("⏳ Telegram 429-Schutzpause aktiv")
              : ("⏱️ Respektiere Telegram-Limit (15/Min je Index-Kanal) – nächster Schritt in");
            await waitWithHistoryTurboCountdownClient(waitMs);
          }
        } catch (err) {
          tb.phase = "error";
          tb.lastError = "Unerwarteter Fehler im Verlaufs-Turbo: " + (err?.message || "unbekannt");
          tb.statusText = "⛔ Verlaufs-Scan gestoppt.";
          showHudToast("⚠️ " + tb.lastError);
        } finally {
          tb.running = false;
          tb.countdownSec = 0;
          tb.bgThrottled = false;
          await releaseTurboWakeLockClient();
          renderAdminHistoryScanDomInPlace();
          if (!tb.authErrorStatus) {
            await refreshAdminHistoryScanClient(true);
            if (shouldAutoStartArchiveTurbo && !tb.stopRequested && Number(d.archiveStats?.pending || 0) > 0 && !window._archiveTurboState?.running) {
              startArchiveBrowserTurboClient(false);
            }
          }
        }
      }

      let _adminTpV1DirReport = null;

      function renderAdminTeleportV1SecurityTabHtmlClient() {
        const adm = typeof window !== "undefined" ? window.TelePortAdmin : null;
        const kr = typeof window !== "undefined" ? window.TelePortKeyring : null;
        const isUnlocked = Boolean(adm && adm.isAdminKeyUnlockedInRam());
        const pubKey = isUnlocked ? adm.getUnlockedAdminPublicKeyB64u() : (kr ? kr.getPinnedAdminPubKey() : "");
        const highestKv = kr ? kr.getHighestSeenKeyVersion() : 1;
        const rep = _adminTpV1DirReport;

        return '<div class="panel-box" style="border-color:rgba(168,85,247,0.5)">' +
          '<div class="section-title">' +
            '<span>🔐 Teleport V1 – Admin-Ed25519, TOFU-Geräte-Freigabe & 2-Phasen-Key-Rotation</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn blue" onclick="openTeleportV1KeyringModalClient(\\'devices\\')">📱 Meine Geräte & SAS-TV-Kopplung</button>' +
              '<button type="button" class="btn amber" onclick="openTeleportV1KeyringModalClient(\\'recovery\\')">🛡️ Mein Schlüssel-Backup (Recovery-Code)</button>' +
            '</div>' +
          '</div>' +
          '<div class="admin-sub-box" style="margin-bottom:12px;padding:12px;border-color:rgba(56,189,248,0.4)">' +
            '<div style="font-size:13px;font-weight:800;color:var(--text);margin-bottom:6px">' +
              (isUnlocked ? '🟢 Admin-Ed25519-Key im RAM entsperrt' : '🔒 Admin-Ed25519-Key in IndexedDB (PBKDF2 600.000 Iterationen + AES-256-GCM)') +
            '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px">' +
              'Dein privater Admin-Signaturschlüssel wird ausschließlich Passphrase-verschlüsselt in IndexedDB gespeichert und nach dem Entsperren nur im flüchtigen RAM gehalten. Aktuelle Live-App-Key-Version: <b style="color:#38bdf8">v' + Number(highestKv || 1) + '</b>' +
              (pubKey ? (' • Public-Key (Base64URL): <code style="color:#10b981">' + esc(pubKey) + '</code>') : '') +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              '<input id="adminTpV1PassphraseInp" class="tma-input" type="password" placeholder="Admin-Passphrase (mind. 8 Zeichen)..." style="min-width:220px;padding:7px 10px;font-size:12px" />' +
              '<input id="adminTpV1RawPrivInp" class="tma-input" type="password" placeholder="Optional: 32B Ed25519 Private-Key (Base64URL) für Import" style="flex:1;min-width:230px;padding:7px 10px;font-size:12px;font-family:monospace" />' +
              '<button type="button" class="btn green" onclick="adminTpV1UnlockKeyClient()">🔓 Aus IndexedDB entsperren</button>' +
              '<button type="button" class="btn purple" onclick="adminTpV1ImportOrGenerateKeyClient()">✨ Key importieren / neu erzeugen</button>' +
              (isUnlocked ? '<button type="button" class="btn danger" onclick="adminTpV1LockKeyRamClient()">🔒 RAM sperren</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="admin-sub-box" style="padding:12px;border-color:rgba(16,185,129,0.4)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<div style="font-size:13px;font-weight:800;color:var(--text)">📋 TOFU-gepinntes Geräteverzeichnis & 2-Phasen-Key-Rotation</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn blue" onclick="adminTpV1LoadDirectoryClient()">🔍 Geräteverzeichnis prüfen (TP_ENC_BIND + TOFU)</button>' +
                '<button type="button" class="btn green" onclick="adminTpV1GrantAllPendingClient()">🔑 1-Klick-Schlüsselfreigabe (alle offenen Geräte)</button>' +
                '<button type="button" class="btn amber" onclick="adminTpV1RunTwoPhaseRotationClient()">🔄 2-Phasen-Key-Rotation (staged → commit)</button>' +
              '</div>' +
            '</div>' +
            (!rep ? (
              '<div style="font-size:12px;color:var(--muted)">Klicke auf <b>🔍 Geräteverzeichnis prüfen</b>, um alle registrierten Endgeräte kryptografisch gegen <code>TP_ENC_BIND</code> und lokales TOFU-Pinning zu verifizieren.</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:8px">' +
                '<div style="font-size:12px;color:#10b981;font-weight:700">✅ Geprüfte aktive Geräte: ' + rep.verifiedDevices.length + ' • Offene Schlüsselfreigaben: ' + rep.pendingGrantDevices.length + ' • Server Key-Version: v' + rep.current_key_version + '</div>' +
                (rep.invalidSignatures.length > 0 || rep.tofuMismatches.length > 0 ? (
                  '<div style="padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.5);color:#fca5a5;font-size:12px">' +
                    '🚨 Sicherheitswarnung: ' + rep.invalidSignatures.length + ' ungültige TP_ENC_BIND-Signaturen, ' + rep.tofuMismatches.length + ' TOFU-Key-Pinning-Konflikte!' +
                  '</div>'
                ) : '') +
                rep.verifiedDevices.map(d =>
                  '<div class="tp-v1-device-card">' +
                    '<div>' +
                      '<div style="font-size:12.5px;font-weight:800;color:var(--text)">📱 ' + esc(d.device_name || d.platform) + ' <code>' + esc(d.device_id) + '</code></div>' +
                      '<div style="font-size:11px;color:var(--muted)">User-Hash: <code>' + esc(String(d.user_hash).slice(0, 16)) + '…</code> • Rolle: <b>' + esc(d.role) + '</b> • TP_ENC_BIND & TOFU: <span style="color:#10b981">✓ Verifiziert</span></div>' +
                    '</div>' +
                    '<button type="button" class="btn green" style="font-size:11px;padding:5px 9px" onclick="adminTpV1GrantUserClient(\\'' + escJs(d.user_hash) + '\\')">🔑 Schlüssel freigeben</button>' +
                  '</div>'
                ).join("") +
              '</div>'
            )) +
          '</div>' +
        '</div>';
      }

      async function adminTpV1UnlockKeyClient() {
        try {
          const inp = document.getElementById("adminTpV1PassphraseInp");
          const pass = String(inp?.value || "");
          if (!pass) {
            showHudToast("⚠️ Bitte Admin-Passphrase eingeben.");
            return;
          }
          setBusyState(true, "🔓 Entschlüssele Admin-Ed25519-Key (PBKDF2 600.000 Iter.)...");
          const pub = await window.TelePortAdmin.unlockAdminEd25519KeyFromIdb(pass);
          if (window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
            try {
              const gen = await window.TelePortAdmin.ensureGenesisLiveAppKeyV1();
              if (gen && gen.bootstrapped) {
                showHudToast("🔑 Genesis Live-App-Key v1 erzeugt & für " + gen.grantedDevicesCount + " Gerät(e) freigegeben!");
              }
            } catch (_genErr) {}
          }
          showHudToast("✅ Admin-Ed25519-Key im RAM entsperrt (" + pub.slice(0, 12) + "…)");
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Entsperren fehlgeschlagen."));
        } finally {
          setBusyState(false);
        }
      }

      async function adminTpV1ImportOrGenerateKeyClient() {
        try {
          const passInp = document.getElementById("adminTpV1PassphraseInp");
          const rawInp = document.getElementById("adminTpV1RawPrivInp");
          const pass = String(passInp?.value || "");
          const rawPriv = String(rawInp?.value || "").trim();
          if (pass.length < 8) {
            showHudToast("⚠️ Passphrase muss mindestens 8 Zeichen lang sein.");
            return;
          }
          setBusyState(true, "🔐 Verschlüssele Admin-Ed25519-Key mit 600.000 PBKDF2-Iterationen...");
          const res = await window.TelePortAdmin.importOrGenerateAdminEd25519Key({
            passphrase: pass,
            rawPrivateKeyB64u: rawPriv || undefined
          });
          if (window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
            try {
              await window.TelePortAdmin.ensureGenesisLiveAppKeyV1();
            } catch (_genErr) {}
          }
          showHudToast("✅ Admin-Ed25519-Key gespeichert! Public-Key: " + res.publicKeyB64u);
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Fehler beim Erzeugen/Importieren."));
        } finally {
          setBusyState(false);
        }
      }

      function adminTpV1LockKeyRamClient() {
        if (window.TelePortAdmin) window.TelePortAdmin.lockAdminKeyRam();
        showHudToast("🔒 Admin-Ed25519-Key aus dem RAM gelöscht.");
        loadAdminPanelView(false);
      }

      async function adminTpV1LoadDirectoryClient() {
        try {
          setBusyState(true, "🔍 Prüfe Geräteverzeichnis (Ed25519 TP_ENC_BIND & lokales TOFU-Pinning)...");
          if (window.TelePortAdmin && window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
            try {
              await window.TelePortAdmin.ensureGenesisLiveAppKeyV1();
            } catch (_genErr) {}
          }
          _adminTpV1DirReport = await window.TelePortAdmin.fetchAndVerifyDevicesDirectory();
          showHudToast("✅ " + _adminTpV1DirReport.verifiedDevices.length + " Geräte erfolgreich verifiziert!");
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Verzeichnisprüfung fehlgeschlagen."));
        } finally {
          setBusyState(false);
        }
      }

      async function adminTpV1GrantAllPendingClient() {
        try {
          setBusyState(true, "🔑 Verschlüssele Live-App-Keys (X25519) für verifizierte Geräte...");
          if (window.TelePortAdmin && window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
            await window.TelePortAdmin.ensureGenesisLiveAppKeyV1();
          }
          const res = await window.TelePortAdmin.grantLiveAppKeysToVerifiedDevices();
          showHudToast("✅ " + res.grantedEnvelopesCount + " Schlüssel-Umschläge für " + res.grantedDevicesCount + " Geräte freigegeben!");
          _adminTpV1DirReport = await window.TelePortAdmin.fetchAndVerifyDevicesDirectory();
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Schlüsselfreigabe fehlgeschlagen."));
        } finally {
          setBusyState(false);
        }
      }

      async function adminTpV1GrantUserClient(targetUserHash) {
        try {
          setBusyState(true, "🔑 Gebe Live-App-Keys für Mitglied frei...");
          const res = await window.TelePortAdmin.grantLiveAppKeysToVerifiedDevices(targetUserHash);
          showHudToast("✅ " + res.grantedEnvelopesCount + " Schlüssel-Umschläge für Mitglied freigegeben!");
          _adminTpV1DirReport = await window.TelePortAdmin.fetchAndVerifyDevicesDirectory();
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Schlüsselfreigabe fehlgeschlagen."));
        } finally {
          setBusyState(false);
        }
      }

      async function adminTpV1RunTwoPhaseRotationClient() {
        try {
          const ok = await showCustomConfirm(
            "Neue 256-Bit Live-App-Key-Version erzeugen, für alle TOFU-verifizierten Geräte als 'staged' hinterlegen und atomar per 'commit' aktivieren?",
            "🔄 2-Phasen-Key-Rotation"
          );
          if (!ok) return;
          setBusyState(true, "🔄 Führe 2-Phasen-Key-Rotation (staged → commit) durch...");
          const res = await window.TelePortAdmin.executeTwoPhaseKeyRotation();
          showHudToast("✅ Key-Rotation auf v" + res.new_key_version + " abgeschlossen (" + res.devices_wrapped + " Geräte)!");
          _adminTpV1DirReport = await window.TelePortAdmin.fetchAndVerifyDevicesDirectory();
          loadAdminPanelView(false);
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Key-Rotation fehlgeschlagen."));
        } finally {
          setBusyState(false);
        }
      }

      /* @TMA_LAZY_ADMIN_JS_END */

      function showLocalAdminToolNoticeClient() {
        const noticeMsg = "Admin-Panel wird nicht vom Worker-Origin ausgeliefert. Bitte das lokale Admin-Tool unter http://127.0.0.1:<port> nutzen.";
        if (typeof showHudToast === "function") {
          showHudToast("🔒 " + noticeMsg);
        }
        if (typeof document === "undefined") return;
        if (typeof closeDetailModalForViewNavigationClient === "function") {
          closeDetailModalForViewNavigationClient();
        } else if (document.getElementById("modalRoot")?.firstElementChild && typeof closeDetailModal === "function") {
          closeDetailModal();
        }
        if (typeof state === "object" && state) {
          state.currentView = "admin";
        }
        if (typeof cleanupHeroStageOnLeaveDiscoverClient === "function") {
          cleanupHeroStageOnLeaveDiscoverClient();
        }
        const root = document.getElementById("appRoot");
        if (!root) return;
        if (typeof tpClearElClient === "function") {
          tpClearElClient(root);
        } else if (typeof root.replaceChildren === "function") {
          root.replaceChildren();
        }

        const section = document.createElement("div");
        section.className = "section";

        const header = document.createElement("div");
        header.className = "section-title tp-view-header";
        const headerTitle = document.createElement("span");
        headerTitle.className = "tp-view-header-title";
        headerTitle.textContent = "🔒 Lokales Admin-Tool erforderlich";
        const headerActions = document.createElement("div");
        headerActions.className = "tp-view-header-actions";
        const backBtn = document.createElement("button");
        backBtn.type = "button";
        backBtn.className = "btn blue";
        backBtn.textContent = "← Zurück zum Katalog";
        backBtn.addEventListener("click", function() {
          if (typeof goHome === "function") goHome();
        });
        headerActions.appendChild(backBtn);
        header.appendChild(headerTitle);
        header.appendChild(headerActions);

        const box = document.createElement("div");
        box.className = "panel-box";
        box.style.borderColor = "rgba(56,189,248,0.45)";

        const lead = document.createElement("p");
        lead.style.margin = "0 0 10px 0";
        lead.style.fontSize = "13.5px";
        lead.style.lineHeight = "1.55";
        lead.textContent = "Das TelePort Admin-Panel wird aus Sicherheitsgründen (CONTRACT §6.2 #3) niemals vom Cloudflare-Worker-Origin ausgeliefert.";

        const details = document.createElement("p");
        details.style.margin = "0";
        details.style.fontSize = "12.5px";
        details.style.color = "var(--muted)";
        details.style.lineHeight = "1.55";
        details.appendChild(document.createTextNode("Starte das lokal signierte Admin-Tool über "));
        const urlCode = document.createElement("code");
        urlCode.textContent = "http://127.0.0.1:<port>";
        details.appendChild(urlCode);
        details.appendChild(document.createTextNode(" (nicht file://), um Katalog-, Geräte- und Schlüssel-Operationen signiert per X-Admin-Sig auszuführen."));

        box.appendChild(lead);
        box.appendChild(details);
        section.appendChild(header);
        section.appendChild(box);
        root.appendChild(section);

        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
      }

      if (typeof window !== "undefined") {
        window.__TMA_ADMIN_LOADED__ = false;
        window.__TMA_ADMIN_V1_LOADED__ = false;
        window.showLocalAdminToolNoticeClient = showLocalAdminToolNoticeClient;
        window.ensureTmaAdminBundleLoaded = function ensureTmaAdminBundleLoadedDisabled() {
          return Promise.reject(new Error("Admin-Panel wird nicht vom Worker-Origin ausgeliefert. Bitte das lokale Admin-Tool unter http://127.0.0.1:<port> verwenden."));
        };
        window.loadAdminPanelView = async function loadAdminPanelViewLocalOnly() {
          showLocalAdminToolNoticeClient();
          return false;
        };
        window.restoreBackupImportSessionAfterReload = async function restoreBackupImportSessionLocalOnly() {
          return false;
        };
      }

      // =========================================================================
      // TELEPORT V1 CLIENT-KEYRING, 2-STEP-SAS PAIRING, MEINE GERÄTE & RECOVERY
      // =========================================================================
      let _tpV1ModalState = {
        tab: "devices",
        myDevices: [],
        maxDevices: 4,
        remainingRevocations: 2,
        tvPairingState: null,
        phoneLookupResult: null,
        exportedRecoveryCode: "",
        loading: false,
        statusMsg: ""
      };

      let _tpV1ModalOpen = false;
      let _tpV1ModalTriggerEl = null;
      let _tpV1DevicesRefreshReqSeq = 0;
      let _tpV1ActionInFlight = false;

      async function openTeleportV1KeyringModalClient(initialTab = "devices", prefillPairCode = "") {
        const wasOpen = Boolean(_tpV1ModalOpen && document.getElementById("tpV1KeyringModalOverlay"));
        if (!wasOpen) {
          const fallbackEl = window._tpV1PendingFallbackTriggerEl || null;
          window._tpV1PendingFallbackTriggerEl = null;
          const curEl = (typeof currentSpatialEl !== "undefined" && currentSpatialEl) ? currentSpatialEl : document.activeElement;
          if (curEl && curEl !== document.body && document.body.contains(curEl)) {
            _tpV1ModalTriggerEl = curEl;
          } else if (fallbackEl && document.body.contains(fallbackEl)) {
            _tpV1ModalTriggerEl = fallbackEl;
          }
        }
        _tpV1ModalOpen = true;
        const nextTab = prefillPairCode ? "pair_phone" : (initialTab || "devices");
        if (nextTab !== "devices") {
          _tpV1DevicesRefreshReqSeq++;
          _tpV1ModalState.loading = false;
        }
        if (nextTab !== "pair_tv" && window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          window.TelePortKeyring.stopNewDevicePairingPoll();
        }
        _tpV1ModalState.tab = nextTab;
        _tpV1ModalState.statusMsg = "";
        renderTeleportV1KeyringModalDom({ create: true, autoFocus: !wasOpen, focusKey: "tab:" + nextTab });
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        if (prefillPairCode) {
          await runTpV1PhoneLookupClient(prefillPairCode);
          return;
        }
        if (_tpV1ModalState.tab === "pair_tv") {
          await startTpV1TvPairingModeClient();
          return;
        }
        if (_tpV1ModalState.tab === "devices") {
          await refreshTpV1MyDevicesClient();
        }
      }

      function switchTpV1KeyringTabClient(nextTab) {
        if (!_tpV1ModalOpen) return;
        const resolvedTab = nextTab || "devices";
        if (resolvedTab !== "devices") {
          _tpV1DevicesRefreshReqSeq++;
          _tpV1ModalState.loading = false;
        }
        if (resolvedTab !== "pair_tv" && window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          window.TelePortKeyring.stopNewDevicePairingPoll();
        }
        if (resolvedTab !== "recovery") {
          _tpV1ModalState.exportedRecoveryCode = "";
        }
        _tpV1ModalState.tab = resolvedTab;
        _tpV1ModalState.statusMsg = "";
        renderTeleportV1KeyringModalDom({ focusKey: "tab:" + _tpV1ModalState.tab });
        if (_tpV1ModalState.tab === "devices") {
          refreshTpV1MyDevicesClient();
        } else if (_tpV1ModalState.tab === "pair_tv") {
          startTpV1TvPairingModeClient();
        }
      }

      function closeTeleportV1KeyringModalClient(restoreFocus = true) {
        _tpV1ModalOpen = false;
        _tpV1DevicesRefreshReqSeq++;
        _tpV1ModalState.loading = false;
        _tpV1ModalState.exportedRecoveryCode = "";
        _tpV1ModalState.phoneLookupResult = null;
        _tpV1ModalState.tvPairingState = null;
        _tpV1ModalState.statusMsg = "";
        if (window.TelePortKeyring && typeof window.TelePortKeyring.stopNewDevicePairingPoll === "function") {
          window.TelePortKeyring.stopNewDevicePairingPoll();
        }
        const el = document.getElementById("tpV1KeyringModalOverlay");
        if (el) el.remove();
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        if (typeof syncTelegramBackButtonClient === "function") {
          syncTelegramBackButtonClient();
        }
        const allowKeyringRestoreFocus = typeof shouldUseAutoSpatialFocusClient === "function" && shouldUseAutoSpatialFocusClient();
        if (restoreFocus && allowKeyringRestoreFocus && _tpV1ModalTriggerEl && document.body.contains(_tpV1ModalTriggerEl) && typeof jumpSpatialFocus === "function") {
          const restoreEl = _tpV1ModalTriggerEl;
          _tpV1ModalTriggerEl = null;
          setTimeout(() => {
            if (!shouldUseAutoSpatialFocusClient()) return;
            if (document.body.contains(restoreEl) && (typeof isSpatialElTrulyVisibleClient !== "function" || isSpatialElTrulyVisibleClient(restoreEl))) {
              jumpSpatialFocus(restoreEl, false);
            } else if (typeof focusFirstResultCard === "function") {
              focusFirstResultCard(false);
            }
          }, 20);
        } else if (restoreFocus && allowKeyringRestoreFocus) {
          _tpV1ModalTriggerEl = null;
          if (typeof focusFirstResultCard === "function") {
            setTimeout(() => { if (shouldUseAutoSpatialFocusClient()) focusFirstResultCard(false); }, 20);
          }
        } else {
          _tpV1ModalTriggerEl = null;
          if (typeof currentSpatialEl !== "undefined" && currentSpatialEl && !currentSpatialEl.isConnected) {
            currentSpatialEl = null;
          }
        }
      }

      function copyTpV1TextClient(rawText, toastLabel = "Kopiert") {
        const str = String(rawText || "").trim();
        if (!str) return;
        const execCopyFallback = () => {
          let ta = null;
          try {
            ta = document.createElement("textarea");
            ta.value = str;
            ta.setAttribute("readonly", "readonly");
            ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, str.length);
            const ok = Boolean(document.execCommand && document.execCommand("copy"));
            if (ok) {
              showHudToast("✅ " + toastLabel + " in die Zwischenablage kopiert.");
              return true;
            }
          } catch (_e) {
          } finally {
            if (ta) {
              ta.value = "";
              ta.remove();
            }
          }
          showHudToast("⚠️ Zwischenablage blockiert – bitte manuell markieren & kopieren.");
          return false;
        };
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(str).then(
              () => showHudToast("✅ " + toastLabel + " in die Zwischenablage kopiert."),
              () => execCopyFallback()
            );
            return;
          }
        } catch (_e) {}
        execCopyFallback();
      }

      function copyTpV1ActivePairingLinkClient() {
        const qrUrl = String(_tpV1ModalState.tvPairingState?.qr_url || "").trim();
        if (!qrUrl) {
          showHudToast("⚠️ Kein aktiver Kopplungs-Link vorhanden.");
          return;
        }
        copyTpV1TextClient(qrUrl, "Kopplungs-Link");
      }

      async function refreshTpV1MyDevicesClient() {
        if (!window.TelePortKeyring) return;
        const reqSeq = ++_tpV1DevicesRefreshReqSeq;
        _tpV1ModalState.loading = true;
        if (_tpV1ModalOpen && _tpV1ModalState.tab === "devices") {
          renderTeleportV1KeyringModalDom();
        }
        try {
          const res = await window.TelePortKeyring.listMyDevices();
          if (reqSeq !== _tpV1DevicesRefreshReqSeq) return;
          _tpV1ModalState.myDevices = res.devices || [];
          _tpV1ModalState.maxDevices = res.max_devices || 4;
          _tpV1ModalState.remainingRevocations = res.remaining_revocations_30d ?? 2;
        } catch (err) {
          if (reqSeq !== _tpV1DevicesRefreshReqSeq) return;
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "devices") {
            _tpV1ModalState.statusMsg = "⚠️ " + (err?.message || "Geräte konnten nicht geladen werden.");
          }
        } finally {
          if (reqSeq === _tpV1DevicesRefreshReqSeq) {
            _tpV1ModalState.loading = false;
            if (_tpV1ModalOpen && _tpV1ModalState.tab === "devices") {
              renderTeleportV1KeyringModalDom();
            }
          }
        }
      }

      async function removeTpV1DeviceClient(targetDeviceId) {
        if (!window.TelePortKeyring || !targetDeviceId || _tpV1ActionInFlight) return;
        _tpV1ActionInFlight = true;
        let busyActive = false;
        try {
          const ok = await showCustomConfirm(
            "Dieses Gerät wirklich entfernen? (Maximal 4 aktive Geräte, maximal 2 Gerätewechsel pro 30 Tage)",
            "🗑️ Gerät entfernen"
          );
          if (!ok) return;
          setBusyState(true, "🗑️ Entferne Gerät...");
          busyActive = true;
          const res = await window.TelePortKeyring.removeMyDevice(targetDeviceId);
          showHudToast("✅ " + res.message);
          await refreshTpV1MyDevicesClient();
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Gerät konnte nicht entfernt werden."));
        } finally {
          if (busyActive) setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      async function startTpV1TvPairingModeClient() {
        if (!window.TelePortKeyring || !_tpV1ModalOpen) return;
        _tpV1ModalState.tab = "pair_tv";
        _tpV1ModalState.statusMsg = "⏳ Erzeuge 8-stelligen Kopplungscode & Ed25519-TP_ENC_BIND-Signatur...";
        renderTeleportV1KeyringModalDom();
        try {
          await window.TelePortKeyring.startNewDevicePairing((st) => {
            if (!_tpV1ModalOpen) return;
            _tpV1ModalState.tvPairingState = st;
            if (st.status === "approved") {
              _tpV1ModalState.statusMsg = "✅ Gerät erfolgreich gekoppelt und Schlüssel im Hardware-Keyring gespeichert!";
              showHudToast("🎉 Fernseher / PWA erfolgreich gekoppelt!");
              if (window.TelePortCatalog && typeof window.TelePortCatalog.bootstrap === "function") {
                window.TelePortCatalog.bootstrap().catch(() => {});
              }
            }
            if (_tpV1ModalOpen && _tpV1ModalState.tab === "pair_tv") {
              renderTeleportV1KeyringModalDom();
            }
          });
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "pair_tv") {
            _tpV1ModalState.statusMsg = "";
            renderTeleportV1KeyringModalDom();
          }
        } catch (err) {
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "pair_tv") {
            _tpV1ModalState.statusMsg = "⛔ " + (err?.message || "Kopplung konnte nicht gestartet werden.");
            renderTeleportV1KeyringModalDom();
          }
        }
      }

      async function runTpV1PhoneLookupClient(overrideInput = "") {
        if (!window.TelePortKeyring || _tpV1ActionInFlight) return;
        const inp = document.getElementById("tpV1PhonePairCodeInp");
        const rawVal = overrideInput || String(inp?.value || "").trim();
        if (!rawVal) {
          showHudToast("⚠️ Bitte vollständigen Kopplungs-Link (#c=…&p=…) einfügen oder QR-Code scannen.");
          return;
        }
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔍 Prüfe Gerätesignatur (TP_ENC_BIND) & berechne 5-stelligen SAS-Code...");
          const lookup = await window.TelePortKeyring.lookupPairingSessionFromPhone(rawVal);
          if (!_tpV1ModalOpen) return;
          _tpV1ModalState.phoneLookupResult = lookup;
          _tpV1ModalState.statusMsg = "";
          if (_tpV1ModalState.tab === "pair_phone") {
            renderTeleportV1KeyringModalDom();
          }
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Kopplungscode ungültig."));
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "pair_phone") {
            _tpV1ModalState.statusMsg = "⛔ " + (err?.message || "Kopplungscode ungültig.");
            renderTeleportV1KeyringModalDom();
          }
        } finally {
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      function scanTpV1QrWithTelegramClient() {
        if (tg && typeof tg.showScanQrPopup === "function") {
          tg.showScanQrPopup({ text: "Scanne TV-Kopplungs-QR oder Einladungs-QR (TPKEY1)" }, (scannedText) => {
            if (scannedText) {
              try { tg.closeScanQrPopup(); } catch (_e) {}
              const cleanScan = String(scannedText || "").trim();
              if ((cleanScan.startsWith("TPKEY1:") || cleanScan.includes("tp_invite=")) && window.TelePortKeyring && typeof window.TelePortKeyring.importInviteBundleTpKey1 === "function") {
                window.TelePortKeyring.importInviteBundleTpKey1(cleanScan, { autoBootstrap: true }).then((invRes) => {
                  showHudToast("✅ " + (invRes.message || "Einladungs-Schlüssel gespeichert."));
                  if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                    try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
                  }
                }).catch((err) => {
                  showHudToast("⛔ " + (err?.message || "Ungültiger Einladungs-QR."));
                });
                return true;
              }
              runTpV1PhoneLookupClient(cleanScan);
              return true;
            }
            return false;
          });
        } else {
          showHudToast("ℹ️ QR-Scanner nur in der Telegram Mobile App verfügbar – bitte vollständigen Kopplungs-Link vom 2. Gerät einfügen.");
        }
      }

      async function confirmTpV1SasAndCommitClient() {
        if (!window.TelePortKeyring || !_tpV1ModalState.phoneLookupResult || _tpV1ActionInFlight) return;
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔐 Verschlüssele Live-App-Keys & User-Private-Key per X25519 für deinen Fernseher...");
          await window.TelePortKeyring.commitPairingSessionFromPhone(_tpV1ModalState.phoneLookupResult);
          _tpV1ModalState.phoneLookupResult = null;
          showHudToast("🎉 Fernseher erfolgreich verbunden!");
          if (_tpV1ModalOpen) {
            _tpV1ModalState.statusMsg = "✅ Fernseher erfolgreich freigegeben! Alle Schlüssel wurden Ende-zu-Ende-verschlüsselt übertragen.";
            _tpV1ModalState.tab = "devices";
            await refreshTpV1MyDevicesClient();
          }
        } catch (err) {
          showHudToast("⛔ " + (err?.message || "Freigabe fehlgeschlagen."));
        } finally {
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      async function exportTpV1RecoveryCodeClient() {
        if (!window.TelePortKeyring || _tpV1ActionInFlight) return;
        const passInp = document.getElementById("tpV1RecoveryPassInp");
        const cloudChk = document.getElementById("tpV1RecoveryCloudSyncChk");
        const pass = String(passInp?.value || "");
        const saveCloud = Boolean(cloudChk?.checked && !cloudChk?.disabled);
        if (pass.trim().length < 10) {
          if (passInp) passInp.value = "";
          showHudToast("⚠️ Backup-Passwort muss mindestens 10 Zeichen lang sein.");
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⚠️ Backup-Passwort muss mindestens 10 Zeichen lang sein.";
            renderTeleportV1KeyringModalDom();
          }
          return;
        }
        if (saveCloud && !(tg && tg.CloudStorage)) {
          if (passInp) passInp.value = "";
          showHudToast("⚠️ Telegram CloudStorage ist in diesem Browser nicht verfügbar.");
          return;
        }
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔐 Verschlüssele Schlüssel-Backup (PBKDF2 600.000 Iter. + AES-256-GCM 0x02)...");
          const code = await window.TelePortKeyring.exportEncryptedRecoveryCode(pass, saveCloud);
          if (!_tpV1ModalOpen) return;
          const hasFilmKey = typeof window.TelePortKeyring.hasLiveAppKey === "function"
            ? window.TelePortKeyring.hasLiveAppKey()
            : true;
          _tpV1ModalState.exportedRecoveryCode = code;
          _tpV1ModalState.statusMsg =
            "✅ Recovery-Code (0x02) erfolgreich erzeugt" +
            (saveCloud ? " & verschlüsselt in CloudStorage hinterlegt" : " (Offline inkl. 2-Stufen-PQ-Schutz)") +
            (hasFilmKey ? "!" : " – Hinweis: enthält aktuell noch keinen Live-App-Key.");
          if (_tpV1ModalState.tab === "recovery") {
            renderTeleportV1KeyringModalDom();
          }
        } catch (err) {
          const msg = err?.message || "Export fehlgeschlagen.";
          showHudToast("⛔ " + msg);
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⛔ " + msg;
            renderTeleportV1KeyringModalDom();
          }
        } finally {
          if (passInp) passInp.value = "";
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      async function importTpV1RecoveryCodeClient() {
        if (!window.TelePortKeyring || _tpV1ActionInFlight) return;
        const codeInp = document.getElementById("tpV1RecoveryImportCodeInp");
        const passInp = document.getElementById("tpV1RecoveryImportPassInp");
        const code = String(codeInp?.value || "").trim();
        const pass = String(passInp?.value || "");
        if (!code || !pass.trim()) {
          if (passInp) passInp.value = "";
          showHudToast("⚠️ Bitte Recovery-Code und Backup-Passwort eingeben.");
          return;
        }
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔓 Entschlüssele & importiere Recovery-Backup in Hardware-SecureStorage...");
          const payload = await window.TelePortKeyring.importEncryptedRecoveryCode(code, pass);
          if (codeInp) codeInp.value = "";
          if (passInp) passInp.value = "";
          showHudToast("🎉 Schlüssel-Backup wiederhergestellt – Katalog wird automatisch synchronisiert…");
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (_tpV1ModalOpen) {
            const importedKeysCount = payload?.live_app_keys && typeof payload.live_app_keys === "object"
              ? Object.keys(payload.live_app_keys).length
              : 0;
            _tpV1ModalState.statusMsg =
              "✅ Schlüssel-Backup erfolgreich importiert (" +
              importedKeysCount +
              " Live-App-Key(s), Key-Version v" +
              Number(payload.highest_seen_key_version || 1) +
              ") – Katalog-Synchronisierung gestartet!";
            if (_tpV1ModalState.tab === "recovery") {
              renderTeleportV1KeyringModalDom();
            }
          }
        } catch (err) {
          const msg = err?.message || "Import fehlgeschlagen.";
          showHudToast("⛔ " + msg);
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⛔ " + msg;
            renderTeleportV1KeyringModalDom();
          }
        } finally {
          if (passInp) passInp.value = "";
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      async function importTpV1ManualLiveAppKeyClient() {
        if (!window.TelePortKeyring || _tpV1ActionInFlight) return;
        const keyInp = document.getElementById("tpV1ManualLiveKeyInp");
        const verInp = document.getElementById("tpV1ManualLiveKeyVerInp");
        const rawKey = String(keyInp?.value || "").trim();
        const verRaw = String(verInp?.value || "1").trim();
        if (!rawKey) {
          if (keyInp) keyInp.value = "";
          showHudToast("⚠️ Bitte einen gültigen 256-Bit Live-App-Key (43 Base64URL- oder 64 Hex-Zeichen) eingeben.");
          return;
        }
        if (!/^[1-9]\\d{0,5}$/.test(verRaw)) {
          if (keyInp) keyInp.value = "";
          showHudToast("⚠️ Ungültige Key-Version (nur ganze Zahlen >= 1 erlaubt).");
          return;
        }
        const kv = Number(verRaw);
        if (typeof window.TelePortKeyring.importManualLiveAppKey !== "function") {
          if (keyInp) keyInp.value = "";
          showHudToast("⛔ Lokaler Live-App-Key-Import ist in dieser Client-Version nicht verfügbar.");
          return;
        }
        const currentHighest = typeof window.TelePortKeyring.getHighestSeenKeyVersion === "function"
          ? Number(window.TelePortKeyring.getHighestSeenKeyVersion() || 0)
          : 0;
        if (kv > Math.max(1, currentHighest) + 1 && typeof showCustomConfirm === "function") {
          const confirmedJump = await showCustomConfirm(
            "Du importierst Key-Version v" + kv + " (lokal bekannt: v" + Math.max(1, currentHighest) + "). Eine zu hohe Versionsnummer blockiert Syncs mit älteren Server-Versionen (Anti-Rollback). Wirklich als v" + kv + " speichern?",
            "⚠️ Key-Version bestätigen"
          );
          if (!confirmedJump) {
            if (keyInp) keyInp.value = "";
            return;
          }
        }
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔑 Speichere Live-App-Key lokal & starte Katalog-Synchronisierung…");
          const res = await window.TelePortKeyring.importManualLiveAppKey(rawKey, kv);
          if (keyInp) keyInp.value = "";
          showHudToast("🔑 Live-App-Key v" + res.keyVersion + " lokal gespeichert – Katalog wird entschlüsselt…");
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            refreshTeleportStatusAmpelBannerClient();
          }
          if (_tpV1ModalOpen) {
            _tpV1ModalState.statusMsg = "✅ Live-App-Key v" + res.keyVersion + " lokal importiert – automatischer Katalog-Sync läuft!";
            if (_tpV1ModalState.tab === "recovery") {
              renderTeleportV1KeyringModalDom();
            }
          }
        } catch (err) {
          const msg = err?.message || "Live-App-Key konnte nicht importiert werden.";
          showHudToast("⛔ " + msg);
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⛔ " + msg;
            renderTeleportV1KeyringModalDom();
          }
        } finally {
          if (keyInp) keyInp.value = "";
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      function renderTeleportV1KeyringModalDom(renderOpts = false) {
        const opts = (typeof renderOpts === "boolean")
          ? { create: renderOpts, autoFocus: renderOpts, focusKey: "" }
          : (renderOpts || {});
        const allowCreate = Boolean(opts.create);
        const shouldAutoFocus = Boolean(opts.autoFocus);
        let overlay = document.getElementById("tpV1KeyringModalOverlay");
        if (!overlay) {
          if (!allowCreate || !_tpV1ModalOpen) return;
          overlay = document.createElement("div");
          overlay.id = "tpV1KeyringModalOverlay";
          overlay.className = "tp-overlay-backdrop";
          overlay.setAttribute("role", "dialog");
          overlay.setAttribute("aria-modal", "true");
          overlay.setAttribute("aria-label", "TelePort V1 Hardware-Keyring und TV-Kopplung");
          overlay.style.zIndex = "9999";
          overlay.addEventListener("click", (ev) => {
            if (ev.target === overlay) closeTeleportV1KeyringModalClient(true);
          });
          document.body.appendChild(overlay);
        } else if (!_tpV1ModalOpen) {
          return;
        }
        const prevCardEl = overlay.querySelector(".tp-overlay-card");
        const prevScrollTop = prevCardEl ? prevCardEl.scrollTop : 0;
        const activeFocusNow = (typeof currentSpatialEl !== "undefined" && currentSpatialEl && overlay.contains(currentSpatialEl))
          ? currentSpatialEl
          : (document.activeElement && overlay.contains(document.activeElement) ? document.activeElement : null);
        const preservedFocusId = activeFocusNow && activeFocusNow.id ? activeFocusNow.id : "";
        const preservedFocusKey = opts.focusKey || (activeFocusNow && activeFocusNow.getAttribute ? (activeFocusNow.getAttribute("data-tp-focus-key") || "") : "");
        const hadFocusInsideOverlay = Boolean(activeFocusNow);

        const kr = window.TelePortKeyring;
        const hasHwSec = typeof window.isBotApi90SecureStorageAvailable === "function" && window.isBotApi90SecureStorageAvailable();
        const hasCloudStorage = Boolean(tg && tg.CloudStorage);
        const isNativeBridge = Boolean(
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.isNativeBridgeActive === "function" &&
          window.TelePortCatalog.isNativeBridgeActive()
        );
        const meta = kr ? kr.getMeta() : { highest_seen_key_version: 0, pinned_admin_ed25519_pubkey: "" };
        const tab = _tpV1ModalState.tab;
        const tvSt = _tpV1ModalState.tvPairingState;
        const lk = _tpV1ModalState.phoneLookupResult;
        const statusMsgText = String(_tpV1ModalState.statusMsg || "");
        const statusBannerTone = statusMsgText.startsWith("✅")
          ? "is-ok"
          : (statusMsgText.startsWith("⛔") || statusMsgText.startsWith("⚠️"))
            ? "is-err"
            : "";
        const tvStatusLabel = tvSt
          ? (tvSt.status === "approved"
              ? "Erfolgreich gekoppelt"
              : tvSt.status === "sas_ready"
                ? "SAS-Code bereit zur Bestätigung"
                : tvSt.status === "expired"
                  ? "Code abgelaufen"
                  : "Warte auf Handy-Scan")
          : "";

        tpMountSafeTemplateClient(overlay, '<div class="tp-overlay-card is-wide">' +
            '<div class="tp-overlay-header is-top-aligned">' +
              '<div class="tp-overlay-title-wrap">' +
                '<div class="tp-overlay-title ui-inline">' + uiIcoClient("shield", "ui-ico") + '<span>TelePort V1 · Hardware-Keyring &amp; TV-Kopplung</span></div>' +
                '<div class="tp-overlay-subtitle-row">' +
                  '<span class="tp-v1-hardware-badge">' +
                    uiIcoClient(hasHwSec ? "lock" : "save", "ui-ico-xs") +
                    '<span>' + (hasHwSec ? 'Bot API 9.0 Hardware-Keystore' : 'IndexedDB + DeviceStorage') + '</span>' +
                  '</span>' +
                  '<span class="tp-overlay-badge">Key-Version v' + Number(meta.highest_seen_key_version || 1) + '</span>' +
                '</div>' +
              '</div>' +
              '<button type="button" id="tpV1KeyringCloseBtn" class="btn close-slate tp-close-btn" onclick="closeTeleportV1KeyringModalClient(true)" title="Schließen (Esc)" aria-label="Schließen">' + uiIcoClient("x", "ui-ico tp-close-ico") + '</button>' +
            '</div>' +

            '<div class="tp-keyring-tabs" role="tablist">' +
              '<button type="button" role="tab" data-tp-focus-key="tab:devices" aria-selected="' + (tab === 'devices' ? 'true' : 'false') + '" class="tp-keyring-tab ' + (tab === 'devices' ? 'is-active' : '') + '" onclick="switchTpV1KeyringTabClient(\\'devices\\')">' + uiIcoClient("phone", "ui-ico-xs") + '<span>Geräte (' + _tpV1ModalState.myDevices.length + '/' + _tpV1ModalState.maxDevices + ')</span></button>' +
              '<button type="button" role="tab" data-tp-focus-key="tab:pair_phone" aria-selected="' + (tab === 'pair_phone' ? 'true' : 'false') + '" class="tp-keyring-tab ' + (tab === 'pair_phone' ? 'is-active' : '') + '" onclick="switchTpV1KeyringTabClient(\\'pair_phone\\')">' + uiIcoClient("tv", "ui-ico-xs") + '<span>TV freigeben</span></button>' +
              '<button type="button" role="tab" data-tp-focus-key="tab:pair_tv" aria-selected="' + (tab === 'pair_tv' ? 'true' : 'false') + '" class="tp-keyring-tab ' + (tab === 'pair_tv' ? 'is-active' : '') + '" onclick="switchTpV1KeyringTabClient(\\'pair_tv\\')">' + uiIcoClient("link", "ui-ico-xs") + '<span>Code erzeugen</span></button>' +
              '<button type="button" role="tab" data-tp-focus-key="tab:recovery" aria-selected="' + (tab === 'recovery' ? 'true' : 'false') + '" class="tp-keyring-tab ' + (tab === 'recovery' ? 'is-active' : '') + '" onclick="switchTpV1KeyringTabClient(\\'recovery\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>Backup</span></button>' +
            '</div>' +

            (statusMsgText ? (
              '<div class="tp-keyring-status-banner ' + statusBannerTone + '">' +
                esc(statusMsgText) +
              '</div>'
            ) : '') +

            (tab === "devices" ? (
              '<div style="display:flex;flex-direction:column;gap:10px">' +
                '<div class="tp-overlay-guide" style="margin-bottom:0">' +
                  'Bis zu <b>' + _tpV1ModalState.maxDevices + ' aktive Geräte</b> gleichzeitig nutzbar · Verbleibende Geräte-Wechsel in diesem 30-Tage-Zeitraum: <b>' + _tpV1ModalState.remainingRevocations + '</b>.' +
                '</div>' +
                (_tpV1ModalState.loading ? (
                  '<div class="tp-keyring-empty">Lade registrierte Geräte…</div>'
                ) : _tpV1ModalState.myDevices.length === 0 ? (
                  '<div class="tp-keyring-empty">Noch keine registrierten Geräte vorhanden. Kopple einen Fernseher oder melde dich an.</div>'
                ) : (
                  _tpV1ModalState.myDevices.map(d =>
                    '<div class="tp-v1-device-card">' +
                      '<div style="min-width:0;flex:1">' +
                        '<div class="ui-inline" style="font-size:13px;font-weight:800;color:var(--text);gap:6px">' +
                          uiIcoClient(d.platform === 'android_tv' ? "tv" : "phone", "ui-ico-xs") +
                          '<span>' + esc(d.device_name || d.platform) + '</span>' +
                          (d.is_current ? '<span class="tp-overlay-badge is-ok" style="padding:1px 7px;font-size:10.5px">Dieses Gerät</span>' : '') +
                        '</div>' +
                        '<div style="font-size:11px;color:var(--muted);margin-top:3px">ID: <code>' + esc(d.device_id) + '</code> · Zuletzt aktiv: ' + (d.last_seen_at ? new Date(Number(d.last_seen_at)).toLocaleString('de-DE') : '–') + '</div>' +
                      '</div>' +
                      (!d.is_current ? (
                        '<button type="button" class="btn danger" style="font-size:11.5px;padding:6px 10px" onclick="removeTpV1DeviceClient(\\'' + escJs(d.device_id) + '\\')">' + uiIcoClient("trash", "ui-ico-xs") + '<span>Entfernen</span></button>'
                      ) : '') +
                    '</div>'
                  ).join("")
                )) +
              '</div>'
            ) : tab === "pair_phone" ? (
              '<div style="display:flex;flex-direction:column;gap:12px">' +
                '<div class="tp-overlay-guide" style="margin-bottom:0">' +
                  '<b>Sichere 2-Geräte-Freigabe (V1.4):</b> Scanne den QR-Code auf deinem 2. Gerät (in Telegram) oder klicke dort auf <b>Link kopieren</b> und füge den vollständigen Kopplungs-Link (<code>#c=…&amp;p=…</code>) hier ein. Danach vergleichst du den <b>5-stelligen SAS-Code</b>.' +
                '</div>' +
                (window.TelePortNative && typeof window.TelePortNative.openNativeApprovePairingDialog === "function" && !(document.body && document.body.getAttribute("data-device") === "tv") ? (
                  '<div class="tp-keyring-section is-emerald" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.4;flex:1;min-width:190px"><b>Android-Tresor erkannt:</b> Schlüssel liegen sicher im nativen Hardware-KeyStore. Gib deinen Fire TV oder ein 2. Gerät direkt nativ frei.</div>' +
                    '<button type="button" class="btn green" onclick="window.TelePortNative.openNativeApprovePairingDialog()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Nativ über Tresor freigeben</span></button>' +
                  '</div>'
                ) : '') +
                '<div class="tp-keyring-section is-sky">' +
                  '<label class="tp-overlay-label" for="tpV1PhonePairCodeInp">Kopplungs-Link (#c=…&amp;p=…) vom 2. Gerät</label>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<input id="tpV1PhonePairCodeInp" class="tma-input" type="text" autocomplete="off" spellcheck="false" placeholder="https://…#c=K7M9P2X4&amp;p=… (Link vom 2. Gerät einfügen)" maxlength="1024" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();runTpV1PhoneLookupClient();}" style="flex:1;min-width:190px;padding:9px 12px;font-family:monospace;font-size:12.5px" />' +
                    '<button type="button" class="btn blue" onclick="runTpV1PhoneLookupClient()">' + uiIcoClient("search", "ui-ico-xs") + '<span>Link prüfen</span></button>' +
                    '<button type="button" class="btn green" onclick="scanTpV1QrWithTelegramClient()">' + uiIcoClient("phone", "ui-ico-xs") + '<span>QR scannen</span></button>' +
                  '</div>' +
                '</div>' +
                (lk ? (
                  '<div class="tp-keyring-sas-card">' +
                    '<div class="ui-inline" style="font-size:13px;font-weight:800;color:#34d399">' + uiIcoClient("check", "ui-ico-sm") + '<span>Ed25519-Gerätesignatur verifiziert: ' + esc(lk.device_name) + '</span></div>' +
                    '<div style="font-size:12.5px;color:var(--text);font-weight:700;text-align:center">Stimmt dieser 5-stellige Sicherheitscode mit deinem 2. Gerät überein?</div>' +
                    '<div class="tp-v1-sas-code-box">' + esc(lk.sas_code) + '</div>' +
                    '<div class="tp-overlay-actions" style="justify-content:center;margin-top:4px">' +
                      '<button type="button" class="btn green" style="padding:9px 16px;font-size:13px" onclick="confirmTpV1SasAndCommitClient()">' + uiIcoClient("check", "ui-ico-sm") + '<span>Ja, Schlüssel übertragen</span></button>' +
                      '<button type="button" class="btn danger" onclick="_tpV1ModalState.phoneLookupResult=null;renderTeleportV1KeyringModalDom({focusKey:\\'tab:pair_phone\\'})">' + uiIcoClient("x", "ui-ico-sm") + '<span>Abbrechen</span></button>' +
                    '</div>' +
                  '</div>'
                ) : '') +
              '</div>'
            ) : tab === "pair_tv" ? (
              '<div style="display:flex;flex-direction:column;gap:12px">' +
                (!tvSt ? (
                  '<div class="tp-keyring-empty">Erzeuge 8-stelligen Kopplungscode…</div>'
                ) : (
                  '<div class="tp-keyring-section is-sky" style="text-align:center">' +
                    '<div style="font-size:12.5px;color:var(--muted);line-height:1.45">Öffne auf deinem Hauptgerät <b>Keyring → TV freigeben</b>, scanne diesen QR-Code oder füge den vollständigen Kopplungs-Link unten ein:</div>' +
                    (tvSt.qr_url && typeof window.generateLocalQrSvgClient === "function" && (tvSt.status === "pending" || tvSt.status === "sas_ready") ? (
                      '<div style="display:flex;justify-content:center;margin:8px 0"><div class="tp-onboard-qr-box">' + window.generateLocalQrSvgClient(tvSt.qr_url) + '</div></div>'
                    ) : '') +
                    '<div class="tp-v1-sas-code-box">' + esc(tvSt.pairing_code) + '</div>' +
                    '<div class="tp-keyring-url-row">' +
                      '<span class="tp-keyring-url-text">' + esc(tvSt.qr_url) + '</span>' +
                      '<button type="button" class="btn" style="padding:5px 10px;font-size:11.5px;flex-shrink:0" onclick="copyTpV1ActivePairingLinkClient()">Link kopieren</button>' +
                    '</div>' +
                    (tvSt.status === "sas_ready" && tvSt.sas_code ? (
                      '<div class="tp-keyring-sas-card is-amber" style="margin-top:4px">' +
                        '<div style="font-size:13px;font-weight:800;color:#fbbf24">5-stelliger Sicherheitscode (SAS) – bitte auf dem Handy bestätigen:</div>' +
                        '<div class="tp-v1-sas-code-box">' + esc(tvSt.sas_code) + '</div>' +
                      '</div>'
                    ) : (
                      '<div style="display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;padding-top:4px">' +
                        '<span class="tp-overlay-badge ' + (tvSt.status === "approved" ? "is-ok" : "") + '"><span class="tp-status-dot ' + (tvSt.status === "approved" ? "is-ok" : "is-warn") + '"></span><span>' + esc(tvStatusLabel) + '</span></span>' +
                        '<button type="button" class="btn" style="padding:5px 10px;font-size:11.5px" onclick="startTpV1TvPairingModeClient()">Neuen Code erzeugen</button>' +
                      '</div>'
                    )) +
                  '</div>'
                )) +
              '</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:12px">' +
                '<div class="tp-overlay-guide" style="margin-bottom:0">' +
                  '<b>Ende-zu-Ende-verschlüsseltes Schlüssel-Backup (0x02):</b> Sichert deine <code>Live-App-Keys</code>, deinen <code>User-Private-Key</code>, den gepinnten Admin-Key sowie <code>beacon_chat_id</code> &amp; eigene API-Daten mit <code>PBKDF2</code> (600.000 Iter.) + <code>HKDF/kcommit</code> + <code>AES-256-GCM</code> (1-KiB-Padding) für einen 0-Worker-Kaltstart.' +
                '</div>' +
                '<div class="tp-keyring-section is-sky">' +
                  '<div class="tp-keyring-section-title" style="color:#38bdf8">' + uiIcoClient("save", "ui-ico-xs") + '<span>Recovery-Code exportieren</span></div>' +
                  '<input id="tpV1RecoveryPassInp" class="tma-input" type="password" autocomplete="new-password" spellcheck="false" placeholder="Backup-Passwort wählen (mind. 10 Zeichen)..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();exportTpV1RecoveryCodeClient();}" style="padding:8px 10px;font-size:12.5px" />' +
                  '<label style="display:flex;align-items:center;gap:7px;font-size:12px;color:' + (hasCloudStorage ? 'var(--text)' : 'var(--muted)') + ';cursor:' + (hasCloudStorage ? 'pointer' : 'not-allowed') + '">' +
                    '<input id="tpV1RecoveryCloudSyncChk" type="checkbox" ' + (hasCloudStorage ? '' : 'disabled') + ' /> <span>' + (hasCloudStorage ? 'Zusätzlich verschlüsselt in Telegram CloudStorage sichern (ohne user_psk)' : 'Telegram CloudStorage nur innerhalb der Telegram-App verfügbar') + '</span>' +
                  '</label>' +
                  '<div class="tp-overlay-actions" style="justify-content:flex-start;margin-top:2px">' +
                    '<button type="button" class="btn green" onclick="exportTpV1RecoveryCodeClient()">' + uiIcoClient("lock", "ui-ico-xs") + '<span>Recovery-Code erzeugen</span></button>' +
                    (_tpV1ModalState.exportedRecoveryCode ? (
                      '<button type="button" class="btn" onclick="copyTpV1TextClient(document.getElementById(\\'tpV1ExportedRecoveryOut\\')?.value||\\'\\',\\'Recovery-Code\\')">Code kopieren</button>'
                    ) : '') +
                  '</div>' +
                  (_tpV1ModalState.exportedRecoveryCode ? (
                    '<textarea id="tpV1ExportedRecoveryOut" readonly autocomplete="off" spellcheck="false" class="tma-input" style="width:100%;height:74px;font-family:monospace;font-size:11px;padding:8px" onclick="this.select()">' + esc(_tpV1ModalState.exportedRecoveryCode) + '</textarea>'
                  ) : '') +
                '</div>' +
                '<div class="tp-keyring-section is-emerald">' +
                  '<div class="tp-keyring-section-title" style="color:#34d399">' + uiIcoClient("key", "ui-ico-xs") + '<span>Recovery-Code importieren (0-Worker-Kaltstart)</span></div>' +
                  '<textarea id="tpV1RecoveryImportCodeInp" autocomplete="off" spellcheck="false" class="tma-input" placeholder="TPR1-..." style="width:100%;height:64px;font-family:monospace;font-size:11px;padding:8px"></textarea>' +
                  '<input id="tpV1RecoveryImportPassInp" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="Backup-Passwort zum Entschlüsseln..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();importTpV1RecoveryCodeClient();}" style="padding:8px 10px;font-size:12.5px" />' +
                  '<div class="tp-overlay-actions" style="justify-content:flex-start;margin-top:2px">' +
                    '<button type="button" class="btn blue" onclick="importTpV1RecoveryCodeClient()">' + uiIcoClient("unlock", "ui-ico-xs") + '<span>Schlüssel-Backup importieren</span></button>' +
                  '</div>' +
                '</div>' +
                '<div class="tp-keyring-section is-sky">' +
                  '<div class="tp-keyring-section-title" style="color:#38bdf8">' + uiIcoClient("lock", "ui-ico-xs") + '<span>Live-App-Key direkt importieren (Zero-Knowledge)</span></div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                    '<input id="tpV1ManualLiveKeyInp" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="256-Bit Live-App-Key (43 Base64URL- oder 64 Hex-Zeichen)..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();importTpV1ManualLiveAppKeyClient();}" style="flex:1;min-width:200px;font-family:monospace;font-size:11.5px;padding:8px 10px" />' +
                    '<input id="tpV1ManualLiveKeyVerInp" class="tma-input" type="number" min="1" max="1000" step="1" value="' + Number(meta.highest_seen_key_version || 1) + '" title="Key-Version" style="width:76px;font-size:12px;padding:8px 10px" />' +
                  '</div>' +
                  '<div style="font-size:11px;color:var(--muted)">Bleibt ausschließlich im lokalen Browser-Tresor (0 Netzwerk-Transfer) und startet sofort den Katalog-Sync.' + (isNativeBridge ? ' Hinweis: In der Android-APK verwaltet der native Hardware-Keystore die Film-Schlüssel getrennt von der WebView.' : '') + '</div>' +
                  '<div class="tp-overlay-actions" style="justify-content:flex-start;margin-top:2px">' +
                    '<button type="button" class="btn green" onclick="importTpV1ManualLiveAppKeyClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Live-App-Key speichern &amp; Katalog laden</span></button>' +
                  '</div>' +
                '</div>' +
              '</div>'
            )) +

            '<div class="tp-keyring-footer">' +
              '<button type="button" id="tpV1KeyringTgApiBtn" class="btn" style="font-size:11.5px;padding:6px 11px" onclick="const _prevKTrig=(typeof _tpV1ModalTriggerEl!==\\'undefined\\'?_tpV1ModalTriggerEl:null);closeTeleportV1KeyringModalClient(false);if(typeof openAccountModal===\\'function\\'){if(_prevKTrig&&typeof _lastAccountModalTriggerEl!==\\'undefined\\')_lastAccountModalTriggerEl=_prevKTrig;state.loginModalTab=\\'telegram\\';state.accountTgApiOpen=true;openAccountModal();}">' + uiIcoClient("settings", "ui-ico-xs") + '<span>Telegram API (api_id / api_hash)</span></button>' +
              '<button type="button" id="tpV1KeyringDoneBtn" class="btn close-slate" style="font-size:11.5px;padding:6px 12px" onclick="closeTeleportV1KeyringModalClient(true)">Fertig</button>' +
            '</div>' +
          '</div>');

        const nextCardEl = overlay.querySelector(".tp-overlay-card");
        if (nextCardEl && prevScrollTop > 0 && !opts.focusKey) {
          nextCardEl.scrollTop = prevScrollTop;
        }
        if (typeof invalidateSpatialVisibleFocusablesCache === "function") {
          invalidateSpatialVisibleFocusablesCache();
        }
        const hasDialogAbove = Boolean(document.getElementById("customDialogRoot")?.firstElementChild);
        if (!hasDialogAbove && (shouldAutoFocus || hadFocusInsideOverlay || Boolean(opts.focusKey))) {
          setTimeout(() => {
            if (!_tpV1ModalOpen || !document.body.contains(overlay)) return;
            if (document.getElementById("customDialogRoot")?.firstElementChild) return;
            const targetEl =
              (preservedFocusKey && overlay.querySelector('[data-tp-focus-key="' + preservedFocusKey + '"]')) ||
              (preservedFocusId && document.getElementById(preservedFocusId)) ||
              overlay.querySelector(".tp-keyring-tab.is-active, #tpV1KeyringCloseBtn");
            if (!targetEl) return;
            const useSpatial = typeof jumpSpatialFocus === "function" && (
              typeof shouldUseAutoSpatialFocusClient === "function"
                ? shouldUseAutoSpatialFocusClient()
                : ((typeof isCurrentDeviceTvModeClient === "function" && isCurrentDeviceTvModeClient()) || (typeof isKeyboardNavActive !== "undefined" && isKeyboardNavActive))
            );
            if (useSpatial) {
              jumpSpatialFocus(targetEl, false);
            } else if (typeof targetEl.focus === "function") {
              try { targetEl.focus({ preventScroll: true }); } catch (_e) {}
            }
          }, 20);
        }
      }

      if (typeof window !== "undefined") {
        window.openTeleportV1KeyringModalClient = openTeleportV1KeyringModalClient;
        window.switchTpV1KeyringTabClient = switchTpV1KeyringTabClient;
        window.closeTeleportV1KeyringModalClient = closeTeleportV1KeyringModalClient;
        window.copyTpV1TextClient = copyTpV1TextClient;
        window.copyTpV1ActivePairingLinkClient = copyTpV1ActivePairingLinkClient;
        window.refreshTpV1MyDevicesClient = refreshTpV1MyDevicesClient;
        window.removeTpV1DeviceClient = removeTpV1DeviceClient;
        window.startTpV1TvPairingModeClient = startTpV1TvPairingModeClient;
        window.runTpV1PhoneLookupClient = runTpV1PhoneLookupClient;
        window.scanTpV1QrWithTelegramClient = scanTpV1QrWithTelegramClient;
        window.confirmTpV1SasAndCommitClient = confirmTpV1SasAndCommitClient;
        window.exportTpV1RecoveryCodeClient = exportTpV1RecoveryCodeClient;
        window.importTpV1RecoveryCodeClient = importTpV1RecoveryCodeClient;
        window.importTpV1ManualLiveAppKeyClient = importTpV1ManualLiveAppKeyClient;
      }

      let tmdbSyncActionInFlight = false;

      function isTmdbSyncWorkerOfflineClient() {
        return Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
      }

      async function startTmdbAuth() {
        if (tmdbSyncActionInFlight) return;
        const st = document.getElementById("tmdbSyncStatus");
        if (isTmdbSyncWorkerOfflineClient()) {
          const msg = "📴 Offline / 0-Worker-Modus: TMDB-Konto-Sync erfordert eine aktive Worker-Verbindung.";
          if (st) st.textContent = msg;
          showHudToast(msg);
          return;
        }
        tmdbSyncActionInFlight = true;
        if (st) st.textContent = "⏳ Erstelle TMDB-Freigabelink...";
        try {
          const r = await apiFetchJson(API_BASE + "/tmdb-sync", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ chatId, action: "create_token" }) });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const msg = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 401) + "): Bitte neu einloggen.";
            if (st) st.textContent = msg;
            showHudToast(msg);
            return;
          }
          if (r && r.ok && r.requestToken) {
            let safeTmdbAuthUrl = "";
            try {
              const parsedTmdbUrl = new URL(String(r.authUrl || "").trim());
              if (
                parsedTmdbUrl.protocol === "https:" &&
                (parsedTmdbUrl.hostname === "www.themoviedb.org" || parsedTmdbUrl.hostname === "themoviedb.org")
              ) {
                safeTmdbAuthUrl = parsedTmdbUrl.href;
              }
            } catch (_urlErr) {}
            if (!safeTmdbAuthUrl) {
              const msg = "⚠️ Ungültiger TMDB-Freigabelink vom Server abgelehnt.";
              if (st) st.textContent = msg;
              showHudToast(msg);
              return;
            }
            state.pendingTmdbToken = r.requestToken;
            if (typeof isRealTelegramMiniAppClient === "function" && isRealTelegramMiniAppClient() && tg && typeof tg.openLink === "function") tg.openLink(safeTmdbAuthUrl);
            else openExternalUrlSafe(safeTmdbAuthUrl);
            await loadSettingsView(true);
            const st2 = document.getElementById("tmdbSyncStatus");
            if (st2) st2.textContent = "👉 Bitte im geöffneten TMDB-Fenster auf 'Approve / Zulassen' tippen und danach auf '✅ 2. Nach Freigabe hier bestätigen' klicken.";
          } else if (st) {
            st.textContent = "⚠️ Fehler: " + (r?.error || "Token konnte nicht erstellt werden.");
          }
        } catch (err) {
          const msg = "⚠️ Netzwerkfehler beim Erstellen des TMDB-Links: " + (err?.message || "unbekannt");
          if (st) st.textContent = msg;
          showHudToast(msg);
        } finally {
          tmdbSyncActionInFlight = false;
        }
      }
      async function completeTmdbAuth() {
        if (tmdbSyncActionInFlight) return;
        const st = document.getElementById("tmdbSyncStatus");
        if (isTmdbSyncWorkerOfflineClient()) {
          const msg = "📴 Offline / 0-Worker-Modus: TMDB-Konto-Sync erfordert eine aktive Worker-Verbindung.";
          if (st) st.textContent = msg;
          showHudToast(msg);
          return;
        }
        tmdbSyncActionInFlight = true;
        if (st) st.textContent = "⏳ Verbinde TMDB-Konto & synchronisiere Merkliste...";
        try {
          const r = await apiFetchJson(API_BASE + "/tmdb-sync", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ chatId, action: "create_session", requestToken: state.pendingTmdbToken }) });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const msg = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 401) + "): Bitte neu einloggen.";
            if (st) st.textContent = msg;
            showHudToast(msg);
            return;
          }
          if (r && r.ok) {
            state.pendingTmdbToken = "";
            await loadSettingsView();
            const st2 = document.getElementById("tmdbSyncStatus");
            if (st2) st2.textContent = "✅ Verbunden! " + (r.syncResult?.importedCount || 0) + " Titel von TMDB importiert & " + (r.syncResult?.pushedCount || 0) + " zu TMDB übertragen.";
          } else if (st) {
            st.textContent = "⚠️ " + (r?.error || "Freigabe wurde auf TMDB noch nicht bestätigt.");
          }
        } catch (err) {
          const msg = "⚠️ Netzwerkfehler beim Verbinden mit TMDB: " + (err?.message || "unbekannt");
          if (st) st.textContent = msg;
          showHudToast(msg);
        } finally {
          tmdbSyncActionInFlight = false;
        }
      }
      async function runTmdbSyncNow() {
        if (tmdbSyncActionInFlight) return;
        const st = document.getElementById("tmdbSyncStatus");
        if (isTmdbSyncWorkerOfflineClient()) {
          const msg = "📴 Offline / 0-Worker-Modus: TMDB-Konto-Sync erfordert eine aktive Worker-Verbindung.";
          if (st) st.textContent = msg;
          showHudToast(msg);
          return;
        }
        tmdbSyncActionInFlight = true;
        if (st) st.textContent = "⏳ Synchronisiere mit TMDB...";
        try {
          const r = await apiFetchJson(API_BASE + "/tmdb-sync", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ chatId, action: "sync_now" }) });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            const msg = "⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 401) + "): Bitte neu einloggen.";
            if (st) st.textContent = msg;
            showHudToast(msg);
            return;
          }
          if (st) {
            st.textContent = (r && r.ok)
              ? ("✅ Sync abgeschlossen: " + Number(r.importedCount || 0) + " neu von TMDB importiert, " + Number(r.pushedCount || 0) + " zu TMDB übertragen.")
              : ("⚠️ " + (r?.error || "Synchronisierung fehlgeschlagen."));
          }
        } catch (err) {
          const msg = "⚠️ Netzwerkfehler bei der TMDB-Synchronisierung: " + (err?.message || "unbekannt");
          if (st) st.textContent = msg;
          showHudToast(msg);
        } finally {
          tmdbSyncActionInFlight = false;
        }
      }
      async function disconnectTmdbSync() {
        if (tmdbSyncActionInFlight) return;
        if (isTmdbSyncWorkerOfflineClient()) {
          const msg = "📴 Offline / 0-Worker-Modus: TMDB-Verbindung kann nur mit aktiver Worker-Verbindung getrennt werden.";
          const st = document.getElementById("tmdbSyncStatus");
          if (st) st.textContent = msg;
          showHudToast(msg);
          return;
        }
        tmdbSyncActionInFlight = true;
        try {
          const r = await apiFetchJson(API_BASE + "/tmdb-sync", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({ chatId, action: "disconnect" }) });
          if (r && (r._httpStatus === 401 || r._httpStatus === 403 || r._authError)) {
            showHudToast("⛔ Zugriff abgelehnt (HTTP " + Number(r._httpStatus || 401) + "): Bitte neu einloggen.");
            return;
          }
          if (!r || !r.ok) {
            showHudToast("⚠️ " + (r?.error || "TMDB-Verbindung konnte nicht getrennt werden."));
            return;
          }
          showHudToast("🔌 TMDB-Verbindung getrennt");
          await loadSettingsView();
        } catch (err) {
          showHudToast("⚠️ Netzwerkfehler beim Trennen von TMDB: " + (err?.message || "unbekannt"));
        } finally {
          tmdbSyncActionInFlight = false;
        }
      }

      function saveCachedAuthUserSnapshot(tok, userObj, hasInit) {
        try {
          if (!tok || !userObj || !userObj.telegramId) {
            localStorage.removeItem("tma_auth_user_v1");
            return;
          }
          localStorage.setItem("tma_auth_user_v1", JSON.stringify({
            tk: String(tok).slice(-16),
            ts: Date.now(),
            hasInitData: Boolean(hasInit),
            user: {
              telegramId: String(userObj.telegramId),
              tgUsername: userObj.tgUsername || "",
              firstName: userObj.firstName || "",
              customUsername: userObj.customUsername || "",
              isVip: Boolean(userObj.isVip),
              isAdmin: Boolean(userObj.isAdmin),
              totpEnabled: Boolean(userObj.totpEnabled),
              hasCustomAccount: Boolean(userObj.hasCustomAccount)
            }
          }));
        } catch (_e) {}
      }
      if (typeof window !== "undefined") {
        window.saveCachedAuthUserSnapshot = saveCachedAuthUserSnapshot;
      }

      function readCachedAuthUserSnapshot(tok) {
        try {
          if (!tok) return null;
          const raw = localStorage.getItem("tma_auth_user_v1");
          if (!raw) return null;
          const parsed = JSON.parse(raw);
          if (!parsed || parsed.tk !== String(tok).slice(-16)) return null;
          if ((Date.now() - Number(parsed.ts || 0)) > 86400000) return null;
          if (!parsed.user || !parsed.user.telegramId) return null;
          return parsed;
        } catch (_e) {
          return null;
        }
      }

      async function initAuthSession() {
        let bgAuthMePromise = null;
        if (typeof window !== "undefined" && window.TelePortKeyring) {
          const inviteFragTask = typeof window.TelePortKeyring.consumeInviteFromUrlFragment === "function"
            ? window.TelePortKeyring.consumeInviteFromUrlFragment().then((fragRes) => {
                if (fragRes && fragRes.imported) {
                  showHudToast("✅ Einladungs-Schlüssel sicher im Tresor gespeichert!");
                } else if (fragRes && fragRes.found && fragRes.error) {
                  showHudToast("⚠️ Einladungs-Link ungültig: " + fragRes.error);
                }
              }).catch((err) => {
                showHudToast("⛔ " + (err?.message || "Einladungs-Schlüssel abgelehnt."));
              })
            : Promise.resolve();
          inviteFragTask.then(() => window.TelePortKeyring.bootstrapAndAuthenticate()).then((_tpBoot) => {
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
            }
            if (typeof window.syncTvReceiverLifecycleClient === "function") {
              try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
            }
            try {
              const rawHash = String(window.location.hash || "").trim();
              if (rawHash && /(?:^#|&)c=/.test(rawHash) && /(?:^#|&)p=/.test(rawHash)) {
                try {
                  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
                } catch (_he) {}
                openTeleportV1KeyringModalClient("pair_phone", rawHash);
                return;
              }
              const pairParam = new URLSearchParams(window.location.search).get("pair");
              if (pairParam && pairParam.trim().length >= 6) {
                openTeleportV1KeyringModalClient("pair_phone", pairParam.trim());
              }
            } catch (_pe) {}
          }).catch(() => {});
        }
        try {
          if (!rawInitData && typeof extractClientTelegramInitData === "function") {
            rawInitData = extractClientTelegramInitData();
          }
          if (!rawLaunchToken && typeof extractClientTelegramLaunchToken === "function") {
            rawLaunchToken = extractClientTelegramLaunchToken();
          }
          let loggedInViaInitOrLaunch = false;
          if (rawInitData || rawLaunchToken) {
            try {
              const r = await apiFetchJson(API_BASE + "/auth/init", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ initData: rawInitData || "", tgLaunch: rawLaunchToken || "" })
              });
              if (r && r.ok && r.user) {
                sessionToken = r.sessionToken || sessionToken;
                try { if (sessionToken) localStorage.setItem("tma_session_token", sessionToken); } catch (e) {}
                saveCachedAuthUserSnapshot(sessionToken, r.user, true);
                window._tmaDeadInitData = "";
                window._tmaDeadLaunchToken = "";
                // initData wurde beim Boot erfolgreich in eine langlebige Session getauscht -> nicht mehr bei späteren Requests mitsenden (verhindert 401 bei langen Film-Sessions)
                if (sessionToken) {
                  rawInitData = "";
                  rawLaunchToken = "";
                }
                state.isAuthenticated = true;
                state.hasInitData = true;
                state.authUser = r.user;
                chatId = String(r.user.telegramId);
                loggedInViaInitOrLaunch = true;
              } else if (r && (r._httpStatus === 401 || r.reasonCode === "INIT_DATA_EXPIRED" || r.reasonCode === "LAUNCH_TOKEN_INVALID")) {
                // Abgelaufene initData/Launch-Tokens nicht weiter mitsenden, stattdessen nahtlos auf 30-Tage-SessionToken (/auth/me) zurückfallen
                if (rawInitData) window._tmaDeadInitData = rawInitData;
                if (rawLaunchToken) window._tmaDeadLaunchToken = rawLaunchToken;
                rawInitData = "";
                rawLaunchToken = "";
              }
            } catch (_initErr) {
              // Bei Netzwerk-/503-Fehler bei /auth/init trotzdem gespeicherten 30-Tage-SessionToken über /auth/me prüfen
            }
          }
          if (!loggedInViaInitOrLaunch && sessionToken) {
            const cachedAuthSnap = readCachedAuthUserSnapshot(sessionToken);
            if (cachedAuthSnap) {
              // Parallel-Boot: Gespeicherte Profildaten sofort nutzen & /auth/me parallel im Hintergrund verifizieren (spart 1 vollen Netzwerk-RTT beim Kaltstart!)
              state.isAuthenticated = true;
              state.hasInitData = Boolean(cachedAuthSnap.hasInitData);
              state.authUser = cachedAuthSnap.user;
              chatId = String(cachedAuthSnap.user.telegramId);
              const verifyingToken = sessionToken;
              bgAuthMePromise = apiFetchJson(API_BASE + "/auth/me").then((r) => {
                if (sessionToken !== verifyingToken) return;
                if (r && r.ok && r.isAuthenticated && r.user) {
                  const prev = state.authUser || {};
                  const profileChanged =
                    String(prev.telegramId || "") !== String(r.user.telegramId || "") ||
                    Boolean(prev.isVip) !== Boolean(r.user.isVip) ||
                    Boolean(prev.isAdmin) !== Boolean(r.user.isAdmin) ||
                    String(prev.customUsername || "") !== String(r.user.customUsername || "") ||
                    String(prev.tgUsername || "") !== String(r.user.tgUsername || "");
                  state.isAuthenticated = true;
                  state.hasInitData = Boolean(r.hasInitData);
                  state.authUser = r.user;
                  chatId = String(r.user.telegramId);
                  saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(r.hasInitData));
                  if (profileChanged) updateSyncBadge();
                } else if (r && (r.ok || r._httpStatus === 401)) {
                  sessionToken = "";
                  try { localStorage.removeItem("tma_session_token"); } catch (e) {}
                  try { localStorage.removeItem("tma_auth_user_v1"); } catch (e) {}
                  state.isAuthenticated = false;
                  state.authUser = null;
                  chatId = "guest";
                  updateSyncBadge();
                }
              }).catch(() => {});
            } else {
              try {
                const r = await apiFetchJson(API_BASE + "/auth/me");
                if (r && r.ok && r.isAuthenticated && r.user) {
                  state.isAuthenticated = true;
                  state.hasInitData = Boolean(r.hasInitData);
                  state.authUser = r.user;
                  chatId = String(r.user.telegramId);
                  saveCachedAuthUserSnapshot(sessionToken, r.user, Boolean(r.hasInitData));
                } else if (r && (r.ok || r._httpStatus === 401)) {
                  sessionToken = "";
                  try { localStorage.removeItem("tma_session_token"); } catch (e) {}
                  try { localStorage.removeItem("tma_auth_user_v1"); } catch (e) {}
                  state.isAuthenticated = false;
                  state.authUser = null;
                  chatId = "guest";
                }
              } catch (_meErr) {
                state.isAuthenticated = false;
                state.authUser = null;
                chatId = "guest";
              }
            }
          } else if (!loggedInViaInitOrLaunch) {
            state.isAuthenticated = false;
            state.authUser = null;
            chatId = "guest";
          }
        } catch (e) {
          state.isAuthenticated = false;
          state.authUser = null;
          chatId = "guest";
        }
        updateSyncBadge();

        // Deep-Link-Parameter vorab prüfen, um überflüssige Startseiten-Abrufe einzusparen
        let startParam = "";
        let openCol = "";
        let openUni = "";
        let openPerson = "";
        let openItem = "";
        try {
          const params = new URLSearchParams(window.location.search);
          startParam = String(tg?.initDataUnsafe?.start_param || params.get("tgWebAppStartParam") || "").trim();
          openCol = params.get("openCol") || (startParam.startsWith("col_") ? startParam.replace("col_", "") : "");
          openUni = params.get("openUni") || (startParam.startsWith("uni_") ? startParam.replace("uni_", "") : "");
          openPerson = params.get("openPerson") || "";
          const directOpenType = params.get("openType") || "";
          const directOpenId = params.get("openId") || "";
          openItem = params.get("openItem")
            || ((directOpenType === "m" || directOpenType === "s") && directOpenId ? (directOpenType + "_" + directOpenId) : "")
            || ((startParam.startsWith("m_") || startParam.startsWith("s_")) ? startParam : "");
        } catch (e) {}

        const hasFullViewDeepLink = Boolean(openCol || openUni || openPerson || startParam === "wishlist" || startParam === "settings");
        const hasItemDeepLink = Boolean(openItem && openItem.includes("_"));

        let deepLinkOpened = false;
        if (hasFullViewDeepLink) {
          deepLinkOpened = true;
          try {
            if (openCol) {
              await openCollectionView(openCol, "year_asc");
            } else if (openUni) {
              await openUniverseView(openUni, "year_asc");
            } else if (openPerson) {
              const pInput = document.getElementById("searchInput");
              if (pInput) pInput.value = openPerson;
              await runSearch(false, openPerson, "person");
            } else if (startParam === "wishlist") {
              await loadWishlist("root");
            } else if (startParam === "settings") {
              await loadSettingsView();
            }
          } catch (e) {}
          if (typeof dismissBootSplashscreen === "function") {
            dismissBootSplashscreen();
          }
        } else if (hasItemDeepLink) {
          const [tCode, tId] = openItem.split("_");
          if ((tCode === "m" || tCode === "s") && tId) {
            deepLinkOpened = true;
            const bgDiscoverPromise = loadDiscover("m", "all", "trend", "pop_desc").catch(() => {});
            try {
              await openDetails(tCode, tId);
            } catch (e) {}
            if (typeof dismissBootSplashscreen === "function") {
              dismissBootSplashscreen();
            }
            await bgDiscoverPromise;
          } else {
            await loadDiscover("m", "all", "trend", "pop_desc");
            if (typeof dismissBootSplashscreen === "function") {
              dismissBootSplashscreen();
            }
          }
        } else {
          await loadDiscover("m", "all", "trend", "pop_desc");
          if (typeof dismissBootSplashscreen === "function") {
            dismissBootSplashscreen();
          }
        }

        if (bgAuthMePromise) {
          try { await bgAuthMePromise; } catch (_e) {}
        }

        // Beim Öffnen der App das Suchfeld bewusst NICHT vorfokussieren, damit die Suchleiste auf Mobile, TV & PC nicht prominent leuchtet
        if (!deepLinkOpened && typeof clearSearchBarFocusStateClient === "function") {
          clearSearchBarFocusStateClient(true, false);
        }
      }
