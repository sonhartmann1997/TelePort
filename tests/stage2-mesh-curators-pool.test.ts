import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url, encryptGcmV2Envelope, wrapKeyEnvelopeV2 } from '../src/crypto/teleport-crypto-v2';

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
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Shim(sqlite);

  const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const adminPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey)));

  const trustedDevKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const trustedDevPubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', trustedDevKp.publicKey))
  );

  const memberDevKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const memberDevPubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', memberDevKp.publicKey))
  );

  const webhookSecret = 'test_webhook_secret_mesh_0001';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_MESH',
    WEBHOOK_SECRET: webhookSecret,
    USER_HASH_PEPPER: 'test_pepper_mesh_0001',
    SESSION_HMAC_SECRET: 'test_session_mesh_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  // Init schema
  const initH = await signAdminHeaders('GET', '/api/v1/admin/proposals', '', adminKp.privateKey);
  const initR = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/proposals', { method: 'GET', headers: initH }),
    env,
    ctx
  );
  assert.equal(initR.status, 200);

  // 1. TPMESH1. Bot-to-Bot Signed Envelope + Nonce Replay Guard
  const meshSeq = 12;
  const meshTs = Math.floor(Date.now() / 1000);
  const meshNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
  const meshSha = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex');
  const meshSigningInput = `TPMESH1.${meshSeq}.${meshTs}.${meshNonce}.${meshSha}`;
  const meshSigB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(meshSigningInput)))
  );
  const meshCaption = `${meshSigningInput}.${meshSigB64u}`;

  const meshRes1 = await worker.fetch(
    new Request('https://teleport.example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
      },
      body: JSON.stringify({
        update_id: 2001,
        message: { message_id: 99, from: { id: 777, is_bot: true }, chat: { id: 777 }, caption: meshCaption },
      }),
    }),
    env,
    ctx
  );
  assert.equal(meshRes1.status, 200);
  const meshJson1 = (await meshRes1.json()) as { ok?: boolean; mesh_accepted?: boolean; seq?: number };
  assert.equal(meshJson1.mesh_accepted, true);
  assert.equal(meshJson1.seq, 12);

  // Replay of same nonce -> silently dropped with plain "OK" 200 (never accepted twice!)
  const meshResReplay = await worker.fetch(
    new Request('https://teleport.example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
      },
      body: JSON.stringify({
        update_id: 2002,
        message: { message_id: 100, from: { id: 777, is_bot: true }, chat: { id: 777 }, caption: meshCaption },
      }),
    }),
    env,
    ctx
  );
  assert.equal(meshResReplay.status, 200);
  assert.equal(await meshResReplay.text(), 'OK');
  console.log('[PASS] 1. TPMESH1. signed Bot-to-Bot verification & nonce anti-replay verified');

  // Seed trusted curator & normal member + devices + valid tp1s session tokens (issued by admin-ops / session)
  const now = Date.now();
  const trustedUh = 'trusted_curator_hash_01';
  const trustedDid = 'dev_curator_01';
  const memberUh = 'member_user_hash_01';
  const memberDid = 'dev_member_01';

  sqlite
    .prepare("INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'trusted', 'active', ?, ?)")
    .run(trustedUh, now, now);
  sqlite
    .prepare("INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)")
    .run(memberUh, now, now);
  sqlite
    .prepare(
      "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, last_seen_at, created_at) VALUES (?, ?, 'web', 'Curator Web', ?, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'sig', 'wrap', ?, ?)"
    )
    .run(trustedUh, trustedDid, trustedDevPubB64u, now, now);
  sqlite
    .prepare(
      "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, last_seen_at, created_at) VALUES (?, ?, 'web', 'Member Web', ?, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'sig', 'wrap', ?, ?)"
    )
    .run(memberUh, memberDid, memberDevPubB64u, now, now);

  async function issueSessionToken(uh: string, did: string): Promise<string> {
    const bodyB64u = bytesToBase64Url(
      new TextEncoder().encode(JSON.stringify({ uh, did, exp: Date.now() + 3600_000 }))
    );
    const signingInput = `tp1s.${bodyB64u}`;
    const hmacKey = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('test_session_mesh_0001'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = new Uint8Array(await webcrypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(signingInput)));
    return `${signingInput}.${bytesToBase64Url(sig)}`;
  }

  const trustedTok = await issueSessionToken(trustedUh, trustedDid);
  const memberTok = await issueSessionToken(memberUh, memberDid);

  // 2. Curator Key Envelopes: grant real 0x02 wrap envelope -> trusted gets 200, member gets 403
  const recipientKp = (await webcrypto.subtle.generateKey({ name: 'X25519' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const recipientPubB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.exportKey('raw', recipientKp.publicKey))
  );
  const wrappedCuratorEnv = await wrapKeyEnvelopeV2({
    plaintextKeyBytes: new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32))),
    recipientEncPubB64u: recipientPubB64u,
    activePsk32: new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32))),
    userHash: trustedUh,
    deviceId: trustedDid,
    keySlot: 'curator',
  });
  const grantBody = JSON.stringify({
    user_hash: trustedUh,
    device_id: trustedDid,
    wrapped_ingest_priv_b64u: wrappedCuratorEnv,
  });
  const grantH = await signAdminHeaders('POST', '/api/v1/admin/curators/grant', grantBody, adminKp.privateKey);
  const grantRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/curators/grant', {
      method: 'POST',
      headers: grantH,
      body: grantBody,
    }),
    env,
    ctx
  );
  assert.equal(grantRes.status, 200);

  const curSelfRes = await worker.fetch(
    new Request('https://teleport.example.test/api/curators/self/envelope', {
      method: 'GET',
      headers: { Authorization: `Bearer ${trustedTok}`, 'X-Device-Id': trustedDid },
    }),
    env,
    ctx
  );
  assert.equal(curSelfRes.status, 200);
  const curSelfJson = (await curSelfRes.json()) as { wrapped_ingest_priv_b64u: string };
  assert.equal(curSelfJson.wrapped_ingest_priv_b64u, wrappedCuratorEnv);

  const memSelfRes = await worker.fetch(
    new Request('https://teleport.example.test/api/curators/self/envelope', {
      method: 'GET',
      headers: { Authorization: `Bearer ${memberTok}`, 'X-Device-Id': memberDid },
    }),
    env,
    ctx
  );
  assert.equal(memSelfRes.status, 403);
  console.log('[PASS] 2. Curator Key Envelopes (trusted 200, member 403) verified');

  // 3. Mirror Proposals: real 0x02 encrypted proposal + device-Ed25519 signature + Admin review
  const propAppKey = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32)));
  const encProp = await encryptGcmV2Envelope(
    JSON.stringify({ tmdb_id: 603, tg_uri: 'tg://-1009990002/701' }),
    propAppKey,
    'teleport:proposal:tv_603',
    1024
  );
  const encHashHex = Buffer.from(
    await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(encProp))
  ).toString('hex');
  const propMsg = `TP_PROPOSAL:crypted_mirror:tv_603:1:2:${encHashHex}`;
  const propSig = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.sign('Ed25519', trustedDevKp.privateKey, new TextEncoder().encode(propMsg)))
  );

  const propRes = await worker.fetch(
    new Request('https://teleport.example.test/api/community/proposals', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${trustedTok}`,
        'X-Device-Id': trustedDid,
      },
      body: JSON.stringify({
        kind: 'crypted_mirror',
        media_id: 'tv_603',
        season: 1,
        episode: 2,
        encrypted_proposal_b64u: encProp,
        device_sig_b64u: propSig,
      }),
    }),
    env,
    ctx
  );
  assert.equal(propRes.status, 200);
  const propJson = (await propRes.json()) as { proposal_id: string; status: string };
  assert.equal(propJson.status, 'pending');

  // Bad signature rejected (401)
  const badPropRes = await worker.fetch(
    new Request('https://teleport.example.test/api/community/proposals', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${trustedTok}`,
        'X-Device-Id': trustedDid,
      },
      body: JSON.stringify({
        kind: 'crypted_mirror',
        media_id: 'tv_603',
        season: 1,
        episode: 3,
        encrypted_proposal_b64u: encProp,
        device_sig_b64u: propSig,
      }),
    }),
    env,
    ctx
  );
  assert.equal(badPropRes.status, 401);

  const revBody = JSON.stringify({ proposal_id: propJson.proposal_id, status: 'approved' });
  const revH = await signAdminHeaders('POST', '/api/v1/admin/proposals/review', revBody, adminKp.privateKey);
  const revRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/proposals/review', {
      method: 'POST',
      headers: revH,
      body: revBody,
    }),
    env,
    ctx
  );
  assert.equal(revRes.status, 200);
  console.log('[PASS] 3. Mirror Proposals (device Ed25519 signature + Admin approve) verified');

  // 4. Smart Round-Robin & 429 Bypass + Encrypted Local Token Storage
  for (const b of [
    {
      bot_id: 'pool_bot_1',
      bot_username: 'tp_pool_one_bot',
      raw_token: '111111:SECRET_TOKEN_ONE',
      accessible_channels: ['-1009990002'],
      flood_until: Date.now() + 60_000,
    },
    {
      bot_id: 'pool_bot_2',
      bot_username: 'tp_pool_two_bot',
      mode: 'federated_peer',
      peer_origin: 'https://friend-worker.workers.dev',
      accessible_channels: ['-1009990002'],
      flood_until: 0,
    },
  ]) {
    const bb = JSON.stringify(b);
    const bh = await signAdminHeaders('POST', '/api/v1/admin/delivery-bots', bb, adminKp.privateKey);
    const br = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/delivery-bots', {
        method: 'POST',
        headers: bh,
        body: bb,
      }),
      env,
      ctx
    );
    assert.equal(br.status, 200);
  }
  const storedTokRow = sqlite
    .prepare("SELECT encrypted_token_b64u FROM delivery_bots WHERE bot_id = 'pool_bot_1'")
    .get() as { encrypted_token_b64u: string };
  assert.ok(storedTokRow.encrypted_token_b64u.length > 20);
  assert.equal(storedTokRow.encrypted_token_b64u.includes('SECRET_TOKEN_ONE'), false, 'Token must never be plaintext');

  const pickPath = '/api/v1/admin/delivery-bots?pick_channel=-1009990002';
  const pickH = await signAdminHeaders('GET', pickPath, '', adminKp.privateKey);
  const pickRes = await worker.fetch(
    new Request(`https://teleport.example.test${pickPath}`, { method: 'GET', headers: pickH }),
    env,
    ctx
  );
  assert.equal(pickRes.status, 200);
  const pickJson = (await pickRes.json()) as { selected_bot: { bot_id: string } | null };
  assert.equal(pickJson.selected_bot?.bot_id, 'pool_bot_2', 'Flooded bot_1 must be bypassed in favor of bot_2');
  console.log('[PASS] 4. Smart Round-Robin, 429 flood_until bypass & encrypted bot token verified');

  console.log('\nALL STAGE 2 (4.4) MESH, CURATORS & BOT POOL TESTS PASSED');
}

runTests().catch((err) => {
  console.error('[stage2-mesh-curators-pool.test] FAILED:', err);
  process.exit(1);
});
