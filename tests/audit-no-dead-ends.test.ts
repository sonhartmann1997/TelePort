import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  bytesToBase64Url,
  deriveX25519PublicKeyRaw,
  sha256HexSync,
  utf8ToBytes,
} from '../src/crypto/teleport-crypto-v2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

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
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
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
              meta: {
                changes: Number(info.changes ?? 0),
                last_row_id: Number(info.lastInsertRowid ?? 0),
              },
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

function buildAdminHeaders(
  adminPriv: crypto.KeyObject,
  method: string,
  pathname: string,
  bodyStr: string
): Record<string, string> {
  const ts = String(Date.now());
  const nonce = bytesToBase64Url(new Uint8Array(crypto.randomBytes(16)));
  const bodySha = sha256HexSync(bodyStr);
  const canonical = [method.toUpperCase(), pathname, bodySha, ts, nonce].join('\n');
  return {
    'Content-Type': 'application/json',
    'X-Admin-Timestamp': ts,
    'X-Admin-Nonce': nonce,
    'X-Admin-Sig': signEd25519(adminPriv, canonical),
  };
}

function buildDevAuthV1Headers(
  method: string,
  pathname: string,
  deviceId: string,
  privKey: crypto.KeyObject,
  ts = Date.now()
): Record<string, string> {
  const canonical = `TP_DEV_AUTH_V1\n${method.toUpperCase()}\n${pathname}\n${deviceId}\n${ts}`;
  return {
    'X-Device-Id': deviceId,
    'X-TP-Timestamp': String(ts),
    'X-TP-Signature': signEd25519(privKey, canonical),
  };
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
  return {
    'Content-Type': 'application/json',
    'X-Device-Id': deviceId,
    'X-TP-Timestamp': String(ts),
    'X-TP-Body-Sha256': bodySha,
    'X-TP-Signature': signEd25519(privKey, canonical),
  };
}

function makeDummyEnvelope02B64u(payloadBytes = 128): string {
  const overhead = 1 + 32 + 16 + 12 + 16 + 16; // 93 bytes
  const buf = Buffer.alloc(overhead + payloadBytes);
  buf[0] = 0x02;
  const ephPub = deriveX25519PublicKeyRaw(new Uint8Array(crypto.randomBytes(32)));
  buf.set(ephPub, 1);
  crypto.randomFillSync(buf, 33);
  return bytesToBase64Url(new Uint8Array(buf));
}

function makeSessionToken(sessionSecret: string, payloadObj: Record<string, any>): string {
  const payloadB64u = bytesToBase64Url(utf8ToBytes(JSON.stringify(payloadObj)));
  const mac = crypto
    .createHmac('sha256', sessionSecret)
    .update(`tp1s.${payloadB64u}`)
    .digest();
  return `tp1s.${payloadB64u}.${bytesToBase64Url(new Uint8Array(mac))}`;
}

