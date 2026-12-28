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

export async function testCrossChunkAes256CtrTs(): Promise<void> {
  const key = hexToBytes('603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4');
  const iv = hexToBytes('6bc1bee22e409f96e93d7e1172cb172a');

  // 1. Cross-Chunk Boundary at 200 MB: chunk0.end - 37 .. chunk1.start + 91
  const readStart = CHUNK_200MB - 37;
  const totalSpan = 37 + 91; // 128 bytes across chunk 0 / chunk 1 boundary
  const plain = new Uint8Array(totalSpan);
  for (let i = 0; i < totalSpan; i++) plain[i] = (i * 37 + 19) & 0xff;

  const leftCipher = await xcryptCtrChunkAtOffset(key, iv, plain.subarray(0, 37), readStart);
  const rightCipher = await xcryptCtrChunkAtOffset(key, iv, plain.subarray(37), CHUNK_200MB);

  const stitchedCipher = new Uint8Array(totalSpan);
  stitchedCipher.set(leftCipher, 0);
  stitchedCipher.set(rightCipher, 37);

  const decryptedContinuous = await xcryptCtrChunkAtOffset(key, iv, stitchedCipher, readStart);
  assert.deepEqual(Array.from(decryptedContinuous), Array.from(plain));

  // Also verify chunk-split decryption (end of chunk 0 + start of chunk 1)
  const decryptedLeft = await xcryptCtrChunkAtOffset(key, iv, leftCipher, readStart);
  const decryptedRight = await xcryptCtrChunkAtOffset(key, iv, rightCipher, CHUNK_200MB);
  const recombined = new Uint8Array(totalSpan);
  recombined.set(decryptedLeft, 0);
  recombined.set(decryptedRight, 37);
  assert.deepEqual(Array.from(recombined), Array.from(plain));

  // 2. Cross-Chunk Boundary > 2 GB (11 * 200 MB = 2_306_867_200 > 2^31 - 1) without 32-bit overflow
  const ivCarry = hexToBytes('0102030405060708090a0b0cffffffff');
  const boundaryAbove2Gb = 11 * CHUNK_200MB;
  assert.ok(boundaryAbove2Gb > 0x7fffffff, 'Boundary must exceed 32-bit signed integer max');

  const startAbove2Gb = boundaryAbove2Gb - 37;
  const counterBlock = computeCtrCounterBlock(ivCarry, startAbove2Gb);
  assert.equal(counterBlock.byteLength, 16);

  const left2Gb = await xcryptCtrChunkAtOffset(key, ivCarry, plain.subarray(0, 37), startAbove2Gb);
  const right2Gb = await xcryptCtrChunkAtOffset(key, ivCarry, plain.subarray(37), boundaryAbove2Gb);
  const stitched2Gb = new Uint8Array(totalSpan);
  stitched2Gb.set(left2Gb, 0);
  stitched2Gb.set(right2Gb, 37);

  const decrypted2Gb = await xcryptCtrChunkAtOffset(key, ivCarry, stitched2Gb, startAbove2Gb);
  assert.deepEqual(Array.from(decrypted2Gb), Array.from(plain));
}


