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
  signDeviceEncKeyBind,
  verifyDeviceEncKeyBind,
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
  readCatalogSyncSource,
  readTmaVaultSource,
} from './helpers';

export async function testItem25K4R2SnapshotExporterAndVipCockpitHardening(): Promise<void> {
  const cryptoMod = await import('../../src/crypto/teleport-crypto');
  const cryptoV2Mod = await import('../../src/crypto/teleport-crypto-v2');
  const exporterMod = await import('../export-catalog-snapshot');
  const adminOpsMod = await import('../admin-ops');

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-k4-test-'));
  try {
    // 25.1: 0-Worker-R2 Snapshot Exporter (HKDF obfuscated paths, Ed25519 manifest signature, chunk-first atomic upload order)
    const vaultDir = path.join(tmpBase, 'vault');
    const outDir = path.join(tmpBase, 'r2-out');
    fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });

    const appKey32 = cryptoMod.randomBytes(32);
    const adminKp = cryptoMod.generateEd25519Keypair();
    fs.writeFileSync(path.join(vaultDir, 'live_app_key.key'), `${cryptoV2Mod.bytesToBase64Url(appKey32)}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(vaultDir, 'admin_ed25519_private.key'), `${cryptoV2Mod.bytesToBase64Url(adminKp.privateKeyBytes)}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(vaultDir, 'admin_ed25519_public.key'), `${adminKp.publicKeyB64u}\n`, { mode: 0o600 });

    const ndjsonPath = path.join(tmpBase, 'catalog.ndjson');
    const sampleItems = Array.from({ length: 260 }, (_, idx) => ({
      tmdb_id: 500 + idx,
      media_type: idx % 5 === 0 ? 'tv' : 'movie',
      title: `K4 Test Title ${idx + 1}`,
      year: 2000 + (idx % 25),
      genres: [18],
    }));
    fs.writeFileSync(ndjsonPath, sampleItems.map((it) => JSON.stringify(it)).join('\n') + '\n', 'utf8');

    const expRes = await exporterMod.exportCatalogSnapshotR2({
      inputPath: ndjsonPath,
      outDir,
      appKeyFile: path.join(vaultDir, 'live_app_key.key'),
      adminKeyFile: path.join(vaultDir, 'admin_ed25519_private.key'),
      keyVersion: 3,
      snapshotRevisionId: 777,
      dbEpochId: 'ep_k4_test',
      itemsPerPart: 250, // Force 2 chunks (250 + 10 items) to verify multi-chunk ordering
      target: 'r2',
    });

    assert.strictEqual(expRes.target, 'r2');
    assert.strictEqual(expRes.manifest.snapshot_rev, 777);
    assert.strictEqual(expRes.manifest.key_version, 3);
    assert.strictEqual(expRes.manifest.chunks.length, 2, '260 items with itemsPerPart=250 must yield 2 chunks');
    assert.strictEqual(expRes.manifest.total_items, 260);

    const expectedPaths = await cryptoV2Mod.deriveR2SnapshotPaths(appKey32, 777);
    assert.strictEqual(expRes.r2Paths.manifestPath, expectedPaths.manifestPath, 'Manifest path must match HKDF deriveR2SnapshotPaths');
    assert.strictEqual(expRes.r2Paths.chunkPrefix, expectedPaths.chunkPrefix, 'Chunk prefix must match HKDF deriveR2SnapshotPaths');
    assert.strictEqual(expRes.manifest.chunk_prefix, expectedPaths.chunkPrefix);

    const sigOk = cryptoV2Mod.verifyR2SnapshotManifest(expRes.manifest, adminKp.publicKeyB64u);
    assert.strictEqual(sigOk, true, 'Exported R2 manifest Ed25519 signature must verify cleanly');
    const tamperedManifest = { ...expRes.manifest, snapshot_rev: 778 };
    assert.strictEqual(
      cryptoV2Mod.verifyR2SnapshotManifest(tamperedManifest, adminKp.publicKeyB64u),
      false,
      'Tampered R2 manifest must fail Ed25519 verification'
    );

    const uploadPhases: string[] = [];
    const upRes = exporterMod.uploadSnapshotDirToWranglerR2(
      outDir,
      expRes.manifest,
      expRes.r2Paths,
      'teleport-snapshots',
      {
        dryRun: true,
        onProgress: (ev) => uploadPhases.push(`${ev.phase}:${ev.current}/${ev.total}`),
      }
    );
    assert.strictEqual(upRes.uploadedChunks.length, 2);
    assert.strictEqual(upRes.manifestPath, expectedPaths.manifestPath);
    assert.strictEqual(upRes.manifestUploaded, true);
    assert.deepStrictEqual(
      uploadPhases,
      ['upload_chunk:1/2', 'upload_chunk:2/2', 'upload_manifest:2/2'],
      'Atomic R2 upload must upload ALL chunks before publishing tp-snap-manifest.json'
    );
    assert.throws(
      () => exporterMod.validateR2BucketName('bad/bucket;rm -rf'),
      /INVALID_R2_BUCKET_NAME/,
      'Bucket name validator must reject shell/path injection characters'
    );

    // 25.2: Independent X25519 Admin Escrow Keypair (Ed25519 != X25519 separation, 0600 permissions)
    const escrow1 = adminOpsMod.ensureAdminEscrowKeypair(vaultDir);
    assert.strictEqual(escrow1.created, true);
    assert.notStrictEqual(escrow1.publicKeyB64u, adminKp.publicKeyB64u, 'Admin Escrow X25519 key must be separate from Admin Ed25519 key');
    const privMode = fs.statSync(escrow1.privateKeyFile).mode & 0o777;
    assert.strictEqual(privMode, 0o600, 'admin_escrow_x25519_private.key must have 0600 permissions');
    const escrow2 = adminOpsMod.ensureAdminEscrowKeypair(vaultDir);
    assert.strictEqual(escrow2.created, false);
    assert.strictEqual(escrow2.publicKeyB64u, escrow1.publicKeyB64u);

    // 25.3: K2 TP_ENC_BIND verification & Live-Pairing Welcome Envelope round-trip (matches teleport-keyring.ts)
    const devEdKp = cryptoMod.generateEd25519Keypair();
    const devXKp = cryptoMod.generateX25519Keypair();
    const devId = 'dev_k4_tv_01';
    const k2BindMsg = cryptoV2Mod.utf8ToBytes(`TP_ENC_BIND\n${devId}\n${devXKp.publicKeyB64u}\n${devEdKp.publicKeyB64u}`);
    const k2BindSig = cryptoV2Mod.bytesToBase64Url(cryptoV2Mod.ed25519SignRaw(devEdKp.privateKeyBytes, k2BindMsg));
    assert.strictEqual(
      adminOpsMod.verifyK2DeviceEncKeyBindSig({
        deviceId: devId,
        devicePubKeyB64u: devEdKp.publicKeyB64u,
        encPubKeyB64u: devXKp.publicKeyB64u,
        encKeySigB64u: k2BindSig,
      }),
      true,
      'verifyK2DeviceEncKeyBindSig must accept valid K2 3-part signature'
    );
    assert.strictEqual(
      adminOpsMod.verifyK2DeviceEncKeyBindSig({
        deviceId: 'dev_tampered',
        devicePubKeyB64u: devEdKp.publicKeyB64u,
        encPubKeyB64u: devXKp.publicKeyB64u,
        encKeySigB64u: k2BindSig,
      }),
      false,
      'verifyK2DeviceEncKeyBindSig must reject device_id mismatch'
    );

    const welcomePayload: import('../../src/crypto/teleport-crypto-v2').WelcomeEnvelopePayloadV1 = {
      schema: 1,
      role: 'vip',
      device_tier: 'leaf',
      admin_ed25519_pubkey: adminKp.publicKeyB64u,
      admin_escrow_x25519_pubkey: escrow1.publicKeyB64u,
      active_app_key_version: 1,
      app_keys: { '1': cryptoV2Mod.bytesToBase64Url(appKey32) },
      user_key_b64u: cryptoV2Mod.bytesToBase64Url(cryptoMod.randomBytes(32)),
      r2_snapshot_public_url: 'https://pub-k4test.r2.dev',
    };
    const sealedLive = await adminOpsMod.sealLivePairingWelcomeEnvelope({
      payload: welcomePayload,
      recipientEncPubB64u: devXKp.publicKeyB64u,
      ticketCode: '482913',
      deviceId: devId,
    });
    const rawSealed = cryptoV2Mod.base64UrlToBytes(sealedLive);
    assert.strictEqual(rawSealed[0], 0x02, 'Sealed live-pairing envelope must start with version byte 0x02');
    const ephPub = rawSealed.subarray(1, 33);
    const salt16 = rawSealed.subarray(33, 49);
    const nonce12 = rawSealed.subarray(49, 61);
    const kcommit16 = rawSealed.subarray(61, 77);
    const ctWithTag = rawSealed.subarray(77);
    const shared = cryptoV2Mod.computeX25519SharedSecretStrict(devXKp.privateKeyBytes, ephPub);
    const info = `teleport:v1:live-welcome:482913:${devId}`;
    const derived = await cryptoV2Mod.hkdfSha256(shared, salt16, cryptoV2Mod.utf8ToBytes(info), 48);
    assert.deepStrictEqual(Array.from(derived.subarray(32, 48)), Array.from(kcommit16), 'KCOMMIT16 must match');
    const ptPadded = await cryptoV2Mod.decryptGcmV2Raw(derived.slice(0, 32), nonce12, info, ctWithTag);
    const decodedWelcome = JSON.parse(
      new TextDecoder().decode(cryptoV2Mod.unpackBucketPaddedDeflate(ptPadded, cryptoV2Mod.BUCKET_SIZE_CATALOG, 65536))
    );
    assert.strictEqual(decodedWelcome.role, 'vip');
    assert.strictEqual(decodedWelcome.r2_snapshot_public_url, 'https://pub-k4test.r2.dev');
    assert.strictEqual(decodedWelcome.app_keys['1'], cryptoV2Mod.bytesToBase64Url(appKey32));

    // 25.4: Printable VIP Club Card HTML (85.6 × 54 mm, pure-TS vector SVG QR, strict HTML XSS escaping)
    const clubHtml = adminOpsMod.renderPrintableClubCardHtml({
      card_id: 'cc_k4_test0001',
      fallback_card_id: 'cc_k4_test0001_fb',
      name: 'Oma <script>alert("xss")</script>',
      user_hash: 'u_k4_oma',
      device_tier: 'leaf',
      status: 'active',
      worker_origin: 'https://kino.example.org',
      qr_fragment_url: 'https://kino.example.org/#card=cc_k4_test0001.secretPayloadExample',
      payload_string: 'card=cc_k4_test0001.secretPayloadExample',
      fallback_code16: 'ABCD-2345-6789-EFGH',
      fallback_payload_string: 'inv=cc_k4_test0001_fb.ABCD23456789EFGH',
      created_at_ms: Date.now(),
    });
    assert.ok(clubHtml.includes('85.6mm') && clubHtml.includes('54mm'), 'Club card HTML must render credit-card 85.6mm x 54mm layout');
    assert.ok(clubHtml.includes('<svg ') && clubHtml.includes('shape-rendering="crispEdges"'), 'Club card HTML must embed pure-TS vector SVG QR');
    assert.ok(clubHtml.includes('ABCD-2345-6789-EFGH'), 'Club card HTML must show 16-char fallback code');
    assert.ok(!clubHtml.includes('<script>alert("xss")</script>'), 'Club card HTML must strictly escape XSS in holder name');
    assert.ok(clubHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), 'Escaped holder name must be present');

    // 25.5: Static Audit of Setup Studio Flatpak (R2 Snapshot, VIP Key Cockpit, GLib escaping, no-secret-log)
    const studioSrc = readSetupStudioSource();
    for (const token of [
      'Paket packen & hochladen',
      'R2-Paket aktiv · Stand #',
      'Standard: Server-Speicher',
      'Neue Einladung erstellen',
      'Für WhatsApp / SMS / Browser kopieren',
      'Für Telegram kopieren',
      'Einladung sofort abbrechen',
      'Symbole stimmen — Gerät freigeben',
      'Älteres Gerät gleichzeitig abmelden',
      'Merkliste & ‚Weiter schauen‘ wiederherstellen',
      'TelePort Clubkarte für ',
      'Karte sperren',
      'rotate-keyring-epoch',
      '★ VIP',
      'GLib.markup_escape_text',
      'log_output=False',
      'r2_snapshot_bucket',
      'r2_snapshot_public_url',
    ]) {
      assert.ok(studioSrc.includes(token), `Setup Studio Flatpak must include K4 element: ${token}`);
    }
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  console.log('✓ Item 25: K4 0-Worker-R2 Snapshot Exporter, Admin Escrow, Live-Pairing Seal, Printable VIP Club Card & Setup Studio Cockpit verified');
}


