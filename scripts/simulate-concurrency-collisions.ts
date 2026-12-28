import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import {
  INFLATE_MAX_CATALOG_BYTES,
  INFLATE_MAX_USER_STATE_BYTES,
  buildCatalogAadV2,
  buildProgressAadV2,
  buildSourcesAadV2,
  buildWatchlistAadV2,
} from '../src/crypto/teleport-crypto';
import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  SLAB_TOTAL_SIZE,
  assertValidContractId,
  bytesToBase64Url,
  decryptGcmV2Envelope,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveX25519PublicKeyRaw,
  ed25519SignRaw,
  encodeWrappedUserKeyPayload,
  encryptGcmV2Envelope,
  unwrapKeyEnvelopeV2,
  utf8ToBytes,
  wrapKeyEnvelopeV2,
} from '../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../src/catalog/teleport-catalog-sync';
import type { TelePortClientKeyring } from '../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules } from './build-worker.mjs';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (location: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      run(...args: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
      get(...args: unknown[]): Record<string, unknown> | undefined;
      all(...args: unknown[]): Record<string, unknown>[];
    };
  };
};

// Polyfill WebCrypto globally if absent
if (!globalThis.crypto || !globalThis.crypto.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

interface WorkerDefaultExport {
  fetch(
    request: Request,
    env: Record<string, unknown>,
    ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
  ): Promise<Response>;
}

const WORKER_ORIGIN = 'https://sim.teleport.local';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Real SQLite 3.54-backed Cloudflare D1 binding shim.
 * - Executes `.batch(stmts)` atomically inside `BEGIN IMMEDIATE ... COMMIT` (matching D1).
 * - Injects `yieldTick()` around every single query so concurrent Promises maximally interleave
 *   between separate SQL calls (exposing any non-atomic read-modify-write race!).
 */
function createSqliteD1Shim(sqlite: InstanceType<typeof DatabaseSync>) {
  const normalizeArg = (val: unknown): unknown => {
    if (val === undefined) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    return val;
  };

  const makeStmt = (sql: string, boundArgs: unknown[] = []) => {
    const stmtObj = {
      _sql: sql,
      _args: boundArgs,
      bind(...args: unknown[]) {
        return makeStmt(sql, args.map(normalizeArg));
      },
      async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
        await yieldTick();
        const row = sqlite.prepare(sql).get(...boundArgs);
        if (!row) return null;
        if (col) return (row[col] as T) ?? null;
        return { ...row } as T;
      },
      async all<T = Record<string, unknown>>(): Promise<{
        success: boolean;
        results: T[];
        meta: { changes: number };
      }> {
        await yieldTick();
        const trimmed = sql.trim().toUpperCase();
        const returnsRows =
          trimmed.startsWith('SELECT') ||
          trimmed.startsWith('PRAGMA') ||
          trimmed.includes('RETURNING');
        if (returnsRows) {
          const rows = sqlite.prepare(sql).all(...boundArgs).map((r) => ({ ...r })) as T[];
          return { success: true, results: rows, meta: { changes: 0 } };
        }
        const info = sqlite.prepare(sql).run(...boundArgs);
        return { success: true, results: [], meta: { changes: Number(info.changes) } };
      },
      async run(): Promise<{
        success: boolean;
        results: unknown[];
        meta: { changes: number; last_row_id: number };
      }> {
        await yieldTick();
        const info = sqlite.prepare(sql).run(...boundArgs);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
          },
        };
      },
    };
    return stmtObj;
  };

  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async exec(sql: string) {
      await yieldTick();
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
      await yieldTick();
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const st of stmts) {
          const trimmed = st._sql.trim().toUpperCase();
          const returnsRows =
            trimmed.startsWith('SELECT') ||
            trimmed.startsWith('PRAGMA') ||
            trimmed.includes('RETURNING');
          if (returnsRows) {
            const rows = sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r }));
            out.push({ success: true, results: rows, meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(st._sql).run(...st._args);
            out.push({
              success: true,
              results: [],
              meta: { changes: Number(info.changes) },
            });
          }
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return out;
    },
  };
}

function createEdgeCacheShim() {
  const store = new Map<string, Response>();
  const keyOf = (req: Request | string): string =>
    typeof req === 'string' ? req : `${req.method}:${req.url}`;
  const defaultCache = {
    async match(req: Request | string): Promise<Response | undefined> {
      const hit = store.get(keyOf(req));
      return hit ? hit.clone() : undefined;
    },
    async put(req: Request | string, res: Response): Promise<void> {
      store.set(keyOf(req), res.clone());
    },
    async delete(req: Request | string): Promise<boolean> {
      return store.delete(keyOf(req));
    },
    _entries: store,
  };
  (globalThis as unknown as { caches: { default: typeof defaultCache } }).caches = {
    default: defaultCache,
  };
  return defaultCache;
}

async function hmacSha256(keyStr: string, msgStr: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(keyStr),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msgStr));
  return new Uint8Array(sig);
}