async function runPhaseATests(worker: any, env: any, sqlite: DatabaseSync, adminPriv: crypto.KeyObject) {
  const ctx = { waitUntil: (_p: Promise<any>) => {} };

  // A1: Live-Pairing 2-Phase Poll (idempotent until signed /ack)
  const devA = genEd25519Device();
  const deviceIdA = 'dev_phase_a_live_tv_01';
  const k2EncSig = signEd25519(devA.privKey, `TP_ENC_BIND\n${deviceIdA}\n${devA.encPubB64u}\n${devA.pubB64u}`);

  const openRes = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.1.1' },
      body: JSON.stringify({
        device_id: deviceIdA,
        device_pubkey_b64u: devA.pubB64u,
        enc_pub_key: devA.encPubB64u,
        enc_key_sig_b64u: k2EncSig,
        device_name: 'Fire TV Wohnzimmer',
        platform: 'android_tv',
        device_tier: 'leaf',
      }),
    }),
    env,
    ctx
  );
  assert.equal(openRes.status, 200, 'live-pairing/open should return 200');
  const openJson = (await openRes.json()) as any;
  assert.equal(openJson.ok, true);
  const ticketCode = String(openJson.ticket_code);
  assert.ok(ticketCode.length >= 6);

  const wrappedWelcome = makeDummyEnvelope02B64u(160);
  const approveBody = JSON.stringify({
    ticket_code: ticketCode,
    target_user_hash: 'uh_phase_a_tv_member',
    device_tier: 'leaf',
    wrapped_welcome_b64u: wrappedWelcome,
  });
  const approveRes = await worker.fetch(
    new Request('https://tp.example/api/v1/admin/live-pairing/approve', {
      method: 'POST',
      headers: {
        ...buildAdminHeaders(adminPriv, 'POST', '/api/v1/admin/live-pairing/approve', approveBody),
        'CF-Connecting-IP': '10.0.1.2',
      },
      body: approveBody,
    }),
    env,
    ctx
  );
  assert.equal(approveRes.status, 200, 'admin live-pairing/approve should return 200');

  // Poll #1 -> must return approved payload AND keep ticket un-wiped until /ack
  const pollUrl = `https://tp.example/api/v1/live-pairing/poll?ticket_code=${encodeURIComponent(ticketCode)}&device_id=${encodeURIComponent(deviceIdA)}`;
  const poll1 = await worker.fetch(
    new Request(pollUrl, {
      method: 'GET',
      headers: {
        ...buildDevAuthV1Headers('GET', '/api/v1/live-pairing/poll', deviceIdA, devA.privKey),
        'CF-Connecting-IP': '10.0.1.3',
      },
    }),
    env,
    ctx
  );
  assert.equal(poll1.status, 200);
  const poll1Json = (await poll1.json()) as any;
  assert.equal(poll1Json.ok, true);
  assert.equal(poll1Json.status, 'approved');
  assert.equal(poll1Json.requires_ack, true);
  assert.equal(poll1Json.wrapped_welcome_b64u, wrappedWelcome);

  // Poll #2 (simulating network drop or TOFU dialog before /ack) -> MUST still succeed!
  const poll2 = await worker.fetch(
    new Request(pollUrl, {
      method: 'GET',
      headers: {
        ...buildDevAuthV1Headers('GET', '/api/v1/live-pairing/poll', deviceIdA, devA.privKey),
        'CF-Connecting-IP': '10.0.1.3',
      },
    }),
    env,
    ctx
  );
  assert.equal(poll2.status, 200, 'Second poll before /ack must NOT destroy ticket');
  const poll2Json = (await poll2.json()) as any;
  assert.equal(poll2Json.wrapped_welcome_b64u, wrappedWelcome);

  // Unsigned /ack -> 401 DEVICE_AUTH_REQUIRED
  const ackBody = JSON.stringify({ ticket_code: ticketCode, device_id: deviceIdA });
  const ackNoAuth = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.1.3' },
      body: ackBody,
    }),
    env,
    ctx
  );
  assert.equal(ackNoAuth.status, 401);

  // Wrong device signature -> 403 INVALID_DEVICE_SIGNATURE
  const wrongDev = genEd25519Device();
  const ackWrongSig = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/ack', {
      method: 'POST',
      headers: {
        ...buildDevAuthV2Headers('POST', '/api/v1/live-pairing/ack', deviceIdA, wrongDev.privKey, ackBody),
        'CF-Connecting-IP': '10.0.1.3',
      },
      body: ackBody,
    }),
    env,
    ctx
  );
  assert.equal(ackWrongSig.status, 403);

  // Valid signed /ack -> 200 OK & wipes wrapped_welcome_b64u
  const ackOk = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/ack', {
      method: 'POST',
      headers: {
        ...buildDevAuthV2Headers('POST', '/api/v1/live-pairing/ack', deviceIdA, devA.privKey, ackBody),
        'CF-Connecting-IP': '10.0.1.3',
      },
      body: ackBody,
    }),
    env,
    ctx
  );
  assert.equal(ackOk.status, 200);
  const ackOkJson = (await ackOk.json()) as any;
  assert.equal(ackOkJson.ok, true);
  assert.equal(ackOkJson.status, 'completed');
  assert.equal(ackOkJson.envelope_wiped, true);

  // Idempotent second /ack -> 200 OK already_completed
  const ackRepeat = await worker.fetch(
    new Request('https://tp.example/api/v1/live-pairing/ack', {
      method: 'POST',
      headers: {
        ...buildDevAuthV2Headers('POST', '/api/v1/live-pairing/ack', deviceIdA, devA.privKey, ackBody),
        'CF-Connecting-IP': '10.0.1.3',
      },
      body: ackBody,
    }),
    env,
    ctx
  );
  assert.equal(ackRepeat.status, 200);
  assert.equal(((await ackRepeat.json()) as any).already_completed, true);

  // Poll #3 after /ack -> 410 TICKET_ALREADY_CONSUMED and DB payload wiped
  const poll3 = await worker.fetch(
    new Request(pollUrl, {
      method: 'GET',
      headers: {
        ...buildDevAuthV1Headers('GET', '/api/v1/live-pairing/poll', deviceIdA, devA.privKey),
        'CF-Connecting-IP': '10.0.1.3',
      },
    }),
    env,
    ctx
  );
  assert.equal(poll3.status, 410);
  assert.equal(((await poll3.json()) as any).error, 'TICKET_ALREADY_CONSUMED');
  const dbTicketRow = sqlite
    .prepare('SELECT status, wrapped_welcome_b64u FROM live_pairing_tickets WHERE ticket_code = ?')
    .get(ticketCode) as any;
  assert.equal(dbTicketRow.status, 'completed');
  assert.equal(dbTicketRow.wrapped_welcome_b64u, '');
  console.log('[PASS] Phase A1: Live-Pairing 2-Phase Poll + Signed Ack (no premature wipe)');

  // A2: Active V2-invited member with 0 devices & catalog_revision_id > 0 -> BOOTSTRAP_INVITE_KEY_REQUIRED (not BOOTSTRAP_ALREADY_COMPLETED)
  const now = Date.now();
  sqlite
    .prepare("UPDATE system_meta SET catalog_revision_id = 12, current_key_version = 1, updated_at = ? WHERE id = 1")
    .run(now);
  sqlite
    .prepare("INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES ('uh_v2_invited_zero_dev', 'member', 'active', 0, ?, ?)")
    .run(now, now);

  const devB = genEd25519Device();
  const devIdB = 'dev_phase_a_invited_01';
  const encSigB = signEd25519(devB.privKey, `TP_ENC_BIND\n${devIdB}\n${devB.encPubB64u}\n${devB.pubB64u}`);
  const tokB = makeSessionToken(env.SESSION_SECRET, {
    uh: 'uh_v2_invited_zero_dev',
    role: 'member',
    did: devIdB,
    tma: 1,
    exp: now + 3600_000,
  });
  const wrappedUserKey = makeDummyEnvelope02B64u(97);

  const bootRes = await worker.fetch(
    new Request('https://tp.example/api/v1/auth/bootstrap-device', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokB}`,
        'CF-Connecting-IP': '10.0.1.4',
      },
      body: JSON.stringify({
        device_id: devIdB,
        platform: 'web',
        device_name: 'Browser Test',
        device_pubkey_b64u: devB.pubB64u,
        enc_pub_key: devB.encPubB64u,
        enc_key_sig_b64u: encSigB,
        wrapped_user_key_b64u: wrappedUserKey,
      }),
    }),
    env,
    ctx
  );
  assert.equal(bootRes.status, 409);
  const bootJson = (await bootRes.json()) as any;
  assert.equal(bootJson.error, 'BOOTSTRAP_ALREADY_COMPLETED');
  assert.equal(
    bootJson.reason,
    'BOOTSTRAP_INVITE_KEY_REQUIRED',
    `Expected reason=BOOTSTRAP_INVITE_KEY_REQUIRED for 0-device invited member, got ${bootJson.reason}`
  );
  assert.equal(bootJson.active_devices, 0);
  assert.equal(bootJson.requires_invite_key, true);
  console.log('[PASS] Phase A2: 0-device active member receives reason=BOOTSTRAP_INVITE_KEY_REQUIRED + requires_invite_key=true (backwards-compatible 409)');

  // A3: Cross-account device_id conflict returns explicit 409 DEVICE_ID_CONFLICT
  const conflictBoot = await worker.fetch(
    new Request('https://tp.example/api/v1/auth/bootstrap-device', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokB}`,
        'CF-Connecting-IP': '10.0.1.5',
      },
      body: JSON.stringify({
        device_id: deviceIdA, // already owned by uh_phase_a_tv_member!
        platform: 'web',
        device_name: 'Conflict Browser',
        device_pubkey_b64u: devA.pubB64u,
        enc_pub_key: devA.encPubB64u,
        enc_key_sig_b64u: k2EncSig,
        wrapped_user_key_b64u: wrappedUserKey,
      }),
    }),
    env,
    ctx
  );
  assert.equal(conflictBoot.status, 409);
  assert.equal(((await conflictBoot.json()) as any).error, 'DEVICE_ID_CONFLICT');
  console.log('[PASS] Phase A3: Cross-account device_id returns 409 DEVICE_ID_CONFLICT');
}