export async function testItem26K6ChaosRecoveryCrossLangAndSecurityAudit(): Promise<void> {
  // 26.1: Live Cross-Language Parity TS <-> Kotlin (32 SAS symbols, Vector G, Vector J, R2 paths & Ed25519 manifest sig)
  const ktCryptoSrc = fs.readFileSync(
    path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TeleportCryptoV2.kt'),
    'utf8'
  );
  const ktCryptoTestSrc = fs.readFileSync(
    path.join(process.cwd(), 'android-app/app/src/test/java/com/teleport/app/TeleportCryptoV2Test.kt'),
    'utf8'
  );
  const ktCatalogDbSrc = fs.readFileSync(
    path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt'),
    'utf8'
  );

  assert.equal(VISUAL_SAS_SYMBOLS_32.length, 32, 'TS VISUAL_SAS_SYMBOLS_32 must contain exactly 32 symbols');
  for (const entry of VISUAL_SAS_SYMBOLS_32) {
    const wordDe = entry.label.replace(entry.emoji, '').trim();
    assert.ok(
      ktCryptoSrc.includes(`"${entry.emoji}"`) && ktCryptoSrc.includes(`"${wordDe}"`),
      `Kotlin TeleportCryptoV2.kt must match TS SAS symbol: ${entry.emoji} / ${wordDe}`
    );
  }
  for (const domainLabel of [
    'TP_WELCOME_ENC_V1',
    'TP_WELCOME_CLAIM_V1',
    'TP_WELCOME_AAD_V1',
    'TP_CLUBCARD_ENC_V1',
    'TP_CLUBCARD_CLAIM_V1',
    'TP_R2_SNAP_V1',
  ]) {
    assert.ok(ktCryptoSrc.includes(domainLabel), `Kotlin TeleportCryptoV2.kt missing domain label: ${domainLabel}`);
  }

  // Live TS computation of Golden Vectors G, J, and R2 Manifest -> assert exact match in Kotlin TeleportCryptoV2Test.kt
  const sas1 = await deriveVisualSas3('TELEPORT_SAS_K1_TEST');
  assert.equal(sas1.display, '⭐ Stern · 🚀 Rakete · 🚂 Zug');
  assert.ok(ktCryptoTestSrc.includes(sas1.display), 'Kotlin test must pin exact Vector G display 1');
  const sas2 = await deriveVisualSas3(hexToBytes('000102030405060708090a0b0c0d0e0f'));
  assert.equal(sas2.display, '🎁 Geschenk · 🌻 Blume · 🌲 Baum');
  assert.ok(ktCryptoTestSrc.includes(sas2.display), 'Kotlin test must pin exact Vector G display 2');

  const secret32 = hexToBytes('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f');
  const parsed256 = parseClubCardPayloadV1(`TPCARD1:cc_k1_vector_01.${bytesToBase64Url(secret32)}`);
  assert.equal(parsed256.mode, 'secret256');
  const card256Mat = await deriveClubCardKeysV1({
    cardId: parsed256.cardId,
    mode: 'secret256',
    secret32: parsed256.secret32!,
  });
  const card256EncHex = Buffer.from(card256Mat.encKey).toString('hex');
  assert.ok(ktCryptoTestSrc.includes(card256EncHex), 'Kotlin Vector J 256-bit encKey must match live TS');
  assert.ok(ktCryptoTestSrc.includes(card256Mat.claimTokenHashB64u), 'Kotlin Vector J 256-bit claimTokenHash must match live TS');

  const parsed16 = parseClubCardPayloadV1('https://kino.example.com/app#card=TPCARD1:cc_k1_vector_02.04HM-ASW9-NF6Y-Y093');
  assert.equal(parsed16.mode, 'code16');
  const card16Mat = await deriveClubCardKeysV1({
    cardId: parsed16.cardId,
    mode: 'code16',
    code16: parsed16.code16Normalized!,
  });
  const card16EncHex = Buffer.from(card16Mat.encKey).toString('hex');
  assert.ok(ktCryptoTestSrc.includes(card16EncHex), 'Kotlin Vector J 16-char encKey must match live TS');
  assert.ok(ktCryptoTestSrc.includes(card16Mat.claimTokenHashB64u), 'Kotlin Vector J 16-char claimTokenHash must match live TS');

  const appKeyV1 = new Uint8Array(32).map((_, i) => (i + 71) & 0xff);
  const adminSeed = new Uint8Array(32).map((_, i) => (i + 31) & 0xff);
  const adminPub = bytesToBase64Url(deriveEd25519PublicKeyRaw(adminSeed));
  const r2Paths = await deriveR2SnapshotPaths(appKeyV1, 42);
  assert.ok(ktCryptoTestSrc.includes(r2Paths.manifestPath), 'Kotlin R2 manifestPath must match live TS');
  assert.ok(ktCryptoTestSrc.includes(r2Paths.chunkPrefix), 'Kotlin R2 chunkPrefix must match live TS');
  const chunkSha = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode('chunk-data'))));
  const signedR2 = signR2SnapshotManifest(
    {
      snapshot_rev: 42,
      key_version: 1,
      chunk_prefix: r2Paths.chunkPrefix,
      db_epoch_id: 'ep_r2_test',
      total_items: 1200,
      created_at_ms: 1730000000000,
      chunks: [{ file: 'tp-snap-0001.bin', sha256_b64u: chunkSha, bytes: 4096, count: 1200 }],
    },
    adminSeed
  );
  assert.equal(verifyR2SnapshotManifest(signedR2, adminPub), true);
  assert.ok(ktCryptoTestSrc.includes(signedR2.admin_sig_b64u), 'Kotlin R2 Ed25519 manifest signature must match live TS');

  // Verify Kotlin & TS both support multi-version R2 manifest probing (v1 R2 snapshot + v2 rotated keyring)
  assert.ok(
    ktCatalogDbSrc.includes('candidateVersions') && ktCatalogDbSrc.includes('.take(5)'),
    'Kotlin TeleportLocalCatalogDb.kt must probe candidate keyring versions for v1 R2 + v2 keyring coexistence'
  );

  // 26.2: Live Runtime Test of 2-Vault Self-Healing in TelePortClientKeyring (empty local storage + CloudStorage partB + D1 partA)
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  try {
    const healUserHash = 'u_k6_selfheal_01';
    const healKeyV1 = new Uint8Array(32).map((_, i) => ((0x19 + i * 5) & 0xff) || 3);
    const healKeyV2 = new Uint8Array(32).map((_, i) => ((0x2a + i * 7) & 0xff) || 4);
    const healUserKey = new Uint8Array(32).map((_, i) => ((0x3b + i * 9) & 0xff) || 5);
    const healEscrowKp = generateAdminEscrowX25519KeyPair();
    const healSplit = splitRecoverySecret2of2();
    const sealedRec = await sealRecoveryVaultV1({
      recoverySecret32: healSplit.secret,
      userHash: healUserHash,
      vaultVersion: 1,
      payload: {
        schema: 1,
        app_keys: {
          '1': bytesToBase64Url(healKeyV1),
          '2': bytesToBase64Url(healKeyV2),
        },
        active_app_key_version: 2,
        user_key_b64u: bytesToBase64Url(healUserKey),
        admin_ed25519_pubkey: adminPub,
        admin_escrow_x25519_pubkey: healEscrowKp.publicKeyB64u,
        created_at: Date.now(),
      },
    });

    const cloudStore = new Map<string, string>([[TP_TG_RECOVERY_PART_B_SLOT, healSplit.partBB64u]]);
    const dispatchedEvents: string[] = [];
    (globalThis as Record<string, unknown>).window = {
      location: { origin: 'https://kino.example.org', hash: '', pathname: '/app', search: '' },
      dispatchEvent: (ev: { type?: string }) => {
        if (ev?.type) dispatchedEvents.push(ev.type);
        return true;
      },
      Telegram: {
        WebApp: {
          CloudStorage: {
            getItem: (key: string, cb: (err: unknown, val?: string) => void) => cb(null, cloudStore.get(key) || ''),
            setItem: (key: string, val: string, cb?: (err: unknown, stored?: boolean) => void) => {
              cloudStore.set(key, val);
              cb?.(null, true);
            },
            removeItem: (key: string, cb?: (err: unknown, removed?: boolean) => void) => {
              cloudStore.delete(key);
              cb?.(null, true);
            },
          },
        },
      },
    };

    const freshKeyring = new TelePortClientKeyring();
    await freshKeyring.init();
    assert.equal(freshKeyring.hasLiveAppKey(), false, 'Fresh wiped keyring must start with 0 app keys');

    (freshKeyring as unknown as { fetchWithKeyringAuth: (url: string, init?: RequestInit) => Promise<Response> }).fetchWithKeyringAuth =
      async (url: string) => {
        if (url === '/api/v1/recovery/part-a') {
          return new Response(
            JSON.stringify({
              ok: true,
              user_hash: healUserHash,
              part_a_b64u: healSplit.partAB64u,
              vault_envelope_b64u: sealedRec.envelopeB64u,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      };

    const healRes = await freshKeyring.tryAutoHealFromTelegramTwoVault(true);
    assert.ok(healRes && healRes.ok, '2-Vault Self-Healing must automatically restore VIP access');
    assert.equal(healRes.source, 'recovery_2vault');
    assert.equal(healRes.is_vip, true);
    assert.equal(healRes.highestKeyVersion, 2);
    assert.equal(freshKeyring.hasLiveAppKey(), true);
    const restoredMap = freshKeyring.getKeyringMap();
    assert.ok(restoredMap && restoredMap.hasVersion(1) && restoredMap.hasVersion(2), 'Restored keyring must hold both v1 and v2');
    assert.equal(restoredMap.activeVersion, 2);
    assert.deepEqual(Array.from(restoredMap.getKey(1)), Array.from(healKeyV1));
    assert.deepEqual(Array.from(restoredMap.getKey(2)), Array.from(healKeyV2));
    assert.ok(dispatchedEvents.includes('tp:v1-recovery-auto-healed'), 'Must emit tp:v1-recovery-auto-healed event');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    globalThis.fetch = prevFetch;
  }

  // 26.3: K2–K5 Security Audit (Zero innerHTML in K3 Web/TMA, Zero #inv= in fetch/logs, WeakMap D1 init, Zero Android Log.d leaks)
  const noInnerHtmlFiles = [
    'src/crypto/teleport-keyring.ts',
    'src/crypto/keyring/types-and-parsers.ts',
    'src/crypto/keyring/storage-and-recovery.ts',
    'src/catalog/teleport-catalog-sync.ts',
    'src/catalog/sync/types-and-helpers.ts',
    'src/catalog/sync/idb-storage.ts',
    'src/mtproto/vault/types-and-errors.ts',
    ...listWorkerModuleGroupFiles('08c-1').map((p) => path.relative(process.cwd(), p)),
    'worker-modules/08c-3-tma-js-vault-auth-profiles.js',
    'worker-modules/08c-4-tma-js-account-2fa-pairing.js',
  ];
  for (const rel of noInnerHtmlFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.ok(
      !/\.(innerHTML|outerHTML)\b|\binsertAdjacentHTML\b|\bdocument\.write\b/.test(src),
      `Security Audit failed: Forbidden raw HTML sink found in ${rel}`
    );
    assert.ok(
      !/console\.(log|info|debug|warn|error)\([^)]*(#inv=|#card=|claim_token|user_psk|live_app_key)/i.test(src),
      `Security Audit failed: Potential secret/fragment console log in ${rel}`
    );
  }

  const k5AndroidFiles = [
    'android-app/app/src/main/java/com/teleport/app/TeleportCryptoV2.kt',
    'android-app/app/src/main/java/com/teleport/app/TeleportKeystoreVault.kt',
    'android-app/app/src/main/java/com/teleport/app/TeleportAuthClient.kt',
    'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt',
    'android-app/app/src/main/java/com/teleport/app/MainActivityOnboardingAndSetup.kt',
  ];
  for (const rel of k5AndroidFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.ok(
      !/android\.util\.Log\.(d|v|i|w|e)\([^)]*(#inv=|#card=|app_key|user_psk|user_key|claim_token)/i.test(src),
      `Android Security Audit failed: Potential secret log in ${rel}`
    );
  }

  const d1DbSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/04-d1-database.js'), 'utf8');
  assert.ok(d1DbSrc.includes('new WeakMap()'), '04-d1-database.js must retain WeakMap schema init cache');

  // Leaf-device pairing isolation, symmetric Web->Device BYO transfer, TPR1 BYO sync,
  // account-switch user-state cursor reset, and Android #c=&p= deep-link intent handling
  const keyringSrc = readKeyringSource();
  assert.ok(
    !keyringSrc.includes('ensurePrimaryUserAndDevicePsk('),
    'teleport-keyring.ts must not contain ensurePrimaryUserAndDevicePsk (Leaf devices must never fabricate userPsk)'
  );
  assert.ok(
    keyringSrc.includes('USER_PSK_REQUIRED_FOR_PRIMARY_PAIRING_COMMIT'),
    'teleport-keyring.ts must reject Leaf-device pairing lookup/commit with USER_PSK_REQUIRED_FOR_PRIMARY_PAIRING_COMMIT'
  );
  assert.ok(
    keyringSrc.includes('includeByoTgApiCredentials') && keyringSrc.includes('wrapByoTgApiEnvelopeV2'),
    'teleport-keyring.ts must support symmetric E2EE BYO-API transfer on Web->Device pairing commit'
  );

  const catalogSyncSrc = readCatalogSyncSource();
  assert.ok(
    catalogSyncSrc.includes('clearUserStateOnly') && catalogSyncSrc.includes("'user_state_user_hash'"),
    'teleport-catalog-sync.ts must isolate user_state_user_hash and clear stale watch_progress/watchlist on account switch'
  );

  const adminToolsSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08j-3-tma-js-admin-history-tools.js'), 'utf8');
  assert.ok(
    adminToolsSrc.includes('isLeafWebDevice') && adminToolsSrc.includes('tpV1ApproveByoTransferChk') && adminToolsSrc.includes('openNativeApprovePairingDialogWithLink'),
    '08j-3 must enforce Leaf-device UI guard, BYO transfer checkbox, and Android native #c=&p= bridge routing'
  );

  const mainActivitySrc = fs.readFileSync(path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/MainActivity.kt'), 'utf8');
  assert.ok(
    mainActivitySrc.includes('maybeHandleIncomingPairingQrIntent') && mainActivitySrc.includes('openNativeApprovePairingDialogWithLink'),
    'MainActivity.kt must handle incoming #c=&p= QR intents (stripping ?p= and intent.data) and expose openNativeApprovePairingDialogWithLink'
  );

  // No-PSK post-login Setup-Studio 6-digit Live-Pairing across Worker, Keyring, Web, Flatpak & Android
  const k2WorkerSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/09-3-teleport-k2-vip-keys.js'), 'utf8');
  assert.ok(
    k2WorkerSrc.includes('authenticatedUserHash') &&
      k2WorkerSrc.includes('target_user_hash: authenticatedUserHash || null') &&
      k2WorkerSrc.includes("SELECT role, status FROM allowed_users WHERE user_hash = ?1"),
    '09-3-teleport-k2-vip-keys.js must bind verified target_user_hash on /live-pairing/open and preserve admin role & check user status on /live-pairing/poll'
  );
  assert.ok(
    keyringSrc.includes("openHeaders['Authorization'] = `Bearer ${this.sessionToken}`") &&
      keyringSrc.includes('this.clearExplicitLogoutState();'),
    'teleport-keyring.ts must send optional Bearer session token on openLivePairingTicket and clear explicit logout on welcome envelope apply'
  );
  const onboardJsSrc = readWorkerModuleGroup('08c-1');
  assert.ok(
    onboardJsSrc.includes('startDeviceOnboardingSetupStudioLiveClient') &&
      onboardJsSrc.includes('renderSetupStudioLivePanelHtml') &&
      onboardJsSrc.includes('pullUserStateOnce(true)'),
    '08c-1 must expose 6-digit Setup-Studio Live-Pairing after PC login and pull user state immediately on unlock'
  );
  const flatpakSrc = readSetupStudioSource();
  assert.ok(
    flatpakSrc.includes('vip_live_trusted_chk') &&
      flatpakSrc.includes('ticket_target_uh') &&
      flatpakSrc.includes('ESCROW_NOT_FOUND'),
    'teleport_setup_studio.py must pre-select logged-in target_user_hash, offer trusted PSK toggle for non-TV devices, and surface real approve errors'
  );
  const androidOnboardSrc = fs.readFileSync(
    path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/MainActivityOnboardingAndSetup.kt'),
    'utf8'
  );
  assert.ok(
    androidOnboardSrc.includes('6-stelligen Live-Code (Setup Studio)'),
    'MainActivityOnboardingAndSetup.kt must offer 6-digit Setup-Studio Live-Pairing on Android smartphones without PSK'
  );
  const androidAuthSrc = fs.readFileSync(
    path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app/TeleportAuthClient.kt'),
    'utf8'
  );
  assert.ok(
    androidAuthSrc.includes('existingSessionToken'),
    'TeleportAuthClient.kt must send optional Bearer session token in openLivePairingTicket'
  );

  console.log('✓ Item 26: K6 Cross-Language TS↔Kotlin Parity, Live 2-Vault Self-Healing & K2–K5 Security Audit verified');
}


export async function testItem27Paket4ClientKeyringSyncVaultAndSwHardening(): Promise<void> {
  const origFetch = globalThis.fetch;
  const origLocalStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
  const origSessionStorage = (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage;

  const makeMemoryStorage = (): Storage => {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear() {
        map.clear();
      },
      getItem(k: string) {
        return map.has(k) ? map.get(k)! : null;
      },
      key(i: number) {
        return Array.from(map.keys())[i] ?? null;
      },
      removeItem(k: string) {
        map.delete(k);
      },
      setItem(k: string, v: string) {
        map.set(k, String(v));
      },
    };
  };

  try {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
    (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = makeMemoryStorage();

    // 1. redeemGuestPass: auto-rotates device_id once on 403 DEVICE_REVOKED, succeeds on retry;
    //    NEVER rotates on 403 GUEST_PASS_OWNER_REVOKED.
    {
      const kr = new TelePortClientKeyring();
      await kr.init();
      const seenDeviceIds: string[] = [];
      const guestKeyBytes = webcrypto.getRandomValues(new Uint8Array(32));
      const guestKeyB64u = bytesToBase64Url(guestKeyBytes);
      let callCount = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/auth/guest-pass') {
          const parsed = JSON.parse(String(init?.body || '{}')) as { device_id?: string };
          seenDeviceIds.push(String(parsed.device_id || ''));
          callCount++;
          if (callCount === 1) {
            return new Response(
              JSON.stringify({ ok: false, error: 'DEVICE_REVOKED', device_revoked: true }),
              { status: 403, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              pass_id: 'gp_test_1',
              session_token: 'tp1s.guest_payload.sig',
              is_guest: true,
              label: 'Test-Gast',
              expires_at: Date.now() + 3600_000,
              wrapped_readonly_app_key_b64u: guestKeyB64u,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const gpRes = await kr.redeemGuestPass('tpgp_0123456789abcdef0123456789abcdef');
      assert.equal(gpRes.ok, true, 'redeemGuestPass must auto-rotate revoked device_id and succeed on retry');
      assert.equal(seenDeviceIds.length, 2, 'redeemGuestPass must retry exactly once after rotating device_id');
      assert.notEqual(seenDeviceIds[0], seenDeviceIds[1], 'Rotated device_id must differ from revoked device_id');
      assert.equal(kr.hasLiveAppKey(1), true, 'Guest-Pass liveAppKey v1 must be loaded');

      // 2. bootstrapAndAuthenticate preserves persisted Guest-Pass session across reload (no pairing blocker)
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/health') {
          return new Response(JSON.stringify({ ok: true, server_time_ms: Date.now() }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/vault/config') {
          return new Response(
            JSON.stringify({ ok: true, db_epoch_id: 'epoch_gp_1', current_key_version: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const bootRes = await kr.bootstrapAndAuthenticate();
      assert.equal(bootRes.ok, true, 'Persisted Guest-Pass session must stay authenticated on reload');
      assert.equal(bootRes.mode, 'standalone_apk');

      // Verify GUEST_PASS_OWNER_REVOKED does NOT rotate device_id
      const ownerRevokedIds: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/auth/guest-pass') {
          const parsed = JSON.parse(String(init?.body || '{}')) as { device_id?: string };
          ownerRevokedIds.push(String(parsed.device_id || ''));
          return new Response(
            JSON.stringify({ ok: false, error: 'GUEST_PASS_OWNER_REVOKED' }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;

      const ownerFail = await kr.redeemGuestPass('tpgp_fedcba9876543210fedcba9876543210');
      assert.equal(ownerFail.ok, false);
      assert.equal(ownerFail.errorCode, 'GUEST_PASS_OWNER_REVOKED');
      assert.equal(ownerRevokedIds.length, 1, 'GUEST_PASS_OWNER_REVOKED must not trigger device rotation retry');
    }

    // 3. authenticateStandaloneChallengeResponse wipes local keys/session via handleDeviceRevoked on 403 DEVICE_REVOKED
    {
      const kr = new TelePortClientKeyring();
      await kr.init();
      (kr as unknown as { liveAppKeys: Map<number, Uint8Array>; deviceRegisteredOnServer: boolean | null }).liveAppKeys.set(
        1,
        webcrypto.getRandomValues(new Uint8Array(32))
      );
      (kr as unknown as { deviceRegisteredOnServer: boolean | null }).deviceRegisteredOnServer = true;
      (kr as unknown as { setSessionToken: (t: string) => void }).setSessionToken('tp1s.active_tok.sig');

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/v1/auth/apk/challenge') {
          return new Response(
            JSON.stringify({ ok: false, error: 'DEVICE_REVOKED', device_revoked: true }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 403 });
      }) as typeof fetch;

      const ok = await kr.authenticateStandaloneChallengeResponse({ force: true });
      assert.equal(ok, false);
      assert.equal(kr.isDeviceRevoked(), true, '403 DEVICE_REVOKED on /auth/apk/challenge must trigger handleDeviceRevoked');
      assert.equal(kr.hasLiveAppKey(1), false, 'handleDeviceRevoked must wipe cached liveAppKeys');
      assert.equal(kr.getSessionToken(), '', 'handleDeviceRevoked must wipe sessionToken');
    }

    // 3b. Crypto & Keyring 6-Fix Hardening Regressions
    {
      // Fix 3: verifyDeviceEncKeyBind rejects Ed25519==X25519 key reuse & all-zero X25519 key (no ed25519Verify fallback)
      const bindEd = generateEd25519Keypair();
      const bindX = generateX25519Keypair();
      const validBindSig = signDeviceEncKeyBind(bindEd.privateKeyBytes, 'dev_bind_ok_1', bindX.publicKeyB64u);
      assert.equal(
        verifyDeviceEncKeyBind(bindEd.publicKeyB64u, 'dev_bind_ok_1', bindX.publicKeyB64u, validBindSig),
        true,
        'verifyDeviceEncKeyBind must accept valid separate Ed25519/X25519 binding'
      );
      const reusedKeySig = signDeviceEncKeyBind(bindEd.privateKeyBytes, 'dev_bind_reuse_1', bindEd.publicKeyB64u);
      assert.equal(
        verifyDeviceEncKeyBind(bindEd.publicKeyB64u, 'dev_bind_reuse_1', bindEd.publicKeyB64u, reusedKeySig),
        false,
        'verifyDeviceEncKeyBind must reject Ed25519==X25519 key reuse without ed25519Verify fallback'
      );
      const zeroXPubB64u = bytesToBase64Url(new Uint8Array(32));
      const zeroXSig = signDeviceEncKeyBind(bindEd.privateKeyBytes, 'dev_bind_zero_1', zeroXPubB64u);
      assert.equal(
        verifyDeviceEncKeyBind(bindEd.publicKeyB64u, 'dev_bind_zero_1', zeroXPubB64u, zeroXSig),
        false,
        'verifyDeviceEncKeyBind must reject all-zero X25519 public key without ed25519Verify fallback'
      );

      // Fix 1 & 6: Account-switch isolation (before redeemGuestPass & on leaf downgrade) + isAllZeroBytes rejections
      const krIso = new TelePortClientKeyring();
      await krIso.init();
      const adminEd = generateEd25519Keypair();
      const escrowKp = generateAdminEscrowX25519KeyPair();
      const acctAKey = webcrypto.getRandomValues(new Uint8Array(32));
      const acctAUserKey = webcrypto.getRandomValues(new Uint8Array(32));
      const acctAPsk = webcrypto.getRandomValues(new Uint8Array(32));
      await (
        krIso as unknown as {
          applyWelcomeEnvelopePayloadV1: (p: Record<string, unknown>) => Promise<unknown>;
        }
      ).applyWelcomeEnvelopePayloadV1({
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'trusted',
          app_keys: { '5': bytesToBase64Url(acctAKey) },
          active_app_key_version: 5,
          user_key_b64u: bytesToBase64Url(acctAUserKey),
          user_psk_b64u: bytesToBase64Url(acctAPsk),
          admin_ed25519_pubkey: adminEd.publicKeyB64u,
          admin_escrow_x25519_pubkey: escrowKp.publicKeyB64u,
          r2_snapshot_public_url: 'https://acct-a.r2.dev',
        },
        userHash: 'u_iso_acct_a',
        sessionToken: 'tp1s.acct_a.sig',
        source: 'welcome',
      });
      (krIso as unknown as { meta: { role: string; db_epoch_id: string } }).meta.role = 'admin';
      (krIso as unknown as { meta: { db_epoch_id: string } }).meta.db_epoch_id = 'ep_acct_a';
      assert.ok((krIso as unknown as { devicePsk: Uint8Array | null }).devicePsk, 'Trusted account must have devicePsk');

      // Downgrade same account to leaf -> must delete both userPsk and devicePsk
      await (
        krIso as unknown as {
          applyWelcomeEnvelopePayloadV1: (p: Record<string, unknown>) => Promise<unknown>;
        }
      ).applyWelcomeEnvelopePayloadV1({
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'leaf',
          app_keys: { '5': bytesToBase64Url(acctAKey) },
          active_app_key_version: 5,
          user_key_b64u: bytesToBase64Url(acctAUserKey),
          admin_ed25519_pubkey: adminEd.publicKeyB64u,
        },
        userHash: 'u_iso_acct_a',
        sessionToken: 'tp1s.acct_a_leaf.sig',
        source: 'welcome',
      });
      assert.equal(krIso.getUserPsk(), null, 'Downgrade to leaf must wipe userPsk');
      assert.equal((krIso as unknown as { devicePsk: Uint8Array | null }).devicePsk, null, 'Downgrade to leaf must wipe devicePsk');

      // Switch to Guest Pass -> must wipe all Account A metadata & keys first
      const gpKey = webcrypto.getRandomValues(new Uint8Array(32));
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input) === '/api/auth/guest-pass') {
          return new Response(
            JSON.stringify({
              ok: true,
              pass_id: 'gp_iso_1',
              session_token: 'tp1s.guest_iso.sig',
              is_guest: true,
              label: 'Iso Guest',
              expires_at: Date.now() + 3600_000,
              wrapped_readonly_app_key_b64u: bytesToBase64Url(gpKey),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;
      const gpIsoRes = await krIso.redeemGuestPass('tpgp_iso0123456789abcdef01234567');
      assert.equal(gpIsoRes.ok, true);
      assert.equal(krIso.getMeta().user_hash, '', 'redeemGuestPass must clear prior user_hash');
      assert.equal(krIso.getMeta().role, 'member', 'redeemGuestPass must reset prior admin role');
      assert.equal(krIso.getMeta().is_vip, false, 'redeemGuestPass must reset prior is_vip');
      assert.equal(krIso.getMeta().db_epoch_id, '', 'redeemGuestPass must reset prior db_epoch_id');
      assert.equal(krIso.getMeta().r2_snapshot_public_url, undefined, 'redeemGuestPass must reset prior r2_snapshot_public_url');
      assert.equal(krIso.getMeta().admin_escrow_x25519_pubkey, undefined, 'redeemGuestPass must reset prior escrow pubkey');
      assert.equal(krIso.hasLiveAppKey(5), false, 'redeemGuestPass must wipe prior account v5 app key');
      assert.equal(krIso.hasUserPrivateKey(), false, 'redeemGuestPass must wipe prior userPrivateKey');

      // Fix 6: setMonotonicLiveAppKey & redeemGuestPass reject all-zero 32-byte keys
      assert.throws(
        () => krIso.setMonotonicLiveAppKey(1, new Uint8Array(32)),
        /All-Zero/i,
        'setMonotonicLiveAppKey must reject all-zero 32-byte key'
      );
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            pass_id: 'gp_zero',
            session_token: 'tp1s.guest_zero.sig',
            is_guest: true,
            wrapped_readonly_app_key_b64u: bytesToBase64Url(new Uint8Array(32)),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const gpZeroRes = await krIso.redeemGuestPass('tpgp_zero123456789abcdef01234567');
      assert.equal(gpZeroRes.ok, false, 'redeemGuestPass must reject all-zero 32-byte key');
      assert.equal(gpZeroRes.errorCode, 'INVALID_GUEST_PASS_KEY');

      // Fix 2 & 5: handleDeviceRevoked preserves tp_rec_b; 2-Vault sync keeps new tp_rec_b on 5xx/network error and rolls back only on 4xx
      const prevWinRec = (globalThis as Record<string, unknown>).window;
      try {
        const prevPartB = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32)));
        const cloudStore = new Map<string, string>([[TP_TG_RECOVERY_PART_B_SLOT, prevPartB]]);
        (globalThis as Record<string, unknown>).window = {
          location: { origin: 'https://kino.example.org', hash: '', pathname: '/app', search: '' },
          dispatchEvent: () => true,
          Telegram: {
            WebApp: {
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

        const krRec = new TelePortClientKeyring();
        await krRec.init();
        await (
          krRec as unknown as {
            applyWelcomeEnvelopePayloadV1: (p: Record<string, unknown>) => Promise<unknown>;
          }
        ).applyWelcomeEnvelopePayloadV1({
          payload: {
            schema: 1,
            role: 'vip',
            device_tier: 'leaf',
            app_keys: { '1': bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))) },
            active_app_key_version: 1,
            user_key_b64u: bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))),
            admin_ed25519_pubkey: adminEd.publicKeyB64u,
          },
          userHash: 'u_rec_sync_test',
          sessionToken: 'tp1s.rec.sig',
          source: 'welcome',
        });

        // 503 ambiguous error -> must NOT roll back tp_rec_b
        cloudStore.set(TP_TG_RECOVERY_PART_B_SLOT, prevPartB);
        (krRec as unknown as { fetchWithKeyringAuth: () => Promise<Response> }).fetchWithKeyringAuth = async () =>
          new Response(JSON.stringify({ ok: false, error: 'D1_UNAVAILABLE' }), { status: 503 });
        const sync503 = await krRec.syncTelegramTwoVaultRecoveryIfPossible();
        assert.equal(sync503, false);
        assert.notEqual(
          cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT),
          prevPartB,
          '2-Vault sync must NOT roll back tp_rec_b on ambiguous 5xx failure'
        );

        // 403 definitive client rejection -> MUST roll back tp_rec_b to previous share
        const before403 = cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT)!;
        (krRec as unknown as { fetchWithKeyringAuth: () => Promise<Response> }).fetchWithKeyringAuth = async () =>
          new Response(JSON.stringify({ ok: false, error: 'FORBIDDEN' }), { status: 403 });
        const sync403 = await krRec.syncTelegramTwoVaultRecoveryIfPossible();
        assert.equal(sync403, false);
        assert.equal(
          cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT),
          before403,
          '2-Vault sync must roll back tp_rec_b on definitive 4xx rejection'
        );

        // handleDeviceRevoked must NEVER delete account-wide tp_rec_b
        await krRec.handleDeviceRevoked('single_device_revoke');
        assert.equal(
          cloudStore.get(TP_TG_RECOVERY_PART_B_SLOT),
          before403,
          'handleDeviceRevoked must preserve account-wide tp_rec_b in Telegram CloudStorage'
        );
      } finally {
        if (prevWinRec === undefined) {
          delete (globalThis as Record<string, unknown>).window;
        } else {
          (globalThis as Record<string, unknown>).window = prevWinRec;
        }
      }

      // Fix 4: Leaf-0x01 isolation on android_tv + pollLivePairingTicketOnce tier mismatch rejection
      const krTv = new TelePortClientKeyring();
      await krTv.init();
      const tvDev = await krTv.ensureDeviceKeypair();
      (tvDev as { platform: string }).platform = 'android_tv';
      await assert.rejects(
        async () =>
          (
            krTv as unknown as {
              applyWelcomeEnvelopePayloadV1: (p: Record<string, unknown>) => Promise<unknown>;
            }
          ).applyWelcomeEnvelopePayloadV1({
            payload: {
              schema: 1,
              role: 'vip',
              device_tier: 'trusted',
              app_keys: { '1': bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))) },
              active_app_key_version: 1,
              user_key_b64u: bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))),
              user_psk_b64u: bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))),
              admin_ed25519_pubkey: adminEd.publicKeyB64u,
            },
            userHash: 'u_tv_leaf_guard',
            sessionToken: 'tp1s.tv.sig',
            source: 'welcome',
          }),
        (err: unknown) => (err as { code?: string })?.code === 'LEAF_NO_USER_PSK',
        'applyWelcomeEnvelopePayloadV1 must reject trusted/user_psk on android_tv with LEAF_NO_USER_PSK'
      );

      const adminOpsMod = await import('../admin-ops');
      const sealedTvTrusted = await adminOpsMod.sealLivePairingWelcomeEnvelope({
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'trusted',
          admin_ed25519_pubkey: adminEd.publicKeyB64u,
          active_app_key_version: 1,
          app_keys: { '1': bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))) },
          user_key_b64u: bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))),
          user_psk_b64u: bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(32))),
        },
        recipientEncPubB64u: tvDev.x25519_pub_b64u,
        ticketCode: '123456',
        deviceId: tvDev.device_id,
      });
      (krTv as unknown as { activeLivePairingTicket: Record<string, unknown> }).activeLivePairingTicket = {
        ticket_code: '123456',
        device_id: tvDev.device_id,
        device_tier: 'leaf',
        status: 'waiting',
      };
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            status: 'approved',
            user_hash: 'u_tv_live_1',
            device_tier: 'trusted',
            wrapped_welcome_b64u: sealedTvTrusted,
            session_token: 'tp1s.tv_live.sig',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const tvPollRes = await krTv.pollLivePairingTicketOnce('123456');
      assert.equal(tvPollRes.status, 'error');
      assert.equal(tvPollRes.errorCode, 'LEAF_NO_USER_PSK', 'pollLivePairingTicketOnce must reject trusted payload on android_tv');

      // Non-TV browser with leaf ticket receiving trusted payload -> DEVICE_TIER_MISMATCH
      (tvDev as { platform: string }).platform = 'web';
      (krTv as unknown as { activeLivePairingTicket: Record<string, unknown> }).activeLivePairingTicket = {
        ticket_code: '123456',
        device_id: tvDev.device_id,
        device_tier: 'leaf',
        status: 'waiting',
      };
      const webTierMismatchRes = await krTv.pollLivePairingTicketOnce('123456');
      assert.equal(webTierMismatchRes.status, 'error');
      assert.equal(
        webTierMismatchRes.errorCode,
        'DEVICE_TIER_MISMATCH',
        'pollLivePairingTicketOnce must enforce unwrapped.device_tier === ticket.device_tier'
      );
    }
  } finally {
    globalThis.fetch = origFetch;
    if (origLocalStorage !== undefined) {
      (globalThis as unknown as { localStorage: Storage }).localStorage = origLocalStorage;
    } else {
      delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    }
    if (origSessionStorage !== undefined) {
      (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = origSessionStorage;
    } else {
      delete (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage;
    }
  }

  // 4. Static regression guards across Paket 4 files
  const keyringSrc = readKeyringSource();
  assert.ok(
    keyringSrc.includes("await this.handleDeviceRevoked('apk_challenge'") &&
      keyringSrc.includes("await this.handleDeviceRevoked('apk_verify'") &&
      keyringSrc.includes("errUpper !== 'USER_REVOKED'") &&
      keyringSrc.includes("errUpper !== 'GUEST_PASS_OWNER_REVOKED'") &&
      keyringSrc.includes('private async resetKeysForAccountSwitch(') &&
      keyringSrc.includes("errorCode: 'LEAF_NO_USER_PSK'") &&
      keyringSrc.includes("errorCode: 'DEVICE_TIER_MISMATCH'") &&
      keyringSrc.includes('isDefinitive4xxWithoutCommit'),
    'teleport-keyring.ts must handle 403 revocation wipe, account-switch isolation, Leaf-0x01 guards, and safe 2-vault sync rollback'
  );

  const catalogSyncSrc = readCatalogSyncSource();
  assert.ok(
    catalogSyncSrc.includes('pending_revision_id?: number') &&
      catalogSyncSrc.includes('rec.pending_revision_id === expectedNextRev') &&
      catalogSyncSrc.includes('wl.pending_revision_id === expectedNextRev') &&
      catalogSyncSrc.includes('isR2EpochChange') &&
      catalogSyncSrc.includes('SNAPSHOT_PART_SHA256_MISMATCH:') &&
      catalogSyncSrc.includes('keyringMap?.destroy()'),
    'teleport-catalog-sync.ts must track pending_revision_id, reset catalog on R2 epoch change, verify Priority-2 SHA-256, and destroy keyringMap in R2 finally'
  );

  const tmaVaultSrc = readTmaVaultSource();
  assert.ok(
    tmaVaultSrc.includes('assertSameOriginWorkerUrl') &&
      tmaVaultSrc.includes('isVaultExplicitLogoutActive') &&
      tmaVaultSrc.includes('omitInitDataIfKeyringManaged') &&
      tmaVaultSrc.includes("krErr?.code === \"CROSS_ORIGIN_FORBIDDEN\""),
    'tma-vault.ts must enforce same-origin checks, explicit-logout header suppression, and block cross-origin fallback'
  );

  const swSrc = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');
  assert.ok(
    swSrc.includes('let ivBytesSnapshot = null;') &&
      swSrc.includes('ivBytesSnapshot = new Uint8Array(meta._ivBytes);') &&
      swSrc.includes('ivBytesSnapshot.fill(0);') &&
      swSrc.includes('url.searchParams.has("gp")') &&
      swSrc.includes('url.searchParams.has("invite")') &&
      swSrc.includes('url.searchParams.has("card")') &&
      swSrc.includes('url.searchParams.has("claim")'),
    'public/sw.js must snapshot and zeroize stream IV bytes per fetch and exclude gp/invite/card/claim from HTML cache'
  );

  const apiFetchSrc = fs.readFileSync(
    path.join(process.cwd(), 'worker-modules/08e-1-tma-js-discover-provider-filters.js'),
    'utf8'
  );
  assert.ok(
    apiFetchSrc.includes('window.TelePortKeyring.handleDeviceRevoked("api_fetch"') &&
      apiFetchSrc.includes('headers["X-Teleport-Session"] = nextV1Session;'),
    '08e-1 must refresh X-Teleport-Session after silent 401 refresh and invoke handleDeviceRevoked on explicit 403 revocation'
  );

  console.log('✓ Item 27: Paket 4 Client Keyring, Catalog Sync, MTProto Vault, Service Worker & apiFetchJson Hardening verified');
}


export function testItem28Paket5AndroidFireTvHardening(): void {
  const androidDir = path.join(process.cwd(), 'android-app/app/src/main/java/com/teleport/app');
  const readKt = (fileName: string) => fs.readFileSync(path.join(androidDir, fileName), 'utf8');

  const errTranslatorSrc = readKt('TeleportErrorTranslator.kt');
  assert.ok(
    errTranslatorSrc.includes('"DEVICE_OR_USER_REVOKED"') &&
      errTranslatorSrc.includes('"GUEST_PASS_OWNER_REVOKED"'),
    'TeleportErrorTranslator.kt must map DEVICE_OR_USER_REVOKED and GUEST_PASS_OWNER_REVOKED to localized messages'
  );

  const authClientSrc = readKt('TeleportAuthClient.kt');
  assert.ok(
    authClientSrc.includes('private fun isRevokedAuthResponse(') &&
      authClientSrc.includes('private fun isDeviceOnlyRevokedResponse(') &&
      authClientSrc.includes('wrapped_app_key_b64u') &&
      authClientSrc.includes('reqBuilder.header("X-Teleport-Session", bearerToken)') &&
      authClientSrc.includes('shouldAutoRotateOnDeviceError(attempt, claimResp.statusCode, claimJson)') &&
      authClientSrc.includes('shouldAutoRotateOnDeviceError(attempt, rawResp.statusCode, json)') &&
      authClientSrc.includes('DEVICE_ID_CONFLICT') &&
      authClientSrc.includes('DEVICE_ID_ALREADY_REVOKED') &&
      authClientSrc.includes('DEVICE_REVOKED') &&
      authClientSrc.includes('keystoreVault.rotateDeviceIdentityOnly()'),
    'TeleportAuthClient.kt must unify revocation wiping, parse wrapped_app_key_b64u/envelopes, attach X-Teleport-Session for tp1s., and rotate only device identity on DEVICE_ID_CONFLICT / DEVICE_REVOKED / DEVICE_ID_ALREADY_REVOKED'
  );

  const mainActivitySrc = readKt('MainActivity.kt');
  assert.ok(
    mainActivitySrc.includes('cachedVipState = false') &&
      mainActivitySrc.includes('val rowSeason = json.optInt("season", season).coerceAtLeast(0)') &&
      mainActivitySrc.includes('TeleportCrypto.buildMediaSourcesAadV2(mediaId, rowSeason, rowEpisode, kv, revId.coerceAtLeast(0L))') &&
      mainActivitySrc.includes('decObj.optJSONObject("packed_episodes")') &&
      mainActivitySrc.includes('apiCode == "GUEST_PASS_OWNER_REVOKED"'),
    'MainActivity.kt must reset cachedVipState on revocation, unify revocation codes, and use rowSeason/rowEpisode AAD + packed_episodes extraction for playback sources'
  );

  const onboardingSrc = readKt('MainActivityOnboardingAndSetup.kt');
  assert.ok(
    onboardingSrc.includes('"pending_key_envelope" ->') &&
      onboardingSrc.includes('resErrUpper == "GUEST_PASS_OWNER_REVOKED"') &&
      onboardingSrc.includes('mainContentColumn.removeView(webView)') &&
      onboardingSrc.includes('mainContentColumn.addView(freshWebView)') &&
      onboardingSrc.includes('pill.nextFocusDownId = freshWebView.id'),
    'MainActivityOnboardingAndSetup.kt must handle pending_key_envelope/revocation in initial sync overlay and re-mount crashed WebView inside mainContentColumn with updated D-Pad focus'
  );

  const localDbSrc = readKt('TeleportLocalCatalogDb.kt');
  assert.ok(
    localDbSrc.includes('private fun isRevokedWorkerErrorCode(') &&
      localDbSrc.includes('snap.zeroizeSensitiveCopies()') &&
      localDbSrc.includes('commitVerifiedSnapshotAtomically(') &&
      localDbSrc.includes('private suspend fun streamStaticSnapshotPartToFileAndVerifySha256(') &&
      localDbSrc.includes('val staticPartNameRegex = Regex("^tp-snap-\\\\d{4}\\\\.bin$")') &&
      localDbSrc.includes('if ((!isEpochChange && snapRev <= currentLastRev) || snapRev <= 0L || parts.length() == 0) return null'),
    'TeleportLocalCatalogDb.kt must zeroize fallback keystore snapshots, unify revocation codes, atomically commit verified R2/static epoch changes, enforce anti-rollback, and stream static snapshot parts with SHA-256 verification'
  );
  const r2HydrateSlice = localDbSrc.slice(
    localDbSrc.indexOf('internal suspend fun hydrateFromR2ManifestWithChunkFetcher'),
    localDbSrc.indexOf('internal suspend fun hydrateFromR2ManifestWithFileChunkFetcher')
  );
  assert.strictEqual(
    (r2HydrateSlice.match(/\bval snapEpoch\b/g) || []).length,
    1,
    'hydrateFromR2ManifestWithChunkFetcher must declare val snapEpoch exactly once (no Kotlin redeclaration error)'
  );
  assert.ok(
    !r2HydrateSlice.includes('resetCatalogIfEpochChanged('),
    'hydrateFromR2ManifestWithChunkFetcher must NOT call resetCatalogIfEpochChanged before all chunks are verified'
  );

  const watchProgressSrc = readKt('WatchProgressSyncWorker.kt');
  assert.ok(
    watchProgressSrc.includes('val keyVersion = (latestLocal?.keyVersion ?: initialRow.keyVersion).coerceAtLeast(1)') &&
      watchProgressSrc.includes('if (stateTs > 0L && (serverRowUpdatedAt <= 0L || stateTs > serverRowUpdatedAt))'),
    'WatchProgressSyncWorker.kt must refresh keyVersion on OCC retries and prefer newer decrypted stateTs over serverRowUpdatedAt'
  );

  console.log('✓ Item 28: Paket 5 Android & Fire TV Auth, Playback AAD, Crash Recovery, R2/Static Snapshot & OCC Hardening verified');
}

export async function testItem29TmaBatchXssLogoutSecretHygieneHardening(): Promise<void> {
  const cryptoMod = await import('../../src/crypto/teleport-crypto');
  const cryptoV2Mod = await import('../../src/crypto/teleport-crypto-v2');
  const parserSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08h-tma-js-backup-parser.js'), 'utf8');
  const reviewSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08i-tma-js-backup-review.js'), 'utf8');
  const guardsSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/09-1-teleport-v14-guards.js'), 'utf8');
  const wishlistSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08g-tma-js-corrections-wishlist.js'), 'utf8');
  const adminSeriesSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08j-2-tma-js-admin-panel-series.js'), 'utf8');
  const accountSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
  const profilesSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08c-3-tma-js-vault-auth-profiles.js'), 'utf8');
  const episodesSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08f-1-tma-js-detail-stage-episodes.js'), 'utf8');
  const exportSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/09-tma-api-worker-export.js'), 'utf8');

  // 29.1 Multi-batch revision progression & per-batch GCM-v2 AAD encryption (08h + 08i)
  assert.ok(
    parserSrc.includes('async function encryptV1BatchForRevisionClient(') &&
      parserSrc.includes('const batchExpectedRev = expectedCatalogRevisionId + batches.length;') &&
      parserSrc.includes('encryptV1BatchForRevisionClient,'),
    '08h must define and export encryptV1BatchForRevisionClient and advance expected_catalog_revision_id across sliced batches'
  );
  assert.ok(
    reviewSrc.includes('await encryptV1BatchForRevisionClient(batch, currentCatalogRev') &&
      reviewSrc.includes('okJson?.catalog_revision_id ?? okJson?.revision_id') &&
      reviewSrc.includes('errCode === "VERSION_CONFLICT"') &&
      reviewSrc.includes('lastCatalogRevisionId: currentCatalogRev'),
    '08i must re-encrypt each batch with previous batch catalog_revision_id (expected = prevRev, AAD = prevRev + 1) and handle 409 VERSION_CONFLICT'
  );

  // Runtime verification of encryptV1BatchForRevisionClient with real AES-256-GCM v2 AAD
  const encFnStart = parserSrc.indexOf('async function encryptV1BatchForRevisionClient(');
  const encFnEnd = parserSrc.indexOf('// Harte Aufteilung auf max. 128 KB', encFnStart);
  assert.ok(encFnStart > 0 && encFnEnd > encFnStart, 'Must locate encryptV1BatchForRevisionClient body in 08h');
  const encFnBody = parserSrc.slice(encFnStart, encFnEnd).replace(/\\\\/g, '\\');
  const appKey32 = new Uint8Array(32);
  for (let i = 0; i < 32; i++) appKey32[i] = (i * 17 + 5) & 0xff;

  const batchSandbox: Record<string, any> = {
    TP_V1_ADMIN_BATCH_MAX_BYTES: 128 * 1024,
    getUtf8ByteLengthClient: (str: string) => Buffer.byteLength(String(str), 'utf8'),
    getActiveLiveAppKeyForV1ImportClient: () => ({ keyVersion: 2, keyBytes: appKey32 }),
    window: {
      TelePortCrypto: {
        encryptGcmV2: (kb: Uint8Array, pt: string, aad: string, bucket: number) =>
          cryptoMod.encryptGcmV2(kb, pt, aad, bucket),
        buildCatalogAadV2: (mid: string, kv: number, rev: number) =>
          cryptoMod.buildCatalogAadV2(mid, kv, rev),
        buildSourcesAadV2: (mid: string, s: number, e: number, kv: number, rev: number) =>
          cryptoMod.buildSourcesAadV2(mid, s, e, kv, rev),
      },
    },
  };
  vm.runInNewContext(`${encFnBody}\nthis.encryptV1BatchForRevisionClient = encryptV1BatchForRevisionClient;`, batchSandbox);
  const encryptBatchFn = batchSandbox.encryptV1BatchForRevisionClient as (
    batch: any,
    expectedRev: number,
    opts?: any
  ) => Promise<any>;

  const samplePlainCat1 = JSON.stringify({ media_id: 'm_901', title: 'Batch One Film' });
  const samplePlainCat2 = JSON.stringify({ media_id: 'm_902', title: 'Batch Two Film' });
  const samplePlainSrc2 = JSON.stringify({ media_id: 'm_902', season: 0, episode: 0, sources: [] });

  const b1 = await encryptBatchFn(
    {
      payload: {
        schema_version: 1,
        key_version: 2,
        expected_catalog_revision_id: 10,
        storage_channels: [],
        media_catalog: [{ media_id: 'm_901', tmdb_id: 901, media_type: 'movie', revision_id: 11, key_version: 2, is_deleted: 0, encrypted_meta_b64u: '' }],
        media_sources: [],
        active_stream_chunks: [],
      },
      plainCatalog: { m_901: samplePlainCat1 },
      plainSources: {},
    },
    10
  );
  assert.strictEqual(b1.payload.expected_catalog_revision_id, 10);
  assert.strictEqual(b1.payload.media_catalog[0].revision_id, 11);
  assert.ok(!b1.rawJson.includes('Batch One Film'), 'Wire rawJson must never contain plaintext catalog metadata');
  const decB1 = await cryptoV2Mod.decryptGcmV2Envelope(
    b1.payload.media_catalog[0].encrypted_meta_b64u,
    appKey32,
    cryptoMod.buildCatalogAadV2('m_901', 2, 11),
    1024
  );
  assert.strictEqual(JSON.parse(decB1).title, 'Batch One Film');

  const b2 = await encryptBatchFn(
    {
      payload: {
        schema_version: 1,
        key_version: 2,
        expected_catalog_revision_id: 10,
        storage_channels: [],
        media_catalog: [{ media_id: 'm_902', tmdb_id: 902, media_type: 'movie', revision_id: 11, key_version: 2, is_deleted: 0, encrypted_meta_b64u: '' }],
        media_sources: [{ media_id: 'm_902', tmdb_id: 902, season: 0, episode: 0, revision_id: 11, key_version: 2, is_deleted: 0, encrypted_sources_b64u: '' }],
        active_stream_chunks: [],
      },
      plainCatalog: { m_902: samplePlainCat2 },
      plainSources: { 'm_902:0:0': samplePlainSrc2 },
    },
    11
  );
  assert.strictEqual(b2.payload.expected_catalog_revision_id, 11);
  assert.strictEqual(b2.payload.media_catalog[0].revision_id, 12);
  assert.strictEqual(b2.payload.media_sources[0].revision_id, 12);
  const decB2Cat = await cryptoV2Mod.decryptGcmV2Envelope(
    b2.payload.media_catalog[0].encrypted_meta_b64u,
    appKey32,
    cryptoMod.buildCatalogAadV2('m_902', 2, 12),
    1024
  );
  assert.strictEqual(JSON.parse(decB2Cat).title, 'Batch Two Film');
  const decB2Src = await cryptoV2Mod.decryptGcmV2Envelope(
    b2.payload.media_sources[0].encrypted_sources_b64u,
    appKey32,
    cryptoMod.buildSourcesAadV2('m_902', 0, 0, 2, 12),
    1024
  );
  assert.strictEqual(JSON.parse(decB2Src).media_id, 'm_902');
  await assert.rejects(
    () =>
      cryptoV2Mod.decryptGcmV2Envelope(
        b2.payload.media_catalog[0].encrypted_meta_b64u,
        appKey32,
        cryptoMod.buildCatalogAadV2('m_902', 2, 11),
        1024
      ),
    'Batch 2 ciphertext MUST NOT decrypt with frozen Batch 1 AAD revision 11'
  );

  // 29.2 active_stream_chunks CAS handling in 09-1-teleport-v14-guards.js
  assert.ok(
    guardsSrc.includes('const activeChunkItems = Array.isArray(body?.active_stream_chunks)') &&
      guardsSrc.includes('INSERT INTO active_stream_chunks (source_id, chunk_index, channel_id, bot_api_message_id, tdlib_message_id, byte_offset, byte_size, sha256, created_at) SELECT') &&
      guardsSrc.includes('INVALID_ACTIVE_STREAM_CHUNK') &&
      guardsSrc.includes('active_stream_chunks_upserted: activeChunksUpserted'),
    '09-1 tpV14HandleAdminBatchCas must validate and CAS-upsert active_stream_chunks'
  );

  // 29.3 Stored XSS elimination in 08g / 08j-2 + delegated data-drawer-id listener in 08c-4 + move_item_folder server check
  assert.ok(
    !wishlistSrc.includes("onclick=\"toggleSeriesEpisodesDrawerClient(event") &&
      !adminSeriesSrc.includes("onclick=\"toggleSeriesEpisodesDrawerClient(event") &&
      wishlistSrc.includes('data-drawer-id="') &&
      adminSeriesSrc.includes('data-drawer-id="') &&
      wishlistSrc.includes("replace(/[^a-zA-Z0-9_-]/g, '_')") &&
      adminSeriesSrc.includes('replace(/[^a-zA-Z0-9_-]/g, "_")'),
    '08g and 08j-2 must replace inline onclick drawer handlers with sanitized data-drawer-id attributes'
  );
  assert.ok(
    accountSrc.includes('ev.target.closest("[data-drawer-id]")') &&
      accountSrc.includes('const safeDrawerId = String(drawerId || "").replace(/[^a-zA-Z0-9_-]/g, "_")'),
    '08c-4 must bind delegated [data-drawer-id] click listener and sanitize drawerId'
  );
  assert.ok(
    exportSrc.includes('if(y){const _f=await Ro(e,o);if(!W(_f)||!_f.some(S=>S&&i(S.id)===m))return E({ok:!1,[k]:"Ziel-Ordner nicht gefunden."},400,n)}'),
    '09-tma-api-worker-export.js must validate move_item_folder targetFolderId against getFolders() (Ro)'
  );

  // 29.4 Logout cleanup & non-extractable AES-256-GCM encryption for customBotToken
  assert.ok(
    accountSrc.includes('localStorage.removeItem("tma_delivery_prefs_v1")') &&
      accountSrc.includes('resetDeliveryPreferencesStateOnLogoutClient(true)') &&
      accountSrc.includes('resetHouseholdProfileStateClient()') &&
      profilesSrc.includes('function resetHouseholdProfileStateClient()'),
    'Logout must clear tma_delivery_prefs_v1, state.settings.deliveryConfig, and _tpHouseholdProfileState'
  );
  assert.ok(
    episodesSrc.includes('async function encryptCustomBotTokenEnvelopeClient(') &&
      episodesSrc.includes('async function decryptCustomBotTokenEnvelopeClient(') &&
      episodesSrc.includes('delete baseRecord.customBotToken;') &&
      episodesSrc.includes('function resetDeliveryPreferencesStateOnLogoutClient('),
    '08f-1 must encrypt customBotToken with non-extractable IDB wrap key and never write plaintext customBotToken to localStorage'
  );

  // Runtime test of encrypted customBotToken storage, hydration, legacy migration, and logout reset
  const delivStart = episodesSrc.indexOf('const TP_DELIVERY_PREFS_STORAGE_KEY = "tma_delivery_prefs_v1";');
  const delivEnd = episodesSrc.indexOf('function getActiveDeliveryButtonLabelClient()', delivStart);
  assert.ok(delivStart > 0 && delivEnd > delivStart, 'Must locate delivery prefs block in 08f-1');
  const delivCode = episodesSrc.slice(delivStart, delivEnd).replace(/\\\\/g, '\\');

  const wrapKey = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const mockLs = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (mockLs.has(k) ? mockLs.get(k)! : null),
    setItem: (k: string, v: string) => { mockLs.set(k, String(v)); },
    removeItem: (k: string) => { mockLs.delete(k); },
  };
  const delivSandbox: Record<string, any> = {
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
    localStorage: mockStorage,
    window: { _tpLastWorkerOffline: true },
    document: { getElementById: () => null },
    state: { isAuthenticated: false, settings: {} },
    chatId: 'guest',
    API_BASE: '/api/tma',
    setTimeout,
    clearTimeout,
    resolveLocalVaultAesKeyClient: async () => ({ key: wrapKey, keyMode: 'idb_non_extractable' }),
    getOrCreateNonExtractableWrapKeyClient: async () => wrapKey,
    tgSecureStorageSetClient: async () => false,
    tgSecureStorageGetClient: async () => '',
    tgSecureStorageRemoveClient: async () => {},
    tgDeviceStorageSetClient: async () => false,
    tgDeviceStorageGetClient: async () => '',
    tgDeviceStorageRemoveClient: async () => {},
    cleanupLegacyVaultSeedIfSafeClient: () => {},
  };
  vm.runInNewContext(
    `${delivCode}
    this.getDeliveryPreferencesClient = getDeliveryPreferencesClient;
    this.saveDeliveryPreferencesClient = saveDeliveryPreferencesClient;
    this.hydrateCustomBotTokenFromStorageClient = hydrateCustomBotTokenFromStorageClient;
    this.resetDeliveryPreferencesStateOnLogoutClient = resetDeliveryPreferencesStateOnLogoutClient;
    this.clearRamTokenForTest = () => { _tpCachedCustomBotTokenPlain = ""; };`,
    delivSandbox
  );

  const testBotTok = '123456:test_custom_bot_token_for_unit_test_0000';
  delivSandbox.saveDeliveryPreferencesClient({ targetMode: 'custom_bot', customBotToken: testBotTok }, false);
  // Wait for async AES-GCM encryption microtask
  await new Promise((r) => setTimeout(r, 30));

  const storedRaw = mockLs.get('tma_delivery_prefs_v1') || '';
  assert.ok(storedRaw.length > 0, 'Delivery preferences must be stored in localStorage');
  assert.ok(!storedRaw.includes(testBotTok), 'Plaintext customBotToken MUST NEVER appear in localStorage');
  const storedJson = JSON.parse(storedRaw);
  assert.strictEqual(storedJson.customBotToken, undefined);
  assert.strictEqual(storedJson.custom_bot_token_v, 2);
  assert.strictEqual(storedJson.has_custom_bot_token, true);
  assert.strictEqual(storedJson.custom_bot_token_enc_alg, 'AES-256-GCM');
  assert.ok(typeof storedJson.encrypted_custom_bot_token_b64u === 'string' && storedJson.encrypted_custom_bot_token_b64u.length > 24);

  // Clear RAM & re-hydrate from encrypted localStorage
  delivSandbox.clearRamTokenForTest();
  delivSandbox.state.settings.deliveryConfig = null;
  const hydratedTok = await delivSandbox.hydrateCustomBotTokenFromStorageClient();
  assert.strictEqual(hydratedTok, testBotTok, 'Encrypted customBotToken must decrypt cleanly via non-extractable wrap key');
  assert.strictEqual(delivSandbox.getDeliveryPreferencesClient().customBotToken, testBotTok);

  // Logout reset must wipe storage, state.settings.deliveryConfig, and RAM cache
  delivSandbox.resetDeliveryPreferencesStateOnLogoutClient(true);
  assert.strictEqual(mockLs.has('tma_delivery_prefs_v1'), false, 'Logout must remove tma_delivery_prefs_v1 from localStorage');
  assert.strictEqual(delivSandbox.state.settings.deliveryConfig, null, 'Logout must reset state.settings.deliveryConfig');
  assert.strictEqual(delivSandbox.getDeliveryPreferencesClient().customBotToken, '', 'Logout must clear in-memory customBotToken');

  // Legacy plaintext migration: reading legacy record scrubs plaintext immediately and re-encrypts
  const legacyTok = '654321:legacy_bot_token_for_migration_test_0000';
  mockLs.set('tma_delivery_prefs_v1', JSON.stringify({ targetMode: 'custom_bot', customBotToken: legacyTok }));
  const migratedPrefs = delivSandbox.getDeliveryPreferencesClient();
  assert.strictEqual(migratedPrefs.customBotToken, legacyTok);
  await new Promise((r) => setTimeout(r, 30));
  const afterMigRaw = mockLs.get('tma_delivery_prefs_v1') || '';
  assert.ok(!afterMigRaw.includes(legacyTok), 'Legacy plaintext customBotToken must be scrubbed from localStorage on first read');
  assert.strictEqual(JSON.parse(afterMigRaw).custom_bot_token_v, 2);

  console.log('✓ Item 29: Multi-batch Revision AAD Sync, active_stream_chunks CAS, Stored XSS Drawer Fix & Logout/customBotToken Encryption verified');
}


