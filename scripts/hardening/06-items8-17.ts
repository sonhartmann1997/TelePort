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

export function testItem8AndroidPreNtpCascadeAndBridgeHardening(): void {
  const rootDir = process.cwd();
  const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
  const authKt = fs.readFileSync(path.join(ktDir, 'TeleportAuthClient.kt'), 'utf8');
  const tdKt = fs.readFileSync(path.join(ktDir, 'TdLibManager.kt'), 'utf8');
  const mainKt = readMainActivityKtGroup(rootDir);

  // 1. TeleportAuthClient.fetchDynamicTdLibConfig must rethrow ClockNotSyncedException BEFORE catch (e: IOException)
  {
    const fnStart = authKt.indexOf('suspend fun fetchDynamicTdLibConfig(');
    assert.ok(fnStart >= 0, 'fetchDynamicTdLibConfig not found');
    const fnSlice = authKt.slice(fnStart, fnStart + 1800);
    const clockCatchIdx = fnSlice.indexOf('catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException)');
    const ioCatchIdx = fnSlice.indexOf('catch (e: IOException)');
    assert.ok(
      clockCatchIdx >= 0 && ioCatchIdx > clockCatchIdx,
      'fetchDynamicTdLibConfig must catch and rethrow ClockNotSyncedException before catch (e: IOException)'
    );
    assert.ok(
      fnSlice.slice(clockCatchIdx, ioCatchIdx).includes('throw clockErr'),
      'fetchDynamicTdLibConfig must immediately rethrow clockErr without calling buildOfflineFallbackTdLibConfig()'
    );
  }

  // 2. TdLibManager.ensureStarted & sendFireTvTdlibParameters must NOT swallow ClockNotSyncedException into generic Exception catches
  {
    const ensureFetchIdx = tdKt.indexOf('authClient.fetchDynamicTdLibConfig(serverUrl)');
    assert.ok(ensureFetchIdx >= 0, 'TdLibManager.ensureStarted fetchDynamicTdLibConfig call not found');
    const ensureSlice = tdKt.slice(ensureFetchIdx, ensureFetchIdx + 500);
    const clockIdx = ensureSlice.indexOf('catch (clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException)');
    const genIdx = ensureSlice.indexOf('catch (e: Exception)');
    assert.ok(
      clockIdx >= 0 && genIdx > clockIdx && ensureSlice.slice(clockIdx, genIdx).includes('throw clockErr'),
      'TdLibManager.ensureStarted must rethrow ClockNotSyncedException before catch (e: Exception)'
    );

    const paramsStart = tdKt.indexOf('private suspend fun sendFireTvTdlibParameters()');
    assert.ok(paramsStart >= 0, 'sendFireTvTdlibParameters not found');
    const paramsSlice = tdKt.slice(paramsStart, paramsStart + 900);
    const fetchIdx = paramsSlice.indexOf('authClient.fetchDynamicTdLibConfig()');
    assert.ok(fetchIdx >= 0);
    const afterFetch = paramsSlice.slice(fetchIdx, fetchIdx + 350);
    const cIdx = afterFetch.indexOf('catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException)');
    const eIdx = afterFetch.indexOf('catch (_e: Exception)');
    assert.ok(
      cIdx >= 0 && eIdx > cIdx && afterFetch.slice(cIdx, eIdx).includes('closeClientWithoutWipeForClockSync()'),
      'sendFireTvTdlibParameters must abort via closeClientWithoutWipeForClockSync() when fetchDynamicTdLibConfig throws ClockNotSyncedException'
    );
  }

  // 3. MainActivity TelePortNativeBridge: synchronized scheduler + non-blocking Pre-NTP fast-path + structured CLOCK_NOT_SYNCED JSON
  {
    assert.ok(
      /@Synchronized\n    (?:private|internal) fun scheduleClockSyncBootstrapRetry\(/.test(mainKt),
      'scheduleClockSyncBootstrapRetry must be @Synchronized for concurrent JavaBridge/Main calls'
    );
    const bridgeStart = mainKt.indexOf('inner class TelePortNativeBridge');
    assert.ok(bridgeStart >= 0, 'TelePortNativeBridge not found');
    const bridgeSrc = mainKt.slice(bridgeStart);
    assert.ok(
      bridgeSrc.includes('private fun clockNotSyncedBridgeJson(): String'),
      'TelePortNativeBridge must define clockNotSyncedBridgeJson()'
    );
    const jsonBridgeMethods = [
      'fun getNativeAuthStatus(): String',
      'fun getTgApiCredentialStatus(): String',
      'fun setCustomTgApiCredentials(',
      'fun clearCustomTgApiCredentials(): String',
      'fun getAdminUploaderStatusJson(): String',
      'fun resumeUploadCheckpoint(',
      'fun getLocalMediaDetail(',
    ];
    for (const sig of jsonBridgeMethods) {
      const idx = bridgeSrc.indexOf(sig);
      assert.ok(idx >= 0, `Bridge method not found: ${sig}`);
      const snippet = bridgeSrc.slice(idx, idx + 560);
      assert.ok(
        snippet.includes('if (!keystoreVault.isClockSyncedForKeystore())') &&
          snippet.includes('return clockNotSyncedBridgeJson()'),
        `Bridge method ${sig} must fast-path Pre-NTP with clockNotSyncedBridgeJson()`
      );
    }
    for (const arrSig of ['fun searchLocalCatalog(', 'fun getLocalCatalogPage(']) {
      const idx = bridgeSrc.indexOf(arrSig);
      assert.ok(idx >= 0, `Bridge method not found: ${arrSig}`);
      const snippet = bridgeSrc.slice(idx, idx + 320);
      assert.ok(
        snippet.includes('if (!keystoreVault.isClockSyncedForKeystore())') &&
          snippet.includes('return "[]"'),
        `Bridge method ${arrSig} must fast-path Pre-NTP without blocking JavaBridge`
      );
    }
  }
}


export async function testItem9WorkerBotFailoverAndBestEffortLogging(): Promise<void> {
  const rootDir = path.resolve(process.cwd());
  const guards091 = fs.readFileSync(path.join(rootDir, 'worker-modules', '09-1-teleport-v14-guards.js'), 'utf8');
  const core090 = readWorkerModuleGroup('09-0', rootDir);

  // 1. Static invariants: no silent catch {} in Item 9 targets & token redaction present
  assert.ok(
    guards091.includes('[tpV14AfterApkVerifySuccess] Failed to scrub pairing_sessions after APK verify:') &&
      guards091.includes('[tpV14Delivery] Failed to resolve delivery bot username via getMe:') &&
      guards091.includes('[tpV14Delivery] Failed to touch active_delivery_chunks.last_used_at:') &&
      guards091.includes('[tpV14Delivery] Telegram copyMessage upstream error (failing over):') &&
      guards091.includes('if (upstreamErrorCount > 0)') &&
      guards091.includes('[tpV14Delivery] Best-effort deleteMessages failed:') &&
      guards091.includes('[tpV14Delivery] Best-effort LRU cleanup failed:'),
    '09-1-teleport-v14-guards.js must harden failover and log all Item 9 best-effort catch blocks with token redaction'
  );
  assert.ok(
    core090.includes('[tpV2WebhookInvite] Telegram sendMessage failed:') &&
      core090.includes('[tpV15Airlock] Best-effort deleteMessage failed:') &&
      core090.includes('[tpV1Scheduled] DB unavailable during scheduled tick:') &&
      core090.includes('[tpV1Scheduled] Replication step failed:') &&
      core090.includes('[tpV1Scheduled] Daily cleanup probe failed:') &&
      core090.includes('[tpV1Scheduled] Daily cleanup batch failed:'),
    '09-0-teleport-v1-core.js must log all Item 9 webhook/airlock/scheduled catch blocks'
  );

  // Verify lastErr in airlock + self-heal replication is always redacted before D1 persistence
  const airlockStart = core090.indexOf('async function tpV15RunAirlockReplicationStep(');
  const airlockEnd = core090.indexOf('async function tpV15EncryptBotTokenAtRest(', airlockStart);
  assert.ok(airlockStart > 0 && airlockEnd > airlockStart, 'tpV15RunAirlockReplicationStep must exist');
  const airlockBody = core090.slice(airlockStart, airlockEnd);
  assert.ok(
    airlockBody.includes('signal: tpV1TimeoutSignal(12000)') &&
      airlockBody.includes('lastErr = tpV1RedactBotToken(') &&
      !airlockBody.includes('} catch {}'),
    'tpV15RunAirlockReplicationStep must redact bot tokens in lastErr, set fetch timeout, and avoid bare catch {}'
  );

  const selfHealStart = core090.indexOf('async function tpV15RunSelfHealReplicationStep(');
  const selfHealEnd = core090.indexOf('async function tpV2RedeemInviteToken(', selfHealStart);
  assert.ok(selfHealStart > 0 && selfHealEnd > selfHealStart, 'tpV15RunSelfHealReplicationStep must exist');
  const selfHealBody = core090.slice(selfHealStart, selfHealEnd);
  assert.ok(
    selfHealBody.includes('signal: tpV1TimeoutSignal(12000)') &&
      selfHealBody.includes('lastErr = tpV1RedactBotToken('),
    'tpV15RunSelfHealReplicationStep must redact bot tokens in lastErr and set fetch timeout'
  );

  // 2. Runtime tests against assembled worker module
  const assembled =
    assembleWorkerFromModules() +
    '\nexport { tpV1SignToken, tpV1ComputeUserHash, tpV14HandleRequestSlab, tpV14AfterApkVerifySuccess, tpV15RunSelfHealReplicationStep, runTeleportV1ScheduledTick };\n';
  const tmpPath = path.join(os.tmpdir(), `tp-item9-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');

  let mod: {
    tpV1SignToken: (env: Record<string, unknown>, prefix: string, payload: Record<string, unknown>) => Promise<string>;
    tpV1ComputeUserHash: (env: Record<string, unknown>, tgId: string) => Promise<string>;
    tpV14HandleRequestSlab: (
      req: Request,
      url: URL,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void },
      preParsedBody?: Record<string, unknown> | null
    ) => Promise<Response>;
    tpV14AfterApkVerifySuccess: (rawDb: unknown, userHash: string, deviceId: string) => Promise<void>;
    tpV15RunSelfHealReplicationStep: (
      rawDb: unknown,
      env: Record<string, unknown>,
      options?: Record<string, unknown>
    ) => Promise<Record<string, unknown>>;
    runTeleportV1ScheduledTick: (
      event: Record<string, unknown>,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void }
    ) => Promise<void>;
  };
  try {
    mod = (await import(pathToFileURL(tmpPath).href)) as typeof mod;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const bot0Secret = '111111111:Item9SecretBotZeroTokenABCDEFGHIJ';
  const bot1Secret = '222222222:Item9SecretBotOneTokenKLMNOPQRSTU';
  const replSecret = '333333333:Item9SecretReplTokenVWXYZ01234567';
  const testTgUid = '987654321';
  const testDeviceId = 'dev_item9_tv_01';
  const testSlabId = 'a'.repeat(32);
  const testSlabRoot = 'b'.repeat(64);

  const baseEnv: Record<string, unknown> = {
    USER_ID_PEPPER: 'item9-pepper-secret-0123456789abcdef',
    SESSION_HMAC_SECRET: 'item9-session-secret-0123456789abcdef',
    BOT_TOKEN: bot0Secret,
    BOT_USERNAME: 'delivery_zero',
    DELIVERY_BOT_TOKEN_1: bot1Secret,
    DELIVERY_BOT_USERNAME_1: 'delivery_one',
  };
  const userHash = await mod.tpV1ComputeUserHash(baseEnv, testTgUid);
  const sessionToken = await mod.tpV1SignToken(baseEnv, 'tp1s', {
    uh: userHash,
    did: testDeviceId,
    exp: Date.now() + 60_000,
  });

  const makeSlabMockDb = (startedBotsMask: number, capturedLastErrs: string[] = []) => {
    const prepare = (sql: string) => {
      let boundArgs: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundArgs = args;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM allowed_users u')) {
            return {
              user_hash: userHash,
              role: 'member',
              status: 'active',
              started_bots_mask: startedBotsMask,
              matched_device_id: testDeviceId,
              delivery_tg_hash: userHash,
              device_last_seen_at: Date.now(),
              device_revoked_at: null,
              current_key_version: 1,
              min_write_key_version: 1,
              db_epoch_id: 'epoch_1',
              catalog_revision_id: 1,
            };
          }
          if (sql.includes('FROM device_revocations')) return null;
          if (sql.includes('FROM slabs s JOIN storage_channels')) {
            return {
              slab_id: testSlabId,
              channel_id: '-1001234567890',
              bot_api_message_id: 42,
              slab_root_hex: testSlabRoot,
              key_version: 1,
            };
          }
          if (sql.includes('FROM active_delivery_chunks')) return null;
          if (sql.includes('FROM replication_jobs')) {
            return {
              job_id: 'repl_item9_1',
              source_channel_id: '-1001234567890',
              source_msg_id: 42,
              target_channel_id: '-1001234567891',
              media_id: 'm_100',
              fail_count: 0,
            };
          }
          return null;
        },
        async all() {
          if (sql.includes('FROM sqlite_master')) {
            return {
              results: [
                { name: 'active_delivery_chunks', sql: 'CREATE TABLE active_delivery_chunks (slab_id TEXT, PRIMARY KEY(user_hash, device_id, slab_id))' },
                { name: 'slabs', sql: 'CREATE TABLE slabs (slab_id TEXT PRIMARY KEY)' },
                { name: 'storage_channels', sql: 'CREATE TABLE storage_channels (channel_id TEXT PRIMARY KEY)' },
                { name: 'device_revocations', sql: 'CREATE TABLE device_revocations (device_id TEXT PRIMARY KEY)' },
                { name: 'allowed_users', sql: 'CREATE TABLE allowed_users (user_hash TEXT PRIMARY KEY, started_bots_mask INTEGER)' },
                { name: 'user_devices', sql: 'CREATE TABLE user_devices (device_id TEXT PRIMARY KEY, delivery_tg_hash TEXT)' },
                { name: 'system_meta', sql: 'CREATE TABLE system_meta (id INTEGER PRIMARY KEY)' },
              ],
            };
          }
          if (sql.includes('PRAGMA table_info')) {
            return { results: [{ name: 'slab_id' }, { name: 'started_bots_mask' }, { name: 'delivery_tg_hash' }] };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('UPDATE replication_jobs')) {
            capturedLastErrs.push(String(boundArgs[2] ?? ''));
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    };
    return {
      prepare,
      async batch(stmts: Array<{ run?: () => Promise<unknown>; all?: () => Promise<unknown> }>) {
        const out = [];
        for (const s of stmts) {
          if (typeof s.run === 'function') out.push(await s.run());
          else if (typeof s.all === 'function') out.push(await s.all());
          else out.push({ results: [] });
        }
        return out;
      },
    };
  };

  const origFetch = globalThis.fetch;
  const origWarn = console.warn;
  const warnLogs: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnLogs.push(args.map((a) => String(a)).join(' '));
  };

  try {
    // 2a. Multi-bot failover: Bot 0 throws network error with token in message -> Bot 1 delivers 200 OK
    warnLogs.length = 0;
    const calledBots: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes(bot0Secret)) {
        calledBots.push('bot0');
        throw new TypeError(`fetch failed for https://api.telegram.org/bot${bot0Secret}/copyMessage`);
      }
      if (u.includes(bot1Secret) && u.includes('/copyMessage')) {
        calledBots.push('bot1');
        return new Response(JSON.stringify({ ok: true, result: { message_id: 9002 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }) as typeof fetch;

    const env2a = { ...baseEnv, DB: makeSlabMockDb(3) };
    const req2a = new Request('https://example.test/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
        'X-Device-Id': testDeviceId,
      },
      body: JSON.stringify({ slab_id: testSlabId, target_chat_id: testTgUid }),
    });
    const waitPromises: Promise<unknown>[] = [];
    const res2a = await mod.tpV14HandleRequestSlab(req2a, new URL(req2a.url), env2a, {
      waitUntil(p: Promise<unknown>) {
        waitPromises.push(p);
      },
    });
    await Promise.allSettled(waitPromises);
    const json2a = (await res2a.json()) as Record<string, unknown>;
    assert.strictEqual(res2a.status, 200, `Bot failover should succeed with 200 OK, got ${res2a.status}: ${JSON.stringify(json2a)}`);
    assert.deepStrictEqual(calledBots, ['bot0', 'bot1'], 'executeSlabDelivery must fail over from bot0 to bot1 on fetch throw');
    assert.strictEqual(json2a.bot_slot, 1, 'Delivered bot_slot must be failover bot 1');
    assert.strictEqual(json2a.bot_username, 'delivery_one', 'Delivered bot_username must be delivery_one');
    assert.ok(
      warnLogs.some((l) => l.includes('[tpV14Delivery] Telegram copyMessage upstream error (failing over):') && l.includes('<REDACTED>')),
      'Upstream failover warning must be logged with redacted bot token'
    );
    assert.ok(
      !warnLogs.some((l) => l.includes(bot0Secret)),
      'Failover warning log must NEVER leak bot0 raw token'
    );

    // 2b. Bot 0 returns 403 (unstarted) + Bot 1 throws network error -> 502 TELEGRAM_UPSTREAM_UNREACHABLE (NOT 403)
    warnLogs.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes(bot0Secret)) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new TypeError(`network reset https://api.telegram.org/bot${bot1Secret}/copyMessage`);
    }) as typeof fetch;

    const env2b = { ...baseEnv, DB: makeSlabMockDb(3) };
    const req2b = new Request('https://example.test/api/v1/stream/request-slab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
        'X-Device-Id': testDeviceId,
      },
      body: JSON.stringify({ slab_id: testSlabId, target_chat_id: testTgUid, force_refresh: true }),
    });
    const res2b = await mod.tpV14HandleRequestSlab(req2b, new URL(req2b.url), env2b, {
      waitUntil() {},
    });
    const json2b = (await res2b.json()) as Record<string, unknown>;
    assert.strictEqual(res2b.status, 502, `403 + upstream error must return 502, got ${res2b.status}`);
    assert.strictEqual(json2b.error, 'TELEGRAM_UPSTREAM_UNREACHABLE', 'Error must be TELEGRAM_UPSTREAM_UNREACHABLE instead of misleading 403');
    assert.ok(!warnLogs.some((l) => l.includes(bot1Secret)), 'Failover warning must NEVER leak bot1 raw token');

    // 2c. tpV14AfterApkVerifySuccess: transient D1 error logs warning & resolves; daily write limit rethrows
    warnLogs.length = 0;
    const transientErrDb = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => {
        throw new Error('D1_TRANSIENT_BUSY');
      },
    };
    await mod.tpV14AfterApkVerifySuccess(transientErrDb, userHash, testDeviceId);
    assert.ok(
      warnLogs.some((l) => l.includes('[tpV14AfterApkVerifySuccess] Failed to scrub pairing_sessions after APK verify:')),
      'tpV14AfterApkVerifySuccess must warn on non-daily-limit D1 error'
    );

    const quotaErrDb = {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => {
        throw new Error('D1_ERROR: exceeded daily write limit');
      },
    };
    let quotaThrew = false;
    try {
      await mod.tpV14AfterApkVerifySuccess(quotaErrDb, userHash, testDeviceId);
    } catch {
      quotaThrew = true;
    }
    assert.ok(quotaThrew, 'tpV14AfterApkVerifySuccess must rethrow D1 daily write limit errors');

    // 2d. tpV15RunSelfHealReplicationStep: fetch error containing bot token is redacted before D1 last_error
    const capturedLastErrs: string[] = [];
    globalThis.fetch = (async () => {
      throw new TypeError(`connect ECONNRESET https://api.telegram.org/bot${replSecret}/copyMessage`);
    }) as typeof fetch;
    const replRes = await mod.tpV15RunSelfHealReplicationStep(
      makeSlabMockDb(1, capturedLastErrs),
      { ...baseEnv, BOT_TOKEN: replSecret },
      { bypassPacing: true }
    );
    assert.strictEqual(replRes.processed, false, 'Replication step should mark failure when fetch throws');
    assert.ok(
      String(replRes.error || '').includes('<REDACTED>') && !String(replRes.error || '').includes(replSecret),
      'Replication step return error must redact bot token'
    );
    assert.ok(
      capturedLastErrs.length === 1 &&
        capturedLastErrs[0].includes('<REDACTED>') &&
        !capturedLastErrs[0].includes(replSecret),
      'Replication step D1 last_error must redact bot token before persistence'
    );

    // 2e. runTeleportV1ScheduledTick: logs warning on cleanup probe error instead of silent catch {}
    warnLogs.length = 0;
    const baseScheduledDb = makeSlabMockDb(1);
    const failingCleanupDb = {
      prepare: (sql: string) => {
        if (sql.includes('SELECT (SELECT last_cleanup_at')) {
          return {
            bind: () => ({
              first: async () => {
                throw new Error('D1_CLEANUP_PROBE_FAIL');
              },
            }),
          };
        }
        return baseScheduledDb.prepare(sql);
      },
      batch: baseScheduledDb.batch,
    };
    await mod.runTeleportV1ScheduledTick(
      { scheduledTime: Date.UTC(2026, 0, 1, 3, 5, 0), forceCleanup: true },
      { ...baseEnv, DB: failingCleanupDb },
      { waitUntil() {} }
    );
    assert.ok(
      warnLogs.some((l) => l.includes('[tpV1Scheduled] Daily cleanup probe failed:')),
      `runTeleportV1ScheduledTick must log warning when daily cleanup probe fails (got: ${JSON.stringify(warnLogs)})`
    );
  } finally {
    globalThis.fetch = origFetch;
    console.warn = origWarn;
  }
}


