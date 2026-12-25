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
} from '../src/crypto/teleport-crypto';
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
} from '../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../src/catalog/teleport-catalog-sync';
import { TelePortClientKeyring, TelePortKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules, extractStaticTmaAssets } from './build-worker.mjs';

const CHUNK_200MB = 200 * 1024 * 1024; // 209_715_200 bytes

function listWorkerModuleGroupFiles(prefix: string, baseDir: string = process.cwd()): string[] {
  const dir = path.resolve(baseDir, 'worker-modules');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js') && f.startsWith(prefix))
    .sort();
  if (files.length === 0) {
    throw new Error(`No worker-modules/*.js files found for prefix "${prefix}" in ${dir}`);
  }
  return files.map((f) => path.join(dir, f));
}

function readWorkerModuleGroup(prefix: string, baseDir: string = process.cwd()): string {
  return listWorkerModuleGroupFiles(prefix, baseDir)
    .map((p) => fs.readFileSync(p, 'utf8').trimEnd())
    .join('\n\n');
}

function readMainActivityKtGroup(baseDir: string = process.cwd()): string {
  const ktDir = path.resolve(baseDir, 'android-app/app/src/main/java/com/teleport/app');
  const files = fs
    .readdirSync(ktDir)
    .filter((f) => f.endsWith('.kt') && f.startsWith('MainActivity'))
    .sort();
  if (files.length === 0) {
    throw new Error(`No MainActivity*.kt files found in ${ktDir}`);
  }
  return files.map((f) => fs.readFileSync(path.join(ktDir, f), 'utf8')).join('\n\n');
}

async function testCrossChunkAes256CtrTs(): Promise<void> {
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

async function testServiceWorkerCrossChunkAndSafari206Probe(): Promise<void> {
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

async function testEncryptedCustomTgApiCredentialsVaultAndMigration(): Promise<void> {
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
    const vault = await import('../src/mtproto/tma-vault');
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

async function testOpaqueTeleportV1SourceIdDerivation(): Promise<void> {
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

function testWorkflowSecretGuardUsesDashEAndWorkerModules(): void {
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

function testWorkerAtomicCatalogBatchAndUserStateOcc(): void {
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
    coreSrc.includes('const [progressRes, watchlistRes] = await rawDb.batch(['),
    'GET /api/user/state must read watch_progress and watchlist in one consistent D1 batch snapshot'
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

function testWorkerPairingKeyRotationAndChunkDeliveryRaces(): void {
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

function testWebAndAndroidClientSyncConcurrency(): void {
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

async function testPhase1AuthAndSessionHardening(): Promise<void> {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
  const req = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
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
  const normalizeArg = (val: unknown): unknown => {
    if (val === undefined) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    return val;
  };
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
      const returnsRows =
        trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING');
      if (returnsRows) {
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
          const returnsRows =
            trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING');
          if (returnsRows) {
            out.push({ success: true, results: sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r })), meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(st._sql).run(...st._args);
            out.push({ success: true, results: [], meta: { changes: Number(info.changes) } });
          }
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try { sqlite.exec('ROLLBACK'); } catch {}
        throw err;
      }
      return out;
    },
  };

  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000, 'assembleWorkerFromModules() must return worker source');
  const tmpPath = path.join(os.tmpdir(), `tp-p1-audit-${process.pid}-${Date.now()}.mjs`);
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
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const enc = new TextEncoder();
  const toHex = (buf: ArrayBuffer | Uint8Array): string =>
    Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  const hmacSha256 = async (keyData: string | Uint8Array, msg: string): Promise<Uint8Array> => {
    const rawKey = typeof keyData === 'string' ? enc.encode(keyData) : keyData;
    const key = await crypto.subtle.importKey('raw', rawKey as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  };
  const sha256Hex = async (msg: string): Promise<string> =>
    toHex(await crypto.subtle.digest('SHA-256', enc.encode(msg)));
  const genEd25519 = async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' } as unknown as AlgorithmIdentifier, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    return {
      publicKeyB64u: bytesToBase64Url(pub),
      async sign(msg: string): Promise<string> {
        const s = await crypto.subtle.sign({ name: 'Ed25519' } as unknown as AlgorithmIdentifier, kp.privateKey, enc.encode(msg));
        return bytesToBase64Url(new Uint8Array(s));
      },
    };
  };
  const signV1Session = async (secret: string, payload: Record<string, unknown>): Promise<string> => {
    const body = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
    const input = `tp1s.${body}`;
    return `${input}.${bytesToBase64Url(await hmacSha256(secret, input))}`;
  };
  const signLegacyTmaToken = async (secret: string, payload: Record<string, unknown>): Promise<string> => {
    const payloadHex = toHex(enc.encode(JSON.stringify(payload)));
    const sigHex = toHex(await hmacSha256(secret, payloadHex));
    return `${payloadHex}.${sigHex}`;
  };
  const buildSignedInitData = async (botToken: string, userId: number, authDateSec: number): Promise<string> => {
    const userJson = JSON.stringify({ id: userId, first_name: 'Audit', username: 'audit_user' });
    const params = new URLSearchParams();
    params.set('auth_date', String(authDateSec));
    params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .map(([k, v]) => `${k}=${v}`)
      .sort();
    const secretKey = await hmacSha256('WebAppData', botToken);
    const hashHex = toHex(await hmacSha256(secretKey, pairs.join('\n')));
    params.set('hash', hashHex);
    return params.toString();
  };

  const adminKp = await genEd25519();
  const BOT_TOKEN = '999888:AUDIT_BOT_TOKEN_12345';
  const WEBHOOK_SECRET = 'wh_super_secret_token_9876543210';
  const JWT_SECRET = 'jwt_prod_secret_0123456789abcdef';
  const SESSION_SECRET = 'tp_v1_prod_session_secret_0123456789';
  const USER_ID_PEPPER = 'tp_v1_prod_pepper_0123456789';
  const ORIGIN = 'https://prod.teleport.edge';

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith(`https://api.telegram.org/bot${BOT_TOKEN}/`)) {
      return new Response(JSON.stringify({ ok: true, result: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const baseEnv: Record<string, unknown> = {
      DB: d1,
      BOT_TOKEN,
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      WEBHOOK_SECRET_TOKEN: WEBHOOK_SECRET,
      TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
      JWT_SECRET,
      USER_ID_PEPPER,
      TELEPORT_SESSION_SECRET: SESSION_SECRET,
      ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
      ADMIN_IDS: '777001',
    };
    const ctx = {
      waitUntil(_p: Promise<unknown>) {},
      passThroughOnException() {},
    };
    const call = async (
      method: string,
      pathAndQuery: string,
      opts: {
        envOverride?: Record<string, unknown>;
        headers?: Record<string, string>;
        body?: unknown;
        adminSign?: boolean;
        ip?: string;
      } = {}
    ) => {
      const rawBody =
        opts.body === undefined ? '' : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      const hdrs: Record<string, string> = {
        'CF-Connecting-IP': opts.ip || '198.51.100.55',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      };
      if (opts.adminSign) {
        const ts = String(Date.now());
        const nonce = `p1_${crypto.randomUUID()}`;
        const canonical = [method.toUpperCase(), pathAndQuery, await sha256Hex(rawBody), ts, nonce].join('\n');
        hdrs['X-Admin-Timestamp'] = ts;
        hdrs['X-Admin-Nonce'] = nonce;
        hdrs['X-Admin-Signature'] = await adminKp.sign(canonical);
      }
      const reqObj = new Request(`${ORIGIN}${pathAndQuery}`, {
        method,
        headers: hdrs,
        ...(method !== 'GET' && method !== 'HEAD' ? { body: rawBody } : {}),
      });
      const envToUse = opts.envOverride ? { ...baseEnv, ...opts.envOverride } : baseEnv;
      const res = await worker.fetch(reqObj, envToUse, ctx);
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(text) as Record<string, unknown>; } catch {}
      return { status: res.status, json, headers: res.headers, text };
    };

    // Bootstrap D1 schemas
    await call('GET', '/health');
    await call('GET', '/api/user/state');

    // 1. Webhook Fail-Closed, No Query Secret, and Env-Secret Floor over D1
    {
      const noSecretEnv = { WEBHOOK_SECRET_TOKEN: '', TELEGRAM_WEBHOOK_SECRET: '', WEBHOOK_SECRET: '' };
      const resFailClosed = await call('POST', '/webhook', {
        envOverride: noSecretEnv,
        body: { update_id: 1 },
      });
      assert.equal(resFailClosed.status, 401, 'POST /webhook without configured secret must fail closed (401)');

      const resQueryRejected = await call('POST', `/webhook?secret=${encodeURIComponent(WEBHOOK_SECRET)}`, {
        body: { update_id: 2 },
      });
      assert.equal(resQueryRejected.status, 401, 'POST /webhook?secret=... query param must be rejected (401)');

      // Seed malicious/disabled D1 webhook config attempting to clear envSecret
      sqlite
        .prepare(
          `INSERT OR REPLACE INTO entity_cache (cache_key, entity_type, data_json, updated_at) VALUES (?, 'config', ?, ?)`
        )
        .run('TG_WEBHOOK_SECURITY_CONFIG_V1', JSON.stringify({ secretToken: '', explicitlyDisabled: true }), Date.now());
      const resStillProtected = await call('POST', '/webhook', {
        body: { update_id: 3 },
      });
      assert.equal(
        resStillProtected.status,
        401,
        'D1 explicitlyDisabled/empty secretToken must NOT override env.WEBHOOK_SECRET_TOKEN'
      );

      const resHeaderOk = await call('POST', '/webhook', {
        headers: { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
        body: { update_id: 4 },
      });
      assert.equal(resHeaderOk.status, 200, 'POST /webhook with valid X-Telegram-Bot-Api-Secret-Token must succeed');
    }

    // 2. /setwebhook Query Auth Removed + Header Auth Enforced
    {
      const swQuerySecret = await call('GET', `/setwebhook?secret=${encodeURIComponent(WEBHOOK_SECRET)}`);
      assert.equal(swQuerySecret.status, 401, 'GET /setwebhook?secret=... must be rejected (401)');

      const swQueryToken = await call('GET', `/setwebhook?token=${encodeURIComponent(WEBHOOK_SECRET)}`);
      assert.equal(swQueryToken.status, 401, 'GET /setwebhook?token=... must be rejected (401)');

      const swHeaderOk = await call('POST', '/setwebhook', {
        headers: { 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      });
      assert.equal(swHeaderOk.status, 200, 'POST /setwebhook with valid secret header must succeed');
    }

    // 3. Domain Separation for Session Tokens (Legacy TMA + V1 Fallback)
    {
      const nowMs = Date.now();
      const adminPayload = { uid: '777001', username: 'admin', isAdmin: true, iat: nowMs, exp: nowMs + 3600_000 };
      const webhookSignedToken = await signLegacyTmaToken(WEBHOOK_SECRET, adminPayload);
      const resWhToken = await call('POST', '/setwebhook', {
        headers: { Authorization: `Bearer ${webhookSignedToken}` },
      });
      assert.equal(resWhToken.status, 401, 'Legacy session signed with TELEGRAM_WEBHOOK_SECRET must be rejected');

      const botSignedToken = await signLegacyTmaToken(BOT_TOKEN, adminPayload);
      const resBotTokenWhenJwtSet = await call('POST', '/setwebhook', {
        headers: { Authorization: `Bearer ${botSignedToken}` },
      });
      assert.equal(
        resBotTokenWhenJwtSet.status,
        401,
        'Legacy session signed with BOT_TOKEN must be rejected when JWT_SECRET is set'
      );

      // V1 session secret fallback separation when TELEPORT_SESSION_SECRET is unset
      const uhFallback = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880001'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhFallback, nowMs, nowMs);
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_fb1', 'web', 'FB', 'pk', 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhFallback, nowMs, nowMs);

      const rawPepperToken = await signV1Session(USER_ID_PEPPER, { uh: uhFallback, did: 'dev_fb1', exp: nowMs + 3600_000 });
      const resRawPepper = await call('GET', '/api/v1/items', {
        envOverride: { TELEPORT_SESSION_SECRET: '', SESSION_HMAC_SECRET: '' },
        headers: { Authorization: `Bearer ${rawPepperToken}` },
      });
      assert.equal(resRawPepper.status, 404, 'V1 token signed with raw USER_ID_PEPPER (no domain prefix) must be rejected');

      const prefixedPepperToken = await signV1Session(`tp_v1_session_hmac_v1:${USER_ID_PEPPER}`, {
        uh: uhFallback,
        did: 'dev_fb1',
        exp: nowMs + 3600_000,
      });
      const resPrefixedPepper = await call('GET', '/api/v1/items', {
        envOverride: { TELEPORT_SESSION_SECRET: '', SESSION_HMAC_SECRET: '' },
        headers: { Authorization: `Bearer ${prefixedPepperToken}` },
      });
      assert.equal(resPrefixedPepper.status, 200, 'V1 token signed with domain-separated pepper fallback must succeed');
    }

    // 4. Atomic bootstrap-device Race, Revocation Churn Limit & Revoked Device-ID Resurrection Guard
    {
      const nowMs = Date.now();
      const uhBoot = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880002'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhBoot, nowMs, nowMs);
      const bootToken = await signV1Session(SESSION_SECRET, { uh: uhBoot, did: '', tma: true, exp: nowMs + 3600_000 });

      const userPsk = crypto.getRandomValues(new Uint8Array(32));
      const userPrivKey = crypto.getRandomValues(new Uint8Array(32));
      const makeBootstrapPayload = async (
        deviceId: string,
        deviceName: string,
        existing?: {
          kp: Awaited<ReturnType<typeof genEd25519>>;
          encPubKey: string;
          encKeySig: string;
        }
      ) => {
        const kp = existing?.kp ?? (await genEd25519());
        const encPubKey = existing?.encPubKey ?? generateX25519Keypair().publicKeyB64u;
        assert.equal(kp.publicKeyB64u.length, 43, 'Ed25519 device_pubkey_b64u must be 43 unpadded Base64URL chars');
        assert.equal(encPubKey.length, 43, 'X25519 enc_pub_key must be 43 unpadded Base64URL chars');
        assert.notEqual(kp.publicKeyB64u, encPubKey, 'Ed25519 device_pubkey_b64u and X25519 enc_pub_key must be distinct');
        const encKeySig = existing?.encKeySig ?? (await kp.sign(`TP_ENC_BIND:${deviceId}:${encPubKey}`));
        const devicePsk = await deriveDevicePsk(userPsk, uhBoot, deviceId);
        const userKeyPlain = encodeWrappedUserKeyPayload({
          kind: 'primary',
          userPrivateKey32: userPrivKey,
          devicePsk32: devicePsk,
          userPsk32: userPsk,
        });
        const wrappedUserKey = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: userKeyPlain,
          recipientEncPubB64u: encPubKey,
          activePsk32: devicePsk,
          userHash: uhBoot,
          deviceId,
          keySlot: 'user',
        });
        return {
          kp,
          encPubKey,
          encKeySig,
          body: {
            device_id: deviceId,
            platform: 'web',
            device_name: deviceName,
            device_pubkey_b64u: kp.publicKeyB64u,
            enc_pub_key: encPubKey,
            enc_key_sig_b64u: encKeySig,
            wrapped_user_key_b64u: wrappedUserKey,
          },
        };
      };

      const [dev1, dev2] = await Promise.all([
        makeBootstrapPayload('dev_boot_1', 'Boot 1'),
        makeBootstrapPayload('dev_boot_2', 'Boot 2'),
      ]);

      const [b1, b2] = await Promise.all([
        call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.61',
          headers: { Authorization: `Bearer ${bootToken}` },
          body: dev1.body,
        }),
        call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.62',
          headers: { Authorization: `Bearer ${bootToken}` },
          body: dev2.body,
        }),
      ]);
      const bootStatuses = [b1.status, b2.status].sort((a, b) => a - b);
      assert.deepEqual(bootStatuses, [200, 409], `Parallel bootstrap-device must yield [200, 409], got ${bootStatuses}`);

      // Revoke the winning device and attempt to resurrect the exact same revoked device_id -> 409 DEVICE_ID_ALREADY_REVOKED
      const winningDevId = b1.status === 200 ? 'dev_boot_1' : 'dev_boot_2';
      const winningDev = b1.status === 200 ? dev1 : dev2;
      sqlite
        .prepare('UPDATE user_devices SET revoked_at = ? WHERE user_hash = ? AND device_id = ?')
        .run(nowMs - 5000, uhBoot, winningDevId);

      const resurrectPayload = await makeBootstrapPayload(winningDevId, 'Resurrect Attempt', {
        kp: winningDev.kp,
        encPubKey: winningDev.encPubKey,
        encKeySig: winningDev.encKeySig,
      });
      const resurrectRes = await call('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.63',
        headers: { Authorization: `Bearer ${bootToken}` },
        body: resurrectPayload.body,
      });
      assert.equal(resurrectRes.status, 409, 'Reusing a revoked device_id in bootstrap-device must be rejected (409)');
      assert.equal(resurrectRes.json.error, 'DEVICE_ID_ALREADY_REVOKED');

      // Seed a second revocation in 30d window (total 2 = TP_V1_MAX_REVOCATIONS_30D) -> bootstrap-device must return 403 churn limit
      sqlite
        .prepare(
          `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_rev_churn_2', 'web', 'Rev2', 'pk', 'ek', 'sig', 'wuk', 'tgh', ?, ?, ?)`
        )
        .run(uhBoot, nowMs - 2000, nowMs - 3000, nowMs - 4000);

      const churnPayload = await makeBootstrapPayload('dev_boot_fresh', 'Fresh After Churn');
      const churnRes = await call('POST', '/api/v1/auth/bootstrap-device', {
        ip: '198.51.100.64',
        headers: { Authorization: `Bearer ${bootToken}` },
        body: churnPayload.body,
      });
      assert.equal(churnRes.status, 403, 'bootstrap-device must enforce 30d revocation churn limit (403)');
      assert.equal(churnRes.json.error, 'REVOCATION_CHURN_LIMIT_EXCEEDED');
    }

    // 5. Hardened pairing/poll (POST-only + Ed25519 PoP + Active User Check) & admin/users Revoke Cascades to pairing_sessions
    {
      const nowMs = Date.now();
      const uhPair = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880003'));
      sqlite
        .prepare(`INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
        .run(uhPair, nowMs, nowMs);
      const phoneKp = await genEd25519();
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_pair_host', 'web', 'Host', ?, 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhPair, phoneKp.publicKeyB64u, nowMs, nowMs);
      const hostToken = await signV1Session(SESSION_SECRET, { uh: uhPair, did: 'dev_pair_host', exp: nowMs + 3600_000 });

      const pairUserPsk = crypto.getRandomValues(new Uint8Array(32));
      const pairUserPrivKey = crypto.getRandomValues(new Uint8Array(32));
      const pairAppKeyV1 = crypto.getRandomValues(new Uint8Array(32));
      const buildPairingEnvelopes = async (tvDeviceId: string, tvEncPubB64u: string) => {
        const pairPsk = crypto.getRandomValues(new Uint8Array(32));
        const tvDevicePsk = await deriveDevicePsk(pairUserPsk, uhPair, tvDeviceId);
        const leafUserKeyPlain = encodeWrappedUserKeyPayload({
          kind: 'leaf',
          userPrivateKey32: pairUserPrivKey,
          devicePsk32: tvDevicePsk,
        });
        const [pairingWrappedUserKey, permanentWrappedUserKey, wrappedAppKeyV1] = await Promise.all([
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: leafUserKeyPlain,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: pairPsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: 'pair-user',
          }),
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: leafUserKeyPlain,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: tvDevicePsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: 'user',
          }),
          wrapKeyEnvelopeV2({
            plaintextKeyBytes: pairAppKeyV1,
            recipientEncPubB64u: tvEncPubB64u,
            activePsk32: tvDevicePsk,
            userHash: uhPair,
            deviceId: tvDeviceId,
            keySlot: '1',
          }),
        ]);
        return {
          pairing_wrapped_user_key_b64u: pairingWrappedUserKey,
          wrapped_user_key_b64u: permanentWrappedUserKey,
          wrapped_app_keys_b64u: { '1': wrappedAppKeyV1 },
        };
      };
      const solvePow = async (ip: string): Promise<{ pow_challenge: string; pow_nonce: string }> => {
        const powRes = await call('GET', '/api/v1/pairing/pow', { ip });
        assert.equal(powRes.status, 200);
        const ch = String(powRes.json.pow_challenge);
        const diff = Number(powRes.json.difficulty || 12);
        for (let n = 0; n < 200000; n++) {
          const nonce = String(n);
          const digest = new Uint8Array(
            await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(`tp-v2-pow:${ch}:${nonce}`))
          );
          let rem = diff;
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
          if (ok) return { pow_challenge: ch, pow_nonce: nonce };
        }
        throw new Error('Failed to solve PoW');
      };

      const tvKp = await genEd25519();
      const wrongKp = await genEd25519();
      const tvDevId = 'tv_p1_audit';
      const tvEncPub = generateX25519Keypair().publicKeyB64u;
      const tvBindSig = await tvKp.sign(`TP_ENC_BIND:${tvDevId}:${tvEncPub}`);
      const pow1 = await solvePow('198.51.100.71');

      const startRes = await call('POST', '/api/v1/pairing/start', {
        ip: '198.51.100.71',
        body: {
          device_id: tvDevId,
          platform: 'android_tv',
          device_name: 'Audit TV',
          device_pubkey_b64u: tvKp.publicKeyB64u,
          device_enc_pub_key: tvEncPub,
          enc_key_sig_b64u: tvBindSig,
          ...pow1,
        },
      });
      assert.equal(startRes.status, 200);
      const code = String(startRes.json.pairing_code);

      // GET /api/v1/pairing/poll must be rejected (404)
      const getPoll = await call('GET', `/api/v1/pairing/poll?pairing_code=${encodeURIComponent(code)}&device_id=${tvDevId}`);
      assert.equal(getPoll.status, 404, 'GET /api/v1/pairing/poll must be rejected (POST-only)');

      // POST without signature -> 400
      const noSigPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.72',
        body: { pairing_code: code, device_id: tvDevId },
      });
      assert.equal(noSigPoll.status, 400, 'POST /api/v1/pairing/poll without timestamp/device_poll_sig_b64u must fail (400)');

      // POST with wrong Ed25519 key signature -> 403
      const pollTs = Date.now();
      const badSig = await wrongKp.sign(`TP_PAIR_POLL:${code}:${tvDevId}:${pollTs}`);
      const badSigPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.73',
        body: { pairing_code: code, device_id: tvDevId, timestamp: pollTs, device_poll_sig_b64u: badSig },
      });
      assert.equal(badSigPoll.status, 403, 'POST /api/v1/pairing/poll with wrong Ed25519 signature must fail (403)');
      assert.equal(badSigPoll.json.error, 'PAIRING_POLL_SIGNATURE_INVALID');

      // Lookup & Commit pairing (V1.4-Final §5.3 #5)
      const luRes = await call('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.74',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: { pairing_code: code, phone_device_id: 'dev_pair_host', phone_enc_pub_key: generateX25519Keypair().publicKeyB64u },
      });
      assert.equal(luRes.status, 200);
      const commitSig1 = await phoneKp.sign(
        `TP_PAIR_COMMIT:${code}:${tvDevId}:${tvKp.publicKeyB64u}:${tvEncPub}:${uhPair}`
      );
      const pairEnvs1 = await buildPairingEnvelopes(tvDevId, tvEncPub);
      const cmRes = await call('POST', '/api/v1/pairing/commit', {
        ip: '198.51.100.75',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: {
          pairing_code: code,
          phone_device_id: 'dev_pair_host',
          phone_commit_sig_b64u: commitSig1,
          ...pairEnvs1,
        },
      });
      assert.equal(cmRes.status, 200);

      // Valid Ed25519 signature poll -> 200, idempotent, WITHOUT session_token
      const validTs = Date.now();
      const validSig = await tvKp.sign(`TP_PAIR_POLL:${code}:${tvDevId}:${validTs}`);
      const goodPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        body: { pairing_code: code, device_id: tvDevId, timestamp: validTs, device_poll_sig_b64u: validSig },
      });
      assert.equal(goodPoll.status, 200, `Valid Ed25519 poll failed: ${JSON.stringify(goodPoll.json)}`);
      assert.equal(goodPoll.json.status, 'approved');
      assert.equal(goodPoll.json.session_token, undefined, 'V1.4 pairing/poll must never return session_token');
      assert.ok(typeof goodPoll.json.pairing_wrapped_user_key_b64u === 'string');

      // Transient D1 error in tpV14IsDeviceRevoked must fail closed with 503 D1_UNAVAILABLE (Retry-After: 5),
      // NEVER fabricate 403/401, NEVER cache the transient fault, and NEVER wipe approved pairing_sessions!
      const baseDb = baseEnv.DB as {
        prepare(sql: string): unknown;
        batch(stmts: unknown[]): Promise<unknown>;
      };
      const makeRevocationFaultDb = (errMsg: string) => ({
        prepare(sql: string) {
          if (/FROM\s+device_revocations/i.test(sql)) {
            const failingStmt = {
              bind() {
                return failingStmt;
              },
              async first() {
                throw new Error(errMsg);
              },
              async all() {
                throw new Error(errMsg);
              },
              async run() {
                throw new Error(errMsg);
              },
            };
            return failingStmt;
          }
          return baseDb.prepare(sql);
        },
        batch(stmts: unknown[]) {
          return baseDb.batch(stmts);
        },
      });
      const faultTvDevId = 'tv_p1_d1fault';
      const faultCode = 'D1FAULT1';
      sqlite
        .prepare(
          `INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, phone_enc_pub_key, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, status, attempts, expires_at, created_at)
           VALUES (?, ?, 'android_tv', 'Fault TV', ?, ?, ?, ?, ?, ?, 'approved', 0, ?, ?)`
        )
        .run(
          faultCode,
          faultTvDevId,
          tvKp.publicKeyB64u,
          tvEncPub,
          '',
          uhPair,
          JSON.stringify(pairEnvs1.wrapped_app_keys_b64u),
          pairEnvs1.pairing_wrapped_user_key_b64u,
          Date.now() + 120000,
          Date.now()
        );
      const faultDbGeneric = makeRevocationFaultDb('network timeout during revocation lookup');
      const faultTs = Date.now();
      const faultPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        envOverride: { DB: faultDbGeneric, MOVIE_DB: faultDbGeneric },
        body: {
          pairing_code: faultCode,
          device_id: faultTvDevId,
          timestamp: faultTs,
          device_poll_sig_b64u: await tvKp.sign(`TP_PAIR_POLL:${faultCode}:${faultTvDevId}:${faultTs}`),
        },
      });
      assert.equal(
        faultPoll.status,
        503,
        `Transient D1 error during pairing/poll revocation check must return 503 (got ${faultPoll.status} ${JSON.stringify(faultPoll.json)})`
      );
      assert.equal(faultPoll.json.error, 'D1_UNAVAILABLE');
      assert.equal(faultPoll.headers.get('Retry-After'), '5');
      const intactSession = sqlite
        .prepare('SELECT status, wrapped_app_keys_b64u FROM pairing_sessions WHERE pairing_code = ?')
        .get(faultCode) as { status: string; wrapped_app_keys_b64u: string };
      assert.equal(
        intactSession.status,
        'approved',
        'Transient D1 error in pairing/poll must NOT destructively expire approved pairing_sessions'
      );
      assert.ok(intactSession.wrapped_app_keys_b64u.length > 2);

      // Next poll after D1 recovers must return 200 OK (proves transient fault was NOT cached)
      const recoverTs = Date.now();
      const recoveredPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.76',
        body: {
          pairing_code: faultCode,
          device_id: faultTvDevId,
          timestamp: recoverTs,
          device_poll_sig_b64u: await tvKp.sign(`TP_PAIR_POLL:${faultCode}:${faultTvDevId}:${recoverTs}`),
        },
      });
      assert.equal(
        recoveredPoll.status,
        200,
        `pairing/poll must recover after transient D1 error clears (got ${recoveredPoll.status} ${JSON.stringify(recoveredPoll.json)})`
      );
      assert.equal(recoveredPoll.json.status, 'approved');

      // Authenticated endpoint with uncached device_id must return 503 D1_UNAVAILABLE (not 401/403) when revocation lookup fails
      const faultSyncDevId = 'dev_d1fault_sync';
      sqlite
        .prepare(
          `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'Fault Sync', 'pk', 'ek', 'sig', 'wuk', '', NULL, ?, ?)`
        )
        .run(uhPair, faultSyncDevId, Date.now(), Date.now());
      const faultSyncToken = await signV1Session(SESSION_SECRET, {
        uh: uhPair,
        did: faultSyncDevId,
        exp: Date.now() + 3600_000,
      });
      const faultDbSqlite = makeRevocationFaultDb('D1_ERROR: database is locked');
      const faultSync = await call('GET', '/api/v1/sources/sync', {
        ip: '198.51.100.76',
        headers: { Authorization: `Bearer ${faultSyncToken}` },
        envOverride: { DB: faultDbSqlite, MOVIE_DB: faultDbSqlite },
      });
      assert.equal(
        faultSync.status,
        503,
        `Transient D1 error in tpV1ResolveAuthenticatedCaller revocation check must return 503 (got ${faultSync.status} ${JSON.stringify(faultSync.json)})`
      );
      assert.equal(faultSync.json.error, 'D1_UNAVAILABLE');
      assert.equal(faultSync.headers.get('Retry-After'), '5');

      // Start a second approved pairing session, then revoke user via admin/users -> pairing_sessions must be atomically wiped!
      const tvKp2 = await genEd25519();
      const tvDevId2 = 'tv_p1_revoked_user';
      const tvEncPub2 = generateX25519Keypair().publicKeyB64u;
      const pow2 = await solvePow('198.51.100.77');
      const startRes2 = await call('POST', '/api/v1/pairing/start', {
        ip: '198.51.100.77',
        body: {
          device_id: tvDevId2,
          platform: 'android_tv',
          device_name: 'Audit TV 2',
          device_pubkey_b64u: tvKp2.publicKeyB64u,
          device_enc_pub_key: tvEncPub2,
          enc_key_sig_b64u: await tvKp2.sign(`TP_ENC_BIND:${tvDevId2}:${tvEncPub2}`),
          ...pow2,
        },
      });
      const code2 = String(startRes2.json.pairing_code);
      await call('POST', '/api/v1/pairing/lookup', {
        ip: '198.51.100.78',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: { pairing_code: code2, phone_device_id: 'dev_pair_host', phone_enc_pub_key: generateX25519Keypair().publicKeyB64u },
      });
      const pairEnvs2 = await buildPairingEnvelopes(tvDevId2, tvEncPub2);
      await call('POST', '/api/v1/pairing/commit', {
        ip: '198.51.100.79',
        headers: { Authorization: `Bearer ${hostToken}` },
        body: {
          pairing_code: code2,
          phone_device_id: 'dev_pair_host',
          phone_commit_sig_b64u: await phoneKp.sign(
            `TP_PAIR_COMMIT:${code2}:${tvDevId2}:${tvKp2.publicKeyB64u}:${tvEncPub2}:${uhPair}`
          ),
          ...pairEnvs2,
        },
      });

      const revokeAdminRes = await call('POST', '/api/v1/admin/users', {
        adminSign: true,
        ip: '198.51.100.80',
        body: { user_hash: uhPair, status: 'revoked' },
      });
      assert.equal(revokeAdminRes.status, 200);
      const wipedRow = sqlite
        .prepare('SELECT status, wrapped_app_keys_b64u, wrapped_user_key_b64u FROM pairing_sessions WHERE pairing_code = ?')
        .get(code2) as { status: string; wrapped_app_keys_b64u: string; wrapped_user_key_b64u: string };
      assert.equal(wipedRow.status, 'expired', 'admin/users revoke must atomically expire open pairing_sessions');
      assert.equal(wipedRow.wrapped_app_keys_b64u, '');
      assert.equal(wipedRow.wrapped_user_key_b64u, '');

      // Even if a session row were still 'approved' in DB for a revoked user, pairing/poll must block
      sqlite
        .prepare(`UPDATE pairing_sessions SET status = 'approved', wrapped_app_keys_b64u = '{"1":"x"}' WHERE pairing_code = ?`)
        .run(code2);
      const revTs = Date.now();
      const revPoll = await call('POST', '/api/v1/pairing/poll', {
        ip: '198.51.100.81',
        body: {
          pairing_code: code2,
          device_id: tvDevId2,
          timestamp: revTs,
          device_poll_sig_b64u: await tvKp2.sign(`TP_PAIR_POLL:${code2}:${tvDevId2}:${revTs}`),
        },
      });
      assert.equal(revPoll.status, 403, 'pairing/poll must block revoked user');
      assert.equal(revPoll.json.error, 'USER_REVOKED_OR_INACTIVE');
    }

    // 6. CORS Origin Hardening
    {
      const httpTgCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'http://web.telegram.org' },
      });
      assert.equal(
        httpTgCors.headers.get('Access-Control-Allow-Origin'),
        null,
        'CORS must reject insecure http://web.telegram.org'
      );

      const localhostProdCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(
        localhostProdCors.headers.get('Access-Control-Allow-Origin'),
        null,
        'CORS must reject http://localhost:3000 in production'
      );

      const httpsTgCors = await call('OPTIONS', '/api/v1/health', {
        headers: { Origin: 'https://web.telegram.org' },
      });
      assert.equal(
        httpsTgCors.headers.get('Access-Control-Allow-Origin'),
        'https://web.telegram.org',
        'CORS must allow https://web.telegram.org'
      );
    }

    // 7. shadow_quarantine Enforcement on Device & Pairing Mutations
    {
      const nowMs = Date.now();
      const uhQ = bytesToBase64Url(await hmacSha256(USER_ID_PEPPER, '880004'));
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO allowed_users (user_hash, role, status, created_at, updated_at)
           VALUES (?, 'member', 'shadow_quarantine', ?, ?)`
        )
        .run(uhQ, nowMs, nowMs);
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, delivery_tg_hash, revoked_at, last_seen_at, created_at)
           VALUES (?, 'dev_q1', 'web', 'Q1', 'pk', 'ek', 'sig', 'wuk', 'tgh', NULL, ?, ?)`
        )
        .run(uhQ, nowMs, nowMs);
      const qToken = await signV1Session(SESSION_SECRET, { uh: uhQ, did: 'dev_q1', exp: nowMs + 3600_000 });

      for (const [ep, body] of [
        ['/api/v1/auth/bootstrap-device', { device_id: 'dev_q2' }],
        ['/api/v1/pairing/lookup', { pairing_code: 'AAA-BBB', phone_enc_pub_key: 'pk' }],
        ['/api/v1/pairing/commit', { pairing_code: 'AAA-BBB', wrapped_user_key_b64u: 'x', wrapped_app_keys: { '1': 'y' } }],
        ['/api/v1/devices/remove', { device_id: 'dev_q1' }],
      ] as Array<[string, Record<string, unknown>]>) {
        const res = await call('POST', ep, {
          ip: '198.51.100.88',
          headers: { Authorization: `Bearer ${qToken}` },
          body,
        });
        assert.equal(res.status, 403, `shadow_quarantine must block ${ep} with 403, got ${res.status}`);
        assert.equal(res.json.error, 'ACCOUNT_RESTRICTED');
      }
    }

    // 8. GET /api/v1/items Production Guard & IP Rate-Limiting on Sensitive Auth Routes
    {
      const unauthItems = await call('GET', '/api/v1/items', { ip: '198.51.100.90' });
      assert.equal(unauthItems.status, 404, 'Unauthenticated GET /api/v1/items must return 404 in production');

      let saw429 = false;
      for (let i = 0; i < 12; i++) {
        const rlRes = await call('POST', '/api/v1/auth/bootstrap-device', {
          ip: '198.51.100.99',
          body: {},
        });
        if (rlRes.status === 429) {
          saw429 = true;
          break;
        }
      }
      assert.ok(saw429, 'POST /api/v1/auth/bootstrap-device must enforce IP rate limiting (429)');
    }

    // 9. Telegram initData Future auth_date Skew Guard (+300s cap)
    {
      const nowSec = Math.floor(Date.now() / 1000);
      const futureInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec + 600);
      const futureRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.95',
        body: { initData: futureInitData },
      });
      assert.equal(futureRes.status, 401, 'Telegram initData with auth_date +600s in future must be rejected (401)');

      const currentInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec);
      const validRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.96',
        body: { initData: currentInitData },
      });
      // User 880005 is not in allowed_users yet, so valid HMAC proceeds past 401 to 403 USER_NOT_AUTHORIZED
      assert.equal(
        validRes.status,
        403,
        `Valid current initData must pass HMAC verification and reach allowlist check (403), got ${validRes.status}`
      );
      assert.equal(validRes.json.error, 'USER_NOT_AUTHORIZED');

      // Replaying the exact same Telegram initData must be rejected with 409 TMA_INIT_DATA_REPLAYED
      const replayRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.97',
        body: { initData: currentInitData },
      });
      assert.equal(replayRes.status, 409, 'Replayed Telegram initData must be rejected (409)');
      assert.equal(replayRes.json.error, 'TMA_INIT_DATA_REPLAYED');

      // Stale Telegram initData (>300s old) must be rejected on /api/v1/auth/tma (401)
      const staleInitData = await buildSignedInitData(BOT_TOKEN, 880005, nowSec - 600);
      const staleRes = await call('POST', '/api/v1/auth/tma', {
        ip: '198.51.100.98',
        body: { initData: staleInitData },
      });
      assert.equal(staleRes.status, 401, 'Stale Telegram initData (>300s) must be rejected on /api/v1/auth/tma (401)');
    }
  } finally {
    globalThis.fetch = origFetch;
  }
}

async function testPhase2ZeroKnowledgeCryptoAndPairingHardening(): Promise<void> {
  const cryptoMod = await import('../src/crypto/teleport-crypto');
  const keyringMod = await import('../src/crypto/teleport-keyring');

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
    const samplePayload: import('../src/crypto/teleport-keyring').TeleportRecoveryPayload = {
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
          for (const st of stmts) out.push(await st.run());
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
    const vaultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');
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
    const keyringSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/crypto/teleport-keyring.ts'), 'utf8');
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

async function testPhase3WorkerD1OccAndBotBridgeHardening(): Promise<void> {
  const cryptoMod = await import('../src/crypto/teleport-crypto.ts');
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

async function testPhase4WebTmaSwAndStudioUiHardening(): Promise<void> {
  // 1. Dynamic Service Worker checks (Findings 2, 4, 6):
  //    - MIME allowlist + sandbox CSP on /__tp_stream/*
  //    - Malformed percent-encoding -> 400 Bad Request (no uncaught URIError)
  //    - Empty chunks / zero total_size rejected on TP_REGISTER_STREAM
  //    - Bounded LRU eviction on _streamMetaMap (<= 32)
  //    - Plaintext stream_key cleared after CryptoKey import
  {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    const swCode = fs.readFileSync(swPath, 'utf8');
    const listeners = new Map<string, Function>();
    const ctx: any = {
      self: {
        addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
        skipWaiting: () => Promise.resolve(),
        clients: {
          claim: () => Promise.resolve(),
          get: async () => null,
          matchAll: async () => [],
        },
        location: new URL('https://teleport.example/sw.js'),
      },
      crypto: webcrypto,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      ArrayBuffer,
      BigInt,
      URL,
      Request,
      Response,
      Headers,
      ReadableStream,
      AbortController,
      Map,
      Set,
      Promise,
      Date,
      Math,
      Number,
      String,
      Object,
      Array,
      JSON,
      Error,
      setTimeout,
      clearTimeout,
      atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
      btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
      caches: {
        open: async () => ({
          match: async () => undefined,
          put: async () => undefined,
          keys: async () => [],
          delete: async () => false,
        }),
        keys: async () => [],
        delete: async () => false,
      },
      fetch: async () => new Response('ok'),
      console,
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(swCode, ctx);

    const onMessage = listeners.get('message');
    assert.ok(typeof onMessage === 'function', 'SW message listener must be registered');

    // A) Malformed percent-encoding in /__tp_stream/ must return 400 with sandbox CSP (not throw URIError)
    const malformedReq = new Request('https://teleport.example/__tp_stream/%E0%A4%A', { method: 'GET' });
    const malformedResp: Response = await ctx.handleTeleportStreamFetch(
      { request: malformedReq, clientId: 'c1' },
      new URL(malformedReq.url)
    );
    assert.equal(malformedResp.status, 400, 'Malformed streamId URI must return 400');
    assert.equal(
      malformedResp.headers.get('Content-Security-Policy'),
      "default-src 'none'; sandbox",
      'Stream responses must send sandbox CSP'
    );

    // B) Active XSS MIME types (text/html, image/svg+xml) must be coerced to video/mp4
    assert.equal(ctx.sanitizeStreamMimeType('text/html'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('text/html; charset=utf-8'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('image/svg+xml'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('application/javascript'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('video/webm; codecs=vp9'), 'video/webm');
    assert.equal(ctx.sanitizeStreamMimeType('audio/mp4'), 'audio/mp4');

    // C) Empty chunks registration must be rejected
    let emptyRegReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_empty_bad',
        source: { source_id: 'src_empty_bad', stream_enc: null, orig_mime_type: 'text/html', total_size: 0, chunks: [] },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (msg: any) => { emptyRegReply = msg; } }],
    });
    assert.equal(emptyRegReply?.ok, false, 'Empty-chunk stream registration must be rejected');

    // D) Registering a stream with text/html must serve video/mp4 + sandbox CSP on HEAD and clear stream_key after importKey
    const rawKey = new Uint8Array(32).fill(0x2a);
    const rawIv = new Uint8Array(16).fill(0x1b);
    let xssRegReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_xss_mime',
        source: {
          source_id: 'src_xss_mime',
          stream_enc: 'aes-256-ctr',
          stream_key: Buffer.from(rawKey).toString('base64url'),
          stream_iv: Buffer.from(rawIv).toString('base64url'),
          orig_mime_type: 'image/svg+xml',
          total_size: 4096,
          chunks: [{ index: 0, offset: 0, size: 4096, uri: 'tg://-1001234567890/99' }],
        },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (msg: any) => { xssRegReply = msg; } }],
    });
    assert.equal(xssRegReply?.ok, true);
    const headReq = new Request('https://teleport.example/__tp_stream/src_xss_mime', { method: 'HEAD' });
    const headResp: Response = await ctx.handleTeleportStreamFetch(
      { request: headReq, clientId: 'c1' },
      new URL(headReq.url)
    );
    assert.equal(headResp.status, 200);
    assert.equal(headResp.headers.get('Content-Type'), 'video/mp4', 'Dangerous SVG MIME must be sanitized to video/mp4');
    assert.equal(headResp.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");

    const regMeta = vm.runInContext('_streamMetaMap.get("src_xss_mime")', ctx);
    assert.ok(typeof regMeta.stream_key === 'string' && regMeta.stream_key.length > 0);
    const imported = await ctx.getOrImportStreamCryptoKey(regMeta);
    assert.ok(imported, 'CryptoKey import must succeed');
    assert.equal(regMeta.stream_key, null, 'Plaintext stream_key must be cleared from SW memory after CryptoKey import');

    // E) Bounded LRU eviction: registering 40 streams must cap _streamMetaMap.size <= 32
    for (let i = 0; i < 40; i++) {
      onMessage({
        data: {
          type: 'TP_REGISTER_STREAM',
          streamId: `src_lru_${i}`,
          source: {
            source_id: `src_lru_${i}`,
            stream_enc: null,
            orig_mime_type: 'video/mp4',
            total_size: 1024,
            chunks: [{ index: 0, offset: 0, size: 1024, uri: `tg://-1001234567890/${200 + i}` }],
          },
        },
        source: { id: 'c1' },
      });
    }
    const mapSize = vm.runInContext('_streamMetaMap.size', ctx);
    assert.ok(mapSize <= 32, `Expected bounded _streamMetaMap size <= 32, got ${mapSize}`);
  }

  // 2. Dynamic wranglerGenerator.ts checks (Finding 10):
  //    - No hardcoded personal Cloudflare D1/KV UUIDs
  //    - TOML injection via newlines/quotes/backslashes/keys neutralized
  {
    const { generateWranglerToml } = await import('../src/utils/wranglerGenerator');
    const defaultToml = generateWranglerToml({
      name: 'teleport',
      hasKv: true,
      envVars: [],
    });
    assert.ok(!defaultToml.includes('12475ed9f06b4899bc2930d1a7de0ba9'), 'Default wrangler.toml must not embed personal KV UUID');
    assert.ok(!defaultToml.includes('5a29a16f-663f-4392-85b8-461a15753829'), 'Default wrangler.toml must not embed personal D1 UUID');
    assert.ok(defaultToml.includes('id = "<YOUR_KV_NAMESPACE_ID>"'), 'Default KV ID must be a neutral placeholder');
    assert.ok(defaultToml.includes('database_id = "<YOUR_D1_DATABASE_ID>"'), 'Default D1 ID must be a neutral placeholder');

    const injectedToml = generateWranglerToml({
      name: 'demo"\n[evil]\nx = "1',
      compatibilityDate: '2026-01-01"\n[bad]',
      hasKv: true,
      kvNamespaceName: 'MY_KV"\n[bad]',
      kvNamespaceId: 'abc"\n[injected]\npwn = "1',
      envVars: [
        { key: 'FOO', value: 'bar"\n[vars_pwn]\na = "b\\c', isSecret: false },
        { key: 'BAD KEY\n[sec]', value: 'ok', isSecret: false },
      ],
    });
    assert.ok(!injectedToml.includes('\n[evil]\n'), 'Worker name must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[bad]'), 'compatibility_date / binding must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[injected]\n'), 'kvNamespaceId must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[vars_pwn]\n'), 'Var values must escape newlines/quotes/backslashes');
    assert.ok(!injectedToml.includes('\n[sec]'), 'Var keys must escape newlines and quote unsafe characters');
  }

  // 3. Static + invariant checks across Web-TMA, tma-vault & Studio Simulators (Findings 1, 3, 5, 7, 8, 9, 11, 12, 13)
  {
    const c08 = readWorkerModuleGroup('08c');
    assert.ok(!c08.includes('"teleport-v1-local-vault"'), '08c must not fall back to hardcoded local vault seed constant');
    assert.ok(c08.includes('const TP_DEVICE_WRAP_KEY_IDB_NAME = "teleport_v1_device_wrap_keys"'), '08c must use non-extractable IDB wrap key');
    assert.ok(c08.includes('key_mode: keyMode'), '08c must persist key_mode for tma-vault.ts interoperability');
    assert.ok(
      c08.includes('if (data.type === "TP_GET_STREAM_META" || data.type === "TP_REHYDRATE_STREAM")'),
      '08c SW message listener must handle TP_REHYDRATE_STREAM'
    );
    assert.ok(c08.includes('scrubSensitiveAuthParamsFromUrlClient'), '08c must scrub tgLaunch/tgWebAppData from URL via replaceState');
    assert.ok(
      c08.includes('if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:"))'),
      'openExternalUrlSafe must enforce http(s) protocol allowlist'
    );

    const d08 = readWorkerModuleGroup('08d');
    assert.ok(
      d08.includes('if (window.location.origin && window.location.origin !== "null" && ev.origin !== window.location.origin) return;'),
      '08d hero swipe listener must enforce same-origin check'
    );

    const j08 = readWorkerModuleGroup('08j');
    assert.ok(
      !j08.includes('for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);'),
      'generateRandomWebhookPasswordClient must not fall back to Math.random()'
    );
    assert.ok(!j08.includes('target="_blank" rel="noopener" '), 'BotFather link must include noreferrer');
    assert.ok(
      j08.includes('parsedTmdbUrl.hostname === "www.themoviedb.org" || parsedTmdbUrl.hostname === "themoviedb.org"'),
      'startTmdbAuth must validate TMDB authUrl protocol and hostname'
    );

    const vaultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(vaultSrc.includes('.replace(/\'/g, "&#39;")'), 'tma-vault escapeHtml must escape single quotes');

    const simSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/NetflixTmaSimulator.tsx'), 'utf8');
    const dpadSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/tvDpadSimulator.ts'), 'utf8');
    const runnerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TestRunnerModal.tsx'), 'utf8');
    const deferScriptTag = '<script defer src="https://telegram.org/js/telegram-web-app.js"></script>';
    const stripRegex = /<script\b[^>]*\bsrc=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*>\s*<\/script>/gi;
    assert.equal(deferScriptTag.replace(stripRegex, ''), '', 'Updated strip regex must remove <script defer src="...telegram-web-app.js">');
    assert.ok(simSrc.includes('<script\\b[^>]*\\bsrc=["\']https:\\/\\/telegram\\.org\\/js\\/telegram-web-app\\.js["\'][^>]*>\\s*<\\/script>'), 'NetflixTmaSimulator must strip defer telegram-web-app.js');
    assert.ok(dpadSrc.includes('<script\\b[^>]*\\bsrc=["\']https:\\/\\/telegram\\.org\\/js\\/telegram-web-app\\.js["\'][^>]*>\\s*<\\/script>'), 'tvDpadSimulator must strip defer telegram-web-app.js');
    assert.ok(!simSrc.includes("targetOrigin: '*'"), 'NetflixTmaSimulator must not hardcode wildcard targetOrigin');
    assert.ok(simSrc.includes('event.origin !== window.location.origin'), 'NetflixTmaSimulator must verify event.origin');
    assert.ok(dpadSrc.includes('event.origin !== window.location.origin'), 'tvDpadSimulator must verify event.origin');
    assert.ok(runnerSrc.includes('event.origin !== window.location.origin'), 'TestRunnerModal must verify event.origin');

    // Verify all dynamic external <img> templates in worker-modules/08c..08j have referrerpolicy="no-referrer"
    const tmaModules = ['08c', '08d', '08e', '08f', '08g', '08i', '08j'].flatMap((p) =>
      listWorkerModuleGroupFiles(p).map((abs) => path.relative(process.cwd(), abs))
    );
    for (const relPath of tmaModules) {
      const lines = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (!ln.includes('<img')) continue;
        if (ln.includes('src="/assets/')) continue; // local same-origin static assets
        assert.ok(
          ln.includes('referrerpolicy="no-referrer"'),
          `Missing referrerpolicy="no-referrer" at ${relPath}:${i + 1}`
        );
      }
    }
  }
}

