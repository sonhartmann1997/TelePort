import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import {
  bytesToBase64Url,
  computeCtrCounterBlock,
  decryptGcmEnvelopeUtf8,
  deriveEd25519PublicKey,
  derivePairingSasCode,
  deriveX25519PublicKey,
  ed25519Sign,
  ed25519Verify,
  encryptGcmEnvelope,
  generateEd25519Keypair,
  generateX25519Keypair,
  hexToBytes,
  xcryptCtrChunkAtOffset,
} from '../../src/crypto/teleport-crypto';
import {
  VISUAL_SAS_SYMBOLS_32,
  computeInviteRegMacB64u,
  deriveClubCardKeysV1,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveR2SnapshotPaths,
  deriveVisualSas3,
  encodeWrappedUserKeyPayload,
  generateAdminEscrowX25519KeyPair,
  parseClubCardPayloadV1,
  sealRecoveryVaultV1,
  signR2SnapshotManifest,
  splitRecoverySecret2of2,
  verifyR2SnapshotManifest,
  wrapKeyEnvelopeV2,
} from '../../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../../src/catalog/teleport-catalog-sync';
import { TelePortClientKeyring, TelePortKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules, extractStaticTmaAssets } from '../build-worker.mjs';
import {
  CHUNK_200MB,
  listWorkerModuleGroupFiles,
  readWorkerModuleGroup,
  readSetupStudioSource,
  readMainActivityKtGroup,
  readKeyringSource,
  readTmaVaultSource,
} from './helpers';

