import assert from 'node:assert/strict';
import crypto, { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url, encryptGcmV2Envelope } from '../src/crypto/teleport-crypto-v2';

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

function buildSignedTelegramInitData(botToken: string, tgUserId: string): string {
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: Number(tgUserId), first_name: 'Member', username: `u_${tgUserId}` });
  const entries: Record<string, string> = { auth_date: String(authDate), user: userJson };
  const dataCheckString = Object.keys(entries)
    .sort()
    .map((k) => `${k}=${entries[k]}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...entries, hash }).toString();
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
  const botToken = '123456:TEST_BOT_TOKEN_WISHES';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: botToken,
    TELEGRAM_BOT_TOKEN: botToken,
    USER_HASH_PEPPER: 'test-pepper-wishes-v20',
    SESSION_SECRET: 'test-session-secret-wishes-v20',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    ADMIN_IDS: '990001',
    TELEGRAM_ADMIN_IDS: '990001',
  };

  assert.equal((await worker.fetch(new Request('https://tp.example/health'), env, { waitUntil() {} })).status, 200);

  const tmaRes = await worker.fetch(
    new Request('https://tp.example/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: buildSignedTelegramInitData(botToken, '990001') }),
    }),
    env,
    { waitUntil() {} }
  );
  const tmaJson = (await tmaRes.json()) as any;
  assert.equal(tmaRes.status, 200);
  const ownerToken = String(tmaJson.session_token);
  const appKey = webcrypto.getRandomValues(new Uint8Array(32));

  // 1. Reject invalid envelope
  const badRes = await worker.fetch(
    new Request('https://tp.example/api/wishes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ encrypted_wish_b64u: 'bad_env', key_version: 1 }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(badRes.status, 400);

  // 2. Allow up to 5 open wishes per user per week; 6th returns 429
  let firstWishId = '';
  for (let i = 1; i <= 5; i++) {
    const wishId = `w_test_${i}`;
    if (i === 1) firstWishId = wishId;
    const encWish = await encryptGcmV2Envelope(
      JSON.stringify({ tmdb_id: 550 + i, title: `Film ${i}` }),
      appKey,
      `v2|media_wishes|${wishId}|1`,
      1024
    );
    const res = await worker.fetch(
      new Request('https://tp.example/api/wishes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ wish_id: wishId, key_version: 1, encrypted_wish_b64u: encWish }),
      }),
      env,
      { waitUntil() {} }
    );
    assert.equal(res.status, 200, `Wish ${i} should succeed`);
  }

  const sixthEnc = await encryptGcmV2Envelope(
    JSON.stringify({ tmdb_id: 600, title: 'Film 6' }),
    appKey,
    'v2|media_wishes|w_test_6|1',
    1024
  );
  const sixthRes = await worker.fetch(
    new Request('https://tp.example/api/wishes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ wish_id: 'w_test_6', key_version: 1, encrypted_wish_b64u: sixthEnc }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(sixthRes.status, 429);

  // 3. List open wishes -> 5 items
  const listRes = await worker.fetch(
    new Request('https://tp.example/api/wishes?status=open', {
      method: 'GET',
      headers: { Authorization: `Bearer ${ownerToken}` },
    }),
    env,
    { waitUntil() {} }
  );
  const listJson = (await listRes.json()) as any;
  assert.equal(listRes.status, 200);
  assert.equal(listJson.wishes.length, 5);

  // 4. Admin lists wishes & marks wish #1 fulfilled -> opens slots back to 4, so 6th wish now succeeds
  const adminListHeaders = await signAdminHeaders('GET', '/api/v1/admin/wishes?status=open', '', adminKp.privateKey);
  const adminListRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/wishes?status=open', {
      method: 'GET',
      headers: adminListHeaders,
    }),
    env,
    { waitUntil() {} }
  );
  const adminListJson = (await adminListRes.json()) as any;
  assert.equal(adminListRes.status, 200);
  assert.equal(adminListJson.wishes.length, 5);

  const adminBody = JSON.stringify({ wish_id: firstWishId, status: 'fulfilled' });
  const adminHeaders = await signAdminHeaders('POST', '/api/v1/admin/wishes/status', adminBody, adminKp.privateKey);
  const fulfillRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/wishes/status', {
      method: 'POST',
      headers: adminHeaders,
      body: adminBody,
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(fulfillRes.status, 200);

  const retrySixthRes = await worker.fetch(
    new Request('https://tp.example/api/wishes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ wish_id: 'w_test_6', key_version: 1, encrypted_wish_b64u: sixthEnc }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(retrySixthRes.status, 200);

  console.log('ALL_STAGE3_WISHES_TESTS_PASSED (4/4)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