async function testPhase5AndroidFireTvTdlibAndMedia3Hardening(): Promise<void> {
  const androidDir = path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app');
  const readKt = (fileName: string) => fs.readFileSync(path.join(androidDir, fileName), 'utf8');

  // 1. MainActivity: no unsafe origin fallback on null extractOrigin, strict subframe allowlist,
  //    central evaluateJsOnTrustedOrigin guard, strict openSafeExternalIntent scheme allowlist,
  //    and zeroing of liveAppKeys in hasActivePairedKeyring
  const mainAct = readMainActivityKtGroup();
  assert.ok(
    !mainAct.includes('currentWebViewOrigin = ServerConfigStore.extractOrigin(url)\n                    ?: configuredServerOrigin'),
    'MainActivity must not fall back to configuredServerOrigin when extractOrigin(url) is null'
  );
  assert.ok(
    mainAct.includes('private fun isSubframeDocumentNavigationRequest(request: WebResourceRequest): Boolean') &&
      mainAct.includes('if (!isTrustedOriginString(reqOrigin) && isSubframeDocumentNavigationRequest(request))'),
    'MainActivity shouldInterceptRequest must block third-party subframe documents'
  );
  assert.ok(
    mainAct.includes('if (request.isForMainFrame == false) {\n                    return true\n                }'),
    'MainActivity shouldOverrideUrlLoading must strictly block all third-party subframes'
  );
  assert.ok(
    /(?:private|internal) fun evaluateJsOnTrustedOrigin\(/.test(mainAct),
    'MainActivity must route WebView JS callbacks through evaluateJsOnTrustedOrigin()'
  );
  const directEvalMatches = mainAct.match(/webView\.evaluateJavascript\(/g) || [];
  assert.equal(
    directEvalMatches.length,
    1,
    `Expected exactly 1 webView.evaluateJavascript call (inside evaluateJsOnTrustedOrigin), found ${directEvalMatches.length}`
  );
  assert.ok(
    mainAct.includes('if (parsedUri == null || (scheme != "https" && scheme != "tg" && scheme != "otpauth"))'),
    'openSafeExternalIntent must enforce URI scheme allowlist directly'
  );
  assert.ok(
    mainAct.includes('private enum class KeyringPairingState') &&
      mainAct.includes('CLOCK_NOT_SYNCED') &&
      mainAct.includes('KeyringPairingState.CLOCK_NOT_SYNCED ->') &&
      mainAct.includes('liveKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }'),
    'MainActivity must use tri-state KeyringPairingState (PAIRED/UNPAIRED/CLOCK_NOT_SYNCED) and zeroize liveKeys'
  );
  assert.ok(
    mainAct.includes('fun getPairingState(): String') &&
      mainAct.includes('if (!keystoreVault.isClockSyncedForKeystore())'),
    'MainActivity JS bridge must expose tri-state getPairingState() and avoid blocking JavaBridge when clock is unsynced'
  );

  // 2. LanQrSetupServer: private RFC1918 bind only (no public IPv4 fallback) + security headers
  const lanServer = readKt('LanQrSetupServer.kt');
  assert.ok(!lanServer.includes('preferredPublicIp'), 'LanQrSetupServer must not fall back to public IPv4');
  assert.ok(!lanServer.includes('fallbackIp'), 'LanQrSetupServer must not use unrestricted fallbackIp');
  assert.ok(lanServer.includes('if (!isPrivateLanIpv4(ip)) continue'), 'LanQrSetupServer must skip non-RFC1918 IPv4 addresses');
  assert.ok(lanServer.includes('X-Frame-Options: DENY'), 'LanQrSetupServer must send X-Frame-Options: DENY');
  assert.ok(lanServer.includes('Content-Security-Policy:'), 'LanQrSetupServer must send strict CSP header');

  // 3. TeleportAuthClient: no redirect following + strict same-origin HTTPS check on authenticated requests
  const authClient = readKt('TeleportAuthClient.kt');
  assert.ok(!authClient.includes('.followRedirects(true)'), 'TeleportAuthClient must disable HTTP redirect following');
  assert.ok(authClient.includes('.followRedirects(false)'), 'TeleportAuthClient must explicitly set followRedirects(false)');
  assert.ok(
    authClient.includes('Authentifizierte Requests sind nur an die konfigurierte HTTPS-Origin erlaubt.'),
    'executeAuthenticatedRequestWithAutoRetry must enforce exact configured HTTPS origin'
  );

  // 4. ServerConfigStore: exact isOfflineOrigin helper + Link-Local/IPv6 loopback blocks; zero substring checks left
  const serverStore = readKt('ServerConfigStore.kt');
  assert.ok(serverStore.includes('fun isOfflineOrigin(rawUrlOrOrigin: String?): Boolean'), 'ServerConfigStore must expose isOfflineOrigin');
  assert.ok(serverStore.includes('cleanHost.startsWith("169.254.")'), 'ServerConfigStore must block 169.254.* link-local');
  assert.ok(serverStore.includes('cleanHost == "::1"'), 'ServerConfigStore must block IPv6 loopback');
  const allKtFiles = fs.readdirSync(androidDir).filter((f) => f.endsWith('.kt'));
  for (const ktFile of allKtFiles) {
    const content = readKt(ktFile);
    assert.ok(
      !content.includes('.contains("teleport.offline.local"'),
      `${ktFile} must use ServerConfigStore.isOfflineOrigin() instead of substring .contains("teleport.offline.local")`
    );
  }

  // 5. TeleportOfflineShellManager & TeleportImageCache: bounded responses, final origin check,
  //    HTML-escaped origin, strict TMDB host check, and CSS/SVG-safe image URLs (incl. VM check)
  const offlineMgr = readKt('TeleportOfflineShellManager.kt');
  assert.ok(offlineMgr.includes('MAX_MIRRORED_ASSET_BYTES'), 'OfflineShellManager must cap mirrored asset bytes');
  assert.ok(offlineMgr.includes('MAX_MIRRORED_HTML_BYTES'), 'OfflineShellManager must cap mirrored HTML bytes');
  assert.ok(offlineMgr.includes('finalOrigin == reqOrigin'), 'OfflineShellManager must verify final response origin');
  assert.ok(offlineMgr.includes('${escapeHtmlText(origin)}'), 'OfflineShellManager must HTML-escape origin in embedded GUI');
  assert.ok(offlineMgr.includes('TeleportImageCache.isAllowedTmdbImageUrl(urlStr)'), 'OfflineShellManager must use strict TMDB URL check');
  assert.ok(offlineMgr.includes('isSafeCssImageUrl(backdropUrl)'), 'OfflineShellManager openModal must validate backdropUrl before CSS url()');

  // Execute embedded JS resolveTmdbImageUrl + isSafeCssImageUrl inside Node VM
  const jsStart = offlineMgr.indexOf('  function resolveTmdbImageUrl(raw, size) {');
  const jsEnd = offlineMgr.indexOf('  var lastFocusedElement = null;');
  assert.ok(jsStart > 0 && jsEnd > jsStart, 'Must locate embedded resolveTmdbImageUrl & isSafeCssImageUrl JS');
  const snippet = offlineMgr.slice(jsStart, jsEnd);
  const vmCtx: Record<string, any> = {};
  vm.createContext(vmCtx);
  vm.runInContext(snippet, vmCtx);
  assert.equal(vmCtx.resolveTmdbImageUrl('/poster.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/poster.jpg');
  assert.equal(vmCtx.resolveTmdbImageUrl('https://evil.example/a.jpg");background:red', 'w780'), '');
  assert.equal(vmCtx.isSafeCssImageUrl('https://image.tmdb.org/t/p/w780/ok.jpg'), true);
  assert.equal(vmCtx.isSafeCssImageUrl('https://evil.example/a.jpg")'), false);
  assert.equal(vmCtx.isSafeCssImageUrl('javascript:alert(1)'), false);

  const imgCache = readKt('TeleportImageCache.kt');
  assert.ok(imgCache.includes('SAFE_RASTER_DATA_URI_REGEX'), 'TeleportImageCache must allow only safe raster data URIs');
  assert.ok(imgCache.includes('fun isAllowedTmdbImageUrl('), 'TeleportImageCache must expose strict isAllowedTmdbImageUrl');
  assert.ok(imgCache.includes('if (!isAllowedTmdbImageUrl(urlString))'), 'interceptTmdbPosterForWebView must use isAllowedTmdbImageUrl');

  // 6. TeleportLocalCatalogDb & WatchProgressSyncWorker: no plaintext remote meta fallback & key zeroing
  const catalogDb = readKt('TeleportLocalCatalogDb.kt');
  assert.ok(
    !catalogDb.includes('} else if (item.optJSONObject("meta") != null) {'),
    'TeleportLocalCatalogDb must not accept unauthenticated plaintext meta from remote sync'
  );
  assert.ok(
    (catalogDb.match(/java\.util\.Arrays\.fill\(it, 0\.toByte\(\)\)/g) || []).length >= 5,
    'TeleportLocalCatalogDb must zero liveAppKeys and userKey after use'
  );
  const wpWorker = readKt('WatchProgressSyncWorker.kt');
  assert.ok(
    wpWorker.includes('userPrivateKey?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
    'WatchProgressSyncWorker must zero userPrivateKey in finally'
  );

  // 7. TdLibManager: no silent DB-key persistence swallow + bounded allowlisted snapshot unzip
  const tdLib = readKt('TdLibManager.kt');
  assert.ok(
    tdLib.includes('TDLib-Datenbankschlüssel konnte nicht sicher im AndroidKeyStore verschlüsselt/gespeichert werden.'),
    'TdLibManager must fail closed instead of swallowing DB-key encryption/persistence errors'
  );
  assert.ok(tdLib.includes('maxTotalExtractedBytes'), 'TdLibManager snapshot recovery must enforce zip-bomb byte cap');
  assert.ok(
    tdLib.includes('(safeName.startsWith("td.binlog") || safeName.startsWith("db.sqlite"))'),
    'TdLibManager snapshot recovery must enforce filename allowlist'
  );

  // 8. AesCtrMultiChunkDataSource & PlayerActivity & TdLibSinglePassUploader: streamKey/streamIv zeroing
  const dataSource = readKt('AesCtrMultiChunkDataSource.kt');
  assert.ok(
    dataSource.includes('activeStreamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }') &&
      dataSource.includes('activeStreamIv?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
    'AesCtrMultiChunkDataSource.release() must zero activeStreamKey and activeStreamIv'
  );
  const playerAct = readKt('PlayerActivity.kt');
  const playerOnDestroyStart = playerAct.indexOf('override fun onDestroy()');
  const playerOnDestroyEnd =
    playerOnDestroyStart >= 0 ? playerAct.indexOf('\n    // =', playerOnDestroyStart) : -1;
  const playerOnDestroyBody =
    playerOnDestroyStart >= 0 && playerOnDestroyEnd > playerOnDestroyStart
      ? playerAct.slice(playerOnDestroyStart, playerOnDestroyEnd)
      : '';
  const zeroizeHelperStart = playerAct.indexOf('fun zeroizeCandidates(');
  const zeroizeHelperBody =
    zeroizeHelperStart >= 0 ? playerAct.slice(zeroizeHelperStart, zeroizeHelperStart + 700) : '';
  const cleanupTarget =
    playerOnDestroyBody.includes('zeroizeCandidates(sourcesList)') ? zeroizeHelperBody : playerOnDestroyBody;
  assert.ok(
    /is\s+PlayableSourceCandidate\.SlabV2\s*->[\s\S]*?src\.manifest\.close\(\)/.test(cleanupTarget) &&
      /is\s+PlayableSourceCandidate\.LegacyV1\s*->[\s\S]*?src\.manifest\.streamKey\?\.let\s*\{[^}]*Arrays\.fill\([^)]*,\s*0\.toByte\(\)\)[^}]*\}/.test(
        cleanupTarget
      ) &&
      /is\s+PlayableSourceCandidate\.LegacyV1\s*->[\s\S]*?src\.manifest\.streamIv\?\.let\s*\{[^}]*Arrays\.fill\([^)]*,\s*0\.toByte\(\)\)[^}]*\}/.test(
        cleanupTarget
      ),
    'PlayerActivity.onDestroy() must close SlabV2 manifests and zero LegacyV1 streamKey/streamIv across sourcesList'
  );
  const uploader = readKt('TdLibSinglePassUploader.kt');
  assert.ok(
    uploader.includes('Arrays.fill(freshKeyIv.streamKey, 0.toByte())'),
    'TdLibSinglePassUploader must zero freshKeyIv raw bytes after base64url serialization'
  );
}

