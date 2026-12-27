import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url, base64UrlToBytes } from '../src/crypto/teleport-crypto-v2';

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

async function unsealAirlockPayload(
  sealedB64u: string,
  ingestPrivKey: CryptoKey,
  airlockChatId: string,
  airlockMsgId: number
): Promise<Record<string, unknown>> {
  const raw = base64UrlToBytes(sealedB64u);
  assert.equal(raw[0], 0x02, 'Sealed box must start with version byte 0x02');
  const ephPubRaw = raw.slice(1, 33);
  const iv = raw.slice(33, 45);
  const ct = raw.slice(45);
  const ephPubKey = await webcrypto.subtle.importKey('raw', ephPubRaw, { name: 'X25519' }, false, []);
  const sharedBits = await webcrypto.subtle.deriveBits({ name: 'X25519', public: ephPubKey }, ingestPrivKey, 256);
  const hkdfKey = await webcrypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const aesKey = await webcrypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: ephPubRaw,
      info: new TextEncoder().encode('v1.5|airlock|seal'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const aad = new TextEncoder().encode(`v1.5|airlock|${airlockChatId}|${airlockMsgId}`);
  const plainBuf = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, ct);
  return JSON.parse(new TextDecoder().decode(plainBuf)) as Record<string, unknown>;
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

  const ingestKp = (await webcrypto.subtle.generateKey({ name: 'X25519' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const ingestPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', ingestKp.publicKey)));

  const webhookSecret = 'test_webhook_secret_v15_airlock_0001';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_V15',
    WEBHOOK_SECRET: webhookSecret,
    USER_HASH_PEPPER: 'test_pepper_v15_airlock_0001',
    SESSION_HMAC_SECRET: 'test_session_v15_airlock_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    INGEST_X25519_PUBLIC_KEY: ingestPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  // Trigger schema init via /api/v1/admin/delivery-bots
  const initHeaders = await signAdminHeaders('GET', '/api/v1/admin/delivery-bots', '', adminKp.privateKey);
  const initRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/delivery-bots', { method: 'GET', headers: initHeaders }),
    env,
    ctx
  );
  assert.equal(initRes.status, 200, 'Schema init & delivery-bots GET must return 200');

  // Seed 1 airlock channel + 2 storage channels
  const now = Date.now();
  sqlite
    .prepare(
      "INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) VALUES (?, ?, 'eu-central', 1, 2, 1, 'healthy', 0, ?)"
    )
    .run('-1009990001', 'airlock', now);
  sqlite
    .prepare(
      "INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) VALUES (?, ?, 'eu-central', 1, 2, 1, 'healthy', 0, ?)"
    )
    .run('-1009990002', 'storage', now);
  sqlite
    .prepare(
      "INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) VALUES (?, ?, 'eu-central', 1, 2, 1, 'healthy', 0, ?)"
    )
    .run('-1009990003', 'storage', now);

  // 1. Bot-Loop-Breaker: unsigned bot message -> silent 200 OK
  const botLoopRes = await worker.fetch(
    new Request('https://teleport.example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
      },
      body: JSON.stringify({
        update_id: 1001,
        message: { message_id: 1, from: { id: 999, is_bot: true }, chat: { id: 999 }, text: 'hello loop' },
      }),
    }),
    env,
    ctx
  );
  assert.equal(botLoopRes.status, 200, 'Bot-Loop-Breaker must silently return 200 OK');
  console.log('[PASS] 1. Bot-Loop-Breaker silently drops unsigned bot messages (200 OK)');

  // 2. Airlock channel_post capture -> X25519 Sealed-Box in D1 (0 plaintext filenames!)
  const airlockRes = await worker.fetch(
    new Request('https://teleport.example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
      },
      body: JSON.stringify({
        update_id: 1002,
        channel_post: {
          message_id: 42,
          chat: { id: -1009990001, type: 'channel' },
          caption: 'The Matrix (1999) 2160p',
          video: {
            file_id: 'BAACAgIAAxkBAA',
            file_unique_id: 'AgAD_matrix_4k',
            file_name: 'The.Matrix.1999.2160p.HEVC.mkv',
            mime_type: 'video/x-matroska',
            file_size: 4200000000,
            width: 3840,
            height: 2160,
            duration: 8160,
          },
        },
      }),
    }),
    env,
    ctx
  );
  assert.equal(airlockRes.status, 200);
  const airlockJson = (await airlockRes.json()) as { ok: boolean; airlock_queued?: boolean };
  assert.equal(airlockJson.airlock_queued, true);

  const queueRow = sqlite
    .prepare('SELECT * FROM community_ingest_queue WHERE airlock_chat_id = ? AND airlock_msg_id = ?')
    .get('-1009990001', 42) as Record<string, unknown>;
  assert.ok(queueRow, 'Airlock row must exist in community_ingest_queue');
  assert.equal(queueRow.status, 'pending_clone');
  assert.equal(queueRow.msg_kind, 'media');
  const rawDump = JSON.stringify(queueRow);
  assert.equal(rawDump.includes('Matrix'), false, 'ZERO plaintext filenames allowed in D1!');

  // Decrypt locally with private key & verify AAD tamper rejection
  const unsealed = await unsealAirlockPayload(
    String(queueRow.sealed_meta_b64u),
    ingestKp.privateKey,
    '-1009990001',
    42
  );
  assert.equal(unsealed.file_name, 'The.Matrix.1999.2160p.HEVC.mkv');
  assert.equal(unsealed.width, 3840);
  await assert.rejects(
    () => unsealAirlockPayload(String(queueRow.sealed_meta_b64u), ingestKp.privateKey, '-1009990001', 43),
    'Tampered AAD (wrong msg_id) must fail GCM authentication'
  );
  console.log('[PASS] 2. Airlock X25519 Sealed-Box capture (0 plaintext in D1, local decrypt & AAD verified)');

  // 3. Cron Replicator (runTeleportV1ScheduledTick): copyMessage (caption "") + deleteMessage + ready_for_match
  const origFetch = globalThis.fetch;
  const tgCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
  let nextCopiedMsgId = 700;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes('api.telegram.org/bot')) {
      const m = u.split('/').pop() ?? '';
      const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      tgCalls.push({ method: m, body: parsedBody });
      if (m === 'copyMessage') {
        nextCopiedMsgId += 1;
        return new Response(JSON.stringify({ ok: true, result: { message_id: nextCopiedMsgId } }), { status: 200 });
      }
      if (m === 'deleteMessage') {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
    }
    return origFetch(input as any, init);
  }) as typeof fetch;

  try {
    await worker.scheduled({}, env, ctx);
  } finally {
    globalThis.fetch = origFetch;
  }

  const copyCalls = tgCalls.filter((c) => c.method === 'copyMessage');
  const delCalls = tgCalls.filter((c) => c.method === 'deleteMessage');
  assert.equal(copyCalls.length, 2, 'Should clone into both active storage channels');
  assert.equal(copyCalls[0].body.caption, '', 'copyMessage must strip caption');
  assert.equal(delCalls.length, 1, 'Should delete intermediate airlock message');
  assert.equal(delCalls[0].body.chat_id, '-1009990001');
  assert.equal(delCalls[0].body.message_id, 42);

  // Admin queue read + ack
  const qHeaders = await signAdminHeaders(
    'GET',
    '/api/v1/admin/airlock/queue?status=ready_for_match',
    '',
    adminKp.privateKey
  );
  const qRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/airlock/queue?status=ready_for_match', {
      method: 'GET',
      headers: qHeaders,
    }),
    env,
    ctx
  );
  const qData = (await qRes.json()) as { ok: boolean; items: Array<{ id: string; replicated_refs_json: string }> };
  assert.equal(qData.items.length, 1);
  const refs = JSON.parse(qData.items[0].replicated_refs_json) as Array<{ tg_uri: string }>;
  assert.equal(refs.length, 2);

  const ackBody = JSON.stringify({ ids: [qData.items[0].id] });
  const ackHeaders = await signAdminHeaders('POST', '/api/v1/admin/airlock/ack', ackBody, adminKp.privateKey);
  const ackRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/airlock/ack', {
      method: 'POST',
      headers: ackHeaders,
      body: ackBody,
    }),
    env,
    ctx
  );
  assert.equal(ackRes.status, 200);
  console.log('[PASS] 3. Cron Replicator (copyMessage x2, deleteMessage, ready_for_match -> matched)');

  // 4. Hard 5-Bot-Per-Channel Cap (CONTRACT §7.3 anti-BOTS_TOO_MUCH)
  for (let i = 1; i <= 5; i++) {
    const bBody = JSON.stringify({
      bot_id: `bot_zone1_${i}`,
      bot_username: `tp_deliv_${i}_bot`,
      zone: 'eu-central',
      mode: 'delivery',
      accessible_channels: ['-1009990002'],
    });
    const bHeaders = await signAdminHeaders('POST', '/api/v1/admin/delivery-bots', bBody, adminKp.privateKey);
    const bRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/delivery-bots', {
        method: 'POST',
        headers: bHeaders,
        body: bBody,
      }),
      env,
      ctx
    );
    assert.equal(bRes.status, 200, `Bot #${i} should be accepted`);
  }
  const b6Body = JSON.stringify({
    bot_id: 'bot_zone1_6',
    bot_username: 'tp_deliv_6_bot',
    zone: 'eu-central',
    mode: 'delivery',
    accessible_channels: ['-1009990002'],
  });
  const b6Headers = await signAdminHeaders('POST', '/api/v1/admin/delivery-bots', b6Body, adminKp.privateKey);
  const b6Res = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/delivery-bots', {
      method: 'POST',
      headers: b6Headers,
      body: b6Body,
    }),
    env,
    ctx
  );
  assert.equal(b6Res.status, 409, '6th bot on same storage channel must be rejected with 409');
  const b6Json = (await b6Res.json()) as { error: string; limit: number };
  assert.equal(b6Json.error, 'MAX_BOTS_PER_STORAGE_CHANNEL_EXCEEDED');
  assert.equal(b6Json.limit, 5);
  console.log('[PASS] 4. Hard 5-Bot-Per-Storage-Channel cap enforced (6th bot -> 409)');

  // 5. Partial Airlock replication (HTTP 500 on 2nd channel): must NOT delete source, persist refs, skip on retry
  {
    const partialItemId = 'air_partial_http500_01';
    const partialMsgId = 101;
    const t0 = Date.now();
    sqlite
      .prepare(
        "INSERT INTO community_ingest_queue (id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at) VALUES (?, ?, ?, 'media', 'AgTEST', 'pending_clone', 3, '[]', 0, '', ?, ?)"
      )
      .run(partialItemId, '-1009990001', partialMsgId, t0, t0);

    const calls5: Array<{ method: string; chatId: string }> = [];
    let failSecond = true;
    const origFetch5 = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes('api.telegram.org/bot')) {
        const m = u.split('/').pop() ?? '';
        const bodyObj = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        calls5.push({ method: m, chatId: String(bodyObj.chat_id || '') });
        if (m === 'copyMessage') {
          if (bodyObj.chat_id === '-1009990003' && failSecond) {
            return new Response(JSON.stringify({ ok: false, error_code: 500, description: 'Internal error' }), {
              status: 500,
            });
          }
          const msgId = bodyObj.chat_id === '-1009990002' ? 8102 : 8103;
          return new Response(JSON.stringify({ ok: true, result: { message_id: msgId } }), { status: 200 });
        }
        if (m === 'deleteMessage') {
          return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
        }
      }
      return origFetch5(input as any, init);
    }) as typeof fetch;

    try {
      const stepBody = JSON.stringify({ force: true });
      const stepH1 = await signAdminHeaders('POST', '/api/v1/admin/replication/step', stepBody, adminKp.privateKey);
      const stepR1 = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/admin/replication/step', {
          method: 'POST',
          headers: stepH1,
          body: stepBody,
        }),
        env,
        ctx
      );
      assert.equal(stepR1.status, 200);
      const j1 = (await stepR1.json()) as {
        processed: boolean;
        status: string;
        fail_count: number;
        partial?: boolean;
      };
      assert.equal(j1.processed, false);
      assert.equal(j1.status, 'pending_clone');
      assert.equal(j1.fail_count, 1);
      assert.equal(j1.partial, true);
      assert.equal(calls5.filter((c) => c.method === 'deleteMessage').length, 0, 'Must NOT delete airlock msg on partial failure');

      const midRow = sqlite
        .prepare('SELECT status, fail_count, replicated_refs_json, last_error FROM community_ingest_queue WHERE id = ?')
        .get(partialItemId) as Record<string, unknown>;
      assert.equal(midRow.status, 'pending_clone');
      assert.equal(midRow.fail_count, 1);
      assert.ok(String(midRow.last_error || '').length > 0);
      const midRefs = JSON.parse(String(midRow.replicated_refs_json)) as Array<{ channel_id: string; bot_api_msg_id: number }>;
      assert.equal(midRefs.length, 1);
      assert.equal(midRefs[0].channel_id, '-1009990002');
      assert.equal(midRefs[0].bot_api_msg_id, 8102);

      // Retry: must skip -1009990002 and only copy -1009990003, then deleteMessage once
      calls5.length = 0;
      failSecond = false;
      const stepH2 = await signAdminHeaders('POST', '/api/v1/admin/replication/step', stepBody, adminKp.privateKey);
      const stepR2 = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/admin/replication/step', {
          method: 'POST',
          headers: stepH2,
          body: stepBody,
        }),
        env,
        ctx
      );
      assert.equal(stepR2.status, 200);
      const j2 = (await stepR2.json()) as { processed: boolean; status: string };
      assert.equal(j2.processed, true);
      assert.equal(j2.status, 'ready_for_match');
      assert.deepEqual(
        calls5.filter((c) => c.method === 'copyMessage').map((c) => c.chatId),
        ['-1009990003'],
        'Retry must skip already replicated channel -1009990002'
      );
      assert.equal(calls5.filter((c) => c.method === 'deleteMessage').length, 1);

      const finalRow = sqlite
        .prepare('SELECT status, replicated_refs_json, last_error FROM community_ingest_queue WHERE id = ?')
        .get(partialItemId) as Record<string, unknown>;
      assert.equal(finalRow.status, 'ready_for_match');
      assert.equal(finalRow.last_error, '');
      const finalRefs = JSON.parse(String(finalRow.replicated_refs_json)) as Array<{ channel_id: string }>;
      assert.deepEqual(
        finalRefs.map((r) => r.channel_id),
        ['-1009990002', '-1009990003']
      );
    } finally {
      globalThis.fetch = origFetch5;
    }
  }
  console.log('[PASS] 5. Partial Airlock HTTP 500 keeps source, persists refs, and skips copied channel on retry');

  // 6. Partial Airlock FloodWait (429 on 2nd channel): must NOT delete source, persist refs, keep fail_count = 0
  {
    const floodItemId = 'air_partial_flood_01';
    const floodMsgId = 102;
    const t0 = Date.now();
    sqlite
      .prepare(
        "INSERT INTO community_ingest_queue (id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at) VALUES (?, ?, ?, 'media', 'AgTEST', 'pending_clone', 3, '[]', 0, '', ?, ?)"
      )
      .run(floodItemId, '-1009990001', floodMsgId, t0, t0);

    const calls6: Array<{ method: string; chatId: string }> = [];
    let triggerFlood = true;
    const origFetch6 = globalThis.fetch;
    const origDateNow = Date.now;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes('api.telegram.org/bot')) {
        const m = u.split('/').pop() ?? '';
        const bodyObj = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        calls6.push({ method: m, chatId: String(bodyObj.chat_id || '') });
        if (m === 'copyMessage') {
          if (bodyObj.chat_id === '-1009990003' && triggerFlood) {
            return new Response(
              JSON.stringify({
                ok: false,
                error_code: 429,
                description: 'Too Many Requests: retry after 5',
                parameters: { retry_after: 5 },
              }),
              { status: 429 }
            );
          }
          const msgId = bodyObj.chat_id === '-1009990002' ? 8202 : 8203;
          return new Response(JSON.stringify({ ok: true, result: { message_id: msgId } }), { status: 200 });
        }
        if (m === 'deleteMessage') {
          return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
        }
      }
      return origFetch6(input as any, init);
    }) as typeof fetch;

    try {
      const stepBody = JSON.stringify({ force: true });
      const stepH1 = await signAdminHeaders('POST', '/api/v1/admin/replication/step', stepBody, adminKp.privateKey);
      const stepR1 = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/admin/replication/step', {
          method: 'POST',
          headers: stepH1,
          body: stepBody,
        }),
        env,
        ctx
      );
      assert.equal(stepR1.status, 200);
      const j1 = (await stepR1.json()) as {
        processed: boolean;
        status: string;
        fail_count: number;
        reason: string;
      };
      assert.equal(j1.processed, false);
      assert.equal(j1.status, 'pending_clone');
      assert.equal(j1.fail_count, 0, 'FloodWait must NOT increment fail_count');
      assert.equal(j1.reason, 'TELEGRAM_FLOOD_WAIT_ACTIVE');
      assert.equal(calls6.filter((c) => c.method === 'deleteMessage').length, 0);

      const midRow = sqlite
        .prepare('SELECT status, fail_count, replicated_refs_json, last_error FROM community_ingest_queue WHERE id = ?')
        .get(floodItemId) as Record<string, unknown>;
      assert.equal(midRow.status, 'pending_clone');
      assert.equal(midRow.fail_count, 0);
      assert.ok(String(midRow.last_error || '').includes('FLOOD_WAIT'));
      const midRefs = JSON.parse(String(midRow.replicated_refs_json)) as Array<{ channel_id: string }>;
      assert.deepEqual(
        midRefs.map((r) => r.channel_id),
        ['-1009990002']
      );

      // Advance clock past FloodWait cooldown without sleeping and retry
      calls6.length = 0;
      triggerFlood = false;
      const jumpedNow = origDateNow() + 60_000;
      Date.now = () => jumpedNow;
      const stepH2 = await signAdminHeaders('POST', '/api/v1/admin/replication/step', stepBody, adminKp.privateKey);
      const stepR2 = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/admin/replication/step', {
          method: 'POST',
          headers: stepH2,
          body: stepBody,
        }),
        env,
        ctx
      );
      assert.equal(stepR2.status, 200);
      const j2 = (await stepR2.json()) as { processed: boolean; status: string };
      assert.equal(j2.processed, true);
      assert.equal(j2.status, 'ready_for_match');
      assert.deepEqual(
        calls6.filter((c) => c.method === 'copyMessage').map((c) => c.chatId),
        ['-1009990003'],
        'FloodWait retry must skip already replicated channel -1009990002'
      );
      assert.equal(calls6.filter((c) => c.method === 'deleteMessage').length, 1);
    } finally {
      Date.now = origDateNow;
      globalThis.fetch = origFetch6;
    }
  }
  console.log('[PASS] 6. Partial Airlock FloodWait keeps source, preserves fail_count=0, and resumes cleanly');

  console.log('\nALL STAGE 2 (4.1) AIRLOCK, SEALED-BOX, CRON & DELIVERY-BOT TESTS PASSED');
}

runTests().catch((err) => {
  console.error('[stage2-airlock-cron.test] FAILED:', err);
  process.exit(1);
});
