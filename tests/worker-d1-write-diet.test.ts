import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bytesToBase64Url,
  encryptGcmV2Envelope,
} from '../src/crypto/teleport-crypto-v2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

type WriteHook = (sql: string) => void;

function createCountingSqliteD1Shim(sqlite: DatabaseSync) {
  const writeSqlLog: string[] = [];
  let writeHook: WriteHook | null = null;

  function isWriteSql(sql: string): boolean {
    return /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(sql);
  }

  function recordAndCheckWrite(sql: string) {
    if (!isWriteSql(sql)) return;
    if (writeHook) writeHook(sql);
    writeSqlLog.push(sql.trim());
  }

  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = Record<string, unknown>>() {
        recordAndCheckWrite(sql);
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        recordAndCheckWrite(sql);
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        recordAndCheckWrite(sql);
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    writeSqlLog,
    resetWriteLog() {
      writeSqlLog.length = 0;
    },
    setWriteHook(fn: WriteHook | null) {
      writeHook = fn;
    },
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      const out: Array<{ success: boolean; results?: unknown[]; meta?: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) {
          recordAndCheckWrite(s._sql);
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
      recordAndCheckWrite(sql);
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

function buildSignedInitData(
  botToken: string,
  tgUserId: string,
  authDateSec: number,
  extra: Record<string, string> = {}
): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDateSec));
  params.set('user', JSON.stringify({ id: Number(tgUserId), first_name: 'DietUser' }));
  for (const [k, v] of Object.entries(extra)) {
    params.set(k, v);
  }
  const pairs = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(pairs).digest('hex');
  params.set('hash', hash);
  return params.toString();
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
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createCountingSqliteD1Shim(sqlite);

  const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const adminPubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey))
  );

  const deviceKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const devicePubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', deviceKp.publicKey))
  );

  const deviceEncKp = (await webcrypto.subtle.generateKey({ name: 'X25519' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const deviceEncPubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', deviceEncKp.publicKey))
  );

  const botToken = '999001:TEST_D1_WRITE_DIET_BOT_TOKEN';
  const pepper = 'test_d1_write_diet_pepper_0001';
  const adminTgId = '777000111';
  const memberTgId = '777000222';
  const deviceId = 'firetv_diet_01';

  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: botToken,
    AUTH_BOT_TOKEN: botToken,
    BOT_USERNAME: 'diet_delivery_bot',
    USER_ID_PEPPER: pepper,
    SESSION_HMAC_SECRET: 'test_d1_write_diet_session_secret_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    ADMIN_IDS: adminTgId,
    PAIRING_POW_DIFFICULTY: '8',
  };

  const pendingWaitUntils: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pendingWaitUntils.push(Promise.resolve(p));
    },
  };
  const flushWaitUntil = async () => {
    while (pendingWaitUntils.length > 0) {
      const batch = pendingWaitUntils.splice(0, pendingWaitUntils.length);
      await Promise.allSettled(batch);
    }
  };

  // Bootstrap schema & admin via first TMA auth
  const authDate1 = Math.floor(Date.now() / 1000);
  const init1 = buildSignedInitData(botToken, adminTgId, authDate1, { query_id: 'q1' });
  const tmaRes1 = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/auth/tma', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: init1 }),
    }),
    env,
    ctx
  );
  assert.equal(tmaRes1.status, 200, 'Initial admin TMA auth must succeed');
  const tmaJson1 = (await tmaRes1.json()) as { ok: boolean; user_hash: string; session_token: string };
  const adminUserHash = tmaJson1.user_hash;
  assert.ok(adminUserHash, 'Admin user_hash must be returned');

  // Verify second admin TMA login skips redundant INSERT INTO allowed_users
  db.resetWriteLog();
  const init2 = buildSignedInitData(botToken, adminTgId, authDate1, { query_id: 'q2' });
  const tmaRes2 = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/auth/tma', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: init2 }),
    }),
    env,
    ctx
  );
  assert.equal(tmaRes2.status, 200, 'Second admin TMA auth must succeed');
  assert.equal(
    db.writeSqlLog.some((s) => /INSERT\s+INTO\s+allowed_users/i.test(s)),
    false,
    'Existing admin TMA login must NOT execute redundant INSERT INTO allowed_users'
  );
  console.log('[PASS] 1. Admin TMA auth skips redundant INSERT INTO allowed_users when user already exists');

  // Seed device + storage channel + slab + active_delivery_chunks
  const now = Date.now();
  const deliveryHash = createHmac('sha256', pepper).update(memberTgId).digest('base64url');
  sqlite
    .prepare(
      `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, wrapped_user_key_b64u, delivery_tg_hash, last_seen_at, created_at)
       VALUES (?, ?, 'android_tv', 'FireTV Diet', ?, 'wrapped_dummy', ?, ?, ?)`
    )
    .run(adminUserHash, deviceId, devicePubB64u, deliveryHash, now - 60_000, now - 60_000);

  // Helper to run APK challenge + verify
  async function runApkVerify() {
    const chRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/auth/apk/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_hash: adminUserHash, device_id: deviceId }),
      }),
      env,
      ctx
    );
    assert.equal(chRes.status, 200);
    const chJson = (await chRes.json()) as { challenge_token: string };
    const msg = `TELEPORT_V1_APK_AUTH:${chJson.challenge_token}`;
    const sigBuf = await webcrypto.subtle.sign('Ed25519', deviceKp.privateKey, new TextEncoder().encode(msg));
    const sigB64u = bytesToBase64Url(new Uint8Array(sigBuf));
    const verRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/auth/apk/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge_token: chJson.challenge_token, signature_b64u: sigB64u }),
      }),
      env,
      ctx
    );
    return { verRes, challengeToken: chJson.challenge_token, sigB64u };
  }

  // 2a. APK verify with last_seen_at = 1 min ago (< 15 min) & no approved pairing -> 0 UPDATE user_devices, 0 UPDATE pairing_sessions
  db.resetWriteLog();
  const { verRes: apkRes1, challengeToken: apkTok1, sigB64u: apkSig1 } = await runApkVerify();
  assert.equal(apkRes1.status, 200);
  const apkJson1 = (await apkRes1.json()) as { ok: boolean; session_token: string };
  assert.equal(
    db.writeSqlLog.some((s) => /UPDATE\s+user_devices/i.test(s)),
    false,
    'last_seen_at < 15 min must NOT update user_devices'
  );
  assert.equal(
    db.writeSqlLog.some((s) => /UPDATE\s+pairing_sessions/i.test(s)),
    false,
    'APK verify without approved pairing_session must NOT update pairing_sessions'
  );

  // Genuine challenge replay must still return 409 CHALLENGE_REPLAY_DETECTED
  const apkReplayRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/auth/apk/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_token: apkTok1, signature_b64u: apkSig1 }),
    }),
    env,
    ctx
  );
  assert.equal(apkReplayRes.status, 409, 'Genuine APK challenge replay must still return 409');

  // 2b. APK verify with last_seen_at = 16 min ago (> 15 min) + approved pairing -> BOTH updates execute
  const staleSeenAt = Date.now() - 16 * 60 * 1000;
  sqlite
    .prepare('UPDATE user_devices SET last_seen_at = ? WHERE user_hash = ? AND device_id = ?')
    .run(staleSeenAt, adminUserHash, deviceId);
  sqlite
    .prepare(
      `INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, reg_mac_b64u, phone_device_id, phone_enc_pub_key, phone_commit_sig_b64u, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, attempts, status, expires_at, created_at)
       VALUES ('PAIRCODE', ?, 'android_tv', 'FireTV Diet', ?, ?, '', '', '', '', '', ?, '{"1":"k"}', 'u', 0, 'approved', ?, ?)`
    )
    .run(deviceId, devicePubB64u, deviceEncPubB64u, adminUserHash, Date.now() + 60_000, Date.now());

  db.resetWriteLog();
  const { verRes: apkRes2 } = await runApkVerify();
  assert.equal(apkRes2.status, 200);
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+user_devices/i.test(s)).length,
    1,
    'last_seen_at > 15 min must update user_devices exactly once'
  );
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+pairing_sessions/i.test(s)).length,
    1,
    'Approved pairing_session must still be wiped on first APK verify'
  );
  const wipedPairing = sqlite
    .prepare("SELECT status, wrapped_app_keys_b64u FROM pairing_sessions WHERE pairing_code = 'PAIRCODE'")
    .get() as { status: string; wrapped_app_keys_b64u: string };
  assert.equal(wipedPairing.status, 'expired');
  assert.equal(wipedPairing.wrapped_app_keys_b64u, '');
  console.log('[PASS] 2. APK verify throttles last_seen_at (>15m) & skips unnecessary pairing_sessions writes');

  // 3. POST /api/devices/self/delivery-target throttling
  db.resetWriteLog();
  const dtRes1 = await worker.fetch(
    new Request('https://teleport.example.test/api/devices/self/delivery-target', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({ device_id: deviceId, delivery_tg_id: memberTgId }),
    }),
    env,
    ctx
  );
  assert.equal(dtRes1.status, 200);
  assert.equal(
    db.writeSqlLog.length,
    0,
    'Unchanged delivery-target with fresh last_seen_at (< 15 min) must execute 0 D1 writes'
  );

  // Changing delivery_tg_id MUST write immediately even when last_seen_at < 15 min
  db.resetWriteLog();
  const dtRes2 = await worker.fetch(
    new Request('https://teleport.example.test/api/devices/self/delivery-target', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({ device_id: deviceId, delivery_tg_id: '777000333' }),
    }),
    env,
    ctx
  );
  assert.equal(dtRes2.status, 200);
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+user_devices/i.test(s)).length,
    1,
    'Changed delivery-target must update user_devices immediately'
  );
  // Restore original delivery target for slab test
  sqlite
    .prepare('UPDATE user_devices SET delivery_tg_hash = ?, last_seen_at = ? WHERE user_hash = ? AND device_id = ?')
    .run(deliveryHash, Date.now(), adminUserHash, deviceId);
  console.log('[PASS] 3. /api/devices/self/delivery-target executes 0 writes when target unchanged & fresh');

  // 4. POST /api/v1/stream/request-slab last_used_at throttling (> 5 min)
  // Trigger additive schema once before seeding slabs & measuring writes
  const slabReqInit = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({
        device_id: deviceId,
        slab_id: 'invalid_id_to_trigger_no_write',
        target_chat_id: memberTgId,
      }),
    }),
    env,
    ctx
  );
  assert.equal(slabReqInit.status, 400);
  sqlite
    .prepare('UPDATE allowed_users SET started_bots_mask = 1 WHERE user_hash = ?')
    .run(adminUserHash);

  const slabId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const slabRoot = '0'.repeat(64);
  const slabNow = Date.now();
  sqlite
    .prepare(
      `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
       VALUES ('-1007778889', 'storage', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
    )
    .run(slabNow);
  sqlite
    .prepare(
      `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
       VALUES (?, 'data', '-1007778889', 501, ?, 201334784, ?, 1, 10, '', 0, ?, ?)`
    )
    .run(slabId, 501 * 1048576, slabRoot, slabNow, slabNow);

  // Seed active_delivery_chunks with fresh last_used_at (1 min ago)
  const freshUsedAt = Date.now() - 60_000;
  sqlite
    .prepare(
      `INSERT INTO active_delivery_chunks (user_hash, device_id, source_id, chunk_index, correlation_tag, bot_username, target_chat_hash, delivered_bot_msg_id, last_used_at, created_at)
       VALUES (?, ?, ?, 0, 'corr_diet_01', 'diet_delivery_bot', ?, 9001, ?, ?)`
    )
    .run(adminUserHash, deviceId, slabId, deliveryHash, freshUsedAt, freshUsedAt);

  db.resetWriteLog();
  const slabHitFresh = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({
        device_id: deviceId,
        slab_id: slabId,
        target_chat_id: memberTgId,
      }),
    }),
    env,
    ctx
  );
  await flushWaitUntil();
  assert.equal(slabHitFresh.status, 200);
  const slabHitFreshJson = (await slabHitFresh.json()) as { ok: boolean; reused: boolean };
  assert.equal(slabHitFreshJson.reused, true);
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+active_delivery_chunks/i.test(s)).length,
    0,
    'last_used_at < 5 min must execute 0 UPDATE active_delivery_chunks writes'
  );

  // Age last_used_at to 6 minutes ago (> 5 min) -> MUST write 1 UPDATE
  const staleUsedAt = Date.now() - 6 * 60 * 1000;
  sqlite
    .prepare(
      'UPDATE active_delivery_chunks SET last_used_at = ? WHERE user_hash = ? AND device_id = ? AND source_id = ? AND chunk_index = 0'
    )
    .run(staleUsedAt, adminUserHash, deviceId, slabId);

  db.resetWriteLog();
  const slabHitStale = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({
        device_id: deviceId,
        slab_id: slabId,
        target_chat_id: memberTgId,
      }),
    }),
    env,
    ctx
  );
  await flushWaitUntil();
  assert.equal(slabHitStale.status, 200);
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+active_delivery_chunks/i.test(s)).length,
    1,
    'last_used_at > 5 min must execute exactly 1 UPDATE active_delivery_chunks write'
  );
  console.log('[PASS] 4. /api/v1/stream/request-slab throttles last_used_at (>5m)');

  // 5. Scheduled Cron (*/2 * * * *): strictly 0 D1 writes when queues are empty
  // Warm up legacy 04-d1-database schema once on :memory: SQLite, then reset last_cleanup_at = 0
  await worker.scheduled(
    { cron: '*/2 * * * *', scheduledTime: Date.UTC(2026, 6, 1, 14, 20, 0) },
    env,
    ctx
  );
  sqlite.prepare('UPDATE system_meta SET last_cleanup_at = 0 WHERE id = 1').run();
  sqlite.prepare('DELETE FROM pairing_sessions').run();
  sqlite.prepare('DELETE FROM admin_nonces').run();
  sqlite.prepare('DELETE FROM user_state_idempotency').run();

  // 5a. Tick outside 03:00 UTC window (14:22 UTC) -> 0 writes
  db.resetWriteLog();
  await worker.scheduled(
    { cron: '*/2 * * * *', scheduledTime: Date.UTC(2026, 6, 1, 14, 22, 0) },
    env,
    ctx
  );
  assert.equal(db.writeSqlLog.length, 0, 'Cron outside 03:00 UTC window with empty queues MUST execute 0 D1 writes');

  // 5b. Tick inside 03:00 UTC window (03:02 UTC) with NO expired rows & last_cleanup_at = 0 -> 0 writes
  db.resetWriteLog();
  await worker.scheduled(
    { cron: '*/2 * * * *', scheduledTime: Date.UTC(2026, 6, 1, 3, 2, 0) },
    env,
    ctx
  );
  assert.equal(
    db.writeSqlLog.length,
    0,
    'Cron inside 03:00 UTC window with empty queues & no expired rows MUST execute 0 D1 writes'
  );

  // 5c. Tick next day at 03:00 UTC (23h58m after 03:02 UTC -> verifies no 24h jitter drift) WITH 1 expired admin_nonces row
  const nextDay0300 = Date.UTC(2026, 6, 2, 3, 0, 0);
  sqlite
    .prepare(
      "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES ('adm:expired_1', 'admin', ?, ?)"
    )
    .run(nextDay0300 - 10_000, nextDay0300 - 400_000);
  db.resetWriteLog();
  await worker.scheduled(
    { cron: '*/2 * * * *', scheduledTime: nextDay0300 },
    env,
    ctx
  );
  assert.equal(
    db.writeSqlLog.filter((s) => /DELETE\s+FROM\s+admin_nonces/i.test(s)).length,
    1,
    'Cron cleanup must delete expired admin_nonces'
  );
  assert.equal(
    db.writeSqlLog.some((s) => /DELETE\s+FROM\s+(pairing_sessions|user_state_idempotency|active_delivery_chunks)/i.test(s)),
    false,
    'Cron cleanup must NOT issue DELETEs against tables with 0 expired rows'
  );
  assert.equal(
    db.writeSqlLog.filter((s) => /UPDATE\s+system_meta\s+SET\s+last_cleanup_at/i.test(s)).length,
    1,
    'Cron cleanup must update system_meta.last_cleanup_at after real cleanup'
  );

  // 5d. Tick 2 minutes later (03:02 UTC) -> 0 writes (throttled for 23h)
  db.resetWriteLog();
  await worker.scheduled(
    { cron: '*/2 * * * *', scheduledTime: nextDay0300 + 2 * 60 * 1000 },
    env,
    ctx
  );
  assert.equal(db.writeSqlLog.length, 0, 'Follow-up cron tick 2m later MUST execute 0 D1 writes');
  console.log('[PASS] 5. Scheduled cron executes 0 D1 writes when queues are empty & cleans selectively');

  // 6. Guest-pass repeat auth writes 0 times after initial device bind
  const gpCreateRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/user/guest-pass/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apkJson1.session_token}`,
      },
      body: JSON.stringify({
        label: 'Weekend Guest',
        duration_hours: 24,
        wrapped_readonly_app_key_b64u: 'ro_key_b64u_0123456789abcdef',
      }),
    }),
    env,
    ctx
  );
  assert.equal(gpCreateRes.status, 200);
  const gpCreateJson = (await gpCreateRes.json()) as { pass_token: string };

  // First device bind -> 1 UPDATE guest_passes
  db.resetWriteLog();
  const gpAuth1 = await worker.fetch(
    new Request('https://teleport.example.test/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: gpCreateJson.pass_token, device_id: 'guest_dev_1' }),
    }),
    env,
    ctx
  );
  assert.equal(gpAuth1.status, 200);
  assert.equal(db.writeSqlLog.filter((s) => /UPDATE\s+guest_passes/i.test(s)).length, 1);

  // Repeat auth on SAME device -> 0 D1 writes!
  db.resetWriteLog();
  const gpAuth2 = await worker.fetch(
    new Request('https://teleport.example.test/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: gpCreateJson.pass_token, device_id: 'guest_dev_1' }),
    }),
    env,
    ctx
  );
  assert.equal(gpAuth2.status, 200);
  assert.equal(db.writeSqlLog.length, 0, 'Repeat guest-pass auth on same device must execute 0 D1 writes');

  // Auth from OTHER device -> 409 with 0 D1 writes!
  db.resetWriteLog();
  const gpAuthOther = await worker.fetch(
    new Request('https://teleport.example.test/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pass_token: gpCreateJson.pass_token, device_id: 'guest_dev_2' }),
    }),
    env,
    ctx
  );
  assert.equal(gpAuthOther.status, 409);
  assert.equal(db.writeSqlLog.length, 0, 'Rejected guest-pass auth on other device must execute 0 D1 writes');
  console.log('[PASS] 6. /api/auth/guest-pass executes 0 writes on repeat auth & device mismatch');

  // 7. D1_ERROR: Exceeded free tier daily row write limit -> 503 D1_DAILY_WRITE_LIMIT_EXCEEDED everywhere
  const throwDailyLimit = () => {
    throw new Error('D1_ERROR: Exceeded free tier daily row write limit (100000 rows/day)');
  };

  // Pre-fetch a valid APK challenge & pairing PoW challenge before arming write fault
  const chPreRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/auth/apk/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_hash: adminUserHash, device_id: deviceId }),
    }),
    env,
    ctx
  );
  const chPreJson = (await chPreRes.json()) as { challenge_token: string };
  const preSig = bytesToBase64Url(
    new Uint8Array(
      await webcrypto.subtle.sign(
        'Ed25519',
        deviceKp.privateKey,
        new TextEncoder().encode(`TELEPORT_V1_APK_AUTH:${chPreJson.challenge_token}`)
      )
    )
  );

  const powChRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/pairing/pow', {
      method: 'GET',
      headers: { 'CF-Connecting-IP': '198.51.100.77' },
    }),
    env,
    ctx
  );
  assert.equal(powChRes.status, 200);
  const powCh = (await powChRes.json()) as { pow_challenge: string; difficulty: number };
  let powNonce = '0';
  for (let n = 0; n < 200000; n++) {
    const digest = new Uint8Array(
      await webcrypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`tp-v2-pow:${powCh.pow_challenge}:${n}`)
      )
    );
    if (digest[0] === 0 && (powCh.difficulty <= 8 || (digest[1] & ((0xff << (16 - powCh.difficulty)) & 0xff)) === 0)) {
      powNonce = String(n);
      break;
    }
  }
  const pairDeviceId = 'firetv_pair_limit_01';
  const encKeySig = bytesToBase64Url(
    new Uint8Array(
      await webcrypto.subtle.sign(
        'Ed25519',
        deviceKp.privateKey,
        new TextEncoder().encode(`TP_ENC_BIND:${pairDeviceId}:${deviceEncPubB64u}`)
      )
    )
  );

  db.setWriteHook(throwDailyLimit);
  try {
    // 7a. POST /api/v1/auth/tma (admin_nonces write limit)
    const init3 = buildSignedInitData(botToken, adminTgId, Math.floor(Date.now() / 1000), { query_id: 'q3' });
    const tmaLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/auth/tma', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: init3 }),
      }),
      env,
      ctx
    );
    assert.equal(tmaLimitRes.status, 503, '/api/v1/auth/tma must return 503 on daily write limit');
    assert.equal(((await tmaLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');
    assert.equal(tmaLimitRes.headers.get('Retry-After'), '300');

    // 7b. POST /api/v1/auth/apk/verify (admin_nonces write limit)
    const apkLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/auth/apk/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge_token: chPreJson.challenge_token, signature_b64u: preSig }),
      }),
      env,
      ctx
    );
    assert.equal(apkLimitRes.status, 503, '/api/v1/auth/apk/verify must return 503 on daily write limit');
    assert.equal(((await apkLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');

    // 7c. POST /api/v1/admin/batch (09-1 X-Admin-Sig admin_nonces write limit)
    const batchBody = JSON.stringify({ expected_catalog_revision_id: 0, catalog_items: [] });
    const batchHdrs = await signAdminHeaders('POST', '/api/v1/admin/batch', batchBody, adminKp.privateKey);
    const batchLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/batch', {
        method: 'POST',
        headers: batchHdrs,
        body: batchBody,
      }),
      env,
      ctx
    );
    assert.equal(batchLimitRes.status, 503, '/api/v1/admin/batch must return 503 on daily write limit');
    assert.equal(((await batchLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');

    // 7d. POST /api/v1/admin/users (09-0 X-Admin-Sig admin_nonces write limit)
    const usersBody = JSON.stringify({ telegram_id: '123456', role: 'member' });
    const usersHdrs = await signAdminHeaders('POST', '/api/v1/admin/users', usersBody, adminKp.privateKey);
    const usersLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/users', {
        method: 'POST',
        headers: usersHdrs,
        body: usersBody,
      }),
      env,
      ctx
    );
    assert.equal(usersLimitRes.status, 503, '/api/v1/admin/users must return 503 on daily write limit');
    assert.equal(((await usersLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');

    // 7e. POST /api/v1/pairing/start (09-1 pairing write limit)
    const pairLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/pairing/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({
          device_id: pairDeviceId,
          platform: 'android_tv',
          device_name: 'FireTV',
          device_pubkey_b64u: devicePubB64u,
          device_enc_pub_key: deviceEncPubB64u,
          enc_key_sig_b64u: encKeySig,
          pow_challenge: powCh.pow_challenge,
          pow_nonce: powNonce,
        }),
      }),
      env,
      ctx
    );
    assert.equal(pairLimitRes.status, 503, '/api/v1/pairing/start must return 503 on daily write limit');
    assert.equal(((await pairLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');

    // 7f. POST /api/v1/wishes (09-2 community write limit caught by top-level 09-0 handler)
    const wishAppKey = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32)));
    const encWish = await encryptGcmV2Envelope(
      JSON.stringify({ title: 'Inception', tmdb_id: 27205 }),
      wishAppKey,
      'teleport:wish:27205',
      1024
    );
    const wishLimitRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/wishes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apkJson1.session_token}`,
        },
        body: JSON.stringify({
          tmdb_id: 27205,
          media_type: 'movie',
          encrypted_wish_b64u: encWish,
        }),
      }),
      env,
      ctx
    );
    assert.equal(wishLimitRes.status, 503, '/api/v1/wishes must return 503 on daily write limit');
    assert.equal(((await wishLimitRes.json()) as { error: string }).error, 'D1_DAILY_WRITE_LIMIT_EXCEEDED');
  } finally {
    db.setWriteHook(null);
  }
  console.log('[PASS] 7. All D1 write paths cleanly return 503 D1_DAILY_WRITE_LIMIT_EXCEEDED on daily write limit');

  console.log('\nALL D1 WRITE-DIET TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('D1 write-diet test failed:', err);
  process.exit(1);
});