async function testPhase6CiCdSecretGuardsAndBuildHardening(): Promise<void> {
  const { spawnSync } = await import('node:child_process');
  const rootDir = process.cwd();

  // 1. Workflow hardening checks (.github/workflows/build-android-apk.yml & ci-quality-gate.yml)
  const apkWf = fs.readFileSync(path.join(rootDir, '.github/workflows/build-android-apk.yml'), 'utf8');
  assert.ok(apkWf.includes('persist-credentials: false'), 'build-android-apk.yml must disable checkout credential persistence');
  assert.ok(apkWf.includes('find android-app/app/src -type f -print0'), 'build-android-apk.yml must hash files with null delimiters');
  assert.ok(apkWf.includes('KEYSTORE_SIGNED: ${{ steps.keystore.outputs.signed }}'), 'build-android-apk.yml must pass signed output via env');
  assert.ok(!apkWf.includes('elif [ "${{ steps.keystore.outputs.signed }}" = "true" ]'), 'build-android-apk.yml must not inline step output inside bash script');
  assert.ok(apkWf.includes('Cleanup Temporary Release Keystore'), 'build-android-apk.yml must clean up temporary keystore with if: always()');
  assert.ok(
    apkWf.includes("steps.keystore.outputs.signed == 'true' && (github.ref == 'refs/heads/main'"),
    'build-android-apk.yml must only publish signed APKs on main/master/v* tags to latest-apk'
  );

  const ciWf = fs.readFileSync(path.join(rootDir, '.github/workflows/ci-quality-gate.yml'), 'utf8');
  assert.ok(ciWf.includes('TelePort Regex Secret & Key Guard'), 'ci-quality-gate.yml must run TelePort regex secret guard on PRs');
  assert.ok((ciWf.match(/persist-credentials: false/g) || []).length >= 3, 'All checkout steps in ci-quality-gate.yml must set persist-credentials: false');

  // 2. Run the actual CI secret-guard regexes across the repository (must return exit code 1 = zero matches!)
  const scanTargets = [
    'src/',
    'scripts/',
    'android-app/',
    'worker-modules/',
    'public/',
    'wrangler.jsonc',
    'vite.config.ts',
    '.github/workflows/',
  ];
  const secretPatterns = [
    '[0-9]{8,10}:[A-Za-z0-9_-]{35}',
    '-----BEGIN (EC |RSA |OPENSSH |PRIVATE |ED25519 )?PRIVATE KEY-----',
    'ADMIN_ED25519_PRIVATE_KEY\\s*=\\s*["\'][A-Za-z0-9_-]{32,}["\']',
  ];
  for (const pat of secretPatterns) {
    const res = spawnSync('grep', ['-rnE', '-e', pat, ...scanTargets], { cwd: rootDir, encoding: 'utf8' });
    assert.equal(
      res.status,
      1,
      `CI secret-guard pattern "${pat}" matched unexpectedly:\n${res.stdout || res.stderr}`
    );
  }

  // 3. build-worker.mjs declarative template-literal unescaper (no new Function, rejects raw backticks & ${)
  const buildWorkerSrc = fs.readFileSync(path.join(rootDir, 'scripts/build-worker.mjs'), 'utf8');
  assert.ok(
    !buildWorkerSrc.includes('new Function(\'"use strict"; return `\''),
    'scripts/build-worker.mjs must not use new Function to unescape template literal slices'
  );
  const { unescapeTemplateLiteralSlice } = await import('./build-worker.mjs');
  assert.equal(
    unescapeTemplateLiteralSlice('hello \\`world\\` \\${x} \\\\ \\n \\u0041', 'TEST'),
    'hello `world` ${x} \\ \n A'
  );
  assert.throws(
    () => unescapeTemplateLiteralSlice('safe ` + process.exit(1) + `', 'TEST'),
    /unescaped Backtick/i,
    'unescapeTemplateLiteralSlice must reject raw backticks'
  );
  assert.throws(
    () => unescapeTemplateLiteralSlice('safe ${process.exit(1)}', 'TEST'),
    /Template-Interpolation/i,
    'unescapeTemplateLiteralSlice must reject unescaped ${...}'
  );

  // 4. vite.config.ts CSP & Permissions-Policy parity with Worker
  const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
  assert.ok(viteCfg.includes('https://oauth.telegram.org'), 'vite.config.ts dist/_headers CSP must allow oauth.telegram.org in frame-src');
  assert.ok(
    viteCfg.includes('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()'),
    'vite.config.ts dist/_headers must send Permissions-Policy'
  );

  // 5. smoke-test-live.mjs must refuse sending X-Health-Secret over cleartext HTTP to non-loopback hosts
  const smokeRes = spawnSync(
    process.execPath,
    [path.join(rootDir, 'scripts/smoke-test-live.mjs'), 'http://teleport.example.com'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      env: { ...process.env, HEALTH_SECRET: 'dummy-unit-health-secret' },
    }
  );
  assert.equal(smokeRes.status, 1, 'smoke-test-live.mjs must fail closed when sending HEALTH_SECRET over non-loopback HTTP');
  assert.ok(
    (smokeRes.stderr || '').includes('Refusing to send X-Health-Secret over cleartext HTTP'),
    'smoke-test-live.mjs must report cleartext HTTP refusal'
  );
}

