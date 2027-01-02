import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, generateKeyPairSync, webcrypto } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  bytesToBase64Url,
  bytesToHex,
  base64UrlToBytes,
  decryptGcmV2Envelope,
  encryptGcmV2Envelope,
  importGcmV2HkdfBaseKey,
} from '../src/crypto/teleport-crypto-v2';
import {
  bytesToBase64Url as bytesToBase64UrlLegacy,
  bytesToHex as bytesToHexLegacy,
  decryptGcmEnvelopeAuto,
  decryptGcmJsonAuto,
  encryptGcmJson,
} from '../src/crypto/teleport-crypto';
import { TelePortClientKeyring } from '../src/crypto/teleport-keyring';
import { TelePortCatalogSyncEngine } from '../src/catalog/teleport-catalog-sync';
import { decryptTelegramBackupContainerV2 } from '../scripts/admin-ops';
import { CatalogIdbStorage } from '../src/catalog/sync/idb-storage';
import {
  CATALOG_IDB_STORES,
  normalizeGermanTranslit,
  normalizeSearchText,
} from '../src/catalog/sync/types-and-helpers';
import {
  suggestSearchTypoCorrection,
  weightedKeyboardEditDistance,
} from '../src/catalog/sync/search-typo-engine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function createSqliteD1Shim(sqlite: DatabaseSync) {
  let readCount = 0;
  let writeCount = 0;
  let subrequestCount = 0;
  let failWrites = false;
  let sqlLog: string[] = [];

  function classify(sql: string) {
    sqlLog.push(sql);
    if (/^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(sql)) {
      writeCount++;
      if (failWrites && !/^\s*CREATE\b/i.test(sql)) {
        throw new Error('D1_ERROR: daily write limit exceeded');
      }
    } else {
      readCount++;
    }
  }

  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = Record<string, unknown>>() {
        subrequestCount++;
        classify(sql);
        const row = sqlite.prepare(sql).get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        subrequestCount++;
        classify(sql);
        const results = sqlite.prepare(sql).all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        subrequestCount++;
        classify(sql);
        const info = sqlite.prepare(sql).run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    getCounts() {
      return { reads: readCount, writes: writeCount, subrequests: subrequestCount };
    },
    getSqlLog() {
      return sqlLog.slice();
    },
    resetCounts() {
      readCount = 0;
      writeCount = 0;
      subrequestCount = 0;
      sqlLog = [];
    },
    setFailWrites(v: boolean) {
      failWrites = v;
    },
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      subrequestCount++;
      const out: Array<{ success: boolean; results?: unknown[]; meta?: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) {
          classify(s._sql);
          const st = sqlite.prepare(s._sql);
          if (/^\s*(SELECT|PRAGMA)/i.test(s._sql)) {
            out.push({ success: true, results: st.all(...(s._params as any[])) });
          } else {
            const info = st.run(...(s._params as any[]));
            out.push({ success: true, meta: { changes: Number(info.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async exec(sql: string) {
      subrequestCount++;
      classify(sql);
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

function createMemoryKv() {
  const store = new Map<string, string>();
  let getCount = 0;
  return {
    store,
    getReadCount() {
      return getCount;
    },
    resetReadCount() {
      getCount = 0;
    },
    async get(key: string, type?: string) {
      getCount++;
      const v = store.get(key);
      if (v === undefined) return null;
      if (type === 'json') return JSON.parse(v);
      return v;
    },
    async put(key: string, val: string) {
      store.set(key, String(val));
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(opts?: { prefix?: string }) {
      const prefix = opts?.prefix || '';
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

function buildSignedInitData(botToken: string, tgUserId: string, authDateSec: number): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDateSec));
  params.set('user', JSON.stringify({ id: Number(tgUserId), first_name: 'OfflineTester' }));
  const pairs: string[] = [];
  for (const [k, v] of params.entries()) pairs.push(`${k}=${v}`);
  pairs.sort();
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(pairs.join('\n')).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

async function createEd25519Signer() {
  const kp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const rawPub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  return {
    pubB64u: bytesToBase64Url(rawPub),
    async sign(msg: string): Promise<string> {
      const sig = await webcrypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(msg));
      return bytesToBase64Url(new Uint8Array(sig));
    },
  };
}

async function runSuite() {
  const workerMod = await import(path.join(REPO_ROOT, 'build/worker.js'));
  const workerFetch = workerMod.default.fetch.bind(workerMod.default);

  const sqlite = new DatabaseSync(':memory:');
  const dbShim = createSqliteD1Shim(sqlite);
  const kv = createMemoryKv();
  const adminKp = await createEd25519Signer();
  const botToken = '999999999:TEST_BOT_TOKEN_OFFLINE_PRIVACY_SUITE';
  const pepper = 'test-pepper-offline-privacy-2026';
  const sessionSecret = 'test-session-secret-offline-privacy-2026';
  const adminTgId = '777001';
  const userTgId = '888002';

  const env: Record<string, any> = {
    DB: dbShim,
    MOVIE_SAVED: kv,
    TELEGRAM_BOT_TOKEN: botToken,
    ADMIN_ID: adminTgId,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.pubB64u,
    USER_ID_PEPPER: pepper,
    SESSION_HMAC_SECRET: sessionSecret,
    TMDB_API_KEY: 'tmdb-test-key-offline-suite',
    STORAGE_CHANNEL_IDS: '-1001234567890',
  };

  const ctx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };
  let nonceSeq = 0;

  async function callWorker(
    method: string,
    pathname: string,
    opts: {
      headers?: Record<string, string>;
      body?: unknown;
      adminSign?: boolean;
      envOverride?: Record<string, any>;
    } = {}
  ) {
    const headers = new Headers(opts.headers || {});
    headers.set('CF-Connecting-IP', '198.51.100.77');
    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
    if (opts.adminSign) {
      const ts = String(Date.now());
      const nonce = `off_nonce_${++nonceSeq}_${Date.now()}`;
      const urlObj = new URL(`https://teleport.example.com${pathname}`);
      const canonical = [method.toUpperCase(), urlObj.pathname + urlObj.search, sha256Hex(rawBody), ts, nonce].join('\n');
      headers.set('X-Admin-Timestamp', ts);
      headers.set('X-Admin-Nonce', nonce);
      headers.set('X-Admin-Signature', await adminKp.sign(canonical));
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
    return { status: res.status, headers: res.headers, json, text };
  }

  // Intercept outgoing Telegram & TMDB fetches cleanly
  const originalFetch = globalThis.fetch;
  const tgCalls: Array<{ method: string; body: any; formData?: FormData }> = [];
  const tmdbCalls: Array<{ path: string; method: string }> = [];
  let tgNextMsgId = 500;
  let lastPinnedText = '';

  (globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://api.telegram.org/')) {
      const apiMethod = urlStr.split('/').pop() || '';
      if (init?.body instanceof FormData) {
        tgCalls.push({ method: apiMethod, body: null, formData: init.body });
        if (apiMethod === 'sendDocument') {
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: ++tgNextMsgId, document: { file_id: 'doc_fid_1' } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (apiMethod === 'editMessageMedia') {
          const editCount = tgCalls.filter((c) => c.method === 'editMessageMedia').length;
          if (editCount >= 2) {
            return new Response(
              JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: Number(init.body.get('message_id') || tgNextMsgId), document: { file_id: 'doc_fid_2' } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      } else {
        const parsed = init?.body ? JSON.parse(String(init.body)) : {};
        tgCalls.push({ method: apiMethod, body: parsed });
        if (apiMethod === 'copyMessage' || apiMethod === 'copyMessages') {
          return new Response(
            JSON.stringify({ ok: true, result: apiMethod === 'copyMessages' ? [{ message_id: ++tgNextMsgId }] : { message_id: ++tgNextMsgId } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (apiMethod === 'sendMessage') {
          lastPinnedText = String(parsed.text || '');
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: ++tgNextMsgId, text: lastPinnedText } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (apiMethod === 'editMessageText') {
          lastPinnedText = String(parsed.text || '');
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: parsed.message_id, text: lastPinnedText } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (apiMethod === 'pinChatMessage') {
          return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (apiMethod === 'getChat') {
          return new Response(
            JSON.stringify({
              ok: true,
              result: {
                id: parsed.chat_id,
                type: String(parsed.chat_id).startsWith('-100') ? 'channel' : 'private',
                pinned_message: lastPinnedText ? { message_id: tgNextMsgId, text: lastPinnedText } : undefined,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (urlStr.startsWith('https://api.themoviedb.org/3/')) {
      const u = new URL(urlStr);
      tmdbCalls.push({ path: u.pathname, method: String(init?.method || 'GET').toUpperCase() });
      if (u.pathname === '/3/authentication/token/new') {
        return new Response(
          JSON.stringify({ success: true, request_token: 'tmdb_req_tok_test_123' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input as any, init);
  };

  try {
    // Bootstrap an authenticated TMA session token (tp1s) for userTgId (admin first to init DB)
    const nowSec = Math.floor(Date.now() / 1000);
    const adminAuth = await callWorker('POST', '/api/auth/tma-session', {
      body: { initData: buildSignedInitData(botToken, adminTgId, nowSec) },
    });
    assert.equal(adminAuth.status, 200, `Admin TMA auth failed: ${adminAuth.text}`);
    const sessionToken = String(adminAuth.json.session_token || '');
    const callerUserHash = String(
      adminAuth.json.user_hash ||
        adminAuth.json.user?.user_hash ||
        (sqlite.prepare('SELECT user_hash FROM allowed_users LIMIT 1').get() as { user_hash?: string } | undefined)?.user_hash ||
        ''
    );
    assert.ok(sessionToken.startsWith('tp1s.'), 'Expected stateless tp1s session token');
    assert.ok(callerUserHash.length > 0, 'Expected non-empty callerUserHash');

    // Seed storage channel + slab route + catalog item via Admin CAS batch (populates KV head + KV slab route mirror!)
    const slabId = '0123456789abcdef0123456789abcdef';
    const meta0 = sqlite.prepare('SELECT catalog_revision_id, db_epoch_id FROM system_meta WHERE id = 1').get() as {
      catalog_revision_id: number;
      db_epoch_id: string;
    };
    const testKey32 = new Uint8Array(32).fill(0x42);
    const encMetaB64u = await encryptGcmV2Envelope(
      JSON.stringify({ title: 'SecretTestMovie550' }),
      testKey32,
      `v2|media_catalog|m_550|${Number(meta0.catalog_revision_id || 0) + 1}`,
      1024
    );
    const casRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        db_epoch_id: meta0.db_epoch_id,
        expected_catalog_revision_id: Number(meta0.catalog_revision_id || 0),
        key_version: 1,
        storage_channels: [
          {
            channel_id: '-1001234567890',
            role: 'storage',
            zone: 'eu-central',
            account_slot: 1,
            dc_id: 2,
            is_active: 1,
            is_writable: 1,
          },
        ],
        slabs: [
          {
            slab_id: slabId,
            role: 'data',
            channel_id: '-1001234567890',
            bot_api_message_id: 4242,
            slab_root_hex: 'a'.repeat(64),
            key_version: 1,
          },
        ],
        media_catalog: [
          {
            media_id: 'm_550',
            tmdb_id: 550,
            media_type: 'movie',
            key_version: 1,
            encrypted_meta_b64u: encMetaB64u,
          },
        ],
      },
    });
    assert.equal(casRes.status, 200, `Admin CAS failed: ${casRes.text}`);

    // -------------------------------------------------------------------------
    // 1. 0-D1-Read GET /api/v1/catalog/head (200 & 304) + KV Snapshot with DB=null
    // -------------------------------------------------------------------------
    dbShim.resetCounts();
    const unauthHead = await callWorker('GET', '/api/v1/catalog/head');
    assert.equal(unauthHead.status, 401);
    assert.equal(dbShim.getCounts().reads, 0, 'Unauthenticated /catalog/head must do 0 D1 reads');

    const headOk = await callWorker('GET', '/api/v1/catalog/head', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
    });
    assert.equal(headOk.status, 200, `0-D1 /catalog/head failed: ${headOk.text}`);
    assert.equal(headOk.headers.get('X-TP-D1-Reads'), '0');
    assert.ok(Number(headOk.json.catalog_head_rev) >= 1, 'Expected catalog_head_rev from KV head');
    assert.ok(headOk.json.db_epoch_id, 'Expected db_epoch_id from KV head');

    const head304 = await callWorker(
      'GET',
      `/api/v1/catalog/head?since_revision=${encodeURIComponent(String(headOk.json.catalog_head_rev))}&db_epoch_id=${encodeURIComponent(String(headOk.json.db_epoch_id))}`,
      {
        headers: { Authorization: `Bearer ${sessionToken}` },
        envOverride: { DB: null },
      }
    );
    assert.equal(head304.status, 304, 'Matching since_revision + db_epoch_id must return 304 Not Modified');
    const headEtag = headOk.headers.get('ETag') || '';
    assert.ok(headEtag.length > 0, 'Expected ETag header on /catalog/head');

    // Edge case: stale matching ETag when local client is behind (since_revision=0) MUST return 200, NEVER 304!
    const headLaggingEtag = await callWorker(
      'GET',
      `/api/v1/catalog/head?since_revision=0&db_epoch_id=${encodeURIComponent(String(headOk.json.db_epoch_id))}`,
      {
        headers: { Authorization: `Bearer ${sessionToken}`, 'If-None-Match': headEtag },
        envOverride: { DB: null },
      }
    );
    assert.equal(headLaggingEtag.status, 200, 'Lagging client with stale ETag must receive 200 (never false 304)');
    assert.equal(dbShim.getCounts().reads, 0, 'Authenticated /catalog/head must execute 0 D1 reads');

    // Also upload a KV snapshot manifest and verify GET /api/v1/catalog/snapshot works with DB=null (0 D1 reads)
    await kv.put(
      'tp_catalog_snapshot_v1:manifest',
      JSON.stringify({
        schema: 'teleport-kv-snapshot-v1',
        db_epoch_id: headOk.json.db_epoch_id,
        snapshot_rev: headOk.json.catalog_head_rev,
        parts: ['tp-snap-0001.bin'],
      })
    );
    const snapRes = await callWorker('GET', '/api/v1/catalog/snapshot', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
    });
    assert.equal(snapRes.status, 200, `0-D1 KV snapshot failed: ${snapRes.text}`);
    assert.equal(snapRes.json.schema, 'teleport-kv-snapshot-v1');
    console.log('[PASS] 1. 0-D1-Read /api/v1/catalog/head (200/304) & /api/v1/catalog/snapshot with DB=null verified');

    // -------------------------------------------------------------------------
    // 2. Bot Delivery succeeds under D1 write-limit AND when D1 is completely down (KV route fallback)
    // -------------------------------------------------------------------------
    const rawReject = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: { slab_id: slabId, target_chat_id: adminTgId, source_chat_id: '-1001234567890' },
    });
    assert.equal(rawReject.status, 400);
    assert.equal(rawReject.json?.error, 'RAW_ROUTING_FORBIDDEN');

    const badTarget = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: { slab_id: slabId, target_chat_id: userTgId },
    });
    assert.equal(badTarget.status, 403, `Foreign target_chat_id must be blocked in stateless fallback: ${badTarget.text}`);

    dbShim.setFailWrites(true);
    const quotaDelivery = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { slab_id: slabId, target_chat_id: adminTgId, force_refresh: true },
    });
    dbShim.setFailWrites(false);
    assert.equal(quotaDelivery.status, 200, `Delivery must succeed when D1 write quota exceeded: ${quotaDelivery.text}`);
    assert.equal(quotaDelivery.json.d1_write_skipped, true);

    const d1DownDelivery = await callWorker('POST', '/api/v1/stream/request-slab', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: { slab_id: slabId, target_chat_id: adminTgId, force_refresh: true },
    });
    assert.equal(d1DownDelivery.status, 200, `Delivery must succeed via KV slab fallback when DB=null: ${d1DownDelivery.text}`);
    assert.equal(d1DownDelivery.json.delivery_mode, 'kv_stateless_fallback');
    console.log('[PASS] 2. Bot delivery succeeds under D1 write-limit & DB=null KV fallback while preserving routing/chat guards');

    // -------------------------------------------------------------------------
    // 3. Zero-Knowledge Asymmetric X25519 Telegram D1 Backup (opaque tp_bk_*.bin + decryption roundtrip)
    // -------------------------------------------------------------------------
    const adminX25519 = generateKeyPairSync('x25519');
    const pubDer = adminX25519.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    const rawX25519Pub = new Uint8Array(pubDer.subarray(pubDer.length - 32));
    const privDer = adminX25519.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer;
    const rawX25519Priv = new Uint8Array(privDer.subarray(privDer.length - 32));

    const cfgSet = await callWorker('POST', '/api/v1/admin/backup/telegram-config', {
      adminSign: true,
      body: {
        enabled: true,
        cron_enabled: false,
        backup_chat_id: '-1009998887776',
        backup_x25519_pub_b64u: bytesToBase64Url(rawX25519Pub),
      },
    });
    assert.equal(cfgSet.status, 200, `Backup config failed: ${cfgSet.text}`);

    const beforeDocCount = tgCalls.filter((c) => c.method === 'sendDocument').length;
    const backupRun = await callWorker('POST', '/api/v1/admin/backup/telegram-now', {
      adminSign: true,
      body: {},
    });
    assert.equal(backupRun.status, 200, `Telegram ZK backup failed: ${backupRun.text}`);
    assert.equal(backupRun.json.ok, true);
    assert.ok(Number(backupRun.json.parts) >= 1 && Array.isArray(backupRun.json.uploaded_files) && backupRun.json.uploaded_files.length >= 1);

    const docCalls = tgCalls.filter((c) => c.method === 'sendDocument').slice(beforeDocCount);
    assert.equal(docCalls.length, 1, 'Expected 1 sendDocument upload');
    const fd = docCalls[0].formData!;
    const caption = String(fd.get('caption') || '');
    const docBlob = fd.get('document') as File;
    assert.match(docBlob.name, /^tp_bk_[0-9a-f]{16}\.bin$/, `Filename must be opaque: ${docBlob.name}`);
    assert.match(caption, /^tp:bk:v2:[0-9a-f]{16}/, `Caption must be opaque: ${caption}`);
    assert.ok(!caption.includes('media_catalog') && !caption.includes('m_550'), 'Caption must not leak table or media names');

    const containerBytes = new Uint8Array(await docBlob.arrayBuffer());
    const rawStr = Buffer.from(containerBytes).toString('utf8');
    assert.ok(!rawStr.includes('SecretTestMovie550') && !rawStr.includes('media_catalog'), 'Encrypted container must not leak plaintext payload');
    assert.equal(Buffer.from(containerBytes.subarray(0, 7)).toString('latin1'), 'TPBK2\x00\x01');
    const isCompressed = containerBytes[7] === 1;

    // Decrypt container with Admin X25519 Private Key (proves real asymmetric Zero-Knowledge roundtrip!)
    const ephPubRaw = containerBytes.subarray(8, 40);
    const iv = containerBytes.subarray(40, 52);
    const aadLen = new DataView(containerBytes.buffer, containerBytes.byteOffset + 52, 2).getUint16(0, false);
    const aadBytes = containerBytes.subarray(54, 54 + aadLen);
    const ct = containerBytes.subarray(54 + aadLen);
    const adminPrivKey = await webcrypto.subtle.importKey(
      'pkcs8',
      privDer,
      { name: 'X25519' },
      false,
      ['deriveBits']
    );
    const ephPubKey = await webcrypto.subtle.importKey(
      'raw',
      ephPubRaw,
      { name: 'X25519' },
      false,
      []
    );
    const sharedBits = new Uint8Array(
      await webcrypto.subtle.deriveBits({ name: 'X25519', public: ephPubKey }, adminPrivKey, 256)
    );
    const hkdfKey = await webcrypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const aesKey = await webcrypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: ephPubRaw,
        info: new TextEncoder().encode('teleport:v2:d1-tg-backup'),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const decryptedPadded = new Uint8Array(
      await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aadBytes },
        aesKey,
        ct
      )
    );
    const compLen = new DataView(decryptedPadded.buffer, decryptedPadded.byteOffset, 4).getUint32(0, false);
    const frameBytes = decryptedPadded.subarray(4, 4 + compLen);
    const decodedJsonText = isCompressed
      ? gunzipSync(frameBytes).toString('utf8')
      : Buffer.from(frameBytes).toString('utf8');
    const backupJson = JSON.parse(decodedJsonText);
    assert.equal(backupJson.schema, 2);
    assert.ok(Array.isArray(backupJson.tables?.media_catalog) && backupJson.tables.media_catalog.length >= 1);

    // Also verify the production offline CLI decryptor in scripts/admin-ops.ts!
    const cliDecrypted = await decryptTelegramBackupContainerV2(containerBytes, rawX25519Priv);
    assert.equal(cliDecrypted.payload.schema, 2);
    const tampered = new Uint8Array(containerBytes);
    tampered[tampered.length - 1] ^= 0xff;
    await assert.rejects(
      () => decryptTelegramBackupContainerV2(tampered, rawX25519Priv),
      'Tampered backup container must fail GCM auth tag verification'
    );
    rawX25519Priv.fill(0);
    console.log('[PASS] 3. Asymmetric X25519 Zero-Knowledge Telegram D1 Backup (opaque filename/caption + CLI offline decryptor + tamper check) verified');

    // -------------------------------------------------------------------------
    // 4. Privacy Purge POST /api/v1/user/state/purge
    // -------------------------------------------------------------------------
    const otherUserHash = 'other_user_hash_preserved_123';
    sqlite.prepare(
      'INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(otherUserHash, 'member', 'active', 0, Date.now(), Date.now());
    sqlite.prepare(
      'INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, key_version, encrypted_state_b64u, revision_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(callerUserHash, 'default', 'm_550', 0, 0, 1, 'enc_caller_wp', 1, Date.now());
    sqlite.prepare(
      'INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, key_version, encrypted_state_b64u, revision_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(otherUserHash, 'default', 'm_550', 0, 0, 1, 'enc_other_wp', 1, Date.now());
    sqlite.prepare(
      'INSERT INTO watchlist (user_hash, profile_id, media_id, key_version, encrypted_item_b64u, revision_id, is_deleted, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(callerUserHash, 'default', 'm_550', 1, 'enc_caller_wl', 1, 0, Date.now());

    const badPurge = await callWorker('POST', '/api/v1/user/state/purge', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { confirm: 'NOPE' },
    });
    assert.equal(badPurge.status, 400);

    const okPurge = await callWorker('POST', '/api/v1/user/state/purge', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { confirm: 'DELETE_MY_SERVER_DATA' },
    });
    assert.equal(okPurge.status, 200, `Purge failed: ${okPurge.text}`);
    assert.equal(okPurge.json.deleted_counts.watch_progress, 1);
    assert.equal(okPurge.json.deleted_counts.watchlist, 1);

    const otherRow = sqlite.prepare('SELECT user_hash FROM watch_progress WHERE user_hash = ?').get(otherUserHash);
    assert.ok(otherRow, 'Purge must NEVER delete another user’s rows');
    console.log('[PASS] 4. Atomic POST /api/v1/user/state/purge verified (caller wiped, other users isolated)');

    // -------------------------------------------------------------------------
    // 5. Stateless 0-D1 TMDB Proxy & Encrypted Editable Telegram Sync Post
    // -------------------------------------------------------------------------
    dbShim.resetCounts();
    const tmdbBad = await callWorker('POST', '/api/v1/user/tmdb-proxy', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: { action: 'arbitrary_ssrf' },
    });
    assert.equal(tmdbBad.status, 400);

    const tmdbTok = await callWorker('POST', '/api/v1/user/tmdb-proxy', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: { action: 'create_token' },
    });
    assert.equal(tmdbTok.status, 200, `TMDB proxy create_token failed: ${tmdbTok.text}`);
    assert.equal(tmdbTok.json.request_token, 'tmdb_req_tok_test_123');
    assert.ok(String(tmdbTok.json.approve_url).startsWith('https://www.themoviedb.org/authenticate/'));
    assert.equal(dbShim.getCounts().reads + dbShim.getCounts().writes, 0, 'TMDB proxy must execute 0 D1 queries');

    // Telegram Sync Post rejects plaintext
    const tgPlainReject = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        ciphertext_text: 'PLAINTEXT_MOVIE_LIST_LEAK',
      },
    });
    assert.equal(tgPlainReject.status, 400);
    assert.equal(tgPlainReject.json?.error, 'INVALID_ZERO_KNOWLEDGE_SYNC_PAYLOAD');

    // Reject foreign bot_chat target
    const tgForeignReject = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: userTgId,
        ciphertext_text: `TP-SYNC-V1:1:1700000000000:${'abcdef0123456789'.repeat(3)}`,
      },
    });
    assert.equal(tgForeignReject.status, 403);

    // Initial upsert sends + pins; second upsert edits same message_id in-place
    const tgCreate = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        ciphertext_text: `TP-SYNC-V1:1:1700000000000:${'abcdef0123456789'.repeat(3)}`,
        pin_message: true,
      },
    });
    assert.equal(tgCreate.status, 200, `TG sync create failed: ${tgCreate.text}`);
    assert.equal(tgCreate.json.edited, false);
    const createdMsgId = Number(tgCreate.json.message_id);
    assert.ok(createdMsgId > 0);

    const tgEdit = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        message_id: createdMsgId,
        ciphertext_text: `TP-SYNC-V1:2:1700000005000:${'fedcba9876543210'.repeat(3)}`,
      },
    });
    assert.equal(tgEdit.status, 200, `TG sync edit failed: ${tgEdit.text}`);
    assert.equal(tgEdit.json.edited, true);
    assert.equal(tgEdit.json.message_id, createdMsgId);

    // Edge case: custom_chat targeting server storage or backup infrastructure channel MUST be blocked (403)
    const tgInfraStorageReject = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'custom_chat',
        target_chat_id: '-1001234567890',
        ciphertext_text: `TP-SYNC-V1:1:1700000000000:${'abcdef0123456789'.repeat(3)}`,
      },
    });
    assert.equal(tgInfraStorageReject.status, 403);
    assert.equal(tgInfraStorageReject.json?.error, 'FORBIDDEN_SYNC_TARGET_CHAT');

    const tgInfraBackupReject = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'custom_chat',
        target_chat_id: '-1009998887776',
        ciphertext_text: `TP-SYNC-V1:1:1700000000000:${'abcdef0123456789'.repeat(3)}`,
      },
    });
    assert.equal(tgInfraBackupReject.status, 403);
    assert.equal(tgInfraBackupReject.json?.error, 'FORBIDDEN_SYNC_TARGET_CHAT');

    // Edge case: Document Mode create -> editMessageMedia -> unchanged ("message is not modified") without duplicate upload
    const docBefore = tgCalls.filter((c) => c.method === 'sendDocument').length;
    const tgDocCreate = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        ciphertext_doc_b64u: bytesToBase64Url(new Uint8Array(64).fill(0x5a)),
      },
    });
    assert.equal(tgDocCreate.status, 200, `TG doc sync create failed: ${tgDocCreate.text}`);
    assert.equal(tgDocCreate.json.format, 'document');
    assert.equal(tgDocCreate.json.edited, false);
    const docMsgId = Number(tgDocCreate.json.message_id);

    const tgDocEdit = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        message_id: docMsgId,
        ciphertext_doc_b64u: bytesToBase64Url(new Uint8Array(64).fill(0x5b)),
      },
    });
    assert.equal(tgDocEdit.status, 200, `TG doc edit failed: ${tgDocEdit.text}`);
    assert.equal(tgDocEdit.json.edited, true);

    const tgDocUnchanged = await callWorker('POST', '/api/v1/user/tg-sync-post', {
      headers: { Authorization: `Bearer ${sessionToken}` },
      envOverride: { DB: null },
      body: {
        action: 'upsert',
        mode: 'bot_chat',
        target_chat_id: adminTgId,
        message_id: docMsgId,
        ciphertext_doc_b64u: bytesToBase64Url(new Uint8Array(64).fill(0x5b)),
      },
    });
    assert.equal(tgDocUnchanged.status, 200, `TG doc unchanged edit failed: ${tgDocUnchanged.text}`);
    assert.equal(tgDocUnchanged.json.edited, true);
    assert.equal(tgDocUnchanged.json.unchanged, true);
    assert.equal(
      tgCalls.filter((c) => c.method === 'sendDocument').length,
      docBefore + 1,
      'Unchanged document edit must NOT re-upload a duplicate sendDocument'
    );

    assert.equal(dbShim.getCounts().reads + dbShim.getCounts().writes, 0, 'TG sync post must execute 0 D1 queries');
    console.log('[PASS] 5. Stateless 0-D1 TMDB proxy & encrypted editable Telegram Sync Post (text + doc mode + infra guard) verified');

    // -------------------------------------------------------------------------
    // 6. Frontend Scroll-Lock, Lower-Zone Sidebars, Zero-!important & Safe-DOM Static Guards
    // -------------------------------------------------------------------------
    const cssVars = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08a-2-tma-css-cinema-vars.js'), 'utf8');
    const cssPolish = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08b-3-tma-css-polish-body-shell.js'), 'utf8');
    const jsSidebar = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
    const jsLifecycle = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08c-1a-tma-js-bootstrap-dom-lifecycle.js'), 'utf8');
    const jsGrid = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08e-2-tma-js-search-collections-grid.js'), 'utf8');

    const scrollStart = cssVars.indexOf('html.tp-scroll-locked');
    const scrollLockBlock = cssVars.slice(scrollStart, cssVars.indexOf('.sidebar-body,', scrollStart));
    assert.ok(scrollStart > 0 && scrollLockBlock.length > 20 && !scrollLockBlock.includes('!important'), 'Scroll-lock CSS must not use !important');

    const sidebarVisStart = cssVars.indexOf('body.tp-detail-lower-zone :is(.catalog-edge-trigger-left');
    const sidebarVisBlock = cssVars.slice(sidebarVisStart, cssVars.indexOf('.tv-elevator-btn {', sidebarVisStart));
    assert.ok(sidebarVisStart > 0 && sidebarVisBlock.length > 50 && !sidebarVisBlock.includes('!important'), 'Sidebar lower-zone visibility CSS must not use !important');

    const cwStart = cssPolish.indexOf('.tp-cw-section {');
    const cwAndPrivCss = cssPolish.slice(cwStart, cssPolish.indexOf('@media (max-width: 960px)', cwStart));
    assert.ok(cwStart > 0 && cwAndPrivCss.includes('.tp-priv-warn-banner') && cwAndPrivCss.includes('.card-cw-microbar'));
    assert.ok(!cwAndPrivCss.includes('!important'), 'Continue Watching & Privacy CSS must not use !important');

    assert.ok(jsLifecycle.includes('tp-scroll-locked') && jsLifecycle.includes('tp-detail-lower-zone'));
    assert.ok(jsLifecycle.includes('MutationObserver'), 'Sidebar class MutationObserver guard must be present');
    const jsWishlist = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08c-5-tma-js-wishlist-grid-catalog.js'), 'utf8');
    assert.ok(
      jsWishlist.includes('isFixedElVisible') && !jsWishlist.includes('sb.offsetParent'),
      'Fixed sidebar touch-move guard must use getComputedStyle + getBoundingClientRect instead of broken offsetParent'
    );
    assert.ok(
      scrollLockBlock.includes('.modal-backdrop'),
      'Detail modal backdrop must pause background scroll while a sidebar is open'
    );
    const privacyFnBody = jsSidebar.slice(jsSidebar.indexOf('async function mountAccountPrivacySyncPanelClient()'));
    assert.ok(!privacyFnBody.includes('.innerHTML') && !privacyFnBody.includes('insertAdjacentHTML'), 'Privacy UI must use Safe DOM only');
    const cwFnBody = jsGrid.slice(
      jsGrid.indexOf('function mountContinueWatchingRowClient()'),
      jsGrid.indexOf('window.mountContinueWatchingRowClient = mountContinueWatchingRowClient;')
    );
    assert.ok(!cwFnBody.includes('.innerHTML') && !cwFnBody.includes('insertAdjacentHTML'), 'Continue Watching UI must use Safe DOM only');
    assert.ok(cwFnBody.includes('mount.dataset.cwSig'), 'Continue Watching rail must skip redundant DOM rebuilds via cwSig');
    const syncTs = fs.readFileSync(path.join(REPO_ROOT, 'src/catalog/teleport-catalog-sync.ts'), 'utf8');
    assert.ok(
      syncTs.includes('tp_lazy_sources_lru_v1') && syncTs.includes('last_state_digest') && syncTs.includes('tgSyncPushInFlight'),
      'CatalogSync must persist lazy sources LRU for D1-outage playback and deduplicate unchanged Telegram sync pushes'
    );
    console.log('[PASS] 6. Frontend scroll-lock, lower-zone sidebars, zero-!important, zero-reflow CW & offline LRU invariants verified');

    // -------------------------------------------------------------------------
    // 7. Edge Cache 0-KV Snapshot Parts, Metadata-Only Profiles 304, Sync Envelopes ETag & SW Pruning
    // -------------------------------------------------------------------------
    const prevCaches = (globalThis as any).caches;
    const edgeStore = new Map<string, Response>();
    let edgeDeleteCalls = 0;
    const mockDefaultCache = {
      async match(req: Request | string) {
        const k = typeof req === 'string' ? req : req.url;
        const hit = edgeStore.get(k);
        return hit ? hit.clone() : undefined;
      },
      async put(req: Request | string, res: Response) {
        const k = typeof req === 'string' ? req : req.url;
        edgeStore.set(k, res.clone());
      },
      async delete(req: Request | string) {
        const k = typeof req === 'string' ? req : req.url;
        edgeDeleteCalls++;
        return edgeStore.delete(k);
      },
    };
    (globalThis as any).caches = { default: mockDefaultCache };
    try {
      // 7a. Seed KV snapshot manifest + part, prime Edge Cache, wipe isolate RAM caches,
      //     and prove a fresh isolate serves BOTH manifest & ?rev=&epoch= part with 0 KV reads!
      const snapEpoch = String(
        (sqlite.prepare('SELECT db_epoch_id FROM system_meta WHERE id = 1').get() as any)?.db_epoch_id || 'epoch_test_1'
      );
      const snapPartPayload = JSON.stringify({
        schema: 1,
        items: [{ media_id: 'm_550', envelope_b64u: 'dummy_enc_env_550' }],
      });
      const snapPartHash = sha256Hex(snapPartPayload);
      const snapManifestPayload = {
        schema: 1,
        version: 1,
        envelope_version: '0x02',
        generated_at: new Date().toISOString(),
        key_version: 1,
        snapshot_rev: 42,
        snapshot_revision_id: 42,
        chunk_prefix: 'tp-snap-',
        db_epoch_id: snapEpoch,
        total_items: 1,
        parts: [{ file: 'tp-snap-0001.bin', sha256: snapPartHash, items_count: 1 }],
        chunks: [{ file: 'tp-snap-0001.bin', sha256: snapPartHash, items_count: 1 }],
        admin_sig_b64u: await adminKp.sign(`tp_snap_v1|${snapEpoch}|42|1|tp-snap-0001.bin:${snapPartHash}`),
      };
      await kv.put('tp_catalog_snapshot_v1:part:tp-snap-0001.bin', snapPartPayload);
      await kv.put('tp_catalog_snapshot_v1:manifest', JSON.stringify(snapManifestPayload));
      (globalThis as any).__tpV1KvSnapManifestCache?.delete(kv);
      (globalThis as any).__tpV1KvSnapPartCache?.delete(kv);

      // Cold fetch primes Edge Cache (manifest + part)
      const coldManifest = await callWorker('GET', '/api/v1/catalog/snapshot', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(coldManifest.status, 200, `Cold manifest failed: ${coldManifest.text}`);
      const coldPart = await callWorker(
        'GET',
        `/api/v1/catalog/snapshot/tp-snap-0001.bin?rev=42&epoch=${encodeURIComponent(snapEpoch)}`,
        { headers: { Authorization: `Bearer ${sessionToken}` } }
      );
      assert.equal(coldPart.status, 200, `Cold part failed: ${coldPart.text}`);
      await new Promise((r) => setTimeout(r, 10));

      // Simulate fresh isolate: clear isolate RAM caches, reset KV read counter
      (globalThis as any).__tpV1KvSnapManifestCache?.delete(kv);
      (globalThis as any).__tpV1KvSnapPartCache?.delete(kv);
      kv.resetReadCount();

      const freshManifest = await callWorker('GET', '/api/v1/catalog/snapshot', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(freshManifest.status, 200);
      assert.equal(kv.getReadCount(), 0, 'Fresh isolate manifest fetch must hit Edge Cache with 0 KV reads');

      const freshPart = await callWorker(
        'GET',
        `/api/v1/catalog/snapshot/tp-snap-0001.bin?rev=42&epoch=${encodeURIComponent(snapEpoch)}`,
        { headers: { Authorization: `Bearer ${sessionToken}` } }
      );
      assert.equal(freshPart.status, 200);
      assert.equal(kv.getReadCount(), 0, 'Fresh isolate ?rev=&epoch= part fetch must hit Edge Cache with 0 KV reads');

      // 7a-2. Fresh-isolate GET /api/v1/catalog/head hits Cloudflare Edge Cache (/kv-head/v1) with 0 KV reads & 0 D1 reads!
      await kv.put(
        'tp_catalog_head_v1',
        JSON.stringify({
          schema: 1,
          db_epoch_id: snapEpoch,
          catalog_head_rev: 42,
          snapshot_rev: 42,
          current_key_version: 1,
          min_write_key_version: 1,
          catalog_total: 1,
          kv_snapshot_available: true,
          updated_at: Date.now(),
        })
      );
      (globalThis as any).__tpV1KvHeadRamCache?.delete(kv);
      const coldHead = await callWorker('GET', '/api/v1/catalog/head', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(coldHead.status, 200, `Cold catalog head failed: ${coldHead.text}`);
      await new Promise((r) => setTimeout(r, 10));
      (globalThis as any).__tpV1KvHeadRamCache?.delete(kv);
      kv.resetReadCount();
      dbShim.resetCounts();
      const freshHead = await callWorker('GET', '/api/v1/catalog/head', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(freshHead.status, 200);
      assert.equal(freshHead.json.source, 'edge_kv_head', 'Fresh isolate /api/v1/catalog/head must hit Edge Cache');
      assert.equal(kv.getReadCount(), 0, 'Fresh isolate /api/v1/catalog/head must execute 0 KV reads');
      assert.equal(dbShim.getCounts().subrequests, 0, 'Fresh isolate /api/v1/catalog/head must execute 0 D1 subrequests');

      // Admin delete purges /kv-snap/v1/manifest AND /kv-head/v1 from Edge Cache immediately
      const deletesBefore = edgeDeleteCalls;
      const snapDel = await callWorker('POST', '/api/v1/admin/catalog/snapshot', {
        adminSign: true,
        body: { kind: 'delete' },
      });
      assert.equal(snapDel.status, 200, `Admin snapshot delete failed: ${snapDel.text}`);
      assert.ok(edgeDeleteCalls >= deletesBefore + 2, 'Admin snapshot delete must purge both manifest & head Edge Cache keys');

      // 7b. GET /api/user/profiles 1-round-trip batch + metadata-only 304 vs full 200
      sqlite.prepare(
        `CREATE TABLE IF NOT EXISTS user_profiles (
          user_hash TEXT NOT NULL,
          profile_id TEXT NOT NULL,
          key_version INTEGER NOT NULL DEFAULT 1,
          encrypted_profile_b64u TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_hash, profile_id)
        )`
      ).run();
      sqlite.prepare(
        `INSERT OR REPLACE INTO user_profiles (user_hash, profile_id, key_version, encrypted_profile_b64u, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(callerUserHash, 'kids_1', 1, 'enc_blob_payload_secret_123', 1700000100000);

      dbShim.resetCounts();
      const prof200 = await callWorker('GET', '/api/user/profiles', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(prof200.status, 200, `Profiles 200 failed: ${prof200.text}`);
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/user/profiles 200 must use 1 batched D1 round-trip');
      const profEtag = prof200.headers.get('etag');
      assert.ok(profEtag && profEtag.includes('tp1-prof-'), `Expected profile ETag, got ${profEtag}`);
      assert.equal(prof200.json.profiles.length, 1);
      assert.equal(prof200.json.profiles[0].encrypted_profile_b64u, 'enc_blob_payload_secret_123');

      dbShim.resetCounts();
      const prof304 = await callWorker('GET', '/api/user/profiles', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': profEtag!,
        },
      });
      assert.equal(prof304.status, 304, 'Matching If-None-Match on /api/user/profiles must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/user/profiles 304 must use 1 batched D1 round-trip');
      const profileQueriesOn304 = dbShim
        .getSqlLog()
        .filter((q) => /FROM\s+user_profiles/i.test(q));
      assert.ok(profileQueriesOn304.length >= 1, 'Expected metadata query on user_profiles');
      assert.ok(
        profileQueriesOn304.every((q) => !/encrypted_profile_b64u/i.test(q)),
        `304 path must NOT select encrypted_profile_b64u blob: ${profileQueriesOn304.join(' | ')}`
      );

      // 7c. GET /api/v1/envelopes/self 1-round-trip batch + synchronous ETag + 304
      dbShim.resetCounts();
      const env200 = await callWorker('GET', '/api/v1/envelopes/self', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(env200.status, 200, `Envelopes self 200 failed: ${env200.text}`);
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/envelopes/self 200 must use 1 batched D1 round-trip');
      const envEtag = env200.headers.get('etag');
      assert.ok(envEtag && envEtag.startsWith('"tp-env-'), `Expected envelopes ETag, got ${envEtag}`);
      dbShim.resetCounts();
      const env304 = await callWorker('GET', '/api/v1/envelopes/self', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': envEtag!,
        },
      });
      assert.equal(env304.status, 304, 'Matching If-None-Match on /api/v1/envelopes/self must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/envelopes/self 304 must use 1 batched D1 round-trip');

      // 7d. GET /api/v1/devices 1-round-trip batch + metadata-only 304 (no pubkeys selected)
      dbShim.resetCounts();
      const dev200 = await callWorker('GET', '/api/v1/devices', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(dev200.status, 200, `Devices 200 failed: ${dev200.text}`);
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/devices 200 must use 1 batched D1 round-trip');
      const devEtag = dev200.headers.get('etag');
      assert.ok(devEtag && devEtag.includes('tp1-dev-'), `Expected devices ETag, got ${devEtag}`);
      dbShim.resetCounts();
      const dev304 = await callWorker('GET', '/api/v1/devices', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': devEtag!,
        },
      });
      assert.equal(dev304.status, 304, 'Matching If-None-Match on /api/v1/devices must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/devices 304 must use 1 batched D1 round-trip');
      const devQueriesOn304 = dbShim.getSqlLog().filter((q) => /FROM\s+user_devices\s+WHERE/i.test(q));
      assert.ok(devQueriesOn304.length >= 1, 'Expected metadata query on user_devices');
      assert.ok(
        devQueriesOn304.every((q) => !/device_pubkey_b64u|enc_pub_key|enc_key_sig_b64u/i.test(q)),
        `Devices 304 path must NOT select public-key blobs: ${devQueriesOn304.join(' | ')}`
      );

      // 7e. GET /api/user/state 1-round-trip batch (both initial 200 & ETag 304)
      dbShim.resetCounts();
      const st200 = await callWorker('GET', '/api/user/state?profile_id=default&since_revision=0', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(st200.status, 200, `User state 200 failed: ${st200.text}`);
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/user/state 200 must use 1 batched D1 round-trip');
      const stEtag = st200.headers.get('etag');
      assert.ok(stEtag && stEtag.includes('tp1-us-'), `Expected user state ETag, got ${stEtag}`);
      dbShim.resetCounts();
      const st304 = await callWorker('GET', '/api/user/state?profile_id=default&since_revision=0', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': stEtag!,
        },
      });
      assert.equal(st304.status, 304, 'Matching If-None-Match on /api/user/state must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/user/state 304 must use 1 batched D1 round-trip');

      // 7f. Static guards for batched schema alters, combined cron VIP alert probe, ?rev=&epoch= client hint & SW hash pruning
      const d1Src = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/04-d1-database.js'), 'utf8');
      const guardsSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/09-1-teleport-v14-guards.js'), 'utf8');
      const commSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/09-2-teleport-v20-community.js'), 'utf8');
      const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
      assert.ok(
        d1Src.includes('hasDueVipAlerts') && d1Src.includes('FROM vip_watch_alerts'),
        'Combined cron fast probe must fold vip_watch_alerts existence check into 1 D1 query'
      );
      assert.ok(
        commSrc.includes('prefetchedHasDue = null') && commSrc.includes('prefetchedHasDue === false'),
        'VIP alert drain must respect prefetchedHasDue to save D1 subrequests on idle cron ticks'
      );
      assert.ok(
        guardsSrc.includes('missingAlters.map(([, , sql]) => rawDb.prepare(sql))') &&
          guardsSrc.includes('tailSchemaStmts'),
        'Additive schema migration must batch missing ALTER TABLE & trailing schema statements'
      );
      assert.ok(
        syncTs.includes('?rev=${encodeURIComponent(String(snapRev))}&epoch=${encodeURIComponent(snapEpochId)}'),
        'CatalogSync must pass ?rev=&epoch= hint on KV snapshot part requests for 0-KV-read Edge hits'
      );
      assert.ok(
        swSrc.includes('pruneSupersededHashedAsset') &&
          swSrc.includes('TP_REHYDRATE_STREAM') &&
          swSrc.includes('no-store'),
        'Service Worker must prune superseded content-hashed assets while preserving stream rehydration & no-store shell guards'
      );
      console.log('[PASS] 7. 0-KV Edge Snapshot & Head, 1-Round-Trip Auth+Read Batching (State/Profiles/Devices/Envelopes), Cron VIP Probe & SW Pruning verified');

      // -------------------------------------------------------------------------
      // 8. Round 3: 1-Round-Trip Cold Batching (Catalog/Sources/LazySources/Wishes/Alerts)
      //    + Parallel Client Decryption & Single-Transaction UserState IDB Batching
      // -------------------------------------------------------------------------
      sqlite.prepare('UPDATE system_meta SET catalog_revision_id = 42 WHERE id = 1').run();
      // 8a. Cold GET /api/wishes -> 1 D1 round-trip; warm RAM hit -> 1 D1 round-trip with 0 media_wishes queries
      sqlite.prepare(
        `CREATE TABLE IF NOT EXISTS media_wishes (
          wish_id TEXT PRIMARY KEY,
          user_hash TEXT NOT NULL,
          key_version INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'open',
          encrypted_wish_b64u TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`
      ).run();
      sqlite.prepare(
        `INSERT OR REPLACE INTO media_wishes (wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run('wish_r3_1', callerUserHash, 1, 'open', 'enc_wish_payload_1', Date.now(), Date.now());

      dbShim.resetCounts();
      const wishCold = await callWorker('GET', '/api/wishes?status=open', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(wishCold.status, 200, `Wishes cold failed: ${wishCold.text}`);
      assert.equal(dbShim.getCounts().subrequests, 1, 'Cold GET /api/wishes must use 1 batched D1 round-trip');
      assert.equal(wishCold.json.wishes.length, 1);

      dbShim.resetCounts();
      const wishWarm = await callWorker('GET', '/api/wishes?status=open', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(wishWarm.status, 200);
      assert.equal(dbShim.getCounts().subrequests, 1, 'Warm GET /api/wishes must use 1 D1 round-trip');
      assert.equal(
        dbShim.getSqlLog().filter((q) => /FROM\s+media_wishes/i.test(q)).length,
        0,
        'Warm RAM hit on GET /api/wishes must execute 0 media_wishes queries'
      );

      // 8b. Cold GET /api/media/:media_id/sources -> 1 D1 round-trip; warm RAM & 304 -> 0 media_sources queries
      sqlite.prepare(
        `INSERT OR REPLACE INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      ).run('m_550', 550, 0, 0, 42, 1, 'enc_sources_payload_550', Date.now());
      dbShim.resetCounts();
      const lazyCold = await callWorker('GET', '/api/media/m_550/sources?season=0&episode=0', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(lazyCold.status, 200, `Lazy sources cold failed: ${lazyCold.text}`);
      assert.equal(
        dbShim.getCounts().subrequests,
        1,
        'Cold GET /api/media/:id/sources must use 1 batched D1 round-trip'
      );
      const lazyEtag = lazyCold.headers.get('etag');
      assert.ok(lazyEtag && lazyEtag.includes('tp1-msrc-'), `Expected lazy sources ETag, got ${lazyEtag}`);

      dbShim.resetCounts();
      const lazy304 = await callWorker('GET', '/api/media/m_550/sources?season=0&episode=0', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': lazyEtag!,
        },
      });
      assert.equal(lazy304.status, 304, 'Matching If-None-Match on lazy sources must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, '304 lazy sources must use 1 D1 round-trip');
      assert.equal(
        dbShim.getSqlLog().filter((q) => /FROM\s+media_sources/i.test(q)).length,
        0,
        '304 lazy sources must execute 0 media_sources queries'
      );

      // 8c. Cold GET /api/v1/sources/sync -> 1 D1 round-trip and 0 D1 writes (no unconditional DDL!)
      dbShim.resetCounts();
      const srcSyncCold = await callWorker('GET', '/api/v1/sources/sync?since_revision=0&limit=50', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(srcSyncCold.status, 200, `Sources sync cold failed: ${srcSyncCold.text}`);
      assert.equal(
        dbShim.getCounts().subrequests,
        1,
        'Cold GET /api/v1/sources/sync must use 1 batched D1 round-trip'
      );
      assert.equal(
        dbShim.getCounts().writes,
        0,
        'Cold GET /api/v1/sources/sync must execute 0 D1 writes (no unconditional additive DDL)'
      );
      const srcSyncEtag = srcSyncCold.headers.get('etag');
      assert.ok(srcSyncEtag && srcSyncEtag.includes('tp1-src-'), `Expected sources sync ETag, got ${srcSyncEtag}`);
      dbShim.resetCounts();
      const srcSync304 = await callWorker('GET', '/api/v1/sources/sync?since_revision=0&limit=50', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': srcSyncEtag!,
        },
      });
      assert.equal(srcSync304.status, 304, 'Matching If-None-Match on /api/v1/sources/sync must return 304');
      assert.equal(
        dbShim.getSqlLog().filter((q) => /FROM\s+media_sources/i.test(q)).length,
        0,
        '304 /api/v1/sources/sync must execute 0 media_sources queries'
      );

      // 8d. Cold GET /api/v1/catalog/sync -> 1 D1 round-trip; 304 -> 0 media_catalog queries
      dbShim.resetCounts();
      const catSyncCold = await callWorker('GET', '/api/v1/catalog/sync?since_revision=0&limit=25', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(catSyncCold.status, 200, `Catalog sync cold failed: ${catSyncCold.text}`);
      assert.equal(
        dbShim.getCounts().subrequests,
        1,
        'Cold GET /api/v1/catalog/sync must use 1 batched D1 round-trip'
      );
      const catSyncEtag = catSyncCold.headers.get('etag');
      assert.ok(catSyncEtag && catSyncEtag.includes('tp1-'), `Expected catalog sync ETag, got ${catSyncEtag}`);
      dbShim.resetCounts();
      const catSync304 = await callWorker('GET', '/api/v1/catalog/sync?since_revision=0&limit=25', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': catSyncEtag!,
        },
      });
      assert.equal(catSync304.status, 304, 'Matching If-None-Match on /api/v1/catalog/sync must return 304');
      assert.equal(
        dbShim.getSqlLog().filter((q) => /FROM\s+media_catalog/i.test(q)).length,
        0,
        '304 /api/v1/catalog/sync must execute 0 media_catalog queries'
      );

      // 8e. Cold GET /api/v1/alerts -> 1 D1 round-trip; 304 -> 1 D1 round-trip with 0 vip_watch_alerts queries
      sqlite.prepare(
        `CREATE TABLE IF NOT EXISTS vip_watch_alerts (
          user_hash TEXT NOT NULL,
          media_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'watching',
          notify_bot INTEGER NOT NULL DEFAULT 1,
          notify_app INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          available_at INTEGER NOT NULL DEFAULT 0,
          bot_notified_at INTEGER NOT NULL DEFAULT 0,
          app_acked_at INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_hash, media_id)
        )`
      ).run();
      sqlite.prepare(
        `INSERT OR REPLACE INTO vip_watch_alerts (user_hash, media_id, status, notify_bot, notify_app, created_at)
         VALUES (?, ?, ?, 1, 1, ?)`
      ).run(callerUserHash, 'm_550', 'watching', Date.now());

      dbShim.resetCounts();
      const alertsCold = await callWorker('GET', '/api/v1/alerts', {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(alertsCold.status, 200, `Alerts cold failed: ${alertsCold.text}`);
      assert.equal(
        dbShim.getCounts().subrequests,
        1,
        'Cold GET /api/v1/alerts must use 1 batched D1 round-trip'
      );
      const alertsEtag = alertsCold.headers.get('etag');
      assert.ok(alertsEtag && alertsEtag.includes('tp1-alerts-'), `Expected alerts ETag, got ${alertsEtag}`);
      dbShim.resetCounts();
      const alerts304 = await callWorker('GET', '/api/v1/alerts', {
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'If-None-Match': alertsEtag!,
        },
      });
      assert.equal(alerts304.status, 304, 'Matching If-None-Match on /api/v1/alerts must return 304');
      assert.equal(dbShim.getCounts().subrequests, 1, 'Warm 304 GET /api/v1/alerts must use 1 D1 round-trip');
      assert.equal(
        dbShim.getSqlLog().filter((q) => /FROM\s+vip_watch_alerts/i.test(q)).length,
        0,
        'Warm RAM hit on GET /api/v1/alerts must execute 0 vip_watch_alerts queries'
      );

      // 8f. CatalogIdbStorage.applyUserStateBatch atomic batching & parallel decryption chunk guards
      const idbStorage = new CatalogIdbStorage();
      await idbStorage.applyUserStateBatch(
        [
          {
            progress_key: 'default:m_550:0:0',
            profile_id: 'default',
            media_id: 'm_550',
            season: 0,
            episode: 0,
            revision_id: 2,
            key_version: 1,
            updated_at: 1700000002000,
            state: { position_sec: 120, duration_sec: 6000, completed: false, updated_at: 1700000002000 },
            dirty: false,
            idempotency_key: '',
          },
          {
            progress_key: 'default:s_999:1:1',
            profile_id: 'default',
            media_id: 's_999',
            season: 1,
            episode: 1,
            revision_id: 1,
            key_version: 1,
            updated_at: 1700000001000,
            state: { position_sec: 50, duration_sec: 2400, completed: false, updated_at: 1700000001000 },
            dirty: false,
            idempotency_key: '',
          },
        ],
        [],
        [
          {
            watchlist_key: 'default:m_550',
            profile_id: 'default',
            media_id: 'm_550',
            revision_id: 2,
            key_version: 1,
            is_deleted: 0,
            updated_at: 1700000002000,
            item: { title: 'Fight Club', media_type: 'movie', added_at: 1700000002000, updated_at: 1700000002000 },
            dirty: false,
            idempotency_key: '',
          },
        ],
        []
      );
      await idbStorage.applyUserStateBatch([], ['default:s_999:1:1'], [], []);
      const allProg = await idbStorage.getAll<any>(CATALOG_IDB_STORES.WATCH_PROGRESS);
      const allWl = await idbStorage.getAll<any>(CATALOG_IDB_STORES.WATCHLIST);
      assert.equal(allProg.length, 1);
      assert.equal(allProg[0].progress_key, 'default:m_550:0:0');
      assert.equal(allWl.length, 1);
      assert.equal(allWl[0].watchlist_key, 'default:m_550');
      assert.ok(
        syncTs.includes('CATALOG_DECRYPT_CHUNK_SIZE = 16') &&
          syncTs.includes('USER_STATE_DECRYPT_CHUNK_SIZE = 16') &&
          syncTs.includes('applyUserStateBatch('),
        'CatalogSync must use bounded parallel micro-batch decryption and single-transaction applyUserStateBatch'
      );
      console.log('[PASS] 8. 1-Round-Trip Cold Batching (Catalog/Sources/LazySources/Wishes/Alerts), 0-DDL Sources Sync & Parallel Client Decrypt/IDB Batching verified');

      // -------------------------------------------------------------------------
      // 9. Round 4: Idle Cron D1 Probe Caching, LUT Base64URL RFC 4648 §3.5,
      //    Scoped HKDF V2 Decryption Fast Path & Search Typo Engine Parity
      // -------------------------------------------------------------------------
      // 9a. Exhaustive RFC 4648 §3.5 LUT base64UrlToBytes parity
      assert.deepEqual(base64UrlToBytes(''), new Uint8Array(0));
      for (const byteLen of [1, 2, 3, 4, 15, 16, 31, 32, 33, 64, 129]) {
        const sample = new Uint8Array(byteLen);
        for (let i = 0; i < byteLen; i++) sample[i] = (i * 73 + 19) & 0xff;
        const encoded = bytesToBase64Url(sample);
        assert.deepEqual(base64UrlToBytes(encoded), sample, `Round-trip failed for len=${byteLen}`);
      }
      // Invalid chars & length errors
      assert.throws(() => base64UrlToBytes('A'), /Invalid Base64URL length/);
      assert.throws(() => base64UrlToBytes('AAAAA'), /Invalid Base64URL length/);
      assert.throws(() => base64UrlToBytes('='), /Invalid unpadded Base64URL characters/);
      assert.throws(() => base64UrlToBytes('AA=='), /Invalid unpadded Base64URL characters/);
      assert.throws(() => base64UrlToBytes('AB+C'), /Invalid unpadded Base64URL characters/);
      assert.throws(() => base64UrlToBytes('AB/C'), /Invalid unpadded Base64URL characters/);
      assert.throws(() => base64UrlToBytes(' AB'), /Invalid unpadded Base64URL characters/);
      assert.throws(() => base64UrlToBytes('AB\u00e4D'), /Invalid unpadded Base64URL characters/);
      // Non-canonical trailing bits: mod === 2 ('AB' has v1=1 -> low 4 bits != 0) & mod === 3 ('AAB' has v2=1 -> low 2 bits != 0)
      assert.throws(() => base64UrlToBytes('AB'), /Non-canonical Base64URL trailing bits/);
      assert.throws(() => base64UrlToBytes('AP'), /Non-canonical Base64URL trailing bits/);
      assert.throws(() => base64UrlToBytes('AAB'), /Non-canonical Base64URL trailing bits/);
      assert.throws(() => base64UrlToBytes('AAD'), /Non-canonical Base64URL trailing bits/);
      assert.deepEqual(base64UrlToBytes('AA'), new Uint8Array([0]));
      assert.deepEqual(base64UrlToBytes('AQ'), new Uint8Array([1]));
      assert.deepEqual(base64UrlToBytes('AAA'), new Uint8Array([0, 0]));
      assert.deepEqual(base64UrlToBytes('AAE'), new Uint8Array([0, 1]));

      // 9b. Scoped HKDF CryptoKey reuse + decryptGcmEnvelopeAuto / decryptGcmJsonAuto parity & fail-closed guards
      const masterKey32 = new Uint8Array(32);
      for (let i = 0; i < 32; i++) masterKey32[i] = (i * 17 + 3) & 0xff;
      const wrongKey32 = new Uint8Array(32).fill(0x5a);
      const hkdfKey = await importGcmV2HkdfBaseKey(masterKey32);
      const wrongHkdfKey = await importGcmV2HkdfBaseKey(wrongKey32);
      const catPayload = { title: 'König der Löwen', year: 1994, genres: ['Animation', 'Abenteuer'] };
      const aadV2Cat = 'tp-v2|cat|m_8587|kv:1|rev:42';
      const envV2Cat = await encryptGcmV2Envelope(
        JSON.stringify(catPayload),
        masterKey32,
        aadV2Cat,
        BUCKET_SIZE_CATALOG
      );
      const decStrNoCache = await decryptGcmV2Envelope(envV2Cat, masterKey32, aadV2Cat, BUCKET_SIZE_CATALOG);
      const decStrCached = await decryptGcmV2Envelope(envV2Cat, masterKey32, aadV2Cat, BUCKET_SIZE_CATALOG, 512 * 1024, {
        hkdfBaseKey: hkdfKey,
      });
      assert.equal(decStrCached, decStrNoCache);
      const decJsonCached = await decryptGcmJsonAuto<typeof catPayload>({
        masterKey: masterKey32,
        envelopeB64u: envV2Cat,
        aadV2: aadV2Cat,
        aadV1: 'legacy-aad',
        bucketSize: BUCKET_SIZE_CATALOG,
        maxInflateBytes: 512 * 1024,
        hkdfBaseKey: hkdfKey,
      });
      assert.deepEqual(decJsonCached, catPayload);
      const decBytesCached = await decryptGcmEnvelopeAuto({
        masterKey: masterKey32,
        envelopeB64u: envV2Cat,
        aadV2: aadV2Cat,
        aadV1: 'legacy-aad',
        bucketSize: BUCKET_SIZE_CATALOG,
        maxInflateBytes: 512 * 1024,
        hkdfBaseKey: hkdfKey,
      });
      assert.equal(new TextDecoder().decode(decBytesCached), decStrNoCache);
      // Fail-closed: wrong HKDF key and wrong AAD must still reject with GCM_V2_KCOMMIT_MISMATCH
      await assert.rejects(
        () =>
          decryptGcmJsonAuto({
            masterKey: masterKey32,
            envelopeB64u: envV2Cat,
            aadV2: aadV2Cat,
            aadV1: 'legacy-aad',
            bucketSize: BUCKET_SIZE_CATALOG,
            maxInflateBytes: 512 * 1024,
            hkdfBaseKey: wrongHkdfKey,
          }),
        /GCM_V2_KCOMMIT_MISMATCH/
      );
      await assert.rejects(
        () =>
          decryptGcmJsonAuto({
            masterKey: masterKey32,
            envelopeB64u: envV2Cat,
            aadV2: 'tp-v2|cat|m_8587|kv:1|rev:43',
            aadV1: 'legacy-aad',
            bucketSize: BUCKET_SIZE_CATALOG,
            maxInflateBytes: 512 * 1024,
            hkdfBaseKey: hkdfKey,
          }),
        /GCM_V2_KCOMMIT_MISMATCH/
      );
      // Legacy 0x01 envelope must still work seamlessly even when hkdfBaseKey is supplied
      const envV1Legacy = await encryptGcmJson(masterKey32, catPayload, 'tp-v1|cat|m_8587|1');
      const decLegacy = await decryptGcmJsonAuto<typeof catPayload>({
        masterKey: masterKey32,
        envelopeB64u: envV1Legacy,
        aadV2: aadV2Cat,
        aadV1: 'tp-v1|cat|m_8587|1',
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: 512 * 1024,
        hkdfBaseKey: hkdfKey,
      });
      assert.deepEqual(decLegacy, catPayload);

      // 9c. Search normalization & typo-engine parity (incl. >128-char scratch resize)
      assert.equal(normalizeSearchText('  Shōgun   2024 '), 'shogun 2024');
      assert.equal(normalizeSearchText('  Fight   Club '), 'fight club');
      assert.equal(normalizeGermanTranslit('Ärzte für GROẞE Löwen'), 'aerzte fuer grosse loewen');
      assert.equal(normalizeGermanTranslit('Shōgun'), 'shogun');
      assert.equal(weightedKeyboardEditDistance('inception', 'inceptoin', 3), 0.65);
      assert.equal(weightedKeyboardEditDistance('batman', 'batnan', 3), 0.55);
      assert.equal(
        weightedKeyboardEditDistance('a'.repeat(140) + 'b', 'a'.repeat(140) + 'p', 3),
        0.7
      );
      const candList = [
        'König der Löwen',
        'Inception',
        'Der Herr der Ringe: Die Gefährten',
        'Vinland Saga',
        'Fight Club',
      ];
      assert.equal(
        suggestSearchTypoCorrection('koenig der loewen', { candidateTitles: candList, resultCount: 0 })?.suggestedQuery,
        'König der Löwen'
      );
      assert.equal(
        suggestSearchTypoCorrection('Inceptoin', { candidateTitles: candList, resultCount: 0 })?.suggestedQuery,
        'Inception'
      );
      assert.equal(
        suggestSearchTypoCorrection('starwars', { candidateTitles: candList, resultCount: 0 })?.suggestedQuery,
        'Star Wars'
      );
      assert.equal(
        suggestSearchTypoCorrection('Vin Diesel', { candidateTitles: candList, resultCount: 0 }),
        null,
        'Vin Diesel must never be rewritten'
      );

      // 9d. Idle cron D1 probe caching & daily cleanup single-probe folding guards
      const schedSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'worker-modules/09-0c-teleport-v1-catalog-admin-scheduled.js'),
        'utf8'
      );
      assert.ok(
        d1Src.includes('cronProbeTierByDb') &&
          d1Src.includes('CREATE TABLE IF NOT EXISTS vip_watch_alerts'),
        '04-d1-database.js must include vip_watch_alerts in base DDL and cache cron probe tier per DB'
      );
      assert.ok(
        schedSrc.includes('has_stale_alerts') &&
          schedSrc.includes('[tpV1Scheduled] Daily cleanup probe failed:'),
        '09-0c must fold stale alert probe into single daily cleanup query while keeping fail-safe warning'
      );
      console.log('[PASS] 9. Idle Cron D1 Probe Caching, LUT Base64URL RFC 4648 §3.5, Scoped HKDF V2 Fast Path & Search Typo Engine Parity verified');

      // -------------------------------------------------------------------------
      // 10. Round 5: Cold-Isolate Catalog Head Pre-Seeding, Top-K Stable Local
      //     Catalog Search, LUT Base64URL/Hex Encoders & Single-Pass TV Nav
      // -------------------------------------------------------------------------
      // 10a. Exact RFC 4648 unpadded Base64URL & lowercase hex parity against Node Buffer
      for (let len = 0; len <= 67; len++) {
        const b = new Uint8Array(len);
        for (let i = 0; i < len; i++) b[i] = (i * 41 + len * 7) & 0xff;
        const expectedB64u = Buffer.from(b).toString('base64url');
        const expectedHex = Buffer.from(b).toString('hex');
        assert.equal(bytesToBase64Url(b), expectedB64u, `v2 bytesToBase64Url mismatch at len=${len}`);
        assert.equal(bytesToBase64UrlLegacy(b), expectedB64u, `legacy bytesToBase64Url mismatch at len=${len}`);
        assert.equal(bytesToHex(b), expectedHex, `v2 bytesToHex mismatch at len=${len}`);
        assert.equal(bytesToHexLegacy(b), expectedHex, `legacy bytesToHex mismatch at len=${len}`);
      }

      // 10b. searchLocalCatalog Top-K stable min-heap parity & umlaut/digraph exactness
      const searchKr = new TelePortClientKeyring();
      const searchEng = new TelePortCatalogSyncEngine(searchKr);
      const cmap = (searchEng as any).catalogMap as Map<string, any>;
      const addMockEntry = (id: string, title: string, year: number, updatedAt: number, vote: number, mediaType: 'movie' | 'tv' = 'movie') => {
        const built = (searchEng as any).buildSearchableStrings({ title, year, genres: ['Drama'], vote_average: vote }, mediaType);
        cmap.set(id, {
          media_id: id,
          tmdb_id: Number(id.replace(/\D+/g, '') || 1),
          media_type: mediaType,
          revision_id: 1,
          key_version: 1,
          updated_at: updatedAt,
          meta: { title, year, genres: ['Drama'], vote_average: vote },
          quality_badges: { is4k: false, hdr: null, resolution: null, languages: [], badges: [] },
          search_norm: built.norm,
          search_de_norm: built.deNorm,
          title_norm: built.titleNorm,
          orig_title_norm: built.origTitleNorm,
          genres_norm: built.genresNorm,
          year_str: built.yearStr,
        });
      };
      addMockEntry('m_1', 'Ärger im Paradies', 2021, 1000, 7.5);
      addMockEntry('m_2', 'König der Löwen', 1994, 2000, 8.5);
      addMockEntry('m_3', 'Inception', 2010, 3000, 8.8);
      addMockEntry('tv_4', 'Breaking Bad', 2008, 3000, 9.5, 'tv');
      for (let i = 10; i < 400; i++) {
        // Intentional score ties every 5 items to verify stable insertion-order tie-breaking!
        addMockEntry(`m_${i}`, `Chronicle Part ${i}`, 2000 + (i % 25), 5000 + Math.floor(i / 5), (i % 10));
      }
      // Non-umlaut title must share exact reference between search_norm and search_de_norm
      assert.strictEqual(cmap.get('m_3').search_norm, cmap.get('m_3').search_de_norm);
      assert.notEqual(cmap.get('m_1').search_norm, cmap.get('m_1').search_de_norm);
      // Partial digraph "erg" must still match "Ärger im Paradies"
      assert.equal(searchEng.searchLocalCatalog('erg', { limit: 10 })[0]?.media_id, 'm_1');
      assert.equal(searchEng.searchLocalCatalog('koenig', { limit: 10 })[0]?.media_id, 'm_2');
      assert.equal(searchEng.searchLocalCatalog('inception', { limit: 10 })[0]?.media_id, 'm_3');
      assert.equal(searchEng.searchLocalCatalog('serie', { limit: 10 })[0]?.media_id, 'tv_4');
      // Top-K heap (offset=5, limit=25 => topK=30 <= 256) MUST match full sort (limit=500) bit-for-bit!
      const heapEmpty = searchEng.searchLocalCatalog('', { offset: 5, limit: 25 }).map((e) => e.media_id);
      const fullEmpty = searchEng.searchLocalCatalog('', { offset: 0, limit: 500 }).slice(5, 30).map((e) => e.media_id);
      assert.deepEqual(heapEmpty, fullEmpty, 'Top-K heap must match full stable sort on empty query with score ties');
      const heapBroad = searchEng.searchLocalCatalog('chronicle', { offset: 10, limit: 30 }).map((e) => e.media_id);
      const fullBroad = searchEng.searchLocalCatalog('chronicle', { offset: 0, limit: 500 }).slice(10, 40).map((e) => e.media_id);
      assert.deepEqual(heapBroad, fullBroad, 'Top-K heap must match full stable sort on broad query with score ties');

      // 10c. Cold-isolate catalog head pre-seed & single-pass TV spatial nav guards
      const authBootSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'worker-modules/09-0a-teleport-v1-auth-bootstrap.js'),
        'utf8'
      );
      const spatialMoveSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'worker-modules/08k-2-tma-js-spatial-dpad-movement.js'),
        'utf8'
      );
      assert.ok(
        d1Src.includes('tpV1SeedCatalogHeadCacheFromMeta(meta)') &&
          authBootSrc.includes('function tpV1SeedCatalogHeadCacheFromMeta(meta)'),
        'Cold isolate schema check must piggyback system_meta head fields into tpV1CatalogHeadCache'
      );
      assert.ok(
        !spatialMoveSrc.includes('b.getBoundingClientRect().right - a.getBoundingClientRect().right'),
        'TV spatial nav must not call getBoundingClientRect() inside Array.prototype.sort comparator'
      );
      console.log('[PASS] 10. Cold-Isolate Head Pre-Seed, Top-K Stable Local Search, LUT Base64URL/Hex & Single-Pass TV Nav verified');

      // -------------------------------------------------------------------------
      // 11. Round 6: Single-Tx IndexedDB Hydration & Atomic Catalog+Meta Commit,
      //     Batched D1 Admin Devices-Directory CTE, Zero-BigInt-Loop SW 128-Bit
      //     Counter Parity & 3-Phase Zero-Reflow Marquee Batching
      // -------------------------------------------------------------------------
      // 11a. CatalogIdbStorage single-transaction hydration (8 -> 1 tx) & atomic catalog+meta commit (2 -> 1 tx)
      {
        const storesMap = new Map<string, Map<string, unknown>>([
          ['media_catalog', new Map()],
          ['watch_progress', new Map()],
          ['watchlist', new Map()],
          ['sync_meta', new Map()],
        ]);
        const keyPathMap = new Map<string, string>([
          ['media_catalog', 'media_id'],
          ['watch_progress', 'progress_key'],
          ['watchlist', 'watchlist_key'],
          ['sync_meta', 'key'],
        ]);
        let txCount = 0;
        let lastTxStores: string[] = [];
        const fakeIdb = {
          open() {
            const req: Record<string, unknown> = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
            const db = {
              objectStoreNames: { contains: (n: string) => storesMap.has(n) },
              createObjectStore: (n: string) => ({ createIndex() {} }),
              close() {},
              transaction(storeNames: string | string[], _mode: string) {
                txCount++;
                lastTxStores = Array.isArray(storeNames) ? [...storeNames] : [storeNames];
                const ops: Array<() => void> = [];
                const tx: Record<string, unknown> = {
                  oncomplete: null,
                  onerror: null,
                  onabort: null,
                  objectStore(name: string) {
                    const m = storesMap.get(name)!;
                    const kp = keyPathMap.get(name) || 'key';
                    return {
                      put(val: Record<string, unknown>) {
                        const r: Record<string, unknown> = { onsuccess: null };
                        ops.push(() => { m.set(String(val[kp]), structuredClone(val)); (r.onsuccess as (() => void) | null)?.(); });
                        return r;
                      },
                      delete(k: string) {
                        const r: Record<string, unknown> = { onsuccess: null };
                        ops.push(() => { m.delete(String(k)); (r.onsuccess as (() => void) | null)?.(); });
                        return r;
                      },
                      get(k: string) {
                        const r: Record<string, unknown> = { result: undefined, onsuccess: null };
                        ops.push(() => { r.result = m.get(String(k)); (r.onsuccess as (() => void) | null)?.(); });
                        return r;
                      },
                      getAll() {
                        const r: Record<string, unknown> = { result: [], onsuccess: null };
                        ops.push(() => { r.result = Array.from(m.values()); (r.onsuccess as (() => void) | null)?.(); });
                        return r;
                      },
                    };
                  },
                };
                queueMicrotask(() => {
                  for (const fn of ops) fn();
                  (tx.oncomplete as (() => void) | null)?.();
                });
                return tx;
              },
            };
            req.result = db;
            queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
            return req;
          },
        };
        const prevIdb = (globalThis as any).indexedDB;
        (globalThis as any).indexedDB = fakeIdb;
        try {
          const eng6 = new TelePortCatalogSyncEngine(new TelePortClientKeyring());
          const st6 = (eng6 as any).storage;
          txCount = 0;
          await st6.applyCatalogBatch(
            [
              {
                media_id: 'm_601',
                tmdb_id: 601,
                media_type: 'movie',
                revision_id: 42,
                key_version: 1,
                updated_at: Date.now(),
                meta: { title: 'Atomic Test', year: 2025 },
                quality_badges: { is4k: false, hdr: null, resolution: null, languages: [], badges: [] },
                search_norm: 'atomic test 2025',
                search_de_norm: 'atomic test 2025',
              },
            ],
            [],
            [
              { key: 'catalog_cursor_rev', value: 42, updated_at: Date.now() },
              { key: 'db_epoch_id', value: 'ep_atomic_6', updated_at: Date.now() },
            ]
          );
          assert.equal(txCount, 1, 'applyCatalogBatch with metaUpdates must execute in 1 single readwrite transaction');
          assert.deepEqual(lastTxStores, ['media_catalog', 'sync_meta']);

          txCount = 0;
          await eng6.hydrateFromIndexedDb();
          assert.equal(txCount, 1, 'hydrateFromIndexedDb must execute in 1 single readonly transaction instead of 8');
          assert.equal(lastTxStores.length, 4);
          assert.equal((eng6 as any).catalogMap.size, 1);
          assert.equal((eng6 as any).cachedCatalogCursorRev, 42);
          assert.equal((eng6 as any).cachedDbEpochId, 'ep_atomic_6');
        } finally {
          (globalThis as any).indexedDB = prevIdb;
        }
      }

      // 11b. SW deriveAes256CtrSeekParams 128-bit Big-Endian byte-carry parity (Golden Vector, >8 GiB, 128-bit wrap)
      {
        const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
        const swCtx: Record<string, unknown> = {
          self: { addEventListener() {} },
          Uint8Array,
          BigInt,
          Number,
          Math,
          RangeError,
          Map,
          Set,
          Object,
          Array,
          Promise,
          Date,
          caches: { open: async () => ({}) },
        };
        vm.runInNewContext(swSrc, swCtx);
        const deriveFn = swCtx.deriveAes256CtrSeekParams as (
          iv: Uint8Array,
          off: number
        ) => { alignedOffset: number; intraBlockSkip: number; blockIndex: bigint; counterBlock: Uint8Array };
        const toBig = swCtx.bytes16ToBigIntBE as (iv: Uint8Array) => bigint;
        const fromBig = swCtx.bigIntToBytes16BE as (v: bigint) => Uint8Array;
        const mask128 = (1n << 128n) - 1n;

        const testVectors: Array<{ iv: Uint8Array; offset: number }> = [
          {
            iv: Uint8Array.from([0x6b, 0xc1, 0xbe, 0xe2, 0x2e, 0x40, 0x9f, 0x96, 0xe9, 0x3d, 0x7e, 0x11, 0x72, 0xcb, 0x17, 0x2a]),
            offset: 209715207, // Golden Vector (200 MB + 7B)
          },
          {
            iv: Uint8Array.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0, 0, 0, 0, 0, 0, 0, 0]),
            offset: 8_589_934_599, // 8 GiB + 7B
          },
          {
            iv: new Uint8Array(16).fill(0xff),
            offset: 16, // Full 128-bit wraparound -> 0x00..00
          },
          {
            iv: Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe]),
            offset: 64 + 13, // Carry across all 16 bytes + intraBlockSkip=13
          },
          {
            iv: new Uint8Array(16).fill(0xab),
            offset: 0,
          },
        ];
        for (const tv of testVectors) {
          const got = deriveFn(tv.iv, tv.offset);
          const offBig = BigInt(tv.offset);
          const expectedBlockIdx = offBig / 16n;
          const expectedCounter = fromBig((toBig(tv.iv) + expectedBlockIdx) & mask128);
          assert.equal(got.intraBlockSkip, Number(offBig % 16n));
          assert.equal(got.alignedOffset, tv.offset - got.intraBlockSkip);
          assert.equal(got.blockIndex, expectedBlockIdx);
          assert.deepEqual(Array.from(got.counterBlock), Array.from(expectedCounter));
        }
      }

      // 11c. Batched D1 admin devices-directory CTE & 3-phase marquee batching static guards
      {
        const pairSrc = fs.readFileSync(
          path.join(REPO_ROOT, 'worker-modules/09-0b-teleport-v1-pairing-devices-envelopes.js'),
          'utf8'
        );
        const gridSrc = fs.readFileSync(
          path.join(REPO_ROOT, 'worker-modules/08c-5-tma-js-wishlist-grid-catalog.js'),
          'utf8'
        );
        assert.ok(
          pairSrc.includes('const dirBatch = await rawDb.batch([metaStmt, rawDb.prepare(dirSql)]);') &&
            pairSrc.includes('FROM key_envelopes WHERE status = \'active\' AND device_id != \'*\' GROUP BY user_hash, device_id) ked'),
          'devices-directory must batch meta + single-pass derived-table aggregate query in 1 D1 round-trip'
        );
        assert.ok(
          gridSrc.includes('Phase 1 (Batch Write)') &&
            gridSrc.includes('Phase 2 (Batch Read)') &&
            gridSrc.includes('Phase 3 (Batch Write)'),
          'refreshModalAndEpisodeMarquees must separate DOM writes and reads into 3 phases to avoid N reflows'
        );
      }

      console.log('[PASS] 11. Single-Tx IDB Hydration/Commit, Batched D1 Admin Directory CTE, SW 128-Bit Carry Parity & Zero-Reflow Marquee verified');

      // -------------------------------------------------------------------------
      // 12. Round 7: Zero-Copy Binary 0x02 Snapshot Decryption, 1-Round-Trip
      //     /api/v1/referrals Batching, ASCII ISO-Date Sort & 2-Phase Track Hydration
      // -------------------------------------------------------------------------
      // 12a. Zero-copy Uint8Array 0x02 decryption parity & fail-closed guards
      {
        const snapKey = new Uint8Array(32).fill(0x5b);
        const snapAad = 'v2|catalog_snapshot|part:1|1|77';
        const samplePayload = JSON.stringify([
          { media_id: 'm_701', title: 'Zero-Copy Snapshot Test', year: 2026 },
        ]);
        const envB64u = await encryptGcmV2Envelope(samplePayload, snapKey, snapAad, BUCKET_SIZE_USER_STATE);
        const envBytes = base64UrlToBytes(envB64u);
        const hkdfBase = await importGcmV2HkdfBaseKey(snapKey);
        const decFromStr = await decryptGcmV2Envelope(envB64u, snapKey, snapAad, BUCKET_SIZE_USER_STATE, 1024 * 1024, {
          hkdfBaseKey: hkdfBase,
        });
        const decFromBin = await decryptGcmV2Envelope(envBytes, snapKey, snapAad, BUCKET_SIZE_USER_STATE, 1024 * 1024, {
          hkdfBaseKey: hkdfBase,
        });
        assert.equal(decFromBin, samplePayload);
        assert.equal(decFromBin, decFromStr);

        // Tampered KCOMMIT byte must still fail closed with GCM_V2_KCOMMIT_MISMATCH on Uint8Array path
        const tampered = new Uint8Array(envBytes);
        tampered[30] ^= 0xff;
        await assert.rejects(
          () => decryptGcmV2Envelope(tampered, snapKey, snapAad, BUCKET_SIZE_USER_STATE, 1024 * 1024, { hkdfBaseKey: hkdfBase }),
          /GCM_V2_KCOMMIT_MISMATCH/
        );
        // Unaligned raw Uint8Array must fail closed before HKDF/GCM
        await assert.rejects(
          () => decryptGcmV2Envelope(envBytes.subarray(0, envBytes.byteLength - 1), snapKey, snapAad, BUCKET_SIZE_USER_STATE),
          /GCM_V2_ENVELOPE_UNALIGNED/
        );
      }

      // 12b. Static guards for 1-round-trip referrals batch, ASCII ISO sort & 2-phase track image hydration
      {
        const k2Src = fs.readFileSync(
          path.join(REPO_ROOT, 'worker-modules/09-3-teleport-k2-vip-keys.js'),
          'utf8'
        );
        const discSrc = fs.readFileSync(
          path.join(REPO_ROOT, 'worker-modules/08e-1-tma-js-discover-provider-filters.js'),
          'utf8'
        );
        const trackSrc = fs.readFileSync(
          path.join(REPO_ROOT, 'worker-modules/08e-2-tma-js-search-collections-grid.js'),
          'utf8'
        );
        assert.ok(
          k2Src.includes('const buildReferralReadStmts = (uh, did) =>') &&
            k2Src.includes('({ user_hash, device_id }) => buildReferralReadStmts(user_hash, device_id)'),
          'GET /api/v1/referrals must batch auth + allowed_users + referral_invites + user_devices in 1 D1 round-trip'
        );
        assert.ok(
          discSrc.includes('function compareIsoDateStrClient(aDate, bDate)') &&
            !discSrc.slice(discSrc.indexOf('function sortMediaItemsLocallyClient'), discSrc.indexOf('function applySortValue')).includes('.localeCompare('),
          'sortMediaItemsLocallyClient must use ASCII ISO-date compare instead of slow localeCompare'
        );
        assert.ok(
          trackSrc.includes('Phase 1 (Batch Read): measure all pending images') &&
            trackSrc.includes('Phase 2 (Batch Write): hydrate visible images'),
          'hydrateVisibleHorizontalTrackImagesClient must batch DOM reads before writes'
        );
      }

      console.log('[PASS] 12. Zero-Copy Binary 0x02 Snapshot Decryption, 1-Round-Trip Referrals Batch, ASCII ISO Sort & 2-Phase Track Hydration verified');

      // -------------------------------------------------------------------------
      // 13. Round 8: SW O(log N) Chunk Span Search, Concurrent Seam Chunk Fetch,
      //     1-RT D1 Guest-Pass / Vault-Config / Curator-Envelope & 1-TX AAD Rebind
      // -------------------------------------------------------------------------
      // 13a & 13b. Service Worker binary search parity + concurrent multi-chunk seam assembly
      {
        const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
        const swCtx: Record<string, unknown> = {
          self: { addEventListener: () => {}, clients: { matchAll: async () => [] } },
          console,
          crypto: webcrypto,
          Uint8Array,
          ArrayBuffer,
          BigInt,
          Number,
          Math,
          String,
          Error,
          RangeError,
          DOMException,
          AbortController,
          Map,
          Set,
          Object,
          Array,
          Promise,
          Date,
          setTimeout,
          clearTimeout,
          caches: { open: async () => ({}) },
        };
        vm.runInNewContext(swSrc, swCtx);
        const normalizeMetaFn = swCtx.normalizeStreamMeta as (raw: any) => any;
        const resolveSpansFn = swCtx.resolveOverlappingChunkSpans as (
          chunks: any[],
          readStart: number,
          readLength: number
        ) => Array<{ chunkIndex: number; chunkLocalOffset: number; byteLength: number; destOffset: number }>;

        // Build 4,096 contiguous 2-MiB chunks (8 GiB total)
        const rawChunks4k: Array<{ uri: string; size: number; offset: number }> = [];
        const chunkSize = 2 * 1024 * 1024;
        for (let i = 0; i < 4096; i++) {
          rawChunks4k.push({ uri: `tg://chunk/${i}`, size: chunkSize, offset: i * chunkSize });
        }
        const meta4k = normalizeMetaFn({
          source_id: 'src_4k_test',
          orig_mime_type: 'video/mp4',
          total_size: 4096 * chunkSize,
          chunks: rawChunks4k,
        });
        assert.equal(meta4k.chunks._nonOverlappingSorted, true, 'Non-overlapping sorted chunks must set _nonOverlappingSorted=true');

        // Linear reference implementation to prove 100% parity
        const linearResolve = (chunks: any[], start: number, len: number) => {
          const end = start + len;
          const out: Array<{ chunkIndex: number; chunkLocalOffset: number; byteLength: number; destOffset: number }> = [];
          for (let i = 0; i < chunks.length; i++) {
            const c = chunks[i];
            const cEnd = c.offset + c.size;
            if (!(c.size > 0) || cEnd <= start) continue;
            if (c.offset >= end) break;
            const os = Math.max(start, c.offset);
            const oe = Math.min(end, cEnd);
            if (oe > os) {
              out.push({ chunkIndex: i, chunkLocalOffset: os - c.offset, byteLength: oe - os, destOffset: os - start });
            }
          }
          return out;
        };

        const probeRanges: Array<[number, number]> = [
          [0, 512 * 1024],
          [chunkSize - 1024, 2048], // exact 2-chunk seam
          [2047 * chunkSize + 123, 512 * 1024], // mid-movie
          [4094 * chunkSize + chunkSize - 100, chunkSize + 200], // 3-chunk seam near end
          [4095 * chunkSize, chunkSize], // exact last chunk
          [4096 * chunkSize, 1024], // past EOF -> empty
        ];
        for (const [rs, rl] of probeRanges) {
          const got = Array.from(resolveSpansFn(meta4k.chunks, rs, rl), (s) => ({
            chunkIndex: s.chunkIndex,
            chunkLocalOffset: s.chunkLocalOffset,
            byteLength: s.byteLength,
            destOffset: s.destOffset,
          }));
          assert.deepEqual(got, linearResolve(meta4k.chunks, rs, rl), `Binary search mismatch at offset=${rs} len=${rl}`);
        }

        // Overlapping chunks must set _nonOverlappingSorted=false and fall back cleanly
        const overlapMeta = normalizeMetaFn({
          source_id: 'src_overlap',
          orig_mime_type: 'video/mp4',
          total_size: 2048,
          chunks: [
            { uri: 'tg://a', offset: 0, size: 1500 },
            { uri: 'tg://b', offset: 1000, size: 1048 },
          ],
        });
        assert.equal(overlapMeta.chunks._nonOverlappingSorted, false);
        assert.equal(resolveSpansFn(overlapMeta.chunks, 1200, 100).length, 2);

        // 13b. Concurrent seam fetch: prove span[1] dispatches BEFORE span[0] resolves, exact stitching, short-read truncation & abort propagation
        const seamMeta = normalizeMetaFn({
          source_id: 'src_seam',
          orig_mime_type: 'video/mp4',
          total_size: 300,
          chunks: [
            { uri: 'tg://c0', offset: 0, size: 100 },
            { uri: 'tg://c1', offset: 100, size: 100 },
            { uri: 'tg://c2', offset: 200, size: 100 },
          ],
        });
        let dispatchedCount = 0;
        let maxInFlight = 0;
        let currentInFlight = 0;
        const resolvers: Array<() => void> = [];
        let shortReadMode = false;
        let failSecondMode = false;
        let abortedSiblingCount = 0;
        swCtx.fetchChunkSliceFromClient = (
          _ev: unknown,
          _sid: string,
          _meta: unknown,
          span: { chunkIndex: number; byteLength: number },
          sig?: AbortSignal
        ) =>
          new Promise<Uint8Array>((resolve, reject) => {
            dispatchedCount++;
            currentInFlight++;
            if (currentInFlight > maxInFlight) maxInFlight = currentInFlight;
            const onAbort = () => {
              abortedSiblingCount++;
              currentInFlight = Math.max(0, currentInFlight - 1);
              reject(new DOMException('Aborted', 'AbortError'));
            };
            if (sig) {
              sig.addEventListener('abort', onAbort, { once: true });
            }
            const finish = () => {
              if (sig) sig.removeEventListener('abort', onAbort);
              currentInFlight = Math.max(0, currentInFlight - 1);
              if (failSecondMode && span.chunkIndex === 1) {
                reject(new Error('CHUNK_1_FAILED'));
                return;
              }
              const fillByte = 0x10 + span.chunkIndex;
              const outLen = shortReadMode && span.chunkIndex === 0 ? Math.max(1, span.byteLength - 5) : span.byteLength;
              resolve(new Uint8Array(outLen).fill(fillByte));
            };
            resolvers.push(finish);
            // Once all spans in this call have been queued concurrently, release them in reverse order
            if (resolvers.length >= 2) {
              const queued = resolvers.splice(0, resolvers.length);
              if (failSecondMode) {
                // Reject span 1 while span 0 is still pending -> must abort span 0!
                queued[1]();
              } else {
                queueMicrotask(() => {
                  for (let k = queued.length - 1; k >= 0; k--) queued[k]();
                });
              }
            }
          });
        const assembleFn = swCtx.assembleRangeAcrossChunks as (
          ev: unknown,
          sid: string,
          meta: unknown,
          start: number,
          len: number,
          sig?: AbortSignal
        ) => Promise<Uint8Array>;

        const stitched = await assembleFn({}, 'src_seam', seamMeta, 80, 40);
        assert.equal(dispatchedCount, 2);
        assert.equal(maxInFlight, 2, 'Seam-crossing spans must dispatch concurrently (maxInFlight=2)');
        assert.equal(stitched.byteLength, 40);
        assert.ok(stitched.subarray(0, 20).every((b) => b === 0x10), 'First 20B from chunk 0');
        assert.ok(stitched.subarray(20, 40).every((b) => b === 0x11), 'Next 20B from chunk 1');

        // Short-read on chunk 0 must truncate at 15B (never leaving zero-byte hole before chunk 1)
        shortReadMode = true;
        const truncated = await assembleFn({}, 'src_seam', seamMeta, 80, 40);
        assert.equal(truncated.byteLength, 15, 'Short read in chunk 0 must stop before chunk 1 with no zero-byte hole');
        assert.ok(truncated.every((b) => b === 0x10));

        // Failure in span 1 must abort pending sibling span 0 immediately
        shortReadMode = false;
        failSecondMode = true;
        abortedSiblingCount = 0;
        resolvers.length = 0;
        await assert.rejects(() => assembleFn({}, 'src_seam', seamMeta, 80, 40), /CHUNK_1_FAILED/);
        assert.equal(abortedSiblingCount, 1, 'Failing one seam chunk fetch must abort sibling in-flight chunk fetches');
      }

      // 13c. Live Worker 1-RT D1 batching checks (guest-pass, vault/config, curator envelope) & 1-TX AAD rebind guard
      {
        const nowTs = Date.now();
        sqlite.prepare(
          `INSERT OR REPLACE INTO guest_passes (pass_id, owner_user_hash, token_hash, device_id, label, wrapped_readonly_app_key_b64u, is_revoked, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
        ).run('gp_r8_1', callerUserHash, 'gp_tok_hash_r8_1', 'dev_guest_1', 'Living Room', 'wrapped_ro_key_r8_1', nowTs + 86400_000, nowTs);

        dbShim.resetCounts();
        const gpRes = await callWorker('GET', '/api/v1/user/guest-pass', {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        assert.equal(gpRes.status, 200, `GET /api/v1/user/guest-pass failed: ${gpRes.text}`);
        assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/user/guest-pass must use 1 batched D1 round-trip');
        assert.equal(gpRes.json.guest_passes.length, 1);

        // Cold GET /api/v1/tma/vault/config -> 1 batched D1 round-trip + 304 ETag parity
        (globalThis as any).__tpV1VaultMetaCache?.delete(dbShim);
        dbShim.resetCounts();
        const vcfg200 = await callWorker('GET', '/api/v1/tma/vault/config', {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        assert.equal(vcfg200.status, 200, `GET /api/v1/tma/vault/config failed: ${vcfg200.text}`);
        assert.equal(dbShim.getCounts().subrequests, 1, 'Cold GET /api/v1/tma/vault/config must use 1 batched D1 round-trip');
        const vcfgEtag = vcfg200.headers.get('etag');
        assert.ok(vcfgEtag && vcfgEtag.startsWith('"tp-vcfg-'));
        dbShim.resetCounts();
        const vcfg304 = await callWorker('GET', '/api/v1/tma/vault/config', {
          headers: { Authorization: `Bearer ${sessionToken}`, 'If-None-Match': vcfgEtag! },
        });
        assert.equal(vcfg304.status, 304, 'Matching If-None-Match on vault/config must return 304');
        assert.equal(dbShim.getCounts().subrequests, 1, 'Warm GET /api/v1/tma/vault/config 304 must use 1 D1 round-trip');

        // GET /api/v1/curators/self/envelope -> 1 batched D1 round-trip
        sqlite.prepare('UPDATE allowed_users SET role = ? WHERE user_hash = ?').run('admin', callerUserHash);
        sqlite.prepare(
          `INSERT OR REPLACE INTO curator_key_envelopes (user_hash, device_id, wrapped_ingest_priv_b64u, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(callerUserHash, 'dev_test_1', 'wrapped_curator_secret_b64u', nowTs, nowTs);
        dbShim.resetCounts();
        const curEnvRes = await callWorker('GET', '/api/v1/curators/self/envelope', {
          headers: { Authorization: `Bearer ${sessionToken}`, 'X-Device-Id': 'dev_test_1' },
        });
        assert.equal(curEnvRes.status, 200, `GET /api/v1/curators/self/envelope failed: ${curEnvRes.text}`);
        assert.equal(dbShim.getCounts().subrequests, 1, 'GET /api/v1/curators/self/envelope must use 1 batched D1 round-trip');
        assert.equal(curEnvRes.json.wrapped_ingest_priv_b64u, 'wrapped_curator_secret_b64u');

        // Static guard for 1-TX markAllLocalUserStateDirtyForAadRebind
        const rebindBlock = syncTs.slice(
          syncTs.indexOf('private async markAllLocalUserStateDirtyForAadRebind'),
          syncTs.indexOf('private async flushDirtyUserState')
        );
        assert.ok(
          rebindBlock.includes('await this.storage.applyUserStateBatch(dirtyProgress, [], dirtyWatchlist, [])') &&
            !rebindBlock.includes('await this.storage.put('),
          'markAllLocalUserStateDirtyForAadRebind must commit all dirty user state in 1 atomic IDB transaction'
        );
      }

      console.log('[PASS] 13. SW O(log N) Chunk Span Search, Concurrent Seam Fetch, 1-RT D1 Guest-Pass/Vault-Config/Curator-Envelope & 1-TX AAD Rebind verified');
      console.log('ALL_OFFLINE_PRIVACY_AND_BACKUP_TESTS_PASSED (13/13)');
    } finally {
      (globalThis as any).caches = prevCaches;
    }
  } finally {
    globalThis.fetch = originalFetch;
    base64UrlToBytes('AA'); // keep import live
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
