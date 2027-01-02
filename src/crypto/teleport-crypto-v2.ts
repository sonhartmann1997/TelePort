import { ed25519, x25519 } from '@noble/curves/ed25519';
import { deflateSync, Inflate } from 'fflate';

/**
 * TelePort V1.4-Final (Phase 0) — Canonical V2 Cryptography Primitives (WebCrypto + Noble).
 * Single Source of Truth: docs/CONTRACT.md (V1.4-Final).
 * Bit-identical with Kotlin TeleportCryptoV2.kt (Conscrypt + Google Tink).
 */

export const ENVELOPE_VERSION_V2 = 0x02;
export const GCM_SALT_BYTES = 16;
export const GCM_NONCE_BYTES = 12;
export const GCM_KCOMMIT_BYTES = 16;
export const GCM_TAG_BITS = 128;
export const GCM_TAG_BYTES = 16;
export const BUCKET_SIZE_CATALOG = 1024;
export const BUCKET_SIZE_USER_STATE = 4096;

export const SLAB_HEADER_SIZE = 8192;
export const SLAB_SLOT_SIZE = 1048576; // 1 MiB
export const SLAB_SLOTS_PER_SLAB = 192;
export const SLAB_PAYLOAD_SIZE = SLAB_SLOTS_PER_SLAB * SLAB_SLOT_SIZE; // 201,326,592
export const SLAB_TOTAL_SIZE = SLAB_HEADER_SIZE + SLAB_PAYLOAD_SIZE; // 201,334,784
export const SLAB_MAGIC = 'TPS1';
export const SLAB_FORMAT_VERSION_V1 = 0x01;
export const SLAB_HASH_ALG_SHA256 = 0x01;

export const RAW_KEY_BYTES = 32;
export const RAW_KEY_B64U_LENGTH = 43;

export const MAX_LOGICAL_OFFSET = 0x7fffffffffffffffn; // Matches Kotlin signed 64-bit Long.MAX_VALUE

const CONTRACT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const RAW_KEY_B64U_REGEX = /^[A-Za-z0-9_-]{43}$/;
const HEX_32_LOWER_REGEX = /^[0-9a-f]{32}$/;
const HEX_64_LOWER_REGEX = /^[0-9a-f]{64}$/;
const ZERO_32 = new Uint8Array(32);

const textEncoder = new TextEncoder();
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true });

// ============================================================================
// 1. Encoding, Validation & Constant-Time Helpers (§0)
// ============================================================================

export function utf8ToBytes(value: string): Uint8Array {
  return textEncoder.encode(value);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  try {
    return textDecoderStrict.decode(bytes);
  } catch {
    throw new Error('GCM_V2_INVALID_UTF8');
  }
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function withExactSecretBuffer<T>(
  bytes: Uint8Array,
  fn: (buf: ArrayBuffer) => Promise<T>
): Promise<T> {
  const buf = toArrayBuffer(bytes);
  try {
    return await fn(buf);
  } finally {
    new Uint8Array(buf).fill(0);
  }
}

const HEX_ENCODE_LUT: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += HEX_ENCODE_LUT[bytes[i]];
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256BytesSync(input: Uint8Array | string): Uint8Array {
  const msg = typeof input === 'string' ? utf8ToBytes(input) : input;
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg, 0);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function sha256HexSync(input: Uint8Array | string): string {
  return bytesToHex(sha256BytesSync(input));
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const B64U_ENCODE_CODES = new Uint8Array(64);
{
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < 64; i++) B64U_ENCODE_CODES[i] = chars.charCodeAt(i);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';
  const rem = len % 3;
  const fullLen = len - rem;
  const outLen = ((fullLen / 3) << 2) + (rem === 0 ? 0 : rem + 1);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < fullLen; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out[o++] = B64U_ENCODE_CODES[(n >>> 18) & 63];
    out[o++] = B64U_ENCODE_CODES[(n >>> 12) & 63];
    out[o++] = B64U_ENCODE_CODES[(n >>> 6) & 63];
    out[o++] = B64U_ENCODE_CODES[n & 63];
  }
  if (rem === 1) {
    const b0 = bytes[fullLen];
    out[o++] = B64U_ENCODE_CODES[b0 >>> 2];
    out[o] = B64U_ENCODE_CODES[(b0 & 0x03) << 4];
  } else if (rem === 2) {
    const b0 = bytes[fullLen];
    const b1 = bytes[fullLen + 1];
    out[o++] = B64U_ENCODE_CODES[b0 >>> 2];
    out[o++] = B64U_ENCODE_CODES[((b0 & 0x03) << 4) | (b1 >>> 4)];
    out[o] = B64U_ENCODE_CODES[(b1 & 0x0f) << 2];
  }
  return textDecoderStrict.decode(out);
}

const B64U_DECODE_LUT = new Int8Array(128).fill(-1);
for (let i = 0; i < 26; i++) {
  B64U_DECODE_LUT[65 + i] = i; // 'A'-'Z'
  B64U_DECODE_LUT[97 + i] = 26 + i; // 'a'-'z'
}
for (let i = 0; i < 10; i++) {
  B64U_DECODE_LUT[48 + i] = 52 + i; // '0'-'9'
}
B64U_DECODE_LUT[45] = 62; // '-'
B64U_DECODE_LUT[95] = 63; // '_'

export function base64UrlToBytes(b64u: string): Uint8Array {
  const len = b64u.length;
  const mod = len & 3;
  if (mod === 1) {
    for (let i = 0; i < len; i++) {
      const c = b64u.charCodeAt(i);
      if (c > 127 || B64U_DECODE_LUT[c] < 0) {
        throw new Error('Invalid unpadded Base64URL characters');
      }
    }
    throw new Error('Invalid Base64URL length');
  }
  if (len === 0) {
    return new Uint8Array(0);
  }
  const fullLen = len - mod;
  const outLen = (fullLen >>> 2) * 3 + (mod === 0 ? 0 : mod - 1);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < fullLen; i += 4) {
    const c0 = b64u.charCodeAt(i);
    const c1 = b64u.charCodeAt(i + 1);
    const c2 = b64u.charCodeAt(i + 2);
    const c3 = b64u.charCodeAt(i + 3);
    if ((c0 | c1 | c2 | c3) > 127) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    const v0 = B64U_DECODE_LUT[c0];
    const v1 = B64U_DECODE_LUT[c1];
    const v2 = B64U_DECODE_LUT[c2];
    const v3 = B64U_DECODE_LUT[c3];
    if ((v0 | v1 | v2 | v3) < 0) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    out[o++] = (v0 << 2) | (v1 >>> 4);
    out[o++] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
    out[o++] = ((v2 & 0x03) << 6) | v3;
  }
  if (mod === 2) {
    const c0 = b64u.charCodeAt(fullLen);
    const c1 = b64u.charCodeAt(fullLen + 1);
    if ((c0 | c1) > 127) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    const v0 = B64U_DECODE_LUT[c0];
    const v1 = B64U_DECODE_LUT[c1];
    if ((v0 | v1) < 0) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    // RFC 4648 §3.5: Reject non-canonical trailing bits (prevents Base64URL malleability)
    if ((v1 & 0x0f) !== 0) {
      throw new Error('Non-canonical Base64URL trailing bits');
    }
    out[o] = (v0 << 2) | (v1 >>> 4);
  } else if (mod === 3) {
    const c0 = b64u.charCodeAt(fullLen);
    const c1 = b64u.charCodeAt(fullLen + 1);
    const c2 = b64u.charCodeAt(fullLen + 2);
    if ((c0 | c1 | c2) > 127) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    const v0 = B64U_DECODE_LUT[c0];
    const v1 = B64U_DECODE_LUT[c1];
    const v2 = B64U_DECODE_LUT[c2];
    if ((v0 | v1 | v2) < 0) {
      throw new Error('Invalid unpadded Base64URL characters');
    }
    // RFC 4648 §3.5: Reject non-canonical trailing bits (prevents Base64URL malleability)
    if ((v2 & 0x03) !== 0) {
      throw new Error('Non-canonical Base64URL trailing bits');
    }
    out[o++] = (v0 << 2) | (v1 >>> 4);
    out[o] = ((v1 & 0x0f) << 4) | (v2 >>> 2);
  }
  return out;
}

export function assertValidContractId(id: string, label = 'id'): void {
  if (!CONTRACT_ID_REGEX.test(id)) {
    throw new Error(`Invalid ${label}: must match ^[a-zA-Z0-9_-]{1,64}$`);
  }
}

/**
 * Strict 32-byte raw public key validator (§0.6):
 * - Must be exact 43 unpadded Base64URL chars (never 44-byte X.509 SPKI DER).
 * - Decoded byte length must be exact 32 bytes.
 * - Must have zero trailing padding bits (enforced by base64UrlToBytes).
 */
export function decodeRawPublicKey32(b64u: string, label = 'public_key'): Uint8Array {
  if (typeof b64u !== 'string' || b64u.length !== RAW_KEY_B64U_LENGTH || !RAW_KEY_B64U_REGEX.test(b64u)) {
    throw new Error(`Invalid ${label}: must be 43 unpadded Base64URL chars (32 raw bytes, never SPKI DER)`);
  }
  const raw = base64UrlToBytes(b64u);
  if (raw.byteLength !== RAW_KEY_BYTES) {
    throw new Error(`Invalid ${label}: expected ${RAW_KEY_BYTES} bytes, got ${raw.byteLength}`);
  }
  return raw;
}

export function assertRawKeyBytes32(bytes: Uint8Array, label = 'key'): void {
  if (bytes.byteLength !== RAW_KEY_BYTES) {
    throw new Error(`Invalid ${label}: expected ${RAW_KEY_BYTES} raw bytes, got ${bytes.byteLength}`);
  }
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  const subtleAny = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBufferView | ArrayBuffer, y: ArrayBufferView | ArrayBuffer) => boolean;
  };
  if (typeof subtleAny.timingSafeEqual === 'function') {
    return subtleAny.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(data));
  return new Uint8Array(digest);
}

export async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await withExactSecretBuffer(key, (keyBuf) =>
    crypto.subtle.importKey('raw', keyBuf, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  );
  const mac = await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(data));
  return new Uint8Array(mac);
}

export async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  lengthBytes: number
): Promise<Uint8Array> {
  if (ikm.byteLength === 0) {
    throw new Error('Invalid HKDF IKM: must be non-empty');
  }
  if (!Number.isInteger(lengthBytes) || lengthBytes < 1 || lengthBytes > 255 * 32) {
    throw new Error(`Invalid HKDF length: ${lengthBytes}`);
  }
  const baseKey = await withExactSecretBuffer(ikm, (ikmBuf) =>
    crypto.subtle.importKey('raw', ikmBuf, 'HKDF', false, ['deriveBits'])
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(info),
    },
    baseKey,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

// ============================================================================
// 2. AES-256-CTR & aes-256-ctr-v2 (Vectors A & B, §3.1)
// ============================================================================

export interface CtrSeekParams {
  logicalOffset: bigint;
  blockIndex: bigint;
  intraBlockSkip: number;
  counterBlock: Uint8Array;
}

export function computeCtrSeekParams(initialIv16: Uint8Array, logicalOffset: bigint): CtrSeekParams {
  if (initialIv16.byteLength !== 16) {
    throw new Error(`Invalid AES-CTR IV length: expected 16, got ${initialIv16.byteLength}`);
  }
  if (logicalOffset < 0n || logicalOffset > MAX_LOGICAL_OFFSET) {
    throw new Error('logicalOffset must be in [0, 2^63 - 1]');
  }
  // Contract §3.1: BigInt >> 4n (NEVER JS >>> which truncates to 32-bit!)
  const blockIndex = logicalOffset >> 4n;
  const intraBlockSkip = Number(logicalOffset & 0xfn);

  let ivBig = 0n;
  for (let i = 0; i < 16; i++) {
    ivBig = (ivBig << 8n) | BigInt(initialIv16[i]);
  }
  const mask128 = (1n << 128n) - 1n;
  const counterBig = (ivBig + blockIndex) & mask128;

  const counterBlock = new Uint8Array(16);
  let tmp = counterBig;
  for (let i = 15; i >= 0; i--) {
    counterBlock[i] = Number(tmp & 0xffn);
    tmp >>= 8n;
  }

  return { logicalOffset, blockIndex, intraBlockSkip, counterBlock };
}

export async function xcryptCtrAtOffset(
  key32: Uint8Array,
  initialIv16: Uint8Array,
  logicalOffset: bigint,
  data: Uint8Array
): Promise<Uint8Array> {
  assertRawKeyBytes32(key32, 'ctr_key');
  const { counterBlock, intraBlockSkip } = computeCtrSeekParams(initialIv16, logicalOffset);
  if (BigInt(data.byteLength) > MAX_LOGICAL_OFFSET - logicalOffset) {
    throw new Error('CTR range exceeds 64-bit signed offset limit');
  }
  if (data.byteLength === 0) return new Uint8Array(0);

  let paddedInput: Uint8Array | null = null;
  let encryptedToZero: Uint8Array | null = null;
  try {
    const cryptoKey = await withExactSecretBuffer(key32, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-CTR' }, false, ['encrypt'])
    );

    const inputBytes =
      intraBlockSkip === 0
        ? data
        : (() => {
            const buf = new Uint8Array(intraBlockSkip + data.byteLength);
            buf.set(data, intraBlockSkip);
            paddedInput = buf;
            return buf;
          })();

    // Contract §3.1: WebCrypto length: 128 matches full 128-bit BE Conscrypt AES/CTR/NoPadding
    const encrypted = new Uint8Array(
      await withExactSecretBuffer(inputBytes, (inputBuf) =>
        crypto.subtle.encrypt(
          { name: 'AES-CTR', counter: toArrayBuffer(counterBlock), length: 128 },
          cryptoKey,
          inputBuf
        )
      )
    );
    if (intraBlockSkip === 0) {
      return encrypted;
    }
    encryptedToZero = encrypted;
    return encrypted.slice(intraBlockSkip);
  } finally {
    if (paddedInput) paddedInput.fill(0);
    if (encryptedToZero) encryptedToZero.fill(0);
  }
}

export interface MediaCtrV2Material {
  encKey: Uint8Array;
  nonce8: Uint8Array;
  streamIv: Uint8Array;
  keyCheckValue: Uint8Array;
}

export async function deriveMediaCtrV2Material(
  mediaMasterKey32: Uint8Array,
  sourceSalt16: Uint8Array
): Promise<MediaCtrV2Material> {
  assertRawKeyBytes32(mediaMasterKey32, 'media_master_key');
  if (sourceSalt16.byteLength !== 16) {
    throw new Error(`Invalid source_salt length: expected 16, got ${sourceSalt16.byteLength}`);
  }
  let encKey: Uint8Array | null = null;
  let nonce8: Uint8Array | null = null;
  let streamIv: Uint8Array | null = null;
  let kcvFull: Uint8Array | null = null;
  let succeeded = false;
  try {
    encKey = await hkdfSha256(mediaMasterKey32, sourceSalt16, utf8ToBytes('teleport:v1:media-ctr:key'), 32);
    nonce8 = await hkdfSha256(mediaMasterKey32, sourceSalt16, utf8ToBytes('teleport:v1:media-ctr:nonce'), 8);
    streamIv = new Uint8Array(16);
    streamIv.set(nonce8, 0);

    kcvFull = await hmacSha256(mediaMasterKey32, concatBytes(utf8ToBytes('teleport:v1:kcv:'), sourceSalt16));
    const keyCheckValue = kcvFull.slice(0, 16);
    succeeded = true;

    return { encKey, nonce8, streamIv, keyCheckValue };
  } finally {
    if (kcvFull) kcvFull.fill(0);
    if (!succeeded) {
      if (encKey) encKey.fill(0);
      if (nonce8) nonce8.fill(0);
      if (streamIv) streamIv.fill(0);
    }
  }
}

export async function verifyKeyCheckValue(
  mediaMasterKey32: Uint8Array,
  sourceSalt16: Uint8Array,
  expectedKcv16: Uint8Array
): Promise<boolean> {
  assertRawKeyBytes32(mediaMasterKey32, 'media_master_key');
  if (sourceSalt16.byteLength !== 16) {
    throw new Error(`Invalid source_salt length: expected 16, got ${sourceSalt16.byteLength}`);
  }
  if (expectedKcv16.byteLength !== 16) return false;
  const kcvFull = await hmacSha256(mediaMasterKey32, concatBytes(utf8ToBytes('teleport:v1:kcv:'), sourceSalt16));
  try {
    return timingSafeEqualBytes(kcvFull.subarray(0, 16), expectedKcv16);
  } finally {
    kcvFull.fill(0);
  }
}

// ============================================================================
// 3. 8-KiB Slab Header, 1-MiB Slot Hashes & slab_root (Vector C, §2.1)
// ============================================================================

export async function computeSlabSlotHash(
  slabId16: Uint8Array,
  slotIndex: number,
  slotCiphertext1MiB: Uint8Array
): Promise<Uint8Array> {
  if (slabId16.byteLength !== 16) {
    throw new Error(`Invalid slab_id length: expected 16, got ${slabId16.byteLength}`);
  }
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= SLAB_SLOTS_PER_SLAB) {
    throw new Error(`Invalid slot index: ${slotIndex}`);
  }
  if (slotCiphertext1MiB.byteLength !== SLAB_SLOT_SIZE) {
    throw new Error(`Invalid slot ciphertext size: expected ${SLAB_SLOT_SIZE}, got ${slotCiphertext1MiB.byteLength}`);
  }
  const slotBe = new Uint8Array([(slotIndex >>> 8) & 0xff, slotIndex & 0xff]);
  const prefix = utf8ToBytes('teleport:v1:slot:');
  return sha256(concatBytes(prefix, slabId16, slotBe, slotCiphertext1MiB));
}

export function buildSlabHeader8KiB(slabId16: Uint8Array, slotHashes192: Uint8Array[]): Uint8Array {
  if (slabId16.byteLength !== 16) {
    throw new Error(`Invalid slab_id length: expected 16, got ${slabId16.byteLength}`);
  }
  if (slotHashes192.length !== SLAB_SLOTS_PER_SLAB) {
    throw new Error(`Expected ${SLAB_SLOTS_PER_SLAB} slot hashes, got ${slotHashes192.length}`);
  }

  const header = new Uint8Array(SLAB_HEADER_SIZE); // zero-initialized (reserved bytes 6176..8191 = 0x00)
  const view = new DataView(header.buffer);

  // 0..3: magic "TPS1"
  header.set(utf8ToBytes(SLAB_MAGIC), 0);
  // 4: format_version = 0x01
  header[4] = SLAB_FORMAT_VERSION_V1;
  // 5: hash_alg = 0x01 (SHA-256)
  header[5] = SLAB_HASH_ALG_SHA256;
  // 6..7: slot_count = u16_be(192)
  view.setUint16(6, SLAB_SLOTS_PER_SLAB, false);
  // 8..11: slot_size = u32_be(1048576)
  view.setUint32(8, SLAB_SLOT_SIZE, false);
  // 12..27: slab_id (16 B)
  header.set(slabId16, 12);
  // 28..31: flags = u32_be(0)
  view.setUint32(28, 0, false);

  // 32..6175: 192 x 32-byte slot_hashes
  for (let i = 0; i < SLAB_SLOTS_PER_SLAB; i++) {
    const h = slotHashes192[i];
    if (h.byteLength !== 32) {
      throw new Error(`Invalid slot_hashes[${i}] length: expected 32, got ${h.byteLength}`);
    }
    header.set(h, 32 + i * 32);
  }
  return header;
}