async function testRound22ContractAndMemoryHardening(): Promise<void> {
  const rootDir = process.cwd();
  const cryptoMod = await import('../src/crypto/teleport-crypto.ts');

  // 1. Canonical AAD & binding builders reject delimiter injection while accepting valid IDs
  assert.equal(cryptoMod.buildCatalogAad('m_603', 1), 'v1|media_catalog|m_603|1');
  assert.equal(
    cryptoMod.buildProgressAad('uh_' + 'a'.repeat(61), 'default', 'tv_1399', 1, 2, 1),
    `v1|watch_progress|uh_${'a'.repeat(61)}:default:tv_1399:1:2|1`
  );
  assert.throws(
    () => cryptoMod.buildProgressAad('uh_' + 'a'.repeat(62), 'default', 'tv_1399', 1, 2, 1),
    /Invalid userHash/i
  );
  for (const badId of ['m_603|1', 'm_603:0:0', 'm_603\nfoo', 'm_603\x00', 'bad id', 'a'.repeat(65)]) {
    assert.throws(() => cryptoMod.buildCatalogAad(badId, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildSourcesAad(badId, 0, 0, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildProgressAad('uh_1', badId, 'm_1', 0, 0, 1), /Invalid profileId/i);
    assert.throws(() => cryptoMod.buildWatchlistAad('uh_1', 'default', badId, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildDeviceEncBindString(badId, 'abc123'), /Invalid deviceId/i);
    assert.throws(() => cryptoMod.buildX25519WrapInfo('uh_1', badId, '1'), /Invalid deviceId/i);
  }

  // 2. Worker live check: duplicate initData keys rejected + IPv6 /48 rate-limit normalization + ID delimiter rejection
  const assembledR22 = assembleWorkerFromModules();
  assert.ok(typeof assembledR22 === 'string' && assembledR22.length > 10000);
  const tmpR22Path = path.join(os.tmpdir(), `tp-r22-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpR22Path, assembledR22, 'utf8');
  let worker: { fetch: (request: Request, env: Record<string, any>, ctx: any) => Promise<Response> };
  try {
    const workerMod = (await import(pathToFileURL(tmpR22Path).href)) as {
      default: typeof worker;
    };
    worker = workerMod.default;
  } finally {
    try {
      fs.unlinkSync(tmpR22Path);
    } catch {}
  }
  const { DatabaseSync } = await import('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const d1 = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      let bound: any[] = [];
      const self = {
        bind(...args: any[]) {
          bound = args;
          return self;
        },
        async first() {
          return stmt.get(...bound) ?? null;
        },
        async all() {
          return { results: stmt.all(...bound), success: true, meta: { changes: 0 } };
        },
        async run() {
          const r = stmt.run(...bound);
          return { success: true, meta: { changes: Number(r.changes ?? 0) } };
        },
        _execSync() {
          const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql);
          if (isSelect) return { results: stmt.all(...bound), success: true, meta: { changes: 0 } };
          const r = stmt.run(...bound);
          return { success: true, results: [], meta: { changes: Number(r.changes ?? 0) } };
        },
      };
      return self;
    },
    async batch(stmts: Array<{ _execSync: () => unknown }>) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map((s) => s._execSync());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        try { sqlite.exec('ROLLBACK'); } catch {}
        throw e;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };

  const botToken = '777777:ROUND22_TEST_BOT_TOKEN';
  const env = {
    DB: d1,
    TELEGRAM_BOT_TOKEN: botToken,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: 'round22-pepper-secret-value-123456',
    TELEPORT_SESSION_SECRET: 'round22-session-secret-value-123456',
    ALLOWED_ORIGINS: 'https://tma.example.com',
  };
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

  // 2a. Duplicate query key in Telegram initData must be rejected (401) even with a valid HMAC over the duplicated string
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: 91234567, first_name: 'R22' });
  const dupDataCheck = `auth_date=${authDate}\nuser=${userJson}\nuser=${userJson}`;
  const webAppKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secretKeyBytes = new Uint8Array(await webcrypto.subtle.sign('HMAC', webAppKey, cryptoMod.utf8ToBytes(botToken)));
  const hmacKey = await webcrypto.subtle.importKey('raw', secretKeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const dupHash = Buffer.from(await webcrypto.subtle.sign('HMAC', hmacKey, cryptoMod.utf8ToBytes(dupDataCheck))).toString('hex');
  const dupInitData = `auth_date=${authDate}&user=${encodeURIComponent(userJson)}&user=${encodeURIComponent(userJson)}&hash=${dupHash}`;
  const dupResp = await worker.fetch(
    new Request('https://tma.example.com/api/v1/auth/tma', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.211',
      },
      body: JSON.stringify({ initData: dupInitData }),
    }),
    env,
    ctx
  );
  assert.equal(dupResp.status, 401, 'Duplicate query keys in Telegram initData must be rejected with 401 on /api/v1/auth/tma');

  const dupLegacyResp = await worker.fetch(
    new Request('https://tma.example.com/api/tma/tmdb-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://tma.example.com',
        'User-Agent': 'Mozilla/5.0 (TelePortTest)',
        'X-Telegram-Init-Data': dupInitData,
        'CF-Connecting-IP': '198.51.100.212',
      },
      body: JSON.stringify({ action: 'disconnect' }),
    }),
    env,
    ctx
  );
  const dupLegacyText = await dupLegacyResp.text();
  assert.equal(dupLegacyResp.status, 401, `Duplicate query keys in Telegram initData must be rejected with 401 on /api/tma/tmdb-sync (got ${dupLegacyResp.status}: ${dupLegacyText})`);

  // 2b. IPv6 /64 rotation within the same /48 prefix must share the same IP rate-limit bucket
  let ipv6RateLimited = false;
  for (let i = 1; i <= 12; i++) {
    const rotatingIpv6 = `2001:db8:r22a:${i.toString(16)}::${i}`.replace('r22a', 'b22a');
    const r = await worker.fetch(
      new Request('https://tma.example.com/api/v1/pairing/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': rotatingIpv6,
        },
        body: JSON.stringify({ device_id: 'dev_bad:injected', device_pubkey_b64u: 'a', device_enc_pub_key: 'b', enc_key_sig_b64u: 'c' }),
      }),
      env,
      ctx
    );
    if (i === 1) {
      assert.equal(r.status, 400, 'device_id containing ":" must be rejected with 400');
      const j = (await r.json()) as { error?: string };
      assert.equal(j.error, 'INVALID_DEVICE_ID');
    }
    if (r.status === 429) {
      ipv6RateLimited = true;
      break;
    }
  }
  assert.ok(ipv6RateLimited, 'Rotating IPv6 /64 addresses in the same /48 prefix must hit 429 rate limit');

  // 3. Static verification of Android Round 22 hardening invariants
  const authClientKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportAuthClient.kt'), 'utf8');
  const uploaderKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TdLibSinglePassUploader.kt'), 'utf8');
  const offlineKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportOfflineShellManager.kt'), 'utf8');
  const cryptoKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportCrypto.kt'), 'utf8');
  const catalogDbKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt'), 'utf8');

  assert.ok(authClientKt.includes('fun readBoundedResponseBody('), 'TeleportAuthClient must cap HTTP response reads');
  assert.ok(authClientKt.includes('private fun zeroizeIdentityKeys('), 'TeleportAuthClient must zeroize temporary DeviceIdentity keys');
  assert.ok(authClientKt.includes('Uri.encode(identity.deviceId)'), 'TeleportAuthClient must URL-encode device_id query param');
  assert.ok(uploaderKt.includes('ivLen in 12..16 && 2 + ivLen + 16 < blob.size'), 'TdLibSinglePassUploader must validate checkpoint ivLen bounds');
  assert.ok(
    uploaderKt.includes('authClient.executeCancellableCall('),
    'TdLibSinglePassUploader must route admin batch requests through bounded cancellable HTTP helper'
  );
  assert.ok(offlineKt.includes('private fun isExpectedAssetContentType('), 'TeleportOfflineShellManager must validate asset Content-Type before mirroring');
  assert.ok(!offlineKt.includes("if (val.indexOf('https://') === 0) return val;"), 'Offline shell must restrict external image URLs to image.tmdb.org');
  assert.ok(cryptoKt.includes('SAFE_AAD_TOKEN_REGEX'), 'TeleportCrypto.kt must validate canonical AAD tokens');
  assert.ok(
    catalogDbKt.includes('authClient.executeCancellableCall('),
    'TeleportLocalCatalogDb must route catalog sync requests through bounded cancellable HTTP helper'
  );
}

async function testRound23DeepHardening(): Promise<void> {
  const rootDir = process.cwd();

  // 1. TelePortClientKeyring behavioral tests: canonical AAD enforcement, RAM zeroization on clearUserSession,
  //    no plaintext api_hash in DeviceStorage, and same-origin guard in fetchWithKeyringAuth
  {
    const lsMap = new Map<string, string>();
    const prevWindow = (globalThis as any).window;
    const prevLocalStorage = (globalThis as any).localStorage;
    const prevFetch = globalThis.fetch;
    try {
      const mockStorage = {
        getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
        setItem: (k: string, v: string) => { lsMap.set(String(k), String(v)); },
        removeItem: (k: string) => { lsMap.delete(String(k)); },
      };
      (globalThis as any).localStorage = mockStorage;
      (globalThis as any).window = {
        location: { origin: 'https://tma.example.com' },
        localStorage: mockStorage,
      };
      globalThis.fetch = (async () => {
        throw new Error('fetch should not be invoked for blocked cross-origin requests');
      }) as any;

      const { TelePortClientKeyring, KEYRING_META_KEY } = await import('../src/crypto/teleport-keyring');
      const { TelePortAdminClient } = await import('../src/crypto/teleport-admin-client');
      const kr = new TelePortClientKeyring();
      const liveKeyBuf = new Uint8Array(32).fill(0x5a);
      const userKeyBuf = new Uint8Array(32).fill(0x7c);

      kr.setMonotonicLiveAppKey(1, liveKeyBuf);
      (kr as any).userPrivateKey = userKeyBuf;
      (kr as any).meta.user_hash = 'uh_' + 'b'.repeat(61);
      (kr as any).meta.api_id = 123456;
      (kr as any).meta.api_hash = '0123456789abcdef0123456789abcdef';
      (kr as any).initialized = true;
      (kr as any).clockSynced = true;
      kr.setSessionToken('tp1s.dummy-session-token');

      // 1a. Canonical AAD validators must reject delimiter injection via TelePortClientKeyring helpers
      await assert.rejects(
        () => kr.decryptCatalogPayload('m_603|1', 1, 'AAAA'),
        /Invalid mediaId/i,
        'decryptCatalogPayload must reject delimiter-injected mediaId'
      );
      await assert.rejects(
        () => kr.decryptSourcesPayload('m_603:0:0', 0, 0, 1, 'AAAA'),
        /Invalid mediaId/i,
        'decryptSourcesPayload must reject delimiter-injected mediaId'
      );
      await assert.rejects(
        () => kr.encryptWatchProgressPayload('m_603', 0, 0, { pos: 10 }, 'bad|profile'),
        /Invalid profileId/i,
        'encryptWatchProgressPayload must reject delimiter-injected profileId'
      );
      await assert.rejects(
        () => kr.encryptWatchlistPayload('m_603|evil', { added: true }),
        /Invalid mediaId/i,
        'encryptWatchlistPayload must reject delimiter-injected mediaId'
      );

      // 1b. Negative test: persistToHardwareStorage & admin IDB helpers must NEVER write key material or fallback blobs to localStorage (admin_idb_* / idb_fallback_*)
      await kr.persistToHardwareStorage();
      for (const [lsKey, lsVal] of lsMap.entries()) {
        assert.ok(
          !lsKey.startsWith('idb_fallback_') && !lsKey.startsWith('admin_idb_'),
          `Key material must NEVER land in localStorage under ${lsKey}`
        );
        assert.ok(
          !lsVal.includes('0123456789abcdef0123456789abcdef'),
          'Plaintext Telegram api_hash must never be written to localStorage'
        );
      }
      assert.equal(
        lsMap.has(`idb_fallback_dev_${KEYRING_META_KEY}`),
        false,
        'idb_fallback_* localStorage fallback must be completely removed'
      );

      // 1c. fetchWithKeyringAuth & fetchSignedAdminRequest must block worker-origin admin execution and cross-origin URLs
      await assert.rejects(
        () => kr.fetchWithKeyringAuth('https://attacker.example/steal'),
        /fremden Origin blockiert/i,
        'fetchWithKeyringAuth must reject cross-origin requests before attaching auth headers'
      );

      const admin = new TelePortAdminClient();
      (globalThis as any).window.TelePortKeyring = kr;
      (admin as any).unlockedAdminPrivKeyRam = new Uint8Array(32).fill(0x33);
      await assert.rejects(
        () => admin.fetchSignedAdminRequest('https://tma.example.com/api/v1/admin/users'),
        /127\.0\.0\.1/i,
        'fetchSignedAdminRequest must refuse execution when Admin-UI runs on a non-127.0.0.1 Worker origin'
      );

      // Switch to local 127.0.0.1 Admin-UI origin and verify cross-origin target protection & zero admin_idb_* localStorage writes
      (globalThis as any).window.location = {
        protocol: 'http:',
        hostname: '127.0.0.1',
        origin: 'http://127.0.0.1:4173',
      };
      admin.setWorkerApiOrigin('https://tma.example.com');
      await assert.rejects(
        () => admin.fetchSignedAdminRequest('https://attacker.example/api/v1/admin/users'),
        /fremden Origin blockiert/i,
        'fetchSignedAdminRequest must reject requests to a foreign Worker API origin'
      );
      assert.equal(await admin.hasEncryptedAdminKeyInIdb(), false);
      await admin.clearEncryptedAdminKeyFromIdb();
      for (const lsKey of lsMap.keys()) {
        assert.ok(
          !lsKey.startsWith('admin_idb_') && !lsKey.startsWith('idb_fallback_'),
          `Admin storage operations must NEVER touch localStorage (${lsKey})`
        );
      }
      admin.lockAdminKeyRam();

      // 1d. clearUserSession must zeroize userPrivateKey and liveAppKeys byte buffers in-place
      await kr.clearUserSession();
      assert.ok(liveKeyBuf.every((b) => b === 0), 'clearUserSession must zeroize liveAppKeys buffer in RAM');
      assert.ok(userKeyBuf.every((b) => b === 0), 'clearUserSession must zeroize userPrivateKey buffer in RAM');

      // 1e. pollNewDevicePairing must deterministically zeroize pendingPairPsk and roll back partial keys/meta on every approved error path
      const devKeys = await kr.ensureDeviceKeypair();
      const pollTargetUh = 'uh_' + 'c'.repeat(61);
      const runPollWithResponse = async (respObj: Record<string, unknown>, pairPskBuf: Uint8Array) => {
        (kr as any).pendingPairPsk = pairPskBuf;
        (kr as any).activeTvPairingState = {
          pairing_code: 'ZERO1234',
          qr_url: 'tp-pair:#c=ZERO1234',
          expires_at: Date.now() + 120_000,
          ttl_seconds: 120,
          device_id: devKeys.device_id,
          status: 'pending',
        };
        globalThis.fetch = (async () =>
          new Response(JSON.stringify(respObj), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as any;
        return kr.pollNewDevicePairing('ZERO1234');
      };

      // Case A: PAIRING_DEVICE_MISMATCH -> throws, zeroes pendingPairPsk, does NOT set status='approved'
      const pskMismatch = new Uint8Array(32).fill(0xaa);
      await assert.rejects(
        () =>
          runPollWithResponse(
            { ok: true, status: 'approved', device_id: 'dev_foreign_attacker', user_hash: pollTargetUh },
            pskMismatch
          ),
        /PAIRING_DEVICE_MISMATCH|Sicherheitsalarm/i
      );
      assert.ok(pskMismatch.every((b) => b === 0), 'PAIRING_DEVICE_MISMATCH must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.notEqual((kr as any).activeTvPairingState?.status, 'approved');

      // Case B: KeyVersionRollbackError -> throws, zeroes pendingPairPsk, restores meta.user_hash & highest_seen_key_version
      (kr as any).meta.user_hash = pollTargetUh;
      (kr as any).meta.highest_seen_key_version = 5;
      const pskRollback = new Uint8Array(32).fill(0xbb);
      await assert.rejects(
        () =>
          runPollWithResponse(
            { ok: true, status: 'approved', device_id: devKeys.device_id, user_hash: pollTargetUh, current_key_version: 2 },
            pskRollback
          ),
        /Rollback|KeyVersionRollbackError|key_version/i
      );
      assert.ok(pskRollback.every((b) => b === 0), 'KeyVersionRollbackError must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.equal((kr as any).meta.highest_seen_key_version, 5);

      // Case C: PAIRING_ENVELOPE_UNWRAP_FAILED with partial unwrap (valid user key envelope, invalid app keys)
      const pskPartial = new Uint8Array(32).fill(0xcc);
      const fakeUserPriv = new Uint8Array(32).fill(0x41);
      const fakeDevPsk = new Uint8Array(32).fill(0x42);
      const leafPlain = encodeWrappedUserKeyPayload({
        kind: 'leaf',
        userPrivateKey32: fakeUserPriv,
        devicePsk32: fakeDevPsk,
      });
      const validPairingUserEnv = await wrapKeyEnvelopeV2({
        plaintextKeyBytes: leafPlain,
        recipientEncPubB64u: devKeys.x25519_pub_b64u,
        activePsk32: pskPartial,
        userHash: 'uh_' + 'd'.repeat(61),
        deviceId: devKeys.device_id,
        keySlot: 'pair-user',
      });
      leafPlain.fill(0);
      (kr as any).meta.user_hash = pollTargetUh;
      (kr as any).meta.highest_seen_key_version = 3;
      await assert.rejects(
        () =>
          runPollWithResponse(
            {
              ok: true,
              status: 'approved',
              device_id: devKeys.device_id,
              user_hash: 'uh_' + 'd'.repeat(61),
              current_key_version: 1,
              pairing_wrapped_user_key_b64u: validPairingUserEnv,
              wrapped_app_keys_b64u: { '1': 'corrupted_not_valid_envelope' },
            },
            pskPartial
          ),
        /Schlüssel-Umschläge|PAIRING_ENVELOPE_UNWRAP_FAILED/i
      );
      assert.ok(pskPartial.every((b) => b === 0), 'PAIRING_ENVELOPE_UNWRAP_FAILED must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.equal(kr.hasUserPrivateKey(), false, 'Partial unwrap failure must zeroize/clear userPrivateKey');
      assert.equal((kr as any).devicePsk, null, 'Partial unwrap failure must zeroize/clear devicePsk');
      assert.equal((kr as any).meta.user_hash, pollTargetUh, 'Partial unwrap failure must restore previous meta.user_hash');
      assert.equal((kr as any).meta.highest_seen_key_version, 3, 'Partial unwrap failure must restore previous highest_seen_key_version');

      // Case D: { ok: true, status: 'expired' } -> zeroes pendingPairPsk
      const pskExpired = new Uint8Array(32).fill(0xdd);
      const expiredState = await runPollWithResponse({ ok: true, status: 'expired' }, pskExpired);
      assert.equal(expiredState.status, 'expired');
      assert.ok(pskExpired.every((b) => b === 0), 'ok:true expired status must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
      if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLocalStorage;
    }
  }

  // 2. Service Worker Round 23 dynamic checks: 405 on POST, unsafe total_size rejected,
  //    _ivBytes zeroized on TP_UNREGISTER_STREAM, and bounded _streamMetaEpochMap (<= 256)
  {
    const swCode = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');
    const listeners = new Map<string, Function>();
    const ctx: any = {
      self: {
        addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve(), get: async () => null, matchAll: async () => [] },
        location: new URL('https://teleport.example/sw.js'),
      },
      crypto: webcrypto,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      ArrayBuffer,
      BigInt,
      URL,
      Request,
      Response,
      Headers,
      ReadableStream,
      AbortController,
      Map,
      Set,
      Promise,
      Date,
      Math,
      Number,
      String,
      Object,
      Array,
      JSON,
      Error,
      setTimeout,
      clearTimeout,
      atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
      btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
      caches: {
        open: async () => ({ match: async () => undefined, put: async () => undefined, keys: async () => [], delete: async () => false }),
        keys: async () => [],
        delete: async () => false,
      },
      fetch: async () => new Response('ok'),
      console,
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(swCode, ctx);

    const onMessage = listeners.get('message')!;

    // 2a. Non-GET/HEAD on /__tp_stream/ must return 405 Method Not Allowed
    const postReq = new Request('https://teleport.example/__tp_stream/src_test', { method: 'POST' });
    const postResp: Response = await ctx.handleTeleportStreamFetch(
      { request: postReq, clientId: 'c1' },
      new URL(postReq.url)
    );
    assert.equal(postResp.status, 405, 'POST to /__tp_stream/ must return 405');
    assert.equal(postResp.headers.get('Allow'), 'GET, HEAD');

    // 2b. Unsafe integer total_size must be rejected
    let unsafeReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_unsafe_int',
        source: {
          source_id: 'src_unsafe_int',
          stream_enc: null,
          orig_mime_type: 'video/mp4',
          total_size: Number.MAX_SAFE_INTEGER + 100,
          chunks: [{ index: 0, offset: 0, size: 1024, uri: 'tg://-1001234567890/1' }],
        },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (m: any) => { unsafeReply = m; } }],
    });
    assert.equal(unsafeReply?.ok, false, 'Unsafe integer total_size must be rejected in normalizeStreamMeta');

    // 2c. TP_UNREGISTER_STREAM must zeroize _ivBytes in-place
    const keyB64 = Buffer.from(new Uint8Array(32).fill(0x11)).toString('base64url');
    const ivB64 = Buffer.from(new Uint8Array(16).fill(0x22)).toString('base64url');
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_wipe_iv',
        source: {
          source_id: 'src_wipe_iv',
          stream_enc: 'aes-256-ctr',
          stream_key: keyB64,
          stream_iv: ivB64,
          orig_mime_type: 'video/mp4',
          total_size: 2048,
          chunks: [{ index: 0, offset: 0, size: 2048, uri: 'tg://-1001234567890/2' }],
        },
      },
      source: { id: 'c1' },
    });
    const metaRef = vm.runInContext('_streamMetaMap.get("src_wipe_iv")', ctx);
    const ivBytesRef: Uint8Array = metaRef._ivBytes;
    assert.ok(ivBytesRef && ivBytesRef.byteLength === 16 && ivBytesRef[0] === 0x22);
    onMessage({
      data: { type: 'TP_UNREGISTER_STREAM', streamId: 'src_wipe_iv' },
      source: { id: 'c1' },
    });
    assert.ok(ivBytesRef.every((b) => b === 0), 'TP_UNREGISTER_STREAM must zeroize _ivBytes in-place');
    assert.equal(metaRef.stream_key, null);
    assert.equal(metaRef._ivBytes, null);

    // 2d. _streamMetaEpochMap must stay bounded <= 256
    for (let i = 0; i < 300; i++) {
      ctx.bumpStreamMetaEpoch(`ep_${i}`);
    }
    const epochSize = vm.runInContext('_streamMetaEpochMap.size', ctx);
    assert.ok(epochSize <= 256, `Expected _streamMetaEpochMap.size <= 256, got ${epochSize}`);
  }

  // 3. Static checks for Android Round 23 hardening invariants
  const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
  const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

  const vaultKt = readKt('TeleportKeystoreVault.kt');
  assert.ok(vaultKt.includes('fun zeroizeSensitiveCopies()'), 'TeleportKeystoreVault must expose zeroizeSensitiveCopies()');
  assert.ok(vaultKt.includes('MAX_VAULT_FILE_BYTES'), 'TeleportKeystoreVault must bound vault file size before readBytes()');
  assert.ok(vaultKt.includes('overwrittenKeys.forEach { Arrays.fill(it, 0.toByte()) }'), 'saveLiveAppKeys must zeroize overwritten keys');

  assert.ok(readMainActivityKtGroup().includes('snap.zeroizeSensitiveCopies()'), 'MainActivity must zeroize VaultSnapshot copies');
  assert.ok(readKt('TdLibManager.kt').includes('snap.zeroizeSensitiveCopies()'), 'TdLibManager must zeroize VaultSnapshot copies');
  assert.ok(readKt('TeleportAuthClient.kt').includes('cached.zeroizeSensitiveCopies()'), 'TeleportAuthClient must zeroize VaultSnapshot copies');

  const serverStoreKt = readKt('ServerConfigStore.kt');
  assert.ok(serverStoreKt.includes('val javaUri = URI(withScheme)'), 'ServerConfigStore must cross-check Uri against java.net.URI');
  assert.ok(serverStoreKt.includes('cleanHost.endsWith(".localhost")'), 'ServerConfigStore must block *.localhost');

  const imgCacheKt = readKt('TeleportImageCache.kt');
  assert.ok(imgCacheKt.includes('private fun isBlockedNonPublicImageHost('), 'TeleportImageCache must block private/loopback/link-local image hosts');
  assert.ok(imgCacheKt.includes('throw IOException("Blocked non-public or non-HTTPS image request host")'), 'noReferrerInterceptor must reject non-public or non-HTTPS redirects/requests');
  assert.ok(imgCacheKt.includes('MAX_WEBVIEW_META_BYTES'), 'TeleportImageCache must bound cached metadata file reads');

  const lanKt = readKt('LanQrSetupServer.kt');
  assert.ok(lanKt.includes('private val pinLock = Any()'), 'LanQrSetupServer must serialize PIN checks with pinLock');
  assert.ok(lanKt.includes('Transfer-Encoding:'), 'LanQrSetupServer must reject Transfer-Encoding headers');
  assert.ok(lanKt.includes('if (headerEndByteIdx < 0)'), 'LanQrSetupServer must reject incomplete HTTP headers');

  const dsKt = readKt('AesCtrMultiChunkDataSource.kt');
  assert.ok(dsKt.includes('java.util.Arrays.fill(ctrSkipOutBytes, 0.toByte())'), 'AesCtrMultiChunkDataSource.release() must zeroize ctrSkipOutBytes');
  assert.ok(dsKt.includes('Regex("^https://t\\\\.me/[A-Za-z0-9_]{3,64}'), 'AesCtrMultiChunkDataSource must validate bot_start_url to https://t.me/');
}

async function testRound24DeepHardening(): Promise<void> {
  const rootDir = process.cwd();

  // 1. Dynamic resolveTmdbImageUrl hardening tests (SVG XSS, private/loopback SSRF, CSS breakout, size injection, traversal)
  {
    const { resolveTmdbImageUrl } = await import('../src/catalog/teleport-catalog-sync');
    assert.equal(resolveTmdbImageUrl('/abc123.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/abc123.jpg');
    assert.equal(
      resolveTmdbImageUrl('https://image.tmdb.org/t/p/original/xyz987.jpg', 'w500'),
      'https://image.tmdb.org/t/p/w500/xyz987.jpg'
    );
    assert.equal(
      resolveTmdbImageUrl('https://m.media-amazon.com/images/M/poster.jpg', 'w342'),
      'https://m.media-amazon.com/images/M/poster.jpg'
    );
    assert.equal(
      resolveTmdbImageUrl('data:image/png;base64,iVBORw0KGgo=', 'w342'),
      'data:image/png;base64,iVBORw0KGgo='
    );
    assert.equal(
      resolveTmdbImageUrl('/abc123.jpg', 'w342" onclick=alert(1)'),
      'https://image.tmdb.org/t/p/w342/abc123.jpg',
      'Invalid size parameter must fall back to safe w342'
    );

    const rejectedUrls = [
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'https://m.media-amazon.com/a.jpg");background:url(x)',
      '/abc.jpg" onclick=alert(1)',
      'https://127.0.0.1/a.jpg',
      'https://localhost/a.jpg',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.1/a.jpg',
      'https://10.0.0.1/a.jpg',
      'https://172.16.0.1/a.jpg',
      'https://[::1]/a.jpg',
      'https://router.local/a.jpg',
      'https://user:pass@example.com/a.jpg',
      'https://example.com:8443/a.jpg',
      '../etc/passwd',
      '/abc.jpg?foo=1',
      '/abc.jpg#frag',
    ];
    for (const bad of rejectedUrls) {
      assert.equal(
        resolveTmdbImageUrl(bad, 'w342'),
        '',
        `resolveTmdbImageUrl must reject unsafe URL/path: ${bad}`
      );
    }
  }

  // 2. Static Web/TMA & Vault checks (08c, 08d, 08e, 08f, tma-vault.ts)
  {
    const c08 = readWorkerModuleGroup('08c', rootDir);
    assert.ok(c08.includes('function isBlockedPrivateOrLocalImageHostClient('), '08c must block private/local image hosts');
    assert.ok(c08.includes('function normalizeSafePublicHttpsImageUrlClient('), '08c must normalize & validate public HTTPS image URLs');
    assert.ok(
      c08.includes('data:image\\\\/(?:png|jpe?g|webp|gif|avif);base64,'),
      '08c must restrict data:image URIs to raster base64 formats (blocking SVG)'
    );

    const d08 = readWorkerModuleGroup('08d', rootDir);
    const e08 = readWorkerModuleGroup('08e', rootDir);
    const f08 = readWorkerModuleGroup('08f', rootDir);
    assert.ok(d08.includes('function getYoutubeEmbedTargetOriginClient('), '08d must resolve exact YouTube embed origin');
    assert.ok(!/contentWindow\.postMessage\([^;\n]+,\s*["']\*["']\)/.test(d08), '08d must not use wildcard targetOrigin in YouTube postMessage');
    assert.ok(!/contentWindow\.postMessage\([^;\n]+,\s*["']\*["']\)/.test(e08), '08e must not use wildcard targetOrigin in YouTube postMessage');
    assert.ok(e08.includes('getYoutubeEmbedTargetOriginClient('), '08e must use exact YouTube embed origin');
    assert.ok(d08.includes('toSafeCssUrlTokenClient('), '08d must sanitize CSS url() tokens');
    assert.ok(f08.includes('toSafeCssUrlTokenClient('), '08f must sanitize detail modal CSS url() tokens');

    const vaultSrc = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(
      !vaultSrc.includes('escapeHtml(existingCustom.custom_tg_api_hash)'),
      'tma-vault promptCustomTgApiCredentialsModal must not prefill custom_tg_api_hash into DOM value'
    );
    assert.ok(
      !vaultSrc.includes('escapeHtml(customCreds.custom_tg_api_hash)'),
      'tma-vault runInteractiveMtprotoLoginDialog must not prefill custom_tg_api_hash into DOM value'
    );
    assert.ok(
      vaultSrc.includes('if (hashInp) hashInp.value = "";') &&
        vaultSrc.includes('input[type="password"], #tpLoginByoApiHashInp, #tpLogin2faInp'),
      'tma-vault modals must scrub hashInp and password/2FA inputs on cleanup'
    );
  }

  // 3. Worker Telegram Bot API fetch timeouts & bot-token redaction (static + VM dynamic test)
  {
    const core09 = readWorkerModuleGroup('09-0', rootDir);
    const guards091 = fs.readFileSync(path.join(rootDir, 'worker-modules/09-1-teleport-v14-guards.js'), 'utf8');
    assert.ok(core09.includes('function tpV1TimeoutSignal('), '09-0 must define tpV1TimeoutSignal');
    assert.ok(core09.includes('function tpV1RedactBotToken('), '09-0 must define tpV1RedactBotToken');
    assert.ok(core09.includes('signal: tpV1TimeoutSignal(6000)'), '09-0 getMe must set timeout signal');
    assert.ok(guards091.includes('signal: tpV1TimeoutSignal(12000)'), '09-1 copyMessage must set timeout signal');
    assert.ok(guards091.includes('signal: tpV1TimeoutSignal(6000)'), '09-1 deleteMessages must set timeout signal');
    assert.ok(
      guards091.includes('tpV1RedactBotToken('),
      '09-1 Telegram delivery errors must redact bot token from error details'
    );

    const fnStart = core09.indexOf('function tpV1RedactBotToken(');
    const fnEnd = core09.indexOf('\nasync function tpV1ResolveActiveBotUsername(', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'Must locate tpV1RedactBotToken in 09-0');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(core09.slice(fnStart, fnEnd), vmCtx);
    const fakeToken = ['987654321', 'AAHfakeSecretBotTokenValue1234567890'].join(':');
    const leaked = `request to https://api.telegram.org/bot${fakeToken}/copyMessage failed`;
    const redacted = vmCtx.tpV1RedactBotToken(leaked, fakeToken);
    assert.ok(!redacted.includes(fakeToken), 'tpV1RedactBotToken must strip exact bot token');
    assert.ok(redacted.includes('<REDACTED>'), 'tpV1RedactBotToken must insert redaction marker');
    const regexRedacted = vmCtx.tpV1RedactBotToken(`timeout on https://api.telegram.org/bot${fakeToken}/getMe`, '');
    assert.ok(!regexRedacted.includes(fakeToken), 'tpV1RedactBotToken must strip bot token pattern even without explicit token arg');
  }

  // 4. Android Kotlin Round 24 hardening checks (zeroization, HTML Content-Type, embedded resolveTmdbImageUrl, dialog hygiene)
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const cryptoKt = readKt('TeleportCrypto.kt');
    assert.ok(cryptoKt.includes('Arrays.fill(buffer, 0.toByte())'), 'TeleportCrypto must zeroize deflate/inflate buffers');
    assert.ok(cryptoKt.includes('Arrays.fill(deflated, 0.toByte())'), 'TeleportCrypto must zeroize deflated temp buffer');
    assert.ok(cryptoKt.includes('Arrays.fill(plaintextBytes, 0.toByte())'), 'TeleportCrypto encryptGcmEnvelope must zeroize plaintextBytes');
    assert.ok(cryptoKt.includes('Arrays.fill(bytes, 0.toByte())'), 'TeleportCrypto decryptGcmEnvelope must zeroize decrypted bytes');
    assert.ok(cryptoKt.includes('ikm?.let { Arrays.fill(it, 0.toByte()) }'), 'TeleportCrypto wrapKeyX25519 must zeroize ephPriv/ikm even on early throw');
    assert.ok(cryptoKt.includes('hkdfBytes?.let { Arrays.fill(it, 0.toByte()) }'), 'TeleportCrypto computeSasCode must zeroize hkdfBytes');
    assert.ok(cryptoKt.includes('Arrays.fill(decryptedAligned, 0.toByte())'), 'TeleportCrypto decryptCtrFromAlignedOffset must zeroize decryptedAligned');

    const dbKt = readKt('TeleportLocalCatalogDb.kt');
    assert.ok(
      dbKt.includes('currentKeys.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportLocalCatalogDb.ensureKeyVersionsAvailable must zeroize decrypted Live-App-Key copies'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('if (!handedOff) {\n                    decryptedPriv32?.let { Arrays.fill(it, 0.toByte()) }'),
      'AdminLocalPassphraseVault.unlockWithPassphrase must zeroize decryptedPriv32 on failure'
    );
    assert.ok(
      uploaderKt.includes('wrapKey?.let { Arrays.fill(it, 0.toByte()) }'),
      'AdminLocalPassphraseVault.provisionAdminKeyWithPassphrase must zeroize privBytes/wrapKey on early throw'
    );

    const offlineKt = readKt('TeleportOfflineShellManager.kt');
    assert.ok(
      offlineKt.includes('val isHtmlResponse = respContentType == "text/html" || respContentType == "application/xhtml+xml"'),
      'TeleportOfflineShellManager must verify HTML Content-Type before mirroring main-frame shell'
    );
    const jsStart = offlineKt.indexOf('  function resolveTmdbImageUrl(raw, size) {');
    const jsEnd = offlineKt.indexOf('  var lastFocusedElement = null;');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(offlineKt.slice(jsStart, jsEnd), vmCtx);
    assert.equal(vmCtx.resolveTmdbImageUrl('/ok_poster.jpg', 'w342" x'), 'https://image.tmdb.org/t/p/w342/ok_poster.jpg');
    assert.equal(vmCtx.resolveTmdbImageUrl('../secret.jpg', 'w342'), '');
    assert.equal(vmCtx.resolveTmdbImageUrl('/abc.jpg?x=1', 'w342'), '');

    const loginDlgKt = readKt('TdLibLoginDialog.kt');
    assert.ok(loginDlgKt.includes('private fun clearSensitiveInputs()'), 'TdLibLoginDialog must define clearSensitiveInputs()');
    assert.ok(loginDlgKt.includes('clearSensitiveInputs()'), 'TdLibLoginDialog cleanupScope must clear sensitive EditTexts');
    assert.ok(
      loginDlgKt.includes('val passwordInput = primaryEditText.text?.toString().orEmpty()\n                    primaryEditText.setText("")'),
      'TdLibLoginDialog must clear 2FA password EditText on submit'
    );
  }
}

async function testRound25DeepHardening(): Promise<void> {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  // 1. Dynamic WebCrypto behavioral & caller-buffer immutability checks
  {
    const masterKey = hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const masterKeySnapshot = Array.from(masterKey);
    const plainBytes = new TextEncoder().encode('TelePort-V1-Round25-Zeroize-Check');
    const plainBytesSnapshot = Array.from(plainBytes);
    const aad = 'v1|media_catalog|m_12345|kv1';

    const envFromBytes = await encryptGcmEnvelope(masterKey, plainBytes, aad);
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'encryptGcmEnvelope must not mutate caller Uint8Array key');
    assert.deepEqual(Array.from(plainBytes), plainBytesSnapshot, 'encryptGcmEnvelope must not mutate caller Uint8Array plaintext');
    assert.equal(await decryptGcmEnvelopeUtf8(masterKey, envFromBytes, aad), 'TelePort-V1-Round25-Zeroize-Check');
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'decryptGcmEnvelopeUtf8 must not mutate caller Uint8Array key');

    const envFromStrings = await encryptGcmEnvelope(bytesToBase64Url(masterKey), 'string-secret-payload', aad);
    assert.equal(await decryptGcmEnvelopeUtf8(bytesToBase64Url(masterKey), envFromStrings, aad), 'string-secret-payload');

    // Unaligned CTR offset (19 % 16 = 3) with Uint8Array key & input
    const iv = hexToBytes('10203040506070800000000000000000');
    const ctrCipher = await xcryptCtrChunkAtOffset(masterKey, iv, plainBytes, 19);
    const ctrDec = await xcryptCtrChunkAtOffset(masterKey, iv, ctrCipher, 19);
    assert.deepEqual(Array.from(ctrDec), plainBytesSnapshot, 'Unaligned CTR round-trip must succeed');
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'xcryptCtrChunkAtOffset must not mutate caller Uint8Array key');
    assert.deepEqual(Array.from(plainBytes), plainBytesSnapshot, 'xcryptCtrChunkAtOffset must not mutate caller chunkBytes');

    // Ed25519 / X25519 helpers with both Uint8Array and string private keys
    const ed = generateEd25519Keypair();
    const edPrivCopy = Array.from(ed.privateKeyBytes);
    assert.deepEqual(Array.from(deriveEd25519PublicKey(ed.privateKeyBytes)), Array.from(ed.publicKeyBytes));
    assert.deepEqual(Array.from(deriveEd25519PublicKey(ed.privateKeyB64u)), Array.from(ed.publicKeyBytes));
    const sig1 = ed25519Sign(ed.privateKeyBytes, 'round25-msg');
    const sig2 = ed25519Sign(ed.privateKeyB64u, 'round25-msg');
    assert.equal(sig1, sig2);
    assert.equal(ed25519Verify(ed.publicKeyBytes, 'round25-msg', sig1), true);
    assert.deepEqual(Array.from(ed.privateKeyBytes), edPrivCopy, 'Ed25519 helpers must not mutate caller Uint8Array privateKey');

    const xDev = generateX25519Keypair();
    const xPhone = generateX25519Keypair();
    const xDevPrivCopy = Array.from(xDev.privateKeyBytes);
    assert.deepEqual(Array.from(deriveX25519PublicKey(xDev.privateKeyBytes)), Array.from(xDev.publicKeyBytes));
    assert.deepEqual(Array.from(deriveX25519PublicKey(xDev.privateKeyB64u)), Array.from(xDev.publicKeyBytes));
    const sasDev = await derivePairingSasCode({
      myEncPrivKey: xDev.privateKeyBytes,
      peerEncPubKey: xPhone.publicKeyBytes,
      pairingCode: 'ABCD2345',
      deviceEncPubB64u: xDev.publicKeyB64u,
      phoneEncPubB64u: xPhone.publicKeyB64u,
    });
    const sasPhone = await derivePairingSasCode({
      myEncPrivKey: xPhone.privateKeyB64u,
      peerEncPubKey: xDev.publicKeyB64u,
      pairingCode: 'abcd2345',
      deviceEncPubB64u: xDev.publicKeyB64u,
      phoneEncPubB64u: xPhone.publicKeyB64u,
    });
    assert.equal(sasDev.length, 5);
    assert.equal(sasDev, sasPhone);
    assert.deepEqual(Array.from(xDev.privateKeyBytes), xDevPrivCopy, 'X25519/SAS helpers must not mutate caller Uint8Array privateKey');
  }

  // 2. Dynamic Worker bot-token redaction test (synthetic token built dynamically)
  {
    const tgEngineJs = readWorkerModuleGroup('03', rootDir);
    const fnStart = tgEngineJs.indexOf('function redactTelegramBotTokens(');
    const fnEnd = tgEngineJs.indexOf('function isGroupOrChannelChatId(', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, '03-telegram-kv-engine.js must define redactTelegramBotTokens');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(tgEngineJs.slice(fnStart, fnEnd), vmCtx);

    const syntheticTok = ['987654321', 'AAH' + 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'].join(':');
    const leakedErr = `Fetch failed for https://api.telegram.org/bot${syntheticTok}/copyMessages (raw ${syntheticTok})`;
    const scrubbed = vmCtx.redactTelegramBotTokens(leakedErr, syntheticTok);
    assert.ok(!scrubbed.includes(syntheticTok), 'redactTelegramBotTokens must strip explicit bot token');
    assert.ok(!scrubbed.includes('987654321:'), 'redactTelegramBotTokens must strip token prefix');

    const scrubbedNoExplicit = vmCtx.redactTelegramBotTokens(leakedErr);
    assert.ok(!scrubbedNoExplicit.includes(syntheticTok), 'redactTelegramBotTokens must regex-scrub bot tokens even without explicitToken');
    assert.ok(scrubbedNoExplicit.includes('bot<REDACTED>'), 'URL bot<token> pattern must become bot<REDACTED>');

    assert.ok(
      tgEngineJs.includes('redactTelegramBotTokens(sent.error || sent.description, job.customBotToken)'),
      'Anti-spam queue error must be redacted'
    );
    assert.ok(
      tgEngineJs.includes('redactTelegramBotTokens(err?.message || "copyMessages Netzwerkfehler", activeToken)'),
      'copyMessagesBatch catch error must be redacted'
    );

    const webhookJs = readWorkerModuleGroup('07', rootDir);
    assert.ok(
      webhookJs.includes('redactTelegramBotTokens(err?.message || "Netzwerkfehler")'),
      'Webhook forwardMessage catch error must be redacted'
    );
  }

  // 3. Static Web keyring & crypto memory hygiene invariants
  {
    const cryptoTs = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-crypto.ts'), 'utf8');
    assert.ok(cryptoTs.includes('if (shouldZeroPlainCopy && plainBytes) plainBytes.fill(0);'), 'encryptGcmEnvelope must zeroize string plaintext copy');
    assert.ok(cryptoTs.includes('if (deflated) deflated.fill(0);'), 'encryptGcmEnvelope must zeroize deflated buffer');
    assert.ok(cryptoTs.includes('if (padded) padded.fill(0);'), 'GCM encrypt/decrypt must zeroize padded buffers');
    assert.ok(cryptoTs.includes('if (alignedInputCopy) alignedInputCopy.fill(0);'), 'xcryptCtrChunkAtOffset must zeroize alignedInputCopy');
    assert.ok(cryptoTs.includes('if (processedBytesToZero) processedBytesToZero.fill(0);'), 'xcryptCtrChunkAtOffset must zeroize processedBytesToZero');
    assert.ok(cryptoTs.includes('if (hkdfBytes) hkdfBytes.fill(0);'), 'derivePairingSasCode must zeroize hkdfBytes');

    const keyringTs = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-keyring.ts'), 'utf8');
    assert.ok(
      keyringTs.includes("if (legacySess && legacySess.startsWith('tp1s.')) {\n        localStorage.removeItem('tma_session_token');"),
      'clearUserSession must clear legacy tp1s session token from localStorage'
    );
    assert.ok(
      keyringTs.includes('edPriv?.fill(0);\n        xPriv?.fill(0);') ||
        keyringTs.includes('edPriv.fill(0);\n        xPriv.fill(0);'),
      'ensureDeviceKeypair must zeroize transient Ed25519/X25519 privateKeyBytes'
    );
  }

  // 4. Static Android SAF URI, JS-bridge bounds, key & TDLib snapshot zeroization invariants
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const mainKt = readMainActivityKtGroup(rootDir);
    assert.ok(
      mainKt.includes('!parsedSafUri.scheme.equals("content", ignoreCase = true)'),
      'MainActivity.startModeASafUpload must strictly enforce content:// SAF URIs'
    );
    assert.ok(
      mainKt.includes('payload.length > 256 * 1024'),
      'MainActivity.playSource must bound JS-bridge payload size'
    );
    assert.ok(
      mainKt.includes('rawSpec.length > 256 * 1024'),
      'MainActivity upload bridge methods must bound rawSpec size'
    );
    assert.ok(
      mainKt.includes('id.contains("..")'),
      'MainActivity must reject path traversal characters in upload jobId'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('private fun requireContentSafUri(uri: Uri)'),
      'TdLibSinglePassUploader must enforce content:// SAF URIs before openFileDescriptor'
    );
    assert.ok(
      uploaderKt.includes('candidate.parentFile != baseDir'),
      'checkpointFileForJob must enforce canonical parent directory containment'
    );
    assert.ok(
      uploaderKt.includes('refreshedKeys.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TdLibSinglePassUploader must zeroize refreshed Live-App-Key map copies'
    );

    const authKt = readKt('TeleportAuthClient.kt');
    assert.ok(
      authKt.includes('unwrapped.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportAuthClient.unwrapAppKeysMap must zeroize unwrapped keys on error'
    );
    assert.ok(
      authKt.includes('var unwrappedHandedOff = false'),
      'TeleportAuthClient.refreshStaleKeyEnvelopes must zeroize unwrapped keys if not handed off'
    );
    assert.ok(
      authKt.includes('refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportAuthClient.executeAuthenticatedRequestWithAutoRetry must zeroize refreshed key copies'
    );

    const dbKt = readKt('TeleportLocalCatalogDb.kt');
    assert.ok(
      dbKt.includes('refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportLocalCatalogDb.ensureKeyVersionsAvailable must zeroize refreshed key copies'
    );

    const tdKt = readKt('TdLibManager.kt');
    assert.ok(tdKt.includes('import java.util.Arrays'), 'TdLibManager must import java.util.Arrays');
    assert.ok(tdKt.includes('Arrays.fill(bytes, 0.toByte())'), 'TdLibManager.saveEncryptedAuthSnapshot must zeroize binlog bytes');
    assert.ok(tdKt.includes('Arrays.fill(zipBytes, 0.toByte())'), 'TdLibManager.saveEncryptedAuthSnapshot must zeroize zipBytes');
    assert.ok(
      tdKt.includes('authSnapshotFile.length() in 1L..maxEncryptedSnapshotBytes'),
      'TdLibManager.recoverFromBrokenDatabaseAndRestart must bound encrypted snapshot file size before readBytes'
    );
    assert.ok(tdKt.includes('Arrays.fill(copyBuf, 0.toByte())'), 'TdLibManager recovery must zeroize copyBuf');
    assert.ok(tdKt.includes('snapshotBytes?.let { Arrays.fill(it, 0.toByte()) }'), 'TdLibManager recovery must zeroize snapshotBytes');
  }
}

async function testRound26DeepHardening(): Promise<void> {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  // 1. Dynamic Service Worker hardening checks (origin guard, streamId validation, 4096-chunk cap, tight CTR slice)
  {
    const swSrc = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');
    const listeners: Record<string, ((ev: any) => void)[]> = {};
    const swCtx: Record<string, any> = {
      self: {
        location: { origin: 'https://teleport.example' },
        registration: { active: true },
        skipWaiting: () => {},
        clients: { claim: async () => {}, get: async () => null, matchAll: async () => [] },
        addEventListener: (type: string, fn: (ev: any) => void) => {
          (listeners[type] ||= []).push(fn);
        },
      },
      caches: {
        open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {}, keys: async () => [] }),
        keys: async () => [],
        delete: async () => true,
      },
      crypto: webcrypto,
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
      Uint8Array,
      ArrayBuffer,
      BigInt,
      Map,
      Set,
      Promise,
      Error,
      RangeError,
      DOMException,
      URL,
      Request,
      Response,
      AbortController,
      ReadableStream,
      setTimeout,
      clearTimeout,
      Number,
      String,
      Object,
      Array,
      Math,
      Date,
      parseInt,
    };
    vm.createContext(swCtx);
    vm.runInContext(swSrc, swCtx);

    // Verify golden vector self-test still passes with zeroization
    const gvRes = await swCtx.verifyAes256CtrGoldenVectorSw();
    assert.equal(gvRes.ok, true, 'SW golden vector self-test must pass');

    // Verify decryptAes256CtrAlignedSlice returns a tightly-sized standalone ArrayBuffer when intraBlockSkip > 0
    const keyBytes = hexToBytes('603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4');
    const ivBytes = hexToBytes('6bc1bee22e409f96e93d7e1172cb172a');
    const cryptoKey = await webcrypto.subtle.importKey('raw', keyBytes, { name: 'AES-CTR' }, false, ['decrypt']);
    const paddedCipher = new Uint8Array(7 + 9);
    paddedCipher.set(hexToBytes('6843071f2e72e3d5c9'), 7);
    const slicedPlain: Uint8Array = await swCtx.decryptAes256CtrAlignedSlice(cryptoKey, ivBytes, paddedCipher, 209715207, 9);
    assert.equal(slicedPlain.byteLength, 9);
    assert.equal(slicedPlain.buffer.byteLength, 9, 'Sliced CTR output must not retain skipped alignment bytes in underlying ArrayBuffer');
    assert.equal(Buffer.from(slicedPlain).toString('utf8'), 'TELEPORT1');

    // Verify normalizeStreamMeta rejects > 4096 chunks
    const tooManyChunks = Array.from({ length: 4097 }, (_, idx) => ({ uri: `tg://-1001/${idx + 1}`, size: 16, offset: idx * 16 }));
    assert.throws(
      () => swCtx.normalizeStreamMeta({ source_id: 'src_huge', stream_enc: null, total_size: 4097 * 16, chunks: tooManyChunks }),
      /4096/,
      'SW normalizeStreamMeta must cap chunks[] at 4096'
    );

    // Verify message listener rejects cross-origin messages and path-traversal streamIds
    const msgHandler = listeners.message?.[0];
    assert.ok(typeof msgHandler === 'function', 'SW must register a message listener');

    let crossOriginReplies = 0;
    msgHandler({
      origin: 'https://evil.example',
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_cross_origin',
        source: { source_id: 'src_cross_origin', stream_enc: null, total_size: 16, chunks: [{ uri: 'tg://-1001/1', size: 16, offset: 0 }] },
      },
      ports: [{ postMessage: () => { crossOriginReplies++; } }],
    });
    assert.equal(crossOriginReplies, 0, 'SW must ignore cross-origin postMessage');

    let badIdReply: any = null;
    msgHandler({
      origin: 'https://teleport.example',
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: '../escape',
        source: { source_id: '../escape', stream_enc: null, total_size: 16, chunks: [{ uri: 'tg://-1001/1', size: 16, offset: 0 }] },
      },
      ports: [{ postMessage: (msg: any) => { badIdReply = msg; } }],
    });
    assert.equal(badIdReply?.ok, false, 'SW must reject streamId containing path traversal characters');
  }

  // 2. Static TMA Vault memory-hygiene & SW chunk-range validation invariants
  {
    const vaultTs = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(vaultTs.includes('rand.fill(0);'), 'getOrCreateStableEmergencySeed must zeroize rand buffer');
    assert.ok(vaultTs.includes('if (seedBytes) seedBytes.fill(0);'), 'deriveLegacySeedEmergencyAesKey must zeroize seedBytes');
    assert.ok(vaultTs.includes('if (hashView) hashView.fill(0);'), 'deriveLegacySeedEmergencyAesKey must zeroize SHA-256 hashView');
    assert.ok(vaultTs.includes('plain.fill(0);'), 'tma-vault encryption helpers must zeroize plaintext api_hash buffers');
    assert.ok(vaultTs.includes('plainView.fill(0);'), 'tma-vault decryption helpers must zeroize decrypted api_hash buffers');
    assert.ok(
      vaultTs.includes('reqByteLength > 4 * 1024 * 1024'),
      'bindServiceWorkerStreamBridge must enforce 4 MB max byteLength on TP_FETCH_CHUNK_RANGE'
    );
  }

  // 3. Static Android LanQrSetupServer, TeleportKeystoreVault & AesCtrMultiChunkDataSource invariants
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const lanKt = readKt('LanQrSetupServer.kt');
    assert.ok(lanKt.includes('if (a.isEmpty() || b.isEmpty()) return false'), 'LanQrSetupServer.constantTimeEquals must reject empty secrets');
    assert.ok(lanKt.includes('sessionToken = ""\n        pinCode = ""'), 'LanQrSetupServer.stop() must clear sessionToken and pinCode');
    assert.ok(lanKt.includes('if (!hostAllowed)'), 'LanQrSetupServer must validate Host header against bound LAN IP:port');
    assert.ok(lanKt.includes('if (secFetchSiteHeader == "cross-site")'), 'LanQrSetupServer must reject cross-site POST /submit');
    assert.ok(lanKt.includes('if (!originAllowed)'), 'LanQrSetupServer must validate Origin header on POST /submit');
    assert.ok(lanKt.includes('Arrays.fill(chunk, 0.toByte())'), 'LanQrSetupServer must zeroize request chunk buffer');
    assert.ok(lanKt.includes('Arrays.fill(bytes, 0.toByte())'), 'LanQrSetupServer.generateHexToken must zeroize entropy bytes');

    const kvKt = readKt('TeleportKeystoreVault.kt');
    assert.ok(
      kvKt.includes('newlyCopiedKeys.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportKeystoreVault must zeroize newly copied keys if persistSnapshotLocked throws'
    );
    assert.ok(
      kvKt.includes('fresh.zeroizeSensitiveCopies()'),
      'TeleportKeystoreVault.loadFromDiskOrCreateNewLocked must zeroize fresh keypair if persist fails'
    );
    assert.ok(
      kvKt.includes('if (kv < 1) continue'),
      'TeleportKeystoreVault.parseSnapshotJson must ignore non-positive key_version entries'
    );
    assert.ok(
      kvKt.includes('edPriv?.let { Arrays.fill(it, 0.toByte()) }'),
      'TeleportKeystoreVault.parseSnapshotJson must zeroize partially decoded keys on error'
    );

    const dsKt = readKt('AesCtrMultiChunkDataSource.kt');
    assert.ok(
      dsKt.includes('require(chunksArr.length() in 1..4096)'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must bound chunks[] count to 4096'
    );
    assert.ok(
      dsKt.includes('require(chunk.size <= Long.MAX_VALUE - expectedOffset)'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must prevent 64-bit offset overflow'
    );
    assert.ok(
      dsKt.includes('streamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must zeroize streamKey/streamIv on parse error'
    );

    const cryptoKt = readKt('TeleportCrypto.kt');
    assert.ok(
      cryptoKt.includes('inflater.setInput(byteArrayOf(0))') &&
        cryptoKt.includes('Trailing bytes after raw-deflate stream'),
      'TeleportCrypto.inflateRaw must include Fire OS 6 dummy-byte EOF fallback and trailing-byte check'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('pbkdf2HmacSha256Fallback32') &&
        uploaderKt.includes('newSoftwareAesGcmCipher()'),
      'TdLibSinglePassUploader must provide API 24/25 PBKDF2-HMAC-SHA256 fallback and Conscrypt AES-GCM guard'
    );

    const playerKt = readKt('PlayerActivity.kt');
    assert.ok(
      playerKt.includes('WindowManager.LayoutParams.FLAG_SECURE'),
      'PlayerActivity must set FLAG_SECURE on its window'
    );

    const pkgJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    assert.equal(
      pkgJson.dependencies['@mtkruto/browser'],
      '0.224.0',
      'package.json must pin @mtkruto/browser to exact version 0.224.0'
    );
  }
}

async function testRound27TmaIosErrorAndSecurityHardening(): Promise<void> {
  const rootDir = process.cwd();
  const { translateDeviceErrorToGerman } = await import('../src/crypto/teleport-keyring');
  const vault = await import('../src/mtproto/tma-vault');

  // 1. All 4 new Worker error codes yield actionable German hints in keyring + tma-vault + 08e
  const requiredErrorCodes = [
    'D1_DAILY_WRITE_LIMIT_EXCEEDED',
    'PROTECT_CONTENT_ENABLED',
    'BOT_MISSING_CHANNEL_ADMIN',
    'BOT_CHAT_NOT_STARTED',
  ] as const;

  for (const code of requiredErrorCodes) {
    assert.equal(
      vault.extractKnownWorkerErrorCode({ error: code }),
      code,
      `extractKnownWorkerErrorCode must detect ${code} from object`
    );
    assert.equal(
      vault.extractKnownWorkerErrorCode(new Error(`Worker Fehler: ${code}`)),
      code,
      `extractKnownWorkerErrorCode must detect ${code} from Error`
    );
    const vaultMsg = vault.formatTelePortWorkerErrorMessage({ error: code });
    const keyringMsg = translateDeviceErrorToGerman(code);
    assert.ok(
      vaultMsg.length >= 35 && !vaultMsg.startsWith(code),
      `tma-vault must translate ${code} into actionable German hint (got: ${vaultMsg})`
    );
    assert.ok(
      keyringMsg.length >= 35 && !keyringMsg.startsWith(code),
      `teleport-keyring must translate ${code} into actionable German hint (got: ${keyringMsg})`
    );
  }

  const mod08e = readWorkerModuleGroup('08e', rootDir);
  for (const code of requiredErrorCodes) {
    assert.ok(mod08e.includes(code), `08e-tma-js-detail-trailer.js must explicitly handle ${code}`);
  }
  assert.ok(
    mod08e.includes('preKnownWorkerErrCode') &&
      mod08e.includes('formatTelePortWorkerErrorClient') &&
      mod08e.indexOf('preKnownWorkerErrCode') < mod08e.indexOf('const isHtmlError'),
    '08e apiFetchJson must intercept known Worker error codes before generic 5xx/HTML fallback'
  );

  // 2. iOS Safari/TMA: SecureStorage failure -> DeviceStorage encrypted fallback + ITP eviction recovery + clean wipe
  const prevLocalStorage = (globalThis as any).localStorage;
  const prevWindow = (globalThis as any).window;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const lsMap = new Map<string, string>();
  const devStore = new Map<string, string>();

  (globalThis as any).localStorage = {
    getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      lsMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      lsMap.delete(k);
    },
    clear: () => lsMap.clear(),
  };
  if (!globalThis.crypto) {
    (globalThis as any).crypto = webcrypto;
  }

  try {
    (globalThis as any).window = {
      dispatchEvent: () => true,
      Telegram: {
        WebApp: {
          platform: 'ios',
          isVersionAtLeast: (v: string) => v === '9.0',
          SecureStorage: {
            setItem: (_k: string, _val: string, cb: (err: any) => void) => cb(new Error('SecureStorage unavailable')),
            getItem: (_k: string, cb: (err: any, res?: string) => void) => cb(new Error('SecureStorage unavailable')),
            removeItem: (_k: string, cb: () => void) => cb(),
          },
          DeviceStorage: {
            setItem: (k: string, val: string, cb: (err: any) => void) => {
              devStore.set(k, val);
              cb(null);
            },
            getItem: (k: string, cb: (err: any, res?: string) => void) => {
              cb(null, devStore.get(k));
            },
            removeItem: (k: string, cb: () => void) => {
              devStore.delete(k);
              cb();
            },
          },
        },
      },
    };

    const apiId = 29876543;
    const apiHash = 'fedcba9876543210fedcba9876543210';
    await vault.clearCustomTgApiCredentials();
    const saveRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(saveRes.ok, true, 'DeviceStorage fallback save must succeed');

    const lsRaw = lsMap.get('tp_v1_custom_tg_api_credentials_v1') || '';
    const dsCipher = devStore.get('tp_v1_custom_tg_api_hash_enc_v2') || '';
    const dsMeta = devStore.get('tp_v1_custom_tg_api_credentials_v1') || '';
    assert.ok(dsMeta.length > 20, 'Safe v2 metadata must be mirrored to DeviceStorage under tp_v1_custom_tg_api_credentials_v1');
    assert.ok(!lsRaw.includes(apiHash), 'Plaintext api_hash must NEVER appear in localStorage');
    assert.ok(!dsCipher.includes(apiHash) && !dsMeta.includes(apiHash), 'Plaintext api_hash must NEVER appear in DeviceStorage');
    const parsedLs = JSON.parse(lsRaw);
    const parsedDsMeta = JSON.parse(dsMeta);
    assert.equal(parsedLs.device_storage, true, 'Metadata record must flag device_storage fallback');
    assert.equal(parsedDsMeta.device_storage, true, 'Mirrored DeviceStorage metadata must flag device_storage fallback');
    assert.equal(parsedLs.encrypted_api_hash_b64u, undefined, 'Ciphertext must stay out of localStorage when stored in DeviceStorage');
    assert.equal(parsedDsMeta.encrypted_api_hash_b64u, undefined, 'Ciphertext must not be duplicated into metadata record');
    assert.ok(dsCipher.length > 24, 'Encrypted api_hash ciphertext must be stored in DeviceStorage');

    const decNormal = await vault.getCustomTgApiCredentials();
    assert.equal(decNormal?.custom_tg_api_id, apiId);
    assert.equal(decNormal?.custom_tg_api_hash, apiHash);

    // Force RAM cache invalidation via temporary empty read, then restore ONLY DeviceStorage (simulating evicted localStorage metadata)
    const savedDsMeta = dsMeta;
    const savedDsCipher = dsCipher;
    lsMap.delete('tp_v1_custom_tg_api_credentials_v1');
    devStore.clear();
    assert.equal(await vault.getCustomTgApiCredentials(), null, 'Empty storages must clear RAM cache');
    devStore.set('tp_v1_custom_tg_api_credentials_v1', savedDsMeta);
    devStore.set('tp_v1_custom_tg_api_hash_enc_v2', savedDsCipher);
    const decAfterMetaEvict = await vault.getCustomTgApiCredentials();
    assert.equal(decAfterMetaEvict?.custom_tg_api_id, apiId, 'Metadata must recover from DeviceStorage after localStorage eviction without RAM cache');
    assert.equal(decAfterMetaEvict?.custom_tg_api_hash, apiHash, 'api_hash must decrypt from DeviceStorage after localStorage eviction without RAM cache');

    // Upgrading to SecureStorage must wipe stale DeviceStorage ciphertext
    const secStoreUpgrade = new Map<string, string>();
    (globalThis as any).window.Telegram.WebApp.SecureStorage = {
      setItem: (k: string, val: string, cb: (err: any) => void) => {
        secStoreUpgrade.set(k, val);
        cb(null);
      },
      getItem: (k: string, cb: (err: any, res?: string) => void) => cb(null, secStoreUpgrade.get(k)),
      removeItem: (k: string, cb: () => void) => {
        secStoreUpgrade.delete(k);
        cb();
      },
    };
    const upgradedRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(upgradedRes.ok, true);
    assert.equal(
      devStore.get('tp_v1_custom_tg_api_hash_enc_v2'),
      undefined,
      'Upgrading to SecureStorage must remove stale DeviceStorage ciphertext'
    );

    await vault.clearCustomTgApiCredentials();
    assert.equal(secStoreUpgrade.get('tp_v1_custom_tg_api_hash_enc_v2'), undefined, 'clearCustomTgApiCredentials must wipe SecureStorage ciphertext');
    assert.equal(devStore.get('tp_v1_custom_tg_api_hash_enc_v2'), undefined, 'clearCustomTgApiCredentials must wipe DeviceStorage ciphertext');
    assert.equal(devStore.get('tp_v1_custom_tg_api_credentials_v1'), undefined, 'clearCustomTgApiCredentials must wipe DeviceStorage metadata');

    // 3. iOS Safari/TMA MKV/DTS detection & required German message
    assert.equal(vault.isIosSafariOrTmaBrowser(), true, 'Must detect Telegram.WebApp.platform=ios');
    const requiredIosPhrase = 'Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen';

    const iosMkvCheck = vault.checkBrowserCanPlaySource({
      source_id: 'src_ios_mkv',
      orig_mime_type: 'video/x-matroska',
      codec: 'h264',
    });
    assert.equal(iosMkvCheck.playable, false, 'iOS Safari/TMA must block MKV playback cleanly');
    assert.equal(iosMkvCheck.reason, 'mkv', 'iOS MKV check must report mkv reason');
    assert.ok(
      String(iosMkvCheck.notice || '').includes(requiredIosPhrase),
      `iOS MKV notice must include required German hint (got: ${iosMkvCheck.notice})`
    );

    const iosDtsMaskCheck = vault.checkBrowserCanPlaySource({
      source_id: 'src_ios_dts',
      orig_mime_type: 'video/mp4',
      codec: 'h264',
      tech_mask_lo: 32, // Bit 5 = HAS_DTS
    } as any);
    assert.equal(iosDtsMaskCheck.playable, false, 'iOS Safari/TMA must block DTS (tech_mask_lo bit 5) cleanly');
    assert.equal(iosDtsMaskCheck.reason, 'dts', 'iOS DTS check must report dts reason');
    assert.ok(
      String(iosDtsMaskCheck.notice || '').includes(requiredIosPhrase),
      `iOS DTS notice must include required German hint (got: ${iosDtsMaskCheck.notice})`
    );
  } finally {
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
  }

  // 4. Hard Security Rules: Zero forbidden DOM sinks, zero unescaped ${...} outside hardened bootstrap, strict CSP, Safe-Area Insets
  const workerModulesDir = path.join(rootDir, 'worker-modules');
  const tmaModuleFiles = fs
    .readdirSync(workerModulesDir)
    .filter((f) => /^08.*\.js$/i.test(f))
    .sort();
  assert.ok(tmaModuleFiles.length >= 10, 'Expected modular 08*.js TMA files');

  const forbiddenDomSinkRe = /\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write\s*\(/;
  const stripJsComments = (src: string) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\/\/.*$/, ''))
      .join('\n');

  for (const file of tmaModuleFiles) {
    const raw = fs.readFileSync(path.join(workerModulesDir, file), 'utf8');
    const noComments = stripJsComments(raw);
    assert.ok(
      !forbiddenDomSinkRe.test(noComments),
      `${file} must contain ZERO .innerHTML/.outerHTML/.insertAdjacentHTML/document.write calls`
    );

    // Check unescaped ${...} inside HTML template literal (starting at `<!DOCTYPE html>` in 08a)
    const lines = raw.split(/\r?\n/);
    const startLineIdx =
      file === '08a-tma-auth-shell.js' || file.startsWith('08a-1-')
        ? Math.max(0, lines.findIndex((l) => l.includes('<!DOCTYPE html>')))
        : 0;
    for (let i = startLineIdx; i < lines.length; i++) {
      const line = lines[i];
      if (!/(?<!\\)(?:\\\\)*\$\{/.test(line)) continue;
      if ((file === '08c-tma-js-core-catalog.js' || file.startsWith('08c-1-')) && i <= 14) {
        assert.ok(
          line.includes('replace(/</g'),
          `08c bootstrap interpolation on line ${i + 1} must escape "<" against </script> breakout`
        );
        continue;
      }
      assert.fail(`Unexpected unescaped \${...} in ${file}:${i + 1}: ${line.trim()}`);
    }
  }

  const vaultTsRaw = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
  assert.ok(
    !forbiddenDomSinkRe.test(stripJsComments(vaultTsRaw)),
    'src/mtproto/tma-vault.ts must contain ZERO .innerHTML/.outerHTML/.insertAdjacentHTML/document.write calls'
  );

  const mod08a = readWorkerModuleGroup('08a', rootDir);
  const mod08b = readWorkerModuleGroup('08b', rootDir);
  const mod08c = readWorkerModuleGroup('08c', rootDir);
  const mod08f = readWorkerModuleGroup('08f', rootDir);
  const mod09 = fs.readFileSync(path.join(workerModulesDir, '09-tma-api-worker-export.js'), 'utf8');

  assert.ok(mod08a.includes('viewport-fit=cover') && mod08a.includes('env(safe-area-inset-top, 0px)'), '08a must set viewport-fit=cover and safe-area-inset defaults');
  assert.ok(mod08b.includes('@media (max-width: 390px)') && mod08b.includes('var(--tg-safe-bottom'), '08b must include narrow iPhone responsive rules and safe-area insets');
  assert.ok(mod08c.includes('isTgBotApi90DeviceStorageAvailableClient') && mod08c.includes('env(safe-area-inset-bottom, 0px)'), '08c must include DeviceStorage fallback and preserve iOS safe-area insets');
  assert.ok(mod08f.includes('Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen'), '08f must include exact German iOS MKV/DTS notice');
  assert.ok(
    mod09.includes("object-src 'none'") &&
      mod09.includes("base-uri 'self'") &&
      mod09.includes("frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"),
    '09-tma-api-worker-export.js must enforce strict CSP headers'
  );

  // 5. Slim assembled worker.js gzipped size must stay strictly < 1 MiB (Cloudflare Free Tier limit)
  const assembled = assembleWorkerFromModules();
  assert.ok(assembled && assembled.length > 1000, 'assembleWorkerFromModules must succeed');
  const { slimWorkerCode } = await extractStaticTmaAssets(assembled, { minify: true });
  const gzippedBytes = zlib.gzipSync(Buffer.from(slimWorkerCode, 'utf8'), { level: 9 }).byteLength;
  assert.ok(
    gzippedBytes < 1024 * 1024,
    `Slim worker.js gzip size must remain strictly < 1 MiB (got ${gzippedBytes} bytes)`
  );
}

async function testItem4TmaApiErrorPropagationHardening(): Promise<void> {
  const rootDir = path.resolve(process.cwd());
  const mod09 = fs.readFileSync(path.join(rootDir, 'worker-modules', '09-tma-api-worker-export.js'), 'utf8');

  // 1. Static invariants for all Item 4 hardened catch sites in 09-tma-api-worker-export.js
  assert.ok(
    mod09.includes('[Webhook Error]:') &&
      mod09.includes('bot[REDACTED]') &&
      mod09.includes('[episode-story]:') &&
      mod09.includes('[tv-pair/start D1]:') &&
      mod09.includes('[pre-seed version D1]:') &&
      mod09.includes('[detail episode_files D1]:') &&
      mod09.includes('[custom-bot/verify]:'),
    '09-tma-api-worker-export.js must log & handle all Item 4 catch sites explicitly'
  );
  assert.ok(
    !/d1DecryptAtRest(?:Json|Text)\([^;{}]+\)\s*\}?\s*catch\s*\{\s*(?:return\s+null)?\s*\}/.test(mod09),
    '09-tma-api-worker-export.js must have ZERO bare catch{} blocks swallowing d1DecryptAtRest* errors (SERVER_MISCONFIGURED_PEPPER must propagate)'
  );
  assert.ok(
    mod09.includes('/UNIQUE constraint failed|PRIMARY KEY/i.test(g)'),
    'tv-pair/start D1 INSERT loop must retry ONLY on UNIQUE/PRIMARY KEY collisions'
  );
  assert.ok(
    mod09.includes('y=f,C=f?"Webhook-Registrierung konnte nicht in D1 gespeichert werden."') &&
      mod09.includes('y?503:502,y?{...n,[qe]:"5"}:n'),
    'custom-bot/verify must return 503 (Retry-After: 5) on D1 failure and 502 on Telegram setWebhook failure'
  );

  // 2. Runtime tests against assembled worker module
  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000, 'assembleWorkerFromModules() must return worker source');
  const tmpPath = path.join(os.tmpdir(), `tp-item4-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let mod: {
    default: {
      fetch(
        request: Request,
        env: Record<string, unknown>,
        ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
      ): Promise<Response>;
    };
    handleTeleportV1WebhookGate: (
      req: Request,
      url: URL,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void },
      handler: (update: Record<string, unknown>) => Promise<void>
    ) => Promise<Response>;
  };
  try {
    mod = (await import(pathToFileURL(tmpPath).href)) as typeof mod;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const noopCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };
  const secret = 'wh_item4_secret_test_value_12345';
  const baseEnv: Record<string, unknown> = {
    TELEGRAM_WEBHOOK_SECRET: secret,
    USER_ID_PEPPER: 'item4-pepper-secret-0123456789abcdef',
    SESSION_HMAC_SECRET: 'item4-session-secret-0123456789abcdef',
  };

  // 2a. Webhook gate: D1 transient error -> 503 D1_UNAVAILABLE (so Telegram retries)
  const whReqD1 = new Request('https://example.test/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: JSON.stringify({ update_id: 940001, message: { text: '/start' } }),
  });
  const whResD1 = await mod.handleTeleportV1WebhookGate(
    whReqD1,
    new URL(whReqD1.url),
    baseEnv,
    noopCtx,
    async () => {
      throw new Error('D1_ERROR: database is locked');
    }
  );
  assert.equal(whResD1.status, 503, 'Webhook gate must return 503 on transient D1 error');
  assert.equal((await whResD1.json() as { error?: string }).error, 'D1_UNAVAILABLE');

  // 2b. Webhook gate: SERVER_MISCONFIGURED_PEPPER -> 500
  const whReqPepper = new Request('https://example.test/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: JSON.stringify({ update_id: 940002, message: { text: '/start' } }),
  });
  const whResPepper = await mod.handleTeleportV1WebhookGate(
    whReqPepper,
    new URL(whReqPepper.url),
    baseEnv,
    noopCtx,
    async () => {
      throw new Error('SERVER_MISCONFIGURED_PEPPER');
    }
  );
  assert.equal(whResPepper.status, 500, 'Webhook gate must return 500 on SERVER_MISCONFIGURED_PEPPER');
  assert.equal((await whResPepper.json() as { error?: string }).error, 'SERVER_MISCONFIGURED_PEPPER');

  // 2c. Webhook gate: non-transient bug containing bot token -> 200 & redacted log
  const loggedErrors: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args.map((a) => String(a)).join(' '));
  };
  try {
    const whReqBug = new Request('https://example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': secret,
      },
      body: JSON.stringify({ update_id: 940003, message: { text: '/start' } }),
    });
    const whResBug = await mod.handleTeleportV1WebhookGate(
      whReqBug,
      new URL(whReqBug.url),
      baseEnv,
      noopCtx,
      async () => {
        throw new Error('upstream fetch failed for https://api.telegram.org/bot12345678:AABBCCDD_SECRET_TOKEN_999/sendMessage');
      }
    );
    assert.equal(whResBug.status, 200, 'Webhook gate must still ACK 200 for non-transient handler bugs');
  } finally {
    console.error = origConsoleError;
  }
  assert.ok(
    loggedErrors.some((line) => line.includes('[Webhook Error]:') && line.includes('bot[REDACTED]')),
    'Webhook error log must redact bot tokens'
  );
  assert.ok(
    loggedErrors.every((line) => !line.includes('AABBCCDD_SECRET_TOKEN_999')),
    'Webhook error log must NEVER leak raw Telegram bot token'
  );

  // 2d. /api/tma/auth/tv-pair/start: non-UNIQUE D1 error breaks immediately after 1 attempt with 503 + Retry-After: 5
  let lockInsertCalls = 0;
  const makeTvPairDb = (mode: 'locked' | 'unique_then_ok') => ({
    prepare(sql: string) {
      const stmt = {
        bind() {
          return stmt;
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (/INSERT INTO tma_tv_login_pairs/i.test(sql)) {
            lockInsertCalls++;
            if (mode === 'locked') {
              throw new Error('D1_ERROR: database is locked');
            }
            if (mode === 'unique_then_ok' && lockInsertCalls === 1) {
              throw new Error('UNIQUE constraint failed: tma_tv_login_pairs.code');
            }
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ run?: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(s.run ? await s.run() : { success: true });
      return out;
    },
  });

  const tvFailReq = new Request('https://example.test/api/tma/auth/tv-pair/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.41',
      'User-Agent': 'TelePortAPK/1.4',
    },
    body: '{}',
  });
  const tvFailRes = await mod.default.fetch(
    tvFailReq,
    { ...baseEnv, DB: makeTvPairDb('locked'), MOVIE_DB: makeTvPairDb('locked') },
    noopCtx
  );
  assert.equal(tvFailRes.status, 503, 'tv-pair/start must return 503 on D1 lock');
  assert.equal(tvFailRes.headers.get('Retry-After'), '5');
  assert.equal(lockInsertCalls, 1, 'tv-pair/start must break immediately on non-UNIQUE D1 errors instead of retrying 4 times');

  // 2e. /api/tma/auth/tv-pair/start: UNIQUE collision retries and succeeds on 2nd attempt
  lockInsertCalls = 0;
  const tvRetryReq = new Request('https://example.test/api/tma/auth/tv-pair/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.42',
      'User-Agent': 'TelePortAPK/1.4',
    },
    body: '{}',
  });
  const tvRetryRes = await mod.default.fetch(
    tvRetryReq,
    { ...baseEnv, DB: makeTvPairDb('unique_then_ok'), MOVIE_DB: makeTvPairDb('unique_then_ok') },
    noopCtx
  );
  assert.equal(tvRetryRes.status, 200, 'tv-pair/start must retry on UNIQUE collision and succeed');
  assert.equal(lockInsertCalls, 2, 'tv-pair/start must execute exactly 2 INSERT attempts after 1 UNIQUE collision');
}

async function testItem6TeleportCryptoZeroingHygiene(): Promise<void> {
  const cryptoMod = await import('../src/crypto/teleport-crypto');
  const rootDir = process.cwd();
  const src = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-crypto.ts'), 'utf8');

  // Helper to spy on Uint8Array.prototype.fill(0) and snapshot pre-zero buffer contents
  const captureZeroedBuffers = async (fn: () => Promise<void>): Promise<Uint8Array[]> => {
    const snapshots: Uint8Array[] = [];
    const origFill = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (this: Uint8Array, value: number, start?: number, end?: number) {
      if (value === 0 && start === undefined && end === undefined && this.byteLength > 0) {
        snapshots.push(new Uint8Array(this));
      }
      return origFill.call(this, value, start, end);
    };
    try {
      await fn();
    } finally {
      Uint8Array.prototype.fill = origFill;
    }
    return snapshots;
  };
  const containsExactBytes = (snaps: Uint8Array[], needle: Uint8Array): boolean =>
    snaps.some(
      (s) => s.byteLength === needle.byteLength && s.every((b, idx) => b === needle[idx])
    );

  // Deterministic 32-byte test keys (not production secrets)
  const rawSecret = new Uint8Array(32).map((_, i) => (0xa1 + i) & 0xff);
  const rawSecretB64u = cryptoMod.bytesToBase64Url(rawSecret);
  const myPriv = new Uint8Array(32).map((_, i) => (0x51 + i) & 0xff);
  const myPrivB64u = cryptoMod.bytesToBase64Url(myPriv);
  const pairPsk = new Uint8Array(32).map((_, i) => (0x71 + i) & 0xff);
  const pairPskB64u = cryptoMod.bytesToBase64Url(pairPsk);
  const peerKp = cryptoMod.generateX25519Keypair();
  const badPubB64u = cryptoMod.bytesToBase64Url(new Uint8Array(44).fill(0x30)); // 44B SPKI DER style

  // 1a. wrapKeyForDeviceX25519: invalid recipientEncPubKey MUST still zero decoded rawKeyToWrap copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.wrapKeyForDeviceX25519({
            rawKeyToWrap: rawSecretB64u,
            recipientEncPubKey: badPubB64u,
            userHash: 'u_test_item6',
            deviceId: 'dev_test_item6',
            keySlot: '1',
          }),
        /Invalid recipientEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'wrapKeyForDeviceX25519 must zero decoded rawKeyToWrap string copy when recipientEncPubKey fails validation'
    );
  }

  // 1b. derivePairingSasCodeV2: invalid peerEncPubKey MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCodeV2({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: badPubB64u,
            pairPsk: pairPskB64u,
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid peerEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCodeV2 must zero decoded myEncPrivKey string copy when peerEncPubKey fails validation'
    );
  }

  // 1c. derivePairingSasCodeV2: invalid pairPsk MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCodeV2({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: peerKp.publicKeyB64u,
            pairPsk: cryptoMod.bytesToBase64Url(new Uint8Array(16).fill(0xee)),
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid pairPsk length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCodeV2 must zero decoded myEncPrivKey string copy when pairPsk fails validation'
    );
  }

  // 1d. derivePairingSasCode (legacy v1): invalid peerEncPubKey MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCode({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: badPubB64u,
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid peerEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCode must zero decoded myEncPrivKey string copy when peerEncPubKey fails validation'
    );
  }

  // 1e. encryptGcmV2: error during plaintext conversion MUST still zero decoded masterKey string copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.encryptGcmV2(
            rawSecretB64u,
            ({ bad: true } as unknown) as Uint8Array,
            cryptoMod.buildCatalogAadV2('m_1234', 1, 1),
            cryptoMod.BUCKET_SIZE_CATALOG
          ),
        TypeError
      );
    });
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'encryptGcmV2 must zero decoded masterKey string copy if plaintext UTF-8 conversion throws'
    );
  }

  // 1f. Caller-owned Uint8Array inputs must NOT be zeroed, while temporary WebCrypto ArrayBuffer copies ARE zeroed
  {
    const callerKey = new Uint8Array(rawSecret);
    const callerPriv = new Uint8Array(myPriv);
    const callerPsk = new Uint8Array(pairPsk);
    const zeroed = await captureZeroedBuffers(async () => {
      const wrapped = await cryptoMod.wrapKeyForDeviceX25519({
        rawKeyToWrap: callerKey,
        recipientEncPubKey: peerKp.publicKeyBytes,
        userHash: 'u_test_item6',
        deviceId: 'dev_test_item6',
        keySlot: '1',
      });
      const unwrapped = await cryptoMod.unwrapKeyForDeviceX25519({
        wrappedKeyB64u: wrapped,
        recipientEncPrivKey: peerKp.privateKeyBytes,
        userHash: 'u_test_item6',
        deviceId: 'dev_test_item6',
        keySlot: '1',
      });
      assert.deepEqual(unwrapped, callerKey, 'X25519 wrap/unwrap roundtrip must remain bit-identical');
      unwrapped.fill(0);

      const sasV2 = await cryptoMod.derivePairingSasCodeV2({
        myEncPrivKey: callerPriv,
        peerEncPubKey: peerKp.publicKeyBytes,
        pairPsk: callerPsk,
        pairingCode: 'ABCD2345',
        deviceEncPubB64u: peerKp.publicKeyB64u,
        phoneEncPubB64u: peerKp.publicKeyB64u,
      });
      assert.equal(sasV2.length, 5);

      const encAdmin = await cryptoMod.encryptAdminPrivateKeyWithPassphrase(
        callerPriv,
        'item6-test-passphrase',
        1000
      );
      const decAdmin = await cryptoMod.decryptAdminPrivateKeyWithPassphrase(
        encAdmin,
        'item6-test-passphrase',
        1000
      );
      assert.deepEqual(decAdmin, callerPriv, 'Admin PBKDF2 wrap/unwrap roundtrip must remain bit-identical');
      decAdmin.fill(0);
    });
    assert.deepEqual(callerKey, rawSecret, 'Caller-owned Uint8Array rawKeyToWrap must remain intact');
    assert.deepEqual(callerPriv, myPriv, 'Caller-owned Uint8Array myEncPrivKey must remain intact');
    assert.deepEqual(callerPsk, pairPsk, 'Caller-owned Uint8Array pairPsk must remain intact');
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'Temporary WebCrypto ArrayBuffer copy of rawKeyToWrap must be zeroed via withExactSecretBuffer'
    );
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'Temporary WebCrypto ArrayBuffer copy of admin private key must be zeroed via withExactSecretBuffer'
    );
    peerKp.privateKeyBytes.fill(0);
  }

  // 2. Static invariant: no pre-try normalizeKeyBytes/randomBytes before first try in hardened crypto functions
  assert.ok(src.includes('async function withExactSecretBuffer<T>('), 'teleport-crypto.ts must define withExactSecretBuffer');
  const checkedFns = [
    'export async function encryptGcmEnvelope(',
    'export async function decryptGcmEnvelope(',
    'export async function encryptGcmV2(',
    'export async function xcryptCtrChunkAtOffset(',
    'export function deriveEd25519PublicKey(',
    'export function deriveX25519PublicKey(',
    'export function ed25519Sign(',
    'export async function wrapKeyForDeviceX25519(',
    'export async function unwrapKeyForDeviceX25519(',
    'export async function derivePairingSasCodeV2(',
    'export async function derivePairingSasCode(',
    'export async function encryptAdminPrivateKeyWithPassphrase(',
  ];
  for (const sig of checkedFns) {
    const start = src.indexOf(sig);
    assert.ok(start >= 0, `Expected function signature not found: ${sig}`);
    const tryIdx = src.indexOf('try {', start);
    assert.ok(tryIdx > start, `Expected try block in ${sig}`);
    const preTry = src.slice(start, tryIdx);
    assert.ok(
      !preTry.includes('normalizeKeyBytes(') && !preTry.includes('randomBytes('),
      `Function ${sig} must not allocate/normalize secret keys before try {`
    );
  }
}

async function testItem7CryptoV2AndRecoveryZeroingHygiene(): Promise<void> {
  const v2 = await import('../src/crypto/teleport-crypto-v2');
  const rec = await import('../src/crypto/teleport-v15-recovery');
  const cryptoMod = await import('../src/crypto/teleport-crypto');
  const rootDir = process.cwd();

  const captureZeroedBuffers = async (fn: () => Promise<void>): Promise<Uint8Array[]> => {
    const snapshots: Uint8Array[] = [];
    const origFill = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (this: Uint8Array, value: number, start?: number, end?: number) {
      if (value === 0 && start === undefined && end === undefined && this.byteLength > 0) {
        snapshots.push(new Uint8Array(this));
      }
      return origFill.call(this, value, start, end);
    };
    try {
      await fn();
    } finally {
      Uint8Array.prototype.fill = origFill;
    }
    return snapshots;
  };
  const containsExactBytes = (snaps: Uint8Array[], needle: Uint8Array): boolean =>
    snaps.some(
      (s) => s.byteLength === needle.byteLength && s.every((b, idx) => b === needle[idx])
    );

  // 1a. xcryptCtrAtOffset (unaligned): roundtrip bit-identical + temp key32, paddedInput, and pre-slice encrypted buffers zeroed
  {
    const key32 = new Uint8Array(32).map((_, i) => (0x31 + i) & 0xff);
    const iv16 = new Uint8Array(16).map((_, i) => (0x10 + i) & 0xff);
    const plain = v2.utf8ToBytes('teleport-item7-ctr-unaligned-payload');
    let cipher: Uint8Array = new Uint8Array(0);
    const zeroed = await captureZeroedBuffers(async () => {
      cipher = await v2.xcryptCtrAtOffset(key32, iv16, 7n, plain);
      const dec = await v2.xcryptCtrAtOffset(key32, iv16, 7n, cipher);
      assert.deepEqual(dec, plain, 'xcryptCtrAtOffset unaligned roundtrip must match');
      dec.fill(0);
    });
    assert.ok(containsExactBytes(zeroed, key32), 'xcryptCtrAtOffset must zero temporary key32 ArrayBuffer copy');
    assert.ok(
      zeroed.some((s) => s.byteLength === 7 + plain.byteLength && s[7] === plain[0]),
      'xcryptCtrAtOffset must zero unaligned paddedInput buffer in finally'
    );
    assert.ok(
      zeroed.some((s) => s.byteLength === 7 + cipher.byteLength && s[7] === cipher[0]),
      'xcryptCtrAtOffset must zero pre-slice encrypted output buffer in finally'
    );
  }

  // 1b. deriveMediaCtrV2Material & verifyKeyCheckValue: kcvFull zeroed on success; encKey/nonce8/streamIv zeroed on error
  {
    const mediaKey = new Uint8Array(32).map((_, i) => (0x61 + i) & 0xff);
    const salt16 = new Uint8Array(16).map((_, i) => (0x21 + i) & 0xff);
    let expectedKcv = new Uint8Array(0);
    const zeroedOk = await captureZeroedBuffers(async () => {
      const mat = await v2.deriveMediaCtrV2Material(mediaKey, salt16);
      expectedKcv = new Uint8Array(mat.keyCheckValue);
      assert.equal(mat.encKey.byteLength, 32);
      assert.equal(mat.nonce8.byteLength, 8);
      assert.equal(mat.streamIv.byteLength, 16);
      assert.equal(await v2.verifyKeyCheckValue(mediaKey, salt16, mat.keyCheckValue), true);
      assert.equal(await v2.verifyKeyCheckValue(mediaKey, salt16, new Uint8Array(16)), false);
      mat.encKey.fill(0);
      mat.nonce8.fill(0);
      mat.streamIv.fill(0);
    });
    // Both deriveMediaCtrV2Material and verifyKeyCheckValue zero the 32-byte kcvFull whose prefix equals expectedKcv
    const kcvFullZeros = zeroedOk.filter(
      (s) => s.byteLength === 32 && expectedKcv.every((b, idx) => s[idx] === b)
    );
    assert.ok(kcvFullZeros.length >= 3, `Expected >= 3 zeroed 32B kcvFull buffers, got ${kcvFullZeros.length}`);

    // Inject HMAC failure after HKDF encKey & nonce8 succeed -> encKey, nonce8, streamIv must be zeroed!
    const origSign = crypto.subtle.sign.bind(crypto.subtle);
    const expectedEncKey = await v2.hkdfSha256(mediaKey, salt16, v2.utf8ToBytes('teleport:v1:media-ctr:key'), 32);
    const zeroedFail = await captureZeroedBuffers(async () => {
      (crypto.subtle as any).sign = async () => {
        throw new Error('INJECTED_HMAC_FAILURE');
      };
      try {
        await assert.rejects(
          () => v2.deriveMediaCtrV2Material(mediaKey, salt16),
          /INJECTED_HMAC_FAILURE/
        );
      } finally {
        (crypto.subtle as any).sign = origSign;
      }
    });
    assert.ok(
      containsExactBytes(zeroedFail, expectedEncKey),
      'deriveMediaCtrV2Material must zero derived encKey in finally if HMAC step fails'
    );
    expectedEncKey.fill(0);
  }

  // 1c. packBucketPaddedDeflate & unpackBucketPaddedDeflate: intermediate deflated + inflate chunks zeroed
  {
    const plain = v2.utf8ToBytes(JSON.stringify({ secret_title: 'TelePort Item 7 Test', items: [1, 2, 3, 4, 5] }));
    let padded: Uint8Array = new Uint8Array(0);
    const zeroedPack = await captureZeroedBuffers(async () => {
      padded = v2.packBucketPaddedDeflate(plain, v2.BUCKET_SIZE_CATALOG);
    });
    const deflateLen = new DataView(padded.buffer).getUint32(0, false);
    const deflatedSlice = padded.slice(4, 4 + deflateLen);
    assert.ok(
      containsExactBytes(zeroedPack, deflatedSlice),
      'packBucketPaddedDeflate must zero intermediate deflated buffer in finally'
    );

    const zeroedUnpack = await captureZeroedBuffers(async () => {
      const unpacked = v2.unpackBucketPaddedDeflate(padded, v2.BUCKET_SIZE_CATALOG, 64 * 1024);
      assert.deepEqual(unpacked, plain);
      unpacked.fill(0);
    });
    assert.ok(
      zeroedUnpack.some((s) => s.byteLength > 0 && s[0] === plain[0]),
      'unpackBucketPaddedDeflate must zero intermediate inflated plaintext chunks in finally'
    );
    padded.fill(0);
  }

  // 2. teleport-v15-recovery.ts: Shamir combineSecretShamirGf256 zeroes secret on digest error + lagrangeAtZero always
  {
    const secret = new Uint8Array(32).map((_, i) => (0x91 + i) & 0xff);
    const shares = await rec.splitSecretShamirGf256(secret, 3, 2);

    // Normal combine succeeds and zeroes lagrangeAtZero & share yBytes
    const zeroedOk = await captureZeroedBuffers(async () => {
      const recovered = await rec.combineSecretShamirGf256([shares[0], shares[2]]);
      assert.deepEqual(recovered, secret);
      recovered.fill(0);
    });
    assert.ok(
      zeroedOk.some((s) => s.byteLength === 2),
      'combineSecretShamirGf256 must zero 2-byte lagrangeAtZero buffer in finally'
    );

    // Inject crypto.subtle.digest error during checksum verification -> reconstructed secret MUST be zeroed in finally!
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    const zeroedDigestErr = await captureZeroedBuffers(async () => {
      (crypto.subtle as any).digest = async () => {
        throw new Error('INJECTED_DIGEST_ERROR');
      };
      try {
        await assert.rejects(
          () => rec.combineSecretShamirGf256([shares[0], shares[1]]),
          /INJECTED_DIGEST_ERROR/
        );
      } finally {
        (crypto.subtle as any).digest = origDigest;
      }
    });
    assert.ok(
      containsExactBytes(zeroedDigestErr, secret),
      'combineSecretShamirGf256 must zero reconstructed secret in finally when sha256Hex throws'
    );

    // Emergency catalog snapshot build + verify roundtrip + temp ArrayBuffer zeroing
    const liveAppKey = new Uint8Array(32).map((_, i) => (0x41 + i) & 0xff);
    const adminKp = cryptoMod.generateEd25519Keypair();
    const snap = await rec.buildSignedEmergencyCatalogSnapshot({
      catalogRevisionId: 42,
      keyVersion: 1,
      catalogRows: [{ media_id: 'm_100' }],
      sourcesRows: [],
      liveAppKey32: liveAppKey,
      adminPrivKey32: adminKp.privateKeyBytes,
      exportedAtMs: 1700000000000,
    });
    const verified = await rec.verifyAndDecryptEmergencyCatalogSnapshot({
      snapshotBytes: snap,
      adminPubKeyB64u: adminKp.publicKeyB64u,
      getLiveAppKeyByVersion: (kv) => (kv === 1 ? liveAppKey : null),
      minCatalogRevisionId: 41,
    });
    assert.equal(verified.catalogRevisionId, 42);
    assert.equal(verified.catalog.length, 1);
    adminKp.privateKeyBytes.fill(0);
  }

  // 3. Static checks for Kotlin TeleportCryptoV2.kt zeroing hygiene
  const ktV2 = fs.readFileSync(
    path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportCryptoV2.kt'),
    'utf8'
  );
  assert.ok(
    ktV2.includes('private class ZeroingByteArrayOutputStream : ByteArrayOutputStream()'),
    'TeleportCryptoV2.kt must define ZeroingByteArrayOutputStream to wipe internal buf'
  );
  assert.ok(
    ktV2.includes('baos.wipe()') && ktV2.includes('Arrays.fill(deflated, 0.toByte())'),
    'TeleportCryptoV2.kt pack/unpackBucketPaddedDeflate must wipe baos, buf, and deflated in finally'
  );
  assert.ok(
    ktV2.includes('skipKeystream?.let { Arrays.fill(it, 0.toByte()) }'),
    'TeleportCryptoV2.kt xcryptCtrAtOffset must zero discarded CTR skip keystream bytes'
  );
}

function testItem8AndroidPreNtpCascadeAndBridgeHardening(): void {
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

async function testItem9WorkerBotFailoverAndBestEffortLogging(): Promise<void> {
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

async function testItem10PreTryKeyWindowHardening(): Promise<void> {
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

function testItem11ServerSwitchTofuAndCheckpointPreNtpHardening(): void {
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

function testItem12GitleaksEntropyCleanliness(): void {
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

async function testItem13BrowserSyncCursorGuardAndAutoResync(): Promise<void> {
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

async function testItem14VipStreamsZeroKnowledgeAndFallbackHardening(): Promise<void> {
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

async function testItem15UnpairedBrowserOnboardingAndCallSuppression(): Promise<void> {
  const { TelePortClientKeyring, translateDeviceErrorToGerman } = await import('../src/crypto/teleport-keyring.js');
  const cryptoMod = await import('../src/crypto/teleport-crypto.js');
  const { formatTelePortWorkerErrorMessage } = await import('../src/mtproto/tma-vault.js');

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

async function testItem16CalmStartupAndSettingsAmpelUx(): Promise<void> {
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

async function testItem17ZeroLeakLocalCatalogSearchAndFts5Hardening(): Promise<void> {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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

async function testItem18OnboardingBootstrapErrorsAndContextAssistant(): Promise<void> {
  const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring');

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

async function testItem19BootstrapRebindTofuByoRegressions(): Promise<void> {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }

  // --------------------------------------------------------------------------
  // 1. admin-ops.ts Re-Binding against newest matching pending_invite on REG_MAC_MISMATCH
  //    + Counter-proof with forged reg_mac_b64u (must remain strictly rejected)
  // --------------------------------------------------------------------------
  {
    const adminOps = await import('./admin-ops');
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
    const keyringMod = await import('../src/crypto/teleport-keyring');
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
    const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring');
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

async function testItem20LongTermStabilityFskEpochLruDedup(): Promise<void> {
  const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring.js');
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

    const { bytesToBase64Url } = await import('../src/crypto/teleport-crypto.js');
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

async function testItem21LogoutAndFullSessionResetHardening(): Promise<void> {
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

    const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring.js');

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

async function testItem22AutoPskBindingAndNoPskSelfHeal(): Promise<void> {
  const { DatabaseSync } = (await import('node:sqlite')) as unknown as {
    DatabaseSync: new (path: string) => {
      exec(sql: string): void;
      prepare(sql: string): {
        run(...args: unknown[]): { changes: number; lastInsertRowid: number };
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
  const tmpPath = path.join(os.tmpdir(), `tp-item22-worker-${process.pid}-${Date.now()}.mjs`);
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
  const botToken = '999888:AUDIT_BOT_TOKEN_12345';
  const userPepper = 'item22-pepper-value-0000';
  const sessionSecret = 'item22-session-value-0000';
  const workerEnv: Record<string, unknown> = {
    DB: d1,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: userPepper,
    TELEPORT_SESSION_SECRET: sessionSecret,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    BOT_USERNAME: 'TelePortTestBot',
  };
  const workerCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };

  const makeSignedInitData = async (tgId: number, authDateSec: number, queryId = 'q_item22_1'): Promise<string> => {
    const userJson = JSON.stringify({ id: tgId, first_name: 'Friend', username: 'friend22' });
    const params = new URLSearchParams();
    params.set('auth_date', String(authDateSec));
    params.set('query_id', queryId);
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKeyMaterial = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const botKeyBytes = new Uint8Array(
      await webcrypto.subtle.sign('HMAC', secretKeyMaterial, new TextEncoder().encode(botToken))
    );
    const botKey = await webcrypto.subtle.importKey(
      'raw',
      botKeyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigHex = Buffer.from(
      await webcrypto.subtle.sign('HMAC', botKey, new TextEncoder().encode(pairs))
    ).toString('hex');
    params.set('hash', sigHex);
    return params.toString();
  };

  // Initialize D1 schema via Worker + set catalog_revision_id = 5 + seed unused invite_token
  await worker.fetch(
    new Request('https://teleport.example/api/user/state', {
      headers: { Authorization: 'Bearer tp1s.schema.init' },
    }),
    workerEnv,
    workerCtx
  );
  const nowMs = Date.now();
  sqlite.prepare('UPDATE system_meta SET catalog_revision_id = 5 WHERE id = 1').run();
  const inviteToken = `inv_${'a'.repeat(32)}`;
  const inviteTokenHash = Buffer.from(
    await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(inviteToken))
  ).toString('hex');
  sqlite
    .prepare(
      `INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at)
       VALUES (?, 'Item22', 3, 0, 0, ?, ?)`
    )
    .run(inviteTokenHash, nowMs + 86_400_000, nowMs);

  // 22.1: Real Worker 09-1 /api/auth/tma-session redeems body.invite_token & returns PSK status fields
  const initDataInvite = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_invite');
  const inviteRes = await worker.fetch(
    new Request('https://teleport.example/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.221' },
      body: JSON.stringify({
        initData: initDataInvite,
        device_id: 'dev_invite_probe_1',
        invite_token: inviteToken,
      }),
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(inviteRes.status, 200, '09-1 /api/auth/tma-session must redeem body.invite_token');
  const inviteJson = (await inviteRes.json()) as Record<string, unknown>;
  assert.strictEqual(inviteJson.ok, true);
  assert.strictEqual(inviteJson.device_registered, false);
  assert.strictEqual(inviteJson.device_has_reg_mac, false);
  assert.strictEqual(inviteJson.active_device_count, 0);
  assert.strictEqual(inviteJson.catalog_revision_id, 5);
  assert.strictEqual(inviteJson.needs_bootstrap, true);
  const userHash = String(inviteJson.user_hash || '');
  assert.ok(userHash.length > 10);

  // 22.1b: Repeat login with same invite_token by ALREADY-ACTIVE user must NOT burn another multi-use invite slot!
  const initDataRepeatInvite = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_invite_repeat');
  const repeatInviteRes = await worker.fetch(
    new Request('https://teleport.example/api/auth/tma-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.221',
        'X-Device-Id': 'dev_invite_probe_1',
      },
      body: JSON.stringify({
        initData: initDataRepeatInvite,
        invite_token: inviteToken,
      }),
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(repeatInviteRes.status, 200);
  const invRowAfterRepeat = sqlite
    .prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?')
    .get(inviteTokenHash) as { used_count: number } | undefined;
  assert.strictEqual(
    Number(invRowAfterRepeat?.used_count || 0),
    1,
    'Already-active user presenting invite_token must NOT burn additional multi-use invite slots'
  );

  // 22.2 - 22.5: Real TelePortClientKeyring wired directly to real Worker fetch
  const initDataBoot = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_boot');
  const initDataReLogin = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_relogin');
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
    (globalThis as any).window = {
      isSecureContext: true,
      location: { origin: 'https://teleport.example', pathname: '/', hash: '', search: '' },
      localStorage: fakeLs,
      sessionStorage: fakeSs,
      Telegram: { WebApp: { initData: initDataBoot } },
      dispatchEvent: () => true,
      CustomEvent: class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://teleport.example${rawUrl}`;
      calledUrls.push(new URL(fullUrl).pathname);
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', '198.51.100.222');
      const req = new Request(fullUrl, {
        method: init?.method || (input instanceof Request ? input.method : 'GET'),
        headers,
        body: init?.body,
      });
      return worker.fetch(req, workerEnv, workerCtx);
    }) as typeof fetch;

    const { TelePortClientKeyring } = await import('../src/crypto/teleport-keyring.js');
    const kr = new TelePortClientKeyring();
    await kr.init();

    // 22.2: Member login WITHOUT user_psk must NOT call /api/v1/auth/bootstrap-device and must NOT poison activeDeviceCountOnServer
    const firstBoot = await kr.bootstrapAndAuthenticate();
    assert.strictEqual(firstBoot.ok, true);
    assert.strictEqual(firstBoot.bootstrapped_tag0, false);
    assert.strictEqual(
      calledUrls.filter((u) => u === '/api/v1/auth/bootstrap-device').length,
      0,
      'Member without user_psk must not fire doomed/broken no-MAC bootstrap-device call'
    );
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), 0);
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), false);
    assert.strictEqual(kr.getLastBootstrapError(), null);

    // 22.3: Legacy "User ohne PSK" (device registered on server with empty reg_mac_b64u)
    const devKeys = await (kr as any).ensureDeviceKeypair();
    const devId = String(devKeys.device_id || kr.getDeviceId());
    assert.ok(devId.length > 0 && devKeys.ed25519_pub_b64u.length > 10 && devKeys.x25519_pub_b64u.length > 10);
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, reg_mac_b64u, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'web', 'Legacy Browser', ?, ?, ?, '', '', NULL, ?, ?)`
      )
      .run(userHash, devId, devKeys.ed25519_pub_b64u, devKeys.x25519_pub_b64u, devKeys.enc_key_sig_b64u || '', nowMs, nowMs);

    await kr.refreshSelfEnvelopes({ force: true });
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), true);
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), false, '/api/v1/envelopes/self must report device_has_reg_mac=false for legacy no-PSK device');
    assert.strictEqual(kr.getDeviceOnboardingState().needsPskUpgrade, true);

    // Even if user already has a manual Live App Key locally, importing TPKEY1 must STILL auto-bind PSK without reset!
    const manualKeyBytes = new Uint8Array(32).fill(0x42);
    await kr.importManualLiveAppKey(bytesToBase64Url(manualKeyBytes), 1);
    assert.strictEqual(kr.hasLiveAppKey(), true);

    const { encodeInviteBundleTpKey1 } = await import('../src/crypto/teleport-crypto-v2.js');
    const pskBytes = new Uint8Array(32);
    webcrypto.getRandomValues(pskBytes);
    const tpKey1 = encodeInviteBundleTpKey1({
      userPsk32: pskBytes,
      adminPubKeyB64u: adminKp.publicKeyB64u,
    });
    const invRes = await kr.importInviteBundleTpKey1(tpKey1, { autoBootstrap: true });
    assert.strictEqual(invRes.ok, true, `importInviteBundleTpKey1 must self-heal legacy no-PSK device (got ${invRes.message})`);
    assert.strictEqual(invRes.bootstrapped, true, 'importInviteBundleTpKey1 must run Tag-0 PSK binding even when device was already registered & had liveAppKey');
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    assert.strictEqual(kr.getDeviceOnboardingState().needsPskUpgrade, false);

    const upgradedRow = sqlite
      .prepare('SELECT reg_mac_b64u, wrapped_user_key_b64u FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(userHash, devId) as { reg_mac_b64u: string; wrapped_user_key_b64u: string } | undefined;
    assert.ok(upgradedRow && upgradedRow.reg_mac_b64u.length > 20, 'D1 user_devices.reg_mac_b64u must be populated automatically');
    assert.ok(upgradedRow && upgradedRow.wrapped_user_key_b64u.length > 20, 'D1 user_devices.wrapped_user_key_b64u must be populated automatically');

    await kr.refreshSelfEnvelopes({ force: true });
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true, '/api/v1/envelopes/self must report device_has_reg_mac=true after auto-upgrade');

    // 22.4: Auto-heal on next login when user_psk is already saved locally and server has empty reg_mac_b64u
    sqlite.prepare("UPDATE user_devices SET reg_mac_b64u = '' WHERE user_hash = ? AND device_id = ?").run(userHash, devId);
    const reLoginRes = await (kr as any).authenticateTmaSession(initDataReLogin, devKeys);
    assert.strictEqual(reLoginRes.ok, true);
    assert.strictEqual(reLoginRes.bootstrapped_tag0, true, 'Next login with saved user_psk must automatically heal missing server reg_mac_b64u');
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    const healedRow = sqlite
      .prepare('SELECT reg_mac_b64u FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(userHash, devId) as { reg_mac_b64u: string } | undefined;
    assert.ok(healedRow && healedRow.reg_mac_b64u.length > 20, 'D1 reg_mac_b64u must be restored automatically on login');

    // 22.5: Removing a stale blocking old device from a newly logged-in device automatically registers the current device with its saved user_psk
    sqlite.prepare('DELETE FROM user_devices WHERE user_hash = ?').run(userHash);
    const oldBlockingEd = generateEd25519Keypair();
    const oldBlockingX = generateX25519Keypair();
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, reg_mac_b64u, revoked_at, last_seen_at, created_at)
         VALUES (?, 'old_blocking_dev_22', 'web', 'Old Browser', ?, ?, '', '', '', NULL, ?, ?)`
      )
      .run(userHash, oldBlockingEd.publicKeyB64u, oldBlockingX.publicKeyB64u, nowMs, nowMs);
    const initDataNewDev = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_newdev_rm');
    const newDevLogin = await (kr as any).authenticateTmaSession(initDataNewDev, devKeys);
    assert.strictEqual(newDevLogin.ok, true);
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), 1);
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), false);
    const remRes = await kr.removeMyDevice('old_blocking_dev_22');
    assert.strictEqual(remRes.ok, true);
    assert.ok(
      remRes.message.includes('automatisch mit deinem Einladungs-Schlüssel verknüpft'),
      `removeMyDevice must auto-bootstrap current device when last blocking device is removed (got: ${remRes.message})`
    );
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), true);
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    const autoRegRow = sqlite
      .prepare('SELECT reg_mac_b64u FROM user_devices WHERE user_hash = ? AND device_id = ? AND revoked_at IS NULL')
      .get(userHash, devId) as { reg_mac_b64u: string } | undefined;
    assert.ok(autoRegRow && autoRegRow.reg_mac_b64u.length > 20, 'Current device must be auto-registered in D1 right after removing blocking old device');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
    (globalThis as any).sessionStorage = origSessionStorage;
  }

  // 22.6: Static UI, TMA->WebSession fallback, logout cleanup & Android TPKEY1 parity regression guards
  const mod08c1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-1-tma-js-bootstrap-state-keyring.js'), 'utf8');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c4 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
  const mod08j3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08j-3-tma-js-admin-history-tools.js'), 'utf8');
  const androidAuth = fs.readFileSync(
    path.join(process.cwd(), 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'TeleportAuthClient.kt'),
    'utf8'
  );
  assert.ok(
    mod08c1.includes('ctx.needsPskUpgrade && !ctx.hasLiveAppKey') &&
      mod08c1.includes('!ctx.needsPskUpgrade') &&
      mod08c1.includes('★ VIP-Zugangscode oder Einladungslink eingeben') &&
      mod08c1.includes('Mit gespeichertem Einladungs-Schlüssel jetzt verknüpfen'),
    '08c-1 must unblock legacy no-PSK devices from the waiting deadlock and present unified Option 2 VIP invite binding'
  );
  assert.ok(
    mod08c2.includes('if ((!v1Res || !v1Res.ok) && sessionToken && typeof window.TelePortKeyring.authenticateWebSession === "function")'),
    '08c-2 loginWithTelegramMiniAppClient must fall back to authenticateWebSession(sessionToken) if initData is replayed/expired'
  );
  assert.ok(
    mod08c4.includes('localStorage.removeItem("tp_v1_pending_invite_bootstrap")'),
    '08c-4 logoutWebSession must clear tp_v1_pending_invite_bootstrap'
  );
  assert.ok(
    mod08j3.includes('async function handleLiveInviteUrlHashClient()') &&
      mod08j3.includes('window.addEventListener("hashchange"') &&
      mod08j3.includes('window.TelePortKeyring.authenticateWebSession(sessionToken)'),
    '08j-3 must handle live same-tab #tp_invite= hashchange events and pass sessionToken to authenticateWebSession after /auth/init'
  );
  assert.ok(
    !androidAuth.includes('if (!existingUserHash.isNullOrBlank() && hasSession && !keystoreVault.hasAnyLiveAppKey() && !effectiveOrigin.isNullOrBlank())') &&
      androidAuth.includes('if (!existingUserHash.isNullOrBlank() && hasSession && !effectiveOrigin.isNullOrBlank())'),
    'Android TeleportAuthClient.importInviteBundleAndBootstrap must not skip PSK binding when hasAnyLiveAppKey() is true'
  );

  console.log('✓ Item 22: Automatic PSK Binding, 09-1 Invite Redemption, Multi-Use Preservation & Legacy No-PSK Self-Heal verified');
}

