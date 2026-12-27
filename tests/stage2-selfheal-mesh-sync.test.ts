import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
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

  const webhookSecret = 'test_webhook_secret_selfheal_0001';
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_SELFHEAL',
    WEBHOOK_SECRET: webhookSecret,
    USER_HASH_PEPPER: 'test_pepper_selfheal_0001',
    SESSION_HMAC_SECRET: 'test_session_selfheal_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  // Init schema (21 tables including replication_jobs)
  const initH = await signAdminHeaders('GET', '/api/v1/admin/replication/jobs', '', adminKp.privateKey);
  const initR = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/replication/jobs', { method: 'GET', headers: initH }),
    env,
    ctx
  );
  assert.equal(initR.status, 200);

  // Build real 0x02 catalog delta (>= 3 KB to verify sendDocument transport)
  const appKey = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32)));
  const encMeta = await encryptGcmV2Envelope(
    JSON.stringify({ title: 'Stage 2 Matrix Delta', year: 1999 }),
    appKey,
    'teleport:catalog:mv_9001',
    1024
  );
  const padEntries = Array.from({ length: 12 }, (_, idx) => ({
    media_id: `mv_${9001 + idx}`,
    tmdb_id: 9001 + idx,
    media_type: 'movie',
    revision_id: 500 + idx,
    key_version: 1,
    is_deleted: 0,
    deleted_at: 0,
    encrypted_meta_b64u: encMeta,
    updated_at: Date.now(),
  }));
  const deltaJsonBytes = new TextEncoder().encode(
    JSON.stringify({
      head_revision: 520,
      catalog_rows: padEntries,
      sources_rows: [],
    })
  );
  assert.ok(deltaJsonBytes.byteLength >= 3000, `Delta should be >= 3KB, got ${deltaJsonBytes.byteLength}`);

  const deltaShaHex = Buffer.from(await webcrypto.subtle.digest('SHA-256', deltaJsonBytes)).toString('hex');
  const meshSeq = 42;
  const meshTs = Math.floor(Date.now() / 1000);
  const meshNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
  const meshSigningInput = `TPMESH1.${meshSeq}.${meshTs}.${meshNonce}.${deltaShaHex}`;
  const meshSigB64u = bytesToBase64Url(
    new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(meshSigningInput)))
  );
  const meshCaption = `${meshSigningInput}.${meshSigB64u}`;

  // Mock Telegram API calls
  const originalFetch = globalThis.fetch;
  let sendDocumentCalled = false;
  const sendDocumentTargets: string[] = [];
  let copyMessageCalls: Array<Record<string, unknown>> = [];
  let serveTamperedFile = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('/sendDocument')) {
      sendDocumentCalled = true;
      const bodyStr = init?.body && typeof (init.body as FormData).get === 'function'
        ? String((init.body as FormData).get('chat_id') || '')
        : '';
      sendDocumentTargets.push(bodyStr);
      if (bodyStr === '@flood_peer_a') {
        return new Response(
          JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 12', parameters: { retry_after: 12 } }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (bodyStr === '@locked_friend_bot') {
        return new Response(
          JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: USER_BOT_TO_BOT_DISABLED' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 8801 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('/getFile')) {
      return new Response(
        JSON.stringify({ ok: true, result: { file_id: 'mesh_doc_1', file_path: 'documents/tpmesh_42.bin' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/file/bot') && urlStr.includes('tpmesh_42.bin')) {
      if (serveTamperedFile) {
        return new Response(new TextEncoder().encode('{"tampered":true}'), { status: 200 });
      }
      return new Response(deltaJsonBytes, { status: 200 });
    }
    if (urlStr.includes('/copyMessage')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      copyMessageCalls.push(parsed);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 7711 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected external fetch in test: ${urlStr}`);
  }) as typeof fetch;

  try {
    // 1. Broadcast >= 3 KB via sendDocument + USER_BOT_TO_BOT_DISABLED hint
    const bcastBody = JSON.stringify({
      seq: meshSeq,
      ts_sec: meshTs,
      nonce: meshNonce,
      sha256_hex: deltaShaHex,
      ed25519_sig_b64u: meshSigB64u,
      delta_b64u: bytesToBase64Url(deltaJsonBytes),
      peer_bot_usernames: ['healthy_friend_bot', 'locked_friend_bot'],
    });
    const bcastH = await signAdminHeaders('POST', '/api/v1/admin/mesh/broadcast', bcastBody, adminKp.privateKey);
    const bcastRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/mesh/broadcast', {
        method: 'POST',
        headers: bcastH,
        body: bcastBody,
      }),
      env,
      ctx
    );
    assert.equal(bcastRes.status, 200);
    const bcastJson = (await bcastRes.json()) as {
      ok: boolean;
      transport: string;
      sent_count: number;
      hints: string[];
    };
    assert.equal(sendDocumentCalled, true);
    assert.equal(bcastJson.transport, 'sendDocument');
    assert.equal(bcastJson.sent_count, 1);
    assert.ok(bcastJson.hints.some((h) => h.includes('Bot-to-Bot Communication')));
    console.log('[PASS] 1. TPMESH1. broadcast (>= 3KB sendDocument & @BotFather hint) verified');

    // 2a. Standby webhook tampered document -> 200 OK, 0 D1 changes
    serveTamperedFile = true;
    const tamperedNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
    const tamperedSigning = `TPMESH1.${meshSeq}.${meshTs}.${tamperedNonce}.${deltaShaHex}`;
    const tamperedSig = bytesToBase64Url(
      new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(tamperedSigning)))
    );
    const tamperedRes = await worker.fetch(
      new Request('https://teleport.example.test/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
        },
        body: JSON.stringify({
          update_id: 3001,
          message: {
            message_id: 101,
            from: { id: 888, is_bot: true },
            chat: { id: 888 },
            caption: `${tamperedSigning}.${tamperedSig}`,
            document: { file_id: 'mesh_doc_1', file_size: deltaJsonBytes.byteLength },
          },
        }),
      }),
      env,
      ctx
    );
    assert.equal(tamperedRes.status, 200);
    const tamperedJson = (await tamperedRes.json()) as { mesh_ingested: boolean; ingest_reason: string };
    assert.equal(tamperedJson.mesh_ingested, false);
    assert.equal(tamperedJson.ingest_reason, 'SHA256_MISMATCH');
    const countAfterTamper = sqlite.prepare('SELECT COUNT(*) AS c FROM media_catalog').get() as { c: number };
    assert.equal(countAfterTamper.c, 0);

    // 2b. Valid standby webhook document -> getFile + SHA-256 + D1 upsert + head revision bump
    serveTamperedFile = false;
    const validRes = await worker.fetch(
      new Request('https://teleport.example.test/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
        },
        body: JSON.stringify({
          update_id: 3002,
          message: {
            message_id: 102,
            from: { id: 888, is_bot: true },
            chat: { id: 888 },
            caption: meshCaption,
            document: { file_id: 'mesh_doc_1', file_size: deltaJsonBytes.byteLength },
          },
        }),
      }),
      env,
      ctx
    );
    assert.equal(validRes.status, 200);
    const validJson = (await validRes.json()) as { mesh_ingested: boolean; max_revision: number };
    assert.equal(validJson.mesh_ingested, true);
    assert.equal(validJson.max_revision, 520);
    const countAfterValid = sqlite.prepare('SELECT COUNT(*) AS c FROM media_catalog').get() as { c: number };
    assert.equal(countAfterValid.c, 12);
    const metaAfterValid = sqlite.prepare('SELECT catalog_revision_id FROM system_meta WHERE id = 1').get() as {
      catalog_revision_id: number;
    };
    assert.equal(metaAfterValid.catalog_revision_id, 520);
    console.log('[PASS] 2. TPMESH1. standby auto-ingest (getFile, SHA-256, tamper drop & D1 upsert) verified');

    // 3. Self-Heal replication_jobs + paced copyMessage (caption: "")
    const healBody = JSON.stringify({
      source_channel_id: '-1001111111111',
      source_msg_id: 404,
      target_channel_id: '-1002222222222',
      media_id: 'mv_9001',
    });
    const healH = await signAdminHeaders('POST', '/api/v1/admin/replication/heal', healBody, adminKp.privateKey);
    const healRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/replication/heal', {
        method: 'POST',
        headers: healH,
        body: healBody,
      }),
      env,
      ctx
    );
    assert.equal(healRes.status, 200);
    const healJson = (await healRes.json()) as { ok: boolean; job_id: string };
    assert.ok(healJson.job_id.startsWith('heal_'));

    const stepBody = JSON.stringify({ force: true });
    const stepH = await signAdminHeaders('POST', '/api/v1/admin/replication/step', stepBody, adminKp.privateKey);
    const stepRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/replication/step', {
        method: 'POST',
        headers: stepH,
        body: stepBody,
      }),
      env,
      ctx
    );
    assert.equal(stepRes.status, 200);
    const stepJson = (await stepRes.json()) as {
      ok: boolean;
      phase: string;
      processed: boolean;
      status: string;
      replicated_msg_id: number;
    };
    assert.equal(stepJson.phase, 'self_heal');
    assert.equal(stepJson.processed, true);
    assert.equal(stepJson.status, 'done');
    assert.equal(stepJson.replicated_msg_id, 7711);
    assert.equal(copyMessageCalls.length, 1);
    assert.equal(copyMessageCalls[0].caption, '');
    assert.equal(copyMessageCalls[0].chat_id, '-1002222222222');

    // Verify replicated_msg_id is durably persisted in D1 and returned by admin jobs API
    const persistedJob = sqlite
      .prepare('SELECT status, replicated_msg_id, last_error FROM replication_jobs WHERE job_id = ?')
      .get(healJson.job_id) as { status: string; replicated_msg_id: number; last_error: string };
    assert.equal(persistedJob.status, 'done');
    assert.equal(persistedJob.replicated_msg_id, 7711);
    assert.equal(persistedJob.last_error, '');

    const jobsH = await signAdminHeaders('GET', '/api/v1/admin/replication/jobs?status=done', '', adminKp.privateKey);
    const jobsRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/replication/jobs?status=done', {
        method: 'GET',
        headers: jobsH,
      }),
      env,
      ctx
    );
    assert.equal(jobsRes.status, 200);
    const jobsJson = (await jobsRes.json()) as {
      ok: boolean;
      jobs: Array<{ job_id: string; replicated_msg_id: number }>;
    };
    assert.equal(jobsJson.jobs.length, 1);
    assert.equal(jobsJson.jobs[0].job_id, healJson.job_id);
    assert.equal(jobsJson.jobs[0].replicated_msg_id, 7711);
    console.log('[PASS] 3. Self-Heal replication_jobs + paced copyMessage verified');

    // 4. Vault export-page includes replication_jobs
    const expH = await signAdminHeaders(
      'GET',
      '/api/v1/admin/vault/export-page?table=replication_jobs&cursor=0&limit=50',
      '',
      adminKp.privateKey
    );
    const expRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/vault/export-page?table=replication_jobs&cursor=0&limit=50', {
        method: 'GET',
        headers: expH,
      }),
      env,
      ctx
    );
    assert.equal(expRes.status, 200);
    const expJson = (await expRes.json()) as {
      rows: Array<{ job_id: string; status: string; replicated_msg_id: number }>;
    };
    assert.equal(expJson.rows.length, 1);
    assert.equal(expJson.rows[0].job_id, healJson.job_id);
    assert.equal(expJson.rows[0].status, 'done');
    assert.equal(expJson.rows[0].replicated_msg_id, 7711);
    console.log('[PASS] 4. Vault export-page for replication_jobs verified');

    // 5. Anti-Ban FloodWait guard: 429 on 1st peer aborts immediately before 2nd peer
    sendDocumentTargets.length = 0;
    const floodNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
    const floodSigningInput = `TPMESH1.${meshSeq + 1}.${Math.floor(Date.now() / 1000)}.${floodNonce}.${deltaShaHex}`;
    const floodSigB64u = bytesToBase64Url(
      new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(floodSigningInput)))
    );
    const floodBody = JSON.stringify({
      seq: meshSeq + 1,
      ts_sec: Math.floor(Date.now() / 1000),
      nonce: floodNonce,
      sha256_hex: deltaShaHex,
      ed25519_sig_b64u: floodSigB64u,
      delta_b64u: bytesToBase64Url(deltaJsonBytes),
      peer_bot_usernames: ['flood_peer_a', 'never_called_peer_b'],
    });
    const floodH = await signAdminHeaders('POST', '/api/v1/admin/mesh/broadcast', floodBody, adminKp.privateKey);
    const floodRes = await worker.fetch(
      new Request('https://teleport.example.test/api/v1/admin/mesh/broadcast', {
        method: 'POST',
        headers: floodH,
        body: floodBody,
      }),
      env,
      ctx
    );
    assert.equal(floodRes.status, 200);
    const floodJson = (await floodRes.json()) as {
      ok: boolean;
      flood_wait_triggered: boolean;
      retry_after_ms: number;
    };
    assert.equal(floodJson.flood_wait_triggered, true);
    assert.ok(floodJson.retry_after_ms >= 14000);
    assert.deepEqual(sendDocumentTargets, ['@flood_peer_a']);
    console.log('[PASS] 5. Anti-Ban Telegram 429 FloodWait immediate abort + cooldown verified');
    console.log('\nALL STAGE 2 (4.5) SELF-HEAL & MESH SYNC TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