export async function testItem10PreTryKeyWindowHardening(): Promise<void> {
  const rootDir = path.resolve(process.cwd());
  const keyringSrc = fs.readFileSync(path.join(rootDir, 'src', 'crypto', 'teleport-keyring.ts'), 'utf8');
  const uploaderSrc = fs.readFileSync(
    path.join(
      rootDir,
      'android-app',
      'app',
      'src',
      'main',
      'java',
      'com',
      'teleport',
      'app',
      'TdLibSinglePassUploader.kt'
    ),
    'utf8'
  );

  // 1. Static invariants on src/crypto/teleport-keyring.ts
  assert.ok(
    keyringSrc.includes('async function withExactSecretBuffer<T>(') &&
      keyringSrc.includes('withExactSecretBuffer(passBytes, (passBuf) =>') &&
      keyringSrc.includes('withExactSecretBuffer(plainBytes, (plainBuf) =>'),
    'teleport-keyring.ts must zero transient ArrayBuffer copies via withExactSecretBuffer in recovery crypto'
  );

  const setKeyStart = keyringSrc.indexOf('public setMonotonicLiveAppKey(');
  const setKeyEnd = keyringSrc.indexOf('public verifyAndUpdateMonotonicKeyVersion(', setKeyStart);
  assert.ok(setKeyStart > 0 && setKeyEnd > setKeyStart, 'setMonotonicLiveAppKey must exist');
  const setKeyBody = keyringSrc.slice(setKeyStart, setKeyEnd);
  assert.ok(
    setKeyBody.includes('const isStringInput = typeof keyBytes === \'string\';') &&
      setKeyBody.includes('if (isStringInput && !transferred)') &&
      setKeyBody.includes('bytes?.fill(0);'),
    'setMonotonicLiveAppKey must zero decoded string key bytes in finally on invalid length or error'
  );

  const genDevStart = keyringSrc.indexOf('let edPriv: Uint8Array | null = null;');
  assert.ok(genDevStart > 0, 'teleport-keyring.ts must declare edPriv as null before try');
  assert.ok(
    keyringSrc.includes('let primaryUserPayload: Uint8Array | null = null;') &&
      keyringSrc.includes('primaryUserPayload?.fill(0);') &&
      keyringSrc.includes('let phoneEphPrivBytes: Uint8Array | null = null;') &&
      keyringSrc.includes('phoneEphPrivBytes?.fill(0);'),
    'teleport-keyring.ts must keep primaryUserPayload and phoneEphPrivBytes inside try/finally'
  );

  const unwrapAppStart = keyringSrc.indexOf('const unwrapAppEntry = async (');
  const unwrapAppEnd = keyringSrc.indexOf('if (Array.isArray(envelopes))', unwrapAppStart);
  assert.ok(unwrapAppStart > 0 && unwrapAppEnd > unwrapAppStart, 'unwrapAppEntry must exist');
  const unwrapAppBody = keyringSrc.slice(unwrapAppStart, unwrapAppEnd);
  assert.ok(
    unwrapAppBody.includes('let transferred = false;') &&
      unwrapAppBody.includes('if (!transferred)') &&
      unwrapAppBody.includes('unwrapped.plaintext.fill(0);'),
    'unwrapAppEntry must zero unwrapped.plaintext in finally if setMonotonicLiveAppKey throws'
  );

  // 2. Runtime verification on TeleportKeyringManager + recovery bundle round-trip
  const keyringMod = await import(pathToFileURL(path.join(rootDir, 'src', 'crypto', 'teleport-keyring.ts')).href);
  const km = new keyringMod.TelePortClientKeyring();
  let invalidLenThrew = false;
  try {
    km.setMonotonicLiveAppKey(1, 'AQIDBA'); // 4 bytes != 32
  } catch (err: unknown) {
    invalidLenThrew = String((err as Error)?.message || '').includes('Ungültige Live-App-Key-Länge');
  }
  assert.ok(invalidLenThrew, 'setMonotonicLiveAppKey must reject invalid-length Base64URL key strings');
  assert.strictEqual(km.getHighestSeenKeyVersion(), 0, 'Rejected key must not advance highest_seen_key_version');

  const testRecoveryPayload = {
    schema: 'teleport-v1-recovery' as const,
    created_at: Date.now(),
    user_hash: 'u_item10_test',
    user_private_key_b64u: 'A'.repeat(43),
    live_app_keys: { '1': 'B'.repeat(43) },
    highest_seen_key_version: 1,
    pinned_admin_ed25519_pubkey: 'C'.repeat(43),
  };
  const encryptedRecovery = await keyringMod.encryptRecoveryBundleWithPassphrase(
    testRecoveryPayload,
    'Item10-Strong-Recovery-Passphrase!'
  );
  assert.ok(encryptedRecovery.startsWith('TPR1-'), 'Encrypted recovery bundle must have TPR1- prefix');
  const decryptedRecovery = await keyringMod.decryptRecoveryBundleWithPassphrase(
    encryptedRecovery,
    'Item10-Strong-Recovery-Passphrase!'
  );
  assert.strictEqual(decryptedRecovery.user_hash, 'u_item10_test', 'Recovery bundle round-trip must succeed');

  // 3. Static invariants on TdLibSinglePassUploader.kt
  const pbkdf2Start = uploaderSrc.indexOf('private fun pbkdf2HmacSha256Fallback32(');
  const pbkdf2End = uploaderSrc.indexOf('private fun derivePassphraseWrapKey(', pbkdf2Start);
  assert.ok(pbkdf2Start > 0 && pbkdf2End > pbkdf2Start, 'pbkdf2HmacSha256Fallback32 must exist');
  const pbkdf2Body = uploaderSrc.slice(pbkdf2Start, pbkdf2End);
  assert.ok(
    pbkdf2Body.includes('var passwordBytes: ByteArray? = null') &&
      pbkdf2Body.includes('var saltBlock: ByteArray? = null') &&
      pbkdf2Body.includes('var out: ByteArray? = null') &&
      pbkdf2Body.includes('var completed = false') &&
      pbkdf2Body.includes('if (!completed)') &&
      pbkdf2Body.includes('out?.let { Arrays.fill(it, 0.toByte()) }'),
    'pbkdf2HmacSha256Fallback32 must close pre-try windows and zero partial out buffer on exception'
  );

  const commitStart = uploaderSrc.indexOf('private suspend fun commitEncryptedCatalogAndSourcesToAdminBatch(');
  const commitEnd = uploaderSrc.indexOf('fun prepareAndSaveInitialCheckpoint(', commitStart);
  assert.ok(commitStart > 0 && commitEnd > commitStart, 'commitEncryptedCatalogAndSourcesToAdminBatch must exist');
  const commitBody = uploaderSrc.slice(commitStart, commitEnd);
  const catalogDbIdx = commitBody.indexOf('val localDb = TelePortApplication.from(appContext).catalogDb');
  const tryIdx = commitBody.indexOf('try {');
  const fetchLiveKeyIdx = commitBody.indexOf('activeLiveAppKey = keystoreVault.getLiveAppKey(activeKeyVersion)');
  assert.ok(
    catalogDbIdx > 0 && tryIdx > catalogDbIdx && fetchLiveKeyIdx > tryIdx,
    'commitEncryptedCatalogAndSourcesToAdminBatch must resolve catalogDb before try and fetch activeLiveAppKey inside try'
  );
  assert.ok(
    commitBody.includes('if (prev !== refreshedKey)') &&
      commitBody.includes('activeLiveAppKey?.let { Arrays.fill(it, 0.toByte()) }'),
    'commitEncryptedCatalogAndSourcesToAdminBatch must guard key swap and zero activeLiveAppKey in finally'
  );

  const unlockStart = uploaderSrc.indexOf('val cipherWithTag = envelope.copyOfRange(headerLen, envelope.size)');
  const unlockEnd = uploaderSrc.indexOf('fun signAdminRequest(', unlockStart);
  assert.ok(unlockStart > 0 && unlockEnd > unlockStart, 'unlockFromDisk body must exist');
  const unlockBody = uploaderSrc.slice(unlockStart, unlockEnd);
  assert.ok(
    unlockBody.includes('var wrapKey: ByteArray? = null') &&
      unlockBody.indexOf('derivePassphraseWrapKey(') > unlockBody.indexOf('try {') &&
      unlockBody.includes('wrapKey?.let { Arrays.fill(it, 0.toByte()) }'),
    'unlockFromDisk must derive wrapKey inside try and zero it in finally'
  );

  const genZoneStart = uploaderSrc.indexOf('fun generateFreshZoneStreamEncryption(');
  const genZoneEnd = uploaderSrc.indexOf('fun isCheckpointCompatibleWithSource(', genZoneStart);
  assert.ok(genZoneStart > 0 && genZoneEnd > genZoneStart, 'generateFreshZoneStreamEncryption must exist');
  const genZoneBody = uploaderSrc.slice(genZoneStart, genZoneEnd);
  assert.ok(
    genZoneBody.includes('nonce8?.let { Arrays.fill(it, 0.toByte()) }') &&
      genZoneBody.includes('if (!completed)') &&
      genZoneBody.includes('streamKey?.let { Arrays.fill(it, 0.toByte()) }'),
    'generateFreshZoneStreamEncryption must zero temporary nonce8 and zero streamKey on failure'
  );

  const freshKeyIdx = uploaderSrc.indexOf('val freshKeyIv = TeleportCrypto.generateStreamKeyIv()');
  assert.ok(freshKeyIdx > 0, 'loadOrInitializeCheckpoint must generate freshKeyIv');
  const freshKeySnippet = uploaderSrc.slice(freshKeyIdx, freshKeyIdx + 420);
  assert.ok(
    freshKeySnippet.includes('try {') &&
      freshKeySnippet.includes('finally {') &&
      freshKeySnippet.includes('Arrays.fill(freshKeyIv.streamKey, 0.toByte())'),
    'loadOrInitializeCheckpoint must zero freshKeyIv inside finally'
  );
}


