#!/usr/bin/env npx tsx
/**
 * TelePort Cloudflare Workers Free-Tier Simulator & Log/Quota Analyzer
 *
 * Simulates real multi-user TelePort traffic directly against the assembled Cloudflare Worker
 * inside Node.js (zero external dependencies — uses `node:sqlite`, `node:vm`, `node:crypto`,
 * and `node:perf_hooks`), in BOTH real Cloudflare runtime modes:
 *   1. `workers.dev`   — `caches.default` is a NO-OP (exact real Cloudflare *.workers.dev behavior)
 *   2. `custom-domain` — `caches.default` is active AND enforces zone-hostname matching
 *
 * Usage:
 *   npx tsx scripts/simulate-cf-worker-free.ts
 *   npx tsx scripts/simulate-cf-worker-free.ts --json
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assembleWorkerFromModules } from './build-worker.mjs';
import { buildR2SnapshotManifestSigningBytes } from '../src/crypto/teleport-crypto-v2';

// ---------------------------------------------------------------------------
// Cloudflare Workers Free-Tier Hard Limits (2025/2026)
// ---------------------------------------------------------------------------
const CF_FREE_LIMITS = {
  workerRequestsPerDay: 100_000,
  workerCpuMsPerInvocation: 10,
  workerSubrequestsPerInvocation: 50,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  kvReadsPerDay: 100_000,
  kvWritesPerDay: 1_000,
  kvDeletesPerDay: 1_000,
  kvListsPerDay: 1_000,
} as const;

type SimMode = 'workers.dev' | 'custom-domain';

interface RequestMetrics {
  label: string;
  method: string;
  path: string;
  status: number;
  cpuMs: number;
  d1Subrequests: number;
  d1Statements: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  kvReads: number;
  kvWrites: number;
  kvDeletes: number;
  kvLists: number;
  edgeCacheHits: number;
  edgeCacheMisses: number;
  edgeCachePuts: number;
  edgeCacheWrongHost: number;
  scanWarnings: string[];
}

function bytesToB64u(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await webcrypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256B64u(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await webcrypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await webcrypto.subtle.sign('HMAC', key, enc.encode(msg)));
  return bytesToB64u(sig);
}

async function genEd25519() {
  const kp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as webcrypto.CryptoKeyPair;
  const rawPub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  return {
    publicKeyB64u: bytesToB64u(rawPub),
    sign: async (msg: string | Uint8Array): Promise<string> => {
      const mBytes = typeof msg === 'string' ? new TextEncoder().encode(msg) : msg;
      const sig = new Uint8Array(await webcrypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, mBytes));
      return bytesToB64u(sig);
    },
  };
}

function makeGcm02Envelope(bucketSize: number, seed: number): string {
  const out = new Uint8Array(1 + 16 + 12 + 16 + bucketSize + 16);
  out[0] = 0x02;
  for (let i = 1; i < out.length; i++) out[i] = ((seed * 29 + i * 13) & 0xff) || 1;
  return bytesToB64u(out);
}

// ---------------------------------------------------------------------------
// Instrumented D1 Adapter (tracks exact subrequests, rows read/written & query plans)
// ---------------------------------------------------------------------------
class InstrumentedD1Adapter {
  db: DatabaseSync;
  subrequests = 0;
  statements = 0;
  rowsRead = 0;
  rowsWritten = 0;
  scanWarnings: string[] = [];
  private checkedPlanCache = new Set<string>();

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  resetCounters() {
    this.subrequests = 0;
    this.statements = 0;
    this.rowsRead = 0;
    this.rowsWritten = 0;
    this.scanWarnings = [];
  }

  private inspectPlan(sql: string, params: unknown[]) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    const upper = norm.toUpperCase();
    if (!upper.startsWith('SELECT')) return;
    if (upper.includes('SQLITE_MASTER') || upper.includes('SYSTEM_META')) return;
    if (this.checkedPlanCache.has(norm)) return;
    this.checkedPlanCache.add(norm);
    try {
      const planRows = this.db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...(params as any[])) as Array<{ detail?: string }>;
      for (const r of planRows) {
        const detail = String(r?.detail || '');
        // Flag full-table scans on data tables (ignore tiny 1-row config tables)
        if (
          /\bSCAN\s+(media_catalog|media_sources|user_devices|watch_progress|watchlist|device_revocations|users)\b/i.test(
            detail
          ) &&
          !/USING\s+(COVERING\s+)?INDEX/i.test(detail)
        ) {
          this.scanWarnings.push(`${detail}  ::  ${norm.slice(0, 110)}`);
        }
        if (/USE TEMP B-TREE/i.test(detail)) {
          this.scanWarnings.push(`${detail}  ::  ${norm.slice(0, 110)}`);
        }
      }
    } catch {
      // ignore non-explainable statements
    }
  }

  private estimateSelectRowsRead(sql: string, returnedRows: number): number {
    // Cloudflare D1 bills at least 1 row read for index lookup / empty point lookup,
    // plus each returned row (and for aggregates/EXISTS at least 1).
    if (returnedRows > 0) return returnedRows;
    const upper = sql.trim().toUpperCase();
    return upper.startsWith('SELECT') ? 1 : 0;
  }

  prepare(sql: string) {
    const self = this;
    const makeBound = (params: unknown[]) => ({
      sql,
      params,
      bind(...nextParams: unknown[]) {
        return makeBound(nextParams);
      },
      async first() {
        self.subrequests += 1;
        self.statements += 1;
        self.inspectPlan(sql, params);
        const row = self.db.prepare(sql).get(...(params as any[]));
        self.rowsRead += self.estimateSelectRowsRead(sql, row !== undefined ? 1 : 0);
        return row === undefined ? null : row;
      },
      async all() {
        self.subrequests += 1;
        self.statements += 1;
        self.inspectPlan(sql, params);
        const results = self.db.prepare(sql).all(...(params as any[]));
        self.rowsRead += self.estimateSelectRowsRead(sql, results.length);
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        self.subrequests += 1;
        self.statements += 1;
        const info = self.db.prepare(sql).run(...(params as any[]));
        const changes = Number(info.changes || 0);
        self.rowsWritten += changes;
        // Writes with WHERE clauses also read at least 1 row
        if (/\b(UPDATE|DELETE)\b/i.test(sql)) self.rowsRead += Math.max(1, changes);
        return { success: true, results: [], meta: { changes } };
      },
    });
    return makeBound([]);
  }

  async batch(stmts: Array<{ sql: string; params: unknown[] }>) {
    this.subrequests += 1; // D1 batch = 1 Worker subrequest round-trip!
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      for (const s of stmts) {
        this.statements += 1;
        const trimmed = s.sql.trim().toUpperCase();
        const compiled = this.db.prepare(s.sql);
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          this.inspectPlan(s.sql, s.params);
          const results = compiled.all(...(s.params as any[]));
          this.rowsRead += this.estimateSelectRowsRead(s.sql, results.length);
          out.push({ success: true, results, meta: { changes: 0 } });
        } else {
          const info = compiled.run(...(s.params as any[]));
          const changes = Number(info.changes || 0);
          this.rowsWritten += changes;
          if (/\b(UPDATE|DELETE)\b/i.test(s.sql)) this.rowsRead += Math.max(1, changes);
          out.push({ success: true, results: [], meta: { changes } });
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

// ---------------------------------------------------------------------------
// Instrumented Cloudflare KV Adapter
// ---------------------------------------------------------------------------
class InstrumentedKvAdapter {
  private store = new Map<string, { value: string; metadata: Record<string, unknown> | null }>();
  reads = 0;
  writes = 0;
  deletes = 0;
  lists = 0;

  resetCounters() {
    this.reads = 0;
    this.writes = 0;
    this.deletes = 0;
    this.lists = 0;
  }

  seed(key: string, value: string, metadata: Record<string, unknown> | null = null) {
    this.store.set(key, { value, metadata });
  }

  async get(key: string) {
    this.reads += 1;
    return this.store.has(key) ? this.store.get(key)!.value : null;
  }

  async getWithMetadata(key: string) {
    this.reads += 1;
    const hit = this.store.get(key);
    return hit ? { value: hit.value, metadata: hit.metadata } : { value: null, metadata: null };
  }

  async put(key: string, value: string, opts?: { metadata?: Record<string, unknown> }) {
    this.writes += 1;
    this.store.set(key, { value: String(value), metadata: opts?.metadata ?? null });
  }

  async delete(key: string) {
    this.deletes += 1;
    this.store.delete(key);
  }

  async list(opts?: { prefix?: string }) {
    this.lists += 1;
    const prefix = String(opts?.prefix || '');
    const keys = [...this.store.keys()]
      .filter((k) => !prefix || k.startsWith(prefix))
      .map((name) => ({ name }));
    return { keys, list_complete: true };
  }
}

// ---------------------------------------------------------------------------
// Dual-Mode Cloudflare Edge Cache (`caches.default`) Simulator
// ---------------------------------------------------------------------------
class InstrumentedEdgeCache {
  private mode: SimMode;
  private zoneHost: string;
  private store = new Map<string, { body: string; status: number; headers: Array<[string, string]>; expiresAt: number }>();
  hits = 0;
  misses = 0;
  puts = 0;
  wrongHostIgnored = 0;

  constructor(mode: SimMode, zoneHost: string) {
    this.mode = mode;
    this.zoneHost = zoneHost.toLowerCase();
  }

  resetCounters() {
    this.hits = 0;
    this.misses = 0;
    this.puts = 0;
    this.wrongHostIgnored = 0;
  }

  private normalizeUrl(reqOrUrl: string | Request): URL | null {
    try {
      return new URL(typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url);
    } catch {
      return null;
    }
  }

  async match(reqOrUrl: string | Request): Promise<Response | undefined> {
    if (this.mode === 'workers.dev') {
      // Exact Cloudflare platform behavior: caches.default is a NO-OP on *.workers.dev!
      this.misses += 1;
      return undefined;
    }
    const parsed = this.normalizeUrl(reqOrUrl);
    if (!parsed || parsed.hostname.toLowerCase() !== this.zoneHost) {
      this.wrongHostIgnored += 1;
      this.misses += 1;
      return undefined;
    }
    const entry = this.store.get(parsed.href);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) this.store.delete(parsed.href);
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return new Response(entry.body, {
      status: entry.status,
      headers: new Headers(entry.headers),
    });
  }

  async put(reqOrUrl: string | Request, response: Response): Promise<void> {
    if (this.mode === 'workers.dev') {
      // Exact Cloudflare platform behavior: NO-OP on *.workers.dev
      return;
    }
    const parsed = this.normalizeUrl(reqOrUrl);
    if (!parsed || parsed.hostname.toLowerCase() !== this.zoneHost) {
      this.wrongHostIgnored += 1;
      return;
    }
    const cc = String(response.headers.get('Cache-Control') || '');
    const maxAgeMatch = cc.match(/(?:s-maxage|max-age)=(\d+)/i);
    if (!maxAgeMatch || Number(maxAgeMatch[1]) <= 0) {
      return;
    }
    const body = await response.clone().text();
    const headers: Array<[string, string]> = [];
    response.headers.forEach((v, k) => headers.push([k, v]));
    this.store.set(parsed.href, {
      body,
      status: response.status,
      headers,
      expiresAt: Date.now() + Number(maxAgeMatch[1]) * 1000,
    });
    this.puts += 1;
  }
}

// ---------------------------------------------------------------------------
// Load Worker into Isolated V8 VM (simulating a single Cloudflare Isolate)
// ---------------------------------------------------------------------------
function bootWorkerIsolate(assembledSource: string, edgeCache: InstrumentedEdgeCache) {
  const transformed = assembledSource
    .replace(/import\s+\{\s*AsyncLocalStorage\s*\}\s+from\s+["']node:async_hooks["'];?/g, '')
    .replace(/export\s+default\s+/, 'globalThis.__TP_WORKER_DEFAULT__ = ')
    .replace(/export\s*\{[\s\S]*?\}\s*;?/g, '');

  const mockFetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

  const sandbox: Record<string, any> = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    AsyncLocalStorage,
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
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    fetch: mockFetch,
    caches: { default: edgeCache },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(transformed, sandbox, { filename: 'cf-free-sim-worker.js' });

  return {
    fetch: sandbox.__TP_WORKER_DEFAULT__.fetch as (
      req: Request,
      env: Record<string, any>,
      ctx: { waitUntil: (p: Promise<unknown>) => void }
    ) => Promise<Response>,
    scheduled: sandbox.__TP_WORKER_DEFAULT__.scheduled as (
      event: Record<string, any>,
      env: Record<string, any>,
      ctx: { waitUntil: (p: Promise<unknown>) => void }
    ) => Promise<void>,
    ensureSchema: sandbox.ensureTeleportV1Schema as (env: Record<string, any>) => Promise<void>,
  };
}

// ---------------------------------------------------------------------------
// Run Full Simulation for one Mode (`workers.dev` or `custom-domain`)
// ---------------------------------------------------------------------------
async function runSimulation(mode: SimMode, assembledSource: string) {
  const origin =
    mode === 'workers.dev'
      ? 'https://teleport.example.workers.dev'
      : 'https://stream.teleport.example';
  const zoneHost = new URL(origin).hostname;

  const sqlite = new DatabaseSync(':memory:');
  const d1 = new InstrumentedD1Adapter(sqlite);
  const kv = new InstrumentedKvAdapter();
  const edgeCache = new InstrumentedEdgeCache(mode, zoneHost);

  const adminKp = await genEd25519();
  const SESSION_SECRET = 'sim-session-secret-0123456789abcdef';
  const USER_ID_PEPPER = 'sim-user-pepper-0123456789abcdef';

  const env: Record<string, any> = {
    DB: d1,
    MOVIE_SAVED: kv,
    AUTH_BOT_TOKEN: '111111:SIM_AUTH_BOT_TOKEN_0000000000',
    BOT_TOKEN: '111111:SIM_AUTH_BOT_TOKEN_0000000000',
    BOT_USERNAME: 'SimTelePortBot',
    WEBHOOK_SECRET: 'sim-webhook-secret',
    WEBAPP_URL: origin,
    USER_ID_PEPPER,
    SESSION_HMAC_SECRET: SESSION_SECRET,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    PAIRING_POW_DIFFICULTY: '8',
  };

  // Bootstrap exact V1 schema + V2 migration in a bootstrap isolate (simulating pre-existing prod D1)
  const bootstrapIsolate = bootWorkerIsolate(assembledSource, edgeCache);
  await bootstrapIsolate.ensureSchema(env);
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0002_schema_v2_slabs_pq.sql'),
    'utf8'
  );
  sqlite.exec(migrationSql);

  // Seed 250 movies, 250 sources, 5 users/devices, 1 revoked device, and KV snapshot
  const now = Date.now();
  const dbEpochId = 'ep_sim_2026';
  sqlite
    .prepare(
      `UPDATE system_meta SET current_key_version = 1, min_write_key_version = 1, catalog_revision_id = 250, db_epoch_id = ?, updated_at = ? WHERE id = 1`
    )
    .run(dbEpochId, now);

  const insertCatalog = sqlite.prepare(
    `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at)
     VALUES (?, ?, 'movie', ?, 1, 0, 0, ?, ?)`
  );
  const insertSource = sqlite.prepare(
    `INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at)
     VALUES (?, ?, 0, 0, ?, 1, 0, 0, ?, ?)`
  );
  sqlite.exec('BEGIN');
  for (let i = 1; i <= 250; i++) {
    const mediaId = `m_${1000 + i}`;
    insertCatalog.run(mediaId, 1000 + i, i, makeGcm02Envelope(1024, i), now);
    insertSource.run(mediaId, 1000 + i, i, makeGcm02Envelope(1024, i + 500), now);
  }
  sqlite
    .prepare(
      `INSERT OR REPLACE INTO storage_channels (channel_id, role, is_active, created_at) VALUES ('-100999888777', 'storage', 1, ?)`
    )
    .run(now);

  const users: Array<{ userHash: string; deviceId: string; sessionToken: string }> = [];
  for (let u = 1; u <= 5; u++) {
    const userHash = `uh_sim_user_${u}`;
    const deviceId = `dev_sim_${u}`;
    sqlite
      .prepare(
        `INSERT INTO allowed_users (user_hash, role, status, started_bots_mask, created_at, updated_at)
         VALUES (?, 'member', 'active', 3, ?, ?)`
      )
      .run(userHash, now, now);
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'web', ?, ?, ?, 'sig', 'wuk', '', NULL, ?, ?)`
      )
      .run(userHash, deviceId, `Web ${u}`, `pub_${u}`, `xpub_${u}`, now, now);
    const payloadB64u = bytesToB64u(
      new TextEncoder().encode(
        JSON.stringify({
          uh: userHash,
          did: deviceId,
          exp: now + 86400_000,
        })
      )
    );
    const sig = await hmacSha256B64u(SESSION_SECRET, `tp1s.${payloadB64u}`);
    users.push({ userHash, deviceId, sessionToken: `tp1s.${payloadB64u}.${sig}` });
  }

  // Revoked device (in device_revocations -> immediate 403 via 1-Query Auth-JOIN)
  const revokedDevId = 'dev_sim_revoked';
  sqlite
    .prepare(
      `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
       VALUES (?, ?, 'android_tv', 'Revoked TV', 'pub_rev', 'xpub_rev', 'sig', 'wuk', '', NULL, ?, ?)`
    )
    .run(users[0].userHash, revokedDevId, now, now);
  sqlite
    .prepare(
      `INSERT INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at)
       VALUES (?, ?, 1, ?)`
    )
    .run(revokedDevId, users[0].userHash, now);
  const revPayload = bytesToB64u(
    new TextEncoder().encode(
      JSON.stringify({ uh: users[0].userHash, did: revokedDevId, exp: now + 86400_000 })
    )
  );
  const revokedToken = `tp1s.${revPayload}.${await hmacSha256B64u(SESSION_SECRET, `tp1s.${revPayload}`)}`;

  // Seed realistic user history (25 watch_progress + 15 watchlist rows -> head_revision_id = 40)
  // and active key_envelopes so Round 4 SQLite ETag short-circuit & key_envelopes plan are genuinely benchmarked.
  const insertProgress = sqlite.prepare(
    `INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at)
     VALUES (?, 'default', ?, 0, 0, ?, 1, ?, ?)`
  );
  const insertWatchlist = sqlite.prepare(
    `INSERT INTO watchlist (user_hash, profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at)
     VALUES (?, 'default', ?, ?, 1, 0, ?, ?)`
  );
  for (let p = 1; p <= 25; p++) {
    insertProgress.run(users[0].userHash, `m_${1000 + p}`, p, makeGcm02Envelope(128, 900 + p), now);
  }
  for (let w = 1; w <= 15; w++) {
    insertWatchlist.run(users[0].userHash, `m_${1050 + w}`, 25 + w, makeGcm02Envelope(128, 950 + w), now);
  }
  sqlite
    .prepare(
      `INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at)
       VALUES (?, 'default', 40, ?)`
    )
    .run(users[0].userHash, now);
  sqlite
    .prepare(
      `INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at)
       VALUES (?, ?, 1, 'active', ?, ?, ?), (?, '*', 1, 'active', ?, ?, ?)`
    )
    .run(
      users[0].userHash,
      users[0].deviceId,
      makeGcm02Envelope(96, 801),
      now,
      now,
      users[0].userHash,
      makeGcm02Envelope(96, 802),
      now,
      now
    );
  const insertWish = sqlite.prepare(
    `INSERT INTO media_wishes (wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at)
     VALUES (?, ?, 1, 'open', ?, ?, ?)`
  );
  for (let wi = 1; wi <= 5; wi++) {
    insertWish.run(`w_sim_${wi}`, users[wi % users.length].userHash, makeGcm02Envelope(128, 700 + wi), now - wi * 1000, now - wi * 1000);
  }
  sqlite.exec('COMMIT');

  // Seed KV encrypted catalog snapshot (manifest + 1 part)
  const part1Body = makeGcm02Envelope(4096, 77);
  const part1Digest = new Uint8Array(
    await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(part1Body))
  );
  const part1Sha = bytesToHex(part1Digest);
  const part1ShaB64u = bytesToB64u(part1Digest);
  const chunkPrefix = 's/0123456789abcdef0123456789abcdef/';
  const chunkEntry = {
    file: 'tp-snap-0001.bin',
    sha256: part1Sha,
    sha256_b64u: part1ShaB64u,
    bytes: part1Body.length,
    count: 250,
  };
  const unsignedManifest = {
    schema: 1,
    version: 1,
    envelope_version: '0x02',
    key_version: 1,
    snapshot_rev: 250,
    snapshot_revision_id: 250,
    chunk_prefix: chunkPrefix,
    db_epoch_id: dbEpochId,
    total_items: 250,
    created_at_ms: now,
    parts: [chunkEntry],
    chunks: [chunkEntry],
  };
  const sigBytes = buildR2SnapshotManifestSigningBytes({
    schema: 1,
    db_epoch_id: dbEpochId,
    key_version: 1,
    snapshot_rev: 250,
    chunk_prefix: chunkPrefix,
    total_items: 250,
    created_at_ms: now,
    chunks: [{ file: 'tp-snap-0001.bin', sha256_b64u: part1ShaB64u, bytes: part1Body.length, count: 250 }],
  } as any);
  const manifestSig = await adminKp.sign(sigBytes);
  kv.seed('tp_catalog_snapshot_v1:part:tp-snap-0001.bin', part1Body, { sha256: part1Sha });
  kv.seed(
    'tp_catalog_snapshot_v1:manifest',
    JSON.stringify({ ...unsignedManifest, admin_sig_b64u: manifestSig })
  );

  // Boot fresh Isolate #1
  let isolate = bootWorkerIsolate(assembledSource, edgeCache);
  let adminSeq = 0;

  const invoke = async (
    label: string,
    method: string,
    reqPath: string,
    opts: { token?: string; headers?: Record<string, string>; body?: unknown; adminSign?: boolean } = {}
  ): Promise<{ res: Response; metrics: RequestMetrics }> => {
    d1.resetCounters();
    kv.resetCounters();
    edgeCache.resetCounters();

    const headers = new Headers(opts.headers || {});
    headers.set('CF-Connecting-IP', '198.51.100.42');
    if (opts.token) {
      headers.set('Authorization', `Bearer ${opts.token}`);
    }
    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    if (opts.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    if (opts.adminSign) {
      adminSeq += 1;
      const ts = String(Date.now());
      const nonce = `sim_nonce_${adminSeq}_${Math.random().toString(36).slice(2, 10)}`;
      const bodyHash = await sha256Hex(rawBody);
      const urlObj = new URL(reqPath, origin);
      const sigMsg = [method.toUpperCase(), urlObj.pathname + urlObj.search, bodyHash, ts, nonce].join('\n');
      const sig = await adminKp.sign(sigMsg);
      headers.set('X-Admin-Timestamp', ts);
      headers.set('X-Admin-Nonce', nonce);
      headers.set('X-Admin-Signature', sig);
    }

    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) };
    const req = new Request(`${origin}${reqPath}`, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : rawBody || undefined,
    });

    const t0 = performance.now();
    const res = await isolate.fetch(req, env, ctx);
    await Promise.allSettled(pending);
    const cpuMs = performance.now() - t0;

    return {
      res,
      metrics: {
        label,
        method,
        path: reqPath,
        status: res.status,
        cpuMs,
        d1Subrequests: d1.subrequests,
        d1Statements: d1.statements,
        d1RowsRead: d1.rowsRead,
        d1RowsWritten: d1.rowsWritten,
        kvReads: kv.reads,
        kvWrites: kv.writes,
        kvDeletes: kv.deletes,
        kvLists: kv.lists,
        edgeCacheHits: edgeCache.hits,
        edgeCacheMisses: edgeCache.misses,
        edgeCachePuts: edgeCache.puts,
        edgeCacheWrongHost: edgeCache.wrongHostIgnored,
        scanWarnings: [...d1.scanWarnings],
      },
    };
  };

  const results: RequestMetrics[] = [];

  // 1. Cold-Start Request (Auth + Schema Check + Catalog Delta Sync 250 items)
  const r1 = await invoke(
    '1. Cold-Start Catalog Sync (250 items)',
    'GET',
    '/api/v1/catalog/sync?since_revision=0&limit=250',
    { token: users[0].sessionToken }
  );
  results.push(r1.metrics);
  const catalogEtag = r1.res.headers.get('ETag') || '';

  // 1b. Regression Guard: Catalog Page-2 (cursor_rev > 0) must NEVER re-run COUNT(1) full scan!
  const r1b = await invoke(
    '1b. Catalog Page-2 (no COUNT scan)',
    'GET',
    '/api/v1/catalog/sync?since_revision=0&cursor_rev=1&limit=250',
    { token: users[0].sessionToken }
  );
  results.push(r1b.metrics);
  if (r1b.metrics.d1RowsRead > 260) {
    throw new Error(
      `D1 Read-Storm regression: Catalog Page-2 read ${r1b.metrics.d1RowsRead} rows (expected <= 260; COUNT(1) full-table scan?)`
    );
  }

  // 2. Warm Isolate-RAM Hit (User 2 loads same 250 items -> 0 catalog D1 reads!)
  const r2 = await invoke(
    '2. Warm User-2 Catalog Sync (RAM Hit)',
    'GET',
    '/api/v1/catalog/sync?since_revision=0&limit=250',
    { token: users[1].sessionToken }
  );
  results.push(r2.metrics);

  // 3. Re-Sync ETag 304 (User 1 polls -> 304 Not Modified!)
  const r3 = await invoke(
    '3. Catalog Re-Sync (If-None-Match 304)',
    'GET',
    '/api/v1/catalog/sync?since_revision=250&limit=250',
    { token: users[0].sessionToken, headers: { 'If-None-Match': catalogEtag } }
  );
  results.push(r3.metrics);

  // 4. Sources Sync (250 items) + Warm RAM Hit
  const r4 = await invoke(
    '4. Sources Delta Sync (250 items)',
    'GET',
    '/api/v1/catalog/sync?scope=sources&since_revision=0&limit=250',
    { token: users[0].sessionToken }
  );
  results.push(r4.metrics);
  const sourcesEtag = r4.res.headers.get('ETag') || '';

  const r5 = await invoke(
    '5. Sources Re-Sync (If-None-Match 304)',
    'GET',
    '/api/v1/catalog/sync?scope=sources&since_revision=250&limit=250',
    { token: users[0].sessionToken, headers: { 'If-None-Match': sourcesEtag } }
  );
  results.push(r5.metrics);

  // 6. On-Play Lazy Sources (Miss -> RAM Hit -> 304)
  const r6 = await invoke(
    '6. Lazy Sources On-Play (Cold Miss)',
    'GET',
    '/api/media/m_1001/sources?season=0&episode=0',
    { token: users[0].sessionToken }
  );
  results.push(r6.metrics);
  const lazyEtag = r6.res.headers.get('ETag') || '';

  const r7 = await invoke(
    '7. Lazy Sources On-Play (User-2 RAM Hit)',
    'GET',
    '/api/media/m_1001/sources?season=0&episode=0',
    { token: users[1].sessionToken }
  );
  results.push(r7.metrics);

  const r8 = await invoke(
    '8. Lazy Sources Revalidate (ETag 304)',
    'GET',
    '/api/media/m_1001/sources?season=0&episode=0',
    { token: users[0].sessionToken, headers: { 'If-None-Match': lazyEtag } }
  );
  results.push(r8.metrics);

  // 7. KV Snapshot Bootstrap across 3 users (Manifest + Part -> RAM & Edge Cache!)
  const r9 = await invoke(
    '9. KV Snapshot Manifest (Cold KV Read)',
    'GET',
    '/api/v1/catalog/snapshot',
    { token: users[0].sessionToken }
  );
  results.push(r9.metrics);

  const r10 = await invoke(
    '10. KV Snapshot Part 1 (Cold KV Read)',
    'GET',
    '/api/v1/catalog/snapshot/tp-snap-0001.bin',
    { token: users[0].sessionToken }
  );
  results.push(r10.metrics);

  const r11 = await invoke(
    '11. KV Snapshot Manifest (User-2 RAM Hit)',
    'GET',
    '/api/v1/catalog/snapshot',
    { token: users[1].sessionToken }
  );
  results.push(r11.metrics);

  const r12 = await invoke(
    '12. KV Snapshot Part 1 (User-2 RAM Hit)',
    'GET',
    '/api/v1/catalog/snapshot/tp-snap-0001.bin',
    { token: users[1].sessionToken }
  );
  results.push(r12.metrics);

  // 8. Simulate Isolate Eviction (Fresh V8 Isolate #2 -> tests caches.default Edge Cache!)
  isolate = bootWorkerIsolate(assembledSource, edgeCache);

  const r13 = await invoke(
    '13. New Isolate: Catalog Sync (Edge Cache?)',
    'GET',
    '/api/v1/catalog/sync?since_revision=0&limit=250',
    { token: users[2].sessionToken }
  );
  results.push(r13.metrics);

  const r14 = await invoke(
    '14. New Isolate: KV Snap Part (Edge Cache?)',
    'GET',
    '/api/v1/catalog/snapshot/tp-snap-0001.bin',
    { token: users[2].sessionToken }
  );
  results.push(r14.metrics);

  // 8b. New Isolate Sources Sync (tests version=14 piggybacked schema cache -> 0 sqlite_master scan!)
  const r14b = await invoke(
    '14b. New Isolate: Sources 304 (v14 Schema)',
    'GET',
    '/api/v1/catalog/sync?scope=sources&since_revision=250&limit=250',
    { token: users[2].sessionToken, headers: { 'If-None-Match': sourcesEtag } }
  );
  results.push(r14b.metrics);

  // 9. Admin Re-Upload of UNCHANGED KV Snapshot Part (tests 1,000/day KV write dedupe!)
  const r15 = await invoke(
    '15. Admin Re-Upload Unchanged KV Part',
    'POST',
    '/api/v1/admin/catalog/snapshot',
    {
      adminSign: true,
      body: { kind: 'part', file: 'tp-snap-0001.bin', envelope_b64u: part1Body, sha256: part1Sha },
    }
  );
  results.push(r15.metrics);

  // 10. Revoked Device Immediate Block (1-Query Auth-JOIN -> 403!)
  const r16 = await invoke(
    '16. Revoked Device Check (1-Query 403)',
    'GET',
    '/api/v1/catalog/sync?since_revision=0&limit=10',
    { token: revokedToken }
  );
  results.push(r16.metrics);

  // 10b. User State & Household Profiles ETag 304 Benchmarks (Round 3)
  const r17 = await invoke(
    '17. User State Sync (Initial 200)',
    'GET',
    '/api/user/state?profile_id=default&since_revision=0',
    { token: users[0].sessionToken }
  );
  results.push(r17.metrics);
  const userStateEtag = r17.res.headers.get('ETag') || '';

  const r18 = await invoke(
    '18. User State Re-Sync (ETag 304)',
    'GET',
    '/api/user/state?profile_id=default&since_revision=0',
    { token: users[0].sessionToken, headers: { 'If-None-Match': userStateEtag } }
  );
  results.push(r18.metrics);

  const r19 = await invoke(
    '19. User Profiles (Initial 200)',
    'GET',
    '/api/user/profiles',
    { token: users[0].sessionToken }
  );
  results.push(r19.metrics);
  const profilesEtag = r19.res.headers.get('ETag') || '';

  const r20 = await invoke(
    '20. User Profiles Re-Sync (ETag 304)',
    'GET',
    '/api/user/profiles',
    { token: users[0].sessionToken, headers: { 'If-None-Match': profilesEtag } }
  );
  results.push(r20.metrics);

  // 10c. Envelopes Self Benchmark (Round 4: 0 USE TEMP B-TREE on key_envelopes)
  const r20b = await invoke(
    '20b. Envelopes Self (Initial 200)',
    'GET',
    '/api/v1/envelopes/self',
    { token: users[0].sessionToken }
  );
  results.push(r20b.metrics);
  const envEtag = r20b.res.headers.get('ETag') || '';

  const r20c = await invoke(
    '20c. Envelopes Self Re-Sync (ETag 304)',
    'GET',
    '/api/v1/envelopes/self',
    { token: users[0].sessionToken, headers: { 'If-None-Match': envEtag } }
  );
  results.push(r20c.metrics);

  // 10d. Devices & Community Wishes Benchmarks (Round 5: 0 TEMP B-TREE, Wishes RAM Hit + ETag 304)
  const r20d = await invoke(
    '20d. Devices List (Initial 200)',
    'GET',
    '/api/v1/devices',
    { token: users[0].sessionToken }
  );
  results.push(r20d.metrics);
  const devEtag = r20d.res.headers.get('ETag') || '';

  const r20e = await invoke(
    '20e. Devices List Re-Sync (ETag 304)',
    'GET',
    '/api/v1/devices',
    { token: users[0].sessionToken, headers: { 'If-None-Match': devEtag } }
  );
  results.push(r20e.metrics);

  const r20f = await invoke(
    '20f. Community Wishes (Cold D1 Indexed)',
    'GET',
    '/api/wishes?status=open',
    { token: users[0].sessionToken }
  );
  results.push(r20f.metrics);
  const wishEtag = r20f.res.headers.get('ETag') || '';

  const r20g = await invoke(
    '20g. Community Wishes (User-2 RAM Hit)',
    'GET',
    '/api/wishes?status=open',
    { token: users[1].sessionToken }
  );
  results.push(r20g.metrics);

  const r20h = await invoke(
    '20h. Community Wishes Re-Sync (ETag 304)',
    'GET',
    '/api/wishes?status=open',
    { token: users[0].sessionToken, headers: { 'If-None-Match': wishEtag } }
  );
  results.push(r20h.metrics);

  const r20i = await invoke(
    '20i. 0-D1 Catalog Head (200 Cold)',
    'GET',
    '/api/v1/catalog/head',
    { token: users[0].sessionToken }
  );
  results.push(r20i.metrics);
  const headBody = (await r20i.res.clone().json().catch(() => ({}))) as {
    catalog_head_rev?: number;
    db_epoch_id?: string;
  };
  const headEtag = r20i.res.headers.get('ETag') || '';
  const headFreshQuery =
    headBody.catalog_head_rev && headBody.db_epoch_id
      ? `?since_revision=${encodeURIComponent(String(headBody.catalog_head_rev))}&db_epoch_id=${encodeURIComponent(String(headBody.db_epoch_id))}`
      : '';

  const r20j = await invoke(
    '20j. 0-D1 Catalog Head (304 Fresh)',
    'GET',
    `/api/v1/catalog/head${headFreshQuery}`,
    { token: users[0].sessionToken, headers: headEtag ? { 'If-None-Match': headEtag } : {} }
  );
  results.push(r20j.metrics);

  // 11. Cron Tick (`*/2 * * * *` -> 720 ticks/day): measure Cold tick + Warm steady-state tick
  const runCronTick = async (label: string) => {
    d1.resetCounters();
    kv.resetCounters();
    edgeCache.resetCounters();
    const cronPending: Promise<unknown>[] = [];
    const tCron0 = performance.now();
    await isolate.scheduled(
      { cron: '*/2 * * * *', scheduledTime: Date.now() },
      env,
      { waitUntil: (p: Promise<unknown>) => cronPending.push(p) }
    );
    await Promise.allSettled(cronPending);
    const cronCpuMs = performance.now() - tCron0;
    const m: RequestMetrics = {
      label,
      method: 'CRON',
      path: 'scheduled()',
      status: 200,
      cpuMs: cronCpuMs,
      d1Subrequests: d1.subrequests,
      d1Statements: d1.statements,
      d1RowsRead: d1.rowsRead,
      d1RowsWritten: d1.rowsWritten,
      kvReads: kv.reads,
      kvWrites: kv.writes,
      kvDeletes: kv.deletes,
      kvLists: kv.lists,
      edgeCacheHits: edgeCache.hits,
      edgeCacheMisses: edgeCache.misses,
      edgeCachePuts: edgeCache.puts,
      edgeCacheWrongHost: edgeCache.wrongHostIgnored,
      scanWarnings: [...d1.scanWarnings],
    };
    results.push(m);
    return m;
  };
  await runCronTick('21a. Cron Tick Cold (1st after deploy)');
  const warmCronMetrics = await runCronTick('21b. Cron Tick Warm (steady 720/day)');

  // Daily Projection Model (per Active User per Day:
  //   1 app open (1 catalog 304 + 1 user-state sync + 2 lazy sources hits + 1 progress write)
  //   + 5% new onboarding users downloading KV snapshot + 1 daily snapshot update of 4 parts)
  const cronMetrics = warmCronMetrics;
  const warmCatalog304 = r3.metrics;
  const warmLazyHit = r7.metrics;
  const newIsolateCatalog = r13.metrics;
  const newIsolateSnapPart = r14.metrics;

  const projectDaily = (dailyActiveUsers: number) => {
    const cronTicks = 720;
    const reqsPerUser = 8; // open, 304 catalog, 304 sources, 2x lazy sources, 2x progress/state, 1x delivery
    const totalWorkerReqs = cronTicks + dailyActiveUsers * reqsPerUser;

    // Assume 85% warm isolate hits, 15% fresh isolate hits
    const d1ReadsPerUser =
      warmCatalog304.d1RowsRead * 2 +
      warmLazyHit.d1RowsRead * 2 +
      newIsolateCatalog.d1RowsRead * 0.15 +
      4; // user state reads
    const totalD1Reads = Math.round(cronTicks * cronMetrics.d1RowsRead + dailyActiveUsers * d1ReadsPerUser);
    const totalD1Writes = Math.round(cronTicks * cronMetrics.d1RowsWritten + dailyActiveUsers * 4);

    // KV: only 5% new users hit snapshot; 80% of those hit RAM/Edge Cache
    const totalKvReads = Math.round(
      cronTicks * cronMetrics.kvReads +
        dailyActiveUsers * 0.05 * (1 + newIsolateSnapPart.kvReads * 2) +
        4 // 1 daily admin snapshot check
    );
    const totalKvWrites = 5; // 1 daily snapshot update (4 changed parts + 1 manifest)

    return {
      dailyActiveUsers,
      workerRequests: totalWorkerReqs,
      workerReqPct: (totalWorkerReqs / CF_FREE_LIMITS.workerRequestsPerDay) * 100,
      d1RowsRead: totalD1Reads,
      d1ReadPct: (totalD1Reads / CF_FREE_LIMITS.d1RowsReadPerDay) * 100,
      d1RowsWritten: totalD1Writes,
      d1WritePct: (totalD1Writes / CF_FREE_LIMITS.d1RowsWrittenPerDay) * 100,
      kvReads: totalKvReads,
      kvReadPct: (totalKvReads / CF_FREE_LIMITS.kvReadsPerDay) * 100,
      kvWrites: totalKvWrites,
      kvWritePct: (totalKvWrites / CF_FREE_LIMITS.kvWritesPerDay) * 100,
    };
  };

  return {
    mode,
    origin,
    results,
    projections: [projectDaily(25), projectDaily(100), projectDaily(500)],
  };
}

function pad(str: string, len: number, right = false): string {
  const s = String(str);
  if (s.length >= len) return s.slice(0, len);
  return right ? ' '.repeat(len - s.length) + s : s + ' '.repeat(len - s.length);
}

function printReport(sim: Awaited<ReturnType<typeof runSimulation>>) {
  console.log(`\n==============================================================================================================`);
  console.log(`  CLOUDFLARE WORKERS FREE SIMULATOR — MODE: ${sim.mode.toUpperCase()} (${sim.origin})`);
  console.log(`==============================================================================================================`);
  console.log(
    `${pad('Scenario', 44)} | ${pad('HTTP', 4, true)} | ${pad('CPUms', 6, true)} | ${pad('D1Req', 5, true)} | ${pad('D1Rd', 5, true)} | ${pad('D1Wr', 4, true)} | ${pad('KVRd', 4, true)} | ${pad('KVWr', 4, true)} | ${pad('EdgeH/M', 7, true)}`
  );
  console.log('-'.repeat(110));

  const allWarnings: string[] = [];
  let maxCpu = 0;
  let maxSubreq = 0;
  let wrongHostCount = 0;

  for (const m of sim.results) {
    maxCpu = Math.max(maxCpu, m.cpuMs);
    maxSubreq = Math.max(maxSubreq, m.d1Subrequests + m.kvReads + m.kvWrites + m.kvDeletes);
    wrongHostCount += m.edgeCacheWrongHost;
    for (const w of m.scanWarnings) allWarnings.push(`[${m.label}] ${w}`);
    console.log(
      `${pad(m.label, 44)} | ${pad(String(m.status), 4, true)} | ${pad(m.cpuMs.toFixed(2), 6, true)} | ${pad(String(m.d1Subrequests), 5, true)} | ${pad(String(m.d1RowsRead), 5, true)} | ${pad(String(m.d1RowsWritten), 4, true)} | ${pad(String(m.kvReads), 4, true)} | ${pad(String(m.kvWrites), 4, true)} | ${pad(`${m.edgeCacheHits}/${m.edgeCacheMisses}`, 7, true)}`
    );
  }

  console.log('-'.repeat(110));
  console.log(
    `Peak CPU: ${maxCpu.toFixed(2)} ms (Free Limit: ${CF_FREE_LIMITS.workerCpuMsPerInvocation} ms) | Peak Subrequests: ${maxSubreq} (Limit: ${CF_FREE_LIMITS.workerSubrequestsPerInvocation}) | Wrong-Host Edge Keys: ${wrongHostCount} | Full-Table Scan Warnings: ${allWarnings.length}`
  );
  if (allWarnings.length > 0) {
    console.log('⚠️  SQLite Query Plan Warnings:');
    for (const w of allWarnings) console.log(`   - ${w}`);
  }

  console.log('\nDaily Cloudflare Free-Tier Quota Projection:');
  for (const p of sim.projections) {
    console.log(
      `  • ${pad(String(p.dailyActiveUsers), 3, true)} DAU: ` +
        `Worker=${p.workerRequests.toLocaleString()} (${p.workerReqPct.toFixed(2)}%) | ` +
        `D1-Rd=${p.d1RowsRead.toLocaleString()} (${p.d1ReadPct.toFixed(2)}%) | ` +
        `D1-Wr=${p.d1RowsWritten.toLocaleString()} (${p.d1WritePct.toFixed(2)}%) | ` +
        `KV-Rd=${p.kvReads.toLocaleString()} (${p.kvReadPct.toFixed(3)}%) | ` +
        `KV-Wr=${p.kvWrites}/${CF_FREE_LIMITS.kvWritesPerDay} (${p.kvWritePct.toFixed(2)}%)`
    );
  }
}

async function main() {
  const jsonFlag = process.argv.includes('--json');
  const assembled = assembleWorkerFromModules();
  if (!assembled) {
    throw new Error('assembleWorkerFromModules() returned null');
  }

  const workersDevSim = await runSimulation('workers.dev', assembled);
  const customDomainSim = await runSimulation('custom-domain', assembled);

  if (jsonFlag) {
    console.log(JSON.stringify({ limits: CF_FREE_LIMITS, workersDevSim, customDomainSim }, null, 2));
    return;
  }

  printReport(workersDevSim);
  printReport(customDomainSim);
}

main().catch((err) => {
  console.error('[CF-Free-Simulator ERROR]:', err);
  process.exit(1);
});