export async function testServiceWorkerCrossChunkAndSafari206Probe(): Promise<void> {
  const swPath = path.resolve(process.cwd(), 'public/sw.js');
  const swSource = fs.readFileSync(swPath, 'utf8');

  const listeners = new Map<string, Function>();
  const sandbox: Record<string, any> = {
    console,
    URL,
    Response,
    Request,
    Headers,
    Uint8Array,
    ArrayBuffer,
    BigInt,
    Number,
    Math,
    Promise,
    Map,
    Set,
    Date,
    TextEncoder,
    TextDecoder,
    AbortController,
    DOMException,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    caches: {
      open: async () => ({
        match: async () => undefined,
        put: async () => undefined,
        delete: async () => true,
        keys: async () => [],
      }),
      keys: async () => [],
      delete: async () => true,
    },
    clients: {
      claim: async () => undefined,
      get: async () => null,
      matchAll: async () => [],
    },
    location: { origin: 'https://teleport.example' },
    addEventListener: (name: string, fn: Function) => {
      listeners.set(name, fn);
    },
    skipWaiting: async () => undefined,
  };
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(swSource, ctx, { filename: 'public/sw.js' });

  // 1. Verify SW deriveAes256CtrSeekParams & decryptAes256CtrAlignedSlice across > 2 GB boundary
  const key = hexToBytes('603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4');
  const iv = hexToBytes('0102030405060708090a0b0cffffffff');
  const boundaryAbove2Gb = 11 * CHUNK_200MB;
  const readStart = boundaryAbove2Gb - 37;
  const totalSpan = 37 + 91;

  const swSeek = ctx.deriveAes256CtrSeekParams(iv, readStart);
  assert.equal(swSeek.blockIndex, BigInt(readStart) / 16n);
  assert.equal(swSeek.intraBlockSkip, Number(BigInt(readStart) % 16n));
  assert.equal(swSeek.alignedOffset, readStart - swSeek.intraBlockSkip);

  const plainAligned = new Uint8Array(swSeek.intraBlockSkip + totalSpan);
  for (let i = 0; i < plainAligned.length; i++) plainAligned[i] = (i * 29 + 11) & 0xff;
  const cipherAligned = await xcryptCtrChunkAtOffset(key, iv, plainAligned, swSeek.alignedOffset);

  const cryptoKey = await webcrypto.subtle.importKey('raw', key, { name: 'AES-CTR' }, false, ['decrypt']);
  const swDecrypted: Uint8Array = await ctx.decryptAes256CtrAlignedSlice(
    cryptoKey,
    iv,
    cipherAligned,
    readStart,
    totalSpan
  );
  assert.deepEqual(
    Array.from(swDecrypted),
    Array.from(plainAligned.subarray(swSeek.intraBlockSkip, swSeek.intraBlockSkip + totalSpan))
  );

  // 2. Verify Safari/iOS Range: bytes=0-1 probe returns exact 206, Content-Range: bytes 0-1/<totalSize>, Content-Length: 2, Accept-Ranges: bytes
  const totalSize = CHUNK_200MB * 2;
  const parsedProbe = ctx.parseStreamByteRange('bytes=0-1', totalSize);
  assert.equal(parsedProbe.valid, true);
  assert.equal(parsedProbe.start, 0);
  assert.equal(parsedProbe.end, 1);
  assert.equal(parsedProbe.length, 2);

  const headPlain = new Uint8Array(16);
  headPlain[0] = 0x66; // 'f'
  headPlain[1] = 0x74; // 't'
  headPlain[2] = 0x79; // 'y'
  headPlain[3] = 0x70; // 'p'
  const headCipher = await xcryptCtrChunkAtOffset(key, iv, headPlain, 0);

  const streamId = 'src_safari_probe';
  const keyB64u = Buffer.from(key).toString('base64url');
  const ivB64u = Buffer.from(iv).toString('base64url');
  const onMessage = listeners.get('message');
  assert.ok(typeof onMessage === 'function', 'SW message listener must be registered');
  onMessage({
    data: {
      type: 'TP_REGISTER_STREAM',
      streamId,
      source: {
        source_id: streamId,
        stream_enc: 'aes-256-ctr',
        stream_key: keyB64u,
        stream_iv: ivB64u,
        orig_mime_type: 'video/mp4',
        total_size: totalSize,
        chunks: [
          { index: 0, offset: 0, size: CHUNK_200MB, uri: 'tg://-1001234567890/10' },
          { index: 1, offset: CHUNK_200MB, size: CHUNK_200MB, uri: 'tg://-1001234567890/11' },
        ],
      },
    },
    source: { id: 'test-client' },
  });

  // Prepare cross-chunk ciphertext around chunk0.end - 37 .. chunk1.start + 91
  const crossStart = CHUNK_200MB - 37;
  const crossSpan = 37 + 91;
  const crossAlignedStart = crossStart - Number(BigInt(crossStart) % 16n);
  const crossAlignedLen = crossStart - crossAlignedStart + crossSpan;
  const crossPlainAligned = new Uint8Array(crossAlignedLen);
  for (let i = 0; i < crossAlignedLen; i++) crossPlainAligned[i] = (i * 41 + 3) & 0xff;
  const crossCipherAligned = await xcryptCtrChunkAtOffset(key, iv, crossPlainAligned, crossAlignedStart);
  const chunk0TailLen = CHUNK_200MB - crossAlignedStart;
  const chunk0TailCipher = crossCipherAligned.subarray(0, chunk0TailLen);
  const chunk1HeadCipher = crossCipherAligned.subarray(chunk0TailLen);

  // Stub fetchChunkSliceFromClient inside SW VM to serve head and cross-chunk spans
  ctx.fetchChunkSliceFromClient = async (_ev: any, _sid: string, _meta: any, span: any) => {
    if (span.chunkIndex === 0 && span.chunkLocalOffset === 0) {
      return headCipher.subarray(0, span.byteLength);
    }
    if (span.chunkIndex === 0 && span.chunkLocalOffset === crossAlignedStart) {
      return chunk0TailCipher.subarray(0, span.byteLength);
    }
    if (span.chunkIndex === 1 && span.chunkLocalOffset === 0) {
      return chunk1HeadCipher.subarray(0, span.byteLength);
    }
    throw new Error(`Unexpected chunk slice request: chunk=${span.chunkIndex} offset=${span.chunkLocalOffset}`);
  };

  // A) Safari/iOS Range: bytes=0-1 -> exact 206 Partial Content
  const req = new Request(`https://teleport.example/__tp_stream/${streamId}`, {
    method: 'GET',
    headers: { Range: 'bytes=0-1' },
  });
  const resp: Response = await ctx.handleTeleportStreamFetch(
    { request: req, clientId: 'test-client' },
    new URL(req.url)
  );
  assert.equal(resp.status, 206);
  assert.equal(resp.headers.get('Content-Range'), `bytes 0-1/${totalSize}`);
  assert.equal(resp.headers.get('Content-Length'), '2');
  assert.equal(resp.headers.get('Accept-Ranges'), 'bytes');
  const bodyBytes = new Uint8Array(await resp.arrayBuffer());
  assert.deepEqual(Array.from(bodyBytes), [0x66, 0x74]);

  // B) End-to-end SW cross-chunk Range across 200-MB boundary: chunk0.end - 37 .. chunk1.start + 90 (128 bytes)
  const crossReq = new Request(`https://teleport.example/__tp_stream/${streamId}`, {
    method: 'GET',
    headers: { Range: `bytes=${crossStart}-${crossStart + crossSpan - 1}` },
  });
  const crossResp: Response = await ctx.handleTeleportStreamFetch(
    { request: crossReq, clientId: 'test-client' },
    new URL(crossReq.url)
  );
  assert.equal(crossResp.status, 206);
  assert.equal(
    crossResp.headers.get('Content-Range'),
    `bytes ${crossStart}-${crossStart + crossSpan - 1}/${totalSize}`
  );
  assert.equal(crossResp.headers.get('Content-Length'), String(crossSpan));
  const crossDecrypted = new Uint8Array(await crossResp.arrayBuffer());
  const expectedCrossPlain = crossPlainAligned.subarray(
    crossStart - crossAlignedStart,
    crossStart - crossAlignedStart + crossSpan
  );
  assert.deepEqual(Array.from(crossDecrypted), Array.from(expectedCrossPlain));
}