async function signTpSessionToken(
  sessionSecret: string,
  payload: Record<string, unknown>
): Promise<string> {
  const bodyB64u = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `tp1s.${bodyB64u}`;
  const sig = await hmacSha256(sessionSecret, signingInput);
  return `${signingInput}.${bytesToBase64Url(sig)}`;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function generateEd25519Pair() {
  const seed32 = crypto.getRandomValues(new Uint8Array(32));
  const rawPub = deriveEd25519PublicKeyRaw(seed32);
  const publicKeyB64u = bytesToBase64Url(rawPub);
  assert.equal(publicKeyB64u.length, 43, 'Ed25519 public key must be 43 unpadded Base64URL chars');
  return {
    seed32,
    publicKeyB64u,
    async sign(msg: string): Promise<string> {
      const sig = ed25519SignRaw(seed32, utf8ToBytes(msg));
      return bytesToBase64Url(sig);
    },
  };
}

interface SimDeviceIdentity {
  userHash: string;
  deviceId: string;
  edSeed32: Uint8Array;
  edPubB64u: string;
  xPriv32: Uint8Array;
  xPubB64u: string;
  encKeySigB64u: string;
  devicePsk32: Uint8Array;
  sign(msg: string): string;
}

async function createSimDeviceIdentity(
  userHash: string,
  deviceId: string,
  userPsk32: Uint8Array
): Promise<SimDeviceIdentity> {
  assertValidContractId(userHash, 'user_hash');
  assertValidContractId(deviceId, 'device_id');

  const edSeed32 = crypto.getRandomValues(new Uint8Array(32));
  const edPub32 = deriveEd25519PublicKeyRaw(edSeed32);
  const edPubB64u = bytesToBase64Url(edPub32);

  let xPriv32 = crypto.getRandomValues(new Uint8Array(32));
  let xPub32 = deriveX25519PublicKeyRaw(xPriv32);
  let xPubB64u = bytesToBase64Url(xPub32);
  while (xPubB64u === edPubB64u) {
    xPriv32 = crypto.getRandomValues(new Uint8Array(32));
    xPub32 = deriveX25519PublicKeyRaw(xPriv32);
    xPubB64u = bytesToBase64Url(xPub32);
  }

  assert.equal(edPubB64u.length, 43, 'device_pubkey_b64u must be 43 unpadded Base64URL chars');
  assert.equal(xPubB64u.length, 43, 'enc_pub_key must be 43 unpadded Base64URL chars');
  assert.notEqual(edPubB64u, xPubB64u, 'device_pubkey_b64u and enc_pub_key must be independent');

  const bindMsg = `TP_ENC_BIND:${deviceId}:${xPubB64u}`;
  const encKeySigB64u = bytesToBase64Url(ed25519SignRaw(edSeed32, utf8ToBytes(bindMsg)));
  const devicePsk32 = await deriveDevicePsk(userPsk32, userHash, deviceId);

  return {
    userHash,
    deviceId,
    edSeed32,
    edPubB64u,
    xPriv32,
    xPubB64u,
    encKeySigB64u,
    devicePsk32,
    sign(msg: string): string {
      return bytesToBase64Url(ed25519SignRaw(edSeed32, utf8ToBytes(msg)));
    },
  };
}

async function main(): Promise<void> {
  // Suppress experimental SQLite warning noise only in our formatted output
  const sqlite = new DatabaseSync(':memory:');
  const d1 = createSqliteD1Shim(sqlite);
  const edgeCache = createEdgeCacheShim();

  const adminKp = await generateEd25519Pair();
  const SESSION_SECRET = 'sim-session-secret-0123456789abcdef';
  const USER_ID_PEPPER = 'sim-user-pepper-0123456789abcdef';
  const BOT_TOKEN = '123456:SIM_BOT_TOKEN_XYZ';
  const STORAGE_CHANNEL_ID = '-1001999888777';

  // Track Telegram Bot API calls made by worker.js
  let tgCopyMessageCount = 0;
  let tgDeleteMessagesCount = 0;
  let tgNextMsgId = 5000;
  const tgDeletedIds: number[] = [];
  let tgCopyLatencyMs = 45;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith(`https://api.telegram.org/bot${BOT_TOKEN}/`)) {
      const method = urlStr.split('/').pop()?.split('?')[0] || '';
      if (method === 'getMe') {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 123456, is_bot: true, username: 'SimTeleportBot' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (method === 'copyMessage') {
        tgCopyMessageCount++;
        await delay(tgCopyLatencyMs);
        const msgId = ++tgNextMsgId;
        return new Response(JSON.stringify({ ok: true, result: { message_id: msgId } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'deleteMessages' || method === 'deleteMessage') {
        tgDeleteMessagesCount++;
        try {
          const parsed = JSON.parse(String(init?.body || '{}'));
          if (Array.isArray(parsed.message_ids)) {
            for (const id of parsed.message_ids) tgDeletedIds.push(Number(id));
          } else if (parsed.message_id) {
            tgDeletedIds.push(Number(parsed.message_id));
          }
        } catch {}
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  // Assemble live worker from worker-modules/*.js into a temp ESM file (never touching worker.js)
  const assembledSource = assembleWorkerFromModules();
  assert.ok(assembledSource && assembledSource.length > 10000, 'assembleWorkerFromModules() must produce worker code');
  const tmpWorkerPath = path.join(os.tmpdir(), `tp-v1-sim-worker-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpWorkerPath, assembledSource, 'utf8');
  let worker: WorkerDefaultExport;
  try {
    const workerMod = (await import(pathToFileURL(tmpWorkerPath).href)) as { default: WorkerDefaultExport };
    worker = workerMod.default;
  } finally {
    try {
      fs.unlinkSync(tmpWorkerPath);
    } catch {}
  }

  const env: Record<string, unknown> = {
    DB: d1,
    BOT_TOKEN,
    USER_ID_PEPPER,
    TELEPORT_SESSION_SECRET: SESSION_SECRET,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    STORAGE_CHANNEL_IDS: STORAGE_CHANNEL_ID,
    ALLOW_PUBLIC_ORIGIN: WORKER_ORIGIN,
    HEALTH_SECRET: 'sim_tier2_health_secret_v1',
  };

  const pendingWaitUntils: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pendingWaitUntils.push(p.catch(() => {}));
    },
    passThroughOnException() {},
  };

  const callWorker = async (
    method: string,
    pathnameAndQuery: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      adminSign?: boolean;
      ip?: string;
    } = {}
  ): Promise<{ status: number; json: Record<string, unknown>; headers: Headers }> => {
    const rawBody =
      opts.body === undefined
        ? ''
        : typeof opts.body === 'string'
          ? opts.body
          : JSON.stringify(opts.body);
    const hdrs: Record<string, string> = {
      'CF-Connecting-IP': opts.ip || '203.0.113.10',
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    };
    if (opts.adminSign) {
      const ts = String(Date.now());
      const nonce = `n_${crypto.randomUUID()}`;
      const bodyHash = await sha256Hex(new TextEncoder().encode(rawBody));
      const canonical = [method.toUpperCase(), pathnameAndQuery, bodyHash, ts, nonce].join('\n');
      const sig = await adminKp.sign(canonical);
      hdrs['X-Admin-Timestamp'] = ts;
      hdrs['X-Admin-Nonce'] = nonce;
      hdrs['X-Admin-Signature'] = sig;
    }
    const req = new Request(`${WORKER_ORIGIN}${pathnameAndQuery}`, {
      method,
      headers: hdrs,
      ...(method !== 'GET' && method !== 'HEAD' ? { body: rawBody } : {}),
    });
    const res = await worker.fetch(req, env, ctx);
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {}
    return { status: res.status, json, headers: res.headers };
  };

  // Bootstrap schema via authenticated Tier-2 /api/v1/health
  const healthRes = await callWorker('GET', '/health');
  assert.equal(healthRes.status, 200, 'Worker /health must respond 200');
  const healthTier2Res = await callWorker('GET', '/api/v1/health', {
    headers: { 'X-Health-Secret': 'sim_tier2_health_secret_v1' },
  });
  assert.equal(healthTier2Res.status, 200, 'Worker Tier-2 /api/v1/health must respond 200');
  assert.equal(healthTier2Res.json.d1, 'ok', 'Worker Tier-2 /api/v1/health must bootstrap D1 schema');
  // Seed initial users & devices in SQLite (strictly V1.4-Final compliant)
  const now = Date.now();
  const profileId = 'default';
  const userHashA = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '100001'));
  const userHashB = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '100002'));
  assertValidContractId(userHashA, 'user_hash');
  assertValidContractId(userHashB, 'user_hash');
  assertValidContractId(profileId, 'profile_id');

  const liveAppKeyV1 = new Uint8Array(32).fill(0x11);
  const liveAppKeyV2 = new Uint8Array(32).fill(0x33);
  const userPrivKeyA = new Uint8Array(32).fill(0x22);
  const userPrivKeyB = new Uint8Array(32).fill(0x23);
  const userPskA = new Uint8Array(32).fill(0x41);
  const userPskB = new Uint8Array(32).fill(0x42);

  const userKeyMap = new Map<string, { userPrivKey32: Uint8Array; userPsk32: Uint8Array }>([
    [userHashA, { userPrivKey32: userPrivKeyA, userPsk32: userPskA }],
    [userHashB, { userPrivKey32: userPrivKeyB, userPsk32: userPskB }],
  ]);
  const deviceRegistry = new Map<string, SimDeviceIdentity>();

  // Verify unauthenticated /api/user/state fails closed with 401
  const unauthStateRes = await callWorker('GET', '/api/user/state');
  assert.equal(unauthStateRes.status, 401, 'Unauthenticated /api/user/state must fail closed with 401');

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`
    )
    .run(userHashA, now, now);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`
    )
    .run(userHashB, now, now);

  const wrapUserKeyForDevice = async (
    dev: SimDeviceIdentity,
    kind: 'primary' | 'leaf',
    activePsk32: Uint8Array,
    keySlot: string
  ): Promise<string> => {
    const keys = userKeyMap.get(dev.userHash);
    assert.ok(keys, `Missing user keys for ${dev.userHash}`);
    const payload = encodeWrappedUserKeyPayload(
      kind === 'primary'
        ? {
            kind: 'primary',
            userPrivateKey32: keys.userPrivKey32,
            devicePsk32: dev.devicePsk32,
            userPsk32: keys.userPsk32,
          }
        : {
            kind: 'leaf',
            userPrivateKey32: keys.userPrivKey32,
            devicePsk32: dev.devicePsk32,
          }
    );
    return wrapKeyEnvelopeV2({
      plaintextKeyBytes: payload,
      recipientEncPubB64u: dev.xPubB64u,
      activePsk32,
      userHash: dev.userHash,
      deviceId: dev.deviceId,
      keySlot,
    });
  };

  const wrapAppKeyForDevice = async (
    dev: SimDeviceIdentity,
    appKey32: Uint8Array,
    keyVersion: number
  ): Promise<string> => {
    return wrapKeyEnvelopeV2({
      plaintextKeyBytes: appKey32,
      recipientEncPubB64u: dev.xPubB64u,
      activePsk32: dev.devicePsk32,
      userHash: dev.userHash,
      deviceId: dev.deviceId,
      keySlot: String(keyVersion),
    });
  };

  // Bootstrap primary devices via real V1.4 POST /api/v1/auth/bootstrap-device + POST /api/v1/admin/envelopes/grant
  const bootstrapPrimaryDevice = async (
    userHash: string,
    deviceId: string
  ): Promise<{ dev: SimDeviceIdentity; sessionToken: string }> => {
    const keys = userKeyMap.get(userHash);
    assert.ok(keys, `Missing user keys for ${userHash}`);
    const dev = await createSimDeviceIdentity(userHash, deviceId, keys.userPsk32);
    const wrappedUserKey = await wrapUserKeyForDevice(dev, 'primary', dev.devicePsk32, 'user');
    const wrappedAppKeyV1 = await wrapAppKeyForDevice(dev, liveAppKeyV1, 1);
    const tmaBootToken = await signTpSessionToken(SESSION_SECRET, {
      uh: userHash,
      tma: 1,
      exp: now + 3600_000,
    });

    const bootRes = await callWorker('POST', '/api/v1/auth/bootstrap-device', {
      headers: { Authorization: `Bearer ${tmaBootToken}` },
      body: {
        device_id: deviceId,
        platform: 'android_mobile',
        device_name: `Device ${deviceId}`,
        device_pubkey_b64u: dev.edPubB64u,
        enc_pub_key: dev.xPubB64u,
        enc_key_sig_b64u: dev.encKeySigB64u,
        wrapped_user_key_b64u: wrappedUserKey,
        wrapped_app_key_b64u: wrappedAppKeyV1,
      },
    });
    assert.equal(bootRes.status, 200, `bootstrap-device failed for ${deviceId}: ${JSON.stringify(bootRes.json)}`);
    const sessionToken = String(bootRes.json.session_token || '');
    assert.ok(sessionToken.startsWith('tp1s.'), 'bootstrap-device must issue a tp1s session token');

    const grantRes = await callWorker('POST', '/api/v1/admin/envelopes/grant', {
      adminSign: true,
      body: {
        envelopes: [
          {
            user_hash: userHash,
            device_id: deviceId,
            key_version: 1,
            status: 'active',
            wrapped_app_key_b64u: wrappedAppKeyV1,
          },
        ],
      },
    });
    assert.equal(grantRes.status, 200, `envelopes/grant failed for ${deviceId}: ${JSON.stringify(grantRes.json)}`);
    deviceRegistry.set(`${userHash}:${deviceId}`, dev);
    return { dev, sessionToken };
  };

  const registerDevice = async (userHash: string, deviceId: string): Promise<SimDeviceIdentity> => {
    const keys = userKeyMap.get(userHash);
    assert.ok(keys, `Missing user keys for ${userHash}`);
    const dev = await createSimDeviceIdentity(userHash, deviceId, keys.userPsk32);
    const wrappedUserKey = await wrapUserKeyForDevice(dev, 'primary', dev.devicePsk32, 'user');
    const wrappedAppKeyV1 = await wrapAppKeyForDevice(dev, liveAppKeyV1, 1);

    sqlite
      .prepare(
        `INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'web', ?, ?, ?, ?, ?, '', NULL, ?, ?)`
      )
      .run(
        userHash,
        deviceId,
        `Device ${deviceId}`,
        dev.edPubB64u,
        dev.xPubB64u,
        dev.encKeySigB64u,
        wrappedUserKey,
        now,
        now
      );

    const grantRes = await callWorker('POST', '/api/v1/admin/envelopes/grant', {
      adminSign: true,
      body: {
        envelopes: [
          {
            user_hash: userHash,
            device_id: deviceId,
            key_version: 1,
            status: 'active',
            wrapped_app_key_b64u: wrappedAppKeyV1,
          },
        ],
      },
    });
    assert.equal(grantRes.status, 200, `envelopes/grant failed for ${deviceId}: ${JSON.stringify(grantRes.json)}`);
    deviceRegistry.set(`${userHash}:${deviceId}`, dev);
    return dev;
  };

  const { dev: devA1, sessionToken: tokenA } = await bootstrapPrimaryDevice(userHashA, 'dev_a1');
  const { dev: devB1, sessionToken: tokenB } = await bootstrapPrimaryDevice(userHashB, 'dev_b1');

  const results: Array<{ id: string; name: string; status: 'PASS'; detail: string }> = [];

  // ==========================================================================
  // KOLLISION 1: Parallel watch_progress OCC + Cross-Isolate Idempotency + Shared Revision Sequence
  // ==========================================================================
  {
    const mediaId = 'm_550';
    assertValidContractId(mediaId, 'media_id');
    const aadSeed = buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, 1, 1);
    const enc1 = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaId,
        season: 0,
        episode: 0,
        position_sec: 120,
        duration_sec: 6000,
        updated_at: now + 10,
      }),
      userPrivKeyA,
      aadSeed,
      BUCKET_SIZE_USER_STATE
    );

    // First establish rev 1
    const seedRes = await callWorker('POST', '/api/user/progress', {
      headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'seed-p1' },
      body: {
        profile_id: profileId,
        media_id: mediaId,
        season: 0,
        episode: 0,
        base_revision_id: 0,
        expected_revision_id: 0,
        key_version: 1,
        encrypted_state_b64u: enc1,
        updated_at: now + 10,
      },
    });
    assert.equal(seedRes.status, 200, `seed progress failed: ${JSON.stringify(seedRes.json)}`);
    const rev1 = Number(seedRes.json.revision_id);
    assert.ok(rev1 >= 1, 'Initial revision_id must be >= 1');

    const aadRace = buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, 1, rev1 + 1);
    const encRaceA = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaId,
        season: 0,
        episode: 0,
        position_sec: 180,
        duration_sec: 6000,
        updated_at: now + 15,
      }),
      userPrivKeyA,
      aadRace,
      BUCKET_SIZE_USER_STATE
    );
    const encRaceB = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaId,
        season: 0,
        episode: 0,
        position_sec: 240,
        duration_sec: 6000,
        updated_at: now + 20,
      }),
      userPrivKeyA,
      aadRace,
      BUCKET_SIZE_USER_STATE
    );

    // Now fire 2 parallel conflicting POSTs with the SAME base_revision_id = rev1
    const [r1, r2] = await Promise.all([
      callWorker('POST', '/api/user/progress', {
        headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'race-p-a' },
        body: {
          profile_id: profileId,
          media_id: mediaId,
          season: 0,
          episode: 0,
          base_revision_id: rev1,
          expected_revision_id: rev1,
          key_version: 1,
          encrypted_state_b64u: encRaceA,
          updated_at: now + 15,
        },
      }),
      callWorker('POST', '/api/user/progress', {
        headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'race-p-b' },
        body: {
          profile_id: profileId,
          media_id: mediaId,
          season: 0,
          episode: 0,
          base_revision_id: rev1,
          expected_revision_id: rev1,
          key_version: 1,
          encrypted_state_b64u: encRaceB,
          updated_at: now + 20,
        },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409], `Expected [200, 409] on parallel OCC race, got ${statuses}`);
    const winner = r1.status === 200 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    assert.equal(loser.json.error, 'VERSION_CONFLICT');
    assert.ok(loser.json.server_row, '409 must include server_row for LWW merge');

    // Cross-Isolate Idempotency replay: replay winner's X-Idempotency-Key -> returns 200 with SAME revision_id (NOT 409!)
    const winnerIdemKey = r1.status === 200 ? 'race-p-a' : 'race-p-b';
    const winnerEnc = r1.status === 200 ? encRaceA : encRaceB;
    const winnerTs = r1.status === 200 ? now + 15 : now + 20;
    const replayRes = await callWorker('POST', '/api/user/progress', {
      headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': winnerIdemKey },
      body: {
        profile_id: profileId,
        media_id: mediaId,
        season: 0,
        episode: 0,
        base_revision_id: rev1,
        expected_revision_id: rev1,
        key_version: 1,
        encrypted_state_b64u: winnerEnc,
        updated_at: winnerTs,
      },
    });
    assert.equal(replayRes.status, 200, 'Idempotent retry must return 200');
    assert.equal(replayRes.json.revision_id, winner.json.revision_id, 'Idempotent retry must return identical revision_id');

    // Parallel watch_progress (m_551) + watchlist (m_552) for same profile -> strictly distinct monotonic revisions
    const mediaIdP = 'm_551';
    const mediaIdW = 'm_552';
    assertValidContractId(mediaIdP, 'media_id');
    assertValidContractId(mediaIdW, 'media_id');
    const encP = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaIdP,
        season: 0,
        episode: 0,
        position_sec: 30,
        duration_sec: 1000,
        updated_at: now + 30,
      }),
      userPrivKeyA,
      buildProgressAadV2(userHashA, profileId, mediaIdP, 0, 0, 1, 1),
      BUCKET_SIZE_USER_STATE
    );
    const encW = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaIdW,
        tmdb_id: 552,
        media_type: 'movie',
        added_at: now + 30,
        updated_at: now + 30,
      }),
      userPrivKeyA,
      buildWatchlistAadV2(userHashA, profileId, mediaIdW, 1, 1),
      BUCKET_SIZE_USER_STATE
    );
    const [pRes, wRes] = await Promise.all([
      callWorker('POST', '/api/user/progress', {
        headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'mono-p' },
        body: {
          profile_id: profileId,
          media_id: mediaIdP,
          season: 0,
          episode: 0,
          base_revision_id: 0,
          expected_revision_id: 0,
          key_version: 1,
          encrypted_state_b64u: encP,
          updated_at: now + 30,
        },
      }),
      callWorker('POST', '/api/user/watchlist', {
        headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'mono-w' },
        body: {
          profile_id: profileId,
          media_id: mediaIdW,
          base_revision_id: 0,
          expected_revision_id: 0,
          key_version: 1,
          is_deleted: 0,
          encrypted_item_b64u: encW,
          updated_at: now + 30,
        },
      }),
    ]);
    assert.equal(pRes.status, 200, `progress write failed: ${JSON.stringify(pRes.json)}`);
    assert.equal(wRes.status, 200, `watchlist write failed: ${JSON.stringify(wRes.json)}`);
    assert.notEqual(
      pRes.json.revision_id,
      wRes.json.revision_id,
      'Parallel progress + watchlist writes on same profile must receive distinct revisions'
    );
    // Clean up deliberately un-CAS'd K3 dummy rows (encrypted with hardcoded rev=1) so K7's full user-state pull verifies real decryption.
    sqlite.prepare('DELETE FROM watch_progress WHERE user_hash = ? AND media_id = ?').run(userHashA, mediaIdP);
    sqlite.prepare('DELETE FROM watchlist WHERE user_hash = ? AND media_id = ?').run(userHashA, mediaIdW);

    results.push({
      id: 'K1',
      name: 'User-State Parallel-OCC (0x02 / 4 KiB), D1-Idempotenz & Revisionssequenz',
      status: 'PASS',
      detail: `Parallel OCC -> [200, 409 VERSION_CONFLICT], Replay -> 200 rev=${winner.json.revision_id}, Progress/Watchlist Revs=(${pRes.json.revision_id}, ${wRes.json.revision_id})`,
    });
  }

  // ==========================================================================
  // KOLLISION 2: Parallel admin/batch Atomic Catalog-CAS (0x02 / 1 KiB) & Edge-Cache Guard
  // ==========================================================================
  {
    const mediaId = 'm_603';
    assertValidContractId(mediaId, 'media_id');
    const initialHead = sqlite
      .prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number };
    const expectedRev0 = Number(initialHead?.catalog_revision_id ?? 0);
    const nextRev1 = expectedRev0 + 1;

    const aadCat1 = buildCatalogAadV2(mediaId, 1, nextRev1);
    const aadSrc1 = buildSourcesAadV2(mediaId, 0, 0, 1, nextRev1);
    const encMeta1 = await encryptGcmV2Envelope(
      JSON.stringify({ title: 'Matrix Batch A', year: 1999 }),
      liveAppKeyV1,
      aadCat1,
      BUCKET_SIZE_CATALOG
    );
    const encMeta2 = await encryptGcmV2Envelope(
      JSON.stringify({ title: 'Matrix Batch B', year: 1999 }),
      liveAppKeyV1,
      aadCat1,
      BUCKET_SIZE_CATALOG
    );
    const encSources1 = await encryptGcmV2Envelope(
      JSON.stringify({ schema_version: 2, tmdb_id: 603, season: 0, episode: 0, sources: [] }),
      liveAppKeyV1,
      aadSrc1,
      BUCKET_SIZE_CATALOG
    );

    const [b1, b2] = await Promise.all([
      callWorker('POST', '/api/v1/admin/batch', {
        adminSign: true,
        body: {
          expected_catalog_revision_id: expectedRev0,
          key_version: 1,
          media_catalog: [
            { media_id: mediaId, tmdb_id: 603, media_type: 'movie', key_version: 1, encrypted_meta_b64u: encMeta1 },
          ],
          media_sources: [
            { media_id: mediaId, tmdb_id: 603, season: 0, episode: 0, key_version: 1, encrypted_sources_b64u: encSources1 },
          ],
        },
      }),
      callWorker('POST', '/api/v1/admin/batch', {
        adminSign: true,
        body: {
          expected_catalog_revision_id: expectedRev0,
          key_version: 1,
          media_catalog: [
            { media_id: mediaId, tmdb_id: 603, media_type: 'movie', key_version: 1, encrypted_meta_b64u: encMeta2 },
          ],
          media_sources: [
            { media_id: mediaId, tmdb_id: 603, season: 0, episode: 0, key_version: 1, encrypted_sources_b64u: encSources1 },
          ],
        },
      }),
    ]);

    const batchStatuses = [b1.status, b2.status].sort((a, b) => a - b);
    assert.deepEqual(batchStatuses, [200, 409], `Parallel Catalog-CAS must yield [200, 409], got ${batchStatuses}`);
    const winnerBatch = b1.status === 200 ? b1 : b2;
    const loserBatch = b1.status === 409 ? b1 : b2;
    assert.equal(loserBatch.json.error, 'VERSION_CONFLICT');
    const revA = Number(winnerBatch.json.catalog_revision_id || winnerBatch.json.revision_id);
    assert.equal(revA, nextRev1, 'Winner Catalog-CAS revision must equal expectedRev0 + 1');

    // Rebase losing writer onto revA with freshly bound revision_id = revA + 1 in v2 AAD
    const nextRev2 = revA + 1;
    const encMetaRebased = await encryptGcmV2Envelope(
      JSON.stringify({ title: 'Matrix Batch Rebased', year: 1999 }),
      liveAppKeyV1,
      buildCatalogAadV2(mediaId, 1, nextRev2),
      BUCKET_SIZE_CATALOG
    );
    const encSourcesRebased = await encryptGcmV2Envelope(
      JSON.stringify({ schema_version: 2, tmdb_id: 603, season: 0, episode: 0, sources: [] }),
      liveAppKeyV1,
      buildSourcesAadV2(mediaId, 0, 0, 1, nextRev2),
      BUCKET_SIZE_CATALOG
    );
    const bRebase = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: revA,
        key_version: 1,
        media_catalog: [
          { media_id: mediaId, tmdb_id: 603, media_type: 'movie', key_version: 1, encrypted_meta_b64u: encMetaRebased },
        ],
        media_sources: [
          { media_id: mediaId, tmdb_id: 603, season: 0, episode: 0, key_version: 1, encrypted_sources_b64u: encSourcesRebased },
        ],
      },
    });
    assert.equal(bRebase.status, 200, `Rebased admin/batch failed: ${JSON.stringify(bRebase.json)}`);
    const revB = Number(bRebase.json.catalog_revision_id || bRebase.json.revision_id);
    assert.equal(revB, nextRev2, 'Rebased admin/batch must advance catalog_revision_id monotonically');

    const dbRow = sqlite
      .prepare('SELECT revision_id, key_version, encrypted_meta_b64u FROM media_catalog WHERE media_id = ?')
      .get(mediaId) as { revision_id: number; key_version: number; encrypted_meta_b64u: string };
    const dbSrcRow = sqlite
      .prepare('SELECT revision_id, key_version, encrypted_sources_b64u FROM media_sources WHERE media_id = ? AND season = 0 AND episode = 0')
      .get(mediaId) as { revision_id: number; key_version: number; encrypted_sources_b64u: string };
    const headRow = sqlite
      .prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number };
    assert.equal(dbRow.revision_id, revB, 'media_catalog must reflect latest CAS revision');
    assert.equal(dbSrcRow.revision_id, revB, 'media_sources must reflect latest CAS revision');
    assert.equal(headRow.catalog_revision_id, revB);

    // Verify 0x02 decryption with canonical v2 AAD (incl. revision_id)
    const decryptedCat = JSON.parse(
      await decryptGcmV2Envelope(
        dbRow.encrypted_meta_b64u,
        liveAppKeyV1,
        buildCatalogAadV2(mediaId, dbRow.key_version, dbRow.revision_id),
        BUCKET_SIZE_CATALOG,
        INFLATE_MAX_CATALOG_BYTES
      )
    ) as { title: string };
    assert.equal(decryptedCat.title, 'Matrix Batch Rebased');
    const decryptedSrc = JSON.parse(
      await decryptGcmV2Envelope(
        dbSrcRow.encrypted_sources_b64u,
        liveAppKeyV1,
        buildSourcesAadV2(mediaId, 0, 0, dbSrcRow.key_version, dbSrcRow.revision_id),
        BUCKET_SIZE_CATALOG,
        INFLATE_MAX_CATALOG_BYTES
      )
    ) as { schema_version: number };
    assert.equal(decryptedSrc.schema_version, 2);

    // Verify catalog/sync returns the row cleanly and does not poison caches.default with empty delta
    edgeCache._entries.clear();
    const syncRes = await callWorker('GET', '/api/catalog/sync?since_revision=0&limit=50', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    await Promise.all(pendingWaitUntils.splice(0));
    assert.equal(syncRes.status, 200);
    const items = (syncRes.json.items || []) as Array<{ media_id: string; revision_id: number }>;
    assert.ok(items.some((r) => r.media_id === mediaId && r.revision_id === revB));

    // Simulate stale empty snapshot gap (sinceRevision < catalogHeadRev with 0 rows returned):
    // must respond 200 OK but REFUSE to freeze the empty delta into Cloudflare caches.default!
    sqlite.prepare('DELETE FROM media_catalog WHERE media_id = ?').run(mediaId);
    edgeCache._entries.clear();
    const emptyGapSync = await callWorker(
      'GET',
      '/api/catalog/sync?since_revision=0&limit=49',
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    await Promise.all(pendingWaitUntils.splice(0));
    assert.equal(emptyGapSync.status, 200);
    assert.equal(edgeCache._entries.size, 0, 'Empty delta with sinceRevision < catalogHeadRev must NOT be cached in caches.default');

    results.push({
      id: 'K2',
      name: 'Admin-Batch Atomares Catalog-CAS (0x02 / 1 KiB) & Edge-Cache-Guard',
      status: 'PASS',
      detail: `Parallel CAS -> [200 rev=${revA}, 409 VERSION_CONFLICT], Rebase -> rev=${revB}, Empty-Gap-Cache-Entries=${edgeCache._entries.size}`,
    });
  }

  // ==========================================================================
  // KOLLISION 3: Pairing Lookup Double-Claim & Pairing Commit Device-Quota Race
  // ==========================================================================
  {
    const solvePow = async (ip: string): Promise<{ pow_challenge: string; pow_nonce: string }> => {
      const powRes = await callWorker('GET', '/api/v1/pairing/pow', { ip });
      assert.equal(powRes.status, 200);
      const ch = String(powRes.json.pow_challenge);
      const diff = Number(powRes.json.difficulty || 12);
      for (let n = 0; n < 200000; n++) {
        const digest = new Uint8Array(
          await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`tp-v2-pow:${ch}:${n}`))
        );
        let rem = diff;
        let ok = true;
        for (let i = 0; i < digest.length && rem > 0; i++) {
          if (rem >= 8) {
            if (digest[i] !== 0) { ok = false; break; }
            rem -= 8;
          } else {
            if ((digest[i] & ((0xff << (8 - rem)) & 0xff)) !== 0) ok = false;
            rem = 0;
          }
        }
        if (ok) return { pow_challenge: ch, pow_nonce: String(n) };
      }
      throw new Error('Failed to solve PoW');
    };

    const startPairing = async (deviceId: string, ownerUserHash: string, ownerUserPsk32: Uint8Array) => {
      assertValidContractId(deviceId, 'device_id');
      const dev = await createSimDeviceIdentity(ownerUserHash, deviceId, ownerUserPsk32);
      const pairPsk32 = crypto.getRandomValues(new Uint8Array(32));
      const ip = `198.51.100.${Math.floor(Math.random() * 180) + 20}`;
      const pow = await solvePow(ip);
      const res = await callWorker('POST', '/api/v1/pairing/start', {
        ip,
        body: {
          device_id: deviceId,
          platform: 'android_tv',
          device_name: `TV ${deviceId}`,
          device_pubkey_b64u: dev.edPubB64u,
          device_enc_pub_key: dev.xPubB64u,
          enc_key_sig_b64u: dev.encKeySigB64u,
          ...pow,
        },
      });
      assert.equal(res.status, 200, `pairing/start failed: ${JSON.stringify(res.json)}`);
      const code = String(res.json.pairing_code);
      assertValidContractId(code, 'pairing_code');
      return {
        code,
        dev,
        pairPsk32,
      };
    };

    // 3a. Parallel pairing/lookup by User A and User B on the SAME pairing_code
    const raceSession = await startPairing('tv_race_lookup', userHashA, userPskA);
    const [luA, luB] = await Promise.all([
      callWorker('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.11',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: { pairing_code: raceSession.code, phone_device_id: 'dev_a1', phone_enc_pub_key: devA1.xPubB64u },
      }),
      callWorker('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.12',
        headers: { Authorization: `Bearer ${tokenB}` },
        body: { pairing_code: raceSession.code, phone_device_id: 'dev_b1', phone_enc_pub_key: devB1.xPubB64u },
      }),
    ]);
    const luStatuses = [luA.status, luB.status].sort((a, b) => a - b);
    assert.deepEqual(luStatuses, [200, 409], `Parallel pairing/lookup must yield [200, 409], got ${luStatuses}`);

    // 3b. Parallel pairing/commit hitting TP_V1_MAX_ACTIVE_DEVICES = 4
    // User A already has 1 active device ('dev_a1'). Seed 2 more -> 3 active devices (1 slot left).
    await registerDevice(userHashA, 'dev_a2');
    await registerDevice(userHashA, 'dev_a3');
    const slot4a = await startPairing('tv_slot4_a', userHashA, userPskA);
    const slot4b = await startPairing('tv_slot4_b', userHashA, userPskA);
    const lu4a = await callWorker('POST', '/api/v1/pairing/lookup', {
      ip: '198.51.100.21',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { pairing_code: slot4a.code, phone_device_id: 'dev_a1', phone_enc_pub_key: devA1.xPubB64u },
    });
    const lu4b = await callWorker('POST', '/api/v1/pairing/lookup', {
      ip: '198.51.100.22',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { pairing_code: slot4b.code, phone_device_id: 'dev_a1', phone_enc_pub_key: devA1.xPubB64u },
    });
    assert.equal(lu4a.status, 200);
    assert.equal(lu4b.status, 200);

    const buildCommitBody = async (slot: Awaited<ReturnType<typeof startPairing>>) => {
      const sig = devA1.sign(
        `TP_PAIR_COMMIT:${slot.code}:${slot.dev.deviceId}:${slot.dev.edPubB64u}:${slot.dev.xPubB64u}:${userHashA}`
      );
      const pairingWrappedUserKey = await wrapUserKeyForDevice(slot.dev, 'leaf', slot.pairPsk32, 'pair-user');
      const permanentWrappedUserKey = await wrapUserKeyForDevice(slot.dev, 'leaf', slot.dev.devicePsk32, 'user');
      const wrappedAppKeyV1 = await wrapAppKeyForDevice(slot.dev, liveAppKeyV1, 1);
      return {
        pairing_code: slot.code,
        phone_device_id: 'dev_a1',
        phone_commit_sig_b64u: sig,
        pairing_wrapped_user_key_b64u: pairingWrappedUserKey,
        wrapped_user_key_b64u: permanentWrappedUserKey,
        wrapped_app_keys_b64u: { '1': wrappedAppKeyV1 },
      };
    };

    const [body4a, body4b] = await Promise.all([buildCommitBody(slot4a), buildCommitBody(slot4b)]);

    const [cm1, cm2] = await Promise.all([
      callWorker('POST', '/api/v1/pairing/commit', {
        headers: { Authorization: `Bearer ${tokenA}` },
        body: body4a,
      }),
      callWorker('POST', '/api/v1/pairing/commit', {
        headers: { Authorization: `Bearer ${tokenA}` },
        body: body4b,
      }),
    ]);
    const cmStatuses = [cm1.status, cm2.status].sort((a, b) => a - b);
    assert.deepEqual(cmStatuses, [200, 403], `Parallel pairing/commit at quota boundary must yield [200, 403], got ${cmStatuses}`);
    const loserCommit = cm1.status === 403 ? cm1 : cm2;
    assert.equal(loserCommit.json.error, 'MAX_ACTIVE_DEVICES_REACHED');

    // Register winning TV device in deviceRegistry for K5 key rotation
    const winningSlot = cm1.status === 200 ? slot4a : slot4b;
    deviceRegistry.set(`${userHashA}:${winningSlot.dev.deviceId}`, winningSlot.dev);

    const activeCountRow = sqlite
      .prepare('SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ? AND revoked_at IS NULL')
      .get(userHashA) as { cnt: number };
    assert.equal(activeCountRow.cnt, 4, 'Active device count must never exceed TP_V1_MAX_ACTIVE_DEVICES (4)');

    results.push({
      id: 'K3',
      name: 'Pairing Lookup Double-Claim & Commit Device-Quota-Race (0x02 X25519+PSK)',
      status: 'PASS',
      detail: `Parallel Lookup -> [200, 409], Parallel Commit (3/4 Slots) -> [200, 403 MAX_ACTIVE_DEVICES_REACHED], Active=${activeCountRow.cnt}/4`,
    });
  }

  // ==========================================================================
  // KOLLISION 4: devices/remove 30d Revocation-Churn Quota Race
  // ==========================================================================
  {
    // TP_V1_MAX_REVOCATIONS_30D = 2. Seed 1 recent revocation for User A -> 1 revocation slot left.
    const oldRevokedDev = await createSimDeviceIdentity(userHashA, 'dev_old_revoked', userPskA);
    const oldWrappedUserKey = await wrapUserKeyForDevice(oldRevokedDev, 'primary', oldRevokedDev.devicePsk32, 'user');
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'web', 'Old', ?, ?, ?, ?, '', ?, ?, ?)`
      )
      .run(
        userHashA,
        oldRevokedDev.deviceId,
        oldRevokedDev.edPubB64u,
        oldRevokedDev.xPubB64u,
        oldRevokedDev.encKeySigB64u,
        oldWrappedUserKey,
        now - 1000,
        now - 2000,
        now - 3000
      );

    // Fire 2 parallel devices/remove on 'dev_a2' and 'dev_a3'
    const [rm1, rm2] = await Promise.all([
      callWorker('POST', '/api/v1/devices/remove', {
        headers: { Authorization: `Bearer ${tokenA}` },
        body: { device_id: 'dev_a2' },
      }),
      callWorker('POST', '/api/v1/devices/remove', {
        headers: { Authorization: `Bearer ${tokenA}` },
        body: { device_id: 'dev_a3' },
      }),
    ]);
    const rmStatuses = [rm1.status, rm2.status].sort((a, b) => a - b);
    assert.deepEqual(rmStatuses, [200, 403], `Parallel devices/remove at 30d limit must yield [200, 403], got ${rmStatuses}`);
    const loserRm = rm1.status === 403 ? rm1 : rm2;
    assert.equal(loserRm.json.error, 'MAX_REVOCATIONS_30D_REACHED');

    // Surviving device must still have its key_envelope intact; revoked device must have its envelope deleted
    const winnerDev = rm1.status === 200 ? 'dev_a2' : 'dev_a3';
    const survivorDev = rm1.status === 200 ? 'dev_a3' : 'dev_a2';
    const winnerEnv = sqlite
      .prepare('SELECT COUNT(1) AS cnt FROM key_envelopes WHERE user_hash = ? AND device_id = ?')
      .get(userHashA, winnerDev) as { cnt: number };
    const survivorEnv = sqlite
      .prepare('SELECT COUNT(1) AS cnt FROM key_envelopes WHERE user_hash = ? AND device_id = ?')
      .get(userHashA, survivorDev) as { cnt: number };
    assert.equal(winnerEnv.cnt, 0, 'Revoked device must have its key_envelopes deleted');
    assert.equal(survivorEnv.cnt, 1, 'Rejected revocation must NOT delete surviving device key_envelopes');

    results.push({
      id: 'K4',
      name: 'Devices-Remove 30-Tage-Revocation-Quota & Envelope-Schutz',
      status: 'PASS',
      detail: `Parallel Remove (1/2 Revocations) -> [200, 403 MAX_REVOCATIONS_30D_REACHED], Revoked-Env=0, Survivor-Env=1`,
    });
  }

  // ==========================================================================
  // KOLLISION 5: admin/key-rotation 2PC against Missing Envelopes & Key-Version Regression
  // ==========================================================================
  {
    // Stage v2 0x02 envelopes ONLY for User A's active devices, intentionally OMITTING User B's 'dev_b1'
    const activeADevs = sqlite
      .prepare('SELECT device_id, enc_pub_key FROM user_devices WHERE user_hash = ? AND revoked_at IS NULL')
      .all(userHashA) as Array<{ device_id: string; enc_pub_key: string }>;

    const stagedEnvelopesA = await Promise.all(
      activeADevs.map(async (d) => {
        const regDev = deviceRegistry.get(`${userHashA}:${d.device_id}`);
        assert.ok(regDev, `Missing device identity in registry for ${d.device_id}`);
        assert.equal(d.enc_pub_key, regDev.xPubB64u, 'DB enc_pub_key must match registered X25519 pubkey');
        const wrappedAppKeyV2 = await wrapAppKeyForDevice(regDev, liveAppKeyV2, 2);
        return {
          user_hash: userHashA,
          device_id: d.device_id,
          wrapped_app_key_b64u: wrappedAppKeyV2,
        };
      })
    );

    const stagePartial = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'stage',
        key_version: 2,
        envelopes: stagedEnvelopesA,
      },
    });
    assert.equal(stagePartial.status, 200, `stage partial failed: ${JSON.stringify(stagePartial.json)}`);

    // Attempt commit without User B's v2 envelope -> MUST fail atomically with 409 (no lockout!)
    const commitIncomplete = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: { phase: 'commit', key_version: 2 },
    });
    assert.equal(commitIncomplete.status, 409, `Incomplete key rotation must return 409, got ${commitIncomplete.status}`);
    const metaBefore = sqlite
      .prepare('SELECT current_key_version FROM system_meta WHERE id = 1')
      .get() as { current_key_version: number };
    assert.equal(metaBefore.current_key_version, 1, 'current_key_version must remain 1 on incomplete 2PC');

    // Stage missing User B v2 0x02 envelope, then commit -> 200 OK
    const wrappedV2ForB1 = await wrapAppKeyForDevice(devB1, liveAppKeyV2, 2);
    const stageMissing = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: {
        phase: 'stage',
        key_version: 2,
        envelopes: [{ user_hash: userHashB, device_id: 'dev_b1', wrapped_app_key_b64u: wrappedV2ForB1 }],
      },
    });
    assert.equal(stageMissing.status, 200, `stage missing failed: ${JSON.stringify(stageMissing.json)}`);

    const commitComplete = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: { phase: 'commit', key_version: 2, min_write_key_version: 1 },
    });
    assert.equal(commitComplete.status, 200, `Complete key rotation commit failed: ${JSON.stringify(commitComplete.json)}`);

    // Verify persisted v2 envelope unwraps back to liveAppKeyV2 using devB1's X25519 priv + device_psk
    const persistedB1V2 = sqlite
      .prepare('SELECT wrapped_app_key_b64u FROM key_envelopes WHERE user_hash = ? AND device_id = ? AND key_version = 2 AND status = ?')
      .get(userHashB, 'dev_b1', 'active') as { wrapped_app_key_b64u: string };
    assert.ok(persistedB1V2?.wrapped_app_key_b64u, 'Committed v2 envelope must be active in D1');
    const unwrappedB1V2 = await unwrapKeyEnvelopeV2({
      envelopeB64u: persistedB1V2.wrapped_app_key_b64u,
      recipientEncPriv32: devB1.xPriv32,
      activePsk32: devB1.devicePsk32,
      userHash: userHashB,
      deviceId: 'dev_b1',
      keySlot: '2',
      expectedPlaintextLength: 32,
    });
    assert.deepEqual(unwrappedB1V2, liveAppKeyV2, 'Unwrapped v2 Live-App-Key must match liveAppKeyV2');

    // Attempt stale commit back to key_version: 1 -> MUST be rejected (monotonic guard)
    const regressCommit = await callWorker('POST', '/api/v1/admin/key-rotation', {
      adminSign: true,
      body: { phase: 'commit', key_version: 1, force: true },
    });
    assert.equal(regressCommit.status, 409, 'Monotonic key_version guard must reject regression from v2 to v1');

    results.push({
      id: 'K5',
      name: 'Admin Key-Rotation Atomarer 2PC (0x02 X25519+PSK) & Versions-Regressionsschutz',
      status: 'PASS',
      detail: `Unvollständig -> 409 (v1 unverändert), Vollständig -> 200 (v2 aktiv & verifiziert), Regression v2->v1 -> 409 blockiert`,
    });
  }

  // ==========================================================================
  // KOLLISION 6: stream/request-slab Singleflight, Force-Refresh & Conditional LRU Eviction
  // ==========================================================================
  {
    const slabIds = [0, 1, 2, 3].map((idx) => `0000000000000000000000000000000${idx}`);
    for (const sid of slabIds) assertValidContractId(sid, 'slab_id');
    const curMeta = sqlite
      .prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1')
      .get() as { catalog_revision_id: number };
    const seedSlabsRes = await callWorker('POST', '/api/v1/admin/batch', {
      adminSign: true,
      body: {
        expected_catalog_revision_id: Number(curMeta?.catalog_revision_id ?? 0),
        key_version: 2,
        storage_channels: [
          {
            channel_id: STORAGE_CHANNEL_ID,
            role: 'storage',
            zone: 'eu-central',
            account_slot: 1,
            dc_id: 2,
            is_active: 1,
          },
        ],
        slabs: slabIds.map((slabId, idx) => ({
          slab_id: slabId,
          role: 'data',
          channel_id: STORAGE_CHANNEL_ID,
          bot_api_message_id: 900 + idx,
          tdlib_message_id: (900 + idx) * 1048576,
          byte_size: SLAB_TOTAL_SIZE,
          slab_root_hex: `${idx}`.repeat(64),
          key_version: 2,
          active_slots: 192,
          stripe_id: '',
          stripe_pos: 0,
        })),
      },
    });
    assert.equal(seedSlabsRes.status, 200, `seed slabs batch failed: ${JSON.stringify(seedSlabsRes.json)}`);

    tgCopyMessageCount = 0;
    tgDeleteMessagesCount = 0;
    tgDeletedIds.length = 0;

    // 6a. 4 parallel requests for the SAME slab (slabIds[0]) -> Singleflight coalesces into 1 Telegram copyMessage!
    const slabCalls = await Promise.all(
      [0, 1, 2, 3].map(() =>
        callWorker('POST', '/api/v1/stream/request-slab', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: {
            slab_id: slabIds[0],
            target_chat_id: '100001',
          },
        })
      )
    );
    for (const res of slabCalls) {
      assert.equal(res.status, 200, `slab 0 request failed: ${JSON.stringify(res.json)}`);
    }
    const corrTags = new Set(slabCalls.map((r) => r.json.correlation_tag));
    assert.equal(corrTags.size, 1, 'All 4 parallel same-slab requests must share the exact same correlation_tag');
    assert.equal(tgCopyMessageCount, 1, `Expected 1 singleflight copyMessage, got ${tgCopyMessageCount}`);

    const slab0DbRow = sqlite
      .prepare('SELECT delivered_bot_msg_id FROM active_delivery_chunks WHERE user_hash = ? AND device_id = ? AND source_id = ? AND chunk_index = 0')
      .get(userHashA, 'dev_a1', slabIds[0]) as { delivered_bot_msg_id: number };
    const firstMsgId = Number(slab0DbRow.delivered_bot_msg_id);
    assert.ok(firstMsgId > 5000, 'active_delivery_chunks must persist delivered_bot_msg_id');

    const requestSlabWithPacing = async (slabId: string, forceRefresh = false) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await callWorker('POST', '/api/v1/stream/request-slab', {
          headers: { Authorization: `Bearer ${tokenA}` },
          body: {
            slab_id: slabId,
            target_chat_id: '100001',
            ...(forceRefresh ? { force_refresh: true } : {}),
          },
        });
        if (res.status === 429) {
          await delay(Math.min(1600, Math.max(250, Number(res.json.retry_after_ms || 1100))));
          continue;
        }
        return res;
      }
      throw new Error(`requestSlabWithPacing exceeded retries for slab ${slabId}`);
    };

    // 6b. Trigger LRU eviction (TP_V1_DELIVERY_LRU_MAX = 3): request slabs 1, 2, 3 -> slab 0 should be conditionally evicted
    for (const idx of [1, 2, 3]) {
      const res = await requestSlabWithPacing(slabIds[idx], false);
      assert.equal(res.status, 200, `slab ${idx} failed: ${JSON.stringify(res.json)}`);
    }
    await Promise.all(pendingWaitUntils.splice(0));

    const remainingLru = sqlite
      .prepare('SELECT source_id FROM active_delivery_chunks WHERE user_hash = ? AND device_id = ? ORDER BY source_id')
      .all(userHashA, 'dev_a1') as Array<{ source_id: string }>;
    assert.equal(remainingLru.length, 3, `LRU window must stay at 3 active slabs, got ${remainingLru.length}`);
    assert.ok(tgDeletedIds.includes(firstMsgId), 'Evicted oldest slab must have its Bot message deleted via deleteMessages');

    // 6c. force_refresh on slab 3 -> replaces delivered_bot_msg_id and deletes old message
    const beforeForceRow = sqlite
      .prepare('SELECT delivered_bot_msg_id FROM active_delivery_chunks WHERE user_hash = ? AND device_id = ? AND source_id = ? AND chunk_index = 0')
      .get(userHashA, 'dev_a1', slabIds[3]) as { delivered_bot_msg_id: number };
    const forceRes = await requestSlabWithPacing(slabIds[3], true);
    await Promise.all(pendingWaitUntils.splice(0));
    assert.equal(forceRes.status, 200, `force_refresh failed: ${JSON.stringify(forceRes.json)}`);
    const afterForceRow = sqlite
      .prepare('SELECT delivered_bot_msg_id FROM active_delivery_chunks WHERE user_hash = ? AND device_id = ? AND source_id = ? AND chunk_index = 0')
      .get(userHashA, 'dev_a1', slabIds[3]) as { delivered_bot_msg_id: number };
    assert.notEqual(afterForceRow.delivered_bot_msg_id, beforeForceRow.delivered_bot_msg_id);
    assert.ok(tgDeletedIds.includes(beforeForceRow.delivered_bot_msg_id), 'force_refresh must delete the replaced bot message');

    results.push({
      id: 'K6',
      name: 'Stream Slab Singleflight, Conditional LRU-Eviction & Force-Refresh',
      status: 'PASS',
      detail: `4x parallel Slab-0 -> exakt 1 copyMessage (msg=${firstMsgId}), LRU-Fenster=3/3 (evicted msg=${firstMsgId}), force_refresh ersetzt msg=${beforeForceRow.delivered_bot_msg_id}->${afterForceRow.delivered_bot_msg_id}`,
    });
  }

  // ==========================================================================
  // KOLLISION 7: Real Web-Client TelePortCatalogSyncEngine Serialization & In-Flight Scrub Protection
  // ==========================================================================
  {
    let progressPostCount = 0;
    let userStateGetCount = 0;
    let maxConcurrentProgressPosts = 0;
    let activeProgressPosts = 0;
    let progressPostHook: (() => Promise<void> | void) | null = null;

    const mockKeyring = {
      async init() {},
      getMeta() {
        return {
          user_hash: userHashA,
          device_id: 'dev_a1',
          current_key_version: 2,
          db_epoch_id: '',
        };
      },
      getDeviceId: () => 'dev_a1',
      getSessionToken: () => tokenA,
      getServerNowMs: () => Date.now(),
      getHighestSeenKeyVersion: () => 2,
      hasUserPrivateKey: () => true,
      getUserPrivateKey: () => userPrivKeyA,
      getLiveAppKey: () => liveAppKeyV2,
      async refreshMyEnvelopes() { return true; },
      async refreshSelfEnvelopes() { return true; },
      async fetchWithKeyringAuth(urlStr: string, init: RequestInit = {}) {
        const parsed = new URL(urlStr, WORKER_ORIGIN);
        const method = String(init.method || 'GET').toUpperCase();
        const hdrs: Record<string, string> = { Authorization: `Bearer ${tokenA}` };
        if (init.headers) {
          const h = new Headers(init.headers);
          h.forEach((v, k) => {
            hdrs[k] = v;
          });
        }
        if (parsed.pathname === '/api/user/progress' && method === 'POST') {
          progressPostCount++;
          activeProgressPosts++;
          maxConcurrentProgressPosts = Math.max(maxConcurrentProgressPosts, activeProgressPosts);
          try {
            if (progressPostHook) {
              const hook = progressPostHook;
              progressPostHook = null;
              await hook();
            }
            await delay(35);
            const r = await callWorker(method, parsed.pathname + parsed.search, {
              headers: hdrs,
              body: typeof init.body === 'string' ? init.body : undefined,
            });
            return new Response(JSON.stringify(r.json), { status: r.status, headers: r.headers });
          } finally {
            activeProgressPosts--;
          }
        }
        if (parsed.pathname === '/api/user/state' && method === 'GET') {
          userStateGetCount++;
          await delay(35);
        }
        const r = await callWorker(method, parsed.pathname + parsed.search, {
          headers: hdrs,
          body: typeof init.body === 'string' ? init.body : undefined,
        });
        return new Response(JSON.stringify(r.json), { status: r.status, headers: r.headers });
      },
    } as unknown as TelePortClientKeyring;

    const engine = new TelePortCatalogSyncEngine(mockKeyring);
    await engine.init();

    // 7a. In-flight local scrub during HTTP 200 OK:
    // Client starts syncing position=100s; while POST is in flight, user scrubs to 250s!
    // Must NEVER overwrite 250s with 100s and must immediately follow up so server converges to 250s.
    const mediaId = 'm_777';
    assertValidContractId(mediaId, 'media_id');
    progressPostHook = async () => {
      await delay(10);
      await engine.saveLocalWatchProgress(
        { media_id: mediaId, season: 0, episode: 0, position_sec: 250, duration_sec: 3600 },
        true
      );
    };
    await engine.onPlaybackPause({
      media_id: mediaId,
      season: 0,
      episode: 0,
      position_sec: 100,
      duration_sec: 3600,
    });

    const localAfter200 = engine.getWatchProgress(mediaId);
    assert.ok(localAfter200, 'Local watch progress must exist');
    assert.equal(localAfter200.state.position_sec, 250, 'Newer in-flight scrub (250s) must survive 200 OK of older POST (100s)');
    assert.equal(localAfter200.dirty, false, 'Follow-up sync must have committed 250s to server');
    assert.equal(maxConcurrentProgressPosts, 1, 'Per-key serialization must prevent concurrent POSTs for same progress_key');

    // Verify server D1 row actually holds 250s!
    const serverRow200 = sqlite
      .prepare('SELECT revision_id, key_version, encrypted_state_b64u FROM watch_progress WHERE user_hash = ? AND media_id = ?')
      .get(userHashA, mediaId) as { revision_id: number; key_version: number; encrypted_state_b64u: string };
    const decryptedServer200 = JSON.parse(
      await decryptGcmV2Envelope(
        serverRow200.encrypted_state_b64u,
        userPrivKeyA,
        buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, serverRow200.key_version, serverRow200.revision_id),
        BUCKET_SIZE_USER_STATE,
        INFLATE_MAX_USER_STATE_BYTES
      )
    ) as { position_sec: number };
    assert.equal(decryptedServer200.position_sec, 250, 'Server D1 state must match converged 250s');

    // 7b. 409 VERSION_CONFLICT + concurrent local scrub:
    // Another device advances server to 180s (t = now + 2000).
    // Client A tries to push 150s (t = now + 1000) with stale revision -> triggers 409.
    // WHILE that 409 request is in flight, user scrubs locally to 320s (t = now + 5000)!
    // Client A's 409 handler must compare server_row (180s) against latestAfterDecrypt (320s) and push 320s!
    const otherDevTs = Date.now() + 2000;
    const expectedOtherDevRev = serverRow200.revision_id + 1;
    const otherDevEnc = await encryptGcmV2Envelope(
      JSON.stringify({
        media_id: mediaId,
        season: 0,
        episode: 0,
        position_sec: 180,
        duration_sec: 3600,
        updated_at: otherDevTs,
      }),
      userPrivKeyA,
      buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, 2, expectedOtherDevRev),
      BUCKET_SIZE_USER_STATE
    );
    const otherDevRes = await callWorker('POST', '/api/user/progress', {
      headers: { Authorization: `Bearer ${tokenA}`, 'X-Idempotency-Key': 'other-dev-conflict' },
      body: {
        profile_id: profileId,
        media_id: mediaId,
        season: 0,
        episode: 0,
        base_revision_id: serverRow200.revision_id,
        expected_revision_id: serverRow200.revision_id,
        key_version: 2,
        encrypted_state_b64u: otherDevEnc,
        updated_at: otherDevTs,
      },
    });
    assert.equal(otherDevRes.status, 200, `otherDev progress write failed: ${JSON.stringify(otherDevRes.json)}`);
    const otherDevRev = Number(otherDevRes.json.revision_id);
    assert.equal(otherDevRev, expectedOtherDevRev, 'otherDev revision must match next monotonic revision');

    // Next POST from engine will hit 409; during its flight, scrub locally to 320s with future timestamp
    progressPostHook = async () => {
      await delay(10);
      await engine.saveLocalWatchProgress(
        { media_id: mediaId, season: 0, episode: 0, position_sec: 320, duration_sec: 3600 },
        true
      );
      // Ensure local timestamp strictly beats otherDevTs (simulate fresh local edit after server write)
      const rec = engine.getWatchProgress(mediaId);
      if (rec) {
        rec.updated_at = otherDevTs + 3000;
        rec.state.updated_at = otherDevTs + 3000;
      }
    };
    await engine.onPlaybackPause({
      media_id: mediaId,
      season: 0,
      episode: 0,
      position_sec: 150,
      duration_sec: 3600,
    });

    const localAfter409 = engine.getWatchProgress(mediaId);
    assert.ok(localAfter409);
    assert.equal(localAfter409.state.position_sec, 320, '409 server_row (180s) must NOT overwrite newer in-flight local scrub (320s)');
    const serverRow409 = sqlite
      .prepare('SELECT revision_id, key_version, encrypted_state_b64u FROM watch_progress WHERE user_hash = ? AND media_id = ?')
      .get(userHashA, mediaId) as { revision_id: number; key_version: number; encrypted_state_b64u: string };
    // Engine encrypts rebased retry with sentRevisionId + 1 (= otherDevRev + 1); try serverRow409.revision_id first, then otherDevRev + 1
    let decryptedServer409Text: string;
    try {
      decryptedServer409Text = await decryptGcmV2Envelope(
        serverRow409.encrypted_state_b64u,
        userPrivKeyA,
        buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, serverRow409.key_version, serverRow409.revision_id),
        BUCKET_SIZE_USER_STATE,
        INFLATE_MAX_USER_STATE_BYTES
      );
    } catch {
      decryptedServer409Text = await decryptGcmV2Envelope(
        serverRow409.encrypted_state_b64u,
        userPrivKeyA,
        buildProgressAadV2(userHashA, profileId, mediaId, 0, 0, serverRow409.key_version, otherDevRev + 1),
        BUCKET_SIZE_USER_STATE,
        INFLATE_MAX_USER_STATE_BYTES
      );
    }
    const decryptedServer409 = JSON.parse(decryptedServer409Text) as { position_sec: number };
    assert.equal(decryptedServer409.position_sec, 320, 'Server D1 must converge to 320s after 409 LWW rebase');

    // 7c. 5 parallel pullUserStateOnce(true) calls -> singleflight executes exactly 1 GET /api/user/state
    userStateGetCount = 0;
    const pulls = await Promise.all([
      engine.pullUserStateOnce(true),
      engine.pullUserStateOnce(true),
      engine.pullUserStateOnce(true),
      engine.pullUserStateOnce(true),
      engine.pullUserStateOnce(true),
    ]);
    assert.equal(userStateGetCount, 1, `5 parallel pullUserStateOnce(true) must coalesce into 1 GET, got ${userStateGetCount}`);
    assert.ok(pulls.every((p) => p.ok));

    results.push({
      id: 'K7',
      name: 'Web-Client TelePortCatalogSyncEngine Serialisierung & In-Flight Scrubs (0x02 / 4 KiB)',
      status: 'PASS',
      detail: `Max-Concurrent-POSTs=${maxConcurrentProgressPosts}, 200-Race->250s (Client+Server), 409-Race->320s (Client+Server), 5x pullUserStateOnce -> ${userStateGetCount} GET`,
    });
  }

  // Restore fetch
  globalThis.fetch = originalFetch;

  console.log('\n=== TELEPORT V1 LIVE CONCURRENCY COLLISION SIMULATION (REAL WORKER + SQLITE 3.54) ===');
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} | ${r.name}`);
    console.log(`       -> ${r.detail}`);
  }
  console.log(`\nGESAMTERGEBNIS: ${results.length}/${results.length} Kollisions-Szenarien bestanden (0 Races, 0 Lost Updates, 0 Quota-Bypasses).\n`);
}

main().catch((err) => {
  console.error('\n[SIMULATION FAILED]', err);
  process.exit(1);
});
