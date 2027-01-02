  // 10-0. Ultra-lightweight 0-D1 Catalog Freshness Check (GET /api/v1/catalog/head)
  //       Returns 304 Not Modified (0 D1 reads!) when local IndexedDB catalog is already current.
  if (
    method === "GET" &&
    (pathname === "/api/v1/catalog/head" || pathname === "/api/catalog/head")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    let caller =
      typeof tpV1ResolveStatelessTp1sCaller === "function"
        ? await tpV1ResolveStatelessTp1sCaller(request, env)
        : null;
    let rawDbForHead = null;
    if (!caller && !TP_V1_REVOKED_REQUEST_MAP.has(request)) {
      rawDbForHead = await tpV1GetReadyDb(env);
      if (rawDbForHead) {
        caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDbForHead);
      }
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const head =
      typeof tpV1ReadCatalogHeadZeroD1 === "function"
        ? await tpV1ReadCatalogHeadZeroD1(env, rawDbForHead, url, ctx)
        : {
            db_epoch_id: String(caller.db_epoch_id || ""),
            catalog_head_rev: Number(caller.catalog_revision_id || 0),
            snapshot_rev: 0,
            current_key_version: Number(caller.current_key_version || 1),
            min_write_key_version: Number(caller.min_write_key_version || 1),
            catalog_total: 0,
            kv_snapshot_available: false,
            source: "fallback",
            d1_reads: 0,
          };
    // Only touch D1 as cold-start prime if KV/RAM/Edge had zero revision info AND D1 is available
    let effectiveHead = head;
    if (effectiveHead.catalog_head_rev === 0 && effectiveHead.snapshot_rev === 0 && !rawDbForHead) {
      const coldDb = await tpV1GetReadyDb(env).catch(() => null);
      if (coldDb && typeof tpV1ReadCatalogHeadZeroD1 === "function") {
        effectiveHead = await tpV1ReadCatalogHeadZeroD1(env, coldDb, url, ctx);
      }
    }
    const headRev = Math.max(
      0,
      Number(effectiveHead.catalog_head_rev || 0),
      Number(effectiveHead.snapshot_rev || 0)
    );
    const headEpoch = String(effectiveHead.db_epoch_id || "").trim();
    const epochToken = headEpoch.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) || "default";
    const headEtag = `"tp-head-${epochToken}-${headRev}-${Number(effectiveHead.snapshot_rev || 0)}-${Number(effectiveHead.current_key_version || 1)}"`;
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const hasSinceRevParam = url.searchParams.has("since_revision");
    const reqSinceRev = Math.max(0, Math.floor(Number(url.searchParams.get("since_revision") || 0) || 0));
    const reqEpoch = String(url.searchParams.get("db_epoch_id") || "").trim();
    const epochMatches = !reqEpoch || !headEpoch || reqEpoch === headEpoch;
    const revMatches = !(hasSinceRevParam && headRev > reqSinceRev);
    const isUpToDate =
      epochMatches &&
      revMatches &&
      ((Boolean(ifNoneMatch) && ifNoneMatch === headEtag) ||
        (reqSinceRev > 0 && headRev > 0 && reqSinceRev >= headRev));
    const headHeaders = {
      ETag: headEtag,
      "Cache-Control": "private, no-cache",
      "X-TP-D1-Reads": String(Number(effectiveHead.d1_reads || 0)),
      "X-TP-Head-Source": String(effectiveHead.source || "unknown"),
    };
    if (isUpToDate) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, headHeaders),
      });
    }
    const r2PublicUrl = String(env?.R2_SNAPSHOT_PUBLIC_URL || env?.CATALOG_R2_PUBLIC_URL || "").trim();
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        db_epoch_id: headEpoch,
        catalog_head_rev: headRev,
        snapshot_rev: Number(effectiveHead.snapshot_rev || 0),
        current_key_version: Number(effectiveHead.current_key_version || 1),
        min_write_key_version: Number(effectiveHead.min_write_key_version || 1),
        catalog_total: Number(effectiveHead.catalog_total || 0),
        kv_snapshot_available: Boolean(effectiveHead.kv_snapshot_available),
        r2_snapshot_public_url: r2PublicUrl,
        up_to_date: false,
        source: String(effectiveHead.source || "unknown"),
        d1_reads: Number(effectiveHead.d1_reads || 0),
      },
      200,
      headHeaders
    );
  }

  // 10a. Encrypted 0-D1 Catalog Snapshot from Cloudflare KV behind Login Auth
  //      (GET /api/v1/catalog/snapshot & GET /api/v1/catalog/snapshot/:part)
  //      Stateless tp1s verification first => 0 D1 reads and survives full D1 outage!
  if (
    method === "GET" &&
    (pathname === "/api/v1/catalog/snapshot" ||
      pathname === "/api/catalog/snapshot" ||
      pathname.startsWith("/api/v1/catalog/snapshot/") ||
      pathname.startsWith("/api/catalog/snapshot/"))
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    let caller =
      typeof tpV1ResolveStatelessTp1sCaller === "function"
        ? await tpV1ResolveStatelessTp1sCaller(request, env)
        : null;
    if (!caller && !TP_V1_REVOKED_REQUEST_MAP.has(request)) {
      const rawDb = await tpV1GetReadyDb(env);
      if (rawDb) {
        caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
      } else {
        const authHeader = String(request.headers.get("Authorization") || "").trim();
        const sessionHeader = String(request.headers.get("X-Teleport-Session") || "").trim();
        const hasNonTp1sAuth = Boolean(
          request.headers.get("X-Telegram-Init-Data") ||
            (authHeader && !authHeader.toLowerCase().startsWith("bearer tp1s.")) ||
            (sessionHeader && !sessionHeader.startsWith("tp1s."))
        );
        if (hasNonTp1sAuth) {
          return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
        }
      }
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }
    const kvBinding =
      env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function"
        ? env.MOVIE_SAVED
        : null;
    if (!kvBinding) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SNAPSHOT_NOT_FOUND" },
        404
      );
    }
    const SNAP_PART_RE = /^tp-snap-\d{4}\.bin$/;
    let partName = String(url.searchParams.get("part") || "").trim();
    if (!partName) {
      const subMatch = pathname.match(/^\/api(?:\/v1)?\/catalog\/snapshot\/([^/]+)$/);
      if (subMatch) {
        try {
          partName = decodeURIComponent(subMatch[1]).trim();
        } catch {
          partName = "";
        }
      }
    }
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();

    const snapEdgeCache =
      typeof caches !== "undefined" && caches?.default ? caches.default : null;
    const tpV1KvManifestCache =
      globalThis.__tpV1KvSnapManifestCache ||
      (globalThis.__tpV1KvSnapManifestCache = new WeakMap());
    const tpV1KvPartCacheByBinding =
      globalThis.__tpV1KvSnapPartCache ||
      (globalThis.__tpV1KvSnapPartCache = new WeakMap());
    const KV_SNAP_RAM_TTL_MS = 120000;
    const KV_SNAP_PART_RAM_MAX_ENTRIES = 4;
    const KV_SNAP_PART_RAM_MAX_BYTES = 524288;

    const getKvPartRamMap = () => {
      let m = tpV1KvPartCacheByBinding.get(kvBinding);
      if (!m) {
        m = new Map();
        tpV1KvPartCacheByBinding.set(kvBinding, m);
      }
      return m;
    };

    const manifestEdgeCacheKey = snapEdgeCache
      ? tpV1BuildEdgeCacheKey(url, "/kv-snap/v1/manifest")
      : "";

    const buildManifestEntry = (manifestRaw, nowMs) => {
      if (!manifestRaw) return null;
      let manifestObj = null;
      try {
        manifestObj = JSON.parse(manifestRaw);
      } catch {
        return null;
      }
      const manifestRev = Number(manifestObj?.snapshot_rev ?? manifestObj?.snapshot_revision_id ?? 0);
      const manifestEpoch = String(manifestObj?.db_epoch_id || "").trim();
      const manifestEpochToken =
        manifestEpoch.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) || "default";
      const manifestEtag = `"tp-snap-v1-${manifestEpochToken}-${manifestRev}-${Number(manifestObj?.key_version || 1)}"`;
      const entry = {
        manifestRaw,
        manifestObj,
        manifestRev,
        manifestEpoch,
        manifestEpochToken,
        manifestEtag,
        expiresAt: nowMs + KV_SNAP_RAM_TTL_MS,
      };
      tpV1KvManifestCache.set(kvBinding, entry);
      return entry;
    };

    const loadKvManifestCached = async () => {
      const nowMs = Date.now();
      const cached = tpV1KvManifestCache.get(kvBinding);
      if (cached && cached.expiresAt > nowMs) {
        return cached;
      }
      if (snapEdgeCache && manifestEdgeCacheKey) {
        try {
          const edgeManifestHit = await snapEdgeCache.match(manifestEdgeCacheKey);
          if (edgeManifestHit) {
            const edgeRaw = await edgeManifestHit.text();
            const edgeEntry = buildManifestEntry(edgeRaw, nowMs);
            if (edgeEntry) return edgeEntry;
          }
        } catch {}
      }
      const manifestRaw = await kvBinding.get("tp_catalog_snapshot_v1:manifest");
      if (!manifestRaw) return null;
      const entry = buildManifestEntry(manifestRaw, nowMs);
      if (!entry) return null;
      if (snapEdgeCache && manifestEdgeCacheKey) {
        const putManifestPromise = snapEdgeCache
          .put(
            manifestEdgeCacheKey,
            new Response(manifestRaw, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=120",
                "ETag": entry.manifestEtag,
              },
            })
          )
          .catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(putManifestPromise);
        }
      }
      return entry;
    };

    if (partName) {
      if (!SNAP_PART_RE.test(partName)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_SNAPSHOT_PART" },
          400
        );
      }

      // Optional validated rev/epoch hint from manifest-aware clients allows 0-KV-read RAM/Edge lookup
      // even if the 120s manifest edge cache expired (misses fall through cleanly to loadKvManifestCached).
      const rawHintRev = Number(url.searchParams.get("rev") || 0);
      const rawHintEpoch = String(url.searchParams.get("epoch") || "").trim();
      const hintEpochToken =
        rawHintEpoch && /^[A-Za-z0-9_.-]{1,64}$/.test(rawHintEpoch) ? rawHintEpoch : "";
      const hasValidPartHint =
        Number.isSafeInteger(rawHintRev) && rawHintRev > 0 && Boolean(hintEpochToken);

      const tryServePartFromCaches = async (epochToken, revNum) => {
        if (!(revNum > 0) || !epochToken) return null;
        const ramKey = `${epochToken}:${revNum}:${partName}`;
        const edgeKey = snapEdgeCache
          ? tpV1BuildEdgeCacheKey(
              url,
              `/kv-snap/v1/${encodeURIComponent(epochToken)}/${revNum}/${encodeURIComponent(partName)}`
            )
          : "";

        // 1. Isolate-RAM Cache for encrypted snapshot parts (0 KV reads even on workers.dev!)
        const partRamMap = getKvPartRamMap();
        const ramPart = partRamMap.get(ramKey);
        if (ramPart && ramPart.expiresAt > Date.now()) {
          if (ifNoneMatch && ramPart.etag && ifNoneMatch === ramPart.etag) {
            return new Response(null, {
              status: 304,
              headers: tpV1BuildHeaders(request, url, env, {
                "Cache-Control": "private, no-store",
                "ETag": ramPart.etag,
              }),
            });
          }
          return new Response(ramPart.body, {
            status: 200,
            headers: tpV1BuildHeaders(request, url, env, {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "private, no-store",
              "ETag": ramPart.etag,
            }),
          });
        }
        if (ramPart) partRamMap.delete(ramKey);

        // 2. Cloudflare Edge Cache (caches.default — active on Custom Domains, zone-scoped URL)
        if (snapEdgeCache && edgeKey) {
          try {
            const edgeHit = await snapEdgeCache.match(edgeKey);
            if (edgeHit) {
              const cachedEtag = String(edgeHit.headers.get("ETag") || "").trim();
              if (ifNoneMatch && cachedEtag && ifNoneMatch === cachedEtag) {
                try {
                  await edgeHit.body?.cancel();
                } catch {}
                return new Response(null, {
                  status: 304,
                  headers: tpV1BuildHeaders(request, url, env, {
                    "Cache-Control": "private, no-store",
                    "ETag": cachedEtag,
                  }),
                });
              }
              return new Response(edgeHit.body, {
                status: 200,
                headers: tpV1BuildHeaders(request, url, env, {
                  "Content-Type": "text/plain; charset=utf-8",
                  "Cache-Control": "private, no-store",
                  ...(cachedEtag ? { "ETag": cachedEtag } : {}),
                }),
              });
            }
          } catch {}
        }
        return null;
      };

      if (hasValidPartHint) {
        const hintHit = await tryServePartFromCaches(hintEpochToken, rawHintRev);
        if (hintHit) return hintHit;
      }

      const manifestEntry = await loadKvManifestCached().catch(() => null);
      if (
        manifestEntry &&
        manifestEntry.manifestRev > 0 &&
        (!hasValidPartHint ||
          manifestEntry.manifestRev !== rawHintRev ||
          manifestEntry.manifestEpochToken !== hintEpochToken)
      ) {
        const manifestCacheHit = await tryServePartFromCaches(
          manifestEntry.manifestEpochToken,
          manifestEntry.manifestRev
        );
        if (manifestCacheHit) return manifestCacheHit;
      }

      const partRamKey =
        manifestEntry && manifestEntry.manifestRev > 0
          ? `${manifestEntry.manifestEpochToken}:${manifestEntry.manifestRev}:${partName}`
          : "";
      const partCacheKey =
        snapEdgeCache && manifestEntry && manifestEntry.manifestRev > 0
          ? tpV1BuildEdgeCacheKey(
              url,
              `/kv-snap/v1/${encodeURIComponent(manifestEntry.manifestEpochToken)}/${manifestEntry.manifestRev}/${encodeURIComponent(partName)}`
            )
          : "";

      // 3. Fallback to KV read (only on double-miss)
      const partBody = await kvBinding.get(`tp_catalog_snapshot_v1:part:${partName}`);
      if (!partBody) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "SNAPSHOT_PART_NOT_FOUND" },
          404
        );
      }
      const partEtag = `"tp-snap-part-${await tpV1Sha256Hex(partBody.slice(0, 128) + ":" + partBody.length)}"`;
      if (partRamKey && partBody.length <= KV_SNAP_PART_RAM_MAX_BYTES) {
        const partRamMap = getKvPartRamMap();
        if (partRamMap.size >= KV_SNAP_PART_RAM_MAX_ENTRIES && !partRamMap.has(partRamKey)) {
          const oldestKey = partRamMap.keys().next().value;
          if (oldestKey !== undefined) partRamMap.delete(oldestKey);
        }
        partRamMap.set(partRamKey, {
          body: partBody,
          etag: partEtag,
          expiresAt: Date.now() + KV_SNAP_RAM_TTL_MS,
        });
      }
      if (snapEdgeCache && partCacheKey) {
        const putPromise = snapEdgeCache
          .put(
            partCacheKey,
            new Response(partBody, {
              status: 200,
              headers: {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "public, max-age=86400",
                "ETag": partEtag,
              },
            })
          )
          .catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(putPromise);
        }
      }
      if (ifNoneMatch && ifNoneMatch === partEtag) {
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            "ETag": partEtag,
          }),
        });
      }
      return new Response(partBody, {
        status: 200,
        headers: tpV1BuildHeaders(request, url, env, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "private, no-store",
          "ETag": partEtag,
        }),
      });
    }

    const manifestEntry = await loadKvManifestCached();
    if (!manifestEntry) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SNAPSHOT_NOT_FOUND" },
        404
      );
    }
    const { manifestRaw, manifestEpoch, manifestEtag } = manifestEntry;
    const snapHeaders = {
      "Cache-Control": "private, no-store",
      "ETag": manifestEtag,
      ...(manifestEpoch ? { "X-DB-Epoch-Id": manifestEpoch } : {}),
    };
    if (ifNoneMatch && ifNoneMatch === manifestEtag) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, snapHeaders),
      });
    }
    return new Response(manifestRaw, {
      status: 200,
      headers: tpV1BuildHeaders(request, url, env, {
        "Content-Type": "application/json; charset=utf-8",
        ...snapHeaders,
      }),
    });
  }

  // 10. Cursor-Paginated Delta-Sync (GET /api/catalog/sync & /api/v1/catalog/sync)
  if (
    method === "GET" &&
    (pathname === "/api/catalog/sync" || pathname === "/api/v1/catalog/sync")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const sinceRevision = tpV1ParseNonNegInt(url.searchParams.get("since_revision"), 0) ?? 0;
    const cursorRevParam =
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id") ??
      url.searchParams.get("after_revision_id");
    const hasCursorRev = cursorRevParam !== null && String(cursorRevParam).trim() !== "";
    const rawCursorRev = hasCursorRev
      ? (tpV1ParseNonNegInt(cursorRevParam, 0) ?? 0)
      : 0;

    const cursorIdParam =
      url.searchParams.get("cursor_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("after_media_id");
    const hasCursorId = cursorIdParam !== null && String(cursorIdParam).trim() !== "";
    const rawCursorId = hasCursorId
      ? String(cursorIdParam || "").trim()
      : "";

    const rawLimitParam = url.searchParams.get("limit");
    const parsedLimit =
      rawLimitParam !== null && String(rawLimitParam).trim() !== ""
        ? Number(rawLimitParam)
        : 250;
    const effectiveLimit = Number.isFinite(parsedLimit)
      ? Math.min(250, Math.max(1, Math.floor(parsedLimit)))
      : 250;

    const clientEpochParam = String(url.searchParams.get("db_epoch_id") || "").trim();
    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();

    const boundRev =
      rawCursorRev > 0
        ? Math.max(sinceRevision, rawCursorRev)
        : sinceRevision;
    const boundId =
      rawCursorRev > 0 || rawCursorId
        ? rawCursorId
        : sinceRevision > 0
          ? "\uffff"
          : "";
    const isFirstCatalogPage = sinceRevision === 0 && rawCursorRev === 0 && !rawCursorId;

    // Speculatively batch [auth, catalogPage, (optional page-1 count)] into 1 D1 round-trip
    // ONLY on true cold misses (no If-None-Match, not already at warm head, no warm RAM hit).
    const warmHead =
      typeof tpV1CatalogHeadCache === "object" &&
      tpV1CatalogHeadCache &&
      tpV1CatalogHeadCache.db_epoch_id
        ? tpV1CatalogHeadCache
        : null;
    const warmRev = warmHead ? Number(warmHead.catalog_head_rev || 0) : 0;
    const warmEpoch = warmHead ? String(warmHead.db_epoch_id || "") : "";
    const warmCacheKey =
      warmEpoch && warmRev > 0
        ? tpV1BuildEdgeCacheKey(
            url,
            `/snap/${encodeURIComponent(warmEpoch)}/${warmRev}/${sinceRevision}/${rawCursorRev}/${encodeURIComponent(rawCursorId || "_")}/${effectiveLimit}`
          )
        : "";
    const hasWarmRamHit = Boolean(warmCacheKey && tpV1GetCatalogSnapRam(warmCacheKey));
    const warmClientOnHead = Boolean(
      warmRev > 0 &&
        (!clientEpochParam || clientEpochParam === warmEpoch) &&
        ((sinceRevision >= warmRev && !rawCursorId) || rawCursorRev > warmRev)
    );
    const hasWarmTotalForHead = Boolean(
      warmHead &&
        warmHead.catalog_total > 0 &&
        warmHead.catalog_total_rev === warmRev &&
        warmHead.catalog_total_epoch === warmEpoch
    );
    const speculatePage1Count = isFirstCatalogPage && !hasWarmTotalForHead;

    const edgeCache = typeof caches !== "undefined" && caches?.default ? caches.default : null;
    const isCustomDomainEdgeCapable = Boolean(
      edgeCache && url && url.hostname && !/\.workers\.dev$/i.test(url.hostname)
    );
    let preMatchedEdgeHit = null;
    if (isCustomDomainEdgeCapable && warmCacheKey && !ifNoneMatch && !hasWarmRamHit && !warmClientOnHead) {
      try {
        preMatchedEdgeHit = await edgeCache.match(warmCacheKey);
      } catch {}
    }

    let caller = null;
    let batchedCatalogRes = null;
    let batchedCatalogCountRow = null;
    const canSpeculateCatalogBatch =
      !ifNoneMatch &&
      !hasWarmRamHit &&
      !warmClientOnHead &&
      !preMatchedEdgeHit &&
      (!isCustomDomainEdgeCapable || Boolean(warmCacheKey)) &&
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function";

    if (canSpeculateCatalogBatch) {
      const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
        request,
        env,
        rawDb,
        () => {
          const stmts = [
            rawDb
              .prepare(
                "SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE (revision_id, media_id) > (?1, ?2) AND revision_id <= COALESCE((SELECT CASE WHEN catalog_revision_id > 0 THEN catalog_revision_id ELSE 9223372036854775807 END FROM system_meta WHERE id = 1), 9223372036854775807) ORDER BY revision_id ASC, media_id ASC LIMIT ?3"
              )
              .bind(boundRev, boundId, effectiveLimit),
          ];
          if (speculatePage1Count) {
            stmts.push(rawDb.prepare("SELECT COUNT(1) AS c FROM media_catalog WHERE is_deleted = 0"));
          }
          return stmts;
        }
      );
      caller = resolved.caller;
      if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
        batchedCatalogRes = resolved.batchResults[0] || null;
        if (speculatePage1Count && resolved.batchResults.length >= 2) {
          batchedCatalogCountRow = Array.isArray(resolved.batchResults[1]?.results)
            ? resolved.batchResults[1].results[0] || null
            : null;
        }
      }
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }

    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }

    const headMeta = await tpV1GetCatalogHeadMeta(rawDb, caller);
    const dbEpochId = headMeta.db_epoch_id || caller.db_epoch_id || "ep_default";
    const catalogHeadRev = Number(headMeta.catalog_head_rev || 0);
    const currentKeyVersion = Number(headMeta.current_key_version || caller.current_key_version || 1);
    const minWriteKeyVersion = Number(headMeta.min_write_key_version || caller.min_write_key_version || 1);

    const headEtag = `W/"tp1-${dbEpochId}-${catalogHeadRev}-head"`;
    const cacheKey = tpV1BuildEdgeCacheKey(
      url,
      `/snap/${encodeURIComponent(dbEpochId)}/${catalogHeadRev}/${sinceRevision}/${rawCursorRev}/${encodeURIComponent(rawCursorId || "_")}/${effectiveLimit}`
    );
    const canonicalEtag = `W/"tp1-${dbEpochId}-${catalogHeadRev}-${sinceRevision}-${rawCursorRev}-${rawCursorId || "_"}-${effectiveLimit}"`;

    const normIfNoneMatch = ifNoneMatch.replace(/^W\//, "");
    const epochMismatchFromParam = Boolean(clientEpochParam && clientEpochParam !== dbEpochId);
    const epochMismatchFromEtag = Boolean(
      ifNoneMatch && !ifNoneMatch.includes(`tp1-${dbEpochId}-`)
    );
    const epochMatchesClient = !epochMismatchFromParam && !epochMismatchFromEtag;

    const matchesHeadOrPageEtag =
      epochMatchesClient &&
      Boolean(ifNoneMatch) &&
      (ifNoneMatch === headEtag ||
        normIfNoneMatch === headEtag.replace(/^W\//, "") ||
        ifNoneMatch === canonicalEtag ||
        normIfNoneMatch === canonicalEtag.replace(/^W\//, ""));

    const clientAlreadyOnHead =
      epochMatchesClient &&
      catalogHeadRev > 0 &&
      ((sinceRevision >= catalogHeadRev && !rawCursorId) ||
        (rawCursorRev > catalogHeadRev));

    if (matchesHeadOrPageEtag || clientAlreadyOnHead) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": headEtag,
          "X-DB-Epoch-Id": dbEpochId,
        }),
      });
    }

    // 1. Check 60s Isolate-RAM Cache
    const ramHit = tpV1GetCatalogSnapRam(cacheKey);
    if (ramHit) {
      return new Response(ramHit.jsonString, {
        status: 200,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": ramHit.etag || canonicalEtag,
          "X-DB-Epoch-Id": dbEpochId,
        }),
      });
    }

    // 2. Check Cloudflare Edge Cache (caches.default)
    if (edgeCache && !batchedCatalogRes) {
      try {
        const edgeHit =
          preMatchedEdgeHit && cacheKey === warmCacheKey
            ? preMatchedEdgeHit
            : await edgeCache.match(cacheKey);
        if (edgeHit) {
          const cachedText = await edgeHit.text();
          const edgeEtag = edgeHit.headers.get("ETag") || canonicalEtag;
          tpV1PutCatalogSnapRam(cacheKey, cachedText, edgeEtag);
          return new Response(cachedText, {
            status: 200,
            headers: tpV1BuildHeaders(request, url, env, {
              "Cache-Control": "private, no-store",
              "ETag": edgeEtag,
              "X-DB-Epoch-Id": dbEpochId,
            }),
          });
        }
      } catch {}
    }

    // 3. Covering-Index Query on idx_media_catalog_revision (revision_id, media_id, ...)
    const hasCachedTotalForHead = Boolean(
      typeof tpV1CatalogHeadCache === "object" &&
        tpV1CatalogHeadCache &&
        tpV1CatalogHeadCache.catalog_total > 0 &&
        tpV1CatalogHeadCache.catalog_total_rev === catalogHeadRev &&
        tpV1CatalogHeadCache.catalog_total_epoch === dbEpochId
    );
    const shouldBatchCountOnPage1 =
      isFirstCatalogPage && !hasCachedTotalForHead && typeof rawDb.batch === "function";

    let res = batchedCatalogRes;
    let batchedCountRow = batchedCatalogCountRow;
    if (!res) {
      const pageStmt =
        catalogHeadRev > 0
          ? rawDb
              .prepare(
                "SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE (revision_id, media_id) > (?1, ?2) AND revision_id <= ?4 ORDER BY revision_id ASC, media_id ASC LIMIT ?3"
              )
              .bind(boundRev, boundId, effectiveLimit, catalogHeadRev)
          : rawDb
              .prepare(
                "SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE (revision_id, media_id) > (?1, ?2) ORDER BY revision_id ASC, media_id ASC LIMIT ?3"
              )
              .bind(boundRev, boundId, effectiveLimit);

      if (shouldBatchCountOnPage1) {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const batchOut = await rawDb.batch([
          pageStmt,
          rawDb.prepare("SELECT COUNT(1) AS c FROM media_catalog WHERE is_deleted = 0"),
        ]);
        res = batchOut?.[0] || { results: [] };
        batchedCountRow = Array.isArray(batchOut?.[1]?.results)
          ? batchOut[1].results[0] || null
          : null;
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        res = await pageStmt.all();
      }
    }

    const rows = (res?.results || []).map((r) => ({
      media_id: String(r.media_id),
      tmdb_id: Number(r.tmdb_id),
      media_type: String(r.media_type),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      is_deleted: Number(r.is_deleted || 0),
      deleted_at: Number(r.deleted_at || 0),
      encrypted_meta_b64u: String(r.encrypted_meta_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));

    const hasMore = rows.length === effectiveLimit;
    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
    const effectiveHeadRev =
      lastRow && lastRow.revision_id > catalogHeadRev ? lastRow.revision_id : catalogHeadRev;
    if (effectiveHeadRev !== catalogHeadRev) {
      tpV1InvalidateCatalogHeadCache();
    }
    const nextCursor = lastRow
      ? {
          cursor_rev: Number(lastRow.revision_id),
          cursor_id: String(lastRow.media_id),
          cursor_revision_id: Number(lastRow.revision_id),
          cursor_media_id: String(lastRow.media_id),
        }
      : {
          cursor_rev: effectiveHeadRev,
          cursor_id: rawCursorId,
          cursor_revision_id: effectiveHeadRev,
          cursor_media_id: rawCursorId,
        };

    const responseEtag = hasMore ? canonicalEtag : headEtag;
    let catalogTotalCount = 0;
    if (batchedCountRow && batchedCountRow.c !== undefined) {
      catalogTotalCount = Math.max(0, Number(batchedCountRow.c || 0));
      if (typeof tpV1CatalogHeadCache === "object" && tpV1CatalogHeadCache) {
        tpV1CatalogHeadCache.catalog_total = catalogTotalCount;
        tpV1CatalogHeadCache.catalog_total_rev = effectiveHeadRev;
        tpV1CatalogHeadCache.catalog_total_epoch = dbEpochId;
      }
    } else if (isFirstCatalogPage && typeof tpV1GetCatalogTotalCountCached === "function") {
      catalogTotalCount = await tpV1GetCatalogTotalCountCached(rawDb, {
        db_epoch_id: dbEpochId,
        catalog_head_rev: effectiveHeadRev,
      });
    } else {
      catalogTotalCount = Math.max(
        0,
        typeof tpV1CatalogHeadCache === "object" &&
          tpV1CatalogHeadCache &&
          tpV1CatalogHeadCache.catalog_total_rev === effectiveHeadRev &&
          tpV1CatalogHeadCache.catalog_total_epoch === dbEpochId
          ? Number(tpV1CatalogHeadCache.catalog_total || 0)
          : 0
      );
    }
    const snapshotPayload = {
      ok: true,
      db_epoch_id: dbEpochId,
      catalog_head_rev: effectiveHeadRev,
      ...(catalogTotalCount > 0 ? { total_count: catalogTotalCount } : {}),
      head_etag: headEtag,
      current_key_version: currentKeyVersion,
      min_write_key_version: minWriteKeyVersion,
      limit: effectiveLimit,
      has_more: hasMore,
      next_cursor: nextCursor,
      items: rows,
    };
    const jsonString = JSON.stringify(snapshotPayload);

    // Leere Delta-Antworten bei boundRev < catalogHeadRev oder unbestätigtem Head
    // niemals 24h in Cloudflare caches.default / RAM einfrieren (verhindert Edge-Cache-Poisoning)!
    const safeToCacheSnapshot =
      catalogHeadRev > 0 &&
      effectiveHeadRev === catalogHeadRev &&
      !(rows.length === 0 && boundRev < catalogHeadRev);

    if (safeToCacheSnapshot) {
      tpV1PutCatalogSnapRam(cacheKey, jsonString, responseEtag);
      if (edgeCache) {
        const putPromise = edgeCache
          .put(
            cacheKey,
            new Response(jsonString, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=86400",
                "ETag": responseEtag,
              },
            })
          )
          .catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(putPromise);
        }
      }
    }

    return new Response(jsonString, {
      status: 200,
      headers: tpV1BuildHeaders(request, url, env, {
        "Cache-Control": "private, no-store",
        "ETag": responseEtag,
        "X-DB-Epoch-Id": dbEpochId,
      }),
    });
  }

  // 11. Lazy Sources (GET /api/media/:media_id/sources?season=0&episode=0)
  if (method === "GET" && isLazySourcesRoute) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    // Pure in-memory parameter parsing (400 errors are still emitted only after auth succeeds)
    const match = pathname.match(/^\/api(?:\/v1)?\/media\/([^/]+)\/sources$/);
    let mediaId = "";
    let mediaIdDecodeError = false;
    try {
      mediaId = decodeURIComponent(String(match?.[1] || "")).trim();
    } catch {
      mediaIdDecodeError = true;
    }
    const mediaIdValid = Boolean(!mediaIdDecodeError && mediaId && tpV1IsValidSafeId(mediaId));
    const hasSeason = url.searchParams.has("season");
    const parsedSeason = hasSeason ? tpV1ParseNonNegInt(url.searchParams.get("season"), -1) : -1;
    const parsedEpisode = url.searchParams.has("episode")
      ? tpV1ParseNonNegInt(url.searchParams.get("episode"), 0)
      : 0;
    const seasonEpisodeValid = parsedSeason !== null && parsedEpisode !== null;
    const seasonParam = seasonEpisodeValid ? parsedSeason : -1;
    const episodeParam = seasonEpisodeValid ? parsedEpisode : 0;

    const altMediaId = mediaIdValid
      ? mediaId.startsWith("tv_")
        ? `s_${mediaId.slice(3)}`
        : mediaId.startsWith("s_")
          ? `tv_${mediaId.slice(2)}`
          : mediaId
      : "";

    const buildSourcesStmt = () => {
      const hasAltMediaId = Boolean(altMediaId && altMediaId !== mediaId);
      return hasAltMediaId
        ? rawDb
            .prepare(
              "SELECT media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, encrypted_sources_b64u, updated_at FROM media_sources WHERE media_id IN (?1, ?4) AND (?2 < 0 OR (season = ?2 AND (episode = ?3 OR episode = 0))) AND is_deleted = 0 ORDER BY season ASC, episode ASC"
            )
            .bind(mediaId, seasonParam, episodeParam, altMediaId)
        : seasonParam >= 0 && episodeParam === 0
          ? rawDb
              .prepare(
                "SELECT media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, encrypted_sources_b64u, updated_at FROM media_sources WHERE media_id = ?1 AND season = ?2 AND episode = 0 AND is_deleted = 0"
              )
              .bind(mediaId, seasonParam)
          : seasonParam >= 0
            ? rawDb
                .prepare(
                  "SELECT media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, encrypted_sources_b64u, updated_at FROM media_sources WHERE media_id = ?1 AND season = ?2 AND episode IN (?3, 0) AND is_deleted = 0 ORDER BY season ASC, episode ASC"
                )
                .bind(mediaId, seasonParam, episodeParam)
            : rawDb
                .prepare(
                  "SELECT media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, encrypted_sources_b64u, updated_at FROM media_sources WHERE media_id = ?1 AND is_deleted = 0 ORDER BY season ASC, episode ASC"
                )
                .bind(mediaId);
    };

    const sourcesIfNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const warmSourcesHead =
      typeof tpV1CatalogHeadCache === "object" &&
      tpV1CatalogHeadCache &&
      tpV1CatalogHeadCache.db_epoch_id
        ? tpV1CatalogHeadCache
        : null;
    const warmSourcesEpoch = warmSourcesHead ? String(warmSourcesHead.db_epoch_id || "") : "";
    const warmSourcesRev = warmSourcesHead ? Number(warmSourcesHead.catalog_head_rev || 0) : 0;
    const warmSourcesCacheKey =
      mediaIdValid && seasonEpisodeValid && warmSourcesEpoch && warmSourcesRev > 0
        ? tpV1BuildEdgeCacheKey(
            url,
            `/sources/v1/${encodeURIComponent(warmSourcesEpoch)}/${warmSourcesRev}/${encodeURIComponent(mediaId)}/${seasonParam}/${episodeParam}`
          )
        : "";
    const hasWarmSourcesRamHit = Boolean(
      warmSourcesCacheKey &&
        typeof tpV1GetCatalogSnapRam === "function" &&
        tpV1GetCatalogSnapRam(warmSourcesCacheKey)
    );
    const cachedStorageEmptyPre =
      typeof tpV1GetCachedStorageChannelsEmpty === "function"
        ? tpV1GetCachedStorageChannelsEmpty(rawDb)
        : null;
    const speculateStorageCheck = cachedStorageEmptyPre === null;

    const sourcesEdgeCachePre =
      typeof caches !== "undefined" && caches?.default ? caches.default : null;
    const isSourcesEdgeCapable = Boolean(
      sourcesEdgeCachePre && url && url.hostname && !/\.workers\.dev$/i.test(url.hostname)
    );
    let preMatchedSourcesEdgeHit = null;
    if (
      isSourcesEdgeCapable &&
      warmSourcesCacheKey &&
      !sourcesIfNoneMatch &&
      !hasWarmSourcesRamHit
    ) {
      try {
        preMatchedSourcesEdgeHit = await sourcesEdgeCachePre.match(warmSourcesCacheKey);
      } catch {}
    }

    let caller = null;
    let batchedSourcesRes = null;
    let batchedStorageCheckRow = null;
    let hasBatchedStorageCheck = false;
    if (
      mediaIdValid &&
      seasonEpisodeValid &&
      !sourcesIfNoneMatch &&
      !hasWarmSourcesRamHit &&
      !preMatchedSourcesEdgeHit &&
      (!isSourcesEdgeCapable || Boolean(warmSourcesCacheKey)) &&
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function"
    ) {
      const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
        request,
        env,
        rawDb,
        () => {
          const stmts = [buildSourcesStmt()];
          if (speculateStorageCheck) {
            stmts.push(
              rawDb.prepare(
                "SELECT EXISTS(SELECT 1 FROM storage_channels WHERE role = 'storage' AND is_active = 1) AS has_storage"
              )
            );
          }
          return stmts;
        }
      );
      caller = resolved.caller;
      if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
        batchedSourcesRes = resolved.batchResults[0] || null;
        if (speculateStorageCheck && resolved.batchResults.length >= 2) {
          hasBatchedStorageCheck = true;
          batchedStorageCheckRow = Array.isArray(resolved.batchResults[1]?.results)
            ? resolved.batchResults[1].results[0] || null
            : null;
        }
      }
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }

    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }

    if (mediaIdDecodeError) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID" },
        400
      );
    }
    if (!mediaId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MEDIA_ID_REQUIRED" },
        400
      );
    }
    if (!tpV1IsValidSafeId(mediaId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID" },
        400
      );
    }

    // Anti-Scraping-Budget using media_id as series group key (binge-watching safe)
    const budget = tpV1EvaluateSeriesScrapingBudget(caller.user_hash, mediaId);
    if (!budget.ok) {
      const retrySec = Math.max(1, Math.ceil(budget.retryAfterMs / 1000));
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "RATE_LIMITED",
          retry_after_ms: budget.retryAfterMs,
          retry_after_sec: retrySec,
        },
        429,
        { "Retry-After": String(retrySec) }
      );
    }

    if (!seasonEpisodeValid) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SEASON_OR_EPISODE" },
        400
      );
    }

    if (caller.shadow_quarantine) {
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        media_id: mediaId,
        season: seasonParam < 0 ? 0 : seasonParam,
        episode: episodeParam,
        items: [],
        sources: [],
      });
    }

    const sourcesEdgeCache =
      typeof caches !== "undefined" && caches?.default ? caches.default : null;
    const sourcesEpoch = String(caller.db_epoch_id || "ep_default");
    const sourcesCatalogRev = Number(caller.catalog_revision_id || 0);
    const sourcesEtag =
      sourcesCatalogRev > 0
        ? `W/"tp1-msrc-${sourcesEpoch}-${sourcesCatalogRev}-${mediaId}-${seasonParam}-${episodeParam}"`
        : "";
    const sourcesNormInm = sourcesIfNoneMatch.replace(/^W\//, "");
    if (
      sourcesEtag &&
      sourcesIfNoneMatch &&
      (sourcesIfNoneMatch === sourcesEtag || sourcesNormInm === sourcesEtag.replace(/^W\//, ""))
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": sourcesEtag,
          "X-DB-Epoch-Id": sourcesEpoch,
        }),
      });
    }
    const sourcesCacheKey =
      sourcesCatalogRev > 0
        ? tpV1BuildEdgeCacheKey(
            url,
            `/sources/v1/${encodeURIComponent(sourcesEpoch)}/${sourcesCatalogRev}/${encodeURIComponent(mediaId)}/${seasonParam}/${episodeParam}`
          )
        : "";

    const resolveCachedStorageEmpty = async () => {
      if (hasBatchedStorageCheck) {
        const emptyFromBatch = Boolean(
          batchedStorageCheckRow && Number(batchedStorageCheckRow.has_storage || 0) === 0
        );
        if (typeof tpV1SetCachedStorageChannelsEmpty === "function") {
          tpV1SetCachedStorageChannelsEmpty(rawDb, emptyFromBatch);
        }
        return emptyFromBatch;
      }
      let cachedEmpty =
        typeof tpV1GetCachedStorageChannelsEmpty === "function"
          ? tpV1GetCachedStorageChannelsEmpty(rawDb)
          : null;
      if (cachedEmpty === null) {
        try {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const chRow = await rawDb
            .prepare("SELECT EXISTS(SELECT 1 FROM storage_channels WHERE role = 'storage' AND is_active = 1) AS has_storage")
            .first();
          cachedEmpty = Boolean(chRow && Number(chRow.has_storage || 0) === 0);
          if (typeof tpV1SetCachedStorageChannelsEmpty === "function") {
            tpV1SetCachedStorageChannelsEmpty(rawDb, cachedEmpty);
          }
        } catch {
          cachedEmpty = false;
        }
      }
      return cachedEmpty === true;
    };

    // 1. Isolate-RAM Cache hit (0 D1 subrequests, 0 Cache API subrequests)
    if (sourcesCacheKey && typeof tpV1GetCatalogSnapRam === "function") {
      const ramHit = tpV1GetCatalogSnapRam(sourcesCacheKey);
      if (ramHit && ramHit.jsonString) {
        try {
          const cachedPayload = JSON.parse(ramHit.jsonString);
          if (cachedPayload && cachedPayload.ok === true && Array.isArray(cachedPayload.items)) {
            const cachedEmpty = await resolveCachedStorageEmpty();
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ...cachedPayload,
                current_key_version: caller.current_key_version,
                storage_channels_empty: cachedEmpty,
                server_time_ms: Date.now(),
              },
              200,
              sourcesEtag ? { ETag: sourcesEtag, "X-DB-Epoch-Id": sourcesEpoch } : {}
            );
          }
        } catch {}
      }
    }

    // 2. Cloudflare Edge Cache (caches.default)
    if (sourcesEdgeCache && sourcesCacheKey && !batchedSourcesRes) {
      try {
        const edgeHit =
          preMatchedSourcesEdgeHit && sourcesCacheKey === warmSourcesCacheKey
            ? preMatchedSourcesEdgeHit
            : await sourcesEdgeCache.match(sourcesCacheKey);
        if (edgeHit) {
          const rawText = await edgeHit.text().catch(() => "");
          const cachedPayload = rawText ? JSON.parse(rawText) : null;
          if (cachedPayload && cachedPayload.ok === true && Array.isArray(cachedPayload.items)) {
            if (typeof tpV1PutCatalogSnapRam === "function") {
              tpV1PutCatalogSnapRam(sourcesCacheKey, rawText, sourcesEtag);
            }
            const cachedEmpty = await resolveCachedStorageEmpty();
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ...cachedPayload,
                current_key_version: caller.current_key_version,
                storage_channels_empty: cachedEmpty,
                server_time_ms: Date.now(),
              },
              200,
              sourcesEtag ? { ETag: sourcesEtag, "X-DB-Epoch-Id": sourcesEpoch } : {}
            );
          }
        }
      } catch {}
    }

    const cachedStorageEmpty =
      typeof tpV1GetCachedStorageChannelsEmpty === "function"
        ? tpV1GetCachedStorageChannelsEmpty(rawDb)
        : null;
    let res = batchedSourcesRes;
    let storageChannelsEmpty = cachedStorageEmpty === true;

    if (res) {
      if (hasBatchedStorageCheck) {
        storageChannelsEmpty = Boolean(
          batchedStorageCheckRow && Number(batchedStorageCheckRow.has_storage || 0) === 0
        );
        if (typeof tpV1SetCachedStorageChannelsEmpty === "function") {
          tpV1SetCachedStorageChannelsEmpty(rawDb, storageChannelsEmpty);
        }
      } else if (cachedStorageEmpty === null) {
        storageChannelsEmpty = await resolveCachedStorageEmpty();
      }
    } else {
      const sourcesStmt = buildSourcesStmt();
      if (cachedStorageEmpty === null) {
        try {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const storageStmt = rawDb.prepare(
            "SELECT EXISTS(SELECT 1 FROM storage_channels WHERE role = 'storage' AND is_active = 1) AS has_storage"
          );
          const batchRes = await rawDb.batch([sourcesStmt, storageStmt]);
          res = batchRes?.[0] || { results: [] };
          const chRow = Array.isArray(batchRes?.[1]?.results) ? batchRes[1].results[0] || null : null;
          storageChannelsEmpty = Boolean(chRow && Number(chRow.has_storage || 0) === 0);
          if (typeof tpV1SetCachedStorageChannelsEmpty === "function") {
            tpV1SetCachedStorageChannelsEmpty(rawDb, storageChannelsEmpty);
          }
        } catch (_batchErr) {
          // Legacy D1 schemas without storage_channels table fall back cleanly to single sources query
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          res = await sourcesStmt.all();
          storageChannelsEmpty = false;
        }
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        res = await sourcesStmt.all();
      }
    }

    const rows = (res?.results || []).map((r) => ({
      media_id: String(r.media_id),
      tmdb_id: Number(r.tmdb_id),
      season: Number(r.season || 0),
      episode: Number(r.episode || 0),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      encrypted_sources_b64u: String(r.encrypted_sources_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));

    rows.sort((a, b) => {
      if (a.season !== b.season) return a.season - b.season;
      if (a.episode !== b.episode) return a.episode - b.episode;
      const aExact = a.media_id === mediaId ? 1 : 0;
      const bExact = b.media_id === mediaId ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if (a.revision_id !== b.revision_id) return b.revision_id - a.revision_id;
      return b.updated_at - a.updated_at;
    });

    const singleRow = rows.length === 1 ? rows[0] : null;
    const baseSourcesPayload = {
      ok: true,
      media_id: singleRow ? singleRow.media_id : mediaId,
      requested_media_id: mediaId,
      season: seasonParam < 0 ? 0 : seasonParam,
      episode: episodeParam,
      items: rows,
      sources: rows,
      ...(singleRow
        ? {
            revision_id: singleRow.revision_id,
            key_version: singleRow.key_version,
            encrypted_sources_b64u: singleRow.encrypted_sources_b64u,
          }
        : {}),
    };

    if (sourcesCacheKey && rows.length > 0) {
      const baseJson = JSON.stringify(baseSourcesPayload);
      if (typeof tpV1PutCatalogSnapRam === "function") {
        tpV1PutCatalogSnapRam(sourcesCacheKey, baseJson, sourcesEtag);
      }
      if (sourcesEdgeCache) {
        const putPromise = sourcesEdgeCache
          .put(
            sourcesCacheKey,
            new Response(baseJson, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "public, max-age=3600",
                ...(sourcesEtag ? { ETag: sourcesEtag } : {}),
              },
            })
          )
          .catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(putPromise);
        }
      }
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ...baseSourcesPayload,
        current_key_version: caller.current_key_version,
        storage_channels_empty: storageChannelsEmpty,
        server_time_ms: Date.now(),
      },
      200,
      sourcesEtag && rows.length > 0 ? { ETag: sourcesEtag, "X-DB-Epoch-Id": sourcesEpoch } : {}
    );
  }

  // 12. TMA Vault Config (GET /api/tma/vault/config & /api/v1/tma/vault/config)
  if (
    method === "GET" &&
    (pathname === "/api/tma/vault/config" || pathname === "/api/v1/tma/vault/config")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let meta =
      typeof tpV1GetCachedVaultMeta === "function" ? tpV1GetCachedVaultMeta(rawDb) : null;
    const vaultMetaSql =
      "SELECT current_key_version, min_write_key_version, min_supported_app_version, client_api_version, ingest_pub_key, beacon_chat_id FROM system_meta WHERE id = 1";
    let caller = null;
    let batchedMetaRow = null;
    if (!meta && typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
      const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
        request,
        env,
        rawDb,
        () => [rawDb.prepare(vaultMetaSql)]
      );
      caller = resolved.caller;
      if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
        batchedMetaRow = Array.isArray(resolved.batchResults[0]?.results)
          ? resolved.batchResults[0].results[0] || null
          : null;
      }
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_ACCESS_FORBIDDEN" },
        403
      );
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }

    if (!meta) {
      if (batchedMetaRow) {
        meta = batchedMetaRow;
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        meta = await rawDb.prepare(vaultMetaSql).first();
      }
      if (meta && typeof tpV1SetCachedVaultMeta === "function") {
        tpV1SetCachedVaultMeta(rawDb, meta);
      }
    }

    const activeBotUsername = await tpV1ResolveActiveBotUsername(env);
    const rawApiIdStr = String(
      env?.TG_API_ID || env?.TDLIB_API_ID || env?.TELEGRAM_API_ID || ""
    ).trim();
    const rawApiHash = String(
      env?.TG_API_HASH || env?.TDLIB_API_HASH || env?.TELEGRAM_API_HASH || ""
    ).trim();
    const parsedApiId = /^\d{4,12}$/.test(rawApiIdStr) ? Number(rawApiIdStr) : 0;
    const tgApiConfigured =
      Number.isSafeInteger(parsedApiId) &&
      parsedApiId > 0 &&
      /^[a-fA-F0-9]{32}$/.test(rawApiHash);

    const tmdbConfigured = Boolean(
      typeof hasTmdbCredentials === "function"
        ? hasTmdbCredentials(env)
        : String(env?.TMDB_BEARER_TOKEN || env?.TMDB_API_KEY || env?.TMDB_KEY || "").trim()
    );

    const r2SnapshotPublicUrl =
      typeof tpV1ResolveR2SnapshotPublicUrl === "function"
        ? tpV1ResolveR2SnapshotPublicUrl(env)
        : null;

    const vaultConfigPayload = {
      ok: true,
      db_epoch_id: String(caller.db_epoch_id || ""),
      tg_api_configured: tgApiConfigured,
      tmdb_configured: tmdbConfigured,
      api_id: tgApiConfigured ? parsedApiId : null,
      api_hash: tgApiConfigured ? rawApiHash : null,
      active_bot_username: activeBotUsername,
      admin_ed25519_pubkey: tpV1NormalizeAdminPubKeyB64u(
        env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
      ),
      beacon_chat_id: String(env?.BEACON_CHAT_ID || meta?.beacon_chat_id || ""),
      r2_snapshot_public_url: r2SnapshotPublicUrl,
      client_api_version: Number(meta?.client_api_version || 1),
      min_supported_app_version: String(meta?.min_supported_app_version || "1.0.0"),
      current_key_version: Number(meta?.current_key_version || caller.current_key_version || 1),
    };
    let apiHashDigest = "";
    if (vaultConfigPayload.api_hash) {
      const apiHashMemo = globalThis.__tpV1VaultApiHashDigestCache;
      if (apiHashMemo && apiHashMemo.raw === vaultConfigPayload.api_hash) {
        apiHashDigest = apiHashMemo.digest;
      } else {
        apiHashDigest = await tpV1Sha256Hex(`tp-vcfg-api-hash:${vaultConfigPayload.api_hash}`);
        globalThis.__tpV1VaultApiHashDigestCache = {
          raw: vaultConfigPayload.api_hash,
          digest: apiHashDigest,
        };
      }
    }
    const vaultCfgEtag = `"tp-vcfg-${(
      await tpV1Sha256Hex(
        [
          vaultConfigPayload.db_epoch_id,
          vaultConfigPayload.tg_api_configured ? "1" : "0",
          vaultConfigPayload.tmdb_configured ? "1" : "0",
          String(vaultConfigPayload.api_id || ""),
          apiHashDigest,
          vaultConfigPayload.active_bot_username,
          vaultConfigPayload.admin_ed25519_pubkey,
          vaultConfigPayload.beacon_chat_id,
          String(vaultConfigPayload.r2_snapshot_public_url || ""),
          String(vaultConfigPayload.client_api_version),
          vaultConfigPayload.min_supported_app_version,
          String(vaultConfigPayload.current_key_version),
        ].join("|")
      )
    ).slice(0, 20)}"`;
    const ifNoneMatchCfg = String(request.headers.get("If-None-Match") || "").trim();
    if (
      ifNoneMatchCfg &&
      ifNoneMatchCfg
        .split(",")
        .map((t) => t.trim().replace(/^W\//i, ""))
        .includes(vaultCfgEtag)
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          ETag: vaultCfgEtag,
          "Cache-Control": "private, max-age=30, must-revalidate",
        }),
      });
    }
    return tpV1JsonResponse(request, url, env, vaultConfigPayload, 200, {
      ETag: vaultCfgEtag,
      "Cache-Control": "private, max-age=30, must-revalidate",
    });
  }

  // 12b. V1.5 (4.4): Self-Service Curator Envelope Fetch (admin & trusted devices only)
  if (
    method === "GET" &&
    (pathname === "/api/curators/self/envelope" || pathname === "/api/v1/curators/self/envelope")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const buildCuratorEnvStmt = (uh, did) =>
      rawDb
        .prepare(
          "SELECT wrapped_ingest_priv_b64u, updated_at FROM curator_key_envelopes WHERE user_hash = ?1 AND device_id = ?2 LIMIT 1"
        )
        .bind(uh, did);
    let caller = null;
    let batchedEnvRow = null;
    let hasBatchedEnvRes = false;
    if (typeof tpV1ResolveAuthenticatedCallerWithBatch === "function") {
      try {
        const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
          request,
          env,
          rawDb,
          ({ user_hash, device_id }) =>
            device_id ? [buildCuratorEnvStmt(user_hash, device_id)] : []
        );
        caller = resolved.caller;
        if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
          hasBatchedEnvRes = true;
          batchedEnvRow = Array.isArray(resolved.batchResults[0]?.results)
            ? resolved.batchResults[0].results[0] || null
            : null;
        }
      } catch (err) {
        if (tpV1IsD1DailyWriteLimitError(err)) {
          return tpV1D1DailyWriteLimitResponse(request, url, env);
        }
        return tpV1D1UnavailableResponse(request, url, env);
      }
    } else {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status !== "active") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
    }
    if (caller.role !== "admin" && caller.role !== "trusted") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CURATOR_ROLE_REQUIRED" }, 403);
    }
    if (!caller.device_id) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_REQUIRED" }, 400);
    }
    let envRow = batchedEnvRow;
    if (!hasBatchedEnvRes) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      try {
        envRow = await buildCuratorEnvStmt(caller.user_hash, caller.device_id).first();
      } catch (err) {
        if (tpV1IsD1DailyWriteLimitError(err)) {
          return tpV1D1DailyWriteLimitResponse(request, url, env);
        }
        return tpV1D1UnavailableResponse(request, url, env);
      }
    }
    if (!envRow?.wrapped_ingest_priv_b64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "CURATOR_ENVELOPE_NOT_FOUND" }, 404);
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: caller.device_id,
      wrapped_ingest_priv_b64u: String(envRow.wrapped_ingest_priv_b64u),
      updated_at: Number(envRow.updated_at || 0),
    });
  }

  // 12c. V1.5 (4.4): Community Mirror & Airlock Match Proposal Submission (device Ed25519-signed)
  if (
    method === "POST" &&
    (pathname === "/api/community/proposals" || pathname === "/api/v1/community/proposals")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const propIpRl = tpV1CheckIpRateLimit(request, "community_proposals", 20, 60000);
    if (!propIpRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: propIpRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(propIpRl.retryAfterSec) }
      );
    }
    const parsed = await tpV1ReadJsonBodyLimited(request, 65536);
    if (!parsed.ok) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.body;
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    if (!caller.device_id) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_ID_REQUIRED" }, 400);
    }
    const propUserRl = tpV1CheckScopedRateLimit(`proposals:${caller.user_hash}`, 10, 60 * 60 * 1000);
    if (!propUserRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: propUserRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(propUserRl.retryAfterSec) }
      );
    }
    const kind = String(body?.kind || "").trim();
    const mediaId = String(body?.media_id || "").trim();
    const season = Math.max(0, Math.floor(Number(body?.season || 0) || 0));
    const episode = Math.max(0, Math.floor(Number(body?.episode || 0) || 0));
    const encProp = String(body?.encrypted_proposal_b64u || "").trim();
    const devSig = String(body?.device_sig_b64u || "").trim();
    if (kind !== "airlock_match" && kind !== "crypted_mirror") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_KIND" }, 400);
    }
    const encValid =
      typeof tpV14IsValidGcmEnvelopeB64u === "function"
        ? tpV14IsValidGcmEnvelopeB64u(encProp, 1024, false)
        : tpV1IsValidGcmEnvelopeB64u(encProp);
    if (!tpV1IsValidSafeId(mediaId) || !encValid) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_PROPOSAL_PAYLOAD" }, 400);
    }
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    let devRow;
    try {
      devRow = await rawDb
        .prepare(
          "SELECT device_pubkey_b64u FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1"
        )
        .bind(caller.user_hash, caller.device_id)
        .first();
    } catch (err) {
      if (tpV1IsD1DailyWriteLimitError(err)) {
        return tpV1D1DailyWriteLimitResponse(request, url, env);
      }
      return tpV1D1UnavailableResponse(request, url, env);
    }
    if (!devRow?.device_pubkey_b64u) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_NOT_FOUND" }, 401);
    }
    const encHashHex = await tpV1Sha256Hex(encProp);
    const sigMsg = `TP_PROPOSAL:${kind}:${mediaId}:${season}:${episode}:${encHashHex}`;
    const sigOk =
      typeof tpV14VerifyEd25519StrictB64u === "function"
        ? await tpV14VerifyEd25519StrictB64u(String(devRow.device_pubkey_b64u), sigMsg, devSig)
        : false;
    if (!sigOk) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_SIGNATURE" }, 401);
    }
    const proposalId = `prop_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(10)))}`;
    const now = Date.now();
    const maxPendingProposalsPerUser = 25;
    const propInsRes = await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO mirror_proposals (proposal_id, submitter_user_hash, submitter_device_id, submitter_role, kind, media_id, season, episode, encrypted_proposal_b64u, device_sig_b64u, status, created_at, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, ?12 WHERE (SELECT COUNT(1) FROM mirror_proposals WHERE submitter_user_hash = ?2 AND status = 'pending') < ?13"
        )
        .bind(
          proposalId,
          caller.user_hash,
          caller.device_id,
          caller.role,
          kind,
          mediaId,
          season,
          episode,
          encProp,
          devSig,
          now,
          now,
          maxPendingProposalsPerUser
        ),
    ]);
    if (Number(propInsRes?.[0]?.meta?.changes ?? 0) !== 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "MAX_PENDING_PROPOSALS_REACHED",
          max_pending_proposals: maxPendingProposalsPerUser,
        },
        429
      );
    }
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      proposal_id: proposalId,
      status: "pending",
    });
  }

  // 13. Second-Account Delivery Target (POST /api/devices/self/delivery-target & guest-isolated /api/guest-pass/self/delivery-target)
  const isGuestDeliveryTargetRoute =
    pathname === "/api/guest-pass/self/delivery-target" ||
    pathname === "/api/v1/guest-pass/self/delivery-target";
  if (
    method === "POST" &&
    (pathname === "/api/devices/self/delivery-target" ||
      pathname === "/api/v1/devices/self/delivery-target" ||
      isGuestDeliveryTargetRoute)
  ) {
    const dtRl = tpV1CheckIpRateLimit(request, "delivery_target", 20, 60000);
    if (!dtRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: dtRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(dtRl.retryAfterSec) }
      );
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    const body = parsedBody.body;
    const hasBodyAuth = Boolean(
      String(
        body?.initData ||
          body?.init_data ||
          body?.session_token ||
          body?.tma_session_token ||
          ""
      ).trim()
    );
    if (!tpV1HasAnyAuthHeader(request) && !hasBodyAuth) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }
    if (!isGuestDeliveryTargetRoute && caller.is_guest) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_ACCESS_FORBIDDEN" },
        403
      );
    }
    if (isGuestDeliveryTargetRoute && !caller.is_guest) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_SESSION_REQUIRED" },
        403
      );
    }
    const deviceId = String(
      caller.device_id ||
        body?.device_id ||
        request.headers.get("X-Device-Id") ||
        request.headers.get("X-TP-Device-Id") ||
        ""
    ).trim();
    const deliveryTgIdRaw = String(
      body?.delivery_tg_id ?? body?.delivery_tg_user_id ?? body?.tg_user_id ?? ""
    ).trim();
    if (!deviceId || !deliveryTgIdRaw) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_AND_DELIVERY_TG_ID_REQUIRED" },
        400
      );
    }
    if (!tpV1IsValidTelegramUserId(deliveryTgIdRaw)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_DELIVERY_TG_ID" },
        400
      );
    }

    // Zero-Knowledge: compute HMAC-SHA256(USER_ID_PEPPER, String(delivery_tg_id)) in RAM & discard plaintext
    const deliveryTgHash = await tpV1ComputeUserHash(env, deliveryTgIdRaw);
    const now = Date.now();

    if (isGuestDeliveryTargetRoute) {
      const gpId = String(caller.guest_pass_id || "").trim();
      const boundGuestDevId = String(caller.device_id || "").trim();
      if (!gpId || !tpV1IsValidSafeId(gpId) || !boundGuestDevId) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
      }
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const gpUpd = await rawDb
        .prepare(
          "UPDATE guest_passes SET delivery_tg_hash = ?1 WHERE pass_id = ?2 AND owner_user_hash = ?3 AND is_revoked = 0 AND expires_at > ?4 AND (device_id = '' OR device_id = ?5)"
        )
        .bind(deliveryTgHash, gpId, caller.user_hash, now, boundGuestDevId)
        .run();
      if (Number(gpUpd?.meta?.changes ?? 0) === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_OR_EXPIRED_GUEST_PASS" },
          403
        );
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        guest_pass_id: gpId,
        device_id: boundGuestDevId,
        delivery_target_bound: true,
      });
    }

    const sameDeviceAndTarget =
      Boolean(caller.device_matched) &&
      String(caller.device_id || "") === deviceId &&
      tpV1TimingSafeEqualStr(String(caller.delivery_tg_hash || ""), deliveryTgHash);
    if (
      !sameDeviceAndTarget ||
      now - Number(caller.device_last_seen_at || 0) > TP_V1_LAST_SEEN_THROTTLE_MS
    ) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const updRes = await rawDb
        .prepare(
          "UPDATE user_devices SET delivery_tg_hash = ?1, last_seen_at = ?2 WHERE user_hash = ?3 AND device_id = ?4 AND revoked_at IS NULL"
        )
        .bind(deliveryTgHash, now, caller.user_hash, deviceId)
        .run();

      if (Number(updRes?.meta?.changes ?? 1) === 0) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "ACTIVE_DEVICE_NOT_FOUND" },
          404
        );
      }
    }

    return tpV1JsonResponse(request, url, env, {
      ok: true,
      user_hash: caller.user_hash,
      device_id: deviceId,
      delivery_tg_hash: deliveryTgHash,
    });
  }

  // 14. Fine-Grained Watch Progress & Watchlist (GET /api/user/state, POST /api/user/progress, POST /api/user/watchlist)
  if (
    method === "GET" &&
    (pathname === "/api/user/state" || pathname === "/api/v1/user/state")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }

    const rawProfileParam = url.searchParams.get("profile_id");
    const requestedProfileId =
      rawProfileParam === null || String(rawProfileParam).trim() === ""
        ? "default"
        : String(rawProfileParam).trim();
    if (!tpV1IsValidSafeId(requestedProfileId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_PROFILE_ID" },
        400
      );
    }
    const sinceRevision = tpV1ParseNonNegInt(url.searchParams.get("since_revision"), 0);
    if (sinceRevision === null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SINCE_REVISION" },
        400
      );
    }

    const rawLimitParam = url.searchParams.get("limit");
    const parsedLimit =
      rawLimitParam !== null && String(rawLimitParam).trim() !== "" ? Number(rawLimitParam) : 250;
    const effectiveLimit = Number.isFinite(parsedLimit)
      ? Math.min(250, Math.max(1, Math.floor(parsedLimit)))
      : 250;
    const queryLimit = effectiveLimit + 1;

    // Composite Keyset-Pagination:
    // - watch_progress: (revision_id, media_id, season, episode)
    // - watchlist:      (revision_id, media_id)
    const progCursorRevParam =
      url.searchParams.get("progress_cursor_rev") ??
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id");
    const progCursorMediaIdParam =
      url.searchParams.get("progress_cursor_media_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("cursor_id");
    const progCursorSeasonParam =
      url.searchParams.get("progress_cursor_season") ?? url.searchParams.get("cursor_season");
    const progCursorEpisodeParam =
      url.searchParams.get("progress_cursor_episode") ?? url.searchParams.get("cursor_episode");

    const hasProgCompositeCursor =
      (progCursorRevParam !== null && String(progCursorRevParam).trim() !== "") ||
      (progCursorMediaIdParam !== null && String(progCursorMediaIdParam).trim() !== "");

    let boundProgRev = 0;
    let boundProgMediaId = "";
    let boundProgSeason = -1;
    let boundProgEpisode = -1;

    if (hasProgCompositeCursor) {
      const parsedRev = tpV1ParseNonNegInt(progCursorRevParam, 0);
      const parsedMediaId = String(progCursorMediaIdParam || "").trim();
      const parsedSeason =
        progCursorSeasonParam !== null && String(progCursorSeasonParam).trim() !== ""
          ? tpV1ParseNonNegInt(progCursorSeasonParam, 0)
          : 0;
      const parsedEpisode =
        progCursorEpisodeParam !== null && String(progCursorEpisodeParam).trim() !== ""
          ? tpV1ParseNonNegInt(progCursorEpisodeParam, 0)
          : 0;
      if (
        parsedRev === null ||
        parsedSeason === null ||
        parsedEpisode === null ||
        (parsedMediaId && !tpV1IsValidSafeId(parsedMediaId))
      ) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURSOR" }, 400);
      }
      if (parsedMediaId) {
        boundProgRev = Math.max(sinceRevision, parsedRev);
        boundProgMediaId = parsedMediaId;
        boundProgSeason = parsedSeason;
        boundProgEpisode = parsedEpisode;
      } else {
        const revFloor = Math.max(sinceRevision, parsedRev);
        boundProgRev = revFloor > 0 ? revFloor + 1 : 0;
        boundProgMediaId = "";
        boundProgSeason = -1;
        boundProgEpisode = -1;
      }
    } else if (sinceRevision > 0) {
      boundProgRev = sinceRevision + 1;
    }

    const wlCursorRevParam =
      url.searchParams.get("watchlist_cursor_rev") ??
      url.searchParams.get("cursor_rev") ??
      url.searchParams.get("cursor_revision_id");
    const wlCursorMediaIdParam =
      url.searchParams.get("watchlist_cursor_media_id") ??
      url.searchParams.get("cursor_media_id") ??
      url.searchParams.get("cursor_id");

    const hasWlCompositeCursor =
      (wlCursorRevParam !== null && String(wlCursorRevParam).trim() !== "") ||
      (wlCursorMediaIdParam !== null && String(wlCursorMediaIdParam).trim() !== "");

    let boundWlRev = 0;
    let boundWlMediaId = "";

    if (hasWlCompositeCursor) {
      const parsedRev = tpV1ParseNonNegInt(wlCursorRevParam, 0);
      const parsedMediaId = String(wlCursorMediaIdParam || "").trim();
      if (parsedRev === null || (parsedMediaId && !tpV1IsValidSafeId(parsedMediaId))) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURSOR" }, 400);
      }
      if (parsedMediaId) {
        boundWlRev = Math.max(sinceRevision, parsedRev);
        boundWlMediaId = parsedMediaId;
      } else {
        const revFloor = Math.max(sinceRevision, parsedRev);
        boundWlRev = revFloor > 0 ? revFloor + 1 : 0;
        boundWlMediaId = "";
      }
    } else if (sinceRevision > 0) {
      boundWlRev = sinceRevision + 1;
    }

    const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();
    const normIfNoneMatch = ifNoneMatch.replace(/^W\//i, "");
    const looksLikeUserStateEtag =
      !hasProgCompositeCursor &&
      !hasWlCompositeCursor &&
      normIfNoneMatch.startsWith('"tp1-us-') &&
      normIfNoneMatch.endsWith('"');

    const headRevSql =
      "SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2 LIMIT 1";
    const progressSql =
      "SELECT profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND (revision_id, media_id, season, episode) > (?3, ?4, ?5, ?6) ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?7";
    const watchlistSql =
      "SELECT profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2 AND (revision_id, media_id) > (?3, ?4) ORDER BY revision_id ASC, media_id ASC LIMIT ?5";

    // 1-Round-Trip Auth + User-State Batch (cuts D1 round-trips in half for both 200 & 304!)
    const { caller, batchResults } =
      typeof tpV1ResolveAuthenticatedCallerWithBatch === "function"
        ? await tpV1ResolveAuthenticatedCallerWithBatch(request, env, rawDb, ({ user_hash }) =>
            looksLikeUserStateEtag
              ? [rawDb.prepare(headRevSql).bind(user_hash, requestedProfileId)]
              : [
                  rawDb
                    .prepare(progressSql)
                    .bind(
                      user_hash,
                      requestedProfileId,
                      boundProgRev,
                      boundProgMediaId,
                      boundProgSeason,
                      boundProgEpisode,
                      queryLimit
                    ),
                  rawDb
                    .prepare(watchlistSql)
                    .bind(user_hash, requestedProfileId, boundWlRev, boundWlMediaId, queryLimit),
                  rawDb.prepare(headRevSql).bind(user_hash, requestedProfileId),
                ]
          )
        : { caller: await tpV1ResolveAuthenticatedCaller(request, env, rawDb), batchResults: null };
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }

    const profileId = caller.is_guest ? "guest" : requestedProfileId;
    const userStateEtagPrefix = `"tp1-us-${caller.db_epoch_id || "ep_default"}-${profileId}-`;
    let clientEtagRev = -1;
    if (
      !hasProgCompositeCursor &&
      !hasWlCompositeCursor &&
      normIfNoneMatch.startsWith(userStateEtagPrefix) &&
      normIfNoneMatch.endsWith('"')
    ) {
      const parsedEtagRev = Number(normIfNoneMatch.slice(userStateEtagPrefix.length, -1));
      if (Number.isSafeInteger(parsedEtagRev) && parsedEtagRev >= 0) {
        clientEtagRev = parsedEtagRev;
      }
    }

    if (clientEtagRev >= 0 && !hasProgCompositeCursor && !hasWlCompositeCursor) {
      let quickHeadRow = null;
      if (
        !caller.is_guest &&
        looksLikeUserStateEtag &&
        Array.isArray(batchResults) &&
        batchResults.length === 1
      ) {
        quickHeadRow = Array.isArray(batchResults[0]?.results)
          ? batchResults[0].results[0] || null
          : null;
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        quickHeadRow = await rawDb.prepare(headRevSql).bind(caller.user_hash, profileId).first();
      }
      const quickHeadRev = Number(quickHeadRow?.head_revision_id || 0);
      if (quickHeadRev === clientEtagRev) {
        const fastEtag = `W/"tp1-us-${caller.db_epoch_id || "ep_default"}-${profileId}-${quickHeadRev}"`;
        return new Response(null, {
          status: 304,
          headers: tpV1BuildHeaders(request, url, env, {
            "Cache-Control": "private, no-store",
            "ETag": fastEtag,
          }),
        });
      }
    }

    const [progressRes, watchlistRes, headRevRes] =
      !caller.is_guest &&
      !looksLikeUserStateEtag &&
      Array.isArray(batchResults) &&
      batchResults.length === 3
        ? batchResults
        : await (async () => {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            const [progressRes, watchlistRes, headRevRes] = await rawDb.batch([
              rawDb
                .prepare(progressSql)
                .bind(
                  caller.user_hash,
                  profileId,
                  boundProgRev,
                  boundProgMediaId,
                  boundProgSeason,
                  boundProgEpisode,
                  queryLimit
                ),
              rawDb
                .prepare(watchlistSql)
                .bind(caller.user_hash, profileId, boundWlRev, boundWlMediaId, queryLimit),
              rawDb.prepare(headRevSql).bind(caller.user_hash, profileId),
            ]);
            return [progressRes, watchlistRes, headRevRes];
          })();

    const allProgressRows = (progressRes?.results || []).map((r) => ({
      profile_id: String(r.profile_id || "default"),
      media_id: String(r.media_id),
      season: Number(r.season || 0),
      episode: Number(r.episode || 0),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      encrypted_state_b64u: String(r.encrypted_state_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));
    const progressHasMore = allProgressRows.length > effectiveLimit;
    const progressRows = progressHasMore
      ? allProgressRows.slice(0, effectiveLimit)
      : allProgressRows;

    const allWatchlistRows = (watchlistRes?.results || []).map((r) => ({
      profile_id: String(r.profile_id || "default"),
      media_id: String(r.media_id),
      revision_id: Number(r.revision_id),
      key_version: Number(r.key_version),
      is_deleted: Number(r.is_deleted || 0),
      encrypted_item_b64u: String(r.encrypted_item_b64u || ""),
      updated_at: Number(r.updated_at || 0),
    }));
    const watchlistHasMore = allWatchlistRows.length > effectiveLimit;
    const watchlistRows = watchlistHasMore
      ? allWatchlistRows.slice(0, effectiveLimit)
      : allWatchlistRows;
    const hasMore = progressHasMore || watchlistHasMore;

    let latestRevisionId = sinceRevision;
    for (const r of progressRows) {
      if (r.revision_id > latestRevisionId) latestRevisionId = r.revision_id;
    }
    for (const r of watchlistRows) {
      if (r.revision_id > latestRevisionId) latestRevisionId = r.revision_id;
    }
    const profileHeadRevisionId = Math.max(
      latestRevisionId,
      Number(headRevRes?.results?.[0]?.head_revision_id || 0)
    );

    const lastProg = progressRows.length > 0 ? progressRows[progressRows.length - 1] : null;
    const lastWl = watchlistRows.length > 0 ? watchlistRows[watchlistRows.length - 1] : null;
    const nextCursor = {
      progress: lastProg
        ? {
            cursor_rev: lastProg.revision_id,
            cursor_media_id: lastProg.media_id,
            cursor_season: lastProg.season,
            cursor_episode: lastProg.episode,
          }
        : null,
      watchlist: lastWl
        ? {
            cursor_rev: lastWl.revision_id,
            cursor_media_id: lastWl.media_id,
          }
        : null,
    };

    const userStateEtag = `W/"tp1-us-${caller.db_epoch_id || "ep_default"}-${profileId}-${profileHeadRevisionId}"`;
    if (
      !hasMore &&
      !hasProgCompositeCursor &&
      !hasWlCompositeCursor &&
      progressRows.length === 0 &&
      watchlistRows.length === 0 &&
      ifNoneMatch &&
      (ifNoneMatch === userStateEtag || normIfNoneMatch === userStateEtag.replace(/^W\//i, ""))
    ) {
      return new Response(null, {
        status: 304,
        headers: tpV1BuildHeaders(request, url, env, {
          "Cache-Control": "private, no-store",
          "ETag": userStateEtag,
        }),
      });
    }

    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: true,
        user_hash: caller.user_hash,
        profile_id: profileId,
        db_epoch_id: caller.db_epoch_id,
        current_key_version: caller.current_key_version,
        head_revision_id: profileHeadRevisionId,
        latest_revision_id: latestRevisionId,
        limit: effectiveLimit,
        has_more: hasMore,
        progress_has_more: progressHasMore,
        watchlist_has_more: watchlistHasMore,
        next_cursor: nextCursor,
        watch_progress: progressRows,
        watchlist: watchlistRows,
      },
      200,
      {
        "Cache-Control": "private, no-store",
        "ETag": userStateEtag,
      }
    );
  }

  if (
    method === "POST" &&
    (pathname === "/api/user/progress" ||
      pathname === "/api/v1/user/progress" ||
      pathname === "/api/user/watchlist" ||
      pathname === "/api/v1/user/watchlist")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    const body = parsedBody.body;
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "SHADOW_QUARANTINE" },
        403
      );
    }
    const stateRl = tpV1CheckScopedRateLimit(`user_state:${caller.user_hash}`, 120, 60000);
    if (!stateRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: stateRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(stateRl.retryAfterSec) }
      );
    }

    const isProgress = pathname.endsWith("/progress");
    if (!isProgress && caller.is_guest) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "GUEST_WRITE_FORBIDDEN" },
        403
      );
    }
    const idemKey = String(
      request.headers.get("X-Idempotency-Key") ||
        request.headers.get("X-TP-Idempotency-Key") ||
        body?.idempotency_key ||
        ""
    ).trim();
    if (idemKey.length > TP_V1_MAX_IDEM_KEY_LEN) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_IDEMPOTENCY_KEY" },
        400
      );
    }
    const idemCacheKey = idemKey
      ? `${caller.user_hash}:${isProgress ? "progress" : "watchlist"}:${idemKey}`
      : "";
    if (idemCacheKey) {
      const cached = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
      if (cached) {
        return tpV1JsonResponse(request, url, env, cached.payload, cached.status);
      }
    }

    const profileId = caller.is_guest
      ? "guest"
      : String(body?.profile_id || "default").trim() || "default";
    const mediaId = String(body?.media_id || "").trim();
    // CONTRACT.md §4.1: watch_progress/watchlist key_version is user_key_version (independent of app_key_version / min_write_key_version)
    const keyVersion = Number(body?.key_version ?? 1);
    const baseRevisionId = Number(
      body?.base_revision_id ?? body?.client_base_revision_id ?? 0
    );

    if (
      !tpV1IsValidSafeId(mediaId) ||
      !tpV1IsValidSafeId(profileId) ||
      !Number.isInteger(baseRevisionId) ||
      baseRevisionId < 0
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_USER_STATE_FIELDS" },
        400
      );
    }

    if (!Number.isInteger(keyVersion) || keyVersion < 1) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVALID_KEY_VERSION",
        },
        400
      );
    }

    const now = Date.now();
    const clientTsRaw = Number(body?.updated_at ?? body?.client_updated_at);
    const clampedUpdatedAt = Math.min(
      Number.isFinite(clientTsRaw) && clientTsRaw > 0 ? clientTsRaw : now,
      now + 60000
    );

    // Atomare Benutzer-Revisionssequenz (pro user_hash + profile_id): verhindert doppelte revision_id
    // über watch_progress & watchlist hinweg bei parallelen Requests desselben Profils.
    const allocUserRevStmt = rawDb
      .prepare(
        "INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at) VALUES (?1, ?2, MAX(COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1, ?3) ON CONFLICT(user_hash, profile_id) DO UPDATE SET head_revision_id = MAX(user_state_revisions.head_revision_id, COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = excluded.user_hash AND profile_id = excluded.profile_id), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = excluded.user_hash AND profile_id = excluded.profile_id), 0)) + 1, updated_at = excluded.updated_at"
      )
      .bind(caller.user_hash, profileId, now);
    const readUserRevStmt = rawDb
      .prepare(
        "SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2"
      )
      .bind(caller.user_hash, profileId);

    if (isProgress) {
      const season = tpV1ParseNonNegInt(body?.season, 0);
      const episode = tpV1ParseNonNegInt(body?.episode, 0);
      if (season === null || episode === null) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_SEASON_OR_EPISODE" },
          400
        );
      }
      const rawAadRev = body?.aad_revision_id;
      let aadRevisionId = 0;
      if (rawAadRev !== undefined && rawAadRev !== null && String(rawAadRev).trim() !== "") {
        const parsedAadRev = Number(rawAadRev);
        if (!Number.isInteger(parsedAadRev) || parsedAadRev < 1) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_USER_STATE_FIELDS" },
            400
          );
        }
        aadRevisionId = parsedAadRev;
      }
      const encryptedState = String(body?.encrypted_state_b64u || "").trim();
      if (encryptedState.length > TP_V1_MAX_USER_STATE_ENVELOPE_B64U) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_MAX_USER_STATE_ENVELOPE_B64U },
          413
        );
      }
      const isValidUserStateEnvelope =
        typeof tpV14IsValidGcmEnvelopeB64u === "function"
          ? tpV14IsValidGcmEnvelopeB64u(encryptedState, 4096, false)
          : false;
      if (!isValidUserStateEnvelope) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ENCRYPTED_ENVELOPE" },
          400
        );
      }

      // Atomares OCC-Write + Revisions-Allokation in EINER D1-Transaktion (kein Lost Update mehr):
      // - baseRevisionId === 0: Insert nur wenn Zeile noch nicht existiert (oder Legacy rev=0)
      // - baseRevisionId > 0: Update nur wenn revision_id exakt stimmt UND updated_at <= clampedUpdatedAt
      // - aadRevisionId > 0: Schreibvorgang & head_revision_id-Erhöhung nur wenn nächste Profil-Revision === aadRevisionId
      let writeChanges = 0;
      let batchHeadRev = 0;
      if (aadRevisionId > 0) {
        const aadGuardedWriteStmt =
          baseRevisionId === 0
            ? rawDb
                .prepare(
                  "INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?9, ?6, ?7, ?8 WHERE (MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1) = ?9 ON CONFLICT(user_hash, profile_id, media_id, season, episode) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, encrypted_state_b64u = excluded.encrypted_state_b64u, updated_at = excluded.updated_at WHERE watch_progress.revision_id = 0 AND watch_progress.updated_at <= excluded.updated_at"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  season,
                  episode,
                  keyVersion,
                  encryptedState,
                  clampedUpdatedAt,
                  aadRevisionId
                )
            : rawDb
                .prepare(
                  "UPDATE watch_progress SET revision_id = ?10, key_version = ?6, encrypted_state_b64u = ?7, updated_at = ?8 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND season = ?4 AND episode = ?5 AND revision_id = ?9 AND updated_at <= ?8 AND (MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1) = ?10"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  season,
                  episode,
                  keyVersion,
                  encryptedState,
                  clampedUpdatedAt,
                  baseRevisionId,
                  aadRevisionId
                );
        const syncUserRevIfCommittedStmt = rawDb
          .prepare(
            "INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at) SELECT ?1, ?2, ?4, ?3 WHERE EXISTS (SELECT 1 FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?5 AND season = ?6 AND episode = ?7 AND revision_id = ?4) ON CONFLICT(user_hash, profile_id) DO UPDATE SET head_revision_id = MAX(user_state_revisions.head_revision_id, excluded.head_revision_id), updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, profileId, now, aadRevisionId, mediaId, season, episode);
        const readMaxProfileRevStmt = rawDb
          .prepare(
            "SELECT MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) AS head_revision_id"
          )
          .bind(caller.user_hash, profileId);
        const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
          aadGuardedWriteStmt,
          syncUserRevIfCommittedStmt,
          readMaxProfileRevStmt,
        ]);
        writeChanges = Number(txRes?.[0]?.meta?.changes ?? 0);
        batchHeadRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || 0);
      } else {
        const conditionalWriteStmt =
          baseRevisionId === 0
            ? rawDb
                .prepare(
                  "INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), ?6, ?7, ?8) ON CONFLICT(user_hash, profile_id, media_id, season, episode) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, encrypted_state_b64u = excluded.encrypted_state_b64u, updated_at = excluded.updated_at WHERE watch_progress.revision_id = 0 AND watch_progress.updated_at <= excluded.updated_at"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  season,
                  episode,
                  keyVersion,
                  encryptedState,
                  clampedUpdatedAt
                )
            : rawDb
                .prepare(
                  "UPDATE watch_progress SET revision_id = (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), key_version = ?6, encrypted_state_b64u = ?7, updated_at = ?8 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND season = ?4 AND episode = ?5 AND revision_id = ?9 AND updated_at <= ?8"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  season,
                  episode,
                  keyVersion,
                  encryptedState,
                  clampedUpdatedAt,
                  baseRevisionId
                );

        const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
          allocUserRevStmt,
          conditionalWriteStmt,
          readUserRevStmt,
        ]);
        writeChanges = Number(txRes?.[1]?.meta?.changes ?? 0);
        batchHeadRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || 0);
      }

      if (writeChanges !== 1) {
        if (idemCacheKey) {
          const idemRetry = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
          if (idemRetry) {
            return tpV1JsonResponse(request, url, env, idemRetry.payload, idemRetry.status);
          }
        }
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existing = await rawDb
          .prepare(
            "SELECT user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND season = ?4 AND episode = ?5"
          )
          .bind(caller.user_hash, profileId, mediaId, season, episode)
          .first();
        const serverRev = existing ? Number(existing.revision_id) : 0;
        const existingUpdatedAt = existing ? Number(existing.updated_at || 0) : 0;
        const isStaleLwwTimestamp = Boolean(existing && clampedUpdatedAt < existingUpdatedAt);
        const nextExpectedRev = Math.max(batchHeadRev, serverRev) + 1;
        const occWouldHaveMatched =
          baseRevisionId === 0
            ? !existing || (serverRev === 0 && existingUpdatedAt <= clampedUpdatedAt)
            : Boolean(existing && serverRev === baseRevisionId && existingUpdatedAt <= clampedUpdatedAt);
        const isAadRevisionMismatch = aadRevisionId > 0 && occWouldHaveMatched;
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: isAadRevisionMismatch ? "AAD_REVISION_MISMATCH" : "VERSION_CONFLICT",
            reason: isAadRevisionMismatch
              ? "AAD_REVISION_MISMATCH"
              : isStaleLwwTimestamp
                ? "STALE_UPDATED_AT"
                : "REVISION_MISMATCH",
            db_epoch_id: caller.db_epoch_id,
            server_revision_id: serverRev,
            next_revision_id: nextExpectedRev,
            server_row: existing
              ? {
                  profile_id: String(existing.profile_id || "default"),
                  media_id: String(existing.media_id),
                  season: Number(existing.season || 0),
                  episode: Number(existing.episode || 0),
                  revision_id: serverRev,
                  key_version: Number(existing.key_version),
                  encrypted_state_b64u: String(existing.encrypted_state_b64u || ""),
                  updated_at: existingUpdatedAt,
                }
              : null,
          },
          409
        );
      }

      const newRev = aadRevisionId > 0 ? aadRevisionId : batchHeadRev || baseRevisionId + 1;
      const respPayload = {
        ok: true,
        profile_id: profileId,
        media_id: mediaId,
        season,
        episode,
        revision_id: newRev,
        key_version: keyVersion,
        updated_at: clampedUpdatedAt,
      };
      if (idemCacheKey) {
        await tpV1PersistIdempotentResponse(rawDb, idemCacheKey, 200, respPayload);
      }
      return tpV1JsonResponse(request, url, env, respPayload);
    } else {
      const rawAadRev = body?.aad_revision_id;
      let aadRevisionId = 0;
      if (rawAadRev !== undefined && rawAadRev !== null && String(rawAadRev).trim() !== "") {
        const parsedAadRev = Number(rawAadRev);
        if (!Number.isInteger(parsedAadRev) || parsedAadRev < 1) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "INVALID_USER_STATE_FIELDS" },
            400
          );
        }
        aadRevisionId = parsedAadRev;
      }
      const isDeleted = body?.is_deleted === 1 || body?.is_deleted === true ? 1 : 0;
      const encryptedItem = String(body?.encrypted_item_b64u || "").trim();
      if (encryptedItem.length > TP_V1_MAX_USER_STATE_ENVELOPE_B64U) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_MAX_USER_STATE_ENVELOPE_B64U },
          413
        );
      }
      const isValidWatchlistEnvelope =
        typeof tpV14IsValidGcmEnvelopeB64u === "function"
          ? tpV14IsValidGcmEnvelopeB64u(encryptedItem, 4096, false)
          : false;
      if ((!isDeleted && !isValidWatchlistEnvelope) || (isDeleted && encryptedItem && !isValidWatchlistEnvelope)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ENCRYPTED_ENVELOPE" },
          400
        );
      }

      // Atomares OCC-Write + AAD-Revisions-CAS (Spiegelung von watch_progress):
      // Bei aadRevisionId > 0 wird nur geschrieben, wenn nächste Profil-Revision === aadRevisionId.
      let writeChanges = 0;
      let batchHeadRev = 0;
      if (aadRevisionId > 0) {
        const aadGuardedWriteStmt =
          baseRevisionId === 0
            ? rawDb
                .prepare(
                  "INSERT INTO watchlist (user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at) SELECT ?1, ?2, ?3, ?8, ?4, ?5, ?6, ?7 WHERE (MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1) = ?8 ON CONFLICT(user_hash, profile_id, media_id) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, encrypted_item_b64u = excluded.encrypted_item_b64u, updated_at = excluded.updated_at WHERE watchlist.revision_id = 0 AND watchlist.updated_at <= excluded.updated_at"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  keyVersion,
                  isDeleted,
                  encryptedItem,
                  clampedUpdatedAt,
                  aadRevisionId
                )
            : rawDb
                .prepare(
                  "UPDATE watchlist SET revision_id = ?9, key_version = ?4, is_deleted = ?5, encrypted_item_b64u = ?6, updated_at = ?7 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND revision_id = ?8 AND updated_at <= ?7 AND (MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) + 1) = ?9"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  keyVersion,
                  isDeleted,
                  encryptedItem,
                  clampedUpdatedAt,
                  baseRevisionId,
                  aadRevisionId
                );
        const syncUserRevIfCommittedStmt = rawDb
          .prepare(
            "INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at) SELECT ?1, ?2, ?4, ?3 WHERE EXISTS (SELECT 1 FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?5 AND revision_id = ?4) ON CONFLICT(user_hash, profile_id) DO UPDATE SET head_revision_id = MAX(user_state_revisions.head_revision_id, excluded.head_revision_id), updated_at = excluded.updated_at"
          )
          .bind(caller.user_hash, profileId, now, aadRevisionId, mediaId);
        const readMaxProfileRevStmt = rawDb
          .prepare(
            "SELECT MAX(COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2), 0), COALESCE((SELECT MAX(revision_id) FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2), 0)) AS head_revision_id"
          )
          .bind(caller.user_hash, profileId);
        const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
          aadGuardedWriteStmt,
          syncUserRevIfCommittedStmt,
          readMaxProfileRevStmt,
        ]);
        writeChanges = Number(txRes?.[0]?.meta?.changes ?? 0);
        batchHeadRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || 0);
      } else {
        const conditionalWriteStmt =
          baseRevisionId === 0
            ? rawDb
                .prepare(
                  "INSERT INTO watchlist (user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at) VALUES (?1, ?2, ?3, (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), ?4, ?5, ?6, ?7) ON CONFLICT(user_hash, profile_id, media_id) DO UPDATE SET revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, encrypted_item_b64u = excluded.encrypted_item_b64u, updated_at = excluded.updated_at WHERE watchlist.revision_id = 0 AND watchlist.updated_at <= excluded.updated_at"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  keyVersion,
                  isDeleted,
                  encryptedItem,
                  clampedUpdatedAt
                )
            : rawDb
                .prepare(
                  "UPDATE watchlist SET revision_id = (SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2), key_version = ?4, is_deleted = ?5, encrypted_item_b64u = ?6, updated_at = ?7 WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3 AND revision_id = ?8 AND updated_at <= ?7"
                )
                .bind(
                  caller.user_hash,
                  profileId,
                  mediaId,
                  keyVersion,
                  isDeleted,
                  encryptedItem,
                  clampedUpdatedAt,
                  baseRevisionId
                );

        const txRes = await tpV1RunD1BatchWithRetry(rawDb, [
          allocUserRevStmt,
          conditionalWriteStmt,
          readUserRevStmt,
        ]);
        writeChanges = Number(txRes?.[1]?.meta?.changes ?? 0);
        batchHeadRev = Number(txRes?.[2]?.results?.[0]?.head_revision_id || 0);
      }

      if (writeChanges !== 1) {
        if (idemCacheKey) {
          const idemRetry = await tpV1LookupIdempotentResponse(rawDb, idemCacheKey);
          if (idemRetry) {
            return tpV1JsonResponse(request, url, env, idemRetry.payload, idemRetry.status);
          }
        }
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const existing = await rawDb
          .prepare(
            "SELECT user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at FROM watchlist WHERE user_hash = ?1 AND profile_id = ?2 AND media_id = ?3"
          )
          .bind(caller.user_hash, profileId, mediaId)
          .first();
        const serverRev = existing ? Number(existing.revision_id) : 0;
        const nextExpectedRev = Math.max(batchHeadRev, serverRev) + 1;
        const occWouldHaveMatched =
          baseRevisionId === 0
            ? !existing || serverRev === 0
            : Boolean(existing && serverRev === baseRevisionId);
        const isAadRevisionMismatch = aadRevisionId > 0 && occWouldHaveMatched;
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: isAadRevisionMismatch ? "AAD_REVISION_MISMATCH" : "VERSION_CONFLICT",
            reason: isAadRevisionMismatch ? "AAD_REVISION_MISMATCH" : "REVISION_MISMATCH",
            db_epoch_id: caller.db_epoch_id,
            server_revision_id: serverRev,
            next_revision_id: nextExpectedRev,
            server_row: existing
              ? {
                  profile_id: String(existing.profile_id || "default"),
                  media_id: String(existing.media_id),
                  revision_id: serverRev,
                  key_version: Number(existing.key_version),
                  is_deleted: Number(existing.is_deleted || 0),
                  encrypted_item_b64u: String(existing.encrypted_item_b64u || ""),
                  updated_at: Number(existing.updated_at || 0),
                }
              : null,
          },
          409
        );
      }

      const newRev = aadRevisionId > 0 ? aadRevisionId : batchHeadRev || baseRevisionId + 1;
      const respPayload = {
        ok: true,
        profile_id: profileId,
        media_id: mediaId,
        revision_id: newRev,
        key_version: keyVersion,
        is_deleted: isDeleted,
        updated_at: clampedUpdatedAt,
      };
      if (idemCacheKey) {
        await tpV1PersistIdempotentResponse(rawDb, idemCacheKey, 200, respPayload);
      }
      return tpV1JsonResponse(request, url, env, respPayload);
    }
  }

  // 13b. Privacy: Atomic Purge of Personal Watch History & Watchlist on Server
  //      (POST /api/v1/user/state/purge & /api/user/state/purge)
  if (
    method === "POST" &&
    (pathname === "/api/v1/user/state/purge" || pathname === "/api/user/state/purge")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    const rawDb = await tpV1GetReadyDb(env);
    if (!rawDb) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest || caller.role === "guest") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const purgeRl = tpV15CheckRamRateLimit(`purge:${caller.user_hash}`, 3, 60000);
    if (!purgeRl.allowed) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_sec: purgeRl.retryAfterSec },
        429,
        { "Retry-After": String(purgeRl.retryAfterSec) }
      );
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request, 8192);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error || "INVALID_JSON" },
        parsedBody.status || 400
      );
    }
    const body = parsedBody.body || {};
    if (String(body.confirm || "").trim() !== "DELETE_MY_SERVER_DATA") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "CONFIRMATION_REQUIRED", expected: "DELETE_MY_SERVER_DATA" },
        400
      );
    }
    const userHash = String(caller.user_hash || "").trim();
    const idemPrefix = `${userHash}:%`;
    const purgeBatch = [
      rawDb.prepare("DELETE FROM watch_progress WHERE user_hash = ?1").bind(userHash),
      rawDb.prepare("DELETE FROM watchlist WHERE user_hash = ?1").bind(userHash),
      rawDb.prepare("DELETE FROM user_state_revisions WHERE user_hash = ?1").bind(userHash),
      rawDb
        .prepare("DELETE FROM user_state_idempotency WHERE idem_key LIKE ?1")
        .bind(idemPrefix),
    ];
    const res = await tpV1RunD1BatchWithRetry(rawDb, purgeBatch);
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      purged: true,
      deleted_counts: {
        watch_progress: Number(res?.[0]?.meta?.changes || 0),
        watchlist: Number(res?.[1]?.meta?.changes || 0),
        user_state_revisions: Number(res?.[2]?.meta?.changes || 0),
        user_state_idempotency: Number(res?.[3]?.meta?.changes || 0),
      },
      purged_at: Date.now(),
    });
  }

  // 13c. Stateless Zero-D1 Zero-Log Bidirectional TMDB Sync Proxy
  //      (POST /api/v1/user/tmdb-proxy & /api/user/tmdb-proxy)
  //      Works even with Server Opt-Out active & D1 offline (0 D1 reads/writes).
  if (
    method === "POST" &&
    (pathname === "/api/v1/user/tmdb-proxy" || pathname === "/api/user/tmdb-proxy")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    let caller =
      typeof tpV1ResolveStatelessTp1sCaller === "function"
        ? await tpV1ResolveStatelessTp1sCaller(request, env)
        : null;
    if (!caller && !TP_V1_REVOKED_REQUEST_MAP.has(request)) {
      const rawDb = await tpV1GetReadyDb(env).catch(() => null);
      if (rawDb) caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest || caller.role === "guest") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const rl = tpV15CheckRamRateLimit(`tmdb:${caller.user_hash}`, 45, 60000);
    if (!rl.allowed) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_sec: rl.retryAfterSec },
        429,
        { "Retry-After": String(rl.retryAfterSec) }
      );
    }
    const tmdbBearer = String(env?.TMDB_BEARER_TOKEN || "").trim();
    const tmdbApiKey = String(env?.TMDB_API_KEY || env?.TMDB_KEY || "").trim();
    if (!tmdbBearer && !tmdbApiKey) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "TMDB_NOT_CONFIGURED_ON_WORKER" },
        503
      );
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request, 16384);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error || "INVALID_JSON" },
        parsedBody.status || 400
      );
    }
    const body = parsedBody.body || {};
    const action = String(body.action || "").trim();
    const SESSION_RE = /^[A-Za-z0-9_-]{16,128}$/;

    const tmdbFetchJson = async (relPath, queryObj = {}, fetchMethod = "GET", jsonPayload = null) => {
      const qs = new URLSearchParams();
      if (!tmdbBearer && tmdbApiKey) qs.set("api_key", tmdbApiKey);
      for (const [k, v] of Object.entries(queryObj)) {
        if (v !== undefined && v !== null && String(v) !== "") qs.set(k, String(v));
      }
      const queryStr = qs.toString();
      const targetUrl = `https://api.themoviedb.org/3${relPath}${queryStr ? `?${queryStr}` : ""}`;
      const headers = { Accept: "application/json" };
      if (tmdbBearer) headers.Authorization = `Bearer ${tmdbBearer}`;
      const init = { method: fetchMethod, headers, signal: tpV1TimeoutSignal(10000) };
      if (jsonPayload !== null) {
        headers["Content-Type"] = "application/json;charset=utf-8";
        init.body = JSON.stringify(jsonPayload);
      }
      const resp = await fetch(targetUrl, init);
      let data = null;
      try {
        data = await resp.json();
      } catch {
        data = null;
      }
      return { ok: resp.ok, status: resp.status, data };
    };

    if (action === "create_token") {
      const r = await tmdbFetchJson("/authentication/token/new", {}, "GET");
      if (!r.ok || !r.data?.request_token) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TMDB_TOKEN_FAILED", tmdb_status: r.status },
          502
        );
      }
      const reqTok = String(r.data.request_token);
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        request_token: reqTok,
        expires_at: String(r.data.expires_at || ""),
        approve_url: `https://www.themoviedb.org/authenticate/${encodeURIComponent(reqTok)}`,
      });
    }

    if (action === "create_session") {
      const requestToken = String(body.request_token || "").trim();
      if (!SESSION_RE.test(requestToken)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_REQUEST_TOKEN" }, 400);
      }
      const r = await tmdbFetchJson(
        "/authentication/session/new",
        {},
        "POST",
        { request_token: requestToken }
      );
      if (!r.ok || !r.data?.session_id) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TMDB_SESSION_FAILED", tmdb_status: r.status },
          502
        );
      }
      const sessionId = String(r.data.session_id);
      const acc = await tmdbFetchJson("/account", { session_id: sessionId }, "GET");
      if (!acc.ok || !Number.isInteger(Number(acc.data?.id))) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TMDB_ACCOUNT_FAILED", tmdb_status: acc.status },
          502
        );
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        session_id: sessionId,
        account_id: Number(acc.data.id),
        username: String(acc.data.username || acc.data.name || ""),
      });
    }

    const sessionId = String(body.session_id || "").trim();
    const accountId = Math.floor(Number(body.account_id || 0));
    if (!SESSION_RE.test(sessionId) || !Number.isSafeInteger(accountId) || accountId <= 0) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_TMDB_SESSION_OR_ACCOUNT" },
        400
      );
    }

    if (action === "get_lists") {
      const page = Math.max(1, Math.min(20, Math.floor(Number(body.page || 1) || 1)));
      const [wlMov, wlTv, rtMov, rtTv] = await Promise.all([
        tmdbFetchJson(`/account/${accountId}/watchlist/movies`, { session_id: sessionId, page }, "GET"),
        tmdbFetchJson(`/account/${accountId}/watchlist/tv`, { session_id: sessionId, page }, "GET"),
        tmdbFetchJson(`/account/${accountId}/rated/movies`, { session_id: sessionId, page }, "GET"),
        tmdbFetchJson(`/account/${accountId}/rated/tv`, { session_id: sessionId, page }, "GET"),
      ]);
      if (!wlMov.ok && wlMov.status === 401) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "TMDB_SESSION_EXPIRED" }, 401);
      }
      const normList = (res, mediaType, withRating = false) =>
        (Array.isArray(res?.data?.results) ? res.data.results : [])
          .filter((it) => Number.isSafeInteger(Number(it?.id)) && Number(it.id) > 0)
          .map((it) => ({
            tmdb_id: Number(it.id),
            media_type: mediaType,
            media_id: `${mediaType === "tv" ? "tv" : "m"}_${Number(it.id)}`,
            ...(withRating && typeof it.rating === "number" ? { rating: it.rating } : {}),
          }));
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        page,
        watchlist: [...normList(wlMov, "movie"), ...normList(wlTv, "tv")],
        watched: [...normList(rtMov, "movie", true), ...normList(rtTv, "tv", true)],
        total_pages: Math.max(
          Number(wlMov?.data?.total_pages || 1),
          Number(wlTv?.data?.total_pages || 1),
          Number(rtMov?.data?.total_pages || 1),
          Number(rtTv?.data?.total_pages || 1)
        ),
      });
    }

    if (action === "set_watchlist") {
      const mediaType = body.media_type === "tv" ? "tv" : body.media_type === "movie" ? "movie" : "";
      const tmdbId = Math.floor(Number(body.tmdb_id || 0));
      const inWatchlist = Boolean(body.watchlist);
      if (!mediaType || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MEDIA_REF" }, 400);
      }
      const r = await tmdbFetchJson(
        `/account/${accountId}/watchlist`,
        { session_id: sessionId },
        "POST",
        { media_type: mediaType, media_id: tmdbId, watchlist: inWatchlist }
      );
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: Boolean(r.ok), status_code: r.data?.status_code || r.status },
        r.ok ? 200 : r.status === 401 ? 401 : 502
      );
    }

    if (action === "set_watched_rating") {
      const mediaType = body.media_type === "tv" ? "tv" : body.media_type === "movie" ? "movie" : "";
      const tmdbId = Math.floor(Number(body.tmdb_id || 0));
      const watched = body.watched !== false;
      if (!mediaType || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_MEDIA_REF" }, 400);
      }
      let r;
      if (watched) {
        const rawRating = Number(body.rating ?? 8.0);
        const clamped = Math.max(0.5, Math.min(10, Math.round(rawRating * 2) / 2));
        r = await tmdbFetchJson(
          `/${mediaType}/${tmdbId}/rating`,
          { session_id: sessionId },
          "POST",
          { value: clamped }
        );
      } else {
        r = await tmdbFetchJson(`/${mediaType}/${tmdbId}/rating`, { session_id: sessionId }, "DELETE");
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: Boolean(r.ok), status_code: r.data?.status_code || r.status },
        r.ok ? 200 : r.status === 401 ? 401 : 502
      );
    }

    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNSUPPORTED_TMDB_ACTION" }, 400);
  }

  // 13d. Stateless Zero-Knowledge Editable Telegram Sync Post (Watchlist + Watch History)
  //      (POST /api/v1/user/tg-sync-post & /api/user/tg-sync-post)
  //      0 D1 reads/writes! Never stores plaintext chat_id or payload in D1.
  if (
    method === "POST" &&
    (pathname === "/api/v1/user/tg-sync-post" || pathname === "/api/user/tg-sync-post")
  ) {
    if (!tpV1HasAnyAuthHeader(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
    }
    let caller =
      typeof tpV1ResolveStatelessTp1sCaller === "function"
        ? await tpV1ResolveStatelessTp1sCaller(request, env)
        : null;
    if (!caller && !TP_V1_REVOKED_REQUEST_MAP.has(request)) {
      const rawDb = await tpV1GetReadyDb(env).catch(() => null);
      if (rawDb) caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
    }
    if (!caller) {
      return tpV1AuthRejectedResponse(request, url, env);
    }
    if (caller.is_guest || caller.role === "guest") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_FORBIDDEN" }, 403);
    }
    if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
    }
    const rl = tpV15CheckRamRateLimit(`tgsync:${caller.user_hash}`, 20, 60000);
    if (!rl.allowed) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_sec: rl.retryAfterSec },
        429,
        { "Retry-After": String(rl.retryAfterSec) }
      );
    }
    const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
    if (!botToken) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "BOT_TOKEN_MISSING" }, 503);
    }
    const parsedBody = await tpV1ReadJsonBodyLimited(request, 350000);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error || "INVALID_JSON" },
        parsedBody.status || 400
      );
    }
    const body = parsedBody.body || {};
    const action = String(body.action || "").trim();
    const mode = body.mode === "custom_chat" ? "custom_chat" : body.mode === "bot_chat" ? "bot_chat" : "";
    const targetChatId = String(body.target_chat_id || "").trim();
    if (!mode || !targetChatId) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "MODE_AND_TARGET_CHAT_REQUIRED" },
        400
      );
    }
    if (mode === "bot_chat") {
      if (!/^\d{4,16}$/.test(targetChatId)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_BOT_CHAT_ID" },
          400
        );
      }
      const computedHash = await tpV1ComputeUserHash(env, targetChatId);
      const allowedHashes = new Set(
        [String(caller.user_hash || ""), String(caller.delivery_tg_hash || "")].filter(Boolean)
      );
      if (!allowedHashes.has(computedHash)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TARGET_CHAT_MISMATCH" },
          403
        );
      }
    } else {
      if (!/^-100\d{6,16}$|^-\d{6,16}$/.test(targetChatId)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_CUSTOM_CHAT_ID", detail: "Private Channel/Group ID (-100...) required." },
          400
        );
      }
      // Block targeting any server infrastructure channel (storage/backup/index/archive/beacon)
      const normTargetChat = tpV1NormalizeStorageChannelId(targetChatId) || targetChatId;
      const blockedInfraChats = new Set();
      if (typeof tpV1GetConfiguredStorageChannelAllowlist === "function") {
        for (const ch of tpV1GetConfiguredStorageChannelAllowlist(env)) {
          if (ch) blockedInfraChats.add(String(ch));
        }
      }
      for (const rawInfra of [
        env?.BACKUP_CHANNEL_ID,
        env?.INDEX_CHANNEL_ID,
        env?.ARCHIVE_FORUM_CHAT_ID,
        env?.BEACON_CHAT_ID,
        env?.STORAGE_CHANNEL_ID,
      ]) {
        const s = String(rawInfra || "").trim();
        if (s) {
          blockedInfraChats.add(s);
          const n = tpV1NormalizeStorageChannelId(s);
          if (n) blockedInfraChats.add(n);
        }
      }
      if (env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function") {
        try {
          const bkRaw = await env.MOVIE_SAVED.get("tp_tg_backup_cfg_v1");
          if (bkRaw) {
            const bkObj = JSON.parse(bkRaw);
            const bkChat = String(bkObj?.backup_chat_id || "").trim();
            if (bkChat) {
              blockedInfraChats.add(bkChat);
              const nbk = tpV1NormalizeStorageChannelId(bkChat);
              if (nbk) blockedInfraChats.add(nbk);
            }
          }
        } catch {}
      }
      if (blockedInfraChats.has(targetChatId) || blockedInfraChats.has(normTargetChat)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "FORBIDDEN_SYNC_TARGET_CHAT" },
          403
        );
      }
    }

    const tgBotCall = async (apiMethod, payloadObj) => {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/${apiMethod}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: tpV1TimeoutSignal(12000),
        body: JSON.stringify(payloadObj),
      });
      let data = null;
      try {
        data = await resp.json();
      } catch {
        data = null;
      }
      return { ok: Boolean(resp.ok && data?.ok), status: resp.status, data };
    };

    if (action === "test") {
      const r = await tgBotCall("getChat", { chat_id: targetChatId });
      if (!r.ok) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          {
            ok: false,
            error: "TELEGRAM_CHAT_UNREACHABLE",
            description: tpV1RedactBotToken(String(r.data?.description || ""), botToken).slice(0, 140),
          },
          403
        );
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        chat_type: String(r.data?.result?.type || ""),
        has_pinned_sync_post: Boolean(
          typeof r.data?.result?.pinned_message?.text === "string" &&
            r.data.result.pinned_message.text.startsWith("TP-SYNC-V1:")
        ),
      });
    }

    if (action === "fetch_pinned") {
      const r = await tgBotCall("getChat", { chat_id: targetChatId });
      if (!r.ok) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TELEGRAM_CHAT_UNREACHABLE" },
          403
        );
      }
      const pinned = r.data?.result?.pinned_message || null;
      const pinnedText = typeof pinned?.text === "string" ? pinned.text.trim() : "";
      if (pinnedText.startsWith("TP-SYNC-V1:")) {
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          found: true,
          format: "text",
          message_id: Number(pinned.message_id || 0),
          ciphertext_text: pinnedText,
        });
      }
      const pinnedDoc = pinned?.document || null;
      if (pinnedDoc?.file_id && String(pinnedDoc.file_name || "").startsWith("tp_sync_")) {
        const gf = await tgBotCall("getFile", { file_id: String(pinnedDoc.file_id) });
        const filePath = String(gf.data?.result?.file_path || "").trim();
        if (gf.ok && filePath && !filePath.includes("..")) {
          const dlResp = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
          if (dlResp.ok) {
            const bytes = new Uint8Array(await dlResp.arrayBuffer());
            if (bytes.byteLength > 0 && bytes.byteLength <= 300000) {
              return tpV1JsonResponse(request, url, env, {
                ok: true,
                found: true,
                format: "document",
                message_id: Number(pinned.message_id || 0),
                ciphertext_doc_b64u: tpV1BytesToB64u(bytes),
              });
            }
          }
        }
      }
      return tpV1JsonResponse(request, url, env, { ok: true, found: false });
    }

    if (action === "upsert") {
      const ciphertextText = String(body.ciphertext_text || "").trim();
      const ciphertextDocB64u = String(body.ciphertext_doc_b64u || "").trim();
      const prevMsgId = Math.floor(Number(body.message_id || 0));
      const shouldPin = body.pin_message !== false;
      const SYNC_TEXT_RE = /^TP-SYNC-V1:[0-9]{1,12}:[0-9]{10,15}:[A-Za-z0-9_-]{40,3900}$/;
      const B64U_RE = /^[A-Za-z0-9_-]{64,340000}$/;

      if (!ciphertextText && !ciphertextDocB64u) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ZERO_KNOWLEDGE_SYNC_PAYLOAD" },
          400
        );
      }

      if (ciphertextText) {
        if (!SYNC_TEXT_RE.test(ciphertextText)) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            {
              ok: false,
              error: "INVALID_ZERO_KNOWLEDGE_SYNC_PAYLOAD",
              detail: "Plaintext sync posts are strictly forbidden; only TP-SYNC-V1 ciphertext is allowed.",
            },
            400
          );
        }
        let messageId = 0;
        let edited = false;
        let unchanged = false;
        if (Number.isSafeInteger(prevMsgId) && prevMsgId > 0) {
          const editRes = await tgBotCall("editMessageText", {
            chat_id: targetChatId,
            message_id: prevMsgId,
            text: ciphertextText,
            disable_web_page_preview: true,
          });
          if (editRes.ok) {
            messageId = prevMsgId;
            edited = true;
          } else if (/message is not modified/i.test(String(editRes.data?.description || ""))) {
            messageId = prevMsgId;
            edited = true;
            unchanged = true;
          }
        }
        if (!edited) {
          const sendRes = await tgBotCall("sendMessage", {
            chat_id: targetChatId,
            text: ciphertextText,
            disable_notification: true,
            disable_web_page_preview: true,
          });
          if (!sendRes.ok || !sendRes.data?.result?.message_id) {
            return tpV1JsonResponse(
              request,
              url,
              env,
              {
                ok: false,
                error: "TELEGRAM_SYNC_POST_FAILED",
                description: tpV1RedactBotToken(
                  String(sendRes.data?.description || ""),
                  botToken
                ).slice(0, 140),
              },
              502
            );
          }
          messageId = Number(sendRes.data.result.message_id);
          if (shouldPin && messageId > 0) {
            await tgBotCall("pinChatMessage", {
              chat_id: targetChatId,
              message_id: messageId,
              disable_notification: true,
            }).catch(() => {});
          }
        }
        return tpV1JsonResponse(request, url, env, {
          ok: true,
          mode,
          format: "text",
          message_id: messageId,
          edited,
          unchanged,
          pinned: !edited && shouldPin,
        });
      }

      // Document mode (>3900 chars): strictly opaque encrypted .bin uploaded & edited in place
      if (!B64U_RE.test(ciphertextDocB64u)) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "INVALID_ZERO_KNOWLEDGE_SYNC_PAYLOAD" },
          400
        );
      }
      const docBytes = tpV1B64uToBytes(ciphertextDocB64u);
      const docSha16 = (await tpV1Sha256Hex(ciphertextDocB64u)).slice(0, 16);
      const opaqueCaption = `tp:sync:v1:${docSha16}`;
      let messageId = 0;
      let edited = false;
      let unchanged = false;

      if (Number.isSafeInteger(prevMsgId) && prevMsgId > 0) {
        const fd = new FormData();
        fd.append("chat_id", targetChatId);
        fd.append("message_id", String(prevMsgId));
        fd.append(
          "media",
          JSON.stringify({
            type: "document",
            media: "attach://syncbin",
            caption: opaqueCaption,
          })
        );
        fd.append(
          "syncbin",
          new Blob([docBytes], { type: "application/octet-stream" }),
          "tp_sync_v1.bin"
        );
        const editResp = await fetch(`https://api.telegram.org/bot${botToken}/editMessageMedia`, {
          method: "POST",
          signal: tpV1TimeoutSignal(12000),
          body: fd,
        });
        const editData = await editResp.json().catch(() => null);
        if (editResp.ok && editData?.ok) {
          messageId = prevMsgId;
          edited = true;
        } else if (/message is not modified/i.test(String(editData?.description || ""))) {
          messageId = prevMsgId;
          edited = true;
          unchanged = true;
        }
      }
      if (!edited) {
        const fd = new FormData();
        fd.append("chat_id", targetChatId);
        fd.append("disable_notification", "true");
        fd.append("caption", opaqueCaption);
        fd.append(
          "document",
          new Blob([docBytes], { type: "application/octet-stream" }),
          "tp_sync_v1.bin"
        );
        const sendResp = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
          method: "POST",
          signal: tpV1TimeoutSignal(12000),
          body: fd,
        });
        const sendData = await sendResp.json().catch(() => null);
        if (!sendResp.ok || !sendData?.ok || !sendData?.result?.message_id) {
          return tpV1JsonResponse(
            request,
            url,
            env,
            { ok: false, error: "TELEGRAM_SYNC_DOC_FAILED" },
            502
          );
        }
        messageId = Number(sendData.result.message_id);
        if (shouldPin && messageId > 0) {
          await tgBotCall("pinChatMessage", {
            chat_id: targetChatId,
            message_id: messageId,
            disable_notification: true,
          }).catch(() => {});
        }
      }
      return tpV1JsonResponse(request, url, env, {
        ok: true,
        mode,
        format: "document",
        message_id: messageId,
        edited,
        unchanged,
        pinned: !edited && shouldPin,
      });
    }

    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNSUPPORTED_TG_SYNC_ACTION" }, 400);
  }

  // 14a/14b. Delegated to 09-2-teleport-v20-community.js (Code-Hygiene Split)
  if (typeof handleTeleportV20CommunityRequest === "function") {
    const v20Resp = await handleTeleportV20CommunityRequest(request, url, env, ctx, method, pathname);
    if (v20Resp) return v20Resp;
  }

  // 14c. Delegated to 09-3-teleport-k2-vip-keys.js (Welcome Envelopes, Live 6-Digit Pairing, Recovery Vault, Club Cards)
  if (typeof handleTeleportK2Request === "function") {
    const k2Resp = await handleTeleportK2Request(request, url, env, ctx, method, pathname);
    if (k2Resp) return k2Resp;
  }

  // 15. Hardened Bot-Chat-Bridge (POST /api/stream/request-chunk & /api/v1/stream/request-chunk)
  // Legacy raw-channel/message fallthrough is disabled (CONTRACT.md §5.1 #4 & §5.3 #1):
  // All delivery requests MUST pass through tpV14HandleRequestSlab
  // (5s device_revocations + slabs.role='data' + storage_channels.role='storage' AND is_active=1).
  if (
    method === "POST" &&
    (pathname === "/api/stream/request-chunk" ||
      pathname === "/api/v1/stream/request-chunk")
  ) {
    if (typeof tpV14HandleRequestSlab === "function") {
      return await tpV14HandleRequestSlab(request, url, env, ctx);
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "LEGACY_CHUNK_DELIVERY_FORBIDDEN",
        detail: "Slab-based delivery guard (slabs.role='data' & active storage channel) is mandatory.",
      },
      403
    );
  }

  return null;
}