export function testItem11ServerSwitchTofuAndCheckpointPreNtpHardening(): void {
  const rootDir = path.resolve(process.cwd());
  const ktDir = path.join(rootDir, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app');
  const mainKt = readMainActivityKtGroup(rootDir);
  const uploaderKt = fs.readFileSync(path.join(ktDir, 'TdLibSinglePassUploader.kt'), 'utf8');
  const serverCfgKt = fs.readFileSync(path.join(ktDir, 'ServerConfigStore.kt'), 'utf8');

  // 1. Server switch TOFU pin reset must fail closed on ClockNotSyncedException or Keystore error
  const serverSwitchStart = mainKt.indexOf('ServerConfigStore.testServerReachability(');
  assert.ok(serverSwitchStart > 0, 'MainActivity must define server switch reachability check');
  const switchIdx = mainKt.indexOf('keystoreVault.resetTofuPinForServerSwitch()', serverSwitchStart);
  assert.ok(switchIdx > serverSwitchStart, 'MainActivity must call keystoreVault.resetTofuPinForServerSwitch() on server switch');
  const switchSnippet = mainKt.slice(switchIdx - 600, switchIdx + 2000);
  assert.ok(
    switchSnippet.includes('var tofuResetClockNotSynced = false') &&
      switchSnippet.includes('var tofuResetFailureMsg: String? = null') &&
      switchSnippet.includes('if (ok && tofuResetFailureMsg == null)') &&
      switchSnippet.includes('else if (ok && tofuResetFailureMsg != null)') &&
      switchSnippet.includes('if (tofuResetClockNotSynced)') &&
      switchSnippet.includes('scheduleClockSyncBootstrapRetry()'),
    'MainActivity server switch must NOT save new server URL when resetTofuPinForServerSwitch fails (fail closed)'
  );
  assert.ok(
    !switchSnippet.includes('} catch (_e: Exception) {}'),
    'MainActivity server switch must never silently swallow Keystore exceptions during TOFU reset'
  );

  // 2. Tri-state CheckpointResumeResult across resumeUploadCheckpointById, native dialog, and JS bridge
  assert.ok(
    /(?:private|internal) enum class CheckpointResumeResult/.test(mainKt) &&
      mainKt.includes('RESUMED,') &&
      mainKt.includes('NOT_FOUND_OR_INVALID,') &&
      mainKt.includes('CLOCK_NOT_SYNCED'),
    'MainActivity must define tri-state CheckpointResumeResult enum'
  );
  const resumeFnStart = mainKt.indexOf('fun resumeUploadCheckpointById(jobId: String): CheckpointResumeResult');
  const resumeFnEnd = mainKt.indexOf('fun openSafeExternalIntent(', resumeFnStart);
  assert.ok(resumeFnStart > 0 && resumeFnEnd > resumeFnStart, 'resumeUploadCheckpointById must return CheckpointResumeResult');
  const resumeFnBody = mainKt.slice(resumeFnStart, resumeFnEnd);
  assert.ok(
    resumeFnBody.includes('if (!keystoreVault.isClockSyncedForKeystore())') &&
      resumeFnBody.includes('scheduleClockSyncBootstrapRetry()') &&
      resumeFnBody.includes('return CheckpointResumeResult.CLOCK_NOT_SYNCED') &&
      resumeFnBody.includes('catch (_clockErr: ClockNotSyncedException)') &&
      resumeFnBody.indexOf('TdLibUploadWorker.enqueueUploadJob(') < resumeFnBody.indexOf('catch (_clockErr: ClockNotSyncedException)'),
    'resumeUploadCheckpointById must guard both loadEncryptedCheckpoint and enqueueUploadJob against ClockNotSyncedException'
  );

  // Native Upload-Dialog checkpoint listing + resume click must distinguish Pre-NTP
  const reloadCpStart = mainKt.indexOf('fun reloadCheckpointsInPlace()');
  const reloadCpEnd = mainKt.indexOf('val deleteBtn = createCinemaButton("Checkpoint verwerfen"', reloadCpStart);
  assert.ok(reloadCpStart > 0 && reloadCpEnd > reloadCpStart, 'reloadCheckpointsInPlace must exist');
  const reloadCpBody = mainKt.slice(reloadCpStart, reloadCpEnd);
  assert.ok(
    reloadCpBody.includes('var checkpointsClockNotSynced = false') &&
      reloadCpBody.includes('catch (_clockErr: ClockNotSyncedException)') &&
      reloadCpBody.includes('if (checkpointsClockNotSynced)') &&
      reloadCpBody.includes('CheckpointResumeResult.CLOCK_NOT_SYNCED'),
    'Native upload dialog must distinguish Pre-NTP from empty/corrupt checkpoints'
  );

  // JS Bridge resumeUploadCheckpoint must map CLOCK_NOT_SYNCED -> clockNotSyncedBridgeJson()
  const bridgeResumeStart = mainKt.indexOf('fun resumeUploadCheckpoint(jobId: String?): String');
  const bridgeResumeEnd = mainKt.indexOf('fun searchLocalCatalog(', bridgeResumeStart);
  assert.ok(bridgeResumeStart > 0 && bridgeResumeEnd > bridgeResumeStart, 'JS bridge resumeUploadCheckpoint must exist');
  const bridgeResumeBody = mainKt.slice(bridgeResumeStart, bridgeResumeEnd);
  assert.ok(
    bridgeResumeBody.includes('CheckpointResumeResult.CLOCK_NOT_SYNCED ->') &&
      bridgeResumeBody.includes('clockNotSyncedBridgeJson()'),
    'JS bridge resumeUploadCheckpoint must return clockNotSyncedBridgeJson() on CLOCK_NOT_SYNCED'
  );

  // 3. TdLibSinglePassUploader: loadEncryptedCheckpoint Pre-NTP secondary guard & listActiveCheckpoints clock check
  const loadCpStart = uploaderKt.indexOf('fun loadEncryptedCheckpoint(jobId: String): UploadResumeCheckpoint?');
  const loadCpEnd = uploaderKt.indexOf('fun deleteCheckpoint(jobId: String)', loadCpStart);
  assert.ok(loadCpStart > 0 && loadCpEnd > loadCpStart, 'loadEncryptedCheckpoint must exist');
  const loadCpBody = uploaderKt.slice(loadCpStart, loadCpEnd);
  assert.ok(
    loadCpBody.includes('if (!keystoreVault.isClockSyncedForKeystore())') &&
      loadCpBody.includes('throw TeleportKeystoreVault.Companion.ClockNotSyncedException(') &&
      loadCpBody.includes('Log.w(TAG, "Failed to decrypt upload checkpoint for jobId=$jobId (${e.javaClass.simpleName})")'),
    'loadEncryptedCheckpoint must convert Pre-NTP exceptions to ClockNotSyncedException and log genuine failures without secrets'
  );

  const listCpStart = uploaderKt.indexOf('fun listActiveCheckpoints(): List<UploadResumeCheckpoint>');
  const listCpEnd = uploaderKt.indexOf('suspend fun executeUploadOrMirrorJob(', listCpStart);
  assert.ok(listCpStart > 0 && listCpEnd > listCpStart, 'listActiveCheckpoints must exist');
  const listCpBody = uploaderKt.slice(listCpStart, listCpEnd);
  assert.ok(
    listCpBody.includes('if (cpFiles.isEmpty()) return emptyList()') &&
      listCpBody.includes('keystoreVault.ensureClockValidForExternalKeystore()'),
    'listActiveCheckpoints must short-circuit when no files exist and validate clock once before iterating'
  );

  // 4. ServerConfigStore: 3xx same-origin reachability check records Date header
  const redirIdx = serverCfgKt.indexOf('if (code in 300..399)');
  const redirEnd = serverCfgKt.indexOf('if (code in 200..299)', redirIdx);
  assert.ok(redirIdx > 0 && redirEnd > redirIdx, 'testServerReachability must handle 3xx responses');
  const redirSnippet = serverCfgKt.slice(redirIdx, redirEnd);
  assert.ok(
    redirSnippet.includes('if (headerDateMs > 0L)') &&
      redirSnippet.includes('TeleportAuthClient.recordServerTimeMs(headerDateMs, localNowMs)'),
    'ServerConfigStore.testServerReachability must record Date header on validated same-origin 3xx responses'
  );
}


export function testItem12GitleaksEntropyCleanliness(): void {
  const rootDir = path.resolve(process.cwd());
  const shannonEntropy = (s: string): number => {
    const counts = new Map<string, number>();
    for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
    let h = 0;
    for (const n of counts.values()) {
      const p = n / s.length;
      h -= p * Math.log2(p);
    }
    return h;
  };
  const collectFiles = (dir: string, out: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collectFiles(full, out);
      else if (/\.(kt|ts|js)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  const files: string[] = [
    ...fs
      .readdirSync(path.join(rootDir, 'worker-modules'))
      .filter((f) => /^09-.*\.js$/.test(f))
      .map((f) => path.join(rootDir, 'worker-modules', f)),
    ...collectFiles(path.join(rootDir, 'src', 'crypto')),
    ...collectFiles(path.join(rootDir, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app')),
  ];

  const secretIdentRx =
    /\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|AUTH|PASS|PIN)[A-Z0-9_]*)\s*(?::\s*String\s*)?=\s*["']([^"']{8,})["']/g;
  const violations: string[] = [];

  for (const filePath of files) {
    const rel = path.relative(rootDir, filePath);
    const lines = fs.readFileSync(filePath, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      secretIdentRx.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = secretIdentRx.exec(line)) !== null) {
        const h = shannonEntropy(m[2]);
        if (h > 3.45) {
          violations.push(`${rel}:${idx + 1} ${m[1]} (entropy=${h.toFixed(3)})`);
        }
      }
    });
  }

  assert.deepStrictEqual(
    violations,
    [],
    `Found Gitleaks borderline/high-entropy secret-like constants (>3.45 bits/char): ${violations.join(', ')}`
  );
}


