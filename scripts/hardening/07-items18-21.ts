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
} from './helpers';

export async function testItem18OnboardingBootstrapErrorsAndContextAssistant(): Promise<void> {
  const { TelePortClientKeyring } = await import('../../src/crypto/teleport-keyring');

  const origFetch = globalThis.fetch;
  const origWindow = (globalThis as any).window;
  const origLocalStorage = (globalThis as any).localStorage;
  const lsStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (lsStore.has(k) ? lsStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      lsStore.set(k, String(v));
    },
    removeItem: (k: string) => {
      lsStore.delete(k);
    },
    clear: () => lsStore.clear(),
  };

  try {
    (globalThis as any).localStorage = mockStorage;
    (globalThis as any).window = {
      isSecureContext: true,
      location: { origin: 'https://teleport.example.workers.dev', protocol: 'https:', pathname: '/app', search: '', hash: '' },
      localStorage: mockStorage,
      dispatchEvent: () => true,
    };

    const userHash = 'uh_' + 'b'.repeat(61);
    let bootstrapResponse: { status: number; body: Record<string, unknown> } = {
      status: 409,
      body: { ok: false, error: 'BOOTSTRAP_ALREADY_COMPLETED' },
    };

    let envelopesSelfCallCount = 0;
    let envelopesSelf304Count = 0;
    let devicesListCallCount = 0;
    const sampleEnvEtag = '"tp-env-item18etag000001"';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const reqHeaders = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      if (url.includes('/api/v1/time')) {
        return new Response(JSON.stringify({ ok: true, server_time_ms: Date.now() }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/auth/tma-session')) {
        return new Response(
          JSON.stringify({
            ok: true,
            session_token: 'tp1s.item18_test_payload.sig',
            user_hash: userHash,
            role: 'member',
            db_epoch_id: 'epoch_item18',
            current_key_version: 1,
            active_device_count: 1,
            device_registered: false,
            has_key_version_1: true,
            needs_bootstrap: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/auth/bootstrap-device')) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (bootstrapResponse.status === 429) {
          headers['Retry-After'] = '45';
        }
        return new Response(JSON.stringify(bootstrapResponse.body), {
          status: bootstrapResponse.status,
          headers,
        });
      }
      if (url.includes('/api/v1/envelopes/self')) {
        envelopesSelfCallCount += 1;
        if (reqHeaders.get('If-None-Match') === sampleEnvEtag) {
          envelopesSelf304Count += 1;
          return new Response(null, {
            status: 304,
            headers: { ETag: sampleEnvEtag },
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            device_registered: true,
            current_key_version: 1,
            envelopes: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: sampleEnvEtag } },
        );
      }
      if (url.includes('/api/v1/devices/remove')) {
        return new Response(
          JSON.stringify({ ok: true, remaining_revocations_30d: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/devices')) {
        devicesListCallCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            max_devices: 4,
            remaining_revocations_30d: 2,
            devices: [
              { device_id: 'dev_other_1', device_name: 'Hauptgerät', platform: 'android_mobile', created_at: Date.now() },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: 'UNEXPECTED_URL' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const kr = new TelePortClientKeyring();
    await kr.init();
    const authRes = await kr.authenticateWebSession('web_item18_tok');
    assert.strictEqual(authRes.ok, true, 'Web session exchange must succeed');
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), 1, 'active_device_count from tma-session must be tracked');
    assert.strictEqual(kr.getDeviceOnboardingState().active_device_count, 1, 'getDeviceOnboardingState must expose active_device_count');

    // 1. Structured error codes from runTag0DeviceBootstrap (never swallowed as false)
    const errorMatrix: Array<{ status: number; code: string; expectedSubstr: string }> = [
      {
        status: 409,
        code: 'BOOTSTRAP_ALREADY_COMPLETED',
        expectedSubstr: 'Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.',
      },
      {
        status: 409,
        code: 'DEVICE_ID_ALREADY_REVOKED',
        expectedSubstr: 'widerrufen',
      },
      {
        status: 403,
        code: 'REVOCATION_CHURN_LIMIT_EXCEEDED',
        expectedSubstr: 'Gerätewechsel-Limit',
      },
      {
        status: 503,
        code: 'D1_DAILY_WRITE_LIMIT_EXCEEDED',
        expectedSubstr: 'Tages-Schreiblimit',
      },
      {
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        expectedSubstr: '45 Sekunden',
      },
    ];

    for (const tc of errorMatrix) {
      bootstrapResponse = { status: tc.status, body: { ok: false, error: tc.code } };
      const res = await kr.runTag0DeviceBootstrap({ userHash, role: 'member', hasExistingKeyVersion1: true });
      assert.strictEqual(res.ok, false, `${tc.code} must return ok=false`);
      assert.strictEqual(res.errorCode, tc.code, `${tc.code} must preserve exact errorCode`);
      assert.strictEqual(res.httpStatus, tc.status, `${tc.code} must preserve exact httpStatus`);
      assert.ok(
        res.message.includes(tc.expectedSubstr),
        `${tc.code} must return German explanation containing "${tc.expectedSubstr}" (got "${res.message}")`,
      );
    }

    // 2. importInviteBundleTpKey1 hitting 409 BOOTSTRAP_ALREADY_COMPLETED must NOT return ok=true AND must NOT waste /api/v1/envelopes/self
    envelopesSelfCallCount = 0;
    bootstrapResponse = { status: 409, body: { ok: false, error: 'BOOTSTRAP_ALREADY_COMPLETED' } };
    const adminKp = generateEd25519Keypair();
    const adminPubB64u = adminKp.publicKeyB64u;
    const pskBytes = new Uint8Array(32).fill(0x2a);
    const inviteJson = JSON.stringify({
      v: 1,
      p: bytesToBase64Url(pskBytes),
      a: adminPubB64u,
    });
    const tpKey1 = 'TPKEY1:' + bytesToBase64Url(new TextEncoder().encode(inviteJson));
    const invRes = await kr.importInviteBundleTpKey1(tpKey1, { autoBootstrap: true });
    assert.strictEqual(invRes.ok, false, '409 BOOTSTRAP_ALREADY_COMPLETED after importInviteBundleTpKey1 must return ok=false');
    assert.strictEqual(envelopesSelfCallCount, 0, 'Failed 409 bootstrap must not trigger a wasted /api/v1/envelopes/self Worker call');
    assert.strictEqual(invRes.inviteSaved, true, 'invite bundle local save status must be reported transparently');
    assert.strictEqual(invRes.errorCode, 'BOOTSTRAP_ALREADY_COMPLETED', 'importInviteBundleTpKey1 must propagate BOOTSTRAP_ALREADY_COMPLETED');
    assert.strictEqual(invRes.httpStatus, 409, 'importInviteBundleTpKey1 must propagate HTTP 409');
    assert.strictEqual(invRes.bootstrapped, false);
    assert.strictEqual(invRes.hasLiveAppKey, false);
    assert.strictEqual(
      invRes.message,
      'Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.',
      '409 message must match concise 1-sentence German copy',
    );
    const obStateAfter409 = kr.getDeviceOnboardingState();
    assert.strictEqual(obStateAfter409.lastBootstrapError?.errorCode, 'BOOTSTRAP_ALREADY_COMPLETED');
    assert.strictEqual(obStateAfter409.device_registered, false);
    assert.ok((obStateAfter409.active_device_count ?? 0) >= 1);

    // 3. Successful Day-0 bootstrap must return ok=true and clear lastBootstrapError
    bootstrapResponse = {
      status: 200,
      body: {
        ok: true,
        session_token: 'tp1s.item18_bootstrapped.sig',
        user_hash: userHash,
      },
    };
    const okBoot = await kr.runTag0DeviceBootstrap({ userHash, role: 'member', hasExistingKeyVersion1: true });
    assert.strictEqual(okBoot.ok, true, '200 bootstrap-device must return ok=true');
    assert.strictEqual(okBoot.errorCode, null);
    assert.strictEqual(okBoot.httpStatus, 200);
    assert.strictEqual(kr.getDeviceOnboardingState().device_registered, true);
    assert.strictEqual(kr.getDeviceOnboardingState().lastBootstrapError, null);

    // 3b. ETag / 304 Not Modified on refreshSelfEnvelopes (0 JSON parse / 0 unwrap on 304)
    envelopesSelfCallCount = 0;
    envelopesSelf304Count = 0;
    const envFirst = await kr.refreshSelfEnvelopes();
    const envSecond = await kr.refreshSelfEnvelopes();
    assert.strictEqual(envFirst, true, 'first refreshSelfEnvelopes (200 + ETag) must return true');
    assert.strictEqual(envSecond, true, 'second refreshSelfEnvelopes (304 Not Modified) must return true');
    assert.strictEqual(envelopesSelfCallCount, 2, 'two refreshSelfEnvelopes calls should issue 2 requests');
    assert.strictEqual(envelopesSelf304Count, 1, 'second refreshSelfEnvelopes call must send If-None-Match and receive 304');

    // 3c. listMyDevices single-flight + 15s cache, invalidated on removeMyDevice
    devicesListCallCount = 0;
    const [dl1, dl2] = await Promise.all([kr.listMyDevices(), kr.listMyDevices()]);
    const dl3 = await kr.listMyDevices();
    assert.strictEqual(dl1.devices.length, 1);
    assert.strictEqual(dl2.devices.length, 1);
    assert.strictEqual(dl3.devices.length, 1);
    assert.strictEqual(devicesListCallCount, 1, 'parallel + immediate repeat listMyDevices must coalesce into 1 Worker/D1 call');
    await kr.removeMyDevice('dev_other_1');
    await kr.listMyDevices();
    assert.strictEqual(devicesListCallCount, 2, 'removeMyDevice must invalidate listMyDevices cache');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
  }

  // 4. Static verification of 08c/08b/08j onboarding UX, Worker Pre-Auth 0-D1, D1 batch, ETag 304 & adaptive pairing
  const mod08b = readWorkerModuleGroup('08b');
  const mod08c = readWorkerModuleGroup('08c');
  const mod08j = readWorkerModuleGroup('08j');
  const mod090a = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/09-0a-teleport-v1-auth-bootstrap.js'), 'utf8');
  const mod090b = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/09-0b-teleport-v1-pairing-devices-envelopes.js'), 'utf8');
  const mod090c = fs.readFileSync(path.resolve(process.cwd(), 'worker-modules/09-0c-teleport-v1-catalog-admin-scheduled.js'), 'utf8');
  const krSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/crypto/teleport-keyring.ts'), 'utf8');

  assert.ok(
    mod08c.includes('Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.') &&
      mod08c.includes('Per 6-stelligem Code koppeln (Option 1)') &&
      mod08c.includes('Meine Geräte ansehen / Altes Gerät entfernen') &&
      mod08c.includes('Schritt 1 von 2') &&
      mod08c.includes('Schritt 2 von 2') &&
      mod08c.includes('Gerät angemeldet — warte auf Freigabe im Setup Studio') &&
      mod08c.includes('switchToOnboardingOption1CodeClient') &&
      mod08c.includes('switchToOnboardingOption2InviteClient') &&
      mod08c.includes('openOnboardingMyDevicesClient') &&
      mod08c.includes('retryDeviceOnboardingBootstrapClient') &&
      mod08c.includes('TP_ONBOARD_AUTO_POLL_DELAYS_MS') &&
      mod08c.includes('ctx.deviceRegistered === true') &&
      mod08c.includes('savedMountInput') &&
      mod08c.includes('tpOnboardPairCountdownSec') &&
      mod08c.includes('copyDeviceOnboardingPairCodeClient') &&
      mod08c.includes('renderOnboardingBootstrapConflictCardHtmlClient'),
    '08c must implement 409 action card, context-sensitive Option 1/2 jump, Worker-friendly backoff polling, countdown, code-copy, 1-click saved-invite retry, input preservation, and step indicator',
  );
  assert.ok(
    mod090b.includes('const batchRes = await rawDb.batch([envStmt, devStmt])') &&
      mod090b.includes('status: 304') &&
      mod090b.includes('if (!tpV1HasAnyAuthHeader(request))') &&
      mod090a.includes('if (!tpV1HasAnyAuthHeader(request) && !hasBodyAuth)') &&
      mod090c.includes('if (!tpV1HasAnyAuthHeader(request) && !hasBodyAuth)'),
    'Worker 09-0a/09-0b/09-0c must enforce Pre-Auth 401 before D1 init, batch /api/v1/envelopes/self queries, and return 304 on ETag match',
  );
  assert.ok(
    krSrc.includes('computeNextPollDelayMs') &&
      krSrc.includes('lastPairingPollRetryAfterMs') &&
      krSrc.includes('tvPairingPollListenersCleanup') &&
      krSrc.includes("res.status === 304"),
    'teleport-keyring.ts must use adaptive visibility-aware pairing poll with Retry-After and ETag 304 handling',
  );
  assert.ok(
    mod08b.includes('.tp-onboard-touch-btn') &&
      mod08b.includes('min-height: 44px;') &&
      mod08b.includes('.tp-onboard-conflict-card') &&
      mod08b.includes('.tp-onboard-wait-progress'),
    '08b must define thumb-friendly 44px touch buttons, conflict card, and waiting progress CSS',
  );
  assert.ok(
    mod08j.includes('if (!invRes || !invRes.ok)') &&
      mod08j.includes('handleDeviceOnboardingBootstrapConflictClient') &&
      mod08j.includes('Konto ist bereit für dieses Gerät') &&
      mod08j.includes('clearDeviceOnboardingConflictClient'),
    '08j must handle 409 QR scan by switching to devices tab, clear stale conflict on 0 devices, and show 1-click recovery CTA',
  );
  assert.ok(
    !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(mod08c) &&
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(mod08j),
    '08c and 08j must remain free of innerHTML/outerHTML/insertAdjacentHTML',
  );

  console.log('✓ Item 18: Structured bootstrap errors, Pre-Auth 0-D1, ETag/304, adaptive pairing, device cache & onboarding UX verified');
}


export async function testItem19BootstrapRebindTofuByoRegressions(): Promise<void> {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }

  // --------------------------------------------------------------------------
  // 1. admin-ops.ts Re-Binding against newest matching pending_invite on REG_MAC_MISMATCH
  //    + Counter-proof with forged reg_mac_b64u (must remain strictly rejected)
  // --------------------------------------------------------------------------
  {
    const adminOps = await import('../admin-ops');
    const tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-item19-rebind-'));
    try {
      const adminKp = generateEd25519Keypair();
      const devEdKp = generateEd25519Keypair();
      const devXKp = generateX25519Keypair();
      const deviceId = 'rebind_browser_dev_01';
      const userHash = 'uh_item19_rebind_user';
      const encKeySig = ed25519Sign(devEdKp.privateKeyBytes, `TP_ENC_BIND:${deviceId}:${devXKp.publicKeyB64u}`);

      const oldBoundPsk = new Uint8Array(32);
      const matchingNewPsk = new Uint8Array(32);
      const unrelatedNewestPsk = new Uint8Array(32);
      const attackerForgedPsk = new Uint8Array(32);
      webcrypto.getRandomValues(oldBoundPsk);
      webcrypto.getRandomValues(matchingNewPsk);
      webcrypto.getRandomValues(unrelatedNewestPsk);
      webcrypto.getRandomValues(attackerForgedPsk);

      const now = Date.now();
      adminOps.saveUserPskStore(tmpVaultDir, {
        version: 1,
        users: {
          [userHash]: {
            user_psk_b64u: bytesToBase64Url(oldBoundPsk),
            label: 'Alter Nutzer-Eintrag',
            bound_at: now - 120_000,
            source: 'initial_bind',
          },
        },
        pending_invites: {
          // Older matching invite
          tok_older_match_0001: {
            user_psk_b64u: bytesToBase64Url(matchingNewPsk),
            label: 'Alte Einladung',
            created_at: now - 30_000,
          },
          // Newest matching invite (MUST win over tok_older_match_0001)
          tok_newer_match_0002: {
            user_psk_b64u: bytesToBase64Url(matchingNewPsk),
            label: 'Neueste Einladung',
            created_at: now - 5_000,
          },
          // Even newer invite with a DIFFERENT PSK (MUST be skipped)
          tok_unrelated_0003: {
            user_psk_b64u: bytesToBase64Url(unrelatedNewestPsk),
            label: 'Fremde Einladung',
            created_at: now - 1_000,
          },
        },
      });

      const validFreshRegMac = await computeInviteRegMacB64u({
        userPsk32: matchingNewPsk,
        deviceId,
        devicePubKeyB64u: devEdKp.publicKeyB64u,
        deviceEncPubKeyB64u: devXKp.publicKeyB64u,
        adminEd25519PubKeyB64u: adminKp.publicKeyB64u,
      });

      // Re-binding run: device carries MAC from matchingNewPsk (mismatches oldBoundPsk)
      const rebindRes = await adminOps.verifyAndBindDirectory({
        vaultDir: tmpVaultDir,
        adminPubKeyB64u: adminKp.publicKeyB64u,
        rawDirectory: {
          users: [
            {
              user_hash: userHash,
              role: 'member',
              status: 'active',
              devices: [
                {
                  device_id: deviceId,
                  platform: 'web',
                  device_name: 'Rebound Browser',
                  device_pubkey_b64u: devEdKp.publicKeyB64u,
                  enc_pub_key: devXKp.publicKeyB64u,
                  enc_key_sig_b64u: encKeySig,
                  reg_mac_b64u: validFreshRegMac,
                  revoked_at: null,
                  last_seen_at: now,
                  created_at: now,
                },
              ],
            },
          ],
        },
      });

      assert.deepStrictEqual(rebindRes.newlyBoundUsers, [userHash], 'Re-binding must report userHash in newlyBoundUsers');
      assert.strictEqual(rebindRes.activeVerifiedDevices.length, 1);
      assert.strictEqual(rebindRes.activeVerifiedDevices[0].reg_mac_verified, true);
      assert.strictEqual(rebindRes.activeVerifiedDevices[0].ready_for_key_grant, true);
      assert.strictEqual(rebindRes.activeVerifiedDevices[0].verification_issue, '');

      const persistedAfterRebind = adminOps.loadUserPskStore(tmpVaultDir);
      assert.strictEqual(
        persistedAfterRebind.users[userHash]?.user_psk_b64u,
        bytesToBase64Url(matchingNewPsk),
        'Persisted user_psk must be updated to matchingNewPsk'
      );
      assert.strictEqual(
        persistedAfterRebind.users[userHash]?.source,
        'invite_mac_match:tok_newer_ma',
        'Re-binding must select the NEWEST matching pending_invite (tok_newer_match_0002)'
      );
      assert.strictEqual(
        persistedAfterRebind.users[userHash]?.label,
        'Neueste Einladung',
        'Re-binding must adopt label from the newest matching pending_invite'
      );

      // Counter-proof A: forged reg_mac_b64u computed with unknown attacker PSK MUST be strictly rejected
      const forgedRegMac = await computeInviteRegMacB64u({
        userPsk32: attackerForgedPsk,
        deviceId,
        devicePubKeyB64u: devEdKp.publicKeyB64u,
        deviceEncPubKeyB64u: devXKp.publicKeyB64u,
        adminEd25519PubKeyB64u: adminKp.publicKeyB64u,
      });

      // Counter-proof B: 1-char mutated copy of validFreshRegMac MUST also be strictly rejected
      const mutatedIdx = 10;
      const mutatedChar = validFreshRegMac[mutatedIdx] === 'A' ? 'B' : 'A';
      const mutatedRegMac =
        validFreshRegMac.slice(0, mutatedIdx) + mutatedChar + validFreshRegMac.slice(mutatedIdx + 1);

      for (const badMac of [forgedRegMac, mutatedRegMac]) {
        const forgedRes = await adminOps.verifyAndBindDirectory({
          vaultDir: tmpVaultDir,
          adminPubKeyB64u: adminKp.publicKeyB64u,
          rawDirectory: {
            users: [
              {
                user_hash: userHash,
                role: 'member',
                status: 'active',
                devices: [
                  {
                    device_id: deviceId,
                    platform: 'web',
                    device_name: 'Forged MAC Browser',
                    device_pubkey_b64u: devEdKp.publicKeyB64u,
                    enc_pub_key: devXKp.publicKeyB64u,
                    enc_key_sig_b64u: encKeySig,
                    reg_mac_b64u: badMac,
                    revoked_at: null,
                    last_seen_at: now,
                    created_at: now,
                  },
                ],
              },
            ],
          },
        });
        assert.deepStrictEqual(forgedRes.newlyBoundUsers, [], 'Forged reg_mac_b64u must NEVER trigger re-binding');
        assert.strictEqual(forgedRes.activeVerifiedDevices.length, 1);
        assert.strictEqual(forgedRes.activeVerifiedDevices[0].reg_mac_present, true);
        assert.strictEqual(forgedRes.activeVerifiedDevices[0].reg_mac_verified, false);
        assert.strictEqual(forgedRes.activeVerifiedDevices[0].ready_for_key_grant, false);
        assert.strictEqual(
          forgedRes.activeVerifiedDevices[0].verification_issue,
          'REG_MAC_MISMATCH',
          'Forged reg_mac_b64u must fail with REG_MAC_MISMATCH'
        );
        const persistedAfterForged = adminOps.loadUserPskStore(tmpVaultDir);
        assert.strictEqual(
          persistedAfterForged.users[userHash]?.user_psk_b64u,
          bytesToBase64Url(matchingNewPsk),
          'Forged reg_mac_b64u must never alter persisted user_psk'
        );
      }

      oldBoundPsk.fill(0);
      matchingNewPsk.fill(0);
      unrelatedNewestPsk.fill(0);
      attackerForgedPsk.fill(0);
    } finally {
      fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    }
  }

  // --------------------------------------------------------------------------
  // 2. TOFU-Mismatch triggers TOFU_ADMIN_KEY_MISMATCH with both fingerprints
  //    and NEVER silently overwrites the pinned admin_ed25519_pubkey
  // --------------------------------------------------------------------------
  {
    const keyringMod = await import('../../src/crypto/teleport-keyring');
    const prevLocalStorage = (globalThis as any).localStorage;
    const prevFetch = globalThis.fetch;
    const lsMap = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k: string, v: string) => lsMap.set(k, String(v)),
      removeItem: (k: string) => lsMap.delete(k),
      clear: () => lsMap.clear(),
    };
    try {
      const kr = new keyringMod.TelePortClientKeyring();
      const adminKpPinned = generateEd25519Keypair();
      const adminKpEvil = generateEd25519Keypair();
      const expectedPinnedFp = `${adminKpPinned.publicKeyB64u.slice(0, 8)}…`;
      const expectedIncomingFp = `${adminKpEvil.publicKeyB64u.slice(0, 8)}…`;

      kr.pinAdminEd25519PubKeyTofu(adminKpPinned.publicKeyB64u, 'server');
      assert.strictEqual(kr.getPinnedAdminPubKey(), adminKpPinned.publicKeyB64u);

      // Direct TOFU mismatch across all sources ('server', 'invite', 'recovery')
      for (const src of ['server', 'invite', 'recovery'] as const) {
        assert.throws(
          () => kr.pinAdminEd25519PubKeyTofu(adminKpEvil.publicKeyB64u, src),
          (err: unknown) => {
            if (!(err instanceof keyringMod.TofuViolationError)) return false;
            return (
              err.code === 'TOFU_ADMIN_KEY_MISMATCH' &&
              err.details?.pinnedFingerprint === expectedPinnedFp &&
              err.details?.incomingFingerprint === expectedIncomingFp &&
              err.details?.pinnedAdminPubKeyB64u === adminKpPinned.publicKeyB64u &&
              err.details?.incomingAdminPubKeyB64u === adminKpEvil.publicKeyB64u &&
              err.message.includes(expectedPinnedFp) &&
              err.message.includes(expectedIncomingFp)
            );
          },
          `TOFU mismatch (${src}) must throw TOFU_ADMIN_KEY_MISMATCH with both fingerprints`
        );
        assert.strictEqual(
          kr.getPinnedAdminPubKey(),
          adminKpPinned.publicKeyB64u,
          `TOFU mismatch (${src}) must NEVER silently overwrite pinned admin key`
        );
        const lastMismatch = kr.getLastTofuMismatch();
        assert.ok(lastMismatch, 'getLastTofuMismatch() must record mismatch details');
        assert.strictEqual(lastMismatch?.reason, 'TOFU_ADMIN_KEY_MISMATCH');
        assert.strictEqual(lastMismatch?.pinnedShort, expectedPinnedFp);
        assert.strictEqual(lastMismatch?.incomingShort, expectedIncomingFp);
      }

      // Via fetchVaultConfigAndPinTofu() against a server advertising adminKpEvil
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('/api/tma/vault/config')) {
          return new Response(
            JSON.stringify({
              ok: true,
              tg_api_configured: false,
              api_id: null,
              api_hash: null,
              admin_ed25519_pubkey: adminKpEvil.publicKeyB64u,
              current_key_version: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }) as typeof fetch;

      await assert.rejects(
        () => kr.fetchVaultConfigAndPinTofu(),
        (err: unknown) =>
          err instanceof keyringMod.TofuViolationError &&
          err.code === 'TOFU_ADMIN_KEY_MISMATCH' &&
          err.details?.pinnedFingerprint === expectedPinnedFp &&
          err.details?.incomingFingerprint === expectedIncomingFp,
        'fetchVaultConfigAndPinTofu must throw TOFU_ADMIN_KEY_MISMATCH with both fingerprints'
      );
      assert.strictEqual(
        kr.getPinnedAdminPubKey(),
        adminKpPinned.publicKeyB64u,
        'fetchVaultConfigAndPinTofu TOFU mismatch must NEVER overwrite pinned admin key'
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLocalStorage;
    }
  }

  // --------------------------------------------------------------------------
  // 3. End-to-End Real Worker + TelePortClientKeyring:
  //    - 2nd device bootstrap-device -> real HTTP 409 BOOTSTRAP_ALREADY_COMPLETED + client errorCode
  //    - Real /api/tma/vault/config without server TG_API_* secrets -> 200 OK (false, null, null)
  // --------------------------------------------------------------------------
  {
    const req = createRequire(import.meta.url);
    const { DatabaseSync } = req('node:sqlite') as {
      DatabaseSync: new (location: string) => {
        exec(sql: string): void;
        prepare(sql: string): {
          run(...args: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
          get(...args: unknown[]): Record<string, unknown> | undefined;
          all(...args: unknown[]): Record<string, unknown>[];
        };
      };
    };
    const sqlite = new DatabaseSync(':memory:');
    const normalizeArg = (val: unknown): unknown => (val === undefined ? null : typeof val === 'boolean' ? (val ? 1 : 0) : val);
    const makeStmt = (sql: string, boundArgs: unknown[] = []) => ({
      _sql: sql,
      _args: boundArgs,
      bind(...args: unknown[]) {
        return makeStmt(sql, args.map(normalizeArg));
      },
      async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
        const row = sqlite.prepare(sql).get(...boundArgs);
        if (!row) return null;
        if (col) return (row[col] as T) ?? null;
        return { ...row } as T;
      },
      async all<T = Record<string, unknown>>() {
        const trimmed = sql.trim().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
          return { success: true, results: sqlite.prepare(sql).all(...boundArgs).map((r) => ({ ...r })) as T[], meta: { changes: 0 } };
        }
        const info = sqlite.prepare(sql).run(...boundArgs);
        return { success: true, results: [] as T[], meta: { changes: Number(info.changes) } };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...boundArgs);
        return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
      },
    });
    const d1 = {
      prepare(sql: string) {
        return makeStmt(sql, []);
      },
      async exec(sql: string) {
        sqlite.exec(sql);
        return { count: 1, duration: 0 };
      },
      async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
        const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          for (const st of stmts) {
            const trimmed = st._sql.trim().toUpperCase();
            if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
              out.push({ success: true, results: sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r })), meta: { changes: 0 } });
            } else {
              const info = sqlite.prepare(st._sql).run(...st._args);
              out.push({ success: true, results: [], meta: { changes: Number(info.changes) } });
            }
          }
          sqlite.exec('COMMIT');
        } catch (err) {
          try {
            sqlite.exec('ROLLBACK');
          } catch {}
          throw err;
        }
        return out;
      },
    };

    const assembled = assembleWorkerFromModules();
    assert.ok(typeof assembled === 'string' && assembled.length > 10000);
    const tmpPath = path.join(os.tmpdir(), `tp-item19-worker-${process.pid}-${Date.now()}.mjs`);
    fs.writeFileSync(tmpPath, assembled, 'utf8');
    let worker: {
      fetch(
        request: Request,
        env: Record<string, unknown>,
        ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
      ): Promise<Response>;
    };
    try {
      const mod = (await import(pathToFileURL(tmpPath).href)) as { default: typeof worker };
      worker = mod.default;
    } finally {
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }

    const adminKp = generateEd25519Keypair();
    const userPepper = 'item19-pepper-value-0000';
    const sessionSecret = 'item19-session-value-0000';
    const workerEnv: Record<string, unknown> = {
      DB: d1,
      USER_ID_PEPPER: userPepper,
      TELEPORT_SESSION_SECRET: sessionSecret,
      ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
      BOT_USERNAME: 'TelePortTestBot',
    };
    const workerCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };

    // Bootstrap schema (pass Bearer header so Pre-Auth 0-D1 guard proceeds to ensureTeleportV1Schema) + seed 1 active primary device + catalog_revision_id = 3
    await worker.fetch(
      new Request('https://teleport.example/api/user/state', {
        headers: { Authorization: 'Bearer tp1s.schema.init' },
      }),
      workerEnv,
      workerCtx
    );
    const hmacKey = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(userPepper),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const userHash = bytesToBase64Url(
      new Uint8Array(await webcrypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode('888001122')))
    );
    const now = Date.now();
    sqlite.prepare('UPDATE system_meta SET catalog_revision_id = 3 WHERE id = 1').run();
    sqlite
      .prepare(
        `INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at)
         VALUES (?, 'member', 'active', ?, ?)`
      )
      .run(userHash, now, now);
    const primaryEd = generateEd25519Keypair();
    const primaryX = generateX25519Keypair();
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, revoked_at, last_seen_at, created_at)
         VALUES (?, 'primary_phone_item19', 'android_mobile', 'Primary Phone', ?, ?, 'sig', 'wuk', NULL, ?, ?)`
      )
      .run(userHash, primaryEd.publicKeyB64u, primaryX.publicKeyB64u, now, now);

    // Mint a valid TMA boot session token for the second device
    const sessKey = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(sessionSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signBootTok = async (did: string): Promise<string> => {
      const payloadB64 = bytesToBase64Url(
        new TextEncoder().encode(JSON.stringify({ uh: userHash, role: 'member', did, tma: 1, exp: Date.now() + 3600_000 }))
      );
      const sigB64 = bytesToBase64Url(
        new Uint8Array(await webcrypto.subtle.sign('HMAC', sessKey, new TextEncoder().encode(`tp1s.${payloadB64}`)))
      );
      return `tp1s.${payloadB64}.${sigB64}`;
    };

    // Wire TelePortClientKeyring directly to the real assembled Worker
    const { TelePortClientKeyring } = await import('../../src/crypto/teleport-keyring');
    const origFetch = globalThis.fetch;
    const origWindow = (globalThis as any).window;
    const origLocalStorage = (globalThis as any).localStorage;
    const lsStore = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (lsStore.has(k) ? lsStore.get(k)! : null),
      setItem: (k: string, v: string) => lsStore.set(k, String(v)),
      removeItem: (k: string) => lsStore.delete(k),
      clear: () => lsStore.clear(),
    };
    (globalThis as any).window = {
      location: { origin: 'https://teleport.example', href: 'https://teleport.example/', hostname: 'teleport.example' },
      localStorage: (globalThis as any).localStorage,
      dispatchEvent: () => true,
    };

    try {
      let secondDevSessionToken = '';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://teleport.example${rawUrl}`;
        if (fullUrl.includes('/api/auth/tma-session')) {
          return new Response(
            JSON.stringify({
              ok: true,
              session_token: secondDevSessionToken,
              user_hash: userHash,
              role: 'member',
              db_epoch_id: 'ep_item19',
              current_key_version: 1,
              active_device_count: 1,
              device_registered: false,
              has_key_version_1: true,
              needs_bootstrap: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        headers.set('CF-Connecting-IP', '198.51.100.190');
        const reqObj = new Request(fullUrl, {
          method: init?.method || (input instanceof Request ? input.method : 'GET'),
          headers,
          body: init?.body,
        });
        return await worker.fetch(reqObj, workerEnv, workerCtx);
      }) as typeof fetch;

      const kr2 = new TelePortClientKeyring();
      await kr2.init();
      secondDevSessionToken = await signBootTok(kr2.getDeviceId());
      const authRes = await kr2.authenticateWebSession('web_tok_item19');
      assert.strictEqual(authRes.ok, true);

      // 3a. Real Worker /api/tma/vault/config without TG_API_ID / TG_API_HASH -> 200 OK (false, null, null)
      const cfgResp = await kr2.fetchWithKeyringAuth('/api/tma/vault/config', { method: 'GET' });
      assert.strictEqual(cfgResp.status, 200, 'Real /api/tma/vault/config without server TG secrets must return 200 OK');
      const cfgJson = (await cfgResp.json()) as Record<string, unknown>;
      assert.strictEqual(cfgJson.ok, true);
      assert.strictEqual(cfgJson.tg_api_configured, false);
      assert.strictEqual(cfgJson.api_id, null);
      assert.strictEqual(cfgJson.api_hash, null);
      assert.strictEqual(cfgJson.error, undefined);

      // 3b. Real Worker POST /api/v1/auth/bootstrap-device from 2nd device while primary is active -> 409 BOOTSTRAP_ALREADY_COMPLETED
      const bootRes = await kr2.runTag0DeviceBootstrap({
        userHash,
        role: 'member',
        hasExistingKeyVersion1: true,
      });
      assert.strictEqual(bootRes.ok, false, '2nd device bootstrap against real Worker must fail');
      assert.strictEqual(bootRes.httpStatus, 409, '2nd device bootstrap must receive HTTP 409 from real Worker');
      assert.strictEqual(
        bootRes.errorCode,
        'BOOTSTRAP_ALREADY_COMPLETED',
        'TelePortClientKeyring must propagate structured errorCode BOOTSTRAP_ALREADY_COMPLETED from real Worker'
      );
      assert.strictEqual(
        kr2.getDeviceOnboardingState().lastBootstrapError?.errorCode,
        'BOOTSTRAP_ALREADY_COMPLETED'
      );
    } finally {
      globalThis.fetch = origFetch;
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocalStorage;
    }
  }

  console.log('✓ Item 19: Bootstrap no-MAC/rev>0 & 2nd-device 409, admin-ops pending_invite rebind + forged MAC rejection, TOFU_ADMIN_KEY_MISMATCH & BYO config verified');
}


