/**
 * TelePort K6 — 0-Worker-R2 End-to-End, Keyring v1+v2 Coexistence, Tamper & Anti-Rollback Tests
 *
 * Run: npx tsx tests/r2-snapshot.test.ts
 *
 * Covers:
 *  1. Real `exportCatalogSnapshotR2` packing multi-chunk `0x02` AES-256-GCM chunks + Ed25519-signed
 *     `tp-snap-manifest.json` under HKDF obfuscated paths (with Zero-Knowledge verification).
 *  2. Direct 0-Worker R2 hydration in `TeleportCatalogSync` with provably 0 Worker & 0 D1 calls
 *     during the snapshot phase, `credentials: 'omit'`, `mode: 'cors'`, and `v1` R2 snapshot +
 *     `v2` D1 delta coexistence without mass re-encryption.
 *  3. Tampered `.bin` chunk (1-bit SHA-256 mismatch) -> strict rejection, cursor unchanged, silent fallback.
 *  4. Forged Ed25519 manifest signature -> strict rejection before any chunk fetch (`r2ChunkCalls === 0`),
 *     silent fallback to Static Assets.
 *  5. Anti-Rollback (`snapshot_rev <= local_rev`) -> strictly ignored (`r2ChunkCalls === 0`, cursor never
 *     regresses), D1 delta continues from `local_rev`.
 *  6. Full 3-stage fallback chain: R2 HTTP 503 -> Static Assets -> D1; and R2 503 + Static 404 -> D1.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildCatalogAadV2 } from '../src/crypto/teleport-crypto';
import {
  KeyringMap,
  bytesToBase64Url,
  deriveEd25519PublicKeyRaw,
  deriveR2SnapshotPaths,
  encryptGcmV2Envelope,
  signR2SnapshotManifest,
  verifyR2SnapshotManifest,
  type R2SnapshotManifestSigned,
} from '../src/crypto/teleport-crypto-v2';
import { exportCatalogSnapshotR2 } from '../scripts/export-catalog-snapshot';
import { TelePortCatalogSyncEngine, type CatalogMetaPayload } from '../src/catalog/teleport-catalog-sync';
import type { TelePortClientKeyring } from '../src/crypto/teleport-keyring';

const R2_PUBLIC_ORIGIN = 'https://pub-teleport-r2-test.example.com';

interface MockD1CatalogRow {
  media_id: string;
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  revision_id: number;
  key_version: number;
  is_deleted: number;
  updated_at: number;
  encrypted_meta_b64u: string;
}

interface FetchCounters {
  r2ManifestCalls: number;
  r2ChunkCalls: number;
  staticManifestCalls: number;
  staticChunkCalls: number;
  kvSnapshotCalls: number;
  d1DeltaCalls: number;
  d1CursorRevs: number[];
  r2HeaderLeaks: string[];
  r2CredentialViolations: string[];
  d1CallsBeforeSnapshotDone: number;
}

function deterministicBytes(seed: number, len = 32): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (seed * 37 + i * 17 + 11) & 0xff;
  }
  return out;
}

async function encryptD1Row(params: {
  mediaId: string;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  revisionId: number;
  keyVersion: number;
  masterKey: Uint8Array;
  meta: CatalogMetaPayload;
}): Promise<MockD1CatalogRow> {
  const aad = buildCatalogAadV2(params.mediaId, params.keyVersion, params.revisionId);
  const enc = await encryptGcmV2Envelope(JSON.stringify(params.meta), params.masterKey, aad, 1024);
  return {
    media_id: params.mediaId,
    tmdb_id: params.tmdbId,
    media_type: params.mediaType,
    revision_id: params.revisionId,
    key_version: params.keyVersion,
    is_deleted: 0,
    updated_at: 1_745_000_000_000 + params.revisionId,
    encrypted_meta_b64u: enc,
  };
}

function createMockKeyring(params: {
  keyringMap: KeyringMap;
  adminPubB64u: string;
  r2PublicUrl: string | null;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
}): TelePortClientKeyring {
  const mock = {
    init: async () => {},
    getMeta: () => ({ user_hash: '' }),
    isDeviceRevoked: () => false,
    isExplicitLogoutActive: () => false,
    getHighestSeenKeyVersion: () => params.keyringMap.activeVersion,
    getR2SnapshotPublicUrl: () => params.r2PublicUrl,
    getPinnedAdminPubKey: () => params.adminPubB64u,
    getKeyringMap: () => {
      if (params.keyringMap.size === 0) return null;
      const cloned = new Map<number, Uint8Array>();
      for (const ver of params.keyringMap.listVersions()) {
        cloned.set(ver, params.keyringMap.getKey(ver));
      }
      return new KeyringMap(cloned, params.keyringMap.activeVersion);
    },
    hasLiveAppKey: () => params.keyringMap.size > 0,
    getLiveAppKey: (version?: number) => {
      const targetVer =
        typeof version === 'number' && Number.isInteger(version) && version >= 1
          ? version
          : params.keyringMap.activeVersion;
      if (!params.keyringMap.hasVersion(targetVer)) return null;
      return {
        keyVersion: targetVer,
        keyBytes: new Uint8Array(params.keyringMap.getKey(targetVer)),
      };
    },
    ensureReadyForSync: async () => true,
    refreshMyEnvelopes: async () => false,
    refreshStaleKeyEnvelopes: async () => false,
    fetchWithKeyringAuth: (url: string, init?: RequestInit) => params.fetchImpl(url, init),
  };
  return mock as unknown as TelePortClientKeyring;
}

async function main(): Promise<void> {
  console.log('=== TelePort K6: 0-Worker-R2 End-to-End & Security Test Suite ===');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-r2-e2e-'));
  const origFetch = globalThis.fetch;

  try {
    const keyV1 = deterministicBytes(0x1a, 32);
    const keyV2 = deterministicBytes(0x2b, 32);
    const adminSeed = deterministicBytes(0x7c, 32);
    const wrongAdminSeed = deterministicBytes(0x9e, 32);
    const adminPubB64u = bytesToBase64Url(deriveEd25519PublicKeyRaw(adminSeed));

    // Build 260 catalog records -> 2 chunks with itemsPerPart=250 (250 + 10)
    const SNAPSHOT_COUNT = 260;
    const SNAPSHOT_REV = 500;
    const DB_EPOCH = 'ep_k6_r2_2026';
    const inputNdjsonPath = path.join(tmpDir, 'catalog-input.ndjson');
    const lines: string[] = [];
    const expectedV1Titles = new Map<string, string>();
    for (let i = 1; i <= SNAPSHOT_COUNT; i++) {
      const tmdbId = 10_000 + i;
      const isTv = i % 5 === 0;
      const mediaId = isTv ? `tv_${tmdbId}` : `m_${tmdbId}`;
      const title = `K6-Geheimtitel-${i}-ZeroKnowledge`;
      expectedV1Titles.set(mediaId, title);
      lines.push(
        JSON.stringify({
          media_id: mediaId,
          tmdb_id: tmdbId,
          media_type: isTv ? 'tv' : 'movie',
          title,
          year: 2020 + (i % 6),
          genres: isTv ? ['Sci-Fi', 'Drama'] : ['Action', 'Thriller'],
          overview: `Verschlüsselte Beschreibung Nummer ${i}`,
          rating: 7.8,
        })
      );
    }
    fs.writeFileSync(inputNdjsonPath, lines.join('\n') + '\n', 'utf8');

    const snapshotOutDir = path.join(tmpDir, 'r2-out');
    const exported = await exportCatalogSnapshotR2({
      inputPath: inputNdjsonPath,
      outDir: snapshotOutDir,
      keyVersion: 1,
      snapshotRevisionId: SNAPSHOT_REV,
      dbEpochId: DB_EPOCH,
      appKeyBytes: keyV1,
      adminPrivKeyBytes: adminSeed,
      itemsPerPart: 250,
      nowMs: 1_745_000_000_000,
    });

    assert.equal(exported.target, 'r2');
    assert.equal(exported.manifest.snapshot_rev, SNAPSHOT_REV);
    assert.equal(exported.manifest.key_version, 1);
    assert.equal(exported.manifest.total_items, SNAPSHOT_COUNT);
    assert.equal(exported.manifest.chunks.length, 2, 'Expected 2 chunks (250 + 10 items)');
    assert.equal(
      verifyR2SnapshotManifest(exported.manifest, adminPubB64u),
      true,
      'Exported R2 manifest signature must verify against admin public key'
    );

    // Zero-Knowledge check on exported artifacts on disk (no plaintext title or key bytes!)
    const manifestDiskRaw = fs.readFileSync(path.join(snapshotOutDir, 'tp-snap-manifest.json'), 'utf8');
    assert.ok(!manifestDiskRaw.includes('K6-Geheimtitel'), 'Manifest must not leak plaintext titles');
    assert.ok(!manifestDiskRaw.includes(bytesToBase64Url(keyV1)), 'Manifest must not leak app_key');
    const chunkFiles = new Map<string, Uint8Array>();
    for (const ch of exported.manifest.chunks) {
      const rawBuf = fs.readFileSync(path.join(snapshotOutDir, ch.file));
      const rawTxt = rawBuf.toString('utf8');
      assert.ok(!rawTxt.includes('K6-Geheimtitel'), `${ch.file} must not contain plaintext titles`);
      assert.ok(!rawTxt.includes('Verschlüsselte Beschreibung'), `${ch.file} must not contain plaintext overview`);
      chunkFiles.set(ch.file, new Uint8Array(rawBuf));
    }

    // Build D1 catalog rows:
    // - Fallback subset of v1 rows (rev 1..2) for full-D1 fallback test
    // - Two NEW delta rows encrypted with rotated keyV2 (rev 501, 502) to prove v1+v2 coexistence!
    const d1FallbackV1Row = await encryptD1Row({
      mediaId: 'm_10001',
      tmdbId: 10001,
      mediaType: 'movie',
      revisionId: 1,
      keyVersion: 1,
      masterKey: keyV1,
      meta: { title: 'K6-Geheimtitel-1-ZeroKnowledge', year: 2021 },
    });
    const d1DeltaV2Movie = await encryptD1Row({
      mediaId: 'm_99001',
      tmdbId: 99001,
      mediaType: 'movie',
      revisionId: 501,
      keyVersion: 2,
      masterKey: keyV2,
      meta: { title: 'Neuer V2 Delta Film', year: 2026, genres: ['Sci-Fi'] },
    });
    const d1DeltaV2Series = await encryptD1Row({
      mediaId: 'tv_99002',
      tmdbId: 99002,
      mediaType: 'tv',
      revisionId: 502,
      keyVersion: 2,
      masterKey: keyV2,
      meta: { title: 'Neue V2 Delta Serie', year: 2026, genres: ['Mystery'] },
    });
    const allD1Rows: MockD1CatalogRow[] = [d1FallbackV1Row, d1DeltaV2Movie, d1DeltaV2Series];

    const r2PathsV1 = await deriveR2SnapshotPaths(keyV1, SNAPSHOT_REV);
    assert.equal(exported.r2Paths.manifestPath, r2PathsV1.manifestPath);
    assert.equal(exported.r2Paths.chunkPrefix, r2PathsV1.chunkPrefix);

    const buildRouter = (cfg: {
      r2Mode: 'ok' | 'tamper_chunk1' | 'forged_sig' | 'http_503';
      staticEnabled: boolean;
      overrideManifest?: R2SnapshotManifestSigned;
      d1Rows?: MockD1CatalogRow[];
    }) => {
      const counters: FetchCounters = {
        r2ManifestCalls: 0,
        r2ChunkCalls: 0,
        staticManifestCalls: 0,
        staticChunkCalls: 0,
        kvSnapshotCalls: 0,
        d1DeltaCalls: 0,
        d1CursorRevs: [],
        r2HeaderLeaks: [],
        r2CredentialViolations: [],
        d1CallsBeforeSnapshotDone: 0,
      };

      const activeD1Rows = cfg.d1Rows ?? allD1Rows;
      let manifestToServe: R2SnapshotManifestSigned = cfg.overrideManifest ?? exported.manifest;
      if (cfg.r2Mode === 'forged_sig') {
        const { admin_sig_b64u: _ignored, ...unsigned } = exported.manifest;
        manifestToServe = signR2SnapshotManifest(unsigned, wrongAdminSeed);
      }

      const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

        // 1. Direct R2 public origin
        if (urlStr.startsWith(R2_PUBLIC_ORIGIN + '/')) {
          // Verify Zero-Worker / CORS-omit contract on every R2 call
          if (init?.credentials !== 'omit' || init?.mode !== 'cors') {
            counters.r2CredentialViolations.push(`${urlStr}: credentials=${init?.credentials}, mode=${init?.mode}`);
          }
          const hdrs = new Headers(init?.headers || {});
          for (const forbidden of ['authorization', 'x-device-id', 'x-tp-signature', 'cookie']) {
            if (hdrs.has(forbidden)) {
              counters.r2HeaderLeaks.push(`${urlStr}:${forbidden}`);
            }
          }

          const relPath = urlStr.slice(R2_PUBLIC_ORIGIN.length + 1);
          if (relPath.endsWith('/tp-snap-manifest.json')) {
            counters.r2ManifestCalls++;
            if (cfg.r2Mode === 'http_503') {
              return new Response('Service Unavailable', { status: 503 });
            }
            if (relPath === exported.r2Paths.manifestPath) {
              return new Response(JSON.stringify(manifestToServe), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response('Not Found', { status: 404 });
          }

          if (relPath.startsWith(exported.r2Paths.chunkPrefix)) {
            counters.r2ChunkCalls++;
            if (counters.d1DeltaCalls > 0) {
              counters.d1CallsBeforeSnapshotDone += counters.d1DeltaCalls;
            }
            const fileName = decodeURIComponent(relPath.slice(exported.r2Paths.chunkPrefix.length));
            const raw = chunkFiles.get(fileName);
            if (!raw) return new Response('Not Found', { status: 404 });
            const outBytes = new Uint8Array(raw);
            if (cfg.r2Mode === 'tamper_chunk1' && fileName === 'tp-snap-0001.bin') {
              outBytes[Math.min(12, outBytes.length - 1)] ^= 0x01;
            }
            return new Response(outBytes, {
              status: 200,
              headers: { 'Content-Type': 'application/octet-stream' },
            });
          }

          return new Response('Not Found', { status: 404 });
        }

        // 2. Priority 2: Workers Static Assets fallback
        if (urlStr === '/assets/tp-snap-manifest.json') {
          counters.staticManifestCalls++;
          if (!cfg.staticEnabled) return new Response('Not Found', { status: 404 });
          return new Response(JSON.stringify(exported.manifest), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (urlStr.startsWith('/assets/tp-snap-')) {
          counters.staticChunkCalls++;
          if (!cfg.staticEnabled) return new Response('Not Found', { status: 404 });
          const fileName = decodeURIComponent(urlStr.slice('/assets/'.length));
          const raw = chunkFiles.get(fileName);
          if (!raw) return new Response('Not Found', { status: 404 });
          return new Response(new Uint8Array(raw), {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }

        // 3. KV snapshot fallback (disabled here unless explicitly tested)
        if (urlStr.startsWith('/api/v1/catalog/snapshot')) {
          counters.kvSnapshotCalls++;
          return new Response('Not Found', { status: 404 });
        }

        // 4. Priority 3: Worker + D1 Delta Sync
        if (urlStr.startsWith('/api/catalog/sync')) {
          counters.d1DeltaCalls++;
          const parsedUrl = new URL(urlStr, 'https://worker.local');
          const reqCursorRev = Number(parsedUrl.searchParams.get('cursor_rev') || '0');
          counters.d1CursorRevs.push(reqCursorRev);

          const filtered = activeD1Rows
            .filter((row) => row.revision_id > reqCursorRev)
            .sort((a, b) => a.revision_id - b.revision_id);
          const headRev = activeD1Rows.reduce((max, r) => Math.max(max, r.revision_id), SNAPSHOT_REV);
          const lastRow = filtered[filtered.length - 1];
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: DB_EPOCH,
              catalog_head_rev: headRev,
              total_count: SNAPSHOT_COUNT + 2,
              current_key_version: 2,
              items: filtered,
              has_more: false,
              next_cursor: {
                revision_id: lastRow ? lastRow.revision_id : Math.max(reqCursorRev, headRev),
                media_id: lastRow ? lastRow.media_id : '',
              },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'X-DB-Epoch-Id': DB_EPOCH,
                ETag: `W/"tp1-${DB_EPOCH}-${headRev}"`,
              },
            }
          );
        }

        throw new Error(`UNEXPECTED_FETCH_URL: ${urlStr}`);
      };

      return { fetchImpl, counters };
    };

    // =========================================================================
    // CASE 1: Happy Path 0-Worker R2 + Keyring v1/v2 Coexistence (No Re-Encrypt)
    // =========================================================================
    {
      console.log('Case 1: 0-Worker R2 Direct Fetch (v1 snapshot) + D1 Delta (v2 keys, 0 Worker/D1 calls in snapshot phase)...');
      const router = buildRouter({ r2Mode: 'ok', staticEnabled: true });
      globalThis.fetch = router.fetchImpl as typeof globalThis.fetch;

      // Client keyring holds BOTH v1 (for old R2 snapshot) and v2 (active key for new deltas)!
      const km = new KeyringMap(
        new Map<number, Uint8Array>([
          [1, new Uint8Array(keyV1)],
          [2, new Uint8Array(keyV2)],
        ]),
        2
      );
      const keyring = createMockKeyring({
        keyringMap: km,
        adminPubB64u,
        r2PublicUrl: R2_PUBLIC_ORIGIN,
        fetchImpl: (u, i) => router.fetchImpl(u, i),
      });
      const sync = new TelePortCatalogSyncEngine(keyring);
      const res = await sync.syncCatalogDelta({ forceFull: true });
      assert.equal(res.ok, true, `Expected sync ok, got error=${res.error}`);
      assert.equal(router.counters.r2HeaderLeaks.length, 0, 'R2 requests must never carry auth headers');
      assert.equal(router.counters.r2CredentialViolations.length, 0, 'R2 requests must use credentials:omit + mode:cors');
      assert.equal(router.counters.r2ChunkCalls, 2, 'Expected both R2 chunks downloaded directly');
      assert.equal(router.counters.staticManifestCalls, 0, 'Static fallback must NOT run when R2 succeeds');
      assert.equal(router.counters.kvSnapshotCalls, 0, 'KV fallback must NOT run when R2 succeeds');
      assert.equal(router.counters.d1CallsBeforeSnapshotDone, 0, 'ZERO Worker/D1 calls allowed during R2 snapshot load');
      assert.equal(router.counters.d1DeltaCalls, 1, 'Expected exactly 1 D1 delta call after R2 snapshot');
      assert.equal(
        router.counters.d1CursorRevs[0],
        SNAPSHOT_REV,
        'D1 delta sync MUST start strictly at snapshot_rev (500), never at 0'
      );
      assert.equal(res.cursorRev, 502, 'Final cursor must advance to v2 delta head (502)');
      assert.equal(res.totalLocal, SNAPSHOT_COUNT + 2, 'All 260 v1 R2 titles + 2 v2 D1 delta titles must coexist');

      // Spot-check decrypted titles from v1 R2 chunks AND v2 D1 delta
      const allLocal = sync.getAllCatalogItems();
      const byId = new Map(allLocal.map((e) => [e.media_id, e]));
      assert.equal(byId.get('m_10001')?.meta.title, expectedV1Titles.get('m_10001'));
      assert.equal(byId.get('m_10001')?.key_version, 1);
      assert.equal(byId.get('tv_10260')?.meta.title, expectedV1Titles.get('tv_10260'));
      assert.equal(byId.get('m_99001')?.meta.title, 'Neuer V2 Delta Film');
      assert.equal(byId.get('m_99001')?.key_version, 2);
      assert.equal(byId.get('tv_99002')?.meta.title, 'Neue V2 Delta Serie');
      assert.equal(byId.get('tv_99002')?.key_version, 2);
      console.log('  ✓ Case 1 passed (0 Worker/D1 calls during R2 load; v1 R2 + v2 D1 coexistence verified)');
    }

    // =========================================================================
    // CASE 2: Tampered `.bin` chunk (SHA-256 mismatch) -> Rejected + Silent Fallback
    // =========================================================================
    {
      console.log('Case 2: Tampered .bin chunk (SHA-256 mismatch) -> strict rejection & silent D1 fallback...');
      const router = buildRouter({ r2Mode: 'tamper_chunk1', staticEnabled: false });
      globalThis.fetch = router.fetchImpl as typeof globalThis.fetch;

      const km = new KeyringMap(new Map<number, Uint8Array>([[1, new Uint8Array(keyV1)], [2, new Uint8Array(keyV2)]]), 2);
      const keyring = createMockKeyring({
        keyringMap: km,
        adminPubB64u,
        r2PublicUrl: R2_PUBLIC_ORIGIN,
        fetchImpl: (u, i) => router.fetchImpl(u, i),
      });
      const sync = new TelePortCatalogSyncEngine(keyring);
      const res = await sync.syncCatalogDelta({ forceFull: true });

      assert.equal(res.ok, true, 'Silent fallback to D1 must still succeed after R2 chunk tamper');
      assert.equal(router.counters.r2ChunkCalls, 1, 'Tampered chunk 1 must abort before fetching chunk 2');
      assert.equal(
        router.counters.d1CursorRevs[0],
        0,
        'cursor_rev MUST NOT advance to snapshot_rev on SHA-256 mismatch; D1 fallback must start at 0'
      );
      assert.equal(res.totalLocal, 3, 'D1 fallback must hydrate all 3 mock D1 rows cleanly');
      console.log('  ✓ Case 2 passed (tampered .bin rejected, cursor kept at 0, silent D1 fallback succeeded)');
    }

    // =========================================================================
    // CASE 3: Forged Ed25519 Manifest Signature -> Rejected before ANY Chunk Download
    // =========================================================================
    {
      console.log('Case 3: Forged Ed25519 manifest signature -> rejected with 0 chunk fetches + Static fallback...');
      const router = buildRouter({ r2Mode: 'forged_sig', staticEnabled: true });
      globalThis.fetch = router.fetchImpl as typeof globalThis.fetch;

      const km = new KeyringMap(new Map<number, Uint8Array>([[1, new Uint8Array(keyV1)], [2, new Uint8Array(keyV2)]]), 2);
      const keyring = createMockKeyring({
        keyringMap: km,
        adminPubB64u,
        r2PublicUrl: R2_PUBLIC_ORIGIN,
        fetchImpl: (u, i) => router.fetchImpl(u, i),
      });
      const sync = new TelePortCatalogSyncEngine(keyring);
      const res = await sync.syncCatalogDelta({ forceFull: true });

      assert.equal(res.ok, true);
      assert.ok(router.counters.r2ManifestCalls >= 1, 'R2 manifest was fetched');
      assert.equal(router.counters.r2ChunkCalls, 0, 'Forged signature MUST reject before downloading ANY R2 chunk');
      assert.equal(router.counters.staticManifestCalls, 1, 'Silent fallback to Static Assets must trigger');
      assert.equal(router.counters.staticChunkCalls, 2, 'Static Assets fallback chunks loaded cleanly');
      assert.equal(router.counters.d1CursorRevs[0], SNAPSHOT_REV, 'D1 delta continues from Static snapshot_rev');
      assert.equal(res.totalLocal, SNAPSHOT_COUNT + 2);
      console.log('  ✓ Case 3 passed (forged Ed25519 signature rejected with 0 R2 chunk calls; Static fallback worked)');
    }

    // =========================================================================
    // CASE 4: Anti-Rollback (snapshot_rev <= local_rev) -> Strictly Ignored
    // =========================================================================
    {
      console.log('Case 4: Anti-Rollback (signed snapshot_rev=500 vs local_rev=600) -> strictly ignored...');
      const d1RowRev600 = await encryptD1Row({
        mediaId: 'm_77700',
        tmdbId: 77700,
        mediaType: 'movie',
        revisionId: 600,
        keyVersion: 2,
        masterKey: keyV2,
        meta: { title: 'Aktueller Titel bei Rev 600', year: 2026 },
      });
      const d1RowRev601 = await encryptD1Row({
        mediaId: 'm_77701',
        tmdbId: 77701,
        mediaType: 'movie',
        revisionId: 601,
        keyVersion: 2,
        masterKey: keyV2,
        meta: { title: 'Neuer Titel bei Rev 601', year: 2026 },
      });

      // First hydrate client to rev 600 without R2
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, new Uint8Array(keyV1)], [2, new Uint8Array(keyV2)]]), 2);
      const seedRouter = buildRouter({
        r2Mode: 'http_503',
        staticEnabled: false,
        d1Rows: [d1RowRev600],
      });
      globalThis.fetch = seedRouter.fetchImpl as typeof globalThis.fetch;
      const sync = new TelePortCatalogSyncEngine(
        createMockKeyring({
          keyringMap: km,
          adminPubB64u,
          r2PublicUrl: R2_PUBLIC_ORIGIN,
          fetchImpl: (u, i) => seedRouter.fetchImpl(u, i),
        })
      );
      const seedRes = await sync.syncCatalogDelta({ forceFull: false });
      assert.equal(seedRes.ok, true);
      assert.equal(seedRes.cursorRev, 600, 'Seed client must reach local_rev = 600');

      // Now switch router to serve the validly signed OLDER R2 manifest (snapshot_rev = 500 <= 600)
      const rollbackRouter = buildRouter({
        r2Mode: 'ok',
        staticEnabled: false,
        d1Rows: [d1RowRev600, d1RowRev601],
      });
      globalThis.fetch = rollbackRouter.fetchImpl as typeof globalThis.fetch;
      // Rebind keyring fetchImpl on the existing sync instance
      (sync as unknown as { keyring: TelePortClientKeyring }).keyring = createMockKeyring({
        keyringMap: km,
        adminPubB64u,
        r2PublicUrl: R2_PUBLIC_ORIGIN,
        fetchImpl: (u, i) => rollbackRouter.fetchImpl(u, i),
      });

      const res2 = await sync.syncCatalogDelta({ forceFull: false });
      assert.equal(res2.ok, true);
      assert.equal(rollbackRouter.counters.r2ChunkCalls, 0, 'Older snapshot_rev (500 <= 600) must NOT download any R2 chunks');
      assert.equal(
        rollbackRouter.counters.d1CursorRevs[0],
        600,
        'D1 delta cursor MUST remain at 600 (never roll back to 500)'
      );
      assert.equal(res2.cursorRev, 601, 'Client advances cleanly from 600 -> 601');
      assert.equal(sync.getAllCatalogItems().length, 2, 'Only rev 600 and rev 601 entries present (stale snapshot ignored)');
      console.log('  ✓ Case 4 passed (anti-rollback strictly rejected older signed manifest)');
    }

    // =========================================================================
    // CASE 5: Silent 3-Stage Fallback (R2 503 -> Static Assets; & R2 503 + Static 404 -> D1)
    // =========================================================================
    {
      console.log('Case 5: Silent 3-Stage Fallback (R2 503 -> Static Assets -> D1; and R2+Static down -> D1)...');
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, new Uint8Array(keyV1)], [2, new Uint8Array(keyV2)]]), 2);

      // 5a: R2 503 -> Static Assets -> D1
      const r5a = buildRouter({ r2Mode: 'http_503', staticEnabled: true });
      globalThis.fetch = r5a.fetchImpl as typeof globalThis.fetch;
      const sync5a = new TelePortCatalogSyncEngine(
        createMockKeyring({
          keyringMap: km,
          adminPubB64u,
          r2PublicUrl: R2_PUBLIC_ORIGIN,
          fetchImpl: (u, i) => r5a.fetchImpl(u, i),
        })
      );
      const res5a = await sync5a.syncCatalogDelta({ forceFull: true });
      assert.equal(res5a.ok, true);
      assert.equal(r5a.counters.r2ChunkCalls, 0);
      assert.equal(r5a.counters.staticManifestCalls, 1);
      assert.equal(r5a.counters.staticChunkCalls, 2);
      assert.equal(r5a.counters.d1CursorRevs[0], SNAPSHOT_REV);
      assert.equal(res5a.totalLocal, SNAPSHOT_COUNT + 2);

      // 5b: R2 503 + Static 404 -> pure D1 fallback
      const r5b = buildRouter({ r2Mode: 'http_503', staticEnabled: false });
      globalThis.fetch = r5b.fetchImpl as typeof globalThis.fetch;
      const sync5b = new TelePortCatalogSyncEngine(
        createMockKeyring({
          keyringMap: km,
          adminPubB64u,
          r2PublicUrl: R2_PUBLIC_ORIGIN,
          fetchImpl: (u, i) => r5b.fetchImpl(u, i),
        })
      );
      const res5b = await sync5b.syncCatalogDelta({ forceFull: true });
      assert.equal(res5b.ok, true);
      assert.equal(r5b.counters.r2ChunkCalls, 0);
      assert.equal(r5b.counters.staticChunkCalls, 0);
      assert.equal(r5b.counters.d1CursorRevs[0], 0);
      assert.equal(res5b.totalLocal, 3);
      console.log('  ✓ Case 5 passed (both R2->Static->D1 and R2->D1 fallbacks succeeded silently)');
    }

    console.log('\n✅ ALL K6 0-WORKER-R2 END-TO-END TESTS PASSED!\n');
  } finally {
    globalThis.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ K6 R2 Snapshot Test Failed:', err);
  process.exit(1);
});
