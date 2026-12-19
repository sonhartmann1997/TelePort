  // --- STUFE 1 (HIGH-VOLUME 500+): Roh-Nachrichten aus freigeschalteten Gruppen/Kanälen im JSON-Export-Format stagen ---
  function buildStagingPayloadFromTelegramMessage(tgMsg) {
    if (!tgMsg || !tgMsg.chat?.id || !tgMsg.message_id) return { msgKind: "skip", payload: null };
    if (tgMsg.via_bot) return { msgKind: "skip", payload: null };
    if (tgMsg.sticker || tgMsg.animation || tgMsg.voice || tgMsg.video_note || tgMsg.audio || tgMsg.poll || tgMsg.contact || tgMsg.location) {
      return { msgKind: "skip", payload: null };
    }

    let rawText = String(tgMsg.caption || tgMsg.text || "").trim();
    const msgEntities = Array.isArray(tgMsg.caption_entities)
      ? tgMsg.caption_entities
      : (Array.isArray(tgMsg.entities) ? tgMsg.entities : []);
    if (msgEntities.length > 0) {
      const hiddenUrls = [];
      for (const ent of msgEntities) {
        if (ent && ent.type === "text_link" && ent.url && /(?:themoviedb\.org|imdb\.com)/i.test(String(ent.url))) {
          const cleanU = String(ent.url).trim();
          if (cleanU && !rawText.includes(cleanU) && !hiddenUrls.includes(cleanU)) {
            hiddenUrls.push(cleanU);
          }
        }
      }
      if (hiddenUrls.length > 0) {
        rawText = rawText ? `${rawText}\n${hiddenUrls.join("\n")}` : hiddenUrls.join("\n");
      }
    }
    if (/^\/[a-z0-9_]+(?:@\w+)?(?:\s|$)/i.test(rawText) && !tgMsg.video && !tgMsg.document && !tgMsg.photo) {
      return { msgKind: "skip", payload: null };
    }

    const docObj = tgMsg.document || null;
    const docName = String(docObj?.file_name || "").trim();
    const docMime = String(docObj?.mime_type || "").toLowerCase();
    const isVideoDoc = Boolean(docObj && (/^video\//i.test(docMime) || /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|mk3d)$/i.test(docName)));
    const videoObj = tgMsg.video || (isVideoDoc ? docObj : null);
    const isSubDoc = Boolean(!videoObj && docObj && SUBTITLE_EXTENSIONS.test(docName));
    const isArchiveDoc = Boolean(!videoObj && !isSubDoc && docObj && /\.(?:rar|zip|7z|iso|tar|gz)$/i.test(docName));
    const hasPhoto = Boolean(Array.isArray(tgMsg.photo) && tgMsg.photo.length > 0);

    let msgKind = "skip";
    let mediaType = null;
    let fileName = "";
    let mimeType = "";
    let fileSize = null;
    let width = null;
    let height = null;
    let durationSec = null;
    let telegramFileId = null;
    let telegramUniqueId = null;

    if (videoObj) {
      msgKind = "video";
      mediaType = "video_file";
      fileName = String(videoObj.file_name || "").trim();
      mimeType = String(videoObj.mime_type || "video/mp4");
      fileSize = Number(videoObj.file_size || 0) || null;
      width = Number(videoObj.width || 0) || null;
      height = Number(videoObj.height || 0) || null;
      durationSec = Number(videoObj.duration || 0) || null;
      telegramFileId = String(videoObj.file_id || "");
      telegramUniqueId = videoObj.file_unique_id ? String(videoObj.file_unique_id) : null;
    } else if (isSubDoc) {
      msgKind = "subtitle";
      mediaType = "document";
      fileName = docName;
      mimeType = docMime || "application/x-subrip";
      fileSize = Number(docObj.file_size || 0) || null;
      telegramFileId = String(docObj.file_id || "");
      telegramUniqueId = docObj.file_unique_id ? String(docObj.file_unique_id) : null;
    } else if (isArchiveDoc) {
      msgKind = "video";
      mediaType = "document";
      fileName = docName;
      mimeType = docMime || "application/octet-stream";
      fileSize = Number(docObj.file_size || 0) || null;
      telegramFileId = String(docObj.file_id || "");
      telegramUniqueId = docObj.file_unique_id ? String(docObj.file_unique_id) : null;
    } else if (hasPhoto || rawText.length >= 4) {
      // Nur sinnvollen Kontext stagen (Poster-Posts, Titel-Ankündigungen, Staffel-Header, TMDB/IMDb-Links) – kein Chat-Smalltalk!
      const isCasualChatter = !hasPhoto && rawText.length <= 45 && /^(?:danke(?:\s+dir|\s+sch[oö]n)?|vielen\s+dank|thx|ty|ok+|okay|nice|geil|super|top|cool|lol+|haha+|hihi+|bitte|gerne|👍+|🔥+|❤️+|😂+|👌+)[\s!?.]*$/i.test(rawText);
      if (isCasualChatter || (!hasPhoto && !/[a-zA-Z0-9äöüÄÖÜß]{2,}/.test(rawText))) {
        return { msgKind: "skip", payload: null };
      }
      msgKind = "context";
      mediaType = hasPhoto ? "photo" : null;
    } else {
      return { msgKind: "skip", payload: null };
    }

    const rawChannelNum = String(tgMsg.chat.id).replace(/^-100/, "").replace(/^-/, "");
    const messageLink = String(tgMsg.chat.id).startsWith("-100")
      ? `https://t.me/c/${rawChannelNum}/${tgMsg.message_id}`
      : "";

    const payload = {
      id: Number(tgMsg.message_id),
      msg_id: Number(tgMsg.message_id),
      type: "message",
      date_unixtime: String(tgMsg.date || Math.floor(Date.now() / 1000)),
      chat_id: String(tgMsg.chat.id),
      chat_title: String(tgMsg.chat.title || tgMsg.chat.username || "").slice(0, 120),
      text: rawText.slice(0, 1500),
      photo: hasPhoto ? "photo" : undefined,
      media_type: mediaType || undefined,
      file_name: fileName || undefined,
      mime_type: mimeType || undefined,
      file_size: fileSize || undefined,
      width: width || undefined,
      height: height || undefined,
      duration_seconds: durationSec || undefined,
      reply_to_message_id: tgMsg.reply_to_message?.message_id ? Number(tgMsg.reply_to_message.message_id) : undefined,
      media_group_id: tgMsg.media_group_id ? String(tgMsg.media_group_id) : undefined,
      telegram_file_id: telegramFileId || undefined,
      telegram_unique_id: telegramUniqueId || undefined,
      message_link: messageLink || undefined
    };

    return { msgKind, payload };
  }

  async function stageGroupOrChannelMessageIfEnabled(env, tgMsg) {
    if (!tgMsg || !tgMsg.chat?.id || env._isCustomBotWebhook) {
      return { enabled: false, staged: false };
    }
    const chatId = tgMsg.chat.id;
    // Harte Webhook-Loop-Blacklist: Index-Kanäle & sortiertes Themen-Archiv NIEMALS selbst einspeisen!
    if (typeof isHistorySystemBlockedChat === "function" && await isHistorySystemBlockedChat(env, chatId)) {
      return { enabled: false, staged: false, blockedSystemChat: true };
    }
    const enabled = await isAutoIngestChatEnabled(env, chatId);
    if (!enabled) {
      return { enabled: false, staged: false };
    }
    const built = buildStagingPayloadFromTelegramMessage(tgMsg);
    if (!built.payload || built.msgKind === "skip") {
      return { enabled: true, staged: false, skipped: true };
    }
    const res = await enqueueChannelIngestMessageToD1(env, {
      chatId: String(chatId),
      chatTitle: String(tgMsg.chat.title || tgMsg.chat.username || `Chat ${chatId}`),
      messageId: Number(tgMsg.message_id),
      replyToMessageId: tgMsg.reply_to_message?.message_id || null,
      mediaGroupId: tgMsg.media_group_id || null,
      msgKind: built.msgKind,
      payload: built.payload,
      createdAt: tgMsg.date ? Number(tgMsg.date) * 1000 : Date.now()
    });
    return { enabled: true, staged: Boolean(res?.ok), inserted: Boolean(res?.inserted), msgKind: built.msgKind };
  }

  // ============================================================================
  // SCHRITT 2: STUFE A — HISTORY-PROBE-CRAWLER ENGINE & SOFORT-LÖSCHUNG
  // ============================================================================
  const HISTORY_CHANNEL_MIN_GAP_MS = 4000; // 15 erfolgreiche Forwards/Min je Index-Kanal (25 % Puffer unter Telegrams ~20/Min Limit!)
  const HISTORY_BACKPRESSURE_LIMIT = 120;  // Drosselt Stufe A, wenn > 120 History-Zeilen in der Inbox warten

  // Wandelt eine per forwardMessage gelesene Nachricht mit Rekonstruktion von Original-ID, Original-Datum,
  // versteckten entities-Links und virtueller Album-Gruppierung in das exakt gleiche Inbox-Format um.
  function buildHistoryInboxRecordFromForwardedMsg(tgMsg, { sourceChatId, sourceTitle, probedMessageId, suppressReaction = true, jobId = 0, prevMediaMeta = null } = {}) {
    if (!tgMsg || typeof tgMsg !== "object") {
      return { msgKind: "skip", isNoise: true, record: null, mediaMeta: null };
    }
    const meta = extractForwardedMessageMeta(tgMsg, sourceChatId, probedMessageId);
    if (!meta || meta.isNoiseOnly) {
      return { msgKind: "skip", isNoise: true, record: null, mediaMeta: null };
    }

    // Versteckte Text-Link-URLs (z. B. IMDb/TMDB-Links aus Markdown-Entities) retten, falls nicht im Klartext sichtbar
    const rawCaptionOrText = String(tgMsg.caption || tgMsg.text || "").trim();
    const extraUrls = (meta.entityUrls || []).filter(u => !rawCaptionOrText.includes(u));
    const enrichedText = extraUrls.length > 0
      ? `${rawCaptionOrText}${rawCaptionOrText ? "\n" : ""}${extraUrls.join("\n")}`
      : rawCaptionOrText;

    // Virtuelle media_group_id rekonstruieren (single forwardMessage strippt Telegrams media_group_id!)
    const isMediaCandidate = Boolean(meta.hasVideo || meta.hasDoc || meta.hasPhoto);
    let virtualMediaGroupId = tgMsg.media_group_id ? String(tgMsg.media_group_id) : null;
    if (!virtualMediaGroupId && isMediaCandidate && prevMediaMeta && prevMediaMeta.isMediaCandidate) {
      const isConsecutiveId = Number(probedMessageId) === Number(prevMediaMeta.probedMessageId) + 1;
      const sameOrigTime = Math.abs(Number(meta.originalDateSec) - Number(prevMediaMeta.originalDateSec)) <= 1;
      if (isConsecutiveId && sameOrigTime) {
        virtualMediaGroupId = prevMediaMeta.virtualMediaGroupId || `hist_grp_${sourceChatId}_${prevMediaMeta.originalDateSec}`;
      }
    }

    const normalizedMsg = {
      ...tgMsg,
      chat: { id: String(sourceChatId), title: String(sourceTitle || sourceChatId) },
      message_id: Number(probedMessageId),
      date: Number(meta.originalDateSec),
      media_group_id: virtualMediaGroupId || undefined,
      text: tgMsg.text !== undefined ? enrichedText : undefined,
      caption: tgMsg.caption !== undefined ? enrichedText : (tgMsg.text === undefined && enrichedText ? enrichedText : undefined)
    };

    const built = buildStagingPayloadFromTelegramMessage(normalizedMsg);
    if (!built || !built.payload || built.msgKind === "skip") {
      return { msgKind: "skip", isNoise: true, record: null, mediaMeta: null };
    }

    built.payload._historyJobId = Number(jobId || 0);
    built.payload._suppressReaction = Boolean(suppressReaction);
    built.payload._isVideoDocument = Boolean(!tgMsg.video && tgMsg.document);
    if (extraUrls.length > 0) {
      built.payload.entity_urls = extraUrls;
    }

    const mediaMeta = isMediaCandidate
      ? {
          isMediaCandidate: true,
          probedMessageId: Number(probedMessageId),
          originalDateSec: Number(meta.originalDateSec),
          virtualMediaGroupId: virtualMediaGroupId || `hist_grp_${sourceChatId}_${meta.originalDateSec}`
        }
      : null;

    return {
      msgKind: built.msgKind,
      isNoise: false,
      mediaMeta,
      record: {
        chatId: String(sourceChatId),
        chatTitle: String(sourceTitle || sourceChatId),
        messageId: Number(probedMessageId),
        replyToMessageId: null,
        mediaGroupId: virtualMediaGroupId,
        msgKind: built.msgKind,
        payload: built.payload,
        initialStatus: "staging",
        // Strikte Zeitstempel-Trennung: created_at = Date.now() für applySmartWindowCut, payload.date_unixtime = Originaldatum!
        createdAt: Date.now(),
        suppressReaction: Boolean(suppressReaction),
        sourceJobId: Number(jobId || 0)
      }
    };
  }

  // Crash-Recovery-Cleanup: entfernt offen gebliebene Probe-IDs aus allen Index-Kanälen per 100er-Bulk deleteMessages
  async function flushPendingHistoryProbeDeletes(env, options = {}) {
    const subrequestCeiling = Number(options.subrequestCeiling || 38);
    const channels = await getHistoryIndexChannelsFromD1(env, { role: "probe_index" });
    const dirty = channels.filter(c => c.pendingDeleteCount > 0);
    if (dirty.length === 0) return { ok: true, deleted: 0, remaining: 0 };

    const api = tgApi(env);
    const runtimeUpdates = [];
    let deleted = 0;
    let remaining = 0;

    for (const ch of dirty) {
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling)) {
        remaining += ch.pendingDeleteCount;
        continue;
      }
      const delRes = await api.deleteMessages(ch.channelId, ch.pendingDeleteIds);
      deleted += Number(delRes.deletedCount || 0);
      const leftIds = Array.isArray(delRes.remainingIds) ? delRes.remainingIds : [];
      remaining += leftIds.length;
      runtimeUpdates.push({
        channelId: ch.channelId,
        nextAllowedAt: ch.nextAllowedAt,
        cooldownUntil: delRes.rateLimited ? Math.max(ch.cooldownUntil, Date.now() + (Number(delRes.retryAfter || 5) + 2) * 1000) : ch.cooldownUntil,
        pendingDeleteIds: leftIds
      });
    }
    if (runtimeUpdates.length > 0) {
      await updateHistoryChannelsRuntimeInD1(env, runtimeUpdates);
    }
    return { ok: remaining === 0, deleted, remaining };
  }

  // Führt genau 1 budget- & rate-limit-gesicherten Stufe-A-Crawl-Step aus (für 2-Min-Cron ODER Browser-Turbo)
  async function runHistoryCrawlStep(env, options = {}) {
    const source = options.source === "browser_turbo"
      ? "browser_turbo"
      : (options.source === "chat_manual" ? "chat_manual" : "cron");
    const now = Date.now();
    const subrequestCeiling = Number(options.subrequestCeiling || (source === "cron" ? 30 : 28));
    const maxHitsPerStep = Math.max(1, Math.min(18, Number(options.maxHitsPerStep || (source === "cron" ? 12 : 15))));
    const maxProbesPerStep = Math.max(maxHitsPerStep, Math.min(24, Number(options.maxProbesPerStep || (source === "cron" ? 18 : 22))));
    const leaseMs = Math.max(20000, Math.min(90000, Number(options.leaseMs || 45000)));

    // 0. Zuerst eventuelle Crash-Recovery-Löschungen in den Index-Kanälen abräumen
    const recoveryRes = await flushPendingHistoryProbeDeletes(env, { subrequestCeiling: subrequestCeiling + 4 });

    // 1. Aktiven oder nächsten geplanten Job laden (max. 1 Job gleichzeitig!)
    const job = await getActiveOrNextQueuedHistoryJobFromD1(env, {
      jobId: options.jobId || 0,
      onlyCronEnabled: source === "cron",
      now
    });
    if (!job) {
      return { ok: true, idle: true, reason: "no_active_job", recoveryDeleted: recoveryRes.deleted };
    }
    if (job.status === "paused" || job.status === "completed" || job.status === "error") {
      return { ok: true, idle: true, reason: `job_${job.status}`, job };
    }
    // Kollisionsschutz: Wenn Browser-Turbo aktiven Lease hält, überlassen Cron & Chat-Manuell Stufe A kampflos dem Browser
    if ((source === "cron" || source === "chat_manual") && job.workerLeaseUntil > now) {
      return { ok: true, skippedByLease: true, waitMs: job.workerLeaseUntil - now, job };
    }
    // Verteilte D1-429-Sperre respektieren
    if (job.floodUntil > now) {
      const waitMs = Math.max(1000, job.floodUntil - now);
      return { ok: true, rateLimited: true, waitMs, retryAfterSec: Math.ceil(waitMs / 1000), job };
    }

    // 2. Aktive Index-Kanäle (1–3) laden
    const probeChannels = await getHistoryIndexChannelsFromD1(env, { role: "probe_index", onlyEnabled: true });
    if (probeChannels.length === 0) {
      const errMsg = "Kein aktiver privater Index-Kanal konfiguriert. Bitte zuerst 1–3 Index-Kanäle im Setup anlegen.";
      await updateHistoryCrawlJobStateInD1(env, job.id, { status: "paused", lastError: errMsg, now });
      const pausedJob = { ...job, status: "paused", lastError: errMsg };
      await maybeNotifyAdminForHistoryJob(env, pausedJob, "error", { reasonCode: "no_probe", errorText: errMsg }).catch(() => {});
      return { ok: false, status: "paused", error: errMsg, job: pausedJob };
    }

    // 3. Backpressure prüfen (D1 nicht mit > 120 unverarbeiteten History-Zeilen fluten!)
    const openHistoryRows = await countOpenHistoryInboxRowsInD1(env, job.sourceChatId);
    if (openHistoryRows >= HISTORY_BACKPRESSURE_LIMIT) {
      if (source === "browser_turbo") {
        await updateHistoryCrawlJobStateInD1(env, job.id, { workerLeaseUntil: now + leaseMs, now });
      }
      return {
        ok: true,
        backpressured: true,
        openHistoryRows,
        waitMs: 3000,
        job
      };
    }

    // 4. Prüfen, welche Index-Kanäle im Token-Bucket jetzt frei sind
    const channelState = probeChannels.map(ch => ({
      ...ch,
      sentInStep: 0,
      newProbeMsgIds: []
    }));
    const freeAtStart = channelState.filter(c => c.nextAllowedAt <= now && c.cooldownUntil <= now);
    if (freeAtStart.length === 0) {
      const soonestReady = Math.min(...channelState.map(c => Math.max(c.nextAllowedAt, c.cooldownUntil)));
      const waitMs = Math.max(1000, soonestReady - now);
      return {
        ok: true,
        pacingWait: true,
        waitMs,
        job
      };
    }

    // Browser-Turbo setzt 45s-Lease-Lock (verhindert Cron-Kollisionen)
    if (source === "browser_turbo") {
      await updateHistoryCrawlJobStateInD1(env, job.id, { workerLeaseUntil: now + leaseMs, status: "running", now });
    }

    // 5. Aktuellen Block-Bereich bestimmen ('asc' oder 'desc' 50er-Block) + D1-Vorab-Skip
    const blockFloor = job.direction === "desc" ? job.chunkFloorId : job.startMsgId;
    const blockCeiling = job.direction === "desc"
      ? computeReverseBlockCeiling(job.startMsgId, job.endMsgId, blockFloor)
      : job.endMsgId;

    let cursor = Math.max(blockFloor, job.currentCursorId);
    let skippedExistingCount = 0;
    const scanWindowEnd = Math.min(blockCeiling, cursor + 80);
    const existingIds = await getExistingInboxMessageIdsInRangeFromD1(env, job.sourceChatId, cursor, scanWindowEnd);

    // Vorab-Skip aller bereits in D1 vorhandenen IDs am Cursor-Anfang (0 Telegram-Calls!)
    while (cursor <= scanWindowEnd && existingIds.has(cursor)) {
      cursor++;
      skippedExistingCount++;
    }

    // Falls der aktuelle Block komplett übersprungen/beendet wurde -> Block-Abschluss direkt verbuchen!
    if (cursor > blockCeiling) {
      const finishedJob = job.direction === "asc" || blockFloor <= job.startMsgId;
      const nextFloor = job.direction === "desc" ? Math.max(job.startMsgId, blockFloor - HISTORY_REVERSE_BLOCK_SIZE) : job.startMsgId;
      const nextCursor = job.direction === "desc" ? nextFloor : cursor;
      const promotedCount = await promoteHistoryStagingRowsToPendingInD1(env, job.id, {
        promoteAll: finishedJob,
        direction: job.direction,
        now
      });
      if (finishedJob && typeof releaseHeldArchiveMirrorItemsForJobInD1 === "function") {
        await releaseHeldArchiveMirrorItemsForJobInD1(env, job.id, now).catch(() => 0);
      }
      await updateHistoryCrawlJobStateInD1(env, job.id, {
        status: finishedJob ? "completed" : "running",
        currentCursorId: finishedJob ? job.endMsgId : nextCursor,
        chunkFloorId: finishedJob ? job.startMsgId : nextFloor,
        incSkippedExisting: skippedExistingCount,
        completedAt: finishedJob ? now : undefined,
        workerLeaseUntil: finishedJob ? 0 : (source === "browser_turbo" ? now + leaseMs : job.workerLeaseUntil),
        now
      });
      const updatedJob = await getHistoryCrawlJobByIdFromD1(env, job.id);
      if (updatedJob) {
        await maybeNotifyAdminForHistoryJob(env, updatedJob, finishedJob ? "completed" : "progress").catch(() => {});
      }
      return {
        ok: true,
        blockCompleted: true,
        jobCompleted: finishedJob,
        skippedExisting: skippedExistingCount,
        promotedToPending: promotedCount,
        waitMs: finishedJob ? 0 : 400,
        job: updatedJob
      };
    }

    // 6. Kontrolliertes paralleles Pool-Probing (1 Call je freiem Index-Kanal pro Mini-Runde)
    const api = tgApi(env);
    const recordsToInsert = [];
    let probesFired = 0;
    let hitsCount = 0;
    let mediaFound = 0;
    let contextFound = 0;
    let missingCount = 0;
    let noiseSkipped = 0;
    let errorCount = 0;
    let hit429RetryAfter = 0;
    let fatalError = "";
    let prevMediaMeta = null;

    // Max. 4–5 Treffer je Index-Kanal in einem Step halten den Burst extrem sanft (exakt 15/Min über next_allowed_at)
    const maxHitsPerChannel = Math.max(3, Math.ceil(maxHitsPerStep / Math.max(1, freeAtStart.length)));

    while (
      cursor <= scanWindowEnd &&
      hitsCount < maxHitsPerStep &&
      probesFired < maxProbesPerStep &&
      !hit429RetryAfter &&
      !fatalError
    ) {
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling)) {
        break;
      }

      // Skip bereits existierende IDs mitten im Block ohne Telegram-Call
      while (cursor <= scanWindowEnd && existingIds.has(cursor)) {
        cursor++;
        skippedExistingCount++;
      }
      if (cursor > scanWindowEnd) break;

      const roundChannels = freeAtStart.filter(c => c.sentInStep < maxHitsPerChannel);
      if (roundChannels.length === 0) break;

      // Batch für diese Mini-Runde zusammenstellen (1 ID pro freiem Kanal, strikt innerhalb des Vorab-Skip-Fensters)
      const assignments = [];
      let peekCursor = cursor;
      for (const ch of roundChannels) {
        while (peekCursor <= scanWindowEnd && existingIds.has(peekCursor)) {
          peekCursor++;
        }
        if (peekCursor > scanWindowEnd) break;
        if (probesFired + assignments.length >= maxProbesPerStep) break;
        if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling - assignments.length)) break;
        assignments.push({ ch, msgId: peekCursor });
        peekCursor++;
      }
      if (assignments.length === 0) break;

      const results = await Promise.all(
        assignments.map(a =>
          api.forwardMessage(a.ch.channelId, job.sourceChatId, a.msgId, { disableNotification: true })
            .then(res => ({ ...a, res }))
            .catch(err => ({
              ...a,
              res: {
                ok: false,
                networkError: true,
                error: typeof redactTelegramBotTokens === "function"
                  ? redactTelegramBotTokens(err?.message || "Netzwerkfehler")
                  : String(err?.message || "Netzwerkfehler").replace(/\bbot\d+:[A-Za-z0-9_-]{20,}/gi, "bot<REDACTED>")
              }
            }))
        )
      );

      probesFired += results.length;
      let highestProcessedMsgId = cursor - 1;
      let stopFurtherAdvance = false;

      for (const item of results) {
        const { ch, msgId, res } = item;
        if (res?.rateLimited) {
          hit429RetryAfter = Math.max(hit429RetryAfter, Number(res.retryAfter || 5));
          ch.cooldownUntil = Math.max(ch.cooldownUntil, Date.now() + (hit429RetryAfter + 2) * 1000);
          stopFurtherAdvance = true;
          continue;
        }
        if (res?.protectedContent || res?.forbidden) {
          fatalError = res.protectedContent
            ? "Weiterleitungssperre in der Quellgruppe aktiv (has_protected_content). Scan gestoppt."
            : `Zugriff auf Quellgruppe oder Index-Kanal verweigert: ${res.error || "403 Forbidden"}`;
          stopFurtherAdvance = true;
          continue;
        }
        if (res?.ok && res?.message) {
          hitsCount++;
          ch.sentInStep++;
          if (res.probeMessageId > 0) ch.newProbeMsgIds.push(res.probeMessageId);
          if (!stopFurtherAdvance) highestProcessedMsgId = Math.max(highestProcessedMsgId, msgId);

          const built = buildHistoryInboxRecordFromForwardedMsg(res.message, {
            sourceChatId: job.sourceChatId,
            sourceTitle: job.sourceTitle,
            probedMessageId: msgId,
            suppressReaction: !job.enableReactions,
            jobId: job.id,
            prevMediaMeta
          });
          if (built.isNoise || !built.record) {
            noiseSkipped++;
            prevMediaMeta = null;
          } else {
            recordsToInsert.push(built.record);
            prevMediaMeta = built.mediaMeta;
            if (built.msgKind === "video" || built.msgKind === "subtitle") mediaFound++;
            else contextFound++;
          }
        } else if (res?.notFound) {
          missingCount++;
          prevMediaMeta = null;
          if (!stopFurtherAdvance) highestProcessedMsgId = Math.max(highestProcessedMsgId, msgId);
        } else {
          errorCount++;
          prevMediaMeta = null;
          const isTransientNetOr5xx = Boolean(res?.networkError || Number(res?.status || 0) >= 500);
          if (isTransientNetOr5xx) {
            // Kurzzeitiger Netzwerk-/Serverfehler: Cursor NICHT über diese Nachricht hinweg vorschieben, damit der nächste Step sie sauber nachholt!
            stopFurtherAdvance = true;
          } else if (!stopFurtherAdvance) {
            highestProcessedMsgId = Math.max(highestProcessedMsgId, msgId);
          }
        }
      }

      if (highestProcessedMsgId >= cursor) {
        for (let idCheck = cursor; idCheck <= highestProcessedMsgId; idCheck++) {
          if (existingIds.has(idCheck)) skippedExistingCount++;
        }
        cursor = highestProcessedMsgId + 1;
      }
      if (stopFurtherAdvance) break;
    }

    // 7. 1x D1-Batch-Insert aller gefundenen Medien & Kontext-Nachrichten
    let insertedRows = 0;
    if (recordsToInsert.length > 0) {
      const insRes = await bulkInsertHistoryInboxRowsInD1(env, recordsToInsert);
      insertedRows = Number(insRes.inserted || 0);
    }

    // 8. Sofortige 100er-Bulk-Löschung (deleteMessages) pro Index-Kanal + Crash-Recovery-Speicherung
    const finishedAt = Date.now();
    const channelRuntimeUpdates = [];
    let deletedProbeMsgs = 0;
    let pendingDeleteRemain = 0;

    for (const ch of channelState) {
      const toDelete = Array.from(new Set([...ch.pendingDeleteIds, ...ch.newProbeMsgIds]));
      let leftIds = toDelete;
      let nextAllowedAt = ch.nextAllowedAt;
      let cooldownUntil = ch.cooldownUntil;

      if (ch.sentInStep > 0) {
        nextAllowedAt = Math.max(nextAllowedAt, finishedAt + ch.sentInStep * HISTORY_CHANNEL_MIN_GAP_MS);
      }
      if (toDelete.length > 0) {
        const delRes = await api.deleteMessages(ch.channelId, toDelete);
        deletedProbeMsgs += Number(delRes.deletedCount || 0);
        leftIds = Array.isArray(delRes.remainingIds) ? delRes.remainingIds : [];
        if (delRes.rateLimited) {
          const delWait = (Number(delRes.retryAfter || 5) + 2) * 1000;
          cooldownUntil = Math.max(cooldownUntil, finishedAt + delWait);
          hit429RetryAfter = Math.max(hit429RetryAfter, Number(delRes.retryAfter || 5));
        }
      }
      pendingDeleteRemain += leftIds.length;
      if (ch.sentInStep > 0 || toDelete.length > 0 || cooldownUntil !== ch.cooldownUntil) {
        channelRuntimeUpdates.push({
          channelId: ch.channelId,
          nextAllowedAt,
          cooldownUntil,
          pendingDeleteIds: leftIds
        });
      }
    }
    if (channelRuntimeUpdates.length > 0) {
      await updateHistoryChannelsRuntimeInD1(env, channelRuntimeUpdates);
    }

    // 9. Block-Grenze / Job-Ende prüfen, staging → pending freigeben und Job-Cursor in D1 aktualisieren
    const blockCompleted = cursor > blockCeiling && !fatalError && !hit429RetryAfter;
    const jobCompleted = blockCompleted && (job.direction === "asc" || blockFloor <= job.startMsgId);

    let nextFloor = blockFloor;
    let nextCursor = cursor;
    if (blockCompleted && !jobCompleted && job.direction === "desc") {
      nextFloor = Math.max(job.startMsgId, blockFloor - HISTORY_REVERSE_BLOCK_SIZE);
      nextCursor = nextFloor;
    }

    let promotedToPending = 0;
    if (jobCompleted) {
      promotedToPending = await promoteHistoryStagingRowsToPendingInD1(env, job.id, {
        promoteAll: true,
        direction: job.direction,
        now: finishedAt
      });
      if (typeof releaseHeldArchiveMirrorItemsForJobInD1 === "function") {
        await releaseHeldArchiveMirrorItemsForJobInD1(env, job.id, finishedAt).catch(() => 0);
      }
    } else if (job.direction === "asc" && insertedRows > 0) {
      promotedToPending = await promoteHistoryStagingRowsToPendingInD1(env, job.id, {
        promoteAll: false,
        direction: "asc",
        now: finishedAt
      });
    } else if (job.direction === "desc" && blockCompleted) {
      promotedToPending = await promoteHistoryStagingRowsToPendingInD1(env, job.id, {
        promoteAll: false,
        direction: "desc",
        now: finishedAt
      });
    }

    const floodUntil = hit429RetryAfter > 0 ? (finishedAt + (hit429RetryAfter + 2) * 1000) : 0;
    const nextStatus = fatalError
      ? "error"
      : (jobCompleted ? "completed" : (hit429RetryAfter > 0 ? "flood_wait" : "running"));

    await updateHistoryCrawlJobStateInD1(env, job.id, {
      status: nextStatus,
      currentCursorId: jobCompleted ? job.endMsgId : nextCursor,
      chunkFloorId: jobCompleted ? job.startMsgId : nextFloor,
      floodUntil,
      lastError: fatalError || (hit429RetryAfter > 0 ? `Telegram 429 Pause (${hit429RetryAfter}s)` : ""),
      completedAt: jobCompleted ? finishedAt : undefined,
      workerLeaseUntil: (jobCompleted || fatalError) ? 0 : (source === "browser_turbo" ? finishedAt + leaseMs : job.workerLeaseUntil),
      incScanned: hitsCount + missingCount + errorCount,
      incMediaFound: mediaFound,
      incContextFound: contextFound,
      incMissing: missingCount,
      incSkippedExisting: skippedExistingCount,
      incNoiseSkipped: noiseSkipped,
      incErrors: errorCount,
      now: finishedAt
    });

    // Empfohlene Wartezeit bis zum nächsten Browser-Turbo-Step exakt aus dem D1-Token-Bucket berechnen
    let recommendedWaitMs = 600;
    if (hit429RetryAfter > 0) {
      recommendedWaitMs = (hit429RetryAfter + 2) * 1000;
    } else if (!jobCompleted && !fatalError) {
      const nextReadyTimes = channelState.map(ch => {
        const upd = channelRuntimeUpdates.find(u => u.channelId === ch.channelId);
        return Math.max(upd ? upd.nextAllowedAt : ch.nextAllowedAt, upd ? upd.cooldownUntil : ch.cooldownUntil);
      });
      const earliest = Math.min(...nextReadyTimes);
      recommendedWaitMs = Math.max(500, earliest - finishedAt);
    }

    const updatedJob = await getHistoryCrawlJobByIdFromD1(env, job.id);
    if (updatedJob) {
      if (fatalError) {
        await maybeNotifyAdminForHistoryJob(env, updatedJob, "error", { reasonCode: "fatal", errorText: fatalError }).catch(() => {});
      } else if (jobCompleted) {
        await maybeNotifyAdminForHistoryJob(env, updatedJob, "completed").catch(() => {});
      } else {
        await maybeNotifyAdminForHistoryJob(env, updatedJob, "progress").catch(() => {});
      }
    }
    return {
      ok: !fatalError,
      source,
      job: updatedJob,
      stats: {
        probesFired,
        hitsCount,
        insertedRows,
        mediaFound,
        contextFound,
        missingCount,
        skippedExistingCount,
        noiseSkipped,
        errorCount,
        deletedProbeMsgs,
        pendingDeleteRemain,
        promotedToPending,
        recoveryDeleted: recoveryRes.deleted
      },
      blockCompleted,
      jobCompleted,
      rateLimited: hit429RetryAfter > 0,
      retryAfterSec: hit429RetryAfter > 0 ? hit429RetryAfter + 2 : 0,
      waitMs: jobCompleted || fatalError ? 0 : recommendedWaitMs,
      error: fatalError || undefined
    };
  }

  // =========================================================================
  // STUFE C: OPTIONALES SORTIERTES THEMEN-ARCHIV (HTML-BUILDER & WORKER)
  // =========================================================================
  const ARCHIVE_MIN_GAP_MS = 4300; // Strikt <= 14 Posts/Min in Telegram Forum-Supergruppe
  const ARCHIVE_TOPIC_ICON_COLORS = [0x6FB9F0, 0xFFD67E, 0xCB86DB, 0x8EEE98, 0xFF93B2, 0xFB6F5F];

  function escapeArchiveHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function pickArchiveTopicColor(seedStr) {
    const s = String(seedStr || "archive");
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    }
    return ARCHIVE_TOPIC_ICON_COLORS[h % ARCHIVE_TOPIC_ICON_COLORS.length];
  }

  function extractPrimaryArchiveGenre(rawGenres, mediaType) {
    const raw = Array.isArray(rawGenres)
      ? rawGenres.map(g => (typeof g === "string" ? g : (g?.name || ""))).filter(Boolean)
      : String(rawGenres || "")
          .split(/[,•|·\/]+/)
          .map(s => s.trim())
          .filter(Boolean);
    const cleaned = raw.filter(g => g && g !== "Keine Angabe" && g !== "Manuell bestätigt");
    const first = cleaned[0] || "";
    const lowAll = cleaned.map(g => g.toLowerCase()).join(" ");
    if (lowAll.includes("anime") || lowAll.includes("animation")) {
      return { slug: "animation", label: "Animation & Anime", isAnimation: true };
    }
    if (!first) {
      return {
        slug: mediaType === "series" ? "sonstige_serien" : "sonstige_filme",
        label: mediaType === "series" ? "Sonstige Serien" : "Sonstige Filme",
        isAnimation: false
      };
    }
    const slug = first
      .toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "sonstige";
    return { slug, label: first.slice(0, 42), isAnimation: false };
  }

  function resolveArchiveTopicDescriptor({ mediaType, tmdbId, cleanTitle, year, genres, topicMode }) {
    const mode = ["type_genre", "per_series_plus_genre", "compact_type"].includes(topicMode) ? topicMode : "type_genre";
    const isSeries = mediaType === "series";
    const gInfo = extractPrimaryArchiveGenre(genres, mediaType);

    if (mode === "compact_type") {
      if (gInfo.isAnimation) {
        return {
          topicKey: "compact_animation",
          topicName: "✨ Animation & Anime",
          iconColor: 0xCB86DB,
          isPerSeriesTopic: false
        };
      }
      return isSeries
        ? { topicKey: "compact_series", topicName: "📺 Serien", iconColor: 0x6FB9F0, isPerSeriesTopic: false }
        : { topicKey: "compact_movies", topicName: "🎬 Filme", iconColor: 0xFFD67E, isPerSeriesTopic: false };
    }

    if (mode === "per_series_plus_genre" && isSeries && Number(tmdbId) > 0) {
      const yrSuffix = year && /^\d{4}$/.test(String(year)) ? ` (${year})` : "";
      const baseTitle = String(cleanTitle || `Serie #${tmdbId}`).replace(/\s+/g, " ").trim().slice(0, 96);
      const tKey = `series_${Number(tmdbId)}`;
      return {
        topicKey: tKey,
        topicName: `📺 ${baseTitle}${yrSuffix}`.slice(0, 120),
        iconColor: pickArchiveTopicColor(tKey),
        isPerSeriesTopic: true
      };
    }

    // Standard 'type_genre' (und Filme im Modus 'per_series_plus_genre')
    const prefix = isSeries ? "series_genre" : "movie_genre";
    const icon = isSeries ? "📺" : "🎬";
    const tKey = `${prefix}_${gInfo.slug}`;
    return {
      topicKey: tKey,
      topicName: `${icon} ${gInfo.label}`.slice(0, 120),
      iconColor: pickArchiveTopicColor(tKey),
      isPerSeriesTopic: false
    };
  }

  function buildArchiveMediaCaptionHtml({ resolved, srcRow, upgradeInfo = null }) {
    const isSeries = resolved.typeCode === "s";
    const details = (resolved.details && typeof resolved.details === "object") ? resolved.details : {};
    const title = String(resolved.cleanTitle || details.title || "Unbekannter Titel").replace(/\s+/g, " ").trim();
    const yearStr = resolved.year && resolved.year !== "k.A." ? ` (${String(resolved.year).trim()})` : "";

    const lines = [];
    if (upgradeInfo && upgradeInfo.isUpgrade) {
      const prevQ = String(upgradeInfo.previousQuality || "").trim();
      const nextQ = String(resolved.quality || "").trim();
      const qDiff = prevQ && nextQ && prevQ.toLowerCase() !== nextQ.toLowerCase()
        ? ` (<i>${escapeArchiveHtml(prevQ)} → ${escapeArchiveHtml(nextQ)}</i>)`
        : (nextQ ? ` (<i>${escapeArchiveHtml(nextQ)}</i>)` : "");
      lines.push(`🔥 <b>QUALITÄTS-UPGRADE</b>${qDiff}`);
    }
    lines.push(`${isSeries ? "📺" : "🎬"} <b>${escapeArchiveHtml(title)}${escapeArchiveHtml(yearStr)}</b>`);

    if (isSeries) {
      const sNum = Number(resolved.season ?? 1);
      const eNum = Number(resolved.episode ?? 1);
      const epCode = `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`;
      const epRange = resolved.episodeEnd && Number(resolved.episodeEnd) > eNum
        ? `${epCode}-E${String(resolved.episodeEnd).padStart(2, "0")}`
        : epCode;
      const epTitleClean = String(resolved.episodeTitle || "").replace(/\s+/g, " ").trim();
      const epSuffix = epTitleClean && !/^Folge\s+\d+$/i.test(epTitleClean)
        ? ` – ${escapeArchiveHtml(epTitleClean.slice(0, 90))}`
        : "";
      lines.push(`🎞 <b>${escapeArchiveHtml(epRange)}</b>${epSuffix}`);
    } else if (Number(resolved.partNumber || 1) > 1 || resolved.part) {
      const pLabel = resolved.part ? String(resolved.part) : `Teil ${Number(resolved.partNumber || 1)}`;
      lines.push(`🎞 <b>${escapeArchiveHtml(pLabel)}</b>`);
    }

    const techParts = [];
    if (resolved.quality) techParts.push(String(resolved.quality).trim());
    if (resolved.codec) techParts.push(String(resolved.codec).trim());
    if (resolved.editionLabel) techParts.push(String(resolved.editionLabel).trim());
    const sizeBytes = Number(resolved.fileSize || srcRow?.payload?.file_size || 0);
    if (sizeBytes > 0 && typeof formatFileSizeBytes === "function") {
      const sz = formatFileSizeBytes(sizeBytes);
      if (sz) techParts.push(sz);
    }
    if (techParts.length > 0) {
      lines.push(`⚙️ <i>${escapeArchiveHtml(techParts.join(" · "))}</i>`);
    }

    const metaParts = [];
    const voteVal = Number(details.vote_average || resolved.voteAverage || 0);
    if (voteVal > 0) metaParts.push(`⭐ ${(Math.round(voteVal * 10) / 10).toFixed(1)}/10`);
    const fskRaw = String(details.fsk || "").trim();
    if (fskRaw && fskRaw !== "Keine Angabe" && fskRaw !== "FSK Keine Angabe") {
      metaParts.push(/^fsk\b/i.test(fskRaw) ? fskRaw : `FSK ${fskRaw}`);
    }
    const genresStr = String(details.genres || "").trim();
    if (genresStr && genresStr !== "Keine Angabe" && genresStr !== "Manuell bestätigt") {
      metaParts.push(genresStr.slice(0, 64));
    }
    if (metaParts.length > 0) {
      lines.push(`🏷 ${escapeArchiveHtml(metaParts.join(" • "))}`);
    }

    const headerBlock = lines.join("\n");
    const rawOverview = String(details.overview || "").replace(/\s+/g, " ").trim();
    const maxTotalChars = 980;
    if (rawOverview && rawOverview !== "Keine Beschreibung verfügbar." && headerBlock.length < maxTotalChars - 40) {
      const avail = maxTotalChars - headerBlock.length - 12;
      let clipped = rawOverview;
      if (clipped.length > avail) {
        clipped = clipped.slice(0, Math.max(20, avail - 1)).replace(/\s+\S*$/, "") + "…";
      }
      const escapedOv = escapeArchiveHtml(clipped);
      if (headerBlock.length + 2 + escapedOv.length <= maxTotalChars) {
        return `${headerBlock}\n\n${escapedOv}`;
      }
      const safeRaw = escapeArchiveHtml(rawOverview.slice(0, Math.max(20, Math.floor(avail * 0.8))) + "…");
      if (headerBlock.length + 2 + safeRaw.length <= maxTotalChars) {
        return `${headerBlock}\n\n${safeRaw}`;
      }
    }
    return headerBlock.slice(0, maxTotalChars);
  }

  function buildArchiveSeriesCardHtml({ resolved }) {
    const details = (resolved.details && typeof resolved.details === "object") ? resolved.details : {};
    const title = String(resolved.cleanTitle || details.title || "Serie").replace(/\s+/g, " ").trim();
    const yearStr = resolved.year && resolved.year !== "k.A." ? ` (${String(resolved.year).trim()})` : "";
    const lines = [`📺 <b>${escapeArchiveHtml(title)}${escapeArchiveHtml(yearStr)}</b>`];
    const meta = [];
    const voteVal = Number(details.vote_average || 0);
    if (voteVal > 0) meta.push(`⭐ ${(Math.round(voteVal * 10) / 10).toFixed(1)}/10`);
    const seasonsCnt = Number(details.numberOfSeasons || details.number_of_seasons || details.totalSeasons || (Array.isArray(details.seasons) ? details.seasons.filter(s => Number(s?.season_number) > 0).length : 0) || 0);
    const epsCnt = Number(details.numberOfEpisodes || details.number_of_episodes || details.totalEpisodes || 0);
    if (seasonsCnt > 0) meta.push(`${seasonsCnt} Staffel${seasonsCnt === 1 ? "" : "n"}${epsCnt > 0 ? ` · ${epsCnt} Folgen` : ""}`);
    const fskRaw = String(details.fsk || "").trim();
    if (fskRaw && fskRaw !== "Keine Angabe" && fskRaw !== "FSK Keine Angabe") {
      meta.push(/^fsk\b/i.test(fskRaw) ? fskRaw : `FSK ${fskRaw}`);
    }
    if (meta.length > 0) lines.push(`🏷 ${escapeArchiveHtml(meta.join(" • "))}`);
    const genresStr = String(details.genres || "").trim();
    if (genresStr && genresStr !== "Keine Angabe" && genresStr !== "Manuell bestätigt") {
      lines.push(`🎭 <i>${escapeArchiveHtml(genresStr.slice(0, 90))}</i>`);
    }
    const header = lines.join("\n");
    const rawOv = String(details.overview || "").replace(/\s+/g, " ").trim();
    const maxLen = 920;
    if (rawOv && header.length < maxLen - 40) {
      const avail = maxLen - header.length - 12;
      const clipped = rawOv.length > avail ? `${rawOv.slice(0, Math.max(20, avail - 1)).replace(/\s+\S*$/, "")}…` : rawOv;
      const esc = escapeArchiveHtml(clipped);
      if (header.length + 2 + esc.length <= maxLen) return `${header}\n\n${esc}`;
    }
    return header.slice(0, maxLen);
  }

  async function collectArchiveMirrorQueueCandidate(env, { resolved, srcRow, sourceChatId, ctxCache, upgradeInfo = null }) {
    if (!resolved || !resolved.ok || !srcRow) return null;
    const jobId = Number(srcRow?.sourceJobId || srcRow?.payload?._historyJobId || 0);
    const effSourceChatId = String(sourceChatId || srcRow.chatId || "").trim();

    const rawFid = String(srcRow.payload?.telegram_file_id || resolved.fileMeta?.fileId || "").trim();
    if (!rawFid || rawFid.startsWith("tg_export_") || rawFid.startsWith("vip_playlist_") || rawFid.startsWith("tmdb_card_")) {
      return null;
    }

    let topicMode = "type_genre";
    let pinSeriesCard = false;
    let initialStatus = "pending";
    let resolvedSourceChatId = effSourceChatId;

    if (jobId > 0) {
      if (!ctxCache.jobsById) ctxCache.jobsById = new Map();
      let job = ctxCache.jobsById.get(jobId);
      if (job === undefined) {
        job = typeof getHistoryCrawlJobByIdFromD1 === "function"
          ? await getHistoryCrawlJobByIdFromD1(env, jobId)
          : null;
        ctxCache.jobsById.set(jobId, job || null);
      }
      if (!job || !job.enableArchiveMirror) return null;
      topicMode = job.archiveTopicMode || "type_genre";
      pinSeriesCard = Boolean(job.archivePinSeriesCard);
      // Wenn 'after_scan' aktiv ist UND der Job noch nicht fertig ist -> zurückhalten; bei bereits abgeschlossenem Job sofort 'pending'
      initialStatus = (job.archiveTiming === "after_scan" && job.status !== "completed")
        ? "held_until_scan"
        : "pending";
      resolvedSourceChatId = String(sourceChatId || job.sourceChatId || "");
    } else {
      // Live-Post aus /ingest_on (jobId === 0): nur spiegeln, wenn pro Gruppe archiveMirrorEnabled === true!
      if (!effSourceChatId) return null;
      if (ctxCache.autoIngestChatsMap === undefined) {
        ctxCache.autoIngestChatsMap = typeof getAutoIngestChatsMap === "function"
          ? await getAutoIngestChatsMap(env, false)
          : {};
      }
      const chatCfg = ctxCache.autoIngestChatsMap?.[effSourceChatId] || null;
      if (!chatCfg || chatCfg.archiveMirrorEnabled !== true) return null;

      if (ctxCache.archiveDefaults === undefined) {
        ctxCache.archiveDefaults = typeof getHistoryArchiveDefaultsFromD1 === "function"
          ? await getHistoryArchiveDefaultsFromD1(env)
          : { topicMode: "type_genre", timing: "live", pinSeriesCard: true };
      }
      topicMode = ctxCache.archiveDefaults?.topicMode || "type_genre";
      pinSeriesCard = Boolean(ctxCache.archiveDefaults?.pinSeriesCard);
      initialStatus = "pending";
    }

    if (ctxCache.archiveForum === undefined) {
      const channels = typeof getHistoryIndexChannelsFromD1 === "function"
        ? await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
        : [];
      ctxCache.archiveForum = channels[0] || null;
    }
    const archiveForum = ctxCache.archiveForum;
    if (!archiveForum || !archiveForum.channelId) return null;
    if (resolvedSourceChatId && resolvedSourceChatId === archiveForum.channelId) return null;

    const mediaType = resolved.typeCode === "s" ? "series" : "movie";
    const details = (resolved.details && typeof resolved.details === "object") ? resolved.details : {};
    const topicDesc = resolveArchiveTopicDescriptor({
      mediaType,
      tmdbId: Number(resolved.tmdbId || 0),
      cleanTitle: resolved.cleanTitle || details.title || "",
      year: resolved.year || "",
      genres: details.genres || "",
      topicMode
    });

    const rawFileName = String(srcRow.payload?.file_name || "").trim();
    const rawMime = String(srcRow.payload?.mime_type || "").toLowerCase();
    const isDoc = Boolean(
      srcRow.payload?._isVideoDocument ||
      rawMime === "video/x-matroska" ||
      /\.(?:mkv|avi|ts|m2ts|wmv|flv|rar|zip|7z)$/i.test(rawFileName)
    );

    let coverUrl = "";
    if (details.poster_path && /^\/(?!\/)[^\s"'<>]+$/.test(String(details.poster_path))) {
      coverUrl = `https://image.tmdb.org/t/p/w500${details.poster_path}`;
    } else if (details.external_poster_url && /^https:\/\/[^\s"'<>]+$/i.test(String(details.external_poster_url))) {
      coverUrl = String(details.external_poster_url);
    }

    const wantPinSeriesCard = Boolean(
      pinSeriesCard &&
      mediaType === "series" &&
      topicDesc.isPerSeriesTopic
    );

    const fileUniqueId = String(
      srcRow.payload?.telegram_unique_id ||
      resolved.fileMeta?.fileUniqueId ||
      `fid_${rawFid.slice(-48)}`
    ).trim();

    return {
      jobId: jobId > 0 ? jobId : 0,
      archiveChatId: archiveForum.channelId,
      mediaType,
      tmdbId: Number(resolved.tmdbId || 0),
      seasonNumber: mediaType === "series" ? Number(resolved.season ?? 1) : 0,
      episodeNumber: mediaType === "series" ? Number(resolved.episode ?? 1) : 0,
      partNumber: mediaType === "series" ? 1 : Math.max(1, Number(resolved.partNumber || 1)),
      sourceChatId: resolvedSourceChatId,
      sourceMessageId: Number(srcRow.messageId || 0),
      fileUniqueId,
      fileId: rawFid,
      fileKind: isDoc ? "document" : "video",
      topicKey: topicDesc.topicKey,
      topicName: topicDesc.topicName,
      topicIconColor: topicDesc.iconColor,
      seriesHeaderHtml: wantPinSeriesCard ? buildArchiveSeriesCardHtml({ resolved }) : "",
      seriesPosterUrl: wantPinSeriesCard ? coverUrl : "",
      captionHtml: buildArchiveMediaCaptionHtml({ resolved, srcRow, upgradeInfo }),
      coverUrl,
      status: initialStatus
    };
  }

  // Entkoppelter Stufe-C-Worker: 14 Posts/Min Pacing, max. 2 neue Topics/Tick, seriell ohne Race-Conditions, TOPIC_DELETED Self-Healing
  async function processArchiveMirrorQueueBatch(env, options = {}) {
    const now = Date.now();
    const maxPosts = Math.max(1, Math.min(6, Number(options.maxPosts || 4)));
    const maxNewTopics = Math.max(1, Math.min(3, Number(options.maxNewTopics || 2)));
    const subrequestCeiling = Math.max(24, Math.min(46, Number(options.subrequestCeiling || 42)));

    const archiveChannels = typeof getHistoryIndexChannelsFromD1 === "function"
      ? await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
      : [];
    const archiveForum = archiveChannels[0] || null;
    if (!archiveForum || !archiveForum.channelId) {
      return { ok: true, idle: true, reason: "no_archive_forum", postedCount: 0 };
    }

    const readyAt = Math.max(Number(archiveForum.nextAllowedAt || 0), Number(archiveForum.cooldownUntil || 0));
    if (readyAt > now) {
      return {
        ok: true,
        waiting: true,
        reason: archiveForum.cooldownUntil > now ? "flood_wait" : "pacing_wait",
        waitMs: Math.max(500, readyAt - now),
        postedCount: 0
      };
    }

    const items = await claimPendingArchiveMirrorBatchFromD1(env, maxPosts, now, archiveForum.channelId);
    if (!items || items.length === 0) {
      return { ok: true, idle: true, reason: "queue_empty", postedCount: 0 };
    }

    const archiveDefaults = typeof getHistoryArchiveDefaultsFromD1 === "function"
      ? await getHistoryArchiveDefaultsFromD1(env)
      : { maxSeriesTopics: 250 };
    const defaultMaxSeriesTopics = Math.max(10, Math.min(500, Number(archiveDefaults?.maxSeriesTopics || 250)));

    const api = tgApi(env);
    const topicCache = new Map();
    const jobMaxTopicsCache = new Map();
    let seriesTopicCount = null;
    let newTopicsCreated = 0;
    let postedCount = 0;
    let failedCount = 0;
    let recreatedTopics = 0;
    let hit429RetryAfter = 0;
    let fatalError = "";
    let stoppedByBudget = false;

    const getMaxSeriesTopicsForJob = async (jobId) => {
      if (!jobId) return defaultMaxSeriesTopics;
      if (jobMaxTopicsCache.has(jobId)) return jobMaxTopicsCache.get(jobId);
      const j = typeof getHistoryCrawlJobByIdFromD1 === "function"
        ? await getHistoryCrawlJobByIdFromD1(env, jobId)
        : null;
      const limitVal = Math.max(10, Math.min(500, Number(j?.archiveMaxSeriesTopics || defaultMaxSeriesTopics)));
      jobMaxTopicsCache.set(jobId, limitVal);
      return limitVal;
    };

    const ensureTopicForItem = async (item, forceRecreate = false) => {
      let targetKey = item.topicKey;
      let targetName = item.topicName || "🎬 Archiv";
      let targetColor = item.topicIconColor || pickArchiveTopicColor(targetKey);

      if (!forceRecreate) {
        let cached = topicCache.get(targetKey);
        if (cached === undefined) {
          cached = await getArchiveTopicFromD1(env, archiveForum.channelId, targetKey);
          topicCache.set(targetKey, cached || null);
        }
        if (cached && cached.messageThreadId > 0) {
          return { ok: true, topic: cached, newlyCreated: false, topicKey: targetKey, topicName: targetName };
        }
      }

      // Max-Serien-Topics-Schutz (Standard 250): Wenn voll, sauber auf "📺 Serien · Archiv" umleiten!
      if (/^series_\d+$/.test(targetKey)) {
        if (seriesTopicCount === null) {
          seriesTopicCount = await countSeriesTopicsInArchiveFromD1(env, archiveForum.channelId);
        }
        const maxAllowed = await getMaxSeriesTopicsForJob(item.jobId);
        if (seriesTopicCount >= maxAllowed) {
          targetKey = "series_archive_overflow";
          targetName = "📺 Serien · Archiv";
          targetColor = 0x6FB9F0;
          let overflowTopic = topicCache.get(targetKey);
          if (overflowTopic === undefined && !forceRecreate) {
            overflowTopic = await getArchiveTopicFromD1(env, archiveForum.channelId, targetKey);
            topicCache.set(targetKey, overflowTopic || null);
          }
          if (overflowTopic && overflowTopic.messageThreadId > 0) {
            return { ok: true, topic: overflowTopic, newlyCreated: false, topicKey: targetKey, topicName: targetName };
          }
        }
      }

      if (newTopicsCreated >= maxNewTopics) {
        return { ok: false, deferredTopicBudget: true };
      }
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling - 2)) {
        return { ok: false, budgetExhausted: true };
      }

      const created = await api.createForumTopic(archiveForum.channelId, targetName, {
        icon_color: ARCHIVE_TOPIC_ICON_COLORS.includes(targetColor) ? targetColor : undefined
      });
      if (created?.throttled429 || created?.rateLimited) {
        return { ok: false, rateLimited: true, retryAfter: Number(created.retryAfter || 8), error: created.error };
      }
      if (!created?.ok || !created?.message_thread_id) {
        return { ok: false, notSupported: Boolean(created?.notSupported), error: created?.error || "createForumTopic fehlgeschlagen" };
      }

      newTopicsCreated++;
      if (/^series_\d+$/.test(targetKey) && seriesTopicCount !== null) {
        seriesTopicCount++;
      }
      const topicRec = {
        archiveChatId: archiveForum.channelId,
        topicKey: targetKey,
        messageThreadId: Number(created.message_thread_id),
        topicName: targetName,
        iconColor: Number(created.icon_color || targetColor || 0),
        pinnedHeaderMsgId: 0,
        updatedAt: Date.now()
      };
      await upsertArchiveTopicInD1(env, topicRec);
      topicCache.set(targetKey, topicRec);
      return { ok: true, topic: topicRec, newlyCreated: true, topicKey: targetKey, topicName: targetName };
    };

    const processedItemIds = new Set();

    for (const item of items) {
      if (hit429RetryAfter > 0 || fatalError) break;
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling - 2)) {
        stoppedByBudget = true;
        break;
      }

      let topicRes = await ensureTopicForItem(item, false);
      if (topicRes.deferredTopicBudget || topicRes.budgetExhausted) {
        stoppedByBudget = Boolean(topicRes.budgetExhausted);
        break;
      }
      if (topicRes.rateLimited) {
        hit429RetryAfter = Math.max(hit429RetryAfter, Number(topicRes.retryAfter || 8));
        break;
      }
      if (!topicRes.ok || !topicRes.topic) {
        if (topicRes.notSupported) {
          fatalError = `Archiv-Forum unterstützt keine Themen oder fehlende Admin-Rechte: ${topicRes.error || ""}`.trim();
          await markArchiveMirrorItemResultInD1(env, item.id, {
            status: "failed",
            attempts: item.attempts + 1,
            lastError: fatalError
          });
          processedItemIds.add(item.id);
          failedCount++;
          break;
        }
        const nextAtt = item.attempts + 1;
        const isFinalFail = nextAtt >= 5;
        await markArchiveMirrorItemResultInD1(env, item.id, {
          status: isFinalFail ? "failed" : "pending",
          attempts: nextAtt,
          nextAttemptAt: isFinalFail ? 0 : (Date.now() + Math.min(3600000, 30000 * Math.pow(2, nextAtt - 1))),
          lastError: topicRes.error || "Topic konnte nicht angelegt werden"
        });
        processedItemIds.add(item.id);
        if (isFinalFail) failedCount++;
        continue;
      }

      let activeTopic = topicRes.topic;

      // Optionale angepinnte Serien-Info-Karte beim ersten Anlegen eines Serien-Topics
      if (
        item.seriesHeaderHtml &&
        activeTopic.pinnedHeaderMsgId <= 0 &&
        /^series_\d+$/.test(topicRes.topicKey) &&
        (typeof hasSubrequestBudget !== "function" || hasSubrequestBudget(subrequestCeiling - 3))
      ) {
        const cardRes = await api.sendArchiveTopicHeaderCard(archiveForum.channelId, {
          textHtml: item.seriesHeaderHtml,
          posterUrl: item.seriesPosterUrl,
          messageThreadId: activeTopic.messageThreadId,
          pin: true
        });
        if (cardRes?.rateLimited) {
          hit429RetryAfter = Math.max(hit429RetryAfter, Number(cardRes.retryAfter || 8));
          break;
        }
        if (cardRes?.ok && cardRes.messageId > 0) {
          activeTopic.pinnedHeaderMsgId = cardRes.messageId;
          await upsertArchiveTopicInD1(env, { ...activeTopic, updatedAt: Date.now() });
          topicCache.set(activeTopic.topicKey, activeTopic);
        }
      }

      let sendRes = await api.sendArchiveMediaToTopic(archiveForum.channelId, {
        fileId: item.fileId,
        fileKind: item.fileKind,
        captionHtml: item.captionHtml,
        coverUrl: item.coverUrl,
        messageThreadId: activeTopic.messageThreadId,
        disableNotification: true
      });

      // Self-Healing bei TOPIC_DELETED / message thread not found: veraltete Mapping-Zeile löschen, Topic 1x neu anlegen & erneut posten!
      if (sendRes?.topicDeleted) {
        await deleteArchiveTopicFromD1(env, archiveForum.channelId, activeTopic.topicKey);
        topicCache.delete(activeTopic.topicKey);
        const healRes = await ensureTopicForItem({ ...item, topicKey: activeTopic.topicKey, topicName: activeTopic.topicName }, true);
        if (healRes.rateLimited) {
          hit429RetryAfter = Math.max(hit429RetryAfter, Number(healRes.retryAfter || 8));
          break;
        }
        if (healRes.deferredTopicBudget || healRes.budgetExhausted) {
          stoppedByBudget = Boolean(healRes.budgetExhausted);
          break;
        }
        if (healRes.ok && healRes.topic) {
          recreatedTopics++;
          activeTopic = healRes.topic;
          sendRes = await api.sendArchiveMediaToTopic(archiveForum.channelId, {
            fileId: item.fileId,
            fileKind: item.fileKind,
            captionHtml: item.captionHtml,
            coverUrl: item.coverUrl,
            messageThreadId: activeTopic.messageThreadId,
            disableNotification: true
          });
        }
      }

      if (sendRes?.rateLimited) {
        hit429RetryAfter = Math.max(hit429RetryAfter, Number(sendRes.retryAfter || 8));
        await markArchiveMirrorItemResultInD1(env, item.id, {
          status: "pending",
          nextAttemptAt: Date.now() + (hit429RetryAfter + 2) * 1000,
          lastError: `Telegram 429 Pause (${hit429RetryAfter}s)`
        });
        processedItemIds.add(item.id);
        break;
      }

      if (sendRes?.forbidden) {
        fatalError = `Archiv-Forum Zugriff verweigert: ${sendRes.error || "403 Forbidden"}`;
        await markArchiveMirrorItemResultInD1(env, item.id, {
          status: "failed",
          attempts: item.attempts + 1,
          lastError: fatalError
        });
        processedItemIds.add(item.id);
        failedCount++;
        break;
      }

      if (sendRes?.ok && sendRes.messageId > 0) {
        postedCount++;
        await markArchiveMirrorItemResultInD1(env, item.id, {
          status: "posted",
          archiveMessageId: sendRes.messageId,
          archiveThreadId: sendRes.messageThreadId || activeTopic.messageThreadId,
          topicKey: activeTopic.topicKey,
          topicName: activeTopic.topicName,
          lastError: ""
        });
        processedItemIds.add(item.id);
      } else {
        const nextAtt = item.attempts + 1;
        const isFinalFail = nextAtt >= 5;
        await markArchiveMirrorItemResultInD1(env, item.id, {
          status: isFinalFail ? "failed" : "pending",
          attempts: nextAtt,
          nextAttemptAt: isFinalFail ? 0 : (Date.now() + Math.min(3600000, 30000 * Math.pow(2, nextAtt - 1))),
          lastError: String(sendRes?.error || "Archiv-Post fehlgeschlagen")
        });
        processedItemIds.add(item.id);
        if (isFinalFail) failedCount++;
      }
    }

    const finishedAt = Date.now();
    // Bei vorzeitigem Abbruch (Budget/Topic-Limit/429) die Lease-Sperre aller nicht bearbeiteten Zeilen direkt wieder freigeben
    const unprocessedIds = items.filter(it => it && !processedItemIds.has(it.id)).map(it => it.id);
    if (unprocessedIds.length > 0 && typeof releaseArchiveMirrorItemLeasesInD1 === "function") {
      const releaseNextAt = hit429RetryAfter > 0 ? (finishedAt + (hit429RetryAfter + 2) * 1000) : 0;
      await releaseArchiveMirrorItemLeasesInD1(env, unprocessedIds, releaseNextAt, finishedAt).catch(() => {});
    }
    const nextAllowedAt = Math.max(
      Number(archiveForum.nextAllowedAt || 0),
      finishedAt + Math.max(1, postedCount + newTopicsCreated) * ARCHIVE_MIN_GAP_MS
    );
    const nextCooldownUntil = hit429RetryAfter > 0
      ? Math.max(Number(archiveForum.cooldownUntil || 0), finishedAt + (hit429RetryAfter + 2) * 1000)
      : (fatalError ? finishedAt + 60000 : Number(archiveForum.cooldownUntil || 0));

    if (postedCount > 0 || newTopicsCreated > 0 || hit429RetryAfter > 0 || fatalError) {
      await updateHistoryChannelsRuntimeInD1(env, [{
        channelId: archiveForum.channelId,
        nextAllowedAt,
        cooldownUntil: nextCooldownUntil,
        pendingDeleteIds: archiveForum.pendingDeleteIds || []
      }]);
    }
    if (fatalError) {
      await maybeNotifyAdminForArchiveError(env, archiveForum, fatalError).catch(() => {});
    }

    return {
      ok: !fatalError,
      postedCount,
      newTopicsCreated,
      recreatedTopics,
      failedCount,
      rateLimited: hit429RetryAfter > 0,
      retryAfterSec: hit429RetryAfter > 0 ? hit429RetryAfter + 2 : 0,
      stoppedByBudget,
      waitMs: Math.max(0, Math.max(nextAllowedAt, nextCooldownUntil) - finishedAt),
      error: fatalError || undefined
    };
  }

  async function resolveBotAdminIdForChannelChat(env, chatId) {
    try {
      const admins = await tgApi(env).getChatAdministrators(chatId);
      if (!Array.isArray(admins) || admins.length === 0) return "";
      for (const adm of admins) {
        const uid = adm?.user?.id;
        if (uid && await isTelegramBotAdmin(env, uid)) {
          return String(uid);
        }
      }
    } catch (_e) {}
    return "";
  }

  async function verifyChannelAutoIngestAdminAccess(env, chatId) {
    const matchedAdminId = await resolveBotAdminIdForChannelChat(env, chatId);
    return Boolean(matchedAdminId);
  }

  // =========================================================================
  // LAUTLOSE ADMIN-BENACHRICHTIGUNGEN (25/50/75 %, 100 % & HARTE FEHLER)
  // =========================================================================
  function stripHistoryErrorNotifyFlags(rawFlags) {
    return String(rawFlags || "")
      .split(",")
      .map(s => s.trim())
      .filter(s => s && !s.startsWith("err_"))
      .join(",");
  }

  async function resolveHistoryNotificationAdminId(env, preferredAdminId = "") {
    if (env._isCustomBotWebhook) return "";
    const defaults = typeof getHistoryArchiveDefaultsFromD1 === "function"
      ? await getHistoryArchiveDefaultsFromD1(env)
      : { notifyAdminDm: true };
    if (defaults && defaults.notifyAdminDm === false) return "";

    const pref = String(preferredAdminId || "").trim();
    if (/^\d{5,20}$/.test(pref) && typeof isTelegramBotAdmin === "function") {
      try {
        if (await isTelegramBotAdmin(env, pref)) return pref;
      } catch (_e) {}
    }
    if (typeof getPrimaryBotAdminId === "function") {
      return await getPrimaryBotAdminId(env);
    }
    return "";
  }

  async function maybeNotifyAdminForHistoryJob(env, job, eventType, extra = {}) {
    if (!job || !job.id || env._isCustomBotWebhook) return false;
    if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(44)) return false;

    const existingFlags = new Set(
      String(job.notifyFlags || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
    );

    const totalSpan = Math.max(1, Number(job.totalSpan || (Math.abs(Number(job.endMsgId || 0) - Number(job.startMsgId || 0)) + 1)));
    const safeTitle = escapeMd(job.sourceTitle || job.sourceChatId || `Job #${job.id}`);
    let msgText = "";
    let inline_keyboard = [];
    let flagsChanged = false;

    if (eventType === "completed") {
      if (existingFlags.has("done")) return false;
      existingFlags.add("done");
      existingFlags.add("m25");
      existingFlags.add("m50");
      existingFlags.add("m75");
      flagsChanged = true;
      msgText =
        `✅ *Verlaufs-Scan abgeschlossen (Job #${job.id})*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `📂 *Quelle:* ${safeTitle}\n` +
        `📊 *Bereich:* \`#${job.startMsgId}\` – \`#${job.endMsgId}\` (\`${totalSpan}\` IDs)\n` +
        `🎞 *Gefunden:* \`${Number(job.mediaFoundCount || 0)}\` Medien · \`${Number(job.contextFoundCount || 0)}\` Kontext\n` +
        `⏭️ *Vorab-Skip:* \`${Number(job.skippedExistingCount || 0)}\` · 🕳️ *Lücken:* \`${Number(job.missingCount || 0)}\`` +
        (job.enableArchiveMirror ? `\n🗂️ *Themen-Archiv:* Aktiv — Einträge werden automatisch einsortiert.` : "");
      inline_keyboard = [[
        { text: "📋 Jobs & Archiv", callback_data: `hc:job_v:${job.id}` },
        { text: "⚙️ Einstellungen", callback_data: "hc:cfg_ref" }
      ]];
    } else if (eventType === "progress") {
      // Meilensteine 25/50/75 % nur bei großen Scans (>= 1.000 IDs)
      if (totalSpan < 1000) return false;
      const pct = Number(job.progressPct || 0);
      if (pct < 25 || pct >= 100) return false;
      let hitMilestone = 0;
      if (pct >= 75 && !existingFlags.has("m75")) hitMilestone = 75;
      else if (pct >= 50 && !existingFlags.has("m50")) hitMilestone = 50;
      else if (pct >= 25 && !existingFlags.has("m25")) hitMilestone = 25;
      if (!hitMilestone) return false;

      if (hitMilestone >= 25) existingFlags.add("m25");
      if (hitMilestone >= 50) existingFlags.add("m50");
      if (hitMilestone >= 75) existingFlags.add("m75");
      flagsChanged = true;
      const doneIds = Math.min(totalSpan, Number(job.scannedCount || 0) + Number(job.skippedExistingCount || 0));
      msgText =
        `📊 *Verlaufs-Scan Meilenstein: ${hitMilestone}% (Job #${job.id})*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `📂 *Quelle:* ${safeTitle}\n` +
        `📈 *Fortschritt:* \`${pct.toFixed(1)}%\` (\`${doneIds}\` / \`${totalSpan}\` IDs)\n` +
        `🎞 *Bisher gefunden:* \`${Number(job.mediaFoundCount || 0)}\` Medien · ⏭️ \`${Number(job.skippedExistingCount || 0)}\` Vorab-Skip`;
      inline_keyboard = [[
        { text: "📋 Job ansehen", callback_data: `hc:job_v:${job.id}` },
        { text: "⏸️ Pause", callback_data: `hc:job_p:${job.id}` }
      ]];
    } else if (eventType === "error") {
      const code = String(extra.reasonCode || "fatal").replace(/[^a-z0-9_]/gi, "").slice(0, 24) || "fatal";
      const errFlag = `err_${code}`;
      if (existingFlags.has(errFlag)) return false;
      existingFlags.add(errFlag);
      flagsChanged = true;
      const errText = escapeMd(String(extra.errorText || job.lastError || "Unbekannter Fehler").slice(0, 280));
      msgText =
        `⚠️ *Verlaufs-Scan gestoppt / pausiert (Job #${job.id})*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `📂 *Quelle:* ${safeTitle}\n` +
        `⛔ *Grund:* ${errText}\n` +
        `💡 Prüfe die Bot-Rechte oder Index-Kanäle und setze den Job bei Bedarf über /jobs fort.`;
      inline_keyboard = [[
        { text: "📋 Job ansehen", callback_data: `hc:job_v:${job.id}` },
        { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" }
      ]];
    } else {
      return false;
    }

    if (!flagsChanged || !msgText) return false;
    const targetAdminId = await resolveHistoryNotificationAdminId(env, job.createdByAdminId);
    if (!targetAdminId) return false;

    const nextFlagsStr = Array.from(existingFlags).join(",");
    job.notifyFlags = nextFlagsStr;
    if (typeof updateHistoryCrawlJobStateInD1 === "function") {
      await updateHistoryCrawlJobStateInD1(env, job.id, { notifyFlags: nextFlagsStr }).catch(() => {});
    }

    await tgApi(env).sendMessage(targetAdminId, msgText, {
      disable_notification: true,
      reply_markup: { inline_keyboard }
    }).catch(() => null);
    return true;
  }

  async function maybeNotifyAdminForArchiveError(env, archiveForum, errorText) {
    if (!errorText || env._isCustomBotWebhook) return false;
    if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(44)) return false;

    const cooldownMs = 6 * 60 * 60 * 1000;
    const now = Date.now();
    const cacheKey = "archive_err_notify_ts_v1";
    const memTs = Number(memoryFallback.get(cacheKey) || 0);
    if (memTs > 0 && (now - memTs) < cooldownMs) return false;

    if (typeof getEntityFromD1 === "function") {
      const stored = await getEntityFromD1(env, cacheKey, cooldownMs, { ramTtlMs: 60000 }).catch(() => null);
      if (stored && Number(stored.ts || 0) > 0 && (now - Number(stored.ts)) < cooldownMs) {
        memoryFallback.set(cacheKey, Number(stored.ts));
        return false;
      }
    }

    const targetAdminId = await resolveHistoryNotificationAdminId(env, "");
    if (!targetAdminId) return false;

    memoryFallback.set(cacheKey, now);
    if (typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, cacheKey, "system", { ts: now }).catch(() => {});
    }

    const forumName = escapeMd(archiveForum?.label || archiveForum?.channelId || "Themen-Archiv");
    const safeErr = escapeMd(String(errorText).slice(0, 280));
    const msgText =
      `⚠️ *Themen-Archiv Fehler*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🗂️ *Ziel-Forum:* ${forumName}\n` +
      `⛔ *Grund:* ${safeErr}\n` +
      `💡 Prüfe bitte, ob Themen (Topics) aktiviert sind und der Bot Admin mit Recht „Themen verwalten“ ist.`;
    await tgApi(env).sendMessage(targetAdminId, msgText, {
      disable_notification: true,
      reply_markup: {
        inline_keyboard: [[
          { text: "📋 Jobs & Archiv", callback_data: "hc:jobs" },
          { text: "⚙️ Index/Archiv", callback_data: "hc:cfg_ref" }
        ]]
      }
    }).catch(() => null);
    return true;
  }

  // =========================================================================
  // 📌 INHALTSVERZEICHNIS IM THEMEN-ARCHIV (FILME NACH GENRE + SERIEN A–Z)
  // =========================================================================
  const ARCHIVE_DIRECTORY_TOPIC_KEY = "archive_directory";
  const ARCHIVE_DIRECTORY_TOPIC_NAME = "📌 Inhaltsverzeichnis";
  const ARCHIVE_DIRECTORY_TOPIC_COLOR = 0xFFD67E;
  const ARCHIVE_DIRECTORY_DEBOUNCE_MS = 5 * 60 * 1000;

  function computeSimpleArchiveHash(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function stripLeadingEmojiForSort(str) {
    return String(str || "")
      .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s•\-·]+/gu, "")
      .trim();
  }

  function buildArchiveDirectoryMarkdownParts(archiveChatId, dirData) {
    const topics = Array.isArray(dirData?.topics) ? dirData.topics : [];
    const totalPostedFiles = Number(dirData?.totalPostedFiles || 0);
    const chatNum = String(archiveChatId || "").replace(/^-100/, "");
    const makeDeepLink = (threadId) => (chatNum && threadId > 0 ? `https://t.me/c/${chatNum}/${threadId}` : "");
    const safeLinkLabel = (rawName) => escapeMd(String(rawName || "Thema").replace(/[\[\]()]/g, "").trim().slice(0, 72));
    const fmtCount = (n) => {
      const cnt = Number(n || 0);
      if (cnt <= 0) return "_(leer)_";
      return cnt === 1 ? "_(1 Datei)_" : `_(${cnt} Dateien)_`;
    };
    const sortByNameDe = (a, b) =>
      stripLeadingEmojiForSort(a.topicName || a.topicKey)
        .localeCompare(stripLeadingEmojiForSort(b.topicName || b.topicKey), "de-DE", { sensitivity: "base" });

    const movieTopics = [];
    const seriesTopics = [];
    const overflowTopics = [];
    const otherTopics = [];

    for (const t of topics) {
      const k = String(t.topicKey || "");
      if (k === ARCHIVE_DIRECTORY_TOPIC_KEY) continue;
      if (k === "series_archive_overflow") {
        overflowTopics.push(t);
      } else if (k.startsWith("movie_") || k === "movies_all" || k === "anime_all") {
        movieTopics.push(t);
      } else if (k.startsWith("series_") || k === "series_all") {
        seriesTopics.push(t);
      } else {
        otherTopics.push(t);
      }
    }

    movieTopics.sort(sortByNameDe);
    seriesTopics.sort(sortByNameDe);
    otherTopics.sort(sortByNameDe);

    const allSeries = [...seriesTopics, ...overflowTopics];
    const sections = [];

    if (movieTopics.length > 0) {
      const lines = [`🎬 *FILME NACH GENRE (${movieTopics.length})*`];
      for (const t of movieTopics) {
        const url = makeDeepLink(t.messageThreadId);
        const lbl = safeLinkLabel(t.topicName || t.topicKey);
        lines.push(url ? `• [${lbl}](${url}) ${fmtCount(t.postedCount)}` : `• *${lbl}* ${fmtCount(t.postedCount)}`);
      }
      sections.push(lines);
    }

    if (allSeries.length > 0) {
      const lines = [`📺 *SERIEN A–Z (${allSeries.length})*`];
      for (const t of allSeries) {
        const url = makeDeepLink(t.messageThreadId);
        const lbl = safeLinkLabel(t.topicName || t.topicKey);
        lines.push(url ? `• [${lbl}](${url}) ${fmtCount(t.postedCount)}` : `• *${lbl}* ${fmtCount(t.postedCount)}`);
      }
      sections.push(lines);
    }

    if (otherTopics.length > 0) {
      const lines = [`📦 *WEITERE THEMEN (${otherTopics.length})*`];
      for (const t of otherTopics) {
        const url = makeDeepLink(t.messageThreadId);
        const lbl = safeLinkLabel(t.topicName || t.topicKey);
        lines.push(url ? `• [${lbl}](${url}) ${fmtCount(t.postedCount)}` : `• *${lbl}* ${fmtCount(t.postedCount)}`);
      }
      sections.push(lines);
    }

    const totalTopics = movieTopics.length + allSeries.length + otherTopics.length;
    const nowDate = new Date();
    const pad2 = (v) => String(v).padStart(2, "0");
    const stampStr = `${pad2(nowDate.getUTCDate())}.${pad2(nowDate.getUTCMonth() + 1)}.${nowDate.getUTCFullYear()}, ${pad2(nowDate.getUTCHours())}:${pad2(nowDate.getUTCMinutes())} UTC`;

    const stableSignatureLines = sections.map(s => s.join("\n")).join("\n\n");
    const contentHash = computeSimpleArchiveHash(`${archiveChatId}|${totalTopics}|${totalPostedFiles}|${stableSignatureLines}`);

    const headerBase =
      `📌 *INHALTSVERZEICHNIS – THEMEN-ARCHIV*\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      `🗂️ *Themen:* \`${totalTopics}\`  ·  🎞 *Archivierte Dateien:* \`${totalPostedFiles}\`\n` +
      `🕒 _Stand: ${stampStr}_`;

    if (totalTopics === 0) {
      return {
        parts: [`${headerBase}\n\n_Noch keine Themen im Archiv angelegt. Sobald der Bot erste Medien einsortiert, erscheinen hier alle klickbaren Themen mit Dateianzahl._`],
        contentHash,
        totalTopics: 0,
        totalPostedFiles
      };
    }

    // Sauber an Zeilengrenzen auf max. 3.700 Zeichen aufteilen (Telegram-Limit: 4.096)
    const MAX_PART_CHARS = 3700;
    const parts = [];
    let current = headerBase;

    for (const secLines of sections) {
      const secBlock = `\n\n${secLines.join("\n")}`;
      if (current.length + secBlock.length <= MAX_PART_CHARS) {
        current += secBlock;
      } else {
        // Abschnittsweise zeilenbasiert aufteilen
        for (let i = 0; i < secLines.length; i++) {
          const prefix = i === 0 ? "\n\n" : "\n";
          const addition = `${prefix}${secLines[i]}`;
          if (current.length + addition.length > MAX_PART_CHARS && current.trim().length > 0) {
            parts.push(current);
            current = i === 0
              ? `📌 *INHALTSVERZEICHNIS (Fortsetzung)*\n━━━━━━━━━━━━━━━━━━━━\n\n${secLines[i]}`
              : `📌 *INHALTSVERZEICHNIS (Fortsetzung)*\n━━━━━━━━━━━━━━━━━━━━\n\n${secLines[0]}\n${secLines[i]}`;
          } else {
            current += addition;
          }
        }
      }
    }
    if (current.trim().length > 0) parts.push(current);

    const finalParts = parts.length > 1
      ? parts.map((p, idx) => `${p}\n\n_Seite ${idx + 1}/${parts.length}_`)
      : parts;

    return {
      parts: finalParts,
      contentHash,
      totalTopics,
      totalPostedFiles
    };
  }

  async function syncArchiveDirectoryTopic(env, options = {}) {
    const force = Boolean(options.force);
    const subrequestCeiling = Math.max(24, Math.min(46, Number(options.subrequestCeiling || 42)));
    if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling - 4)) {
      return { ok: false, budgetExhausted: true, error: "Subrequest-Budget für Inhaltsverzeichnis erschöpft." };
    }

    const archiveChannels = typeof getHistoryIndexChannelsFromD1 === "function"
      ? await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
      : [];
    const archiveForum = archiveChannels[0] || null;
    if (!archiveForum || !archiveForum.channelId) {
      return { ok: false, error: "Kein aktives Themen-Archiv eingerichtet (/archiv_set)." };
    }
    const archiveChatId = archiveForum.channelId;
    const metaKey = `archive_dir_meta_${archiveChatId}`;
    const prevMeta = typeof getEntityFromD1 === "function"
      ? await getEntityFromD1(env, metaKey, 365 * 24 * 60 * 60 * 1000, { ramTtlMs: 30000 }).catch(() => null)
      : null;

    if (!force && prevMeta && Number(prevMeta.updatedAt || 0) > 0 && (Date.now() - Number(prevMeta.updatedAt)) < ARCHIVE_DIRECTORY_DEBOUNCE_MS) {
      return { ok: true, skippedDebounce: true, topicCount: Number(prevMeta.topicCount || 0), totalPostedFiles: Number(prevMeta.totalPosted || 0) };
    }

    const dirData = typeof getArchiveDirectoryDataFromD1 === "function"
      ? await getArchiveDirectoryDataFromD1(env, archiveChatId)
      : { topics: [], countsByTopicKey: {}, totalPostedFiles: 0 };
    const built = buildArchiveDirectoryMarkdownParts(archiveChatId, dirData);

    const api = tgApi(env);
    let dirTopic = typeof getArchiveTopicFromD1 === "function"
      ? await getArchiveTopicFromD1(env, archiveChatId, ARCHIVE_DIRECTORY_TOPIC_KEY)
      : null;

    // Hash-Gate: wenn Inhalt unverändert und Topic + mindestens 1 Nachricht existieren -> 0 Telegram-Calls!
    const prevMsgIds = Array.isArray(prevMeta?.msgIds) ? prevMeta.msgIds.map(n => Number(n)).filter(n => n > 0) : [];
    if (
      !force &&
      dirTopic &&
      dirTopic.messageThreadId > 0 &&
      prevMeta &&
      prevMeta.hash === built.contentHash &&
      prevMsgIds.length === built.parts.length &&
      prevMsgIds.length > 0
    ) {
      return {
        ok: true,
        skippedUnchanged: true,
        threadId: dirTopic.messageThreadId,
        topicCount: built.totalTopics,
        totalPostedFiles: built.totalPostedFiles,
        deepLink: `https://t.me/c/${String(archiveChatId).replace(/^-100/, "")}/${dirTopic.messageThreadId}`
      };
    }

    const createDirectoryTopicFresh = async () => {
      const created = await api.createForumTopic(archiveChatId, ARCHIVE_DIRECTORY_TOPIC_NAME, {
        icon_color: ARCHIVE_DIRECTORY_TOPIC_COLOR
      });
      if (!created?.ok || !created?.message_thread_id) {
        return { ok: false, error: created?.error || "Konnte Thema '📌 Inhaltsverzeichnis' nicht anlegen." };
      }
      const rec = {
        archiveChatId,
        topicKey: ARCHIVE_DIRECTORY_TOPIC_KEY,
        messageThreadId: Number(created.message_thread_id),
        topicName: ARCHIVE_DIRECTORY_TOPIC_NAME,
        iconColor: Number(created.icon_color || ARCHIVE_DIRECTORY_TOPIC_COLOR),
        pinnedHeaderMsgId: 0,
        updatedAt: Date.now()
      };
      if (typeof upsertArchiveTopicInD1 === "function") {
        await upsertArchiveTopicInD1(env, rec);
      }
      return { ok: true, topic: rec };
    };

    let topicNewlyCreated = false;
    if (!dirTopic || !dirTopic.messageThreadId) {
      const createdRes = await createDirectoryTopicFresh();
      if (!createdRes.ok) return { ok: false, error: createdRes.error };
      dirTopic = createdRes.topic;
      topicNewlyCreated = true;
    }

    let activeThreadId = Number(dirTopic.messageThreadId);
    const nextMsgIds = [];
    let recreatedTopic = false;
    let firstMsgNewlySent = false;
    let completedAllParts = true;
    let stopError = "";
    let rateLimited = false;

    for (let i = 0; i < built.parts.length; i++) {
      if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(subrequestCeiling - 1)) {
        completedAllParts = false;
        stopError = "Subrequest-Budget für Inhaltsverzeichnis erschöpft.";
        break;
      }
      const partText = built.parts[i];
      const existingId = !topicNewlyCreated && !recreatedTopic ? Number(prevMsgIds[i] || 0) : 0;
      let okId = 0;

      if (existingId > 0) {
        const edited = await api.editMessageText(archiveChatId, existingId, partText, {
          link_preview_options: { is_disabled: true }
        });
        if (edited && (edited.ok || edited.notModified)) {
          okId = existingId;
        }
      }

      if (okId <= 0) {
        const sent = await api.sendMessage(archiveChatId, partText, {
          message_thread_id: activeThreadId,
          disable_notification: true,
          link_preview_options: { is_disabled: true },
          _fromAntiSpamQueue: true
        });
        if (sent?._throttled429) {
          completedAllParts = false;
          rateLimited = true;
          stopError = `Telegram 429 Rate-Limit (${Number(sent.retryAfter || 5)}s)`;
          break;
        }
        if (sent?.guestOrBlocked || Number(sent?.status) === 403) {
          completedAllParts = false;
          stopError = String(sent?.error || "Keine Schreibrechte im Themen-Archiv (403).");
          break;
        }
        const sentMsgId = Number(sent?.result?.message_id || 0);
        const sentThreadId = Number(sent?.result?.message_thread_id || 0);

        // Self-Healing: Falls das Inhaltsverzeichnis-Thema gelöscht wurde und Telegram auf General zurückfiel -> neu anlegen!
        if (!recreatedTopic && (!sentMsgId || (sentThreadId !== activeThreadId))) {
          if (sentMsgId > 0) {
            await api.deleteMessage(archiveChatId, sentMsgId).catch(() => {});
          }
          const freshRes = await createDirectoryTopicFresh();
          if (!freshRes.ok) {
            return { ok: false, error: freshRes.error };
          }
          dirTopic = freshRes.topic;
          activeThreadId = Number(dirTopic.messageThreadId);
          recreatedTopic = true;
          nextMsgIds.length = 0;
          // Von vorne (Teil 0) in das neu angelegte Thema schreiben
          i = -1;
          continue;
        }
        if (sentMsgId > 0) {
          okId = sentMsgId;
          if (i === 0) firstMsgNewlySent = true;
        } else {
          completedAllParts = false;
          stopError = "Konnte Teilnachricht für Inhaltsverzeichnis nicht senden.";
          break;
        }
      }

      if (okId > 0) nextMsgIds.push(okId);
    }

    if (nextMsgIds.length === 0) {
      return {
        ok: false,
        rateLimited,
        error: stopError || "Inhaltsverzeichnis konnte nicht geschrieben werden."
      };
    }

    // Überzählige alte Teil-Nachrichten nur entfernen, wenn alle neuen Teile vollständig geschrieben wurden
    if (completedAllParts && !recreatedTopic && prevMsgIds.length > nextMsgIds.length) {
      for (let j = nextMsgIds.length; j < prevMsgIds.length; j++) {
        if (prevMsgIds[j] > 0) {
          await api.deleteMessage(archiveChatId, prevMsgIds[j]).catch(() => {});
        }
      }
    }

    // Erste Nachricht des Inhaltsverzeichnisses anpinnen (bei Neuanlage)
    const firstId = Number(nextMsgIds[0] || 0);
    if (firstId > 0 && (firstMsgNewlySent || topicNewlyCreated || recreatedTopic || Number(dirTopic.pinnedHeaderMsgId || 0) !== firstId)) {
      await api.pinChatMessage(archiveChatId, firstId, { disableNotification: true }).catch(() => {});
      if (typeof upsertArchiveTopicInD1 === "function") {
        await upsertArchiveTopicInD1(env, {
          ...dirTopic,
          messageThreadId: activeThreadId,
          pinnedHeaderMsgId: firstId,
          updatedAt: Date.now()
        }).catch(() => {});
      }
    }

    const nextMeta = {
      threadId: activeThreadId,
      msgIds: completedAllParts
        ? nextMsgIds
        : [...nextMsgIds, ...(!recreatedTopic ? prevMsgIds.slice(nextMsgIds.length) : [])],
      hash: completedAllParts ? built.contentHash : "",
      topicCount: built.totalTopics,
      totalPosted: built.totalPostedFiles,
      updatedAt: Date.now()
    };
    if (typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, metaKey, "system", nextMeta).catch(() => {});
    }

    const chatNum = String(archiveChatId).replace(/^-100/, "");
    return {
      ok: completedAllParts,
      partial: !completedAllParts,
      rateLimited,
      error: completedAllParts ? "" : stopError,
      threadId: activeThreadId,
      partsCount: nextMsgIds.length,
      topicCount: built.totalTopics,
      totalPostedFiles: built.totalPostedFiles,
      recreatedTopic,
      deepLink: chatNum && activeThreadId > 0 ? `https://t.me/c/${chatNum}/${activeThreadId}` : ""
    };
  }

  async function maybeAutoSyncArchiveDirectory(env, options = {}) {
    if (env._isCustomBotWebhook) return null;
    const defaults = typeof getHistoryArchiveDefaultsFromD1 === "function"
      ? await getHistoryArchiveDefaultsFromD1(env)
      : { autoUpdateAzIndex: true };
    if (defaults && defaults.autoUpdateAzIndex === false) return null;
    return await syncArchiveDirectoryTopic(env, {
      force: false,
      subrequestCeiling: Number(options.subrequestCeiling || 42)
    }).catch(() => null);
  }

  // =========================================================================
  // CHAT-STEUERUNG SCHRITT 1: INDEX-KANÄLE & THEMEN-ARCHIV + FORWARD-GATE
  // =========================================================================
  const HISTORY_CHAT_FORWARD_TTL_MS = 10 * 60 * 1000;
  const HISTORY_CHAT_STATE_TTL_MS = 30 * 60 * 1000;

  async function getHistoryChatAdminState(env, adminId) {
    const aid = String(adminId || "").trim();
    if (!aid) return null;
    const key = `hist_chat_state_${aid}`;
    const mem = memoryFallback.get(key);
    if (mem && typeof mem === "object" && (Date.now() - Number(mem.updatedAt || 0)) < HISTORY_CHAT_STATE_TTL_MS) {
      return mem;
    }
    if (typeof getEntityFromD1 === "function") {
      const stored = await getEntityFromD1(env, key, HISTORY_CHAT_STATE_TTL_MS, { ramTtlMs: 3000 }).catch(() => null);
      if (stored && typeof stored === "object") {
        memoryFallback.set(key, stored);
        return stored;
      }
    }
    return null;
  }

  async function saveHistoryChatAdminState(env, adminId, patch = {}) {
    const aid = String(adminId || "").trim();
    if (!aid) return null;
    const key = `hist_chat_state_${aid}`;
    const prev = (await getHistoryChatAdminState(env, aid)) || {};
    const next = {
      ...prev,
      ...patch,
      updatedAt: Date.now()
    };
    memoryFallback.set(key, next);
    if (typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, key, "system", next).catch(() => {});
    }
    return next;
  }

  async function resolveHistoryChatAdminContext(env, tgMsg, { isChannelPost = false } = {}) {
    if (!tgMsg || !tgMsg.chat?.id || env._isCustomBotWebhook) {
      return { authorized: false };
    }
    const chatId = String(tgMsg.chat.id);
    const isGroupOrChannel = isChannelPost || isGroupOrChannelChat(tgMsg.chat.id);
    const actorId = tgMsg.from?.id ? String(tgMsg.from.id) : "";
    const isAnonymousGroupAdmin = Boolean(
      isGroupOrChannel &&
      !isChannelPost &&
      (
        actorId === "1087968824" ||
        (tgMsg.sender_chat?.id && String(tgMsg.sender_chat.id) === chatId) ||
        !actorId
      )
    );

    let adminDmId = "";
    if (!isGroupOrChannel) {
      if (actorId && await isTelegramBotAdmin(env, actorId)) {
        adminDmId = actorId;
      }
    } else if (!isChannelPost && !isAnonymousGroupAdmin && actorId) {
      if (await isTelegramBotAdmin(env, actorId)) {
        adminDmId = actorId;
      }
    } else {
      adminDmId = await resolveBotAdminIdForChannelChat(env, chatId);
    }

    if (!adminDmId) {
      return { authorized: false };
    }
    return {
      authorized: true,
      adminDmId,
      isGroupOrChannel,
      isChannelPost,
      sourceChatId: chatId,
      sourceTitle: String(tgMsg.chat.title || tgMsg.chat.username || chatId),
      messageId: Number(tgMsg.message_id || 0),
      threadId: tgMsg.message_thread_id ? Number(tgMsg.message_thread_id) : undefined
    };
  }

  async function sendHistoryGroupDmFallbackNotice(env, sourceChatId, threadId, isChannelPost) {
    if (isChannelPost || !sourceChatId) return;
    const { sendMessage, deleteMessage } = tgApi(env);
    const opts = threadId ? { message_thread_id: threadId } : {};
    const sent = await sendMessage(
      sourceChatId,
      `ℹ️ *Bitte starte mich einmalig im Privat-Chat mit \`/start\`*, damit ich dir das Admin-Menü dort privat zustellen kann.`,
      opts
    );
    const ctx = typeof getActiveWorkerCtx === "function" ? getActiveWorkerCtx() : null;
    if (sent?.result?.message_id && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil((async () => {
        await new Promise(r => setTimeout(r, 10000));
        await deleteMessage(sourceChatId, sent.result.message_id).catch(() => {});
      })());
    }
  }

  function formatArchiveModeShortLabel(mode) {
    if (mode === "per_series_plus_genre") return "Je Serie + Film-Genres";
    if (mode === "compact_type") return "Kompakt";
    return "Typ + Genre";
  }

  function formatValidationChecksMarkdown(resObj) {
    if (!resObj) return "";
    const parts = [];
    if (Array.isArray(resObj.checks) && resObj.checks.length > 0) {
      parts.push(resObj.checks.map(c => `${c.ok ? "✅" : "❌"} ${escapeMd(c.label)}`).join("\n"));
    }
    if (resObj.error) {
      parts.push(`⛔ ${escapeMd(resObj.error)}`);
    }
    if (Array.isArray(resObj.warnings) && resObj.warnings.length > 0) {
      parts.push(resObj.warnings.map(w => `⚠️ ${escapeMd(w)}`).join("\n"));
    }
    return parts.join("\n");
  }

  async function resolveHistoryCanonicalChannelIdFromChat(env, rawTarget) {
    const str = String(rawTarget || "").trim();
    if (!str) return { ok: false, error: "Keine Chat-ID oder Telegram-Link angegeben." };
    const parsed = parseTelegramMessageLink(str);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    if (/^-\d{5,20}$/.test(parsed.chatId)) {
      return { ok: true, chatId: parsed.chatId, messageId: parsed.messageId || 0, title: "" };
    }
    const chatInfo = await tgApi(env).getChat(parsed.chatId, { bypassCache: true });
    if (!chatInfo.ok || !chatInfo.canonicalChatId) {
      return { ok: false, error: `Chat '${str}' konnte nicht aufgelöst werden (${chatInfo.error || "nicht erreichbar"}).` };
    }
    return {
      ok: true,
      chatId: chatInfo.canonicalChatId,
      messageId: parsed.messageId || 0,
      title: String(chatInfo.title || "")
    };
  }

  async function addHistoryProbeIndexChannelFromChat(env, rawTarget, labelHint = "") {
    const resolved = await resolveHistoryCanonicalChannelIdFromChat(env, rawTarget);
    if (!resolved.ok) return { ok: false, error: escapeMd(resolved.error) };
    const targetId = resolved.chatId;

    const [channels, archiveDefaults] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env)
    ]);
    const existingProbes = channels.filter(c => c.role === "probe_index");
    const existingArchive = channels.find(c => c.role === "archive_forum") || null;

    if (existingArchive && existingArchive.channelId === targetId) {
      return {
        ok: false,
        error: "Dieser Chat ist bereits als Sortiertes Themen-Archiv hinterlegt und darf nicht gleichzeitig ein Index-Kanal mit Auto-Löschung sein."
      };
    }

    const alreadyIdx = existingProbes.findIndex(c => c.channelId === targetId);
    if (alreadyIdx < 0 && existingProbes.length >= 3) {
      return {
        ok: false,
        error: "Es sind bereits 3 Index-Kanäle konfiguriert (Maximum). Bitte entferne zuerst einen bestehenden Index-Kanal mit `/index_del`."
      };
    }

    const check = await validateHistoryChannelAccess(env, targetId, "probe_index");
    if (!check.ok) {
      return {
        ok: false,
        error: `Rechteprüfung für Index-Kanal fehlgeschlagen:\n${formatValidationChecksMarkdown(check)}`,
        validation: check
      };
    }

    const nextProbes = existingProbes.map(c => ({
      channelId: c.channelId,
      label: c.label,
      enabled: c.enabled
    }));
    const finalLabel = String(labelHint || check.title || resolved.title || `Index-Kanal ${nextProbes.length + 1}`).trim().slice(0, 80);
    if (alreadyIdx >= 0) {
      nextProbes[alreadyIdx] = { channelId: targetId, label: finalLabel, enabled: true };
    } else {
      nextProbes.push({ channelId: targetId, label: finalLabel, enabled: true });
    }

    const saveRes = await saveHistoryIndexChannelsInD1(env, {
      probeChannels: nextProbes,
      archiveForum: existingArchive
        ? { channelId: existingArchive.channelId, label: existingArchive.label, enabled: existingArchive.enabled }
        : null,
      archiveDefaults
    });
    if (!saveRes.ok) return { ok: false, error: escapeMd(saveRes.error || "Konnte Index-Kanal nicht speichern.") };

    await updateHistoryIndexChannelVerificationInD1(env, targetId, {
      verifiedAt: Date.now(),
      caps: { ok: true, title: check.title, chatType: check.chatType, checks: check.checks },
      label: finalLabel
    });

    return {
      ok: true,
      channelId: targetId,
      title: finalLabel,
      totalProbes: nextProbes.length,
      alreadyExisted: alreadyIdx >= 0
    };
  }

  async function removeHistoryProbeIndexChannelFromChat(env, targetIdOrIndex) {
    const [channels, archiveDefaults] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env)
    ]);
    const existingProbes = channels.filter(c => c.role === "probe_index");
    const existingArchive = channels.find(c => c.role === "archive_forum") || null;

    let targetChannel = null;
    if (typeof targetIdOrIndex === "number" && Number.isInteger(targetIdOrIndex)) {
      targetChannel = existingProbes[targetIdOrIndex] || null;
    } else {
      const resolved = await resolveHistoryCanonicalChannelIdFromChat(env, String(targetIdOrIndex || ""));
      const targetId = resolved.ok ? resolved.chatId : String(targetIdOrIndex || "").trim();
      targetChannel = existingProbes.find(c => c.channelId === targetId) || null;
    }

    if (!targetChannel) {
      return { ok: false, error: "Dieser Kanal ist aktuell nicht als Index-Kanal eingetragen." };
    }

    const nextProbes = existingProbes
      .filter(c => c.channelId !== targetChannel.channelId)
      .map(c => ({ channelId: c.channelId, label: c.label, enabled: c.enabled }));

    const saveRes = await saveHistoryIndexChannelsInD1(env, {
      probeChannels: nextProbes,
      archiveForum: existingArchive
        ? { channelId: existingArchive.channelId, label: existingArchive.label, enabled: existingArchive.enabled }
        : null,
      archiveDefaults
    });
    if (!saveRes.ok) return saveRes;

    return {
      ok: true,
      removedTitle: targetChannel.label || targetChannel.channelId,
      removedId: targetChannel.channelId,
      hadPendingDeletes: Number(targetChannel.pendingDeleteCount || 0) > 0
    };
  }

  async function setHistoryArchiveForumFromChat(env, rawTarget, labelHint = "") {
    const resolved = await resolveHistoryCanonicalChannelIdFromChat(env, rawTarget);
    if (!resolved.ok) return { ok: false, error: escapeMd(resolved.error) };
    const targetId = resolved.chatId;

    const [channels, archiveDefaults] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env)
    ]);
    const existingProbes = channels.filter(c => c.role === "probe_index");

    if (existingProbes.some(c => c.channelId === targetId)) {
      return {
        ok: false,
        error: "Dieser Chat ist bereits ein Index-Kanal mit Auto-Löschung und darf nicht gleichzeitig als Themen-Archiv genutzt werden."
      };
    }

    const check = await validateHistoryChannelAccess(env, targetId, "archive_forum");
    if (!check.ok) {
      return {
        ok: false,
        error: `Rechteprüfung für Themen-Archiv fehlgeschlagen:\n${formatValidationChecksMarkdown(check)}`,
        validation: check
      };
    }

    const finalLabel = String(labelHint || check.title || resolved.title || "Sortiertes Themen-Archiv").trim().slice(0, 80);
    const saveRes = await saveHistoryIndexChannelsInD1(env, {
      probeChannels: existingProbes.map(c => ({ channelId: c.channelId, label: c.label, enabled: c.enabled })),
      archiveForum: { channelId: targetId, label: finalLabel, enabled: true },
      archiveDefaults
    });
    if (!saveRes.ok) return { ok: false, error: escapeMd(saveRes.error || "Konnte Themen-Archiv nicht speichern.") };

    await updateHistoryIndexChannelVerificationInD1(env, targetId, {
      verifiedAt: Date.now(),
      caps: { ok: true, title: check.title, isForum: check.isForum, checks: check.checks, warnings: check.warnings },
      label: finalLabel
    });

    return {
      ok: true,
      channelId: targetId,
      title: finalLabel,
      warnings: Array.isArray(check.warnings) ? check.warnings : []
    };
  }

  async function removeHistoryArchiveForumFromChat(env) {
    const [channels, archiveDefaults] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env)
    ]);
    const existingProbes = channels.filter(c => c.role === "probe_index");
    const existingArchive = channels.find(c => c.role === "archive_forum") || null;
    if (!existingArchive) {
      return { ok: false, error: "Es ist aktuell kein Sortiertes Themen-Archiv konfiguriert." };
    }
    const saveRes = await saveHistoryIndexChannelsInD1(env, {
      probeChannels: existingProbes.map(c => ({ channelId: c.channelId, label: c.label, enabled: c.enabled })),
      archiveForum: null,
      archiveDefaults
    });
    if (!saveRes.ok) return saveRes;
    return { ok: true, removedTitle: existingArchive.label || existingArchive.channelId };
  }

  async function renderHistoryConfigChatMenu(env, adminDmId, editMsgId = null, note = "") {
    const { sendMessage, editMessageText } = tgApi(env);
    const [channels, archiveDefaults, adminState] = await Promise.all([
      getHistoryIndexChannelsFromD1(env),
      getHistoryArchiveDefaultsFromD1(env),
      getHistoryChatAdminState(env, adminDmId)
    ]);
    const probes = channels.filter(c => c.role === "probe_index");
    const enabledProbes = probes.filter(p => p.enabled);
    const archiveForum = channels.find(c => c.role === "archive_forum") || null;
    const pendingDeletesTotal = probes.reduce((acc, p) => acc + Number(p.pendingDeleteCount || 0), 0);

    const activeForwardWait = Boolean(
      adminState?.awaitingForwardRole &&
      Number(adminState?.awaitingForwardExpiresAt || 0) > Date.now()
    );

    const probeLines = probes.length === 0
      ? `_Noch kein Index-Kanal eingerichtet._\n💡 Sende \`/index_add\` direkt in deinen privaten Index-Kanal oder klicke unten auf *Per Weiterleitung hinzufügen*.`
      : probes.map((p, idx) => {
          const icon = !p.enabled ? "⚪" : (p.verifiedCaps?.ok ? "✅" : (p.verifiedCaps?.ok === false ? "⛔" : "🟢"));
          const delInfo = p.pendingDeleteCount > 0 ? ` · 🧹 ${p.pendingDeleteCount} Rest-Probes` : "";
          return `${icon} *#${idx + 1} ${escapeMd(p.label || p.channelId)}*\n   \`${escapeMd(p.channelId)}\`${delInfo}`;
        }).join("\n");

    const archiveLine = archiveForum
      ? `${archiveForum.enabled ? (archiveForum.verifiedCaps?.ok === false ? "⛔" : "✅") : "⚪"} *${escapeMd(archiveForum.label || archiveForum.channelId)}*\n   \`${escapeMd(archiveForum.channelId)}\`\n   📁 *Standard:* ${escapeMd(formatArchiveModeShortLabel(archiveDefaults.topicMode))} · ${archiveDefaults.timing === "after_scan" ? "Nach Scan-Ende" : "Live"} · Pin: ${archiveDefaults.pinSeriesCard ? "AN" : "AUS"}`
      : `_Kein Themen-Archiv eingerichtet (optional)._\n💡 Sende \`/archiv_set\` direkt in deiner privaten Forum-Supergruppe oder nutze den Button unten.`;

    const forwardBanner = activeForwardWait
      ? `\n\n📨 *Weiterleitungs-Modus aktiv (${adminState.awaitingForwardRole === "archive_forum" ? "Themen-Archiv" : "Index-Kanal"}):*\n_Leite jetzt einfach eine Nachricht aus dem gewünschten Kanal weiter (oder sende hier einen t.me/c/... Link bzw. die -100... ID)._`
      : "";

    const speedInfo = enabledProbes.length > 0
      ? `~${enabledProbes.length * 15} IDs/Min (${enabledProbes.length}/3 aktiv)`
      : `0/3 aktiv`;

    const notifyStatusLine = archiveDefaults.notifyAdminDm !== false
      ? `🔔 *Admin-Hinweise (lautlos):* ✅ AN (25/50/75 %, 100 % & Fehler)`
      : `🔕 *Admin-Hinweise (lautlos):* AUS`;

    const msgText =
      `⚙️ *INDEX-KANÄLE & SORTIERTES THEMEN-ARCHIV*\n${SEP}\n` +
      `📡 *Private Index-Kanäle (Auto-Löschung):* ${speedInfo}\n${probeLines}\n\n` +
      `🗂️ *Sortiertes Themen-Archiv (optional):*\n${archiveLine}\n` +
      `${notifyStatusLine}` +
      forwardBanner +
      (note ? `\n\n${note}` : "") +
      `\n\n📌 *Chat-Befehle:* \`/index_add\`, \`/index_del\`, \`/archiv_set\`, \`/archiv_del\` (direkt im Kanal/Forum oder hier mit Link/ID).`;

    const inline_keyboard = [];
    if (activeForwardWait) {
      inline_keyboard.push([{ text: "❌ Weiterleitungs-Modus abbrechen", callback_data: "hc:cfg_fcancel" }]);
    } else {
      const addRow = [];
      if (probes.length < 3) {
        addRow.push({ text: `➕ Index per Weiterleitung (${probes.length}/3)`, callback_data: "hc:cfg_fidx" });
      }
      addRow.push({ text: archiveForum ? "🔄 Archiv neu setzen" : "🗂️ Archiv setzen", callback_data: "hc:cfg_farch" });
      inline_keyboard.push(addRow);
    }

    if (probes.length > 0) {
      inline_keyboard.push(
        probes.slice(0, 3).map((p, idx) => ({
          text: `🗑️ Index #${idx + 1}`,
          callback_data: `hc:cfg_rm:${idx}`
        }))
      );
    }
    if (archiveForum) {
      inline_keyboard.push([
        { text: `📁 ${formatArchiveModeShortLabel(archiveDefaults.topicMode)}`, callback_data: "hc:cfg_mode" },
        { text: archiveDefaults.timing === "after_scan" ? "🕒 Nach Scan" : "🕒 Live", callback_data: "hc:cfg_time" }
      ]);
      inline_keyboard.push([
        { text: archiveDefaults.pinSeriesCard ? "📌 Serien-Pin: AN" : "📌 Serien-Pin: AUS", callback_data: "hc:cfg_pin" },
        { text: archiveDefaults.autoUpdateAzIndex !== false ? "📑 Auto-Verzeichnis: AN" : "📑 Auto-Verzeichnis: AUS", callback_data: "hc:cfg_dir" }
      ]);
      inline_keyboard.push([
        { text: "🗑️ Archiv lösen", callback_data: "hc:cfg_rmarch" }
      ]);
    }

    const diagRow = [
      { text: archiveDefaults.notifyAdminDm !== false ? "🔔 Hinweise: AN" : "🔕 Hinweise: AUS", callback_data: "hc:cfg_notify" },
      { text: "🩺 Rechte prüfen", callback_data: "hc:cfg_val" }
    ];
    inline_keyboard.push(diagRow);
    if (pendingDeletesTotal > 0) {
      inline_keyboard.push([{ text: `🧹 ${pendingDeletesTotal} Rest-Probes löschen`, callback_data: "hc:cfg_delp" }]);
    }
    inline_keyboard.push([
      { text: "📋 Jobs & Archiv", callback_data: "hc:jobs" },
      { text: "🔄 Aktualisieren", callback_data: "hc:cfg_ref" },
      { text: "✖️ Schließen", callback_data: "close_bot_msg" }
    ]);

    if (editMsgId) {
      const edited = await editMessageText(adminDmId, editMsgId, msgText, { reply_markup: { inline_keyboard } });
      if (edited) return edited;
    }
    return await sendMessage(adminDmId, msgText, { reply_markup: { inline_keyboard } });
  }

  async function handleHistoryChatSetupCommand(env, tgMsg, { isChannelPost = false } = {}) {
    if (!tgMsg || !tgMsg.chat?.id || env._isCustomBotWebhook) return false;
    const rawText = String(tgMsg.text || tgMsg.caption || "").trim();
    const cmdMatch = rawText.match(/^\/(index|index_add|index_del|index_remove|archiv_set|archiv_del|archiv_remove)(?:@\w+)?(?:\s+([^\s]+))?(?:\s+(.*))?$/i);
    if (!cmdMatch) return false;

    const cmd = cmdMatch[1].toLowerCase();
    const argTarget = String(cmdMatch[2] || "").trim();
    const argExtra = String(cmdMatch[3] || "").trim();

    const adminCtx = await resolveHistoryChatAdminContext(env, tgMsg, { isChannelPost });
    if (!adminCtx.authorized) {
      // Unberechtigte Nutzer in Gruppen/Kanälen lautlos ignorieren (0 Spam, 0 D1-Writes)
      if (!isChannelPost && !isGroupOrChannelChat(tgMsg.chat.id)) {
        await tgApi(env).sendMessage(tgMsg.chat.id, "🔒 Dieser Befehl steht nur Bot-Administratoren zur Verfügung.");
      }
      return true;
    }

    let deleteWarning = "";
    if (adminCtx.isGroupOrChannel && adminCtx.messageId > 0) {
      const deleted = await tgApi(env).deleteMessage(adminCtx.sourceChatId, adminCtx.messageId).catch(() => false);
      if (!deleted) {
        deleteWarning = "\n_ℹ️ Hinweis: Befehl konnte im Quellchat nicht automatisch gelöscht werden (fehlendes Löschrecht)._";
      }
    }

    let note = "";
    if (cmd === "index") {
      await saveHistoryChatAdminState(env, adminCtx.adminDmId, { awaitingForwardRole: "", awaitingForwardExpiresAt: 0 });
    } else if (cmd === "index_add") {
      const target = argTarget || (adminCtx.isGroupOrChannel ? adminCtx.sourceChatId : "");
      if (!target) {
        await saveHistoryChatAdminState(env, adminCtx.adminDmId, {
          awaitingForwardRole: "probe_index",
          awaitingForwardExpiresAt: Date.now() + HISTORY_CHAT_FORWARD_TTL_MS
        });
        note = "📨 *Weiterleitungs-Modus gestartet:* Leite jetzt eine Nachricht aus deinem privaten Index-Kanal hierher weiter (oder sende dessen `t.me/c/...` Link bzw. `-100...` ID).";
      } else {
        await saveHistoryChatAdminState(env, adminCtx.adminDmId, { awaitingForwardRole: "", awaitingForwardExpiresAt: 0 });
        const addRes = await addHistoryProbeIndexChannelFromChat(env, target, argExtra || (adminCtx.isGroupOrChannel ? adminCtx.sourceTitle : ""));
        note = addRes.ok
          ? `✅ *Index-Kanal gespeichert:* *${escapeMd(addRes.title)}* (\`${escapeMd(addRes.channelId)}\`) — ${addRes.totalProbes}/3 aktiv.`
          : `⚠️ ${addRes.error}`;
      }
    } else if (cmd === "index_del" || cmd === "index_remove") {
      const target = argTarget || (adminCtx.isGroupOrChannel ? adminCtx.sourceChatId : "");
      if (!target) {
        note = "ℹ️ Tippe unten auf den gewünschten *🗑️ Index #…* Button oder sende `/index_del -100...` (bzw. direkt im Index-Kanal).";
      } else {
        const rmRes = await removeHistoryProbeIndexChannelFromChat(env, target);
        note = rmRes.ok
          ? (rmRes.hadPendingDeletes
              ? `⏸️ *Index-Kanal deaktiviert:* *${escapeMd(rmRes.removedTitle)}* (hat noch offene Rest-Probes zur Löschung).`
              : `🗑️ *Index-Kanal entfernt:* *${escapeMd(rmRes.removedTitle)}*.`)
          : `⚠️ ${escapeMd(rmRes.error || "Konnte Index-Kanal nicht entfernen.")}`;
      }
    } else if (cmd === "archiv_set") {
      const target = argTarget || (adminCtx.isGroupOrChannel ? adminCtx.sourceChatId : "");
      if (!target) {
        await saveHistoryChatAdminState(env, adminCtx.adminDmId, {
          awaitingForwardRole: "archive_forum",
          awaitingForwardExpiresAt: Date.now() + HISTORY_CHAT_FORWARD_TTL_MS
        });
        note = "📨 *Themen-Archiv einrichten:* Sende `/archiv_set` am einfachsten direkt in deiner privaten Forum-Supergruppe — oder füge hier deren `t.me/c/...` Link bzw. `-100...` ID ein.";
      } else {
        await saveHistoryChatAdminState(env, adminCtx.adminDmId, { awaitingForwardRole: "", awaitingForwardExpiresAt: 0 });
        const setRes = await setHistoryArchiveForumFromChat(env, target, argExtra || (adminCtx.isGroupOrChannel ? adminCtx.sourceTitle : ""));
        if (setRes.ok) {
          const wText = setRes.warnings?.length > 0 ? `\n⚠️ ${setRes.warnings.map(w => escapeMd(w)).join("\n⚠️ ")}` : "";
          note = `✅ *Sortiertes Themen-Archiv gesetzt:* *${escapeMd(setRes.title)}* (\`${escapeMd(setRes.channelId)}\`).${wText}`;
        } else {
          note = `⚠️ ${setRes.error}`;
        }
      }
    } else if (cmd === "archiv_del" || cmd === "archiv_remove") {
      const rmRes = await removeHistoryArchiveForumFromChat(env);
      note = rmRes.ok
        ? `🗑️ *Themen-Archiv gelöst:* *${escapeMd(rmRes.removedTitle)}* (bestehende Posts in Telegram bleiben unberührt).`
        : `⚠️ ${escapeMd(rmRes.error || "Konnte Themen-Archiv nicht entfernen.")}`;
    }

    const dmRes = await renderHistoryConfigChatMenu(env, adminCtx.adminDmId, null, `${note}${deleteWarning}`.trim());
    if (!dmRes || !dmRes.ok) {
      await sendHistoryGroupDmFallbackNotice(env, adminCtx.sourceChatId, adminCtx.threadId, isChannelPost);
    }
    return true;
  }

  // Forward-Vorrang im Privat-Chat (VOR handleIncomingMediaOrJson!):
  // Fängt weitergeleitete Videos/Texte oder Links ab, wenn der Admin im Setup- oder Scan-Weiterleitungsmodus ist (0 Extra-D1-Reads für normale Nutzer!).
  async function handleHistoryChatForwardInput(env, message) {
    if (!message || !message.chat?.id || env._isCustomBotWebhook) return false;
    if (isGroupOrChannelChat(message.chat.id)) return false;
    const rawText = String(message.text || message.caption || "").trim();
    if (rawText.startsWith("/")) return false;

    const isForwarded = Boolean(
      message.forward_origin ||
      message.forward_from_chat ||
      message.forward_from ||
      message.forward_sender_name
    );
    const firstToken = rawText ? rawText.split(/\s+/)[0] : "";
    const restTokens = rawText ? rawText.slice(firstToken.length).trim() : "";
    const looksLikeTargetInput = Boolean(
      firstToken &&
      (/^-100\d{5,20}$/.test(firstToken) || /(?:t\.me|telegram\.me)\//i.test(firstToken) || /^@[A-Za-z0-9_]{4,64}$/.test(firstToken))
    );
    if (!isForwarded && !looksLikeTargetInput) return false;

    const adminId = message.from?.id ? String(message.from.id) : "";
    if (!adminId || !(await isTelegramBotAdmin(env, adminId))) return false;

    const state = await getHistoryChatAdminState(env, adminId);
    const role = String(state?.awaitingForwardRole || "");
    if (!role || Number(state?.awaitingForwardExpiresAt || 0) <= Date.now()) {
      return false;
    }

    let extractedChatId = "";
    let extractedTitle = "";
    let extractedMsgId = 0;
    let privacyHiddenGroup = false;

    if (isForwarded) {
      const origin = message.forward_origin || null;
      if (origin && origin.type === "channel" && origin.chat?.id) {
        extractedChatId = String(origin.chat.id);
        extractedTitle = String(origin.chat.title || origin.chat.username || "");
        extractedMsgId = Number(origin.message_id || message.forward_from_message_id || 0);
      } else if (origin && origin.type === "chat" && origin.sender_chat?.id) {
        extractedChatId = String(origin.sender_chat.id);
        extractedTitle = String(origin.sender_chat.title || origin.sender_chat.username || "");
        extractedMsgId = Number(message.forward_from_message_id || 0);
      } else if (message.forward_from_chat?.id) {
        extractedChatId = String(message.forward_from_chat.id);
        extractedTitle = String(message.forward_from_chat.title || message.forward_from_chat.username || "");
        extractedMsgId = Number(message.forward_from_message_id || 0);
      } else {
        privacyHiddenGroup = true;
      }
    } else if (looksLikeTargetInput) {
      extractedChatId = firstToken;
    }

    if (privacyHiddenGroup || !extractedChatId) {
      const targetCmd = role === "archive_forum" ? "/archiv_set" : (role === "scan_source" ? "/scan" : "/index_add");
      const privacyHint =
        `ℹ️ *Telegram verbirgt bei normalen Gruppen-Weiterleitungen die Gruppen-ID.*\n` +
        `Sende stattdessen einfach \`${targetCmd}\` direkt in der gewünschten Gruppe/Forum-Supergruppe *oder* füge hier einen Nachrichten-Link (\`https://t.me/c/.../123\`) ein.`;
      if (role === "scan_source") {
        await tgApi(env).sendMessage(adminId, privacyHint, {
          reply_markup: { inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: "hc:d_cancel" }, { text: "📋 Laufende Jobs", callback_data: "hc:jobs" }]] }
        });
      } else {
        await renderHistoryConfigChatMenu(env, adminId, null, privacyHint);
      }
      return true;
    }

    await saveHistoryChatAdminState(env, adminId, { awaitingForwardRole: "", awaitingForwardExpiresAt: 0 });

    if (role === "probe_index") {
      const addRes = await addHistoryProbeIndexChannelFromChat(env, extractedChatId, extractedTitle);
      const note = addRes.ok
        ? `✅ *Index-Kanal per Weiterleitung hinzugefügt:* *${escapeMd(addRes.title)}* (\`${escapeMd(addRes.channelId)}\`) — ${addRes.totalProbes}/3 aktiv.`
        : `⚠️ ${addRes.error}`;
      await renderHistoryConfigChatMenu(env, adminId, null, note);
      return true;
    }

    if (role === "archive_forum") {
      const setRes = await setHistoryArchiveForumFromChat(env, extractedChatId, extractedTitle);
      const wText = setRes.ok && setRes.warnings?.length > 0 ? `\n⚠️ ${setRes.warnings.map(w => escapeMd(w)).join("\n⚠️ ")}` : "";
      const note = setRes.ok
        ? `✅ *Sortiertes Themen-Archiv gesetzt:* *${escapeMd(setRes.title)}* (\`${escapeMd(setRes.channelId)}\`).${wText}`
        : `⚠️ ${setRes.error}`;
      await renderHistoryConfigChatMenu(env, adminId, null, note);
      return true;
    }

    if (role === "scan_source") {
      await openHistoryScanDraftForAdmin(env, adminId, {
        rawTarget: extractedChatId,
        titleHint: extractedTitle,
        detectedEndId: extractedMsgId,
        rangeArg: isForwarded ? "" : restTokens,
        preferArchive: Boolean(state?.awaitingScanPreferArchive)
      });
      return true;
    }

    return false;
  }
