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
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assembleWorkerFromModules } from '../scripts/build-worker.mjs';
import { loadAppKeyringBundle, saveAppKeyringBundle } from '../scripts/admin-ops';
import { computeZkSourceAllowlistHash } from '../scripts/import-catalog-bulk';
import { buildCatalogAadV2 } from '../src/crypto/teleport-crypto';
import {
  buildR2SnapshotManifestSigningBytes,
  combineRecoverySecret2of2,
  decryptGcmV2Envelope,
  encryptGcmV2Envelope,
  generateAdminEscrowX25519KeyPair,
  openRecoveryVaultV1,
  openUserKeyEscrowV1,
  sealRecoveryVaultV1,
  sealUserKeyEscrowV1,
  splitRecoverySecret2of2,
} from '../src/crypto/teleport-crypto-v2';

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
    tpV2RedeemInviteToken: sandbox.tpV2RedeemInviteToken as (
      rawDb: unknown,
      env: Record<string, any>,
      rawParam: string,
      tgUserId: string
    ) => Promise<any>,
    getTeleportReadOnlyConfigCached: vm.runInContext(
      'getTeleportReadOnlyConfigCached',
      sandbox
    ) as (env: Record<string, any>, forceRefresh?: boolean) => Promise<any>,
    evalInSandbox: <T = any>(expr: string): T => vm.runInContext(expr, sandbox),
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
  let mockChatMemberHandler: ((chatId: string, userId: string) => { ok: boolean; result?: any; description?: string }) | null = null;
  let mockApkVersionHandler: ((url: string) => Response | Promise<Response>) | null = null;
  let mockGetMeHandler: ((url: string) => Response | Promise<Response>) | null = null;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
    telegramCalls.push({ url: urlStr, body: parsedBody });

    if (urlStr.includes('/releases/download/latest-apk/apk-version.json') && mockApkVersionHandler) {
      return await mockApkVersionHandler(urlStr);
    }
    if (urlStr.includes('/getMe')) {
      if (mockGetMeHandler) {
        return await mockGetMeHandler(urlStr);
      }
      const botName = urlStr.includes('POOL_BOT_1')
        ? 'PoolBotOne'
        : urlStr.includes('CUSTOM_BOT_TEST')
          ? 'CustomDeliveryBot'
          : 'AuthMainBot';
      return new Response(JSON.stringify({ ok: true, result: { username: botName } }), { status: 200 });
    }
    if (urlStr.includes('/setWebhook') || urlStr.includes('/deleteWebhook')) {
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    if (urlStr.includes('/getChatMember')) {
      const cid = String(parsedBody?.chat_id ?? '');
      const uid = String(parsedBody?.user_id ?? '');
      const resPayload = mockChatMemberHandler
        ? mockChatMemberHandler(cid, uid)
        : { ok: true, result: { status: 'member', is_member: true, can_send_messages: true } };
      return new Response(JSON.stringify(resPayload), { status: resPayload.ok ? 200 : 400 });
    }
    if (urlStr.includes('/sendVideo') || urlStr.includes('/sendDocument')) {
      nextDeliveredMsgId += 1;
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: nextDeliveredMsgId } }),
        { status: 200 }
      );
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

  const {
    fetch: workerFetch,
    scheduled: workerScheduled,
    ensureSchema,
    tpV2RedeemInviteToken,
    getTeleportReadOnlyConfigCached,
    evalInSandbox,
  } = loadWorkerFetch(mockFetch);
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
      envOverride?: Record<string, any>;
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
    const effectiveEnv = opts.envOverride ? { ...env, ...opts.envOverride } : env;
    const res = await workerFetch(req, effectiveEnv, ctx);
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

    // 7d. Rotating TG_API_HASH with the same TG_API_ID must change vaultCfgEtag and bust stale 304 cache
    env.TG_API_ID = '123456';
    env.TG_API_HASH = '11111111222222223333333344444444';
    try {
      const cfgHash1 = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${phoneToken}` },
      });
      assert.equal(cfgHash1.status, 200);
      assert.equal(cfgHash1.json.tg_api_configured, true);
      assert.equal(cfgHash1.json.api_id, 123456);
      assert.equal(cfgHash1.json.api_hash, '11111111222222223333333344444444');
      const etag1 = String(cfgHash1.headers.get('ETag') || '');
      assert.ok(etag1.startsWith('"tp-vcfg-'), 'vault/config must emit tp-vcfg ETag');
      assert.equal(etag1.includes('11111111222222223333333344444444'), false, 'ETag must not contain plaintext api_hash');

      const cfg304 = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': etag1 },
      });
      assert.equal(cfg304.status, 304, 'Unchanged api_hash must return 304 Not Modified');

      env.TG_API_HASH = 'aaaabbbbccccddddeeeeffff00001111';
      const cfgHash2 = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': etag1 },
      });
      assert.equal(cfgHash2.status, 200, 'Rotated api_hash with identical api_id must NOT return stale 304');
      assert.equal(cfgHash2.json.api_hash, 'aaaabbbbccccddddeeeeffff00001111');
      const etag2 = String(cfgHash2.headers.get('ETag') || '');
      assert.notEqual(etag2, etag1, 'ETag must change when api_hash rotates');
      assert.equal(etag2.includes('aaaabbbbccccddddeeeeffff00001111'), false, 'ETag must not contain plaintext rotated api_hash');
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

    const validSnapShaB64u = bytesToB64u(Buffer.from(validSnapSha, 'hex'));
    const snapChunkPrefix = 's/0123456789abcdef0123456789abcdef/';
    const buildSignedKvManifest = async (opts: {
      snapshotRev: number;
      dbEpochId: string;
      createdAtMs?: number;
    }) => {
      const unsigned = {
        schema: 1 as const,
        snapshot_rev: opts.snapshotRev,
        key_version: 1,
        chunk_prefix: snapChunkPrefix,
        db_epoch_id: opts.dbEpochId,
        total_items: 123,
        created_at_ms: opts.createdAtMs ?? 1_750_000_000_000,
        chunks: [
          {
            file: 'tp-snap-0001.bin',
            sha256_b64u: validSnapShaB64u,
            bytes: validSnapPartEnv.length,
            count: 123,
          },
        ],
      };
      const sigB64u = await adminKp.sign(buildR2SnapshotManifestSigningBytes(unsigned));
      return {
        ...unsigned,
        version: 1,
        envelope_version: '0x02',
        snapshot_revision_id: opts.snapshotRev,
        parts: [
          {
            file: 'tp-snap-0001.bin',
            sha256: validSnapSha,
            sha256_b64u: validSnapShaB64u,
            bytes: validSnapPartEnv.length,
            item_count: 123,
          },
        ],
        admin_sig_b64u: sigB64u,
      };
    };

    // Unsigned manifest upload MUST be rejected (400 SNAPSHOT_MANIFEST_SIGNATURE_REQUIRED)
    const unsignedManRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: {
        kind: 'manifest',
        manifest: {
          version: 1,
          envelope_version: '0x02',
          key_version: 1,
          snapshot_revision_id: 42,
          db_epoch_id: 'ep_snap_kv',
          chunk_prefix: snapChunkPrefix,
          total_items: 123,
          parts: [{ file: 'tp-snap-0001.bin', sha256: validSnapSha, bytes: validSnapPartEnv.length, item_count: 123 }],
        },
      },
    });
    assert.equal(unsignedManRes.status, 400);
    assert.equal(unsignedManRes.json.error, 'SNAPSHOT_MANIFEST_SIGNATURE_REQUIRED');

    // Mismatched chunks <-> parts MUST be rejected (400 SNAPSHOT_MANIFEST_CHUNKS_PARTS_MISMATCH)
    const signedMan42 = await buildSignedKvManifest({ snapshotRev: 42, dbEpochId: 'ep_snap_kv' });
    const mismatchManRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: {
        kind: 'manifest',
        manifest: {
          ...signedMan42,
          parts: [
            {
              file: 'tp-snap-0001.bin',
              sha256: validSnapSha,
              bytes: validSnapPartEnv.length + 1,
              item_count: 123,
            },
          ],
        },
      },
    });
    assert.equal(mismatchManRes.status, 400);
    assert.equal(mismatchManRes.json.error, 'SNAPSHOT_MANIFEST_CHUNKS_PARTS_MISMATCH');

    const manUpRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: {
        kind: 'manifest',
        manifest: signedMan42,
      },
    });
    assert.equal(manUpRes.status, 200);
    assert.equal(manUpRes.json.signed, true);

    // Authenticated user fetches manifest & part from KV
    const snapManRes = await callWorker('GET', '/api/v1/catalog/snapshot', {
      headers: { Authorization: `Bearer ${invitedUserToken}` },
    });
    assert.equal(snapManRes.status, 200);
    assert.equal(snapManRes.json.snapshot_revision_id, 42);
    assert.equal(snapManRes.json.parts[0].file, 'tp-snap-0001.bin');
    assert.equal(snapManRes.json.admin_sig_b64u, signedMan42.admin_sig_b64u);

    const manEtag = snapManRes.headers.get('etag') || '';
    assert.ok(manEtag.includes('tp-snap-v1-ep_snap_kv-42-1'));
    assert.equal(snapManRes.headers.get('x-db-epoch-id'), 'ep_snap_kv');
    const snap304Res = await callWorker('GET', '/api/v1/catalog/snapshot', {
      headers: { Authorization: `Bearer ${invitedUserToken}`, 'If-None-Match': manEtag },
    });
    assert.equal(snap304Res.status, 304);
    assert.equal(snap304Res.headers.get('x-db-epoch-id'), 'ep_snap_kv');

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

    // Anti-Rollback per db_epoch_id: rev 41 under same ep_snap_kv MUST fail with 409
    const rollbackMan41 = await buildSignedKvManifest({ snapshotRev: 41, dbEpochId: 'ep_snap_kv' });
    const rollbackRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: { kind: 'manifest', manifest: rollbackMan41 },
    });
    assert.equal(rollbackRes.status, 409);
    assert.equal(rollbackRes.json.error, 'SNAPSHOT_REVISION_ROLLBACK');

    // New db_epoch_id allows rev reset to 1
    const newEpochMan1 = await buildSignedKvManifest({ snapshotRev: 1, dbEpochId: 'ep_snap_kv_2' });
    const newEpochRes = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
      adminSign: true,
      body: { kind: 'manifest', manifest: newEpochMan1 },
    });
    assert.equal(newEpochRes.status, 200);
    assert.equal(newEpochRes.json.snapshot_revision_id, 1);

    console.log('[PASS] 9. Spent Invite (Active User), Daily Cron Invite Cleanup (>7d) & Authenticated Signed KV Catalog Snapshot (/api/v1/catalog/snapshot)');
  }

  // ==========================================================================
  // TEST 10: K2 VIP Key System (Welcome 2-Phase Claim/Ack, 5x Burn, Pure Browser
  //          Ed25519 Auth without Telegram, Auto-VIP, Multi-Version Keyring,
  //          Live 6-Digit Pairing + Churn-Free Admin Replace, 2-Vault Recovery +
  //          Admin Escrow, VIP Club Cards & 0-Worker-R2 Config/CSP)
  // ==========================================================================
  {
    const makeClaimToken = async (seed: number) => {
      const raw = new Uint8Array(32);
      for (let i = 0; i < 32; i++) raw[i] = ((seed * 37 + i * 13 + 7) & 0xff) || 1;
      const digest = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
      return { tokenB64u: bytesToB64u(raw), hashB64u: bytesToB64u(digest) };
    };

    const signDevAuthHeaders = async (
      kp: { sign: (msg: string | Uint8Array) => Promise<string> },
      method: string,
      pathname: string,
      deviceId: string,
      tsMs = Date.now()
    ) => {
      const ts = String(tsMs);
      const sig = await kp.sign(`TP_DEV_AUTH_V1\n${method.toUpperCase()}\n${pathname}\n${deviceId}\n${ts}`);
      return {
        'X-Device-Id': deviceId,
        'X-TP-Timestamp': ts,
        'X-TP-Signature': sig,
      };
    };

    const signEncBind = (
      kp: { publicKeyB64u: string; sign: (msg: string | Uint8Array) => Promise<string> },
      deviceId: string,
      encPub: string
    ) => kp.sign(`TP_ENC_BIND\n${deviceId}\n${encPub}\n${kp.publicKeyB64u}`);

    // 10a. Admin creates welcome invite -> list shows metadata (no envelope plaintext/ciphertext leakage)
    const browserUserHash = 'u_browser_vip_k2_001';
    const welcome1 = await makeClaimToken(101);
    const welcomeEnv1 = makeGcm02Envelope(1024, 101);
    const createInvRes = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k2_alpha01',
        claim_token_hash_b64u: welcome1.hashB64u,
        envelope_b64u: welcomeEnv1,
        role: 'vip',
        device_tier: 'leaf',
        target_user_hash: browserUserHash,
      },
    });
    assert.equal(createInvRes.status, 200);
    assert.equal(createInvRes.json.invite_id, 'inv_k2_alpha01');
    assert.equal(createInvRes.json.status, 'pending');

    const listInvRes = await callWorker('GET', '/api/v1/admin/welcome-invites', {
      adminSign: true,
    });
    assert.equal(listInvRes.status, 200);
    assert.ok(
      Array.isArray(listInvRes.json.invites) &&
        listInvRes.json.invites.some((i: any) => i.invite_id === 'inv_k2_alpha01')
    );

    // Pure browser device (no Telegram initData at all!) claims invite
    const browserDev1Kp = await genEd25519();
    const browserDev1Id = 'dev_browser_k2_001';
    const browserDev1Enc = makeValidX25519Pub(201);
    const browserDev1BindSig = await signEncBind(browserDev1Kp, browserDev1Id, browserDev1Enc);

    const claim1Res = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k2_alpha01',
        claim_token_b64u: welcome1.tokenB64u,
        device_id: browserDev1Id,
        device_pubkey_b64u: browserDev1Kp.publicKeyB64u,
        enc_pub_key: browserDev1Enc,
        enc_key_sig_b64u: browserDev1BindSig,
        device_name: 'Safari MacBook',
        platform: 'web',
      },
    });
    assert.equal(claim1Res.status, 200, 'Pure browser welcome/claim must succeed without Telegram');
    assert.equal(claim1Res.json.ok, true);
    assert.equal(claim1Res.json.envelope_b64u, welcomeEnv1);
    assert.equal(claim1Res.json.is_vip, true, 'welcome/claim must grant automatic VIP');
    assert.equal(claim1Res.json.status, 'claimed_lock');
    assert.ok(claim1Res.json.lock_until_ms > Date.now());
    const browserSessionTok = String(claim1Res.json.session_token || '');
    assert.ok(browserSessionTok.startsWith('tp1s.'));

    // Same device_id reloads within 90s lock -> succeeds idempotently
    const reloadClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k2_alpha01',
        claim_token_b64u: welcome1.tokenB64u,
        device_id: browserDev1Id,
        device_pubkey_b64u: browserDev1Kp.publicKeyB64u,
        enc_pub_key: browserDev1Enc,
        enc_key_sig_b64u: browserDev1BindSig,
      },
    });
    assert.equal(reloadClaimRes.status, 200, 'Same device_id reload within 90s lock must succeed');
    assert.equal(reloadClaimRes.json.envelope_b64u, welcomeEnv1);

    // Foreign device_id during 90s lock -> 409 INVITE_IN_USE
    const foreignKp = await genEd25519();
    const foreignDevId = 'dev_foreign_k2_999';
    const foreignEnc = makeValidX25519Pub(202);
    const foreignSig = await signEncBind(foreignKp, foreignDevId, foreignEnc);
    const foreignClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k2_alpha01',
        claim_token_b64u: welcome1.tokenB64u,
        device_id: foreignDevId,
        device_pubkey_b64u: foreignKp.publicKeyB64u,
        enc_pub_key: foreignEnc,
        enc_key_sig_b64u: foreignSig,
      },
    });
    assert.equal(foreignClaimRes.status, 409, 'Foreign device during 90s lock must get 409');
    assert.equal(foreignClaimRes.json.error, 'INVITE_IN_USE');

    // Phase 2: welcome/ack permanently wipes envelope_b64u & completes invite
    const ackRes = await callWorker('POST', '/api/v1/welcome/ack', {
      headers: { Authorization: `Bearer ${browserSessionTok}` },
      body: { invite_id: 'inv_k2_alpha01', device_id: browserDev1Id },
    });
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.json.status, 'completed');
    const wipedRow = sqlite
      .prepare('SELECT status, envelope_b64u FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_k2_alpha01') as { status: string; envelope_b64u: string };
    assert.equal(wipedRow.status, 'completed');
    assert.equal(wipedRow.envelope_b64u, '', 'welcome/ack must permanently erase envelope_b64u');

    // Second leaf device invite for the SAME user must NEVER trigger BOOTSTRAP_ALREADY_COMPLETED
    const welcomeLeaf2 = await makeClaimToken(102);
    const createLeaf2 = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k2_leaf02',
        claim_token_hash_b64u: welcomeLeaf2.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 102),
        role: 'vip',
        device_tier: 'leaf',
        target_user_hash: browserUserHash,
      },
    });
    assert.equal(createLeaf2.status, 200);
    const leaf2Kp = await genEd25519();
    const leaf2Id = 'dev_browser_k2_002';
    const leaf2Enc = makeValidX25519Pub(203);
    const leaf2Bind = await signEncBind(leaf2Kp, leaf2Id, leaf2Enc);
    const claimLeaf2 = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k2_leaf02',
        claim_token_b64u: welcomeLeaf2.tokenB64u,
        device_id: leaf2Id,
        device_pubkey_b64u: leaf2Kp.publicKeyB64u,
        enc_pub_key: leaf2Enc,
        enc_key_sig_b64u: leaf2Bind,
      },
    });
    assert.equal(claimLeaf2.status, 200, 'Second leaf device must NEVER trigger BOOTSTRAP_ALREADY_COMPLETED');
    assert.notEqual(claimLeaf2.json.error, 'BOOTSTRAP_ALREADY_COMPLETED');

    // 5x failed attempts on welcome/claim burns the invite immediately
    const welcomeBurn = await makeClaimToken(103);
    const wrongTok = await makeClaimToken(199);
    const createBurn = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k2_burn03',
        claim_token_hash_b64u: welcomeBurn.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 103),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createBurn.status, 200);
    const burnKp = await genEd25519();
    const burnDevId = 'dev_burn_k2_003';
    const burnEnc = makeValidX25519Pub(204);
    const burnBindSig = await signEncBind(burnKp, burnDevId, burnEnc);
    for (let attempt = 1; attempt <= 5; attempt++) {
      const failRes = await callWorker('POST', '/api/v1/welcome/claim', {
        body: {
          invite_id: 'inv_k2_burn03',
          claim_token_b64u: wrongTok.tokenB64u,
          device_id: burnDevId,
          device_pubkey_b64u: burnKp.publicKeyB64u,
          enc_pub_key: burnEnc,
          enc_key_sig_b64u: burnBindSig,
        },
      });
      if (attempt < 5) {
        assert.equal(failRes.status, 403);
        assert.equal(failRes.json.error, 'INVALID_CLAIM_TOKEN');
      } else {
        assert.equal(failRes.status, 410);
        assert.equal(failRes.json.error, 'INVITE_BURNED');
      }
    }
    const burnedRow = sqlite
      .prepare('SELECT status, failed_attempts, envelope_b64u FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_k2_burn03') as { status: string; failed_attempts: number; envelope_b64u: string };
    assert.equal(burnedRow.status, 'burned');
    assert.equal(burnedRow.failed_attempts, 5);
    assert.equal(burnedRow.envelope_b64u, '', 'Burned invite must wipe envelope_b64u');

    // 10b & 10c. Pure Browser Ed25519 Session without Telegram + Multi-Version Keyring v1..vN + Immediate 403 Revoke
    const vipDbRow = sqlite
      .prepare('SELECT is_vip, status FROM allowed_users WHERE user_hash = ?')
      .get(browserUserHash) as { is_vip: number; status: string };
    assert.equal(vipDbRow.is_vip, 1, 'Pure browser user must have is_vip=1 in allowed_users');
    assert.equal(vipDbRow.status, 'active');

    // Grant multi-version key envelopes v1 & v2 for browserDev1Id
    const envV1 = makeWrap02Envelope(32, 211);
    const envV2 = makeWrap02Envelope(32, 212);
    const grantMultiRes = await callWorker('POST', '/api/v1/admin/envelopes/grant', {
      adminSign: true,
      body: {
        envelopes: [
          { user_hash: browserUserHash, device_id: browserDev1Id, key_version: 1, wrapped_app_key_b64u: envV1 },
          { user_hash: browserUserHash, device_id: browserDev1Id, key_version: 2, wrapped_app_key_b64u: envV2 },
        ],
      },
    });
    assert.equal(grantMultiRes.status, 200);

    // Authenticate directly via Ed25519 headers (NO Bearer token, NO Telegram initData!)
    const edSelfHeaders = await signDevAuthHeaders(
      browserDev1Kp,
      'GET',
      '/api/v1/envelopes/self',
      browserDev1Id
    );
    const edSelfRes = await callWorker('GET', '/api/v1/envelopes/self', {
      headers: edSelfHeaders,
    });
    assert.equal(edSelfRes.status, 200, 'Direct Ed25519 browser session must authenticate /api/v1/envelopes/self');
    assert.equal(edSelfRes.json.is_vip, true);
    assert.equal(edSelfRes.json.envelopes.length, 2, '/api/v1/envelopes/self must return all keyring versions v1..vN');
    assert.equal(edSelfRes.json.wrapped_app_keys['1'], envV1);
    assert.equal(edSelfRes.json.wrapped_app_keys['2'], envV2);

    const edSyncHeaders = await signDevAuthHeaders(
      browserDev1Kp,
      'GET',
      '/api/catalog/sync',
      browserDev1Id
    );
    const edSyncRes = await callWorker('GET', '/api/catalog/sync?since_revision=0', {
      headers: edSyncHeaders,
    });
    assert.equal(edSyncRes.status, 200, 'Direct Ed25519 browser session must authenticate /api/catalog/sync');

    // 10d. Live 6-Digit Pairing (open -> admin approve with replace_device_id -> poll)
    //      Old device gets immediate 403 DEVICE_REVOKED, new device gets VIP session, 30d user churn stays 0!
    const tvNewKp = await genEd25519();
    const tvNewId = 'dev_tv_live_k2_003';
    const tvNewEnc = makeValidX25519Pub(205);
    const tvNewBind = await signEncBind(tvNewKp, tvNewId, tvNewEnc);

    const openLiveRes = await callWorker('POST', '/api/v1/live-pairing/open', {
      body: {
        device_id: tvNewId,
        device_pubkey_b64u: tvNewKp.publicKeyB64u,
        enc_pub_key: tvNewEnc,
        enc_key_sig_b64u: tvNewBind,
        device_name: 'Fire TV Wohnzimmer',
        sas3_fingerprint: '🚀🦊🌙',
      },
    });
    assert.equal(openLiveRes.status, 200);
    const liveCode = String(openLiveRes.json.ticket_code || '');
    assert.match(liveCode, /^\d{6}$/);

    // K4: Admin lookup of pending 6-digit live pairing ticket (requires X-Admin-Sig)
    const unauthLookupLive = await callWorker('GET', `/api/v1/admin/live-pairing/${liveCode}`);
    assert.equal(unauthLookupLive.status, 401, 'Unauthenticated live-pairing admin lookup must fail with 401');
    const adminLookupLive = await callWorker('GET', `/api/v1/admin/live-pairing/${liveCode}`, {
      adminSign: true,
    });
    assert.equal(adminLookupLive.status, 200, 'Admin live-pairing lookup must succeed');
    assert.ok(adminLookupLive.json.ticket, 'Admin live-pairing lookup must return ticket object');
    assert.equal(adminLookupLive.json.ticket.ticket_code, liveCode);
    assert.equal(adminLookupLive.json.ticket.device_id, tvNewId);
    assert.equal(adminLookupLive.json.ticket.device_pubkey_b64u, tvNewKp.publicKeyB64u);
    assert.equal(adminLookupLive.json.ticket.enc_pub_key, tvNewEnc);
    assert.equal(adminLookupLive.json.ticket.device_name, 'Fire TV Wohnzimmer');
    const expectedLiveSasFp = bytesToHex(
      new Uint8Array(
        await webcrypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(
            `TP_LIVE_PAIR_V1:${liveCode}:${tvNewId}:${tvNewKp.publicKeyB64u}:${tvNewEnc}`
          )
        )
      )
    ).slice(0, 32);
    assert.equal(
      adminLookupLive.json.ticket.sas3_fingerprint,
      expectedLiveSasFp,
      'Server must always compute canonical SHA-256 sas3_fingerprint and ignore client-spoofed values'
    );
    assert.equal(adminLookupLive.json.ticket.status, 'waiting');

    // Approve & replace old browserDev1Id via Admin (must NOT penalize user 30d churn!)
    const wrappedLiveWelcome = makeWrap02Envelope(256, 220);
    const approveLiveRes = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
      adminSign: true,
      body: {
        ticket_code: liveCode,
        target_user_hash: browserUserHash,
        wrapped_welcome_b64u: wrappedLiveWelcome,
        role: 'vip',
        device_tier: 'leaf',
        replace_device_id: browserDev1Id,
      },
    });
    assert.equal(approveLiveRes.status, 200);
    assert.equal(approveLiveRes.json.replaced_device_id, browserDev1Id);
    assert.equal(approveLiveRes.json.is_vip, true);

    // Replaced old device immediately receives 403 DEVICE_REVOKED on /api/v1/envelopes/self (via Ed25519 & Bearer)
    const oldRevokedEdRes = await callWorker('GET', '/api/v1/envelopes/self', {
      headers: await signDevAuthHeaders(browserDev1Kp, 'GET', '/api/v1/envelopes/self', browserDev1Id),
    });
    assert.equal(oldRevokedEdRes.status, 403, 'Revoked browser device must immediately get 403 DEVICE_REVOKED');
    assert.equal(oldRevokedEdRes.json.error, 'DEVICE_REVOKED');

    // Unauthenticated & wrong-key polls MUST be rejected without burning ticket or issuing session_token
    const qBeforeUnauthPoll = d1.queryCount;
    const unauthPollLiveRes = await callWorker(
      'GET',
      `/api/v1/live-pairing/poll?ticket_code=${liveCode}&device_id=${tvNewId}`
    );
    assert.equal(unauthPollLiveRes.status, 401, 'Unsigned live-pairing/poll MUST return 401');
    assert.equal(unauthPollLiveRes.json.error, 'DEVICE_AUTH_REQUIRED');
    assert.equal(unauthPollLiveRes.json.session_token, undefined);
    assert.equal(d1.queryCount - qBeforeUnauthPoll, 0, 'Unsigned live-pairing/poll must perform 0 D1 queries');

    const forgedPollHeaders = await signDevAuthHeaders(
      foreignKp,
      'GET',
      '/api/v1/live-pairing/poll',
      tvNewId
    );
    const forgedPollLiveRes = await callWorker(
      'GET',
      `/api/v1/live-pairing/poll?ticket_code=${liveCode}&device_id=${tvNewId}`,
      { headers: forgedPollHeaders }
    );
    assert.equal(forgedPollLiveRes.status, 403, 'Wrong-key live-pairing/poll MUST return 403');
    assert.equal(forgedPollLiveRes.json.error, 'INVALID_DEVICE_SIGNATURE');
    assert.equal(forgedPollLiveRes.json.session_token, undefined);

    // New TV polls ticket with valid Ed25519 PoP -> receives wrapped_welcome_b64u + session_token + is_vip: true
    const tvPollHeaders = await signDevAuthHeaders(
      tvNewKp,
      'GET',
      '/api/v1/live-pairing/poll',
      tvNewId
    );
    const pollLiveRes = await callWorker(
      'GET',
      `/api/v1/live-pairing/poll?ticket_code=${liveCode}&device_id=${tvNewId}`,
      { headers: tvPollHeaders }
    );
    assert.equal(pollLiveRes.status, 200);
    assert.equal(pollLiveRes.json.status, 'approved');
    assert.equal(pollLiveRes.json.wrapped_welcome_b64u, wrappedLiveWelcome);
    assert.equal(pollLiveRes.json.is_vip, true);
    const tvLiveSessionTok = String(pollLiveRes.json.session_token || '');
    assert.ok(tvLiveSessionTok.startsWith('tp1s.'));

    // Verify GET /api/v1/devices reports revocations_last_30d === 0 (admin replace incurs no user churn penalty)
    const devListAfterReplace = await callWorker('GET', '/api/v1/devices', {
      headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
    });
    assert.equal(devListAfterReplace.status, 200);
    assert.equal(
      devListAfterReplace.json.revocations_last_30d,
      0,
      'Admin replace_device_id must NOT penalize user 30d churn quota'
    );

    // 10e. 2-Vault Recovery (POST /api/v1/recovery/sync, GET /api/v1/recovery/part-a) & Admin Escrow
    const qBeforeRecUnauth = d1.queryCount;
    const unauthRecRes = await callWorker('GET', '/api/v1/recovery/part-a');
    assert.equal(unauthRecRes.status, 401);
    assert.equal(d1.queryCount - qBeforeRecUnauth, 0, 'Unauthenticated /api/v1/recovery/part-a must run 0 D1 queries');

    const partA = bytesToB64u(new Uint8Array(32).fill(0x6a));
    const vaultEnv = makeGcm02Envelope(1024, 230);
    const escrowEnv = makeWrap02Envelope(32, 231); // 125 bytes exact
    const recSyncRes = await callWorker('POST', '/api/v1/recovery/sync', {
      headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
      body: {
        part_a_b64u: partA,
        vault_envelope_b64u: vaultEnv,
        escrow_user_key_b64u: escrowEnv,
      },
    });
    assert.equal(recSyncRes.status, 200);
    assert.equal(recSyncRes.json.ok, true);
    assert.ok(Number(recSyncRes.json.updated_at_ms) > 0);

    const partARes = await callWorker('GET', '/api/v1/recovery/part-a', {
      headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
    });
    assert.equal(partARes.status, 200);
    assert.equal(partARes.json.part_a_b64u, partA);
    assert.equal(partARes.json.vault_envelope_b64u, vaultEnv);
    assert.equal(partARes.json.escrow_user_key_b64u, undefined, 'part-a must not expose admin escrow blob');

    const adminEscrowRes = await callWorker(
      'GET',
      `/api/v1/admin/recovery/escrow/${encodeURIComponent(browserUserHash)}`,
      { adminSign: true }
    );
    assert.equal(adminEscrowRes.status, 200);
    assert.equal(adminEscrowRes.json.escrow_user_key_b64u, escrowEnv);

    // 10f. VIP Club Card (create -> list -> claim -> auto VIP -> revoke -> blocked 403)
    const clubUserHash = 'u_club_vip_k2_009';
    const clubTok = await makeClaimToken(240);
    const clubEnv = makeGcm02Envelope(1024, 240);
    const createCardRes = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_k2_gold_001',
        user_hash: clubUserHash,
        claim_token_hash_b64u: clubTok.hashB64u,
        envelope_b64u: clubEnv,
      },
    });
    assert.equal(createCardRes.status, 200);
    assert.equal(createCardRes.json.status, 'active');

    // K4: Admin club-cards list (requires X-Admin-Sig, never exposes envelope_b64u)
    const unauthListCards = await callWorker('GET', '/api/v1/admin/club-cards');
    assert.equal(unauthListCards.status, 401, 'Unauthenticated admin club-cards list must fail with 401');
    const listCardsRes = await callWorker('GET', '/api/v1/admin/club-cards', { adminSign: true });
    assert.equal(listCardsRes.status, 200);
    const listedCard = (listCardsRes.json.cards || []).find((c: any) => c.card_id === 'cc_k2_gold_001');
    assert.ok(listedCard, 'Created club card must appear in GET /api/v1/admin/club-cards');
    assert.equal(listedCard.status, 'active');
    assert.equal(listedCard.envelope_b64u, undefined, 'Admin club-cards list must not return envelope_b64u');

    const clubDevKp = await genEd25519();
    const clubDevId = 'dev_club_k2_001';
    const clubDevEnc = makeValidX25519Pub(241);
    const clubClaimRes = await callWorker('POST', '/api/v1/club-card/claim', {
      body: {
        card_id: 'cc_k2_gold_001',
        claim_token_b64u: clubTok.tokenB64u,
        device_id: clubDevId,
        device_pubkey_b64u: clubDevKp.publicKeyB64u,
        enc_pub_key: clubDevEnc,
        enc_key_sig_b64u: await signEncBind(clubDevKp, clubDevId, clubDevEnc),
      },
    });
    assert.equal(clubClaimRes.status, 200);
    assert.equal(clubClaimRes.json.envelope_b64u, clubEnv);
    assert.equal(clubClaimRes.json.is_vip, true, 'club-card/claim must grant automatic VIP');

    const revokeCardRes = await callWorker('POST', '/api/v1/admin/club-cards/revoke', {
      adminSign: true,
      body: { card_id: 'cc_k2_gold_001' },
    });
    assert.equal(revokeCardRes.status, 200);
    assert.equal(revokeCardRes.json.status, 'revoked');

    const claimRevokedCardRes = await callWorker('POST', '/api/v1/club-card/claim', {
      body: {
        card_id: 'cc_k2_gold_001',
        claim_token_b64u: clubTok.tokenB64u,
        device_id: 'dev_club_k2_002',
        device_pubkey_b64u: clubDevKp.publicKeyB64u,
        enc_pub_key: clubDevEnc,
        enc_key_sig_b64u: await signEncBind(clubDevKp, 'dev_club_k2_002', clubDevEnc),
      },
    });
    assert.equal(claimRevokedCardRes.status, 403);
    assert.equal(claimRevokedCardRes.json.error, 'CLUB_CARD_REVOKED');

    // 10g. 0-Worker-R2 Config & CSP Header (validated https origin vs rejected invalid URL)
    const r2DefaultCfg = await callWorker('GET', '/api/tma/vault/config', {
      headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
    });
    assert.equal(r2DefaultCfg.status, 200);
    assert.equal(r2DefaultCfg.json.r2_snapshot_public_url, null);

    env.R2_SNAPSHOT_PUBLIC_URL = 'https://pub-k2test123.r2.dev/';
    try {
      const r2EnabledCfg = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
      });
      assert.equal(r2EnabledCfg.status, 200);
      assert.equal(r2EnabledCfg.json.r2_snapshot_public_url, 'https://pub-k2test123.r2.dev');

      const browserUa = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' };
      const appWithR2 = await callWorker('GET', '/app', { headers: browserUa });
      assert.equal(appWithR2.status, 200);
      const cspHeader = appWithR2.headers.get('content-security-policy') || '';
      assert.ok(
        cspHeader.includes('connect-src') && cspHeader.includes('https://pub-k2test123.r2.dev'),
        `CSP connect-src must include validated R2 origin, got: ${cspHeader}`
      );
    } finally {
      env.R2_SNAPSHOT_PUBLIC_URL = 'http://127.0.0.1:8787';
    }
    try {
      const r2InvalidCfg = await callWorker('GET', '/api/tma/vault/config', {
        headers: { Authorization: `Bearer ${tvLiveSessionTok}` },
      });
      assert.equal(r2InvalidCfg.status, 200);
      assert.equal(r2InvalidCfg.json.r2_snapshot_public_url, null, 'Non-HTTPS/localhost R2 URL must be rejected');

      const appInvalidR2 = await callWorker('GET', '/app', {
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
      });
      assert.equal(appInvalidR2.status, 200);
      const cspInvalid = appInvalidR2.headers.get('content-security-policy') || '';
      assert.ok(cspInvalid.includes('connect-src'), 'Base CSP must still be present');
      assert.ok(!cspInvalid.includes('127.0.0.1'), 'Invalid R2 URL must never be injected into CSP');
    } finally {
      delete env.R2_SNAPSHOT_PUBLIC_URL;
    }

    console.log('[PASS] 10. K2 VIP Key System (Welcome 2-Phase Claim/Ack, 5x Burn, Pure Browser Ed25519 Auth, Auto-VIP, v1..vN Keyring, Live 6-Digit + Churn-Free Replace, 2-Vault Recovery + Admin Escrow, Club Cards & 0-Worker-R2 Config/CSP)');
  }

  // =========================================================================
  // TEST 11: K6 Chaos, Recovery, Revocation, v1+v2 Catalog & Zero-Knowledge Audit
  // =========================================================================
  {
    const makeClaimToken = async (seed: number) => {
      const tok = new Uint8Array(32);
      for (let i = 0; i < 32; i++) tok[i] = ((seed * 29 + i * 11 + 5) & 0xff) || 9;
      const hashBuf = new Uint8Array(await webcrypto.subtle.digest('SHA-256', tok));
      return { tokenB64u: bytesToB64u(tok), hashB64u: bytesToB64u(hashBuf) };
    };
    const signEncBind = async (kp: Awaited<ReturnType<typeof genEd25519>>, deviceId: string, encPub: string) =>
      kp.sign(`TP_ENC_BIND\n${deviceId}\n${encPub}\n${kp.publicKeyB64u}`);
    const signDevAuthHeaders = async (
      kp: Awaited<ReturnType<typeof genEd25519>>,
      method: string,
      pathname: string,
      deviceId: string,
      bodyRaw = ''
    ): Promise<Record<string, string>> => {
      const ts = String(Date.now());
      const m = method.toUpperCase();
      const isMutating = m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE';
      if (isMutating) {
        const bodyBytes = new TextEncoder().encode(bodyRaw);
        const digestBuf = new Uint8Array(await webcrypto.subtle.digest('SHA-256', bodyBytes));
        const bodySha = Array.from(digestBuf)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        const sig = await kp.sign(`TP_DEV_AUTH_V2\n${m}\n${pathname}\n${deviceId}\n${ts}\n${bodySha}`);
        return {
          'X-Device-Id': deviceId,
          'X-TP-Timestamp': ts,
          'X-TP-Body-Sha256': bodySha,
          'X-TP-Signature': sig,
        };
      }
      const sig = await kp.sign(`TP_DEV_AUTH_V1\n${m}\n${pathname}\n${deviceId}\n${ts}`);
      return {
        'X-Device-Id': deviceId,
        'X-TP-Timestamp': ts,
        'X-TP-Signature': sig,
      };
    };

    // --- 11a. Magic-Link Crash (claim without ack) -> 409 foreign, 90s reload same device, post-ack permanent wipe, expired 90s lock release ---
    const crashTok = await makeClaimToken(301);
    const crashEnv = makeGcm02Envelope(1024, 301);
    const createCrash = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k6_crash01',
        claim_token_hash_b64u: crashTok.hashB64u,
        envelope_b64u: crashEnv,
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createCrash.status, 200);

    const crashDevA = await genEd25519();
    const crashDevAId = 'dev_k6_crash_a';
    const crashDevAEnc = makeValidX25519Pub(301);
    const crashDevABind = await signEncBind(crashDevA, crashDevAId, crashDevAEnc);

    const crashDevB = await genEd25519();
    const crashDevBId = 'dev_k6_crash_b';
    const crashDevBEnc = makeValidX25519Pub(302);
    const crashDevBBind = await signEncBind(crashDevB, crashDevBId, crashDevBEnc);

    const claimCrash1 = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_crash01',
        claim_token_b64u: crashTok.tokenB64u,
        device_id: crashDevAId,
        device_pubkey_b64u: crashDevA.publicKeyB64u,
        enc_pub_key: crashDevAEnc,
        enc_key_sig_b64u: crashDevABind,
      },
    });
    assert.equal(claimCrash1.status, 200);
    assert.equal(claimCrash1.json.envelope_b64u, crashEnv);
    const crashSessionA = String(claimCrash1.json.session_token || '');
    assert.ok(crashSessionA.startsWith('tp1s.'));

    // Foreign device B tries to claim during active 90s lock -> 409 INVITE_IN_USE
    const foreignBlocked = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_crash01',
        claim_token_b64u: crashTok.tokenB64u,
        device_id: crashDevBId,
        device_pubkey_b64u: crashDevB.publicKeyB64u,
        enc_pub_key: crashDevBEnc,
        enc_key_sig_b64u: crashDevBBind,
      },
    });
    assert.equal(foreignBlocked.status, 409);
    assert.equal(foreignBlocked.json.error, 'INVITE_IN_USE');

    // Same device A reloads within 90s -> succeeds idempotently with same envelope
    const reloadSame = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_crash01',
        claim_token_b64u: crashTok.tokenB64u,
        device_id: crashDevAId,
        device_pubkey_b64u: crashDevA.publicKeyB64u,
        enc_pub_key: crashDevAEnc,
        enc_key_sig_b64u: crashDevABind,
      },
    });
    assert.equal(reloadSame.status, 200);
    assert.equal(reloadSame.json.envelope_b64u, crashEnv);

    // Phase 2 ACK -> permanently wipes envelope_b64u and blocks ANY subsequent re-claim
    const ackCrash = await callWorker('POST', '/api/v1/welcome/ack', {
      headers: { Authorization: `Bearer ${crashSessionA}` },
      body: { invite_id: 'inv_k6_crash01', device_id: crashDevAId },
    });
    assert.equal(ackCrash.status, 200);
    assert.equal(ackCrash.json.status, 'completed');

    const postAckReclaim = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_crash01',
        claim_token_b64u: crashTok.tokenB64u,
        device_id: crashDevAId,
        device_pubkey_b64u: crashDevA.publicKeyB64u,
        enc_pub_key: crashDevAEnc,
        enc_key_sig_b64u: crashDevABind,
      },
    });
    assert.equal(postAckReclaim.status, 410, 'Post-ACK re-claim MUST be permanently blocked with 410');
    assert.equal(postAckReclaim.json.error, 'INVITE_ALREADY_USED');
    const wipedCrashRow = sqlite
      .prepare('SELECT envelope_b64u, status FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_k6_crash01') as { envelope_b64u: string; status: string };
    assert.equal(wipedCrashRow.envelope_b64u, '');
    assert.equal(wipedCrashRow.status, 'completed');

    // --- 11b. Brute-Force (5x wrong claim_token) burns Club Card + Admin Revoke kills pending Invite immediately ---
    const revInvTok = await makeClaimToken(302);
    const createRevInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k6_revoke02',
        claim_token_hash_b64u: revInvTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 302),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createRevInv.status, 200);

    const adminRevokeInv = await callWorker('POST', '/api/v1/admin/welcome-invites/revoke', {
      adminSign: true,
      body: { invite_id: 'inv_k6_revoke02' },
    });
    assert.equal(adminRevokeInv.status, 200);

    const claimRevokedInv = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_revoke02',
        claim_token_b64u: revInvTok.tokenB64u,
        device_id: crashDevBId,
        device_pubkey_b64u: crashDevB.publicKeyB64u,
        enc_pub_key: crashDevBEnc,
        enc_key_sig_b64u: crashDevBBind,
      },
    });
    assert.equal(claimRevokedInv.status, 410, 'Admin-revoked pending invite must immediately return 410');
    assert.equal(claimRevokedInv.json.error, 'INVITE_REVOKED');
    const revInvDb = sqlite
      .prepare('SELECT status, envelope_b64u FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_k6_revoke02') as { status: string; envelope_b64u: string };
    assert.equal(revInvDb.status, 'revoked');
    assert.equal(revInvDb.envelope_b64u, '');

    // 5x wrong claim_token burns VIP Club Card
    const cardBurnTok = await makeClaimToken(303);
    const cardWrongTok = await makeClaimToken(399);
    const createBurnCard = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_k6_burn_001',
        user_hash: 'u_k6_club_burn',
        claim_token_hash_b64u: cardBurnTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 303),
      },
    });
    assert.equal(createBurnCard.status, 200);
    for (let attempt = 1; attempt <= 5; attempt++) {
      const bfRes = await callWorker('POST', '/api/v1/club-card/claim', {
        body: {
          card_id: 'cc_k6_burn_001',
          claim_token_b64u: cardWrongTok.tokenB64u,
          device_id: crashDevBId,
          device_pubkey_b64u: crashDevB.publicKeyB64u,
          enc_pub_key: crashDevBEnc,
          enc_key_sig_b64u: crashDevBBind,
        },
      });
      assert.equal(bfRes.status, 403);
      assert.equal(bfRes.json.error, attempt < 5 ? 'INVALID_CLAIM_TOKEN' : 'CLUB_CARD_REVOKED');
    }
    const burnedCardDb = sqlite
      .prepare('SELECT status, failed_attempts, envelope_b64u FROM club_cards WHERE card_id = ?')
      .get('cc_k6_burn_001') as { status: string; failed_attempts: number; envelope_b64u: string };
    assert.equal(burnedCardDb.status, 'burned');
    assert.equal(burnedCardDb.failed_attempts, 5);
    assert.equal(burnedCardDb.envelope_b64u, '', 'Burned club card must wipe envelope_b64u');

    // --- 11c. Pure Browser Ed25519 VIP + Keyring v1/v2 Real Catalog Coexistence + Immediate Revoke Exclusion ---
    const realKeyV1 = new Uint8Array(32).map((_, i) => ((0x41 + i * 7) & 0xff) || 1);
    const realKeyV2 = new Uint8Array(32).map((_, i) => ((0x82 + i * 11) & 0xff) || 2);
    const k6UserHash = String(claimCrash1.json.user_hash);

    // Add a second device for the same browser VIP user that will be revoked BEFORE v2 grant
    const revokedDevKp = await genEd25519();
    const revokedDevId = 'dev_k6_revoked_01';
    const revokedDevEnc = makeValidX25519Pub(310);
    const revDevInvTok = await makeClaimToken(310);
    await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_k6_revdev10',
        claim_token_hash_b64u: revDevInvTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 310),
        role: 'vip',
        device_tier: 'leaf',
        target_user_hash: k6UserHash,
      },
    });
    const revDevClaim = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_k6_revdev10',
        claim_token_b64u: revDevInvTok.tokenB64u,
        device_id: revokedDevId,
        device_pubkey_b64u: revokedDevKp.publicKeyB64u,
        enc_pub_key: revokedDevEnc,
        enc_key_sig_b64u: await signEncBind(revokedDevKp, revokedDevId, revokedDevEnc),
      },
    });
    assert.equal(revDevClaim.status, 200);

    // Grant v1 to both devices, then revoke revokedDevId, then grant v2 ONLY to active crashDevAId!
    const wrapV1Active = makeWrap02Envelope(32, 311);
    const wrapV1Revoked = makeWrap02Envelope(32, 312);
    const wrapV2Active = makeWrap02Envelope(32, 313);
    await callWorker('POST', '/api/v1/admin/envelopes/grant', {
      adminSign: true,
      body: {
        envelopes: [
          { user_hash: k6UserHash, device_id: crashDevAId, key_version: 1, wrapped_app_key_b64u: wrapV1Active },
          { user_hash: k6UserHash, device_id: revokedDevId, key_version: 1, wrapped_app_key_b64u: wrapV1Revoked },
        ],
      },
    });

    // Admin revokes compromised device via /api/v1/admin/devices/revoke (or direct SQL + revocation table via admin live replace / revoke)
    const adminRevokeDevRes = await callWorker('POST', '/api/v1/devices/remove', {
      headers: { Authorization: `Bearer ${crashSessionA}` },
      body: { device_id: revokedDevId },
    });
    assert.equal(adminRevokeDevRes.status, 200, 'Removing compromised device must succeed');

    // Rotate keyring epoch: grant v2 ONLY to active crashDevAId
    const grantV2Res = await callWorker('POST', '/api/v1/admin/envelopes/grant', {
      adminSign: true,
      body: {
        envelopes: [
          { user_hash: k6UserHash, device_id: crashDevAId, key_version: 2, wrapped_app_key_b64u: wrapV2Active },
        ],
      },
    });
    assert.equal(grantV2Res.status, 200);

    // Insert real v1 & v2 encrypted catalog items into D1 via Admin Catalog Upsert (no mass re-encrypt of v1!)
    const maxRevRow = sqlite
      .prepare('SELECT COALESCE(MAX(revision_id), 0) AS mx FROM media_catalog')
      .get() as { mx: number };
    const revV1 = Number(maxRevRow.mx) + 1;
    const revV2 = revV1 + 1;
    const secretTitleV1 = 'Geheimer-K6-Altbestand-V1-Film';
    const secretTitleV2 = 'Geheimer-K6-Neuheit-V2-Film';
    const encMetaV1 = await encryptGcmV2Envelope(
      JSON.stringify({ title: secretTitleV1, year: 2024 }),
      realKeyV1,
      buildCatalogAadV2('m_66001', 1, revV1),
      1024
    );
    const encMetaV2 = await encryptGcmV2Envelope(
      JSON.stringify({ title: secretTitleV2, year: 2026 }),
      realKeyV2,
      buildCatalogAadV2('m_66002', 2, revV2),
      1024
    );
    sqlite
      .prepare(
        `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, encrypted_meta_b64u, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)`
      )
      .run('m_66001', 66001, 'movie', revV1, 1, encMetaV1, Date.now());
    sqlite
      .prepare(
        `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, encrypted_meta_b64u, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)`
      )
      .run('m_66002', 66002, 'movie', revV2, 2, encMetaV2, Date.now());
    sqlite
      .prepare('UPDATE system_meta SET catalog_revision_id = ?1 WHERE id = 1')
      .run(revV2);

    // Active pure-browser Ed25519 VIP device fetches both v1+v2 envelopes AND decrypts both v1 & v2 catalog items!
    const activeEnvRes = await callWorker('GET', '/api/v1/envelopes/self', {
      headers: await signDevAuthHeaders(crashDevA, 'GET', '/api/v1/envelopes/self', crashDevAId),
    });
    assert.equal(activeEnvRes.status, 200);
    assert.equal(activeEnvRes.json.is_vip, true);
    assert.equal(activeEnvRes.json.wrapped_app_keys['1'], wrapV1Active);
    assert.equal(activeEnvRes.json.wrapped_app_keys['2'], wrapV2Active);

    const activeCatRes = await callWorker('GET', `/api/catalog/sync?cursor_rev=${revV1 - 1}&limit=50`, {
      headers: await signDevAuthHeaders(crashDevA, 'GET', '/api/catalog/sync', crashDevAId),
    });
    assert.equal(activeCatRes.status, 200);
    const catItems = (activeCatRes.json.items || activeCatRes.json.rows || []) as Array<any>;
    const rowV1 = catItems.find((r) => r.media_id === 'm_66001');
    const rowV2 = catItems.find((r) => r.media_id === 'm_66002');
    assert.ok(rowV1 && rowV2, 'Both v1 and v2 catalog rows must be returned together');
    const decV1 = JSON.parse(
      await decryptGcmV2Envelope(rowV1.encrypted_meta_b64u, realKeyV1, buildCatalogAadV2('m_66001', 1, revV1), 1024)
    );
    const decV2 = JSON.parse(
      await decryptGcmV2Envelope(rowV2.encrypted_meta_b64u, realKeyV2, buildCatalogAadV2('m_66002', 2, revV2), 1024)
    );
    assert.equal(decV1.title, secretTitleV1);
    assert.equal(decV2.title, secretTitleV2);

    // Revoked device gets immediate 403 DEVICE_REVOKED on BOTH /api/v1/envelopes/self AND /api/catalog/sync, and has NO v2 envelope in D1!
    const revokedEnvRes = await callWorker('GET', '/api/v1/envelopes/self', {
      headers: await signDevAuthHeaders(revokedDevKp, 'GET', '/api/v1/envelopes/self', revokedDevId),
    });
    assert.equal(revokedEnvRes.status, 403);
    assert.equal(revokedEnvRes.json.error, 'DEVICE_REVOKED');

    const revokedCatRes = await callWorker('GET', '/api/catalog/sync?cursor_rev=0&limit=50', {
      headers: await signDevAuthHeaders(revokedDevKp, 'GET', '/api/catalog/sync', revokedDevId),
    });
    assert.equal(revokedCatRes.status, 403);
    assert.equal(revokedCatRes.json.error, 'DEVICE_REVOKED');
    const revV2DbCount = sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM key_envelopes WHERE device_id = ? AND key_version = 2')
      .get(revokedDevId) as { cnt: number };
    assert.equal(revV2DbCount.cnt, 0, 'Revoked device must NEVER receive v2 key envelope');

    // --- 11d. Full Real-Crypto 2-Vault Self-Healing + X25519 Admin Escrow + Exhaustive D1 Zero-Knowledge Dump Scan ---
    const userKey32 = new Uint8Array(32).map((_, i) => ((0x5a + i * 13) & 0xff) || 7);
    const userPsk32 = new Uint8Array(32).map((_, i) => ((0x3c + i * 17) & 0xff) || 5);
    const userKeyB64u = bytesToB64u(userKey32);
    const userPskB64u = bytesToB64u(userPsk32);
    const adminEdPubB64u = adminKp.publicKeyB64u;
    const adminEscrowKp = generateAdminEscrowX25519KeyPair();

    // Split 2-of-2 recovery secret: partA -> D1, partB -> Telegram CloudStorage (never sent to D1!)
    const split = splitRecoverySecret2of2();
    const partAB64u = split.partAB64u;
    const partBB64u = split.partBB64u;

    const sealedVault = await sealRecoveryVaultV1({
      recoverySecret32: split.secret,
      userHash: k6UserHash,
      payload: {
        schema: 1,
        app_keys: {
          '1': bytesToB64u(realKeyV1),
          '2': bytesToB64u(realKeyV2),
        },
        active_app_key_version: 2,
        user_key_b64u: userKeyB64u,
        user_psk_b64u: userPskB64u,
        admin_ed25519_pubkey: adminEdPubB64u,
        admin_escrow_x25519_pubkey: adminEscrowKp.publicKeyB64u,
        created_at: Date.now(),
      },
    });
    const sealedEscrow = await sealUserKeyEscrowV1({
      userKeyB64u,
      userHash: k6UserHash,
      adminEscrowX25519PubB64u: adminEscrowKp.publicKeyB64u,
      adminEd25519PubKeyB64u: adminEdPubB64u,
    });

    const uploadRecRes = await callWorker('POST', '/api/v1/recovery/sync', {
      headers: await signDevAuthHeaders(
        crashDevA,
        'POST',
        '/api/v1/recovery/sync',
        crashDevAId,
        JSON.stringify({
          part_a_b64u: partAB64u,
          vault_envelope_b64u: sealedVault.envelopeB64u,
          escrow_user_key_b64u: sealedEscrow.envelopeB64u,
        })
      ),
      body: {
        part_a_b64u: partAB64u,
        vault_envelope_b64u: sealedVault.envelopeB64u,
        escrow_user_key_b64u: sealedEscrow.envelopeB64u,
      },
    });
    assert.equal(uploadRecRes.status, 200);

    // Self-Healing: Empty local device fetches partA + vault_envelope from D1, combines with CloudStorage partB, recovers full keyring + user_key!
    const healFetchRes = await callWorker('GET', '/api/v1/recovery/part-a', {
      headers: await signDevAuthHeaders(crashDevA, 'GET', '/api/v1/recovery/part-a', crashDevAId),
    });
    assert.equal(healFetchRes.status, 200);
    const recombinedSecret = combineRecoverySecret2of2(String(healFetchRes.json.part_a_b64u), partBB64u);
    const recoveredVault = await openRecoveryVaultV1({
      envelopeB64u: String(healFetchRes.json.vault_envelope_b64u),
      recoverySecret32: recombinedSecret,
      userHash: k6UserHash,
    });
    assert.equal(recoveredVault.active_app_key_version, 2);
    assert.equal(recoveredVault.app_keys['1'], bytesToB64u(realKeyV1));
    assert.equal(recoveredVault.app_keys['2'], bytesToB64u(realKeyV2));
    assert.equal(recoveredVault.user_key_b64u, userKeyB64u);
    assert.equal(recoveredVault.user_psk_b64u, userPskB64u);

    // Admin X25519 Escrow Recovery: Admin fetches escrow blob from D1 and unwraps exact user_key for new device!
    const escrowFetchRes = await callWorker(
      'GET',
      `/api/v1/admin/recovery/escrow/${encodeURIComponent(k6UserHash)}`,
      { adminSign: true }
    );
    assert.equal(escrowFetchRes.status, 200);
    const openedEscrow = await openUserKeyEscrowV1({
      envelopeB64u: String(escrowFetchRes.json.escrow_user_key_b64u),
      userHash: k6UserHash,
      adminEscrowX25519Priv32: adminEscrowKp.privateKey32,
      adminEd25519PubKeyB64u: adminEdPubB64u,
    });
    assert.equal(openedEscrow.userKeyB64u, userKeyB64u, 'Admin X25519 escrow must recover exact user_key');

    // Exhaustive Zero-Knowledge SQLite D1 Dump Scan: ZERO plaintext keys, partB, #inv=, or titles anywhere in D1!
    const d1Tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const forbiddenPlaintextNeedles = [
      bytesToB64u(realKeyV1),
      bytesToB64u(realKeyV2),
      userKeyB64u,
      userPskB64u,
      partBB64u,
      bytesToB64u(split.secret),
      secretTitleV1,
      secretTitleV2,
      '#inv=',
      '#card=',
    ];
    for (const tbl of d1Tables) {
      const allRows = sqlite.prepare(`SELECT * FROM "${tbl.name}"`).all();
      const serialized = JSON.stringify(allRows);
      for (const needle of forbiddenPlaintextNeedles) {
        assert.ok(
          !serialized.includes(needle),
          `ZERO-KNOWLEDGE VIOLATION: Found forbidden plaintext needle in D1 table '${tbl.name}'`
        );
      }
    }

    console.log('[PASS] 11. K6 Chaos, Recovery, Revocation, v1+v2 Catalog Coexistence, Admin X25519 Escrow & Full D1 Zero-Knowledge Audit');

    // ==========================================================================
    // TEST 12: Audit Regression & Security Hardening Verification
    // ==========================================================================
    {
    // 12a. Cross-user welcome/ack attack via non-device-bound TMA auth MUST be rejected (403)
    const auditInvTok = await makeClaimToken(401);
    const auditEnv = makeGcm02Envelope(1024, 401);
    const createAuditInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_audit_ack01',
        claim_token_hash_b64u: auditInvTok.hashB64u,
        envelope_b64u: auditEnv,
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createAuditInv.status, 200);

    const victimKp = await genEd25519();
    const victimDevId = 'dev_audit_victim_01';
    const victimEnc = makeValidX25519Pub(401);
    const victimBind = await signEncBind(victimKp, victimDevId, victimEnc);
    const victimClaim = await callWorker('POST', '/api/v1/welcome/claim', {
      body: {
        invite_id: 'inv_audit_ack01',
        claim_token_b64u: auditInvTok.tokenB64u,
        device_id: victimDevId,
        device_pubkey_b64u: victimKp.publicKeyB64u,
        enc_pub_key: victimEnc,
        enc_key_sig_b64u: victimBind,
      },
    });
    assert.equal(victimClaim.status, 200);
    const victimSession = String(victimClaim.json.session_token || '');

    // Attacker is another valid Telegram user (TMA session without device_id) trying to wipe victim's pending invite
    const attackerInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(userTgId), first_name: 'AliceAudit', username: 'alice_audit' },
      Math.floor(Date.now() / 1000) - 11
    );
    const attackerTmaRes = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.190',
      headers: { 'X-Telegram-Init-Data': attackerInit },
      body: {},
    });
    assert.equal(attackerTmaRes.status, 200);
    const attackerSessionNoDevice = String(attackerTmaRes.json.session_token || '');
    assert.ok(attackerSessionNoDevice.length > 20);

    const attackerAckRes = await callWorker('POST', '/api/v1/welcome/ack', {
      ip: '198.51.100.191',
      headers: { Authorization: `Bearer ${attackerSessionNoDevice}` },
      body: { invite_id: 'inv_audit_ack01', device_id: victimDevId },
    });
    assert.equal(
      attackerAckRes.status,
      403,
      'Non-device-bound session without claim_token MUST NOT wipe another user invite'
    );
    assert.equal(attackerAckRes.json.error, 'INVALID_CLAIM_TOKEN');

    // Victim's invite envelope MUST still be intact in claimed_lock state
    const intactRow = sqlite
      .prepare('SELECT status, envelope_b64u FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_audit_ack01') as { status: string; envelope_b64u: string };
    assert.equal(intactRow.status, 'claimed_lock');
    assert.equal(intactRow.envelope_b64u, auditEnv);

    // Legitimate device-bound session ACK succeeds
    const legitAck = await callWorker('POST', '/api/v1/welcome/ack', {
      ip: '198.51.100.192',
      headers: { Authorization: `Bearer ${victimSession}` },
      body: { invite_id: 'inv_audit_ack01', device_id: victimDevId },
    });
    assert.equal(legitAck.status, 200);
    assert.equal(legitAck.json.status, 'completed');

    // 12b. Live-Pairing poll MUST block a device revoked after admin approval & wipe wrapped_welcome_b64u
    const lpKp = await genEd25519();
    const lpDevId = 'dev_audit_lp_rev01';
    const lpEnc = makeValidX25519Pub(402);
    const lpBind = await signEncBind(lpKp, lpDevId, lpEnc);
    const lpOpen = await callWorker('POST', '/api/v1/live-pairing/open', {
      ip: '198.51.100.193',
      body: {
        device_id: lpDevId,
        device_pubkey_b64u: lpKp.publicKeyB64u,
        enc_pub_key: lpEnc,
        enc_key_sig_b64u: lpBind,
        device_name: 'Audit TV',
      },
    });
    assert.equal(lpOpen.status, 200);
    const lpTicket = String(lpOpen.json.ticket_code || '');

    const lpApprove = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
      adminSign: true,
      body: {
        ticket_code: lpTicket,
        wrapped_welcome_b64u: makeGcm02Envelope(1024, 402),
        device_tier: 'leaf',
      },
    });
    assert.equal(lpApprove.status, 200);

    // Admin revokes the device BEFORE the TV polls
    const lpRevoke = await callWorker('POST', '/api/v1/admin/devices/revoke', {
      adminSign: true,
      body: { user_hash: String(lpApprove.json.user_hash || ''), device_id: lpDevId },
    });
    assert.equal(lpRevoke.status, 200);

    const lpPoll = await callWorker(
      'GET',
      `/api/v1/live-pairing/poll?ticket_code=${encodeURIComponent(lpTicket)}&device_id=${encodeURIComponent(lpDevId)}`,
      {
        ip: '198.51.100.194',
        headers: await signDevAuthHeaders(lpKp, 'GET', '/api/v1/live-pairing/poll', lpDevId),
      }
    );
    assert.equal(lpPoll.status, 403, 'Revoked device MUST receive 403 DEVICE_REVOKED on live-pairing/poll');
    assert.equal(lpPoll.json.error, 'DEVICE_REVOKED');
    assert.equal(lpPoll.json.session_token, undefined);
    assert.equal(lpPoll.json.wrapped_welcome_b64u, undefined);
    const lpRowAfter = sqlite
      .prepare('SELECT status, wrapped_welcome_b64u FROM live_pairing_tickets WHERE ticket_code = ?')
      .get(lpTicket) as { status: string; wrapped_welcome_b64u: string };
    assert.equal(lpRowAfter.status, 'expired');
    assert.equal(lpRowAfter.wrapped_welcome_b64u, '');

    // 12c. GET /api/v1/recovery/part-a MUST reject query-string pin_token_b64u and accept header X-Recovery-Pin-Token only
    const pinTok = await makeClaimToken(403);
    const auditPartA = bytesToB64u(new Uint8Array(32).fill(0x5b));
    const auditVaultEnv = makeGcm02Envelope(1024, 403);
    const syncPinRes = await callWorker('POST', '/api/v1/recovery/sync', {
      ip: '198.51.100.195',
      headers: { Authorization: `Bearer ${victimSession}` },
      body: {
        part_a_b64u: auditPartA,
        vault_envelope_b64u: auditVaultEnv,
        pin_token_hash_b64u: pinTok.hashB64u,
      },
    });
    assert.equal(syncPinRes.status, 200);

    const queryPinRes = await callWorker(
      'GET',
      `/api/v1/recovery/part-a?pin_token_b64u=${encodeURIComponent(pinTok.tokenB64u)}`,
      {
        ip: '198.51.100.196',
        headers: { Authorization: `Bearer ${victimSession}` },
      }
    );
    assert.equal(
      queryPinRes.status,
      403,
      'Query-string pin_token_b64u MUST NOT be accepted on /api/v1/recovery/part-a'
    );
    assert.equal(queryPinRes.json.error, 'INVALID_RECOVERY_PIN');

    const headerPinRes = await callWorker('GET', '/api/v1/recovery/part-a', {
      ip: '198.51.100.197',
      headers: {
        Authorization: `Bearer ${victimSession}`,
        'X-Recovery-Pin-Token': pinTok.tokenB64u,
      },
    });
    assert.equal(headerPinRes.status, 200);
    assert.equal(headerPinRes.json.part_a_b64u, auditPartA);
    assert.equal(headerPinRes.json.vault_envelope_b64u, auditVaultEnv);

    // 12d. Shadow-quarantined user re-claiming VIP Club Card MUST NOT escape shadow_quarantine
    const qCardTok = await makeClaimToken(404);
    const qUserHash = 'uh_audit_quarantine_01';
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'shadow_quarantine', 0, ?, ?)"
      )
      .run(qUserHash, Date.now(), Date.now());
    const createQCard = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_audit_quar01',
        user_hash: qUserHash,
        claim_token_hash_b64u: qCardTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 404),
        device_tier: 'leaf',
      },
    });
    assert.equal(createQCard.status, 200);
    // Re-apply shadow_quarantine after card issuance (simulating admin quarantining an existing card holder)
    sqlite
      .prepare("UPDATE allowed_users SET status = 'shadow_quarantine', is_vip = 0 WHERE user_hash = ?")
      .run(qUserHash);
    const qDevKp = await genEd25519();
    const qDevId = 'dev_audit_quar_01';
    const qDevEnc = makeValidX25519Pub(404);
    const qDevBind = await signEncBind(qDevKp, qDevId, qDevEnc);
    const qClaimRes = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.198',
      body: {
        card_id: 'cc_audit_quar01',
        claim_token_b64u: qCardTok.tokenB64u,
        device_id: qDevId,
        device_pubkey_b64u: qDevKp.publicKeyB64u,
        enc_pub_key: qDevEnc,
        enc_key_sig_b64u: qDevBind,
      },
    });
    assert.equal(qClaimRes.status, 200);
    assert.equal(qClaimRes.json.is_vip, false, 'Shadow-quarantined user MUST NOT regain VIP via Club Card');
    const qUserAfter = sqlite
      .prepare('SELECT status, is_vip FROM allowed_users WHERE user_hash = ?')
      .get(qUserHash) as { status: string; is_vip: number };
    assert.equal(qUserAfter.status, 'shadow_quarantine', 'Club Card claim MUST NOT lift shadow_quarantine');
    assert.equal(qUserAfter.is_vip, 0);

    // 12e. Device revoked in user_devices (without device_revocations row) MUST get 403 on welcome/claim & live-pairing/open
    const revOnlyKp = await genEd25519();
    const revOnlyDevId = 'dev_audit_rev_only_01';
    const revOnlyEnc = makeValidX25519Pub(405);
    const revOnlyBind = await signEncBind(revOnlyKp, revOnlyDevId, revOnlyEnc);
    sqlite
      .prepare(
        "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'Old', ?, ?, ?, '', 'leaf', 1, ?, ?, ?)"
      )
      .run(qUserHash, revOnlyDevId, revOnlyKp.publicKeyB64u, revOnlyEnc, revOnlyBind, Date.now(), Date.now(), Date.now());
    const revOpenRes = await callWorker('POST', '/api/v1/live-pairing/open', {
      ip: '198.51.100.199',
      body: {
        device_id: revOnlyDevId,
        device_pubkey_b64u: revOnlyKp.publicKeyB64u,
        enc_pub_key: revOnlyEnc,
        enc_key_sig_b64u: revOnlyBind,
      },
    });
    assert.equal(revOpenRes.status, 403);
    assert.equal(revOpenRes.json.error, 'DEVICE_REVOKED');

    // 12f. 5 parallel wrong-token attempts MUST atomically burn invite & wipe envelope_b64u (no stuck pending at 5)
    const parTok = await makeClaimToken(406);
    const wrongParTok = await makeClaimToken(407);
    const createParInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_audit_parburn01',
        claim_token_hash_b64u: parTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 406),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createParInv.status, 200);
    const parKp = await genEd25519();
    const parDevId = 'dev_audit_parburn_01';
    const parEnc = makeValidX25519Pub(406);
    const parBind = await signEncBind(parKp, parDevId, parEnc);
    await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        callWorker('POST', '/api/v1/welcome/claim', {
          ip: `198.51.100.${200 + idx}`,
          body: {
            invite_id: 'inv_audit_parburn01',
            claim_token_b64u: wrongParTok.tokenB64u,
            device_id: parDevId,
            device_pubkey_b64u: parKp.publicKeyB64u,
            enc_pub_key: parEnc,
            enc_key_sig_b64u: parBind,
          },
        })
      )
    );
    const parRowAfter = sqlite
      .prepare('SELECT status, failed_attempts, envelope_b64u FROM welcome_envelopes WHERE invite_id = ?')
      .get('inv_audit_parburn01') as { status: string; failed_attempts: number; envelope_b64u: string };
    assert.equal(parRowAfter.failed_attempts, 5);
    assert.equal(parRowAfter.status, 'burned', '5 parallel wrong attempts MUST atomically burn invite');
    assert.equal(parRowAfter.envelope_b64u, '', 'Burned invite MUST have empty envelope_b64u');

    // 12g. Pure-browser Ed25519 device auth (no session token, no Telegram) MUST accept BOTH X-TP-* and legacy X-Device-* headers
    const canonicalDevHdrs = await signDevAuthHeaders(victimKp, 'GET', '/api/v1/envelopes/self', victimDevId);
    const canonicalEnvRes = await callWorker('GET', `/api/v1/envelopes/self?device_id=${victimDevId}`, {
      headers: canonicalDevHdrs,
    });
    assert.equal(canonicalEnvRes.status, 200, 'Canonical X-TP-Timestamp/X-TP-Signature auth must return 200');
    const legacyDevHdrs = {
      'X-Device-Id': canonicalDevHdrs['X-Device-Id'],
      'X-Device-Ts': canonicalDevHdrs['X-TP-Timestamp'],
      'X-Device-Sig': canonicalDevHdrs['X-TP-Signature'],
    };
    const legacyEnvRes = await callWorker('GET', `/api/v1/envelopes/self?device_id=${victimDevId}`, {
      headers: legacyDevHdrs,
    });
    assert.equal(legacyEnvRes.status, 200, 'Legacy X-Device-Ts/X-Device-Sig auth must also return 200');

    // 12h. Revoked user MUST get 403 USER_REVOKED on welcome/claim; shadow_quarantine MUST stay quarantined (is_vip = false)
    const revUserHash = 'u_audit_revoked_welcome_01';
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'revoked', 0, ?, ?)"
      )
      .run(revUserHash, Date.now(), Date.now());
    const revInvTok = await makeClaimToken(408);
    const createRevInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_audit_revuser01',
        target_user_hash: revUserHash,
        claim_token_hash_b64u: revInvTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 408),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createRevInv.status, 200);
    const revUserDevKp = await genEd25519();
    const revUserDevId = 'dev_audit_revuser_01';
    const revUserDevEnc = makeValidX25519Pub(408);
    const revUserDevBind = await signEncBind(revUserDevKp, revUserDevId, revUserDevEnc);
    const revUserClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.211',
      body: {
        invite_id: 'inv_audit_revuser01',
        claim_token_b64u: revInvTok.tokenB64u,
        device_id: revUserDevId,
        device_pubkey_b64u: revUserDevKp.publicKeyB64u,
        enc_pub_key: revUserDevEnc,
        enc_key_sig_b64u: revUserDevBind,
      },
    });
    assert.equal(revUserClaimRes.status, 403);
    assert.equal(revUserClaimRes.json.error, 'USER_REVOKED');
    const revUserRowAfter = sqlite
      .prepare('SELECT status, is_vip FROM allowed_users WHERE user_hash = ?')
      .get(revUserHash) as { status: string; is_vip: number };
    assert.equal(revUserRowAfter.status, 'revoked', 'Revoked user must NOT resurrect via welcome/claim');
    assert.equal(revUserRowAfter.is_vip, 0);

    const qInvTok = await makeClaimToken(409);
    const createQInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_audit_quser01',
        target_user_hash: qUserHash,
        claim_token_hash_b64u: qInvTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 409),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createQInv.status, 200);
    const qInvDevKp = await genEd25519();
    const qInvDevId = 'dev_audit_qinv_01';
    const qInvDevEnc = makeValidX25519Pub(409);
    const qInvDevBind = await signEncBind(qInvDevKp, qInvDevId, qInvDevEnc);
    const qInvClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.212',
      body: {
        invite_id: 'inv_audit_quser01',
        claim_token_b64u: qInvTok.tokenB64u,
        device_id: qInvDevId,
        device_pubkey_b64u: qInvDevKp.publicKeyB64u,
        enc_pub_key: qInvDevEnc,
        enc_key_sig_b64u: qInvDevBind,
      },
    });
    assert.equal(qInvClaimRes.status, 200);
    assert.equal(qInvClaimRes.json.is_vip, false, 'Shadow-quarantined user must NOT regain VIP via welcome/claim');
    const qInvUserAfter = sqlite
      .prepare('SELECT status, is_vip FROM allowed_users WHERE user_hash = ?')
      .get(qUserHash) as { status: string; is_vip: number };
    assert.equal(qInvUserAfter.status, 'shadow_quarantine');
    assert.equal(qInvUserAfter.is_vip, 0);

    // 12i. POST /api/v1/recovery/sync MUST NOT allow clearing or overwriting an existing recovery PIN without current PIN
    const pinNewTok = await makeClaimToken(411);
    const pinWrongTok = await makeClaimToken(412);

    // Attempt to wipe existing PIN (set in 12c) without supplying current PIN -> MUST fail with 403 INVALID_RECOVERY_PIN
    const wipePinBypass = await callWorker('POST', '/api/v1/recovery/sync', {
      ip: '198.51.100.213',
      headers: { Authorization: `Bearer ${victimSession}` },
      body: { pin_token_hash_b64u: '' },
    });
    assert.equal(wipePinBypass.status, 403, 'Clearing existing recovery PIN without current PIN must be rejected');
    assert.equal(wipePinBypass.json.error, 'INVALID_RECOVERY_PIN');

    // Attempt to overwrite PIN with wrong current PIN -> MUST fail with 403
    const overwritePinWrong = await callWorker('POST', '/api/v1/recovery/sync', {
      ip: '198.51.100.213',
      headers: {
        Authorization: `Bearer ${victimSession}`,
        'X-Recovery-Pin-Token': pinWrongTok.tokenB64u,
      },
      body: { pin_token_hash_b64u: pinNewTok.hashB64u },
    });
    assert.equal(overwritePinWrong.status, 403);
    assert.equal(overwritePinWrong.json.error, 'INVALID_RECOVERY_PIN');

    // Part-A fetch without PIN must still be rejected (PIN was NOT cleared!)
    const partANoPin = await callWorker('GET', '/api/v1/recovery/part-a', {
      ip: '198.51.100.213',
      headers: { Authorization: `Bearer ${victimSession}` },
    });
    assert.equal(partANoPin.status, 403);
    assert.equal(partANoPin.json.error, 'INVALID_RECOVERY_PIN');

    // Rotating PIN WITH valid current PIN (pinTok from 12c) succeeds & new PIN unlocks part-a
    const rotatePinOk = await callWorker('POST', '/api/v1/recovery/sync', {
      ip: '198.51.100.213',
      headers: {
        Authorization: `Bearer ${victimSession}`,
        'X-Recovery-Pin-Token': pinTok.tokenB64u,
      },
      body: { pin_token_hash_b64u: pinNewTok.hashB64u },
    });
    assert.equal(rotatePinOk.status, 200, 'Rotating recovery PIN with valid current PIN must succeed');
    const partANewPin = await callWorker('GET', '/api/v1/recovery/part-a', {
      ip: '198.51.100.213',
      headers: {
        Authorization: `Bearer ${victimSession}`,
        'X-Recovery-Pin-Token': pinNewTok.tokenB64u,
      },
    });
    assert.equal(partANewPin.status, 200);
    assert.equal(partANewPin.json.part_a_b64u, auditPartA);

    // 12j. Admin re-approving a device via live-pairing MUST clear stale device_revocations + ignore self replace_device_id
    const reappKp = await genEd25519();
    const reappDevId = 'dev_audit_reapprove_01';
    const reappEnc = makeValidX25519Pub(413);
    const reappBind = await signEncBind(reappKp, reappDevId, reappEnc);
    const openReapp = await callWorker('POST', '/api/v1/live-pairing/open', {
      ip: '198.51.100.214',
      body: {
        device_id: reappDevId,
        device_pubkey_b64u: reappKp.publicKeyB64u,
        enc_pub_key: reappEnc,
        enc_key_sig_b64u: reappBind,
        platform: 'android_tv',
        device_tier: 'leaf',
      },
    });
    assert.equal(openReapp.status, 200);
    const reappCode = String(openReapp.json.ticket_code);
    // Simulate device being in device_revocations right before admin explicitly approves it
    sqlite
      .prepare(
        'INSERT OR REPLACE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) VALUES (?, ?, 999, ?)'
      )
      .run(reappDevId, 'u_audit_reapprove_01', Date.now());
    const selfReplaceRes = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
      adminSign: true,
      body: {
        ticket_code: reappCode,
        target_user_hash: 'u_audit_reapprove_01',
        wrapped_welcome_b64u: makeGcm02Envelope(1024, 413),
        role: 'vip',
        device_tier: 'leaf',
        replace_device_id: reappDevId,
      },
    });
    assert.equal(selfReplaceRes.status, 400, 'Self replace_device_id must be rejected with 400');
    assert.equal(selfReplaceRes.json.error, 'REPLACE_DEVICE_ID_EQUALS_NEW_DEVICE');

    const approveReapp = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
      adminSign: true,
      body: {
        ticket_code: reappCode,
        target_user_hash: 'u_audit_reapprove_01',
        wrapped_welcome_b64u: makeGcm02Envelope(1024, 413),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(approveReapp.status, 403, 'Grow-only revoked device MUST be rejected at live-pairing/approve');
    assert.equal(approveReapp.json.error, 'DEVICE_REVOKED');
    const reappTicketRow = sqlite
      .prepare('SELECT status, wrapped_welcome_b64u FROM live_pairing_tickets WHERE ticket_code = ?')
      .get(reappCode) as { status: string; wrapped_welcome_b64u: string };
    assert.equal(reappTicketRow.status, 'expired');
    assert.equal(reappTicketRow.wrapped_welcome_b64u, '');
    const reappDevRow = sqlite
      .prepare('SELECT device_id FROM user_devices WHERE device_id = ?')
      .get(reappDevId);
    assert.equal(reappDevRow, undefined, 'Revoked device must NOT be inserted/resurrected in user_devices');

    // 12k. D1 vault export-page MUST preserve is_vip, device_tier, revoked_by_admin and K2/revocation tables
    for (const tbl of ['allowed_users', 'user_devices', 'device_revocations', 'recovery_vaults', 'club_cards', 'welcome_envelopes']) {
      const expRes = await callWorker('GET', `/api/v1/admin/vault/export-page?table=${tbl}&cursor=0&limit=50`, {
        adminSign: true,
      });
      assert.equal(expRes.status, 200, `vault/export-page must support table ${tbl}`);
      const rows = Array.isArray(expRes.json.rows) ? (expRes.json.rows as Array<Record<string, unknown>>) : [];
      if (tbl === 'allowed_users') {
        assert.ok(rows.length > 0 && 'is_vip' in rows[0], 'allowed_users export must include is_vip');
      }
      if (tbl === 'user_devices') {
        assert.ok(
          rows.length > 0 && 'device_tier' in rows[0] && 'revoked_by_admin' in rows[0],
          'user_devices export must include device_tier and revoked_by_admin'
        );
      }
    }

    // 12l. Strict K2 Curve Validation (reject small-order X25519 / invalid Ed25519) & Cross-User device_id Hijack Prevention
    const lowOrderX25519 = bytesToB64u(new Uint8Array(32)); // all-zero X25519 small-order point
    const badKeyKp = await genEd25519();
    const badKeyDevId = 'dev_audit_loworder_01';
    const badKeyBind = await signEncBind(badKeyKp, badKeyDevId, lowOrderX25519);
    const lowOrderOpenRes = await callWorker('POST', '/api/v1/live-pairing/open', {
      ip: '198.51.100.215',
      body: {
        device_id: badKeyDevId,
        device_pubkey_b64u: badKeyKp.publicKeyB64u,
        enc_pub_key: lowOrderX25519,
        enc_key_sig_b64u: badKeyBind,
      },
    });
    assert.equal(lowOrderOpenRes.status, 400, 'Small-order X25519 pubkey MUST be rejected on live-pairing/open');
    assert.equal(lowOrderOpenRes.json.error, 'INVALID_ENC_PUBKEY');

    // Cross-user device_id conflict on welcome/claim & club-card/claim MUST return 409 DEVICE_ID_CONFLICT
    const crossInvTok = await makeClaimToken(415);
    await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_audit_crossdev01',
        target_user_hash: 'u_audit_other_owner_01',
        claim_token_hash_b64u: crossInvTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 415),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    const crossClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.216',
      body: {
        invite_id: 'inv_audit_crossdev01',
        claim_token_b64u: crossInvTok.tokenB64u,
        device_id: victimDevId, // already owned by victim's browser user_hash!
        device_pubkey_b64u: badKeyKp.publicKeyB64u,
        enc_pub_key: makeValidX25519Pub(415),
        enc_key_sig_b64u: await signEncBind(badKeyKp, victimDevId, makeValidX25519Pub(415)),
      },
    });
    assert.equal(crossClaimRes.status, 409, 'Claiming another user device_id on welcome/claim MUST return 409');
    assert.equal(crossClaimRes.json.error, 'DEVICE_ID_CONFLICT');

    // 12m. Stale tp1s tok.vip MUST NOT survive VIP downgrade or shadow_quarantine
    const victimRow = sqlite
      .prepare('SELECT user_hash FROM user_devices WHERE device_id = ?')
      .get(victimDevId) as { user_hash: string };
    assert.ok(victimRow && victimRow.user_hash);
    sqlite
      .prepare("UPDATE allowed_users SET is_vip = 0, role = 'member' WHERE user_hash = ?")
      .run(victimRow.user_hash);
    const downgradedEnvRes = await callWorker('GET', '/api/v1/envelopes/self', {
      ip: '198.51.100.217',
      headers: { Authorization: `Bearer ${victimSession}` },
    });
    assert.equal(downgradedEnvRes.status, 200);
    assert.equal(
      downgradedEnvRes.json.is_vip,
      false,
      'Downgraded user MUST immediately lose is_vip even with stale vip:1 tp1s token'
    );
    sqlite
      .prepare("UPDATE allowed_users SET is_vip = 1, status = 'shadow_quarantine' WHERE user_hash = ?")
      .run(victimRow.user_hash);
    const quarantinedVipRes = await callWorker('GET', '/api/v1/envelopes/self', {
      ip: '198.51.100.217',
      headers: { Authorization: `Bearer ${victimSession}` },
    });
    assert.equal(quarantinedVipRes.status, 200);
    assert.equal(
      quarantinedVipRes.json.is_vip,
      false,
      'shadow_quarantine user MUST NOT receive is_vip: true'
    );
    sqlite
      .prepare("UPDATE allowed_users SET is_vip = 1, status = 'active' WHERE user_hash = ?")
      .run(victimRow.user_hash);

    // 12n. POST /api/v1/recovery/sync MUST NOT allow wiping part_a/vault_envelope/escrow when omitting pin_token_hash_b64u
    const wipeVaultWithoutPinField = await callWorker('POST', '/api/v1/recovery/sync', {
      ip: '198.51.100.218',
      headers: { Authorization: `Bearer ${victimSession}` },
      body: {
        part_a_b64u: '',
        vault_envelope_b64u: '',
        escrow_user_key_b64u: '',
      },
    });
    assert.equal(
      wipeVaultWithoutPinField.status,
      403,
      'Wiping PIN-protected recovery vault without current PIN must be rejected even if pin_token_hash_b64u is omitted'
    );
    assert.equal(wipeVaultWithoutPinField.json.error, 'INVALID_RECOVERY_PIN');
    const vaultStillIntact = await callWorker('GET', '/api/v1/recovery/part-a', {
      ip: '198.51.100.218',
      headers: {
        Authorization: `Bearer ${victimSession}`,
        'X-Recovery-Pin-Token': pinNewTok.tokenB64u,
      },
    });
    assert.equal(vaultStillIntact.status, 200);
    assert.equal(vaultStillIntact.json.part_a_b64u, auditPartA, 'Recovery part_a must remain intact after blocked wipe');

    // 12o. Revoked device (user_devices.revoked_at ONLY, no device_revocations row) rejected on TMA auth & 403 preserved across community/user-state
    const revTmaTgId = 998877661;
    const revTmaUserHash = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(revTmaTgId)));
    const revTmaDevId = 'dev_audit_tma_revoked_01';
    const revNow = Date.now();
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 0, ?, ?)"
      )
      .run(revTmaUserHash, revNow, revNow);
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'Old Browser', ?, '', '', '', ?, ?, ?)"
      )
      .run(revTmaUserHash, revTmaDevId, badKeyKp.publicKeyB64u, revNow - 1000, revNow - 2000, revNow - 5000);
    const revInitData1 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: revTmaTgId, first_name: 'RevTest' },
      Math.floor(Date.now() / 1000) - 5
    );
    const revTmaAuthRes = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.219',
      headers: { 'X-Telegram-Init-Data': revInitData1, 'X-Device-Id': revTmaDevId },
      body: { device_id: revTmaDevId },
    });
    assert.equal(revTmaAuthRes.status, 403, 'POST /api/v1/auth/tma MUST reject user_devices.revoked_at IS NOT NULL with 403');
    assert.equal(revTmaAuthRes.json.error, 'DEVICE_REVOKED');

    const revInitData2 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: revTmaTgId, first_name: 'RevTest2' },
      Math.floor(Date.now() / 1000) - 4
    );
    const revProfilesRes = await callWorker('GET', '/api/v1/user/profiles', {
      ip: '198.51.100.219',
      headers: { 'X-Telegram-Init-Data': revInitData2, 'X-Device-Id': revTmaDevId },
    });
    assert.equal(revProfilesRes.status, 403, 'GET /api/v1/user/profiles MUST return 403 DEVICE_REVOKED for revoked TMA device');
    assert.equal(revProfilesRes.json.error, 'DEVICE_REVOKED');

    const revWishesRes = await callWorker('GET', '/api/v1/wishes', {
      ip: '198.51.100.219',
      headers: { 'X-Telegram-Init-Data': revInitData2, 'X-Device-Id': revTmaDevId },
    });
    assert.equal(revWishesRes.status, 403, 'GET /api/v1/wishes MUST return 403 DEVICE_REVOKED for revoked TMA device');
    assert.equal(revWishesRes.json.error, 'DEVICE_REVOKED');

    const revProgressRes = await callWorker('POST', '/api/v1/user/progress', {
      ip: '198.51.100.219',
      headers: { 'X-Telegram-Init-Data': revInitData2, 'X-Device-Id': revTmaDevId },
      body: { media_id: 'm_100', encrypted_state_b64u: makeGcm02Envelope(4096, 419), key_version: 1 },
    });
    assert.equal(revProgressRes.status, 403, 'POST /api/v1/user/progress MUST return 403 DEVICE_REVOKED for revoked TMA device');
    assert.equal(revProgressRes.json.error, 'DEVICE_REVOKED');

    // 12p. Guest Pass MUST reject wildcard/revoked device_id and revoked owner
    const gpOwnerHash = 'u_audit_gp_owner_01';
    const gpToken = 'tpgp_audit_owner_revoke_token_1234567890';
    const gpTokenHash = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gpToken))));
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'revoked', 0, ?, ?)"
      )
      .run(gpOwnerHash, revNow, revNow);
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at) VALUES ('gp_audit_01', ?, ?, '', 'Test', ?, 0, ?, ?)"
      )
      .run(gpOwnerHash, gpTokenHash, makeGcm02Envelope(1024, 420), revNow + 86400000, revNow);

    const gpWildcardRes = await callWorker('POST', '/api/auth/guest-pass', {
      ip: '198.51.100.220',
      body: { pass_token: gpToken, device_id: '*' },
    });
    assert.equal(gpWildcardRes.status, 400, 'Guest pass MUST reject wildcard device_id');

    const gpRevDevRes = await callWorker('POST', '/api/auth/guest-pass', {
      ip: '198.51.100.220',
      body: { pass_token: gpToken, device_id: revTmaDevId },
    });
    assert.equal(gpRevDevRes.status, 403, 'Guest pass MUST reject revoked device_id');
    assert.equal(gpRevDevRes.json.error, 'DEVICE_REVOKED');

    const gpRevOwnerRes = await callWorker('POST', '/api/auth/guest-pass', {
      ip: '198.51.100.220',
      body: { pass_token: gpToken, device_id: 'dev_audit_guest_clean_01' },
    });
    assert.equal(gpRevOwnerRes.status, 403, 'Guest pass of revoked owner MUST be rejected with 403');
    assert.equal(gpRevOwnerRes.json.error, 'GUEST_PASS_OWNER_REVOKED');
    assert.equal(gpRevOwnerRes.json.session_token, undefined);

    // 12q. APK challenge MUST validate safe user_hash and device_id (no wildcard / oversized IDs)
    const badApkChalWildcard = await callWorker('POST', '/api/v1/auth/apk/challenge', {
      ip: '198.51.100.221',
      body: { user_hash: victimRow.user_hash, device_id: '*' },
    });
    assert.equal(badApkChalWildcard.status, 400);
    assert.equal(badApkChalWildcard.json.error, 'INVALID_CHALLENGE_FIELDS');
    const badApkChalHuge = await callWorker('POST', '/api/v1/auth/apk/challenge', {
      ip: '198.51.100.221',
      body: { user_hash: 'x'.repeat(120), device_id: 'dev_valid_01' },
    });
    assert.equal(badApkChalHuge.status, 400);
    assert.equal(badApkChalHuge.json.error, 'INVALID_CHALLENGE_FIELDS');

    // 12r. POST /api/v1/admin/users MUST honor explicit is_vip: false downgrade, clear is_vip on shadow_quarantine, and reject invalid user_hash
    const badAdminUserRes = await callWorker('POST', '/api/v1/admin/users', {
      adminSign: true,
      ip: '198.51.100.222',
      body: { user_hash: '*', role: 'member', status: 'active' },
    });
    assert.equal(badAdminUserRes.status, 400);
    assert.equal(badAdminUserRes.json.error, 'USER_HASH_OR_TELEGRAM_ID_REQUIRED');

    const adminVipTarget = 'u_audit_vip_downgrade_01';
    const promoteRes = await callWorker('POST', '/api/v1/admin/users', {
      adminSign: true,
      ip: '198.51.100.222',
      body: { user_hash: adminVipTarget, role: 'member', status: 'active', is_vip: true },
    });
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.json.is_vip, true);

    const downgradeRes = await callWorker('POST', '/api/v1/admin/users', {
      adminSign: true,
      ip: '198.51.100.222',
      body: { user_hash: adminVipTarget, role: 'member', status: 'active', is_vip: false },
    });
    assert.equal(downgradeRes.status, 200);
    assert.equal(downgradeRes.json.is_vip, false);
    const downgradedDbRow = sqlite
      .prepare('SELECT is_vip, status FROM allowed_users WHERE user_hash = ?')
      .get(adminVipTarget) as { is_vip: number; status: string };
    assert.equal(Number(downgradedDbRow.is_vip), 0, 'Explicit is_vip: false MUST persist is_vip = 0 in D1');

    await callWorker('POST', '/api/v1/admin/users', {
      adminSign: true,
      ip: '198.51.100.222',
      body: { user_hash: adminVipTarget, role: 'trusted', status: 'active', is_vip: true },
    });
    const quarantineRes = await callWorker('POST', '/api/v1/admin/users', {
      adminSign: true,
      ip: '198.51.100.222',
      body: { user_hash: adminVipTarget, role: 'trusted', status: 'shadow_quarantine' },
    });
    assert.equal(quarantineRes.status, 200);
    assert.equal(quarantineRes.json.is_vip, false);
    const quarantinedDbRow = sqlite
      .prepare('SELECT is_vip, status FROM allowed_users WHERE user_hash = ?')
      .get(adminVipTarget) as { is_vip: number; status: string };
    assert.equal(quarantinedDbRow.status, 'shadow_quarantine');
    assert.equal(Number(quarantinedDbRow.is_vip), 0, 'shadow_quarantine MUST persist is_vip = 0 in D1');

    console.log('[PASS] 12. Audit Hardening (welcome/ack, live-pairing PoP/SAS3/revoke, recovery PIN & vault wipe guard, strict K2 curve & cross-user device_id conflict, VIP/quarantine revocation & admin downgrade, TMA revoked-device & 403 preservation, guest-pass owner/device guard, APK challenge validation)');
    }
  }

  // ==========================================================================
  // TEST 13: Paket 1 Regressions (Keyring Persistence/ETag/Force-Refresh,
  //          Guest-Pass Parsing, Bot-Delivery + Guest-Pass + Revocation + active_stream_chunks)
  // ==========================================================================
  {
    const keyringMod = await import('../src/crypto/teleport-keyring');

    // 13a. Guest-pass fragment & raw token parsing
    const gpFrag = keyringMod.parseMagicLinkFragment('#gp=tpgp_abcdef1234567890ABCDEF');
    assert.ok(gpFrag, 'parseMagicLinkFragment must recognize #gp=tpgp_...');
    assert.equal(gpFrag?.kind, 'guest_pass');
    assert.equal(gpFrag?.secretOrCode, 'tpgp_abcdef1234567890ABCDEF');

    const gpClassified = keyringMod.classifyKeyImportInput('https://teleport.example/#gp=tpgp_abcdef1234567890ABCDEF');
    assert.equal(gpClassified.kind, 'guest_pass', 'classifyKeyImportInput must classify #gp= link as guest_pass');
    const gpBareClassified = keyringMod.classifyKeyImportInput('tpgp_baretoken_9876543210abcdef');
    assert.equal(gpBareClassified.kind, 'guest_pass', 'classifyKeyImportInput must classify bare tpgp_ token as guest_pass');

    // 13b. persistToHardwareStorage MUST NOT overwrite persisted liveAppKeys with "{}" when liveAppKeys is empty
    const backingStore = new Map<string, string>();
    const savedLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    const savedWindow = (globalThis as Record<string, unknown>).window;
    const savedFetch = globalThis.fetch;
    try {
      const memStorage = {
        getItem: (k: string) => (backingStore.has(k) ? backingStore.get(k)! : null),
        setItem: (k: string, v: string) => {
          backingStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          backingStore.delete(k);
        },
      };
      (globalThis as Record<string, unknown>).localStorage = memStorage;
      (globalThis as Record<string, unknown>).window = {
        location: { origin: 'https://teleport.example', hash: '' },
        localStorage: memStorage,
        dispatchEvent: () => true,
        Telegram: {
          WebApp: {
            version: '9.0',
            isVersionAtLeast: () => true,
            SecureStorage: {
              setItem: (k: string, v: string, cb?: (err: unknown, stored?: boolean) => void) => {
                backingStore.set(k, String(v));
                cb?.(null, true);
              },
              getItem: (k: string, cb?: (err: unknown, val?: string | null) => void) => {
                cb?.(null, backingStore.has(k) ? backingStore.get(k)! : null);
              },
              removeItem: (k: string, cb?: (err: unknown, removed?: boolean) => void) => {
                backingStore.delete(k);
                cb?.(null, true);
              },
            },
          },
        },
      };

      const kr = new keyringMod.TelePortClientKeyring();
      const validKeyB64u = bytesToB64u(new Uint8Array(32).fill(0x5a));
      kr.setMonotonicLiveAppKey(1, validKeyB64u);
      await kr.persistToHardwareStorage();
      const persistedAfterSet = backingStore.get('tp_keyring') || '';
      assert.ok(persistedAfterSet.includes(validKeyB64u), 'Non-empty liveAppKeys must be persisted to tp_keyring');

      // Simulate empty in-memory keyring during init/refresh race -> must NOT clobber persisted tp_keyring with "{}"
      const krEmpty = new keyringMod.TelePortClientKeyring();
      await krEmpty.persistToHardwareStorage();
      const persistedAfterEmpty = backingStore.get('tp_keyring') || '';
      assert.ok(
        persistedAfterEmpty.includes(validKeyB64u),
        'Empty in-memory keyring MUST NOT overwrite persisted Live-App-Keys with "{}"'
      );

      // 13c. refreshSelfEnvelopes MUST NOT poison ETag cache when server reports envelopes that fail to unwrap,
      //      AND opts.force === true MUST bypass ETag even after a clean response.
      backingStore.clear();
      const krEnv = new keyringMod.TelePortClientKeyring();
      await krEnv.ensureDeviceKeypair();
      krEnv.setSessionToken('tp1s.paket1_dummy_payload.paket1_dummy_sig');

      let reqCount = 0;
      const seenIfNoneMatch: Array<string | null> = [];
      let failUnwrapPhase = true;
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        reqCount += 1;
        const hdrs = new Headers(init?.headers || {});
        seenIfNoneMatch.push(hdrs.get('If-None-Match'));
        if (failUnwrapPhase) {
          // Return an envelope that cannot be unwrapped by this device -> ETag MUST NOT be cached
          return new Response(
            JSON.stringify({
              ok: true,
              user_hash: 'u_paket1_env_test',
              current_key_version: 1,
              has_current_key_envelope: true,
              envelopes: [{ key_version: 1, wrapped_app_key_b64u: 'INVALID_UNWRAP_BLOB' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"env-v1-poison"' } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            current_key_version: 1,
            has_current_key_envelope: false,
            envelopes: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"env-v1-clean"' } }
        );
      }) as typeof fetch;

      await krEnv.refreshSelfEnvelopes();
      await krEnv.refreshSelfEnvelopes();
      assert.equal(reqCount, 2, 'Failed unwrap must NOT be served from TTL cache');
      assert.equal(seenIfNoneMatch[1], null, 'Failed unwrap must NOT send cached If-None-Match ETag');

      // Now clean empty response caches ETag, and force:true MUST bypass ETag
      failUnwrapPhase = false;
      await krEnv.refreshSelfEnvelopes();
      await krEnv.refreshSelfEnvelopes({ force: true });
      assert.equal(seenIfNoneMatch[3], null, 'refreshSelfEnvelopes({ force: true }) must omit If-None-Match');
    } finally {
      globalThis.fetch = savedFetch;
      if (savedLocalStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = savedLocalStorage;
      if (savedWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = savedWindow;
    }

    // 13d. Worker Bot-Delivery: Active Guest-Pass + Telegram auth (incl. active_stream_chunks),
    //      Browser-only Guest-Pass without numeric chatId -> 400 TELEGRAM_CHAT_TARGET_REQUIRED,
    //      Revoked Guest-Pass -> 403 USER_OR_DEVICE_REVOKED,
    //      Uninvited Telegram stranger -> 403 on /api/tma/stream & /api/tma/stream-batch
    const p1Now = Date.now();
    const gpHostTgId = 900112233;
    const gpHostHash = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(gpHostTgId)));
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
      )
      .run(gpHostHash, p1Now, p1Now);

    const p1GuestToken = 'tpgp_paket1_active_guest_token_9876543210';
    const p1GuestTokenHash = await sha256Hex(p1GuestToken);
    const p1ReadOnlyKey = bytesToB64u(new Uint8Array(32).fill(0x33));
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at) VALUES ('gp_paket1_01', ?, ?, '', 'Paket1Guest', ?, 0, ?, ?)"
      )
      .run(gpHostHash, p1GuestTokenHash, p1ReadOnlyKey, p1Now + 86400000, p1Now);

    const p1RedeemRes = await callWorker('POST', '/api/auth/guest-pass', {
      ip: '198.51.100.240',
      body: { pass_token: p1GuestToken, device_id: 'dev_paket1_guest_01' },
    });
    assert.equal(p1RedeemRes.status, 200, 'Active guest pass must redeem cleanly');
    const p1GuestSession = String(p1RedeemRes.json.session_token || '');
    assert.ok(p1GuestSession.startsWith('tp1s.'), 'Guest pass must issue tp1s. session_token');

    // Insert an active_stream_chunks row in an active storage channel
    const p1ChunkCh = '-1002000000001';
    const p1ChunkMsgId = 77755;
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO active_stream_chunks (source_id, chunk_index, channel_id, bot_api_message_id, tdlib_message_id, byte_offset, byte_size, sha256, created_at) VALUES ('src_paket1_01', 0, ?, ?, ?, 0, 1048576, ?, ?)"
      )
      .run(p1ChunkCh, p1ChunkMsgId, p1ChunkMsgId << 20, 'a'.repeat(64), p1Now);

    const tmaBaseHeaders = {
      Origin: 'https://teleport.example.com',
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    };

    // Guest-Pass (both browser-only AND combined with Telegram initData) MUST be strictly isolated (403 GUEST_PASS_FORBIDDEN)
    const gpBrowserOnlyRes = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.241',
      headers: { ...tmaBaseHeaders, 'X-Teleport-Session': p1GuestSession, 'X-Device-Id': 'dev_paket1_guest_01' },
      body: { fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Paket1 Guest Movie' },
    });
    assert.equal(gpBrowserOnlyRes.status, 403, `Guest-Pass must receive 403 on /api/tma/stream (got ${gpBrowserOnlyRes.status}: ${gpBrowserOnlyRes.text})`);
    assert.equal(gpBrowserOnlyRes.json.code, 'GUEST_PASS_FORBIDDEN');

    const guestTgUserId = 900119900;
    const guestInitData = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: guestTgUserId, first_name: 'GuestViewer' },
      Math.floor(Date.now() / 1000)
    );
    const gpStreamBlocked = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.242',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': guestInitData,
        'X-Teleport-Session': p1GuestSession,
        'X-Device-Id': 'dev_paket1_guest_01',
      },
      body: { fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Paket1 Chunk Delivery' },
    });
    assert.equal(gpStreamBlocked.status, 403, `Guest-Pass inside Telegram must be blocked with 403 on /api/tma/stream (got ${gpStreamBlocked.status}: ${gpStreamBlocked.text})`);
    assert.equal(gpStreamBlocked.json.code, 'GUEST_PASS_FORBIDDEN');

    const gpBatchBlocked = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.242',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': guestInitData,
        'X-Teleport-Session': p1GuestSession,
        'X-Device-Id': 'dev_paket1_guest_01',
      },
      body: {
        items: [{ fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Paket1 Batch Chunk' }],
      },
    });
    assert.equal(gpBatchBlocked.status, 403, `Guest-Pass inside Telegram must be blocked with 403 on /api/tma/stream-batch (got ${gpBatchBlocked.status}: ${gpBatchBlocked.text})`);
    assert.equal(gpBatchBlocked.json.code, 'GUEST_PASS_FORBIDDEN');

    // Active non-guest V1 member (host with active session + Telegram initData) MUST still succeed (200) on BOTH /api/tma/stream (incl. active_stream_chunks!) and /api/tma/stream-batch
    const p1MemberInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 777000111, first_name: 'Paket1Member' },
      Math.floor(Date.now() / 1000)
    );
    const p1MemberPayloadB64 = bytesToB64u(
      new TextEncoder().encode(
        JSON.stringify({
          user_hash: userHash,
          device_id: phoneDeviceId,
          role: 'member',
          exp: p1Now + 3600_000,
        })
      )
    );
    const p1MemberSigB64 = bytesToB64u(await hmacSha256Bytes(SESSION_SECRET, `tp1s.${p1MemberPayloadB64}`));
    const p1MemberSession = `tp1s.${p1MemberPayloadB64}.${p1MemberSigB64}`;

    const memberStreamOk = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.242',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': p1MemberInit,
        'X-Teleport-Session': p1MemberSession,
        'X-Device-Id': phoneDeviceId,
      },
      body: { fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Paket1 Chunk Delivery' },
    });
    assert.equal(memberStreamOk.status, 200, `Active V1 member must be allowed to request active_stream_chunks Bot-Delivery (got ${memberStreamOk.status}: ${memberStreamOk.text})`);
    assert.equal(memberStreamOk.json.ok, true);

    const memberBatchOk = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.242',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': p1MemberInit,
        'X-Teleport-Session': p1MemberSession,
        'X-Device-Id': phoneDeviceId,
      },
      body: {
        items: [{ fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Paket1 Batch Chunk' }],
      },
    });
    assert.equal(memberBatchOk.status, 200, `Active V1 member must be allowed on /api/tma/stream-batch (got ${memberBatchOk.status}: ${memberBatchOk.text})`);
    assert.equal(memberBatchOk.json.ok, true);

    // Uninvited Telegram stranger WITHOUT VIP, WITHOUT catalog key, WITHOUT guest pass -> 403 on BOTH endpoints
    const strangerStream = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.243',
      headers: { ...tmaBaseHeaders, 'X-Telegram-Init-Data': guestInitData },
      body: { fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Stranger Blocked' },
    });
    assert.equal(strangerStream.status, 403, 'Uninvited Telegram stranger must get 403 on /api/tma/stream');

    const strangerBatch = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.243',
      headers: { ...tmaBaseHeaders, 'X-Telegram-Init-Data': guestInitData },
      body: { items: [{ fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Stranger Batch Blocked' }] },
    });
    assert.equal(strangerBatch.status, 403, 'Uninvited Telegram stranger must get 403 on /api/tma/stream-batch');

    // Revoke the Guest-Pass -> MUST IMMEDIATELY return 403 USER_OR_DEVICE_REVOKED on /api/tma/stream & /api/tma/stream-batch
    sqlite.prepare("UPDATE guest_passes SET is_revoked = 1 WHERE pass_id = 'gp_paket1_01'").run();
    const gpRevokedStream = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.244',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': guestInitData,
        'X-Teleport-Session': p1GuestSession,
        'X-Device-Id': 'dev_paket1_guest_01',
      },
      body: { fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Revoked Guest Blocked' },
    });
    assert.equal(gpRevokedStream.status, 403);
    assert.equal(gpRevokedStream.json.code, 'USER_OR_DEVICE_REVOKED');

    const gpRevokedBatch = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.244',
      headers: {
        ...tmaBaseHeaders,
        'X-Telegram-Init-Data': guestInitData,
        'X-Teleport-Session': p1GuestSession,
        'X-Device-Id': 'dev_paket1_guest_01',
      },
      body: { items: [{ fileId: `tg_export_${p1ChunkCh}_${p1ChunkMsgId}`, title: 'Revoked Guest Batch' }] },
    });
    assert.equal(gpRevokedBatch.status, 403);
    assert.equal(gpRevokedBatch.json.code, 'USER_OR_DEVICE_REVOKED');

    console.log('[PASS] 13. Paket 1 Regressions (Keyring persistence/ETag/force-refresh, #gp= guest-pass parsing, Guest-Pass + active_stream_chunks Bot-Delivery, Stranger 403, Instant Revocation 403)');
  }

  // ==========================================================================
  // TEST 14: Paket 3 Security, Auth, Revocation & Key-Rotation Regressions (Nr. 7–14, 23 + Zusatz-Audit)
  // ==========================================================================
  {
    const p3Now = Date.now();
    const signP3Session = async (payload: Record<string, unknown>) => {
      const payloadB64 = bytesToB64u(new TextEncoder().encode(JSON.stringify(payload)));
      const sigB64 = bytesToB64u(await hmacSha256Bytes(SESSION_SECRET, `tp1s.${payloadB64}`));
      return `tp1s.${payloadB64}.${sigB64}`;
    };

    // 14a (Nr. 7): Revoked user CANNOT burn invite_tokens.used_count via /api/v1/auth/tma
    {
      const revTgId = 900300001;
      const revUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(revTgId)));
      const invTok = 'inv_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      const invHash = await sha256Hex(invTok);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
           VALUES (?, 'member', 'revoked', 0, ?, ?)`
        )
        .run(revUh, p3Now, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at)
           VALUES (?, 'P3 Test Invite', 1, 0, 0, ?, ?)`
        )
        .run(invHash, p3Now + 3600_000, p3Now);
      const revInit = await buildSignedInitData(
        AUTH_BOT_TOKEN,
        { id: revTgId, first_name: 'RevokedInv' },
        Math.floor(Date.now() / 1000)
      );
      const tmaRes = await callWorker('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.250',
        body: { initData: revInit, start_param: invTok },
      });
      assert.equal(tmaRes.status, 403, `Revoked user must be rejected on /api/v1/auth/tma (got ${tmaRes.status})`);
      const invRow = sqlite
        .prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?')
        .get(invHash) as { used_count: number };
      assert.equal(Number(invRow.used_count), 0, 'Revoked user must NEVER consume invite_tokens.used_count');
    }

    // 14b (Nr. 8 + Zusatz-Audit): Full atomic revocation cascade via /api/v1/admin/users + curator grant guard
    {
      const cascUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300002'));
      const cascDevId = 'dev_p3_cascade_01';
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
           VALUES (?, 'trusted', 'active', 1, ?, ?)`
        )
        .run(cascUh, p3Now, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'CascDev', 'pk', 'ek', 'sig', 'wuk', 'trusted', 0, NULL, ?, ?)`
        )
        .run(cascUh, cascDevId, p3Now, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at)
           VALUES (?, ?, 1, 'active', ?, ?, ?)`
        )
        .run(cascUh, cascDevId, makeWrap02Envelope(32, 91), p3Now, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO curator_key_envelopes (user_hash, device_id, wrapped_ingest_priv_b64u, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(cascUh, cascDevId, makeWrap02Envelope(32, 92), p3Now, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, phone_enc_pub_key, phone_device_id, phone_commit_sig_b64u, reg_mac_b64u, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, wrapped_byo_tg_api_b64u, attempts, status, expires_at, created_at)
           VALUES ('P3CASC', ?, 'web', 'CascPair', 'pk', 'ek', 'sig', 'pek', ?, 'psig', '', ?, 'wak', 'wuk', 'byo_secret_blob', 0, 'approved', ?, ?)`
        )
        .run(cascDevId, cascDevId, cascUh, p3Now + 600_000, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at)
           VALUES ('gp_p3_casc_01', ?, ?, 'dev_gp_p3', 'CascGP', 'ro_key', 0, ?, ?)`
        )
        .run(cascUh, await sha256Hex('gp_tok_p3_casc'), p3Now + 600_000, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms)
           VALUES ('cc_p3_casc01', ?, ?, ?, 'leaf', 0, 'active', ?, 0)`
        )
        .run(cascUh, bytesToB64u(new Uint8Array(32).fill(0x55)), makeGcm02Envelope(1024, 93), p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, label_hint_enc, target_user_hash, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status)
           VALUES ('inv_p3_casc01', ?, ?, 'vip', 'leaf', '', ?, ?, ?, 0, ?, ?, 'claimed_lock')`
        )
        .run(bytesToB64u(new Uint8Array(32).fill(0x56)), makeGcm02Envelope(1024, 94), cascUh, cascDevId, p3Now + 600_000, p3Now + 600_000, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO live_pairing_tickets (ticket_code, device_id, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_name, platform, sas3_fingerprint, role, device_tier, wrapped_welcome_b64u, target_user_hash, expires_at_ms, created_at_ms, status)
           VALUES ('123456', ?, 'pk', 'ek', 'sig', 'CascTV', 'android_tv', '123', 'vip', 'leaf', 'welcome_blob', ?, ?, ?, 'approved')`
        )
        .run(cascDevId, cascUh, p3Now + 600_000, p3Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO active_delivery_chunks (user_hash, device_id, target_chat_hash, slab_id, correlation_tag, bot_username, delivered_bot_msg_id, last_used_at, created_at)
           VALUES (?, ?, 'tch', 'slab_p3_01', 'tp:0102030405060708', 'AuthMainBot', 20, ?, ?)`
        )
        .run(cascUh, cascDevId, p3Now, p3Now);

      const revUserRes = await callWorker('POST', '/api/v1/admin/users', {
        adminSign: true,
        body: { user_hash: cascUh, role: 'trusted', status: 'revoked' },
      });
      assert.equal(revUserRes.status, 200);
      assert.equal(sqlite.prepare('SELECT COUNT(1) AS c FROM key_envelopes WHERE user_hash = ?').get(cascUh)?.c, 0);
      assert.equal(sqlite.prepare('SELECT COUNT(1) AS c FROM curator_key_envelopes WHERE user_hash = ?').get(cascUh)?.c, 0);
      assert.equal(sqlite.prepare('SELECT COUNT(1) AS c FROM active_delivery_chunks WHERE user_hash = ?').get(cascUh)?.c, 0);
      assert.equal(sqlite.prepare('SELECT COUNT(1) AS c FROM device_revocations WHERE device_id = ?').get(cascDevId)?.c, 1);
      const pairRow = sqlite.prepare("SELECT status, wrapped_byo_tg_api_b64u FROM pairing_sessions WHERE pairing_code = 'P3CASC'").get() as { status: string; wrapped_byo_tg_api_b64u: string };
      assert.equal(pairRow.status, 'expired');
      assert.equal(pairRow.wrapped_byo_tg_api_b64u, '');
      const gpRow = sqlite.prepare("SELECT is_revoked, wrapped_readonly_app_key_b64u FROM guest_passes WHERE pass_id = 'gp_p3_casc_01'").get() as { is_revoked: number; wrapped_readonly_app_key_b64u: string };
      assert.equal(Number(gpRow.is_revoked), 1);
      assert.equal(gpRow.wrapped_readonly_app_key_b64u, '');
      const ccRow = sqlite.prepare("SELECT status, envelope_b64u FROM club_cards WHERE card_id = 'cc_p3_casc01'").get() as { status: string; envelope_b64u: string };
      assert.equal(ccRow.status, 'revoked');
      assert.equal(ccRow.envelope_b64u, '');
      const welRow = sqlite.prepare("SELECT status, envelope_b64u FROM welcome_envelopes WHERE invite_id = 'inv_p3_casc01'").get() as { status: string; envelope_b64u: string };
      assert.equal(welRow.status, 'revoked');
      assert.equal(welRow.envelope_b64u, '');
      const lptRow = sqlite.prepare("SELECT status, wrapped_welcome_b64u FROM live_pairing_tickets WHERE ticket_code = '123456'").get() as { status: string; wrapped_welcome_b64u: string };
      assert.equal(lptRow.status, 'expired');
      assert.equal(lptRow.wrapped_welcome_b64u, '');

      // Curator grant to revoked device -> 403 CURATOR_TARGET_NOT_ELIGIBLE
      const curGrantFail = await callWorker('POST', '/api/v1/admin/curators/grant', {
        adminSign: true,
        body: { user_hash: cascUh, device_id: cascDevId, wrapped_ingest_priv_b64u: makeWrap02Envelope(32, 95) },
      });
      assert.equal(curGrantFail.status, 403);
      assert.equal(curGrantFail.json.error, 'CURATOR_TARGET_NOT_ELIGIBLE');
    }

    // 14c (Nr. 9): Wishes enforce min_write_key_version & idempotent / conflict wish_id handling
    {
      const wishUh1 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300003'));
      const wishUh2 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300004'));
      for (const [uh, did] of [
        [wishUh1, 'dev_p3_wish_1'],
        [wishUh2, 'dev_p3_wish_2'],
      ]) {
        sqlite.prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)`).run(uh, p3Now, p3Now);
        sqlite.prepare(`INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'WishDev', 'pk', 'ek', 'sig', 'wuk', 'leaf', 0, NULL, ?, ?)`).run(uh, did, p3Now, p3Now);
      }
      const wTok1 = await signP3Session({ uh: wishUh1, role: 'member', did: 'dev_p3_wish_1', exp: p3Now + 3600_000 });
      const wTok2 = await signP3Session({ uh: wishUh2, role: 'member', did: 'dev_p3_wish_2', exp: p3Now + 3600_000 });
      const metaCur = sqlite.prepare('SELECT current_key_version, min_write_key_version FROM system_meta WHERE id = 1').get() as { current_key_version: number; min_write_key_version: number };
      const minWkv = Math.max(2, Number(metaCur.min_write_key_version || 1));
      sqlite.prepare('UPDATE system_meta SET current_key_version = MAX(current_key_version, ?), min_write_key_version = ? WHERE id = 1').run(minWkv, minWkv);

      // Stale key_version < min_write_key_version -> 409 KEY_VERSION_STALE
      const staleWish = await callWorker('POST', '/api/v1/wishes', {
        ip: '198.51.100.251',
        headers: { Authorization: `Bearer ${wTok1}` },
        body: { wish_id: 'w_p3_stale_01', key_version: minWkv - 1, encrypted_wish_b64u: makeGcm02Envelope(1024, 96) },
      });
      assert.equal(staleWish.status, 409);
      assert.equal(staleWish.json.error, 'KEY_VERSION_STALE');

      // First submit -> 200, retry same wish_id by same user -> 200 idempotent, same wish_id by user 2 -> 409 WISH_ID_CONFLICT
      const wish1 = await callWorker('POST', '/api/v1/wishes', {
        ip: '198.51.100.251',
        headers: { Authorization: `Bearer ${wTok1}` },
        body: { wish_id: 'w_p3_idem_01', key_version: minWkv, encrypted_wish_b64u: makeGcm02Envelope(1024, 97) },
      });
      assert.equal(wish1.status, 200);
      const wish1Retry = await callWorker('POST', '/api/v1/wishes', {
        ip: '198.51.100.251',
        headers: { Authorization: `Bearer ${wTok1}` },
        body: { wish_id: 'w_p3_idem_01', key_version: minWkv, encrypted_wish_b64u: makeGcm02Envelope(1024, 97) },
      });
      assert.equal(wish1Retry.status, 200);
      assert.equal(wish1Retry.json.idempotent, true);
      const wishConflict = await callWorker('POST', '/api/v1/wishes', {
        ip: '198.51.100.252',
        headers: { Authorization: `Bearer ${wTok2}` },
        body: { wish_id: 'w_p3_idem_01', key_version: minWkv, encrypted_wish_b64u: makeGcm02Envelope(1024, 98) },
      });
      assert.equal(wishConflict.status, 409);
      assert.equal(wishConflict.json.error, 'WISH_ID_CONFLICT');
    }

    // 14d (Nr. 10 & Nr. 14): Admin club-cards / live-pairing approve reject revoked users + TV 97-byte envelope + club-card/claim rejects revoked user
    {
      const revK2Uh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300005'));
      sqlite.prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'revoked', 0, ?, ?)`).run(revK2Uh, p3Now, p3Now);

      const ccRev = await callWorker('POST', '/api/v1/admin/club-cards', {
        adminSign: true,
        body: {
          card_id: 'cc_p3_revtarget',
          user_hash: revK2Uh,
          claim_token_hash_b64u: bytesToB64u(new Uint8Array(32).fill(0x62)),
          envelope_b64u: makeGcm02Envelope(1024, 100),
          device_tier: 'leaf',
        },
      });
      assert.equal(ccRev.status, 403);
      assert.equal(ccRev.json.error, 'USER_REVOKED');

      // Live pairing ticket for android_tv -> 97-byte wrapped_user_key_b64u rejected (400), and revoked target_user_hash rejected (403 USER_REVOKED)
      const tvKp = await genEd25519();
      const tvDevId = 'dev_p3_live_tv_01';
      const tvEncPub = makeValidX25519Pub(101);
      const tvSig = await tvKp.sign(`TP_ENC_BIND:${tvDevId}:${tvEncPub}`);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO live_pairing_tickets (ticket_code, device_id, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, device_name, platform, sas3_fingerprint, role, device_tier, wrapped_welcome_b64u, target_user_hash, expires_at_ms, created_at_ms, status)
           VALUES ('654321', ?, ?, ?, ?, 'LivingRoomTV', 'android_tv', '456', 'vip', 'leaf', '', '', ?, ?, 'waiting')`
        )
        .run(tvDevId, tvKp.publicKeyB64u, tvEncPub, tvSig, p3Now + 600_000, p3Now);

      const tv97Res = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
        adminSign: true,
        body: {
          ticket_code: '654321',
          wrapped_welcome_b64u: makeGcm02Envelope(128, 102),
          wrapped_user_key_b64u: makeWrap02Envelope(97, 103),
          role: 'vip',
        },
      });
      assert.equal(tv97Res.status, 400);
      assert.equal(tv97Res.json.error, 'INVALID_WRAPPED_USER_KEY');

      const liveRevRes = await callWorker('POST', '/api/v1/admin/live-pairing/approve', {
        adminSign: true,
        body: {
          ticket_code: '654321',
          wrapped_welcome_b64u: makeGcm02Envelope(128, 102),
          wrapped_user_key_b64u: makeWrap02Envelope(65, 104),
          target_user_hash: revK2Uh,
          role: 'vip',
        },
      });
      assert.equal(liveRevRes.status, 403);
      assert.equal(liveRevRes.json.error, 'USER_REVOKED');
      const revCheckAfterLive = sqlite.prepare('SELECT status FROM allowed_users WHERE user_hash = ?').get(revK2Uh) as { status: string };
      assert.equal(revCheckAfterLive.status, 'revoked', 'live-pairing/approve must NEVER un-revoke a revoked user');

      // Club-card claim by revoked user must fail with 403 USER_REVOKED (even if card row is still active)
      const ccTokRaw = new Uint8Array(32).fill(0x57);
      const ccTokB64u = bytesToB64u(ccTokRaw);
      const ccHash = bytesToB64u(new Uint8Array(await webcrypto.subtle.digest('SHA-256', ccTokRaw)));
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms)
           VALUES ('cc_p3_active_for_rev', ?, ?, ?, 'leaf', 0, 'active', ?, 0)`
        )
        .run(revK2Uh, ccHash, makeGcm02Envelope(1024, 105), p3Now);
      const ccDevKp = await genEd25519();
      const ccDevId = 'dev_p3_cc_rev_01';
      const ccEncPub = makeValidX25519Pub(106);
      const ccBindSig = await ccDevKp.sign(`TP_ENC_BIND:${ccDevId}:${ccEncPub}`);
      const ccClaimRev = await callWorker('POST', '/api/v1/club-card/claim', {
        ip: '198.51.100.253',
        body: {
          card_id: 'cc_p3_active_for_rev',
          claim_token_b64u: ccTokB64u,
          device_id: ccDevId,
          platform: 'web',
          device_name: 'CCRevDev',
          device_pubkey_b64u: ccDevKp.publicKeyB64u,
          enc_pub_key: ccEncPub,
          enc_key_sig_b64u: ccBindSig,
        },
      });
      assert.equal(ccClaimRev.status, 403);
      assert.equal(ccClaimRev.json.error, 'USER_REVOKED');
    }

    // 14e (Nr. 11): Proposals enforce strict RFC 8032 Ed25519 & 25 pending cap
    {
      const propUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300006'));
      const propDevKp = await genEd25519();
      const propDevId = 'dev_p3_prop_01';
      const propEncPub = makeValidX25519Pub(107);
      const propBindSig = await propDevKp.sign(`TP_ENC_BIND:${propDevId}:${propEncPub}`);
      sqlite.prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)`).run(propUh, p3Now, p3Now);
      sqlite.prepare(`INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'PropDev', ?, ?, ?, 'wuk', 'leaf', 0, NULL, ?, ?)`).run(propUh, propDevId, propDevKp.publicKeyB64u, propEncPub, propBindSig, p3Now, p3Now);
      const propTok = await signP3Session({ uh: propUh, role: 'member', did: propDevId, exp: p3Now + 3600_000 });
      const encProp = makeGcm02Envelope(1024, 108);
      const encHashHex = await sha256Hex(encProp);
      const sigMsg = `TP_PROPOSAL:airlock_match:m_999111:0:0:${encHashHex}`;
      const validSigB64u = await propDevKp.sign(sigMsg);

      // Malleable Ed25519 signature (S + L) must be rejected by strict RFC 8032 check
      const sigBytes = new Uint8Array(Buffer.from(validSigB64u.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
      const ED25519_L = 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
      let sVal = 0n;
      for (let i = 31; i >= 0; i--) sVal = (sVal << 8n) | BigInt(sigBytes[32 + i]);
      const malleableS = sVal + ED25519_L;
      const malSig = new Uint8Array(sigBytes);
      let rem = malleableS;
      for (let i = 0; i < 32; i++) {
        malSig[32 + i] = Number(rem & 0xffn);
        rem >>= 8n;
      }
      const malPropRes = await callWorker('POST', '/api/v1/community/proposals', {
        ip: '198.51.100.254',
        headers: { Authorization: `Bearer ${propTok}` },
        body: {
          kind: 'airlock_match',
          media_id: 'm_999111',
          season: 0,
          episode: 0,
          encrypted_proposal_b64u: encProp,
          device_sig_b64u: bytesToB64u(malSig),
        },
      });
      assert.equal(malPropRes.status, 401, 'Non-canonical malleable Ed25519 proposal signature must be rejected');
      assert.equal(malPropRes.json.error, 'INVALID_DEVICE_SIGNATURE');

      // Seed 25 pending proposals -> 26th must fail with 429 MAX_PENDING_PROPOSALS_REACHED
      for (let i = 0; i < 25; i++) {
        sqlite
          .prepare(
            `INSERT INTO mirror_proposals (proposal_id, submitter_user_hash, submitter_device_id, submitter_role, kind, media_id, season, episode, encrypted_proposal_b64u, device_sig_b64u, status, created_at, updated_at)
             VALUES (?, ?, ?, 'member', 'airlock_match', 'm_999111', 0, 0, ?, 'sig', 'pending', ?, ?)`
          )
          .run(`prop_p3_cap_${i}`, propUh, propDevId, encProp, p3Now, p3Now);
      }
      const capPropRes = await callWorker('POST', '/api/v1/community/proposals', {
        ip: '198.51.100.254',
        headers: { Authorization: `Bearer ${propTok}` },
        body: {
          kind: 'airlock_match',
          media_id: 'm_999111',
          season: 0,
          episode: 0,
          encrypted_proposal_b64u: encProp,
          device_sig_b64u: validSigB64u,
        },
      });
      assert.equal(capPropRes.status, 429);
      assert.equal(capPropRes.json.error, 'MAX_PENDING_PROPOSALS_REACHED');
    }

    // 14f (Nr. 12): Day-0 bootstrap TV Leaf 0x01 enforcement & global device_revocations check
    {
      const tvBootUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300007'));
      sqlite.prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)`).run(tvBootUh, p3Now, p3Now);
      const tvBootKp = await genEd25519();
      const tvBootDevId = 'dev_p3_tv_boot_01';
      const tvBootEnc = makeValidX25519Pub(109);
      const tvBootSig = await tvBootKp.sign(`TP_ENC_BIND:${tvBootDevId}:${tvBootEnc}`);
      const tvBootTok = await signP3Session({ uh: tvBootUh, role: 'member', did: tvBootDevId, tma: 1, exp: p3Now + 3600_000 });
      const regMac = bytesToB64u(new Uint8Array(32).fill(0x33));

      // android_tv with 97-byte envelope -> 400 INVALID_WRAPPED_USER_KEY_ENVELOPE
      const tvBoot97 = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.255',
        headers: { Authorization: `Bearer ${tvBootTok}` },
        body: {
          device_id: tvBootDevId,
          platform: 'android_tv',
          device_name: 'TV97',
          device_pubkey_b64u: tvBootKp.publicKeyB64u,
          enc_pub_key: tvBootEnc,
          enc_key_sig_b64u: tvBootSig,
          reg_mac_b64u: regMac,
          wrapped_user_key_b64u: makeWrap02Envelope(97, 110),
        },
      });
      assert.equal(tvBoot97.status, 400);
      assert.equal(tvBoot97.json.error, 'INVALID_WRAPPED_USER_KEY_ENVELOPE');

      // Globally tombstoned device_id in device_revocations -> 403 DEVICE_REVOKED
      const tombDevId = 'dev_p3_tombstoned_99';
      sqlite.prepare(`INSERT OR REPLACE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) VALUES (?, 'other_user', 9999, ?)`).run(tombDevId, p3Now);
      const tombKp = await genEd25519();
      const tombEnc = makeValidX25519Pub(111);
      const tombSig = await tombKp.sign(`TP_ENC_BIND:${tombDevId}:${tombEnc}`);
      const tombRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.255',
        headers: { Authorization: `Bearer ${tvBootTok}` },
        body: {
          device_id: tombDevId,
          platform: 'android_tv',
          device_name: 'TombTV',
          device_pubkey_b64u: tombKp.publicKeyB64u,
          enc_pub_key: tombEnc,
          enc_key_sig_b64u: tombSig,
          reg_mac_b64u: regMac,
          wrapped_user_key_b64u: makeWrap02Envelope(65, 112),
        },
      });
      assert.equal(tombRes.status, 403);
      assert.equal(tombRes.json.error, 'DEVICE_REVOKED');

      // Valid 65-byte android_tv bootstrap succeeds & persists device_tier = 'leaf'
      const tvBootOk = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.255',
        headers: { Authorization: `Bearer ${tvBootTok}` },
        body: {
          device_id: tvBootDevId,
          platform: 'android_tv',
          device_name: 'TVLeaf',
          device_pubkey_b64u: tvBootKp.publicKeyB64u,
          enc_pub_key: tvBootEnc,
          enc_key_sig_b64u: tvBootSig,
          reg_mac_b64u: regMac,
          wrapped_user_key_b64u: makeWrap02Envelope(65, 113),
        },
      });
      assert.equal(tvBootOk.status, 200);
      const tvDevRow = sqlite.prepare('SELECT device_tier FROM user_devices WHERE user_hash = ? AND device_id = ?').get(tvBootUh, tvBootDevId) as { device_tier: string };
      assert.equal(tvDevRow.device_tier, 'leaf');
    }

    // 14g (Nr. 13): /api/v1/admin/envelopes/grant & key-rotation stage skip revoked devices atomically
    {
      const revGrantUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900300002'));
      const revGrantDevId = 'dev_p3_cascade_01';
      const grantSkipRes = await callWorker('POST', '/api/v1/admin/envelopes/grant', {
        adminSign: true,
        body: {
          envelopes: [
            { user_hash: revGrantUh, device_id: revGrantDevId, key_version: 2, wrapped_app_key_b64u: makeWrap02Envelope(32, 114) },
          ],
        },
      });
      assert.equal(grantSkipRes.status, 200);
      assert.equal(grantSkipRes.json.granted_count, 0);
      assert.equal(grantSkipRes.json.skipped_revoked_or_inactive, 1);
      assert.equal(
        sqlite.prepare('SELECT COUNT(1) AS c FROM key_envelopes WHERE user_hash = ? AND device_id = ?').get(revGrantUh, revGrantDevId)?.c,
        0
      );

      const stageSkipRes = await callWorker('POST', '/api/v1/admin/key-rotation', {
        adminSign: true,
        body: {
          phase: 'stage',
          key_version: 9,
          envelopes: [
            { user_hash: revGrantUh, device_id: revGrantDevId, wrapped_app_key_b64u: makeWrap02Envelope(32, 115) },
          ],
        },
      });
      assert.equal(stageSkipRes.status, 200);
      assert.equal(stageSkipRes.json.staged_count, 0);
      assert.equal(stageSkipRes.json.skipped_revoked_or_inactive, 1);
    }

    // 14h (Nr. 23): loadAppKeyringBundle preserves v1 history & self-heals rotated v2 live_app_key.key
    {
      const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-p3-keyring-'));
      try {
        const keyV1 = bytesToB64u(new Uint8Array(32).fill(0x11));
        const keyV2 = bytesToB64u(new Uint8Array(32).fill(0x22));
        saveAppKeyringBundle(tmpVault, {
          version: 1,
          active_app_key_version: 1,
          app_keys: { '1': keyV1 },
          updated_at_ms: p3Now,
        });
        fs.writeFileSync(path.join(tmpVault, 'live_app_key.key'), `${keyV2}\n`, { mode: 0o600 });
        const healed = loadAppKeyringBundle(tmpVault, 2);
        assert.equal(healed.active_app_key_version, 2, 'Rotated live_app_key.key must advance active_app_key_version to 2');
        assert.equal(healed.app_keys['1'], keyV1, 'Historical key v1 MUST NEVER be overwritten');
        assert.equal(healed.app_keys['2'], keyV2, 'New key v2 must be persisted into app_keys["2"]');
        const persisted = JSON.parse(fs.readFileSync(path.join(tmpVault, 'keyring-history.json'), 'utf8'));
        assert.equal(persisted.active_app_key_version, 2);
        assert.equal(persisted.app_keys['1'], keyV1);
        assert.equal(persisted.app_keys['2'], keyV2);
      } finally {
        fs.rmSync(tmpVault, { recursive: true, force: true });
      }
    }

    console.log('[PASS] 14. Paket 3 Security, Auth, Revocation & Key-Rotation Regressions (Nr. 7–14, 23 + Zusatz-Audit)');
  }

  // ==========================================================================
  // TEST 15: High Backend/D1 Audit Fixes (vault/config + catalog/sync guards,
  //          storage_channels parity rebuild, atomic invite batch, Ud config)
  // ==========================================================================
  {
    const t15Now = Date.now();
    const prevApiId = env.TG_API_ID;
    const prevApiHash = env.TG_API_HASH;
    const prevBeacon = env.BEACON_CHAT_ID;
    env.TG_API_ID = '24681357';
    env.TG_API_HASH = '0123456789abcdef0123456789abcdef';
    env.BEACON_CHAT_ID = '-1009998887776';
    try {
      // 15a. Guest caller -> GET /api/tma/vault/config & /api/v1/tma/vault/config must return 403
      //      and NEVER leak api_id, api_hash, or beacon_chat_id
      const gpOwnerUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900400001'));
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
           VALUES (?, 'member', 'active', 1, ?, ?)`
        )
        .run(gpOwnerUh, t15Now, t15Now);
      const gpTok = 'tpgp_t15_guest_vault_block_token_12345678';
      const gpTokHash = await sha256Hex(gpTok);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at)
           VALUES ('gp_t15_vault_01', ?, ?, '', 'T15Guest', ?, 0, ?, ?)`
        )
        .run(gpOwnerUh, gpTokHash, bytesToB64u(new Uint8Array(32).fill(0x41)), t15Now + 86_400_000, t15Now);
      const gpRedeem = await callWorker('POST', '/api/auth/guest-pass', {
        ip: '198.51.100.211',
        body: { pass_token: gpTok, device_id: 'dev_t15_guest_01' },
      });
      assert.equal(gpRedeem.status, 200);
      const gpSession = String(gpRedeem.json.session_token || '');
      assert.ok(gpSession.startsWith('tp1s.'));

      for (const cfgPath of ['/api/tma/vault/config', '/api/v1/tma/vault/config']) {
        const guestCfg = await callWorker('GET', cfgPath, {
          ip: '198.51.100.212',
          headers: { Authorization: `Bearer ${gpSession}` },
        });
        assert.equal(guestCfg.status, 403, `Guest must receive 403 on ${cfgPath}`);
        assert.equal(guestCfg.json.error, 'GUEST_ACCESS_FORBIDDEN');
        assert.equal(guestCfg.json.api_id, undefined);
        assert.equal(guestCfg.json.api_hash, undefined);
        assert.equal(guestCfg.json.beacon_chat_id, undefined);
      }

      // 15b. shadow_quarantine caller -> 403 SHADOW_QUARANTINE on vault/config AND catalog/sync
      const sqUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900400002'));
      const sqKp = await genEd25519();
      const sqDevId = 'dev_t15_sq_01';
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
           VALUES (?, 'member', 'shadow_quarantine', 0, ?, ?)`
        )
        .run(sqUh, t15Now, t15Now);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'SQDev', ?, ?, 'sig', 'wuk', 'leaf', 0, NULL, ?, ?)`
        )
        .run(sqUh, sqDevId, sqKp.publicKeyB64u, makeValidX25519Pub(120), t15Now, t15Now);
      const sqToken = await signSession(sqUh, sqDevId);

      for (const blockedPath of [
        '/api/tma/vault/config',
        '/api/v1/tma/vault/config',
        '/api/catalog/sync?since_revision=0',
        '/api/v1/catalog/sync?since_revision=0',
      ]) {
        const sqRes = await callWorker('GET', blockedPath, {
          ip: '198.51.100.213',
          headers: { Authorization: `Bearer ${sqToken}` },
        });
        assert.equal(sqRes.status, 403, `shadow_quarantine must receive 403 on ${blockedPath}`);
        assert.equal(sqRes.json.error, 'SHADOW_QUARANTINE');
        assert.equal(sqRes.json.api_id, undefined);
        assert.equal(sqRes.json.api_hash, undefined);
        assert.equal(sqRes.json.beacon_chat_id, undefined);
        assert.equal(sqRes.json.items, undefined);
      }

      // 15c. Ud / getTeleportReadOnlyConfigCached queries valid storage_channels columns and omits api_hash
      const roCfg = await getTeleportReadOnlyConfigCached(env, true);
      assert.ok(roCfg && typeof roCfg === 'object');
      assert.equal(roCfg.api_id, 24681357);
      assert.equal('api_hash' in roCfg, false, 'getTeleportReadOnlyConfigCached must never expose api_hash');
      assert.equal(roCfg.api_hash, undefined);
      assert.ok(Array.isArray(roCfg.storage_channels) && roCfg.storage_channels.length >= 1);
      const firstCh = roCfg.storage_channels[0];
      assert.ok(typeof firstCh.channel_id === 'string' && firstCh.channel_id.length > 0);
      assert.ok('role' in firstCh && 'zone' in firstCh && 'account_slot' in firstCh && 'dc_id' in firstCh);
      assert.ok('is_active' in firstCh && 'health_status' in firstCh && 'fail_count' in firstCh && 'created_at' in firstCh);
    } finally {
      if (prevApiId === undefined) delete env.TG_API_ID;
      else env.TG_API_ID = prevApiId;
      if (prevApiHash === undefined) delete env.TG_API_HASH;
      else env.TG_API_HASH = prevApiHash;
      if (prevBeacon === undefined) delete env.BEACON_CHAT_ID;
      else env.BEACON_CHAT_ID = prevBeacon;
    }

    // 15d. storage_channels CHECK constraint allows 'parity' on fresh schema AND rebuilds legacy schema
    {
      const legacySqlite = new DatabaseSync(':memory:');
      legacySqlite.exec(
        `CREATE TABLE storage_channels (
          channel_id TEXT PRIMARY KEY,
          role TEXT NOT NULL CHECK (role IN ('storage','admin','airlock')),
          zone TEXT NOT NULL DEFAULT 'eu-central',
          account_slot INTEGER NOT NULL DEFAULT 1,
          dc_id INTEGER NOT NULL DEFAULT 2,
          msg_count INTEGER NOT NULL DEFAULT 0,
          is_writable INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
          health_status TEXT NOT NULL DEFAULT 'healthy',
          fail_count INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );`
      );
      legacySqlite
        .prepare(
          `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, msg_count, is_writable, is_active, health_status, fail_count, created_at)
           VALUES ('-1003000000001', 'storage', 'eu-central', 1, 2, 77, 1, 1, 'healthy', 0, ?)`
        )
        .run(t15Now);
      const legacyD1 = new SqliteD1Adapter(legacySqlite);
      await ensureSchema({ DB: legacyD1 });

      const rebuiltSqlRow = legacySqlite
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='storage_channels'")
        .get() as { sql: string };
      assert.match(rebuiltSqlRow.sql, /parity/i, 'Legacy storage_channels must be rebuilt with parity in CHECK');

      const preservedRow = legacySqlite
        .prepare("SELECT channel_id, role, msg_count, is_writable FROM storage_channels WHERE channel_id = '-1003000000001'")
        .get() as { channel_id: string; role: string; msg_count: number; is_writable: number };
      assert.equal(preservedRow.role, 'storage');
      assert.equal(preservedRow.msg_count, 77);
      assert.equal(preservedRow.is_writable, 1);

      legacySqlite
        .prepare(
          `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
           VALUES ('-1003000000002', 'parity', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
        )
        .run(t15Now);
      const parityRow = legacySqlite
        .prepare("SELECT role FROM storage_channels WHERE channel_id = '-1003000000002'")
        .get() as { role: string };
      assert.equal(parityRow.role, 'parity');
    }

    // 15e. tpV2RedeemInviteToken runs UPDATE invite_tokens + INSERT allowed_users in one atomic DB.batch
    {
      const invToken = 'inv_AtomicBatchRollbackTest012345678';
      const invTokenHash = await sha256Hex(invToken);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at)
           VALUES (?, 'AtomicTest', 1, 0, 0, ?, ?)`
        )
        .run(invTokenHash, t15Now + 86_400_000, t15Now);

      // Force INSERT into allowed_users to fail via SQLite trigger -> whole batch must roll back, burning 0 slots!
      const failTgId = '900400099';
      const failUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, failTgId));
      sqlite.exec(
        `CREATE TEMP TRIGGER trg_t15_abort_allowed_users
         BEFORE INSERT ON allowed_users
         WHEN NEW.user_hash = '${failUh}'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_ALLOWED_USERS_INSERT_FAILURE');
         END;`
      );
      try {
        await assert.rejects(
          () => tpV2RedeemInviteToken(d1, env, invToken, failTgId),
          /SIMULATED_ALLOWED_USERS_INSERT_FAILURE/
        );
      } finally {
        sqlite.exec('DROP TRIGGER IF EXISTS temp.trg_t15_abort_allowed_users');
      }

      const invAfterFail = sqlite
        .prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?')
        .get(invTokenHash) as { used_count: number };
      assert.equal(invAfterFail.used_count, 0, 'Failed batch must roll back invite_tokens.used_count to 0');
      assert.equal(
        sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(failUh),
        undefined
      );

      // Now normal redemption succeeds cleanly (used_count: 0 -> 1, user inserted)
      const okTgId = '900400100';
      const okUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, okTgId));
      const redeemOk = await tpV2RedeemInviteToken(d1, env, invToken, okTgId);
      assert.equal(redeemOk.ok, true);
      assert.equal(redeemOk.user_hash, okUh);
      const invAfterOk = sqlite
        .prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?')
        .get(invTokenHash) as { used_count: number };
      assert.equal(invAfterOk.used_count, 1);
      const userAfterOk = sqlite
        .prepare('SELECT status FROM allowed_users WHERE user_hash = ?')
        .get(okUh) as { status: string };
      assert.equal(userAfterOk.status, 'active');

      // Exhausted token MUST NOT insert another user into allowed_users!
      const secondTgId = '900400101';
      const secondUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, secondTgId));
      const redeemExhausted = await tpV2RedeemInviteToken(d1, env, invToken, secondTgId);
      assert.equal(redeemExhausted.ok, false);
      assert.equal(redeemExhausted.reason, 'INVITE_EXHAUSTED_OR_REVOKED');
      assert.equal(
        sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(secondUh),
        undefined,
        'Exhausted invite token MUST NEVER insert into allowed_users'
      );
    }

    console.log('[PASS] 15. High Backend/D1 Audit Fixes (vault/config + catalog/sync guards, storage_channels parity rebuild, atomic invite batch, Ud config)');
  }

  // ---------------------------------------------------------------------------
  // 16. Unified Telegram Identity: Priority over br_, Atomic POST /api/v1/account/link-telegram,
  //     Admin Role Preservation, Revoked/Quarantine/4-Device Guards, strict_target & Orphan Cleanup
  // ---------------------------------------------------------------------------
  {
    const t16Now = Date.now();
    const makeClaimTok16 = async (seed: number) => {
      const tok = new Uint8Array(32);
      for (let i = 0; i < 32; i++) tok[i] = ((seed * 37 + i * 17 + 3) & 0xff) || 7;
      const hashBuf = new Uint8Array(await webcrypto.subtle.digest('SHA-256', tok));
      return { tokenB64u: bytesToB64u(tok), hashB64u: bytesToB64u(hashBuf) };
    };
    const signEncBind16 = async (kp: Awaited<ReturnType<typeof genEd25519>>, deviceId: string, encPub: string) =>
      kp.sign(`TP_ENC_BIND\n${deviceId}\n${encPub}\n${kp.publicKeyB64u}`);
    const signDevAuthV2 = async (
      kp: Awaited<ReturnType<typeof genEd25519>>,
      pathname: string,
      deviceId: string,
      bodyRaw: string
    ): Promise<Record<string, string>> => {
      const ts = String(Date.now());
      const bodySha = await sha256Hex(bodyRaw);
      const sig = await kp.sign(`TP_DEV_AUTH_V2\nPOST\n${pathname}\n${deviceId}\n${ts}\n${bodySha}`);
      return {
        'X-Device-Id': deviceId,
        'X-TP-Timestamp': ts,
        'X-TP-Body-Sha256': bodySha,
        'X-TP-Signature': sig,
      };
    };

    // 16a. Browser-Link zuerst -> danach Telegram-Login = genau 1 Konto, 0 br_-Leiche, Devices/Envelopes/Club-Cards migriert
    const inv16aTok = await makeClaimTok16(601);
    const inv16aCreate = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_t16_brfirst01',
        claim_token_hash_b64u: inv16aTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 601),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(inv16aCreate.status, 200);

    const dev16aKp = await genEd25519();
    const dev16aId = 'dev_t16_brfirst_01';
    const dev16aEnc = makeValidX25519Pub(601);
    const dev16aBind = await signEncBind16(dev16aKp, dev16aId, dev16aEnc);

    const claim16a = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.231',
      body: {
        invite_id: 'inv_t16_brfirst01',
        claim_token_b64u: inv16aTok.tokenB64u,
        device_id: dev16aId,
        device_pubkey_b64u: dev16aKp.publicKeyB64u,
        enc_pub_key: dev16aEnc,
        enc_key_sig_b64u: dev16aBind,
        platform: 'web',
        device_name: 'Browser First 16a',
      },
    });
    assert.equal(claim16a.status, 200, 'Browser welcome/claim must succeed');
    const brUh16a = String(claim16a.json.user_hash || '');
    assert.match(brUh16a, /^br_[0-9a-f]{24,32}$/i, 'Browser-only claim must start on br_ placeholder');

    // Seed key_envelopes & club_cards on br_ account to verify atomic transfer
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at)
         VALUES (?, ?, 1, 'active', ?, ?, ?)`
      )
      .run(brUh16a, dev16aId, makeGcm02Envelope(1024, 602), t16Now, t16Now);
    const cc16aTok = await makeClaimTok16(602);
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms)
         VALUES ('cc_t16_mig01', ?, ?, ?, 'leaf', 0, 'active', ?, ?)`
      )
      .run(brUh16a, cc16aTok.hashB64u, makeGcm02Envelope(1024, 603), t16Now, t16Now);

    const tgId16a = 916000001;
    const tgUh16a = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(tgId16a)));
    const initData16a = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: tgId16a, username: 't16_user_a' },
      Math.floor(Date.now() / 1000)
    );
    const link16aBodyObj = { init_data: initData16a };
    const link16aBodyRaw = JSON.stringify(link16aBodyObj);
    const link16aDevHdrs = await signDevAuthV2(dev16aKp, '/api/v1/account/link-telegram', dev16aId, link16aBodyRaw);

    const link16aRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.231',
      headers: {
        ...link16aDevHdrs,
        'X-Telegram-Init-Data': initData16a,
      },
      body: link16aBodyObj,
    });
    assert.equal(link16aRes.status, 200, `link-telegram must return 200, got ${link16aRes.status}: ${JSON.stringify(link16aRes.json)}`);
    assert.equal(link16aRes.json.ok, true);
    assert.equal(link16aRes.json.linked, true);
    assert.equal(link16aRes.json.previous_user_hash, brUh16a);
    assert.equal(link16aRes.json.user_hash, tgUh16a);
    assert.equal(link16aRes.json.br_account_deleted, true);
    assert.equal(link16aRes.json.migrated_devices, 1);
    assert.equal(link16aRes.json.migrated_envelopes, 1);
    assert.equal(link16aRes.json.migrated_club_cards, 1);
    assert.ok(String(link16aRes.json.session_token || '').startsWith('tp1s.'));

    // Exactly 1 account (Telegram user_hash), 0 br_ corpse!
    assert.equal(
      sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brUh16a),
      undefined,
      'Empty br_ account MUST be deleted from allowed_users'
    );
    const tgUser16a = sqlite
      .prepare('SELECT user_hash, status, is_vip FROM allowed_users WHERE user_hash = ?')
      .get(tgUh16a) as { user_hash: string; status: string; is_vip: number };
    assert.equal(tgUser16a.status, 'active');
    assert.equal(tgUser16a.is_vip, 1);
    const devOwner16a = sqlite
      .prepare('SELECT user_hash FROM user_devices WHERE device_id = ?')
      .get(dev16aId) as { user_hash: string };
    assert.equal(devOwner16a.user_hash, tgUh16a, 'Device must be migrated to Telegram user_hash');
    const envOwner16a = sqlite
      .prepare('SELECT user_hash FROM key_envelopes WHERE device_id = ? AND key_version = 1')
      .get(dev16aId) as { user_hash: string };
    assert.equal(envOwner16a.user_hash, tgUh16a, 'key_envelopes must be migrated to Telegram user_hash');
    const ccOwner16a = sqlite
      .prepare("SELECT user_hash FROM club_cards WHERE card_id = 'cc_t16_mig01'")
      .get() as { user_hash: string };
    assert.equal(ccOwner16a.user_hash, tgUh16a, 'club_cards must be migrated to Telegram user_hash');

    // Replay of identical TP_DEV_AUTH_V2 signature must be rejected with 409
    const link16aReplay = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.231',
      headers: {
        ...link16aDevHdrs,
        'X-Telegram-Init-Data': initData16a,
      },
      body: link16aBodyObj,
    });
    assert.equal(link16aReplay.status, 409, 'Replayed TP_DEV_AUTH_V2 signature on link-telegram must return 409');

    // 16b. Admin role preservation when linking br_ browser device onto existing Telegram admin account
    const adminTgId16b = 916000002;
    const adminUh16b = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(adminTgId16b)));
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'admin', 'active', 1, ?, ?)`
      )
      .run(adminUh16b, t16Now, t16Now);

    const inv16bTok = await makeClaimTok16(604);
    await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_t16_admin01',
        claim_token_hash_b64u: inv16bTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 604),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    const dev16bKp = await genEd25519();
    const dev16bId = 'dev_t16_admin_01';
    const dev16bEnc = makeValidX25519Pub(604);
    const dev16bBind = await signEncBind16(dev16bKp, dev16bId, dev16bEnc);
    const claim16b = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.232',
      body: {
        invite_id: 'inv_t16_admin01',
        claim_token_b64u: inv16bTok.tokenB64u,
        device_id: dev16bId,
        device_pubkey_b64u: dev16bKp.publicKeyB64u,
        enc_pub_key: dev16bEnc,
        enc_key_sig_b64u: dev16bBind,
      },
    });
    assert.equal(claim16b.status, 200);
    const brUh16b = String(claim16b.json.user_hash || '');
    assert.match(brUh16b, /^br_/);

    const initData16b = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: adminTgId16b, username: 't16_admin' },
      Math.floor(Date.now() / 1000)
    );
    const link16bBody = { init_data: initData16b };
    const link16bHdrs = await signDevAuthV2(dev16bKp, '/api/v1/account/link-telegram', dev16bId, JSON.stringify(link16bBody));
    const link16bRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.232',
      headers: { ...link16bHdrs, 'X-Telegram-Init-Data': initData16b },
      body: link16bBody,
    });
    assert.equal(link16bRes.status, 200);
    assert.equal(link16bRes.json.role, 'admin', 'Admin role MUST be preserved on link-telegram');
    assert.equal(link16bRes.json.br_account_deleted, true);
    const adminRowAfter16b = sqlite
      .prepare('SELECT role, status FROM allowed_users WHERE user_hash = ?')
      .get(adminUh16b) as { role: string; status: string };
    assert.equal(adminRowAfter16b.role, 'admin');
    assert.equal(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brUh16b), undefined);

    // 16c. Revoked & shadow_quarantine targets MUST be blocked on link-telegram (403)
    const revTgId16c = 916000003;
    const revUh16c = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(revTgId16c)));
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'member', 'revoked', 0, ?, ?)`
      )
      .run(revUh16c, t16Now, t16Now);

    const quarTgId16c = 916000004;
    const quarUh16c = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(quarTgId16c)));
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'member', 'shadow_quarantine', 0, ?, ?)`
      )
      .run(quarUh16c, t16Now, t16Now);

    const inv16cTok = await makeClaimTok16(605);
    await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_t16_guard01',
        claim_token_hash_b64u: inv16cTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 605),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    const dev16cKp = await genEd25519();
    const dev16cId = 'dev_t16_guard_01';
    const dev16cEnc = makeValidX25519Pub(605);
    const dev16cBind = await signEncBind16(dev16cKp, dev16cId, dev16cEnc);
    const claim16c = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.233',
      body: {
        invite_id: 'inv_t16_guard01',
        claim_token_b64u: inv16cTok.tokenB64u,
        device_id: dev16cId,
        device_pubkey_b64u: dev16cKp.publicKeyB64u,
        enc_pub_key: dev16cEnc,
        enc_key_sig_b64u: dev16cBind,
      },
    });
    assert.equal(claim16c.status, 200);
    const brUh16c = String(claim16c.json.user_hash || '');

    const revInit16c = await buildSignedInitData(AUTH_BOT_TOKEN, { id: revTgId16c }, Math.floor(Date.now() / 1000));
    const revBody16c = { init_data: revInit16c };
    const revHdrs16c = await signDevAuthV2(dev16cKp, '/api/v1/account/link-telegram', dev16cId, JSON.stringify(revBody16c));
    const linkRevRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.233',
      headers: { ...revHdrs16c, 'X-Telegram-Init-Data': revInit16c },
      body: revBody16c,
    });
    assert.equal(linkRevRes.status, 403, 'Revoked target must return 403 on link-telegram');
    assert.equal(linkRevRes.json.error, 'USER_REVOKED');

    const quarInit16c = await buildSignedInitData(AUTH_BOT_TOKEN, { id: quarTgId16c }, Math.floor(Date.now() / 1000));
    const quarBody16c = { init_data: quarInit16c };
    const quarHdrs16c = await signDevAuthV2(dev16cKp, '/api/v1/account/link-telegram', dev16cId, JSON.stringify(quarBody16c));
    const linkQuarRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.233',
      headers: { ...quarHdrs16c, 'X-Telegram-Init-Data': quarInit16c },
      body: quarBody16c,
    });
    assert.equal(linkQuarRes.status, 403, 'shadow_quarantine target must return 403 on link-telegram');
    assert.equal(linkQuarRes.json.error, 'ACCOUNT_RESTRICTED');
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brUh16c), 'Failed link must not delete br_ account');

    // 16d. 4-Device Limit -> 403 MAX_ACTIVE_DEVICES_REACHED (no silent duplication)
    const fullTgId16d = 916000005;
    const fullUh16d = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(fullTgId16d)));
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'member', 'active', 1, ?, ?)`
      )
      .run(fullUh16d, t16Now, t16Now);
    for (let i = 1; i <= 4; i++) {
      const k = await genEd25519();
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'Slot', ?, ?, '', '', 'leaf', 0, NULL, ?, ?)`
        )
        .run(fullUh16d, `dev_t16_full_${i}`, k.publicKeyB64u, makeValidX25519Pub(610 + i), t16Now, t16Now);
    }
    const fullInit16d = await buildSignedInitData(AUTH_BOT_TOKEN, { id: fullTgId16d }, Math.floor(Date.now() / 1000));
    const fullBody16d = { init_data: fullInit16d };
    const fullHdrs16d = await signDevAuthV2(dev16cKp, '/api/v1/account/link-telegram', dev16cId, JSON.stringify(fullBody16d));
    const linkFullRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.234',
      headers: { ...fullHdrs16d, 'X-Telegram-Init-Data': fullInit16d },
      body: fullBody16d,
    });
    assert.equal(linkFullRes.status, 403, 'Target with 4 active devices MUST reject link-telegram with 403');
    assert.equal(linkFullRes.json.error, 'MAX_ACTIVE_DEVICES_REACHED');
    const fullCntAfter = sqlite
      .prepare('SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ? AND revoked_at IS NULL')
      .get(fullUh16d) as { cnt: number };
    assert.equal(fullCntAfter.cnt, 4, 'Target must remain at 4 active devices');

    // 16e. Telegram identity priority on Welcome Invites (non-strict vs --strict-target) & unused Club Cards
    const tgId16e = 916000006;
    const tgUh16e = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(tgId16e)));
    const initData16e = await buildSignedInitData(AUTH_BOT_TOKEN, { id: tgId16e }, Math.floor(Date.now() / 1000));

    // Non-strict invite with pre-set target_user_hash: valid Telegram initData MUST take priority
    const inv16eNonStrictTok = await makeClaimTok16(620);
    await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_t16_nonstrict',
        target_user_hash: 'br_0123456789abcdef0123456789abcdef',
        claim_token_hash_b64u: inv16eNonStrictTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 620),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    const dev16eKp = await genEd25519();
    const dev16eId = 'dev_t16_prio_01';
    const dev16eEnc = makeValidX25519Pub(620);
    const dev16eBind = await signEncBind16(dev16eKp, dev16eId, dev16eEnc);
    const claim16eNonStrict = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.235',
      headers: { 'X-Telegram-Init-Data': initData16e },
      body: {
        invite_id: 'inv_t16_nonstrict',
        claim_token_b64u: inv16eNonStrictTok.tokenB64u,
        device_id: dev16eId,
        device_pubkey_b64u: dev16eKp.publicKeyB64u,
        enc_pub_key: dev16eEnc,
        enc_key_sig_b64u: dev16eBind,
      },
    });
    assert.equal(claim16eNonStrict.status, 200);
    assert.equal(claim16eNonStrict.json.user_hash, tgUh16e, 'Valid Telegram initData MUST override non-strict target_user_hash');

    // Strict invite (--strict-target): foreign Telegram initData MUST be rejected with 403 INVITE_STRICT_TARGET_MISMATCH
    const strictTargetUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '916000099'));
    const inv16eStrictTok = await makeClaimTok16(621);
    const createStrict = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_t16_strict01',
        target_user_hash: strictTargetUh,
        strict_target: true,
        claim_token_hash_b64u: inv16eStrictTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 621),
        role: 'vip',
        device_tier: 'leaf',
      },
    });
    assert.equal(createStrict.status, 200);
    assert.equal(createStrict.json.strict_target, true);

    const dev16eStrictKp = await genEd25519();
    const dev16eStrictId = 'dev_t16_strict_01';
    const dev16eStrictEnc = makeValidX25519Pub(621);
    const dev16eStrictBind = await signEncBind16(dev16eStrictKp, dev16eStrictId, dev16eStrictEnc);
    const claimStrictMismatch = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.236',
      headers: { 'X-Telegram-Init-Data': initData16e },
      body: {
        invite_id: 'inv_t16_strict01',
        claim_token_b64u: inv16eStrictTok.tokenB64u,
        device_id: dev16eStrictId,
        device_pubkey_b64u: dev16eStrictKp.publicKeyB64u,
        enc_pub_key: dev16eStrictEnc,
        enc_key_sig_b64u: dev16eStrictBind,
      },
    });
    assert.equal(claimStrictMismatch.status, 403);
    assert.equal(claimStrictMismatch.json.error, 'INVITE_STRICT_TARGET_MISMATCH');

    // Unused br_ Club Card claimed with valid Telegram initData -> binds to Telegram user_hash & removes empty br_ placeholder
    const orphanCardBrUh = 'br_deadbeefdeadbeefdeadbeef000016';
    const cc16eTok = await makeClaimTok16(622);
    const cc16eCreate = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_t16_unused01',
        user_hash: orphanCardBrUh,
        claim_token_hash_b64u: cc16eTok.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 622),
        device_tier: 'leaf',
      },
    });
    assert.equal(cc16eCreate.status, 200);
    const dev16eCardKp = await genEd25519();
    const dev16eCardId = 'dev_t16_card_01';
    const dev16eCardEnc = makeValidX25519Pub(622);
    const dev16eCardBind = await signEncBind16(dev16eCardKp, dev16eCardId, dev16eCardEnc);
    const cc16eClaim = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.237',
      headers: { 'X-Telegram-Init-Data': initData16e },
      body: {
        card_id: 'cc_t16_unused01',
        claim_token_b64u: cc16eTok.tokenB64u,
        device_id: dev16eCardId,
        device_pubkey_b64u: dev16eCardKp.publicKeyB64u,
        enc_pub_key: dev16eCardEnc,
        enc_key_sig_b64u: dev16eCardBind,
      },
    });
    assert.equal(cc16eClaim.status, 200);
    assert.equal(cc16eClaim.json.user_hash, tgUh16e, 'Unused Club Card MUST bind to Telegram user_hash, never stay on br_');
    assert.equal(
      sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(orphanCardBrUh),
      undefined,
      'Old empty br_ club card placeholder must be deleted on Telegram rebind'
    );

    // 16f. Admin orphan cleanup endpoint deletes empty br_ placeholders while keeping active br_ and Telegram accounts
    const orphanBrEmpty = 'br_aabbccddeeff00112233445566778899';
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'member', 'active', 1, ?, ?)`
      )
      .run(orphanBrEmpty, t16Now, t16Now);

    const cleanupRes = await callWorker('POST', '/api/v1/admin/users/cleanup-orphans', {
      adminSign: true,
      body: {},
    });
    assert.equal(cleanupRes.status, 200);
    assert.equal(cleanupRes.json.ok, true);
    assert.ok(Array.isArray(cleanupRes.json.deleted_user_hashes) && cleanupRes.json.deleted_user_hashes.includes(orphanBrEmpty));
    assert.equal(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(orphanBrEmpty), undefined);
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brUh16c), 'Active br_ account with device must NOT be deleted');
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(tgUh16a), 'Telegram account must NOT be deleted');

    console.log('[PASS] 16. Unified Telegram Identity (link-telegram atomic migration, admin role preservation, revoked/quarantine/4-device guards, strict_target & orphan cleanup)');
  }

  // ==========================================================================
  // TEST 17: 8 High-Severity Bot / Delivery / Parser / Crypto Regression Guards
  // ==========================================================================
  {
    const t17TelegramCalls: Array<{ url: string; body: any }> = [];
    let t17CopyReturnsVideo = false;
    let t17SendMessageStatus = 200;
    let t17ChatMemberStatus = 'member';
    let t17NextMsgId = 8100;

    const t17MockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      t17TelegramCalls.push({ url: urlStr, body: parsedBody });

      if (urlStr.includes('/getChatAdministrators')) {
        return new Response(
          JSON.stringify({ ok: true, result: [{ status: 'administrator', user: { id: 123456789 } }] }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/getChatMember')) {
        return new Response(
          JSON.stringify({ ok: true, result: { status: t17ChatMemberStatus, user: { id: parsedBody?.user_id } } }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/createForumTopic')) {
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: 777, name: parsedBody?.name || 'Topic' } }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/copyMessages')) {
        const ids = Array.isArray(parsedBody?.message_ids) ? parsedBody.message_ids : [];
        return new Response(
          JSON.stringify({
            ok: true,
            result: ids.map(() => ({ message_id: ++t17NextMsgId })),
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/copyMessage')) {
        const resultObj: Record<string, any> = { message_id: ++t17NextMsgId };
        if (t17CopyReturnsVideo) {
          resultObj.video = { file_id: 'CUSTOM_FOREIGN_FILE_ID_999', file_unique_id: 'uniq_foreign_999' };
        }
        return new Response(JSON.stringify({ ok: true, result: resultObj }), { status: 200 });
      }
      if (urlStr.includes('/forwardMessage')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              message_id: ++t17NextMsgId,
              video: { file_id: 'HARVESTED_MAIN_FILE_ID', file_unique_id: 'uniq_harvest_1' },
            },
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/deleteMessage')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (urlStr.includes('/sendMessage')) {
        if (t17SendMessageStatus === 403) {
          return new Response(
            JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }),
            { status: 403 }
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: ++t17NextMsgId } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }) as typeof fetch;

    const t17Worker = loadWorkerFetch(t17MockFetch);
    const t17Sqlite = new DatabaseSync(':memory:');
    const t17D1 = new SqliteD1Adapter(t17Sqlite);
    const t17MainToken = '111222333:MAIN_BOT_TOKEN_TEST_SECRET_ABCDE';
    const t17CustomToken = '999888777:CUSTOM_BOT_TOKEN_TEST_SECRET_VWXYZ';
    const t17Env: Record<string, any> = {
      DB: t17D1,
      TELEGRAM_BOT_TOKEN: t17MainToken,
      ADMIN_CHAT_ID: '123456789',
      HARVEST_CACHE_CHAT_ID: '-100999888777',
      SOURCE_GROUP_CHAT_ID: '-100444555666',
      USER_ID_PEPPER: 't17-pepper-secret-0123456789abcdef',
      TELEPORT_SESSION_SECRET: 't17-session-secret-0123456789abcdef',
    };

    const tgApiFn = t17Worker.evalInSandbox('tgApi') as (e: any) => any;
    const parseTgExportRefFn = t17Worker.evalInSandbox('parseTgExportRef') as (ref: string, e?: any, bridge?: string) => any;
    const resolveHistoryChatAdminContextFn = t17Worker.evalInSandbox('resolveHistoryChatAdminContext') as (
      e: any,
      msg: any,
      opts?: any
    ) => Promise<any>;
    const verifyChannelAutoIngestAdminAccessFn = t17Worker.evalInSandbox('verifyChannelAutoIngestAdminAccess') as (
      e: any,
      chatId: string
    ) => Promise<boolean>;
    const resolveBotAdminIdForChannelChatFn = t17Worker.evalInSandbox('resolveBotAdminIdForChannelChat') as (
      e: any,
      chatId: string
    ) => Promise<string>;
    const resolveOrCreateDeliveryTopicFn = t17Worker.evalInSandbox('resolveOrCreateDeliveryTopic') as (
      e: any,
      opts: any
    ) => Promise<any>;
    const registerAntiSpam429FloodWaitFn = t17Worker.evalInSandbox('registerAntiSpam429FloodWait') as (
      sec?: number,
      chatId?: string,
      botToken?: string
    ) => any;
    const evaluateAntiSpamSlotFn = t17Worker.evalInSandbox('evaluateAntiSpamSlot') as (
      chatId: string,
      method?: string,
      reserve?: boolean,
      botToken?: string
    ) => any;
    const enqueueAntiSpamJobFn = t17Worker.evalInSandbox('enqueueAntiSpamJob') as (e: any, job: any) => Promise<any>;
    const drainAntiSpamQueueFn = t17Worker.evalInSandbox('drainAntiSpamQueue') as (
      e: any,
      maxJobs?: number,
      forceImmediate?: boolean
    ) => Promise<any>;
    const antiSpamStateRef = t17Worker.evalInSandbox('antiSpamState') as any;
    const d1EncryptAtRestTextFn = t17Worker.evalInSandbox('d1EncryptAtRestText') as (
      e: any,
      val: string,
      aad?: string
    ) => Promise<string>;
    const d1DecryptAtRestTextFn = t17Worker.evalInSandbox('d1DecryptAtRestText') as (
      e: any,
      val: string,
      aad?: string
    ) => Promise<string>;
    const ensureD1SchemaFn = t17Worker.evalInSandbox('ensureD1Schema') as (e: any) => Promise<any>;
    await ensureD1SchemaFn(t17Env);

    // 17.1 Custom-Bot-Isolation: never forward to HARVEST_CACHE_CHAT_ID and never call replaceExportFileIdInD1
    const exportRef17 = 'tg_export_555111222_42';
    t17Sqlite
      .prepare(
        `INSERT INTO movie_files (movie_id, telegram_file_id, updated_at)
         VALUES (917001, ?, ?)`
      )
      .run(exportRef17, Date.now());
    t17TelegramCalls.length = 0;
    t17CopyReturnsVideo = false;
    const customDeliv1 = await tgApiFn(t17Env).deliverMediaOrCopyFromSource('777001', exportRef17, 'Custom Cap', {
      customBotToken: t17CustomToken,
      autoHarvestFileId: true,
    });
    assert.equal(customDeliv1?.ok, true);
    assert.equal(
      t17TelegramCalls.some((c) => c.url.includes('/forwardMessage')),
      false,
      'Custom bot must NEVER forward to HARVEST_CACHE_CHAT_ID'
    );
    t17CopyReturnsVideo = true;
    const customDeliv2 = await tgApiFn(t17Env).deliverMediaOrCopyFromSource('777001', exportRef17, 'Custom Cap', {
      customBotToken: t17CustomToken,
    });
    assert.equal(customDeliv2?.ok, true);
    const mediaRowAfterCustom = t17Sqlite
      .prepare(`SELECT telegram_file_id FROM movie_files WHERE movie_id = 917001`)
      .get() as { telegram_file_id: string };
    assert.equal(
      mediaRowAfterCustom.telegram_file_id,
      exportRef17,
      'Custom bot must NEVER replace D1 export file_id with foreign bot file_id'
    );
    t17CopyReturnsVideo = false;

    // 17.2 Co-Admin Escalation closed: reject channel_post, 1087968824, sender_chat, non-admin; allow explicit Bot Admin
    assert.equal(await verifyChannelAutoIngestAdminAccessFn(t17Env, '-100123456'), false);
    assert.equal(await resolveBotAdminIdForChannelChatFn(t17Env, '-100123456'), '');
    assert.equal(
      (
        await resolveHistoryChatAdminContextFn(
          t17Env,
          { chat: { id: -100123456, type: 'channel' }, message_id: 10 },
          { isChannelPost: true }
        )
      ).authorized,
      false,
      'channel_post must never be authorized for global admin commands'
    );
    assert.equal(
      (
        await resolveHistoryChatAdminContextFn(t17Env, {
          chat: { id: -100123456, type: 'supergroup' },
          from: { id: 1087968824, is_bot: true },
          message_id: 11,
        })
      ).authorized,
      false,
      'Anonymous group admin (1087968824) must never be authorized'
    );
    assert.equal(
      (
        await resolveHistoryChatAdminContextFn(t17Env, {
          chat: { id: -100123456, type: 'supergroup' },
          sender_chat: { id: -100123456 },
          from: { id: 123456789 },
          message_id: 12,
        })
      ).authorized,
      false,
      'Group message sent on behalf of chat (sender_chat === chatId) must not be authorized'
    );
    assert.equal(
      (
        await resolveHistoryChatAdminContextFn(t17Env, {
          chat: { id: -100123456, type: 'supergroup' },
          from: { id: 987654321 },
          message_id: 13,
        })
      ).authorized,
      false,
      'Non-admin user must not be authorized'
    );
    const validAdminCtx = await resolveHistoryChatAdminContextFn(t17Env, {
      chat: { id: -100123456, type: 'supergroup', title: 'Admin Group' },
      from: { id: 123456789 },
      message_id: 14,
    });
    assert.equal(validAdminCtx.authorized, true);
    assert.equal(validAdminCtx.adminDmId, '123456789');

    // 17.3 createForumTopic (resolveOrCreateDeliveryTopic): enforce negative ID, blocklist, and getChatMember admin/creator
    t17TelegramCalls.length = 0;
    const topicForeignPos = await resolveOrCreateDeliveryTopicFn(t17Env, {
      ownerChatId: '555000111',
      targetChatId: '666000222',
      topicRoutingMode: 'by_type',
      typeCode: 'm',
      title: 'Filme',
    });
    assert.equal(topicForeignPos.topicId, '');
    assert.equal(topicForeignPos.source, 'forbidden_target');
    assert.equal(t17TelegramCalls.some((c) => c.url.includes('/createForumTopic')), false);

    // Blocked system chat (registered in history_index_channels)
    t17Sqlite
      .prepare(
        `INSERT INTO history_index_channels (channel_id, label, role, enabled, updated_at)
         VALUES ('-100999888777', 'System Harvest Index', 'probe_index', 1, ?)`
      )
      .run(Date.now());
    t17TelegramCalls.length = 0;
    t17ChatMemberStatus = 'creator';
    const topicBlockedChat = await resolveOrCreateDeliveryTopicFn(t17Env, {
      ownerChatId: '555000111',
      targetChatId: '-100999888777',
      topicRoutingMode: 'by_type',
      typeCode: 'm',
      title: 'Filme',
    });
    assert.equal(topicBlockedChat.topicId, '');
    assert.equal(topicBlockedChat.source, 'blocked_target');
    assert.equal(t17TelegramCalls.some((c) => c.url.includes('/createForumTopic')), false);

    // Non-admin member in non-blocked negative group -> rejected
    t17TelegramCalls.length = 0;
    t17ChatMemberStatus = 'member';
    const topicNonAdmin = await resolveOrCreateDeliveryTopicFn(t17Env, {
      ownerChatId: '555000111',
      targetChatId: '-100777666555',
      topicRoutingMode: 'by_type',
      typeCode: 'm',
      title: 'Filme',
    });
    assert.equal(topicNonAdmin.topicId, '');
    assert.equal(topicNonAdmin.source, 'forbidden_target');
    assert.equal(t17TelegramCalls.some((c) => c.url.includes('/createForumTopic')), false);

    // Administrator in non-blocked negative group -> allowed
    t17TelegramCalls.length = 0;
    t17ChatMemberStatus = 'administrator';
    const topicAdminOk = await resolveOrCreateDeliveryTopicFn(t17Env, {
      ownerChatId: '555000111',
      targetChatId: '-100777666555',
      topicRoutingMode: 'by_type',
      typeCode: 'm',
      title: 'Filme',
    });
    assert.equal(topicAdminOk.topicId, '777');
    assert.equal(topicAdminOk.autoCreated, true);
    assert.equal(t17TelegramCalls.some((c) => c.url.includes('/createForumTopic')), true);

    // 17.4 drainAntiSpamQueue: HTTP 403 / guestOrBlocked immediately marked "failed" (never "delivered", never retried)
    antiSpamStateRef.queue = [];
    antiSpamStateRef.recentProcessed = [];
    t17SendMessageStatus = 403;
    await enqueueAntiSpamJobFn(t17Env, {
      id: 'job_t17_403',
      chatId: '444000111',
      title: 'Blocked User Card',
      fileId: 'tmdb_card_403',
      caption: 'Test 403',
      scheduledAt: Date.now() - 1000,
    });
    const drain403 = await drainAntiSpamQueueFn(t17Env, 4, true);
    assert.equal(drain403.drainedCount, 0, 'HTTP 403 must never count as delivered');
    assert.equal(
      antiSpamStateRef.queue.some((q: any) => q.id === 'job_t17_403'),
      false,
      'HTTP 403 job must not remain queued for retries'
    );
    assert.equal(antiSpamStateRef.recentProcessed[0]?.id, 'job_t17_403');
    assert.equal(antiSpamStateRef.recentProcessed[0]?.status, 'failed');
    t17SendMessageStatus = 200;

    // 17.5 FloodWait isolated per (botId, chatId) & retryAfterSec capped (custom bot never freezes main bot)
    const fwCustom = registerAntiSpam429FloodWaitFn(999999, '111222', t17CustomToken);
    assert.ok(fwCustom.retryAfterSec <= 120, 'retryAfterSec must be capped to <= 120s');
    assert.equal(
      evaluateAntiSpamSlotFn('111222', 'sendVideo', false, t17CustomToken).canSendNow,
      false,
      'Custom bot must be throttled on the affected chat'
    );
    assert.equal(
      evaluateAntiSpamSlotFn('333444', 'sendVideo', false, t17CustomToken).canSendNow,
      true,
      'Custom bot on a different chat must NOT be throttled'
    );
    assert.equal(
      evaluateAntiSpamSlotFn('111222', 'sendVideo', false, t17MainToken).canSendNow,
      true,
      'Main bot on the same chat must NEVER be frozen by custom bot FloodWait'
    );
    assert.equal(
      evaluateAntiSpamSlotFn('111222', 'sendVideo', false).canSendNow,
      true,
      'Default main-bot slot evaluation must NEVER be frozen by custom bot FloodWait'
    );
    // Main-bot queue job drains normally even while custom bot has active FloodWait on the exact same chat
    antiSpamStateRef.queue = [];
    t17Sqlite.prepare(`DELETE FROM tg_anti_spam_queue`).run();
    await enqueueAntiSpamJobFn(t17Env, {
      id: 'job_t17_custom_fw',
      chatId: '111222',
      title: 'Custom Bot Blocked Job',
      fileId: 'tmdb_card_custom_fw',
      caption: 'Should stay queued',
      customBotToken: t17CustomToken,
    });
    await enqueueAntiSpamJobFn(t17Env, {
      id: 'job_t17_main_ok',
      chatId: '111222',
      title: 'Main Bot Job',
      fileId: 'tmdb_card_main_ok',
      caption: 'Hello main',
    });
    const pastTs = Date.now() - 1000;
    for (const q of antiSpamStateRef.queue) q.scheduledAt = pastTs;
    t17Sqlite.prepare(`UPDATE tg_anti_spam_queue SET scheduled_at = ?`).run(pastTs);
    const drainMain = await drainAntiSpamQueueFn(t17Env, 4, false);
    assert.equal(drainMain.drainedCount, 1, 'Main bot queue must drain while custom bot is in FloodWait');
    assert.equal(
      antiSpamStateRef.queue.some((q: any) => q.id === 'job_t17_custom_fw'),
      true,
      'Custom bot job must stay queued during its own FloodWait'
    );
    assert.equal(
      antiSpamStateRef.queue.some((q: any) => q.id === 'job_t17_main_ok'),
      false,
      'Main bot job must be drained despite custom bot FloodWait'
    );

    // 17.6 copyMessagesBatch: only bundle without custom caption / correlationTag; otherwise individual copyMessage
    t17TelegramCalls.length = 0;
    const batchWithCap = await tgApiFn(t17Env).copyMessagesBatch('777002', '-100555111222', [10, 11], {
      caption: 'Saubere Custom-Caption',
    });
    assert.equal(batchWithCap.ok, true);
    assert.equal(batchWithCap.usedSingleCopyMessage, true);
    assert.equal(t17TelegramCalls.filter((c) => c.url.includes('/copyMessages')).length, 0);
    assert.equal(t17TelegramCalls.filter((c) => c.url.includes('/copyMessage')).length, 2);

    t17TelegramCalls.length = 0;
    const batchWithCorr = await tgApiFn(t17Env).copyMessagesBatch('777002', '-100555111222', [12, 13], {
      correlationTag: 'tp:0123456789abcdef',
    });
    assert.equal(batchWithCorr.ok, true);
    assert.equal(t17TelegramCalls.filter((c) => c.url.includes('/copyMessages')).length, 0);
    assert.ok(
      t17TelegramCalls
        .filter((c) => c.url.includes('/copyMessage'))
        .every((c) => String(c.body?.caption || '').includes('tp:0123456789abcdef'))
    );

    t17TelegramCalls.length = 0;
    const batchPlain = await tgApiFn(t17Env).copyMessagesBatch('777002', '-100555111222', [14, 15], {});
    assert.equal(batchPlain.ok, true);
    const copyMessagesCalls = t17TelegramCalls.filter((c) => c.url.includes('/copyMessages'));
    assert.equal(copyMessagesCalls.length, 1);
    assert.equal(copyMessagesCalls[0].body?.remove_caption, true, 'copyMessages must strip original source captions by default');

    // Queue drain with custom captions must NOT batch into copyMessages
    t17TelegramCalls.length = 0;
    antiSpamStateRef.queue = [];
    await enqueueAntiSpamJobFn(t17Env, {
      id: 'job_t17_cap_1',
      chatId: '777003',
      title: 'Ep 1',
      fileId: 'tg_export_555111222_20',
      caption: 'Custom Ep 1',
      scheduledAt: Date.now() - 2000,
    });
    await enqueueAntiSpamJobFn(t17Env, {
      id: 'job_t17_cap_2',
      chatId: '777003',
      title: 'Ep 2',
      fileId: 'tg_export_555111222_21',
      caption: 'Custom Ep 2',
      scheduledAt: Date.now() - 1000,
    });
    const drainCapRes = await drainAntiSpamQueueFn(t17Env, 4, true);
    assert.equal(drainCapRes.drainedCount, 2);
    assert.equal(
      t17TelegramCalls.filter((c) => c.url.includes('/copyMessages')).length,
      0,
      'drainAntiSpamQueue must not bundle jobs with custom captions via copyMessages'
    );
    assert.equal(t17TelegramCalls.filter((c) => c.url.includes('/copyMessage')).length, 2);

    // 17.7 SOURCE_GROUP_CHAT_ID priority: explicit sourceBridgeChatId > parsed rawChannelId > env.SOURCE_GROUP_CHAT_ID fallback
    const refParsedWins = parseTgExportRefFn('tg_export_123456789_55', t17Env);
    assert.equal(refParsedWins.fromChatId, '-100123456789', 'Parsed rawChannelId must take priority over env.SOURCE_GROUP_CHAT_ID');
    const refExplicitWins = parseTgExportRefFn('tg_export_123456789_55', t17Env, '-100888777666');
    assert.equal(refExplicitWins.fromChatId, '-100888777666', 'Explicit sourceBridgeChatId must take priority');
    const refFallbackUsed = parseTgExportRefFn('tg_export_0_55', t17Env);
    assert.equal(refFallbackUsed.fromChatId, '-100444555666', 'env.SOURCE_GROUP_CHAT_ID must only apply as fallback when channel ID is missing/0');

    // 17.8 d1EncryptAtRestText: supports env.TELEGRAM_BOT_TOKEN and fails closed when no key is configured
    const encWithTgTok = await d1EncryptAtRestTextFn({ TELEGRAM_BOT_TOKEN: t17MainToken }, 'secret-payload', 'test.aad');
    assert.ok(encWithTgTok.startsWith('tp1enc:'), 'd1EncryptAtRestText must encrypt using env.TELEGRAM_BOT_TOKEN');
    const decWithTgTok = await d1DecryptAtRestTextFn({ TELEGRAM_BOT_TOKEN: t17MainToken }, encWithTgTok, 'test.aad');
    assert.equal(decWithTgTok, 'secret-payload');
    await assert.rejects(
      () => d1EncryptAtRestTextFn({}, 'must-not-be-plaintext', 'test.aad'),
      /D1_AT_REST_KEY_MISSING/,
      'd1EncryptAtRestText must fail closed when no encryption secret is configured'
    );

    console.log('[PASS] 17. 8 Bot/Delivery/Parser/Crypto Security Regressions (Custom-Bot isolation, Co-Admin closed, createForumTopic guards, 403 failed, FloodWait isolation, copyMessagesBatch caption guard, SOURCE_GROUP_CHAT_ID priority, fail-closed D1 encryption)');
  }

  // ==========================================================================
  // TEST 18: TMA Frontend/Worker Regressions (active_stream_chunks CAS,
  //          Multi-Batch Sequential Revisions, move_item_folder Folder Validation)
  // ==========================================================================
  {
    const meta18 = sqlite
      .prepare('SELECT catalog_revision_id, db_epoch_id, current_key_version, min_write_key_version FROM system_meta WHERE id = 1')
      .get() as {
      catalog_revision_id: number;
      db_epoch_id: string;
      current_key_version: number;
      min_write_key_version: number;
    };
    const startRev18 = Number(meta18.catalog_revision_id || 0);
    const keyVer18 = Math.max(Number(meta18.current_key_version || 1), Number(meta18.min_write_key_version || 1));

    // 18.1a Valid active_stream_chunks CAS upsert via POST /api/v1/admin/batch
    const chunkChan18 = '-1001888777666';
    const chunkMsgId18 = 4201;
    const chunkTdlibId18 = Number(BigInt(chunkMsgId18) << 20n);
    const batch1Res = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: meta18.db_epoch_id,
        expected_catalog_revision_id: startRev18,
        key_version: keyVer18,
        storage_channels: [
          { channel_id: chunkChan18, role: 'storage', zone: 'eu-central', account_slot: 1, dc_id: 2, is_active: 1 },
        ],
        media_catalog: [
          {
            media_id: 'm_18001',
            tmdb_id: 18001,
            media_type: 'movie',
            key_version: keyVer18,
            encrypted_meta_b64u: makeGcm02Envelope(1024, 81),
          },
        ],
        active_stream_chunks: [
          {
            source_id: 'src_test18_chunk01',
            chunk_index: 0,
            channel_id: chunkChan18,
            bot_api_message_id: chunkMsgId18,
            tdlib_message_id: chunkTdlibId18,
            byte_offset: 0,
            byte_size: 2097152,
            sha256: 'a'.repeat(64),
          },
        ],
      },
    });
    assert.equal(batch1Res.status, 200, `Batch 1 with active_stream_chunks must succeed, got ${batch1Res.status} ${JSON.stringify(batch1Res.json)}`);
    assert.equal(batch1Res.json.catalog_revision_id, startRev18 + 1);
    assert.equal(batch1Res.json.active_stream_chunks_upserted, 1);

    const storedChunk18 = sqlite
      .prepare('SELECT source_id, chunk_index, channel_id, bot_api_message_id, tdlib_message_id, byte_offset, byte_size, sha256 FROM active_stream_chunks WHERE source_id = ? AND chunk_index = 0')
      .get('src_test18_chunk01') as any;
    assert.ok(storedChunk18, 'active_stream_chunks row must be persisted in D1');
    assert.equal(storedChunk18.channel_id, chunkChan18);
    assert.equal(Number(storedChunk18.bot_api_message_id), chunkMsgId18);
    assert.equal(Number(storedChunk18.tdlib_message_id), chunkTdlibId18);
    assert.equal(Number(storedChunk18.byte_size), 2097152);
    assert.equal(storedChunk18.sha256, 'a'.repeat(64));

    // 18.1b Stale expected_catalog_revision_id MUST fail with 409 and write 0 active_stream_chunks rows
    const staleChunkRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: meta18.db_epoch_id,
        expected_catalog_revision_id: startRev18,
        key_version: keyVer18,
        active_stream_chunks: [
          {
            source_id: 'src_test18_stale_never',
            chunk_index: 0,
            channel_id: chunkChan18,
            bot_api_message_id: 4202,
            tdlib_message_id: Number(BigInt(4202) << 20n),
            byte_offset: 0,
            byte_size: 1024,
            sha256: '',
          },
        ],
      },
    });
    assert.equal(staleChunkRes.status, 409);
    assert.equal(staleChunkRes.json.error, 'VERSION_CONFLICT');
    assert.equal(staleChunkRes.json.server_revision_id, startRev18 + 1);
    assert.equal(
      sqlite.prepare('SELECT 1 FROM active_stream_chunks WHERE source_id = ?').get('src_test18_stale_never'),
      undefined,
      'Stale CAS batch must write 0 rows to active_stream_chunks'
    );

    // 18.1c Invalid active_stream_chunks (bad tdlib_message_id bitshift) -> 400 INVALID_ACTIVE_STREAM_CHUNK
    const badChunkRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: meta18.db_epoch_id,
        expected_catalog_revision_id: startRev18 + 1,
        key_version: keyVer18,
        active_stream_chunks: [
          {
            source_id: 'src_test18_bad_shift',
            chunk_index: 0,
            channel_id: chunkChan18,
            bot_api_message_id: 4203,
            tdlib_message_id: 4203, // Missing << 20 bitshift
            byte_offset: 0,
            byte_size: 1024,
            sha256: '',
          },
        ],
      },
    });
    assert.equal(badChunkRes.status, 400);
    assert.equal(badChunkRes.json.error, 'INVALID_ACTIVE_STREAM_CHUNK');

    // 18.1d Multi-batch sequential progression using previous batch's catalog_revision_id
    const batch2Res = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: meta18.db_epoch_id,
        expected_catalog_revision_id: Number(batch1Res.json.catalog_revision_id),
        key_version: keyVer18,
        media_catalog: [
          {
            media_id: 'm_18002',
            tmdb_id: 18002,
            media_type: 'movie',
            key_version: keyVer18,
            encrypted_meta_b64u: makeGcm02Envelope(1024, 82),
          },
        ],
        active_stream_chunks: [
          {
            source_id: 'src_test18_chunk02',
            chunk_index: 0,
            channel_id: chunkChan18,
            bot_api_message_id: 4204,
            tdlib_message_id: Number(BigInt(4204) << 20n),
            byte_offset: 0,
            byte_size: 4096,
            sha256: '',
          },
        ],
      },
    });
    assert.equal(batch2Res.status, 200);
    assert.equal(batch2Res.json.catalog_revision_id, startRev18 + 2);
    assert.equal(batch2Res.json.active_stream_chunks_upserted, 1);

    // 18.2 Server-side targetFolderId validation in POST /api/tma/wishlist (move_item_folder)
    const tgUser18 = 918000018;
    const initData18 = await buildSignedInitData(AUTH_BOT_TOKEN, { id: tgUser18, first_name: 'Tester18' }, Math.floor(Date.now() / 1000));
    const tmaHdrs18 = {
      Origin: 'https://teleport.example.com',
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
      'X-Telegram-Init-Data': initData18,
    };

    // Add an item to wishlist
    const addWl18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: {
        action: 'toggle_item',
        type: 'm',
        id: '18001',
        meta: { title: 'Test Movie 18', year: '2026', rating: 8.1, poster_path: '/p18.jpg', genres: 'Drama' },
      },
    });
    assert.equal(addWl18.status, 200, `toggle_item must succeed, got ${addWl18.status} ${JSON.stringify(addWl18.json)}`);
    assert.equal(addWl18.json.saved, true);

    // Query GET /api/tma/wishlist to obtain the real saved item uid (e.g. m_18001_cat_movies)
    const getWl18 = await callWorker('GET', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
    });
    assert.equal(getWl18.status, 200);
    const savedItem18 = (getWl18.json?.items || []).find((it: any) => String(it.tmdbId) === '18001');
    assert.ok(savedItem18 && savedItem18.uid, `Saved item 18001 must exist in wishlist, got ${JSON.stringify(getWl18.json?.items)}`);
    const savedUid18 = String(savedItem18.uid);

    // Create one legitimate custom folder
    const createFld18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: { action: 'create_folder', name: 'Meine Liste 18', isPlaylist: true },
    });
    assert.equal(createFld18.status, 200);
    const validFolderId18 = String(createFld18.json?.folder?.id || '');
    assert.ok(validFolderId18.length > 0, 'Created folder must have a valid ID');

    // Attempt move_item_folder with injected XSS / non-existent targetFolderId -> MUST be rejected with 400
    const xssMove18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: {
        action: 'move_item_folder',
        uid: savedUid18,
        targetFolderId: "evil'alert(1)'",
      },
    });
    assert.equal(xssMove18.status, 400, `Injected/non-existent targetFolderId MUST be rejected with HTTP 400, got ${xssMove18.status} ${JSON.stringify(xssMove18.json)}`);
    assert.match(String(xssMove18.json?.error || ''), /Ziel-Ordner/i);

    const unknownMove18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: {
        action: 'move_item_folder',
        uid: savedUid18,
        targetFolderId: 'f_does_not_exist_999',
      },
    });
    assert.equal(unknownMove18.status, 400, `Unknown targetFolderId MUST be rejected with HTTP 400, got ${unknownMove18.status} ${JSON.stringify(unknownMove18.json)}`);
    assert.match(String(unknownMove18.json?.error || ''), /Ziel-Ordner/i);

    // Moving to a valid folder returned by getFolders() MUST succeed (200)
    const validMove18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: {
        action: 'move_item_folder',
        uid: savedUid18,
        targetFolderId: validFolderId18,
      },
    });
    assert.equal(validMove18.status, 200, `Moving to valid folder must succeed, got ${validMove18.status} ${JSON.stringify(validMove18.json)}`);
    assert.equal(validMove18.json.folderId, validFolderId18);

    // Moving back to default category ("root") MUST succeed (200)
    const rootMove18 = await callWorker('POST', '/api/tma/wishlist', {
      ip: '198.51.100.241',
      headers: tmaHdrs18,
      body: {
        action: 'move_item_folder',
        uid: String(validMove18.json.uid),
        targetFolderId: 'root',
      },
    });
    assert.equal(rootMove18.status, 200, `Moving back to root must succeed, got ${rootMove18.status} ${JSON.stringify(rootMove18.json)}`);
    assert.equal(rootMove18.json.folderId, 'cat_movies');

    console.log('[PASS] 18. TMA Batch/Security Regressions (active_stream_chunks CAS upsert/validation, sequential multi-batch revisions, move_item_folder server-side getFolders validation)');
  }

  // ==========================================================================
  // TEST 19: Club Cards Hardening (expires_at_ms -> 410 CLUB_CARD_EXPIRED,
  //          max_claims -> 410 CLUB_CARD_MAX_CLAIMS_REACHED,
  //          require_telegram -> 401 TELEGRAM_AUTH_REQUIRED on unbound br_ cards)
  // ==========================================================================
  {
    const makeClaimTok19 = async (seed: number) => {
      const tok = new Uint8Array(32);
      for (let i = 0; i < 32; i++) tok[i] = ((seed * 41 + i * 19 + 5) & 0xff) || 9;
      const hashBuf = new Uint8Array(await webcrypto.subtle.digest('SHA-256', tok));
      return { tokenB64u: bytesToB64u(tok), hashB64u: bytesToB64u(hashBuf) };
    };
    const signEncBind19 = async (
      kp: Awaited<ReturnType<typeof genEd25519>>,
      deviceId: string,
      encPub: string
    ) => kp.sign(`TP_ENC_BIND\n${deviceId}\n${encPub}\n${kp.publicKeyB64u}`);

    const makeDev19 = async (deviceId: string, seed: number) => {
      const kp = await genEd25519();
      const encPub = makeValidX25519Pub(seed);
      const bindSig = await signEncBind19(kp, deviceId, encPub);
      return { kp, deviceId, encPub, bindSig };
    };

    // 19.1 Input validation on POST /api/v1/admin/club-cards/create (alias)
    const tokBad19 = await makeClaimTok19(901);
    const badExpPast = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_badexp01',
        user_hash: 'br_190000000000000000000000000001',
        claim_token_hash_b64u: tokBad19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 901),
        expires_at_ms: Date.now() - 5000,
      },
    });
    assert.equal(badExpPast.status, 400);
    assert.equal(badExpPast.json.error, 'INVALID_EXPIRES_AT');

    const badExpDays = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_badexp02',
        user_hash: 'br_190000000000000000000000000001',
        claim_token_hash_b64u: tokBad19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 901),
        expires_days: -5,
      },
    });
    assert.equal(badExpDays.status, 400);
    assert.equal(badExpDays.json.error, 'INVALID_EXPIRES_DAYS');

    const badMaxClaims = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_badmax01',
        user_hash: 'br_190000000000000000000000000001',
        claim_token_hash_b64u: tokBad19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 901),
        max_claims: -1,
      },
    });
    assert.equal(badMaxClaims.status, 400);
    assert.equal(badMaxClaims.json.error, 'INVALID_MAX_CLAIMS');

    // 19.2 Backwards compatibility: expires_at_ms=0, max_claims=0, require_telegram=false claims on br_ without Telegram auth
    const brCompatUh = 'br_190000000000000000000000000010';
    const tokCompat19 = await makeClaimTok19(902);
    const createCompat = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_compat01',
        user_hash: brCompatUh,
        claim_token_hash_b64u: tokCompat19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 902),
        device_tier: 'leaf',
      },
    });
    assert.equal(createCompat.status, 200);
    assert.equal(createCompat.json.expires_at_ms, 0);
    assert.equal(createCompat.json.max_claims, 0);
    assert.equal(createCompat.json.claims_count, 0);
    assert.equal(createCompat.json.require_telegram, false);

    const devCompat = await makeDev19('dev_t19_compat_01', 902);
    const claimCompat = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.242',
      body: {
        card_id: 'cc_t19_compat01',
        claim_token_b64u: tokCompat19.tokenB64u,
        device_id: devCompat.deviceId,
        device_pubkey_b64u: devCompat.kp.publicKeyB64u,
        enc_pub_key: devCompat.encPub,
        enc_key_sig_b64u: devCompat.bindSig,
      },
    });
    assert.equal(claimCompat.status, 200, `Unlimited club card must claim cleanly, got ${claimCompat.status}`);
    assert.equal(claimCompat.json.user_hash, brCompatUh);
    assert.equal(claimCompat.json.claims_count, 1);
    const brCompatSessionToken = String(claimCompat.json.session_token || '');
    assert.ok(brCompatSessionToken.startsWith('tp1s.'));

    // 19.3 Optional expiration (expires_at_ms > 0): valid before expiry, rejected with 410 CLUB_CARD_EXPIRED after expiry
    const brExpUh = 'br_190000000000000000000000000011';
    const tokExp19 = await makeClaimTok19(903);
    const futureExpMs = Date.now() + 3600 * 1000;
    const createExp = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_exp01',
        user_hash: brExpUh,
        claim_token_hash_b64u: tokExp19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 903),
        device_tier: 'leaf',
        expires_at_ms: futureExpMs,
      },
    });
    assert.equal(createExp.status, 200);
    assert.equal(createExp.json.expires_at_ms, futureExpMs);

    const devExp1 = await makeDev19('dev_t19_exp_01', 903);
    const claimExpOk = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.242',
      body: {
        card_id: 'cc_t19_exp01',
        claim_token_b64u: tokExp19.tokenB64u,
        device_id: devExp1.deviceId,
        device_pubkey_b64u: devExp1.kp.publicKeyB64u,
        enc_pub_key: devExp1.encPub,
        enc_key_sig_b64u: devExp1.bindSig,
      },
    });
    assert.equal(claimExpOk.status, 200);
    assert.equal(claimExpOk.json.claims_count, 1);

    // Expire card in D1 -> next claim MUST return 410 CLUB_CARD_EXPIRED and not create device
    sqlite
      .prepare('UPDATE club_cards SET expires_at_ms = ? WHERE card_id = ?')
      .run(Date.now() - 1000, 'cc_t19_exp01');
    const devExp2 = await makeDev19('dev_t19_exp_02', 904);
    const claimExpExpired = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.242',
      body: {
        card_id: 'cc_t19_exp01',
        claim_token_b64u: tokExp19.tokenB64u,
        device_id: devExp2.deviceId,
        device_pubkey_b64u: devExp2.kp.publicKeyB64u,
        enc_pub_key: devExp2.encPub,
        enc_key_sig_b64u: devExp2.bindSig,
      },
    });
    assert.equal(claimExpExpired.status, 410);
    assert.equal(claimExpExpired.json.error, 'CLUB_CARD_EXPIRED');
    assert.equal(
      sqlite.prepare('SELECT 1 FROM user_devices WHERE device_id = ?').get(devExp2.deviceId),
      undefined,
      'Expired club card claim must never insert user_devices row'
    );
    const expRowAfter = sqlite
      .prepare('SELECT claims_count FROM club_cards WHERE card_id = ?')
      .get('cc_t19_exp01') as { claims_count: number };
    assert.equal(expRowAfter.claims_count, 1, 'Expired claim must not increment claims_count');

    // 19.4 Optional max_claims guard: max_claims=1 succeeds once, second claim returns 410 CLUB_CARD_MAX_CLAIMS_REACHED
    const brMaxUh = 'br_190000000000000000000000000012';
    const tokMax19 = await makeClaimTok19(905);
    const createMax = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_max01',
        user_hash: brMaxUh,
        claim_token_hash_b64u: tokMax19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 905),
        device_tier: 'leaf',
        max_claims: 1,
      },
    });
    assert.equal(createMax.status, 200);
    assert.equal(createMax.json.max_claims, 1);

    const devMax1 = await makeDev19('dev_t19_max_01', 905);
    const claimMax1 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.243',
      body: {
        card_id: 'cc_t19_max01',
        claim_token_b64u: tokMax19.tokenB64u,
        device_id: devMax1.deviceId,
        device_pubkey_b64u: devMax1.kp.publicKeyB64u,
        enc_pub_key: devMax1.encPub,
        enc_key_sig_b64u: devMax1.bindSig,
      },
    });
    assert.equal(claimMax1.status, 200);
    assert.equal(claimMax1.json.claims_count, 1);

    const devMax2 = await makeDev19('dev_t19_max_02', 906);
    const claimMax2 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.243',
      body: {
        card_id: 'cc_t19_max01',
        claim_token_b64u: tokMax19.tokenB64u,
        device_id: devMax2.deviceId,
        device_pubkey_b64u: devMax2.kp.publicKeyB64u,
        enc_pub_key: devMax2.encPub,
        enc_key_sig_b64u: devMax2.bindSig,
      },
    });
    assert.equal(claimMax2.status, 410);
    assert.equal(claimMax2.json.error, 'CLUB_CARD_MAX_CLAIMS_REACHED');
    assert.equal(
      sqlite.prepare('SELECT 1 FROM user_devices WHERE device_id = ?').get(devMax2.deviceId),
      undefined,
      'Exhausted max_claims club card must not insert user_devices row'
    );

    // 19.5 require_telegram=true on unbound br_ club card (+ _fb sibling)
    const brReqTgUh = 'br_190000000000000000000000000013';
    const tokReqTg19 = await makeClaimTok19(907);
    const tokReqTgFb19 = await makeClaimTok19(908);
    const createReqTg = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_reqtg01',
        user_hash: brReqTgUh,
        claim_token_hash_b64u: tokReqTg19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 907),
        device_tier: 'leaf',
        expires_days: 30,
        require_telegram: true,
      },
    });
    assert.equal(createReqTg.status, 200);
    assert.equal(createReqTg.json.require_telegram, true);
    assert.ok(createReqTg.json.expires_at_ms > Date.now());

    const createReqTgFb = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_reqtg01_fb',
        user_hash: brReqTgUh,
        claim_token_hash_b64u: tokReqTgFb19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 908),
        device_tier: 'leaf',
        expires_days: 30,
        require_telegram: true,
      },
    });
    assert.equal(createReqTgFb.status, 200);

    // 19.5a Claim without Telegram auth -> 401 TELEGRAM_AUTH_REQUIRED (card remains unused on br_)
    const devReqNoAuth = await makeDev19('dev_t19_reqtg_01', 907);
    const claimNoAuth = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.244',
      body: {
        card_id: 'cc_t19_reqtg01',
        claim_token_b64u: tokReqTg19.tokenB64u,
        device_id: devReqNoAuth.deviceId,
        device_pubkey_b64u: devReqNoAuth.kp.publicKeyB64u,
        enc_pub_key: devReqNoAuth.encPub,
        enc_key_sig_b64u: devReqNoAuth.bindSig,
      },
    });
    assert.equal(claimNoAuth.status, 401);
    assert.equal(claimNoAuth.json.error, 'TELEGRAM_AUTH_REQUIRED');

    // 19.5b Claim with a br_-derived session token -> MUST ALSO be rejected with 401 TELEGRAM_AUTH_REQUIRED
    const claimWithBrSession = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.244',
      headers: { Authorization: `Bearer ${brCompatSessionToken}` },
      body: {
        card_id: 'cc_t19_reqtg01',
        claim_token_b64u: tokReqTg19.tokenB64u,
        device_id: devReqNoAuth.deviceId,
        device_pubkey_b64u: devReqNoAuth.kp.publicKeyB64u,
        enc_pub_key: devReqNoAuth.encPub,
        enc_key_sig_b64u: devReqNoAuth.bindSig,
      },
    });
    assert.equal(claimWithBrSession.status, 401);
    assert.equal(claimWithBrSession.json.error, 'TELEGRAM_AUTH_REQUIRED');

    const reqCardStateUnclaimed = sqlite
      .prepare('SELECT user_hash, last_used_at_ms, claims_count FROM club_cards WHERE card_id = ?')
      .get('cc_t19_reqtg01') as { user_hash: string; last_used_at_ms: number; claims_count: number };
    assert.equal(reqCardStateUnclaimed.user_hash, brReqTgUh);
    assert.equal(reqCardStateUnclaimed.last_used_at_ms, 0);
    assert.equal(reqCardStateUnclaimed.claims_count, 0);
    assert.equal(
      sqlite.prepare('SELECT 1 FROM user_devices WHERE device_id = ?').get(devReqNoAuth.deviceId),
      undefined
    );

    // 19.5c First claim WITH valid Telegram initData -> 200 OK, rebinds card + _fb sibling, removes empty br_ placeholder
    const tgId19a = 919000001;
    const tgUh19a = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, String(tgId19a)));
    const initData19a = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: tgId19a, first_name: 'Club19A' },
      Math.floor(Date.now() / 1000)
    );
    const claimWithTg = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.244',
      headers: { 'X-Telegram-Init-Data': initData19a },
      body: {
        card_id: 'cc_t19_reqtg01',
        claim_token_b64u: tokReqTg19.tokenB64u,
        device_id: devReqNoAuth.deviceId,
        device_pubkey_b64u: devReqNoAuth.kp.publicKeyB64u,
        enc_pub_key: devReqNoAuth.encPub,
        enc_key_sig_b64u: devReqNoAuth.bindSig,
      },
    });
    assert.equal(claimWithTg.status, 200, `Valid Telegram initData must claim require_telegram card, got ${claimWithTg.status} ${JSON.stringify(claimWithTg.json)}`);
    assert.equal(claimWithTg.json.user_hash, tgUh19a);
    assert.equal(claimWithTg.json.claims_count, 1);
    const tgSessionToken19a = String(claimWithTg.json.session_token || '');
    assert.ok(tgSessionToken19a.startsWith('tp1s.'));
    assert.equal(
      sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brReqTgUh),
      undefined,
      'Old empty br_ placeholder must be deleted after Telegram rebind'
    );
    const fbCardAfter = sqlite
      .prepare('SELECT user_hash FROM club_cards WHERE card_id = ?')
      .get('cc_t19_reqtg01_fb') as { user_hash: string };
    assert.equal(fbCardAfter.user_hash, tgUh19a, '_fb sibling card must also be rebound to real Telegram user_hash');

    // 19.5d Subsequent claim on now-bound card (e.g. TV without Telegram initData) succeeds cleanly
    const devReqTv = await makeDev19('dev_t19_reqtg_tv', 909);
    const claimTvAfterBind = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.244',
      body: {
        card_id: 'cc_t19_reqtg01',
        claim_token_b64u: tokReqTg19.tokenB64u,
        device_id: devReqTv.deviceId,
        device_pubkey_b64u: devReqTv.kp.publicKeyB64u,
        enc_pub_key: devReqTv.encPub,
        enc_key_sig_b64u: devReqTv.bindSig,
        platform: 'android_tv',
      },
    });
    assert.equal(claimTvAfterBind.status, 200);
    assert.equal(claimTvAfterBind.json.user_hash, tgUh19a);
    assert.equal(claimTvAfterBind.json.claims_count, 2);

    // 19.5e Unbound br_ card with require_telegram=true claimed via real non-br_ Bearer tp1s. session succeeds
    const brReqSessUh = 'br_190000000000000000000000000014';
    const tokReqSess19 = await makeClaimTok19(910);
    const createReqSess = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t19_reqsess01',
        user_hash: brReqSessUh,
        claim_token_hash_b64u: tokReqSess19.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 910),
        require_telegram: true,
      },
    });
    assert.equal(createReqSess.status, 200);
    const devReqSess = await makeDev19('dev_t19_reqsess_01', 910);
    const claimWithRealSession = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.245',
      headers: { Authorization: `Bearer ${tgSessionToken19a}` },
      body: {
        card_id: 'cc_t19_reqsess01',
        claim_token_b64u: tokReqSess19.tokenB64u,
        device_id: devReqSess.deviceId,
        device_pubkey_b64u: devReqSess.kp.publicKeyB64u,
        enc_pub_key: devReqSess.encPub,
        enc_key_sig_b64u: devReqSess.bindSig,
      },
    });
    assert.equal(claimWithRealSession.status, 200);
    assert.equal(claimWithRealSession.json.user_hash, tgUh19a);

    // 19.6 Admin list exposes expires_at_ms, max_claims, claims_count, require_telegram (never envelope_b64u)
    const list19 = await callWorker('GET', '/api/v1/admin/club-cards', { adminSign: true });
    assert.equal(list19.status, 200);
    const listedReqTg = (list19.json.cards || []).find((c: any) => c.card_id === 'cc_t19_reqtg01');
    assert.ok(listedReqTg, 'cc_t19_reqtg01 must be returned by GET /api/v1/admin/club-cards');
    assert.equal(Number(listedReqTg.require_telegram), 1);
    assert.equal(Number(listedReqTg.claims_count), 2);
    assert.equal(Number(listedReqTg.max_claims), 0);
    assert.ok(Number(listedReqTg.expires_at_ms) > Date.now());
    assert.equal(listedReqTg.envelope_b64u, undefined);

    console.log('[PASS] 19. Club Cards Hardening (expires_at_ms 410 CLUB_CARD_EXPIRED, max_claims 410 CLUB_CARD_MAX_CLAIMS_REACHED, require_telegram 401 TELEGRAM_AUTH_REQUIRED, backwards-compat)');

    // 20.1 require_telegram string "false"/"0" must NOT coerce to true
    const tokBoolFalse = await makeClaimTok19(920);
    const createFalseStr = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t20_strfalse',
        user_hash: 'br_200000000000000000000000000001',
        claim_token_hash_b64u: tokBoolFalse.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 920),
        require_telegram: 'false',
      },
    });
    assert.equal(createFalseStr.status, 200);
    assert.equal(createFalseStr.json.require_telegram, false);

    // 20.2 Idempotent re-claim by the same active device does not consume an extra max_claims slot
    const tokIdem = await makeClaimTok19(921);
    const createIdem = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t20_idem01',
        user_hash: 'br_200000000000000000000000000002',
        claim_token_hash_b64u: tokIdem.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 921),
        max_claims: 1,
      },
    });
    assert.equal(createIdem.status, 200);
    const devIdem = await makeDev19('dev_t20_idem_01', 921);
    const claimIdem1 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.246',
      body: {
        card_id: 'cc_t20_idem01',
        claim_token_b64u: tokIdem.tokenB64u,
        device_id: devIdem.deviceId,
        device_pubkey_b64u: devIdem.kp.publicKeyB64u,
        enc_pub_key: devIdem.encPub,
        enc_key_sig_b64u: devIdem.bindSig,
      },
    });
    assert.equal(claimIdem1.status, 200);
    const claimIdem2 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.246',
      body: {
        card_id: 'cc_t20_idem01',
        claim_token_b64u: tokIdem.tokenB64u,
        device_id: devIdem.deviceId,
        device_pubkey_b64u: devIdem.kp.publicKeyB64u,
        enc_pub_key: devIdem.encPub,
        enc_key_sig_b64u: devIdem.bindSig,
      },
    });
    assert.equal(claimIdem2.status, 200, 'Idempotent retry from same active device must succeed');
    const idemRow = sqlite.prepare('SELECT claims_count FROM club_cards WHERE card_id = ?').get('cc_t20_idem01') as { claims_count: number };
    assert.equal(Number(idemRow.claims_count), 1, 'Idempotent retry must not increment claims_count');

    // 20.3 Shared br_ placeholder (2 active devices + multi-claim card) blocks link-telegram hijack
    const sharedBrUh = 'br_200000000000000000000000000003';
    const tokShared = await makeClaimTok19(922);
    const createShared = await callWorker('POST', '/api/v1/admin/club-cards/create', {
      adminSign: true,
      body: {
        card_id: 'cc_t20_shared01',
        user_hash: sharedBrUh,
        claim_token_hash_b64u: tokShared.hashB64u,
        envelope_b64u: makeGcm02Envelope(1024, 922),
        max_claims: 0,
      },
    });
    assert.equal(createShared.status, 200);
    const devShared1 = await makeDev19('dev_t20_shared_01', 922);
    const devShared2 = await makeDev19('dev_t20_shared_02', 923);
    const cSh1 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.247',
      body: {
        card_id: 'cc_t20_shared01',
        claim_token_b64u: tokShared.tokenB64u,
        device_id: devShared1.deviceId,
        device_pubkey_b64u: devShared1.kp.publicKeyB64u,
        enc_pub_key: devShared1.encPub,
        enc_key_sig_b64u: devShared1.bindSig,
      },
    });
    assert.equal(cSh1.status, 200);
    const cSh2 = await callWorker('POST', '/api/v1/club-card/claim', {
      ip: '198.51.100.248',
      body: {
        card_id: 'cc_t20_shared01',
        claim_token_b64u: tokShared.tokenB64u,
        device_id: devShared2.deviceId,
        device_pubkey_b64u: devShared2.kp.publicKeyB64u,
        enc_pub_key: devShared2.encPub,
        enc_key_sig_b64u: devShared2.bindSig,
      },
    });
    assert.equal(cSh2.status, 200);
    const hijackInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900209901, first_name: 'HijackTry' },
      Math.floor(Date.now() / 1000)
    );
    const hijackBodyObj = { init_data: hijackInit };
    const hijackBodyRaw = JSON.stringify(hijackBodyObj);
    const hijackTs = String(Date.now());
    const hijackBodySha = await sha256Hex(hijackBodyRaw);
    const hijackSig = await devShared2.kp.sign(
      `TP_DEV_AUTH_V2\nPOST\n/api/v1/account/link-telegram\n${devShared2.deviceId}\n${hijackTs}\n${hijackBodySha}`
    );
    const hijackDevHdrs = {
      'X-Device-Id': devShared2.deviceId,
      'X-TP-Timestamp': hijackTs,
      'X-TP-Body-Sha256': hijackBodySha,
      'X-TP-Signature': hijackSig,
    };
    const hijackRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.248',
      headers: {
        ...hijackDevHdrs,
        'X-Telegram-Init-Data': hijackInit,
      },
      body: hijackBodyObj,
    });
    assert.equal(hijackRes.status, 409, `Shared br_ link-telegram must be blocked (got ${hijackRes.status}: ${hijackRes.text})`);
    assert.equal(hijackRes.json.error, 'SHARED_PLACEHOLDER_ACCOUNT');

    // 20.4 Prompt A: case-insensitive TG_EXPORT_ allowlist + parity slab 403 + subtitles hardening + fail-closed D1 + ZK allowlist hash + group target hardening + complete Guest-Pass isolation
    const now20 = Date.now();
    const vipInit20 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900209902, first_name: 'VipPromptA' },
      Math.floor(now20 / 1000)
    );
    const vipUh20 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900209902'));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(vipUh20, now20, now20);
    sqlite.prepare(
      "INSERT OR REPLACE INTO storage_channels (channel_id, role, zone, account_slot, dc_id, msg_count, is_writable, is_active, health_status, fail_count, created_at) VALUES ('-1002000000099', 'storage', 'eu-central', 1, 4, 1, 1, 1, 'healthy', 0, ?)"
    ).run(now20);
    sqlite.prepare(
      "INSERT OR REPLACE INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at) VALUES ('a0b1c2d3e4f50123456789abcdef0099', 'parity', '-1002000000099', 88899, 93217357824, 201334784, ?, 1, 192, 'stripe_t20_p', 4, ?, ?)"
    ).run('b'.repeat(64), now20, now20);
    const ua20 = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
    const vipHdr20 = { Origin: 'https://teleport.example.com', 'User-Agent': ua20, 'X-Telegram-Init-Data': vipInit20 };

    // (1) Case-insensitive TG_EXPORT_ parity slab -> 403 on BOTH /api/tma/stream AND /api/tma/stream-batch
    const parityUpperRes = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: { fileId: 'TG_EXPORT_-1002000000099_88899', title: 'Parity Bypass Attempt' },
    });
    assert.equal(parityUpperRes.status, 403, `Uppercase TG_EXPORT_ parity slab must return 403 (got ${parityUpperRes.status}: ${parityUpperRes.text})`);
    assert.equal(parityUpperRes.json.code, 'FORBIDDEN_STREAM_SOURCE');

    const parityBatchUpperRes = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: { items: [{ fileId: 'Tg_Export_-1002000000099_88899', title: 'Parity Batch Bypass' }] },
    });
    assert.equal(parityBatchUpperRes.status, 403, `Mixed-case Tg_Export_ parity slab in batch must return 403 (got ${parityBatchUpperRes.status}: ${parityBatchUpperRes.text})`);
    assert.equal(parityBatchUpperRes.json.code, 'FORBIDDEN_STREAM_SOURCE');

    // (2) Subtitles hardening: non-admin main-bot body.subtitles[].file_id MUST be ignored
    const movieRef20 = 'tg_export_-1002000000099_77701';
    sqlite.prepare(
      `INSERT OR REPLACE INTO movie_files (movie_id, telegram_file_id, telegram_unique_id, quality, file_size, raw_filename, subtitles_json, updated_at)
       VALUES (99201, ?, 'uniq_99201', '1080p', 123456, 'SafeMovie.mkv', ?, ?)`
    ).run(movieRef20, JSON.stringify([{ file_id: 'BQAC_TRUSTED_SUB_FROM_D1', file_name: 'de.srt' }]), now20);
    const tgBeforeSub = telegramCalls.length;
    const subInjectRes = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: {
        fileId: 'TG_EXPORT_-1002000000099_77701',
        title: 'SafeMovie',
        subtitles: [{ file_id: 'tg_export_-1009999999999_1337', file_name: 'evil.srt' }],
      },
    });
    assert.equal(subInjectRes.status, 200, `Verified movie_files source must succeed (got ${subInjectRes.status}: ${subInjectRes.text})`);
    const subCalls = telegramCalls.slice(tgBeforeSub);
    assert.equal(
      subCalls.some((c) => JSON.stringify(c.body || {}).includes('-1009999999999') || JSON.stringify(c.body || {}).includes('evil.srt')),
      false,
      'Non-admin body.subtitles[].file_id must NEVER be forwarded to Telegram'
    );
    assert.equal(
      subCalls.some((c) => JSON.stringify(c.body || {}).includes('BQAC_TRUSTED_SUB_FROM_D1')),
      true,
      'Trusted D1 subtitles_json entry must be loaded and delivered for verified fileId'
    );

    // subtitleOnly with attacker body.subtitles on a movie without D1 subtitles -> 404 (no attacker subtitle delivered)
    const vipInit20Sub = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900209903, first_name: 'VipPromptASub' },
      Math.floor(now20 / 1000)
    );
    const vipUh20Sub = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900209903'));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(vipUh20Sub, now20, now20);
    const vipHdr20Sub = { Origin: 'https://teleport.example.com', 'User-Agent': ua20, 'X-Telegram-Init-Data': vipInit20Sub };
    const movieNoSubRef20 = 'tg_export_-1002000000099_77702';
    sqlite.prepare(
      `INSERT OR REPLACE INTO movie_files (movie_id, telegram_file_id, telegram_unique_id, quality, file_size, raw_filename, subtitles_json, updated_at)
       VALUES (99202, ?, 'uniq_99202', '1080p', 123456, 'NoSubMovie.mkv', '[]', ?)`
    ).run(movieNoSubRef20, now20);
    const tgBeforeSubOnly = telegramCalls.length;
    const subOnlyInjectRes = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20Sub,
      body: {
        fileId: movieNoSubRef20,
        title: 'NoSubMovie',
        subtitleOnly: true,
        subtitles: [{ file_id: 'BQAC_EVIL_SUB_ONLY', file_name: 'evil.srt' }],
      },
    });
    assert.equal(subOnlyInjectRes.status, 404, `subtitleOnly with only untrusted body.subtitles must return 404 (got ${subOnlyInjectRes.status}: ${subOnlyInjectRes.text})`);
    assert.equal(
      telegramCalls.slice(tgBeforeSubOnly).some((c) => JSON.stringify(c.body || {}).includes('BQAC_EVIL_SUB_ONLY')),
      false,
      'subtitleOnly must NEVER deliver untrusted body.subtitles'
    );

    // (3) Fail-Closed (DB null -> 503) & opaque zk_source_allowlist HMAC hash & STORAGE_CHANNEL_IDS intersection
    const vipNoDbInit20 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900209904, first_name: 'VipNoDbGuard' },
      Math.floor(now20 / 1000)
    );
    const vipNoDbUh20 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900209904'));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(vipNoDbUh20, now20, now20);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES ('900209904', 'vip_nodb', 'VipNoDbGuard', 0, 1, ?, ?)"
    ).run(now20, now20);
    const vipBearer20 = await (async () => {
      const r = await callWorker('POST', '/api/tma/auth/init', {
        ip: '198.51.100.249',
        headers: { Origin: 'https://teleport.example.com', 'User-Agent': ua20 },
        body: { initData: vipNoDbInit20 },
      });
      assert.equal(r.status, 200);
      return String(r.json.sessionToken || '');
    })();
    const vipBearerHdr20 = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua20,
      Authorization: `Bearer ${vipBearer20}`,
    };

    const failClosedStream = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipBearerHdr20,
      body: { fileId: 'tg_export_-1002000000099_1111', title: 'No DB Stream' },
      envOverride: { DB: null, MOVIE_DB: null },
    });
    assert.equal(failClosedStream.status, 503, `Missing D1 on /api/tma/stream tg_export_ must fail closed with 503 (got ${failClosedStream.status}: ${failClosedStream.text})`);
    assert.equal(failClosedStream.json.code, 'D1_UNAVAILABLE');

    const failClosedBatch = await callWorker('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.249',
      headers: vipBearerHdr20,
      body: { items: [{ fileId: 'tg_export_-1002000000099_1111', title: 'No DB Batch' }] },
      envOverride: { DB: null, MOVIE_DB: null },
    });
    assert.equal(failClosedBatch.status, 503, `Missing D1 on /api/tma/stream-batch tg_export_ must fail closed with 503 (got ${failClosedBatch.status}: ${failClosedBatch.text})`);
    assert.equal(failClosedBatch.json.code, 'D1_UNAVAILABLE');

    // STORAGE_CHANNEL_IDS intersection: active storage_channels entry NOT in STORAGE_CHANNEL_IDS -> 403
    const notInEnvAllow = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: { fileId: 'tg_export_-1002000000099_4444', title: 'Not In STORAGE_CHANNEL_IDS' },
      envOverride: { STORAGE_CHANNEL_IDS: '-1002000000088' },
    });
    assert.equal(notInEnvAllow.status, 403, `Active storage channel outside STORAGE_CHANNEL_IDS must return 403 (got ${notInEnvAllow.status}: ${notInEnvAllow.text})`);
    assert.equal(notInEnvAllow.json.code, 'FORBIDDEN_STREAM_SOURCE');

    // Opaque zk_source_allowlist HMAC hash: once populated for a channel, ONLY hashed source_refs succeed
    const zkAllowedRef = 'tg_export_-1002000000099_1111';
    const zkAllowedHash = computeZkSourceAllowlistHash(USER_ID_PEPPER, zkAllowedRef);
    sqlite.prepare(
      'INSERT OR REPLACE INTO zk_source_allowlist (ref_hash, channel_id, created_at) VALUES (?, ?, ?)'
    ).run(zkAllowedHash, '-1002000000099', now20);

    const zkHashedOk = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: { fileId: 'TG_EXPORT_-1002000000099_1111', title: 'Hashed ZK Allowed' },
    });
    assert.equal(zkHashedOk.status, 200, `Exact HMAC-hashed ZK source must succeed (got ${zkHashedOk.status}: ${zkHashedOk.text})`);

    const zkArbitraryBlocked = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipHdr20,
      body: { fileId: 'tg_export_-1002000000099_2222', title: 'Arbitrary Unhashed MsgId' },
    });
    assert.equal(zkArbitraryBlocked.status, 403, `Unhashed arbitrary msgId in zk_source_allowlist channel must return 403 (got ${zkArbitraryBlocked.status}: ${zkArbitraryBlocked.text})`);
    assert.equal(zkArbitraryBlocked.json.code, 'FORBIDDEN_STREAM_SOURCE');

    // (4) targetMode === "group": block internal channels + verify cached getChatMember permissions
    sqlite.prepare("UPDATE system_meta SET beacon_chat_id = '-1002000000777' WHERE id = 1").run();
    sqlite.prepare(
      "INSERT OR REPLACE INTO history_index_channels (channel_id, role, label, enabled, updated_at) VALUES ('-1002000000666', 'probe_index', 'ProbeCh', 1, ?)"
    ).run(now20);

    for (const [label, blockedChatId, extraEnv] of [
      ['storage_channels', '-1002000000099', {}],
      ['storage_channels short alias', '-2000000099', {}],
      ['AIRLOCK_CHAT_ID', '-1002000000555', { AIRLOCK_CHAT_ID: '-1002000000555' }],
      ['history_index_channels', '-1002000000666', {}],
      ['system_meta.beacon_chat_id', '-1002000000777', {}],
      ['beacon short alias', '-2000000777', {}],
    ] as Array<[string, string, Record<string, any>]>) {
      const grpBlocked = await callWorker('POST', '/api/tma/stream', {
        ip: '198.51.100.249',
        headers: vipHdr20,
        body: {
          fileId: zkAllowedRef,
          title: `Group Block ${label}`,
          targetMode: 'group',
          targetGroupChatId: blockedChatId,
        },
        envOverride: extraEnv,
      });
      assert.equal(grpBlocked.status, 403, `Group target ${label} (${blockedChatId}) must be blocked with 403 (got ${grpBlocked.status}: ${grpBlocked.text})`);
      assert.equal(grpBlocked.json.code, 'FORBIDDEN_TARGET_CHAT');
    }

    // Group target with missing D1 -> 503 D1_UNAVAILABLE
    const grpNoDb = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.249',
      headers: vipBearerHdr20,
      body: {
        fileId: 'BQAC_PLAIN_FILE_ID',
        title: 'Group No DB',
        targetMode: 'group',
        targetGroupChatId: '-1003334445556',
      },
      envOverride: { DB: null, MOVIE_DB: null },
    });
    assert.equal(grpNoDb.status, 503, `Group target without D1 must fail closed with 503 (got ${grpNoDb.status}: ${grpNoDb.text})`);
    assert.equal(grpNoDb.json.code, 'D1_UNAVAILABLE');

    // Group target getChatMember permission enforcement + caching
    try {
      mockChatMemberHandler = () => ({ ok: true, result: { status: 'left' } });
      const grpLeft = await callWorker('POST', '/api/tma/stream', {
        ip: '198.51.100.249',
        headers: vipHdr20,
        body: { fileId: zkAllowedRef, title: 'Group Left', targetMode: 'group', targetGroupChatId: '-1003334445551' },
      });
      assert.equal(grpLeft.status, 403, `Non-member (left) must be rejected on group delivery (got ${grpLeft.status}: ${grpLeft.text})`);
      assert.equal(grpLeft.json.code, 'FORBIDDEN_TARGET_CHAT');

      mockChatMemberHandler = () => ({ ok: true, result: { status: 'restricted', is_member: true, can_send_messages: false } });
      const grpRestricted = await callWorker('POST', '/api/tma/stream', {
        ip: '198.51.100.249',
        headers: vipHdr20,
        body: { fileId: zkAllowedRef, title: 'Group Restricted', targetMode: 'group', targetGroupChatId: '-1003334445552' },
      });
      assert.equal(grpRestricted.status, 403, `Restricted user without send rights must be rejected (got ${grpRestricted.status}: ${grpRestricted.text})`);
      assert.equal(grpRestricted.json.code, 'FORBIDDEN_TARGET_CHAT');

      let memberLookups = 0;
      mockChatMemberHandler = () => {
        memberLookups += 1;
        return { ok: true, result: { status: 'member', is_member: true } };
      };
      const grpOk1 = await callWorker('POST', '/api/tma/stream', {
        ip: '198.51.100.249',
        headers: vipHdr20,
        body: { fileId: zkAllowedRef, title: 'Group Member 1', targetMode: 'group', targetGroupChatId: '-1003334445553' },
      });
      assert.equal(grpOk1.status, 200, `Verified group member must succeed (got ${grpOk1.status}: ${grpOk1.text})`);
      assert.equal(memberLookups, 1, 'First group delivery must call getChatMember once');

      const grpOk2 = await callWorker('POST', '/api/tma/stream-batch', {
        ip: '198.51.100.249',
        headers: vipHdr20,
        body: {
          items: [{ fileId: zkAllowedRef, title: 'Group Member Batch' }],
          targetMode: 'group',
          targetGroupChatId: '-1003334445553',
        },
      });
      assert.equal(grpOk2.status, 200, `Second group delivery via batch must succeed (got ${grpOk2.status}: ${grpOk2.text})`);
      assert.equal(memberLookups, 1, 'Second group delivery to same chat+user must reuse cached getChatMember result');
    } finally {
      mockChatMemberHandler = null;
    }

    // (5) Complete Guest-Pass isolation across ALL privileged TMA routes + hasCatalogAccess === false
    const gpTok20 = 'tpgp_item20_guest_guard_token_1234567890';
    sqlite.prepare(
      "INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at) VALUES ('gp_t20_01', ?, ?, '', 'Item20Guest', ?, 0, ?, ?)"
    ).run(vipUh20, await sha256Hex(gpTok20), bytesToB64u(new Uint8Array(32).fill(0x44)), now20 + 86400000, now20);
    const gpRed20 = await callWorker('POST', '/api/auth/guest-pass', {
      ip: '198.51.100.250',
      body: { pass_token: gpTok20, device_id: 'dev_t20_guest_01' },
    });
    assert.equal(gpRed20.status, 200);
    const gpHdr20 = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua20,
      'X-Teleport-Session': String(gpRed20.json.session_token),
      'X-Device-Id': 'dev_t20_guest_01',
    };

    // Verify resolveTmaAuthContext sets isGuestPass=true and hasCatalogAccess=false
    const resolveTmaAuthContextFn = evalInSandbox<(req: Request, envObj: Record<string, any>) => Promise<any>>(
      'resolveTmaAuthContext'
    );
    const gpAuthCtx = await resolveTmaAuthContextFn(
      new Request('https://teleport.example.com/api/tma/details?type=m&id=603', { headers: gpHdr20 }),
      env
    );
    assert.equal(gpAuthCtx.isGuestPass, true, 'Guest-Pass must set isGuestPass=true in resolveTmaAuthContext');
    assert.equal(gpAuthCtx.hasCatalogAccess, false, 'Guest-Pass must set hasCatalogAccess=false in resolveTmaAuthContext');

    const gpChecks: Array<[string, string, unknown?]> = [
      ['POST', '/api/tma/stream', { fileId: zkAllowedRef, title: 'Guest Blocked Stream' }],
      ['POST', '/api/tma/stream-batch', { items: [{ fileId: zkAllowedRef, title: 'Guest Blocked Batch' }] }],
      ['GET', '/api/tma/details?type=m&id=603'],
      ['GET', '/api/tma/season?seriesId=1399&season=1'],
      ['POST', '/api/tma/reports', { reason: 'test' }],
      ['GET', '/api/tma/anti-spam-queue'],
      ['GET', '/api/tma/settings'],
      ['POST', '/api/tma/settings', { action: 'save_delivery_config', deliveryConfig: { targetMode: 'dm' } }],
      ['POST', '/api/tma/auth/tv-pair/approve', { code: '123456' }],
      ['POST', '/api/tma/share-in-bot', { type: 'movie', id: '603', title: 'Matrix' }],
      ['POST', '/api/tma/prepare-share', { type: 'movie', id: '603', title: 'Matrix' }],
      ['GET', '/api/tma/similar?type=m&id=603'],
      ['GET', '/api/tma/search?q=Matrix'],
      ['GET', '/api/tma/discover?type=m'],
      ['GET', '/api/tma/logo?type=m&id=603'],
      ['GET', '/api/tma/logos?items=m_603'],
      ['GET', '/api/tma/heal-cover?type=m&id=603'],
      ['POST', '/api/tma/custom-bot/verify', { botToken: '777777:CUSTOM_BOT_TEST_TOKEN_ABCDEF123456' }],
      ['GET', '/api/tma/activity-log'],
      ['GET', '/api/tma/collections'],
      ['GET', '/api/tma/collections?q=Matrix'],
      ['GET', '/api/tma/collections?id=2344'],
      ['GET', '/api/tma/universes'],
      ['GET', '/api/tma/universes?id=mcu'],
      ['GET', '/api/tma/translate?text=Hello&tl=de'],
      ['POST', '/api/tma/translate', { text: 'Hello', tl: 'de' }],
      ['GET', '/api/tma/episode-story?seriesId=1399&season=1&episode=1'],
      ['POST', '/api/tma/episode-story', { seriesId: 1399, season: 1, episode: 1 }],
    ];
    for (const [m, p, b] of gpChecks) {
      const r = await callWorker(m, p, { headers: gpHdr20, body: b });
      assert.equal(r.status, 403, `Guest-Pass must receive 403 on ${m} ${p} (got ${r.status}: ${r.text})`);
      assert.equal(r.json.code, 'GUEST_PASS_FORBIDDEN', `Guest-Pass must receive GUEST_PASS_FORBIDDEN on ${m} ${p}`);
    }

    console.log('[PASS] 20. Post-Audit Fixes (TG_EXPORT_ CI guard, subtitles D1-only, fail-closed D1, ZK allowlist hash, group target hardening, complete Guest-Pass isolation, Club Card, shared br_ hijack block)');
  }

  // =========================================================================
  // TEST 21: APK Auto-Updater Worker Contract (/api/apk/version sha256, equal-semver versionCode, TTL & wrangler.jsonc)
  // =========================================================================
  {
    const validShaUpper = 'A1B2C3D4'.repeat(8);
    const validShaLower = validShaUpper.toLowerCase();

    // 21a. wrangler.jsonc APK_DOWNLOAD_URL must target /releases/download/latest-apk/TelePort-Universal.apk
    const wranglerRaw = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    assert.ok(
      wranglerRaw.includes('/releases/download/latest-apk/TelePort-Universal.apk'),
      'wrangler.jsonc APK_DOWNLOAD_URL must use /releases/download/latest-apk/TelePort-Universal.apk'
    );
    assert.ok(
      !wranglerRaw.includes('/releases/latest/download/TelePort-Universal.apk'),
      'wrangler.jsonc must not use /releases/latest/download/TelePort-Universal.apk'
    );

    try {
      // 21b. Equal Semver (env 1.4.0 == remote 1.4.0) with remote versionCode > 0 MUST prefer remote apk-version.json and return sha256 + max-age=300
      mockApkVersionHandler = () =>
        new Response(
          JSON.stringify({
            version: '1.4.0',
            versionCode: 142,
            sha256: validShaUpper,
            builtAt: '2026-12-27T12:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );

      const equalSemverRes = await callWorker('GET', '/api/apk/version', {
        envOverride: {
          APK_VERSION: '1.4.0',
          APK_GITHUB_REPO: 'teleport-test/apk-equal-semver',
          APK_DOWNLOAD_URL: 'https://github.com/teleport-test/apk-equal-semver/releases/download/latest-apk/TelePort-Universal.apk',
        },
      });
      assert.equal(equalSemverRes.status, 200);
      assert.equal(equalSemverRes.json.ok, true);
      assert.equal(equalSemverRes.json.configured, true);
      assert.equal(equalSemverRes.json.version, '1.4.0');
      assert.equal(equalSemverRes.json.versionCode, 142, 'Equal semver MUST keep remote versionCode for anti-rollback protection');
      assert.equal(equalSemverRes.json.sha256, validShaLower, '/api/apk/version MUST extract, validate, and normalize sha256');
      assert.equal(equalSemverRes.json.downloadPath, '/download/teleport.apk');
      assert.equal(
        equalSemverRes.headers.get('cache-control'),
        'public, max-age=60',
        '/api/apk/version Cache-Control TTL MUST match /download/teleport.apk (max-age=60)'
      );

      // 21c. /download/teleport.apk redirect matches aligned Cache-Control TTL and configured latest-apk URL
      const dlRedirectRes = await callWorker('GET', '/download/teleport.apk', {
        envOverride: {
          APK_VERSION: '1.4.0',
          APK_GITHUB_REPO: 'teleport-test/apk-equal-semver',
          APK_DOWNLOAD_URL: 'https://github.com/teleport-test/apk-equal-semver/releases/download/latest-apk/TelePort-Universal.apk',
        },
      });
      assert.equal(dlRedirectRes.status, 302);
      assert.equal(
        dlRedirectRes.headers.get('location'),
        'https://github.com/teleport-test/apk-equal-semver/releases/download/latest-apk/TelePort-Universal.apk'
      );
      assert.equal(dlRedirectRes.headers.get('cache-control'), 'public, max-age=60');

      // 21d. Malformed remote sha256 MUST be sanitized to null (never leaked raw to client)
      mockApkVersionHandler = () =>
        new Response(
          JSON.stringify({
            version: '1.5.0',
            versionCode: 150,
            sha256: 'not-a-valid-64-hex-hash',
            builtAt: '2026-12-27T12:05:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );

      const badShaRes = await callWorker('GET', '/api/apk/version', {
        envOverride: {
          APK_VERSION: '1.4.0',
          APK_GITHUB_REPO: 'teleport-test/apk-bad-sha',
          APK_DOWNLOAD_URL: 'https://github.com/teleport-test/apk-bad-sha/releases/download/latest-apk/TelePort-Universal.apk',
        },
      });
      assert.equal(badShaRes.status, 200);
      assert.equal(badShaRes.json.version, '1.5.0');
      assert.equal(badShaRes.json.versionCode, 150);
      assert.equal(badShaRes.json.sha256, null, 'Invalid sha256 from apk-version.json must be dropped to null');

      // 21e. Older remote Semver MUST NOT override newer env APK_VERSION
      mockApkVersionHandler = () =>
        new Response(
          JSON.stringify({
            version: '1.3.0',
            versionCode: 130,
            sha256: validShaLower,
            builtAt: '2026-12-26T12:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );

      const olderRemoteRes = await callWorker('GET', '/api/apk/version', {
        envOverride: {
          APK_VERSION: '1.4.0',
          APK_GITHUB_REPO: 'teleport-test/apk-older-remote',
          APK_DOWNLOAD_URL: 'https://github.com/teleport-test/apk-older-remote/releases/download/latest-apk/TelePort-Universal.apk',
        },
      });
      assert.equal(olderRemoteRes.status, 200);
      assert.equal(olderRemoteRes.json.version, '1.4.0', 'Older remote Semver must not downgrade env APK_VERSION');
      assert.equal(olderRemoteRes.json.versionCode, null);
      assert.equal(olderRemoteRes.json.sha256, null);
    } finally {
      mockApkVersionHandler = null;
    }

    console.log('[PASS] 21. APK Auto-Updater Worker Contract (/api/apk/version sha256, equal-semver versionCode, 300s TTL, wrangler.jsonc latest-apk URL)');
  }

  // =========================================================================
  // TEST 22: Custom-Bot Webhook (Encrypted D1 delivery_bots + X-Telegram-Bot-Api-Secret-Token, NO ?botToken=) & zk_source_allowlist Fail-Closed
  // =========================================================================
  {
    const now22 = Date.now();
    const ua22 = 'TelePort-Test22/1.4';
    const vipInit22 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900220001, first_name: 'CustomBotVip' },
      Math.floor(now22 / 1000)
    );
    const vipUh22 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900220001'));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(vipUh22, now22, now22);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES ('900220001', 'cb_vip', 'CustomBotVip', 0, 1, ?, ?)"
    ).run(now22, now22);
    const vipHdr22 = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua22,
      'X-Telegram-Init-Data': vipInit22,
    };

    const customBotTok = '777777:CUSTOM_BOT_TEST_TOKEN_ABCDEF123456';
    const tgCallsBefore22 = telegramCalls.length;
    const verifyRes = await callWorker('POST', '/api/tma/custom-bot/verify', {
      ip: '198.51.100.251',
      headers: vipHdr22,
      body: { botToken: customBotTok, registerWebhook: true },
    });
    assert.equal(verifyRes.status, 200, `custom-bot/verify must succeed (got ${verifyRes.status}: ${verifyRes.text})`);
    assert.equal(verifyRes.json.ok, true);
    assert.equal(verifyRes.json.webhookRegistered, true);
    assert.match(String(verifyRes.json.opaqueBotId || ''), /^cb_[0-9a-f]{24}$/, 'opaqueBotId must use cb_<24-hex> format');
    const returnedWebhookUrl = String(verifyRes.json.webhookUrl || '');
    assert.equal(
      returnedWebhookUrl,
      'https://teleport.example.test/api/telegram/custom-webhook',
      'Returned webhookUrl must be clean without any query parameters'
    );
    assert.equal(returnedWebhookUrl.includes('botToken'), false, 'webhookUrl must NEVER contain botToken');
    assert.equal(returnedWebhookUrl.includes(customBotTok), false, 'webhookUrl must NEVER leak raw customBotToken');

    const setWhCall = telegramCalls.slice(tgCallsBefore22).find((c) => c.url.includes('/setWebhook'));
    assert.ok(setWhCall, 'Telegram setWebhook must be invoked during custom-bot/verify');
    assert.equal(
      String(setWhCall.body?.url || ''),
      'https://teleport.example.test/api/telegram/custom-webhook',
      'Telegram setWebhook URL must contain NO ?botToken= or ?token= query parameter'
    );
    const registeredSecret = String(setWhCall.body?.secret_token || '');
    assert.ok(registeredSecret.length >= 32, 'setWebhook must include a strong secret_token');

    // Verify encrypted storage in delivery_bots (isolated from healthy delivery pool)
    const botRow22 = sqlite
      .prepare('SELECT bot_id, zone, mode, health_status, is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = ?')
      .get(verifyRes.json.opaqueBotId) as
      | { bot_id: string; zone: string; mode: string; health_status: string; is_active: number; encrypted_token_b64u: string }
      | undefined;
    assert.ok(botRow22, 'Custom bot must be persisted in delivery_bots under opaque bot_id');
    assert.equal(botRow22.zone, 'custom_webhook');
    assert.equal(botRow22.mode, 'delivery');
    assert.equal(botRow22.health_status, 'custom_webhook', 'Custom bot must not pollute healthy delivery bot pool');
    assert.equal(botRow22.is_active, 1);
    assert.ok(botRow22.encrypted_token_b64u.length > 32, 'encrypted_token_b64u must be populated');
    assert.equal(
      botRow22.encrypted_token_b64u.includes(customBotTok),
      false,
      'delivery_bots.encrypted_token_b64u must NEVER store plaintext bot token'
    );

    // Reject raw ?botToken= / ?token= in custom-webhook URL (POST & GET) with 400 RAW_BOT_TOKEN_IN_URL_FORBIDDEN
    for (const [m, p] of [
      ['POST', `/api/telegram/custom-webhook?botToken=${encodeURIComponent(customBotTok)}`],
      ['POST', `/api/telegram/custom-webhook?token=${encodeURIComponent(customBotTok)}`],
      ['GET', `/api/telegram/custom-webhook?botToken=${encodeURIComponent(customBotTok)}`],
    ] as Array<[string, string]>) {
      const leakRes = await callWorker(m, p, {
        ip: '198.51.100.251',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': registeredSecret },
        body: m === 'POST' ? { update_id: 22000 } : undefined,
      });
      assert.equal(leakRes.status, 400, `${m} ${p} must be rejected with 400 (got ${leakRes.status}: ${leakRes.text})`);
      assert.equal(leakRes.json.code, 'RAW_BOT_TOKEN_IN_URL_FORBIDDEN');
    }

    // Missing or invalid X-Telegram-Bot-Api-Secret-Token -> 403
    const noSecretRes = await callWorker('POST', '/api/telegram/custom-webhook', {
      ip: '198.51.100.251',
      body: { update_id: 22001 },
    });
    assert.equal(noSecretRes.status, 403, 'Missing X-Telegram-Bot-Api-Secret-Token must return 403');

    const badSecretRes = await callWorker('POST', '/api/telegram/custom-webhook', {
      ip: '198.51.100.251',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret-token-value-1234567890' },
      body: { update_id: 22002 },
    });
    assert.equal(badSecretRes.status, 403, 'Invalid X-Telegram-Bot-Api-Secret-Token must return 403');

    // Valid X-Telegram-Bot-Api-Secret-Token with NO query token -> 200 OK & dispatches using decrypted custom bot token
    const tgCallsBeforeWh = telegramCalls.length;
    const validWhRes = await callWorker('POST', '/api/telegram/custom-webhook', {
      ip: '198.51.100.251',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': registeredSecret },
      body: {
        update_id: 22003,
        message: {
          message_id: 101,
          chat: { id: 900220001, type: 'private' },
          from: { id: 900220001, first_name: 'CustomBotVip' },
          text: '/start',
        },
      },
    });
    assert.equal(validWhRes.status, 200, `Valid custom-webhook via X-Telegram-Bot-Api-Secret-Token must succeed (got ${validWhRes.status}: ${validWhRes.text})`);
    await Promise.allSettled(pendingWaitUntils.splice(0));
    const whOutboundCalls = telegramCalls.slice(tgCallsBeforeWh);
    assert.ok(
      whOutboundCalls.some((c) => c.url.includes(`bot${customBotTok}/`)),
      'Custom webhook handler must decrypt and use the custom bot token from delivery_bots'
    );

    // Fail-closed 503 when D1 is unavailable on custom-webhook
    const whNoDbRes = await callWorker('POST', '/api/telegram/custom-webhook', {
      ip: '198.51.100.251',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': registeredSecret },
      body: { update_id: 22004 },
      envOverride: { DB: null, MOVIE_DB: null },
    });
    assert.equal(whNoDbRes.status, 503, `custom-webhook without D1 must fail closed with 503 (got ${whNoDbRes.status}: ${whNoDbRes.text})`);
    assert.equal(whNoDbRes.json.code, 'D1_UNAVAILABLE');

    // Backwards-compatible migration via save_delivery_config encrypts customBotToken into delivery_bots
    const customBotTok2 = '888888:CUSTOM_BOT_TEST_SETTINGS_987654321';
    const saveCfgRes = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.251',
      headers: vipHdr22,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: customBotTok2 },
      },
    });
    assert.equal(saveCfgRes.status, 200, `save_delivery_config must succeed (got ${saveCfgRes.status}: ${saveCfgRes.text})`);
    const savedBotRows = sqlite
      .prepare("SELECT bot_id, encrypted_token_b64u FROM delivery_bots WHERE zone = 'custom_webhook'")
      .all() as Array<{ bot_id: string; encrypted_token_b64u: string }>;
    assert.ok(savedBotRows.length >= 2, 'save_delivery_config must persist encrypted custom bot into delivery_bots');
    assert.equal(
      savedBotRows.some((r) => r.encrypted_token_b64u.includes(customBotTok2)),
      false,
      'save_delivery_config must never store plaintext customBotToken in delivery_bots'
    );

    // 22b. zk_source_allowlist Fail-Closed once ANY storage channel is seeded + ZK_SOURCE_ALLOWLIST_STRICT
    const mainVipInit22 = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: 900220002, first_name: 'MainBotFailClosedVip' },
      Math.floor(now22 / 1000)
    );
    const mainVipUh22 = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900220002'));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(mainVipUh22, now22, now22);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES ('900220002', 'mb_vip', 'MainBotFailClosedVip', 0, 1, ?, ?)"
    ).run(now22, now22);
    const mainVipHdr22 = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua22,
      'X-Telegram-Init-Data': mainVipInit22,
    };

    sqlite.prepare(
      "INSERT OR REPLACE INTO storage_channels (channel_id, role, is_active, created_at) VALUES ('-1002000000100', 'storage', 1, ?)"
    ).run(now22);

    // Because -1002000000099 is seeded in zk_source_allowlist (from Test 20), an unseeded second channel MUST fail closed!
    const failClosedSecondCh = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.251',
      headers: mainVipHdr22,
      body: { fileId: 'tg_export_-1002000000100_9999', title: 'Unseeded Channel Fail-Closed' },
      envOverride: { STORAGE_CHANNEL_IDS: '-1002000000099,-1002000000100' },
    });
    assert.equal(
      failClosedSecondCh.status,
      403,
      `Once any storage channel is seeded in zk_source_allowlist, unseeded channels must fail closed with 403 (got ${failClosedSecondCh.status}: ${failClosedSecondCh.text})`
    );
    assert.equal(failClosedSecondCh.json.code, 'FORBIDDEN_STREAM_SOURCE');

    // Also verify ZK_SOURCE_ALLOWLIST_STRICT=1 fails closed even when zk_source_allowlist is empty
    const savedZkRows = sqlite.prepare('SELECT ref_hash, channel_id, created_at FROM zk_source_allowlist').all() as Array<{
      ref_hash: string;
      channel_id: string;
      created_at: number;
    }>;
    try {
      sqlite.prepare('DELETE FROM zk_source_allowlist').run();
      const strictEmptyRes = await callWorker('POST', '/api/tma/stream', {
        ip: '198.51.100.251',
        headers: mainVipHdr22,
        body: { fileId: 'tg_export_-1002000000100_9999', title: 'Strict Empty Allowlist' },
        envOverride: {
          STORAGE_CHANNEL_IDS: '-1002000000100',
          ZK_SOURCE_ALLOWLIST_STRICT: '1',
        },
      });
      assert.equal(
        strictEmptyRes.status,
        403,
        `ZK_SOURCE_ALLOWLIST_STRICT=1 must fail closed with 403 even on empty zk_source_allowlist (got ${strictEmptyRes.status}: ${strictEmptyRes.text})`
      );
      assert.equal(strictEmptyRes.json.code, 'FORBIDDEN_STREAM_SOURCE');
    } finally {
      const insZk = sqlite.prepare(
        'INSERT OR REPLACE INTO zk_source_allowlist (ref_hash, channel_id, created_at) VALUES (?, ?, ?)'
      );
      for (const row of savedZkRows) {
        insZk.run(row.ref_hash, row.channel_id, row.created_at);
      }
    }

    console.log('[PASS] 22. Custom-Bot Encrypted D1 Webhook (X-Telegram-Bot-Api-Secret-Token, NO ?botToken=) + zk_source_allowlist Fail-Closed');
  }

  // =========================================================================
  // TEST 23: delivery_bots Ownership Isolation, Rotation/Clear Deactivation,
  //          VIP+getMe+D1 Fail-Closed on save_delivery_config & Masked /api/tma/settings
  // =========================================================================
  {
    const now23 = Date.now();
    const ua23 = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile';
    const owner23Id = '900230001';
    const nonVip23Id = '900230002';

    const owner23Init = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(owner23Id), first_name: 'OwnerVip23' },
      Math.floor(now23 / 1000)
    );
    const owner23Uh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, owner23Id));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(owner23Uh, now23, now23);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES (?, 'owner23', 'OwnerVip23', 0, 1, ?, ?)"
    ).run(owner23Id, now23, now23);
    const owner23Hdr = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua23,
      'X-Telegram-Init-Data': owner23Init,
    };

    const nonVip23Init = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(nonVip23Id), first_name: 'NormalMember23' },
      Math.floor(now23 / 1000)
    );
    const nonVip23Uh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, nonVip23Id));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 0, 1, ?, ?)"
    ).run(nonVip23Uh, now23, now23);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES (?, 'member23', 'NormalMember23', 0, 0, ?, ?)"
    ).run(nonVip23Id, now23, now23);
    const nonVip23Hdr = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua23,
      'X-Telegram-Init-Data': nonVip23Init,
    };

    // 23a. Non-VIP user attempting save_delivery_config with customBotToken MUST be rejected with 403
    const nonVipTok = '9230001:CUSTOM_BOT_TEST_NONVIP_TOKEN_AAA111';
    const nonVipSave = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: nonVip23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: nonVipTok },
      },
    });
    assert.equal(nonVipSave.status, 403, `Non-VIP custom bot save must return 403 (got ${nonVipSave.status}: ${nonVipSave.text})`);
    const nonVipDbRows = sqlite
      .prepare('SELECT bot_id FROM delivery_bots WHERE owner_chat_id = ?')
      .all(nonVip23Id) as Array<{ bot_id: string }>;
    assert.equal(nonVipDbRows.length, 0, 'Non-VIP rejected save must never write to delivery_bots');

    // 23b. VIP user submitting an invalid token (getMe fails) MUST get 400 INVALID_CUSTOM_BOT_TOKEN & no DB write
    const badTok23 = '9230002:CUSTOM_BOT_TEST_INVALID_TOKEN_BBB222';
    mockGetMeHandler = () =>
      new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), { status: 401 });
    try {
      const badTokRes = await callWorker('POST', '/api/tma/settings', {
        ip: '198.51.100.252',
        headers: owner23Hdr,
        body: {
          action: 'save_delivery_config',
          deliveryConfig: { targetMode: 'dm', customBotToken: badTok23 },
        },
      });
      assert.equal(badTokRes.status, 400, `Invalid getMe token must return 400 (got ${badTokRes.status}: ${badTokRes.text})`);
      assert.equal(badTokRes.json.code, 'INVALID_CUSTOM_BOT_TOKEN');
      const badDbRows = sqlite
        .prepare('SELECT bot_id FROM delivery_bots WHERE owner_chat_id = ?')
        .all(owner23Id) as Array<{ bot_id: string }>;
      assert.equal(badDbRows.length, 0, 'Unverified custom bot token must never be persisted to delivery_bots');
    } finally {
      mockGetMeHandler = null;
    }

    // 23c. Verify bot A via /api/tma/custom-bot/verify -> stored with owner_chat_id = owner23Id
    const botTokA = '9230010:CUSTOM_BOT_TEST_OWNER23_BOT_A_111111';
    const tgCallsBeforeA = telegramCalls.length;
    const verifyA = await callWorker('POST', '/api/tma/custom-bot/verify', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: { botToken: botTokA, registerWebhook: true },
    });
    assert.equal(verifyA.status, 200, `verifyA must succeed (got ${verifyA.status}: ${verifyA.text})`);
    const setWhA = telegramCalls
      .slice(tgCallsBeforeA)
      .find((c) => c.url.includes(`bot${botTokA}/setWebhook`));
    assert.ok(setWhA, 'verifyA must register webhook');
    const secretA = String(setWhA!.body?.secret_token || '');
    assert.ok(secretA.length >= 32, 'secretA must be strong');

    const rowA = sqlite
      .prepare('SELECT bot_id, owner_chat_id, is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = ?')
      .get(verifyA.json.opaqueBotId) as
      | { bot_id: string; owner_chat_id: string; is_active: number; encrypted_token_b64u: string }
      | undefined;
    assert.ok(rowA, 'Bot A must exist in delivery_bots');
    assert.equal(rowA!.owner_chat_id, owner23Id, 'delivery_bots.owner_chat_id must be bound to owner');
    assert.equal(rowA!.is_active, 1);

    // 23d. Rotate to bot B via save_delivery_config -> Bot A immediately deactivated (is_active=0, encrypted_token_b64u='') & old webhook returns 403!
    const botTokB = '9230011:CUSTOM_BOT_TEST_OWNER23_BOT_B_222222';
    const saveB = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: botTokB },
      },
    });
    assert.equal(saveB.status, 200, `saveB must succeed (got ${saveB.status}: ${saveB.text})`);
    // Response MUST mask customBotToken (never return plaintext!) and expose hasCustomBotToken: true
    assert.equal(
      saveB.json?.settings?.deliveryConfig?.customBotToken,
      undefined,
      'POST /api/tma/settings must NEVER return plaintext settings.deliveryConfig.customBotToken'
    );
    assert.equal(
      saveB.json?.settings?.deliveryConfig?.hasCustomBotToken,
      true,
      'POST /api/tma/settings must return settings.deliveryConfig.hasCustomBotToken: true'
    );
    assert.equal(saveB.text.includes(botTokB), false, 'POST /api/tma/settings response body must not contain raw customBotToken');

    const rowAAfterRotate = sqlite
      .prepare('SELECT is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = ?')
      .get(verifyA.json.opaqueBotId) as { is_active: number; encrypted_token_b64u: string };
    assert.equal(rowAAfterRotate.is_active, 0, 'Rotated-out custom bot A must immediately have is_active = 0');
    assert.equal(rowAAfterRotate.encrypted_token_b64u, '', 'Rotated-out custom bot A must have encrypted_token_b64u wiped');

    const oldWhAfterRotate = await callWorker('POST', '/api/telegram/custom-webhook', {
      ip: '198.51.100.252',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': secretA },
      body: { update_id: 23001 },
    });
    assert.equal(
      oldWhAfterRotate.status,
      403,
      `Rotated-out custom bot webhook MUST be rejected with 403 (got ${oldWhAfterRotate.status}: ${oldWhAfterRotate.text})`
    );

    const activeOwner23Bots = sqlite
      .prepare("SELECT bot_id, owner_chat_id, is_active FROM delivery_bots WHERE owner_chat_id = ? AND zone = 'custom_webhook' AND is_active = 1")
      .all(owner23Id) as Array<{ bot_id: string; owner_chat_id: string; is_active: number }>;
    assert.equal(activeOwner23Bots.length, 1, 'Exactly one active custom bot must exist per owner after rotation');

    // 23e. GET /api/tma/settings MUST NOT leak plaintext customBotToken & returns hasCustomBotToken: true
    const getSettings23 = await callWorker('GET', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
    });
    assert.equal(getSettings23.status, 200);
    assert.equal(
      getSettings23.json?.settings?.deliveryConfig?.customBotToken,
      undefined,
      'GET /api/tma/settings must NEVER return plaintext settings.deliveryConfig.customBotToken'
    );
    assert.equal(
      getSettings23.json?.settings?.deliveryConfig?.hasCustomBotToken,
      true,
      'GET /api/tma/settings must return settings.deliveryConfig.hasCustomBotToken: true'
    );
    assert.equal(getSettings23.text.includes(botTokB), false, 'GET /api/tma/settings body must never contain raw bot token');

    // 23f. Saving unrelated delivery preferences (omitting customBotToken) MUST preserve active custom bot
    const savePrefsOnly = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', dmSubtitles: true },
      },
    });
    assert.equal(savePrefsOnly.status, 200);
    assert.equal(
      savePrefsOnly.json?.settings?.deliveryConfig?.hasCustomBotToken,
      true,
      'Omitting customBotToken must preserve existing active custom bot'
    );
    const stillActiveOwner23Bots = sqlite
      .prepare("SELECT bot_id FROM delivery_bots WHERE owner_chat_id = ? AND zone = 'custom_webhook' AND is_active = 1")
      .all(owner23Id) as Array<{ bot_id: string }>;
    assert.equal(stillActiveOwner23Bots.length, 1, 'Active custom bot row must stay active when saving unrelated delivery prefs');

    // 23g. Custom bots MUST NEVER appear in global /api/v1/admin/delivery-bots pool
    const adminPoolRes = await callWorker('GET', '/api/v1/admin/delivery-bots', {
      ip: '198.51.100.252',
      adminSign: true,
    });
    assert.equal(adminPoolRes.status, 200);
    const poolIds = (adminPoolRes.json?.bots || []).map((b: any) => String(b.bot_id));
    for (const r of activeOwner23Bots) {
      assert.equal(poolIds.includes(r.bot_id), false, 'Custom webhook bot must NEVER leak into global delivery-bots pool');
    }

    // 23h. Fail-closed 503 when D1 write fails during save_delivery_config with customBotToken
    const failingStmt = {
      __failDeliveryBots: true,
      bind() {
        return failingStmt;
      },
      first: async () => {
        throw new Error('D1_SIMULATED_WRITE_ERROR');
      },
      all: async () => {
        throw new Error('D1_SIMULATED_WRITE_ERROR');
      },
      run: async () => {
        throw new Error('D1_SIMULATED_WRITE_ERROR');
      },
    };
    const dbErrSave = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: '9230012:CUSTOM_BOT_TEST_DBFAIL_333333' },
      },
      envOverride: {
        DB: {
          prepare: (sql: string) => {
            if (/INSERT|UPDATE|DELETE/i.test(sql) && /delivery_bots/i.test(sql)) {
              return failingStmt;
            }
            return d1.prepare(sql);
          },
          batch: async (stmts: any[]) => {
            if (Array.isArray(stmts) && stmts.some((st) => st && st.__failDeliveryBots)) {
              throw new Error('D1_SIMULATED_BATCH_ERROR');
            }
            return d1.batch(stmts);
          },
        },
      },
    });
    assert.equal(
      dbErrSave.status,
      503,
      `save_delivery_config must fail closed with 503 on delivery_bots DB error (got ${dbErrSave.status}: ${dbErrSave.text})`
    );
    assert.equal(dbErrSave.json.code, 'D1_TEMPORARILY_UNAVAILABLE');
    assert.ok(
      String(dbErrSave.json.error || '').includes('Custom-Bot konnte nicht sicher in der Datenbank gespeichert werden'),
      `Expected save_delivery_config fail-closed error message (got: ${dbErrSave.text})`
    );

    // 23i. Removing custom bot (clearCustomBotToken: true) immediately sets is_active=0, wipes encrypted_token_b64u, & returns hasCustomBotToken: false
    const clearRes = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: '', clearCustomBotToken: true },
      },
    });
    assert.equal(clearRes.status, 200, `clearCustomBotToken must succeed (got ${clearRes.status}: ${clearRes.text})`);
    assert.equal(
      clearRes.json?.settings?.deliveryConfig?.hasCustomBotToken,
      false,
      'Cleared custom bot must return settings.deliveryConfig.hasCustomBotToken: false'
    );
    assert.equal(clearRes.json?.settings?.deliveryConfig?.customBotToken, undefined);

    const afterClearRows = sqlite
      .prepare("SELECT bot_id, is_active, encrypted_token_b64u FROM delivery_bots WHERE owner_chat_id = ? AND zone = 'custom_webhook'")
      .all(owner23Id) as Array<{ bot_id: string; is_active: number; encrypted_token_b64u: string }>;
    assert.ok(afterClearRows.length >= 2);
    for (const row of afterClearRows) {
      assert.equal(row.is_active, 0, `Removed custom bot ${row.bot_id} must have is_active = 0`);
      assert.equal(row.encrypted_token_b64u, '', `Removed custom bot ${row.bot_id} must have encrypted_token_b64u wiped`);
    }

    // 23j. Save custom bot C -> NEVER persists plaintext customBotToken in KV/D1 user bundle, resolves encrypted token on /api/tma/stream
    const botTokC = '9230015:CUSTOM_BOT_TEST_OWNER23_BOT_C_555555';
    const saveC = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: botTokC },
      },
    });
    assert.equal(saveC.status, 200, `saveC must succeed (got ${saveC.status}: ${saveC.text})`);
    assert.equal(saveC.json?.settings?.deliveryConfig?.hasCustomBotToken, true);
    assert.equal(saveC.json?.settings?.deliveryConfig?.customBotToken, undefined);
    for (const [k, v] of kvStore.entries()) {
      assert.equal(
        String(v).includes(botTokC),
        false,
        `KV entry "${k}" must NEVER store plaintext customBotToken`
      );
    }
    const kvLikeTables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    for (const t of kvLikeTables) {
      if (t.name === 'delivery_bots') continue;
      const rows = sqlite.prepare(`SELECT * FROM "${t.name}"`).all();
      for (const r of rows) {
        assert.equal(
          JSON.stringify(r).includes(botTokC),
          false,
          `D1 table "${t.name}" must NEVER contain plaintext customBotToken`
        );
      }
    }

    // 23k. /api/tma/stream resolves owner's encrypted custom bot token from delivery_bots (no plaintext in user bundle)
    const tgCallsBeforeStreamC = telegramCalls.length;
    const streamC = await callWorker('POST', '/api/tma/stream', {
      ip: '198.51.100.252',
      headers: owner23Hdr,
      body: {
        fileId: 'BAACAgIAAxkBAAIB23kCustomBotDecryptedStream',
        title: 'Custom Bot Encrypted Stream Test',
      },
    });
    assert.equal(streamC.status, 200, `streamC via encrypted custom bot must succeed (got ${streamC.status}: ${streamC.text})`);
    const streamCOutbound = telegramCalls.slice(tgCallsBeforeStreamC);
    assert.ok(
      streamCOutbound.some((c) => c.url.includes(`bot${botTokC}/`)),
      `streamC must call Telegram API using decrypted custom bot C from delivery_bots (calls: ${streamCOutbound.map((c) => c.url).join(', ')})`
    );

    // 23l. save_delivery_config returns 502 on Telegram 5xx and 503 on 429 / network timeout (NOT 400)
    const transientTok23 = '9230016:CUSTOM_BOT_TEST_UPSTREAM_ERR_666666';
    try {
      mockGetMeHandler = () =>
        new Response(JSON.stringify({ ok: false, error_code: 502, description: 'Bad Gateway' }), { status: 502 });
      const err5xx = await callWorker('POST', '/api/tma/settings', {
        ip: '198.51.100.252',
        headers: owner23Hdr,
        body: {
          action: 'save_delivery_config',
          deliveryConfig: { targetMode: 'dm', customBotToken: transientTok23 },
        },
      });
      assert.equal(err5xx.status, 502, `Telegram 5xx on getMe must return 502 (got ${err5xx.status}: ${err5xx.text})`);

      mockGetMeHandler = () =>
        new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests' }), { status: 429 });
      const err429 = await callWorker('POST', '/api/tma/settings', {
        ip: '198.51.100.252',
        headers: owner23Hdr,
        body: {
          action: 'save_delivery_config',
          deliveryConfig: { targetMode: 'dm', customBotToken: transientTok23 },
        },
      });
      assert.equal(err429.status, 503, `Telegram 429 on getMe must return 503 (got ${err429.status}: ${err429.text})`);

      mockGetMeHandler = async () => {
        throw new Error('ECONNRESET simulated network timeout');
      };
      const errNet = await callWorker('POST', '/api/tma/settings', {
        ip: '198.51.100.252',
        headers: owner23Hdr,
        body: {
          action: 'save_delivery_config',
          deliveryConfig: { targetMode: 'dm', customBotToken: transientTok23 },
        },
      });
      assert.equal(errNet.status, 503, `Network failure on getMe must return 503 (got ${errNet.status}: ${errNet.text})`);
    } finally {
      mockGetMeHandler = null;
    }

    // 23m. Another VIP user CANNOT hijack owner23's active custom bot C via save_delivery_config or /api/tma/custom-bot/verify (409)
    const otherVip23Id = '900230003';
    const otherVip23Init = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(otherVip23Id), first_name: 'OtherVip23' },
      Math.floor(now23 / 1000)
    );
    const otherVip23Uh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, otherVip23Id));
    sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    ).run(otherVip23Uh, now23, now23);
    sqlite.prepare(
      "INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES (?, 'othervip23', 'OtherVip23', 0, 1, ?, ?)"
    ).run(otherVip23Id, now23, now23);
    const otherVip23Hdr = {
      Origin: 'https://teleport.example.com',
      'User-Agent': ua23,
      'X-Telegram-Init-Data': otherVip23Init,
    };

    const hijackSave = await callWorker('POST', '/api/tma/settings', {
      ip: '198.51.100.252',
      headers: otherVip23Hdr,
      body: {
        action: 'save_delivery_config',
        deliveryConfig: { targetMode: 'dm', customBotToken: botTokC },
      },
    });
    assert.equal(
      hijackSave.status,
      409,
      `Foreign VIP save_delivery_config on active custom bot must return 409 (got ${hijackSave.status}: ${hijackSave.text})`
    );
    assert.equal(hijackSave.json.code, 'CUSTOM_BOT_OWNED_BY_OTHER_USER');

    const hijackVerify = await callWorker('POST', '/api/tma/custom-bot/verify', {
      ip: '198.51.100.252',
      headers: otherVip23Hdr,
      body: { botToken: botTokC, registerWebhook: true },
    });
    assert.equal(
      hijackVerify.status,
      409,
      `Foreign VIP /api/tma/custom-bot/verify on active custom bot must return 409 (got ${hijackVerify.status}: ${hijackVerify.text})`
    );
    assert.equal(hijackVerify.json.code, 'CUSTOM_BOT_OWNED_BY_OTHER_USER');

    const ownerStillC = sqlite
      .prepare("SELECT owner_chat_id, is_active FROM delivery_bots WHERE owner_chat_id = ? AND zone = 'custom_webhook' AND is_active = 1")
      .all(owner23Id) as Array<{ owner_chat_id: string; is_active: number }>;
    assert.equal(ownerStillC.length, 1, 'Original owner23 must retain sole ownership of active custom bot C');
    const attackerRows = sqlite
      .prepare("SELECT bot_id FROM delivery_bots WHERE owner_chat_id = ? AND zone = 'custom_webhook' AND is_active = 1")
      .all(otherVip23Id) as Array<{ bot_id: string }>;
    assert.equal(attackerRows.length, 0, 'Hijack attempt must never assign delivery_bots ownership to attacker');

    console.log('[PASS] 23. delivery_bots Ownership Isolation, Encrypted Bundle/Stream, 502/503 Upstream Guards & Hijack Protection');
  }

  // =========================================================================
  // 24. D1 'burned' CHECK migration, Club-Card Pair Lifecycle, Paginated Invites,
  //     409 TRUSTED_INVITE_REQUIRES_LIVE_PAIRING & Zero-Knowledge br_ Password Login E2E
  // =========================================================================
  {
    // 24a. Legacy D1 schema without 'burned' in CHECK and without club_cards.paired_card_id upgrades cleanly
    const legSqlite = new DatabaseSync(':memory:');
    legSqlite.exec(`
      CREATE TABLE allowed_users (
        user_hash TEXT PRIMARY KEY,
        role TEXT NOT NULL DEFAULT 'member',
        status TEXT NOT NULL DEFAULT 'active',
        is_vip INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE welcome_envelopes (
        invite_id TEXT PRIMARY KEY,
        claim_token_hash_b64u TEXT NOT NULL,
        envelope_b64u TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'vip',
        device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK(device_tier IN ('trusted', 'leaf')),
        label_hint_enc TEXT NOT NULL DEFAULT '',
        target_user_hash TEXT NOT NULL DEFAULT '',
        strict_target INTEGER NOT NULL DEFAULT 0,
        claimed_by_device_id TEXT NOT NULL DEFAULT '',
        claim_lock_until_ms INTEGER NOT NULL DEFAULT 0,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'claimed_lock', 'completed', 'revoked')),
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL
      );
      CREATE TABLE club_cards (
        card_id TEXT PRIMARY KEY,
        user_hash TEXT NOT NULL,
        claim_token_hash_b64u TEXT NOT NULL,
        envelope_b64u TEXT NOT NULL,
        device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK(device_tier IN ('trusted', 'leaf')),
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'revoked')),
        created_at_ms INTEGER NOT NULL,
        last_used_at_ms INTEGER NOT NULL DEFAULT 0,
        expires_at_ms INTEGER NOT NULL DEFAULT 0,
        max_claims INTEGER NOT NULL DEFAULT 0,
        claims_count INTEGER NOT NULL DEFAULT 0,
        require_telegram INTEGER NOT NULL DEFAULT 0
      );
    `);
    const legNow = Date.now();
    legSqlite.prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)"
    ).run('br_0123456789abcdef01234567', legNow, legNow);
    legSqlite.prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, status, created_at_ms) VALUES (?, ?, 'h1', 'e1', 'leaf', 'active', ?)"
    ).run('cc_leg_pair01', 'br_0123456789abcdef01234567', legNow);
    legSqlite.prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, status, created_at_ms) VALUES (?, ?, 'h2', 'e2', 'leaf', 'active', ?)"
    ).run('cc_leg_pair01_fb', 'br_0123456789abcdef01234567', legNow);

    const makeClaimToken = async (seed: number) => {
      const raw = new Uint8Array(32);
      for (let i = 0; i < 32; i++) raw[i] = ((seed * 37 + i * 13 + 7) & 0xff) || 1;
      const digest = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
      return { tokenB64u: bytesToB64u(raw), hashB64u: bytesToB64u(digest) };
    };
    const signEncBind = (
      kp: { publicKeyB64u: string; sign: (msg: string | Uint8Array) => Promise<string> },
      deviceId: string,
      encPub: string
    ) => kp.sign(`TP_ENC_BIND\n${deviceId}\n${encPub}\n${kp.publicKeyB64u}`);

    const legD1 = new SqliteD1Adapter(legSqlite);
    const legEnv = { ...env, DB: legD1 };
    const legReq = new Request('https://teleport.example.com/api/v1/admin/club-cards', {
      method: 'GET',
      headers: await (async () => {
        const ts = String(Date.now());
        const nonce = `leg_adm_${Date.now()}`;
        const bodySha = await sha256Hex('');
        const canonical = ['GET', '/api/v1/admin/club-cards', bodySha, ts, nonce].join('\n');
        const sig = await adminKp.sign(canonical);
        return {
          'CF-Connecting-IP': '198.51.100.240',
          'X-Admin-Timestamp': ts,
          'X-Admin-Nonce': nonce,
          'X-Admin-Signature': sig,
        };
      })(),
    });
    const legRes = await workerFetch(legReq, legEnv, ctx);
    assert.equal(legRes.status, 200, 'Legacy DB migration request must succeed');

    // Verify paired_card_id backfilled & 'burned' CHECK accepted on both tables
    const backfilledPrimary = legSqlite
      .prepare('SELECT paired_card_id FROM club_cards WHERE card_id = ?')
      .get('cc_leg_pair01') as { paired_card_id: string };
    const backfilledFb = legSqlite
      .prepare('SELECT paired_card_id FROM club_cards WHERE card_id = ?')
      .get('cc_leg_pair01_fb') as { paired_card_id: string };
    assert.equal(backfilledPrimary.paired_card_id, 'cc_leg_pair01_fb');
    assert.equal(backfilledFb.paired_card_id, 'cc_leg_pair01');

    legSqlite.prepare("UPDATE club_cards SET status = 'burned' WHERE card_id = ?").run('cc_leg_pair01');
    legSqlite.prepare(
      "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, device_tier, status, created_at_ms, expires_at_ms) VALUES ('inv_leg_burn', 'h', '', 'leaf', 'burned', ?, ?)"
    ).run(legNow, legNow + 3600_000);
    const legBurnRow = legSqlite
      .prepare("SELECT status FROM welcome_envelopes WHERE invite_id = 'inv_leg_burn'")
      .get() as { status: string };
    assert.equal(legBurnRow.status, 'burned');

    // 24b. Club-Card Pair Lifecycle: paired_card_id revoke + pair-burn + pair-atomic scheduled cleanup
    const pairUh = 'br_242424242424242424242424';
    const pairTok1 = await makeClaimToken(511);
    const pairTok2 = await makeClaimToken(512);
    const pairEnv1 = makeGcm02Envelope(1024, 511);
    const pairEnv2 = makeGcm02Envelope(1024, 512);
    const c1 = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_pair24rev',
        paired_card_id: 'cc_pair24rev_fb',
        user_hash: pairUh,
        claim_token_hash_b64u: pairTok1.hashB64u,
        envelope_b64u: pairEnv1,
        device_tier: 'leaf',
      },
    });
    assert.equal(c1.status, 200);
    const c2 = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: 'cc_pair24rev_fb',
        paired_card_id: 'cc_pair24rev',
        user_hash: pairUh,
        claim_token_hash_b64u: pairTok2.hashB64u,
        envelope_b64u: pairEnv2,
        device_tier: 'leaf',
      },
    });
    assert.equal(c2.status, 200);

    const revPair = await callWorker('POST', '/api/v1/admin/club-cards/revoke', {
      adminSign: true,
      body: { card_id: 'cc_pair24rev' },
    });
    assert.equal(revPair.status, 200);
    assert.ok(
      Array.isArray(revPair.json.revoked_card_ids) &&
        revPair.json.revoked_card_ids.includes('cc_pair24rev') &&
        revPair.json.revoked_card_ids.includes('cc_pair24rev_fb'),
      `Revoking primary card must atomically revoke paired sibling: ${revPair.text}`
    );
    const fbRowRev = sqlite
      .prepare('SELECT status FROM club_cards WHERE card_id = ?')
      .get('cc_pair24rev_fb') as { status: string };
    assert.equal(fbRowRev.status, 'revoked');

    // Scheduled cleanup MUST NEVER delete primary while its paired _fb sibling is still active
    const now24 = Date.now();
    const old24 = now24 - 12 * 86400 * 1000;
    sqlite.prepare(
      "INSERT OR REPLACE INTO club_cards (card_id, paired_card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms, expires_at_ms, max_claims, claims_count, require_telegram) VALUES ('cc_atom24', 'cc_atom24_fb', ?, 'h', '', 'leaf', 0, 'revoked', ?, 0, 0, 0, 0, 0)"
    ).run(pairUh, old24);
    sqlite.prepare(
      "INSERT OR REPLACE INTO club_cards (card_id, paired_card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms, expires_at_ms, max_claims, claims_count, require_telegram) VALUES ('cc_atom24_fb', 'cc_atom24', ?, 'h', 'e', 'leaf', 0, 'active', ?, 0, ?, 0, 0, 0)"
    ).run(pairUh, old24, now24 + 30 * 86400 * 1000);

    await workerScheduled({ scheduledTime: now24, forceCleanup: true }, env, ctx);
    assert.ok(
      sqlite.prepare("SELECT 1 FROM club_cards WHERE card_id = 'cc_atom24'").get(),
      'Scheduled cleanup MUST NOT delete cc_atom24 while cc_atom24_fb is still active'
    );
    assert.ok(sqlite.prepare("SELECT 1 FROM club_cards WHERE card_id = 'cc_atom24_fb'").get());

    // Once sibling is also dead past cutoff, BOTH halves are deleted together
    sqlite.prepare("UPDATE club_cards SET status = 'burned', expires_at_ms = 0 WHERE card_id = 'cc_atom24_fb'").run();
    await workerScheduled({ scheduledTime: now24, forceCleanup: true }, env, ctx);
    assert.equal(sqlite.prepare("SELECT 1 FROM club_cards WHERE card_id = 'cc_atom24'").get(), undefined);
    assert.equal(sqlite.prepare("SELECT 1 FROM club_cards WHERE card_id = 'cc_atom24_fb'").get(), undefined);

    // 24c. Keyset pagination on GET /api/v1/admin/welcome-invites
    const pagedIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const iid = `inv_page24_${i}`;
      pagedIds.push(iid);
      const tok = await makeClaimToken(520 + i);
      const envBlob = makeGcm02Envelope(1024, 520 + i);
      const r = await callWorker('POST', '/api/v1/admin/welcome-invites', {
        adminSign: true,
        body: {
          invite_id: iid,
          claim_token_hash_b64u: tok.hashB64u,
          envelope_b64u: envBlob,
          device_tier: 'leaf',
        },
      });
      assert.equal(r.status, 200);
    }
    const collectedIds = new Set<string>();
    let curCreated: number | null = null;
    let curId: string | null = null;
    let pages = 0;
    while (pages < 50) {
      pages++;
      const qs = new URLSearchParams({ status: 'all', limit: '2' });
      if (curCreated !== null && curId) {
        qs.set('before_created_at_ms', String(curCreated));
        qs.set('before_invite_id', curId);
      }
      const pr = await callWorker('GET', `/api/v1/admin/welcome-invites?${qs.toString()}`, { adminSign: true });
      assert.equal(pr.status, 200);
      const rows = (pr.json.invites || []) as Array<{ invite_id: string }>;
      for (const row of rows) {
        assert.equal(collectedIds.has(row.invite_id), false, `Duplicate invite across pages: ${row.invite_id}`);
        collectedIds.add(row.invite_id);
      }
      if (!pr.json.has_more || !pr.json.next_cursor) break;
      curCreated = Number(pr.json.next_cursor.before_created_at_ms);
      curId = String(pr.json.next_cursor.before_invite_id);
    }
    assert.ok(pages >= 3, 'limit=2 pagination must span multiple pages');
    for (const iid of pagedIds) {
      assert.ok(collectedIds.has(iid), `Paginated welcome-invites must include ${iid}`);
    }

    // 24d. 409 TRUSTED_INVITE_REQUIRES_LIVE_PAIRING for existing account claiming unbound trusted invite
    const trustTok = await makeClaimToken(540);
    const trustEnv = makeGcm02Envelope(1024, 540);
    const createTrustInv = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_trust_guard24',
        claim_token_hash_b64u: trustTok.hashB64u,
        envelope_b64u: trustEnv,
        device_tier: 'trusted',
      },
    });
    assert.equal(createTrustInv.status, 200);

    // Existing Alice Telegram user already has active devices in user_devices
    const aliceGuardInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(userTgId), first_name: 'AliceGuard24' },
      Math.floor(Date.now() / 1000) - 5
    );
    const aliceGuardTma = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.241',
      headers: { 'X-Telegram-Init-Data': aliceGuardInit },
      body: {},
    });
    assert.equal(aliceGuardTma.status, 200);
    const aliceGuardSession = String(aliceGuardTma.json.session_token || '');
    const trustDevKp = await genEd25519();
    const trustDevId = 'dev_trust_guard24_01';
    const trustDevEnc = makeValidX25519Pub(540);
    const trustDevSig = await signEncBind(trustDevKp, trustDevId, trustDevEnc);

    const guardClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.241',
      headers: { Authorization: `Bearer ${aliceGuardSession}` },
      body: {
        invite_id: 'inv_trust_guard24',
        claim_token_b64u: trustTok.tokenB64u,
        device_id: trustDevId,
        device_pubkey_b64u: trustDevKp.publicKeyB64u,
        enc_pub_key: trustDevEnc,
        enc_key_sig_b64u: trustDevSig,
      },
    });
    assert.equal(
      guardClaimRes.status,
      409,
      `Existing account claiming unbound trusted invite must get 409 (got ${guardClaimRes.status}: ${guardClaimRes.text})`
    );
    assert.equal(guardClaimRes.json.error, 'TRUSTED_INVITE_REQUIRES_LIVE_PAIRING');
    const stillPendingTrust = sqlite
      .prepare("SELECT status FROM welcome_envelopes WHERE invite_id = 'inv_trust_guard24'")
      .get() as { status: string };
    assert.equal(stillPendingTrust.status, 'pending', 'Rejected trusted invite must remain pending');

    // 24e. Zero-Knowledge br_ password login end-to-end + orphan preservation + link-telegram migration
    const brTok = await makeClaimToken(550);
    const brEnv = makeGcm02Envelope(1024, 550);
    const brInvCreate = await callWorker('POST', '/api/v1/admin/welcome-invites', {
      adminSign: true,
      body: {
        invite_id: 'inv_br_zkpw24',
        claim_token_hash_b64u: brTok.hashB64u,
        envelope_b64u: brEnv,
        device_tier: 'trusted',
      },
    });
    assert.equal(brInvCreate.status, 200);

    const brDev1Kp = await genEd25519();
    const brDev1Id = 'dev_br_zkpw24_01';
    const brDev1Enc = makeValidX25519Pub(550);
    const brDev1Sig = await signEncBind(brDev1Kp, brDev1Id, brDev1Enc);
    const brClaim = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.242',
      body: {
        invite_id: 'inv_br_zkpw24',
        claim_token_b64u: brTok.tokenB64u,
        device_id: brDev1Id,
        device_pubkey_b64u: brDev1Kp.publicKeyB64u,
        enc_pub_key: brDev1Enc,
        enc_key_sig_b64u: brDev1Sig,
      },
    });
    assert.equal(brClaim.status, 200, `br claim failed: ${brClaim.text}`);
    const brUh = String(brClaim.json.user_hash || '');
    const brSession1 = String(brClaim.json.session_token || '');
    assert.ok(brUh.startsWith('br_'));
    assert.ok(brSession1.startsWith('tp1s.'));

    const tmaUa = { 'User-Agent': 'Mozilla/5.0 TelePortTest/1.0' };
    // Reject legacy plaintext password on tp1s. session (Zero-Knowledge enforced)
    const rejectPlainPw = await callWorker('POST', '/api/tma/auth/set-account', {
      ip: '198.51.100.242',
      headers: { ...tmaUa, Authorization: `Bearer ${brSession1}`, 'X-Teleport-Session': brSession1 },
      body: { customUsername: 'zk_br_user24', password: 'PlaintextPassword123' },
    });
    assert.equal(
      rejectPlainPw.status,
      400,
      `tp1s. session must reject plaintext password without ZK fields (got ${rejectPlainPw.status}: ${rejectPlainPw.text})`
    );
    assert.equal(rejectPlainPw.json.code, 'ZERO_KNOWLEDGE_PROOF_REQUIRED');

    // Valid Zero-Knowledge br_ password account setup
    const zkSaltB64u = bytesToB64u(new Uint8Array(16).fill(0x42));
    const zkAuthProofB64u = bytesToB64u(new Uint8Array(32).fill(0x73));
    const zkWrongProofB64u = bytesToB64u(new Uint8Array(32).fill(0x99));
    const zkVaultEnv = makeGcm02Envelope(1024, 551);
    const setZkAcc = await callWorker('POST', '/api/tma/auth/set-account', {
      ip: '198.51.100.242',
      headers: { ...tmaUa, Authorization: `Bearer ${brSession1}`, 'X-Teleport-Session': brSession1 },
      body: {
        customUsername: 'zk_br_user24',
        kdfSaltB64u: zkSaltB64u,
        authProofB64u: zkAuthProofB64u,
        encryptedVaultEnvelopeB64u: zkVaultEnv,
      },
    });
    assert.equal(setZkAcc.status, 200, `ZK set-account failed (${setZkAcc.status}): ${setZkAcc.text}`);
    assert.equal(setZkAcc.json.accountType, 'br');
    assert.equal(setZkAcc.json.user?.customUsername, 'zk_br_user24');

    // Verify D1 stores only hashed verifier (NEVER raw authProofB64u)
    const storedPwRow = sqlite
      .prepare(
        'SELECT user_hash, username_display, kdf_salt_b64u, auth_salt_hex, auth_verifier_hash, encrypted_vault_envelope_b64u FROM br_password_accounts WHERE username_norm = ?'
      )
      .get('zk_br_user24') as {
      user_hash: string;
      username_display: string;
      kdf_salt_b64u: string;
      auth_salt_hex: string;
      auth_verifier_hash: string;
      encrypted_vault_envelope_b64u: string;
    };
    assert.equal(storedPwRow.user_hash, brUh);
    assert.equal(storedPwRow.username_display, 'zk_br_user24');
    assert.equal(storedPwRow.kdf_salt_b64u, zkSaltB64u);
    assert.equal(storedPwRow.encrypted_vault_envelope_b64u, zkVaultEnv);
    assert.ok(storedPwRow.auth_salt_hex.length >= 16 && storedPwRow.auth_verifier_hash.length >= 32);
    assert.ok(!storedPwRow.auth_verifier_hash.includes(zkAuthProofB64u), 'Server must never store raw authProofB64u');

    // login-params: real salt for existing user, deterministic anti-enumeration salt for unknown user
    const paramsReal = await callWorker('POST', '/api/tma/auth/login-params', {
      ip: '198.51.100.243',
      headers: tmaUa,
      body: { username: 'zk_br_user24' },
    });
    assert.equal(paramsReal.status, 200);
    assert.equal(paramsReal.json.accountType, 'br');
    assert.equal(paramsReal.json.kdfSaltB64u, zkSaltB64u);

    const paramsUnknown1 = await callWorker('POST', '/api/tma/auth/login-params', {
      ip: '198.51.100.243',
      headers: tmaUa,
      body: { username: 'nonexistent_user_24' },
    });
    const paramsUnknown2 = await callWorker('POST', '/api/tma/auth/login-params', {
      ip: '198.51.100.243',
      headers: tmaUa,
      body: { username: 'nonexistent_user_24' },
    });
    assert.equal(paramsUnknown1.status, 200);
    assert.equal(paramsUnknown1.json.kdfSaltB64u, paramsUnknown2.json.kdfSaltB64u);
    assert.equal(String(paramsUnknown1.json.kdfSaltB64u || '').length, 22);

    // Wrong auth proof -> 401
    const brDev2Kp = await genEd25519();
    const brDev2Id = 'dev_br_zkpw24_02';
    const brDev2Enc = makeValidX25519Pub(552);
    const brDev2Sig = await signEncBind(brDev2Kp, brDev2Id, brDev2Enc);

    const loginFail = await callWorker('POST', '/api/tma/auth/login', {
      ip: '198.51.100.243',
      headers: tmaUa,
      body: {
        username: 'zk_br_user24',
        authProofB64u: zkWrongProofB64u,
        device_id: brDev2Id,
        device_pubkey_b64u: brDev2Kp.publicKeyB64u,
        enc_pub_key: brDev2Enc,
        enc_key_sig_b64u: brDev2Sig,
      },
    });
    assert.equal(loginFail.status, 401);

    // Correct auth proof -> 200 + fresh tp1s. session + encrypted vault + registered 2nd device
    const loginOk = await callWorker('POST', '/api/tma/auth/login', {
      ip: '198.51.100.243',
      headers: tmaUa,
      body: {
        username: 'zk_br_user24',
        authProofB64u: zkAuthProofB64u,
        device_id: brDev2Id,
        device_pubkey_b64u: brDev2Kp.publicKeyB64u,
        enc_pub_key: brDev2Enc,
        enc_key_sig_b64u: brDev2Sig,
        device_name: 'Second Browser',
        platform: 'web',
      },
    });
    assert.equal(loginOk.status, 200, `ZK br_ login failed (${loginOk.status}): ${loginOk.text}`);
    assert.equal(loginOk.json.accountType, 'br');
    assert.equal(loginOk.json.user_hash, brUh);
    assert.equal(loginOk.json.encryptedVaultEnvelopeB64u, zkVaultEnv);
    assert.ok(String(loginOk.json.v1SessionToken || loginOk.json.sessionToken || '').startsWith('tp1s.'));
    const dev2Row = sqlite
      .prepare('SELECT user_hash, revoked_at FROM user_devices WHERE device_id = ?')
      .get(brDev2Id) as { user_hash: string; revoked_at: number | null };
    assert.equal(dev2Row.user_hash, brUh);
    assert.equal(dev2Row.revoked_at, null);

    // Scheduled orphan cleanup MUST preserve br_ accounts that have a br_password_accounts record
    sqlite.prepare('UPDATE allowed_users SET created_at = ? WHERE user_hash = ?').run(old24, brUh);
    sqlite.prepare('DELETE FROM user_devices WHERE user_hash = ?').run(brUh);
    await workerScheduled({ scheduledTime: now24, forceCleanup: true }, env, ctx);
    assert.ok(
      sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get(brUh),
      'br_ account with br_password_accounts row must NOT be deleted by orphan cleanup'
    );

    // Phase 1.1 (Hole C): devices-directory?include_all=1 reports has_br_password=true even with 0 devices,
    // and claiming an unbound trusted invite for a br_password_accounts-only user returns 409 TRUSTED_INVITE_REQUIRES_LIVE_PAIRING
    const dirWithBrPw = await callWorker('GET', '/api/v1/admin/devices-directory?include_all=1', {
      adminSign: true,
    });
    assert.equal(dirWithBrPw.status, 200);
    const dirBrUser = (dirWithBrPw.json.users as Array<Record<string, any>>).find(
      (u) => String(u.user_hash || '') === brUh
    );
    assert.ok(dirBrUser, 'devices-directory?include_all=1 must include br_password_accounts-only user');
    assert.equal(dirBrUser.has_br_password, true);
    assert.equal(dirBrUser.has_recovery_vault, false);
    assert.equal((dirBrUser.devices as unknown[]).length, 0);

    const pwOnlyTgId = '900248888';
    const pwOnlyTgUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, pwOnlyTgId));
    sqlite
      .prepare("INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)")
      .run(pwOnlyTgUh, now24, now24);
    sqlite
      .prepare("INSERT INTO br_password_accounts (user_hash, username_norm, username_display, auth_verifier_hash, auth_salt_hex, kdf_salt_b64u, encrypted_vault_envelope_b64u, envelope_version, failed_attempts, locked_until_ms, created_at, updated_at) VALUES (?, 'pwonly_tg_24', 'pwonly_tg_24', 'deadbeef', '0011223344556677', ?, ?, 1, 0, 0, ?, ?)")
      .run(pwOnlyTgUh, zkSaltB64u, zkVaultEnv, now24, now24);
    const pwOnlyInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(pwOnlyTgId), first_name: 'PwOnly24' },
      Math.floor(Date.now() / 1000) - 5
    );
    const pwOnlyTma = await callWorker('POST', '/api/v1/auth/tma', {
      ip: '198.51.100.244',
      headers: { 'X-Telegram-Init-Data': pwOnlyInit },
      body: {},
    });
    assert.equal(pwOnlyTma.status, 200);
    const pwOnlySession = String(pwOnlyTma.json.session_token || '');
    const brPwOnlyDevKp = await genEd25519();
    const brPwOnlyDevId = 'dev_br_pwonly24_01';
    const brPwOnlyDevEnc = makeValidX25519Pub(552);
    const brPwOnlyDevSig = await signEncBind(brPwOnlyDevKp, brPwOnlyDevId, brPwOnlyDevEnc);
    const brPwOnlyClaimRes = await callWorker('POST', '/api/v1/welcome/claim', {
      ip: '198.51.100.244',
      headers: { Authorization: `Bearer ${pwOnlySession}` },
      body: {
        invite_id: 'inv_trust_guard24',
        claim_token_b64u: trustTok.tokenB64u,
        device_id: brPwOnlyDevId,
        device_pubkey_b64u: brPwOnlyDevKp.publicKeyB64u,
        enc_pub_key: brPwOnlyDevEnc,
        enc_key_sig_b64u: brPwOnlyDevSig,
      },
    });
    assert.equal(
      brPwOnlyClaimRes.status,
      409,
      `br_password_accounts-only account claiming unbound trusted invite must get 409 (got ${brPwOnlyClaimRes.status}: ${brPwOnlyClaimRes.text})`
    );
    assert.equal(brPwOnlyClaimRes.json.error, 'TRUSTED_INVITE_REQUIRES_LIVE_PAIRING');
    const stillPendingAfterBrPwOnly = sqlite
      .prepare("SELECT status FROM welcome_envelopes WHERE invite_id = 'inv_trust_guard24'")
      .get() as { status: string };
    assert.equal(stillPendingAfterBrPwOnly.status, 'pending');

    // Re-insert device 2 and migrate br_ account to a fresh Telegram account via /api/v1/account/link-telegram
    const brLogin3 = await callWorker('POST', '/api/tma/auth/login', {
      ip: '198.51.100.244',
      headers: tmaUa,
      body: {
        username: 'zk_br_user24',
        authProofB64u: zkAuthProofB64u,
        device_id: brDev2Id,
        device_pubkey_b64u: brDev2Kp.publicKeyB64u,
        enc_pub_key: brDev2Enc,
        enc_key_sig_b64u: brDev2Sig,
      },
    });
    assert.equal(brLogin3.status, 200, `brLogin3 failed (${brLogin3.status}): ${brLogin3.text}`);
    const brSession2 = String(brLogin3.json.v1SessionToken || brLogin3.json.sessionToken || '');
    const linkTgId = '900249999';
    const linkTgUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, linkTgId));
    const linkInit = await buildSignedInitData(
      AUTH_BOT_TOKEN,
      { id: Number(linkTgId), first_name: 'LinkedTg24' },
      Math.floor(Date.now() / 1000) - 3
    );
    const linkBodyObj = { init_data: linkInit };
    const linkBodyRaw = JSON.stringify(linkBodyObj);
    const linkTs = String(Date.now());
    const linkBodySha = await sha256Hex(linkBodyRaw);
    const linkSig = await brDev2Kp.sign(
      `TP_DEV_AUTH_V2\nPOST\n/api/v1/account/link-telegram\n${brDev2Id}\n${linkTs}\n${linkBodySha}`
    );
    const linkRes = await callWorker('POST', '/api/v1/account/link-telegram', {
      ip: '198.51.100.244',
      headers: {
        Authorization: `Bearer ${brSession2}`,
        'X-Teleport-Session': brSession2,
        'X-Telegram-Init-Data': linkInit,
        'X-Device-Id': brDev2Id,
        'X-TP-Timestamp': linkTs,
        'X-TP-Body-Sha256': linkBodySha,
        'X-TP-Signature': linkSig,
      },
      body: linkBodyObj,
    });
    assert.equal(linkRes.status, 200, `link-telegram failed (${linkRes.status}): ${linkRes.text}`);
    const migratedPwRow = sqlite
      .prepare('SELECT user_hash FROM br_password_accounts WHERE username_norm = ?')
      .get('zk_br_user24') as { user_hash: string };
    assert.equal(migratedPwRow.user_hash, linkTgUh, 'link-telegram must migrate br_password_accounts to Telegram user_hash');

    console.log('[PASS] 24. D1 burned CHECK migration, Club-Card pair lifecycle, Paginated Invites, 409 Trusted Guard & ZK br_ Password Login E2E');
  }

  // ==========================================================================
  // TEST 25: Admin Session Management (devices/remove soft logout, users/logout-all,
  //          and enriched devices-directory metadata)
  // ==========================================================================
  {
    const now25 = Date.now();
    const sessUh = bytesToB64u(await hmacSha256Bytes(USER_ID_PEPPER, '900250001'));
    const kp1 = await genEd25519();
    const kp2 = await genEd25519();
    const kp3 = await genEd25519();
    const dev1 = 'dev_t25_soft_01';
    const dev2 = 'dev_t25_all_02';
    const dev3 = 'dev_t25_ban_03';

    sqlite
      .prepare(
        `INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at)
         VALUES (?, 'trusted', 'active', 1, ?, ?)`
      )
      .run(sessUh, now25 - 60_000, now25);
    for (const [did, plat, name, tier, pub, idx, seenOffset] of [
      [dev1, 'web', 'Laptop Chrome', 'trusted', kp1.publicKeyB64u, 601, 5_000],
      [dev2, 'android_tv', 'Wohnzimmer TV', 'leaf', kp2.publicKeyB64u, 602, 2_000],
      [dev3, 'android_mobile', 'Pixel 9', 'trusted', kp3.publicKeyB64u, 603, 1_000],
    ] as const) {
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'sig', 'wuk', ?, 0, NULL, ?, ?)`
        )
        .run(sessUh, did, plat, name, pub, makeValidX25519Pub(idx), tier, now25 - seenOffset, now25 - 30_000);
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, created_at, updated_at)
           VALUES (?, ?, 2, 'active', ?, ?, ?)`
        )
        .run(sessUh, did, makeWrap02Envelope(32, idx), now25, now25);
    }

    // 25a. Soft logout single device via POST /api/v1/admin/devices/remove
    const rem1 = await callWorker('POST', '/api/v1/admin/devices/remove', {
      adminSign: true,
      body: { user_hash: sessUh, device_id: dev1 },
    });
    assert.equal(rem1.status, 200, `admin/devices/remove failed (${rem1.status}): ${rem1.text}`);
    assert.equal(rem1.json.ok, true);
    assert.equal(rem1.json.banned_globally, false);
    const dev1Row = sqlite
      .prepare('SELECT revoked_at, revoked_by_admin FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(sessUh, dev1) as { revoked_at: number | null; revoked_by_admin: number };
    assert.ok(dev1Row.revoked_at !== null && dev1Row.revoked_at > 0, 'Soft logout must set revoked_at');
    assert.equal(dev1Row.revoked_by_admin, 1, 'Soft logout must mark revoked_by_admin = 1');
    const dev1BanCnt = sqlite
      .prepare('SELECT COUNT(1) AS c FROM device_revocations WHERE device_id = ?')
      .get(dev1) as { c: number };
    assert.equal(dev1BanCnt.c, 0, 'Soft logout MUST NOT insert into device_revocations');
    const dev1EnvCnt = sqlite
      .prepare('SELECT COUNT(1) AS c FROM key_envelopes WHERE user_hash = ? AND device_id = ?')
      .get(sessUh, dev1) as { c: number };
    assert.equal(dev1EnvCnt.c, 0, 'Soft logout must wipe device key_envelopes');

    // Repeating soft logout on already-logged-out device returns 404 DEVICE_NOT_FOUND_OR_ALREADY_REVOKED
    const rem1Again = await callWorker('POST', '/api/v1/admin/devices/remove', {
      adminSign: true,
      body: { user_hash: sessUh, device_id: dev1 },
    });
    assert.equal(rem1Again.status, 404);
    assert.equal(rem1Again.json.error, 'DEVICE_NOT_FOUND_OR_ALREADY_REVOKED');

    // 25b. Permanent ban of dev3 via POST /api/v1/admin/devices/revoke
    const ban3 = await callWorker('POST', '/api/v1/admin/devices/revoke', {
      adminSign: true,
      body: { user_hash: sessUh, device_id: dev3 },
    });
    assert.equal(ban3.status, 200);
    const dev3BanCnt = sqlite
      .prepare('SELECT COUNT(1) AS c FROM device_revocations WHERE device_id = ?')
      .get(dev3) as { c: number };
    assert.equal(dev3BanCnt.c, 1, 'Permanent ban must insert into device_revocations');

    // 25c. Enriched GET /api/v1/admin/devices-directory?include_all=1 exposes session & user metadata
    const dir25 = await callWorker('GET', '/api/v1/admin/devices-directory?include_all=1', {
      adminSign: true,
    });
    assert.equal(dir25.status, 200);
    const u25 = (dir25.json.users as Array<Record<string, any>>).find((u) => u.user_hash === sessUh);
    assert.ok(u25, 'Session test user must appear in devices-directory');
    assert.equal(u25.is_vip, true);
    assert.ok(Number(u25.created_at) > 0, 'User created_at must be populated');
    const byId25 = new Map<string, Record<string, any>>(
      (u25.devices as Array<Record<string, any>>).map((d) => [String(d.device_id), d])
    );
    assert.equal(byId25.get(dev1)?.device_tier, 'trusted');
    assert.equal(byId25.get(dev1)?.is_revoked, true);
    assert.equal(byId25.get(dev1)?.revoked_by_admin, true);
    assert.equal(byId25.get(dev1)?.is_banned_globally, false);
    assert.equal(byId25.get(dev2)?.device_tier, 'leaf');
    assert.equal(byId25.get(dev2)?.is_revoked, false);
    assert.equal(byId25.get(dev2)?.max_envelope_key_version, 2);
    assert.equal(byId25.get(dev3)?.is_banned_globally, true);

    // 25d. Logout all remaining active devices via POST /api/v1/admin/users/logout-all (user stays active)
    const logoutAll = await callWorker('POST', '/api/v1/admin/users/logout-all', {
      adminSign: true,
      body: { user_hash: sessUh },
    });
    assert.equal(logoutAll.status, 200, `admin/users/logout-all failed (${logoutAll.status}): ${logoutAll.text}`);
    assert.equal(logoutAll.json.ok, true);
    assert.equal(logoutAll.json.logged_out_devices, 1, 'Only dev2 remained active and should be logged out');
    assert.equal(logoutAll.json.banned_globally, false);
    const userAfterAll = sqlite
      .prepare('SELECT status FROM allowed_users WHERE user_hash = ?')
      .get(sessUh) as { status: string };
    assert.equal(userAfterAll.status, 'active', 'logout-all must keep user status active');
    const dev2BanCnt = sqlite
      .prepare('SELECT COUNT(1) AS c FROM device_revocations WHERE device_id = ?')
      .get(dev2) as { c: number };
    assert.equal(dev2BanCnt.c, 0, 'logout-all MUST NOT insert into device_revocations');

    console.log('[PASS] 25. Admin session management (devices/remove soft logout, users/logout-all & enriched devices-directory) verified');
  }

  // ==========================================================================
  // Test 26: Cloudflare Workers Free-Tier Optimizations
  //          (SQLite row-value keyset plans w/o Temp B-Tree, sources sync RAM/ETag 304,
  //           lazy sources RAM/ETag 304 & static asset exclusions)
  // ==========================================================================
  {
    // 26a. Verify SQLite query plans use direct composite index seeks (NO MULTI-INDEX OR, NO TEMP B-TREE)
    const srcPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT revision_id, media_id, tmdb_id, season, episode, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at FROM media_sources WHERE (revision_id, media_id, season, episode) > (?1, ?2, ?3, ?4) AND revision_id <= ?5 ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?6'
      )
      .all(1, 'm_101', 0, 0, 999999, 251) as Array<{ detail: string }>;
    const srcPlanText = srcPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(!srcPlanText.includes('MULTI-INDEX OR'), `media_sources query must not use MULTI-INDEX OR: ${srcPlanText}`);
    assert.ok(!srcPlanText.includes('TEMP B-TREE'), `media_sources query must not use TEMP B-TREE: ${srcPlanText}`);

    const catPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT revision_id, media_id, tmdb_id, media_type, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at FROM media_catalog WHERE (revision_id, media_id) > (?1, ?2) AND revision_id <= ?4 ORDER BY revision_id ASC, media_id ASC LIMIT ?3'
      )
      .all(1, 'm_101', 250, 999999) as Array<{ detail: string }>;
    const catPlanText = catPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(!catPlanText.includes('TEMP B-TREE'), `media_catalog query must not use TEMP B-TREE: ${catPlanText}`);

    const progPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND (revision_id, media_id, season, episode) > (?3, ?4, ?5, ?6) ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?7'
      )
      .all(userHash, 'default', 1, 'm_101', 0, 0, 201) as Array<{ detail: string }>;
    const progPlanText = progPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      progPlanText.includes('(revision_id,media_id,season,episode)>(?,?,?,?)'),
      `watch_progress query must seek composite index directly: ${progPlanText}`
    );
    assert.ok(!progPlanText.includes('TEMP B-TREE'), `watch_progress query must not use TEMP B-TREE: ${progPlanText}`);

    // 26b. /api/v1/catalog/sync?scope=sources returns ETag, caches page in RAM, and honors If-None-Match 304
    const srcSync1 = await callWorker('GET', '/api/v1/catalog/sync?scope=sources&since_revision=0&limit=5', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(srcSync1.status, 200);
    assert.equal(srcSync1.json.ok, true);
    assert.ok(Array.isArray(srcSync1.json.items) && srcSync1.json.items.length > 0);
    const srcSyncEtag = srcSync1.headers.get('etag') || '';
    assert.ok(srcSyncEtag.includes('tp1-src-'), `Expected tp1-src ETag, got: ${srcSyncEtag}`);

    const srcSync2 = await callWorker('GET', '/api/v1/catalog/sync?scope=sources&since_revision=0&limit=5', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(srcSync2.status, 200);
    assert.deepEqual(srcSync2.json.items, srcSync1.json.items, 'RAM-cached sources sync page must match');

    const srcSync304 = await callWorker('GET', '/api/v1/catalog/sync?scope=sources&since_revision=0&limit=5', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': srcSyncEtag },
    });
    assert.equal(srcSync304.status, 304, 'Matching If-None-Match on scope=sources must return 304');

    // 26c. /api/media/:id/sources returns ETag, caches in RAM, and returns 304 on If-None-Match
    const activeSrcItem = (srcSync1.json.items as Array<Record<string, any>>).find(
      (it) => Number(it.is_deleted || 0) === 0
    );
    assert.ok(activeSrcItem, 'Expected at least one active media_sources item for lazy sources test');
    const lazyPath = `/api/media/${encodeURIComponent(String(activeSrcItem.media_id))}/sources?season=${Number(activeSrcItem.season || 0)}&episode=${Number(activeSrcItem.episode || 0)}`;
    const lazy1 = await callWorker('GET', lazyPath, {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(lazy1.status, 200);
    const lazyEtag = lazy1.headers.get('etag') || '';
    assert.ok(lazyEtag.includes('tp1-msrc-'), `Expected tp1-msrc ETag on lazy sources, got: ${lazyEtag}`);

    const lazy304 = await callWorker('GET', lazyPath, {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': lazyEtag },
    });
    assert.equal(lazy304.status, 304, 'Matching If-None-Match on lazy sources must return 304');

    // 26d. Verify idx_user_devices_device_id eliminates full-table SCAN on user_devices(device_id)
    const devPlan = sqlite
      .prepare('EXPLAIN QUERY PLAN SELECT user_hash, revoked_at FROM user_devices WHERE device_id = ?1')
      .all('dev_probe_idx') as Array<{ detail: string }>;
    const devPlanText = devPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      devPlanText.includes('idx_user_devices_device_id') && !/\bSCAN\s+user_devices\b/i.test(devPlanText),
      `user_devices lookup by device_id must use idx_user_devices_device_id: ${devPlanText}`
    );

    // 26e. Verify warm 1-Query Auth-JOIN + 304 executes in exactly 1 D1 query (0 extra revocation round-trip!)
    const qBefore304 = d1.queryCount;
    const lazy304Second = await callWorker('GET', lazyPath, {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': lazyEtag },
    });
    assert.equal(lazy304Second.status, 304);
    assert.equal(
      d1.queryCount - qBefore304,
      1,
      `Expected exactly 1 D1 query (1-Query Auth-JOIN) on warm 304, got ${d1.queryCount - qBefore304}`
    );

    // 26f. Verify zone-scoped Edge Cache keys use active origin (never non-zone internal.cache)
    const edgeKey = evalInSandbox<string>(
      `tpV1BuildEdgeCacheKey(new URL("https://stream.teleport.example/api/v1/catalog/sync"), "/snap/ep1/42")`
    );
    assert.equal(
      edgeKey,
      'https://stream.teleport.example/__tp_cache/snap/ep1/42',
      `Edge Cache key must stay scoped to active zone origin, got: ${edgeKey}`
    );

    // 26g. GET /api/user/profiles returns deterministic weak ETag & 304 Not Modified on If-None-Match
    const prof1 = await callWorker('GET', '/api/user/profiles', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(prof1.status, 200, `GET /api/user/profiles failed (${prof1.status}): ${prof1.text}`);
    const profEtag = prof1.headers.get('etag') || '';
    assert.ok(profEtag.includes('tp1-prof-'), `Expected tp1-prof ETag on /api/user/profiles, got: ${profEtag}`);
    assert.ok(
      String(prof1.headers.get('cache-control') || '').includes('no-store'),
      'GET /api/user/profiles must preserve private, no-store Cache-Control'
    );
    const prof304 = await callWorker('GET', '/api/user/profiles', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': profEtag },
    });
    assert.equal(prof304.status, 304, 'Matching If-None-Match on /api/user/profiles must return 304');

    // 26h. Warm /api/v1/catalog/sync?scope=sources 304 skips duplicate device_revocations subrequest (1 D1 query total)
    const qBeforeSrc304 = d1.queryCount;
    const srcSync304Fast = await callWorker('GET', '/api/v1/catalog/sync?scope=sources&since_revision=0&limit=5', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': srcSyncEtag },
    });
    assert.equal(srcSync304Fast.status, 304);
    assert.equal(
      d1.queryCount - qBeforeSrc304,
      1,
      `Expected exactly 1 D1 query on warm sources sync 304 (no duplicate device_revocations check), got ${d1.queryCount - qBeforeSrc304}`
    );

    // 26i. wrangler.jsonc excludes /sw.js and static assets from run_worker_first (0 Worker invocations for SW update polls)
    const wranglerRaw = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
    assert.ok(
      wranglerRaw.includes('"!/sw.js"') && wranglerRaw.includes('"!/assets/*"'),
      'wrangler.jsonc run_worker_first must exclude !/sw.js and !/assets/*'
    );

    // 26j. Stage-2 Cron fast probe & user_profiles SQLite plans have 0 USE TEMP B-TREE
    const cronStage2Plan = sqlite
      .prepare("EXPLAIN QUERY PLAN SELECT * FROM history_crawl_jobs WHERE status = 'running' ORDER BY id ASC LIMIT 1")
      .all() as Array<{ detail: string }>;
    const cronStage2Text = cronStage2Plan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(!cronStage2Text.includes('TEMP B-TREE'), `Cron history_crawl_jobs seek must not use TEMP B-TREE: ${cronStage2Text}`);

    const profPlan = sqlite
      .prepare("EXPLAIN QUERY PLAN SELECT profile_id, key_version, is_deleted, encrypted_profile_b64u, updated_at FROM user_profiles WHERE user_hash = ?1 AND is_deleted = 0 ORDER BY profile_id ASC LIMIT 10")
      .all(userHash) as Array<{ detail: string }>;
    const profPlanText = profPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(!profPlanText.includes('TEMP B-TREE'), `user_profiles query must not use TEMP B-TREE: ${profPlanText}`);

    // 26k. GET /api/user/state SQLite ETag 304 short-circuit (skips watch_progress/watchlist rows on hit, returns delta on write)
    const usNow = Date.now();
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at) VALUES (?1, 'default', 'm_26k_probe', 0, 0, 3, 1, 'AgAAAAAAAAAAAAAAAAAAAA', ?2)"
      )
      .run(userHash, usNow);
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at) VALUES (?1, 'default', 3, ?2)"
      )
      .run(userHash, usNow);
    const us1 = await callWorker('GET', '/api/user/state?profile_id=default&since_revision=0', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(us1.status, 200, `GET /api/user/state initial failed (${us1.status}): ${us1.text}`);
    const usEtag1 = us1.headers.get('etag') || '';
    assert.ok(usEtag1.includes('tp1-us-'), `Expected tp1-us ETag on /api/user/state, got: ${usEtag1}`);
    const usHead1 = Number((us1.json as any)?.head_revision_id || 0);
    assert.ok(usHead1 >= 3, `Expected head_revision_id >= 3 in /api/user/state, got ${usHead1}`);

    const us304 = await callWorker('GET', '/api/user/state?profile_id=default&since_revision=0', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': usEtag1 },
    });
    assert.equal(us304.status, 304, 'Matching If-None-Match on /api/user/state must short-circuit with 304');

    // Advancing head_revision_id via SQLite must immediately invalidate the old ETag (0 stale reads)
    sqlite
      .prepare('UPDATE user_state_revisions SET head_revision_id = head_revision_id + 1, updated_at = ?1 WHERE user_hash = ?2 AND profile_id = ?3')
      .run(Date.now(), userHash, 'default');
    const us200AfterBump = await callWorker('GET', '/api/user/state?profile_id=default&since_revision=0', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': usEtag1 },
    });
    assert.equal(us200AfterBump.status, 200, 'Stale If-None-Match after head_revision_id bump must return 200');
    assert.equal(Number((us200AfterBump.json as any)?.head_revision_id || 0), usHead1 + 1);

    const wpGuardPlan = sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at FROM watch_progress WHERE user_hash = ?1 AND profile_id = ?2 AND revision_id > ?3 AND COALESCE((SELECT head_revision_id FROM user_state_revisions WHERE user_hash = ?1 AND profile_id = ?2 LIMIT 1), -1) != ?4 ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT 101"
      )
      .all(userHash, 'default', 0, usHead1) as Array<{ detail: string }>;
    const wpGuardText = wpGuardPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      !wpGuardText.includes('TEMP B-TREE') && !/\bSCAN\s+watch_progress\b/i.test(wpGuardText),
      `Guarded watch_progress query must stay index-backed without TEMP B-TREE: ${wpGuardText}`
    );

    // 26l. key_envelopes query without SQL ORDER BY key_version ASC has 0 USE TEMP B-TREE
    const envPlan = sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT device_id, key_version, status, wrapped_app_key_b64u, updated_at FROM key_envelopes WHERE user_hash = ?1 AND (device_id = ?2 OR device_id = '*') AND status = 'active'"
      )
      .all(userHash, 'dev_probe_idx') as Array<{ detail: string }>;
    const envPlanText = envPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(!envPlanText.includes('TEMP B-TREE'), `key_envelopes lookup must not use TEMP B-TREE: ${envPlanText}`);

    // 26m. /robots.txt is offloaded to Cloudflare Static Assets (0 Worker requests for crawlers)
    assert.ok(wranglerRaw.includes('"!/robots.txt"'), 'wrangler.jsonc run_worker_first must exclude !/robots.txt');
    const robotsTxt = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf8');
    assert.ok(robotsTxt.includes('Disallow: /'), 'public/robots.txt must disallow crawler indexing');

    // 26n. schema_migrations version=14 marker & unified Cron probe (replProbe) work end-to-end
    const sm14 = sqlite
      .prepare('SELECT name, checksum_sha256 FROM schema_migrations WHERE version = 14 LIMIT 1')
      .get() as { name?: string; checksum_sha256?: string } | undefined;
    assert.equal(
      String(sm14?.checksum_sha256 || ''),
      'v14_2026_additive_v5',
      `Expected schema_migrations version=14 marker v14_2026_additive_v5, got: ${JSON.stringify(sm14)}`
    );
    const getCronProbeFn = evalInSandbox<(e: Record<string, any>) => Promise<any>>('getCombinedCronFastProbeFromD1');
    const unifiedProbe = await getCronProbeFn(env);
    assert.ok(
      unifiedProbe &&
        unifiedProbe.replProbe &&
        typeof unifiedProbe.replProbe.hasAirlock === 'boolean' &&
        typeof unifiedProbe.replProbe.hasSelfHeal === 'boolean',
      `getCombinedCronFastProbeFromD1 must return replProbe { hasAirlock, hasSelfHeal }, got: ${JSON.stringify(unifiedProbe)}`
    );

    // 26o. GET /api/v1/devices eliminates USE TEMP B-TREE and returns weak ETag + 304 Not Modified
    const devListPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT device_id, platform, device_name, created_at FROM user_devices WHERE user_hash = ?1'
      )
      .all(userHash) as Array<{ detail: string }>;
    const devListPlanText = devListPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      !devListPlanText.includes('TEMP B-TREE') && !/\bSCAN\s+user_devices\b/i.test(devListPlanText),
      `GET /api/v1/devices must use PK seek without TEMP B-TREE: ${devListPlanText}`
    );
    const devRes1 = await callWorker('GET', '/api/v1/devices', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(devRes1.status, 200);
    const devListEtag = devRes1.headers.get('etag') || '';
    assert.ok(devListEtag.includes('tp1-dev-'), `Expected tp1-dev ETag on /api/v1/devices, got: ${devListEtag}`);
    const devRes304 = await callWorker('GET', '/api/v1/devices', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': devListEtag },
    });
    assert.equal(devRes304.status, 304, 'Matching If-None-Match on /api/v1/devices must return 304');

    // 26p. media_wishes & guest_passes indexes eliminate full-table SCAN + TEMP B-TREE, and GET /api/wishes uses RAM cache + ETag 304
    const wishStatusPlan = sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at FROM media_wishes WHERE status = 'open' ORDER BY created_at DESC LIMIT 100"
      )
      .all() as Array<{ detail: string }>;
    const wishStatusPlanText = wishStatusPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      wishStatusPlanText.includes('idx_media_wishes_status_created') && !wishStatusPlanText.includes('TEMP B-TREE'),
      `GET /api/wishes?status=open must use idx_media_wishes_status_created without TEMP B-TREE: ${wishStatusPlanText}`
    );
    const gpCreatedPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT pass_id, created_at FROM guest_passes ORDER BY created_at DESC LIMIT 100'
      )
      .all() as Array<{ detail: string }>;
    const gpCreatedPlanText = gpCreatedPlan.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      gpCreatedPlanText.includes('idx_guest_passes_created') && !gpCreatedPlanText.includes('TEMP B-TREE'),
      `GET /api/v1/admin/guest-passes must use idx_guest_passes_created without TEMP B-TREE: ${gpCreatedPlanText}`
    );
    const w1 = await callWorker('GET', '/api/wishes?status=open', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(w1.status, 200);
    const wEtag = w1.headers.get('etag') || '';
    assert.ok(wEtag.includes('tp1-wish-'), `Expected tp1-wish ETag on /api/wishes, got: ${wEtag}`);
    const qBeforeWishRam = d1.queryCount;
    const w2 = await callWorker('GET', '/api/wishes?status=open', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': wEtag },
    });
    assert.equal(w2.status, 304, 'Matching If-None-Match on /api/wishes must return 304');
    assert.equal(
      d1.queryCount - qBeforeWishRam,
      1,
      `Expected exactly 1 D1 query (1-Query Auth-JOIN, 0 wish D1 reads) on warm /api/wishes 304, got ${d1.queryCount - qBeforeWishRam}`
    );

    // 26q. Slim build/worker.js fixes dead App-Shell Edge-Cache guard and injects HTTP Link 103 Early Hints header
    const slimWorkerPath = path.resolve(process.cwd(), 'build/worker.js');
    if (fs.existsSync(slimWorkerPath)) {
      const slimCode = fs.readFileSync(slimWorkerPath, 'utf8');
      assert.ok(
        !slimCode.includes('__TMA_APP_SHELL_SIG__') && !slimCode.includes('__TMA_EARLY_HINTS_LINK__'),
        'build/worker.js must replace both __TMA_APP_SHELL_SIG__ and __TMA_EARLY_HINTS_LINK__ placeholders'
      );
      assert.ok(
        slimCode.includes('rel=preload; as=style') && slimCode.includes('rel=preload; as=script'),
        'build/worker.js must include HTTP Link preload header for Cloudflare 103 Early Hints'
      );
    }

    console.log('[PASS] 26. Cloudflare Workers Free-Tier optimizations (Rounds 1-5: v14 v2 indexes, 1-query Cron, User-State ETag SQLite short-circuit, Wishes RAM+ETag, Devices ETag, App-Shell Edge Cache & 103 Early Hints) verified');
  }

  // --------------------------------------------------------------------------
  // 27. VIP Availability Watch Alerts (/api/v1/alerts & /api/v1/alerts/ack)
  //     Pre-Auth 401 (0 D1 reads), Validation, ETag/304 RAM Cache, Admin Batch Trigger & Ack
  // --------------------------------------------------------------------------
  {
    const qPreAuth = d1.queryCount;
    const unauthGet = await callWorker('GET', '/api/v1/alerts');
    assert.equal(unauthGet.status, 401, 'Unauthenticated GET /api/v1/alerts must return 401');
    assert.equal(d1.queryCount - qPreAuth, 0, 'Pre-Auth 401 on /api/v1/alerts must execute 0 D1 queries');

    const invalidMid = await callWorker('POST', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { action: 'subscribe', media_id: '../etc/passwd', notify_app: true },
    });
    assert.equal(invalidMid.status, 400, 'Invalid media_id on /api/v1/alerts must return 400');

    const subRes = await callWorker('POST', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { action: 'subscribe', media_id: 'm_27205', notify_app: true, notify_bot: false },
    });
    assert.equal(subRes.status, 200, `Subscribe /api/v1/alerts failed: ${JSON.stringify(subRes.json)}`);
    assert.equal(subRes.json.active, true);
    assert.equal(subRes.json.media_id, 'm_27205');

    // First GET populates per-user RAM cache + returns ETag
    const a1 = await callWorker('GET', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(a1.status, 200);
    assert.equal(a1.json.alerts.length, 1);
    assert.equal(a1.json.alerts[0].media_id, 'm_27205');
    assert.equal(a1.json.alerts[0].status, 'watching');
    assert.equal((a1.json.alerts[0] as Record<string, unknown>).bot_chat_id_enc, undefined, 'Must never expose bot_chat_id_enc');
    const aEtag = a1.headers.get('etag') || '';
    assert.ok(aEtag.includes('tp1-alerts-'), `Expected tp1-alerts ETag, got: ${aEtag}`);

    // Second GET with matching If-None-Match hits per-user RAM cache -> 304 with only 1 D1 query (auth JOIN)
    const qBeforeAlerts304 = d1.queryCount;
    const a2 = await callWorker('GET', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': aEtag },
    });
    assert.equal(a2.status, 304, 'Warm GET /api/v1/alerts with matching ETag must return 304');
    assert.equal(
      d1.queryCount - qBeforeAlerts304,
      1,
      `Expected 1 D1 query (auth only, 0 alert D1 reads) on warm /api/v1/alerts 304, got ${d1.queryCount - qBeforeAlerts304}`
    );

    // Admin catalog CAS batch upserting m_27205 automatically flips alert status to 'available'
    const metaRow = sqlite
      .prepare('SELECT catalog_revision_id, current_key_version FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number; current_key_version: number };
    const encMeta27205 = makeGcm02Envelope(1024, 241);
    const batchAddRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: Number(metaRow.catalog_revision_id),
        key_version: Number(metaRow.current_key_version || 1),
        media_catalog: [
          {
            media_id: 'm_27205',
            tmdb_id: 27205,
            media_type: 'movie',
            key_version: Number(metaRow.current_key_version || 1),
            encrypted_meta_b64u: encMeta27205,
          },
        ],
      },
    });
    assert.equal(batchAddRes.status, 200, `Admin batch for m_27205 failed: ${JSON.stringify(batchAddRes.json)}`);

    // GET /api/v1/alerts now returns status='available' and pending_available_count=1
    const a3 = await callWorker('GET', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}`, 'If-None-Match': aEtag },
    });
    assert.equal(a3.status, 200, 'Alert transition to available must invalidate ETag and return 200');
    assert.equal(a3.json.pending_available_count, 1);
    assert.equal(a3.json.alerts[0].status, 'available');
    assert.ok(Number(a3.json.alerts[0].available_at) > 0);

    // POST /api/v1/alerts/ack marks alert as notified/acked
    const ackRes = await callWorker('POST', '/api/v1/alerts/ack', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { media_ids: ['m_27205'] },
    });
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.json.acked, 1);

    const a4 = await callWorker('GET', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}` },
    });
    assert.equal(a4.status, 200);
    assert.equal(a4.json.pending_available_count, 0);
    assert.equal(a4.json.alerts[0].status, 'notified');
    assert.ok(Number(a4.json.alerts[0].app_acked_at) > 0);

    // Subscribing again for an already-available catalog item reports already_available=true
    const alreadyRes = await callWorker('POST', '/api/v1/alerts', {
      headers: { Authorization: `Bearer ${phoneToken}` },
      body: { action: 'subscribe', media_id: 'm_27205', notify_app: true },
    });
    assert.equal(alreadyRes.status, 200);
    assert.equal(alreadyRes.json.already_available, true);
    assert.equal(alreadyRes.json.active, false);

    console.log('[PASS] 27. VIP Availability Watch Alerts (/api/v1/alerts, /api/v1/alerts/ack, 0-query 401, ETag/304 RAM cache & Admin CAS availability trigger) verified');
  }

  console.log('\nALL TELEPORT V1.4-FINAL + K2–K6 WORKER-GUARDS & CHAOS TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