export async function computeSlabRoot(header8KiB: Uint8Array): Promise<Uint8Array> {
  if (header8KiB.byteLength !== SLAB_HEADER_SIZE) {
    throw new Error(`Invalid slab header length: expected ${SLAB_HEADER_SIZE}, got ${header8KiB.byteLength}`);
  }
  return sha256(concatBytes(utf8ToBytes('teleport:v1:slab:'), header8KiB));
}

export async function verifySlabHeader8KiB(
  header8KiB: Uint8Array,
  expectedSlabIdHex: string,
  expectedSlabRootHex: string
): Promise<Uint8Array[]> {
  if (header8KiB.byteLength !== SLAB_HEADER_SIZE) {
    throw new Error('SLAB_HEADER_INVALID_SIZE');
  }
  if (!HEX_64_LOWER_REGEX.test(expectedSlabRootHex)) {
    throw new Error('SLAB_ROOT_MISMATCH');
  }
  const expectedRoot = hexToBytes(expectedSlabRootHex);
  const actualRoot = await computeSlabRoot(header8KiB);
  if (!timingSafeEqualBytes(actualRoot, expectedRoot)) {
    throw new Error('SLAB_ROOT_MISMATCH');
  }

  const view = new DataView(header8KiB.buffer, header8KiB.byteOffset, header8KiB.byteLength);
  if (
    header8KiB[0] !== 0x54 ||
    header8KiB[1] !== 0x50 ||
    header8KiB[2] !== 0x53 ||
    header8KiB[3] !== 0x31
  ) {
    throw new Error('SLAB_MAGIC_MISMATCH');
  }
  if (header8KiB[4] !== SLAB_FORMAT_VERSION_V1) throw new Error('SLAB_VERSION_UNSUPPORTED');
  if (header8KiB[5] !== SLAB_HASH_ALG_SHA256) throw new Error('SLAB_HASH_ALG_UNSUPPORTED');
  if (view.getUint16(6, false) !== SLAB_SLOTS_PER_SLAB) throw new Error('SLAB_SLOT_COUNT_MISMATCH');
  if (view.getUint32(8, false) !== SLAB_SLOT_SIZE) throw new Error('SLAB_SLOT_SIZE_MISMATCH');
  if (view.getUint32(28, false) !== 0) throw new Error('SLAB_FLAGS_NON_ZERO');

  // Contract §2.1: reserved bytes 6176..8191 must be 0x00
  let reservedOr = 0;
  for (let i = 6176; i < SLAB_HEADER_SIZE; i++) {
    reservedOr |= header8KiB[i];
  }
  if (reservedOr !== 0) throw new Error('SLAB_RESERVED_NON_ZERO');

  if (!HEX_32_LOWER_REGEX.test(expectedSlabIdHex)) {
    throw new Error('SLAB_ID_MISMATCH');
  }
  const expectedSlabId = hexToBytes(expectedSlabIdHex);
  const headerSlabId = header8KiB.subarray(12, 28);
  if (!timingSafeEqualBytes(headerSlabId, expectedSlabId)) {
    throw new Error('SLAB_ID_MISMATCH');
  }

  const slotHashes: Uint8Array[] = [];
  for (let i = 0; i < SLAB_SLOTS_PER_SLAB; i++) {
    slotHashes.push(header8KiB.slice(32 + i * 32, 32 + (i + 1) * 32));
  }
  return slotHashes;
}

export async function verifySlabSlot1MiB(
  slabId16: Uint8Array,
  slotIndex: number,
  slotCiphertext1MiB: Uint8Array,
  expectedSlotHash32: Uint8Array
): Promise<void> {
  if (expectedSlotHash32.byteLength !== 32) {
    throw new Error('SLAB_SLOT_HASH_MISMATCH');
  }
  const actual = await computeSlabSlotHash(slabId16, slotIndex, slotCiphertext1MiB);
  if (!timingSafeEqualBytes(actual, expectedSlotHash32)) {
    throw new Error('SLAB_SLOT_HASH_MISMATCH');
  }
}

export interface SlabExtentDescriptor {
  slabId: string;
  slabRootHex: string;
  slotStart: number;
  slotCount: number;
}

/**
 * Contract §2.2 Anti-Truncation & Bounds Validator for media_sources extents[].
 * Verifies exact slot coverage: totalSlots * 1 MiB >= realTotalSize && < realTotalSize + 1 MiB.
 */
export function validateSlabExtents(extents: SlabExtentDescriptor[], realTotalSize: bigint): bigint {
  if (realTotalSize <= 0n || realTotalSize > MAX_LOGICAL_OFFSET) {
    throw new Error('SLAB_EXTENTS_INVALID_TOTAL_SIZE');
  }
  if (!Array.isArray(extents) || extents.length === 0) {
    throw new Error('SLAB_EXTENTS_EMPTY');
  }
  let totalSlots = 0n;
  const slabRoots = new Map<string, string>();
  const slabUsedSlots = new Map<string, Uint8Array>();

  for (let i = 0; i < extents.length; i++) {
    const ext = extents[i];
    if (!HEX_32_LOWER_REGEX.test(ext.slabId)) {
      throw new Error('SLAB_EXTENT_INVALID_SLAB_ID');
    }
    if (!HEX_64_LOWER_REGEX.test(ext.slabRootHex)) {
      throw new Error('SLAB_EXTENT_INVALID_SLAB_ROOT');
    }
    if (
      !Number.isInteger(ext.slotStart) ||
      !Number.isInteger(ext.slotCount) ||
      ext.slotStart < 0 ||
      ext.slotStart >= SLAB_SLOTS_PER_SLAB ||
      ext.slotCount < 1 ||
      ext.slotStart + ext.slotCount > SLAB_SLOTS_PER_SLAB
    ) {
      throw new Error('SLAB_EXTENT_SLOT_BOUNDS_INVALID');
    }
    const existingRoot = slabRoots.get(ext.slabId);
    if (existingRoot !== undefined && existingRoot !== ext.slabRootHex) {
      throw new Error('SLAB_EXTENT_ROOT_CONFLICT');
    }
    slabRoots.set(ext.slabId, ext.slabRootHex);

    let used = slabUsedSlots.get(ext.slabId);
    if (!used) {
      used = new Uint8Array(SLAB_SLOTS_PER_SLAB);
      slabUsedSlots.set(ext.slabId, used);
    }
    for (let s = ext.slotStart; s < ext.slotStart + ext.slotCount; s++) {
      if (used[s] !== 0) {
        throw new Error('SLAB_EXTENT_SLOT_OVERLAP');
      }
      used[s] = 1;
    }
    totalSlots += BigInt(ext.slotCount);
  }
  const requiredSlots = (realTotalSize - 1n) / BigInt(SLAB_SLOT_SIZE) + 1n;
  if (totalSlots < requiredSlots) {
    throw new Error('SLAB_EXTENTS_TRUNCATED');
  }
  if (totalSlots > requiredSlots) {
    throw new Error('SLAB_EXTENTS_OVERALLOCATED');
  }
  return totalSlots;
}

// ============================================================================
// 4. AES-256-GCM v2 Key-Committing Envelope 0x02 (Vector D, §4.1-4.2)
// ============================================================================

export interface GcmV2KeyMaterial {
  subkey: Uint8Array;
  kcommit: Uint8Array;
}

export interface DecryptGcmV2Options {
  hkdfBaseKey?: CryptoKey;
}

/**
 * Imports a 32-byte master key as a non-extractable WebCrypto HKDF base key
 * so batch decryption loops (e.g. 30k catalog rows) reuse the handle within a
 * single sync call without calling importKey per row.
 */
export async function importGcmV2HkdfBaseKey(masterKey32: Uint8Array): Promise<CryptoKey> {
  assertRawKeyBytes32(masterKey32, 'gcm_master_key');
  return withExactSecretBuffer(masterKey32, (ikmBuf) =>
    crypto.subtle.importKey('raw', ikmBuf, 'HKDF', false, ['deriveBits'])
  );
}

async function deriveGcmV2Okm48(
  masterKey32: Uint8Array,
  salt16: Uint8Array,
  aadBuf: ArrayBuffer,
  hkdfBaseKey?: CryptoKey
): Promise<Uint8Array> {
  if (salt16.byteLength !== GCM_SALT_BYTES) {
    throw new Error(`Invalid salt length: expected ${GCM_SALT_BYTES}, got ${salt16.byteLength}`);
  }
  const baseKey = hkdfBaseKey ?? (await importGcmV2HkdfBaseKey(masterKey32));
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt16),
      info: aadBuf,
    },
    baseKey,
    48 * 8
  );
  return new Uint8Array(bits);
}

export async function deriveGcmV2KeyMaterial(
  masterKey32: Uint8Array,
  salt16: Uint8Array,
  aadUtf8: string,
  hkdfBaseKey?: CryptoKey
): Promise<GcmV2KeyMaterial> {
  if (!hkdfBaseKey) {
    assertRawKeyBytes32(masterKey32, 'gcm_master_key');
  }
  const okm = await deriveGcmV2Okm48(masterKey32, salt16, toArrayBuffer(utf8ToBytes(aadUtf8)), hkdfBaseKey);
  try {
    return {
      subkey: okm.slice(0, 32),
      kcommit: okm.slice(32, 48),
    };
  } finally {
    okm.fill(0);
  }
}

export async function encryptGcmV2Raw(
  subkey32: Uint8Array,
  nonce12: Uint8Array,
  aadUtf8: string,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  assertRawKeyBytes32(subkey32, 'gcm_subkey');
  if (nonce12.byteLength !== GCM_NONCE_BYTES) {
    throw new Error(`Invalid GCM nonce length: expected ${GCM_NONCE_BYTES}, got ${nonce12.byteLength}`);
  }
  const key = await withExactSecretBuffer(subkey32, (subkeyBuf) =>
    crypto.subtle.importKey('raw', subkeyBuf, { name: 'AES-GCM' }, false, ['encrypt'])
  );
  const ct = await withExactSecretBuffer(plaintext, (plainBuf) =>
    crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(nonce12),
        additionalData: toArrayBuffer(utf8ToBytes(aadUtf8)),
        tagLength: GCM_TAG_BITS,
      },
      key,
      plainBuf
    )
  );
  return new Uint8Array(ct);
}

async function decryptGcmV2RawWithAadBuf(
  subkey32: Uint8Array,
  nonce12: Uint8Array,
  aadBuf: ArrayBuffer,
  ciphertextWithTag: Uint8Array
): Promise<Uint8Array> {
  assertRawKeyBytes32(subkey32, 'gcm_subkey');
  if (nonce12.byteLength !== GCM_NONCE_BYTES) {
    throw new Error(`Invalid GCM nonce length: expected ${GCM_NONCE_BYTES}, got ${nonce12.byteLength}`);
  }
  if (ciphertextWithTag.byteLength < GCM_TAG_BYTES) {
    throw new Error('GCM_V2_CIPHERTEXT_TOO_SHORT');
  }
  const key = await withExactSecretBuffer(subkey32, (subkeyBuf) =>
    crypto.subtle.importKey('raw', subkeyBuf, { name: 'AES-GCM' }, false, ['decrypt'])
  );
  const pt = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(nonce12),
      additionalData: aadBuf,
      tagLength: GCM_TAG_BITS,
    },
    key,
    toArrayBuffer(ciphertextWithTag)
  );
  return new Uint8Array(pt);
}

export async function decryptGcmV2Raw(
  subkey32: Uint8Array,
  nonce12: Uint8Array,
  aadUtf8: string,
  ciphertextWithTag: Uint8Array
): Promise<Uint8Array> {
  return decryptGcmV2RawWithAadBuf(
    subkey32,
    nonce12,
    toArrayBuffer(utf8ToBytes(aadUtf8)),
    ciphertextWithTag
  );
}

export function packBucketPaddedDeflate(plaintextUtf8: Uint8Array, bucketSize: number): Uint8Array {
  if (bucketSize !== BUCKET_SIZE_CATALOG && bucketSize !== BUCKET_SIZE_USER_STATE) {
    throw new Error(`Invalid bucketSize: ${bucketSize} (expected 1024 or 4096)`);
  }
  const deflated = deflateSync(plaintextUtf8);
  try {
    const rawLen = 4 + deflated.byteLength;
    const paddedLen = Math.max(bucketSize, Math.ceil(rawLen / bucketSize) * bucketSize);
    const out = new Uint8Array(paddedLen); // zero-filled
    const view = new DataView(out.buffer);
    view.setUint32(0, deflated.byteLength, false);
    out.set(deflated, 4);
    return out;
  } finally {
    deflated.fill(0);
  }
}

export function unpackBucketPaddedDeflate(
  padded: Uint8Array,
  bucketSize: number,
  maxInflateBytes: number
): Uint8Array {
  if (bucketSize !== BUCKET_SIZE_CATALOG && bucketSize !== BUCKET_SIZE_USER_STATE) {
    throw new Error(`Invalid bucketSize: ${bucketSize} (expected 1024 or 4096)`);
  }
  if (!Number.isSafeInteger(maxInflateBytes) || maxInflateBytes <= 0) {
    throw new Error(`Invalid maxInflateBytes: ${maxInflateBytes}`);
  }
  if (padded.byteLength < bucketSize || padded.byteLength % bucketSize !== 0) {
    throw new Error('GCM_V2_PADDING_BUCKET_INVALID');
  }
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const deflateLen = view.getUint32(0, false);
  if (4 + deflateLen > padded.byteLength) {
    throw new Error('GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS');
  }
  // Contract §4.2: every padding byte after 4 + deflateLen MUST be 0x00
  let padOr = 0;
  for (let i = 4 + deflateLen; i < padded.byteLength; i++) {
    padOr |= padded[i];
  }
  if (padOr !== 0) {
    throw new Error('GCM_V2_NON_ZERO_PADDING');
  }

  const deflated = padded.subarray(4, 4 + deflateLen);
  if (deflated.byteLength === 0) {
    throw new Error('GCM_V2_INCOMPLETE_DEFLATE');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const inflater = new Inflate((chunk) => {
      if (!chunk || chunk.byteLength === 0) return;
      total += chunk.byteLength;
      if (total > maxInflateBytes) {
        chunk.fill(0);
        throw new Error(`GCM_V2_INFLATE_LIMIT_EXCEEDED:${maxInflateBytes}`);
      }
      chunks.push(chunk);
    });
    // 256-byte input slices cap RFC-1951 ~1032:1 zip-bomb peak expansion per fflate push() to <= ~256 KiB before ondata aborts
    const sliceSize = 256;
    try {
      for (let pos = 0; pos < deflated.byteLength; pos += sliceSize) {
        const end = Math.min(pos + sliceSize, deflated.byteLength);
        inflater.push(deflated.subarray(pos, end), end >= deflated.byteLength);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('GCM_V2_INFLATE_LIMIT_EXCEEDED:')) {
        throw err;
      }
      throw new Error('GCM_V2_DEFLATE_CORRUPT');
    }
    // Fail-closed: reject incomplete deflate streams and post-EOF trailing garbage bytes inside deflateLen
    const internalInf = inflater as unknown as { s?: { f?: number; p?: number }; p?: Uint8Array };
    if (!internalInf.s || !internalInf.p) {
      throw new Error('GCM_V2_INFLATE_STATE_UNAVAILABLE');
    }
    if (internalInf.s.f !== 1) {
      throw new Error('GCM_V2_INCOMPLETE_DEFLATE');
    }
    const trailingBytes = internalInf.p.byteLength - ((internalInf.s.p ?? 0) > 0 ? 1 : 0);
    if (trailingBytes !== 0) {
      throw new Error('GCM_V2_TRAILING_DEFLATE_BYTES');
    }
    if (chunks.length === 1) {
      return chunks.pop()!;
    }
    return concatBytes(...chunks);
  } finally {
    for (const c of chunks) {
      c.fill(0);
    }
  }
}

export async function encryptGcmV2Envelope(
  plaintextUtf8: string,
  masterKey32: Uint8Array,
  aadUtf8: string,
  bucketSize: number,
  deterministic?: { salt16?: Uint8Array; nonce12?: Uint8Array }
): Promise<string> {
  const salt16 = deterministic?.salt16 ?? crypto.getRandomValues(new Uint8Array(GCM_SALT_BYTES));
  const nonce12 = deterministic?.nonce12 ?? crypto.getRandomValues(new Uint8Array(GCM_NONCE_BYTES));
  let subkey: Uint8Array | null = null;
  let plainBytes: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  try {
    const derived = await deriveGcmV2KeyMaterial(masterKey32, salt16, aadUtf8);
    subkey = derived.subkey;
    const { kcommit } = derived;
    plainBytes = utf8ToBytes(plaintextUtf8);
    padded = packBucketPaddedDeflate(plainBytes, bucketSize);
    const ctWithTag = await encryptGcmV2Raw(subkey, nonce12, aadUtf8, padded);

    const envelope = new Uint8Array(1 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + ctWithTag.byteLength);
    envelope[0] = ENVELOPE_VERSION_V2;
    envelope.set(salt16, 1);
    envelope.set(nonce12, 17);
    envelope.set(kcommit, 29);
    envelope.set(ctWithTag, 45);
    return bytesToBase64Url(envelope);
  } finally {
    if (subkey) subkey.fill(0);
    if (plainBytes) plainBytes.fill(0);
    if (padded) padded.fill(0);
  }
}