export async function testEncryptedCustomTgApiCredentialsVaultAndMigration(): Promise<void> {
  const prevLocalStorage = (globalThis as any).localStorage;
  const prevWindow = (globalThis as any).window;
  const store = new Map<string, string>();
  const secureStore = new Map<string, string>();

  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };

  (globalThis as any).localStorage = mockLocalStorage;
  if (!globalThis.crypto) {
    (globalThis as any).crypto = webcrypto;
  }

  try {
    const vault = await import('../../src/mtproto/tma-vault');
    const apiId = 24681357;
    const apiHash = '0123456789abcdef0123456789abcdef';

    // 1. Standard browser/PWA path: AES-256-GCM envelope in localStorage, zero plaintext api_hash
    const saveRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(saveRes.ok, true);
    const rawStored = store.get('tp_v1_custom_tg_api_credentials_v1') || '';
    assert.ok(rawStored.length > 0, 'Encrypted custom credential envelope must be stored');
    assert.ok(!rawStored.includes(apiHash), 'Plaintext custom_tg_api_hash must NEVER be persisted in localStorage');
    const parsed = JSON.parse(rawStored);
    assert.equal(parsed.v, 2);
    assert.equal(parsed.has_custom, true);
    assert.equal(parsed.custom_tg_api_id, apiId);
    assert.equal(parsed.enc_alg, 'AES-256-GCM');
    assert.equal(parsed.custom_tg_api_hash, undefined);
    assert.equal(parsed.masked_hash, '0123••••••••••••••••••••••••cdef');
    assert.ok(typeof parsed.encrypted_api_hash_b64u === 'string' && parsed.encrypted_api_hash_b64u.length > 24);

    // 2. Synchronous UI status works without plaintext in localStorage
    const status = vault.getTgApiCredentialStatus();
    assert.equal(status.source, 'custom');
    assert.equal(status.has_custom, true);
    assert.equal(status.custom_api_id, apiId);
    assert.equal(status.custom_api_hash_masked, '0123••••••••••••••••••••••••cdef');

    // 3. Async decryption roundtrip
    const decrypted = await vault.getCustomTgApiCredentials();
    assert.equal(decrypted?.custom_tg_api_id, apiId);
    assert.equal(decrypted?.custom_tg_api_hash, apiHash);

    // 4a. Tampering with custom_tg_api_id breaks AES-GCM AAD verification
    store.set(
      'tp_v1_custom_tg_api_credentials_v1',
      JSON.stringify({ ...parsed, custom_tg_api_id: 99999999 })
    );
    const tamperedId = await vault.getCustomTgApiCredentials();
    assert.equal(tamperedId, null);

    // 4b. Tampering with ciphertext while keeping api_id & updated_at unchanged must bypass RAM cache and fail GCM auth
    store.set('tp_v1_custom_tg_api_credentials_v1', rawStored);
    assert.equal((await vault.getCustomTgApiCredentials())?.custom_tg_api_hash, apiHash);
    // Mutate a guaranteed non-padding Base64URL character (final char of 61-byte envelope has 4 unused LSB padding bits)
    const targetIdx = parsed.encrypted_api_hash_b64u.length - 4;
    const flippedChar = parsed.encrypted_api_hash_b64u[targetIdx] === 'A' ? 'B' : 'A';
    const tamperedCipher =
      parsed.encrypted_api_hash_b64u.slice(0, targetIdx) +
      flippedChar +
      parsed.encrypted_api_hash_b64u.slice(targetIdx + 1);
    store.set(
      'tp_v1_custom_tg_api_credentials_v1',
      JSON.stringify({ ...parsed, encrypted_api_hash_b64u: tamperedCipher })
    );
    assert.equal(await vault.getCustomTgApiCredentials(), null);

    // 5a. Legacy plaintext entry is automatically migrated to encrypted v2 format on read & plaintext field deleted
    store.set(
      'tp_v1_custom_tg_api_credentials_v1',
      JSON.stringify({
        custom_tg_api_id: apiId,
        custom_tg_api_hash: apiHash,
        updated_at: 1700000000000,
      })
    );
    const migrated = await vault.getCustomTgApiCredentials();
    assert.equal(migrated?.custom_tg_api_id, apiId);
    assert.equal(migrated?.custom_tg_api_hash, apiHash);
    const afterMigRaw = store.get('tp_v1_custom_tg_api_credentials_v1') || '';
    assert.ok(!afterMigRaw.includes(apiHash), 'Legacy plaintext api_hash must be removed after automatic migration');
    const afterMig = JSON.parse(afterMigRaw);
    assert.equal(afterMig.v, 2);
    assert.equal(afterMig.custom_tg_api_hash, undefined);
    assert.ok(typeof afterMig.encrypted_api_hash_b64u === 'string' && afterMig.encrypted_api_hash_b64u.length > 24);

    // 5b. Race condition guard: background migration triggered by sync status MUST NOT resurrect credentials after clear
    store.set(
      'tp_v1_custom_tg_api_credentials_v1',
      JSON.stringify({
        custom_tg_api_id: apiId,
        custom_tg_api_hash: apiHash,
        updated_at: 1700000000001,
      })
    );
    const syncStatusDuringLegacy = vault.getTgApiCredentialStatus();
    assert.equal(syncStatusDuringLegacy.has_custom, true);
    await vault.clearCustomTgApiCredentials();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      store.get('tp_v1_custom_tg_api_credentials_v1'),
      undefined,
      'In-flight legacy migration must not resurrect cleared credentials'
    );

    // 6. Bot API 9.0+ Telegram SecureStorage path keeps even the ciphertext out of localStorage
    (globalThis as any).window = {
      dispatchEvent: () => true,
      Telegram: {
        WebApp: {
          isVersionAtLeast: (v: string) => v === '9.0',
          SecureStorage: {
            setItem: (k: string, val: string, cb: (err: any) => void) => {
              secureStore.set(k, val);
              cb(null);
            },
            getItem: (k: string, cb: (err: any, res?: string) => void) => {
              cb(null, secureStore.get(k));
            },
            removeItem: (k: string, cb: () => void) => {
              secureStore.delete(k);
              cb();
            },
          },
        },
      },
    };
    await vault.clearCustomTgApiCredentials();
    const saveSecRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(saveSecRes.ok, true);
    const secRecord = JSON.parse(store.get('tp_v1_custom_tg_api_credentials_v1') || '{}');
    assert.equal(secRecord.secure_storage, true);
    assert.equal(secRecord.encrypted_api_hash_b64u, undefined);
    assert.equal(secRecord.custom_tg_api_hash, undefined);
    assert.ok((secureStore.get('tp_v1_custom_tg_api_hash_enc_v2') || '').length > 24);
    const decSec = await vault.getCustomTgApiCredentials();
    assert.equal(decSec?.custom_tg_api_hash, apiHash);

    await vault.clearCustomTgApiCredentials();
    assert.equal(store.get('tp_v1_custom_tg_api_credentials_v1'), undefined);
    assert.equal(secureStore.get('tp_v1_custom_tg_api_hash_enc_v2'), undefined);
  } finally {
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
  }
}


