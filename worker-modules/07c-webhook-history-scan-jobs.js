  // =========================================================================
  // CHAT-STEUERUNG SCHRITT 2: INTERAKTIVER SCAN-START (/scan, /archiv) & /jobs
  // =========================================================================
  function computeHistoryJobProgressPct(job) {
    if (!job) return 0;
    if (job.status === "completed") return 100;
    const startId = Math.max(1, Number(job.startMsgId || 1));
    const endId = Math.max(startId, Number(job.endMsgId || startId));
    const totalSpan = Math.max(1, (endId - startId) + 1);
    const cur = Number(job.currentCursorId || startId);
    if (job.direction === "desc") {
      const floor = Math.max(startId, Number(job.chunkFloorId || startId));
      const ceil = Math.min(endId, floor + HISTORY_REVERSE_BLOCK_SIZE - 1);
      const doneAboveBlock = Math.max(0, endId - ceil);
      const doneInBlock = Math.max(0, Math.min(ceil - floor + 1, cur - floor));
      return Math.max(0, Math.min(99, Math.round(((doneAboveBlock + doneInBlock) / totalSpan) * 100)));
    }
    const doneAsc = Math.max(0, cur - startId);
    return Math.max(0, Math.min(99, Math.round((doneAsc / totalSpan) * 100)));
  }

  function formatHistoryJobStatusBadge(status) {
    if (status === "running") return "🟢 Läuft";
    if (status === "queued") return "🕒 Warteschlange";
    if (status === "paused") return "⏸️ Pausiert";
    if (status === "flood_wait") return "⏳ Flood-Pause";
    if (status === "completed") return "✅ Fertig";
    if (status === "error") return "⛔ Fehler";
    return `ℹ️ ${String(status || "?")}`;
  }

  function formatDeInt(n) {
    return Number(n || 0).toLocaleString("de-DE");
  }

  function parseHistoryScanRangeArg(rawRangeStr, fallbackEndId = 0) {
    const str = String(rawRangeStr || "").trim();
    const safeFallbackEnd = Math.max(0, Math.min(2000000000, Math.floor(Number(fallbackEndId || 0))));

    if (!str) {
      if (safeFallbackEnd <= 0) {
        return { ok: false, missingEndId: true };
      }
      const startMsgId = Math.max(1, safeFallbackEnd - 2000 + 1);
      return { ok: true, startMsgId, endMsgId: safeFallbackEnd, rangePreset: "2000" };
    }

    if (/^(?:all|alle|komplett|full)$/i.test(str)) {
      if (safeFallbackEnd <= 0) return { ok: false, missingEndId: true };
      return { ok: true, startMsgId: 1, endMsgId: safeFallbackEnd, rangePreset: "all" };
    }

    // Bereich: "1200-4500", "1200..4500", "1200:4500", "1200 4500"
    const rangeMatch = str.match(/^(\d{1,10})\s*(?:-|\.\.|:|\s+)\s*(\d{1,10})$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(2000000000, parseInt(rangeMatch[1], 10)));
      const b = Math.max(1, Math.min(2000000000, parseInt(rangeMatch[2], 10)));
      const startMsgId = Math.min(a, b);
      const endMsgId = Math.max(a, b);
      return { ok: true, startMsgId, endMsgId, rangePreset: "custom" };
    }

    // Einzelzahl: "500" -> letzte N IDs bis fallbackEndId
    const singleMatch = str.match(/^(\d{1,8})$/);
    if (singleMatch) {
      const count = Math.max(1, Math.min(20000000, parseInt(singleMatch[1], 10)));
      if (safeFallbackEnd <= 0) {
        return { ok: false, missingEndId: true, requestedCount: count };
      }
      const startMsgId = Math.max(1, safeFallbackEnd - count + 1);
      const preset = (count === 500 || count === 2000 || count === 5000) ? String(count) : "custom";
      return { ok: true, startMsgId, endMsgId: safeFallbackEnd, rangePreset: preset };
    }

    return { ok: false, error: `Unbekanntes Bereichsformat '${escapeMd(str)}'. Erlaubt sind z. B. \`500\`, \`1200-4500\` oder \`komplett\`.` };
  }

  function applyHistoryDraftRangePreset(draft, preset) {
    if (!draft) return draft;
    const baseEnd = Math.max(1, Number(draft.detectedEndId || draft.endMsgId || 1));
    if (preset === "all") {
      return { ...draft, startMsgId: 1, endMsgId: baseEnd, rangePreset: "all" };
    }
    const n = parseInt(String(preset || "2000"), 10);
    if (Number.isInteger(n) && n > 0) {
      return { ...draft, startMsgId: Math.max(1, baseEnd - n + 1), endMsgId: baseEnd, rangePreset: String(n) };
    }
    return draft;
  }

  async function openHistoryScanDraftForAdmin(env, adminDmId, {
    rawTarget = "",
    titleHint = "",
    detectedEndId = 0,
    usedReplyEndId = false,
    rangeArg = "",
    preferArchive = false,
    extraNote = ""
  } = {}) {
    const { sendMessage } = tgApi(env);
    const resolved = await resolveHistoryCanonicalChannelIdFromChat(env, rawTarget);
    if (!resolved.ok) {
      return await sendMessage(
        adminDmId,
        `⚠️ *Quelle konnte nicht erkannt werden:* ${escapeMd(resolved.error || "Ungültige Eingabe.")}\n\n` +
        `💡 Sende \`/scan\` direkt in der Quellgruppe oder hier mit einem Nachrichten-Link (\`https://t.me/c/.../4500\`).${extraNote}`,
        { reply_markup: { inline_keyboard: [[{ text: "📋 Jobs & Archiv", callback_data: "hc:jobs" }, { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" }]] } }
      );
    }

    const canonicalChatId = resolved.chatId;
    if (await isHistorySystemBlockedChat(env, canonicalChatId)) {
      return await sendMessage(
        adminDmId,
        `⛔ *Scan blockiert:* \`${escapeMd(canonicalChatId)}\` ist als Index-Kanal oder Themen-Archiv konfiguriert und darf nicht selbst als Scan-Quelle genutzt werden (Endlosschleifen-Schutz).${extraNote}`,
        { reply_markup: { inline_keyboard: [[{ text: "⚙️ Index/Archiv öffnen", callback_data: "hc:cfg_ref" }]] } }
      );
    }

    // Chat-Info & Speicherschutz-Prüfung (has_protected_content)
    const chatInfo = await tgApi(env).getChat(canonicalChatId, { bypassCache: false });
    if (chatInfo?.ok && chatInfo.hasProtectedContent) {
      return await sendMessage(
        adminDmId,
        `⛔ *Weiterleitungssperre aktiv:* In *${escapeMd(chatInfo.title || titleHint || canonicalChatId)}* ist \`has_protected_content\` aktiviert.\n` +
        `Telegram blockiert dort \`forwardMessage\`, weshalb kein automatischer Verlaufs-Scan möglich ist.${extraNote}`,
        { reply_markup: { inline_keyboard: [[{ text: "📋 Laufende Jobs", callback_data: "hc:jobs" }]] } }
      );
    }

    const finalTitle = String(titleHint || chatInfo?.title || resolved.title || canonicalChatId).trim().slice(0, 120);
    const effectiveDetectedEnd = Math.max(0, Number(detectedEndId || resolved.messageId || 0));
    const parsedRange = parseHistoryScanRangeArg(rangeArg, effectiveDetectedEnd);
    if (!parsedRange.ok) {
      if (parsedRange.missingEndId) {
        return await sendMessage(
          adminDmId,
          `ℹ️ *Für* *${escapeMd(finalTitle)}* (\`${escapeMd(canonicalChatId)}\`) *fehlt noch die Bis-ID.*\n\n` +
          `So startest du sofort:\n` +
          `• \`/scan\` direkt in der Quellgruppe senden *(Befehl wird dort sofort gelöscht)*\n` +
          `• Oder hier mit Bereich: \`/scan ${escapeMd(canonicalChatId)} 1-5000\`\n` +
          `• Oder einen Nachrichten-Link einfügen: \`https://t.me/c/.../4500\`${extraNote}`,
          { reply_markup: { inline_keyboard: [[{ text: "📋 Jobs & Archiv", callback_data: "hc:jobs" }, { text: "✖️ Schließen", callback_data: "close_bot_msg" }]] } }
        );
      }
      return await sendMessage(adminDmId, `⚠️ ${parsedRange.error}${extraNote}`);
    }

    const [channels, archiveDefaults] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env)
    ]);
    const archiveForum = channels.find(c => c.role === "archive_forum" && c.enabled) || null;
    const enableArchiveMirror = Boolean(preferArchive && archiveForum);

    let archiveMissingNote = "";
    if (preferArchive && !archiveForum) {
      archiveMissingNote = "\nℹ️ _Hinweis: Noch kein aktives Themen-Archiv eingerichtet. Mit `/archiv_set` im Forum kannst du es jederzeit ergänzen._";
    }

    const draft = {
      sourceChatId: canonicalChatId,
      sourceTitle: finalTitle,
      startMsgId: parsedRange.startMsgId,
      endMsgId: parsedRange.endMsgId,
      detectedEndId: effectiveDetectedEnd > 0 ? effectiveDetectedEnd : parsedRange.endMsgId,
      usedReplyEndId: Boolean(usedReplyEndId),
      rangePreset: parsedRange.rangePreset,
      direction: "desc",
      enableArchiveMirror,
      archiveTopicMode: archiveDefaults.topicMode || "type_genre",
      archiveTiming: archiveDefaults.timing || "live",
      archivePinSeriesCard: Boolean(archiveDefaults.pinSeriesCard),
      archiveMaxSeriesTopics: Number(archiveDefaults.maxSeriesTopics || 250),
      enableReactions: false,
      cronEnabled: true,
      createdAt: Date.now()
    };

    await saveHistoryChatAdminState(env, adminDmId, {
      draft,
      awaitingForwardRole: "",
      awaitingForwardExpiresAt: 0,
      awaitingScanPreferArchive: false
    });

    return await renderHistoryScanDraftMenu(env, adminDmId, null, `${extraNote}${archiveMissingNote}`.trim());
  }

  async function renderHistoryScanDraftMenu(env, adminDmId, editMsgId = null, note = "") {
    const { sendMessage, editMessageText } = tgApi(env);
    const [adminState, channels, jobs] = await Promise.all([
      getHistoryChatAdminState(env, adminDmId),
      getHistoryIndexChannelsFromD1(env),
      listHistoryCrawlJobsFromD1(env, 30)
    ]);
    const draft = adminState?.draft || null;
    if (!draft || !draft.sourceChatId) {
      const emptyText = "ℹ️ *Kein aktiver Scan-Entwurf vorhanden* (nach 30 Min. abgelaufen).\nSende `/scan` oder `/archiv` in einer Gruppe oder im Privat-Chat, um neu zu starten.";
      const kb = [[{ text: "📋 Laufende Jobs", callback_data: "hc:jobs" }, { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" }]];
      if (editMsgId) {
        const ed = await editMessageText(adminDmId, editMsgId, emptyText, { reply_markup: { inline_keyboard: kb } });
        if (ed) return ed;
      }
      return await sendMessage(adminDmId, emptyText, { reply_markup: { inline_keyboard: kb } });
    }

    const enabledProbes = channels.filter(c => c.role === "probe_index" && c.enabled);
    const archiveForum = channels.find(c => c.role === "archive_forum" && c.enabled) || null;
    const effectiveArchiveOn = Boolean(draft.enableArchiveMirror && archiveForum);

    // Doppel-Job-Schutz: Prüfen, ob für dieselbe Quelle bereits ein offener Job existiert
    const existingOpenJob = jobs.find(
      j => j.sourceChatId === draft.sourceChatId && ["running", "queued", "paused", "flood_wait"].includes(j.status)
    ) || null;

    const spanCount = Math.max(1, Number(draft.endMsgId) - Number(draft.startMsgId) + 1);
    const estMinutes = enabledProbes.length > 0 ? Math.max(1, Math.ceil(spanCount / (enabledProbes.length * 15))) : 0;
    const estLabel = enabledProbes.length > 0
      ? (estMinutes >= 120 ? `~${(estMinutes / 60).toFixed(1)} Std.` : `~${estMinutes} Min.`)
      : "—";

    const replyTag = draft.usedReplyEndId ? " *(aus Antwort-Nachricht)*" : "";
    const dupBanner = existingOpenJob
      ? `\n⚠️ *Doppel-Job-Hinweis:* Für diese Quelle existiert bereits *Job #${existingOpenJob.id}* (${formatHistoryJobStatusBadge(existingOpenJob.status)}, \`${computeHistoryJobProgressPct(existingOpenJob)} %\`, #${formatDeInt(existingOpenJob.startMsgId)}–#${formatDeInt(existingOpenJob.endMsgId)}).\n`
      : "";
    const noProbeBanner = enabledProbes.length === 0
      ? `\n⛔ *Kein aktiver Index-Kanal!* Richte zuerst mit \`/index_add\` mindestens 1 privaten Index-Kanal ein.\n`
      : "";

    const archSummary = !archiveForum
      ? "⚪ Nicht eingerichtet (`/archiv_set`)"
      : (effectiveArchiveOn
          ? `✅ *AN* → *${escapeMd(archiveForum.label || archiveForum.channelId)}*\n   📁 ${escapeMd(formatArchiveModeShortLabel(draft.archiveTopicMode))} · 🕒 ${draft.archiveTiming === "after_scan" ? "Nach Scan-Ende" : "Live"}${draft.archiveTopicMode === "per_series_plus_genre" ? ` · 📌 Pin: ${draft.archivePinSeriesCard ? "AN" : "AUS"}` : ""}`
          : "⚪ AUS *(nur Mediathek)*");

    const msgText =
      `🚀 *VERLAUFS-SCAN & ARCHIVIERUNG KONFIGURIEREN*\n${SEP}\n` +
      `📡 *Quelle:* *${escapeMd(draft.sourceTitle)}*\n` +
      `   \`${escapeMd(draft.sourceChatId)}\`${replyTag}\n` +
      `🔢 *Bereich:* \`#${formatDeInt(draft.startMsgId)}\` bis \`#${formatDeInt(draft.endMsgId)}\` (\`${formatDeInt(spanCount)}\` IDs · ${estLabel})\n` +
      `🧭 *Richtung:* ${draft.direction === "desc" ? "⬇️ Neueste zuerst (50er-Kontext)" : "⬆️ Älteste zuerst"}\n` +
      `🗂️ *Themen-Archiv:* ${archSummary}\n` +
      `👍 *Reaktionen:* ${draft.enableReactions ? "AN" : "AUS"} · ⏱️ *2-Min-Cron:* ${draft.cronEnabled ? "AN" : "AUS"}\n` +
      `📡 *Index-Pool:* \`${enabledProbes.length}/3\` aktiv` +
      dupBanner +
      noProbeBanner +
      (note ? `\n\n${note}` : "");

    const p = String(draft.rangePreset || "");
    const inline_keyboard = [];
    if (existingOpenJob) {
      inline_keyboard.push([{ text: `📋 Zu bestehendem Job #${existingOpenJob.id} wechseln`, callback_data: `hc:job_v:${existingOpenJob.id}` }]);
    }

    inline_keyboard.push([
      { text: `${p === "500" ? "● " : ""}500`, callback_data: "hc:d_r:500" },
      { text: `${p === "2000" ? "● " : ""}2.000`, callback_data: "hc:d_r:2000" },
      { text: `${p === "5000" ? "● " : ""}5.000`, callback_data: "hc:d_r:5000" },
      { text: `${p === "all" ? "● " : ""}Ab #1`, callback_data: "hc:d_r:all" }
    ]);

    inline_keyboard.push([
      { text: draft.direction === "desc" ? "⬇️ Neueste zuerst" : "⬆️ Älteste zuerst", callback_data: "hc:d_dir" },
      { text: effectiveArchiveOn ? "🗂️ Archiv: AN" : "🗂️ Archiv: AUS", callback_data: "hc:d_arch" }
    ]);

    if (effectiveArchiveOn) {
      const archOptsRow = [
        { text: `📁 ${formatArchiveModeShortLabel(draft.archiveTopicMode)}`, callback_data: "hc:d_mode" },
        { text: draft.archiveTiming === "after_scan" ? "🕒 Nach Scan" : "🕒 Live", callback_data: "hc:d_time" }
      ];
      inline_keyboard.push(archOptsRow);
      if (draft.archiveTopicMode === "per_series_plus_genre") {
        inline_keyboard.push([
          { text: draft.archivePinSeriesCard ? "📌 Serien-Karte anpinnen: AN" : "📌 Serien-Karte anpinnen: AUS", callback_data: "hc:d_pin" }
        ]);
      }
    }

    inline_keyboard.push([
      { text: draft.enableReactions ? "👍 Reaktionen: AN" : "👍 Reaktionen: AUS", callback_data: "hc:d_react" },
      { text: draft.cronEnabled ? "⏱️ 2-Min-Cron: AN" : "⏱️ 2-Min-Cron: AUS", callback_data: "hc:d_cron" }
    ]);

    if (enabledProbes.length > 0) {
      inline_keyboard.push([
        { text: "🚀 Scan jetzt starten", callback_data: "hc:go" },
        { text: "🔎 1-ID-Testprobe", callback_data: "hc:probe" }
      ]);
    } else {
      inline_keyboard.push([{ text: "⚙️ Index-Kanal jetzt einrichten", callback_data: "hc:cfg_ref" }]);
    }

    inline_keyboard.push([
      { text: "📋 Laufende Jobs", callback_data: "hc:jobs" },
      { text: "❌ Abbrechen", callback_data: "hc:d_cancel" }
    ]);

    if (editMsgId) {
      const edited = await editMessageText(adminDmId, editMsgId, msgText, { reply_markup: { inline_keyboard } });
      if (edited) return edited;
    }
    return await sendMessage(adminDmId, msgText, { reply_markup: { inline_keyboard } });
  }

  async function renderHistoryJobsAndArchiveMenu(env, adminDmId, editMsgId = null, { selectedJobId = 0, note = "", confirmDeleteJobId = 0 } = {}) {
    const { sendMessage, editMessageText } = tgApi(env);
    const [jobs, channels] = await Promise.all([
      listHistoryCrawlJobsFromD1(env, 16),
      getHistoryIndexChannelsFromD1(env)
    ]);
    const enabledProbes = channels.filter(c => c.role === "probe_index" && c.enabled);
    const archiveForum = channels.find(c => c.role === "archive_forum") || null;
    const archiveStats = await getArchiveMirrorStatsFromD1(env, archiveForum?.channelId || "");

    const openJobs = jobs.filter(j => ["running", "flood_wait", "queued", "paused", "error"].includes(j.status));
    const displayJobs = openJobs.length > 0 ? openJobs.slice(0, 6) : jobs.slice(0, 4);

    let focusJob = null;
    if (selectedJobId > 0) {
      focusJob = jobs.find(j => j.id === selectedJobId) || null;
    }
    if (!focusJob) {
      focusJob = jobs.find(j => j.status === "running" || j.status === "flood_wait") ||
        openJobs[0] ||
        jobs[0] ||
        null;
    }

    let jobsBlock = "";
    if (displayJobs.length === 0) {
      jobsBlock = `_Noch keine Verlaufs-Scans angelegt._\n💡 Sende \`/scan\` oder \`/archiv\` in einer Quellgruppe, um den ersten Scan zu starten.`;
    } else {
      jobsBlock = displayJobs.map(j => {
        const pct = computeHistoryJobProgressPct(j);
        const selMark = focusJob && focusJob.id === j.id ? "👉 " : "";
        const archTag = j.enableArchiveMirror ? " · 🗂️" : "";
        const cronTag = j.cronEnabled ? " · ⏱️" : " · 🔕";
        return `${selMark}*#${j.id} ${escapeMd(j.sourceTitle || j.sourceChatId)}* (${pct} %)\n` +
          `   ${formatHistoryJobStatusBadge(j.status)} · \`#${formatDeInt(j.startMsgId)}–#${formatDeInt(j.endMsgId)}\` · 🎬 \`${j.mediaFoundCount}\`${archTag}${cronTag}`;
      }).join("\n");
    }

    let focusDetail = "";
    if (focusJob) {
      const span = Math.max(1, focusJob.endMsgId - focusJob.startMsgId + 1);
      const pct = computeHistoryJobProgressPct(focusJob);
      const errLine = focusJob.lastError ? `\n   ⚠️ _${escapeMd(focusJob.lastError)}_` : "";
      const turboActive = Number(focusJob.workerLeaseUntil || 0) > Date.now();
      const turboLine = turboActive ? `\n   🚀 _Browser-Turbo aktiv (Cron pausiert kurz automatisch)_` : "";
      focusDetail =
        `\n\n🎯 *Fokus: Job #${focusJob.id}* (\`${pct} %\` · \`${formatDeInt(focusJob.scannedCount)}/${formatDeInt(span)}\`)\n` +
        `   ${focusJob.direction === "desc" ? "⬇️ Neueste zuerst" : "⬆️ Älteste zuerst"} · 🎬 \`${focusJob.mediaFoundCount}\` Medien · ⏭️ \`${focusJob.skippedExistingCount}\` Skip · ⏱️ Cron: *${focusJob.cronEnabled ? "AN" : "AUS"}*` +
        turboLine +
        errLine;
    }

    const archBlock = archiveForum
      ? `\n\n🗂️ *Themen-Archiv:* *${escapeMd(archiveForum.label || archiveForum.channelId)}*${archiveForum.enabled ? "" : " _(deaktiviert)_"}\n` +
        `   ⏳ Wartend: \`${archiveStats.pending}\` · 🧷 Bis Scan-Ende: \`${archiveStats.held}\` · ✅ Archiviert: \`${archiveStats.posted}\` · ⛔ Fehler: \`${archiveStats.failed}\` · 📁 Themen: \`${archiveStats.topicCount}\``
      : `\n\n🗂️ *Themen-Archiv:* _Nicht konfiguriert (\`/archiv_set\`)._`;

    const turboHint = openJobs.some(j => (j.endMsgId - j.startMsgId) >= 2500)
      ? `\n\n💡 _Tipp für sehr große Verläufe: Im Admin-Panel steht zusätzlich der 🚀 Browser-Turbo zur Verfügung._`
      : "";

    const msgText =
      `📋 *VERLAUFS-JOBS & THEMEN-ARCHIV*\n${SEP}\n` +
      `📡 *Index-Pool:* \`${enabledProbes.length}/3\` aktiv\n\n` +
      `${jobsBlock}` +
      focusDetail +
      archBlock +
      turboHint +
      (note ? `\n\n${note}` : "");

    const inline_keyboard = [];

    // Job-Auswahlleiste bei mehreren Jobs
    if (displayJobs.length > 1) {
      inline_keyboard.push(
        displayJobs.slice(0, 4).map(j => {
          const isSel = focusJob && focusJob.id === j.id;
          const ic = j.status === "running" ? "🟢" : (j.status === "paused" ? "⏸️" : (j.status === "queued" ? "🕒" : (j.status === "completed" ? "✅" : "⚠️")));
          return {
            text: `${isSel ? "● " : ""}#${j.id} ${ic}`,
            callback_data: `hc:job_v:${j.id}`
          };
        })
      );
    }

    // Aktionen für den fokussierten Job
    if (focusJob) {
      const jid = focusJob.id;
      const isRunnable = ["running", "queued", "flood_wait"].includes(focusJob.status);
      const isPausedOrErr = ["paused", "error"].includes(focusJob.status);
      if (confirmDeleteJobId === jid) {
        inline_keyboard.push([
          { text: `🗑️ Ja, Job #${jid} wirklich löschen`, callback_data: `hc:job_delc:${jid}` },
          { text: "↩️ Abbrechen", callback_data: `hc:job_v:${jid}` }
        ]);
      } else {
        const row1 = [];
        if (isRunnable) {
          row1.push({ text: `⏸️ #${jid} Pause`, callback_data: `hc:job_p:${jid}` });
          row1.push({ text: `⚡ 1 Scan-Schritt`, callback_data: `hc:job_s:${jid}` });
        } else if (isPausedOrErr) {
          row1.push({ text: `▶️ #${jid} Fortsetzen`, callback_data: `hc:job_r:${jid}` });
        }
        if (focusJob.status !== "completed") {
          row1.push({ text: focusJob.cronEnabled ? "⏱️ Cron: AN" : "🔕 Cron: AUS", callback_data: `hc:job_c:${jid}` });
        }
        if (row1.length > 0) inline_keyboard.push(row1);
        if (!isRunnable) {
          inline_keyboard.push([{ text: `🗑️ Job #${jid} entfernen`, callback_data: `hc:job_del:${jid}` }]);
        }
      }
    }

    // Archiv-Queue-Aktionen
    if (archiveForum || archiveStats.total > 0) {
      const archRow = [];
      if (archiveStats.pending > 0 && archiveForum?.enabled) {
        archRow.push({ text: "⚡ 4 Archiv-Posts senden", callback_data: "hc:arch_s" });
      }
      if (archiveStats.held > 0) {
        archRow.push({ text: `🔓 ${archiveStats.held} freigeben`, callback_data: "hc:arch_rel" });
      }
      if (archiveStats.failed > 0) {
        archRow.push({ text: `🔁 ${archiveStats.failed} Fehler neu`, callback_data: "hc:arch_ret" });
      }
      if (archRow.length > 0) inline_keyboard.push(archRow);
      if (archiveForum?.enabled) {
        inline_keyboard.push([{ text: "📑 Inhaltsverzeichnis aktualisieren", callback_data: "hc:arch_dir" }]);
      }
    }

    inline_keyboard.push([
      { text: "🔄 Aktualisieren", callback_data: focusJob ? `hc:job_v:${focusJob.id}` : "hc:jobs" },
      { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" },
      { text: "✖️ Schließen", callback_data: "close_bot_msg" }
    ]);

    if (editMsgId) {
      const edited = await editMessageText(adminDmId, editMsgId, msgText, { reply_markup: { inline_keyboard } });
      if (edited) return edited;
    }
    return await sendMessage(adminDmId, msgText, { reply_markup: { inline_keyboard } });
  }

  async function handleHistoryScanAndJobsCommand(env, tgMsg, { isChannelPost = false } = {}) {
    if (!tgMsg || !tgMsg.chat?.id || env._isCustomBotWebhook) return false;
    const rawText = String(tgMsg.text || tgMsg.caption || "").trim();
    const cmdMatch = rawText.match(/^\/(scan|archiv|scan_start|archiv_start|jobs|archiv_status|scan_status|archiv_live|live_archiv|archiv_verzeichnis|archiv_index)(?:@\w+)?(?:\s+(.*))?$/i);
    if (!cmdMatch) return false;

    const cmd = cmdMatch[1].toLowerCase();
    const rawRest = String(cmdMatch[2] || "").trim();

    const adminCtx = await resolveHistoryChatAdminContext(env, tgMsg, { isChannelPost });
    if (!adminCtx.authorized) {
      if (!isChannelPost && !isGroupOrChannelChat(tgMsg.chat.id)) {
        await tgApi(env).sendMessage(tgMsg.chat.id, "🔒 Dieser Befehl steht nur Bot-Administratoren zur Verfügung.");
      }
      return true;
    }

    let deleteWarning = "";
    let commandDeleted = false;
    if (adminCtx.isGroupOrChannel && adminCtx.messageId > 0) {
      commandDeleted = await tgApi(env).deleteMessage(adminCtx.sourceChatId, adminCtx.messageId).catch(() => false);
      if (!commandDeleted) {
        deleteWarning = "\n_ℹ️ Hinweis: Befehl konnte im Quellchat nicht automatisch gelöscht werden (fehlendes Löschrecht)._";
      }
    }

    // 0. /archiv_live oder /live_archiv -> Pro-Gruppe Live-Spiegeln ins Themen-Archiv umschalten
    if (cmd === "archiv_live" || cmd === "live_archiv") {
      let targetCid = "";
      let targetTitle = "";
      let modeArg = "";
      if (adminCtx.isGroupOrChannel) {
        targetCid = adminCtx.sourceChatId;
        targetTitle = adminCtx.sourceTitle;
        modeArg = rawRest.split(/\s+/)[0] || "";
      } else {
        if (!rawRest) {
          await renderAutoIngestStatusMenu(
            env,
            adminCtx.adminDmId,
            null,
            "ℹ️ Tippe unten bei der gewünschten Gruppe auf *🗂️ Archiv: AN/AUS* — oder sende `/archiv_live` direkt in einer Gruppe."
          );
          return true;
        }
        const parts = rawRest.split(/\s+/);
        const resolved = await resolveHistoryCanonicalChannelIdFromChat(env, parts[0]);
        if (!resolved.ok) {
          await renderAutoIngestStatusMenu(env, adminCtx.adminDmId, null, `⚠️ ${escapeMd(resolved.error || "Ungültige Gruppe/Kanal.")}`);
          return true;
        }
        targetCid = resolved.chatId;
        targetTitle = resolved.title || targetCid;
        modeArg = parts[1] || "";
      }

      const [chatsMap, archiveForums] = await Promise.all([
        getAutoIngestChatsMap(env, true),
        getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
      ]);
      const prevEntry = chatsMap[targetCid] || null;
      let nextArchFlag = !Boolean(prevEntry?.archiveMirrorEnabled);
      if (/^(?:on|an|1|ein|enable|true)$/i.test(modeArg)) nextArchFlag = true;
      else if (/^(?:off|aus|0|disable|false)$/i.test(modeArg)) nextArchFlag = false;

      let note = "";
      if (nextArchFlag && await isHistorySystemBlockedChat(env, targetCid)) {
        note = `⛔ *Live-Archiv blockiert:* \`${escapeMd(targetCid)}\` ist ein Index-Kanal oder das Themen-Archiv selbst (Endlosschleifen-Schutz).`;
      } else if (nextArchFlag && archiveForums.length === 0) {
        note = `⚠️ *Noch kein aktives Themen-Archiv eingerichtet.* Sende zuerst \`/archiv_set\` in deiner privaten Forum-Supergruppe.`;
      } else {
        const res = await setAutoIngestChatEnabled(env, targetCid, {
          archiveMirrorEnabled: nextArchFlag,
          title: targetTitle || prevEntry?.title || targetCid,
          chatType: isChannelPost ? "channel" : (adminCtx.isGroupOrChannel ? String(tgMsg.chat.type || "group") : (prevEntry?.chatType || (targetCid.startsWith("-100") ? "channel" : "group"))),
          activatedBy: adminCtx.adminDmId
        });
        if (!res.ok) {
          note = `⚠️ ${escapeMd(res.error || "Konnte Live-Archiv-Status nicht speichern.")}`;
        } else {
          const ingestHint = nextArchFlag && !res.entry?.enabled
            ? "\n_💡 Hinweis: Für diese Gruppe ist `/ingest_on` aktuell pausiert — aktiviere Auto-Ingest unten, damit neue Live-Posts eingesammelt & gespiegelt werden._"
            : "";
          note = nextArchFlag
            ? `🗂️ *Live-Archiv für* *${escapeMd(res.entry.title)}* *eingeschaltet.* Neue Live-Posts werden nach Erkennung automatisch ins Themen-Archiv gespiegelt.${ingestHint}`
            : `⚪ *Live-Archiv für* *${escapeMd(res.entry.title)}* *ausgeschaltet.*`;
        }
      }

      const dmRes = await renderAutoIngestStatusMenu(env, adminCtx.adminDmId, null, `${note}${deleteWarning}`.trim());
      if (!dmRes || !dmRes.ok) {
        await sendHistoryGroupDmFallbackNotice(env, adminCtx.sourceChatId, adminCtx.threadId, isChannelPost);
      }
      return true;
    }

    // 0b. /archiv_verzeichnis (Alias /archiv_index) -> 📌 Inhaltsverzeichnis im Themen-Archiv sofort aktualisieren
    if (cmd === "archiv_verzeichnis" || cmd === "archiv_index") {
      const dirRes = await syncArchiveDirectoryTopic(env, { force: true, subrequestCeiling: 40 });
      const note = dirRes?.ok
        ? `📌 *Inhaltsverzeichnis aktualisiert!* \`${Number(dirRes.topicCount || 0)}\` Themen · \`${Number(dirRes.totalPostedFiles || 0)}\` archivierte Dateien` +
          (dirRes.deepLink ? ` · [Direkt öffnen](${dirRes.deepLink})` : "") +
          deleteWarning
        : `⚠️ *Inhaltsverzeichnis:* ${escapeMd(dirRes?.error || "Aktualisierung fehlgeschlagen.")}${deleteWarning}`;
      const dmRes = await renderHistoryJobsAndArchiveMenu(env, adminCtx.adminDmId, null, { note: note.trim() });
      if (!dmRes || !dmRes.ok) {
        await sendHistoryGroupDmFallbackNotice(env, adminCtx.sourceChatId, adminCtx.threadId, isChannelPost);
      }
      return true;
    }

    // 1. /jobs, /archiv_status, /scan_status -> Zentrale im Admin-DM
    if (cmd === "jobs" || cmd === "archiv_status" || cmd === "scan_status") {
      const dmRes = await renderHistoryJobsAndArchiveMenu(env, adminCtx.adminDmId, null, { note: deleteWarning.trim() });
      if (!dmRes || !dmRes.ok) {
        await sendHistoryGroupDmFallbackNotice(env, adminCtx.sourceChatId, adminCtx.threadId, isChannelPost);
      }
      return true;
    }

    // 2. /scan oder /archiv
    const preferArchive = cmd === "archiv" || cmd === "archiv_start";

    if (adminCtx.isGroupOrChannel) {
      // Echte Antwort (Reply) erkennen — in Forum-Supergruppen NICHT die automatische Topic-Root-Nachricht als Reply werten!
      const isRealReply = Boolean(
        tgMsg.reply_to_message?.message_id &&
        !tgMsg.reply_to_message?.forum_topic_created &&
        (!tgMsg.is_topic_message || Number(tgMsg.reply_to_message.message_id) !== Number(tgMsg.message_thread_id || 0))
      );
      const rawOwnMsgId = Number(tgMsg.message_id || 0);
      const detectedEndId = isRealReply
        ? Number(tgMsg.reply_to_message.message_id)
        : (commandDeleted && rawOwnMsgId > 1 ? rawOwnMsgId - 1 : rawOwnMsgId);

      const dmRes = await openHistoryScanDraftForAdmin(env, adminCtx.adminDmId, {
        rawTarget: adminCtx.sourceChatId,
        titleHint: adminCtx.sourceTitle,
        detectedEndId,
        usedReplyEndId: isRealReply,
        rangeArg: rawRest,
        preferArchive,
        extraNote: deleteWarning
      });
      if (!dmRes || !dmRes.ok) {
        await sendHistoryGroupDmFallbackNotice(env, adminCtx.sourceChatId, adminCtx.threadId, isChannelPost);
      }
      return true;
    }

    // Im Privat-Chat: ohne Argumente -> Weiterleitungs-/Link-Prompt aktivieren
    if (!rawRest) {
      await saveHistoryChatAdminState(env, adminCtx.adminDmId, {
        awaitingForwardRole: "scan_source",
        awaitingForwardExpiresAt: Date.now() + HISTORY_CHAT_FORWARD_TTL_MS,
        awaitingScanPreferArchive: preferArchive
      });
      const modeTitle = preferArchive ? "ARCHIVIERUNG & VERLAUFS-SCAN" : "VERLAUFS-SCAN STARTEN";
      await tgApi(env).sendMessage(
        adminCtx.adminDmId,
        `🚀 *${modeTitle}*\n${SEP}\n` +
        `Wähle deine Quellgruppe bzw. deinen Quellkanal auf einem dieser 3 Wege:\n\n` +
        `1️⃣ *Direkt in der Quellgruppe:* Sende dort \`/${preferArchive ? "archiv" : "scan"}\` *(optional als Antwort auf einen Post oder mit \`500\` / \`1200-4500\`)* — der Befehl wird in der Gruppe sofort gelöscht.\n` +
        `2️⃣ *Kanal-Post weiterleiten:* Leite jetzt einfach einen Beitrag aus dem Quellkanal hierher weiter.\n` +
        `3️⃣ *Link / ID senden:* Füge jetzt hier einen Nachrichten-Link (\`https://t.me/c/.../4500\`) oder \`-100... 1-5000\` ein.`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "📋 Laufende Jobs & Archiv", callback_data: "hc:jobs" }, { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" }],
              [{ text: "❌ Abbrechen", callback_data: "hc:d_cancel" }]
            ]
          }
        }
      );
      return true;
    }

    // Im Privat-Chat mit Argumenten: /scan <link|-100...|@user> [N | Von-Bis]
    const firstTok = rawRest.split(/\s+/)[0];
    const restRange = rawRest.slice(firstTok.length).trim();
    await openHistoryScanDraftForAdmin(env, adminCtx.adminDmId, {
      rawTarget: firstTok,
      rangeArg: restRange,
      preferArchive
    });
    return true;
  }

  async function renderAutoIngestStatusMenu(env, targetChatId, editMsgId = null, note = "") {
    const { sendMessage, editMessageText } = tgApi(env);
    const [chatsMap, statsRes, archiveForums] = await Promise.all([
      getAutoIngestChatsMap(env, true),
      getChannelIngestInboxStatsFromD1(env),
      getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
    ]);
    const activeArchiveForum = archiveForums[0] || null;
    const statsByChat = new Map((statsRes.chats || []).map(c => [String(c.chatId), c]));
    const entries = Object.values(chatsMap || {}).sort((a, b) => Number(b.enabled) - Number(a.enabled) || (b.updatedAt || 0) - (a.updatedAt || 0));

    let lines = "";
    const inline_keyboard = [];
    if (entries.length === 0) {
      lines = `_Noch keine Gruppen oder Kanäle freigeschaltet._\n\n` +
        `💡 *Aktivieren:*\n` +
        `• In einer Gruppe oder einem Kanal \`/ingest_on\` senden\n` +
        `• Oder hier im Privat-Chat: \`/ingest_on -1001234567890\``;
    } else {
      lines = entries.slice(0, 12).map(e => {
        const st = statsByChat.get(String(e.chatId));
        const icon = e.enabled ? "🟢" : "⚪";
        const archBadge = e.archiveMirrorEnabled ? " · 🗂️ *Live-Archiv*" : "";
        const qInfo = st
          ? `📥 ${st.pending} wartend · ✅ ${st.done} · 👀 ${st.review}`
          : `📥 0 wartend`;
        return `${icon} *${escapeMd(e.title || e.chatId)}*${archBadge}\n   \`${escapeMd(String(e.chatId))}\` · ${qInfo}`;
      }).join("\n");
      for (const e of entries.slice(0, 6)) {
        const cid = String(e.chatId);
        const shortName = String(e.title || cid).slice(0, 14);
        const archOn = Boolean(e.archiveMirrorEnabled);
        inline_keyboard.push([
          {
            text: e.enabled ? `⏸️ ${shortName}` : `▶️ ${shortName}`,
            callback_data: e.enabled ? `ingst_off_${cid}` : `ingst_on_${cid}`
          },
          {
            text: archOn ? "🗂️ Archiv: AN" : "🗂️ Archiv: AUS",
            callback_data: archOn ? `ingst_arch_off_${cid}` : `ingst_arch_on_${cid}`
          }
        ]);
      }
    }

    inline_keyboard.push([
      { text: "⚡ Wartende jetzt verarbeiten", callback_data: "ingst_flush_all" },
      { text: "📋 Jobs & Archiv", callback_data: "hc:jobs" }
    ]);
    inline_keyboard.push([
      { text: "🔄 Aktualisieren", callback_data: "ingst_refresh" },
      { text: "✖️ Schließen", callback_data: "close_bot_msg" }
    ]);

    const t = statsRes.totals || {};
    const archHeader = activeArchiveForum
      ? `🗂️ *Themen-Archiv:* *${escapeMd(activeArchiveForum.label || activeArchiveForum.channelId)}* _(Live-Spiegeln pro Gruppe umschaltbar)_\n`
      : `🗂️ *Themen-Archiv:* _Nicht konfiguriert (\`/archiv_set\`)_\n`;
    const msgText =
      `📥 *AUTO-INGEST QUELLEN & STAGING-INBOX*\n${SEP}\n` +
      `📊 *Gesamt-Inbox:* \`${t.pending || 0}\` wartend • \`${t.processing || 0}\` aktiv • \`${t.done || 0}\` fertig • \`${t.review || 0}\` Review\n` +
      `${archHeader}\n` +
      `${lines}` +
      (note ? `\n\n${note}` : "") +
      `\n\n💡 _Eingehende Posts aus 🟢 aktiven Quellen werden still gesammelt und mit \`/archiv_live\` optional auch automatisch ins Themen-Archiv gespiegelt._`;

    if (editMsgId) {
      const edited = await editMessageText(targetChatId, editMsgId, msgText, { reply_markup: { inline_keyboard } });
      if (edited) return edited;
    }
    return await sendMessage(targetChatId, msgText, { reply_markup: { inline_keyboard } });
  }

  async function handleAutoIngestCommand(env, tgMsg, { isChannelPost = false } = {}) {
    if (!tgMsg || !tgMsg.chat?.id || env._isCustomBotWebhook) return false;
    const rawText = String(tgMsg.text || tgMsg.caption || "").trim();
    const cmdMatch = rawText.match(/^\/(ingest_on|ingest_off|ingest_status|ingest_flush|autoingest)(?:@\w+)?(?:\s+([^\s]+))?(?:\s+(.*))?$/i);
    if (!cmdMatch) return false;

    const rawCmd = cmdMatch[1].toLowerCase();
    let action = rawCmd === "ingest_on"
      ? "on"
      : (rawCmd === "ingest_off" ? "off" : (rawCmd === "ingest_flush" ? "flush" : "status"));
    let argTarget = String(cmdMatch[2] || "").trim();
    let argExtra = String(cmdMatch[3] || "").trim();
    if (rawCmd === "autoingest") {
      if (/^(?:on|an|1|enable)$/i.test(argTarget)) {
        action = "on";
        argTarget = argExtra.split(/\s+/)[0] || "";
      } else if (/^(?:off|aus|0|disable)$/i.test(argTarget)) {
        action = "off";
        argTarget = argExtra.split(/\s+/)[0] || "";
      } else if (/^(?:flush|run|now)$/i.test(argTarget)) {
        action = "flush";
        argTarget = argExtra.split(/\s+/)[0] || "";
      } else {
        action = "status";
      }
    }

    const chatId = tgMsg.chat.id;
    const isGroupOrChannel = isChannelPost || isGroupOrChannelChat(chatId);
    const { sendMessage, deleteMessage, setMessageReaction } = tgApi(env);

    // Striktes Admin-Gate (Privat/Gruppe via senderId, Kanal via getChatAdministrators)
    let authorized = false;
    let actorId = tgMsg.from?.id ? String(tgMsg.from.id) : (isChannelPost ? "channel_admin" : "");
    if (isChannelPost) {
      authorized = await verifyChannelAutoIngestAdminAccess(env, chatId);
    } else if (tgMsg.from?.id) {
      authorized = await isTelegramBotAdmin(env, tgMsg.from.id);
    }

    if (!authorized) {
      if (!isGroupOrChannel) {
        await sendMessage(chatId, `🔒 *Nur für Bot-Administratoren.*`, {
          reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] }
        });
      }
      return true;
    }

    if (action === "flush") {
      const targetFlushChat = isGroupOrChannel ? String(chatId) : (argTarget && /^-\d{4,}$/.test(argTarget) ? argTarget : null);
      const flushRes = await runScheduledChannelIngestFlush(env, {
        source: "command_flush",
        forceFlush: true,
        filterChatId: targetFlushChat,
        maxResolvePerRun: 6
      });
      if (isChannelPost) {
        await setMessageReaction(chatId, tgMsg.message_id, "👍").catch(() => {});
        await deleteMessage(chatId, tgMsg.message_id).catch(() => {});
        return true;
      }
      const note =
        `⚡ *Sammel-Flush abgeschlossen:* ` +
        `\`${flushRes.processedVideos}\` Video(s) · \`${flushRes.added}\` neu · \`${flushRes.upgraded}\` Upgrade/4K · ` +
        `\`${flushRes.duplicates}\` Duplikat · \`${flushRes.review}\` Review · \`${flushRes.subtitlesLinked}\` Untertitel` +
        (flushRes.remainingPending > 0 ? ` · _${flushRes.remainingPending} noch wartend_` : "");
      if (isGroupOrChannel) {
        const sent = await sendMessage(chatId, note);
        const ctx = typeof getActiveWorkerCtx === "function" ? getActiveWorkerCtx() : null;
        if (sent?.result?.message_id && ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil((async () => {
            await new Promise(r => setTimeout(r, 12000));
            await deleteMessage(chatId, sent.result.message_id).catch(() => {});
          })());
        }
        return true;
      }
      await renderAutoIngestStatusMenu(env, chatId, null, note);
      return true;
    }

    if (action === "status") {
      if (isChannelPost) {
        const enabled = await isAutoIngestChatEnabled(env, chatId);
        await setMessageReaction(chatId, tgMsg.message_id, enabled ? "👍" : "👌").catch(() => {});
        return true;
      }
      if (isGroupOrChannel) {
        const enabled = await isAutoIngestChatEnabled(env, chatId);
        const stRes = await getChannelIngestInboxStatsFromD1(env, String(chatId));
        const st = stRes.chats?.[0] || { pending: 0, done: 0, review: 0 };
        const sent = await sendMessage(
          chatId,
          `📥 *Auto-Ingest Status:* ${enabled ? "🟢 *AKTIV*" : "⚪ *INAKTIV*"}\n` +
          `Wartend: \`${st.pending}\` • Fertig: \`${st.done}\` • Review: \`${st.review}\``
        );
        const ctx = typeof getActiveWorkerCtx === "function" ? getActiveWorkerCtx() : null;
        if (sent?.result?.message_id && ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil((async () => {
            await new Promise(r => setTimeout(r, 12000));
            await deleteMessage(chatId, sent.result.message_id).catch(() => {});
          })());
        }
        return true;
      }
      await renderAutoIngestStatusMenu(env, chatId);
      return true;
    }

    // Ziel-Chat bestimmen: in Gruppe/Kanal immer der aktuelle Chat, im Privat-Chat per Argument (z. B. /ingest_on -1001234567890)
    const targetChatId = isGroupOrChannel ? String(chatId) : argTarget;
    if (!targetChatId || !/^-\d{4,}$/.test(targetChatId)) {
      if (!isGroupOrChannel) {
        await sendMessage(
          chatId,
          `ℹ️ *Verwendung im Privat-Chat:*\n\`/ingest_${action} -1001234567890\`\n\n_Oder schreibe \`/ingest_${action}\` direkt in die gewünschte Gruppe bzw. den Kanal._`
        );
      }
      return true;
    }

    const enableFlag = action === "on";
    if (enableFlag && typeof isHistorySystemBlockedChat === "function" && await isHistorySystemBlockedChat(env, targetChatId)) {
      const warnMsg = `⛔ *Auto-Ingest blockiert:* \`${escapeMd(targetChatId)}\` ist als Index-Kanal oder Themen-Archiv konfiguriert und darf nicht selbst eingespeist werden (Schutz vor Endlosschleifen).`;
      if (!isChannelPost) {
        await sendMessage(chatId, warnMsg);
      }
      return true;
    }
    const title = isGroupOrChannel
      ? String(tgMsg.chat.title || tgMsg.chat.username || `Chat ${targetChatId}`)
      : (argExtra || `Chat ${targetChatId}`);
    const chatType = isChannelPost ? "channel" : (isGroupOrChannel ? String(tgMsg.chat.type || "group") : (targetChatId.startsWith("-100") ? "channel" : "group"));

    const res = await setAutoIngestChatEnabled(env, targetChatId, {
      enabled: enableFlag,
      title,
      chatType,
      activatedBy: actorId
    });

    if (isChannelPost) {
      await setMessageReaction(chatId, tgMsg.message_id, enableFlag ? "👍" : "👌").catch(() => {});
      await deleteMessage(chatId, tgMsg.message_id).catch(() => {});
      return true;
    }

    if (isGroupOrChannel) {
      const sent = await sendMessage(
        chatId,
        enableFlag
          ? `✅ *Stiller Auto-Ingest für diese Gruppe aktiviert.*\n_Neue Filme, Serien & Untertitel werden still gesammelt und im Kontext verarbeitet (nur Emoji-Reaktion, kein Chat-Spam)._`
          : `⏸️ *Auto-Ingest für diese Gruppe deaktiviert.*`
      );
      const ctx = typeof getActiveWorkerCtx === "function" ? getActiveWorkerCtx() : null;
      if (sent?.result?.message_id && ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil((async () => {
          await new Promise(r => setTimeout(r, 12000));
          await deleteMessage(chatId, sent.result.message_id).catch(() => {});
        })());
      }
      return true;
    }

    if (!res.ok) {
      await sendMessage(chatId, `⚠️ ${escapeMd(res.error || "Konnte Chat nicht speichern.")}`);
      return true;
    }
    await renderAutoIngestStatusMenu(
      env,
      chatId,
      null,
      enableFlag
        ? `✅ *Quelle \`${escapeMd(targetChatId)}\` erfolgreich aktiviert.*`
        : `⏸️ *Quelle \`${escapeMd(targetChatId)}\` deaktiviert.*`
    );
    return true;
  }

  // ============================================================================
  // STUFE 2 (HIGH-VOLUME 500+): VERZÖGERTE SMART-SAMMEL-ENGINE + PARSER-ADAPTER
  // ============================================================================
  const INGEST_SETTLE_WINDOW_MS = 2 * 60 * 1000; // 2 Min. Ruhezeit nach letztem Post
  const INGEST_BACKLOG_THRESHOLD = 40;           // Ab 40 wartenden Posts schon während des Uploads starten
  const INGEST_MAX_AGE_TRIGGER_MS = 5 * 60 * 1000; // Oder sobald ältester Post >= 5 Min. wartet

  function getQualityRankForUpgrade(qualityStr) {
    const q = String(qualityStr || "").toLowerCase();
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1080|fhd|fullhd/.test(q)) return 4;
    if (/720|\bhd\b/.test(q)) return 3;
    if (/480|576|\bsd\b|dvd/.test(q)) return 2;
    if (/360/.test(q)) return 1;
    return 0;
  }

  // ZENTRALER AUSTAUSCHBARER PARSER-ADAPTER (für das morgige Parsing-Update an genau 1 Stelle gekapselt!)
  function extractSmartGroupedEntriesFromInboxWindow(chatMeta, windowRows = [], contextCarryover = null) {
    const anchorMessages = Array.isArray(contextCarryover?.anchorMessages)
      ? contextCarryover.anchorMessages
          .filter(m => m && typeof m === "object")
          .slice(-3)
          .map((m, idx) => ({
            ...m,
            id: Number(m.id || m.msg_id || (idx + 1)),
            msg_id: Number(m.id || m.msg_id || (idx + 1)),
            _isCarryoverAnchor: true
          }))
      : [];
    const anchorMsgIdSet = new Set(anchorMessages.map(m => Number(m.id || m.msg_id)));

    const currentMessages = (windowRows || [])
      .map(r => {
        const p = (r.payload && typeof r.payload === "object") ? { ...r.payload } : {};
        p.id = Number(r.messageId || p.id || p.msg_id || 0);
        p.msg_id = p.id;
        p.type = "message";
        if (!p.chat_id) p.chat_id = String(chatMeta?.chatId || r.chatId || "");
        return p;
      })
      .filter(m => m.id > 0);

    // Falls Carryover-Anker eine ältere message_id haben als das aktuelle Fenster, bleiben sie sauber vorn
    // (Distanz bis 250 erlaubt, damit Serien-Poster auch über mehrere 40er-/200er-Fenster bei 500+ Folgen erhalten bleiben!)
    const firstCurId = currentMessages.length > 0 ? currentMessages[0].id : 0;
    const safeAnchors = anchorMessages.filter(a => firstCurId === 0 || ((firstCurId - Number(a.id)) <= 250 && Number(a.id) < firstCurId));

    const syntheticBackupJson = {
      id: String(chatMeta?.chatId || ""),
      name: String(chatMeta?.title || chatMeta?.chatId || "Kanal-Inbox"),
      messages: [...safeAnchors, ...currentMessages]
    };

    // Nutzt 1:1 dieselbe Smart-Kontext-Logik wie der JSON-Backup-Importer!
    const detected = detectAndExtractTelegramBackupOrJson(syntheticBackupJson, null);
    const entries = (detected?.entries || []).filter(e => {
      const mid = Number(e?.msg_id || e?.message_id || 0);
      return mid > 0 && !anchorMsgIdSet.has(mid);
    });

    // Finde Untertitel-Zeilen, die bereits an ein Video gekoppelt wurden vs. eigenständige (z. B. nachgereicht im nächsten Fenster)
    const boundSubtitleMsgIds = new Set();
    for (const ent of entries) {
      if (Array.isArray(ent.subtitle_files)) {
        for (const sf of ent.subtitle_files) {
          if (sf?.message_id) boundSubtitleMsgIds.add(Number(sf.message_id));
        }
      }
    }
    const standaloneSubtitles = (windowRows || []).filter(
      r => r.msgKind === "subtitle" && !boundSubtitleMsgIds.has(Number(r.messageId))
    );

    // Kontext-Anker für das nächste Fenster sichern (letzte max. 2 Kontext-/Header-Posts)
    const trailingAnchors = currentMessages
      .filter(m => !m.telegram_file_id || m.media_type === "photo" || /\b(?:Staffel|Season)\s*0*\d{1,2}\b/i.test(String(m.text || "")))
      .slice(-2)
      .map(m => ({
        id: m.id,
        msg_id: m.id,
        type: "message",
        chat_id: m.chat_id,
        text: String(m.text || "").slice(0, 600),
        photo: m.photo,
        media_type: m.media_type === "photo" ? "photo" : undefined
      }));

    return {
      entries,
      boundSubtitleMsgIds,
      standaloneSubtitles,
      nextAnchorMessages: trailingAnchors.length > 0 ? trailingAnchors : safeAnchors
    };
  }

  // SMART WINDOW CUT: Schneidet niemals einen offenen Kontext-Header oder eine laufende Media-Group am Batch-Ende ab!
  function applySmartWindowCut(rows, { windowLimit = 50, forceFlush = false, now = Date.now() } = {}) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return { processRows: [], holdBackRows: [] };
    }
    const lastRow = rows[rows.length - 1];
    const isFullWindow = rows.length >= windowLimit;
    const newestAgeMs = lastRow?.createdAt ? (now - Number(lastRow.createdAt)) : INGEST_SETTLE_WINDOW_MS;
    const isActivelyUploading = newestAgeMs < 90 * 1000;

    if (forceFlush || (!isFullWindow && !isActivelyUploading)) {
      return { processRows: rows, holdBackRows: [] };
    }

    let cutIdx = rows.length;
    // 1. Falls am Fensterende eine Media-Group mitten im Block endet, diese komplett fürs nächste Fenster aufheben
    const tailGroupId = rows[cutIdx - 1]?.mediaGroupId;
    if (tailGroupId) {
      let gStart = cutIdx - 1;
      while (gStart > 0 && rows[gStart - 1]?.mediaGroupId === tailGroupId) {
        gStart--;
      }
      if (gStart > 0) cutIdx = gStart;
    }

    // 2. Nachlaufende reine Kontext-/Poster-Posts am Fensterende aufheben (deren Videos kommen wahrscheinlich gleich!)
    while (cutIdx > 1 && rows[cutIdx - 1]?.msgKind === "context") {
      const ctxAge = rows[cutIdx - 1]?.createdAt ? (now - Number(rows[cutIdx - 1].createdAt)) : 0;
      if (ctxAge > INGEST_MAX_AGE_TRIGGER_MS && !isFullWindow) break;
      cutIdx--;
    }

    if (cutIdx <= 0) {
      return { processRows: rows, holdBackRows: [] };
    }
    return {
      processRows: rows.slice(0, cutIdx),
      holdBackRows: rows.slice(cutIdx)
    };
  }

  async function dispatchAdaptiveInboxReactions(env, chatId, reactionQueue = []) {
    if (!Array.isArray(reactionQueue) || reactionQueue.length === 0) {
      return { sent: 0, deferredIds: [], skippedIds: [], rateLimited: false };
    }
    const prioOf = (emoji) => {
      if (emoji === "👀") return 1;
      if (emoji === "🔥") return 2;
      if (emoji === "👍") return 3;
      if (emoji === "✍") return 4;
      return 5;
    };
    const sorted = [...reactionQueue].sort((a, b) => prioOf(a.emoji) - prioOf(b.emoji) || Number(a.messageId) - Number(b.messageId));
    const { setMessageReaction } = tgApi(env);
    let sent = 0;
    let rateLimited = false;
    const deferredIds = [];
    const skippedIds = [];

    for (const item of sorted) {
      const p = prioOf(item.emoji);
      if (rateLimited || !hasSubrequestBudget(38)) {
        if (p <= 3) deferredIds.push(item.rowId);
        else skippedIds.push(item.rowId);
        continue;
      }
      const res = await setMessageReaction(chatId, item.messageId, item.emoji, { fallbackEmoji: "👍" });
      if (res?.ok) {
        sent++;
      } else if (res?.rateLimited) {
        rateLimited = true;
        if (p <= 3) deferredIds.push(item.rowId);
        else skippedIds.push(item.rowId);
      } else {
        skippedIds.push(item.rowId);
      }
    }
    return { sent, deferredIds, skippedIds, rateLimited };
  }

  async function flushChannelIngestWindow(env, chatId, options = {}) {
    const cid = String(chatId || "").trim();
    const maxResolvePerRun = Math.max(1, Math.min(10, Number(options.maxResolvePerRun || 6)));
    const defaultWindowLimit = Math.max(12, Math.min(20, maxResolvePerRun * 2 + 6));
    const windowLimit = Math.max(5, Math.min(60, Number(options.windowLimit || defaultWindowLimit)));
    const forceFlush = Boolean(options.forceFlush);
    const now = Date.now();

    const summary = {
      chatId: cid,
      claimed: 0,
      heldBack: 0,
      processedVideos: 0,
      added: 0,
      upgraded: 0,
      duplicates: 0,
      review: 0,
      subtitlesLinked: 0,
      reactionsSent: 0,
      reactionsDeferred: 0,
      stoppedByBudget: false
    };

    const claimedRows = await claimPendingChannelIngestWindowFromD1(env, cid, windowLimit, 90000, {
      skipLockRelease: Boolean(options.skipLockRelease)
    });
    if (!claimedRows || claimedRows.length === 0) return summary;
    summary.claimed = claimedRows.length;

    const { processRows, holdBackRows } = applySmartWindowCut(claimedRows, { windowLimit, forceFlush, now });
    summary.heldBack = holdBackRows.length;

    const rowUpdates = [];
    for (const hr of holdBackRows) {
      rowUpdates.push({ id: hr.id, status: "pending", reactionPending: 0 });
    }
    if (processRows.length === 0) {
      await markChannelIngestRowsStatusInD1(env, rowUpdates);
      return summary;
    }

    const chatCfg = options.chatCfg && typeof options.chatCfg === "object"
      ? options.chatCfg
      : ((await getAutoIngestChatsMap(env, false))[cid] || { chatId: cid, title: processRows[0]?.chatTitle || cid });

    // Carryover-Monotonie-Wächter: verhindert Kontext-Verseuchung zwischen Rückwärts-Blöcken & Live-Webhook-Posts!
    const rawCarryover = chatCfg.lastContextSnapshot || null;
    const getSnapMaxMsgId = (snap) => {
      if (!snap || typeof snap !== "object") return 0;
      const direct = Number(snap.maxMessageId || 0);
      if (direct > 0) return direct;
      const anchors = Array.isArray(snap.anchorMessages) ? snap.anchorMessages : [];
      return anchors.reduce((acc, m) => Math.max(acc, Number(m?.id || m?.msg_id || 0)), 0);
    };
    const existingCarryMaxMsgId = getSnapMaxMsgId(rawCarryover);
    const firstWindowMsgId = Number(processRows[0]?.messageId || 0);
    const carryoverIsMonotonic = Boolean(
      rawCarryover &&
      (
        existingCarryMaxMsgId <= 0 ||
        (firstWindowMsgId > existingCarryMaxMsgId && (firstWindowMsgId - existingCarryMaxMsgId) <= 80)
      )
    );
    const carryover = carryoverIsMonotonic ? rawCarryover : null;

    const { entries, boundSubtitleMsgIds, standaloneSubtitles, nextAnchorMessages } =
      extractSmartGroupedEntriesFromInboxWindow(chatCfg, processRows, carryover);

    const rowByMsgId = new Map(processRows.map(r => [Number(r.messageId), r]));
    const suppressedReactionRowIds = new Set(
      processRows.filter(r => r.suppressReaction || r.payload?._suppressReaction).map(r => r.id)
    );
    const handledRowIds = new Set();
    const reactionQueue = [];
    const reviewLogsToSave = [];
    const vipPlaylistItems = [];
    const archiveQueueItems = [];
    const archiveCtxCache = {};

    // In-Batch Serien-Kontext-Cache (spart bei 500+ Serien-Drops bis zu 80% TMDB-Suchanfragen!)
    const seriesTmdbCache = new Map();
    if (carryover?.lastSeriesNormTitle && carryover?.lastSeriesTmdbId) {
      seriesTmdbCache.set(String(carryover.lastSeriesNormTitle), Number(carryover.lastSeriesTmdbId));
    }

    let lastResolvedRef = memoryFallback.get(`last_ingested_media_${cid}`) || null;
    let lastSeriesCarry = carryover?.lastSeriesTmdbId
      ? { normTitle: carryover.lastSeriesNormTitle || "", tmdbId: Number(carryover.lastSeriesTmdbId) }
      : null;

    let resolvedCountInRun = 0;
    let budgetExhaustedAtIdx = -1;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const msgId = Number(entry?.msg_id || entry?.message_id || 0);
      const srcRow = rowByMsgId.get(msgId);
      if (!srcRow) continue;

      if (resolvedCountInRun >= maxResolvePerRun || !hasSubrequestBudget(30)) {
        budgetExhaustedAtIdx = i;
        summary.stoppedByBudget = true;
        break;
      }

      // Serien-Cache-Treffer im Batch nutzen, wenn kein expliziter tmdb_id vorliegt
      const enrichedEntry = { ...entry };
      if (enrichedEntry.isSeries && !enrichedEntry.tmdb_id && enrichedEntry.cleanTitle) {
        const normSeriesKey = normalizeText(enrichedEntry.cleanTitle).toLowerCase().trim();
        if (normSeriesKey && seriesTmdbCache.has(normSeriesKey)) {
          enrichedEntry.tmdb_id = seriesTmdbCache.get(normSeriesKey);
        }
      }

      // Automatische tg_export_-Heilung für historische JSON-Import-Einträge (0 D1-Writes, wenn kein Legacy-Export existiert!)
      if (srcRow.ingestPriority < 10 && srcRow.payload?.telegram_file_id && msgId > 0) {
        const rawChanNum = String(cid).replace(/^-100/, "").replace(/^-/, "");
        const candidateExportId = `tg_export_${rawChanNum}_${msgId}`;
        await replaceExportFileIdInD1(env, candidateExportId, srcRow.payload.telegram_file_id, srcRow.payload.telegram_unique_id || null).catch(() => {});
      }

      // Bestehende Maximal-Qualität vor dem Speichern prüfen (für präzise 🔥 4K-Upgrade-Erkennung!)
      let prevBestQualityRank = 0;
      const incomingRank = getQualityRankForUpgrade(enrichedEntry.quality || detectVideoQuality(srcRow.payload || {}, enrichedEntry.raw_text || "", enrichedEntry.raw_file_name || ""));

      const resolved = await resolveAndIngestMediaEntry(env, enrichedEntry, null, {
        returnUnmatched: true,
        registerAsVipStream: false
      });
      resolvedCountInRun++;
      summary.processedVideos++;
      handledRowIds.add(srcRow.id);

      const isReviewCase = Boolean(
        !resolved ||
        !resolved.ok ||
        resolved.unmatched ||
        resolved.contextError ||
        resolved.isUncertain
      );

      if (isReviewCase) {
        summary.review++;
        rowUpdates.push({
          id: srcRow.id,
          status: "review",
          resultEmoji: "👀",
          reactionPending: 0,
          resolvedTmdbId: resolved?.tmdbId || null,
          resolvedType: resolved?.typeCode || null
        });
        reactionQueue.push({ rowId: srcRow.id, messageId: msgId, emoji: "👀" });
        reviewLogsToSave.push({
          msgId,
          stage: "CHANNEL_INGEST",
          status: resolved?.contextError || resolved?.isUncertain ? "CONFLICT" : "TMDB_NOT_FOUND",
          reviewReasonCode: resolved?.reviewReasonCode || "TMDB_NOT_FOUND",
          reason: resolved?.errorReason || `Kanal-/Gruppen-Upload aus "${chatCfg.title || cid}" konnte nicht sicher zugeordnet werden.`,
          fileName: String(enrichedEntry.raw_file_name || enrichedEntry.filename || srcRow.payload?.file_name || ""),
          textPreview: String(enrichedEntry.raw_text || srcRow.payload?.text || "").slice(0, 240),
          parsedTitle: String(resolved?.parsedTitle || resolved?.parsed?.cleanTitle || enrichedEntry.cleanTitle || ""),
          matchedTitle: resolved?.matchedTitle || resolved?.cleanTitle || null,
          season: resolved?.season ?? enrichedEntry.season ?? null,
          episode: resolved?.episode ?? enrichedEntry.episode ?? null,
          tmdbQuery: String(resolved?.parsed?.cleanTitle || enrichedEntry.cleanTitle || ""),
          tmdbResult: resolved?.matchedTitle || "Kein Treffer",
          tmdbId: resolved?.tmdbId || null,
          typeCode: resolved?.typeCode || (enrichedEntry.isSeries ? "s" : "m"),
          details: {
            chatId: cid,
            chatTitle: chatCfg.title || cid,
            rawEntry: {
              ...enrichedEntry,
              telegram_file_id: srcRow.payload?.telegram_file_id || enrichedEntry.telegram_file_id || null,
              telegram_unique_id: srcRow.payload?.telegram_unique_id || enrichedEntry.telegram_unique_id || null,
              file_size: srcRow.payload?.file_size || enrichedEntry.file_size || null,
              mime_type: srcRow.payload?.mime_type || enrichedEntry.mime_type || "video/mp4",
              msg_id: msgId,
              message_id: msgId,
              chat_id: cid
            },
            candidates: Array.isArray(resolved?.candidates) ? resolved.candidates.slice(0, 5) : []
          }
        });
      } else {
        // Prüfe echtes Qualitäts-Upgrade (z. B. 720p -> 1080p, 1080p -> 4K/2160p oder Clean ersetzt CAM/TS)
        let prevBestQualityLabel = "";
        if (resolved.ingestStatus === "merged_quality") {
          try {
            const existingFiles = resolved.typeCode === "s"
              ? await getEpisodeFilesFromD1(env, resolved.tmdbId, resolved.season ?? 1, resolved.episode || 1)
              : await getMovieFilesFromD1(env, resolved.tmdbId, false);
            for (const f of (existingFiles || [])) {
              if (String(f.telegram_file_id || "") === String(srcRow.payload?.telegram_file_id || "")) continue;
              const rRank = getQualityRankForUpgrade(f.quality);
              if (rRank > prevBestQualityRank) {
                prevBestQualityRank = rRank;
                prevBestQualityLabel = String(f.quality || "").trim();
              }
            }
          } catch (_e) {}
        }

        let emoji = "👍";
        const isTrueQualityUpgrade =
          resolved.ingestStatus === "replaced_prerelease" ||
          (resolved.ingestStatus === "merged_quality" && prevBestQualityRank > 0 && incomingRank > prevBestQualityRank);
        const isDuplicateOrLowerQuality =
          resolved.ingestStatus === "duplicate" ||
          resolved.ingestStatus === "skipped_prerelease" ||
          (resolved.ingestStatus === "merged_quality" && !isTrueQualityUpgrade);
        if (resolved.ingestStatus === "replaced_prerelease" && !prevBestQualityLabel) {
          prevBestQualityLabel = "CAM/TS";
        }

        if (isTrueQualityUpgrade) {
          emoji = "🔥";
          summary.upgraded++;
        } else if (isDuplicateOrLowerQuality) {
          emoji = "👌";
          summary.duplicates++;
        } else {
          emoji = "👍";
          summary.added++;
        }

        rowUpdates.push({
          id: srcRow.id,
          status: "done",
          resultEmoji: emoji,
          reactionPending: 0,
          resolvedTmdbId: resolved.tmdbId,
          resolvedType: resolved.typeCode
        });
        reactionQueue.push({ rowId: srcRow.id, messageId: msgId, emoji });
        vipPlaylistItems.push(resolved);
        if (!isDuplicateOrLowerQuality || isTrueQualityUpgrade) {
          const archCand = await collectArchiveMirrorQueueCandidate(env, {
            resolved,
            srcRow,
            sourceChatId: cid,
            ctxCache: archiveCtxCache,
            upgradeInfo: isTrueQualityUpgrade ? { isUpgrade: true, previousQuality: prevBestQualityLabel } : null
          }).catch(() => null);
          if (archCand) archiveQueueItems.push(archCand);
        }

        lastResolvedRef = {
          typeCode: resolved.typeCode,
          tmdbId: resolved.tmdbId,
          season: resolved.season ?? 1,
          episode: resolved.episode || 1,
          fileId: srcRow.payload?.telegram_file_id || "",
          title: resolved.cleanTitle
        };

        if (resolved.typeCode === "s" && resolved.tmdbId) {
          const normKey = normalizeText(resolved.cleanTitle || enrichedEntry.cleanTitle || "").toLowerCase().trim();
          if (normKey) {
            seriesTmdbCache.set(normKey, Number(resolved.tmdbId));
            lastSeriesCarry = { normTitle: normKey, tmdbId: Number(resolved.tmdbId) };
          }
        }

        // Gekoppelte Untertitel-Zeilen direkt als done + ✍ markieren
        if (Array.isArray(enrichedEntry.subtitle_files)) {
          for (const sf of enrichedEntry.subtitle_files) {
            const subRow = rowByMsgId.get(Number(sf?.message_id || 0));
            if (subRow && !handledRowIds.has(subRow.id)) {
              handledRowIds.add(subRow.id);
              summary.subtitlesLinked++;
              rowUpdates.push({
                id: subRow.id,
                status: "done",
                resultEmoji: "✍",
                reactionPending: 0,
                resolvedTmdbId: resolved.tmdbId,
                resolvedType: resolved.typeCode
              });
              reactionQueue.push({ rowId: subRow.id, messageId: subRow.messageId, emoji: "✍" });
            }
          }
        }
      }
    }

    // Falls Budget mitten im Fenster voll war: restliche noch nicht verarbeitete Video-/Untertitel-Zeilen sauber auf pending zurücksetzen!
    const cutoffUnprocessedMsgId = budgetExhaustedAtIdx >= 0
      ? Number(entries[budgetExhaustedAtIdx]?.msg_id || entries[budgetExhaustedAtIdx]?.message_id || Infinity)
      : Infinity;

    // Eigenständige Untertitel (z. B. Reply auf Video aus vorherigem Batch oder direkt nach letztem Video)
    for (const subRow of standaloneSubtitles) {
      if (handledRowIds.has(subRow.id)) continue;
      if (Number(subRow.messageId) >= cutoffUnprocessedMsgId) {
        handledRowIds.add(subRow.id);
        rowUpdates.push({ id: subRow.id, status: "pending", reactionPending: 0 });
        continue;
      }
      let targetMedia = lastResolvedRef;
      if (!targetMedia && typeof getEntityFromD1 === "function") {
        targetMedia = await getEntityFromD1(env, `last_ingested_media_${cid}`, 6 * 3600 * 1000).catch(() => null);
      }
      if (targetMedia && targetMedia.tmdbId && subRow.payload?.telegram_file_id) {
        const subItem = {
          telegram_file_id: String(subRow.payload.telegram_file_id),
          file_name: String(subRow.payload.file_name || "Untertitel.srt"),
          lang: "de",
          message_id: subRow.messageId
        };
        const boundOk = await attachSubtitleToMediaInD1(env, targetMedia, subItem).catch(() => false);
        handledRowIds.add(subRow.id);
        if (boundOk) {
          summary.subtitlesLinked++;
          rowUpdates.push({
            id: subRow.id,
            status: "done",
            resultEmoji: "✍",
            reactionPending: 0,
            resolvedTmdbId: targetMedia.tmdbId,
            resolvedType: targetMedia.typeCode
          });
          reactionQueue.push({ rowId: subRow.id, messageId: subRow.messageId, emoji: "✍" });
          continue;
        }
      }
      handledRowIds.add(subRow.id);
      rowUpdates.push({ id: subRow.id, status: "ignored", reactionPending: 0 });
    }

    // Alle übrigen Zeilen im Fenster abschließen (Kontext-Header -> done, nach Budget-Stopp -> pending)
    for (const r of processRows) {
      if (handledRowIds.has(r.id)) continue;
      if (Number(r.messageId) >= cutoffUnprocessedMsgId) {
        rowUpdates.push({ id: r.id, status: "pending", reactionPending: 0 });
      } else if (r.msgKind === "context") {
        rowUpdates.push({ id: r.id, status: "done", reactionPending: 0 });
      } else {
        rowUpdates.push({ id: r.id, status: "ignored", reactionPending: 0 });
      }
    }

    // Persistiere Review-Logs, Bot-VIP-Playlist & letztes Medium
    if (reviewLogsToSave.length > 0 && typeof saveImportDiagnosticLogsToD1 === "function") {
      await saveImportDiagnosticLogsToD1(env, reviewLogsToSave).catch(() => {});
    }
    if (vipPlaylistItems.length > 0) {
      try {
        const botVipFolder = await getOrCreateBotVipMainFolderFast(env);
        if (botVipFolder) {
          await batchSaveIngestedItemsToPlaylist(env, "bot_vip", botVipFolder.id, vipPlaylistItems, "vip_stream");
        }
      } catch (_e) {}
    }
    if (archiveQueueItems.length > 0 && typeof enqueueArchiveMirrorItemsInD1 === "function") {
      await enqueueArchiveMirrorItemsInD1(env, archiveQueueItems).catch(() => {});
    }
    if (lastResolvedRef) {
      memoryFallback.set(`last_ingested_media_${cid}`, lastResolvedRef);
      if (typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, `last_ingested_media_${cid}`, "last_ingested_media", lastResolvedRef).catch(() => {});
      }
    }

    // Stille Emoji-Reaktionen mit per-Row suppressReaction-Respektierung & adaptivem Telegram-429-Schutz ausliefern
    const effectiveReactionQueue = reactionQueue.filter(item => !suppressedReactionRowIds.has(item.rowId));
    const reactRes = effectiveReactionQueue.length > 0
      ? await dispatchAdaptiveInboxReactions(env, cid, effectiveReactionQueue)
      : { sent: 0, deferredIds: [], skippedIds: [], rateLimited: false };
    summary.reactionsSent = reactRes.sent;
    summary.reactionsDeferred = reactRes.deferredIds.length;
    if (reactRes.deferredIds.length > 0) {
      const defSet = new Set(reactRes.deferredIds);
      for (const u of rowUpdates) {
        if (defSet.has(u.id)) u.reactionPending = 1;
      }
    }

    await markChannelIngestRowsStatusInD1(env, rowUpdates);

    // Kontext-Überhang nur aus tatsächlich verbrauchten Zeilen (< cutoffUnprocessedMsgId) übernehmen,
    // damit ein zukünftiges Staffel-2-Poster aus dem zurückgestellten Rest niemals das aktive Staffel-1-Poster überschreibt!
    let effectiveNextAnchors = nextAnchorMessages;
    if (budgetExhaustedAtIdx >= 0 && Number.isFinite(cutoffUnprocessedMsgId)) {
      const consumedAnchors = processRows
        .filter(r => Number(r.messageId) < cutoffUnprocessedMsgId)
        .map(r => {
          const p = (r.payload && typeof r.payload === "object") ? r.payload : {};
          return {
            id: Number(r.messageId),
            msg_id: Number(r.messageId),
            type: "message",
            chat_id: String(chatCfg.chatId || cid),
            text: String(p.text || "").slice(0, 600),
            photo: p.photo,
            media_type: p.media_type === "photo" ? "photo" : undefined,
            _hasFile: Boolean(p.telegram_file_id)
          };
        })
        .filter(m => !m._hasFile || m.media_type === "photo" || /\b(?:Staffel|Season)\s*0*\d{1,2}\b/i.test(m.text))
        .slice(-2)
        .map(({ _hasFile, ...rest }) => rest);
      effectiveNextAnchors = consumedAnchors.length > 0
        ? consumedAnchors
        : (Array.isArray(carryover?.anchorMessages) ? carryover.anchorMessages : []);
    }

    // Carryover-Monotonie-Wächter beim Schreiben: Ein älterer History-Block darf den neueren Live-Carryover NIEMALS überschreiben!
    const consumedMaxMsgId = processRows
      .filter(r => !Number.isFinite(cutoffUnprocessedMsgId) || Number(r.messageId) < cutoffUnprocessedMsgId)
      .reduce((acc, r) => Math.max(acc, Number(r.messageId || 0)), 0);
    const canOverwriteSnapshot = consumedMaxMsgId >= existingCarryMaxMsgId;

    const prevAnchorSig = Array.isArray(rawCarryover?.anchorMessages)
      ? rawCarryover.anchorMessages.map(m => Number(m?.id || m?.msg_id || 0)).join(",")
      : "";
    const nextAnchorSig = Array.isArray(effectiveNextAnchors)
      ? effectiveNextAnchors.map(m => Number(m?.id || m?.msg_id || 0)).join(",")
      : "";
    const prevSeriesId = Number(rawCarryover?.lastSeriesTmdbId || 0);
    const nextSeriesId = Number(lastSeriesCarry?.tmdbId || 0);
    if (canOverwriteSnapshot && (prevAnchorSig !== nextAnchorSig || prevSeriesId !== nextSeriesId || consumedMaxMsgId > existingCarryMaxMsgId)) {
      await updateAutoIngestChatContextSnapshot(env, cid, {
        anchorMessages: effectiveNextAnchors,
        lastSeriesNormTitle: lastSeriesCarry?.normTitle || null,
        lastSeriesTmdbId: lastSeriesCarry?.tmdbId || null,
        maxMessageId: consumedMaxMsgId,
        updatedAt: Date.now()
      });
    }

    return summary;
  }

  async function runScheduledChannelIngestFlush(env, options = {}) {
    const forceFlush = Boolean(options.forceFlush);
    const filterChatId = options.filterChatId ? String(options.filterChatId).trim() : null;
    const maxResolvePerRun = Math.max(1, Math.min(10, Number(options.maxResolvePerRun || 6)));
    const now = Date.now();

    const totals = {
      source: String(options.source || "cron"),
      chatsProcessed: 0,
      processedVideos: 0,
      added: 0,
      upgraded: 0,
      duplicates: 0,
      review: 0,
      subtitlesLinked: 0,
      reactionsSent: 0,
      reactionsDeferred: 0,
      reactionsRetried: 0,
      remainingPending: 0,
      cleanedOldRows: 0
    };

    try {
      // O(1)-Index-Fast-Probe (1 gebündelter D1-Batch: liest im Leerlauf 0 Zeilen und macht 0 D1-Writes!)
      let probe = (options.prefetchedProbe && typeof options.prefetchedProbe === "object")
        ? options.prefetchedProbe
        : await getChannelIngestCronFastProbeFromD1(env, now, filterChatId);
      if (probe.hasExpiredLocks) {
        const released = await releaseExpiredChannelIngestLocksInD1(env, now);
        if (released > 0) {
          probe = await getChannelIngestCronFastProbeFromD1(env, now, filterChatId);
        }
      }

      const eligibleChats = (probe.chats || []).filter(c => {
        if (c.pending <= 0) return false;
        if (forceFlush) return true;
        const quietMs = c.newestPendingAt ? (now - c.newestPendingAt) : INGEST_SETTLE_WINDOW_MS;
        const oldestAgeMs = c.oldestPendingAt ? (now - c.oldestPendingAt) : 0;
        return (
          quietMs >= INGEST_SETTLE_WINDOW_MS ||
          c.pending >= INGEST_BACKLOG_THRESHOLD ||
          oldestAgeMs >= INGEST_MAX_AGE_TRIGGER_MS
        );
      });

      let chatsMapForLease = null;
      if (!forceFlush && eligibleChats.length > 0) {
        chatsMapForLease = await getAutoIngestChatsMap(env, true).catch(() => ({}));
      }

      let remainingBudgetResolves = maxResolvePerRun;
      let anyReactionRateLimited = false;
      for (const ch of eligibleChats) {
        if (remainingBudgetResolves <= 0 || !hasSubrequestBudget(28)) break;
        // Wenn der Admin gerade den Browser-Turbo für diesen Chat laufen lässt, Cron-Kollision vermeiden!
        if (!forceFlush) {
          const ramLease = Number(memoryFallback.get(`browser_turbo_active_${ch.chatId}`) || 0);
          const d1Lease = Number(chatsMapForLease?.[ch.chatId]?.lastContextSnapshot?.browserTurboUntil || 0);
          if (ramLease > now || d1Lease > now) continue;
        }
        const dynamicWindowLimit = Math.max(12, Math.min(20, remainingBudgetResolves * 2 + 6));
        const res = await flushChannelIngestWindow(env, ch.chatId, {
          forceFlush,
          windowLimit: dynamicWindowLimit,
          maxResolvePerRun: remainingBudgetResolves,
          skipLockRelease: true,
          chatCfg: chatsMapForLease?.[ch.chatId] || null
        });
        totals.chatsProcessed++;
        totals.processedVideos += res.processedVideos;
        totals.added += res.added;
        totals.upgraded += res.upgraded;
        totals.duplicates += res.duplicates;
        totals.review += res.review;
        totals.subtitlesLinked += res.subtitlesLinked;
        totals.reactionsSent += res.reactionsSent;
        totals.reactionsDeferred += Number(res.reactionsDeferred || 0);
        if (Number(res.reactionsDeferred || 0) > 0) anyReactionRateLimited = true;
        remainingBudgetResolves = Math.max(0, remainingBudgetResolves - res.processedVideos);
      }

      // Nachgelagerte Reaktionen (aus früheren Telegram 429-Pausen) nur abrufen, wenn überhaupt welche offen sind
      // und nicht unmittelbar nach einem frischen 429 im selben Cron-Zyklus.
      if (!anyReactionRateLimited && probe.hasPendingReactions && hasSubrequestBudget(34)) {
        const pendingReactions = await getPendingReactionInboxRowsFromD1(env, 10);
        if (pendingReactions.length > 0) {
          const { setMessageReaction } = tgApi(env);
          const clearedIds = [];
          for (const pr of pendingReactions) {
            if (!hasSubrequestBudget(38)) break;
            const r = await setMessageReaction(pr.chatId, pr.messageId, pr.emoji, { fallbackEmoji: "👍" });
            if (r?.ok) {
              clearedIds.push(pr.id);
              totals.reactionsRetried++;
            } else if (r?.rateLimited) {
              break;
            } else {
              clearedIds.push(pr.id);
            }
          }
          if (clearedIds.length > 0) {
            await clearPendingReactionInD1(env, clearedIds);
          }
        }
      }

      totals.remainingPending = totals.chatsProcessed > 0
        ? await countPendingChannelIngestInD1(env, filterChatId)
        : Number(probe.totalPending || 0);
      // Hinweis: Die zentrale 30-Tage-D1-Hygiene (Inbox-Löschung + verlustfreie Archiv-Kompaktierung + Cache-TTL)
      // läuft gebündelt und 6h-gedrosselt im scheduled()-Cron-Handler.
    } catch (e) {
      console.error("[ChannelIngestFlush] Fehler:", e?.message || e);
    }
    return totals;
  }

  // Browser-Turbo-Offload (Schritt 3): Nimmt bereits im Browser des Admins gruppierte Kanal-/Gruppen-Batches
  // entgegen (max. 10 Videos pro Request -> 0ms Server-Parser-CPU, sicher unter dem 50-Subrequest-Limit!).
  async function processBrowserGroupedChannelIngestBatch(env, chatId, payload = {}) {
    const cid = String(chatId || "").trim();
    const rawEntries = Array.isArray(payload.entries) ? payload.entries.slice(0, 10) : [];
    const contextRowIds = Array.isArray(payload.contextRowIds)
      ? payload.contextRowIds.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0).slice(0, 200)
      : [];
    const standaloneSubRowIds = Array.isArray(payload.standaloneSubtitleRowIds)
      ? payload.standaloneSubtitleRowIds.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0).slice(0, 40)
      : [];
    const incomingHints = (payload.seriesTmdbHints && typeof payload.seriesTmdbHints === "object")
      ? payload.seriesTmdbHints
      : {};

    const summary = {
      chatId: cid,
      processedVideos: 0,
      skippedAlreadyDone: 0,
      added: 0,
      upgraded: 0,
      duplicates: 0,
      review: 0,
      subtitlesLinked: 0,
      contextDone: 0,
      reactionsSent: 0,
      reactionsDeferred: 0,
      stoppedByBudget: false
    };

    const allIds = [];
    for (const e of rawEntries) {
      const rid = Number(e?.inboxRowId || 0);
      if (rid > 0) allIds.push(rid);
      if (Array.isArray(e?.subtitleRowIds)) {
        for (const srid of e.subtitleRowIds) {
          if (Number(srid) > 0) allIds.push(Number(srid));
        }
      }
    }
    for (const id of contextRowIds) allIds.push(id);
    for (const id of standaloneSubRowIds) allIds.push(id);

    const dbRows = allIds.length > 0 ? await getChannelIngestRowsByIdsFromD1(env, cid, allIds) : [];
    const rowById = new Map(dbRows.map(r => [Number(r.id), r]));
    const chatsMap = await getAutoIngestChatsMap(env, false);
    const chatCfg = chatsMap[cid] || { chatId: cid, title: dbRows[0]?.chatTitle || cid };

    const seriesTmdbCache = new Map();
    for (const [k, v] of Object.entries(incomingHints).slice(-100)) {
      const tid = Number(v || 0);
      if (k && tid > 0) seriesTmdbCache.set(String(k).toLowerCase().trim(), tid);
    }
    if (chatCfg?.lastContextSnapshot?.lastSeriesNormTitle && chatCfg?.lastContextSnapshot?.lastSeriesTmdbId) {
      const normK = String(chatCfg.lastContextSnapshot.lastSeriesNormTitle).toLowerCase().trim();
      if (normK && !seriesTmdbCache.has(normK)) {
        seriesTmdbCache.set(normK, Number(chatCfg.lastContextSnapshot.lastSeriesTmdbId));
      }
    }

    const rowUpdates = [];
    const handledRowIds = new Set();
    const reactionQueue = [];
    const reviewLogsToSave = [];
    const vipPlaylistItems = [];
    const archiveQueueItems = [];
    const archiveCtxCache = {};
    let lastResolvedRef = memoryFallback.get(`last_ingested_media_${cid}`) || null;
    let lastSeriesCarry = chatCfg?.lastContextSnapshot?.lastSeriesTmdbId
      ? { normTitle: chatCfg.lastContextSnapshot.lastSeriesNormTitle || "", tmdbId: Number(chatCfg.lastContextSnapshot.lastSeriesTmdbId) }
      : null;

    const batchNowMs = Date.now();
    memoryFallback.set(`browser_turbo_active_${cid}`, batchNowMs + 90000);

    for (let i = 0; i < rawEntries.length; i++) {
      const clientEntry = rawEntries[i] || {};
      const rid = Number(clientEntry.inboxRowId || 0);
      const srcRow = rowById.get(rid);
      if (!srcRow) continue;
      if (
        srcRow.status === "done" ||
        srcRow.status === "review" ||
        srcRow.status === "ignored" ||
        (srcRow.status === "processing" && Number(srcRow.lockedUntil || 0) > batchNowMs)
      ) {
        summary.skippedAlreadyDone++;
        handledRowIds.add(srcRow.id);
        continue;
      }
      if (!hasSubrequestBudget(30)) {
        summary.stoppedByBudget = true;
        break;
      }

      // Autoritative Datei-/Nachrichtenfelder immer aus D1 übernehmen (Client liefert nur Gruppierungs-Metadaten!)
      const subtitleFiles = [];
      const linkedSubRows = [];
      if (Array.isArray(clientEntry.subtitleRowIds)) {
        for (const srid of clientEntry.subtitleRowIds) {
          const sRow = rowById.get(Number(srid));
          if (sRow && sRow.msgKind === "subtitle" && sRow.payload?.telegram_file_id) {
            linkedSubRows.push(sRow);
            subtitleFiles.push({
              telegram_file_id: String(sRow.payload.telegram_file_id),
              file_name: String(sRow.payload.file_name || "Untertitel.srt"),
              lang: "de",
              message_id: sRow.messageId
            });
          }
        }
      }

      const enrichedEntry = {
        ...clientEntry,
        msg_id: srcRow.messageId,
        message_id: srcRow.messageId,
        chat_id: cid,
        telegram_file_id: srcRow.payload?.telegram_file_id || null,
        telegram_unique_id: srcRow.payload?.telegram_unique_id || null,
        raw_file_name: srcRow.payload?.file_name || clientEntry.raw_file_name || "",
        file_name: srcRow.payload?.file_name || clientEntry.file_name || "",
        file_size: srcRow.payload?.file_size || null,
        width: srcRow.payload?.width || null,
        height: srcRow.payload?.height || null,
        duration: srcRow.payload?.duration_seconds || srcRow.payload?.duration || null,
        duration_seconds: srcRow.payload?.duration_seconds || srcRow.payload?.duration || null,
        mime_type: srcRow.payload?.mime_type || "video/mp4",
        raw_text: srcRow.payload?.text || clientEntry.raw_text || "",
        message_link: srcRow.payload?.message_link || clientEntry.message_link || "",
        subtitle_files: subtitleFiles
      };

      if (enrichedEntry.isSeries && !enrichedEntry.tmdb_id && enrichedEntry.cleanTitle) {
        const normSeriesKey = normalizeText(enrichedEntry.cleanTitle).toLowerCase().trim();
        if (normSeriesKey && seriesTmdbCache.has(normSeriesKey)) {
          enrichedEntry.tmdb_id = seriesTmdbCache.get(normSeriesKey);
        }
      }

      // Automatische tg_export_-Heilung auch im Browser-Offload für History-Zeilen (0 Writes, wenn kein Legacy-Export existiert)
      if (srcRow.ingestPriority < 10 && srcRow.payload?.telegram_file_id && srcRow.messageId > 0) {
        const rawChanNum = String(cid).replace(/^-100/, "").replace(/^-/, "");
        const candidateExportId = `tg_export_${rawChanNum}_${srcRow.messageId}`;
        await replaceExportFileIdInD1(env, candidateExportId, srcRow.payload.telegram_file_id, srcRow.payload.telegram_unique_id || null).catch(() => {});
      }

      let prevBestQualityRank = 0;
      const incomingRank = getQualityRankForUpgrade(
        enrichedEntry.quality || detectVideoQuality(srcRow.payload || {}, enrichedEntry.raw_text || "", enrichedEntry.raw_file_name || "")
      );

      const resolved = await resolveAndIngestMediaEntry(env, enrichedEntry, null, {
        returnUnmatched: true,
        registerAsVipStream: false
      });
      summary.processedVideos++;
      handledRowIds.add(srcRow.id);

      const isReviewCase = Boolean(
        !resolved || !resolved.ok || resolved.unmatched || resolved.contextError || resolved.isUncertain
      );

      if (isReviewCase) {
        summary.review++;
        rowUpdates.push({
          id: srcRow.id,
          status: "review",
          resultEmoji: "👀",
          reactionPending: 0,
          resolvedTmdbId: resolved?.tmdbId || null,
          resolvedType: resolved?.typeCode || null
        });
        reactionQueue.push({ rowId: srcRow.id, messageId: srcRow.messageId, emoji: "👀" });
        reviewLogsToSave.push({
          msgId: srcRow.messageId,
          stage: "CHANNEL_INGEST_TURBO",
          status: resolved?.contextError || resolved?.isUncertain ? "CONFLICT" : "TMDB_NOT_FOUND",
          reviewReasonCode: resolved?.reviewReasonCode || "TMDB_NOT_FOUND",
          reason: resolved?.errorReason || `Kanal-/Gruppen-Upload aus "${chatCfg.title || cid}" konnte nicht sicher zugeordnet werden.`,
          fileName: String(enrichedEntry.raw_file_name || ""),
          textPreview: String(enrichedEntry.raw_text || "").slice(0, 240),
          parsedTitle: String(resolved?.parsedTitle || resolved?.parsed?.cleanTitle || enrichedEntry.cleanTitle || ""),
          matchedTitle: resolved?.matchedTitle || resolved?.cleanTitle || null,
          season: resolved?.season ?? enrichedEntry.season ?? null,
          episode: resolved?.episode ?? enrichedEntry.episode ?? null,
          tmdbQuery: String(resolved?.parsed?.cleanTitle || enrichedEntry.cleanTitle || ""),
          tmdbResult: resolved?.matchedTitle || "Kein Treffer",
          tmdbId: resolved?.tmdbId || null,
          typeCode: resolved?.typeCode || (enrichedEntry.isSeries ? "s" : "m"),
          details: {
            chatId: cid,
            chatTitle: chatCfg.title || cid,
            rawEntry: enrichedEntry,
            candidates: Array.isArray(resolved?.candidates) ? resolved.candidates.slice(0, 5) : []
          }
        });
      } else {
        let prevBestQualityLabel = "";
        if (resolved.ingestStatus === "merged_quality") {
          try {
            const existingFiles = resolved.typeCode === "s"
              ? await getEpisodeFilesFromD1(env, resolved.tmdbId, resolved.season ?? 1, resolved.episode || 1)
              : await getMovieFilesFromD1(env, resolved.tmdbId, false);
            for (const f of (existingFiles || [])) {
              if (String(f.telegram_file_id || "") === String(srcRow.payload?.telegram_file_id || "")) continue;
              const rRank = getQualityRankForUpgrade(f.quality);
              if (rRank > prevBestQualityRank) {
                prevBestQualityRank = rRank;
                prevBestQualityLabel = String(f.quality || "").trim();
              }
            }
          } catch (_e) {}
        }

        const isTrueQualityUpgrade =
          resolved.ingestStatus === "replaced_prerelease" ||
          (resolved.ingestStatus === "merged_quality" && prevBestQualityRank > 0 && incomingRank > prevBestQualityRank);
        const isDuplicateOrLowerQuality =
          resolved.ingestStatus === "duplicate" ||
          resolved.ingestStatus === "skipped_prerelease" ||
          (resolved.ingestStatus === "merged_quality" && !isTrueQualityUpgrade);
        if (resolved.ingestStatus === "replaced_prerelease" && !prevBestQualityLabel) {
          prevBestQualityLabel = "CAM/TS";
        }

        let emoji = "👍";
        if (isTrueQualityUpgrade) {
          emoji = "🔥";
          summary.upgraded++;
        } else if (isDuplicateOrLowerQuality) {
          emoji = "👌";
          summary.duplicates++;
        } else {
          emoji = "👍";
          summary.added++;
        }

        rowUpdates.push({
          id: srcRow.id,
          status: "done",
          resultEmoji: emoji,
          reactionPending: 0,
          resolvedTmdbId: resolved.tmdbId,
          resolvedType: resolved.typeCode
        });
        reactionQueue.push({ rowId: srcRow.id, messageId: srcRow.messageId, emoji });
        vipPlaylistItems.push(resolved);
        if (!isDuplicateOrLowerQuality || isTrueQualityUpgrade) {
          const archCand = await collectArchiveMirrorQueueCandidate(env, {
            resolved,
            srcRow,
            sourceChatId: cid,
            ctxCache: archiveCtxCache,
            upgradeInfo: isTrueQualityUpgrade ? { isUpgrade: true, previousQuality: prevBestQualityLabel } : null
          }).catch(() => null);
          if (archCand) archiveQueueItems.push(archCand);
        }

        lastResolvedRef = {
          typeCode: resolved.typeCode,
          tmdbId: resolved.tmdbId,
          season: resolved.season ?? 1,
          episode: resolved.episode || 1,
          fileId: srcRow.payload?.telegram_file_id || "",
          title: resolved.cleanTitle
        };
        if (resolved.typeCode === "s" && resolved.tmdbId) {
          const normKey = normalizeText(resolved.cleanTitle || enrichedEntry.cleanTitle || "").toLowerCase().trim();
          if (normKey) {
            seriesTmdbCache.set(normKey, Number(resolved.tmdbId));
            lastSeriesCarry = { normTitle: normKey, tmdbId: Number(resolved.tmdbId) };
          }
        }
        for (const sRow of linkedSubRows) {
          if (handledRowIds.has(sRow.id)) continue;
          handledRowIds.add(sRow.id);
          summary.subtitlesLinked++;
          rowUpdates.push({
            id: sRow.id,
            status: "done",
            resultEmoji: "✍",
            reactionPending: 0,
            resolvedTmdbId: resolved.tmdbId,
            resolvedType: resolved.typeCode
          });
          reactionQueue.push({ rowId: sRow.id, messageId: sRow.messageId, emoji: "✍" });
        }
      }
    }

    // Eigenständige Untertitel an zuletzt erkanntes Medium binden
    if (!summary.stoppedByBudget) {
      for (const srid of standaloneSubRowIds) {
        const sRow = rowById.get(srid);
        if (!sRow || handledRowIds.has(sRow.id) || sRow.status !== "pending") continue;
        let targetMedia = lastResolvedRef;
        if (!targetMedia && typeof getEntityFromD1 === "function") {
          targetMedia = await getEntityFromD1(env, `last_ingested_media_${cid}`, 6 * 3600 * 1000).catch(() => null);
        }
        handledRowIds.add(sRow.id);
        if (targetMedia && targetMedia.tmdbId && sRow.payload?.telegram_file_id) {
          const boundOk = await attachSubtitleToMediaInD1(env, targetMedia, {
            telegram_file_id: String(sRow.payload.telegram_file_id),
            file_name: String(sRow.payload.file_name || "Untertitel.srt"),
            lang: "de",
            message_id: sRow.messageId
          }).catch(() => false);
          if (boundOk) {
            summary.subtitlesLinked++;
            rowUpdates.push({
              id: sRow.id,
              status: "done",
              resultEmoji: "✍",
              reactionPending: 0,
              resolvedTmdbId: targetMedia.tmdbId,
              resolvedType: targetMedia.typeCode
            });
            reactionQueue.push({ rowId: sRow.id, messageId: sRow.messageId, emoji: "✍" });
            continue;
          }
        }
        rowUpdates.push({ id: sRow.id, status: "ignored", reactionPending: 0 });
      }

      // Verbrauchte Kontext-Zeilen (Poster/Text-Header) als done markieren
      for (const crid of contextRowIds) {
        const cRow = rowById.get(crid);
        if (!cRow || handledRowIds.has(cRow.id) || cRow.status !== "pending") continue;
        handledRowIds.add(cRow.id);
        summary.contextDone++;
        rowUpdates.push({ id: cRow.id, status: "done", reactionPending: 0 });
      }
    }

    if (reviewLogsToSave.length > 0 && typeof saveImportDiagnosticLogsToD1 === "function") {
      await saveImportDiagnosticLogsToD1(env, reviewLogsToSave).catch(() => {});
    }
    if (vipPlaylistItems.length > 0) {
      try {
        const botVipFolder = await getOrCreateBotVipMainFolderFast(env);
        if (botVipFolder) {
          await batchSaveIngestedItemsToPlaylist(env, "bot_vip", botVipFolder.id, vipPlaylistItems, "vip_stream");
        }
      } catch (_e) {}
    }
    if (archiveQueueItems.length > 0 && typeof enqueueArchiveMirrorItemsInD1 === "function") {
      await enqueueArchiveMirrorItemsInD1(env, archiveQueueItems).catch(() => {});
    }
    if (lastResolvedRef) {
      memoryFallback.set(`last_ingested_media_${cid}`, lastResolvedRef);
      if (typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, `last_ingested_media_${cid}`, "last_ingested_media", lastResolvedRef).catch(() => {});
      }
    }

    // Per-Row suppressReaction-Filter auch im Browser-Offload respektieren!
    const effectiveTurboReactions = reactionQueue.filter(item => {
      const r = rowById.get(item.rowId);
      return !(r && (r.suppressReaction || r.payload?._suppressReaction));
    });
    if (effectiveTurboReactions.length > 0) {
      const reactRes = await dispatchAdaptiveInboxReactions(env, cid, effectiveTurboReactions);
      summary.reactionsSent = reactRes.sent;
      summary.reactionsDeferred = reactRes.deferredIds.length;
      if (reactRes.deferredIds.length > 0) {
        const defSet = new Set(reactRes.deferredIds);
        for (const u of rowUpdates) {
          if (defSet.has(u.id)) u.reactionPending = 1;
        }
      }
    }

    if (rowUpdates.length > 0) {
      await markChannelIngestRowsStatusInD1(env, rowUpdates);
    }

    const remainingPending = await countPendingChannelIngestInD1(env, cid);
    const nextTurboLeaseUntil = remainingPending > 0 ? (Date.now() + 150000) : 0;
    if (remainingPending === 0) {
      memoryFallback.delete(`browser_turbo_active_${cid}`);
    }

    // Carryover-Monotonie-Wächter auch beim Browser-Offload (ältere History-Blöcke dürfen neueren Live-Kontext nicht überschreiben!)
    const prevCarryMaxMsgId = Number(chatCfg?.lastContextSnapshot?.maxMessageId || 0) ||
      (Array.isArray(chatCfg?.lastContextSnapshot?.anchorMessages)
        ? chatCfg.lastContextSnapshot.anchorMessages.reduce((acc, m) => Math.max(acc, Number(m?.id || m?.msg_id || 0)), 0)
        : 0);
    const batchMaxMsgId = Array.from(handledRowIds).reduce((acc, rid) => Math.max(acc, Number(rowById.get(rid)?.messageId || 0)), 0);
    const canUpdateCarryoverContent = batchMaxMsgId >= prevCarryMaxMsgId;

    const prevCarryTmdbId = Number(chatCfg?.lastContextSnapshot?.lastSeriesTmdbId || 0);
    const prevTurboLeaseUntil = Number(chatCfg?.lastContextSnapshot?.browserTurboUntil || 0);
    const needLeaseUpdate = (remainingPending > 0 && prevTurboLeaseUntil < (Date.now() + 45000)) || (remainingPending === 0 && prevTurboLeaseUntil > Date.now());
    if (!summary.stoppedByBudget && canUpdateCarryoverContent && payload.nextContextSnapshot && typeof payload.nextContextSnapshot === "object") {
      const snap = payload.nextContextSnapshot;
      await updateAutoIngestChatContextSnapshot(env, cid, {
        anchorMessages: Array.isArray(snap.anchorMessages) ? snap.anchorMessages.slice(-2) : [],
        lastSeriesNormTitle: lastSeriesCarry?.normTitle || snap.lastSeriesNormTitle || null,
        lastSeriesTmdbId: lastSeriesCarry?.tmdbId || snap.lastSeriesTmdbId || null,
        maxMessageId: Math.max(prevCarryMaxMsgId, batchMaxMsgId),
        browserTurboUntil: nextTurboLeaseUntil,
        updatedAt: Date.now()
      });
    } else if ((canUpdateCarryoverContent && lastSeriesCarry && Number(lastSeriesCarry.tmdbId || 0) !== prevCarryTmdbId) || needLeaseUpdate) {
      await updateAutoIngestChatContextSnapshot(env, cid, {
        anchorMessages: Array.isArray(chatCfg?.lastContextSnapshot?.anchorMessages) ? chatCfg.lastContextSnapshot.anchorMessages : [],
        lastSeriesNormTitle: canUpdateCarryoverContent
          ? (lastSeriesCarry?.normTitle || chatCfg?.lastContextSnapshot?.lastSeriesNormTitle || null)
          : (chatCfg?.lastContextSnapshot?.lastSeriesNormTitle || null),
        lastSeriesTmdbId: canUpdateCarryoverContent
          ? (lastSeriesCarry?.tmdbId || chatCfg?.lastContextSnapshot?.lastSeriesTmdbId || null)
          : (chatCfg?.lastContextSnapshot?.lastSeriesTmdbId || null),
        maxMessageId: Math.max(prevCarryMaxMsgId, batchMaxMsgId),
        browserTurboUntil: nextTurboLeaseUntil,
        updatedAt: Date.now()
      });
    }

    const updatedHints = {};
    for (const [k, v] of seriesTmdbCache.entries()) updatedHints[k] = v;
    return {
      ok: true,
      summary,
      seriesTmdbHints: updatedHints,
      remainingPending
    };
  }

  // --- Verarbeitet eingehende Videodateien & .json Titel-Listen / Telegram Chat-Backups beim Bot ---
  async function handleIncomingMediaOrJson(env, message) {
    const { sendMessage, editMessageText, getFileText } = tgApi(env);
    const chatId = message.chat.id;
    const senderId = message.from?.id || chatId;
    const docObj = message.document;
    const docName = String(docObj?.file_name || "").trim();
    const docMime = String(docObj?.mime_type || "").toLowerCase();
    const isVideoDoc = Boolean(docObj && (/^video\//i.test(docMime) || /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|mk3d)$/i.test(docName)));
    const videoObj = message.video || (isVideoDoc ? docObj : null);
    const isJsonDoc = Boolean(docObj && (docName.toLowerCase().endsWith(".json") || docMime === "application/json"));
    const isSubDoc = Boolean(!videoObj && docObj && SUBTITLE_EXTENSIONS.test(docName));
    const isArchiveDoc = Boolean(!videoObj && !isSubDoc && !isJsonDoc && docObj && /\.(?:rar|zip|7z|iso|tar|gz)$/i.test(docName));

    if (!isJsonDoc && !isSubDoc && !videoObj && !(isArchiveDoc && isGroupOrChannelChat(chatId))) return false;

    // GRUPPEN-/KANAL-SCHUTZ (Zero Chat-Spam + 500+ Staging-Inbox):
    // In Gruppen niemals sofortige Lade-Nachrichten, Fehlermeldungen oder Detailkarten posten!
    if (isGroupOrChannelChat(chatId)) {
      let stagedEnabled = false;
      if (!isJsonDoc) {
        const stagedRes = await stageGroupOrChannelMessageIfEnabled(env, message);
        stagedEnabled = Boolean(stagedRes?.enabled);
      }
      // Passive tg_export_ Ernte nur für den Haupt-Bot in NICHT aktivierten Gruppen (Custom-Bot file_ids sind bot-spezifisch und dürfen D1 niemals überschreiben!)
      if (!env._isCustomBotWebhook && !stagedEnabled && videoObj && Number(chatId) < 0 && message.message_id && videoObj.file_id) {
        const rawChannelId = String(chatId).replace(/^-100/, "").replace(/^-/, "");
        const candidateExportId = `tg_export_${rawChannelId}_${message.message_id}`;
        await replaceExportFileIdInD1(env, candidateExportId, videoObj.file_id, videoObj.file_unique_id || null);
      }
      return true;
    }

    // Sicherheits-Weiche (Privat-Chat): Nur autorisierte Admins über den Haupt-Bot dürfen globale D1-Medien, Backups oder Untertitel einspeisen!
    const isAdminSender = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
      ? await isTelegramBotAdmin(env, senderId)
      : false;
    if (!isAdminSender) {
      await sendMessage(
        chatId,
        `🔒 *NUR FÜR ADMINISTRATOREN*\n${SEP}\nDas direkte Einspeisen von Videodateien, JSON-Backups oder Untertiteln in die globale Mediathek ist ausschließlich für autorisierte Administratoren freigeschaltet.`,
        { reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] } }
      );
      return true;
    }

    // A) Eingehende .json Datei (Telegram Chat-Backup result.json ODER Titelliste) erkennen & mit Auto-Repair + Live-Progress + Custom Playlist verarbeiten
    if (isJsonDoc) {
      const fileSizeBytes = Number(docObj.file_size || 0);
      if (fileSizeBytes > 20 * 1024 * 1024) {
        await sendMessage(
          chatId,
          `⚠️ *DATEI ZU GROSS FÜR TELEGRAM BOT-DOWNLOAD (> 20 MB)*\n${SEP}\n` +
          `Deine Datei \`${escapeMd(docObj.file_name || "result.json")}\` ist *${(fileSizeBytes / (1024 * 1024)).toFixed(1)} MB* groß.\n\n` +
          `📌 *Telegram Bot-API Limit:* Bots dürfen über Telegram maximal *20 MB* direkt herunterladen.\n` +
          `🚀 *Lösung für 100.000+ Einträge (bis 500 MB+):*\n` +
          `Öffne die *TelePort Mini-App ▸ 👑 Admin ▸ 📦 Backup-Import (100k+)*. Dort werden Formatfehler automatisch repariert, Duplikate gefiltert und unsichere Treffer im *Korrektur-Tab* angezeigt!`,
          { reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] } }
        );
        return true;
      }

      const statusMsg = await sendMessage(
        chatId,
        `📥 *SMART JSON / BACKUP-ANALYSE GESTARTET*\n${SEP}\n⏳ Lade & prüfe \`${escapeMd(docObj.file_name || "result.json")}\` (inkl. Auto-Repair & Duplikat-Filter)...`
      );
      const statusMsgId = statusMsg?.result?.message_id || null;

      const rawJsonText = await getFileText(docObj.file_id);
      if (!rawJsonText) {
        if (statusMsgId) {
          await editMessageText(
            chatId,
            statusMsgId,
            `⚠️ *JSON-Datei konnte nicht von Telegram geladen werden (Telegram Bot-API Limit: max. 20 MB).* Nutze für größere Backups den Smart-Importer im TMA Admin-Panel.`
          );
        }
        return true;
      }

      const repairRes = repairAndParseBackupJson(rawJsonText);
      if (!repairRes.ok || !repairRes.parsed) {
        if (statusMsgId) {
          await editMessageText(
            chatId,
            statusMsgId,
            `⚠️ *JSON-Datei konnte auch nach Auto-Repair nicht gelesen werden:* \`${escapeMd((repairRes.repairNotes || [])[0] || "Unbekanntes Format")}\``
          );
        }
        return true;
      }
      const parsedJson = repairRes.parsed;
      const detected = detectAndExtractTelegramBackupOrJson(parsedJson, repairRes);
      const rawList = detected.entries || [];
      const totalExtracted = rawList.length;
      const sourceLabel = detected.isTelegramBackup
        ? `Telegram Chat-Backup: ${detected.backupChatName} (${detected.rawMessageCount} Msgs)`
        : (docObj.file_name || "JSON-Titelliste");

      if (totalExtracted === 0) {
        if (statusMsgId) {
          await editMessageText(
            chatId,
            statusMsgId,
            `ℹ️ *Analyse abgeschlossen:*\n` +
            `Typ: *${detected.isTelegramBackup ? `📦 Telegram Chat-Backup (${escapeMd(detected.backupChatName)})` : "📄 Standard-JSON"}*\n` +
            (detected.repaired ? `🛠️ *Auto-Repair:* \`${escapeMd(detected.repairNotes.join(", "))}\`\n` : "") +
            `Es wurden keine neuen Film- oder Serien-Dateinamen in den \`${detected.rawMessageCount}\` Einträgen gefunden.`,
            { reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] } }
          );
        }
        return true;
      }

      // Custom Playlist für diesen JSON-Import in der Merkliste anlegen (Caption als Custom Name oder sauberer Backup-/Dateiname)
      const cleanFileBase = String(docObj.file_name || "Import").replace(/\.json$/i, "").trim();
      const defaultPlaylistName = detected.isTelegramBackup
        ? `📦 ${detected.backupChatName}`
        : (parsedJson?.playlistName || parsedJson?.name || `🎵 ${cleanFileBase}`);
      const customPlaylistName = String(message.caption || defaultPlaylistName).trim().slice(0, 48);
      const playlistFolder = await createOrGetJsonPlaylistFolder(env, chatId, customPlaylistName, sourceLabel);
      await flushUserSession(env, chatId);

      const immediateSlice = rawList.slice(0, MAX_JSON_INGEST_LIMIT);
      const remainingSlice = rawList.slice(MAX_JSON_INGEST_LIMIT);

      if (statusMsgId) {
        const initBar = buildVisualProgressBar(0, totalExtracted, 14);
        await editMessageText(
          chatId,
          statusMsgId,
          `🔎 *${detected.isTelegramBackup ? "📦 TELEGRAM CHAT-BACKUP ERKANNT" : "📄 JSON-TITELLISTE ERKANNT"}*\n` +
          `${SEP}\n` +
          (detected.repaired ? `🛠️ *JSON Auto-Repair aktiv:* \`${escapeMd(detected.repairNotes.join(" • "))}\`\n` : "") +
          `🎵 *Custom Playlist erstellt:* \`${escapeMd(playlistFolder.name)}\`\n` +
          (detected.isTelegramBackup ? `💬 *Chat:* \`${escapeMd(detected.backupChatName)}\` (\`${detected.rawMessageCount}\` Nachrichten)\n` : "") +
          `🎬 *Erkannte Filme:* \`${detected.detectedMoviesCount}\` • 📺 *Serien:* \`${detected.detectedSeriesCount}\`\n` +
          `♻️ *Gefilterte Duplikate:* \`${detected.duplicatesSkippedCount}\` • *Qualitäts-Varianten:* \`${detected.qualityVariantsCount}\`\n` +
          `📊 *Fortschritt:* \`${initBar}\`\n` +
          `⏳ _Verarbeite ersten Batch (${immediateSlice.length} Titel)..._`
        );
      }

      let lastEditTime = Date.now();
      const {
        moviesAdded,
        seriesAdded,
        failedItems,
        duplicatesCount,
        mergedQualitiesCount,
        uncertainCount,
        partialBatch: immediatePartialBatch,
        nextStartIndex: immediateNextStartIndex
      } = await processEntriesBatchWithLimit(
        env,
        immediateSlice,
        async (doneInBatch, totalInBatch, mCnt, sCnt, fCnt, dupCnt, mrgCnt, uncCnt) => {
          if (!statusMsgId) return;
          if (Date.now() - lastEditTime < 1400 && doneInBatch < totalInBatch) return;
          lastEditTime = Date.now();
          const bar = buildVisualProgressBar(doneInBatch, totalExtracted, 14);
          await editMessageText(
            chatId,
            statusMsgId,
            `⏳ *${detected.isTelegramBackup ? "📦 TELEGRAM BACKUP WIRD VERARBEITET" : "📥 SMART JSON-IMPORT LÄUFT"}*\n` +
            `${SEP}\n` +
            `🎵 *Playlist:* \`${escapeMd(playlistFolder.name)}\`\n` +
            `📊 \`${bar}\`\n` +
            `🔢 *Status:* \`${doneInBatch} / ${totalExtracted}\` analysiert\n` +
            `🎬 *Filme:* \`${mCnt}\` • 📺 *Serien:* \`${sCnt}\` • ♻️ *Merge/Dup:* \`${(dupCnt || 0) + (mrgCnt || 0)}\` • ⚠️ *Unsicher/Fehler:* \`${(uncCnt || 0) + fCnt}\``
          );
        },
        { chatId, folderId: playlistFolder.id, playlistName: playlistFolder.name }
      );

      const actualImmediateProcessed = immediatePartialBatch
        ? Math.max(0, Math.min(immediateSlice.length, Number(immediateNextStartIndex || 0)))
        : immediateSlice.length;
      const unprocessedImmediateSlice = actualImmediateProcessed < immediateSlice.length
        ? immediateSlice.slice(actualImmediateProcessed)
        : [];
      const effectiveRemainingSlice = unprocessedImmediateSlice.length > 0
        ? [...unprocessedImmediateSlice, ...remainingSlice]
        : remainingSlice;

      if (effectiveRemainingSlice.length > 0) {
        const nextQueueMeta = {
          sourceLabel,
          initialTotal: totalExtracted,
          processedCount: actualImmediateProcessed,
          moviesSaved: moviesAdded.length,
          seriesSaved: seriesAdded.length,
          failedCount: failedItems.length,
          duplicatesCount: Number(duplicatesCount || 0) + Number(detected.duplicatesSkippedCount || 0),
          mergedQualitiesCount: Number(mergedQualitiesCount || 0),
          uncertainCount: Number(uncertainCount || 0),
          targetChatId: chatId,
          playlistFolderId: playlistFolder.id,
          playlistName: playlistFolder.name
        };
        if (typeof saveImportQueueMetaInD1 === "function") {
          await saveImportQueueMetaInD1(env, nextQueueMeta);
        } else {
          memoryFallback.set("import_queue_meta", nextQueueMeta);
        }
        const remainingWithPlaylist = effectiveRemainingSlice.map(item =>
          typeof item === "object" && item !== null
            ? { ...item, _playlistMeta: { chatId, folderId: playlistFolder.id, playlistName: playlistFolder.name } }
            : { title: String(item), _playlistMeta: { chatId, folderId: playlistFolder.id, playlistName: playlistFolder.name } }
        );
        await enqueueImportEntriesInD1(env, remainingWithPlaylist, sourceLabel);
      }

      const finalBar = buildVisualProgressBar(actualImmediateProcessed, totalExtracted, 14);
      const queueHint = effectiveRemainingSlice.length > 0
        ? `\n\n📦 *Warteschlange (D1 Queue) aktiv:*\nNoch \`${effectiveRemainingSlice.length}\` weitere Einträge warten in der Queue und werden beim Fortsetzen automatisch in deine Playlist \`${escapeMd(playlistFolder.name)}\` einsortiert.`
        : "";

      const summaryText =
        `${effectiveRemainingSlice.length > 0 ? "⏸️ *ERSTER BATCH ABGESCHLOSSEN – QUEUE BEREIT*" : "✅ *SMART JSON-IMPORT & CUSTOM PLAYLIST BEREIT*"}\n` +
        `${SEP}\n` +
        (detected.repaired ? `🛠️ *Auto-Repair:* \`${escapeMd(detected.repairNotes.join(" • "))}\`\n` : "") +
        `🎵 *Merklisten-Playlist:* \`${escapeMd(playlistFolder.name)}\` (${playlistFolder.enabled !== false ? "🟢 Eingeschaltet" : "⚪ Ausgeschaltet"})\n` +
        `🗂️ *Quelle:* \`${escapeMd(sourceLabel)}\`\n` +
        `📊 *Fortschritt:* \`${finalBar}\` (\`${actualImmediateProcessed} / ${totalExtracted}\`)\n` +
        `🎬 *Filme gespeichert:* \`${moviesAdded.length}\`\n` +
        `📺 *Serien/Episoden gespeichert:* \`${seriesAdded.length}\`\n` +
        `♻️ *Exakte Duplikate gefiltert:* \`${Number(detected.duplicatesSkippedCount || 0) + Number(duplicatesCount || 0)}\`\n` +
        `🔗 *Qualitäten zusammengeführt:* \`${Number(mergedQualitiesCount || 0)}\`\n` +
        `⚠️ *Unsicher / Nicht erkannt:* \`${Number(uncertainCount || 0)} / ${failedItems.length}\`` +
        queueHint +
        (moviesAdded.length > 0 ? `\n\n🎬 *Filme (Auszug):*\n• ${moviesAdded.slice(0, 5).map(escapeMd).join("\n• ")}` : "") +
        (seriesAdded.length > 0 ? `\n\n📺 *Serien (Auszug):*\n• ${seriesAdded.slice(0, 5).map(escapeMd).join("\n• ")}` : "");

      const inline_keyboard = [];
      if (effectiveRemainingSlice.length > 0) {
        inline_keyboard.push([
          { text: `▶️ Nächsten Batch (+12)`, callback_data: "impq_step_1" },
          { text: `⚡ Turbo-Batch (+36)`, callback_data: "impq_step_3" }
        ]);
        inline_keyboard.push([
          { text: "🗑️ Warteschlange leeren", callback_data: "impq_clear" }
        ]);
      }
      inline_keyboard.push([
        { text: `📂 Playlist "${playlistFolder.name.slice(0, 18)}"`, callback_data: `wl_open_${playlistFolder.id}` },
        { text: playlistFolder.enabled !== false ? "🟢 Aktiv (Ausschalten)" : "⚪ Aus (Einschalten)", callback_data: `pltog_${playlistFolder.id}` }
      ]);
      inline_keyboard.push([
        { text: "✏️ Playlist umbenennen", callback_data: `plren_${playlistFolder.id}` },
        { text: "🗑️ Playlist löschen", callback_data: `pldel_${playlistFolder.id}` }
      ]);
      inline_keyboard.push(buildFooterRow(chatId, true));

      if (statusMsgId) {
        await editMessageText(chatId, statusMsgId, summaryText, {
          reply_markup: { inline_keyboard }
        });
      } else {
        await sendMessage(chatId, summaryText, {
          reply_markup: { inline_keyboard }
        });
      }
      return true;
    }

    // A2) Eingehende Untertitel-Datei (.srt, .vtt, .sub, .ass, .ssa) automatisch an das vorherige Video binden
    if (docObj && SUBTITLE_EXTENSIONS.test(String(docObj.file_name || ""))) {
      const subItem = {
        telegram_file_id: String(docObj.file_id),
        file_name: String(docObj.file_name || "Untertitel.srt"),
        lang: "de",
        message_id: message.message_id || null
      };
      let lastTarget = memoryFallback.get(`last_ingested_media_${chatId}`);
      if (!lastTarget && typeof getEntityFromD1 === "function") {
        lastTarget = await getEntityFromD1(env, `last_ingested_media_${chatId}`, 3600000).catch(() => null);
      }
      if (lastTarget && lastTarget.tmdbId) {
        const boundOk = await attachSubtitleToMediaInD1(env, lastTarget, subItem);
        if (boundOk) {
          const seInfo = lastTarget.typeCode === "s"
            ? ` (S${String(lastTarget.season ?? 1).padStart(2, "0")}E${String(lastTarget.episode || 1).padStart(2, "0")})`
            : "";
          await sendMessage(
            chatId,
            `💬 *UNTERTITEL GEBUNDEN*\n${SEP}\n` +
            `📄 \`${escapeMd(subItem.file_name)}\`\n` +
            `🔗 Verknüpft mit: *${escapeMd(lastTarget.title || "Video")}${escapeMd(seInfo)}*\n` +
            `✅ _Wird beim Abrufen automatisch mit dem Video gesendet und als separater Untertitel-Button bereitgestellt._`,
            { reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] } }
          );
          return true;
        }
      }
    }

    // B) Eingehende Videodatei per Regex-Weiche parsen, bereinigen & als saubere TMDb-Karte ausgeben
    if (videoObj) {
      const rawFileName = videoObj.file_name || message.caption || "";
      const fileMeta = {
        fileId: videoObj.file_id,
        fileUniqueId: videoObj.file_unique_id || null,
        fileSize: videoObj.file_size || null,
        mimeType: videoObj.mime_type || "video/mp4"
      };

      // Falls der Bot in der Quellgruppe ist: Verknüpfe automatisch etwaige tg_export_<channelId>_<msgId> Einträge mit der echten file_id!
      if (Number(chatId) < 0 && message.message_id && videoObj.file_id) {
        const rawChannelId = String(chatId).replace(/^-100/, "").replace(/^-/, "");
        const candidateExportId = `tg_export_${rawChannelId}_${message.message_id}`;
        await replaceExportFileIdInD1(env, candidateExportId, videoObj.file_id, videoObj.file_unique_id || null);
      }

      const loadingMsgId = await sendLoadingPlaceholder(env, chatId, "main_menu", rawFileName || "Videodatei", `🎞️ Analysiere Datei & bereinige Metadaten...`);
      const resolved = await resolveAndIngestMediaEntry(env, rawFileName, fileMeta);

      if (!resolved) {
        if (loadingMsgId) await tgApi(env).deleteMessage(chatId, loadingMsgId);
        await sendMessage(chatId, `⚠️ *Videodatei konnte keinem eindeutigen TMDb-Titel zugeordnet werden.*`, {
          reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] }
        });
        return true;
      }

      const ingestedRef = {
        typeCode: resolved.typeCode,
        tmdbId: resolved.tmdbId,
        season: resolved.season ?? 1,
        episode: resolved.episode || 1,
        fileId: videoObj.file_id,
        title: resolved.cleanTitle
      };
      memoryFallback.set(`last_ingested_media_${chatId}`, ingestedRef);
      if (typeof saveEntityToD1 === "function") {
        await saveEntityToD1(env, `last_ingested_media_${chatId}`, "last_ingested_media", ingestedRef).catch(() => {});
      }

      try {
        const botVipFolder = await ensureBotVipDefaultPlaylist(env);
        if (botVipFolder) {
          await batchSaveIngestedItemsToPlaylist(env, "bot_vip", botVipFolder.id, [resolved], "vip_stream");
        }
      } catch (e) {}

      await sendItemCard(env, chatId, { id: resolved.tmdbId }, resolved.typeCode, null, null, loadingMsgId, resolved.details, null);
      return true;
    }

    return false;
  }

  // --- Bot API 9.3 / 10.5: Interaktives /themen & /topics Verwaltungsmenü ---
  async function showTopicsManagerMenu(env, chatId, editMsgId = null, statusNote = "") {
    const { sendMessage, editMessageText } = tgApi(env);
    const settings = await getUserSettings(env, chatId);
    const deliv = (settings && settings.deliveryConfig && typeof settings.deliveryConfig === "object")
      ? settings.deliveryConfig
      : {};
    const mode = normalizeTopicRoutingMode(deliv.topicRoutingMode);
    const topicMap = sanitizeTopicMap(deliv.topicMap);
    const targetChatKey = (deliv.targetMode === "group" && deliv.targetGroupChatId)
      ? String(deliv.targetGroupChatId).trim()
      : String(chatId).trim();
    const mappedForTarget = topicMap[targetChatKey] || {};
    const mappedEntries = Object.entries(mappedForTarget);

    const modeDescMap = {
      off: "⚪ *Aus / Manuell* (Hauptchat oder manuelle Topic-ID)",
      by_type: "🎬/📺 *Nach Typ* (automatisch `🎬 Filme` & `📺 Serien`)",
      per_series: "📺 *Pro Serie ein Thema* (`🎬 Filme` + eigenes Thema je Serie)"
    };
    const manualTopicLine = deliv.targetTopicId
      ? `📌 *Manuelle Topic-ID:* \`${escapeMd(String(deliv.targetTopicId))}\` (überschreibt Auto-Themen)\n`
      : "";

    let mappedLines = "";
    if (mappedEntries.length > 0) {
      const preview = mappedEntries.slice(0, 8).map(([k, v]) => {
        const label = escapeMd(v?.name || k);
        return `• ${label}  (ID: \`${v?.threadId}\`)`;
      }).join("\n");
      const moreCount = mappedEntries.length > 8 ? `\n_… und ${mappedEntries.length - 8} weitere Themen_` : "";
      mappedLines = `\n📚 *Gespeicherte Auto-Themen (${mappedEntries.length}):*\n${preview}${moreCount}\n`;
    } else {
      mappedLines = `\n📚 *Gespeicherte Auto-Themen:* _Noch keine angelegt (werden beim nächsten Stream oder per Button unten automatisch erstellt)._\n`;
    }

    const msgText =
      `🗂️ *THEMEN-ROUTING (BOT API 9.3–10.5)*\n${SEP}\n` +
      `🎯 *Aktives Ziel:* \`${escapeMd(targetChatKey)}\` (${deliv.targetMode === "group" ? "Ziel-Gruppe" : "Privatchat"})\n` +
      `⚙️ *Modus:* ${modeDescMap[mode]}\n` +
      manualTopicLine +
      mappedLines +
      (statusNote ? `\n${statusNote}\n` : "") +
      `\n💡 _Tipp: Aktiviere im Admin-Panel (Bot API 10.5) „Private-Chat-Topics“ bzw. Forum-Modus in deiner Zielgruppe._`;

    const markup = {
      inline_keyboard: [
        [
          { text: `${mode === "off" ? "✅ " : ""}⚪ Aus`, callback_data: "topm_mode_off", style: mode === "off" ? "primary" : "" },
          { text: `${mode === "by_type" ? "✅ " : ""}🎬/📺 Typ`, callback_data: "topm_mode_by_type", style: mode === "by_type" ? "primary" : "" },
          { text: `${mode === "per_series" ? "✅ " : ""}📺 Pro Serie`, callback_data: "topm_mode_per_series", style: mode === "per_series" ? "primary" : "" }
        ],
        [
          { text: "➕ Standard-Themen anlegen", callback_data: "topm_create_defaults", style: "success" }
        ],
        [
          { text: "🔄 Zuordnung zurücksetzen", callback_data: "topm_reset_map", style: "danger" },
          { text: "✖️ Schließen", callback_data: "close_bot_msg" }
        ]
      ]
    };

    if (editMsgId) {
      const edited = await editMessageText(chatId, editMsgId, msgText, { reply_markup: markup });
      if (edited) return edited;
    }
    return await sendMessage(chatId, msgText, { reply_markup: markup });
  }
