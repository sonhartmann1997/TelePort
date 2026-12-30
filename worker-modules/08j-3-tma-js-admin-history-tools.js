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
        const localKeyVers = (kr && typeof kr.getAllLiveAppKeysMap === "function")
          ? Array.from(kr.getAllLiveAppKeysMap().keys()).sort((a, b) => a - b)
          : [];
        const fpInfo = (pubKey && kr && typeof kr.getAdminKeyFingerprintInfo === "function")
          ? kr.getAdminKeyFingerprintInfo(pubKey)
          : { publicKeyB64u: pubKey, shortFingerprint: pubKey ? (pubKey.slice(0, 8) + "…" + pubKey.slice(-6)) : "" };
        const rep = _adminTpV1DirReport;
        const sortedVerified = rep && Array.isArray(rep.verifiedDevices)
          ? [...rep.verifiedDevices].sort((a, b) => Number(Boolean(a.has_current_key_envelope)) - Number(Boolean(b.has_current_key_envelope)))
          : [];
        const pendingCnt = rep && Array.isArray(rep.pendingGrantDevices) ? rep.pendingGrantDevices.length : 0;

        return '<div class="panel-box" style="border-color:rgba(168,85,247,0.5)">' +
          '<div class="section-title">' +
            '<span>🔐 Teleport V1 – Admin-Ed25519, TOFU-Geräte-Freigabe & 2-Phasen-Key-Rotation</span>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn blue" onclick="openTeleportV1KeyringModalClient(\\'devices\\')">📱 Meine Geräte & SAS-TV-Kopplung</button>' +
              '<button type="button" class="btn amber" onclick="openTeleportV1KeyringModalClient(\\'recovery\\')">🛡️ Mein Schlüssel-Backup (Recovery-Code)</button>' +
            '</div>' +
          '</div>' +
          '<div class="admin-sub-box" style="margin-bottom:12px;padding:12px;border-color:rgba(56,189,248,0.4)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">' +
              '<div style="font-size:13px;font-weight:800;color:var(--text)">' +
                (isUnlocked ? '🟢 Admin-Ed25519-Key im RAM entsperrt' : '🔒 Admin-Ed25519-Key in IndexedDB (PBKDF2 600.000 Iterationen + AES-256-GCM)') +
              '</div>' +
              '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid ' + (localKeyVers.length > 0 ? 'rgba(16,185,129,0.45);background:rgba(16,185,129,0.12);color:#34d399' : 'rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);color:#fbbf24') + '">' +
                (localKeyVers.length > 0 ? ('✓ Lokale Katalog-Keys: ' + localKeyVers.map(v => 'v' + v).join(', ')) : '⚠️ Noch kein lokaler Katalog-Key geladen') +
              '</span>' +
            '</div>' +
            '<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.5">' +
              'Dein privater Admin-Signaturschlüssel wird ausschließlich Passphrase-verschlüsselt in IndexedDB gespeichert und nach dem Entsperren nur im flüchtigen RAM gehalten. Aktuelle Live-App-Key-Version: <b style="color:#38bdf8">v' + Number(highestKv || 1) + '</b>' +
              (pubKey ? (' • TOFU-Fingerabdruck: <code style="color:#fbbf24">' + esc(fpInfo.shortFingerprint) + '</code> • Public-Key: <code style="color:#10b981">' + esc(pubKey) + '</code> <button type="button" class="btn" style="padding:2px 7px;font-size:10.5px;margin-left:4px" onclick="copyTpV1TextClient(\\'' + escJs(pubKey) + '\\',\\'Admin Public-Key\\')">📋 Kopieren</button>') : '') +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              '<input id="adminTpV1PassphraseInp" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="Admin-Passphrase (mind. 8 Zeichen)..." onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();adminTpV1UnlockKeyClient();}" style="min-width:220px;min-height:40px;padding:7px 10px;font-size:12px" />' +
              '<input id="adminTpV1RawPrivInp" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="Optional: 32B Ed25519 Private-Key (Base64URL / Hex / .env)" style="flex:1;min-width:230px;min-height:40px;padding:7px 10px;font-size:12px;font-family:monospace" />' +
              '<input id="adminTpV1PrivKeyFileInp" type="file" accept=".key,.txt,.json,.env,text/plain,application/json" style="display:none" onchange="handleAdminTpV1PrivKeyFileSelectClient(this)" />' +
              '<button type="button" class="btn" style="min-height:40px" onclick="document.getElementById(\\'adminTpV1PrivKeyFileInp\\')?.click()" title="admin_ed25519_private.key lokal im RAM laden">📄 .key-Datei</button>' +
              '<button type="button" class="btn green" style="min-height:40px" onclick="adminTpV1UnlockKeyClient()">🔓 Aus IndexedDB entsperren</button>' +
              '<button type="button" class="btn purple" style="min-height:40px" onclick="adminTpV1ImportOrGenerateKeyClient()">✨ Key importieren / neu erzeugen</button>' +
              (isUnlocked ? '<button type="button" class="btn danger" style="min-height:40px" onclick="adminTpV1LockKeyRamClient()">🔒 RAM sperren</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="admin-sub-box" style="padding:12px;border-color:rgba(16,185,129,0.4)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
              '<div style="font-size:13px;font-weight:800;color:var(--text)">📋 TOFU-gepinntes Geräteverzeichnis & 2-Phasen-Key-Rotation</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn blue" onclick="adminTpV1LoadDirectoryClient()">🔍 Geräteverzeichnis prüfen (TP_ENC_BIND + TOFU)</button>' +
                '<button type="button" class="btn ' + (pendingCnt > 0 ? 'amber' : 'green') + '" onclick="adminTpV1GrantAllPendingClient()">🔑 ' + (pendingCnt > 0 ? ('Alle offenen freigeben (' + pendingCnt + ')') : '1-Klick-Schlüsselfreigabe (alle offenen Geräte)') + '</button>' +
                '<button type="button" class="btn amber" onclick="adminTpV1RunTwoPhaseRotationClient()">🔄 2-Phasen-Key-Rotation (staged → commit)</button>' +
              '</div>' +
            '</div>' +
            (!rep ? (
              '<div style="font-size:12px;color:var(--muted)">Klicke auf <b>🔍 Geräteverzeichnis prüfen</b>, um alle registrierten Endgeräte kryptografisch gegen <code>TP_ENC_BIND</code> und lokales TOFU-Pinning zu verifizieren.</div>'
            ) : (
              '<div style="display:flex;flex-direction:column;gap:8px">' +
                '<div style="font-size:12px;color:#10b981;font-weight:700">✅ Geprüfte aktive Geräte: ' + rep.verifiedDevices.length + ' • Offene Schlüsselfreigaben: ' + pendingCnt + ' • Server Key-Version: v' + rep.current_key_version + '</div>' +
                (rep.invalidSignatures.length > 0 || rep.tofuMismatches.length > 0 ? (
                  '<div style="padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.5);color:#fca5a5;font-size:12px">' +
                    '🚨 Sicherheitswarnung: ' + rep.invalidSignatures.length + ' ungültige TP_ENC_BIND-Signaturen, ' + rep.tofuMismatches.length + ' TOFU-Key-Pinning-Konflikte!' +
                  '</div>'
                ) : '') +
                sortedVerified.map(d => {
                  const devLabel = typeof normalizeDeviceDisplayNameClient === "function"
                    ? normalizeDeviceDisplayNameClient(d)
                    : (d.device_name || d.platform);
                  const devShortId = typeof formatShortDeviceIdClient === "function"
                    ? formatShortDeviceIdClient(d.device_id)
                    : String(d.device_id || "");
                  const isPending = !d.has_current_key_envelope;
                  return '<div class="tp-v1-device-card" style="' + (isPending ? 'border-color:rgba(245,158,11,0.55);background:rgba(245,158,11,0.06);' : '') + '">' +
                    '<div style="min-width:0;flex:1">' +
                      '<div style="font-size:12.5px;font-weight:800;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                        '<span>' + esc(devLabel) + '</span>' +
                        '<span class="tp-device-card-id">(' + esc(devShortId) + ')</span>' +
                        '<span style="font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px;border:1px solid ' + (isPending ? 'rgba(245,158,11,0.5);background:rgba(245,158,11,0.16);color:#fbbf24' : 'rgba(16,185,129,0.45);background:rgba(16,185,129,0.14);color:#34d399') + '">' +
                          (isPending ? '⏳ Wartet auf Freigabe' : '✓ Schlüssel aktiv') +
                        '</span>' +
                      '</div>' +
                      '<div style="font-size:11px;color:var(--muted)">User-Hash: <code>' + esc(String(d.user_hash).slice(0, 16)) + '…</code> • Rolle: <b>' + esc(d.role) + '</b> • TP_ENC_BIND &amp; TOFU: <span style="color:#10b981">✓ Verifiziert</span></div>' +
                    '</div>' +
                    '<button type="button" class="btn ' + (isPending ? 'amber' : 'green') + '" style="font-size:11px;padding:5px 9px" onclick="adminTpV1GrantUserClient(\\'' + escJs(d.user_hash) + '\\')">' + (isPending ? '🔑 Jetzt freigeben' : '↻ Neu senden') + '</button>' +
                  '</div>';
                }).join("") +
              '</div>'
            )) +
          '</div>' +
        '</div>';
      }

      async function handleAdminTpV1PrivKeyFileSelectClient(inputEl) {
        const f = inputEl && inputEl.files && inputEl.files[0];
        if (inputEl) inputEl.value = "";
        if (!f) return;
        const adm = window.TelePortAdmin || null;
        if (!adm || typeof adm.parseAdminPrivateKeyFileBytes !== "function") {
          showHudToast("⚠️ Datei-Importer für Admin-Keys nicht verfügbar.");
          return;
        }
        if (f.size > 65536) {
          showHudToast("⚠️ Datei zu groß (max. 64 KiB für Schlüssel-Dateien).");
          return;
        }
        let u8 = null;
        try {
          u8 = new Uint8Array(await f.arrayBuffer());
          const b64u = adm.parseAdminPrivateKeyFileBytes(u8);
          if (!b64u) {
            showHudToast("⚠️ Kein gültiger 32-Byte Admin-Ed25519-Key in dieser Datei erkannt.");
            return;
          }
          const rawInp = document.getElementById("adminTpV1RawPrivInp");
          if (rawInp) rawInp.value = b64u;
          const passInp = document.getElementById("adminTpV1PassphraseInp");
          if (passInp) {
            try { passInp.focus(); } catch (_fe) {}
          }
          showHudToast("✅ Admin-Key lokal eingelesen — jetzt Passphrase eingeben & „Key importieren“ klicken.");
        } catch (_err) {
          showHudToast("⚠️ Schlüssel-Datei konnte lokal nicht gelesen werden.");
        } finally {
          if (u8) {
            try { u8.fill(0); } catch (_ze) {}
          }
        }
      }

      async function adminTpV1UnlockKeyClient() {
        const inp = document.getElementById("adminTpV1PassphraseInp");
        const rawInp = document.getElementById("adminTpV1RawPrivInp");
        try {
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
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
          if (inp) inp.value = "";
          if (rawInp) rawInp.value = "";
          setBusyState(false);
        }
      }

      async function adminTpV1ImportOrGenerateKeyClient() {
        const passInp = document.getElementById("adminTpV1PassphraseInp");
        const rawInp = document.getElementById("adminTpV1RawPrivInp");
        try {
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
          const pass = String(passInp?.value || "");
          const rawPriv = String(rawInp?.value || "").trim();
          if (pass.length < 8) {
            showHudToast("⚠️ Passphrase muss mindestens 8 Zeichen lang sein.");
            return;
          }
          if (typeof window.TelePortAdmin.hasEncryptedAdminKeyInIdb === "function" && typeof showCustomConfirm === "function") {
            const hasExisting = await window.TelePortAdmin.hasEncryptedAdminKeyInIdb().catch(() => false);
            if (hasExisting) {
              const confirmMsg = rawPriv
                ? "In diesem Browser ist bereits ein verschlüsselter Admin-Ed25519-Key gespeichert. Möchtest du ihn mit dem angegebenen Private-Key überschreiben?"
                : "⚠️ In diesem Browser ist bereits ein verschlüsselter Admin-Ed25519-Key gespeichert! Ohne Private-Key wird ein komplett NEUER Admin-Key erzeugt und der bisherige lokal überschrieben (alle Nutzer-TOFU-Pins müssten aktualisiert werden). Wirklich neu erzeugen?";
              const confirmed = await showCustomConfirm(confirmMsg, rawPriv ? "🔑 Admin-Key überschreiben?" : "⚠️ Neuen Admin-Key erzeugen?");
              if (!confirmed) {
                return;
              }
            }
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
          if (passInp) passInp.value = "";
          if (rawInp) rawInp.value = "";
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
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
          setBusyState(true, "🔍 Prüfe Geräteverzeichnis (Ed25519 TP_ENC_BIND & lokales TOFU-Pinning)...");
          if (window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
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
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
          setBusyState(true, "🔑 Verschlüssele Live-App-Keys (X25519) für verifizierte Geräte...");
          if (window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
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
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
          setBusyState(true, "🔑 Gebe Live-App-Keys für Mitglied frei...");
          if (window.TelePortAdmin.isAdminKeyUnlockedInRam() && typeof window.TelePortAdmin.ensureGenesisLiveAppKeyV1 === "function") {
            await window.TelePortAdmin.ensureGenesisLiveAppKeyV1();
          }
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
          if (!window.TelePortAdmin) {
            showHudToast("⚠️ Admin-Krypto-Modul noch nicht geladen.");
            return;
          }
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
          _tpV1SmartKeyReveal = false;
          const scrubIds = ["tpV1SmartKeyImportInp", "tpV1RecoveryImportPassInp", "tpV1RecoveryPassInp"];
          for (let i = 0; i < scrubIds.length; i++) {
            const sEl = document.getElementById(scrubIds[i]);
            if (sEl && "value" in sEl) sEl.value = "";
          }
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
        _tpV1SmartKeyReveal = false;
        const scrubIds = ["tpV1SmartKeyImportInp", "tpV1RecoveryImportPassInp", "tpV1RecoveryPassInp"];
        for (let i = 0; i < scrubIds.length; i++) {
          const sEl = document.getElementById(scrubIds[i]);
          if (sEl && "value" in sEl) sEl.value = "";
        }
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

      function resetTpV1ModalStateOnLogoutClient() {
        _tpV1DevicesRefreshReqSeq++;
        _tpV1ModalState.myDevices = [];
        _tpV1ModalState.maxDevices = 4;
        _tpV1ModalState.remainingRevocations = 2;
        _tpV1ModalState.tvPairingState = null;
        _tpV1ModalState.phoneLookupResult = null;
        _tpV1ModalState.exportedRecoveryCode = "";
        _tpV1ModalState.loading = false;
        _tpV1ModalState.statusMsg = "";
        if (_tpV1ModalOpen || document.getElementById("tpV1KeyringModalOverlay")) {
          closeTeleportV1KeyringModalClient(false);
        }
      }
      window.resetTpV1ModalStateOnLogoutClient = resetTpV1ModalStateOnLogoutClient;

      async function refreshTpV1MyDevicesClient() {
        if (!window.TelePortKeyring) return;
        const isLoggedOutNow = Boolean(
          (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) ||
          (!(state && state.isAuthenticated && state.authUser) &&
            !(typeof window.TelePortKeyring.getSessionToken === "function" && window.TelePortKeyring.getSessionToken()))
        );
        if (isLoggedOutNow) {
          _tpV1DevicesRefreshReqSeq++;
          _tpV1ModalState.myDevices = [];
          _tpV1ModalState.loading = false;
          _tpV1ModalState.statusMsg = "ℹ️ Bitte melde dich zuerst an, um deine gekoppelten Geräte zu sehen.";
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "devices") {
            renderTeleportV1KeyringModalDom();
          }
          return;
        }
        const reqSeq = ++_tpV1DevicesRefreshReqSeq;
        _tpV1ModalState.loading = true;
        if (_tpV1ModalOpen && _tpV1ModalState.tab === "devices") {
          renderTeleportV1KeyringModalDom();
        }
        try {
          const res = await window.TelePortKeyring.listMyDevices();
          if (reqSeq !== _tpV1DevicesRefreshReqSeq) return;
          const rawDevices = Array.isArray(res.devices) ? res.devices : [];
          _tpV1ModalState.myDevices = rawDevices
            .filter((d) => d && !d.revoked_at)
            .sort((a, b) => {
              if (a.is_current && !b.is_current) return -1;
              if (!a.is_current && b.is_current) return 1;
              return Number(b.last_seen_at || b.created_at || 0) - Number(a.last_seen_at || a.created_at || 0);
            });
          _tpV1ModalState.maxDevices = res.max_devices || 4;
          _tpV1ModalState.remainingRevocations = res.remaining_revocations_30d ?? 2;
          if (typeof refreshAccountStatusDiagnosisMountClient === "function" && document.getElementById("tpAccountDiagMount")) {
            try { refreshAccountStatusDiagnosisMountClient(); } catch (_de) {}
          }
          if (_tpV1ModalState.myDevices.length === 0 && typeof window.clearDeviceOnboardingConflictClient === "function") {
            try { window.clearDeviceOnboardingConflictClient(); } catch (_ce) {}
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
            }
          }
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
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
          }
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
              const byoNote = st.byo_tg_api_transferred ? " (+ eigene Telegram API-Daten)" : "";
              _tpV1ModalState.statusMsg = "✅ Gerät erfolgreich gekoppelt" + byoNote + "! Synchronisiere Katalog, Weiterschauen & Merkliste…";
              showHudToast("🎉 Gerät gekoppelt" + byoNote + " — Katalog, Weiterschauen & Merkliste werden geladen!");
              if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
              if (typeof updateSyncBadge === "function") updateSyncBadge();
              if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
              if (window.TelePortCatalog) {
                const syncTasks = [];
                if (typeof window.TelePortCatalog.syncCatalogDelta === "function") {
                  syncTasks.push(window.TelePortCatalog.syncCatalogDelta({ forceFull: true }).catch(() => {}));
                } else if (typeof window.TelePortCatalog.bootstrap === "function") {
                  syncTasks.push(window.TelePortCatalog.bootstrap().catch(() => {}));
                }
                if (typeof window.TelePortCatalog.pullUserStateOnce === "function") {
                  syncTasks.push(window.TelePortCatalog.pullUserStateOnce(true).catch(() => {}));
                }
                Promise.all(syncTasks).then(() => {
                  if (typeof updateHeaderVipBadgeClient === "function") updateHeaderVipBadgeClient();
                  if (typeof updateSyncBadge === "function") updateSyncBadge();
                  if (typeof refreshTeleportStatusAmpelBannerClient === "function") refreshTeleportStatusAmpelBannerClient();
                  if (typeof loadDiscover === "function") loadDiscover(state.type, state.genreId, state.mode, state.sort);
                }).catch(() => {});
              }
              if (_tpV1ModalOpen) {
                closeTeleportV1KeyringModalClient(true);
              }
              return;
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
        const misroutedDet = detectTpV1SmartKeyFormatClient(rawVal);
        if (
          misroutedDet &&
          (misroutedDet.kind === "live_app_key" ||
            misroutedDet.kind === "tpkey1" ||
            misroutedDet.kind === "welcome_link" ||
            misroutedDet.kind === "club_card" ||
            misroutedDet.kind === "recovery_code")
        ) {
          if (inp) inp.value = "";
          showHudToast("🔑 " + (misroutedDet.label || "Schlüssel erkannt") + " — wechsle automatisch zu „Schlüssel“…");
          switchTpV1KeyringTabClient("recovery");
          await applyTpV1SmartKeyCandidateClient(rawVal, true);
          return;
        }
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔍 Prüfe Gerätesignatur (TP_ENC_BIND) & berechne 5-stelligen SAS-Code...");
          const lookup = await window.TelePortKeyring.lookupPairingSessionFromPhone(rawVal);
          let hasCustomByo = false;
          try {
            if (window.TelePortVault && typeof window.TelePortVault.getCustomTgApiCredentials === "function") {
              const creds = await window.TelePortVault.getCustomTgApiCredentials();
              hasCustomByo = Boolean(creds && Number(creds.custom_tg_api_id) > 0 && String(creds.custom_tg_api_hash || "").trim().length === 32);
            }
          } catch (_byoChkErr) {}
          if (!_tpV1ModalOpen) return;
          _tpV1ModalState.phoneLookupResult = lookup;
          _tpV1ModalState.phoneHasCustomByoCreds = hasCustomByo;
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
          tg.showScanQrPopup({ text: "Scanne TelePort Schlüssel-, Einladungs- oder TV-QR-Code" }, (scannedText) => {
            if (scannedText) {
              try { tg.closeScanQrPopup(); } catch (_e) {}
              const cleanScan = String(scannedText || "").trim();
              const scanDet = detectTpV1SmartKeyFormatClient(cleanScan);
              if (scanDet && scanDet.kind === "tpkey1" && window.TelePortKeyring && typeof window.TelePortKeyring.importInviteBundleTpKey1 === "function") {
                window.TelePortKeyring.importInviteBundleTpKey1(cleanScan, { autoBootstrap: true }).then(async (invRes) => {
                  if (!invRes || !invRes.ok) {
                    if (typeof window.handleDeviceOnboardingBootstrapConflictClient === "function") {
                      window.handleDeviceOnboardingBootstrapConflictClient(invRes || { errorCode: "BOOTSTRAP_FAILED", httpStatus: 0, message: "Geräte-Registrierung fehlgeschlagen." });
                    }
                    const warnMsg = String(invRes?.message || "Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.");
                    showHudToast("⚠️ " + warnMsg);
                    if (_tpV1ModalOpen && (invRes?.errorCode === "BOOTSTRAP_ALREADY_COMPLETED" || invRes?.httpStatus === 409)) {
                      _tpV1ModalState.tab = "devices";
                      _tpV1ModalState.statusMsg = "⚠️ " + warnMsg + " Entferne hier dein altes Gerät oder schließe das Fenster für Option 1.";
                      renderTeleportV1KeyringModalDom();
                      refreshTpV1MyDevicesClient();
                    }
                    return;
                  }
                  if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                    try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
                  }
                  if (invRes.hasLiveAppKey) {
                    const verifyRes = typeof window.verifyCatalogAfterKeyImportClient === "function"
                      ? await window.verifyCatalogAfterKeyImportClient({ forceVerify: false })
                      : { status: "skipped", totalLocal: 0 };
                    const okMsg = verifyRes.totalLocal > 0
                      ? ("Schlüssel verifiziert — " + verifyRes.totalLocal + " Titel entschlüsselt!")
                      : (invRes.message || "Einladungs-Schlüssel gespeichert.");
                    showHudToast("✅ " + okMsg);
                    if (_tpV1ModalOpen) {
                      closeTeleportV1KeyringModalClient(true);
                    }
                  } else {
                    showHudToast("⏳ " + (invRes.message || "Gerät angemeldet — warte auf Freigabe."));
                  }
                }).catch((err) => {
                  if (typeof window.handleTelePortTofuSecurityErrorClient === "function" && window.handleTelePortTofuSecurityErrorClient(err, { context: "qr_scan" })) {
                    return;
                  }
                  showHudToast("⛔ " + (err?.message || "Ungültiger Einladungs-QR."));
                });
                return true;
              }
              if (scanDet && (scanDet.kind === "welcome_link" || scanDet.kind === "club_card" || scanDet.kind === "live_app_key" || scanDet.kind === "recovery_code")) {
                if (_tpV1ModalOpen && _tpV1ModalState.tab !== "recovery") {
                  switchTpV1KeyringTabClient("recovery");
                }
                const smartInp = document.getElementById("tpV1SmartKeyImportInp");
                if (smartInp) {
                  smartInp.value = cleanScan;
                  onTpV1SmartKeyInputChangeClient();
                }
                if (scanDet.requiresPassphrase) {
                  showHudToast("🔐 Backup-QR erkannt — bitte Backup-Passwort eingeben.");
                  const passInp = document.getElementById("tpV1RecoveryImportPassInp");
                  if (passInp) {
                    try { passInp.focus(); } catch (_fe) {}
                  }
                } else {
                  void importTpV1SmartKeyClient(cleanScan);
                }
                return true;
              }
              if (_tpV1ModalOpen && _tpV1ModalState.tab !== "pair_phone") {
                switchTpV1KeyringTabClient("pair_phone");
              }
              runTpV1PhoneLookupClient(cleanScan);
              return true;
            }
            return false;
          });
        } else {
          showHudToast("ℹ️ QR-Scanner nur in der Telegram Mobile App verfügbar – bitte Code oder Link direkt einfügen.");
        }
      }

      async function confirmTpV1SasAndCommitClient() {
        if (!window.TelePortKeyring || !_tpV1ModalState.phoneLookupResult || _tpV1ActionInFlight) return;
        const byoChk = document.getElementById("tpV1ApproveByoTransferChk");
        const includeByo = Boolean(byoChk && byoChk.checked);
        _tpV1ActionInFlight = true;
        try {
          setBusyState(true, "🔐 Verschlüssele Live-App-Keys & User-Private-Key per X25519 für das 2. Gerät...");
          const commitRes = await window.TelePortKeyring.commitPairingSessionFromPhone(
            _tpV1ModalState.phoneLookupResult,
            { includeByoTgApiCredentials: includeByo }
          );
          _tpV1ModalState.phoneLookupResult = null;
          _tpV1ModalState.phoneHasCustomByoCreds = false;
          const byoTransferred = Boolean(commitRes && commitRes.byo_tg_api_transferred);
          showHudToast(byoTransferred ? "🎉 Gerät verbunden & BYO-API-Daten verschlüsselt übertragen!" : "🎉 Gerät erfolgreich verbunden!");
          if (_tpV1ModalOpen) {
            _tpV1ModalState.statusMsg = byoTransferred
              ? "✅ Gerät erfolgreich freigegeben! Alle Schlüssel & BYO-Telegram-API-Daten wurden Ende-zu-Ende-verschlüsselt übertragen."
              : "✅ Gerät erfolgreich freigegeben! Alle Schlüssel wurden Ende-zu-Ende-verschlüsselt übertragen.";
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

      function toggleTpV1PassFieldMaskClient(inputId, btnEl) {
        const inp = document.getElementById(inputId);
        if (!inp) return;
        const nextShow = inp.type === "password";
        inp.type = nextShow ? "text" : "password";
        if (btnEl) {
          btnEl.textContent = nextShow ? "🙈" : "👁";
          btnEl.title = nextShow ? "Passwort verbergen" : "Passwort anzeigen";
          btnEl.setAttribute("aria-label", btnEl.title);
        }
      }

      function onTpV1RecoveryPassInputClient(inpEl) {
        const hintEl = document.getElementById("tpV1RecoveryPassStrengthHint");
        if (!hintEl) return;
        const val = String(inpEl ? inpEl.value : "");
        const len = val.trim().length;
        if (!len) {
          hintEl.textContent = "";
          hintEl.style.display = "none";
          return;
        }
        if (len < 10) {
          hintEl.textContent = "⚠ Noch " + (10 - len) + " Zeichen bis Minimum (10)";
          hintEl.className = "tp-k3-detected-chip is-warn";
          hintEl.style.display = "inline-flex";
        } else if (len < 16) {
          hintEl.textContent = "✓ Gültiges Backup-Passwort (" + len + " Zeichen)";
          hintEl.className = "tp-k3-detected-chip";
          hintEl.style.display = "inline-flex";
        } else {
          hintEl.textContent = "✓ Sehr starkes Backup-Passwort (" + len + " Zeichen)";
          hintEl.className = "tp-k3-detected-chip";
          hintEl.style.display = "inline-flex";
        }
      }

      function downloadTpV1RecoveryFileClient() {
        const code = String(document.getElementById("tpV1ExportedRecoveryOut")?.value || _tpV1ModalState.exportedRecoveryCode || "").trim();
        if (!code || !/^TPR1-/i.test(code)) {
          showHudToast("⚠️ Bitte zuerst einen Recovery-Code erzeugen.");
          return;
        }
        try {
          const isoDate = new Date().toISOString().slice(0, 10);
          const fileBody =
            "# TelePort Verschlüsseltes Schlüssel-Backup (AES-256-GCM 0x02)\\n" +
            "# Erstellt: " + isoDate + "\\n" +
            "# Zum Wiederherstellen einfach diese Datei in TelePort per Drag & Drop ablegen oder über „Datei“ wählen.\\n\\n" +
            code + "\\n";
          const blob = new Blob([fileBody], { type: "text/plain;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "teleport-recovery-" + isoDate + ".txt";
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => {
            try { URL.revokeObjectURL(url); } catch (_re) {}
          }, 1000);
          showHudToast("📄 Verschlüsselte Backup-Datei lokal gespeichert!");
        } catch (_err) {
          showHudToast("⚠️ Datei-Download nicht verfügbar — bitte „Code kopieren“ nutzen.");
        }
      }

      let _tpV1SmartKeyReveal = false;

      function detectTpV1SmartKeyFormatClient(rawVal) {
        const clean = String(rawVal || "").trim();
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
        return { kind: "unknown", label: "", requiresPassphrase: false };
      }

      function updateTpV1SmartKeyStepStatusClient(text) {
        const stepEl = document.getElementById("tpV1SmartKeyStepStatus");
        if (!stepEl) return;
        const clean = String(text || "").trim();
        stepEl.textContent = clean;
        stepEl.style.display = clean ? "inline-flex" : "none";
      }

      function syncTpV1SmartKeyMaskUiClient(det) {
        const keyInp = document.getElementById("tpV1SmartKeyImportInp");
        const eyeBtn = document.getElementById("tpV1SmartKeyEyeBtn");
        const isSensitive = typeof window.isK3SensitiveKindClient === "function"
          ? window.isK3SensitiveKindClient(det && det.kind)
          : Boolean(det && (det.kind === "live_app_key" || det.kind === "tpkey1" || det.kind === "recovery_code"));
        const shouldMask = isSensitive && !_tpV1SmartKeyReveal;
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

      function toggleTpV1SmartKeyMaskClient() {
        _tpV1SmartKeyReveal = !_tpV1SmartKeyReveal;
        const keyInp = document.getElementById("tpV1SmartKeyImportInp");
        const det = detectTpV1SmartKeyFormatClient(keyInp?.value || "");
        syncTpV1SmartKeyMaskUiClient(det);
      }

      function onTpV1SmartKeyInputChangeClient() {
        const keyInp = document.getElementById("tpV1SmartKeyImportInp");
        const chipEl = document.getElementById("tpV1SmartKeyDetectedChip");
        const passWrap = document.getElementById("tpV1SmartKeyPassWrap");
        const verWrap = document.getElementById("tpV1SmartKeyVerWrap");
        const verInp = document.getElementById("tpV1ManualLiveKeyVerInp");
        const submitLbl = document.getElementById("tpV1SmartKeySubmitBtnLabel");
        const raw = String(keyInp?.value || "").trim();
        const det = detectTpV1SmartKeyFormatClient(raw);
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
        if (passWrap) {
          passWrap.style.display = det && det.requiresPassphrase ? "flex" : "none";
        }
        if (verWrap) {
          verWrap.style.display = det && det.kind === "live_app_key" ? "block" : "none";
        }
        if (verInp && det && det.kind === "live_app_key" && det.keyVersionHint && det.keyVersionHint >= 1) {
          verInp.value = String(det.keyVersionHint);
        }
        if (submitLbl) {
          submitLbl.textContent = typeof window.getK3SmartSubmitLabelClient === "function"
            ? window.getK3SmartSubmitLabelClient(det)
            : "Schlüssel importieren & prüfen";
        }
        syncTpV1SmartKeyMaskUiClient(det);
        return det;
      }

      async function applyTpV1SmartKeyCandidateClient(rawText, autoSubmitIfReady) {
        const keyInp = document.getElementById("tpV1SmartKeyImportInp");
        const clean = String(rawText || "").trim();
        if (!clean) return;
        if (keyInp) keyInp.value = clean;
        const det = onTpV1SmartKeyInputChangeClient();
        if (det && det.requiresPassphrase) {
          const passInp = document.getElementById("tpV1RecoveryImportPassInp");
          if (passInp) {
            try { passInp.focus(); } catch (_fe) {}
          }
          showHudToast("🔐 Backup erkannt — bitte Backup-Passwort eingeben.");
          return;
        }
        if (autoSubmitIfReady && det && det.kind && det.kind !== "empty" && det.kind !== "unknown" && det.kind !== "access_code_16") {
          await importTpV1SmartKeyClient(clean);
          return;
        }
        showHudToast(det && det.label ? ("✓ " + det.label) : "Code eingefügt ✓");
      }

      async function handleTpV1SmartKeyFileClient(file) {
        if (!file || _tpV1ActionInFlight) return;
        if (typeof window.readKeyImportFileClient !== "function") {
          showHudToast("⚠️ Lokaler Datei-Importer ist noch nicht bereit.");
          return;
        }
        const res = await window.readKeyImportFileClient(file);
        if (!res || !res.ok) {
          const errMsg = (res && res.error) || "Datei konnte nicht importiert werden.";
          showHudToast("⚠️ " + errMsg);
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⚠️ " + errMsg;
            renderTeleportV1KeyringModalDom();
          }
          return;
        }
        await applyTpV1SmartKeyCandidateClient(res.text, true);
      }

      function handleTpV1SmartKeyFileSelectClient(inputEl) {
        const f = inputEl && inputEl.files && inputEl.files[0];
        if (inputEl) inputEl.value = "";
        if (f) void handleTpV1SmartKeyFileClient(f);
      }

      function handleTpV1SmartKeyDragOverClient(ev, zoneEl) {
        if (ev) ev.preventDefault();
        if (zoneEl) zoneEl.classList.add("is-dragover");
      }

      function handleTpV1SmartKeyDragLeaveClient(zoneEl) {
        if (zoneEl) zoneEl.classList.remove("is-dragover");
      }

      function handleTpV1SmartKeyDropClient(ev, zoneEl) {
        if (ev) ev.preventDefault();
        if (zoneEl) zoneEl.classList.remove("is-dragover");
        const dt = ev && ev.dataTransfer;
        if (!dt) return;
        if (dt.files && dt.files[0]) {
          void handleTpV1SmartKeyFileClient(dt.files[0]);
          return;
        }
        const droppedText = dt.getData && dt.getData("text/plain");
        if (droppedText && String(droppedText).trim()) {
          void applyTpV1SmartKeyCandidateClient(droppedText, false);
        }
      }

      async function pasteTpV1SmartKeyClient() {
        if (_tpV1ActionInFlight) return;
        const keyInp = document.getElementById("tpV1SmartKeyImportInp");
        let clipText = "";
        try {
          if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
            clipText = String((await navigator.clipboard.readText()) || "").trim();
          }
        } catch (_e) {
          clipText = "";
        }
        if (!clipText) {
          if (keyInp) {
            try { keyInp.focus(); } catch (_fe) {}
          }
          showHudToast("ℹ️ Zwischenablage nicht freigegeben – bitte Schlüssel direkt ins Feld einfügen.");
          return;
        }
        await applyTpV1SmartKeyCandidateClient(clipText, true);
      }

      async function importTpV1SmartKeyClient(directRawValue) {
        if (!window.TelePortKeyring || _tpV1ActionInFlight) return;
        const keyInp = document.getElementById("tpV1SmartKeyImportInp") || document.getElementById("tpV1ManualLiveKeyInp") || document.getElementById("tpV1RecoveryImportCodeInp");
        const passInp = document.getElementById("tpV1RecoveryImportPassInp");
        const verInp = document.getElementById("tpV1ManualLiveKeyVerInp");
        const rawKey = String(directRawValue !== undefined ? directRawValue : (keyInp?.value || "")).trim();
        const pass = String(passInp?.value || "");
        const verRaw = String(verInp?.value || "").trim();

        if (!rawKey) {
          if (keyInp) keyInp.value = "";
          showHudToast("⚠️ Bitte füge einen ★ VIP-Einladungslink, Zugangscode, eine Clubkarte oder ein TPR1-Backup ein.");
          return;
        }

        const det = detectTpV1SmartKeyFormatClient(rawKey);
        if (det.kind === "pairing_link") {
          if (keyInp) keyInp.value = "";
          showHudToast("📺 TV-Kopplungslink erkannt — öffne „TV freigeben“…");
          switchTpV1KeyringTabClient("pair_phone");
          await runTpV1PhoneLookupClient(rawKey);
          return;
        }
        if (det.requiresPassphrase && !pass.trim()) {
          const passWrap = document.getElementById("tpV1SmartKeyPassWrap");
          if (passWrap) passWrap.style.display = "flex";
          if (passInp) {
            try { passInp.focus(); } catch (_fe) {}
          }
          _tpV1ModalState.statusMsg = "🔐 Backup-Code (TPR1) erkannt — bitte Backup-Passwort eingeben.";
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            const bannerEl = document.querySelector("#tpV1KeyringModalOverlay .tp-keyring-status-banner");
            if (bannerEl) {
              bannerEl.textContent = _tpV1ModalState.statusMsg;
            }
          }
          showHudToast("🔐 Bitte Backup-Passwort eingeben.");
          return;
        }

        const verDetailsEl = document.getElementById("tpV1SmartKeyVerDetails");
        const verUserOverrode = Boolean(
          (verDetailsEl && verDetailsEl.open) ||
          (verInp && verInp.dataset && verInp.dataset.userEdited === "1")
        );
        let explicitKv;
        if (det.kind === "live_app_key" && verUserOverrode && verRaw) {
          if (!/^[1-9]\\d{0,5}$/.test(verRaw)) {
            if (keyInp) keyInp.value = "";
            showHudToast("⚠️ Ungültige Key-Version (nur ganze Zahlen >= 1 erlaubt).");
            return;
          }
          explicitKv = Number(verRaw);
          const currentHighest = typeof window.TelePortKeyring.getHighestSeenKeyVersion === "function"
            ? Number(window.TelePortKeyring.getHighestSeenKeyVersion() || 0)
            : 0;
          if (explicitKv > Math.max(1, currentHighest) + 1 && typeof showCustomConfirm === "function") {
            const confirmedJump = await showCustomConfirm(
              "Du importierst Key-Version v" + explicitKv + " (lokal bekannt: v" + Math.max(1, currentHighest) + "). Eine zu hohe Versionsnummer blockiert Syncs mit älteren Server-Versionen (Anti-Rollback). Wirklich als v" + explicitKv + " speichern?",
              "⚠️ Key-Version bestätigen"
            );
            if (!confirmedJump) {
              if (keyInp) keyInp.value = "";
              return;
            }
          }
        }

        _tpV1ActionInFlight = true;
        try {
          const step1Text = det.kind === "recovery_code"
            ? "1/2 Entschlüssele & speichere Schlüssel-Backup lokal…"
            : "1/2 Prüfe & speichere Schlüssel sicher lokal…";
          updateTpV1SmartKeyStepStatusClient(step1Text);
          setBusyState(true, step1Text);
          let res = null;
          if (typeof window.TelePortKeyring.redeemAccessCodeSmart === "function") {
            res = await window.TelePortKeyring.redeemAccessCodeSmart(rawKey, {
              passphrase: pass || undefined,
              keyVersion: explicitKv
            });
          } else if (det.kind === "recovery_code") {
            const payload = await window.TelePortKeyring.importEncryptedRecoveryCode(rawKey, pass);
            res = { ok: true, source: "recovery_code", hasLiveAppKey: true, highestKeyVersion: Number(payload.highest_seen_key_version || 1), message: "Schlüssel-Backup erfolgreich importiert!" };
          } else {
            const imp = await window.TelePortKeyring.importManualLiveAppKey(rawKey, explicitKv || 1);
            res = { ok: true, source: "manual_key", hasLiveAppKey: true, importedKeyVersion: imp.keyVersion, highestKeyVersion: imp.highestKeyVersion, message: "Film-Schlüssel (v" + imp.keyVersion + ") lokal gespeichert!" };
          }

          if (res && res.ok) {
            if (keyInp) keyInp.value = "";
            if (passInp) passInp.value = "";
            const hasKeyNow = res.hasLiveAppKey !== false;
            const isManualKeyImport = res.source === "manual_key";
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              refreshTeleportStatusAmpelBannerClient();
            }
            if (hasKeyNow) {
              const step2Text = "2/2 Verifiziere Schlüssel & entschlüssele Bibliothek…";
              updateTpV1SmartKeyStepStatusClient(step2Text);
              setBusyState(true, step2Text);
              let verifyRes = typeof window.verifyCatalogAfterKeyImportClient === "function"
                ? await window.verifyCatalogAfterKeyImportClient({ forceVerify: isManualKeyImport })
                : { status: "skipped", totalLocal: 0 };
              // Cryptographic auto-rekey when user pasted a rotated raw key without explicit vN:
              if (
                verifyRes.status === "version_mismatch" &&
                isManualKeyImport &&
                !explicitKv &&
                !det.keyVersionHint &&
                typeof window.TelePortKeyring.rekeyPendingManualImportVersion === "function" &&
                Number(verifyRes.missingKeyVersion || 0) > Number(res.importedKeyVersion || 1)
              ) {
                const mvTry = Number(verifyRes.missingKeyVersion);
                const retryText = "2/2 Prüfe Schlüssel gegen Key-Version v" + mvTry + "…";
                updateTpV1SmartKeyStepStatusClient(retryText);
                setBusyState(true, retryText);
                const rekeyed = await window.TelePortKeyring.rekeyPendingManualImportVersion(mvTry);
                if (rekeyed && typeof window.verifyCatalogAfterKeyImportClient === "function") {
                  verifyRes = await window.verifyCatalogAfterKeyImportClient({ forceVerify: true });
                }
              }
              if (verifyRes.status === "mismatch" || verifyRes.status === "version_mismatch") {
                if (isManualKeyImport && typeof window.TelePortKeyring.rollbackPendingManualImport === "function") {
                  await window.TelePortKeyring.rollbackPendingManualImport().catch(() => {});
                  if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                    refreshTeleportStatusAmpelBannerClient();
                  }
                }
                if (verifyRes.status === "mismatch") {
                  showHudToast("⛔ Schlüssel passt nicht zur Bibliothek.");
                  if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
                    _tpV1ModalState.statusMsg = "⛔ " + verifyRes.message;
                    renderTeleportV1KeyringModalDom();
                  }
                  return;
                }
                const mv = Number(verifyRes.missingKeyVersion || 2);
                const vmMsg = "⚠️ Server nutzt Key-Version v" + mv + " — der Schlüssel konnte dafür nicht verifiziert werden. Falls du den v" + mv + "-Schlüssel hast, importiere ihn unten mit v" + mv + ".";
                showHudToast("⚠️ Key-Version v" + mv + " erwartet.");
                if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
                  _tpV1ModalState.statusMsg = vmMsg;
                  renderTeleportV1KeyringModalDom();
                  const nextVerInp = document.getElementById("tpV1ManualLiveKeyVerInp");
                  const nextVerWrap = document.getElementById("tpV1SmartKeyVerWrap");
                  const nextVerDetails = document.getElementById("tpV1SmartKeyVerDetails");
                  if (nextVerWrap) nextVerWrap.style.display = "block";
                  if (nextVerDetails) nextVerDetails.open = true;
                  if (nextVerInp) {
                    nextVerInp.value = String(mv);
                    nextVerInp.dataset.userEdited = "1";
                  }
                }
                return;
              }
              if (isManualKeyImport && typeof window.TelePortKeyring.commitPendingManualImport === "function") {
                window.TelePortKeyring.commitPendingManualImport();
              }
              if (
                window.TelePortCatalog &&
                typeof window.TelePortCatalog.pullUserStateOnce === "function" &&
                window.TelePortKeyring &&
                typeof window.TelePortKeyring.hasUserPrivateKey === "function" &&
                window.TelePortKeyring.hasUserPrivateKey()
              ) {
                window.TelePortCatalog.pullUserStateOnce(true).catch(() => {});
              }
              const devRegisteredAfterImport = Boolean(
                window.TelePortKeyring &&
                typeof window.TelePortKeyring.isDeviceRegisteredOnServer === "function" &&
                window.TelePortKeyring.isDeviceRegisteredOnServer() === true
              );
              const isLocalOnlyUnlock = (isManualKeyImport || res.source === "recovery_code") && !devRegisteredAfterImport;
              const okMsgBase = verifyRes.status === "offline"
                ? verifyRes.message
                : (verifyRes.totalLocal > 0
                  ? ("Schlüssel verifiziert — " + verifyRes.totalLocal + " Titel entschlüsselt!")
                  : (res.message || "Schlüssel verifiziert & aktiv!"));
              const okMsg = isLocalOnlyUnlock
                ? (okMsgBase + " Hinweis: Rein lokal entschlüsselt — für die Geräteliste kannst du diesen Browser zusätzlich unter „Code erzeugen“ koppeln.")
                : okMsgBase;
              _tpV1ModalState.recoveryNeedsPairingCta = false;
              showHudToast("✅ " + okMsg);
              if (_tpV1ModalOpen) {
                closeTeleportV1KeyringModalClient(true);
              }
            } else {
              const waitMsg = res.message || "Code gespeichert — warte auf Freigabe.";
              _tpV1ModalState.recoveryNeedsPairingCta = false;
              showHudToast("⏳ " + waitMsg);
              if (_tpV1ModalOpen) {
                _tpV1ModalState.statusMsg = "⏳ " + waitMsg;
                if (_tpV1ModalState.tab === "recovery") {
                  renderTeleportV1KeyringModalDom();
                }
              }
            }
          } else {
            const errCodeStr = String((res && res.errorCode) || "").trim().toUpperCase();
            const isBootstrapConflict =
              errCodeStr === "BOOTSTRAP_ALREADY_COMPLETED" ||
              (det.kind === "tpkey1" && String((res && res.message) || "").toLowerCase().includes("bereits"));
            _tpV1ModalState.recoveryNeedsPairingCta = Boolean(isBootstrapConflict);
            const errMsg = isBootstrapConflict
              ? "Dieses Konto hat bereits ein registriertes Hauptgerät (z. B. deine Telegram MiniApp). Kopple diesen Browser stattdessen über „Code erzeugen“ oder über einen 6-stelligen Setup-Studio-Code."
              : ((res && res.message) || "Schlüssel konnte nicht importiert werden.");
            showHudToast("⚠️ " + errMsg);
            if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
              _tpV1ModalState.statusMsg = "⚠️ " + errMsg;
              renderTeleportV1KeyringModalDom();
              if (det.kind === "recovery_code") {
                const retryInp = document.getElementById("tpV1SmartKeyImportInp");
                if (retryInp) retryInp.value = det.normalizedValue || rawKey;
                onTpV1SmartKeyInputChangeClient();
                const retryPass = document.getElementById("tpV1RecoveryImportPassInp");
                if (retryPass) {
                  try { retryPass.focus({ preventScroll: true }); } catch (_fe) {}
                }
              }
            }
          }
        } catch (err) {
          if (typeof window.handleTelePortTofuSecurityErrorClient === "function" && window.handleTelePortTofuSecurityErrorClient(err, { context: "recovery_import" })) {
            return;
          }
          const msg = err?.message || "Schlüssel-Import fehlgeschlagen.";
          showHudToast("⛔ " + msg);
          if (_tpV1ModalOpen && _tpV1ModalState.tab === "recovery") {
            _tpV1ModalState.statusMsg = "⛔ " + msg;
            renderTeleportV1KeyringModalDom();
            if (det.kind === "recovery_code") {
              const retryInp = document.getElementById("tpV1SmartKeyImportInp");
              if (retryInp) retryInp.value = det.normalizedValue || rawKey;
              onTpV1SmartKeyInputChangeClient();
              const retryPass = document.getElementById("tpV1RecoveryImportPassInp");
              if (retryPass) {
                try { retryPass.focus({ preventScroll: true }); } catch (_fe) {}
              }
            }
          }
        } finally {
          if (passInp) passInp.value = "";
          const activePassInp = document.getElementById("tpV1RecoveryImportPassInp");
          if (activePassInp) activePassInp.value = "";
          updateTpV1SmartKeyStepStatusClient("");
          setBusyState(false);
          _tpV1ActionInFlight = false;
        }
      }

      async function importTpV1RecoveryCodeClient() {
        return importTpV1SmartKeyClient();
      }

      async function importTpV1ManualLiveAppKeyClient() {
        const keyInp = document.getElementById("tpV1SmartKeyImportInp") || document.getElementById("tpV1ManualLiveKeyInp");
        const rawKey = String(keyInp?.value || "").trim();
        if (!rawKey) {
          if (keyInp) keyInp.value = "";
          showHudToast("⚠️ Bitte einen gültigen Schlüssel oder Einladungscode eingeben.");
          return;
        }
        return importTpV1SmartKeyClient(rawKey);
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
              '<button type="button" role="tab" data-tp-focus-key="tab:recovery" aria-selected="' + (tab === 'recovery' ? 'true' : 'false') + '" class="tp-keyring-tab ' + (tab === 'recovery' ? 'is-active' : '') + '" onclick="switchTpV1KeyringTabClient(\\'recovery\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>Schlüssel</span></button>' +
            '</div>' +

            (statusMsgText ? (
              '<div class="tp-keyring-status-banner ' + statusBannerTone + '">' +
                esc(statusMsgText) +
              '</div>'
            ) : '') +

            (tab === "devices" ? (function() {
              const hasCurrentDevInList = _tpV1ModalState.myDevices.some((d) => Boolean(d && d.is_current));
              const showUnpairedBrowserNotice = Boolean(
                !_tpV1ModalState.loading &&
                _tpV1ModalState.myDevices.length > 0 &&
                !hasCurrentDevInList &&
                !isNativeBridge
              );
              const hasLocalFilmKeyOnly = Boolean(kr && typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey());
              const unpairedBannerHtml = showUnpairedBrowserNotice
                ? ('<div class="tp-keyring-section" style="border-color:rgba(251,191,36,0.45);background:rgba(251,191,36,0.08);display:flex;flex-direction:column;gap:9px">' +
                    '<div style="font-size:13px;font-weight:800;color:#fbbf24">' + (hasLocalFilmKeyOnly ? 'Dieser Browser ist nur lokal entschlüsselt (noch nicht in der Geräteliste)' : 'Dieser Browser ist angemeldet, aber noch nicht gekoppelt') + '</div>' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.45">' +
                      (hasLocalFilmKeyOnly
                        ? 'Dein Film-Schlüssel liegt zwar lokal im Browser, aber dieses Gerät ist noch nicht auf deinem Konto registriert. Kopple es jetzt, damit es als weiteres Gerät (z. B. 2/' + _tpV1ModalState.maxDevices + ') erscheint und Schlüssel-Updates erhält.'
                        : 'Die Anmeldung per Bot-Code startet nur deine Sitzung und registriert noch kein Gerät. Kopple diesen Browser jetzt mit deiner Telegram MiniApp oder über das Setup Studio, um ihn als weiteres Gerät (z. B. 2/' + _tpV1ModalState.maxDevices + ') freizuschalten.') +
                    '</div>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                      '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="switchTpV1KeyringTabClient(\\'pair_tv\\')">' + uiIcoClient("link", "ui-ico-xs") + '<span>Kopplungscode für MiniApp erzeugen</span></button>' +
                      '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="closeTeleportV1KeyringModalClient(false);if(typeof openK3DirectOnboardingFromAccountClient===\\'function\\')openK3DirectOnboardingFromAccountClient(\\'pair\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-Ziffern-Code für Setup Studio</span></button>' +
                    '</div>' +
                  '</div>')
                : '';
              return '<div style="display:flex;flex-direction:column;gap:10px">' +
                '<div class="tp-overlay-guide" style="margin-bottom:0">' +
                  'Bis zu <b>' + _tpV1ModalState.maxDevices + ' aktive Geräte</b> gleichzeitig nutzbar · Verbleibende Geräte-Wechsel in diesem 30-Tage-Zeitraum: <b>' + _tpV1ModalState.remainingRevocations + '</b>.' +
                '</div>' +
                unpairedBannerHtml +
                (_tpV1ModalState.loading ? (
                  '<div class="tp-keyring-empty">Lade registrierte Geräte…</div>'
                ) : _tpV1ModalState.myDevices.length === 0 ? (
                  (typeof isDeviceLoggedInWithoutFilmKeyClient === "function" && isDeviceLoggedInWithoutFilmKeyClient())
                    ? (function() {
                        const obSt = kr && typeof kr.getDeviceOnboardingState === "function" ? kr.getDeviceOnboardingState() : null;
                        const hasSavedPskNow = Boolean(obSt && obSt.hasUserPsk);
                        return '<div class="tp-keyring-section is-emerald" style="display:flex;flex-direction:column;gap:10px">' +
                          '<div style="font-size:13px;font-weight:800;color:#34d399">Konto ist bereit für dieses Gerät</div>' +
                          '<div style="font-size:12px;color:var(--text);line-height:1.45">' + (hasSavedPskNow
                            ? 'Es ist kein anderes Gerät mehr registriert und dein Einladungs-Schlüssel liegt lokal bereit.'
                            : 'Es ist kein Gerät mehr auf deinem Konto registriert. Du kannst dieses Gerät jetzt direkt mit deinem ★ VIP-Zugangscode oder Einladungslink einrichten.') + '</div>' +
                          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                            (hasSavedPskNow
                              ? '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="closeTeleportV1KeyringModalClient(false);if(typeof retryDeviceOnboardingBootstrapClient===\\'function\\')retryDeviceOnboardingBootstrapClient()">' + uiIcoClient("shield", "ui-ico-xs") + '<span>Mit gespeichertem Schlüssel jetzt registrieren</span></button>'
                              : '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="if(typeof switchToOnboardingOption2InviteClient===\\'function\\')switchToOnboardingOption2InviteClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Jetzt mit ★ VIP-Code einrichten</span></button>') +
                          '</div>' +
                        '</div>';
                      })()
                    : '<div class="tp-keyring-empty">Noch keine registrierten Geräte vorhanden. Kopple einen Fernseher oder melde dich an.</div>'
                ) : (
                  _tpV1ModalState.myDevices.map(d =>
                    typeof renderTpV1DeviceCardHtmlClient === "function"
                      ? renderTpV1DeviceCardHtmlClient(d)
                      : (
                          '<div class="tp-v1-device-card">' +
                            '<div style="min-width:0;flex:1">' +
                              '<div class="ui-inline" style="font-size:13px;font-weight:800;color:var(--text);gap:6px">' +
                                uiIcoClient(d.platform === 'android_tv' ? "tv" : "phone", "ui-ico-xs") +
                                '<span>' + esc(d.device_name || d.platform) + '</span>' +
                              '</div>' +
                            '</div>' +
                          '</div>'
                        )
                  ).join("")
                )) +
              '</div>';
            })() : tab === "pair_phone" ? (function() {
              const hasFilmKeyForApprove = Boolean(kr && typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey());
              const hasUserKeyForApprove = Boolean(kr && typeof kr.hasUserPrivateKey === "function" && kr.hasUserPrivateKey());
              const isUnpairedWebDevice = !isNativeBridge && (!hasFilmKeyForApprove || !hasUserKeyForApprove);
              const isLeafWebDevice = !isNativeBridge && !isUnpairedWebDevice && Boolean(
                kr && (
                  (typeof kr.isLeafDevice === "function" && kr.isLeafDevice()) ||
                  (typeof kr.hasUserPrivateKey === "function" && kr.hasUserPrivateKey() && typeof kr.hasUserPsk === "function" && !kr.hasUserPsk())
                )
              );
              const targetDevLabel = lk && lk.platform === "android_tv" ? "TV" : "2. Gerät";
              return '<div style="display:flex;flex-direction:column;gap:12px">' +
                '<div class="tp-overlay-guide" style="margin-bottom:0">' +
                  '<b>Sichere 2-Geräte-Freigabe (V1.4):</b> Scanne den QR-Code auf deinem 2. Gerät (in Telegram) oder klicke dort auf <b>Link kopieren</b> und füge den vollständigen Kopplungs-Link (<code>#c=…&amp;p=…</code>) hier ein. Danach vergleichst du den <b>5-stelligen SAS-Code</b>.' +
                '</div>' +
                (window.TelePortNative && typeof window.TelePortNative.openNativeApprovePairingDialog === "function" && !(document.body && document.body.getAttribute("data-device") === "tv") ? (
                  '<div class="tp-keyring-section is-emerald" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.4;flex:1;min-width:190px"><b>Android-Tresor erkannt:</b> Schlüssel liegen sicher im nativen Hardware-KeyStore. Gib deinen PC, Fire TV oder ein 2. Gerät direkt nativ frei.</div>' +
                    '<button type="button" class="btn green" onclick="window.TelePortNative.openNativeApprovePairingDialog()">' + uiIcoClient("tv", "ui-ico-xs") + '<span>Nativ über Tresor freigeben</span></button>' +
                  '</div>'
                ) : '') +
                (isUnpairedWebDevice ? (
                  '<div class="tp-keyring-section" style="border-color:rgba(251,191,36,0.45);background:rgba(251,191,36,0.08);display:flex;flex-direction:column;gap:9px">' +
                    '<div style="font-size:12.5px;font-weight:800;color:#fbbf24">Dieses Gerät ist selbst noch nicht gekoppelt</div>' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.45">Der Tab „TV freigeben“ ist für dein bereits eingerichtetes Hauptgerät (z. B. deine Telegram MiniApp) gedacht. Um <b>diesen Browser</b> als 2. Gerät zu verbinden, erzeuge hier einfach einen Kopplungscode oder einen 6-stelligen Setup-Studio-Code.</div>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                      '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="switchTpV1KeyringTabClient(\\'pair_tv\\')">' + uiIcoClient("link", "ui-ico-xs") + '<span>Code erzeugen (für MiniApp)</span></button>' +
                      '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="closeTeleportV1KeyringModalClient(false);if(typeof openK3DirectOnboardingFromAccountClient===\\'function\\')openK3DirectOnboardingFromAccountClient(\\'pair\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-Ziffern-Code für Setup Studio</span></button>' +
                    '</div>' +
                  '</div>'
                ) : isLeafWebDevice ? (
                  '<div class="tp-keyring-section" style="border-color:rgba(251,191,36,0.45);background:rgba(251,191,36,0.08);display:flex;flex-direction:column;gap:8px">' +
                    '<div style="font-size:12.5px;font-weight:800;color:#fbbf24">Abspielgerät — keine Weiter-Freigabe</div>' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.45">Dieses Gerät wurde nur zum Abspielen gekoppelt und kann aus Sicherheitsgründen keine weiteren Geräte freigeben. Gib weitere Geräte über dein Hauptgerät frei — oder erzeuge auf dem neuen Gerät direkt einen <b>6-stelligen Code</b> und gib ihn im <b>Setup Studio</b> frei.</div>' +
                  '</div>'
                ) : (
                  '<div class="tp-keyring-section is-sky">' +
                    '<label class="tp-overlay-label" for="tpV1PhonePairCodeInp">Kopplungs-Link (#c=…&amp;p=…) vom 2. Gerät</label>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                      '<input id="tpV1PhonePairCodeInp" class="tma-input" type="text" autocomplete="off" spellcheck="false" placeholder="https://…#c=K7M9P2X4&amp;p=… (Link vom 2. Gerät einfügen)" maxlength="1024" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();runTpV1PhoneLookupClient();}" style="flex:1;min-width:190px;padding:9px 12px;font-family:monospace;font-size:12.5px" />' +
                      '<button type="button" class="btn blue" onclick="runTpV1PhoneLookupClient()">' + uiIcoClient("search", "ui-ico-xs") + '<span>Link prüfen</span></button>' +
                      '<button type="button" class="btn green" onclick="scanTpV1QrWithTelegramClient()">' + uiIcoClient("phone", "ui-ico-xs") + '<span>QR scannen</span></button>' +
                    '</div>' +
                  '</div>'
                )) +
                (lk && !isLeafWebDevice && !isUnpairedWebDevice ? (
                  '<div class="tp-keyring-sas-card">' +
                    '<div class="ui-inline" style="font-size:13px;font-weight:800;color:#34d399">' + uiIcoClient("check", "ui-ico-sm") + '<span>Ed25519-Gerätesignatur verifiziert: ' + esc(lk.device_name) + '</span></div>' +
                    '<div style="font-size:12.5px;color:var(--text);font-weight:700;text-align:center">Stimmt dieser 5-stellige Sicherheitscode mit deinem 2. Gerät überein?</div>' +
                    '<div class="tp-v1-sas-code-box">' + esc(lk.sas_code) + '</div>' +
                    (_tpV1ModalState.phoneHasCustomByoCreds ? (
                      '<label style="display:flex;align-items:flex-start;gap:8px;font-size:12px;color:var(--text);background:rgba(15,23,42,0.55);border:1px solid rgba(56,189,248,0.28);border-radius:10px;padding:9px 11px;cursor:pointer;line-height:1.4">' +
                        '<input id="tpV1ApproveByoTransferChk" type="checkbox" checked style="margin-top:2px;flex-shrink:0" />' +
                        '<span><b>Eigene Telegram API-Daten an ' + esc(targetDevLabel) + ' übertragen</b><br><span style="color:var(--muted);font-size:11.5px">Überträgt API-ID &amp; API-Hash Ende-zu-Ende-verschlüsselt (0x02), damit du sie dort nicht erneut tippen musst.</span></span>' +
                      '</label>'
                    ) : '') +
                    '<div class="tp-overlay-actions" style="justify-content:center;margin-top:4px">' +
                      '<button type="button" class="btn green" style="padding:9px 16px;font-size:13px" onclick="confirmTpV1SasAndCommitClient()">' + uiIcoClient("check", "ui-ico-sm") + '<span>Ja, Schlüssel übertragen</span></button>' +
                      '<button type="button" class="btn danger" onclick="_tpV1ModalState.phoneLookupResult=null;_tpV1ModalState.phoneHasCustomByoCreds=false;renderTeleportV1KeyringModalDom({focusKey:\\'tab:pair_phone\\'})">' + uiIcoClient("x", "ui-ico-sm") + '<span>Abbrechen</span></button>' +
                    '</div>' +
                  '</div>'
                ) : '') +
              '</div>';
            })() : tab === "pair_tv" ? (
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
            ) : (function() {
              const hasFilmKeyNow = Boolean(kr && typeof kr.hasLiveAppKey === "function" && kr.hasLiveAppKey());
              const hasTgQrNow = Boolean(window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.showScanQrPopup === "function");
              const showBootstrapPairingCta = Boolean(_tpV1ModalState.recoveryNeedsPairingCta);
              return '<div style="display:flex;flex-direction:column;gap:12px">' +
                (showBootstrapPairingCta ? (
                  '<div class="tp-keyring-section" style="border-color:rgba(251,191,36,0.45);background:rgba(251,191,36,0.08);display:flex;flex-direction:column;gap:8px">' +
                    '<div style="font-size:12.5px;font-weight:800;color:#fbbf24">Zweitgerät jetzt direkt koppeln</div>' +
                    '<div style="font-size:12px;color:var(--text);line-height:1.45">Wähle einen der beiden Wege, um diesen Browser direkt als weiteres Gerät zu verbinden:</div>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                      '<button type="button" class="btn green ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="_tpV1ModalState.recoveryNeedsPairingCta=false;switchTpV1KeyringTabClient(\\'pair_tv\\')">' + uiIcoClient("link", "ui-ico-xs") + '<span>Mit Hauptgerät koppeln (Code erzeugen)</span></button>' +
                      '<button type="button" class="btn blue ui-inline tp-onboard-touch-btn" style="min-height:44px" onclick="_tpV1ModalState.recoveryNeedsPairingCta=false;closeTeleportV1KeyringModalClient(false);if(typeof openK3DirectOnboardingFromAccountClient===\\'function\\')openK3DirectOnboardingFromAccountClient(\\'pair\\')">' + uiIcoClient("key", "ui-ico-xs") + '<span>6-Ziffern Setup-Studio-Code</span></button>' +
                    '</div>' +
                  '</div>'
                ) : '') +
                '<div id="tpV1SmartKeyDropzone" class="tp-keyring-section is-emerald tp-key-dropzone" ondragover="handleTpV1SmartKeyDragOverClient(event,this)" ondragleave="handleTpV1SmartKeyDragLeaveClient(this)" ondrop="handleTpV1SmartKeyDropClient(event,this)" style="display:flex;flex-direction:column;gap:9px">' +
                  '<div class="tp-keyring-section-title" style="color:#34d399">' + uiIcoClient("key", "ui-ico-xs") + '<span>★ VIP-Code, Einladungslink oder Backup importieren</span></div>' +
                  '<div style="font-size:12px;color:var(--muted);line-height:1.45">Füge deinen <b>★ VIP-Einladungslink</b>, <b>Zugangscode</b>, deine <b>Clubkarte</b>, ein <b>TPR1-Backup</b> oder deinen <b>Live-App-Key</b> ein — oder ziehe eine <code>.key</code>/<code>.txt</code>/<code>.json</code>-Datei direkt hierher.' + (isNativeBridge ? ' Hinweis: In der Android-APK verwaltet der native Hardware-Keystore die Film-Schlüssel getrennt von der WebView.' : '') + '</div>' +
                  '<div class="tp-k3-input-wrap">' +
                    '<input id="tpV1SmartKeyImportInp" class="tma-input" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="★ VIP-Einladungslink, Zugangscode, Clubkarte oder TPR1-…" oninput="onTpV1SmartKeyInputChangeClient()" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();importTpV1SmartKeyClient();}" style="flex:1;min-width:200px;min-height:44px;font-family:monospace;font-size:12px;padding:8px 11px" />' +
                    '<button type="button" id="tpV1SmartKeyEyeBtn" class="tp-k3-eye-btn" style="display:none" onclick="toggleTpV1SmartKeyMaskClient()" title="Eingabe anzeigen" aria-label="Eingabe anzeigen">👁</button>' +
                  '</div>' +
                  '<div class="tp-k3-toolbar-row">' +
                    '<button type="button" class="btn blue" style="min-height:44px" onclick="pasteTpV1SmartKeyClient()">' + uiIcoClient("key", "ui-ico-xs") + '<span>Einfügen</span></button>' +
                    '<button type="button" class="btn" style="min-height:44px" onclick="document.getElementById(\\'tpV1SmartKeyFileInput\\')?.click()" title="Schlüssel-Datei (.key, .txt, .json) lokal im Browser einlesen">' + uiIcoClient("save", "ui-ico-xs") + '<span>Datei</span></button>' +
                    '<input id="tpV1SmartKeyFileInput" type="file" accept=".key,.txt,.json,.env,text/plain,application/json" style="display:none" onchange="handleTpV1SmartKeyFileSelectClient(this)" />' +
                    (hasTgQrNow ? '<button type="button" class="btn" style="min-height:44px" onclick="scanTpV1QrWithTelegramClient()"><span>QR</span></button>' : '') +
                  '</div>' +
                  '<div id="tpV1SmartKeyDetectedChip" class="tp-k3-detected-chip" role="status" style="display:none"></div>' +
                  '<div id="tpV1SmartKeyStepStatus" class="tp-k3-step-status" role="status" style="display:none"></div>' +
                  '<div id="tpV1SmartKeyPassWrap" style="display:none;flex-direction:column;gap:6px">' +
                    '<div class="tp-k3-input-wrap">' +
                      '<input id="tpV1RecoveryImportPassInp" class="tma-input" type="password" autocomplete="off" spellcheck="false" placeholder="Backup-Passwort zum Entschlüsseln…" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();importTpV1SmartKeyClient();}" style="flex:1;min-height:44px;padding:8px 11px;font-size:12.5px" />' +
                      '<button type="button" class="tp-k3-eye-btn" onclick="toggleTpV1PassFieldMaskClient(\\'tpV1RecoveryImportPassInp\\',this)" title="Passwort anzeigen" aria-label="Passwort anzeigen">👁</button>' +
                    '</div>' +
                  '</div>' +
                  '<div id="tpV1SmartKeyVerWrap" style="display:none">' +
                    '<details id="tpV1SmartKeyVerDetails" style="font-size:11.5px;color:var(--muted)">' +
                      '<summary style="cursor:pointer;user-select:none">Erweitert: Key-Version anpassen (Standard: v' + Number(meta.highest_seen_key_version || 1) + ')</summary>' +
                      '<div style="display:flex;align-items:center;gap:8px;margin-top:6px">' +
                        '<label for="tpV1ManualLiveKeyVerInp" style="font-size:11.5px">Key-Version:</label>' +
                        '<input id="tpV1ManualLiveKeyVerInp" class="tma-input" type="number" min="1" max="1000" step="1" value="' + Number(meta.highest_seen_key_version || 1) + '" oninput="this.dataset.userEdited=\\'1\\'" title="Key-Version" style="width:82px;font-size:12px;padding:6px 9px" />' +
                      '</div>' +
                    '</details>' +
                  '</div>' +
                  '<div class="tp-overlay-actions" style="justify-content:flex-start;margin-top:2px">' +
                    '<button type="button" class="btn green" style="min-height:44px" onclick="importTpV1SmartKeyClient()">' + uiIcoClient("unlock", "ui-ico-xs") + '<span id="tpV1SmartKeySubmitBtnLabel">Schlüssel importieren &amp; prüfen</span></button>' +
                  '</div>' +
                  '<div class="tp-k3-drop-hint">🔒 100 % lokal im Gerät — Dateien &amp; Schlüssel werden ausschließlich im RAM verarbeitet, automatisch ausgeblendet und nie hochgeladen.</div>' +
                '</div>' +
                '<details class="tp-keyring-section is-sky"' + (hasFilmKeyNow || _tpV1ModalState.exportedRecoveryCode ? ' open' : '') + '>' +
                  '<summary class="tp-keyring-section-title" style="color:#38bdf8;cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                    '<span class="ui-inline">' + uiIcoClient("save", "ui-ico-xs") + '<span>Schlüssel-Backup exportieren (TPR1)</span></span>' +
                    '<span style="font-size:11px;opacity:0.8">▾</span>' +
                  '</summary>' +
                  '<div style="display:flex;flex-direction:column;gap:9px;margin-top:10px">' +
                    '<div style="font-size:11.5px;color:var(--muted);line-height:1.45">Sichert deine lokalen Schlüssel verschlüsselt (AES-256-GCM 0x02) für Gerätewechsel oder Offline-Kaltstart.</div>' +
                    '<div class="tp-k3-input-wrap">' +
                      '<input id="tpV1RecoveryPassInp" class="tma-input" type="password" autocomplete="new-password" spellcheck="false" placeholder="Backup-Passwort wählen (mind. 10 Zeichen)..." oninput="onTpV1RecoveryPassInputClient(this)" onkeydown="if(!event.isComposing&&event.keyCode!==229&&event.key===\\'Enter\\'){event.preventDefault();event.stopPropagation();exportTpV1RecoveryCodeClient();}" style="flex:1;min-height:44px;padding:8px 10px;font-size:12.5px" />' +
                      '<button type="button" class="tp-k3-eye-btn" onclick="toggleTpV1PassFieldMaskClient(\\'tpV1RecoveryPassInp\\',this)" title="Passwort anzeigen" aria-label="Passwort anzeigen">👁</button>' +
                    '</div>' +
                    '<div id="tpV1RecoveryPassStrengthHint" class="tp-k3-detected-chip" role="status" style="display:none"></div>' +
                    '<label style="display:flex;align-items:center;gap:7px;font-size:12px;color:' + (hasCloudStorage ? 'var(--text)' : 'var(--muted)') + ';cursor:' + (hasCloudStorage ? 'pointer' : 'not-allowed') + '">' +
                      '<input id="tpV1RecoveryCloudSyncChk" type="checkbox" ' + (hasCloudStorage ? '' : 'disabled') + ' /> <span>' + (hasCloudStorage ? 'Zusätzlich verschlüsselt in Telegram CloudStorage sichern' : 'Telegram CloudStorage nur innerhalb der Telegram-App verfügbar') + '</span>' +
                    '</label>' +
                    '<div class="tp-overlay-actions" style="justify-content:flex-start;margin-top:2px">' +
                      '<button type="button" class="btn green" style="min-height:44px" onclick="exportTpV1RecoveryCodeClient()">' + uiIcoClient("lock", "ui-ico-xs") + '<span>Recovery-Code erzeugen</span></button>' +
                      (_tpV1ModalState.exportedRecoveryCode ? (
                        '<button type="button" class="btn" style="min-height:44px" onclick="copyTpV1TextClient(document.getElementById(\\'tpV1ExportedRecoveryOut\\')?.value||\\'\\',\\'Recovery-Code\\')">Code kopieren</button>' +
                        '<button type="button" class="btn blue" style="min-height:44px" onclick="downloadTpV1RecoveryFileClient()">📄 Als Datei speichern (.txt)</button>'
                      ) : '') +
                    '</div>' +
                    (_tpV1ModalState.exportedRecoveryCode ? (
                      '<textarea id="tpV1ExportedRecoveryOut" readonly autocomplete="off" spellcheck="false" class="tma-input" style="width:100%;height:74px;font-family:monospace;font-size:11px;padding:8px" onclick="this.select()" onkeydown="handleTpV1RecoveryOutKeyDownClient(event,this)">' + esc(_tpV1ModalState.exportedRecoveryCode) + '</textarea>'
                    ) : '') +
                  '</div>' +
                '</details>' +
              '</div>';
            })()) +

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

      function handleTpV1RecoveryOutKeyDownClient(ev, el) {
        if (!ev || !el) return;
        const isUp = ev.key === "ArrowUp" || ev.key === "Up" || ev.keyCode === 38 || ev.keyCode === 19;
        const isDown = ev.key === "ArrowDown" || ev.key === "Down" || ev.keyCode === 40 || ev.keyCode === 20;
        if (!isUp && !isDown) return;
        const val = String(el.value || "");
        const selStart = typeof el.selectionStart === "number" ? el.selectionStart : 0;
        const selEnd = typeof el.selectionEnd === "number" ? el.selectionEnd : val.length;
        const allSelected = selStart === 0 && selEnd >= val.length;
        const atTop = el.scrollTop <= 1 && (allSelected || selStart === 0 || !val.slice(0, selStart).includes("\\n"));
        const atBottom = (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) && (allSelected || selEnd >= val.length || !val.slice(selEnd).includes("\\n"));
        if ((isUp && atTop) || (isDown && atBottom)) {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof setSpatialFocus === "function") setSpatialFocus(el, false);
          el.blur();
          if (typeof moveSpatialFocus === "function") {
            moveSpatialFocus(isUp ? "up" : "down", false, Boolean(ev.repeat));
          }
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
        window.toggleTpV1PassFieldMaskClient = toggleTpV1PassFieldMaskClient;
        window.onTpV1RecoveryPassInputClient = onTpV1RecoveryPassInputClient;
        window.downloadTpV1RecoveryFileClient = downloadTpV1RecoveryFileClient;
        window.handleTpV1RecoveryOutKeyDownClient = handleTpV1RecoveryOutKeyDownClient;
        window.onTpV1SmartKeyInputChangeClient = onTpV1SmartKeyInputChangeClient;
        window.pasteTpV1SmartKeyClient = pasteTpV1SmartKeyClient;
        window.importTpV1SmartKeyClient = importTpV1SmartKeyClient;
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

      async function handleLiveInviteUrlHashClient() {
        if (typeof window === "undefined" || !window.location || !window.TelePortKeyring) return;
        if (typeof window.TelePortKeyring.peekPendingMagicLinkFromLocation === "function") {
          const magicPending = window.TelePortKeyring.peekPendingMagicLinkFromLocation();
          if (magicPending) {
            // Niemals blind einloesen: ruhige Willkommenskarte (oder In-App-Browser-Schutz) anzeigen
            if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
              try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
            }
            return;
          }
        }
        const rawHash = String(window.location.hash || "").trim();
        if (!rawHash) return;
        const stripped = rawHash.replace(/^#/, "");
        if (/(?:^|&)c=/.test(stripped) && /(?:^|&)p=/.test(stripped)) {
          try {
            window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
          } catch (_hePair) {}
          if (
            window.TelePortNative &&
            !(document.body && document.body.getAttribute("data-device") === "tv")
          ) {
            if (typeof window.TelePortNative.openNativeApprovePairingDialogWithLink === "function") {
              try {
                window.TelePortNative.openNativeApprovePairingDialogWithLink(rawHash);
                return;
              } catch (_natPairErr) {}
            }
            if (typeof window.TelePortNative.openNativeApprovePairingDialog === "function") {
              try {
                window.TelePortNative.openNativeApprovePairingDialog();
                return;
              } catch (_natPairErr2) {}
            }
          }
          openTeleportV1KeyringModalClient("pair_phone", rawHash);
          return;
        }
        let candidate = "";
        if (stripped.startsWith("TPKEY1:")) {
          candidate = stripped;
        } else if (stripped.includes("tp_invite=")) {
          try {
            const fragParams = new URLSearchParams(stripped);
            candidate = String(fragParams.get("tp_invite") || "").trim();
          } catch (_pe) {
            candidate = "";
          }
        }
        if (!candidate) return;
        try {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        } catch (_he) {}
        if (typeof window.TelePortKeyring.importInviteBundleTpKey1 !== "function") return;
        try {
          const invRes = await window.TelePortKeyring.importInviteBundleTpKey1(candidate, { autoBootstrap: true });
          if (!invRes || !invRes.ok) {
            if (typeof window.handleDeviceOnboardingBootstrapConflictClient === "function") {
              window.handleDeviceOnboardingBootstrapConflictClient(invRes || { errorCode: "BOOTSTRAP_FAILED", httpStatus: 0, message: "Geräte-Registrierung fehlgeschlagen." });
            }
            showHudToast("⚠️ " + String(invRes?.message || "Einladungs-Schlüssel konnte nicht automatisch verknüpft werden."));
          } else if (invRes.hasLiveAppKey) {
            showHudToast("✅ Einladungs-Schlüssel (TPKEY1) verknüpft & Mediathek entschlüsselt!");
          } else if (invRes.bootstrapped) {
            showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
          } else {
            showHudToast("🎟️ Einladung gespeichert! Bitte kurz mit Telegram anmelden, um dein Konto automatisch zu verknüpfen.");
            if (!state?.isAuthenticated && typeof openAccountModal === "function") {
              setTimeout(() => {
                try {
                  if (!state?.isAuthenticated && typeof openAccountModal === "function") openAccountModal();
                } catch (_omErr) {}
              }, 400);
            }
          }
          if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
            try { syncDeviceOnboardingAutoCheckClient(); } catch (_se) {}
          }
          if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
            try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
          }
          if (typeof updateSyncBadge === "function") {
            try { updateSyncBadge(); } catch (_ue) {}
          }
          if (typeof window.syncTvReceiverLifecycleClient === "function") {
            try { window.syncTvReceiverLifecycleClient(); } catch (_tve) {}
          }
        } catch (err) {
          if (typeof window.handleTelePortTofuSecurityErrorClient === "function" && window.handleTelePortTofuSecurityErrorClient(err, { context: "invite_url" })) {
            return;
          }
          showHudToast("⛔ " + (err?.message || "Einladungs-Schlüssel abgelehnt."));
        }
      }
      if (typeof window !== "undefined" && !window._tpInviteHashListenerBound) {
        window._tpInviteHashListenerBound = true;
        window.addEventListener("hashchange", () => {
          handleLiveInviteUrlHashClient().catch(() => {});
        });
      }

      async function initAuthSession() {
        let bgAuthMePromise = null;
        let urlInviteWasImported = false;
        let inviteFragTask = Promise.resolve();
        // 0-ms Stale-While-Revalidate: Deep-Link früh erkennen und lokal entschlüsselten IndexedDB-Katalog sofort ohne Lade-Blocker rendern!
        try {
          const earlyParams = new URLSearchParams(window.location.search);
          const earlyStart = String(tg?.initDataUnsafe?.start_param || earlyParams.get("tgWebAppStartParam") || "").trim();
          window._tpHasInitialDeepLink = Boolean(
            earlyParams.get("openCol") || earlyStart.startsWith("col_") ||
            earlyParams.get("openUni") || earlyStart.startsWith("uni_") ||
            earlyParams.get("openPerson") ||
            earlyStart === "wishlist" || earlyStart === "settings" ||
            earlyParams.get("openItem") || earlyParams.get("openId") ||
            earlyStart.startsWith("m_") || earlyStart.startsWith("s_")
          );
          if (!window._tpHasInitialDeepLink && window.TelePortCatalog && typeof window.TelePortCatalog.init === "function") {
            window.TelePortCatalog.init().then(() => {
              if (typeof window.handleTelePortCatalogHydratedSwrClient === "function") {
                const cnt = typeof getLocalTeleportCatalogCountClient === "function" ? getLocalTeleportCatalogCountClient() : 0;
                if (cnt > 0) window.handleTelePortCatalogHydratedSwrClient({ catalogCount: cnt });
              }
            }).catch(() => {});
          }
        } catch (_earlySwrErr) {}
        if (typeof window !== "undefined" && window.TelePortKeyring) {
          let k3MagicPending = null;
          if (typeof window.TelePortKeyring.peekPendingMagicLinkFromLocation === "function") {
            try {
              k3MagicPending = window.TelePortKeyring.peekPendingMagicLinkFromLocation();
              if (k3MagicPending && typeof refreshTeleportStatusAmpelBannerClient === "function") {
                refreshTeleportStatusAmpelBannerClient();
              }
            } catch (_mkErr) {}
          }
          inviteFragTask = (!k3MagicPending && typeof window.TelePortKeyring.consumeInviteFromUrlFragment === "function")
            ? window.TelePortKeyring.consumeInviteFromUrlFragment().then((fragRes) => {
                if (fragRes && fragRes.imported) {
                  urlInviteWasImported = true;
                  showHudToast("🎟️ Einladung angenommen! Verbinde Konto…");
                } else if (fragRes && fragRes.found && fragRes.error) {
                  showHudToast("⚠️ Einladungs-Link ungültig: " + fragRes.error);
                }
              }).catch((err) => {
                if (typeof window.handleTelePortTofuSecurityErrorClient === "function" && window.handleTelePortTofuSecurityErrorClient(err, { context: "invite_url" })) {
                  return;
                }
                showHudToast("⛔ " + (err?.message || "Einladungs-Schlüssel abgelehnt."));
              })
            : Promise.resolve();
          inviteFragTask.then(() => window.TelePortKeyring.bootstrapAndAuthenticate()).then(async (_tpBoot) => {
            if (urlInviteWasImported && (!_tpBoot || !_tpBoot.ok)) {
              showHudToast("🎟️ Einladung gespeichert! Bitte jetzt kurz mit Telegram anmelden, um dein Konto freizuschalten.");
              setTimeout(() => {
                try {
                  if (!state?.isAuthenticated && typeof openAccountModal === "function") {
                    openAccountModal();
                  }
                } catch (_omErr) {}
              }, 600);
            } else if (urlInviteWasImported && _tpBoot && _tpBoot.ok && _tpBoot.bootstrapped_tag0) {
              showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
            }
            if (
              !k3MagicPending &&
              typeof window.TelePortKeyring.hasLiveAppKey === "function" &&
              !window.TelePortKeyring.hasLiveAppKey() &&
              typeof window.TelePortKeyring.tryAutoHealFromTelegramTwoVault === "function"
            ) {
              try {
                await window.TelePortKeyring.tryAutoHealFromTelegramTwoVault();
              } catch (_ahErr) {}
            }
            if (
              !(typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) &&
              !(typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch) &&
              !state.isAuthenticated &&
              typeof window.TelePortKeyring.getSessionToken === "function" &&
              String(window.TelePortKeyring.getSessionToken() || "").trim() &&
              typeof apiFetchJson === "function"
            ) {
              try {
                const meV1 = await apiFetchJson(API_BASE + "/auth/me", { method: "GET" });
                if (
                  !(typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) &&
                  !(typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch) &&
                  !state.isAuthenticated &&
                  meV1 && meV1.ok && meV1.isAuthenticated && meV1.user
                ) {
                  state.isAuthenticated = true;
                  state.hasInitData = Boolean(meV1.hasInitData);
                  state.authUser = meV1.user;
                  if (meV1.chatId) chatId = String(meV1.chatId);
                  else if (meV1.user.v1UserHash) chatId = "v1:" + String(meV1.user.v1UserHash).slice(0, 12);
                  if (typeof updateSyncBadge === "function") updateSyncBadge();
                  if (document.getElementById("accountModalCloseBtn") && typeof openAccountModal === "function") {
                    openAccountModal();
                  }
                }
              } catch (_meV1Err) {}
            }
            if (typeof updateHeaderVipBadgeClient === "function") {
              try { updateHeaderVipBadgeClient(); } catch (_vbErr) {}
            }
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
                if (
                  window.TelePortNative &&
                  !(document.body && document.body.getAttribute("data-device") === "tv")
                ) {
                  if (typeof window.TelePortNative.openNativeApprovePairingDialogWithLink === "function") {
                    try {
                      window.TelePortNative.openNativeApprovePairingDialogWithLink(rawHash);
                      return;
                    } catch (_natBootPairErr) {}
                  }
                  if (typeof window.TelePortNative.openNativeApprovePairingDialog === "function") {
                    try {
                      window.TelePortNative.openNativeApprovePairingDialog();
                      return;
                    } catch (_natBootPairErr2) {}
                  }
                }
                openTeleportV1KeyringModalClient("pair_phone", rawHash);
                return;
              }
              const pairParam = new URLSearchParams(window.location.search).get("pair");
              if (pairParam && pairParam.trim().length >= 6) {
                openTeleportV1KeyringModalClient("pair_phone", pairParam.trim());
              }
            } catch (_pe) {}
          }).catch((err) => {
            if (typeof window.handleTelePortTofuSecurityErrorClient === "function") {
              window.handleTelePortTofuSecurityErrorClient(err, { context: "bootstrap" });
            }
          });
        }
        const bootAuthEpoch = typeof getClientAuthEpochClient === "function" ? getClientAuthEpochClient() : 0;
        const explicitLogoutAtBoot = typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient();
        try {
          if (explicitLogoutAtBoot) {
            rawInitData = "";
            rawLaunchToken = "";
            sessionToken = "";
            state.isAuthenticated = false;
            state.hasInitData = false;
            state.authUser = null;
            chatId = "guest";
          } else {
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
              if (
                (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) ||
                (typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch)
              ) {
                rawInitData = "";
                rawLaunchToken = "";
              } else if (r && r.ok && r.user) {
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
                if (state && state.authUser && state.authUser.isV1Session && !state.authUser.telegramId) {
                  window._tpPreLinkBrAuthUser = Object.assign({}, state.authUser);
                } else if (!window._tpAccountLinkErrorState) {
                  window._tpPreLinkBrAuthUser = null;
                }
                state.isAuthenticated = true;
                state.hasInitData = true;
                state.authUser = r.user;
                chatId = String(r.user.telegramId);
                loggedInViaInitOrLaunch = true;
                if (
                  sessionToken &&
                  typeof window !== "undefined" &&
                  window.TelePortKeyring &&
                  typeof window.TelePortKeyring.authenticateWebSession === "function" &&
                  !window.TelePortKeyring.isAuthenticated()
                ) {
                  Promise.resolve(inviteFragTask).then(() => window.TelePortKeyring.authenticateWebSession(sessionToken)).then((_wsBoot) => {
                    if (_wsBoot && _wsBoot.ok && _wsBoot.bootstrapped_tag0) {
                      showHudToast("✅ Einladungs-Schlüssel (TPKEY1) automatisch mit deinem Konto verknüpft!");
                    }
                    if (_wsBoot && _wsBoot.bootstrap_error_code) {
                      if (typeof window.notifyTelePortAccountLinkFailureClient === "function") {
                        window.notifyTelePortAccountLinkFailureClient(_wsBoot, "boot_session");
                      }
                    } else if (_wsBoot && _wsBoot.ok) {
                      if (typeof window.clearTelePortAccountLinkErrorClient === "function") {
                        window.clearTelePortAccountLinkErrorClient();
                      }
                    }
                    if (typeof syncDeviceOnboardingAutoCheckClient === "function") {
                      try { syncDeviceOnboardingAutoCheckClient(); } catch (_se2) {}
                    }
                    if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
                      try { refreshTeleportStatusAmpelBannerClient(); } catch (_re) {}
                    }
                    if (typeof window.syncTvReceiverLifecycleClient === "function") {
                      try { window.syncTvReceiverLifecycleClient(); } catch (_se) {}
                    }
                  }).catch(() => {});
                }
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
          if (
            !loggedInViaInitOrLaunch &&
            sessionToken &&
            !(typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) &&
            !(typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch)
          ) {
            const cachedAuthSnap = readCachedAuthUserSnapshot(sessionToken);
            if (cachedAuthSnap) {
              // Parallel-Boot: Gespeicherte Profildaten sofort nutzen & /auth/me parallel im Hintergrund verifizieren (spart 1 vollen Netzwerk-RTT beim Kaltstart!)
              state.isAuthenticated = true;
              state.hasInitData = Boolean(cachedAuthSnap.hasInitData);
              state.authUser = cachedAuthSnap.user;
              chatId = String(cachedAuthSnap.user.telegramId);
              const verifyingToken = sessionToken;
              bgAuthMePromise = apiFetchJson(API_BASE + "/auth/me").then((r) => {
                if (
                  sessionToken !== verifyingToken ||
                  (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) ||
                  (typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch)
                ) return;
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
                  if (profileChanged) {
                    updateSyncBadge();
                    if (typeof window.renderQuickFilterPillsBarClient === "function") {
                      try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
                    }
                    if (state.currentView === "discover" && typeof renderDiscover === "function" && Array.isArray(state.items) && state.items.length > 0) {
                      try { renderDiscover(); } catch (_rde) {}
                    }
                  }
                } else if (r && (r.ok || r._httpStatus === 401)) {
                  sessionToken = "";
                  try { localStorage.removeItem("tma_session_token"); } catch (e) {}
                  try { localStorage.removeItem("tma_auth_user_v1"); } catch (e) {}
                  state.isAuthenticated = false;
                  state.authUser = null;
                  chatId = "guest";
                  updateSyncBadge();
                  if (typeof window.renderQuickFilterPillsBarClient === "function") {
                    try { window.renderQuickFilterPillsBarClient(); } catch (_qfe) {}
                  }
                  if (state.currentView === "discover" && typeof renderDiscover === "function" && Array.isArray(state.items) && state.items.length > 0) {
                    try { renderDiscover(); } catch (_rde) {}
                  }
                }
              }).catch(() => {});
            } else {
              try {
                const r = await apiFetchJson(API_BASE + "/auth/me");
                if (
                  (typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient()) ||
                  (typeof getClientAuthEpochClient === "function" && getClientAuthEpochClient() !== bootAuthEpoch)
                ) {
                  // Ignoriere veraltete Antwort nach Logout/Login-Wechsel
                } else if (r && r.ok && r.isAuthenticated && r.user) {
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