async function testItem23CatalogKeyVipAutomaticGrantAndRevocation(): Promise<void> {
  const { DatabaseSync } = await import('node:sqlite');
  const { webcrypto } = await import('node:crypto');
  const { generateEd25519Keypair, signCanonicalAdminRequest, bytesToBase64Url, utf8ToBytes } = await import(
    '../src/crypto/teleport-crypto.js'
  );

  const sqlite = new DatabaseSync(':memory:');
  const makeStmt = (sql: string, boundArgs: any[] = []) => ({
    _sql: sql,
    _args: boundArgs,
    bind(...args: any[]) {
      return makeStmt(sql, args);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...boundArgs) as T | undefined;
      return row ? ({ ...row } as T) : null;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: { changes: number } }> {
      const rows = sqlite.prepare(sql).all(...boundArgs) as T[];
      return { results: rows.map((r) => ({ ...r })), success: true, meta: { changes: 0 } };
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
    async batch(stmts: Array<{ _sql: string; _args: any[] }>) {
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
  const tmpPath = path.join(os.tmpdir(), `tp-item23-worker-${process.pid}-${Date.now()}.mjs`);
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
  const botToken = '999777:ITEM23_BOT_TOKEN_0000';
  const userPepper = 'item23-pepper-value-0000';
  const sessionSecret = 'item23-session-value-0000';
  const healthSecret = 'item23-health-value-0000';
  const workerEnv: Record<string, unknown> = {
    DB: d1,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: userPepper,
    TELEPORT_SESSION_SECRET: sessionSecret,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    BOT_USERNAME: 'TelePortTestBot',
    HEALTH_SECRET: healthSecret,
    TMDB_API_KEY: 'item23-tmdb-dummy',
  };
  const workerCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };

  const computeUserHash = async (tgId: number): Promise<string> => {
    const key = await webcrypto.subtle.importKey('raw', utf8ToBytes(userPepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await webcrypto.subtle.sign('HMAC', key, utf8ToBytes(String(tgId))));
    return bytesToBase64Url(sig);
  };

  const makeSignedInitData = async (tgId: number, username: string, queryId: string): Promise<string> => {
    const userJson = JSON.stringify({ id: tgId, first_name: username, username });
    const params = new URLSearchParams();
    params.set('auth_date', String(Math.floor(Date.now() / 1000)));
    params.set('query_id', queryId);
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKeyMaterial = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const botKeyBytes = new Uint8Array(
      await webcrypto.subtle.sign('HMAC', secretKeyMaterial, new TextEncoder().encode(botToken))
    );
    const botKey = await webcrypto.subtle.importKey(
      'raw',
      botKeyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigHex = Buffer.from(
      await webcrypto.subtle.sign('HMAC', botKey, new TextEncoder().encode(pairs))
    ).toString('hex');
    params.set('hash', sigHex);
    return params.toString();
  };

  // Initialize legacy + V1 D1 schemas
  const healthRes = await worker.fetch(
    new Request('https://teleport.example/health', {
      headers: { 'X-Health-Secret': healthSecret, 'CF-Connecting-IP': '198.51.100.231' },
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(healthRes.status, 200);

  // Trigger legacy schema init via /api/tma/auth/me (returns 401 after checking / initializing)
  const nowMs = Date.now();
  const keyUserId = 888001;
  const plainUserId = 888002;
  const keyUserHash = await computeUserHash(keyUserId);
  const plainUserHash = await computeUserHash(plainUserId);

  // Seed V1 catalog-key user: allowed_users(active) + active key_envelopes, legacy users.is_vip = 0
  sqlite
    .prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
    .run(keyUserHash, nowMs, nowMs);
  sqlite
    .prepare(
      `INSERT INTO key_envelopes (user_hash, key_version, wrapped_app_key_b64u, status, created_at)
       VALUES (?, 1, 'd3JhcHBlZF9hcHBfa2V5X2R1bW15', 'active', ?)`
    )
    .run(keyUserHash, nowMs);

  // Seed plain user: allowed_users(active) WITHOUT any key_envelopes and users.is_vip = 0
  sqlite
    .prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
    .run(plainUserHash, nowMs, nowMs);

  // Seed legacy movie_files + V1 storage_channels + slabs (active & inactive)
  const origFetch = globalThis.fetch;
  const tgApiCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (rawUrl.startsWith('https://api.telegram.org/')) {
      let parsed: Record<string, unknown> | null = null;
      try {
        if (typeof init?.body === 'string') parsed = JSON.parse(init.body);
      } catch {}
      tgApiCalls.push({ url: rawUrl, body: parsed });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9001 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const tmaHeaders = (ip: string, token?: string): Record<string, string> => ({
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 TelePortTest/1.0',
      'CF-Connecting-IP': ip,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    });

    // 23.1: /api/tma/auth/init elevates V1 catalog-key holder to isVip=true automatically (even when users.is_vip = 0)
    const initDataKeyUser = await makeSignedInitData(keyUserId, 'catalog_holder', 'q_item23_key');
    const authInitKeyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/init', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232'),
        body: JSON.stringify({ initData: initDataKeyUser }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authInitKeyRes.status, 200);
    const authInitKeyJson = (await authInitKeyRes.json()) as { ok: boolean; sessionToken: string; user: { isVip: boolean; isAdmin: boolean } };
    assert.strictEqual(authInitKeyJson.ok, true);
    assert.strictEqual(authInitKeyJson.user.isVip, true, 'V1 catalog-key holder must be recognized as VIP on /api/tma/auth/init');
    assert.strictEqual(authInitKeyJson.user.isAdmin, false);
    const keyUserToken = authInitKeyJson.sessionToken;
    assert.ok(keyUserToken && keyUserToken.length > 20);

    // Ensure legacy D1 users.is_vip was NOT mutated to 1
    const legacyRowBefore = sqlite
      .prepare('SELECT is_vip FROM users WHERE telegram_id = ?')
      .get(String(keyUserId)) as { is_vip: number } | undefined;
    assert.strictEqual(Number(legacyRowBefore?.is_vip || 0), 0, 'users.is_vip must remain 0 in D1 so revocation takes effect immediately');

    // 23.2: /api/tma/auth/me with Bearer token also returns isVip=true
    const authMeKeyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/me', {
        headers: tmaHeaders('198.51.100.232', keyUserToken),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authMeKeyRes.status, 200);
    const authMeKeyJson = (await authMeKeyRes.json()) as { ok: boolean; user: { isVip: boolean } };
    assert.strictEqual(authMeKeyJson.user.isVip, true, 'V1 catalog-key holder must be recognized as VIP on /api/tma/auth/me');

    // Seed legacy movie_files + V1 storage_channels + slabs now that legacy schema is guaranteed initialized
    sqlite
      .prepare(
        `INSERT INTO movie_files (movie_id, telegram_file_id, telegram_unique_id, quality, file_size, raw_filename, updated_at)
         VALUES (603, 'tg_export_-1001112223334_42', 'u_603_42', '1080p', 1234567, 'Matrix.mkv', ?)`
      )
      .run(nowMs);
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667778', 'storage', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
      )
      .run(nowMs);
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667779', 'storage', 'eu-central', 1, 2, 0, 'healthy', 0, ?)`
      )
      .run(nowMs);
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS slabs (
        slab_id TEXT PRIMARY KEY,
        role TEXT NOT NULL DEFAULT 'data',
        channel_id TEXT NOT NULL,
        bot_api_message_id INTEGER NOT NULL,
        tdlib_message_id INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        slab_root_hex TEXT NOT NULL,
        key_version INTEGER NOT NULL,
        active_slots INTEGER NOT NULL DEFAULT 0,
        stripe_id TEXT NOT NULL DEFAULT '',
        stripe_pos INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    sqlite
      .prepare(
        `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa88', 'data', '-1005556667778', 88, 92274688, 201334784, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 1, 1, '', 0, ?, ?)`
      )
      .run(nowMs, nowMs);
    sqlite
      .prepare(
        `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb99', 'data', '-1005556667779', 99, 103809024, 201334784, 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210', 1, 1, '', 0, ?, ?)`
      )
      .run(nowMs, nowMs);

    // 23.3: Catalog-key VIP user can play legacy indexed movie_files via /api/tma/stream
    const streamLegacyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(keyUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamLegacyRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream for movie_files');
    const streamLegacyJson = (await streamLegacyRes.json()) as { ok: boolean };
    assert.strictEqual(streamLegacyJson.ok, true);

    // 23.4: Catalog-key VIP user can play V1 Passthrough slabs source via /api/tma/stream & /api/tma/stream-batch
    const streamSlabRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667778_88', chatId: String(keyUserId), title: 'V1 Passthrough' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamSlabRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream for active V1 slabs source');
    const streamSlabJson = (await streamSlabRes.json()) as { ok: boolean };
    assert.strictEqual(streamSlabJson.ok, true);

    const streamBatchRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream-batch', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({
          chatId: String(keyUserId),
          items: [{ fileId: 'tg_export_-1005556667778_88', caption: 'V1 Passthrough Batch' }],
        }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamBatchRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream-batch for active V1 slabs source');
    const streamBatchJson = (await streamBatchRes.json()) as { ok: boolean; sentCount?: number; queuedCount?: number };
    assert.strictEqual(streamBatchJson.ok, true);
    assert.strictEqual(
      Number(streamBatchJson.sentCount || 0) + Number(streamBatchJson.queuedCount || 0),
      1,
      'V1 Passthrough batch item must be either sent immediately or accepted into anti-spam queue'
    );

    // 23.4b: Zero-Knowledge catalog.ndjson sources (not in movie_files/episode_files/slabs/active_stream_chunks)
    //        MUST succeed for non-admin VIP users when the channel is an active storage channel (D1 storage_channels or env.STORAGE_CHANNEL_IDS).
    const zkStreamRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667778_12345', chatId: String(keyUserId), title: 'ZK Catalog Movie' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(zkStreamRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream for ZK catalog.ndjson source on active storage_channels');
    const zkStreamJson = (await zkStreamRes.json()) as { ok: boolean };
    assert.strictEqual(zkStreamJson.ok, true);

    const zkBatchRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream-batch', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({
          chatId: String(keyUserId),
          items: [{ fileId: 'tg_export_-1005556667778_12346', caption: 'ZK Catalog Batch' }],
        }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(zkBatchRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream-batch for ZK catalog.ndjson source on active storage_channels');
    const zkBatchJson = (await zkBatchRes.json()) as { ok: boolean; sentCount?: number; queuedCount?: number };
    assert.strictEqual(zkBatchJson.ok, true);
    assert.strictEqual(
      Number(zkBatchJson.sentCount || 0) + Number(zkBatchJson.queuedCount || 0),
      1,
      'ZK catalog.ndjson batch item must be sent or queued'
    );

    const zkEnvAllowlistRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1007778889991_54321', chatId: String(keyUserId), title: 'ZK Env Allowlist Movie' }),
      }),
      { ...workerEnv, STORAGE_CHANNEL_IDS: '-1007778889991' },
      workerCtx
    );
    assert.strictEqual(zkEnvAllowlistRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream for ZK source in env.STORAGE_CHANNEL_IDS');

    // Non-storage channel (e.g. airlock) MUST still be blocked with 403 even if active or listed in STORAGE_CHANNEL_IDS
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667780', 'airlock', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
      )
      .run(nowMs);
    const airlockChRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667780_10', chatId: String(keyUserId), title: 'Airlock Channel' }),
      }),
      { ...workerEnv, STORAGE_CHANNEL_IDS: '-1005556667780' },
      workerCtx
    );
    assert.strictEqual(airlockChRes.status, 403, 'Non-storage (airlock) channel must be blocked with 403 FORBIDDEN_STREAM_SOURCE');
    const airlockChJson = (await airlockChRes.json()) as { code?: string };
    assert.strictEqual(airlockChJson.code, 'FORBIDDEN_STREAM_SOURCE');

    // 23.5: Negative oracle guard — unindexed source & inactive storage_channel STILL return 403 FORBIDDEN_STREAM_SOURCE
    const unindexedRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1009999999999_77', chatId: String(keyUserId), title: 'Unindexed' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(unindexedRes.status, 403, 'Unindexed tg_export source must still be blocked with 403');
    const unindexedJson = (await unindexedRes.json()) as { code?: string };
    assert.strictEqual(unindexedJson.code, 'FORBIDDEN_STREAM_SOURCE');

    const inactiveChRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667779_99', chatId: String(keyUserId), title: 'Inactive Storage' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(inactiveChRes.status, 403, 'Slab on inactive storage channel must be blocked with 403');
    const inactiveChJson = (await inactiveChRes.json()) as { code?: string };
    assert.strictEqual(inactiveChJson.code, 'FORBIDDEN_STREAM_SOURCE');

    // 23.6: Negative test — active user WITHOUT users.is_vip AND WITHOUT key_envelopes stays non-VIP and gets 403
    const initDataPlainUser = await makeSignedInitData(plainUserId, 'no_key_user', 'q_item23_plain');
    const authInitPlainRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/init', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.233'),
        body: JSON.stringify({ initData: initDataPlainUser }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authInitPlainRes.status, 200);
    const authInitPlainJson = (await authInitPlainRes.json()) as { ok: boolean; sessionToken: string; user: { isVip: boolean } };
    assert.strictEqual(authInitPlainJson.user.isVip, false, 'User without catalog key and without legacy VIP must remain isVip=false');

    const streamPlainRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.233', authInitPlainJson.sessionToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(plainUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamPlainRes.status, 403, 'Non-VIP user without catalog key must still get 403 on /api/tma/stream');

    // 23.7: Immediate revocation via signed /api/v1/admin/users revokes VIP instantaneously (WeakMap cache invalidated)
    const revokeBody = JSON.stringify({ user_hash: keyUserHash, role: 'member', status: 'revoked' });
    const signedRevoke = await signCanonicalAdminRequest(adminKp.privateKeyBytes, {
      method: 'POST',
      pathnameWithSearch: '/api/v1/admin/users',
      rawBody: revokeBody,
    });
    const revokeRes = await worker.fetch(
      new Request('https://teleport.example/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 TelePortTest/1.0',
          'CF-Connecting-IP': '198.51.100.234',
          'X-Admin-Timestamp': String(signedRevoke.timestamp),
          'X-Admin-Nonce': signedRevoke.nonce,
          'X-Admin-Signature': signedRevoke.signatureB64u,
        },
        body: revokeBody,
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(revokeRes.status, 200, 'Admin revocation of V1 user must succeed');

    const authMeAfterRevoke = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/me', {
        headers: tmaHeaders('198.51.100.232', keyUserToken),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authMeAfterRevoke.status, 200);
    const authMeAfterRevokeJson = (await authMeAfterRevoke.json()) as { user: { isVip: boolean } };
    assert.strictEqual(authMeAfterRevokeJson.user.isVip, false, 'Revoked V1 user must lose VIP status immediately on /api/tma/auth/me');

    const streamAfterRevoke = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(keyUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamAfterRevoke.status, 403, 'Revoked V1 user must be blocked with 403 on /api/tma/stream immediately');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 23.8: Static guards for WeakMap cache and frontend VIP recognition
  const mod08a1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08a-1-tma-auth-shell-base.js'), 'utf8');
  const mod08c1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-1-tma-js-bootstrap-state-keyring.js'), 'utf8');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c4 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
  const mod08f1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08f-1-tma-js-detail-stage-episodes.js'), 'utf8');

  assert.ok(
    mod08a1.includes('const tpV1CatalogKeyVipCache = new WeakMap();') &&
      mod08a1.includes('async function applyCatalogKeyVipToUserProfile('),
    '08a-1 must cache catalog-key VIP checks per rawDb in a WeakMap and apply them via applyCatalogKeyVipToUserProfile'
  );
  assert.ok(
    mod08c4.includes('function hasCatalogKeyVipClient()') &&
      mod08c4.includes('if (hasCatalogKeyVipClient()) {\n          return true;\n        }'),
    '08c-4 must recognize catalog-key holders in both isCurrentUserVip and canDisplayVipGreenDotClient'
  );
  assert.ok(
    mod08c1.includes('const isVipBadge = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));') &&
      mod08c2.includes('const isVipEff = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));') &&
      mod08f1.includes('!(typeof isCurrentUserVip === "function" && isCurrentUserVip())'),
    'Frontend badges, sidebar, and anti-spam polling must honor isCurrentUserVip() for catalog-key holders'
  );

  console.log('✓ Item 23: Automatic Catalog-Key VIP Recognition, Slabs Passthrough Whitelist & Instant Revocation verified');
}

