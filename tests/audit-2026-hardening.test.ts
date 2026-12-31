import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  loadUserPskStore,
  persistTrustedUserPskIfAbsent,
  planKeyringEpochRotation,
  publishClubCardPairWithRollback,
  resolveDeliveryBotToken,
  resolveOrCreateTrustedUserPsk,
  saveUserPskStore,
  validateAndParseShamirBundle,
  writeShamirRecoveredVaultFiles,
  type VerifiedDirectoryDevice,
} from '../scripts/admin-ops';
import { mergeCatalogFiles } from '../scripts/merge-catalog-sources';
import {
  exportEncryptedVaultBackup,
  generateInitialVault,
  restoreEncryptedVaultBackup,
} from '../scripts/setup-keygen';
import { splitSecretShamirGf256 } from '../src/crypto/teleport-v15-recovery';
import {
  bytesToBase64Url,
  bytesToHex,
  deriveX25519PublicKeyRaw,
  encryptGcmV2Envelope,
  sha256HexSync,
  utf8ToBytes,
  wrapKeyEnvelopeV2,
} from '../src/crypto/teleport-crypto-v2';
import {
  generateEd25519Keypair,
  generateX25519Keypair,
  signDeviceEncKeyBind,
  verifyDeviceEncKeyBind,
} from '../src/crypto/teleport-crypto';
import { TelePortClientKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../src/crypto/teleport-keyring';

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

  // 6. K2 welcome/claim enforces TP_V1_MAX_ACTIVE_DEVICES (4 active devices)
  const quotaUh = 'uh_quota_test_user';
  sqlite
    .prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)"
    )
    .run(quotaUh, now, now);
  for (let i = 1; i <= 4; i++) {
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

  // 9. Admin Setup Studio Flatpak AST integrity: all self._* method calls on TelePortSetupWindow (incl. mixins) must exist
  const flatpakPy = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'teleport_setup_studio.py');
  const pyCheckScript = `
import ast, glob, os, sys
entry = sys.argv[1]
paths = [entry] + sorted(glob.glob(os.path.join(os.path.dirname(entry), 'studio_modules', '*.py')))
classes = []
for p in paths:
    src = open(p, 'r', encoding='utf-8').read()
    tree = ast.parse(src, filename=p)
    for n in tree.body:
        if isinstance(n, ast.ClassDef) and (n.name == 'TelePortSetupWindow' or n.name.endswith('Mixin')):
            classes.append((p, n))
defined = set()
for _, cls in classes:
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
for p, cls in classes:
    for n in ast.walk(cls):
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute):
            if isinstance(n.func.value, ast.Name) and n.func.value.id == 'self' and n.func.attr.startswith('_'):
                if n.func.attr not in defined:
                    missing.append((os.path.basename(p), n.lineno, n.func.attr))
if missing:
    print('MISSING_METHODS:', missing, file=sys.stderr)
    sys.exit(1)
`;
  execFileSync('python3', ['-c', pyCheckScript, flatpakPy], { stdio: 'pipe' });
  console.log('[PASS] 9. Admin Setup Studio Flatpak AST check verified all self._* method calls exist');

  // 10. Authenticated Web-Session browser calling unbound welcome/claim joins existing Telegram account (2/5 devices, no br_... split)
  const initJson = (await initRes.json()) as any;
  const tgAdminUh = String(initJson.user_hash);
  const tgAdminSessionTok = String(initJson.session_token);
  assert.ok(tgAdminUh && tgAdminSessionTok, 'TMA init session must provide user_hash and session_token');

  // Seed device 1 (Telegram MiniApp) on tgAdminUh
  const tmaDev = genEd25519Device();
  const tmaDevId = 'dev_tma_primary_1';
  const tmaBindSig = signEd25519(
    tmaDev.privKey,
    `TP_ENC_BIND\n${tmaDevId}\n${tmaDev.encPubB64u}\n${tmaDev.pubB64u}`
  );
  sqlite
    .prepare(
      "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'Telegram MiniApp', ?, ?, ?, '', 'trusted', 0, NULL, ?, ?)"
    )
    .run(tgAdminUh, tmaDevId, tmaDev.pubB64u, tmaDev.encPubB64u, tmaBindSig, now, now);

  // Create unbound welcome invite (target_user_hash = '') and claim from PC Browser with ONLY Bearer Web-Session (no X-Telegram-Init-Data)
  const webClaimRaw = new Uint8Array(crypto.randomBytes(32));
  const webClaimB64u = bytesToBase64Url(webClaimRaw);
  const webClaimHash = bytesToBase64Url(new Uint8Array(crypto.createHash('sha256').update(webClaimRaw).digest()));
  const webInviteId = 'inv_web_bind_012345';
  sqlite
    .prepare(
      "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, label_hint_enc, target_user_hash, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status) VALUES (?, ?, 'dummy_web_env', 'vip', 'leaf', '', '', '', 0, 0, ?, ?, 'pending')"
    )
    .run(webInviteId, webClaimHash, now + 3600_000, now);

  const pcBrowserDev = genEd25519Device();
  const pcBrowserDevId = 'dev_pc_browser_2';
  const pcBrowserBindSig = signEd25519(
    pcBrowserDev.privKey,
    `TP_ENC_BIND\n${pcBrowserDevId}\n${pcBrowserDev.encPubB64u}\n${pcBrowserDev.pubB64u}`
  );
  const webClaimRes = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tgAdminSessionTok}`,
        'X-Device-Id': pcBrowserDevId,
      },
      body: JSON.stringify({
        invite_id: webInviteId,
        claim_token_b64u: webClaimB64u,
        device_id: pcBrowserDevId,
        device_pubkey_b64u: pcBrowserDev.pubB64u,
        enc_pub_key: pcBrowserDev.encPubB64u,
        enc_key_sig_b64u: pcBrowserBindSig,
        device_name: 'PC Browser Chrome',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(webClaimRes.status, 200, 'Web-Session browser welcome/claim must succeed');
  const webClaimJson = (await webClaimRes.json()) as any;
  assert.equal(
    webClaimJson.user_hash,
    tgAdminUh,
    'welcome/claim with active Web-Session must bind to the existing Telegram user_hash (not a split br_... account)'
  );

  // Verify GET /api/v1/devices now returns BOTH devices (2/5) under tgAdminUh
  const devListRes = await worker.fetch(
    new Request('https://tp.example/api/v1/devices', {
      method: 'GET',
      headers: { Authorization: `Bearer ${tgAdminSessionTok}` },
    }),
    env,
    ctx
  );
  assert.equal(devListRes.status, 200);
  const devListJson = (await devListRes.json()) as any;
  const activeIds = (devListJson.devices || [])
    .filter((d: any) => d.revoked_at === null)
    .map((d: any) => d.device_id)
    .sort();
  assert.deepEqual(
    activeIds,
    [pcBrowserDevId, tmaDevId].sort(),
    'Device list must contain both MiniApp and PC Browser (2/5) under the same account'
  );
  console.log('[PASS] 10. Web-Session welcome/claim binds PC Browser to existing Telegram account (2/5 devices, no br_... split)');

  // 11. pairing/commit stores device_tier='leaf' for 65B Leaf-0x01 envelope on web AND returns 409 DEVICE_ID_CONFLICT on foreign-owned device_id
  const pairWebDev = genEd25519Device();
  const pairWebDevId = 'dev_pair_web_leaf_3';
  const pairWebBindSig = signEd25519(
    pairWebDev.privKey,
    `TP_ENC_BIND\n${pairWebDevId}\n${pairWebDev.encPubB64u}\n${pairWebDev.pubB64u}`
  );
  const pairCodeLeaf = 'PWEB1234';
  sqlite
    .prepare(
      "INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, status, user_hash, phone_device_id, phone_enc_pub_key, expires_at, created_at) VALUES (?, ?, 'web', 'Paired PC Browser', ?, ?, ?, 'sas_ready', ?, ?, ?, ?, ?)"
    )
    .run(
      pairCodeLeaf,
      pairWebDevId,
      pairWebDev.pubB64u,
      pairWebDev.encPubB64u,
      pairWebBindSig,
      tgAdminUh,
      tmaDevId,
      tmaDev.encPubB64u,
      now + 120_000,
      now
    );

  const pairPsk = new Uint8Array(crypto.randomBytes(32));
  const leaf65 = new Uint8Array(65);
  leaf65[0] = 0x01;
  leaf65.set(crypto.randomBytes(64), 1);
  const pairUserEnv65 = await wrapKeyEnvelopeV2({
    plaintextKeyBytes: leaf65,
    recipientEncPubB64u: pairWebDev.encPubB64u,
    activePsk32: pairPsk,
    userHash: tgAdminUh,
    deviceId: pairWebDevId,
    keySlot: 'pair-user',
  });
  const permUserEnv65 = await wrapKeyEnvelopeV2({
    plaintextKeyBytes: leaf65,
    recipientEncPubB64u: pairWebDev.encPubB64u,
    activePsk32: pairPsk,
    userHash: tgAdminUh,
    deviceId: pairWebDevId,
    keySlot: 'user',
  });
  const appKeyEnv32 = await wrapKeyEnvelopeV2({
    plaintextKeyBytes: appKey,
    recipientEncPubB64u: pairWebDev.encPubB64u,
    activePsk32: pairPsk,
    userHash: tgAdminUh,
    deviceId: pairWebDevId,
    keySlot: '1',
  });
  const pairCommitSig1 = signEd25519(
    tmaDev.privKey,
    `TP_PAIR_COMMIT:${pairCodeLeaf}:${pairWebDevId}:${pairWebDev.pubB64u}:${pairWebDev.encPubB64u}:${tgAdminUh}`
  );
  const pairCommitRes1 = await worker.fetch(
    new Request('https://tp.example/api/v1/pairing/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tgAdminSessionTok}`,
      },
      body: JSON.stringify({
        pairing_code: pairCodeLeaf,
        phone_device_id: tmaDevId,
        phone_commit_sig_b64u: pairCommitSig1,
        pairing_wrapped_user_key_b64u: pairUserEnv65,
        wrapped_user_key_b64u: permUserEnv65,
        wrapped_app_keys_b64u: { '1': appKeyEnv32 },
      }),
    }),
    env,
    ctx
  );
  assert.equal(pairCommitRes1.status, 200, 'pairing/commit with 65B Leaf envelope on web must succeed');
  const pairedWebRow = sqlite
    .prepare('SELECT device_tier FROM user_devices WHERE user_hash = ? AND device_id = ?')
    .get(tgAdminUh, pairWebDevId) as { device_tier: string } | undefined;
  assert.equal(
    pairedWebRow?.device_tier,
    'leaf',
    'pairing/commit with 65-byte Leaf-0x01 envelope on web must record device_tier = leaf (not trusted)'
  );

  // 11b. Foreign-owned device_id (dev1Id belongs to userHash, NOT tgAdminUh) -> must return 409 DEVICE_ID_CONFLICT
  const pairCodeConflict = 'PCON5678';
  sqlite
    .prepare(
      "INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, status, user_hash, phone_device_id, phone_enc_pub_key, expires_at, created_at) VALUES (?, ?, 'web', 'Foreign Browser', ?, ?, ?, 'sas_ready', ?, ?, ?, ?, ?)"
    )
    .run(
      pairCodeConflict,
      dev1Id,
      dev1.pubB64u,
      dev1.encPubB64u,
      dev1BindSig,
      tgAdminUh,
      tmaDevId,
      tmaDev.encPubB64u,
      now + 120_000,
      now
    );
  const conflictCommitSig = signEd25519(
    tmaDev.privKey,
    `TP_PAIR_COMMIT:${pairCodeConflict}:${dev1Id}:${dev1.pubB64u}:${dev1.encPubB64u}:${tgAdminUh}`
  );
  const conflictCommitRes = await worker.fetch(
    new Request('https://tp.example/api/v1/pairing/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tgAdminSessionTok}`,
      },
      body: JSON.stringify({
        pairing_code: pairCodeConflict,
        phone_device_id: tmaDevId,
        phone_commit_sig_b64u: conflictCommitSig,
        pairing_wrapped_user_key_b64u: pairUserEnv65,
        wrapped_user_key_b64u: permUserEnv65,
        wrapped_app_keys_b64u: { '1': appKeyEnv32 },
      }),
    }),
    env,
    ctx
  );
  assert.equal(conflictCommitRes.status, 409, 'pairing/commit for foreign-owned device_id must return 409');
  const conflictCommitJson = (await conflictCommitRes.json()) as any;
  assert.equal(
    conflictCommitJson.error,
    'DEVICE_ID_CONFLICT',
    'pairing/commit must report DEVICE_ID_CONFLICT instead of PAIRING_SESSION_NOT_READY'
  );
  console.log('[PASS] 11. pairing/commit records leaf tier for 65B Leaf envelopes and reports 409 DEVICE_ID_CONFLICT cleanly');

  // 12. K2 live-pairing/approve enforces TP_V1_MAX_ACTIVE_DEVICES (4) without replace_device_id and allows replacement
  const live5Dev = genEd25519Device();
  const live5DevId = 'dev_live_quota_5';
  const live5BindSig = signEd25519(
    live5Dev.privKey,
    `TP_ENC_BIND\n${live5DevId}\n${live5Dev.encPubB64u}\n${live5Dev.pubB64u}`
  );
  const live5OpenRes = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: live5DevId,
        device_pubkey_b64u: live5Dev.pubB64u,
        enc_pub_key: live5Dev.encPubB64u,
        enc_key_sig_b64u: live5BindSig,
        device_name: '5th Live Device',
        platform: 'web',
        device_tier: 'leaf',
      }),
    }),
    env,
    ctx
  );
  assert.equal(live5OpenRes.status, 200);
  const live5OpenJson = (await live5OpenRes.json()) as any;

  // 12a. Approving 5th device on quotaUh (already 4 active devices) WITHOUT replace_device_id -> 403 MAX_ACTIVE_DEVICES_REACHED
  const validWrappedWelcome = Buffer.concat([Buffer.from([0x02]), Buffer.alloc(95, 0x33)]).toString('base64url');
  const approveOverflowBody = JSON.stringify({
    ticket_code: live5OpenJson.ticket_code,
    wrapped_welcome_b64u: validWrappedWelcome,
    target_user_hash: quotaUh,
    device_tier: 'leaf',
  });
  const approveOverflowRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/live-pairing/approve', {
      method: 'POST',
      headers: buildAdminHeaders('POST', '/api/v1/admin/live-pairing/approve', approveOverflowBody),
      body: approveOverflowBody,
    }),
    env,
    ctx
  );
  assert.equal(
    approveOverflowRes.status,
    403,
    'live-pairing/approve must reject 5th active device when replace_device_id is omitted'
  );
  const approveOverflowJson = (await approveOverflowRes.json()) as any;
  assert.equal(approveOverflowJson.error, 'MAX_ACTIVE_DEVICES_REACHED');

  // 12b. Approving the SAME waiting ticket WITH replace_device_id='quota_dev_1' -> 200 OK & active count stays 4
  const approveReplaceBody = JSON.stringify({
    ticket_code: live5OpenJson.ticket_code,
    wrapped_welcome_b64u: validWrappedWelcome,
    target_user_hash: quotaUh,
    device_tier: 'leaf',
    replace_device_id: 'quota_dev_1',
  });
  const approveReplaceRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/live-pairing/approve', {
      method: 'POST',
      headers: buildAdminHeaders('POST', '/api/v1/admin/live-pairing/approve', approveReplaceBody),
      body: approveReplaceBody,
    }),
    env,
    ctx
  );
  const approveReplaceText = await approveReplaceRes.text();
  assert.equal(
    approveReplaceRes.status,
    200,
    `live-pairing/approve with valid replace_device_id must succeed at 4/4 devices (got: ${approveReplaceText})`
  );
  const quotaActiveAfter = sqlite
    .prepare('SELECT COUNT(1) AS cnt FROM user_devices WHERE user_hash = ? AND revoked_at IS NULL')
    .get(quotaUh) as { cnt: number };
  assert.equal(Number(quotaActiveAfter.cnt), 4, 'Active device count must remain 4 after replacement');
  console.log('[PASS] 12. K2 live-pairing/approve enforces 4-device quota and supports atomic device replacement');

  // 13. K2 live-pairing/approve with foreign replace_device_id must NEVER tombstone or revoke another user's device
  const foreignProtectDevId = dev1Id; // belongs to userHash (uh_audit_user_1), NOT uh_foreign_target
  const targetCleanUh = 'uh_replace_scope_target';
  sqlite
    .prepare(
      "INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)"
    )
    .run(targetCleanUh, now, now);
  sqlite
    .prepare(
      "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, label_hint_enc, target_user_hash, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status) VALUES ('inv_foreign_guard_1', 'hash_fg_1', 'keep_me_env', 'vip', 'leaf', '', ?, ?, ?, 0, ?, ?, 'claimed_lock')"
    )
    .run(userHash, foreignProtectDevId, now + 60_000, now + 3600_000, now);

  const scopeDev = genEd25519Device();
  const scopeDevId = 'dev_scope_approved_1';
  const scopeBindSig = signEd25519(
    scopeDev.privKey,
    `TP_ENC_BIND\n${scopeDevId}\n${scopeDev.encPubB64u}\n${scopeDev.pubB64u}`
  );
  const scopeOpenRes = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: scopeDevId,
        device_pubkey_b64u: scopeDev.pubB64u,
        enc_pub_key: scopeDev.encPubB64u,
        enc_key_sig_b64u: scopeBindSig,
        device_name: 'Scope Test Device',
        platform: 'web',
        device_tier: 'leaf',
      }),
    }),
    env,
    ctx
  );
  assert.equal(scopeOpenRes.status, 200);
  const scopeOpenJson = (await scopeOpenRes.json()) as any;
  const foreignReplaceBody = JSON.stringify({
    ticket_code: scopeOpenJson.ticket_code,
    wrapped_welcome_b64u: validWrappedWelcome,
    target_user_hash: targetCleanUh,
    device_tier: 'leaf',
    replace_device_id: foreignProtectDevId, // foreign user's device_id!
  });
  const foreignReplaceRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/live-pairing/approve', {
      method: 'POST',
      headers: buildAdminHeaders('POST', '/api/v1/admin/live-pairing/approve', foreignReplaceBody),
      body: foreignReplaceBody,
    }),
    env,
    ctx
  );
  assert.equal(foreignReplaceRes.status, 200);
  const foreignReplaceJson = (await foreignReplaceRes.json()) as any;
  assert.equal(
    foreignReplaceJson.replaced_device_id,
    null,
    'replaced_device_id must be null when target user did not own replace_device_id'
  );
  const foreignTombstone = sqlite
    .prepare('SELECT device_id FROM device_revocations WHERE device_id = ?')
    .get(foreignProtectDevId);
  assert.equal(
    foreignTombstone,
    undefined,
    'Foreign replace_device_id must NEVER be tombstoned in device_revocations'
  );
  const foreignWelcome = sqlite
    .prepare("SELECT status, envelope_b64u FROM welcome_envelopes WHERE invite_id = 'inv_foreign_guard_1'")
    .get() as { status: string; envelope_b64u: string };
  assert.equal(foreignWelcome.status, 'claimed_lock', 'Foreign welcome_envelope must stay untouched');
  assert.equal(foreignWelcome.envelope_b64u, 'keep_me_env', 'Foreign welcome_envelope payload must stay intact');
  console.log('[PASS] 13. K2 live-pairing/approve scopes replace_device_id strictly to target user (no cross-user tombstone)');

  // 14. Guest-pass revocation (both user & admin) wipes wrapped_readonly_app_key_b64u in D1
  const gpRows = sqlite
    .prepare('SELECT pass_id FROM guest_passes WHERE owner_user_hash = ? AND is_revoked = 0 LIMIT 2')
    .all(userHash) as Array<{ pass_id: string }>;
  assert.equal(gpRows.length, 2, 'Expected at least 2 active guest passes for revocation wipe test');
  const userRevBody = JSON.stringify({ pass_id: gpRows[0].pass_id });
  const userRevRes = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/revoke', {
      method: 'POST',
      headers: buildDevAuthV2Headers('POST', '/api/user/guest-pass/revoke', dev1Id, dev1.privKey, userRevBody, Date.now() + 200),
      body: userRevBody,
    }),
    env,
    ctx
  );
  assert.equal(userRevRes.status, 200);
  const gpAfterUserRev = sqlite
    .prepare('SELECT is_revoked, wrapped_readonly_app_key_b64u FROM guest_passes WHERE pass_id = ?')
    .get(gpRows[0].pass_id) as { is_revoked: number; wrapped_readonly_app_key_b64u: string };
  assert.equal(gpAfterUserRev.is_revoked, 1);
  assert.equal(gpAfterUserRev.wrapped_readonly_app_key_b64u, '', 'User guest-pass revoke must wipe wrapped key');

  const adminRevBody = JSON.stringify({ pass_id: gpRows[1].pass_id });
  const adminRevRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/guest-passes/revoke', {
      method: 'POST',
      headers: buildAdminHeaders('POST', '/api/v1/admin/guest-passes/revoke', adminRevBody),
      body: adminRevBody,
    }),
    env,
    ctx
  );
  assert.equal(adminRevRes.status, 200);
  const gpAfterAdminRev = sqlite
    .prepare('SELECT is_revoked, wrapped_readonly_app_key_b64u FROM guest_passes WHERE pass_id = ?')
    .get(gpRows[1].pass_id) as { is_revoked: number; wrapped_readonly_app_key_b64u: string };
  assert.equal(gpAfterAdminRev.is_revoked, 1);
  assert.equal(gpAfterAdminRev.wrapped_readonly_app_key_b64u, '', 'Admin guest-pass revoke must wipe wrapped key');
  console.log('[PASS] 14. Guest-pass revoke (user & admin) wipes wrapped_readonly_app_key_b64u in D1');

  // 15. Unauthenticated GET /api/v1/items returns 404 with strictly 0 D1 subrequests
  let d1Touches = 0;
  const spyDb = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'prepare' || prop === 'batch' || prop === 'exec') {
        d1Touches++;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const unauthItemsRes = await worker.fetch(
    new Request('https://tp.example/api/v1/items', { method: 'GET' }),
    { ...env, DB: spyDb },
    ctx
  );
  assert.equal(unauthItemsRes.status, 404, 'Unauthenticated GET /api/v1/items must return 404');
  assert.equal(d1Touches, 0, 'Unauthenticated GET /api/v1/items must perform strictly 0 D1 subrequests');
  console.log('[PASS] 15. Unauthenticated GET /api/v1/items enforces 0-D1 pre-auth guard');

  // 16. Existing admin claiming welcome/claim & club-card/claim keeps role='admin' in minted session_token
  const decodeSessionPayload = (tok: string) => {
    const seg = String(tok || '').split('.')[1] || '';
    return JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'));
  };
  assert.equal(
    decodeSessionPayload(webClaimJson.session_token).role,
    'admin',
    'welcome/claim for an existing admin must preserve role=admin in minted session_token'
  );
  const adminCardTokenRaw = new Uint8Array(crypto.randomBytes(32));
  const adminCardTokenB64u = bytesToBase64Url(adminCardTokenRaw);
  const adminCardHash = bytesToBase64Url(
    new Uint8Array(crypto.createHash('sha256').update(adminCardTokenRaw).digest())
  );
  sqlite
    .prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms) VALUES ('card_admin_role_1', ?, ?, 'dummy_card_env', 'leaf', 0, 'active', ?, 0)"
    )
    .run(tgAdminUh, adminCardHash, now);
  const adminCardDev = genEd25519Device();
  const adminCardDevId = 'dev_admin_card_4';
  const adminCardBindSig = signEd25519(
    adminCardDev.privKey,
    `TP_ENC_BIND\n${adminCardDevId}\n${adminCardDev.encPubB64u}\n${adminCardDev.pubB64u}`
  );
  const adminCardClaimRes = await worker.fetch(
    new Request('https://tp.example/api/v1/club-card/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        card_id: 'card_admin_role_1',
        claim_token_b64u: adminCardTokenB64u,
        device_id: adminCardDevId,
        device_pubkey_b64u: adminCardDev.pubB64u,
        enc_pub_key: adminCardDev.encPubB64u,
        enc_key_sig_b64u: adminCardBindSig,
        device_name: 'Admin Club Card Browser',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(adminCardClaimRes.status, 200, 'club-card/claim for admin must succeed');
  const adminCardClaimJson = (await adminCardClaimRes.json()) as any;
  assert.equal(
    decodeSessionPayload(adminCardClaimJson.session_token).role,
    'admin',
    'club-card/claim for an existing admin must preserve role=admin in minted session_token'
  );
  console.log('[PASS] 16. welcome/claim & club-card/claim preserve existing admin role in session_token');

  // 17. Checkpoint 2: Keyring.isAuthenticated(), Catalog.getCatalogCount(), Catalog.getStatus() & buildSyncAuthHeaders logout guard
  const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring.ts');
  const { TelePortCatalogSyncEngine } = await import('../src/catalog/teleport-catalog-sync.ts');

  const prevWin = (globalThis as any).window;
  try {
    (globalThis as any).window = {
      _tpExplicitLogoutActive: false,
      Telegram: { WebApp: { initData: 'user=123&hash=abc' } },
    };

    const kr = new TelePortClientKeyring();
    assert.equal(typeof kr.isAuthenticated, 'function', 'TelePortClientKeyring must expose isAuthenticated()');
    assert.equal(kr.isAuthenticated(), false, 'Fresh keyring without sessionToken must not be authenticated');
    (kr as any).sessionToken = 'tp1s.dummy.sig';
    assert.equal(kr.isAuthenticated(), true, 'Keyring with active sessionToken must report isAuthenticated() === true');
    (kr as any).deviceRevoked = true;
    assert.equal(kr.isAuthenticated(), false, 'Revoked keyring must report isAuthenticated() === false');
    (kr as any).deviceRevoked = false;
    (globalThis as any).window._tpExplicitLogoutActive = true;
    assert.equal(kr.isAuthenticated(), false, 'Explicitly logged-out keyring must report isAuthenticated() === false');

    const cat = new TelePortCatalogSyncEngine(kr);
    assert.equal(typeof cat.getCatalogCount, 'function', 'TelePortCatalog must expose getCatalogCount()');
    assert.equal(typeof cat.getStatus, 'function', 'TelePortCatalog must expose getStatus()');
    (cat as any).cachedCatalogCursorRev = 42;
    (cat as any).cachedDbEpochId = 'epoch_cp2_test';
    const catStatus = cat.getStatus();
    assert.equal(catStatus.last_revision_id, 42, 'getStatus().last_revision_id must reflect cached catalog_cursor_rev');
    assert.equal(catStatus.db_epoch_id, 'epoch_cp2_test', 'getStatus().db_epoch_id must reflect cached db_epoch_id');
    assert.equal(catStatus.catalog_count, cat.getCatalogCount(), 'getStatus().catalog_count must equal getCatalogCount()');

    // Verify buildSyncAuthHeaders omits all auth headers during explicit logout
    const logoutHeaders = (cat as any).buildSyncAuthHeaders({}, 'POST', '/api/v1/user/progress', '{}');
    assert.equal(logoutHeaders['Authorization'], undefined, 'buildSyncAuthHeaders must omit Authorization during explicit logout');
    assert.equal(logoutHeaders['X-Telegram-Init-Data'], undefined, 'buildSyncAuthHeaders must omit X-Telegram-Init-Data during explicit logout');
    (globalThis as any).window._tpExplicitLogoutActive = false;
    const tokenHeaders = (cat as any).buildSyncAuthHeaders({}, 'POST', '/api/v1/user/progress', '{}');
    assert.equal(tokenHeaders['Authorization'], 'Bearer tp1s.dummy.sig', 'buildSyncAuthHeaders must attach Bearer token when authenticated');
    assert.equal(tokenHeaders['X-Telegram-Init-Data'], undefined, 'buildSyncAuthHeaders must NOT attach stale initData when Bearer token is present');
    (kr as any).sessionToken = '';
    const initOnlyHeaders = (cat as any).buildSyncAuthHeaders({}, 'GET', '/api/v1/user/state');
    assert.equal(initOnlyHeaders['X-Telegram-Init-Data'], 'user=123&hash=abc', 'buildSyncAuthHeaders may attach initData only when no session token exists');
  } finally {
    if (prevWin === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWin;
    }
  }
  console.log('[PASS] 17. Keyring.isAuthenticated(), Catalog.getCatalogCount()/getStatus(), and buildSyncAuthHeaders logout/initData guards verified');

  // 18. Checkpoint 2: Dual SW message listener deduplication & tma-vault fallback TP_DEV_AUTH_V2 contract
  const fsMod = await import('node:fs');
  const shell08c1Src = fsMod
    .readdirSync('worker-modules')
    .filter((f) => f.startsWith('08c-1') && f.endsWith('.js'))
    .sort()
    .map((f) => fsMod.readFileSync(path.join('worker-modules', f), 'utf8'))
    .join('\n');
  const tmaVaultSrc = fsMod.readFileSync('src/mtproto/tma-vault.ts', 'utf8');
  assert.ok(
    shell08c1Src.includes('__tpSwMessageClaimed') && tmaVaultSrc.includes('__tpSwMessageClaimed'),
    'Both 08c-1 and tma-vault.ts must coordinate SW message replies via window.__tpSwMessageClaimed'
  );
  assert.ok(
    tmaVaultSrc.includes('winAny.TelePortStreamBridge.getStreamMeta(streamId)'),
    'tma-vault.ts SW rehydration handler must fall back to TelePortStreamBridge.getStreamMeta(streamId)'
  );
  assert.ok(
    tmaVaultSrc.includes('fallbackDeviceAuthHeaders') && tmaVaultSrc.includes('buildPureBrowserDeviceAuthHeaders'),
    'tma-vault.ts fetchWorkerJsonWithAuth fallback must attach TP_DEV_AUTH_V2 device auth headers'
  );
  console.log('[PASS] 18. SW message deduplication & tma-vault fallback TP_DEV_AUTH_V2 contract verified');

  // 19. Checkpoint 3: Every Android->Web window.__tpOn* callback has a Web UI handler & applyNativeWatchProgressUpdate works cleanly
  const pathMod = await import('node:path');
  const cp3KtDir = 'android-app/app/src/main/java/com/teleport/app';
  const cp3KtFiles = fsMod.readdirSync(cp3KtDir).filter((f) => f.endsWith('.kt'));
  const androidCallbacks = new Set<string>();
  for (const f of cp3KtFiles) {
    const src = fsMod.readFileSync(pathMod.join(cp3KtDir, f), 'utf8');
    let m: RegExpExecArray | null;
    const re = /window\.(__tpOn[A-Za-z0-9_]+)/g;
    while ((m = re.exec(src))) {
      androidCallbacks.add(m[1]);
    }
  }
  const all08Src = fsMod
    .readdirSync('worker-modules')
    .filter((f) => f.startsWith('08') && f.endsWith('.js'))
    .map((f) => fsMod.readFileSync(pathMod.join('worker-modules', f), 'utf8'))
    .join('\n');
  assert.ok(androidCallbacks.size >= 8, `Expected >= 8 Android->Web callbacks, found ${androidCallbacks.size}`);
  for (const cb of androidCallbacks) {
    assert.ok(
      new RegExp(`window\\.${cb}\\s*=`).test(all08Src),
      `Android->Web callback window.${cb} must be defined in Web UI (worker-modules/08*.js)`
    );
  }
  // Behavioral test for applyNativeWatchProgressUpdate (dirty must stay false to avoid duplicate OCC pushes)
  const krNative = new TelePortClientKeyring();
  const catNative = new TelePortCatalogSyncEngine(krNative);
  const appliedProg = await catNative.applyNativeWatchProgressUpdate({
    media_id: 'm_550',
    profile_id: 'default',
    season: 0,
    episode: 0,
    position_sec: 1234.56,
    duration_sec: 7200,
    updated_at: Date.now(),
  });
  assert.ok(appliedProg, 'applyNativeWatchProgressUpdate must return a WatchProgressRecord');
  assert.equal(appliedProg!.dirty, false, 'Native watch progress must stay dirty=false so WebView does not duplicate Android OCC sync');
  assert.equal(appliedProg!.state.position_sec, 1234.6, 'Native watch progress position must be rounded to 0.1s');
  console.log(`[PASS] 19. All ${androidCallbacks.size} Android->Web __tpOn* callbacks wired & applyNativeWatchProgressUpdate verified`);

  // 20. Checkpoint 3: Null-PSK & already-registered 6-digit Live-Pairing card never hides live panel
  assert.ok(
    shell08c1Src.includes('if (!isRegistered || liveActive)'),
    'renderOption3WaitingCardHtml must render 6-digit Setup Studio live panel even when deviceRegistered === true'
  );
  assert.ok(
    shell08c1Src.includes('_tpDeviceOnboardingState.importOpen = true;') &&
      shell08c1Src.includes('document.getElementById("tpOnboardManualKeyInp")'),
    'openK3DirectOnboardingFromAccountClient("code") must open and focus tpOnboardManualKeyInp for logged-in users'
  );
  console.log('[PASS] 20. Null-PSK & already-registered 6-digit Live-Pairing UI parity verified');

  // 21. Checkpoint 4: Android / Fire TV auth clock-drift retry, session binding, __tpOnNativePaired parity & manifest guards
  const authKtSrc = fsMod.readFileSync('android-app/app/src/main/java/com/teleport/app/TeleportAuthClient.kt', 'utf8');
  const setupKtSrc = fsMod.readFileSync('android-app/app/src/main/java/com/teleport/app/MainActivityOnboardingAndSetup.kt', 'utf8');
  const errKtSrc = fsMod.readFileSync('android-app/app/src/main/java/com/teleport/app/TeleportErrorTranslator.kt', 'utf8');
  const manifestSrc = fsMod.readFileSync('android-app/app/src/main/AndroidManifest.xml', 'utf8');

  assert.ok(
    authKtSrc.includes('if (rawResp.statusCode == 401)') && authKtSrc.includes('buildPollRequest()'),
    'TeleportAuthClient.pollLivePairingTicket must perform 1x clock-drift resync & retry on HTTP 401'
  );
  const welcomeIdx = authKtSrc.indexOf('suspend fun redeemWelcomeInvite');
  const clubIdx = authKtSrc.indexOf('suspend fun redeemClubCard');
  assert.ok(welcomeIdx > 0 && clubIdx > welcomeIdx, 'redeemWelcomeInvite and redeemClubCard must exist');
  assert.ok(
    authKtSrc.slice(welcomeIdx, clubIdx).includes('X-Teleport-Session') &&
      authKtSrc.slice(clubIdx, clubIdx + 4000).includes('X-Teleport-Session'),
    'Both redeemWelcomeInvite and redeemClubCard must forward existing X-Teleport-Session / Bearer token for account binding'
  );
  const pairedNotifyMatches = setupKtSrc.match(/window\.__tpOnNativePaired\(/g) || [];
  assert.ok(
    pairedNotifyMatches.length >= 5,
    `MainActivityOnboardingAndSetup.kt must emit window.__tpOnNativePaired() across all pairing flows (found ${pairedNotifyMatches.length})`
  );
  assert.ok(
    errKtSrc.includes('USER_PSK_REQUIRED_') && errKtSrc.includes('LEAF_DEVICE_'),
    'TeleportErrorTranslator.kt must translate Leaf/PSK pairing commit errors into German'
  );
  assert.ok(
    manifestSrc.includes('android:allowBackup="false"') &&
      manifestSrc.includes('android:usesCleartextTraffic="false"') &&
      manifestSrc.includes('android:process=":player"'),
    'AndroidManifest.xml must enforce allowBackup=false, usesCleartextTraffic=false, and :player process isolation'
  );
  console.log('[PASS] 21. Android / Fire TV auth, live-pairing clock retry, __tpOnNativePaired & manifest security invariants verified');

  // 22. Checkpoint 5: Flatpak Setup Studio <-> admin-ops.ts 100% subcommand & flag parity + TV Leaf lock + Python AST check
  const { execFileSync: cp5ExecFileSync } = await import('node:child_process');
  const adminOpsSrc = fsMod.readFileSync('scripts/admin-ops.ts', 'utf8');
  const flatpakPyPath = 'tools/teleport-setup-flatpak/app/teleport_setup_studio.py';
  const flatpakModDir = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'studio_modules');
  const flatpakPySrc = [
    fsMod.readFileSync(flatpakPyPath, 'utf8'),
    ...fsMod
      .readdirSync(flatpakModDir)
      .filter((f) => f.endsWith('.py'))
      .sort()
      .map((f) => fsMod.readFileSync(path.join(flatpakModDir, f), 'utf8')),
  ].join('\n');

  // 22a. admin-ops.ts approve-live-pairing forces Leaf-0x01 for android_tv tickets even when --tier trusted is passed
  const approveLiveIdx = adminOpsSrc.indexOf("if (sub === 'approve-live-pairing')");
  assert.ok(approveLiveIdx > 0, 'approve-live-pairing command must exist in scripts/admin-ops.ts');
  const approveLiveSlice = adminOpsSrc.slice(approveLiveIdx, approveLiveIdx + 4200);
  assert.ok(
    approveLiveSlice.includes("ticketPlatform === 'android_tv' ? 'leaf' : deviceTierArg") &&
      approveLiveSlice.includes("if (effectiveDeviceTier === 'trusted')"),
    'admin-ops.ts approve-live-pairing must force effectiveDeviceTier=leaf for android_tv tickets'
  );

  // 22b. Python syntax, AST self-method integrity, 100% admin-ops command & flag parity (entrypoint + studio_modules/*)
  const cp5PyCheckScript = [
    'import ast, glob, json, os, py_compile, re, sys',
    'entry = sys.argv[1]',
    'paths = [entry] + sorted(glob.glob(os.path.join(os.path.dirname(entry), "studio_modules", "*.py")))',
    'for p in paths: py_compile.compile(p, doraise=True)',
    'with open(sys.argv[2], "r", encoding="utf-8") as f: admin_src = f.read()',
    'trees = [(p, ast.parse(open(p, "r", encoding="utf-8").read(), filename=p)) for p in paths]',
    'admin_cmds = set(re.findall(r"if\\s*\\(\\s*sub\\s*===\\s*\'([a-z0-9-]+)\'", admin_src))',
    'admin_cmds |= set(re.findall(r"sub\\s*===\\s*\'([a-z0-9-]+)\'", admin_src))',
    'admin_flags = set(re.findall(r"a\\s*===\\s*\'(--[a-z0-9-]+)\'", admin_src))',
    'called_cmds = set()',
    'bad_flags = []',
    'for p, tree in trees:',
    '  for node in ast.walk(tree):',
    '    if isinstance(node, ast.List):',
    '        elts = [e.value if isinstance(e, ast.Constant) and isinstance(e.value, str) else "<expr>" for e in node.elts]',
    '        if "scripts/admin-ops.ts" in elts:',
    '            idx = elts.index("scripts/admin-ops.ts")',
    '            if idx + 1 < len(elts) and not elts[idx + 1].startswith("<"):',
    '                called_cmds.add(elts[idx + 1])',
    '            for fl in elts[idx + 2:]:',
    '                if fl.startswith("--") and fl not in admin_flags:',
    '                    bad_flags.append((os.path.basename(p), node.lineno, elts[idx + 1], fl))',
    'missing_self = []',
    'gtk_base = {"set_title","set_default_size","set_content","present","close","destroy","add_toast","get_application","get_display","get_clipboard","connect","set_resizable","add_controller","get_native","activate","run","quit","add_window","get_active_window","set_accels_for_action","add_action","lookup_action","set_visible","get_visible","queue_draw","set_sensitive","maximize","is_maximized","get_width","get_height","is_active","add_breakpoint"}',
    'win_defs = set()',
    'win_attrs = set()',
    'win_classes = []',
    'for p, tree in trees:',
    '  for cls in tree.body:',
    '    if isinstance(cls, ast.ClassDef) and (cls.name == "TelePortSetupWindow" or cls.name.endswith("Mixin")):',
    '        win_classes.append((cls.name, cls))',
    '        win_defs |= {it.name for it in cls.body if isinstance(it, (ast.FunctionDef, ast.AsyncFunctionDef))}',
    '        for sub in ast.walk(cls):',
    '            if isinstance(sub, ast.Assign):',
    '                for t in sub.targets:',
    '                    if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == "self": win_attrs.add(t.attr)',
    '            elif isinstance(sub, ast.AnnAssign) and isinstance(sub.target, ast.Attribute) and isinstance(sub.target.value, ast.Name) and sub.target.value.id == "self":',
    '                win_attrs.add(sub.target.attr)',
    'for cname, cls in win_classes:',
    '    for sub in ast.walk(cls):',
    '        if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Attribute) and isinstance(sub.func.value, ast.Name) and sub.func.value.id == "self":',
    '            if sub.func.attr not in win_defs and sub.func.attr not in win_attrs and sub.func.attr not in gtk_base:',
    '                missing_self.append((cname, sub.lineno, sub.func.attr))',
    'for p, tree in trees:',
    '  for cls in tree.body:',
    '    if isinstance(cls, ast.ClassDef) and cls.name != "TelePortSetupWindow" and not cls.name.endswith("Mixin"):',
    '        defs = {it.name for it in cls.body if isinstance(it, (ast.FunctionDef, ast.AsyncFunctionDef))}',
    '        attrs = set()',
    '        for sub in ast.walk(cls):',
    '            if isinstance(sub, ast.Assign):',
    '                for t in sub.targets:',
    '                    if isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == "self": attrs.add(t.attr)',
    '            elif isinstance(sub, ast.AnnAssign) and isinstance(sub.target, ast.Attribute) and isinstance(sub.target.value, ast.Name) and sub.target.value.id == "self":',
    '                attrs.add(sub.target.attr)',
    '        for sub in ast.walk(cls):',
    '            if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Attribute) and isinstance(sub.func.value, ast.Name) and sub.func.value.id == "self":',
    '                if sub.func.attr not in defs and sub.func.attr not in attrs and sub.func.attr not in gtk_base:',
    '                    missing_self.append((cls.name, sub.lineno, sub.func.attr))',
    'print(json.dumps({"admin_cmds": len(admin_cmds), "called_cmds": len(called_cmds), "unwired": sorted(admin_cmds - called_cmds), "unknown_cmds": sorted(called_cmds - admin_cmds), "bad_flags": bad_flags, "missing_self": missing_self}))',
  ].join('\n');
  const pyCheckOut = cp5ExecFileSync('python3', ['-c', cp5PyCheckScript, flatpakPyPath, 'scripts/admin-ops.ts'], {
    encoding: 'utf8',
  }).trim();
  const pyParity = JSON.parse(pyCheckOut) as {
    admin_cmds: number;
    called_cmds: number;
    unwired: string[];
    unknown_cmds: string[];
    bad_flags: unknown[];
    missing_self: unknown[];
  };
  assert.deepEqual(pyParity.unwired, [], `Every admin-ops.ts command must be wired in Setup Studio (unwired: ${pyParity.unwired.join(', ')})`);
  assert.deepEqual(pyParity.unknown_cmds, [], `Setup Studio must not invoke unknown admin-ops commands (${pyParity.unknown_cmds.join(', ')})`);
  assert.deepEqual(pyParity.bad_flags, [], `Setup Studio must not pass unknown admin-ops CLI flags (${JSON.stringify(pyParity.bad_flags)})`);
  assert.deepEqual(pyParity.missing_self, [], `Setup Studio classes must have zero missing self.* calls (${JSON.stringify(pyParity.missing_self)})`);
  console.log(`[PASS] 22. Flatpak Setup Studio <-> admin-ops.ts 100% parity (${pyParity.called_cmds}/${pyParity.admin_cmds} commands, 0 bad flags, 0 missing self methods) & TV Leaf lock verified`);

  // 23. Checkpoint 5: Named 4-device swap picker, German CLI error translator & GTK4 markup/tooltip escaping
  assert.ok(
    flatpakPySrc.includes('self.vip_live_replace_combo') &&
      flatpakPySrc.includes('self.vip_live_quota_lbl') &&
      flatpakPySrc.includes('def _format_live_pairing_device_choices') &&
      flatpakPySrc.includes('argv.extend(["--replace-device-id", selected_replace_did])'),
    'Setup Studio must offer named device selection dropdown for 4-device replacement'
  );
  assert.ok(
    flatpakPySrc.includes('def _on_admin_init_escrow_key') &&
      flatpakPySrc.includes('def _on_open_create_vip_invite_dialog') &&
      flatpakPySrc.includes('def _on_vip_list_invites') &&
      flatpakPySrc.includes('def _on_vip_revoke_invite') &&
      !flatpakPySrc.includes('def _on_open_create_classic_invite_dialog'),
    'Setup Studio must wire escrow-key init and unified VIP invite management without duplicate classic invite UI'
  );
  assert.ok(
    flatpakPySrc.includes('GLib.markup_escape_text(pub_file.read_text(encoding="utf-8").strip())') &&
      flatpakPySrc.includes('GLib.markup_escape_text(fp_file.read_text(encoding="utf-8").strip())') &&
      !flatpakPySrc.match(/set_tooltip_text\([^)]*&amp;/) &&
      !flatpakPySrc.match(/_set_tip\([^)]*&amp;/),
    'Setup Studio must escape dynamic GTK4 row subtitles and keep plain-text tooltips free of raw &amp; entities'
  );

  // Execute translate_teleport_cli_error directly via Python to verify German translations (entrypoint + studio_modules)
  const cp5PyErrTestScript = [
    'import ast, glob, json, os, re, sys',
    'from typing import Optional, Tuple',
    'entry = sys.argv[1]',
    'paths = [entry] + sorted(glob.glob(os.path.join(os.path.dirname(entry), "studio_modules", "helpers_*.py")))',
    'ns = {"re": re, "json": json, "Optional": Optional, "Tuple": Tuple, "ANSI_ESCAPE_RE": re.compile(r"\\x1b\\[[0-9;?]*[ -/]*[@-~]")}',
    'for p in paths:',
    '    tree = ast.parse(open(p, "r", encoding="utf-8").read(), filename=p)',
    '    for node in tree.body:',
    '        if isinstance(node, ast.FunctionDef) and node.name in ("strip_ansi_escapes", "extract_json_object_from_output", "classify_cli_http_warning", "translate_teleport_cli_error"):',
    '            exec(compile(ast.Module(body=[node], type_ignores=[]), "<t>", "exec"), ns)',
    'fn = ns["translate_teleport_cli_error"]',
    'assert "4/4" in fn("ADMIN_API_ERROR (HTTP 403): {\\"error\\":\\"MAX_ACTIVE_" + "DEVICES_REACHED\\"}")',
    'assert "30-Tage" in fn("HTTP 429 REVOCATION_CHURN_" + "LIMIT_EXCEEDED")',
    'assert "Treuhänder" in fn("HTTP 404 ESCROW_NOT_" + "FOUND")',
    'assert "2-Phasen" in fn("HTTP 409 INCOMPLETE_STAGED_" + "ENVELOPES")',
    'assert "Tageslimit" in fn("HTTP 503 D1_DAILY_WRITE_" + "LIMIT_EXCEEDED")',
    'print("PY_ERR_TRANSLATOR_OK")',
  ].join('\n');
  const pyErrOut = cp5ExecFileSync('python3', ['-c', cp5PyErrTestScript, flatpakPyPath], { encoding: 'utf8' }).trim();
  assert.equal(pyErrOut, 'PY_ERR_TRANSLATOR_OK', 'translate_teleport_cli_error must translate all quota/churn/escrow/rotation/D1 codes');
  console.log('[PASS] 23. Flatpak named 4-device replacement picker, German CLI error translator & GTK4 markup/tooltip escaping verified');

  // 24. Zero-Trust Account Binding: expired Phase-1 `br_...` lock recovery, first-use Club Card rebind (+ fallback pair & hijack lock), and Setup Studio direct-tsx fast-path
  assert.ok(
    flatpakPySrc.includes('os.path.join(cwd, "node_modules", ".bin", "tsx")') &&
      flatpakPySrc.includes('def _on_admin_invite_self_device') &&
      !flatpakPySrc.includes('def _present_tpkey_qr_dialog') &&
      !adminOpsSrc.includes("sub === 'get-user-psk-code'") &&
      !adminOpsSrc.includes("sub === 'rotate-key-version'"),
    'Setup Studio & admin-ops must enforce single Zero-Trust Welcome/Epoch paths and direct node_modules/.bin/tsx execution'
  );

  // Create a fresh authenticated member session via /api/tma/auth/init for clean 0-device quota testing
  const ztUserTgId = 77889900;
  const ztEntries: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: ztUserTgId, first_name: 'Oma', username: 'oma_vip' }),
  };
  const ztDcs = Object.keys(ztEntries)
    .sort()
    .map((k) => `${k}=${ztEntries[k]}`)
    .join('\n');
  const ztSecKey = crypto.createHmac('sha256', 'WebAppData').update(env.BOT_TOKEN).digest();
  const ztHash = crypto.createHmac('sha256', ztSecKey).update(ztDcs).digest('hex');
  const ztInitData = new URLSearchParams({ ...ztEntries, hash: ztHash }).toString();
  // Pre-authorize ztUserTgId via /api/v1/welcome/claim? Or seed allowed_users via welcome invite first:
  // Actually let's test Phase-1 unacked browser lock -> TMA initData claim directly!
  const ztClaimRaw = new Uint8Array(crypto.randomBytes(32));
  const ztClaimB64u = bytesToBase64Url(ztClaimRaw);
  const ztClaimHash = bytesToBase64Url(new Uint8Array(crypto.createHash('sha256').update(ztClaimRaw).digest()));
  const ztInviteId = 'inv_zt_phase1_br_fix';
  sqlite
    .prepare(
      "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, label_hint_enc, target_user_hash, claimed_by_device_id, claim_lock_until_ms, failed_attempts, expires_at_ms, created_at_ms, status) VALUES (?, ?, 'dummy_zt_env', 'vip', 'leaf', '', '', '', 0, 0, ?, ?, 'pending')"
    )
    .run(ztInviteId, ztClaimHash, Date.now() + 3600_000, Date.now());

  // Phase 1a: Disposable unauthenticated browser previews/claims without acking -> gets `br_...`
  const ghostBrDev = genEd25519Device();
  const ghostBrDevId = 'dev_ghost_inapp_br_1';
  const ghostBrSig = signEd25519(
    ghostBrDev.privKey,
    `TP_ENC_BIND\n${ghostBrDevId}\n${ghostBrDev.encPubB64u}\n${ghostBrDev.pubB64u}`
  );
  const ghostClaimRes = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invite_id: ztInviteId,
        claim_token_b64u: ztClaimB64u,
        device_id: ghostBrDevId,
        device_pubkey_b64u: ghostBrDev.pubB64u,
        enc_pub_key: ghostBrDev.encPubB64u,
        enc_key_sig_b64u: ghostBrSig,
        device_name: 'InApp Preview',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(ghostClaimRes.status, 200);
  const ghostClaimJson = (await ghostClaimRes.json()) as any;
  const ghostBrUh = String(ghostClaimJson.user_hash);
  assert.ok(ghostBrUh.startsWith('br_'), 'Unauthenticated browser Phase-1 lock derives br_... hash');

  // Simulate 90s lock expiry without welcome/ack, then real user claims in Telegram Mini-App (`X-Telegram-Init-Data`)
  sqlite
    .prepare("UPDATE welcome_envelopes SET claim_lock_until_ms = ? WHERE invite_id = ?")
    .run(Date.now() - 1000, ztInviteId);

  const realTmaDev = genEd25519Device();
  const realTmaDevId = 'dev_real_tma_after_ghost';
  const realTmaSig = signEd25519(
    realTmaDev.privKey,
    `TP_ENC_BIND\n${realTmaDevId}\n${realTmaDev.encPubB64u}\n${realTmaDev.pubB64u}`
  );
  const realTmaClaimRes = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Init-Data': ztInitData,
      },
      body: JSON.stringify({
        invite_id: ztInviteId,
        claim_token_b64u: ztClaimB64u,
        device_id: realTmaDevId,
        device_pubkey_b64u: realTmaDev.pubB64u,
        enc_pub_key: realTmaDev.encPubB64u,
        enc_key_sig_b64u: realTmaSig,
        device_name: 'Oma Telegram MiniApp',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(realTmaClaimRes.status, 200, 'TMA claim after expired Phase-1 browser lock must succeed');
  const realTmaClaimJson = (await realTmaClaimRes.json()) as any;
  const realTmaUh = String(realTmaClaimJson.user_hash);
  const realTmaTok = String(realTmaClaimJson.session_token);
  assert.ok(!realTmaUh.startsWith('br_'), 'TMA claim must bind to real Telegram user_hash, not stale br_...');
  const ghostDevLeft = sqlite
    .prepare('SELECT COUNT(1) AS cnt FROM user_devices WHERE device_id = ?')
    .get(ghostBrDevId) as { cnt: number };
  assert.equal(ghostDevLeft.cnt, 0, 'Phantom unacked Phase-1 browser device must be purged');

  // Club Card first-use Zero-Trust rebind (primary + _fb sibling) + permanent owner lock
  const ccPlaceholderUh = 'br_112233445566778899aabbcc';
  const ccPrimRaw = new Uint8Array(crypto.randomBytes(32));
  const ccPrimB64u = bytesToBase64Url(ccPrimRaw);
  const ccPrimHash = bytesToBase64Url(new Uint8Array(crypto.createHash('sha256').update(ccPrimRaw).digest()));
  const ccFbRaw = new Uint8Array(crypto.randomBytes(32));
  const ccFbB64u = bytesToBase64Url(ccFbRaw);
  const ccFbHash = bytesToBase64Url(new Uint8Array(crypto.createHash('sha256').update(ccFbRaw).digest()));
  sqlite
    .prepare("INSERT INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)")
    .run(ccPlaceholderUh, Date.now(), Date.now());
  sqlite
    .prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms) VALUES (?, ?, ?, 'dummy_cc_env', 'leaf', 0, 'active', ?, 0)"
    )
    .run('cc_oma_card01', ccPlaceholderUh, ccPrimHash, Date.now());
  sqlite
    .prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms) VALUES (?, ?, ?, 'dummy_cc_fb_env', 'leaf', 0, 'active', ?, 0)"
    )
    .run('cc_oma_card01_fb', ccPlaceholderUh, ccFbHash, Date.now());

  const ccDev1 = genEd25519Device();
  const ccDev1Id = 'dev_cc_tma_scan_1';
  const ccDev1Sig = signEd25519(
    ccDev1.privKey,
    `TP_ENC_BIND\n${ccDev1Id}\n${ccDev1.encPubB64u}\n${ccDev1.pubB64u}`
  );
  const ccClaim1Res = await worker.fetch(
    new Request('https://tp.example/api/v1/club-card/claim', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${realTmaTok}`,
      },
      body: JSON.stringify({
        card_id: 'cc_oma_card01',
        claim_token_b64u: ccPrimB64u,
        device_id: ccDev1Id,
        device_pubkey_b64u: ccDev1.pubB64u,
        enc_pub_key: ccDev1.encPubB64u,
        enc_key_sig_b64u: ccDev1Sig,
        device_name: 'Oma Handy',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(ccClaim1Res.status, 200, 'First-use Club Card claim with authenticated session must succeed');
  const ccClaim1Json = (await ccClaim1Res.json()) as any;
  assert.equal(ccClaim1Json.user_hash, realTmaUh, 'Unbound Club Card must bind to real authenticated user_hash on first scan');

  // 2nd scan using the fallback 16-char card (`cc_oma_card01_fb`) WITHOUT auth headers (e.g. tablet browser) must join the SAME realTmaUh!
  const ccDev2 = genEd25519Device();
  const ccDev2Id = 'dev_cc_tablet_unauth_2';
  const ccDev2Sig = signEd25519(
    ccDev2.privKey,
    `TP_ENC_BIND\n${ccDev2Id}\n${ccDev2.encPubB64u}\n${ccDev2.pubB64u}`
  );
  const ccClaim2Res = await worker.fetch(
    new Request('https://tp.example/api/v1/club-card/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        card_id: 'cc_oma_card01_fb',
        claim_token_b64u: ccFbB64u,
        device_id: ccDev2Id,
        device_pubkey_b64u: ccDev2.pubB64u,
        enc_pub_key: ccDev2.encPubB64u,
        enc_key_sig_b64u: ccDev2Sig,
        device_name: 'Oma iPad Safari',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(ccClaim2Res.status, 200, 'Fallback Club Card claim from unauthenticated 2nd device must succeed');
  const ccClaim2Json = (await ccClaim2Res.json()) as any;
  assert.equal(ccClaim2Json.user_hash, realTmaUh, 'Sibling _fb Club Card must resolve to the exact same bound account');

  // Stranger logged into a DIFFERENT account (`tgAdminSessionTok`) must NOT be able to rebind an already-bound Club Card
  const ccStrangerDev = genEd25519Device();
  const ccStrangerDevId = 'dev_cc_stranger_3';
  const ccStrangerSig = signEd25519(
    ccStrangerDev.privKey,
    `TP_ENC_BIND\n${ccStrangerDevId}\n${ccStrangerDev.encPubB64u}\n${ccStrangerDev.pubB64u}`
  );
  const ccStrangerRes = await worker.fetch(
    new Request('https://tp.example/api/v1/club-card/claim', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tgAdminSessionTok}`,
      },
      body: JSON.stringify({
        card_id: 'cc_oma_card01',
        claim_token_b64u: ccPrimB64u,
        device_id: ccStrangerDevId,
        device_pubkey_b64u: ccStrangerDev.pubB64u,
        enc_pub_key: ccStrangerDev.encPubB64u,
        enc_key_sig_b64u: ccStrangerSig,
        device_name: 'Foreign Session Browser',
        platform: 'web',
      }),
    }),
    env,
    ctx
  );
  assert.equal(ccStrangerRes.status, 200);
  const ccStrangerJson = (await ccStrangerRes.json()) as any;
  assert.equal(ccStrangerJson.user_hash, realTmaUh, 'Already-bound Club Card must never rebind to a foreign caller session');
  console.log('[PASS] 24. Zero-Trust account binding (expired Phase-1 br_ recovery, Club Card atomic pair rebind & hijack lock, direct-tsx fast-path) verified');

  // 25. Crypto & Keyring 6-Fix Security Audit Regressions (account-switch isolation, tp_rec_b preservation, strict verifyDeviceEncKeyBind, Leaf-0x01 isolation, 2-vault sync 4xx-only rollback, all-zero rejection & keyringMap.destroy)
  {
    // 25a. verifyDeviceEncKeyBind must reject Ed25519==X25519 reuse and small-order/all-zero X25519 keys (no ed25519Verify fallback)
    const edKp = generateEd25519Keypair();
    const xKp = generateX25519Keypair();
    const goodSig = signDeviceEncKeyBind(edKp.privateKeyBytes, 'dev_audit_bind_1', xKp.publicKeyB64u);
    assert.equal(verifyDeviceEncKeyBind(edKp.publicKeyB64u, 'dev_audit_bind_1', xKp.publicKeyB64u, goodSig), true);
    const sameKeySig = signDeviceEncKeyBind(edKp.privateKeyBytes, 'dev_audit_bind_2', edKp.publicKeyB64u);
    assert.equal(
      verifyDeviceEncKeyBind(edKp.publicKeyB64u, 'dev_audit_bind_2', edKp.publicKeyB64u, sameKeySig),
      false,
      'verifyDeviceEncKeyBind must reject Ed25519==X25519 key reuse'
    );
    const zeroPub = bytesToBase64Url(new Uint8Array(32));
    const zeroSig = signDeviceEncKeyBind(edKp.privateKeyBytes, 'dev_audit_bind_3', zeroPub);
    assert.equal(
      verifyDeviceEncKeyBind(edKp.publicKeyB64u, 'dev_audit_bind_3', zeroPub, zeroSig),
      false,
      'verifyDeviceEncKeyBind must reject all-zero X25519 key'
    );

    const prevLs = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevFetchAudit = globalThis.fetch;
    const memMap = new Map<string, string>();
    const memStorage: Storage = {
      get length() {
        return memMap.size;
      },
      clear() {
        memMap.clear();
      },
      getItem(k: string) {
        return memMap.has(k) ? memMap.get(k)! : null;
      },
      key(i: number) {
        return Array.from(memMap.keys())[i] ?? null;
      },
      removeItem(k: string) {
        memMap.delete(k);
      },
      setItem(k: string, v: string) {
        memMap.set(k, String(v));
      },
    };

    try {
      (globalThis as unknown as { localStorage: Storage }).localStorage = memStorage;
      const cloudStore = new Map<string, string>();
      const secStore = new Map<string, string>();
      const devStore = new Map<string, string>();
      (globalThis as Record<string, unknown>).window = {
        location: { origin: 'https://tp.example', hash: '', pathname: '/app', search: '' },
        dispatchEvent: () => true,
        Telegram: {
          WebApp: {
            version: '9.0',
            isVersionAtLeast: () => true,
            SecureStorage: {
              getItem: (k: string, cb: (err: unknown, val?: string | null) => void) =>
                cb(null, secStore.has(k) ? secStore.get(k)! : null),
              setItem: (k: string, v: string, cb?: (err: unknown, stored?: boolean) => void) => {
                secStore.set(k, v);
                cb?.(null, true);
              },
              removeItem: (k: string, cb?: (err: unknown, removed?: boolean) => void) => {
                secStore.delete(k);
                cb?.(null, true);
              },
            },
            DeviceStorage: {
              getItem: (k: string, cb: (err: unknown, val?: string | null) => void) =>
                cb(null, devStore.has(k) ? devStore.get(k)! : null),
              setItem: (k: string, v: string, cb?: (err: unknown, stored?: boolean) => void) => {
                devStore.set(k, v);
                cb?.(null, true);
              },
              removeItem: (k: string, cb?: (err: unknown, removed?: boolean) => void) => {
                devStore.delete(k);
                cb?.(null, true);
              },
            },
            CloudStorage: {
              getItem: (k: string, cb: (err: unknown, val?: string) => void) => cb(null, cloudStore.get(k) || ''),
              setItem: (k: string, v: string, cb?: (err: unknown, stored?: boolean) => void) => {
                cloudStore.set(k, v);
                cb?.(null, true);
              },
              removeItem: (k: string, cb?: (err: unknown, removed?: boolean) => void) => {
                cloudStore.delete(k);
                cb?.(null, true);
              },
            },
          },
        },
      };

      // 25b. loadFromHardwareStorage rejects all-zero persisted secrets while loading valid ones
      const validV2Key = new Uint8Array(crypto.randomBytes(32));
      secStore.set(
        'tp_keyring',
        JSON.stringify({
          '1': bytesToBase64Url(new Uint8Array(32)),
          '2': bytesToBase64Url(validV2Key),
        })
      );
      secStore.set('tp_user_key', bytesToBase64Url(new Uint8Array(32)));
      secStore.set('tp_device_psk', bytesToBase64Url(new Uint8Array(32)));
      secStore.set('tp_user_psk', bytesToBase64Url(new Uint8Array(32)));
      const krZeroLoad = new TelePortClientKeyring();
      await krZeroLoad.init();
      assert.equal(krZeroLoad.hasLiveAppKey(1), false, 'loadFromHardwareStorage must reject all-zero liveAppKey v1');
      assert.equal(krZeroLoad.hasLiveAppKey(2), true, 'loadFromHardwareStorage must still load valid non-zero liveAppKey v2');
      assert.equal(krZeroLoad.hasUserPrivateKey(), false, 'loadFromHardwareStorage must reject all-zero userPrivateKey');
      assert.equal(krZeroLoad.getUserPsk(), null, 'loadFromHardwareStorage must reject all-zero userPsk');
      assert.equal(
        (krZeroLoad as unknown as { devicePsk: Uint8Array | null }).devicePsk,
        null,
        'loadFromHardwareStorage must reject all-zero devicePsk'
      );

      // 25c. unwrapReceivedEnvelopes rejects all-zero wrapped app key
      secStore.clear();
      devStore.clear();
      const krUnwrap = new TelePortClientKeyring();
      await krUnwrap.init();
      const unwrapDev = await krUnwrap.ensureDeviceKeypair();
      const unwrapPsk = new Uint8Array(crypto.randomBytes(32));
      (krUnwrap as unknown as { meta: { user_hash: string }; devicePsk: Uint8Array }).meta.user_hash = 'uh_unwrap_zero';
      (krUnwrap as unknown as { devicePsk: Uint8Array }).devicePsk = unwrapPsk;
      const zeroAppEnv = await wrapKeyEnvelopeV2({
        plaintextKeyBytes: new Uint8Array(32),
        recipientEncPubB64u: unwrapDev.x25519_pub_b64u,
        activePsk32: unwrapPsk,
        userHash: 'uh_unwrap_zero',
        deviceId: unwrapDev.device_id,
        keySlot: '1',
      });
      const unwrapRes = await (
        krUnwrap as unknown as {
          unwrapReceivedEnvelopes: (
            u?: string,
            e?: Array<{ key_version: number; wrapped_app_key_b64u: string }>
          ) => Promise<{ errors: number; appKeysUnwrapped: number }>;
        }
      ).unwrapReceivedEnvelopes(undefined, [{ key_version: 1, wrapped_app_key_b64u: zeroAppEnv }]);
      assert.equal(unwrapRes.appKeysUnwrapped, 0, 'unwrapReceivedEnvelopes must reject all-zero app key');
      assert.equal(unwrapRes.errors, 1);
      assert.equal(krUnwrap.hasLiveAppKey(1), false);

      // 25d. Account-switch isolation in refreshSelfEnvelopes + tp_rec_b preservation on handleDeviceRevoked & network error in 2-vault sync
      secStore.clear();
      devStore.clear();
      const krSwitch = new TelePortClientKeyring();
      await krSwitch.init();
      await krSwitch.ensureDeviceKeypair();
      krSwitch.setMonotonicLiveAppKey(3, new Uint8Array(crypto.randomBytes(32)));
      (krSwitch as unknown as { userPrivateKey: Uint8Array; userPsk: Uint8Array; devicePsk: Uint8Array }).userPrivateKey =
        new Uint8Array(crypto.randomBytes(32));
      (krSwitch as unknown as { userPsk: Uint8Array }).userPsk = new Uint8Array(crypto.randomBytes(32));
      (krSwitch as unknown as { devicePsk: Uint8Array }).devicePsk = new Uint8Array(crypto.randomBytes(32));
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.user_hash = 'uh_acct_old';
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.role = 'admin';
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.is_vip = true;
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.db_epoch_id = 'ep_old';
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.r2_snapshot_public_url = 'https://old.r2.dev';
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.admin_escrow_x25519_pubkey = xKp.publicKeyB64u;
      (krSwitch as unknown as { meta: Record<string, unknown> }).meta.pinned_admin_ed25519_pubkey = edKp.publicKeyB64u;
      await krSwitch.persistToHardwareStorage();
      assert.ok(secStore.has('tp_keyring') && secStore.has('tp_user_key') && secStore.has('tp_device_psk') && secStore.has('tp_user_psk'));

      // Network error during 2-vault sync must NOT roll back newly written tp_rec_b
      const oldPartB = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
      cloudStore.set(TP_TG_RECOVERY_PART_B_SLOT, oldPartB);
      globalThis.fetch = (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch;
      const netSyncOk = await krSwitch.syncTelegramTwoVaultRecoveryIfPossible();
      assert.equal(netSyncOk, false);
      const afterNetPartB = cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT);
      assert.ok(afterNetPartB && afterNetPartB !== oldPartB, 'Network drop during 2-vault sync must keep new tp_rec_b');

      // refreshSelfEnvelopes switching to uh_acct_new must isolate all Account Old keys/metadata & remove SecureStorage slots
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            user_hash: 'uh_acct_new',
            is_vip: false,
            device_tier: 'leaf',
            current_key_version: 1,
            envelopes: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      await krSwitch.refreshSelfEnvelopes({ force: true });
      assert.equal(krSwitch.getMeta().user_hash, 'uh_acct_new');
      assert.equal(krSwitch.getMeta().role, 'member');
      assert.equal(krSwitch.getMeta().is_vip, false);
      assert.equal(krSwitch.getMeta().db_epoch_id, '');
      assert.equal(krSwitch.getMeta().r2_snapshot_public_url, undefined);
      assert.equal(krSwitch.getMeta().admin_escrow_x25519_pubkey, undefined);
      assert.equal(krSwitch.hasLiveAppKey(), false);
      assert.equal(krSwitch.hasUserPrivateKey(), false);
      assert.equal(krSwitch.getUserPsk(), null);
      assert.equal((krSwitch as unknown as { devicePsk: Uint8Array | null }).devicePsk, null);
      assert.equal(secStore.has('tp_user_key'), false, 'Account switch must delete tp_user_key from SecureStorage');
      assert.equal(secStore.has('tp_device_psk'), false, 'Account switch must delete tp_device_psk from SecureStorage');
      assert.equal(secStore.has('tp_user_psk'), false, 'Account switch must delete tp_user_psk from SecureStorage');

      // handleDeviceRevoked must NOT wipe account-wide tp_rec_b
      await krSwitch.handleDeviceRevoked('audit_revoke');
      assert.equal(cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT), afterNetPartB, 'handleDeviceRevoked must not delete tp_rec_b');

      // Static verification of keyringMap?.destroy() in R2 sync finally block & removal of ed25519Verify fallback
      const cryptoSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'crypto', 'teleport-crypto.ts'), 'utf8');
      const verifyBindFn = cryptoSrc.slice(
        cryptoSrc.indexOf('export function verifyDeviceEncKeyBind('),
        cryptoSrc.indexOf('export function buildDeviceChallengeString(')
      );
      assert.ok(
        verifyBindFn.includes('verifyDeviceEncKeyBindSig(') && !verifyBindFn.includes('ed25519Verify('),
        'verifyDeviceEncKeyBind must exclusively delegate to verifyDeviceEncKeyBindSig without ed25519Verify fallback'
      );
      const syncSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'catalog', 'teleport-catalog-sync.ts'), 'utf8');
      assert.ok(syncSrc.includes('keyringMap?.destroy()'), 'R2 snapshot sync must call keyringMap?.destroy() in finally');
    } finally {
      globalThis.fetch = prevFetchAudit;
      if (prevLs !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevLs;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
      if (prevWin !== undefined) {
        (globalThis as Record<string, unknown>).window = prevWin;
      } else {
        delete (globalThis as Record<string, unknown>).window;
      }
    }
  }
  console.log('[PASS] 25. Crypto & Keyring 6-fix security hardening (account switch, tp_rec_b, strict bind, Leaf-0x01, 2-vault sync, zero-key/destroy hygiene) verified');

  // 26. Setup Studio & Admin-CLI 4-fix security hardening (Flatpak envfile isolation, PSK reuse, rotate-keyring-epoch guard, D1 meta align)
  {
    // 26a. helpers_core.py: secrets passed via 0600 temp envfile, never flatpak-spawn --env=KEY=VAL, cleaned up in finally
    const studioAppDir = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app');
    const pyFlatpakEnvCheck = `
import json, os, stat, subprocess, sys
sys.path.insert(0, sys.argv[1])
import studio_modules.helpers_core as hc

hc.IN_FLATPAK = True
secrets_env = {
    "TP_VAULT_PASSPHRASE": "p@ss'with$quote&space",
    "TP_SETUP_BOT_TOKEN": "123456789:TEST_SECRET_TOKEN_VALUE",
    "TG_API_HASH": "0123456789abcdef0123456789abcdef",
    "HEALTH_SECRET": "health_super_secret_val",
}

# 1. Verify no --env= or secret leaks on CLI, 0600 permissions, real /bin/sh wrapper delivery + self-unlink
env_file_seen = None
with hc.host_command_context(["python3", "-c", "import json, os; print(json.dumps({k: os.environ.get(k) for k in ['TP_VAULT_PASSPHRASE','TP_SETUP_BOT_TOKEN','TG_API_HASH','HEALTH_SECRET']}))"], "/tmp", secrets_env) as cmd:
    assert cmd[0] == "flatpak-spawn"
    assert not any(a.startswith("--env=") for a in cmd), f"Found forbidden --env= in cmd: {cmd}"
    joined = "\\n".join(cmd)
    for k, v in secrets_env.items():
        assert v not in joined, f"Secret value for {k} leaked into flatpak-spawn cmdline!"
    sep_idx = cmd.index("--")
    sh_cmd = cmd[sep_idx + 1:]
    assert sh_cmd[0] == "/bin/sh" and sh_cmd[1] == "-c"
    env_file_seen = sh_cmd[4]
    assert os.path.isfile(env_file_seen), "Temp envfile must exist inside context"
    assert stat.S_IMODE(os.stat(env_file_seen).st_mode) == 0o600, "Temp envfile must be chmod 0600"
    assert stat.S_IMODE(os.stat(os.path.dirname(env_file_seen)).st_mode) == 0o700, "Temp env dir must be chmod 0700"
    out = subprocess.check_output(sh_cmd, text=True)
    got = json.loads(out)
    assert got == secrets_env, f"Env mismatch: {got} != {secrets_env}"
    assert not os.path.exists(env_file_seen), "Wrapper must unlink envfile before exec"

# 2. Verify finally cleanup deletes envfile even when command is never executed / raises
env_file_err = None
try:
    with hc.host_command_context(["echo", "hi"], "/tmp", {"HEALTH_SECRET": "never_exec_secret"}) as cmd2:
        env_file_err = cmd2[cmd2.index("--") + 5]
        assert os.path.isfile(env_file_err)
        raise RuntimeError("boom")
except RuntimeError:
    pass
assert env_file_err and not os.path.exists(env_file_err), "host_command_context must delete temp envfile in finally on exception"

# 3. Verify invalid env key names are rejected
rejected = False
try:
    hc._create_secret_env_file({"BAD;INJECT": "val"})
except ValueError:
    rejected = True
assert rejected, "Invalid env variable name must be rejected"
`;
    execFileSync('python3', ['-c', pyFlatpakEnvCheck, studioAppDir], { stdio: 'pipe' });
    const helpersCoreSrc = fs.readFileSync(path.join(studioAppDir, 'studio_modules', 'helpers_core.py'), 'utf8');
    assert.equal(helpersCoreSrc.includes('--env='), false, 'helpers_core.py must never build --env=KEY=VALUE arguments');
    const shellAmpelSrc = fs.readFileSync(path.join(studioAppDir, 'studio_modules', 'mixin_shell_ampel.py'), 'utf8');
    const adminCockpitSrc = fs.readFileSync(path.join(studioAppDir, 'studio_modules', 'mixin_admin_cockpit.py'), 'utf8');
    assert.ok(shellAmpelSrc.includes('with host_command_context('), '_exec_sync_host must use host_command_context');
    assert.ok(adminCockpitSrc.includes('with host_command_context('), '_exec_quiet_host must use host_command_context');

    // 26b. admin-ops.ts: create-vip-invite & create-club-card reuse existing user_psk for trusted tier instead of overwriting
    const tmpVault26 = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit26-vault-'));
    try {
      const existingPskBytes = new Uint8Array(crypto.randomBytes(32));
      const existingPskB64u = bytesToBase64Url(existingPskBytes);
      saveUserPskStore(tmpVault26, {
        version: 1,
        users: {
          uh_existing_trusted: {
            user_psk_b64u: existingPskB64u,
            label: 'Existing VIP',
            bound_at: 1700000000000,
            source: 'live_pairing_trusted',
          },
        },
        pending_invites: {},
      });

      const resolvedExisting = resolveOrCreateTrustedUserPsk(tmpVault26, 'uh_existing_trusted');
      assert.equal(resolvedExisting.reused, true, 'Existing trusted user_hash must reuse stored user_psk');
      assert.equal(bytesToBase64Url(resolvedExisting.userPskBytes), existingPskB64u);

      const decoyPsk = new Uint8Array(crypto.randomBytes(32));
      const wroteExisting = persistTrustedUserPskIfAbsent(
        tmpVault26,
        'uh_existing_trusted',
        decoyPsk,
        'Overwritten Name',
        'vip_welcome_trusted'
      );
      assert.equal(wroteExisting, false, 'persistTrustedUserPskIfAbsent must not overwrite existing user_psk');
      const storeAfterExisting = loadUserPskStore(tmpVault26);
      assert.equal(storeAfterExisting.users.uh_existing_trusted.user_psk_b64u, existingPskB64u);
      assert.equal(storeAfterExisting.users.uh_existing_trusted.source, 'live_pairing_trusted');

      const resolvedNew = resolveOrCreateTrustedUserPsk(tmpVault26, 'uh_brand_new');
      assert.equal(resolvedNew.reused, false, 'New trusted user_hash must generate fresh 32-byte user_psk');
      assert.equal(resolvedNew.userPskBytes.byteLength, 32);
      const wroteNew = persistTrustedUserPskIfAbsent(
        tmpVault26,
        'uh_brand_new',
        resolvedNew.userPskBytes,
        'New VIP',
        'vip_club_card_trusted'
      );
      assert.equal(wroteNew, true);
      assert.equal(
        loadUserPskStore(tmpVault26).users.uh_brand_new.user_psk_b64u,
        bytesToBase64Url(resolvedNew.userPskBytes)
      );
    } finally {
      fs.rmSync(tmpVault26, { recursive: true, force: true });
    }

    // 26c. admin-ops.ts: rotate-keyring-epoch separates Leaf TVs from invalid Trusted devices and never auto-sets force: true
    const pskStore26 = {
      version: 1 as const,
      users: {
        uh_ok: { user_psk_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))), label: 'Ok', bound_at: now, source: 'test' },
        uh_bad_sig: { user_psk_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))), label: 'BadSig', bound_at: now, source: 'test' },
        uh_bad_mac: { user_psk_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))), label: 'BadMac', bound_at: now, source: 'test' },
      },
      pending_invites: {},
    };
    const mkDev = (overrides: Partial<VerifiedDirectoryDevice>): VerifiedDirectoryDevice => ({
      user_hash: 'uh_ok',
      role: 'member',
      status: 'active',
      device_id: 'dev_default',
      platform: 'web',
      device_tier: 'trusted',
      device_name: 'Test Dev',
      device_pubkey_b64u: 'A'.repeat(43),
      enc_pub_key: 'B'.repeat(43),
      enc_key_sig_b64u: 'C'.repeat(86),
      last_seen_at: now,
      created_at: now,
      enc_sig_valid: true,
      reg_mac_present: false,
      reg_mac_verified: false,
      has_user_psk: true,
      ready_for_key_grant: true,
      verification_issue: '',
      ...overrides,
    });
    const mixedDevices: VerifiedDirectoryDevice[] = [
      mkDev({ device_id: 'dev_trusted_ok', user_hash: 'uh_ok', platform: 'web', device_tier: 'trusted' }),
      mkDev({ device_id: 'dev_fire_tv_leaf', user_hash: 'uh_ok', platform: 'android_tv', device_tier: 'leaf' }),
      mkDev({ device_id: 'dev_web_leaf', user_hash: 'uh_ok', platform: 'web', device_tier: 'leaf' }),
      mkDev({ device_id: 'dev_trusted_badsig', user_hash: 'uh_bad_sig', platform: 'android_mobile', device_tier: 'trusted', enc_sig_valid: false }),
      mkDev({ device_id: 'dev_trusted_nopsk', user_hash: 'uh_no_psk', platform: 'web', device_tier: 'trusted', has_user_psk: false }),
      mkDev({ device_id: 'dev_trusted_badmac', user_hash: 'uh_bad_mac', platform: 'web', device_tier: 'trusted', reg_mac_present: true, reg_mac_verified: false }),
    ];

    const planNoForce = planKeyringEpochRotation({
      devices: mixedDevices,
      pskStore: pskStore26,
      forceFlag: false,
      nextKeyVersion: 3,
    });
    assert.equal(planNoForce.commitForce, false, 'rotate-keyring-epoch must NEVER auto-enable force: true');
    assert.deepEqual(
      planNoForce.eligibleTrustedDevices.map((d) => d.device_id),
      ['dev_trusted_ok'],
      'Only valid non-leaf trusted devices should receive staged envelopes'
    );
    assert.deepEqual(
      planNoForce.leafDevicesNeedingRepair.map((d) => d.device_id),
      ['dev_fire_tv_leaf', 'dev_web_leaf'],
      'Leaf devices must be tracked separately from invalid trusted devices'
    );
    assert.deepEqual(
      planNoForce.invalidTrustedDevices.map((d) => `${d.device_id}:${d.reason}`),
      [
        'dev_trusted_badsig:INVALID_TP_ENC_BIND_SIG',
        'dev_trusted_nopsk:MISSING_USER_PSK',
        'dev_trusted_badmac:REG_MAC_MISMATCH',
      ]
    );
    assert.ok(
      planNoForce.warnings.some((w) => w.includes('dev_fire_tv_leaf') && w.includes('neu gekoppelt')),
      'Rotation plan must warn explicitly when Leaf TVs require re-pairing'
    );

    const planLeafOnlyNoForce = planKeyringEpochRotation({
      devices: [mkDev({ device_id: 'tv_only_1', platform: 'android_tv' })],
      pskStore: pskStore26,
      forceFlag: false,
      nextKeyVersion: 2,
    });
    assert.equal(planLeafOnlyNoForce.commitForce, false, 'Leaf-TV-only directory must not auto-set force: true');

    const planEmptyNoForce = planKeyringEpochRotation({
      devices: [],
      pskStore: pskStore26,
      forceFlag: false,
      nextKeyVersion: 2,
    });
    assert.equal(planEmptyNoForce.commitForce, false, 'Empty directory must not auto-set force: true');

    const planExplicitForce = planKeyringEpochRotation({
      devices: mixedDevices,
      pskStore: pskStore26,
      forceFlag: true,
      nextKeyVersion: 3,
    });
    assert.equal(planExplicitForce.commitForce, true, 'Explicit --force must set commitForce = true');

    const adminOpsSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'), 'utf8');
    assert.ok(
      adminOpsSrc.includes('resolveOrCreateTrustedUserPsk(vaultDir, resolvedTargetUh)') &&
        adminOpsSrc.includes('resolveOrCreateTrustedUserPsk(vaultDir, resolvedUh)'),
      'Both create-vip-invite and create-club-card must reuse existing trusted user_psk'
    );
    assert.ok(
      adminOpsSrc.includes('INCOMPLETE_TRUSTED_ENVELOPES') &&
        adminOpsSrc.includes('force: plan.commitForce') &&
        !adminOpsSrc.includes('force: forceFlag || leafWithoutPsk.length > 0'),
      'rotate-keyring-epoch must guard missing trusted envelopes unless --force and never auto-set force: true'
    );

    // 26d. mixin_import_r2.py: _align_empty_d1_meta_to_snap_rev uses min_write_key_version, valid db_epoch_id, and checks _exec_quiet_host rc
    const importR2Src = fs.readFileSync(path.join(studioAppDir, 'studio_modules', 'mixin_import_r2.py'), 'utf8');
    assert.equal(
      importR2Src.includes('min_supported_key_version'),
      false,
      'mixin_import_r2.py must not reference non-existent column min_supported_key_version'
    );
    assert.ok(
      importR2Src.includes('INSERT INTO system_meta (id, db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version, updated_at)'),
      '_align_empty_d1_meta_to_snap_rev must insert db_epoch_id and min_write_key_version'
    );
    assert.ok(
      importR2Src.includes('rc_m, out_m = self._exec_quiet_host(') && importR2Src.includes('if rc_m != 0:'),
      '_align_empty_d1_meta_to_snap_rev must evaluate return code from _exec_quiet_host'
    );

    // Execute the exact SQL against an isolated SQLite DB matching D1 system_meta schema
    const metaTestDb = new DatabaseSync(':memory:');
    metaTestDb.exec(
      "CREATE TABLE system_meta (id INTEGER PRIMARY KEY CHECK (id = 1),schema_version INTEGER NOT NULL DEFAULT 1,db_epoch_id TEXT NOT NULL,current_key_version INTEGER NOT NULL DEFAULT 1,min_write_key_version INTEGER NOT NULL DEFAULT 1,catalog_revision_id INTEGER NOT NULL DEFAULT 0,min_supported_app_version TEXT NOT NULL DEFAULT '1.0.0',client_api_version INTEGER NOT NULL DEFAULT 1,ingest_pub_key TEXT NOT NULL DEFAULT '',beacon_chat_id TEXT NOT NULL DEFAULT '',last_cleanup_at INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL)"
    );
    const alignSql =
      "INSERT INTO system_meta (id, db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version, updated_at) " +
      "VALUES (1, 'ep_2026_12_26_a1b2c3', 1, 1, 1, (CAST(strftime('%s','now') AS INTEGER) * 1000)) " +
      "ON CONFLICT(id) DO UPDATE SET " +
      "catalog_revision_id = MAX(catalog_revision_id, 1), " +
      "db_epoch_id = CASE WHEN TRIM(COALESCE(db_epoch_id, '')) = '' THEN excluded.db_epoch_id ELSE db_epoch_id END, " +
      "updated_at = excluded.updated_at";
    metaTestDb.exec(alignSql);
    const insertedMeta = metaTestDb
      .prepare('SELECT db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version FROM system_meta WHERE id = 1')
      .get() as { db_epoch_id: string; catalog_revision_id: number; current_key_version: number; min_write_key_version: number };
    assert.equal(insertedMeta.db_epoch_id, 'ep_2026_12_26_a1b2c3');
    assert.equal(insertedMeta.catalog_revision_id, 1);
    assert.equal(insertedMeta.min_write_key_version, 1);

    // Conflict update must preserve non-empty db_epoch_id and bump catalog_revision_id=0 -> 1
    metaTestDb.prepare('UPDATE system_meta SET catalog_revision_id = 0 WHERE id = 1').run();
    const alignSql2 = alignSql.replace('ep_2026_12_26_a1b2c3', 'ep_2026_12_26_ffffff');
    metaTestDb.exec(alignSql2);
    const updatedMeta = metaTestDb
      .prepare('SELECT db_epoch_id, catalog_revision_id FROM system_meta WHERE id = 1')
      .get() as { db_epoch_id: string; catalog_revision_id: number };
    assert.equal(updatedMeta.db_epoch_id, 'ep_2026_12_26_a1b2c3', 'ON CONFLICT must preserve existing non-empty db_epoch_id');
    assert.equal(updatedMeta.catalog_revision_id, 1, 'ON CONFLICT must bump empty catalog_revision_id to 1');
  }
  console.log('[PASS] 26. Setup Studio & Admin-CLI 4-fix hardening (0600 envfile, trusted PSK reuse, strict rotation force guard, D1 meta align) verified');

  // 27. Service Worker stream-secret zeroize on reset (TP_CLEAR_ALL_STREAMS / TP_CLEAR_UI_CACHE) + Android Keystore, Crypto & LAN P2P hardening
  {
    // 27a. Execute public/sw.js in an isolated VM context and verify stream secrets + active handles are wiped on reset
    const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public', 'sw.js'), 'utf8');
    const swListeners: Record<string, Array<(ev: any) => void>> = {};
    const fakeCacheKeys = new Set<string>(['tp-ui-v1', 'tp-img-v1']);
    const swSandbox: Record<string, any> = {
      console,
      URL,
      Map,
      Set,
      Uint8Array,
      TextEncoder,
      TextDecoder,
      Headers,
      Request,
      Response,
      ReadableStream,
      MessageChannel,
      atob,
      btoa,
      setTimeout,
      clearTimeout,
      crypto: webcrypto,
      location: new URL('https://tp.example/sw.js'),
      caches: {
        keys: async () => Array.from(fakeCacheKeys),
        delete: async (k: string) => fakeCacheKeys.delete(k),
        open: async () => ({
          match: async () => undefined,
          put: async () => undefined,
          keys: async () => [],
          delete: async () => false,
        }),
      },
      clients: {
        claim: async () => undefined,
        get: async () => null,
        matchAll: async () => [],
      },
      skipWaiting: async () => undefined,
      addEventListener(type: string, fn: (ev: any) => void) {
        if (!swListeners[type]) swListeners[type] = [];
        swListeners[type].push(fn);
      },
    };
    swSandbox.self = swSandbox;
    const swCtx = vm.createContext(swSandbox);
    vm.runInContext(
      `${swSrc}\n;globalThis.__swTestInspect = () => ({ metaMap: _streamMetaMap, activeMap: _activeStreamHandlesByStreamId, registerHandle: registerActiveStreamHandle });`,
      swCtx
    );
    const swInspect = swSandbox.__swTestInspect() as {
      metaMap: Map<string, any>;
      activeMap: Map<string, Set<any>>;
      registerHandle: (streamId: string, handle: { abortAndClose: () => void }) => void;
    };
    const dispatchSwMessage = async (data: Record<string, unknown>) => {
      let reply: any = null;
      const waitPromises: Promise<unknown>[] = [];
      const event = {
        data,
        source: { id: 'client_tab_1' },
        ports: [{ postMessage: (msg: any) => { reply = msg; } }],
        waitUntil: (p: Promise<unknown>) => { waitPromises.push(Promise.resolve(p)); },
      };
      for (const fn of swListeners.message || []) {
        fn(event);
      }
      await Promise.all(waitPromises);
      return reply;
    };

    const keyB64u = bytesToBase64Url(new Uint8Array(32).fill(0x5a));
    const ivB64u = bytesToBase64Url(new Uint8Array(16).fill(0x3c));
    const reg1 = await dispatchSwMessage({
      type: 'TP_REGISTER_STREAM',
      streamId: 'src_sw_wipe_1',
      source: {
        stream_enc: 'aes-256-ctr',
        stream_key: keyB64u,
        stream_iv: ivB64u,
        total_size: 4096,
        chunks: [{ index: 0, offset: 0, size: 4096, message_id: 101 }],
      },
    });
    const reg2 = await dispatchSwMessage({
      type: 'TP_REGISTER_STREAM',
      streamId: 'src_sw_wipe_2',
      source: {
        stream_enc: 'aes-256-ctr',
        stream_key: keyB64u,
        stream_iv: ivB64u,
        total_size: 8192,
        chunks: [{ index: 0, offset: 0, size: 8192, message_id: 102 }],
      },
    });
    assert.equal(reg1?.ok, true);
    assert.equal(reg2?.ok, true);
    assert.equal(swInspect.metaMap.size, 2);

    const meta1Ref = swInspect.metaMap.get('src_sw_wipe_1');
    const iv1Ref = meta1Ref._ivBytes as Uint8Array;
    assert.ok(iv1Ref instanceof Uint8Array && iv1Ref.some((b) => b !== 0));
    let abortedCount = 0;
    swInspect.registerHandle('src_sw_wipe_1', { abortAndClose: () => { abortedCount++; } });

    const clearAllReply = await dispatchSwMessage({ type: 'TP_CLEAR_ALL_STREAMS' });
    assert.equal(clearAllReply?.ok, true);
    assert.equal(clearAllReply?.cleared, 2);
    assert.equal(swInspect.metaMap.size, 0, 'TP_CLEAR_ALL_STREAMS must empty _streamMetaMap');
    assert.equal(swInspect.activeMap.size, 0, 'TP_CLEAR_ALL_STREAMS must clear active stream handles');
    assert.equal(abortedCount, 1, 'TP_CLEAR_ALL_STREAMS must abort active stream handles');
    assert.equal(meta1Ref.stream_key, null, 'stream_key must be nulled on wipe');
    assert.equal(meta1Ref.stream_iv, null, 'stream_iv must be nulled on wipe');
    assert.ok(iv1Ref.every((b) => b === 0), '_ivBytes must be zeroized in-place on wipe');

    // Re-register and verify TP_CLEAR_UI_CACHE wipes both caches AND stream secrets
    const reg3 = await dispatchSwMessage({
      type: 'TP_REGISTER_STREAM',
      streamId: 'src_sw_wipe_3',
      source: {
        stream_enc: 'aes-256-ctr',
        stream_key: keyB64u,
        stream_iv: ivB64u,
        total_size: 4096,
        chunks: [{ index: 0, offset: 0, size: 4096, message_id: 103 }],
      },
    });
    assert.equal(reg3?.ok, true);
    const meta3Ref = swInspect.metaMap.get('src_sw_wipe_3');
    const iv3Ref = meta3Ref._ivBytes as Uint8Array;
    swInspect.registerHandle('src_sw_wipe_3', { abortAndClose: () => { abortedCount++; } });

    const clearUiReply = await dispatchSwMessage({ type: 'TP_CLEAR_UI_CACHE' });
    assert.equal(clearUiReply?.ok, true);
    assert.equal(fakeCacheKeys.size, 0, 'TP_CLEAR_UI_CACHE must clear CacheStorage entries');
    assert.equal(swInspect.metaMap.size, 0, 'TP_CLEAR_UI_CACHE must also wipe _streamMetaMap');
    assert.equal(abortedCount, 2, 'TP_CLEAR_UI_CACHE must abort active streams');
    assert.equal(meta3Ref.stream_key, null);
    assert.ok(iv3Ref.every((b) => b === 0));

    // 27b. Android Keystore, Crypto & LAN P2P Server hardening invariants
    const androidMainDir = path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app');
    const androidTestDir = path.join(REPO_ROOT, 'android-app', 'app', 'src', 'test', 'java', 'com', 'teleport', 'app');
    const vaultKt = fs.readFileSync(path.join(androidMainDir, 'TeleportKeystoreVault.kt'), 'utf8');
    const cryptoKt = fs.readFileSync(path.join(androidMainDir, 'TeleportCrypto.kt'), 'utf8');
    const lanP2pKt = fs.readFileSync(path.join(androidMainDir, 'LanDirectP2pServer.kt'), 'utf8');

    assert.ok(
      vaultKt.includes('private fun isAllZeroBytes(') &&
        vaultKt.includes('private fun requireValidKey32(') &&
        vaultKt.includes('val isLeafTarget = isLeafTvDevice || validated.deviceTier == "leaf"') &&
        vaultKt.includes('val isLeafReparing = devicePsk != null && userPsk == null') &&
        vaultKt.includes('r2SnapshotPublicUrl = if (isSameUser) current.r2SnapshotPublicUrl else null') &&
        vaultKt.includes('adminEscrowX25519PubkeyB64u = if (isSameUser) current.adminEscrowX25519PubkeyB64u else null'),
      'TeleportKeystoreVault.kt must reject all-zero keys, clear PSKs on leaf downgrade/re-pairing, and isolate R2/escrow across account switches'
    );
    assert.ok(
      cryptoKt.includes('if (MessageDigest.isEqual(pub, encPub))') &&
        cryptoKt.includes('if (encOr == 0)'),
      'TeleportCrypto.verifyDeviceEncKeyBinding must reject Ed25519==X25519 key reuse and all-zero X25519 public keys'
    );
    assert.ok(
      !lanP2pKt.includes('newCachedThreadPool') &&
        lanP2pKt.includes('const val MAX_CONCURRENT_CLIENTS = 6') &&
        lanP2pKt.includes('const val MAX_SEEN_NONCES = 2048') &&
        lanP2pKt.includes('if (seenNonces.size >= MAX_SEEN_NONCES) return null') &&
        lanP2pKt.includes('seenNonces.clear()') &&
        (lanP2pKt.includes('isPrivateRfc1918Ipv4(remoteIp)') ||
          lanP2pKt.includes('isPrivateRfc1918Ipv4(remoteAddr.hostAddress.orEmpty())')),
      'LanDirectP2pServer.kt must bound concurrent clients and seenNonces, clear nonces on stop, and enforce private/loopback peers'
    );

    const vaultTestKt = fs.readFileSync(path.join(androidTestDir, 'TeleportKeystoreVaultTest.kt'), 'utf8');
    const cryptoTestKt = fs.readFileSync(path.join(androidTestDir, 'TeleportCryptoTest.kt'), 'utf8');
    const lanTestKt = fs.readFileSync(path.join(androidTestDir, 'OfflineVaultAndLanP2pTest.kt'), 'utf8');
    assert.ok(
      vaultTestKt.includes('fun testWelcomeAccountSwitchLeafDowngradeAndAllZeroKeyRejection()') &&
        cryptoTestKt.includes('reuseSigB64u') &&
        cryptoTestKt.includes('zeroEncPubB64u') &&
        lanTestKt.includes('LanDirectP2pServer.MAX_SEEN_NONCES'),
      'Android JVM unit tests must cover leaf downgrade, cross-account isolation, all-zero/key-reuse rejection, and LAN nonce cap'
    );
  }
  console.log('[PASS] 27. Service Worker stream-secret zeroize on reset & Android Keystore/Crypto/LAN-P2P hardening verified');

  // 28. Remote-D1 v2 migration fallback hardening (fail-closed None, *_v2 recovery, 0600 consolidated SQL, pre-DROP row verify, rc_m==0 verify)
  {
    const studioAppDir = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app');
    const setupActionsPath = path.join(studioAppDir, 'studio_modules', 'mixin_setup_actions.py');
    const mig0002Path = path.join(REPO_ROOT, 'migrations', '0002_schema_v2_slabs_pq.sql');
    const mig0002Sql = fs.readFileSync(mig0002Path, 'utf8');
    const mig0002NoComments = mig0002Sql.replace(/--[^\n]*/g, '');

    // 28a. migrations/0002_schema_v2_slabs_pq.sql must NEVER drop *_v2 staging tables or contain BEGIN/COMMIT
    assert.equal(
      /DROP\s+TABLE\s+IF\s+EXISTS\s+storage_channels_v2\b/i.test(mig0002NoComments),
      false,
      '0002_schema_v2_slabs_pq.sql must not blindly DROP TABLE IF EXISTS storage_channels_v2'
    );
    assert.equal(
      /DROP\s+TABLE\s+IF\s+EXISTS\s+active_delivery_chunks_v2\b/i.test(mig0002NoComments),
      false,
      '0002_schema_v2_slabs_pq.sql must not blindly DROP TABLE IF EXISTS active_delivery_chunks_v2'
    );
    assert.equal(
      /\bBEGIN\s+TRANSACTION\b|\bCOMMIT\s*;/i.test(mig0002NoComments),
      false,
      'Remote D1 migration SQL must not wrap statements in BEGIN TRANSACTION / COMMIT'
    );

    // 28b. AST & live Python/SQLite unit tests for _query_d1_schema_v2_state & _apply_d1_schema_v2_migration
    const pyMigAuditScript = `
import ast, json, os, re, sqlite3, stat, sys, types

repo_root = sys.argv[1]
studio_app_dir = sys.argv[2]
setup_actions_path = os.path.join(studio_app_dir, "studio_modules", "mixin_setup_actions.py")

# --- 1. AST checks on mixin_setup_actions.py ---
src = open(setup_actions_path, "r", encoding="utf-8").read()
tree = ast.parse(src, filename=setup_actions_path)

assert "bool(state and state[" not in src, "Must never coerce None state to False for storage_v2_done / delivery_v2_done"
assert "state is None or state[" not in src, "Must never assume empty DB when state is None"

methods = {}
for node in tree.body:
    if isinstance(node, ast.ClassDef) and node.name == "SetupActionsMixin":
        for item in node.body:
            if isinstance(item, ast.FunctionDef):
                methods[item.name] = item

for req_fn in (
    "_query_d1_schema_v2_state",
    "_query_d1_table_row_count",
    "_query_d1_expected_v2_row_count",
    "_exec_d1_sql_file_0600",
    "_recover_or_rebuild_v2_table",
    "_apply_d1_schema_v2_migration",
):
    assert req_fn in methods, f"Missing method {req_fn} on SetupActionsMixin"

# Verify rc_m == 0 fast-path calls self._query_d1_schema_v2_state
apply_fn = methods["_apply_d1_schema_v2_migration"]
found_fastpath_verify = False
for node in ast.walk(apply_fn):
    if isinstance(node, ast.If) and isinstance(node.test, ast.Compare):
        if isinstance(node.test.left, ast.Name) and node.test.left.id == "rc_m":
            for sub in ast.walk(ast.Module(body=node.body, type_ignores=[])):
                if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Attribute) and sub.func.attr == "_query_d1_schema_v2_state":
                    found_fastpath_verify = True
assert found_fastpath_verify, "rc_m == 0 fast-path must call self._query_d1_schema_v2_state for verification"

# Verify _exec_d1_sql_file_0600 uses mkstemp + 0o600 + finally unlink
exec_file_src = ast.get_source_segment(src, methods["_exec_d1_sql_file_0600"]) or ""
assert "tempfile.mkstemp" in exec_file_src and "0o600" in exec_file_src and "unlink" in exec_file_src, (
    "_exec_d1_sql_file_0600 must use mkstemp with 0600 and cleanup in finally"
)

# --- 2. Stub GTK/GI so we can import SetupActionsMixin directly in headless CI ---
gi_mod = types.ModuleType("gi")
gi_mod.require_version = lambda *a, **k: None
gi_repo = types.ModuleType("gi.repository")
for mod_name in ("Adw", "GLib", "Gdk", "Gio", "Gtk"):
    m = types.ModuleType(f"gi.repository.{mod_name}")
    class _Dummy:
        pass
    m.__getattr__ = lambda _name, _d=_Dummy: _d
    setattr(gi_repo, mod_name, m)
sys.modules["gi"] = gi_mod
sys.modules["gi.repository"] = gi_repo
sys.path.insert(0, studio_app_dir)

from studio_modules.mixin_setup_actions import SetupActionsMixin

def init_v1_db(conn):
    conn.executescript("""
        CREATE TABLE system_meta (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            schema_version INTEGER NOT NULL DEFAULT 1,
            db_epoch_id TEXT NOT NULL,
            current_key_version INTEGER NOT NULL DEFAULT 1,
            min_write_key_version INTEGER NOT NULL DEFAULT 1,
            catalog_revision_id INTEGER NOT NULL DEFAULT 0,
            min_supported_app_version TEXT NOT NULL DEFAULT '1.0.0',
            client_api_version INTEGER NOT NULL DEFAULT 1,
            ingest_pub_key TEXT NOT NULL DEFAULT '',
            beacon_chat_id TEXT NOT NULL DEFAULT '',
            last_cleanup_at INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL
        );
        INSERT INTO system_meta (id, schema_version, db_epoch_id, updated_at) VALUES (1, 1, 'ep_v1', 1000);
        CREATE TABLE allowed_users (
            user_hash TEXT PRIMARY KEY,
            role TEXT NOT NULL DEFAULT 'member',
            status TEXT NOT NULL DEFAULT 'active',
            updated_at INTEGER NOT NULL DEFAULT 1000
        );
        INSERT INTO allowed_users (user_hash, role, status, updated_at) VALUES ('uh_1', 'member', 'active', 1000);
        CREATE TABLE user_devices (
            user_hash TEXT NOT NULL,
            device_id TEXT PRIMARY KEY,
            platform TEXT NOT NULL,
            revoked_at INTEGER DEFAULT NULL,
            last_seen_at INTEGER NOT NULL DEFAULT 1000
        );
        CREATE TABLE pairing_sessions (
            pairing_code TEXT PRIMARY KEY,
            device_id TEXT NOT NULL
        );
        CREATE TABLE storage_channels (
            channel_id TEXT PRIMARY KEY,
            role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock')),
            zone TEXT NOT NULL DEFAULT 'eu-central',
            account_slot INTEGER NOT NULL DEFAULT 1,
            dc_id INTEGER NOT NULL DEFAULT 2,
            is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
            health_status TEXT NOT NULL DEFAULT 'healthy',
            fail_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );
        INSERT INTO storage_channels (channel_id, role, created_at) VALUES ('-100111', 'storage', 1000), ('-100222', 'storage', 1001);
        CREATE TABLE active_delivery_chunks (
            user_hash TEXT NOT NULL,
            device_id TEXT NOT NULL,
            target_chat_hash TEXT NOT NULL,
            source_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            correlation_tag TEXT NOT NULL,
            bot_username TEXT NOT NULL DEFAULT '',
            delivered_bot_msg_id INTEGER NOT NULL,
            last_used_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (user_hash, device_id, source_id, chunk_index)
        );
        INSERT INTO active_delivery_chunks VALUES
            ('uh_1', 'dev_1', 'tch_1', 'src_a', 0, 'tp:1', 'bot1', 10, 1000, 1000),
            ('uh_1', 'dev_1', 'tch_1', 'src_a', 1, 'tp:2', 'bot1', 11, 1001, 1001),
            ('uh_orphan', 'dev_9', 'tch_9', 'src_x', 0, 'tp:9', 'bot1', 19, 1002, 1002);
        CREATE TABLE media_catalog (revision_id INTEGER, media_id TEXT, tmdb_id INTEGER, media_type TEXT, key_version INTEGER, is_deleted INTEGER);
        CREATE TABLE media_sources (tmdb_id INTEGER, season INTEGER, episode INTEGER, media_id TEXT, revision_id INTEGER, key_version INTEGER, is_deleted INTEGER);
        CREATE TABLE watch_progress (media_id TEXT, user_hash TEXT, profile_id TEXT, season INTEGER, episode INTEGER, revision_id INTEGER, key_version INTEGER);
        CREATE TABLE watchlist (media_id TEXT, user_hash TEXT, profile_id TEXT, revision_id INTEGER, key_version INTEGER, is_deleted INTEGER);
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL, checksum_sha256 TEXT NOT NULL);
    """)

class FakeStudio(SetupActionsMixin):
    def __init__(self, conn):
        self.conn = conn
        self.logs = []
        self.sync_calls = []
        self.quiet_calls = []
        self.tmp_files_seen = []
        self.tmp_file_modes = []
        self.tmp_file_contents = []
        self.fail_quiet_on = None
        self.force_fastpath_noop_rc0 = False

    def append_log(self, text):
        self.logs.append(text)

    def _exec_quiet_host(self, argv, cwd, timeout=25):
        self.quiet_calls.append(list(argv))
        sql = argv[argv.index("--command") + 1]
        if self.fail_quiet_on and self.fail_quiet_on(sql, len(self.quiet_calls)):
            return 1, "Wrangler timeout / network error"
        try:
            cur = self.conn.execute(sql)
            cols = [d[0] for d in (cur.description or [])]
            rows = [dict(zip(cols, r)) for r in cur.fetchall()]
            return 0, json.dumps([{"results": rows, "success": True}])
        except Exception as exc:
            return 1, str(exc)

    def _exec_sync_host(self, argv, cwd, extra_env=None):
        self.sync_calls.append(list(argv))
        file_args = [a for a in argv if a.startswith("--file=")]
        if file_args:
            fpath = file_args[0].split("=", 1)[1]
            full_path = fpath if os.path.isabs(fpath) else os.path.join(cwd, fpath)
            if fpath.startswith("/tmp/"):
                self.tmp_files_seen.append(fpath)
                self.tmp_file_modes.append(stat.S_IMODE(os.stat(fpath).st_mode))
                sql_txt = open(fpath, "r", encoding="utf-8").read()
                self.tmp_file_contents.append(sql_txt)
                assert not re.search(r"\\bBEGIN\\s+TRANSACTION\\b|\\bCOMMIT\\s*;", sql_txt, re.I), (
                    f"Temp Remote-D1 SQL file must never contain BEGIN TRANSACTION/COMMIT: {sql_txt}"
                )
            else:
                if self.force_fastpath_noop_rc0:
                    return 0, "ok (simulated no-op)"
                sql_txt = open(full_path, "r", encoding="utf-8").read()
            try:
                self.conn.executescript(sql_txt)
                return 0, "ok"
            except Exception as exc:
                return 1, str(exc)
        if "--command" in argv:
            sql_cmd = argv[argv.index("--command") + 1]
            # Assert fallback NEVER executes DROP TABLE or RENAME via loose --command calls
            assert not re.search(r"\\bDROP\\s+TABLE\\b|\\bRENAME\\s+TO\\b", sql_cmd, re.I), (
                f"Forbidden standalone DROP/RENAME via --command: {sql_cmd}"
            )
            try:
                self.conn.executescript(sql_cmd)
                return 0, "ok"
            except Exception as exc:
                return 1, str(exc)
        return 1, "unexpected argv"

# Test A: _query_d1_schema_v2_state returns None -> abort with German message, 0 sync writes
conn_a = sqlite3.connect(":memory:")
init_v1_db(conn_a)
s_a = FakeStudio(conn_a)
s_a.fail_quiet_on = lambda sql, n: True
ok_a, err_a = s_a._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert not ok_a and "Datenverlust" in err_a and len(s_a.sync_calls) == 0, f"Test A failed: {ok_a}, {err_a}, {s_a.sync_calls}"

# Test B: schema_version query fails inside _query_d1_schema_v2_state -> returns None -> abort
conn_b = sqlite3.connect(":memory:")
init_v1_db(conn_b)
s_b = FakeStudio(conn_b)
s_b.fail_quiet_on = lambda sql, n: "schema_version" in sql
assert s_b._query_d1_schema_v2_state(repo_root, "teleport_db") is None, "Failed schema_version query must return None"
ok_b, err_b = s_b._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert not ok_b and "Datenverlust" in err_b and len(s_b.sync_calls) == 0

# Test C: rc_m == 0 fast-path calls _query_d1_schema_v2_state and rejects incomplete v2
conn_c1 = sqlite3.connect(":memory:")
init_v1_db(conn_c1)
s_c1 = FakeStudio(conn_c1)
s_c1.force_fastpath_noop_rc0 = True
ok_c1, err_c1 = s_c1._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert not ok_c1 and "Verifikation" in err_c1, f"Fake rc_m==0 must fail post-verification: {ok_c1}, {err_c1}"

# Test C2: Genuine rc_m == 0 fast-path succeeds AND runs post-check
conn_c2 = sqlite3.connect(":memory:")
init_v1_db(conn_c2)
s_c2 = FakeStudio(conn_c2)
ok_c2, err_c2 = s_c2._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert ok_c2 and err_c2 == "", f"Clean fast-path failed: {ok_c2}, {err_c2}"
assert len(s_c2.quiet_calls) >= 4, "Fast-path must query state both before AND after rc_m == 0"
assert conn_c2.execute("SELECT COUNT(1) FROM storage_channels").fetchone()[0] == 2
assert conn_c2.execute("SELECT COUNT(1) FROM active_delivery_chunks").fetchone()[0] == 2

# Test D: Crash recovery when storage_channels was dropped and rows survive in storage_channels_v2
conn_d = sqlite3.connect(":memory:")
init_v1_db(conn_d)
conn_d.executescript("""
    CREATE TABLE storage_channels_v2 (
        channel_id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock', 'parity')),
        zone TEXT NOT NULL DEFAULT 'eu-central',
        account_slot INTEGER NOT NULL DEFAULT 1,
        dc_id INTEGER NOT NULL DEFAULT 2,
        msg_count INTEGER NOT NULL DEFAULT 0 CHECK (msg_count >= 0),
        is_writable INTEGER NOT NULL DEFAULT 1 CHECK (is_writable IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        health_status TEXT NOT NULL DEFAULT 'healthy',
        fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
        created_at INTEGER NOT NULL
    );
    INSERT INTO storage_channels_v2 (channel_id, role, msg_count, is_writable, is_active, created_at)
    VALUES ('-100777', 'storage', 99, 1, 1, 2000), ('-100888', 'parity', 5, 1, 1, 2001);
    DROP TABLE storage_channels;
""")
s_d = FakeStudio(conn_d)
ok_d, err_d = s_d._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert ok_d and err_d == "", f"Crash recovery Test D failed: {ok_d}, {err_d}"
recovered_rows = sorted(conn_d.execute("SELECT channel_id, role, msg_count FROM storage_channels").fetchall())
assert recovered_rows == [("-100777", "storage", 99), ("-100888", "parity", 5)], f"Recovered rows mismatch: {recovered_rows}"
assert not any("DROP TABLE IF EXISTS storage_channels_v2" in c for c in s_d.tmp_file_contents)
assert all(m == 0o600 for m in s_d.tmp_file_modes), f"Temp SQL files must be 0600: {s_d.tmp_file_modes}"
assert all(not os.path.exists(p) for p in s_d.tmp_files_seen), "Temp SQL files must be deleted after execution"

# Test E: Both V1 storage_channels AND populated storage_channels_v2 exist -> merge via INSERT OR IGNORE, never DROP *_v2
conn_e = sqlite3.connect(":memory:")
init_v1_db(conn_e)
conn_e.executescript("""
    CREATE TABLE storage_channels_v2 (
        channel_id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock', 'parity')),
        zone TEXT NOT NULL DEFAULT 'eu-central',
        account_slot INTEGER NOT NULL DEFAULT 1,
        dc_id INTEGER NOT NULL DEFAULT 2,
        msg_count INTEGER NOT NULL DEFAULT 0 CHECK (msg_count >= 0),
        is_writable INTEGER NOT NULL DEFAULT 1 CHECK (is_writable IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        health_status TEXT NOT NULL DEFAULT 'healthy',
        fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
        created_at INTEGER NOT NULL
    );
    INSERT INTO storage_channels_v2 (channel_id, role, msg_count, is_writable, is_active, created_at)
    VALUES ('-100111', 'storage', 42, 1, 1, 1000), ('-100333', 'parity', 7, 1, 1, 1005);
""")
s_e = FakeStudio(conn_e)
ok_e, err_e = s_e._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert ok_e and err_e == "", f"Merge recovery Test E failed: {ok_e}, {err_e}"
merged_rows = sorted(conn_e.execute("SELECT channel_id, role, msg_count FROM storage_channels").fetchall())
assert merged_rows == [("-100111", "storage", 42), ("-100222", "storage", 0), ("-100333", "parity", 7)], f"Merged rows mismatch: {merged_rows}"
assert any("INSERT OR IGNORE INTO storage_channels_v2" in c for c in s_e.tmp_file_contents)
assert any("DROP TABLE storage_channels;" in c and "ALTER TABLE storage_channels_v2 RENAME TO storage_channels;" in c for c in s_e.tmp_file_contents)

# Test F: Partial V1->V2 DB with duplicate column name triggers fallback cleanly & preserves all rows + table allowlist
conn_f = sqlite3.connect(":memory:")
init_v1_db(conn_f)
conn_f.execute("ALTER TABLE system_meta ADD COLUMN min_web_version TEXT NOT NULL DEFAULT '1.0.0';")
s_f = FakeStudio(conn_f)
ok_f, err_f = s_f._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert ok_f and err_f == "", f"Duplicate column fallback Test F failed: {ok_f}, {err_f}"
assert conn_f.execute("SELECT schema_version FROM system_meta WHERE id = 1").fetchone()[0] == 2
assert conn_f.execute("SELECT COUNT(1) FROM storage_channels").fetchone()[0] == 2
assert conn_f.execute("SELECT COUNT(1) FROM active_delivery_chunks").fetchone()[0] == 2
assert all(m == 0o600 for m in s_f.tmp_file_modes)
assert all(not os.path.exists(p) for p in s_f.tmp_files_seen)

# Test G: Safety abort BEFORE DROP TABLE when *_v2 row count is lower than expected
conn_g = sqlite3.connect(":memory:")
init_v1_db(conn_g)
s_g = FakeStudio(conn_g)
orig_count_fn = s_g._query_d1_table_row_count
def undercount_v2(rd, dbn, tbl):
    if tbl == "storage_channels_v2":
        return 1  # Simulate missing row in copy before DROP!
    return orig_count_fn(rd, dbn, tbl)
s_g._query_d1_table_row_count = undercount_v2
st_g = s_g._query_d1_schema_v2_state(repo_root, "teleport_db")
mig_stmts = s_g._split_migration_sql_statements(open(os.path.join(repo_root, "migrations/0002_schema_v2_slabs_pq.sql"), encoding="utf-8").read())
storage_stmts = [x for x in mig_stmts if re.search(r"\\bstorage_channels_v2\\b|\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?storage_channels\\b", x, re.I)]
ok_g, err_g = s_g._recover_or_rebuild_v2_table(
    repo_root, "teleport_db", "storage_channels", "storage_channels_v2", storage_stmts, st_g,
    "storage_channels_v2", "has_storage_channels", "has_storage_channels_v2_tmp"
)
assert not ok_g and "Sicherheitsabbruch vor DROP" in err_g, f"Undercount guard failed: {ok_g}, {err_g}"
assert conn_g.execute("SELECT COUNT(1) FROM storage_channels").fetchone()[0] == 2, "Original storage_channels must remain intact on pre-DROP abort!"

# Test H: Re-query returning None after duplicate column fast-path error aborts without entering fallback
conn_h = sqlite3.connect(":memory:")
init_v1_db(conn_h)
conn_h.execute("ALTER TABLE system_meta ADD COLUMN min_web_version TEXT NOT NULL DEFAULT '1.0.0';")
s_h = FakeStudio(conn_h)
s_h.fail_quiet_on = lambda sql, n: n > 2  # Allow initial state (2 queries), fail re-query before fallback!
ok_h, err_h = s_h._apply_d1_schema_v2_migration(repo_root, "teleport_db")
assert not ok_h and "Datenverlust" in err_h, f"Fallback re-query None guard failed: {ok_h}, {err_h}"
assert len(s_h.tmp_files_seen) == 0, "Fallback must not execute any temp SQL when re-query returns None"

# Test I: Table allowlist rejects non-allowlisted names
rejected_tbl = False
try:
    s_f._query_d1_table_row_count(repo_root, "teleport_db", "users; DROP TABLE system_meta;--")
except ValueError:
    rejected_tbl = True
assert rejected_tbl, "_query_d1_table_row_count must enforce strict table allowlist"
`;
    execFileSync('python3', ['-c', pyMigAuditScript, REPO_ROOT, studioAppDir], { stdio: 'pipe' });
  }
  console.log('[PASS] 28. Remote-D1 v2 migration fallback hardening (fail-closed None, *_v2 recovery, 0600 SQL, pre-DROP verify, rc_m==0 verify) verified');

  // 29. setup-keygen.ts hardening: random O_EXCL 0600 .tmp, lstatSync symlink skip on export, try/finally plaintext.fill(0), dir checks & multi-file restore rollback
  {
    const setupKeygenSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'setup-keygen.ts'), 'utf8');
    assert.ok(setupKeygenSrc.includes('fs.constants.O_EXCL'), 'setup-keygen.ts must create temp files with O_EXCL');
    assert.ok(setupKeygenSrc.includes('fs.lstatSync('), 'setup-keygen.ts must use lstatSync instead of statSync');
    assert.ok(
      !setupKeygenSrc.includes('`${filePath}.tmp`') && !setupKeygenSrc.includes('`${target}.tmp`'),
      'setup-keygen.ts must not use predictable .tmp filenames'
    );
    assert.match(
      setupKeygenSrc,
      /try\s*\{\s*payload\s*=\s*JSON\.parse\(plaintext\.toString\('utf8'\)\)[\s\S]*?\}\s*finally\s*\{\s*plaintext\.fill\(0\);/,
      'restoreEncryptedVaultBackup must zeroize plaintext buffer in try/finally around JSON.parse'
    );

    const tmp29 = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit29-keygen-'));
    try {
      const vaultSrc = path.join(tmp29, 'vault-src');
      await generateInitialVault(vaultSrc, true);

      // 29a. Symlink inside vault MUST NOT be followed/exported
      const outsideSecret = path.join(tmp29, 'outside-secret.txt');
      fs.writeFileSync(outsideSecret, 'TOP_SECRET_OUTSIDE_VAULT\n', { mode: 0o600 });
      fs.symlinkSync(outsideSecret, path.join(vaultSrc, 'admin-contacts.json'));

      const bkpFile = path.join(tmp29, 'vault.tpvault.enc');
      const expRes = exportEncryptedVaultBackup(vaultSrc, bkpFile, 'Audit29-Passphrase!');
      assert.equal(
        expRes.includedFiles.includes('admin-contacts.json'),
        false,
        'Symlinked file inside vault must never be exported'
      );

      // 29b. Target-is-directory check MUST abort before overwriting any existing file
      const dirCollisionVault = path.join(tmp29, 'vault-dir-collision');
      fs.mkdirSync(dirCollisionVault, { recursive: true, mode: 0o700 });
      const origPrivPath = path.join(dirCollisionVault, 'admin_ed25519_private.key');
      fs.writeFileSync(origPrivPath, 'KEEP_ORIGINAL_ADMIN_PRIV\n', { mode: 0o600 });
      fs.mkdirSync(path.join(dirCollisionVault, 'live_app_key.key'), { mode: 0o700 });

      assert.throws(
        () => restoreEncryptedVaultBackup(bkpFile, dirCollisionVault, 'Audit29-Passphrase!', true),
        /VAULT_TARGET_IS_DIRECTORY/,
        'Restore must abort when any target file path is a directory'
      );
      assert.equal(
        fs.readFileSync(origPrivPath, 'utf8'),
        'KEEP_ORIGINAL_ADMIN_PRIV\n',
        'Existing files must remain untouched when target-is-directory pre-check aborts'
      );

      // Output vault path itself is a regular file -> VAULT_TARGET_NOT_DIRECTORY
      const regularFileOut = path.join(tmp29, 'not-a-dir');
      fs.writeFileSync(regularFileOut, 'file', { mode: 0o600 });
      assert.throws(
        () => restoreEncryptedVaultBackup(bkpFile, regularFileOut, 'Audit29-Passphrase!', true),
        /VAULT_TARGET_NOT_DIRECTORY/
      );

      // 29c. Mid-restore failure MUST roll back already-committed files & remove newly-created files and temp/bak files
      const rollbackVault = path.join(tmp29, 'vault-rollback');
      fs.mkdirSync(rollbackVault, { recursive: true, mode: 0o700 });
      const rbPriv = path.join(rollbackVault, 'admin_ed25519_private.key');
      const rbLive = path.join(rollbackVault, 'live_app_key.key');
      fs.writeFileSync(rbPriv, 'ORIGINAL_PRIV_BEFORE_RESTORE\n', { mode: 0o600 });
      fs.writeFileSync(rbLive, 'ORIGINAL_LIVE_BEFORE_RESTORE\n', { mode: 0o600 });

      const origRenameSync = fs.renameSync;
      let commitRenameCount = 0;
      (fs as any).renameSync = (oldPath: fs.PathLike, newPath: fs.PathLike) => {
        if (String(oldPath).includes('.tmp.')) {
          commitRenameCount++;
          if (commitRenameCount === 2) {
            throw new Error('SIMULATED_RENAME_FAILURE_ON_FILE_2');
          }
        }
        return origRenameSync(oldPath, newPath);
      };
      try {
        assert.throws(
          () => restoreEncryptedVaultBackup(bkpFile, rollbackVault, 'Audit29-Passphrase!', true),
          /SIMULATED_RENAME_FAILURE_ON_FILE_2/
        );
      } finally {
        (fs as any).renameSync = origRenameSync;
      }

      assert.equal(
        fs.readFileSync(rbPriv, 'utf8'),
        'ORIGINAL_PRIV_BEFORE_RESTORE\n',
        'Already-overwritten file must be restored from backup copy on rollback'
      );
      assert.equal(
        fs.readFileSync(rbLive, 'utf8'),
        'ORIGINAL_LIVE_BEFORE_RESTORE\n',
        'Untouched existing file must stay intact on rollback'
      );
      assert.equal(
        fs.existsSync(path.join(rollbackVault, 'user_psk.key')),
        false,
        'Newly created files must be cleaned up on rollback'
      );
      const leftoverEntries = fs
        .readdirSync(rollbackVault)
        .filter((f) => f.includes('.tmp.') || f.includes('.bak.'));
      assert.deepEqual(leftoverEntries, [], 'No .tmp or .bak files may remain after rollback');
    } finally {
      fs.rmSync(tmp29, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 29. setup-keygen.ts O_EXCL/0600 tmp, lstatSync symlink guard, try/finally zeroize & restore rollback verified');

  // 30. admin-ops.ts & Flatpak club-card hardening: O_EXCL tmp, explicit CLI Telegram/unbound mode + Flatpak default-without-Telegram UI, fallback revoke, Shamir pre-validation & --raw-token ps warning
  {
    const adminOpsSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'), 'utf8');
    const mixinVipSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'studio_modules', 'mixin_vip_keys.py'),
      'utf8'
    );
    assert.ok(adminOpsSrc.includes('fs.constants.O_EXCL'), 'admin-ops.ts must create temp files with O_EXCL');
    assert.ok(
      !adminOpsSrc.includes('`${resolved}.tmp`') && !adminOpsSrc.includes('`${target}.tmp`'),
      'admin-ops.ts must not use predictable .tmp filenames'
    );
    assert.ok(
      adminOpsSrc.includes('let requireTelegramFlag = true;') &&
        adminOpsSrc.includes("a === '--allow-unbound-browser'") &&
        adminOpsSrc.includes('CLUB_CARD_UNBOUND_MODE_REQUIRED') &&
        adminOpsSrc.includes('CLUB_CARD_CONFLICTING_FLAGS'),
      'create-club-card CLI must default requireTelegramFlag to true and require explicit --require-telegram or --allow-unbound-browser for unbound cards'
    );
    assert.ok(
      mixinVipSrc.includes('sw_require_tg.set_active(False)') &&
        mixinVipSrc.includes('Ohne Telegram (Abspielgerät / Browser-Konto)') &&
        mixinVipSrc.includes('Telegram-Pflicht bei Ersteinlösung') &&
        mixinVipSrc.includes('"--require-telegram"') &&
        mixinVipSrc.includes('"--allow-unbound-browser"'),
      'Flatpak club-card dialog must default to no Telegram requirement (honest leaf/browser-account label) while passing explicit CLI flags'
    );

    // 30a. Fallback create failure MUST immediately revoke primaryCardId
    const postedIds: string[] = [];
    const revokedIds: string[] = [];
    await assert.rejects(
      () =>
        publishClubCardPairWithRollback({
          primaryCardId: 'cc_audit30_primary',
          fallbackCardId: 'cc_audit30_primary_fb',
          primaryBody: { card_id: 'cc_audit30_primary', require_telegram: true },
          fallbackBody: { card_id: 'cc_audit30_primary_fb', require_telegram: true },
          postCard: async (body) => {
            const cid = String(body.card_id);
            postedIds.push(cid);
            if (cid.endsWith('_fb')) {
              throw new Error('HTTP 500 D1_TIMEOUT');
            }
            return { ok: true };
          },
          revokeCard: async (cardId) => {
            revokedIds.push(cardId);
            return { ok: true };
          },
        }),
      /CLUB_CARD_FALLBACK_CREATE_FAILED.*rollback=revoked/
    );
    assert.deepEqual(postedIds, ['cc_audit30_primary', 'cc_audit30_primary_fb']);
    assert.deepEqual(revokedIds, ['cc_audit30_primary'], 'Primary card must be revoked immediately when fallback create fails');

    // 30b. --raw-token emits clear ps warning and prefers TP_DELIVERY_BOT_TOKEN
    const warnings1: string[] = [];
    const tokCliOnly = resolveDeliveryBotToken('123456:CLI_SECRET', undefined, (m) => warnings1.push(m));
    assert.equal(tokCliOnly, '123456:CLI_SECRET');
    assert.equal(warnings1.length, 1);
    assert.match(warnings1[0], /--raw-token.*ps.*TP_DELIVERY_BOT_TOKEN/i);

    const warnings2: string[] = [];
    const tokBoth = resolveDeliveryBotToken('123456:CLI_SECRET', '999999:ENV_SECRET', (m) => warnings2.push(m));
    assert.equal(tokBoth, '999999:ENV_SECRET', 'TP_DELIVERY_BOT_TOKEN env var must take precedence over --raw-token');
    assert.equal(warnings2.length, 1, 'Warning must still be emitted when --raw-token was passed on CLI');

    const warnings3: string[] = [];
    const tokEnvOnly = resolveDeliveryBotToken('', '999999:ENV_SECRET', (m) => warnings3.push(m));
    assert.equal(tokEnvOnly, '999999:ENV_SECRET');
    assert.equal(warnings3.length, 0, 'Env-only delivery bot token must not emit CLI ps warning');

    // 30c. shamir-recover validates ALL keys/Base64/lengths BEFORE overwriting existing vault files
    const validKeyA = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
    const validKeyL = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
    const validKeyP = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
    const zeroKey = bytesToBase64Url(new Uint8Array(32));

    assert.throws(
      () => validateAndParseShamirBundle(utf8ToBytes(JSON.stringify({ a: 'not-valid-b64!', l: validKeyL, p: validKeyP }))),
      /RECOVERED_KEY_INVALID_FORMAT/
    );
    assert.throws(
      () => validateAndParseShamirBundle(utf8ToBytes(JSON.stringify({ a: validKeyA, l: 'short', p: validKeyP }))),
      /RECOVERED_KEY_INVALID_FORMAT/
    );
    assert.throws(
      () => validateAndParseShamirBundle(utf8ToBytes(JSON.stringify({ a: validKeyA, l: validKeyL, p: zeroKey }))),
      /RECOVERED_KEY_ALL_ZERO/
    );

    const validatedShamir = validateAndParseShamirBundle(
      utf8ToBytes(JSON.stringify({ a: validKeyA, l: validKeyL, p: validKeyP }))
    );
    assert.equal(validatedShamir.adminPrivB64u, validKeyA);
    assert.equal(validatedShamir.adminPubB64u.length, 43);

    const tmp30 = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit30-shamir-'));
    try {
      const existingVault = path.join(tmp30, 'vault');
      fs.mkdirSync(existingVault, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(existingVault, 'admin_ed25519_private.key'), 'KEEP_ADMIN\n', { mode: 0o600 });
      fs.writeFileSync(path.join(existingVault, 'live_app_key.key'), 'KEEP_LIVE\n', { mode: 0o600 });
      fs.writeFileSync(path.join(existingVault, 'user_psk.key'), 'KEEP_PSK\n', { mode: 0o600 });

      // Real CLI shamir-recover with corrupted key 'a' MUST fail WITHOUT touching any existing file!
      const badPayload = utf8ToBytes(JSON.stringify({ a: 'BAD_KEY_NOT_32B', l: validKeyL, p: validKeyP }));
      const badShares = await splitSecretShamirGf256(badPayload, 3, 2);
      const sharesFile = path.join(tmp30, 'bad-shares.txt');
      fs.writeFileSync(sharesFile, `${badShares.slice(0, 2).join('\n')}\n`, { mode: 0o600 });

      let cliFailed = false;
      try {
        execFileSync(
          'npx',
          ['tsx', 'scripts/admin-ops.ts', 'shamir-recover', '--shares-file', sharesFile, '--vault-dir', existingVault],
          { cwd: REPO_ROOT, stdio: 'pipe' }
        );
      } catch {
        cliFailed = true;
      }
      assert.equal(cliFailed, true, 'shamir-recover CLI must fail on invalid recovered key material');
      assert.equal(fs.readFileSync(path.join(existingVault, 'admin_ed25519_private.key'), 'utf8'), 'KEEP_ADMIN\n');
      assert.equal(fs.readFileSync(path.join(existingVault, 'live_app_key.key'), 'utf8'), 'KEEP_LIVE\n');
      assert.equal(fs.readFileSync(path.join(existingVault, 'user_psk.key'), 'utf8'), 'KEEP_PSK\n');

      // Valid writeShamirRecoveredVaultFiles writes all 4 files with 0600 mode
      const cleanVault = path.join(tmp30, 'vault-clean');
      const written = writeShamirRecoveredVaultFiles(cleanVault, validatedShamir);
      assert.deepEqual(written, [
        'admin_ed25519_private.key',
        'admin_ed25519_public.key',
        'live_app_key.key',
        'user_psk.key',
      ]);
      for (const f of written) {
        assert.equal(fs.statSync(path.join(cleanVault, f)).mode & 0o777, 0o600);
      }

      // Partial commit failure in writeShamirRecoveredVaultFiles MUST roll back all committed files via .bak
      const rollbackVault = path.join(tmp30, 'vault-rollback');
      fs.mkdirSync(rollbackVault, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(rollbackVault, 'admin_ed25519_private.key'), 'ORIG_ADMIN\n', { mode: 0o600 });
      fs.writeFileSync(path.join(rollbackVault, 'live_app_key.key'), 'ORIG_LIVE\n', { mode: 0o600 });
      fs.writeFileSync(path.join(rollbackVault, 'user_psk.key'), 'ORIG_PSK\n', { mode: 0o600 });

      const origRenameSync = fs.renameSync;
      let renameCall = 0;
      fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
        renameCall += 1;
        if (renameCall === 3) {
          const eio = new Error('SIMULATED_RENAME_EIO') as NodeJS.ErrnoException;
          eio.code = 'EIO';
          throw eio;
        }
        return origRenameSync(oldPath, newPath);
      }) as typeof fs.renameSync;
      try {
        assert.throws(() => writeShamirRecoveredVaultFiles(rollbackVault, validatedShamir), /SIMULATED_RENAME_EIO/);
      } finally {
        fs.renameSync = origRenameSync;
      }
      assert.equal(fs.readFileSync(path.join(rollbackVault, 'admin_ed25519_private.key'), 'utf8'), 'ORIG_ADMIN\n');
      assert.equal(fs.readFileSync(path.join(rollbackVault, 'live_app_key.key'), 'utf8'), 'ORIG_LIVE\n');
      assert.equal(fs.readFileSync(path.join(rollbackVault, 'user_psk.key'), 'utf8'), 'ORIG_PSK\n');
      assert.equal(fs.existsSync(path.join(rollbackVault, 'admin_ed25519_public.key')), false);
      for (const f of ['admin_ed25519_private.key', 'live_app_key.key', 'user_psk.key']) {
        assert.equal(fs.statSync(path.join(rollbackVault, f)).mode & 0o777, 0o600);
      }
      assert.deepEqual(
        fs.readdirSync(rollbackVault).sort(),
        ['admin_ed25519_private.key', 'live_app_key.key', 'user_psk.key'],
        'Rollback must not leave .tmp or .bak files behind'
      );

      // Corrupt user-psks.json MUST fail closed instead of silently returning empty store
      const corruptVault = path.join(tmp30, 'vault-corrupt');
      fs.mkdirSync(corruptVault, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(corruptVault, 'user-psks.json'), '{not-valid-json', { mode: 0o600 });
      assert.throws(() => loadUserPskStore(corruptVault), /USER_PSK_STORE_CORRUPT/);
    } finally {
      fs.rmSync(tmp30, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 30. admin-ops.ts O_EXCL tmp, default require-telegram, fallback revoke, Shamir pre-validation & --raw-token ps warning verified');

  // 31. merge-catalog-sources.ts hardening: clean resurrection over tombstone, sourcesMap max(updated_at, deleted_at)/maxTombstoneAt, no silent nowMs for missing updated_at
  {
    const tmp31 = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit31-merge-'));
    try {
      const fileTombstone = path.join(tmp31, 'tombstone.ndjson');
      const fileResurrect = path.join(tmp31, 'resurrect.ndjson');
      const fileStale = path.join(tmp31, 'stale.ndjson');
      const fileUntimestamped = path.join(tmp31, 'untimestamped.ndjson');

      fs.writeFileSync(
        fileTombstone,
        [
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_701',
            tmdb_id: 701,
            media_type: 'movie',
            is_deleted: 1,
            updated_at: 1000,
            deleted_at: 2000,
            meta: { deleted: true, deleted_reason: 'dmca', title: '' },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_701',
            tmdb_id: 701,
            season: 0,
            episode: 0,
            is_deleted: 1,
            updated_at: 1000,
            deleted_at: 5000,
            sources: [],
          }),
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_702',
            tmdb_id: 702,
            media_type: 'movie',
            is_deleted: 1,
            updated_at: 1700000005000,
            deleted_at: 1700000005000,
            meta: { deleted: true },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_702',
            tmdb_id: 702,
            season: 0,
            episode: 0,
            is_deleted: 1,
            deleted_at: 1700000005000,
            sources: [],
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      fs.writeFileSync(
        fileResurrect,
        [
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_701',
            tmdb_id: 701,
            media_type: 'movie',
            is_deleted: 0,
            updated_at: 3000,
            meta: { title: 'Resurrected Movie', year: 2026 },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_701',
            tmdb_id: 701,
            season: 0,
            episode: 0,
            is_deleted: 0,
            updated_at: 6000,
            sources: [{ source_id: 'src_fresh_6000' }],
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      fs.writeFileSync(
        fileStale,
        [
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_701',
            tmdb_id: 701,
            media_type: 'movie',
            is_deleted: 0,
            updated_at: 1500,
            meta: { title: 'Pre-Tombstone Title', stale_field: 'must_not_appear' },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_701',
            tmdb_id: 701,
            season: 0,
            episode: 0,
            is_deleted: 0,
            updated_at: 3000, // > tombstone.updated_at (1000) but <= tombstone.deleted_at (5000)!
            sources: [{ source_id: 'src_stale_3000' }],
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      fs.writeFileSync(
        fileUntimestamped,
        [
          // Missing updated_at MUST NOT default to nowMs and resurrect m_702!
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_702',
            tmdb_id: 702,
            media_type: 'movie',
            meta: { title: 'Legacy Untimestamped Resurrect Attempt' },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_702',
            tmdb_id: 702,
            season: 0,
            episode: 0,
            sources: [{ source_id: 'src_untimestamped_legacy' }],
          }),
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_703',
            tmdb_id: 703,
            media_type: 'movie',
            meta: { title: 'Untimestamped Only Movie' },
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      const orders = [
        [fileTombstone, fileResurrect, fileStale, fileUntimestamped],
        [fileResurrect, fileStale, fileUntimestamped, fileTombstone],
      ];

      for (let idx = 0; idx < orders.length; idx++) {
        const outPath = path.join(tmp31, `merged-${idx}.ndjson`);
        await mergeCatalogFiles({ inputs: orders[idx], outputPath: outPath, nowMs: 1999999999000 });
        const rows = fs
          .readFileSync(outPath, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as Record<string, any>);

        const cat701 = rows.find((r) => r.kind === 'catalog' && r.media_id === 'm_701');
        assert.ok(cat701, `order ${idx}: m_701 catalog missing`);
        assert.equal(cat701.is_deleted, 0);
        assert.equal(cat701.deleted_at, 0);
        assert.equal(cat701.updated_at, 3000);
        assert.equal(cat701.meta.title, 'Resurrected Movie');
        assert.equal('deleted' in cat701.meta, false, `order ${idx}: resurrected catalog must not inherit meta.deleted`);
        assert.equal('deleted_reason' in cat701.meta, false, `order ${idx}: resurrected catalog must not inherit meta.deleted_reason`);
        assert.equal('stale_field' in cat701.meta, false, `order ${idx}: pre-tombstone meta must not backfill after resurrection`);
        assert.equal('max_tombstone_at' in cat701, false, 'Internal max_tombstone_at must not leak into output');

        const src701 = rows.find((r) => r.kind === 'sources' && r.media_id === 'm_701');
        assert.ok(src701, `order ${idx}: m_701 sources missing`);
        assert.equal(src701.is_deleted, 0);
        assert.equal(src701.updated_at, 6000);
        assert.deepEqual(
          src701.sources.map((s: any) => s.source_id),
          ['src_fresh_6000'],
          `order ${idx}: pre-tombstone source (3000 <= deleted_at 5000) must be excluded even after resurrection`
        );

        const cat702 = rows.find((r) => r.kind === 'catalog' && r.media_id === 'm_702');
        assert.ok(cat702, `order ${idx}: m_702 catalog missing`);
        assert.equal(cat702.is_deleted, 1, `order ${idx}: untimestamped record must not resurrect timestamped tombstone`);

        const src702 = rows.find((r) => r.kind === 'sources' && r.media_id === 'm_702');
        assert.ok(src702, `order ${idx}: m_702 sources missing`);
        assert.equal(src702.is_deleted, 1, `order ${idx}: untimestamped source must not resurrect timestamped source tombstone`);
        assert.deepEqual(src702.sources, []);

        const cat703 = rows.find((r) => r.kind === 'catalog' && r.media_id === 'm_703');
        assert.ok(cat703, `order ${idx}: m_703 catalog missing`);
        assert.equal(cat703.updated_at, 0, `order ${idx}: missing updated_at must stay 0 instead of silently defaulting to nowMs`);
      }
    } finally {
      fs.rmSync(tmp31, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 31. merge-catalog-sources.ts resurrection cleanup, sourcesMap maxTombstoneAt & missing updated_at=0 verified');

  // 32. Custom-Bot Webhook URL Hygiene, Validated workerOrigin & Mandatory USER_ID_PEPPER in import-catalog-bulk.ts
  {
    const mod08c1a = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08c-1a-tma-js-bootstrap-dom-lifecycle.js'), 'utf8');
    const mod08g = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08g-tma-js-corrections-wishlist.js'), 'utf8');
    const mod08j1 = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08j-1-tma-js-diag-logs-metrics.js'), 'utf8');
    const mod08j2 = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08j-2-tma-js-admin-panel-series.js'), 'utf8');
    const mod09exp = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/09-tma-api-worker-export.js'), 'utf8');
    const tgUtil = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/telegramIntegration.ts'), 'utf8');

    // (a) Zero raw ?botToken= webhook URL construction anywhere in client, worker, or utils
    assert.equal(mod08g.includes('?botToken='), false, '08g must NEVER append ?botToken= to custom-webhook URLs');
    assert.equal(mod09exp.includes('?botToken='), false, '09-tma-api-worker-export must NEVER build ?botToken= webhook URLs');
    assert.equal(
      tgUtil.includes('/api/telegram/custom-webhook?botToken='),
      false,
      'telegramIntegration.ts must NEVER append ?botToken= to webhook URLs'
    );
    const { generateWebhookEndpoint } = await import('../src/utils/telegramIntegration.ts');
    assert.equal(
      generateWebhookEndpoint('https://worker.example.test/', '123456:SAMPLE_BOT_TOKEN_XYZ'),
      'https://worker.example.test/api/telegram/custom-webhook',
      'generateWebhookEndpoint must return clean URL without ?botToken='
    );
    assert.ok(
      mod09exp.includes('RAW_BOT_TOKEN_IN_URL_FORBIDDEN'),
      '09-tma-api-worker-export must explicitly reject raw ?botToken= / ?token= webhook requests'
    );

    // (b) Validated __TMA_BOOT.workerOrigin instead of raw window.location.origin (APK WebView safety)
    assert.ok(
      mod08c1a.includes('getSafeWorkerOriginClient') && mod08c1a.includes('appassets.androidplatform.net'),
      '08c-1a must expose getSafeWorkerOriginClient rejecting appassets.androidplatform.net'
    );
    assert.ok(
      mod08g.includes('getSafeWorkerOriginClient') && !mod08g.includes('window.location.origin}/api/telegram/custom-webhook'),
      '08g must use validated workerOrigin instead of window.location.origin for custom-webhook'
    );
    assert.ok(
      mod08j1.includes('getSafeWorkerOriginClient') && !mod08j1.includes("window.location.origin + '/api/"),
      '08j-1 must use validated workerOrigin instead of window.location.origin'
    );
    assert.ok(
      mod08j2.includes('getSafeWorkerOriginClient') && !mod08j2.includes('location.origin}/api/'),
      '08j-2 must use validated workerOrigin instead of location.origin'
    );

    // (c) import-catalog-bulk.ts enforces mandatory USER_ID_PEPPER when Telegram sources exist
    const { runBulkCatalogImport } = await import('../scripts/import-catalog-bulk.ts');
    const tmp32 = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit32-pepper-'));
    const prevPepper = process.env.USER_ID_PEPPER;
    const prevHashPepper = process.env.USER_HASH_PEPPER;
    try {
      delete process.env.USER_ID_PEPPER;
      delete process.env.USER_HASH_PEPPER;

      const inNdjson = path.join(tmp32, 'zk-sources.ndjson');
      const outDir = path.join(tmp32, 'out');
      fs.writeFileSync(
        inNdjson,
        [
          JSON.stringify({
            kind: 'catalog',
            media_id: 'm_93201',
            tmdb_id: 93201,
            media_type: 'movie',
            meta: { title: 'Audit Pepper Movie', year: 2026 },
          }),
          JSON.stringify({
            kind: 'sources',
            media_id: 'm_93201',
            tmdb_id: 93201,
            media_type: 'movie',
            season: 0,
            episode: 0,
            sources_payload: {
              schema_version: 2,
              tmdb_id: 93201,
              season: 0,
              episode: 0,
              sources: [{ source_id: 'src_audit32', file_id: 'tg_export_-1002000000199_42' }],
            },
          }),
        ].join('\n') + '\n',
        'utf8'
      );

      const dummyAppKeyBytes = new Uint8Array(32).fill(0x32);
      let caughtErrMsg = '';
      try {
        await runBulkCatalogImport({
          inputPath: inNdjson,
          format: 'ndjson',
          outDir,
          appKeyBytes: dummyAppKeyBytes,
          keyVersion: 1,
          startRevision: 1,
          dryRun: false,
          maxRowsPerChunk: 500,
          maxChunkBytes: 512 * 1024,
          mapInvalidIds: false,
        });
      } catch (err: any) {
        caughtErrMsg = String(err?.message || err);
      }
      assert.ok(
        caughtErrMsg.includes('USER_ID_PEPPER_REQUIRED'),
        `runBulkCatalogImport must throw USER_ID_PEPPER_REQUIRED when Telegram sources exist and USER_ID_PEPPER is missing (got: ${caughtErrMsg || 'NO ERROR'})`
      );

      // With USER_ID_PEPPER provided -> succeeds and emits opaque zk_source_allowlist SQL
      const okOutDir = path.join(tmp32, 'out-ok');
      const summary = await runBulkCatalogImport({
        inputPath: inNdjson,
        format: 'ndjson',
        outDir: okOutDir,
        appKeyBytes: dummyAppKeyBytes,
        keyVersion: 1,
        startRevision: 1,
        dryRun: false,
        maxRowsPerChunk: 500,
        maxChunkBytes: 512 * 1024,
        mapInvalidIds: false,
        userIdPepper: 'audit32-mandatory-pepper-secret-0123456',
      });
      assert.ok(summary.manifest.chunks.length >= 1, 'Expected at least 1 SQL chunk when USER_ID_PEPPER is set');
      const sqlAll = summary.manifest.chunks
        .map((c) => fs.readFileSync(path.join(summary.outDir, c.file), 'utf8'))
        .join('\n');
      assert.ok(sqlAll.includes('INSERT OR IGNORE INTO zk_source_allowlist'), 'SQL output must populate zk_source_allowlist');
      assert.equal(sqlAll.includes('tg_export_-1002000000199_42'), false, 'SQL output must never contain raw tg_export_ source refs');
    } finally {
      if (prevPepper === undefined) delete process.env.USER_ID_PEPPER;
      else process.env.USER_ID_PEPPER = prevPepper;
      if (prevHashPepper === undefined) delete process.env.USER_HASH_PEPPER;
      else process.env.USER_HASH_PEPPER = prevHashPepper;
      fs.rmSync(tmp32, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 32. Custom-Bot webhook URL hygiene, validated workerOrigin & mandatory USER_ID_PEPPER verified');

  // =========================================================================
  // 33. delivery_bots ownership migration (0003) & fail-closed custom webhookSecret
  // =========================================================================
  {
    const mig0003Path = path.resolve(process.cwd(), 'migrations/0003_delivery_bots_ownership.sql');
    assert.ok(fs.existsSync(mig0003Path), 'migrations/0003_delivery_bots_ownership.sql must exist');
    const mig0003Sql = fs.readFileSync(mig0003Path, 'utf8');
    const mig0003SqlNoComments = mig0003Sql.replace(/--[^\n]*/g, '');
    assert.equal(
      /\bBEGIN\s+TRANSACTION\b|\bCOMMIT\b/i.test(mig0003SqlNoComments),
      false,
      'Remote D1 migration 0003_delivery_bots_ownership.sql must NEVER contain BEGIN TRANSACTION or COMMIT'
    );
    assert.ok(mig0003Sql.includes('owner_chat_id'), 'Migration 0003 must add owner_chat_id to delivery_bots');
    assert.ok(
      mig0003Sql.includes('system_meta') && mig0003Sql.includes('schema_version = MAX(schema_version, 3)'),
      'Migration 0003 must advance system_meta.schema_version = 3 monotonically'
    );
    assert.ok(
      mig0003Sql.includes('duplicate column name'),
      'Migration 0003 must document SQLite duplicate column name handling when ensureTeleportV1Schema already ran'
    );

    const splitSqlStatements = (sqlText: string): string[] =>
      sqlText
        .replace(/--[^\n]*/g, '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);

    const applyMigration0003Idempotent = (db: { exec: (s: string) => void }, sqlText: string): { duplicateColIgnored: number } => {
      let duplicateColIgnored = 0;
      for (const stmt of splitSqlStatements(sqlText)) {
        try {
          db.exec(`${stmt};`);
        } catch (err: any) {
          const msg = String(err?.message || err || '');
          if (/^ALTER\s+TABLE\s+delivery_bots\s+ADD\s+COLUMN\s+owner_chat_id\b/i.test(stmt) && /duplicate column name/i.test(msg)) {
            duplicateColIgnored += 1;
            continue;
          }
          throw err;
        }
      }
      return { duplicateColIgnored };
    };

    // Execute 0003 migration against a legacy SQLite schema matching 04-d1-database.js (pre-owner_chat_id)
    const { DatabaseSync } = await import('node:sqlite');
    const migDb = new DatabaseSync(':memory:');
    try {
      migDb.exec(`
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL,
          checksum_sha256 TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE system_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          schema_version INTEGER NOT NULL DEFAULT 1,
          db_epoch_id TEXT NOT NULL,
          current_key_version INTEGER NOT NULL DEFAULT 1,
          min_write_key_version INTEGER NOT NULL DEFAULT 1,
          catalog_revision_id INTEGER NOT NULL DEFAULT 0,
          min_supported_app_version TEXT NOT NULL DEFAULT '1.0.0',
          client_api_version INTEGER NOT NULL DEFAULT 1,
          ingest_pub_key TEXT NOT NULL DEFAULT '',
          beacon_chat_id TEXT NOT NULL DEFAULT '',
          last_cleanup_at INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO system_meta (id, schema_version, db_epoch_id, current_key_version, min_write_key_version, catalog_revision_id, updated_at)
        VALUES (1, 2, 'ep_test_v2', 1, 1, 0, 1000);
        CREATE TABLE delivery_bots (
          bot_id TEXT PRIMARY KEY,
          bot_username TEXT NOT NULL DEFAULT '',
          zone TEXT NOT NULL DEFAULT 'eu-central',
          mode TEXT NOT NULL DEFAULT 'delivery' CHECK (mode IN ('delivery','transfer','federated_peer')),
          encrypted_token_b64u TEXT NOT NULL DEFAULT '',
          peer_origin TEXT NOT NULL DEFAULT '',
          accessible_channels_json TEXT NOT NULL DEFAULT '[]',
          is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
          health_status TEXT NOT NULL DEFAULT 'healthy',
          flood_until INTEGER NOT NULL DEFAULT 0,
          fail_count INTEGER NOT NULL DEFAULT 0,
          last_used_at INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, is_active, health_status, created_at, updated_at)
        VALUES ('pool_1', 'PoolBot1', 'eu-central', 'delivery', 'enc_pool_token', 1, 'healthy', 1000, 1000);
        INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, is_active, health_status, created_at, updated_at)
        VALUES ('legacy_custom_1', 'LegacyCustom', 'custom_webhook', 'delivery', 'enc_legacy_custom', 1, 'custom_webhook', 1000, 1000);
      `);
      // First run on legacy DB without owner_chat_id succeeds directly via exec()
      migDb.exec(mig0003Sql);

      const poolRow = migDb
        .prepare("SELECT owner_chat_id, is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'pool_1'")
        .get() as { owner_chat_id: string; is_active: number; encrypted_token_b64u: string };
      assert.equal(poolRow.owner_chat_id, '', 'Global pool bot must keep empty owner_chat_id');
      assert.equal(poolRow.is_active, 1, 'Global pool bot must remain active');
      assert.equal(poolRow.encrypted_token_b64u, 'enc_pool_token');

      const legacyCustom = migDb
        .prepare("SELECT owner_chat_id, is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'legacy_custom_1'")
        .get() as { owner_chat_id: string; is_active: number; encrypted_token_b64u: string };
      assert.equal(legacyCustom.is_active, 0, 'Legacy unowned custom_webhook bot must be deactivated by migration 0003');
      assert.equal(legacyCustom.encrypted_token_b64u, '', 'Legacy unowned custom_webhook bot token must be wiped by migration 0003');

      const metaAfter0003 = migDb
        .prepare('SELECT schema_version FROM system_meta WHERE id = 1')
        .get() as { schema_version: number };
      assert.equal(metaAfter0003.schema_version, 3, 'Migration 0003 must advance system_meta.schema_version to 3');

      const migRec = migDb
        .prepare('SELECT version, name FROM schema_migrations WHERE version = 3')
        .get() as { version: number; name: string } | undefined;
      assert.ok(migRec && migRec.version === 3, 'Migration 0003 must record version 3 in schema_migrations');

      // Insert an owned custom_webhook row and re-run 0003 (idempotency + duplicate column name tolerance)
      migDb.exec(`
        INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, owner_chat_id, is_active, health_status, created_at, updated_at)
        VALUES ('owned_custom_1', 'OwnedCustom', 'custom_webhook', 'delivery', 'enc_owned_token', '99112233', 1, 'custom_webhook', 2000, 2000);
      `);
      const rerunRes = applyMigration0003Idempotent(migDb, mig0003Sql);
      assert.equal(rerunRes.duplicateColIgnored, 1, 'Re-running 0003 on DB with existing owner_chat_id must ignore only duplicate column name');
      const ownedAfterRerun = migDb
        .prepare("SELECT owner_chat_id, is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'owned_custom_1'")
        .get() as { owner_chat_id: string; is_active: number; encrypted_token_b64u: string };
      assert.equal(ownedAfterRerun.owner_chat_id, '99112233');
      assert.equal(ownedAfterRerun.is_active, 1, 'Idempotent 0003 re-run must preserve owned custom_webhook bots');
      assert.equal(ownedAfterRerun.encrypted_token_b64u, 'enc_owned_token');

      // Parity check with worker-modules/04-d1-database.js DDL & runtime hygiene UPDATE
      const d1ModSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/04-d1-database.js'), 'utf8');
      assert.ok(
        d1ModSrc.includes("UPDATE delivery_bots SET is_active = 0, encrypted_token_b64u = '', updated_at = ?1 WHERE zone = 'custom_webhook' AND COALESCE(owner_chat_id, '') = ''"),
        '04-d1-database.js ensureTeleportV1Schema must execute the exact same fail-closed hygiene UPDATE as migration 0003'
      );
      const ddlMatch = d1ModSrc.match(/"(CREATE TABLE IF NOT EXISTS delivery_bots \([^"]+\))"/);
      assert.ok(ddlMatch, '04-d1-database.js must contain delivery_bots CREATE TABLE DDL');

      const runtimeDb = new DatabaseSync(':memory:');
      try {
        runtimeDb.exec(`
          CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL, checksum_sha256 TEXT NOT NULL);
          CREATE TABLE system_meta (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL DEFAULT 1, db_epoch_id TEXT NOT NULL, current_key_version INTEGER NOT NULL DEFAULT 1, min_write_key_version INTEGER NOT NULL DEFAULT 1, catalog_revision_id INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
          ${ddlMatch[1]};
        `);
        const runtimeCols = (runtimeDb.prepare("PRAGMA table_info('delivery_bots')").all() as Array<{ name: string }>)
          .map((c) => c.name)
          .sort();
        const migratedCols = (migDb.prepare("PRAGMA table_info('delivery_bots')").all() as Array<{ name: string }>)
          .map((c) => c.name)
          .sort();
        assert.deepEqual(
          migratedCols,
          runtimeCols,
          'Migrated delivery_bots column schema must match 04-d1-database.js runtime DDL with 100% parity'
        );

        // Apply 0003 on top of runtime-bootstrapped DB (where owner_chat_id already exists)
        runtimeDb.exec(`
          INSERT INTO system_meta (id, schema_version, db_epoch_id, current_key_version, min_write_key_version, catalog_revision_id, updated_at)
          VALUES (1, 1, 'ep_runtime', 1, 1, 0, 1000);
          INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, owner_chat_id, is_active, health_status, created_at, updated_at)
          VALUES ('rt_unowned', 'RtUnowned', 'custom_webhook', 'delivery', 'enc_stale', '', 1, 'custom_webhook', 1000, 1000);
          INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, owner_chat_id, is_active, health_status, created_at, updated_at)
          VALUES ('rt_owned', 'RtOwned', 'custom_webhook', 'delivery', 'enc_valid', '55443322', 1, 'custom_webhook', 1000, 1000);
        `);
        const rtApply = applyMigration0003Idempotent(runtimeDb, mig0003Sql);
        assert.equal(rtApply.duplicateColIgnored, 1, 'Applying 0003 after runtime bootstrap must safely skip duplicate owner_chat_id column');
        const rtUnowned = runtimeDb
          .prepare("SELECT is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'rt_unowned'")
          .get() as { is_active: number; encrypted_token_b64u: string };
        const rtOwned = runtimeDb
          .prepare("SELECT is_active, encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'rt_owned'")
          .get() as { is_active: number; encrypted_token_b64u: string };
        const rtMeta = runtimeDb
          .prepare('SELECT schema_version FROM system_meta WHERE id = 1')
          .get() as { schema_version: number };
        assert.equal(rtUnowned.is_active, 0);
        assert.equal(rtUnowned.encrypted_token_b64u, '');
        assert.equal(rtOwned.is_active, 1);
        assert.equal(rtOwned.encrypted_token_b64u, 'enc_valid');
        assert.equal(rtMeta.schema_version, 3);
      } finally {
        runtimeDb.close();
      }
    } finally {
      migDb.close();
    }

    // Verify telegramIntegration.ts has NO hardcoded legacy default secret and fails closed
    const tgIntSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/telegramIntegration.ts'), 'utf8');
    const legacyDefaultToken = ['teleport', 'custom', 'hook', 'secret'].join('_');
    assert.equal(
      tgIntSrc.includes(legacyDefaultToken),
      false,
      'src/utils/telegramIntegration.ts must NOT contain hardcoded legacy default webhookSecret'
    );

    const {
      isValidCustomWebhookSecret,
      loadTelegramIntegrationConfig,
      registerCustomBotWebhook,
      KV_TELEGRAM_KEYS,
    } = await import('../src/utils/telegramIntegration.ts');

    assert.equal(isValidCustomWebhookSecret(''), false, 'Empty webhookSecret must be rejected');
    assert.equal(isValidCustomWebhookSecret('short_123'), false, 'Short (<16 char) webhookSecret must be rejected');
    assert.equal(isValidCustomWebhookSecret(legacyDefaultToken), false, 'Legacy default webhookSecret must be rejected');
    assert.equal(isValidCustomWebhookSecret('bad secret with spaces!'), false, 'Invalid chars in webhookSecret must be rejected');
    assert.equal(
      isValidCustomWebhookSecret('StrongCustomWebhookSecret_2026_Valid'),
      true,
      'Valid >=16-char [A-Za-z0-9_-] webhookSecret must be accepted'
    );

    // loadTelegramIntegrationConfig must default to '' and scrub legacy default from KV
    const defaultCfg = loadTelegramIntegrationConfig();
    assert.equal(defaultCfg.webhookSecret, '', 'Default TelegramBotConfig.webhookSecret must be empty string');
    const scrubbedCfg = loadTelegramIntegrationConfig({
      getAllItems: () => [{ key: KV_TELEGRAM_KEYS.WEBHOOK_SECRET, value: legacyDefaultToken }],
      setItemDirect: () => {},
    });
    assert.equal(scrubbedCfg.webhookSecret, '', 'Legacy default webhookSecret from KV must be scrubbed to empty string');

    // registerCustomBotWebhook must fail closed with 0 fetch calls for empty / short / legacy default secret
    const origFetch = globalThis.fetch;
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ ok: true, result: true, description: 'Webhook was set' }), { status: 200 });
    }) as typeof fetch;
    try {
      for (const badSec of ['', '   ', 'too_short', legacyDefaultToken]) {
        const res = await registerCustomBotWebhook(
          '123456:TEST_CUSTOM_BOT_TOKEN_XYZ',
          'https://kino.example.com/api/telegram/custom-webhook',
          badSec
        );
        assert.equal(res.ok, false, `registerCustomBotWebhook must fail closed for secret "${badSec}"`);
        assert.equal(fetchCount, 0, `registerCustomBotWebhook must make 0 fetch calls for invalid secret "${badSec}"`);
      }

      const okRes = await registerCustomBotWebhook(
        '123456:TEST_CUSTOM_BOT_TOKEN_XYZ',
        'https://kino.example.com/api/telegram/custom-webhook',
        'StrongCustomWebhookSecret_2026_Valid'
      );
      assert.equal(okRes.ok, true, 'registerCustomBotWebhook must succeed with valid strong secret');
      assert.equal(fetchCount, 1, 'registerCustomBotWebhook must call Telegram setWebhook exactly once on valid secret');
    } finally {
      globalThis.fetch = origFetch;
    }

    // Verify topbar elements (.search-bar, #heroHideBtn) were never removed or hidden
    const shellCss = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08a-2-tma-css-cinema-vars.js'), 'utf8') +
      fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08b-3-tma-css-polish-body-shell.js'), 'utf8');
    assert.ok(shellCss.includes('search-bar'), '.search-bar must remain present in TMA shell');
    assert.ok(shellCss.includes('heroHideBtn'), '#heroHideBtn must remain present in TMA shell');

    // Verify Android 10-15 BAL-safe update confirmation invariants in Kotlin source
    const updaterKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TeleportAppUpdater.kt'),
      'utf8'
    );
    const mainActKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/MainActivity.kt'),
      'utf8'
    );
    const manifestXml = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const updaterKtNoComments = updaterKt
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    assert.equal(
      updaterKtNoComments.includes('appContext.startActivity(') || updaterKtNoComments.includes('appCtx.startActivity('),
      false,
      'TeleportAppUpdater.kt must NEVER call background appContext.startActivity (blocked by Android 10-15 BAL)'
    );
    assert.ok(
      updaterKt.includes('PendingIntent.FLAG_IMMUTABLE') && updaterKt.includes('PendingIntent.getActivity('),
      'TeleportAppUpdater.kt must use immutable PendingIntent.getActivity for background confirmation notification'
    );
    assert.ok(
      updaterKt.includes('Manifest.permission.POST_NOTIFICATIONS') && updaterKt.includes('Build.VERSION_CODES.TIRAMISU'),
      'TeleportAppUpdater.kt must check POST_NOTIFICATIONS on Android 13+ (API 33+)'
    );
    assert.ok(
      updaterKt.includes('NotificationChannel(') && updaterKt.includes('scheduleCleanupStagedApks('),
      'TeleportAppUpdater.kt must create NotificationChannel and guarantee staged APK cleanup on disk executor'
    );
    assert.ok(
      mainActKt.includes('onInstallListenerForeground(') &&
        mainActKt.includes('onInstallListenerBackground(') &&
        mainActKt.includes('consumeDeferredConfirmIntent('),
      'MainActivity.kt must track foreground state in onStart/onStop and consume deferred confirm intents'
    );
    assert.ok(
      manifestXml.includes('android.permission.POST_NOTIFICATIONS'),
      'AndroidManifest.xml must declare POST_NOTIFICATIONS permission'
    );
  }
  console.log('[PASS] 33. delivery_bots ownership migration (0003), fail-closed custom webhookSecret, Android BAL contract & topbar intact');

  // 34. Custom-Bot Settings-Bundle Encryption, Debounce-Clear, webhookSecret Studio UI & Updater Lifecycle Hardening
  {
    const {
      generateCustomWebhookSecret,
      isValidCustomWebhookSecret,
    } = await import('../src/utils/telegramIntegration.ts');

    const sec1 = generateCustomWebhookSecret();
    const sec2 = generateCustomWebhookSecret();
    assert.ok(isValidCustomWebhookSecret(sec1), `Generated webhookSecret "${sec1}" must pass validation`);
    assert.ok(isValidCustomWebhookSecret(sec2), `Generated webhookSecret "${sec2}" must pass validation`);
    assert.notEqual(sec1, sec2, 'CSPRNG generateCustomWebhookSecret must produce unique values');
    assert.ok(sec1.length >= 24 && /^[A-Za-z0-9_-]+$/.test(sec1), 'Generated secret must be >= 24 Base64URL chars');

    const inspectorSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ResponseInspector.tsx'), 'utf8');
    const kvMgrSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/KVStorageManager.tsx'), 'utf8');
    assert.ok(
      inspectorSrc.includes('inspector-webhook-secret') &&
        inspectorSrc.includes('generateCustomWebhookSecret') &&
        inspectorSrc.includes('isValidCustomWebhookSecret'),
      'ResponseInspector.tsx must expose webhookSecret input, CSPRNG generator, and validation guard'
    );
    assert.ok(
      kvMgrSrc.includes('kv-modal-webhook-secret') &&
        kvMgrSrc.includes('generateCustomWebhookSecret') &&
        kvMgrSrc.includes('isValidCustomWebhookSecret'),
      'KVStorageManager.tsx must expose webhookSecret input, CSPRNG generator, and validation guard'
    );

    const bundlesSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/03c-telegram-kv-user-bundles.js'), 'utf8');
    const webhookRouterSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/07d-webhook-router-dispatch.js'), 'utf8');
    const stageEpSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/08f-1-tma-js-detail-stage-episodes.js'), 'utf8');
    assert.ok(
      bundlesSrc.includes('stripPlaintextCustomBotTokenFromSettings') &&
        bundlesSrc.includes('loadOwnerCustomBotTokenFromD1'),
      '03c-telegram-kv-user-bundles.js must strip plaintext customBotToken and load encrypted token from D1'
    );
    assert.ok(
      webhookRouterSrc.includes('loadOwnerCustomBotTokenFromD1(') &&
        !webhookRouterSrc.includes('curDeliv.customBotToken'),
      '07d-webhook-router-dispatch.js must load custom bot token via loadOwnerCustomBotTokenFromD1 instead of plaintext curDeliv.customBotToken'
    );
    assert.ok(
      stageEpSrc.includes('pendingClearCustomBotTokenSync'),
      '08f-1-tma-js-detail-stage-episodes.js must preserve sticky clearCustomBotToken across debounced saves'
    );

    const updaterKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TeleportAppUpdater.kt'),
      'utf8'
    );
    const mainActKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/MainActivity.kt'),
      'utf8'
    );
    const settingsKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/MainActivitySettingsAndUploader.kt'),
      'utf8'
    );
    assert.ok(
      updaterKt.includes('PENDING_SESSION_TTL_MS') &&
        updaterKt.includes('ACTION_APK_UPDATE_CONFIRM_DISMISSED') &&
        updaterKt.includes('setDeleteIntent(') &&
        updaterKt.includes('PendingIntent.FLAG_NO_CREATE'),
      'TeleportAppUpdater.kt must enforce deferred confirm TTL, deleteIntent dismissal, and PendingIntent revocation'
    );
    const handleOutcomeStart = mainActKt.indexOf('internal fun handleVerifiedApkInstallOutcome(');
    const handleOutcomeEnd = mainActKt.indexOf('internal fun launchVerifiedApkInstallFlow(', handleOutcomeStart);
    assert.ok(handleOutcomeStart > 0 && handleOutcomeEnd > handleOutcomeStart, 'handleVerifiedApkInstallOutcome must exist in MainActivity.kt');
    const handleOutcomeBody = mainActKt.slice(handleOutcomeStart, handleOutcomeEnd);
    assert.ok(
      !handleOutcomeBody.includes('mainHandler.post'),
      'MainActivity.kt handleVerifiedApkInstallOutcome must not re-hop install callbacks onto mainHandler'
    );
    assert.ok(
      settingsKt.includes('requestPostNotificationsPermissionIfNeeded()'),
      'MainActivitySettingsAndUploader.kt must request POST_NOTIFICATIONS permission in the APK update flow'
    );
  }
  console.log('[PASS] 34. Custom-bot bundle encryption, debounce-clear, webhookSecret Studio UI & Android updater lifecycle invariants');

  // 35. Fire TV / Android TV Performance & Responsiveness Guards (Zero body:has(), GPU blur override, spatial cache & deferred detail body flush)
  {
    const cssCinemaVars = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08a-2-tma-css-cinema-vars.js'), 'utf8');
    const cssDetailTv = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08b-2-tma-css-detail-modals-tv.js'), 'utf8');
    const cssPolish = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08b-3-tma-css-polish-body-shell.js'), 'utf8');
    const domLifecycle = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08c-1a-tma-js-bootstrap-dom-lifecycle.js'), 'utf8');
    const spatialCore = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08k-1-tma-js-spatial-focus-core.js'), 'utf8');
    const spatialMove = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08k-2-tma-js-spatial-dpad-movement.js'), 'utf8');
    const spatialKb = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08k-3-tma-js-spatial-shortcuts-keyboard.js'), 'utf8');
    const detailStage = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08f-1-tma-js-detail-stage-episodes.js'), 'utf8');
    const detailTrailer = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08e-3-tma-js-detail-stage-trailer.js'), 'utf8');
    const rightMenu = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules/08c-4-tma-js-account-2fa-pairing.js'), 'utf8');

    assert.ok(!/body:has\(/.test(cssCinemaVars), '08a-2 must not contain document-wide body:has() selectors');
    assert.ok(!/body:has\(/.test(cssDetailTv), '08b-2 must not contain document-wide body:has() selectors');
    assert.ok(!/body:has\(/.test(cssPolish), '08b-3 must not contain document-wide body:has() selectors');
    assert.ok(
      cssDetailTv.includes('body:not([data-device="tv"]).kb-nav-active :is(#appRoot, #appRoot *'),
      '08b-2 must scope universal kb-nav-active wildcard away from TV devices'
    );
    assert.ok(
      cssPolish.includes('body[data-device="tv"] .detail-hero-stage.is-poster-blur-backdrop .detail-backdrop-layer') &&
        cssPolish.includes('contain: layout style;'),
      '08b-3 must disable full-viewport poster blur(22px) and add layout/style containment on TV'
    );
    assert.ok(
      domLifecycle.includes('getTpSharedDomParserClient') &&
        domLifecycle.includes('syncTelePortBodyUiStateClassesClient') &&
        domLifecycle.includes('TP_SAFE_HTML_BLOCKED_TAGS_CLIENT') &&
        domLifecycle.includes('TP_SVG_ALLOWED_TAGS_CLIENT'),
      '08c-1a must reuse shared DOMParser with intact sanitization and expose syncTelePortBodyUiStateClassesClient'
    );
    assert.ok(
      spatialCore.includes('function clearSpatialRectCacheOnly()') &&
        spatialCore.includes('const ancVisCache = new WeakMap()') &&
        spatialCore.includes('if (isSidebarScope)'),
      '08k-1 must split rect-only cache invalidation, cache ancestor visibility via WeakMap, and fast-path sidebar focusables'
    );
    const sbRowIdx = spatialMove.indexOf('const groupSidebarItemsIntoRows = (container) => {');
    const sbRowBody = sbRowIdx > 0 ? spatialMove.slice(sbRowIdx, sbRowIdx + 500) : '';
    const rmCtrlIdx = spatialMove.indexOf('const getSubPanelControlElements = () => {');
    const rmCtrlBody = rmCtrlIdx > 0 ? spatialMove.slice(rmCtrlIdx, rmCtrlIdx + 350) : '';
    assert.ok(
      spatialMove.includes('clearSpatialRectCacheOnly()') &&
        sbRowBody.length > 0 &&
        !sbRowBody.includes('querySelectorAll(FOCUSABLE_SELECTOR)') &&
        rmCtrlBody.length > 0 &&
        !rmCtrlBody.includes('querySelectorAll(FOCUSABLE_SELECTOR)') &&
        spatialMove.includes('CARD_ENTER_HOLD_VISUAL_DELAY_MS'),
      '08k-2 must preserve focusables cache across D-Pad steps and partition list without redundant left/right sidebar querySelectorAll'
    );
    assert.ok(
      spatialKb.includes('cardEnterHoldVisualTimer') && spatialKb.includes('_lastCardSpatialClickAt'),
      '08k-3 must defer .is-enter-holding visual class on quick card taps and guard against rapid duplicate card clicks'
    );
    assert.ok(
      detailStage.includes('window.flushPendingDetailBodyMountClient') &&
        detailStage.includes('window.cancelPendingDetailBodyMountClient') &&
        detailTrailer.includes('window.flushPendingDetailBodyMountClient()') &&
        rightMenu.includes('window.cancelPendingDetailBodyMountClient()'),
      'Detail modal deferred Zone-1 body mount on TV/Lite must flush synchronously on Zone-1 transition and cancel on close/hydration'
    );
  }
  console.log('[PASS] 35. Fire TV / Android TV GPU, CSS, spatial cache & deferred detail-body performance invariants');

  // 36. Flatpak Setup Studio User & Session Cockpit (sort_cockpit_entries 6 modes, filters, keyword search, pills & 30d admin-logout exclusion)
  {
    const pyCockpitScript = `
import sys, time
sys.path.insert(0, sys.argv[1])
from studio_modules.helpers_diagnostics import (
    STUDIO_CSS,
    sort_cockpit_entries,
    filter_cockpit_users_and_devices,
    device_status_pill_info,
    count_user_revocations_30d,
    is_orphan_br_placeholder,
    translate_teleport_cli_error,
)

assert ".tp-pill-accent" in STUDIO_CSS

contacts = {
    "u_member": {"label": "Zoe", "tg_id": "1003"},
    "u_admin": {"label": "anna", "tg_id": "1001"},
    "u_no_nick": {"tg_id": "5555"},
}

u_member = {
    "user_hash": "u_member",
    "role": "member",
    "status": "shadow_quarantine",
    "created_at": 3000,
    "has_br_password": True,
    "has_recovery_vault": False,
    "devices": [
        {"device_id": "d1", "device_name": "Phone", "device_tier": "trusted", "is_revoked": False, "has_current_key_envelope": True, "last_seen_at": 5000, "revoked_at": 0},
        {"device_id": "d2", "device_name": "TV", "device_tier": "leaf", "is_revoked": False, "has_current_key_envelope": False, "last_seen_at": 4000, "revoked_at": 0},
        {"device_id": "d3", "device_name": "Tablet", "device_tier": "leaf", "is_revoked": True, "revoked_by_admin": True, "last_seen_at": 9000, "revoked_at": 9000},
    ],
}
u_admin = {
    "user_hash": "u_admin",
    "role": "admin",
    "status": "active",
    "created_at": 1000,
    "has_br_password": False,
    "has_recovery_vault": True,
    "devices": [
        {"device_id": "d4", "device_name": "AdminMac", "device_tier": "trusted", "is_revoked": False, "has_current_key_envelope": True, "last_seen_at": 8000, "revoked_at": 0},
    ],
}
u_trusted = {
    "user_hash": "u_trusted",
    "role": "trusted",
    "status": "revoked",
    "created_at": 2000,
    "has_br_password": True,
    "has_recovery_vault": True,
    "devices": [
        {"device_id": "d5", "device_name": "FireTV", "device_tier": "leaf", "is_revoked": True, "is_banned_globally": True, "last_seen_at": 7000, "revoked_at": 7000},
    ],
}
u_no_nick = {
    "user_hash": "u_no_nick",
    "role": "member",
    "status": "active",
    "created_at": 4000,
    "has_br_password": False,
    "has_recovery_vault": False,
    "devices": [],
}
u_orphan = {
    "user_hash": "br_" + "a" * 24,
    "role": "member",
    "status": "active",
    "created_at": 500,
    "has_br_password": False,
    "has_recovery_vault": False,
    "devices": [],
}
u_br_pw = {
    "user_hash": "br_" + "b" * 24,
    "role": "member",
    "status": "active",
    "created_at": 600,
    "has_br_password": True,
    "has_recovery_vault": False,
    "devices": [],
}

entries = [(u, u["devices"]) for u in (u_member, u_admin, u_trusted, u_no_nick)]

assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "last_active")] == ["u_member", "u_admin", "u_trusted", "u_no_nick"]
assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "name_asc")] == ["u_no_nick", "u_admin", "u_trusted", "u_member"]
assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "role")] == ["u_admin", "u_trusted", "u_no_nick", "u_member"]
assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "status")] == ["u_admin", "u_no_nick", "u_member", "u_trusted"]
assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "devices_desc")] == ["u_member", "u_admin", "u_trusted", "u_no_nick"]
assert [u["user_hash"] for u, _ in sort_cockpit_entries(entries, contacts, "newest")] == ["u_no_nick", "u_member", "u_trusted", "u_admin"]

assert is_orphan_br_placeholder(u_orphan) is True
assert is_orphan_br_placeholder(u_br_pw) is False

all_users = [u_member, u_admin, u_trusted, u_no_nick, u_orphan, u_br_pw]
assert set(u["user_hash"] for u, _ in filter_cockpit_users_and_devices(all_users, contacts, "has_password", "")) == {"u_member", "u_trusted", u_br_pw["user_hash"]}
assert [u["user_hash"] for u, _ in filter_cockpit_users_and_devices(all_users, contacts, "quarantine", "")] == ["u_member"]
assert [u["user_hash"] for u, _ in filter_cockpit_users_and_devices(all_users, contacts, "banned", "")] == ["u_trusted"]
assert [u["user_hash"] for u, _ in filter_cockpit_users_and_devices(all_users, contacts, "orphans", "")] == [u_orphan["user_hash"]]
assert [(u["user_hash"], [d["device_id"] for d in ds]) for u, ds in filter_cockpit_users_and_devices(all_users, contacts, "waiting", "")] == [("u_member", ["d2"])]
assert dict((u["user_hash"], [d["device_id"] for d in ds]) for u, ds in filter_cockpit_users_and_devices(all_users, contacts, "active", "")) == {"u_member": ["d1"], "u_admin": ["d4"]}
assert dict((u["user_hash"], [d["device_id"] for d in ds]) for u, ds in filter_cockpit_users_and_devices(all_users, contacts, "revoked", "")) == {"u_member": ["d3"], "u_trusted": ["d5"]}

# German keyword search (device_tier & badge keywords)
tier_hits = dict((u["user_hash"], [d["device_id"] for d in ds]) for u, ds in filter_cockpit_users_and_devices(all_users, contacts, "all", "hauptgerät"))
assert tier_hits == {"u_member": ["d1"], "u_admin": ["d4"]}, f"tier search failed: {tier_hits}"
pw_hits = [u["user_hash"] for u, _ in filter_cockpit_users_and_devices(all_users, contacts, "all", "tresor-backup")]
assert set(pw_hits) == {"u_admin", "u_trusted"}, f"vault search failed: {pw_hits}"

assert device_status_pill_info({"is_revoked": True, "is_banned_globally": True})[0] == "Dauerhaft gebannt"
assert device_status_pill_info({"is_revoked": True, "is_banned_globally": False})[0] == "Ausgeloggt"
assert device_status_pill_info({"is_revoked": False, "has_current_key_envelope": True})[0] == "Aktiv"
assert device_status_pill_info({"is_revoked": False, "has_current_key_envelope": False})[0] == "Wartet"

now_ms = int(time.time() * 1000)
used_30d, max_30d = count_user_revocations_30d({
    "devices": [
        {"is_revoked": True, "revoked_by_admin": True, "revoked_at": now_ms - 1000},
        {"is_revoked": True, "revoked_by_admin": False, "revoked_at": now_ms - 1000},
    ]
}, now_ms=now_ms)
assert used_30d == 1 and max_30d == 2

assert "ausgeloggt" in translate_teleport_cli_error("DEVICE_NOT_FOUND_OR_" + "ALREADY_REVOKED").lower()
assert "30-tage" in translate_teleport_cli_error("MAX_REVOCATIONS_" + "30D_REACHED").lower()
assert "ausloggen" in translate_teleport_cli_error("MISSING_REMOVE_DEVICE_" + "ARGS").lower()
assert "aller geräte" in translate_teleport_cli_error("MISSING_LOGOUT_ALL_" + "ARGS").lower()
print("COCKPIT_PY_OK")
`;
    const pyCockpitOut = execFileSync(
      'python3',
      ['-c', pyCockpitScript, path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app')],
      { encoding: 'utf8' }
    );
    assert.ok(pyCockpitOut.includes('COCKPIT_PY_OK'), `Cockpit Python checks failed: ${pyCockpitOut}`);
  }
  console.log('[PASS] 36. Flatpak Cockpit 6-mode sort, account/device filters, German keyword search, session pills & 30d admin-logout exclusion');

  // 37. TMA UX/UI hardening: Playlist Creator wheel/touch unlock, Genre overlay flex-ellipsis & opaque light theme,
  //     Right-Sidebar Merkliste type-to-search, and Cover Overview filter/sort contradiction guards.
  {
    const wishlistGridSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'), 'utf8');
    const detailSeasonsSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-4-tma-js-detail-similar-seasons.js'), 'utf8');
    const cinemaVarsSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'), 'utf8');
    const polishShellSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
    const shortcutsSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08k-3-tma-js-spatial-shortcuts-keyboard.js'), 'utf8');
    const filtersSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-1-tma-js-discover-provider-filters.js'), 'utf8');
    const gridSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-2-tma-js-search-collections-grid.js'), 'utf8');

    assert.ok(
      wishlistGridSrc.includes('function isOverlayAboveSideMenuOpenClient(ev)') &&
        wishlistGridSrc.includes('if (isOverlayAboveSideMenuOpenClient(ev)) return false;'),
      'Side-menu wheel/touch lock must yield when a submodal/overlay (Playlist Creator) is open'
    );
    assert.ok(
      detailSeasonsSrc.includes('if (document.getElementById("subModalOverlayRoot")?.firstElementChild) return;'),
      'Detail modal wheel handler must yield when subModalOverlayRoot is open'
    );
    assert.ok(
      cinemaVarsSrc.includes('.genre-overlay-chip > span {') &&
        cinemaVarsSrc.includes('text-overflow: ellipsis;') &&
        cinemaVarsSrc.includes('minmax(min(calc(154px * var(--scale-text, 1)), 100%), 1fr)'),
      'Genre overlay must scale grid columns with --scale-text and apply ellipsis on inner <span>'
    );
    assert.ok(
      polishShellSrc.includes('body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .search-genre-dropdown-overlay {\n        background: #ffffff;'),
      'Light theme lite-mode must keep Genre overlay fully opaque #ffffff'
    );
    assert.ok(
      shortcutsSrc.includes('const rmSubOpenForType = Boolean(elevForKeys.classList.contains("has-subpanel") && rmSub && rmSub.offsetParent !== null);') &&
        shortcutsSrc.includes('const rmQ = rmSubOpenForType ? document.getElementById("rmQueryInput") : null;'),
      'Right-sidebar Merkliste open subpanel must route printable typing straight into #rmQueryInput'
    );
    assert.ok(
      gridSrc.includes("const trendModeOptionLabel = isLocalCatalogOnlyDiscover") &&
        gridSrc.includes("? (isVipActive ? 'Alle VIP' : 'Archiv')") &&
        gridSrc.includes("const isNonStreamSearchScope = Boolean(state.isSearchMode && (curScope === 'person' || curScope === 'collection'));"),
      'Cover Overview must avoid contradictory Trending+Archiv labels and hide stream controls on person/collection search'
    );

    // Pure logic evaluation of filter/sort helpers extracted from 08e-1
    const fnStart = filtersSrc.indexOf('function isLocalCatalogOnlyDiscoverClient(');
    const fnEnd = filtersSrc.indexOf('function selectMode(', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'Filter/sort helper block must be present in 08e-1');
    const helperCode = filtersSrc.slice(fnStart, fnEnd);
    const runFilterHarness = (stateObj: any, isVip: boolean) => {
      const harness = new Function(
        'state',
        'isCurrentUserVip',
        'getActiveQuickQualityClient',
        `${helperCode}
        return {
          isLocalOnly: isLocalCatalogOnlyDiscoverClient(),
          defaultSpec: resolveCatalogDefaultSortSpecClient(),
          sanitize: (v, m) => sanitizeSortForCurrentContextClient(v, m),
          top10: shouldShowTop10RankBadgesClient()
        };`
      );
      return harness(
        stateObj,
        () => isVip,
        (s: any) => String(s?.quickFilterQuality || (s?.quickFilter4k ? '4k' : ''))
      );
    };

    const vipTrend = runFilterHarness(
      { isSearchMode: false, currentView: 'discover', mode: 'trend', sort: 'default', genreId: 'all', settings: { onlyVipStreams: true } },
      true
    );
    assert.equal(vipTrend.isLocalOnly, true);
    assert.equal(vipTrend.defaultSpec.sortKey, 'added_desc');
    assert.equal(vipTrend.top10, false, 'VIP archive must not display #1..#10 Trending badges');

    const vipTop = runFilterHarness(
      { isSearchMode: false, currentView: 'discover', mode: 'top', sort: 'default', genreId: 'all', settings: { onlyVipStreams: true } },
      true
    );
    assert.equal(vipTop.defaultSpec.sortKey, 'rating_desc', 'VIP + Top Bewertet must default to rating_desc, not added_desc');

    const plainTrend = runFilterHarness(
      { isSearchMode: false, currentView: 'discover', mode: 'trend', sort: 'default', genreId: 'all', settings: { onlyVipStreams: false } },
      true
    );
    assert.equal(plainTrend.isLocalOnly, false);
    assert.equal(plainTrend.defaultSpec.label, 'Trending');
    assert.equal(plainTrend.top10, true);
    assert.equal(plainTrend.sanitize('year_asc', 'trend'), 'default', 'Unfiltered Trending must drop stale hidden sort');
    assert.equal(plainTrend.sanitize('added_desc', 'trend'), 'default', 'Non-VIP Trending must drop added_desc');

    const trendResorted = runFilterHarness(
      { isSearchMode: false, currentView: 'discover', mode: 'trend', sort: 'rating_desc', genreId: '28', settings: { onlyVipStreams: false } },
      true
    );
    assert.equal(trendResorted.top10, false, 'Re-sorted Trending must hide #1..#10 rank badges');

    const qualityOnly = runFilterHarness(
      { isSearchMode: false, currentView: 'discover', mode: 'trend', sort: 'default', genreId: 'all', settings: { onlyVipStreams: false, quickFilterQuality: '4k' } },
      true
    );
    assert.equal(qualityOnly.isLocalOnly, true);
    assert.equal(qualityOnly.defaultSpec.sortKey, 'added_desc');
    assert.equal(qualityOnly.top10, false);
    assert.equal(qualityOnly.sanitize('added_asc', 'trend'), 'added_asc');
  }
  console.log('[PASS] 37. Playlist Creator scroll unlock, Genre overlay typography, Merkliste type-to-search & Cover Overview filter/sort guards');

  // 38. Welten & Reihen bleed-free compact button, Cover Overview swipe/wheel sidebars + symmetric D-Pad close, & Smart Single-Row Hero/Detail Action Bars (Abspielen + Trailer simultaneously)
  {
    const cssCinema = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08a-2-tma-css-cinema-vars.js'), 'utf8');
    const cssHero = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08b-1-tma-css-hero-player.js'), 'utf8');
    const cssDetail = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08b-2-tma-css-detail-modals-tv.js'), 'utf8');
    const jsSearchGrid = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08e-2-tma-js-search-collections-grid.js'), 'utf8');
    const jsGestures = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
    const jsSpatialMove = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08k-2-tma-js-spatial-dpad-movement.js'), 'utf8');
    const jsHeroControls = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08d-2-tma-js-hero-slider-controls.js'), 'utf8');
    const jsDetailStage = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08f-1-tma-js-detail-stage-episodes.js'), 'utf8');

    // 38a. Welten & Reihen compact sizing & bleed-free inset focus ring
    assert.ok(jsSearchGrid.includes('ff-worlds-btn'), 'Cover Overview Welten & Reihen button must carry ff-worlds-btn class');
    assert.ok(cssCinema.includes('#sidebarFranchisesBtn') && cssCinema.includes('white-space: nowrap'), 'Sidebar Welten & Reihen button must stay compact single-line');
    assert.ok(cssHero.includes('.ff-controls-grid > .btn.ff-worlds-btn') && cssHero.includes('outline-offset: -2px'), 'ff-controls-grid buttons must use compact sizing and inset bleed-free outline');
    assert.ok(cssDetail.includes('.ff-controls-grid > .btn.blue:is(.spatial-focus, :focus-visible)') && cssDetail.includes('inset 0 0 0 2px'), 'Selected blue button in ff-controls-grid must override 5px outset bleed with inset ring');

    // 38b. Cover Overview horizontal touch swipe & wheel scroll (excluding Hero Slider) + symmetric D-Pad close
    assert.ok(jsGestures.includes('const isCoverOverviewSidebarGestureTarget = (targetEl) =>'), 'Cover Overview gesture guard helper must exist');
    assert.ok(jsGestures.includes('#heroStageEl, .hero, .hero-stage-wrap'), 'Hero Slider must be strictly excluded from Cover Overview sidebar swipe/wheel gestures');
    assert.ok(jsGestures.includes('mode: "cover-swipe"'), 'Cover Overview touch swipe must open left/right sidebars');
    assert.ok(jsGestures.includes('document.addEventListener("wheel"'), 'Cover Overview horizontal wheel scroll must open/close sidebars');
    assert.ok(jsSpatialMove.includes('window._tpSidebarOpenedByEdgeAt'), 'Opening sidebar from grid edge must record timestamp for repeat-key anti-bounce');
    assert.ok(jsSpatialMove.includes('closeLeftSidebarToCatalogFromEdge()'), 'Left key at left edge of Left Sidebar must symmetrically close it');
    assert.ok(jsSpatialMove.includes('if (isRepeatEvent && (Date.now() - (window._tpSidebarOpenedByEdgeAt || 0) < 320))'), 'Right/Left symmetric sidebar close must include repeat anti-bounce guard');

    // 38c. Single-row zero-jump CSS & Detail trailer availability fix
    assert.ok(/\.hero-actions-box\s*\{[^}]*flex-wrap:\s*nowrap/s.test(cssHero), '.hero-actions-box must use flex-wrap: nowrap to prevent vertical jump');
    assert.ok(/\.detail-action-primary-group\s*\{[^}]*flex-wrap:\s*nowrap/s.test(cssDetail), '.detail-action-primary-group must use flex-wrap: nowrap to prevent vertical jump');
    assert.ok(cssHero.includes(':is(.hero-actions-box, .detail-action-primary-group).is-icon-secondary > .act-btn-secondary .act-btn-label'), 'Stage 2 must collapse only secondary button labels so Abspielen & Trailer remain simultaneously visible');
    assert.ok(jsDetailStage.includes('const isTrailerExplicitlyMissing = Boolean(') && jsDetailStage.includes('const hasVerifiedDetailTrailer = isSeedOnly ? true : !isTrailerExplicitlyMissing'), 'Detail view must not hide Trailer next to Abspielen while trailer lookup is pending');

    // 38d. Execute syncSmartActionBarLayoutClient & resolveHeroSlideV1PlayInfoClient behaviorally
    const smartStart = jsHeroControls.indexOf('function syncSmartActionBarLayoutClient(boxEl)');
    const smartEnd = jsHeroControls.indexOf('window.syncSmartActionBarLayoutClient = syncSmartActionBarLayoutClient;');
    assert.ok(smartStart > 0 && smartEnd > smartStart, 'syncSmartActionBarLayoutClient must exist in 08d-2');
    const smartFnSrc = jsHeroControls.slice(smartStart, smartEnd);

    type FakeEl = {
      id: string;
      isConnected: boolean;
      hidden: boolean;
      style: { display: string };
      attrs: Record<string, string>;
      classes: Set<string>;
      children: FakeEl[];
      parentElement: FakeEl | null;
      textContent: string;
      clientWidth: number;
      scrollWidth: number;
      classList: {
        add: (...c: string[]) => void;
        remove: (...c: string[]) => void;
        toggle: (c: string, f?: boolean) => boolean;
        contains: (c: string) => boolean;
      };
      getAttribute: (k: string) => string | null;
      setAttribute: (k: string, v: string) => void;
      removeAttribute: (k: string) => void;
      querySelector: (sel: string) => FakeEl | null;
      querySelectorAll: (sel: string) => FakeEl[];
      appendChild: (el: FakeEl) => FakeEl;
      insertBefore: (el: FakeEl, ref: FakeEl | null) => FakeEl;
      firstChild: FakeEl | null;
    };

    const makeEl = (id: string, classes: string[] = [], attrs: Record<string, string> = {}, text = ''): FakeEl => {
      const cls = new Set(classes);
      const el: FakeEl = {
        id,
        isConnected: true,
        hidden: false,
        style: { display: '' },
        attrs: { ...attrs },
        classes: cls,
        children: [],
        parentElement: null,
        textContent: text,
        clientWidth: 640,
        scrollWidth: 400,
        classList: {
          add: (...c) => c.forEach((x) => cls.add(x)),
          remove: (...c) => c.forEach((x) => cls.delete(x)),
          toggle: (c, f) => {
            const on = f === undefined ? !cls.has(c) : Boolean(f);
            if (on) cls.add(c);
            else cls.delete(c);
            return on;
          },
          contains: (c) => cls.has(c),
        },
        getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
        setAttribute: (k, v) => {
          el.attrs[k] = String(v);
        },
        removeAttribute: (k) => {
          delete el.attrs[k];
        },
        querySelector: (sel) => {
          if (sel === '.act-btn-label') return el.children.find((c) => c.classes.has('act-btn-label')) || null;
          return null;
        },
        querySelectorAll: (sel) => {
          if (sel === '.act-btn-primary-pair[data-full-label]') {
            return el.children.filter((c) => c.classes.has('act-btn-primary-pair') && 'data-full-label' in c.attrs);
          }
          if (sel === '.act-btn-primary-pair[data-short-label]') {
            return el.children.filter((c) => c.classes.has('act-btn-primary-pair') && 'data-short-label' in c.attrs);
          }
          if (sel === '[data-tp-auto-overflow="1"]') {
            return el.children.filter((c) => c.attrs['data-tp-auto-overflow'] === '1');
          }
          return [];
        },
        appendChild: (child) => {
          if (child.parentElement) {
            child.parentElement.children = child.parentElement.children.filter((x) => x !== child);
          }
          child.parentElement = el;
          el.children.push(child);
          return child;
        },
        insertBefore: (child, ref) => {
          if (child.parentElement) {
            child.parentElement.children = child.parentElement.children.filter((x) => x !== child);
          }
          child.parentElement = el;
          const idx = ref ? el.children.indexOf(ref) : -1;
          if (idx >= 0) el.children.splice(idx, 0, child);
          else el.children.push(child);
          return child;
        },
        get firstChild() {
          return el.children[0] || null;
        },
      };
      return el;
    };

    const detailBar = makeEl('detailActionPrimaryGroupEl', ['detail-action-primary-group']);
    const moreBox = makeEl('modalMoreActionsBox', []);
    const playBtn = makeEl('detailPrimaryPlayBtn', ['detail-btn-play-white', 'act-btn-primary-pair'], {
      'data-act-order': '0',
      'data-full-label': 'Weiter: S01 · E02',
      'data-short-label': 'S01·E02',
    });
    const playLbl = makeEl('', ['act-btn-label'], {}, 'Weiter: S01 · E02');
    playBtn.appendChild(playLbl);
    const trBtn = makeEl('detailTrailerBtn', ['detail-btn-glass', 'act-btn-primary-pair'], { 'data-act-order': '1' });
    const wlBtn = makeEl('modalWishlistBtn', ['detail-btn-glass', 'act-btn-secondary'], { 'data-act-order': '2' });
    const delivBtn = makeEl('detailDeliveryChipBtn', ['detail-btn-glass', 'act-btn-secondary'], { 'data-act-order': '3' });
    const plBtn = makeEl('modalDetailPlaylistBtn', ['detail-btn-glass', 'act-btn-secondary'], { 'data-act-order': '4' });
    const castBtn = makeEl('detailCastToTvBtn', ['detail-btn-glass', 'act-btn-secondary'], { 'data-act-order': '5' });
    const moreBtn = makeEl('modalMoreActionsBtn', ['detail-btn-glass', 'act-btn-secondary'], { 'data-act-order': '7' });
    [playBtn, trBtn, wlBtn, delivBtn, plBtn, castBtn, moreBtn].forEach((b) => detailBar.appendChild(b));

    // Compute dynamic scrollWidth from active classes, primary label length, and child count
    Object.defineProperty(detailBar, 'scrollWidth', {
      get() {
        const isCompact = detailBar.classes.has('is-compact-row');
        const isIconSec = detailBar.classes.has('is-icon-secondary');
        const isUltra = detailBar.classes.has('is-ultra-compact');
        const gap = isUltra ? 5 : isCompact ? 6 : 10;
        let total = 0;
        detailBar.children.forEach((c, idx) => {
          if (idx > 0) total += gap;
          if (c.classes.has('act-btn-primary-pair')) {
            if (c.id === 'detailPrimaryPlayBtn') {
              total += playLbl.textContent === 'S01·E02' ? (isUltra ? 88 : 104) : (isCompact ? 168 : 184);
            } else {
              total += isUltra ? 76 : isCompact ? 88 : 96;
            }
          } else {
            total += isUltra ? 38 : isIconSec ? 42 : isCompact ? 92 : 104;
          }
        });
        return total;
      },
    });

    const idMap: Record<string, FakeEl> = {
      detailActionPrimaryGroupEl: detailBar,
      modalMoreActionsBox: moreBox,
      detailPrimaryPlayBtn: playBtn,
      detailTrailerBtn: trBtn,
      modalWishlistBtn: wlBtn,
      detailDeliveryChipBtn: delivBtn,
      modalDetailPlaylistBtn: plBtn,
      detailCastToTvBtn: castBtn,
      modalMoreActionsBtn: moreBtn,
    };
    const fakeDoc = { getElementById: (id: string) => idMap[id] || null };
    const syncSmart = new Function('document', 'ResizeObserver', 'requestAnimationFrame', `${smartFnSrc}\nreturn syncSmartActionBarLayoutClient;`)(
      fakeDoc,
      undefined,
      undefined
    );

    // Wide desktop: Stage 0 (no compact/icon classes)
    detailBar.clientWidth = 900;
    syncSmart(detailBar);
    assert.equal(detailBar.classes.has('is-compact-row'), false);
    assert.equal(detailBar.classes.has('is-icon-secondary'), false);
    assert.equal(playLbl.textContent, 'Weiter: S01 · E02');
    assert.equal(moreBox.children.length, 0);

    // Narrow mobile (360px): collapses secondary labels, shortens resume label, moves optional secondary buttons into #modalMoreActionsBox while keeping Abspielen + Trailer side-by-side!
    detailBar.clientWidth = 360;
    syncSmart(detailBar);
    assert.equal(detailBar.classes.has('is-compact-row'), true);
    assert.equal(detailBar.classes.has('is-icon-secondary'), true);
    assert.equal(playLbl.textContent, 'S01·E02', 'Long resume label must shorten on tight mobile row');
    assert.equal(playBtn.parentElement, detailBar, 'Abspielen must stay in primary row');
    assert.equal(trBtn.parentElement, detailBar, 'Trailer must stay simultaneously visible in primary row');
    assert.equal(wlBtn.parentElement, detailBar, 'Speichern must stay in primary row');
    assert.equal(moreBtn.parentElement, detailBar, 'Mehr button must stay in primary row');
    assert.ok(moreBox.children.length >= 1, 'Optional secondary buttons must overflow into #modalMoreActionsBox when narrow');
    assert.equal(moreBtn.classes.has('has-overflow-items'), true, '#modalMoreActionsBtn must show overflow indicator dot');
    assert.ok(detailBar.scrollWidth <= detailBar.clientWidth + 2, 'Row must fit single-line without wrapping/overflow');

    // Widen back to desktop: all overflowed buttons & full label must restore cleanly in order!
    detailBar.clientWidth = 900;
    syncSmart(detailBar);
    assert.equal(moreBox.children.length, 0, 'Overflowed buttons must restore when viewport widens');
    assert.equal(moreBtn.classes.has('has-overflow-items'), false);
    assert.equal(playLbl.textContent, 'Weiter: S01 · E02');
    assert.deepEqual(
      detailBar.children.map((c) => c.id),
      ['detailPrimaryPlayBtn', 'detailTrailerBtn', 'modalWishlistBtn', 'detailDeliveryChipBtn', 'modalDetailPlaylistBtn', 'detailCastToTvBtn', 'modalMoreActionsBtn'],
      'Restored buttons must return in exact original data-act-order'
    );

    // 38e. Hero D1 VIP fallback in resolveHeroSlideV1PlayInfoClient ensures Abspielen + Trailer appear together
    const playStart = jsHeroControls.indexOf('function resolveHeroSlideV1PlayInfoClient(hero, heroType)');
    const playEnd = jsHeroControls.indexOf('window.resolveHeroSlideV1PlayInfoClient = resolveHeroSlideV1PlayInfoClient;');
    assert.ok(playStart > 0 && playEnd > playStart);
    const resolveHeroPlay = new Function(
      'window',
      'isCurrentUserVip',
      'resolveHeroSlideTypeCodeClient',
      'getSeriesProgress',
      `${jsHeroControls.slice(playStart, playEnd)}\nreturn resolveHeroSlideV1PlayInfoClient;`
    )({}, () => true, () => 'm', () => null);
    const d1VipPlay = resolveHeroPlay({ id: 550, title: 'Fight Club', hasVip: true, typeCode: 'm' }, 'm');
    assert.ok(d1VipPlay && d1VipPlay.isD1Vip === true && d1VipPlay.label === 'Abspielen', 'D1 VIP Hero slide must expose Abspielen button alongside Trailer');
    const nonVipPlay = resolveHeroPlay({ id: 551, title: 'Non-VIP Film', hasVip: false, typeCode: 'm' }, 'm');
    assert.equal(nonVipPlay, null, 'Non-VIP slide without V1 entry must not fabricate Abspielen button');
  }
  console.log('[PASS] 38. Welten/Reihen bleed-free sizing, Cover Overview swipe/wheel + symmetric sidebar close & Smart Single-Row Action Bars (Abspielen + Trailer)');

  // 39. Smart Typo Correction Engine ("vin" -> "von" + edge cases), Laptop Trackpad Back/Forward Guard & VIP Availability Alerts (PWA + Android)
  {
    const { suggestSearchTypoCorrection, weightedKeyboardEditDistance } = await import(
      path.join(REPO_ROOT, 'src', 'catalog', 'sync', 'search-typo-engine.ts')
    );

    // 39a. Core "vin" -> "von" German phrase correction
    const vin1 = suggestSearchTypoCorrection('fluch vin karibik');
    assert.ok(vin1 && vin1.suggestedQuery.toLowerCase().includes('von'), `Expected "vin" -> "von" for "fluch vin karibik", got: ${JSON.stringify(vin1)}`);
    const vin2 = suggestSearchTypoCorrection('herr vin den ringen');
    assert.ok(vin2 && vin2.suggestedQuery.toLowerCase() === 'herr von den ringen', `Expected "herr von den ringen", got: ${JSON.stringify(vin2)}`);
    const vin3 = suggestSearchTypoCorrection('der koenig vin narnia');
    assert.ok(vin3 && vin3.suggestedQuery.toLowerCase().includes('könig von narnia'), `Expected umlaut + von fix, got: ${JSON.stringify(vin3)}`);

    // 39b. Crucial proper-noun & edge-case guards: NEVER corrupt Vin Diesel, Vinland Saga, Vincent, Da Vinci, standalone "vin", etc.
    for (const protectedQuery of ['vin diesel', 'Vin Diesel', 'vinland saga', 'vincent', 'da vinci code', 'vin', 'vintage', 'vinyl']) {
      const res = suggestSearchTypoCorrection(protectedQuery);
      assert.ok(
        !res || !/\bvon\b/i.test(res.suggestedQuery),
        `Must NEVER rewrite "${protectedQuery}" to "von", got: ${JSON.stringify(res)}`
      );
    }

    // 39c. QWERTZ swaps, transpositions, joined words, repeat collapse, years & episode codes
    const qwertz = suggestSearchTypoCorrection('harrz poter');
    assert.ok(qwertz && qwertz.suggestedQuery.toLowerCase() === 'harry potter', `Expected "harry potter", got: ${JSON.stringify(qwertz)}`);
    const joined = suggestSearchTypoCorrection('starwars');
    assert.ok(joined && joined.suggestedQuery === 'Star Wars', `Expected "Star Wars", got: ${JSON.stringify(joined)}`);
    const joinedDe = suggestSearchTypoCorrection('herrderringe');
    assert.ok(joinedDe && joinedDe.suggestedQuery === 'Herr der Ringe', `Expected "Herr der Ringe", got: ${JSON.stringify(joinedDe)}`);
    const rep = suggestSearchTypoCorrection('batmannnn');
    assert.ok(rep && rep.suggestedQuery.toLowerCase() === 'batman', `Expected "batman", got: ${JSON.stringify(rep)}`);
    const withYear = suggestSearchTypoCorrection('koenig der loewen (1994)');
    assert.ok(withYear && withYear.suggestedQuery.includes('(1994)') && withYear.suggestedQuery.toLowerCase().includes('könig'), `Expected preserved year + umlaut, got: ${JSON.stringify(withYear)}`);
    const withEp = suggestSearchTypoCorrection('breaking bad S01E02');
    assert.equal(withEp, null, 'Valid query with episode code must not be falsely rewritten');

    // 39d. Local catalog fuzzy matching + exact-hit suppression guard
    const catalogTitles = ['Inception', 'Interstellar', 'Der Pate', 'Zurück in die Zukunft', 'Oppenheimer'];
    const fuzzyHit = suggestSearchTypoCorrection('interstelar', { candidateTitles: catalogTitles });
    assert.ok(fuzzyHit && fuzzyHit.suggestedQuery.toLowerCase() === 'interstellar', `Expected catalog fuzzy match "Interstellar", got: ${JSON.stringify(fuzzyHit)}`);
    const exactSuppressed = suggestSearchTypoCorrection('Inception', { candidateTitles: catalogTitles, matchedResultTitles: ['Inception'] });
    assert.equal(exactSuppressed, null, 'Exact match in current results must suppress typo banner');

    // Keyboard distance check: adjacent QWERTZ key i<->o cheaper than unrelated key
    assert.ok(
      weightedKeyboardEditDistance('vin', 'von') < weightedKeyboardEditDistance('vin', 'vzn'),
      'Adjacent QWERTZ key i<->o must cost less than non-adjacent substitution'
    );

    // 39e. Laptop trackpad / touch-swipe back/forward prevention checks
    const cssVars = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'), 'utf8');
    const jsAccount = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
    assert.ok(cssVars.includes('overscroll-behavior-x: none'), 'CSS must disable horizontal overscroll back/forward navigation');
    assert.ok(
      jsAccount.includes('if (ev.cancelable) ev.preventDefault();') && jsAccount.includes('{ passive: false }'),
      'Horizontal swipe & wheel handlers must prevent browser back/forward history navigation'
    );

    // 39f. PWA Service Worker notificationclick + Android VipAlertSyncWorker guards
    const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public', 'sw.js'), 'utf8');
    assert.ok(swSrc.includes('addEventListener("notificationclick"') && swSrc.includes('self.location.origin'), 'sw.js must handle notificationclick strictly on self.location.origin');
    const androidWorkerSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'VipAlertSyncWorker.kt'),
      'utf8'
    );
    assert.ok(androidWorkerSrc.includes('Build.VERSION_CODES.O') && androidWorkerSrc.includes('Build.VERSION_CODES.TIRAMISU'), 'VipAlertSyncWorker.kt must guard API 26 channel and API 33 permission for minSdk=24');
    assert.ok(androidWorkerSrc.includes('PendingIntent.FLAG_IMMUTABLE'), 'VipAlertSyncWorker.kt must use FLAG_IMMUTABLE PendingIntent');
  }
  console.log('[PASS] 39. Smart Search Typo Engine (vin->von + Vin Diesel guards), Trackpad Back/Forward Prevention & PWA/Android VIP Alert Guards');

  // 40. Upgraded Typo Engine (dr/di guards + actor/phonetic typos), Unified Bleed-Free Dropdowns, Focus-Rail Sidebars & Decluttered Merkliste
  {
    const { suggestSearchTypoCorrection } = await import(
      path.join(REPO_ROOT, 'src', 'catalog', 'sync', 'search-typo-engine.ts')
    );

    // 40a. Guarded dr -> der & di -> die + actor/director/phonetic cinema typos
    const drFix = suggestSearchTypoCorrection('fluch dr karibik');
    assert.ok(drFix && drFix.suggestedQuery.toLowerCase() === 'fluch der karibik', `Expected "fluch der karibik", got: ${JSON.stringify(drFix)}`);
    const diFix = suggestSearchTypoCorrection('zuruck in di zukunft');
    assert.ok(diFix && diFix.suggestedQuery.toLowerCase() === 'zurück in die zukunft', `Expected "zurück in die zukunft", got: ${JSON.stringify(diFix)}`);

    // Protected proper nouns must NEVER be rewritten by dr/di/ads rules
    for (const protectedPhrase of ['dr. house', 'Dr Strange', 'dr who', 'dr jekyll', 'leonardo di caprio', 'ads']) {
      const res = suggestSearchTypoCorrection(protectedPhrase);
      assert.ok(
        !res || !/\b(der|die|das)\b/i.test(res.suggestedQuery),
        `Must NEVER rewrite "${protectedPhrase}" with article substitution, got: ${JSON.stringify(res)}`
      );
    }

    const actorFix1 = suggestSearchTypoCorrection('leonardo decaprio');
    assert.ok(actorFix1 && actorFix1.suggestedQuery.toLowerCase() === 'leonardo dicaprio', `Expected "leonardo dicaprio", got: ${JSON.stringify(actorFix1)}`);
    const actorFix2 = suggestSearchTypoCorrection('quentin tarentino');
    assert.ok(actorFix2 && actorFix2.suggestedQuery.toLowerCase() === 'quentin tarantino', `Expected "quentin tarantino", got: ${JSON.stringify(actorFix2)}`);
    const phoneticFix = suggestSearchTypoCorrection('schrek tiel 2');
    assert.ok(phoneticFix && phoneticFix.suggestedQuery.toLowerCase() === 'shrek teil 2', `Expected "shrek teil 2", got: ${JSON.stringify(phoneticFix)}`);
    const rineFix = suggestSearchTypoCorrection('herr der rine');
    assert.ok(rineFix && rineFix.suggestedQuery.toLowerCase() === 'herr der ringe', `Expected "herr der ringe", got: ${JSON.stringify(rineFix)}`);

    // 40b. Unified rounded bleed-free dropdowns (CSS + pure-DOM controller without innerHTML)
    const cssHero = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-1-tma-css-hero-player.js'), 'utf8');
    const jsBootstrap = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-1a-tma-js-bootstrap-dom-lifecycle.js'), 'utf8');
    assert.ok(
      cssHero.includes('.tp-select-popover') &&
        cssHero.includes('.tp-select-option') &&
        cssHero.includes('background-clip: padding-box !important'),
      '08b-1 must style unified bleed-free rounded select triggers and .tp-select-popover'
    );
    const popoverIdx = jsBootstrap.indexOf('function initTpUnifiedSelectPopoversClient');
    assert.ok(popoverIdx > 0, '08c-1a must define initTpUnifiedSelectPopoversClient');
    const popoverCode = jsBootstrap.slice(popoverIdx);
    assert.ok(
      popoverCode.includes('window.openTpUnifiedSelectPopoverClient') &&
        popoverCode.includes('window.closeTpUnifiedSelectPopoverClient') &&
        !popoverCode.includes('innerHTML'),
      'Unified select popover controller must expose open/close hooks and use pure DOM APIs without innerHTML'
    );

    // 40c. Smart Focus-Rail Sidebars (Left & Right) + Responsive Tablet Icon Rail
    const cssVars = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'), 'utf8');
    const cssPolish = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
    assert.ok(
      cssVars.includes('.sidebar-drawer.has-subpanel .sidebar-body') &&
        cssVars.includes('width: min(calc(198px * var(--scale-menu)), 30vw)') &&
        cssVars.includes('.tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col') &&
        cssVars.includes('width: min(calc(176px * var(--scale-menu)), 27vw)'),
      'Both left and right sidebars must minimize their overview rail when a subpanel is open'
    );
    assert.ok(
      cssPolish.includes('@media (max-width: 720px) and (min-width: 481px)') &&
        cssPolish.includes('box-shadow: inset 3px 0 0 #0284c7'),
      '08b-3 must include tablet icon-rail breakpoint and Light/Dark/Cyberpunk focus-rail contrast'
    );

    // 40d. Decluttered Merkliste (1-line toolbar, collapsible advanced filters, unboxed metadata, no duplicate button in fullscreen)
    const jsAccount = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
    const jsWishlist = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08g-tma-js-corrections-wishlist.js'), 'utf8');
    assert.ok(
      jsAccount.includes('state.rmAdvancedFiltersOpen = false') &&
        jsAccount.includes('function toggleRightMenuAdvancedFiltersClient()') &&
        jsAccount.includes('class="rm-compact-toolbar"') &&
        jsAccount.includes('class="rm-advanced-filters-drawer"') &&
        jsAccount.includes('class="rm-entry-meta"'),
      'Right sidebar Merkliste must render a 1-line compact toolbar with collapsible advanced filters and unboxed entry metadata'
    );
    assert.ok(
      jsWishlist.includes('class="rm-playlist-bar"') &&
        !jsWishlist.includes('<span>+ Neue Playlist</span>'),
      'Fullscreen Merkliste must use unified .rm-playlist-bar tabs without duplicate + Neue Playlist button'
    );
  }
  console.log('[PASS] 40. Upgraded Typo Engine, Unified Bleed-Free Dropdowns, Focus-Rail Sidebars & Decluttered Merkliste verified');

  // 41. Android Scroll-Freeze Hardening, Mobile Filter-Bar Scroll Cues, Cross-Platform Low-Power Background Sleep & Non-Tiling Select Chevron
  {
    const shell08a1 = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08a-1-tma-auth-shell-base.js'), 'utf8');
    const cssHero = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-1-tma-css-hero-player.js'), 'utf8');
    const cssPolish = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
    const jsBootstrap = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-1a-tma-js-bootstrap-dom-lifecycle.js'), 'utf8');
    const jsSidebar = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
    const jsAccount = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
    const jsGrid = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'), 'utf8');
    const jsHeroCtrl = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08d-2-tma-js-hero-slider-controls.js'), 'utf8');
    const jsSearchCache = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08d-3-tma-js-search-dropdown-cache.js'), 'utf8');
    const jsDiscover = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-2-tma-js-search-collections-grid.js'), 'utf8');
    const jsGamepad = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08k-4-tma-js-spatial-gamepad-init.js'), 'utf8');
    const mainActivityKt = fs.readFileSync(
      path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'MainActivity.kt'),
      'utf8'
    );

    // 41a. Android Touch-Scroll Freeze Fixes: passive touchstart on managed selects, no sticky Android :hover lock, safe cover-swipe & pull cleanup
    const popoverCode = jsBootstrap.slice(jsBootstrap.indexOf('function initTpUnifiedSelectPopoversClient'));
    assert.ok(
      popoverCode.includes('touchstart') &&
        popoverCode.includes('touchend') &&
        popoverCode.includes('{ capture: true, passive: true }') &&
        !popoverCode.includes('addEventListener("touchstart", function(ev) {\n          const sel = getManagedSelect(ev.target);\n          if (!sel) return;\n          ev.preventDefault()'),
      '08c-1a unified select popover must use passive touchstart + tap-vs-scroll on touchend so Android vertical/horizontal scrolling never freezes'
    );
    const sideMenuOpenIdx = jsGrid.indexOf('function isAnySideMenuOpenClient()');
    const sideMenuOpenSlice = jsGrid.slice(sideMenuOpenIdx, sideMenuOpenIdx + 1800);
    assert.ok(
      sideMenuOpenSlice.includes('!elev.classList.contains("is-dismissed")') &&
        sideMenuOpenSlice.includes('(hover: hover) and (pointer: fine)') &&
        jsGrid.includes('window.__tpResetAllTouchScrollLocksClient'),
      '08c-5 isAnySideMenuOpenClient must ignore dismissed drawer & Android sticky :hover and expose __tpResetAllTouchScrollLocksClient'
    );
    assert.ok(
      jsAccount.includes('swipe.mode === "cover-swipe" ? 22') && jsAccount.includes('swipe.mode === "cover-swipe" ? 2.25'),
      '08c-4 cover-swipe must use strict horizontal thresholds so vertical Android scrolling over covers is never hijacked'
    );
    assert.ok(
      jsSearchCache.includes('resetStaleRandomPullStateClient') && jsSearchCache.includes('tp:app-sleep-change'),
      '08d-3 random pull gesture must clean up stale pull states on sleep/visibilitychange/pagehide/blur'
    );

    // 41b. Mobile Filter-Bar Scroll & Visual Fade Cues
    assert.ok(
      cssHero.includes('.ff-controls-scroll-wrap') &&
        cssHero.includes('.ff-can-scroll-right') &&
        cssHero.includes('touch-action: pan-x pan-y'),
      '08b-1 must style .ff-controls-scroll-wrap with theme-aware scroll fade cues and pan-x pan-y touch-action'
    );
    assert.ok(
      jsDiscover.includes('class="ff-controls-scroll-wrap"') &&
        jsDiscover.includes('function syncFloatingFilterBarScrollCueClient'),
      '08e-2 must wrap .ff-controls-grid in .ff-controls-scroll-wrap and update scroll fade cues passively'
    );

    // 41c. Cross-Platform Low-Power Background Sleep (Telegram Mini-App, Android/Android TV, Apple WebApp/PWA)
    assert.ok(
      jsBootstrap.includes('function isTelePortBackgroundSleepEnabledClient()') &&
        jsBootstrap.includes('function setTelePortBackgroundSleepStateClient(') &&
        jsBootstrap.includes('function toggleTelePortBackgroundSleepEnabledClient(') &&
        jsBootstrap.includes('window.__tpOnNativeBackgroundSleep') &&
        jsBootstrap.includes('onEvent("deactivated"') &&
        jsBootstrap.includes('addEventListener("pagehide"') &&
        jsBootstrap.includes('addEventListener("freeze"'),
      '08c-1a must implement configurable Low-Power Background Sleep across Telegram, WebApp/iOS PWA, and Native Android bridges'
    );
    assert.ok(
      cssPolish.includes('body.tp-app-sleeping *') && cssPolish.includes('animation-play-state: paused !important'),
      '08b-3 must freeze CSS animations when body.tp-app-sleeping is active'
    );
    assert.ok(
      jsSidebar.includes('id="sidebarBgSleepToggleBtn"') && jsSidebar.includes('Ruhemodus im Hintergrund'),
      '08c-2 sidebar must expose the user-configurable Background Sleep toggle'
    );
    assert.ok(
      jsHeroCtrl.includes('window._tpAppSleeping') && jsGamepad.includes('tp:app-sleep-change'),
      'Hero rotation and Gamepad/TV polling loops must suspend during tp:app-sleep-change'
    );
    assert.ok(
      mainActivityKt.includes('fun isBackgroundSleepEnabled(): Boolean') &&
        mainActivityKt.includes('fun setBackgroundSleepEnabled(enabled: Boolean)') &&
        mainActivityKt.includes('window.__tpOnNativeBackgroundSleep('),
      'MainActivity.kt must expose background sleep JS bridge methods and dispatch __tpOnNativeBackgroundSleep onPause/onResume'
    );

    // 41d. Non-Tiling Chevron SVG on .rm-ctrl-select across themes
    assert.ok(
      cssHero.includes('background-repeat: no-repeat !important;') &&
        cssHero.includes('background-size: 12px 12px !important;') &&
        !shell08a1.includes('body[data-theme="light"] :is(.rm-ctrl-select, .rm-ctrl-input) {\n        background:'),
      'Select trigger rules must preserve background-repeat: no-repeat without background shorthand resets'
    );
  }
  console.log('[PASS] 41. Android Scroll-Freeze Hardening, Mobile Filter-Bar Scroll Cues, Low-Power Background Sleep & Non-Tiling Select Chevron verified');

  console.log('ALL_AUDIT_2026_HARDENING_TESTS_PASSED (41/41)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

