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

function buildSignedTelegramInitData(botToken: string, tgUserId: string): string {
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: Number(tgUserId), first_name: 'Owner', username: `u_${tgUserId}` });
  const entries: Record<string, string> = {
    auth_date: String(authDate),
    user: userJson,
  };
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
  const botToken = '123456:TEST_BOT_TOKEN_PROFILES';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: botToken,
    TELEGRAM_BOT_TOKEN: botToken,
    USER_HASH_PEPPER: 'test-pepper-profiles-v20',
    SESSION_SECRET: 'test-session-secret-profiles-v20',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    ADMIN_IDS: '990001',
    TELEGRAM_ADMIN_IDS: '990001',
  };

  // Bootstrap DB schema via /health
  const healthResp = await worker.fetch(new Request('https://tp.example/health'), env, { waitUntil() {} });
  assert.equal(healthResp.status, 200);

  // Compute user_hash for owner 990001 via TMA session login
  const initDataOwner = buildSignedTelegramInitData(botToken, '990001');
  const tmaRes = await worker.fetch(
    new Request('https://tp.example/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: initDataOwner }),
    }),
    env,
    { waitUntil() {} }
  );
  const tmaJson = (await tmaRes.json()) as any;
  assert.equal(tmaRes.status, 200);
  assert.equal(tmaJson.ok, true);
  const ownerToken = String(tmaJson.session_token);
  const ownerHash = String(tmaJson.user_hash);

  // Create real 0x02 4096-B encrypted envelopes
  const userMasterKey = webcrypto.getRandomValues(new Uint8Array(32));
  const makeProfileEnv = async (profileId: string, label: string, fsk: number) => {
    const aad = `v2|user_profiles|${ownerHash}:${profileId}|1`;
    const enc = await encryptGcmV2Envelope(
      JSON.stringify({ id: profileId, name: label, max_fsk: fsk }),
      userMasterKey,
      aad,
      4096
    );
    return enc;
  };

  // 1. Test 0x02 4096-B envelope enforcement on POST /api/user/profiles
  const badEnvRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ profile_id: 'default', key_version: 1, encrypted_profile_b64u: 'not_valid_b64u' }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(badEnvRes.status, 400);

  // 2. Create 5 profiles -> succeed, 6th profile -> 409 MAX_PROFILES_EXCEEDED
  const profileIds = ['default', 'kids', 'livingroom', 'tablet', 'guest'];
  for (const pid of profileIds) {
    const enc = await makeProfileEnv(pid, `Profil ${pid}`, pid === 'kids' ? 6 : 18);
    const res = await worker.fetch(
      new Request('https://tp.example/api/user/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ profile_id: pid, key_version: 1, encrypted_profile_b64u: enc }),
      }),
      env,
      { waitUntil() {} }
    );
    assert.equal(res.status, 200, `Profile ${pid} should succeed`);
  }
  const sixthEnc = await makeProfileEnv('sixth', 'Profil 6', 18);
  const sixthRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ profile_id: 'sixth', key_version: 1, encrypted_profile_b64u: sixthEnc }),
    }),
    env,
    { waitUntil() {} }
  );
  const sixthJson = (await sixthRes.json()) as any;
  assert.equal(sixthRes.status, 409);
  assert.equal(sixthJson.error, 'MAX_PROFILES_EXCEEDED');

  // 3. Reject wrapped_user_key_b64u in guest pass creation (SECURITY INVARIANT)
  const wrappedReadonlyAppKey = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(64)));
  const rejectUserKeyRes = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        duration_hours: 24,
        label: 'Bad Guest',
        wrapped_readonly_app_key_b64u: wrappedReadonlyAppKey,
        wrapped_user_key_b64u: 'must_fail_immediately',
      }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(rejectUserKeyRes.status, 400);

  // 4. Create 7-day Guest Pass cleanly
  const createGpRes = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        duration_hours: 168,
        label: 'Wochenend-Besuch',
        wrapped_readonly_app_key_b64u: wrappedReadonlyAppKey,
      }),
    }),
    env,
    { waitUntil() {} }
  );
  const createGpJson = (await createGpRes.json()) as any;
  assert.equal(createGpRes.status, 200);
  assert.equal(createGpJson.ok, true);
  assert.ok(String(createGpJson.pass_token).startsWith('tpgp_'));
  const passId = String(createGpJson.pass_id);
  const passToken = String(createGpJson.pass_token);

  // 5. Redeem on Device 1 -> success; Device 2 -> 409 GUEST_PASS_BOUND_OTHER_DEVICE
  const redeem1Res = await worker.fetch(
    new Request('https://tp.example/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: passToken, device_id: 'guest_dev_1' }),
    }),
    env,
    { waitUntil() {} }
  );
  const redeem1Json = (await redeem1Res.json()) as any;
  assert.equal(redeem1Res.status, 200);
  assert.equal(redeem1Json.profile_id, 'guest');
  assert.equal(redeem1Json.is_guest, true);
  assert.equal(redeem1Json.wrapped_readonly_app_key_b64u, wrappedReadonlyAppKey);
  assert.equal(redeem1Json.wrapped_user_key_b64u, undefined);
  const guestSession = String(redeem1Json.session_token);

  const redeem2Res = await worker.fetch(
    new Request('https://tp.example/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: passToken, device_id: 'guest_dev_2' }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(redeem2Res.status, 409);

  // 6. Guest is pinned to profile_id = 'guest' and blocked from watchlist / profile writes (403)
  const guestStateRes = await worker.fetch(
    new Request('https://tp.example/api/user/state?profile_id=default', {
      method: 'GET',
      headers: { Authorization: `Bearer ${guestSession}` },
    }),
    env,
    { waitUntil() {} }
  );
  const guestStateJson = (await guestStateRes.json()) as any;
  assert.equal(guestStateRes.status, 200);
  assert.equal(guestStateJson.profile_id, 'guest');

  const guestWatchlistRes = await worker.fetch(
    new Request('https://tp.example/api/user/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guestSession}` },
      body: JSON.stringify({ media_id: 'm_100', encrypted_item_b64u: wrappedReadonlyAppKey }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(guestWatchlistRes.status, 403);

  const guestProfileWriteRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guestSession}` },
      body: JSON.stringify({ profile_id: 'kids', encrypted_profile_b64u: sixthEnc }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(guestProfileWriteRes.status, 403);

  // 7. Revoke Guest Pass -> subsequent calls with guestSession return 403 DEVICE_REVOKED
  const revokeRes = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ pass_id: passId }),
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(revokeRes.status, 200);

  const afterRevokeState = await worker.fetch(
    new Request('https://tp.example/api/user/state?profile_id=guest', {
      method: 'GET',
      headers: { Authorization: `Bearer ${guestSession}` },
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(afterRevokeState.status, 403);
  assert.equal(((await afterRevokeState.json()) as any).error, 'DEVICE_REVOKED');

  // 8. Admin lists all guest passes & revokes another guest pass via X-Admin-Sig
  const signAdm = async (m: string, p: string, b: string) => {
    const ts = String(Date.now());
    const nonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(16)));
    const hBuf = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(b));
    const hHex = Buffer.from(hBuf).toString('hex');
    const sig = await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode([m, p, hHex, ts, nonce].join('\n')));
    return {
      'Content-Type': 'application/json',
      'X-Admin-Timestamp': ts,
      'X-Admin-Nonce': nonce,
      'X-Admin-Sig': bytesToBase64Url(new Uint8Array(sig)),
    };
  };
  const gp2Res = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ duration_hours: 24, label: 'Admin Revoke Test', wrapped_readonly_app_key_b64u: wrappedReadonlyAppKey }),
    }),
    env,
    { waitUntil() {} }
  );
  const gp2Json = (await gp2Res.json()) as any;
  assert.equal(gp2Res.status, 200);
  const admListHdrs = await signAdm('GET', '/api/v1/admin/guest-passes', '');
  const admListRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/guest-passes', { method: 'GET', headers: admListHdrs }),
    env,
    { waitUntil() {} }
  );
  const admListJson = (await admListRes.json()) as any;
  assert.equal(admListRes.status, 200);
  assert.ok(admListJson.guest_passes.length >= 2);
  const admRevBody = JSON.stringify({ pass_id: gp2Json.pass_id });
  const admRevHdrs = await signAdm('POST', '/api/v1/admin/guest-passes/revoke', admRevBody);
  const admRevRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/guest-passes/revoke', { method: 'POST', headers: admRevHdrs, body: admRevBody }),
    env,
    { waitUntil() {} }
  );
  assert.equal(admRevRes.status, 200);

  console.log('ALL_STAGE3_PROFILES_GUEST_TESTS_PASSED (8/8)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