const TP_V1_CLEANUP_INTERVAL_MS = 23 * 60 * 60 * 1000; // 23h cooldown inside 03:00-03:09 UTC window (prevents 24h jitter drift)
const TP_V15_MAX_BOTS_PER_STORAGE_CHANNEL = 5;
const TP_V15_REPLICATION_MIN_PACE_MS = 3500;
const tpV1LastCleanupAtByDb = new WeakMap();
let tpV15LastReplicationAtMs = 0;
let tpV15ReplicationFloodUntilMs = 0;

async function tpV15HandleTelegramFloodWait(resp, data, rawDb = null, botTarget = "") {
  const is429 = resp?.status === 429 || Number(data?.error_code || 0) === 429;
  if (!is429) return { isFlood: false, retryAfterMs: 0 };
  const retrySec = Math.max(2, Number(data?.parameters?.retry_after || 5) || 5);
  const cooldownMs = Math.ceil(retrySec * 1200) + 2000;
  const untilMs = Date.now() + cooldownMs;
  if (untilMs > tpV15ReplicationFloodUntilMs) {
    tpV15ReplicationFloodUntilMs = untilMs;
  }
  const cleanUser = tpV1NormalizeBotUsername(botTarget);
  let floodPersisted = false;
  if (rawDb && cleanUser) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare("UPDATE delivery_bots SET flood_until = ?1, updated_at = ?2 WHERE lower(bot_username) = ?3 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = ''")
        .bind(untilMs, Date.now(), cleanUser)
        .run();
      floodPersisted = true;
    } catch (err) {
      console.warn(
        "[tpV15HandleTelegramFloodWait] failed to persist flood_until in D1:",
        cleanUser,
        String(err?.message || err || "")
      );
    }
  }
  return { isFlood: true, retryAfterMs: cooldownMs, floodPersisted };
}

