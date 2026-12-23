import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  bytesToBase64Url,
  bytesToHex,
  deriveX25519PublicKeyRaw,
  encryptGcmV2Envelope,
  sha256HexSync,
  utf8ToBytes,
} from '../src/crypto/teleport-crypto-v2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const webcrypto = crypto.webcrypto as unknown as Crypto;

function createMockD1(sqlite: DatabaseSync) {
  function prepare(sql: string) {
    let boundArgs: any[] = [];
    const stmtObj = {
      bind(...args: any[]) {
        boundArgs = args;
        return stmtObj;
      },
      async first(colName?: string) {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...boundArgs) as Record<string, any> | undefined;
        if (!row) return null;
        return colName ? row[colName] : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...boundArgs) as Record<string, any>[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...boundArgs);
        return {
          success: true,
          results: [],
          meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
        };
      },
      _sql: sql,
      _getArgs: () => boundArgs,
    };
    return stmtObj;
  }

  return {
    prepare,
    async batch(statements: any[]) {
      const out: any[] = [];
      sqlite.exec('BEGIN');
      try {
        for (const s of statements) {
          const sql = String(s._sql || '');
          const args = typeof s._getArgs === 'function' ? s._getArgs() : [];
          if (/^\s*SELECT\b/i.test(sql)) {
            const results = sqlite.prepare(sql).all(...args);
            out.push({ success: true, results, meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(sql).run(...args);
            out.push({
              success: true,
              results: [],
              meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
            });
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
      return { count: 1, duration: 0 };
    },
  };
}

function genEd25519Device() {
  const kp = crypto.generateKeyPairSync('ed25519');
  const spki = kp.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pubRaw = new Uint8Array(spki.subarray(spki.length - 32));
  const encPriv = new Uint8Array(crypto.randomBytes(32));
  const encPub = deriveX25519PublicKeyRaw(encPriv);
  return {
    privKey: kp.privateKey,
    pubB64u: bytesToBase64Url(pubRaw),
    encPriv,
    encPubB64u: bytesToBase64Url(encPub),
  };
}

function signEd25519(privKey: crypto.KeyObject, msg: string): string {
  const sig = crypto.sign(null, Buffer.from(msg, 'utf8'), privKey);
  return bytesToBase64Url(new Uint8Array(sig));
}

function buildDevAuthV2Headers(
  method: string,
  pathname: string,
  deviceId: string,
  privKey: crypto.KeyObject,
  bodyStr: string,
  ts = Date.now()
): Record<string, string> {
  const bodySha = sha256HexSync(bodyStr);
  const canonical = `TP_DEV_AUTH_V2\n${method.toUpperCase()}\n${pathname}\n${deviceId}\n${ts}\n${bodySha}`;
  const sig = signEd25519(privKey, canonical);
  return {
    'Content-Type': 'application/json',
    'X-TP-Device-Id': deviceId,
    'X-TP-Timestamp': String(ts),
    'X-TP-Body-Sha256': bodySha,
    'X-TP-Signature': sig,
  };
}

async function runTests(): Promise<void> {
  // 1. Synchronous FIPS-180-4 SHA-256 parity with WebCrypto
  const samples = [
    '',
    'abc',
    'TP_DEV_AUTH_V2\nPOST\n/api/user/profiles\ndev_1\n1700000000000',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(64),
    'TelePort Kino-Audit äöüß 🎬'.repeat(17),
  ];
  for (const s of samples) {
    const webDigest = new Uint8Array(await webcrypto.subtle.digest('SHA-256', new Uint8Array(utf8ToBytes(s))));
    assert.equal(sha256HexSync(s), bytesToHex(webDigest), `sha256HexSync mismatch for len=${s.length}`);
  }
  console.log('[PASS] 1. sha256HexSync matches WebCrypto SHA-256 across edge-case inputs');

  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createMockD1(sqlite);
  const adminKp = crypto.generateKeyPairSync('ed25519');
  const adminSpki = adminKp.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const adminPubB64u = bytesToBase64Url(new Uint8Array(adminSpki.subarray(adminSpki.length - 32)));
  const env = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_AUDIT_HARDENING',
    TELEGRAM_BOT_TOKEN: '123456:TEST_BOT_TOKEN_AUDIT_HARDENING',
    SESSION_SECRET: 'audit_session_secret_0123456789abcdef',
    USER_HASH_PEPPER: 'audit_pepper_0123456789abcdef',
    USER_ID_PEPPER: 'audit_pepper_0123456789abcdef',
    ADMIN_IDS: '10001',
    TELEGRAM_ADMIN_IDS: '10001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil() {} };

  // Trigger D1 schema initialization via authenticated TMA bootstrap
  const authDate = Math.floor(Date.now() / 1000);
  const initEntries: Record<string, string> = {
    auth_date: String(authDate),
    user: JSON.stringify({ id: 10001, first_name: 'Admin', username: 'audit_admin' }),
  };
  const dcs = Object.keys(initEntries)
    .sort()
    .map((k) => `${k}=${initEntries[k]}`)
    .join('\n');
  const secKey = crypto.createHmac('sha256', 'WebAppData').update(env.BOT_TOKEN).digest();
  const initHash = crypto.createHmac('sha256', secKey).update(dcs).digest('hex');
  const initData = new URLSearchParams({ ...initEntries, hash: initHash }).toString();
  const initRes = await worker.fetch(
    new Request('https://tp.example/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData }),
    }),
    env,
    ctx
  );
  assert.equal(initRes.status, 200);

  const now = Date.now();
  const userHash = 'uh_audit_user_1';
  const dev1 = genEd25519Device();
  const dev1Id = 'dev_audit_v2_1';
  const dev1BindSig = signEd25519(
    dev1.privKey,
    `TP_ENC_BIND\n${dev1Id}\n${dev1.encPubB64u}\n${dev1.pubB64u}`
  );

  sqlite
    .prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)"
    )
    .run(userHash, now, now);
  sqlite
    .prepare(
      "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'Audit Browser', ?, ?, ?, '', 'trusted', 0, NULL, ?, ?)"
    )
    .run(userHash, dev1Id, dev1.pubB64u, dev1.encPubB64u, dev1BindSig, now, now);

  // 2. TP_DEV_AUTH_V2 body-binding + tamper rejection + mutating replay rejection
  const appKey = new Uint8Array(crypto.randomBytes(32));
  const encProfile1 = await encryptGcmV2Envelope(
    JSON.stringify({ name: 'Wohnzimmer' }),
    appKey,
    `v2|user_profiles|${userHash}:prof_1|1`,
    4096
  );
  const validBody = JSON.stringify({
    profile_id: 'prof_1',
    key_version: 1,
    encrypted_profile_b64u: encProfile1,
  });
  const ts1 = Date.now();
  const v2Headers = buildDevAuthV2Headers('POST', '/api/user/profiles', dev1Id, dev1.privKey, validBody, ts1);

  // 2a. Tampered body with original V2 headers -> MUST fail with 401
  const tamperedBody = JSON.stringify({
    profile_id: 'prof_tampered',
    key_version: 1,
    encrypted_profile_b64u: encProfile1,
  });
  const tamperRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: v2Headers,
      body: tamperedBody,
    }),
    env,
    ctx
  );
  assert.equal(tamperRes.status, 401, 'Tampered POST body under TP_DEV_AUTH_V2 must be rejected with 401');

  // 2b. Original unmodified request succeeds (200)
  const okRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: v2Headers,
      body: validBody,
    }),
    env,
    ctx
  );
  assert.equal(okRes.status, 200, 'Valid TP_DEV_AUTH_V2 POST must succeed');

  // 2c. Exact replay of the same mutating POST signature -> MUST fail with 401
  const replayRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: v2Headers,
      body: validBody,
    }),
    env,
    ctx
  );
  assert.equal(replayRes.status, 401, 'Exact replay of mutating Ed25519 device request must be rejected with 401');

  // 2d. Downgrade attempt: mutating POST signed with legacy TP_DEV_AUTH_V1 (no X-TP-Body-Sha256) -> MUST fail with 401
  const v1Ts = Date.now() + 2;
  const v1DowngradeRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TP-Device-Id': dev1Id,
        'X-TP-Timestamp': String(v1Ts),
        'X-TP-Signature': signEd25519(dev1.privKey, `TP_DEV_AUTH_V1\nPOST\n/api/user/profiles\n${dev1Id}\n${v1Ts}`),
      },
      body: validBody,
    }),
    env,
    ctx
  );
  assert.equal(v1DowngradeRes.status, 401, 'Mutating POST using legacy TP_DEV_AUTH_V1 without X-TP-Body-Sha256 must be rejected with 401');
  console.log('[PASS] 2. TP_DEV_AUTH_V2 enforces SHA-256 body binding, blocks V1 POST downgrade, and blocks mutating replay');

  // 3. Stale key_version guard on POST /api/user/profiles -> 409 KEY_VERSION_STALE
  sqlite.prepare('UPDATE system_meta SET current_key_version = 2, min_write_key_version = 2 WHERE id = 1').run();
  const staleProfileBody = JSON.stringify({
    profile_id: 'prof_stale',
    key_version: 1,
    encrypted_profile_b64u: encProfile1,
  });
  const staleProfileRes = await worker.fetch(
    new Request('https://tp.example/api/user/profiles', {
      method: 'POST',
      headers: buildDevAuthV2Headers('POST', '/api/user/profiles', dev1Id, dev1.privKey, staleProfileBody, Date.now() + 1),
      body: staleProfileBody,
    }),
    env,
    ctx
  );
  assert.equal(staleProfileRes.status, 409, 'Stale key_version on /api/user/profiles must return 409');
  const staleProfileJson = (await staleProfileRes.json()) as any;
  assert.equal(staleProfileJson.error, 'KEY_VERSION_STALE');
  sqlite.prepare('UPDATE system_meta SET current_key_version = 1, min_write_key_version = 1 WHERE id = 1').run();
  console.log('[PASS] 3. POST /api/user/profiles enforces min_write_key_version (409 KEY_VERSION_STALE)');

  // 4. Guest-pass active cap (max 10) + GET /api/wishes guest/quarantine isolation
  let lastGuestPassToken = '';
  for (let i = 1; i <= 10; i++) {
    const gpBody = JSON.stringify({
      label: `Guest ${i}`,
      duration_hours: 24,
      wrapped_readonly_app_key_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(48))),
    });
    const gpRes = await worker.fetch(
      new Request('https://tp.example/api/user/guest-pass/create', {
        method: 'POST',
        headers: buildDevAuthV2Headers('POST', '/api/user/guest-pass/create', dev1Id, dev1.privKey, gpBody, Date.now() + 10 + i),
        body: gpBody,
      }),
      env,
      ctx
    );
    assert.equal(gpRes.status, 200, `Guest pass ${i} should succeed`);
    const gpJson = (await gpRes.json()) as any;
    lastGuestPassToken = gpJson.pass_token;
  }
  const gp11Body = JSON.stringify({
    label: 'Guest 11 Overflow',
    duration_hours: 24,
    wrapped_readonly_app_key_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(48))),
  });
  const gp11Res = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/create', {
      method: 'POST',
      headers: buildDevAuthV2Headers('POST', '/api/user/guest-pass/create', dev1Id, dev1.privKey, gp11Body, Date.now() + 30),
      body: gp11Body,
    }),
    env,
    ctx
  );
  assert.equal(gp11Res.status, 409, '11th active guest pass must be rejected with 409 MAX_GUEST_PASSES_REACHED');

  // Redeem guest pass and verify GET /api/wishes returns 403 GUEST_ACCESS_FORBIDDEN
  const redeemRes = await worker.fetch(
    new Request('https://tp.example/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: lastGuestPassToken, device_id: 'dev_guest_audit_1' }),
    }),
    env,
    ctx
  );
  assert.equal(redeemRes.status, 200);
  const redeemJson = (await redeemRes.json()) as any;
  const guestWishesRes = await worker.fetch(
    new Request('https://tp.example/api/wishes?status=open', {
      method: 'GET',
      headers: { Authorization: `Bearer ${redeemJson.session_token}` },
    }),
    env,
    ctx
  );
  assert.equal(guestWishesRes.status, 403, 'Guests must not enumerate community wishes');

  // Verify ALL account/device/envelope/bootstrap/pairing/delivery/proposal/ack endpoints reject guests with 403 GUEST_ACCESS_FORBIDDEN
  const guestBlockedCalls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [
    { method: 'GET', path: '/api/v1/devices' },
    { method: 'POST', path: '/api/v1/devices/remove', body: { device_id: dev1Id } },
    { method: 'GET', path: '/api/v1/envelopes/self' },
    { method: 'POST', path: '/api/v1/auth/bootstrap-device', body: { device_id: 'dev_guest_hijack' } },
    { method: 'POST', path: '/api/v1/pairing/lookup', body: { pairing_code: 'ABCD1234', phone_device_id: dev1Id, phone_enc_pub_key: 'A'.repeat(43) } },
    { method: 'POST', path: '/api/v1/pairing/commit', body: { pairing_code: 'ABCD1234' } },
    { method: 'POST', path: '/api/community/proposals', body: { kind: 'airlock_match', media_id: 'm_100' } },
    { method: 'POST', path: '/api/devices/self/delivery-target', body: { device_id: dev1Id, delivery_tg_id: '999999' } },
    { method: 'POST', path: '/api/v1/welcome/ack', body: { invite_id: 'inv_dummy', device_id: 'dev_guest_audit_1' } },
  ];
  for (const call of guestBlockedCalls) {
    const gRes = await worker.fetch(
      new Request(`https://tp.example${call.path}`, {
        method: call.method,
        headers: {
          Authorization: `Bearer ${redeemJson.session_token}`,
          ...(call.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(call.body ? { body: JSON.stringify(call.body) } : {}),
      }),
      env,
      ctx
    );
    assert.equal(gRes.status, 403, `Guest pass must receive 403 on ${call.method} ${call.path} (got ${gRes.status})`);
    const gJson = (await gRes.json()) as any;
    assert.equal(gJson.error, 'GUEST_ACCESS_FORBIDDEN', `Expected GUEST_ACCESS_FORBIDDEN on ${call.method} ${call.path}`);
  }

  // Verify guest watch-progress STILL works (scoped strictly to profile_id = 'guest')
  const guestProgEnv = await encryptGcmV2Envelope(
    JSON.stringify({ position_sec: 120, duration_sec: 3600 }),
    appKey,
    `v2|watch_progress|${userHash}:guest:m_550:0:0|1`,
    4096
  );
  const guestProgRes = await worker.fetch(
    new Request('https://tp.example/api/user/progress', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${redeemJson.session_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        profile_id: 'default',
        media_id: 'm_550',
        season: 0,
        episode: 0,
        base_revision_id: 0,
        key_version: 1,
        encrypted_state_b64u: guestProgEnv,
        updated_at: Date.now(),
      }),
    }),
    env,
    ctx
  );
  assert.equal(guestProgRes.status, 200, 'Guest watch progress in isolated guest profile must remain functional');
  const guestProgRow = sqlite
    .prepare("SELECT profile_id FROM watch_progress WHERE user_hash = ? AND media_id = 'm_550'")
    .get(userHash) as { profile_id: string } | undefined;
  assert.equal(guestProgRow?.profile_id, 'guest', 'Guest watch progress must be forced into profile_id = guest');

  // Insert one real wish, then quarantine user and verify GET /api/wishes returns empty []
  const wishEnc = await encryptGcmV2Envelope(JSON.stringify({ title: 'Secret' }), appKey, 'v2|media_wishes|w_audit_1|1', 1024);
  sqlite
    .prepare(
      "INSERT INTO media_wishes (wish_id, user_hash, key_version, status, encrypted_wish_b64u, created_at, updated_at) VALUES ('w_audit_1', ?, 1, 'open', ?, ?, ?)"
    )
    .run(userHash, wishEnc, now, now);
  sqlite.prepare("UPDATE allowed_users SET status = 'shadow_quarantine' WHERE user_hash = ?").run(userHash);
  const qTs = Date.now() + 50;
  const qHeaders = {
    'X-TP-Device-Id': dev1Id,
    'X-TP-Timestamp': String(qTs),
    'X-TP-Signature': signEd25519(dev1.privKey, `TP_DEV_AUTH_V1\nGET\n/api/wishes\n${dev1Id}\n${qTs}`),
  };
  const qWishesRes = await worker.fetch(
    new Request('https://tp.example/api/wishes?status=open', { method: 'GET', headers: qHeaders }),
    env,
    ctx
  );
  assert.equal(qWishesRes.status, 200);
  const qWishesJson = (await qWishesRes.json()) as any;
  assert.deepEqual(qWishesJson.wishes, [], 'shadow_quarantine callers must receive empty community wishes');
  sqlite.prepare("UPDATE allowed_users SET status = 'active' WHERE user_hash = ?").run(userHash);
  console.log('[PASS] 4. Guest-pass 10-pass cap & GET /api/wishes guest/quarantine isolation verified');

  // 5. K2 live-pairing/open forces android_tv -> leaf even when trusted requested, and poll checks user revocation
  const tvDev = genEd25519Device();
  const tvDevId = 'dev_tv_leaf_audit_1';
  const tvBindSig = signEd25519(tvDev.privKey, `TP_ENC_BIND\n${tvDevId}\n${tvDev.encPubB64u}\n${tvDev.pubB64u}`);
  const openRes = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: tvDevId,
        device_pubkey_b64u: tvDev.pubB64u,
        enc_pub_key: tvDev.encPubB64u,
        enc_key_sig_b64u: tvBindSig,
        device_name: 'Fire TV Audit',
        platform: 'android_tv',
        device_tier: 'trusted', // Must be forcibly downgraded to leaf!
      }),
    }),
    env,
    ctx
  );
  assert.equal(openRes.status, 200);
  const openJson = (await openRes.json()) as any;
  assert.equal(openJson.device_tier, 'leaf', 'android_tv must always be forced to leaf tier on live-pairing/open');

  // Simulate admin approval, then revoke target user BEFORE poll -> poll MUST return 403 and wipe payload
  const revokedUh = 'uh_revoked_before_poll';
  sqlite
    .prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'revoked', 1, ?, ?)"
    )
    .run(revokedUh, now, now);
  sqlite
    .prepare(
      "UPDATE live_pairing_tickets SET status = 'approved', target_user_hash = ?, wrapped_welcome_b64u = 'SECRET_PAYLOAD_MUST_WIPE' WHERE ticket_code = ?"
    )
    .run(revokedUh, openJson.ticket_code);
  const pollTs = Date.now() + 100;
  const pollSig = signEd25519(tvDev.privKey, `TP_LIVE_PAIR_POLL\n${openJson.ticket_code}\n${tvDevId}\n${pollTs}`);
  const pollRes = await worker.fetch(
    new Request(
      `https://tp.example/api/v1/live-pairing/poll?ticket_code=${encodeURIComponent(openJson.ticket_code)}`,
      {
        method: 'GET',
        headers: {
          'X-TP-Device-Id': tvDevId,
          'X-TP-Timestamp': String(pollTs),
          'X-TP-Signature': pollSig,
        },
      }
    ),
    env,
    ctx
  );
  assert.equal(pollRes.status, 403, 'live-pairing/poll must block revoked user with 403');
  const pollJson = (await pollRes.json()) as any;
  assert.equal(pollJson.error, 'USER_REVOKED_OR_INACTIVE');
  const ticketRow = sqlite
    .prepare('SELECT status, wrapped_welcome_b64u FROM live_pairing_tickets WHERE ticket_code = ?')
    .get(openJson.ticket_code) as { status: string; wrapped_welcome_b64u: string };
  assert.equal(ticketRow.status, 'expired');
  assert.equal(ticketRow.wrapped_welcome_b64u, '', 'wrapped_welcome_b64u must be wiped on revoked user poll');
  console.log('[PASS] 5. K2 android_tv Leaf-0x01 enforcement & live-pairing/poll revocation wipe verified');

  // 6. K2 welcome/claim enforces TP_V1_MAX_ACTIVE_DEVICES (5 active devices)
  const quotaUh = 'uh_quota_test_user';
  sqlite
    .prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)"
    )
    .run(quotaUh, now, now);
  for (let i = 1; i <= 5; i++) {
    const d = genEd25519Device();
    sqlite
      .prepare(
        "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'Dev', ?, ?, '', '', 'leaf', 0, NULL, ?, ?)"
      )
      .run(quotaUh, `quota_dev_${i}`, d.pubB64u, d.encPubB64u, now, now);
  }
  const claimTokenRaw = new Uint8Array(crypto.randomBytes(32));
  const claimTokenB64u = bytesToBase64Url(claimTokenRaw);
  const claimHashB64u = bytesToBase64Url(
    new Uint8Array(crypto.createHash('sha256').update(claimTokenRaw).digest())
  );
  const quotaInviteId = 'inv_quota_0123456789';
  sqlite
    .prepare(
      "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, label_hint_enc, target_user_hash, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status) VALUES (?, ?, 'dummy_env', 'vip', 'leaf', '', ?, '', 0, 0, ?, ?, 'pending')"
    )
    .run(quotaInviteId, claimHashB64u, quotaUh, now + 3600_000, now);

  const sixthDev = genEd25519Device();
  const sixthDevId = 'quota_dev_6';
  const sixthBindSig = signEd25519(
    sixthDev.privKey,
    `TP_ENC_BIND\n${sixthDevId}\n${sixthDev.encPubB64u}\n${sixthDev.pubB64u}`
  );
  const claimRes = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invite_id: quotaInviteId,
        claim_token_b64u: claimTokenB64u,
        device_id: sixthDevId,
        device_pubkey_b64u: sixthDev.pubB64u,
        enc_pub_key: sixthDev.encPubB64u,
        enc_key_sig_b64u: sixthBindSig,
        device_name: '6th Device',
        platform: 'android_tv',
      }),
    }),
    env,
    ctx
  );
  assert.equal(claimRes.status, 403, 'welcome/claim must reject 6th active device on same account');
  const claimJson = (await claimRes.json()) as any;
  assert.equal(claimJson.error, 'MAX_ACTIVE_DEVICES_REACHED');
  console.log('[PASS] 6. K2 welcome/claim enforces TP_V1_MAX_ACTIVE_DEVICES active device quota');

  // 7. K2 Admin routes handle malformed URI percent-encodings cleanly with HTTP 400 (never 500 URIError)
  const buildAdminHeaders = (method: string, pathWithQuery: string, rawBody: string) => {
    const ts = String(Date.now());
    const nonce = bytesToBase64Url(new Uint8Array(crypto.randomBytes(16)));
    const bodyHashHex = sha256HexSync(rawBody);
    const payload = [method.toUpperCase(), pathWithQuery, bodyHashHex, ts, nonce].join('\n');
    const sig = signEd25519(adminKp.privateKey, payload);
    return {
      'Content-Type': 'application/json',
      'X-Admin-Timestamp': ts,
      'X-Admin-Nonce': nonce,
      'X-Admin-Sig': sig,
    };
  };

  const malformedAdminCases: Array<{ method: string; path: string; body: string; expectedErr: string }> = [
    {
      method: 'POST',
      path: '/api/v1/admin/welcome-invites/%E0%A4%A/revoke',
      body: '{}',
      expectedErr: 'INVALID_INVITE_ID',
    },
    {
      method: 'GET',
      path: '/api/v1/admin/recovery/escrow/%E0%A4%A',
      body: '',
      expectedErr: 'INVALID_USER_HASH',
    },
    {
      method: 'POST',
      path: '/api/v1/admin/club-cards/%E0%A4%A/revoke',
      body: '{}',
      expectedErr: 'INVALID_CARD_ID',
    },
  ];
  for (const tc of malformedAdminCases) {
    const hdrs = buildAdminHeaders(tc.method, tc.path, tc.body);
    const res = await worker.fetch(
      new Request(`https://tp.example${tc.path}`, {
        method: tc.method,
        headers: hdrs,
        ...(tc.method === 'POST' ? { body: tc.body } : {}),
      }),
      env,
      ctx
    );
    assert.equal(res.status, 400, `${tc.method} ${tc.path} must return 400 instead of 500`);
    const json = (await res.json()) as any;
    assert.equal(json.error, tc.expectedErr, `${tc.method} ${tc.path} error code mismatch`);
  }
  console.log('[PASS] 7. K2 Admin routes reject malformed URI encodings with 400 (no uncaught URIError 500)');

  // 8. Android Kotlin regression guard: no expression-body synchronized(...) functions containing bare return
  const ktRoot = path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app');
  const ktFiles = fs.readdirSync(ktRoot).filter((f) => f.endsWith('.kt'));
  for (const f of ktFiles) {
    const lines = fs.readFileSync(path.join(ktRoot, f), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/\bfun\b[^\n]*=\s*synchronized\s*\([^)]*\)\s*\{/.test(lines[i])) {
        let depth = 0;
        let started = false;
        for (let k = i; k < lines.length; k++) {
          const clean = lines[k].replace(/\/\/.*$/, '').replace(/"(?:\\.|[^"\\])*"/g, '""');
          for (const ch of clean) {
            if (ch === '{') {
              depth++;
              started = true;
            } else if (ch === '}') {
              depth--;
            }
          }
          assert.equal(
            /\breturn(?!@)\b/.test(clean),
            false,
            `Kotlin compile bug in ${f}:${k + 1}: bare return inside expression-body synchronized()`
          );
          if (started && depth <= 0) break;
        }
      }
    }
  }
  const slabSrc = fs.readFileSync(path.join(ktRoot, 'SlabDataSource.kt'), 'utf8');
  assert.match(
    slabSrc,
    /fun readBytes\(buffer: ByteArray, offset: Int, length: Int\): Int\s*\{/,
    'SlabDataSource.readBytes must use a block body'
  );
  console.log('[PASS] 8. Android Kotlin SlabDataSource.readBytes & expression-body synchronized guard verified');

  // 9. Admin Setup Studio Flatpak AST integrity: all self._* method calls on TelePortSetupWindow must exist
  const flatpakPy = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'teleport_setup_studio.py');
  const pyCheckScript = `
import ast, sys
src = open(sys.argv[1], 'r', encoding='utf-8').read()
tree = ast.parse(src, filename=sys.argv[1])
cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == 'TelePortSetupWindow')
defined = set()
for n in cls.body:
    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
        defined.add(n.name)
for n in ast.walk(cls):
    if isinstance(n, ast.Assign):
        for t in n.targets:
            if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self':
                defined.add(t.attr)
    elif isinstance(n, ast.AnnAssign):
        t = n.target
        if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self':
            defined.add(t.attr)
missing = []
for n in ast.walk(cls):
    if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute):
        if isinstance(n.func.value, ast.Name) and n.func.value.id == 'self' and n.func.attr.startswith('_'):
            if n.func.attr not in defined:
                missing.append((n.lineno, n.func.attr))
if missing:
    print('MISSING_METHODS:', missing, file=sys.stderr)
    sys.exit(1)
`;
  execFileSync('python3', ['-c', pyCheckScript, flatpakPy], { stdio: 'pipe' });
  console.log('[PASS] 9. Admin Setup Studio Flatpak AST check verified all self._* method calls exist');

  console.log('ALL_AUDIT_2026_HARDENING_TESTS_PASSED (9/9)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