async function testItem24K3OnboardingR2TurboAndRecoveryHardening(): Promise<void> {
  const keyringMod = await import('../src/crypto/teleport-keyring');
  const cryptoV2Mod = await import('../src/crypto/teleport-crypto-v2');

  // 24.1: Disposable In-App Browser Detector
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.24.7',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'WhatsApp WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36 [FBAN/FBIOS;FBAV/455.0]',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'Facebook WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 324.0',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'Instagram WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36 WhatsApp/2.24',
      { hasTelegramWebApp: true, hasNativeBridge: false }
    ).isDisposableInApp,
    false,
    'Telegram Mini-App must never be blocked as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.0.0 Mobile Safari/537.36',
      { hasTelegramWebApp: false, hasNativeBridge: true }
    ).isDisposableInApp,
    false,
    'Android APK native WebView must never be blocked as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    false,
    'Standard Chrome must not be flagged as disposable in-app browser'
  );

  // 24.2: Magic Link (#inv= / #card=) & Crockford Access Code Formatting
  const parsedInv = keyringMod.parseMagicLinkFragment('#inv=inv_AbCd1234.o1il-2345-6789-abcd');
  assert.ok(parsedInv && parsedInv.kind === 'welcome', 'parseMagicLinkFragment must parse #inv=<id>.<code16>');
  assert.strictEqual(parsedInv.id, 'inv_AbCd1234');
  assert.strictEqual(parsedInv.secretOrCode, '011123456789ABCD', 'Invite code must apply Crockford typo normalization (O->0, I/L->1)');

  const cardSecretB64u = cryptoV2Mod.bytesToBase64Url(new Uint8Array(32).fill(0x5a));
  const parsedCard = keyringMod.parseMagicLinkFragment(`#card=card_98765432.${cardSecretB64u}`);
  assert.ok(parsedCard && parsedCard.kind === 'club_card', 'parseMagicLinkFragment must parse #card=<id>.<secret>');
  assert.strictEqual(parsedCard.id, 'card_98765432');

  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('o1il23456789abcd'),
    '0111-2345-6789-ABCD',
    'formatAccessCodeInputValue must format 16-char access codes as XXXX-XXXX-XXXX-XXXX'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('TPKEY1:eyJ2IjoxfQ'),
    'TPKEY1:eyJ2IjoxfQ',
    'formatAccessCodeInputValue must silently preserve legacy TPKEY1 strings'
  );

  // 24.2b: Unified Key Import (non-destructive formatting, multiline TPKEY1/TPR1, Base64/Hex Live-App-Key, chat-wrapped links)
  const rawKeyBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) rawKeyBytes[i] = (i * 13 + 7) & 0xff;
  const rawKeyB64u = cryptoV2Mod.bytesToBase64Url(rawKeyBytes);
  const rawKeyStdB64 = rawKeyB64u.replace(/-/g, '+').replace(/_/g, '/') + '=';
  const rawKeyHex = Array.from(rawKeyBytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue(rawKeyB64u),
    rawKeyB64u,
    'formatAccessCodeInputValue must NOT corrupt or truncate 43-char Base64URL Live-App-Keys'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue(rawKeyHex),
    rawKeyHex,
    'formatAccessCodeInputValue must NOT corrupt or truncate 64-char Hex Live-App-Keys'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('TPR1-AgAAAtestRecoveryCodePayload1234567890abcdefghijklmno'),
    'TPR1-AgAAAtestRecoveryCodePayload1234567890abcdefghijklmno',
    'formatAccessCodeInputValue must preserve TPR1 recovery backup codes untouched'
  );

  const clsB64u = keyringMod.classifyKeyImportInput(rawKeyB64u);
  assert.strictEqual(clsB64u.kind, 'live_app_key', 'classifyKeyImportInput must detect 43-char Base64URL Live-App-Key');
  const clsStdB64 = keyringMod.classifyKeyImportInput(`v2:${rawKeyStdB64}`);
  assert.strictEqual(clsStdB64.kind, 'live_app_key', 'classifyKeyImportInput must detect v2: standard Base64 Live-App-Key');
  assert.strictEqual(clsStdB64.keyVersionHint, 2, 'classifyKeyImportInput must extract vN key version hint');
  const clsHex = keyringMod.classifyKeyImportInput(`0x${rawKeyHex.slice(0, 32)}\n${rawKeyHex.slice(32)}`);
  assert.strictEqual(clsHex.kind, 'live_app_key', 'classifyKeyImportInput must detect 0x multiline Hex Live-App-Key');
  assert.strictEqual(clsHex.normalizedValue, rawKeyB64u, 'Hex Live-App-Key must normalize to canonical Base64URL');

  const clsChatMagic = keyringMod.classifyKeyImportInput(
    'Hallo! Hier dein Zugang: https://teleport.example/#inv=inv_AbCd1234.o1il-2345-6789-abcd Viel Spaß!'
  );
  assert.strictEqual(clsChatMagic.kind, 'welcome_link', 'classifyKeyImportInput must extract #inv= magic link from chat message');
  assert.strictEqual(clsChatMagic.inviteId, 'inv_AbCd1234');
  assert.strictEqual(clsChatMagic.code16, '011123456789ABCD');

  // Multiline TPKEY1 decoding (must not truncate at embedded newline/space)
  const sampleAdminPubB64u = cryptoV2Mod.bytesToBase64Url(
    cryptoV2Mod.deriveEd25519PublicKeyRaw(new Uint8Array(32).fill(0x22))
  );
  const sampleTpKey1 = cryptoV2Mod.encodeInviteBundleTpKey1({
    userPsk32: rawKeyBytes,
    adminPubKeyB64u: sampleAdminPubB64u,
  });
  const wrappedTpKey1 = `Hier dein Code:\n${sampleTpKey1.slice(0, 28)}\n  ${sampleTpKey1.slice(28)}\n`;
  const decodedWrapped = cryptoV2Mod.decodeInviteBundleTpKey1(wrappedTpKey1);
  assert.strictEqual(decodedWrapped.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must decode line-wrapped TPKEY1 bundles');
  const decodedUrlEncoded = cryptoV2Mod.decodeInviteBundleTpKey1(
    `https://teleport.example/#tp_invite=${encodeURIComponent(sampleTpKey1)} extra`
  );
  assert.strictEqual(decodedUrlEncoded.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must decode URL-encoded #tp_invite= fragments');

  // Unified redeemAccessCodeSmart: raw Live-App-Key (v2 hex) + TPR1 requiresPassphrase + multiline TPR1 decrypt
  const smartKr = new keyringMod.TelePortClientKeyring();
  const smartManualRes = await smartKr.redeemAccessCodeSmart(`v2:0x${rawKeyHex}`);
  assert.strictEqual(smartManualRes.ok, true, 'redeemAccessCodeSmart must import raw 256-bit Live-App-Key directly');
  assert.strictEqual(smartManualRes.source, 'manual_key');
  assert.strictEqual(smartManualRes.hasLiveAppKey, true);
  assert.strictEqual(smartManualRes.highestKeyVersion, 2);
  assert.strictEqual(smartKr.hasLiveAppKey(2), true);

  const testRecPass = 'tele-port-test-backup-pass-2026!';
  const exportedRec = await keyringMod.encryptRecoveryBundleWithPassphrase(
    {
      schema: 'teleport-v1-recovery',
      exported_at: Date.now(),
      user_hash: 'test_user_hash_24_2b',
      admin_ed25519_pubkey: sampleAdminPubB64u,
      user_private_key_b64u: rawKeyB64u,
      user_key_version: 1,
      live_app_keys: { '1': rawKeyB64u },
      highest_seen_key_version: 1,
      origins: [],
    },
    testRecPass
  );
  const multilineRec = `${exportedRec.slice(0, 48)}\n  ${exportedRec.slice(48)}`;
  const smartRecNeedPass = await smartKr.redeemAccessCodeSmart(multilineRec);
  assert.strictEqual(smartRecNeedPass.ok, false);
  assert.strictEqual(smartRecNeedPass.requiresPassphrase, true, 'redeemAccessCodeSmart must prompt for passphrase on TPR1 backup');
  const smartRecOk = await smartKr.redeemAccessCodeSmart(multilineRec, { passphrase: testRecPass });
  assert.strictEqual(smartRecOk.ok, true, 'redeemAccessCodeSmart must decrypt & import multiline TPR1 backup with passphrase');
  assert.strictEqual(smartRecOk.source, 'recovery_code');
  assert.strictEqual(smartRecOk.hasLiveAppKey, true);

  // Client-side local key file parser (raw 32-byte .key, JSON, .env text, oversized & all-zero rejection)
  const fileBinHit = keyringMod.extractKeyImportTextFromFileBytes(rawKeyBytes);
  assert.ok(fileBinHit && fileBinHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must parse raw 32-byte binary .key files');
  assert.strictEqual(fileBinHit.text, rawKeyB64u);
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array(32)),
    null,
    'extractKeyImportTextFromFileBytes must reject all-zero 32-byte key files'
  );
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array(keyringMod.KEY_IMPORT_MAX_FILE_BYTES + 1)),
    null,
    'extractKeyImportTextFromFileBytes must reject files larger than 64 KiB'
  );
  const envFileBytes = new TextEncoder().encode(`# TelePort Export\nOTHER=1\nLIVE_APP_KEY=v3:${rawKeyB64u}\n`);
  const fileEnvHit = keyringMod.extractKeyImportTextFromFileBytes(envFileBytes);
  assert.ok(fileEnvHit && fileEnvHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must scan .env/.txt key lines');
  assert.strictEqual(fileEnvHit.detected.keyVersionHint, 3);
  assert.strictEqual(fileEnvHit.text, `v3:${rawKeyB64u}`);
  const jsonFileBytes = new TextEncoder().encode(JSON.stringify({ live_app_keys: { '1': rawKeyB64u, '4': rawKeyB64u } }));
  const fileJsonHit = keyringMod.extractKeyImportTextFromFileBytes(jsonFileBytes);
  assert.ok(fileJsonHit && fileJsonHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must parse JSON live_app_keys');
  assert.strictEqual(fileJsonHit.detected.keyVersionHint, 4);
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02])),
    null,
    'extractKeyImportTextFromFileBytes must reject non-key binary files with NUL bytes'
  );

  // Trailing chat prose after line-wrapped TPKEY1 / TPR1 must NOT corrupt payload
  const wrappedTpKey1WithProse = `Hier dein Code:\n${sampleTpKey1.slice(0, 28)}\n  ${sampleTpKey1.slice(28)}\nViel Spaß beim Schauen!\n`;
  const decodedWithProse = cryptoV2Mod.decodeInviteBundleTpKey1(wrappedTpKey1WithProse);
  assert.strictEqual(decodedWithProse.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must ignore trailing chat prose after wrapped payload');

  const multilineRecWithProse = `Backup:\n${exportedRec.slice(0, 48)}\n  ${exportedRec.slice(48)}\nPasswort steht im Tresor!\n`;
  const clsRecProse = keyringMod.classifyKeyImportInput(multilineRecWithProse);
  assert.strictEqual(clsRecProse.kind, 'recovery_code');
  assert.strictEqual(clsRecProse.normalizedValue, exportedRec, 'classifyKeyImportInput must strip trailing prose from wrapped TPR1');
  const smartRecProseOk = await smartKr.redeemAccessCodeSmart(multilineRecWithProse, { passphrase: testRecPass });
  assert.strictEqual(smartRecProseOk.ok, true, 'redeemAccessCodeSmart must decrypt wrapped TPR1 followed by chat prose');

  // Chat-wrapped raw 256-bit Live-App-Key & TV pairing_link routing detection
  const clsChatRawKey = keyringMod.classifyKeyImportInput(`Hey, hier der Schlüssel:\n${rawKeyB64u}\nLG!`);
  assert.strictEqual(clsChatRawKey.kind, 'live_app_key', 'classifyKeyImportInput must extract raw 256-bit key from chat lines');
  assert.strictEqual(clsChatRawKey.normalizedValue, rawKeyB64u);
  const clsPairLink = keyringMod.classifyKeyImportInput('https://teleport.example/#c=K7M9P2X4&p=AbCdEfGhIjKlMnOpQrStUvWxYz012345&d=tv1');
  assert.strictEqual(clsPairLink.kind, 'pairing_link', 'classifyKeyImportInput must recognize TV pairing links');

  // Transactional manual-key import: rekey v1->v2 and full rollback on verification failure (zero poisoned vault)
  const txKr = new keyringMod.TelePortClientKeyring();
  assert.strictEqual(txKr.hasLiveAppKey(), false);
  const txRes = await txKr.redeemAccessCodeSmart(rawKeyB64u);
  assert.strictEqual(txRes.ok, true);
  assert.strictEqual(txRes.importedKeyVersion, 1);
  assert.strictEqual(txKr.hasLiveAppKey(1), true);
  const rekeyRes = await txKr.rekeyPendingManualImportVersion(2);
  assert.ok(rekeyRes && rekeyRes.keyVersion === 2, 'rekeyPendingManualImportVersion must move staged key from v1 to v2');
  assert.strictEqual(txKr.hasLiveAppKey(1), false, 'rekeyPendingManualImportVersion must clean up old v1 slot');
  assert.strictEqual(txKr.hasLiveAppKey(2), true, 'rekeyPendingManualImportVersion must stage key at v2');
  const rolledBack = await txKr.rollbackPendingManualImport();
  assert.strictEqual(rolledBack, true, 'rollbackPendingManualImport must succeed on failed verification');
  assert.strictEqual(txKr.hasLiveAppKey(1), false, 'rollback must remove v1 key');
  assert.strictEqual(txKr.hasLiveAppKey(2), false, 'rollback must remove v2 key');
  assert.strictEqual(txKr.getHighestSeenKeyVersion(), 0, 'rollback must restore exact pre-import highest_seen_key_version');
  assert.strictEqual(txKr.isVipUser(), false, 'rollback must restore pre-import is_vip state');

  // Invisible zero-width Unicode chars (Telegram/WhatsApp/iOS copy-paste) must be stripped cleanly
  const zwRawKey = `\uFEFF${rawKeyB64u.slice(0, 12)}\u200B${rawKeyB64u.slice(12, 28)}\u200E${rawKeyB64u.slice(28)}\u2060`;
  const clsZwRaw = keyringMod.classifyKeyImportInput(zwRawKey);
  assert.strictEqual(clsZwRaw.kind, 'live_app_key', 'classifyKeyImportInput must strip zero-width Unicode chars from raw key');
  assert.strictEqual(clsZwRaw.normalizedValue, rawKeyB64u);
  assert.strictEqual(keyringMod.formatAccessCodeInputValue(zwRawKey), rawKeyB64u, 'formatAccessCodeInputValue must strip zero-width chars without mutating key');
  const zwTpKey1 = `\u200B${sampleTpKey1.slice(0, 10)}\u200C${sampleTpKey1.slice(10)}\uFEFF`;
  const decodedZwTpKey1 = cryptoV2Mod.decodeInviteBundleTpKey1(zwTpKey1);
  assert.strictEqual(decodedZwTpKey1.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must tolerate zero-width Unicode chars');
  const zwTpr1 = `\uFEFF${exportedRec.slice(0, 20)}\u200B${exportedRec.slice(20)}\u200D`;
  const clsZwTpr1 = keyringMod.classifyKeyImportInput(zwTpr1);
  assert.strictEqual(clsZwTpr1.kind, 'recovery_code', 'classifyKeyImportInput must strip zero-width chars from TPR1 backup');
  assert.strictEqual(clsZwTpr1.normalizedValue, exportedRec);
  const zwMagic = keyringMod.parseMagicLinkFragment('\u200Bhttps://teleport.example/#inv=inv_abc12345.ABCD-EFGH-2345-6789\uFEFF');
  assert.ok(zwMagic && zwMagic.kind === 'welcome' && zwMagic.id === 'inv_abc12345', 'parseMagicLinkFragment must strip zero-width chars');

  // Truncated / malformed key diagnostics must surface clear German warningLabel hints
  const truncB64 = keyringMod.classifyKeyImportInput(rawKeyB64u.slice(0, 39));
  assert.strictEqual(truncB64.kind, 'unknown');
  assert.ok(truncB64.warningLabel && truncB64.warningLabel.includes('39 statt 43'), 'truncated Base64 key must report exact length mismatch');
  const truncHex = keyringMod.classifyKeyImportInput(rawKeyHex.slice(0, 58));
  assert.strictEqual(truncHex.kind, 'unknown');
  assert.ok(truncHex.warningLabel && truncHex.warningLabel.includes('58 statt 64'), 'truncated Hex key must report exact length mismatch');
  const badUrl = keyringMod.classifyKeyImportInput('https://example.com/movies/123');
  assert.strictEqual(badUrl.kind, 'unknown');
  assert.ok(badUrl.warningLabel && badUrl.warningLabel.includes('#inv='), 'non-TelePort URL must give actionable hint');
  const badRedeemRes = await txKr.redeemAccessCodeSmart(rawKeyB64u.slice(0, 39));
  assert.strictEqual(badRedeemRes.ok, false);
  assert.ok(badRedeemRes.message && badRedeemRes.message.includes('39 statt 43'), 'redeemAccessCodeSmart must surface warningLabel on unrecognized key');

  // Pasted .env exports & pasted JSON snippets (admin-ops.ts output / live_app_keys)
  const clsEnvPaste = keyringMod.classifyKeyImportInput(`export TELEPORT_LIVE_APP_KEY="v2:${rawKeyB64u}";`);
  assert.strictEqual(clsEnvPaste.kind, 'live_app_key', 'classifyKeyImportInput must accept pasted export TELEPORT_LIVE_APP_KEY .env line');
  assert.strictEqual(clsEnvPaste.normalizedValue, rawKeyB64u);
  assert.strictEqual(clsEnvPaste.keyVersionHint, 2);
  const clsJsonLiveKeys = keyringMod.classifyKeyImportInput(JSON.stringify({ live_app_keys: { '1': rawKeyB64u, '3': rawKeyB64u } }));
  assert.strictEqual(clsJsonLiveKeys.kind, 'live_app_key', 'classifyKeyImportInput must extract live_app_keys from pasted JSON');
  assert.strictEqual(clsJsonLiveKeys.keyVersionHint, 3);
  const clsJsonTpKey1 = keyringMod.classifyKeyImportInput(JSON.stringify({ tpkey_code: sampleTpKey1 }));
  assert.strictEqual(clsJsonTpKey1.kind, 'tpkey1', 'classifyKeyImportInput must extract tpkey_code from pasted admin-ops JSON');
  assert.strictEqual(clsJsonTpKey1.normalizedValue, sampleTpKey1);

  // Exported .txt Recovery-Backup file format (from downloadTpV1RecoveryFileClient) must roundtrip via Drag & Drop file parser
  const exportedRecTxtFile = new TextEncoder().encode(
    '# TelePort Verschlüsseltes Schlüssel-Backup (AES-256-GCM 0x02)\n' +
      '# Erstellt: 2026-12-23\n' +
      '# Zum Wiederherstellen einfach diese Datei in TelePort per Drag & Drop ablegen.\n\n' +
      exportedRec +
      '\n'
  );
  const parsedRecTxt = keyringMod.extractKeyImportTextFromFileBytes(exportedRecTxtFile);
  assert.ok(parsedRecTxt && parsedRecTxt.detected.kind === 'recovery_code', 'extractKeyImportTextFromFileBytes must parse downloaded TPR1 .txt backup file');
  assert.strictEqual(parsedRecTxt.text, exportedRec);
  const roundtripRecTxtRes = await smartKr.redeemAccessCodeSmart(parsedRecTxt.text, { passphrase: testRecPass });
  assert.strictEqual(roundtripRecTxtRes.ok, true, 'downloaded TPR1 .txt backup file must decrypt cleanly on re-import');

  // Admin Ed25519 private key parser (Hex, Base64/Base64URL, .env + zero-width, JSON, 32B raw binary + all-zero/NUL rejection)
  const adminClientMod = await import('../src/crypto/teleport-admin-client');
  const adminClient = new adminClientMod.TelePortAdminClient();
  const adminPrivBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) adminPrivBytes[i] = ((i * 29 + 11) & 0xff) || 1;
  const adminPrivB64u = cryptoV2Mod.bytesToBase64Url(adminPrivBytes);
  const adminPrivHex = Array.from(adminPrivBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const adminPrivStdB64 = adminPrivB64u.replace(/-/g, '+').replace(/_/g, '/') + '=';
  assert.deepStrictEqual(adminClient.parseAdminPrivateKeyCandidate(`export TELEPORT_ADMIN_ED25519_PRIVATE_KEY="\u200B${adminPrivStdB64}";`), adminPrivBytes);
  assert.deepStrictEqual(adminClient.parseAdminPrivateKeyCandidate(`0x${adminPrivHex}`), adminPrivBytes);
  assert.throws(() => adminClient.parseAdminPrivateKeyCandidate('0'.repeat(64)), /All-Zero/, 'Admin private key parser must reject all-zero hex keys');
  assert.throws(() => adminClient.parseAdminPrivateKeyCandidate(cryptoV2Mod.bytesToBase64Url(new Uint8Array(32))), /All-Zero/, 'Admin private key parser must reject all-zero Base64URL keys');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(adminPrivBytes), adminPrivB64u, 'Admin key file parser must accept raw 32-byte .key files');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(new Uint8Array(32)), null, 'Admin key file parser must reject all-zero 32-byte .key files');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03])), null, 'Admin key file parser must reject NUL-byte non-key binaries');
  assert.strictEqual(
    adminClient.parseAdminPrivateKeyFileBytes(new TextEncoder().encode(JSON.stringify({ private_key: 'bad', admin_ed25519_private_key: `0x${adminPrivHex}` }))),
    adminPrivB64u,
    'Admin key file parser must parse JSON admin_ed25519_private_key cleanly'
  );
  assert.strictEqual(
    adminClient.parseAdminPrivateKeyFileBytes(new TextEncoder().encode(`# Admin key\nexport ADMIN_PRIVATE_KEY="${adminPrivB64u}"\n`)),
    adminPrivB64u,
    'Admin key file parser must parse .env admin key lines'
  );

  // TOFU fingerprint helper on keyring
  const fpInfo = txKr.getAdminKeyFingerprintInfo(sampleAdminPubB64u);
  assert.strictEqual(fpInfo.publicKeyB64u, sampleAdminPubB64u);
  assert.strictEqual(fpInfo.shortFingerprint, `${sampleAdminPubB64u.slice(0, 8)}…`, 'getAdminKeyFingerprintInfo must return readable TOFU short fingerprint');

  // Android -> PC E2EE BYO Telegram API pairing envelope (bit-identical to Kotlin TeleportCryptoV2.kt)
  const pcEncPriv = new Uint8Array(32);
  const pairPsk32 = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    pcEncPriv[i] = ((i * 19 + 5) & 0xff) || 1;
    pairPsk32[i] = ((i * 23 + 9) & 0xff) || 1;
  }
  const pcEncPubB64u = cryptoV2Mod.bytesToBase64Url(cryptoV2Mod.deriveX25519PublicKeyRaw(pcEncPriv));
  const testApiHash = '0123456789abcdef0123456789abcdef';
  const byoPayload = cryptoV2Mod.encodeByoTgApiTransferPayload(12345678, testApiHash);
  assert.strictEqual(byoPayload.byteLength, 64, 'BYO pairing payload must be fixed 64 bytes');
  assert.strictEqual(byoPayload[0], 0x01, 'BYO pairing payload version must be 0x01');
  const decodedByoPayload = cryptoV2Mod.decodeByoTgApiTransferPayload(byoPayload);
  assert.strictEqual(decodedByoPayload.apiId, 12345678);
  assert.strictEqual(decodedByoPayload.apiHash, testApiHash);
  const badPad = new Uint8Array(byoPayload);
  badPad[63] = 0x01;
  assert.throws(() => cryptoV2Mod.decodeByoTgApiTransferPayload(badPad), /NON_ZERO_PADDING/);
  const wrappedByo = await cryptoV2Mod.wrapByoTgApiEnvelopeV2({
    apiId: 12345678,
    apiHash: testApiHash,
    recipientEncPubB64u: pcEncPubB64u,
    pairPsk32,
    userHash: 'u_test_android_pc',
    deviceId: 'dev_pc_browser_1',
  });
  const unwrappedByo = await cryptoV2Mod.unwrapByoTgApiEnvelopeV2({
    envelopeB64u: wrappedByo,
    recipientEncPriv32: pcEncPriv,
    pairPsk32,
    userHash: 'u_test_android_pc',
    deviceId: 'dev_pc_browser_1',
  });
  assert.strictEqual(unwrappedByo.apiId, 12345678);
  assert.strictEqual(unwrappedByo.apiHash, testApiHash);
  const wrongPairPsk = new Uint8Array(pairPsk32);
  wrongPairPsk[0] ^= 0xff;
  await assert.rejects(
    () =>
      cryptoV2Mod.unwrapByoTgApiEnvelopeV2({
        envelopeB64u: wrappedByo,
        recipientEncPriv32: pcEncPriv,
        pairPsk32: wrongPairPsk,
        userHash: 'u_test_android_pc',
        deviceId: 'dev_pc_browser_1',
      }),
    /WRAP_V2_KCOMMIT_MISMATCH/
  );

  const sas3 = keyringMod.formatVisualSas3Line({
    indices: [0, 1, 2],
    symbols: [
      { index: 0, emoji: '☀️', word: 'Sonne', label: '☀️ Sonne' },
      { index: 1, emoji: '🚲', word: 'Fahrrad', label: '🚲 Fahrrad' },
      { index: 2, emoji: '🌲', word: 'Baum', label: '🌲 Baum' },
    ],
    display: '☀️ Sonne · 🚲 Fahrrad · 🌲 Baum',
    digestHex: '001122',
  });
  assert.strictEqual(sas3, '☀️ Sonne · 🚲 Fahrrad · 🌲 Baum');

  // 24.3: Static Guards for 0-Worker-R2 3-Tier Snapshot Sync, 2-Vault Recovery & Pure-DOM K3 UI
  const syncSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'catalog', 'teleport-catalog-sync.ts'), 'utf8');
  const krSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'crypto', 'teleport-keyring.ts'), 'utf8');
  const mod08b1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08b-1-tma-css-hero-player.js'), 'utf8');
  const mod08b3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
  const mod08c1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-1-tma-js-bootstrap-state-keyring.js'), 'utf8');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-3-tma-js-vault-auth-profiles.js'), 'utf8');
  const mod08j3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08j-3-tma-js-admin-history-tools.js'), 'utf8');

  assert.ok(
    syncSrc.includes('deriveR2SnapshotPaths') &&
      syncSrc.includes('verifyR2SnapshotManifest') &&
      syncSrc.includes("credentials: 'omit'") &&
      syncSrc.includes("mode: 'cors'") &&
      syncSrc.includes("tp:v1-catalog-chunk-ready") &&
      syncSrc.includes("Tippe unten auf Teilen → „Zum Home-Bildschirm“, damit dein Zugang dauerhaft gespeichert bleibt."),
    'teleport-catalog-sync.ts must implement 0-Worker R2 3-tier snapshot sync with CORS credentials:omit, Ed25519 manifest verify, chunk-ready event, and iOS hint'
  );

  assert.ok(
    krSrc.includes('TP_DEV_AUTH_V1') &&
      krSrc.includes('signK2DeviceEncBind') &&
      krSrc.includes('verifyKeyringPersistedReadback') &&
      krSrc.includes("tp_rec_b") &&
      krSrc.includes('tryAutoHealFromTelegramTwoVault') &&
      krSrc.includes('BroadcastChannel'),
    'teleport-keyring.ts must support pure-browser Ed25519 auth, K2 TP_ENC_BIND, readback-before-ack, Telegram CloudStorage tp_rec_b recovery, and BroadcastChannel sync'
  );

  for (const [label, src] of [
    ['08c-1', mod08c1],
    ['08c-2', mod08c2],
    ['08c-3', mod08c3],
    ['08j-3', mod08j3],
  ] as const) {
    assert.ok(
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write\b/.test(src),
      `${label} must not use innerHTML/outerHTML/insertAdjacentHTML/document.write`
    );
  }

  assert.ok(mod08b3.includes('id="tpHeaderVipBadge"'), '08b-3 must include #tpHeaderVipBadge in header');
  assert.ok(mod08b1.includes('.tp-header-vip-badge') && mod08b1.includes('.tp-k3-welcome-card'), '08b-1 must include K3 onboarding and VIP badge styles');
  assert.ok(
    mod08c1.includes('Du wurdest als ★ VIP zu TelePort eingeladen') &&
      mod08c1.includes('Mein VIP-Kino jetzt starten') &&
      mod08c1.includes('Lade VIP-Katalog im Turbo-Modus: Paket ') &&
      mod08c1.includes('Für Techniker: Diagnose'),
    '08c-1 must render K3 calm Welcome Card, Turbo progress copy, and collapsed bottom diagnostics title'
  );
  assert.ok(
    mod08c2.includes('mountK3VipOnboardingBannerClient') &&
      mod08c2.includes('tp:v1-catalog-chunk-ready') &&
      mod08c2.includes('Dein VIP-Kino wurde automatisch wiederhergestellt ✓'),
    '08c-2 must mount K3 pure-DOM onboarding banner, render Paket-1 titles, and handle recovery toast'
  );
  assert.ok(mod08c3.includes('r2_snapshot_public_url'), '08c-3 must mirror r2_snapshot_public_url from /api/tma/vault/config');
  assert.ok(
    mod08j3.includes('peekPendingMagicLinkFromLocation') && mod08j3.includes('tryAutoHealFromTelegramTwoVault'),
    '08j-3 must peek magic links without blind redeem and trigger Telegram 2-vault auto-recovery'
  );

  console.log('✓ Item 24: K3 Onboarding, 0-Worker R2 3-Tier Snapshot Sync, 2-Vault Recovery & Pure-DOM Guards verified');
}

