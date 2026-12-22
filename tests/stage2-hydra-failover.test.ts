import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url } from '../src/crypto/teleport-crypto-v2';
import {
  HYDRA_DESCRIPTION_MAX_CHARS,
  buildHydraFailoverAnchorTp1,
  verifyAndDecryptHydraFailoverAnchorTp1,
} from '../src/crypto/teleport-admin-client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createSqliteD1Shim(sqlite: DatabaseSync) {
  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }
  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      const out: Array<{ success: boolean; results?: unknown[]; meta?: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) {
          const st = sqlite.prepare(s._sql);
          if (/^\s*SELECT|^\s*PRAGMA/i.test(s._sql)) {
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
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

async function signAdminHeaders(
  method: string,
  pathWithQuery: string,
  rawBody: string,
  privKey: CryptoKey
): Promise<Record<string, string>> {
  const ts = String(Date.now());
  const nonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(16)));
  const hashBuf = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(rawBody));
  const bodyHashHex = Buffer.from(hashBuf).toString('hex');
  const payload = [method.toUpperCase(), pathWithQuery, bodyHashHex, ts, nonce].join('\n');
  const sigBuf = await webcrypto.subtle.sign('Ed25519', privKey, new TextEncoder().encode(payload));
  return {
    'Content-Type': 'application/json',
    'X-Admin-Timestamp': ts,
    'X-Admin-Nonce': nonce,
    'X-Admin-Sig': bytesToBase64Url(new Uint8Array(sigBuf)),
  };
}