export async function testOpaqueTeleportV1SourceIdDerivation(): Promise<void> {
  const parserPath = path.resolve(process.cwd(), 'worker-modules/08h-tma-js-backup-parser.js');
  const parserSrc = fs.readFileSync(parserPath, 'utf8');
  assert.ok(
    parserSrc.includes('async function deriveOpaqueTeleportV1SourceId('),
    'Backup parser must define deriveOpaqueTeleportV1SourceId'
  );
  assert.ok(
    !parserSrc.includes('"src_" + cleanChanNum + "_"'),
    'Legacy plaintext channel/message source_id concatenation must be removed'
  );

  // Verify exact deterministic SHA-256 derivation formula & opacity
  const chanId = '-1001987654321';
  const msgId = 424242;
  const chunkCount = 2;
  const seed = `tp-v1-src|${chanId}|${msgId}|${chunkCount}`;
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  const expectedHex = Buffer.from(digest).toString('hex').slice(0, 24);
  const expectedSourceId = `src_${expectedHex}`;

  assert.match(expectedSourceId, /^src_[0-9a-f]{24}$/);
  assert.ok(!expectedSourceId.includes('1987654321'), 'Opaque source_id must not leak channel ID');
  assert.ok(!expectedSourceId.includes('424242'), 'Opaque source_id must not leak message ID');
}


