/**
 * TelePort V1.4-Final — Paket 4 Bulk Import & D1 Upload Runner Self-Test Suite.
 *
 * Verifies:
 * 1. Streaming input adapters: NDJSON, JSON-Array, CSV, and SQLite (node:sqlite cursor).
 * 2. Zero-Knowledge & Key hygiene: rejects CLI --app-key, zeroizes key buffer, 0 secrets/plaintext in .sql.
 * 3. Dry-run mode: validates & estimates chunks without writing files.
 * 4. Strict ID allowlisting & --map-invalid-ids deterministic mapping + collision detection.
 * 5. Chunking (<= maxRows, <= maxBytes), NO BEGIN/COMMIT, idempotent ON CONFLICT DO UPDATE.
 * 6. Full local Roundtrip against node:sqlite + real TelePort Worker Delta-Sync
 *    (GET /api/v1/catalog/sync & GET /api/v1/catalog/sources) + decryptGcmV2Envelope AAD check.
 * 7. Upload runner (scripts/upload-d1-bulk.ts): mandatory remote backup gate, preflight check,
 *    chunk SHA-256 verification, checkpoint resume after failure, and post-import count check.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  BUCKET_SIZE_CATALOG,
  bytesToBase64Url,
  decryptGcmV2Envelope,
} from '../src/crypto/teleport-crypto-v2';
import { buildCatalogAadV2, buildSourcesAadV2 } from '../src/crypto/teleport-crypto';
import { assembleWorkerFromModules } from '../scripts/build-worker.mjs';
import {
  ensurePrivateDir0700,
  getDefaultIdMapOut,
  getDefaultOutDir,
  parseBulkImportCliArgs,
  promoteCompletedChunksIntoDeltaState,
  runBulkCatalogImport,
  writeExclusiveFile0600,
} from '../scripts/import-catalog-bulk';
import {
  type CommandExecResult,
  runUploadD1Bulk,
} from '../scripts/upload-d1-bulk';
import { mergeCatalogFiles } from '../scripts/merge-catalog-sources';
import { exportCatalogSnapshot } from '../scripts/export-catalog-snapshot';
import {
  exportEncryptedVaultBackup,
  generateInitialVault,
  restoreEncryptedVaultBackup,
} from '../scripts/setup-keygen';

function makeDeterministicKey32(seed: number): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = ((i * 17 + seed * 13 + 5) & 0xff) || 1;
  }
  return out;
}

async function hmacSha256Bytes(key: string, msg: string): Promise<Uint8Array> {
  const cryptoKey = await webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await webcrypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(msg)));
}

class SqliteD1Adapter {
  db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }
  prepare(sql: string) {
    const db = this.db;
    const makeBound = (params: unknown[]) => ({
      sql,
      params,
      bind(...nextParams: unknown[]) {
        return makeBound(nextParams);
      },
      async first() {
        const row = db.prepare(sql).get(...(params as any[]));
        return row === undefined ? null : row;
      },
      async all() {
        const results = db.prepare(sql).all(...(params as any[]));
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const info = db.prepare(sql).run(...(params as any[]));
        return { success: true, results: [], meta: { changes: Number(info.changes || 0) } };
      },
    });
    return makeBound([]);
  }
  async batch(stmts: Array<{ sql: string; params: unknown[] }>) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      for (const s of stmts) {
        const trimmed = s.sql.trim().toUpperCase();
        const compiled = this.db.prepare(s.sql);
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          out.push({ success: true, results: compiled.all(...(s.params as any[])), meta: { changes: 0 } });
        } else {
          const info = compiled.run(...(s.params as any[]));
          out.push({ success: true, results: [], meta: { changes: Number(info.changes || 0) } });
        }
      }
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }
}

function loadRealWorker() {
  const assembled = assembleWorkerFromModules();
  if (!assembled) throw new Error('assembleWorkerFromModules returned null');
  const transformed = assembled
    .replace(/import\s+\{\s*AsyncLocalStorage\s*\}\s+from\s+["']node:async_hooks["'];?/g, '')
    .replace(/export\s+default\s+/, 'globalThis.__TP_WORKER_DEFAULT__ = ')
    .replace(/export\s*\{[\s\S]*?\}\s*;?/g, '');

  const mockCache = new Map<string, Response>();
  const sandbox: Record<string, any> = {
    console,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Headers,
    Request,
    Response,
    AbortController,
    AbortSignal,
    ReadableStream,
    WritableStream,
    TransformStream,
    CompressionStream,
    DecompressionStream,
    Blob,
    File,
    FormData,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    structuredClone,
    AsyncLocalStorage,
    fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    caches: {
      default: {
        async match(req: Request | string) {
          const k = typeof req === 'string' ? req : req.url;
          const hit = mockCache.get(k);
          return hit ? hit.clone() : undefined;
        },
        async put(req: Request | string, res: Response) {
          const k = typeof req === 'string' ? req : req.url;
          mockCache.set(k, res.clone());
        },
        async delete(req: Request | string) {
          const k = typeof req === 'string' ? req : req.url;
          return mockCache.delete(k);
        },
      },
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(transformed, ctx, { filename: 'worker-bulk-test.js' });
  return {
    fetch: sandbox.__TP_WORKER_DEFAULT__.fetch as (req: Request, env: any, ctx: any) => Promise<Response>,
    ensureSchema: sandbox.ensureTeleportV1Schema as (env: any) => Promise<boolean>,
  };
}

async function main() {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-bulk-import-test-'));
  const appKey = makeDeterministicKey32(7);
  const appKeyB64u = bytesToBase64Url(appKey);

  try {
    // ========================================================================
    // 1. CLI Security Guard: --app-key CLI argument MUST be rejected
    // ========================================================================
    assert.throws(
      () =>
        parseBulkImportCliArgs(
          ['--input', '/tmp/a.ndjson', '--key-version', '2', '--start-revision', '10', '--app-key', appKeyB64u],
          process.cwd()
        ),
      /SECURITY_ERROR.*CLI argument is forbidden/
    );
    assert.throws(
      () =>
        parseBulkImportCliArgs(
          ['--input', '/tmp/a.ndjson', '--key-version', '2', '--start-revision', '10', `--key=${appKeyB64u}`],
          process.cwd()
        ),
      /SECURITY_ERROR.*CLI argument is forbidden/
    );
    console.log('[PASS] 1. CLI --app-key / --key rejection (ps aux leak guard)');

    // ========================================================================
    // 2. NDJSON Streaming + Dry-Run + Real Chunk Export + SQLite + Real Worker Roundtrip
    // ========================================================================
    const ndjsonPath = path.join(tmpBase, 'catalog.ndjson');
    const ndjsonLines = [
      JSON.stringify({
        media_id: 'm_603',
        tmdb_id: 603,
        media_type: 'movie',
        meta: { title: 'The Matrix', year: 1999, genres: ['Action', 'Sci-Fi'] },
        sources: {
          schema_version: 2,
          tmdb_id: 603,
          season: 0,
          episode: 0,
          sources: [
            {
              source_id: 'src_matrix_2160p_01',
              resolution: '2160p',
              codec: 'hevc',
              stream_enc: 'aes-256-ctr-v2',
              real_total_size: 471230412,
              extents: [{ slab_id: '000102030405060708090a0b0c0d0e0f', slot_start: 0, slot_count: 192 }],
            },
          ],
        },
      }),
      JSON.stringify({
        media_id: 'tv_1396',
        tmdb_id: 1396,
        media_type: 'tv',
        meta: { title: 'Breaking Bad', year: 2008, genres: ['Drama', 'Crime'] },
      }),
      JSON.stringify({
        kind: 'sources',
        media_id: 'tv_1396',
        tmdb_id: 1396,
        media_type: 'tv',
        season: 1,
        episode: 1,
        sources_payload: {
          schema_version: 2,
          tmdb_id: 1396,
          season: 1,
          episode: 1,
          sources: [
            {
              source_id: 'src_bb_s01e01_1080p',
              resolution: '1080p',
              codec: 'h264',
              stream_enc: null,
              chunks: [{ index: 0, byte_offset: 0, byte_size: 209715200 }],
            },
          ],
        },
      }),
      JSON.stringify({
        media_id: 'm_155',
        tmdb_id: 155,
        media_type: 'movie',
        meta: { title: "The Dark Knight's O'Brien Quote Test", year: 2008 },
      }),
    ];
    fs.writeFileSync(ndjsonPath, `${ndjsonLines.join('\n')}\n`, 'utf8');

    // 2a. Dry-run MUST NOT write any .sql or manifest files
    const dryOutDir = path.join(tmpBase, 'dry-out');
    const dryRes = await runBulkCatalogImport({
      inputPath: ndjsonPath,
      format: 'auto',
      outDir: dryOutDir,
      keyVersion: 2,
      startRevision: 101,
      dryRun: true,
      mapInvalidIds: false,
      maxRowsPerChunk: 2,
      maxChunkBytes: 9_500_000,
    });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.manifestPath, null);
    assert.equal(fs.existsSync(dryOutDir), false, 'Dry-run must not create output directory');
    assert.equal(dryRes.manifest.catalogRows, 3);
    assert.equal(dryRes.manifest.sourcesRows, 2);
    assert.equal(dryRes.manifest.startRevision, 101);
    assert.equal(dryRes.manifest.endRevision, 105);
    assert.equal(dryRes.manifest.chunkCount, 3); // 5 data rows + 1 system_meta = 6 statements / 2 per chunk = 3 chunks

    // 2b. Real encrypted export (via protected key file)
    const keyFile = path.join(tmpBase, 'app.key');
    fs.writeFileSync(keyFile, `${appKeyB64u}\n`, { mode: 0o600 });
    const outDir = path.join(tmpBase, 'chunks');
    const exportRes = await runBulkCatalogImport({
      inputPath: ndjsonPath,
      format: 'ndjson',
      outDir,
      keyVersion: 2,
      startRevision: 101,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 2,
      maxChunkBytes: 9_500_000,
      appKeyFile: keyFile,
      repoRoot: process.cwd(),
    });

    assert.equal(exportRes.manifest.catalogRows, 3);
    assert.equal(exportRes.manifest.sourcesRows, 2);
    assert.equal(exportRes.manifest.startRevision, 101);
    assert.equal(exportRes.manifest.endRevision, 105);
    assert.equal(exportRes.manifest.chunkCount, 3);
    assert.equal(exportRes.manifest.chunks[2].includesSystemMetaUpdate, true);

    // Verify zero plaintext titles, zero appKey, and zero BEGIN/COMMIT in all .sql chunks
    for (const chunkEntry of exportRes.manifest.chunks) {
      const sqlText = fs.readFileSync(path.join(outDir, chunkEntry.file), 'utf8');
      assert.ok(!/\b(BEGIN|COMMIT|ROLLBACK)\b/i.test(sqlText), `Forbidden transaction in ${chunkEntry.file}`);
      assert.ok(!sqlText.includes('The Matrix'), 'Plaintext title must never appear in SQL');
      assert.ok(!sqlText.includes('Breaking Bad'), 'Plaintext title must never appear in SQL');
      assert.ok(!sqlText.includes(appKeyB64u), 'App key must never appear in SQL');
    }

    // 2c. Execute all generated .sql chunks TWICE against in-memory node:sqlite with REAL TelePort D1 schema
    const sqlite = new DatabaseSync(':memory:');
    const d1 = new SqliteD1Adapter(sqlite);
    const { fetch: workerFetch, ensureSchema } = loadRealWorker();
    const USER_ID_PEPPER = 'test-pepper-bulk-import-0123456789';
    const SESSION_SECRET = 'test-session-bulk-import-0123456789';
    const env: Record<string, any> = {
      DB: d1,
      USER_ID_PEPPER,
      USER_HASH_PEPPER: USER_ID_PEPPER,
      SESSION_HMAC_SECRET: SESSION_SECRET,
      ADMIN_ED25519_PUBLIC_KEY: 'A'.repeat(43),
    };
    await ensureSchema(env);
    const migrationSql = fs.readFileSync(
      path.resolve(process.cwd(), 'migrations/0002_schema_v2_slabs_pq.sql'),
      'utf8'
    );
    sqlite.exec(migrationSql);
    sqlite.prepare('UPDATE system_meta SET current_key_version = 2, min_write_key_version = 2 WHERE id = 1').run();

    for (let pass = 1; pass <= 2; pass++) {
      for (const chunkEntry of exportRes.manifest.chunks) {
        const sqlText = fs.readFileSync(path.join(outDir, chunkEntry.file), 'utf8');
        sqlite.exec(sqlText);
      }
    }

    // Verify exact row counts & system_meta head revision after idempotent double-execution
    const metaRow = sqlite.prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1').get() as {
      catalog_revision_id: number;
    };
    assert.equal(Number(metaRow.catalog_revision_id), 105);

    const catRows = sqlite
      .prepare('SELECT media_id, tmdb_id, media_type, revision_id, key_version, encrypted_meta_b64u FROM media_catalog ORDER BY revision_id ASC')
      .all() as Array<{
      media_id: string;
      tmdb_id: number;
      media_type: string;
      revision_id: number;
      key_version: number;
      encrypted_meta_b64u: string;
    }>;
    assert.equal(catRows.length, 3);

    // Decrypt every catalog row via teleport-crypto-v2.ts with canonical v2 AAD
    const decryptedTitles: Record<string, string> = {};
    for (const r of catRows) {
      const aad = buildCatalogAadV2(r.media_id, r.key_version, r.revision_id);
      const plainJson = await decryptGcmV2Envelope(r.encrypted_meta_b64u, appKey, aad, BUCKET_SIZE_CATALOG);
      const parsed = JSON.parse(plainJson) as { title: string };
      decryptedTitles[r.media_id] = parsed.title;

      // Negative AAD check: wrong revision_id MUST fail decryption
      const wrongAad = buildCatalogAadV2(r.media_id, r.key_version, r.revision_id + 1);
      await assert.rejects(() => decryptGcmV2Envelope(r.encrypted_meta_b64u, appKey, wrongAad, BUCKET_SIZE_CATALOG));
    }
    assert.equal(decryptedTitles['m_603'], 'The Matrix');
    assert.equal(decryptedTitles['tv_1396'], 'Breaking Bad');
    assert.equal(decryptedTitles['m_155'], "The Dark Knight's O'Brien Quote Test");

    // 2d. Verify real TelePort Worker Delta-Sync endpoint delivers all bulk-imported records!
    const now = Date.now();
    const userHash = bytesToBase64Url(await hmacSha256Bytes(USER_ID_PEPPER, '888000111'));
    const deviceId = 'dev_bulk_sync_01';
    sqlite
      .prepare(
        `INSERT INTO allowed_users (user_hash, role, status, started_bots_mask, created_at, updated_at)
         VALUES (?, 'member', 'active', 1, ?, ?)`
      )
      .run(userHash, now, now);
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'android_tv', 'Fire TV', ?, ?, 'sig', 'wuk', '', NULL, ?, ?)`
      )
      .run(userHash, deviceId, 'B'.repeat(43), 'C'.repeat(43), now, now);

    const payloadB64 = bytesToBase64Url(
      new TextEncoder().encode(JSON.stringify({ uh: userHash, did: deviceId, exp: now + 3_600_000 }))
    );
    const sigB64 = bytesToBase64Url(await hmacSha256Bytes(SESSION_SECRET, `tp1s.${payloadB64}`));
    const sessionToken = `tp1s.${payloadB64}.${sigB64}`;

    const syncRes = await workerFetch(
      new Request('https://teleport.example.com/api/v1/catalog/sync?since_revision=0&limit=50', {
        method: 'GET',
        headers: { Authorization: `Bearer ${sessionToken}`, 'X-Device-Id': deviceId },
      }),
      env,
      { waitUntil() {} }
    );
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      catalog_head_rev: number;
      items: Array<{ media_id: string; revision_id: number; key_version: number; encrypted_meta_b64u: string }>;
    };
    assert.equal(syncJson.ok, true);
    assert.equal(syncJson.catalog_head_rev, 105);
    assert.equal(syncJson.items.length, 3);
    for (const item of syncJson.items) {
      const aad = buildCatalogAadV2(item.media_id, item.key_version, item.revision_id);
      const plain = JSON.parse(await decryptGcmV2Envelope(item.encrypted_meta_b64u, appKey, aad, BUCKET_SIZE_CATALOG));
      assert.equal(plain.title, decryptedTitles[item.media_id]);
    }

    // Verify lazy sources endpoint returns bulk-imported episode sources
    const srcRes = await workerFetch(
      new Request('https://teleport.example.com/api/v1/media/tv_1396/sources?season=1&episode=1', {
        method: 'GET',
        headers: { Authorization: `Bearer ${sessionToken}`, 'X-Device-Id': deviceId },
      }),
      env,
      { waitUntil() {} }
    );
    assert.equal(srcRes.status, 200);
    const srcJson = (await srcRes.json()) as {
      ok: boolean;
      sources: Array<{ media_id: string; season: number; episode: number; revision_id: number; key_version: number; encrypted_sources_b64u: string }>;
    };
    assert.equal(srcJson.ok, true);
    assert.equal(srcJson.sources.length, 1);
    const epRow = srcJson.sources[0];
    const epAad = buildSourcesAadV2(epRow.media_id, epRow.season, epRow.episode, epRow.key_version, epRow.revision_id);
    const epPlain = JSON.parse(await decryptGcmV2Envelope(epRow.encrypted_sources_b64u, appKey, epAad, BUCKET_SIZE_CATALOG));
    assert.equal(epPlain.sources[0].source_id, 'src_bb_s01e01_1080p');
    sqlite.close();
    console.log('[PASS] 2. NDJSON dry-run, 0x02 encryption, idempotent SQLite import & real Worker Delta-Sync roundtrip');

    // ========================================================================
    // 3. Streaming JSON-Array, CSV, and SQLite Input Adapters
    // ========================================================================
    // 3a. JSON-Array (streaming)
    const jsonArrayPath = path.join(tmpBase, 'input.json');
    fs.writeFileSync(
      jsonArrayPath,
      JSON.stringify(
        [
          { media_id: 'm_10', tmdb_id: 10, media_type: 'movie', meta: { title: 'Array {Brace} "Quoted" Film' } },
          { media_id: 'm_11', tmdb_id: 11, media_type: 'movie', meta: { title: 'Second Film' } },
        ],
        null,
        2
      ),
      'utf8'
    );
    const jsonArrOut = path.join(tmpBase, 'out-json-arr');
    const jsonArrRes = await runBulkCatalogImport({
      inputPath: jsonArrayPath,
      format: 'auto',
      outDir: jsonArrOut,
      keyVersion: 1,
      startRevision: 1,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      appKeyBytes: appKey,
    });
    assert.equal(jsonArrRes.manifest.catalogRows, 2);

    // 3b. CSV (quoted commas + escaped double quotes)
    const csvPath = path.join(tmpBase, 'input.csv');
    fs.writeFileSync(
      csvPath,
      'media_id,tmdb_id,media_type,title,year\n' +
        'm_20,20,movie,"Hello, ""World""",2024\n' +
        'tv_21,21,tv,Series Alpha,2025\n',
      'utf8'
    );
    const csvOut = path.join(tmpBase, 'out-csv');
    const csvRes = await runBulkCatalogImport({
      inputPath: csvPath,
      format: 'csv',
      outDir: csvOut,
      keyVersion: 1,
      startRevision: 50,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      appKeyBytes: appKey,
    });
    assert.equal(csvRes.manifest.catalogRows, 2);
    assert.equal(csvRes.manifest.endRevision, 51);

    // 3c. SQLite input adapter (cursor-based node:sqlite over legacy movies table)
    const srcSqlitePath = path.join(tmpBase, 'legacy-plaintext.db');
    const srcDb = new DatabaseSync(srcSqlitePath);
    srcDb.exec(
      'CREATE TABLE movies (tmdb_id INTEGER PRIMARY KEY, title TEXT NOT NULL, release_year INTEGER, overview TEXT, details_json TEXT NOT NULL, updated_at INTEGER NOT NULL);'
    );
    srcDb
      .prepare('INSERT INTO movies (tmdb_id, title, release_year, overview, details_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(550, 'Fight Club', 1999, 'Classic', JSON.stringify({ title: 'Fight Club', year: 1999 }), 1700000000000);
    srcDb.close();

    const sqliteOut = path.join(tmpBase, 'out-sqlite');
    const sqliteRes = await runBulkCatalogImport({
      inputPath: srcSqlitePath,
      format: 'sqlite',
      outDir: sqliteOut,
      keyVersion: 1,
      startRevision: 200,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      appKeyBytes: appKey,
    });
    assert.equal(sqliteRes.manifest.catalogRows, 1);
    assert.equal(sqliteRes.manifest.endRevision, 200);
    console.log('[PASS] 3. Streaming JSON-Array, CSV, and SQLite (node:sqlite) adapters');

    // ========================================================================
    // 4. ID Validation, --map-invalid-ids & Collision Detection
    // ========================================================================
    const badIdPath = path.join(tmpBase, 'bad-ids.ndjson');
    fs.writeFileSync(
      badIdPath,
      [
        JSON.stringify({ media_id: 's_1396', tmdb_id: 1396, media_type: 'tv', meta: { title: 'Legacy S' } }),
        JSON.stringify({ media_id: 'bad|id:with:pipe', tmdb_id: 999, media_type: 'movie', meta: { title: 'Pipe ID' } }),
      ].join('\n') + '\n',
      'utf8'
    );

    // Strict mode MUST abort
    await assert.rejects(
      () =>
        runBulkCatalogImport({
          inputPath: badIdPath,
          format: 'ndjson',
          outDir: path.join(tmpBase, 'bad-strict-out'),
          keyVersion: 1,
          startRevision: 1,
          dryRun: true,
          mapInvalidIds: false,
          maxRowsPerChunk: 500,
          maxChunkBytes: 9_500_000,
        }),
      /LEGACY_SERIES_ID_FORBIDDEN/
    );

    // --map-invalid-ids deterministically maps & writes mapping log outside repo
    const mapLogPath = path.join(tmpBase, 'id-map.ndjson');
    const mappedRes = await runBulkCatalogImport({
      inputPath: badIdPath,
      format: 'ndjson',
      outDir: path.join(tmpBase, 'bad-mapped-out'),
      keyVersion: 1,
      startRevision: 1,
      dryRun: false,
      mapInvalidIds: true,
      idMapOutPath: mapLogPath,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(mappedRes.manifest.mappedIdsCount, 2);
    assert.equal(mappedRes.idMapOutPath, mapLogPath);
    const mapLogLines = fs.readFileSync(mapLogPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(mapLogLines[0].original, 's_1396');
    assert.equal(mapLogLines[0].mapped, 'tv_1396');
    assert.match(mapLogLines[1].mapped, /^m_map_[0-9a-f]{16}$/);

    // Collision detection: s_1396 + tv_1396 in same import MUST abort
    const collisionPath = path.join(tmpBase, 'collision.ndjson');
    fs.writeFileSync(
      collisionPath,
      [
        JSON.stringify({ media_id: 'tv_1396', tmdb_id: 1396, media_type: 'tv', meta: { title: 'Canonical' } }),
        JSON.stringify({ media_id: 's_1396', tmdb_id: 1396, media_type: 'tv', meta: { title: 'Legacy Collide' } }),
      ].join('\n') + '\n',
      'utf8'
    );
    await assert.rejects(
      () =>
        runBulkCatalogImport({
          inputPath: collisionPath,
          format: 'ndjson',
          outDir: path.join(tmpBase, 'collision-out'),
          keyVersion: 1,
          startRevision: 1,
          dryRun: true,
          mapInvalidIds: true,
          maxRowsPerChunk: 500,
          maxChunkBytes: 9_500_000,
        }),
      /ID_MAPPING_COLLISION/
    );
    console.log('[PASS] 4. Strict ID allowlist, --map-invalid-ids & collision detection');

    // ========================================================================
    // 5. Upload Runner (Backup Gate + Preflight + Resume + Post-Verify)
    // ========================================================================
    const backupDir = path.join(tmpBase, 'backups');
    const checkpointPath = path.join(tmpBase, 'upload-checkpoint.json');
    const calls: string[] = [];
    let failChunk2Once = true;

    const mockExec = (_cmd: string, args: string[]): CommandExecResult => {
      calls.push(args.join(' '));
      if (args.includes('d1') && args.includes('export')) {
        const outArg = args.find((a) => a.startsWith('--output='))!;
        const outFile = outArg.slice('--output='.length);
        fs.writeFileSync(outFile, '-- backup dump\nSELECT 1;\n', 'utf8');
        return { status: 0, stdout: 'Exported', stderr: '' };
      }
      if (args.includes('--command')) {
        const cmdSql = args[args.indexOf('--command') + 1];
        if (cmdSql.includes('min_write_key_version')) {
          return {
            status: 0,
            stdout: JSON.stringify([{ results: [{ catalog_revision_id: 50, current_key_version: 2, min_write_key_version: 2 }] }]),
            stderr: '',
          };
        }
        return {
          status: 0,
          stdout: JSON.stringify([{ results: [{ catalog_count: 3, sources_count: 2, catalog_revision_id: 105 }] }]),
          stderr: '',
        };
      }
      if (args.some((a) => a.endsWith('0002.sql')) && failChunk2Once) {
        failChunk2Once = false;
        return { status: 1, stdout: '', stderr: 'Simulated transient network timeout' };
      }
      return { status: 0, stdout: 'Executed', stderr: '' };
    };

    // First run: backup succeeds, chunk 0001 succeeds, chunk 0002 fails -> checkpoint saved!
    assert.throws(
      () =>
        runUploadD1Bulk({
          dbName: 'teleport-db',
          chunksDir: outDir,
          backupDir,
          checkpointPath,
          execCommand: mockExec,
          nowMs: 1700000001000,
        }),
      /CHUNK_UPLOAD_FAILED \(0002\.sql/
    );
    assert.ok(calls.some((c) => c.includes('wrangler d1 export teleport-db --remote')), 'Backup gate must run first');

    // Second run (resume): skips backup & 0001.sql, applies 0002.sql & 0003.sql, runs post-import verify!
    const callsBeforeResume = calls.length;
    const resumeRes = runUploadD1Bulk({
      dbName: 'teleport-db',
      chunksDir: outDir,
      backupDir,
      checkpointPath,
      execCommand: mockExec,
      nowMs: 1700000002000,
    });
    assert.deepEqual(resumeRes.skippedChunks, ['0001.sql']);
    assert.deepEqual(resumeRes.appliedChunks, ['0002.sql', '0003.sql']);
    assert.equal(resumeRes.verification?.verified, true);
    assert.equal(resumeRes.verification?.remoteCatalogRevisionId, 105);
    const resumeCalls = calls.slice(callsBeforeResume);
    assert.ok(!resumeCalls.some((c) => c.includes('d1 export')), 'Resumed run must reuse existing verified backup');
    console.log('[PASS] 5. Upload Runner (mandatory backup gate, preflight, checkpoint resume & post-import verify)');

    // ========================================================================
    // 6. Local Delta-Update Diffing (--state-file) & Encrypted Vault Backup/Restore
    // ========================================================================
    const stateFile = path.join(tmpBase, 'import-state.json');
    const deltaInput1 = path.join(tmpBase, 'delta1.ndjson');
    fs.writeFileSync(
      deltaInput1,
      [
        JSON.stringify({ media_id: 'm_301', tmdb_id: 301, media_type: 'movie', meta: { title: 'Unchanged Movie', year: 2020 } }),
        JSON.stringify({ media_id: 'm_302', tmdb_id: 302, media_type: 'movie', meta: { title: 'Old Title', year: 2021 } }),
      ].join('\n') + '\n',
      'utf8'
    );
    const deltaRes1 = await runBulkCatalogImport({
      inputPath: deltaInput1,
      format: 'ndjson',
      outDir: path.join(tmpBase, 'delta-out-1'),
      keyVersion: 1,
      startRevision: 1,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      stateFilePath: stateFile,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(deltaRes1.manifest.catalogRows, 2);
    assert.equal(deltaRes1.manifest.skippedUnchangedRows, 0);

    // Second run: m_301 unchanged (skipped!), m_302 modified, m_303 new -> ONLY 2 rows exported!
    const deltaInput2 = path.join(tmpBase, 'delta2.ndjson');
    fs.writeFileSync(
      deltaInput2,
      [
        JSON.stringify({ media_id: 'm_301', tmdb_id: 301, media_type: 'movie', meta: { year: 2020, title: 'Unchanged Movie' } }),
        JSON.stringify({ media_id: 'm_302', tmdb_id: 302, media_type: 'movie', meta: { title: 'Updated Title', year: 2021 } }),
        JSON.stringify({ media_id: 'm_303', tmdb_id: 303, media_type: 'movie', meta: { title: 'Brand New Movie', year: 2026 } }),
      ].join('\n') + '\n',
      'utf8'
    );
    const deltaRes2 = await runBulkCatalogImport({
      inputPath: deltaInput2,
      format: 'ndjson',
      outDir: path.join(tmpBase, 'delta-out-2'),
      keyVersion: 1,
      startRevision: 3,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      stateFilePath: stateFile,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(deltaRes2.manifest.skippedUnchangedRows, 1, 'Unchanged row m_301 must be skipped (even with reordered JSON keys)');
    assert.equal(deltaRes2.manifest.catalogRows, 2, 'Only modified m_302 and new m_303 should be exported');
    assert.equal(deltaRes2.manifest.endRevision, 4);

    // Additive multi-channel check (default pruneMissing=false): uploading a second channel DB must NEVER delete entries from channel 1!
    const channelBInput = path.join(tmpBase, 'channel-b.ndjson');
    fs.writeFileSync(
      channelBInput,
      [
        JSON.stringify({ media_id: 'm_401', tmdb_id: 401, media_type: 'movie', meta: { title: 'Channel B Movie', year: 2025 } }),
      ].join('\n') + '\n',
      'utf8'
    );
    const channelBRes = await runBulkCatalogImport({
      inputPath: channelBInput,
      format: 'ndjson',
      outDir: path.join(tmpBase, 'channel-b-out'),
      keyVersion: 1,
      startRevision: 5,
      dryRun: true,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      stateFilePath: stateFile,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(channelBRes.manifest.catalogRows, 1, 'Channel B movie must be exported');
    assert.equal(channelBRes.manifest.tombstoneCatalogRows, 0, 'Default additive mode MUST NOT tombstone entries from other channels');

    // Third run (opt-in pruneMissing=true): m_302 re-keyed (TMDB ID corrected -> m_399), m_301 & m_303 unchanged -> 1 new row + 1 auto-tombstone for m_302!
    const deltaInput3 = path.join(tmpBase, 'delta3.ndjson');
    fs.writeFileSync(
      deltaInput3,
      [
        JSON.stringify({ media_id: 'm_301', tmdb_id: 301, media_type: 'movie', meta: { title: 'Unchanged Movie', year: 2020 } }),
        JSON.stringify({ media_id: 'm_399', tmdb_id: 399, media_type: 'movie', meta: { title: 'Corrected TMDB Movie', year: 2021 } }),
        JSON.stringify({ media_id: 'm_303', tmdb_id: 303, media_type: 'movie', meta: { title: 'Brand New Movie', year: 2026 } }),
      ].join('\n') + '\n',
      'utf8'
    );
    const deltaOut3 = path.join(tmpBase, 'delta-out-3');
    const deltaRes3 = await runBulkCatalogImport({
      inputPath: deltaInput3,
      format: 'ndjson',
      outDir: deltaOut3,
      keyVersion: 1,
      startRevision: 5,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      stateFilePath: stateFile,
      pruneMissing: true,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(deltaRes3.manifest.catalogRows, 1, 'Only re-keyed m_399 should be upserted');
    assert.equal(deltaRes3.manifest.tombstoneCatalogRows, 1, 'Removed old m_302 must emit an auto-tombstone');
    assert.equal(deltaRes3.manifest.skippedUnchangedRows, 2);
    assert.ok(deltaRes3.manifest.estimatedD1Writes >= 10, 'estimatedD1Writes must account for catalog + tombstone indexes');
    const delta3Sql = fs.readFileSync(path.join(deltaOut3, deltaRes3.manifest.chunks[0].file), 'utf8');
    assert.ok(delta3Sql.includes("is_deleted = 1") && delta3Sql.includes("WHERE media_id = 'm_302'"), 'Auto-tombstone SQL must mark m_302 deleted');

    // Quota pause test (D1 code 7500 -> clean pausedByQuota result with resumeAfterMs)
    const quotaPauseRes = runUploadD1Bulk({
      dbName: 'teleport-db',
      chunksDir: deltaOut3,
      backupDir: path.join(tmpBase, 'quota-bkp'),
      skipPreflight: true,
      execCommand: (_cmd, args) => {
        if (args.includes('export')) {
          const outArg = args.find((a) => a.startsWith('--output='))!;
          fs.writeFileSync(outArg.slice('--output='.length), '-- mock backup\n', 'utf8');
          return { status: 0, stdout: 'ok', stderr: '' };
        }
        return {
          status: 1,
          stdout: '',
          stderr: "Your account has exceeded D1's free tier daily row write limit. [code: 7500]",
        };
      },
    });
    assert.equal(quotaPauseRes.pausedByQuota, true);
    assert.equal(quotaPauseRes.pauseReason, 'D1_QUOTA_7500');
    assert.ok((quotaPauseRes.resumeAfterMs ?? 0) > Date.now(), 'resumeAfterMs must point to next UTC reset');

    // Season-Packing (--pack-seasons): 3 episodes of season 1 -> 1 packed media_sources row (season=1, episode=0)
    const packedInput = path.join(tmpBase, 'packed.ndjson');
    fs.writeFileSync(
      packedInput,
      [
        JSON.stringify({ kind: 'catalog', media_id: 'tv_900', tmdb_id: 900, media_type: 'tv', meta: { title: 'Packed Show', year: 2025 } }),
        JSON.stringify({ kind: 'sources', media_id: 'tv_900', tmdb_id: 900, season: 1, episode: 1, sources: [{ source_id: 's1e1' }] }),
        JSON.stringify({ kind: 'sources', media_id: 'tv_900', tmdb_id: 900, season: 1, episode: 2, sources: [{ source_id: 's1e2' }] }),
        JSON.stringify({ kind: 'sources', media_id: 'tv_900', tmdb_id: 900, season: 1, episode: 3, sources: [{ source_id: 's1e3' }] }),
      ].join('\n') + '\n',
      'utf8'
    );
    const packedOut = path.join(tmpBase, 'packed-out');
    const packedRes = await runBulkCatalogImport({
      inputPath: packedInput,
      format: 'ndjson',
      outDir: packedOut,
      keyVersion: 1,
      startRevision: 1,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      packSeasons: true,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(packedRes.manifest.catalogRows, 1);
    assert.equal(packedRes.manifest.sourcesRows, 1, 'All 3 episodes of season 1 must pack into 1 single media_sources row!');

    // Multi-Channel Merger: merges sources[] for overlapping movie m_603 across 2 channels without overwriting
    const chA = path.join(tmpBase, 'ch-a.ndjson');
    const chB = path.join(tmpBase, 'ch-b.ndjson');
    const mergedOut = path.join(tmpBase, 'merged.ndjson');
    fs.writeFileSync(
      chA,
      [
        JSON.stringify({ kind: 'catalog', media_id: 'm_603', tmdb_id: 603, media_type: 'movie', meta: { title: 'The Matrix', year: 1999 } }),
        JSON.stringify({ kind: 'sources', media_id: 'm_603', tmdb_id: 603, season: 0, episode: 0, sources: [{ source_id: 'chA_1080p' }] }),
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      chB,
      [
        JSON.stringify({ kind: 'catalog', media_id: 'm_603', tmdb_id: 603, media_type: 'movie', meta: { title: 'The Matrix', year: 1999 } }),
        JSON.stringify({ kind: 'sources', media_id: 'm_603', tmdb_id: 603, season: 0, episode: 0, sources: [{ source_id: 'chB_4k' }, { source_id: 'chA_1080p' }] }),
      ].join('\n') + '\n',
      'utf8'
    );
    const mergeRes = await mergeCatalogFiles({ inputs: [chA, chB], outputPath: mergedOut });
    assert.equal(mergeRes.uniqueCatalogItems, 1);
    assert.equal(mergeRes.mergedSourceEntries, 2, 'Overlapping movie must combine chA_1080p + chB_4k and deduplicate duplicate source_id');
    assert.equal(mergeRes.deduplicatedSources, 1);

    // Encrypted Static-Asset Snapshot Exporter (0 D1 writes!)
    const snapDir = path.join(tmpBase, 'snap-assets');
    const snapManifest = await exportCatalogSnapshot({
      inputPath: mergedOut,
      outDir: snapDir,
      keyVersion: 1,
      snapshotRevisionId: 100,
      dbEpochId: 'ep_test_snap',
      appKeyBytes: appKey,
    });
    assert.equal(snapManifest.total_items, 1);
    assert.equal(snapManifest.parts.length, 1);
    assert.ok(fs.existsSync(path.join(snapDir, 'tp-snap-manifest.json')));
    assert.ok(fs.existsSync(path.join(snapDir, snapManifest.parts[0].file)));

    // Encrypted Vault Backup & Restore roundtrip (scrypt + AES-256-GCM)
    const vaultSrcDir = path.join(tmpBase, 'vault-src');
    const vaultRestoredDir = path.join(tmpBase, 'vault-restored');
    const vaultBkpFile = path.join(tmpBase, 'keys-backup.tpvault.enc');
    const genVault = await generateInitialVault(vaultSrcDir, true);
    const expBkp = exportEncryptedVaultBackup(vaultSrcDir, vaultBkpFile, 'Strong-Test-Passphrase-2026!');
    assert.ok(expBkp.fileCount >= 5);
    assert.throws(
      () => restoreEncryptedVaultBackup(vaultBkpFile, vaultRestoredDir, 'Wrong-Passphrase-999!', true),
      /VAULT_BACKUP_DECRYPT_FAILED/
    );
    const restRes = restoreEncryptedVaultBackup(vaultBkpFile, vaultRestoredDir, 'Strong-Test-Passphrase-2026!', true);
    assert.equal(restRes.restoredCount, expBkp.fileCount);
    assert.equal(
      fs.readFileSync(path.join(vaultRestoredDir, 'admin_ed25519_public.key'), 'utf8').trim(),
      genVault.adminPublicKeyB64u
    );
    assert.equal(
      fs.readFileSync(path.join(vaultRestoredDir, 'live_app_key.key'), 'utf8'),
      fs.readFileSync(genVault.files.liveAppKeyFile, 'utf8')
    );
    console.log('[PASS] 6. Local Delta-Update Diffing (--state-file) & Encrypted Vault Backup/Restore (scrypt + AES-256-GCM)');

    // 7. Duplicate-row deduplication: uniqueCatalogRows / uniqueSourcesRows prevent false-positive POST_IMPORT_VERIFICATION_FAILED
    const dupNdjson = path.join(tmpBase, 'duplicates.ndjson');
    const dupChunksDir = path.join(tmpBase, 'dup-chunks');
    const dupBackupDir = path.join(tmpBase, 'dup-backups');
    const dupCheckpoint = path.join(tmpBase, 'dup-checkpoint.json');
    fs.writeFileSync(
      dupNdjson,
      [
        JSON.stringify({ kind: 'catalog', media_id: 'm_101', tmdb_id: 101, media_type: 'movie', meta: { title: 'Dup Movie A v1', year: 2020 } }),
        JSON.stringify({ kind: 'catalog', media_id: 'm_101', tmdb_id: 101, media_type: 'movie', meta: { title: 'Dup Movie A v2', year: 2020 } }),
        JSON.stringify({ kind: 'catalog', media_id: 'm_102', tmdb_id: 102, media_type: 'movie', meta: { title: 'Unique Movie B', year: 2021 } }),
        JSON.stringify({ kind: 'sources', media_id: 'm_101', tmdb_id: 101, season: 0, episode: 0, sources: [{ source_id: 'src_dup_1' }] }),
        JSON.stringify({ kind: 'sources', media_id: 'm_101', tmdb_id: 101, season: 0, episode: 0, sources: [{ source_id: 'src_dup_2' }] }),
        JSON.stringify({ kind: 'sources', media_id: 'm_102', tmdb_id: 102, season: 0, episode: 0, sources: [{ source_id: 'src_uniq_1' }] }),
      ].join('\n') + '\n',
      'utf8'
    );
    const dupImport = await runBulkCatalogImport({
      inputPath: dupNdjson,
      format: 'ndjson',
      outDir: dupChunksDir,
      keyVersion: 1,
      startRevision: 1,
      dryRun: false,
      mapInvalidIds: false,
      maxRowsPerChunk: 500,
      maxChunkBytes: 9_500_000,
      appKeyBytes: appKey,
      repoRoot: process.cwd(),
    });
    assert.equal(dupImport.manifest.catalogRows, 3, 'catalogRows tracks total emitted upserts');
    assert.equal(dupImport.manifest.uniqueCatalogRows, 2, 'uniqueCatalogRows tracks deduplicated media_id count');
    assert.equal(dupImport.manifest.sourcesRows, 3, 'sourcesRows tracks total emitted source upserts');
    assert.equal(dupImport.manifest.uniqueSourcesRows, 2, 'uniqueSourcesRows tracks deduplicated (media_id, season, episode) count');

    const dupDb = new DatabaseSync(':memory:');
    await ensureSchema({ DB: new SqliteD1Adapter(dupDb) });
    dupDb.exec(migrationSql);
    const dupMockExec = (_cmd: string, args: string[]): CommandExecResult => {
      if (args.includes('export')) {
        const outEq = args.find((a) => a.startsWith('--output='));
        const outPath = outEq ? outEq.slice('--output='.length) : args[args.indexOf('--output') + 1];
        fs.writeFileSync(outPath, '-- mock backup\n', 'utf8');
        return { status: 0, stdout: 'exported', stderr: '' };
      }
      if (args.includes('--command')) {
        const sql = args[args.indexOf('--command') + 1];
        const rows = dupDb.prepare(sql).all();
        return { status: 0, stdout: JSON.stringify([{ results: rows, success: true }]), stderr: '' };
      }
      const fileEq = args.find((a) => a.startsWith('--file='));
      const fileIdx = args.indexOf('--file');
      if (fileEq || fileIdx !== -1) {
        const sqlPath = fileEq ? fileEq.slice('--file='.length) : args[fileIdx + 1];
        dupDb.exec(fs.readFileSync(sqlPath, 'utf8'));
        return { status: 0, stdout: 'ok', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'unexpected args' };
    };
    const dupUploadRes = runUploadD1Bulk({
      dbName: 'teleport-dup-test',
      chunksDir: dupChunksDir,
      backupDir: dupBackupDir,
      checkpointPath: dupCheckpoint,
      execCommand: dupMockExec,
    });
    assert.equal(dupUploadRes.verification?.verified, true, 'Post-import verification must pass using deduplicated unique counts');
    assert.equal(dupUploadRes.verification?.remoteCatalogCount, 2);
    assert.equal(dupUploadRes.verification?.expectedMinCatalogRows, 2);
    assert.equal(dupUploadRes.verification?.remoteSourcesCount, 2);
    assert.equal(dupUploadRes.verification?.expectedMinSourcesRows, 2);
    dupDb.close();
    console.log('[PASS] 7. Duplicate-key deduplication (uniqueCatalogRows/uniqueSourcesRows) prevents false POST_IMPORT_VERIFICATION_FAILED');

    // ========================================================================
    // 8. CWE-377 / CWE-732 Hardening: Private 0700 Dirs, 0600 Files, Symlink & Owner Guards
    // ========================================================================
    const prevXdgState = process.env.XDG_STATE_HOME;
    try {
      // 8a. Default paths never point into predictable /tmp/teleport-import and honor XDG_STATE_HOME
      delete process.env.XDG_STATE_HOME;
      const defaultOutNoXdg = getDefaultOutDir();
      const defaultMapNoXdg = getDefaultIdMapOut();
      const expectedHomeBase = path.join(os.homedir(), '.local', 'state', 'teleport-import');
      assert.equal(defaultOutNoXdg, path.join(expectedHomeBase, 'chunks'));
      assert.equal(defaultMapNoXdg, path.join(expectedHomeBase, 'id-mapping.ndjson'));
      assert.ok(!defaultOutNoXdg.startsWith('/tmp/teleport-import'));
      assert.ok(!defaultMapNoXdg.startsWith('/tmp/teleport-import'));

      const fakeXdgState = path.join(tmpBase, 'xdg-state');
      process.env.XDG_STATE_HOME = fakeXdgState;
      const cliDefaults = parseBulkImportCliArgs(
        ['--input', ndjsonPath, '--key-version', '1', '--start-revision', '1'],
        process.cwd()
      );
      assert.equal(cliDefaults.outDir, path.join(fakeXdgState, 'teleport-import', 'chunks'));
      assert.equal(getDefaultIdMapOut(), path.join(fakeXdgState, 'teleport-import', 'id-mapping.ndjson'));

      // Explicit overrides + repo-out guard still work
      const explicitOut = path.join(tmpBase, 'explicit-override-chunks');
      const explicitMap = path.join(tmpBase, 'explicit-override-id-map.ndjson');
      const cliExplicit = parseBulkImportCliArgs(
        ['--input', ndjsonPath, '--key-version', '1', '--start-revision', '1', '--out-dir', explicitOut, '--id-map-out', explicitMap],
        process.cwd()
      );
      assert.equal(cliExplicit.outDir, explicitOut);
      assert.equal(cliExplicit.idMapOutPath, explicitMap);
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: ndjsonPath,
            format: 'ndjson',
            outDir: path.join(process.cwd(), 'tmp-forbidden-repo-out'),
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: false,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
            repoRoot: process.cwd(),
          }),
        /OUTPUT_INSIDE_REPO_FORBIDDEN/
      );

      // 8b. Pre-existing open 0755 dirs are tightened to 0700; all generated files get 0600
      const openOutDir = path.join(tmpBase, 'open-chunks');
      const openBackupDir = path.join(tmpBase, 'open-backups');
      const openMapDir = path.join(tmpBase, 'open-map-dir');
      const openStateDir = path.join(tmpBase, 'open-state-dir');
      fs.mkdirSync(openOutDir, { mode: 0o755 });
      fs.chmodSync(openOutDir, 0o755);
      fs.mkdirSync(openBackupDir, { mode: 0o755 });
      fs.chmodSync(openBackupDir, 0o755);
      fs.mkdirSync(openMapDir, { mode: 0o755 });
      fs.chmodSync(openMapDir, 0o755);
      fs.mkdirSync(openStateDir, { mode: 0o755 });
      fs.chmodSync(openStateDir, 0o755);
      const permMapPath = path.join(openMapDir, 'id-mapping.ndjson');
      const permStatePath = path.join(openStateDir, 'import-state.json');

      const permImportRes = await runBulkCatalogImport({
        inputPath: badIdPath,
        format: 'ndjson',
        outDir: openOutDir,
        keyVersion: 1,
        startRevision: 1,
        dryRun: false,
        mapInvalidIds: true,
        idMapOutPath: permMapPath,
        stateFilePath: permStatePath,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(fs.lstatSync(openOutDir).mode & 0o777, 0o700, 'outDir must be tightened to 0700');
      assert.equal(fs.lstatSync(openMapDir).mode & 0o777, 0o700, 'idMap parent dir must be tightened to 0700');
      assert.equal(fs.lstatSync(openStateDir).mode & 0o777, 0o700, 'stateFile parent dir must be tightened to 0700');
      for (const ch of permImportRes.manifest.chunks) {
        assert.equal(
          fs.lstatSync(path.join(openOutDir, ch.file)).mode & 0o777,
          0o600,
          `SQL chunk ${ch.file} must have mode 0600`
        );
      }
      assert.equal(fs.lstatSync(permImportRes.manifestPath!).mode & 0o777, 0o600, 'manifest.json must have mode 0600');
      assert.equal(fs.lstatSync(permMapPath).mode & 0o777, 0o600, 'id-mapping.ndjson must have mode 0600');
      assert.equal(fs.lstatSync(permStatePath).mode & 0o777, 0o600, 'state file must have mode 0600');

      const permCheckpoint = path.join(openOutDir, 'upload-checkpoint.json');
      const permUploadRes = runUploadD1Bulk({
        dbName: 'teleport-perm-test',
        chunksDir: openOutDir,
        backupDir: openBackupDir,
        checkpointPath: permCheckpoint,
        skipPreflight: true,
        nowMs: 1700000099000,
        execCommand: (_cmd, args) => {
          if (args.includes('export')) {
            const outArg = args.find((a) => a.startsWith('--output='))!;
            const outFile = outArg.slice('--output='.length);
            fs.writeFileSync(outFile, '-- mock world-readable dump\nSELECT 1;\n', { encoding: 'utf8', mode: 0o644 });
            fs.chmodSync(outFile, 0o644);
            return { status: 0, stdout: 'ok', stderr: '' };
          }
          if (args.includes('--command')) {
            return {
              status: 0,
              stdout: JSON.stringify([{ results: [{ catalog_count: 10, sources_count: 10, catalog_revision_id: 999 }] }]),
              stderr: '',
            };
          }
          return { status: 0, stdout: 'ok', stderr: '' };
        },
      });
      assert.equal(fs.lstatSync(openBackupDir).mode & 0o777, 0o700, 'backupDir must be tightened to 0700');
      assert.equal(fs.lstatSync(permUploadRes.backupFile).mode & 0o777, 0o600, 'D1 backup file must be locked to 0600');
      assert.equal(fs.lstatSync(permCheckpoint).mode & 0o777, 0o600, 'upload-checkpoint.json must have mode 0600');

      // writeExclusiveFile0600 refuses to overwrite an existing file (O_EXCL)
      const exclPath = path.join(openOutDir, 'excl-test.sql');
      writeExclusiveFile0600(exclPath, 'SELECT 1;\n');
      assert.equal(fs.lstatSync(exclPath).mode & 0o777, 0o600);
      assert.throws(() => writeExclusiveFile0600(exclPath, 'OVERWRITE;\n'), (err: NodeJS.ErrnoException) => err.code === 'EEXIST');
      assert.equal(fs.readFileSync(exclPath, 'utf8'), 'SELECT 1;\n');

      // 8c. Symlink rejection (fail-closed) across import & upload paths
      const victimDir = path.join(tmpBase, 'victim-dir');
      fs.mkdirSync(victimDir, { mode: 0o700 });
      const victimManifest = path.join(victimDir, 'manifest.json');
      fs.writeFileSync(victimManifest, '{"keep":true}\n', 'utf8');
      const symOutDir = path.join(tmpBase, 'sym-out-dir');
      fs.symlinkSync(victimDir, symOutDir);
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: ndjsonPath,
            format: 'ndjson',
            outDir: symOutDir,
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: false,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
          }),
        /PRIVATE_DIR_SYMLINK_FORBIDDEN/
      );
      assert.equal(fs.existsSync(victimManifest), true, 'Symlink target must never be modified or unlinked');

      const danglingOutDir = path.join(tmpBase, 'dangling-out-dir');
      fs.symlinkSync(path.join(tmpBase, 'does-not-exist-target'), danglingOutDir);
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: ndjsonPath,
            format: 'ndjson',
            outDir: danglingOutDir,
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: false,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
          }),
        /PRIVATE_DIR_SYMLINK_FORBIDDEN/
      );

      // Symlinked id-mapping.ndjson & stateFile & stale 0001.sql
      const victimFile = path.join(tmpBase, 'victim-file.txt');
      fs.writeFileSync(victimFile, 'DO_NOT_TOUCH\n', 'utf8');
      const symIdMap = path.join(tmpBase, 'sym-id-map.ndjson');
      fs.symlinkSync(victimFile, symIdMap);
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: badIdPath,
            format: 'ndjson',
            outDir: path.join(tmpBase, 'sym-map-out'),
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: true,
            idMapOutPath: symIdMap,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
          }),
        /PRIVATE_FILE_SYMLINK_FORBIDDEN/
      );
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'DO_NOT_TOUCH\n');

      const symState = path.join(tmpBase, 'sym-state.json');
      fs.symlinkSync(victimFile, symState);
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: ndjsonPath,
            format: 'ndjson',
            outDir: path.join(tmpBase, 'sym-state-out'),
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: false,
            stateFilePath: symState,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
          }),
        /PRIVATE_FILE_SYMLINK_FORBIDDEN/
      );

      const staleSymDir = path.join(tmpBase, 'stale-sym-dir');
      fs.mkdirSync(staleSymDir, { mode: 0o700 });
      fs.symlinkSync(victimFile, path.join(staleSymDir, '0001.sql'));
      await assert.rejects(
        () =>
          runBulkCatalogImport({
            inputPath: ndjsonPath,
            format: 'ndjson',
            outDir: staleSymDir,
            keyVersion: 1,
            startRevision: 1,
            dryRun: false,
            mapInvalidIds: false,
            maxRowsPerChunk: 500,
            maxChunkBytes: 9_500_000,
            appKeyBytes: appKey,
          }),
        /PRIVATE_FILE_SYMLINK_FORBIDDEN/
      );

      // Symlinked chunksDir, backupDir, and backupFile rejected by upload-d1-bulk
      assert.throws(
        () =>
          runUploadD1Bulk({
            dbName: 'teleport-sym-test',
            chunksDir: symOutDir,
            skipPreflight: true,
          }),
        /PRIVATE_DIR_SYMLINK_FORBIDDEN/
      );

      const symBackupDir = path.join(tmpBase, 'sym-backup-dir');
      fs.symlinkSync(victimDir, symBackupDir);
      assert.throws(
        () =>
          runUploadD1Bulk({
            dbName: 'teleport-sym-bkp',
            chunksDir: openOutDir,
            backupDir: symBackupDir,
            checkpointPath: path.join(tmpBase, 'sym-bkp-ckpt.json'),
            skipPreflight: true,
          }),
        /PRIVATE_DIR_SYMLINK_FORBIDDEN/
      );

      const symBackupFileDir = path.join(tmpBase, 'sym-bkp-file-dir');
      fs.mkdirSync(symBackupFileDir, { mode: 0o700 });
      fs.symlinkSync(victimFile, path.join(symBackupFileDir, 'teleport-sym-bkp2-backup-1700000000000.sql'));
      assert.throws(
        () =>
          runUploadD1Bulk({
            dbName: 'teleport-sym-bkp2',
            chunksDir: openOutDir,
            backupDir: symBackupFileDir,
            checkpointPath: path.join(tmpBase, 'sym-bkp2-ckpt.json'),
            skipPreflight: true,
            nowMs: 1700000000000,
          }),
        /PRIVATE_FILE_SYMLINK_FORBIDDEN/
      );

      // Wrong-owner guard (when running non-root, /tmp is owned by uid 0)
      if (typeof process.getuid === 'function' && process.getuid() !== 0) {
        assert.throws(() => ensurePrivateDir0700(os.tmpdir(), 'tmpRoot'), /PRIVATE_DIR_WRONG_OWNER/);
      }

      console.log('[PASS] 8. CWE-377/CWE-732 hardening (private 0700 dirs, 0600 files, O_EXCL/O_NOFOLLOW, symlink & owner guards)');
    } finally {
      if (prevXdgState === undefined) {
        delete process.env.XDG_STATE_HOME;
      } else {
        process.env.XDG_STATE_HOME = prevXdgState;
      }
    }

    // ========================================================================
    // 9. Delta Allowlist Skip, Partial Chunk State Promotion, Pack-Mode Guard & Studio Python Helpers
    // ========================================================================
    const prevPepper = process.env.USER_ID_PEPPER;
    try {
      process.env.USER_ID_PEPPER = 'regression-pepper-allowlist-delta-test-2026';

      // 9a. zk_source_allowlist MUST NOT re-emit unchanged refs on delta updates once zkAllowlistSynced=true
      const allowStatePath = path.join(tmpBase, 'allow-delta-state.json');
      const allowIn1 = path.join(tmpBase, 'allow-in-1.ndjson');
      fs.writeFileSync(
        allowIn1,
        [
          JSON.stringify({
            media_id: 'm_701',
            tmdb_id: 701,
            media_type: 'movie',
            meta: { title: 'Allow Film 1', year: 2022 },
            sources: {
              sources: [{ source_id: 's701', file_id: 'tg_export_-1002222333444_101' }],
            },
          }),
          JSON.stringify({
            media_id: 'm_702',
            tmdb_id: 702,
            media_type: 'movie',
            meta: { title: 'Allow Film 2', year: 2023 },
            sources: {
              sources: [{ source_id: 's702', file_id: 'tg_export_-1002222333444_102' }],
            },
          }),
        ].join('\n') + '\n',
        'utf8'
      );
      const allowRes1 = await runBulkCatalogImport({
        inputPath: allowIn1,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'allow-out-1'),
        keyVersion: 1,
        startRevision: 1,
        dryRun: false,
        mapInvalidIds: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        stateFilePath: allowStatePath,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(allowRes1.manifest.allowlistRows, 2, 'Initial import must seed all 2 zk_source_allowlist refs');
      const allowOut1Sql = allowRes1.manifest.chunks
        .map((c) => fs.readFileSync(path.join(tmpBase, 'allow-out-1', c.file), 'utf8'))
        .join('\n');
      const firstAllowIdx = allowOut1Sql.indexOf('INSERT OR IGNORE INTO zk_source_allowlist');
      const firstSourceIdx = allowOut1Sql.indexOf('INSERT INTO media_sources');
      assert.ok(firstAllowIdx >= 0 && firstSourceIdx >= 0, 'Both zk_source_allowlist and media_sources inserts must exist');
      assert.ok(
        firstAllowIdx < firstSourceIdx,
        'zk_source_allowlist must be emitted BEFORE media_sources so partial uploads are immediately playable'
      );
      const savedAllowState = JSON.parse(fs.readFileSync(allowStatePath, 'utf8'));
      assert.equal(savedAllowState.zkAllowlistSynced, true);
      assert.equal(savedAllowState.packSeasons, true);

      // Delta update: 2 unchanged + 1 new movie -> ONLY 1 allowlist row emitted!
      const allowIn2 = path.join(tmpBase, 'allow-in-2.ndjson');
      fs.writeFileSync(
        allowIn2,
        [
          fs.readFileSync(allowIn1, 'utf8').trim(),
          JSON.stringify({
            media_id: 'm_703',
            tmdb_id: 703,
            media_type: 'movie',
            meta: { title: 'Allow Film 3', year: 2026 },
            sources: {
              sources: [{ source_id: 's703', file_id: 'tg_export_-1002222333444_103' }],
            },
          }),
        ].join('\n') + '\n',
        'utf8'
      );
      const allowRes2 = await runBulkCatalogImport({
        inputPath: allowIn2,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'allow-out-2'),
        keyVersion: 1,
        startRevision: 10,
        dryRun: false,
        mapInvalidIds: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        stateFilePath: allowStatePath,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(allowRes2.manifest.catalogRows, 1);
      assert.equal(allowRes2.manifest.sourcesRows, 1);
      assert.equal(allowRes2.manifest.skippedUnchangedRows, 4, '2 catalog + 2 sources unchanged must be skipped');
      assert.equal(allowRes2.manifest.allowlistRows, 1, 'Delta run must emit allowlist ONLY for the 1 newly added source');

      // Legacy state file without zkAllowlistSynced MUST perform 1-time full allowlist seed safely
      const legacyStatePath = path.join(tmpBase, 'legacy-no-allowlist-flag.json');
      const legacyRaw = JSON.parse(fs.readFileSync(allowStatePath, 'utf8'));
      delete legacyRaw.zkAllowlistSynced;
      fs.writeFileSync(legacyStatePath, JSON.stringify(legacyRaw), { mode: 0o600 });
      const legacyRes = await runBulkCatalogImport({
        inputPath: allowIn2,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'allow-out-legacy'),
        keyVersion: 1,
        startRevision: 20,
        dryRun: true,
        mapInvalidIds: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        stateFilePath: legacyStatePath,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(legacyRes.manifest.catalogRows, 0, 'Unchanged catalog rows stay skipped');
      assert.equal(legacyRes.manifest.allowlistRows, 3, 'Legacy state without zkAllowlistSynced seeds all 3 allowlist refs once');

      // 9b. Partial chunk state promotion: pausing after chunk 0001.sql persists its entries in stateFile
      const partialStatePath = path.join(tmpBase, 'partial-state.json');
      const partialPendingPath = path.join(tmpBase, 'partial-pending.json');
      const partialOutDir = path.join(tmpBase, 'partial-out');
      const partialRes1 = await runBulkCatalogImport({
        inputPath: allowIn2,
        format: 'ndjson',
        outDir: partialOutDir,
        keyVersion: 1,
        startRevision: 1,
        dryRun: false,
        mapInvalidIds: false,
        maxRowsPerChunk: 2,
        maxChunkBytes: 9_500_000,
        stateFilePath: partialStatePath,
        pendingStateOutPath: partialPendingPath,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.ok(partialRes1.manifest.chunkCount >= 3, 'Should split into multiple chunks');
      assert.equal(fs.existsSync(partialStatePath), false, 'stateFile must not be written before upload confirmation');
      const promo = promoteCompletedChunksIntoDeltaState(
        partialStatePath,
        partialPendingPath,
        ['0001.sql'],
        false
      );
      assert.equal(promo.promotedEntries, 3, 'Chunk 0001.sql batched all 3 catalog state keys');
      const afterPartialDry = await runBulkCatalogImport({
        inputPath: allowIn2,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'partial-out-2'),
        keyVersion: 1,
        startRevision: 100,
        dryRun: true,
        mapInvalidIds: false,
        maxRowsPerChunk: 2,
        maxChunkBytes: 9_500_000,
        stateFilePath: partialStatePath,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(afterPartialDry.manifest.skippedUnchangedRows, 3, 'Entries from promoted 0001.sql must be skipped on next run');
      assert.equal(afterPartialDry.manifest.catalogRows, 0, 'Already-uploaded catalog rows from 0001.sql must not be re-exported');
      assert.equal(afterPartialDry.manifest.sourcesRows, 3, 'Only unuploaded sources rows must remain');

      // 9c. deltaPackModeMismatch detection when flipping packSeasons true -> false on TV show
      const tvPackState = path.join(tmpBase, 'tv-pack-state.json');
      await runBulkCatalogImport({
        inputPath: packedInput,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'tv-pack-1'),
        keyVersion: 1,
        startRevision: 1,
        dryRun: false,
        mapInvalidIds: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        stateFilePath: tvPackState,
        packSeasons: true,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      const tvMismatchDry = await runBulkCatalogImport({
        inputPath: packedInput,
        format: 'ndjson',
        outDir: path.join(tmpBase, 'tv-pack-2'),
        keyVersion: 1,
        startRevision: 10,
        dryRun: true,
        mapInvalidIds: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 9_500_000,
        stateFilePath: tvPackState,
        packSeasons: false,
        appKeyBytes: appKey,
        repoRoot: process.cwd(),
      });
      assert.equal(tvMismatchDry.manifest.deltaPackModeMismatch, true, 'Flipping packSeasons must set deltaPackModeMismatch=true');

      // 9d. Python Setup Studio helpers: delta state inspection, partial promotion, migration column parser, quota/fresh-worker detection
      const pyTestScript = `
import json, os, sys, tempfile
from pathlib import Path
sys.path.insert(0, os.path.abspath("tools/teleport-setup-flatpak/app"))
from studio_modules.helpers_core import (
    inspect_local_delta_state,
    promote_delta_state_from_pending,
    parse_add_column_statement,
    extract_table_columns_from_create_sql,
)
from studio_modules.helpers_diagnostics import (
    is_d1_daily_write_quota_output,
    is_worker_not_deployed_yet_error,
    translate_teleport_cli_error,
    detect_local_auth_hints,
    parse_wrangler_whoami_output,
    parse_gh_auth_status_output,
    parse_gh_secret_names_output,
    pick_best_teleport_github_repo,
    normalize_color_scheme,
    classify_dropped_file_path,
    build_redacted_diagnostic_report,
)

with tempfile.TemporaryDirectory() as td:
    st_path = Path(td) / "state.json"
    pend_path = Path(td) / "pending.json"
    assert inspect_local_delta_state(str(st_path))["entry_count"] == 0
    # Legacy state without explicit packSeasons -> inferred from src:tv_1:1:0
    st_path.write_text(json.dumps({"version": 1, "updatedAtMs": 1, "entries": {"cat:tv_1": "a", "src:tv_1:1:0": "b"}}))
    info = inspect_local_delta_state(str(st_path))
    assert info["entry_count"] == 2 and info["pack_seasons"] is True and info["zk_allowlist_synced"] is False

    # Partial promotion + full commit stripping chunkStateKeys
    pend_path.write_text(json.dumps({
        "version": 1, "updatedAtMs": 2, "packSeasons": True, "zkAllowlistSynced": True,
        "entries": {"cat:tv_1": "a", "src:tv_1:1:0": "b", "cat:m_9": "c", "cat:m_10": "d"},
        "chunkStateKeys": {"0001.sql": ["cat:m_9"], "0002.sql": ["cat:m_10"]},
    }))
    p1, r1 = promote_delta_state_from_pending(str(st_path), str(pend_path), ["0001.sql"], full_commit=False)
    assert p1 == 1 and r1 == 0
    mid = json.loads(st_path.read_text())
    assert "cat:m_9" in mid["entries"] and "cat:m_10" not in mid["entries"] and "chunkStateKeys" not in mid
    p2, _ = promote_delta_state_from_pending(str(st_path), str(pend_path), full_commit=True)
    assert p2 == 4
    fin = json.loads(st_path.read_text())
    assert "cat:m_10" in fin["entries"] and fin["zkAllowlistSynced"] is True and "chunkStateKeys" not in fin

    # Symlink rejection via O_NOFOLLOW in inspect_local_delta_state & promote_delta_state_from_pending
    sym_state = Path(td) / "sym-state.json"
    sym_pend = Path(td) / "sym-pending.json"
    sym_state.symlink_to(st_path)
    sym_pend.symlink_to(pend_path)
    assert inspect_local_delta_state(str(sym_state))["entry_count"] == 0
    psym, rsym = promote_delta_state_from_pending(str(st_path), str(sym_pend), ["0001.sql"], full_commit=False)
    assert psym == 0 and rsym == 0

    # Local auth hints (Cloudflare Wrangler & GitHub CLI): metadata-only, Flatpak host-home aware, O_NOFOLLOW safe
    fake_home = Path(td) / "fake_home"
    (fake_home / ".config" / ".wrangler" / "config").mkdir(parents=True)
    (fake_home / ".config" / "gh").mkdir(parents=True)
    w_cfg = fake_home / ".config" / ".wrangler" / "config" / "default.toml"
    g_cfg = fake_home / ".config" / "gh" / "hosts.yml"
    w_cfg.write_text('oauth_token = "dummy-local-oauth"\\nrefresh_token = "dummy-local-refresh"\\nexpiration_time = "2020-01-01T00:00:00Z"\\n')
    g_cfg.write_text("github.com:\\n    git_protocol: https\\n    user: alice-dev\\n    oauth_token: dummy-gh-val\\n")
    hints = detect_local_auth_hints(home_dir=fake_home, env={"XDG_CONFIG_HOME": str(Path(td) / "flatpak_xdg")})
    assert hints["cloudflare"]["hint"] == "likely_logged_in" and hints["cloudflare"]["auth_mode"] == "oauth"
    assert hints["github"]["hint"] == "likely_logged_in" and hints["github"]["account"] == "alice-dev"
    assert "dummy-local-oauth" not in json.dumps(hints) and "dummy-gh-val" not in json.dumps(hints)

    # Expired wrangler token without refresh_token -> likely_expired
    w_cfg.write_text('oauth_token = "dummy-local-oauth"\\nexpiration_time = "2020-01-01T00:00:00Z"\\n')
    hints_exp = detect_local_auth_hints(home_dir=fake_home, env={})
    assert hints_exp["cloudflare"]["hint"] == "likely_expired"

    # Env vars override missing files
    hints_env = detect_local_auth_hints(home_dir=Path(td) / "empty_home", env={"CLOUDFLARE_API_TOKEN": "dummy-env", "GH_TOKEN": "dummy-env"})
    assert hints_env["cloudflare"]["hint"] == "likely_logged_in" and hints_env["cloudflare"]["auth_mode"] == "api_token"
    assert hints_env["github"]["hint"] == "likely_logged_in"

    # Symlink rejection for auth config files
    sym_home = Path(td) / "sym_home"
    (sym_home / ".config" / ".wrangler" / "config").mkdir(parents=True)
    (sym_home / ".config" / "gh").mkdir(parents=True)
    (sym_home / ".config" / ".wrangler" / "config" / "default.toml").symlink_to(w_cfg)
    (sym_home / ".config" / "gh" / "hosts.yml").symlink_to(g_cfg)
    hints_sym = detect_local_auth_hints(home_dir=sym_home, env={})
    assert hints_sym["cloudflare"]["hint"] == "none" and hints_sym["github"]["hint"] == "none"

# Migration 0002 ADD COLUMN & CREATE TABLE parser
assert parse_add_column_statement("ALTER TABLE system_meta ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;") == ("system_meta", "schema_version")
cols = extract_table_columns_from_create_sql(
    "CREATE TABLE system_meta (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL DEFAULT 2, pq_epoch INTEGER DEFAULT 0)"
)
assert "schema_version" in cols and "pq_epoch" in cols and "primary" not in cols

# Diagnostics helpers
assert is_d1_daily_write_quota_output("HTTP 503: D1_DAILY_WRITE_LIMIT_EXCEEDED") is True
assert is_d1_daily_write_quota_output("exceeded D1's free tier daily row write limit [code: 7500]") is True
assert is_d1_daily_write_quota_output("normal ok output") is False
assert is_worker_not_deployed_yet_error("workers.api.error.script_not_found [code: 10007]") is True
assert "Cloudflare-Tageslimit" in translate_teleport_cli_error("HTTP 503 D1_DAILY_WRITE_LIMIT_EXCEEDED", "fallback")
assert "noch nicht erstmals gestartet" in translate_teleport_cli_error("code: 10007", "fallback")

# Wrangler whoami parser (OAuth single account, API token multi-account, logged_out, expired, missing_cli)
cf_ok = parse_wrangler_whoami_output(0, (
    "Getting User settings...\\n"
    "You are logged in with an OAuth Token, associated with the email max@example.org.\\n"
    "┌──────────────┬──────────────────────────────────┐\\n"
    "│ Account Name │ Account ID                       │\\n"
    "├──────────────┼──────────────────────────────────┤\\n"
    "│ Privat       │ 0123456789abcdef0123456789abcdef │\\n"
    "└──────────────┴──────────────────────────────────┘\\n"
))
assert cf_ok["status"] == "logged_in" and cf_ok["logged_in"] is True
assert cf_ok["email"] == "max@example.org" and cf_ok["auth_mode"] == "oauth"
assert len(cf_ok["accounts"]) == 1 and cf_ok["multi_account"] is False

cf_multi = parse_wrangler_whoami_output(0, (
    "You are logged in with an API Token.\\n"
    "| Account Name | Account ID |\\n"
    "| Work A | 11111111111111111111111111111111 |\\n"
    "| Work B | 22222222222222222222222222222222 |\\n"
))
assert cf_multi["status"] == "logged_in" and cf_multi["auth_mode"] == "api_token" and cf_multi["multi_account"] is True
assert parse_wrangler_whoami_output(1, "You are not authenticated. Please run \`wrangler login\`.")["status"] == "logged_out"
assert parse_wrangler_whoami_output(1, "Authentication error: token has expired")["status"] == "expired"
assert parse_wrangler_whoami_output(-1, "Befehl konnte nicht gestartet werden")["status"] == "missing_cli"

# GitHub CLI auth status parser (multi-account active pick, missing workflow scope, expired, logged_out, missing_cli)
gh_multi = parse_gh_auth_status_output(0, (
    "github.com\\n"
    "  ✓ Logged in to github.com account olduser (keyring)\\n"
    "  - Active account: false\\n"
    "  - Token scopes: 'read:org'\\n\\n"
    "  ✓ Logged in to github.com account alice (keyring)\\n"
    "  - Active account: true\\n"
    "  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'\\n"
))
assert gh_multi["status"] == "logged_in" and gh_multi["account"] == "alice" and gh_multi["missing_scopes"] == []

gh_scope = parse_gh_auth_status_output(0, (
    "github.com\\n"
    "  ✓ Logged in to github.com account bob (keyring)\\n"
    "  - Active account: true\\n"
    "  - Token scopes: 'read:org', 'repo'\\n"
))
assert gh_scope["status"] == "missing_scopes" and gh_scope["missing_scopes"] == ["workflow"]
assert parse_gh_auth_status_output(1, "You are not logged into any GitHub hosts.")["status"] == "logged_out"
assert parse_gh_auth_status_output(1, "The token in default is invalid. Please re-authenticate.")["status"] == "expired"
assert parse_gh_auth_status_output(-1, "Befehl konnte nicht gestartet werden")["status"] == "missing_cli"

# GitHub secret names parser (JSON & tabular fallback)
assert parse_gh_secret_names_output(0, '[{"name":"ANDROID_KEY_ALIAS"},{"name":"ANDROID_KEYSTORE_BASE64"}]') == [
    "ANDROID_KEYSTORE_BASE64", "ANDROID_KEY_ALIAS"
]
assert parse_gh_secret_names_output(0, "NAME\\tUPDATED\\nANDROID_KEY_PASSWORD\\t2026-01-01\\nANDROID_KEYSTORE_PASSWORD\\t2026-01-01\\n") == [
    "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_PASSWORD"
]
assert parse_gh_secret_names_output(1, "HTTP 403") is None

# Best TelePort GitHub repo picker
picked = pick_best_teleport_github_repo([
    {"nameWithOwner": "other/TelePort", "isFork": False, "pushedAt": "2026-12-28T00:00:00Z"},
    {"nameWithOwner": "alice/teleport-notes", "isFork": False, "pushedAt": "2026-12-29T00:00:00Z"},
    {"nameWithOwner": "alice/TelePort", "isFork": True, "pushedAt": "2026-12-27T00:00:00Z"},
    {"nameWithOwner": "alice/other-app", "isFork": False, "pushedAt": "2026-12-29T10:00:00Z"},
], current_user="alice")
assert picked == "alice/TelePort"

# Color scheme normalization
assert normalize_color_scheme("DARK") == "dark"
assert normalize_color_scheme("light") == "light"
assert normalize_color_scheme("unknown") == "system"
assert normalize_color_scheme(None) == "system"

# Drag & Drop file/directory classifier
assert classify_dropped_file_path("/tmp/catalog.ndjson") == "catalog"
assert classify_dropped_file_path("/tmp/movies.sqlite3") == "catalog"
assert classify_dropped_file_path("/tmp/my-keys.tpvault.enc") == "vault_backup"
assert classify_dropped_file_path("/tmp/readme.txt") == "unknown"
assert classify_dropped_file_path(os.getcwd()) == "repo_dir"

# Redacted diagnostic report builder (caps lines and redacts sensitive URL params/tokens)
diag_txt = build_redacted_diagnostic_report(
    {"in_flatpak": True, "worker_host": "demo.workers.dev", "db_name": "teleport-db", "cf_status": "logged_in", "gh_status": "logged_in (@alice)"},
    "line1\\nhttps://example.test/#inv=aaaaaaaaaaaaaaaa\\nline3",
    max_log_lines=2,
)
assert "Diagnosebericht" in diag_txt and "Flatpak-Sandbox" in diag_txt
assert "line1" not in diag_txt and "line3" in diag_txt
assert "aaaaaaaaaaaaaaaa" not in diag_txt and "[REDACTED]" in diag_txt
print("PY_STUDIO_HELPERS_OK")
`;
      const pyOut = execFileSync('python3', ['-c', pyTestScript], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });
      assert.ok(pyOut.includes('PY_STUDIO_HELPERS_OK'), 'Python Studio helper checks must pass');
      console.log('[PASS] 9. Delta zk_source_allowlist skip, partial chunk promotion, packSeasons guard & Setup Studio Python helpers');
    } finally {
      if (prevPepper === undefined) {
        delete process.env.USER_ID_PEPPER;
      } else {
        process.env.USER_ID_PEPPER = prevPepper;
      }
    }

    console.log('\nALL PAKET 4 BULK IMPORT & D1 UPLOAD TESTS PASSED');
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