async function runTests() {
  // 1. Encrypt-then-Sign TP1. Builder & Verifier Roundtrip
  const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const adminPubRaw = new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey));
  const adminPubB64u = bytesToBase64Url(adminPubRaw);
  const pkcs8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', adminKp.privateKey));
  const adminPriv32 = pkcs8.slice(pkcs8.byteLength - 32);
  const liveAppKey32 = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32)));

  const built = await buildHydraFailoverAnchorTp1({
    keyVersion: 2,
    seq: 7,
    origins: ['https://primary.teleport.workers.dev', 'https://standby.teleport.workers.dev'],
    liveAppKey32,
    adminPrivKey32: adminPriv32,
    tsSec: 1765000000,
  });

  assert.ok(built.fullDescription.startsWith('Private Utility Bot • Ref: TP1.2.'));
  assert.ok(
    built.fullDescription.length <= HYDRA_DESCRIPTION_MAX_CHARS,
    `Description length ${built.fullDescription.length} must be <= ${HYDRA_DESCRIPTION_MAX_CHARS}`
  );

  const decrypted = await verifyAndDecryptHydraFailoverAnchorTp1({
    descriptionText: built.fullDescription,
    adminPubKeyB64u: adminPubB64u,
    getLiveAppKeyByVersion: (kv) => (kv === 2 ? liveAppKey32 : null),
    lastSeenSeq: 6,
  });
  assert.equal(decrypted.keyVersion, 2);
  assert.equal(decrypted.seq, 7);
  assert.deepEqual(decrypted.origins, [
    'https://primary.teleport.workers.dev',
    'https://standby.teleport.workers.dev',
  ]);
  assert.equal(decrypted.ts, 1765000000);

  // Verify-before-Decrypt: tampered signature MUST fail BEFORE getLiveAppKeyByVersion is called
  const parts = built.fullDescription.split('.');
  const lastIdx = parts.length - 1;
  parts[lastIdx] = (parts[lastIdx][0] === 'A' ? 'B' : 'A') + parts[lastIdx].slice(1);
  const tamperedDesc = parts.join('.');
  await assert.rejects(
    () =>
      verifyAndDecryptHydraFailoverAnchorTp1({
        descriptionText: tamperedDesc,
        adminPubKeyB64u: adminPubB64u,
        getLiveAppKeyByVersion: () => {
          throw new Error('SHOULD_NOT_ACCESS_KEY_BEFORE_SIG_VERIFY');
        },
      }),
    /HYDRA_TP1_SIGNATURE_INVALID/
  );

  // Monotonic rollback check
  await assert.rejects(
    () =>
      verifyAndDecryptHydraFailoverAnchorTp1({
        descriptionText: built.fullDescription,
        adminPubKeyB64u: adminPubB64u,
        getLiveAppKeyByVersion: () => liveAppKey32,
        lastSeenSeq: 7,
      }),
    /HYDRA_TP1_ROLLBACK_REJECTED/
  );

  // Private origin SSRF rejection
  await assert.rejects(
    () =>
      buildHydraFailoverAnchorTp1({
        keyVersion: 1,
        seq: 1,
        origins: ['https://192.168.1.10'],
        liveAppKey32,
        adminPrivKey32: adminPriv32,
      }),
    /HYDRA_ORIGIN_PRIVATE_FORBIDDEN/
  );
  console.log('[PASS] 1. TP1. Encrypt-then-Sign builder & strict Verify-before-Decrypt verified');

  // 2. Worker POST /api/v1/admin/bot/auto-setup (Bot API 10.5 lockdown + Menu origin sync + setMyDescription)
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Shim(sqlite);
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_HYDRA',
    WEBHOOK_SECRET: 'test_webhook_secret_hydra_0001',
    USER_HASH_PEPPER: 'test_pepper_hydra_0001',
    SESSION_HMAC_SECRET: 'test_session_hydra_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  const origFetch = globalThis.fetch;
  const tgCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes('api.telegram.org/bot')) {
      const m = u.split('/').pop() ?? '';
      const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      tgCalls.push({ method: m, body: parsedBody });
      if (m === 'getMe') {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { username: 'teleport_hydra_bot', active_usernames: ['teleport_hydra_bot'] },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    return origFetch(input as any, init);
  }) as typeof fetch;

  try {
    const bodyOk = JSON.stringify({
      primary_origin: 'https://primary.teleport.workers.dev',
      description: built.fullDescription,
    });
    const hOk = await signAdminHeaders('POST', '/api/v1/admin/bot/auto-setup', bodyOk, adminKp.privateKey);
    const resOk = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/bot/auto-setup', {
        method: 'POST',
        headers: hOk,
        body: bodyOk,
      }),
      env,
      ctx
    );
    assert.equal(resOk.status, 200);
    const jsonOk = (await resOk.json()) as Record<string, unknown>;
    assert.equal(jsonOk.ok, true);
    assert.equal(jsonOk.bot_username, 'teleport_hydra_bot');

    const settingsCall = tgCalls.find((c) => c.method === 'setMySettings');
    assert.ok(settingsCall, 'setMySettings must be called');
    assert.deepEqual(settingsCall.body, {
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      can_manage_bots: false,
      supports_guest_queries: false,
      supports_join_request_queries: false,
      has_topics_enabled: false,
    });

    const menuCall = tgCalls.find((c) => c.method === 'setChatMenuButton');
    assert.ok(menuCall, 'setChatMenuButton must be called');
    assert.equal(
      ((menuCall.body.menu_button as Record<string, unknown>).web_app as Record<string, unknown>).url,
      'https://primary.teleport.workers.dev/app'
    );

    const descCall = tgCalls.find((c) => c.method === 'setMyDescription');
    assert.ok(descCall, 'setMyDescription must be called');
    assert.equal(descCall.body.language_code, '');
    assert.equal(descCall.body.description, built.fullDescription);

    // Reject > 500 char description
    const overBody = JSON.stringify({ description: 'x'.repeat(501) });
    const hOver = await signAdminHeaders('POST', '/api/v1/admin/bot/auto-setup', overBody, adminKp.privateKey);
    const resOver = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/bot/auto-setup', {
        method: 'POST',
        headers: hOver,
        body: overBody,
      }),
      env,
      ctx
    );
    assert.equal(resOver.status, 400);

    // Reject private SSRF primary_origin
    const ssrfBody = JSON.stringify({ primary_origin: 'https://127.0.0.1:8443' });
    const hSsrf = await signAdminHeaders('POST', '/api/v1/admin/bot/auto-setup', ssrfBody, adminKp.privateKey);
    const resSsrf = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/bot/auto-setup', {
        method: 'POST',
        headers: hSsrf,
        body: ssrfBody,
      }),
      env,
      ctx
    );
    assert.equal(resSsrf.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log('[PASS] 2. Worker /api/v1/admin/bot/auto-setup (Bot API 10.5 lockdown, MenuButton, TP1. validation) verified');

  console.log('\nALL STAGE 2 (4.2) HYDRA FAILOVER & BOT API 10.5 TESTS PASSED');
}

runTests().catch((err) => {
  console.error('[stage2-hydra-failover.test] FAILED:', err);
  process.exit(1);
});