export async function decryptGcmV2EnvelopeBytes(
  envelopeInput: string | Uint8Array,
  masterKey32: Uint8Array,
  aadUtf8: string,
  bucketSize: number,
  maxInflateBytes = 512 * 1024,
  options?: DecryptGcmV2Options
): Promise<Uint8Array> {
  if (bucketSize !== BUCKET_SIZE_CATALOG && bucketSize !== BUCKET_SIZE_USER_STATE) {
    throw new Error(`Invalid bucketSize: ${bucketSize} (expected 1024 or 4096)`);
  }
  if (!Number.isSafeInteger(maxInflateBytes) || maxInflateBytes <= 0) {
    throw new Error(`Invalid maxInflateBytes: ${maxInflateBytes}`);
  }
  const raw =
    envelopeInput instanceof Uint8Array
      ? envelopeInput
      : base64UrlToBytes(envelopeInput);
  const minHeaderAndTag = 1 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + GCM_TAG_BYTES;
  if (raw.byteLength < minHeaderAndTag) {
    throw new Error('GCM_V2_ENVELOPE_TOO_SHORT');
  }
  if (raw[0] !== ENVELOPE_VERSION_V2) {
    throw new Error(`GCM_V2_UNEXPECTED_VERSION:${raw[0]}`);
  }
  // Pre-crypto ciphertext bucket-alignment guard (blocks unaligned envelopes before HKDF/GCM)
  const ctPayloadLen = raw.byteLength - minHeaderAndTag;
  if (ctPayloadLen < bucketSize || ctPayloadLen % bucketSize !== 0) {
    throw new Error('GCM_V2_ENVELOPE_UNALIGNED');
  }
  const salt16 = raw.subarray(1, 17);
  const nonce12 = raw.subarray(17, 29);
  const envKcommit = raw.subarray(29, 45);
  const ctWithTag = raw.subarray(45);
  const aadBuf = toArrayBuffer(utf8ToBytes(aadUtf8));

  let okm: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  try {
    okm = await deriveGcmV2Okm48(masterKey32, salt16, aadBuf, options?.hkdfBaseKey);
    const subkey = okm.subarray(0, 32);
    const kcommit = okm.subarray(32, 48);
    // Contract §4.2: Verify kcommit in constant-time BEFORE decrypting!
    if (!timingSafeEqualBytes(envKcommit, kcommit)) {
      throw new Error('GCM_V2_KCOMMIT_MISMATCH');
    }
    padded = await decryptGcmV2RawWithAadBuf(subkey, nonce12, aadBuf, ctWithTag);
    return unpackBucketPaddedDeflate(padded, bucketSize, maxInflateBytes);
  } finally {
    if (okm) okm.fill(0);
    if (padded) padded.fill(0);
  }
}

export async function decryptGcmV2Envelope(
  envelopeInput: string | Uint8Array,
  masterKey32: Uint8Array,
  aadUtf8: string,
  bucketSize: number,
  maxInflateBytes = 512 * 1024,
  options?: DecryptGcmV2Options
): Promise<string> {
  const inflated = await decryptGcmV2EnvelopeBytes(
    envelopeInput,
    masterKey32,
    aadUtf8,
    bucketSize,
    maxInflateBytes,
    options
  );
  try {
    return bytesToUtf8(inflated);
  } finally {
    inflated.fill(0);
  }
}

// ============================================================================
// 5. 2-Stage PQ PSK (user_psk -> device_psk), X25519 Dual-Combiner & Ed25519
//    (Vector E & Raw Key Invariants, §5.1-5.2)
// ============================================================================

export async function deriveDevicePsk(
  userPsk32: Uint8Array,
  userHash: string,
  deviceId: string
): Promise<Uint8Array> {
  assertRawKeyBytes32(userPsk32, 'user_psk');
  assertValidContractId(userHash, 'user_hash');
  assertValidContractId(deviceId, 'device_id');
  return hkdfSha256(
    userPsk32,
    utf8ToBytes('tp-v2-device-psk'),
    utf8ToBytes(`${userHash}|${deviceId}`),
    32
  );
}

const X25519_LOW_ORDER_CANONICAL_POINTS: Uint8Array[] = [
  hexToBytes('0000000000000000000000000000000000000000000000000000000000000000'),
  hexToBytes('0100000000000000000000000000000000000000000000000000000000000000'),
  hexToBytes('e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800'),
  hexToBytes('5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157'),
  hexToBytes('ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'),
];

function isNonCanonicalX25519U(pub32: Uint8Array): boolean {
  // Canonical X25519 u-coordinate MUST have bit 255 == 0 and u < p = 2^255 - 19
  if ((pub32[31] & 0x80) !== 0) return true;
  if (pub32[31] !== 0x7f) return false;
  for (let i = 1; i < 31; i++) {
    if (pub32[i] !== 0xff) return false;
  }
  return pub32[0] >= 0xed;
}

export function assertCanonicalX25519PublicKey32(pub32: Uint8Array, label = 'x25519_public_key'): void {
  assertRawKeyBytes32(pub32, label);
  if (isNonCanonicalX25519U(pub32)) {
    throw new Error('X25519_NON_CANONICAL_KEY_REJECTED');
  }
  for (const lowOrder of X25519_LOW_ORDER_CANONICAL_POINTS) {
    if (timingSafeEqualBytes(pub32, lowOrder)) {
      throw new Error('X25519_SMALL_SUBGROUP_REJECTED');
    }
  }
}

export function decodeX25519PublicKey32(publicKeyB64u: string, label = 'x25519_public_key'): Uint8Array {
  const pub32 = decodeRawPublicKey32(publicKeyB64u, label);
  assertCanonicalX25519PublicKey32(pub32, label);
  return pub32;
}

export function deriveX25519PublicKeyRaw(privateKey32: Uint8Array): Uint8Array {
  assertRawKeyBytes32(privateKey32, 'x25519_private_key');
  return x25519.getPublicKey(privateKey32);
}

export function computeX25519SharedSecretStrict(
  privateKey32: Uint8Array,
  peerPublicKey32: Uint8Array
): Uint8Array {
  assertRawKeyBytes32(privateKey32, 'x25519_private_key');
  assertRawKeyBytes32(peerPublicKey32, 'x25519_peer_public_key');
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(privateKey32, peerPublicKey32);
  } catch {
    throw new Error('X25519_SMALL_SUBGROUP_REJECTED');
  }
  // RFC 7748 §6.1 / Contract §5.2: Reject all-zero shared secret (small-subgroup points)
  if (timingSafeEqualBytes(shared, ZERO_32)) {
    throw new Error('X25519_SMALL_SUBGROUP_REJECTED');
  }
  return shared;
}

export interface DualCombinerWrapMaterial {
  infoUtf8: string;
  wrapKey: Uint8Array;
  kcommit: Uint8Array;
}

export async function deriveX25519DualWrapMaterial(params: {
  x25519Shared32: Uint8Array;
  activePsk32: Uint8Array;
  hkdfSalt16: Uint8Array;
  userHash: string;
  deviceId: string;
  keySlot: string;
  ephPubB64u: string;
  recipientEncPubB64u: string;
}): Promise<DualCombinerWrapMaterial> {
  assertRawKeyBytes32(params.x25519Shared32, 'x25519_shared');
  if (timingSafeEqualBytes(params.x25519Shared32, ZERO_32)) {
    throw new Error('X25519_SMALL_SUBGROUP_REJECTED');
  }
  assertRawKeyBytes32(params.activePsk32, 'active_psk');
  if (params.hkdfSalt16.byteLength !== GCM_SALT_BYTES) {
    throw new Error(`Invalid hkdf_salt length: expected ${GCM_SALT_BYTES}`);
  }
  assertValidContractId(params.userHash, 'user_hash');
  assertValidContractId(params.deviceId, 'device_id');
  assertValidContractId(params.keySlot, 'key_slot');
  decodeX25519PublicKey32(params.ephPubB64u, 'eph_pub_b64u');
  decodeX25519PublicKey32(params.recipientEncPubB64u, 'recipient_enc_pub_b64u');

  const ikm = concatBytes(params.x25519Shared32, params.activePsk32);
  let okm: Uint8Array | null = null;
  try {
    const infoUtf8 = `tp-v2-wrap|${params.userHash}|${params.deviceId}|${params.keySlot}|${params.ephPubB64u}|${params.recipientEncPubB64u}`;
    okm = await hkdfSha256(ikm, params.hkdfSalt16, utf8ToBytes(infoUtf8), 48);
    return {
      infoUtf8,
      wrapKey: okm.slice(0, 32),
      kcommit: okm.slice(32, 48),
    };
  } finally {
    ikm.fill(0);
    if (okm) okm.fill(0);
  }
}

export async function wrapKeyEnvelopeV2(params: {
  plaintextKeyBytes: Uint8Array;
  recipientEncPubB64u: string;
  activePsk32: Uint8Array;
  userHash: string;
  deviceId: string;
  keySlot: string;
  deterministic?: {
    ephPriv32?: Uint8Array;
    hkdfSalt16?: Uint8Array;
    gcmNonce12?: Uint8Array;
  };
}): Promise<string> {
  if (params.plaintextKeyBytes.byteLength === 0) {
    throw new Error('WRAP_V2_EMPTY_PLAINTEXT');
  }
  const recipientPub32 = decodeX25519PublicKey32(params.recipientEncPubB64u, 'recipient_enc_pub_b64u');
  const isLocalEphPriv = !params.deterministic?.ephPriv32;
  const ephPriv32 = params.deterministic?.ephPriv32 ?? x25519.utils.randomPrivateKey();
  let shared: Uint8Array | null = null;
  let wrapKey: Uint8Array | null = null;
  try {
    const ephPub32 = deriveX25519PublicKeyRaw(ephPriv32);
    const ephPubB64u = bytesToBase64Url(ephPub32);
    const hkdfSalt16 = params.deterministic?.hkdfSalt16 ?? crypto.getRandomValues(new Uint8Array(GCM_SALT_BYTES));
    const gcmNonce12 = params.deterministic?.gcmNonce12 ?? crypto.getRandomValues(new Uint8Array(GCM_NONCE_BYTES));

    shared = computeX25519SharedSecretStrict(ephPriv32, recipientPub32);
    const derived = await deriveX25519DualWrapMaterial({
      x25519Shared32: shared,
      activePsk32: params.activePsk32,
      hkdfSalt16,
      userHash: params.userHash,
      deviceId: params.deviceId,
      keySlot: params.keySlot,
      ephPubB64u,
      recipientEncPubB64u: params.recipientEncPubB64u,
    });
    wrapKey = derived.wrapKey;
    const { infoUtf8, kcommit } = derived;

    const ctWithTag = await encryptGcmV2Raw(wrapKey, gcmNonce12, infoUtf8, params.plaintextKeyBytes);
    const envelope = new Uint8Array(1 + 32 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + ctWithTag.byteLength);
    envelope[0] = ENVELOPE_VERSION_V2;
    envelope.set(ephPub32, 1);
    envelope.set(hkdfSalt16, 33);
    envelope.set(gcmNonce12, 49);
    envelope.set(kcommit, 61);
    envelope.set(ctWithTag, 77);
    return bytesToBase64Url(envelope);
  } finally {
    if (isLocalEphPriv) ephPriv32.fill(0);
    if (shared) shared.fill(0);
    if (wrapKey) wrapKey.fill(0);
  }
}

export async function unwrapKeyEnvelopeV2(params: {
  envelopeB64u: string;
  recipientEncPriv32: Uint8Array;
  activePsk32: Uint8Array;
  userHash: string;
  deviceId: string;
  keySlot: string;
  expectedPlaintextLength?: number;
}): Promise<Uint8Array> {
  assertRawKeyBytes32(params.recipientEncPriv32, 'recipient_enc_priv');
  if (
    params.expectedPlaintextLength !== undefined &&
    (!Number.isSafeInteger(params.expectedPlaintextLength) || params.expectedPlaintextLength < 1)
  ) {
    throw new Error(`Invalid expectedPlaintextLength: ${params.expectedPlaintextLength}`);
  }
  const raw = base64UrlToBytes(params.envelopeB64u);
  const headerAndTagLen = 1 + 32 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + GCM_TAG_BYTES;
  if (raw.byteLength < headerAndTagLen + 1) {
    throw new Error('WRAP_V2_ENVELOPE_TOO_SHORT');
  }
  if (raw[0] !== ENVELOPE_VERSION_V2) {
    throw new Error(`WRAP_V2_UNEXPECTED_VERSION:${raw[0]}`);
  }
  const actualPlaintextLen = raw.byteLength - headerAndTagLen;
  if (params.expectedPlaintextLength !== undefined && actualPlaintextLen !== params.expectedPlaintextLength) {
    throw new Error('WRAP_V2_PAYLOAD_LENGTH_MISMATCH');
  }
  const ephPub32 = raw.subarray(1, 33);
  assertCanonicalX25519PublicKey32(ephPub32, 'eph_pub');
  const hkdfSalt16 = raw.subarray(33, 49);
  const gcmNonce12 = raw.subarray(49, 61);
  const envKcommit = raw.subarray(61, 77);
  const ctWithTag = raw.subarray(77);

  const recipientPub32 = deriveX25519PublicKeyRaw(params.recipientEncPriv32);
  let shared: Uint8Array | null = null;
  let wrapKey: Uint8Array | null = null;
  try {
    shared = computeX25519SharedSecretStrict(params.recipientEncPriv32, ephPub32);

    const derived = await deriveX25519DualWrapMaterial({
      x25519Shared32: shared,
      activePsk32: params.activePsk32,
      hkdfSalt16,
      userHash: params.userHash,
      deviceId: params.deviceId,
      keySlot: params.keySlot,
      ephPubB64u: bytesToBase64Url(ephPub32),
      recipientEncPubB64u: bytesToBase64Url(recipientPub32),
    });
    wrapKey = derived.wrapKey;
    const { infoUtf8, kcommit } = derived;

    if (!timingSafeEqualBytes(envKcommit, kcommit)) {
      throw new Error('WRAP_V2_KCOMMIT_MISMATCH');
    }
    return await decryptGcmV2Raw(wrapKey, gcmNonce12, infoUtf8, ctWithTag);
  } finally {
    if (shared) shared.fill(0);
    if (wrapKey) wrapKey.fill(0);
  }
}

export const BYO_PAIRING_PAYLOAD_BYTES = 64;
export const BYO_PAIRING_PAYLOAD_VERSION = 0x01;
export const KEY_SLOT_PAIR_BYO_TG_API = 'pair-byo-tg-api';

const BYO_TG_API_HASH_HEX32_RE = /^[0-9a-f]{32}$/;

export interface ByoTgApiTransferPayload {
  apiId: number;
  apiHash: string;
}

/**
 * Fixed-size 64-byte binary layout (bit-identical to Android TeleportCryptoV2.kt):
 * `[0x01 (1B) || api_id uint32 BE (4B) || api_hash lowercase ASCII hex (32B) || zero_pad (27B)]`
 */
export function encodeByoTgApiTransferPayload(apiId: number, apiHash: string): Uint8Array {
  const parsedId = Math.trunc(Number(apiId));
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0 || parsedId > 0x7fffffff) {
    throw new Error('BYO_PAIRING_PAYLOAD_INVALID_API_ID');
  }
  const cleanHash = String(apiHash || '').trim().toLowerCase();
  if (!BYO_TG_API_HASH_HEX32_RE.test(cleanHash)) {
    throw new Error('BYO_PAIRING_PAYLOAD_INVALID_API_HASH');
  }
  const out = new Uint8Array(BYO_PAIRING_PAYLOAD_BYTES);
  out[0] = BYO_PAIRING_PAYLOAD_VERSION;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(1, parsedId >>> 0, false);
  for (let i = 0; i < 32; i++) {
    out[5 + i] = cleanHash.charCodeAt(i);
  }
  return out;
}