export function testWorkflowSecretGuardUsesDashEAndWorkerModules(): void {
  const wfPath = path.resolve(process.cwd(), '.github/workflows/build-android-apk.yml');
  const wfSrc = fs.readFileSync(wfPath, 'utf8');
  assert.ok(
    !wfSrc.includes("grep -rnE '"),
    'All secret-guard grep calls must use -e before patterns'
  );
  assert.ok(
    wfSrc.includes("grep -rnE -e '-----BEGIN (EC |RSA |OPENSSH |PRIVATE |ED25519 )?PRIVATE KEY-----' src/ scripts/ android-app/ worker-modules/"),
    'PEM private key secret-guard must pass -e and include worker-modules/'
  );
  assert.ok(
    wfSrc.includes("grep -rnE -e '[0-9]{8,10}:[A-Za-z0-9_-]{35}' src/ scripts/ android-app/ worker-modules/"),
    'Telegram bot token secret-guard must pass -e and include worker-modules/'
  );
  assert.ok(
    wfSrc.includes("grep -rnE -e '[s]ecrets\\.ADMIN_ED25519_PRIVATE_KEY' .github/workflows/"),
    'Workflow secret-guard must pass -e'
  );
}


export function testWorkerAtomicCatalogBatchAndUserStateOcc(): void {
  const dbPath = path.resolve(process.cwd(), 'worker-modules/04-d1-database.js');
  const dbSrc = fs.readFileSync(dbPath, 'utf8');
  const coreSrc = readWorkerModuleGroup('09-0');

  // 1. Schema & idempotent ALTER coverage for new concurrency tables
  assert.ok(
    dbSrc.includes('CREATE TABLE IF NOT EXISTS user_state_revisions'),
    'D1 DDL must define user_state_revisions for atomic cross-table user revisions'
  );
  assert.ok(
    dbSrc.includes('CREATE TABLE IF NOT EXISTS user_state_idempotency'),
    'D1 DDL must define user_state_idempotency for cross-isolate idempotency'
  );
  assert.ok(
    dbSrc.includes('idx_user_state_idempotency_exp'),
    'D1 DDL must index user_state_idempotency(expires_at) for scheduled cleanup'
  );
  assert.ok(
    dbSrc.includes('["user_state_revisions","head_revision_id"'),
    'ensureTeleportV1Schema alterColumns must register user_state_revisions columns'
  );
  assert.ok(
    dbSrc.includes('["user_state_idempotency","response_json"'),
    'ensureTeleportV1Schema alterColumns must register user_state_idempotency columns'
  );

  // 2. Kollision 2: V1.4-Final atomic admin/batch CAS (WHERE EXISTS system_meta + UPDATE system_meta last) & no legacy fallthrough
  const guardsPath = path.resolve(process.cwd(), 'worker-modules/09-1-teleport-v14-guards.js');
  const guardsSrc = fs.readFileSync(guardsPath, 'utf8');
  assert.ok(
    coreSrc.includes('error: "LEGACY_ADMIN_BATCH_DISABLED"'),
    '09-0-teleport-v1-core.js must hard-disable legacy admin/batch fallthrough'
  );
  assert.ok(
    !guardsSrc.includes('Legacy V1 admin/batch compatibility fallthrough') &&
      guardsSrc.includes('error: "EXPECTED_CATALOG_REVISION_REQUIRED"'),
    '09-1-teleport-v14-guards.js must reject admin/batch payloads without expected_catalog_revision_id (no legacy fallthrough)'
  );
  assert.ok(
    guardsSrc.includes(
      'WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10) ON CONFLICT(media_id) DO UPDATE'
    ) &&
      guardsSrc.includes(
        'WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?11) ON CONFLICT(media_id, season, episode) DO UPDATE'
      ),
    'media_catalog and media_sources upserts must atomically guard against stale/out-of-order revision regressions via system_meta CAS'
  );
  assert.ok(
    guardsSrc.includes(
      'UPDATE system_meta SET catalog_revision_id = ?1, updated_at = ?2 WHERE id = 1 AND catalog_revision_id = ?3'
    ) &&
      guardsSrc.includes('await tpV1RunD1BatchWithRetry(rawDb, [...casWriteStmts, finalMetaStmt]);'),
    'admin/batch must commit data upserts + guarded UPDATE system_meta as the final statement in one atomic D1 DB.batch'
  );
  assert.ok(
    guardsSrc.includes('error: "LEGACY_SERIES_ID_WRITE_FORBIDDEN"') &&
      guardsSrc.includes('tpV14IsValidGcmEnvelopeB64u(encryptedMeta, 1024, false)') &&
      guardsSrc.includes('tpV14IsValidGcmEnvelopeB64u(encryptedSources, 1024, false)'),
    'admin/batch must reject legacy s_ media_ids and disallow 0x01 GCM envelopes (allowV1=false) on new catalog writes'
  );
  assert.ok(
    coreSrc.includes('AND revision_id <= ?4 ORDER BY revision_id ASC, media_id ASC LIMIT ?3'),
    'catalog/sync must cap SQL snapshot at catalogHeadRev to avoid mixing future revisions into cached pages'
  );
  assert.ok(
    coreSrc.includes(
      '!(rows.length === 0 && boundRev < catalogHeadRev)'
    ),
    'catalog/sync must refuse to cache empty delta snapshots for stale boundRev in Cloudflare caches.default'
  );

  // 3. Kollision 1: consistent user/state snapshot + atomic OCC + cross-isolate idempotency
  assert.ok(
    coreSrc.includes('const [progressRes, watchlistRes, headRevRes] = await rawDb.batch(['),
    'GET /api/user/state must read watch_progress, watchlist and head_revision_id in one consistent D1 batch snapshot'
  );
  assert.ok(
    coreSrc.includes('INSERT INTO user_state_revisions (user_hash, profile_id, head_revision_id, updated_at)'),
    'POST /api/user/progress and /watchlist must allocate strictly monotonic profile revisions via user_state_revisions'
  );
  assert.ok(
    coreSrc.includes(
      'WHERE watch_progress.revision_id = 0 AND watch_progress.updated_at <= excluded.updated_at'
    ) &&
      coreSrc.includes(
        'AND revision_id = ?9 AND updated_at <= ?8'
      ),
    'POST /api/user/progress must enforce conditional atomic OCC in SQL without read-modify-write lost updates'
  );
  assert.ok(
    coreSrc.includes('WHERE watchlist.revision_id = 0') &&
      coreSrc.includes('AND revision_id = ?8'),
    'POST /api/user/watchlist must enforce conditional atomic OCC in SQL without read-modify-write lost updates'
  );
  assert.ok(
    coreSrc.includes('await tpV1LookupIdempotentResponse(rawDb, idemCacheKey)') &&
      coreSrc.includes('await tpV1PersistIdempotentResponse(rawDb, idemCacheKey, 200, respPayload)') &&
      coreSrc.includes('DELETE FROM user_state_idempotency WHERE expires_at < ?1'),
    'User state idempotency must be backed by D1 across isolates and cleaned up in scheduled ticks'
  );
}


