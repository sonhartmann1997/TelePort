  // @DEPARTMENT: 09-tma-api-worker-export | 9. TMA Backend-API Router, Series-Health & Worker-Export
  // @ANCHOR: TMA_BACKEND_API

  const cachedAppHtmlByOrigin = new Map();
  function computeLightweightEtag(str) {
    let h = 2166136261;
    const s = String(str || "");
    const step = Math.max(1, Math.floor(s.length / 4096));
    for (let i = 0; i < s.length; i += step) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `"tma-${s.length}-${(h >>> 0).toString(36)}"`;
  }

  let tvSyncD1SchemaReady = false;
  const tvSyncMemoryPairs = new Map();
  const tvSyncMemoryRooms = new Map();
  function setCappedTvSyncMemoryEntry(map, key, val, nowMs, maxEntries = 256) {
    if (map.size >= maxEntries) {
      for (const [k, v] of map.entries()) {
        const exp = Number(v?.expiresAt ?? v?.expires_at ?? 0);
        if (!v || (exp > 0 && exp <= nowMs)) map.delete(k);
      }
      while (map.size >= maxEntries) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === undefined) break;
        map.delete(oldestKey);
      }
    }
    if (map.has(key)) map.delete(key);
    map.set(key, val);
  }
  const tvSyncPresenceLastCleanupMap = new Map();
  let tvPairLastCleanupAt = 0;
  const tvSyncPresenceListCache = new Map();
  const tvPairApproveRateMap = new Map();
  const tvPairStartRateMap = new Map();
  const botCodeCreateRateMap = new Map();
  const translateIpRateMap = new Map();
  const episodeStoryIpRateMap = new Map();
  const collectionSearchIpRateMap = new Map();
  const authInitIpRateMap = new Map();
  const authWidgetIpRateMap = new Map();
  const setAccountRateMap = new Map();
  const shareInBotRateMap = new Map();
  const prepareShareRateMap = new Map();
  const mediaReportRateMap = new Map();
  const mediaReportDedupMap = new Map();
  const customBotVerifyRateMap = new Map();
  const tmdbSyncRateMap = new Map();
  const tmdbSyncNowCooldownMap = new Map();
  const wishlistWriteRateMap = new Map();
  const settingsWriteRateMap = new Map();
  const searchMissIpRateMap = new Map();
  const logoMissIpRateMap = new Map();
  const publicCatalogIpRateMap = new Map();
  const botCodePollIpRateMap = new Map();
  const tvPairPollIpRateMap = new Map();
  const tvSyncUserRateMap = new Map();
  const customWebhookAuthFailIpRateMap = new Map();
  const webhookUserFloodMap = new Map();
  const streamUserRateMap = new Map();
  const streamBatchUserRateMap = new Map();
  const antiSpamPollUserRateMap = new Map();
  const loginIpRateMap = new Map();
  const totpSetupRateMap = new Map();
  const importJsonAuthFailIpRateMap = new Map();
  const setWebhookFailIpRateMap = new Map();
  const mainWebhookAuthFailIpRateMap = new Map();
  const EDGE_HTML_SECURITY_HEADERS = {
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  };
  const BLOCKED_CRAWLER_UA_RE = /(?:googlebot|google-extended|adsbot-google|mediapartners-google|bingbot|msnbot|slurp|duckduckbot|baiduspider|yandexbot|yandeximages|sogou|exabot|facebot|facebookexternalhit|meta-externalagent|meta-externalfetcher|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-web|anthropic-ai|perplexitybot|bytespider|ccbot|cohere-ai|diffbot|omgili|amazonbot|applebot-extended|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|dataforseobot|blexbot|barkrowler|seznambot|rogerbot|screaming\s*frog|scrapy|headlesschrome|puppeteer|playwright|phantomjs|selenium|httrack|webcopier|offline\s*explorer|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|libwww-perl|lwp-trivial|java\/|apache-httpclient|node-fetch|undici|axios\/|masscan|zgrab|nikto|sqlmap|wpscan|nmap|censys|shodan|nuclei|dirbuster|gobuster)/i;
  const SCANNER_PROBE_PATH_RE = /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|wp-login\.php$|wp-admin(?:\/|$)|wp-includes(?:\/|$)|xmlrpc\.php$|phpmyadmin(?:\/|$)|pma(?:\/|$)|admin\.php$|config\.php$|actuator(?:\/|$)|cgi-bin(?:\/|$)|vendor\/phpunit|boaform(?:\/|$))/i;

  function checkEdgeCrawlerAndScannerBlock(request, url) {
    const pathname = String(url?.pathname || "/");
    const method = String(request?.method || "GET").toUpperCase();
    if (pathname === "/robots.txt" || method === "OPTIONS") return null;

    // Scanner-Probes (.env, .git, wp-login.php, xmlrpc.php, phpmyadmin etc.) sofort mit 0 IO abweisen
    if (SCANNER_PROBE_PATH_RE.test(pathname)) {
      return new Response("Not Found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow, noarchive"
        }
      });
    }

    // Telegram-Webhooks, Import-API & Webhook-Setup niemals über User-Agent blockieren
    if (
      (method === "POST" && (pathname === "/" || pathname === "/webhook" || pathname === "/webhook/" || pathname === "/api/telegram/custom-webhook" || pathname === "/api/import-json")) ||
      pathname === "/setwebhook"
    ) {
      return null;
    }

    const ua = String(request?.headers?.get("User-Agent") || "").trim();
    // Native Android APK & Telegram-Clients immer zulassen
    if (/TelePortAPK\//i.test(ua)) return null;

    // In der Browser-Vorschau (Worker-Sandbox) entfernt die Browser-Fetch-Spec den User-Agent-Header aus new Request().
    // Leerer User-Agent wird daher NUR am echten Cloudflare-Edge (CF-Connecting-IP / request.cf) geblockt.
    const isBrowserSandbox = typeof window !== "undefined" && typeof document !== "undefined";
    const isCloudflareEdgeReq = !isBrowserSandbox && Boolean(request?.cf || request?.headers?.get("CF-Connecting-IP"));
    if (!ua && isCloudflareEdgeReq && (pathname.startsWith("/api/tma/") || pathname === "/" || pathname === "/app" || pathname === "/miniapp" || pathname.startsWith("/studio"))) {
      return new Response("Forbidden", {
        status: 403,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow, noarchive"
        }
      });
    }

    if (ua && BLOCKED_CRAWLER_UA_RE.test(ua)) {
      return new Response("Forbidden", {
        status: 403,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow, noarchive"
        }
      });
    }
    return null;
  }
  const translateMemCache = new Map();
  const MAX_TRANSLATE_MEM_ENTRIES = 200;
  let cachedFeaturedCollectionsJson = null;
  let cachedCinematicUniversesJson = null;

  function scheduleEdgeCachePut(cacheObj, cacheKeyReq, cacheRes) {
    if (!cacheObj || !cacheKeyReq || !cacheRes) return;
    if (typeof getInvocationSubrequests === "function" && getInvocationSubrequests() >= 47) {
      cancelResponseBody(cacheRes);
      return;
    }
    if (typeof incrementInvocationSubrequests === "function") {
      incrementInvocationSubrequests(1);
    }
    const putTask = () => Promise.resolve(cacheObj.put(cacheKeyReq, cacheRes)).catch(() => {
      cancelResponseBody(cacheRes);
    });
    if (typeof scheduleBackgroundWork === "function") {
      scheduleBackgroundWork(putTask);
    } else {
      putTask();
    }
  }

  async function readJsonBodyObject(request) {
    try {
      const parsed = await request.json();
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (_e) {
      return {};
    }
  }

  function extractClientIpKey(request) {
    return String(request?.headers?.get("CF-Connecting-IP") || request?.headers?.get("X-Forwarded-For") || "local").split(",")[0].trim().slice(0, 64) || "local";
  }

  function checkScopedRateLimit(rateMap, scopeKey, maxCount = 20, windowMs = 60000) {
    const now = Date.now();
    const key = String(scopeKey || "local").slice(0, 96) || "local";
    if (rateMap.size > 128) {
      for (const [k, v] of rateMap.entries()) {
        if (!v || v.resetAt <= now) rateMap.delete(k);
      }
      if (rateMap.size >= 512) {
        let evicted = 0;
        for (const oldKey of rateMap.keys()) {
          rateMap.delete(oldKey);
          evicted++;
          if (evicted >= 64) break;
        }
      }
    }
    const entry = rateMap.get(key);
    if (entry && entry.resetAt > now) {
      if (entry.count >= maxCount) {
        const waitSec = Math.max(2, Math.ceil((entry.resetAt - now) / 1000));
        return { blocked: true, waitSec };
      }
      entry.count += 1;
      return { blocked: false, waitSec: 0 };
    }
    rateMap.set(key, { count: 1, resetAt: now + windowMs });
    return { blocked: false, waitSec: 0 };
  }

  function checkInMemoryIpRateLimit(rateMap, request, maxCount = 20, windowMs = 60000) {
    return checkScopedRateLimit(rateMap, `ip:${extractClientIpKey(request)}`, maxCount, windowMs);
  }

  function buildRateLimit429Response(corsHeaders, waitSec, message = "Zu viele Anfragen. Bitte kurz warten.") {
    const safeWait = Math.max(2, Math.ceil(Number(waitSec || 5)));
    return new Response(JSON.stringify({
      ok: false,
      code: "RATE_LIMITED",
      retryAfterSec: safeWait,
      error: `${message} (${safeWait}s)`
    }), {
      status: 429,
      headers: { ...corsHeaders, "Retry-After": String(safeWait) }
    });
  }

  const coverHealIpRateMap = new Map();

  function isSafeExternalHttpsUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || "").trim());
      if (parsed.protocol !== "https:") return false;
      const host = String(parsed.hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
      if (
        !host ||
        host === "localhost" ||
        host === "0.0.0.0" ||
        host === "::1" ||
        host === "::" ||
        host.endsWith(".localhost") ||
        host.endsWith(".local") ||
        host.endsWith(".internal")
      ) {
        return false;
      }
      if (/^(0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host)) {
        return false;
      }
      if (host.includes(":")) {
        if (/^(::1$|::$|::ffff:|fc|fd|fe[89ab])/i.test(host)) return false;
      }
      return true;
    } catch (_e) {
      return false;
    }
  }

  function resolveApkDistributionConfig(env, origin = "") {
    const version = String(env?.APK_VERSION || "1.0.0").trim().slice(0, 24) || "1.0.0";
    const directRaw = String(env?.APK_DOWNLOAD_URL || "").trim();
    const repoRaw = String(env?.APK_GITHUB_REPO || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    let downloadUrl = "";
    let releasePageUrl = "";
    if (directRaw && isSafeExternalHttpsUrl(directRaw)) {
      downloadUrl = directRaw;
    } else if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoRaw)) {
      downloadUrl = `https://github.com/${repoRaw}/releases/download/latest-apk/TelePort-Universal.apk`;
      releasePageUrl = `https://github.com/${repoRaw}/releases/tag/latest-apk`;
    }
    const cleanOrigin = String(origin || "").replace(/\/+$/, "");
    return {
      configured: Boolean(downloadUrl),
      version,
      repo: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoRaw) ? repoRaw : "",
      downloadUrl,
      releasePageUrl,
      shortDownloadUrl: cleanOrigin ? `${cleanOrigin}/download/teleport.apk` : "/download/teleport.apk"
    };
  }

  let cachedRemoteApkVersionMeta = null;
  function compareApkSemver(a, b) {
    const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const da = pa[i] || 0;
      const db = pb[i] || 0;
      if (da !== db) return da > db ? 1 : -1;
    }
    return 0;
  }

  async function resolveLatestApkDistributionConfig(env, origin = "") {
    const baseCfg = resolveApkDistributionConfig(env, origin);
    if (!baseCfg.repo) return baseCfg;
    const now = Date.now();
    let remoteMeta = null;
    if (cachedRemoteApkVersionMeta && cachedRemoteApkVersionMeta.repo === baseCfg.repo && (now - cachedRemoteApkVersionMeta.fetchedAt) < 900000) {
      remoteMeta = cachedRemoteApkVersionMeta;
    } else {
      const edgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
      const cleanOrigin = String(origin || "https://teleport.local").replace(/\/+$/, "");
      const cacheKeyReq = edgeCache
        ? new Request(`${cleanOrigin}/__edge_cache/api/apk/remote-version/v1?repo=${encodeURIComponent(baseCfg.repo)}`, { method: "GET" })
        : null;
      if (edgeCache && cacheKeyReq) {
        try {
          const hit = await edgeCache.match(cacheKeyReq);
          if (hit && hit.ok) {
            const parsedHit = await hit.json().catch(() => null);
            if (parsedHit && typeof parsedHit.version === "string" && /^\d+(?:\.\d+){1,3}$/.test(parsedHit.version)) {
              remoteMeta = {
                repo: baseCfg.repo,
                version: parsedHit.version,
                versionCode: Number(parsedHit.versionCode || 0) || null,
                fetchedAt: now
              };
              cachedRemoteApkVersionMeta = remoteMeta;
            }
          } else if (hit) {
            cancelResponseBody(hit);
          }
        } catch (_e) {}
      }
      if (!remoteMeta) {
        try {
          const metaUrl = `https://github.com/${baseCfg.repo}/releases/download/latest-apk/apk-version.json`;
          const res = await fetchWithTimeout(metaUrl, {
            headers: { "Accept": "application/json", "User-Agent": "TelePort-Worker" },
            redirect: "follow"
          }, 3500);
          if (res && res.ok) {
            const parsed = await res.json().catch(() => null);
            const cleanVer = String(parsed?.version || "").trim().replace(/^v/i, "");
            if (/^\d+(?:\.\d+){1,3}$/.test(cleanVer)) {
              remoteMeta = {
                repo: baseCfg.repo,
                version: cleanVer,
                versionCode: Number(parsed?.versionCode || 0) || null,
                fetchedAt: now
              };
              cachedRemoteApkVersionMeta = remoteMeta;
              if (edgeCache && cacheKeyReq) {
                const cacheRes = new Response(JSON.stringify({ version: remoteMeta.version, versionCode: remoteMeta.versionCode }), {
                  status: 200,
                  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600" }
                });
                scheduleEdgeCachePut(edgeCache, cacheKeyReq, cacheRes);
              }
            } else {
              cachedRemoteApkVersionMeta = { repo: baseCfg.repo, version: "", versionCode: null, fetchedAt: now };
            }
          } else {
            cancelResponseBody(res);
            cachedRemoteApkVersionMeta = { repo: baseCfg.repo, version: "", versionCode: null, fetchedAt: now };
          }
        } catch (_e) {}
      }
    }
    if (remoteMeta && remoteMeta.version && compareApkSemver(remoteMeta.version, baseCfg.version) > 0) {
      return {
        ...baseCfg,
        version: remoteMeta.version,
        versionCode: remoteMeta.versionCode
      };
    }
    return baseCfg;
  }

  function escapeApkHtmlText(val) {
    return String(val || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderApkDownloadPageHtml(cfg, origin = "") {
    const safeOrigin = escapeApkHtmlText(String(origin || "").replace(/\/+$/, ""));
    const safeShortUrl = escapeApkHtmlText(cfg.shortDownloadUrl);
    const safeVer = escapeApkHtmlText(cfg.version);
    const primaryCta = cfg.configured
      ? `<a class="btn-primary" href="/download/teleport.apk">TelePort-Universal.apk herunterladen (v${safeVer})</a>`
      : `<div class="notice"><strong>Fast fertig:</strong> Hinterlege in Cloudflare unter <code>Workers &rarr; Variablen</code> den Wert <code>APK_GITHUB_REPO</code> (z. B. <code>deinname/teleport</code>) oder <code>APK_DOWNLOAD_URL</code>, sobald der erste GitHub-Actions-Build durchgelaufen ist.</div>`;
    const releaseLink = cfg.releasePageUrl
      ? `<a class="btn-ghost" href="${escapeApkHtmlText(cfg.releasePageUrl)}" target="_blank" rel="noopener noreferrer">Alle GitHub-Releases anzeigen</a>`
      : "";
    return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>TelePort Android &amp; Fire TV APK</title>
  <meta name="theme-color" content="#060a14" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      background: radial-gradient(circle at 20% 0%, #0f213d 0%, #060a14 58%);
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      line-height: 1.55;
    }
    .wrap {
      width: 100%;
      max-width: 740px;
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(56, 189, 248, 0.22);
      border-radius: 20px;
      padding: 28px 24px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    }
    .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 12px;
      background: linear-gradient(135deg, #0284c7, #4338ca);
      display: grid; place-items: center; font-weight: 900; font-size: 20px; color: #fff;
    }
    h1 { margin: 0; font-size: clamp(22px, 4vw, 30px); font-weight: 800; letter-spacing: -0.02em; }
    .sub { color: #94a3b8; font-size: 14px; margin: 4px 0 20px; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 24px; }
    .btn-primary, .btn-ghost {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 48px; padding: 12px 20px; border-radius: 12px;
      font-weight: 700; font-size: 15px; text-decoration: none; cursor: pointer; border: 1px solid transparent;
    }
    .btn-primary { background: linear-gradient(135deg, #0284c7, #2563eb); color: #fff; }
    .btn-ghost { background: rgba(30, 41, 59, 0.9); color: #e2e8f0; border-color: rgba(148, 163, 184, 0.28); }
    .notice {
      width: 100%; padding: 14px 16px; border-radius: 12px;
      background: rgba(14, 165, 233, 0.12); border: 1px solid rgba(56, 189, 248, 0.35);
      color: #e0f2fe; font-size: 14px;
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
    .box {
      background: rgba(6, 10, 20, 0.6); border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 14px; padding: 16px;
    }
    .box h2 { margin: 0 0 8px; font-size: 16px; color: #38bdf8; }
    .box ol, .box ul { margin: 0; padding-left: 18px; color: #cbd5e1; font-size: 13.5px; }
    .box li { margin-bottom: 6px; }
    .url-box {
      display: flex; align-items: center; gap: 8px; margin: 10px 0 12px;
      background: #060a14; border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 10px; padding: 10px 12px; font-family: ui-monospace, monospace; font-size: 13px;
      color: #7dd3fc; word-break: break-all;
    }
    .copy-btn {
      margin-left: auto; flex-shrink: 0; min-height: 36px; padding: 6px 12px;
      border-radius: 8px; border: 1px solid rgba(56, 189, 248, 0.45);
      background: rgba(2, 132, 199, 0.2); color: #e0f2fe; font-weight: 700; cursor: pointer;
    }
    code { background: rgba(15, 23, 42, 0.9); padding: 2px 6px; border-radius: 6px; color: #7dd3fc; font-size: 12.5px; }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="brand">
      <div class="brand-icon">T</div>
      <div>
        <h1>TelePort Universal-APK</h1>
        <div class="sub">Android Smartphone · Android TV · Google TV · Amazon Fire TV Stick · 32- &amp; 64-Bit</div>
      </div>
    </div>
    <div class="actions">
      ${primaryCta}
      ${releaseLink}
      <a class="btn-ghost" href="/app">Web-App öffnen</a>
    </div>
    <div class="url-box">
      <span id="shortApkUrl">${safeShortUrl}</span>
      <button type="button" class="copy-btn" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('shortApkUrl').textContent).then(()=>{this.textContent='Kopiert';setTimeout(()=>this.textContent='Kopieren',1600)})">Kopieren</button>
    </div>
    <div class="grid">
      <section class="box">
        <h2>Fire TV Stick &amp; Android TV</h2>
        <ol>
          <li>App <strong>Downloader</strong> (von AFTVnews) öffnen.</li>
          <li>Obigen Kurz-Link eingeben und APK installieren.</li>
          <li>Beim Erststart den <strong>QR-Code am TV</strong> mit dem Handy scannen und <code>${safeOrigin}</code> direkt senden — ohne Tippen.</li>
          <li>Im Konto-Menü den <strong>6-stelligen TV-Code</strong> am Handy bestätigen.</li>
        </ol>
      </section>
      <section class="box">
        <h2>Android Smartphone &amp; Tablet</h2>
        <ul>
          <li>APK herunterladen und Installation aus dieser Quelle erlauben.</li>
          <li>Beim Erststart deine Server-URL <code>${safeOrigin}</code> eingeben.</li>
          <li>Alle Katalog- &amp; Design-Updates laden danach automatisch live.</li>
        </ul>
      </section>
    </div>
  </main>
</body>
</html>`;
  }

  function sanitizeTvSyncDeviceId(raw) {
    const clean = String(raw || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
    return clean.length >= 4 ? clean : "";
  }

  function generateCryptoDigits(len = 6) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    let out = "";
    for (let i = 0; i < len; i++) {
      out += String(bytes[i] % 10);
    }
    if (out.startsWith("0")) out = String((bytes[0] % 9) + 1) + out.slice(1);
    return out;
  }

  function generateCryptoHex(byteCount = 24) {
    const bytes = new Uint8Array(byteCount);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function getTvSyncD1Binding(env) {
    return typeof getRawD1Binding === "function"
      ? getRawD1Binding(env)
      : (env?.DB || env?.MOVIE_DB || null);
  }

  async function ensureTvSyncD1Tables(env) {
    const tvDb = getTvSyncD1Binding(env);
    if (tvSyncD1SchemaReady || !tvDb) return;
    // Fast-Path: TV-Sync-Tabellen & Indizes sind Teil der versionierten ensureD1Schema()-Migration (0 DDL-Locks auf Cold Starts!)
    if (typeof ensureD1Schema === "function") {
      try {
        const readyDb = await ensureD1Schema(env);
        if (readyDb) {
          tvSyncD1SchemaReady = true;
          return;
        }
      } catch (_e) {}
    }
    try {
      await tvDb.batch([
        tvDb.prepare(`CREATE TABLE IF NOT EXISTS tma_tv_login_pairs (
          code TEXT PRIMARY KEY,
          claim_token TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending',
          telegram_id TEXT,
          approved_user_json TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`),
        tvDb.prepare(`CREATE TABLE IF NOT EXISTS tma_tv_sync_rooms (
          room_key TEXT PRIMARY KEY,
          telegram_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          device_id TEXT NOT NULL,
          device_label TEXT NOT NULL DEFAULT '',
          payload_json TEXT NOT NULL DEFAULT '{}',
          seq INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`),
        tvDb.prepare(`CREATE INDEX IF NOT EXISTS idx_tma_tv_sync_user_kind ON tma_tv_sync_rooms (telegram_id, kind, expires_at)`),
        tvDb.prepare(`CREATE INDEX IF NOT EXISTS idx_tma_tv_sync_expires ON tma_tv_sync_rooms (expires_at)`),
        tvDb.prepare(`CREATE INDEX IF NOT EXISTS idx_tma_tv_login_pairs_expires ON tma_tv_login_pairs (expires_at)`)
      ]);
      tvSyncD1SchemaReady = true;
    } catch (e) {
      console.error("[tv-sync] D1 schema init warning:", e);
    }
  }

  function attachWorkerDiagHeader(res, path) {
    try {
      if (!res || !String(path || "").startsWith("/api/tma/")) return res;
      const tel = typeof getActiveWorkerTelemetry === "function"
        ? getActiveWorkerTelemetry()
        : (typeof activeWorkerTelemetry === "object" ? activeWorkerTelemetry : null);
      const startMs = tel?.requestStartMs ? tel.requestStartMs : Date.now();
      const wallMs = Math.max(1, Date.now() - startMs);
      const subs = typeof getInvocationSubrequests === "function" ? getInvocationSubrequests() : 0;
      const d1Ops = tel ? (tel.d1OpsCount || 0) : 0;
      const cacheState = tel?.cacheHit ? "hit" : "miss";
      const clonedHeaders = new Headers(res.headers);
      clonedHeaders.set("X-Worker-Diag", `sub=${subs};d1=${d1Ops};cache=${cacheState};ms=${wallMs}`);
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers: clonedHeaders
      });
    } catch (_e) {
      return res;
    }
  }

  function resolveCleanWorkerOrigin(env, fallbackOrigin = "") {
    const candidates = [env?.WEBHOOK_URL, env?.WEBAPP_URL, fallbackOrigin, "https://teleport.sonhartmann-1997.workers.dev"];
    for (const raw of candidates) {
      const s = String(raw || "").trim();
      if (!s) continue;
      try {
        const parsed = new URL(s.startsWith("http") ? s : `https://${s}`);
        if (parsed.origin && parsed.origin !== "null") return parsed.origin.replace(/\/$/, "");
      } catch (_e) {}
    }
    return String(fallbackOrigin || "https://teleport.sonhartmann-1997.workers.dev").replace(/\/$/, "");
  }

  function buildManualWebhookLinks(origin, webhookUrl, secretToken = "", maxConnections = 8, dropPending = true) {
    const cleanOrigin = String(origin || "").replace(/\/$/, "");
    const cleanWebhookUrl = String(webhookUrl || `${cleanOrigin}/webhook`).trim();
    const cleanSecret = String(secretToken || "").trim();
    const cleanMaxConn = Math.min(40, Math.max(1, Number(maxConnections) || 8));
    const dropBool = Boolean(dropPending);
    const workerParams = new URLSearchParams();
    if (cleanSecret) {
      workerParams.set("secret", cleanSecret);
    }
    if (dropBool) {
      workerParams.set("drop_pending_updates", "1");
    }
    workerParams.set("max_connections", String(cleanMaxConn));
    const manualSetWebhookWorkerUrl = `${cleanOrigin}/setwebhook?${workerParams.toString()}`;
    const tgParams = new URLSearchParams();
    tgParams.set("url", cleanWebhookUrl);
    tgParams.set("max_connections", String(cleanMaxConn));
    tgParams.set("drop_pending_updates", dropBool ? "true" : "false");
    if (cleanSecret) {
      tgParams.set("secret_token", cleanSecret);
    }
    const manualTelegramApiTemplateUrl = `https://api.telegram.org/bot<DEIN_BOT_TOKEN>/setWebhook?${tgParams.toString()}`;
    return {
      webhookUrl: cleanWebhookUrl,
      manualSetWebhookWorkerUrl,
      manualTelegramApiTemplateUrl
    };
  }

  async function handleTmaRequest(request, env, ctx = null) {
    const reqCtx = typeof getActiveWorkerRequestContext === "function" ? getActiveWorkerRequestContext() : null;
    if (reqCtx) {
      if (env && !reqCtx.env) reqCtx.env = env;
      if (ctx && !reqCtx.ctx) reqCtx.ctx = ctx;
    } else {
      globalThis._activeWorkerEnv = env;
      if (ctx) globalThis._activeWorkerCtx = ctx;
    }
    const url = new URL(request.url);
    const path = url.pathname;
    if (typeof beginWorkerRequestTelemetry === "function") {
      beginWorkerRequestTelemetry(path);
    }
    const corsHeaders = buildTmaCorsHeaders(request, env, url.origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Payload-Größenlimit für TMA-API-POSTs (verhindert riesige DoS-JSON-Bodies; Bulk-Admin-Routen haben ein höheres 4-MB-Limit)
    if (request.method === "POST" && (path.startsWith("/api/tma/") || path === "/api/import-json")) {
      const isBulkAdminPost = (
        path === "/api/tma/admin/import-batch" ||
        path === "/api/tma/admin/import-queue" ||
        path === "/api/tma/admin/import-logs" ||
        path === "/api/tma/admin/import-checkpoint" ||
        path === "/api/tma/admin/playlists" ||
        path === "/api/tma/admin/playlist-bulk-link" ||
        path === "/api/tma/admin/reheal-conflicts" ||
        path === "/api/tma/admin/ingest-inbox/flush" ||
        path === "/api/import-json"
      );
      const maxBytes = isBulkAdminPost ? 4194304 : 131072;
      const contentLen = Number(request.headers.get("Content-Length") || 0);
      if (Number.isFinite(contentLen) && contentLen > maxBytes) {
        return new Response(JSON.stringify({
          ok: false,
          code: "PAYLOAD_TOO_LARGE",
          error: isBulkAdminPost ? "Bulk-Anfrage zu groß (max. 4 MB)." : "Anfrage zu groß (max. 128 KB)."
        }), { status: 413, headers: corsHeaders });
      }
    }

    if (path === "/botfather-splash.svg" || path === "/api/tma/botfather-splash.svg") {
      const svgContent = typeof BOTFATHER_SINGLE_PATH_SVG_512 === "string"
        ? BOTFATHER_SINGLE_PATH_SVG_512
        : `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><path fill="#00E5FF" fill-rule="evenodd" d="M210 184 L334 256 L210 328 Z"/></svg>`;
      return new Response(svgContent, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Content-Disposition": "attachment; filename=\"bot-splashscreen-512x512.svg\"",
          "Cache-Control": "public, max-age=86400"
        }
      });
    }

    if (path === "/favicon.ico" || path === "/favicon.svg") {
      const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" fill="none"><defs><linearGradient id="tpGrad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#38bdf8"/><stop offset="50%" stop-color="#a855f7"/><stop offset="100%" stop-color="#e50914"/></linearGradient></defs><circle cx="14" cy="14" r="11.5" stroke="url(#tpGrad)" stroke-width="2.6" stroke-dasharray="18 5"/><circle cx="14" cy="14" r="7.5" stroke="#38bdf8" stroke-width="1.5" stroke-opacity="0.8"/><path d="M11.8 9.8L18.5 14L11.8 18.2V9.8Z" fill="url(#tpGrad)"/></svg>`;
      return new Response(faviconSvg, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400"
        }
      });
    }

    if (path === "/manifest.json" || path === "/manifest.webmanifest") {
      const pwaManifest = {
        id: "/",
        name: "TelePort",
        short_name: "TelePort",
        description: "Exklusive Filme, Serien & Trailer direkt im Stream.",
        start_url: "/app",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#060a14",
        theme_color: "#060a14",
        icons: [
          {
            src: "/favicon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable"
          }
        ]
      };
      return new Response(JSON.stringify(pwaManifest, null, 2), {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "public, max-age=86400"
        }
      });
    }

    if (path === "/api/apk/version" && request.method === "GET") {
      const apkCfg = await resolveLatestApkDistributionConfig(env, url.origin);
      return new Response(JSON.stringify({
        ok: true,
        version: apkCfg.version,
        versionCode: apkCfg.versionCode || null,
        configured: apkCfg.configured,
        downloadPath: "/download/teleport.apk",
        releasePageUrl: apkCfg.releasePageUrl || null
      }), {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=1800, stale-while-revalidate=86400"
        }
      });
    }

    if (path === "/download/teleport.apk" && (request.method === "GET" || request.method === "HEAD")) {
      const apkCfg = resolveApkDistributionConfig(env, url.origin);
      const targetLocation = (apkCfg.configured && apkCfg.downloadUrl)
        ? apkCfg.downloadUrl
        : `${url.origin}/apk?setup=1`;
      return new Response(null, {
        status: 302,
        headers: {
          "Location": targetLocation,
          "Cache-Control": "public, max-age=300",
          "X-Robots-Tag": "noindex"
        }
      });
    }

    if (path === "/apk" && request.method === "GET") {
      const apkCfg = await resolveLatestApkDistributionConfig(env, url.origin);
      return new Response(renderApkDownloadPageHtml(apkCfg, url.origin), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
          ...EDGE_HTML_SECURITY_HEADERS
        }
      });
    }

    if (path === "/sw.js" || path === "/service-worker.js") {
      const swCode = `const CACHE_NAME="teleport-v4";const ASSET_CACHE="teleport-assets-v1";const IMG_CACHE="teleport-img-v3";const LOGO_CACHE="teleport-logo-v1";const STORY_CACHE="teleport-story-v1";const MAX_IMG=150;const MAX_LOGOS=120;const MAX_STORIES=80;const MAX_ASSETS=32;const APP_SHELL_TIMEOUT_MS=900;const COLLECTION_SWR_FRESH_MS=300000;const APP_SHELL=["/app","/favicon.svg","/manifest.json"];const _h=Object.create(null);function getSwCache(n){if(!_h[n]){_h[n]=caches.open(n).catch(e=>{_h[n]=null;throw e})}return _h[n]}self.addEventListener("install",e=>{e.waitUntil(getSwCache(CACHE_NAME).then(c=>c.addAll(APP_SHELL)).then(()=>self.skipWaiting()))});self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE_NAME&&x!==ASSET_CACHE&&x!==IMG_CACHE&&x!==LOGO_CACHE&&x!==STORY_CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});const _pc=Object.create(null);const _tf=Object.create(null);const SW_TRIM_EVERY=15;async function trimIfNeeded(n,lim){if(_tf[n])return;_tf[n]=true;try{const c=await getSwCache(n);const ks=await c.keys();if(ks.length>lim){await Promise.all(ks.slice(0,ks.length-lim).map(k=>c.delete(k)))}}catch(_e){}finally{_tf[n]=false}}async function putCapped(n,req,res,lim){try{const c=await getSwCache(n);await c.put(req,res);const nx=(_pc[n]||0)+1;if(nx>=SW_TRIM_EVERY){_pc[n]=0;await trimIfNeeded(n,lim)}else{_pc[n]=nx}}catch(_e){}}function isSwResponseFresh(res,maxMs){if(!res||!res.headers)return false;const d=res.headers.get("date");if(!d)return false;const ms=Date.parse(d);return Number.isFinite(ms)&&(Date.now()-ms)<maxMs}function parseSwCacheControl(res){const cc=String((res&&res.headers&&res.headers.get("cache-control"))||"").toLowerCase();if(!cc)return{noStore:false,maxAgeMs:null};const noStore=cc.includes("no-store")||cc.includes("no-cache")||cc.includes("private");const m=cc.match(/max-age=([0-9]+)/);const maxAgeMs=m?(Number(m[1])*1000):null;return{noStore,maxAgeMs}}function isSwCachedApiFresh(res,fb){if(!res)return false;const p=parseSwCacheControl(res);if(p.noStore)return false;const ms=(typeof p.maxAgeMs==="number"&&Number.isFinite(p.maxAgeMs))?p.maxAgeMs:fb;if(!(ms>0))return false;const d=res.headers&&res.headers.get("date");if(!d)return ms>=300000;return isSwResponseFresh(res,ms)}function isSwJsonResponse(res){const ct=String((res&&res.headers&&res.headers.get("content-type"))||"").toLowerCase();return ct.includes("application/json")}function isSwValidAssetResponse(res){const ct=String((res&&res.headers&&res.headers.get("content-type"))||"").toLowerCase();return Boolean(ct)&&!ct.includes("text/html")}self.addEventListener("fetch",e=>{const r=e.request;if(r.method!=="GET")return;const u=new URL(r.url);if(u.origin===self.location.origin){if(u.pathname==="/"||u.pathname==="/app"||u.pathname==="/miniapp"||u.pathname==="/favicon.svg"||u.pathname==="/manifest.json"){const isHtml=u.pathname==="/"||u.pathname==="/app"||u.pathname==="/miniapp";const hasSens=u.searchParams.has("tgLaunch")||u.searchParams.has("token")||u.searchParams.has("secret")||u.searchParams.has("tvPair")||u.searchParams.has("code")||u.searchParams.has("tgWebAppData");const ck=new Request(u.origin+u.pathname);e.respondWith((async()=>{const c=await getSwCache(CACHE_NAME).catch(()=>null);const cachedShell=c?((await c.match(ck))||(isHtml?await c.match("/app"):null)):null;const np=fetch(r).then(nr=>{const ct=String((nr&&nr.headers&&nr.headers.get("content-type"))||"").toLowerCase();const okShellType=!isHtml||ct.includes("text/html");if(nr&&nr.status===200&&okShellType&&!parseSwCacheControl(nr).noStore&&!hasSens&&c){const cl=nr.clone();e.waitUntil(c.put(ck,cl).catch(()=>{}))}return nr});if(!cachedShell||hasSens){return np.catch(()=>cachedShell||Response.error())}let tid=null;const tp=new Promise(res=>{tid=setTimeout(()=>res(cachedShell),APP_SHELL_TIMEOUT_MS)});e.waitUntil(np.catch(()=>{}));try{const w=await Promise.race([np.catch(()=>cachedShell),tp]);return w||cachedShell}finally{if(tid!==null)clearTimeout(tid)}})());return}if(u.pathname.startsWith("/assets/")){e.respondWith(getSwCache(ASSET_CACHE).then(c=>c.match(r).then(cached=>{if(cached&&isSwValidAssetResponse(cached))return cached;return fetch(r).then(nr=>{if(nr&&nr.status===200&&isSwValidAssetResponse(nr)){e.waitUntil(putCapped(ASSET_CACHE,r,nr.clone(),MAX_ASSETS))}return nr}).catch(()=>Response.error())})).catch(()=>fetch(r)));return}if(u.pathname==="/api/tma/logo"||u.pathname==="/api/tma/logos"){e.respondWith(getSwCache(LOGO_CACHE).then(c=>c.match(r).then(cached=>{if(cached&&isSwJsonResponse(cached)&&isSwCachedApiFresh(cached,86400000))return cached;return fetch(r).then(nr=>{if(nr&&nr.status===200&&isSwJsonResponse(nr)&&!parseSwCacheControl(nr).noStore){e.waitUntil(putCapped(LOGO_CACHE,r,nr.clone(),MAX_LOGOS))}return nr}).catch(()=>cached||Response.error())})).catch(()=>fetch(r)));return}if(u.pathname==="/api/tma/episode-story"||u.pathname==="/api/tma/translate"||(u.pathname==="/api/tma/collections"&&u.searchParams.has("q")&&!u.searchParams.has("id"))){const fbTtl=u.pathname==="/api/tma/collections"?900000:21600000;e.respondWith(getSwCache(STORY_CACHE).then(c=>c.match(r).then(cached=>{if(cached&&isSwJsonResponse(cached)&&isSwCachedApiFresh(cached,fbTtl))return cached;return fetch(r).then(nr=>{if(nr&&nr.status===200&&isSwJsonResponse(nr)&&!parseSwCacheControl(nr).noStore){e.waitUntil(putCapped(STORY_CACHE,r,nr.clone(),MAX_STORIES))}return nr}).catch(()=>cached||Response.error())})).catch(()=>fetch(r)));return}if((u.pathname==="/api/tma/collections"&&!u.searchParams.has("id")&&!u.searchParams.has("q"))||(u.pathname==="/api/tma/universes"&&!u.searchParams.has("id"))){e.respondWith(getSwCache(LOGO_CACHE).then(c=>c.match(r).then(cached=>{if(cached&&isSwJsonResponse(cached)&&isSwResponseFresh(cached,COLLECTION_SWR_FRESH_MS))return cached;const fp=fetch(r).then(nr=>{if(nr&&nr.status===200&&isSwJsonResponse(nr)&&!parseSwCacheControl(nr).noStore){e.waitUntil(putCapped(LOGO_CACHE,r,nr.clone(),MAX_LOGOS))}return nr}).catch(()=>cached||Response.error());if(cached&&isSwJsonResponse(cached)){e.waitUntil(fp.catch(()=>{}));return cached}return fp})).catch(()=>fetch(r)));return}}if(u.hostname==="image.tmdb.org"){const isHealBypass=u.searchParams.has("_heal");const cleanKeyUrl=u.origin+u.pathname;e.respondWith((async()=>{const c=await getSwCache(IMG_CACHE).catch(()=>null);if(c&&isHealBypass){await c.delete(cleanKeyUrl).catch(()=>{});await c.delete(r).catch(()=>{})}else if(c){const cached=await c.match(cleanKeyUrl)||await c.match(r);if(cached&&cached.status===200){const ct=String(cached.headers.get("content-type")||"").toLowerCase();if(ct.startsWith("image/"))return cached;await c.delete(cleanKeyUrl).catch(()=>{})}}try{const corsReq=new Request(cleanKeyUrl,{mode:"cors",credentials:"omit",cache:isHealBypass?"reload":"default"});const nr=await fetch(corsReq);const ct=String((nr&&nr.headers&&nr.headers.get("content-type"))||"").toLowerCase();if(nr&&nr.status===200&&ct.startsWith("image/")){if(c)e.waitUntil(putCapped(IMG_CACHE,new Request(cleanKeyUrl),nr.clone(),MAX_IMG));return nr}return nr||Response.error()}catch(_e){return fetch(r).catch(()=>Response.error())}})());return}});`;
      return new Response(swCode, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/javascript; charset=utf-8",
          "Service-Worker-Allowed": "/",
          "Cache-Control": "no-cache, no-store, must-revalidate"
        }
      });
    }

    if (path === "/" || path === "/app" || path === "/miniapp") {
      const isNativeApkUa = /TelePortAPK\//i.test(String(request.headers.get("User-Agent") || ""));
      const variantName = isNativeApkUa ? "apk" : "web";
      const variantKey = `${url.origin}|${variantName}`;
      const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
      let cachedEntry = cachedAppHtmlByOrigin.get(variantKey);
      if (cachedEntry) {
        cachedAppHtmlByOrigin.delete(variantKey);
        cachedAppHtmlByOrigin.set(variantKey, cachedEntry);
      } else {
        // Cold-Start Edge-Cache-Fast-Path (automatisch per Build-Hash versioniert -> 0 veraltete Asset-Links nach Deploy!)
        const appShellEdgeSig = "__TMA_APP_SHELL_SIG__";
        const canUseAppShellEdge = appShellEdgeSig !== ("__TMA_" + "APP_SHELL_SIG__");
        const edgeCacheApp = (canUseAppShellEdge && typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const appEdgeKey = edgeCacheApp
          ? new Request(`${url.origin}/__edge_cache/app-shell/v1?variant=${variantName}&sig=${encodeURIComponent(appShellEdgeSig)}`, { method: "GET" })
          : null;
        if (edgeCacheApp && appEdgeKey) {
          try {
            const edgeHit = await edgeCacheApp.match(appEdgeKey);
            if (edgeHit && edgeHit.ok) {
              const hitEtag = String(edgeHit.headers.get("ETag") || "").trim();
              if (ifNoneMatch && hitEtag && ifNoneMatch === hitEtag) {
                cancelResponseBody(edgeHit);
                return new Response(null, {
                  status: 304,
                  headers: {
                    "ETag": hitEtag,
                    "Vary": "User-Agent",
                    "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
                    "X-App-Shell-Cache": "EDGE-HIT"
                  }
                });
              }
              return new Response(edgeHit.body, {
                status: 200,
                headers: {
                  "Content-Type": "text/html; charset=utf-8",
                  ...(hitEtag ? { "ETag": hitEtag } : {}),
                  "Vary": "User-Agent",
                  "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
                  ...EDGE_HTML_SECURITY_HEADERS,
                  "X-App-Shell-Cache": "EDGE-HIT"
                }
              });
            } else if (edgeHit) {
              cancelResponseBody(edgeHit);
            }
          } catch (_e) {}
        }

        let html = renderNetflixMiniAppHtml(url.origin);
        if (isNativeApkUa) {
          html = html.replace(/<script\b[^>]*src="https:\/\/telegram\.org\/js\/telegram-web-app\.js"[^>]*><\/script>\s*/i, "");
        }
        cachedEntry = { html, etag: computeLightweightEtag(html) };
        while (cachedAppHtmlByOrigin.size >= 12) {
          const oldestVariant = cachedAppHtmlByOrigin.keys().next().value;
          if (oldestVariant === undefined) break;
          cachedAppHtmlByOrigin.delete(oldestVariant);
        }
        cachedAppHtmlByOrigin.set(variantKey, cachedEntry);

        if (edgeCacheApp && appEdgeKey) {
          const edgeEntry = new Response(cachedEntry.html, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "ETag": cachedEntry.etag,
              "Cache-Control": "public, max-age=300",
              ...EDGE_HTML_SECURITY_HEADERS
            }
          });
          scheduleEdgeCachePut(edgeCacheApp, appEdgeKey, edgeEntry);
        }
      }
      if (ifNoneMatch && ifNoneMatch === cachedEntry.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            "ETag": cachedEntry.etag,
            "Vary": "User-Agent",
            "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
            ...EDGE_HTML_SECURITY_HEADERS
          }
        });
      }
      return new Response(cachedEntry.html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "ETag": cachedEntry.etag,
          "Vary": "User-Agent",
          "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
          ...EDGE_HTML_SECURITY_HEADERS
        }
      });
    }

    // Zero-Auth Public Fast-Paths (keine Auth/D1-User/KV-Settings nötig + 24h Cloudflare Edge Cache!)
    if (path === "/api/tma/logo" && request.method === "GET") {
      const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
      const id = String(url.searchParams.get("id") || "").trim();
      if (!/^\d+$/.test(id)) {
        return new Response(JSON.stringify({ ok: false, error: "Ungültige Medien-ID." }), { status: 400, headers: corsHeaders });
      }
      const edgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
      const cacheKeyReq = edgeCache
        ? new Request(`${url.origin}/__edge_cache/api/tma/logo/v1?type=${typeCode}&id=${encodeURIComponent(id)}`, { method: "GET" })
        : null;
      if (edgeCache && cacheKeyReq) {
        try {
          const hit = await edgeCache.match(cacheKeyReq);
          if (hit && hit.ok) {
            if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
            return new Response(hit.body, {
              status: hit.status,
              headers: { ...corsHeaders, "Cache-Control": "public, max-age=86400" }
            });
          } else if (hit) {
            cancelResponseBody(hit);
          }
        } catch (_e) {}
      }
      const logoRate = checkInMemoryIpRateLimit(logoMissIpRateMap, request, 60, 60000);
      if (logoRate.blocked) {
        return buildRateLimit429Response(corsHeaders, logoRate.waitSec, "Zu viele Logo-Anfragen. Bitte kurz warten.");
      }
      const logoPath = await resolveMediaClearLogoPath(env, typeCode, id, "");
      const isTransientEmptyLogo = !logoPath && (
        (typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now()) ||
        (typeof isSubrequestBudgetExhausted === "function" && isSubrequestBudgetExhausted())
      );
      const payloadObj = { ok: true, id: Number(id), typeCode, logo_path: logoPath || "" };
      if (isTransientEmptyLogo) payloadObj.transient = true;
      const payloadStr = JSON.stringify(payloadObj);
      if (edgeCache && cacheKeyReq && !isTransientEmptyLogo) {
        const cacheableRes = new Response(payloadStr, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=86400" }
        });
        scheduleEdgeCachePut(edgeCache, cacheKeyReq, cacheableRes);
      }
      return new Response(payloadStr, {
        status: 200,
        headers: { ...corsHeaders, "Cache-Control": isTransientEmptyLogo ? "public, max-age=60" : "public, max-age=86400" }
      });
    }

    if (path === "/api/tma/logos" && request.method === "GET") {
      const rawItems = String(url.searchParams.get("items") || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 8);
      const parsedMap = new Map();
      for (const token of rawItems) {
        const m = token.match(/^([ms])_(\d+)$/);
        if (m && !parsedMap.has(token)) parsedMap.set(token, { key: token, typeCode: m[1], id: Number(m[2]) });
      }
      const parsed = Array.from(parsedMap.values()).sort((a, b) => a.key.localeCompare(b.key));
      if (parsed.length === 0) {
        return new Response(JSON.stringify({ ok: true, logos: {} }), {
          status: 200,
          headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" }
        });
      }
      const canonicalItems = parsed.map(p => p.key).join(",");
      const edgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
      const cacheKeyReq = edgeCache
        ? new Request(`${url.origin}/__edge_cache/api/tma/logos/v1?items=${encodeURIComponent(canonicalItems)}`, { method: "GET" })
        : null;
      if (edgeCache && cacheKeyReq) {
        try {
          const hit = await edgeCache.match(cacheKeyReq);
          if (hit && hit.ok) {
            if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
            return new Response(hit.body, {
              status: hit.status,
              headers: { ...corsHeaders, "Cache-Control": "public, max-age=86400" }
            });
          } else if (hit) {
            cancelResponseBody(hit);
          }
        } catch (_e) {}
      }
      const logosRate = checkInMemoryIpRateLimit(logoMissIpRateMap, request, 60, 60000);
      if (logosRate.blocked) {
        return buildRateLimit429Response(corsHeaders, logosRate.waitSec, "Zu viele Logo-Batch-Anfragen. Bitte kurz warten.");
      }
      const logosOut = {};
      const batchMap = typeof getClearLogosBatchFromD1 === "function"
        ? await getClearLogosBatchFromD1(env, parsed, "m").catch(() => new Map())
        : new Map();
      const stillMissing = [];
      for (const p of parsed) {
        if (batchMap.has(p.key)) {
          logosOut[p.key] = batchMap.get(p.key) || "";
        } else {
          stillMissing.push(p);
        }
      }
      // Max. 4 uncached TMDb /images Abrufe in diesem Batch (innerhalb des Free-Plan-Budgets)
      if (stillMissing.length > 0 && hasSubrequestBudget(30)) {
        await Promise.all(stillMissing.slice(0, 4).map(async (p) => {
          if (!hasSubrequestBudget(34)) return;
          const lp = await resolveMediaClearLogoPath(env, p.typeCode, p.id, "").catch(() => "");
          const isTransientEmpty = !lp && (
            (typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now()) ||
            (typeof isSubrequestBudgetExhausted === "function" && isSubrequestBudgetExhausted())
          );
          if (!isTransientEmpty) {
            logosOut[p.key] = lp || "";
          }
        }));
      }
      const isCompleteLogoBatch = Object.keys(logosOut).length === parsed.length;
      const payloadStr = JSON.stringify({ ok: true, logos: logosOut });
      if (edgeCache && cacheKeyReq && isCompleteLogoBatch) {
        const cacheableRes = new Response(payloadStr, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=86400" }
        });
        scheduleEdgeCachePut(edgeCache, cacheKeyReq, cacheableRes);
      }
      return new Response(payloadStr, {
        status: 200,
        headers: { ...corsHeaders, "Cache-Control": isCompleteLogoBatch ? "public, max-age=86400" : "public, max-age=60" }
      });
    }

    // Selbstheilender Cover-Endpunkt (Zero-Auth, IP-Rate-Limit, Edge-Cache + D1-Persistenz)
    if (path === "/api/tma/heal-cover" && request.method === "GET") {
      const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
      const rawId = String(url.searchParams.get("id") || "").trim();
      if (!/^\d{1,12}$/.test(rawId) || Number(rawId) <= 0) {
        return new Response(JSON.stringify({ ok: false, error: "Ungültige Medien-ID." }), { status: 400, headers: corsHeaders });
      }
      const mediaId = Number(rawId);
      const rawSize = String(url.searchParams.get("size") || "w342").trim();
      const safeSize = /^(w92|w154|w185|w342|w500|w780|w1280|original)$/.test(rawSize) ? rawSize : "w342";
      const hintTitle = String(url.searchParams.get("title") || "").trim().slice(0, 140);
      const rawYear = String(url.searchParams.get("year") || "").trim();
      const hintYear = /^\d{4}$/.test(rawYear) ? rawYear : "";
      const brokenRaw = String(url.searchParams.get("broken") || "").trim().slice(0, 320);
      const brokenClean = brokenRaw.split("?")[0].trim();
      const brokenTmdbMatch = brokenClean.match(/\/t\/p\/(?:w\d+|original)(\/[^\s"'<>]+)$/);
      const brokenTmdbPath = brokenTmdbMatch ? brokenTmdbMatch[1] : (brokenClean.startsWith("/") && !brokenClean.startsWith("//") ? brokenClean : "");

      const edgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
      const brokenSig = brokenTmdbPath || (brokenClean ? brokenClean.slice(-48) : "missing");
      const healEdgeKey = edgeCache
        ? new Request(`${url.origin}/__edge_cache/api/tma/heal-cover/v1?type=${typeCode}&id=${mediaId}&size=${safeSize}&b=${encodeURIComponent(brokenSig)}`, { method: "GET" })
        : null;
      if (edgeCache && healEdgeKey) {
        try {
          const hit = await edgeCache.match(healEdgeKey);
          if (hit && hit.ok) {
            if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
            const cachedCc = hit.headers.get("Cache-Control") || "public, max-age=21600";
            return new Response(hit.body, {
              status: hit.status,
              headers: { ...corsHeaders, "Cache-Control": cachedCc }
            });
          } else if (hit) {
            cancelResponseBody(hit);
          }
        } catch (_e) {}
      }

      const healRate = checkInMemoryIpRateLimit(coverHealIpRateMap, request, 45, 60000);
      if (healRate.blocked) {
        return buildRateLimit429Response(corsHeaders, healRate.waitSec, "Zu viele Cover-Heilungs-Anfragen. Bitte kurz warten.");
      }

      const isValidTmdbPath = (p) => Boolean(p && typeof p === "string" && /^\/(?!\/)[^\s"'<>]+$/.test(p.trim()));
      const sanitizeExternalCover = (u) => {
        const s = String(u || "").trim();
        if (!s || (typeof isInvalidPosterToken === "function" && isInvalidPosterToken(s))) return "";
        const upgraded = /^http:\/\//i.test(s) ? ("https://" + s.slice(7)) : s;
        return isSafeExternalHttpsUrl(upgraded) ? upgraded : "";
      };
      const isSameAsBroken = (candPath, candExt) => {
        if (candPath && brokenTmdbPath && candPath === brokenTmdbPath) return true;
        if (candExt && brokenClean && candExt.split("?")[0] === brokenClean) return true;
        return false;
      };

      let d1Row = null;
      let db = null;
      try {
        db = await ensureD1Schema(env);
        if (db) {
          const tbl = typeCode === "s" ? "series" : "movies";
          d1Row = await db.prepare(
            `SELECT title, release_year, poster_path, backdrop_path, json_extract(details_json, '$.external_poster_url') AS external_poster_url FROM ${tbl} WHERE tmdb_id = ?1 LIMIT 1`
          ).bind(mediaId).first().catch(() => null);
        }
      } catch (_e) {}

      const resolvedTitle = String(d1Row?.title || hintTitle || memoryFallback.get(`title_cache_${typeCode}_${mediaId}`) || "").replace(/\s*\(\d{4}\)$/, "").trim();
      const resolvedYear = String(d1Row?.release_year || hintYear || "").match(/\d{4}/)?.[0] || "";
      const d1PosterPath = isValidTmdbPath(d1Row?.poster_path) ? String(d1Row.poster_path).trim() : null;
      const d1BackdropPath = isValidTmdbPath(d1Row?.backdrop_path) ? String(d1Row.backdrop_path).trim() : null;
      const d1ExtUrl = sanitizeExternalCover(d1Row?.external_poster_url);

      let healedPosterPath = null;
      let healedBackdropPath = d1BackdropPath;
      let healedExtUrl = "";
      let healSource = "";
      let shouldPersistToD1 = false;
      let hadTransientUpstreamError = false;

      // 1. Schnellpfad: D1 besitzt bereits ein anderes gültiges Cover als das gemeldete defekte
      if (d1PosterPath && !isSameAsBroken(d1PosterPath, "")) {
        healedPosterPath = d1PosterPath;
        healSource = "d1_poster";
      } else if (d1ExtUrl && !isSameAsBroken("", d1ExtUrl)) {
        healedExtUrl = d1ExtUrl;
        healSource = "d1_external";
        if (d1PosterPath && isSameAsBroken(d1PosterPath, "")) {
          shouldPersistToD1 = true;
        }
      }

      // 2. TMDb Live-Heilung (alternative Poster, Staffel-Poster oder Backdrop)
      if (!healedPosterPath && !healedExtUrl && mediaId < 8000000 && hasTmdbCredentials(env) && hasSubrequestBudget(34)) {
        try {
          const epType = typeCode === "s" ? "tv" : "movie";
          const imgRes = await fetchWithTimeout(
            `https://api.themoviedb.org/3/${epType}/${mediaId}?append_to_response=images&include_image_language=de,en,fr,es,it,ru,null&language=de-DE`,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3200
          );
          if (imgRes && imgRes.ok) {
            const imgData = await imgRes.json().catch(() => null);
            if (imgData) {
              if (!healedBackdropPath && isValidTmdbPath(imgData.backdrop_path)) {
                healedBackdropPath = String(imgData.backdrop_path).trim();
              }
              const pathCandidates = [];
              if (isValidTmdbPath(imgData.poster_path)) pathCandidates.push(String(imgData.poster_path).trim());
              if (Array.isArray(imgData.images?.posters)) {
                for (const p of imgData.images.posters.slice(0, 12)) {
                  if (isValidTmdbPath(p?.file_path)) pathCandidates.push(String(p.file_path).trim());
                }
              }
              if (typeCode === "s" && Array.isArray(imgData.seasons)) {
                for (const s of imgData.seasons) {
                  if (isValidTmdbPath(s?.poster_path)) pathCandidates.push(String(s.poster_path).trim());
                }
              }
              if (isValidTmdbPath(imgData.backdrop_path)) pathCandidates.push(String(imgData.backdrop_path).trim());
              if (Array.isArray(imgData.images?.backdrops)) {
                for (const b of imgData.images.backdrops.slice(0, 4)) {
                  if (isValidTmdbPath(b?.file_path)) pathCandidates.push(String(b.file_path).trim());
                }
              }
              const freshPath = pathCandidates.find((p) => !isSameAsBroken(p, ""));
              if (freshPath) {
                healedPosterPath = freshPath;
                healSource = "tmdb";
                shouldPersistToD1 = (healedPosterPath !== d1PosterPath);
              }
            }
          } else {
            if (!imgRes || imgRes.status === 429 || imgRes.status >= 500) {
              hadTransientUpstreamError = true;
            }
            cancelResponseBody(imgRes);
          }
        } catch (_e) {
          hadTransientUpstreamError = true;
        }
      }

      // 3. Externe Fallback-Kaskade: TVMaze (Serien) -> Apple iTunes DE -> OMDb
      if (!healedPosterPath && !healedExtUrl && resolvedTitle && hasSubrequestBudget(24)) {
        if (typeCode === "s" && typeof fetchTvMazeSeriesFallback === "function") {
          const tvm = await fetchTvMazeSeriesFallback(resolvedTitle, resolvedYear).catch(() => null);
          const tvmUrl = sanitizeExternalCover(tvm?.imageOriginal);
          if (tvmUrl && !isSameAsBroken("", tvmUrl)) {
            healedExtUrl = tvmUrl;
            healSource = "tvmaze";
            shouldPersistToD1 = true;
          }
        }
        if (!healedExtUrl && hasSubrequestBudget(20) && typeof fetchItunesFallback === "function") {
          const itunes = await fetchItunesFallback(env, resolvedTitle, resolvedYear, typeCode).catch(() => null);
          const itUrl = sanitizeExternalCover(itunes?.external_poster_url);
          if (itUrl && !isSameAsBroken("", itUrl)) {
            healedExtUrl = itUrl;
            healSource = "itunes";
            shouldPersistToD1 = true;
          }
        }
        if (!healedExtUrl && hasSubrequestBudget(16) && typeof fetchOmdbFallback === "function") {
          const omdb = await fetchOmdbFallback(env, resolvedTitle, resolvedYear, typeCode).catch(() => null);
          const omUrl = sanitizeExternalCover(omdb?.external_poster_url);
          if (omUrl && !isSameAsBroken("", omUrl)) {
            healedExtUrl = omUrl;
            healSource = "omdb";
            shouldPersistToD1 = true;
          }
        }
      }

      // 4. Letzter Notfall-Fallback: vorhandener D1-Backdrop, falls anders als defekter Pfad
      if (!healedPosterPath && !healedExtUrl && d1BackdropPath && !isSameAsBroken(d1BackdropPath, "")) {
        healedPosterPath = d1BackdropPath;
        healSource = "d1_backdrop";
        shouldPersistToD1 = (healedPosterPath !== d1PosterPath);
      }

      const finalUrl = resolvePosterUrl(healedPosterPath, safeSize, healedExtUrl || "");
      const isHealed = Boolean(finalUrl);

      // 5. Geheiltes Cover dauerhaft in D1, RAM-Caches, Playlists & Edge-Cache synchronisieren (nur wenn Datensatz existiert)
      if (isHealed && shouldPersistToD1) {
        const clearBrokenPosterPath = Boolean(!healedPosterPath && healedExtUrl && d1PosterPath && isSameAsBroken(d1PosterPath, ""));
        const persistTask = async () => {
          try {
            if (db && d1Row) {
              const tbl = typeCode === "s" ? "series" : "movies";
              trackStat("d1Writes");
              await db.prepare(
                `UPDATE ${tbl}
                 SET poster_path = CASE WHEN ?6 = 1 THEN NULL ELSE COALESCE(?1, poster_path) END,
                     backdrop_path = COALESCE(?2, backdrop_path),
                     details_json = CASE
                       WHEN json_valid(details_json) THEN json_set(
                         details_json,
                         '$.poster_path', CASE WHEN ?6 = 1 THEN NULL ELSE COALESCE(?1, json_extract(details_json, '$.poster_path')) END,
                         '$.external_poster_url', CASE WHEN ?3 != '' THEN ?3 ELSE COALESCE(json_extract(details_json, '$.external_poster_url'), '') END
                       )
                       ELSE details_json
                     END,
                     updated_at = ?4
                 WHERE tmdb_id = ?5`
              ).bind(healedPosterPath, healedBackdropPath, healedExtUrl || "", Date.now(), mediaId, clearBrokenPosterPath ? 1 : 0).run().catch(() => null);
            }
            const cacheKey = `${typeCode === "s" ? "tv" : "movie"}_${mediaId}`;
            const cachedDet = getCachedTmdb(cacheKey);
            if (cachedDet) {
              if (healedPosterPath) cachedDet.poster_path = healedPosterPath;
              else if (clearBrokenPosterPath) cachedDet.poster_path = null;
              if (healedExtUrl) cachedDet.external_poster_url = healedExtUrl;
              if (healedBackdropPath && !cachedDet.backdrop_path) cachedDet.backdrop_path = healedBackdropPath;
              setCachedTmdb(cacheKey, cachedDet);
            }
            for (const mk of [`d1_${typeCode === "s" ? "series" : "movie"}_${mediaId}`, `d1_catalog_${typeCode === "s" ? "series" : "movie"}_${mediaId}`]) {
              const memObj = memoryFallback.get(mk);
              if (memObj) {
                if (healedPosterPath) memObj.poster_path = healedPosterPath;
                else if (clearBrokenPosterPath) memObj.poster_path = null;
                if (healedExtUrl) memObj.external_poster_url = healedExtUrl;
                memoryFallback.set(mk, memObj);
              }
            }
            const posterLookup = memoryFallback.get("d1_poster_lookup_cache");
            if (posterLookup instanceof Map) {
              const lk = `${typeCode}_${mediaId}`;
              const prevLk = posterLookup.get(lk);
              const thumb185 = resolvePosterUrl(healedPosterPath, "w185", healedExtUrl || "");
              if (thumb185 && prevLk && typeof prevLk === "object") {
                posterLookup.set(lk, { ...prevLk, poster: thumb185 });
              } else {
                posterLookup.delete(lk);
              }
            }
            memoryFallback.delete(`d1_poster_miss_${typeCode}_${mediaId}`);
            memoryFallback.delete(`d1_vip_discover_cache_${typeCode}`);
            memoryFallback.delete(`d1_vip_discover_rows_${typeCode}`);
            memoryFallback.delete(`d1_admin_media_list_cache_${typeCode}`);
            if (typeof backfillMediaPosterInLists === "function") {
              await backfillMediaPosterInLists(env, typeCode, mediaId, healedPosterPath, healedExtUrl, null, Boolean(brokenTmdbPath || brokenClean)).catch(() => null);
            }
            if (edgeCache) {
              const canDeleteEdge = typeof getInvocationSubrequests !== "function" || getInvocationSubrequests() <= 45;
              if (canDeleteEdge) {
                if (typeof incrementInvocationSubrequests === "function") incrementInvocationSubrequests(2);
                await Promise.all([
                  edgeCache.delete(new Request(`${url.origin}/__edge_cache/api/tma/details/base/v2?type=${typeCode}&id=${mediaId}`, { method: "GET" })).catch(() => null),
                  edgeCache.delete(new Request(`${url.origin}/__edge_cache/api/tma/details/std/v2?type=${typeCode}&id=${mediaId}`, { method: "GET" })).catch(() => null)
                ]);
              }
            }
          } catch (_e) {}
        };
        if (typeof scheduleBackgroundWork === "function") {
          scheduleBackgroundWork(persistTask);
        } else {
          await persistTask();
        }
      }

      const isTransientMiss = !isHealed && (
        hadTransientUpstreamError ||
        (typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now()) ||
        (typeof isSubrequestBudgetExhausted === "function" && isSubrequestBudgetExhausted())
      );
      const ttlSec = isHealed ? 86400 : (isTransientMiss ? 0 : 21600);
      const respObj = {
        ok: true,
        id: mediaId,
        typeCode,
        healed: isHealed,
        source: healSource || "none",
        poster_path: healedPosterPath || null,
        external_poster_url: healedExtUrl || "",
        backdrop_path: healedBackdropPath || null,
        url: finalUrl || ""
      };
      if (isTransientMiss) respObj.transient = true;
      const respStr = JSON.stringify(respObj);
      if (edgeCache && healEdgeKey && !isTransientMiss) {
        scheduleEdgeCachePut(edgeCache, healEdgeKey, new Response(respStr, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${ttlSec}` }
        }));
      }
      return new Response(respStr, {
        status: 200,
        headers: { ...corsHeaders, "Cache-Control": isTransientMiss ? "no-store" : `public, max-age=${ttlSec}` }
      });
    }

    if (path === "/api/tma/collections" && request.method === "GET" && !url.searchParams.get("id")) {
      const colSearchQ = (url.searchParams.get("q") || "").trim().slice(0, 100);
      if (!colSearchQ) {
        if (!cachedFeaturedCollectionsJson) {
          cachedFeaturedCollectionsJson = JSON.stringify({
            ok: true,
            collections: FEATURED_COLLECTIONS
          });
        }
        return new Response(cachedFeaturedCollectionsJson, {
          status: 200,
          headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" }
        });
      }
      const forceRefreshColQ = url.searchParams.get("refresh") === "1";
      const edgeCacheColQ = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
      const qCacheKey = edgeCacheColQ
        ? new Request(`${url.origin}/__edge_cache/api/tma/collections/q/v1?q=${encodeURIComponent(colSearchQ.toLowerCase())}`, { method: "GET" })
        : null;
      if (edgeCacheColQ && qCacheKey && !forceRefreshColQ) {
        try {
          const cachedQRes = await edgeCacheColQ.match(qCacheKey);
          if (cachedQRes && cachedQRes.ok) {
            if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
            return new Response(cachedQRes.body, {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=900", "X-Edge-Cache": "HIT" }
            });
          } else if (cachedQRes) {
            cancelResponseBody(cachedQRes);
          }
        } catch (_e) {}
      }
      const colQRate = checkInMemoryIpRateLimit(collectionSearchIpRateMap, request, 25, 60000);
      if (colQRate.blocked) {
        return new Response(JSON.stringify({ ok: false, error: `Zu viele Suchanfragen. Bitte warte ${colQRate.waitSec} Sekunden.` }), {
          status: 429,
          headers: { ...corsHeaders, "Retry-After": String(colQRate.waitSec) }
        });
      }
      const found = await searchCollectionsTMDB(env, colSearchQ, 1);
      const qResults = found?.results || [];
      const qBodyStr = JSON.stringify({ ok: true, results: qResults });
      if (edgeCacheColQ && qCacheKey && qResults.length > 0) {
        const edgeQEntry = new Response(qBodyStr, {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" }
        });
        scheduleEdgeCachePut(edgeCacheColQ, qCacheKey, edgeQEntry);
      }
      return new Response(qBodyStr, {
        status: 200,
        headers: { ...corsHeaders, "Cache-Control": "public, max-age=900", "X-Edge-Cache": "MISS" }
      });
    }

    if (path === "/api/tma/universes" && request.method === "GET" && !url.searchParams.get("id")) {
      if (!cachedCinematicUniversesJson) {
        cachedCinematicUniversesJson = JSON.stringify({
          ok: true,
          universes: CINEMATIC_UNIVERSES
        });
      }
      return new Response(cachedCinematicUniversesJson, {
        status: 200,
        headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" }
      });
    }

    if (path === "/api/tma/translate" && (request.method === "POST" || request.method === "GET")) {
      let textToTranslate = "";
      let targetLang = "de";
      if (request.method === "POST") {
        const bodyObj = await readJsonBodyObject(request);
        textToTranslate = String(bodyObj.text || "").trim();
        targetLang = String(bodyObj.targetLang || "de").trim() || "de";
      } else {
        textToTranslate = String(url.searchParams.get("text") || "").trim();
        targetLang = String(url.searchParams.get("tl") || "de").trim() || "de";
      }
      if (!textToTranslate) {
        return new Response(JSON.stringify({ ok: false, error: "Kein Text übergeben." }), { status: 400, headers: corsHeaders });
      }
      if (!/^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(targetLang)) {
        targetLang = "de";
      }
      const clippedText = textToTranslate.slice(0, 1800);
      const trHash = computeLightweightEtag(`${targetLang}|${clippedText}`).replace(/[^a-zA-Z0-9_-]/g, "");
      const cacheKey = `tr_${targetLang}_${trHash}`;
      if (translateMemCache.has(cacheKey)) {
        return new Response(JSON.stringify({ ok: true, translatedText: translateMemCache.get(cacheKey), cached: true }), {
          status: 200,
          headers: { ...corsHeaders, "Cache-Control": "public, max-age=604800", "X-Translate-Cache": "RAM" }
        });
      }
      const edgeCacheTr = (typeof caches !== "undefined" && caches?.default) ? caches.default : null;
      const trCacheReq = edgeCacheTr
        ? new Request(`${url.origin}/__edge_cache/api/tma/translate/v1?tl=${encodeURIComponent(targetLang)}&h=${encodeURIComponent(trHash)}`, { method: "GET" })
        : null;
      const putTrMemCapped = (k, val) => {
        if (translateMemCache.has(k)) {
          translateMemCache.delete(k);
        } else if (translateMemCache.size >= MAX_TRANSLATE_MEM_ENTRIES) {
          const oldestKey = translateMemCache.keys().next().value;
          if (oldestKey !== undefined) translateMemCache.delete(oldestKey);
        }
        translateMemCache.set(k, val);
      };
      if (edgeCacheTr && trCacheReq) {
        try {
          const hitTr = await edgeCacheTr.match(trCacheReq);
          if (hitTr && hitTr.ok) {
            return new Response(hitTr.body, {
              status: 200,
              headers: {
                ...corsHeaders,
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=604800",
                "X-Translate-Cache": "EDGE"
              }
            });
          } else if (hitTr) {
            cancelResponseBody(hitTr);
          }
        } catch (_e) {}
      }
      const trRate = checkInMemoryIpRateLimit(translateIpRateMap, request, 20, 60000);
      if (trRate.blocked) {
        return buildRateLimit429Response(corsHeaders, trRate.waitSec, `Zu viele Übersetzungsanfragen. Bitte warte ${trRate.waitSec} Sekunden.`);
      }
      let translatedText = "";
      if (typeof translator === "function") {
        try {
          const trRes = await translator(clippedText, targetLang);
          if (trRes && trRes !== "Keine Beschreibung verfügbar." && trRes.toLowerCase() !== clippedText.toLowerCase()) {
            translatedText = trRes;
          }
        } catch (_tErr) {}
      } else {
        try {
          const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clippedText)}`;
          const gRes = await fetchWithTimeout(gUrl, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
              "Accept": "application/json, text/plain, */*"
            }
          }, 3800);
          if (gRes.ok) {
            const gData = await gRes.json();
            if (Array.isArray(gData) && Array.isArray(gData[0])) {
              translatedText = gData[0].map(part => (Array.isArray(part) && part[0] ? String(part[0]) : "")).join("").trim();
            }
          } else {
            cancelResponseBody(gRes);
          }
        } catch (_err) {}
        if (!translatedText) {
          try {
            const mUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clippedText.slice(0, 490))}&langpair=en|${encodeURIComponent(targetLang)}`;
            const mRes = await fetchWithTimeout(mUrl, {}, 3800);
            if (mRes.ok) {
              const mData = await mRes.json();
              const mCand = String(mData?.responseData?.translatedText || "").trim();
              const isValidMm = typeof isValidMyMemoryTranslation === "function"
                ? isValidMyMemoryTranslation(mData, mCand)
                : (Number(mData?.responseStatus ?? 200) === 200 && Boolean(mCand) && !/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(mCand));
              if (isValidMm) {
                translatedText = mCand;
              }
            } else {
              cancelResponseBody(mRes);
            }
          } catch (_err2) {}
        }
      }
      if (translatedText) {
        putTrMemCapped(cacheKey, translatedText);
        const payloadStr = JSON.stringify({ ok: true, translatedText });
        if (edgeCacheTr && trCacheReq) {
          const cacheableTrRes = new Response(payloadStr, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=604800" }
          });
          scheduleEdgeCachePut(edgeCacheTr, trCacheReq, cacheableTrRes);
        }
        return new Response(payloadStr, {
          status: 200,
          headers: { ...corsHeaders, "Cache-Control": "public, max-age=604800" }
        });
      }
      return new Response(JSON.stringify({ ok: false, error: "Übersetzungsdienst vorübergehend nicht erreichbar." }), { status: 502, headers: corsHeaders });
    }

    if (path === "/api/tma/episode-story" && (request.method === "POST" || request.method === "GET")) {
      try {
        const isGetEpStory = request.method === "GET";
        const body = isGetEpStory ? {} : await readJsonBodyObject(request);
        const rawSeriesId = String(isGetEpStory ? (url.searchParams.get("seriesId") || "") : (body.seriesId ?? "")).trim();
        const rawSeason = String(isGetEpStory ? (url.searchParams.get("season") ?? "1") : (body.season ?? "1")).trim();
        const rawEpisode = String(isGetEpStory ? (url.searchParams.get("episode") || "") : (body.episode ?? "")).trim();
        if (!/^\d+$/.test(rawSeriesId) || !/^\d+$/.test(rawSeason) || !/^\d+$/.test(rawEpisode)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Serien-, Staffel- oder Episodennummer." }), { status: 400, headers: corsHeaders });
        }
        const seriesIdNum = Number(rawSeriesId);
        const seasonNum = Number(rawSeason);
        const episodeNum = Number(rawEpisode);
        if (!Number.isSafeInteger(seriesIdNum) || seriesIdNum <= 0 || !Number.isSafeInteger(seasonNum) || seasonNum < 0 || seasonNum > 500 || !Number.isSafeInteger(episodeNum) || episodeNum <= 0 || episodeNum > 5000) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Serien-, Staffel- oder Episodennummer." }), { status: 400, headers: corsHeaders });
        }
        const epResponseHeaders = isGetEpStory
          ? { ...corsHeaders, "Cache-Control": "public, max-age=21600, stale-while-revalidate=86400" }
          : corsHeaders;
        const edgeCacheEp = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const epStoryEdgeKey = edgeCacheEp
          ? new Request(`${url.origin}/__edge_cache/api/tma/episode-story/v1?seriesId=${seriesIdNum}&season=${seasonNum}&episode=${episodeNum}`, { method: "GET" })
          : null;
        if (edgeCacheEp && epStoryEdgeKey) {
          try {
            const cachedEpRes = await edgeCacheEp.match(epStoryEdgeKey);
            if (cachedEpRes && cachedEpRes.ok) {
              if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              return new Response(cachedEpRes.body, { status: 200, headers: epResponseHeaders });
            } else if (cachedEpRes) {
              cancelResponseBody(cachedEpRes);
            }
          } catch (_e) {}
        }
        const epRate = checkInMemoryIpRateLimit(episodeStoryIpRateMap, request, 15, 60000);
        if (epRate.blocked) {
          return buildRateLimit429Response(corsHeaders, epRate.waitSec, `Zu viele Anfragen. Bitte warte ${epRate.waitSec} Sekunden.`);
        }
        const [sDetails, seasonData] = await Promise.all([
          fetchSeriesDetails(env, seriesIdNum),
          fetchSeasonDetails(env, seriesIdNum, seasonNum)
        ]);
        const matchedEp = (seasonData?.episodes || []).find(e => Number(e.episode_number) === episodeNum) || null;
        const epObj = matchedEp || {
          episode_number: episodeNum,
          season_number: seasonNum,
          name: `Folge ${episodeNum}`
        };
        const telegraphUrl = (sDetails?.id && matchedEp)
          ? await ensureEpisodeTelegraphUrl(env, seriesIdNum, sDetails, seasonNum, matchedEp)
          : "";
        const epPayloadStr = JSON.stringify({
          ok: true,
          telegraphUrl,
          episode: {
            episode_number: (epObj.episode_number !== undefined && epObj.episode_number !== null && epObj.episode_number !== "")
              ? Number(epObj.episode_number)
              : episodeNum,
            season_number: (epObj.season_number !== undefined && epObj.season_number !== null && epObj.season_number !== "")
              ? Number(epObj.season_number)
              : seasonNum,
            name: epObj.name || `Folge ${episodeNum}`,
            overview: epObj.overview || "",
            air_date: epObj.air_date || "",
            still_path: epObj.still_path || "",
            vote_average: Number(epObj.vote_average || 0),
            runtime: parseInt(String(epObj.runtime || ""), 10) || 0
          }
        });
        const hasValidEpStory = Boolean(matchedEp || telegraphUrl);
        if (edgeCacheEp && epStoryEdgeKey && hasValidEpStory) {
          const epCacheEntry = new Response(epPayloadStr, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=21600" }
          });
          scheduleEdgeCachePut(edgeCacheEp, epStoryEdgeKey, epCacheEntry);
        }
        const finalEpHeaders = hasValidEpStory
          ? epResponseHeaders
          : { ...corsHeaders, "Cache-Control": "no-store" };
        return new Response(epPayloadStr, { status: 200, headers: finalEpHeaders });
      } catch (_epErr) {
        return new Response(JSON.stringify({ ok: false, error: "Episoden-Story konnte nicht geladen werden." }), { status: 500, headers: corsHeaders });
      }
    }

    try {
      // Zentrale Sicherheits- & Auth-Weiche:
      // chatId stammt NIEMALS aus URL-Parametern (?chatId=...), sondern ausschließlich
      // aus kryptografisch verifiziertem Telegram initData oder einem signierten Account-Session-Token!
      const skipPreResolveAuth = request.method === "POST" && (
        path === "/api/tma/auth/init" ||
        path === "/api/tma/auth/telegram-widget" ||
        path === "/api/tma/auth/bot-code" ||
        path === "/api/tma/auth/login" ||
        path === "/api/tma/auth/tv-pair/start" ||
        path === "/api/tma/auth/tv-pair/poll"
      );
      const isTvSyncAccountRoute = path.startsWith("/api/tma/tv-sync/");
      const auth = skipPreResolveAuth
        ? { isAuthenticated: false, isGuest: true, authMethod: "guest", hasInitData: false, chatId: "guest", user: null, authFailureReason: null }
        : await resolveTmaAuthContext(request, env, { skipUserDbLookup: isTvSyncAccountRoute });
      const chatId = auth.isAuthenticated ? auth.chatId : "guest";
      // VIP-Zugriffsweiche: Qualitäten & Streams werden serverseitig ausschließlich für VIP-Mitglieder (oder Admins) ausgeliefert!
      const hasVipStreamAccess = Boolean(auth.isAuthenticated && (auth.user?.isVip || auth.user?.isAdmin));
      const ALLOWED_CLIENT_SETTINGS_KEYS = [
        "filtersActive", "showUnreleased", "onlyVipStreams",
        "includedFsk", "excludedFsk",
        "includedGenres", "excludedGenres",
        "includedEras", "excludedEras",
        "includedStudios", "excludedStudios",
        "includedPlatforms", "excludedPlatforms",
        "uiScale", "trailerProvider"
      ];
      const pickAllowedClientSettings = (rawObj) => {
        if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return null;
        const sanitized = {};
        for (const k of ALLOWED_CLIENT_SETTINGS_KEYS) {
          if (Object.prototype.hasOwnProperty.call(rawObj, k) && rawObj[k] !== undefined) {
            sanitized[k] = rawObj[k];
          }
        }
        return Object.keys(sanitized).length > 0 ? sanitized : null;
      };
      const sanitizeSettingsForClient = (sObj) => {
        if (!sObj || typeof sObj !== "object") return sObj;
        const copy = { ...sObj };
        if (copy.tmdbSync && typeof copy.tmdbSync === "object") {
          const { sessionId: _hiddenSessionId, ...safeSync } = copy.tmdbSync;
          copy.tmdbSync = safeSync;
        }
        return copy;
      };
      // Deterministischer, nutzerunabhängiger Filter-Hash für Cloudflare Edge Cache (/discover, /collections, /universes).
      // Berücksichtigt ausschließlich katalogrelevante Filterfelder (kein uiScale, kein trailerProvider, kein chatId).
      const buildCatalogEdgeFilterHash = (settingsObj, vipAccessFlag = false) => {
        const s = (settingsObj && typeof settingsObj === "object") ? settingsObj : {};
        const filtersActive = s.filtersActive !== false;
        const showUnreleased = Boolean(s.showUnreleased);
        const onlyVipStreams = Boolean(vipAccessFlag && s.onlyVipStreams);
        const normArr = (arr) => {
          if (!filtersActive || !Array.isArray(arr) || arr.length === 0) return [];
          return Array.from(new Set(arr.map(v => String(v ?? "").trim()).filter(Boolean))).sort();
        };
        const canonical = {
          fa: filtersActive ? 1 : 0,
          su: showUnreleased ? 1 : 0,
          ov: onlyVipStreams ? 1 : 0,
          ifsk: normArr(s.includedFsk),
          efsk: normArr(s.excludedFsk),
          ig: normArr(s.includedGenres),
          eg: normArr(s.excludedGenres),
          ie: normArr(s.includedEras),
          ee: normArr(s.excludedEras),
          is: normArr(s.includedStudios),
          es: normArr(s.excludedStudios),
          ip: normArr(s.includedPlatforms),
          ep: normArr(s.excludedPlatforms)
        };
        if (
          canonical.fa === 1 && canonical.su === 0 && canonical.ov === 0 &&
          canonical.ifsk.length === 0 && canonical.efsk.length === 0 &&
          canonical.ig.length === 0 && canonical.eg.length === 0 &&
          canonical.ie.length === 0 && canonical.ee.length === 0 &&
          canonical.is.length === 0 && canonical.es.length === 0 &&
          canonical.ip.length === 0 && canonical.ep.length === 0
        ) {
          return "default";
        }
        const serialized = JSON.stringify(canonical);
        let h1 = 0x811c9dc5;
        let h2 = 0x01000193;
        for (let i = 0; i < serialized.length; i++) {
          const c = serialized.charCodeAt(i);
          h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
          h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
        }
        return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
      };
      const purgeMediaEdgeCache = async (typeCode, tmdbId, seasons = []) => {
        const edgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const cleanId = String(tmdbId || "").trim();
        if (!edgeCache || !/^\d+$/.test(cleanId)) return 0;
        const tc = typeCode === "s" ? "s" : "m";
        const keys = [
          new Request(`${url.origin}/__edge_cache/api/tma/details/base/v2?type=${tc}&id=${encodeURIComponent(cleanId)}`, { method: "GET" }),
          new Request(`${url.origin}/__edge_cache/api/tma/details/std/v2?type=${tc}&id=${encodeURIComponent(cleanId)}`, { method: "GET" })
        ];
        if (tc === "s" && Array.isArray(seasons)) {
          const uniqSeasons = new Set();
          for (const s of seasons) {
            const sn = Number(s);
            if (Number.isInteger(sn) && sn >= 0 && sn <= 200) uniqSeasons.add(sn);
          }
          for (const sn of uniqSeasons) {
            keys.push(new Request(`${url.origin}/__edge_cache/api/tma/season/base/v1?seriesId=${encodeURIComponent(cleanId)}&season=${sn}`, { method: "GET" }));
            keys.push(new Request(`${url.origin}/__edge_cache/api/tma/season/std/v1?seriesId=${encodeURIComponent(cleanId)}&season=${sn}`, { method: "GET" }));
          }
        }
        const remainingBudget = typeof getInvocationSubrequests === "function"
          ? Math.max(0, 46 - getInvocationSubrequests())
          : keys.length;
        const keysToDelete = keys.slice(0, Math.min(remainingBudget, 12));
        if (!keysToDelete.length) return 0;
        if (typeof incrementInvocationSubrequests === "function") {
          incrementInvocationSubrequests(keysToDelete.length);
        }
        let deleted = 0;
        await Promise.all(keysToDelete.map(async (k) => {
          try {
            const did = await edgeCache.delete(k);
            if (did) deleted++;
          } catch (_e) {}
        }));
        return deleted;
      };
      const routeUsesClientSettings =
        path === "/api/tma/discover" ||
        path === "/api/tma/search" ||
        path === "/api/tma/collections" ||
        path === "/api/tma/universes" ||
        path === "/api/tma/similar" ||
        path === "/api/tma/stream" ||
        path === "/api/tma/stream-batch" ||
        path === "/api/tma/wishlist" ||
        path === "/api/tma/activity-log" ||
        (path === "/api/tma/settings" && request.method === "GET");
      let clientHeaderSettings = null;
      if (routeUsesClientSettings) {
        try {
          const rawHdr = request.headers.get("X-Tma-Settings");
          if (rawHdr && rawHdr.length <= 4096) {
            clientHeaderSettings = pickAllowedClientSettings(JSON.parse(decodeURIComponent(rawHdr)));
          }
        } catch (e) {}
      }
      const isLocalSandboxRuntime = typeof window !== "undefined" && typeof document !== "undefined";
      const guestMemSettings = isLocalSandboxRuntime ? (memoryFallback.get("settings_guest") || {}) : {};
      const hasClientHeaderSettings = Boolean(clientHeaderSettings && typeof clientHeaderSettings === "object");
      const discoverPageNum = path === "/api/tma/discover" ? Math.max(1, Number(url.searchParams.get("page") || 1)) : 1;
      const skipDiscoverSettings = path === "/api/tma/discover" && url.searchParams.get("skipSettings") === "1" && hasClientHeaderSettings;
      const isSearchBypass = path === "/api/tma/search" && url.searchParams.get("bypass") === "1";
      const isReadOnlyFilterEndpoint =
        (path === "/api/tma/search" && !isSearchBypass) ||
        path === "/api/tma/collections" ||
        path === "/api/tma/universes" ||
        path === "/api/tma/similar" ||
        (path === "/api/tma/discover" && (discoverPageNum > 1 || skipDiscoverSettings));
      const needsUserSettingsRead =
        (path === "/api/tma/discover" && (!hasClientHeaderSettings || (discoverPageNum <= 1 && !skipDiscoverSettings))) ||
        (isReadOnlyFilterEndpoint && !hasClientHeaderSettings) ||
        path === "/api/tma/stream" ||
        path === "/api/tma/stream-batch" ||
        (path === "/api/tma/activity-log" && request.method === "POST") ||
        (path === "/api/tma/settings" && request.method === "GET");
      const defaultBaseSettings = (typeof DEFAULT_USER_SETTINGS_TEMPLATE === "object" && DEFAULT_USER_SETTINGS_TEMPLATE)
        ? { ...DEFAULT_USER_SETTINGS_TEMPLATE, ...guestMemSettings }
        : { filtersActive: true, showUnreleased: false, ...guestMemSettings };
      const baseUserSettings = (auth.isAuthenticated && needsUserSettingsRead)
        ? await getUserSettings(env, chatId)
        : defaultBaseSettings;
      const settings = hasClientHeaderSettings
        ? { ...baseUserSettings, ...clientHeaderSettings }
        : baseUserSettings;
      if (hasClientHeaderSettings && path === "/api/tma/discover" && discoverPageNum <= 1 && !skipDiscoverSettings) {
        // Key-reihenfolge-unabhängiger Vergleich (verhindert blinde Writes bei jedem Discover-Aufruf!)
        const cmpSer = typeof stableJsonStringify === "function" ? stableJsonStringify : JSON.stringify;
        const settingsChanged = cmpSer(settings) !== cmpSer(baseUserSettings);
        if (settingsChanged) {
          if (auth.isAuthenticated) {
            scheduleBackgroundWork(() => saveUserSettings(env, chatId, settings));
          } else if (isLocalSandboxRuntime) {
            memoryFallback.set("settings_guest", settings);
          }
        }
      }

      // 1. Telegram initData & signierter Chat-Button Launch-Token (24h) Erst-Authentifizierung
      if (path === "/api/tma/auth/init" && request.method === "POST") {
        const initRate = checkInMemoryIpRateLimit(authInitIpRateMap, request, 30, 60000);
        if (initRate.blocked) {
          return buildRateLimit429Response(corsHeaders, initRate.waitSec, "Zu viele Anmelde-Anfragen. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const rawInit = String(body.initData || request.headers.get("X-Telegram-Init-Data") || "").trim();
        const rawLaunch = String(body.tgLaunch || request.headers.get("X-Telegram-Launch-Token") || url.searchParams.get("tgLaunch") || "").trim();

        if (!rawInit && !rawLaunch) {
          return new Response(JSON.stringify({ ok: false, error: "Keine Telegram initData oder Launch-Token übermittelt." }), { status: 400, headers: corsHeaders });
        }

        const effBotToken = String(env.TELEGRAM_BOT_TOKEN || env.BOT_TOKEN || "").trim();
        if (rawInit) {
          const verified = await verifyTelegramInitDataHmac(rawInit, effBotToken, env);
          if (verified.ok && verified.user) {
            const userProfile = await upsertTelegramUserInD1(env, verified.user);
            if (userProfile?._d1Unavailable && !userProfile?.isAdmin) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Anmeldung bitte gleich erneut versuchen.",
                retryAfterSec: 3
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            const sessionToken = await signTmaSessionToken({
              telegramId: String(verified.user.id),
              tgUsername: verified.user.username || "",
              firstName: verified.user.first_name || "",
              isAdmin: Boolean(userProfile?.isAdmin),
              isVip: Boolean(userProfile?.isVip),
              authMethod: "initData",
              hasInitData: true
            }, env);
            return new Response(JSON.stringify({
              ok: true,
              isAuthenticated: true,
              authMethod: "initData",
              user: userProfile,
              sessionToken
            }), { status: 200, headers: corsHeaders });
          }
          if (!rawLaunch) {
            return new Response(JSON.stringify({
              ok: false,
              code: verified.reasonCode || "INIT_DATA_INVALID",
              reasonCode: verified.reasonCode || "INIT_DATA_INVALID",
              error: verified.error || "initData Validierung fehlgeschlagen."
            }), { status: 401, headers: corsHeaders });
          }
        }

        if (rawLaunch && typeof verifyTelegramChatLaunchToken === "function") {
          const verifiedLaunch = await verifyTelegramChatLaunchToken(rawLaunch, env);
          if (verifiedLaunch && verifiedLaunch.ok && verifiedLaunch.chatId) {
            const hasD1LaunchInit = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
            const launchInitLookup = await getUserByTelegramIdFromD1(env, verifiedLaunch.chatId, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: hasD1LaunchInit }));
            const existingRow = launchInitLookup?.row || null;
            if (hasD1LaunchInit && !existingRow && launchInitLookup?.d1ReadFailed && !(typeof isAuthorizedAdminId === "function" && isAuthorizedAdminId(env, verifiedLaunch.chatId))) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Anmeldung bitte gleich erneut versuchen.",
                retryAfterSec: 3
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            const userProfile = (existingRow && existingRow.telegram_id)
              ? formatUserRowForClient(existingRow, env)
              : await upsertTelegramUserInD1(env, {
                  id: Number(verifiedLaunch.chatId),
                  first_name: "Telegram User",
                  last_name: "",
                  username: ""
                });
            if (userProfile?._d1Unavailable && !userProfile?.isAdmin) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Anmeldung bitte gleich erneut versuchen.",
                retryAfterSec: 3
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            const sessionToken = await signTmaSessionToken({
              telegramId: String(verifiedLaunch.chatId),
              tgUsername: userProfile?.tgUsername || "",
              firstName: userProfile?.firstName || "Telegram User",
              isAdmin: Boolean(userProfile?.isAdmin),
              isVip: Boolean(userProfile?.isVip),
              authMethod: "tgLaunch",
              hasInitData: true
            }, env);
            return new Response(JSON.stringify({
              ok: true,
              isAuthenticated: true,
              authMethod: "tgLaunch",
              user: userProfile,
              sessionToken
            }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({
            ok: false,
            code: "LAUNCH_TOKEN_INVALID",
            reasonCode: "LAUNCH_TOKEN_INVALID",
            error: verifiedLaunch?.error || "Chat-Button Launch-Token abgelaufen oder ungültig."
          }), { status: 401, headers: corsHeaders });
        }

        return new Response(JSON.stringify({ ok: false, code: "AUTH_FAILED", error: "Authentifizierung fehlgeschlagen." }), { status: 401, headers: corsHeaders });
      }

      // 2. Aktuellen Session-Status abfragen
      if (path === "/api/tma/auth/me" && request.method === "GET") {
        if (auth.isAuthenticated && auth.d1Unavailable && !auth.user?.isAdmin) {
          return new Response(JSON.stringify({
            ok: false,
            code: "D1_TEMPORARILY_UNAVAILABLE",
            error: "Datenbank vorübergehend überlastet – Sitzungsprüfung bitte gleich erneut versuchen.",
            retryAfterSec: 3
          }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          isAuthenticated: auth.isAuthenticated,
          isGuest: auth.isGuest,
          hasInitData: auth.hasInitData,
          authMethod: auth.authMethod || "guest",
          authFailureReason: auth.authFailureReason || "",
          user: auth.user
        }), { status: 200, headers: corsHeaders });
      }

      // 2b. Offizielles Telegram Login Widget (HMAC-SHA256 mit SHA256(BOT_TOKEN))
      if (path === "/api/tma/auth/telegram-widget" && request.method === "POST") {
        const widgetRate = checkInMemoryIpRateLimit(authWidgetIpRateMap, request, 15, 60000);
        if (widgetRate.blocked) {
          return buildRateLimit429Response(corsHeaders, widgetRate.waitSec, "Zu viele Widget-Anmeldungen. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const widgetData = (body && typeof body.user === "object" && body.user !== null) ? body.user : body;
        const verified = await verifyTelegramLoginWidgetHmac(widgetData, env.TELEGRAM_BOT_TOKEN || env.BOT_TOKEN, env);
        if (!verified.ok || !verified.user) {
          return new Response(JSON.stringify({ ok: false, error: verified.error || "Telegram Login-Widget Validierung fehlgeschlagen." }), { status: 401, headers: corsHeaders });
        }
        const userProfile = await upsertTelegramUserInD1(env, verified.user);
        if (userProfile?._d1Unavailable && !userProfile?.isAdmin) {
          return new Response(JSON.stringify({
            ok: false,
            code: "D1_TEMPORARILY_UNAVAILABLE",
            error: "Datenbank vorübergehend überlastet – Widget-Anmeldung bitte gleich erneut versuchen.",
            retryAfterSec: 3
          }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
        }
        const sessionToken = await signTmaSessionToken({
          telegramId: String(verified.user.id),
          tgUsername: verified.user.username || "",
          firstName: verified.user.first_name || "",
          isAdmin: Boolean(userProfile?.isAdmin),
          isVip: Boolean(userProfile?.isVip),
          authMethod: "telegram_widget",
          hasInitData: true
        }, env);
        return new Response(JSON.stringify({
          ok: true,
          isAuthenticated: true,
          user: userProfile,
          sessionToken
        }), { status: 200, headers: corsHeaders });
      }

      // 2c. 1-Klick Bot-App-Bestätigung & 6-stelliger Login-Code für Browser, PC & Smart-TV
      if (path === "/api/tma/auth/bot-code" && request.method === "POST") {
        const body = await readJsonBodyObject(request);
        const action = String(body.action || "create").trim();
        const isLocalSandbox = typeof window !== "undefined" && typeof document !== "undefined";
        const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
        const nowTs = Date.now();

        if (action === "create") {
          const createRl = checkInMemoryIpRateLimit(botCodeCreateRateMap, request, 10, 60000);
          if (createRl.blocked) {
            return buildRateLimit429Response(corsHeaders, createRl.waitSec, "Zu viele Login-Code-Anfragen. Bitte kurz warten.");
          }

          if (memoryFallback.size > 120) {
            for (const [mk, mv] of memoryFallback.entries()) {
              if (mk.startsWith("webauth_id_") && mv && Number(mv.expiresAt || 0) <= nowTs) {
                memoryFallback.delete(mk);
                if (mv.code) memoryFallback.delete(`webauth_code_${mv.code}`);
              }
            }
          }

          const randIdBytes = new Uint8Array(12);
          crypto.getRandomValues(randIdBytes);
          const challengeId = `wac_${bytesToHex(randIdBytes)}`;
          let code = generateCryptoDigits(6);
          const expiresAt = nowTs + 300000; // 5 Minuten gültig
          const botUsername = (await tgApi(env).getBotUsername(env).catch(() => "")) || "";
          const challengeObj = {
            challengeId,
            code,
            status: "pending",
            createdAt: nowTs,
            expiresAt,
            user: null
          };

          if (hasD1 && typeof ensureD1Schema === "function") {
            try {
              const db = await ensureD1Schema(env);
              if (!db) throw new Error("D1 unavailable");
              for (let codeTry = 0; codeTry < 4; codeTry++) {
                const existingCodeRow = await db.prepare("SELECT data_json FROM entity_cache WHERE cache_key = ?1")
                  .bind(`webauth_code_${code}`).first().catch(() => null);
                let activeCollision = false;
                if (existingCodeRow?.data_json) {
                  try {
                    const parsedEx = JSON.parse(existingCodeRow.data_json);
                    if (Number(parsedEx?.expiresAt || 0) > nowTs) activeCollision = true;
                  } catch (_e) {}
                }
                if (!activeCollision) break;
                code = generateCryptoDigits(6);
                challengeObj.code = code;
              }
              await db.batch([
                db.prepare("INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?1, 'webauth', ?2, ?3)")
                  .bind(`webauth_id_${challengeId}`, JSON.stringify(challengeObj), nowTs),
                db.prepare("INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?1, 'webauth', ?2, ?3)")
                  .bind(`webauth_code_${code}`, JSON.stringify({ challengeId, expiresAt }), nowTs)
              ]);
            } catch (_d1Err) {
              return new Response(JSON.stringify({ ok: false, error: "Login-Code konnte gerade nicht gespeichert werden. Bitte kurz erneut versuchen." }), { status: 503, headers: corsHeaders });
            }
          } else {
            try {
              await kvStageWrite(env, `webauth_id_${challengeId}`, challengeObj, { bindingName: "MOVIE_SAVED", expirationTtl: 300, periodicOnly: false, flushNow: true });
              await kvStageWrite(env, `webauth_code_${code}`, challengeId, { bindingName: "MOVIE_SAVED", expirationTtl: 300, periodicOnly: false, flushNow: true });
            } catch (_kvErr) {
              if (!isLocalSandbox) {
                return new Response(JSON.stringify({ ok: false, error: "Login-Code konnte gerade nicht gespeichert werden. Bitte kurz erneut versuchen." }), { status: 503, headers: corsHeaders });
              }
            }
          }
          memoryFallback.set(`webauth_id_${challengeId}`, challengeObj);
          memoryFallback.set(`webauth_code_${code}`, challengeId);

          const deepLink = botUsername
            ? `https://t.me/${botUsername.replace(/^@/, "")}?start=webauth_${challengeId}`
            : "";
          return new Response(JSON.stringify({
            ok: true,
            challengeId,
            code,
            botUsername: botUsername.replace(/^@/, ""),
            deepLink,
            expiresAt,
            canSimulateConfirm: isLocalSandbox
          }), { status: 200, headers: corsHeaders });
        }

        if (action === "simulate_confirm") {
          // Kritische Sicherheitssperre: Simulator-Auto-Login darf NIEMALS auf dem Live-Cloudflare-Worker laufen!
          if (!isLocalSandbox) {
            return new Response(JSON.stringify({
              ok: false,
              error: "Simulator-Bestätigung ist im Produktiv-Worker aus Sicherheitsgründen deaktiviert."
            }), { status: 403, headers: corsHeaders });
          }
          const challengeId = String(body.challengeId || "").trim();
          let challengeObj = memoryFallback.get(`webauth_id_${challengeId}`);
          if (!challengeObj) {
            const raw = await kvCachedGetRaw(env, `webauth_id_${challengeId}`, "MOVIE_SAVED", { bypassMemoryCache: true }).catch(() => null);
            if (raw) { try { challengeObj = JSON.parse(raw); } catch (e) {} }
          }
          if (!challengeObj) {
            return new Response(JSON.stringify({ ok: false, error: "Challenge nicht gefunden." }), { status: 404, headers: corsHeaders });
          }
          challengeObj.status = "confirmed";
          challengeObj.user = {
            id: 100998877,
            first_name: "Admin",
            username: "teleport_admin"
          };
          memoryFallback.set(`webauth_id_${challengeId}`, challengeObj);
          try {
            await kvStageWrite(env, `webauth_id_${challengeId}`, challengeObj, { bindingName: "MOVIE_SAVED", expirationTtl: 300, periodicOnly: false, flushNow: true });
          } catch (e) {}
          return new Response(JSON.stringify({ ok: true, status: "confirmed" }), { status: 200, headers: corsHeaders });
        }

        if (action === "poll") {
          const pollRate = checkInMemoryIpRateLimit(botCodePollIpRateMap, request, 45, 60000);
          if (pollRate.blocked) {
            return buildRateLimit429Response(corsHeaders, pollRate.waitSec, "Zu viele Status-Abfragen. Bitte kurz warten.");
          }
          const challengeId = String(body.challengeId || "").trim();
          if (!challengeId || !/^wac_[a-f0-9]{16,48}$/i.test(challengeId)) {
            return new Response(JSON.stringify({ ok: false, error: "challengeId fehlt oder ungültig" }), { status: 400, headers: corsHeaders });
          }
          // Auf Edge-Servern IMMER frisch aus D1 (stark konsistent!) bzw. KV (nur wenn kein D1 aktiv) lesen
          let challengeObj = null;
          if (!isLocalSandbox) {
            if (hasD1 && typeof getEntityFromD1 === "function") {
              challengeObj = await getEntityFromD1(env, `webauth_id_${challengeId}`, 360000, { bypassMemoryCache: true }).catch(() => null);
            } else if (!hasD1) {
              const raw = await kvCachedGetRaw(env, `webauth_id_${challengeId}`, "MOVIE_SAVED", { bypassMemoryCache: true }).catch(() => null);
              if (raw) { try { challengeObj = JSON.parse(raw); } catch (e) {} }
            }
          }
          if (!challengeObj && (isLocalSandbox || !hasD1)) {
            challengeObj = memoryFallback.get(`webauth_id_${challengeId}`);
          }
          if (!challengeObj || nowTs > Number(challengeObj.expiresAt || 0)) {
            memoryFallback.delete(`webauth_id_${challengeId}`);
            if (challengeObj?.code) memoryFallback.delete(`webauth_code_${challengeObj.code}`);
            return new Response(JSON.stringify({ ok: true, status: "expired" }), { status: 200, headers: corsHeaders });
          }
          if (challengeObj.status === "confirmed" && challengeObj.user && challengeObj.user.id) {
            // Einmal-Verwendung: atomar VOR Token-Ausstellung löschen (Replay-Schutz bei parallelen Polls!)
            if (hasD1 && typeof ensureD1Schema === "function") {
              const db = await ensureD1Schema(env);
              if (!db) {
                return new Response(JSON.stringify({
                  ok: false,
                  code: "D1_TEMPORARILY_UNAVAILABLE",
                  error: "Datenbank vorübergehend überlastet – Bot-Login bitte gleich erneut prüfen.",
                  retryAfterSec: 3
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
              }
              const delRes = await db.prepare("DELETE FROM entity_cache WHERE cache_key = ?1").bind(`webauth_id_${challengeId}`).run();
              if (delRes?.meta && Number(delRes.meta.changes || 0) === 0) {
                return new Response(JSON.stringify({ ok: true, status: "expired" }), { status: 200, headers: corsHeaders });
              }
              if (challengeObj.code) {
                await db.prepare("DELETE FROM entity_cache WHERE cache_key = ?1").bind(`webauth_code_${challengeObj.code}`).run().catch(() => {});
              }
            } else {
              await kvStageDelete(env, `webauth_id_${challengeId}`, "MOVIE_SAVED").catch(() => {});
              if (challengeObj.code) {
                await kvStageDelete(env, `webauth_code_${challengeObj.code}`, "MOVIE_SAVED").catch(() => {});
              }
            }
            memoryFallback.delete(`d1_entity_webauth_id_${challengeId}`);
            memoryFallback.delete(`webauth_id_${challengeId}`);
            if (challengeObj.code) {
              memoryFallback.delete(`d1_entity_webauth_code_${challengeObj.code}`);
              memoryFallback.delete(`webauth_code_${challengeObj.code}`);
            }
            const userProfile = await upsertTelegramUserInD1(env, challengeObj.user);
            if (userProfile?._d1Unavailable && !userProfile?.isAdmin) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Bot-Login bitte gleich erneut versuchen.",
                retryAfterSec: 3
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            const sessionToken = await signTmaSessionToken({
              telegramId: String(challengeObj.user.id),
              tgUsername: challengeObj.user.username || "",
              firstName: challengeObj.user.first_name || "",
              isAdmin: Boolean(userProfile?.isAdmin),
              isVip: Boolean(userProfile?.isVip),
              authMethod: "bot_code",
              hasInitData: true
            }, env);
            return new Response(JSON.stringify({
              ok: true,
              status: "confirmed",
              isAuthenticated: true,
              user: userProfile,
              sessionToken
            }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: true, status: "pending" }), { status: 200, headers: corsHeaders });
        }
        return new Response(JSON.stringify({ ok: false, error: "Unbekannte Bot-Code-Aktion." }), { status: 400, headers: corsHeaders });
      }

      // 3. Web-Login (Username + Passwort + optionaler TOTP 2FA Code) – inkl. Brute-Force-Schutz (max. 8 Fehlversuche / 10 Min.)
      if (path === "/api/tma/auth/login" && request.method === "POST") {
        const body = await readJsonBodyObject(request);
        const username = String(body.username || "").trim();
        const password = String(body.password || "");
        const totpCode = String(body.totpCode || "").trim();
        if (!username || !password) {
          return new Response(JSON.stringify({ ok: false, error: "Bitte Username und Passwort eingeben." }), { status: 400, headers: corsHeaders });
        }
        const ipLoginRl = checkInMemoryIpRateLimit(loginIpRateMap, request, 25, 10 * 60 * 1000);
        if (ipLoginRl.blocked) {
          return buildRateLimit429Response(corsHeaders, ipLoginRl.waitSec, "Zu viele Anmeldeversuche von dieser IP-Adresse. Bitte warte.");
        }
        const clientIp = String(request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown").split(",")[0].trim().slice(0, 64);
        const normUserKey = username.toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 40) || "empty";
        const rlKey = `login_rl_${normUserKey}_${clientIp}`;
        const rlWindowMs = 10 * 60 * 1000;
        const nowRl = Date.now();
        const memRlEntry = memoryFallback.get(rlKey);
        let rlEntry = (memRlEntry && nowRl <= Number(memRlEntry.resetAt || 0)) ? memRlEntry : null;
        if (typeof getEntityFromD1 === "function") {
          const d1Rl = await getEntityFromD1(env, rlKey, rlWindowMs, { bypassMemoryCache: true }).catch(() => null);
          if (d1Rl && nowRl <= Number(d1Rl.resetAt || 0)) {
            if (!rlEntry || Number(d1Rl.count || 0) >= Number(rlEntry.count || 0)) {
              rlEntry = d1Rl;
            }
          }
        }
        if (rlEntry && nowRl <= Number(rlEntry.resetAt || 0) && Number(rlEntry.count || 0) >= 8) {
          const waitSec = Math.max(10, Math.ceil((Number(rlEntry.resetAt) - nowRl) / 1000));
          return new Response(JSON.stringify({
            ok: false,
            error: `Zu viele fehlgeschlagene Anmeldeversuche. Bitte warte ${waitSec} Sekunden.`
          }), { status: 429, headers: { ...corsHeaders, "Retry-After": String(waitSec) } });
        }
        const recordLoginFailure = async () => {
          const nextEntry = (rlEntry && nowRl <= Number(rlEntry.resetAt || 0))
            ? { count: Number(rlEntry.count || 0) + 1, resetAt: Number(rlEntry.resetAt) }
            : { count: 1, resetAt: nowRl + rlWindowMs };
          memoryFallback.set(rlKey, nextEntry);
          if (typeof saveEntityToD1 === "function") {
            await saveEntityToD1(env, rlKey, "auth_rl", nextEntry).catch(() => {});
          }
        };
        const clearLoginFailures = async () => {
          memoryFallback.delete(rlKey);
          if (typeof deleteEntityFromD1 === "function") {
            await deleteEntityFromD1(env, rlKey).catch(() => {});
          }
        };

        const loginLookup = await getUserByCustomUsernameFromD1(env, username, { returnErrorMeta: true });
        if (loginLookup?.d1ReadFailed && !loginLookup?.row) {
          return new Response(JSON.stringify({
            ok: false,
            code: "D1_TEMPORARILY_UNAVAILABLE",
            error: "Datenbank vorübergehend überlastet – Anmeldung bitte in wenigen Sekunden erneut versuchen.",
            retryAfterSec: 3
          }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
        }
        const userRow = loginLookup?.row || null;
        if (!userRow || !userRow.password_hash || !userRow.password_salt) {
          await recordLoginFailure();
          return new Response(JSON.stringify({ ok: false, error: "Ungültiger Username oder Passwort." }), { status: 401, headers: corsHeaders });
        }
        const validPw = await verifyPasswordPbkdf2(password, userRow.password_salt, userRow.password_hash);
        if (!validPw) {
          await recordLoginFailure();
          return new Response(JSON.stringify({ ok: false, error: "Ungültiger Username oder Passwort." }), { status: 401, headers: corsHeaders });
        }
        if (Number(userRow.totp_enabled) === 1 && userRow.totp_secret) {
          if (!totpCode) {
            return new Response(JSON.stringify({
              ok: false,
              requires2fa: true,
              message: "Bitte 6-stelligen 2FA-Code aus deiner Authenticator-App eingeben."
            }), { status: 200, headers: corsHeaders });
          }
          const valid2fa = await verifyTotpCode(userRow.totp_secret, totpCode);
          if (!valid2fa) {
            await recordLoginFailure();
            return new Response(JSON.stringify({
              ok: false,
              requires2fa: true,
              error: "Ungültiger 6-stelliger 2FA-Code. Bitte erneut prüfen."
            }), { status: 200, headers: corsHeaders });
          }
        }
        await clearLoginFailures();
        const userProfile = formatUserRowForClient(userRow, env);
        const sessionToken = await signTmaSessionToken({
          telegramId: String(userRow.telegram_id),
          tgUsername: userRow.tg_username || "",
          firstName: userRow.first_name || "",
          isAdmin: Boolean(userProfile?.isAdmin),
          isVip: Boolean(userProfile?.isVip),
          authMethod: "password",
          hasInitData: false
        }, env);
        return new Response(JSON.stringify({
          ok: true,
          isAuthenticated: true,
          user: userProfile,
          sessionToken
        }), { status: 200, headers: corsHeaders });
      }

      // 4. Account absichern (Username + Passwort erstellen/ändern) -> NUR mit gültigem Telegram initData (oder bereits verifiziertem Account)!
      if (path === "/api/tma/auth/set-account" && request.method === "POST") {
        if (!auth.isAuthenticated || !auth.user) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Anmeldung erforderlich (HTTP 401). Bitte öffne die Mini-App über den Telegram-Bot oder logge dich erneut ein.",
            authFailureReason: auth.authFailureReason || "no_credentials"
          }), { status: 401, headers: corsHeaders });
        }
        if (!auth.hasInitData && !auth.user.hasPasswordAccount && auth.authMethod !== "tv_pair") {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – Kontoprüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({
            ok: false,
            error: "Erstmaliges Erstellen eines Accounts erfordert eine verifizierte Telegram- oder TV-Anmeldung."
          }), { status: 403, headers: corsHeaders });
        }
        const setAccRate = checkScopedRateLimit(setAccountRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 6, 60000);
        if (setAccRate.blocked) {
          return buildRateLimit429Response(corsHeaders, setAccRate.waitSec, "Zu viele Konto-Änderungen in kurzer Zeit. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const customUsername = String(body.customUsername || "").trim();
        const password = String(body.password || "");
        if (password.length < 6) {
          return new Response(JSON.stringify({ ok: false, error: "Das Passwort muss mindestens 6 Zeichen lang sein." }), { status: 400, headers: corsHeaders });
        }
        const { hashHex, saltHex } = await hashPasswordPbkdf2(password);
        const saved = await setCustomCredentialsInD1(env, auth.chatId, customUsername, hashHex, saltHex);
        if (!saved.ok) {
          return new Response(JSON.stringify(saved), { status: 400, headers: corsHeaders });
        }
        const sessionToken = await signTmaSessionToken({
          telegramId: String(auth.chatId),
          tgUsername: saved.user.tgUsername || "",
          firstName: saved.user.firstName || "",
          isAdmin: Boolean(saved.user?.isAdmin || auth.user?.isAdmin),
          isVip: Boolean(saved.user?.isVip || auth.user?.isVip),
          authMethod: "password",
          hasInitData: auth.hasInitData
        }, env);
        return new Response(JSON.stringify({
          ok: true,
          user: saved.user,
          sessionToken
        }), { status: 200, headers: corsHeaders });
      }

      // 4b. TOTP 2FA (Google Authenticator / Authy) Setup, Aktivierung & Deaktivierung
      if (path === "/api/tma/auth/2fa" && request.method === "POST") {
        if (!auth.isAuthenticated || !auth.user) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Nicht authentifiziert (HTTP 401).",
            authFailureReason: auth.authFailureReason || "no_credentials"
          }), { status: 401, headers: corsHeaders });
        }
        const body = await readJsonBodyObject(request);
        const action = String(body.action || "");
        const userRow = await getUserByTelegramIdFromD1(env, auth.chatId, true);

        if (action === "setup") {
          const setupRl = checkScopedRateLimit(totpSetupRateMap, `2fa-setup:${auth.chatId}`, 6, 60000);
          if (setupRl.blocked) {
            return buildRateLimit429Response(corsHeaders, setupRl.waitSec, "Zu viele 2FA-Einrichtungsversuche. Bitte kurz warten.");
          }
          if (Number(userRow?.totp_enabled) === 1 && userRow?.totp_secret) {
            return new Response(JSON.stringify({
              ok: false,
              error: "2FA ist bereits aktiv. Bitte deaktiviere 2FA zuerst mit deinem aktuellen 6-stelligen Code."
            }), { status: 400, headers: corsHeaders });
          }
          const newSecret = generateBase32TotpSecret(32);
          const savedSetup = await saveUserTotpInD1(env, auth.chatId, newSecret, false);
          if (!savedSetup) {
            return new Response(JSON.stringify({ ok: false, error: "2FA-Schlüssel konnte nicht in der Datenbank gespeichert werden." }), { status: 500, headers: corsHeaders });
          }
          const accountLabel = auth.user.customUsername || auth.user.tgUsername || `TG-${auth.chatId}`;
          const { otpauthUrl, qrCodeUrl } = buildOtpAuthUri(newSecret, accountLabel, "TelePort TMA");
          return new Response(JSON.stringify({
            ok: true,
            secret: newSecret,
            otpauthUrl,
            qrCodeUrl
          }), { status: 200, headers: corsHeaders });
        }

        const totpRlKey = `totp_rl_${String(auth.chatId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`;
        const totpRlWindowMs = 5 * 60 * 1000;
        const totpNow = Date.now();
        const checkTotpRateLimit = async () => {
          const memEntry = memoryFallback.get(totpRlKey);
          let entry = (memEntry && totpNow <= Number(memEntry.resetAt || 0)) ? memEntry : null;
          if (typeof getEntityFromD1 === "function") {
            const d1Entry = await getEntityFromD1(env, totpRlKey, totpRlWindowMs, { bypassMemoryCache: true }).catch(() => null);
            if (d1Entry && totpNow <= Number(d1Entry.resetAt || 0)) {
              if (!entry || Number(d1Entry.count || 0) >= Number(entry.count || 0)) {
                entry = d1Entry;
              }
            }
          }
          if (entry && totpNow <= Number(entry.resetAt || 0) && Number(entry.count || 0) >= 5) {
            const waitSec = Math.max(10, Math.ceil((Number(entry.resetAt) - totpNow) / 1000));
            return { blocked: true, waitSec, entry };
          }
          return { blocked: false, waitSec: 0, entry };
        };
        const recordTotpFailure = async (prevEntry) => {
          const nextEntry = (prevEntry && totpNow <= Number(prevEntry.resetAt || 0))
            ? { count: Number(prevEntry.count || 0) + 1, resetAt: Number(prevEntry.resetAt) }
            : { count: 1, resetAt: totpNow + totpRlWindowMs };
          memoryFallback.set(totpRlKey, nextEntry);
          if (typeof saveEntityToD1 === "function") {
            await saveEntityToD1(env, totpRlKey, "auth_rl", nextEntry).catch(() => {});
          }
        };
        const clearTotpFailures = async () => {
          memoryFallback.delete(totpRlKey);
          if (typeof deleteEntityFromD1 === "function") {
            await deleteEntityFromD1(env, totpRlKey).catch(() => {});
          }
        };

        if (action === "enable") {
          const rlCheck = await checkTotpRateLimit();
          if (rlCheck.blocked) {
            return new Response(JSON.stringify({
              ok: false,
              error: `Zu viele ungültige 2FA-Versuche. Bitte warte ${rlCheck.waitSec} Sekunden.`
            }), { status: 429, headers: { ...corsHeaders, "Retry-After": String(rlCheck.waitSec) } });
          }
          const code = String(body.code || "").trim();
          const pendingSecret = userRow?.totp_secret || "";
          if (!pendingSecret) {
            return new Response(JSON.stringify({ ok: false, error: "Bitte zuerst einen 2FA-Setup-Schlüssel generieren." }), { status: 400, headers: corsHeaders });
          }
          const valid = await verifyTotpCode(pendingSecret, code);
          if (!valid) {
            await recordTotpFailure(rlCheck.entry);
            return new Response(JSON.stringify({ ok: false, error: "Der eingegebene 6-stellige Code stimmt nicht überein." }), { status: 400, headers: corsHeaders });
          }
          await clearTotpFailures();
          const updatedUser = await saveUserTotpInD1(env, auth.chatId, pendingSecret, true);
          if (!updatedUser) {
            return new Response(JSON.stringify({ ok: false, error: "2FA-Status konnte nicht dauerhaft gespeichert werden." }), { status: 500, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: true, user: updatedUser }), { status: 200, headers: corsHeaders });
        }

        if (action === "disable") {
          const rlCheck = await checkTotpRateLimit();
          if (rlCheck.blocked) {
            return new Response(JSON.stringify({
              ok: false,
              error: `Zu viele ungültige 2FA-Versuche. Bitte warte ${rlCheck.waitSec} Sekunden.`
            }), { status: 429, headers: { ...corsHeaders, "Retry-After": String(rlCheck.waitSec) } });
          }
          const code = String(body.code || "").trim();
          if (userRow?.totp_secret && Number(userRow?.totp_enabled) === 1) {
            // Nur eine live verifizierte Telegram-Mini-App-Anfrage (aktueller X-Telegram-Init-Data Header) darf als Recovery ohne Code dienen;
            // niemals allein auf ein älteres 7-Tage-JWT verlassen!
            let hasLiveVerifiedInitData = false;
            const liveRawInit = String(request.headers.get("X-Telegram-Init-Data") || "").trim();
            const effBotToken = String(env?.TELEGRAM_BOT_TOKEN || env?.BOT_TOKEN || "").trim();
            if (liveRawInit && effBotToken && typeof verifyTelegramInitDataHmac === "function") {
              const verifiedLive = await verifyTelegramInitDataHmac(liveRawInit, effBotToken, env).catch(() => null);
              if (verifiedLive?.ok && verifiedLive?.user && String(verifiedLive.user.id) === String(auth.chatId)) {
                hasLiveVerifiedInitData = true;
              }
            }
            if (code || !hasLiveVerifiedInitData) {
              const valid = await verifyTotpCode(userRow.totp_secret, code);
              if (!valid) {
                await recordTotpFailure(rlCheck.entry);
                return new Response(JSON.stringify({ ok: false, error: "Bitte gültigen 6-stelligen 2FA-Code zur Deaktivierung eingeben." }), { status: 400, headers: corsHeaders });
              }
            }
          }
          await clearTotpFailures();
          const updatedUser = await saveUserTotpInD1(env, auth.chatId, null, false);
          if (!updatedUser) {
            return new Response(JSON.stringify({ ok: false, error: "2FA-Deaktivierung konnte nicht dauerhaft gespeichert werden." }), { status: 500, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: true, user: updatedUser }), { status: 200, headers: corsHeaders });
        }

        return new Response(JSON.stringify({ ok: false, error: "Unbekannte 2FA-Aktion." }), { status: 400, headers: corsHeaders });
      }

      // 4b. 1-Klick TV-Anmeldung vom Handy (6-stelliger Einmal-Code, 180s TTL, rein D1 -> 0 KV-Writes!)
      if (path === "/api/tma/auth/tv-pair/start" && request.method === "POST") {
        const now = Date.now();
        const tvStartRl = checkInMemoryIpRateLimit(tvPairStartRateMap, request, 10, 60000);
        if (tvStartRl.blocked) {
          return buildRateLimit429Response(corsHeaders, tvStartRl.waitSec, "Zu viele TV-Code-Anfragen. Bitte kurz warten.");
        }

        await ensureTvSyncD1Tables(env);
        const tvDb = getTvSyncD1Binding(env);
        const expiresAt = now + 180000;
        const claimToken = generateCryptoHex(32);
        let code = generateCryptoDigits(6);
        let inserted = false;
        if (tvDb) {
          if ((now - tvPairLastCleanupAt) >= 600000) {
            tvPairLastCleanupAt = now;
            scheduleBackgroundWork(() => tvDb.prepare("DELETE FROM tma_tv_login_pairs WHERE expires_at <= ?").bind(now).run().catch(() => {}));
          }
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              await tvDb.prepare(
                "INSERT INTO tma_tv_login_pairs (code, claim_token, status, attempts, created_at, expires_at) VALUES (?, ?, 'pending', 0, ?, ?)"
              ).bind(code, claimToken, now, expiresAt).run();
              inserted = true;
              break;
            } catch (_dup) {
              code = generateCryptoDigits(6);
            }
          }
          if (!inserted) {
            return new Response(JSON.stringify({ ok: false, error: "TV-Code konnte gerade nicht gespeichert werden. Bitte erneut versuchen." }), { status: 503, headers: corsHeaders });
          }
        } else {
          for (const [k, v] of tvSyncMemoryPairs.entries()) {
            if (!v || v.expiresAt <= now) tvSyncMemoryPairs.delete(k);
          }
          setCappedTvSyncMemoryEntry(tvSyncMemoryPairs, code, { code, claimToken, status: "pending", attempts: 0, createdAt: now, expiresAt }, now, 256);
        }
        return new Response(JSON.stringify({
          ok: true,
          code,
          claimToken,
          expiresAt,
          ttlSec: 180
        }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/auth/tv-pair/approve" && request.method === "POST") {
        if (!auth.isAuthenticated || !auth.chatId) {
          return new Response(JSON.stringify({ ok: false, error: "Bitte zuerst auf diesem Gerät einloggen." }), { status: 401, headers: corsHeaders });
        }
        await ensureTvSyncD1Tables(env);
        const body = await readJsonBodyObject(request);
        const code = String(body.code || "").replace(/[^0-9]/g, "").trim();
        if (!/^\d{6}$/.test(code)) {
          return new Response(JSON.stringify({ ok: false, error: "Bitte einen gültigen 6-stelligen TV-Code eingeben." }), { status: 400, headers: corsHeaders });
        }
        const now = Date.now();
        const approveOwnerKey = String(auth.user?.telegramId || auth.chatId);
        if (tvPairApproveRateMap.size > 64) {
          for (const [k, v] of tvPairApproveRateMap.entries()) {
            if (!v || v.resetAt <= now) tvPairApproveRateMap.delete(k);
          }
          if (tvPairApproveRateMap.size >= 512) {
            let evicted = 0;
            for (const oldKey of tvPairApproveRateMap.keys()) {
              tvPairApproveRateMap.delete(oldKey);
              evicted++;
              if (evicted >= 64) break;
            }
          }
        }
        const rateEntry = tvPairApproveRateMap.get(approveOwnerKey);
        if (rateEntry && rateEntry.resetAt > now && rateEntry.fails >= 5) {
          const waitSec = Math.max(2, Math.ceil((rateEntry.resetAt - now) / 1000));
          return buildRateLimit429Response(corsHeaders, waitSec, "Zu viele Fehlversuche. Bitte kurz warten.");
        }
        const recordApproveFail = () => {
          const cur = tvPairApproveRateMap.get(approveOwnerKey);
          if (!cur || cur.resetAt <= now) {
            tvPairApproveRateMap.set(approveOwnerKey, { fails: 1, resetAt: now + 60000 });
          } else {
            cur.fails += 1;
          }
        };
        const approvedPayload = {
          id: approveOwnerKey,
          username: String(auth.user?.tgUsername || ""),
          first_name: String(auth.user?.firstName || auth.user?.customUsername || "TelePort")
        };
        const tvDb = getTvSyncD1Binding(env);
        if (tvDb) {
          const row = await tvDb.prepare(
            "SELECT code, status, attempts, expires_at FROM tma_tv_login_pairs WHERE code = ?"
          ).bind(code).first();
          if (!row || Number(row.expires_at || 0) <= now) {
            if (row) await tvDb.prepare("DELETE FROM tma_tv_login_pairs WHERE code = ?").bind(code).run().catch(() => {});
            recordApproveFail();
            return new Response(JSON.stringify({ ok: false, error: "TV-Code abgelaufen oder nicht gefunden." }), { status: 404, headers: corsHeaders });
          }
          if (row.status !== "pending" || Number(row.attempts || 0) >= 5) {
            recordApproveFail();
            return new Response(JSON.stringify({ ok: false, error: "TV-Code wurde bereits verwendet oder gesperrt." }), { status: 409, headers: corsHeaders });
          }
          const updRes = await tvDb.prepare(
            "UPDATE tma_tv_login_pairs SET status = 'approved', telegram_id = ?, approved_user_json = ?, attempts = attempts + 1 WHERE code = ? AND status = 'pending' AND expires_at > ?"
          ).bind(approvedPayload.id, JSON.stringify(approvedPayload), code, now).run();
          if (updRes?.meta && Number(updRes.meta.changes || 0) === 0) {
            recordApproveFail();
            return new Response(JSON.stringify({ ok: false, error: "TV-Code wurde bereits verwendet oder gesperrt." }), { status: 409, headers: corsHeaders });
          }
        } else {
          const memRow = tvSyncMemoryPairs.get(code);
          if (!memRow || memRow.expiresAt <= now) {
            tvSyncMemoryPairs.delete(code);
            recordApproveFail();
            return new Response(JSON.stringify({ ok: false, error: "TV-Code abgelaufen oder nicht gefunden." }), { status: 404, headers: corsHeaders });
          }
          if (memRow.status !== "pending" || memRow.attempts >= 5) {
            recordApproveFail();
            return new Response(JSON.stringify({ ok: false, error: "TV-Code wurde bereits verwendet oder gesperrt." }), { status: 409, headers: corsHeaders });
          }
          memRow.status = "approved";
          memRow.telegramId = approvedPayload.id;
          memRow.approvedUser = approvedPayload;
          memRow.attempts += 1;
        }
        tvPairApproveRateMap.delete(approveOwnerKey);
        return new Response(JSON.stringify({ ok: true, approved: true }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/auth/tv-pair/poll" && request.method === "POST") {
        const tvPollRate = checkInMemoryIpRateLimit(tvPairPollIpRateMap, request, 45, 60000);
        if (tvPollRate.blocked) {
          return buildRateLimit429Response(corsHeaders, tvPollRate.waitSec, "Zu viele TV-Abfragen. Bitte kurz warten.");
        }
        await ensureTvSyncD1Tables(env);
        const body = await readJsonBodyObject(request);
        const claimToken = String(body.claimToken || "").trim();
        if (!/^[a-f0-9]{32,128}$/i.test(claimToken)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültiger Abruf-Token." }), { status: 400, headers: corsHeaders });
        }
        const now = Date.now();
        const tvDb = getTvSyncD1Binding(env);
        let row = null;
        if (tvDb) {
          row = await tvDb.prepare(
            "SELECT code, claim_token, status, telegram_id, approved_user_json, expires_at FROM tma_tv_login_pairs WHERE claim_token = ?"
          ).bind(claimToken).first();
        } else {
          for (const item of tvSyncMemoryPairs.values()) {
            if (item && item.claimToken === claimToken) { row = item; break; }
          }
        }
        const exp = Number(row?.expires_at || row?.expiresAt || 0);
        if (!row || exp <= now) {
          if (row) {
            if (tvDb) await tvDb.prepare("DELETE FROM tma_tv_login_pairs WHERE claim_token = ?").bind(claimToken).run().catch(() => {});
            else tvSyncMemoryPairs.delete(row.code);
          }
          return new Response(JSON.stringify({ ok: true, status: "expired" }), { status: 200, headers: corsHeaders });
        }
        if (row.status === "approved" && (row.telegram_id || row.telegramId)) {
          // Einmal-Einlösung: atomar löschen, bevor Token ausgestellt wird (Replay-Schutz)
          if (tvDb) {
            const delRes = await tvDb.prepare(
              "DELETE FROM tma_tv_login_pairs WHERE claim_token = ? AND status = 'approved'"
            ).bind(claimToken).run();
            if (delRes?.meta && Number(delRes.meta.changes || 0) === 0) {
              return new Response(JSON.stringify({ ok: true, status: "expired" }), { status: 200, headers: corsHeaders });
            }
          } else {
            tvSyncMemoryPairs.delete(row.code);
          }
          let parsedUser = row.approvedUser || null;
          if (!parsedUser && row.approved_user_json) {
            try { parsedUser = JSON.parse(row.approved_user_json); } catch (_e) {}
          }
          const tgIdStr = String(row.telegram_id || row.telegramId || parsedUser?.id || "");
          const userObj = {
            id: tgIdStr,
            username: String(parsedUser?.username || ""),
            first_name: String(parsedUser?.first_name || "TelePort")
          };
          const userProfile = await upsertTelegramUserInD1(env, userObj);
          if (userProfile?._d1Unavailable && !userProfile?.isAdmin) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – TV-Kopplung bitte gleich erneut versuchen.",
              retryAfterSec: 3
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
          }
          const sessionToken = await signTmaSessionToken({
            telegramId: tgIdStr,
            tgUsername: userProfile?.tgUsername || userObj.username || "",
            firstName: userProfile?.firstName || userObj.first_name || "",
            isAdmin: Boolean(userProfile?.isAdmin),
            isVip: Boolean(userProfile?.isVip),
            authMethod: "tv_pair",
            hasInitData: false
          }, env);
          return new Response(JSON.stringify({
            ok: true,
            status: "confirmed",
            isAuthenticated: true,
            user: userProfile,
            sessionToken
          }), { status: 200, headers: corsHeaders });
        }
        return new Response(JSON.stringify({ ok: true, status: "pending" }), { status: 200, headers: corsHeaders });
      }

      // 4c. Konto-gekoppelter Handy -> TV Live-Sync (Präsenz, WebRTC-Signaling & Fallback-Relay, rein D1 -> 0 KV-Writes!)
      if (path.startsWith("/api/tma/tv-sync/")) {
        if (!auth.isAuthenticated || !auth.chatId) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Bitte einloggen, um Geräte im selben Konto zu verbinden." }), { status: 401, headers: corsHeaders });
        }
        const ownerId = String(auth.user?.telegramId || auth.chatId).trim();
        const tvSyncRate = checkScopedRateLimit(tvSyncUserRateMap, `u:${ownerId}`, 150, 60000);
        if (tvSyncRate.blocked) {
          return buildRateLimit429Response(corsHeaders, tvSyncRate.waitSec, "Zu viele TV-Sync-Signale in kurzer Zeit. Bitte kurz warten.");
        }
        const now = Date.now();
        if (path === "/api/tma/tv-sync/presence" && request.method === "GET") {
          const cachedPresenceEntry = tvSyncPresenceListCache.get(ownerId);
          if (cachedPresenceEntry && (now - cachedPresenceEntry.ts) < 10000) {
            return new Response(cachedPresenceEntry.payloadStr, { status: 200, headers: corsHeaders });
          }
        }
        await ensureTvSyncD1Tables(env);
        const tvDb = getTvSyncD1Binding(env);
        const body = request.method === "POST" ? await readJsonBodyObject(request) : {};

        if (path === "/api/tma/tv-sync/presence") {
          const action = String(body.action || (request.method === "GET" ? "list" : "")).trim();
          if (action === "register") {
            const deviceId = sanitizeTvSyncDeviceId(body.deviceId);
            if (!deviceId) {
              return new Response(JSON.stringify({ ok: false, error: "Ungültige deviceId" }), { status: 400, headers: corsHeaders });
            }
            const deviceLabel = String(body.deviceLabel || "TV").trim().slice(0, 40) || "TV";
            const platform = String(body.platform || "tv").trim().slice(0, 24);
            const roomKey = `presence:${ownerId}:${deviceId}`;
            const expiresAt = now + 240000;
            const payloadStr = JSON.stringify({ platform, allowRemote: true });
            if (tvDb) {
              try {
                const lastCleanupAt = tvSyncPresenceLastCleanupMap.get(ownerId) || 0;
                const shouldCleanupExpired = (now - lastCleanupAt) >= 600000;
                const upsertStmt = tvDb.prepare(
                  "INSERT INTO tma_tv_sync_rooms (room_key, telegram_id, kind, device_id, device_label, payload_json, seq, updated_at, expires_at) VALUES (?, ?, 'presence', ?, ?, ?, 0, ?, ?) ON CONFLICT(room_key) DO UPDATE SET device_label = excluded.device_label, payload_json = excluded.payload_json, updated_at = excluded.updated_at, expires_at = excluded.expires_at"
                ).bind(roomKey, ownerId, deviceId, deviceLabel, payloadStr, now, expiresAt);
                if (shouldCleanupExpired) {
                  if (tvSyncPresenceLastCleanupMap.has(ownerId)) {
                    tvSyncPresenceLastCleanupMap.delete(ownerId);
                  } else if (tvSyncPresenceLastCleanupMap.size >= 256) {
                    let evicted = 0;
                    for (const oldOwner of tvSyncPresenceLastCleanupMap.keys()) {
                      tvSyncPresenceLastCleanupMap.delete(oldOwner);
                      evicted++;
                      if (evicted >= 32) break;
                    }
                  }
                  tvSyncPresenceLastCleanupMap.set(ownerId, now);
                  await tvDb.batch([
                    tvDb.prepare("DELETE FROM tma_tv_sync_rooms WHERE telegram_id = ? AND expires_at <= ?").bind(ownerId, now),
                    upsertStmt
                  ]);
                } else {
                  await upsertStmt.run();
                }
              } catch (_d1PresRegErr) {
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: 3,
                  error: "TV-Sync Registrierung vorübergehend überlastet (D1) – bitte kurz warten."
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
              }
            } else {
              setCappedTvSyncMemoryEntry(tvSyncMemoryRooms, roomKey, { room_key: roomKey, telegram_id: ownerId, kind: "presence", device_id: deviceId, device_label: deviceLabel, payload_json: payloadStr, seq: 0, updated_at: now, expires_at: expiresAt }, now, 256);
            }
            tvSyncPresenceListCache.delete(ownerId);
            return new Response(JSON.stringify({ ok: true, deviceId, deviceLabel, expiresAt }), { status: 200, headers: corsHeaders });
          }

          if (action === "unregister") {
            const deviceId = sanitizeTvSyncDeviceId(body.deviceId);
            if (deviceId) {
              if (tvDb) {
                await tvDb.prepare("DELETE FROM tma_tv_sync_rooms WHERE telegram_id = ? AND device_id = ?").bind(ownerId, deviceId).run().catch(() => {});
              } else {
                tvSyncMemoryRooms.delete(`presence:${ownerId}:${deviceId}`);
                tvSyncMemoryRooms.delete(`signal:${ownerId}:${deviceId}`);
                tvSyncMemoryRooms.delete(`state:${ownerId}:${deviceId}`);
              }
            }
            tvSyncPresenceListCache.delete(ownerId);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }

          // action === "list" (10s Isolate-RAM-Cache spart D1-Reads bei mehrfachem Öffnen des Sofa-Remote-Menüs)
          const cachedPresenceEntry = tvSyncPresenceListCache.get(ownerId);
          if (cachedPresenceEntry && (now - cachedPresenceEntry.ts) < 10000) {
            return new Response(cachedPresenceEntry.payloadStr, { status: 200, headers: corsHeaders });
          }
          let rows = [];
          if (tvDb) {
            try {
              const q = await tvDb.prepare(
                "SELECT device_id, device_label, payload_json, updated_at, expires_at FROM tma_tv_sync_rooms WHERE telegram_id = ? AND kind = 'presence' AND expires_at > ? ORDER BY updated_at DESC LIMIT 10"
              ).bind(ownerId, now).all();
              rows = Array.isArray(q?.results) ? q.results : [];
            } catch (_d1PresListErr) {
              return new Response(JSON.stringify({
                ok: false,
                retryAfterSec: 3,
                error: "TV-Sync Geräteliste vorübergehend überlastet (D1) – bitte kurz warten."
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
          } else {
            for (const item of tvSyncMemoryRooms.values()) {
              if (item.telegram_id === ownerId && item.kind === "presence" && item.expires_at > now) rows.push(item);
            }
            rows.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
          }
          const devices = rows.map((r) => {
            let meta = {};
            try { meta = JSON.parse(r.payload_json || "{}"); } catch (_e) {}
            return {
              deviceId: r.device_id,
              deviceLabel: r.device_label || "TV",
              platform: meta.platform || "tv",
              updatedAt: Number(r.updated_at || 0)
            };
          });
          const listPayloadStr = JSON.stringify({ ok: true, devices });
          if (tvSyncPresenceListCache.size >= 256) {
            const oldestOwner = tvSyncPresenceListCache.keys().next().value;
            if (oldestOwner !== undefined) tvSyncPresenceListCache.delete(oldestOwner);
          }
          tvSyncPresenceListCache.set(ownerId, { ts: now, payloadStr: listPayloadStr });
          return new Response(listPayloadStr, { status: 200, headers: corsHeaders });
        }

        if (path === "/api/tma/tv-sync/signal" && request.method === "POST") {
          const action = String(body.action || "").trim();
          const targetTvId = sanitizeTvSyncDeviceId(body.targetTvId || body.deviceId);
          if (!targetTvId) {
            return new Response(JSON.stringify({ ok: false, error: "targetTvId fehlt" }), { status: 400, headers: corsHeaders });
          }
          const roomKey = `signal:${ownerId}:${targetTvId}`;
          const expiresAt = now + 90000;

          const loadSignalRow = async () => {
            if (tvDb) {
              try {
                const r = await tvDb.prepare("SELECT payload_json, seq, updated_at, expires_at FROM tma_tv_sync_rooms WHERE room_key = ? AND telegram_id = ?").bind(roomKey, ownerId).first();
                if (!r || Number(r.expires_at || 0) <= now) return null;
                try { return { data: JSON.parse(r.payload_json || "{}"), seq: Number(r.seq || 0), updatedAt: Number(r.updated_at || 0) }; } catch (_e) { return null; }
              } catch (_d1SigLoadErr) {
                return { _d1Error: true };
              }
            }
            const m = tvSyncMemoryRooms.get(roomKey);
            if (!m || m.expires_at <= now) return null;
            try { return { data: JSON.parse(m.payload_json || "{}"), seq: Number(m.seq || 0), updatedAt: Number(m.updated_at || 0) }; } catch (_e) { return null; }
          };

          const saveSignalRow = async (dataObj, nextSeq) => {
            const payloadStr = JSON.stringify(dataObj);
            if (payloadStr.length > 16384) {
              throw new Error("SIGNAL_TOO_LARGE");
            }
            if (tvDb) {
              await tvDb.prepare(
                "INSERT INTO tma_tv_sync_rooms (room_key, telegram_id, kind, device_id, device_label, payload_json, seq, updated_at, expires_at) VALUES (?, ?, 'signal', ?, '', ?, ?, ?, ?) ON CONFLICT(room_key) DO UPDATE SET payload_json = excluded.payload_json, seq = excluded.seq, updated_at = excluded.updated_at, expires_at = excluded.expires_at"
              ).bind(roomKey, ownerId, targetTvId, payloadStr, nextSeq, now, expiresAt).run();
            } else {
              setCappedTvSyncMemoryEntry(tvSyncMemoryRooms, roomKey, { room_key: roomKey, telegram_id: ownerId, kind: "signal", device_id: targetTvId, device_label: "", payload_json: payloadStr, seq: nextSeq, updated_at: now, expires_at: expiresAt }, now, 256);
            }
          };

          if (action === "clear") {
            if (tvDb) await tvDb.prepare("DELETE FROM tma_tv_sync_rooms WHERE room_key = ? AND telegram_id = ?").bind(roomKey, ownerId).run().catch(() => {});
            else tvSyncMemoryRooms.delete(roomKey);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }

          if (action === "offer") {
            const controllerId = sanitizeTvSyncDeviceId(body.controllerId) || "phone";
            const offer = body.offer && typeof body.offer === "object" ? { type: String(body.offer.type || "offer"), sdp: String(body.offer.sdp || "").slice(0, 8192) } : null;
            if (!offer || !offer.sdp) {
              return new Response(JSON.stringify({ ok: false, error: "SDP-Offer fehlt" }), { status: 400, headers: corsHeaders });
            }
            const nextObj = {
              controllerId,
              controllerLabel: String(body.controllerLabel || "Smartphone").slice(0, 36),
              offer,
              answer: null,
              offerIce: Array.isArray(body.ice) ? body.ice.slice(0, 20) : [],
              answerIce: [],
              createdAt: now
            };
            try {
              await saveSignalRow(nextObj, 1);
            } catch (sigErr) {
              if (sigErr && sigErr.message === "SIGNAL_TOO_LARGE") {
                return new Response(JSON.stringify({ ok: false, error: "Signaling-Nutzlast zu groß" }), { status: 413, headers: corsHeaders });
              }
              return new Response(JSON.stringify({
                ok: false,
                retryAfterSec: 3,
                error: "TV-Sync Signaling vorübergehend überlastet (D1) – bitte kurz warten."
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            return new Response(JSON.stringify({ ok: true, offerCreatedAt: now }), { status: 200, headers: corsHeaders });
          }

          if (action === "answer") {
            const cur = await loadSignalRow();
            if (cur && cur._d1Error) {
              return new Response(JSON.stringify({ ok: false, retryAfterSec: 3, error: "TV-Sync Signaling vorübergehend überlastet (D1) – bitte kurz warten." }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            if (!cur) return new Response(JSON.stringify({ ok: false, error: "Kein aktives Offer gefunden" }), { status: 404, headers: corsHeaders });
            const reqOfferCreatedAt = Number(body.offerCreatedAt || 0);
            if (reqOfferCreatedAt > 0 && Number(cur.data?.createdAt || 0) !== reqOfferCreatedAt) {
              return new Response(JSON.stringify({ ok: false, staleOffer: true, error: "Offer wurde inzwischen durch eine neuere Anfrage ersetzt" }), { status: 409, headers: corsHeaders });
            }
            const answer = body.answer && typeof body.answer === "object" ? { type: String(body.answer.type || "answer"), sdp: String(body.answer.sdp || "").slice(0, 8192) } : null;
            if (!answer || !answer.sdp) return new Response(JSON.stringify({ ok: false, error: "SDP-Answer fehlt" }), { status: 400, headers: corsHeaders });
            cur.data.answer = answer;
            if (Array.isArray(body.ice)) {
              cur.data.answerIce = [...(cur.data.answerIce || []), ...body.ice].slice(0, 24);
            }
            try {
              await saveSignalRow(cur.data, cur.seq + 1);
            } catch (sigErr) {
              if (sigErr && sigErr.message === "SIGNAL_TOO_LARGE") {
                return new Response(JSON.stringify({ ok: false, error: "Signaling-Nutzlast zu groß" }), { status: 413, headers: corsHeaders });
              }
              return new Response(JSON.stringify({
                ok: false,
                retryAfterSec: 3,
                error: "TV-Sync Signaling vorübergehend überlastet (D1) – bitte kurz warten."
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }

          if (action === "ice") {
            const cur = await loadSignalRow();
            if (cur && cur._d1Error) {
              return new Response(JSON.stringify({ ok: false, retryAfterSec: 3, error: "TV-Sync Signaling vorübergehend überlastet (D1) – bitte kurz warten." }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
            }
            if (!cur) return new Response(JSON.stringify({ ok: true, ignored: true }), { status: 200, headers: corsHeaders });
            const side = body.side === "answer" ? "answerIce" : "offerIce";
            const incoming = Array.isArray(body.ice) ? body.ice.slice(0, 12) : (body.candidate ? [body.candidate] : []);
            cur.data[side] = [...(cur.data[side] || []), ...incoming].slice(0, 24);
            try {
              await saveSignalRow(cur.data, cur.seq + 1);
            } catch (_e) {}
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }

          // action === "poll"
          const cur = await loadSignalRow();
          if (cur && cur._d1Error) {
            return new Response(JSON.stringify({ ok: false, retryAfterSec: 3, error: "TV-Sync Signaling vorübergehend überlastet (D1) – bitte kurz warten." }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
          }
          return new Response(JSON.stringify({
            ok: true,
            signal: cur ? cur.data : null,
            seq: cur ? cur.seq : 0
          }), { status: 200, headers: corsHeaders });
        }

        if (path === "/api/tma/tv-sync/state" && request.method === "POST") {
          const action = String(body.action || "").trim();
          const targetTvId = sanitizeTvSyncDeviceId(body.targetTvId || body.deviceId);
          if (!targetTvId) {
            return new Response(JSON.stringify({ ok: false, error: "targetTvId fehlt" }), { status: 400, headers: corsHeaders });
          }
          const roomKey = `state:${ownerId}:${targetTvId}`;

          if (action === "push") {
            const eventObj = body.event && typeof body.event === "object" ? body.event : null;
            if (!eventObj || !eventObj.type) {
              return new Response(JSON.stringify({ ok: false, error: "Event fehlt" }), { status: 400, headers: corsHeaders });
            }
            const payloadStr = JSON.stringify(eventObj);
            if (payloadStr.length > 8192) {
              return new Response(JSON.stringify({ ok: false, error: "Event-Nutzlast zu groß" }), { status: 413, headers: corsHeaders });
            }
            const expiresAt = now + 120000;
            let seq = now;
            if (tvDb) {
              try {
                const upRow = await tvDb.prepare(
                  "INSERT INTO tma_tv_sync_rooms (room_key, telegram_id, kind, device_id, device_label, payload_json, seq, updated_at, expires_at) VALUES (?, ?, 'state', ?, '', ?, ?, ?, ?) ON CONFLICT(room_key) DO UPDATE SET payload_json = excluded.payload_json, seq = CASE WHEN tma_tv_sync_rooms.seq >= excluded.seq THEN tma_tv_sync_rooms.seq + 1 ELSE excluded.seq END, updated_at = excluded.updated_at, expires_at = excluded.expires_at RETURNING seq"
                ).bind(roomKey, ownerId, targetTvId, payloadStr, now, now, expiresAt).first();
                seq = Number(upRow?.seq || now);
              } catch (_d1PushErr) {
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: 3,
                  error: "TV-Sync Status vorübergehend überlastet (D1) – bitte kurz warten."
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
              }
            } else {
              const prev = tvSyncMemoryRooms.get(roomKey);
              seq = Math.max(now, Number(prev?.seq || 0) + 1);
              setCappedTvSyncMemoryEntry(tvSyncMemoryRooms, roomKey, { room_key: roomKey, telegram_id: ownerId, kind: "state", device_id: targetTvId, device_label: "", payload_json: payloadStr, seq, updated_at: now, expires_at: expiresAt }, now, 256);
            }
            return new Response(JSON.stringify({ ok: true, seq }), { status: 200, headers: corsHeaders });
          }

          // action === "poll" (optional includeSignal=true & refreshPresence in 1 einzigem D1-Batch!)
          const sinceSeq = Number(body.sinceSeq || 0);
          const includeSignal = Boolean(body.includeSignal);
          const refreshPresenceObj = (body.refreshPresence && typeof body.refreshPresence === "object") ? body.refreshPresence : null;
          let stateRow = null;
          let signalRow = null;
          const buildPresenceUpsertStmt = () => {
            if (!refreshPresenceObj) return null;
            const deviceLabel = String(refreshPresenceObj.deviceLabel || "TV").trim().slice(0, 40) || "TV";
            const platform = String(refreshPresenceObj.platform || "tv").trim().slice(0, 24);
            const presRoomKey = `presence:${ownerId}:${targetTvId}`;
            const presExpiresAt = now + 240000;
            const presPayloadStr = JSON.stringify({ platform, allowRemote: true });
            tvSyncPresenceListCache.delete(ownerId);
            if (!tvDb) {
              setCappedTvSyncMemoryEntry(tvSyncMemoryRooms, presRoomKey, {
                room_key: presRoomKey,
                telegram_id: ownerId,
                kind: "presence",
                device_id: targetTvId,
                device_label: deviceLabel,
                payload_json: presPayloadStr,
                seq: 0,
                updated_at: now,
                expires_at: presExpiresAt
              }, now, 256);
              return null;
            }
            return tvDb.prepare(
              "INSERT INTO tma_tv_sync_rooms (room_key, telegram_id, kind, device_id, device_label, payload_json, seq, updated_at, expires_at) VALUES (?, ?, 'presence', ?, ?, ?, 0, ?, ?) ON CONFLICT(room_key) DO UPDATE SET device_label = excluded.device_label, payload_json = excluded.payload_json, updated_at = excluded.updated_at, expires_at = excluded.expires_at"
            ).bind(presRoomKey, ownerId, targetTvId, deviceLabel, presPayloadStr, now, presExpiresAt);
          };
          const presStmt = buildPresenceUpsertStmt();

          try {
            if (includeSignal) {
              const sigKey = `signal:${ownerId}:${targetTvId}`;
              if (tvDb) {
                const selectStmt = tvDb.prepare(
                  "SELECT kind, payload_json, seq, updated_at, expires_at FROM tma_tv_sync_rooms WHERE room_key IN (?, ?) AND telegram_id = ?"
                ).bind(roomKey, sigKey, ownerId);
                let rows = [];
                if (presStmt) {
                  const batchRes = await tvDb.batch([presStmt, selectStmt]);
                  rows = Array.isArray(batchRes?.[1]?.results) ? batchRes[1].results : [];
                } else {
                  const q = await selectStmt.all();
                  rows = Array.isArray(q?.results) ? q.results : [];
                }
                for (const r of rows) {
                  if (r.kind === "state") stateRow = r;
                  else if (r.kind === "signal") signalRow = r;
                }
              } else {
                stateRow = tvSyncMemoryRooms.get(roomKey) || null;
                signalRow = tvSyncMemoryRooms.get(sigKey) || null;
              }
            } else {
              if (tvDb) {
                const selectStmt = tvDb.prepare(
                  "SELECT payload_json, seq, updated_at, expires_at FROM tma_tv_sync_rooms WHERE room_key = ? AND telegram_id = ?"
                ).bind(roomKey, ownerId);
                if (presStmt) {
                  const batchRes = await tvDb.batch([presStmt, selectStmt]);
                  stateRow = (Array.isArray(batchRes?.[1]?.results) && batchRes[1].results[0]) || null;
                } else {
                  stateRow = await selectStmt.first();
                }
              } else {
                stateRow = tvSyncMemoryRooms.get(roomKey) || null;
              }
            }
          } catch (_d1PollErr) {
            return new Response(JSON.stringify({
              ok: false,
              retryAfterSec: 3,
              error: "TV-Sync Abruf vorübergehend überlastet (D1) – bitte kurz warten."
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "3" } });
          }

          let signalData = null;
          if (signalRow && Number(signalRow.expires_at || 0) > now) {
            try { signalData = JSON.parse(signalRow.payload_json || "null"); } catch (_e) {}
          }

          const hasFreshState = Boolean(stateRow && Number(stateRow.expires_at || 0) > now && Number(stateRow.seq || 0) > sinceSeq);
          let evData = null;
          if (hasFreshState) {
            try { evData = JSON.parse(stateRow.payload_json || "null"); } catch (_e) {}
          }

          return new Response(JSON.stringify({
            ok: true,
            hasUpdate: Boolean(evData),
            seq: Number(stateRow?.seq || sinceSeq),
            event: evData,
            updatedAt: Number(stateRow?.updated_at || 0),
            ...(includeSignal ? { signal: signalData, signalSeq: Number(signalRow?.seq || 0) } : {})
          }), { status: 200, headers: corsHeaders });
        }

        return new Response(JSON.stringify({ ok: false, error: "Unbekannte TV-Sync-Route" }), { status: 404, headers: corsHeaders });
      }

      // 5. Admin-Panel Endpunkte (User-Liste, VIP-Status Toggle, Smart Playlist Manager, Film/Serien CRUD & 100k+ Backup-Importer)
      if (path.startsWith("/api/tma/admin/")) {
        const configuredAdminSet = typeof getConfiguredAdminIdSet === "function" ? getConfiguredAdminIdSet(env) : new Set();
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Sitzung abgelaufen oder nicht angemeldet. Bitte neu einloggen.",
            diagnostics: {
              telegramId: null,
              authMethod: auth.authMethod || "guest",
              authFailureReason: auth.authFailureReason || "no_credentials",
              hasAdminEnvConfigured: configuredAdminSet.size > 0
            }
          }), { status: 401, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({
            ok: false,
            code: "ADMIN_REQUIRED",
            error: "Zugriff verweigert: Deine Telegram-ID ist nicht als Admin autorisiert.",
            diagnostics: {
              telegramId: String(auth.user?.telegramId || auth.chatId || ""),
              authMethod: auth.authMethod || "unknown",
              authFailureReason: "not_in_admin_ids",
              hasAdminEnvConfigured: configuredAdminSet.size > 0
            }
          }), { status: 403, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/validate-channel" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const rawChannelInput = String(body.channelInput || body.channelId || "").trim();
          const parsed = parseAndNormalizeTelegramChannelInput(rawChannelInput);
          const channelId = parsed.channelId || "";
          const sampleMsgId = Number(body.sampleMessageId || parsed.sampleMessageId || 0) || null;
          if (!channelId || !channelId.startsWith("-100")) {
            return new Response(JSON.stringify({
              ok: false,
              readable: false,
              channelId: "",
              diagnosticSummary: "Ungültige Kanal-ID. Bitte eine echte -100... ID oder einen t.me/c/... Link eingeben."
            }), { status: 200, headers: corsHeaders });
          }
          let chatTitle = "Quell-Kanal";
          let readable = true;
          let copyTestPassed = false;
          let diagnosticSummary = `✅ Kanal ${channelId} ist verifiziert und lesbar.`;
          const effBotToken = getBotToken(env);
          const isSimulatedToken = !effBotToken || effBotToken.startsWith("123456:");
          if (effBotToken && !isSimulatedToken) {
            try {
              const chatRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/getChat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ chat_id: channelId }),
                _criticalSubrequest: true
              }, 5000).then(r => r.json()).catch(() => null);
              if (chatRes && chatRes.ok && chatRes.result) {
                chatTitle = chatRes.result.title || chatRes.result.username || channelId;
                readable = true;
                if (sampleMsgId && auth.chatId && /^\d+$/.test(String(auth.chatId))) {
                  const copyRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/copyMessage`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      chat_id: auth.chatId,
                      from_chat_id: channelId,
                      message_id: sampleMsgId,
                      disable_notification: true
                    }),
                    _criticalSubrequest: true
                  }, 5000).then(r => r.json()).catch(() => null);
                  if (copyRes && copyRes.ok && copyRes.result?.message_id) {
                    copyTestPassed = true;
                    scheduleBackgroundWork(() => fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/deleteMessage`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ chat_id: auth.chatId, message_id: copyRes.result.message_id })
                    }, 4000).then((r) => cancelResponseBody(r)).catch(() => {}));
                  }
                }
                diagnosticSummary = `✅ Kanal "${chatTitle}" (${channelId}) verifiziert${copyTestPassed ? ` • Test-Kopie Msg #${sampleMsgId} erfolgreich` : ""}.`;
              } else if (chatRes && !chatRes.ok) {
                readable = false;
                diagnosticSummary = `❌ Telegram API Fehler für ${channelId}: ${chatRes.description || "Bot ist kein Admin im Kanal"}`;
              } else {
                readable = false;
                diagnosticSummary = `❌ Telegram API aktuell nicht erreichbar (Timeout/Netzwerkfehler) bei der Prüfung von ${channelId}. Bitte erneut versuchen.`;
              }
            } catch (e) {
              readable = false;
              diagnosticSummary = `❌ Netzwerkfehler bei der Kanal-Prüfung für ${channelId}. Bitte erneut versuchen.`;
            }
          } else {
            chatTitle = `Simulator Quell-Kanal (${channelId})`;
            readable = true;
            copyTestPassed = Boolean(sampleMsgId);
            diagnosticSummary = `✅ Kanal "${chatTitle}" im Simulator verifiziert${sampleMsgId ? ` • Dry-Run Msg #${sampleMsgId} bereit` : ""}.`;
          }
          if (readable) {
            const verifiedPayload = {
              channelId,
              chatTitle,
              updatedAt: new Date().toISOString()
            };
            memoryFallback.set("tma_verified_source_channel_v1", verifiedPayload);
            const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
            if (hasD1 && typeof saveEntityToD1 === "function") {
              await saveEntityToD1(env, "tma_verified_source_channel_v1", "config", verifiedPayload);
            } else {
              await kvStageWrite(env, "tma_verified_source_channel_v1", verifiedPayload, { bindingName: "MOVIE_SAVED" });
            }
          }
          return new Response(JSON.stringify({
            ok: readable,
            readable,
            channelId,
            chatTitle,
            sampleMessageId: sampleMsgId,
            copyTestPassed,
            diagnosticSummary
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/d1-diagnostics" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const action = String(body.action || "scan");
          const fallbackChannelId = String(body.fallbackChannelId || body.channelId || "").trim();
          if (action === "reset_all_media") {
            const resetRes = await resetAllMediaAndPlaylistsInD1AndKv(env);
            await flushUserSession(env, auth.chatId, { force: true });
            return new Response(JSON.stringify(resetRes), { status: 200, headers: corsHeaders });
          }
          if (action === "dedupe_files" || action === "delete_broken_files") {
            const dedupeRes = await dedupeAllD1StreamFiles(env, fallbackChannelId);
            await flushUserSession(env, auth.chatId);
            return new Response(JSON.stringify(dedupeRes), { status: 200, headers: corsHeaders });
          }
          const dedupeScan = await dedupeAllD1StreamFiles(env, fallbackChannelId);
          return new Response(JSON.stringify(dedupeScan), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/import-checkpoint") {
          if (request.method === "GET") {
            let checkpoint = await getImportCheckpointFromD1(env);
            if (!checkpoint) {
              checkpoint = memoryFallback.get("tma_backup_import_checkpoint_v1") || null;
              if (!checkpoint) {
                const rawCp = await kvCachedGetRaw(env, "tma_backup_import_checkpoint_v1", "MOVIE_SAVED");
                if (rawCp) {
                  try {
                    checkpoint = JSON.parse(rawCp);
                  } catch (e) {}
                }
              }
              if (checkpoint) {
                checkpoint = await saveImportCheckpointToD1(env, checkpoint);
              }
            }
            return new Response(JSON.stringify({ ok: true, checkpoint }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            if (body.action === "clear" || body.clear === true) {
              memoryFallback.delete("tma_backup_import_checkpoint_v1");
              memoryFallback.delete("tma_backup_import_checkpoint_kv_cnt");
              await clearImportCheckpointInD1(env);
              return new Response(JSON.stringify({ ok: true, cleared: true }), { status: 200, headers: corsHeaders });
            }
            if (body.checkpoint) {
              const savedCp = await saveImportCheckpointToD1(env, body.checkpoint);
              memoryFallback.set("tma_backup_import_checkpoint_v1", savedCp);
            }
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }
        }
        if (path === "/api/tma/admin/history-config") {
          if (request.method === "GET") {
            const [channels, archiveDefaults, fastProbe] = await Promise.all([
              getHistoryIndexChannelsFromD1(env),
              getHistoryArchiveDefaultsFromD1(env),
              getHistorySystemCronFastProbeFromD1(env, Date.now())
            ]);
            return new Response(JSON.stringify({
              ok: true,
              probeChannels: channels.filter(c => c.role === "probe_index"),
              archiveForum: channels.find(c => c.role === "archive_forum") || null,
              archiveDefaults,
              fastProbe
            }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            const api = tgApi(env);

            // Kanonische Auflösung (falls Admin einen t.me-Link oder @username einfügt -> numerische -100-ID)
            const resolveCanonicalId = async (rawVal) => {
              const str = String(rawVal || "").trim();
              if (!str) return { ok: true, id: "" };
              const parsed = parseTelegramMessageLink(str);
              if (!parsed.ok) return { ok: false, error: parsed.error };
              if (/^-\d{5,20}$/.test(parsed.chatId)) {
                return { ok: true, id: parsed.chatId };
              }
              const chatInfo = await api.getChat(parsed.chatId, { bypassCache: true });
              if (!chatInfo.ok || !chatInfo.canonicalChatId) {
                return { ok: false, error: `Chat '${str}' konnte nicht aufgelöst werden: ${chatInfo.error || "unbekannt"}` };
              }
              return { ok: true, id: chatInfo.canonicalChatId, title: chatInfo.title || "" };
            };

            const rawProbes = Array.isArray(body.probeChannels) ? body.probeChannels.slice(0, 3) : [];
            const resolvedProbes = [];
            for (const p of rawProbes) {
              const rawId = String(p?.channelId || "").trim();
              if (!rawId) continue;
              const r = await resolveCanonicalId(rawId);
              if (!r.ok) {
                return new Response(JSON.stringify({ ok: false, error: r.error }), { status: 400, headers: corsHeaders });
              }
              resolvedProbes.push({
                channelId: r.id,
                label: String(p?.label || r.title || "").trim(),
                enabled: p?.enabled !== false
              });
            }

            let resolvedArchive = null;
            if (body.archiveForum && String(body.archiveForum.channelId || "").trim()) {
              const rArch = await resolveCanonicalId(body.archiveForum.channelId);
              if (!rArch.ok) {
                return new Response(JSON.stringify({ ok: false, error: rArch.error }), { status: 400, headers: corsHeaders });
              }
              resolvedArchive = {
                channelId: rArch.id,
                label: String(body.archiveForum.label || rArch.title || "").trim(),
                enabled: body.archiveForum.enabled !== false
              };
            }

            const saveRes = await saveHistoryIndexChannelsInD1(env, {
              probeChannels: resolvedProbes,
              archiveForum: resolvedArchive,
              archiveDefaults: body.archiveDefaults || null
            });
            if (!saveRes.ok) {
              return new Response(JSON.stringify(saveRes), { status: 400, headers: corsHeaders });
            }
            return new Response(JSON.stringify(saveRes), { status: 200, headers: corsHeaders });
          }
        }
        if (path === "/api/tma/admin/history-validate" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const channels = await getHistoryIndexChannelsFromD1(env);
          const probeChannels = channels.filter(c => c.role === "probe_index");
          const archiveForum = channels.find(c => c.role === "archive_forum") || null;

          const validatePool = body.validatePool !== false;
          const probeResults = [];
          let archiveResult = null;
          let firstVerifiedIndexId = "";

          if (validatePool) {
            for (const ch of probeChannels) {
              const res = await validateHistoryChannelAccess(env, ch.channelId, "probe_index");
              probeResults.push({ ...res, enabled: ch.enabled, label: ch.label });
              if (res.ok) {
                if (ch.enabled && !firstVerifiedIndexId) firstVerifiedIndexId = ch.channelId;
                await updateHistoryIndexChannelVerificationInD1(env, ch.channelId, {
                  verifiedAt: Date.now(),
                  caps: { ok: true, title: res.title, chatType: res.chatType, checks: res.checks },
                  label: res.title
                });
              } else {
                await updateHistoryIndexChannelVerificationInD1(env, ch.channelId, {
                  verifiedAt: Date.now(),
                  caps: { ok: false, error: res.error || "", warnings: res.warnings || [], checks: res.checks || [] }
                });
              }
            }
            if (archiveForum) {
              const res = await validateHistoryChannelAccess(env, archiveForum.channelId, "archive_forum");
              archiveResult = { ...res, enabled: archiveForum.enabled, label: archiveForum.label };
              await updateHistoryIndexChannelVerificationInD1(env, archiveForum.channelId, {
                verifiedAt: Date.now(),
                caps: { ok: res.ok, title: res.title, isForum: res.isForum, checks: res.checks, warnings: res.warnings },
                label: res.title
              });
            }
          } else {
            const firstEnabled = probeChannels.find(c => c.enabled);
            if (firstEnabled) firstVerifiedIndexId = firstEnabled.channelId;
          }

          let sourceResult = null;
          const sourceInput = String(body.sourceInput || "").trim();
          if (sourceInput) {
            const rawTestMsgId = Number(body.testMessageId || 0);
            const safeTestMsgId = Number.isInteger(rawTestMsgId) && rawTestMsgId >= 1 && rawTestMsgId <= 2000000000 ? rawTestMsgId : 0;
            const probeTargetId = body.runTestProbe ? firstVerifiedIndexId : "";
            sourceResult = await validateHistoryChannelAccess(env, sourceInput, "source", {
              testMessageId: safeTestMsgId,
              probeIndexChannelId: probeTargetId
            });
          }

          const enabledProbeResults = probeResults.filter(p => p.enabled);
          const allEnabledProbesOk = probeResults.length > 0
            ? (enabledProbeResults.length > 0 && enabledProbeResults.every(p => p.ok))
            : probeChannels.some(c => c.enabled);

          return new Response(JSON.stringify({
            ok: true,
            readyToCrawl: Boolean(allEnabledProbesOk && (!sourceResult || sourceResult.ok)),
            probeResults,
            archiveResult,
            sourceResult
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/history-jobs") {
          if (request.method === "GET") {
            const [jobs, channels, inboxStats, archiveDefaults] = await Promise.all([
              listHistoryCrawlJobsFromD1(env, 40),
              getHistoryIndexChannelsFromD1(env),
              getChannelIngestInboxStatsFromD1(env),
              getHistoryArchiveDefaultsFromD1(env)
            ]);
            const inboxByChat = {};
            for (const c of (inboxStats?.chats || [])) {
              inboxByChat[String(c.chatId)] = {
                pending: c.pending,
                staging: c.staging || 0,
                done: c.done,
                review: c.review
              };
            }
            return new Response(JSON.stringify({
              ok: true,
              jobs,
              probeChannels: channels.filter(c => c.role === "probe_index"),
              archiveForum: channels.find(c => c.role === "archive_forum") || null,
              archiveDefaults,
              inboxByChat
            }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            const rawSource = String(body.sourceInput || body.sourceChatId || "").trim();
            if (!rawSource) {
              return new Response(JSON.stringify({ ok: false, error: "Bitte eine Quellgruppe, einen Kanal oder einen Telegram-Link angeben." }), { status: 400, headers: corsHeaders });
            }
            const parsed = parseTelegramMessageLink(rawSource);
            if (!parsed.ok) {
              return new Response(JSON.stringify({ ok: false, error: parsed.error }), { status: 400, headers: corsHeaders });
            }

            // Kanonische -100...-Auflösung & Speicherschutz-Check
            const api = tgApi(env);
            let canonicalChatId = parsed.chatId;
            let sourceTitle = String(body.sourceTitle || "").trim();
            const chatInfo = await api.getChat(parsed.chatId, { bypassCache: false });
            if (chatInfo.ok && chatInfo.canonicalChatId) {
              canonicalChatId = chatInfo.canonicalChatId;
              if (!sourceTitle) sourceTitle = chatInfo.title || canonicalChatId;
              if (chatInfo.hasProtectedContent) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: "Weiterleitungssperre in der Quellgruppe aktiv (has_protected_content). Telegram blockiert forwardMessage für diese Quelle."
                }), { status: 400, headers: corsHeaders });
              }
            } else if (!/^-\d{5,20}$/.test(canonicalChatId)) {
              return new Response(JSON.stringify({
                ok: false,
                error: `Quellgruppe '${rawSource}' konnte nicht aufgelöst werden: ${chatInfo.error || "Chat nicht gefunden"}`
              }), { status: 400, headers: corsHeaders });
            }

            // Webhook-Loop-Schutz: Index-Kanäle oder Themen-Archiv dürfen niemals als Quelle gescannt werden!
            if (await isHistorySystemBlockedChat(env, canonicalChatId)) {
              return new Response(JSON.stringify({
                ok: false,
                error: "Diese Chat-ID ist als Index-Kanal oder Themen-Archiv konfiguriert und darf nicht als Scan-Quelle dienen."
              }), { status: 400, headers: corsHeaders });
            }

            const enabledProbes = await getHistoryIndexChannelsFromD1(env, { role: "probe_index", onlyEnabled: true });
            if (enabledProbes.length === 0) {
              return new Response(JSON.stringify({
                ok: false,
                error: "Bitte zuerst mindestens 1 privaten Index-Kanal mit Auto-Löschung konfigurieren."
              }), { status: 400, headers: corsHeaders });
            }

            const startMsgId = Number(body.startMsgId || 1);
            const endMsgId = Number(body.endMsgId || parsed.messageId || 0);
            if (!Number.isInteger(startMsgId) || !Number.isInteger(endMsgId) || startMsgId < 1 || endMsgId < startMsgId || endMsgId > 2000000000) {
              return new Response(JSON.stringify({
                ok: false,
                error: "Bitte einen gültigen ID-Bereich angeben (Von >= 1, Bis >= Von)."
              }), { status: 400, headers: corsHeaders });
            }

            const archiveDefaults = await getHistoryArchiveDefaultsFromD1(env);
            const archiveForum = (await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true }))[0] || null;
            const enableArchiveMirror = Boolean(body.enableArchiveMirror) && Boolean(archiveForum);

            const createRes = await createHistoryCrawlJobInD1(env, {
              sourceChatId: canonicalChatId,
              sourceTitle: sourceTitle || canonicalChatId,
              startMsgId,
              endMsgId,
              direction: body.direction === "desc" ? "desc" : "asc",
              enableReactions: Boolean(body.enableReactions),
              enableArchiveMirror,
              archiveTopicMode: body.archiveTopicMode || archiveDefaults.topicMode,
              archiveTiming: body.archiveTiming || archiveDefaults.timing,
              archivePinSeriesCard: body.archivePinSeriesCard !== undefined ? Boolean(body.archivePinSeriesCard) : archiveDefaults.pinSeriesCard,
              archiveMaxSeriesTopics: body.archiveMaxSeriesTopics || archiveDefaults.maxSeriesTopics,
              cronEnabled: body.cronEnabled !== false,
              createdByAdminId: String(auth?.chatId || "").trim()
            });
            if (!createRes.ok) {
              return new Response(JSON.stringify(createRes), { status: 400, headers: corsHeaders });
            }
            return new Response(JSON.stringify({ ok: true, job: createRes.job }), { status: 200, headers: corsHeaders });
          }
        }
        if (path === "/api/tma/admin/history-jobs/action" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const action = String(body.action || "").trim().toLowerCase();
          if (action === "flush_deletes") {
            const flushRes = await flushPendingHistoryProbeDeletes(env, { subrequestCeiling: 38 });
            return new Response(JSON.stringify({ ok: true, ...flushRes }), { status: 200, headers: corsHeaders });
          }
          const jobId = Number(body.jobId || 0);
          const job = await getHistoryCrawlJobByIdFromD1(env, jobId);
          if (!job) {
            return new Response(JSON.stringify({ ok: false, error: "Verlaufs-Job nicht gefunden." }), { status: 404, headers: corsHeaders });
          }
          const now = Date.now();
          if (action === "pause") {
            await updateHistoryCrawlJobStateInD1(env, job.id, { status: "paused", workerLeaseUntil: 0, now });
          } else if (action === "resume") {
            const existingJobs = await listHistoryCrawlJobsFromD1(env, 10);
            const anotherActive = existingJobs.some(j => j.id !== job.id && (j.status === "running" || j.status === "flood_wait"));
            await updateHistoryCrawlJobStateInD1(env, job.id, {
              status: anotherActive ? "queued" : "running",
              floodUntil: 0,
              lastError: "",
              notifyFlags: stripHistoryErrorNotifyFlags(job.notifyFlags),
              now
            });
          } else if (action === "cancel") {
            await promoteHistoryStagingRowsToPendingInD1(env, job.id, { promoteAll: true, direction: job.direction, now });
            await updateHistoryCrawlJobStateInD1(env, job.id, { status: "paused", workerLeaseUntil: 0, lastError: "Manuell abgebrochen", now });
          } else if (action === "toggle_cron") {
            await updateHistoryCrawlJobStateInD1(env, job.id, { cronEnabled: !job.cronEnabled, now });
          } else if (action === "delete") {
            await deleteHistoryCrawlJobInD1(env, job.id);
            return new Response(JSON.stringify({ ok: true, deleted: true, jobId: job.id }), { status: 200, headers: corsHeaders });
          } else {
            return new Response(JSON.stringify({ ok: false, error: `Unbekannte Aktion: ${action}` }), { status: 400, headers: corsHeaders });
          }
          const updated = await getHistoryCrawlJobByIdFromD1(env, job.id);
          return new Response(JSON.stringify({ ok: true, job: updated }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/history-crawl/step" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const jobId = Number(body.jobId || 0);
          const rawMaxHits = Number(body.maxHitsPerStep);
          const maxHits = Math.max(1, Math.min(16, Number.isFinite(rawMaxHits) && rawMaxHits > 0 ? Math.trunc(rawMaxHits) : 15));
          const rawMaxProbes = Number(body.maxProbesPerStep);
          const maxProbes = Math.max(maxHits, Math.min(22, Number.isFinite(rawMaxProbes) && rawMaxProbes > 0 ? Math.trunc(rawMaxProbes) : 20));
          const stepRes = await runHistoryCrawlStep(env, {
            source: "browser_turbo",
            jobId: jobId > 0 ? jobId : 0,
            maxHitsPerStep: maxHits,
            maxProbesPerStep: maxProbes,
            subrequestCeiling: 28,
            leaseMs: 45000
          });
          let pendingInboxCount = 0;
          if (stepRes?.job?.sourceChatId) {
            pendingInboxCount = await countPendingChannelIngestInD1(env, stepRes.job.sourceChatId);
          }
          return new Response(JSON.stringify({
            ...stepRes,
            pendingInboxCount
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/history-archive" && request.method === "GET") {
          const [archiveChannels, archiveDefaults] = await Promise.all([
            getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: false }),
            getHistoryArchiveDefaultsFromD1(env)
          ]);
          const archiveForum = archiveChannels[0] || null;
          const forumId = archiveForum?.channelId || "";
          const [stats, topics, recentItems] = await Promise.all([
            getArchiveMirrorStatsFromD1(env, forumId),
            listArchiveTopicsFromD1(env, forumId, 80),
            listRecentArchivedItemsFromD1(env, forumId, 25)
          ]);
          return new Response(JSON.stringify({
            ok: true,
            archiveForum,
            archiveDefaults,
            stats,
            topics,
            recentItems
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/history-archive/action" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const action = String(body.action || "").trim().toLowerCase();
          const archiveChannels = await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: false });
          const archiveForum = archiveChannels[0] || null;
          const forumId = archiveForum?.channelId || "";

          if (action === "step") {
            const rawMaxPosts = Number(body.maxPosts);
            const maxPosts = Math.max(1, Math.min(6, Number.isFinite(rawMaxPosts) && rawMaxPosts > 0 ? Math.trunc(rawMaxPosts) : 4));
            const rawMaxNewTopics = Number(body.maxNewTopics);
            const maxNewTopics = Math.max(1, Math.min(3, Number.isFinite(rawMaxNewTopics) && rawMaxNewTopics > 0 ? Math.trunc(rawMaxNewTopics) : 2));
            const stepRes = await processArchiveMirrorQueueBatch(env, {
              maxPosts,
              maxNewTopics,
              subrequestCeiling: 38
            });
            const stats = await getArchiveMirrorStatsFromD1(env, forumId);
            return new Response(JSON.stringify({
              ...stepRes,
              stats
            }), { status: 200, headers: corsHeaders });
          }
          if (action === "retry_failed") {
            const retried = await retryFailedArchiveMirrorItemsInD1(env, forumId);
            const stats = await getArchiveMirrorStatsFromD1(env, forumId);
            return new Response(JSON.stringify({ ok: true, retried, stats }), { status: 200, headers: corsHeaders });
          }
          if (action === "release_held") {
            const jobId = Number(body.jobId || 0);
            const released = await releaseHeldArchiveMirrorItemsForJobInD1(env, jobId, Date.now(), { releaseAll: jobId <= 0 });
            const stats = await getArchiveMirrorStatsFromD1(env, forumId);
            return new Response(JSON.stringify({ ok: true, released, stats }), { status: 200, headers: corsHeaders });
          }
          if (action === "sync_directory") {
            const dirRes = await syncArchiveDirectoryTopic(env, { force: true, subrequestCeiling: 40 });
            const stats = await getArchiveMirrorStatsFromD1(env, forumId);
            return new Response(JSON.stringify({ ...dirRes, stats }), { status: dirRes?.ok ? 200 : 400, headers: corsHeaders });
          }
          if (action === "run_hygiene") {
            const hygRes = typeof runD1HygienePassInD1 === "function"
              ? await runD1HygienePassInD1(env, { inboxRetentionDays: 30, archiveCompactDays: 30, force: true })
              : { ok: false, error: "D1-Hygiene nicht verfügbar." };
            const stats = await getArchiveMirrorStatsFromD1(env, forumId);
            return new Response(JSON.stringify({ ...hygRes, stats }), { status: hygRes?.ok ? 200 : 500, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: false, error: `Unbekannte Archiv-Aktion: ${action}` }), { status: 400, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/overview" && request.method === "GET") {
          const mediaType = url.searchParams.get("mediaType") === "s" ? "s" : "m";
          const playlistChatId = String(url.searchParams.get("playlistChatId") || auth.chatId);
          const requestedFolderId = String(url.searchParams.get("folderId") || "").trim();
          const activeTab = String(url.searchParams.get("tab") || "").trim();
          const isFullRefresh = url.searchParams.get("refresh") === "1";

          // Tab-basiertes Lazy-Loading: Nur laden, was der aktive Tab tatsächlich benötigt (spart massiv D1-Reads & CPU-ms auf Free Plan!)
          const needUsers = isFullRefresh || !activeTab || activeTab === "users";
          const needMedia = isFullRefresh || activeTab === "crud";
          const needPlaylists = isFullRefresh || activeTab === "playlists" || activeTab === "backup";
          const needPlaylistItems = isFullRefresh || activeTab === "playlists";
          const needReports = isFullRefresh || activeTab === "reports";
          const needQueueStats = isFullRefresh || !activeTab || activeTab === "backup" || activeTab === "users";
          const needBotSetup = isFullRefresh || !activeTab || activeTab === "bot" || activeTab === "backup";
          const shouldComputeSeriesGapsNow = isFullRefresh || activeTab === "gaps";

          if (needPlaylists && playlistChatId === "bot_vip") {
            await ensureBotVipDefaultPlaylist(env).catch(() => null);
          }
          if (isFullRefresh) {
            await cleanupEmptySeriesInD1AndMemory(env).catch(() => null);
          }
          const cachedSeriesGapsRaw = memoryFallback.get("d1_series_gaps_cache");
          const cachedSeriesGaps = (cachedSeriesGapsRaw && cachedSeriesGapsRaw.data)
            ? cachedSeriesGapsRaw.data
            : {
                totalSeriesChecked: 0,
                seriesWithGapsCount: 0,
                seriesWithInternalGapsCount: 0,
                totalMissingInternal: 0,
                totalMissingTrailing: 0,
                totalPrereleaseOnly: 0,
                items: [],
                totalSeriesWithGaps: 0,
                series: [],
                lazyDeferred: !shouldComputeSeriesGapsNow
              };
          const [users, media, queueStats, targetFolders, rawTargetItems, reports, seriesGaps, botSetupRaw] = await Promise.all([
            needUsers ? listAllUsersFromD1(env).catch(() => []) : Promise.resolve([]),
            needMedia ? listAllMediaFromD1(env, mediaType).catch(() => []) : Promise.resolve([]),
            needQueueStats
              ? getImportQueueStatsFromD1(env).catch(() => ({ pendingCount: 0, processedCount: 0, moviesSaved: 0, seriesSaved: 0, failedCount: 0 }))
              : Promise.resolve({ pendingCount: 0, processedCount: 0, moviesSaved: 0, seriesSaved: 0, failedCount: 0 }),
            needPlaylists ? getFolders(env, playlistChatId).catch(() => []) : Promise.resolve([]),
            needPlaylistItems ? getSavedList(env, playlistChatId).catch(() => []) : Promise.resolve([]),
            needReports ? listMediaReportsFromD1(env, "all").catch(() => []) : Promise.resolve([]),
            shouldComputeSeriesGapsNow
              ? computeSeriesGapsOverview(env, isFullRefresh).catch(() => cachedSeriesGaps)
              : Promise.resolve(cachedSeriesGaps),
            needBotSetup
              ? Promise.all([
                  getVideoCoverMode(env).catch(() => "backdrop"),
                  tgApi(env).getBotUsername(env).catch(() => ""),
                  getWorkerSpeedProfile(env).catch(() => WORKER_SPEED_PROFILES.free_turbo),
                  typeof getWebhookSecurityConfig === "function"
                    ? getWebhookSecurityConfig(env).catch(() => ({ secretToken: "", maxConnections: 8 }))
                    : Promise.resolve({ secretToken: "", maxConnections: 8 })
                ])
              : Promise.resolve(null)
          ]);
          const targetItems = needPlaylistItems
            ? await enrichSavedListWithD1EpisodesAndPosters(env, playlistChatId, rawTargetItems).catch(() => rawTargetItems || [])
            : [];
          const playlists = (targetFolders || []).map(f => ({
            ...f,
            enabled: f.enabled !== false,
            playlistMode: f.playlistMode || (playlistChatId === "bot_vip" ? "vip_stream" : "both"),
            itemCount: needPlaylistItems
              ? (targetItems || []).filter(i => String(i.folderId) === String(f.id)).length
              : Number(f.itemCount || 0)
          }));
          const activeFolderId = requestedFolderId && playlists.some(p => String(p.id) === requestedFolderId)
            ? requestedFolderId
            : (playlists[0]?.id ? String(playlists[0].id) : "");
          const activePlaylistItems = (needPlaylistItems && activeFolderId)
            ? (targetItems || []).filter(i => String(i.folderId) === activeFolderId)
            : [];
          const openReportsCount = (reports || []).filter(r => r && r.status === "open").length;
          let botSetupObj = null;
          if (needBotSetup && Array.isArray(botSetupRaw)) {
            const [videoCoverMode, botUsername, speedProfileConfig, webhookSecurity] = botSetupRaw;
            const cleanWorkerOrigin = resolveCleanWorkerOrigin(env, url.origin);
            const effectiveWebAppUrl = String(env.WEBAPP_URL || cleanWorkerOrigin).replace(/\/$/, "");
            const officialWebhookUrl = `${cleanWorkerOrigin}/webhook`;
            const activeSecret = String(webhookSecurity?.secretToken || "");
            const activeMaxConn = Number(webhookSecurity?.maxConnections || 8);
            const manualWebhookLinks = buildManualWebhookLinks(cleanWorkerOrigin, officialWebhookUrl, activeSecret, activeMaxConn, true);
            botSetupObj = {
              videoCoverMode,
              speedProfile: speedProfileConfig?.id || "free_turbo",
              speedProfileConfig,
              webAppUrl: effectiveWebAppUrl,
              webhookUrl: officialWebhookUrl,
              manualSetWebhookWorkerUrl: manualWebhookLinks.manualSetWebhookWorkerUrl,
              manualTelegramApiTemplateUrl: manualWebhookLinks.manualTelegramApiTemplateUrl,
              activeWebhookSecret: activeSecret,
              hasWebhookPassword: Boolean(activeSecret),
              webhookPasswordLength: activeSecret.length,
              webhookPasswordPreview: activeSecret ? `${activeSecret.slice(0, 3)}•••${activeSecret.slice(-2)}` : "",
              webhookMaxConnections: activeMaxConn,
              hasBotToken: Boolean(getBotToken(env)),
              botUsername: botUsername || "DeinBot"
            };
          }
          return new Response(JSON.stringify({
            ok: true,
            activeTab: activeTab || "users",
            loadedSections: {
              users: needUsers,
              media: needMedia,
              playlists: needPlaylists,
              playlistItems: needPlaylistItems,
              reports: needReports,
              queueStats: needQueueStats,
              botSetup: needBotSetup,
              seriesGaps: shouldComputeSeriesGapsNow
            },
            users,
            media,
            queueStats,
            playlists,
            playlistChatId,
            activeFolderId,
            activePlaylistItems,
            reports: reports || [],
            openReportsCount,
            seriesGaps,
            _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null,
            botSetup: botSetupObj
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/bot-setup") {
          const cleanWorkerOrigin = resolveCleanWorkerOrigin(env, url.origin);
          const effectiveWebAppUrl = String(env.WEBAPP_URL || cleanWorkerOrigin).replace(/\/$/, "");
          const officialWebhookUrl = `${cleanWorkerOrigin}/webhook`;
          if (request.method === "GET") {
            const [videoCoverMode, botUsername, speedProfileConfig, webhookSecurity] = await Promise.all([
              getVideoCoverMode(env).catch(() => "backdrop"),
              tgApi(env).getBotUsername(env).catch(() => ""),
              getWorkerSpeedProfile(env).catch(() => WORKER_SPEED_PROFILES.free_turbo),
              typeof getWebhookSecurityConfig === "function" ? getWebhookSecurityConfig(env).catch(() => ({ secretToken: "", maxConnections: 8 })) : Promise.resolve({ secretToken: "", maxConnections: 8 })
            ]);
            const activeSecret = String(webhookSecurity?.secretToken || "");
            const activeMaxConn = Number(webhookSecurity?.maxConnections || 8);
            const manualWebhookLinks = buildManualWebhookLinks(cleanWorkerOrigin, officialWebhookUrl, activeSecret, activeMaxConn, true);
            const cleanBotName = String(botUsername || "DeinBot").replace(/^@/, "");
            const cachedBotFullInfo = memoryFallback.get("bot_full_info_cache")?.data || null;
            return new Response(JSON.stringify({
              ok: true,
              videoCoverMode,
              speedProfile: speedProfileConfig?.id || "free_turbo",
              speedProfileConfig,
              webAppUrl: effectiveWebAppUrl,
              webhookUrl: officialWebhookUrl,
              manualSetWebhookWorkerUrl: manualWebhookLinks.manualSetWebhookWorkerUrl,
              manualTelegramApiTemplateUrl: manualWebhookLinks.manualTelegramApiTemplateUrl,
              activeWebhookSecret: activeSecret,
              hasWebhookPassword: Boolean(activeSecret),
              webhookPasswordLength: activeSecret.length,
              webhookPasswordPreview: activeSecret ? `${activeSecret.slice(0, 3)}•••${activeSecret.slice(-2)}` : "",
              webhookMaxConnections: activeMaxConn,
              hasBotToken: Boolean(getBotToken(env)),
              botUsername: cleanBotName || "DeinBot",
              botInviteUrl: cleanBotName && cleanBotName !== "DeinBot" ? `https://t.me/botinvite/${cleanBotName}` : "",
              botFullInfo: cachedBotFullInfo,
              _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
            }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            const action = String(body.action || "set_cover_mode");
            if (action === "set_cover_mode") {
              const savedMode = await setVideoCoverMode(env, body.videoCoverMode || "backdrop");
              await flushUserSession(env, auth.chatId).catch(() => {});
              return new Response(JSON.stringify({
                ok: true,
                videoCoverMode: savedMode,
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "set_speed_profile") {
              const savedProfile = await setWorkerSpeedProfile(env, body.speedProfile || "free_turbo");
              await flushUserSession(env, auth.chatId).catch(() => {});
              return new Response(JSON.stringify({
                ok: true,
                speedProfile: savedProfile.id,
                speedProfileConfig: savedProfile,
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "save_webhook_and_register") {
              const existingCfg = typeof getWebhookSecurityConfig === "function"
                ? await getWebhookSecurityConfig(env).catch(() => ({ secretToken: "", maxConnections: 8 }))
                : { secretToken: "", maxConnections: 8 };
              const clearPassword = Boolean(body.clearPassword);
              const rawPassword = String(body.webhookPassword ?? "").trim();
              const sanitizedInputSecret = typeof sanitizeWebhookSecretToken === "function"
                ? sanitizeWebhookSecretToken(rawPassword)
                : rawPassword.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128);
              // Bestehendes Passwort behalten, wenn das Eingabefeld leer gelassen wurde (außer explizites clearPassword: true)
              const effectiveSecret = clearPassword
                ? ""
                : (sanitizedInputSecret || String(existingCfg?.secretToken || ""));
              const maxConnections = Math.min(40, Math.max(1, Number(body.maxConnections) || Number(existingCfg?.maxConnections) || 8));
              const dropPending = Boolean(body.dropPendingUpdates);
              const customWebhookUrl = String(body.webhookUrl || officialWebhookUrl).trim() || officialWebhookUrl;
              if (!/^https:\/\/[^\s]+$/i.test(customWebhookUrl)) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: "Ungültige Webhook-URL: Muss mit https:// beginnen.",
                  message: "Ungültige Webhook-URL: Telegram akzeptiert nur HTTPS-URLs (z. B. https://dein-worker.workers.dev/webhook)."
                }), { status: 400, headers: corsHeaders });
              }
              const prevSecretForGrace = String(existingCfg?.secretToken || "").trim();
              const savedCfg = typeof saveWebhookSecurityConfig === "function"
                ? await saveWebhookSecurityConfig(env, {
                    secretToken: effectiveSecret,
                    previousSecretToken: prevSecretForGrace && prevSecretForGrace !== effectiveSecret ? prevSecretForGrace : "",
                    previousSecretExpiresAt: prevSecretForGrace && prevSecretForGrace !== effectiveSecret ? (Date.now() + 300000) : 0,
                    explicitlyDisabled: Boolean(clearPassword),
                    maxConnections,
                    dropPendingDefault: dropPending
                  })
                : { secretToken: effectiveSecret, maxConnections };
              const manualLinks = buildManualWebhookLinks(cleanWorkerOrigin, customWebhookUrl, savedCfg.secretToken, savedCfg.maxConnections, dropPending);
              const effBotToken = getBotToken(env);
              if (!effBotToken) {
                return new Response(JSON.stringify({
                  ok: true,
                  simulated: true,
                  webhookUrl: customWebhookUrl,
                  manualSetWebhookWorkerUrl: manualLinks.manualSetWebhookWorkerUrl,
                  manualTelegramApiTemplateUrl: manualLinks.manualTelegramApiTemplateUrl,
                  activeWebhookSecret: savedCfg.secretToken,
                  hasWebhookPassword: Boolean(savedCfg.secretToken),
                  webhookPasswordPreview: savedCfg.secretToken ? `${savedCfg.secretToken.slice(0, 3)}•••${savedCfg.secretToken.slice(-2)}` : "",
                  maxConnections: savedCfg.maxConnections,
                  message: "Webhook-Konfiguration gespeichert (Hinweis: TELEGRAM_BOT_TOKEN / BOT_TOKEN ist in dieser Umgebung nicht gesetzt – bitte im echten Cloudflare Worker oder über den manuellen Telegram-API-Link unten registrieren).",
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 200, headers: corsHeaders });
              }
              const whPayload = {
                url: customWebhookUrl,
                max_connections: savedCfg.maxConnections,
                drop_pending_updates: dropPending,
                allowed_updates: ["message", "channel_post", "callback_query", "inline_query"]
              };
              if (savedCfg.secretToken) {
                whPayload.secret_token = savedCfg.secretToken;
              }
              let whJson = {};
              let whErrorMsg = "";
              try {
                const whRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/setWebhook`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(whPayload)
                }, 6000);
                whJson = await whRes.json().catch(() => ({}));
              } catch (whErr) {
                whErrorMsg = String(whErr?.message || "Netzwerkfehler bei Telegram setWebhook.");
              }
              let effectiveActiveCfg = savedCfg;
              let effectiveManualLinks = manualLinks;
              let liveWebhookInfo = null;
              let setWebhookSucceeded = Boolean(whJson?.ok);
              try {
                const infoRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/getWebhookInfo`, {}, 4500);
                const infoJson = await infoRes.json().catch(() => ({}));
                if (infoJson?.ok && infoJson?.result) liveWebhookInfo = infoJson.result;
              } catch (_infoErr) {}
              // Timeout-Schutz: Wenn setWebhook ins Timeout lief, Telegram die Ziel-URL aber bereits aktiv meldet,
              // NICHT blind zurückrollen (sonst entsteht ein 401-Secret-Mismatch!).
              const telegramAlreadyOnTarget = Boolean(
                !setWebhookSucceeded &&
                whErrorMsg &&
                liveWebhookInfo &&
                String(liveWebhookInfo.url || "").replace(/\/$/, "") === customWebhookUrl.replace(/\/$/, "")
              );
              if (telegramAlreadyOnTarget) {
                setWebhookSucceeded = true;
              } else if (!setWebhookSucceeded && typeof saveWebhookSecurityConfig === "function") {
                // Rollback auf das vorherige Webhook-Secret (mit Grace-Window für das neue Secret falls doch noch kurz aktiv)
                effectiveActiveCfg = await saveWebhookSecurityConfig(env, {
                  secretToken: String(existingCfg?.secretToken || ""),
                  previousSecretToken: effectiveSecret && effectiveSecret !== String(existingCfg?.secretToken || "") ? effectiveSecret : "",
                  previousSecretExpiresAt: effectiveSecret ? (Date.now() + 120000) : 0,
                  explicitlyDisabled: !String(existingCfg?.secretToken || ""),
                  maxConnections: Number(existingCfg?.maxConnections || 8),
                  dropPendingDefault: Boolean(existingCfg?.dropPendingDefault)
                }).catch(() => existingCfg);
                effectiveManualLinks = buildManualWebhookLinks(cleanWorkerOrigin, customWebhookUrl, effectiveActiveCfg.secretToken, effectiveActiveCfg.maxConnections, dropPending);
              }
              return new Response(JSON.stringify({
                ok: setWebhookSucceeded,
                webhookUrl: customWebhookUrl,
                manualSetWebhookWorkerUrl: effectiveManualLinks.manualSetWebhookWorkerUrl,
                manualTelegramApiTemplateUrl: effectiveManualLinks.manualTelegramApiTemplateUrl,
                activeWebhookSecret: effectiveActiveCfg.secretToken,
                hasWebhookPassword: Boolean(effectiveActiveCfg.secretToken),
                webhookPasswordPreview: effectiveActiveCfg.secretToken ? `${effectiveActiveCfg.secretToken.slice(0, 3)}•••${effectiveActiveCfg.secretToken.slice(-2)}` : "",
                maxConnections: effectiveActiveCfg.maxConnections,
                webhookInfo: liveWebhookInfo,
                telegramResponse: whJson,
                message: setWebhookSucceeded
                  ? (telegramAlreadyOnTarget
                    ? `Webhook-Antwort war verzögert, aber getWebhookInfo bestätigt aktive Verbindung (${effectiveActiveCfg.secretToken ? "Passwort aktiv" : "ohne Passwort"}, max_connections=${effectiveActiveCfg.maxConnections}).`
                    : `Webhook inkl. Passwort-Schutz (${effectiveActiveCfg.secretToken ? "aktiv" : "ohne Passwort"}, max_connections=${effectiveActiveCfg.maxConnections}) erfolgreich bei Telegram registriert & verifiziert!`)
                  : `${whJson?.description || whErrorMsg || "Telegram setWebhook fehlgeschlagen."} (Vorheriges Webhook-Secret wurde zur Sicherheit beibehalten.)`,
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "get_webhook_info") {
              const webhookSecurity = typeof getWebhookSecurityConfig === "function"
                ? await getWebhookSecurityConfig(env, { forceRefresh: true })
                : { secretToken: "", maxConnections: 8, source: "none" };
              const buildWebhookDiag = (infoObj) => {
                const liveUrl = String(infoObj?.url || "").trim();
                const normLive = liveUrl.replace(/\/$/, "");
                const normExpected = officialWebhookUrl.replace(/\/$/, "");
                const normRoot = cleanWorkerOrigin.replace(/\/$/, "");
                const isUrlEmpty = !normLive;
                const isCustomWebhookHijack = /\/api\/telegram\/custom-webhook/i.test(normLive);
                const urlMatchesExpected = !isUrlEmpty && (normLive === normExpected || normLive === normRoot);
                const lastErrMsg = String(infoObj?.last_error_message || "").trim();
                const pendingCount = Number(infoObj?.pending_update_count || 0);
                const hasAuthError = /401|403|unauthorized|forbidden/i.test(lastErrMsg);
                const hasServerError = /500|502|503|504|timeout|timed out|connection|ssl|certificate/i.test(lastErrMsg);
                const warnings = [];
                if (isUrlEmpty) {
                  warnings.push("Webhook-URL bei Telegram ist LEER! Ursache ist meist ein externes Skript/Bot, das getUpdates oder deleteWebhook mit demselben Token aufruft. Bitte hier neu registrieren und externe Polling-Skripte stoppen.");
                } else if (isCustomWebhookHijack) {
                  warnings.push("Webhook zeigt auf /api/telegram/custom-webhook (wird für den Haupt-Bot mit 403 blockiert)! Bitte hier sofort auf /webhook neu registrieren.");
                } else if (!urlMatchesExpected) {
                  warnings.push(`Abweichende Webhook-URL bei Telegram (${liveUrl}) statt erwartet (${officialWebhookUrl}).`);
                }
                if (hasAuthError) {
                  warnings.push("Telegram meldet 401/403 Auth-Fehler (Secret-Token-Mismatch). Bitte einmal 'Speichern & bei Telegram registrieren' klicken.");
                }
                if (hasServerError) {
                  warnings.push("Telegram meldet 5xx/Timeout-Fehler vom Worker (mögliches Free-Plan CPU-Limit oder D1-Spitze). Bei vielen wartenden Updates 'Hängende Updates verwerfen' klicken.");
                }
                const envSecretConflict = Boolean(webhookSecurity?.envSecretConflict);
                if (envSecretConflict) {
                  warnings.push("Cloudflare-Secret TELEGRAM_WEBHOOK_SECRET weicht vom gespeicherten D1/KV-Passwort ab (oder Passwort wurde in der UI entfernt). Bitte einmal 'Speichern & bei Telegram registrieren' klicken oder das alte Cloudflare-Secret aktualisieren/löschen.");
                }
                if (pendingCount > 0) {
                  warnings.push(`${pendingCount} wartende Updates im Telegram-Retry-Stau.`);
                }
                return {
                  healthy: Boolean(!isUrlEmpty && urlMatchesExpected && !lastErrMsg && pendingCount === 0 && !envSecretConflict),
                  expectedUrl: officialWebhookUrl,
                  liveUrl,
                  isUrlEmpty,
                  urlMatchesExpected,
                  isCustomWebhookHijack,
                  hasAuthError,
                  hasServerError,
                  envSecretConflict,
                  configSource: webhookSecurity?.source || "none",
                  hasEnvSecret: Boolean(webhookSecurity?.hasEnvSecret),
                  warnings
                };
              };
              const webhookDiag = typeof getWebhookDiagSnapshot === "function"
                ? await getWebhookDiagSnapshot(env)
                : null;
              const effBotToken = getBotToken(env);
              if (!effBotToken) {
                const simInfo = {
                  url: officialWebhookUrl,
                  has_custom_certificate: false,
                  pending_update_count: 0,
                  max_connections: webhookSecurity.maxConnections || 8,
                  ip_address: "104.21.48.1 (Cloudflare Edge Simulator)",
                  allowed_updates: ["message", "channel_post", "callback_query", "inline_query"]
                };
                return new Response(JSON.stringify({
                  ok: true,
                  simulated: true,
                  webhookInfo: simInfo,
                  diagnostics: buildWebhookDiag(simInfo),
                  webhookDiag,
                  hasWebhookPassword: Boolean(webhookSecurity.secretToken),
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 200, headers: corsHeaders });
              }
              let infoJson = {};
              let infoHttpStatus = 200;
              try {
                const infoRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/getWebhookInfo`, {}, 5000);
                infoHttpStatus = Number(infoRes.status || 200);
                infoJson = await infoRes.json().catch(() => ({}));
              } catch (infoErr) {
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: 4,
                  webhookDiag,
                  hasWebhookPassword: Boolean(webhookSecurity.secretToken),
                  error: `Telegram getWebhookInfo Timeout/Netzwerkfehler: ${infoErr?.message || "Bitte kurz warten"}`,
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
              }
              if (infoHttpStatus === 429 || infoHttpStatus >= 500 || Number(infoJson?.error_code || 0) === 429) {
                const retrySec = Math.max(2, Math.min(30, Number(infoJson?.parameters?.retry_after || 4)));
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: retrySec,
                  webhookDiag,
                  telegramResponse: infoJson,
                  hasWebhookPassword: Boolean(webhookSecurity.secretToken),
                  error: `Telegram API vorübergehend überlastet (HTTP ${infoHttpStatus || infoJson?.error_code || 503}): ${infoJson?.description || "Bitte kurz warten"}`,
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": String(retrySec) } });
              }
              const liveInfo = infoJson?.result || null;
              return new Response(JSON.stringify({
                ok: Boolean(infoJson?.ok),
                webhookInfo: liveInfo,
                diagnostics: liveInfo ? buildWebhookDiag(liveInfo) : null,
                webhookDiag,
                telegramResponse: infoJson,
                hasWebhookPassword: Boolean(webhookSecurity.secretToken),
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "drop_pending_updates") {
              const webhookSecurity = typeof getWebhookSecurityConfig === "function"
                ? await getWebhookSecurityConfig(env)
                : { secretToken: "", maxConnections: 8 };
              const effBotToken = getBotToken(env);
              if (!effBotToken) {
                return new Response(JSON.stringify({
                  ok: true,
                  simulated: true,
                  message: "Hängende Updates im Simulator geleert (drop_pending_updates = true)."
                }), { status: 200, headers: corsHeaders });
              }
              const whPayload = {
                url: officialWebhookUrl,
                max_connections: webhookSecurity.maxConnections || 8,
                drop_pending_updates: true,
                allowed_updates: ["message", "channel_post", "callback_query", "inline_query"]
              };
              if (webhookSecurity.secretToken) {
                whPayload.secret_token = webhookSecurity.secretToken;
              }
              let dropJson = {};
              let dropHttpStatus = 200;
              try {
                const dropRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/setWebhook`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(whPayload)
                }, 6000);
                dropHttpStatus = Number(dropRes.status || 200);
                dropJson = await dropRes.json().catch(() => ({}));
              } catch (dropErr) {
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: 4,
                  error: `Telegram setWebhook (drop_pending_updates) Timeout/Netzwerkfehler: ${dropErr?.message || "Bitte kurz warten"}`,
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
              }
              if (dropHttpStatus === 429 || dropHttpStatus >= 500 || Number(dropJson?.error_code || 0) === 429) {
                const retrySec = Math.max(2, Math.min(30, Number(dropJson?.parameters?.retry_after || 4)));
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: retrySec,
                  telegramResponse: dropJson,
                  error: `Telegram API vorübergehend überlastet (HTTP ${dropHttpStatus || dropJson?.error_code || 503}): ${dropJson?.description || "Bitte kurz warten"}`,
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": String(retrySec) } });
              }
              return new Response(JSON.stringify({
                ok: Boolean(dropJson?.ok),
                telegramResponse: dropJson,
                message: dropJson?.ok
                  ? "Alle angestauten Telegram-Updates (Retry-Stau) wurden erfolgreich verworfen!"
                  : (dropJson?.description || "Konnte hängende Updates nicht verwerfen."),
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "test_webhook_auth") {
              const webhookSecurity = typeof getWebhookSecurityConfig === "function"
                ? await getWebhookSecurityConfig(env)
                : { secretToken: "", maxConnections: 8 };
              const activeSecret = String(webhookSecurity?.secretToken || "");
              return new Response(JSON.stringify({
                ok: true,
                webhookUrl: officialWebhookUrl,
                hasWebhookPassword: Boolean(activeSecret),
                gatekeeperStatus: activeSecret
                  ? "🔒 AKTIV — Unbefugte POST-Requests ohne X-Telegram-Bot-Api-Secret-Token werden in <0.1ms (0 D1-Reads) mit HTTP 401 abgewiesen."
                  : "⚠️ OFFEN — Noch kein Webhook-Passwort gesetzt. Bitte Passwort eintragen oder generieren.",
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "setup_miniapp_menu") {
              const customUrl = String(body.webAppUrl || effectiveWebAppUrl).trim().replace(/\/$/, "");
              const buttonText = String(body.buttonText || "🍿 Mediathek").trim().slice(0, 32) || "🍿 Mediathek";
              if (!getBotToken(env)) {
                return new Response(JSON.stringify({
                  ok: true,
                  simulated: true,
                  webAppUrl: customUrl,
                  buttonText,
                  message: "Menü-Button & Bot-Befehle im Simulator konfiguriert (setChatMenuButton + setMyCommands)."
                }), { status: 200, headers: corsHeaders });
              }
              try {
                const [globalMenuRes, adminMenuRes, commandsRes] = await Promise.all([
                  tgApi(env).setChatMenuButton(null, customUrl, buttonText),
                  auth.chatId && /^\d+$/.test(String(auth.chatId))
                    ? tgApi(env).setChatMenuButton(auth.chatId, customUrl, buttonText)
                    : Promise.resolve({ ok: true }),
                  tgApi(env).setMyCommands()
                ]);
                return new Response(JSON.stringify({
                  ok: Boolean((globalMenuRes && globalMenuRes.ok) || (adminMenuRes && adminMenuRes.ok)),
                  webAppUrl: customUrl,
                  buttonText,
                  globalMenuRes,
                  adminMenuRes,
                  commandsRes
                }), { status: 200, headers: corsHeaders });
              } catch (menuErr) {
                return new Response(JSON.stringify({
                  ok: false,
                  retryAfterSec: 4,
                  error: `Telegram Menü-Setup Timeout/Netzwerkfehler: ${menuErr?.message || "Bitte kurz warten"}`,
                  _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
                }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
              }
            }
            if (action === "get_bot_full_info") {
              const infoRes = await tgApi(env).getBotFullInfo(Boolean(body.forceRefresh !== false));
              if (!infoRes.ok) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: infoRes.error || "BotFullInfo konnte nicht abgerufen werden."
                }), { status: 200, headers: corsHeaders });
              }
              return new Response(JSON.stringify({
                ok: true,
                simulated: Boolean(infoRes.simulated),
                botFullInfo: infoRes.data,
                botInviteUrl: infoRes.data?.inviteLink || "",
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            if (action === "update_bot_settings") {
              const settingsPayload = (body.settings && typeof body.settings === "object") ? body.settings : {};
              const setRes = await tgApi(env).setMySettings(settingsPayload);
              if (!setRes.ok) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: setRes.error || "setMySettings wurde von Telegram abgelehnt.",
                  telegramResponse: setRes.telegramResponse || null
                }), { status: 200, headers: corsHeaders });
              }
              const refreshedInfo = await tgApi(env).getBotFullInfo(true).catch(() => null);
              return new Response(JSON.stringify({
                ok: true,
                simulated: Boolean(setRes.simulated),
                applied: setRes.applied || settingsPayload,
                botFullInfo: refreshedInfo?.data || null,
                botInviteUrl: refreshedInfo?.data?.inviteLink || "",
                message: setRes.simulated
                  ? "Bot-Einstellungen (Bot API 10.5 setMySettings) im Simulator gespeichert."
                  : "Bot-Einstellungen erfolgreich über Telegram Bot API 10.5 (setMySettings) übernommen!",
                _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
              }), { status: 200, headers: corsHeaders });
            }
            return new Response(JSON.stringify({ ok: false, error: "Unbekannte Bot-Setup Aktion." }), { status: 400, headers: corsHeaders });
          }
        }
        if (path === "/api/tma/admin/series-gaps" && request.method === "GET") {
          const forceRefresh = url.searchParams.get("refresh") === "1";
          const seriesGaps = await computeSeriesGapsOverview(env, forceRefresh);
          return new Response(JSON.stringify({ ok: true, seriesGaps }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/playlists" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const targetChatId = String(body.targetChatId || auth.chatId);
          const action = String(body.action || "");
          if (action === "create") {
            const mode = ["vip_stream", "watchlist", "both"].includes(body.playlistMode)
              ? body.playlistMode
              : (targetChatId === "bot_vip" ? "vip_stream" : "both");
            const folder = await createOrGetJsonPlaylistFolder(env, targetChatId, body.name || "Neue Custom Playlist", "Admin-Panel", mode);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, folder }), { status: 200, headers: corsHeaders });
          }
          if (action === "toggle") {
            const res = await togglePlaylistFolderEnabled(env, targetChatId, body.folderId);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "set_mode") {
            const res = await setPlaylistFolderMode(env, targetChatId, body.folderId, body.playlistMode, {
              offset: Number(body.offset || 0),
              limit: Number(body.limit || 25)
            });
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "copy_playlist_batch") {
            const res = await copyPlaylistFolderItemsBatched(
              env,
              String(body.sourceChatId || targetChatId),
              String(body.sourceFolderId || body.folderId || ""),
              String(body.targetChatId || targetChatId),
              String(body.targetFolderName || "Playlist Kopie"),
              String(body.targetMode || "both"),
              Number(body.offset || 0),
              Number(body.limit || 25)
            );
            await flushUserSession(env, String(body.targetChatId || targetChatId));
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "reorder_item") {
            const res = await reorderPlaylistFolderItem(env, targetChatId, body.folderId, body.uid, body.direction);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "sync_d1") {
            await ensureBotVipDefaultPlaylist(env);
            const syncRes = await syncD1CatalogIntoBotVipPlaylist(
              env,
              body.folderId || "pl_bot_vip_default",
              {
                forceIncludeHidden: Boolean(body.forceIncludeHidden),
                offset: Number(body.offset || 0),
                limit: Number(body.limit || 25)
              }
            );
            await flushUserSession(env, "bot_vip");
            return new Response(JSON.stringify({ ok: true, ...syncRes }), { status: 200, headers: corsHeaders });
          }
          if (action === "add_item" || action === "remove_item" || action === "delete_from_d1") {
            const res = await addOrRemovePlaylistFolderItem(env, targetChatId, body.folderId, action, body);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "rename") {
            const res = await renamePlaylistFolder(env, targetChatId, body.folderId, body.name);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (action === "delete") {
            const res = await deletePlaylistFolderAndItems(env, targetChatId, body.folderId);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: false, error: "Unbekannte Playlist-Aktion." }), { status: 400, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/catalog-preseed" && (request.method === "GET" || request.method === "POST")) {
          const forcePreseedRefresh = url.searchParams.get("refresh") === "1";
          const clientIfVersion = String(url.searchParams.get("ifVersion") || request.headers.get("If-None-Match") || "").replace(/^"|"$/g, "").trim();
          const cachedPreseed = memoryFallback.get("d1_catalog_preseed_cache");
          const cachedVerEntry = memoryFallback.get("d1_catalog_preseed_ver_cache");

          // Ultra-leichter D1-Versions-Fingerprint (5x COUNT+MAX, 0 Full-Table-Scans -> ~1ms) für IndexedDB-Cache-Validierung
          let catalogVersion = "";
          if (!forcePreseedRefresh && cachedVerEntry && cachedVerEntry.version && (Date.now() - Number(cachedVerEntry.ts || 0)) < 30000) {
            catalogVersion = String(cachedVerEntry.version);
          } else {
            try {
              await ensureD1Schema(env);
              const rawDbVer = getRawD1Binding(env);
              if (rawDbVer) {
                trackStat("d1Reads");
                if (typeof countD1Subrequest === "function") countD1Subrequest();
                const [mv, sv, mfv, efv, ev] = await rawDbVer.batch([
                  rawDbVer.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(updated_at), 0) AS m FROM movies"),
                  rawDbVer.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(updated_at), 0) AS m FROM series"),
                  rawDbVer.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(updated_at), 0) AS m FROM movie_files"),
                  rawDbVer.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(updated_at), 0) AS m FROM episode_files"),
                  rawDbVer.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(updated_at), 0) AS m FROM entity_cache WHERE entity_type = 'title_res'")
                ]);
                const rM = mv?.results?.[0] || {};
                const rS = sv?.results?.[0] || {};
                const rMf = mfv?.results?.[0] || {};
                const rEf = efv?.results?.[0] || {};
                const rE = ev?.results?.[0] || {};
                catalogVersion = `v2:${rM.c || 0}:${rM.m || 0}:${rS.c || 0}:${rS.m || 0}:${rMf.c || 0}:${rMf.m || 0}:${rEf.c || 0}:${rEf.m || 0}:${rE.c || 0}:${rE.m || 0}`;
                memoryFallback.set("d1_catalog_preseed_ver_cache", { version: catalogVersion, ts: Date.now() });
              } else {
                catalogVersion = "v2:mem:0";
              }
            } catch (verErr) {
              catalogVersion = "";
            }
          }

          if (!forcePreseedRefresh && clientIfVersion && catalogVersion && clientIfVersion === catalogVersion) {
            return new Response(JSON.stringify({
              ok: true,
              notModified: true,
              catalogVersion
            }), { status: 200, headers: corsHeaders });
          }

          if (
            !forcePreseedRefresh &&
            cachedPreseed &&
            cachedPreseed.payload &&
            (Date.now() - Number(cachedPreseed.ts || 0)) < 60000 &&
            (!catalogVersion || cachedPreseed.payload.catalogVersion === catalogVersion)
          ) {
            return new Response(JSON.stringify(cachedPreseed.payload), { status: 200, headers: corsHeaders });
          }

          const items = [];
          const existingFileIds = [];
          const existingFingerprints = [];
          const fileTmdbMap = [];
          const fpTmdbMap = [];
          const entityMappings = [];
          let preseedD1Error = null;
          try {
            await ensureD1Schema(env);
            const rawDb = getRawD1Binding(env);
            if (rawDb) {
              trackStat("d1Reads");
              if (typeof countD1Subrequest === "function") countD1Subrequest();
              // Free-Plan Schutz: Begrenzte LIMIT-Werte verhindern >50.000-Row-Scans und 10ms-CPU-Timeouts
              const [mRows, sRows, mfRows, efRows, entRows] = await rawDb.batch([
                rawDb.prepare("SELECT tmdb_id, title, release_year, poster_path FROM movies ORDER BY updated_at DESC LIMIT 4000"),
                rawDb.prepare("SELECT tmdb_id, title, release_year, poster_path FROM series ORDER BY updated_at DESC LIMIT 4000"),
                rawDb.prepare("SELECT movie_id, telegram_file_id, file_fingerprint FROM movie_files WHERE telegram_file_id IS NOT NULL AND telegram_file_id != '' ORDER BY updated_at DESC LIMIT 6000"),
                rawDb.prepare("SELECT series_id, telegram_file_id, file_fingerprint FROM episode_files WHERE telegram_file_id IS NOT NULL AND telegram_file_id != '' ORDER BY updated_at DESC LIMIT 6000"),
                rawDb.prepare("SELECT cache_key, data_json FROM entity_cache WHERE entity_type = 'title_res' ORDER BY updated_at DESC LIMIT 1000")
              ]);
              for (const r of (mRows?.results || [])) {
                if (r?.tmdb_id && r?.title) {
                  items.push({
                    tmdbId: Number(r.tmdb_id),
                    typeCode: "m",
                    title: String(r.title),
                    year: r.release_year ? String(r.release_year) : null,
                    poster: r.poster_path || ""
                  });
                }
              }
              for (const r of (sRows?.results || [])) {
                if (r?.tmdb_id && r?.title) {
                  items.push({
                    tmdbId: Number(r.tmdb_id),
                    typeCode: "s",
                    title: String(r.title),
                    year: r.release_year ? String(r.release_year) : null,
                    poster: r.poster_path || ""
                  });
                }
              }
              const seenFidSet = new Set();
              const seenFpSet = new Set();
              const registerFileRows = (rows, typeCode, idCol) => {
                for (const r of (rows || [])) {
                  const refId = Number(r?.[idCol] || 0);
                  const refTag = refId > 0 ? `${typeCode}:${refId}` : "";
                  const fid = String(r?.telegram_file_id || "").trim();
                  if (fid && !fid.startsWith("vip_playlist_") && !fid.startsWith("tmdb_card_") && !seenFidSet.has(fid)) {
                    seenFidSet.add(fid);
                    existingFileIds.push(fid);
                    if (refTag) fileTmdbMap.push([fid, refTag]);
                  }
                  const fp = String(r?.file_fingerprint || "").trim();
                  if (fp && fp !== "0_0_0x0" && fp !== "null" && !seenFpSet.has(fp)) {
                    seenFpSet.add(fp);
                    existingFingerprints.push(fp);
                    if (refTag) fpTmdbMap.push([fp, refTag]);
                  }
                }
              };
              registerFileRows(mfRows?.results, "m", "movie_id");
              registerFileRows(efRows?.results, "s", "series_id");
              for (const r of (entRows?.results || [])) {
                if (r?.cache_key && r?.data_json) {
                  try {
                    const parsedEnt = JSON.parse(r.data_json);
                    if (parsedEnt && parsedEnt.tmdbId) {
                      entityMappings.push({
                        cacheKey: String(r.cache_key),
                        tmdbId: Number(parsedEnt.tmdbId),
                        typeCode: parsedEnt.typeCode === "s" ? "s" : "m",
                        title: String(parsedEnt.title || parsedEnt.cleanTitle || ""),
                        poster: parsedEnt.poster || ""
                      });
                    }
                  } catch (e) {}
                }
              }
            }
          } catch (e) {
            preseedD1Error = e || new Error("D1 Pre-Seed Abfrage fehlgeschlagen");
          }
          if (preseedD1Error) {
            return new Response(JSON.stringify({
              ok: false,
              error: String(preseedD1Error?.message || "D1 Pre-Seed vorübergehend nicht verfügbar (503)."),
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          const preseedPayload = {
            ok: true,
            notModified: false,
            catalogVersion: catalogVersion || `v2:fallback:${Date.now()}`,
            count: items.length,
            items,
            existingFileIds,
            existingFingerprints,
            fileTmdbMap,
            fpTmdbMap,
            entityMappings
          };
          memoryFallback.set("d1_catalog_preseed_cache", { payload: preseedPayload, ts: Date.now() });
          return new Response(JSON.stringify(preseedPayload), { status: 200, headers: corsHeaders });
        }
        // Ultra-leichter Bulk-Playlist-Link für bereits im Browser als D1-Duplikat erkannte Dateien im 'both'-Modus (0 TMDb-Calls, 0 Media-Scans!)
        if (path === "/api/tma/admin/playlist-bulk-link" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const rawItems = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
          if (rawItems.length === 0) {
            return new Response(JSON.stringify({ ok: true, linkedCount: 0, playlistFolder: null }), { status: 200, headers: corsHeaders });
          }
          const targetChatId = String(body.targetChatId || auth.chatId).trim();
          const playlistName = String(body.playlistName || "🎵 JSON-Import").trim().slice(0, 48);
          const playlistMode = ["vip_stream", "watchlist", "both"].includes(body.playlistMode)
            ? body.playlistMode
            : (targetChatId === "bot_vip" ? "vip_stream" : "both");
          const sourceLabel = String(body.sourceLabel || playlistName).trim().slice(0, 64);
          let playlistFolder = null;
          if (body.playlistFolderId) {
            const existingFolders = await getFolders(env, targetChatId);
            playlistFolder = existingFolders.find(f => f.id === String(body.playlistFolderId)) || null;
          }
          if (!playlistFolder) {
            playlistFolder = await createOrGetJsonPlaylistFolder(env, targetChatId, playlistName, sourceLabel, playlistMode);
          }
          const resolvedForLink = [];
          for (const it of rawItems) {
            const tmdbId = Number(it?.tmdbId || it?.tmdb_id || 0);
            if (!Number.isInteger(tmdbId) || tmdbId <= 0) continue;
            const tc = it?.typeCode === "s" ? "s" : "m";
            const fid = String(it?.fileId || it?.telegram_file_id || "").trim();
            resolvedForLink.push({
              tmdbId,
              typeCode: tc,
              cleanTitle: String(it?.cleanTitle || it?.title || `Titel #${tmdbId}`).trim(),
              year: it?.year ? String(it.year) : "K. A.",
              poster: String(it?.poster || "").trim(),
              quality: String(it?.quality || "1080p").trim(),
              codec: String(it?.codec || "x264").trim(),
              season: it?.season ? Number(it.season) : 1,
              episode: it?.episode ? Number(it.episode) : 1,
              episodeTitle: String(it?.episodeTitle || "").trim(),
              fileSize: it?.fileSize || null,
              tags: String(it?.tags || "").trim(),
              hasValidVideoFile: Boolean(fid || it?.hasValidVideoFile),
              fileMeta: fid ? { fileId: fid, telegram_file_id: fid } : null
            });
          }
          const linkedCount = playlistFolder && resolvedForLink.length > 0
            ? await batchSaveIngestedItemsToPlaylist(env, targetChatId, playlistFolder.id, resolvedForLink, { playlistMode: playlistFolder.playlistMode || playlistMode })
            : 0;
          const shouldDeferLinkKv = Boolean(body.deferKvWrite && !body.isFinalBatch);
          if (!shouldDeferLinkKv && typeof flushUserSession === "function") {
            await flushUserSession(env, targetChatId).catch(() => {});
          }
          const linkHeaders = shouldDeferLinkKv
            ? { ...corsHeaders, "X-Internal-Defer-Kv-Flush": "1" }
            : corsHeaders;
          return new Response(JSON.stringify({
            ok: true,
            linkedCount,
            playlistFolder,
            _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
          }), { status: 200, headers: linkHeaders });
        }
        if (path === "/api/tma/admin/import-batch" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const shouldDeferKvFlush = Boolean(body.deferKvWrite && !body.isFinalBatch);
          const directSpeedProf = (typeof body.speedProfile === "string" && WORKER_SPEED_PROFILES[body.speedProfile])
            ? WORKER_SPEED_PROFILES[body.speedProfile]
            : null;
          const activeSpeedProf = directSpeedProf || await getWorkerSpeedProfile(env, body.speedProfile || null).catch(() => WORKER_SPEED_PROFILES.free_turbo);
          const isPaidProf = activeSpeedProf?.id === "paid_pro" || activeSpeedProf?.id === "paid_highspeed";
          const incomingArr = Array.isArray(body.entries) ? body.entries : [];
          const preResolvedCount = incomingArr.filter(e => e && (e.tmdb_id || e.tmdbId)).length;
          const isPreResolvedBatch = Boolean(body.isPreResolvedFastBatch || (incomingArr.length > 0 && preResolvedCount >= Math.ceil(incomingArr.length * 0.7)));
          const maxSliceCap = isPaidProf
            ? Math.min(Math.max(8, Number(activeSpeedProf?.batchSize || 24)), 28)
            : isPreResolvedBatch
              ? 8
              : Math.min(Math.max(1, Number(activeSpeedProf?.batchSize || 4)), 5);
          const rawEntries = incomingArr.slice(0, maxSliceCap);
          if (rawEntries.length === 0) {
            return new Response(JSON.stringify({ ok: false, error: "Keine Einträge im Batch." }), { status: 400, headers: corsHeaders });
          }
          const parsedBodyChannel = parseAndNormalizeTelegramChannelInput(String(body.sourceChannelId || body.channelId || ""));
          let verifiedChannelId = parsedBodyChannel.channelId || "";
          if (!verifiedChannelId) {
            let savedCh = memoryFallback.get("tma_verified_source_channel_v1") || null;
            const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
            if (!savedCh && hasD1 && typeof getEntityFromD1 === "function") {
              const fromD1 = await getEntityFromD1(env, "tma_verified_source_channel_v1", 3650 * 86400000, { ramTtlMs: 300000 }).catch(() => null);
              if (fromD1 && typeof fromD1 === "object") {
                savedCh = fromD1;
                memoryFallback.set("tma_verified_source_channel_v1", savedCh);
              }
            }
            if (!savedCh) {
              const rawCh = await kvCachedGetRaw(env, "tma_verified_source_channel_v1", "MOVIE_SAVED");
              if (rawCh) {
                try {
                  savedCh = JSON.parse(rawCh);
                  if (savedCh) {
                    memoryFallback.set("tma_verified_source_channel_v1", savedCh);
                    if (hasD1 && typeof saveEntityToD1 === "function") {
                      saveEntityToD1(env, "tma_verified_source_channel_v1", "config", savedCh).catch(() => {});
                    }
                  }
                } catch (e) {}
              }
            }
            if (savedCh && savedCh.channelId) verifiedChannelId = String(savedCh.channelId);
          }
          const skipFullChannelReParse = Boolean(body.alreadyNormalized && verifiedChannelId);
          const entries = rawEntries.map(item => {
            if (skipFullChannelReParse && item && typeof item === "object" && item.chat_id && item.telegram_file_id && !String(item.telegram_file_id).startsWith("tg_export_0_")) {
              return item;
            }
            const entryCopy = { ...item };
            const itemParsedCh = parseAndNormalizeTelegramChannelInput(String(entryCopy.chat_id || verifiedChannelId || ""));
            const effCh = itemParsedCh.channelId || verifiedChannelId;
            const msgId = Number(entryCopy.msg_id || entryCopy.message_id || extractExportMessageIdFromFileId(entryCopy.telegram_file_id) || 0);
            if (effCh) {
              entryCopy.chat_id = effCh;
              if (msgId > 0 && (!entryCopy.telegram_file_id || String(entryCopy.telegram_file_id).startsWith("tg_export_"))) {
                entryCopy.telegram_file_id = `tg_export_${effCh}_${msgId}`;
              } else if (entryCopy.telegram_file_id) {
                entryCopy.telegram_file_id = normalizeExportFileIdChannel(entryCopy.telegram_file_id, effCh);
              }
            }
            return entryCopy;
          });
          const hasInvalidExportId = entries.some(e => {
            const fid = String(e.telegram_file_id || "");
            return fid.startsWith("tg_export_0_") || (!e.chat_id && fid.startsWith("tg_export_") && !fid.startsWith("tg_export_-100") && !fid.startsWith("tg_export_@"));
          });
          if (hasInvalidExportId && !verifiedChannelId) {
            return new Response(JSON.stringify({
              ok: false,
              error: "Quell-Kanal-ID (-100...) fehlt! Bitte vor dem JSON-Import zuerst den Quell-Kanal verifizieren."
            }), { status: 400, headers: corsHeaders });
          }
          const targetChatId = String(body.targetChatId || auth.chatId);
          const playlistName = String(body.playlistName || "🎵 JSON-Import Playlist").trim().slice(0, 48);
          const sourceLabel = String(body.sourceLabel || playlistName);
          const playlistMode = ["vip_stream", "watchlist", "both"].includes(body.playlistMode)
            ? body.playlistMode
            : (targetChatId === "bot_vip" ? "vip_stream" : "both");
          const fastFolderCacheKey = `fast_import_folder_${targetChatId}_${body.playlistFolderId || playlistName.toLowerCase()}`;
          let playlistFolder = memoryFallback.get(fastFolderCacheKey) || null;
          if (!playlistFolder && body.playlistFolderId) {
            const existingFolders = await getFolders(env, targetChatId);
            playlistFolder = existingFolders.find(f => String(f.id) === String(body.playlistFolderId)) || null;
          }
          if (!playlistFolder) {
            playlistFolder = await createOrGetJsonPlaylistFolder(env, targetChatId, playlistName, sourceLabel, playlistMode);
          }
          if (playlistFolder && playlistFolder.id) {
            memoryFallback.set(fastFolderCacheKey, playlistFolder);
            memoryFallback.set(`fast_import_folder_${targetChatId}_${playlistFolder.id}`, playlistFolder);
          }

          const {
            status,
            partialBatch,
            nextStartIndex,
            pauseReason,
            subrequestCount,
            moviesAdded,
            seriesAdded,
            failedItems,
            playlistSavedCount,
            duplicatesCount,
            mergedQualitiesCount,
            uncertainCount,
            batchItems
          } = await processEntriesBatchWithLimit(
            env,
            entries,
            null,
            {
              chatId: targetChatId,
              folderId: playlistFolder.id,
              playlistName: playlistFolder.name,
              playlistMode: playlistFolder.playlistMode || playlistMode,
              speedProfile: activeSpeedProf.id,
              deferKvWrite: true,
              alreadySorted: Boolean(body.alreadySorted),
              isFinalBatch: body.isFinalBatch === undefined ? true : Boolean(body.isFinalBatch)
            }
          );
          const effectiveProcessedCount = Number(nextStartIndex ?? entries.length);
          if (body.checkpoint && typeof body.checkpoint === "object") {
            const baseCursor = typeof body.batchStartCursor === "number"
              ? Number(body.batchStartCursor)
              : Math.max(0, Number(body.checkpoint.cursor || 0) - entries.length);
            const actualNextCursor = baseCursor + effectiveProcessedCount;
            await saveImportCheckpointToD1(env, {
              ...body.checkpoint,
              cursor: actualNextCursor,
              moviesSaved: Number(body.checkpoint.moviesSaved || 0) + moviesAdded.length,
              seriesSaved: Number(body.checkpoint.seriesSaved || 0) + seriesAdded.length,
              failedCount: Number(body.checkpoint.failedCount || 0) + failedItems.length,
              duplicatesInDb: Number(body.checkpoint.duplicatesInDb || 0) + Number(duplicatesCount || 0),
              mergedQualitiesInDb: Number(body.checkpoint.mergedQualitiesInDb || 0) + Number(mergedQualitiesCount || 0),
              uncertainCount: Number(body.checkpoint.uncertainCount || 0) + Number(uncertainCount || 0),
              playlistFolderId: playlistFolder.id,
              playlistName: playlistFolder.name,
              playlistMode: playlistFolder.playlistMode || playlistMode,
              updatedAt: Date.now()
            });
          }
          if (typeof flushD1BatchBuffer === "function") {
            await flushD1BatchBuffer(env);
          }
          const workerHealth = typeof buildWorkerHealthSnapshot === "function"
            ? buildWorkerHealthSnapshot({ route: path, batchProcessedCount: effectiveProcessedCount })
            : null;
          const tmdbRetryAfterMs = (pauseReason === "TMDB_RATE_LIMIT" && typeof tmdbRateLimitUntilMs === "number" && tmdbRateLimitUntilMs > Date.now())
            ? Math.max(1500, tmdbRateLimitUntilMs - Date.now())
            : 0;
          if (moviesAdded.length > 0 || seriesAdded.length > 0) {
            memoryFallback.delete("d1_catalog_preseed_cache");
            memoryFallback.delete("d1_catalog_preseed_ver_cache");
          }
          const wasCappedByMaxSlice = incomingArr.length > rawEntries.length;
          const effectivePartialBatch = Boolean(partialBatch || wasCappedByMaxSlice);
          const effectiveStatus = effectivePartialBatch ? "PARTIAL_BATCH" : (status || "COMPLETED_BATCH");
          const effectivePauseReason = pauseReason || (wasCappedByMaxSlice ? "BATCH_CAP" : null);
          const batchRespHeaders = shouldDeferKvFlush
            ? { ...corsHeaders, "X-Internal-Defer-Kv-Flush": "1" }
            : corsHeaders;
          return new Response(JSON.stringify({
            ok: true,
            status: effectiveStatus,
            partialBatch: effectivePartialBatch,
            nextStartIndex: effectiveProcessedCount,
            pauseReason: effectivePauseReason,
            retryAfterMs: tmdbRetryAfterMs,
            subrequestCount: Number(subrequestCount || 0),
            moviesAddedCount: moviesAdded.length,
            seriesAddedCount: seriesAdded.length,
            failedCount: failedItems.length,
            duplicatesCount: Number(duplicatesCount || 0),
            mergedQualitiesCount: Number(mergedQualitiesCount || 0),
            uncertainCount: Number(uncertainCount || 0),
            playlistSavedCount,
            playlistFolder,
            sampleTitles: [...moviesAdded.slice(0, 3), ...seriesAdded.slice(0, 3)],
            batchItems: batchItems || [],
            _workerHealth: workerHealth
          }), { status: 200, headers: batchRespHeaders });
        }
        if (path === "/api/tma/admin/import-logs") {
          if (request.method === "GET") {
            const statusFilter = url.searchParams.get("status") || "ALL";
            const search = url.searchParams.get("q") || "";
            const limit = Number(url.searchParams.get("limit") || 500);
            const data = await listImportDiagnosticLogsFromD1(env, { statusFilter, search, limit });
            return new Response(JSON.stringify({ ok: true, ...data }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            const action = String(body.action || "append");
            if (action === "clear") {
              await clearImportDiagnosticLogsInD1(env);
              return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
            }
            if (action === "resolve") {
              await updateImportDiagnosticLogStatusInD1(
                env,
                body.id || body.msgId,
                "OK",
                body.reason || "Manuell korrigiert",
                body.tmdbId || null,
                body.typeCode || null,
                body.season ?? null,
                body.episode ?? null
              );
              return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
            }
            const logsToSave = Array.isArray(body.logs) ? body.logs : [];
            const savedCount = await saveImportDiagnosticLogsToD1(env, logsToSave);
            return new Response(JSON.stringify({ ok: true, savedCount }), { status: 200, headers: corsHeaders });
          }
        }
        if (path === "/api/tma/admin/tmdb-candidates" && request.method === "GET") {
          const q = String(url.searchParams.get("q") || "").trim();
          const typeFilter = String(url.searchParams.get("type") || "auto").trim();
          if (!q) {
            return new Response(JSON.stringify({ ok: true, candidates: [] }), { status: 200, headers: corsHeaders });
          }
          // Direkte numerische TMDb-ID Abfrage unterstützen
          if (/^\d+$/.test(q)) {
            const numId = Number(q);
            const directCandidates = [];
            const checkTypes = typeFilter === "s" ? ["s"] : typeFilter === "m" ? ["m"] : ["m", "s"];
            for (const tc of checkTypes) {
              try {
                const det = tc === "s" ? await fetchSeriesDetails(env, numId) : await fetchMovieDetails(env, numId);
                if (det && det.id) {
                  const yr = String(det.releaseDate || "").split("-")[0] || "k.A.";
                  const pUrl = resolvePosterUrl(det.poster_path, "w185", det.external_poster_url);
                  directCandidates.push({
                    tmdbId: Number(det.id),
                    typeCode: tc,
                    mediaType: tc === "s" ? "tv" : "movie",
                    title: String(det.title || "Unbekannt"),
                    originalTitle: "",
                    year: yr,
                    poster: pUrl,
                    voteAverage: Number(det.vote_average || 0).toFixed(1),
                    confidence: 100
                  });
                }
              } catch (e) {}
            }
            return new Response(JSON.stringify({ ok: true, candidates: directCandidates }), { status: 200, headers: corsHeaders });
          }

          const parsedQuery = parseMediaFilename(q);
          if (!parsedQuery.cleanTitle || parsedQuery.cleanTitle === "Unbekannt") {
            parsedQuery.cleanTitle = q;
          }
          const forceTc = typeFilter === "s" ? "s" : typeFilter === "m" ? "m" : null;
          const candidates = await searchTmdbCandidatesForImport(env, parsedQuery, forceTc);
          return new Response(JSON.stringify({ ok: true, candidates }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/remap-import-item" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          let newTmdbId = Number(body.newTmdbId || 0);
          const newTypeCode = body.newTypeCode === "s" ? "s" : "m";
          const oldTmdbId = body.oldTmdbId ? Number(body.oldTmdbId) : null;
          const oldTypeCode = body.oldTypeCode === "s" ? "s" : "m";
          const targetChatId = String(body.targetChatId || auth.chatId);
          const playlistFolderId = body.playlistFolderId ? String(body.playlistFolderId) : null;
          const playlistMode = ["vip_stream", "watchlist", "both"].includes(body.playlistMode)
            ? body.playlistMode
            : (targetChatId === "bot_vip" ? "vip_stream" : "both");
          const rawEntry = body.rawEntry && typeof body.rawEntry === "object" ? body.rawEntry : {};
          const isManualWithoutTmdb = Boolean(body.confirmManualWithoutTmdb || (!newTmdbId && body.manualCustomMeta));
          const manualCustomMeta = body.manualCustomMeta && typeof body.manualCustomMeta === "object" ? body.manualCustomMeta : null;
          const reuseSyntheticId = Number(body.reuseSyntheticId || manualCustomMeta?.reuseSyntheticId || 0);

          if (isManualWithoutTmdb && reuseSyntheticId >= 900000000) {
            newTmdbId = reuseSyntheticId;
          } else if (isManualWithoutTmdb && (!newTmdbId || newTmdbId < 900000000)) {
            const manualTitle = String(
              manualCustomMeta?.title ||
              body.candidateMeta?.title ||
              rawEntry.cleanTitle ||
              rawEntry.title ||
              rawEntry.filename ||
              rawEntry.raw_file_name ||
              "Unbekannter Titel"
            ).trim();
            const manualYear = String(
              manualCustomMeta?.year ||
              body.candidateMeta?.year ||
              rawEntry.year ||
              ""
            ).trim();
            newTmdbId = await allocateCollisionFreeManualSyntheticId(env, newTypeCode, manualTitle, manualYear);
          }

          if (!newTmdbId) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Ziel-ID (weder TMDb-ID noch manuelle Bestätigung)." }), { status: 400, headers: corsHeaders });
          }

          // 1. Neuen Wunsch-Titel (inkl. evtl. vorhandener Datei-/Qualitäts-Infos aus dem Backup) in D1 speichern
          // (Alten Playlist-Eintrag erst entfernen, nachdem das Speichern des neuen Titels erfolgreich war!)
          const entryFileMeta = rawEntry.telegram_file_id
            ? {
                fileId: rawEntry.telegram_file_id,
                fileUniqueId: rawEntry.telegram_unique_id || null,
                fileSize: rawEntry.file_size || null,
                mimeType: rawEntry.mime_type || "video/mp4",
                durationSec: rawEntry.duration_seconds || rawEntry.durationSec || 0,
                width: rawEntry.width || 0,
                height: rawEntry.height || 0
              }
            : null;

          const registerAsVipStream = playlistMode === "vip_stream" || playlistMode === "both";
          const manualSeason = body.season !== undefined && body.season !== null && body.season !== ""
            ? Math.max(0, parseInt(body.season, 10) || 0)
            : null;
          const manualEpisode = body.episode !== undefined && body.episode !== null && body.episode !== ""
            ? Math.max(1, parseInt(body.episode, 10) || 1)
            : null;
          const effectiveCandidateMeta = isManualWithoutTmdb
            ? {
                id: newTmdbId,
                title: String(manualCustomMeta?.title || body.candidateMeta?.title || rawEntry.cleanTitle || rawEntry.filename || "Unbekannter Titel").trim(),
                originalTitle: String(manualCustomMeta?.originalTitle || manualCustomMeta?.title || "").trim(),
                year: String(manualCustomMeta?.year || body.candidateMeta?.year || rawEntry.year || "k.A.").trim(),
                poster: String(manualCustomMeta?.poster || body.candidateMeta?.poster || "").trim(),
                genres: String(manualCustomMeta?.genres || body.candidateMeta?.genres || "Manuell bestätigt").trim(),
                overview: String(manualCustomMeta?.overview || body.candidateMeta?.overview || "Manuell ohne TMDb-ID bestätigter Titel.").trim(),
                vote_average: Number(manualCustomMeta?.vote_average || 0),
                source: "Manuell bestätigt"
              }
            : (body.candidateMeta || null);

          const resolved = await resolveAndIngestMediaEntry(env, {
            ...rawEntry,
            ...(effectiveCandidateMeta?.title ? { title: effectiveCandidateMeta.title, cleanTitle: effectiveCandidateMeta.title } : {}),
            ...(effectiveCandidateMeta?.year && effectiveCandidateMeta.year !== "k.A." ? { year: effectiveCandidateMeta.year } : {}),
            tmdb_id: newTmdbId,
            typeCode: newTypeCode,
            type: newTypeCode === "s" ? "series" : "movie",
            isSeries: newTypeCode === "s",
            manualOverride: true,
            ...(newTypeCode === "s" && manualSeason !== null ? { season: manualSeason, manualSeason } : {}),
            ...(newTypeCode === "s" && manualEpisode !== null ? { episode: manualEpisode, manualEpisode } : {})
          }, entryFileMeta, {
            registerAsVipStream,
            bypassNegativeTitleCache: true,
            confirmManualWithoutTmdb: isManualWithoutTmdb,
            allowCreateWithoutVideoFile: true,
            manualOverride: true,
            candidateMeta: effectiveCandidateMeta,
            sourceChannelId: body.sourceChannelId || ""
          });

          if (!resolved || !resolved.ok) {
            return new Response(JSON.stringify({ ok: false, error: "Eintrag konnte nicht geladen oder gespeichert werden." }), { status: 404, headers: corsHeaders });
          }

          // 2. Erst nach erfolgreichem Speichern den alten Fehltreffer sauber aus der Ziel-Playlist entfernen
          if (oldTmdbId && playlistFolderId && (oldTmdbId !== newTmdbId || oldTypeCode !== newTypeCode)) {
            try {
              const oldContentType = oldTypeCode === "s" ? "series" : "movie";
              let list = await getSavedList(env, targetChatId);
              const filtered = list.filter(i =>
                !(String(i.folderId || "") === playlistFolderId &&
                  String(i.tmdbId) === String(oldTmdbId) &&
                  i.contentType === oldContentType)
              );
              if (filtered.length !== list.length) {
                await saveRawList(env, targetChatId, filtered);
              }
            } catch (e) {}
          }

          // Selbstlernendes Alias-Gedächtnis: Sowohl bereinigten Titel als auch rohen Dateinamen-Stamm mit manualOverride=true in D1 cachen
          const aliasCachePayload = {
            tmdbId: Number(resolved.tmdbId),
            typeCode: resolved.typeCode,
            title: resolved.cleanTitle,
            confidence: 100,
            manualOverride: true,
            source: resolved.metadataSource || (isManualWithoutTmdb ? "Manuell bestätigt" : "Admin-Remap"),
            notFound: false
          };
          const primaryAliasTitle = String(rawEntry.cleanTitle || rawEntry.title || resolved.cleanTitle || "").trim();
          const rawFileStem = String(rawEntry.filename || rawEntry.raw_file_name || "")
            .replace(/\.[a-z0-9]{2,4}$/i, "")
            .replace(/(?:[-_\s.]|^)(?:s\d{1,2}[\s._-]*e\d{1,3}|\d{1,2}x\d{1,3}|staffel[\s._-]*\d+|folge[\s._-]*\d+|episode[\s._-]*\d+|ep[\s._-]*\d+|cd[\s._-]*\d+|part[\s._-]*\d+|teil[\s._-]*\d+)\b.*$/i, "")
            .replace(/[._-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const aliasCandidates = new Set([primaryAliasTitle, rawFileStem, String(resolved.cleanTitle || "").trim()].filter(s => s && s.length >= 2));
          for (const aliasStr of aliasCandidates) {
            await invalidateOrUpdateTitleResolutionCacheInD1(env, aliasStr, rawEntry.year || resolved.year, newTypeCode, aliasCachePayload);
            if (newTypeCode === "s") {
              await invalidateOrUpdateTitleResolutionCacheInD1(env, aliasStr, "", "s", aliasCachePayload);
            }
          }

          // Falls ein Diagnose-Log-Eintrag (msgId) übergeben wurde, Status direkt in D1 aktualisieren
          const logMsgId = Number(body.msgId || rawEntry.source_message_id || rawEntry.msg_id || 0);
          if (logMsgId > 0 && typeof updateImportDiagnosticLogStatusInD1 === "function") {
            await updateImportDiagnosticLogStatusInD1(env, logMsgId, "OK", resolved.matchedTitle || resolved.cleanTitle, resolved.tmdbId, resolved.typeCode, resolved.season ?? null, resolved.episode ?? null);
          }

          // 3. In Ziel-Playlist eintragen
          if (playlistFolderId && (playlistMode === "watchlist" || playlistMode === "both" || targetChatId === "bot_vip")) {
            await batchSaveIngestedItemsToPlaylist(env, targetChatId, playlistFolderId, [resolved], { playlistMode });
            await flushUserSession(env, targetChatId);
          }

          if (resolved && resolved.tmdbId) {
            const purgeSeasons = resolved.typeCode === "s" && Number.isFinite(Number(resolved.season))
              ? [Number(resolved.season)]
              : [];
            await purgeMediaEdgeCache(resolved.typeCode, resolved.tmdbId, purgeSeasons);
          }

          return new Response(JSON.stringify({
            ok: true,
            matchedItem: {
              typeCode: resolved.typeCode,
              tmdbId: resolved.tmdbId,
              cleanTitle: resolved.cleanTitle,
              matchedTitle: resolved.matchedTitle || resolved.cleanTitle,
              year: resolved.year || "k.A.",
              poster: resolved.poster || "",
              quality: resolved.quality || "1080p",
              codec: resolved.codec || "x264",
              part: resolved.part || null,
              season: resolved.season ?? null,
              episode: resolved.episode || null,
              metadataSource: resolved.metadataSource || (isManualWithoutTmdb ? "Manuell bestätigt" : "TMDb"),
              manualOverride: true,
              confidence: 100
            }
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/preview-manual-id" && request.method === "GET") {
          const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
          const title = (url.searchParams.get("title") || "").trim();
          const year = (url.searchParams.get("year") || "").trim();
          const preview = await previewManualSyntheticIdInD1(env, typeCode, title, year);
          return new Response(JSON.stringify(preview), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/migrate-synthetic-id" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const oldSyntheticId = Number(body.oldSyntheticId || 0);
          const newTmdbId = Number(body.newTmdbId || 0);
          const typeCode = body.typeCode === "s" ? "s" : "m";
          if (oldSyntheticId < 900000000 || !newTmdbId || newTmdbId >= 900000000) {
            return new Response(JSON.stringify({ ok: false, error: "Bitte eine gültige synthetische 900M-ID und eine echte TMDb-Ziel-ID (< 900M) angeben." }), { status: 400, headers: corsHeaders });
          }

          // 1. Offizielle TMDb-Metadaten für die neue ID laden und mit manualOverride=1 in D1 anlegen
          let officialDetails = null;
          try {
            if (typeCode === "s") {
              officialDetails = await fetchSeriesDetails(env, newTmdbId);
              if (officialDetails && !officialDetails.error) {
                await saveSeriesToD1(env, { ...officialDetails, manualOverride: true });
              }
            } else {
              officialDetails = await fetchMovieDetails(env, newTmdbId);
              if (officialDetails && !officialDetails.error) {
                await saveMovieToD1(env, { ...officialDetails, manualOverride: true });
              }
            }
          } catch (e) {}

          // 2. Alle Episoden, Videodateien, Aliase und Logs von 900M auf die echte TMDb-ID migrieren
          const migrationResult = await migrateSyntheticIdToRealTmdbInD1(env, oldSyntheticId, newTmdbId, typeCode);
          if (!migrationResult || !migrationResult.ok) {
            return new Response(JSON.stringify({ ok: false, error: migrationResult?.error || "Migration fehlgeschlagen." }), { status: 500, headers: corsHeaders });
          }

          // 3. Auch in der VIP-Liste / Ziel-Playlist aktualisieren
          const targetChatId = String(body.targetChatId || auth.chatId || "bot_vip");
          try {
            let list = await getSavedList(env, targetChatId);
            let changed = false;
            const officialTitle = officialDetails?.title || officialDetails?.name || null;
            const officialPoster = resolvePosterUrl(officialDetails?.poster_path, "w342", officialDetails?.external_poster_url) || null;
            for (const item of list) {
              if (Number(item.tmdbId) === oldSyntheticId) {
                item.tmdbId = newTmdbId;
                if (officialTitle) item.title = officialTitle;
                if (officialPoster) item.poster = officialPoster;
                changed = true;
              }
            }
            if (changed) {
              await saveRawList(env, targetChatId, list);
            }
          } catch (e) {}

          const purgeSeasonList = typeCode === "s" ? Array.from({ length: 21 }, (_, idx) => idx) : [];
          await Promise.all([
            purgeMediaEdgeCache(typeCode, oldSyntheticId, purgeSeasonList),
            purgeMediaEdgeCache(typeCode, newTmdbId, purgeSeasonList)
          ]);

          return new Response(JSON.stringify({
            ok: true,
            ...migrationResult,
            officialTitle: officialDetails?.title || officialDetails?.name || null,
            officialYear: (officialDetails?.release_date || officialDetails?.first_air_date || "").slice(0, 4) || null
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/reheal-conflicts" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const rawProblemLogs = Array.isArray(body.items) && body.items.length > 0
            ? body.items
            : ((await listImportDiagnosticLogsFromD1(env, "PROBLEMS", "", 250))?.logs || []);
          const eligibleLogs = (Array.isArray(rawProblemLogs) ? rawProblemLogs : []).filter(item => {
            const st = String(item.status || "").toUpperCase();
            return st === "TMDB_NOT_FOUND" || st === "CONFLICT" || st === "CONFLICT_?";
          });
          const batchLimit = Math.min(Math.max(1, Number(body.limit) || 10), 15);
          const slice = eligibleLogs.slice(0, batchLimit);
          const healedItems = [];
          const stillOpenItems = [];
          const rehealStartMs = Date.now();
          const REHEAL_TIME_BUDGET_MS = 14000;
          let processedCount = 0;
          let stoppedByBudget = false;

          for (const logItem of slice) {
            if (
              processedCount > 0 &&
              (
                (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(34)) ||
                (Date.now() - rehealStartMs >= REHEAL_TIME_BUDGET_MS)
              )
            ) {
              stoppedByBudget = true;
              break;
            }
            processedCount++;
            const fileName = String(logItem.fileName || logItem.file_name || "").trim();
            const rawText = String(logItem.rawText || logItem.raw_text || "").trim();
            const msgId = Number(logItem.msgId || logItem.msg_id || 0);
            if (!fileName && !rawText) continue;

            const reparsed = parseMediaFilename(fileName || rawText, rawText);
            if (!reparsed || reparsed.skippedReason) {
              stillOpenItems.push({ msgId, status: logItem.status, reason: reparsed?.skippedReason || "SKIPPED" });
              continue;
            }

            const candidateEntry = {
              cleanTitle: reparsed.title || logItem.parsedTitle || "",
              title: reparsed.title || logItem.parsedTitle || "",
              titleFromFileName: reparsed.titleFromFileName || "",
              titleFromText: reparsed.titleFromText || "",
              year: reparsed.year || logItem.parsedYear || null,
              type: reparsed.isSeries ? "series" : "movie",
              typeCode: reparsed.isSeries ? "s" : "m",
              isSeries: Boolean(reparsed.isSeries),
              season: reparsed.isBonus ? 0 : (reparsed.season ?? null),
              episode: reparsed.episode ?? null,
              isBonus: Boolean(reparsed.isBonus),
              part: reparsed.part || null,
              editionLabel: reparsed.editionLabel || null,
              quality: reparsed.quality || "HD",
              filename: fileName,
              raw_file_name: fileName,
              raw_caption: rawText,
              source_message_id: msgId || null
            };

            const resolved = await resolveAndIngestMediaEntry(env, candidateEntry, null, {
              bypassNegativeTitleCache: true,
              allowCreateWithoutVideoFile: true,
              registerAsVipStream: false
            });

            if (resolved && resolved.ok && resolved.tmdbId && resolved.confidence >= 62) {
              if (msgId > 0 && typeof updateImportDiagnosticLogStatusInD1 === "function") {
                await updateImportDiagnosticLogStatusInD1(env, msgId, "OK", resolved.matchedTitle || resolved.cleanTitle, resolved.tmdbId, resolved.typeCode, resolved.season ?? null, resolved.episode ?? null);
              }
              healedItems.push({
                msgId,
                fileName,
                parsedTitle: candidateEntry.cleanTitle,
                matchedTitle: resolved.matchedTitle || resolved.cleanTitle,
                tmdbId: resolved.tmdbId,
                typeCode: resolved.typeCode,
                year: resolved.year || "k.A.",
                confidence: resolved.confidence || 100
              });
            } else {
              stillOpenItems.push({
                msgId,
                fileName,
                parsedTitle: candidateEntry.cleanTitle,
                status: logItem.status
              });
            }
          }

          if (healedItems.length > 0) {
            const seenPurgeKeys = new Set();
            for (const healed of healedItems) {
              if (typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(44)) break;
              const pKey = `${healed.typeCode}:${healed.tmdbId}`;
              if (seenPurgeKeys.has(pKey)) continue;
              seenPurgeKeys.add(pKey);
              await purgeMediaEdgeCache(healed.typeCode, healed.tmdbId, healed.typeCode === "s" ? [0, 1, 2, 3] : []);
            }
          }

          return new Response(JSON.stringify({
            ok: true,
            checkedCount: processedCount,
            healedCount: healedItems.length,
            remainingCount: Math.max(0, eligibleLogs.length - processedCount),
            stoppedByBudget,
            healedItems,
            stillOpenItems
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/import-queue" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          if (body.action === "clear") {
            await clearImportQueueInD1(env);
            const queueStats = await getImportQueueStatsFromD1(env);
            return new Response(JSON.stringify({ ok: true, queueStats }), { status: 200, headers: corsHeaders });
          }
          const rounds = Math.min(Math.max(1, Number(body.rounds) || 2), 3);
          let stoppedByBudget = false;
          for (let r = 0; r < rounds; r++) {
            if (r > 0 && typeof hasSubrequestBudget === "function" && !hasSubrequestBudget(32)) {
              stoppedByBudget = true;
              break;
            }
            const pendingBatch = await fetchPendingImportBatchFromD1(env, 12);
            if (pendingBatch.length === 0) break;
            const firstEntryMeta = pendingBatch[0]?.entry?._playlistMeta || null;
            const savedMeta = typeof getImportQueueMetaFromD1 === "function"
              ? await getImportQueueMetaFromD1(env)
              : memoryFallback.get("import_queue_meta");
            const meta = savedMeta || {
              sourceLabel: pendingBatch[0]?.sourceLabel || "Backup",
              initialTotal: pendingBatch.length,
              processedCount: 0,
              moviesSaved: 0,
              seriesSaved: 0,
              failedCount: 0,
              targetChatId: firstEntryMeta?.chatId || auth.chatId,
              playlistFolderId: firstEntryMeta?.folderId || null,
              playlistName: firstEntryMeta?.playlistName || null
            };
            const plCtx = (meta.targetChatId && meta.playlistFolderId)
              ? { chatId: meta.targetChatId, folderId: meta.playlistFolderId, playlistName: meta.playlistName }
              : (firstEntryMeta?.chatId && firstEntryMeta?.folderId ? firstEntryMeta : null);

            const rawEntries = pendingBatch.map(b => (
              b.entry && typeof b.entry === "object"
                ? { ...b.entry, _queueRowId: b.id }
                : { title: String(b.entry || ""), _queueRowId: b.id }
            ));
            const {
              moviesAdded,
              seriesAdded,
              failedItems,
              partialBatch,
              nextStartIndex
            } = await processEntriesBatchWithLimit(env, rawEntries, null, plCtx);

            const processedInRound = partialBatch
              ? Math.max(0, Math.min(rawEntries.length, Number(nextStartIndex || 0)))
              : rawEntries.length;
            const processedIds = rawEntries.slice(0, processedInRound).map(e => e._queueRowId).filter(id => id != null);
            if (processedIds.length > 0) {
              await deleteImportQueueIdsFromD1(env, processedIds);
            }
            meta.processedCount = Number(meta.processedCount || 0) + processedIds.length;
            meta.moviesSaved = Number(meta.moviesSaved || 0) + moviesAdded.length;
            meta.seriesSaved = Number(meta.seriesSaved || 0) + seriesAdded.length;
            meta.failedCount = Number(meta.failedCount || 0) + failedItems.length;
            if (typeof saveImportQueueMetaInD1 === "function") {
              await saveImportQueueMetaInD1(env, meta);
            } else {
              memoryFallback.set("import_queue_meta", meta);
            }
            if (partialBatch || processedIds.length === 0) {
              stoppedByBudget = Boolean(partialBatch);
              break;
            }
          }
          const queueStats = await getImportQueueStatsFromD1(env);
          return new Response(JSON.stringify({ ok: true, stoppedByBudget, queueStats }), { status: 200, headers: corsHeaders });
        }
        // --- Kanal- & Gruppen-Inbox (500+ Staging & Browser-Turbo-Offload) ---
        if (path === "/api/tma/admin/ingest-inbox" && request.method === "GET") {
          let [chatsMap, statsRes, archiveForums] = await Promise.all([
            getAutoIngestChatsMap(env, false),
            getChannelIngestInboxStatsFromD1(env, null),
            getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true })
          ]);
          const activeArchiveForum = archiveForums[0] || null;
          if (Number(statsRes?.totals?.processing || 0) > 0) {
            const released = await releaseExpiredChannelIngestLocksInD1(env, Date.now());
            if (released > 0) {
              statsRes = await getChannelIngestInboxStatsFromD1(env, null);
            }
          }
          const statById = new Map((statsRes?.chats || []).map(c => [String(c.chatId), c]));
          const mergedIds = new Set([...Object.keys(chatsMap || {}), ...Array.from(statById.keys())]);
          const mergedChats = [];
          for (const cid of mergedIds) {
            const cfg = chatsMap[cid] || null;
            const st = statById.get(cid) || null;
            mergedChats.push({
              chatId: cid,
              title: String(cfg?.title || st?.chatTitle || cid),
              type: String(cfg?.chatType || cfg?.type || (cid.startsWith("-100") ? "channel" : "supergroup")),
              enabled: Boolean(cfg?.enabled),
              archiveMirrorEnabled: Boolean(cfg?.archiveMirrorEnabled),
              enabledAt: Number(cfg?.activatedAt || cfg?.enabledAt || 0),
              pending: Number(st?.pending || 0),
              processing: Number(st?.processing || 0),
              done: Number(st?.done || 0),
              review: Number(st?.review || 0),
              ignored: Number(st?.ignored || 0),
              reactionPending: Number(st?.reactionPending || 0),
              oldestPendingAt: st?.oldestPendingAt || null,
              newestPendingAt: st?.newestPendingAt || null
            });
          }
          mergedChats.sort((a, b) => (b.pending - a.pending) || (Number(b.enabled) - Number(a.enabled)) || a.title.localeCompare(b.title));
          return new Response(JSON.stringify({
            ok: true,
            hasArchiveForum: Boolean(activeArchiveForum),
            archiveForumLabel: activeArchiveForum ? String(activeArchiveForum.label || activeArchiveForum.channelId) : "",
            chats: mergedChats,
            totals: statsRes?.totals || { pending: 0, processing: 0, done: 0, review: 0, ignored: 0, reactionPending: 0 }
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/ingest-inbox/messages" && request.method === "GET") {
          const cid = String(url.searchParams.get("chatId") || "").trim();
          if (!cid || !/^-?\d{4,20}$/.test(cid)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige chatId." }), { status: 400, headers: corsHeaders });
          }
          const lim = Math.max(1, Math.min(250, Number(url.searchParams.get("limit") || 200)));
          const forceAll = url.searchParams.get("force") === "1";
          const [chatsMap, fetched] = await Promise.all([
            getAutoIngestChatsMap(env, false),
            fetchPendingChannelIngestMessagesForBrowserFromD1(env, cid, lim)
          ]);
          const chatCfg = chatsMap[cid] || { chatId: cid, title: fetched.rows[0]?.chatTitle || cid, chatType: "channel", enabled: false };
          const cut = applySmartWindowCut(fetched.rows || [], {
            windowLimit: lim,
            forceFlush: forceAll || (fetched.totalPending <= lim),
            now: Date.now()
          });
          const rawSnap = chatCfg.lastContextSnapshot || null;
          const snapAnchors = Array.isArray(rawSnap?.anchorMessages) ? rawSnap.anchorMessages : [];
          const snapMaxMsgId = Number(rawSnap?.maxMessageId || 0) || snapAnchors.reduce((acc, m) => Math.max(acc, Number(m?.id || m?.msg_id || 0)), 0);
          const firstRowMsgId = Number(cut.processRows?.[0]?.messageId || 0);
          const carryoverMonotonic = Boolean(
            rawSnap &&
            (
              snapMaxMsgId <= 0 ||
              (firstRowMsgId > snapMaxMsgId && (firstRowMsgId - snapMaxMsgId) <= 80)
            )
          );
          return new Response(JSON.stringify({
            ok: true,
            chat: {
              chatId: cid,
              title: String(chatCfg.title || cid),
              type: String(chatCfg.chatType || chatCfg.type || "channel"),
              enabled: Boolean(chatCfg.enabled)
            },
            carryover: carryoverMonotonic ? rawSnap : null,
            rows: cut.processRows,
            heldBackCount: cut.holdBackRows.length,
            totalPending: Number(fetched.totalPending || 0)
          }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/ingest-inbox/toggle" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const cid = String(body.chatId || "").trim();
          if (!cid || !/^-\d{4,20}$/.test(cid)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Gruppen-/Kanal-ID (muss mit - beginnen)." }), { status: 400, headers: corsHeaders });
          }
          const wantsEnableIngest = body.enabled === true;
          const wantsEnableArch = body.archiveMirrorEnabled === true;
          if ((wantsEnableIngest || wantsEnableArch) && await isHistorySystemBlockedChat(env, cid)) {
            return new Response(JSON.stringify({
              ok: false,
              error: "Diese Chat-ID ist als Index-Kanal oder Themen-Archiv konfiguriert und darf nicht als Quelle aktiviert werden."
            }), { status: 400, headers: corsHeaders });
          }
          if (wantsEnableArch) {
            const forums = await getHistoryIndexChannelsFromD1(env, { role: "archive_forum", onlyEnabled: true });
            if (forums.length === 0) {
              return new Response(JSON.stringify({
                ok: false,
                error: "Bitte zuerst ein Sortiertes Themen-Archiv konfigurieren (/archiv_set oder im Tab Verlauf-Crawler)."
              }), { status: 400, headers: corsHeaders });
            }
          }
          const chatsMap = await getAutoIngestChatsMap(env, false);
          const existing = chatsMap[cid] || {};
          const patch = {
            title: String(body.title || existing.title || cid).slice(0, 140),
            chatType: String(body.type || existing.chatType || existing.type || "channel").slice(0, 32),
            activatedBy: auth.user?.telegramId || auth.chatId || null
          };
          if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
          if (body.archiveMirrorEnabled !== undefined) patch.archiveMirrorEnabled = Boolean(body.archiveMirrorEnabled);
          const resToggle = await setAutoIngestChatEnabled(env, cid, patch);
          if (!resToggle?.ok) {
            return new Response(JSON.stringify({ ok: false, error: resToggle?.error || "Status konnte nicht gespeichert werden." }), { status: 400, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: true, chat: resToggle.entry }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/ingest-inbox/flush" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const mode = String(body.mode || "server").trim().toLowerCase();
          const cid = body.chatId ? String(body.chatId).trim() : null;
          if (cid && !/^-?\d{4,20}$/.test(cid)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige chatId." }), { status: 400, headers: corsHeaders });
          }
          if (mode === "browser_batch") {
            if (!cid) {
              return new Response(JSON.stringify({ ok: false, error: "chatId erforderlich für browser_batch." }), { status: 400, headers: corsHeaders });
            }
            const batchRes = await processBrowserGroupedChannelIngestBatch(env, cid, body);
            return new Response(JSON.stringify({ ok: true, mode: "browser_batch", ...batchRes }), { status: 200, headers: corsHeaders });
          }
          const maxResolve = Math.max(1, Math.min(8, Number(body.maxResolve || 6)));
          const flushRes = await runScheduledChannelIngestFlush(env, {
            source: "admin_tma",
            forceFlush: true,
            filterChatId: cid,
            maxResolvePerRun: maxResolve
          });
          return new Response(JSON.stringify({ ok: true, mode: "server", result: flushRes }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/vip" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const rawTid = String(body.telegramId || "").trim();
          if (!rawTid || !/^\d{3,20}$/.test(rawTid)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Telegram-User-ID." }), { status: 400, headers: corsHeaders });
          }
          const updatedUser = await setUserVipStatusInD1(env, rawTid, Boolean(body.isVip));
          if (!updatedUser) {
            return new Response(JSON.stringify({ ok: false, error: "VIP-Status konnte nicht in der Datenbank gespeichert werden." }), { status: 500, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: true, user: updatedUser }), { status: 200, headers: corsHeaders });
        }
        if (path === "/api/tma/admin/media" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const typeCode = body.typeCode === "s" ? "s" : "m";
          if (body.action === "delete") {
            const ok = await deleteMediaFromD1(env, typeCode, body.tmdbId);
            await purgeMediaEdgeCache(typeCode, body.tmdbId, typeCode === "s" ? [1, 2, 3, 4, 0] : []);
            return new Response(JSON.stringify({ ok }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "upsert") {
            const parsedBodySeason = parseInt(body.season, 10);
            const normalizedSeasonNum = Number.isFinite(parsedBodySeason) && parsedBodySeason >= 0 ? parsedBodySeason : 1;
            let targetId = Number(body.tmdbId || 0);
            let details = null;
            const confirmManual = Boolean(body.confirmManualWithoutTmdb);
            if (!targetId && confirmManual && body.title) {
              targetId = await allocateCollisionFreeManualSyntheticId(env, typeCode, String(body.title), body.year ? String(body.year) : "");
            }
            if (targetId && targetId < 900000000) {
              details = typeCode === "s" ? await fetchSeriesDetails(env, targetId) : await fetchMovieDetails(env, targetId);
              if (details) {
                if (typeCode === "s") await saveSeriesToD1(env, details);
                else await saveMovieToD1(env, details);
              }
            } else if (!targetId && body.title && !confirmManual) {
              const ingested = await resolveAndIngestMediaEntry(env, {
                title: String(body.title),
                year: body.year ? String(body.year) : "",
                isSeries: typeCode === "s",
                quality: body.quality || "1080p",
                fileId: body.fileId || null,
                fileSize: body.fileSize || null,
                tags: body.tags || ""
              });
              if (ingested?.ok) {
                if (ingested.tmdbId) {
                  await purgeMediaEdgeCache(typeCode, ingested.tmdbId, typeCode === "s" ? [normalizedSeasonNum] : []);
                }
                return new Response(JSON.stringify({ ok: true, item: ingested }), { status: 200, headers: corsHeaders });
              }
              if (body.allowManualFallback !== false) {
                targetId = await allocateCollisionFreeManualSyntheticId(env, typeCode, String(body.title), body.year ? String(body.year) : "");
              }
            }
            if (!details && targetId && body.title) {
              const cleanYear = body.year && /^\d{4}$/.test(String(body.year).trim()) ? String(body.year).trim() : "";
              const rawCustomPoster = body.poster ? String(body.poster).trim() : "";
              const customPoster = (rawCustomPoster && isSafeExternalHttpsUrl(rawCustomPoster)) ? rawCustomPoster : null;
              details = {
                id: targetId,
                title: String(body.title).trim(),
                originalTitle: String(body.title).trim(),
                releaseDate: cleanYear ? `${cleanYear}-01-01` : "Keine Angabe",
                year: cleanYear || "k.A.",
                fsk: "FSK Keine Angabe",
                vote_average: 0,
                runtime: "Keine Angabe",
                country: "k.A.",
                genres: body.genres ? String(body.genres).trim() : "Manuell bestätigt",
                directors: "Keine Angabe",
                casts: "Keine Angabe",
                overview: body.overview ? String(body.overview).trim() : "Manuell ohne TMDb-ID angelegter Titel.",
                poster_path: null,
                external_poster_url: customPoster,
                metadataSource: "Manuell bestätigt",
                ...(typeCode === "s" ? { totalSeasons: 1, totalEpisodes: 1, seasons: [{ season_number: normalizedSeasonNum, episode_count: 1 }] } : {})
              };
              if (typeCode === "s") await saveSeriesToD1(env, details);
              else await saveMovieToD1(env, details);
            }
            if (details && body.fileId) {
              const sNum = normalizedSeasonNum;
              const eNum = Math.max(1, parseInt(body.episode, 10) || 1);
              if (typeCode === "s") {
                await saveEpisodeFileToD1(env, details.id, sNum, eNum, {
                  fileId: body.fileId,
                  quality: body.quality || "1080p",
                  fileSize: body.fileSize || null,
                  tags: body.tags || ""
                });
              } else {
                await saveMovieFileToD1(env, details.id, {
                  fileId: body.fileId,
                  quality: body.quality || "1080p",
                  fileSize: body.fileSize || null,
                  tags: body.tags || ""
                });
              }
            }
            if (details && details.id) {
              await purgeMediaEdgeCache(typeCode, details.id, typeCode === "s" ? [normalizedSeasonNum] : []);
            }
            return new Response(JSON.stringify({ ok: Boolean(details), item: details }), { status: 200, headers: corsHeaders });
          }
        }

        // Visuelle Cover-Galerie (TMDb EN/DE/Textless + Apple iTunes DE + OMDb) für Detail-Modal & Admin
        if (path === "/api/tma/admin/posters" && request.method === "GET") {
          const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
          const tmdbId = Number(url.searchParams.get("id") || 0);
          const title = String(url.searchParams.get("title") || "").trim();
          const year = String(url.searchParams.get("year") || "").trim();
          const posters = [];
          const seenUrls = new Set();
          const addPosterOption = (pObj) => {
            const key = pObj.poster_path || pObj.external_poster_url || pObj.url;
            if (!key || seenUrls.has(key)) return;
            seenUrls.add(key);
            posters.push(pObj);
          };

          if (isRealTmdbId(tmdbId) && hasTmdbCredentials(env)) {
            const ep = typeCode === "s" ? "tv" : "movie";
            const imgData = await cachedExternalFetchJson(
              `https://api.themoviedb.org/3/${ep}/${tmdbId}/images?include_image_language=de,en,null`,
              { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
              3800
            );
            const rawPosters = Array.isArray(imgData?.posters) ? imgData.posters : [];
            // Sortiere: Original Englisch ('en') & Deutsch ('de') mit höchster Bewertung zuerst (ideal gegen unpassende Fan-Cover wie bei Men in Black)
            rawPosters.sort((a, b) => {
              const langPrio = (l) => (l === "en" ? 3 : l === "de" ? 2 : 1);
              if (langPrio(b.iso_639_1) !== langPrio(a.iso_639_1)) return langPrio(b.iso_639_1) - langPrio(a.iso_639_1);
              return Number(b.vote_average || 0) - Number(a.vote_average || 0);
            });
            for (const p of rawPosters.slice(0, 18)) {
              if (!p?.file_path) continue;
              const langTag = p.iso_639_1 === "en" ? "Original EN" : p.iso_639_1 === "de" ? "Deutsch DE" : "Textfrei";
              addPosterOption({
                source: "TMDb",
                label: `TMDb (${langTag})`,
                poster_path: p.file_path,
                external_poster_url: "",
                thumb: `https://image.tmdb.org/t/p/w342${p.file_path}`,
                url: `https://image.tmdb.org/t/p/original${p.file_path}`
              });
            }
          }

          if (title) {
            const [itunesHit, omdbHit, aniHit] = await Promise.all([
              fetchItunesFallback(env, title, year || null, typeCode).catch(() => null),
              fetchOmdbFallback(env, title, year || null, typeCode, null).catch(() => null),
              fetchAniListFallback(env, title, year || null, typeCode).catch(() => null)
            ]);
            if (itunesHit?.external_poster_url) {
              addPosterOption({
                source: "Apple iTunes DE",
                label: "Apple iTunes DE (HQ)",
                poster_path: null,
                external_poster_url: itunesHit.external_poster_url,
                thumb: itunesHit.external_poster_url,
                url: itunesHit.external_poster_url
              });
            }
            if (omdbHit?.external_poster_url) {
              addPosterOption({
                source: "OMDb / IMDb",
                label: "IMDb Original-Poster",
                poster_path: null,
                external_poster_url: omdbHit.external_poster_url,
                thumb: omdbHit.external_poster_url,
                url: omdbHit.external_poster_url
              });
            }
            if (aniHit?.external_poster_url) {
              addPosterOption({
                source: "AniList",
                label: "AniList Cover",
                poster_path: null,
                external_poster_url: aniHit.external_poster_url,
                thumb: aniHit.external_poster_url,
                url: aniHit.external_poster_url
              });
            }
          }

          return new Response(JSON.stringify({ ok: true, posters }), { status: 200, headers: corsHeaders });
        }

        // Speichert ein neu gewähltes Cover/Poster dauerhaft in D1 (movies / series), Cache & allen Playlists
        if (path === "/api/tma/admin/update-poster" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const typeCode = body.typeCode === "s" ? "s" : "m";
          const tmdbId = Number(body.tmdbId || 0);
          const posterPath = body.poster_path ? String(body.poster_path).trim() : null;
          const externalPosterUrl = body.external_poster_url ? String(body.external_poster_url).trim() : "";
          if (!Number.isInteger(tmdbId) || tmdbId <= 0 || (!posterPath && !externalPosterUrl)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Titel-ID oder leeres Cover." }), { status: 400, headers: corsHeaders });
          }
          if (posterPath && !/^\/(?!\/)[^\s"'<>]+$/.test(posterPath)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültiger TMDb-Poster-Pfad." }), { status: 400, headers: corsHeaders });
          }
          if (externalPosterUrl && !isSafeExternalHttpsUrl(externalPosterUrl)) {
            return new Response(JSON.stringify({ ok: false, error: "Externe Cover-URL muss eine gültige öffentliche https://-URL sein." }), { status: 400, headers: corsHeaders });
          }

          const db = await ensureD1Schema(env);
          if (db) {
            try {
              trackStat("d1Writes");
              const table = typeCode === "s" ? "series" : "movies";
              // movies/series haben keine eigene Spalte external_poster_url -> wird in details_json per json_set gespeichert!
              await db.prepare(
                `UPDATE ${table}
                 SET poster_path = ?1,
                     details_json = CASE
                       WHEN json_valid(details_json) THEN json_set(details_json, '$.poster_path', ?1, '$.external_poster_url', ?2)
                       ELSE details_json
                     END,
                     updated_at = ?3
                 WHERE tmdb_id = ?4`
              )
                .bind(posterPath, externalPosterUrl || "", Date.now(), tmdbId)
                .run();
            } catch (e) {
              return new Response(JSON.stringify({ ok: false, error: "Cover konnte nicht in der Datenbank gespeichert werden." }), { status: 500, headers: corsHeaders });
            }
          }

          const cacheKey = `${typeCode === "s" ? "tv" : "movie"}_${tmdbId}`;
          const cached = getCachedTmdb(cacheKey);
          if (cached) {
            cached.poster_path = posterPath;
            cached.external_poster_url = externalPosterUrl;
            setCachedTmdb(cacheKey, cached);
          }
          for (const mk of [`d1_${typeCode === "s" ? "series" : "movie"}_${tmdbId}`, `d1_catalog_${typeCode === "s" ? "series" : "movie"}_${tmdbId}`]) {
            const memObj = memoryFallback.get(mk);
            if (memObj) {
              memObj.poster_path = posterPath;
              memObj.external_poster_url = externalPosterUrl;
              memoryFallback.set(mk, memObj);
            }
          }
          const posterLookup = memoryFallback.get("d1_poster_lookup_cache");
          if (posterLookup instanceof Map) {
            const lookupKey = `${typeCode}_${tmdbId}`;
            const resolvedNewPoster = resolvePosterUrl(posterPath, "w185", externalPosterUrl);
            const prevLookupEntry = posterLookup.get(lookupKey);
            if (resolvedNewPoster && prevLookupEntry && typeof prevLookupEntry === "object") {
              posterLookup.set(lookupKey, { ...prevLookupEntry, poster: resolvedNewPoster });
            } else {
              posterLookup.delete(lookupKey);
            }
          }
          memoryFallback.delete(`d1_vip_discover_rows_${typeCode}`);
          memoryFallback.delete(`d1_admin_media_list_cache_${typeCode}`);

          await backfillMediaPosterInLists(env, typeCode, tmdbId, posterPath, externalPosterUrl, auth.chatId || null, true);
          await purgeMediaEdgeCache(typeCode, tmdbId);
          return new Response(JSON.stringify({
            ok: true,
            tmdbId,
            typeCode,
            poster_path: posterPath,
            external_poster_url: externalPosterUrl
          }), { status: 200, headers: corsHeaders });
        }

        // Live-Neuzuordnung (Remap) eines falsch zugeordneten Films oder einer Serie inkl. aller verknüpften Stream-Dateien
        if (path === "/api/tma/admin/remap-saved-media" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const oldTypeCode = body.oldTypeCode === "s" ? "s" : "m";
          const oldTmdbId = Number(body.oldTmdbId || 0);
          const newTypeCode = body.newTypeCode === "s" ? "s" : "m";
          const newTmdbId = Number(body.newTmdbId || 0);
          const parsedRemapSeason = (body.season !== undefined && body.season !== null && body.season !== "") ? Number(body.season) : NaN;
          const targetSeason = Number.isFinite(parsedRemapSeason) && parsedRemapSeason >= 0 ? Math.trunc(parsedRemapSeason) : 1;
          const parsedRemapEp = Number(body.episode);
          const targetEpisode = Number.isFinite(parsedRemapEp) && parsedRemapEp >= 1 ? Math.trunc(parsedRemapEp) : 1;

          if (!oldTmdbId || !newTmdbId) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Quell- oder Ziel-ID." }), { status: 400, headers: corsHeaders });
          }

          // 1. Lade alle bisherigen Stream-Dateien des falsch zugeordneten Eintrags
          let sourceFiles = [];
          if (oldTypeCode === "m") {
            sourceFiles = await getMovieFilesFromD1(env, oldTmdbId);
          } else {
            const db = await ensureD1Schema(env);
            if (db) {
              try {
                const res = await db.prepare("SELECT * FROM episode_files WHERE series_id = ?1").bind(oldTmdbId).all();
                if (Array.isArray(res?.results)) sourceFiles = res.results.map(enrichStreamFileRowMeta);
              } catch (e) {}
            }
            if (sourceFiles.length === 0) {
              for (const [k, v] of memoryFallback.entries()) {
                if (k.startsWith(`d1_ep_files_${oldTmdbId}_`) && Array.isArray(v)) {
                  sourceFiles.push(...v.map(enrichStreamFileRowMeta));
                }
              }
            }
          }

          // 2. Ziel-Metadaten laden & in D1 sichern
          const newDetails = newTypeCode === "s"
            ? await fetchSeriesDetails(env, newTmdbId)
            : await fetchMovieDetails(env, newTmdbId);
          if (!newDetails) {
            return new Response(JSON.stringify({ ok: false, error: "Ziel-Titel konnte nicht geladen werden." }), { status: 404, headers: corsHeaders });
          }

          // 3. Alle Stream-Dateien vollständig & verlustsicher auf den neuen Film / die neue Serie übertragen
          const parseRemapSubs = (row) => {
            try {
              if (Array.isArray(row?.subtitles)) return row.subtitles;
              if (typeof row?.subtitles_json === "string" && row.subtitles_json.trim().startsWith("[")) {
                const parsed = JSON.parse(row.subtitles_json);
                return Array.isArray(parsed) ? parsed : [];
              }
            } catch (_e) {}
            return [];
          };
          for (const f of sourceFiles) {
            if (!f || !f.telegram_file_id) continue;
            const filePayload = {
              fileId: f.telegram_file_id,
              fileUniqueId: f.telegram_unique_id || null,
              fileFingerprint: f.file_fingerprint || null,
              quality: f.quality || "1080p",
              codec: f.codec || "x264",
              part: f.part || null,
              partNumber: f.part_number || 1,
              editionLabel: f.edition_label || null,
              isBonus: Boolean(f.is_bonus),
              isDownloadOnly: Boolean(f.is_download_only),
              tags: f.tags || f.version_label || "",
              versionLabel: f.version_label || f.versionLabel || "Originalfassung",
              version_label: f.version_label || f.versionLabel || "Originalfassung",
              subtitles: parseRemapSubs(f),
              fileSize: f.file_size || null,
              mimeType: f.mime_type || "video/mp4",
              rawFilename: f.raw_filename || "",
              rawCaption: f.raw_caption || "",
              messageLink: f.message_link || ""
            };
            let saveRes = null;
            if (newTypeCode === "s") {
              const rawFileSeason = (f.season_number !== undefined && f.season_number !== null && f.season_number !== "") ? Number(f.season_number) : NaN;
              const sNum = (oldTypeCode === "s" && Number.isFinite(rawFileSeason) && rawFileSeason >= 0) ? Math.trunc(rawFileSeason) : targetSeason;
              const rawFileEp = Number(f.episode_number);
              const eNum = (oldTypeCode === "s" && Number.isFinite(rawFileEp) && rawFileEp >= 1) ? Math.trunc(rawFileEp) : targetEpisode;
              if (f.episode_title) filePayload.episodeTitle = f.episode_title;
              saveRes = await saveEpisodeFileToD1(env, newTmdbId, sNum, eNum, filePayload);
            } else {
              saveRes = await saveMovieFileToD1(env, newTmdbId, filePayload);
            }
            if (!saveRes || saveRes.d1WriteFailed) {
              return new Response(JSON.stringify({
                ok: false,
                error: "Datenbank-Schreibfehler beim Neuzuordnen – bisherige Dateien wurden sicherheitshalber nicht gelöscht."
              }), { status: 503, headers: corsHeaders });
            }
          }

          // 4. Alten Fehleintrag aus D1 & Playlists bereinigen (erst nachdem alle Ziel-Dateien sicher geschrieben wurden!)
          if (oldTmdbId !== newTmdbId || oldTypeCode !== newTypeCode) {
            await deleteMediaFromD1(env, oldTypeCode, oldTmdbId);
          }

          // 5. Offene Fehlermeldungen für den alten Titel automatisch als gelöst markieren
          const resolvedBy = auth.user?.tgUsername ? `@${auth.user.tgUsername}` : String(auth.chatId || "Admin");
          await resolveMatchingMediaReportsInD1(env, {
            typeCode: oldTypeCode,
            tmdbId: oldTmdbId
          }, `${resolvedBy} (Neu zugeordnet zu ${newDetails.title} #${newDetails.id})`).catch(() => null);

          // 6. Neuen Titel zur Bot-VIP-Playlist hinzufügen
          try {
            const botPlaylistChatId = "bot_vip";
            const folders = await getFolders(env, botPlaylistChatId);
            const targetType = newTypeCode === "s" ? "series" : "movie";
            const targetFolder = (Array.isArray(folders) ? folders : []).find(fl => fl.type === targetType)
              || (Array.isArray(folders) ? folders[0] : null)
              || await createOrGetJsonPlaylistFolder(env, botPlaylistChatId, newTypeCode === "s" ? "VIP Serien" : "VIP Filme", "Admin Remap", "both");
            if (targetFolder && targetFolder.id) {
              const rawDate = String(newDetails.releaseDate || newDetails.release_date || newDetails.first_air_date || "");
              const yr = rawDate.split("-")[0] || "k.A.";
              await batchSaveIngestedItemsToPlaylist(env, botPlaylistChatId, targetFolder.id, [{
                ok: true,
                typeCode: newTypeCode,
                tmdbId: newDetails.id,
                cleanTitle: newDetails.title || newDetails.name || "Unbekannt",
                year: yr,
                poster: resolvePosterUrl(newDetails.poster_path, "w342", newDetails.external_poster_url || ""),
                voteAverage: Number(newDetails.vote_average || 0)
              }], { playlistMode: "both" });
            }
          } catch (e) {}

          const remapOldSeasons = oldTypeCode === "s"
            ? Array.from(new Set(sourceFiles.map(f => Number(f?.season_number ?? targetSeason)).filter(n => Number.isInteger(n) && n >= 0)))
            : [];
          const remapNewSeasons = newTypeCode === "s"
            ? Array.from(new Set([targetSeason, ...remapOldSeasons]))
            : [];
          await Promise.all([
            purgeMediaEdgeCache(oldTypeCode, oldTmdbId, remapOldSeasons),
            purgeMediaEdgeCache(newTypeCode, newDetails.id, remapNewSeasons)
          ]);

          return new Response(JSON.stringify({
            ok: true,
            newTmdbId: newDetails.id,
            newTypeCode,
            newTitle: newDetails.title,
            movedFilesCount: sourceFiles.length
          }), { status: 200, headers: corsHeaders });
        }

        // Admin-Verwaltung für VIP/Admin-Fehlermeldungen (Auflisten, Als gelöst markieren, Löschen, Komplett leeren)
        if (path === "/api/tma/admin/reports") {
          if (request.method === "GET") {
            const statusFilter = url.searchParams.get("status") || "all";
            const reports = await listMediaReportsFromD1(env, statusFilter);
            const openReportsCount = (reports || []).filter(r => r && r.status === "open").length;
            return new Response(JSON.stringify({ ok: true, reports, openReportsCount }), { status: 200, headers: corsHeaders });
          }
          if (request.method === "POST") {
            const body = await readJsonBodyObject(request);
            const action = String(body.action || "resolve");
            const reportId = Number(body.reportId || 0);
            const resolvedBy = auth.user?.tgUsername ? `@${auth.user.tgUsername}` : String(auth.chatId || "Admin");
            if (action === "clear_all") {
              await clearAllMediaReportsInD1(env, false);
            } else if (action === "clear_resolved") {
              await clearAllMediaReportsInD1(env, true);
            } else if (action === "delete" && reportId > 0) {
              await deleteMediaReportFromD1(env, reportId);
            } else if (reportId > 0) {
              await resolveMediaReportInD1(env, reportId, resolvedBy);
            }
            const reports = await listMediaReportsFromD1(env, "all");
            const openReportsCount = (reports || []).filter(r => r && r.status === "open").length;
            return new Response(JSON.stringify({ ok: true, reports, openReportsCount }), { status: 200, headers: corsHeaders });
          }
        }

        // Granularer "Folgen korrigieren"-Endpunkt (Staffel/Folge verschieben, Schnittfassung wechseln, Einzel-Folge oder ganze Serie neu verknüpfen)
        if (path === "/api/tma/admin/reassign-episode" && request.method === "POST") {
          const body = await readJsonBodyObject(request);
          const mode = String(body.mode || "move_se"); // "move_se" | "change_version" | "relink_tmdb"
          const scope = String(body.scope || "single_episode"); // "single_episode" | "entire_series"
          const oldTypeCode = body.oldTypeCode === "m" ? "m" : "s";
          const oldTmdbId = Number(body.seriesId || body.oldTmdbId || 0);
          const rawOldS = (body.oldSeason !== undefined && body.oldSeason !== null && body.oldSeason !== "") ? Number(body.oldSeason) : NaN;
          const oldSeason = Number.isFinite(rawOldS) && rawOldS >= 0 ? Math.trunc(rawOldS) : 1;
          const rawOldE = Number(body.oldEpisode);
          const oldEpisode = Number.isFinite(rawOldE) && rawOldE >= 1 ? Math.trunc(rawOldE) : 1;
          const rawNewS = (body.newSeason !== undefined && body.newSeason !== null && body.newSeason !== "") ? Number(body.newSeason) : NaN;
          const newSeason = Number.isFinite(rawNewS) && rawNewS >= 0 ? Math.trunc(rawNewS) : oldSeason;
          const rawNewE = Number(body.newEpisode);
          const newEpisode = Number.isFinite(rawNewE) && rawNewE >= 1 ? Math.trunc(rawNewE) : oldEpisode;
          const telegramFileId = String(body.telegramFileId || "").trim();
          const newVersionLabel = normalizeCompactVersionTags(body.newVersionLabel || "Originalfassung") || "Originalfassung";
          const newTmdbId = Number(body.newTmdbId || oldTmdbId);
          const newTypeCode = body.newTypeCode === "m" ? "m" : "s";
          const reportId = Number(body.reportId || 0);
          const autoResolveReport = body.autoResolveReport !== false;
          const resolvedBy = auth.user?.tgUsername ? `@${auth.user.tgUsername}` : String(auth.chatId || "Admin");

          if (!oldTmdbId) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Quell-TMDb-ID." }), { status: 400, headers: corsHeaders });
          }

          const db = await ensureD1Schema(env);

          // Hilfsfunktion: Lädt betroffene Quell-Dateien der aktuellen Folge (oder des Films)
          const loadSourceEpisodeOrMovieFiles = async () => {
            if (oldTypeCode === "m") {
              const allM = await getMovieFilesFromD1(env, oldTmdbId);
              if (telegramFileId) {
                const exact = allM.filter(f => String(f.telegram_file_id) === telegramFileId);
                if (exact.length > 0) return exact;
              }
              return allM;
            }
            const epFiles = await getEpisodeFilesFromD1(env, oldTmdbId, oldSeason, oldEpisode);
            if (telegramFileId) {
              const exact = epFiles.filter(f => String(f.telegram_file_id) === telegramFileId);
              if (exact.length > 0) return exact;
            }
            return epFiles;
          };

          // Hilfsfunktion: Entfernt eine verschobene Datei aus der alten Staffel/Folge und baut versions_json neu auf
          const removeOldEpisodeFileRecord = async (fidToRemove) => {
            const normFid = normalizeExportFileIdChannel(fidToRemove);
            const memKey = `d1_ep_files_${oldTmdbId}_${oldSeason}`;
            const existingMem = Array.isArray(memoryFallback.get(memKey)) ? memoryFallback.get(memKey) : [];
            const remainingMem = existingMem.filter(x => {
              if (!x) return false;
              if (Number(x.episode_number) !== oldEpisode) return true;
              return normFid ? (String(x.telegram_file_id) !== normFid && String(x.telegram_file_id) !== String(fidToRemove)) : false;
            });
            memoryFallback.set(memKey, remainingMem);

            if (db) {
              try {
                if (normFid) {
                  await db.prepare("DELETE FROM episode_files WHERE series_id = ?1 AND season_number = ?2 AND episode_number = ?3 AND (telegram_file_id = ?4 OR telegram_file_id = ?5)")
                    .bind(oldTmdbId, oldSeason, oldEpisode, normFid, String(fidToRemove))
                    .run();
                } else {
                  await db.prepare("DELETE FROM episode_files WHERE series_id = ?1 AND season_number = ?2 AND episode_number = ?3")
                    .bind(oldTmdbId, oldSeason, oldEpisode)
                    .run();
                }
                const remRes = await db.prepare("SELECT * FROM episode_files WHERE series_id = ?1 AND season_number = ?2 AND episode_number = ?3")
                  .bind(oldTmdbId, oldSeason, oldEpisode)
                  .all();
                const remRows = Array.isArray(remRes?.results) ? remRes.results.map(enrichStreamFileRowMeta) : [];
                if (remRows.length === 0) {
                  await db.prepare("DELETE FROM series_episodes WHERE series_id = ?1 AND season_number = ?2 AND episode_number = ?3")
                    .bind(oldTmdbId, oldSeason, oldEpisode)
                    .run();
                } else {
                  const updatedVersionsJson = JSON.stringify(buildEpisodeVersionsArray(remRows));
                  await db.prepare("UPDATE series_episodes SET versions_json = ?1, updated_at = ?2 WHERE series_id = ?3 AND season_number = ?4 AND episode_number = ?5")
                    .bind(updatedVersionsJson, Date.now(), oldTmdbId, oldSeason, oldEpisode)
                    .run();
                }
              } catch (e) {}
            }
          };

          // MODUS 1: Staffel & Folge innerhalb derselben Serie anpassen ("move_se")
          if (mode === "move_se") {
            const filesToMove = await loadSourceEpisodeOrMovieFiles();
            if (filesToMove.length === 0) {
              if (autoResolveReport && reportId > 0) {
                await resolveMediaReportInD1(env, reportId, `${resolvedBy} (Eintrag bereinigt)`);
              }
              return new Response(JSON.stringify({ ok: false, error: "Keine verknüpfte Stream-Datei für diese Episode gefunden (Meldung wurde als erledigt markiert)." }), { status: 404, headers: corsHeaders });
            }
            // Ziel-Episodentitel von TMDb laden
            let targetEpTitle = `Folge ${newEpisode}`;
            try {
              const targetSeasonData = await fetchSeasonDetails(env, oldTmdbId, newSeason);
              const matchedEp = (targetSeasonData?.episodes || []).find(e => Number(e.episode_number) === newEpisode);
              if (matchedEp?.name) targetEpTitle = matchedEp.name;
            } catch (e) {}

            const parseReassignSubs = (row) => {
              try {
                if (Array.isArray(row?.subtitles)) return row.subtitles;
                if (typeof row?.subtitles_json === "string" && row.subtitles_json.trim().startsWith("[")) {
                  const parsed = JSON.parse(row.subtitles_json);
                  return Array.isArray(parsed) ? parsed : [];
                }
              } catch (_e) {}
              return [];
            };
            let movedCount = 0;
            for (const f of filesToMove) {
              const saveRes = await saveEpisodeFileToD1(env, oldTmdbId, newSeason, newEpisode, {
                fileId: f.telegram_file_id,
                fileUniqueId: f.telegram_unique_id || null,
                fileFingerprint: f.file_fingerprint || null,
                episodeTitle: targetEpTitle,
                quality: f.quality || "1080p",
                codec: f.codec || "x264",
                part: f.part || null,
                partNumber: f.part_number || 1,
                editionLabel: f.edition_label || null,
                isBonus: Boolean(f.is_bonus),
                isDownloadOnly: Boolean(f.is_download_only),
                tags: f.tags || f.version_label || "Originalfassung",
                versionLabel: f.version_label || f.versionLabel || "Originalfassung",
                version_label: f.version_label || f.versionLabel || "Originalfassung",
                subtitles: parseReassignSubs(f),
                fileSize: f.file_size || null,
                mimeType: f.mime_type || "video/mp4",
                rawFilename: f.raw_filename || "",
                rawCaption: f.raw_caption || "",
                messageLink: f.message_link || ""
              });
              if (!saveRes || saveRes.d1WriteFailed) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: "Datenbank-Schreibfehler beim Verschieben – bisherige Episode wurde sicherheitshalber nicht gelöscht."
                }), { status: 503, headers: corsHeaders });
              }
              if (oldSeason !== newSeason || oldEpisode !== newEpisode) {
                await removeOldEpisodeFileRecord(f.telegram_file_id);
              }
              movedCount++;
            }

            if (autoResolveReport) {
              await resolveMatchingMediaReportsInD1(env, {
                reportId,
                typeCode: "s",
                tmdbId: oldTmdbId,
                seasonNumber: oldSeason,
                episodeNumber: oldEpisode,
                telegramFileId
              }, `${resolvedBy} (Verschoben nach S${String(newSeason).padStart(2, "0")}E${String(newEpisode).padStart(2, "0")})`);
            }

            await purgeMediaEdgeCache("s", oldTmdbId, [oldSeason, newSeason]);

            return new Response(JSON.stringify({
              ok: true,
              mode: "move_se",
              seriesId: oldTmdbId,
              oldSeason,
              oldEpisode,
              newSeason,
              newEpisode,
              newEpisodeTitle: targetEpTitle,
              movedFilesCount: movedCount
            }), { status: 200, headers: corsHeaders });
          }

          // MODUS 2: Version / Schnittfassung wechseln ("change_version")
          if (mode === "change_version") {
            const filesToUpdate = await loadSourceEpisodeOrMovieFiles();
            if (filesToUpdate.length === 0) {
              if (autoResolveReport && reportId > 0) {
                await resolveMediaReportInD1(env, reportId, `${resolvedBy} (Eintrag bereinigt)`);
              }
              return new Response(JSON.stringify({ ok: false, error: "Keine Stream-Datei zum Ändern der Schnittfassung gefunden (Meldung wurde als erledigt markiert)." }), { status: 404, headers: corsHeaders });
            }
            const parseVersionSubs = (row) => {
              try {
                if (Array.isArray(row?.subtitles)) return row.subtitles;
                if (typeof row?.subtitles_json === "string" && row.subtitles_json.trim().startsWith("[")) {
                  const parsed = JSON.parse(row.subtitles_json);
                  return Array.isArray(parsed) ? parsed : [];
                }
              } catch (_e) {}
              return [];
            };
            if (oldTypeCode === "m") {
              for (const f of filesToUpdate) {
                const verRes = await saveMovieFileToD1(env, oldTmdbId, {
                  fileId: f.telegram_file_id,
                  fileUniqueId: f.telegram_unique_id || null,
                  fileFingerprint: f.file_fingerprint || null,
                  quality: f.quality || "1080p",
                  codec: f.codec || "x264",
                  part: f.part || null,
                  partNumber: f.part_number || 1,
                  editionLabel: f.edition_label || null,
                  isBonus: Boolean(f.is_bonus),
                  isDownloadOnly: Boolean(f.is_download_only),
                  tags: newVersionLabel,
                  version_label: newVersionLabel,
                  versionLabel: newVersionLabel,
                  subtitles: parseVersionSubs(f),
                  fileSize: f.file_size || null,
                  mimeType: f.mime_type || "video/mp4",
                  rawFilename: f.raw_filename || "",
                  rawCaption: f.raw_caption || "",
                  messageLink: f.message_link || ""
                });
                if (!verRes || verRes.d1WriteFailed) {
                  return new Response(JSON.stringify({ ok: false, error: "Datenbank-Schreibfehler beim Aktualisieren der Schnittfassung." }), { status: 503, headers: corsHeaders });
                }
              }
            } else {
              for (const f of filesToUpdate) {
                const verRes = await saveEpisodeFileToD1(env, oldTmdbId, oldSeason, oldEpisode, {
                  fileId: f.telegram_file_id,
                  fileUniqueId: f.telegram_unique_id || null,
                  fileFingerprint: f.file_fingerprint || null,
                  episodeTitle: f.episode_title || `Folge ${oldEpisode}`,
                  quality: f.quality || "1080p",
                  codec: f.codec || "x264",
                  part: f.part || null,
                  partNumber: f.part_number || 1,
                  editionLabel: f.edition_label || null,
                  isBonus: Boolean(f.is_bonus),
                  isDownloadOnly: Boolean(f.is_download_only),
                  tags: newVersionLabel,
                  version_label: newVersionLabel,
                  versionLabel: newVersionLabel,
                  subtitles: parseVersionSubs(f),
                  fileSize: f.file_size || null,
                  mimeType: f.mime_type || "video/mp4",
                  rawFilename: f.raw_filename || "",
                  rawCaption: f.raw_caption || "",
                  messageLink: f.message_link || ""
                });
                if (!verRes || verRes.d1WriteFailed) {
                  return new Response(JSON.stringify({ ok: false, error: "Datenbank-Schreibfehler beim Aktualisieren der Schnittfassung." }), { status: 503, headers: corsHeaders });
                }
              }
            }

            if (autoResolveReport) {
              await resolveMatchingMediaReportsInD1(env, {
                reportId,
                typeCode: oldTypeCode,
                tmdbId: oldTmdbId,
                seasonNumber: oldSeason,
                episodeNumber: oldEpisode,
                telegramFileId
              }, `${resolvedBy} (Version: ${newVersionLabel})`);
            }

            await purgeMediaEdgeCache(oldTypeCode, oldTmdbId, oldTypeCode === "s" ? [oldSeason] : []);

            return new Response(JSON.stringify({
              ok: true,
              mode: "change_version",
              tmdbId: oldTmdbId,
              typeCode: oldTypeCode,
              season: oldSeason,
              episode: oldEpisode,
              newVersionLabel,
              updatedFilesCount: filesToUpdate.length
            }), { status: 200, headers: corsHeaders });
          }

          // MODUS 3: Mit neuer TMDb-ID verknüpfen ("relink_tmdb" — unterstützt single_episode UND entire_series!)
          if (mode === "relink_tmdb") {
            if (!newTmdbId) {
              return new Response(JSON.stringify({ ok: false, error: "Bitte eine gültige Ziel-TMDb-ID auswählen." }), { status: 400, headers: corsHeaders });
            }
            const newDetails = newTypeCode === "s"
              ? await fetchSeriesDetails(env, newTmdbId)
              : await fetchMovieDetails(env, newTmdbId);
            if (!newDetails) {
              return new Response(JSON.stringify({ ok: false, error: "Ziel-Titel konnte auf TMDb nicht geladen werden." }), { status: 404, headers: corsHeaders });
            }

            let filesToRelink = [];
            if (scope === "entire_series") {
              if (oldTypeCode === "m") {
                filesToRelink = await getMovieFilesFromD1(env, oldTmdbId);
              } else {
                if (db) {
                  try {
                    const res = await db.prepare("SELECT * FROM episode_files WHERE series_id = ?1").bind(oldTmdbId).all();
                    if (Array.isArray(res?.results)) filesToRelink = res.results.map(enrichStreamFileRowMeta);
                  } catch (e) {}
                }
                if (filesToRelink.length === 0) {
                  for (const [k, v] of memoryFallback.entries()) {
                    if (k.startsWith(`d1_ep_files_${oldTmdbId}_`) && Array.isArray(v)) {
                      filesToRelink.push(...v.map(enrichStreamFileRowMeta));
                    }
                  }
                }
              }
            } else {
              // single_episode: NUR diese gewählte Folge / Datei übertragen!
              filesToRelink = await loadSourceEpisodeOrMovieFiles();
            }

            let targetEpTitle = `Folge ${newEpisode}`;
            if (newTypeCode === "s") {
              try {
                const targetSeasonData = await fetchSeasonDetails(env, newTmdbId, newSeason);
                const matchedEp = (targetSeasonData?.episodes || []).find(e => Number(e.episode_number) === newEpisode);
                if (matchedEp?.name) targetEpTitle = matchedEp.name;
              } catch (e) {}
            }

            for (const f of filesToRelink) {
              const parsedFileSeason = (f.season_number !== undefined && f.season_number !== null && f.season_number !== "") ? Number(f.season_number) : NaN;
              const parsedFileEpisode = (f.episode_number !== undefined && f.episode_number !== null && f.episode_number !== "") ? Number(f.episode_number) : NaN;
              const destSeason = (scope === "entire_series" && oldTypeCode === "s" && Number.isFinite(parsedFileSeason))
                ? Math.max(0, Math.floor(parsedFileSeason))
                : newSeason;
              const destEpisode = (scope === "entire_series" && oldTypeCode === "s" && Number.isFinite(parsedFileEpisode))
                ? Math.max(1, Math.floor(parsedFileEpisode))
                : newEpisode;
              const resolvedEpTitle = (scope === "entire_series" && oldTypeCode === "s")
                ? (f.episode_title || `Folge ${destEpisode}`)
                : targetEpTitle;
              let parsedRelinkSubs = [];
              try {
                if (Array.isArray(f.subtitles)) parsedRelinkSubs = f.subtitles;
                else if (typeof f.subtitles_json === "string" && f.subtitles_json.trim().startsWith("[")) {
                  const pSubs = JSON.parse(f.subtitles_json);
                  if (Array.isArray(pSubs)) parsedRelinkSubs = pSubs;
                }
              } catch (_e) {}
              const filePayload = {
                fileId: f.telegram_file_id,
                fileUniqueId: f.telegram_unique_id || null,
                fileFingerprint: f.file_fingerprint || null,
                episodeTitle: resolvedEpTitle,
                quality: f.quality || "1080p",
                codec: f.codec || "x264",
                part: f.part || null,
                partNumber: f.part_number || 1,
                editionLabel: f.edition_label || null,
                isBonus: Boolean(f.is_bonus),
                isDownloadOnly: Boolean(f.is_download_only),
                tags: f.tags || f.version_label || "Originalfassung",
                versionLabel: f.version_label || f.versionLabel || "Originalfassung",
                version_label: f.version_label || f.versionLabel || "Originalfassung",
                subtitles: parsedRelinkSubs,
                fileSize: f.file_size || null,
                mimeType: f.mime_type || "video/mp4",
                rawFilename: f.raw_filename || "",
                rawCaption: f.raw_caption || "",
                messageLink: f.message_link || ""
              };
              const relinkSaveRes = newTypeCode === "s"
                ? await saveEpisodeFileToD1(env, newTmdbId, destSeason, destEpisode, filePayload)
                : await saveMovieFileToD1(env, newTmdbId, filePayload);
              if (!relinkSaveRes || relinkSaveRes.d1WriteFailed) {
                return new Response(JSON.stringify({
                  ok: false,
                  error: "Datenbank-Schreibfehler beim Neuverknüpfen – bisherige Dateien wurden sicherheitshalber beibehalten."
                }), { status: 503, headers: corsHeaders });
              }

              // Bei single_episode nur die erfolgreich gespeicherte Datei aus der Quell-Serie/Film löschen
              if (scope === "single_episode" && (oldTmdbId !== newTmdbId || oldTypeCode !== newTypeCode || oldSeason !== newSeason || oldEpisode !== newEpisode)) {
                if (oldTypeCode === "s") {
                  await removeOldEpisodeFileRecord(f.telegram_file_id);
                } else {
                  const normMovieFid = normalizeExportFileIdChannel(f.telegram_file_id);
                  const memMovieKey = `d1_movie_files_${oldTmdbId}`;
                  const existingMovieMem = Array.isArray(memoryFallback.get(memMovieKey)) ? memoryFallback.get(memMovieKey) : [];
                  memoryFallback.set(
                    memMovieKey,
                    existingMovieMem.filter(x => x && String(x.telegram_file_id) !== String(f.telegram_file_id) && (!normMovieFid || String(x.telegram_file_id) !== normMovieFid))
                  );
                  memoryFallback.delete(`d1_movie_best_quality_${oldTmdbId}`);
                  if (db) {
                    try {
                      await db.prepare("DELETE FROM movie_files WHERE movie_id = ?1 AND (telegram_file_id = ?2 OR telegram_file_id = ?3)")
                        .bind(oldTmdbId, f.telegram_file_id, normMovieFid || f.telegram_file_id)
                        .run();
                    } catch (e) {}
                  }
                }
              }
            }

            if (scope === "entire_series" && (oldTmdbId !== newTmdbId || oldTypeCode !== newTypeCode)) {
              await deleteMediaFromD1(env, oldTypeCode, oldTmdbId);
            }

            // Ziel-Titel in der Bot-VIP-Playlist registrieren
            try {
              const botPlaylistChatId = "bot_vip";
              const folders = await getFolders(env, botPlaylistChatId);
              const targetType = newTypeCode === "s" ? "series" : "movie";
              const targetFolder = (Array.isArray(folders) ? folders : []).find(fl => fl.type === targetType)
                || (Array.isArray(folders) ? folders[0] : null)
                || await createOrGetJsonPlaylistFolder(env, botPlaylistChatId, newTypeCode === "s" ? "VIP Serien" : "VIP Filme", "Admin Remap", "both");
              if (targetFolder && targetFolder.id) {
                const rawDate = String(newDetails.releaseDate || newDetails.release_date || newDetails.first_air_date || "");
                const yr = rawDate.split("-")[0] || "k.A.";
                await batchSaveIngestedItemsToPlaylist(env, botPlaylistChatId, targetFolder.id, [{
                  ok: true,
                  typeCode: newTypeCode,
                  tmdbId: newDetails.id,
                  cleanTitle: newDetails.title || newDetails.name || "Unbekannt",
                  year: yr,
                  poster: resolvePosterUrl(newDetails.poster_path, "w342", newDetails.external_poster_url || ""),
                  voteAverage: Number(newDetails.vote_average || 0)
                }], { playlistMode: "both" });
              }
            } catch (e) {}

            if (autoResolveReport) {
              await resolveMatchingMediaReportsInD1(env, {
                reportId,
                typeCode: oldTypeCode,
                tmdbId: oldTmdbId,
                seasonNumber: oldSeason,
                episodeNumber: oldEpisode,
                telegramFileId
              }, `${resolvedBy} (Neu verknüpft mit ${newDetails.title} #${newDetails.id})`);
            }

            const relinkOldSeasons = oldTypeCode === "s"
              ? Array.from(new Set([oldSeason, ...filesToRelink.map(f => Number(f?.season_number ?? oldSeason)).filter(n => Number.isInteger(n) && n >= 0)]))
              : [];
            const relinkNewSeasons = newTypeCode === "s"
              ? Array.from(new Set([newSeason, ...relinkOldSeasons]))
              : [];
            await Promise.all([
              purgeMediaEdgeCache(oldTypeCode, oldTmdbId, relinkOldSeasons),
              purgeMediaEdgeCache(newTypeCode, newDetails.id, relinkNewSeasons)
            ]);

            return new Response(JSON.stringify({
              ok: true,
              mode: "relink_tmdb",
              scope,
              newTmdbId: newDetails.id,
              newTypeCode,
              newTitle: newDetails.title,
              newSeason,
              newEpisode,
              movedFilesCount: filesToRelink.length
            }), { status: 200, headers: corsHeaders });
          }

          return new Response(JSON.stringify({ ok: false, error: "Unbekannter Korrektur-Modus." }), { status: 400, headers: corsHeaders });
        }
      }

      // Anti-Scraper Burst-Schutz für anonyme (nicht angemeldete) Katalog- & Detail-Abrufe
      if (
        request.method === "GET" &&
        !auth.isAuthenticated &&
        (
          path === "/api/tma/discover" ||
          path === "/api/tma/details" ||
          path === "/api/tma/season" ||
          path === "/api/tma/similar" ||
          (path === "/api/tma/collections" && url.searchParams.has("id")) ||
          (path === "/api/tma/universes" && url.searchParams.has("id"))
        )
      ) {
        const anonCatalogRate = checkInMemoryIpRateLimit(publicCatalogIpRateMap, request, 100, 60000);
        if (anonCatalogRate.blocked) {
          return buildRateLimit429Response(corsHeaders, anonCatalogRate.waitSec, "Zu viele Katalog-Abrufe in kurzer Zeit. Bitte kurz warten.");
        }
      }

      if (path === "/api/tma/discover" && request.method === "GET") {
        const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
        const genreId = url.searchParams.get("genreId") || "all";
        const companyId = (url.searchParams.get("companyId") || "").trim();
        const mode = url.searchParams.get("mode") || "trend";
        const sortBy = url.searchParams.get("sort") || "pop_desc";
        const page = Math.max(1, Math.min(500, parseInt(url.searchParams.get("page") || "1", 10) || 1));
        const bypass = url.searchParams.get("bypass") === "1";

        const baseEffectiveSettings = bypass
          ? { ...settings, filtersActive: false, showUnreleased: true, onlyVipStreams: false }
          : { ...settings, onlyVipStreams: Boolean(hasVipStreamAccess && settings?.onlyVipStreams) };
        const effectiveSettings = companyId ? { ...baseEffectiveSettings, explicitCompanyId: companyId } : baseEffectiveSettings;

        // Cloudflare Edge Cache für ALLE Nutzer (auch eingeloggte Telegram-Nutzer!) über Filter-Hash + VIP-Bit.
        // Im Edge Cache liegt ausschließlich das nutzerunabhängige Katalog-Objekt (keine savedKeys/chatId/persönliche Settings).
        const skipSavedDiscover = page > 1 || url.searchParams.get("skipSaved") === "1";
        const skipSettingsDiscover = page > 1 || (url.searchParams.get("skipSettings") === "1" && (hasClientHeaderSettings || !auth.isAuthenticated));
        const skipMetaDiscover = page > 1 || url.searchParams.get("skipMeta") === "1";
        const isPublicGuestResponse = !auth.isAuthenticated && !clientHeaderSettings && mode !== "random";
        const canDirectPassThroughEdge =
          page > 1 ||
          (page === 1 && skipMetaDiscover && (skipSavedDiscover || !auth.isAuthenticated) && skipSettingsDiscover);

        const canEdgeCacheDiscover = mode !== "random";
        const edgeCache = (canEdgeCacheDiscover && typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const filterHash = canEdgeCacheDiscover ? buildCatalogEdgeFilterHash(effectiveSettings, hasVipStreamAccess) : "";
        const discoverCacheKey = edgeCache
          ? new Request(
              `${url.origin}/__edge_cache/api/tma/discover/v2?type=${typeCode}&genreId=${encodeURIComponent(genreId)}&companyId=${encodeURIComponent(companyId)}&mode=${encodeURIComponent(mode)}&sort=${encodeURIComponent(sortBy)}&page=${page}&bypass=${bypass ? 1 : 0}&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(filterHash)}`,
              { method: "GET" }
            )
          : null;

        let catalogPayload = null;
        let edgeCacheHit = false;
        if (edgeCache && discoverCacheKey) {
          try {
            const cachedDiscoverRes = await edgeCache.match(discoverCacheKey);
            if (cachedDiscoverRes && cachedDiscoverRes.ok) {
              if (canDirectPassThroughEdge) {
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
                return new Response(cachedDiscoverRes.body, {
                  status: 200,
                  headers: {
                    ...corsHeaders,
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": isPublicGuestResponse ? "public, max-age=300" : "private, no-store",
                    "X-Discover-Edge-Cache": "HIT"
                  }
                });
              }
              const parsedCatalog = await cachedDiscoverRes.json().catch(() => null);
              if (parsedCatalog && Array.isArray(parsedCatalog.items)) {
                catalogPayload = parsedCatalog;
                edgeCacheHit = true;
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              }
            } else if (cachedDiscoverRes) {
              cancelResponseBody(cachedDiscoverRes);
            }
          } catch (_e) {}
        }

        let preSerializedCatalogJson = null;
        if (!catalogPayload) {
          const lookahead = await fetchFilteredDiscoverWithLookahead(
            env,
            typeCode,
            genreId,
            mode === "random" ? "pop" : mode,
            page,
            sortBy,
            effectiveSettings,
            18,
            bypass
          );
          let visibleItems = lookahead.items || [];
          visibleItems = await applyVipStreamsOnlyFilterIfActive(env, visibleItems, typeCode, effectiveSettings, hasVipStreamAccess);
          let items = mode === "random" && visibleItems.length > 0
            ? [visibleItems[Math.floor(Math.random() * visibleItems.length)]]
            : visibleItems;

          const heroHighlights = (page === 1 && mode !== "random" && Array.isArray(lookahead.heroHighlights))
            ? lookahead.heroHighlights
            : [];

          // Seite 1: Gecachte ClearLogos, Beschreibungen & Bot-Username parallel aus RAM + D1-Batch anreichern; max. 3 fehlende Overviews per TMDb
          let resolvedBotUsername = "";
          const needDiscoverBotUsername = !(skipMetaDiscover && (!edgeCache || !discoverCacheKey));
          if (page === 1 && Array.isArray(items) && items.length > 0) {
            const topCandidates = items.slice(0, 14);
            const logoLookupList = heroHighlights.length > 0
              ? [...topCandidates, ...heroHighlights.filter(h => h && h.id && !topCandidates.some(t => t && Number(t.id) === Number(h.id)))]
              : topCandidates;
            const missingOvCandidates = topCandidates.filter(it => it && it.id && (!it.overview || !String(it.overview).trim()));
            const [d1LogosMap, d1MetaMap, botUserParallel] = await Promise.all([
              typeof getClearLogosBatchFromD1 === "function"
                ? getClearLogosBatchFromD1(env, logoLookupList, typeCode).catch(() => new Map())
                : Promise.resolve(new Map()),
              (missingOvCandidates.length > 0 && typeof getMediaMetaBatchFromD1 === "function")
                ? getMediaMetaBatchFromD1(env, missingOvCandidates, typeCode).catch(() => new Map())
                : Promise.resolve(new Map()),
              needDiscoverBotUsername ? tgApi(env).getBotUsername(env).catch(() => "") : Promise.resolve("")
            ]);
            resolvedBotUsername = botUserParallel || "";
            for (const it of logoLookupList) {
              if (!it || !it.id) continue;
              const isSer = it.media_type === "tv" || typeCode === "s";
              const k = `${isSer ? "s" : "m"}_${Number(it.id)}`;
              if (!it.logo_path && d1LogosMap.has(k) && d1LogosMap.get(k)) {
                it.logo_path = d1LogosMap.get(k);
              }
              if ((!it.overview || !String(it.overview).trim()) && d1MetaMap.has(k)) {
                const cachedDet = d1MetaMap.get(k);
                if (cachedDet?.overview && String(cachedDet.overview).trim() && cachedDet.overview !== "Keine Beschreibung verfügbar.") {
                  it.overview = String(cachedDet.overview).trim();
                }
              }
            }
            const stillMissingOv = topCandidates
              .filter(it => it && it.id && (!it.overview || !String(it.overview).trim()))
              .slice(0, 3);
            if (stillMissingOv.length > 0 && hasSubrequestBudget(30)) {
              await Promise.race([
                Promise.all(stillMissingOv.map(async (it) => {
                  if (!hasSubrequestBudget(34)) return;
                  try {
                    const isSer = it.media_type === "tv" || typeCode === "s";
                    const det = isSer ? await fetchSeriesDetails(env, it.id) : await fetchMovieDetails(env, it.id);
                    if (det && det.overview && String(det.overview).trim() && det.overview !== "Keine Beschreibung verfügbar.") {
                      it.overview = String(det.overview).trim();
                    }
                  } catch (_e) {}
                })),
                new Promise(resolve => setTimeout(resolve, 900))
              ]);
            }
          } else if (page === 1 && needDiscoverBotUsername) {
            resolvedBotUsername = await tgApi(env).getBotUsername(env).catch(() => "");
          }

          const rawTotalPages = mode === "random" ? 1 : Math.max(1, Number(lookahead.total_pages || 1));
          const hasMoreAfterFilter = mode !== "random" && Boolean(lookahead.hasMore) && items.length > 0 && page < rawTotalPages;
          const totalPages = hasMoreAfterFilter ? rawTotalPages : page;
          const hasMore = Boolean(hasMoreAfterFilter && page < totalPages);
          const totalResults = mode === "random"
            ? items.length
            : Math.max(items.length, Number(lookahead.total_results || items.length));

          catalogPayload = {
            ok: true,
            ...(page === 1 ? { botUsername: resolvedBotUsername || "", savedSkipped: true, settingsSkipped: true } : {}),
            typeCode,
            genreId,
            mode,
            sortBy,
            page,
            totalPages,
            totalResults,
            hasMore,
            rawCount: lookahead.rawCount || items.length,
            filteredOutCount: lookahead.filteredOutCount || 0,
            items,
            ...(heroHighlights.length >= 2 ? { heroHighlights } : {})
          };

          // Nur valide Katalog-Ergebnisse (nicht bei temporärem TMDb-Ausfall mit 0 Roh-Treffern) für 5 Min. im Edge Cache speichern
          if (edgeCache && discoverCacheKey && (catalogPayload.items.length > 0 || catalogPayload.rawCount > 0)) {
            preSerializedCatalogJson = JSON.stringify(catalogPayload);
            const edgeEntryRes = new Response(preSerializedCatalogJson, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=300"
              }
            });
            scheduleEdgeCachePut(edgeCache, discoverCacheKey, edgeEntryRes);
          }
        }

        // Direct Pass-Through auch bei frischem Cache-Miss, wenn keine nutzer- oder meta-spezifischen Felder ergänzt werden müssen
        if (canDirectPassThroughEdge) {
          return new Response(preSerializedCatalogJson || JSON.stringify(catalogPayload), {
            status: 200,
            headers: {
              ...corsHeaders,
              "Cache-Control": isPublicGuestResponse ? "public, max-age=300" : "private, no-store",
              "X-Discover-Edge-Cache": edgeCacheHit ? "HIT" : "MISS"
            }
          });
        }

        // Seite 1 mit nutzerspezifischen Daten (savedKeys / settings) oder initialer Genre-Metadaten-Hydration
        const [botUsername, savedList] = await Promise.all([
          catalogPayload.botUsername ? Promise.resolve(catalogPayload.botUsername) : tgApi(env).getBotUsername(env),
          (auth.isAuthenticated && !skipSavedDiscover) ? getSavedList(env, chatId) : Promise.resolve(null)
        ]);
        let savedKeys = null;
        if (Array.isArray(savedList)) {
          savedKeys = [];
          for (const i of savedList) {
            if (!i) continue;
            if ((i.contentType === "movie" || i.contentType === "series") && i.tmdbId) {
              savedKeys.push((i.contentType === "series" ? "s_" : "m_") + i.tmdbId);
            } else if (i.contentType === "episode" && i.seriesId != null && i.seasonNumber != null && i.episodeNumber != null) {
              savedKeys.push(`ep_${i.seriesId}_${Number(i.seasonNumber)}_${Number(i.episodeNumber)}`);
            }
          }
        }
        const responseBody = {
          ok: true,
          botUsername,
          ...(savedKeys !== null ? { savedKeys } : { savedSkipped: true }),
          typeCode,
          genreId,
          mode,
          sortBy,
          page,
          totalPages: catalogPayload.totalPages,
          totalResults: catalogPayload.totalResults,
          hasMore: catalogPayload.hasMore,
          rawCount: catalogPayload.rawCount,
          filteredOutCount: catalogPayload.filteredOutCount,
          ...(!skipMetaDiscover ? { genres: typeCode === "m" ? MOVIE_GENRES : SERIES_GENRES, genreEmojis: GENRE_EMOJIS } : {}),
          ...(!skipSettingsDiscover ? { settings: sanitizeSettingsForClient(settings) } : { settingsSkipped: true }),
          items: catalogPayload.items,
          ...(Array.isArray(catalogPayload.heroHighlights) && catalogPayload.heroHighlights.length >= 2 ? { heroHighlights: catalogPayload.heroHighlights } : {})
        };

        return new Response(JSON.stringify(responseBody), {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": isPublicGuestResponse ? "public, max-age=300" : "private, no-store",
            "X-Discover-Edge-Cache": edgeCacheHit ? "HIT" : "MISS"
          }
        });
      }

      if (path === "/api/tma/collections" && request.method === "GET") {
        const colId = String(url.searchParams.get("id") || "").trim();
        const q = (url.searchParams.get("q") || "").trim();
        const sortBy = url.searchParams.get("sort") || "year_asc";
        const forceRefresh = url.searchParams.get("refresh") === "1" && Boolean(auth.user?.isAdmin);
        const edgeCacheCol = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;

        if (colId) {
          if (!/^\d+$/.test(colId)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Filmreihen-ID" }), { status: 400, headers: corsHeaders });
          }
          const colFilterHash = buildCatalogEdgeFilterHash(settings, hasVipStreamAccess);
          const colCacheKey = edgeCacheCol
            ? new Request(
                `${url.origin}/__edge_cache/api/tma/collections/id/v1?id=${encodeURIComponent(colId)}&sort=${encodeURIComponent(sortBy)}&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(colFilterHash)}`,
                { method: "GET" }
              )
            : null;
          if (edgeCacheCol && colCacheKey && !forceRefresh) {
            try {
              const cachedColRes = await edgeCacheCol.match(colCacheKey);
              if (cachedColRes && cachedColRes.ok) {
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
                return new Response(cachedColRes.body, {
                  status: 200,
                  headers: {
                    ...corsHeaders,
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
                    "X-Edge-Cache": "HIT"
                  }
                });
              } else if (cachedColRes) {
                cancelResponseBody(cachedColRes);
              }
            } catch (_e) {}
          }

          const col = await fetchCollectionDetails(env, colId);
          if (!col) return new Response(JSON.stringify({ ok: false, error: "Filmreihe nicht gefunden" }), { status: 404, headers: corsHeaders });
          const rawParts = (col.parts || []).map(p => ({ ...p, media_type: "movie" }));
          let { visibleItems } = await filterAndSortMediaList(env, rawParts, settings, sortBy);
          visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, "m", hasVipStreamAccess);
          const colBodyStr = JSON.stringify({
            ok: true,
            id: col.id,
            name: col.name,
            overview: col.overview,
            items: visibleItems
          });
          if (edgeCacheCol && colCacheKey && rawParts.length > 0) {
            const edgeEntry = new Response(colBodyStr, {
              status: 200,
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" }
            });
            scheduleEdgeCachePut(edgeCacheCol, colCacheKey, edgeEntry);
          }
          return new Response(colBodyStr, {
            status: 200,
            headers: {
              ...corsHeaders,
              "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
              "X-Edge-Cache": "MISS"
            }
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          collections: FEATURED_COLLECTIONS
        }), { status: 200, headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" } });
      }

      if (path === "/api/tma/universes" && request.method === "GET") {
        const uniId = url.searchParams.get("id");
        const uniCfg = uniId ? CINEMATIC_UNIVERSES.find(u => u.id === uniId) : null;
        const sortBy = url.searchParams.get("sort") || (uniCfg && uniCfg.defaultSort) || "year_asc";
        const forceRefresh = url.searchParams.get("refresh") === "1" && Boolean(auth.user?.isAdmin);
        const edgeCacheUni = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;

        if (uniId) {
          const uniFilterHash = buildCatalogEdgeFilterHash(settings, hasVipStreamAccess);
          const uniCacheKey = edgeCacheUni
            ? new Request(
                `${url.origin}/__edge_cache/api/tma/universes/id/v3?id=${encodeURIComponent(uniId)}&sort=${encodeURIComponent(sortBy)}&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(uniFilterHash)}`,
                { method: "GET" }
              )
            : null;
          if (edgeCacheUni && uniCacheKey && !forceRefresh) {
            try {
              const cachedUniRes = await edgeCacheUni.match(uniCacheKey);
              if (cachedUniRes && cachedUniRes.ok) {
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
                return new Response(cachedUniRes.body, {
                  status: 200,
                  headers: {
                    ...corsHeaders,
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
                    "X-Edge-Cache": "HIT"
                  }
                });
              } else if (cachedUniRes) {
                cancelResponseBody(cachedUniRes);
              }
            } catch (_e) {}
          }

          const uni = await fetchUniverseDetails(env, uniId);
          if (!uni) return new Response(JSON.stringify({ ok: false, error: "Filmuniversum nicht gefunden" }), { status: 404, headers: corsHeaders });
          const rawUniParts = uni.parts || [];
          let { visibleItems } = await filterAndSortMediaList(env, rawUniParts, settings, sortBy);
          visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, "m", hasVipStreamAccess);
          const uniBodyStr = JSON.stringify({
            ok: true,
            id: uni.id,
            category: uni.category || (uniCfg && uniCfg.category) || "universe",
            defaultSort: uni.defaultSort || (uniCfg && uniCfg.defaultSort) || "year_asc",
            name: uni.name,
            icon: uni.icon,
            description: uni.desc,
            items: visibleItems
          });
          if (edgeCacheUni && uniCacheKey && rawUniParts.length > 0) {
            const edgeUniEntry = new Response(uniBodyStr, {
              status: 200,
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" }
            });
            scheduleEdgeCachePut(edgeCacheUni, uniCacheKey, edgeUniEntry);
          }
          return new Response(uniBodyStr, {
            status: 200,
            headers: {
              ...corsHeaders,
              "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
              "X-Edge-Cache": "MISS"
            }
          });
        }
        return new Response(JSON.stringify({
          ok: true,
          universes: CINEMATIC_UNIVERSES
        }), { status: 200, headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" } });
      }

      if (path === "/api/tma/search" && request.method === "GET") {
        const q = (url.searchParams.get("q") || "").trim();
        const scope = (url.searchParams.get("scope") || "all").trim();
        const personIdParam = (url.searchParams.get("personId") || "").trim();
        const sortBy = url.searchParams.get("sort") || "pop_desc";
        const page = Math.max(1, Math.min(500, parseInt(url.searchParams.get("page") || "1", 10) || 1));
        const bypass = url.searchParams.get("bypass") === "1";
        const effectiveSettings = bypass ? { ...settings, filtersActive: false, showUnreleased: true, onlyVipStreams: false } : settings;

        const edgeCacheSearch = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const searchFilterHash = buildCatalogEdgeFilterHash(effectiveSettings, hasVipStreamAccess);

        if (personIdParam) {
          if (!/^\d+$/.test(personIdParam)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültige Personen-ID" }), { status: 400, headers: corsHeaders });
          }
          const personCacheKey = edgeCacheSearch
            ? new Request(
                `${url.origin}/__edge_cache/api/tma/search/person/v1?personId=${encodeURIComponent(personIdParam)}&sort=${encodeURIComponent(sortBy)}&bypass=${bypass ? 1 : 0}&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(searchFilterHash)}`,
                { method: "GET" }
              )
            : null;
          if (edgeCacheSearch && personCacheKey) {
            try {
              const cachedPersonRes = await edgeCacheSearch.match(personCacheKey);
              if (cachedPersonRes && cachedPersonRes.ok) {
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
                return new Response(cachedPersonRes.body, {
                  status: 200,
                  headers: {
                    ...corsHeaders,
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
                    "X-Edge-Cache": "HIT"
                  }
                });
              } else if (cachedPersonRes) {
                cancelResponseBody(cachedPersonRes);
              }
            } catch (_e) {}
          }
          const personSearchRate = checkInMemoryIpRateLimit(searchMissIpRateMap, request, 45, 60000);
          if (personSearchRate.blocked) {
            return buildRateLimit429Response(corsHeaders, personSearchRate.waitSec, "Zu viele Suchanfragen. Bitte kurz warten.");
          }
          const pData = await fetchPersonDetails(env, personIdParam);
          const rawCredits = pData?.credits || [];
          let { visibleItems } = await filterAndSortMediaList(env, rawCredits, effectiveSettings, sortBy, true);
          visibleItems = await applyVipStreamsOnlyFilterIfActive(env, visibleItems, "m", effectiveSettings, hasVipStreamAccess, { allowPad: false });
          const personBodyStr = JSON.stringify({
            ok: true,
            query: pData?.name || q,
            personId: personIdParam,
            personName: pData?.name || q,
            page: 1,
            totalPages: 1,
            totalResults: visibleItems.length,
            hasMore: false,
            rawCount: rawCredits.length,
            filteredOutCount: Math.max(0, rawCredits.length - visibleItems.length),
            items: visibleItems,
            collections: [],
            universes: [],
            persons: pData ? [{
              id: pData.id,
              name: pData.name,
              known_for: pData.known_for,
              profile_path: pData.profile_path || "",
              biography: pData.biography || "",
              birthday: pData.birthday || "",
              place_of_birth: pData.place_of_birth || ""
            }] : []
          });
          if (edgeCacheSearch && personCacheKey && pData) {
            const edgePersonEntry = new Response(personBodyStr, {
              status: 200,
              headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=900" }
            });
            scheduleEdgeCachePut(edgeCacheSearch, personCacheKey, edgePersonEntry);
          }
          return new Response(personBodyStr, {
            status: 200,
            headers: {
              ...corsHeaders,
              "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
              "X-Edge-Cache": "MISS"
            }
          });
        }

        if (!q) {
          return new Response(JSON.stringify({
            ok: true,
            query: "",
            page: 1,
            totalPages: 1,
            totalResults: 0,
            hasMore: false,
            rawCount: 0,
            filteredOutCount: 0,
            items: [],
            collections: [],
            universes: [],
            persons: []
          }), { status: 200, headers: corsHeaders });
        }

        const qLow = q.toLowerCase();
        const searchCacheKey = edgeCacheSearch
          ? new Request(
              `${url.origin}/__edge_cache/api/tma/search/v1?q=${encodeURIComponent(qLow)}&scope=${encodeURIComponent(scope)}&sort=${encodeURIComponent(sortBy)}&page=${page}&bypass=${bypass ? 1 : 0}&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(searchFilterHash)}`,
              { method: "GET" }
            )
          : null;
        if (edgeCacheSearch && searchCacheKey) {
          try {
            const cachedSearchRes = await edgeCacheSearch.match(searchCacheKey);
            if (cachedSearchRes && cachedSearchRes.ok) {
              if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              return new Response(cachedSearchRes.body, {
                status: 200,
                headers: {
                  ...corsHeaders,
                  "Content-Type": "application/json; charset=utf-8",
                  "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=180",
                  "X-Edge-Cache": "HIT"
                }
              });
            } else if (cachedSearchRes) {
              cancelResponseBody(cachedSearchRes);
            }
          } catch (_e) {}
        }
        const searchMissRate = checkInMemoryIpRateLimit(searchMissIpRateMap, request, 45, 60000);
        if (searchMissRate.blocked) {
          return buildRateLimit429Response(corsHeaders, searchMissRate.waitSec, "Zu viele Suchanfragen. Bitte kurz warten.");
        }
        const strippedQueryForEntities = q.replace(/\(\s*(?:19\d{2}|20[0-3]\d)\s*\)/g, "").trim() || q;
        const qEntityLow = strippedQueryForEntities.toLowerCase();

        // 1. Passende Filmuniversen & Themenwelten (inkl. Weihnachtsfilme & Aliases) lokal erkennen
        const matchedUniverses = CINEMATIC_UNIVERSES.filter(u =>
          u.name.toLowerCase().includes(qEntityLow) ||
          u.id.toLowerCase().includes(qEntityLow) ||
          (String(u.description || u.desc || "").toLowerCase().includes(qEntityLow)) ||
          (Array.isArray(u.aliases) && u.aliases.some(a => String(a).toLowerCase().includes(qEntityLow) || qEntityLow.includes(String(a).toLowerCase())))
        ).slice(0, 6);

        // 2. Passende Filmreihen, Personen & Filmstudios nur für den angeforderten Scope abrufen (spart bis zu 3 TMDb-Subrequests!)
        const needMainTmdbSearch = scope === "all" || scope === "movie" || scope === "series" || page > 1;
        const needColSearch = page === 1 && (scope === "all" || scope === "collection") && hasSubrequestBudget(28);
        const needPersonSearch = page === 1 && (scope === "all" || scope === "person") && hasSubrequestBudget(28);
        const needCompanySearch = page === 1 && (scope === "all" || scope === "studio") && hasSubrequestBudget(28);
        const [searchData, colSearchData, multiRes, companyRes] = await Promise.all([
          needMainTmdbSearch ? searchTMDBPage(env, q, effectiveSettings, page, sortBy, bypass) : Promise.resolve(null),
          needColSearch ? searchCollectionsTMDB(env, strippedQueryForEntities, 1).catch(() => null) : Promise.resolve(null),
          needPersonSearch ? cachedExternalFetchJson(
            `https://api.themoviedb.org/3/search/person?query=${encodeURIComponent(strippedQueryForEntities)}&language=de-DE&page=1`,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3200
          ).catch(() => null) : Promise.resolve(null),
          needCompanySearch ? cachedExternalFetchJson(
            `https://api.themoviedb.org/3/search/company?query=${encodeURIComponent(strippedQueryForEntities)}&page=1`,
            { headers: { accept: "application/json", Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}` } },
            3200
          ).catch(() => null) : Promise.resolve(null)
        ]);

        const localFeaturedCols = page === 1 ? FEATURED_COLLECTIONS.filter(c => c.name.toLowerCase().includes(qEntityLow)) : [];
        const tmdbCols = (colSearchData?.results || []).map(c => ({ id: c.id, name: c.name, poster_path: c.poster_path }));
        const seenColIds = new Set();
        const matchedCollections = [];
        for (const c of [...localFeaturedCols, ...tmdbCols]) {
          if (!c || !c.id || seenColIds.has(Number(c.id))) continue;
          seenColIds.add(Number(c.id));
          matchedCollections.push({ id: c.id, name: c.name, icon: c.icon || "🍿" });
          if (matchedCollections.length >= 8) break;
        }

        const matchedPersons = (multiRes?.results || []).slice(0, 6).map(p => ({
          id: p.id,
          name: p.name,
          known_for: p.known_for_department || "",
          profile_path: p.profile_path || null
        }));

        const matchedStudios = [];
        const seenCompanyIds = new Set();
        if (page === 1) {
          for (const st of STUDIO_OPTIONS) {
            if (st.label.toLowerCase().includes(qEntityLow) || st.match.some(m => m.includes(qEntityLow) || qEntityLow.includes(m))) {
              const primaryCid = st.companyIds[0];
              if (primaryCid && !seenCompanyIds.has(Number(primaryCid))) {
                seenCompanyIds.add(Number(primaryCid));
                matchedStudios.push({
                  id: primaryCid,
                  companyIds: st.companyIds.join("|"),
                  name: st.label,
                  icon: st.icon || "🏢",
                  presetStudioId: st.id
                });
              }
            }
          }
          for (const comp of (companyRes?.results || [])) {
            if (!comp || !comp.id || seenCompanyIds.has(Number(comp.id))) continue;
            seenCompanyIds.add(Number(comp.id));
            matchedStudios.push({
              id: comp.id,
              companyIds: String(comp.id),
              name: comp.name,
              icon: "🏢",
              presetStudioId: null
            });
            if (matchedStudios.length >= 6) break;
          }
        }

        let visibleItems = (searchData?.allFilteredResults || searchData?.results || []).slice(0, 20);
        let rawCount = searchData?.rawUnfilteredCount || visibleItems.length;
        let isPersonOrColFallback = false;

        // Wenn nach Person, Filmreihe oder Filmstudio (z.B. "Blueprint Pictures") gesucht wurde:
        if (page === 1 && (scope === "person" || (visibleItems.length === 0 && matchedPersons.length > 0)) && matchedPersons[0]?.id) {
          const pDetails = await fetchPersonDetails(env, matchedPersons[0].id);
          if (pDetails && Array.isArray(pDetails.credits) && pDetails.credits.length > 0) {
            const filteredCredits = await filterAndSortMediaList(env, pDetails.credits, effectiveSettings, sortBy, true);
            visibleItems = filteredCredits.visibleItems;
            rawCount = pDetails.credits.length;
            isPersonOrColFallback = true;
          }
        } else if (page === 1 && scope === "collection" && matchedCollections[0]?.id) {
          const colDetails = await fetchCollectionDetails(env, matchedCollections[0].id);
          if (colDetails && Array.isArray(colDetails.parts)) {
            const rawParts = colDetails.parts.map(p => ({ ...p, media_type: "movie" }));
            const filteredParts = await filterAndSortMediaList(env, rawParts, effectiveSettings, sortBy, true);
            visibleItems = filteredParts.visibleItems;
            rawCount = rawParts.length;
            isPersonOrColFallback = true;
          }
        } else if (page === 1 && (scope === "studio" || (visibleItems.length === 0 && matchedStudios.length > 0)) && matchedStudios[0]?.id) {
          const targetCompanyParam = matchedStudios[0].companyIds || String(matchedStudios[0].id);
          const studioSettings = { ...effectiveSettings, explicitCompanyId: targetCompanyParam };
          const [stMovies, stSeries] = await Promise.all([
            fetchGenreBrowsePage(env, "m", "all", "pop", 1, studioSettings, sortBy).catch(() => null),
            fetchGenreBrowsePage(env, "s", "all", "pop", 1, studioSettings, sortBy).catch(() => null)
          ]);
          const combinedStudioItems = [
            ...((stMovies && stMovies.results) || []),
            ...((stSeries && stSeries.results) || [])
          ];
          if (combinedStudioItems.length > 0) {
            const filteredStudio = await filterAndSortMediaList(env, combinedStudioItems, effectiveSettings, sortBy, true);
            visibleItems = filteredStudio.visibleItems.slice(0, 20);
            rawCount = combinedStudioItems.length;
            isPersonOrColFallback = true;
          }
        } else if (scope === "movie") {
          visibleItems = visibleItems.filter(i => i.media_type === "movie");
        } else if (scope === "series") {
          visibleItems = visibleItems.filter(i => i.media_type === "tv");
        }

        // VIP-Filter & gecachte Hero-ClearLogos (Seite 1) parallel aus D1 abrufen (spart 1 D1-Roundtrip)
        const shouldPrefetchSearchLogos = page === 1 && Array.isArray(visibleItems) && visibleItems.length >= 2 && typeof getClearLogosBatchFromD1 === "function";
        const logoPrefetchSlice = shouldPrefetchSearchLogos
          ? visibleItems.slice(0, (hasVipStreamAccess && effectiveSettings?.onlyVipStreams) ? 12 : 6)
          : [];
        const [vipFilteredItems, sLogosMap] = await Promise.all([
          applyVipStreamsOnlyFilterIfActive(env, visibleItems, "m", effectiveSettings, hasVipStreamAccess, { allowPad: false }),
          shouldPrefetchSearchLogos
            ? getClearLogosBatchFromD1(env, logoPrefetchSlice, "m").catch(() => new Map())
            : Promise.resolve(null)
        ]);
        visibleItems = vipFilteredItems;

        if (sLogosMap && Array.isArray(visibleItems) && visibleItems.length >= 2) {
          const searchHeroSlice = visibleItems.slice(0, 6);
          for (const it of searchHeroSlice) {
            if (!it || !it.id || it.logo_path) continue;
            const k = `${it.media_type === "tv" ? "s" : "m"}_${Number(it.id)}`;
            if (sLogosMap.has(k) && sLogosMap.get(k)) {
              it.logo_path = sLogosMap.get(k);
            }
          }
        }

        const rawTotalPages = isPersonOrColFallback ? 1 : Math.max(1, Number(searchData?.total_pages || 1));
        const hasMoreAfterFilter = !isPersonOrColFallback && visibleItems.length > 0 && page < rawTotalPages;
        const totalPages = hasMoreAfterFilter ? rawTotalPages : page;
        const hasMore = Boolean(hasMoreAfterFilter && page < totalPages);
        const totalResults = isPersonOrColFallback
          ? visibleItems.length
          : Math.max(visibleItems.length, Number(searchData?.total_results || visibleItems.length));

        const searchBodyStr = JSON.stringify({
          ok: true,
          query: q,
          scope,
          page,
          totalPages,
          totalResults,
          hasMore,
          rawCount,
          filteredOutCount: searchData?.filteredOutBySettings ? rawCount : 0,
          items: visibleItems,
          collections: matchedCollections,
          universes: page === 1 ? matchedUniverses : [],
          persons: matchedPersons,
          studios: matchedStudios
        });
        if (edgeCacheSearch && searchCacheKey && (visibleItems.length > 0 || matchedCollections.length > 0 || matchedPersons.length > 0 || matchedStudios.length > 0)) {
          const edgeSearchEntry = new Response(searchBodyStr, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" }
          });
          scheduleEdgeCachePut(edgeCacheSearch, searchCacheKey, edgeSearchEntry);
        }
        return new Response(searchBodyStr, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=180",
            "X-Edge-Cache": "MISS"
          }
        });
      }

      if (path === "/api/tma/details" && request.method === "GET") {
        const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
        const id = String(url.searchParams.get("id") || "").trim();
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const skipSavedRead = url.searchParams.get("skipSaved") === "1";
        if (!/^\d+$/.test(id)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Medien-ID." }), { status: 400, headers: corsHeaders });
        }
        const isMovie = typeCode === "m";
        const isAdminUser = Boolean(auth.user?.isAdmin);
        const canSeeStreams = Boolean(hasVipStreamAccess || isAdminUser);

        // Cloudflare Edge Cache für die schwere, nutzerunabhängige TMDb+Trailer+ClearLogo-Basis (30 Min. TTL).
        // Spart TMDb-Details, ClearLogo-Abrufe, YouTube-oEmbed & KinoCheck über alle Nutzer hinweg;
        // VIP-Streams & Merkliste (isSaved) werden pro Request frisch aus D1/KV darübergelegt!
        const edgeCacheDet = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const canUseStdDetailsZeroCopy = !canSeeStreams && (skipSavedRead || !auth.isAuthenticated);
        const detStdCacheKey = (edgeCacheDet && canUseStdDetailsZeroCopy)
          ? new Request(`${url.origin}/__edge_cache/api/tma/details/std/v2?type=${typeCode}&id=${encodeURIComponent(id)}`, { method: "GET" })
          : null;
        if (edgeCacheDet && detStdCacheKey && !forceRefresh) {
          try {
            const cachedStdDetRes = await edgeCacheDet.match(detStdCacheKey);
            if (cachedStdDetRes && cachedStdDetRes.ok) {
              if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              return new Response(cachedStdDetRes.body, {
                status: 200,
                headers: {
                  ...corsHeaders,
                  "Cache-Control": auth.isAuthenticated ? "private, no-store" : "public, max-age=300",
                  "X-Details-Base-Cache": "HIT-ZC"
                }
              });
            } else if (cachedStdDetRes) {
              cancelResponseBody(cachedStdDetRes);
            }
          } catch (_e) {}
        }
        const detBaseCacheKey = edgeCacheDet
          ? new Request(`${url.origin}/__edge_cache/api/tma/details/base/v2?type=${typeCode}&id=${encodeURIComponent(id)}`, { method: "GET" })
          : null;

        let detailsBase = null;
        let detailsEdgeHit = false;
        if (edgeCacheDet && detBaseCacheKey && !forceRefresh) {
          try {
            const cachedBaseRes = await edgeCacheDet.match(detBaseCacheKey);
            if (cachedBaseRes && cachedBaseRes.ok) {
              const parsedBase = await cachedBaseRes.json().catch(() => null);
              if (parsedBase && parsedBase.id) {
                detailsBase = parsedBase;
                detailsEdgeHit = true;
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              }
            } else if (cachedBaseRes) {
              cancelResponseBody(cachedBaseRes);
            }
          } catch (_e) {}
        }

        // Serien-D1-Abfrage dedupliziert + 45s Isolate-RAM-Cache: spart doppelten episode_files-Read (Streams + Archive in 1 Abfrage!)
        const extractSeriesDownloadsFromRows = (rows, extraDownloads = null) => {
          const dedupMap = new Map();
          const addArchRow = (item) => {
            if (!item) return;
            const fid = String(item.telegram_file_id || item.file_id || "").trim();
            if (!fid) return;
            const archMeta = typeof detectArchiveCodecAndPart === "function"
              ? detectArchiveCodecAndPart(item.raw_filename || item.file_name || "", item.raw_caption || "")
              : null;
            const pNum = Number(item.part_number || item.partNumber || archMeta?.partNumber || 1) || 1;
            const key = `${Number(item.season_number || 0)}_${Number(item.episode_number || 0)}_${pNum}_${fid}`;
            if (!dedupMap.has(key)) {
              dedupMap.set(key, {
                ...item,
                telegram_file_id: fid,
                type: "archive",
                isDownloadOnly: true,
                is_download_only: 1,
                codec: (item.codec && item.codec !== "ARCHIVE") ? item.codec : (archMeta?.codec || "RAR"),
                part: item.part || archMeta?.partLabel || (pNum > 1 ? `RAR-PART${pNum}` : "RAR"),
                part_number: pNum
              });
            }
          };
          if (Array.isArray(extraDownloads)) {
            for (const d of extraDownloads) addArchRow(d);
          }
          if (Array.isArray(rows)) {
            for (const r of rows) {
              if (!r) continue;
              if (Number(r.is_download_only || 0) === 1 || r.isDownloadOnly || r.codec === "ARCHIVE" || Number(r.is_bonus || 0) === 2) {
                addArchRow(r);
              }
            }
          }
          return Array.from(dedupMap.values()).sort((a, b) =>
            (Number(a.season_number || 0) - Number(b.season_number || 0)) ||
            (Number(a.episode_number || 0) - Number(b.episode_number || 0)) ||
            (Number(a.part_number || 1) - Number(b.part_number || 1)) ||
            String(a.raw_filename || "").localeCompare(String(b.raw_filename || ""), "de", { numeric: true })
          );
        };
        const fetchSeriesEpisodeFilesOnce = async (targetSeriesId) => {
          if (isMovie || !canSeeStreams || !targetSeriesId) return [];
          const allEpCacheKey = `d1_all_ep_files_${targetSeriesId}`;
          if (!forceRefresh && memoryFallback) {
            const cachedPack = memoryFallback.get(allEpCacheKey);
            if (cachedPack && Array.isArray(cachedPack.rows) && (Date.now() - Number(cachedPack.ts || 0)) < 45000) {
              return cachedPack.rows;
            }
          }
          const db = await ensureD1Schema(env);
          if (db) {
            try {
              const epFilesRes = await db
                .prepare("SELECT id, series_id, season_number, episode_number, telegram_file_id, telegram_unique_id, file_fingerprint, quality, codec, part, part_number, is_download_only, is_bonus, tags, version_label, file_size, raw_filename, raw_caption, message_link, updated_at FROM episode_files WHERE series_id = ?1 ORDER BY season_number ASC, episode_number ASC")
                .bind(targetSeriesId)
                .all();
              const enrichedRows = Array.isArray(epFilesRes?.results) && epFilesRes.results.length > 0
                ? epFilesRes.results.map(enrichStreamFileRowMeta)
                : [];
              if (memoryFallback) {
                const nowWarmTs = Date.now();
                memoryFallback.set(allEpCacheKey, { ts: nowWarmTs, rows: enrichedRows });
                // Staffel- & Download-RAM-Cache für direkt folgendes /api/tma/season vorwärmen (spart doppelte D1-Reads)
                const sidNumWarm = Number(targetSeriesId);
                if (sidNumWarm > 0) {
                  memoryFallback.set(`d1_series_downloads_${sidNumWarm}`, extractSeriesDownloadsFromRows(enrichedRows));
                  memoryFallback.set(`d1_series_downloads_ts_${sidNumWarm}`, nowWarmTs);
                  if (enrichedRows.length === 0) {
                    memoryFallback.set(`d1_ep_files_${sidNumWarm}_1`, []);
                    memoryFallback.set(`d1_ep_files_season_ts_${sidNumWarm}_1`, nowWarmTs);
                  } else {
                    const bySeasonWarm = new Map();
                    for (const row of enrichedRows) {
                      const sNumWarm = Math.max(0, Number(row.season_number ?? 1));
                      if (!bySeasonWarm.has(sNumWarm)) bySeasonWarm.set(sNumWarm, []);
                      bySeasonWarm.get(sNumWarm).push(row);
                    }
                    for (const [sNumWarm, sRowsWarm] of bySeasonWarm.entries()) {
                      memoryFallback.set(`d1_ep_files_${sidNumWarm}_${sNumWarm}`, sRowsWarm);
                      memoryFallback.set(`d1_ep_files_season_ts_${sidNumWarm}_${sNumWarm}`, nowWarmTs);
                    }
                  }
                }
              }
              return enrichedRows;
            } catch (_e) {}
          }
          if (memoryFallback) {
            const memCollected = [];
            for (const [k, v] of memoryFallback.entries()) {
              if (k.startsWith(`d1_ep_files_${targetSeriesId}_`) && Array.isArray(v)) {
                memCollected.push(...v.map(enrichStreamFileRowMeta));
              }
            }
            if (memCollected.length > 0) return memCollected;
          }
          return [];
        };

        const splitMovieStreamsAndDownloads = (allMovieRows, extraDownloads = null) => {
          const rowsArr = Array.isArray(allMovieRows) ? allMovieRows : [];
          const downloads = extractSeriesDownloadsFromRows(rowsArr, extraDownloads);
          const streams = rowsArr.filter(r =>
            r &&
            !r.is_download_only &&
            !r.isDownloadOnly &&
            r.codec !== "ARCHIVE" &&
            Number(r.is_bonus || 0) !== 2 &&
            !(typeof isArchiveFilenameOrText === "function" && isArchiveFilenameOrText(r.raw_filename || "", r.raw_caption || ""))
          );
          return { streams, downloads };
        };

        let savedList = [];
        let movieFiles = [];
        let seriesEpisodeFiles = [];
        let mediaDownloads = [];
        let botUsername = "";

        if (detailsBase) {
          // Edge-Cache-Treffer: 0 TMDb/YouTube/KinoCheck/ClearLogo-Subrequests – nur leichte Nutzer-/VIP-Daten nachladen!
          const targetId = detailsBase.id;
          let rawMovieAllRows = [];
          [savedList, rawMovieAllRows, botUsername, seriesEpisodeFiles] = await Promise.all([
            (auth.isAuthenticated && !skipSavedRead) ? getSavedList(env, chatId).catch(() => []) : Promise.resolve([]),
            (isMovie && canSeeStreams) ? getMovieFilesFromD1(env, targetId, true).catch(() => []) : Promise.resolve([]),
            detailsBase.botUsername ? Promise.resolve(detailsBase.botUsername) : tgApi(env).getBotUsername(env).catch(() => ""),
            fetchSeriesEpisodeFilesOnce(targetId)
          ]);
          if (isMovie && canSeeStreams) {
            const split = splitMovieStreamsAndDownloads(rawMovieAllRows);
            movieFiles = split.streams;
            mediaDownloads = split.downloads;
          } else if (!isMovie && canSeeStreams) {
            mediaDownloads = extractSeriesDownloadsFromRows(seriesEpisodeFiles);
          }
        } else {
          let rawMovieAllRows = [];
          const [details, prefetchedSavedList, prefetchedMovieRows, prefetchedBotUsername, prefetchedSeriesEpFiles] = await Promise.all([
            isMovie ? fetchMovieDetails(env, id) : fetchSeriesDetails(env, id),
            (auth.isAuthenticated && !skipSavedRead) ? getSavedList(env, chatId).catch(() => []) : Promise.resolve([]),
            (isMovie && canSeeStreams) ? getMovieFilesFromD1(env, id, true).catch(() => []) : Promise.resolve([]),
            tgApi(env).getBotUsername(env).catch(() => ""),
            fetchSeriesEpisodeFilesOnce(id)
          ]);
          if (!details) {
            return new Response(JSON.stringify({ ok: false, error: "Not found" }), { status: 404, headers: corsHeaders });
          }
          if (typeof enrichMissingMediaCastFromTmdb === "function") {
            await enrichMissingMediaCastFromTmdb(env, typeCode, details).catch(() => null);
          }
          savedList = prefetchedSavedList;
          botUsername = prefetchedBotUsername;
          const idRedirected = String(details.id) !== String(id);
          const title = (details.title || details.name || "Unbekannt").replace(/\s*\(\d{4}\)$/, "");
          const rawDate = details.releaseDate && details.releaseDate !== "Keine Angabe"
            ? details.releaseDate
            : (details.release_date || details.first_air_date || "");
          const year = (rawDate.split("-")[0]) || "K.A.";
          const vote = details.vote_average ? Math.round(details.vote_average * 10) / 10 : "–";
          // Telegraph wird in TMA-Details NICHT synchron erzeugt (spart externe API-Calls & CPU; bereits vorhandene URL wird direkt genutzt).
          const telegraphUrl = details.telegraphUrl || "";
          const rawCandidateKeys = Array.isArray(details.trailerCandidates) && details.trailerCandidates.length > 0
            ? details.trailerCandidates
            : (details.trailerKey ? [details.trailerKey] : []);

          let resolvedLogoPath = "";
          let resolvedTrailersPack = null;
          [rawMovieAllRows, seriesEpisodeFiles, resolvedLogoPath, resolvedTrailersPack] = await Promise.all([
            (idRedirected && isMovie && canSeeStreams)
              ? getMovieFilesFromD1(env, details.id, true).catch(() => [])
              : Promise.resolve(prefetchedMovieRows),
            (idRedirected && !isMovie && canSeeStreams)
              ? fetchSeriesEpisodeFilesOnce(details.id)
              : Promise.resolve(prefetchedSeriesEpFiles),
            resolveMediaClearLogoPath(env, typeCode, details.id, details.logo_path || "").catch(() => details.logo_path || ""),
            typeof resolveTrailerCandidatesWithFallbacks === "function"
              ? resolveTrailerCandidatesWithFallbacks(env, typeCode, details, rawCandidateKeys, details.trailerCandidatesMeta).catch(() => ({ keys: rawCandidateKeys, meta: details.trailerCandidatesMeta || {}, source: rawCandidateKeys.length ? "tmdb" : "none" }))
              : (typeof verifyEmbeddableYoutubeCandidates === "function"
                  ? verifyEmbeddableYoutubeCandidates(rawCandidateKeys).then(keys => ({ keys, meta: details.trailerCandidatesMeta || {}, source: keys.length ? "tmdb" : "none" })).catch(() => ({ keys: rawCandidateKeys, meta: details.trailerCandidatesMeta || {}, source: rawCandidateKeys.length ? "tmdb" : "none" }))
                  : Promise.resolve({ keys: rawCandidateKeys, meta: details.trailerCandidatesMeta || {}, source: rawCandidateKeys.length ? "tmdb" : "none" }))
          ]);
          if (isMovie && canSeeStreams) {
            const split = splitMovieStreamsAndDownloads(rawMovieAllRows, details.downloads);
            movieFiles = split.streams;
            mediaDownloads = split.downloads;
          } else if (!isMovie && canSeeStreams) {
            mediaDownloads = extractSeriesDownloadsFromRows(seriesEpisodeFiles, details.downloads);
          }

          const candidateKeys = Array.isArray(resolvedTrailersPack?.keys) && resolvedTrailersPack.keys.length > 0
            ? resolvedTrailersPack.keys
            : [];
          const trailerSource = String(resolvedTrailersPack?.source || (candidateKeys.length > 0 ? "tmdb" : "none"));
          const ytKey = candidateKeys[0] || "";
          const rawMergedMeta = resolvedTrailersPack?.meta || details.trailerCandidatesMeta;
          const trailerMetaMap = typeof resolveYoutubeTrailerCandidatesMeta === "function"
            ? resolveYoutubeTrailerCandidatesMeta(candidateKeys, rawMergedMeta)
            : {};
          if (ytKey && rawMergedMeta && rawMergedMeta[ytKey]?.source && trailerMetaMap[ytKey]) {
            trailerMetaMap[ytKey].source = rawMergedMeta[ytKey].source;
          }
          const primaryTrailerLang = String(trailerMetaMap[ytKey]?.lang || "").toLowerCase();
          const autoEnableSubtitles = primaryTrailerLang === "en";
          const hasTrailer = Boolean(ytKey);
          const trailers = ytKey ? {
            key: ytKey,
            lang: primaryTrailerLang,
            source: trailerSource,
            candidates: candidateKeys,
            meta: trailerMetaMap,
            youtube: `https://www.youtube.com/watch?v=${ytKey}`,
            piped: `https://piped.video/watch?v=${ytKey}`,
            invidious1: `https://yewtu.be/watch?v=${ytKey}`,
            invidious2: `https://inv.nadeko.net/watch?v=${ytKey}`,
            invidiousDe: `https://invidious.nerdvpn.de/watch?v=${ytKey}`,
            poketube: `https://poketube.fun/watch?v=${ytKey}`,
            embeds: {
              youtube: `https://www.youtube-nocookie.com/embed/${ytKey}?autoplay=1&mute=0&controls=0&disablekb=1&fs=0&showinfo=0&rel=0&modestbranding=1&iv_load_policy=3&cc_load_policy=${autoEnableSubtitles ? 1 : 0}${autoEnableSubtitles ? "&cc_lang_pref=de" : ""}&autohide=1&playsinline=1&enablejsapi=1&hl=de`,
              piped: `https://piped.video/embed/${ytKey}?autoplay=1`,
              invidious1: `https://yewtu.be/embed/${ytKey}?autoplay=1`,
              invidious2: `https://inv.nadeko.net/embed/${ytKey}?autoplay=1`,
              invidiousDe: `https://invidious.nerdvpn.de/embed/${ytKey}?autoplay=1`
            }
          } : null;

          const matchedUniverse = detectUniverseForItem(typeCode, details);
          const providerButtons = buildStreamingProviderButtons(details);
          const shareData = buildUnifiedTelegramSharePost({
            typeCode,
            itemId: details.id,
            title,
            releaseYear: year,
            voteAverage: vote,
            genres: details.genres || "",
            fsk: details.fsk || "",
            overview: details.overview || "",
            posterUrl: resolvePosterUrl(details.poster_path, "w500", details.external_poster_url || ""),
            telegraphUrl: telegraphUrl || "",
            botUsername: botUsername || ""
          });

          detailsBase = {
            id: details.id,
            botUsername: botUsername || "",
            title,
            year,
            vote,
            fsk: details.fsk || "Ungeprüft",
            runtime: details.runtime || "",
            country: details.country || "",
            statusText: details.statusText || "",
            numberOfSeasons: Number(details.numberOfSeasons || 0),
            numberOfEpisodes: details.numberOfEpisodes || 0,
            genres: details.genres || "",
            studios: details.studios || "",
            studiosList: details.studiosList || [],
            providers: details.providers || details.allProviders || "",
            providerButtons,
            directors: details.directors || "",
            directorsList: details.directorsList || [],
            casts: details.casts || "",
            castList: details.castList || [],
            overview: details.overview || "",
            poster_path: details.poster_path,
            external_poster_url: details.external_poster_url || "",
            backdrop_path: details.backdrop_path,
            logo_path: resolvedLogoPath || details.logo_path || "",
            collection: details.collection || null,
            universe: matchedUniverse,
            telegraphUrl,
            hasTrailer,
            trailerSource,
            trailers,
            shareData,
            activeGroupName: details.activeGroupName || ""
          };

          if (edgeCacheDet && detBaseCacheKey) {
            const edgeDetEntry = new Response(JSON.stringify(detailsBase), {
              status: 200,
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=1800" }
            });
            scheduleEdgeCachePut(edgeCacheDet, detBaseCacheKey, edgeDetEntry);
          }
        }

        // Poster-Backfill NUR asynchron im Hintergrund UND nur wenn der Eintrag in der Merkliste wirklich kein gültiges HTTPS-Poster hat!
        const matchedSavedItem = (savedList || []).find(i => String(i.tmdbId) === String(detailsBase.id) && i.contentType !== "episode");
        if (matchedSavedItem && (isInvalidPosterToken(matchedSavedItem.poster) || String(matchedSavedItem.poster || "").startsWith("http://")) && (detailsBase.poster_path || detailsBase.external_poster_url)) {
          scheduleBackgroundWork(() => backfillMediaPosterInLists(env, typeCode, detailsBase.id, detailsBase.poster_path, detailsBase.external_poster_url || "", auth.isAuthenticated ? chatId : null));
        }

        // seasonCounts direkt aus den einmalig geladenen seriesEpisodeFiles berechnen (kein zweiter D1-Read!)
        const seasonCounts = {};
        if (!isMovie && Array.isArray(seriesEpisodeFiles) && seriesEpisodeFiles.length > 0) {
          const epSetsBySeason = new Map();
          for (const ef of seriesEpisodeFiles) {
            const sn = (ef.season_number !== undefined && ef.season_number !== null && ef.season_number !== "")
              ? Number(ef.season_number)
              : 1;
            const en = Number(ef.episode_number || 1);
            if (sn >= 0) {
              if (!epSetsBySeason.has(sn)) epSetsBySeason.set(sn, new Set());
              epSetsBySeason.get(sn).add(en);
            }
          }
          for (const [sn, epSet] of epSetsBySeason.entries()) {
            seasonCounts[sn] = epSet.size;
          }
        }
        const vipSeasonsSorted = Object.keys(seasonCounts).map(Number).filter(n => n > 0).sort((a, b) => a - b);
        const firstVipSeason = vipSeasonsSorted[0] ?? (Number(seasonCounts[0] || 0) > 0 ? 0 : 1);
        const isSaved = Boolean(matchedSavedItem);

        // Für VIPs (Tab "Versionen") & Admins (inkl. Original-Dateiname & Telegram-Link) verknüpfte Episoden-/Film-Dateien bereitstellen
        const allStreamFiles = isMovie ? movieFiles : seriesEpisodeFiles;
        const availableVersions = Array.from(new Set(
          (allStreamFiles || []).map(f => extractEpisodeVersionLabel(f)).filter(Boolean)
        ));
        const primaryVersionLabel = availableVersions.find(v => v.toLowerCase().includes("netflix")) ||
          availableVersions[0] ||
          (detailsBase.activeGroupName ? normalizeCompactVersionTags(detailsBase.activeGroupName) : "") ||
          "";

        const sanitizedStreamFiles = (hasVipStreamAccess || isAdminUser)
          ? (allStreamFiles || []).map(f => isAdminUser ? f : {
              id: f.id,
              series_id: f.series_id,
              movie_id: f.movie_id,
              season_number: f.season_number,
              episode_number: f.episode_number,
              telegram_file_id: f.telegram_file_id,
              quality: f.quality,
              codec: f.codec,
              part: f.part,
              tags: f.tags,
              version_label: f.version_label || f.versionLabel || "Originalfassung",
              versionLabel: f.versionLabel || f.version_label || "Originalfassung",
              file_size: f.file_size
            })
          : [];

        const detailsRespStr = JSON.stringify({
          ok: true,
          botUsername,
          id: detailsBase.id,
          typeCode,
          title: detailsBase.title,
          year: detailsBase.year,
          vote: detailsBase.vote,
          fsk: detailsBase.fsk,
          runtime: detailsBase.runtime,
          country: detailsBase.country,
          statusText: detailsBase.statusText,
          numberOfSeasons: Math.max(Number(detailsBase.numberOfSeasons || 0), vipSeasonsSorted.length),
          numberOfEpisodes: detailsBase.numberOfEpisodes,
          seasonCounts,
          firstVipSeason,
          genres: detailsBase.genres,
          studios: detailsBase.studios,
          studiosList: detailsBase.studiosList,
          providers: detailsBase.providers,
          providerButtons: detailsBase.providerButtons,
          directors: detailsBase.directors,
          directorsList: detailsBase.directorsList,
          casts: detailsBase.casts,
          castList: detailsBase.castList,
          overview: detailsBase.overview,
          poster_path: detailsBase.poster_path,
          external_poster_url: detailsBase.external_poster_url,
          backdrop_path: detailsBase.backdrop_path,
          logo_path: detailsBase.logo_path,
          collection: detailsBase.collection,
          universe: detailsBase.universe,
          telegraphUrl: detailsBase.telegraphUrl,
          tmdbDeUrl: `https://www.themoviedb.org/${isMovie ? "movie" : "tv"}/${detailsBase.id}?language=de-DE`,
          isSaved,
          savedSkipped: Boolean(skipSavedRead || !auth.isAuthenticated),
          hasTrailer: detailsBase.hasTrailer,
          trailerSource: detailsBase.trailerSource,
          trailers: detailsBase.trailers,
          files: movieFiles,
          downloads: mediaDownloads,
          allStreamFiles: sanitizedStreamFiles,
          availableVersions,
          primaryVersionLabel,
          shareData: detailsBase.shareData
        });
        if (edgeCacheDet && detStdCacheKey) {
          const edgeStdDetEntry = new Response(detailsRespStr, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=1800" }
          });
          scheduleEdgeCachePut(edgeCacheDet, detStdCacheKey, edgeStdDetEntry);
        }
        return new Response(detailsRespStr, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": auth.isAuthenticated ? "private, no-store" : "public, max-age=300",
            "X-Details-Base-Cache": detailsEdgeHit ? "HIT" : "MISS"
          }
        });
      }

      if (path === "/api/tma/similar" && request.method === "GET") {
        const typeCode = url.searchParams.get("type") === "s" ? "s" : "m";
        const id = String(url.searchParams.get("id") || "").trim();
        const sortBy = url.searchParams.get("sort") || "pop_desc";
        const forceOnlyVip = url.searchParams.get("onlyVip") === "1" || Boolean(settings?.onlyVipStreams);
        const forceRefresh = url.searchParams.get("refresh") === "1";
        if (!/^\d+$/.test(id)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Titel-ID" }), { status: 400, headers: corsHeaders });
        }
        const simEdgeCache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const simFilterHash = typeof buildCatalogEdgeFilterHash === "function"
          ? buildCatalogEdgeFilterHash(settings, hasVipStreamAccess)
          : "default";
        const simVipBit = hasVipStreamAccess ? "1" : "0";
        const simOnlyVipBit = (forceOnlyVip && hasVipStreamAccess) ? "1" : "0";
        const simEdgeKey = simEdgeCache
          ? new Request(
              `${url.origin}/__edge_cache/api/tma/similar/v1?type=${typeCode}&id=${encodeURIComponent(id)}&sort=${encodeURIComponent(sortBy)}&ov=${simOnlyVipBit}&vip=${simVipBit}&fh=${encodeURIComponent(simFilterHash)}`,
              { method: "GET" }
            )
          : null;
        if (simEdgeCache && simEdgeKey && !forceRefresh) {
          try {
            const cachedSimRes = await simEdgeCache.match(simEdgeKey);
            if (cachedSimRes && cachedSimRes.ok) {
              if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              return new Response(cachedSimRes.body, {
                status: 200,
                headers: {
                  ...corsHeaders,
                  "Content-Type": "application/json; charset=utf-8",
                  "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
                  "X-Similar-Edge-Cache": "HIT"
                }
              });
            } else if (cachedSimRes) {
              cancelResponseBody(cachedSimRes);
            }
          } catch (_e) {}
        }
        const simData = await fetchSimilarMedia(env, typeCode, id, 1);
        const rawItems = simData?.results || [];
        let { visibleItems } = await filterAndSortMediaList(env, rawItems, settings, sortBy, true);
        visibleItems = await attachVipQualitiesToMediaList(env, visibleItems, typeCode, hasVipStreamAccess);
        if (forceOnlyVip && hasVipStreamAccess) {
          visibleItems = visibleItems.filter(it => Boolean(it && it.vipQuality));
          if (visibleItems.length < 10 && typeof fetchVipStreamsDiscoverFromD1 === "function") {
            try {
              const d1Sim = await fetchVipStreamsDiscoverFromD1(env, typeCode, "all", "trend", 1, sortBy, settings, 16);
              if (d1Sim && Array.isArray(d1Sim.items)) {
                const seenIds = new Set([String(id), ...visibleItems.map(x => String(x.id))]);
                for (const ex of d1Sim.items) {
                  if (ex && ex.id && ex.vipQuality && !seenIds.has(String(ex.id))) {
                    seenIds.add(String(ex.id));
                    visibleItems.push(ex);
                    if (visibleItems.length >= 12) break;
                  }
                }
              }
            } catch (e) {}
          }
        }
        const simPayloadJson = JSON.stringify({
          ok: true,
          typeCode,
          id,
          onlyVipFiltered: Boolean(forceOnlyVip && hasVipStreamAccess),
          items: visibleItems
        });
        if (simEdgeCache && simEdgeKey && visibleItems.length > 0) {
          const edgeSimEntry = new Response(simPayloadJson, {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" }
          });
          scheduleEdgeCachePut(simEdgeCache, simEdgeKey, edgeSimEntry);
        }
        return new Response(simPayloadJson, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": hasVipStreamAccess ? "private, no-store" : "public, max-age=300",
            "X-Similar-Edge-Cache": "MISS"
          }
        });
      }

      if (path === "/api/tma/share-in-bot" && request.method === "POST") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Bitte zuerst über Telegram öffnen oder einloggen, um den Post im Bot-Chat zu erhalten." }), { status: 401, headers: corsHeaders });
        }
        const shareRate = checkScopedRateLimit(shareInBotRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 10, 60000);
        if (shareRate.blocked) {
          return buildRateLimit429Response(corsHeaders, shareRate.waitSec, "Zu viele Teilen-Anfragen in Folge. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const typeCode = (body.type || body.typeCode) === "s" ? "s" : "m";
        const id = String(body.id || "").trim();
        if (!/^\d+$/.test(id)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Titel-ID" }), { status: 400, headers: corsHeaders });
        }
        await showSharePostOverlay(env, auth.chatId, typeCode, id);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/prepare-share" && request.method === "POST") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Bitte zuerst über Telegram öffnen oder einloggen, um Empfehlungen direkt zu teilen."
          }), { status: 401, headers: corsHeaders });
        }
        const prepShareRate = checkScopedRateLimit(prepareShareRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 15, 60000);
        if (prepShareRate.blocked) {
          return buildRateLimit429Response(corsHeaders, prepShareRate.waitSec, "Zu viele Teilen-Vorbereitungen. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const typeCode = (body.type || body.typeCode) === "s" ? "s" : "m";
        const id = String(body.id || "").trim();
        if (!/^\d+$/.test(id)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Titel-ID" }), { status: 400, headers: corsHeaders });
        }
        const { getBotUsername, savePreparedInlineMessage } = tgApi(env);
        const [details, botUsername] = await Promise.all([
          typeCode === "s" ? fetchSeriesDetails(env, id) : fetchMovieDetails(env, id),
          getBotUsername(env)
        ]);
        if (!details) {
          return new Response(JSON.stringify({ ok: false, error: "Titel konnte nicht geladen werden." }), { status: 404, headers: corsHeaders });
        }
        const cleanTitle = String(details.title || details.name || `Titel #${id}`).replace(/\s*\(\d{4}\)$/, "").replace(/`/g, "'").trim();
        const releaseYear = details.releaseDate && details.releaseDate !== "Keine Angabe"
          ? String(details.releaseDate).split("-")[0]
          : "";
        const voteAverage = details.vote_average ? `${Math.round(details.vote_average * 10) / 10} / 10` : "Keine Angabe";
        const posterUrl = resolvePosterUrl(details.poster_path, "w780", details.external_poster_url || "") || PLACEHOLDER_POSTER;

        const unified = buildUnifiedTelegramSharePost({
          typeCode,
          itemId: id,
          title: cleanTitle,
          releaseYear,
          voteAverage,
          genres: details.genres || "",
          fsk: details.fsk || "",
          overview: details.overview || "",
          posterUrl,
          telegraphUrl: "",
          botUsername
        });

        const articleResult = {
          type: "article",
          id: `prep_${typeCode}_${id}_${Date.now().toString(36).slice(-4)}`,
          title: unified.titleWithYear.slice(0, 128),
          description: `⭐ ${voteAverage}${details.genres ? ` • ${String(details.genres).slice(0, 80)}` : ""}`,
          thumbnail_url: posterUrl,
          input_message_content: {
            message_text: unified.markdownText,
            parse_mode: "Markdown",
            link_preview_options: {
              is_disabled: false,
              url: unified.targetTitleUrl,
              prefer_large_media: true,
              show_above_text: true
            }
          },
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🎬 Im Bot öffnen", url: unified.botDeepLink, style: "primary" },
                { text: "📱 Mini-App", url: unified.tmaDeepLink, style: "primary" }
              ],
              [
                { text: "🔖 Merken", callback_data: `iq_save_${typeCode}_${id}`, style: "success" },
                { text: "ℹ️ Kurzinfo", callback_data: `iq_info_${typeCode}_${id}` }
              ]
            ]
          }
        };

        const savedPrep = await savePreparedInlineMessage(auth.chatId, articleResult, {
          allow_user_chats: true,
          allow_group_chats: true,
          allow_channel_chats: true
        });
        if (!savedPrep.ok || !savedPrep.id) {
          return new Response(JSON.stringify({
            ok: false,
            fallbackAvailable: true,
            error: savedPrep.error || "Prepared Inline Message nicht verfügbar."
          }), { status: 200, headers: corsHeaders });
        }
        return new Response(JSON.stringify({
          ok: true,
          preparedMessageId: savedPrep.id,
          expirationDate: savedPrep.expiration_date || 0,
          title: unified.titleWithYear
        }), { status: 200, headers: corsHeaders });
      }

      // Fehlermeldungs-Endpunkt ("Fehler melden") — strikt für freigeschaltete VIP-Mitglieder und Admins
      if (path === "/api/tma/reports" && request.method === "POST") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Sitzung abgelaufen oder nicht angemeldet. Bitte kurz neu öffnen oder einloggen."
          }), { status: 401, headers: corsHeaders });
        }
        if (!hasVipStreamAccess && !auth.user?.isAdmin) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – Berechtigungsprüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({
            ok: false,
            code: "VIP_OR_ADMIN_REQUIRED",
            error: "Nur freigeschaltete VIP-Mitglieder und Administratoren können Fehlermeldungen einreichen."
          }), { status: 403, headers: corsHeaders });
        }
        const reportScopeKey = `u:${auth.chatId || auth.user?.telegramId || extractClientIpKey(request)}`;
        const reportRate = checkScopedRateLimit(mediaReportRateMap, reportScopeKey, 5, 600000);
        if (reportRate.blocked) {
          return buildRateLimit429Response(corsHeaders, reportRate.waitSec, "Du hast in den letzten Minuten bereits mehrere Fehlermeldungen gesendet. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        const tmdbId = Number(body.tmdbId || 0);
        if (!tmdbId) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Titel-ID." }), { status: 400, headers: corsHeaders });
        }
        const REASON_MAP = {
          wrong_media: "🎬 Falscher Film / Falsche Serie",
          wrong_episode: "🔢 Falsche Staffel- oder Folgennummer",
          broken_video: "❌ Video defekt / Lädt nicht",
          audio_sub: "🔇 Tonspur / Sprache fehlt oder asynchron",
          other: "💬 Sonstiges"
        };
        const reasonCode = String(body.reasonCode || "other").trim();
        const dedupTypeCode = body.typeCode === "s" ? "s" : "m";
        const dedupSeason = (body.seasonNumber !== undefined && body.seasonNumber !== null && body.seasonNumber !== "") ? String(body.seasonNumber).trim().slice(0, 8) : "";
        const dedupEp = (body.episodeNumber !== undefined && body.episodeNumber !== null && body.episodeNumber !== "") ? String(body.episodeNumber).trim().slice(0, 8) : "";
        const dedupKey = `${reportScopeKey}:${dedupTypeCode}:${tmdbId}:${dedupSeason}:${dedupEp}:${reasonCode}`;
        const dupCheck = checkScopedRateLimit(mediaReportDedupMap, dedupKey, 1, 120000);
        if (dupCheck.blocked) {
          return buildRateLimit429Response(corsHeaders, dupCheck.waitSec, "Diese Fehlermeldung wurde gerade erst übermittelt.");
        }
        const reasonLabel = REASON_MAP[reasonCode] || String(body.reasonLabel || "💬 Sonstiges").trim();
        const savedReport = await createMediaReportInD1(env, {
          reporterTelegramId: auth.chatId || auth.user?.telegramId || "vip_user",
          reporterUsername: auth.user?.tgUsername || auth.user?.customUsername || "",
          typeCode: body.typeCode === "s" ? "s" : "m",
          tmdbId,
          title: body.title || "Unbekannt",
          seasonNumber: body.seasonNumber,
          episodeNumber: body.episodeNumber,
          episodeTitle: body.episodeTitle || "",
          telegramFileId: body.telegramFileId || "",
          versionLabel: body.versionLabel || "",
          reasonCode,
          reasonLabel,
          note: body.note || ""
        });
        scheduleBackgroundWork(() => notifyAdminsOnTelegramForReport(env, savedReport));
        return new Response(JSON.stringify({ ok: true, report: savedReport }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/season" && request.method === "GET") {
        const seriesId = String(url.searchParams.get("seriesId") || "").trim();
        const rawSeasonParam = String(url.searchParams.get("season") ?? "1").trim();
        const seasonNum = /^\d+$/.test(rawSeasonParam) ? Number(rawSeasonParam) : -1;
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const skipSavedRead = url.searchParams.get("skipSaved") === "1";
        if (!/^\d+$/.test(seriesId) || !Number.isSafeInteger(seasonNum) || seasonNum < 0 || seasonNum > 500) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültige Serien- oder Staffelnummer." }), { status: 400, headers: corsHeaders });
        }

        // Cloudflare Edge Cache für die nutzerunabhängige TMDb-Serien-/Staffel-Basis (30 Min. TTL).
        // Spart fetchSeriesDetails + fetchSeasonDetails + Episode-Group-Subrequests;
        // D1 VIP-Streams, Episodentitel und Merkliste (isSaved) werden pro Request frisch gemergt!
        const edgeCacheSea = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
        const canUseStdSeasonZeroCopy = !hasVipStreamAccess && (skipSavedRead || !auth.isAuthenticated);
        const seaStdCacheKey = (edgeCacheSea && canUseStdSeasonZeroCopy)
          ? new Request(`${url.origin}/__edge_cache/api/tma/season/std/v1?seriesId=${encodeURIComponent(seriesId)}&season=${seasonNum}`, { method: "GET" })
          : null;
        if (edgeCacheSea && seaStdCacheKey && !forceRefresh) {
          try {
            const cachedStdSeaRes = await edgeCacheSea.match(seaStdCacheKey);
            if (cachedStdSeaRes && cachedStdSeaRes.ok) {
              if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              return new Response(cachedStdSeaRes.body, {
                status: 200,
                headers: {
                  ...corsHeaders,
                  "Cache-Control": auth.isAuthenticated ? "private, no-store" : "public, max-age=300",
                  "X-Season-Base-Cache": "HIT-ZC"
                }
              });
            } else if (cachedStdSeaRes) {
              cancelResponseBody(cachedStdSeaRes);
            }
          } catch (_e) {}
        }
        const seaBaseCacheKey = edgeCacheSea
          ? new Request(`${url.origin}/__edge_cache/api/tma/season/base/v1?seriesId=${encodeURIComponent(seriesId)}&season=${seasonNum}`, { method: "GET" })
          : null;

        let seasonBase = null;
        let seasonEdgeHit = false;
        if (edgeCacheSea && seaBaseCacheKey && !forceRefresh) {
          try {
            const cachedSeaRes = await edgeCacheSea.match(seaBaseCacheKey);
            if (cachedSeaRes && cachedSeaRes.ok) {
              const parsedSea = await cachedSeaRes.json().catch(() => null);
              if (parsedSea && Array.isArray(parsedSea.episodes)) {
                seasonBase = parsedSea;
                seasonEdgeHit = true;
                if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
              }
            } else if (cachedSeaRes) {
              cancelResponseBody(cachedSeaRes);
            }
          } catch (_e) {}
        }

        // VIP-Regel: Episoden-Streams & Qualitäten werden ausschließlich für VIP-Mitglieder abgefragt und ausgeliefert!
        let sDetails = null;
        let seasonData = null;
        let savedList = [];
        let seasonFiles = [];
        let d1SeasonMeta = null;

        if (seasonBase) {
          sDetails = { seasons: seasonBase.seriesSeasons || [] };
          seasonData = {
            seasonEpisodeCount: seasonBase.seasonEpisodeCount || 0,
            isEpisodeGroup: Boolean(seasonBase.isEpisodeGroup),
            episodes: seasonBase.episodes || []
          };
          const needD1SeasonMeta = hasVipStreamAccess || !Array.isArray(seasonBase.episodes) || seasonBase.episodes.length === 0;
          [savedList, seasonFiles, d1SeasonMeta] = await Promise.all([
            (auth.isAuthenticated && !skipSavedRead) ? getSavedList(env, chatId) : Promise.resolve([]),
            hasVipStreamAccess ? getEpisodeFilesFromD1(env, seriesId, seasonNum, null) : Promise.resolve([]),
            needD1SeasonMeta ? getSeriesSeasonsAndEpisodeTitlesFromD1(env, seriesId, seasonNum, hasVipStreamAccess) : Promise.resolve(null)
          ]);
        } else {
          [sDetails, seasonData, savedList, seasonFiles, d1SeasonMeta] = await Promise.all([
            fetchSeriesDetails(env, seriesId),
            fetchSeasonDetails(env, seriesId, seasonNum),
            (auth.isAuthenticated && !skipSavedRead) ? getSavedList(env, chatId) : Promise.resolve([]),
            hasVipStreamAccess ? getEpisodeFilesFromD1(env, seriesId, seasonNum, null) : Promise.resolve([]),
            hasVipStreamAccess ? getSeriesSeasonsAndEpisodeTitlesFromD1(env, seriesId, seasonNum, true) : Promise.resolve(null)
          ]);
          if (!hasVipStreamAccess && (!Array.isArray(seasonData?.episodes) || seasonData.episodes.length === 0)) {
            d1SeasonMeta = await getSeriesSeasonsAndEpisodeTitlesFromD1(env, seriesId, seasonNum, false).catch(() => null);
          }

          if (edgeCacheSea && seaBaseCacheKey && (sDetails || (Array.isArray(seasonData?.episodes) && seasonData.episodes.length > 0))) {
            const baseObj = {
              seriesSeasons: (sDetails?.seasons || []).map(s => ({
                season_number: s.season_number,
                episode_count: s.episode_count
              })),
              seasonEpisodeCount: Number(seasonData?.seasonEpisodeCount || 0),
              isEpisodeGroup: Boolean(seasonData?.isEpisodeGroup),
              episodes: (Array.isArray(seasonData?.episodes) ? seasonData.episodes : []).map(ep => ({
                episode_number: ep.episode_number,
                name: ep.name || "",
                overview: ep.overview || "",
                vote_average: ep.vote_average || 0,
                still_path: ep.still_path || "",
                air_date: ep.air_date || "",
                runtime: ep.runtime || ""
              }))
            };
            const edgeSeaEntry = new Response(JSON.stringify(baseObj), {
              status: 200,
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=1800" }
            });
            scheduleEdgeCachePut(edgeCacheSea, seaBaseCacheKey, edgeSeaEntry);
          }
        }

        const seasonCounts = d1SeasonMeta?.seasonCounts || {};
        const epTitleMap = d1SeasonMeta?.episodeTitleMap || new Map();

        const seasonSet = new Set(
          (sDetails?.seasons || []).filter(s => s && (Number(s.season_number) > 0 || (Number(s.season_number) === 0 && (Number(seasonCounts[0] || 0) > 0 || seasonNum === 0)))).map(s => Number(s.season_number))
        );
        for (const sKey of Object.keys(seasonCounts)) {
          const sn = Number(sKey);
          if (sn > 0 || (sn === 0 && Number(seasonCounts[0] || 0) > 0)) seasonSet.add(sn);
        }
        if (seasonNum === 0) seasonSet.add(0);
        if (seasonSet.size === 0) seasonSet.add(1);
        const seasons = Array.from(seasonSet).sort((a, b) => a - b);

        // Bestimme die exakte Folgenanzahl der aktiven Episode-Group / Staffel (z.B. 13 Folgen bei Haus des Geldes S01)
        const sMeta = (sDetails?.seasons || []).find(s => Number(s.season_number) === Number(seasonNum));
        const rawSeasonEpisodeCount = Number(
          seasonData?.seasonEpisodeCount ||
          (seasonData?.isEpisodeGroup && Array.isArray(seasonData?.episodes) ? seasonData.episodes.length : 0) ||
          sMeta?.episode_count ||
          0
        );
        const highestUploadedEp = Math.max(0, ...(seasonFiles || []).map(f => Number(f.episode_number || 0)));
        const isForceGroupSeries = FORCE_EPISODE_GROUP_SERIES.has(Number(seriesId));
        const seasonEpisodeCount = (isForceGroupSeries && rawSeasonEpisodeCount > 0)
          ? rawSeasonEpisodeCount
          : Math.max(rawSeasonEpisodeCount, highestUploadedEp);

        // Free-Plan Schutz: Karteileichen-Bereinigung nur bei VIPs mit tatsächlich überzähligen Episoden-Dateien (0 D1-Writes für Gäste/saubere Staffeln!)
        if (hasVipStreamAccess && seasonEpisodeCount > 0 && highestUploadedEp > seasonEpisodeCount) {
          const pruneKey = `pruned_ghost_ep_${seriesId}_${seasonNum}`;
          if (!memoryFallback.get(pruneKey)) {
            memoryFallback.set(pruneKey, Date.now());
            const pruneTask = () => pruneGhostEpisodesInD1(env, seriesId, seasonNum, seasonEpisodeCount).catch(() => {});
            if (typeof scheduleBackgroundWork === "function") {
              scheduleBackgroundWork(pruneTask);
            }
          }
        }

        // Kombiniere Episoden der aktiven Fassung mit verknüpften Dateien unter strikter Beachtung von seasonEpisodeCount
        const tmdbEpisodes = Array.isArray(seasonData?.episodes) ? seasonData.episodes : [];
        const epMap = new Map();
        for (const ep of tmdbEpisodes) {
          if (!ep || !ep.episode_number) continue;
          const eNum = Number(ep.episode_number);
          if (seasonEpisodeCount > 0 && eNum > seasonEpisodeCount) continue;
          const d1EpMeta = epTitleMap.get(eNum);
          epMap.set(eNum, {
            episode_number: eNum,
            season_number: seasonNum,
            name: ep.name || d1EpMeta?.title || (typeof d1EpMeta === "string" ? d1EpMeta : "") || `Folge ${eNum}`,
            overview: ep.overview || d1EpMeta?.overview || "",
            vote_average: ep.vote_average || d1EpMeta?.vote_average || 0,
            still_path: ep.still_path || "",
            air_date: ep.air_date || "",
            runtime: ep.runtime || ""
          });
        }
        for (const f of (seasonFiles || [])) {
          const eNum = Number(f.episode_number || 1);
          if (isForceGroupSeries && seasonEpisodeCount > 0 && eNum > seasonEpisodeCount) continue;
          if (!epMap.has(eNum)) {
            const d1EpMeta = epTitleMap.get(eNum);
            epMap.set(eNum, {
              episode_number: eNum,
              season_number: seasonNum,
              name: d1EpMeta?.title || (typeof d1EpMeta === "string" ? d1EpMeta : "") || f.episode_title || `Folge ${eNum}`,
              overview: d1EpMeta?.overview || "",
              vote_average: d1EpMeta?.vote_average || 0,
              still_path: "",
              air_date: "",
              runtime: ""
            });
          }
        }
        for (const [eNum, eMeta] of epTitleMap.entries()) {
          const num = Number(eNum);
          if (seasonEpisodeCount > 0 && num > seasonEpisodeCount) continue;
          if (!epMap.has(num)) {
            epMap.set(num, {
              episode_number: num,
              season_number: seasonNum,
              name: eMeta?.title || (typeof eMeta === "string" ? eMeta : "") || `Folge ${num}`,
              overview: eMeta?.overview || "",
              vote_average: eMeta?.vote_average || 0,
              still_path: "",
              air_date: "",
              runtime: ""
            });
          }
        }

        const seasonDownloads = [];
        const filesByEpNumMap = new Map();
        if (hasVipStreamAccess && Array.isArray(seasonFiles) && seasonFiles.length > 0) {
          for (const f of seasonFiles) {
            if (!f) continue;
            if (f.is_download_only || f.isDownloadOnly || f.isArchive || f.type === "archive" || f.codec === "ARCHIVE") {
              seasonDownloads.push(f);
            } else {
              const eNum = Number(f.episode_number);
              let bucket = filesByEpNumMap.get(eNum);
              if (!bucket) {
                bucket = [];
                filesByEpNumMap.set(eNum, bucket);
              }
              bucket.push({
                ...f,
                versionLabel: extractEpisodeVersionLabel(f),
                tags: normalizeCompactVersionTags(f.tags)
              });
            }
          }
        }
        const savedEpNumSet = new Set();
        if (Array.isArray(savedList) && savedList.length > 0) {
          const targetSeriesIdStr = String(seriesId);
          const targetSeasonNum = Number(seasonNum);
          for (const item of savedList) {
            if (item && item.contentType === "episode" && String(item.seriesId) === targetSeriesIdStr && Number(item.seasonNumber) === targetSeasonNum) {
              savedEpNumSet.add(Number(item.episodeNumber));
            }
          }
        }
        const mergedRawEpisodes = Array.from(epMap.values()).sort((a, b) => a.episode_number - b.episode_number);
        const rawEpisodesArray = mergedRawEpisodes.map(ep => {
          const eNum = Number(ep.episode_number);
          const isSaved = savedEpNumSet.has(eNum);
          const epFiles = hasVipStreamAccess ? (filesByEpNumMap.get(eNum) || []) : [];
          const d1EpMeta = epTitleMap.get(eNum);
          const epVersions = hasVipStreamAccess
            ? buildEpisodeVersionsArray(epFiles, d1EpMeta?.versions_json)
            : [];
          return {
            episode_number: ep.episode_number,
            season_number: seasonNum,
            name: ep.name || `Folge ${ep.episode_number}`,
            overview: ep.overview || "",
            vote_average: ep.vote_average || 0,
            still_path: ep.still_path || "",
            air_date: ep.air_date || "",
            runtime: ep.runtime || "",
            isSaved,
            files: epFiles,
            versions: epVersions
          };
        });

        // Die "Max. 1 aktive Gruppe / Keine Addition"-Regel + Schutz hochgeladener Dateien:
        const maxAllowedEpisodes = Number(seasonEpisodeCount || 0);
        const finalEpisodesList = maxAllowedEpisodes > 0
          ? rawEpisodesArray.filter(ep => Number(ep.episode_number) <= maxAllowedEpisodes).slice(0, maxAllowedEpisodes)
          : rawEpisodesArray;
        const episodes = finalEpisodesList;
        if (maxAllowedEpisodes > 0 && seasonCounts[seasonNum] > maxAllowedEpisodes) {
          seasonCounts[seasonNum] = maxAllowedEpisodes;
        }

        const seasonRespStr = JSON.stringify({ ok: true, seriesId, seasonNum, seasons, seasonCounts, seasonEpisodeCount, episodes, downloads: seasonDownloads, savedSkipped: Boolean(skipSavedRead || !auth.isAuthenticated) });
        if (edgeCacheSea && seaStdCacheKey && (sDetails || episodes.length > 0)) {
          const edgeStdSeaEntry = new Response(seasonRespStr, {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=1800" }
          });
          scheduleEdgeCachePut(edgeCacheSea, seaStdCacheKey, edgeStdSeaEntry);
        }
        return new Response(seasonRespStr, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Cache-Control": auth.isAuthenticated ? "private, no-store" : "public, max-age=300",
            "X-Season-Base-Cache": seasonEdgeHit ? "HIT" : "MISS"
          }
        });
      }

      // =========================================================================
      // KV ACTIVITY LOG & RETENTION POLICY (7 / 30 / 90 DAYS AUTO-PRUNE + KV TTL)
      // =========================================================================
      const normalizeWorkerRetentionDays = (val) => {
        const n = Number(val);
        return (n === 7 || n === 30 || n === 90) ? n : 30;
      };

      if (path === "/api/tma/stream" && request.method === "POST") {
        const reqStartMs = Date.now();
        // Strenge Auth- & VIP-/Admin-Prüfung VOR jeglichen KV-Reads (kein Bypass & 0 KV-IO für unautorisierte Anfragen!)
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Im Gast-Modus nicht verfügbar. Bitte zuerst einloggen oder über Telegram öffnen." }), { status: 401, headers: corsHeaders });
        }
        if (!hasVipStreamAccess && !auth.user?.isAdmin) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – VIP-/Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({ ok: false, code: "VIP_OR_ADMIN_REQUIRED", error: "Streams & Qualitäten sind exklusiv für VIP-Mitglieder und Administratoren freigeschaltet." }), { status: 403, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin) {
          const streamRl = checkScopedRateLimit(streamUserRateMap, `stream:${auth.chatId}`, 30, 60000);
          if (streamRl.blocked) {
            return buildRateLimit429Response(corsHeaders, streamRl.waitSec, "Zu viele Stream-Anfragen. Bitte kurz warten.");
          }
        }
        const body = await readJsonBodyObject(request);
        const savedDeliv = (settings && settings.deliveryConfig && typeof settings.deliveryConfig === "object")
          ? settings.deliveryConfig
          : {};
        const targetMode = String(body.targetMode || savedDeliv.targetMode || "dm").trim();
        const targetGroupChatId = String(body.targetGroupChatId || savedDeliv.targetGroupChatId || "").trim();
        const explicitTopicOverride = String(body.targetTopicId || "").trim();
        const requestedTopicMode = String(body.topicRoutingMode || savedDeliv.topicRoutingMode || "off").trim();
        const sourceBridgeChatId = String(body.sourceBridgeChatId || savedDeliv.sourceBridgeChatId || "").trim();
        const isAdminStreamCaller = Boolean(auth.user?.isAdmin);
        const bodyCustomToken = String(body.customBotToken || "").trim();
        if (bodyCustomToken && !/^\d{5,15}:[A-Za-z0-9_-]{20,100}$/.test(bodyCustomToken)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültiges Custom-Bot-Token Format." }), { status: 400, headers: corsHeaders });
        }
        const savedCustomToken = String(savedDeliv.customBotToken || "").trim();
        // Globale Admin-KV-Keys (TG_CUSTOM_BOT_TOKEN / TG_DEFAULT_CHAT_ID) niemals für Nicht-Admins laden (IDOR-/Spam-Schutz)
        const needsKvBotToken = isAdminStreamCaller && !bodyCustomToken && !savedCustomToken;
        const isGroupDelivery = targetMode === "group" && Boolean(targetGroupChatId);
        const wantsDefaultChatLookup = isAdminStreamCaller && !isGroupDelivery && !String(body.chatId || "").trim();
        const [rawKvBotToken, rawKvDefaultChatIdEarly] = await Promise.all([
          needsKvBotToken ? kvCachedGetRaw(env, "TG_CUSTOM_BOT_TOKEN", "MOVIE_SAVED", { ttlMs: 300000 }) : Promise.resolve(""),
          wantsDefaultChatLookup ? kvCachedGetRaw(env, "TG_DEFAULT_CHAT_ID", "MOVIE_SAVED", { ttlMs: 300000 }) : Promise.resolve("")
        ]);
        const kvBotToken = isAdminStreamCaller ? String(rawKvBotToken || "").trim() : "";
        const customBotToken = String(bodyCustomToken || savedCustomToken || kvBotToken || "").trim();
        const effectiveCustomToken = customBotToken;
        const usingOwnCustomBot = Boolean(effectiveCustomToken && effectiveCustomToken !== getBotToken(env));
        const kvDefaultChatId = isAdminStreamCaller ? String(rawKvDefaultChatIdEarly || "").trim() : "";
        let targetChat = "";
        if (isGroupDelivery) {
          if (!isAdminStreamCaller && !usingOwnCustomBot && !targetGroupChatId.startsWith("-")) {
            return new Response(JSON.stringify({ ok: false, error: "Gruppen-Zustellung über den Haupt-Bot erfordert eine gültige Gruppen-/Kanal-ID (beginnend mit -)." }), { status: 403, headers: corsHeaders });
          }
          targetChat = targetGroupChatId;
        } else {
          // Nicht-Admins dürfen im DM-Modus über den Haupt-Bot ausschließlich an ihren eigenen Chat senden (IDOR-/Spam-Schutz)
          targetChat = isAdminStreamCaller
            ? String(body.chatId || kvDefaultChatId || auth.chatId || "").trim()
            : (usingOwnCustomBot
                ? String(body.chatId || auth.chatId || "").trim()
                : String(auth.chatId || "").trim());
        }

        const fileId = String(body.fileId || "").trim();
        const cleanTitle = String(body.title || "Stream").trim();
        const seriesTitle = String(body.seriesTitle || "").trim();
        const quality = String(body.quality || "1080p").trim();
        const fileSizeStr = formatFileSizeBytes(body.fileSize);
        const tagsStr = String(body.tags || "").trim();
        const posterUrl = String(body.posterUrl || "").trim();
        const backdropUrl = String(body.backdropUrl || "").trim();
        const tmdbId = body.tmdbId ? Number(body.tmdbId) : null;
        const typeCode = String(body.typeCode || "").trim();
        if (!fileId || !targetChat || targetChat === "guest") {
          return new Response(JSON.stringify({ ok: false, error: "Bitte gültige Datei-Referenz und Ziel-Chat-ID (bzw. Gruppen-ID) angeben." }), { status: 400, headers: corsHeaders });
        }
        const topicResolution = await resolveOrCreateDeliveryTopic(env, {
          ownerChatId: auth.chatId,
          targetChatId: targetChat,
          explicitTopicId: explicitTopicOverride,
          savedDeliv,
          topicRoutingMode: requestedTopicMode,
          typeCode,
          tmdbId,
          title: cleanTitle,
          seriesTitle,
          customBotToken: effectiveCustomToken
        });
        let targetTopicId = String(topicResolution.topicId || "").trim();
        const extraLines = [
          `🎞️ *Qualität:* \`${escapeMd(quality)}\``,
          fileSizeStr ? `📦 *Größe:* \`${escapeMd(fileSizeStr)}\`` : "",
          tagsStr ? `🏷️ *Info:* \`${escapeMd(tagsStr)}\`` : ""
        ].filter(Boolean).join("\n");
        const caption = `🎬 *${escapeMd(cleanTitle)}*\n${extraLines}`;

        const methodLabel = fileId.startsWith("tmdb_card_")
          ? "sendMessage"
          : fileId.startsWith("tg_export_")
            ? "copyMessage"
            : "sendVideo";

        const resolveOpenMessageInfo = async (sentPayload = null) => {
          const msgObj = (sentPayload && typeof sentPayload === "object")
            ? (sentPayload.result && typeof sentPayload.result === "object" ? sentPayload.result : sentPayload)
            : null;
          const rawMsgId = Number(msgObj?.message_id || 0);
          const messageId = Number.isInteger(rawMsgId) && rawMsgId > 0 ? rawMsgId : null;
          const chatType = String(msgObj?.chat?.type || "").toLowerCase();
          const chatUsername = String(msgObj?.chat?.username || "").replace(/^@/, "").trim();
          const cleanTopic = targetTopicId && /^\d+$/.test(targetTopicId) ? targetTopicId : "";
          const targetStr = String(targetChat || "").trim();
          const isGroupOrChannelTarget =
            chatType === "supergroup" ||
            chatType === "channel" ||
            (chatType !== "private" && (targetStr.startsWith("-") || targetMode === "group"));

          let resolvedBotUsername = "";
          if (usingOwnCustomBot) {
            resolvedBotUsername = String(body.customBotUsername || savedDeliv.customBotUsername || "").replace(/^@/, "").trim();
            if (!resolvedBotUsername && effectiveCustomToken) {
              const customBotEnv = { ...env, TELEGRAM_BOT_TOKEN: effectiveCustomToken, BOT_TOKEN: effectiveCustomToken, _isCustomBotWebhook: true };
              resolvedBotUsername = await tgApi(customBotEnv).getBotUsername(customBotEnv).catch(() => "");
            }
          } else if (getBotToken(env)) {
            resolvedBotUsername = await tgApi(env).getBotUsername(env).catch(() => "");
          }
          resolvedBotUsername = String(resolvedBotUsername || "").replace(/^@/, "").trim();

          // Öffentliche Gruppen/Kanäle: direkter Nachrichten-Deep-Link über Gruppen-Username (NIEMALS bei Private-DM, da msgObj.chat.username dort der User selbst -> "Gespeicherte Nachrichten" ist!)
          if (isGroupOrChannelTarget && chatType !== "private" && chatUsername && /^[A-Za-z0-9_]{3,64}$/.test(chatUsername)) {
            const pathSuffix = messageId
              ? (cleanTopic ? `/${cleanTopic}/${messageId}` : `/${messageId}`)
              : (cleanTopic ? `/${cleanTopic}` : "");
            return {
              messageId,
              openMessageUrl: `https://t.me/${chatUsername}${pathSuffix}`,
              isDirectMessageLink: Boolean(messageId),
              botUsername: resolvedBotUsername
            };
          }
          // Private Supergruppen/Kanäle (-100...): direkter Nachrichten-Deep-Link über t.me/c/<internalId>/<msgId>
          if (targetStr.startsWith("-100")) {
            const internalId = targetStr.slice(4);
            if (/^\d+$/.test(internalId)) {
              const pathSuffix = messageId
                ? (cleanTopic ? `/${cleanTopic}/${messageId}` : `/${messageId}`)
                : (cleanTopic ? `/${cleanTopic}` : "");
              return {
                messageId,
                openMessageUrl: `https://t.me/c/${internalId}${pathSuffix}`,
                isDirectMessageLink: Boolean(messageId),
                botUsername: resolvedBotUsername
              };
            }
          }
          // Private-Chat (DM): Telegram unterstützt keine /<message_id>-Deep-Links für Bot-DMs -> sauber zurück zum Bot-Chat
          return {
            messageId,
            openMessageUrl: resolvedBotUsername ? `https://t.me/${resolvedBotUsername}` : "",
            isDirectMessageLink: false,
            botUsername: resolvedBotUsername
          };
        };

        // 0. Prüfe strikte Telegram Anti-Spam-Grenzwerte (Single-Chat 1.15s, Gruppe 18/60s, Global 25/1s, 429 Cooldown)
        await hydrateAntiSpamStateFromStorage(env);
        const slotCheck = evaluateAntiSpamSlot(targetChat, methodLabel, true);
        if (!slotCheck.canSendNow || body.forceQueue) {
          const queuedJob = await enqueueAntiSpamJob(env, {
            chatId: targetChat,
            title: cleanTitle,
            quality,
            fileId,
            caption,
            targetMode,
            targetTopicId,
            sourceBridgeChatId,
            customBotToken: effectiveCustomToken,
            posterUrl,
            backdropUrl,
            tmdbId,
            typeCode,
            method: methodLabel,
            reason: slotCheck.reason,
            reasonCode: slotCheck.reasonCode,
            scheduledAt: slotCheck.scheduledAt
          }, ctx);

          await recordAndPruneWorkerActivityLog(env, {
            eventType: "delivery",
            status: "success",
            deliveryMode: targetMode,
            method: `${methodLabel} (Queued #${queuedJob.position})`,
            title: `${cleanTitle} (${quality})`,
            targetChatId: targetChat,
            durationMs: Date.now() - reqStartMs,
            summary: `⏳ Anti-Spam Warteschleife Pos. #${queuedJob.position} (${slotCheck.reason})`
          });

          const queuedLinkInfo = await resolveOpenMessageInfo(null);
          return new Response(JSON.stringify({
            ok: true,
            queued: true,
            targetChat,
            ...queuedLinkInfo,
            resolvedTopicId: targetTopicId,
            resolvedTopicName: targetTopicId ? (topicResolution.topicName || "") : "",
            topicAutoCreated: Boolean(targetTopicId && topicResolution.autoCreated),
            topicRoutingMode: topicResolution.mode || "off",
            job: queuedJob,
            antiSpam: getAntiSpamSnapshot(env, targetChat),
            message: `⏳ Anti-Spam Schutz aktiv: „${cleanTitle}“ wurde auf Position #${queuedJob.position} eingereiht.`
          }), { status: 200, headers: corsHeaders });
        }

        // Spezialfall: Reine TMDb-Karten-Übermittlung aus dem ResponseInspector (falls noch kein Stream-File verknüpft ist)
        if (fileId.startsWith("tmdb_card_")) {
          const apiToken = getBotToken(env, effectiveCustomToken);
          if (!apiToken) {
            await recordAndPruneWorkerActivityLog(env, {
              eventType: "delivery",
              status: "success",
              deliveryMode: targetMode,
              method: "sendMessage (sandbox)",
              title: cleanTitle,
              targetChatId: targetChat,
              durationMs: Date.now() - reqStartMs,
              summary: `Simulierter Karten-Versand „${cleanTitle}“ an ${targetChat}`
            });
            const simCardLinkInfo = await resolveOpenMessageInfo({ result: { message_id: Math.floor(Date.now() % 900000) + 100 } });
            return new Response(JSON.stringify({
              ok: true,
              simulated: true,
              targetChat,
              ...simCardLinkInfo,
              antiSpam: getAntiSpamSnapshot(env, targetChat),
              message: `Simulierter Versand von „${cleanTitle}“ an ${targetChat} (Kein TELEGRAM_BOT_TOKEN in env gesetzt).`
            }), { status: 200, headers: corsHeaders });
          }
          const msgRes = await tgApi({ ...env, TELEGRAM_BOT_TOKEN: apiToken, BOT_TOKEN: apiToken }).sendMessage(
            targetChat,
            caption,
            targetTopicId && /^\d+$/.test(targetTopicId) ? { message_thread_id: parseInt(targetTopicId, 10) } : {}
          );
          if (msgRes && msgRes._throttled429) {
            const safeFlood = Number.isFinite(Number(antiSpamState.floodWaitUntil)) ? Number(antiSpamState.floodWaitUntil) : 0;
            const queuedCard429 = await enqueueAntiSpamJob(env, {
              chatId: targetChat,
              title: cleanTitle,
              quality,
              fileId,
              caption,
              targetMode,
              targetTopicId,
              sourceBridgeChatId,
              customBotToken: effectiveCustomToken,
              posterUrl,
              backdropUrl,
              tmdbId,
              typeCode,
              method: "sendMessage",
              reason: `Telegram 429 retry_after (${msgRes.retryAfter || antiSpamState.lastRetryAfterSec || 5}s)`,
              reasonCode: "flood_429",
              scheduledAt: Math.max(Date.now() + 2000, safeFlood)
            }, ctx);
            return new Response(JSON.stringify({
              ok: true,
              queued: true,
              targetChat,
              job: queuedCard429,
              ...await resolveOpenMessageInfo(null),
              antiSpam: getAntiSpamSnapshot(env, targetChat)
            }), { status: 200, headers: corsHeaders });
          }
          if (!msgRes) {
            await recordAndPruneWorkerActivityLog(env, {
              eventType: "delivery",
              status: "error",
              deliveryMode: targetMode,
              method: "sendMessage",
              title: cleanTitle,
              targetChatId: targetChat,
              durationMs: Date.now() - reqStartMs,
              summary: `Fehler beim Senden der Medienkarte an ${targetChat}`,
              errorDetails: "Telegram sendMessage failed"
            });
            return new Response(JSON.stringify({ ok: false, error: "Telegram-Bot konnte die Medienkarte nicht an den Ziel-Chat senden.", antiSpam: getAntiSpamSnapshot(env, targetChat) }), { status: 500, headers: corsHeaders });
          }
          await recordAndPruneWorkerActivityLog(env, {
            eventType: "delivery",
            status: "success",
            deliveryMode: targetMode,
            method: "sendMessage",
            title: cleanTitle,
            targetChatId: targetChat,
            durationMs: Date.now() - reqStartMs,
            summary: `Medienkarte „${cleanTitle}“ an ${targetChat} gesendet`
          });
          const cardLinkInfo = await resolveOpenMessageInfo(msgRes);
          return new Response(JSON.stringify({ ok: true, targetChat, ...cardLinkInfo, antiSpam: getAntiSpamSnapshot(env, targetChat) }), { status: 200, headers: corsHeaders });
        }

        // Gebundene Untertitel (.srt, .vtt, .sub) zu dieser Datei aus D1 / Memory ermitteln
        let boundSubtitles = Array.isArray(body.subtitles) ? body.subtitles : [];
        if (boundSubtitles.length === 0) {
          try {
            const db = await ensureD1Schema(env);
            if (db) {
              const mSubRow = await db.prepare("SELECT subtitles_json FROM movie_files WHERE telegram_file_id = ?1 LIMIT 1").bind(fileId).first().catch(() => null);
              if (mSubRow?.subtitles_json) {
                const parsed = JSON.parse(mSubRow.subtitles_json);
                if (Array.isArray(parsed)) boundSubtitles = parsed;
              } else {
                const eSubRow = await db.prepare("SELECT subtitles_json FROM episode_files WHERE telegram_file_id = ?1 LIMIT 1").bind(fileId).first().catch(() => null);
                if (eSubRow?.subtitles_json) {
                  const parsed = JSON.parse(eSubRow.subtitles_json);
                  if (Array.isArray(parsed)) boundSubtitles = parsed;
                }
              }
            }
          } catch (_) {}
        }

        const isSubtitleOnlyRequest = Boolean(body.subtitleOnly);

        // Wenn in der lokalen Sandbox weder TELEGRAM_BOT_TOKEN/BOT_TOKEN noch customBotToken gesetzt ist, liefere saubere Simulations-Bestätigung
        if (!getBotToken(env, effectiveCustomToken)) {
          const simCoverUrl = isSubtitleOnlyRequest
            ? ""
            : await resolveVideoCoverUrlForDelivery(env, { posterUrl, backdropUrl, tmdbId, typeCode }).catch(() => "");
          await recordAndPruneWorkerActivityLog(env, {
            eventType: "delivery",
            status: "success",
            deliveryMode: targetMode,
            method: isSubtitleOnlyRequest ? "sendSubtitle (sandbox)" : (fileId.startsWith("tg_export_") ? "copyMessage (sandbox)" : "sendVideo (sandbox)"),
            title: `${cleanTitle} (${quality})`,
            targetChatId: targetChat,
            durationMs: Date.now() - reqStartMs,
            summary: `Stream „${cleanTitle}“ (${quality}) an ${targetChat} übermittelt (Sandbox${simCoverUrl ? " + 🖼️ Cover" : ""})`
          });
          const simLinkInfo = await resolveOpenMessageInfo({ result: { message_id: Math.floor(Date.now() % 900000) + 100 } });
          return new Response(JSON.stringify({
            ok: true,
            simulated: true,
            targetChat,
            ...simLinkInfo,
            subtitlesSentCount: boundSubtitles.length,
            copiedFromSourceGroup: fileId.startsWith("tg_export_"),
            coverEmbedded: Boolean(simCoverUrl),
            coverUrl: simCoverUrl || null,
            antiSpam: getAntiSpamSnapshot(env, targetChat),
            message: `Stream „${cleanTitle}“ (${quality}) an ${targetChat} übermittelt (Sandbox-Modus).`
          }), { status: 200, headers: corsHeaders });
        }

        // Falls der Nutzer gezielt auf den separaten "💬 Untertitel"-Button geklickt hat: Nur Untertitel senden
        if (isSubtitleOnlyRequest) {
          if (boundSubtitles.length === 0) {
            return new Response(JSON.stringify({ ok: false, error: "Für diese Datei sind keine verknüpften Untertitel hinterlegt." }), { status: 404, headers: corsHeaders });
          }
          let subtitlesSentCount = 0;
          let lastSubRes = null;
          for (const sub of boundSubtitles.slice(0, 6)) {
            if (Number(antiSpamState.floodWaitUntil || 0) > Date.now()) break;
            const subFid = String(sub?.file_id || "").trim();
            if (!subFid) continue;
            const subCap = `💬 *Untertitel:* \`${escapeMd(sub.file_name || "subtitle.srt")}\`\n🎬 *Zu:* ${escapeMd(cleanTitle)}`;
            const sRes = await tgApi(env).deliverMediaOrCopyFromSource(targetChat, subFid, subCap, {
              customBotToken: effectiveCustomToken,
              messageThreadId: targetTopicId,
              sourceBridgeChatId,
              disableCover: true
            }).catch(() => null);
            if (sRes) {
              subtitlesSentCount++;
              lastSubRes = sRes;
            }
          }
          const subLinkInfo = await resolveOpenMessageInfo(lastSubRes);
          return new Response(JSON.stringify({
            ok: subtitlesSentCount > 0,
            targetChat,
            ...subLinkInfo,
            subtitlesSentCount,
            antiSpam: getAntiSpamSnapshot(env, targetChat)
          }), { status: subtitlesSentCount > 0 ? 200 : 500, headers: corsHeaders });
        }

        const sent = await tgApi(env).deliverMediaOrCopyFromSource(targetChat, fileId, caption, {
          customBotToken: effectiveCustomToken,
          messageThreadId: targetTopicId,
          sourceBridgeChatId,
          posterUrl,
          backdropUrl,
          tmdbId,
          typeCode
        });

        if (!sent) {
          // Prüfe ob ein 429 Flood-Wait aufgetreten ist -> automatisch in Warteschleife einreihen!
          if (antiSpamState.floodWaitUntil > Date.now()) {
            const queued429 = await enqueueAntiSpamJob(env, {
              chatId: targetChat,
              title: cleanTitle,
              quality,
              fileId,
              caption,
              targetMode,
              targetTopicId,
              sourceBridgeChatId,
              customBotToken: effectiveCustomToken,
              posterUrl,
              backdropUrl,
              tmdbId,
              typeCode,
              method: methodLabel,
              reason: `Telegram 429 retry_after (${antiSpamState.lastRetryAfterSec || 5}s)`,
              reasonCode: "flood_429",
              scheduledAt: antiSpamState.floodWaitUntil
            }, ctx);
            return new Response(JSON.stringify({
              ok: true,
              queued: true,
              targetChat,
              job: queued429,
              ...await resolveOpenMessageInfo(null),
              resolvedTopicId: targetTopicId,
              resolvedTopicName: targetTopicId ? (topicResolution.topicName || "") : "",
              topicAutoCreated: Boolean(targetTopicId && topicResolution.autoCreated),
              topicRoutingMode: topicResolution.mode || "off",
              antiSpam: getAntiSpamSnapshot(env, targetChat)
            }), { status: 200, headers: corsHeaders });
          }

          const isExportRef = fileId.startsWith("tg_export_");
          const errMsg = isExportRef
            ? "Datei konnte nicht per copyMessage aus der Quellgruppe kopiert werden. Stelle sicher, dass der Bot Mitglied der Quellgruppe und des Ziel-Chats ist."
            : "Telegram-Bot konnte die Datei nicht an den gewählten Chat / die Gruppe senden.";
          await recordAndPruneWorkerActivityLog(env, {
            eventType: "delivery",
            status: "error",
            deliveryMode: targetMode,
            method: isExportRef ? "copyMessage" : "sendVideo",
            title: `${cleanTitle} (${quality})`,
            targetChatId: targetChat,
            durationMs: Date.now() - reqStartMs,
            summary: `Zustellung fehlgeschlagen für „${cleanTitle}“ an ${targetChat}`,
            errorDetails: errMsg
          });
          return new Response(JSON.stringify({
            ok: false,
            error: errMsg,
            antiSpam: getAntiSpamSnapshot(env, targetChat)
          }), { status: 500, headers: corsHeaders });
        }

        // Automatisch verknüpfte Untertitel (.srt / .vtt / .sub) direkt nach dem Video mitsenden (gedeckelt + 429-Schutz)!
        let subtitlesSentCount = 0;
        if (boundSubtitles.length > 0) {
          for (const sub of boundSubtitles.slice(0, 6)) {
            if (Number(antiSpamState.floodWaitUntil || 0) > Date.now()) break;
            const subFid = String(sub?.file_id || "").trim();
            if (!subFid) continue;
            const subCap = `💬 *Untertitel:* \`${escapeMd(sub.file_name || "subtitle.srt")}\`\n🎬 *Zu:* ${escapeMd(cleanTitle)}`;
            const sRes = await tgApi(env).deliverMediaOrCopyFromSource(targetChat, subFid, subCap, {
              customBotToken: effectiveCustomToken,
              messageThreadId: targetTopicId,
              sourceBridgeChatId,
              disableCover: true
            }).catch(() => null);
            if (sRes) subtitlesSentCount++;
          }
        }

        // Selbstheilung: Falls das gespeicherte Auto-Topic gelöscht wurde (400 Fallback auf Hauptchat), veralteten Mapping-Eintrag sofort bereinigen
        if (sent.topicFallbackTriggered && topicResolution?.topicKey) {
          targetTopicId = "";
          await invalidateDeliveryTopicEntry(env, auth.chatId, targetChat, topicResolution.topicKey);
        }

        await recordAndPruneWorkerActivityLog(env, {
          eventType: "delivery",
          status: "success",
          deliveryMode: targetMode,
          method: sent.copiedFromSourceGroup ? (sent.coverEmbedded ? "copyMessage + editMediaCover" : "copyMessage") : (sent.coverEmbedded ? "sendVideo (cover)" : "sendVideo"),
          title: `${cleanTitle} (${quality})`,
          targetChatId: targetChat,
          harvestedFileId: sent.harvestedFileId || null,
          durationMs: Date.now() - reqStartMs,
          summary: `„${cleanTitle}“ (${quality}) erfolgreich an ${targetChat}${targetTopicId ? ` (Topic ${targetTopicId}${topicResolution.topicName ? `: ${topicResolution.topicName}` : ""})` : ""} gesendet${sent.coverEmbedded ? " (+ 🖼️ Cover)" : ""}${subtitlesSentCount > 0 ? ` (+${subtitlesSentCount} UT)` : ""}`
        });
        const sentLinkInfo = await resolveOpenMessageInfo(sent);
        return new Response(JSON.stringify({
          ok: true,
          targetChat,
          ...sentLinkInfo,
          resolvedTopicId: targetTopicId,
          resolvedTopicName: targetTopicId ? (topicResolution.topicName || "") : "",
          topicAutoCreated: Boolean(targetTopicId && topicResolution.autoCreated),
          topicRoutingMode: topicResolution.mode || "off",
          topicFallbackTriggered: Boolean(sent.topicFallbackTriggered),
          subtitlesSentCount,
          copiedFromSourceGroup: Boolean(sent.copiedFromSourceGroup),
          harvestedFileId: sent.harvestedFileId || null,
          coverEmbedded: Boolean(sent.coverEmbedded),
          coverUrl: sent.coverUrl || null,
          antiSpam: getAntiSpamSnapshot(env, targetChat)
        }), { status: 200, headers: corsHeaders });
      }

      // Moderne Telegram Bot API 7.0+ Batch-Zustellung (copyMessages: bis zu 100 Episoden/Teile in 1 API-Aufruf)
      if (path === "/api/tma/stream-batch" && request.method === "POST") {
        const reqStartMs = Date.now();
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Im Gast-Modus nicht verfügbar. Bitte zuerst einloggen oder über Telegram öffnen." }), { status: 401, headers: corsHeaders });
        }
        if (!hasVipStreamAccess && !auth.user?.isAdmin) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – VIP-/Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({ ok: false, code: "VIP_OR_ADMIN_REQUIRED", error: "Streams & Qualitäten sind exklusiv für VIP-Mitglieder und Administratoren freigeschaltet." }), { status: 403, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin) {
          const batchRl = checkScopedRateLimit(streamBatchUserRateMap, `stream-batch:${auth.chatId}`, 10, 60000);
          if (batchRl.blocked) {
            return buildRateLimit429Response(corsHeaders, batchRl.waitSec, "Zu viele Batch-Anfragen. Bitte kurz warten.");
          }
        }
        const body = await readJsonBodyObject(request);
        const rawItems = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
        const items = rawItems.filter(it => it && String(it.fileId || "").trim());
        if (items.length === 0) {
          return new Response(JSON.stringify({ ok: false, error: "Keine gültigen Stream-Einträge im Batch." }), { status: 400, headers: corsHeaders });
        }

        const savedDeliv = (settings && settings.deliveryConfig && typeof settings.deliveryConfig === "object")
          ? settings.deliveryConfig
          : {};
        const targetMode = String(body.targetMode || savedDeliv.targetMode || "dm").trim();
        const targetGroupChatId = String(body.targetGroupChatId || savedDeliv.targetGroupChatId || "").trim();
        const explicitTopicOverride = String(body.targetTopicId || "").trim();
        const requestedTopicMode = String(body.topicRoutingMode || savedDeliv.topicRoutingMode || "off").trim();
        const sourceBridgeChatId = String(body.sourceBridgeChatId || savedDeliv.sourceBridgeChatId || "").trim();
        const isAdminStreamCaller = Boolean(auth.user?.isAdmin);
        const bodyCustomToken = String(body.customBotToken || "").trim();
        if (bodyCustomToken && !/^\d{5,15}:[A-Za-z0-9_-]{20,100}$/.test(bodyCustomToken)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültiges Custom-Bot-Token Format." }), { status: 400, headers: corsHeaders });
        }
        const savedCustomToken = String(savedDeliv.customBotToken || "").trim();
        // Globale Admin-KV-Keys (TG_CUSTOM_BOT_TOKEN / TG_DEFAULT_CHAT_ID) niemals für Nicht-Admins laden (IDOR-/Spam-Schutz)
        const needsKvBotToken = isAdminStreamCaller && !bodyCustomToken && !savedCustomToken;
        const isGroupDelivery = targetMode === "group" && Boolean(targetGroupChatId);
        const wantsDefaultChatLookup = isAdminStreamCaller && !isGroupDelivery && !String(body.chatId || "").trim();
        const [rawKvBotToken, rawKvDefaultChatIdEarly] = await Promise.all([
          needsKvBotToken ? kvCachedGetRaw(env, "TG_CUSTOM_BOT_TOKEN", "MOVIE_SAVED", { ttlMs: 300000 }) : Promise.resolve(""),
          wantsDefaultChatLookup ? kvCachedGetRaw(env, "TG_DEFAULT_CHAT_ID", "MOVIE_SAVED", { ttlMs: 300000 }) : Promise.resolve("")
        ]);
        const kvBotToken = isAdminStreamCaller ? String(rawKvBotToken || "").trim() : "";
        const effectiveCustomToken = String(bodyCustomToken || savedCustomToken || kvBotToken || "").trim();
        const usingOwnCustomBot = Boolean(effectiveCustomToken && effectiveCustomToken !== getBotToken(env));
        const kvDefaultChatId = isAdminStreamCaller ? String(rawKvDefaultChatIdEarly || "").trim() : "";
        let targetChat = "";
        if (isGroupDelivery) {
          if (!isAdminStreamCaller && !usingOwnCustomBot && !targetGroupChatId.startsWith("-")) {
            return new Response(JSON.stringify({ ok: false, error: "Gruppen-Zustellung über den Haupt-Bot erfordert eine gültige Gruppen-/Kanal-ID (beginnend mit -)." }), { status: 403, headers: corsHeaders });
          }
          targetChat = targetGroupChatId;
        } else {
          targetChat = isAdminStreamCaller
            ? String(body.chatId || kvDefaultChatId || auth.chatId || "").trim()
            : (usingOwnCustomBot
                ? String(body.chatId || auth.chatId || "").trim()
                : String(auth.chatId || "").trim());
        }
        if (!targetChat || targetChat === "guest") {
          return new Response(JSON.stringify({ ok: false, error: "Bitte gültige Ziel-Chat-ID (bzw. Gruppen-ID) angeben." }), { status: 400, headers: corsHeaders });
        }
        // Thema für den gesamten Staffel-/Batch-Versand EINMALIG auflösen/erstellen (z. B. 1 Serien-Topic für alle 10 Episoden!)
        const firstBatchItem = items[0] || {};
        const batchTopicResolution = await resolveOrCreateDeliveryTopic(env, {
          ownerChatId: auth.chatId,
          targetChatId: targetChat,
          explicitTopicId: explicitTopicOverride,
          savedDeliv,
          topicRoutingMode: requestedTopicMode,
          typeCode: String(body.typeCode || firstBatchItem.typeCode || "").trim(),
          tmdbId: body.tmdbId || firstBatchItem.tmdbId || null,
          title: String(body.batchTitle || firstBatchItem.title || "").trim(),
          seriesTitle: String(body.seriesTitle || firstBatchItem.seriesTitle || "").trim(),
          customBotToken: effectiveCustomToken
        });
        const targetTopicId = String(batchTopicResolution.topicId || "").trim();

        const buildOpenLink = async (firstMsgId = null) => {
          const cleanTopic = targetTopicId && /^\d+$/.test(targetTopicId) ? targetTopicId : "";
          const targetStr = String(targetChat || "").trim();
          let resolvedBotUsername = "";
          if (usingOwnCustomBot) {
            resolvedBotUsername = String(body.customBotUsername || savedDeliv.customBotUsername || "").replace(/^@/, "").trim();
            if (!resolvedBotUsername && effectiveCustomToken) {
              const customBotEnv = { ...env, TELEGRAM_BOT_TOKEN: effectiveCustomToken, BOT_TOKEN: effectiveCustomToken, _isCustomBotWebhook: true };
              resolvedBotUsername = await tgApi(customBotEnv).getBotUsername(customBotEnv).catch(() => "");
            }
          } else if (getBotToken(env)) {
            resolvedBotUsername = await tgApi(env).getBotUsername(env).catch(() => "");
          }
          resolvedBotUsername = String(resolvedBotUsername || "").replace(/^@/, "").trim();
          // Öffentliche Gruppe/Kanal über @username (nur im Gruppen-Modus!)
          if (targetMode === "group" && targetStr.startsWith("@")) {
            const cleanGroupUser = targetStr.replace(/^@/, "").trim();
            if (/^[A-Za-z0-9_]{3,64}$/.test(cleanGroupUser)) {
              const pathSuffix = firstMsgId
                ? (cleanTopic ? `/${cleanTopic}/${firstMsgId}` : `/${firstMsgId}`)
                : (cleanTopic ? `/${cleanTopic}` : "");
              return {
                messageId: firstMsgId,
                openMessageUrl: `https://t.me/${cleanGroupUser}${pathSuffix}`,
                isDirectMessageLink: Boolean(firstMsgId),
                botUsername: resolvedBotUsername
              };
            }
          }
          // Private Supergruppe/Kanal (-100...)
          if (targetStr.startsWith("-100")) {
            const internalId = targetStr.slice(4);
            if (/^\d+$/.test(internalId)) {
              const pathSuffix = firstMsgId
                ? (cleanTopic ? `/${cleanTopic}/${firstMsgId}` : `/${firstMsgId}`)
                : (cleanTopic ? `/${cleanTopic}` : "");
              return {
                messageId: firstMsgId,
                openMessageUrl: `https://t.me/c/${internalId}${pathSuffix}`,
                isDirectMessageLink: Boolean(firstMsgId),
                botUsername: resolvedBotUsername
              };
            }
          }
          // Private DM: sauber zurück zum Bot-Chat (niemals User-Self-Link)
          return {
            messageId: firstMsgId,
            openMessageUrl: resolvedBotUsername ? `https://t.me/${resolvedBotUsername}` : "",
            isDirectMessageLink: false,
            botUsername: resolvedBotUsername
          };
        };

        const batchLabel = String(body.batchLabel || items[0]?.title || "Batch-Versand").trim().slice(0, 80);
        const effToken = getBotToken(env, effectiveCustomToken);

        // Sandbox-Simulation falls kein Bot-Token gesetzt
        if (!effToken) {
          const simLink = await buildOpenLink(Math.floor(Date.now() % 900000) + 100);
          return new Response(JSON.stringify({
            ok: true,
            simulated: true,
            targetChat,
            ...simLink,
            method: "copyMessages (sandbox)",
            sentCount: items.length,
            queuedCount: 0,
            failedCount: 0,
            batchApiCalls: 1,
            deliveredIndices: items.map((_, i) => i),
            antiSpam: getAntiSpamSnapshot(env, targetChat)
          }), { status: 200, headers: corsHeaders });
        }

        await hydrateAntiSpamStateFromStorage(env);
        let sentCount = 0;
        let queuedCount = 0;
        let failedCount = 0;
        let batchApiCalls = 0;
        let firstDeliveredMessageId = null;
        let usedCopyMessages = false;
        let usedSingleFallback = false;
        const deliveredIndices = [];

        const buildItemCaption = (it) => {
          const cleanTitle = String(it.title || "Stream").trim();
          const quality = String(it.quality || "1080p").trim();
          const fileSizeStr = formatFileSizeBytes(it.fileSize);
          const tagsStr = String(it.tags || "").trim();
          const extraLines = [
            `🎞️ *Qualität:* \`${escapeMd(quality)}\``,
            fileSizeStr ? `📦 *Größe:* \`${escapeMd(fileSizeStr)}\`` : "",
            tagsStr ? `🏷️ *Info:* \`${escapeMd(tagsStr)}\`` : ""
          ].filter(Boolean).join("\n");
          return `🎬 *${escapeMd(cleanTitle)}*\n${extraLines}`;
        };

        const pendingSingleQueueJobs = [];
        const enqueueOrSendSingle = async (it, itemIdx) => {
          const fid = String(it.fileId || "").trim();
          const cap = buildItemCaption(it);
          const mLabel = fid.startsWith("tg_export_") ? "copyMessage" : "sendVideo";
          const slot = evaluateAntiSpamSlot(targetChat, mLabel, true);
          if (!slot.canSendNow) {
            pendingSingleQueueJobs.push({
              chatId: targetChat,
              title: String(it.title || "Stream").trim(),
              quality: String(it.quality || "1080p").trim(),
              fileId: fid,
              caption: cap,
              targetMode,
              targetTopicId,
              sourceBridgeChatId,
              customBotToken: effectiveCustomToken,
              posterUrl: String(it.posterUrl || ""),
              backdropUrl: String(it.backdropUrl || ""),
              tmdbId: it.tmdbId ? Number(it.tmdbId) : null,
              typeCode: String(it.typeCode || ""),
              method: mLabel,
              reason: slot.reason,
              reasonCode: slot.reasonCode,
              scheduledAt: slot.scheduledAt
            });
            queuedCount += 1;
            deliveredIndices.push(itemIdx);
            return;
          }
          const sent = await tgApi(env).deliverMediaOrCopyFromSource(targetChat, fid, cap, {
            customBotToken: effectiveCustomToken,
            messageThreadId: targetTopicId,
            sourceBridgeChatId,
            posterUrl: String(it.posterUrl || ""),
            backdropUrl: String(it.backdropUrl || ""),
            tmdbId: it.tmdbId ? Number(it.tmdbId) : null,
            typeCode: String(it.typeCode || ""),
            autoHarvestFileId: false
          }).catch(() => null);
          if (sent && sent.ok) {
            sentCount += 1;
            usedSingleFallback = true;
            if (!firstDeliveredMessageId && sent?.result?.message_id) {
              firstDeliveredMessageId = Number(sent.result.message_id);
            }
            deliveredIndices.push(itemIdx);
          } else {
            // Bei 429 oder temporärem Fehler sauber gebündelt in Queue legen statt zu verlieren
            const retrySlot = evaluateAntiSpamSlot(targetChat, mLabel, false);
            const safeFloodUntilSingle = Number.isFinite(Number(antiSpamState.floodWaitUntil)) ? Number(antiSpamState.floodWaitUntil) : 0;
            if (safeFloodUntilSingle > Date.now()) {
              pendingSingleQueueJobs.push({
                chatId: targetChat,
                title: String(it.title || "Stream").trim(),
                quality: String(it.quality || "1080p").trim(),
                fileId: fid,
                caption: cap,
                targetMode,
                targetTopicId,
                sourceBridgeChatId,
                customBotToken: effectiveCustomToken,
                posterUrl: String(it.posterUrl || ""),
                backdropUrl: String(it.backdropUrl || ""),
                tmdbId: it.tmdbId ? Number(it.tmdbId) : null,
                typeCode: String(it.typeCode || ""),
                method: mLabel,
                reason: "Telegram 429 Cooldown",
                reasonCode: "FLOOD_WAIT_429",
                scheduledAt: Math.max(Date.now() + 2500, safeFloodUntilSingle, Number(retrySlot.scheduledAt) || 0)
              });
              queuedCount += 1;
              deliveredIndices.push(itemIdx);
            } else {
              failedCount += 1;
            }
          }
        };

        // Gruppiere aufeinanderfolgende tg_export_-Einträge desselben Quellkanals mit strikt aufsteigender message_id
        let cursor = 0;
        let batchTopicFallbackTriggered = false;
        while (cursor < items.length) {
          const curItem = items[cursor];
          const curRef = parseTgExportRef(curItem.fileId, env, sourceBridgeChatId);
          if (curRef) {
            const runItems = [{ item: curItem, idx: cursor, ref: curRef }];
            let look = cursor + 1;
            while (look < items.length && runItems.length < 100) {
              const nxtItem = items[look];
              const nxtRef = parseTgExportRef(nxtItem.fileId, env, sourceBridgeChatId);
              if (
                nxtRef &&
                nxtRef.fromChatId === curRef.fromChatId &&
                nxtRef.messageId > runItems[runItems.length - 1].ref.messageId
              ) {
                runItems.push({ item: nxtItem, idx: look, ref: nxtRef });
                look++;
              } else {
                break;
              }
            }

            if (runItems.length >= 2) {
              const slotCheck = evaluateAntiSpamSlot(targetChat, "copyMessages", true);
              if (slotCheck.canSendNow) {
                const msgIds = runItems.map(r => r.ref.messageId);
                batchApiCalls += 1;
                const bRes = await tgApi(env).copyMessagesBatch(targetChat, curRef.fromChatId, msgIds, {
                  customBotToken: effectiveCustomToken,
                  messageThreadId: batchTopicFallbackTriggered ? "" : targetTopicId
                });
                if (bRes && bRes.ok) {
                  usedCopyMessages = true;
                  sentCount += runItems.length;
                  if (bRes.topicFallbackTriggered) {
                    batchTopicFallbackTriggered = true;
                  }
                  if (!firstDeliveredMessageId && bRes.firstMessageId) {
                    firstDeliveredMessageId = bRes.firstMessageId;
                  }
                  for (const r of runItems) deliveredIndices.push(r.idx);
                  cursor = look;
                  continue;
                }
                if (bRes && bRes.throttled429) {
                  // Alle verbleibenden Einträge gebündelt in 1x D1-Batch + 1x Persistenz einreihen (verhindert 100x Write-Sturm!)
                  const safeFloodUntilBatch = Number.isFinite(Number(antiSpamState.floodWaitUntil)) ? Number(antiSpamState.floodWaitUntil) : 0;
                  const floodScheduledAt = Math.max(Date.now() + 2500, safeFloodUntilBatch);
                  const batchJobs429 = [];
                  for (let k = cursor; k < items.length; k++) {
                    const rem = items[k];
                    const remFid = String(rem.fileId || "").trim();
                    batchJobs429.push({
                      chatId: targetChat,
                      title: String(rem.title || "Stream").trim(),
                      quality: String(rem.quality || "1080p").trim(),
                      fileId: remFid,
                      caption: buildItemCaption(rem),
                      targetMode,
                      targetTopicId,
                      sourceBridgeChatId,
                      customBotToken: effectiveCustomToken,
                      posterUrl: String(rem.posterUrl || ""),
                      backdropUrl: String(rem.backdropUrl || ""),
                      tmdbId: rem.tmdbId ? Number(rem.tmdbId) : null,
                      typeCode: String(rem.typeCode || ""),
                      method: remFid.startsWith("tg_export_") ? "copyMessages" : "sendVideo",
                      reason: `Telegram 429 (${bRes.retryAfter || 5}s)`,
                      reasonCode: "FLOOD_WAIT_429",
                      scheduledAt: floodScheduledAt
                    });
                    queuedCount += 1;
                    deliveredIndices.push(k);
                  }
                  await enqueueAntiSpamJobsBatch(env, batchJobs429, ctx);
                  break;
                }
                // Nicht-429 Fehler bei copyMessages (z. B. 1 gelöschte Quelle): sauber einzeln durchprobieren
                for (const r of runItems) {
                  await enqueueOrSendSingle(r.item, r.idx);
                }
                cursor = look;
                continue;
              } else {
                // Slot gerade im Cooldown -> gebündelt in 1x D1-Batch einreihen (drainAntiSpamQueue nutzt dann copyMessages!)
                const batchJobsCooldown = [];
                for (const r of runItems) {
                  const runFid = String(r.item.fileId || "").trim();
                  batchJobsCooldown.push({
                    chatId: targetChat,
                    title: String(r.item.title || "Stream").trim(),
                    quality: String(r.item.quality || "1080p").trim(),
                    fileId: runFid,
                    caption: buildItemCaption(r.item),
                    targetMode,
                    targetTopicId,
                    sourceBridgeChatId,
                    customBotToken: effectiveCustomToken,
                    posterUrl: String(r.item.posterUrl || ""),
                    backdropUrl: String(r.item.backdropUrl || ""),
                    tmdbId: r.item.tmdbId ? Number(r.item.tmdbId) : null,
                    typeCode: String(r.item.typeCode || ""),
                    method: runFid.startsWith("tg_export_") ? "copyMessages" : "sendVideo",
                    reason: slotCheck.reason,
                    reasonCode: slotCheck.reasonCode,
                    scheduledAt: slotCheck.scheduledAt
                  });
                  queuedCount += 1;
                  deliveredIndices.push(r.idx);
                }
                await enqueueAntiSpamJobsBatch(env, batchJobsCooldown, ctx);
                cursor = look;
                continue;
              }
            }
          }

          await enqueueOrSendSingle(curItem, cursor);
          cursor += 1;
        }
        if (pendingSingleQueueJobs.length > 0) {
          await enqueueAntiSpamJobsBatch(env, pendingSingleQueueJobs, ctx);
        }
        if (batchTopicFallbackTriggered && batchTopicResolution?.topicKey) {
          await invalidateDeliveryTopicEntry(env, auth.chatId, targetChat, batchTopicResolution.topicKey);
        }

        const resolvedMethod = usedCopyMessages
          ? (usedSingleFallback ? "copyMessages + fallback" : "copyMessages")
          : (queuedCount > 0 && sentCount === 0 ? "antiSpamQueue" : "copyMessage/sendVideo");

        await recordAndPruneWorkerActivityLog(env, {
          eventType: "delivery",
          status: sentCount + queuedCount > 0 ? "success" : "error",
          deliveryMode: targetMode,
          method: `${resolvedMethod} (x${items.length})`,
          title: batchLabel,
          targetChatId: targetChat,
          durationMs: Date.now() - reqStartMs,
          summary: `⚡ Batch „${batchLabel}“: ${sentCount} sofort (${batchApiCalls} copyMessages-Calls), ${queuedCount} Queue, ${failedCount} Fehler`
        });

        const linkInfo = await buildOpenLink(firstDeliveredMessageId);
        return new Response(JSON.stringify({
          ok: sentCount + queuedCount > 0,
          targetChat,
          ...linkInfo,
          resolvedTopicId: targetTopicId,
          resolvedTopicName: targetTopicId ? (batchTopicResolution.topicName || "") : "",
          topicAutoCreated: Boolean(targetTopicId && batchTopicResolution.autoCreated),
          topicRoutingMode: batchTopicResolution.mode || "off",
          method: resolvedMethod,
          sentCount,
          queuedCount,
          failedCount,
          batchApiCalls,
          deliveredIndices,
          antiSpam: getAntiSpamSnapshot(env, targetChat),
          _workerHealth: typeof buildWorkerHealthSnapshot === "function" ? buildWorkerHealthSnapshot({ route: path }) : null
        }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/custom-bot/verify" && request.method === "POST") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Anmeldung erforderlich (HTTP 401)." }), { status: 401, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin && !hasVipStreamAccess) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – VIP-/Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({ ok: false, code: "VIP_OR_ADMIN_REQUIRED", error: "Zugriff verweigert: Nur für angemeldete VIP-Nutzer oder Administratoren." }), { status: 403, headers: corsHeaders });
        }
        const customVerifyRate = checkScopedRateLimit(customBotVerifyRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 8, 60000);
        if (customVerifyRate.blocked) {
          return buildRateLimit429Response(corsHeaders, customVerifyRate.waitSec, "Zu viele Bot-Prüfungen in kurzer Zeit. Bitte kurz warten.");
        }
        const reqStartMs = Date.now();
        const body = await readJsonBodyObject(request);
        const botToken = String(body.botToken || "").trim();
        if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) {
          return new Response(JSON.stringify({ ok: false, error: "Ungültiges Telegram Bot-Token Format." }), { status: 400, headers: corsHeaders });
        }
        // Selbst-Aussperrung verhindern: Niemals den Haupt-Bot als Custom-Bot registrieren (sonst wird /webhook überschrieben & danach mit 403 blockiert!)
        const configuredMainToken = getBotToken(env);
        const isMainBotToken = Boolean(
          configuredMainToken &&
          (typeof timingSafeEqualStr === "function"
            ? timingSafeEqualStr(botToken, configuredMainToken)
            : botToken === configuredMainToken)
        );
        if (isMainBotToken) {
          return new Response(JSON.stringify({
            ok: false,
            code: "MAIN_BOT_PROTECTED",
            error: "Dieses Token gehört bereits zum Haupt-Bot! Verbinde den Haupt-Bot niemals als Custom-Bot (sonst wird /webhook überschrieben). Nutze stattdessen Admin ▸ Bot & Einstellungen ▸ Webhook."
          }), { status: 400, headers: corsHeaders });
        }
        const meRes = await fetchWithTimeout(`https://api.telegram.org/bot${botToken}/getMe`, {}, 4000);
        let meJson = null;
        if (meRes && meRes.ok) {
          meJson = await meRes.json().catch(() => null);
        } else {
          cancelResponseBody(meRes);
        }
        if (!meJson || !meJson.ok || !meJson.result) {
          await recordAndPruneWorkerActivityLog(env, {
            eventType: "token_check",
            status: "error",
            deliveryMode: "custom_bot",
            method: "getMe",
            title: "Custom Bot Verifizierung",
            targetChatId: auth.chatId,
            durationMs: Date.now() - reqStartMs,
            summary: "Bot-Token wurde von der Telegram API abgelehnt",
            errorDetails: meJson?.description || "Unauthorized / invalid token"
          });
          return new Response(JSON.stringify({ ok: false, error: "Bot-Token wurde von der Telegram API abgelehnt." }), { status: 400, headers: corsHeaders });
        }
        const botUsername = meJson.result.username || "";
        const firstName = meJson.result.first_name || "CustomBot";
        const baseWebhookOrigin = resolveCleanWorkerOrigin(env, url.origin);
        const webhookUrl = `${baseWebhookOrigin}/api/telegram/custom-webhook?botToken=${encodeURIComponent(botToken)}`;
        const customSecretToken = typeof computeCustomBotWebhookSecret === "function"
          ? await computeCustomBotWebhookSecret(env, botToken)
          : "";
        let webhookRegistered = false;
        if (body.registerWebhook) {
          try {
            const setWebhookPayload = {
              url: webhookUrl,
              max_connections: 10,
              allowed_updates: ["message", "channel_post", "callback_query", "inline_query"]
            };
            if (customSecretToken) {
              setWebhookPayload.secret_token = customSecretToken;
            }
            const whRes = await fetchWithTimeout(`https://api.telegram.org/bot${botToken}/setWebhook`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(setWebhookPayload)
            }, 4500);
            let whJson = null;
            if (whRes && whRes.ok) {
              whJson = await whRes.json().catch(() => null);
            } else {
              cancelResponseBody(whRes);
            }
            webhookRegistered = Boolean(whJson && whJson.ok);
            if (webhookRegistered && customSecretToken && typeof saveEntityToD1 === "function") {
              await saveEntityToD1(env, `custom_bot_reg_${customSecretToken.slice(0, 24)}`, "custom_bot_reg", {
                ownerChatId: String(auth.chatId || ""),
                botId: Number(meJson.result.id || 0),
                botUsername,
                registeredAt: Date.now()
              }).catch(() => {});
            }
          } catch (e) {}
        }
        await recordAndPruneWorkerActivityLog(env, {
          eventType: webhookRegistered ? "webhook" : "token_check",
          status: "success",
          deliveryMode: "custom_bot",
          method: webhookRegistered ? "getMe + setWebhook" : "getMe",
          title: `@${botUsername || firstName}`,
          targetChatId: auth.chatId,
          durationMs: Date.now() - reqStartMs,
          summary: `Custom Bot @${botUsername || firstName} verifiziert${webhookRegistered ? " & Webhook mit Secret-Token verbunden" : ""}`
        });
        return new Response(JSON.stringify({
          ok: true,
          botId: meJson.result.id,
          botUsername,
          firstName,
          webhookUrl,
          webhookRegistered,
          hasSecretToken: Boolean(customSecretToken)
        }), { status: 200, headers: corsHeaders });
      }

      if (path === "/api/tma/activity-log") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Anmeldung erforderlich (HTTP 401)." }), { status: 401, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin && !hasVipStreamAccess) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – VIP-/Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({ ok: false, code: "VIP_OR_ADMIN_REQUIRED", error: "Zugriff verweigert: VIP- oder Admin-Status erforderlich." }), { status: 403, headers: corsHeaders });
        }
        if (request.method === "GET") {
          const result = await recordAndPruneWorkerActivityLog(env, null, null);
          const scopedEntries = auth.user?.isAdmin
            ? result.entries
            : (Array.isArray(result.entries) ? result.entries.filter(it => String(it?.targetChatId || "") === String(auth.chatId)) : []);
          return new Response(JSON.stringify({
            ok: true,
            retentionDays: result.retentionDays,
            ttlSeconds: result.ttlSeconds,
            prunedCount: result.prunedCount,
            entries: scopedEntries
          }), { status: 200, headers: corsHeaders });
        }
        if (request.method === "POST") {
          if (!auth.user?.isAdmin) {
            if (auth.d1Unavailable) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Admin-Prüfung bitte gleich erneut versuchen.",
                retryAfterSec: 4
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
            }
            return new Response(JSON.stringify({ ok: false, error: "Zugriff verweigert: Nur Administratoren dürfen das Activity-Log ändern." }), { status: 403, headers: corsHeaders });
          }
          const body = await readJsonBodyObject(request);
          if (body.action === "clear_log") {
            const retentionDays = await getWorkerRetentionDays(env, settings?.deliveryConfig?.retentionDays);
            memoryFallback.set("TG_ACTIVITY_LOG_JSON", []);
            memoryFallback.set("TG_ACTIVITY_LOG_JSON_ts", Date.now());
            const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
            if (hasD1 && typeof saveEntityToD1 === "function") {
              await saveEntityToD1(env, "TG_ACTIVITY_LOG_JSON", "activity_log", []);
            } else {
              await kvStageWrite(env, "TG_ACTIVITY_LOG_JSON", [], {
                bindingName: "MOVIE_SAVED",
                expirationTtl: retentionDays * 86400,
                flushNow: true
              });
            }
            return new Response(JSON.stringify({ ok: true, entries: [], retentionDays }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "set_retention") {
            const nextDays = normalizeWorkerRetentionDays(body.retentionDays);
            const result = await recordAndPruneWorkerActivityLog(env, null, nextDays);
            return new Response(JSON.stringify({
              ok: true,
              retentionDays: result.retentionDays,
              ttlSeconds: result.ttlSeconds,
              prunedCount: result.prunedCount,
              entries: result.entries
            }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: false, error: "Unbekannte Aktion." }), { status: 400, headers: corsHeaders });
        }
      }

      if (path === "/api/tma/anti-spam-queue") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            error: "Anmeldung erforderlich (HTTP 401).",
            authFailureReason: auth.authFailureReason || "no_credentials"
          }), { status: 401, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin && !hasVipStreamAccess) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – Berechtigungsprüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({
            ok: false,
            code: "VIP_OR_ADMIN_REQUIRED",
            error: "Zugriff verweigert: VIP- oder Admin-Status erforderlich."
          }), { status: 403, headers: corsHeaders });
        }
        const isAdminAntiSpamCaller = Boolean(auth.user?.isAdmin);
        if (!isAdminAntiSpamCaller) {
          const asRl = checkScopedRateLimit(antiSpamPollUserRateMap, `antispam:${auth.chatId}`, 60, 60000);
          if (asRl.blocked) {
            return buildRateLimit429Response(corsHeaders, asRl.waitSec, "Zu viele Status-Abfragen. Bitte kurz warten.");
          }
        }
        await hydrateAntiSpamStateFromStorage(env, { refreshIfStale: true, minRefreshMs: 10000 });
        const focusChat = isAdminAntiSpamCaller
          ? String(url.searchParams.get("chatId") || auth.chatId || "").trim()
          : String(auth.chatId || "").trim();
        const scopeAntiSpamSnapshot = (snap) => {
          if (isAdminAntiSpamCaller || !snap || typeof snap !== "object") return snap;
          const ownId = String(auth.chatId || "");
          const ownQueue = Array.isArray(snap.queue) ? snap.queue.filter(it => String(it?.chatId || "") === ownId) : [];
          const ownRecent = Array.isArray(snap.recentDrained) ? snap.recentDrained.filter(it => String(it?.chatId || "") === ownId) : [];
          return {
            ...snap,
            queueLength: ownQueue.length,
            queue: ownQueue,
            recentDrained: ownRecent
          };
        };
        if (request.method === "GET") {
          const hasOwnQueuedItems = isAdminAntiSpamCaller || antiSpamState.queue.some(it => String(it?.chatId || "") === String(auth.chatId || ""));
          const shouldDrain = url.searchParams.get("drain") !== "0" && antiSpamState.queue.length > 0 && hasOwnQueuedItems;
          if (shouldDrain) {
            const drained = await drainAntiSpamQueue(env, 4, false);
            return new Response(JSON.stringify({
              ok: true,
              drainedCount: drained.drainedCount,
              snapshot: scopeAntiSpamSnapshot(getAntiSpamSnapshot(env, focusChat)),
              ...(isAdminAntiSpamCaller && typeof buildWorkerHealthSnapshot === "function" ? { _workerHealth: buildWorkerHealthSnapshot({ route: path }) } : {})
            }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({
            ok: true,
            drainedCount: 0,
            snapshot: scopeAntiSpamSnapshot(getAntiSpamSnapshot(env, focusChat)),
            ...(isAdminAntiSpamCaller && typeof buildWorkerHealthSnapshot === "function" ? { _workerHealth: buildWorkerHealthSnapshot({ route: path }) } : {})
          }), { status: 200, headers: corsHeaders });
        }
        if (request.method === "POST") {
          if (!auth.user?.isAdmin) {
            if (auth.d1Unavailable) {
              return new Response(JSON.stringify({
                ok: false,
                code: "D1_TEMPORARILY_UNAVAILABLE",
                error: "Datenbank vorübergehend überlastet – Admin-Prüfung bitte gleich erneut versuchen.",
                retryAfterSec: 4
              }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
            }
            return new Response(JSON.stringify({ ok: false, error: "Zugriff verweigert: Nur Administratoren dürfen die Anti-Spam-Warteschlange steuern." }), { status: 403, headers: corsHeaders });
          }
          const body = await readJsonBodyObject(request);
          const action = String(body.action || "drain").trim();
          if (action === "drain") {
            const drained = await drainAntiSpamQueue(env, Number(body.maxJobs) || 8, Boolean(body.forceImmediate));
            return new Response(JSON.stringify({
              ok: true,
              drainedCount: drained.drainedCount,
              snapshot: getAntiSpamSnapshot(env, focusChat)
            }), { status: 200, headers: corsHeaders });
          }
          if (action === "simulate_burst") {
            const count = Math.min(15, Math.max(2, Number(body.count) || 5));
            const simChat = String(body.chatId || focusChat || "-1001987654321").trim();
            const simMode = String(body.targetMode || (simChat.startsWith("-") ? "group" : "dm")).trim();
            const sampleTitles = [
              { title: "Dune: Part Two", quality: "4K HDR" },
              { title: "Severance S02E01 - Hello, Ms. Cobel", quality: "1080p" },
              { title: "The Batman", quality: "4K DV" },
              { title: "Fallout S01E01 - The End", quality: "1080p" },
              { title: "Oppenheimer (CD1)", quality: "4K IMAX" },
              { title: "Oppenheimer (CD2)", quality: "4K IMAX" },
              { title: "Shōgun S01E01 - Anjin", quality: "1080p" }
            ];
            let immediateCount = 0;
            let queuedCount = 0;
            for (let i = 0; i < count; i++) {
              const sample = sampleTitles[i % sampleTitles.length];
              const slot = evaluateAntiSpamSlot(simChat, "sendVideo", true);
              if (slot.canSendNow) {
                immediateCount += 1;
                await recordAndPruneWorkerActivityLog(env, {
                  eventType: "delivery",
                  status: "success",
                  deliveryMode: simMode,
                  method: "sendVideo (Burst #1 Immediate)",
                  title: `${sample.title} (${sample.quality})`,
                  targetChatId: simChat,
                  durationMs: 42,
                  summary: `⚡ Burst #1 sofort zugestellt an ${simChat} (innerhalb Limit)`
                });
              } else {
                queuedCount += 1;
                await enqueueAntiSpamJob(env, {
                  chatId: simChat,
                  title: sample.title,
                  quality: sample.quality,
                  fileId: `sim_burst_${Date.now()}_${i}`,
                  caption: `🎬 *${sample.title}* (${sample.quality})`,
                  targetMode: simMode,
                  method: "sendVideo",
                  reason: slot.reason,
                  reasonCode: slot.reasonCode,
                  scheduledAt: slot.scheduledAt
                }, ctx);
              }
            }
            return new Response(JSON.stringify({
              ok: true,
              immediateCount,
              queuedCount,
              snapshot: getAntiSpamSnapshot(env, simChat)
            }), { status: 200, headers: corsHeaders });
          }
          if (action === "simulate_429") {
            const retrySec = Math.min(30, Math.max(3, Number(body.retryAfterSec) || 6));
            const simChat = String(body.chatId || focusChat || "-1001987654321").trim();
            registerAntiSpam429FloodWait(retrySec, simChat);
            await persistAntiSpamStateToStorage(env);
            return new Response(JSON.stringify({
              ok: true,
              snapshot: getAntiSpamSnapshot(env, simChat)
            }), { status: 200, headers: corsHeaders });
          }
          if (action === "clear") {
            antiSpamState.queue = [];
            antiSpamState.floodWaitUntil = 0;
            antiSpamState.chatNextSlotMap.clear();
            try {
              const db = await ensureD1Schema(env);
              if (db) {
                await db.prepare("DELETE FROM tg_anti_spam_queue").run();
              }
            } catch (e) {}
            await persistAntiSpamStateToStorage(env);
            return new Response(JSON.stringify({
              ok: true,
              snapshot: getAntiSpamSnapshot(env, focusChat)
            }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({ ok: false, error: "Unbekannte Anti-Spam Queue Aktion." }), { status: 400, headers: corsHeaders });
        }
      }

      if (path === "/api/tma/wishlist") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({
            ok: false,
            code: "AUTH_REQUIRED",
            isGuest: true,
            items: [],
            folders: [],
            error: "Im Gast-Modus (ohne Telegram initData / ohne Account) steht kein Speicher zur Verfügung."
          }), { status: 401, headers: corsHeaders });
        }
        if (request.method === "GET") {
          const [rawItems, folders] = await Promise.all([
            getSavedList(env, chatId),
            getFolders(env, chatId)
          ]);
          const items = await enrichSavedListWithD1EpisodesAndPosters(env, chatId, rawItems, { hasVipAccess: Boolean(hasVipStreamAccess) });
          return new Response(JSON.stringify({ ok: true, items, folders }), { status: 200, headers: corsHeaders });
        }
        if (request.method === "POST") {
          const wlRate = checkScopedRateLimit(wishlistWriteRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 45, 60000);
          if (wlRate.blocked) {
            return buildRateLimit429Response(corsHeaders, wlRate.waitSec, "Zu viele Merklisten-Änderungen in kurzer Zeit. Bitte kurz warten.");
          }
          const body = await readJsonBodyObject(request);
          const targetChatId = auth.chatId;
          if (body.action === "create_folder") {
            const folder = await createCustomFolder(env, targetChatId, body.name || "Neue Playlist", {
              isJsonPlaylist: Boolean(body.isPlaylist),
              type: body.isPlaylist ? "playlist" : "custom",
              enabled: true
            });
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, folder }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "toggle_playlist") {
            const res = await togglePlaylistFolderEnabled(env, targetChatId, body.folderId);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (body.action === "rename_playlist") {
            const res = await renamePlaylistFolder(env, targetChatId, body.folderId, body.name);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (body.action === "delete_playlist") {
            const res = await deletePlaylistFolderAndItems(env, targetChatId, body.folderId);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify(res), { status: 200, headers: corsHeaders });
          }
          if (body.action === "toggle_episode") {
            let epMeta = null;
            if (body.meta && typeof body.meta === "object") {
              const rawSeriesTitle = String(body.meta.seriesTitle || "").trim().slice(0, 180);
              const rawEpName = String(body.meta.episodeName || "").trim().slice(0, 180);
              if (rawSeriesTitle || rawEpName) {
                const rawPoster = String(body.meta.poster_path || body.meta.poster || "").trim().slice(0, 240);
                const safePoster = (rawPoster.startsWith("/") || rawPoster.startsWith("https://")) ? rawPoster : "";
                const rawVote = Number(body.meta.vote_average ?? 0);
                const safeVote = Number.isFinite(rawVote) && rawVote > 0 ? Math.min(10, Math.max(0, rawVote)) : 0;
                epMeta = {
                  seriesTitle: rawSeriesTitle,
                  episodeName: rawEpName,
                  airYear: String(body.meta.airYear || "").trim().slice(0, 16),
                  seriesYear: String(body.meta.seriesYear || "").trim().slice(0, 16),
                  fsk: String(body.meta.fsk || "").trim().slice(0, 32),
                  genres: String(body.meta.genres || "").trim().slice(0, 160),
                  poster: safePoster,
                  vote_average: safeVote
                };
              }
            }
            const res = await saveEpisodeById(env, targetChatId, body.seriesId, body.season, body.episode, epMeta);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, ...res }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "toggle_item") {
            const list = await getSavedList(env, targetChatId);
            const contentType = body.type === "s" ? "series" : "movie";
            const existing = list.find(i => String(i.tmdbId) === String(body.id) && i.contentType === contentType);
            if (existing) {
              await removeItemByUid(env, targetChatId, existing.uid);
              scheduleBackgroundWork(() => pushSingleItemToTmdbWatchlist(env, targetChatId, body.type, body.id, false));
            } else {
              let cachedEdgeMeta = null;
              if (body.meta && typeof body.meta === "object") {
                const rawTitle = String(body.meta.title || "").trim().slice(0, 180);
                if (rawTitle) {
                  const rawPoster = String(body.meta.poster_path || body.meta.poster || "").trim().slice(0, 240);
                  const safePoster = (rawPoster.startsWith("/") || rawPoster.startsWith("https://")) ? rawPoster : "";
                  const rawVote = Number(body.meta.vote_average ?? body.meta.rating ?? 0);
                  const safeVote = Number.isFinite(rawVote) && rawVote > 0 ? Math.min(10, Math.max(0, rawVote)) : 0;
                  const rawYear = String(body.meta.year || "").trim().slice(0, 16);
                  const rawFsk = String(body.meta.fsk || "").trim().slice(0, 32);
                  const rawGenres = String(body.meta.genres || "").trim().slice(0, 160);
                  cachedEdgeMeta = {
                    title: rawTitle,
                    year: rawYear || "K. A.",
                    fsk: rawFsk || "Ungeprüft",
                    vote_average: safeVote,
                    rating: safeVote,
                    poster_path: safePoster,
                    poster: safePoster,
                    genres: rawGenres
                  };
                }
              }
              if (!cachedEdgeMeta) {
                try {
                  const wlTypeCode = body.type === "s" ? "s" : "m";
                  const wlIdStr = String(body.id || "").trim();
                  const edgeCacheWl = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
                  if (edgeCacheWl && /^\d+$/.test(wlIdStr)) {
                    const detKey = new Request(`${url.origin}/__edge_cache/api/tma/details/base/v2?type=${wlTypeCode}&id=${encodeURIComponent(wlIdStr)}`, { method: "GET" });
                    const hit = await edgeCacheWl.match(detKey);
                    if (hit && hit.ok) {
                      const parsed = await hit.json().catch(() => null);
                      if (parsed && parsed.title) {
                        cachedEdgeMeta = {
                          title: parsed.title,
                          year: parsed.year || "K. A.",
                          fsk: parsed.fsk || "Ungeprüft",
                          vote_average: Number(parsed.vote || 0) || 0,
                          rating: Number(parsed.vote || 0) || 0,
                          poster_path: parsed.poster_path || "",
                          poster: parsed.poster_path || parsed.external_poster_url || "",
                          genres: parsed.genres || ""
                        };
                      }
                    } else if (hit) {
                      cancelResponseBody(hit);
                    }
                  }
                } catch (_e) {}
              }
              await fetchAndSaveById(env, targetChatId, body.type, body.id, contentType === "series" ? "cat_series" : "cat_movies", cachedEdgeMeta);
              scheduleBackgroundWork(() => pushSingleItemToTmdbWatchlist(env, targetChatId, body.type, body.id, true));
            }
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, saved: !existing }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "save_collection") {
            const colId = body.collectionId || body.refId;
            const [col, wlSettings] = await Promise.all([
              fetchCollectionDetails(env, colId),
              hasClientHeaderSettings ? Promise.resolve(settings) : getUserSettings(env, targetChatId)
            ]);
            if (!col) return new Response(JSON.stringify({ ok: false, error: "Filmreihe nicht gefunden." }), { status: 404, headers: corsHeaders });
            const rawParts = (col.parts || []).map(p => ({ ...p, media_type: "movie" }));
            const { visibleItems } = await filterAndSortMediaList(env, rawParts, wlSettings, "year_asc");
            const res = await saveCollectionOrUniverseToFolders(env, targetChatId, col.name, visibleItems, "collection", col.id);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, ...res }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "save_universe") {
            const uniId = body.universeId || body.refId;
            const [uni, wlSettings] = await Promise.all([
              fetchUniverseDetails(env, uniId),
              hasClientHeaderSettings ? Promise.resolve(settings) : getUserSettings(env, targetChatId)
            ]);
            if (!uni) return new Response(JSON.stringify({ ok: false, error: "Filmuniversum nicht gefunden." }), { status: 404, headers: corsHeaders });
            const { visibleItems } = await filterAndSortMediaList(env, uni.parts || [], wlSettings, "year_asc");
            const res = await saveCollectionOrUniverseToFolders(env, targetChatId, `${uni.icon} ${uni.name}`, visibleItems, "universe", uni.id);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, ...res }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "move_item_folder") {
            const list = await getSavedList(env, targetChatId);
            const targetIdx = list.findIndex(i => String(i.uid) === String(body.uid));
            if (targetIdx === -1) {
              return new Response(JSON.stringify({ ok: false, error: "Eintrag nicht gefunden." }), { status: 404, headers: corsHeaders });
            }
            const item = list[targetIdx];
            const oldUid = item.uid;
            const oldFolderId = item.folderId || null;
            const isEpisodeItem = item.contentType === "episode";
            const defaultCat = (item.contentType === "series" || isEpisodeItem) ? "cat_series" : "cat_movies";
            const nextFolderId = (body.targetFolderId && body.targetFolderId !== "root") ? String(body.targetFolderId) : defaultCat;
            const prefix = (item.contentType === "series" || isEpisodeItem) ? "s" : "m";
            const baseId = item.tmdbId || item.seriesId || Date.now();
            const isCustomDestFolder = Boolean(nextFolderId && nextFolderId !== "cat_movies" && nextFolderId !== "cat_series");
            let nextUid;
            if (isEpisodeItem) {
              const sNum = item.seasonNumber != null ? Number(item.seasonNumber) : 1;
              const eNum = item.episodeNumber != null ? Number(item.episodeNumber) : 1;
              const epBaseUid = `ep_${item.seriesId || baseId}_${sNum}_${eNum}`;
              nextUid = isCustomDestFolder ? `${epBaseUid}_${nextFolderId}` : epBaseUid;
            } else {
              nextUid = isCustomDestFolder ? `${prefix}_${baseId}_${nextFolderId}` : `${prefix}_${baseId}`;
            }
            const isOldCustomFolder = Boolean(oldFolderId && oldFolderId !== "cat_movies" && oldFolderId !== "cat_series");
            item.folderId = nextFolderId;
            item.uid = nextUid;
            const duplicateIdx = list.findIndex((i, idx) => idx !== targetIdx && String(i.uid) === String(nextUid));
            if (duplicateIdx !== -1) {
              list[duplicateIdx] = item;
              list.splice(targetIdx, 1);
            } else {
              list[targetIdx] = item;
            }
            const moveOps = [saveRawList(env, targetChatId, list)];
            if (isOldCustomFolder && oldFolderId !== nextFolderId) {
              moveOps.push(deletePlaylistItemFromD1(env, targetChatId, oldUid, oldFolderId));
            }
            if (isCustomDestFolder) {
              moveOps.push(batchUpsertPlaylistItemsInD1(env, targetChatId, nextFolderId, [item]));
            }
            await Promise.all(moveOps);
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true, uid: nextUid, folderId: nextFolderId }), { status: 200, headers: corsHeaders });
          }
          if (body.action === "delete_uid") {
            const list = await getSavedList(env, targetChatId);
            const targetItem = list.find(i => String(i.uid) === String(body.uid));
            await removeItemByUid(env, targetChatId, body.uid);
            if (targetItem && (targetItem.contentType === "movie" || targetItem.contentType === "series") && targetItem.tmdbId) {
              const syncType = targetItem.contentType === "series" ? "s" : "m";
              const syncId = targetItem.tmdbId;
              scheduleBackgroundWork(() => pushSingleItemToTmdbWatchlist(env, targetChatId, syncType, syncId, false));
            }
            await flushUserSession(env, targetChatId);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
          }
        }
      }

      if (path === "/api/tma/settings") {
        const allGenres = Array.from(new Set([...Object.keys(MOVIE_GENRES), ...Object.keys(SERIES_GENRES)]));
        if (request.method === "GET") {
          return new Response(JSON.stringify({
            ok: true,
            settings: sanitizeSettingsForClient(settings),
            fskOptions: FSK_OPTIONS,
            eraOptions: ERA_OPTIONS,
            studioOptions: STUDIO_OPTIONS,
            platformOptions: PLATFORM_OPTIONS,
            genreEmojis: GENRE_EMOJIS,
            allGenres
          }), { status: 200, headers: corsHeaders });
        }
        if (request.method === "POST") {
          const stScope = auth.isAuthenticated ? `u:${auth.chatId}` : `ip:${extractClientIpKey(request)}`;
          const stRate = checkScopedRateLimit(settingsWriteRateMap, stScope, 45, 60000);
          if (stRate.blocked) {
            return buildRateLimit429Response(corsHeaders, stRate.waitSec, "Zu viele Einstellungs-Änderungen in kurzer Zeit. Bitte kurz warten.");
          }
          const body = await readJsonBodyObject(request);
          const targetChatId = auth.isAuthenticated ? auth.chatId : "guest";
          const serverCur = auth.isAuthenticated
            ? await getUserSettings(env, targetChatId)
            : (isLocalSandboxRuntime ? (memoryFallback.get("settings_guest") || { ...settings }) : { ...settings });
          const safeClientPatch = pickAllowedClientSettings(body.clientSettings);
          const cur = safeClientPatch
            ? { ...serverCur, ...safeClientPatch }
            : serverCur;

          if (body.action === "save_ui_scale" && body.uiScale) {
            cur.uiScale = {
              all: Number(body.uiScale.all || 100),
              text: Number(body.uiScale.text || 100),
              cover: Number(body.uiScale.cover || 100),
              menu: Number(body.uiScale.menu || 100)
            };
          } else if (body.action === "save_delivery_config" && body.deliveryConfig && typeof body.deliveryConfig === "object") {
            if (!auth.isAuthenticated) {
              return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Bitte zuerst einloggen, um Versand-Einstellungen zu speichern." }), { status: 401, headers: corsHeaders });
            }
            const dc = body.deliveryConfig;
            const retentionDays = normalizeWorkerRetentionDays(dc.retentionDays);
            const rawAfterSend = String(dc.afterSendAction || "open_minimize").trim();
            const afterSendAction = (rawAfterSend === "open_minimize" || rawAfterSend === "open_close" || rawAfterSend === "stay")
              ? rawAfterSend
              : "open_minimize";
            const prevTopicMap = (cur.deliveryConfig && cur.deliveryConfig.topicMap && typeof cur.deliveryConfig.topicMap === "object")
              ? cur.deliveryConfig.topicMap
              : {};
            const topicRoutingMode = normalizeTopicRoutingMode(
              dc.topicRoutingMode !== undefined ? dc.topicRoutingMode : cur.deliveryConfig?.topicRoutingMode
            );
            const nextTopicMap = dc.resetTopicMap === true
              ? {}
              : sanitizeTopicMap(dc.topicMap !== undefined ? dc.topicMap : prevTopicMap);
            const nextCustomBotToken = String(dc.customBotToken || "").trim();
            if (nextCustomBotToken) {
              if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(nextCustomBotToken)) {
                return new Response(JSON.stringify({ ok: false, error: "Ungültiges Telegram Bot-Token Format." }), { status: 400, headers: corsHeaders });
              }
              const configuredMainToken = getBotToken(env);
              const isMainToken = Boolean(
                configuredMainToken &&
                (typeof timingSafeEqualStr === "function"
                  ? timingSafeEqualStr(nextCustomBotToken, configuredMainToken)
                  : nextCustomBotToken === configuredMainToken)
              );
              if (isMainToken) {
                return new Response(JSON.stringify({
                  ok: false,
                  code: "MAIN_BOT_PROTECTED",
                  error: "Dieses Token gehört bereits zum Haupt-Bot! Hinterlege den Haupt-Bot niemals als Custom-Bot."
                }), { status: 400, headers: corsHeaders });
              }
            }
            cur.deliveryConfig = {
              targetMode: String(dc.targetMode || "dm"),
              targetGroupChatId: String(dc.targetGroupChatId || "").trim(),
              targetTopicId: String(dc.targetTopicId || "").trim(),
              topicRoutingMode,
              topicMap: nextTopicMap,
              sourceBridgeChatId: String(dc.sourceBridgeChatId || "").trim(),
              customBotToken: nextCustomBotToken,
              customBotUsername: String(dc.customBotUsername || "").trim(),
              afterSendAction,
              retentionDays
            };
            if (auth.user?.isAdmin) {
              await recordAndPruneWorkerActivityLog(env, null, retentionDays);
            }
          } else if (body.action === "save_trailer_provider" && body.trailerProvider) {
            cur.trailerProvider = String(body.trailerProvider);
          } else if (body.action === "reset_all_filters") {
            cur.includedGenres = [];
            cur.excludedGenres = [];
            cur.includedPlatforms = [];
            cur.excludedPlatforms = [];
            cur.includedEras = [];
            cur.excludedEras = [];
            cur.includedStudios = [];
            cur.excludedStudios = [];
            cur.includedFsk = [];
            cur.excludedFsk = [];
            cur.showUnreleased = false;
            cur.onlyVipStreams = false;
            cur.filtersActive = true;
          } else if (body.clientSettingsAuthoritative && body.clientSettings && typeof body.clientSettings === "object") {
            // WICHTIG: Kein Double-Toggle! Der Client hat den neuen Filter-Status bereits in body.clientSettings berechnet.
            const cs = body.clientSettings;
            cur.includedGenres = Array.isArray(cs.includedGenres) ? cs.includedGenres : [];
            cur.excludedGenres = Array.isArray(cs.excludedGenres) ? cs.excludedGenres : [];
            cur.includedPlatforms = Array.isArray(cs.includedPlatforms) ? Array.from(new Set(cs.includedPlatforms.map(normalizePlatformId).filter(Boolean))) : [];
            cur.excludedPlatforms = Array.isArray(cs.excludedPlatforms) ? Array.from(new Set(cs.excludedPlatforms.map(normalizePlatformId).filter(Boolean))) : [];
            cur.includedEras = Array.isArray(cs.includedEras) ? cs.includedEras : [];
            cur.excludedEras = Array.isArray(cs.excludedEras) ? cs.excludedEras : [];
            cur.includedStudios = Array.isArray(cs.includedStudios) ? cs.includedStudios : [];
            cur.excludedStudios = Array.isArray(cs.excludedStudios) ? cs.excludedStudios : [];
            cur.includedFsk = Array.isArray(cs.includedFsk) ? cs.includedFsk : [];
            cur.excludedFsk = Array.isArray(cs.excludedFsk) ? cs.excludedFsk : [];
            cur.showUnreleased = Boolean(cs.showUnreleased);
            cur.onlyVipStreams = Boolean(cs.onlyVipStreams);
            cur.filtersActive = cs.filtersActive !== false;
          } else if (body.action === "set_direct_filter" && body.category) {
            const cat = String(body.category);
            const val = String(body.value || "");
            const targetMode = String(body.mode || "neutral");
            if (cat === "genre" && val) {
              setDirectIncludeExcludeSetting(cur, "includedGenres", "excludedGenres", val, targetMode);
            } else if (cat === "platform" && val) {
              cur.includedPlatforms = Array.isArray(cur.includedPlatforms) ? cur.includedPlatforms.map(normalizePlatformId) : [];
              cur.excludedPlatforms = Array.isArray(cur.excludedPlatforms) ? cur.excludedPlatforms.map(normalizePlatformId) : [];
              setDirectIncludeExcludeSetting(cur, "includedPlatforms", "excludedPlatforms", normalizePlatformId(val), targetMode);
            } else if (cat === "era" && val) {
              setDirectIncludeExcludeSetting(cur, "includedEras", "excludedEras", val, targetMode);
            } else if (cat === "studio" && val) {
              setDirectIncludeExcludeSetting(cur, "includedStudios", "excludedStudios", val, targetMode);
            } else if (cat === "fsk" && val) {
              setDirectIncludeExcludeSetting(cur, "includedFsk", "excludedFsk", val, targetMode);
            } else if (cat === "vip_streams") {
              if (targetMode === "include") cur.onlyVipStreams = true;
              else if (targetMode === "exclude" || targetMode === "neutral") cur.onlyVipStreams = false;
              else cur.onlyVipStreams = !Boolean(cur.onlyVipStreams);
            }
          } else if (body.action === "toggle_active") {
            cur.filtersActive = !(cur.filtersActive !== false);
          } else if (body.action === "toggle_unreleased") {
            cur.showUnreleased = !Boolean(cur.showUnreleased);
          } else if (body.action === "toggle_fsk" && body.value) {
            cur.excludedFsk = Array.isArray(cur.excludedFsk) ? cur.excludedFsk : [];
            if (cur.excludedFsk.includes(body.value)) cur.excludedFsk = cur.excludedFsk.filter(x => x !== body.value);
            else cur.excludedFsk.push(body.value);
          } else if (body.action === "toggle_genre" && body.value) {
            cycleIncludeExcludeSetting(cur, "includedGenres", "excludedGenres", String(body.value));
          } else if (body.action === "clear_genre" && body.value) {
            cur.includedGenres = (cur.includedGenres || []).filter(x => x !== body.value);
            cur.excludedGenres = (cur.excludedGenres || []).filter(x => x !== body.value);
          } else if (body.action === "toggle_era" && body.value) {
            cycleIncludeExcludeSetting(cur, "includedEras", "excludedEras", String(body.value));
          } else if (body.action === "clear_era" && body.value) {
            cur.includedEras = (cur.includedEras || []).filter(x => x !== body.value);
            cur.excludedEras = (cur.excludedEras || []).filter(x => x !== body.value);
          } else if (body.action === "toggle_studio" && body.value) {
            cycleIncludeExcludeSetting(cur, "includedStudios", "excludedStudios", String(body.value));
          } else if (body.action === "clear_studio" && body.value) {
            cur.includedStudios = (cur.includedStudios || []).filter(x => x !== body.value);
            cur.excludedStudios = (cur.excludedStudios || []).filter(x => x !== body.value);
          } else if (body.action === "toggle_platform" && body.value) {
            cycleIncludeExcludeSetting(cur, "includedPlatforms", "excludedPlatforms", String(body.value));
          } else if (body.action === "clear_platform" && body.value) {
            cur.includedPlatforms = (cur.includedPlatforms || []).filter(x => x !== body.value);
            cur.excludedPlatforms = (cur.excludedPlatforms || []).filter(x => x !== body.value);
          }

          const cmpSettingsSer = typeof stableJsonStringify === "function" ? stableJsonStringify : JSON.stringify;
          const settingsActuallyChanged = cmpSettingsSer(cur) !== cmpSettingsSer(serverCur);
          const persistSettingsPromise = auth.isAuthenticated
            ? (settingsActuallyChanged
                ? (async () => {
                    await saveUserSettings(env, targetChatId, cur);
                    await flushUserSession(env, targetChatId);
                  })()
                : Promise.resolve())
            : Promise.resolve(isLocalSandboxRuntime && settingsActuallyChanged ? memoryFallback.set("settings_guest", cur) : null);

          // Single-Roundtrip-Optimierung: Settings-Speicherung parallel zum Katalog-/Such-Refresh + Edge-Cache-Nutzung für Discover!
          const effectiveCur = { ...cur, onlyVipStreams: Boolean(hasVipStreamAccess && cur?.onlyVipStreams) };
          const refreshPayloadPromise = (async () => {
            if (body.includeSearch && body.searchQuery) {
              const sortBy = body.sort || "pop_desc";
              const searchScope = String(body.searchScope || "all").trim();
              const searchData = await searchTMDBPage(env, String(body.searchQuery), effectiveCur, 1, sortBy, false);
              let rawSearchItems = searchData?.results || [];
              if (searchScope === "movie") {
                rawSearchItems = rawSearchItems.filter(i => i && i.media_type === "movie");
              } else if (searchScope === "series") {
                rawSearchItems = rawSearchItems.filter(i => i && i.media_type === "tv");
              }
              const searchItemsWithVip = await applyVipStreamsOnlyFilterIfActive(env, rawSearchItems, "m", effectiveCur, hasVipStreamAccess, { allowPad: false });
              const rawCount = searchData?.rawUnfilteredCount || 0;
              const rawTotalPages = Math.max(1, Number(searchData?.total_pages || 1));
              const hasMoreSearch = searchItemsWithVip.length > 0 && rawTotalPages > 1;
              const totalPagesSearch = hasMoreSearch ? rawTotalPages : 1;
              const totalResultsSearch = Math.max(searchItemsWithVip.length, Number(searchData?.total_results || searchItemsWithVip.length));
              return {
                discoverPayload: null,
                searchPayload: {
                  items: searchItemsWithVip,
                  rawCount,
                  totalPages: totalPagesSearch,
                  totalResults: totalResultsSearch,
                  hasMore: hasMoreSearch
                }
              };
            }

            if (body.includeDiscover) {
              const typeCode = body.type === "s" ? "s" : "m";
              const genreId = String(body.genreId || "all");
              const companyId = String(body.companyId || "").trim();
              const mode = String(body.discoverMode || body.mode || "trend");
              const sortBy = String(body.sort || "pop_desc");
              const effectiveSettings = companyId ? { ...effectiveCur, explicitCompanyId: companyId } : effectiveCur;
              const canEdgeCacheDiscover = mode !== "random";
              const edgeCache = (canEdgeCacheDiscover && typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
              const filterHash = canEdgeCacheDiscover ? buildCatalogEdgeFilterHash(effectiveSettings, hasVipStreamAccess) : "";
              const discoverCacheKey = edgeCache
                ? new Request(
                    `${url.origin}/__edge_cache/api/tma/discover/v2?type=${typeCode}&genreId=${encodeURIComponent(genreId)}&companyId=${encodeURIComponent(companyId)}&mode=${encodeURIComponent(mode)}&sort=${encodeURIComponent(sortBy)}&page=1&bypass=0&vip=${hasVipStreamAccess ? 1 : 0}&fh=${encodeURIComponent(filterHash)}`,
                    { method: "GET" }
                  )
                : null;

              if (edgeCache && discoverCacheKey) {
                try {
                  const cachedDiscoverRes = await edgeCache.match(discoverCacheKey);
                  if (cachedDiscoverRes && cachedDiscoverRes.ok) {
                    const parsedCatalog = await cachedDiscoverRes.json().catch(() => null);
                    if (parsedCatalog && Array.isArray(parsedCatalog.items)) {
                      if (typeof activeWorkerTelemetry === "object" && activeWorkerTelemetry) activeWorkerTelemetry.cacheHit = true;
                      return {
                        searchPayload: null,
                        discoverPayload: {
                          items: parsedCatalog.items,
                          ...(Array.isArray(parsedCatalog.heroHighlights) && parsedCatalog.heroHighlights.length >= 2 ? { heroHighlights: parsedCatalog.heroHighlights } : {}),
                          rawCount: parsedCatalog.rawCount || parsedCatalog.items.length,
                          totalPages: Math.max(1, Number(parsedCatalog.totalPages || 1)),
                          totalResults: Math.max(parsedCatalog.items.length, Number(parsedCatalog.totalResults || parsedCatalog.items.length)),
                          hasMore: Boolean(parsedCatalog.hasMore),
                          genres: typeCode === "m" ? MOVIE_GENRES : SERIES_GENRES
                        }
                      };
                    }
                  } else if (cachedDiscoverRes) {
                    cancelResponseBody(cachedDiscoverRes);
                  }
                } catch (_e) {}
              }

              const lookahead = await fetchFilteredDiscoverWithLookahead(
                env,
                typeCode,
                genreId,
                mode === "random" ? "pop" : mode,
                1,
                sortBy,
                effectiveSettings,
                18,
                false
              );
              let visibleItems = lookahead.items || [];
              const itemsWithVip = await applyVipStreamsOnlyFilterIfActive(env, visibleItems, typeCode, effectiveSettings, hasVipStreamAccess);
              const heroHighlights = (mode !== "random" && Array.isArray(lookahead.heroHighlights))
                ? lookahead.heroHighlights
                : [];
              let resolvedBotUsername = "";
              if (itemsWithVip.length > 0) {
                const topCandidates = itemsWithVip.slice(0, 14);
                const logoLookupList = heroHighlights.length > 0
                  ? [...topCandidates, ...heroHighlights.filter(h => h && h.id && !topCandidates.some(t => t && Number(t.id) === Number(h.id)))]
                  : topCandidates;
                const [d1LogosMap, botUserParallel] = await Promise.all([
                  typeof getClearLogosBatchFromD1 === "function"
                    ? getClearLogosBatchFromD1(env, logoLookupList, typeCode).catch(() => new Map())
                    : Promise.resolve(new Map()),
                  edgeCache && discoverCacheKey
                    ? tgApi(env).getBotUsername(env).catch(() => "")
                    : Promise.resolve("")
                ]);
                resolvedBotUsername = botUserParallel || "";
                for (const it of logoLookupList) {
                  if (!it || !it.id) continue;
                  const isSer = it.media_type === "tv" || typeCode === "s";
                  const k = `${isSer ? "s" : "m"}_${Number(it.id)}`;
                  if (!it.logo_path && d1LogosMap.has(k) && d1LogosMap.get(k)) {
                    it.logo_path = d1LogosMap.get(k);
                  }
                }
              }

              const rawTotalPages = mode === "random" ? 1 : Math.max(1, Number(lookahead.total_pages || 1));
              const hasMoreDiscover = mode !== "random" && Boolean(lookahead.hasMore) && itemsWithVip.length > 0 && rawTotalPages > 1;
              const totalPagesDiscover = hasMoreDiscover ? rawTotalPages : 1;
              const totalResultsDiscover = mode === "random"
                ? itemsWithVip.length
                : Math.max(itemsWithVip.length, Number(lookahead.total_results || itemsWithVip.length));

              if (edgeCache && discoverCacheKey && (itemsWithVip.length > 0 || (lookahead.rawCount || 0) > 0)) {
                const edgeCatalogPayload = {
                  ok: true,
                  botUsername: resolvedBotUsername || "",
                  savedSkipped: true,
                  settingsSkipped: true,
                  typeCode,
                  genreId,
                  mode,
                  sortBy,
                  page: 1,
                  totalPages: totalPagesDiscover,
                  totalResults: totalResultsDiscover,
                  hasMore: hasMoreDiscover,
                  rawCount: lookahead.rawCount || itemsWithVip.length,
                  filteredOutCount: lookahead.filteredOutCount || 0,
                  items: itemsWithVip,
                  ...(heroHighlights.length >= 2 ? { heroHighlights } : {})
                };
                const edgeEntryRes = new Response(JSON.stringify(edgeCatalogPayload), {
                  status: 200,
                  headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": "public, max-age=300"
                  }
                });
                scheduleEdgeCachePut(edgeCache, discoverCacheKey, edgeEntryRes);
              }

              return {
                searchPayload: null,
                discoverPayload: {
                  items: itemsWithVip,
                  ...(heroHighlights.length >= 2 ? { heroHighlights } : {}),
                  rawCount: lookahead.rawCount || itemsWithVip.length,
                  totalPages: totalPagesDiscover,
                  totalResults: totalResultsDiscover,
                  hasMore: hasMoreDiscover,
                  genres: typeCode === "m" ? MOVIE_GENRES : SERIES_GENRES
                }
              };
            }

            return { discoverPayload: null, searchPayload: null };
          })();

          const [, { discoverPayload, searchPayload }] = await Promise.all([
            persistSettingsPromise,
            refreshPayloadPromise
          ]);

          return new Response(JSON.stringify({
            ok: true,
            settings: sanitizeSettingsForClient(cur),
            discover: discoverPayload,
            search: searchPayload
          }), { status: 200, headers: corsHeaders });
        }
      }

      if (path === "/api/tma/tmdb-sync" && request.method === "POST") {
        if (!auth.isAuthenticated) {
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Im Gast-Modus nicht verfügbar. Bitte zuerst einloggen oder über Telegram öffnen." }), { status: 401, headers: corsHeaders });
        }
        const tmdbSyncRate = checkScopedRateLimit(tmdbSyncRateMap, `u:${auth.chatId || extractClientIpKey(request)}`, 8, 60000);
        if (tmdbSyncRate.blocked) {
          return buildRateLimit429Response(corsHeaders, tmdbSyncRate.waitSec, "Zu viele TMDB-Sync-Anfragen. Bitte kurz warten.");
        }
        const body = await readJsonBodyObject(request);
        if (body.action === "sync_now") {
          const syncNowCool = checkScopedRateLimit(tmdbSyncNowCooldownMap, `u:${auth.chatId || extractClientIpKey(request)}`, 1, 20000);
          if (syncNowCool.blocked) {
            return buildRateLimit429Response(corsHeaders, syncNowCool.waitSec, "Synchronisierung läuft gerade bzw. wurde erst ausgeführt. Bitte kurz warten.");
          }
        }
        const targetChatId = auth.chatId;
        const cur = await getUserSettings(env, targetChatId);
        const headers = {
          accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.TMDB_BEARER_TOKEN}`
        };

        if (body.action === "create_token") {
          if (!hasTmdbCredentials(env)) {
            return new Response(JSON.stringify({ ok: false, error: "TMDB API-Zugangsdaten sind im Worker nicht konfiguriert." }), { status: 503, headers: corsHeaders });
          }
          const res = await fetchWithTimeout("https://api.themoviedb.org/3/authentication/token/new", { headers }, 4500);
          let data = null;
          if (res.ok) data = await res.json().catch(() => null);
          else cancelResponseBody(res);
          if (!data || !data.request_token) {
            return new Response(JSON.stringify({ ok: false, error: "TMDB Request-Token konnte nicht erstellt werden." }), { status: 200, headers: corsHeaders });
          }
          return new Response(JSON.stringify({
            ok: true,
            requestToken: data.request_token,
            authUrl: `https://www.themoviedb.org/authenticate/${data.request_token}`
          }), { status: 200, headers: corsHeaders });
        }

        if (body.action === "create_session") {
          if (!hasTmdbCredentials(env)) {
            return new Response(JSON.stringify({ ok: false, error: "TMDB API-Zugangsdaten sind im Worker nicht konfiguriert." }), { status: 503, headers: corsHeaders });
          }
          const reqTok = String(body.requestToken || "").trim();
          if (!/^[A-Za-z0-9_-]{8,128}$/.test(reqTok)) {
            return new Response(JSON.stringify({ ok: false, error: "Ungültiger TMDB Request-Token." }), { status: 400, headers: corsHeaders });
          }
          const res = await fetchWithTimeout("https://api.themoviedb.org/3/authentication/session/new", {
            method: "POST",
            headers,
            body: JSON.stringify({ request_token: reqTok })
          }, 4500);
          let data = null;
          if (res.ok) data = await res.json().catch(() => null);
          else cancelResponseBody(res);
          if (!data || !data.session_id) {
            return new Response(JSON.stringify({ ok: false, error: "TMDB-Token wurde noch nicht im Browser freigegeben." }), { status: 200, headers: corsHeaders });
          }
          const accRes = await fetchWithTimeout(`https://api.themoviedb.org/3/account?session_id=${encodeURIComponent(data.session_id)}`, { headers, _skipEdgeCache: true }, 4500);
          let acc = null;
          if (accRes.ok) acc = await accRes.json().catch(() => null);
          else cancelResponseBody(accRes);
          if (!acc || !Number(acc.id)) {
            return new Response(JSON.stringify({ ok: false, error: "TMDB-Konto-Details konnten nicht geladen werden. Bitte erneut versuchen." }), { status: 200, headers: corsHeaders });
          }
          cur.tmdbSync = {
            enabled: true,
            sessionId: data.session_id,
            accountId: Number(acc.id),
            username: acc.username || acc.name || "TMDB-User",
            lastSyncAt: Date.now()
          };
          await saveUserSettings(env, targetChatId, cur);
          const syncResult = await syncTmdbAccountWithBotWishlist(env, targetChatId);
          await flushUserSession(env, targetChatId);
          const { sessionId: _hiddenTmdbSid, ...safeTmdbSync } = cur.tmdbSync;
          return new Response(JSON.stringify({ ok: true, tmdbSync: safeTmdbSync, syncResult }), { status: 200, headers: corsHeaders });
        }

        if (body.action === "sync_now") {
          const syncResult = await syncTmdbAccountWithBotWishlist(env, targetChatId);
          await flushUserSession(env, targetChatId);
          return new Response(JSON.stringify(syncResult), { status: 200, headers: corsHeaders });
        }

        if (body.action === "disconnect") {
          cur.tmdbSync = { enabled: false };
          await saveUserSettings(env, targetChatId, cur);
          await flushUserSession(env, targetChatId);
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
        }

        return new Response(JSON.stringify({ ok: false, error: "Unbekannte TMDB-Sync-Aktion." }), { status: 400, headers: corsHeaders });
      }

      if (path === "/api/import-json" && request.method === "POST") {
        let hasValidImportSecret = false;
        if (!auth.isAuthenticated || !auth.user?.isAdmin) {
          const importSecCheck = typeof verifyWebhookSecretFast === "function"
            ? await verifyWebhookSecretFast(request, url, env, { allowQuerySecret: false })
            : { ok: false, hasSecret: false };
          hasValidImportSecret = Boolean(importSecCheck.hasSecret && importSecCheck.ok);
        }
        if (!auth.isAuthenticated && !hasValidImportSecret) {
          const impFailRl = checkInMemoryIpRateLimit(importJsonAuthFailIpRateMap, request, 10, 300000);
          if (impFailRl.blocked) {
            return buildRateLimit429Response(corsHeaders, impFailRl.waitSec, "Zu viele fehlgeschlagene Import-Authentifizierungen.");
          }
          return new Response(JSON.stringify({ ok: false, code: "AUTH_REQUIRED", error: "Anmeldung erforderlich: Bitte als Administrator einloggen oder gültiges Webhook-Secret senden." }), { status: 401, headers: corsHeaders });
        }
        if (!auth.user?.isAdmin && !hasValidImportSecret) {
          if (auth.d1Unavailable) {
            return new Response(JSON.stringify({
              ok: false,
              code: "D1_TEMPORARILY_UNAVAILABLE",
              error: "Datenbank vorübergehend überlastet – Admin-Prüfung bitte gleich erneut versuchen.",
              retryAfterSec: 4
            }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
          }
          return new Response(JSON.stringify({ ok: false, code: "ADMIN_REQUIRED", error: "Zugriff verweigert: Nur autorisierte Administratoren dürfen /api/import-json verwenden." }), { status: 403, headers: corsHeaders });
        }
        const body = await readJsonBodyObject(request);
        const rawEntries = Array.isArray(body.entries)
          ? body.entries
          : Array.isArray(body.messages)
            ? body.messages
            : [];
        const slice = rawEntries.slice(0, MAX_JSON_INGEST_LIMIT);
        const playlistName = String(body.playlistName || "JSON Split Batch").trim().slice(0, 48);
        const targetChatId = auth.isAuthenticated ? auth.chatId : "admin";
        const playlistFolder = await createOrGetJsonPlaylistFolder(env, targetChatId, playlistName, "Stream Splitter");
        const {
          partialBatch,
          nextStartIndex,
          pauseReason,
          moviesAdded,
          seriesAdded,
          failedItems,
          duplicatesCount,
          mergedQualitiesCount,
          batchItems
        } = await processEntriesBatchWithLimit(
          env,
          slice,
          null,
          { chatId: targetChatId, folderId: playlistFolder.id, playlistName: playlistFolder.name, alreadySorted: true }
        );
        const processedInBatch = partialBatch
          ? Math.max(0, Math.min(slice.length, Number(nextStartIndex || 0)))
          : slice.length;
        return new Response(JSON.stringify({
          ok: true,
          chunkIndex: Number(body.chunkIndex || 1),
          totalChunks: Number(body.totalChunks || 1),
          partialBatch: Boolean(partialBatch),
          nextStartIndex: processedInBatch,
          pauseReason: pauseReason || null,
          processedInBatch,
          moviesAddedCount: moviesAdded.length,
          seriesAddedCount: seriesAdded.length,
          failedCount: failedItems.length,
          duplicatesCount: Number(duplicatesCount || 0),
          mergedQualitiesCount: Number(mergedQualitiesCount || 0),
          d1PreMatchedCount: Number(body.d1PreMatchedCount || 0),
          sampleTitles: [...moviesAdded.slice(0, 3), ...seriesAdded.slice(0, 3)],
          batchItems: Array.isArray(batchItems) ? batchItems : [],
          playlistFolder
        }), { status: 200, headers: corsHeaders });
      }

      return new Response(JSON.stringify({ ok: false, error: "Unknown TMA route" }), { status: 404, headers: corsHeaders });
    } catch (err) {
      const errMsg = String(err?.message || err || "Unbekannter Fehler");
      const isTransientOverload = /D1_ERROR|database is locked|overloaded|busy|too many subrequests|rate.?limit|429|503|timed?\s*out/i.test(errMsg);
      console.error("[TMA API Error]:", errMsg);
      if (isTransientOverload) {
        return new Response(JSON.stringify({
          ok: false,
          error: "Dienst kurzzeitig überlastet. Bitte kurz warten.",
          retryAfterSec: 4
        }), { status: 503, headers: { ...corsHeaders, "Retry-After": "4" } });
      }
      return new Response(JSON.stringify({ ok: false, error: "Interner Serverfehler." }), { status: 500, headers: corsHeaders });
    }
  }

  // @ANCHOR: WORKER_EXPORT
  // --- Cloudflare Workers Export ---
  export default {
    async fetch(request, env, ctx) {
      let initialOrigin = "";
      let initialRoute = "";
      try {
        const parsedReqUrl = new URL(request.url);
        initialOrigin = parsedReqUrl.origin;
        initialRoute = parsedReqUrl.pathname;
      } catch (_urlErr) {}

      return await runWithWorkerRequestContext({ env, ctx, origin: initialOrigin, route: initialRoute }, async () => {
      let deferKvFlushForThisRequest = false;
      try {
        const url = new URL(request.url);
        if (typeof globalThis !== "undefined" && !globalThis._activeWorkerOrigin) {
          globalThis._activeWorkerOrigin = url.origin;
        }

        // 0-IO Crawler- & Scanner-Schutz + verbindliche robots.txt (Disallow: /)
        if (url.pathname === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
          return new Response("User-agent: *\nDisallow: /\n", {
            status: 200,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
              "X-Robots-Tag": "noindex, nofollow, noarchive"
            }
          });
        }
        const crawlerBlockRes = checkEdgeCrawlerAndScannerBlock(request, url);
        if (crawlerBlockRes) return crawlerBlockRes;

        // Statische Assets & Worker Studio UI (/studio, /assets/*, /favicon.svg, /worker.js) über Cloudflare Workers Assets Binding
        if (request.method === "GET" && env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
          if (url.pathname.startsWith("/assets/")) {
            const assetRes = await env.ASSETS.fetch(request);
            if (url.pathname.startsWith("/assets/tma-") && assetRes && assetRes.status === 200) {
              const immutableHeaders = new Headers(assetRes.headers);
              immutableHeaders.set("Cache-Control", "public, max-age=31536000, immutable");
              immutableHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
              return new Response(assetRes.body, {
                status: assetRes.status,
                statusText: assetRes.statusText,
                headers: immutableHeaders
              });
            }
            return assetRes;
          }
          if (
            url.pathname === "/favicon.svg" ||
            url.pathname === "/manifest.json" ||
            url.pathname === "/sw.js"
          ) {
            const staticRes = await env.ASSETS.fetch(request);
            const staticCt = String(staticRes?.headers?.get("Content-Type") || "").toLowerCase();
            if (staticRes && staticRes.ok && !staticCt.includes("text/html")) {
              const staticHeaders = new Headers(staticRes.headers);
              staticHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
              staticHeaders.set("X-Content-Type-Options", "nosniff");
              return new Response(staticRes.body, {
                status: staticRes.status,
                statusText: staticRes.statusText,
                headers: staticHeaders
              });
            }
            cancelResponseBody(staticRes);
          }
          if (url.pathname === "/worker.js") {
            // Worker-Quellcode im Produktivbetrieb niemals öffentlich ausliefern (nur für angemeldete Admins)
            const workerJsAuth = typeof resolveTmaAuthContext === "function"
              ? await resolveTmaAuthContext(request, env).catch(() => ({ isAuthenticated: false, user: null }))
              : { isAuthenticated: false, user: null };
            if (!workerJsAuth.isAuthenticated || !workerJsAuth.user?.isAdmin) {
              return new Response("Forbidden", {
                status: 403,
                headers: { "Content-Type": "text/plain; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const workerAssetRes = await env.ASSETS.fetch(request);
            if (workerAssetRes && workerAssetRes.ok) {
              const wHeaders = new Headers(workerAssetRes.headers);
              wHeaders.set("Cache-Control", "private, no-store");
              wHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
              wHeaders.set("X-Content-Type-Options", "nosniff");
              return new Response(workerAssetRes.body, {
                status: workerAssetRes.status,
                statusText: workerAssetRes.statusText,
                headers: wHeaders
              });
            }
            cancelResponseBody(workerAssetRes);
          }
          if (
            url.pathname === "/studio" ||
            url.pathname.startsWith("/studio/") ||
            url.searchParams.get("studio") === "1"
          ) {
            const studioRes = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
            const studioHeaders = new Headers(studioRes.headers);
            for (const [hk, hv] of Object.entries(EDGE_HTML_SECURITY_HEADERS)) {
              studioHeaders.set(hk, hv);
            }
            return new Response(studioRes.body, {
              status: studioRes.status,
              statusText: studioRes.statusText,
              headers: studioHeaders
            });
          }
        }

        // TelegramIntegration: Dynamischer Webhook-Endpunkt für eigene User-Bot-Tokens (/api/telegram/custom-webhook?botToken=...)
        if (url.pathname === "/api/telegram/custom-webhook") {
          const customToken = String(url.searchParams.get("botToken") || url.searchParams.get("token") || "").trim();
          if (request.method === "GET") {
            return new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
            });
          }
          if (request.method === "POST") {
            // Niemals ungeprüft auf den Haupt-Bot (env) zurückfallen – verhindert Webhook-Secret-Bypass!
            if (!customToken || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(customToken)) {
              const failRate = checkInMemoryIpRateLimit(customWebhookAuthFailIpRateMap, request, 15, 300000);
              if (failRate.blocked) {
                return buildRateLimit429Response({ "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }, failRate.waitSec, "Zu viele ungültige Webhook-Versuche.");
              }
              return new Response(JSON.stringify({ ok: false, error: "Ungültiger Webhook-Parameter." }), {
                status: 400,
                headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const mainBotToken = getBotToken(env);
            const matchesMainBot = Boolean(
              mainBotToken &&
              (typeof timingSafeEqualStr === "function"
                ? timingSafeEqualStr(customToken, mainBotToken)
                : customToken === mainBotToken)
            );
            if (matchesMainBot) {
              return new Response(JSON.stringify({ ok: false, error: "Bitte nutze /webhook mit Secret-Header für den Haupt-Bot." }), {
                status: 403,
                headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const incomingCustomSecret = String(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "").trim();
            const expectedCustomSecret = typeof computeCustomBotWebhookSecret === "function"
              ? await computeCustomBotWebhookSecret(env, customToken)
              : "";
            const secretOk = Boolean(
              incomingCustomSecret &&
              expectedCustomSecret &&
              (typeof timingSafeEqualStr === "function"
                ? timingSafeEqualStr(incomingCustomSecret, expectedCustomSecret)
                : incomingCustomSecret === expectedCustomSecret)
            );
            if (!secretOk) {
              const failRate = checkInMemoryIpRateLimit(customWebhookAuthFailIpRateMap, request, 15, 300000);
              if (failRate.blocked) {
                return buildRateLimit429Response({ "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }, failRate.waitSec, "Zu viele ungültige Webhook-Secret-Versuche.");
              }
              return new Response(JSON.stringify({ ok: false, error: "Ungültiger oder fehlender X-Telegram-Bot-Api-Secret-Token für Custom-Bot-Webhook." }), {
                status: 403,
                headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            if (typeof getEntityFromD1 === "function") {
              const regRec = await getEntityFromD1(env, `custom_bot_reg_${expectedCustomSecret.slice(0, 24)}`, 3650 * 86400000).catch(() => null);
              if (!regRec || !regRec.ownerChatId) {
                return new Response(JSON.stringify({ ok: false, error: "Dieser Custom-Bot-Webhook ist nicht registriert." }), {
                  status: 403,
                  headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
                });
              }
            }
            const update = await request.json().catch(() => null);
            if (!update || typeof update !== "object") {
              return new Response(JSON.stringify({ ok: false, error: "Ungültiges oder leeres JSON im Request-Body." }), {
                status: 400,
                headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const customBotIdScope = `cb_${String(customToken.split(":")[0] || "custom")}`;
            if (typeof isDuplicateTelegramUpdateId === "function" && isDuplicateTelegramUpdateId(update.update_id, customBotIdScope)) {
              return new Response("OK", { status: 200 });
            }
            const customSenderId = String(
              update.message?.from?.id ||
              update.callback_query?.from?.id ||
              update.inline_query?.from?.id ||
              ""
            ).trim();
            if (customSenderId && !update.channel_post && !update.edited_channel_post) {
              const isCustomAdmin = typeof isAuthorizedAdminId === "function" && isAuthorizedAdminId(env, customSenderId);
              if (!isCustomAdmin) {
                const cFlood = checkScopedRateLimit(webhookUserFloodMap, `ctg:${customSenderId}`, 18, 15000);
                if (cFlood.blocked) {
                  return new Response("OK", { status: 200 });
                }
              }
            }
            const scopedEnv = { ...env, TELEGRAM_BOT_TOKEN: customToken, BOT_TOKEN: customToken, _isCustomBotWebhook: true };
            deferKvFlushForThisRequest = true;
            const runCustomHook = () => runWithWorkerRequestContext(
              { env: scopedEnv, ctx, origin: url.origin, route: "/api/telegram/custom-webhook" },
              async () => {
                try {
                  await handleUpdate(scopedEnv, update);
                } catch (err) {
                  console.error("[custom-webhook] handleUpdate Fehler:", err);
                } finally {
                  if (typeof flushD1BatchBuffer === "function") {
                    await flushD1BatchBuffer(scopedEnv).catch(() => {});
                  }
                  await flushDirtyKvBatch(env).catch(() => {});
                }
              }
            );
            if (ctx && ctx.waitUntil) ctx.waitUntil(runCustomHook());
            else await runCustomHook();
            return new Response("OK", { status: 200 });
          }
        }

        if (
          url.pathname === "/app" ||
          url.pathname === "/miniapp" ||
          url.pathname === "/apk" ||
          url.pathname === "/download/teleport.apk" ||
          url.pathname === "/api/apk/version" ||
          url.pathname === "/favicon.ico" ||
          url.pathname === "/favicon.svg" ||
          url.pathname === "/botfather-splash.svg" ||
          url.pathname === "/manifest.json" ||
          url.pathname === "/manifest.webmanifest" ||
          url.pathname === "/sw.js" ||
          url.pathname === "/service-worker.js" ||
          url.pathname === "/api/import-json" ||
          url.pathname.startsWith("/api/tma/") ||
          (request.method === "GET" && url.pathname === "/" && url.searchParams.get("status") !== "1" && url.searchParams.get("setwebhook") !== "1")
        ) {
          const tmaRes = await handleTmaRequest(request, env, ctx);
          if (tmaRes && tmaRes.headers && tmaRes.headers.get("X-Internal-Defer-Kv-Flush") === "1") {
            deferKvFlushForThisRequest = true;
            const cleanHeaders = new Headers(tmaRes.headers);
            cleanHeaders.delete("X-Internal-Defer-Kv-Flush");
            const cleanRes = new Response(tmaRes.body, {
              status: tmaRes.status,
              statusText: tmaRes.statusText,
              headers: cleanHeaders
            });
            return attachWorkerDiagHeader(cleanRes, url.pathname);
          }
          return attachWorkerDiagHeader(tmaRes, url.pathname);
        }

        if (request.method === "GET") {
          const configuredWebhookBase = resolveCleanWorkerOrigin(env, url.origin);
          const officialWebhookEndpoint = `${configuredWebhookBase}/webhook`;
          if (url.pathname === "/setwebhook" || url.searchParams.get("setwebhook") === "1") {
            const effBotToken = getBotToken(env);
            if (!effBotToken) {
              return new Response(JSON.stringify({
                ok: false,
                error: "TELEGRAM_BOT_TOKEN ist in diesem Worker nicht als Secret hinterlegt.",
                webhookUrl: officialWebhookEndpoint
              }, null, 2), {
                status: 400,
                headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const webhookSecurity = typeof getWebhookSecurityConfig === "function"
              ? await getWebhookSecurityConfig(env)
              : { secretToken: String(env.TELEGRAM_WEBHOOK_SECRET || ""), maxConnections: 8 };
            const activeSetWhSecret = String(webhookSecurity?.secretToken || "").trim();
            const incomingWhHeader = String(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "").trim();
            const incomingWhQuery = String(url.searchParams.get("secret") || "").trim();
            const incomingTokenQuery = String(url.searchParams.get("token") || "").trim();
            const eqSecret = typeof timingSafeEqualStr === "function" ? timingSafeEqualStr : ((a, b) => a === b);
            const hasValidWhSecret = Boolean(activeSetWhSecret && (eqSecret(incomingWhHeader, activeSetWhSecret) || eqSecret(incomingWhQuery, activeSetWhSecret)));
            let hasValidQueryAdminToken = false;
            let queryTokenD1Unavailable = false;
            if (!hasValidWhSecret && incomingTokenQuery && typeof verifyTmaSessionToken === "function") {
              const qPayload = await verifyTmaSessionToken(incomingTokenQuery, env).catch(() => null);
              const rawQTid = qPayload?.telegramId || qPayload?.tid || "";
              if (rawQTid) {
                const qTid = String(rawQTid);
                const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
                if (typeof isAuthorizedAdminId === "function" && isAuthorizedAdminId(env, qTid)) {
                  hasValidQueryAdminToken = true;
                } else if (hasD1) {
                  const qLookup = await getUserByTelegramIdFromD1(env, qTid, false, { returnErrorMeta: true }).catch(() => ({ row: null, d1ReadFailed: true }));
                  if (qLookup?.row && Number(qLookup.row.is_admin) === 1) hasValidQueryAdminToken = true;
                  else if (qLookup?.d1ReadFailed) queryTokenD1Unavailable = true;
                } else if (Boolean(qPayload?.isAdmin)) {
                  hasValidQueryAdminToken = true;
                }
              }
            }
            const whAdminAuth = (hasValidWhSecret || hasValidQueryAdminToken)
              ? null
              : await resolveTmaAuthContext(request, env).catch(() => null);
            const isWhAdmin = Boolean(hasValidWhSecret || hasValidQueryAdminToken || (whAdminAuth?.isAuthenticated && whAdminAuth?.user?.isAdmin));
            if (!isWhAdmin) {
              if (queryTokenD1Unavailable || whAdminAuth?.d1Unavailable) {
                return new Response(JSON.stringify({
                  ok: false,
                  code: "D1_TEMPORARILY_UNAVAILABLE",
                  error: "Datenbank vorübergehend überlastet – Admin-Prüfung bitte gleich erneut versuchen.",
                  retryAfterSec: 4
                }, null, 2), {
                  status: 503,
                  headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": "4", ...EDGE_HTML_SECURITY_HEADERS }
                });
              }
              const swFailRl = checkInMemoryIpRateLimit(setWebhookFailIpRateMap, request, 10, 300000);
              if (swFailRl.blocked) {
                return new Response(JSON.stringify({
                  ok: false,
                  code: "RATE_LIMITED",
                  error: `Zu viele ungültige Versuche. Bitte warte ${swFailRl.waitSec} Sekunden.`
                }), {
                  status: 429,
                  headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(swFailRl.waitSec), ...EDGE_HTML_SECURITY_HEADERS }
                });
              }
              const isAuthedNonAdmin = Boolean(whAdminAuth?.isAuthenticated && !whAdminAuth?.user?.isAdmin);
              return new Response(JSON.stringify({
                ok: false,
                code: isAuthedNonAdmin ? "ADMIN_REQUIRED" : "AUTH_REQUIRED",
                error: isAuthedNonAdmin
                  ? "Zugriff verweigert: Angemeldete Telegram-ID ist kein Admin."
                  : "Unauthorized: Admin-Session oder gültiges Webhook-Secret erforderlich."
              }, null, 2), {
                status: isAuthedNonAdmin ? 403 : 401,
                headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            const dropPendingParam = url.searchParams.get("drop_pending_updates");
            const dropPendingFlag = dropPendingParam === "1" || dropPendingParam === "true";
            const maxConnParam = parseInt(url.searchParams.get("max_connections") || "", 10);
            const effectiveMaxConn = (Number.isFinite(maxConnParam) && maxConnParam >= 1 && maxConnParam <= 40)
              ? maxConnParam
              : (webhookSecurity.maxConnections || 8);
            const whPayload = {
              url: officialWebhookEndpoint,
              max_connections: effectiveMaxConn,
              drop_pending_updates: dropPendingFlag,
              allowed_updates: ["message", "channel_post", "callback_query", "inline_query"]
            };
            if (activeSetWhSecret) {
              whPayload.secret_token = activeSetWhSecret;
            }
            let whJson = {};
            let whNetError = "";
            try {
              const whRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/setWebhook`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(whPayload)
              }, 6000);
              whJson = await whRes.json().catch(() => ({}));
            } catch (whErr) {
              whNetError = String(whErr?.message || "Telegram setWebhook Netzwerkfehler/Timeout");
            }
            if (whNetError) {
              return new Response(JSON.stringify({
                ok: false,
                webhookUrl: officialWebhookEndpoint,
                hasWebhookPassword: Boolean(activeSetWhSecret),
                maxConnections: effectiveMaxConn,
                dropPendingUpdates: dropPendingFlag,
                error: whNetError,
                telegramResponse: null,
                webhookInfo: null
              }, null, 2), {
                status: 503,
                headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", "Retry-After": "4", ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            let liveInfo = null;
            if (whJson?.ok) {
              try {
                const infoRes = await fetchWithTimeout(`https://api.telegram.org/bot${effBotToken}/getWebhookInfo`, {}, 4500);
                const infoJson = await infoRes.json().catch(() => ({}));
                if (infoJson?.ok && infoJson?.result) liveInfo = infoJson.result;
              } catch (_e) {}
            }
            return new Response(JSON.stringify({
              ok: Boolean(whJson?.ok),
              webhookUrl: officialWebhookEndpoint,
              hasWebhookPassword: Boolean(activeSetWhSecret),
              maxConnections: effectiveMaxConn,
              dropPendingUpdates: dropPendingFlag,
              telegramResponse: whJson,
              webhookInfo: liveInfo
            }, null, 2), {
              status: whJson?.ok ? 200 : 502,
              headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...EDGE_HTML_SECURITY_HEADERS }
            });
          }

          const statusAuth = typeof resolveTmaAuthContext === "function"
            ? await resolveTmaAuthContext(request, env).catch(() => ({ isAuthenticated: false, user: null }))
            : { isAuthenticated: false, user: null };
          if (!statusAuth.isAuthenticated || !statusAuth.user?.isAdmin) {
            return new Response(JSON.stringify({
              ok: true,
              status: "online"
            }), {
              status: 200,
              headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS }
            });
          }

          return new Response(JSON.stringify({
            status: "online",
            service: "TelePort Movie & Series Bot + Mini-App (Cloudflare Worker v3.7.0)",
            webhookUrl: officialWebhookEndpoint,
            miniAppUrl: `${configuredWebhookBase}/app`,
            studioUrl: `${configuredWebhookBase}/studio`,
            botFatherSplashSvgUrl: `${configuredWebhookBase}/botfather-splash.svg`,
            customBotWebhookEndpoint: `${configuredWebhookBase}/api/telegram/custom-webhook`,
            timestamp: new Date().toISOString(),
            configuredSecrets: {
              TELEGRAM_BOT_TOKEN: !!getBotToken(env),
              TMDB_BEARER_TOKEN: !!env.TMDB_BEARER_TOKEN,
              WEBHOOK_URL: officialWebhookEndpoint,
              MOVIE_SAVED: !!env.MOVIE_SAVED,
              D1_DB: !!(env.DB || env.MOVIE_DB),
            },
            help: "Sende Telegram Webhook Updates per POST an /webhook (oder /), konfiguriere das Webhook-Passwort im Admin-Tab 'Bot & Einstellungen' oder öffne /app für die Mini-App."
          }, null, 2), {
            status: 200,
            headers: { "Content-Type": "application/json; charset=utf-8", ...EDGE_HTML_SECURITY_HEADERS },
          });
        }

        if (request.method === "POST" && (url.pathname === "/" || url.pathname === "/webhook" || url.pathname === "/webhook/")) {
          const webhookStartMs = Date.now();
          // 0-IO Edge-Gatekeeper (Warm Cache) + konsistenter Cold-Start-Sync
          const secCheck = typeof verifyWebhookSecretFast === "function"
            ? await verifyWebhookSecretFast(request, url, env, { allowQuerySecret: true })
            : { ok: true, fastPath: "bypass" };
          if (!secCheck.ok) {
            const whAuthFailRl = checkInMemoryIpRateLimit(mainWebhookAuthFailIpRateMap, request, 15, 300000);
            if (whAuthFailRl.blocked) {
              return new Response("Too Many Requests", {
                status: 429,
                headers: { "Retry-After": String(whAuthFailRl.waitSec), ...EDGE_HTML_SECURITY_HEADERS }
              });
            }
            if (typeof recordWebhookDiagEvent === "function") {
              recordWebhookDiagEvent(env, {
                status: 401,
                fastPath: secCheck.fastPath || "reject",
                configSource: secCheck.configSource || "",
                hasHeader: secCheck.hasHeader,
                hasQuery: secCheck.hasQuery,
                durationMs: Date.now() - webhookStartMs,
                error: secCheck.hasHeader || secCheck.hasQuery
                  ? "Webhook-Secret stimmt nicht mit aktiver Konfiguration überein"
                  : "Kein X-Telegram-Bot-Api-Secret-Token Header gesendet"
              }, { persistFailure: true, ctx });
            }
            return new Response("Unauthorized: Invalid Telegram Webhook Secret Password", { status: 401, headers: EDGE_HTML_SECURITY_HEADERS });
          }

          const update = await request.json().catch(() => null);
          if (!update || typeof update !== "object") {
            if (typeof recordWebhookDiagEvent === "function") {
              recordWebhookDiagEvent(env, {
                status: 200,
                fastPath: "invalid_json",
                configSource: secCheck.configSource || "",
                durationMs: Date.now() - webhookStartMs
              });
            }
            return new Response("OK", { status: 200 });
          }

          const updSummary = typeof extractWebhookUpdateSummary === "function"
            ? extractWebhookUpdateSummary(update)
            : { updateId: update.update_id ?? null, updateType: "update", command: "" };

          // Anti-Retry-Storm: Doppelte update_id aus Telegram-Retries in <0.1ms im RAM abfangen
          if (typeof isDuplicateTelegramUpdateId === "function" && isDuplicateTelegramUpdateId(update.update_id)) {
            if (typeof recordWebhookDiagEvent === "function") {
              recordWebhookDiagEvent(env, {
                status: 200,
                fastPath: "duplicate_skip",
                updateId: updSummary.updateId,
                updateType: updSummary.updateType,
                command: updSummary.command,
                configSource: secCheck.configSource || "",
                durationMs: Date.now() - webhookStartMs
              });
            }
            return new Response("OK", { status: 200 });
          }

          // Anti-Spam Flood-Guard für eingehende Bot-Interaktionen (Nachrichten, Callbacks, Inline-Queries)
          // Blockiert niemals Kanal-Ingests (channel_post/edited_channel_post) oder Administratoren.
          const interactiveSenderId = String(
            update.message?.from?.id ||
            update.callback_query?.from?.id ||
            update.inline_query?.from?.id ||
            ""
          ).trim();
          const isInteractiveUserUpdate = Boolean(interactiveSenderId && !update.channel_post && !update.edited_channel_post);
          if (isInteractiveUserUpdate) {
            const isAdminSender = typeof isAuthorizedAdminId === "function" && isAuthorizedAdminId(env, interactiveSenderId);
            if (!isAdminSender) {
              const whFlood = checkScopedRateLimit(webhookUserFloodMap, `tg:${interactiveSenderId}`, 18, 15000);
              if (whFlood.blocked) {
                if (typeof recordWebhookDiagEvent === "function") {
                  recordWebhookDiagEvent(env, {
                    status: 200,
                    fastPath: "anti_spam_drop",
                    updateId: updSummary.updateId,
                    updateType: updSummary.updateType,
                    command: updSummary.command,
                    configSource: secCheck.configSource || "",
                    durationMs: Date.now() - webhookStartMs
                  });
                }
                return new Response("OK", { status: 200 });
              }
            }
          }

          deferKvFlushForThisRequest = true;
          const runAll = async () => {
            try {
              await handleUpdate(env, update);
              if (typeof recordWebhookDiagEvent === "function") {
                recordWebhookDiagEvent(env, {
                  status: 200,
                  fastPath: secCheck.fastPath || "ok",
                  updateId: updSummary.updateId,
                  updateType: updSummary.updateType,
                  command: updSummary.command,
                  configSource: secCheck.configSource || "",
                  durationMs: Date.now() - webhookStartMs
                });
              }
            } catch (err) {
              console.error("[webhook] handleUpdate Fehler:", err);
              if (typeof recordWebhookDiagEvent === "function") {
                recordWebhookDiagEvent(env, {
                  status: 500,
                  fastPath: "handle_error",
                  updateId: updSummary.updateId,
                  updateType: updSummary.updateType,
                  command: updSummary.command,
                  configSource: secCheck.configSource || "",
                  durationMs: Date.now() - webhookStartMs,
                  error: err?.message || String(err || "handleUpdate Fehler")
                }, { persistFailure: true, ctx });
              }
            } finally {
              if (typeof flushD1BatchBuffer === "function") {
                await flushD1BatchBuffer(env).catch(() => {});
              }
              await flushDirtyKvBatch(env).catch(() => {});
            }
          };
          if (ctx && ctx.waitUntil) {
            ctx.waitUntil(runAll());
          } else {
            await runAll();
          }
          return new Response("OK", { status: 200 });
        }

        return new Response("Method not allowed", {
          status: 405,
          headers: { ...EDGE_HTML_SECURITY_HEADERS }
        });
      } catch (err) {
        console.error("[Worker Root Error]:", err);
        let reqPath = "";
        try { reqPath = new URL(request.url).pathname; } catch (_e) {}
        const errMsg = String(err?.message || err || "Interner Serverfehler im Worker.");
        const isTransientOverload = /D1_ERROR|database is locked|overloaded|busy|too many subrequests|rate.?limit|429|503|timed?\s*out/i.test(errMsg);
        const isTelegramWebhookPost = request.method === "POST" && (
          reqPath === "/" ||
          reqPath === "/webhook" ||
          reqPath === "/webhook/" ||
          reqPath === "/api/telegram/custom-webhook"
        );
        if (isTelegramWebhookPost) {
          return new Response("OK", { status: 200 });
        }
        if (reqPath.startsWith("/api/") || reqPath === "/setwebhook") {
          return new Response(JSON.stringify({
            ok: false,
            error: isTransientOverload ? "Dienst kurzzeitig überlastet. Bitte kurz warten." : "Interner Serverfehler im Worker.",
            ...(isTransientOverload ? { retryAfterSec: 4 } : {})
          }), {
            status: isTransientOverload ? 503 : 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              ...EDGE_HTML_SECURITY_HEADERS,
              ...(isTransientOverload ? { "Retry-After": "4" } : {})
            }
          });
        }
        return new Response(
          isTransientOverload ? "Dienst kurzzeitig überlastet. Bitte gleich erneut laden." : "Interner Serverfehler. Bitte Seite neu laden.",
          {
            status: isTransientOverload ? 503 : 500,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "no-store",
              ...EDGE_HTML_SECURITY_HEADERS,
              ...(isTransientOverload ? { "Retry-After": "4" } : {})
            }
          }
        );
      } finally {
        if (!deferKvFlushForThisRequest) {
          const flushFinal = async () => {
            if (typeof flushD1BatchBuffer === "function") {
              await flushD1BatchBuffer(env).catch(() => {});
            }
            await flushDirtyKvBatch(env).catch(() => {});
          };
          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(flushFinal());
          } else {
            await flushFinal();
          }
        }
      }
      });
    },

    async scheduled(controller, env, ctx) {
      await runWithWorkerRequestContext(
        { env, ctx, origin: "", route: `cron:${controller?.cron || "scheduled"}` },
        async () => {
          try {
            const now = Date.now();
            // 1. Kombinierte O(1)-Fast-Probe für History-System & Ingest-Inbox in 1 einzigen D1-Batch (0 D1-Writes im Leerlauf!)
            const emptyHistProbe = { hasActiveOrQueuedJob: false, activeJob: null, hasPendingArchive: false, hasPendingProbeDeletes: false };
            let histProbe = emptyHistProbe;
            let ingestProbe = null;
            let hasPendingAntiSpam = false;
            if (typeof getCombinedCronFastProbeFromD1 === "function") {
              const combined = await getCombinedCronFastProbeFromD1(env, now).catch(() => null);
              if (combined) {
                histProbe = combined.histProbe || emptyHistProbe;
                ingestProbe = combined.ingestProbe || null;
                hasPendingAntiSpam = Boolean(combined.hasPendingAntiSpam);
              }
            } else {
              [histProbe, ingestProbe] = await Promise.all([
                typeof getHistorySystemCronFastProbeFromD1 === "function"
                  ? getHistorySystemCronFastProbeFromD1(env, now).catch(() => emptyHistProbe)
                  : Promise.resolve(emptyHistProbe),
                typeof getChannelIngestCronFastProbeFromD1 === "function"
                  ? getChannelIngestCronFastProbeFromD1(env, now, null).catch(() => null)
                  : Promise.resolve(null)
              ]);
            }

            // 1b. Liegengebliebene Anti-Spam-Zustellungen aus D1 zuverlässig im Hintergrund abarbeiten (0 Kosten im Leerlauf!)
            if (
              hasPendingAntiSpam &&
              typeof drainAntiSpamQueue === "function" &&
              hasSubrequestBudget(36)
            ) {
              await drainAntiSpamQueue(env, 8, false, { refreshFromD1: true }).catch(() => null);
            }

            // 2. Bestehende Ingest-Inbox (Live-Priorität vor History!) zuerst flushen – im reinen Leerlauf komplett überspringen.
            // Wenn ein History-Job aktiv ist, reservieren wir fair Subrequest-Budget für Stufe A + Stufe B.
            const hasCronHistoryWork = Boolean(
              histProbe.hasActiveOrQueuedJob &&
              histProbe.activeJob?.cronEnabled &&
              (histProbe.activeJob?.workerLeaseUntil || 0) <= now &&
              (histProbe.activeJob?.floodUntil || 0) <= now
            );
            const hasCronIngestWork = Boolean(
              !ingestProbe ||
              Number(ingestProbe.totalPending || 0) > 0 ||
              ingestProbe.hasExpiredLocks ||
              ingestProbe.hasPendingReactions
            );
            if (hasCronIngestWork && typeof runScheduledChannelIngestFlush === "function") {
              await runScheduledChannelIngestFlush(env, {
                source: "cron",
                forceFlush: false,
                maxResolvePerRun: hasCronHistoryWork ? 4 : 6,
                prefetchedProbe: ingestProbe
              }).catch(() => null);
            }

            // 3. Stufe A: History-Probe-Crawler oder Crash-Recovery-Löschung nur bei echtem Bedarf & ausreichendem Budget
            let crawlStepRes = null;
            if (hasCronHistoryWork && typeof runHistoryCrawlStep === "function" && hasSubrequestBudget(24)) {
              crawlStepRes = await runHistoryCrawlStep(env, {
                source: "cron",
                maxHitsPerStep: 12,
                maxProbesPerStep: 18,
                subrequestCeiling: 36
              }).catch(() => null);
              // Wenn der Job gerade abgeschlossen wurde, letzte freigegebene Zeilen direkt im selben Tick anstoßen
              if (crawlStepRes?.jobCompleted && crawlStepRes?.job?.sourceChatId && hasSubrequestBudget(32) && typeof runScheduledChannelIngestFlush === "function") {
                await runScheduledChannelIngestFlush(env, {
                  source: "cron",
                  forceFlush: true,
                  filterChatId: crawlStepRes.job.sourceChatId,
                  maxResolvePerRun: 4
                }).catch(() => null);
              }
            } else if (histProbe.hasPendingProbeDeletes && typeof flushPendingHistoryProbeDeletes === "function" && hasSubrequestBudget(38)) {
              await flushPendingHistoryProbeDeletes(env, { subrequestCeiling: 42 }).catch(() => null);
            }

            // 4. Stufe C: Entkoppeltes Sortiertes Themen-Archiv (max. 4 Posts / max. 2 neue Topics je Tick, 14/Min-Pacing)
            if (
              (histProbe.hasPendingArchive || crawlStepRes?.jobCompleted) &&
              typeof processArchiveMirrorQueueBatch === "function" &&
              hasSubrequestBudget(34)
            ) {
              const archBatchRes = await processArchiveMirrorQueueBatch(env, {
                maxPosts: 4,
                maxNewTopics: 2,
                subrequestCeiling: 42
              }).catch(() => null);
              if (
                (Number(archBatchRes?.postedCount || 0) > 0 || Number(archBatchRes?.newTopicsCreated || 0) > 0) &&
                typeof maybeAutoSyncArchiveDirectory === "function" &&
                hasSubrequestBudget(36)
              ) {
                await maybeAutoSyncArchiveDirectory(env, { subrequestCeiling: 42 }).catch(() => null);
              }
            }

            // 5. D1-Hygiene (30T Inbox-Löschung, 30T verlustfreie Archiv-Kompaktierung, TTL-Caches) – max. 1x alle 6 Stunden
            const utcNow = new Date(now);
            if (
              utcNow.getUTCHours() % 6 === 0 &&
              utcNow.getUTCMinutes() < 2 &&
              typeof runD1HygienePassInD1 === "function" &&
              hasSubrequestBudget(36)
            ) {
              await runD1HygienePassInD1(env, {
                inboxRetentionDays: 30,
                archiveCompactDays: 30,
                force: false
              }).catch(() => null);
            }
          } finally {
            if (typeof flushD1BatchBuffer === "function") {
              await flushD1BatchBuffer(env).catch(() => {});
            }
            if (typeof flushDirtyKvBatch === "function") {
              await flushDirtyKvBatch(env).catch(() => {});
            }
          }
        }
      );
    },
  };

export {
  EPISODE_GROUP_TYPES,
  FORCE_EPISODE_GROUP_SERIES,
  formatShortVersionLabel,
  normalizeCompactVersionTags,
  ROMAN_NUMERALS,
  cleanMovieQuery,
  resolveSeriesVersionOnTMDb,
  findOnTMDbWithValidation,
  detectVideoQuality,
  getCleanContentLines,
  normalizeText,
  cleanMediaTitle,
  parseTelegramMessage,
  extractPreContext,
  parseMediaFilename,
  groupSeriesAndMoviesFromEntries,
  detectAndExtractTelegramBackupOrJson
};