/**
 * V1.5 Zero-Knowledge X25519 Sealed-Box (CONTRACT §7.4):
 * Seals metadata in RAM with ephemeral X25519 + HKDF-SHA256 + AES-256-GCM against INGEST_X25519_PUBLIC_KEY.
 * Wire format: Base64URL(0x02 || eph_pub (32B) || iv (12B) || ciphertext || tag (16B)).
 */
async function tpV15SealAirlockPayload(ingestPubKeyB64u, payloadObj, airlockChatId, airlockMsgId) {
  const validPub =
    typeof tpV14IsValidRawX25519PubKeyB64u === "function"
      ? tpV14IsValidRawX25519PubKeyB64u(ingestPubKeyB64u)
      : tpV1IsValidX25519PubKeyB64u(ingestPubKeyB64u);
  if (!validPub) {
    throw new Error("INVALID_INGEST_X25519_PUBLIC_KEY");
  }
  const peerPubBytes = tpV1B64uToBytes(ingestPubKeyB64u);
  const peerPubKey = await crypto.subtle.importKey(
    "raw",
    peerPubBytes,
    { name: "X25519" },
    false,
    []
  );
  const ephKp = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephKp.publicKey));
  const sharedBits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "X25519", public: peerPubKey }, ephKp.privateKey, 256)
  );
  let sharedOr = 0;
  for (let i = 0; i < sharedBits.byteLength; i++) {
    sharedOr |= sharedBits[i];
  }
  if (sharedOr === 0) {
    sharedBits.fill(0);
    throw new Error("X25519_ALL_ZERO_SHARED_SECRET");
  }
  const hkdfKey = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  sharedBits.fill(0);
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: ephPubRaw,
      info: tpV1Utf8Bytes("v1.5|airlock|seal"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = tpV1Utf8Bytes(`v1.5|airlock|${String(airlockChatId)}|${String(airlockMsgId)}`);
  const plaintext = tpV1Utf8Bytes(JSON.stringify(payloadObj));
  const ctBuf = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, plaintext)
  );
  plaintext.fill(0);
  const out = new Uint8Array(1 + 32 + 12 + ctBuf.byteLength);
  out[0] = 0x02;
  out.set(ephPubRaw, 1);
  out.set(iv, 33);
  out.set(ctBuf, 45);
  return tpV1BytesToB64u(out);
}

