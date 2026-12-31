  // --- Haupt-Router für Telegram Webhook Updates ---
  async function handleUpdate(env, update) {
    const { sendMessage, sendEphemeralGroupOrPrivateNotice, editMessageText, answerCallbackQuery, deleteMessage, editMessageReplyMarkup, editInlineMessageText, getChatMember } = tgApi(env);
    const activeSessionChatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id || update?.callback_query?.from?.id || null;
    const incomingThreadChatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id ?? null;
    const incomingThreadId = update?.message?.message_thread_id ?? update?.callback_query?.message?.message_thread_id ?? null;
    if (incomingThreadChatId !== null && incomingThreadChatId !== undefined) {
      if (incomingThreadId) {
        setActiveChatThreadId(incomingThreadChatId, incomingThreadId);
      } else {
        clearActiveChatThreadId(incomingThreadChatId);
      }
    }

    try {
      // 0. Inline-Queries (für Gruppen & Kanäle: @BotName Suchbegriff / @BotName f / @BotName s)
      if (update.inline_query) {
        await handleInlineQuery(env, update.inline_query);
        return;
      }

      // 0b. Kanal-Beiträge (channel_post): Opt-in Befehle (/ingest_on/off/status/flush) + High-Volume Staging-Inbox (1 D1-INSERT) + passive tg_export_ Ernte
      if (update.channel_post && !env._isCustomBotWebhook) {
        const chPost = update.channel_post;
        const chId = chPost.chat?.id;
        const handledCmd = await handleAutoIngestCommand(env, chPost, { isChannelPost: true });
        if (handledCmd) return;
        const handledHistCmd = await handleHistoryChatSetupCommand(env, chPost, { isChannelPost: true });
        if (handledHistCmd) return;
        const handledScanCmd = await handleHistoryScanAndJobsCommand(env, chPost, { isChannelPost: true });
        if (handledScanCmd) return;
        const stagedRes = await stageGroupOrChannelMessageIfEnabled(env, chPost);
        // Passive tg_export_ Ernte nur für NICHT aktivierte Kanäle (spart bei 500-Video-Drops 1.000 unnötige D1-UPDATEs!)
        if (!stagedRes?.enabled) {
          const chDocName = String(chPost.document?.file_name || "").trim();
          const chDocMime = String(chPost.document?.mime_type || "").toLowerCase();
          const chIsVideoDoc = Boolean(chPost.document && (/^video\//i.test(chDocMime) || /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|mk3d)$/i.test(chDocName)));
          const chMedia = chPost.video || (chIsVideoDoc ? chPost.document : null);
          if (chId && Number(chId) < 0 && chPost.message_id && chMedia?.file_id) {
            const rawChannelId = String(chId).replace(/^-100/, "").replace(/^-/, "");
            const candidateExportId = `tg_export_${rawChannelId}_${chPost.message_id}`;
            await replaceExportFileIdInD1(env, candidateExportId, chMedia.file_id, chMedia.file_unique_id || null);
          }
        }
        return;
      }

      // 1. Eingehende Nachrichten (Text, Video oder JSON-Dokument)
      if (update.message) {
        const message = update.message;

        // WICHTIG: Der Bot darf NIEMALS auf seine eigenen (oder fremde) Inline-Nachrichten antworten!
        if (message.via_bot) {
          return;
        }

        registerChatType(message.chat);
        const chatId = message.chat.id;
        const isGroupChat = isGroupOrChannelChat(chatId);

        // Wenn in einer NICHT für Auto-Ingest aktivierten Gruppe auf eine alte Video-Nachricht geantwortet wird (z.B. /id), ernte deren file_id!
        // (In aktivierten Auto-Ingest-Gruppen spart das 2 D1-Writes pro Antwort/Untertitel-Reply!)
        const repliedDoc = message.reply_to_message?.document || null;
        const repliedVideo = message.reply_to_message?.video || (repliedDoc && (/^video\//i.test(repliedDoc.mime_type || "") || /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|mk3d)$/i.test(String(repliedDoc.file_name || ""))) ? repliedDoc : null);
        if (!env._isCustomBotWebhook && repliedVideo && repliedVideo.file_id && Number(chatId) < 0 && message.reply_to_message?.message_id) {
          const skipExportHarvest = await isAutoIngestChatEnabled(env, chatId);
          if (!skipExportHarvest) {
            const rawChannelId = String(chatId).replace(/^-100/, "").replace(/^-/, "");
            const exportKey = `tg_export_${rawChannelId}_${message.reply_to_message.message_id}`;
            await replaceExportFileIdInD1(env, exportKey, repliedVideo.file_id, repliedVideo.file_unique_id || null);
          }
        }

        // Opt-in Befehle (/ingest_on, /ingest_off, /ingest_status, /ingest_flush) für Gruppen & Privat-Chat
        if (await handleAutoIngestCommand(env, message, { isChannelPost: false })) {
          return;
        }
        // History-Index- & Themen-Archiv-Setup-Befehle (/index, /index_add, /index_del, /archiv_set, /archiv_del)
        if (await handleHistoryChatSetupCommand(env, message, { isChannelPost: false })) {
          return;
        }
        // Interaktiver Scan-Start & Job-/Archiv-Steuerung (/scan, /archiv, /jobs, /archiv_status)
        if (await handleHistoryScanAndJobsCommand(env, message, { isChannelPost: false })) {
          return;
        }
        // Forward-Gate im Admin-Privat-Chat VOR dem Video-Upload (fängt weitergeleitete Kanal-Videos im Setup-Modus sicher ab!)
        if (!isGroupChat && await handleHistoryChatForwardInput(env, message)) {
          return;
        }

        // Prüfe zuerst auf eingehende Videodateien, Untertitel oder .json-Titeldateien
        if (message.video || message.document) {
          const handledMedia = await handleIncomingMediaOrJson(env, message);
          if (handledMedia) return;
        }

        const text = (message.text || "").trim();

        // GRUPPEN-SCHUTZ & ZERO-WASTE FAST-EXIT (essentiell bei deaktiviertem Privacy Mode!):
        // In Gruppen nur Slash-Befehle oder direkte Antworten auf Bot-Prompts weiterverarbeiten;
        // reguläre Gruppen-Nachrichten, Poster, Smalltalk, Sticker & Join-Events erzeugen 0 Session-/Prompt-D1-Calls & 0 Gruppen-Spam!
        if (isGroupChat) {
          const rawGroupText = String(message.text || message.caption || "").trim();
          const isSlashCmd = /^\/[a-z0-9_]+(?:@\w+)?(?:\s|$)/i.test(rawGroupText);
          if (!isSlashCmd) {
            if (!env._isCustomBotWebhook && (message.photo || rawGroupText.length >= 4)) {
              await stageGroupOrChannelMessageIfEnabled(env, message);
            }
            // Nur durchlassen, wenn jemand direkt auf eine Bot-Prompt-Nachricht antwortet
            if (!text || !message.reply_to_message?.from?.is_bot) {
              return;
            }
          }
        }

        // /id oder /chatid Befehl: Zeigt sofort Chat-ID, Topic/Thread-ID (inkl. Private-Chat-Topics Bot API 9.3/10.5) & Quellgruppen-ID
        if (/^\/(?:id|chatid|groupid)(?:@\w+)?$/i.test(text)) {
          const threadId = parseValidTelegramThreadId(message.message_thread_id);
          const isPrivateTopic = Boolean(threadId && message.chat?.type === "private");
          const rawChannelNum = String(chatId).replace(/^-100/, "").replace(/^-/, "");
          const topicLabel = isPrivateTopic
            ? `🧵 *Private-Chat-Topic ID (Bot API 9.3/10.5):* \`${threadId}\`\n✅ *Thread-Routing:* Antworten & Medien bleiben automatisch in diesem Topic.\n`
            : (threadId ? `🧵 *Forum-Topic / Thread-ID:* \`${threadId}\`\n✅ *Thread-Routing:* Antworten & Medien bleiben automatisch in diesem Topic.\n` : "");
          const idInfoText =
            `🆔 *TELEGRAM CHAT- & TOPIC-ID DIAGNOSE*\n${SEP}\n` +
            `💬 *Chat-Name:* \`${escapeMd(message.chat.title || message.chat.first_name || "Privat-Chat")}\`\n` +
            `📌 *Ziel- / Gruppen Chat-ID:* \`${chatId}\`\n` +
            topicLabel +
            (Number(chatId) < 0 ? `📦 *result.json Channel-ID:* \`${rawChannelNum}\` (Bridge: \`${chatId}\`)\n` : "") +
            (repliedVideo?.file_id ? `🎞️ *Geerntete Video File-ID (in D1 gespeichert!):*\n\`${repliedVideo.file_id}\`\n` : "") +
            `\n💡 *Tipp:* Kopiere \`${chatId}\`${threadId ? ` (Topic: \`${threadId}\`)` : ""} und füge sie in der **Mini-App ▸ Film-Modal oder ⚙️ Einstellungen** unter **👥 Eigene Ziel-Gruppe** oder **📦 Quellgruppe** ein!`;
          await sendMessage(chatId, idInfoText, threadId ? { message_thread_id: threadId } : {});
          return;
        }

        // /themen oder /topics Befehl: Interaktives Themen-Routing-Menü (Bot API 9.3–10.5)
        if (/^\/(?:themen|topics)(?:@\w+)?$/i.test(text)) {
          await showTopicsManagerMenu(env, chatId, null);
          return;
        }

        // In Gruppen/Supergruppen merken wir uns, wer den aktuellen Befehl eingegeben hat (Session-Owner)
        if (isGroupOrChannelChat(chatId) && message.from?.id) {
          const sess = await getUserSession(env, chatId);
          if (sess.sessionOwnerId !== message.from.id) {
            sess.sessionOwnerId = message.from.id;
            sess._dirty = true;
          }
          memoryFallback.set(`group_owner_${chatId}`, message.from.id);
        }

        const promptState = await getUserPromptState(env, chatId);
        if (promptState && promptState.msgId) {
          await deleteMessage(chatId, promptState.msgId);
          await clearUserPromptState(env, chatId);
        }

        // Wenn /start tact_... oder /start fdesc_... aus der Detailkarte angetippt wurde,
        // darf die Detailkarte (activeMenuId) NICHT gelöscht werden!
        const isOverlayStart = /^\/start(?:@\w+)?\s+(?:tact_|fdesc_)/i.test(text);

        await clearExtraMessage(env, chatId, deleteMessage);

        if (!isOverlayStart) {
          const activeMenuId = await getActiveMenu(env, chatId);
          if (activeMenuId) {
            await deleteMessage(chatId, activeMenuId);
            await clearActiveMenu(env, chatId);
          }
        }

        // /restart (oder /reset, /neustart): Löscht alle temporären Bot- & Nutzer-Nachrichten (außer gespeicherte Karten) und startet komplett neu
        if (/^\/(?:restart|reset|neustart)(?:@\w+)?$/i.test(text)) {
          await deleteMessage(chatId, message.message_id);
          await clearAllTempMessages(env, chatId, deleteMessage);
          await clearOriginSession(env, chatId);
          await clearActiveMenu(env, chatId);
          await clearUserPromptState(env, chatId);
          await clearExtraMessage(env, chatId, deleteMessage);
          memoryFallback.delete(`active_list_ctx_${chatId}`);
          const sess = await getUserSession(env, chatId);
          sess.searchState = null;
          sess._dirty = true;
          await saveWishlistViewState(env, chatId, { currentFolderId: "root", searchQuery: "", page: 1 });
          await initialMenu(env, chatId, message.chat.first_name);
          return;
        }

        // /zurück (oder /zurueck, /back, "zurück"): Bringt den Nutzer immer einen Schritt zurück
        if (/^(?:\/(?:zurück|zurueck|back)(?:@\w+)?|zurück|zurueck)$/i.test(text)) {
          await deleteMessage(chatId, message.message_id);
          await handleBackNavigation(env, chatId, message.chat.first_name);
          return;
        }

        // GEHEIMES ADMIN-PANEL: /stats xyz (nur für autorisierte Admins über den Haupt-Bot)
        if (text.toLowerCase() === ADMIN_SECRET_COMMAND) {
          await deleteMessage(chatId, message.message_id);
          const canOpenAdmin = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
            ? await isTelegramBotAdmin(env, message.from?.id || chatId)
            : false;
          if (!canOpenAdmin) {
            await sendEphemeralGroupOrPrivateNotice(chatId, message.from?.id, `🔒 *Zugriff verweigert:* Das Admin-Panel ist nur für autorisierte Administratoren freigeschaltet.`);
            return;
          }
          await showAdminStatsPanel(env, chatId);
          return;
        }

        // Spezielle Prompt-Modi verarbeiten (Nutzer-Eingaben sofort löschen, damit der Chat clean bleibt)
        if (promptState && !text.startsWith("/")) {
          await deleteMessage(chatId, message.message_id);
          if (promptState.mode === "new_folder_and_save") {
            const { typeCode, itemId } = promptState.meta || {};
            const folder = await createCustomFolder(env, chatId, text);
            if (typeCode && itemId) {
              await fetchAndSaveById(env, chatId, typeCode, itemId, folder.id);
            }
            await saveWishlistViewState(env, chatId, { currentFolderId: folder.id, page: 1 });
            await displaySavedList(env, chatId);
            return;
          }
          if (promptState.mode === "new_folder_only") {
            await createCustomFolder(env, chatId, text);
            await displaySavedList(env, chatId);
            return;
          }
          if (promptState.mode === "rename_folder") {
            const { folderId, unlink } = promptState.meta || {};
            const folders = await getFolders(env, chatId);
            const target = folders.find(f => f.id === folderId);
            if (target) {
              target.name = text.slice(0, 45);
              if (unlink) {
                target.linked = false;
                target.type = "custom";
                target.tmdbRefId = null;
              }
              await saveFolders(env, chatId, folders);
            }
            await displaySavedList(env, chatId);
            return;
          }
          if (promptState.mode === "search_folder_for_save") {
            const { typeCode, itemId } = promptState.meta || {};
            await showSaveDestinationMenu(env, chatId, typeCode, itemId, null, text);
            return;
          }
          if (promptState.mode === "wl_search") {
            await saveWishlistViewState(env, chatId, { searchQuery: text.slice(0, 60), page: 1 });
            await displaySavedList(env, chatId);
            return;
          }
          if (promptState.mode === "bcol_search") {
            await showCollectionsBrowser(env, chatId, 1, text.slice(0, 80), null);
            return;
          }
        }

        // 6-stelliger Web-/Smart-TV-Login-Code direkt im privaten Haupt-Bot-Chat eingegeben (z.B. "482915" oder "482 915")
        const sixDigitMatch = (!env._isCustomBotWebhook && !isGroupOrChannelChat(chatId))
          ? text.trim().match(/^(\d{3})\s*(\d{3})$/)
          : null;
        if (sixDigitMatch) {
          const cleanCode = `${sixDigitMatch[1]}${sixDigitMatch[2]}`;
          const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
          let mappedChallengeId = null;
          if (hasD1 && typeof getEntityFromD1 === "function") {
            const d1CodeObj = await getEntityFromD1(env, `webauth_code_${cleanCode}`, 360000, { bypassMemoryCache: true }).catch(() => null);
            if (d1CodeObj) mappedChallengeId = typeof d1CodeObj === "string" ? d1CodeObj : d1CodeObj.challengeId;
          } else if (!hasD1) {
            mappedChallengeId = await kvCachedGetRaw(env, `webauth_code_${cleanCode}`, "MOVIE_SAVED", { bypassMemoryCache: true }).catch(() => null);
            if (!mappedChallengeId) {
              mappedChallengeId = memoryFallback.get(`webauth_code_${cleanCode}`);
            }
          }
          if (mappedChallengeId) {
            const cId = String(mappedChallengeId).replace(/^"|"$/g, "").trim();
            let challengeObj = null;
            if (hasD1 && typeof getEntityFromD1 === "function") {
              challengeObj = await getEntityFromD1(env, `webauth_id_${cId}`, 360000, { bypassMemoryCache: true }).catch(() => null);
            } else if (!hasD1) {
              const raw = await kvCachedGetRaw(env, `webauth_id_${cId}`, "MOVIE_SAVED", { bypassMemoryCache: true }).catch(() => null);
              if (raw) { try { challengeObj = JSON.parse(raw); } catch (e) {} }
              if (!challengeObj) {
                challengeObj = memoryFallback.get(`webauth_id_${cId}`);
              }
            }
            if (challengeObj && challengeObj.status === "pending" && Date.now() <= Number(challengeObj.expiresAt || 0)) {
              challengeObj.status = "confirmed";
              challengeObj.user = {
                id: Number(message.from?.id || chatId),
                first_name: String(message.from?.first_name || message.from?.username || "Filmfreund"),
                last_name: String(message.from?.last_name || ""),
                username: String(message.from?.username || "")
              };
              let persistOk = false;
              try {
                if (hasD1 && typeof ensureD1Schema === "function") {
                  const db = await ensureD1Schema(env);
                  if (db) {
                    const encChallengeJson = await d1EncryptAtRestJson(env, challengeObj, "entity_cache.data_json");
                    await db.batch([
                      db.prepare("INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?1, 'webauth', ?2, ?3)")
                        .bind(`webauth_id_${cId}`, encChallengeJson, Date.now()),
                      db.prepare("DELETE FROM entity_cache WHERE cache_key = ?1").bind(`webauth_code_${cleanCode}`)
                    ]);
                    persistOk = true;
                  }
                } else {
                  await kvStageWrite(env, `webauth_id_${cId}`, challengeObj, { bindingName: "MOVIE_SAVED", expirationTtl: 300, periodicOnly: false, flushNow: true });
                  await kvStageDelete(env, `webauth_code_${cleanCode}`, "MOVIE_SAVED").catch(() => {});
                  persistOk = true;
                }
              } catch (_e) {}
              if (persistOk) {
                memoryFallback.set(`webauth_id_${cId}`, challengeObj);
                memoryFallback.delete(`webauth_code_${cleanCode}`);
                memoryFallback.delete(`d1_entity_webauth_id_${cId}`);
                memoryFallback.delete(`d1_entity_webauth_code_${cleanCode}`);
                await deleteMessage(chatId, message.message_id);
                await sendMessage(chatId, `✅ *6-stelliger Login-Code (${cleanCode}) bestätigt!*\nDein Browser / Smart-TV wird jetzt automatisch in der Mediathek Mini-App angemeldet.`);
              } else {
                await sendMessage(chatId, `⚠️ *Login-Bestätigung konnte gerade nicht gespeichert werden.*\nBitte versuche es in wenigen Sekunden erneut.`);
              }
              return;
            }
          }
        }

        // /info, /Info, /help oder /hilfe Befehl -> Zeigt die komplette Befehls- & Icon-Übersicht
        if (/^\/(?:info|help|hilfe)(?:@\w+)?$/i.test(text)) {
          await deleteMessage(chatId, message.message_id);
          await showBotInfoPost(env, chatId, null);
          return;
        }

        // /start und alle klickbaren TextLink-Aktionen (?start=...)
        if (text.startsWith("/start")) {
          const startParam = text.replace(/^\/start(?:@\w+)?/i, "").trim();

          // Phase C1 Self-Healing: Sobald der Nutzer den Bot im 1:1-Chat startet, started_bots_mask sofort wieder freischalten (0 Klartext-chat_id in D1)
          if (!isGroupChat && message.chat?.type === "private" && !env?._isCustomBotWebhook && typeof tpV14MarkDeliveryBotStartedForTelegramUser === "function") {
            await tpV14MarkDeliveryBotStartedForTelegramUser(env, message.from?.id || chatId, 0);
          }

          // WICHTIG: Wenn ein Deep-Link / TextLink im Bot angeklickt wurde, den "/start ..." Befehl sofort aus dem Chat löschen!
          const isPrivateTopicRootMsg = Boolean(
            message.chat?.type === "private" &&
            message.message_thread_id &&
            Number(message.message_id) === Number(message.message_thread_id)
          );
          if (!isPrivateTopicRootMsg) {
            await deleteMessage(chatId, message.message_id);
          }

          if (startParam.toLowerCase() === "play" && !isGroupChat) {
            await sendMessage(
              chatId,
              `✅ *Bot-Chat für Stream-Zustellung aktiviert!*\nDu kannst jetzt direkt zu TelePort zurückkehren — die Wiedergabe startet automatisch.`
            );
            return;
          }

          if (startParam.startsWith("webauth_")) {
            if (env._isCustomBotWebhook || isGroupOrChannelChat(chatId)) {
              await sendEphemeralGroupOrPrivateNotice(chatId, message.from?.id, `🔒 *Web-Login-Bestätigung ist nur im privaten Chat mit dem Haupt-Bot möglich.*`);
              return;
            }
            const cId = startParam.replace(/^webauth_/i, "").trim();
            const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
            let challengeObj = null;
            if (hasD1 && typeof getEntityFromD1 === "function") {
              challengeObj = await getEntityFromD1(env, `webauth_id_${cId}`, 360000, { bypassMemoryCache: true }).catch(() => null);
            } else if (!hasD1) {
              const raw = await kvCachedGetRaw(env, `webauth_id_${cId}`, "MOVIE_SAVED", { bypassMemoryCache: true }).catch(() => null);
              if (raw) { try { challengeObj = JSON.parse(raw); } catch (e) {} }
              if (!challengeObj) {
                challengeObj = memoryFallback.get(`webauth_id_${cId}`);
              }
            }
            if (challengeObj && challengeObj.status === "pending" && Date.now() <= Number(challengeObj.expiresAt || 0)) {
              challengeObj.status = "confirmed";
              challengeObj.user = {
                id: Number(message.from?.id || chatId),
                first_name: String(message.from?.first_name || message.from?.username || "Filmfreund"),
                last_name: String(message.from?.last_name || ""),
                username: String(message.from?.username || "")
              };
              let persistOk = false;
              try {
                if (hasD1 && typeof ensureD1Schema === "function") {
                  const db = await ensureD1Schema(env);
                  if (db) {
                    const encChallengeJson = await d1EncryptAtRestJson(env, challengeObj, "entity_cache.data_json");
                    const stmts = [
                      db.prepare("INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?1, 'webauth', ?2, ?3)")
                        .bind(`webauth_id_${cId}`, encChallengeJson, Date.now())
                    ];
                    if (challengeObj.code) {
                      stmts.push(db.prepare("DELETE FROM entity_cache WHERE cache_key = ?1").bind(`webauth_code_${challengeObj.code}`));
                    }
                    await db.batch(stmts);
                    persistOk = true;
                  }
                } else {
                  await kvStageWrite(env, `webauth_id_${cId}`, challengeObj, { bindingName: "MOVIE_SAVED", expirationTtl: 300, periodicOnly: false, flushNow: true });
                  if (challengeObj.code) {
                    await kvStageDelete(env, `webauth_code_${challengeObj.code}`, "MOVIE_SAVED").catch(() => {});
                  }
                  persistOk = true;
                }
              } catch (_e) {}
              if (persistOk) {
                memoryFallback.set(`webauth_id_${cId}`, challengeObj);
                memoryFallback.delete(`d1_entity_webauth_id_${cId}`);
                if (challengeObj.code) {
                  memoryFallback.delete(`webauth_code_${challengeObj.code}`);
                  memoryFallback.delete(`d1_entity_webauth_code_${challengeObj.code}`);
                }
                await sendMessage(chatId, `✅ *Web- & Smart-TV-Login erfolgreich bestätigt!*\nDu bist jetzt in deiner Mediathek Mini-App angemeldet und kannst zum Browser / Smart-TV zurückkehren.`);
              } else {
                await sendMessage(chatId, `⚠️ *Login-Bestätigung konnte gerade nicht gespeichert werden.*\nBitte tippe in wenigen Sekunden erneut auf den Link.`);
              }
            } else {
              await sendMessage(chatId, `⌛ *Dieser Login-Link wurde bereits verwendet oder ist abgelaufen.*\nBitte fordere im Login-Fenster der Mini-App einen neuen Code an.`);
            }
            return;
          }

          if (startParam === "info") {
            await showBotInfoPost(env, chatId, null);
            return;
          }

          // Universelle Lupe [🔍] -> "Wie möchtest du suchen?" für Filme/Serien, Filmreihen, Universen & Episoden
          if (startParam.startsWith("ws_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            await showUniversalWhereToSearchMenu(env, chatId, { kind: "item", typeCode, itemId }, null);
            return;
          }
          if (startParam.startsWith("wscol_")) {
            const colId = startParam.replace("wscol_", "");
            await showUniversalWhereToSearchMenu(env, chatId, { kind: "col", colId }, null);
            return;
          }
          if (startParam.startsWith("wsuni_")) {
            const uniKey = startParam.replace("wsuni_", "");
            await showUniversalWhereToSearchMenu(env, chatId, { kind: "uni", uniKey }, null);
            return;
          }
          if (startParam.startsWith("wsep_")) {
            const parts = startParam.split("_");
            await showUniversalWhereToSearchMenu(env, chatId, {
              kind: "ep",
              seriesId: parts[1],
              seasonNumber: Number.isFinite(parseInt(parts[2], 10)) && parseInt(parts[2], 10) >= 0 ? parseInt(parts[2], 10) : 1,
              episodeNumber: parseInt(parts[3], 10) || 1
            }, null);
            return;
          }

          // 2-Klick-Aktionsmenü beim Antippen des Titels (nur Schließen-Button!)
          if (startParam.startsWith("tact_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            await showTitleActionMenu(env, chatId, typeCode, itemId);
            return;
          }

          // Teilen-Button [📤] (Nicht-Inline): Erzeugt sauberen Empfehlungs-Post mit Telegraph-Titellink & Bot-Textlink
          if (startParam.startsWith("sh_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            await showSharePostOverlay(env, chatId, typeCode, itemId);
            return;
          }

          // Klickbares "📖 Komplett lesen" direkt neben "🧐 Beschreibung:" im Text
          if (startParam.startsWith("fdesc_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            await sendFullDescriptionOverlay(env, chatId, typeCode, itemId, null);
            return;
          }

          // Klickbares "✨ Ähnliche Titel" direkt im Post verankert: sim_TYPE_ID
          if (startParam.startsWith("sim_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            await executeSimilarSearch(env, chatId, typeCode, itemId, false, null, null);
            return;
          }

          // Klickbares Erscheinungsjahr in der Detailansicht: yr_TYPE_YEAR_ITEMID
          if (startParam.startsWith("yr_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const year = parts[2] || "2024";
            const originId = parts[3] || "";
            await showYearActionMenu(env, chatId, year, typeCode, originId, null);
            return;
          }

          // Klickbares Studio / Streaming-Plattform / Land / FSK / Top-Bewertet aus der Detailkarte
          if (startParam.startsWith("stu_")) {
            const parts = startParam.split("_");
            const originId = parts.length >= 4 ? (parts[parts.length - 1] || "") : "";
            const typeCode = parts.length >= 3 && parts[parts.length - 2] === "s" ? "s" : "m";
            const companyId = parts.slice(1, parts.length >= 4 ? -2 : undefined).join("_");
            if (companyId) {
              await showFacetBrowseList(env, chatId, "studio", companyId, typeCode, 1, originId, null);
              return;
            }
          }
          if (startParam.startsWith("plat_")) {
            const parts = startParam.split("_");
            const originId = parts.length >= 4 ? (parts[parts.length - 1] || "") : "";
            const typeCode = parts.length >= 3 && parts[parts.length - 2] === "s" ? "s" : "m";
            const platKey = parts.slice(1, parts.length >= 4 ? -2 : undefined).join("_");
            if (platKey) {
              await showFacetBrowseList(env, chatId, "platform", platKey, typeCode, 1, originId, null);
              return;
            }
          }
          if (startParam.startsWith("ctry_")) {
            const parts = startParam.split("_");
            const isoCode = String(parts[1] || "").toUpperCase();
            const typeCode = parts[2] === "s" ? "s" : "m";
            const originId = parts[3] || "";
            if (isoCode) {
              await showFacetBrowseList(env, chatId, "country", isoCode, typeCode, 1, originId, null);
              return;
            }
          }
          if (startParam.startsWith("fskf_")) {
            const parts = startParam.split("_");
            const cert = parts[1] || "12";
            const typeCode = parts[2] === "s" ? "s" : "m";
            const originId = parts[3] || "";
            await showFacetBrowseList(env, chatId, "fsk", cert, typeCode, 1, originId, null);
            return;
          }
          if (startParam.startsWith("gtop_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] === "s" ? "s" : "m";
            const genreId = parts[2] || "all";
            await showGenreBrowseList(env, chatId, typeCode, genreId, "top", 1, null);
            return;
          }

          // Serien-Episodenliste öffnen: ep_SERIESID_SEASON_VIEWMODE_PAGE
          if (startParam.startsWith("ep_")) {
            const parts = startParam.split("_");
            const seriesId = parts[1];
            const parsedSeasonNum = parseInt(parts[2], 10);
            const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
            const viewMode = parts[3] || "all";
            const pageNum = parseInt(parts[4], 10) || 1;
            await showSeriesEpisodes(env, chatId, seriesId, seasonNum, viewMode, pageNum, null);
            return;
          }

          // Einzelne Episode per TextLink speichern/entfernen: epsv_SERIESID_SEASON_EPISODE_PAGE
          if (startParam.startsWith("epsv_")) {
            const parts = startParam.split("_");
            const seriesId = parts[1];
            const parsedSeasonNum = parseInt(parts[2], 10);
            const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
            const epNum = parseInt(parts[3], 10) || 1;
            const explicitPage = parseInt(parts[4], 10) || 0;
            const res = await saveEpisodeById(env, chatId, seriesId, seasonNum, epNum);
            const listCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
            const viewMode = listCtx?.viewMode || "all";
            const pageNum = explicitPage || listCtx?.page || 1;
            const flash = res.saved
              ? `✅ *„${escapeMd(res.title)}"* wurde im Unterordner *„📺 Serien ▸ ${escapeMd(res.seriesTitle || "Serie")}"* gespeichert!`
              : `🗑️ *„${escapeMd(res.title)}"* wurde aus *„📺 Serien ▸ ${escapeMd(res.seriesTitle || "Serie")}"* entfernt.`;
            await showSeriesEpisodes(env, chatId, seriesId, seasonNum, viewMode, pageNum, null, flash);
            return;
          }

          // Native 4.096-Zeichen MarkdownV2 Episoden-Detailkarte mit Szenenbild (ersetzt Telegraph; eptg_ als Legacy-Alias erhalten)
          if (startParam.startsWith("epdet_") || startParam.startsWith("eptg_")) {
            const parts = startParam.split("_");
            const seriesId = parts[1];
            const parsedSeasonNum = parseInt(parts[2], 10);
            const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
            const epNum = parseInt(parts[3], 10) || 1;
            const explicitPage = parseInt(parts[4], 10) || 1;
            await showEpisodeDetailCard(env, chatId, seriesId, seasonNum, epNum, explicitPage, null);
            return;
          }

          // Film aus der Filmreihen-Übersicht (aus Merkliste geöffnet) -> zeigt "🔙 Zurück zur (Titel) Reihe (💾 Merkliste)"!
          if (startParam.startsWith("fcolwl_")) {
            const parts = startParam.split("_");
            const colId = parts[1];
            const movieId = parts[2];
            const wlFolderId = parts.slice(3).join("_") || `f_col_${colId}`;
            const targetName = memoryFallback.get(`title_cache_m_${movieId}`) || `Film #${movieId}`;
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_m_${movieId}`, targetName);
            await sendItemCard(env, chatId, { id: movieId }, "m", null, null, loadingMsgId, null, {
              mode: "from_col",
              id: colId,
              fromWishlist: true,
              wlFolderId
            });
            return;
          }

          // Film aus der Filmreihen-Übersicht (showCollectionDetails) geöffnet -> zeigt "🔙 Zurück zur (Titel) Filmreihe"!
          if (startParam.startsWith("fcol_")) {
            const parts = startParam.split("_");
            const colId = parts[1];
            const movieId = parts[2];
            const fromWl = memoryFallback.get(`col_from_wl_${chatId}_${colId}`);
            const targetName = memoryFallback.get(`title_cache_m_${movieId}`) || `Film #${movieId}`;
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_m_${movieId}`, targetName);
            await sendItemCard(env, chatId, { id: movieId }, "m", null, null, loadingMsgId, null, {
              mode: "from_col",
              id: colId,
              fromWishlist: Boolean(fromWl),
              wlFolderId: typeof fromWl === "string" ? fromWl : ""
            });
            return;
          }

          // Film aus der Filmuniversen-Übersicht (aus Merkliste geöffnet) -> zeigt "🔙 Zurück zum (Titel) Universum (💾 Merkliste)"!
          if (startParam.startsWith("funiwl_")) {
            const parts = startParam.split("_");
            const movieId = parts[parts.length - 1];
            const pageNum = parseInt(parts[parts.length - 2], 10) || 1;
            const uniKey = parts.slice(1, parts.length - 2).join("_");
            const wlFold = memoryFallback.get(`uni_from_wl_${chatId}_${uniKey}`) || `f_uni_${uniKey}`;
            const targetName = memoryFallback.get(`title_cache_m_${movieId}`) || `Film #${movieId}`;
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_m_${movieId}`, targetName);
            await sendItemCard(env, chatId, { id: movieId }, "m", null, null, loadingMsgId, null, {
              mode: "from_uni",
              id: uniKey,
              page: pageNum,
              fromWishlist: true,
              wlFolderId: typeof wlFold === "string" ? wlFold : `f_uni_${uniKey}`
            });
            return;
          }

          // Film aus der Filmuniversen-Übersicht (showUniverseDetails) geöffnet -> zeigt "🔙 Zurück zum (Titel) Universum"!
          if (startParam.startsWith("funi_")) {
            const parts = startParam.split("_");
            const movieId = parts[parts.length - 1];
            const pageNum = parseInt(parts[parts.length - 2], 10) || 1;
            const uniKey = parts.slice(1, parts.length - 2).join("_");
            const fromWl = memoryFallback.get(`uni_from_wl_${chatId}_${uniKey}`);
            const targetName = memoryFallback.get(`title_cache_m_${movieId}`) || `Film #${movieId}`;
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_m_${movieId}`, targetName);
            await sendItemCard(env, chatId, { id: movieId }, "m", null, null, loadingMsgId, null, {
              mode: "from_uni",
              id: uniKey,
              page: pageNum,
              fromWishlist: Boolean(fromWl),
              wlFolderId: typeof fromWl === "string" ? fromWl : ""
            });
            return;
          }

          // Filmreihe aus dem "🍿 Filmreihen" Browser öffnen: bcol_COLLECTIONID
          if (startParam.startsWith("bcol_")) {
            const colId = startParam.replace("bcol_", "");
            await showCollectionDetails(env, chatId, colId, "m", "", null);
            return;
          }

          // Filmuniversum aus der Merkliste öffnen: buniwl_UNIVERSEID_FOLDERID
          if (startParam.startsWith("buniwl_")) {
            const rest = startParam.replace("buniwl_", "");
            const fIdx = rest.indexOf("_f_");
            const uniId = fIdx !== -1 ? rest.slice(0, fIdx) : rest.split("_")[0];
            const folderId = fIdx !== -1 ? rest.slice(fIdx + 1) : `f_uni_${uniId}`;
            memoryFallback.set(`uni_from_wl_${chatId}_${uniId}`, folderId);
            await showUniverseDetails(env, chatId, uniId, 1, null);
            return;
          }

          // Filmuniversum aus dem "🌌 Filmuniversen" Browser öffnen: buni_UNIVERSEID
          if (startParam.startsWith("buni_")) {
            const uniId = startParam.replace("buni_", "");
            memoryFallback.delete(`uni_from_wl_${chatId}_${uniId}`);
            await showUniverseDetails(env, chatId, uniId, 1, null);
            return;
          }

          // Deep-Links aus der Mini-App ("🤖 Im Bot öffnen" von jeder Seite!)
          if (startParam.startsWith("discover_")) {
            const mode = startParam.replace("discover_", "");
            if (mode === "collections") {
              await showCollectionsBrowser(env, chatId, 1, "", null);
            } else if (mode === "universes") {
              await showUniversesBrowser(env, chatId, 1, null);
            } else if (mode === "series" || mode === "s") {
              await showGenres(env, chatId, "s", null);
            } else if (mode === "movies" || mode === "m") {
              await showGenres(env, chatId, "m", null);
            } else {
              await initialMenu(env, chatId, message.chat.first_name);
            }
            return;
          }

          if (startParam === "wishlist" || startParam === "saved") {
            await saveWishlistViewState(env, chatId, { currentFolderId: "root", searchQuery: "", page: 1 });
            await displaySavedList(env, chatId, null);
            return;
          }

          if (startParam === "settings" || startParam === "filters") {
            await showSettingsOverview(env, chatId, null);
            return;
          }

          if (startParam === "admin") {
            const canOpenAdmin = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
              ? await isTelegramBotAdmin(env, message.from?.id || chatId)
              : false;
            if (!canOpenAdmin) {
              await sendEphemeralGroupOrPrivateNotice(chatId, message.from?.id, `🔒 *Zugriff verweigert:* Das Admin-Panel ist nur für autorisierte Administratoren freigeschaltet.`);
              return;
            }
            await showAdminStatsPanel(env, chatId);
            return;
          }

          if (startParam.startsWith("search_")) {
            const rawSearchSlice = startParam.replace("search_", "");
            let rawQ = rawSearchSlice;
            try {
              rawQ = decodeURIComponent(rawSearchSlice);
            } catch (_e) {
              rawQ = rawSearchSlice;
            }
            rawQ = String(rawQ || "").trim();
            if (rawQ) {
              await saveSearchState(env, chatId, rawQ, 1, 0, 0, 0, "pop_desc", false);
              await displaySearchResults(env, chatId, rawQ, 1, null, "pop_desc", false);
              return;
            }
          }

          // 1. Ticket für Film/Serie: m_12345 oder s_12345
          if (/^[ms]_\d+$/.test(startParam)) {
            const [typeCode, itemId] = startParam.split("_");
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_${typeCode}_${itemId}`, `Ticket #${itemId}`);
            await sendItemCard(env, chatId, { id: itemId }, typeCode, null, null, loadingMsgId, null, null);
            return;
          }
          // 2. Detailkarte aus Suche / Facette / Liste: sdet_m_12345
          if (startParam.startsWith("sdet_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            const targetName = memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`;
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_${typeCode}_${itemId}`, targetName);
            const hasOrigin = memoryFallback.has(`card_origin_${chatId}_${typeCode}_${itemId}`);
            await sendItemCard(env, chatId, { id: itemId }, typeCode, null, null, loadingMsgId, null, hasOrigin ? "keep_origin" : "search");
            return;
          }
          // 3. Filmreihe (Collection): col_12345_m_67890
          if (startParam.startsWith("col_")) {
            const parts = startParam.split("_");
            const collectionId = parts[1];
            const originType = parts[2] || "m";
            const originId = parts[3] || "";
            await showCollectionDetails(env, chatId, collectionId, originType, originId, null);
            return;
          }
          // 4. Schauspieler / Regie (Person): per_12345_m_67890
          if (startParam.startsWith("per_")) {
            const parts = startParam.split("_");
            const personId = parts[1];
            const originType = parts[2] || "m";
            const originId = parts[3] || "";
            await showPersonActionMenu(env, chatId, personId, originType, originId, null);
            return;
          }
          // 5. Person Filmografie direkt öffnen: pcr_PERSONID_PAGE
          if (startParam.startsWith("pcr_")) {
            const parts = startParam.split("_");
            const personId = parts[1];
            const pageNum = parseInt(parts[2], 10) || 1;
            await displayPersonCredits(env, chatId, personId, pageNum, "m", "", null);
            return;
          }
          // 6. Genre-Auswahlmenü: gen_28_m_12345
          if (startParam.startsWith("gen_")) {
            const parts = startParam.split("_");
            const genreId = parts[1];
            const originType = parts[2] || "m";
            const originId = parts[3] || "";
            await showGenreActionMenu(env, chatId, genreId, originType, originId, null);
            return;
          }
          // 7. Merklisten-Eintrag öffnen: sd_UID
          if (startParam.startsWith("sd_")) {
            const uid = startParam.replace("sd_", "");
            const list = await getSavedList(env, chatId);
            const itemObj = list.find(i => String(i.uid) === String(uid));
            if (itemObj) {
              if (itemObj.contentType === "episode" && itemObj.seriesId) {
                await showSeriesEpisodes(env, chatId, itemObj.seriesId, itemObj.seasonNumber != null ? Number(itemObj.seasonNumber) : 1, "all", 1, null);
              } else {
                const typeCode = itemObj.contentType === "series" ? "s" : "m";
                const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sd_${uid}`, itemObj.title);
                await sendItemCard(env, chatId, { id: itemObj.tmdbId }, typeCode, null, null, loadingMsgId, null, "saved");
              }
            } else {
              await displaySavedList(env, chatId);
            }
            return;
          }
          // 8. Merkliste "Wo suchen?": wlw_UID
          if (startParam.startsWith("wlw_")) {
            const uid = startParam.replace("wlw_", "");
            await showWishlistWhereToSearchMenu(env, chatId, uid, null);
            return;
          }
          // 9. Merklisten-Eintrag mit Sicherheitsabfrage löschen: delc_UID
          if (startParam.startsWith("delc_")) {
            const uid = startParam.replace("delc_", "");
            await promptItemDeleteConfirm(env, chatId, uid, null);
            return;
          }
          // Legacy Direkt-Löschen falls alter Link im Chat: del_UID
          if (startParam.startsWith("del_")) {
            const uid = startParam.replace("del_", "");
            await promptItemDeleteConfirm(env, chatId, uid, null);
            return;
          }
          // 10. Merklisten-Ordner öffnen: wlo_FOLDERID
          if (startParam.startsWith("wlo_")) {
            const folderId = startParam.replace("wlo_", "");
            await saveWishlistViewState(env, chatId, { currentFolderId: folderId, searchQuery: "", page: 1 });
            await displaySavedList(env, chatId);
            return;
          }
          // 10b. Merklisten-Playlist Einschalten / Ausschalten (Toggle ON/OFF): plt_FOLDERID
          if (startParam.startsWith("plt_")) {
            const folderId = startParam.replace("plt_", "");
            await togglePlaylistFolderEnabled(env, chatId, folderId);
            await flushUserSession(env, chatId);
            await displaySavedList(env, chatId);
            return;
          }
          // 11. Merklisten-Ordner umbenennen: fed_FOLDERID
          if (startParam.startsWith("fed_")) {
            const folderId = startParam.replace("fed_", "");
            await showFolderRenamePrompt(env, chatId, folderId, false, null);
            return;
          }
          // 12. Merklisten-Ordner löschen: fdl_FOLDERID
          if (startParam.startsWith("fdl_")) {
            const folderId = startParam.replace("fdl_", "");
            await promptFolderDeleteConfirm(env, chatId, folderId, null);
            return;
          }
          // 13. Einzelnen Kollektions-Film speichern (oder Speicherorte zeigen falls schon gespeichert): csv_COLID_MOVIEID
          if (startParam.startsWith("csv_")) {
            const parts = startParam.split("_");
            const colId = parts[1];
            const movId = parts[2];
            const savedList = await getSavedList(env, chatId);
            const alreadyIn = savedList.some(i => String(i.tmdbId) === String(movId) && (!i.contentType || i.contentType === "movie"));
            if (alreadyIn) {
              await showSavedItemLocationsMenu(env, chatId, "m", movId, null);
            } else {
              await promptCollectionSingleSave(env, chatId, colId, movId, null);
            }
            return;
          }
          // 14. Schnell-Speichern aus Suche, Universum, Genre, Jahr oder Person: qsv_TYPE_ITEMID
          if (startParam.startsWith("qsv_")) {
            const parts = startParam.split("_");
            const typeCode = parts[1] || "m";
            const itemId = parts[2] || "";
            const contentType = typeCode === "m" ? "movie" : "series";
            const savedList = await getSavedList(env, chatId);
            const alreadyIn = savedList.some(i => String(i.tmdbId) === String(itemId) && (!i.contentType || i.contentType === contentType));
            if (alreadyIn) {
              await showSavedItemLocationsMenu(env, chatId, typeCode, itemId, null);
            } else {
              await showSaveDestinationMenu(env, chatId, typeCode, itemId, null);
            }
            return;
          }
          // 15. Alle Titel einer Kollektion, eines Universums oder einer Person speichern: svall_col_ID | svall_uni_ID | svall_per_ID
          if (startParam.startsWith("svall_col_") || startParam.startsWith("svall_uni_") || startParam.startsWith("svall_per_")) {
            const kind = startParam.startsWith("svall_col_")
              ? "col"
              : startParam.startsWith("svall_uni_")
                ? "uni"
                : "per";
            const refId = startParam.replace(/^svall_(?:col|uni|per)_/, "");
            await promptConfirmSaveAll(env, chatId, kind, refId, "m", "", null);
            return;
          }

          await initialMenu(env, chatId, message.chat.first_name);
          return;
        }

        // Schnellbefehle für Trends (/t, /trnd, /trend, /trending), Populär (/p, /pop, /popular, /populär),
        // Geheimtipps (/SC, /sec, /secret, /geheim) & Zufall (/r, /rand, /random) jeweils mit f (Film) oder s (Serie)
        const quickBrowseCmd = parseBotQuickBrowseCommand(text);
        if (quickBrowseCmd) {
          await deleteMessage(chatId, message.message_id);
          await clearAllTempMessages(env, chatId, deleteMessage);
          if (quickBrowseCmd.mode === "random") {
            const fakeCq = {
              id: null,
              message: { chat: message.chat, message_id: null }
            };
            await handleGenreSelection(env, fakeCq, quickBrowseCmd.typeCode, quickBrowseCmd.genreId);
          } else {
            const targetType = quickBrowseCmd.explicitType === "s" ? "s" : "m";
            await showGenreBrowseList(env, chatId, targetType, quickBrowseCmd.genreId || "all", quickBrowseCmd.mode, 1, null);
          }
          return;
        }

        // /random Befehl oder "Serie Drama" / "Film Fantasie"
        const randomCmd = parseRandomOrGenreCommand(text);
        if (randomCmd) {
          await deleteMessage(chatId, message.message_id);
          const fakeCq = {
            id: null,
            message: { chat: message.chat, message_id: null }
          };
          await handleGenreSelection(env, fakeCq, randomCmd.typeCode, randomCmd.genreId);
          return;
        }

        if (text.startsWith("/filter")) {
          await deleteMessage(chatId, message.message_id);
          await showSettingsOverview(env, chatId);
          return;
        }

        const settings = await getUserSettings(env, chatId);
        const searchLoadingRows = [
          ...buildQuickFilterRows(settings, "search"),
          [
            { text: "🔄 Neu starten", callback_data: "retry_last_search" },
            { text: "❌ Abbrechen", callback_data: "main_menu" }
          ]
        ];
        if (isGroupOrChannelChat(chatId)) {
          searchLoadingRows.push([{ text: "✖️ Vorgang beenden", callback_data: "close_bot_msg" }]);
        }
        const searchLoadingKeyboard = { inline_keyboard: searchLoadingRows };

        if (text.startsWith("/search")) {
          await deleteMessage(chatId, message.message_id);
          await clearAllTempMessages(env, chatId, deleteMessage);
          const queryText = text.replace(/^\/search(?:@\w+)?/i, "").trim().slice(0, 150);
          if (queryText.length > 0) {
            trackStat("searchQueries", queryText);
            await saveSearchState(env, chatId, queryText, 1, 0, 0, 0, "pop_desc", false);
            const waitMsg = await sendMessage(
              chatId,
              `🔍 *SUCHE LÄUFT*\n${SEP}\n⚡ Begriff: *"${escapeMd(queryText)}"*`,
              { reply_markup: searchLoadingKeyboard }
            );
            const waitMsgId = waitMsg && waitMsg.result ? waitMsg.result.message_id : null;
            await displaySearchResults(env, chatId, queryText, 1, waitMsgId, "pop_desc", false);
          } else {
            const sent = await sendMessage(chatId, `🔍 *TITEL SUCHEN*\n${SEP}\nSchreibe den gesuchten Film, die Serie oder Person in den Chat:`, {
              reply_markup: {
                inline_keyboard: [buildFooterRow(chatId, true)]
              }
            });
            if (sent && sent.result) {
              await setUserPromptState(env, chatId, sent.result.message_id, "search");
            }
          }
          return;
        }

        // Freitext als Direktsuche behandeln – NUR im Privat-Chat & nur bei echtem Text (niemals in Gruppen oder bei Stickern/Join-Events!)
        if (!isGroupOrChannelChat(chatId) && text.length > 0 && !text.startsWith("/")) {
          await deleteMessage(chatId, message.message_id);
          await clearAllTempMessages(env, chatId, deleteMessage);
          const cleanQuery = text.slice(0, 150);
          trackStat("searchQueries", cleanQuery);
          await saveSearchState(env, chatId, cleanQuery, 1, 0, 0, 0, "pop_desc", false);
          const waitMsg = await sendMessage(
            chatId,
            `🔍 *SUCHE LÄUFT*\n${SEP}\n⚡ Begriff: *"${escapeMd(cleanQuery)}"*`,
            { reply_markup: searchLoadingKeyboard }
          );
          const waitMsgId = waitMsg && waitMsg.result ? waitMsg.result.message_id : null;
          await displaySearchResults(env, chatId, cleanQuery, 1, waitMsgId, "pop_desc", false);
          return;
        }

      // 2. Eingehende Callback Queries (Button Klicks)
      } else if (update.callback_query) {
        const cq = update.callback_query;
        if (cq.message?.chat) registerChatType(cq.message.chat);
        const chatId = cq.message?.chat?.id;
        const msgId = cq.message?.message_id;
        const inlineMsgId = cq.inline_message_id;
        const data = cq.data || "";

        // ======================================================================
        // BOT API 10.0 / 10.4: EPHEMERAL GRUPPEN- & GUEST-MODE-CALLBACKS
        // Funktionieren in Gruppen, Kanälen, inline_message_id & im Guest-Mode
        // für JEDEN Klicker privat über answerCallbackQuery – 0 Gruppen-Spam!
        // ======================================================================
        const iqSaveMatch = data.match(/^iq_save_([ms])_(\d+)$/i);
        if (iqSaveMatch) {
          const saveType = iqSaveMatch[1].toLowerCase();
          const saveId = iqSaveMatch[2];
          const personalUserId = cq.from?.id || chatId;
          if (!personalUserId) {
            await answerCallbackQuery(cq.id, "⚠️ Benutzer-ID nicht verfügbar.", true);
            return;
          }
          const details = saveType === "s"
            ? await fetchSeriesDetails(env, saveId)
            : await fetchMovieDetails(env, saveId);
          if (!details) {
            await answerCallbackQuery(cq.id, "⚠️ Titel konnte gerade nicht geladen werden.", true);
            return;
          }
          const cleanTitle = String(details.title || details.name || `Titel #${saveId}`).replace(/\s*\(\d{4}\)$/, "").trim();
          const saveRes = await saveItemToList(env, personalUserId, {
            title: cleanTitle,
            tmdbId: Number(saveId),
            contentType: saveType === "s" ? "series" : "movie",
            releaseDate: details.releaseDate || "",
            vote_average: details.vote_average || 0,
            poster: resolvePosterUrl(details.poster_path, "w185", details.external_poster_url || ""),
            poster_path: details.poster_path || "",
            external_poster_url: details.external_poster_url || "",
            genres: details.genres || "",
            fsk: details.fsk || "",
            overview: details.overview || ""
          });
          if (saveRes?.saved) {
            await answerCallbackQuery(cq.id, `✅ "${cleanTitle}" auf deiner persönlichen Merkliste gespeichert!`, false);
          } else {
            await answerCallbackQuery(cq.id, `🔖 "${cleanTitle}" ist bereits auf deiner Merkliste.`, false);
          }
          return;
        }

        const iqInfoMatch = data.match(/^iq_info_([ms])_(\d+)$/i);
        if (iqInfoMatch) {
          const infoType = iqInfoMatch[1].toLowerCase();
          const infoId = iqInfoMatch[2];
          const details = infoType === "s"
            ? await fetchSeriesDetails(env, infoId)
            : await fetchMovieDetails(env, infoId);
          if (!details) {
            await answerCallbackQuery(cq.id, "⚠️ Kurzinfo aktuell nicht verfügbar.", true);
            return;
          }
          const cleanTitle = String(details.title || details.name || `Titel #${infoId}`).replace(/\s*\(\d{4}\)$/, "").trim();
          const yearStr = details.releaseDate && details.releaseDate !== "Keine Angabe"
            ? ` (${String(details.releaseDate).split("-")[0]})`
            : "";
          const ratingStr = details.vote_average ? `⭐ ${Math.round(details.vote_average * 10) / 10}/10` : "⭐ k.A.";
          const rawFsk = String(details.fsk || "").trim();
          const fskStr = rawFsk && rawFsk !== "Keine Angabe"
            ? ` • ${/^fsk\b/i.test(rawFsk) ? rawFsk : `FSK ${rawFsk}`}`
            : "";
          const genreStr = details.genres ? `\n🎭 ${String(details.genres).slice(0, 48)}` : "";
          const header = `${infoType === "s" ? "📺" : "🎬"} ${cleanTitle}${yearStr}\n${ratingStr}${fskStr}${genreStr}`;
          const maxOverviewLen = Math.max(0, 194 - header.length);
          const rawOverview = String(details.overview || "").replace(/\s+/g, " ").trim();
          const shortOverview = (rawOverview && maxOverviewLen > 20)
            ? `\n${rawOverview.length > maxOverviewLen ? rawOverview.slice(0, maxOverviewLen - 1) + "…" : rawOverview}`
            : "";
          await answerCallbackQuery(cq.id, `${header}${shortOverview}`, true);
          return;
        }

        // Prüfe anhand des Bot-Nachrichten-Zeitstempels (edit_date || date), ob die Genre-Übersicht >= 60s ohne Auswahl offen war
        if (chatId && data !== "main_menu" && data !== "nav_back_step" && data !== "close_bot_msg") {
          const genreTimeout = getGenreMenuTimeoutFromBotMessage(cq);
          if (genreTimeout) {
            await answerCallbackQuery(cq.id, `🎲 >60s ohne Auswahl (${genreTimeout.elapsedSec}s) – Zufalls-Tipp wird geöffnet!`);
            await handleGenreSelection(env, cq, genreTimeout.typeCode, genreTimeout.genreId);
            return;
          }
        }

        // ======================================================================
        // GRUPPEN-AUTORISIERUNG:
        // In Gruppen darf der Bot NUR von dem gesteuert werden, der den Befehl
        // eingegeben hat (sessionOwnerId) ODER von einem Gruppen-Admin!
        // (Guest-Safe/Ephemeral-Aktionen wie iq_save / iq_info wurden oben bereits verarbeitet.)
        // ======================================================================
        if (chatId && isGroupOrChannelChat(chatId) && cq.from?.id) {
          const sess = await getUserSession(env, chatId);
          const ownerId = sess.sessionOwnerId || memoryFallback.get(`group_owner_${chatId}`);
          const clickerId = cq.from.id;

          if (ownerId && String(clickerId) !== String(ownerId)) {
            const member = await getChatMember(chatId, clickerId);
            const isGroupAdmin = member && (member.status === "creator" || member.status === "administrator");
            if (!isGroupAdmin) {
              await answerCallbackQuery(
                cq.id,
                "⛔ Nur wer den Befehl gestartet hat oder ein Gruppen-Admin darf den Bot steuern!",
                true
              );
              return;
            }
          } else if (!ownerId) {
            sess.sessionOwnerId = clickerId;
            sess._dirty = true;
            memoryFallback.set(`group_owner_${chatId}`, clickerId);
          }
        }

        // Prozess beenden (für Gruppen & Kanäle)
        if (data === "close_bot_msg") {
          await answerCallbackQuery(cq.id, "✅ Vorgang beendet & Nachricht geschlossen.");
          if (chatId) {
            await clearOriginSession(env, chatId);
            await clearExtraMessage(env, chatId, deleteMessage);
            await clearActiveMenu(env, chatId);
            await clearUserPromptState(env, chatId);
            if (msgId) await deleteMessage(chatId, msgId);
          } else if (inlineMsgId) {
            await editInlineMessageText(inlineMsgId, "_✖️ Ansicht wurde beendet._", {
              reply_markup: { inline_keyboard: [] }
            });
          }
          return;
        }

        if (!chatId) {
          await answerCallbackQuery(
            cq.id,
            inlineMsgId
              ? "ℹ️ Für weitere Optionen öffne den Titel über 'Im Bot öffnen' oder 'Mini-App'."
              : "",
            false
          );
          return;
        }

        // @ANCHOR: CALLBACK_ROUTER
        if (data === "wl_noop" || data === "noop") {
          await answerCallbackQuery(cq.id);
          return;
        }

        // --- AUTO-INGEST QUELLEN-MANAGER CALLBACKS (/ingest_status & Live-Archiv) ---
        if (
          data === "ingst_refresh" ||
          data === "ingst_flush_all" ||
          data.startsWith("ingst_on_") ||
          data.startsWith("ingst_off_") ||
          data.startsWith("ingst_arch_on_") ||
          data.startsWith("ingst_arch_off_")
        ) {
          const isAdminClick = !env._isCustomBotWebhook && cq.from?.id && await isTelegramBotAdmin(env, cq.from.id);
          if (!isAdminClick) {
            await answerCallbackQuery(cq.id, "🔒 Nur für Bot-Administratoren.", true);
            return;
          }
          if (data === "ingst_flush_all") {
            await answerCallbackQuery(cq.id, "⚡ Verarbeite wartende Inbox-Posts...");
            const fl = await runScheduledChannelIngestFlush(env, { source: "callback_flush", forceFlush: true, maxResolvePerRun: 6 });
            const note = `⚡ *Flush:* \`${fl.processedVideos}\` Video(s) · \`${fl.added}\` neu · \`${fl.upgraded}\` Upgrade · \`${fl.review}\` Review` +
              (fl.remainingPending > 0 ? ` · _${fl.remainingPending} noch wartend_` : "");
            await renderAutoIngestStatusMenu(env, chatId, msgId, note);
            return;
          }
          if (data === "ingst_refresh") {
            await answerCallbackQuery(cq.id, "🔄 Aktualisiert");
            await renderAutoIngestStatusMenu(env, chatId, msgId);
            return;
          }
          if (data.startsWith("ingst_arch_on_") || data.startsWith("ingst_arch_off_")) {
            const enableArch = data.startsWith("ingst_arch_on_");
            const targetCid = data.replace(/^ingst_arch_(?:on|off)_/, "");
            if (enableArch) {
              if (await isHistorySystemBlockedChat(env, targetCid)) {
                await answerCallbackQuery(cq.id, "⛔ Chat ist als Index-Kanal/Archiv gesperrt.", true);
                return;
              }
              const forums = await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true });
              if (forums.length === 0) {
                await answerCallbackQuery(cq.id, "ℹ️ Bitte zuerst mit /archiv_set ein Themen-Archiv einrichten.", true);
                return;
              }
            }
            const res = await setAutoIngestChatEnabled(env, targetCid, { archiveMirrorEnabled: enableArch, activatedBy: String(cq.from.id) });
            await answerCallbackQuery(cq.id, res.ok ? (enableArch ? "🗂️ Live-Archiv: AN" : "⚪ Live-Archiv: AUS") : "⚠️ Fehler");
            await renderAutoIngestStatusMenu(env, chatId, msgId);
            return;
          }
          const enableNext = data.startsWith("ingst_on_");
          const targetCid = data.replace(/^ingst_(?:on|off)_/, "");
          if (enableNext && await isHistorySystemBlockedChat(env, targetCid)) {
            await answerCallbackQuery(cq.id, "⛔ Index-Kanal/Archiv darf nicht als Quelle laufen.", true);
            return;
          }
          const res = await setAutoIngestChatEnabled(env, targetCid, { enabled: enableNext, activatedBy: String(cq.from.id) });
          await answerCallbackQuery(cq.id, res.ok ? (enableNext ? "🟢 Quelle aktiviert" : "⏸️ Quelle pausiert") : "⚠️ Fehler");
          await renderAutoIngestStatusMenu(env, chatId, msgId);
          return;
        }

        // --- HISTORY INDEX-KANÄLE & THEMEN-ARCHIV CHAT-SETUP CALLBACKS (`hc:cfg_*`) ---
        if (data.startsWith("hc:cfg_")) {
          const isAdminClick = !env._isCustomBotWebhook && cq.from?.id && await isTelegramBotAdmin(env, cq.from.id);
          if (!isAdminClick) {
            await answerCallbackQuery(cq.id, "🔒 Nur für Bot-Administratoren.", true);
            return;
          }
          const adminId = String(cq.from.id);
          if (data === "hc:cfg_ref") {
            await answerCallbackQuery(cq.id, "🔄 Aktualisiert");
            await renderHistoryConfigChatMenu(env, chatId, msgId);
            return;
          }
          if (data === "hc:cfg_fidx" || data === "hc:cfg_farch") {
            const nextRole = data === "hc:cfg_farch" ? "archive_forum" : "probe_index";
            await saveHistoryChatAdminState(env, adminId, {
              awaitingForwardRole: nextRole,
              awaitingForwardExpiresAt: Date.now() + HISTORY_CHAT_FORWARD_TTL_MS
            });
            await answerCallbackQuery(cq.id, "📨 Weiterleitungs-Modus aktiv");
            await renderHistoryConfigChatMenu(env, chatId, msgId);
            return;
          }
          if (data === "hc:cfg_fcancel") {
            await saveHistoryChatAdminState(env, adminId, { awaitingForwardRole: "", awaitingForwardExpiresAt: 0 });
            await answerCallbackQuery(cq.id, "❌ Abgebrochen");
            await renderHistoryConfigChatMenu(env, chatId, msgId);
            return;
          }
          if (data.startsWith("hc:cfg_rm:")) {
            const idx = parseInt(data.slice("hc:cfg_rm:".length), 10);
            const rmRes = await removeHistoryProbeIndexChannelFromChat(env, idx);
            await answerCallbackQuery(cq.id, rmRes.ok ? "🗑️ Index-Kanal aktualisiert" : "⚠️ Nicht gefunden");
            const note = rmRes.ok
              ? (rmRes.hadPendingDeletes
                  ? `⏸️ *Index-Kanal deaktiviert:* *${escapeMd(rmRes.removedTitle)}* (noch offene Rest-Probes).`
                  : `🗑️ *Index-Kanal entfernt:* *${escapeMd(rmRes.removedTitle)}*.`)
              : `⚠️ ${escapeMd(rmRes.error || "Fehler beim Entfernen.")}`;
            await renderHistoryConfigChatMenu(env, chatId, msgId, note);
            return;
          }
          if (data === "hc:cfg_rmarch") {
            const rmRes = await removeHistoryArchiveForumFromChat(env);
            await answerCallbackQuery(cq.id, rmRes.ok ? "🗑️ Themen-Archiv gelöst" : "⚠️ Fehler");
            await renderHistoryConfigChatMenu(
              env,
              chatId,
              msgId,
              rmRes.ok ? `🗑️ *Themen-Archiv gelöst:* *${escapeMd(rmRes.removedTitle)}*.` : `⚠️ ${escapeMd(rmRes.error || "Fehler.")}`
            );
            return;
          }
          if (data === "hc:cfg_mode" || data === "hc:cfg_time" || data === "hc:cfg_pin" || data === "hc:cfg_notify" || data === "hc:cfg_dir") {
            const [channels, curDef] = await Promise.all([
              getHistoryIndexChannelsFromD1(env),
              getHistoryArchiveDefaultsFromD1(env)
            ]);
            const nextDef = { ...curDef };
            if (data === "hc:cfg_mode") {
              const order = ["type_genre", "per_series_plus_genre", "compact_type"];
              nextDef.topicMode = order[(order.indexOf(curDef.topicMode) + 1) % order.length];
            } else if (data === "hc:cfg_time") {
              nextDef.timing = curDef.timing === "after_scan" ? "live" : "after_scan";
            } else if (data === "hc:cfg_pin") {
              nextDef.pinSeriesCard = !curDef.pinSeriesCard;
            } else if (data === "hc:cfg_notify") {
              nextDef.notifyAdminDm = !(curDef.notifyAdminDm !== false);
            } else if (data === "hc:cfg_dir") {
              nextDef.autoUpdateAzIndex = !(curDef.autoUpdateAzIndex !== false);
            }
            const probes = channels.filter(c => c.role === "probe_index").map(c => ({ channelId: c.channelId, label: c.label, enabled: c.enabled }));
            const arch = channels.find(c => c.role === "archive_forum") || null;
            await saveHistoryIndexChannelsInD1(env, {
              probeChannels: probes,
              archiveForum: arch ? { channelId: arch.channelId, label: arch.label, enabled: arch.enabled } : null,
              archiveDefaults: nextDef
            });
            await answerCallbackQuery(
              cq.id,
              data === "hc:cfg_notify"
                ? (nextDef.notifyAdminDm ? "🔔 Lautlose Admin-Hinweise aktiviert" : "🔕 Admin-Hinweise deaktiviert")
                : (data === "hc:cfg_dir"
                    ? (nextDef.autoUpdateAzIndex ? "📑 Auto-Inhaltsverzeichnis aktiviert" : "📑 Auto-Inhaltsverzeichnis deaktiviert")
                    : "✅ Archiv-Standard gespeichert")
            );
            await renderHistoryConfigChatMenu(env, chatId, msgId);
            return;
          }
          if (data === "hc:cfg_delp") {
            await answerCallbackQuery(cq.id, "🧹 Lösche Rest-Probes...");
            const flRes = await flushPendingHistoryProbeDeletes(env, { subrequestCeiling: 36 });
            await renderHistoryConfigChatMenu(
              env,
              chatId,
              msgId,
              `🧹 *Rest-Probes bereinigt:* \`${Number(flRes.deleted || 0)}\` gelöscht` + (Number(flRes.remaining || 0) > 0 ? ` · \`${flRes.remaining}\` noch offen.` : ".")
            );
            return;
          }
          if (data === "hc:cfg_val") {
            await answerCallbackQuery(cq.id, "🩺 Prüfe Telegram-Rechte...");
            const channels = await getHistoryIndexChannelsFromD1(env);
            const probes = channels.filter(c => c.role === "probe_index");
            const arch = channels.find(c => c.role === "archive_forum") || null;
            const summaryLines = [];
            for (const p of probes) {
              const res = await validateHistoryChannelAccess(env, p.channelId, "probe_index");
              await updateHistoryIndexChannelVerificationInD1(env, p.channelId, {
                verifiedAt: Date.now(),
                caps: res.ok
                  ? { ok: true, title: res.title, chatType: res.chatType, checks: res.checks }
                  : { ok: false, error: res.error || "", warnings: res.warnings || [], checks: res.checks || [] },
                label: res.title || p.label
              });
              summaryLines.push(`${res.ok ? "✅" : "⛔"} *${escapeMd(res.title || p.label || p.channelId)}*${res.ok ? "" : ` — ${escapeMd(res.error || "Rechte fehlen")}`}`);
            }
            if (arch) {
              const res = await validateHistoryChannelAccess(env, arch.channelId, "archive_forum");
              await updateHistoryIndexChannelVerificationInD1(env, arch.channelId, {
                verifiedAt: Date.now(),
                caps: { ok: res.ok, title: res.title, isForum: res.isForum, checks: res.checks, warnings: res.warnings },
                label: res.title || arch.label
              });
              summaryLines.push(`${res.ok ? "✅" : "⛔"} *Archiv ${escapeMd(res.title || arch.label || arch.channelId)}*${res.ok ? "" : ` — ${escapeMd(res.error || "Forum/Rechte fehlen")}`}`);
            }
            const note = summaryLines.length > 0
              ? `🩺 *Rechteprüfung abgeschlossen:*\n${summaryLines.join("\n")}`
              : "ℹ️ Noch keine Kanäle zum Prüfen eingetragen.";
            await renderHistoryConfigChatMenu(env, chatId, msgId, note);
            return;
          }
        }

        // --- HISTORY SCAN-ENTWURF & JOBS-/ARCHIV-ZENTRALE CALLBACKS (`hc:*`) ---
        if (data.startsWith("hc:")) {
          const isAdminClick = !env._isCustomBotWebhook && cq.from?.id && await isTelegramBotAdmin(env, cq.from.id);
          if (!isAdminClick) {
            await answerCallbackQuery(cq.id, "🔒 Nur für Bot-Administratoren.", true);
            return;
          }
          const adminId = String(cq.from.id);

          if (data === "hc:jobs") {
            await answerCallbackQuery(cq.id, "📋 Jobs aktualisiert");
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId);
            return;
          }

          if (data === "hc:d_cancel") {
            await saveHistoryChatAdminState(env, adminId, {
              draft: null,
              awaitingForwardRole: "",
              awaitingForwardExpiresAt: 0,
              awaitingScanPreferArchive: false
            });
            await answerCallbackQuery(cq.id, "❌ Abgebrochen");
            await tgApi(env).editMessageText(chatId, msgId, "❌ *Scan-Vorgang abgebrochen.*", {
              reply_markup: { inline_keyboard: [[{ text: "📋 Jobs & Archiv", callback_data: "hc:jobs" }, { text: "✖️ Schließen", callback_data: "close_bot_msg" }]] }
            }).catch(() => {});
            return;
          }

          if (data.startsWith("hc:d_")) {
            const st = await getHistoryChatAdminState(env, adminId);
            const curDraft = st?.draft || null;
            if (!curDraft || !curDraft.sourceChatId) {
              await answerCallbackQuery(cq.id, "ℹ️ Entwurf abgelaufen — bitte /scan neu senden.", true);
              await renderHistoryScanDraftMenu(env, chatId, msgId);
              return;
            }
            let nextDraft = { ...curDraft };
            let toast = "✅ Aktualisiert";
            if (data.startsWith("hc:d_r:")) {
              const preset = data.slice("hc:d_r:".length);
              nextDraft = applyHistoryDraftRangePreset(nextDraft, preset);
              toast = preset === "all" ? "🔢 Bereich: Komplett ab #1" : `🔢 Bereich: Letzte ${preset}`;
            } else if (data === "hc:d_dir") {
              nextDraft.direction = curDraft.direction === "desc" ? "asc" : "desc";
              toast = nextDraft.direction === "desc" ? "⬇️ Neueste zuerst" : "⬆️ Älteste zuerst";
            } else if (data === "hc:d_arch") {
              const activeForum = (await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true }))[0] || null;
              if (!activeForum) {
                await answerCallbackQuery(cq.id, "ℹ️ Bitte zuerst ein Themen-Archiv mit /archiv_set einrichten.", true);
                return;
              }
              nextDraft.enableArchiveMirror = !curDraft.enableArchiveMirror;
              toast = nextDraft.enableArchiveMirror ? "🗂️ Themen-Archiv: AN" : "🗂️ Themen-Archiv: AUS";
            } else if (data === "hc:d_time") {
              nextDraft.archiveTiming = curDraft.archiveTiming === "after_scan" ? "live" : "after_scan";
              toast = nextDraft.archiveTiming === "after_scan" ? "🕒 Nach Scan-Ende" : "🕒 Live spiegeln";
            } else if (data === "hc:d_mode") {
              const order = ["type_genre", "per_series_plus_genre", "compact_type"];
              nextDraft.archiveTopicMode = order[(order.indexOf(curDraft.archiveTopicMode) + 1) % order.length];
              toast = `📁 ${formatArchiveModeShortLabel(nextDraft.archiveTopicMode)}`;
            } else if (data === "hc:d_pin") {
              nextDraft.archivePinSeriesCard = !curDraft.archivePinSeriesCard;
              toast = nextDraft.archivePinSeriesCard ? "📌 Serien-Karte: AN" : "📌 Serien-Karte: AUS";
            } else if (data === "hc:d_react") {
              nextDraft.enableReactions = !curDraft.enableReactions;
              toast = nextDraft.enableReactions ? "👍 Reaktionen: AN" : "👍 Reaktionen: AUS";
            } else if (data === "hc:d_cron") {
              nextDraft.cronEnabled = !curDraft.cronEnabled;
              toast = nextDraft.cronEnabled ? "⏱️ 2-Min-Cron: AN" : "🔕 2-Min-Cron: AUS";
            }
            await saveHistoryChatAdminState(env, adminId, { draft: nextDraft });
            await answerCallbackQuery(cq.id, toast);
            await renderHistoryScanDraftMenu(env, chatId, msgId);
            return;
          }

          if (data === "hc:probe") {
            const st = await getHistoryChatAdminState(env, adminId);
            const curDraft = st?.draft || null;
            if (!curDraft || !curDraft.sourceChatId) {
              await answerCallbackQuery(cq.id, "ℹ️ Entwurf abgelaufen.", true);
              return;
            }
            const enabledProbes = await getHistoryIndexChannelsFromD1(env, { role: "probe_index", onlyEnabled: true });
            if (enabledProbes.length === 0) {
              await answerCallbackQuery(cq.id, "⛔ Kein aktiver Index-Kanal vorhanden.", true);
              return;
            }
            await answerCallbackQuery(cq.id, `🔎 Teste ID #${curDraft.endMsgId}...`);
            const testRes = await validateHistoryChannelAccess(env, curDraft.sourceChatId, "source", {
              testMessageId: Number(curDraft.endMsgId || 0),
              probeIndexChannelId: enabledProbes[0].channelId
            });
            const tp = testRes?.testProbe || null;
            let probeNote = "";
            if (tp && tp.ok) {
              probeNote = `✅ *1-ID-Testprobe (#${formatDeInt(curDraft.endMsgId)}) erfolgreich!*\n   Typ: \`${escapeMd(tp.kind || "nachricht")}\`${tp.cleanedUp || tp.deleted ? " · 🧹 Probe sauber gelöscht" : ""}`;
            } else if (testRes?.ok) {
              probeNote = `⚠️ *Quelle erreichbar, aber ID #${formatDeInt(curDraft.endMsgId)}:* ${escapeMd(tp?.error || "Nachricht nicht vorhanden / gelöscht")}`;
            } else {
              probeNote = `⛔ *Testprobe fehlgeschlagen:*\n${formatValidationChecksMarkdown(testRes)}`;
            }
            await renderHistoryScanDraftMenu(env, chatId, msgId, probeNote);
            return;
          }

          if (data === "hc:go") {
            const st = await getHistoryChatAdminState(env, adminId);
            const curDraft = st?.draft || null;
            if (!curDraft || !curDraft.sourceChatId) {
              await answerCallbackQuery(cq.id, "ℹ️ Entwurf abgelaufen — bitte /scan neu senden.", true);
              await renderHistoryScanDraftMenu(env, chatId, msgId);
              return;
            }
            if (await isHistorySystemBlockedChat(env, curDraft.sourceChatId)) {
              await answerCallbackQuery(cq.id, "⛔ Chat ist als Index-Kanal/Archiv gesperrt.", true);
              return;
            }
            const enabledProbes = await getHistoryIndexChannelsFromD1(env, { role: "probe_index", onlyEnabled: true });
            if (enabledProbes.length === 0) {
              await answerCallbackQuery(cq.id, "⛔ Bitte zuerst mindestens 1 Index-Kanal einrichten (/index_add).", true);
              return;
            }
            const activeForum = (await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true }))[0] || null;
            const createRes = await createHistoryCrawlJobInD1(env, {
              sourceChatId: curDraft.sourceChatId,
              sourceTitle: curDraft.sourceTitle,
              startMsgId: curDraft.startMsgId,
              endMsgId: curDraft.endMsgId,
              direction: curDraft.direction,
              enableReactions: curDraft.enableReactions,
              enableArchiveMirror: Boolean(curDraft.enableArchiveMirror && activeForum),
              archiveTopicMode: curDraft.archiveTopicMode,
              archiveTiming: curDraft.archiveTiming,
              archivePinSeriesCard: curDraft.archivePinSeriesCard,
              archiveMaxSeriesTopics: curDraft.archiveMaxSeriesTopics,
              cronEnabled: curDraft.cronEnabled,
              createdByAdminId: adminId
            });
            if (!createRes.ok || !createRes.job) {
              await answerCallbackQuery(cq.id, "⚠️ Job konnte nicht gestartet werden.", true);
              await renderHistoryScanDraftMenu(env, chatId, msgId, `⚠️ ${escapeMd(createRes.error || "Fehler beim Anlegen des Jobs.")}`);
              return;
            }
            await saveHistoryChatAdminState(env, adminId, { draft: null });
            const j = createRes.job;
            await answerCallbackQuery(cq.id, `🚀 Job #${j.id} gestartet!`);
            const startNote = j.status === "queued"
              ? `🕒 *Job #${j.id} in Warteschlange eingereiht* (startet automatisch, sobald der aktuelle Job fertig ist).`
              : `🚀 *Job #${j.id} gestartet!* Der 2-Minuten-Cron verarbeitet ihn automatisch — oder tippe unten auf *⚡ 1 Scan-Schritt*.`;
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: j.id, note: startNote });
            return;
          }

          if (data.startsWith("hc:job_")) {
            const m = data.match(/^hc:job_(v|p|r|c|s|del|delc):(\d+)$/);
            if (!m) {
              await answerCallbackQuery(cq.id, "⚠️ Ungültige Job-Aktion.");
              return;
            }
            const act = m[1];
            const jid = parseInt(m[2], 10);
            const job = await getHistoryCrawlJobByIdFromD1(env, jid);
            if (!job) {
              await answerCallbackQuery(cq.id, "ℹ️ Job nicht mehr vorhanden.");
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId);
              return;
            }
            const now = Date.now();
            if (act === "v") {
              await answerCallbackQuery(cq.id, `🎯 Job #${jid}`);
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: jid });
              return;
            }
            if (act === "p") {
              await updateHistoryCrawlJobStateInD1(env, jid, { status: "paused", workerLeaseUntil: 0, now });
              await answerCallbackQuery(cq.id, `⏸️ Job #${jid} pausiert`);
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: jid, note: `⏸️ *Job #${jid} pausiert.*` });
              return;
            }
            if (act === "r") {
              const existingJobs = await listHistoryCrawlJobsFromD1(env, 12);
              const anotherActive = existingJobs.some(j => j.id !== jid && (j.status === "running" || j.status === "flood_wait"));
              await updateHistoryCrawlJobStateInD1(env, jid, {
                status: anotherActive ? "queued" : "running",
                floodUntil: 0,
                lastError: "",
                notifyFlags: stripHistoryErrorNotifyFlags(job.notifyFlags),
                now
              });
              await answerCallbackQuery(cq.id, anotherActive ? `🕒 Job #${jid} eingereiht` : `▶️ Job #${jid} fortgesetzt`);
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, {
                selectedJobId: jid,
                note: anotherActive ? `🕒 *Job #${jid} in Warteschlange eingereiht.*` : `▶️ *Job #${jid} läuft wieder.*`
              });
              return;
            }
            if (act === "c") {
              const nextCron = !job.cronEnabled;
              await updateHistoryCrawlJobStateInD1(env, jid, { cronEnabled: nextCron, now });
              await answerCallbackQuery(cq.id, nextCron ? "⏱️ Cron aktiviert" : "🔕 Cron deaktiviert");
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: jid });
              return;
            }
            if (act === "del") {
              await answerCallbackQuery(cq.id, `🗑️ Löschen von Job #${jid} bestätigen`);
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: jid, confirmDeleteJobId: jid });
              return;
            }
            if (act === "delc") {
              await deleteHistoryCrawlJobInD1(env, jid);
              await answerCallbackQuery(cq.id, `🗑️ Job #${jid} entfernt`);
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { note: `🗑️ *Job #${jid} wurde entfernt.*` });
              return;
            }
            if (act === "s") {
              await answerCallbackQuery(cq.id, `⚡ Führe 1 Scan-Schritt für #${jid} aus...`);
              const stepRes = await runHistoryCrawlStep(env, {
                source: "chat_manual",
                jobId: jid,
                maxHitsPerStep: 12,
                maxProbesPerStep: 16,
                subrequestCeiling: 28,
                leaseMs: 35000
              });
              let stepNote = "";
              if (stepRes?.skippedByLease) {
                stepNote = `🚀 *Browser-Turbo läuft gerade* für Job #${jid} (bitte dort laufen lassen, kein Parallel-Konflikt).`;
              } else if (stepRes?.rateLimited) {
                stepNote = `⏳ *Telegram-Limit aktiv:* Pause für ca. \`${stepRes.retryAfterSec || 10}s\`.`;
              } else if (stepRes?.pacingWait) {
                stepNote = `⏱️ *Index-Kanal-Pacing:* Nächster Slot in \`${Math.max(1, Math.ceil(Number(stepRes.waitMs || 1000) / 1000))}s\` frei.`;
              } else if (stepRes?.backpressured) {
                const fl = await runScheduledChannelIngestFlush(env, {
                  source: "chat_manual",
                  forceFlush: true,
                  filterChatId: job.sourceChatId,
                  maxResolvePerRun: 4
                }).catch(() => null);
                stepNote = fl
                  ? `📦 *Staging-Puffer abgebaut:* \`${fl.processedVideos || 0}\` Video(s) verarbeitet (\`${fl.added || 0}\` neu, \`${fl.remainingPending || 0}\` noch wartend).`
                  : `📦 *Staging-Puffer voll* (\`${stepRes.openHistoryRows || 0}\` offen) — der 2-Minuten-Cron arbeitet ihn zuerst ab.`;
              } else if (stepRes?.ok && stepRes?.stats) {
                const st = stepRes.stats;
                stepNote = stepRes.jobCompleted
                  ? `🎉 *Job #${jid} abgeschlossen!* Letzter Schritt: \`${st.hitsCount}\` Treffer, \`${st.mediaFound}\` Medien, \`${st.deletedProbeMsgs}\` Probes gelöscht.`
                  : `⚡ *Schritt fertig:* \`${st.probesFired}\` Probes · \`${st.hitsCount}\` Treffer · 🎬 \`${st.mediaFound}\` Medien · 🧹 \`${st.deletedProbeMsgs}\` gelöscht` +
                    (st.skippedExistingCount > 0 ? ` · ⏭️ \`${st.skippedExistingCount}\` Skip` : "");
              } else {
                stepNote = `⚠️ ${escapeMd(stepRes?.error || stepRes?.reason || "Kein Schritt ausgeführt.")}`;
              }
              await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { selectedJobId: jid, note: stepNote });
              return;
            }
          }

          if (data === "hc:arch_s") {
            await answerCallbackQuery(cq.id, "⚡ Sende bis zu 4 Archiv-Posts...");
            const res = await processArchiveMirrorQueueBatch(env, { maxPosts: 4, maxNewTopics: 2, subrequestCeiling: 36 });
            let note = "";
            if (res?.waiting || res?.rateLimited) {
              const waitSec = Math.max(1, Number(res.retryAfterSec || Math.ceil(Number(res.waitMs || 4300) / 1000)));
              const postedBeforeLimit = Number(res.postedCount || 0);
              note = postedBeforeLimit > 0
                ? `🗂️ *Archiv-Schritt:* \`${postedBeforeLimit}\` gepostet · ⏳ Pacing-Pause für ca. \`${waitSec}s\`.`
                : `⏳ *Telegram-Pacing im Archiv:* Nächster Post in ca. \`${waitSec}s\` bereit.`;
            } else if (res?.idle) {
              note = "ℹ️ *Archiv-Warteschlange:* Aktuell keine fälligen Posts zum Senden.";
            } else if (res?.ok) {
              note = `🗂️ *Archiv-Schritt:* \`${Number(res.postedCount || 0)}\` gepostet · \`${Number(res.newTopicsCreated || 0)}\` Thema neu` +
                (Number(res.failedCount || 0) > 0 ? ` · ⛔ \`${res.failedCount}\` Fehler` : "");
            } else {
              note = `⚠️ ${escapeMd(res?.error || "Archiv-Schritt fehlgeschlagen.")}`;
            }
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { note });
            return;
          }

          if (data === "hc:arch_rel") {
            const released = await releaseHeldArchiveMirrorItemsForJobInD1(env, 0, Date.now(), { releaseAll: true });
            await answerCallbackQuery(cq.id, `🔓 ${released} Einträge freigegeben`);
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, {
              note: `🔓 *${released} zurückgehaltene Archiv-Einträge* wurden zur Auslieferung freigegeben.`
            });
            return;
          }

          if (data === "hc:arch_ret") {
            const archCh = (await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: false }))[0] || null;
            const retried = await retryFailedArchiveMirrorItemsInD1(env, archCh?.channelId || "");
            await answerCallbackQuery(cq.id, `🔁 ${retried} Fehler zurückgesetzt`);
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, {
              note: `🔁 *${retried} fehlgeschlagene Archiv-Einträge* wurden erneut eingereiht.`
            });
            return;
          }

          if (data === "hc:arch_dir") {
            await answerCallbackQuery(cq.id, "📑 Aktualisiere Inhaltsverzeichnis...");
            const dirRes = await syncArchiveDirectoryTopic(env, { force: true, subrequestCeiling: 40 });
            const note = dirRes?.ok
              ? `📌 *Inhaltsverzeichnis aktualisiert:* \`${Number(dirRes.topicCount || 0)}\` Themen · \`${Number(dirRes.totalPostedFiles || 0)}\` Dateien` +
                (dirRes.deepLink ? ` · [Direkt öffnen](${dirRes.deepLink})` : "")
              : `⚠️ *Inhaltsverzeichnis:* ${escapeMd(dirRes?.error || "Fehler beim Aktualisieren.")}`;
            await renderHistoryJobsAndArchiveMenu(env, chatId, msgId, { note });
            return;
          }
        }

        // --- BOT API 9.3–10.5: /themen & /topics MANAGER CALLBACKS ---
        if (data === "topm_mode_off" || data === "topm_mode_by_type" || data === "topm_mode_per_series") {
          const nextMode = data.replace("topm_mode_", "");
          const curSettings = await getUserSettings(env, chatId);
          const curDeliv = (curSettings && curSettings.deliveryConfig && typeof curSettings.deliveryConfig === "object")
            ? { ...curSettings.deliveryConfig }
            : {};
          curDeliv.topicRoutingMode = normalizeTopicRoutingMode(nextMode);
          await saveUserSettings(env, chatId, { ...curSettings, deliveryConfig: curDeliv });
          const modeLabelMap = {
            off: "⚪ Auto-Themen ausgeschaltet",
            by_type: "🎬/📺 Auto-Themen nach Typ (Filme / Serien) aktiv!",
            per_series: "📺 Auto-Themen 'Pro Serie ein Thema' aktiv!"
          };
          await answerCallbackQuery(cq.id, modeLabelMap[curDeliv.topicRoutingMode] || "✅ Modus gespeichert");
          await showTopicsManagerMenu(env, chatId, msgId, `✅ _${modeLabelMap[curDeliv.topicRoutingMode]}_`);
          return;
        }

        if (data === "topm_create_defaults") {
          const curSettings = await getUserSettings(env, chatId);
          const curDeliv = (curSettings && curSettings.deliveryConfig && typeof curSettings.deliveryConfig === "object")
            ? { ...curSettings.deliveryConfig }
            : {};
          const targetChat = (curDeliv.targetMode === "group" && curDeliv.targetGroupChatId)
            ? String(curDeliv.targetGroupChatId).trim()
            : String(chatId).trim();
          const customBotToken = typeof loadOwnerCustomBotTokenFromD1 === "function"
            ? await loadOwnerCustomBotTokenFromD1(env, chatId, curDeliv.customBotId || "")
            : "";
          const mainBotToken = getBotToken(env);
          const hasCustomBotToken = Boolean(
            customBotToken &&
            /^\d+:[A-Za-z0-9_-]{20,}$/.test(customBotToken) &&
            customBotToken !== mainBotToken
          );
          const actorUserId = cq.from?.id ? String(cq.from.id).trim() : String(chatId).trim();
          if (!hasCustomBotToken && (targetChat !== actorUserId || isGroupOrChannelChat(targetChat))) {
            let denyReason = "";
            if (!/^-\d+$/.test(targetChat)) {
              denyReason = "Nur negative Gruppen-/Supergruppen-IDs für fremde Ziel-Chats erlaubt.";
            } else if (typeof isHistorySystemBlockedChat === "function" && await isHistorySystemBlockedChat(env, targetChat)) {
              denyReason = "Ziel-Chat ist als System-/Archiv-Kanal geschützt.";
            } else if (!/^\d+$/.test(actorUserId)) {
              denyReason = "Fehlende Benutzer-ID für Admin-Prüfung im Ziel-Chat.";
            } else {
              const member = await getChatMember(targetChat, actorUserId, { bypassCache: true });
              const memberStatus = String(member?.status || "").toLowerCase();
              if (memberStatus !== "administrator" && memberStatus !== "creator") {
                denyReason = "Nur Gruppen-Administratoren dürfen Standard-Themen im Ziel-Chat anlegen.";
              }
            }
            if (denyReason) {
              await answerCallbackQuery(cq.id, `⛔ ${denyReason}`, true);
              await showTopicsManagerMenu(env, chatId, msgId, `⛔ *Hinweis:* ${escapeMd(denyReason)}`);
              return;
            }
          }
          const movieRes = await resolveOrCreateDeliveryTopic(env, {
            ownerChatId: chatId,
            actorUserId,
            targetChatId: targetChat,
            savedDeliv: curDeliv,
            topicRoutingMode: "by_type",
            typeCode: "m",
            title: "Filme",
            customBotToken
          });
          // Frische Settings laden, damit das erste gespeicherte Topic beim zweiten nicht überschrieben wird
          const afterMovSettings = await getUserSettings(env, chatId);
          const afterMovDeliv = (afterMovSettings && afterMovSettings.deliveryConfig) ? afterMovSettings.deliveryConfig : curDeliv;
          const seriesRes = await resolveOrCreateDeliveryTopic(env, {
            ownerChatId: chatId,
            actorUserId,
            targetChatId: targetChat,
            savedDeliv: afterMovDeliv,
            topicRoutingMode: "by_type",
            typeCode: "s",
            title: "Serien",
            customBotToken
          });
          const okCount = (movieRes.topicId ? 1 : 0) + (seriesRes.topicId ? 1 : 0);
          const createdCount = (movieRes.autoCreated ? 1 : 0) + (seriesRes.autoCreated ? 1 : 0);
          if (okCount > 0) {
            const toast = createdCount > 0
              ? `✅ ${createdCount} Standard-Thema/Themen neu angelegt!`
              : "✅ Standard-Themen (🎬 Filme & 📺 Serien) sind bereits eingerichtet.";
            await answerCallbackQuery(cq.id, toast);
            await showTopicsManagerMenu(env, chatId, msgId, toast);
          } else {
            const reason = movieRes.fallbackReason || seriesRes.fallbackReason || "Topics sind in diesem Chat nicht aktiviert.";
            await answerCallbackQuery(cq.id, `⚠️ Themen nicht verfügbar: ${reason}`, true);
            await showTopicsManagerMenu(env, chatId, msgId, `⚠️ *Hinweis:* \`${escapeMd(reason)}\``);
          }
          return;
        }

        if (data === "topm_reset_map") {
          const curSettings = await getUserSettings(env, chatId);
          const curDeliv = (curSettings && curSettings.deliveryConfig && typeof curSettings.deliveryConfig === "object")
            ? { ...curSettings.deliveryConfig }
            : {};
          curDeliv.topicMap = {};
          await saveUserSettings(env, chatId, { ...curSettings, deliveryConfig: curDeliv });
          await answerCallbackQuery(cq.id, "🔄 Themen-Zuordnung zurückgesetzt!");
          await showTopicsManagerMenu(env, chatId, msgId, "🔄 _Gespeicherte Themen-Zuordnungen wurden geleert (Nachrichten bleiben erhalten)._");
          return;
        }

        // --- SMART PLAYLIST CALLBACKS (Einschalten, Ausschalten, Umbenennen, Löschen) ---
        if (data.startsWith("pltog_")) {
          const folderId = data.replace("pltog_", "");
          const res = await togglePlaylistFolderEnabled(env, chatId, folderId);
          await flushUserSession(env, chatId);
          await answerCallbackQuery(
            cq.id,
            res.ok
              ? (res.enabled ? `🟢 Playlist "${res.folder.name}" EINGESCHALTET!` : `⚪ Playlist "${res.folder.name}" AUSGESCHALTET!`)
              : "⚠️ Playlist nicht gefunden.",
            true
          );
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data.startsWith("plren_")) {
          const folderId = data.replace("plren_", "");
          await answerCallbackQuery(cq.id, "✏️ Schreibe den neuen Playlist-Namen in den Chat.");
          await showFolderRenamePrompt(env, chatId, folderId, false, msgId);
          return;
        }

        if (data.startsWith("pldel_")) {
          const folderId = data.replace("pldel_", "");
          await answerCallbackQuery(cq.id);
          await promptFolderDeleteConfirm(env, chatId, folderId, msgId);
          return;
        }

        // --- D1 IMPORT-QUEUE BATCH CALLBACKS (nur für autorisierte Admins über den Haupt-Bot) ---
        if (data === "impq_step_1" || data === "impq_step_3") {
          const canManageQueue = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
            ? await isTelegramBotAdmin(env, cq.from?.id || chatId)
            : false;
          if (!canManageQueue) {
            await answerCallbackQuery(cq.id, "🔒 Nur für Administratoren erlaubt.", true);
            return;
          }
          const rounds = data === "impq_step_3" ? 3 : 1;
          await answerCallbackQuery(cq.id, `⏳ Verarbeite nächsten Batch (${rounds * 12} Einträge)...`);
          await processNextD1QueueStepAndEditMessage(env, chatId, msgId, rounds);
          return;
        }

        if (data === "impq_clear") {
          const canManageQueue = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
            ? await isTelegramBotAdmin(env, cq.from?.id || chatId)
            : false;
          if (!canManageQueue) {
            await answerCallbackQuery(cq.id, "🔒 Nur für Administratoren erlaubt.", true);
            return;
          }
          await clearImportQueueInD1(env);
          await answerCallbackQuery(cq.id, "🗑️ Import-Warteschlange geleert!", true);
          await editMessageText(
            chatId,
            msgId,
            `🗑️ *IMPORT-WARTESCHLANGE GELEERT*\n${SEP}\nAlle verbleibenden Einträge in der Queue wurden entfernt.`,
            { reply_markup: { inline_keyboard: [buildFooterRow(chatId, true)] } }
          );
          return;
        }

        if (data === "bot_info") {
          await answerCallbackQuery(cq.id, "ℹ️ Öffne Bot-Info & Hilfe...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showBotInfoPost(env, chatId, null);
          } else {
            await showBotInfoPost(env, chatId, msgId);
          }
          return;
        }

        if (data === "info_copy_fallback") {
          await answerCallbackQuery(cq.id, "📋 Text im Nachrichtenkopf antippen zum Kopieren!", false);
          return;
        }

        if (!data.startsWith("ftoglink_")) {
          const promptState = await getUserPromptState(env, chatId);
          if (promptState && promptState.msgId && promptState.msgId !== msgId) {
            await deleteMessage(chatId, promptState.msgId);
            await clearUserPromptState(env, chatId);
          }
        }

        if (!data.startsWith("fdesc_") && !data.startsWith("info_title_") && !data.startsWith("already_saved_") && !data.startsWith("savedinfo_")) {
          await clearExtraMessage(env, chatId, deleteMessage);
        }

        // --- ADMIN PANEL CALLBACKS (/stats xyz — strikt nur für autorisierte Admins über den Haupt-Bot) ---
        if (data === "adm_refresh" || data === "adm_reset" || data.startsWith("adm_tier_")) {
          const canUseAdminCb = !env._isCustomBotWebhook && typeof isTelegramBotAdmin === "function"
            ? await isTelegramBotAdmin(env, cq.from?.id || chatId)
            : false;
          if (!canUseAdminCb) {
            await answerCallbackQuery(cq.id, "🔒 Zugriff verweigert: Nur für Administratoren.", true);
            return;
          }
        }

        if (data === "adm_refresh") {
          await answerCallbackQuery(cq.id, "🔄 Statistiken aktualisiert!");
          await showAdminStatsPanel(env, chatId, msgId);
          return;
        }

        if (data === "adm_reset") {
          runtimeStats.tmdbCalls = 0;
          runtimeStats.telegramCalls = 0;
          runtimeStats.translatorCalls = 0;
          runtimeStats.kvReads = 0;
          runtimeStats.kvWrites = 0;
          runtimeStats.d1Reads = 0;
          runtimeStats.d1Writes = 0;
          runtimeStats.d1Hits = 0;
          runtimeStats.searchQueries = 0;
          runtimeStats.randomSearches = 0;
          runtimeStats.similarSearches = 0;
          runtimeStats.lastSearchTerms = [];
          await answerCallbackQuery(cq.id, "🗑️ Alle Tages-Zähler wurden zurückgesetzt!", true);
          await showAdminStatsPanel(env, chatId, msgId);
          return;
        }

        if (data.startsWith("adm_tier_")) {
          const serviceKey = data.replace("adm_tier_", "");
          const ALLOWED_TIER_KEYS = ["tmdb", "cloudflare", "telegram", "translator"];
          if (!ALLOWED_TIER_KEYS.includes(serviceKey)) {
            await answerCallbackQuery(cq.id, "⚠️ Ungültiger Dienst-Schlüssel.", true);
            return;
          }
          const currentTiers = await getActiveTiers(env);
          const nextLevel = (currentTiers[serviceKey] || "free") === "free" ? "paid" : "free";
          currentTiers[serviceKey] = nextLevel;
          await saveActiveTiers(env, currentTiers);
          await answerCallbackQuery(cq.id, `✅ ${serviceKey.toUpperCase()} Tier auf ${nextLevel.toUpperCase()} umgestellt!`);
          await showAdminStatsPanel(env, chatId, msgId);
          return;
        }

        if (data === "close_fdesc" || data.startsWith("back_overlay_")) {
          await answerCallbackQuery(cq.id, data.startsWith("back_overlay_") ? "🔙 Zurück zur Detailansicht" : "Geschlossen.");
          await deleteMessage(chatId, msgId);
          await clearExtraMessage(env, chatId, null);
          return;
        }

        // --- FILMREIHEN-BROWSER ("🍿 Filmreihen") CALLBACKS ---
        if (data === "browse_collections") {
          await answerCallbackQuery(cq.id, "🍿 Öffne Filmreihen...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showCollectionsBrowser(env, chatId, 1, "", null);
          } else {
            await showCollectionsBrowser(env, chatId, 1, "", msgId);
          }
          return;
        }

        if (data.startsWith("bcol_page_") || data.startsWith("colpage_")) {
          const newPage = parseInt(data.replace(/^(?:bcol_page_|colpage_)/, ""), 10) || 1;
          const activeQuery = memoryFallback.get(`bcol_query_${chatId}`) || "";
          await answerCallbackQuery(cq.id);
          await showCollectionsBrowser(env, chatId, newPage, activeQuery, msgId);
          return;
        }

        if (data === "bcol_rand") {
          const pick = FEATURED_COLLECTIONS[Math.floor(Math.random() * FEATURED_COLLECTIONS.length)];
          await answerCallbackQuery(cq.id, `🎲 Zufällige Reihe: ${pick.name}`);
          await showCollectionDetails(env, chatId, pick.id, "m", "", msgId);
          return;
        }

        if (data === "bcol_search") {
          await answerCallbackQuery(cq.id);
          await editMessageText(chatId, msgId, `🍿 *FILMREIHE SUCHEN*\n${SEP}\nSchreibe den Namen der Filmreihe in den Chat (z.B. _Star Wars_, _Rocky_, _X-Men_):`, {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: "browse_collections" }]]
            }
          });
          await setUserPromptState(env, chatId, msgId, "bcol_search");
          return;
        }

        // --- FILMUNIVERSEN-BROWSER ("🌌 Filmuniversen") CALLBACKS ---
        if (data === "browse_universes") {
          await answerCallbackQuery(cq.id, "🌌 Öffne Filmuniversen...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showUniversesBrowser(env, chatId, 1, null);
          } else {
            await showUniversesBrowser(env, chatId, 1, msgId);
          }
          return;
        }

        if (data.startsWith("buni_page_") || data.startsWith("unipage_")) {
          const newPage = parseInt(data.replace(/^(?:buni_page_|unipage_)/, ""), 10) || 1;
          await answerCallbackQuery(cq.id);
          await showUniversesBrowser(env, chatId, newPage, msgId);
          return;
        }

        if (data === "buni_rand") {
          const pick = CINEMATIC_UNIVERSES[Math.floor(Math.random() * CINEMATIC_UNIVERSES.length)];
          await answerCallbackQuery(cq.id, `🎲 Zufälliges Universum: ${pick.name}`);
          await showUniverseDetails(env, chatId, pick.id, 1, msgId);
          return;
        }

        if (data.startsWith("uni_")) {
          const parts = data.split("_");
          const universeId = parts[1];
          const pageNum = parseInt(parts[2], 10) || 1;
          await answerCallbackQuery(cq.id, "🌌 Lade Filmuniversum...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showUniverseDetails(env, chatId, universeId, pageNum, null);
          } else {
            await showUniverseDetails(env, chatId, universeId, pageNum, msgId);
          }
          return;
        }

        // Sortierung im Filmuniversum: usort_UNIID_PAGE_SORT (Erneutes Tippen kehrt Sortierreihenfolge um)
        if (data.startsWith("usort_")) {
          const parts = data.split("_");
          const universeId = parts[1];
          const pageNum = parseInt(parts[2], 10) || 1;
          const sortAction = parts[3];
          const sortKey = `uni_sort_${chatId}_${universeId}`;
          const prevSort = memoryFallback.get(sortKey) || "year_asc";
          const { nextSort, label } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, label);
          await showUniverseDetails(env, chatId, universeId, pageNum, msgId, nextSort);
          return;
        }

        // Filter im Filmuniversum: ufilt_...
        if (data.startsWith("ufilt_tog_")) {
          const uniId = data.replace("ufilt_tog_", "");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Universum-Filter AKTIV!" : "🔴 Universum-Filter AUS!");
          await showUniverseDetails(env, chatId, uniId, 1, msgId);
          return;
        }
        if (data.startsWith("ufilt_fsk_") || data.startsWith("ufilt_gen_") || data.startsWith("ufilt_era_") || data.startsWith("ufilt_stu_") || data.startsWith("ufilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const uniId = parts.slice(2).join("_");
          memoryFallback.set(`active_list_ctx_${chatId}`, { type: "uni", id: uniId });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        // Filmreihe im Bot abrufen: col_COLLECTIONID_TYPE_ITEMID
        if (data.startsWith("col_")) {
          const parts = data.split("_");
          const collectionId = parts[1];
          const originType = parts[2] || "m";
          const originId = parts[3] || "";
          await answerCallbackQuery(cq.id, "🍿 Lade Filmreihe...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showCollectionDetails(env, chatId, collectionId, originType, originId, null);
          } else {
            await showCollectionDetails(env, chatId, collectionId, originType, originId, msgId);
          }
          return;
        }

        // Sortierung in einer Filmreihe: csort_COLID_SORT (Erneutes Tippen kehrt Sortierreihenfolge um)
        if (data.startsWith("csort_")) {
          const parts = data.split("_");
          const colId = parts[1];
          const sortAction = parts[2];
          const sortKey = `col_sort_${chatId}_${colId}`;
          const prevSort = memoryFallback.get(sortKey) || "year_asc";
          const { nextSort, label, toast } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, toast || label);
          await showCollectionDetails(env, chatId, colId, "m", "", msgId, nextSort);
          return;
        }

        // Filter-Buttons innerhalb einer Filmreihe: cfilt_...
        if (data.startsWith("cfilt_tog_")) {
          const colId = data.replace("cfilt_tog_", "");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Kollektions-Filter AKTIV!" : "🔴 Kollektions-Filter AUS!");
          await showCollectionDetails(env, chatId, colId, "m", "", msgId);
          return;
        }
        if (data.startsWith("cfilt_fsk_") || data.startsWith("cfilt_gen_") || data.startsWith("cfilt_era_") || data.startsWith("cfilt_stu_") || data.startsWith("cfilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const colId = parts.slice(2).join("_");
          memoryFallback.set(`active_col_${chatId}`, colId);
          memoryFallback.set(`active_list_ctx_${chatId}`, { type: "col", id: colId });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        // Person Auswahlmenü: per_PERSONID_TYPE_ITEMID
        if (data.startsWith("per_")) {
          const parts = data.split("_");
          const personId = parts[1];
          const originType = parts[2] || "m";
          const originId = parts[3] || "";
          await answerCallbackQuery(cq.id);
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showPersonActionMenu(env, chatId, personId, originType, originId, null);
          } else {
            await showPersonActionMenu(env, chatId, personId, originType, originId, msgId);
          }
          return;
        }

        // Genre-Zwischenmenü aus der Haupt-Genre-Übersicht ("🎬 Filme" / "📺 Serien"): gsel_TYPE_GENREID
        if (data.startsWith("gsel_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const genreId = parts[2] || "28";
          await answerCallbackQuery(cq.id);
          await showGenreActionMenu(env, chatId, genreId, typeCode, "", msgId);
          return;
        }

        // Genre Auswahlmenü: gen_GENREID_TYPE_ITEMID
        if (data.startsWith("gen_")) {
          const parts = data.split("_");
          const genreId = parts[1];
          const originType = parts[2] || "m";
          const originId = parts[3] || "";
          await answerCallbackQuery(cq.id);
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showGenreActionMenu(env, chatId, genreId, originType, originId, null);
          } else {
            await showGenreActionMenu(env, chatId, genreId, originType, originId, msgId);
          }
          return;
        }

        // Genre Browse ("🆕 Neueste", "🌟 Beliebt", "🔥 Trending", "🏆 Top Bewertet", "💎 Geheimtipps"): gbrowse_TYPE_GENREID_MODE_PAGE
        if (data.startsWith("gbrowse_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const genreId = parts[2] || "all";
          const mode = parts[3] || "trend";
          const pageNum = parseInt(parts[4], 10) || 1;
          const prevCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
          const sortKey = `gbr_sort_${chatId}_${typeCode}_${genreId}_${mode}`;
          const defaultSort = mode === "new" ? "year_desc" : (mode === "top" || mode === "gems") ? "rating_desc" : "pop_desc";
          const prevSort = memoryFallback.get(sortKey) || defaultSort;
          let nextSortOverride = null;

          // Wenn derselbe Tab (z.B. 💎 Geheimtipps, 🆕 Neueste, 🌟 Beliebt) noch einmal angetippt wird -> Sortierreihenfolge umkehren!
          if (prevCtx && prevCtx.type === "gbr" && prevCtx.id === `${typeCode}_${genreId}_${mode}_${pageNum}`) {
            const inverted = invertSortDirection(prevSort);
            nextSortOverride = typeof inverted === "string" ? inverted : inverted.nextSort;
            await answerCallbackQuery(cq.id, "🔄 Sortierung umgekehrt");
          } else {
            await answerCallbackQuery(cq.id, "🎬 Lade Entdecker-Liste...");
          }
          await showGenreBrowseList(env, chatId, typeCode, genreId, mode, pageNum, msgId, nextSortOverride);
          return;
        }

        // Sortierung in Genre-Browse-Listen: gsort_TYPE_GENREID_MODE_PAGE_SORT (Erneutes Tippen kehrt Sortierreihenfolge um)
        if (data.startsWith("gsort_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const genreId = parts[2] || "all";
          const mode = parts[3] || "trend";
          const pageNum = parseInt(parts[4], 10) || 1;
          const sortAction = parts[5];
          const sortKey = `gbr_sort_${chatId}_${typeCode}_${genreId}_${mode}`;
          const defaultSort = mode === "new" ? "year_desc" : (mode === "top" || mode === "gems") ? "rating_desc" : "pop_desc";
          const prevSort = memoryFallback.get(sortKey) || defaultSort;
          const { nextSort, toast, label } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, toast || label);
          await showGenreBrowseList(env, chatId, typeCode, genreId, mode, pageNum, msgId, nextSort);
          return;
        }

        // Filter in Genre-Browse-Listen: gfilt_...
        if (data.startsWith("gfilt_tog_")) {
          const ctxKey = data.replace("gfilt_tog_", "");
          const [typeCode, genreId, mode, pageStr] = ctxKey.split("_");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Genre-Filter AKTIV!" : "🔴 Genre-Filter AUS!");
          await showGenreBrowseList(env, chatId, typeCode || "m", genreId || "all", mode || "trend", parseInt(pageStr, 10) || 1, msgId);
          return;
        }
        if (data.startsWith("gfilt_fsk_") || data.startsWith("gfilt_gen_") || data.startsWith("gfilt_era_") || data.startsWith("gfilt_stu_") || data.startsWith("gfilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const ctxKey = parts.slice(2).join("_");
          memoryFallback.set(`active_list_ctx_${chatId}`, { type: "gbr", id: ctxKey });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        // --- JAHRES-MENÜ & JAHRES-ENTDECKER-LISTEN (Klick auf Jahr in der Detailansicht) ---
        if (data.startsWith("ya_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const year = parts[2] || "2024";
          const originId = parts[3] || "";
          await answerCallbackQuery(cq.id);
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showYearActionMenu(env, chatId, year, typeCode, originId, null);
          } else {
            await showYearActionMenu(env, chatId, year, typeCode, originId, msgId);
          }
          return;
        }

        if (data.startsWith("ybrowse_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const year = parts[2] || "2024";
          const mode = parts[3] || "pop";
          const pageNum = parseInt(parts[4], 10) || 1;
          const originId = parts[5] || "";
          const prevCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
          const sortKey = `ybr_sort_${chatId}_${typeCode}_${year}_${mode}`;
          const defaultSort = (mode === "top" || mode === "gems") ? "rating_desc" : "pop_desc";
          const prevSort = memoryFallback.get(sortKey) || defaultSort;
          let nextSortOverride = null;

          if (prevCtx && prevCtx.type === "ybr" && (prevCtx.id === `${typeCode}_${year}_${mode}_${pageNum}` || prevCtx.id === `${typeCode}_${year}_${mode}_${pageNum}_${originId}`)) {
            const inverted = invertSortDirection(prevSort);
            nextSortOverride = typeof inverted === "string" ? inverted : inverted.nextSort;
            await answerCallbackQuery(cq.id, "🔄 Sortierung umgekehrt");
          } else {
            await answerCallbackQuery(cq.id, `📅 Lade Jahrgang ${year}...`);
          }
          await showYearBrowseList(env, chatId, typeCode, year, mode, pageNum, msgId, nextSortOverride);
          return;
        }

        if (data.startsWith("ysort_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const year = parts[2] || "2024";
          const mode = parts[3] || "pop";
          const pageNum = parseInt(parts[4], 10) || 1;
          const sortAction = parts[5];
          const sortKey = `ybr_sort_${chatId}_${typeCode}_${year}_${mode}`;
          const defaultSort = (mode === "top" || mode === "gems") ? "rating_desc" : "pop_desc";
          const prevSort = memoryFallback.get(sortKey) || defaultSort;
          const { nextSort, label, toast } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, toast || label);
          await showYearBrowseList(env, chatId, typeCode, year, mode, pageNum, msgId, nextSort);
          return;
        }

        if (data.startsWith("yfilt_tog_")) {
          const ctxKey = data.replace("yfilt_tog_", "");
          const [typeCode, year, mode, pageStr] = ctxKey.split("_");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Jahres-Filter AKTIV!" : "🔴 Jahres-Filter AUS!");
          await showYearBrowseList(env, chatId, typeCode || "m", year || "2024", mode || "pop", parseInt(pageStr, 10) || 1, msgId);
          return;
        }
        if (data.startsWith("yfilt_fsk_") || data.startsWith("yfilt_gen_") || data.startsWith("yfilt_era_") || data.startsWith("yfilt_stu_") || data.startsWith("yfilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const ctxKey = parts.slice(2).join("_");
          memoryFallback.set(`active_list_ctx_${chatId}`, { type: "ybr", id: ctxKey });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        // --- KLICKBARE FACETTEN (Studio, Streaming-Plattform, Land, FSK) ---
        if (data.startsWith("facet_")) {
          const parts = data.split("_");
          const kind = parts[1] || "studio";
          const originId = parts.length >= 6 ? (parts[parts.length - 1] || "") : "";
          const pageNum = parseInt(parts[parts.length - 2], 10) || 1;
          const typeCode = parts[parts.length - 3] === "s" ? "s" : "m";
          const val = parts.slice(2, -3).join("_");
          await answerCallbackQuery(cq.id, "✨ Lade Liste…");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showFacetBrowseList(env, chatId, kind, val, typeCode, pageNum, originId, null);
          } else {
            await showFacetBrowseList(env, chatId, kind, val, typeCode, pageNum, originId, msgId);
          }
          return;
        }

        if (data.startsWith("fsort_")) {
          const parts = data.split("_");
          const kind = parts[1] || "studio";
          const sortAction = parts[parts.length - 1] || "pop";
          const originId = parts[parts.length - 2] || "";
          const pageNum = parseInt(parts[parts.length - 3], 10) || 1;
          const typeCode = parts[parts.length - 4] === "s" ? "s" : "m";
          const val = parts.slice(2, -4).join("_");
          const sortKey = `fac_sort_${chatId}_${kind}_${val}_${typeCode}`;
          const prevSort = memoryFallback.get(sortKey) || "pop_desc";
          const { nextSort, toast, label } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, toast || label);
          await showFacetBrowseList(env, chatId, kind, val, typeCode, pageNum, originId, msgId, nextSort);
          return;
        }

        if (data.startsWith("ffilt_tog_")) {
          const ctxKey = data.replace("ffilt_tog_", "");
          const ctxParts = ctxKey.split("_");
          const kind = ctxParts[0] || "studio";
          const originId = ctxParts[ctxParts.length - 1] || "";
          const pageNum = parseInt(ctxParts[ctxParts.length - 2], 10) || 1;
          const typeCode = ctxParts[ctxParts.length - 3] === "s" ? "s" : "m";
          const val = ctxParts.slice(1, -3).join("_");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Listen-Filter AKTIV!" : "🔴 Listen-Filter AUS!");
          await showFacetBrowseList(env, chatId, kind, val, typeCode, pageNum, originId, msgId);
          return;
        }

        if (data.startsWith("ffilt_fsk_") || data.startsWith("ffilt_gen_") || data.startsWith("ffilt_era_") || data.startsWith("ffilt_stu_") || data.startsWith("ffilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const ctxKey = parts.slice(2).join("_");
          const prevCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
          memoryFallback.set(`active_list_ctx_${chatId}`, {
            type: "facet",
            id: ctxKey,
            label: prevCtx?.label || "Liste"
          });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        if (data.startsWith("yrand_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const year = parts[2] || "2024";
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          await answerCallbackQuery(cq.id, `🎲 Suche Zufalls-Titel aus ${year}…`);
          let loadingMsgId = null;
          if (!canEditInPlace) {
            if (msgId) await deleteMessage(chatId, msgId);
            loadingMsgId = await sendLoadingPlaceholder(env, chatId, `yrand_${typeCode}_${year}`, `Jahrgang ${year}`);
          }
          const randPage = Math.floor(Math.random() * 3) + 1;
          const pageData = await fetchYearBrowsePage(env, typeCode, year, "pop", randPage);
          const list = pageData?.results || [];
          if (list.length > 0) {
            const pick = list[Math.floor(Math.random() * list.length)];
            await sendItemCard(
              env,
              chatId,
              pick,
              typeCode,
              null,
              null,
              loadingMsgId,
              null,
              null,
              canEditInPlace ? { editMessageId: msgId } : null
            );
          } else {
            if (loadingMsgId) await deleteMessage(chatId, loadingMsgId);
            await showYearActionMenu(env, chatId, year, typeCode, "", canEditInPlace ? msgId : null);
          }
          return;
        }

        // --- NATIVE EPISODEN-DETAILKARTE (In-Place mit Szenenbild & Vor/Zurück) ---
        if (data.startsWith("epdet_")) {
          const parts = data.split("_");
          const seriesId = parts[1];
          const parsedSeasonNum = parseInt(parts[2], 10);
          const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
          const epNum = parseInt(parts[3], 10) || 1;
          const returnPage = parseInt(parts[4], 10) || 1;
          await answerCallbackQuery(cq.id, "📖 Lade Episode…");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showEpisodeDetailCard(env, chatId, seriesId, seasonNum, epNum, returnPage, null);
          } else {
            await showEpisodeDetailCard(env, chatId, seriesId, seasonNum, epNum, returnPage, msgId);
          }
          return;
        }

        if (data.startsWith("epdetsv_")) {
          const parts = data.split("_");
          const seriesId = parts[1];
          const parsedSeasonNum = parseInt(parts[2], 10);
          const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
          const epNum = parseInt(parts[3], 10) || 1;
          const returnPage = parseInt(parts[4], 10) || 1;
          const res = await saveEpisodeById(env, chatId, seriesId, seasonNum, epNum);
          await answerCallbackQuery(
            cq.id,
            res.saved ? `⭐ "${res.title}" gespeichert!` : `🗑️ "${res.title}" entfernt.`
          );
          await showEpisodeDetailCard(env, chatId, seriesId, seasonNum, epNum, returnPage, cq.message?.photo ? null : msgId);
          return;
        }

        // --- SERIEN-EPISODENLISTE & FAVORITEN ---
        if (data.startsWith("ep_")) {
          const parts = data.split("_");
          const seriesId = parts[1];
          const parsedSeasonNum = parseInt(parts[2], 10);
          const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
          const viewMode = parts[3] || "all";
          const pageNum = parseInt(parts[4], 10) || 1;
          await answerCallbackQuery(cq.id, "📺 Lade Episodenliste...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showSeriesEpisodes(env, chatId, seriesId, seasonNum, viewMode, pageNum, null);
          } else {
            await showSeriesEpisodes(env, chatId, seriesId, seasonNum, viewMode, pageNum, msgId);
          }
          return;
        }

        if (data.startsWith("epsv_")) {
          const parts = data.split("_");
          const seriesId = parts[1];
          const parsedSeasonNum = parseInt(parts[2], 10);
          const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
          const epNum = parseInt(parts[3], 10) || 1;
          const res = await saveEpisodeById(env, chatId, seriesId, seasonNum, epNum);
          await answerCallbackQuery(
            cq.id,
            res.saved ? `⭐ "${res.title}" in deiner Merkliste (Serien) gespeichert!` : `🗑️ "${res.title}" aus den Favoriten entfernt.`
          );
          const listCtx = memoryFallback.get(`active_list_ctx_${chatId}`);
          const viewMode = listCtx?.viewMode || "all";
          const pageNum = listCtx?.page || 1;
          await showSeriesEpisodes(env, chatId, seriesId, seasonNum, viewMode, pageNum, msgId);
          return;
        }

        if (data.startsWith("epall_")) {
          const parts = data.split("_");
          const seriesId = parts[1];
          const parsedSeasonNum = parseInt(parts[2], 10);
          const seasonNum = Number.isFinite(parsedSeasonNum) && parsedSeasonNum >= 0 ? parsedSeasonNum : 1;
          const [sDetails, seasonData, folders, list] = await Promise.all([
            fetchSeriesDetails(env, seriesId),
            fetchSeasonDetails(env, seriesId, seasonNum),
            getFolders(env, chatId),
            getSavedList(env, chatId)
          ]);
          const episodes = seasonData?.episodes || [];
          if (episodes.length > 0) {
            const sTitle = (sDetails?.title || `Serie #${seriesId}`).replace(/\s*\(\d{4}\)$/, "").trim();
            let sFolder = folders.find(f => f.type === "series_show" && (String(f.tmdbRefId) === String(seriesId) || f.name.toLowerCase() === sTitle.toLowerCase()));
            let folderCreated = false;
            if (!sFolder) {
              sFolder = {
                id: `f_ser_${seriesId}`,
                name: sTitle,
                originalName: sTitle,
                tmdbRefId: seriesId,
                type: "series_show",
                linked: true,
                createdAt: Date.now()
              };
              folders.push(sFolder);
              folderCreated = true;
            }
            if (sDetails && !list.some(i => i.contentType === "series" && String(i.tmdbId) === String(seriesId) && i.folderId === sFolder.id)) {
              list.push({
                uid: `s_${seriesId}_${sFolder.id}`,
                tmdbId: seriesId,
                contentType: "series",
                category: "series",
                title: sDetails.title,
                year: sDetails.releaseDate ? sDetails.releaseDate.split("-")[0] : "K. A.",
                fsk: sDetails.fsk || "K. A.",
                genres: sDetails.genres || "Serie",
                folderId: sFolder.id,
                addedAt: Date.now()
              });
            }
            const existingEpKeys = new Set();
            for (const i of list) {
              if (i && i.contentType === "episode" && String(i.seriesId) === String(seriesId) && Number(i.seasonNumber) === Number(seasonNum)) {
                existingEpKeys.add(Number(i.episodeNumber));
              }
            }
            let addedCount = 0;
            for (const ep of episodes) {
              const epNum = Number(ep.episode_number || 1);
              if (!existingEpKeys.has(epNum)) {
                existingEpKeys.add(epNum);
                const sCode = `S${String(seasonNum).padStart(2, "0")}E${String(epNum).padStart(2, "0")}`;
                const epName = ep.name || `Episode ${epNum}`;
                list.push({
                  uid: `ep_${seriesId}_${seasonNum}_${epNum}_${sFolder.id}`,
                  tmdbId: `ep_${seriesId}_${seasonNum}_${epNum}`,
                  contentType: "episode",
                  category: "series",
                  seriesId: Number(seriesId),
                  seriesTitle: sTitle,
                  seasonNumber: Number(seasonNum),
                  episodeNumber: epNum,
                  episodeName: epName,
                  title: `${sCode} – ${epName}`,
                  year: ep.air_date ? ep.air_date.split("-")[0] : "K. A.",
                  fsk: sDetails?.fsk || "K. A.",
                  genres: sDetails?.genres || "Serie",
                  folderId: sFolder.id,
                  addedAt: Date.now()
                });
                addedCount++;
              }
            }
            await Promise.all([
              folderCreated ? saveFolders(env, chatId, folders) : Promise.resolve(),
              saveRawList(env, chatId, list)
            ]);
            await answerCallbackQuery(cq.id, `💾 Staffel ${seasonNum} (${addedCount} neue Episoden) unter "${sTitle}" gespeichert!`, true);
          } else {
            await answerCallbackQuery(cq.id, "Keine Episoden gefunden.");
          }
          await showSeriesEpisodes(env, chatId, seriesId, seasonNum, "all", 1, msgId);
          return;
        }

        // Person Filme & Serien im Bot suchen: pcred_PERSONID_PAGE_TYPE_ITEMID
        if (data.startsWith("pcred_")) {
          const parts = data.split("_");
          const personId = parts[1];
          const pageNum = parseInt(parts[2], 10) || 1;
          const originType = parts[3] || "m";
          const originId = parts[4] || "";
          await answerCallbackQuery(cq.id, "🎬 Lade Filmografie...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await displayPersonCredits(env, chatId, personId, pageNum, originType, originId, null);
          } else {
            await displayPersonCredits(env, chatId, personId, pageNum, originType, originId, msgId);
          }
          return;
        }

        // Sortierung in Person-Filmografie: psort_PERSONID_PAGE_SORT (Erneutes Tippen kehrt Sortierreihenfolge um)
        if (data.startsWith("psort_")) {
          const parts = data.split("_");
          const personId = parts[1];
          const pageNum = parseInt(parts[2], 10) || 1;
          const sortAction = parts[3];
          const sortKey = `per_sort_${chatId}_${personId}`;
          const prevSort = memoryFallback.get(sortKey) || "pop_desc";
          const { nextSort, label } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, label);
          await displayPersonCredits(env, chatId, personId, pageNum, "m", "", msgId, nextSort);
          return;
        }

        // Rollen- & VIP-Filter in Person-Filmografie: pfilt_role_PERSONID_ROLE_TYPE_ORIGIN | pfilt_vip_PERSONID_TYPE_ORIGIN
        if (data.startsWith("pfilt_role_")) {
          const parts = data.split("_");
          const personId = parts[2];
          const roleVal = ["all", "cast", "crew"].includes(parts[3]) ? parts[3] : "all";
          const originType = parts[4] || "m";
          const originId = parts[5] || "";
          memoryFallback.set(`per_role_${chatId}_${personId}`, roleVal);
          const roleMsg = roleVal === "cast" ? "🎭 Nur Schauspiel" : roleVal === "crew" ? "🎬 Nur Regie" : "📋 Alle Rollen";
          await answerCallbackQuery(cq.id, roleMsg);
          await displayPersonCredits(env, chatId, personId, 1, originType, originId, cq.message?.photo ? null : msgId);
          return;
        }

        if (data.startsWith("pfilt_vip_")) {
          const isBotVip = typeof canSeeBotVipInfo === "function" ? await canSeeBotVipInfo(env, chatId) : false;
          if (!isBotVip) {
            await answerCallbackQuery(cq.id, "Nicht verfügbar.");
            return;
          }
          const parts = data.split("_");
          const personId = parts[2];
          const originType = parts[3] || "m";
          const originId = parts[4] || "";
          const vipKey = `per_vip_${chatId}_${personId}`;
          const nextVip = !Boolean(memoryFallback.get(vipKey));
          memoryFallback.set(vipKey, nextVip);
          await answerCallbackQuery(cq.id, nextVip ? "★ Nur VIP-Katalog aktiv!" : "★ Alle Titel sichtbar");
          await displayPersonCredits(env, chatId, personId, 1, originType, originId, cq.message?.photo ? null : msgId);
          return;
        }

        // Filter in Person-Filmografie: pfilt_...
        if (data.startsWith("pfilt_tog_")) {
          const perId = data.replace("pfilt_tog_", "");
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Filmografie-Filter AKTIV!" : "🔴 Filmografie-Filter AUS!");
          await displayPersonCredits(env, chatId, perId, 1, "m", "", msgId);
          return;
        }
        if (data.startsWith("pfilt_fsk_") || data.startsWith("pfilt_gen_") || data.startsWith("pfilt_era_") || data.startsWith("pfilt_stu_") || data.startsWith("pfilt_pla_")) {
          const parts = data.split("_");
          const kind = parts[1];
          const perId = parts.slice(2).join("_");
          memoryFallback.set(`active_list_ctx_${chatId}`, { type: "per", id: perId });
          await answerCallbackQuery(cq.id);
          if (kind === "fsk") await showFskDashboard(env, chatId, msgId, false);
          else if (kind === "gen") await showGenreDashboard(env, chatId, msgId, false);
          else if (kind === "stu") await showStudioDashboard(env, chatId, msgId, false);
          else if (kind === "pla") await showPlatformDashboard(env, chatId, msgId, false);
          else await showEraDashboard(env, chatId, msgId, false);
          return;
        }

        // Einzelnen Film aus einer Kollektion speichern -> Fragen ob als normaler Film oder im Kollektions-Ordner
        if (data.startsWith("csave_") && !data.startsWith("csave_do_col_")) {
          const parts = data.split("_");
          const collectionId = parts[1];
          const movieId = parts[2];
          await answerCallbackQuery(cq.id);
          if (cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await promptCollectionSingleSave(env, chatId, collectionId, movieId, null);
          } else {
            await promptCollectionSingleSave(env, chatId, collectionId, movieId, msgId);
          }
          return;
        }

        if (data.startsWith("csave_do_col_")) {
          const parts = data.split("_");
          const collectionId = parts[3];
          const movieId = parts[4];
          const col = await fetchCollectionDetails(env, collectionId);
          const colName = col?.name || memoryFallback.get(`col_name_${collectionId}`) || "Filmreihe";
          const folder = await findOrCreateSpecialFolder(env, chatId, "collection", collectionId, colName, colName);
          const res = await fetchAndSaveById(env, chatId, "m", movieId, folder.id);
          await answerCallbackQuery(cq.id, `💾 "${res.title}" im Ordner "${folder.name}" gespeichert!`, true);
          await showCollectionDetails(env, chatId, collectionId, "m", movieId, msgId);
          return;
        }

        // Schnell-Speichern: qsave_TYPE_ID
        if (data.startsWith("qsave_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          await answerCallbackQuery(cq.id);
          await showSaveDestinationMenu(env, chatId, typeCode, itemId, msgId);
          return;
        }

        // ALLE Titel einer Kollektion, eines Universums oder einer Person speichern -> Bestätigung anfordern
        if (data.startsWith("saveall_col_") || data.startsWith("saveall_uni_") || data.startsWith("saveall_per_")) {
          const kind = data.startsWith("saveall_col_")
            ? "col"
            : data.startsWith("saveall_uni_")
              ? "uni"
              : "per";
          const parts = data.split("_");
          const refId = parts[2];
          const originType = parts[3] || "m";
          const originId = parts[4] || "";
          await answerCallbackQuery(cq.id);
          await promptConfirmSaveAll(env, chatId, kind, refId, originType, originId, msgId);
          return;
        }

        // Bestätigtes Speichern aller (sichtbaren/gefilterten!) Titel einer Kollektion, eines Universums oder einer Person
        if (data.startsWith("confirm_saveall_")) {
          const parts = data.split("_");
          const kind = parts[2]; // 'col' | 'uni' | 'per'
          const refId = parts.slice(3).join("_");
          const [, settings, targetData, list] = await Promise.all([
            answerCallbackQuery(cq.id, "💾 Speichere Titel im Ordner..."),
            getUserSettings(env, chatId),
            kind === "col"
              ? fetchCollectionDetails(env, refId)
              : (kind === "uni" ? fetchUniverseDetails(env, refId) : fetchPersonDetails(env, refId)),
            getSavedList(env, chatId)
          ]);

          if (kind === "col") {
            const col = targetData;
            if (col && Array.isArray(col.parts)) {
              const sortBy = memoryFallback.get(`col_sort_${chatId}_${refId}`) || "year_asc";
              const { visibleItems, isFiltered } = await filterAndSortMediaList(env, col.parts, settings, sortBy);
              const folderDisplayName = isFiltered ? `${col.name} (Filtered)` : col.name;
              const folder = await findOrCreateSpecialFolder(env, chatId, "collection", col.id, folderDisplayName, col.name);
              const existingInFolder = new Set(
                list.filter(i => i && i.contentType === "movie" && i.folderId === folder.id).map(i => String(i.tmdbId))
              );
              for (const part of visibleItems) {
                const pid = String(part.id);
                if (!existingInFolder.has(pid)) {
                  existingInFolder.add(pid);
                  const yr = (part.release_date || "").split("-")[0] || "K. A.";
                  list.push({
                    uid: `m_${part.id}_${folder.id}`,
                    tmdbId: part.id,
                    contentType: "movie",
                    title: part.title || part.name || "Unbekannt",
                    year: yr,
                    fsk: part.fsk || "FSK Keine Angabe",
                    genres: "Filmreihe",
                    folderId: folder.id,
                    addedAt: Date.now()
                  });
                }
              }
              await Promise.all([
                saveRawList(env, chatId, list),
                saveWishlistViewState(env, chatId, { currentFolderId: folder.id, page: 1 })
              ]);
            }
          } else if (kind === "uni") {
            const uni = targetData;
            if (uni && Array.isArray(uni.parts)) {
              const sortBy = memoryFallback.get(`uni_sort_${chatId}_${refId}`) || "year_asc";
              const { visibleItems, isFiltered } = await filterAndSortMediaList(env, uni.parts, settings, sortBy);
              const folderDisplayName = isFiltered ? `${uni.name} (Filtered)` : uni.name;
              const folder = await findOrCreateSpecialFolder(env, chatId, "universe", uni.id, folderDisplayName, uni.name);
              const existingInFolder = new Set(
                list.filter(i => i && i.contentType === "movie" && i.folderId === folder.id).map(i => String(i.tmdbId))
              );
              for (const part of visibleItems) {
                const pid = String(part.id);
                if (!existingInFolder.has(pid)) {
                  existingInFolder.add(pid);
                  const yr = (part.release_date || "").split("-")[0] || "K. A.";
                  list.push({
                    uid: `m_${part.id}_${folder.id}`,
                    tmdbId: part.id,
                    contentType: "movie",
                    title: part.title || part.name || "Unbekannt",
                    year: yr,
                    fsk: part.fsk || "FSK Keine Angabe",
                    genres: uni.name,
                    folderId: folder.id,
                    addedAt: Date.now()
                  });
                }
              }
              await Promise.all([
                saveRawList(env, chatId, list),
                saveWishlistViewState(env, chatId, { currentFolderId: folder.id, page: 1 })
              ]);
            }
          } else {
            const pData = targetData;
            if (pData && Array.isArray(pData.credits)) {
              const sortBy = memoryFallback.get(`per_sort_${chatId}_${refId}`) || "pop_desc";
              const { visibleItems } = await filterAndSortMediaList(env, pData.credits, settings, sortBy);
              const isDir = pData.department === "Directing";
              const targetCatFolder = isDir ? "cat_dir" : "cat_act";
              const targetCategory = isDir ? "director" : "actor";
              const existingInFolder = new Set(
                list.filter(i => i && i.folderId === targetCatFolder).map(i => `${i.contentType}_${String(i.tmdbId)}`)
              );
              for (const cred of visibleItems.slice(0, 25)) {
                const cType = cred.media_type === "tv" ? "series" : "movie";
                const dedupKey = `${cType}_${String(cred.id)}`;
                if (!existingInFolder.has(dedupKey)) {
                  existingInFolder.add(dedupKey);
                  const prefix = cType === "series" ? "s" : "m";
                  const yr = (cred.release_date || cred.first_air_date || "").split("-")[0] || "K. A.";
                  list.push({
                    uid: `${prefix}_${cred.id}_${targetCatFolder}`,
                    tmdbId: cred.id,
                    contentType: cType,
                    category: targetCategory,
                    personName: pData.name,
                    title: cred.title || cred.name || "Unbekannt",
                    year: yr,
                    fsk: cred.fsk || "FSK Keine Angabe",
                    genres: pData.name,
                    folderId: targetCatFolder,
                    addedAt: Date.now()
                  });
                }
              }
              await Promise.all([
                saveRawList(env, chatId, list),
                saveWishlistViewState(env, chatId, { currentFolderId: targetCatFolder, page: 1 })
              ]);
            }
          }
          await displaySavedList(env, chatId, msgId);
          return;
        }

        // --- MERKLISTEN & ORDNER CALLBACKS ---
        if (data === "wl_open_root") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "root", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_movies") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_movies", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_series") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_series", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_col") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_col", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_uni") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_uni", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_act") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_act", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_open_cat_dir") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "cat_dir", searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data.startsWith("wl_open_")) {
          const folderId = data.replace("wl_open_", "");
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: folderId, searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data.startsWith("delc_")) {
          const uid = data.replace("delc_", "");
          await answerCallbackQuery(cq.id);
          await promptItemDeleteConfirm(env, chatId, uid, msgId);
          return;
        }

        if (data.startsWith("del_confirm_")) {
          const uid = data.replace("del_confirm_", "");
          const listBefore = await getSavedList(env, chatId);
          const targetItem = listBefore.find(i => String(i.uid) === String(uid));
          await removeItemByUid(env, chatId, uid);
          if (targetItem && targetItem.contentType === "series") {
            const wlState = await getWishlistViewState(env, chatId);
            if (wlState.currentFolderId === `f_ser_${targetItem.tmdbId}`) {
              await saveWishlistViewState(env, chatId, { currentFolderId: "cat_series", page: 1 });
            }
            await answerCallbackQuery(cq.id, "🗑️ Serie & zugehörige Episoden aus der Merkliste entfernt!");
          } else {
            await answerCallbackQuery(cq.id, "🗑️ Eintrag aus der Merkliste entfernt!");
          }
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data.startsWith("wl_page_")) {
          const newPage = parseInt(data.replace("wl_page_", ""), 10) || 1;
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { page: newPage });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_sort_abc") {
          const st = await getWishlistViewState(env, chatId);
          const nextSort = st.sortBy === "abc_asc" ? "abc_desc" : "abc_asc";
          await answerCallbackQuery(cq.id, nextSort === "abc_asc" ? "🔤 Sortiert: A–Z" : "🔤 Sortiert: Z–A");
          await saveWishlistViewState(env, chatId, { sortBy: nextSort, page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_sort_date") {
          const st = await getWishlistViewState(env, chatId);
          const nextSort = st.sortBy === "added_desc" ? "added_asc" : "added_desc";
          await answerCallbackQuery(cq.id, nextSort === "added_desc" ? "🕒 Sortiert: Neueste zuerst" : "🕒 Sortiert: Älteste zuerst");
          await saveWishlistViewState(env, chatId, { sortBy: nextSort, page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_sort_year") {
          const st = await getWishlistViewState(env, chatId);
          const nextSort = st.sortBy === "year_desc" ? "year_asc" : "year_desc";
          await answerCallbackQuery(cq.id, nextSort === "year_desc" ? "📅 Sortiert: Erscheinungsjahr ▼" : "📅 Sortiert: Erscheinungsjahr ▲");
          await saveWishlistViewState(env, chatId, { sortBy: nextSort, page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_rand") {
          const list = (await getSavedList(env, chatId)).filter(i => i.contentType !== "episode");
          if (!list.length) {
            await answerCallbackQuery(cq.id, "Deine Merkliste ist leer!", true);
            return;
          }
          const pick = list[Math.floor(Math.random() * list.length)];
          await answerCallbackQuery(cq.id, `🎲 Zufalls-Treffer: ${pick.title}`);
          if (msgId) await deleteMessage(chatId, msgId);
          const typeCode = pick.contentType === "series" ? "s" : "m";
          const loadingMsgId = await sendLoadingPlaceholder(env, chatId, "wl_rand", pick.title, `🎲 Zufalls-Titel aus Merkliste: *${escapeMd(pick.title)}*`);
          await sendItemCard(env, chatId, { id: pick.tmdbId }, typeCode, null, cq.id, loadingMsgId, null, "saved");
          return;
        }

        if (data === "wl_search") {
          await answerCallbackQuery(cq.id);
          await editMessageText(chatId, msgId, `🔍 *MERKLISTE DURCHSUCHEN*\n${SEP}\nSchreibe Titel, Jahr oder Genre in den Chat:`, {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: "wl_back" }]]
            }
          });
          await setUserPromptState(env, chatId, msgId, "wl_search");
          return;
        }

        if (data === "wl_clear_search") {
          await answerCallbackQuery(cq.id, "Suchfilter zurückgesetzt.");
          await saveWishlistViewState(env, chatId, { searchQuery: "", page: 1 });
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "wl_new_folder") {
          await answerCallbackQuery(cq.id);
          await editMessageText(chatId, msgId, `➕ *NEUEN ORDNER ERSTELLEN*\n${SEP}\nSchreibe den Ordnernamen in den Chat:`, {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: "wl_back" }]]
            }
          });
          await setUserPromptState(env, chatId, msgId, "new_folder_only");
          return;
        }

        if (data.startsWith("wl_where_")) {
          const uid = data.replace("wl_where_", "");
          await answerCallbackQuery(cq.id);
          await showWishlistWhereToSearchMenu(env, chatId, uid, msgId);
          return;
        }

        if (data.startsWith("fedit_")) {
          const folderId = data.replace("fedit_", "");
          await answerCallbackQuery(cq.id);
          await showFolderRenamePrompt(env, chatId, folderId, false, msgId);
          return;
        }

        if (data.startsWith("ftoglink_")) {
          const parts = data.split("_");
          const unlinkVal = parts[parts.length - 1] === "1";
          const folderId = parts.slice(1, parts.length - 1).join("_");
          await answerCallbackQuery(cq.id, unlinkVal ? "🔗 Verlinkung wird aufgelöst (✅)" : "🔗 Kollektionsverlinkung bleibt erhalten (❌)");
          await showFolderRenamePrompt(env, chatId, folderId, unlinkVal, msgId);
          return;
        }

        if (data.startsWith("fdel_") && !data.startsWith("fdel_confirm_")) {
          const folderId = data.replace("fdel_", "");
          await answerCallbackQuery(cq.id);
          await promptFolderDeleteConfirm(env, chatId, folderId, msgId);
          return;
        }

        if (data.startsWith("fdel_confirm_all_") || data.startsWith("fdel_confirm_keep_")) {
          const keepItems = data.startsWith("fdel_confirm_keep_");
          const folderId = data.replace(/^fdel_confirm_(?:all|keep)_/, "");
          let [folders, list] = await Promise.all([
            getFolders(env, chatId),
            getSavedList(env, chatId)
          ]);
          const targetFolder = folders.find(f => f.id === folderId);
          if (keepItems && targetFolder?.type !== "series_show") {
            list = list.map(i => i.folderId === folderId ? { ...i, folderId: i.contentType === "series" ? "cat_series" : "cat_movies" } : i);
          } else {
            const deletedSeriesIds = new Set(
              list
                .filter(i => i.folderId === folderId && i.contentType === "series" && i.tmdbId)
                .map(i => String(i.tmdbId))
            );
            if (targetFolder?.type === "series_show" && targetFolder.tmdbRefId) {
              deletedSeriesIds.add(String(targetFolder.tmdbRefId));
            }
            list = list.filter(i => {
              if (i.folderId === folderId) return false;
              if (i.contentType === "episode" && deletedSeriesIds.has(String(i.seriesId))) return false;
              if (i.contentType === "series" && deletedSeriesIds.has(String(i.tmdbId))) return false;
              return true;
            });
          }
          folders = folders.filter(f => f.id !== folderId);
          await Promise.all([
            saveRawList(env, chatId, list),
            saveFolders(env, chatId, folders)
          ]);
          await cleanupEmptyFolders(env, chatId);
          const nextFolderId = targetFolder?.type === "series_show" ? "cat_series" : "root";
          await saveWishlistViewState(env, chatId, { currentFolderId: nextFolderId, page: 1 });
          await answerCallbackQuery(cq.id, targetFolder?.type === "series_show" ? "🗑️ Serie & Episoden wurden gelöscht!" : "🗑️ Ordner wurde gelöscht!");
          await displaySavedList(env, chatId, msgId);
          return;
        }

        if (data === "retry_last_search") {
          await answerCallbackQuery(cq.id, "🔄 Suche wird neu gestartet...");
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          if (query) {
            await displaySearchResults(env, chatId, query, state?.page || 1, msgId, state?.sortBy, state?.ignoreFilters);
          } else {
            await deleteMessage(chatId, msgId);
            const sent = await sendMessage(chatId, `🔍 *TITEL SUCHEN*\n${SEP}\nSchreibe den gesuchten Film, die Serie oder Person in den Chat:`, {
              reply_markup: {
                inline_keyboard: [buildFooterRow(chatId, true)]
              }
            });
            if (sent && sent.result) {
              await setUserPromptState(env, chatId, sent.result.message_id, "search");
            }
          }
          return;
        }

        // Filter temporär nur für diese Suche deaktivieren, wenn alle Treffer herausgefiltert wurden
        if (data === "search_temp_nofilter") {
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          if (!query) {
            await answerCallbackQuery(cq.id, "Bitte starte zuerst eine Suche.");
            return;
          }
          await answerCallbackQuery(cq.id, "🔓 Filter für diese Suche temporär deaktiviert – zeige alle Treffer!");
          await displaySearchResults(env, chatId, query, 1, msgId, state?.sortBy || "pop_desc", true);
          return;
        }

        // Temporär deaktivierte Filter für die aktuelle Suche wieder einschalten
        if (data === "search_reenable_filter") {
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          if (!query) {
            await answerCallbackQuery(cq.id, "Bitte starte zuerst eine Suche.");
            return;
          }
          await answerCallbackQuery(cq.id, "🔒 Filter wieder aktiviert!");
          await displaySearchResults(env, chatId, query, 1, msgId, state?.sortBy || "pop_desc", false);
          return;
        }

        if (data === "main_menu") {
          await answerCallbackQuery(cq.id);
          const firstName = cq.message.chat?.first_name || "Filmfreund";
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await initialMenu(env, chatId, firstName, null);
          } else {
            await initialMenu(env, chatId, firstName, msgId || null);
          }
          return;
        }

        if (data === "trigger_search") {
          await answerCallbackQuery(cq.id);
          const promptTextV2 =
            `🔍 *${escapeMdV2("TITEL SUCHEN")}*\n` +
            `${escapeMdV2(SEP)}\n` +
            `${escapeMdV2("Schreibe den gesuchten Film, die Serie oder Person in den Chat:")}\n\n` +
            `💡 _${escapeMdV2("Tipp: Auch direkt per @-Inline-Suche mit Vorschaubildern möglich.")}_`;
          const promptOpts = {
            parse_mode: "MarkdownV2",
            link_preview_options: { is_disabled: true },
            reply_markup: {
              inline_keyboard: [
                [{ text: "🔎 Direkt per Inline suchen", switch_inline_query_current_chat: "" }],
                buildFooterRow(chatId, true)
              ]
            }
          };
          if (msgId && !cq.message?.photo) {
            const edited = await editMessageText(chatId, msgId, promptTextV2, promptOpts);
            if (edited) {
              await setUserPromptState(env, chatId, msgId, "search");
              return;
            }
          }
          if (msgId) await deleteMessage(chatId, msgId);
          const sent = await sendMessage(chatId, promptTextV2, promptOpts);
          if (sent && sent.result) {
            await setUserPromptState(env, chatId, sent.result.message_id, "search");
          }
          return;
        }

        // Sortierung in den Suchergebnissen: ssort_pop | ssort_rating | ssort_year (Erneutes Tippen kehrt Sortierreihenfolge um)
        if (data.startsWith("ssort_")) {
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          if (!query) {
            await answerCallbackQuery(cq.id, "Bitte starte zuerst eine Suche.");
            return;
          }
          const sortAction = data.replace("ssort_", "");
          const prevSort = state?.sortBy || "pop_desc";
          const { nextSort, label } = resolveNextSort(prevSort, sortAction);
          await answerCallbackQuery(cq.id, label);
          await displaySearchResults(env, chatId, query, state?.page || 1, msgId, nextSort, state?.ignoreFilters);
          return;
        }

        // Paginierung in den Suchergebnissen: spg_p_X oder spg_n_X
        if (data.startsWith("spg_")) {
          const parts = data.split("_");
          const newPage = parseInt(parts[2], 10) || 1;
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          await answerCallbackQuery(cq.id);
          if (query) {
            await displaySearchResults(env, chatId, query, newPage, msgId, state?.sortBy, state?.ignoreFilters);
          } else {
            await sendMessage(chatId, "Suchzeit abgelaufen. Bitte neu suchen:", {
              reply_markup: { inline_keyboard: [[{ text: "🔍 Suchen", callback_data: "trigger_search" }]] }
            });
          }
          return;
        }

        // Live-Filterung direkt während der Suche
        if (data === "sfilt_toggle_global") {
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(cq.id, settings.filtersActive ? "🟢 Filter für Suche AKTIVIERT!" : "🔴 Filter für Suche DEAKTIVIERT!");
          const state = await getSearchState(env, chatId);
          const query = state?.query || extractQueryFromSearchMessage(cq.message?.text);
          if (query) {
            await displaySearchResults(env, chatId, query, 1, msgId, state?.sortBy, false);
          } else {
            await showSettingsOverview(env, chatId, msgId, "search");
          }
          return;
        }

        if (data === "sfilt_open_fsk") {
          await answerCallbackQuery(cq.id);
          await showFskDashboard(env, chatId, msgId, true);
          return;
        }

        if (data === "sfilt_open_genre") {
          await answerCallbackQuery(cq.id);
          await showGenreDashboard(env, chatId, msgId, true);
          return;
        }

        if (data === "sfilt_open_era") {
          await answerCallbackQuery(cq.id);
          await showEraDashboard(env, chatId, msgId, true);
          return;
        }

        if (data === "sfilt_open_studio") {
          await answerCallbackQuery(cq.id);
          await showStudioDashboard(env, chatId, msgId, true);
          return;
        }

        if (data === "sfilt_open_platform") {
          await answerCallbackQuery(cq.id);
          await showPlatformDashboard(env, chatId, msgId, true);
          return;
        }

        if (data === "smedia_only") {
          await answerCallbackQuery(cq.id, "🔍 Lade Titel-Treffer...");
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
          }
          const state = await getSearchState(env, chatId);
          if (state && state.query) {
            await displaySearchResults(env, chatId, state.query, 1, (msgId && !cq.message?.photo) ? msgId : null, state.sortBy, state.ignoreFilters, true);
          } else {
            await initialMenu(env, chatId);
          }
          return;
        }

        if (data === "back_to_search") {
          await answerCallbackQuery(cq.id);
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          if (!canEditInPlace && msgId) await deleteMessage(chatId, msgId);
          const state = await getSearchState(env, chatId);
          if (state && state.query) {
            await displaySearchResults(env, chatId, state.query, state.page || 1, canEditInPlace ? msgId : null, state.sortBy, state.ignoreFilters, true);
          } else {
            await initialMenu(env, chatId, cq.message.chat?.first_name || "Filmfreund", canEditInPlace ? msgId : null);
          }
          return;
        }

        if (data.startsWith("sdet_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];

          const targetName = memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`;
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          await answerCallbackQuery(cq.id, canEditInPlace ? "🎬 Lade Titel…" : undefined);

          let loadingMsgId = null;
          if (!canEditInPlace) {
            if (msgId) await deleteMessage(chatId, msgId);
            loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_${typeCode}_${itemId}`, targetName);
          }

          const mockItem = { id: itemId };
          const hasOrigin = memoryFallback.has(`card_origin_${chatId}_${typeCode}_${itemId}`);
          await sendItemCard(
            env,
            chatId,
            mockItem,
            typeCode,
            null,
            null,
            loadingMsgId,
            null,
            hasOrigin ? "keep_origin" : "search",
            canEditInPlace ? { editMessageId: msgId } : null
          );
          return;
        }

        if (data === "type_m" || data === "type_s") {
          const typeCode = data === "type_m" ? "m" : "s";
          await answerCallbackQuery(cq.id);
          await showGenres(env, chatId, typeCode, msgId);
          return;
        }

        // Wenn die Merkliste über das Hauptmenü ("💾 Merkliste" / show_saved) geöffnet wird, IMMER den Grundordner ("root") öffnen!
        if (data === "show_saved") {
          await answerCallbackQuery(cq.id);
          await saveWishlistViewState(env, chatId, { currentFolderId: "root", searchQuery: "", page: 1 });
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await displaySavedList(env, chatId, null);
          } else {
            await displaySavedList(env, chatId, msgId);
          }
          return;
        }

        // Interner Zurück-Button innerhalb der Merkliste (behält aktuellen Unterordner bei)
        if (data === "wl_back") {
          await answerCallbackQuery(cq.id);
          if (msgId && cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await displaySavedList(env, chatId, null);
          } else {
            await displaySavedList(env, chatId, msgId);
          }
          return;
        }

        if (data === "settings_menu") {
          await answerCallbackQuery(cq.id);
          await showSettingsOverview(env, chatId, msgId);
          return;
        }

        if (data === "toggle_global_filters") {
          const settings = await getUserSettings(env, chatId);
          settings.filtersActive = !(settings.filtersActive !== false);
          await saveUserSettings(env, chatId, settings);
          const statusText = settings.filtersActive ? "🟢 Filter AKTIVIERT!" : "🔴 Filter DEAKTIVIERT!";
          await answerCallbackQuery(cq.id, statusText, true);
          await showSettingsOverview(env, chatId, msgId);
          return;
        }

        if (data === "toggle_unreleased") {
          const settings = await getUserSettings(env, chatId);
          settings.showUnreleased = !Boolean(settings.showUnreleased);
          await saveUserSettings(env, chatId, settings);
          const statusText = settings.showUnreleased
            ? "🗓️ Unveröffentlichte Filme/Serien werden nun ANGEZEIGT!"
            : "🗓️ Unveröffentlichte Filme/Serien werden wieder AUSGEBLENDET!";
          await answerCallbackQuery(cq.id, statusText, true);
          await showSettingsOverview(env, chatId, msgId);
          return;
        }

        if (data === "open_fsk_dash") {
          await answerCallbackQuery(cq.id);
          await showFskDashboard(env, chatId, msgId);
          return;
        }

        if (data === "open_genre_dash") {
          await answerCallbackQuery(cq.id);
          await showGenreDashboard(env, chatId, msgId);
          return;
        }

        if (data === "open_studio_dash") {
          await answerCallbackQuery(cq.id);
          await showStudioDashboard(env, chatId, msgId);
          return;
        }

        if (data === "open_platform_dash") {
          await answerCallbackQuery(cq.id);
          await showPlatformDashboard(env, chatId, msgId);
          return;
        }

        if (data.startsWith("toggle_studio_")) {
          const studioId = data.replace("toggle_studio_", "");
          const settings = await getUserSettings(env, chatId);
          const stObj = STUDIO_OPTIONS.find(s => s.id === studioId);
          const label = stObj ? stObj.label : studioId;
          const nextState = cycleIncludeExcludeSetting(settings, "includedStudios", "excludedStudios", studioId);
          await saveUserSettings(env, chatId, settings);
          const msg = nextState === "included"
            ? `🟢 "${label}" eingeschlossen (Nur diese)!`
            : nextState === "excluded"
              ? `❌ "${label}" ausgeschlossen (Gesperrt)!`
              : `⚪ "${label}" auf neutral gesetzt!`;
          await answerCallbackQuery(cq.id, msg);
          await showStudioDashboard(env, chatId, msgId);
          return;
        }

        if (data.startsWith("toggle_platform_")) {
          const platformId = data.replace("toggle_platform_", "");
          const settings = await getUserSettings(env, chatId);
          const plObj = PLATFORM_OPTIONS.find(p => p.id === platformId);
          const label = plObj ? plObj.label : platformId;
          const nextState = cycleIncludeExcludeSetting(settings, "includedPlatforms", "excludedPlatforms", platformId);
          await saveUserSettings(env, chatId, settings);
          const msg = nextState === "included"
            ? `🟢 "${label}" eingeschlossen (Nur diese)!`
            : nextState === "excluded"
              ? `❌ "${label}" ausgeschlossen (Gesperrt)!`
              : `⚪ "${label}" auf neutral gesetzt!`;
          await answerCallbackQuery(cq.id, msg);
          await showPlatformDashboard(env, chatId, msgId);
          return;
        }

        if (data === "toggle_vip_only") {
          const isBotVip = typeof canSeeBotVipInfo === "function" ? await canSeeBotVipInfo(env, chatId) : false;
          if (!isBotVip) {
            await answerCallbackQuery(cq.id, "Nicht verfügbar.");
            return;
          }
          const settings = await getUserSettings(env, chatId);
          settings.onlyVipStreams = !Boolean(settings.onlyVipStreams);
          await saveUserSettings(env, chatId, settings);
          await answerCallbackQuery(
            cq.id,
            settings.onlyVipStreams ? "★ Nur VIP-Katalog-Titel aktiviert!" : "★ Alle Titel wieder sichtbar!"
          );
          await showSettingsOverview(env, chatId, msgId);
          return;
        }

        if (data.startsWith("reset_filt_")) {
          const cat = data.replace("reset_filt_", "");
          const settings = await getUserSettings(env, chatId);
          if (cat === "fsk") {
            settings.includedFsk = [];
            settings.excludedFsk = [];
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 FSK-Filter zurückgesetzt!");
            await showFskDashboard(env, chatId, msgId);
          } else if (cat === "genres") {
            settings.includedGenres = [];
            settings.excludedGenres = [];
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 Genre-Filter zurückgesetzt!");
            await showGenreDashboard(env, chatId, msgId);
          } else if (cat === "studios") {
            settings.includedStudios = [];
            settings.excludedStudios = [];
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 Studio-Filter zurückgesetzt!");
            await showStudioDashboard(env, chatId, msgId);
          } else if (cat === "platforms") {
            settings.includedPlatforms = [];
            settings.excludedPlatforms = [];
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 Plattform-Filter zurückgesetzt!");
            await showPlatformDashboard(env, chatId, msgId);
          } else if (cat === "eras") {
            settings.includedEras = [];
            settings.excludedEras = [];
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 Epochen-Filter zurückgesetzt!");
            await showEraDashboard(env, chatId, msgId);
          } else {
            settings.includedFsk = [];
            settings.excludedFsk = [];
            settings.includedGenres = [];
            settings.excludedGenres = [];
            settings.includedStudios = [];
            settings.excludedStudios = [];
            settings.includedPlatforms = [];
            settings.excludedPlatforms = [];
            settings.includedEras = [];
            settings.excludedEras = [];
            settings.showUnreleased = false;
            settings.onlyVipStreams = false;
            settings.filtersActive = true;
            await saveUserSettings(env, chatId, settings);
            await answerCallbackQuery(cq.id, "🔄 Alle Filter zurückgesetzt!");
            await showSettingsOverview(env, chatId, msgId);
          }
          return;
        }

        if (data.startsWith("toggle_fsk_")) {
          const fsk = data.replace("toggle_fsk_", "");
          const settings = await getUserSettings(env, chatId);
          const nextState = cycleIncludeExcludeSetting(settings, "includedFsk", "excludedFsk", fsk);
          await saveUserSettings(env, chatId, settings);
          const fskLabel = formatFskCompact(fsk);
          const msg = nextState === "included"
            ? `🟢 ${fskLabel} eingeschlossen (Nur diese)!`
            : nextState === "excluded"
              ? `❌ ${fskLabel} ausgeschlossen (Gesperrt)!`
              : `⚪ ${fskLabel} auf neutral gesetzt!`;
          await answerCallbackQuery(cq.id, msg);
          await showFskDashboard(env, chatId, msgId);
          return;
        }

        if (data === "open_era_dash") {
          await answerCallbackQuery(cq.id);
          await showEraDashboard(env, chatId, msgId);
          return;
        }

        if (data.startsWith("toggle_era_")) {
          const eraId = data.replace("toggle_era_", "");
          const settings = await getUserSettings(env, chatId);
          const eraObj = ERA_OPTIONS.find(e => e.id === eraId);
          const label = eraObj ? eraObj.label : eraId;
          const nextState = cycleIncludeExcludeSetting(settings, "includedEras", "excludedEras", eraId);
          await saveUserSettings(env, chatId, settings);
          const msg = nextState === "included"
            ? `🟢 "${label}" eingeschlossen (Nur diese)!`
            : nextState === "excluded"
              ? `❌ "${label}" ausgeschlossen (Gesperrt)!`
              : `⚪ "${label}" auf neutral gesetzt!`;
          await answerCallbackQuery(cq.id, msg);
          await showEraDashboard(env, chatId, msgId);
          return;
        }

        if (data.startsWith("toggle_genre_")) {
          const genre = data.replace("toggle_genre_", "");
          const settings = await getUserSettings(env, chatId);
          const nextState = cycleIncludeExcludeSetting(settings, "includedGenres", "excludedGenres", genre);
          await saveUserSettings(env, chatId, settings);
          const msg = nextState === "included"
            ? `🟢 "${genre}" eingeschlossen (Include)!`
            : nextState === "excluded"
              ? `❌ "${genre}" ausgeschlossen (Exclude)!`
              : `⚪ "${genre}" auf neutral gesetzt!`;
          await answerCallbackQuery(cq.id, msg);
          await showGenreDashboard(env, chatId, msgId);
          return;
        }

        if (data.startsWith("sd_")) {
          const uidOrIdx = data.replace("sd_", "");
          const list = await getSavedList(env, chatId);
          const itemObj = list.find(i => String(i.uid) === String(uidOrIdx)) || list[parseInt(uidOrIdx, 10)];
          if (itemObj) {
            if (itemObj.contentType === "episode" && itemObj.seriesId) {
              await answerCallbackQuery(cq.id);
              await showSeriesEpisodes(env, chatId, itemObj.seriesId, itemObj.seasonNumber != null ? Number(itemObj.seasonNumber) : 1, "all", 1, msgId);
              return;
            }
            const itemTitle = itemObj.title || "Gespeicherter Titel";
            await answerCallbackQuery(cq.id);
            await deleteMessage(chatId, msgId);
            const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sd_${uidOrIdx}`, itemTitle);

            const typeCode = itemObj.contentType === "series" ? "s" : "m";
            const mockItem = { id: itemObj.tmdbId };
            await sendItemCard(env, chatId, mockItem, typeCode, null, cq.id, loadingMsgId, null, "saved");
          } else {
            await answerCallbackQuery(cq.id, "Eintrag nicht mehr vorhanden.", true);
          }
          return;
        }

        // Optional: VIP-Verfügbarkeits-Benachrichtigung umschalten ("🔔 Benachrichtigen, sobald im VIP")
        if (data.startsWith("vipalert_")) {
          if (isGroupOrChannelChat(chatId)) {
            await answerCallbackQuery(cq.id, "🔒 Nur im privaten Bot-Chat verfügbar.", true);
            return;
          }
          const parts = data.split("_");
          const typeCode = parts[1] === "s" ? "s" : (parts[1] === "m" ? "m" : "");
          const itemId = Number(parts[2] || 0);
          if (!typeCode || !Number.isInteger(itemId) || itemId <= 0) {
            await answerCallbackQuery(cq.id, "Ungültige Titel-ID.", true);
            return;
          }
          const isBotVip = typeof canSeeBotVipInfo === "function" ? await canSeeBotVipInfo(env, chatId) : false;
          if (!isBotVip) {
            await answerCallbackQuery(cq.id, "🔒 Nur für verifizierte VIP-Konten verfügbar.", true);
            return;
          }
          if (typeof tpV20ToggleBotWatchAlert !== "function") {
            await answerCallbackQuery(cq.id, "Benachrichtigungsdienst derzeit nicht verfügbar.", true);
            return;
          }
          const toggleRes = await tpV20ToggleBotWatchAlert(env, chatId, typeCode, itemId);
          if (!toggleRes || !toggleRes.ok) {
            const errMsg = toggleRes?.error === "ALERT_LIMIT_REACHED"
              ? "Maximal 100 aktive Benachrichtigungen erreicht."
              : "Konnte Benachrichtigung nicht speichern.";
            await answerCallbackQuery(cq.id, errMsg, true);
            return;
          }
          if (toggleRes.already_available) {
            await answerCallbackQuery(cq.id, "🎉 Dieser Titel ist bereits im VIP-Katalog verfügbar!", true);
          } else if (toggleRes.active) {
            await answerCallbackQuery(cq.id, "🔔 Aktiv! Ich benachrichtige dich, sobald der Titel im VIP-Katalog ist.", false);
          } else {
            await answerCallbackQuery(cq.id, "🔕 VIP-Benachrichtigung deaktiviert.", false);
          }
          await sendItemCard(env, chatId, { id: itemId }, typeCode, null, null, null, null, "keep_origin", { editMsgId: msgId });
          return;
        }

        // Wenn ein Film bereits in der Merkliste ist ("💾 In Merkliste" angetippt) -> zeige Speicherort(e), "💾 Merkliste zeigen" & "🗑️ Film löschen"
        if (data.startsWith("savedinfo_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const itemId = parts[2] || "";
          await answerCallbackQuery(cq.id, "💾 Zeige Speicherort(e) in der Merkliste...");
          if (cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showSavedItemLocationsMenu(env, chatId, typeCode, itemId, null);
          } else {
            await showSavedItemLocationsMenu(env, chatId, typeCode, itemId, msgId);
          }
          return;
        }

        // Komplettes Löschen aller Instanzen eines Films aus der Merkliste ("🗑️ Film löschen")
        if (data.startsWith("delallitem_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const itemId = parts[2] || "";
          const contentType = typeCode === "m" ? "movie" : "series";
          await removeAllInstancesOfItem(env, chatId, itemId, contentType);
          await answerCallbackQuery(cq.id, "🗑️ Titel wurde aus der Merkliste entfernt!", true);
          if (msgId) await deleteMessage(chatId, msgId);
          const targetName = memoryFallback.get(`title_cache_${typeCode}_${itemId}`) || `Titel #${itemId}`;
          const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_${typeCode}_${itemId}`, targetName);
          await sendItemCard(env, chatId, { id: itemId }, typeCode, null, null, loadingMsgId, null, "keep_origin");
          return;
        }

        // In weiterem Ordner speichern erzwingen: sc_force_TYPE_ID
        if (data.startsWith("sc_force_")) {
          const parts = data.split("_");
          const typeCode = parts[2] || "m";
          const itemId = parts[3] || "";
          await answerCallbackQuery(cq.id);
          if (cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showSaveDestinationMenu(env, chatId, typeCode, itemId, null);
          } else {
            await showSaveDestinationMenu(env, chatId, typeCode, itemId, msgId);
          }
          return;
        }

        if (data.startsWith("sc_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          await answerCallbackQuery(cq.id);
          if (cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showSaveDestinationMenu(env, chatId, typeCode, itemId, null);
          } else {
            await showSaveDestinationMenu(env, chatId, typeCode, itemId, msgId);
          }
          return;
        }

        if (data.startsWith("svto_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          const folderTarget = parts.slice(3).join("_");
          const targetFolderId = folderTarget === "main" ? null : folderTarget;

          const res = await fetchAndSaveById(env, chatId, typeCode, itemId, targetFolderId);
          await answerCallbackQuery(cq.id, `💾 "${res.title}" gespeichert!`, false);
          if (msgId) await deleteMessage(chatId, msgId);
          const loadingMsgId = await sendLoadingPlaceholder(env, chatId, `sdet_${typeCode}_${itemId}`, res.title);
          await sendItemCard(env, chatId, { id: itemId }, typeCode, null, null, loadingMsgId, null, "keep_origin");
          return;
        }

        if (data.startsWith("svnewf_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          await answerCallbackQuery(cq.id);
          await editMessageText(chatId, msgId, `➕ *NEUEN ORDNER ANLEGEN*\n${SEP}\nSchreibe den Ordnernamen in den Chat:`, {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: `sc_${typeCode}_${itemId}` }]]
            }
          });
          await setUserPromptState(env, chatId, msgId, "new_folder_and_save", { typeCode, itemId });
          return;
        }

        if (data.startsWith("svsearchf_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          await answerCallbackQuery(cq.id);
          await editMessageText(chatId, msgId, `🔍 *ORDNER SUCHEN*\n${SEP}\nSchreibe einen Teil des Ordnernamens:`, {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ Abbrechen", callback_data: `sc_${typeCode}_${itemId}` }]]
            }
          });
          await setUserPromptState(env, chatId, msgId, "search_folder_for_save", { typeCode, itemId });
          return;
        }

        if (data.startsWith("info_title_")) {
          await answerCallbackQuery(cq.id, "Titel im Text antippen für Optionen! 🎬", false);
          return;
        }

        if (data.startsWith("fdesc_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          await sendFullDescriptionOverlay(env, chatId, typeCode, itemId, cq.id);
          return;
        }

        // ÄHNLICHE-TITEL-KARUSSELL (In-Place editMessageText + Poster-Wechsel):
        // 0) "simnav_TYPE_ANCHORID_INDEX" -> Blättert im Karussell deterministisch vor/zurück ohne Nachricht zu löschen!
        if (data.startsWith("simnav_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const anchorId = parts[2];
          const targetIdx = parseInt(parts[3], 10);
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          await executeSimilarSearch(
            env,
            chatId,
            typeCode,
            anchorId,
            true,
            cq.id,
            canEditInPlace ? null : msgId,
            Number.isFinite(targetIdx) ? targetIdx : 0,
            canEditInPlace ? msgId : null
          );
          return;
        }

        // 1) "simanchor_TYPE_ID" -> Nächste Alternative zum ursprünglichen Anker-Film
        if (data.startsWith("simanchor_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const anchorId = parts[2];
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          await executeSimilarSearch(
            env,
            chatId,
            typeCode,
            anchorId,
            true,
            cq.id,
            canEditInPlace ? null : msgId,
            null,
            canEditInPlace ? msgId : null
          );
          return;
        }

        // 2) "sim_TYPE_ID" -> Startet Karussell ähnlicher Titel zum aktuellen Film (setzt neuen Anker)
        if (data.startsWith("sim_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const itemId = parts[2];
          const canEditInPlace = Boolean(msgId && !cq.message?.photo);
          await executeSimilarSearch(
            env,
            chatId,
            typeCode,
            itemId,
            false,
            cq.id,
            canEditInPlace ? null : msgId,
            0,
            canEditInPlace ? msgId : null
          );
          return;
        }

        if (data.startsWith("already_saved_")) {
          const itemId = data.replace("already_saved_", "");
          await answerCallbackQuery(cq.id, "💾 Öffne Speicherort-Übersicht...", false);
          if (cq.message?.photo) {
            await deleteMessage(chatId, msgId);
            await showSavedItemLocationsMenu(env, chatId, "m", itemId, null);
          } else {
            await showSavedItemLocationsMenu(env, chatId, "m", itemId, msgId);
          }
          return;
        }

        if (data.startsWith("g_")) {
          const parts = data.split("_");
          const typeCode = parts[1];
          const genreId = parts.slice(2).join("_");
          await handleGenreSelection(env, cq, typeCode, genreId);
          return;
        }

        if (data.startsWith("kic_")) {
          const parts = data.split("_");
          const typeCode = parts[1] || "m";
          const itemId = parts[2] || "";

          await answerCallbackQuery(cq.id, "💬 Karte bleibt im Chat gespeichert!");
          await clearActiveMenu(env, chatId);
          if (msgId) await untrackTempMessage(env, chatId, msgId);

          const frozenKeyboard = {
            inline_keyboard: [
              [{ text: "🗑️ Aus Chat löschen", callback_data: `cdm_${itemId}` }]
            ]
          };

          await editMessageReplyMarkup(chatId, msgId, frozenKeyboard);
          await initialMenu(env, chatId, cq.message.chat?.first_name || "Filmfreund");
          return;
        }

        if (data.startsWith("cdm_")) {
          const itemId = data.replace("cdm_", "");
          await answerCallbackQuery(cq.id);
          const confirmKeyboard = {
            inline_keyboard: [
              [{ text: "⚠️ Wirklich löschen?", callback_data: "disabled_notice" }],
              [
                { text: "✅ Ja", callback_data: "do_delete_msg" },
                { text: "❌ Nein", callback_data: `can_del_${itemId}` }
              ]
            ]
          };
          await editMessageReplyMarkup(chatId, msgId, confirmKeyboard);
          return;
        }

        if (data === "do_delete_msg") {
          await answerCallbackQuery(cq.id, "🗑️ Nachricht gelöscht!");
          await deleteMessage(chatId, msgId);
          return;
        }

        if (data.startsWith("can_del_")) {
          const itemId = data.replace("can_del_", "");
          await answerCallbackQuery(cq.id, "Löschen abgebrochen.");
          const resetKeyboard = {
            inline_keyboard: [
              [{ text: "🗑️ Aus Chat löschen", callback_data: `cdm_${itemId}` }]
            ]
          };
          await editMessageReplyMarkup(chatId, msgId, resetKeyboard);
          return;
        }

        if (data === "disabled_notice") {
          await answerCallbackQuery(cq.id, "Bitte wähle Ja oder Nein.", false);
          return;
        }

        if (data.startsWith("delete_")) {
          const uidOrIdx = data.replace("delete_", "");
          await removeItemByUid(env, chatId, uidOrIdx);
          await answerCallbackQuery(cq.id, "❌ Titel aus der Merkliste entfernt!");
          await displaySavedList(env, chatId, msgId);
          return;
        }

        // Sicherheits-Fallback: Falls ein unbekannter oder veralteter Button geklickt wurde,
        // Laderädchen in Telegram sofort quittieren, um einen 30s-Freeze zu verhindern.
        await answerCallbackQuery(cq.id).catch(() => {});
      }
    } catch (err) {
      console.error("[Telegram Router Error]:", err);
      if (update?.callback_query?.id) {
        await answerCallbackQuery(update.callback_query.id, "⚠️ Vorgang konnte nicht abgeschlossen werden.").catch(() => {});
      }
    } finally {
      if (incomingThreadChatId !== null && incomingThreadChatId !== undefined) {
        clearActiveChatThreadId(incomingThreadChatId);
      }
      if (activeSessionChatId) {
        clearActiveChatThreadId(activeSessionChatId);
        await flushUserSession(env, activeSessionChatId);
      }
    }
  }