export function decodeByoTgApiTransferPayload(raw: Uint8Array): ByoTgApiTransferPayload {
  if (!(raw instanceof Uint8Array) || raw.byteLength !== BYO_PAIRING_PAYLOAD_BYTES || raw[0] !== BYO_PAIRING_PAYLOAD_VERSION) {
    throw new Error('BYO_PAIRING_PAYLOAD_INVALID');
  }
  let padOr = 0;
  for (let i = 37; i < BYO_PAIRING_PAYLOAD_BYTES; i++) {
    padOr |= raw[i];
  }
  if (padOr !== 0) {
    throw new Error('BYO_PAIRING_PAYLOAD_NON_ZERO_PADDING');
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const apiId = view.getInt32(1, false);
  if (!Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new Error('BYO_PAIRING_PAYLOAD_INVALID_API_ID');
  }
  let hashStr = '';
  for (let i = 5; i < 37; i++) {
    hashStr += String.fromCharCode(raw[i]);
  }
  if (!BYO_TG_API_HASH_HEX32_RE.test(hashStr)) {
    throw new Error('BYO_PAIRING_PAYLOAD_INVALID_API_HASH');
  }
  return { apiId, apiHash: hashStr };
}

export async function wrapByoTgApiEnvelopeV2(params: {
  apiId: number;
  apiHash: string;
  recipientEncPubB64u: string;
  pairPsk32: Uint8Array;
  userHash: string;
  deviceId: string;
}): Promise<string> {
  const plaintext = encodeByoTgApiTransferPayload(params.apiId, params.apiHash);
  try {
    return await wrapKeyEnvelopeV2({
      plaintextKeyBytes: plaintext,
      recipientEncPubB64u: params.recipientEncPubB64u,
      activePsk32: params.pairPsk32,
      userHash: params.userHash,
      deviceId: params.deviceId,
      keySlot: KEY_SLOT_PAIR_BYO_TG_API,
    });
  } finally {
    plaintext.fill(0);
  }
}

export async function unwrapByoTgApiEnvelopeV2(params: {
  envelopeB64u: string;
  recipientEncPriv32: Uint8Array;
  pairPsk32: Uint8Array;
  userHash: string;
  deviceId: string;
}): Promise<ByoTgApiTransferPayload> {
  const plaintext = await unwrapKeyEnvelopeV2({
    envelopeB64u: params.envelopeB64u,
    recipientEncPriv32: params.recipientEncPriv32,
    activePsk32: params.pairPsk32,
    userHash: params.userHash,
    deviceId: params.deviceId,
    keySlot: KEY_SLOT_PAIR_BYO_TG_API,
    expectedPlaintextLength: BYO_PAIRING_PAYLOAD_BYTES,
  });
  try {
    return decodeByoTgApiTransferPayload(plaintext);
  } finally {
    plaintext.fill(0);
  }
}

const ED25519_SMALL_ORDER_POINTS: Uint8Array[] = [
  hexToBytes('0100000000000000000000000000000000000000000000000000000000000000'),
  hexToBytes('0100000000000000000000000000000000000000000000000000000000000080'), // non-canonical x=0, sign=1
  hexToBytes('ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'),
  hexToBytes('ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'), // non-canonical x=0, sign=1
  hexToBytes('0000000000000000000000000000000000000000000000000000000000000000'),
  hexToBytes('0000000000000000000000000000000000000000000000000000000000000080'),
  hexToBytes('c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'),
  hexToBytes('c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa'),
  hexToBytes('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05'),
  hexToBytes('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85'),
];

function isNonCanonicalEd25519Y(pub32: Uint8Array): boolean {
  // Reject y >= p = 2^255 - 19 (little-endian: ed ff ... ff 7f, ignoring sign bit 255)
  if ((pub32[31] & 0x7f) !== 0x7f) return false;
  for (let i = 1; i < 31; i++) {
    if (pub32[i] !== 0xff) return false;
  }
  return pub32[0] >= 0xed;
}

// Ed25519 subgroup order L = 2^252 + 27742317777372353535851937790883648493 (little-endian)
const ED25519_L_LE = hexToBytes('edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010');

function isCanonicalEd25519ScalarS(s32: Uint8Array): boolean {
  for (let i = 31; i >= 0; i--) {
    if (s32[i] < ED25519_L_LE[i]) return true;
    if (s32[i] > ED25519_L_LE[i]) return false;
  }
  return false; // S == L is non-canonical
}

function isSmallOrderEd25519Point(point32: Uint8Array): boolean {
  for (const smallOrder of ED25519_SMALL_ORDER_POINTS) {
    if (timingSafeEqualBytes(point32, smallOrder)) {
      return true;
    }
  }
  return false;
}

export function decodeEd25519PublicKey32(publicKeyB64u: string, label = 'ed25519_public_key'): Uint8Array {
  const pub32 = decodeRawPublicKey32(publicKeyB64u, label);
  if (isNonCanonicalEd25519Y(pub32)) {
    throw new Error('ED25519_NON_CANONICAL_KEY_REJECTED');
  }
  if (isSmallOrderEd25519Point(pub32)) {
    throw new Error('ED25519_SMALL_ORDER_KEY_REJECTED');
  }
  try {
    ed25519.ExtendedPoint.fromHex(pub32);
  } catch {
    throw new Error('ED25519_INVALID_CURVE_POINT');
  }
  return pub32;
}

export function deriveEd25519PublicKeyRaw(seed32: Uint8Array): Uint8Array {
  assertRawKeyBytes32(seed32, 'ed25519_seed');
  return ed25519.getPublicKey(seed32);
}

export function ed25519SignRaw(seed32: Uint8Array, message: Uint8Array): Uint8Array {
  assertRawKeyBytes32(seed32, 'ed25519_seed');
  return ed25519.sign(message, seed32);
}

export function ed25519VerifyRaw(
  publicKeyB64u: string,
  signature64: Uint8Array,
  message: Uint8Array
): boolean {
  let pub32: Uint8Array;
  try {
    pub32 = decodeEd25519PublicKey32(publicKeyB64u, 'ed25519_public_key');
  } catch {
    return false;
  }
  if (signature64.byteLength !== 64) return false;
  const r32 = signature64.subarray(0, 32);
  const s32 = signature64.subarray(32, 64);
  // Taming-the-Many-EdDSAs consensus guards (JS <-> Kotlin Tink bit-identical):
  if (isNonCanonicalEd25519Y(r32) || isSmallOrderEd25519Point(r32) || !isCanonicalEd25519ScalarS(s32)) {
    return false;
  }
  // Contract §5.1: Strict RFC 8032 (zip215: false -> canonical S < L & rejects small-order points)
  return ed25519.verify(signature64, message, pub32, { zip215: false });
}

export interface WrappedUserKeyPayload {
  kind: 'leaf' | 'primary';
  userPrivateKey32: Uint8Array;
  devicePsk32: Uint8Array;
  userPsk32?: Uint8Array;
}

/**
 * Contract §5.2 #4 exact binary payload inside wrapped_user_key_b64u:
 * - Leaf (Fire TV):    65 B = [0x01] || user_private_key(32) || device_psk(32)
 * - Primary (Phone):   97 B = [0x02] || user_private_key(32) || device_psk(32) || user_psk(32)
 */
export function encodeWrappedUserKeyPayload(payload: WrappedUserKeyPayload): Uint8Array {
  assertRawKeyBytes32(payload.userPrivateKey32, 'user_private_key');
  assertRawKeyBytes32(payload.devicePsk32, 'device_psk');
  if (payload.kind === 'leaf') {
    if (payload.userPsk32 !== undefined) {
      throw new Error('LEAF_MUST_NOT_RECEIVE_USER_PSK');
    }
    return concatBytes(new Uint8Array([0x01]), payload.userPrivateKey32, payload.devicePsk32);
  }
  if (!payload.userPsk32) {
    throw new Error('PRIMARY_REQUIRES_USER_PSK');
  }
  assertRawKeyBytes32(payload.userPsk32, 'user_psk');
  return concatBytes(new Uint8Array([0x02]), payload.userPrivateKey32, payload.devicePsk32, payload.userPsk32);
}

export function decodeWrappedUserKeyPayload(raw: Uint8Array): WrappedUserKeyPayload {
  if (raw.byteLength === 65 && raw[0] === 0x01) {
    return {
      kind: 'leaf',
      userPrivateKey32: raw.slice(1, 33),
      devicePsk32: raw.slice(33, 65),
    };
  }
  if (raw.byteLength === 97 && raw[0] === 0x02) {
    return {
      kind: 'primary',
      userPrivateKey32: raw.slice(1, 33),
      devicePsk32: raw.slice(33, 65),
      userPsk32: raw.slice(65, 97),
    };
  }
  throw new Error('WRAPPED_USER_KEY_PAYLOAD_INVALID');
}

// ============================================================================
// 6. Invite Registration MAC (CONTRACT.md §5.2 #6) & TPKEY1 Onboarding Bundle
// ============================================================================

export async function computeInviteRegMacB64u(params: {
  userPsk32: Uint8Array;
  deviceId: string;
  devicePubKeyB64u: string;
  deviceEncPubKeyB64u: string;
  adminEd25519PubKeyB64u: string;
}): Promise<string> {
  assertRawKeyBytes32(params.userPsk32, 'user_psk');
  assertValidContractId(params.deviceId, 'device_id');
  decodeEd25519PublicKey32(params.devicePubKeyB64u, 'device_pubkey_b64u');
  decodeX25519PublicKey32(params.deviceEncPubKeyB64u, 'device_enc_pub_key');
  decodeEd25519PublicKey32(params.adminEd25519PubKeyB64u, 'admin_ed25519_public_key');
  const msg = utf8ToBytes(
    `tp-v2-invite-mac|${params.deviceId}|${params.devicePubKeyB64u}|${params.deviceEncPubKeyB64u}|${params.adminEd25519PubKeyB64u}`
  );
  const mac = await hmacSha256(params.userPsk32, msg);
  return bytesToBase64Url(mac);
}

export async function verifyInviteRegMacB64u(params: {
  regMacB64u: string;
  userPsk32: Uint8Array;
  deviceId: string;
  devicePubKeyB64u: string;
  deviceEncPubKeyB64u: string;
  adminEd25519PubKeyB64u: string;
}): Promise<boolean> {
  const clean = String(params.regMacB64u ?? '').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(clean)) return false;
  try {
    const provided = base64UrlToBytes(clean);
    if (provided.byteLength !== 32 || bytesToBase64Url(provided) !== clean) return false;
    const expectedB64u = await computeInviteRegMacB64u({
      userPsk32: params.userPsk32,
      deviceId: params.deviceId,
      devicePubKeyB64u: params.devicePubKeyB64u,
      deviceEncPubKeyB64u: params.deviceEncPubKeyB64u,
      adminEd25519PubKeyB64u: params.adminEd25519PubKeyB64u,
    });
    const expected = base64UrlToBytes(expectedB64u);
    return timingSafeEqualBytes(provided, expected);
  } catch {
    return false;
  }
}

export function verifyDeviceEncKeyBindSig(params: {
  deviceId: string;
  devicePubKeyB64u: string;
  deviceEncPubKeyB64u: string;
  encKeySigB64u: string;
}): boolean {
  try {
    assertValidContractId(params.deviceId, 'device_id');
    const devPub = String(params.devicePubKeyB64u ?? '').trim();
    const encPub = String(params.deviceEncPubKeyB64u ?? '').trim();
    const sigStr = String(params.encKeySigB64u ?? '').trim();
    if (!devPub || !encPub || devPub === encPub || !/^[A-Za-z0-9_-]{86}$/.test(sigStr)) {
      return false;
    }
    decodeEd25519PublicKey32(devPub, 'device_pubkey_b64u');
    decodeX25519PublicKey32(encPub, 'device_enc_pub_key');
    const sigBytes = base64UrlToBytes(sigStr);
    if (sigBytes.byteLength !== 64 || bytesToBase64Url(sigBytes) !== sigStr) {
      return false;
    }
    const bindMsg = utf8ToBytes(`TP_ENC_BIND:${params.deviceId}:${encPub}`);
    return ed25519VerifyRaw(devPub, sigBytes, bindMsg);
  } catch {
    return false;
  }
}

export function verifyDeviceEncKeyBindSigAny(params: {
  deviceId: string;
  devicePubKeyB64u: string;
  deviceEncPubKeyB64u: string;
  encKeySigB64u: string;
}): boolean {
  try {
    assertValidContractId(params.deviceId, 'device_id');
    const devPub = String(params.devicePubKeyB64u ?? '').trim();
    const encPub = String(params.deviceEncPubKeyB64u ?? '').trim();
    const sigStr = String(params.encKeySigB64u ?? '').trim();
    if (!devPub || !encPub || devPub === encPub || !/^[A-Za-z0-9_-]{86}$/.test(sigStr)) {
      return false;
    }
    decodeEd25519PublicKey32(devPub, 'device_pubkey_b64u');
    decodeX25519PublicKey32(encPub, 'device_enc_pub_key');
    const sigBytes = base64UrlToBytes(sigStr);
    if (sigBytes.byteLength !== 64 || bytesToBase64Url(sigBytes) !== sigStr) {
      return false;
    }
    const k2BindMsg = utf8ToBytes(`TP_ENC_BIND\n${params.deviceId}\n${encPub}\n${devPub}`);
    if (ed25519VerifyRaw(devPub, sigBytes, k2BindMsg)) {
      return true;
    }
    const v14BindMsg = utf8ToBytes(`TP_ENC_BIND:${params.deviceId}:${encPub}`);
    return ed25519VerifyRaw(devPub, sigBytes, v14BindMsg);
  } catch {
    return false;
  }
}

export interface TpKey1InviteBundle {
  userPsk32: Uint8Array;
  userPskB64u: string;
  adminPubKeyB64u: string;
  inviteToken?: string;
  workerOrigin?: string;
}

/**
 * Encodes an out-of-band onboarding bundle (`TPKEY1:<base64url>`) for QR, copy-paste,
 * or PWA `#tp_invite=` fragment (NEVER sent to D1, Telegram, or `?startapp=`).
 */
export function encodeInviteBundleTpKey1(params: {
  userPsk32: Uint8Array;
  adminPubKeyB64u: string;
  inviteToken?: string;
  workerOrigin?: string;
}): string {
  assertRawKeyBytes32(params.userPsk32, 'user_psk');
  const adminPub = String(params.adminPubKeyB64u ?? '').trim();
  decodeEd25519PublicKey32(adminPub, 'admin_ed25519_public_key');
  const payload: Record<string, unknown> = {
    v: 1,
    p: bytesToBase64Url(params.userPsk32),
    a: adminPub,
  };
  const tok = String(params.inviteToken ?? '').trim();
  if (tok) {
    if (!/^inv_[A-Za-z0-9_-]{32}$/.test(tok)) {
      throw new Error('INVALID_INVITE_TOKEN_FORMAT');
    }
    payload.t = tok;
  }
  const orig = String(params.workerOrigin ?? '').trim().replace(/\/+$/, '');
  if (orig) {
    const parsed = new URL(orig);
    if (parsed.protocol !== 'https:') {
      throw new Error('INVALID_WORKER_ORIGIN_PROTOCOL');
    }
    payload.o = parsed.origin;
  }
  return `TPKEY1:${bytesToBase64Url(utf8ToBytes(JSON.stringify(payload)))}`;
}

/**
 * Strips invisible zero-width / directional Unicode characters frequently injected by
 * messaging apps (Telegram, WhatsApp, iOS Notes) and normalizes NBSP to ASCII space.
 */
export function stripInvisibleKeyChars(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ');
}

/**
 * Decodes either a raw `TPKEY1:<b64u>` code or a full PWA `#tp_invite=TPKEY1:...` link.
 */
