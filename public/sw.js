const CACHE_NAME = "teleport-v4";
const ASSET_CACHE = "teleport-assets-v1";
const IMG_CACHE = "teleport-img-v2";
const LOGO_CACHE = "teleport-logo-v1";
const MAX_IMG = 150;
const MAX_LOGOS = 120;
const MAX_ASSETS = 32;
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
          .filter((k) => k !== CACHE_NAME && k !== ASSET_CACHE && k !== IMG_CACHE && k !== LOGO_CACHE)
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // 1. App-Shell (HTML, Manifest, Icon): Network-First ohne Query-Tokens im eigenen, unbeschnittenen Shell-Cache
  if (url.origin === self.location.origin) {
    if (
      url.pathname === "/" ||
      url.pathname === "/app" ||
      url.pathname === "/miniapp" ||
      url.pathname === "/favicon.svg" ||
      url.pathname === "/manifest.json"
    ) {
      const hasSensitiveQuery =
        url.searchParams.has("tgLaunch") ||
        url.searchParams.has("token") ||
        url.searchParams.has("secret");
      const cacheKey = new Request(url.origin + url.pathname);
      event.respondWith(
        fetch(req).then((networkRes) => {
          if (networkRes && networkRes.status === 200 && !hasSensitiveQuery) {
            const resClone = networkRes.clone();
            event.waitUntil(getSwCache(CACHE_NAME).then((cache) => cache.put(cacheKey, resClone)).catch(() => {}));
          }
          return networkRes;
        }).catch(() =>
          getSwCache(CACHE_NAME)
            .then((cache) => cache.match(cacheKey).then((m) => m || cache.match("/app")))
            .then((m) => m || Response.error())
        )
      );
      return;
    }

    // Content-gehashte immutable TMA-Assets (/assets/tma-*): Reines Cache-First im eigenen ASSET_CACHE
    if (url.pathname.startsWith("/assets/tma-")) {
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
        )
      );
      return;
    }

    // Gehashte Build-Assets (/assets/*): Cache-First mit Hintergrund-Revalidierung im eigenen ASSET_CACHE
    if (url.pathname.startsWith("/assets/")) {
      event.respondWith(
        getSwCache(ASSET_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            const fetchPromise = fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200) {
                event.waitUntil(putCapped(ASSET_CACHE, req, networkRes.clone(), MAX_ASSETS));
              }
              return networkRes;
            }).catch(() => cached || Response.error());
            return cached || fetchPromise;
          })
        )
      );
      return;
    }

    // Statische Film-/Serien-Logos (/api/tma/logo & /api/tma/logos): Cache-First im Browser statt wiederholter Worker-Hits
    if (url.pathname === "/api/tma/logo" || url.pathname === "/api/tma/logos") {
      event.respondWith(
        getSwCache(LOGO_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200) {
                event.waitUntil(putCapped(LOGO_CACHE, req, networkRes.clone(), MAX_LOGOS));
              }
              return networkRes;
            }).catch(() => Response.error());
          })
        )
      );
      return;
    }

    // Statische Sammlungen-/Universen-Listen (ohne ?id/?q): Stale-While-Revalidate im Browser-Cache
    if (
      (url.pathname === "/api/tma/collections" && !url.searchParams.has("id") && !url.searchParams.has("q")) ||
      (url.pathname === "/api/tma/universes" && !url.searchParams.has("id"))
    ) {
      event.respondWith(
        getSwCache(LOGO_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            const fetchPromise = fetch(req).then((networkRes) => {
              if (networkRes && networkRes.status === 200) {
                event.waitUntil(putCapped(LOGO_CACHE, req, networkRes.clone(), MAX_LOGOS));
              }
              return networkRes;
            }).catch(() => cached || Response.error());
            return cached || fetchPromise;
          })
        )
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
          }).catch(() => getSwCache(CACHE_NAME).then((c) => c.match("/favicon.svg")).then((m) => m || Response.error()));
        })
      )
    );
    return;
  }
});
