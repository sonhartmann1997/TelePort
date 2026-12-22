import assert from 'node:assert/strict';
import crypto, { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url } from '../src/crypto/teleport-crypto-v2';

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

function buildSignedTelegramInitData(botToken: string, tgUserId: string, startParam: string): string {
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: Number(tgUserId), first_name: 'Friend', username: `u_${tgUserId}` });
  const entries: Record<string, string> = {
    auth_date: String(authDate),
    user: userJson,
    ...(startParam ? { start_param: startParam } : {}),
  };
  const dataCheckString = Object.keys(entries)
    .sort()
    .map((k) => `${k}=${entries[k]}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const params = new URLSearchParams({ ...entries, hash });
  return params.toString();
}

async function runTests() {
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Shim(sqlite);

  const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const adminPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey)));

  const botToken = '123456:TEST_BOT_TOKEN_INVITES';
  const webhookSecret = 'test_webhook_secret_invites_0001';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: botToken,
    BOT_USERNAME: 'teleport_demo_bot',
    WEBHOOK_SECRET: webhookSecret,
    WEBAPP_URL: 'https://teleport.example.test',
    USER_HASH_PEPPER: 'test_pepper_invites_0001',
    SESSION_HMAC_SECRET: 'test_session_invites_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  // 1. Create 1-Click Invite Link (inv_<32> = 36 chars, SHA-256 only in D1)
  const createBody = JSON.stringify({
    label: 'Fuer Max',
    max_uses: 1,
    expires_in_hours: 48,
  });
  const createH = await signAdminHeaders('POST', '/api/v1/admin/invites/create', createBody, adminKp.privateKey);
  const createRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/invites/create', {
      method: 'POST',
      headers: createH,
      body: createBody,
    }),
    env,
    ctx
  );
  assert.equal(createRes.status, 200);
  const inv1 = (await createRes.json()) as {
    ok: boolean;
    token: string;
    token_hash: string;
    mini_app_link: string;
    bot_chat_link: string;
  };
  assert.match(inv1.token, /^inv_[A-Za-z0-9_-]{32}$/);
  assert.equal(inv1.token.length, 36);
  assert.equal(inv1.mini_app_link, `https://t.me/teleport_demo_bot?startapp=${inv1.token}`);
  assert.equal(inv1.bot_chat_link, `https://t.me/teleport_demo_bot?start=${inv1.token}`);
  assert.ok(!inv1.mini_app_link.includes('botinvite'));
  const dbInv = sqlite.prepare('SELECT token_hash, max_uses, used_count, is_revoked FROM invite_tokens WHERE token_hash = ?').get(inv1.token_hash) as {
    token_hash: string;
    max_uses: number;
    used_count: number;
    is_revoked: number;
  };
  assert.equal(dbInv.token_hash, inv1.token_hash);
  assert.equal(dbInv.used_count, 0);
  console.log('[PASS] 1. Admin invite creation (36-char inv_ token, SHA-256 only, startapp & start links) verified');

  // 2. Way A: POST /api/auth/tma-session with start_param=inv_... (1st user 200 OK, 2nd user 403 exhausted)
  const init1 = buildSignedTelegramInitData(botToken, '600001', inv1.token);
  const tma1Res = await worker.fetch(
    new Request('https://teleport.example.test/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': init1 },
      body: JSON.stringify({}),
    }),
    env,
    ctx
  );
  assert.equal(tma1Res.status, 200);
  const tma1Json = (await tma1Res.json()) as { ok: boolean; role: string };
  assert.equal(tma1Json.ok, true);
  assert.equal(tma1Json.role, 'member');

  const init2 = buildSignedTelegramInitData(botToken, '600002', inv1.token);
  const tma2Res = await worker.fetch(
    new Request('https://teleport.example.test/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': init2 },
      body: JSON.stringify({}),
    }),
    env,
    ctx
  );
  assert.equal(tma2Res.status, 403);
  console.log('[PASS] 2. Way A (HMAC initData start_param atomic 1-use redemption) verified');

  // 3. Way B: /webhook /start inv_<token> -> redeems atomically & sends web_app button
  const create2Body = JSON.stringify({ label: 'Bot Chat Link', max_uses: 2, expires_in_hours: 24 });
  const create2H = await signAdminHeaders('POST', '/api/v1/admin/invites/create', create2Body, adminKp.privateKey);
  const inv2 = (await (
    await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/invites/create', {
        method: 'POST',
        headers: create2H,
        body: create2Body,
      }),
      env,
      ctx
    )
  ).json()) as { token: string; token_hash: string };

  const sentTelegramPayloads: Array<Record<string, unknown>> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('/sendMessage')) {
      sentTelegramPayloads.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  try {
    const hookRes = await worker.fetch(
      new Request('https://teleport.example.test/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
        },
        body: JSON.stringify({
          update_id: 4101,
          message: {
            message_id: 11,
            from: { id: 600003, is_bot: false, first_name: 'Anna' },
            chat: { id: 600003, type: 'private' },
            text: `/start ${inv2.token}`,
          },
        }),
      }),
      env,
      ctx
    );
    assert.equal(hookRes.status, 200);
    const hookJson = (await hookRes.json()) as { ok: boolean; invite_redeemed: boolean };
    assert.equal(hookJson.invite_redeemed, true);
    assert.equal(sentTelegramPayloads.length, 1);
    const kb = (sentTelegramPayloads[0].reply_markup as { inline_keyboard: Array<Array<{ web_app?: { url: string } }>> }).inline_keyboard;
    assert.equal(kb[0][0].web_app?.url, 'https://teleport.example.test');
    console.log('[PASS] 3. Way B (/webhook /start inv_... with web_app button) verified');

    // 4. Revoke inv2 and confirm subsequent redemption is rejected
    const revBody = JSON.stringify({ token_hash: inv2.token_hash });
    const revH = await signAdminHeaders('POST', '/api/v1/admin/invites/revoke', revBody, adminKp.privateKey);
    const revRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/invites/revoke', {
        method: 'POST',
        headers: revH,
        body: revBody,
      }),
      env,
      ctx
    );
    assert.equal(revRes.status, 200);

    const initRev = buildSignedTelegramInitData(botToken, '600004', inv2.token);
    const tmaRevRes = await worker.fetch(
      new Request('https://teleport.example.test/api/auth/tma-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initRev },
        body: JSON.stringify({}),
      }),
      env,
      ctx
    );
    assert.equal(tmaRevRes.status, 403);
    console.log('[PASS] 4. Invite revocation blocks further redemption verified');
    console.log('\nALL STAGE 3 (5.1) 1-CLICK INVITE TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