export function decodeInviteBundleTpKey1(rawInput: string): TpKey1InviteBundle {
  let clean = stripInvisibleKeyChars(rawInput).trim();
  if (!clean) {
    throw new Error('TPKEY1_EMPTY');
  }
  // Extract from full URL fragment (`#tp_invite=TPKEY1:...`) even if embedded inside a message
  const tpInviteIdx = clean.search(/(?:^|[#&?])tp_invite=/i);
  if (tpInviteIdx >= 0) {
    const tail = clean.slice(tpInviteIdx).replace(/^[#&?]/, '');
    const paramToken = tail.split(/[\r\n\s]+/)[0] || tail;
    const fragParams = new URLSearchParams(paramToken);
    const fromFrag = String(fragParams.get('tp_invite') || '').trim();
    if (fromFrag) clean = fromFrag;
  }
  // Decode URL-encoded `TPKEY1%3A...` when copied from query/fragment strings
  if (/TPKEY1%3A/i.test(clean)) {
    try {
      clean = decodeURIComponent(clean);
    } catch {
      // Keep original text if partial/invalid percent-encoding
    }
  }
  // Locate TPKEY1: prefix (case-insensitive) and tolerate line breaks/spaces introduced by messaging apps
  const prefixMatch = clean.match(/TPKEY1\s*:\s*/i);
  if (!prefixMatch || prefixMatch.index === undefined) {
    throw new Error('TPKEY1_PREFIX_MISSING');
  }
  const afterPrefix = clean.slice(prefixMatch.index + prefixMatch[0].length);
  const directMatch = afterPrefix.match(/^([A-Za-z0-9_-]+)/);
  const candidateTokens: string[] = [];
  if (directMatch && directMatch[1]) {
    candidateTokens.push(directMatch[1]);
    // Collect subsequent lines ONLY if each line is strictly a pure Base64URL continuation chunk
    const lines = afterPrefix.split(/\r?\n/);
    if (lines.length > 1) {
      const firstLineRest = lines[0].slice(directMatch[1].length).trim();
      if (!firstLineRest) {
        const chunks = [directMatch[1]];
        for (let i = 1; i < lines.length; i++) {
          const ln = lines[i].trim();
          if (!ln) continue;
          if (/^[A-Za-z0-9_-]+$/.test(ln)) {
            chunks.push(ln);
          } else {
            break;
          }
        }
        const joined = chunks.join('');
        if (joined && !candidateTokens.includes(joined)) {
          candidateTokens.push(joined);
        }
      }
    }
  }
  if (candidateTokens.length === 0) {
    throw new Error('TPKEY1_PREFIX_MISSING');
  }

  let parsed: {
    v?: unknown;
    p?: unknown;
    a?: unknown;
    t?: unknown;
    o?: unknown;
  } | null = null;
  let lastParseErr: unknown = null;
  for (const token of candidateTokens) {
    let jsonBytes: Uint8Array | null = null;
    try {
      jsonBytes = base64UrlToBytes(token);
      parsed = JSON.parse(bytesToUtf8(jsonBytes)) as {
        v?: unknown;
        p?: unknown;
        a?: unknown;
        t?: unknown;
        o?: unknown;
      };
      break;
    } catch (err) {
      lastParseErr = err;
      parsed = null;
    } finally {
      jsonBytes?.fill(0);
    }
  }
  if (!parsed) {
    throw lastParseErr instanceof Error ? lastParseErr : new Error('TPKEY1_SCHEMA_INVALID');
  }
  if (!parsed || parsed.v !== 1 || typeof parsed.p !== 'string' || typeof parsed.a !== 'string') {
    throw new Error('TPKEY1_SCHEMA_INVALID');
  }
  const userPskB64u = parsed.p.trim();
  const userPsk32 = base64UrlToBytes(userPskB64u);
  assertRawKeyBytes32(userPsk32, 'user_psk');
  let allZero = 0;
  for (let i = 0; i < userPsk32.byteLength; i++) allZero |= userPsk32[i];
  if (allZero === 0) {
    userPsk32.fill(0);
    throw new Error('TPKEY1_ALL_ZERO_PSK_REJECTED');
  }
  const adminPubKeyB64u = parsed.a.trim();
  decodeEd25519PublicKey32(adminPubKeyB64u, 'admin_ed25519_public_key');

  let inviteToken: string | undefined;
  if (typeof parsed.t === 'string' && parsed.t.trim()) {
    const t = parsed.t.trim();
    if (!/^inv_[A-Za-z0-9_-]{32}$/.test(t)) {
      throw new Error('TPKEY1_INVALID_INVITE_TOKEN');
    }
    inviteToken = t;
  }
  let workerOrigin: string | undefined;
  if (typeof parsed.o === 'string' && parsed.o.trim()) {
    const u = new URL(parsed.o.trim());
    if (u.protocol !== 'https:') {
      throw new Error('TPKEY1_INVALID_ORIGIN');
    }
    workerOrigin = u.origin;
  }
  return {
    userPsk32,
    userPskB64u,
    adminPubKeyB64u,
    inviteToken,
    workerOrigin,
  };
}

// ============================================================================
// 7. 80-Bit VIP Access Code (Crockford Base32, CONTRACT.md §8.1)
// ============================================================================

export const CROCKFORD_BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const VIP_INVITE_CODE_BYTES = 10; // 80 bits
export const VIP_INVITE_CODE_LENGTH = 16; // 16 * 5 = 80 bits
export const WELCOME_PBKDF2_ITERATIONS = 310_000;
export const WELCOME_ENVELOPE_SCHEMA_V1 = 1;
export const ESCROW_ENVELOPE_BYTES_V1 = 1 + 32 + GCM_SALT_BYTES + GCM_NONCE_BYTES + GCM_KCOMMIT_BYTES + 32 + GCM_TAG_BYTES; // 125 B

const CROCKFORD_CHAR_TO_VAL: Record<string, number> = (() => {
  const map: Record<string, number> = Object.create(null);
  for (let i = 0; i < CROCKFORD_BASE32_ALPHABET.length; i++) {
    map[CROCKFORD_BASE32_ALPHABET[i]] = i;
  }
  return map;
})();

const POSITIVE_INT_KEY_REGEX = /^[1-9][0-9]*$/;
const RECOVERY_PIN4_REGEX = /^\d{4}$/;

function isAllZeroBytes(bytes: Uint8Array): boolean {
  let acc = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    acc |= bytes[i];
  }
  return acc === 0;
}

function assertNonZeroKey32(bytes: Uint8Array, label = 'key'): void {
  assertRawKeyBytes32(bytes, label);
  if (isAllZeroBytes(bytes)) {
    throw new Error(`INVALID_ALL_ZERO_KEY:${label}`);
  }
}

function decodeNonZeroKey32B64u(b64u: string, label = 'key'): Uint8Array {
  const raw = decodeRawPublicKey32(b64u, label);
  if (isAllZeroBytes(raw)) {
    raw.fill(0);
    throw new Error(`INVALID_ALL_ZERO_KEY:${label}`);
  }
  return raw;
}

function assertPositiveSafeVersion(version: number, label = 'key_version'): number {
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error(`INVALID_${label.toUpperCase()}`);
  }
  return version;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateAppKeysRecord(
  appKeysRaw: unknown,
  activeVersionRaw: unknown
): { app_keys: Record<string, string>; active_app_key_version: number } {
  if (!isPlainRecord(appKeysRaw)) {
    throw new Error('APP_KEYS_INVALID_OBJECT');
  }
  const rawKeys = Object.keys(appKeysRaw);
  if (rawKeys.length === 0) {
    throw new Error('APP_KEYS_EMPTY');
  }
  const numericEntries: Array<{ version: number; keyB64u: string }> = [];
  for (const k of rawKeys) {
    if (!POSITIVE_INT_KEY_REGEX.test(k)) {
      throw new Error(`APP_KEYS_INVALID_VERSION_KEY:${k}`);
    }
    const ver = Number(k);
    assertPositiveSafeVersion(ver, 'app_key_version');
    const val = appKeysRaw[k];
    if (typeof val !== 'string') {
      throw new Error(`APP_KEYS_INVALID_KEY_TYPE:${k}`);
    }
    const cleanVal = val.trim();
    const decoded = decodeNonZeroKey32B64u(cleanVal, `app_keys[${k}]`);
    decoded.fill(0);
    numericEntries.push({ version: ver, keyB64u: cleanVal });
  }
  numericEntries.sort((a, b) => a.version - b.version);

  const activeVersion = assertPositiveSafeVersion(activeVersionRaw as number, 'active_app_key_version');
  const app_keys: Record<string, string> = {};
  let hasActive = false;
  for (const entry of numericEntries) {
    app_keys[String(entry.version)] = entry.keyB64u;
    if (entry.version === activeVersion) {
      hasActive = true;
    }
  }
  if (!hasActive) {
    throw new Error('ACTIVE_APP_KEY_VERSION_MISSING');
  }
  return { app_keys, active_app_key_version: activeVersion };
}

async function pbkdf2Sha256(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number,
  lengthBytes: number
): Promise<Uint8Array> {
  if (passwordBytes.byteLength === 0) {
    throw new Error('PBKDF2_EMPTY_PASSWORD');
  }
  if (saltBytes.byteLength === 0) {
    throw new Error('PBKDF2_EMPTY_SALT');
  }
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new Error('PBKDF2_INVALID_ITERATIONS');
  }
  if (!Number.isSafeInteger(lengthBytes) || lengthBytes < 1) {
    throw new Error('PBKDF2_INVALID_LENGTH');
  }
  const baseKey = await withExactSecretBuffer(passwordBytes, (passBuf) =>
    crypto.subtle.importKey('raw', passBuf, 'PBKDF2', false, ['deriveBits'])
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toArrayBuffer(saltBytes),
      iterations,
    },
    baseKey,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

/**
 * Encodes exactly 10 bytes (80 bits) into Crockford Base32 (`XXXX-XXXX-XXXX-XXXX`),
 * MSB-first 5-bit groups without ambiguous characters (I, L, O, U).
 */
export function encodeVipInviteCode16FromBytes(bytes10: Uint8Array): string {
  if (bytes10.byteLength !== VIP_INVITE_CODE_BYTES) {
    throw new Error(`Invalid VIP invite byte length: expected ${VIP_INVITE_CODE_BYTES}, got ${bytes10.byteLength}`);
  }
  let raw16 = '';
  for (let block = 0; block < 2; block++) {
    const o = block * 5;
    const b0 = bytes10[o];
    const b1 = bytes10[o + 1];
    const b2 = bytes10[o + 2];
    const b3 = bytes10[o + 3];
    const b4 = bytes10[o + 4];
    raw16 += CROCKFORD_BASE32_ALPHABET[(b0 >>> 3) & 0x1f];
    raw16 += CROCKFORD_BASE32_ALPHABET[((b0 & 0x07) << 2) | ((b1 >>> 6) & 0x03)];
    raw16 += CROCKFORD_BASE32_ALPHABET[(b1 >>> 1) & 0x1f];
    raw16 += CROCKFORD_BASE32_ALPHABET[((b1 & 0x01) << 4) | ((b2 >>> 4) & 0x0f)];
    raw16 += CROCKFORD_BASE32_ALPHABET[((b2 & 0x0f) << 1) | ((b3 >>> 7) & 0x01)];
    raw16 += CROCKFORD_BASE32_ALPHABET[(b3 >>> 2) & 0x1f];
    raw16 += CROCKFORD_BASE32_ALPHABET[((b3 & 0x03) << 3) | ((b4 >>> 5) & 0x07)];
    raw16 += CROCKFORD_BASE32_ALPHABET[b4 & 0x1f];
  }
  return `${raw16.slice(0, 4)}-${raw16.slice(4, 8)}-${raw16.slice(8, 12)}-${raw16.slice(12, 16)}`;
}

/**
 * Generates an 80-bit cryptographically random VIP invite code formatted as `XXXX-XXXX-XXXX-XXXX`.
 */
export function generateVipInviteCode16(): string {
  const rnd = crypto.getRandomValues(new Uint8Array(VIP_INVITE_CODE_BYTES));
  try {
    return encodeVipInviteCode16FromBytes(rnd);
  } finally {
    rnd.fill(0);
  }
}

/**
 * Normalizes a human-entered 16-char Crockford Base32 VIP access code:
 * - Strips whitespace and hyphens (ASCII + Unicode dashes)
 * - Uppercases
 * - Maps O/o -> 0 and I/i/L/l -> 1
 * - Rejects U and any non-Crockford character, enforces exact 16-character length.
 * Returns the canonical 16-character string (used as KDF input).
 */
export function normalizeVipInviteCode16(input: string): string {
  if (typeof input !== 'string') {
    throw new Error('VIP_CODE_INVALID_TYPE');
  }
  const stripped = input
    .replace(/[\s\u2010-\u2015\u2212-]+/g, '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (stripped.length !== VIP_INVITE_CODE_LENGTH) {
    throw new Error('VIP_CODE_INVALID_LENGTH');
  }
  for (let i = 0; i < stripped.length; i++) {
    if (CROCKFORD_CHAR_TO_VAL[stripped[i]] === undefined) {
      throw new Error('VIP_CODE_INVALID_CHARS');
    }
  }
  return stripped;
}

/**
 * Formats any valid VIP invite code into canonical `XXXX-XXXX-XXXX-XXXX` display form.
 */
export function formatVipInviteCode16(input: string): string {
  const norm = normalizeVipInviteCode16(input);
  return `${norm.slice(0, 4)}-${norm.slice(4, 8)}-${norm.slice(8, 12)}-${norm.slice(12, 16)}`;
}

/**
 * Decodes a 16-character Crockford Base32 VIP invite code back to its exact 10 bytes (80 bits).
 */
export function decodeVipInviteCode16ToBytes(input: string): Uint8Array {
  const norm = normalizeVipInviteCode16(input);
  const out = new Uint8Array(VIP_INVITE_CODE_BYTES);
  for (let block = 0; block < 2; block++) {
    const c = block * 8;
    const o = block * 5;
    const v0 = CROCKFORD_CHAR_TO_VAL[norm[c]];
    const v1 = CROCKFORD_CHAR_TO_VAL[norm[c + 1]];
    const v2 = CROCKFORD_CHAR_TO_VAL[norm[c + 2]];
    const v3 = CROCKFORD_CHAR_TO_VAL[norm[c + 3]];
    const v4 = CROCKFORD_CHAR_TO_VAL[norm[c + 4]];
    const v5 = CROCKFORD_CHAR_TO_VAL[norm[c + 5]];
    const v6 = CROCKFORD_CHAR_TO_VAL[norm[c + 6]];
    const v7 = CROCKFORD_CHAR_TO_VAL[norm[c + 7]];
    out[o] = ((v0 << 3) | (v1 >>> 2)) & 0xff;
    out[o + 1] = (((v1 & 0x03) << 6) | (v2 << 1) | (v3 >>> 4)) & 0xff;
    out[o + 2] = (((v3 & 0x0f) << 4) | (v4 >>> 1)) & 0xff;
    out[o + 3] = (((v4 & 0x01) << 7) | (v5 << 2) | (v6 >>> 3)) & 0xff;
    out[o + 4] = (((v6 & 0x07) << 5) | v7) & 0xff;
  }
  return out;
}

// ============================================================================
// 8. HKDF-Domain-Separation & VIP Welcome-Envelope V1 (CONTRACT.md §8.2-8.3)
// ============================================================================

export type WelcomeDeviceTier = 'leaf' | 'trusted';
export type WelcomeRole = 'vip';

export interface WelcomeEnvelopeKeyMaterial {
  encKey: Uint8Array;
  claimToken: Uint8Array;
  claimTokenB64u: string;
  claimTokenHash: Uint8Array;
  claimTokenHashB64u: string;
}

export interface WelcomeEnvelopePayloadV1 {
  schema: 1;
  role: WelcomeRole;
  device_tier: WelcomeDeviceTier;
  app_keys: Record<string, string>;
  active_app_key_version: number;
  user_key_b64u: string;
  user_psk_b64u?: string;
  admin_ed25519_pubkey: string;
  admin_escrow_x25519_pubkey?: string;
  r2_snapshot_public_url?: string;
  label_hint?: string;
}

export interface SealWelcomeEnvelopeResult {
  envelopeB64u: string;
  aadUtf8: string;
  claimTokenHashB64u: string;
}

export function buildWelcomeEnvelopeAadV1(
  inviteId: string,
  deviceTier: WelcomeDeviceTier,
  role: WelcomeRole = 'vip'
): string {
  assertValidContractId(inviteId, 'invite_id');
  if (deviceTier !== 'leaf' && deviceTier !== 'trusted') {
    throw new Error('WELCOME_INVALID_DEVICE_TIER');
  }
  if (role !== 'vip') {
    throw new Error('WELCOME_INVALID_ROLE');
  }
  return `TP_WELCOME_AAD_V1:${inviteId}:${deviceTier}:${role}`;
}

/**
 * Derives separated Welcome-Envelope V1 keys from an 80-bit VIP code + inviteId:
 * 1. masterInviteKey = PBKDF2-HMAC-SHA256(UTF8(normalizeVipInviteCode16(code16)), UTF8("TP_WELCOME_V1:" + inviteId), 310000, 32)
 * 2. encKey          = HKDF-SHA256(masterInviteKey, salt, UTF8("TP_WELCOME_ENC_V1"), 32)   [client-only!]
 * 3. claimToken      = HKDF-SHA256(masterInviteKey, salt, UTF8("TP_WELCOME_CLAIM_V1"), 32)
 * 4. claimTokenHash  = SHA-256(claimToken) -> claimTokenHashB64u                            [server verifier]
 */
export async function deriveWelcomeEnvelopeKeys(
  code16: string,
  inviteId: string
): Promise<WelcomeEnvelopeKeyMaterial> {
  const normalizedCode16 = normalizeVipInviteCode16(code16);
  assertValidContractId(inviteId, 'invite_id');

  const salt = utf8ToBytes(`TP_WELCOME_V1:${inviteId}`);
  const codeBytes = utf8ToBytes(normalizedCode16);
  let masterInviteKey: Uint8Array | null = null;
  let encKey: Uint8Array | null = null;
  let claimToken: Uint8Array | null = null;
  let claimTokenHash: Uint8Array | null = null;
  let succeeded = false;
  try {
    masterInviteKey = await pbkdf2Sha256(codeBytes, salt, WELCOME_PBKDF2_ITERATIONS, 32);
    encKey = await hkdfSha256(masterInviteKey, salt, utf8ToBytes('TP_WELCOME_ENC_V1'), 32);
    claimToken = await hkdfSha256(masterInviteKey, salt, utf8ToBytes('TP_WELCOME_CLAIM_V1'), 32);
    claimTokenHash = await sha256(claimToken);
    const claimTokenB64u = bytesToBase64Url(claimToken);
    const claimTokenHashB64u = bytesToBase64Url(claimTokenHash);
    succeeded = true;
    return {
      encKey,
      claimToken,
      claimTokenB64u,
      claimTokenHash,
      claimTokenHashB64u,
    };
  } finally {
    codeBytes.fill(0);
    if (masterInviteKey) masterInviteKey.fill(0);
    if (!succeeded) {
      if (encKey) encKey.fill(0);
      if (claimToken) claimToken.fill(0);
      if (claimTokenHash) claimTokenHash.fill(0);
    }
  }
}

export function validateWelcomeEnvelopePayloadV1(raw: unknown): WelcomeEnvelopePayloadV1 {
  if (!isPlainRecord(raw)) {
    throw new Error('WELCOME_PAYLOAD_INVALID');
  }
  if (raw.schema !== WELCOME_ENVELOPE_SCHEMA_V1) {
    throw new Error('WELCOME_PAYLOAD_UNSUPPORTED_SCHEMA');
  }
  if (raw.role !== 'vip') {
    throw new Error('WELCOME_INVALID_ROLE');
  }
  const deviceTier = raw.device_tier;
  if (deviceTier !== 'leaf' && deviceTier !== 'trusted') {
    throw new Error('WELCOME_INVALID_DEVICE_TIER');
  }

  const { app_keys, active_app_key_version } = validateAppKeysRecord(raw.app_keys, raw.active_app_key_version);

  if (typeof raw.user_key_b64u !== 'string') {
    throw new Error('WELCOME_USER_KEY_MISSING');
  }
  const userKeyB64u = raw.user_key_b64u.trim();
  const userKeyBytes = decodeNonZeroKey32B64u(userKeyB64u, 'user_key_b64u');
  userKeyBytes.fill(0);

  let userPskB64u: string | undefined;
  if (deviceTier === 'leaf') {
    if (raw.user_psk_b64u !== undefined) {
      throw new Error('WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK');
    }
  } else {
    if (typeof raw.user_psk_b64u !== 'string' || !raw.user_psk_b64u.trim()) {
      throw new Error('WELCOME_TRUSTED_REQUIRES_USER_PSK');
    }
    userPskB64u = raw.user_psk_b64u.trim();
    const pskBytes = decodeNonZeroKey32B64u(userPskB64u, 'user_psk_b64u');
    pskBytes.fill(0);
  }

  if (typeof raw.admin_ed25519_pubkey !== 'string') {
    throw new Error('WELCOME_ADMIN_PUBKEY_MISSING');
  }
  const adminEd25519Pubkey = raw.admin_ed25519_pubkey.trim();
  decodeEd25519PublicKey32(adminEd25519Pubkey, 'admin_ed25519_pubkey');

  let adminEscrowX25519Pubkey: string | undefined;
  if (raw.admin_escrow_x25519_pubkey !== undefined) {
    if (typeof raw.admin_escrow_x25519_pubkey !== 'string') {
      throw new Error('WELCOME_INVALID_ESCROW_PUBKEY');
    }
    adminEscrowX25519Pubkey = raw.admin_escrow_x25519_pubkey.trim();
    decodeX25519PublicKey32(adminEscrowX25519Pubkey, 'admin_escrow_x25519_pubkey');
    if (adminEscrowX25519Pubkey === adminEd25519Pubkey) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }
  }

  let r2SnapshotPublicUrl: string | undefined;
  if (raw.r2_snapshot_public_url !== undefined) {
    if (typeof raw.r2_snapshot_public_url !== 'string') {
      throw new Error('WELCOME_INVALID_R2_SNAPSHOT_URL');
    }
    const cleanR2 = normalizePublicHttpsOriginUrl(raw.r2_snapshot_public_url);
    if (!cleanR2) {
      throw new Error('WELCOME_INVALID_R2_SNAPSHOT_URL');
    }
    r2SnapshotPublicUrl = cleanR2;
  }

  let labelHint: string | undefined;
  if (raw.label_hint !== undefined) {
    if (typeof raw.label_hint !== 'string') {
      throw new Error('WELCOME_INVALID_LABEL_HINT');
    }
    const cleanHint = raw.label_hint.trim();
    if (cleanHint.length === 0 || cleanHint.length > 128 || /[\x00-\x1f\x7f]/.test(cleanHint)) {
      throw new Error('WELCOME_INVALID_LABEL_HINT');
    }
    labelHint = cleanHint;
  }

  const canonical: WelcomeEnvelopePayloadV1 = {
    schema: 1,
    role: 'vip',
    device_tier: deviceTier,
    app_keys,
    active_app_key_version,
    user_key_b64u: userKeyB64u,
    ...(userPskB64u !== undefined ? { user_psk_b64u: userPskB64u } : {}),
    admin_ed25519_pubkey: adminEd25519Pubkey,
    ...(adminEscrowX25519Pubkey !== undefined ? { admin_escrow_x25519_pubkey: adminEscrowX25519Pubkey } : {}),
    ...(r2SnapshotPublicUrl !== undefined ? { r2_snapshot_public_url: r2SnapshotPublicUrl } : {}),
    ...(labelHint !== undefined ? { label_hint: labelHint } : {}),
  };
  return canonical;
}

/**
 * Seals a VIP Welcome-Envelope V1 (`0x02`-GCM, 1024-B bucket padding, canonical AAD)
 * carrying the complete keyring bundle + authenticated TOFU `admin_ed25519_pubkey`.
 */
export async function sealWelcomeEnvelopeV1(params: {
  code16: string;
  inviteId: string;
  payload: WelcomeEnvelopePayloadV1;
  deterministic?: { salt16?: Uint8Array; nonce12?: Uint8Array };
}): Promise<SealWelcomeEnvelopeResult> {
  const canonical = validateWelcomeEnvelopePayloadV1(params.payload);
  const aadUtf8 = buildWelcomeEnvelopeAadV1(params.inviteId, canonical.device_tier, canonical.role);
  const derived = await deriveWelcomeEnvelopeKeys(params.code16, params.inviteId);
  try {
    const envelopeB64u = await encryptGcmV2Envelope(
      JSON.stringify(canonical),
      derived.encKey,
      aadUtf8,
      BUCKET_SIZE_CATALOG,
      params.deterministic
    );
    return {
      envelopeB64u,
      aadUtf8,
      claimTokenHashB64u: derived.claimTokenHashB64u,
    };
  } finally {
    derived.encKey.fill(0);
    derived.claimToken.fill(0);
    derived.claimTokenHash.fill(0);
  }
}

/**
 * Opens and strictly validates a VIP Welcome-Envelope V1 (`0x02`-GCM, 1024-B bucket).
 * Verifies canonical AAD binding (`inviteId`, `deviceTier`, `role`), Leaf `user_psk` isolation,
 * and TOFU `admin_ed25519_pubkey` validity.
 */
export async function openWelcomeEnvelopeV1(params: {
  envelopeB64u: string;
  code16: string;
  inviteId: string;
  expectedDeviceTier: WelcomeDeviceTier;
  expectedRole?: WelcomeRole;
}): Promise<WelcomeEnvelopePayloadV1> {
  const expectedRole: WelcomeRole = params.expectedRole ?? 'vip';
  const aadUtf8 = buildWelcomeEnvelopeAadV1(params.inviteId, params.expectedDeviceTier, expectedRole);
  const derived = await deriveWelcomeEnvelopeKeys(params.code16, params.inviteId);
  try {
    const jsonStr = await decryptGcmV2Envelope(
      params.envelopeB64u,
      derived.encKey,
      aadUtf8,
      BUCKET_SIZE_CATALOG,
      64 * 1024
    );
    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(jsonStr);
    } catch {
      throw new Error('WELCOME_PAYLOAD_INVALID_JSON');
    }
    const validated = validateWelcomeEnvelopePayloadV1(parsedRaw);
    if (validated.device_tier !== params.expectedDeviceTier) {
      throw new Error('WELCOME_DEVICE_TIER_MISMATCH');
    }
    if (validated.role !== expectedRole) {
      throw new Error('WELCOME_ROLE_MISMATCH');
    }
    return validated;
  } finally {
    derived.encKey.fill(0);
    derived.claimToken.fill(0);
    derived.claimTokenHash.fill(0);
  }
}

// ============================================================================
// 9. Multi-Version App-Key KeyringMap (v1..vN, CONTRACT.md §8.4)
// ============================================================================

/**
 * Stores historical and active `app_key` versions (`v1..vN`) alongside `activeVersion`.
 * Decrypts historical D1 rows by their stored `key_version` without mass re-encryption;
 * all new writes always use `activeVersion`.
 */
export class KeyringMap {
  private readonly keys = new Map<number, Uint8Array>();
  private activeVersionValue = 0;

  constructor(
    initialKeys?: Record<number | string, Uint8Array | string> | Map<number, Uint8Array>,
    activeVersion?: number
  ) {
    if (initialKeys instanceof Map) {
      for (const [ver, keyBytes] of initialKeys.entries()) {
        this.addKey(ver, keyBytes, false);
      }
    } else if (initialKeys !== undefined) {
      if (!isPlainRecord(initialKeys)) {
        throw new Error('KEYRING_INVALID_INITIAL_KEYS');
      }
      for (const [rawVer, keyVal] of Object.entries(initialKeys)) {
        if (!POSITIVE_INT_KEY_REGEX.test(rawVer)) {
          throw new Error(`KEYRING_INVALID_VERSION_KEY:${rawVer}`);
        }
        this.addKey(Number(rawVer), keyVal, false);
      }
    }

    if (activeVersion !== undefined) {
      this.setActiveVersion(activeVersion);
    } else if (this.keys.size > 0) {
      const versions = this.listVersions();
      this.activeVersionValue = versions[versions.length - 1];
    }
  }

  static fromBase64UrlRecord(appKeys: Record<string, string>, activeVersion?: number): KeyringMap {
    const validated = validateAppKeysRecord(
      appKeys,
      activeVersion ?? Math.max(...Object.keys(appKeys).map((k) => Number(k)))
    );
    return new KeyringMap(validated.app_keys, validated.active_app_key_version);
  }

  get activeVersion(): number {
    if (this.activeVersionValue < 1 || !this.keys.has(this.activeVersionValue)) {
      throw new Error('KEYRING_EMPTY');
    }
    return this.activeVersionValue;
  }

  get size(): number {
    return this.keys.size;
  }

  listVersions(): number[] {
    return Array.from(this.keys.keys()).sort((a, b) => a - b);
  }

  hasVersion(version: number): boolean {
    if (!Number.isSafeInteger(version) || version < 1) return false;
    return this.keys.has(version);
  }

  addKey(version: number, keyBytesOrB64u: Uint8Array | string, setAsActive = false): void {
    const ver = assertPositiveSafeVersion(version, 'key_version');
    let copy: Uint8Array;
    if (typeof keyBytesOrB64u === 'string') {
      copy = decodeNonZeroKey32B64u(keyBytesOrB64u.trim(), `app_key_v${ver}`);
    } else {
      assertNonZeroKey32(keyBytesOrB64u, `app_key_v${ver}`);
      copy = keyBytesOrB64u.slice();
    }
    const existing = this.keys.get(ver);
    if (existing) {
      existing.fill(0);
    }
    this.keys.set(ver, copy);
    if (setAsActive || this.activeVersionValue === 0) {
      this.activeVersionValue = ver;
    }
  }

  setActiveVersion(version: number): void {
    const ver = assertPositiveSafeVersion(version, 'active_version');
    if (!this.keys.has(ver)) {
      throw new Error(`KEYRING_VERSION_NOT_FOUND:${ver}`);
    }
    this.activeVersionValue = ver;
  }

  /**
   * Adds a strictly newer key version and promotes it to `activeVersion`,
   * preserving all previous versions (`v1..vN-1`) for read compatibility.
   */
  rotateKey(newVersion: number, newKeyBytesOrB64u: Uint8Array | string): void {
    const ver = assertPositiveSafeVersion(newVersion, 'new_key_version');
    if (this.activeVersionValue > 0 && ver <= this.activeVersionValue) {
      throw new Error('KEYRING_ROTATION_MUST_INCREASE_VERSION');
    }
    this.addKey(ver, newKeyBytesOrB64u, true);
  }

  getKey(version: number): Uint8Array {
    const ver = assertPositiveSafeVersion(version, 'key_version');
    const found = this.keys.get(ver);
    if (!found) {
      throw new Error(`KEYRING_VERSION_NOT_FOUND:${ver}`);
    }
    return found.slice();
  }

  getActiveKey(): { version: number; keyBytes: Uint8Array } {
    const ver = this.activeVersion;
    return {
      version: ver,
      keyBytes: this.getKey(ver),
    };
  }

  toRecord(): Record<number, Uint8Array> {
    const out: Record<number, Uint8Array> = {};
    for (const ver of this.listVersions()) {
      out[ver] = this.getKey(ver);
    }
    return out;
  }

  toBase64UrlRecord(): { app_keys: Record<string, string>; active_app_key_version: number } {
    const activeVer = this.activeVersion;
    const app_keys: Record<string, string> = {};
    for (const ver of this.listVersions()) {
      const k = this.keys.get(ver)!;
      app_keys[String(ver)] = bytesToBase64Url(k);
    }
    return { app_keys, active_app_key_version: activeVer };
  }

  /**
   * Encrypts a new entry strictly using `activeVersion`.
   */
  async encryptForActiveVersion(params: {
    plaintextUtf8: string;
    buildAad: (keyVersion: number) => string;
    bucketSize?: number;
    deterministic?: { salt16?: Uint8Array; nonce12?: Uint8Array };
  }): Promise<{ keyVersion: number; envelopeB64u: string; aadUtf8: string }> {
    const { version, keyBytes } = this.getActiveKey();
    try {
      const aadUtf8 = params.buildAad(version);
      const envelopeB64u = await encryptGcmV2Envelope(
        params.plaintextUtf8,
        keyBytes,
        aadUtf8,
        params.bucketSize ?? BUCKET_SIZE_CATALOG,
        params.deterministic
      );
      return { keyVersion: version, envelopeB64u, aadUtf8 };
    } finally {
      keyBytes.fill(0);
    }
  }

  /**
   * Decrypts a historical or current entry using its stored `keyVersion` (`v1..vN`).
   */
  async decryptForVersion(params: {
    envelopeB64u: string;
    keyVersion: number;
    aadUtf8: string;
    bucketSize?: number;
    maxInflateBytes?: number;
  }): Promise<string> {
    const keyBytes = this.getKey(params.keyVersion);
    try {
      return await decryptGcmV2Envelope(
        params.envelopeB64u,
        keyBytes,
        params.aadUtf8,
        params.bucketSize ?? BUCKET_SIZE_CATALOG,
        params.maxInflateBytes ?? 512 * 1024
      );
    } finally {
      keyBytes.fill(0);
    }
  }

  destroy(): void {
    for (const buf of this.keys.values()) {
      buf.fill(0);
    }
    this.keys.clear();
    this.activeVersionValue = 0;
  }
}

// ============================================================================
// 10. Deterministic 3-Symbol Visual SAS (32^3 = 32,768, CONTRACT.md §8.5)
// ============================================================================

export interface VisualSasSymbol {
  readonly index: number;
  readonly emoji: string;
  readonly word: string;
  readonly label: string;
}

export interface VisualSas3Result {
  indices: [number, number, number];
  symbols: [VisualSasSymbol, VisualSasSymbol, VisualSasSymbol];
  display: string;
  digestHex: string;
}

const RAW_VISUAL_SAS_ENTRIES: ReadonlyArray<readonly [string, string]> = [
  ['☀️', 'Sonne'],
  ['🚲', 'Fahrrad'],
  ['🌲', 'Baum'],
  ['⚓', 'Anker'],
  ['🏠', 'Haus'],
  ['🔑', 'Schlüssel'],
  ['🎸', 'Gitarre'],
  ['⛵', 'Schiff'],
  ['🌙', 'Mond'],
  ['⭐', 'Stern'],
  ['🔥', 'Feuer'],
  ['☔', 'Schirm'],
  ['🍎', 'Apfel'],
  ['☕', 'Kaffee'],
  ['⏰', 'Wecker'],
  ['📖', 'Buch'],
  ['🔔', 'Glocke'],
  ['📷', 'Kamera'],
  ['🚂', 'Zug'],
  ['🚀', 'Rakete'],
  ['👑', 'Krone'],
  ['💎', 'Diamant'],
  ['🎈', 'Ballon'],
  ['🎁', 'Geschenk'],
  ['⚽', 'Ball'],
  ['🌻', 'Blume'],
  ['🐟', 'Fisch'],
  ['🐱', 'Katze'],
  ['🐶', 'Hund'],
  ['🐝', 'Biene'],
  ['🐸', 'Frosch'],
  ['⛺', 'Zelt'],
] as const;

export const VISUAL_SAS_SYMBOLS_32: readonly VisualSasSymbol[] = Object.freeze(
  RAW_VISUAL_SAS_ENTRIES.map(([emoji, word], index) =>
    Object.freeze({
      index,
      emoji,
      word,
      label: `${emoji} ${word}`,
    })
  )
);

/**
 * Deterministically maps arbitrary bytes or a UTF-8 string via SHA-256 to 3 distinct-shape,
 * colorblind-safe symbols (first 15 bits MSB-first: 3 × 5 bits = 0..31 -> 32,768 combinations).
 */
export async function deriveVisualSas3(bytesOrString: Uint8Array | string): Promise<VisualSas3Result> {
  let inputBytes: Uint8Array;
  if (typeof bytesOrString === 'string') {
    inputBytes = utf8ToBytes(bytesOrString);
  } else if (bytesOrString instanceof Uint8Array) {
    inputBytes = bytesOrString;
  } else {
    throw new Error('VISUAL_SAS_INVALID_INPUT');
  }
  const digest = await sha256(inputBytes);
  const bits16 = (digest[0] << 8) | digest[1];
  const idx0 = (bits16 >>> 11) & 0x1f;
  const idx1 = (bits16 >>> 6) & 0x1f;
  const idx2 = (bits16 >>> 1) & 0x1f;

  const s0 = VISUAL_SAS_SYMBOLS_32[idx0];
  const s1 = VISUAL_SAS_SYMBOLS_32[idx1];
  const s2 = VISUAL_SAS_SYMBOLS_32[idx2];

  return {
    indices: [idx0, idx1, idx2],
    symbols: [s0, s1, s2],
    display: `${s0.label} · ${s1.label} · ${s2.label}`,
    digestHex: bytesToHex(digest),
  };
}

// ============================================================================
// 11. Zero-Knowledge Recovery Primitives (CONTRACT.md §8.6-8.8)
//     a) 2-Tresor-Split (2-of-2 XOR) + Recovery Vault V1
//     b) Admin-Treuhänder (RFC-7748 X25519 User-Key Escrow V1)
//     c) VIP-Clubkarte (256-Bit QR Secret or 16-Char Fallback + card_id)
// ============================================================================

export interface RecoverySecretSplit2of2 {
  secret: Uint8Array;
  partA: Uint8Array;
  partAB64u: string;
  partB: Uint8Array;
  partBB64u: string;
}

export interface RecoveryPinAuthMaterial {
  pinToken: Uint8Array;
  pinTokenB64u: string;
  pinTokenHash: Uint8Array;
  pinTokenHashB64u: string;
}

export interface RecoveryVaultPayloadV1 {
  schema: 1;
  app_keys: Record<string, string>;
  active_app_key_version: number;
  user_key_b64u: string;
  user_psk_b64u?: string;
  admin_ed25519_pubkey: string;
  admin_escrow_x25519_pubkey?: string;
  created_at?: number;
}

/**
 * Splits a 32-byte recovery secret into two 32-byte XOR shares:
 * - `partA` (stored on Worker/D1, optionally gated by a rate-limited 4-digit PIN auth token)
 * - `partB = secret XOR partA` (stored in Telegram CloudStorage)
 * Neither D1 nor Telegram CloudStorage alone learns a single bit of `secret`.
 */
export function splitRecoverySecret2of2(
  secret32?: Uint8Array,
  deterministicPartA32?: Uint8Array
): RecoverySecretSplit2of2 {
  const secret = secret32 ? secret32.slice() : crypto.getRandomValues(new Uint8Array(RAW_KEY_BYTES));
  assertNonZeroKey32(secret, 'recovery_secret');

  let partA: Uint8Array;
  if (deterministicPartA32) {
    assertNonZeroKey32(deterministicPartA32, 'recovery_part_a');
    partA = deterministicPartA32.slice();
  } else {
    const rndPartA = new Uint8Array(RAW_KEY_BYTES);
    crypto.getRandomValues(rndPartA);
    while (isAllZeroBytes(rndPartA) || timingSafeEqualBytes(rndPartA, secret)) {
      crypto.getRandomValues(rndPartA);
    }
    partA = rndPartA;
  }
  const partB = new Uint8Array(RAW_KEY_BYTES);
  for (let i = 0; i < RAW_KEY_BYTES; i++) {
    partB[i] = secret[i] ^ partA[i];
  }
  if (isAllZeroBytes(partB)) {
    secret.fill(0);
    partA.fill(0);
    throw new Error('RECOVERY_SPLIT_DEGENERATE_PART_B');
  }
  return {
    secret,
    partA,
    partAB64u: bytesToBase64Url(partA),
    partB,
    partBB64u: bytesToBase64Url(partB),
  };
}

/**
 * Recombines `partA` (from D1) and `partB` (from Telegram CloudStorage) via XOR to restore the 32-byte recovery secret.
 */
export function combineRecoverySecret2of2(
  partA: Uint8Array | string,
  partB: Uint8Array | string
): Uint8Array {
  const aIsOwned = typeof partA === 'string';
  const bIsOwned = typeof partB === 'string';
  const aBytes = aIsOwned ? decodeNonZeroKey32B64u(partA.trim(), 'recovery_part_a') : partA;
  const bBytes = bIsOwned ? decodeNonZeroKey32B64u(partB.trim(), 'recovery_part_b') : partB;
  try {
    assertNonZeroKey32(aBytes, 'recovery_part_a');
    assertNonZeroKey32(bBytes, 'recovery_part_b');
    const secret = new Uint8Array(RAW_KEY_BYTES);
    for (let i = 0; i < RAW_KEY_BYTES; i++) {
      secret[i] = aBytes[i] ^ bBytes[i];
    }
    if (isAllZeroBytes(secret)) {
      throw new Error('RECOVERY_SPLIT_ALL_ZERO_SECRET');
    }
    return secret;
  } finally {
    if (aIsOwned) aBytes.fill(0);
    if (bIsOwned) bBytes.fill(0);
  }
}

/**
 * Derives an optional 4-digit server-side guard token ONLY for rate-limited retrieval of `partA` from D1.
 * NEVER used as a standalone encryption key (the vault is always encrypted with the full 256-bit `partA XOR partB`).
 */
export async function deriveRecoveryPinAuthTokenV1(
  pin4: string,
  userHash: string,
  vaultId: string
): Promise<RecoveryPinAuthMaterial> {
  if (typeof pin4 !== 'string' || !RECOVERY_PIN4_REGEX.test(pin4)) {
    throw new Error('RECOVERY_PIN_INVALID_FORMAT');
  }
  assertValidContractId(userHash, 'user_hash');
  assertValidContractId(vaultId, 'vault_id');

  const pinBytes = utf8ToBytes(pin4);
  const salt = utf8ToBytes(`TP_RECOVERY_PIN_V1:${userHash}:${vaultId}`);
  let pinToken: Uint8Array | null = null;
  let pinTokenHash: Uint8Array | null = null;
  let succeeded = false;
  try {
    pinToken = await pbkdf2Sha256(pinBytes, salt, WELCOME_PBKDF2_ITERATIONS, 32);
    pinTokenHash = await sha256(pinToken);
    const pinTokenB64u = bytesToBase64Url(pinToken);
    const pinTokenHashB64u = bytesToBase64Url(pinTokenHash);
    succeeded = true;
    return { pinToken, pinTokenB64u, pinTokenHash, pinTokenHashB64u };
  } finally {
    pinBytes.fill(0);
    if (!succeeded) {
      if (pinToken) pinToken.fill(0);
      if (pinTokenHash) pinTokenHash.fill(0);
    }
  }
}

export function buildRecoveryVaultAadV1(userHash: string, vaultVersion = 1): string {
  assertValidContractId(userHash, 'user_hash');
  const ver = assertPositiveSafeVersion(vaultVersion, 'vault_version');
  return `TP_RECOVERY_VAULT_AAD_V1:${userHash}:${ver}`;
}

function validateRecoveryVaultPayloadV1(raw: unknown): RecoveryVaultPayloadV1 {
  if (!isPlainRecord(raw)) {
    throw new Error('RECOVERY_VAULT_PAYLOAD_INVALID');
  }
  if (raw.schema !== 1) {
    throw new Error('RECOVERY_VAULT_UNSUPPORTED_SCHEMA');
  }
  const { app_keys, active_app_key_version } = validateAppKeysRecord(raw.app_keys, raw.active_app_key_version);

  if (typeof raw.user_key_b64u !== 'string') {
    throw new Error('RECOVERY_VAULT_USER_KEY_MISSING');
  }
  const userKeyB64u = raw.user_key_b64u.trim();
  const ukBytes = decodeNonZeroKey32B64u(userKeyB64u, 'user_key_b64u');
  ukBytes.fill(0);

  let userPskB64u: string | undefined;
  if (raw.user_psk_b64u !== undefined) {
    if (typeof raw.user_psk_b64u !== 'string' || !raw.user_psk_b64u.trim()) {
      throw new Error('RECOVERY_VAULT_INVALID_USER_PSK');
    }
    userPskB64u = raw.user_psk_b64u.trim();
    const pskBytes = decodeNonZeroKey32B64u(userPskB64u, 'user_psk_b64u');
    pskBytes.fill(0);
  }

  if (typeof raw.admin_ed25519_pubkey !== 'string') {
    throw new Error('RECOVERY_VAULT_ADMIN_PUBKEY_MISSING');
  }
  const adminEd25519Pubkey = raw.admin_ed25519_pubkey.trim();
  decodeEd25519PublicKey32(adminEd25519Pubkey, 'admin_ed25519_pubkey');

  let adminEscrowX25519Pubkey: string | undefined;
  if (raw.admin_escrow_x25519_pubkey !== undefined) {
    if (typeof raw.admin_escrow_x25519_pubkey !== 'string') {
      throw new Error('RECOVERY_VAULT_INVALID_ESCROW_PUBKEY');
    }
    adminEscrowX25519Pubkey = raw.admin_escrow_x25519_pubkey.trim();
    decodeX25519PublicKey32(adminEscrowX25519Pubkey, 'admin_escrow_x25519_pubkey');
    if (adminEscrowX25519Pubkey === adminEd25519Pubkey) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }
  }

  let createdAt: number | undefined;
  if (raw.created_at !== undefined) {
    if (typeof raw.created_at !== 'number' || !Number.isSafeInteger(raw.created_at) || raw.created_at < 0) {
      throw new Error('RECOVERY_VAULT_INVALID_CREATED_AT');
    }
    createdAt = raw.created_at;
  }

  return {
    schema: 1,
    app_keys,
    active_app_key_version,
    user_key_b64u: userKeyB64u,
    ...(userPskB64u !== undefined ? { user_psk_b64u: userPskB64u } : {}),
    admin_ed25519_pubkey: adminEd25519Pubkey,
    ...(adminEscrowX25519Pubkey !== undefined ? { admin_escrow_x25519_pubkey: adminEscrowX25519Pubkey } : {}),
    ...(createdAt !== undefined ? { created_at: createdAt } : {}),
  };
}

/**
 * Seals the user's Recovery Vault V1 (`0x02`-GCM, 1024-B bucket) with the 32-byte `partA XOR partB` secret.
 */
export async function sealRecoveryVaultV1(params: {
  recoverySecret32: Uint8Array;
  userHash: string;
  vaultVersion?: number;
  payload: RecoveryVaultPayloadV1;
  deterministic?: { salt16?: Uint8Array; nonce12?: Uint8Array };
}): Promise<{ envelopeB64u: string; aadUtf8: string }> {
  assertNonZeroKey32(params.recoverySecret32, 'recovery_secret');
  const canonical = validateRecoveryVaultPayloadV1(params.payload);
  const aadUtf8 = buildRecoveryVaultAadV1(params.userHash, params.vaultVersion ?? 1);
  const envelopeB64u = await encryptGcmV2Envelope(
    JSON.stringify(canonical),
    params.recoverySecret32,
    aadUtf8,
    BUCKET_SIZE_CATALOG,
    params.deterministic
  );
  return { envelopeB64u, aadUtf8 };
}

/**
 * Opens and validates a Recovery Vault V1 sealed by `sealRecoveryVaultV1`.
 */
export async function openRecoveryVaultV1(params: {
  envelopeB64u: string;
  recoverySecret32: Uint8Array;
  userHash: string;
  vaultVersion?: number;
}): Promise<RecoveryVaultPayloadV1> {
  assertNonZeroKey32(params.recoverySecret32, 'recovery_secret');
  const aadUtf8 = buildRecoveryVaultAadV1(params.userHash, params.vaultVersion ?? 1);
  const jsonStr = await decryptGcmV2Envelope(
    params.envelopeB64u,
    params.recoverySecret32,
    aadUtf8,
    BUCKET_SIZE_CATALOG,
    64 * 1024
  );
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonStr);
  } catch {
    throw new Error('RECOVERY_VAULT_INVALID_JSON');
  }
  return validateRecoveryVaultPayloadV1(parsedRaw);
}