const tpV15RamRateLimitMap = new Map();

function tpV15CheckRamRateLimit(key, maxRequests = 30, windowMs = 60000) {
  const now = Date.now();
  let rec = tpV15RamRateLimitMap.get(key);
  if (!rec || now >= rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
  }
  rec.count += 1;
  tpV15RamRateLimitMap.set(key, rec);
  if (tpV15RamRateLimitMap.size > 4000) {
    for (const [k, v] of tpV15RamRateLimitMap) {
      if (now >= v.resetAt) tpV15RamRateLimitMap.delete(k);
    }
  }
  if (rec.count > maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function tpV15MaybeGzipBytes(rawBytes) {
  if (typeof CompressionStream === "undefined") {
    return { bytes: rawBytes, compressed: false };
  }
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    await writer.write(rawBytes);
    await writer.close();
    const outBuf = await new Response(cs.readable).arrayBuffer();
    return { bytes: new Uint8Array(outBuf), compressed: true };
  } catch {
    return { bytes: rawBytes, compressed: false };
  }
}

/**
 * Zero-Knowledge Asymmetric X25519 D1 Backup Sealed Container (V2):
 * Worker holds ONLY the Admin's X25519 Public Key and CANNOT decrypt its own backups.
 * Wire format:
 *   "TPBK2\x00\x01" (7B) || compFlag (1B: 1=gzip,0=raw) || ephPub (32B) || iv (12B) ||
 *   aadLen (u16be) || aadBytes || AES-256-GCM(4096-B bucket-padded u32be(len)||payload)
 */
async function tpV15SealTelegramBackupBytes(pubKeyB64u, plainBytes, contextStr = "1/1") {
  const validPub =
    typeof tpV14IsValidRawX25519PubKeyB64u === "function"
      ? tpV14IsValidRawX25519PubKeyB64u(pubKeyB64u)
      : tpV1IsValidX25519PubKeyB64u(pubKeyB64u);
  if (!validPub) {
    throw new Error("INVALID_BACKUP_X25519_PUBLIC_KEY");
  }
  const peerPubBytes = tpV1B64uToBytes(pubKeyB64u);
  const peerPubKey = await crypto.subtle.importKey(
    "raw",
    peerPubBytes,
    { name: "X25519" },
    false,
    []
  );
  const ephKp = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephKp.publicKey));
  const sharedBits = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "X25519", public: peerPubKey }, ephKp.privateKey, 256)
  );
  let sharedOr = 0;
  for (let i = 0; i < sharedBits.byteLength; i++) sharedOr |= sharedBits[i];
  if (sharedOr === 0) {
    sharedBits.fill(0);
    throw new Error("X25519_ALL_ZERO_SHARED_SECRET");
  }
  const hkdfKey = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  sharedBits.fill(0);
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: ephPubRaw,
      info: tpV1Utf8Bytes("teleport:v2:d1-tg-backup"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const { bytes: compBytes, compressed } = await tpV15MaybeGzipBytes(plainBytes);
  // 4096-byte bucket padding to obscure exact D1 size
  const rawFrameLen = 4 + compBytes.byteLength;
  const paddedLen = Math.max(4096, Math.ceil(rawFrameLen / 4096) * 4096);
  const paddedBuf = new Uint8Array(paddedLen);
  new DataView(paddedBuf.buffer).setUint32(0, compBytes.byteLength, false);
  paddedBuf.set(compBytes, 4);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aadBytes = tpV1Utf8Bytes(`teleport:v2:d1-tg-backup|${String(contextStr || "1/1")}`);
  const ctBuf = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadBytes }, aesKey, paddedBuf)
  );
  paddedBuf.fill(0);

  const magic = new Uint8Array([0x54, 0x50, 0x42, 0x4b, 0x32, 0x00, 0x01, compressed ? 1 : 0]);
  const out = new Uint8Array(
    magic.byteLength + 32 + 12 + 2 + aadBytes.byteLength + ctBuf.byteLength
  );
  let off = 0;
  out.set(magic, off);
  off += magic.byteLength;
  out.set(ephPubRaw, off);
  off += 32;
  out.set(iv, off);
  off += 12;
  new DataView(out.buffer).setUint16(off, aadBytes.byteLength, false);
  off += 2;
  out.set(aadBytes, off);
  off += aadBytes.byteLength;
  out.set(ctBuf, off);
  return out;
}

