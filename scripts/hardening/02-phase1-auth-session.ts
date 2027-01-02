import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import {
  bytesToBase64Url,
  computeCtrCounterBlock,
  decryptGcmEnvelopeUtf8,
  deriveEd25519PublicKey,
  derivePairingSasCode,
  deriveX25519PublicKey,
  ed25519Sign,
  ed25519Verify,
  encryptGcmEnvelope,
  generateEd25519Keypair,
  generateX25519Keypair,
  hexToBytes,
  xcryptCtrChunkAtOffset,
} from '../../src/crypto/teleport-crypto';
import {
  VISUAL_SAS_SYMBOLS_32,
  computeInviteRegMacB64u,
  deriveClubCardKeysV1,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveR2SnapshotPaths,
  deriveVisualSas3,
  encodeWrappedUserKeyPayload,
  generateAdminEscrowX25519KeyPair,
  parseClubCardPayloadV1,
  sealRecoveryVaultV1,
  signR2SnapshotManifest,
  splitRecoverySecret2of2,
  verifyR2SnapshotManifest,
  wrapKeyEnvelopeV2,
} from '../../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../../src/catalog/teleport-catalog-sync';
import { TelePortClientKeyring, TelePortKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules, extractStaticTmaAssets } from '../build-worker.mjs';
import {
  CHUNK_200MB,
  listWorkerModuleGroupFiles,
  readWorkerModuleGroup,
  readSetupStudioSource,
  readMainActivityKtGroup,
} from './helpers';