export async function testItem20LongTermStabilityFskEpochLruDedup(): Promise<void> {
  const { TelePortClientKeyring } = await import('../../src/crypto/teleport-keyring.js');
  const coreSrc = readWorkerModuleGroup('08c');
  const detailSrc = readWorkerModuleGroup('08e');
  const stageSrc = readWorkerModuleGroup('08f');
  const navSrc = readWorkerModuleGroup('08d');

  // 1. Verify zero unsafe HTML sinks across hardened modules
  for (const [label, src] of [
    ['08c', coreSrc],
    ['08e', detailSrc],
    ['08f', stageSrc],
  ] as const) {
    assert.ok(
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write\s*\(/.test(src),
      `${label} must not contain unsafe HTML injection sinks`
    );
  }

  // 2. FSK-PIN / Kids Profile Fail-Closed (blocks FSK 16, FSK 18 AND unknown FSK "?"!)
  const parseMatch = coreSrc.match(/function parseStrictFskAgeClient\([^)]*\) \{[\s\S]*?\n      \}/);
  assert.ok(parseMatch, 'parseStrictFskAgeClient must exist in 08c-3');
  const fskSandbox: Record<string, unknown> = {};
  vm.runInNewContext(
    `${parseMatch[0].replace(/\\\\/g, '\\')}\nthis.parseStrictFskAgeClient = parseStrictFskAgeClient;`,
    fskSandbox
  );
  const parseFsk = fskSandbox.parseStrictFskAgeClient as (v: unknown) => number | null;
  assert.strictEqual(parseFsk('FSK 0'), 0);
  assert.strictEqual(parseFsk('FSK 6'), 6);
  assert.strictEqual(parseFsk('12'), 12);
  assert.strictEqual(parseFsk('FSK 16'), 16);
  assert.strictEqual(parseFsk('FSK 18'), 18);
  assert.strictEqual(parseFsk(''), null, 'Empty FSK must resolve to null (FSK ?)');
  assert.strictEqual(parseFsk('?'), null, '"?" must resolve to null (FSK ?)');
  assert.strictEqual(parseFsk('FSK ?'), null, '"FSK ?" must resolve to null');
  assert.strictEqual(parseFsk('K. A.'), null, '"K. A." must resolve to null');
  assert.strictEqual(parseFsk('NR'), null, '"NR" must resolve to null');
  assert.strictEqual(parseFsk('Unrated'), null, '"Unrated" must resolve to null');
  assert.strictEqual(parseFsk(null), null, 'null must resolve to null');

  assert.ok(
    coreSrc.includes('if (age === null) {') &&
      coreSrc.includes('tpSidebarProfileBadgeBtn') &&
      coreSrc.includes('sidebarFskSubGuardBtn') &&
      coreSrc.includes('tpProfilePinModalOverlay') &&
      coreSrc.includes('FSK-PIN vergessen? (Wiederherstellungs-Hinweis)'),
    '08c must include Fail-Closed FSK ? guard, sidebar FSK-Schutz button, FSK subpanel guard, PIN modal, and recovery hint'
  );
  assert.ok(
    stageSrc.includes('abortKidsBlockedDetailClient') &&
      stageSrc.includes('canPreviewBeforeVerify') &&
      navSrc.includes('enforceActiveProfileOnCurrentViewClient("back")') &&
      detailSrc.includes('getActiveProfileCacheTagClient'),
    'Details, Back navigation, Discover, and Search must all enforce active Kids Profile'
  );

  // 3. Tombstone cleanup & LRU 100 cap wiring
  assert.ok(
    coreSrc.includes('const TP_HISTORY_LRU_MAX = 100;') &&
      coreSrc.includes('function purgeDeletedMediaFromLocalViewsClient(') &&
      coreSrc.includes('function handleDbEpochResetUiCleanupClient(') &&
      coreSrc.includes('function runQuietStartupStorageCleanupClient('),
    '08c-1 must define TP_HISTORY_LRU_MAX=100, tombstone cleanup, DB epoch UI cleanup, and quiet startup janitor'
  );

  // 4. Runtime verification of TelePortClientKeyring request deduplication, TTL cache & DB-Epoch-Reset event
  const lsStore = new Map<string, string>();
  const origWindow = (globalThis as any).window;
  const origLocalStorage = (globalThis as any).localStorage;
  const origFetch = globalThis.fetch;
  const dispatchedEvents: Array<{ type: string; detail: any }> = [];

  try {
    const mockStorage = {
      getItem: (k: string) => (lsStore.has(k) ? lsStore.get(k)! : null),
      setItem: (k: string, v: string) => { lsStore.set(k, String(v)); },
      removeItem: (k: string) => { lsStore.delete(k); },
      clear: () => lsStore.clear(),
    };
    (globalThis as any).localStorage = mockStorage;
    (globalThis as any).window = {
      location: { origin: 'https://teleport.example.test', hostname: 'teleport.example.test' },
      localStorage: mockStorage,
      dispatchEvent: (ev: any) => {
        dispatchedEvents.push({ type: ev?.type, detail: ev?.detail });
        return true;
      },
      CustomEvent: class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const { bytesToBase64Url } = await import('../../src/crypto/teleport-crypto.js');
    const adminSignPubB64 = bytesToBase64Url(new Uint8Array(32).fill(0x2a));

    let vaultConfigFetches = 0;
    let envelopesFetches = 0;
    let sawIfNoneMatchCfg = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/tma/vault/config')) {
        vaultConfigFetches += 1;
        const reqHdrs = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (reqHdrs.get('If-None-Match') === '"tp-vcfg-alpha"') {
          sawIfNoneMatchCfg = true;
          return new Response(null, { status: 304, headers: { ETag: '"tp-vcfg-alpha"' } });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            tg_api_configured: false,
            tmdb_configured: true,
            api_id: null,
            api_hash: null,
            db_epoch_id: vaultConfigFetches <= 1 ? 'epoch-alpha' : 'epoch-beta',
            admin_sign_pub_b64: adminSignPubB64,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"tp-vcfg-alpha"' } }
        );
      }
      if (url.includes('/api/v1/envelopes/self')) {
        envelopesFetches += 1;
        return new Response(
          JSON.stringify({ ok: true, envelopes: [], db_epoch_id: 'epoch-alpha' }),
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"env-v1"' } }
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    }) as typeof fetch;

    const kr = new TelePortClientKeyring();
    await kr.init();
    kr.setSessionToken('tok-dedup-test');

    // Concurrent + subsequent vault/config calls within TTL should coalesce into 1 network request
    const [cfg1, cfg2] = await Promise.all([
      kr.fetchVaultConfigAndPinTofu(),
      kr.fetchVaultConfigAndPinTofu(),
    ]);
    const cfg3 = await kr.fetchVaultConfigAndPinTofu();
    assert.strictEqual(vaultConfigFetches, 1, 'vault/config must deduplicate concurrent & TTL-cached calls into 1 fetch');
    assert.strictEqual(cfg1.db_epoch_id, 'epoch-alpha');
    assert.strictEqual(cfg2.db_epoch_id, 'epoch-alpha');
    assert.strictEqual(cfg3.db_epoch_id, 'epoch-alpha');
    assert.strictEqual(kr.getLastVaultConfigPayload()?.tmdb_configured, true, 'getLastVaultConfigPayload must share raw config payload');

    // Revalidation after TTL expiry (ttlMs=0, force=false) sends If-None-Match and accepts 304 without losing cached payload
    await kr.fetchVaultConfigAndPinTofu({ ttlMs: 0 });
    assert.strictEqual(sawIfNoneMatchCfg, true, 'vault/config revalidation must send If-None-Match ETag');
    assert.strictEqual(kr.getLastVaultConfigPayload()?.tmdb_configured, true, '304 Not Modified must preserve cached vault config payload');

    // Envelopes short TTL cache helper should coalesce repeated polls within TTL
    const env1 = await kr.refreshSelfEnvelopesCached(15_000);
    const env2 = await kr.refreshSelfEnvelopesCached(15_000);
    assert.strictEqual(envelopesFetches, 1, 'refreshSelfEnvelopesCached must serve TTL cache within 15s');
    assert.strictEqual(env1, env2);

    // Forced vault/config fetch sees new db_epoch_id -> emits tp:v1-db-epoch-changed while preserving session
    await kr.fetchVaultConfigAndPinTofu({ force: true });
    assert.strictEqual(vaultConfigFetches, 3);
    const epochEv = dispatchedEvents.find((e) => e.type === 'tp:v1-db-epoch-changed');
    assert.ok(epochEv, 'DB epoch change must dispatch tp:v1-db-epoch-changed event');
    assert.strictEqual(epochEv?.detail?.previousEpoch, 'epoch-alpha');
    assert.strictEqual(epochEv?.detail?.newEpoch, 'epoch-beta');
    assert.strictEqual(kr.getSessionToken(), 'tok-dedup-test', 'DB epoch reset must keep active login session');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
  }

  // 5. Verify AbortSignal-safe In-Flight dedup for /api/tma/discover, Worker vault/config ETag+db_epoch_id & tma_api_p_v1_ janitor
  const mod09c = fs.readFileSync(
    path.join(process.cwd(), 'worker-modules', '09-0c-teleport-v1-catalog-admin-scheduled.js'),
    'utf8'
  );
  assert.ok(
    detailSrc.includes('isSharedDiscoverDedupGet') && detailSrc.includes('racePromiseWithCallerAbortClient'),
    '08e-1 must deduplicate concurrent /api/tma/discover requests even when AbortSignal is used'
  );
  assert.ok(
    coreSrc.includes('tma_api_p_v1_') && coreSrc.includes('_tpLastHandledEpochCleanupId') && coreSrc.includes('getLastVaultConfigPayload'),
    '08c must clean persistent tma_api_p_v1_ cache, deduplicate epoch cleanup, and coalesce vault/config with keyring'
  );
  assert.ok(
    mod09c.includes('vaultCfgEtag') && mod09c.includes('db_epoch_id: String(caller.db_epoch_id || "")'),
    '09-0c /api/tma/vault/config must emit db_epoch_id and ETag/304 headers'
  );

  // 6. Verify secondary-view Fail-Closed FSK + Tombstone coverage (pagination, random, person, collection, universe, spotlight, similar, TV-sync gate)
  assert.ok(
    coreSrc.includes('function filterMediaListSafeClient(') &&
      coreSrc.includes('function isMediaTombstonedClient(') &&
      coreSrc.includes('closePersonSpotlightOverlayClient') &&
      coreSrc.includes('autoLoadSimilarInDetailClient(detType, state.activeDetails.id)'),
    '08c-3 must expose filterMediaListSafeClient/isMediaTombstonedClient and refresh open detail carousels + collection/universe/person views on profile switch'
  );
  const safeFilterCallsIn08e = (detailSrc.match(/filterMediaListSafeClient/g) || []).length;
  assert.ok(
    safeFilterCallsIn08e >= 12,
    `08e-1..08e-4 must apply filterMediaListSafeClient across pagination, random, person, collection, universe, spotlight, and similar carousels (found ${safeFilterCallsIn08e})`
  );
  assert.ok(
    stageSrc.includes('const emitTvSyncDetailOpenedOnceClient =') &&
      !stageSrc.includes('}\n        if (typeof window.notifyTvSyncDetailOpenedClient === "function") {\n          window.notifyTvSyncDetailOpenedClient(type, Number(id)'),
    '08f-1 must gate notifyTvSyncDetailOpenedClient behind FSK verification (canPreviewBeforeVerify / post-verify)'
  );
  const mod08g = fs.readFileSync(
    path.join(process.cwd(), 'worker-modules', '08g-tma-js-corrections-wishlist.js'),
    'utf8'
  );
  assert.ok(
    mod08g.includes('function getProfileSafeWishlistItemsClient()') &&
      coreSrc.includes('const profileSafeTotalRaw = list.length;') &&
      coreSrc.includes('window.filterMediaListSafeClient(rawSourceList, state.type || "m")'),
    '08g full-page wishlist, 08c-4 right-menu badges/totalRaw, and 08c-5 hero slides must all enforce profile + tombstone filtering'
  );

  console.log('✓ Item 20: FSK-PIN (incl. FSK ? Fail-Closed across all views), Tombstones & DB-Epoch-Reset, LRU-100 cap, Free-D1 ETag/Coalescing & Request Deduplication verified');
}