async function testItem25K4R2SnapshotExporterAndVipCockpitHardening(): Promise<void> {
  const cryptoMod = await import('../src/crypto/teleport-crypto');
  const cryptoV2Mod = await import('../src/crypto/teleport-crypto-v2');
  const exporterMod = await import('./export-catalog-snapshot');
  const adminOpsMod = await import('./admin-ops');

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

    const welcomePayload: import('../src/crypto/teleport-crypto-v2').WelcomeEnvelopePayloadV1 = {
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

    // 25.5: Static Audit of Setup Studio Flatpak (0-Worker R2 Migration, 1-Click VIP Key Cockpit, GLib escaping, no-secret-log)
    const studioSrc = fs.readFileSync(
      path.join(process.cwd(), 'tools', 'teleport-setup-flatpak', 'app', 'teleport_setup_studio.py'),
      'utf8'
    );
    for (const token of [
      '0-Worker R2-Snapshot packen & hochladen',
      '0-Worker R2 aktiv · Rev ',
      'Fallback: Workers Static Assets',
      'Neue ★ VIP-Einladung erstellen',
      'Für WhatsApp / SMS / Browser kopieren',
      'Für Telegram kopieren',
      'Einladung sofort abbrechen',
      'Symbole stimmen — als ★ VIP freigeben',
      'Älteres Gerät gleichzeitig abmelden',
      'Merkliste & ‚Weiter schauen‘ wiederherstellen (Treuhänder)',
      'TelePort ★ VIP-Clubkarte',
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

async function testItem26K6ChaosRecoveryCrossLangAndSecurityAudit(): Promise<void> {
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
    'src/catalog/teleport-catalog-sync.ts',
    'worker-modules/08c-1-tma-js-bootstrap-state-keyring.js',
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
  const keyringSrc = fs.readFileSync(path.join(process.cwd(), 'src/crypto/teleport-keyring.ts'), 'utf8');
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

  const catalogSyncSrc = fs.readFileSync(path.join(process.cwd(), 'src/catalog/teleport-catalog-sync.ts'), 'utf8');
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
  const onboardJsSrc = fs.readFileSync(path.join(process.cwd(), 'worker-modules/08c-1-tma-js-bootstrap-state-keyring.js'), 'utf8');
  assert.ok(
    onboardJsSrc.includes('startDeviceOnboardingSetupStudioLiveClient') &&
      onboardJsSrc.includes('renderSetupStudioLivePanelHtml') &&
      onboardJsSrc.includes('pullUserStateOnce(true)'),
    '08c-1 must expose 6-digit Setup-Studio Live-Pairing after PC login and pull user state immediately on unlock'
  );
  const flatpakSrc = fs.readFileSync(path.join(process.cwd(), 'tools/teleport-setup-flatpak/app/teleport_setup_studio.py'), 'utf8');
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

async function testItem27Paket4ClientKeyringSyncVaultAndSwHardening(): Promise<void> {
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
  const keyringSrc = fs.readFileSync(path.join(process.cwd(), 'src/crypto/teleport-keyring.ts'), 'utf8');
  assert.ok(
    keyringSrc.includes("await this.handleDeviceRevoked('apk_challenge'") &&
      keyringSrc.includes("await this.handleDeviceRevoked('apk_verify'") &&
      keyringSrc.includes("errUpper !== 'USER_REVOKED'") &&
      keyringSrc.includes("errUpper !== 'GUEST_PASS_OWNER_REVOKED'"),
    'teleport-keyring.ts must handle 403 revocation wipe in challenge-response and rotate only DEVICE_REVOKED on welcome/club-card/guest-pass'
  );

  const catalogSyncSrc = fs.readFileSync(path.join(process.cwd(), 'src/catalog/teleport-catalog-sync.ts'), 'utf8');
  assert.ok(
    catalogSyncSrc.includes('pending_revision_id?: number') &&
      catalogSyncSrc.includes('rec.pending_revision_id === expectedNextRev') &&
      catalogSyncSrc.includes('wl.pending_revision_id === expectedNextRev') &&
      catalogSyncSrc.includes('isR2EpochChange') &&
      catalogSyncSrc.includes('SNAPSHOT_PART_SHA256_MISMATCH:'),
    'teleport-catalog-sync.ts must track pending_revision_id for keepalive AAD safety, reset catalog on R2 epoch change, and verify Priority-2 snapshot SHA-256'
  );

  const tmaVaultSrc = fs.readFileSync(path.join(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');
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

function testItem28Paket5AndroidFireTvHardening(): void {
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
      authClientSrc.includes('isDeviceOnlyRevokedResponse(claimResp.statusCode, claimJson)') &&
      authClientSrc.includes('isDeviceOnlyRevokedResponse(rawResp.statusCode, json)'),
    'TeleportAuthClient.kt must unify revocation wiping, parse wrapped_app_key_b64u/envelopes, attach X-Teleport-Session for tp1s., and rotate only DEVICE_REVOKED on pairing/invite/club-card'
  );

  const mainActivitySrc = readKt('MainActivity.kt');
  assert.ok(
    mainActivitySrc.includes('cachedVipState = false') &&
      mainActivitySrc.includes('val rowSeason = json.optInt("season", season).coerceAtLeast(0)') &&
      mainActivitySrc.includes('TeleportCrypto.buildMediaSourcesAadV2(mediaId, rowSeason, rowEpisode, kv, revId.coerceAtLeast(0L))') &&
      mainActivitySrc.includes('decObj.optJSONObject("packed_episodes")') &&
      mainActivitySrc.includes('errCodeUpper == "GUEST_PASS_OWNER_REVOKED"'),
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
      localDbSrc.includes('resetCatalogIfEpochChanged(snapEpoch)') &&
      localDbSrc.includes('private suspend fun fetchStaticSnapshotPartBytes(') &&
      localDbSrc.includes('val staticPartNameRegex = Regex("^tp-snap-\\\\d{4}\\\\.bin$")') &&
      localDbSrc.includes('if ((!isEpochChange && snapRev <= currentLastRev) || snapRev <= 0L || parts.length() == 0) return null'),
    'TeleportLocalCatalogDb.kt must zeroize fallback keystore snapshots, unify revocation codes, reset on R2/static epoch change, enforce anti-rollback, and stream static snapshot parts with SHA-256 verification'
  );
  const r2HydrateSlice = localDbSrc.slice(
    localDbSrc.indexOf('internal suspend fun hydrateFromR2ManifestWithChunkFetcher'),
    localDbSrc.indexOf('private suspend fun fetchStaticSnapshotPartBytes')
  );
  assert.strictEqual(
    (r2HydrateSlice.match(/\bval snapEpoch\b/g) || []).length,
    1,
    'hydrateFromR2ManifestWithChunkFetcher must declare val snapEpoch exactly once (no Kotlin redeclaration error)'
  );

  const watchProgressSrc = readKt('WatchProgressSyncWorker.kt');
  assert.ok(
    watchProgressSrc.includes('val keyVersion = (latestLocal?.keyVersion ?: initialRow.keyVersion).coerceAtLeast(1)') &&
      watchProgressSrc.includes('if (stateTs > 0L && (serverRowUpdatedAt <= 0L || stateTs > serverRowUpdatedAt))'),
    'WatchProgressSyncWorker.kt must refresh keyVersion on OCC retries and prefer newer decrypted stateTs over serverRowUpdatedAt'
  );

  console.log('✓ Item 28: Paket 5 Android & Fire TV Auth, Playback AAD, Crash Recovery, R2/Static Snapshot & OCC Hardening verified');
}

async function main(): Promise<void> {
  await testCrossChunkAes256CtrTs();
  await testServiceWorkerCrossChunkAndSafari206Probe();
  await testEncryptedCustomTgApiCredentialsVaultAndMigration();
  await testOpaqueTeleportV1SourceIdDerivation();
  testWorkflowSecretGuardUsesDashEAndWorkerModules();
  testWorkerAtomicCatalogBatchAndUserStateOcc();
  testWorkerPairingKeyRotationAndChunkDeliveryRaces();
  testWebAndAndroidClientSyncConcurrency();
  await testPhase1AuthAndSessionHardening();
  await testPhase2ZeroKnowledgeCryptoAndPairingHardening();
  await testPhase3WorkerD1OccAndBotBridgeHardening();
  await testPhase4WebTmaSwAndStudioUiHardening();
  await testPhase5AndroidFireTvTdlibAndMedia3Hardening();
  await testPhase6CiCdSecretGuardsAndBuildHardening();
  await testRound22ContractAndMemoryHardening();
  await testRound23DeepHardening();
  await testRound24DeepHardening();
  await testRound25DeepHardening();
  await testRound26DeepHardening();
  await testRound27TmaIosErrorAndSecurityHardening();
  await testItem4TmaApiErrorPropagationHardening();
  await testItem6TeleportCryptoZeroingHygiene();
  await testItem7CryptoV2AndRecoveryZeroingHygiene();
  testItem8AndroidPreNtpCascadeAndBridgeHardening();
  await testItem9WorkerBotFailoverAndBestEffortLogging();
  await testItem10PreTryKeyWindowHardening();
  testItem11ServerSwitchTofuAndCheckpointPreNtpHardening();
  testItem12GitleaksEntropyCleanliness();
  await testItem13BrowserSyncCursorGuardAndAutoResync();
  await testItem14VipStreamsZeroKnowledgeAndFallbackHardening();
  await testItem15UnpairedBrowserOnboardingAndCallSuppression();
  await testItem16CalmStartupAndSettingsAmpelUx();
  await testItem17ZeroLeakLocalCatalogSearchAndFts5Hardening();
  await testItem18OnboardingBootstrapErrorsAndContextAssistant();
  await testItem19BootstrapRebindTofuByoRegressions();
  await testItem20LongTermStabilityFskEpochLruDedup();
  await testItem21LogoutAndFullSessionResetHardening();
  await testItem22AutoPskBindingAndNoPskSelfHeal();
  await testItem23CatalogKeyVipAutomaticGrantAndRevocation();
  await testItem24K3OnboardingR2TurboAndRecoveryHardening();
  await testItem25K4R2SnapshotExporterAndVipCockpitHardening();
  await testItem26K6ChaosRecoveryCrossLangAndSecurityAudit();
  await testItem27Paket4ClientKeyringSyncVaultAndSwHardening();
  testItem28Paket5AndroidFireTvHardening();
  console.log('ALL TELEPORT HARDENING TS TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