const TP_V15_DEFAULT_BACKUP_TABLES = {
  system_meta: ["id", "schema_version", "db_epoch_id", "current_key_version", "min_write_key_version", "catalog_revision_id", "min_supported_app_version", "client_api_version", "ingest_pub_key", "beacon_chat_id", "last_cleanup_at", "updated_at"],
  allowed_users: ["user_hash", "role", "status", "is_vip", "started_bots_mask", "created_at", "updated_at"],
  user_devices: ["user_hash", "device_id", "platform", "device_name", "device_pubkey_b64u", "enc_pub_key", "enc_key_sig_b64u", "reg_mac_b64u", "wrapped_user_key_b64u", "delivery_tg_hash", "device_tier", "revoked_by_admin", "revoked_at", "last_seen_at", "created_at"],
  device_revocations: ["device_id", "user_hash", "revoked_by_seq", "revoked_at"],
  key_envelopes: ["user_hash", "device_id", "key_version", "status", "wrapped_app_key_b64u", "updated_at", "created_at"],
  storage_channels: ["channel_id", "role", "zone", "account_slot", "dc_id", "msg_count", "is_writable", "is_active", "health_status", "fail_count", "created_at"],
  media_catalog: ["media_id", "tmdb_id", "media_type", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_meta_b64u", "updated_at"],
  media_sources: ["media_id", "tmdb_id", "season", "episode", "revision_id", "key_version", "is_deleted", "deleted_at", "encrypted_sources_b64u", "updated_at"],
  watch_progress: ["user_hash", "profile_id", "media_id", "season", "episode", "revision_id", "key_version", "encrypted_state_b64u", "updated_at"],
  watchlist: ["user_hash", "profile_id", "media_id", "revision_id", "key_version", "is_deleted", "encrypted_item_b64u", "updated_at"],
  user_profiles: ["user_hash", "profile_id", "key_version", "is_deleted", "encrypted_profile_b64u", "updated_at"],
  guest_passes: ["pass_id", "owner_user_hash", "token_hash", "device_id", "delivery_tg_hash", "label", "wrapped_readonly_app_key_b64u", "is_revoked", "expires_at", "created_at"],
  media_wishes: ["wish_id", "user_hash", "key_version", "status", "encrypted_wish_b64u", "created_at", "updated_at"],
  user_state_revisions: ["user_hash", "profile_id", "head_revision_id", "updated_at"],
  active_stream_chunks: ["source_id", "chunk_index", "channel_id", "bot_api_message_id", "tdlib_message_id", "byte_offset", "byte_size", "sha256", "created_at"],
  slabs: ["slab_id", "role", "channel_id", "bot_api_message_id", "tdlib_message_id", "byte_size", "slab_root_hex", "key_version", "active_slots", "stripe_id", "stripe_pos", "updated_at", "created_at"],
  delivery_bots: ["bot_id", "bot_username", "zone", "mode", "encrypted_token_b64u", "peer_origin", "accessible_channels_json", "owner_chat_id", "is_active", "health_status", "flood_until", "fail_count", "last_used_at", "created_at", "updated_at"],
  curator_key_envelopes: ["user_hash", "device_id", "wrapped_ingest_priv_b64u", "created_at", "updated_at"],
  invite_tokens: ["token_hash", "label", "max_uses", "used_count", "is_revoked", "expires_at", "created_at"],
  welcome_envelopes: ["invite_id", "claim_token_hash_b64u", "envelope_b64u", "role", "device_tier", "label_hint_enc", "target_user_hash", "strict_target", "claimed_by_device_id", "claim_lock_until_ms", "failed_attempts", "expires_at_ms", "created_at_ms", "status"],
  recovery_vaults: ["user_hash", "part_a_b64u", "vault_envelope_b64u", "escrow_user_key_b64u", "pin_token_hash_b64u", "pin_failed_attempts", "updated_at_ms"],
  club_cards: ["card_id", "user_hash", "claim_token_hash_b64u", "envelope_b64u", "device_tier", "failed_attempts", "status", "created_at_ms", "last_used_at_ms", "expires_at_ms", "max_claims", "claims_count", "require_telegram"],
};

async function tpV15RunTelegramZeroKnowledgeBackup(
  rawDb,
  env,
  tablesSchemaMap = null,
  overrideCfg = {}
) {
  const kvBinding =
    env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function" ? env.MOVIE_SAVED : null;
  let storedCfg = {};
  if (kvBinding) {
    try {
      const raw = await kvBinding.get("tp_tg_backup_cfg_v1");
      if (raw) storedCfg = JSON.parse(raw) || {};
    } catch {
      storedCfg = {};
    }
  }
  const backupChatId = String(
    overrideCfg.backup_chat_id || storedCfg.backup_chat_id || env?.BACKUP_CHANNEL_ID || ""
  ).trim();
  const normalizedChatId = backupChatId
    ? tpV1NormalizeStorageChannelId(backupChatId) || backupChatId
    : "";
  const backupPubKey = String(
    overrideCfg.backup_x25519_pub_b64u ||
      storedCfg.backup_x25519_pub_b64u ||
      env?.BACKUP_X25519_PUBLIC_KEY ||
      env?.INGEST_X25519_PUBLIC_KEY ||
      ""
  ).trim();
  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!normalizedChatId || !/^-100\d{6,16}$|^-\d{6,16}$/.test(normalizedChatId)) {
    return { ok: false, status: 400, error: "BACKUP_CHAT_ID_NOT_CONFIGURED" };
  }
  if (!backupPubKey) {
    return { ok: false, status: 400, error: "BACKUP_X25519_PUBLIC_KEY_NOT_CONFIGURED" };
  }
  if (!botToken) {
    return { ok: false, status: 503, error: "BOT_TOKEN_MISSING" };
  }
  if (!rawDb) {
    return { ok: false, status: 503, error: "D1_UNAVAILABLE" };
  }

  const schemaMap = tablesSchemaMap || TP_V15_DEFAULT_BACKUP_TABLES;
  const exportedTables = {};
  let totalRows = 0;
  let catalogRev = 0;
  let dbEpochId = "";

  for (const [tableName, allowedCols] of Object.entries(schemaMap)) {
    if (!/^[a-z_]{2,40}$/.test(tableName)) continue;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const infoRes = await rawDb.prepare(`PRAGMA table_info(${tableName})`).all();
      const existingSet = new Set(
        (infoRes?.results || []).map((c) => String(c.name || "").trim()).filter(Boolean)
      );
      const safeCols = allowedCols.filter((c) => existingSet.has(c));
      if (safeCols.length === 0) continue;
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const rowsRes = await rawDb
        .prepare(`SELECT ${safeCols.join(", ")} FROM ${tableName} LIMIT 25000`)
        .all();
      const rows = Array.isArray(rowsRes?.results) ? rowsRes.results : [];
      exportedTables[tableName] = rows;
      totalRows += rows.length;
      if (tableName === "system_meta" && rows[0]) {
        catalogRev = Number(rows[0].catalog_revision_id || 0);
        dbEpochId = String(rows[0].db_epoch_id || "");
      }
    } catch {
      // Skip tables absent in older schemas
    }
  }

  const bundleJson = JSON.stringify({
    schema: 2,
    exported_at: Date.now(),
    db_epoch_id: dbEpochId,
    catalog_revision_id: catalogRev,
    tables: exportedTables,
  });
  const plainBytes = tpV1Utf8Bytes(bundleJson);
  const MAX_PART_PLAIN_BYTES = 16 * 1024 * 1024;
  const totalParts = Math.max(1, Math.ceil(plainBytes.byteLength / MAX_PART_PLAIN_BYTES));
  const randHexBytes = crypto.getRandomValues(new Uint8Array(8));
  const opaqueId = Array.from(randHexBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const uploadedFiles = [];
  let lastSha16 = "";

  for (let p = 0; p < totalParts; p++) {
    const start = p * MAX_PART_PLAIN_BYTES;
    const slice = plainBytes.subarray(start, Math.min(plainBytes.byteLength, start + MAX_PART_PLAIN_BYTES));
    const partLabel = `${p + 1}/${totalParts}`;
    const sealedBytes = await tpV15SealTelegramBackupBytes(
      backupPubKey,
      slice,
      `${partLabel}|${opaqueId}`
    );
    const shaFull = await tpV1Sha256Hex(sealedBytes);
    const sha16 = shaFull.slice(0, 16);
    lastSha16 = sha16;
    const opaqueFilename =
      totalParts === 1
        ? `tp_bk_${opaqueId}.bin`
        : `tp_bk_${opaqueId}_p${String(p + 1).padStart(2, "0")}.bin`;
    const opaqueCaption =
      totalParts === 1 ? `tp:bk:v2:${sha16}` : `tp:bk:v2:${sha16}:${partLabel}`;

    const fd = new FormData();
    fd.append("chat_id", normalizedChatId);
    fd.append("disable_notification", "true");
    fd.append("caption", opaqueCaption);
    fd.append(
      "document",
      new Blob([sealedBytes], { type: "application/octet-stream" }),
      opaqueFilename
    );
    const tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
      method: "POST",
      signal: tpV1TimeoutSignal(20000),
      body: fd,
    });
    const tgData = await tgResp.json().catch(() => null);
    if (!tgResp.ok || !tgData?.ok) {
      return {
        ok: false,
        status: 502,
        error: "TELEGRAM_BACKUP_UPLOAD_FAILED",
        detail: tpV1RedactBotToken(String(tgData?.description || tgResp.status), botToken).slice(
          0,
          140
        ),
      };
    }
    uploadedFiles.push({
      filename: opaqueFilename,
      bytes: sealedBytes.byteLength,
      sha16,
      message_id: Number(tgData.result?.message_id || 0),
    });
  }

  const now = Date.now();
  if (kvBinding && typeof kvBinding.put === "function") {
    try {
      await kvBinding.put(
        "tp_tg_backup_cfg_v1",
        JSON.stringify({
          ...storedCfg,
          enabled: storedCfg.enabled !== false,
          backup_chat_id: storedCfg.backup_chat_id || normalizedChatId,
          last_backup_rev: catalogRev,
          last_backup_at: now,
          last_backup_parts: totalParts,
          last_backup_sha16: lastSha16,
        })
      );
    } catch {}
  }

  return {
    ok: true,
    encrypted: true,
    algorithm: "X25519-HKDF-SHA256-AES256GCM",
    parts: totalParts,
    rows_backed_up: totalRows,
    catalog_revision_id: catalogRev,
    uploaded_files: uploadedFiles,
    backed_up_at: now,
  };
}