export async function testPhase1AuthAndSessionHardening(): Promise<void> {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
  const req = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { DatabaseSync } = req('node:sqlite') as {
    DatabaseSync: new (location: string) => {
      exec(sql: string): void;
      prepare(sql: string): {
        run(...args: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
        get(...args: unknown[]): Record<string, unknown> | undefined;
        all(...args: unknown[]): Record<string, unknown>[];
      };
    };
  };

  const sqlite = new DatabaseSync(':memory:');
  const normalizeArg = (val: unknown): unknown => {
    if (val === undefined) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    return val;
  };
  const makeStmt = (sql: string, boundArgs: unknown[] = []) => ({
    _sql: sql,
    _args: boundArgs,
    bind(...args: unknown[]) {
      return makeStmt(sql, args.map(normalizeArg));
    },
    async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...boundArgs);
      if (!row) return null;
      if (col) return (row[col] as T) ?? null;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>() {
      const trimmed = sql.trim().toUpperCase();
      const returnsRows =
        trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING');
      if (returnsRows) {
        return { success: true, results: sqlite.prepare(sql).all(...boundArgs).map((r) => ({ ...r })) as T[], meta: { changes: 0 } };
      }
      const info = sqlite.prepare(sql).run(...boundArgs);
      return { success: true, results: [] as T[], meta: { changes: Number(info.changes) } };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...boundArgs);
      return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
  });
  const d1 = {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const st of stmts) {
          const trimmed = st._sql.trim().toUpperCase();
          const returnsRows =
            trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING');
          if (returnsRows) {
            out.push({ success: true, results: sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r })), meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(st._sql).run(...st._args);
            out.push({ success: true, results: [], meta: { changes: Number(info.changes) } });
          }
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try { sqlite.exec('ROLLBACK'); } catch {}
        throw err;
      }
      return out;
    },
  };

  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000, 'assembleWorkerFromModules() must return worker source');
  const tmpPath = path.join(os.tmpdir(), `tp-p1-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let worker: {
    fetch(
      request: Request,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
    ): Promise<Response>;
  };
  try {
    const mod = (await import(pathToFileURL(tmpPath).href)) as { default: typeof worker };
    worker = mod.default;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const enc = new TextEncoder();
  const toHex = (buf: ArrayBuffer | Uint8Array): string =>
    Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  const hmacSha256 = async (keyData: string | Uint8Array, msg: string): Promise<Uint8Array> => {
    const rawKey = typeof keyData === 'string' ? enc.encode(keyData) : keyData;
    const key = await crypto.subtle.importKey('raw', rawKey as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  };
  const sha256Hex = async (msg: string): Promise<string> =>
    toHex(await crypto.subtle.digest('SHA-256', enc.encode(msg)));
  const genEd25519 = async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' } as unknown as AlgorithmIdentifier, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    return {
      publicKeyB64u: bytesToBase64Url(pub),
      async sign(msg: string): Promise<string> {
        const s = await crypto.subtle.sign({ name: 'Ed25519' } as unknown as AlgorithmIdentifier, kp.privateKey, enc.encode(msg));
        return bytesToBase64Url(new Uint8Array(s));
      },
    };
  };
  const signV1Session = async (secret: string, payload: Record<string, unknown>): Promise<string> => {
    const body = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
    const input = `tp1s.${body}`;
    return `${input}.${bytesToBase64Url(await hmacSha256(secret, input))}`;
  };
  const signLegacyTmaToken = async (secret: string, payload: Record<string, unknown>): Promise<string> => {
    const payloadHex = toHex(enc.encode(JSON.stringify(payload)));
    const sigHex = toHex(await hmacSha256(secret, payloadHex));
    return `${payloadHex}.${sigHex}`;
  };
  const buildSignedInitData = async (botToken: string, userId: number, authDateSec: number): Promise<string> => {
    const userJson = JSON.stringify({ id: userId, first_name: 'Audit', username: 'audit_user' });
    const params = new URLSearchParams();
    params.set('auth_date', String(authDateSec));
    params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .map(([k, v]) => `${k}=${v}`)
      .sort();
    const secretKey = await hmacSha256('WebAppData', botToken);
    const hashHex = toHex(await hmacSha256(secretKey, pairs.join('\n')));
    params.set('hash', hashHex);
    return params.toString();
  };

  const adminKp = await genEd25519();
  const BOT_TOKEN = '999888:AUDIT_BOT_TOKEN_12345';
  const WEBHOOK_SECRET = 'wh_super_secret_token_9876543210';
  const JWT_SECRET = 'jwt_prod_secret_0123456789abcdef';
  const SESSION_SECRET = 'tp_v1_prod_session_secret_0123456789';
  const USER_ID_PEPPER = 'tp_v1_prod_pepper_0123456789';
  const ORIGIN = 'https://prod.teleport.edge';

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith(`https://api.telegram.org/bot${BOT_TOKEN}/`)) {
      return new Response(JSON.stringify({ ok: true, result: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const baseEnv: Record<string, unknown> = {
      DB: d1,
      BOT_TOKEN,
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      WEBHOOK_SECRET_TOKEN: WEBHOOK_SECRET,
      TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
      JWT_SECRET,
      USER_ID_PEPPER,
      TELEPORT_SESSION_SECRET: SESSION_SECRET,
      ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
      ADMIN_IDS: '777001',
    };
    const ctx = {
      waitUntil(_p: Promise<unknown>) {},
      passThroughOnException() {},
    };
    const call = async (
      method: string,
      pathAndQuery: string,
      opts: {
        envOverride?: Record<string, unknown>;
        headers?: Record<string, string>;
        body?: unknown;
        adminSign?: boolean;
        ip?: string;
      } = {}
    ) => {
      const rawBody =
        opts.body === undefined ? '' : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      const hdrs: Record<string, string> = {
        'CF-Connecting-IP': opts.ip || '198.51.100.55',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      };
      if (opts.adminSign) {
        const ts = String(Date.now());
        const nonce = `p1_${crypto.randomUUID()}`;
        const canonical = [method.toUpperCase(), pathAndQuery, await sha256Hex(rawBody), ts, nonce].join('\n');
        hdrs['X-Admin-Timestamp'] = ts;
        hdrs['X-Admin-Nonce'] = nonce;
        hdrs['X-Admin-Signature'] = await adminKp.sign(canonical);
      }
      const reqObj = new Request(`${ORIGIN}${pathAndQuery}`, {
        method,
        headers: hdrs,
        ...(method !== 'GET' && method !== 'HEAD' ? { body: rawBody } : {}),
      });
      const envToUse = opts.envOverride ? { ...baseEnv, ...opts.envOverride } : baseEnv;
      const res = await worker.fetch(reqObj, envToUse, ctx);
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(text) as Record<string, unknown>; } catch {}
      return { status: res.status, json, headers: res.headers, text };
    };

    // Bootstrap D1 schemas
    await call('GET', '/health');
    await call('GET', '/api/user/state');

    // 1. Webhook Fail-Closed, No Query Secret, and Env-Secret Floor over D1
    {
      const noSecretEnv = { WEBHOOK_SECRET_TOKEN: '', TELEGRAM_WEBHOOK_SECRET: '', WEBHOOK_SECRET: '' };
      const resFailClosed = await call('POST', '/webhook', {
        envOverride: noSecretEnv,
        body: { update_id: 1 },
      });
      assert.equal(resFailClosed.status, 401, 'POST /webhook without configured secret must fail closed (401)');

      const resQueryRejected = await call('POST', `/webhook?secret=${encodeURIComponent(WEBHOOK_SECRET)}`, {
        body: { update_id: 2 },
      });
      assert.equal(resQueryRejected.status, 401, 'POST /webhook?secret=... query param must be rejected (401)');

      // Seed malicious/disabled D1 webhook config attempting to clear envSecret
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?, 'config', ?, ?)`
        )
        .run('TG_WEBHOOK_SECURITY_CONFIG_V1', JSON.stringify({ secretToken: '', explicitlyDisabled: true }), Date.now());
      const resStillProtected = await call('POST', '/webhook', {
        body: { update_id: 3 },
      });
      assert.equal(
        resStillProtected.status,
        401,
        'D1 explicitlyDisabled/empty secretToken must NOT override env.WEBHOOK_SECRET_TOKEN'
      );

      const resHeaderOk = await call('POST', '/webhook', {
        headers: { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
        body: { update_id: 4 },
      });
      assert.equal(resHeaderOk.status, 200, 'POST /webhook with valid X-Telegram-Bot-Api-Secret-Token must succeed');
    }

    // 2. /setwebhook Query Auth Removed + Header Auth Enforced
    {
      const swQuerySecret = await call('GET', `/setwebhook?secret=${encodeURIComponent(WEBHOOK_SECRET)}`);
      assert.equal(swQuerySecret.status, 401, 'GET /setwebhook?secret=... must be rejected (401)');

      const swQueryToken = await call('GET', `/setwebhook?token=${encodeURIComponent(WEBHOOK_SECRET)}`);
      assert.equal(swQueryToken.status, 401, 'GET /setwebhook?token=... must be rejected (401)');

      const swHeaderOk = await call('POST', '/setwebhook', {
        headers: { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      });
      assert.equal(swHeaderOk.status, 200, 'POST /setwebhook with valid secret header must succeed');
    }

    // 3. Domain Separation for Session Tokens (Legacy TMA + V1 Fallback)
    {
      const nowMs = Date.now();
      const adminPayload = { uid: '777001', username: 'admin', isAdmin: true, iat: nowMs, exp: nowMs + 3600_000 };
      const webhookSignedToken = await signLegacyTmaToken(WEBHOOK_SECRET, adminPayload);
      const resWhToken = await call('POST', '/setwebhook', {
        headers: { Authorization: `Bearer ${webhookSignedToken}` },
      });
      assert.equal(resWhToken.status, 401, 'Legacy session signed with TELEGRAM_WEBHOOK_SECRET must be rejected');

      const botSignedToken = await signLegacyTmaToken(BOT_TOKEN, adminPayload);
      const resBotTokenWhenJwtSet = await call('POST', '/setwebhook', {
        headers: { Authorization: `Bearer ${botSignedToken}` },
      });
      assert.equal(
        resBotTokenWhenJwtSet.status,
        401,
        'Legacy session signed with BOT_TOKEN must be rejected when JWT_SECRET is set'
      );

      // V1 session secret fallback separation when TELEPORT_SESSION_SECRET is unset
      const uhFallback = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880001'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhFallback, nowMs, nowMs);
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_fb1', 'web', 'FB', 'pk', 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhFallback, nowMs, nowMs);

      const rawPepperToken = await signV1Session(USER_ID_PEPPER, { uh: uhFallback, did: 'dev_fb1', exp: nowMs + 3600_000 });
      const resRawPepper = await call('GET', '/api/v1/items', {
        envOverride: { TELEPORT_SESSION_SECRET: '', SESSION_HMAC_SECRET: '' },
        headers: { Authorization: `Bearer ${rawPepperToken}` },
      });
      assert.equal(resRawPepper.status, 404, 'V1 token signed with raw USER_ID_PEPPER (no domain prefix) must be rejected');

      const prefixedPepperToken = await signV1Session(`tp_v1_session_hmac_v1:${USER_ID_PEPPER}`, {
        uh: uhFallback,
        did: 'dev_fb1',
        exp: nowMs + 3600_000,
      });
      const resPrefixedPepper = await call('GET', '/api/v1/items', {
        envOverride: { TELEPORT_SESSION_SECRET: '', SESSION_HMAC_SECRET: '' },
        headers: { Authorization: `Bearer ${prefixedPepperToken}` },
      });
      assert.equal(resPrefixedPepper.status, 200, 'V1 token signed with domain-separated pepper fallback must succeed');
    }

    // 4. Atomic bootstrap-device Race, Revocation Churn Limit & Revoked Device-ID Resurrection Guard
    {
      const nowMs = Date.now();
      const uhBoot = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880002'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhBoot, nowMs, nowMs);
      const bootToken = await signV1Session(SESSION_SECRET, { uh: uhBoot, did: '', tma: true, exp: nowMs + 3600_000 });

      const userPsk = crypto.getRandomValues(new Uint8Array(32));
      const userPrivKey = crypto.getRandomValues(new Uint8Array(32));
      const makeBootstrapPayload = async (
        deviceId: string,
        deviceName: string,
        existing?: {
          kp: Awaited<ReturnType<typeof genEd25519>>;
          encPubKey: string;
          encKeySig: string;
        }
      ) => {
        const kp = existing?.kp ?? (await genEd25519());
        const encPubKey = existing?.encPubKey ?? generateX25519Keypair().publicKeyB64u;
        assert.equal(kp.publicKeyB64u.length, 43, 'Ed25519 device_pubkey_b64u must be 43 unpadded Base64URL chars');
        assert.equal(encPubKey.length, 43, 'X25519 enc_pub_key must be 43 unpadded Base64URL chars');
        assert.notEqual(kp.publicKeyB64u, encPubKey, 'Ed25519 device_pubkey_b64u and X25519 enc_pub_key must be distinct');
        const encKeySig = existing?.encKeySig ?? (await kp.sign(`TP_ENC_BIND:${deviceId}:${encPubKey}`));
        const devicePsk = await deriveDevicePsk(userPsk, uhBoot, deviceId);
        const userKeyPlain = encodeWrappedUserKeyPayload({
          kind: 'primary',
          userPrivateKey32: userPrivKey,
          devicePsk32: devicePsk,
          userPsk32: userPsk,
        });
        const wrappedUserKey = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: userKeyPlain,
          recipientEncPubB64u: encPubKey,
          activePsk32: devicePsk,
          userHash: uhBoot,
          deviceId,
          keySlot: 'user',
        });
        return {
          kp,
          encPubKey,
          encKeySig,
          body: {
            device_id: deviceId,
            platform: 'web',
            device_name: deviceName,
            device_pubkey_b64u: kp.publicKeyB64u,
            enc_pub_key: encPubKey,
            enc_key_sig_b64u: encKeySig,
            wrapped_user_key_b64u: wrappedUserKey,
          },
        };
      };

      const [dev1, dev2] = await Promise.all([
        makeBootstrapPayload('dev_boot_1', 'Boot 1'),
        makeBootstrapPayload('dev_boot_2', 'Boot 2'),
      ]);

      const [b1, b2] = await Promise.all([
        call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.61',
          headers: { Authorization: `Bearer ${bootToken}` },
          body: dev1.body,
        }),
        call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.62',
          headers: { Authorization: `Bearer ${bootToken}` },
          body: dev2.body,
        }),
      ]);
      const bootStatuses = [b1.status, b2.status].sort((a, b) => a - b);
      assert.deepEqual(bootStatuses, [200, 409], `Parallel bootstrap-device must yield [200, 409], got ${bootStatuses}`);

      // Revoke the winning device and attempt to resurrect the exact same revoked device_id -> 409 DEVICE_ID_ALREADY_REVOKED
      const winningDevId = b1.status === 200 ? 'dev_boot_1' : 'dev_boot_2';
      const winningDev = b1.status === 200 ? dev1 : dev2;
      sqlite
        .prepare('UPDATE user_devices SET revoked_at = ? WHERE user_hash = ? AND device_id = ?')
        .run(nowMs - 5000, uhBoot, winningDevId);

      const resurrectPayload = await makeBootstrapPayload(winningDevId, 'Resurrect Attempt', {
        kp: winningDev.kp,
        encPubKey: winningDev.encPubKey,
        encKeySig: winningDev.encKeySig,
      });
      const resurrectRes = await call('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.63',
        headers: { Authorization: `Bearer ${bootToken}` },
        body: resurrectPayload.body,
      });
      assert.equal(resurrectRes.status, 409, 'Reusing a revoked device_id in bootstrap-device must be rejected (409)');
      assert.equal(resurrectRes.json.error, 'DEVICE_ID_ALREADY_REVOKED');

      // Seed a second revocation in 30d window (total 2 = TP_V1_MAX_REVOCATIONS_30D) -> bootstrap-device must return 403 churn limit
      sqlite
        .prepare(
          `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_rev_churn_2', 'web', 'Rev2', 'pk', 'ek', 'sig', 'wuk', 'tgh', ?, ?, ?)`
        )
        .run(uhBoot, nowMs - 2000, nowMs - 3000, nowMs - 4000);

      const churnPayload = await makeBootstrapPayload('dev_boot_fresh', 'Fresh After Churn');
      const churnRes = await call('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.64',
        headers: { Authorization: `Bearer ${bootToken}` },
        body: churnPayload.body,
      });
      assert.equal(churnRes.status, 403, 'bootstrap-device must enforce 30d revocation churn limit (403)');
      assert.equal(churnRes.json.error, 'REVOCATION_CHURN_LIMIT_EXCEEDED');
    }

    // 5. Hardened pairing/poll (POST-only + Ed25519 PoP + Active User Check) & admin/users Revoke Cascades to pairing_sessions
    {
      const nowMs = Date.now();
      const uhPair = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880003'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhPair, nowMs, nowMs);
      const phoneKp = await genEd25519();
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_pair_host', 'web', 'Host', ?, 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhPair, phoneKp.publicKeyB64u, nowMs, nowMs);
      const hostToken = await signV1Session(SESSION_SECRET, { uh: uhPair, did: 'dev_pair_host', exp: nowMs + 3600_000 });

      const pairUserPsk = crypto.getRandomValues(new Uint8Array(32));
      const pairUserPrivKey = crypto.getRandomValues(new Uint8Array(32));
      const pairAppKeyV1 = crypto.getRandomValues(new Uint8Array(32));
      const buildPairingEnvelopes = async (tvDeviceId: string, tvEncPubB64u: string) => {
        const pairPsk = crypto.getRandomValues(new Uint8Array(32));
        const tvDevicePsk = await deriveDevicePsk(pairUserPsk, uhPair, tvDeviceId);
        const leafUserKeyPlain = encodeWrappedUserKeyPayload({
          kind: 'leaf',
          userPrivateKey32: pairUserPrivKey,
          devicePsk32: tvDevicePsk,
        });
        const [pairingWrappedUserKey, permanentWrappedUserKey, wrappedAppKeyV1] = await Promise.all([
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: leafUserKeyPlain,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: pairPsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: 'pair-user',
          }),
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: leafUserKeyPlain,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: tvDevicePsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: 'user',
          }),
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: pairAppKeyV1,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: tvDevicePsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: '1',
          }),
        ]);
        return {
          pairing_wrapped_user_key_b64u: pairingWrappedUserKey,
          wrapped_user_key_b64u: permanentWrappedUserKey,
          wrapped_app_keys_b64u: { '1': wrappedAppKeyV1 },
        };
      };
      const solvePow = async (ip: string): Promise<{ pow_challenge: string; pow_nonce: string }> => {
        const powRes = await call('GET', '/api/v1/pairing/pow', { ip });
        assert.equal(powRes.status, 200);
        const ch = String(powRes.json.pow_challenge);
        const diff = Number(powRes.json.difficulty || 12);
        for (let n = 0; n < 200000; n++) {
          const nonce = String(n);
          const digest = new Uint8Array(
            await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`tp-v2-pow:${ch}:${nonce}`))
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
          if (ok) return { pow_challenge: ch, pow_nonce: nonce };
        }
        throw new Error('Failed to solve PoW');
      };

      const tvKp = await genEd25519();
      const wrongKp = await genEd25519();
      const tvDevId = 'tv_p1_audit';
      const tvEncPub = generateX25519Keypair().publicKeyB64u;
      const tvBindSig = await tvKp.sign(`TP_ENC_BIND:${tvDevId}:${tvEncPub}`);
      const pow1 = await solvePow('198.51.100.71');

      const startRes = await call('POST', '/api/v1/pairing/start', {
        ip: '198.51.100.71',
        body: {
          device_id: tvDevId,
          platform: 'android_tv',
          device_name: 'Audit TV',
          device_pubkey_b64u: tvKp.publicKeyB64u,
          device_enc_pub_key: tvEncPub,
          enc_key_sig_b64u: tvBindSig,
          ...pow1,
        },
      });
      assert.equal(startRes.status, 200);
      const code = String(startRes.json.pairing_code);

      // GET /api/v1/pairing/poll must be rejected (404)
      const getPoll = await call('GET', `/api/v1/pairing/poll?pairing_code=${encodeURIComponent(code)}&device_id=${tvDevId}`);
      assert.equal(getPoll.status, 404, 'GET /api/v1/pairing/poll must be rejected (POST-only)');

      // POST without signature -> 400
      const noSigPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.72',
        body: { pairing_code: code, device_id: tvDevId },
      });
      assert.equal(noSigPoll.status, 400, 'POST /api/v1/pairing/poll without timestamp/device_poll_sig_b64u must fail (400)');

      // POST with wrong Ed25519 key signature -> 403
      const pollTs = Date.now();
      const badSig = await wrongKp.sign(`TP_PAIR_POLL:${code}:${tvDevId}:${pollTs}`);
      const badSigPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.73',
        body: { pairing_code: code, device_id: tvDevId, timestamp: pollTs, device_poll_sig_b64u: badSig },
      });
      assert.equal(badSigPoll.status, 403, 'POST /api/v1/pairing/poll with wrong Ed25519 signature must fail (403)');
      assert.equal(badSigPoll.json.error, 'PAIRING_POLL_SIGNATURE_INVALID');

      // Lookup & Commit pairing (V1.4-Final §5.3 #5)
      const luRes = await call('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.74',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: { pairing_code: code, phone_device_id: 'dev_pair_host', phone_enc_pub_key: generateX25519Keypair().publicKeyB64u },
      });
      assert.equal(luRes.status, 200);
      const commitSig1 = await phoneKp.sign(
        `TP_PAIR_COMMIT:${code}:${tvDevId}:${tvKp.publicKeyB64u}:${tvEncPub}:${uhPair}`
      );
      const pairEnvs1 = await buildPairingEnvelopes(tvDevId, tvEncPub);
      const cmRes = await call('POST', '/api/v1/pairing/commit', {
        ip: '198.51.100.75',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: {
          pairing_code: code,
          phone_device_id: 'dev_pair_host',
          phone_commit_sig_b64u: commitSig1,
          ...pairEnvs1,
        },
      });
      assert.equal(cmRes.status, 200);

      // Valid Ed25519 signature poll -> 200, idempotent, WITHOUT session_token
      const validTs = Date.now();
      const validSig = await tvKp.sign(`TP_PAIR_POLL:${code}:${tvDevId}:${validTs}`);
      const goodPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        body: { pairing_code: code, device_id: tvDevId, timestamp: validTs, device_poll_sig_b64u: validSig },
      });
      assert.equal(goodPoll.status, 200, `Valid Ed25519 poll failed: ${JSON.stringify(goodPoll.json)}`);
      assert.equal(goodPoll.json.status, 'approved');
      assert.equal(goodPoll.json.session_token, undefined, 'V1.4 pairing/poll must never return session_token');
      assert.ok(typeof goodPoll.json.pairing_wrapped_user_key_b64u === 'string');

      // Transient D1 error in tpV14IsDeviceRevoked must fail closed with 503 D1_UNAVAILABLE (Retry-After: 5),
      // NEVER fabricate 403/401, NEVER cache the transient fault, and NEVER wipe approved pairing_sessions!
      const baseDb = baseEnv.DB as {
        prepare(sql: string): unknown;
        batch(stmts: unknown[]): Promise<unknown>;
      };
      const makeRevocationFaultDb = (errMsg: string) => ({
        prepare(sql: string) {
          if (/FROM\s+device_revocations/i.test(sql)) {
            const failingStmt = {
              _isRevocationFault: true,
              bind() {
                return failingStmt;
              },
              async first() {
                throw new Error(errMsg);
              },
              async all() {
                throw new Error(errMsg);
              },
              async run() {
                throw new Error(errMsg);
              },
            };
            return failingStmt;
          }
          return baseDb.prepare(sql);
        },
        async batch(stmts: Array<{ _isRevocationFault?: boolean }>) {
          if (Array.isArray(stmts) && stmts.some((st) => st && st._isRevocationFault)) {
            throw new Error(errMsg);
          }
          return baseDb.batch(stmts);
        },
      });
      const faultTvDevId = 'tv_p1_d1fault';
      const faultCode = 'D1FAULT1';
      sqlite
        .prepare(
          `INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, phone_enc_pub_key, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, status, attempts, expires_at, created_at)
           VALUES (?, ?, 'android_tv', 'Fault TV', ?, ?, ?, ?, ?, ?, 'approved', 0, ?, ?)`
        )
        .run(
          faultCode,
          faultTvDevId,
          tvKp.publicKeyB64u,
          tvEncPub,
          '',
          uhPair,
          JSON.stringify(pairEnvs1.wrapped_app_keys_b64u),
          pairEnvs1.pairing_wrapped_user_key_b64u,
          Date.now() + 120000,
          Date.now()
        );
      const faultDbGeneric = makeRevocationFaultDb('network timeout during revocation lookup');
      const faultTs = Date.now();
      const faultPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        envOverride: { DB: faultDbGeneric, MOVIE_DB: faultDbGeneric },
        body: {
          pairing_code: faultCode,
          device_id: faultTvDevId,
          timestamp: faultTs,
          device_poll_sig_b64u: await tvKp.sign(`TP_PAIR_POLL:${faultCode}:${faultTvDevId}:${faultTs}`),
        },
      });
      assert.equal(
        faultPoll.status,
        503,
        `Transient D1 error during pairing/poll revocation check must return 503 (got ${faultPoll.status} ${JSON.stringify(faultPoll.json)})`
      );
      assert.equal(faultPoll.json.error, 'D1_UNAVAILABLE');
      assert.equal(faultPoll.headers.get('Retry-After'), '5');
      const intactSession = sqlite
        .prepare('SELECT status, wrapped_app_keys_b64u FROM pairing_sessions WHERE pairing_code = ?')
        .get(faultCode) as { status: string; wrapped_app_keys_b64u: string };
      assert.equal(
        intactSession.status,
        'approved',
        'Transient D1 error in pairing/poll must NOT destructively expire approved pairing_sessions'
      );
      assert.ok(intactSession.wrapped_app_keys_b64u.length > 2);

      // Next poll after D1 recovers must return 200 OK (proves transient fault was NOT cached)
      const recoverTs = Date.now();
      const recoveredPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        body: {
          pairing_code: faultCode,
          device_id: faultTvDevId,
          timestamp: recoverTs,
          device_poll_sig_b64u: await tvKp.sign(`TP_PAIR_POLL:${faultCode}:${faultTvDevId}:${recoverTs}`),
        },
      });
      assert.equal(
        recoveredPoll.status,
        200,
        `pairing/poll must recover after transient D1 error clears (got ${recoveredPoll.status} ${JSON.stringify(recoveredPoll.json)})`
      );
      assert.equal(recoveredPoll.json.status, 'approved');

      // Authenticated endpoint with uncached device_id must return 503 D1_UNAVAILABLE (not 401/403) when revocation lookup fails
      const faultSyncDevId = 'dev_d1fault_sync';
      sqlite
        .prepare(
          `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'Fault Sync', 'pk', 'ek', 'sig', 'wuk', '', NULL, ?, ?)`
        )
        .run(uhPair, faultSyncDevId, Date.now(), Date.now());
      const faultSyncToken = await signV1Session(SESSION_SECRET, {
        uh: uhPair,
        did: faultSyncDevId,
        exp: Date.now() + 3600_000,
      });
      const faultDbSqlite = makeRevocationFaultDb('D1_ERROR: database is locked');
      const faultSync = await call('GET', '/api/v1/sources/sync', {
        ip: '198.51.100.76',
        headers: { Authorization: `Bearer ${faultSyncToken}` },
        envOverride: { DB: faultDbSqlite, MOVIE_DB: faultDbSqlite },
      });
      assert.equal(
        faultSync.status,
        503,
        `Transient D1 error in tpV1ResolveAuthenticatedCaller revocation check must return 503 (got ${faultSync.status} ${JSON.stringify(faultSync.json)})`
      );
      assert.equal(faultSync.json.error, 'D1_UNAVAILABLE');
      assert.equal(faultSync.headers.get('Retry-After'), '5');

      // Start a second approved pairing session, then revoke user via admin/users -> pairing_sessions must be atomically wiped!
      const tvKp2 = await genEd25519();
      const tvDevId2 = 'tv_p1_revoked_user';
      const tvEncPub2 = generateX25519Keypair().publicKeyB64u;
      const pow2 = await solvePow('198.51.100.77');
      const startRes2 = await call('POST', '/api/v1/pairing/start', {
        ip: '198.51.100.77',
        body: {
          device_id: tvDevId2,
          platform: 'android_tv',
          device_name: 'Audit TV 2',
          device_pubkey_b64u: tvKp2.publicKeyB64u,
          device_enc_pub_key: tvEncPub2,
          enc_key_sig_b64u: await tvKp2.sign(`TP_ENC_BIND:${tvDevId2}:${tvEncPub2}`),
          ...pow2,
        },
      });
      const code2 = String(startRes2.json.pairing_code);
      await call('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.78',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: { pairing_code: code2, phone_device_id: 'dev_pair_host', phone_enc_pub_key: generateX25519Keypair().publicKeyB64u },
      });
      const pairEnvs2 = await buildPairingEnvelopes(tvDevId2, tvEncPub2);
      await call('POST', '/api/v1/pairing/commit', {
        ip: '198.51.100.79',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: {
          pairing_code: code2,
          phone_device_id: 'dev_pair_host',
          phone_commit_sig_b64u: await phoneKp.sign(
            `TP_PAIR_COMMIT:${code2}:${tvDevId2}:${tvKp2.publicKeyB64u}:${tvEncPub2}:${uhPair}`
          ),
          ...pairEnvs2,
        },
      });

      const revokeAdminRes = await call('POST', '/api/v1/admin/users', {
        adminSign: true,
        ip: '198.51.100.80',
        body: { user_hash: uhPair, status: 'revoked' },
      });
      assert.equal(revokeAdminRes.status, 200);
      const wipedRow = sqlite
        .prepare('SELECT status, wrapped_app_keys_b64u, wrapped_user_key_b64u FROM pairing_sessions WHERE pairing_code = ?')
        .get(code2) as { status: string; wrapped_app_keys_b64u: string; wrapped_user_key_b64u: string };
      assert.equal(wipedRow.status, 'expired', 'admin/users revoke must atomically expire open pairing_sessions');
      assert.equal(wipedRow.wrapped_app_keys_b64u, '');
      assert.equal(wipedRow.wrapped_user_key_b64u, '');

      // Even if a session row were still 'approved' in DB for a revoked user, pairing/poll must block
      sqlite
        .prepare(`UPDATE pairing_sessions SET status = 'approved', wrapped_app_keys_b64u = '{"1":"x"}' WHERE pairing_code = ?`)
        .run(code2);
      const revTs = Date.now();
      const revPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.81',
        body: {
          pairing_code: code2,
          device_id: tvDevId2,
          timestamp: revTs,
          device_poll_sig_b64u: await tvKp2.sign(`TP_PAIR_POLL:${code2}:${tvDevId2}:${revTs}`),
        },
      });
      assert.equal(revPoll.status, 403, 'pairing/poll must block revoked user');
      assert.equal(revPoll.json.error, 'USER_REVOKED_OR_INACTIVE');
    }

    // 6. CORS Origin Hardening
    {
      const httpTgCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'http://web.telegram.org' },
      });
      assert.equal(
        httpTgCors.headers.get('Access-Control-Allow-Origin'),
        null,
        'CORS must reject insecure http://web.telegram.org'
      );

      const localhostProdCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(
        localhostProdCors.headers.get('Access-Control-Allow-Origin'),
        null,
        'CORS must reject http://localhost:3000 in production'
      );

      const httpsTgCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'https://web.telegram.org' },
      });
      assert.equal(
        httpsTgCors.headers.get('Access-Control-Allow-Origin'),
        'https://web.telegram.org',
        'CORS must allow https://web.telegram.org'
      );
    }

    // 7. shadow_quarantine Enforcement on Device & Pairing Mutations
    {
      const nowMs = Date.now();
      const uhQ = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880004'));
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at)
           VALUES (?, 'member', 'shadow_quarantine', ?, ?)`
        )
        .run(uhQ, nowMs, nowMs);
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_q1', 'web', 'Q1', 'pk', 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhQ, nowMs, nowMs);
      const qToken = await signV1Session(SESSION_SECRET, { uh: uhQ, did: 'dev_q1', exp: nowMs + 3600_000 });

      for (const [ep, body] of [
        ['/api/v1/auth/bootstrap-device', { device_id: 'dev_q2' }],
        ['/api/v1/pairing/lookup', { pairing_code: 'AAA-BBB', phone_enc_pub_key: 'pk' }],
        ['/api/v1/pairing/commit', { pairing_code: 'AAA-BBB', wrapped_user_key_b64u: 'x', wrapped_app_keys: { '1': 'y' } }],
        ['/api/v1/devices/remove', { device_id: 'dev_q1' }],
      ] as Array<[string, Record<string, unknown>]>) {
        const res = await call('POST', ep, {
          ip: '198.51.100.88',
          headers: { Authorization: `Bearer ${qToken}` },
          body,
        });
        assert.equal(res.status, 403, `shadow_quarantine must block ${ep} with 403, got ${res.status}`);
        assert.equal(res.json.error, 'ACCOUNT_RESTRICTED');
      }
    }

    // 8. GET /api/v1/items Production Guard & IP Rate-Limiting on Sensitive Auth Routes
    {
      const unauthItems = await call('GET', '/api/v1/items', { ip: '198.51.100.90' });
      assert.equal(unauthItems.status, 404, 'Unauthenticated GET /api/v1/items must return 404 in production');

      let saw429 = false;
      for (let i = 0; i < 12; i++) {
        const rlRes = await call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.99',
          body: {},
        });
        if (rlRes.status === 429) {
          saw429 = true;
          break;
        }
      }
      assert.ok(saw429, 'POST /api/v1/auth/bootstrap-device must enforce IP rate limiting (429)');
    }

    // 9. Telegram initData Future auth_date Skew Guard (+300s cap)
    {
      const nowSec = Math.floor(Date.now() / 1000);
      const futureInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec + 600);
      const futureRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.95',
        body: { initData: futureInitData },
      });
      assert.equal(futureRes.status, 401, 'Telegram initData with auth_date +600s in future must be rejected (401)');

      const currentInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec);
      const validRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.96',
        body: { initData: currentInitData },
      });
      // User 880005 is not in allowed_users yet, so valid HMAC proceeds past 401 to 403 USER_NOT_AUTHORIZED
      assert.equal(
        validRes.status,
        403,
        `Valid current initData must pass HMAC verification and reach allowlist check (403), got ${validRes.status}`
      );
      assert.equal(validRes.json.error, 'USER_NOT_AUTHORIZED');

      // Unauthorized launch must NOT burn the replay nonce yet, so retrying after invite/TPKEY1 import works
      const unauthRetryRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.97',
        body: { initData: currentInitData },
      });
      assert.equal(unauthRetryRes.status, 403, 'Unauthorized initData retry must still reach allowlist check (403)');
      assert.equal(unauthRetryRes.json.error, 'USER_NOT_AUTHORIZED');

      // Once user 880005 is authorized, first successful login burns the nonce and replay MUST return 409 TMA_INIT_DATA_REPLAYED
      const nowMsAuth = Date.now();
      const uh880005 = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880005'));
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at)
           VALUES (?, 'member', 'active', ?, ?)`
        )
        .run(uh880005, nowMsAuth, nowMsAuth);
      const authOkRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.97',
        body: { initData: currentInitData },
      });
      assert.equal(authOkRes.status, 200, `Authorized initData must succeed (200), got ${authOkRes.status}`);

      const replayRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.97',
        body: { initData: currentInitData },
      });
      assert.equal(replayRes.status, 409, 'Replayed authorized Telegram initData must be rejected (409)');
      assert.equal(replayRes.json.error, 'TMA_INIT_DATA_REPLAYED');

      // Stale Telegram initData (>300s old) must be rejected on /api/v1/auth/tma (401)
      const staleInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec - 600);
      const staleRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.98',
        body: { initData: staleInitData },
      });
      assert.equal(staleRes.status, 401, 'Stale Telegram initData (>300s) must be rejected on /api/v1/auth/tma (401)');
    }
  } finally {
    globalThis.fetch = origFetch;
  }
}