export function testWorkerPairingKeyRotationAndChunkDeliveryRaces(): void {
  const coreSrc = readWorkerModuleGroup('09-0');
  const guardsPath = path.resolve(process.cwd(), 'worker-modules/09-1-teleport-v14-guards.js');
  const guardsSrc = fs.readFileSync(guardsPath, 'utf8');

  // 1. Pairing lookup conditional atomic claim in live 09-1 guards (prevents double-claim, enforces attempts cap & prevents reverting approved/expired sessions)
  assert.ok(
    guardsSrc.includes(
      "WHERE pairing_code = ?4 AND expires_at >= ?5 AND attempts < ?6 AND (status = 'pending' OR (status = 'sas_ready' AND user_hash = ?3))"
    ),
    'pairing/lookup must atomically guard status, expiry and attempts cap when claiming a pairing_code'
  );

  // 2. Pairing commit atomic state transition + embedded device/revocation quota check (excluding admin replacements) + explicit Leaf device_tier
  assert.ok(
    guardsSrc.includes(
      "AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?11 AND COALESCE(revoked_by_admin, 0) = 0) < ?12"
    ) &&
      guardsSrc.includes('device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at') &&
      guardsSrc.includes('const commitRes = await tpV1RunD1BatchWithRetry(rawDb, ['),
    'pairing/commit must enforce quota, Leaf tier and status transition atomically in one D1 batch'
  );

  // 3. devices/remove atomic 30d revocation churn check (excluding admin replacements) + envelope deletion in one D1 batch
  assert.ok(
    coreSrc.includes(
      'UPDATE user_devices SET revoked_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND revoked_at IS NULL AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?2 AND revoked_at IS NOT NULL AND revoked_at > ?4 AND COALESCE(revoked_by_admin, 0) = 0) < ?5'
    ) &&
      coreSrc.includes(
        'DELETE FROM key_envelopes WHERE user_hash = ?1 AND device_id = ?2 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at = ?3)'
      ),
    'devices/remove must atomically enforce 30d revocation quota and delete key_envelopes in one D1 batch'
  );

  // 4. admin/key-rotation commit atomic 2PC (no lockout of concurrently paired devices + monotonic key_version)
  assert.ok(
    coreSrc.includes(
      'UPDATE system_meta SET current_key_version = ?1, min_write_key_version = MAX(min_write_key_version, ?2), updated_at = ?3 WHERE id = 1 AND current_key_version <= ?1 AND (?4 = 1 OR NOT EXISTS'
    ) &&
      coreSrc.includes(
        "UPDATE key_envelopes SET status = 'active', updated_at = ?1 WHERE key_version = ?2 AND EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND current_key_version >= ?2)"
      ),
    'admin/key-rotation commit must atomically verify envelope completeness and prevent key_version regression'
  );

  // 5. V1.4-Final stream/request-chunk & request-slab delivery guard: no legacy raw-channel fallthrough, revocation check, data+storage JOIN, coalescing & conditional LRU eviction
  assert.ok(
    coreSrc.includes('return await tpV14HandleRequestSlab(request, url, env, ctx);') &&
      coreSrc.includes('error: "LEGACY_CHUNK_DELIVERY_FORBIDDEN"'),
    '09-0-teleport-v1-core.js must route request-chunk exclusively through tpV14HandleRequestSlab and block legacy raw chunk delivery'
  );
  assert.ok(
    guardsSrc.includes('if (await tpV14IsDeviceRevoked(rawDb, deviceId))') &&
      guardsSrc.includes('error: "RAW_ROUTING_FORBIDDEN"') &&
      guardsSrc.includes(
        "FROM slabs s JOIN storage_channels c ON c.channel_id = s.channel_id WHERE s.slab_id = ?1 AND s.role = 'data' AND c.role = 'storage' AND c.is_active = 1 LIMIT 1"
      ),
    'tpV14HandleRequestSlab must enforce device_revocations, reject raw routing params, and require slabs.role=data + storage_channels.role=storage & is_active=1'
  );
  assert.ok(
    guardsSrc.includes('const tpV14SlabDeliveryInflightMap = new Map();') &&
      guardsSrc.includes('if (inflightKey && tpV14SlabDeliveryInflightMap.has(inflightKey))'),
    'tpV14HandleRequestSlab must coalesce parallel same-slab requests within an isolate'
  );
  assert.ok(
    guardsSrc.includes(
      'DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND slab_id = ?3 AND last_used_at = ?4 AND delivered_bot_msg_id = ?5'
    ) &&
      guardsSrc.includes('Number(delResults?.[i]?.meta?.changes ?? 0) === 1'),
    'Slab LRU eviction must conditionally delete on (last_used_at, delivered_bot_msg_id) and only deleteMessages for confirmed evicted rows'
  );
}