async function tpV15MaybeCaptureAirlockPost(channelPost, env) {
  const rawChatId = tpV1NormalizeStorageChannelId(channelPost?.chat?.id);
  const msgId = Number(channelPost?.message_id || 0);
  if (!rawChatId || !Number.isInteger(msgId) || msgId <= 0) return false;

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) return false;

  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const chRow = await rawDb
    .prepare("SELECT channel_id FROM storage_channels WHERE channel_id = ?1 AND role = 'airlock' AND is_active = 1 LIMIT 1")
    .bind(rawChatId)
    .first();
  if (!chRow) return false;

  let ingestPubKey = String(env?.INGEST_X25519_PUBLIC_KEY || "").trim();
  if (!ingestPubKey) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const meta = await rawDb
      .prepare("SELECT ingest_pub_key FROM system_meta WHERE id = 1")
      .first();
    ingestPubKey = String(meta?.ingest_pub_key || "").trim();
  }
  if (!tpV1IsValidX25519PubKeyB64u(ingestPubKey)) {
    return false;
  }

  const doc = channelPost.document || null;
  const vid = channelPost.video || null;
  const fileObj = vid || doc || null;
  const fileName = String(fileObj?.file_name || "").trim();
  const isSubtitle = Boolean(doc && /\.(srt|vtt|ass|ssa)$/i.test(fileName));
  const msgKind = isSubtitle ? "subtitle" : fileObj ? "media" : "context";

  const metaPayload = {
    msg_kind: msgKind,
    chat_id: rawChatId,
    message_id: msgId,
    file_name: fileName,
    text_or_caption: String(channelPost.caption || channelPost.text || ""),
    entities: Array.isArray(channelPost.caption_entities || channelPost.entities)
      ? channelPost.caption_entities || channelPost.entities
      : [],
    width: Number(vid?.width || 0),
    height: Number(vid?.height || 0),
    duration: Number(vid?.duration || 0),
    mime_type: String(fileObj?.mime_type || ""),
    file_size: Number(fileObj?.file_size || 0),
    file_unique_id: String(fileObj?.file_unique_id || ""),
    has_photo: Array.isArray(channelPost.photo) && channelPost.photo.length > 0,
  };

  const sealedB64u = await tpV15SealAirlockPayload(ingestPubKey, metaPayload, rawChatId, msgId);
  const now = Date.now();
  const rowId = `air_${tpV1BytesToHex(crypto.getRandomValues(new Uint8Array(10)))}`;
  const initialStatus = msgKind === "media" ? "pending_clone" : "ready_for_match";

  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "INSERT INTO community_ingest_queue (id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 3, '[]', 0, '', ?7, ?8) ON CONFLICT(airlock_chat_id, airlock_msg_id) DO UPDATE SET sealed_meta_b64u = excluded.sealed_meta_b64u, updated_at = excluded.updated_at"
      )
      .bind(rowId, rawChatId, msgId, msgKind, sealedB64u, initialStatus, now, now),
  ]);
  return true;
}

/**
 * V1.5 Paced Airlock Replicator (CONTRACT §7.4):
 * - 0 sleep/setTimeout loops! Processes at most 1 pending_clone item per call (>= 3.5s pacing).
 * - Clones via Telegram copyMessage (caption: "", independent copy without forward header) into active storage channels.
 * - Deletes intermediate airlock message via deleteMessage and marks status = 'ready_for_match'.
 */
async function tpV15RunAirlockReplicationStep(rawDb, env, options = {}) {
  const now = Date.now();
  if (now < tpV15ReplicationFloodUntilMs) {
    return {
      processed: false,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: tpV15ReplicationFloodUntilMs - now,
    };
  }
  if (!options?.bypassPacing && tpV15LastReplicationAtMs > 0 && now - tpV15LastReplicationAtMs < TP_V15_REPLICATION_MIN_PACE_MS) {
    return { processed: false, reason: "PACING_COOLDOWN" };
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const item = await rawDb
    .prepare(
      "SELECT id, airlock_chat_id, airlock_msg_id, target_replicas, replicated_refs_json, fail_count FROM community_ingest_queue WHERE status = 'pending_clone' ORDER BY created_at ASC LIMIT 1"
    )
    .first();
  if (!item) {
    return { processed: false, reason: "QUEUE_EMPTY" };
  }

  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) {
    return { processed: false, reason: "BOT_TOKEN_MISSING", item_id: item.id };
  }

  const targetCount = Math.max(1, Math.min(3, Number(item.target_replicas || 3)));
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const chRes = await rawDb
    .prepare(
      "SELECT channel_id FROM storage_channels WHERE role = 'storage' AND is_active = 1 AND health_status = 'healthy' ORDER BY fail_count ASC, created_at ASC LIMIT ?1"
    )
    .bind(targetCount)
    .all();
  const targetChannels = [
    ...new Set(
      (chRes?.results || [])
        .map((r) => tpV1NormalizeStorageChannelId(r.channel_id))
        .filter(Boolean)
    ),
  ];
  if (targetChannels.length === 0) {
    return { processed: false, reason: "NO_ACTIVE_STORAGE_CHANNELS", item_id: item.id };
  }

  const replicas = [];
  const replicatedChannelIds = new Set();
  if (item.replicated_refs_json) {
    try {
      const parsedRefs = JSON.parse(String(item.replicated_refs_json));
      if (Array.isArray(parsedRefs)) {
        for (const ref of parsedRefs) {
          const normCh = tpV1NormalizeStorageChannelId(ref?.channel_id || "");
          const msgId = Number(ref?.bot_api_msg_id || 0);
          if (normCh && Number.isSafeInteger(msgId) && msgId > 0 && !replicatedChannelIds.has(normCh)) {
            replicatedChannelIds.add(normCh);
            replicas.push({
              channel_id: normCh,
              bot_api_msg_id: msgId,
              tg_uri: String(ref?.tg_uri || `tg://${normCh}/${msgId}`),
            });
          }
        }
      }
    } catch (parseErr) {
      console.warn(
        "[tpV15Airlock] Failed to parse replicated_refs_json:",
        item.id,
        tpV1RedactBotToken(String(parseErr?.message || parseErr), botToken)
      );
    }
  }

  tpV15LastReplicationAtMs = now;
  let lastErr = "";
  let hitFloodWait = false;
  for (const destCh of targetChannels) {
    if (replicatedChannelIds.has(destCh)) {
      continue;
    }
    try {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/copyMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: tpV1TimeoutSignal(12000),
        body: JSON.stringify({
          chat_id: destCh,
          from_chat_id: item.airlock_chat_id,
          message_id: Number(item.airlock_msg_id),
          caption: "",
        }),
      });
      const data = await resp.json().catch(() => null);
      const floodRes = await tpV15HandleTelegramFloodWait(resp, data);
      if (floodRes.isFlood) {
        hitFloodWait = true;
        lastErr = `FLOOD_WAIT (${Math.ceil(floodRes.retryAfterMs / 1000)}s)`;
        break;
      }
      if (resp.ok && data?.ok && data?.result?.message_id) {
        const copiedMsgId = Number(data.result.message_id);
        replicatedChannelIds.add(destCh);
        replicas.push({
          channel_id: destCh,
          bot_api_msg_id: copiedMsgId,
          tg_uri: `tg://${destCh}/${copiedMsgId}`,
        });
      } else {
        lastErr = tpV1RedactBotToken(
          String(data?.description || `HTTP_${resp.status}`),
          botToken
        ).slice(0, 160);
      }
    } catch (e) {
      lastErr = tpV1RedactBotToken(
        String(e?.message || e || "COPY_FAILED"),
        botToken
      ).slice(0, 160);
    }
  }

  if (hitFloodWait && replicas.length === 0) {
    return {
      processed: false,
      item_id: item.id,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: Math.max(0, tpV15ReplicationFloodUntilMs - Date.now()),
    };
  }

  const allTargetsReplicated =
    !hitFloodWait && targetChannels.every((ch) => replicatedChannelIds.has(ch));
  if (allTargetsReplicated && replicas.length >= targetChannels.length) {
    // Best-effort delete of intermediate airlock message only after every target channel succeeded
    try {
      const delRes = await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: tpV1TimeoutSignal(6000),
        body: JSON.stringify({
          chat_id: item.airlock_chat_id,
          message_id: Number(item.airlock_msg_id),
        }),
      });
      if (!delRes.ok) {
        console.warn("[tpV15Airlock] Best-effort deleteMessage non-OK:", delRes.status);
      }
    } catch (delErr) {
      console.warn(
        "[tpV15Airlock] Best-effort deleteMessage failed:",
        tpV1RedactBotToken(delErr?.message || String(delErr), botToken)
      );
    }
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE community_ingest_queue SET status = 'ready_for_match', replicated_refs_json = ?1, last_error = '', updated_at = ?2 WHERE id = ?3"
        )
        .bind(JSON.stringify(replicas), Date.now(), item.id),
    ]);
    return { processed: true, item_id: item.id, status: "ready_for_match", replicas };
  }

  if (replicas.length > 0) {
    const partialErr = lastErr || "INCOMPLETE_REPLICATION";
    if (hitFloodWait) {
      const keepFails = Number(item.fail_count || 0);
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "UPDATE community_ingest_queue SET status = 'pending_clone', replicated_refs_json = ?1, last_error = ?2, updated_at = ?3 WHERE id = ?4"
          )
          .bind(JSON.stringify(replicas), partialErr, Date.now(), item.id),
      ]);
      return {
        processed: false,
        item_id: item.id,
        status: "pending_clone",
        fail_count: keepFails,
        partial: true,
        reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
        retry_after_ms: Math.max(0, tpV15ReplicationFloodUntilMs - Date.now()),
        replicas,
        error: partialErr,
      };
    }
    const nextFails = Number(item.fail_count || 0) + 1;
    const nextStatus = nextFails >= 5 ? "failed" : "pending_clone";
    await d1BatchChunked(rawDb, [
      rawDb
        .prepare(
          "UPDATE community_ingest_queue SET status = ?1, replicated_refs_json = ?2, fail_count = ?3, last_error = ?4, updated_at = ?5 WHERE id = ?6"
        )
        .bind(nextStatus, JSON.stringify(replicas), nextFails, partialErr, Date.now(), item.id),
    ]);
    return {
      processed: false,
      item_id: item.id,
      status: nextStatus,
      fail_count: nextFails,
      partial: true,
      replicas,
      error: partialErr,
    };
  }

  const nextFails = Number(item.fail_count || 0) + 1;
  const nextStatus = nextFails >= 5 ? "failed" : "pending_clone";
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "UPDATE community_ingest_queue SET status = ?1, fail_count = ?2, last_error = ?3, updated_at = ?4 WHERE id = ?5"
      )
      .bind(nextStatus, nextFails, lastErr, Date.now(), item.id),
  ]);
  return { processed: false, item_id: item.id, status: nextStatus, fail_count: nextFails, error: lastErr };
}

