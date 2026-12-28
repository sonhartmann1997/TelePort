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
        const fallbackOrigin = (typeof getSafeWorkerOriginClient === "function" ? getSafeWorkerOriginClient() : String((__TMA_BOOT && __TMA_BOOT.workerOrigin) || "").replace(/\\/+$/, ""));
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
                    const drawerId = "adm_pl_" + String(it.uid || (it.tmdbId + "_" + idx)).replace(/[^a-zA-Z0-9_-]/g, "_");
                    const epPreviewCodes = epsList.slice(0, 3).map(e => e.code || ("S" + String(e.season ?? 1).padStart(2, "0") + "E" + String(e.episode || 1).padStart(2, "0"))).join(", ");
                    const epDrawerToggleHtml = (tc === "s" && epsList.length > 0)
                      ? ('<button type="button" class="btn" aria-expanded="false" data-drawer-id="' + esc(drawerId) + '" style="padding:3px 8px;font-size:11px;background:rgba(56,189,248,0.16);border-color:rgba(56,189,248,0.45);color:#38bdf8" title="Importierte Serienfolgen auf-/zuklappen">📺 ' + epsList.length + ' Folge' + (epsList.length === 1 ? '' : 'n') + ' (' + esc(epPreviewCodes) + (epsList.length > 3 ? '…' : '') + ') <span id="epDrawerIcon_' + esc(drawerId) + '">▾</span></button>')
                      : '';
                    const epDrawerBodyHtml = (tc === "s" && epsList.length > 0)
                      ? ('<div id="epDrawer_' + esc(drawerId) + '" class="admin-sub-box" style="display:none;flex-direction:column;gap:4px;margin-top:6px;padding:8px;border-radius:8px;border-color:rgba(56,189,248,0.35)">' +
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
          const effMiniAppUrl = String(botSetup.webAppUrl || (typeof getSafeWorkerOriginClient === "function" ? getSafeWorkerOriginClient() : String((__TMA_BOOT && __TMA_BOOT.workerOrigin) || "")) || "https://teleport.sonhartmann-1997.workers.dev").replace(/\\/+$/, "");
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
