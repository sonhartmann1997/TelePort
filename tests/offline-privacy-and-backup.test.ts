import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, generateKeyPairSync, webcrypto } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  bytesToBase64Url,
  base64UrlToBytes,
  encryptGcmV2Envelope,
} from '../src/crypto/teleport-crypto-v2';
import { decryptTelegramBackupContainerV2 } from '../scripts/admin-ops';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function createSqliteD1Shim(sqlite: DatabaseSync) {
  let readCount = 0;
  let writeCount = 0;
  let failWrites = false;

  function classify(sql: string) {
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
        classify(sql);
        const row = sqlite.prepare(sql).get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        classify(sql);
        const results = sqlite.prepare(sql).all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        classify(sql);
        const info = sqlite.prepare(sql).run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    getCounts() {
      return { reads: readCount, writes: writeCount };
    },
    resetCounts() {
      readCount = 0;
      writeCount = 0;
    },
    setFailWrites(v: boolean) {
      failWrites = v;
    },
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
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
      classify(sql);
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

function createMemoryKv() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string) {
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
    console.log('ALL_OFFLINE_PRIVACY_AND_BACKUP_TESTS_PASSED (6/6)');
  } finally {
    globalThis.fetch = originalFetch;
    base64UrlToBytes('AA'); // keep import live
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
