import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToBase64Url } from '../src/crypto/teleport-crypto-v2';
import {
  splitSecretShamirGf256,
  combineSecretShamirGf256,
  buildSignedEmergencyCatalogSnapshot,
  verifyAndDecryptEmergencyCatalogSnapshot,
} from '../src/crypto/teleport-v15-recovery';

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
  // 1. Shamir Secret Sharing over GF(256)
  const masterSecret = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(64)));
  const cards2of3 = await splitSecretShamirGf256(masterSecret, 3, 2);
  assert.equal(cards2of3.length, 3);
  assert.ok(cards2of3.every((c) => c.startsWith('TPSHAMIR1.')));

  const recA = await combineSecretShamirGf256([cards2of3[0], cards2of3[2]]);
  const recB = await combineSecretShamirGf256([cards2of3[1], cards2of3[2]]);
  assert.deepEqual(recA, masterSecret);
  assert.deepEqual(recB, masterSecret);

  const cards3of5 = await splitSecretShamirGf256(masterSecret, 5, 3);
  const rec3of5 = await combineSecretShamirGf256([cards3of5[1], cards3of5[3], cards3of5[4]]);
  assert.deepEqual(rec3of5, masterSecret);

  await assert.rejects(
    () => combineSecretShamirGf256([cards3of5[0], cards3of5[1]]),
    /SHAMIR_BELOW_THRESHOLD/
  );

  // Tamper 1 char inside share payload -> SHA-256 checksum mismatch
  const tamperedParts = cards2of3[0].split('.');
  const pl = tamperedParts[5];
  tamperedParts[5] = (pl[0] === 'A' ? 'B' : 'A') + pl.slice(1);
  await assert.rejects(
    () => combineSecretShamirGf256([tamperedParts.join('.'), cards2of3[1]]),
    /SHAMIR_CHECKSUM_MISMATCH/
  );
  console.log('[PASS] 1. Shamir Secret Sharing GF(256) 2-of-3, 3-of-5, threshold & checksum checks verified');

  // 2. Signed & Encrypted Emergency Catalog Snapshot (catalog.tpdb.bin)
  const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const adminPubRaw = new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey));
  const adminPubB64u = bytesToBase64Url(adminPubRaw);
  const pkcs8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', adminKp.privateKey));
  const adminPriv32 = pkcs8.slice(pkcs8.byteLength - 32);
  const liveAppKey32 = new Uint8Array(webcrypto.getRandomValues(new Uint8Array(32)));

  const snap = await buildSignedEmergencyCatalogSnapshot({
    catalogRevisionId: 4200,
    keyVersion: 2,
    catalogRows: [{ media_id: 'tv_603', tmdb_id: 603 }],
    sourcesRows: [{ media_id: 'tv_603', sources: 1 }],
    liveAppKey32,
    adminPrivKey32: adminPriv32,
    exportedAtMs: 1765000000000,
  });
  assert.equal(new TextDecoder().decode(snap.subarray(0, 4)), 'TPDB');

  const verified = await verifyAndDecryptEmergencyCatalogSnapshot({
    snapshotBytes: snap,
    adminPubKeyB64u: adminPubB64u,
    getLiveAppKeyByVersion: (kv) => (kv === 2 ? liveAppKey32 : null),
    minCatalogRevisionId: 4199,
  });
  assert.equal(verified.catalogRevisionId, 4200);
  assert.equal(verified.keyVersion, 2);
  assert.equal(verified.catalog.length, 1);

  // Verify-before-Decrypt: corrupt signature byte -> must fail BEFORE key lookup!
  const tamperedSnap = snap.slice();
  tamperedSnap[tamperedSnap.length - 1] ^= 0xff;
  await assert.rejects(
    () =>
      verifyAndDecryptEmergencyCatalogSnapshot({
        snapshotBytes: tamperedSnap,
        adminPubKeyB64u: adminPubB64u,
        getLiveAppKeyByVersion: () => {
          throw new Error('SHOULD_NOT_DECRYPT_BEFORE_SIGNATURE');
        },
      }),
    /TPDB_SIGNATURE_INVALID/
  );

  // Rollback protection
  await assert.rejects(
    () =>
      verifyAndDecryptEmergencyCatalogSnapshot({
        snapshotBytes: snap,
        adminPubKeyB64u: adminPubB64u,
        getLiveAppKeyByVersion: () => liveAppKey32,
        minCatalogRevisionId: 4200,
      }),
    /TPDB_ROLLBACK_REJECTED/
  );
  console.log('[PASS] 2. Signed Emergency DB (catalog.tpdb.bin) roundtrip, Verify-before-Decrypt & rollback verified');

  // 3. Worker Vault Export/Restore & Beacon Config
  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Shim(sqlite);
  const env: Record<string, unknown> = {
    DB: db,
    BOT_TOKEN: '123456:TEST_BOT_TOKEN_VAULT',
    WEBHOOK_SECRET: 'test_webhook_secret_vault_0001',
    USER_HASH_PEPPER: 'test_pepper_vault_0001',
    SESSION_HMAC_SECRET: 'test_session_vault_0001',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void p };

  // Trigger schema init & seed user + progress + storage_channels
  const beaconBody = JSON.stringify({ beacon_chat_id: '-100888777666' });
  const beaconHeaders = await signAdminHeaders('POST', '/api/v1/admin/beacon-config', beaconBody, adminKp.privateKey);
  const beaconRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/beacon-config', {
      method: 'POST',
      headers: beaconHeaders,
      body: beaconBody,
    }),
    env,
    ctx
  );
  assert.equal(beaconRes.status, 200);
  const beaconJson = (await beaconRes.json()) as { ok: boolean; beacon_chat_id: string };
  assert.equal(beaconJson.beacon_chat_id, '-100888777666');

  const now = Date.now();
  sqlite
    .prepare("INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)")
    .run('user_hash_vault_test_1', now, now);
  sqlite
    .prepare(
      "INSERT INTO watch_progress (user_hash, profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at) VALUES (?, 'default', 'm_603', 0, 0, 99, 1, 'EXISTING_PROGRESS_KEEP_ME', ?)"
    )
    .run('user_hash_vault_test_1', now);
  for (let i = 1; i <= 3; i++) {
    sqlite
      .prepare(
        "INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) VALUES (?, 'storage', 'eu-central', 1, 2, 1, 'healthy', 0, ?)"
      )
      .run(`-100777000${i}`, now);
  }

  // Cursor-paginated export (limit=2 -> page 1 has_more=true, page 2 has 1 row & has_more=false)
  const p1Headers = await signAdminHeaders(
    'GET',
    '/api/v1/admin/vault/export-page?table=storage_channels&cursor=0&limit=2',
    '',
    adminKp.privateKey
  );
  const p1Res = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/vault/export-page?table=storage_channels&cursor=0&limit=2', {
      method: 'GET',
      headers: p1Headers,
    }),
    env,
    ctx
  );
  assert.equal(p1Res.status, 200);
  const p1Json = (await p1Res.json()) as { rows: unknown[]; next_cursor: number; has_more: boolean };
  assert.equal(p1Json.rows.length, 2);
  assert.equal(p1Json.has_more, true);

  const p2Path = `/api/v1/admin/vault/export-page?table=storage_channels&cursor=${p1Json.next_cursor}&limit=2`;
  const p2Headers = await signAdminHeaders('GET', p2Path, '', adminKp.privateKey);
  const p2Res = await worker.fetch(
    new Request(`https://teleport.example.test${p2Path}`, { method: 'GET', headers: p2Headers }),
    env,
    ctx
  );
  const p2Json = (await p2Res.json()) as { rows: unknown[]; has_more: boolean };
  assert.equal(p2Json.rows.length, 1);
  assert.equal(p2Json.has_more, false);

  // Restore batch: watch_progress MUST preserve existing row via ON CONFLICT DO NOTHING!
  const restoreBody = JSON.stringify({
    table: 'watch_progress',
    rows: [
      {
        user_hash: 'user_hash_vault_test_1',
        profile_id: 'default',
        media_id: 'm_603',
        season: 0,
        episode: 0,
        revision_id: 1,
        key_version: 1,
        encrypted_state_b64u: 'STALE_OVERWRITE_ATTEMPT',
        updated_at: 1000,
      },
    ],
  });
  const restoreHeaders = await signAdminHeaders(
    'POST',
    '/api/v1/admin/vault/restore-batch',
    restoreBody,
    adminKp.privateKey
  );
  const restoreRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/vault/restore-batch', {
      method: 'POST',
      headers: restoreHeaders,
      body: restoreBody,
    }),
    env,
    ctx
  );
  assert.equal(restoreRes.status, 200);
  const wpRow = sqlite
    .prepare("SELECT encrypted_state_b64u FROM watch_progress WHERE user_hash = 'user_hash_vault_test_1' AND media_id = 'm_603'")
    .get() as { encrypted_state_b64u: string };
  assert.equal(
    wpRow.encrypted_state_b64u,
    'EXISTING_PROGRESS_KEEP_ME',
    'watch_progress restore must NOT overwrite existing progress (ON CONFLICT DO NOTHING)'
  );

  // Reject > 128 KB restore batch (413) & unknown table (400)
  const badTableHeaders = await signAdminHeaders(
    'GET',
    '/api/v1/admin/vault/export-page?table=sqlite_master',
    '',
    adminKp.privateKey
  );
  const badTableRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/vault/export-page?table=sqlite_master', {
      method: 'GET',
      headers: badTableHeaders,
    }),
    env,
    ctx
  );
  assert.equal(badTableRes.status, 400);

  const bigBody = JSON.stringify({ table: 'media_catalog', rows: [{ padding: 'x'.repeat(132000) }] });
  const bigHeaders = await signAdminHeaders('POST', '/api/v1/admin/vault/restore-batch', bigBody, adminKp.privateKey);
  const bigRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/admin/vault/restore-batch', {
      method: 'POST',
      headers: bigHeaders,
      body: bigBody,
    }),
    env,
    ctx
  );
  assert.equal(bigRes.status, 413);
  console.log('[PASS] 3. Worker Vault export-page, restore-batch (ON CONFLICT DO NOTHING, 413, 400) & beacon-config verified');

  console.log('\nALL STAGE 2 (4.3) VAULT, SHAMIR & EMERGENCY DB TESTS PASSED');
}

runTests().catch((err) => {
  console.error('[stage2-vault-shamir-emergency.test] FAILED:', err);
  process.exit(1);
});