export async function testItem13BrowserSyncCursorGuardAndAutoResync(): Promise<void> {
  const rootDir = path.resolve(process.cwd());
  const keyringSrc = fs.readFileSync(path.join(rootDir, 'src', 'crypto', 'teleport-keyring.ts'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(rootDir, 'src', 'catalog', 'teleport-catalog-sync.ts'), 'utf8');
  const coreCatalogJs = readWorkerModuleGroup('08c', rootDir);
  const diagJs = readWorkerModuleGroup('08j', rootDir);

  // 1. Static UI & Zero-Leak invariants
  assert.ok(
    coreCatalogJs.includes('Katalog wird lokal entschlüsselt: ') &&
      coreCatalogJs.includes('Katalog vollständig neu synchronisieren') &&
      coreCatalogJs.includes('forceFullTeleportCatalogResyncClient') &&
      coreCatalogJs.includes('tp:v1-catalog-sync-progress'),
    '08c-tma-js-core-catalog.js must render sync progress bar and 1-click full catalog resync button'
  );
  assert.ok(
    !coreCatalogJs.includes('TelePortCatalog.syncCatalog('),
    '08c-tma-js-core-catalog.js login hooks must use syncCatalogDelta instead of missing syncCatalog'
  );
  assert.ok(
    diagJs.includes('importTpV1ManualLiveAppKeyClient') &&
      diagJs.includes('if (keyInp) keyInp.value = ""'),
    '08j-tma-js-admin-diagnostics.js must provide Zero-Leak manual Live-App-Key import and clear inputs'
  );
  const progressFnStart = coreCatalogJs.indexOf('function renderTeleportCatalogSyncProgressHtmlClient(');
  const progressFnEnd = coreCatalogJs.indexOf('function renderTeleportStatusAmpelHtmlClient(', progressFnStart);
  assert.ok(progressFnStart > 0 && progressFnEnd > progressFnStart, 'sync progress helpers must exist');
  const progressFnSlice = coreCatalogJs.slice(progressFnStart, progressFnEnd);
  assert.ok(
    !/\.(?:innerHTML|outerHTML)\b/.test(progressFnSlice),
    'sync progress DOM updates must never use innerHTML or outerHTML'
  );
  assert.ok(
    syncSrc.includes('rowKeyCopy.fill(0)') &&
      keyringSrc.includes('public async importManualLiveAppKey('),
    'sync engine must zero transient rowKeyCopy buffers and keyring must expose importManualLiveAppKey'
  );

  // 2. Runtime tests: cursor protection, auto self-resync on key import, poisoned 304 self-heal, zero-leak progress
  const cryptoMod = await import(pathToFileURL(path.join(rootDir, 'src', 'crypto', 'teleport-crypto.ts')).href);
  const keyringMod = await import(pathToFileURL(path.join(rootDir, 'src', 'crypto', 'teleport-keyring.ts')).href);
  const syncMod = await import(pathToFileURL(path.join(rootDir, 'src', 'catalog', 'teleport-catalog-sync.ts')).href);

  const liveKeyV1 = new Uint8Array(32);
  for (let i = 0; i < 32; i++) liveKeyV1[i] = (i * 7 + 19) & 0xff;
  const liveKeyV1B64u = cryptoMod.bytesToBase64Url(liveKeyV1);

  const encRow1 = await cryptoMod.encryptGcmJsonV2(
    liveKeyV1,
    { title: 'Secret Zero-Knowledge Film One', year: 2025, genres: ['Sci-Fi'] },
    cryptoMod.buildCatalogAadV2('m_101', 1, 140281),
    cryptoMod.BUCKET_SIZE_CATALOG
  );
  const encRow2 = await cryptoMod.encryptGcmJsonV2(
    liveKeyV1,
    { title: 'Secret Zero-Knowledge Film Two', year: 2026, genres: ['Drama'] },
    cryptoMod.buildCatalogAadV2('m_102', 1, 140282),
    cryptoMod.BUCKET_SIZE_CATALOG
  );

  const requestedUrls: string[] = [];
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);
      if (urlStr.includes('/api/v1/envelopes/self')) {
        return new Response(JSON.stringify({ ok: true, envelopes: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('/api/catalog/sync')) {
        const parsed = new URL(urlStr, 'https://teleport.example');
        const reqRev = Number(parsed.searchParams.get('cursor_rev') || '0');
        const inm = new Headers(init?.headers || {}).get('If-None-Match') || '';
        if (reqRev >= 140282 || inm === 'W/"tp1-epoch1-140282-head"') {
          return new Response(null, {
            status: 304,
            headers: { 'X-DB-Epoch-Id': 'epoch1', ETag: 'W/"tp1-epoch1-140282-head"' },
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            db_epoch_id: 'epoch1',
            catalog_head_rev: 140282,
            head_etag: 'W/"tp1-epoch1-140282-head"',
            current_key_version: 1,
            has_more: false,
            rows: [
              {
                media_id: 'm_101',
                tmdb_id: 101,
                media_type: 'movie',
                revision_id: 140281,
                key_version: 1,
                is_deleted: 0,
                encrypted_meta_b64u: encRow1,
                updated_at: Date.now(),
              },
              {
                media_id: 'm_102',
                tmdb_id: 102,
                media_type: 'movie',
                revision_id: 140282,
                key_version: 1,
                is_deleted: 0,
                encrypted_meta_b64u: encRow2,
                updated_at: Date.now(),
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'X-DB-Epoch-Id': 'epoch1',
              ETag: 'W/"tp1-epoch1-140282-head"',
            },
          }
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    }) as typeof fetch;

    // Case A: Browser logs in and syncs BEFORE Live-App-Key is imported
    const kr = new keyringMod.TelePortClientKeyring();
    await kr.init();
    const engine = new syncMod.TelePortCatalogSyncEngine(kr);
    await engine.init();

    const beforeKeyRes = await engine.syncCatalogDelta();
    assert.strictEqual(beforeKeyRes.cursorRev, 0, 'cursor_rev MUST remain 0 when no Live-App-Key is present');
    assert.strictEqual(beforeKeyRes.totalLocal, 0, '0 titles decrypted before key import');
    assert.strictEqual(beforeKeyRes.blockedByMissingKey, true, 'Sync before key import must flag blockedByMissingKey');

    // Case B: Manual Live-App-Key import MUST automatically trigger self-resync from 0
    await kr.importManualLiveAppKey(liveKeyV1B64u, 1);
    // Allow microtask/async auto-resync listener to complete
    await engine.handleLiveAppKeyAvailable({ keyVersions: [1], highestKeyVersion: 1, source: 'test_wait' });
    // Wait briefly if syncInFlight was kicked off by the keyring listener
    for (let i = 0; i < 20 && engine.getAllCatalogItems().length < 2; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.strictEqual(
      engine.getAllCatalogItems().length,
      2,
      'Importing Live-App-Key must automatically reset cursor to 0 and decrypt all catalog titles'
    );

    // Ensure no Live-App-Key ever leaked into any query parameter
    for (const u of requestedUrls) {
      assert.ok(!u.includes(liveKeyV1B64u), 'Live-App-Key must NEVER appear in request URLs');
    }

    // Case C: Existing poisoned cursor (cursor_rev=140282 + 0 local titles + valid key) self-heals instead of hanging on 304
    const kr2 = new keyringMod.TelePortClientKeyring();
    await kr2.init();
    kr2.setMonotonicLiveAppKey(1, liveKeyV1.slice());
    const engine2 = new syncMod.TelePortCatalogSyncEngine(kr2);
    await engine2.init();
    // Simulate pre-existing poisoned cursor_rev=140282 + ETag with 0 local items
    const anyEngine2 = engine2 as unknown as {
      setMetaValue: (k: string, v: string | number | boolean) => Promise<void>;
    };
    await anyEngine2.setMetaValue('catalog_cursor_rev', 140282);
    await anyEngine2.setMetaValue('catalog_etag', 'W/"tp1-epoch1-140282-head"');
    const healRes = await engine2.syncCatalogDelta();
    assert.strictEqual(healRes.ok, true, 'Poisoned cursor self-heal must succeed');
    assert.strictEqual(healRes.notModified, false, 'Poisoned cursor must NOT stay stuck on 304');
    assert.strictEqual(engine2.getAllCatalogItems().length, 2, 'Poisoned cursor self-heal must decrypt all 2 titles');

    // Case D: Key-rotation v2 row with only v1 key locally must NOT advance cursor past v2 row
    const encRowV2 = await cryptoMod.encryptGcmJsonV2(
      liveKeyV1,
      { title: 'Future V2 Film', year: 2027 },
      cryptoMod.buildCatalogAadV2('m_200', 2, 140300),
      cryptoMod.BUCKET_SIZE_CATALOG
    );
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/api/v1/envelopes/self')) {
        return new Response(JSON.stringify({ ok: true, envelopes: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          db_epoch_id: 'epoch1',
          catalog_head_rev: 140300,
          head_etag: 'W/"tp1-epoch1-140300-head"',
          current_key_version: 2,
          has_more: false,
          rows: [
            {
              media_id: 'm_200',
              tmdb_id: 200,
              media_type: 'movie',
              revision_id: 140300,
              key_version: 2,
              is_deleted: 0,
              encrypted_meta_b64u: encRowV2,
              updated_at: Date.now(),
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const rotRes = await engine2.syncCatalogDelta();
    assert.strictEqual(rotRes.blockedByMissingKey, true, 'Missing key_version=2 must block cursor advancement');
    assert.strictEqual(rotRes.cursorRev, 140282, 'cursor_rev must stop at 140282 and NEVER jump to 140300 without v2 key');

    // Progress state must never leak plaintext titles
    const progStateStr = JSON.stringify(engine2.getSyncProgressState());
    assert.ok(
      !progStateStr.includes('Secret Zero-Knowledge Film') && !progStateStr.includes(liveKeyV1B64u),
      'Sync progress state must never contain plaintext titles or Live-App-Key material'
    );
  } finally {
    liveKeyV1.fill(0);
    globalThis.fetch = origFetch;
  }
}


export async function testItem14VipStreamsZeroKnowledgeAndFallbackHardening(): Promise<void> {
  // 1. Assembled worker gzip budget (< 1 MiB) + live runtime test for onlyVip=1 with skipSettings=1
  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000, 'assembleWorkerFromModules() must return worker source');
  const offloaded = await extractStaticTmaAssets(assembled);
  assert.ok(offloaded && typeof offloaded.slimWorkerCode === 'string', 'extractStaticTmaAssets must return slimWorkerCode');
  const gzippedSize = zlib.gzipSync(Buffer.from(offloaded.slimWorkerCode, 'utf8'), { level: 9 }).byteLength;
  assert.ok(
    gzippedSize < 1024 * 1024,
    `Deployed slim worker.js gzip size must stay strictly < 1 MiB (got ${gzippedSize} bytes)`
  );

  const tmpPath = path.join(os.tmpdir(), `tp-item14-vip-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let workerDefault: { fetch(req: Request, env: Record<string, unknown>, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> };
  try {
    const imported = await import(pathToFileURL(tmpPath).href);
    workerDefault = imported.default;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const origFetch = globalThis.fetch;
  let tmdbCalls = 0;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (urlStr.includes('themoviedb.org')) {
        tmdbCalls++;
        throw new Error(`Unexpected TMDB call during onlyVip=1 request: ${urlStr}`);
      }
      return new Response(JSON.stringify({ ok: true, results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const fakeEnv: Record<string, unknown> = {
      TMDB_BEARER_TOKEN: 'dummy-tmdb-bearer-token-for-vip-guard-test',
      USER_ID_PEPPER: 'item14-pepper-0123456789abcdef0123456789',
      SESSION_HMAC_SECRET: 'item14-hmac-0123456789abcdef0123456789',
    };
    const fakeCtx = { waitUntil(_p: Promise<unknown>) {} };

    // 1a. GET /api/tma/discover with skipSettings=1 AND onlyVip=1 MUST NOT leak unfiltered TMDB results
    const discReq = new Request(
      'https://tp.example/api/tma/discover?type=m&genreId=all&mode=trend&sort=default&page=1&bypass=0&onlyVip=1&skipSaved=1&skipSettings=1&skipMeta=1',
      { method: 'GET' }
    );
    const discRes = await workerDefault.fetch(discReq, fakeEnv, fakeCtx);
    assert.strictEqual(discRes.status, 200, '/api/tma/discover?onlyVip=1&skipSettings=1 must return 200');
    const discJson = (await discRes.json()) as { ok: boolean; items: unknown[]; totalResults: number };
    assert.strictEqual(discJson.ok, true);
    assert.deepStrictEqual(discJson.items, [], 'onlyVip=1 with skipSettings=1 must NEVER leak unfiltered TMDB titles');
    assert.strictEqual(discJson.totalResults, 0);
    assert.ok(
      String(discRes.headers.get('Cache-Control') || '').includes('no-store'),
      'onlyVip=1 response must not be publicly cached'
    );

    // 1b. GET /api/tma/search with onlyVip=1 MUST NOT leak unfiltered TMDB results
    const searchReq = new Request(
      'https://tp.example/api/tma/search?q=matrix&scope=all&sort=default&page=1&bypass=0&onlyVip=1',
      { method: 'GET' }
    );
    const searchRes = await workerDefault.fetch(searchReq, fakeEnv, fakeCtx);
    assert.strictEqual(searchRes.status, 200, '/api/tma/search?onlyVip=1 must return 200');
    const searchJson = (await searchRes.json()) as { ok: boolean; items: unknown[]; totalResults: number };
    assert.strictEqual(searchJson.ok, true);
    assert.deepStrictEqual(searchJson.items, [], 'onlyVip=1 search must NEVER leak unfiltered TMDB titles');
    assert.strictEqual(tmdbCalls, 0, 'TMDB must NEVER be called when onlyVip=1 without server VIP privileges');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. Client module verification: Zero-Knowledge priority, onlyVip=1 fallback, empty-catalog UX, and zero unsafe HTML sinks
  const coreSrc = readWorkerModuleGroup('08c');
  const detailSrc = readWorkerModuleGroup('08e');

  for (const [name, src] of [
    ['08c-tma-js-core-catalog.js', coreSrc],
    ['08e-tma-js-detail-trailer.js', detailSrc],
  ] as const) {
    assert.ok(
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src),
      `${name} must not contain innerHTML/outerHTML/insertAdjacentHTML`
    );
  }

  assert.ok(
    coreSrc.includes('function getLocalTeleportCatalogCountClient()') &&
      coreSrc.includes('function hasTelePortV1PlayableSourcesClient(entry)') &&
      coreSrc.includes('async function triggerVipCatalogLoadOrKeySetupClient(btnEl)'),
    '08c must define Zero-Knowledge VIP catalog helpers and 1-click CTA handler'
  );

  // Evaluate hasTelePortV1PlayableSourcesClient in an isolated VM context
  const fnMatch = coreSrc.match(/function hasTelePortV1PlayableSourcesClient\(entry\) \{[\s\S]*?\n      \}/);
  assert.ok(fnMatch, 'hasTelePortV1PlayableSourcesClient function must be extractable');
  const fnSandbox: Record<string, unknown> = {};
  vm.runInNewContext(`${fnMatch[0]}\nthis.fn = hasTelePortV1PlayableSourcesClient;`, fnSandbox);
  const checkPlayable = fnSandbox.fn as (entry: Record<string, unknown>) => boolean;

  assert.strictEqual(checkPlayable({ tmdb_id: 603, is_deleted: false, meta: { title: 'The Matrix' } }), true);
  assert.strictEqual(checkPlayable({ tmdb_id: 603, is_deleted: true, meta: { title: 'Deleted' } }), false);
  assert.strictEqual(checkPlayable({ tmdb_id: 603, meta: { has_sources: false } }), false);
  assert.strictEqual(checkPlayable({ tmdb_id: 603, meta: { source_count: 0 } }), false);
  assert.strictEqual(checkPlayable({ tmdb_id: 1396, meta: { episodes_index: { '1': [] } } }), false);
  assert.strictEqual(checkPlayable({ tmdb_id: 1396, meta: { episodes_index: { '1': [1, 2] } } }), true);

  // Verify client passes explicit onlyVip=1, prioritizes local Zero-Knowledge filter, and shows friendly empty-catalog card
  assert.ok(detailSrc.includes('onlyVipDiscoverParam = isOnlyVipDiscover ? "&onlyVip=1" : ""'), 'loadDiscover must pass explicit onlyVip=1');
  assert.ok(detailSrc.includes('onlyVipSearchParam = isOnlyVipSearch ? "&onlyVip=1" : ""'), 'runSearch must pass explicit onlyVip=1');
  assert.ok(detailSrc.includes('onlyVipMoreParam = isOnlyVipMore ? "&onlyVip=1" : ""'), 'loadMoreResults must pass explicit onlyVip=1');
  assert.ok(detailSrc.includes('randomOnlyVipParam = isOnlyVipActiveRandom ? "&onlyVip=1" : ""'), 'triggerRandom must pass explicit onlyVip=1');
  assert.ok(
    detailSrc.includes('if (isOnlyVipDiscover && !state.currentCompanyId && localV1CatalogCount > 0)') ||
      detailSrc.includes('if ((isOnlyVipDiscover || hasLocalQuickFilterDiscover) && !state.currentCompanyId && localV1CatalogCount > 0)'),
    'loadDiscover must prioritize strictly local Zero-Knowledge filtering when local catalog is decrypted'
  );
  assert.ok(
    detailSrc.includes('Deine Bibliothek wurde noch nicht synchronisiert') &&
      detailSrc.includes('Jetzt laden / Schlüssel einrichten') &&
      detailSrc.includes('triggerVipCatalogLoadOrKeySetupClient(this)'),
    'renderDiscover must render friendly empty-library card with 1-click load/key-setup CTA when 0 local titles are decrypted'
  );
}


export async function testItem15UnpairedBrowserOnboardingAndCallSuppression(): Promise<void> {
  const { TelePortClientKeyring, translateDeviceErrorToGerman } = await import('../../src/crypto/teleport-keyring.js');
  const cryptoMod = await import('../../src/crypto/teleport-crypto.js');
  const { formatTelePortWorkerErrorMessage } = await import('../../src/mtproto/tma-vault.js');

  // 1. Runtime test: newly logged-in unpaired browser must NEVER fire /api/v1/auth/apk/verify or overwrite legacy tma_session_token
  const lsStore = new Map<string, string>();
  const legacyWebToken = '7b2274656c656772616d4964223a31323334357d.deadbeefcafebabe';
  lsStore.set('tma_session_token', legacyWebToken);

  const origWindow = (globalThis as any).window;
  const origLocalStorage = (globalThis as any).localStorage;
  const origFetch = globalThis.fetch;
  const dispatchedEvents: Array<{ type: string; detail: any }> = [];

  try {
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
    (globalThis as any).localStorage = mockStorage;
    (globalThis as any).window = {
      isSecureContext: true,
      location: { origin: 'https://teleport.example.workers.dev', protocol: 'https:', pathname: '/app', search: '', hash: '' },
      localStorage: mockStorage,
      dispatchEvent: (ev: any) => {
        dispatchedEvents.push({ type: String(ev?.type || ''), detail: ev?.detail });
        return true;
      },
    };

    const userHash = 'uh_' + 'e'.repeat(61);
    const fetchedUrls: string[] = [];
    let grantedEnvelopes: Array<{ key_version: number; wrapped_app_key_b64u: string }> = [];
    let serverDeviceRegistered = false;

    globalThis.fetch = (async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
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
            session_token: 'tp1s.unpaired_browser_payload.sig',
            user_hash: userHash,
            role: 'member',
            db_epoch_id: 'epoch_item15',
            current_key_version: 1,
            active_device_count: 1,
            device_registered: serverDeviceRegistered,
            has_key_version_1: true,
            needs_bootstrap: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/envelopes/self')) {
        return new Response(
          JSON.stringify({
            ok: true,
            user_hash: userHash,
            device_registered: serverDeviceRegistered,
            current_key_version: 1,
            wrapped_user_key_b64u: '',
            envelopes: grantedEnvelopes,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/auth/apk/')) {
        throw new Error(`UNEXPECTED_APK_AUTH_CALL:${url}`);
      }
      if (url.includes('/api/tma/vault/config')) {
        throw new Error(`UNEXPECTED_VAULT_CONFIG_CALL:${url}`);
      }
      return new Response(JSON.stringify({ ok: false, error: 'UNEXPECTED_ROUTE' }), { status: 404 });
    }) as typeof fetch;

    const kr = new TelePortClientKeyring();
    const authRes = await kr.authenticateWebSession(legacyWebToken);
    assert.strictEqual(authRes.ok, true, 'authenticateWebSession must succeed for logged-in unpaired browser');
    assert.strictEqual(
      lsStore.get('tma_session_token'),
      legacyWebToken,
      'V1 tp1s session token must NEVER overwrite legacy 2-part tma_session_token'
    );
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), false, 'keyring must track device_registered=false from tma-session');
    assert.strictEqual(kr.isLoggedInWithoutFilmKey(), true, 'keyring must centrally report isLoggedInWithoutFilmKey=true');
    assert.strictEqual(kr.canUseDeviceChallengeAuth(), false, 'unpaired browser must NOT be eligible for apk/verify challenge auth');
    assert.strictEqual(
      fetchedUrls.some((u) => u.includes('/api/v1/auth/apk/')),
      false,
      'unpaired browser login must make 0 calls to /api/v1/auth/apk/*'
    );
    assert.strictEqual(
      fetchedUrls.some((u) => u.includes('/api/tma/vault/config')),
      false,
      'unpaired browser login must skip speculative /api/tma/vault/config'
    );

    const directChalOk = await kr.authenticateStandaloneChallengeResponse();
    assert.strictEqual(directChalOk, false, 'direct authenticateStandaloneChallengeResponse must short-circuit when deviceRegisteredOnServer===false');
    assert.strictEqual(
      fetchedUrls.some((u) => u.includes('/api/v1/auth/apk/')),
      false,
      'short-circuited challenge auth must make 0 network requests'
    );

    // 2. Option C runtime test: Admin clicks "Schluessel verteilen" -> refreshSelfEnvelopes unwraps key & emits tp:v1-live-app-key-available
    const devKeys = await kr.ensureDeviceKeypair();
    const devicePsk32 = new Uint8Array(32).fill(0x33);
    (kr as any).devicePsk = new Uint8Array(devicePsk32);
    const liveKey1 = new Uint8Array(32).fill(0x42);
    const wrappedV1 = await cryptoMod.wrapKeyEnvelopeV2({
      plaintextKeyBytes: liveKey1,
      recipientEncPubB64u: devKeys.x25519_pub_b64u,
      activePsk32: devicePsk32,
      userHash,
      deviceId: devKeys.device_id,
      keySlot: '1',
    });
    serverDeviceRegistered = true;
    grantedEnvelopes = [{ key_version: 1, wrapped_app_key_b64u: wrappedV1 }];

    const refreshed = await kr.refreshSelfEnvelopes();
    assert.strictEqual(refreshed, true, 'Option C refreshSelfEnvelopes must succeed');
    assert.strictEqual(kr.hasLiveAppKey(1), true, 'Option C must unwrap newly distributed Live-App-Key v1');
    assert.strictEqual(kr.isLoggedInWithoutFilmKey(), false, 'awaiting-key state must clear immediately once key arrives');
    assert.strictEqual(kr.canUseDeviceChallengeAuth(), true, 'device must become eligible for challenge auth once registered');
    assert.ok(
      dispatchedEvents.some((e) => e.type === 'tp:v1-live-app-key-available' && e.detail?.highestKeyVersion === 1),
      'Option C key arrival must emit tp:v1-live-app-key-available to auto-sync catalog without manual reload'
    );
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
  }

  // 3. Friendly German error messages (never expose raw DEVICE_OR_USER_REVOKED to unpaired browsers)
  const krGerman = translateDeviceErrorToGerman('DEVICE_OR_USER_REVOKED');
  assert.ok(
    krGerman.includes('Film-Schlüssel') && !krGerman.includes('DEVICE_OR_USER_REVOKED'),
    'translateDeviceErrorToGerman must produce friendly German without raw DEVICE_OR_USER_REVOKED code'
  );
  const vaultGerman = formatTelePortWorkerErrorMessage({ error: 'DEVICE_OR_USER_REVOKED' });
  assert.ok(
    vaultGerman.includes('Film-Schlüssel') && !vaultGerman.includes('DEVICE_OR_USER_REVOKED'),
    'formatTelePortWorkerErrorMessage must produce friendly German without raw DEVICE_OR_USER_REVOKED code'
  );

  // 4. Static & VM verification of 08c offline QR SVG, 1-2-3 Start Card, 08k tv-sync suppression, 08a fast-reject, and 08j boot fix
  const coreSrc = readWorkerModuleGroup('08c');
  const authShellSrc = readWorkerModuleGroup('08a');
  const spatialSrc = readWorkerModuleGroup('08k');
  const adminDiagSrc = readWorkerModuleGroup('08j');
  const vaultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');

  assert.ok(
    coreSrc.includes('function isDeviceLoggedInWithoutFilmKeyClient()') &&
      coreSrc.includes('function renderDeviceKeyOnboardingCardHtmlClient(st)') &&
      coreSrc.includes('Mit deinem Hauptgerät verbinden') &&
      coreSrc.includes('★ VIP-Zugangscode oder Schlüssel eingeben') &&
      coreSrc.includes('Auf Admin-Freigabe warten') &&
      coreSrc.includes('if (keyInp) keyInp.value = "";'),
    '08c must implement centralized awaiting-key detection and calm 1-2-3 start card with Options A/B/C and input clearing'
  );
  assert.ok(
    !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(coreSrc),
    '08c must remain free of innerHTML/outerHTML/insertAdjacentHTML'
  );

  // Evaluate offline QR SVG generator from 08c in isolated VM
  const qrBlockMatch = coreSrc.match(
    /const _TP_QR_VER_SPECS = \[[\s\S]*?function generateLocalQrSvgClient\(text\) \{[\s\S]*?\n      \}/
  );
  assert.ok(qrBlockMatch, '08c offline QR generator block must be extractable');
  const qrSandbox: Record<string, unknown> = { TextEncoder };
  vm.runInNewContext(`${qrBlockMatch[0]}\nthis.gen = generateLocalQrSvgClient;\nthis.mat = buildLocalQrMatrixClient;`, qrSandbox);
  const samplePairUrl = `https://teleport.example.workers.dev/app#c=ABCD1234&p=${'a'.repeat(43)}&d=dev_${'5'.repeat(32)}&h=0123456789abcdef`;
  const qrMatrix = (qrSandbox.mat as (t: string) => Uint8Array[] | null)(samplePairUrl);
  assert.ok(qrMatrix && qrMatrix.length >= 45 && qrMatrix.length <= 57, 'QR matrix must accommodate ~155-byte #fragment URL in V7-V10');
  // Verify top-left, top-right, bottom-left 7x7 finder outer corners are dark (1)
  const qn = qrMatrix!.length;
  assert.strictEqual(qrMatrix![0][0], 1, 'QR top-left finder corner must be dark');
  assert.strictEqual(qrMatrix![0][qn - 1], 1, 'QR top-right finder corner must be dark');
  assert.strictEqual(qrMatrix![qn - 1][0], 1, 'QR bottom-left finder corner must be dark');
  assert.strictEqual(qrMatrix![qn - 8][8], 1, 'QR dark module must be set');
  const qrSvg = (qrSandbox.gen as (t: string) => string)(samplePairUrl);
  assert.ok(
    qrSvg.startsWith('<svg ') && qrSvg.includes('<path d="M') && !qrSvg.includes('http'),
    'Offline QR SVG must be self-contained vector markup with zero external network URLs'
  );

  assert.ok(
    spatialSrc.includes('function isTvSyncSuppressedForOnboardingClient()') &&
      spatialSrc.includes('if (isTvSyncSuppressedForOnboardingClient()) return;'),
    '08k must suppress /api/tma/tv-sync/presence and polling while awaiting film key'
  );
  assert.ok(
    !adminDiagSrc.includes('sessionToken = window.TelePortKeyring.getSessionToken()') &&
      adminDiagSrc.includes('window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search)'),
    '08j must NOT overwrite legacy TMA sessionToken with V1 tp1s token and must strip #fragment pair_psk from URL bar'
  );
  assert.ok(
    authShellSrc.includes('token.startsWith("tp1s.")') && authShellSrc.includes('v1_token_not_legacy_tma'),
    '08a must short-circuit tp1s tokens before HMAC lookup in verifyTmaSessionToken'
  );
  assert.ok(
    vaultSrc.includes('function isLoggedInWithoutFilmKeyVaultGuard()') &&
      vaultSrc.includes('if (!force && isLoggedInWithoutFilmKeyVaultGuard())'),
    'tma-vault.ts must suppress speculative background vault config fetches while awaiting film key'
  );
}


export async function testItem16CalmStartupAndSettingsAmpelUx(): Promise<void> {
  const coreSrc = readWorkerModuleGroup('08c');
  const streamsSrc = readWorkerModuleGroup('08f');
  const settingsSrc = readWorkerModuleGroup('08g');
  const vaultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');

  // 1. No unsolicited TMDB-Fallback modal on startup / detail open
  assert.ok(
    coreSrc.includes('function maybePromptLocalTmdbFallbackModalClient(opts)') &&
      coreSrc.includes('if (!opts || opts.explicitUserAction !== true) return false;') &&
      !streamsSrc.includes('maybePromptLocalTmdbFallbackModalClient('),
    'Unsolicited TMDB-Fallback modal must be suppressed on first start and detail open (explicit user action only)'
  );
  assert.ok(
    settingsSrc.includes('<details id="tpSettingsAdvancedDetails" class="panel-box">') &&
      settingsSrc.includes('Erweitert (Optional)') &&
      settingsSrc.includes('id="tpLocalTmdbFallbackMountSettings"') &&
      settingsSrc.includes('id="tpTgApiCredsMountSettings"'),
    'Settings view must group TMDB-Fallback and optional Telegram Client-API cleanly under collapsed "Erweitert (Optional)"'
  );

  // 2. Calm Telegram Client-API UX: no alarming red warning in Settings; friendly 3-step wizard on stream start
  assert.ok(
    !coreSrc.includes('Eigene API-Daten benötigt') &&
      !settingsSrc.includes('Eigene API-Daten benötigt'),
    'Alarming "Eigene API-Daten benötigt" warning must not appear in Settings'
  );
  assert.ok(
    coreSrc.includes('function openTgApiSetupWizardClient(opts)') &&
      coreSrc.includes('Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert') &&
      coreSrc.includes('if (hashInp) hashInp.value = "";') &&
      vaultSrc.includes('Wird ausschließlich lokal verschlüsselt in deinem Browser gespeichert') &&
      vaultSrc.includes('if (hashInp) hashInp.value = "";'),
    'Both 08c and tma-vault.ts must provide the 3-step Telegram Client-API wizard with local-encryption notice and hash input scrubbing'
  );
  assert.ok(
    streamsSrc.includes('const needsLocalTgApiSetup = Boolean(') &&
      streamsSrc.includes('await openTgApiSetupWizardClient({'),
    '08f startTelePortV1DecryptedStreamClient must trigger the 3-step wizard on demand only when starting a stream without server API credentials'
  );

  // 3. Clear 4-point Settings Status-Ampel (Server · Konto · Bibliothek mit echter Titel-Anzahl · Wiedergabe bereit) with 1-click repair
  assert.ok(
    coreSrc.includes('1. Server') &&
      coreSrc.includes('2. Konto') &&
      coreSrc.includes('3. Bibliothek') &&
      coreSrc.includes('4. Wiedergabe') &&
      coreSrc.includes('Wiedergabe bereit') &&
      coreSrc.includes('async function repairTeleportPlaybackReadyClient(btnEl)') &&
      coreSrc.includes('if (!entry || entry.is_deleted) continue;'),
    '08c Settings Status-Ampel must present the 4-point traffic light (Server, Konto, Bibliothek with real non-deleted title count, Wiedergabe bereit) with 1-click repair actions'
  );

  // 4. Hard zero-innerHTML invariant across touched client modules
  for (const [name, src] of [
    ['08c', coreSrc],
    ['08f', streamsSrc],
    ['08g', settingsSrc],
    ['tma-vault.ts', vaultSrc]
  ] as const) {
    assert.ok(
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src),
      `${name} must remain strictly free of .innerHTML / .outerHTML / .insertAdjacentHTML`
    );
  }
}


export async function testItem17ZeroLeakLocalCatalogSearchAndFts5Hardening(): Promise<void> {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const mod08c = readWorkerModuleGroup('08c', repoRoot);
  const mod08d = readWorkerModuleGroup('08d', repoRoot);
  const mod08e = readWorkerModuleGroup('08e', repoRoot);
  const localCatalogKt = fs.readFileSync(
    path.join(repoRoot, 'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt'),
    'utf8',
  );
  const mainActivityKt = readMainActivityKtGroup(repoRoot);

  // 1. 32.757-Titel-Suche im Memory-Index (Titel, Originaltitel, Jahr, Genre, Typ, Umlaute, 40-Karten-Pagination)
  const syncInst = new TelePortCatalogSyncEngine(TelePortKeyring);
  const mapRef = (syncInst as unknown as { catalogMap: Map<string, Record<string, unknown>> }).catalogMap;
  for (let i = 1; i <= 32757; i++) {
    const isSeries = i % 5 === 0;
    const yr = 1980 + (i % 46);
    const genre = i % 7 === 0 ? 'Abenteuer' : (i % 3 === 0 ? 'Komödie' : 'Drama');
    const title = i === 12345
      ? 'Die Rückkehr der Gefährten'
      : (i === 23456 ? 'Schatten über Berlin' : `Katalogtitel ${i}`);
    const origTitle = i === 12345
      ? 'Return of the Companions'
      : (i === 23456 ? 'Shadows over Berlin' : `Original Title ${i}`);
    const yearStr = String(yr);
    const mediaType = isSeries ? 'tv' : 'movie';
    const mediaId = `${mediaType === 'tv' ? 'tv' : 'm'}_${i}`;
    mapRef.set(mediaId, {
      media_id: mediaId,
      tmdb_id: i,
      media_type: mediaType,
      revision_id: i,
      key_version: 1,
      is_deleted: 0,
      updated_at: 1700000000 + i,
      meta: {
        title,
        original_title: origTitle,
        year: yr,
        genres: [genre],
      },
      search_text: `${title} ${origTitle} ${yearStr} ${genre} ${isSeries ? 'serie serien tv show' : 'film filme movie spielfilm'}`.toLowerCase(),
      search_text_ascii: `${title} ${origTitle} ${yearStr} ${genre} ${isSeries ? 'serie serien tv show' : 'film filme movie spielfilm'}`
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase(),
      title_norm: title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
      orig_title_norm: origTitle.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
      genres_norm: genre.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
      year_str: yearStr,
    });
  }
  assert.equal(syncInst.getLocalCatalogTotalCount(), 32757, 'Local catalog must report all 32,757 titles');

  const t0 = performance.now();
  const byTitleUmlaut = syncInst.searchLocalCatalog('Rueckkehr Gefaehrten');
  const byOrigTitle = syncInst.searchLocalCatalog('Shadows over Berlin');
  const byGenreAndYear = syncInst.searchLocalCatalog('Abenteuer 2024', { limit: 40, offset: 0 });
  const byTypeAndPage2 = syncInst.searchLocalCatalog('Serie', { limit: 40, offset: 40 });
  const elapsedMs = performance.now() - t0;

  assert.equal(byTitleUmlaut.length, 1, 'German digraph Umlaut search must match Rückkehr / Gefährten');
  assert.equal(byTitleUmlaut[0].tmdb_id, 12345);
  assert.equal(byOrigTitle.length, 1, 'Original title search must match Shadows over Berlin');
  assert.equal(byOrigTitle[0].tmdb_id, 23456);
  assert.ok(byGenreAndYear.length > 0 && byGenreAndYear.length <= 40, 'Genre+Year search must be paginated to <= 40 items');
  assert.ok(
    byGenreAndYear.every((e) => Number(e.meta?.year) === 2024),
    'Genre+Year search must match year 2024',
  );
  assert.equal(byTypeAndPage2.length, 40, 'Paged type search must return exact 40-item chunk');
  assert.ok(
    byTypeAndPage2.every((e) => e.media_type === 'tv'),
    'Typ search ("Serie") must match tv entries',
  );
  assert.ok(elapsedMs < 3500, `4 local searches across 32,757 titles should complete quickly (took ${elapsedMs.toFixed(1)}ms)`);

  // 2. Zero-Leak, 150ms Debounce, 40-Card Chunking, 0-Treffer Wunsch-Board CTA & No innerHTML in 08c/08d/08e
  assert.ok(
    /const TP_LOCAL_SEARCH_DEBOUNCE_MS = (150|180);/.test(mod08c),
    '08c must define 150-180ms local search debounce'
  );
  assert.ok(mod08c.includes('const TP_CATALOG_RENDER_CHUNK_SIZE = 40;'), '08c must cap render chunks at 40 cards');
  assert.ok(mod08c.includes('function isStrictLocalCatalogSearchActiveClient()'), '08c must expose strict Zero-Leak search gate');
  assert.ok(
    mod08c.includes('Diesen Film aufs ❤️ Wunsch-Board setzen'),
    '08c must render 1-click empty-search wish-board button label',
  );
  assert.ok(
    mod08c.includes('"v2|media_wishes|" + wishId + "|" + keyVersion') && mod08c.includes('/api/wishes'),
    '08c wish-board CTA must E2E-encrypt with v2|media_wishes|<wish_id>|<key_version> and POST to /api/wishes',
  );

  assert.ok(mod08d.includes('hasStrictLocalCatalogFocus'), '08d onSearchInputFocus must enforce Zero-Leak local catalog gate');
  assert.ok(mod08d.includes('hasStrictLocalCatalogLive'), '08d onSearchInputLive must enforce Zero-Leak local catalog gate');
  assert.ok(mod08d.includes('TP_LOCAL_SEARCH_DEBOUNCE_MS'), '08d onSearchInputLive must use 150ms local debounce');

  assert.ok(mod08e.includes('hasStrictLocalCatalogSearch'), '08e runSearch must enforce Zero-Leak local catalog gate');
  assert.ok(mod08e.includes('hasStrictLocalCatalogMore'), '08e loadMoreResults must enforce Zero-Leak local catalog gate');
  assert.ok(mod08e.includes('const TELEPORT_V1_PAGE_SIZE = 40;'), '08e must use 40-item local catalog page size');
  assert.ok(mod08e.includes('buildEmptySearchWishBoardBtnHtmlClient'), '08e empty search view must mount wish-board CTA');
  assert.ok(mod08e.includes('appendNextRenderChunk'), '08e renderDiscover must chunk DOM appends at <= 40 cards per frame');

  for (const [label, src] of [
    ['08c', mod08c],
    ['08d', mod08d],
    ['08e', mod08e],
  ] as const) {
    assert.ok(
      !src.includes('.innerHTML') && !src.includes('.outerHTML') && !src.includes('.insertAdjacentHTML'),
      `${label} must not use innerHTML/outerHTML/insertAdjacentHTML`,
    );
  }

  // 3. Android SQLCipher FTS5 + Bridge Hardening
  assert.ok(localCatalogKt.includes('const val DEFAULT_SEARCH_PAGE_SIZE = 40'), 'TeleportLocalCatalogDb must default to 40-item search chunks');
  assert.ok(localCatalogKt.includes('idx_local_media_catalog_year_type'), 'TeleportLocalCatalogDb must create composite year+type index');
  assert.ok(localCatalogKt.includes('bm25(media_catalog_fts, 0.0, 10.0, 8.0, 1.0, 4.0, 2.0)'), 'TeleportLocalCatalogDb must rank FTS5 hits via BM25');
  assert.ok(localCatalogKt.includes('OR genres_text LIKE ?'), 'TeleportLocalCatalogDb LIKE fallback must include genres_text');
  assert.ok(localCatalogKt.includes('mediaType: String? = null') && localCatalogKt.includes('genreFilter: String? = null'), 'TeleportLocalCatalogDb must support mediaType & genreFilter');
  assert.ok(mainActivityKt.includes('fun searchLocalCatalogFiltered('), 'MainActivity must expose paginated filtered FTS5 search bridge');
  assert.ok(mainActivityKt.includes('fun submitEncryptedWish('), 'MainActivity must expose native E2E-encrypted wish bridge');
  assert.ok(
    mainActivityKt.includes('aadUtf8 = "v2|media_wishes|$wishId|$keyVersion"') &&
      mainActivityKt.includes('bucketSize = TeleportCryptoV2.BUCKET_SIZE_CATALOG'),
    'MainActivity submitEncryptedWish must match V1.4-Final GCM v2 wish AAD & 1-KiB bucket',
  );
  console.log('✓ Item 17: Zero-Leak local search (32,757 titles), 150ms debounce, 40-card chunking, E2E wish CTA & Android FTS5 verified');
}