// --- 11b. Admin-Treuhänder (RFC-7748 X25519 User-Key Escrow V1) ---

export interface AdminEscrowX25519KeyPair {
  privateKey32: Uint8Array;
  publicKey32: Uint8Array;
  publicKeyB64u: string;
}

/**
 * Generates an independent RFC-7748 X25519 Admin Escrow keypair (strictly separate from Admin Ed25519).
 */
export function generateAdminEscrowX25519KeyPair(): AdminEscrowX25519KeyPair {
  const privateKey32 = x25519.utils.randomPrivateKey();
  const publicKey32 = deriveX25519PublicKeyRaw(privateKey32);
  assertCanonicalX25519PublicKey32(publicKey32, 'admin_escrow_x25519_pubkey');
  return {
    privateKey32,
    publicKey32,
    publicKeyB64u: bytesToBase64Url(publicKey32),
  };
}

export function buildUserKeyEscrowInfoV1(params: {
  userHash: string;
  keyVersion: number;
  ephPubB64u: string;
  adminEscrowX25519PubB64u: string;
}): string {
  assertValidContractId(params.userHash, 'user_hash');
  const ver = assertPositiveSafeVersion(params.keyVersion, 'user_key_version');
  decodeX25519PublicKey32(params.ephPubB64u, 'eph_pub_b64u');
  decodeX25519PublicKey32(params.adminEscrowX25519PubB64u, 'admin_escrow_x25519_pubkey');
  return `TP_ESCROW_V1|${params.userHash}|${ver}|${params.ephPubB64u}|${params.adminEscrowX25519PubB64u}`;
}

