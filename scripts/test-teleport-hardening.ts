import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import {
  computeCtrCounterBlock,
  hexToBytes,
  xcryptCtrChunkAtOffset,
} from '../src/crypto/teleport-crypto';

const CHUNK_200MB = 200 * 1024 * 1024; // 209_715_200 bytes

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

async function main(): Promise<void> {
  await testCrossChunkAes256CtrTs();
  await testServiceWorkerCrossChunkAndSafari206Probe();
  console.log('ALL TELEPORT HARDENING TS TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