export async function testPhase2ZeroKnowledgeCryptoAndPairingHardening(): Promise<void> {
  const cryptoMod = await import('../../src/crypto/teleport-crypto');
  const keyringMod = await import('../../src/crypto/teleport-keyring');

  // 1. Streaming Deflate-Bomb Guard in inflateRawSync (aborts >16 MB without full allocation)
  {
    const bombPlain = new Uint8Array(17 * 1024 * 1024); // 17 MB of zeros compresses to ~17 KB
    const compressedBomb = cryptoMod.deflateRawSync(bombPlain);
    assert.ok(compressedBomb.byteLength < 64 * 1024, 'Sanity check: 17 MB zero buffer should compress tightly');
    assert.throws(
      () => cryptoMod.inflateRawSync(compressedBomb),
      /safety limit/,
      'inflateRawSync must abort immediately on >16 MB deflate bomb'
    );
    const small = cryptoMod.utf8ToBytes('teleport-v1-ok');
    assert.deepEqual(
      Array.from(cryptoMod.inflateRawSync(cryptoMod.deflateRawSync(small))),
      Array.from(small),
      'inflateRawSync must still inflate valid payloads cleanly'
    );
  }

  // 2. Monotonic key_version Rollback Protection & db_epoch_id Immunity + TOFU Pinning (admin_ed25519_pubkey & beacon_chat_id)
  {
    const prevFetch = globalThis.fetch;
    const prevLocalStorage = (globalThis as any).localStorage;
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    };
    try {
      const kr = new keyringMod.TelePortClientKeyring();
      const key1 = cryptoMod.randomBytes(32);
      const key2 = cryptoMod.randomBytes(32);
      kr.setMonotonicLiveAppKey(1, key1);
      kr.setMonotonicLiveAppKey(2, key2);

      // Rollback from v2 -> v1 must throw KeyVersionRollbackError
      assert.throws(
        () => kr.verifyAndUpdateMonotonicKeyVersion(1),
        (err: unknown) => err instanceof keyringMod.KeyVersionRollbackError,
        'verifyAndUpdateMonotonicKeyVersion must throw KeyVersionRollbackError on downgrade'
      );

      // TOFU pinning for admin_ed25519_pubkey & beacon_chat_id
      const adminKp1 = cryptoMod.generateEd25519Keypair();
      const adminKp2 = cryptoMod.generateEd25519Keypair();
      kr.pinAdminEd25519PubKeyTofu(adminKp1.publicKeyB64u);
      kr.pinAdminEd25519PubKeyTofu(adminKp1.publicKeyB64u); // idempotent
      assert.throws(
        () => kr.pinAdminEd25519PubKeyTofu(adminKp2.publicKeyB64u),
        (err: unknown) => {
          if (!(err instanceof keyringMod.TofuViolationError)) return false;
          const expectedLocal = `${adminKp1.publicKeyB64u.slice(0, 8)}…`;
          const expectedIncoming = `${adminKp2.publicKeyB64u.slice(0, 8)}…`;
          return (
            err.code === 'TOFU_ADMIN_KEY_MISMATCH' &&
            err.details?.pinnedFingerprint === expectedLocal &&
            err.details?.incomingFingerprint === expectedIncoming &&
            err.message.includes(`Lokal gespeichert: ${expectedLocal}`) &&
            err.message.includes(`Server / neuer Code: ${expectedIncoming}`)
          );
        },
        'Changing pinned admin_ed25519_pubkey must throw TofuViolationError with TOFU_ADMIN_KEY_MISMATCH and structured 8-char fingerprints'
      );

      kr.pinBeaconChatIdTofu('-1001234567890');
      kr.pinBeaconChatIdTofu('-1001234567890'); // idempotent
      assert.throws(
        () => kr.pinBeaconChatIdTofu('-1009999999999'),
        (err: unknown) => err instanceof keyringMod.TofuViolationError,
        'Changing pinned beacon_chat_id must throw TofuViolationError'
      );

      // Server changing db_epoch_id AND attempting key_version downgrade via /api/tma/vault/config MUST throw KeyVersionRollbackError
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.endsWith('/health')) {
          return new Response(JSON.stringify({ ok: true, server_time_ms: Date.now() }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/api/tma/vault/config')) {
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: 'attacker-forged-epoch-999',
              admin_ed25519_pubkey: adminKp1.publicKeyB64u,
              beacon_chat_id: '-1001234567890',
              current_key_version: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        () => kr.fetchVaultConfigAndPinTofu(),
        (err: unknown) => err instanceof keyringMod.KeyVersionRollbackError,
        'Changing db_epoch_id must NOT reset highest_seen_key_version or bypass rollback detection'
      );

      // Server returning a different admin_ed25519_pubkey during authenticateWebSession MUST NOT be swallowed!
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.endsWith('/health')) {
          return new Response(JSON.stringify({ ok: true, server_time_ms: Date.now() }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/api/auth/tma-session')) {
          return new Response(
            JSON.stringify({
              ok: true,
              session_token: 'tp1s.test.sig',
              user_hash: 'uh_tofu_test',
              role: 'member',
              current_key_version: 2,
              admin_ed25519_pubkey: adminKp1.publicKeyB64u,
              needs_bootstrap: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/api/tma/vault/config')) {
          return new Response(
            JSON.stringify({
              ok: true,
              admin_ed25519_pubkey: adminKp2.publicKeyB64u,
              beacon_chat_id: '-1001234567890',
              current_key_version: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        () => kr.authenticateWebSession('legacy_web_tok_123'),
        (err: unknown) => err instanceof keyringMod.TofuViolationError && err.code === 'TOFU_ADMIN_KEY_MISMATCH',
        'TOFU violation inside authenticateWebSession -> fetchVaultConfigAndPinTofu must NOT be swallowed'
      );

      // TPKEY1 pre-check against /api/tma/vault/config: outdated invite (Server-Key != Code-Key) must reject cleanly without mutating TOFU pin
      const adminKpOutdated = cryptoMod.generateEd25519Keypair();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('/api/tma/vault/config')) {
          return new Response(
            JSON.stringify({
              ok: true,
              admin_ed25519_pubkey: adminKp1.publicKeyB64u,
              current_key_version: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }) as typeof fetch;
      const outdatedInviteJson = JSON.stringify({
        v: 1,
        p: cryptoMod.bytesToBase64Url(cryptoMod.randomBytes(32)),
        a: adminKpOutdated.publicKeyB64u,
      });
      const outdatedTpKey1 = 'TPKEY1:' + cryptoMod.bytesToBase64Url(new TextEncoder().encode(outdatedInviteJson));
      await assert.rejects(
        () => kr.importInviteBundleTpKey1(outdatedTpKey1, { autoBootstrap: false }),
        (err: unknown) => {
          if (!(err instanceof keyringMod.TeleportSecurityError)) return false;
          return (
            err.code === 'INVITE_ADMIN_KEY_OUTDATED' &&
            err.message.includes('Dieser QR-/TPKEY1-Code ist veraltet') &&
            err.details?.serverFingerprint === `${adminKp1.publicKeyB64u.slice(0, 8)}…` &&
            err.details?.codeFingerprint === `${adminKpOutdated.publicKeyB64u.slice(0, 8)}…`
          );
        },
        'Outdated TPKEY1 invite must fail pre-check with INVITE_ADMIN_KEY_OUTDATED before touching TOFU pin'
      );
      assert.strictEqual(
        kr.getPinnedAdminPubKey(),
        adminKp1.publicKeyB64u,
        'Outdated TPKEY1 invite must never overwrite locally pinned admin_ed25519_pubkey'
      );

      // Explicit user-confirmed clearAllLocalData() must clear pinned_admin_ed25519_pubkey
      await kr.clearAllLocalData();
      assert.strictEqual(
        kr.getPinnedAdminPubKey(),
        '',
        'clearAllLocalData() must clear pinned_admin_ed25519_pubkey on deliberate user reset'
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLocalStorage;
    }
  }

  // 3. Recovery Passphrase Minimum Length (10 chars for new backups, 6 chars kept for legacy decryption)
  {
    const samplePayload: import('../../src/crypto/teleport-keyring').TeleportRecoveryPayload = {
      schema: 'teleport-v1-recovery',
      exported_at: Date.now(),
      user_hash: 'uh_rec_test',
      highest_seen_key_version: 1,
      admin_ed25519_pubkey: cryptoMod.generateEd25519Keypair().publicKeyB64u,
      live_app_keys: { '1': cryptoMod.bytesToBase64Url(cryptoMod.randomBytes(32)) },
      user_private_key_b64u: cryptoMod.bytesToBase64Url(cryptoMod.randomBytes(32)),
    };
    await assert.rejects(
      () => keyringMod.encryptRecoveryBundleWithPassphrase(samplePayload, 'short8ch'),
      /mindestens 10 Zeichen/,
      'New recovery backups must enforce at least 10 characters'
    );
    const encStrong = await keyringMod.encryptRecoveryBundleWithPassphrase(samplePayload, 'StrongPass123!');
    const decStrong = await keyringMod.decryptRecoveryBundleWithPassphrase(encStrong, 'StrongPass123!');
    assert.equal(decStrong.user_hash, 'uh_rec_test');

    // Verify legacy 6-character recovery backup remains decryptable
    const salt = cryptoMod.randomBytes(16);
    const iv = cryptoMod.randomBytes(12);
    const baseKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes('leg6pw'), 'PBKDF2', false, ['deriveKey']);
    const legacyAesKey = await webcrypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: cryptoMod.ADMIN_PBKDF2_ITERATIONS },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );
    const cBuf = await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: cryptoMod.utf8ToBytes('tp-v1-recovery-backup-pbkdf2-sha256-v1'), tagLength: 128 },
      legacyAesKey,
      cryptoMod.utf8ToBytes(JSON.stringify(samplePayload))
    );
    const cBytes = new Uint8Array(cBuf);
    const legacyEnv = new Uint8Array(1 + 16 + 12 + cBytes.byteLength);
    legacyEnv[0] = cryptoMod.TELEPORT_ENVELOPE_VERSION;
    legacyEnv.set(salt, 1);
    legacyEnv.set(iv, 17);
    legacyEnv.set(cBytes, 29);
    const decLegacy = await keyringMod.decryptRecoveryBundleWithPassphrase(
      'TPR1-' + cryptoMod.bytesToBase64Url(legacyEnv),
      'leg6pw'
    );
    assert.equal(decLegacy.user_hash, 'uh_rec_test', 'Legacy 6-char recovery backups must remain restorable');
  }

  // 4. Worker Pairing X25519 Key Validation (32B non-zero) & pairing_sessions.attempts Cap (10)
  {
    const { DatabaseSync } = await import('node:sqlite');
    const sqlite = new DatabaseSync(':memory:');
    const fakeD1 = {
      prepare(sql: string) {
        let boundArgs: any[] = [];
        const stmtObj: any = {
          _sql: sql,
          bind(...args: any[]) {
            boundArgs = args;
            return stmtObj;
          },
          async first() {
            const row = sqlite.prepare(sql).get(...boundArgs);
            return row === undefined ? null : row;
          },
          async all() {
            const rows = sqlite.prepare(sql).all(...boundArgs);
            return { results: rows, success: true, meta: { changes: 0 } };
          },
          async run() {
            const info = sqlite.prepare(sql).run(...boundArgs);
            return { success: true, meta: { changes: Number(info.changes || 0) } };
          },
        };
        return stmtObj;
      },
      async batch(stmts: any[]) {
        sqlite.exec('BEGIN');
        try {
          const out: any[] = [];
          for (const st of stmts) {
            if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(String(st._sql || ''))) {
              out.push(await st.all());
            } else {
              out.push(await st.run());
            }
          }
          sqlite.exec('COMMIT');
          return out;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    };
    const assembledP2 = assembleWorkerFromModules();
    assert.ok(typeof assembledP2 === 'string' && assembledP2.length > 10000);
    const tmpP2Path = path.join(os.tmpdir(), `tp-p2-audit-${process.pid}-${Date.now()}.mjs`);
    fs.writeFileSync(tmpP2Path, assembledP2, 'utf8');
    let workerFetch: (request: Request, env: Record<string, any>, ctx: any) => Promise<Response>;
    try {
      const workerMod = (await import(pathToFileURL(tmpP2Path).href)) as {
        default: { fetch: typeof workerFetch };
      };
      workerFetch = workerMod.default.fetch;
    } finally {
      try { fs.unlinkSync(tmpP2Path); } catch {}
    }
    const SESSION_SECRET = 'tp_v1_phase2_secret_xyz';
    const USER_ID_PEPPER = 'tp_v1_phase2_pepper_xyz';
    const env: Record<string, any> = {
      DB: fakeD1,
      ADMIN_ED25519_PUBLIC_KEY: cryptoMod.generateEd25519Keypair().publicKeyB64u,
      TELEPORT_SESSION_SECRET: SESSION_SECRET,
      USER_ID_PEPPER,
      BOT_TOKEN: 'unit-test-bot-token-phase2',
      WEBAPP_URL: 'https://teleport.example.com',
    };
    const callW = async (method: string, pathname: string, opts: { body?: any; headers?: Record<string, string>; ip?: string } = {}) => {
      const headers = new Headers(opts.headers || {});
      if (opts.ip) headers.set('CF-Connecting-IP', opts.ip);
      if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
      const req = new Request(`https://teleport.example.com${pathname}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const res = await workerFetch(req, env, { waitUntil: () => {} });
      const json = await res.json().catch(() => null);
      return { status: res.status, json };
    };

    // Init schema via /health
    await callW('GET', '/health', { ip: '198.51.100.201' });

    const edKp = cryptoMod.generateEd25519Keypair();
    const zero32B64u = cryptoMod.bytesToBase64Url(new Uint8Array(32));
    const validX = cryptoMod.generateX25519Keypair();

    // 4a. Reject short/garbage & all-zero X25519 pubkey on /api/v1/pairing/start
    for (const badKey of ['not_a_32_byte_key', zero32B64u]) {
      const badStart = await callW('POST', '/api/v1/pairing/start', {
        ip: '198.51.100.202',
        body: {
          device_id: 'tv_bad_x25519',
          platform: 'android_tv',
          device_name: 'Bad Key TV',
          device_pubkey_b64u: edKp.publicKeyB64u,
          device_enc_pub_key: badKey,
          enc_key_sig_b64u: cryptoMod.signDeviceEncKeyBind(edKp.privateKeyBytes, 'tv_bad_x25519', badKey),
        },
      });
      assert.equal(badStart.status, 400, `Invalid X25519 key '${badKey}' must be rejected with 400`);
      assert.equal(badStart.json.error, 'INVALID_X25519_PUBLIC_KEY');
    }

    // 4b. Start valid pairing session & verify attempts cap = 10 in /api/v1/pairing/lookup
    const powResP2 = await callW('GET', '/api/v1/pairing/pow', { ip: '198.51.100.203' });
    assert.equal(powResP2.status, 200);
    const powChP2 = String(powResP2.json.pow_challenge);
    const powDiffP2 = Number(powResP2.json.difficulty || 12);
    let powNonceP2 = '0';
    for (let n = 0; n < 200000; n++) {
      const digest = new Uint8Array(
        await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`tp-v2-pow:${powChP2}:${n}`))
      );
      let rem = powDiffP2;
      let ok = true;
      for (let i = 0; i < digest.length && rem > 0; i++) {
        if (rem >= 8) {
          if (digest[i] !== 0) { ok = false; break; }
          rem -= 8;
        } else {
          if ((digest[i] & ((0xff << (8 - rem)) & 0xff)) !== 0) ok = false;
          rem = 0;
        }
      }
      if (ok) { powNonceP2 = String(n); break; }
    }
    const okStart = await callW('POST', '/api/v1/pairing/start', {
      ip: '198.51.100.203',
      body: {
        device_id: 'tv_attempts_cap',
        platform: 'android_tv',
        device_name: 'Attempts TV',
        device_pubkey_b64u: edKp.publicKeyB64u,
        device_enc_pub_key: validX.publicKeyB64u,
        enc_key_sig_b64u: cryptoMod.signDeviceEncKeyBind(edKp.privateKeyBytes, 'tv_attempts_cap', validX.publicKeyB64u),
        pow_challenge: powChP2,
        pow_nonce: powNonceP2,
      },
    });
    assert.equal(okStart.status, 200);
    const pairCode = String(okStart.json.pairing_code);

    // Seed active user + session
    const nowMs = Date.now();
    const uhKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes(USER_ID_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const uhP2 = cryptoMod.bytesToBase64Url(new Uint8Array(await webcrypto.subtle.sign('HMAC', uhKey, cryptoMod.utf8ToBytes('990001'))));
    sqlite
      .prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
      .run(uhP2, nowMs, nowMs);
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, 'dev_p2_host', 'web', 'Host', ?, 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
      )
      .run(uhP2, edKp.publicKeyB64u, nowMs, nowMs);
    const payloadB64 = cryptoMod.bytesToBase64Url(
      cryptoMod.utf8ToBytes(JSON.stringify({ uh: uhP2, did: 'dev_p2_host', exp: nowMs + 3600_000 }))
    );
    const sKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes(SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigB64 = cryptoMod.bytesToBase64Url(new Uint8Array(await webcrypto.subtle.sign('HMAC', sKey, cryptoMod.utf8ToBytes(`tp1s.${payloadB64}`))));
    const hostTok = `tp1s.${payloadB64}.${sigB64}`;

    // All-zero phone_enc_pub_key must be rejected with 400
    const badLookup = await callW('POST', '/api/v1/pairing/lookup', {
      ip: '198.51.100.204',
      headers: { Authorization: `Bearer ${hostTok}` },
      body: { pairing_code: pairCode, phone_device_id: 'dev_p2_host', phone_enc_pub_key: zero32B64u },
    });
    assert.equal(badLookup.status, 400);
    assert.equal(badLookup.json.error, 'INVALID_X25519_PUBLIC_KEY');

    // 10 valid lookups succeed, 11th hits PAIRING_MAX_ATTEMPTS_EXCEEDED (429) and expires session
    const phoneX = cryptoMod.generateX25519Keypair();
    for (let attempt = 1; attempt <= 10; attempt++) {
      const lu = await callW('POST', '/api/v1/pairing/lookup', {
        ip: `198.51.100.${210 + attempt}`,
        headers: { Authorization: `Bearer ${hostTok}` },
        body: { pairing_code: pairCode, phone_device_id: 'dev_p2_host', phone_enc_pub_key: phoneX.publicKeyB64u },
      });
      assert.equal(lu.status, 200, `Attempt ${attempt}/10 should succeed, got ${lu.status}`);
    }
    const cappedLookup = await callW('POST', '/api/v1/pairing/lookup', {
      ip: '198.51.100.230',
      headers: { Authorization: `Bearer ${hostTok}` },
      body: { pairing_code: pairCode, phone_device_id: 'dev_p2_host', phone_enc_pub_key: phoneX.publicKeyB64u },
    });
    assert.equal(cappedLookup.status, 429, '11th lookup must be rejected with 429 PAIRING_MAX_ATTEMPTS_EXCEEDED');
    assert.equal(cappedLookup.json.error, 'PAIRING_MAX_ATTEMPTS_EXCEEDED');
    const rowAfterCap = sqlite.prepare('SELECT status, attempts FROM pairing_sessions WHERE pairing_code = ?').get(pairCode) as {
      status: string;
      attempts: number;
    };
    assert.equal(rowAfterCap.attempts, 10);
    assert.equal(rowAfterCap.status, 'expired');
  }

  // 5. Static Audit Guards for Non-Extractable IDB Wrap Key, No Hardcoded Seed, and Android 600k PBKDF2
  {
    const vaultSrc = readTmaVaultSource();
    assert.ok(
      !vaultSrc.includes('"teleport-v1-local-vault"'),
      'Hardcoded fallback seed "teleport-v1-local-vault" must be completely removed from tma-vault.ts'
    );
    assert.ok(
      vaultSrc.includes('getOrCreateNonExtractableWrapKey') && vaultSrc.includes('idb_non_extractable'),
      'tma-vault.ts must prefer a non-extractable IndexedDB CryptoKey for BYO credentials'
    );
    const adminClientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/crypto/teleport-admin-client.ts'), 'utf8');
    assert.ok(
      !adminClientSrc.includes('admin_idb_') && !adminClientSrc.includes('localStorage.'),
      'teleport-admin-client.ts must NEVER store or mirror key material in localStorage (admin_idb_* removed)'
    );
    assert.ok(
      adminClientSrc.includes('ADMIN_ENVELOPE_BATCH_SIZE = 32') &&
        adminClientSrc.includes("'X-Admin-Sig'") &&
        adminClientSrc.includes("host !== '127.0.0.1'") &&
        adminClientSrc.includes('AdminSignerWorkerHost'),
      'teleport-admin-client.ts must enforce X-Admin-Sig, local 127.0.0.1 origin, isolated WebWorker signer, and <=40 envelope pagination'
    );
    const keyringSrc = readKeyringSource();
    assert.ok(
      !keyringSrc.includes('idb_fallback_') &&
        !keyringSrc.includes('admin_idb_') &&
        !keyringSrc.includes('localStorage.setItem(KEYRING_META_KEY') &&
        !keyringSrc.includes('localStorage.setItem(KEYRING_USER_KEY') &&
        !keyringSrc.includes('localStorage.setItem(KEYRING_APP_KEYS'),
      'teleport-keyring.ts must NEVER persist key material or idb_fallback_* blobs in localStorage'
    );
    const androidUploaderSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TdLibSinglePassUploader.kt'),
      'utf8'
    );
    assert.ok(
      androidUploaderSrc.includes('ADMIN_PBKDF2_ITERATIONS_V2 = 600_000') &&
        androidUploaderSrc.includes('ADMIN_VAULT_MAGIC_V2'),
      'Android Admin key vault must write new envelopes with 600,000 PBKDF2 iterations'
    );
  }
}


export async function testPhase3WorkerD1OccAndBotBridgeHardening(): Promise<void> {
  const cryptoMod = await import('../../src/crypto/teleport-crypto.ts');
  const { DatabaseSync } = await import('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');

  const fakeD1 = {
    prepare(sql: string) {
      let boundArgs: any[] = [];
      const stmtObj: any = {
        _sql: sql,
        bind(...args: any[]) {
          boundArgs = args;
          return stmtObj;
        },
        async first() {
          const row = sqlite.prepare(sql).get(...boundArgs);
          return row === undefined ? null : row;
        },
        async all() {
          const rows = sqlite.prepare(sql).all(...boundArgs);
          return { results: rows, success: true, meta: { changes: 0 } };
        },
        async run() {
          const info = sqlite.prepare(sql).run(...boundArgs);
          return { success: true, meta: { changes: Number(info.changes || 0) } };
        },
      };
      return stmtObj;
    },
    async batch(stmts: any[]) {
      sqlite.exec('BEGIN');
      try {
        const out: any[] = [];
        for (const st of stmts) {
          if (/^\s*SELECT\b/i.test(String(st._sql || ''))) {
            out.push(await st.all());
          } else {
            out.push(await st.run());
          }
        }
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };

  const assembledP3 = assembleWorkerFromModules();
  assert.ok(typeof assembledP3 === 'string' && assembledP3.length > 10000);
  const tmpP3Path = path.join(os.tmpdir(), `tp-p3-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpP3Path, assembledP3, 'utf8');
  let workerFetch: (request: Request, env: Record<string, any>, ctx: any) => Promise<Response>;
  try {
    const workerMod = (await import(pathToFileURL(tmpP3Path).href)) as {
      default: { fetch: typeof workerFetch };
    };
    workerFetch = workerMod.default.fetch;
  } finally {
    try {
      fs.unlinkSync(tmpP3Path);
    } catch {}
  }

  const adminKp = cryptoMod.generateEd25519Keypair();
  const SESSION_SECRET = 'tp_v1_phase3_secret_abc';
  const USER_ID_PEPPER = 'tp_v1_phase3_pepper_abc';
  const BOT_TOKEN = 'unit-test-bot-token-phase3';
  const ALLOWED_STORAGE_CH = '-1002222333344';

  const env: Record<string, any> = {
    DB: fakeD1,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    TELEPORT_SESSION_SECRET: SESSION_SECRET,
    USER_ID_PEPPER,
    BOT_TOKEN,
    STORAGE_CHANNEL_IDS: ALLOWED_STORAGE_CH,
    WEBAPP_URL: 'https://teleport.example.com',
  };

  const callW = async (
    method: string,
    pathname: string,
    opts: { body?: any; rawBody?: string; headers?: Record<string, string>; ip?: string; envOverride?: Record<string, any> } = {}
  ) => {
    const headers = new Headers(opts.headers || {});
    if (opts.ip) headers.set('CF-Connecting-IP', opts.ip);
    const bodyStr = opts.rawBody !== undefined ? opts.rawBody : opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    if (bodyStr !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const req = new Request(`https://teleport.example.com${pathname}`, {
      method,
      headers,
      body: bodyStr,
    });
    const res = await workerFetch(req, opts.envOverride || env, { waitUntil: () => {} });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, headers: res.headers };
  };

  const signAdmin = async (method: string, pathname: string, bodyObj: any, ip: string) => {
    const bodyStr = JSON.stringify(bodyObj);
    const signed = await cryptoMod.signCanonicalAdminRequest(adminKp.privateKeyBytes, {
      method,
      pathnameWithSearch: pathname,
      rawBody: bodyStr,
    });
    return callW(method, pathname, {
      ip,
      rawBody: bodyStr,
      headers: {
        'X-Admin-Timestamp': String(signed.timestamp),
        'X-Admin-Nonce': signed.nonce,
        'X-Admin-Signature': signed.signatureB64u,
      },
    });
  };

  // Verify pre-auth 401 early-return without touching D1, then initialize V1 schema via authenticated Tier-2 /health
  const envInitCheck = await callW('GET', '/api/v1/catalog/sync', { ip: '198.51.100.11' });
  assert.equal(envInitCheck.status, 401);
  const PHASE3_HEALTH_SECRET = 'tp_v1_phase3_health_secret';
  const healthInit = await callW('GET', '/health', {
    ip: '198.51.100.10',
    headers: { 'X-Health-Secret': PHASE3_HEALTH_SECRET },
    envOverride: { ...env, HEALTH_SECRET: PHASE3_HEALTH_SECRET },
  });
  assert.equal(healthInit.status, 200);
  assert.equal(healthInit.json?.d1, 'ok');

  // Seed active user, quarantined user, devices & valid session tokens
  const nowMs = Date.now();
  const uhKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes(USER_ID_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const computeUh = async (tgId: string) =>
    cryptoMod.bytesToBase64Url(new Uint8Array(await webcrypto.subtle.sign('HMAC', uhKey, cryptoMod.utf8ToBytes(tgId))));
  const signSession = async (uh: string, did: string) => {
    const payloadB64 = cryptoMod.bytesToBase64Url(cryptoMod.utf8ToBytes(JSON.stringify({ uh, did, exp: nowMs + 3600_000 })));
    const sKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes(SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sigB64 = cryptoMod.bytesToBase64Url(new Uint8Array(await webcrypto.subtle.sign('HMAC', sKey, cryptoMod.utf8ToBytes(`tp1s.${payloadB64}`))));
    return `tp1s.${payloadB64}.${sigB64}`;
  };

  const activeTgId = '77712345';
  const activeUh = await computeUh(activeTgId);
  const quarUh = await computeUh('77799999');

  sqlite.prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`).run(activeUh, nowMs, nowMs);
  sqlite.prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'shadow_quarantine', ?, ?)`).run(quarUh, nowMs, nowMs);
  sqlite
    .prepare(
      `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
       VALUES (?, 'dev_p3_ok', 'web', 'OK', 'pk', 'ek', 'sig', 'wuk', '', NULL, ?, ?)`
    )
    .run(activeUh, nowMs, nowMs);
  sqlite
    .prepare(
      `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
       VALUES (?, 'dev_p3_q', 'web', 'Quar', 'pk', 'ek', 'sig', 'wuk', '', NULL, ?, ?)`
    )
    .run(quarUh, nowMs, nowMs);

  const activeTok = await signSession(activeUh, 'dev_p3_ok');
  const quarTok = await signSession(quarUh, 'dev_p3_q');

  const validGcmKey = cryptoMod.randomBytes(32);
  const validUserStateEnv = await cryptoMod.encryptGcmJsonV2(
    validGcmKey,
    { pos: 120 },
    cryptoMod.buildProgressAadV2(activeUh, 'default', 'm_550', 0, 0, 1, 2),
    cryptoMod.BUCKET_SIZE_USER_STATE
  );
  const legacyV1UserStateEnv = await cryptoMod.encryptGcmJson(
    validGcmKey,
    { pos: 120 },
    cryptoMod.buildProgressAad(activeUh, 'default', 'm_550', 0, 0, 1)
  );

  // 1. delivery-target rejects negative channel/group IDs & shadow_quarantine, accepts positive user ID
  {
    const badChannel = await callW('POST', '/api/devices/self/delivery-target', {
      ip: '198.51.100.20',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { device_id: 'dev_p3_ok', delivery_tg_id: '-1001234567890' },
    });
    assert.equal(badChannel.status, 400);
    assert.equal(badChannel.json.error, 'INVALID_DELIVERY_TG_ID');

    const badShort = await callW('POST', '/api/devices/self/delivery-target', {
      ip: '198.51.100.21',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { device_id: 'dev_p3_ok', delivery_tg_id: '@somechannel' },
    });
    assert.equal(badShort.status, 400);
    assert.equal(badShort.json.error, 'INVALID_DELIVERY_TG_ID');

    const quarBlocked = await callW('POST', '/api/devices/self/delivery-target', {
      ip: '198.51.100.22',
      headers: { Authorization: `Bearer ${quarTok}` },
      body: { device_id: 'dev_p3_q', delivery_tg_id: '88812345' },
    });
    assert.equal(quarBlocked.status, 403);
    assert.equal(quarBlocked.json.error, 'SHADOW_QUARANTINE');

    const goodTarget = await callW('POST', '/api/devices/self/delivery-target', {
      ip: '198.51.100.23',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { device_id: 'dev_p3_ok', delivery_tg_id: '88812345' },
    });
    assert.equal(goodTarget.status, 200);
    assert.equal(goodTarget.json.ok, true);
  }

  // 2. Global 64 KB JSON body size limit on non-admin V1 POST routes
  {
    const bigPayload = JSON.stringify({ device_id: 'dev_big', pad: 'A'.repeat(70 * 1024) });
    const bigStart = await callW('POST', '/api/v1/pairing/start', {
      ip: '198.51.100.30',
      rawBody: bigPayload,
    });
    assert.equal(bigStart.status, 413);
    assert.equal(bigStart.json.error, 'PAYLOAD_TOO_LARGE');

    const bigProgress = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.31',
      headers: { Authorization: `Bearer ${activeTok}` },
      rawBody: bigPayload,
    });
    assert.equal(bigProgress.status, 413);
    assert.equal(bigProgress.json.error, 'PAYLOAD_TOO_LARGE');
  }

  // 3. user/progress & user/watchlist validation: shadow_quarantine, season/episode NaN/float, key_version bounds, oversized envelope
  {
    const quarProg = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.40',
      headers: { Authorization: `Bearer ${quarTok}` },
      body: { media_id: 'm_550', encrypted_state_b64u: validUserStateEnv },
    });
    assert.equal(quarProg.status, 403);
    assert.equal(quarProg.json.error, 'SHADOW_QUARANTINE');

    const badSeason = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.41',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'tv_100', season: 'abc', episode: 1, encrypted_state_b64u: validUserStateEnv },
    });
    assert.equal(badSeason.status, 400);
    assert.equal(badSeason.json.error, 'INVALID_SEASON_OR_EPISODE');

    const floatEp = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.42',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'tv_100', season: 1, episode: 1.5, encrypted_state_b64u: validUserStateEnv },
    });
    assert.equal(floatEp.status, 400);
    assert.equal(floatEp.json.error, 'INVALID_SEASON_OR_EPISODE');

    for (const badKv of [0, -1, 1.5, 'abc']) {
      const badKvRes = await callW('POST', '/api/user/progress', {
        ip: '198.51.100.43',
        headers: { Authorization: `Bearer ${activeTok}` },
        body: { media_id: 'm_550', key_version: badKv, encrypted_state_b64u: validUserStateEnv },
      });
      assert.equal(badKvRes.status, 400, `key_version=${badKv} must fail with 400`);
      assert.equal(badKvRes.json.error, 'INVALID_KEY_VERSION');
    }

    // User-Private-Key version is independent of app_key_version / min_write_key_version (CONTRACT.md §4.1)
    const indepKvEnv = await cryptoMod.encryptGcmJsonV2(
      validGcmKey,
      { pos: 42 },
      cryptoMod.buildProgressAadV2(activeUh, 'default', 'm_551', 0, 0, 2, 1),
      cryptoMod.BUCKET_SIZE_USER_STATE
    );
    const indepKvRes = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.43',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_551', season: 0, episode: 0, key_version: 2, base_revision_id: 0, encrypted_state_b64u: indepKvEnv },
    });
    assert.equal(indepKvRes.status, 200, 'user/progress must accept user_key_version independent of app_key_version');
    assert.equal(indepKvRes.json.ok, true);
    assert.equal(indepKvRes.json.revision_id, 1);

    const hugeEnvRes = await callW('POST', '/api/user/watchlist', {
      ip: '198.51.100.44',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_550', encrypted_item_b64u: 'A'.repeat(35_000) },
    });
    assert.equal(hugeEnvRes.status, 413);
    assert.equal(hugeEnvRes.json.error, 'PAYLOAD_TOO_LARGE');

    // Legacy 0x01 envelopes must be rejected on new user/progress and user/watchlist writes (CONTRACT.md §4.1-4.2)
    const legacyProgRes = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.44',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_550', season: 0, episode: 0, key_version: 1, base_revision_id: 0, encrypted_state_b64u: legacyV1UserStateEnv },
    });
    assert.equal(legacyProgRes.status, 400, 'Legacy 0x01 envelope must be rejected on POST /api/user/progress');
    assert.equal(legacyProgRes.json.error, 'INVALID_ENCRYPTED_ENVELOPE');

    const legacyV1WatchlistEnv = await cryptoMod.encryptGcmJson(
      validGcmKey,
      { added_at: nowMs },
      cryptoMod.buildWatchlistAad(activeUh, 'default', 'm_550', 1)
    );
    const legacyWatchlistRes = await callW('POST', '/api/user/watchlist', {
      ip: '198.51.100.44',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_550', key_version: 1, base_revision_id: 0, encrypted_item_b64u: legacyV1WatchlistEnv },
    });
    assert.equal(legacyWatchlistRes.status, 400, 'Legacy 0x01 envelope must be rejected on POST /api/user/watchlist');
    assert.equal(legacyWatchlistRes.json.error, 'INVALID_ENCRYPTED_ENVELOPE');

    const okProg = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.45',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_550', season: 0, episode: 0, key_version: 1, base_revision_id: 0, encrypted_state_b64u: validUserStateEnv },
    });
    assert.equal(okProg.status, 200);
    assert.equal(okProg.json.ok, true);
    assert.equal(okProg.json.revision_id, 2);

    const validWatchlistEnv = await cryptoMod.encryptGcmJsonV2(
      validGcmKey,
      { added_at: nowMs },
      cryptoMod.buildWatchlistAadV2(activeUh, 'default', 'm_550', 1, 3),
      cryptoMod.BUCKET_SIZE_USER_STATE
    );
    const okWatchlist = await callW('POST', '/api/user/watchlist', {
      ip: '198.51.100.45',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: { media_id: 'm_550', key_version: 1, base_revision_id: 0, encrypted_item_b64u: validWatchlistEnv },
    });
    assert.equal(okWatchlist.status, 200);
    assert.equal(okWatchlist.json.ok, true);
    assert.equal(okWatchlist.json.revision_id, 3);
  }

  // 4. catalog/sync & media/:id/sources integer validation
  {
    const syncNan = await callW('GET', '/api/v1/catalog/sync?since_revision=abc&cursor_rev=NaN', {
      ip: '198.51.100.50',
      headers: { Authorization: `Bearer ${activeTok}` },
    });
    assert.equal(syncNan.status, 200);
    assert.equal(syncNan.json.ok, true);

    const badSrcSeason = await callW('GET', '/api/v1/media/tv_100/sources?season=abc&episode=1', {
      ip: '198.51.100.51',
      headers: { Authorization: `Bearer ${activeTok}` },
    });
    assert.equal(badSrcSeason.status, 400);
    assert.equal(badSrcSeason.json.error, 'INVALID_SEASON_OR_EPISODE');
  }

  // 5. V1.4-Final stream/request-chunk & request-slab: blocks raw routing params, enforces data+storage JOIN & device_revocations, and rate-limits force_redeliver (6/60s)
  {
    const validDataSlabId = 'a1'.repeat(16);
    const paritySlabId = 'b2'.repeat(16);
    const inactiveChSlabId = 'c3'.repeat(16);
    const adminChSlabId = 'd4'.repeat(16);
    const INACTIVE_STORAGE_CH = '-1002222333399';
    const ADMIN_CH = '-1002222333388';
    const slabRootHex = 'f0'.repeat(32);

    // 5a. Negative test: Direct request with raw source_chat_id / source_message_id without valid slab_id MUST be rejected
    const rawRoutingRes = await callW('POST', '/api/stream/request-chunk', {
      ip: '198.51.100.60',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: {
        source_id: 'src_0123456789abcdef01234567',
        chunk_index: 0,
        source_chat_id: ALLOWED_STORAGE_CH,
        source_message_id: 100,
        target_chat_id: activeTgId,
      },
    });
    assert.equal(rawRoutingRes.status, 400, 'Direct raw source_chat_id/source_message_id request must be rejected');
    assert.equal(rawRoutingRes.json.error, 'RAW_ROUTING_FORBIDDEN');

    // 5b. Negative test: Negative target_chat_id must be rejected even with valid slab_id format
    const negTarget = await callW('POST', '/api/v1/stream/request-chunk', {
      ip: '198.51.100.60',
      headers: { Authorization: `Bearer ${activeTok}` },
      body: {
        slab_id: validDataSlabId,
        target_chat_id: '-1009876543210',
      },
    });
    assert.equal(negTarget.status, 400);
    assert.equal(negTarget.json.error, 'INVALID_TARGET_CHAT_ID');

    // Seed storage_channels & slabs to verify authoritative routing guard (slabs.role='data' AND storage_channels.role='storage' AND is_active=1)
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO storage_channels (channel_id, role, zone, account_slot, dc_id, msg_count, is_writable, is_active, health_status, fail_count, created_at)
         VALUES (?, 'storage', 'eu-central', 1, 2, 0, 1, 1, 'healthy', 0, ?),
                (?, 'storage', 'eu-central', 1, 2, 0, 0, 0, 'offline', 3, ?),
                (?, 'admin', 'eu-central', 1, 2, 0, 1, 1, 'healthy', 0, ?)`
      )
      .run(ALLOWED_STORAGE_CH, nowMs, INACTIVE_STORAGE_CH, nowMs, ADMIN_CH, nowMs);
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES (?, 'data', ?, 101, ?, 201334784, ?, 1, 192, '', 0, ?, ?),
                (?, 'parity', ?, 102, ?, 201334784, ?, 1, 192, 'stripe_1', 4, ?, ?),
                (?, 'data', ?, 103, ?, 201334784, ?, 1, 192, '', 0, ?, ?),
                (?, 'data', ?, 104, ?, 201334784, ?, 1, 192, '', 0, ?, ?)`
      )
      .run(
        validDataSlabId, ALLOWED_STORAGE_CH, 101 * 1048576, slabRootHex, nowMs, nowMs,
        paritySlabId, ALLOWED_STORAGE_CH, 102 * 1048576, slabRootHex, nowMs, nowMs,
        inactiveChSlabId, INACTIVE_STORAGE_CH, 103 * 1048576, slabRootHex, nowMs, nowMs,
        adminChSlabId, ADMIN_CH, 104 * 1048576, slabRootHex, nowMs, nowMs
      );

    // 5c. Negative tests: parity slab, inactive storage channel, and non-storage (admin) channel must all be blocked (403 FORBIDDEN_SLAB_ROUTING)
    for (const [label, forbiddenSlabId] of [
      ['parity slab', paritySlabId],
      ['inactive storage channel slab', inactiveChSlabId],
      ['admin channel slab', adminChSlabId],
    ]) {
      const blockedSlab = await callW('POST', '/api/v1/stream/request-slab', {
        ip: '198.51.100.60',
        headers: { Authorization: `Bearer ${activeTok}` },
        body: { slab_id: forbiddenSlabId, target_chat_id: activeTgId },
      });
      assert.equal(blockedSlab.status, 403, `${label} must be blocked with 403`);
      assert.equal(blockedSlab.json.error, 'FORBIDDEN_SLAB_ROUTING');
    }

    // 5d. Negative test: revoked device in device_revocations must be hard-rejected (403 DEVICE_REVOKED)
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
         VALUES (?, 'dev_p3_revoked', 'web', 'Rev', 'pk', 'ek', 'sig', 'wuk', '', NULL, ?, ?)`
      )
      .run(activeUh, nowMs, nowMs);
    sqlite
      .prepare(
        `INSERT INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) VALUES ('dev_p3_revoked', ?, 1, ?)`
      )
      .run(activeUh, nowMs);
    const revokedTok = await signSession(activeUh, 'dev_p3_revoked');
    const revokedRes = await callW('POST', '/api/v1/stream/request-slab', {
      ip: '198.51.100.60',
      headers: { Authorization: `Bearer ${revokedTok}` },
      body: { slab_id: validDataSlabId, target_chat_id: activeTgId },
    });
    assert.ok(
      (revokedRes.status === 401 && revokedRes.json.error === 'UNAUTHORIZED') ||
        (revokedRes.status === 403 && revokedRes.json.error === 'DEVICE_REVOKED'),
      `Revoked device in device_revocations (even with user_devices.revoked_at IS NULL) must be rejected before slab delivery (got ${revokedRes.status} ${revokedRes.json?.error})`
    );

    // 5e. Positive test + force_redeliver rate limit (6/60s -> 7th returns 429 RATE_LIMITED)
    const prevSlabFetch = globalThis.fetch;
    let botMsgSeq = 5000;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'tp_delivery_bot' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/copyMessage')) {
        botMsgSeq += 1;
        return new Response(JSON.stringify({ ok: true, result: { message_id: botMsgSeq } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/deleteMessage')) {
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    }) as any;

    try {
      let seventhStatus = 0;
      let seventhErr = '';
      for (let i = 1; i <= 7; i++) {
        const res = await callW('POST', '/api/v1/stream/request-chunk', {
          ip: '198.51.100.61',
          headers: { Authorization: `Bearer ${activeTok}` },
          body: {
            slab_id: validDataSlabId,
            target_chat_id: activeTgId,
            force_redeliver: true,
          },
        });
        if (i === 1) {
          assert.equal(res.status, 200, 'Valid data slab on active storage channel must deliver via tpV14HandleRequestSlab');
          assert.equal(res.json.ok, true);
          assert.equal(res.json.slab_id, validDataSlabId);
        }
        if (i === 7) {
          seventhStatus = res.status;
          seventhErr = String(res.json?.error || '');
        }
      }
      assert.equal(seventhStatus, 429, '7th force_redeliver within 60s must be rate-limited');
      assert.equal(seventhErr, 'RATE_LIMITED');
    } finally {
      globalThis.fetch = prevSlabFetch;
    }
  }

  // 6. admin/key-rotation & admin/batch hardening
  {
    const invalidStage = await signAdmin(
      'POST',
      '/api/v1/admin/key-rotation',
      { phase: 'stage', key_version: 2, envelopes: [{ user_hash: '', wrapped_app_key_b64u: '' }] },
      '198.51.100.70'
    );
    assert.equal(invalidStage.status, 400);
    assert.equal(invalidStage.json.error, 'NO_VALID_ENVELOPES');

    // Wildcard device_id='*' must be forbidden on both key-rotation stage and envelopes/grant
    const wildcardStage = await signAdmin(
      'POST',
      '/api/v1/admin/key-rotation',
      { phase: 'stage', key_version: 2, envelopes: [{ user_hash: 'u_test', device_id: '*', wrapped_app_key_b64u: 'AAAA' }] },
      '198.51.100.74'
    );
    assert.equal(wildcardStage.status, 400);
    assert.equal(wildcardStage.json.error, 'WILDCARD_DEVICE_ID_FORBIDDEN');

    const wildcardGrant = await signAdmin(
      'POST',
      '/api/v1/admin/envelopes/grant',
      { envelopes: [{ user_hash: 'u_test', device_id: '*', key_version: 1, wrapped_app_key_b64u: 'AAAA' }] },
      '198.51.100.75'
    );
    assert.equal(wildcardGrant.status, 400);
    assert.equal(wildcardGrant.json.error, 'WILDCARD_DEVICE_ID_FORBIDDEN');

    // Admin requests with Origin: null must be rejected with 403 FORBIDDEN_NULL_ORIGIN
    const nullOriginRes = await callW('POST', '/api/v1/admin/envelopes/grant', {
      ip: '198.51.100.76',
      headers: { Origin: 'null' },
      body: { envelopes: [] },
    });
    assert.equal(nullOriginRes.status, 403);
    assert.equal(nullOriginRes.json.error, 'FORBIDDEN_NULL_ORIGIN');

    const badMinWrite = await signAdmin(
      'POST',
      '/api/v1/admin/key-rotation',
      { phase: 'commit', key_version: 2, min_write_key_version: 5, force: true },
      '198.51.100.71'
    );
    assert.equal(badMinWrite.status, 400);
    assert.equal(badMinWrite.json.error, 'INVALID_MIN_WRITE_KEY_VERSION');

    // 6a. Negative test: Legacy admin/batch WITHOUT expected_catalog_revision_id must be hard-rejected (400)
    const legacyNoExpectedRev = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        key_version: 1,
        media_catalog: [
          {
            media_id: 'm_998',
            tmdb_id: 998,
            media_type: 'movie',
            encrypted_meta_b64u: validUserStateEnv,
          },
        ],
      },
      '198.51.100.72'
    );
    assert.equal(legacyNoExpectedRev.status, 400, 'Legacy admin/batch without expected_catalog_revision_id must be rejected');
    assert.equal(legacyNoExpectedRev.json.error, 'EXPECTED_CATALOG_REVISION_REQUIRED');

    // 6b. Negative test: Forbidden storage channel on slabs[] must fail with 403 FORBIDDEN_SOURCE_CHANNEL
    const badBatchChannel = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        slabs: [
          {
            slab_id: 'e5'.repeat(16),
            role: 'data',
            channel_id: '-1009999888877',
            bot_api_message_id: 12,
            tdlib_message_id: 12 * 1048576,
            byte_size: 201334784,
            slab_root_hex: 'aa'.repeat(32),
            active_slots: 1,
          },
        ],
      },
      '198.51.100.72'
    );
    assert.equal(badBatchChannel.status, 403);
    assert.equal(badBatchChannel.json.error, 'FORBIDDEN_SOURCE_CHANNEL');

    // 6c. Negative test: Legacy s_ series IDs must be rejected on writes (400 LEGACY_SERIES_ID_WRITE_FORBIDDEN)
    const legacySeriesId = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        media_catalog: [
          {
            media_id: 's_999',
            tmdb_id: 999,
            media_type: 'tv',
            encrypted_meta_b64u: validUserStateEnv,
          },
        ],
      },
      '198.51.100.72'
    );
    assert.equal(legacySeriesId.status, 400, 's_-prefixed media_id writes must be rejected');
    assert.equal(legacySeriesId.json.error, 'LEGACY_SERIES_ID_WRITE_FORBIDDEN');

    // 6d. Negative test: Legacy 0x01 GCM envelopes must be rejected on new admin/batch writes (allowV1=false)
    const v1EnvelopeWrite = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        media_catalog: [
          {
            media_id: 'm_999',
            tmdb_id: 999,
            media_type: 'movie',
            encrypted_meta_b64u: legacyV1UserStateEnv,
          },
        ],
      },
      '198.51.100.72'
    );
    assert.equal(v1EnvelopeWrite.status, 400, '0x01 GCM envelopes must be rejected on new V1.4 catalog writes');
    assert.equal(v1EnvelopeWrite.json.error, 'INVALID_ENCRYPTED_ENVELOPE');

    // 6e. Negative test: Invalid season on media_sources[] must fail with 400 INVALID_SEASON_OR_EPISODE
    const badBatchSeason = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        media_sources: [
          {
            media_id: 'tv_999',
            tmdb_id: 999,
            season: 'abc',
            episode: 1,
            encrypted_sources_b64u: validUserStateEnv,
          },
        ],
      },
      '198.51.100.73'
    );
    assert.equal(badBatchSeason.status, 400);
    assert.equal(badBatchSeason.json.error, 'INVALID_SEASON_OR_EPISODE');

    // 6f. Positive + Stale-CAS test: Valid 0x02 catalog batch advances revision 0 -> 1 atomically; stale expected_catalog_revision_id=0 fails with 409 VERSION_CONFLICT without overwriting
    const validCatalogV2Env = await cryptoMod.encryptGcmJsonV2(
      validGcmKey,
      { title: 'V1.4 CAS Test' },
      cryptoMod.buildCatalogAadV2('m_999', 1, 1),
      1024
    );
    const casOkRes = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        media_catalog: [
          {
            media_id: 'm_999',
            tmdb_id: 999,
            media_type: 'movie',
            encrypted_meta_b64u: validCatalogV2Env,
          },
        ],
      },
      '198.51.100.73'
    );
    assert.equal(casOkRes.status, 200, 'Valid V1.4 CAS batch with 0x02 envelope must succeed');
    assert.equal(casOkRes.json.catalog_revision_id, 1);

    const staleCatalogV2Env = await cryptoMod.encryptGcmJsonV2(
      validGcmKey,
      { title: 'Stale Overwrite Attempt' },
      cryptoMod.buildCatalogAadV2('m_999', 1, 1),
      1024
    );
    const casStaleRes = await signAdmin(
      'POST',
      '/api/v1/admin/batch',
      {
        expected_catalog_revision_id: 0,
        key_version: 1,
        media_catalog: [
          {
            media_id: 'm_999',
            tmdb_id: 999,
            media_type: 'movie',
            encrypted_meta_b64u: staleCatalogV2Env,
          },
        ],
      },
      '198.51.100.73'
    );
    assert.equal(casStaleRes.status, 409, 'Stale expected_catalog_revision_id must be rejected atomically with 409');
    assert.equal(casStaleRes.json.error, 'VERSION_CONFLICT');
    const rowAfterStale = sqlite
      .prepare("SELECT encrypted_meta_b64u, revision_id FROM media_catalog WHERE media_id = 'm_999'")
      .get() as { encrypted_meta_b64u: string; revision_id: number } | undefined;
    assert.equal(rowAfterStale?.revision_id, 1);
    assert.equal(
      rowAfterStale?.encrypted_meta_b64u,
      validCatalogV2Env,
      'Stale CAS batch must not partially mutate media_catalog rows'
    );
  }

  // 7. Legacy /api/tma/stream & /api/tma/stream-batch tg_export_* D1 whitelist check for non-admin VIP
  {
    const vipChatId = '66654321';
    const legacyAuthDate = Math.floor(Date.now() / 1000);
    const legacyUserJson = JSON.stringify({ id: Number(vipChatId), first_name: 'VipUser', username: 'vipuser' });
    const dataCheck = `auth_date=${legacyAuthDate}\nuser=${legacyUserJson}`;
    const webAppKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const secretKeyBytes = new Uint8Array(await webcrypto.subtle.sign('HMAC', webAppKey, cryptoMod.utf8ToBytes(BOT_TOKEN)));
    const initHmacKey = await webcrypto.subtle.importKey('raw', secretKeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const initHashHex = Buffer.from(await webcrypto.subtle.sign('HMAC', initHmacKey, cryptoMod.utf8ToBytes(dataCheck))).toString('hex');
    const vipInitData = `auth_date=${legacyAuthDate}&user=${encodeURIComponent(legacyUserJson)}&hash=${initHashHex}`;

    // Trigger legacy D1 schema creation using a different bootstrap user so vipChatId is not negatively cached
    const bootstrapUserJson = JSON.stringify({ id: 66654320, first_name: 'InitUser', username: 'inituser' });
    const bootstrapCheck = `auth_date=${legacyAuthDate}\nuser=${bootstrapUserJson}`;
    const bootstrapHashHex = Buffer.from(
      await webcrypto.subtle.sign('HMAC', initHmacKey, cryptoMod.utf8ToBytes(bootstrapCheck))
    ).toString('hex');
    const bootstrapInitData = `auth_date=${legacyAuthDate}&user=${encodeURIComponent(bootstrapUserJson)}&hash=${bootstrapHashHex}`;
    await callW('GET', '/api/tma/settings', {
      ip: '198.51.100.80',
      headers: { 'X-Telegram-Init-Data': bootstrapInitData, 'User-Agent': 'Mozilla/5.0' },
    });
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_vip, is_admin, created_at, last_seen_at)
         VALUES (?, 'vipuser', 'VipUser', 1, 0, ?, ?)`
      )
      .run(vipChatId, nowMs, nowMs);

    const unindexedStream = await callW('POST', '/api/tma/stream', {
      ip: '198.51.100.81',
      headers: { 'X-Telegram-Init-Data': vipInitData, 'User-Agent': 'Mozilla/5.0' },
      body: {
        fileId: 'tg_export_-1009999999999_42',
        sourceBridgeChatId: '-1009999999999',
        title: 'Secret Oracle',
      },
    });
    assert.equal(unindexedStream.status, 403, 'Non-admin VIP must not stream unindexed tg_export_* references');
    assert.equal(unindexedStream.json.code, 'FORBIDDEN_STREAM_SOURCE');

    const unindexedBatch = await callW('POST', '/api/tma/stream-batch', {
      ip: '198.51.100.82',
      headers: { 'X-Telegram-Init-Data': vipInitData, 'User-Agent': 'Mozilla/5.0' },
      body: {
        items: [{ fileId: 'tg_export_-1009999999999_43', title: 'Batch Oracle' }],
      },
    });
    assert.equal(unindexedBatch.status, 403, 'Non-admin VIP must not batch-stream unindexed tg_export_* references');
    assert.equal(unindexedBatch.json.code, 'FORBIDDEN_STREAM_SOURCE');
  }

  // 8. Static Audit Guards (no pre-auth webhook clone, no unbounded request.json, neutralized $f, fail-closed D1 at-rest encrypt)
  {
    const coreSrc = readWorkerModuleGroup('09-0');
    assert.ok(!coreSrc.includes('request.clone().json()'), 'Webhook path must not pre-buffer via request.clone().json()');
    assert.ok(!coreSrc.includes('await request.json()'), 'All non-admin V1 POST routes must use tpV1ReadJsonBodyLimited');
    assert.ok(
      coreSrc.includes('!(rows.length === 0 && boundRev < catalogHeadRev)'),
      'catalog/sync edge-cache guard must check boundRev < catalogHeadRev for empty pages'
    );

    const routerSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/09-tma-api-worker-export.js'), 'utf8');
    assert.ok(
      routerSrc.includes('async function $f(a,e,v,F){return typeof handleTeleportV1CoreRequest==="function"?handleTeleportV1CoreRequest(a,e,v,F):null}'),
      'Dead legacy $f prototype must delegate cleanly to handleTeleportV1CoreRequest'
    );

    const cfgSrc = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/01-config-catalog.js'), 'utf8');
    assert.ok(
      cfgSrc.includes('throw new Error("D1_AT_REST_ENCRYPT_FAILED")'),
      'd1EncryptAtRestText must fail closed when encryption fails with configured secrets'
    );
  }

  // 9. Item 5 [MITTEL]: 09-0-teleport-v1-core.js bare-catch hardening
  {
    const coreSrc = readWorkerModuleGroup('09-0');
    assert.ok(
      coreSrc.includes('[tpV1LookupIdempotentResponse] unexpected D1 error:') &&
        coreSrc.includes('[tpV1LookupIdempotentResponse] corrupted response_json:') &&
        coreSrc.includes('[tpV1PersistIdempotentResponse] non-fatal D1 persist failed:') &&
        coreSrc.includes('[tpV15HandleTelegramFloodWait] failed to persist flood_until in D1:') &&
        coreSrc.includes('[tpV15SelectHealthyDeliveryBot] malformed accessible_channels_json for bot:') &&
        coreSrc.includes('[tpV15SelectHealthyDeliveryBot] non-fatal last_used_at update failed:') &&
        coreSrc.includes('[admin/delivery-bots] malformed accessible_channels_json for bot:'),
      '09-0-teleport-v1-core.js must explicitly handle and log all Item 5 catch blocks'
    );

    // 9a. Transient D1 error in tpV1LookupIdempotentResponse -> 503 D1_UNAVAILABLE (Retry-After: 5), NEVER 409/200
    const idemLockDb = {
      prepare(sql: string) {
        if (/FROM\s+user_state_idempotency/i.test(sql)) {
          const stmt = {
            bind() {
              return stmt;
            },
            async first() {
              throw new Error('D1_ERROR: database is locked');
            },
            async all() {
              throw new Error('D1_ERROR: database is locked');
            },
            async run() {
              throw new Error('D1_ERROR: database is locked');
            },
          };
          return stmt;
        }
        return fakeD1.prepare(sql);
      },
      batch(stmts: any[]) {
        return fakeD1.batch(stmts);
      },
    };
    const idemFaultRes = await callW('POST', '/api/user/progress', {
      ip: '198.51.100.91',
      headers: {
        Authorization: `Bearer ${activeTok}`,
        'X-Idempotency-Key': 'idem-item5-d1-lock',
      },
      envOverride: { ...env, DB: idemLockDb },
      body: {
        media_id: 'm_55001',
        profile_id: 'default',
        season: 0,
        episode: 0,
        key_version: 1,
        base_revision_id: 0,
        encrypted_state_b64u: validUserStateEnv,
      },
    });
    assert.equal(
      idemFaultRes.status,
      503,
      `Transient D1 error in tpV1LookupIdempotentResponse must return 503 (got ${idemFaultRes.status} ${JSON.stringify(idemFaultRes.json)})`
    );
    assert.equal(idemFaultRes.json.error, 'D1_UNAVAILABLE');
    assert.equal(idemFaultRes.headers.get('Retry-After'), '5');

    // 9b. Corrupted response_json in user_state_idempotency -> logs warning, does NOT wedge write (200 OK)
    const corruptIdemKey = 'idem-item5-corrupt-json';
    sqlite
      .prepare(
        `INSERT INTO user_state_idempotency (idem_key, status_code, response_json, expires_at, created_at)
         VALUES (?, 200, ?, ?, ?)`
      )
      .run(`${activeUh}:progress:${corruptIdemKey}`, '{broken_json', Date.now() + 600_000, Date.now());
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args.map((a) => String(a)).join(' '));
    };
    try {
      const corruptRes = await callW('POST', '/api/user/progress', {
        ip: '198.51.100.92',
        headers: {
          Authorization: `Bearer ${activeTok}`,
          'X-Idempotency-Key': corruptIdemKey,
        },
        body: {
          media_id: 'm_55002',
          profile_id: 'default',
          season: 0,
          episode: 0,
          key_version: 1,
          base_revision_id: 0,
          encrypted_state_b64u: validUserStateEnv,
        },
      });
      assert.equal(corruptRes.status, 200, 'Corrupted idempotency row must not permanently block user progress write');
      assert.ok(
        warns.some((w) => w.includes('[tpV1LookupIdempotentResponse] corrupted response_json:')),
        'Corrupted idempotency response_json must log a warning'
      );

      // 9c. Non-fatal D1 write failure in tpV1PersistIdempotentResponse after committed watch_progress -> still 200 OK + warning
      const persistFailDb = {
        prepare(sql: string) {
          const inner = fakeD1.prepare(sql);
          return {
            bind(...params: any[]) {
              const bound = inner.bind(...params);
              return { ...bound, _sql: sql };
            },
          };
        },
        async batch(stmts: any[]) {
          if (stmts.some((s) => /INSERT INTO user_state_idempotency/i.test(String(s?._sql || '')))) {
            throw new Error('D1_DAILY_WRITE_LIMIT_EXCEEDED');
          }
          return fakeD1.batch(stmts);
        },
      };
      const persistFailRes = await callW('POST', '/api/user/progress', {
        ip: '198.51.100.93',
        headers: {
          Authorization: `Bearer ${activeTok}`,
          'X-Idempotency-Key': 'idem-item5-persist-fail',
        },
        envOverride: { ...env, DB: persistFailDb },
        body: {
          media_id: 'm_55003',
          profile_id: 'default',
          season: 0,
          episode: 0,
          key_version: 1,
          base_revision_id: 0,
          encrypted_state_b64u: validUserStateEnv,
        },
      });
      assert.equal(
        persistFailRes.status,
        200,
        'Non-fatal idempotency persist failure after committed primary write must still return 200'
      );
      assert.ok(
        warns.some((w) => w.includes('[tpV1PersistIdempotentResponse] non-fatal D1 persist failed:') && w.includes('D1_DAILY_WRITE_LIMIT_EXCEEDED')),
        'Non-fatal idempotency persist failure must log D1_DAILY_WRITE_LIMIT_EXCEEDED warning'
      );

      // 9d. tpV15SelectHealthyDeliveryBot must fail CLOSED on malformed JSON and non-array accessible_channels_json
      const nowBot = Date.now();
      sqlite
        .prepare(
          `INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at)
           VALUES (?, ?, 'eu-central', 'delivery', '', '', ?, 1, 'healthy', 0, 0, ?, ?, ?)`
        )
        .run('bot_item5_corrupt', 'bot_item5_corrupt_u', '{broken_json', 1, nowBot, nowBot);
      sqlite
        .prepare(
          `INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at)
           VALUES (?, ?, 'eu-central', 'delivery', '', '', ?, 1, 'healthy', 0, 0, ?, ?, ?)`
        )
        .run('bot_item5_nonarray', 'bot_item5_nonarray_u', JSON.stringify({ ch: ALLOWED_STORAGE_CH }), 2, nowBot, nowBot);
      sqlite
        .prepare(
          `INSERT INTO delivery_bots (bot_id, bot_username, zone, mode, encrypted_token_b64u, peer_origin, accessible_channels_json, is_active, health_status, flood_until, fail_count, last_used_at, created_at, updated_at)
           VALUES (?, ?, 'eu-central', 'delivery', '', '', ?, 1, 'healthy', 0, 0, ?, ?, ?)`
        )
        .run('bot_item5_valid', 'bot_item5_valid_u', JSON.stringify([ALLOWED_STORAGE_CH]), 3, nowBot, nowBot);

      const pickPath = `/api/v1/admin/delivery-bots?pick_channel=${encodeURIComponent(ALLOWED_STORAGE_CH)}`;
      const signedPick = await cryptoMod.signCanonicalAdminRequest(adminKp.privateKeyBytes, {
        method: 'GET',
        pathnameWithSearch: pickPath,
        rawBody: '',
      });
      const pickRes = await callW('GET', pickPath, {
        ip: '198.51.100.94',
        headers: {
          'X-Admin-Timestamp': String(signedPick.timestamp),
          'X-Admin-Nonce': signedPick.nonce,
          'X-Admin-Signature': signedPick.signatureB64u,
        },
      });
      assert.equal(pickRes.status, 200, `delivery-bots pick_channel failed: ${JSON.stringify(pickRes.json)}`);
      assert.equal(
        pickRes.json?.selected_bot?.bot_id,
        'bot_item5_valid',
        'tpV15SelectHealthyDeliveryBot must fail closed on malformed and non-array accessible_channels_json and select only bot_item5_valid'
      );
      assert.ok(
        warns.some((w) => w.includes('[tpV15SelectHealthyDeliveryBot] malformed accessible_channels_json') && w.includes('bot_item5_corrupt')),
        'Malformed accessible_channels_json must log a warning'
      );
      assert.ok(
        warns.some((w) => w.includes('[tpV15SelectHealthyDeliveryBot] non-array accessible_channels_json') && w.includes('bot_item5_nonarray')),
        'Non-array accessible_channels_json must log a warning'
      );
    } finally {
      console.warn = origWarn;
    }
  }
}