/**
 * Seals EXCLUSIVELY `user_key_b64u` (exact 32 raw bytes) as a `0x02` key-committing X25519 envelope
 * to the independent RFC-7748 Admin Escrow X25519 public key (strictly separate from Admin Ed25519).
 * Wire format (125 B): `[0x02] || eph_pub (32 B) || hkdf_salt (16 B) || gcm_nonce (12 B) || kcommit (16 B) || ct+tag (48 B)`.
 */
export async function sealUserKeyEscrowV1(params: {
  userKeyB64u: string;
  userHash: string;
  adminEscrowX25519PubB64u: string;
  adminEd25519PubKeyB64u?: string;
  keyVersion?: number;
  deterministic?: {
    ephPriv32?: Uint8Array;
    hkdfSalt16?: Uint8Array;
    gcmNonce12?: Uint8Array;
  };
}): Promise<{ envelopeB64u: string; infoUtf8: string; keyVersion: number }> {
  assertValidContractId(params.userHash, 'user_hash');
  const keyVersion = assertPositiveSafeVersion(params.keyVersion ?? 1, 'user_key_version');
  const adminEscrowPubClean = String(params.adminEscrowX25519PubB64u ?? '').trim();
  const adminEscrowPub32 = decodeX25519PublicKey32(adminEscrowPubClean, 'admin_escrow_x25519_pubkey');
  if (params.adminEd25519PubKeyB64u !== undefined) {
    const adminEdClean = String(params.adminEd25519PubKeyB64u).trim();
    decodeEd25519PublicKey32(adminEdClean, 'admin_ed25519_pubkey');
    if (adminEdClean === adminEscrowPubClean) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }
  }

  const userKey32 = decodeNonZeroKey32B64u(String(params.userKeyB64u ?? '').trim(), 'user_key_b64u');
  const isLocalEphPriv = !params.deterministic?.ephPriv32;
  const ephPriv32 = params.deterministic?.ephPriv32 ?? x25519.utils.randomPrivateKey();
  let shared: Uint8Array | null = null;
  let okm: Uint8Array | null = null;
  let wrapKey: Uint8Array | null = null;
  try {
    const ephPub32 = deriveX25519PublicKeyRaw(ephPriv32);
    assertCanonicalX25519PublicKey32(ephPub32, 'eph_pub');
    const ephPubB64u = bytesToBase64Url(ephPub32);
    const hkdfSalt16 = params.deterministic?.hkdfSalt16 ?? crypto.getRandomValues(new Uint8Array(GCM_SALT_BYTES));
    if (hkdfSalt16.byteLength !== GCM_SALT_BYTES) {
      throw new Error(`Invalid hkdf_salt length: expected ${GCM_SALT_BYTES}`);
    }
    const gcmNonce12 = params.deterministic?.gcmNonce12 ?? crypto.getRandomValues(new Uint8Array(GCM_NONCE_BYTES));
    if (gcmNonce12.byteLength !== GCM_NONCE_BYTES) {
      throw new Error(`Invalid gcm_nonce length: expected ${GCM_NONCE_BYTES}`);
    }

    shared = computeX25519SharedSecretStrict(ephPriv32, adminEscrowPub32);
    const infoUtf8 = buildUserKeyEscrowInfoV1({
      userHash: params.userHash,
      keyVersion,
      ephPubB64u,
      adminEscrowX25519PubB64u: adminEscrowPubClean,
    });
    okm = await hkdfSha256(shared, hkdfSalt16, utf8ToBytes(infoUtf8), 48);
    wrapKey = okm.slice(0, 32);
    const kcommit = okm.subarray(32, 48);

    const ctWithTag = await encryptGcmV2Raw(wrapKey, gcmNonce12, infoUtf8, userKey32);
    const envelope = new Uint8Array(ESCROW_ENVELOPE_BYTES_V1);
    envelope[0] = ENVELOPE_VERSION_V2;
    envelope.set(ephPub32, 1);
    envelope.set(hkdfSalt16, 33);
    envelope.set(gcmNonce12, 49);
    envelope.set(kcommit, 61);
    envelope.set(ctWithTag, 77);
    return {
      envelopeB64u: bytesToBase64Url(envelope),
      infoUtf8,
      keyVersion,
    };
  } finally {
    userKey32.fill(0);
    if (isLocalEphPriv) ephPriv32.fill(0);
    if (shared) shared.fill(0);
    if (okm) okm.fill(0);
    if (wrapKey) wrapKey.fill(0);
  }
}

/**
 * Opens an Admin Escrow `0x02` X25519 envelope using the Admin's independent X25519 escrow private key
 * and returns the recovered 32-byte `user_key`.
 */
export async function openUserKeyEscrowV1(params: {
  envelopeB64u: string;
  userHash: string;
  adminEscrowX25519Priv32: Uint8Array;
  adminEd25519PubKeyB64u?: string;
  keyVersion?: number;
}): Promise<{ userKey32: Uint8Array; userKeyB64u: string }> {
  assertValidContractId(params.userHash, 'user_hash');
  const keyVersion = assertPositiveSafeVersion(params.keyVersion ?? 1, 'user_key_version');
  assertNonZeroKey32(params.adminEscrowX25519Priv32, 'admin_escrow_x25519_priv');

  const adminEscrowPub32 = deriveX25519PublicKeyRaw(params.adminEscrowX25519Priv32);
  const adminEscrowPubB64u = bytesToBase64Url(adminEscrowPub32);
  if (params.adminEd25519PubKeyB64u !== undefined) {
    const adminEdClean = String(params.adminEd25519PubKeyB64u).trim();
    decodeEd25519PublicKey32(adminEdClean, 'admin_ed25519_pubkey');
    if (adminEdClean === adminEscrowPubB64u) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }
  }

  const raw = base64UrlToBytes(params.envelopeB64u);
  if (raw.byteLength !== ESCROW_ENVELOPE_BYTES_V1) {
    throw new Error('ESCROW_V1_ENVELOPE_LENGTH_INVALID');
  }
  if (raw[0] !== ENVELOPE_VERSION_V2) {
    throw new Error(`ESCROW_V1_UNEXPECTED_VERSION:${raw[0]}`);
  }
  const ephPub32 = raw.subarray(1, 33);
  assertCanonicalX25519PublicKey32(ephPub32, 'eph_pub');
  const hkdfSalt16 = raw.subarray(33, 49);
  const gcmNonce12 = raw.subarray(49, 61);
  const envKcommit = raw.subarray(61, 77);
  const ctWithTag = raw.subarray(77);

  let shared: Uint8Array | null = null;
  let okm: Uint8Array | null = null;
  let wrapKey: Uint8Array | null = null;
  try {
    shared = computeX25519SharedSecretStrict(params.adminEscrowX25519Priv32, ephPub32);
    const infoUtf8 = buildUserKeyEscrowInfoV1({
      userHash: params.userHash,
      keyVersion,
      ephPubB64u: bytesToBase64Url(ephPub32),
      adminEscrowX25519PubB64u: adminEscrowPubB64u,
    });
    okm = await hkdfSha256(shared, hkdfSalt16, utf8ToBytes(infoUtf8), 48);
    wrapKey = okm.slice(0, 32);
    const kcommit = okm.subarray(32, 48);
    if (!timingSafeEqualBytes(envKcommit, kcommit)) {
      throw new Error('ESCROW_V1_KCOMMIT_MISMATCH');
    }
    const userKey32 = await decryptGcmV2Raw(wrapKey, gcmNonce12, infoUtf8, ctWithTag);
    if (userKey32.byteLength !== RAW_KEY_BYTES || isAllZeroBytes(userKey32)) {
      userKey32.fill(0);
      throw new Error('ESCROW_V1_INVALID_USER_KEY');
    }
    return {
      userKey32,
      userKeyB64u: bytesToBase64Url(userKey32),
    };
  } finally {
    if (shared) shared.fill(0);
    if (okm) okm.fill(0);
    if (wrapKey) wrapKey.fill(0);
  }
}

// --- 11c. VIP-Clubkarte (256-Bit Secret or 16-Char Fallback + revocable card_id) ---

export type ClubCardSecretMode = 'secret256' | 'code16';

export interface ClubCardKeyMaterial {
  encKey: Uint8Array;
  claimToken: Uint8Array;
  claimTokenB64u: string;
  claimTokenHash: Uint8Array;
  claimTokenHashB64u: string;
}

export interface ParsedClubCardV1 {
  schema: 1;
  cardId: string;
  mode: ClubCardSecretMode;
  secret32?: Uint8Array;
  secretB64u?: string;
  code16Normalized?: string;
  code16Formatted?: string;
  payloadString: string;
}

export interface GeneratedClubCardV1 extends ParsedClubCardV1 {
  qrFragmentUrl?: string;
  encKey: Uint8Array;
  claimToken: Uint8Array;
  claimTokenB64u: string;
  claimTokenHash: Uint8Array;
  claimTokenHashB64u: string;
}

export function buildClubCardEnvelopeAadV1(
  cardId: string,
  deviceTier: WelcomeDeviceTier,
  role: WelcomeRole = 'vip'
): string {
  assertValidContractId(cardId, 'card_id');
  if (deviceTier !== 'leaf' && deviceTier !== 'trusted') {
    throw new Error('CLUBCARD_INVALID_DEVICE_TIER');
  }
  if (role !== 'vip') {
    throw new Error('CLUBCARD_INVALID_ROLE');
  }
  return `TP_CLUBCARD_AAD_V1:${cardId}:${deviceTier}:${role}`;
}

/**
 * Derives domain-separated Club Card keys (`encKey` != `claimTokenHash`) bound to `card_id`:
 * - `secret256`: direct HKDF-SHA256 from 256-bit random card secret
 * - `code16`: PBKDF2-HMAC-SHA256 (310,000 iters) -> HKDF-SHA256
 * Server stores ONLY `(card_id, claimTokenHashB64u)` and can revoke lost paper cards immediately via `card_id`.
 */
export async function deriveClubCardKeysV1(
  params:
    | { cardId: string; mode: 'secret256'; secret32: Uint8Array }
    | { cardId: string; mode: 'code16'; code16: string }
): Promise<ClubCardKeyMaterial> {
  assertValidContractId(params.cardId, 'card_id');
  const salt = utf8ToBytes(`TP_CLUBCARD_V1:${params.cardId}`);
  let masterKey: Uint8Array | null = null;
  let ownMasterKey = false;
  let encKey: Uint8Array | null = null;
  let claimToken: Uint8Array | null = null;
  let claimTokenHash: Uint8Array | null = null;
  let succeeded = false;
  try {
    if (params.mode === 'secret256') {
      assertNonZeroKey32(params.secret32, 'clubcard_secret');
      masterKey = params.secret32;
    } else {
      const norm = normalizeVipInviteCode16(params.code16);
      const codeBytes = utf8ToBytes(norm);
      try {
        masterKey = await pbkdf2Sha256(codeBytes, salt, WELCOME_PBKDF2_ITERATIONS, 32);
        ownMasterKey = true;
      } finally {
        codeBytes.fill(0);
      }
    }
    encKey = await hkdfSha256(masterKey, salt, utf8ToBytes('TP_CLUBCARD_ENC_V1'), 32);
    claimToken = await hkdfSha256(masterKey, salt, utf8ToBytes('TP_CLUBCARD_CLAIM_V1'), 32);
    claimTokenHash = await sha256(claimToken);
    const claimTokenB64u = bytesToBase64Url(claimToken);
    const claimTokenHashB64u = bytesToBase64Url(claimTokenHash);
    succeeded = true;
    return {
      encKey,
      claimToken,
      claimTokenB64u,
      claimTokenHash,
      claimTokenHashB64u,
    };
  } finally {
    if (ownMasterKey && masterKey) masterKey.fill(0);
    if (!succeeded) {
      if (encKey) encKey.fill(0);
      if (claimToken) claimToken.fill(0);
      if (claimTokenHash) claimTokenHash.fill(0);
    }
  }
}

/**
 * Generates a revocable VIP Club Card payload (`TPCARD1:<card_id>.<secret_or_code16>`)
 * with separated `encKey` (client-only) and `claimTokenHashB64u` (server verifier).
 */
