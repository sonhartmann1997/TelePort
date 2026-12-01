const CACHE_NAME = "teleport-v4";
const ASSET_CACHE = "teleport-assets-v1";
const IMG_CACHE = "teleport-img-v2";
const LOGO_CACHE = "teleport-logo-v1";
const STORY_CACHE = "teleport-story-v1";
const MAX_IMG = 150;
const MAX_LOGOS = 120;
const MAX_STORIES = 80;
const MAX_ASSETS = 32;
const APP_SHELL_TIMEOUT_MS = 900;
const COLLECTION_SWR_FRESH_MS = 5 * 60 * 1000;
const APP_SHELL = [
  "/app",
  "/favicon.svg",
  "/manifest.json"
];

const _swCacheHandles = Object.create(null);
function getSwCache(name) {
  if (!_swCacheHandles[name]) {
    _swCacheHandles[name] = caches.open(name).catch((err) => {
      _swCacheHandles[name] = null;
      throw err;
    });
  }
  return _swCacheHandles[name];
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    getSwCache(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== ASSET_CACHE && k !== IMG_CACHE && k !== LOGO_CACHE && k !== STORY_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

const _swPutCounts = Object.create(null);
const _swTrimInFlight = Object.create(null);
const SW_TRIM_EVERY_N_PUTS = 15;

async function trimCacheIfNeeded(cacheName, limit) {
  if (_swTrimInFlight[cacheName]) return;
  _swTrimInFlight[cacheName] = true;
  try {
    const cache = await getSwCache(cacheName);
    const keys = await cache.keys();
    if (keys.length > limit) {
      await Promise.all(keys.slice(0, keys.length - limit).map((k) => cache.delete(k)));
    }
  } catch (_e) {
  } finally {
    _swTrimInFlight[cacheName] = false;
  }
}

async function putCapped(cacheName, req, res, limit) {
  try {
    const cache = await getSwCache(cacheName);
    await cache.put(req, res);
    const nextCount = (_swPutCounts[cacheName] || 0) + 1;
    if (nextCount >= SW_TRIM_EVERY_N_PUTS) {
      _swPutCounts[cacheName] = 0;
      await trimCacheIfNeeded(cacheName, limit);
    } else {
      _swPutCounts[cacheName] = nextCount;
    }
  } catch (_e) {}
}

function isSwResponseFresh(res, maxAgeMs) {
  if (!res || !res.headers) return false;
  const dateHeader = res.headers.get("date");
  if (!dateHeader) return false;
  const parsedMs = Date.parse(dateHeader);
  if (!Number.isFinite(parsedMs)) return false;
  return (Date.now() - parsedMs) < maxAgeMs;
}

function parseSwCacheControl(res) {
  const cc = String((res && res.headers && res.headers.get("cache-control")) || "").toLowerCase();
  if (!cc) return { noStore: false, maxAgeMs: null };
  const noStore = cc.includes("no-store") || cc.includes("no-cache") || cc.includes("private");
  const m = cc.match(/max-age=(\d+)/);
  const maxAgeMs = m ? (Number(m[1]) * 1000) : null;
  return { noStore, maxAgeMs };
}

function isSwCachedApiFresh(res, fallbackMaxAgeMs) {
  if (!res) return false;
  const { noStore, maxAgeMs } = parseSwCacheControl(res);
  if (noStore) return false;
  const effectiveMaxAgeMs = (typeof maxAgeMs === "number" && Number.isFinite(maxAgeMs))
    ? maxAgeMs
    : fallbackMaxAgeMs;
  if (!(effectiveMaxAgeMs > 0)) return false;
  const dateHeader = res.headers && res.headers.get("date");
  if (!dateHeader) return effectiveMaxAgeMs >= 5 * 60 * 1000;
  return isSwResponseFresh(res, effectiveMaxAgeMs);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // 1. App-Shell (HTML, Manifest, Icon): Network-First mit 1,8s-Timeout-Fallback auf den Shell-Cache (schneller Start bei schwachem TV-/Mobil-WLAN)
  if (url.origin === self.location.origin) {
    if (
      url.pathname === "/" ||
      url.pathname === "/app" ||
      url.pathname === "/miniapp" ||
      url.pathname === "/favicon.svg" ||
      url.pathname === "/manifest.json"
    ) {
      const isHtmlShell =
        url.pathname === "/" ||
        url.pathname === "/app" ||
        url.pathname === "/miniapp";
      const hasSensitiveQuery =
        url.searchParams.has("tgLaunch") ||
        url.searchParams.has("token") ||
        url.searchParams.has("secret");
      const cacheKey = new Request(url.origin + url.pathname);
      event.respondWith((async () => {
        const cache = await getSwCache(CACHE_NAME).catch(() => null);
        const cachedShell = cache
          ? ((await cache.match(cacheKey)) || (isHtmlShell ? await cache.match("/app") : null))
          : null;
        const networkPromise = fetch(req).then((networkRes) => {
          if (networkRes && networkRes.status === 200 && !hasSensitiveQuery && cache) {
            const resClone = networkRes.clone();
            event.waitUntil(cache.put(cacheKey, resClone).catch(() => {}));
          } else if (networkRes && networkRes.status >= 500 && isHtmlShell && cachedShell && !hasSensitiveQuery) {
            try {
              if (networkRes.body && typeof networkRes.body.cancel === "function") {
                networkRes.body.cancel().catch(() => {});
              }
            } catch (_cErr) {}
            return cachedShell;
          }
          return networkRes;
        });
        if (!cachedShell || hasSensitiveQuery) {
          return networkPromise.catch(() => cachedShell || Response.error());
        }
        let timeoutId = null;
        const timeoutPromise = new Promise((resolve) => {
          timeoutId = setTimeout(() => resolve(cachedShell), APP_SHELL_TIMEOUT_MS);
        });
        event.waitUntil(networkPromise.catch(() => {}));
        try {
          const winner = await Promise.race([
            networkPromise.catch(() => cachedShell),
            timeoutPromise
          ]);
          return winner || cachedShell;
        } finally {
          if (timeoutId !== null) clearTimeout(timeoutId);
        }
      })());
      return;
    }

    // Content-gehashte immutable Build- & TMA-Assets (/assets/*): Reines Cache-First ohne redundante Hintergrund-Abrufe
    if (url.pathname.startsWith("/assets/")) {
      event.respondWith(
        getSwCache(ASSET_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200) {
                event.waitUntil(putCapped(ASSET_CACHE, req, networkRes.clone(), MAX_ASSETS));
              }
              return networkRes;
            }).catch(() => Response.error());
          })
        ).catch(() => fetch(req))
      );
      return;
    }

    // Statische Film-/Serien-Logos (/api/tma/logo & /api/tma/logos): Cache-First mit Cache-Control-Respekt (unvollständige 60s-Batches veralten sauber)
    if (url.pathname === "/api/tma/logo" || url.pathname === "/api/tma/logos") {
      event.respondWith(
        getSwCache(LOGO_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached && isSwCachedApiFresh(cached, 24 * 60 * 60 * 1000)) return cached;
            return fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200 && !parseSwCacheControl(networkRes).noStore) {
                event.waitUntil(putCapped(LOGO_CACHE, req, networkRes.clone(), MAX_LOGOS));
              }
              return networkRes;
            }).catch(() => cached || Response.error());
          })
        ).catch(() => fetch(req))
      );
      return;
    }

    // Episoden-Handlungen, Übersetzungen & öffentliche Filmreihen-Suchen: Cache-First mit Cache-Control-TTL (0 Worker-Hits solange frisch)
    if (
      url.pathname === "/api/tma/episode-story" ||
      url.pathname === "/api/tma/translate" ||
      (url.pathname === "/api/tma/collections" && url.searchParams.has("q") && !url.searchParams.has("id"))
    ) {
      const fallbackTtlMs = url.pathname === "/api/tma/collections" ? (15 * 60 * 1000) : (6 * 60 * 60 * 1000);
      event.respondWith(
        getSwCache(STORY_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached && isSwCachedApiFresh(cached, fallbackTtlMs)) return cached;
            return fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200 && !parseSwCacheControl(networkRes).noStore) {
                event.waitUntil(putCapped(STORY_CACHE, req, networkRes.clone(), MAX_STORIES));
              }
              return networkRes;
            }).catch(() => cached || Response.error());
          })
        ).catch(() => fetch(req))
      );
      return;
    }

    // Statische Sammlungen-/Universen-Listen (ohne ?id/?q): Stale-While-Revalidate mit 5-Minuten-Frische-Schutz
    if (
      (url.pathname === "/api/tma/collections" && !url.searchParams.has("id") && !url.searchParams.has("q")) ||
      (url.pathname === "/api/tma/universes" && !url.searchParams.has("id"))
    ) {
      event.respondWith(
        getSwCache(LOGO_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached && isSwResponseFresh(cached, COLLECTION_SWR_FRESH_MS)) {
              return cached;
            }
            const fetchPromise = fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200 && !parseSwCacheControl(networkRes).noStore) {
                event.waitUntil(putCapped(LOGO_CACHE, req, networkRes.clone(), MAX_LOGOS));
              }
              return networkRes;
            }).catch(() => cached || Response.error());
            if (cached) {
              event.waitUntil(fetchPromise.catch(() => {}));
              return cached;
            }
            return fetchPromise;
          })
        ).catch(() => fetch(req))
      );
      return;
    }
  }

  // 2. TMDb-Bilder: Gezielter Cache-First direkt im IMG_CACHE (kein Scan über alle Cache-Datenbanken)
  if (url.hostname === "image.tmdb.org") {
    event.respondWith(
      getSwCache(IMG_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((networkRes) => {
            if (networkRes && (networkRes.status === 200 || networkRes.type === "opaque")) {
              event.waitUntil(putCapped(IMG_CACHE, req, networkRes.clone(), MAX_IMG));
            }
            return networkRes;
          }).catch(() => getSwCache(CACHE_NAME).then((c) => c.match("/favicon.svg")).then((m) => m || Response.error()).catch(() => Response.error()));
        })
      ).catch(() => fetch(req))
    );
    return;
  }
});