async function runPhaseBTests(worker: any, env: any, sqlite: DatabaseSync) {
  const ctx = { waitUntil: (_p: Promise<any>) => {} };
  const now = Date.now();

  // B1: Welcome-Envelope 2-Phase Claim -> 409 INVITE_IN_USE (other device) -> /ack -> 410 INVITE_ALREADY_USED with claimed_by_this_device
  const inviteId = 'inv_phase_b_test_01';
  const claimTokenRaw = new Uint8Array(crypto.randomBytes(32));
  const claimTokenB64u = bytesToBase64Url(claimTokenRaw);
  const claimTokenHashB64u = bytesToBase64Url(
    new Uint8Array(crypto.createHash('sha256').update(claimTokenRaw).digest())
  );
  const envelopeB64u = makeDummyEnvelope02B64u(160);
  sqlite
    .prepare(
      `INSERT INTO welcome_envelopes
        (invite_id, claim_token_hash_b64u, envelope_b64u, role, device_tier, target_user_hash, created_at_ms, expires_at_ms, status)
       VALUES (?, ?, ?, 'vip', 'trusted', 'uh_phase_b_welcome_user', ?, ?, 'pending')`
    )
    .run(inviteId, claimTokenHashB64u, envelopeB64u, now, now + 3600_000);

  const devB1 = genEd25519Device();
  const devIdB1 = 'dev_phase_b_welcome_01';
  const encSigB1 = signEd25519(devB1.privKey, `TP_ENC_BIND\n${devIdB1}\n${devB1.encPubB64u}\n${devB1.pubB64u}`);

  const claim1 = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.2.1' },
      body: JSON.stringify({
        invite_id: inviteId,
        claim_token_b64u: claimTokenB64u,
        device_id: devIdB1,
        device_pubkey_b64u: devB1.pubB64u,
        enc_pub_key: devB1.encPubB64u,
        enc_key_sig_b64u: encSigB1,
        platform: 'web',
        device_name: 'Laptop B1',
      }),
    }),
    env,
    ctx
  );
  assert.equal(claim1.status, 200, 'First welcome/claim should succeed');
  const claim1Json = (await claim1.json()) as any;
  assert.equal(claim1Json.ok, true);
  assert.equal(claim1Json.envelope_b64u, envelopeB64u);

  // Second device attempting claim during 90s lock -> 409 INVITE_IN_USE + retry_after_ms
  const devB2 = genEd25519Device();
  const devIdB2 = 'dev_phase_b_welcome_02';
  const encSigB2 = signEd25519(devB2.privKey, `TP_ENC_BIND\n${devIdB2}\n${devB2.encPubB64u}\n${devB2.pubB64u}`);
  const claimLockConflict = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.2.2' },
      body: JSON.stringify({
        invite_id: inviteId,
        claim_token_b64u: claimTokenB64u,
        device_id: devIdB2,
        device_pubkey_b64u: devB2.pubB64u,
        enc_pub_key: devB2.encPubB64u,
        enc_key_sig_b64u: encSigB2,
        platform: 'web',
        device_name: 'Other Laptop',
      }),
    }),
    env,
    ctx
  );
  assert.equal(claimLockConflict.status, 409);
  const lockJson = (await claimLockConflict.json()) as any;
  assert.equal(lockJson.error, 'INVITE_IN_USE');
  assert.ok(Number(lockJson.retry_after_ms) > 0, 'INVITE_IN_USE must return positive retry_after_ms');

  // Device B1 sends signed /ack -> marks completed
  const ackB1Body = JSON.stringify({ invite_id: inviteId, device_id: devIdB1 });
  const ackB1 = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/ack', {
      method: 'POST',
      headers: {
        ...buildDevAuthV2Headers('POST', '/api/v1/welcome/ack', devIdB1, devB1.privKey, ackB1Body),
        'CF-Connecting-IP': '10.0.2.1',
      },
      body: ackB1Body,
    }),
    env,
    ctx
  );
  assert.equal(ackB1.status, 200, 'Signed welcome/ack must return 200');

  // Re-opening magic link on SAME device -> 410 INVITE_ALREADY_USED with claimed_by_this_device: true
  const reclaimSame = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.2.1' },
      body: JSON.stringify({
        invite_id: inviteId,
        claim_token_b64u: claimTokenB64u,
        device_id: devIdB1,
        device_pubkey_b64u: devB1.pubB64u,
        enc_pub_key: devB1.encPubB64u,
        enc_key_sig_b64u: encSigB1,
        platform: 'web',
        device_name: 'Laptop B1',
      }),
    }),
    env,
    ctx
  );
  assert.equal(reclaimSame.status, 410);
  const reclaimSameJson = (await reclaimSame.json()) as any;
  assert.equal(reclaimSameJson.error, 'INVITE_ALREADY_USED');
  assert.equal(reclaimSameJson.claimed_by_this_device, true);

  // Re-opening magic link on OTHER device -> 410 INVITE_ALREADY_USED with claimed_by_this_device: false
  const reclaimOther = await worker.fetch(
    new Request('https://tp.example/api/v1/welcome/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.2.2' },
      body: JSON.stringify({
        invite_id: inviteId,
        claim_token_b64u: claimTokenB64u,
        device_id: devIdB2,
        device_pubkey_b64u: devB2.pubB64u,
        enc_pub_key: devB2.encPubB64u,
        enc_key_sig_b64u: encSigB2,
        platform: 'web',
        device_name: 'Other Laptop',
      }),
    }),
    env,
    ctx
  );
  assert.equal(reclaimOther.status, 410);
  const reclaimOtherJson = (await reclaimOther.json()) as any;
  assert.equal(reclaimOtherJson.error, 'INVITE_ALREADY_USED');
  assert.equal(reclaimOtherJson.claimed_by_this_device, false);
  console.log('[PASS] Phase B1: Welcome-Envelope INVITE_IN_USE + INVITE_ALREADY_USED (claimed_by_this_device)');

  // B2: Guest-Pass delivery_tg_hash binding + request-slab validation (no 403 dead-end, zero plaintext TG ID)
  const ownerHash = 'uh_phase_b_owner_01';
  const ownerDev = genEd25519Device();
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    )
    .run(ownerHash, now, now);
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO user_devices (device_id, user_hash, platform, device_name, device_pubkey_b64u, enc_pub_key, wrapped_user_key_b64u, revoked_at, created_at, last_seen_at) VALUES (?, ?, 'web', 'Owner Browser', ?, ?, '', NULL, ?, ?)"
    )
    .run('dev_owner_b2', ownerHash, ownerDev.pubB64u, ownerDev.encPubB64u, now, now);
  const ownerTok = makeSessionToken(env.SESSION_SECRET, {
    uh: ownerHash,
    role: 'member',
    did: 'dev_owner_b2',
    exp: now + 3600_000,
  });
  const wrappedReadonlyKey = bytesToBase64Url(new Uint8Array(crypto.randomBytes(64)));
  const createGpRes = await worker.fetch(
    new Request('https://tp.example/api/user/guest-pass/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerTok}`,
        'CF-Connecting-IP': '10.0.2.3',
      },
      body: JSON.stringify({
        duration_hours: 168,
        label: 'Phase B Gast',
        wrapped_readonly_app_key_b64u: wrappedReadonlyKey,
      }),
    }),
    env,
    ctx
  );
  assert.equal(createGpRes.status, 200, 'Guest pass creation should succeed');
  const createGpJson = (await createGpRes.json()) as any;
  const passToken = String(createGpJson.pass_token);
  const passId = String(createGpJson.pass_id);

  const guestDevId = 'dev_phase_b_guest_01';
  const redeemGpRes = await worker.fetch(
    new Request('https://tp.example/api/auth/guest-pass', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.2.4' },
      body: JSON.stringify({ pass_token: passToken, device_id: guestDevId }),
    }),
    env,
    ctx
  );
  assert.equal(redeemGpRes.status, 200, 'Guest pass redemption should succeed');
  const guestSession = String(((await redeemGpRes.json()) as any).session_token);

  // Guest must remain blocked on owner-scoped /api/devices/self/delivery-target (403 GUEST_ACCESS_FORBIDDEN)
  const guestTgId = '777001234';
  const blockedDeviceBindRes = await worker.fetch(
    new Request('https://tp.example/api/devices/self/delivery-target', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession}`,
        'CF-Connecting-IP': '10.0.2.4',
      },
      body: JSON.stringify({ delivery_tg_id: guestTgId }),
    }),
    env,
    ctx
  );
  assert.equal(blockedDeviceBindRes.status, 403);
  assert.equal(((await blockedDeviceBindRes.json()) as any).error, 'GUEST_ACCESS_FORBIDDEN');

  // Guest binds their Telegram delivery target via guest-isolated /api/guest-pass/self/delivery-target
  const bindRes = await worker.fetch(
    new Request('https://tp.example/api/guest-pass/self/delivery-target', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession}`,
        'CF-Connecting-IP': '10.0.2.4',
      },
      body: JSON.stringify({ delivery_tg_id: guestTgId }),
    }),
    env,
    ctx
  );
  assert.equal(bindRes.status, 200, 'Guest pass must be allowed to bind delivery_tg_hash via /api/guest-pass/self/delivery-target');
  const bindJson = (await bindRes.json()) as any;
  assert.equal(bindJson.ok, true);
  assert.equal(bindJson.delivery_target_bound, true);

  // Verify DB stores HMAC hash, NOT plaintext telegram_user_id
  const gpDbRow = sqlite
    .prepare('SELECT delivery_tg_hash FROM guest_passes WHERE pass_id = ?')
    .get(passId) as any;
  assert.ok(gpDbRow && typeof gpDbRow.delivery_tg_hash === 'string' && gpDbRow.delivery_tg_hash.length >= 16);
  assert.notEqual(gpDbRow.delivery_tg_hash, guestTgId, 'Plaintext Telegram ID must NEVER be stored in D1');

  // Guest request-slab with FOREIGN target_chat_id -> 403 TARGET_CHAT_MISMATCH
  const foreignSlabRes = await worker.fetch(
    new Request('https://tp.example/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession}`,
        'CF-Connecting-IP': '10.0.2.4',
      },
      body: JSON.stringify({
        slab_id: '0123456789abcdef0123456789abcdef',
        target_chat_id: '999888777',
      }),
    }),
    env,
    ctx
  );
  assert.equal(foreignSlabRes.status, 403);
  assert.equal(((await foreignSlabRes.json()) as any).error, 'TARGET_CHAT_MISMATCH');

  // Guest request-slab with BOUND target_chat_id -> passes TARGET_CHAT_MISMATCH guard
  const boundSlabRes = await worker.fetch(
    new Request('https://tp.example/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession}`,
        'CF-Connecting-IP': '10.0.2.4',
      },
      body: JSON.stringify({
        slab_id: '0123456789abcdef0123456789abcdef',
        target_chat_id: guestTgId,
      }),
    }),
    env,
    ctx
  );
  const boundSlabJson = (await boundSlabRes.json()) as any;
  assert.notEqual(
    boundSlabJson.error,
    'TARGET_CHAT_MISMATCH',
    'Bound guest target_chat_id must pass TARGET_CHAT_MISMATCH guard'
  );
  assert.ok(
    boundSlabJson.error === 'STORAGE_CHANNELS_EMPTY' || boundSlabJson.error === 'FORBIDDEN_SLAB_ROUTING',
    `Expected routing stage after passing target guard, got ${boundSlabJson.error}`
  );

  // Revoke guest pass -> subsequent guest delivery-target must be rejected (403)
  sqlite.prepare('UPDATE guest_passes SET is_revoked = 1 WHERE pass_id = ?').run(passId);
  const revokedBindRes = await worker.fetch(
    new Request('https://tp.example/api/guest-pass/self/delivery-target', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestSession}`,
        'CF-Connecting-IP': '10.0.2.4',
      },
      body: JSON.stringify({ delivery_tg_id: guestTgId }),
    }),
    env,
    ctx
  );
  assert.equal(revokedBindRes.status, 403, 'Revoked guest pass must be blocked from guest delivery-target');
  console.log('[PASS] Phase B2: Guest-Pass delivery_tg_hash binding + TARGET_CHAT_MISMATCH guard + revocation');
}

async function runPhaseCTests(worker: any, baseEnv: any, sqlite: DatabaseSync) {
  const waitUntilPromises: Promise<any>[] = [];
  const ctx = {
    waitUntil: (p: Promise<any>) => {
      waitUntilPromises.push(Promise.resolve(p).catch(() => {}));
    },
  };
  const now = Date.now();
  const webhookSecret = 'test_webhook_secret_phase_c_01';

  // Cold isolate env WITHOUT BOT_USERNAME to prove async getMe resolution on 403 BOT_CHAT_NOT_STARTED
  const envC = {
    ...baseEnv,
    BOT_USERNAME: '',
    TELEGRAM_BOT_USERNAME: '',
    WEBHOOK_SECRET: webhookSecret,
  };

  // Seed storage channel + data slab + active member with device
  const chId = '-1001999888777';
  const slabId = 'abcdef0123456789abcdef0123456789';
  const slabRoot = '11'.repeat(32);
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO storage_channels (channel_id, role, is_active, created_at) VALUES (?, 'storage', 1, ?)"
    )
    .run(chId, now);
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, updated_at, created_at) VALUES (?, 'data', ?, 4242, ?, 201334784, ?, 1, ?, ?)"
    )
    .run(slabId, chId, 4242 * 1048576, slabRoot, now, now);

  const tgUserId = '555123456';
  const userHashC = bytesToBase64Url(
    new Uint8Array(
      crypto
        .createHmac('sha256', envC.USER_HASH_PEPPER)
        .update(tgUserId)
        .digest()
    )
  );
  const devC = genEd25519Device();
  const devIdC = 'dev_phase_c_delivery_01';
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, started_bots_mask, created_at, updated_at) VALUES (?, 'member', 'active', 1, 1, ?, ?)"
    )
    .run(userHashC, now, now);
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO user_devices (device_id, user_hash, platform, device_name, device_pubkey_b64u, enc_pub_key, wrapped_user_key_b64u, revoked_at, created_at, last_seen_at) VALUES (?, ?, 'web', 'Phase C Browser', ?, ?, '', NULL, ?, ?)"
    )
    .run(devIdC, userHashC, devC.pubB64u, devC.encPubB64u, now, now);
  const tokC = makeSessionToken(envC.SESSION_SECRET, {
    uh: userHashC,
    role: 'member',
    did: devIdC,
    exp: now + 3600_000,
  });

  const origFetch = globalThis.fetch;
  let telegramCopyAllowed = false;
  let copyMessageCalls: Array<{ token: string; body: any }> = [];
  let sentWebhookMsgs: any[] = [];

  globalThis.fetch = (async (input: any, init?: any) => {
    const urlStr = typeof input === 'string' ? input : String(input?.url || '');
    if (urlStr.includes('/getMe')) {
      return new Response(
        JSON.stringify({ ok: true, result: { id: 123456, is_bot: true, username: 'ColdResolvedBot' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/deleteMessage')) {
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }
    if (urlStr.includes('/sendMessage')) {
      sentWebhookMsgs.push(JSON.parse(String(init?.body || '{}')));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 });
    }
    if (urlStr.includes('/copyMessage')) {
      const m = urlStr.match(/\/bot([^/]+)\/copyMessage/);
      const token = m ? m[1] : '';
      const parsed = JSON.parse(String(init?.body || '{}'));
      copyMessageCalls.push({ token, body: parsed });
      if (!telegramCopyAllowed) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 403,
            description: "Forbidden: bot can't initiate conversation with a user",
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 9001 + copyMessageCalls.length } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected external fetch in Phase C test: ${urlStr}`);
  }) as typeof fetch;

  try {
    // C1+C2 Step 1: First request hits Telegram 403 -> clears started_bots_mask to 0 AND resolves bot_username via async getMe
    const req1 = await worker.fetch(
      new Request('https://tp.example/api/v1/stream/request-slab', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokC}`,
          'CF-Connecting-IP': '10.0.3.1',
        },
        body: JSON.stringify({ slab_id: slabId, target_chat_id: tgUserId }),
      }),
      envC,
      ctx
    );
    assert.equal(req1.status, 403);
    const json1 = (await req1.json()) as any;
    assert.equal(json1.error, 'BOT_CHAT_NOT_STARTED');
    assert.equal(json1.bot_username, 'ColdResolvedBot', 'Cold isolate must resolve bot_username via async getMe');
    assert.equal(json1.bot_start_url, 'https://t.me/ColdResolvedBot?start=play');
    const maskAfter403 = sqlite
      .prepare('SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?')
      .get(userHashC) as any;
    assert.equal(Number(maskAfter403.started_bots_mask), 0, 'Mask bit should be cleared after Telegram 403');

    // C1 Step 2: User starts bot -> now probe_started: true breaks out of started_bots_mask=0 trap AND restores mask to 1!
    telegramCopyAllowed = true;
    const reqProbe = await worker.fetch(
      new Request('https://tp.example/api/v1/stream/request-slab', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokC}`,
          'CF-Connecting-IP': '10.0.3.1',
        },
        body: JSON.stringify({ slab_id: slabId, target_chat_id: tgUserId, probe_started: true }),
      }),
      envC,
      ctx
    );
    assert.equal(reqProbe.status, 200, 'probe_started: true must self-heal when user has started the bot');
    const jsonProbe = (await reqProbe.json()) as any;
    assert.equal(jsonProbe.ok, true);
    assert.ok(String(jsonProbe.correlation_tag || '').startsWith('tp:'));
    const maskAfterProbe = sqlite
      .prepare('SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?')
      .get(userHashC) as any;
    assert.equal(Number(maskAfterProbe.started_bots_mask), 1, 'Mask bit must be atomically restored to 1 on copyMessage 200 OK');
    console.log('[PASS] Phase C1+C2: Async getMe bot_start_url + probe_started self-healing restores started_bots_mask');

    // C1 Step 3: Webhook /start play restores started_bots_mask = 1 directly (including second-account delivery_tg_hash)
    sqlite
      .prepare('UPDATE allowed_users SET started_bots_mask = 0 WHERE user_hash = ?')
      .run(userHashC);
    const hookRes = await worker.fetch(
      new Request('https://tp.example/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
        },
        body: JSON.stringify({
          update_id: 77001,
          message: {
            message_id: 55,
            from: { id: Number(tgUserId), is_bot: false, first_name: 'Tester' },
            chat: { id: Number(tgUserId), type: 'private' },
            text: '/start play',
          },
        }),
      }),
      envC,
      ctx
    );
    assert.equal(hookRes.status, 200);
    await Promise.all(waitUntilPromises.splice(0));
    const maskAfterWebhook = sqlite
      .prepare('SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?')
      .get(userHashC) as any;
    assert.equal(Number(maskAfterWebhook.started_bots_mask), 1, 'Private /start play webhook must restore started_bots_mask');
    assert.ok(
      sentWebhookMsgs.some((m) => String(m?.text || '').includes('Stream-Zustellung aktiviert')),
      'Webhook /start play should acknowledge activation cleanly'
    );
    console.log('[PASS] Phase C1b: Webhook /start play atomically restores started_bots_mask (0 plaintext chat_id)');

    // C3: Multi-Bot Pool health-aware selection skips flooded bot0 and routes directly to healthy bot1
    const envMulti = {
      ...baseEnv,
      BOT_TOKEN: '111111:PRIMARY_FLOODED_TOKEN',
      BOT_USERNAME: 'FloodedBot0',
      DELIVERY_BOT_TOKENS: JSON.stringify(['222222:HEALTHY_BACKUP_TOKEN']),
      DELIVERY_BOT_USERNAMES: JSON.stringify(['HealthyBot1']),
    };
    sqlite
      .prepare('UPDATE allowed_users SET started_bots_mask = 3 WHERE user_hash = ?')
      .run(userHashC);
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO delivery_bots (bot_id, bot_username, zone, mode, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at) VALUES ('b0', 'floodedbot0', 'eu-central', 'delivery', 1, 'healthy', ?, 3, 0, ?, ?)"
      )
      .run(now + 120_000, now, now);
    sqlite
      .prepare(
        "INSERT OR REPLACE INTO delivery_bots (bot_id, bot_username, zone, mode, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at) VALUES ('b1', 'healthybot1', 'eu-central', 'delivery', 1, 'healthy', 0, 0, 0, ?, ?)"
      )
      .run(now, now);

    copyMessageCalls = [];
    const reqMulti = await worker.fetch(
      new Request('https://tp.example/api/v1/stream/request-slab', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokC}`,
          'CF-Connecting-IP': '10.0.3.2',
        },
        body: JSON.stringify({ slab_id: slabId, target_chat_id: tgUserId, force_refresh: true }),
      }),
      envMulti,
      ctx
    );
    assert.equal(reqMulti.status, 200);
    const jsonMulti = (await reqMulti.json()) as any;
    assert.equal(jsonMulti.bot_username, 'HealthyBot1', 'Flooded bot0 must be deprioritized in favor of HealthyBot1');
    assert.equal(copyMessageCalls.length, 1);
    assert.equal(copyMessageCalls[0].token, '222222:HEALTHY_BACKUP_TOKEN');
    console.log('[PASS] Phase C3: Multi-Bot delivery_bots health-aware routing skips flooded bot0 -> HealthyBot1');
  } finally {
    globalThis.fetch = origFetch;
  }
}

async function runPhaseDTests() {
  const fs = await import('node:fs');

  // D1: Verify SlabDataSource.kt preserves local cached slab fallback, probe_started arming, and actionable German errors
  const slabSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'android-app/app/src/main/java/com/teleport/app/SlabDataSource.kt'),
    'utf8'
  );
  assert.ok(slabSrc.includes('fun armBotStartedProbe('), 'SlabDataSource must expose armBotStartedProbe');
  assert.ok(slabSrc.includes('put("probe_started", true)'), 'SlabDataSource must send probe_started when armed');
  assert.ok(slabSrc.includes('put("exclude_bot_username", excludeBotUsername)'), 'SlabDataSource must pass exclude_bot_username on 429 failover');
  assert.ok(slabSrc.includes('D1_DAILY_WRITE_LIMIT_EXCEEDED'), 'SlabDataSource must translate D1_DAILY_WRITE_LIMIT_EXCEEDED');
  assert.ok(slabSrc.includes('previousLocalState != null'), 'SlabDataSource must retain local cached slab fallback when Worker fails');
  assert.ok(slabSrc.includes('ZERO_BLOCK = ByteArray(16384)'), 'SlabDataSource must preserve 16-KiB block zeroize');
  console.log('[PASS] Phase D1: SlabDataSource.kt offline local fallback, probe_started, 429 failover & zeroize invariants verified');

  // D2: Verify teleport-catalog-sync.ts persists R2 origin in IndexedDB meta and triggers 0-Worker R2 sync even offline
  const syncSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/catalog/teleport-catalog-sync.ts'),
    'utf8'
  );
  assert.ok(
    syncSrc.includes("tp_r2_snapshot_public_url"),
    'teleport-catalog-sync.ts must persist & load tp_r2_snapshot_public_url in IndexedDB meta'
  );
  assert.ok(
    syncSrc.includes('const r2AppliedOffline = snapshotApplied && totalUpserted > 0;'),
    'teleport-catalog-sync.ts must dispatch catalog-synced event when R2 snapshot succeeds while Worker is offline'
  );
  console.log('[PASS] Phase D2: 0-Worker R2 persisted origin + offline catalog fallback invariants verified');

  // D3: Verify public/sw.js cold-offline HTML recovery page & TeleportOfflineShellManager.kt empty-source guidance (no innerHTML)
  const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'public/sw.js'), 'utf8');
  assert.ok(
    swSrc.includes('TelePort ist gerade nicht erreichbar') && swSrc.includes('status: 503'),
    'public/sw.js must serve self-contained German 503 offline recovery HTML on cold offline start'
  );
  const offlineShellSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'android-app/app/src/main/java/com/teleport/app/TeleportOfflineShellManager.kt'),
    'utf8'
  );
  assert.ok(
    offlineShellSrc.includes('Für diesen Titel sind lokal noch keine Stream-Quellen zwischengespeichert'),
    'TeleportOfflineShellManager.kt must guide user when a cached title has no local sources yet'
  );
  const playerSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'android-app/app/src/main/java/com/teleport/app/PlayerActivity.kt'),
    'utf8'
  );
  assert.ok(
    playerSrc.includes('LanQrSetupServer.generateQrBitmap(safeUrl') &&
      playerSrc.includes('pendingBotStartAutoRetry'),
    'PlayerActivity.kt must render TV QR code & auto-retry in onResume after /start'
  );
  console.log('[PASS] Phase D3: Cold offline SW HTML recovery, Android offline shell guidance & Fire TV QR 403 dialog verified');
}

async function main() {
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createMockD1(sqlite);
  const adminKp = crypto.generateKeyPairSync('ed25519');
  const adminSpki = adminKp.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const adminPubB64u = bytesToBase64Url(new Uint8Array(adminSpki.subarray(adminSpki.length - 32)));

  const env = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_NO_DEAD_ENDS',
    TELEGRAM_BOT_TOKEN: '123456:TEST_BOT_TOKEN_NO_DEAD_ENDS',
    SESSION_SECRET: 'no_dead_ends_session_secret_0123456789',
    TELEPORT_SESSION_SECRET: 'no_dead_ends_session_secret_0123456789',
    USER_HASH_PEPPER: 'no_dead_ends_pepper_0123456789abcdef',
    USER_ID_PEPPER: 'no_dead_ends_pepper_0123456789abcdef',
    ADMIN_ED25519_PUBKEY: adminPubB64u,
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    BOT_USERNAME: 'TelePortTestBot',
  };

  await runPhaseATests(worker, env, sqlite, adminKp.privateKey);
  await runPhaseBTests(worker, env, sqlite);
  await runPhaseCTests(worker, env, sqlite);
  await runPhaseDTests();
  console.log('ALL NO-DEAD-ENDS REGRESSION TESTS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