export async function generateClubCardPayloadV1(params?: {
  cardId?: string;
  mode?: ClubCardSecretMode;
  workerOrigin?: string;
  deterministicSecret32?: Uint8Array;
  deterministicCode16?: string;
}): Promise<GeneratedClubCardV1> {
  const mode: ClubCardSecretMode = params?.mode ?? 'secret256';
  let cardId: string;
  if (params?.cardId !== undefined) {
    cardId = String(params.cardId).trim();
    assertValidContractId(cardId, 'card_id');
  } else {
    const idRnd = crypto.getRandomValues(new Uint8Array(8));
    cardId = `cc_${bytesToHex(idRnd)}`;
  }

  let qrOrigin: string | undefined;
  if (params?.workerOrigin !== undefined && params.workerOrigin.trim()) {
    const parsedUrl = new URL(params.workerOrigin.trim());
    if (parsedUrl.protocol !== 'https:') {
      throw new Error('CLUBCARD_INVALID_WORKER_ORIGIN');
    }
    qrOrigin = parsedUrl.origin;
  }

  if (mode === 'secret256') {
    const secret32 = params?.deterministicSecret32
      ? params.deterministicSecret32.slice()
      : crypto.getRandomValues(new Uint8Array(RAW_KEY_BYTES));
    assertNonZeroKey32(secret32, 'clubcard_secret');
    const secretB64u = bytesToBase64Url(secret32);
    const payloadString = `TPCARD1:${cardId}.${secretB64u}`;
    const keys = await deriveClubCardKeysV1({ cardId, mode: 'secret256', secret32 });
    return {
      schema: 1,
      cardId,
      mode: 'secret256',
      secret32,
      secretB64u,
      payloadString,
      ...(qrOrigin ? { qrFragmentUrl: `${qrOrigin}/app#card=${payloadString}` } : {}),
      ...keys,
    };
  }

  const formattedCode16 = params?.deterministicCode16
    ? formatVipInviteCode16(params.deterministicCode16)
    : generateVipInviteCode16();
  const normalizedCode16 = normalizeVipInviteCode16(formattedCode16);
  const payloadString = `TPCARD1:${cardId}.${formattedCode16}`;
  const keys = await deriveClubCardKeysV1({ cardId, mode: 'code16', code16: normalizedCode16 });
  return {
    schema: 1,
    cardId,
    mode: 'code16',
    code16Normalized: normalizedCode16,
    code16Formatted: formattedCode16,
    payloadString,
    ...(qrOrigin ? { qrFragmentUrl: `${qrOrigin}/app#card=${payloadString}` } : {}),
    ...keys,
  };
}

/**
 * Parses a VIP Club Card payload string or URL `#card=TPCARD1:...` / `#inv=TPCARD1:...` fragment.
 * Supports both 256-bit QR secrets and 16-char Crockford Base32 fallback codes.
 */
export function parseClubCardPayloadV1(rawInput: string): ParsedClubCardV1 {
  let clean = String(rawInput ?? '').trim();
  if (!clean) {
    throw new Error('CLUBCARD_EMPTY');
  }
  const hashIdx = clean.indexOf('#');
  if (hashIdx >= 0) {
    const frag = clean.slice(hashIdx + 1);
    const fragParams = new URLSearchParams(frag);
    const extracted = String(fragParams.get('card') || fragParams.get('inv') || '').trim();
    if (extracted) {
      clean = extracted;
    }
  }
  const match = clean.match(/TPCARD1:([a-zA-Z0-9_-]{1,64})\.([A-Za-z0-9_\s\u2010-\u2015\u2212-]+)/);
  if (!match) {
    throw new Error('CLUBCARD_FORMAT_INVALID');
  }
  const cardId = match[1];
  assertValidContractId(cardId, 'card_id');
  const rawToken = match[2].trim();

  // Exact 43-char Base64URL token -> 256-bit random secret mode
  if (rawToken.length === RAW_KEY_B64U_LENGTH && RAW_KEY_B64U_REGEX.test(rawToken)) {
    const secret32 = decodeNonZeroKey32B64u(rawToken, 'clubcard_secret');
    return {
      schema: 1,
      cardId,
      mode: 'secret256',
      secret32,
      secretB64u: rawToken,
      payloadString: `TPCARD1:${cardId}.${rawToken}`,
    };
  }

  // Otherwise try 16-char Crockford Base32 fallback code
  const code16Normalized = normalizeVipInviteCode16(rawToken);
  const code16Formatted = formatVipInviteCode16(code16Normalized);
  return {
    schema: 1,
    cardId,
    mode: 'code16',
    code16Normalized,
    code16Formatted,
    payloadString: `TPCARD1:${cardId}.${code16Formatted}`,
  };
}

/**
 * Seals a Welcome-Envelope V1 payload for a VIP Club Card (`0x02`-GCM, 1024-B bucket, AAD bound to `card_id`).
 */
export async function sealClubCardEnvelopeV1(params: {
  card: ParsedClubCardV1 | GeneratedClubCardV1;
  payload: WelcomeEnvelopePayloadV1;
  deterministic?: { salt16?: Uint8Array; nonce12?: Uint8Array };
}): Promise<SealWelcomeEnvelopeResult> {
  const canonical = validateWelcomeEnvelopePayloadV1(params.payload);
  const aadUtf8 = buildClubCardEnvelopeAadV1(params.card.cardId, canonical.device_tier, canonical.role);
  const derived =
    params.card.mode === 'secret256'
      ? await deriveClubCardKeysV1({
          cardId: params.card.cardId,
          mode: 'secret256',
          secret32: params.card.secret32!,
        })
      : await deriveClubCardKeysV1({
          cardId: params.card.cardId,
          mode: 'code16',
          code16: params.card.code16Normalized!,
        });
  try {
    const envelopeB64u = await encryptGcmV2Envelope(
      JSON.stringify(canonical),
      derived.encKey,
      aadUtf8,
      BUCKET_SIZE_CATALOG,
      params.deterministic
    );
    return {
      envelopeB64u,
      aadUtf8,
      claimTokenHashB64u: derived.claimTokenHashB64u,
    };
  } finally {
    derived.encKey.fill(0);
    derived.claimToken.fill(0);
    derived.claimTokenHash.fill(0);
  }
}

/**
 * Opens and strictly validates a VIP Club Card Welcome-Envelope V1.
 */
export async function openClubCardEnvelopeV1(params: {
  envelopeB64u: string;
  card: ParsedClubCardV1 | GeneratedClubCardV1;
  expectedDeviceTier: WelcomeDeviceTier;
  expectedRole?: WelcomeRole;
}): Promise<WelcomeEnvelopePayloadV1> {
  const expectedRole: WelcomeRole = params.expectedRole ?? 'vip';
  const aadUtf8 = buildClubCardEnvelopeAadV1(params.card.cardId, params.expectedDeviceTier, expectedRole);
  const derived =
    params.card.mode === 'secret256'
      ? await deriveClubCardKeysV1({
          cardId: params.card.cardId,
          mode: 'secret256',
          secret32: params.card.secret32!,
        })
      : await deriveClubCardKeysV1({
          cardId: params.card.cardId,
          mode: 'code16',
          code16: params.card.code16Normalized!,
        });
  try {
    const jsonStr = await decryptGcmV2Envelope(
      params.envelopeB64u,
      derived.encKey,
      aadUtf8,
      BUCKET_SIZE_CATALOG,
      64 * 1024
    );
    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(jsonStr);
    } catch {
      throw new Error('CLUBCARD_PAYLOAD_INVALID_JSON');
    }
    const validated = validateWelcomeEnvelopePayloadV1(parsedRaw);
    if (validated.device_tier !== params.expectedDeviceTier) {
      throw new Error('CLUBCARD_DEVICE_TIER_MISMATCH');
    }
    if (validated.role !== expectedRole) {
      throw new Error('CLUBCARD_ROLE_MISMATCH');
    }
    return validated;
  } finally {
    derived.encKey.fill(0);
    derived.claimToken.fill(0);
    derived.claimTokenHash.fill(0);
  }
}

// ============================================================================
// 13. 0-Worker-R2 Snapshot Obfuscated Paths & Ed25519 Manifest Signing (CONTRACT.md §8.10)
// ============================================================================

const R2_SNAP_HKDF_SALT = 'TP_R2_SNAP_V1';
const R2_SNAP_MANIFEST_SIG_PREFIX = 'teleport:v1:sig:r2-snap-manifest:';
const R2_SNAP_CHUNK_FILE_RE = /^tp-snap-\d{4}\.bin$/;
const R2_SNAP_CHUNK_PREFIX_RE = /^s\/[0-9a-f]{32}\/$/;
const R2_SNAP_SHA256_B64U_RE = /^[A-Za-z0-9_-]{43}$/;
const R2_SNAP_MAX_CHUNKS = 500;

export interface R2SnapshotPaths {
  manifestPath: string;
  chunkPrefix: string;
  manifestHashHex: string;
  chunkPrefixHashHex: string;
}

export interface R2SnapshotChunkEntry {
  file: string;
  sha256_b64u: string;
  bytes: number;
  count: number;
}

export interface R2SnapshotManifestUnsigned {
  schema?: 1;
  snapshot_rev: number;
  key_version: number;
  chunk_prefix: string;
  chunks: R2SnapshotChunkEntry[];
  db_epoch_id?: string;
  total_items?: number;
  created_at_ms?: number;
}

export interface R2SnapshotManifestSigned extends R2SnapshotManifestUnsigned {
  schema: 1;
  admin_sig_b64u: string;
}

/**
 * Strictly validates an optional public `https://` origin URL (no userinfo, path, query, fragment,
 * whitespace, control chars, or loopback/private hosts). Returns normalized `parsed.origin` or `null`.
 */
export function normalizePublicHttpsOriginUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 256 || /[\s;'"<>\\\x00-\x1f\x7f]/.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.pathname && parsed.pathname !== '/') return null;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
    (host.includes(':') && /^(::1$|::$|::ffff:|fc|fd|fe[89ab])/i.test(host))
  ) {
    return null;
  }
  return parsed.origin;
}

function normalizeSnapshotRev(snapshotRev: number | string): number {
  let num: number;
  if (typeof snapshotRev === 'number') {
    num = snapshotRev;
  } else if (typeof snapshotRev === 'string' && /^\d{1,15}$/.test(snapshotRev.trim())) {
    num = Number(snapshotRev.trim());
  } else {
    throw new Error('R2_SNAPSHOT_INVALID_REV');
  }
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error('R2_SNAPSHOT_INVALID_REV');
  }
  return num;
}

/**
 * Derives deterministic, unguessable R2 object paths from `appKeyBytes` (32 B) and `snapshotRev`:
 * - Manifest path: `m/<hex32>/tp-snap-manifest.json` via HKDF-SHA256(appKey, "TP_R2_SNAP_V1", "manifest", 16)
 * - Chunk prefix:  `s/<hex32>/` via HKDF-SHA256(appKey, "TP_R2_SNAP_V1", "chunks:" + snapshotRev, 16)
 */
export async function deriveR2SnapshotPaths(
  appKeyBytes: Uint8Array,
  snapshotRev: number | string
): Promise<R2SnapshotPaths> {
  assertNonZeroKey32(appKeyBytes, 'r2_snapshot_app_key');
  const rev = normalizeSnapshotRev(snapshotRev);
  const salt = utf8ToBytes(R2_SNAP_HKDF_SALT);
  const manifestHashBytes = await hkdfSha256(appKeyBytes, salt, utf8ToBytes('manifest'), 16);
  const chunkHashBytes = await hkdfSha256(appKeyBytes, salt, utf8ToBytes(`chunks:${rev}`), 16);
  const manifestHashHex = bytesToHex(manifestHashBytes);
  const chunkPrefixHashHex = bytesToHex(chunkHashBytes);
  return {
    manifestPath: `m/${manifestHashHex}/tp-snap-manifest.json`,
    chunkPrefix: `s/${chunkPrefixHashHex}/`,
    manifestHashHex,
    chunkPrefixHashHex,
  };
}

function encodeLengthPrefixedUtf8Field(value: string): Uint8Array {
  const bytes = utf8ToBytes(value);
  const out = new Uint8Array(4 + bytes.byteLength);
  new DataView(out.buffer).setUint32(0, bytes.byteLength, false);
  out.set(bytes, 4);
  return out;
}

function normalizeAndValidateR2Manifest(raw: unknown): Required<Pick<R2SnapshotManifestUnsigned, 'schema' | 'snapshot_rev' | 'key_version' | 'chunk_prefix' | 'chunks'>> & Pick<R2SnapshotManifestUnsigned, 'db_epoch_id' | 'total_items' | 'created_at_ms'> {
  if (!isPlainRecord(raw)) {
    throw new Error('R2_MANIFEST_INVALID');
  }
  const schema = raw.schema === undefined ? 1 : Number(raw.schema);
  if (schema !== 1) {
    throw new Error('R2_MANIFEST_UNSUPPORTED_SCHEMA');
  }
  const snapshotRev = Number(raw.snapshot_rev);
  if (!Number.isSafeInteger(snapshotRev) || snapshotRev < 1) {
    throw new Error('R2_MANIFEST_INVALID_SNAPSHOT_REV');
  }
  const keyVersion = Number(raw.key_version);
  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new Error('R2_MANIFEST_INVALID_KEY_VERSION');
  }
  if (typeof raw.chunk_prefix !== 'string' || !R2_SNAP_CHUNK_PREFIX_RE.test(raw.chunk_prefix)) {
    throw new Error('R2_MANIFEST_INVALID_CHUNK_PREFIX');
  }
  const chunkPrefix = raw.chunk_prefix;

  let dbEpochId: string | undefined;
  if (raw.db_epoch_id !== undefined) {
    if (typeof raw.db_epoch_id !== 'string' || raw.db_epoch_id.length > 128 || /[\x00-\x1f\x7f]/.test(raw.db_epoch_id)) {
      throw new Error('R2_MANIFEST_INVALID_DB_EPOCH_ID');
    }
    dbEpochId = raw.db_epoch_id;
  }

  let totalItems: number | undefined;
  if (raw.total_items !== undefined) {
    const ti = Number(raw.total_items);
    if (!Number.isSafeInteger(ti) || ti < 0) {
      throw new Error('R2_MANIFEST_INVALID_TOTAL_ITEMS');
    }
    totalItems = ti;
  }

  let createdAtMs: number | undefined;
  if (raw.created_at_ms !== undefined) {
    const ca = Number(raw.created_at_ms);
    if (!Number.isSafeInteger(ca) || ca < 0) {
      throw new Error('R2_MANIFEST_INVALID_CREATED_AT');
    }
    createdAtMs = ca;
  }

  if (!Array.isArray(raw.chunks) || raw.chunks.length === 0 || raw.chunks.length > R2_SNAP_MAX_CHUNKS) {
    throw new Error('R2_MANIFEST_INVALID_CHUNKS');
  }
  const seenFiles = new Set<string>();
  const chunks: R2SnapshotChunkEntry[] = [];
  for (const item of raw.chunks) {
    if (!isPlainRecord(item)) {
      throw new Error('R2_MANIFEST_INVALID_CHUNK_ENTRY');
    }
    const file = typeof item.file === 'string' ? item.file : '';
    const sha256B64u = typeof item.sha256_b64u === 'string' ? item.sha256_b64u : '';
    const bytes = Number(item.bytes);
    const count = Number(item.count);
    if (
      !R2_SNAP_CHUNK_FILE_RE.test(file) ||
      seenFiles.has(file) ||
      !R2_SNAP_SHA256_B64U_RE.test(sha256B64u) ||
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      throw new Error('R2_MANIFEST_INVALID_CHUNK_ENTRY');
    }
    seenFiles.add(file);
    chunks.push({ file, sha256_b64u: sha256B64u, bytes, count });
  }

  return {
    schema: 1,
    snapshot_rev: snapshotRev,
    key_version: keyVersion,
    chunk_prefix: chunkPrefix,
    ...(dbEpochId !== undefined ? { db_epoch_id: dbEpochId } : {}),
    ...(totalItems !== undefined ? { total_items: totalItems } : {}),
    ...(createdAtMs !== undefined ? { created_at_ms: createdAtMs } : {}),
    chunks,
  };
}

/**
 * Builds the canonical Ed25519 signing payload over all canonical R2 snapshot manifest fields
 * (excluding `admin_sig_b64u`) using deterministic length-prefixed framing.
 */
export function buildR2SnapshotManifestSigningBytes(manifest: R2SnapshotManifestUnsigned): Uint8Array {
  const canonical = normalizeAndValidateR2Manifest(manifest);
  const parts: Uint8Array[] = [
    utf8ToBytes(R2_SNAP_MANIFEST_SIG_PREFIX),
    encodeLengthPrefixedUtf8Field(String(canonical.schema)),
    encodeLengthPrefixedUtf8Field(String(canonical.snapshot_rev)),
    encodeLengthPrefixedUtf8Field(String(canonical.key_version)),
    encodeLengthPrefixedUtf8Field(canonical.chunk_prefix),
    encodeLengthPrefixedUtf8Field(canonical.db_epoch_id ?? ''),
    encodeLengthPrefixedUtf8Field(canonical.total_items !== undefined ? String(canonical.total_items) : ''),
    encodeLengthPrefixedUtf8Field(canonical.created_at_ms !== undefined ? String(canonical.created_at_ms) : ''),
    encodeLengthPrefixedUtf8Field(String(canonical.chunks.length)),
  ];
  for (const ch of canonical.chunks) {
    parts.push(
      encodeLengthPrefixedUtf8Field(ch.file),
      encodeLengthPrefixedUtf8Field(ch.sha256_b64u),
      encodeLengthPrefixedUtf8Field(String(ch.bytes)),
      encodeLengthPrefixedUtf8Field(String(ch.count))
    );
  }
  return concatBytes(...parts);
}

/**
 * Signs an R2 snapshot manifest with the Admin Ed25519 private seed (32 bytes)
 * over all canonical manifest fields (excluding `admin_sig_b64u`).
 */
export function signR2SnapshotManifest(
  manifest: R2SnapshotManifestUnsigned,
  adminEd25519Seed32: Uint8Array
): R2SnapshotManifestSigned {
  const canonical = normalizeAndValidateR2Manifest(manifest);
  const msgBytes = buildR2SnapshotManifestSigningBytes(canonical);
  const sig64 = ed25519SignRaw(adminEd25519Seed32, msgBytes);
  return {
    ...canonical,
    admin_sig_b64u: bytesToBase64Url(sig64),
  };
}

/**
 * Strictly verifies an R2 snapshot manifest Ed25519 signature (RFC 8032 `zip215: false`)
 * against the pinned TOFU `adminEd25519PubKeyB64u`.
 */
export function verifyR2SnapshotManifest(
  manifest: R2SnapshotManifestSigned | unknown,
  adminEd25519PubKeyB64u: string
): boolean {
  if (!isPlainRecord(manifest) || typeof manifest.admin_sig_b64u !== 'string') {
    return false;
  }
  const sigB64u = manifest.admin_sig_b64u.trim();
  if (!/^[A-Za-z0-9_-]{86}$/.test(sigB64u)) {
    return false;
  }
  let sig64: Uint8Array;
  let msgBytes: Uint8Array;
  try {
    sig64 = base64UrlToBytes(sigB64u);
    if (sig64.byteLength !== 64) return false;
    msgBytes = buildR2SnapshotManifestSigningBytes(manifest as unknown as R2SnapshotManifestUnsigned);
  } catch {
    return false;
  }
  return ed25519VerifyRaw(adminEd25519PubKeyB64u, sig64, msgBytes);
}



