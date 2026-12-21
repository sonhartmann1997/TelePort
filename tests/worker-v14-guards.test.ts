/**
 * TelePort V1.4-Final Worker-Guards & 0x02-Pairing Integration Test Suite
 * Tests all 3 deliverables from Masterplan v9 against an in-memory SQLite D1 harness
 * with migrations/0002_schema_v2_slabs_pq.sql applied:
 *   1. Atomic D1 DB.batch Catalog-CAS & Composite Keyset-Pagination (media_catalog & media_sources)
 *   2. Delivery-Routing-Guard (slab_id-only, JOIN slabs/storage_channels, device_revocations 5s cache,
 *      started_bots_mask BigInt failover, force_refresh: true FILE_REFERENCE_EXPIRED self-heal)
 *   3. Hardened initData (dedicated Auth-Bot, no duplicate keys, <=300s, tma:<sha256> replay)
 *      & 0x02 Pairing (/pow, /start, /lookup, /commit, idempotent /poll without session_token,
 *      first /auth/apk/verify wipe)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assembleWorkerFromModules } from '../scripts/build-worker.mjs';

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

async function hmacSha256Bytes(key: string | Uint8Array, msg: string | Uint8Array): Promise<Uint8Array> {
  const kBytes = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const mBytes = typeof msg === 'string' ? new TextEncoder().encode(msg) : msg;
  const cryptoKey = await webcrypto.subtle.importKey(
    'raw',
    kBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await webcrypto.subtle.sign('HMAC', cryptoKey, mBytes));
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

function makeValidX25519Pub(seed: number): string {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = ((seed * 41 + i * 7 + 3) & 0xff) || 5;
  b[31] &= 0x7f;
  return bytesToB64u(b);
}

function makeGcm02Envelope(bucketSize: number, seed: number): string {
  // [0x02][16B salt][12B nonce][16B kcommit][bucketSize cipher + 16B tag]
  const out = new Uint8Array(1 + 16 + 12 + 16 + bucketSize + 16);
  out[0] = 0x02;
  for (let i = 1; i < out.length; i++) out[i] = ((seed * 19 + i) & 0xff) || 1;
  return bytesToB64u(out);
}

function makeWrap02Envelope(plainLen: number, seed: number): string {
  // [0x02][32B eph_pub][16B salt][12B nonce][16B kcommit][plainLen + 16B tag]
  const out = new Uint8Array(93 + plainLen);
  out[0] = 0x02;
  for (let i = 1; i < out.length; i++) out[i] = ((seed * 31 + i) & 0xff) || 3;
  out[32] &= 0x7f;
  return bytesToB64u(out);
}

class SqliteD1Adapter {
  db: DatabaseSync;
  queryCount = 0;
  constructor(db: DatabaseSync) {
    this.db = db;
  }
  prepare(sql: string) {
    this.queryCount += 1;
    const db = this.db;
    const makeBound = (params: unknown[]) => ({
      sql,
      params,
      bind(...nextParams: unknown[]) {
        return makeBound(nextParams);
      },
      async first() {
        const stmt = db.prepare(sql);
        const row = stmt.get(...(params as any[]));
        return row === undefined ? null : row;
      },
      async all() {
        const stmt = db.prepare(sql);
        const results = stmt.all(...(params as any[]));
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const stmt = db.prepare(sql);
        const info = stmt.run(...(params as any[]));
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
          const results = compiled.all(...(s.params as any[]));
          out.push({ success: true, results, meta: { changes: 0 } });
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

function loadWorkerFetch(mockFetch: typeof fetch) {
  const assembled = assembleWorkerFromModules();
  if (!assembled) throw new Error('assembleWorkerFromModules returned null');
  const transformed = assembled
    .replace(/import\s+\{\s*AsyncLocalStorage\s*\}\s+from\s+["']node:async_hooks["'];?/g, '')
    .replace(
      /export\s+default\s+/,
      'globalThis.__TP_WORKER_DEFAULT__ = '
    )
    .replace(/export\s*\{[\s\S]*?\}\s*;?/g, '');
  const sandbox: Record<string, any> = {
    console,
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
    caches: undefined,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(transformed, sandbox, { filename: 'worker-v14-test.js' });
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
    ensureSchema: sandbox.ensureTeleportV1Schema as (db: unknown) => Promise<void>,
  };
}

async function buildSignedInitData(
  botToken: string,
  userObj: Record<string, unknown>,
  authDateSec: number,
  extraPairs: Array<[string, string]> = []
): Promise<string> {
  const pairs: Array<[string, string]> = [
    ['auth_date', String(authDateSec)],
    ['query_id', `AAH${authDateSec}`],
    ['user', JSON.stringify(userObj)],
    ...extraPairs,
  ];
  const checkLines = pairs.map(([k, v]) => `${k}=${v}`).sort();
  const secretKey = await hmacSha256Bytes('WebAppData', botToken);
  const hashHex = bytesToHex(await hmacSha256Bytes(secretKey, checkLines.join('\n')));
  return [
    ...pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`),
    `hash=${hashHex}`,
  ].join('&');
}

async function main() {
  const sqlite = new DatabaseSync(':memory:');
  const d1 = new SqliteD1Adapter(sqlite);

  const telegramCalls: Array<{ url: string; body: any }> = [];
  let nextDeliveredMsgId = 5000;
  let forceBot0403 = false;
  let forceBot0429 = false;
  let forceProtectContent400 = false;
  let forceBot0NoAdmin400 = false;
  let forceAllBotsNoAdmin400 = false;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
    telegramCalls.push({ url: urlStr, body: parsedBody });

    if (urlStr.includes('/getMe')) {
      const botName = urlStr.includes('POOL_BOT_1') ? 'PoolBotOne' : 'AuthMainBot';
      return new Response(JSON.stringify({ ok: true, result: { username: botName } }), { status: 200 });
    }
    if (urlStr.includes('/copyMessage')) {
      if (forceProtectContent400) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: the message can't be copied" }),
          { status: 400 }
        );
      }
      if (forceAllBotsNoAdmin400) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: not enough rights to send documents' }),
          { status: 400 }
        );
      }
      if (forceBot0NoAdmin400 && urlStr.includes('AUTH_BOT_TOKEN_SECRET')) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: CHAT_ADMIN_REQUIRED' }),
          { status: 400 }
        );
      }
      if (forceBot0429 && urlStr.includes('AUTH_BOT_TOKEN_SECRET')) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } }),
          { status: 429 }
        );
      }
      if (forceBot0403 && urlStr.includes('AUTH_BOT_TOKEN_SECRET')) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }),
          { status: 403 }
        );
      }
      nextDeliveredMsgId += 1;
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: nextDeliveredMsgId } }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/deleteMessages')) {
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    if (urlStr.includes('/sendMessage')) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9901 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  }) as typeof fetch;

  const { fetch: workerFetch, scheduled: workerScheduled, ensureSchema } = loadWorkerFetch(mockFetch);
  const adminKp = await genEd25519();

  const AUTH_BOT_TOKEN = '111111:AUTH_BOT_TOKEN_SECRET_XYZ';
  const POOL_BOT_1_TOKEN = '222222:POOL_BOT_1_TOKEN_SECRET_ABC';
  const USER_ID_PEPPER = 'test-pepper-v14-32bytes-0123456789';
  const SESSION_SECRET = 'test-session-secret-v14-0123456789';
  const kvStore = new Map<string, string>();
  const mockKv = {
    async get(key: string) {
      return kvStore.has(key) ? kvStore.get(key)! : null;
    },
    async put(key: string, value: string) {
      kvStore.set(key, String(value));
    },
    async delete(key: string) {
      kvStore.delete(key);
    },
  };

  const env: Record<string, any> = {
    DB: d1,
    MOVIE_SAVED: mockKv,
    AUTH_BOT_TOKEN,
    BOT_TOKEN: AUTH_BOT_TOKEN,
    BOT_USERNAME: 'AuthMainBot',
    WEBHOOK_SECRET: 'test-webhook-secret-v14',
    WEBAPP_URL: 'https://teleport.example.test',
    DELIVERY_BOT_TOKEN_1: POOL_BOT_1_TOKEN,
    DELIVERY_BOT_USERNAME_1: 'PoolBotOne',
    USER_ID_PEPPER,
    SESSION_HMAC_SECRET: SESSION_SECRET,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    PAIRING_POW_DIFFICULTY: '8',
  };

  const pendingWaitUntils: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pendingWaitUntils.push(p);
    },
  };

  let adminNonceSeq = 0;
  const callWorker = async (
    method: string,
    pathname: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      ip?: string;
      adminSign?: boolean;
    } = {}
  ) => {
    const headers = new Headers(opts.headers || {});
    headers.set('CF-Connecting-IP', opts.ip || '198.51.100.10');
    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    if (opts.body !== undefined) headers.set('Content-Type', 'application/json');

    if (opts.adminSign) {
      const ts = String(Date.now());
      const nonce = `v14_nonce_${++adminNonceSeq}_${Date.now()}`;
      const bodyHash = await sha256Hex(rawBody);
      const urlObj = new URL(`https://teleport.example.com${pathname}`);
      const canonical = [method.toUpperCase(), urlObj.pathname + urlObj.search, bodyHash, ts, nonce].join('\n');
      const sig = await adminKp.sign(canonical);
      headers.set('X-Admin-Timestamp', ts);
      headers.set('X-Admin-Nonce', nonce);
      headers.set('X-Admin-Signature', sig);
    }

    const req = new Request(`https://teleport.example.com${pathname}`, {
      method,
      headers,
      body: opts.body !== undefined ? rawBody : undefined,
    });
    const res = await workerFetch(req, env, ctx);
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };

  // Bootstrap V1 schema then apply migrations/0002_schema_v2_slabs_pq.sql
  await ensureSchema(env);
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0002_schema_v2_slabs_pq.sql'),
    'utf8'
  );
  sqlite.exec(migrationSql);

  const now = Date.now();
  const userTgId = '777000111';
  const userHash = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, userTgId));
  const phoneKp = await genEd25519();
  const phoneDeviceId = 'phone_primary_01';

  sqlite
    .prepare(
      `INSERT INTO allowed_users (user_hash, role, status, started_bots_mask, created_at, updated_at)
       VALUES (?, 'member', 'active', 3, ?, ?)`
    )
    .run(userHash, now, now);
  sqlite
    .prepare(
      `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
       VALUES (?, ?, 'android_mobile', 'Pixel Phone', ?, ?, 'sig', 'wuk', '', NULL, ?, ?)`
    )
    .run(userHash, phoneDeviceId, phoneKp.publicKeyB64u, makeValidX25519Pub(9), now, now);

  const signSession = async (uh: string, did: string) => {
    const payloadB64 = bytesToB64u(
      new TextEncoder().encode(JSON.stringify({ uh, did, exp: Date.now() + 3600_000 }))
    );
    const sigB64 = bytesToB64u(await hmacSha256Bytes(SESSION_SECRET, `tp1s.${payloadB64}`));
    return `tp1s.${payloadB64}.${sigB64}`;
  };
  const phoneToken = await signSession(userHash, phoneDeviceId);

  // ==========================================================================
  // TEST 1: Atomic D1 DB.batch Catalog-CAS & Composite Keyset-Pagination
  // ==========================================================================
  {
    const meta0 = sqlite.prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1').get() as {
      catalog_revision_id: number;
      db_epoch_id: string;
    };
    const rev0 = Number(meta0.catalog_revision_id);

    // 1a. 0x02 envelope WITHOUT expected_catalog_revision_id must be rejected (400)
    const missingCas = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        key_version: 1,
        media_catalog: [
          { media_id: 'm_603', tmdb_id: 603, media_type: 'movie', key_version: 1, encrypted_meta_b64u: makeGcm02Envelope(1024, 1) },
        ],
      },
    });
    assert.equal(missingCas.status, 400);
    assert.equal(missingCas.json.error, 'EXPECTED_CATALOG_REVISION_REQUIRED');

    // 1b. Two concurrent CAS batches racing on expected_catalog_revision_id = rev0 -> exact [200, 409] & 0 partial writes from loser!
    const [casA, casB] = await Promise.all([
      callWorker('POST', '/api/v1/admin/batch', {
        adminSign: true,
        body: {
          db_epoch_id: meta0.db_epoch_id,
          expected_catalog_revision_id: rev0,
          key_version: 1,
          media_catalog: [
            { media_id: 'm_cas_a', tmdb_id: 1001, media_type: 'movie', key_version: 1, encrypted_meta_b64u: makeGcm02Envelope(1024, 10) },
          ],
        },
      }),
      callWorker('POST', '/api/v1/admin/batch', {
        adminSign: true,
        body: {
          db_epoch_id: meta0.db_epoch_id,
          expected_catalog_revision_id: rev0,
          key_version: 1,
          media_catalog: [
            { media_id: 'm_cas_b', tmdb_id: 1002, media_type: 'movie', key_version: 1, encrypted_meta_b64u: makeGcm02Envelope(1024, 20) },
          ],
        },
      }),
    ]);
    const casStatuses = [casA.status, casB.status].sort((a, b) => a - b);
    assert.deepEqual(casStatuses, [200, 409], `Catalog-CAS race must yield [200, 409], got ${casStatuses}`);
    const loser = casA.status === 409 ? casA : casB;
    const loserMediaId = casA.status === 409 ? 'm_cas_a' : 'm_cas_b';
    assert.equal(loser.json.error, 'VERSION_CONFLICT');
    assert.equal(loser.json.server_revision_id, rev0 + 1);

    // Guarantee ZERO partial writes from the 409 loser!
    const loserRow = sqlite.prepare('SELECT media_id FROM media_catalog WHERE media_id = ?').get(loserMediaId);
    assert.equal(loserRow, undefined, '409 Catalog-CAS loser MUST write 0 rows to D1');

    // 1c. Stale expected_catalog_revision_id on a multi-statement batch writes 0 rows
    const staleCas = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: rev0,
        key_version: 1,
        media_catalog: [
          { media_id: 'm_never_written', tmdb_id: 1003, media_type: 'movie', key_version: 1, encrypted_meta_b64u: makeGcm02Envelope(1024, 30) },
        ],
        media_sources: [
          { media_id: 'm_never_written', tmdb_id: 1003, season: 0, episode: 0, key_version: 1, encrypted_sources_b64u: makeGcm02Envelope(1024, 31) },
        ],
      },
    });
    assert.equal(staleCas.status, 409);
    assert.equal(sqlite.prepare('SELECT 1 FROM media_catalog WHERE media_id = ?').get('m_never_written'), undefined);
    assert.equal(sqlite.prepare('SELECT 1 FROM media_sources WHERE media_id = ?').get('m_never_written'), undefined);

    // 1d. Composite Keyset-Pagination across 65 episodes sharing the SAME revision_id (anti-episode-drop!)
    const sharedRev = rev0 + 2;
    sqlite.prepare('UPDATE system_meta SET catalog_revision_id = ? WHERE id = 1').run(sharedRev);
    const encSrc = makeGcm02Envelope(1024, 42);
    for (let ep = 1; ep <= 65; ep++) {
      const season = ep <= 35 ? 1 : 2;
      const episode = ep <= 35 ? ep : ep - 35;
      sqlite
        .prepare(
          `INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at)
           VALUES ('tv_1399', 1399, ?, ?, ?, 1, 0, 0, ?, ?)`
        )
        .run(season, episode, sharedRev, encSrc, now);
    }

    const collected = new Set<string>();
    let cursorQuery = '/api/v1/sources/sync?since_revision=0&limit=25';
    let pages = 0;
    while (true) {
      pages += 1;
      const pageRes = await callWorker('GET', cursorQuery, {
        headers: { Authorization: `Bearer ${phoneToken}` },
      });
      assert.equal(pageRes.status, 200);
      for (const it of pageRes.json.items) {
        const key = `${it.media_id}:S${it.season}E${it.episode}`;
        assert.ok(!collected.has(key), `Duplicate episode returned by keyset pagination: ${key}`);
        collected.add(key);
      }
      if (!pageRes.json.has_more) break;
      const c = pageRes.json.next_cursor;
      cursorQuery =
        `/api/v1/sources/sync?since_revision=0&limit=25` +
        `&cursor_rev=${c.cursor_rev}&cursor_media_id=${encodeURIComponent(c.cursor_media_id)}` +
        `&cursor_season=${c.cursor_season}&cursor_episode=${c.cursor_episode}`;
      assert.ok(pages < 10, 'Keyset pagination looped too many times');
    }
    assert.equal(collected.size, 65, 'Composite keyset pagination must return all 65 episodes with 0 drops');
    assert.equal(pages, 3, '65 episodes with limit=25 must take exactly 3 pages');
    console.log('[PASS] 1. Atomic D1 Catalog-CAS & Composite Keyset-Pagination (65/65 episodes, 0 drops)');
  }

  // ==========================================================================
  // TEST 2: Delivery-Routing-Guard (slab_id-only, JOIN, revocations, started_bots_mask, force_refresh)
  // ==========================================================================
  {
    const dataChannel = '-1002000000001';
    const adminChannel = '-1002000000002';
    const inactiveChannel = '-1002000000003';
    const dataSlabId = '000102030405060708090a0b0c0d0e0f';
    const paritySlabId = '11112222333344445555666677778888';
    const adminSlabId = 'aaaa1111bbbb2222cccc3333dddd4444';
    const inactiveSlabId = 'eeee5555ffff66660000777711118888';
    const validRootHex = 'f8f14addecf1d3b2d04fc595407c0c95ee7d82c668b83d4ff27443e95459f1fd';

    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, msg_count, is_writable, is_active, health_status, fail_count, created_at)
         VALUES (?, 'storage', 'eu-central', 1, 2, 10, 1, 1, 'healthy', 0, ?),
                (?, 'admin', 'eu-central', 1, 2, 1, 1, 1, 'healthy', 0, ?),
                (?, 'storage', 'eu-central', 1, 2, 1, 0, 0, 'degraded', 5, ?)`
      )
      .run(dataChannel, now, adminChannel, now, inactiveChannel, now);

    sqlite
      .prepare(
        `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES (?, 'data', ?, 42, ?, 201334784, ?, 1, 192, 'stripe_1', 0, ?, ?),
                (?, 'parity', ?, 43, ?, 201334784, ?, 1, 192, 'stripe_1', 4, ?, ?),
                (?, 'data', ?, 44, ?, 201334784, ?, 1, 192, '', 0, ?, ?),
                (?, 'data', ?, 45, ?, 201334784, ?, 1, 192, '', 0, ?, ?)`
      )
      .run(
        dataSlabId, dataChannel, 42 * 1048576, validRootHex, now, now,
        paritySlabId, dataChannel, 43 * 1048576, validRootHex, now, now,
        adminSlabId, adminChannel, 44 * 1048576, validRootHex, now, now,
        inactiveSlabId, inactiveChannel, 45 * 1048576, validRootHex, now, now
      );

    // 2a. Reject raw channel_id / message_id supplied by client (400 RAW_ROUTING_FORBIDDEN)
    const rawRouting = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, channel_id: dataChannel, message_id: 42, target_chat_id: userTgId },
    });
    assert.equal(rawRouting.status, 400);
    assert.equal(rawRouting.json.error, 'RAW_ROUTING_FORBIDDEN');

    // 2b. Block parity slab, admin-channel slab, and inactive-channel slab (403 FORBIDDEN_SLAB_ROUTING)
    for (const forbiddenSlab of [paritySlabId, adminSlabId, inactiveSlabId]) {
      const blocked = await callWorker('POST', '/api/v1/stream/request-slab', {
        headers: { Authorization: `Bearer ${phoneToken}` },
        body: { slab_id: forbiddenSlab, target_chat_id: userTgId },
      });
      assert.equal(blocked.status, 403, `Slab ${forbiddenSlab} must be blocked with 403`);
      assert.equal(blocked.json.error, 'FORBIDDEN_SLAB_ROUTING');
    }

    // 2c. Valid data slab on active storage channel -> copyMessage + dedup + force_refresh: true self-heal
    telegramCalls.length = 0;
    const del1 = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    assert.equal(del1.status, 200);
    assert.equal(del1.json.reused, false);
    assert.equal(del1.json.slab_root_hex, validRootHex);
    assert.match(String(del1.json.correlation_tag), /^tp:[0-9a-f]{16}$/);
    const copyCallsAfterFirst = telegramCalls.filter((c) => c.url.includes('/copyMessage')).length;
    assert.equal(copyCallsAfterFirst, 1);

    // Second normal request reuses active_delivery_chunks (0 new copyMessage calls)
    const del2 = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    assert.equal(del2.status, 200);
    assert.equal(del2.json.reused, true);
    assert.equal(del2.json.correlation_tag, del1.json.correlation_tag);
    assert.equal(telegramCalls.filter((c) => c.url.includes('/copyMessage')).length, 1);

    // force_refresh: true (FILE_REFERENCE_EXPIRED self-heal) forces fresh copyMessage + ON CONFLICT DO UPDATE
    const del3 = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId, force_refresh: true },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    assert.equal(del3.status, 200);
    assert.equal(del3.json.reused, false);
    assert.equal(del3.json.refreshed, true);
    assert.notEqual(del3.json.correlation_tag, del1.json.correlation_tag);
    assert.equal(telegramCalls.filter((c) => c.url.includes('/copyMessage')).length, 2);

    // 2d. started_bots_mask = 0 -> fail-fast 403 BOT_CHAT_NOT_STARTED with 0 Telegram calls
    sqlite.prepare('UPDATE allowed_users SET started_bots_mask = 0 WHERE user_hash = ?').run(userHash);
    const beforeZeroMaskCalls = telegramCalls.length;
    const noBotRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId, force_refresh: true },
    });
    assert.equal(noBotRes.status, 403);
    assert.equal(noBotRes.json.error, 'BOT_CHAT_NOT_STARTED');
    assert.equal(telegramCalls.length, beforeZeroMaskCalls, 'started_bots_mask=0 must make 0 Telegram calls');

    // 2e. Bot 0 returns 403 -> clears bit 0 in started_bots_mask and fails over to Bot 1 (slot 1)!
    sqlite.prepare('UPDATE allowed_users SET started_bots_mask = 3 WHERE user_hash = ?').run(userHash);
    forceBot0403 = true;
    const failoverRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId, force_refresh: true },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    forceBot0403 = false;
    assert.equal(failoverRes.status, 200);
    assert.equal(failoverRes.json.bot_slot, 1);
    assert.equal(failoverRes.json.bot_username, 'PoolBotOne');
    const updatedMaskRow = sqlite
      .prepare('SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?')
      .get(userHash) as { started_bots_mask: number };
    assert.equal(updatedMaskRow.started_bots_mask, 2, 'Bit 0 must be cleared on Telegram 403 (3 -> 2)');

    // 2e-2. Bot 0 returns 429 -> seamless in-request failover to Bot 1 (keeping started_bots_mask intact)
    sqlite.prepare('DELETE FROM active_delivery_chunks WHERE slab_id = ?').run(dataSlabId);
    sqlite.prepare('UPDATE allowed_users SET started_bots_mask = 3 WHERE user_hash = ?').run(userHash);
    forceBot0429 = true;
    const floodFailoverRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    forceBot0429 = false;
    assert.equal(floodFailoverRes.status, 200, '429 on Bot 0 must seamlessly failover to Bot 1 in the same request');
    assert.equal(floodFailoverRes.json.bot_slot, 1);
    assert.equal(floodFailoverRes.json.bot_username, 'PoolBotOne');
    const maskAfter429 = sqlite
      .prepare('SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?')
      .get(userHash) as { started_bots_mask: number };
    assert.equal(maskAfter429.started_bots_mask, 3, '429 must NOT clear bit 0 in started_bots_mask');

    // 2e-3. Channel protect_content enabled -> immediate 409 PROTECT_CONTENT_ENABLED
    sqlite.prepare('DELETE FROM active_delivery_chunks WHERE slab_id = ?').run(dataSlabId);
    forceProtectContent400 = true;
    const protectRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    forceProtectContent400 = false;
    assert.equal(protectRes.status, 409);
    assert.equal(protectRes.json.error, 'PROTECT_CONTENT_ENABLED');

    // 2e-4. Bot 0 missing admin rights -> failover to Bot 1; if all bots lack admin -> 502 BOT_MISSING_CHANNEL_ADMIN
    sqlite.prepare('DELETE FROM active_delivery_chunks WHERE slab_id = ?').run(dataSlabId);
    forceBot0NoAdmin400 = true;
    const adminFailoverRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    forceBot0NoAdmin400 = false;
    assert.equal(adminFailoverRes.status, 200);
    assert.equal(adminFailoverRes.json.bot_username, 'PoolBotOne');

    sqlite.prepare('DELETE FROM active_delivery_chunks WHERE slab_id = ?').run(dataSlabId);
    forceAllBotsNoAdmin400 = true;
    const allNoAdminRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    forceAllBotsNoAdmin400 = false;
    assert.equal(allNoAdminRes.status, 502);
    assert.equal(allNoAdminRes.json.error, 'BOT_MISSING_CHANNEL_ADMIN');

    // 2f. device_revocations enforcement + instant cache invalidation on devices/remove
    const tempDevId = 'dev_to_revoke_slab';
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'android_tv', 'Revoke TV', ?, ?, 'sig', 'wuk', '', NULL, ?, ?)`
      )
      .run(userHash, tempDevId, (await genEd25519()).publicKeyB64u, makeValidX25519Pub(15), now, now);
    const tempTok = await signSession(userHash, tempDevId);
    // Prime 5s revocation cache as "not revoked"
    const preRevReq = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${tempTok}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    assert.equal(preRevReq.status, 200);
    // Revoke device via /api/v1/devices/remove -> inserts into device_revocations + invalidates cache immediately!
    const rmRes = await callWorker('POST', '/api/v1/devices/remove', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { device_id: tempDevId },
    });
    assert.equal(rmRes.status, 200);
    const revRow = sqlite.prepare('SELECT device_id FROM device_revocations WHERE device_id = ?').get(tempDevId);
    assert.ok(revRow, 'devices/remove must record device_id in Grow-Only device_revocations');
    const postRevReq = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${tempTok}` },
      body: { slab_id: dataSlabId, target_chat_id: userTgId },
    });
    assert.ok([401, 403].includes(postRevReq.status), 'Revoked device must be immediately rejected');
    console.log('[PASS] 2. Delivery-Routing-Guard (slab_id-only, JOIN, force_refresh, started_bots_mask failover, device_revocations)');
  }

  // ==========================================================================
  // TEST 3a: Hardened TMA initData Auth
  // ==========================================================================
  {
    const nowSec = Math.floor(Date.now() / 1000);
    const userObj = { id: Number(userTgId), first_name: 'Alice', username: 'alice' };

    // Pool bot token (non-Auth-Bot) MUST be rejected
    const poolSigned = await buildSignedInitData(POOL_BOT_1_TOKEN, userObj, nowSec);
    const poolRes = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.51',
      headers: { 'X-Telegram-Init-Data': poolSigned },
      body: {},
    });
    assert.equal(poolRes.status, 401);

    // Expired auth_date (> 300s) MUST be rejected
    const staleInit = await buildSignedInitData(AUTH_BOT_TOKEN, userObj, nowSec - 305);
    const staleRes = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.52',
      headers: { 'X-Telegram-Init-Data': staleInit },
      body: {},
    });
    assert.equal(staleRes.status, 401);
    assert.equal(staleRes.json.error, 'INIT_DATA_EXPIRED');

    // Duplicate query key (including percent-encoded duplicate) MUST be rejected
    const validInit = await buildSignedInitData(AUTH_BOT_TOKEN, userObj, nowSec);
    const dupRes = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.53',
      headers: { 'X-Telegram-Init-Data': `${validInit}&%75ser=injected` },
      body: {},
    });
    assert.equal(dupRes.status, 401);
    assert.equal(dupRes.json.error, 'DUPLICATE_INIT_DATA_KEY');

    // First valid initData succeeds (200)
    const okTma = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.54',
      headers: { 'X-Telegram-Init-Data': validInit },
      body: {},
    });
    assert.equal(okTma.status, 200);
    assert.ok(String(okTma.json.session_token).startsWith('tp1s.'));

    // Exact replay MUST fail with 409 TMA_INIT_DATA_REPLAYED (tma:<sha256> in admin_nonces)
    const replayTma = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.55',
      headers: { 'X-Telegram-Init-Data': validInit },
      body: {},
    });
    assert.equal(replayTma.status, 409);
    assert.equal(replayTma.json.error, 'TMA_INIT_DATA_REPLAYED');
    const nonceKey = `tma:${await sha256Hex(validInit)}`;
    assert.ok(sqlite.prepare('SELECT nonce FROM admin_nonces WHERE nonce = ?').get(nonceKey));
    console.log('[PASS] 3a. Hardened TMA initData (Auth-Bot only, no dup keys, <=300s, tma:<sha256> replay)');
  }

  // ==========================================================================
  // TEST 3b: 0x02 Pairing End-to-End (PoW, /start, /lookup, /commit, idempotent /poll, /auth/apk/verify wipe)
  // ==========================================================================
  {
    const tvKp = await genEd25519();
    const tvDevId = 'firetv_living_room_01';
    const tvEncPub = makeValidX25519Pub(77);
    const tvBindSig = await tvKp.sign(`TP_ENC_BIND:${tvDevId}:${tvEncPub}`);

    // Start WITHOUT PoW must fail 403 POW_REQUIRED
    const noPowRes = await callWorker('POST', '/api/v1/pairing/start', {
      ip: '198.51.100.90',
      body: {
        device_id: tvDevId,
        platform: 'android_tv',
        device_name: 'Fire TV 4K',
        device_pubkey_b64u: tvKp.publicKeyB64u,
        device_enc_pub_key: tvEncPub,
        enc_key_sig_b64u: tvBindSig,
      },
    });
    assert.equal(noPowRes.status, 403);
    assert.equal(noPowRes.json.error, 'POW_REQUIRED');

    // Solve 60-s HMAC PoW bound to client IP
    const powRes = await callWorker('GET', '/api/v1/pairing/pow', { ip: '198.51.100.91' });
    assert.equal(powRes.status, 200);
    const powChallenge = String(powRes.json.pow_challenge);
    const powDiff = Number(powRes.json.difficulty);
    let powNonce = '0';
    for (let n = 0; n < 200000; n++) {
      const digest = new Uint8Array(
        await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`tp-v2-pow:${powChallenge}:${n}`))
      );
      if (digest[0] === 0 && (powDiff <= 8 || (digest[1] & ((0xff << (16 - powDiff)) & 0xff)) === 0)) {
        powNonce = String(n);
        break;
      }
    }

    // Valid /pairing/start
    const startRes = await callWorker('POST', '/api/v1/pairing/start', {
      ip: '198.51.100.91',
      body: {
        device_id: tvDevId,
        platform: 'android_tv',
        device_name: 'Fire TV 4K',
        device_pubkey_b64u: tvKp.publicKeyB64u,
        device_enc_pub_key: tvEncPub,
        enc_key_sig_b64u: tvBindSig,
        pow_challenge: powChallenge,
        pow_nonce: powNonce,
      },
    });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.json.ttl_seconds, 120);
    const pairingCode = String(startRes.json.pairing_code);

    // Reusing same PoW challenge must fail (409 POW_ALREADY_USED)
    const replayPowRes = await callWorker('POST', '/api/v1/pairing/start', {
      ip: '198.51.100.91',
      body: {
        device_id: tvDevId,
        platform: 'android_tv',
        device_name: 'Fire TV 4K',
        device_pubkey_b64u: tvKp.publicKeyB64u,
        device_enc_pub_key: tvEncPub,
        enc_key_sig_b64u: tvBindSig,
        pow_challenge: powChallenge,
        pow_nonce: powNonce,
      },
    });
    assert.equal(replayPowRes.status, 409);
    assert.equal(replayPowRes.json.error, 'POW_ALREADY_USED');

    // /pairing/lookup with phone_device_id + phone_enc_pub_key
    const phoneEncPub = makeValidX25519Pub(88);
    const lookupRes = await callWorker('POST', '/api/v1/pairing/lookup', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { pairing_code: pairingCode, phone_device_id: phoneDeviceId, phone_enc_pub_key: phoneEncPub },
    });
    assert.equal(lookupRes.status, 200);
    assert.equal(lookupRes.json.status, 'sas_ready');
    assert.equal(lookupRes.json.device_id, tvDevId);
    assert.equal(lookupRes.json.user_hash, userHash);

    // /pairing/commit with bad phone_commit_sig_b64u must fail 403
    const pairingWrappedUserKey = makeWrap02Envelope(65, 101);
    const permanentWrappedUserKey = makeWrap02Envelope(65, 102);
    const wrappedAppKeyV1 = makeWrap02Envelope(32, 103);
    const badCommitSig = await tvKp.sign(
      `TP_PAIR_COMMIT:${pairingCode}:${tvDevId}:${tvKp.publicKeyB64u}:${tvEncPub}:${userHash}`
    );
    const badCommitRes = await callWorker('POST', '/api/v1/pairing/commit', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: {
        pairing_code: pairingCode,
        phone_device_id: phoneDeviceId,
        phone_commit_sig_b64u: badCommitSig,
        pairing_wrapped_user_key_b64u: pairingWrappedUserKey,
        wrapped_user_key_b64u: permanentWrappedUserKey,
        wrapped_app_keys_b64u: { '1': wrappedAppKeyV1 },
      },
    });
    assert.equal(badCommitRes.status, 403);
    assert.equal(badCommitRes.json.error, 'INVALID_PHONE_COMMIT_SIGNATURE');

    // Valid /pairing/commit signed by phoneKp
    const validCommitSig = await phoneKp.sign(
      `TP_PAIR_COMMIT:${pairingCode}:${tvDevId}:${tvKp.publicKeyB64u}:${tvEncPub}:${userHash}`
    );
    const commitRes = await callWorker('POST', '/api/v1/pairing/commit', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: {
        pairing_code: pairingCode,
        phone_device_id: phoneDeviceId,
        phone_commit_sig_b64u: validCommitSig,
        pairing_wrapped_user_key_b64u: pairingWrappedUserKey,
        wrapped_user_key_b64u: permanentWrappedUserKey,
        wrapped_app_keys_b64u: { '1': wrappedAppKeyV1 },
      },
    });
    assert.equal(commitRes.status, 200);
    assert.equal(commitRes.json.status, 'approved');

    // Verify permanent wrapped_user_key_b64u in user_devices vs one-time pairing_wrapped_user_key_b64u in pairing_sessions
    const devRow = sqlite
      .prepare('SELECT wrapped_user_key_b64u FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(userHash, tvDevId) as { wrapped_user_key_b64u: string };
    assert.equal(devRow.wrapped_user_key_b64u, permanentWrappedUserKey);

    // /pairing/poll: signed, IDEMPOTENT across multiple calls (WLAN-drop safe!), and ZERO session_token!
    for (let attempt = 1; attempt <= 2; attempt++) {
      const ts = Date.now();
      const pollSig = await tvKp.sign(`TP_PAIR_POLL:${pairingCode}:${tvDevId}:${ts}`);
      const pollRes = await callWorker('POST', '/api/v1/pairing/poll', {
        body: { pairing_code: pairingCode, device_id: tvDevId, timestamp: ts, device_poll_sig_b64u: pollSig },
      });
      assert.equal(pollRes.status, 200, `Idempotent poll #${attempt} must succeed`);
      assert.equal(pollRes.json.status, 'approved');
      assert.equal(pollRes.json.session_token, undefined, 'V1.4 /pairing/poll MUST NOT emit session_token');
      assert.equal(pollRes.json.pairing_wrapped_user_key_b64u, pairingWrappedUserKey);
      assert.equal(pollRes.json.wrapped_app_keys_b64u['1'], wrappedAppKeyV1);
    }

    // First successful /api/v1/auth/apk/verify authenticates TV and atomically WIPES pairing_sessions!
    const chRes = await callWorker('POST', '/api/v1/auth/apk/challenge', {
      body: { user_hash: userHash, device_id: tvDevId },
    });
    assert.equal(chRes.status, 200);
    const challengeToken = String(chRes.json.challenge_token);
    const apkSig = await tvKp.sign(`TELEPORT_V1_APK_AUTH:${challengeToken}`);
    const verifyRes = await callWorker('POST', '/api/v1/auth/apk/verify', {
      body: { challenge_token: challengeToken, signature_b64u: apkSig },
    });
    assert.equal(verifyRes.status, 200);
    assert.ok(String(verifyRes.json.session_token).startsWith('tp1s.'));
    assert.equal(verifyRes.json.wrapped_user_key_b64u, permanentWrappedUserKey);

    // Subsequent /pairing/poll MUST return 410 expired & pairing_sessions blobs MUST be empty
    const tsAfter = Date.now();
    const pollAfterVerify = await callWorker('POST', '/api/v1/pairing/poll', {
      body: {
        pairing_code: pairingCode,
        device_id: tvDevId,
        timestamp: tsAfter,
        device_poll_sig_b64u: await tvKp.sign(`TP_PAIR_POLL:${pairingCode}:${tvDevId}:${tsAfter}`),
      },
    });
    assert.equal(pollAfterVerify.status, 410);
    const wipedSess = sqlite
      .prepare('SELECT status, wrapped_user_key_b64u, wrapped_app_keys_b64u FROM pairing_sessions WHERE pairing_code = ?')
      .get(pairingCode) as { status: string; wrapped_user_key_b64u: string; wrapped_app_keys_b64u: string };
    assert.equal(wipedSess.status, 'expired');
    assert.equal(wipedSess.wrapped_user_key_b64u, '');
    assert.equal(wipedSess.wrapped_app_keys_b64u, '');
    console.log('[PASS] 3b. 0x02 Pairing End-to-End (PoW, commit sig, idempotent /poll w/o session_token, /auth/apk/verify wipe)');
  }

  // ==========================================================================
  // TEST 4: Audit Hardening Regressions (0-D1 Pre-Auth, X-Admin-Sig, s_* Block, Merkle Chain)
  // ==========================================================================
  {
    // 4a. Unauthenticated GET /api/v1/catalog/sync with arbitrary X-Device-Id MUST do 0 D1 queries
    const qBeforeCat = d1.queryCount;
    const unauthCat = await callWorker('GET', '/api/v1/catalog/sync?since_revision=0', {
      headers: { 'X-Device-Id': 'unauth_probe_device_999' },
    });
    assert.equal(unauthCat.status, 401);
    assert.equal(d1.queryCount - qBeforeCat, 0, 'Unauthenticated catalog/sync must perform 0 D1 queries');

    // 4b. Unauthenticated POST /api/v1/admin/batch with CAS payload MUST do 0 D1 queries
    const qBeforeAdmin = d1.queryCount;
    const unauthAdmin = await callWorker('POST', '/api/v1/admin/batch', {
      body: { expected_catalog_revision_id: 0, media_catalog: [] },
    });
    assert.equal(unauthAdmin.status, 401);
    assert.equal(d1.queryCount - qBeforeAdmin, 0, 'Unauthenticated admin/batch must perform 0 D1 queries');

    // 4c. X-Admin-Sig (exact CONTRACT.md §5.1 #3 header name) works AND rejects legacy s_<id> write
    const curMeta = sqlite
      .prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number; db_epoch_id: string };
    const signWithXAdminSig = async (pathname: string, bodyObj: unknown) => {
      const rawBody = JSON.stringify(bodyObj);
      const ts = String(Date.now());
      const nonce = `x_admin_sig_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      const bodyHash = await sha256Hex(rawBody);
      const urlObj = new URL(`https://teleport.example.com${pathname}`);
      const canonical = ['POST', urlObj.pathname + urlObj.search, bodyHash, ts, nonce].join('\n');
      const sig = await adminKp.sign(canonical);
      return await callWorker('POST', pathname, {
        body: bodyObj,
        headers: {
          'X-Admin-Timestamp': ts,
          'X-Admin-Nonce': nonce,
          'X-Admin-Sig': sig,
        },
      });
    };

    const legacySeriesWrite = await signWithXAdminSig('/api/v1/admin/batch', {
      db_epoch_id: curMeta.db_epoch_id,
      expected_catalog_revision_id: Number(curMeta.catalog_revision_id),
      key_version: 1,
      media_catalog: [
        { media_id: 's_1396', tmdb_id: 1396, media_type: 'tv', key_version: 1, encrypted_meta_b64u: makeGcm02Envelope(1024, 91) },
      ],
    });
    assert.equal(legacySeriesWrite.status, 400);
    assert.equal(legacySeriesWrite.json.error, 'LEGACY_SERIES_ID_WRITE_FORBIDDEN');

    // 4d. Merkle prev_catalog_merkle_root mismatch must fail with 409 VERSION_CONFLICT
    const badMerklePrev = await signWithXAdminSig('/api/v1/admin/batch', {
      db_epoch_id: curMeta.db_epoch_id,
      expected_catalog_revision_id: Number(curMeta.catalog_revision_id),
      key_version: 1,
      media_catalog: [],
      merkle: {
        merkle_item_count: 1,
        catalog_merkle_root: 'a'.repeat(64),
        prev_catalog_merkle_root: 'f'.repeat(64),
        revocation_set_hash: 'b'.repeat(64),
        catalog_root_sig_b64u: 'A'.repeat(86),
      },
    });
    assert.equal(badMerklePrev.status, 409);
    assert.equal(badMerklePrev.json.error, 'VERSION_CONFLICT');
    assert.equal(badMerklePrev.json.reason, 'MERKLE_PREV_ROOT_MISMATCH');
    console.log('[PASS] 4. Audit Hardening Regressions (0-D1 pre-auth, X-Admin-Sig, s_* write block, Merkle chain CAS)');
  }

  // ==========================================================================
  // TEST 5: 2-Phase Key Rotation (INCOMPLETE_STAGED_ENVELOPES) & Stale key_version (409 KEY_VERSION_STALE)
  // ==========================================================================
  {
    const tvDevId = 'firetv_living_room_01';

    // Confirm 2 active non-revoked devices exist (phone_primary_01 + firetv_living_room_01)
    const activeDevCountRow = sqlite
      .prepare(
        `SELECT COUNT(1) AS cnt
         FROM user_devices d
         JOIN allowed_users u ON u.user_hash = d.user_hash
         WHERE u.status = 'active' AND d.revoked_at IS NULL`
      )
      .get() as { cnt: number };
    assert.equal(Number(activeDevCountRow.cnt), 2, 'Expected exactly 2 active devices before rotation test');

    // 5a. Partial staging for key_version = 2 (ONLY phone_primary_01 staged; firetv_living_room_01 missing)
    const partialStageRes = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'stage',
        key_version: 2,
        envelopes: [
          {
            user_hash: userHash,
            device_id: phoneDeviceId,
            wrapped_app_key_b64u: makeWrap02Envelope(32, 201),
          },
        ],
      },
    });
    assert.equal(partialStageRes.status, 200);
    assert.equal(partialStageRes.json.phase, 'staged');
    assert.equal(partialStageRes.json.staged_count, 1);

    // Commit MUST fail with 409 INCOMPLETE_STAGED_ENVELOPES and leave system_meta & staged status untouched
    const incompleteCommitRes = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'commit',
        key_version: 2,
        min_write_key_version: 2,
      },
    });
    assert.equal(incompleteCommitRes.status, 409);
    assert.equal(incompleteCommitRes.json.error, 'INCOMPLETE_STAGED_ENVELOPES');
    assert.equal(incompleteCommitRes.json.missing_device_envelopes, 1);

    const metaAfterFailedCommit = sqlite
      .prepare('SELECT current_key_version, min_write_key_version FROM system_meta WHERE id = 1')
      .get() as { current_key_version: number; min_write_key_version: number };
    assert.equal(Number(metaAfterFailedCommit.current_key_version), 1, 'Failed commit must NOT advance current_key_version');
    assert.equal(Number(metaAfterFailedCommit.min_write_key_version), 1, 'Failed commit must NOT advance min_write_key_version');

    const stagedPhoneEnv = sqlite
      .prepare('SELECT status FROM key_envelopes WHERE user_hash = ? AND device_id = ? AND key_version = 2')
      .get(userHash, phoneDeviceId) as { status: string };
    assert.equal(stagedPhoneEnv.status, 'staged', 'Failed commit must NOT activate staged envelopes');

    // 5b. Stage the remaining active device (firetv_living_room_01) -> commit succeeds and activates envelopes
    const completeStageRes = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'stage',
        key_version: 2,
        envelopes: [
          {
            user_hash: userHash,
            device_id: tvDevId,
            wrapped_app_key_b64u: makeWrap02Envelope(32, 202),
          },
        ],
      },
    });
    assert.equal(completeStageRes.status, 200);
    assert.equal(completeStageRes.json.staged_count, 1);

    const completeCommitRes = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'commit',
        key_version: 2,
        min_write_key_version: 2,
      },
    });
    assert.equal(completeCommitRes.status, 200);
    assert.equal(completeCommitRes.json.phase, 'committed');
    assert.equal(completeCommitRes.json.current_key_version, 2);
    assert.equal(completeCommitRes.json.min_write_key_version, 2);

    const activeV2Rows = sqlite
      .prepare("SELECT device_id, status FROM key_envelopes WHERE key_version = 2 AND status = 'active'")
      .all() as Array<{ device_id: string; status: string }>;
    assert.equal(activeV2Rows.length, 2, 'Both staged v2 envelopes must be activated after commit');

    // 5c. Stale top-level key_version (1 < min_write_key_version = 2) on POST /api/v1/admin/batch -> 409 KEY_VERSION_STALE
    const metaBeforeStaleBatch = sqlite
      .prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number; db_epoch_id: string };
    const revBeforeStale = Number(metaBeforeStaleBatch.catalog_revision_id);

    const staleTopLevelRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: metaBeforeStaleBatch.db_epoch_id,
        expected_catalog_revision_id: revBeforeStale,
        key_version: 1,
        media_catalog: [
          {
            media_id: 'm_stale_top_1',
            tmdb_id: 2001,
            media_type: 'movie',
            key_version: 1,
            encrypted_meta_b64u: makeGcm02Envelope(1024, 210),
          },
        ],
      },
    });
    assert.equal(staleTopLevelRes.status, 409);
    assert.equal(staleTopLevelRes.json.error, 'KEY_VERSION_STALE');
    assert.equal(staleTopLevelRes.json.current_key_version, 2);
    assert.equal(staleTopLevelRes.json.min_write_key_version, 2);
    assert.equal(
      sqlite.prepare('SELECT 1 FROM media_catalog WHERE media_id = ?').get('m_stale_top_1'),
      undefined,
      'Stale key_version batch must write 0 rows'
    );

    // 5d. Current top-level key_version = 2, but individual catalog item carries stale key_version = 1 -> 409 KEY_VERSION_STALE
    const staleItemRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: metaBeforeStaleBatch.db_epoch_id,
        expected_catalog_revision_id: revBeforeStale,
        key_version: 2,
        media_catalog: [
          {
            media_id: 'm_stale_item_2',
            tmdb_id: 2002,
            media_type: 'movie',
            key_version: 1,
            encrypted_meta_b64u: makeGcm02Envelope(1024, 211),
          },
        ],
      },
    });
    assert.equal(staleItemRes.status, 409);
    assert.equal(staleItemRes.json.error, 'KEY_VERSION_STALE');
    assert.equal(staleItemRes.json.current_key_version, 2);
    assert.equal(staleItemRes.json.min_write_key_version, 2);
    assert.equal(
      sqlite.prepare('SELECT 1 FROM media_catalog WHERE media_id = ?').get('m_stale_item_2'),
      undefined,
      'Stale item key_version batch must write 0 rows'
    );

    const revAfterStale = Number(
      (sqlite.prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1').get() as { catalog_revision_id: number })
        .catalog_revision_id
    );
    assert.equal(revAfterStale, revBeforeStale, 'Stale key_version rejections must not advance catalog_revision_id');

    // 5e. Valid key_version = 2 batch succeeds (200) and advances catalog_revision_id
    const freshBatchRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: metaBeforeStaleBatch.db_epoch_id,
        expected_catalog_revision_id: revBeforeStale,
        key_version: 2,
        media_catalog: [
          {
            media_id: 'm_fresh_kv2',
            tmdb_id: 2003,
            media_type: 'movie',
            key_version: 2,
            encrypted_meta_b64u: makeGcm02Envelope(1024, 212),
          },
        ],
      },
    });
    assert.equal(freshBatchRes.status, 200);
    assert.equal(freshBatchRes.json.catalog_revision_id, revBeforeStale + 1);
    console.log('[PASS] 5. 2-Phase Key Rotation (409 INCOMPLETE_STAGED_ENVELOPES) & Stale key_version (409 KEY_VERSION_STALE)');
  }

  // ==========================================================================
  // TEST 6: Day-0 Bootstrap Guards (no reg_mac_b64u at catalog_revision_id > 0, no fake key_v1, 2nd device 409)
  // ==========================================================================
  {
    const signTmaBootSession = async (uh: string, did: string) => {
      const payloadB64 = bytesToB64u(
        new TextEncoder().encode(JSON.stringify({ uh, did, tma: 1, exp: Date.now() + 3600_000 }))
      );
      const sigB64 = bytesToB64u(await hmacSha256Bytes(SESSION_SECRET, `tp1s.${payloadB64}`));
      return `tp1s.${payloadB64}.${sigB64}`;
    };

    const metaCheck = sqlite
      .prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number };
    assert.ok(
      Number(metaCheck.catalog_revision_id) > 0,
      'Precondition: catalog_revision_id must be > 0 for Test 6'
    );

    // 6a. Fresh member user (0 active devices) tries bootstrap-device WITHOUT reg_mac_b64u at catalog_revision_id > 0
    //     MUST be rejected (409) and write 0 rows to user_devices & key_envelopes.
    const freshMemberHash = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '777000222'));
    sqlite
      .prepare(
        `INSERT INTO allowed_users (user_hash, role, status, started_bots_mask, created_at, updated_at)
         VALUES (?, 'member', 'active', 1, ?, ?)`
      )
      .run(freshMemberHash, now, now);
    const memberDevKp = await genEd25519();
    const memberDevId = 'member_no_mac_dev_01';
    const memberEncPub = makeValidX25519Pub(231);
    const memberBindSig = await memberDevKp.sign(`TP_ENC_BIND:${memberDevId}:${memberEncPub}`);
    const memberBootTok = await signTmaBootSession(freshMemberHash, memberDevId);

    const memberNoMacRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
      ip: '198.51.100.121',
      headers: { Authorization: `Bearer ${memberBootTok}` },
      body: {
        device_id: memberDevId,
        platform: 'web',
        device_name: 'Member Browser',
        device_pubkey_b64u: memberDevKp.publicKeyB64u,
        enc_pub_key: memberEncPub,
        enc_key_sig_b64u: memberBindSig,
        wrapped_user_key_b64u: makeWrap02Envelope(97, 231),
        wrapped_app_key_b64u: makeWrap02Envelope(32, 232),
      },
    });
    assert.equal(memberNoMacRes.status, 409, 'Member bootstrap without reg_mac_b64u at catalog_revision_id > 0 must fail 409');
    assert.equal(memberNoMacRes.json.error, 'BOOTSTRAP_ALREADY_COMPLETED');
    assert.equal(
      sqlite.prepare('SELECT 1 FROM user_devices WHERE user_hash = ? AND device_id = ?').get(freshMemberHash, memberDevId),
      undefined,
      'Rejected bootstrap without reg_mac_b64u must not insert user_devices row'
    );
    assert.equal(
      sqlite.prepare('SELECT 1 FROM key_envelopes WHERE user_hash = ? AND key_version = 1').get(freshMemberHash),
      undefined,
      'Rejected bootstrap without reg_mac_b64u must not create fake key_v1 envelope'
    );

    // 6b. Fresh admin user (0 active devices) with EMPTY key_envelopes table AND catalog_revision_id > 0:
    //     1) WITHOUT reg_mac_b64u + WITH wrapped_app_key_b64u -> MUST be rejected (409) & create 0 fake key_v1 envelopes.
    //     2) WITH valid reg_mac_b64u + WITH wrapped_app_key_b64u -> registers device (200), but bootstrapped_key_version_1 = false & STILL 0 fake key_v1 envelopes!
    const savedEnvelopes = sqlite.prepare('SELECT * FROM key_envelopes').all() as Array<Record<string, unknown>>;
    sqlite.prepare('DELETE FROM key_envelopes').run();
    const freshAdminHash = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '777000333'));
    sqlite
      .prepare(
        `INSERT INTO allowed_users (user_hash, role, status, started_bots_mask, created_at, updated_at)
         VALUES (?, 'admin', 'active', 1, ?, ?)`
      )
      .run(freshAdminHash, now, now);
    const adminDevKp = await genEd25519();
    const adminDevId = 'admin_no_mac_dev_01';
    const adminEncPub = makeValidX25519Pub(233);
    const adminBindSig = await adminDevKp.sign(`TP_ENC_BIND:${adminDevId}:${adminEncPub}`);
    const adminBootTok = await signTmaBootSession(freshAdminHash, adminDevId);

    try {
      const adminNoMacRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.122',
        headers: { Authorization: `Bearer ${adminBootTok}` },
        body: {
          device_id: adminDevId,
          platform: 'web',
          device_name: 'Admin Fresh Browser',
          device_pubkey_b64u: adminDevKp.publicKeyB64u,
          enc_pub_key: adminEncPub,
          enc_key_sig_b64u: adminBindSig,
          wrapped_user_key_b64u: makeWrap02Envelope(97, 233),
          wrapped_app_key_b64u: makeWrap02Envelope(32, 234),
        },
      });
      assert.equal(adminNoMacRes.status, 409, 'Admin bootstrap without reg_mac_b64u at catalog_revision_id > 0 must fail 409');
      assert.equal(adminNoMacRes.json.error, 'BOOTSTRAP_ALREADY_COMPLETED');
      assert.equal(
        sqlite.prepare('SELECT 1 FROM user_devices WHERE user_hash = ? AND device_id = ?').get(freshAdminHash, adminDevId),
        undefined,
        'Rejected admin bootstrap without reg_mac_b64u must not insert device'
      );
      const fakeKv1CountNoMac = sqlite
        .prepare('SELECT COUNT(1) AS cnt FROM key_envelopes WHERE key_version = 1')
        .get() as { cnt: number };
      assert.equal(Number(fakeKv1CountNoMac.cnt), 0, 'Rejected admin bootstrap must NOT create fake key_v1 envelope');

      // Even WITH a valid 32-byte reg_mac_b64u, catalog_revision_id > 0 must NEVER mint a fake key_v1 envelope!
      const validFormatRegMac = bytesToB64u(new Uint8Array(32).fill(0x42));
      const adminWithMacRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.123',
        headers: { Authorization: `Bearer ${adminBootTok}` },
        body: {
          device_id: adminDevId,
          platform: 'web',
          device_name: 'Admin Fresh Browser',
          device_pubkey_b64u: adminDevKp.publicKeyB64u,
          enc_pub_key: adminEncPub,
          enc_key_sig_b64u: adminBindSig,
          reg_mac_b64u: validFormatRegMac,
          wrapped_user_key_b64u: makeWrap02Envelope(97, 235),
          wrapped_app_key_b64u: makeWrap02Envelope(32, 236),
        },
      });
      assert.equal(adminWithMacRes.status, 200, 'Admin bootstrap with valid reg_mac_b64u and 0 devices should register device');
      assert.equal(
        adminWithMacRes.json.bootstrapped_key_version_1,
        false,
        'catalog_revision_id > 0 must set bootstrapped_key_version_1 = false'
      );
      const fakeKv1CountWithMac = sqlite
        .prepare('SELECT COUNT(1) AS cnt FROM key_envelopes WHERE key_version = 1')
        .get() as { cnt: number };
      assert.equal(Number(fakeKv1CountWithMac.cnt), 0, 'catalog_revision_id > 0 must NEVER mint a fake key_v1 envelope');
    } finally {
      // Restore previously staged/active key_envelopes
      for (const row of savedEnvelopes) {
        sqlite
          .prepare(
            `INSERT OR REPLACE INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            row.user_hash as string,
            row.device_id as string,
            row.key_version as number,
            row.status as string,
            row.wrapped_app_key_b64u as string,
            row.updated_at as number,
            row.created_at as number
          );
      }
    }

    // 6c. Second device tries bootstrap-device while primary device is active -> 409 BOOTSTRAP_ALREADY_COMPLETED
    const secondDevKp = await genEd25519();
    const secondDevId = 'second_device_blocked_02';
    const secondEncPub = makeValidX25519Pub(237);
    const secondBindSig = await secondDevKp.sign(`TP_ENC_BIND:${secondDevId}:${secondEncPub}`);
    const secondBootTok = await signTmaBootSession(userHash, secondDevId);
    const secondRegMac = bytesToB64u(new Uint8Array(32).fill(0x24));

    const secondDevRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
      ip: '198.51.100.124',
      headers: { Authorization: `Bearer ${secondBootTok}` },
      body: {
        device_id: secondDevId,
        platform: 'web',
        device_name: 'Second Browser',
        device_pubkey_b64u: secondDevKp.publicKeyB64u,
        enc_pub_key: secondEncPub,
        enc_key_sig_b64u: secondBindSig,
        reg_mac_b64u: secondRegMac,
        wrapped_user_key_b64u: makeWrap02Envelope(97, 237),
      },
    });
    assert.equal(secondDevRes.status, 409, 'Second device bootstrap with active primary device must fail 409');
    assert.equal(secondDevRes.json.error, 'BOOTSTRAP_ALREADY_COMPLETED');
    assert.equal(
      sqlite.prepare('SELECT 1 FROM user_devices WHERE user_hash = ? AND device_id = ?').get(userHash, secondDevId),
      undefined,
      'Blocked second device must NOT be inserted into user_devices'
    );
    console.log('[PASS] 6. Day-0 Bootstrap Guards (no reg_mac at rev>0 rejected, 0 fake key_v1, 2nd device 409 BOOTSTRAP_ALREADY_COMPLETED)');
  }

  // ==========================================================================
  // TEST 7: BYO Telegram API Config (/api/tma/vault/config without server secrets)
  // ==========================================================================
  {
    // Confirm no server TG_API_ID / TG_API_HASH secrets are configured in env
    assert.equal(env.TG_API_ID, undefined);
    assert.equal(env.TG_API_HASH, undefined);

    // 7a. Pre-Auth 401 with 0 D1 queries
    const qBeforeCfg = d1.queryCount;
    const unauthCfg = await callWorker('GET', '/api/tma/vault/config');
    assert.equal(unauthCfg.status, 401);
    assert.equal(d1.queryCount - qBeforeCfg, 0, 'Unauthenticated /api/tma/vault/config must perform 0 D1 queries');

    // 7b. Authenticated GET /api/tma/vault/config & /api/v1/tma/vault/config without server TG_API_* secrets -> 200 OK
    for (const cfgPath of ['/api/tma/vault/config', '/api/v1/tma/vault/config']) {
      const cfgRes = await callWorker('GET', cfgPath, {
        headers: { Authorization: `Bearer ${phoneToken}` },
      });
      assert.equal(cfgRes.status, 200, `${cfgPath} must return 200 OK when server TG_API secrets are absent`);
      assert.equal(cfgRes.json.ok, true);
      assert.equal(cfgRes.json.error, undefined);
      assert.equal(cfgRes.json.tg_api_configured, false);
      assert.equal(cfgRes.json.api_id, null);
      assert.equal(cfgRes.json.api_hash, null);
      assert.equal(cfgRes.json.admin_ed25519_pubkey, adminKp.publicKeyB64u);
    }

    // 7c. Partial/incomplete server secret (only TG_API_ID without valid 32-hex TG_API_HASH) -> still 200 OK with false/null/null
    env.TG_API_ID = '123456';
    env.TG_API_HASH = '';
    try {
      const partialCfgRes = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${phoneToken}` },
      });
      assert.equal(partialCfgRes.status, 200);
      assert.equal(partialCfgRes.json.ok, true);
      assert.equal(partialCfgRes.json.tg_api_configured, false);
      assert.equal(partialCfgRes.json.api_id, null);
      assert.equal(partialCfgRes.json.api_hash, null);
    } finally {
      delete env.TG_API_ID;
      delete env.TG_API_HASH;
    }
    console.log('[PASS] 7. BYO Config (/api/tma/vault/config returns 200 OK with tg_api_configured: false, api_id: null, api_hash: null)');
  }

  // ==========================================================================
  // TEST 8: Lifecycle & Streaming Hardening (STORAGE_CHANNELS_EMPTY + Cache Invalidation,
  //         BOT_CHAT_NOT_STARTED bot_start_url, Vault Config WeakMap Cache, 403 DEVICE_REVOKED)
  // ==========================================================================
  {
    const testDataChannel = '-1002000000001';
    const testDataSlabId = '000102030405060708090a0b0c0d0e0f';

    // 8a. Deactivate all storage channels via Admin CAS Batch -> invalidates WeakMap cache,
    //     GET /api/media/:id/sources reports storage_channels_empty: true,
    //     POST /api/v1/stream/request-slab fails fast with 403 STORAGE_CHANNELS_EMPTY (0 Telegram calls),
    //     then reactivate via Admin CAS Batch -> storage_channels_empty flips back to false.
    const curHead1 = sqlite
      .prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number; db_epoch_id: string };
    const deactivateRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: curHead1.catalog_revision_id,
        db_epoch_id: curHead1.db_epoch_id,
        storage_channels: [
          {
            channel_id: testDataChannel,
            role: 'storage',
            zone: 'eu-central',
            account_slot: 1,
            dc_id: 2,
            is_writable: 0,
            is_active: 0,
            health_status: 'degraded',
          },
        ],
      },
    });
    assert.equal(deactivateRes.status, 200, 'Admin batch must deactivate storage channel');

    const srcEmptyRes = await callWorker('GET', '/api/media/m_101/sources?season=0&episode=0', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(srcEmptyRes.status, 200);
    assert.equal(srcEmptyRes.json.storage_channels_empty, true, 'Empty storage_channels must be flagged on /api/media/:id/sources');
    assert.ok(Number(srcEmptyRes.json.server_time_ms) > 0, 'server_time_ms must be present for clock-skew checks');

    const tgBeforeEmptySlab = telegramCalls.length;
    const emptySlabRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: testDataSlabId, target_chat_id: userTgId, force_refresh: true },
    });
    assert.equal(emptySlabRes.status, 403);
    assert.equal(emptySlabRes.json.error, 'STORAGE_CHANNELS_EMPTY');
    assert.equal(telegramCalls.length, tgBeforeEmptySlab, 'STORAGE_CHANNELS_EMPTY must make 0 Telegram calls');

    // Reactivate storage channel via Admin CAS Batch -> cache invalidation restores storage_channels_empty: false
    const curHead2 = sqlite
      .prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number; db_epoch_id: string };
    const reactivateRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: curHead2.catalog_revision_id,
        db_epoch_id: curHead2.db_epoch_id,
        storage_channels: [
          {
            channel_id: testDataChannel,
            role: 'storage',
            zone: 'eu-central',
            account_slot: 1,
            dc_id: 2,
            is_writable: 1,
            is_active: 1,
            health_status: 'healthy',
          },
        ],
      },
    });
    assert.equal(reactivateRes.status, 200, 'Admin batch must reactivate storage channel');

    const srcActiveRes = await callWorker('GET', '/api/media/m_101/sources?season=0&episode=0', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(srcActiveRes.status, 200);
    assert.equal(srcActiveRes.json.storage_channels_empty, false, 'Reactivated storage channel must invalidate WeakMap cache');

    // 8b. 403 BOT_CHAT_NOT_STARTED includes validated bot_username & bot_start_url with 0 Telegram calls
    sqlite.prepare('UPDATE allowed_users SET started_bots_mask = 0 WHERE user_hash = ?').run(userHash);
    const tgBeforeBotHint = telegramCalls.length;
    const botHintRes = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { slab_id: testDataSlabId, target_chat_id: userTgId, force_refresh: true },
    });
    assert.equal(botHintRes.status, 403);
    assert.equal(botHintRes.json.error, 'BOT_CHAT_NOT_STARTED');
    assert.equal(botHintRes.json.bot_username, 'AuthMainBot');
    assert.equal(botHintRes.json.bot_start_url, 'https://t.me/AuthMainBot?start=play');
    assert.equal(telegramCalls.length, tgBeforeBotHint, 'BOT_CHAT_NOT_STARTED must make 0 Telegram calls');
    sqlite.prepare('UPDATE allowed_users SET started_bots_mask = 3 WHERE user_hash = ?').run(userHash);

    // 8c. /api/tma/vault/config WeakMap cache avoids repeating system_meta D1 reads
    //     Invalidate via beacon-config update so the next GET is guaranteed to be a cache miss, then compare with 2nd GET.
    const beaconReset = await callWorker('POST', '/api/v1/admin/beacon-config', {
      adminSign: true,
      body: { beacon_chat_id: '' },
    });
    assert.equal(beaconReset.status, 200);
    const qBeforeCfg1 = d1.queryCount;
    const cfgMissRes = await callWorker('GET', '/api/tma/vault/config', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    const qCfg1 = d1.queryCount - qBeforeCfg1;
    assert.equal(cfgMissRes.status, 200);
    const qBeforeCfg2 = d1.queryCount;
    const cfgHitRes = await callWorker('GET', '/api/tma/vault/config', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    const qCfg2 = d1.queryCount - qBeforeCfg2;
    assert.equal(cfgHitRes.status, 200);
    assert.ok(qCfg2 < qCfg1, `Cached /api/tma/vault/config must run fewer D1 queries (${qCfg2} vs ${qCfg1})`);

    // 8d. Revoked bound device gets 403 DEVICE_REVOKED (device_revoked: true) across catalog/envelopes/sources,
    //     while unauthenticated callers still fail fast with 401 and 0 D1 queries.
    const qBeforeUnauth = d1.queryCount;
    const unauthSync = await callWorker('GET', '/api/catalog/sync?since_revision=0');
    assert.equal(unauthSync.status, 401);
    assert.equal(d1.queryCount - qBeforeUnauth, 0, 'Unauthenticated /api/catalog/sync must run 0 D1 queries');

    sqlite
      .prepare('UPDATE user_devices SET revoked_at = ? WHERE user_hash = ? AND device_id = ?')
      .run(Date.now(), userHash, phoneDeviceId);

    for (const ep of [
      '/api/catalog/sync?since_revision=0',
      `/api/v1/envelopes/self?device_id=${encodeURIComponent(phoneDeviceId)}`,
      '/api/media/m_101/sources?season=0&episode=0',
    ]) {
      const revRes = await callWorker('GET', ep, {
        headers: { Authorization: `Bearer ${phoneToken}` },
      });
      assert.equal(revRes.status, 403, `Revoked bound device must receive 403 on ${ep}`);
      assert.equal(revRes.json.error, 'DEVICE_REVOKED', `Revoked bound device must return DEVICE_REVOKED on ${ep}`);
      assert.equal(revRes.json.device_revoked, true, `Revoked bound device must set device_revoked: true on ${ep}`);
    }
    console.log('[PASS] 8. Lifecycle & Streaming Guards (STORAGE_CHANNELS_EMPTY + Cache Invalidation, bot_start_url, Vault Config WeakMap Cache, 403 DEVICE_REVOKED)');
  }

  // ==========================================================================
  // TEST 9: Spent Invite for Active Users, Daily Cron Invite Cleanup,
  //         and Login-Protected Encrypted KV Catalog Snapshot (/api/v1/catalog/snapshot)
  // ==========================================================================
  {
    // Restore phoneDeviceId for Test 9 authenticated calls
    sqlite
      .prepare('UPDATE user_devices SET revoked_at = NULL WHERE user_hash = ? AND device_id = ?')
      .run(userHash, phoneDeviceId);

    // 9a. Create a 1-use invite, consume it with a new user, then verify an already-active user
    //     clicking the spent invite via BOTH /api/auth/tma-session AND /webhook (/start inv_...)
    //     succeeds without error and does not increment used_count.
    const invCreateRes = await callWorker('POST', '/api/v1/admin/invites/create', {
      adminSign: true,
      body: { label: 'OneUseTest', max_uses: 1, expires_in_hours: 24 },
    });
    assert.equal(invCreateRes.status, 200);
    const invToken = String(invCreateRes.json.token);
    const invHash = String(invCreateRes.json.token_hash);

    const nowSec = Math.floor(Date.now() / 1000);
    const invitedUserId = 99887766;
    const firstRedeemInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: invitedUserId, first_name: 'InvitedUser' },
      nowSec,
      [['start_param', invToken]]
    );
    const firstRedeemRes = await callWorker('POST', '/api/auth/tma-session', {
      headers: { 'X-Telegram-Init-Data': firstRedeemInit },
      body: {},
    });
    assert.equal(firstRedeemRes.status, 200, 'First user must redeem 1-use invite');
    const invitedUserToken = String(firstRedeemRes.json.session_token);

    // Uninvited second user must still be rejected with 403 on spent invite
    const secondUserInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 99887767, first_name: 'Outsider' },
      nowSec + 1,
      [['start_param', invToken]]
    );
    const secondUserRes = await callWorker('POST', '/api/auth/tma-session', {
      headers: { 'X-Telegram-Init-Data': secondUserInit },
      body: {},
    });
    assert.equal(secondUserRes.status, 403, 'Outsider must be rejected on spent invite');

    // Already-active user re-clicking spent invite via /api/auth/tma-session -> 200 OK
    const activeRepeatInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: invitedUserId, first_name: 'InvitedUser' },
      nowSec + 2,
      [['start_param', invToken]]
    );
    const activeRepeatRes = await callWorker('POST', '/api/auth/tma-session', {
      headers: { 'X-Telegram-Init-Data': activeRepeatInit },
      body: { invite_token: invToken },
    });
    assert.equal(activeRepeatRes.status, 200, 'Already-active user must log in normally on spent invite');
    assert.equal(activeRepeatRes.json.ok, true);
    assert.equal(activeRepeatRes.json.status, 'active');

    // Already-active user re-clicking spent invite via /webhook /start inv_... -> 200 OK + already_active welcome
    const tgBeforeHook = telegramCalls.length;
    const hookRepeatRes = await callWorker('POST', '/webhook', {
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 'test-webhook-secret-v14' },
      body: {
        update_id: 88001,
        message: {
          message_id: 501,
          from: { id: invitedUserId, is_bot: false, first_name: 'InvitedUser' },
          chat: { id: invitedUserId, type: 'private' },
          text: `/start ${invToken}`,
        },
      },
    });
    assert.equal(hookRepeatRes.status, 200);
    assert.equal(hookRepeatRes.json.invite_redeemed, true, 'Webhook /start with spent invite must succeed for active user');
    const lastTgMsg = telegramCalls.slice(tgBeforeHook).find((c) => c.url.includes('/sendMessage'));
    assert.ok(lastTgMsg?.body?.reply_markup?.inline_keyboard?.[0]?.[0]?.web_app?.url, 'Active user must receive Mini-App button');
    const invRowAfter = sqlite.prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?').get(invHash) as { used_count: number };
    assert.equal(invRowAfter.used_count, 1, 'Active user must not increment invite used_count');

    // 9b. Daily Cron Cleanup removes invite_tokens expired > 7d or revoked/exhausted > 7d, keeping fresh ones
    const nowMs = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    sqlite
      .prepare(
        "INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at) VALUES (?, ?, 1, 0, 0, ?, ?)"
      )
      .run('hash_old_expired', 'OldExpired', nowMs - 10 * DAY_MS, nowMs - 12 * DAY_MS);
    sqlite
      .prepare(
        "INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at) VALUES (?, ?, 1, 0, 1, ?, ?)"
      )
      .run('hash_old_revoked', 'OldRevoked', nowMs + 5 * DAY_MS, nowMs - 9 * DAY_MS);
    sqlite
      .prepare(
        "INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at) VALUES (?, ?, 1, 0, 0, ?, ?)"
      )
      .run('hash_recent_expired', 'RecentExpired', nowMs - 2 * DAY_MS, nowMs - 3 * DAY_MS);

    await workerScheduled({ scheduledTime: nowMs, forceCleanup: true }, env, {
      waitUntil: (p) => pendingWaitUntils.push(p),
    });
    assert.equal(
      sqlite.prepare('SELECT token_hash FROM invite_tokens WHERE token_hash = ?').get('hash_old_expired'),
      undefined,
      'Invite expired >7 days ago must be cleaned up by daily cron'
    );
    assert.equal(
      sqlite.prepare('SELECT token_hash FROM invite_tokens WHERE token_hash = ?').get('hash_old_revoked'),
      undefined,
      'Revoked invite older than 7 days must be cleaned up by daily cron'
    );
    assert.ok(
      sqlite.prepare('SELECT token_hash FROM invite_tokens WHERE token_hash = ?').get('hash_recent_expired'),
      'Recently expired invite (<7d) must be retained'
    );

    // 9c. Encrypted 0-D1 KV Catalog Snapshot (/api/v1/admin/catalog/snapshot & /api/v1/catalog/snapshot)
    const qBeforeSnapUnauth = d1.queryCount;
    const unauthSnapRes = await callWorker('GET', '/api/v1/catalog/snapshot');
    assert.equal(unauthSnapRes.status, 401, 'Unauthenticated snapshot request must fail with 401');
    assert.equal(d1.queryCount - qBeforeSnapUnauth, 0, 'Unauthenticated snapshot must run 0 D1 queries');

    // Reject plaintext/non-0x02 envelope upload
    const badEnv = bytesToB64u(new Uint8Array(120).fill(0x7b)); // '{'
    const badSnapUpload = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: { kind: 'part', file: 'tp-snap-0001.bin', envelope_b64u: badEnv },
    });
    assert.equal(badSnapUpload.status, 400);
    assert.equal(badSnapUpload.json.error, 'SNAPSHOT_ENVELOPE_MUST_BE_0X02');

    // Upload valid 0x02 part + manifest
    const validSnapPartEnv = makeGcm02Envelope(4096, 77);
    const validSnapSha = await sha256Hex(validSnapPartEnv);
    const partUpRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: { kind: 'part', file: 'tp-snap-0001.bin', envelope_b64u: validSnapPartEnv, sha256: validSnapSha },
    });
    assert.equal(partUpRes.status, 200);
    assert.equal(partUpRes.json.sha256, validSnapSha);

    const manUpRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: {
        kind: 'manifest',
        manifest: {
          version: 1,
          envelope_version: '0x02',
          key_version: 1,
          snapshot_revision_id: 42,
          db_epoch_id: 'ep_snap_kv',
          total_items: 123,
          parts: [{ file: 'tp-snap-0001.bin', sha256: validSnapSha, bytes: validSnapPartEnv.length, item_count: 123 }],
        },
      },
    });
    assert.equal(manUpRes.status, 200);

    // Authenticated user fetches manifest & part from KV
    const snapManRes = await callWorker('GET', '/api/v1/catalog/snapshot', {
      headers: { Authorization: `Bearer ${invitedUserToken}` },
    });
    assert.equal(snapManRes.status, 200);
    assert.equal(snapManRes.json.snapshot_revision_id, 42);
    assert.equal(snapManRes.json.parts[0].file, 'tp-snap-0001.bin');

    const manEtag = snapManRes.headers.get('etag') || '';
    assert.ok(manEtag.includes('tp-snap-v1-42-1'));
    const snap304Res = await callWorker('GET', '/api/v1/catalog/snapshot', {
      headers: { Authorization: `Bearer ${invitedUserToken}`, 'If-None-Match': manEtag },
    });
    assert.equal(snap304Res.status, 304);

    const snapPartRes = await callWorker('GET', '/api/v1/catalog/snapshot/tp-snap-0001.bin', {
      headers: { Authorization: `Bearer ${invitedUserToken}` },
    });
    assert.equal(snapPartRes.status, 200);
    assert.equal(snapPartRes.text, validSnapPartEnv);

    const badPartNameRes = await callWorker('GET', '/api/v1/catalog/snapshot/..%2Fsecret.json', {
      headers: { Authorization: `Bearer ${invitedUserToken}` },
    });
    assert.equal(badPartNameRes.status, 400);
    assert.equal(badPartNameRes.json.error, 'INVALID_SNAPSHOT_PART');

    console.log('[PASS] 9. Spent Invite (Active User), Daily Cron Invite Cleanup (>7d) & Authenticated KV Catalog Snapshot (/api/v1/catalog/snapshot)');
  }

  console.log('\nALL TELEPORT V1.4-FINAL WORKER-GUARDS & 0x02-PAIRING TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