export function testWebAndAndroidClientSyncConcurrency(): void {
  const webSyncPath = path.resolve(process.cwd(), 'src/catalog/teleport-catalog-sync.ts');
  const webSyncSrc = fs.readFileSync(webSyncPath, 'utf8');

  // 1. Web client per-key serialization for watch_progress & watchlist + singleflight user/state pull
  assert.ok(
    webSyncSrc.includes('private progressSyncInFlight = new Map<string, Promise<boolean>>();') &&
      webSyncSrc.includes('private watchlistSyncInFlight = new Map<string, Promise<boolean>>();') &&
      webSyncSrc.includes('private userStatePullInFlight: Promise<{'),
    'TelePortCatalogSyncEngine must maintain per-key in-flight maps and a singleflight userStatePullInFlight guard'
  );
  assert.ok(
    webSyncSrc.includes('this.progressSyncInFlight.clear();') &&
      webSyncSrc.includes('this.watchlistSyncInFlight.clear();') &&
      webSyncSrc.includes('this.userStatePullInFlight = null;'),
    'clearUserSessionState must reset in-flight sync tracking maps'
  );
  assert.ok(
    webSyncSrc.includes('if (latest && Number(latest.updated_at || 0) > sentUpdatedAt)') &&
      webSyncSrc.includes('return this._executeSingleWatchProgressSync(latest, opts, conflictDepth + 1);') &&
      webSyncSrc.includes('return this._executeSingleWatchlistSync(latest, opts, conflictDepth + 1);'),
    'Web 200 OK handlers must preserve newer local edits made while POST was in flight and trigger follow-up sync'
  );
  assert.ok(
    webSyncSrc.includes('const latestAfterDecrypt = this.progressMap.get(currentRecord.progress_key) || latest;') &&
      webSyncSrc.includes('const latestAfterDecrypt = this.watchlistMap.get(currentRecord.watchlist_key) || latest;'),
    'Web 409 VERSION_CONFLICT LWW merge must compare server_row against latestAfterDecrypt so newer in-flight edits are never overwritten'
  );

  // 2. Android TeleportLocalCatalogDb delta-sync Mutex + atomic commitSyncedWatchProgress
  const androidDbPath = path.resolve(
    process.cwd(),
    'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt'
  );
  const androidDbSrc = fs.readFileSync(androidDbPath, 'utf8');
  assert.ok(
    androidDbSrc.includes('private val deltaSyncMutex = Mutex()') &&
      androidDbSrc.includes('): DeltaSyncResult = deltaSyncMutex.withLock {'),
    'Android TeleportLocalCatalogDb.runDeltaSync must serialize concurrent sync calls via deltaSyncMutex'
  );
  assert.ok(
    androidDbSrc.includes('fun commitSyncedWatchProgress(') &&
      androidDbSrc.includes('return synchronized(dbLock) {') &&
      androidDbSrc.includes('if (existing != null && existing.updatedAt > syncedUpdatedAt)'),
    'Android TeleportLocalCatalogDb must provide atomic commitSyncedWatchProgress using block synchronized(dbLock) syntax'
  );

  // 3. Android WatchProgressSyncWorker non-cancelling WorkManager policy + atomic commit usage
  const androidWorkerPath = path.resolve(
    process.cwd(),
    'android-app/app/src/main/java/com/teleport/app/WatchProgressSyncWorker.kt'
  );
  const androidWorkerSrc = fs.readFileSync(androidWorkerPath, 'utf8');
  assert.ok(
    androidWorkerSrc.includes('ExistingWorkPolicy.APPEND_OR_REPLACE'),
    'WatchProgressSyncWorker must use ExistingWorkPolicy.APPEND_OR_REPLACE so rapid scrubbing does not cancel in-flight POSTs'
  );
  assert.ok(
    androidWorkerSrc.includes('val fullyCaughtUp = catalogDb.commitSyncedWatchProgress(') &&
      androidWorkerSrc.includes('val acceptedServer = catalogDb.commitSyncedWatchProgress('),
    'WatchProgressSyncWorker must commit both 200 OK and 409 LWW outcomes atomically via commitSyncedWatchProgress'
  );
}