async function tpV15EncryptBotTokenAtRest(env, botId, rawToken) {
  const ikm = tpV1Utf8Bytes(tpV1GetUserIdPepper(env));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const hkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: tpV1Utf8Bytes("v1.5|bot-token|" + botId) },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const ctBuf = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: tpV1Utf8Bytes("v1.5|bot-token|" + botId) },
      aesKey,
      tpV1Utf8Bytes(rawToken)
    )
  );
  const out = new Uint8Array(1 + 16 + 12 + ctBuf.byteLength);
  out[0] = 0x02;
  out.set(salt, 1);
  out.set(iv, 17);
  out.set(ctBuf, 29);
  return tpV1BytesToB64u(out);
}

async function tpV15DecryptBotTokenAtRest(env, botId, encryptedTokenB64u) {
  const cleanB64u = String(encryptedTokenB64u || "").trim();
  const cleanBotId = String(botId || "").trim();
  if (!cleanB64u || !cleanBotId) {
    throw new Error("INVALID_ENCRYPTED_BOT_TOKEN");
  }
  const raw = tpV1B64uToBytes(cleanB64u);
  if (!(raw instanceof Uint8Array) || raw.byteLength <= 1 + 16 + 12 + 16 || raw[0] !== 0x02) {
    throw new Error("INVALID_ENCRYPTED_BOT_TOKEN_ENVELOPE");
  }
  const salt = raw.subarray(1, 17);
  const iv = raw.subarray(17, 29);
  const ct = raw.subarray(29);
  const ikm = tpV1Utf8Bytes(tpV1GetUserIdPepper(env));
  const hkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
  const infoAad = tpV1Utf8Bytes("v1.5|bot-token|" + cleanBotId);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: infoAad },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  const ptBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: infoAad },
    aesKey,
    ct
  );
  return new TextDecoder().decode(new Uint8Array(ptBuf)).trim();
}

/**
 * V1.5 (4.4) Federated Bot-to-Bot Mesh Envelope Verifier (CONTRACT §7.3):
 * Format: "TPMESH1.<seq>.<ts_sec>.<nonce>.<sha256_hex>.<ed25519_sig_b64u>"
 * Checks timestamp skew (±120s), verifies Ed25519 against ADMIN_ED25519_PUBLIC_KEY,
 * and consumes nonce atomically in admin_nonces to prevent replay loops.
 */
async function tpV15VerifyTpMeshEnvelope(rawText, env, rawDb, options = {}) {
  const parts = String(rawText || "").trim().split(/\s+/)[0].split(".");
  if (parts.length !== 6 || parts[0] !== "TPMESH1") {
    return { ok: false, error: "INVALID_TPMESH_FORMAT" };
  }
  const seq = Number(parts[1]);
  const tsSec = Number(parts[2]);
  const nonce = String(parts[3] || "").trim();
  const shaHex = String(parts[4] || "").trim().toLowerCase();
  const sigB64u = String(parts[5] || "").trim();
  if (!Number.isInteger(seq) || seq <= 0 || !Number.isInteger(tsSec)) {
    return { ok: false, error: "INVALID_TPMESH_NUMBERS" };
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(shaHex)) {
    return { ok: false, error: "INVALID_TPMESH_NONCE_OR_HASH" };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsSec) > 120) {
    return { ok: false, error: "TPMESH_TIMESTAMP_EXPIRED" };
  }
  const adminPub = tpV1NormalizeAdminPubKeyB64u(
    env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
  );
  if (!adminPub) return { ok: false, error: "ADMIN_PUBLIC_KEY_MISSING" };

  const signingInput = `TPMESH1.${seq}.${tsSec}.${nonce}.${shaHex}`;
  const sigValid =
    typeof tpV14VerifyEd25519StrictB64u === "function"
      ? await tpV14VerifyEd25519StrictB64u(adminPub, signingInput, sigB64u)
      : false;
  if (!sigValid) {
    return { ok: false, error: "TPMESH_SIGNATURE_INVALID" };
  }
  const nonceKey = `mesh_${nonce}`;
  const nowMs = Date.now();
  const deferNonceConsume = Boolean(options?.deferNonceConsume);
  if (deferNonceConsume) {
    // Atomic in-flight lease prevents parallel webhook double-ingest races while allowing
    // clean retries if download, SHA-256, validation, or D1 batch fails (or lease expires after 30s).
    const claimBytes = new Uint8Array(12);
    crypto.getRandomValues(claimBytes);
    const claimTag = `tpmesh_inflight:${tpV1BytesToHex(claimBytes)}`;
    const leaseUntilMs = nowMs + 60000;
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const claimRes = await rawDb
      .prepare(
        "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(nonce) DO UPDATE SET admin_user_hash = excluded.admin_user_hash, expires_at = excluded.expires_at, created_at = excluded.created_at WHERE admin_nonces.admin_user_hash LIKE 'tpmesh_inflight:%' AND admin_nonces.expires_at <= ?4"
      )
      .bind(nonceKey, claimTag, leaseUntilMs, nowMs)
      .run();
    const claimedChanges = Number(claimRes?.meta?.changes ?? 0);
    if (claimedChanges !== 1) {
      return { ok: false, error: "TPMESH_NONCE_REPLAYED" };
    }
    return {
      ok: true,
      seq,
      ts_sec: tsSec,
      sha256: shaHex,
      nonce_key: nonceKey,
      nonce_deferred: true,
      nonce_claim_tag: claimTag,
    };
  }
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'tpmesh', ?2, ?3)"
      )
      .bind(nonceKey, nowMs + 180000, nowMs)
      .run();
  } catch (err) {
    if (tpV1IsD1DailyWriteLimitError(err)) throw err;
    if (tpV1IsD1UniqueConstraintError(err)) {
      return { ok: false, error: "TPMESH_NONCE_REPLAYED" };
    }
    throw err;
  }
  return { ok: true, seq, ts_sec: tsSec, sha256: shaHex, nonce_key: nonceKey, nonce_deferred: false };
}

/**
 * V1.5 (4.4) Smart Round-Robin Delivery-Bot Selector with 429 flood_until bypass.
 */
async function tpV15SelectHealthyDeliveryBot(rawDb, channelId, excludeBotUsername = "") {
  const normCh = tpV1NormalizeStorageChannelId(channelId);
  const excl = tpV1NormalizeBotUsername(excludeBotUsername);
  const now = Date.now();
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const res = await rawDb
    .prepare(
      "SELECT bot_id, bot_username, zone, mode, peer_origin, accessible_channels_json, flood_until, last_used_at FROM delivery_bots WHERE is_active = 1 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = '' AND health_status = 'healthy' AND flood_until < ?1 ORDER BY last_used_at ASC, fail_count ASC LIMIT 20"
    )
    .bind(now)
    .all();
  for (const row of res?.results || []) {
    const uname = tpV1NormalizeBotUsername(row.bot_username || "");
    if (excl && uname === excl) continue;
    let allowed = true;
    if (normCh) {
      try {
        const arr = JSON.parse(String(row.accessible_channels_json || "[]"));
        if (!Array.isArray(arr)) {
          console.warn(
            "[tpV15SelectHealthyDeliveryBot] non-array accessible_channels_json for bot:",
            String(row.bot_id || "")
          );
          allowed = false;
        } else if (arr.length > 0) {
          allowed = arr.some((c) => tpV1NormalizeStorageChannelId(c) === normCh);
        }
      } catch (err) {
        console.warn(
          "[tpV15SelectHealthyDeliveryBot] malformed accessible_channels_json for bot:",
          String(row.bot_id || ""),
          String(err?.message || err || "")
        );
        allowed = false;
      }
    }
    if (!allowed) continue;
    if (now - Number(row.last_used_at || 0) > TP_V1_LAST_USED_THROTTLE_MS) {
      try {
        await d1BatchChunked(rawDb, [
          rawDb
            .prepare(
              "UPDATE delivery_bots SET last_used_at = ?1, updated_at = ?2 WHERE bot_id = ?3 AND COALESCE(last_used_at, 0) < ?4"
            )
            .bind(now, now, row.bot_id, now - TP_V1_LAST_USED_THROTTLE_MS),
        ]);
      } catch (err) {
        console.warn(
          "[tpV15SelectHealthyDeliveryBot] non-fatal last_used_at update failed:",
          String(row.bot_id || ""),
          String(err?.message || err || "")
        );
      }
    }
    return {
      bot_id: String(row.bot_id),
      bot_username: uname,
      zone: String(row.zone || "eu-central"),
      mode: String(row.mode || "delivery"),
      peer_origin: String(row.peer_origin || ""),
    };
  }
  return null;
}