export async function testItem21LogoutAndFullSessionResetHardening(): Promise<void> {
  const origFetch = globalThis.fetch;
  const origWindow = (globalThis as any).window;
  const origLocalStorage = (globalThis as any).localStorage;
  const origSessionStorage = (globalThis as any).sessionStorage;
  try {
    const lsStore = new Map<string, string>();
    const ssStore = new Map<string, string>();
    const makeStorage = (map: Map<string, string>) => ({
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(String(k), String(v));
      },
      removeItem: (k: string) => {
        map.delete(String(k));
      },
      clear: () => {
        map.clear();
      },
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
      get length() {
        return map.size;
      },
    });
    const fakeLs = makeStorage(lsStore);
    const fakeSs = makeStorage(ssStore);
    (globalThis as any).localStorage = fakeLs;
    (globalThis as any).sessionStorage = fakeSs;

    const dispatchedEvents: Array<{ type: string; detail: any }> = [];
    (globalThis as any).window = {
      isSecureContext: true,
      location: { origin: 'https://teleport.example', pathname: '/', hash: '', search: '' },
      localStorage: fakeLs,
      sessionStorage: fakeSs,
      Telegram: {
        WebApp: {
          initData: 'user=%7B%22id%22%3A12345%7D&auth_date=1700000000&hash=deadbeef',
        },
      },
      dispatchEvent: (ev: any) => {
        dispatchedEvents.push({ type: String(ev?.type || ''), detail: ev?.detail });
        return true;
      },
      CustomEvent: class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const { TelePortClientKeyring } = await import('../../src/crypto/teleport-keyring.js');

    let fetchCount = 0;
    let resolveDelayedEnv!: (res: Response) => void;
    const delayedEnvPromise = new Promise<Response>((resolve) => {
      resolveDelayedEnv = resolve;
    });

    globalThis.fetch = (async (input: any) => {
      fetchCount += 1;
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url.includes('/api/v1/envelopes/self')) {
        return delayedEnvPromise;
      }
      return new Response(JSON.stringify({ ok: false, error: 'UNEXPECTED_FETCH' }), { status: 500 });
    }) as typeof fetch;

    const kr = new TelePortClientKeyring();
    await kr.init();
    kr.setSessionToken('tok-active-user-1');
    fakeLs.setItem('tp_v1_session_token', 'tok-active-user-1');
    (kr as any).meta.user_hash = 'uh_existing_user_1';
    (kr as any).deviceRevoked = true;
    (kr as any).pendingKeyRotationVersion = 4;
    (kr as any).activeDeviceCountOnServer = 2;
    (kr as any).lastBootstrapError = { code: 'TEST_ERR', message: 'err', status: 500, timestamp: Date.now() };
    (kr as any).lastSelfEnvelopesResult = {
      ok: false,
      notModified: false,
      status: 401,
      receivedCount: 0,
      unwrappedCount: 0,
      unwrapErrors: 0,
      hasLiveAppKey: false,
      deviceRegistered: false,
      retryAfterMs: 0,
      checkedAt: Date.now(),
    };

    // Start an in-flight /api/v1/envelopes/self request BEFORE logout
    const inFlightEnv = kr.refreshSelfEnvelopes({ force: true });

    // User clicks Logout -> explicit logout flag set + clearUserSession()
    fakeSs.setItem('tp_explicit_logout_v1', '1');
    (globalThis as any).window._tpExplicitLogoutActive = true;
    await kr.clearUserSession();

    // Resolve the stale in-flight envelopes response AFTER logout
    resolveDelayedEnv(
      new Response(
        JSON.stringify({
          ok: true,
          user_hash: 'uh_revived_should_be_ignored',
          device_registered: true,
          envelopes: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const inFlightResult = await inFlightEnv;
    assert.strictEqual(inFlightResult, false, 'In-flight refreshSelfEnvelopes must abort after logout');

    // Verify full state reset and no revival from stale response
    assert.strictEqual(kr.getSessionToken(), '');
    assert.strictEqual(kr.getMeta().user_hash, '');
    assert.strictEqual(kr.isDeviceRevoked(), false);
    assert.strictEqual(kr.getPendingKeyRotationVersion(), 0);
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), null);
    assert.strictEqual(kr.getLastBootstrapError(), null);
    assert.strictEqual(kr.getLastSelfEnvelopesResult(), null);
    assert.strictEqual(fakeLs.getItem('tp_v1_session_token'), null);
    assert.strictEqual(kr.isExplicitLogoutActive(), true);

    // Explicit logout must block silent auto-relogin & device fetches even when Telegram.WebApp.initData exists
    const fetchCountBeforeGuards = fetchCount;
    const bootRes = await kr.bootstrapAndAuthenticate();
    assert.strictEqual(bootRes.ok, false, 'bootstrapAndAuthenticate must not auto-relogin during explicit logout');
    const reauthOk = await (kr as any).reauthenticateAutomatically();
    assert.strictEqual(reauthOk, false, 'reauthenticateAutomatically must not auto-relogin during explicit logout');
    let listErr = '';
    try {
      await kr.listMyDevices();
    } catch (e: any) {
      listErr = String(e?.message || e);
    }
    assert.ok(listErr.includes('Bitte zuerst anmelden'), `listMyDevices when logged out must fail cleanly (got: ${listErr})`);
    assert.strictEqual(fetchCount, fetchCountBeforeGuards, 'Explicit logout must prevent all silent auth/device network requests');
    assert.strictEqual(
      dispatchedEvents.filter((e) => e.type === 'tp:v1-session-expired').length,
      0,
      'Explicit logout must not emit spurious tp:v1-session-expired events'
    );
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
    (globalThis as any).sessionStorage = origSessionStorage;
  }

  // Static regression assertions across worker-modules/08*
  const readMod = (name: string) =>
    fs.readFileSync(path.join(process.cwd(), 'worker-modules', name), 'utf8');
  const mod08c1 = readMod('08c-1-tma-js-bootstrap-state-keyring.js');
  const mod08c2 = readMod('08c-2-tma-js-sidebar-filters-media.js');
  const mod08c4 = readMod('08c-4-tma-js-account-2fa-pairing.js');
  const mod08e1 = readMod('08e-1-tma-js-discover-provider-filters.js');
  const mod08j3 = readMod('08j-3-tma-js-admin-history-tools.js');

  assert.ok(
    mod08c1.includes('TP_EXPLICIT_LOGOUT_STORAGE_KEY = "tp_explicit_logout_v1"') &&
      mod08c1.includes('Boolean(refreshRes && refreshRes.ok)') &&
      !mod08c1.includes('Boolean(await refreshTmaSessionSingleFlight())'),
    '08c-1 must define explicit logout flag and check refreshRes.ok instead of object truthiness'
  );
  assert.ok(
    mod08c2.includes('async function loginWithTelegramMiniAppClient(') &&
      mod08c2.includes('Mit Telegram anmelden'),
    '08c-2 must offer explicit 1-click Telegram Mini App re-login when logged out'
  );
  assert.ok(
    mod08c4.includes('function clearInMemoryClientAuthAndDiagnosticsState(') &&
      mod08c4.includes('teleport_v1_catalog_db') &&
      mod08c4.includes('closeDb: true') &&
      mod08c4.includes('?tp_reset=') &&
      !mod08c4.includes('if (!rawInitData) {\\n      state.isAuthenticated = false;'),
    '08c-4 must unconditionally clear auth state on logout and force a clean reload + full IDB wipe on reset'
  );
  assert.ok(
    mod08e1.includes('const explicitLogoutNow = typeof isExplicitLogoutActiveClient === "function" && isExplicitLogoutActiveClient();') &&
      mod08e1.includes('getClientAuthEpochClient() !== authEpoch'),
    '08e-1 must block auto-relogin headers and stale 401 refresh during explicit logout'
  );
  assert.ok(
    mod08j3.includes('function resetTpV1ModalStateOnLogoutClient(') &&
      mod08j3.includes('const bootAuthEpoch = typeof getClientAuthEpochClient === "function"') &&
      mod08j3.includes('Bitte melde dich zuerst an, um deine gekoppelten'),
    '08j-3 must guard initAuthSession against explicit logout / auth epoch races and reset V1 device modal state cleanly'
  );

  console.log('✓ Item 21: Clean Logout, Explicit-Logout Anti-Revival Guards & Full Local Session Reset verified');
}