async function tpV15IngestTpMeshDocument(env, rawDb, docObj, meshMeta) {
  let nonceCommitted = false;
  try {
    const fileId = String(docObj?.file_id || "").trim();
    const declaredSize = Number(docObj?.file_size || 0);
    if (!fileId || (declaredSize > 0 && declaredSize > 131072)) {
      return { ingested: false, reason: "INVALID_DOCUMENT_SIZE_OR_ID" };
    }
    const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
    if (!botToken) {
      return { ingested: false, reason: "BOT_TOKEN_MISSING" };
    }
    const fetchSignal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(8000) : undefined;
    const gfRes = await fetch(
      `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { method: "GET", ...(fetchSignal ? { signal: fetchSignal } : {}) }
    );
    const gfData = await gfRes.json().catch(() => null);
    const filePath = String(gfData?.result?.file_path || "").trim();
    if (!gfRes.ok || !gfData?.ok || !filePath) {
      return { ingested: false, reason: "GET_FILE_FAILED" };
    }
    const dlSignal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(8000) : undefined;
    const dlRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, {
      method: "GET",
      ...(dlSignal ? { signal: dlSignal } : {}),
    });
    if (!dlRes.ok) {
      return { ingested: false, reason: `DOWNLOAD_HTTP_${dlRes.status}` };
    }
    const TPMESH_MAX_BYTES = 131072;
    let rawBytes;
    if (dlRes.body && typeof dlRes.body.getReader === "function") {
      const reader = dlRes.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > TPMESH_MAX_BYTES) {
            await reader.cancel().catch(() => {});
            return { ingested: false, reason: "PAYLOAD_SIZE_OUT_OF_RANGE" };
          }
          chunks.push(value);
        }
      }
      rawBytes = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        rawBytes.set(c, off);
        off += c.byteLength;
      }
    } else {
      rawBytes = new Uint8Array(await dlRes.arrayBuffer());
    }
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > TPMESH_MAX_BYTES) {
      return { ingested: false, reason: "PAYLOAD_SIZE_OUT_OF_RANGE" };
    }
    const actualShaHex = tpV1BytesToHex(
      new Uint8Array(await crypto.subtle.digest("SHA-256", rawBytes))
    );
    if (!tpV1TimingSafeEqualStr(actualShaHex, String(meshMeta?.sha256 || "").toLowerCase())) {
      return { ingested: false, reason: "SHA256_MISMATCH" };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(new TextDecoder().decode(rawBytes));
    } catch {
      return { ingested: false, reason: "INVALID_JSON_PAYLOAD" };
    }
    if (!parsed || typeof parsed !== "object") {
      return { ingested: false, reason: "INVALID_PAYLOAD_OBJECT" };
    }
    if (
      (parsed.catalog_rows !== undefined && !Array.isArray(parsed.catalog_rows)) ||
      (parsed.sources_rows !== undefined && !Array.isArray(parsed.sources_rows))
    ) {
      return { ingested: false, reason: "INVALID_ROWS_ARRAY" };
    }

    const now = Date.now();
    const rawHeadRev = parsed.head_revision === undefined || parsed.head_revision === null ? 0 : Number(parsed.head_revision);
    if (!Number.isSafeInteger(rawHeadRev) || rawHeadRev < 0) {
      return { ingested: false, reason: "INVALID_HEAD_REVISION" };
    }
    let maxRev = rawHeadRev;

    const rawCatRows = Array.isArray(parsed.catalog_rows) ? parsed.catalog_rows : [];
    const rawSrcRows = Array.isArray(parsed.sources_rows) ? parsed.sources_rows : [];
    // Cloudflare Free Tier <= 50 subrequests/request & single atomic D1 batch (<= 50 statements):
    // Keep total rows <= 430 (<= 48 multi-row INSERTs + UPDATE system_meta + UPDATE admin_nonces <= 50).
    const TP_V15_TPMESH_MAX_TOTAL_ROWS = 600;
    if (rawCatRows.length + rawSrcRows.length > TP_V15_TPMESH_MAX_TOTAL_ROWS) {
      return {
        ingested: false,
        reason: "TPMESH_ROW_LIMIT_EXCEEDED",
        total_rows: rawCatRows.length + rawSrcRows.length,
        max_rows: TP_V15_TPMESH_MAX_TOTAL_ROWS,
      };
    }

    const parseStrictBoolFlag = (v) => {
      if (v === undefined || v === null || v === 0 || v === false) return 0;
      if (v === 1 || v === true) return 1;
      return -1;
    };
    const parseSafeNonNegInt = (v, fallback = 0) => {
      if (v === undefined || v === null || v === "") return fallback;
      const n = Number(v);
      return Number.isSafeInteger(n) && n >= 0 ? n : -1;
    };

    // Strict fail-closed validation of ALL rows BEFORE any D1 write or nonce commit (no silent `continue` skips!)
    const validCatRows = [];
    for (let i = 0; i < rawCatRows.length; i++) {
      const row = rawCatRows[i];
      if (!row || typeof row !== "object") {
        return { ingested: false, reason: "INVALID_CATALOG_ROW", row_index: i };
      }
      const mediaId = String(row.media_id || "").trim();
      const tmdbId = parseSafeNonNegInt(row.tmdb_id, 0);
      const mediaType = String(row.media_type || "").trim();
      const revId = parseSafeNonNegInt(row.revision_id, 0);
      const keyVer = parseSafeNonNegInt(row.key_version, 1);
      const isDel = parseStrictBoolFlag(row.is_deleted);
      const delAt = parseSafeNonNegInt(row.deleted_at, 0);
      const encMeta = String(row.encrypted_meta_b64u || "").trim();
      const updAt = parseSafeNonNegInt(row.updated_at, now);
      if (
        !tpV1IsValidSafeId(mediaId) ||
        tmdbId <= 0 ||
        (mediaType !== "movie" && mediaType !== "tv") ||
        revId <= 0 ||
        keyVer < 1 ||
        isDel < 0 ||
        delAt < 0 ||
        updAt < 0
      ) {
        return { ingested: false, reason: "INVALID_CATALOG_ROW", row_index: i };
      }
      if (isDel === 1 && encMeta.length > 0) {
        return { ingested: false, reason: "INVALID_CATALOG_ROW", row_index: i };
      }
      if (
        !isDel &&
        (typeof tpV14IsValidGcmEnvelopeB64u !== "function" ||
          !tpV14IsValidGcmEnvelopeB64u(encMeta, 1024, false))
      ) {
        return { ingested: false, reason: "INVALID_CATALOG_ROW", row_index: i };
      }
      if (revId > maxRev) maxRev = revId;
      validCatRows.push([mediaId, tmdbId, mediaType, revId, keyVer, isDel, delAt, encMeta, updAt]);
    }

    const validSrcRows = [];
    for (let i = 0; i < rawSrcRows.length; i++) {
      const row = rawSrcRows[i];
      if (!row || typeof row !== "object") {
        return { ingested: false, reason: "INVALID_SOURCE_ROW", row_index: i };
      }
      const mediaId = String(row.media_id || "").trim();
      const tmdbId = parseSafeNonNegInt(row.tmdb_id, 0);
      const season = parseSafeNonNegInt(row.season, 0);
      const episode = parseSafeNonNegInt(row.episode, 0);
      const revId = parseSafeNonNegInt(row.revision_id, 0);
      const keyVer = parseSafeNonNegInt(row.key_version, 1);
      const isDel = parseStrictBoolFlag(row.is_deleted);
      const delAt = parseSafeNonNegInt(row.deleted_at, 0);
      const encSources = String(row.encrypted_sources_b64u || "").trim();
      const updAt = parseSafeNonNegInt(row.updated_at, now);
      if (
        !tpV1IsValidSafeId(mediaId) ||
        tmdbId <= 0 ||
        season < 0 ||
        episode < 0 ||
        revId <= 0 ||
        keyVer < 1 ||
        isDel < 0 ||
        delAt < 0 ||
        updAt < 0
      ) {
        return { ingested: false, reason: "INVALID_SOURCE_ROW", row_index: i };
      }
      if (isDel === 1 && encSources.length > 0) {
        return { ingested: false, reason: "INVALID_SOURCE_ROW", row_index: i };
      }
      if (
        !isDel &&
        (typeof tpV14IsValidGcmEnvelopeB64u !== "function" ||
          !tpV14IsValidGcmEnvelopeB64u(encSources, 1024, false))
      ) {
        return { ingested: false, reason: "INVALID_SOURCE_ROW", row_index: i };
      }
      if (revId > maxRev) maxRev = revId;
      validSrcRows.push([
        mediaId,
        tmdbId,
        season,
        episode,
        revId,
        keyVer,
        isDel,
        delAt,
        encSources,
        updAt,
      ]);
    }

    const stmts = [];
    // Multi-row INSERT for media_catalog: 9 cols * 10 rows = 90 params (<= D1 100-param limit)
    const CAT_ROWS_PER_STMT = 10;
    for (let i = 0; i < validCatRows.length; i += CAT_ROWS_PER_STMT) {
      const slice = validCatRows.slice(i, i + CAT_ROWS_PER_STMT);
      const placeholders = [];
      const bindings = [];
      for (let r = 0; r < slice.length; r++) {
        const base = r * 9;
        placeholders.push(
          `(?${base + 1}, ?${base + 2}, ?${base + 3}, ?${base + 4}, ?${base + 5}, ?${base + 6}, ?${base + 7}, ?${base + 8}, ?${base + 9})`
        );
        bindings.push(...slice[r]);
      }
      stmts.push(
        rawDb
          .prepare(
            `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at) VALUES ${placeholders.join(", ")} ON CONFLICT(media_id) DO UPDATE SET tmdb_id = excluded.tmdb_id, media_type = excluded.media_type, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at WHERE excluded.revision_id >= media_catalog.revision_id ON CONFLICT(tmdb_id, media_type) DO UPDATE SET media_id = excluded.media_id, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at WHERE excluded.revision_id >= media_catalog.revision_id`
          )
          .bind(...bindings)
      );
    }

    // Multi-row INSERT for media_sources: 10 cols * 9 rows = 90 params (<= D1 100-param limit)
    const SRC_ROWS_PER_STMT = 9;
    for (let i = 0; i < validSrcRows.length; i += SRC_ROWS_PER_STMT) {
      const slice = validSrcRows.slice(i, i + SRC_ROWS_PER_STMT);
      const placeholders = [];
      const bindings = [];
      for (let r = 0; r < slice.length; r++) {
        const base = r * 10;
        placeholders.push(
          `(?${base + 1}, ?${base + 2}, ?${base + 3}, ?${base + 4}, ?${base + 5}, ?${base + 6}, ?${base + 7}, ?${base + 8}, ?${base + 9}, ?${base + 10})`
        );
        bindings.push(...slice[r]);
      }
      stmts.push(
        rawDb
          .prepare(
            `INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at) VALUES ${placeholders.join(", ")} ON CONFLICT(media_id, season, episode) DO UPDATE SET tmdb_id = excluded.tmdb_id, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_sources_b64u = excluded.encrypted_sources_b64u, updated_at = excluded.updated_at WHERE excluded.revision_id >= media_sources.revision_id`
          )
          .bind(...bindings)
      );
    }

    if (maxRev > 0) {
      stmts.push(
        rawDb
          .prepare(
            "UPDATE system_meta SET catalog_revision_id = MAX(catalog_revision_id, ?1), updated_at = ?2 WHERE id = 1"
          )
          .bind(maxRev, now)
      );
    }

    const hasClaimLease = Boolean(
      meshMeta?.nonce_deferred && meshMeta?.nonce_key && meshMeta?.nonce_claim_tag
    );
    const hasLegacyDeferredNonce = Boolean(
      meshMeta?.nonce_deferred && meshMeta?.nonce_key && !meshMeta?.nonce_claim_tag
    );
    if (hasClaimLease) {
      const consumeNow = Date.now();
      stmts.push(
        rawDb
          .prepare(
            "UPDATE admin_nonces SET admin_user_hash = 'tpmesh', expires_at = ?2 WHERE nonce = ?1 AND admin_user_hash = ?3"
          )
          .bind(String(meshMeta.nonce_key), consumeNow + 180000, String(meshMeta.nonce_claim_tag))
      );
    } else if (hasLegacyDeferredNonce) {
      const consumeNow = Date.now();
      stmts.push(
        rawDb
          .prepare(
            "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'tpmesh', ?2, ?3)"
          )
          .bind(String(meshMeta.nonce_key), consumeNow + 180000, consumeNow)
      );
    }

    if (stmts.length > 50) {
      return {
        ingested: false,
        reason: "TPMESH_BATCH_LIMIT_EXCEEDED",
        statements: stmts.length,
        max_statements: 50,
      };
    }

    if (stmts.length > 0) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const batchResults = await rawDb.batch(stmts);
        if (hasClaimLease) {
          const nonceRes = batchResults[batchResults.length - 1];
          if (Number(nonceRes?.meta?.changes ?? 0) !== 1) {
            return { ingested: false, reason: "TPMESH_NONCE_REPLAYED" };
          }
        }
      } catch (err) {
        if (tpV1IsD1DailyWriteLimitError(err)) throw err;
        if (hasLegacyDeferredNonce && tpV1IsD1UniqueConstraintError(err)) {
          return { ingested: false, reason: "TPMESH_NONCE_REPLAYED" };
        }
        throw err;
      }
    }
    nonceCommitted = true;
    return {
      ingested: true,
      reason: "OK",
      applied: validCatRows.length + validSrcRows.length,
      statements: stmts.length,
      max_revision: maxRev,
    };
  } finally {
    if (!nonceCommitted && meshMeta?.nonce_deferred && meshMeta?.nonce_key && meshMeta?.nonce_claim_tag) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare("DELETE FROM admin_nonces WHERE nonce = ?1 AND admin_user_hash = ?2")
          .bind(String(meshMeta.nonce_key), String(meshMeta.nonce_claim_tag))
          .run();
      } catch (_releaseErr) {}
    }
  }
}

async function tpV15RunSelfHealReplicationStep(rawDb, env, options = {}) {
  const now = Date.now();
  if (now < tpV15ReplicationFloodUntilMs) {
    return {
      processed: false,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: tpV15ReplicationFloodUntilMs - now,
    };
  }
  if (!options?.bypassPacing && tpV15LastReplicationAtMs > 0 && now - tpV15LastReplicationAtMs < TP_V15_REPLICATION_MIN_PACE_MS) {
    return { processed: false, reason: "PACING_COOLDOWN" };
  }
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const job = await rawDb
    .prepare(
      "SELECT job_id, source_channel_id, source_msg_id, target_channel_id, media_id, fail_count FROM replication_jobs WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1"
    )
    .first();
  if (!job) {
    return { processed: false, reason: "NO_PENDING_REPLICATION_JOBS" };
  }

  const botToken = String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "").trim();
  if (!botToken) {
    return { processed: false, reason: "BOT_TOKEN_MISSING", job_id: job.job_id };
  }

  tpV15LastReplicationAtMs = now;
  let lastErr = "";
  let newMsgId = 0;
  let hitFloodWait = false;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/copyMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: tpV1TimeoutSignal(12000),
      body: JSON.stringify({
        chat_id: job.target_channel_id,
        from_chat_id: job.source_channel_id,
        message_id: Number(job.source_msg_id),
        caption: "",
      }),
    });
    const data = await resp.json().catch(() => null);
    const floodRes = await tpV15HandleTelegramFloodWait(resp, data);
    if (floodRes.isFlood) {
      hitFloodWait = true;
      lastErr = `FLOOD_WAIT (${Math.ceil(floodRes.retryAfterMs / 1000)}s)`;
    } else if (resp.ok && data?.ok && data?.result?.message_id) {
      newMsgId = Number(data.result.message_id);
    } else {
      lastErr = tpV1RedactBotToken(
        String(data?.description || `HTTP_${resp.status}`),
        botToken
      ).slice(0, 160);
    }
  } catch (e) {
    lastErr = tpV1RedactBotToken(
      String(e?.message || "COPY_FAILED"),
      botToken
    ).slice(0, 160);
  }

  if (hitFloodWait) {
    return {
      processed: false,
      job_id: job.job_id,
      reason: "TELEGRAM_FLOOD_WAIT_ACTIVE",
      retry_after_ms: Math.max(0, tpV15ReplicationFloodUntilMs - Date.now()),
    };
  }

  if (newMsgId > 0) {
    const doneAt = Date.now();
    try {
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "UPDATE replication_jobs SET status = 'done', replicated_msg_id = ?1, last_error = '', updated_at = ?2 WHERE job_id = ?3"
          )
          .bind(newMsgId, doneAt, job.job_id),
      ]);
    } catch (persistErr) {
      const errMsg = String(persistErr?.message || persistErr?.cause?.message || persistErr || "");
      if (!/no such column|has no column named/i.test(errMsg)) {
        throw persistErr;
      }
      console.warn(
        "[tpV15SelfHeal] replication_jobs.replicated_msg_id missing; persisting marker in last_error:",
        job.job_id
      );
      await d1BatchChunked(rawDb, [
        rawDb
          .prepare(
            "UPDATE replication_jobs SET status = 'done', last_error = ?1, updated_at = ?2 WHERE job_id = ?3"
          )
          .bind(`replicated_msg_id:${newMsgId}`, doneAt, job.job_id),
      ]);
    }
    return {
      processed: true,
      job_id: job.job_id,
      status: "done",
      target_channel_id: job.target_channel_id,
      replicated_msg_id: newMsgId,
    };
  }

  const nextFails = Number(job.fail_count || 0) + 1;
  const nextStatus = nextFails >= 5 ? "failed" : "pending";
  await d1BatchChunked(rawDb, [
    rawDb
      .prepare("UPDATE replication_jobs SET status = ?1, fail_count = ?2, last_error = ?3, updated_at = ?4 WHERE job_id = ?5")
      .bind(nextStatus, nextFails, lastErr, Date.now(), job.job_id),
  ]);
  return {
    processed: false,
    job_id: job.job_id,
    status: nextStatus,
    fail_count: nextFails,
    error: lastErr,
  };
}

async function tpV2RedeemInviteToken(rawDb, env, rawParam, tgUserId) {
  const cleanTgId = String(tgUserId || "").trim();
  if (!/^\d{1,20}$/.test(cleanTgId)) {
    return { ok: false, reason: "INVALID_TG_ID" };
  }
  const userHash = await tpV1ComputeUserHash(env, cleanTgId);
  // Already-active users silently ignore spent/revoked/expired invite links (0 writes to invite_tokens).
  // Revoked or shadow-quarantined users are rejected immediately without consuming invite uses.
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const existingUser = await rawDb
    .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1")
    .bind(userHash)
    .first();
  if (existingUser) {
    if (existingUser.status === "active") {
      return { ok: true, already_active: true, user_hash: userHash };
    }
    return { ok: false, reason: "USER_REVOKED_OR_RESTRICTED", user_hash: userHash };
  }
  const token = String(rawParam || "").trim();
  if (!/^inv_[A-Za-z0-9_-]{32}$/.test(token)) {
    return { ok: false, reason: "INVALID_INVITE_FORMAT" };
  }
  const tokenHash = await tpV1Sha256Hex(token);
  const now = Date.now();
  const batchRes = await d1BatchChunked(rawDb, [
    rawDb
      .prepare(
        "UPDATE invite_tokens SET used_count = used_count + 1 WHERE token_hash = ?1 AND is_revoked = 0 AND expires_at > ?2 AND used_count < max_uses AND NOT EXISTS (SELECT 1 FROM allowed_users WHERE user_hash = ?3)"
      )
      .bind(tokenHash, now, userHash),
    rawDb
      .prepare(
        "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) SELECT ?1, 'member', 'active', ?2, ?2 WHERE changes() = 1 AND EXISTS (SELECT 1 FROM invite_tokens WHERE token_hash = ?3 AND is_revoked = 0 AND expires_at > ?2 AND used_count > 0 AND used_count <= max_uses) ON CONFLICT(user_hash) DO NOTHING"
      )
      .bind(userHash, now, tokenHash),
  ]);
  const updRes = Array.isArray(batchRes) ? batchRes[0] : null;
  if (Number(updRes?.meta?.changes || 0) !== 1) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const recheckUser = await rawDb
      .prepare("SELECT status FROM allowed_users WHERE user_hash = ?1")
      .bind(userHash)
      .first();
    if (recheckUser) {
      if (recheckUser.status === "active") {
        return { ok: true, already_active: true, user_hash: userHash };
      }
      return { ok: false, reason: "USER_REVOKED_OR_RESTRICTED", user_hash: userHash };
    }
    return { ok: false, reason: "INVITE_EXHAUSTED_OR_REVOKED" };
  }
  return { ok: true, user_hash: userHash, token_hash: tokenHash };
}

async function runTeleportV1ScheduledTick(event, env, ctx, prefetchedReplProbe = null) {
  void ctx;
  let rawDb = null;
  try {
    rawDb = await tpV1GetReadyDb(env);
  } catch (err) {
    console.warn("[tpV1Scheduled] DB unavailable during scheduled tick:", err?.message || err);
    return;
  }
  if (!rawDb) return;

  // 1. V1.5 Paced Airlock + Self-Heal Replication (at most 1 step per cron tick, 0 sleep, reuses prefetched probe for 0 extra D1 reads when idle)
  const replNow = Date.now();
  const replInCooldown =
    replNow < tpV15ReplicationFloodUntilMs ||
    (tpV15LastReplicationAtMs > 0 && replNow - tpV15LastReplicationAtMs < TP_V15_REPLICATION_MIN_PACE_MS);
  if (!replInCooldown) {
    try {
      let hasAirlock = true;
      let hasSelfHeal = true;
      if (prefetchedReplProbe && typeof prefetchedReplProbe === "object") {
        hasAirlock = Boolean(prefetchedReplProbe.hasAirlock);
        hasSelfHeal = Boolean(prefetchedReplProbe.hasSelfHeal);
      } else {
        try {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          const qProbe = await rawDb
            .prepare(
              "SELECT EXISTS(SELECT 1 FROM community_ingest_queue WHERE status = 'pending_clone') AS has_airlock, EXISTS(SELECT 1 FROM replication_jobs WHERE status = 'pending') AS has_selfheal"
            )
            .first();
          if (qProbe) {
            hasAirlock = Number(qProbe.has_airlock || 0) === 1;
            hasSelfHeal = Number(qProbe.has_selfheal || 0) === 1;
          }
        } catch (probeErr) {
          // Fallback to individual step queries if a minimal schema omits one of the queue tables
          void probeErr;
        }
      }

      if (hasAirlock) {
        const airlockRes = await tpV15RunAirlockReplicationStep(rawDb, env);
        if (!airlockRes?.processed && airlockRes?.reason === "QUEUE_EMPTY" && hasSelfHeal) {
          await tpV15RunSelfHealReplicationStep(rawDb, env);
        }
      } else if (hasSelfHeal) {
        await tpV15RunSelfHealReplicationStep(rawDb, env);
      }
    } catch (err) {
      console.warn(
        "[tpV1Scheduled] Replication step failed:",
        tpV1RedactBotToken(
          err?.message || String(err),
          String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "")
        )
      );
    }
  }

  // 1b. Budgeted VIP Availability Bot Alerts (Free-Tier safe: reuses prefetched cron probe -> 0 extra D1 reads when idle)
  if (typeof tpV20DrainDueBotVipAlerts === "function") {
    try {
      const prefetchedHasDueAlerts =
        prefetchedReplProbe && typeof prefetchedReplProbe.hasDueVipAlerts === "boolean"
          ? prefetchedReplProbe.hasDueVipAlerts
          : null;
      await tpV20DrainDueBotVipAlerts(env, rawDb, replNow, 6, prefetchedHasDueAlerts);
    } catch (alertCronErr) {
      console.warn(
        "[tpV1Scheduled] VIP watch alerts drain skipped:",
        tpV1RedactBotToken(
          alertCronErr?.message || String(alertCronErr),
          String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "")
        )
      );
    }
  }

  // 2. Daily D1 hygiene cleanup + optional Zero-Knowledge Telegram D1 Backup
  //    (strictly 0 D1 writes/reads outside 03:00-03:09 UTC window or when unchanged!)
  const now = Number(event?.scheduledTime) > 0 ? Number(event.scheduledTime) : Date.now();
  const forceCleanup = Boolean(event?.forceCleanup);
  const forceTelegramBackup = Boolean(event?.forceTelegramBackup);
  const tickDate = new Date(now);
  const isDailyCleanupWindow =
    forceCleanup || forceTelegramBackup || (tickDate.getUTCHours() === 3 && tickDate.getUTCMinutes() < 10);
  if (!isDailyCleanupWindow) {
    return;
  }

  // 2a. Optional Zero-Knowledge X25519 D1 Backup to Telegram (0 D1 reads/writes if disabled or unchanged!)
  if (typeof tpV15RunTelegramZeroKnowledgeBackup === "function") {
    try {
      const kvBinding =
        env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function" ? env.MOVIE_SAVED : null;
      if (kvBinding) {
        const rawBkCfg = await kvBinding.get("tp_tg_backup_cfg_v1");
        if (rawBkCfg) {
          const bkCfg = JSON.parse(rawBkCfg);
          if (bkCfg && bkCfg.enabled && (bkCfg.cron_enabled || forceTelegramBackup)) {
            const lastBkAt = Number(bkCfg.last_backup_at || 0);
            const lastBkRev = Number(bkCfg.last_backup_rev || 0);
            const kvHead =
              typeof tpV1ReadCatalogHeadZeroD1 === "function"
                ? await tpV1ReadCatalogHeadZeroD1(env, null)
                : null;
            const currentKvRev = Number(kvHead?.catalog_head_rev || 0);
            const recentlyBackedUp = lastBkAt > 0 && now - lastBkAt < TP_V1_CLEANUP_INTERVAL_MS;
            const revUnchanged = currentKvRev > 0 && currentKvRev <= lastBkRev;
            if (forceTelegramBackup || (!recentlyBackedUp && !revUnchanged)) {
              await tpV15RunTelegramZeroKnowledgeBackup(
                rawDb,
                env,
                TP_V15_DEFAULT_BACKUP_TABLES,
                { force: forceTelegramBackup }
              );
            }
          }
        }
      }
    } catch (bkCronErr) {
      console.warn(
        "[tpV1Scheduled] Zero-Knowledge Telegram backup skipped:",
        tpV1RedactBotToken(
          bkCronErr?.message || String(bkCronErr),
          String(env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || "")
        )
      );
    }
  }

  if (!forceCleanup && !(tickDate.getUTCHours() === 3 && tickDate.getUTCMinutes() < 10)) {
    return;
  }
  const cachedLastCleanupAt = Number(tpV1LastCleanupAtByDb.get(rawDb) || 0);
  if (!forceCleanup && cachedLastCleanupAt > 0 && now - cachedLastCleanupAt < TP_V1_CLEANUP_INTERVAL_MS) {
    return;
  }

  const TP_V1_INVITE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days post-expiry / post-revocation
  const inviteCutoff = now - TP_V1_INVITE_RETENTION_MS;
  const liveTicketCutoff = now - 60 * 60 * 1000; // 1 hour post-expiry
  const staleAlertCutoff = now - 30 * 24 * 60 * 60 * 1000;

  const baseCleanupProbeSql =
    "SELECT (SELECT last_cleanup_at FROM system_meta WHERE id = 1) AS last_cleanup_at, EXISTS(SELECT 1 FROM pairing_sessions WHERE expires_at < ?1) AS has_pairing, EXISTS(SELECT 1 FROM admin_nonces WHERE expires_at < ?2) AS has_nonces, EXISTS(SELECT 1 FROM user_state_idempotency WHERE expires_at < ?2) AS has_idem, EXISTS(SELECT 1 FROM active_delivery_chunks WHERE last_used_at < ?3) AS has_delivery, EXISTS(SELECT 1 FROM invite_tokens WHERE expires_at < ?4 OR ((is_revoked = 1 OR used_count >= max_uses) AND created_at < ?4)) AS has_invites, EXISTS(SELECT 1 FROM welcome_envelopes WHERE expires_at_ms < ?4 OR (status IN ('completed','revoked','burned') AND created_at_ms < ?4)) AS has_welcome, EXISTS(SELECT 1 FROM club_cards c WHERE ((c.expires_at_ms > 0 AND c.expires_at_ms < ?4) OR (c.status IN ('revoked','burned') AND (CASE WHEN c.last_used_at_ms > c.created_at_ms THEN c.last_used_at_ms ELSE c.created_at_ms END) < ?4)) AND NOT EXISTS (SELECT 1 FROM club_cards s WHERE s.user_hash = c.user_hash AND s.card_id != c.card_id AND ((c.paired_card_id != '' AND s.card_id = c.paired_card_id) OR s.paired_card_id = c.card_id OR s.card_id = c.card_id || '_fb' OR c.card_id = s.card_id || '_fb') AND NOT ((s.expires_at_ms > 0 AND s.expires_at_ms < ?4) OR (s.status IN ('revoked','burned') AND (CASE WHEN s.last_used_at_ms > s.created_at_ms THEN s.last_used_at_ms ELSE s.created_at_ms END) < ?4)))) AS has_club_cards, EXISTS(SELECT 1 FROM live_pairing_tickets WHERE expires_at_ms < ?5) AS has_live_tickets, EXISTS(SELECT 1 FROM allowed_users u WHERE u.user_hash LIKE 'br_%' AND u.role != 'admin' AND u.status = 'active' AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = u.user_hash) AND NOT EXISTS (SELECT 1 FROM club_cards c WHERE c.user_hash = u.user_hash AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM welcome_envelopes w WHERE w.target_user_hash = u.user_hash AND w.status IN ('pending','claimed_lock') AND w.expires_at_ms > ?2) AND NOT EXISTS (SELECT 1 FROM live_pairing_tickets lt WHERE lt.target_user_hash = u.user_hash AND lt.status IN ('waiting','approved') AND lt.expires_at_ms > ?2) AND NOT EXISTS (SELECT 1 FROM recovery_vaults rv WHERE rv.user_hash = u.user_hash) AND NOT EXISTS (SELECT 1 FROM br_password_accounts bpa WHERE bpa.user_hash = u.user_hash)) AS has_orphan_br_users";
  const fullCleanupProbeSql =
    baseCleanupProbeSql +
    ", EXISTS(SELECT 1 FROM vip_watch_alerts WHERE (status IN ('notified','dismissed') AND created_at < ?6) OR (status = 'available' AND available_at > 0 AND available_at < ?6)) AS has_stale_alerts";

  let probe = null;
  try {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    try {
      probe = await rawDb
        .prepare(fullCleanupProbeSql)
        .bind(now - 60000, now, now - TP_V1_DELIVERY_TTL_MS, inviteCutoff, liveTicketCutoff, staleAlertCutoff)
        .first();
    } catch (fullProbeErr) {
      const msg = String(fullProbeErr?.message || fullProbeErr || "");
      if (!/no such table.*vip_watch_alerts/i.test(msg)) {
        throw fullProbeErr;
      }
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      probe = await rawDb
        .prepare(baseCleanupProbeSql)
        .bind(now - 60000, now, now - TP_V1_DELIVERY_TTL_MS, inviteCutoff, liveTicketCutoff)
        .first();
    }
  } catch (err) {
    console.warn("[tpV1Scheduled] Daily cleanup probe failed:", err?.message || err);
    return;
  }
  if (!probe) return;

  const persistedLast = Number(probe.last_cleanup_at || 0);
  if (!forceCleanup && persistedLast > 0 && now - persistedLast < TP_V1_CLEANUP_INTERVAL_MS) {
    tpV1LastCleanupAtByDb.set(rawDb, persistedLast);
    return;
  }

  const cleanupStmts = [];
  if (Number(probe.has_pairing || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM pairing_sessions WHERE expires_at < ?1 AND rowid IN (SELECT rowid FROM pairing_sessions WHERE expires_at < ?1 LIMIT 1000)"
        )
        .bind(now - 60000)
    );
  }
  if (Number(probe.has_nonces || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM admin_nonces WHERE expires_at < ?1 AND rowid IN (SELECT rowid FROM admin_nonces WHERE expires_at < ?1 LIMIT 1000)"
        )
        .bind(now)
    );
  }
  if (Number(probe.has_idem || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM user_state_idempotency WHERE expires_at < ?1 AND rowid IN (SELECT rowid FROM user_state_idempotency WHERE expires_at < ?1 LIMIT 1000)"
        )
        .bind(now)
    );
  }
  if (Number(probe.has_delivery || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM active_delivery_chunks WHERE last_used_at < ?1 AND rowid IN (SELECT rowid FROM active_delivery_chunks WHERE last_used_at < ?1 LIMIT 1000)"
        )
        .bind(now - TP_V1_DELIVERY_TTL_MS)
    );
  }
  if (Number(probe.has_invites || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM invite_tokens WHERE (expires_at < ?1 OR ((is_revoked = 1 OR used_count >= max_uses) AND created_at < ?1)) AND rowid IN (SELECT rowid FROM invite_tokens WHERE expires_at < ?1 OR ((is_revoked = 1 OR used_count >= max_uses) AND created_at < ?1) LIMIT 1000)"
        )
        .bind(inviteCutoff)
    );
  }
  if (Number(probe.has_welcome || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM welcome_envelopes WHERE (expires_at_ms < ?1 OR (status IN ('completed','revoked','burned') AND created_at_ms < ?1)) AND rowid IN (SELECT rowid FROM welcome_envelopes WHERE expires_at_ms < ?1 OR (status IN ('completed','revoked','burned') AND created_at_ms < ?1) LIMIT 1000)"
        )
        .bind(inviteCutoff)
    );
  }
  if (Number(probe.has_club_cards || 0) === 1) {
    // Pair-atomic club_cards cleanup: NEVER delete cc_<id> separately from cc_<id>_fb
    // (or paired_card_id sibling). Only delete when BOTH halves are dead past inviteCutoff,
    // and select by canonical root card_id so LIMIT never splits a pair across runs.
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM club_cards WHERE ((expires_at_ms > 0 AND expires_at_ms < ?1) OR (status IN ('revoked','burned') AND (CASE WHEN last_used_at_ms > created_at_ms THEN last_used_at_ms ELSE created_at_ms END) < ?1)) AND NOT EXISTS (SELECT 1 FROM club_cards s WHERE s.user_hash = club_cards.user_hash AND s.card_id != club_cards.card_id AND ((club_cards.paired_card_id != '' AND s.card_id = club_cards.paired_card_id) OR s.paired_card_id = club_cards.card_id OR s.card_id = club_cards.card_id || '_fb' OR club_cards.card_id = s.card_id || '_fb') AND NOT ((s.expires_at_ms > 0 AND s.expires_at_ms < ?1) OR (s.status IN ('revoked','burned') AND (CASE WHEN s.last_used_at_ms > s.created_at_ms THEN s.last_used_at_ms ELSE s.created_at_ms END) < ?1))) AND (CASE WHEN card_id LIKE '%\\_fb' ESCAPE '\\' THEN substr(card_id, 1, length(card_id) - 3) ELSE card_id END) IN (SELECT DISTINCT CASE WHEN c2.card_id LIKE '%\\_fb' ESCAPE '\\' THEN substr(c2.card_id, 1, length(c2.card_id) - 3) ELSE c2.card_id END FROM club_cards c2 WHERE ((c2.expires_at_ms > 0 AND c2.expires_at_ms < ?1) OR (c2.status IN ('revoked','burned') AND (CASE WHEN c2.last_used_at_ms > c2.created_at_ms THEN c2.last_used_at_ms ELSE c2.created_at_ms END) < ?1)) LIMIT 500)"
        )
        .bind(inviteCutoff)
    );
  }
  if (Number(probe.has_live_tickets || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM live_pairing_tickets WHERE expires_at_ms < ?1 AND rowid IN (SELECT rowid FROM live_pairing_tickets WHERE expires_at_ms < ?1 LIMIT 1000)"
        )
        .bind(liveTicketCutoff)
    );
  }
  if (Number(probe.has_orphan_br_users || 0) === 1 || Number(probe.has_club_cards || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM allowed_users WHERE user_hash LIKE 'br_%' AND role != 'admin' AND status = 'active' AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = allowed_users.user_hash) AND NOT EXISTS (SELECT 1 FROM club_cards c WHERE c.user_hash = allowed_users.user_hash AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM welcome_envelopes w WHERE w.target_user_hash = allowed_users.user_hash AND w.status IN ('pending','claimed_lock') AND w.expires_at_ms > ?1) AND NOT EXISTS (SELECT 1 FROM live_pairing_tickets lt WHERE lt.target_user_hash = allowed_users.user_hash AND lt.status IN ('waiting','approved') AND lt.expires_at_ms > ?1) AND NOT EXISTS (SELECT 1 FROM recovery_vaults rv WHERE rv.user_hash = allowed_users.user_hash) AND NOT EXISTS (SELECT 1 FROM br_password_accounts bpa WHERE bpa.user_hash = allowed_users.user_hash) AND rowid IN (SELECT rowid FROM allowed_users u WHERE u.user_hash LIKE 'br_%' AND u.role != 'admin' AND u.status = 'active' AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.user_hash = u.user_hash) AND NOT EXISTS (SELECT 1 FROM club_cards c WHERE c.user_hash = u.user_hash AND c.status = 'active') AND NOT EXISTS (SELECT 1 FROM welcome_envelopes w WHERE w.target_user_hash = u.user_hash AND w.status IN ('pending','claimed_lock') AND w.expires_at_ms > ?1) AND NOT EXISTS (SELECT 1 FROM live_pairing_tickets lt WHERE lt.target_user_hash = u.user_hash AND lt.status IN ('waiting','approved') AND lt.expires_at_ms > ?1) AND NOT EXISTS (SELECT 1 FROM recovery_vaults rv WHERE rv.user_hash = u.user_hash) AND NOT EXISTS (SELECT 1 FROM br_password_accounts bpa WHERE bpa.user_hash = u.user_hash) LIMIT 1000)"
        )
        .bind(now)
    );
  }
  if (Number(probe.has_stale_alerts || 0) === 1) {
    cleanupStmts.push(
      rawDb
        .prepare(
          "DELETE FROM vip_watch_alerts WHERE ((status IN ('notified','dismissed') AND created_at < ?1) OR (status = 'available' AND available_at > 0 AND available_at < ?1)) AND rowid IN (SELECT rowid FROM vip_watch_alerts WHERE (status IN ('notified','dismissed') AND created_at < ?1) OR (status = 'available' AND available_at > 0 AND available_at < ?1) LIMIT 500)"
        )
        .bind(staleAlertCutoff)
    );
  }

  if (cleanupStmts.length === 0) {
    tpV1LastCleanupAtByDb.set(rawDb, now);
    return;
  }

  cleanupStmts.push(
    rawDb.prepare("UPDATE system_meta SET last_cleanup_at = ?1 WHERE id = 1").bind(now)
  );
  try {
    await d1BatchChunked(rawDb, cleanupStmts);
    tpV1LastCleanupAtByDb.set(rawDb, now);
  } catch (err) {
    console.warn("[tpV1Scheduled] Daily cleanup batch failed:", err?.message || err);
  }
}
