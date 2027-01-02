import { ed25519, x25519 } from '@noble/curves/ed25519';
import { deflateSync, Inflate } from 'fflate';
import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  ENVELOPE_VERSION_V2,
  computeInviteRegMacB64u,
  decodeInviteBundleTpKey1,
  decodeWrappedUserKeyPayload,
  decryptGcmV2Envelope,
  decryptGcmV2EnvelopeBytes,
  deriveDevicePsk,
  ed25519VerifyRaw,
  encodeInviteBundleTpKey1,
  encodeWrappedUserKeyPayload,
  encryptGcmV2Envelope,
  importGcmV2HkdfBaseKey,
  timingSafeEqualBytes,
  unwrapKeyEnvelopeV2,
  verifyDeviceEncKeyBindSig,
  verifyInviteRegMacB64u,
  wrapKeyEnvelopeV2,
  type TpKey1InviteBundle,
} from './teleport-crypto-v2';

export {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  ENVELOPE_VERSION_V2,
  computeInviteRegMacB64u,
  decodeInviteBundleTpKey1,
  decodeWrappedUserKeyPayload,
  decryptGcmV2Envelope,
  decryptGcmV2EnvelopeBytes,
  deriveDevicePsk,
  encodeInviteBundleTpKey1,
  encodeWrappedUserKeyPayload,
  encryptGcmV2Envelope,
  importGcmV2HkdfBaseKey,
  timingSafeEqualBytes,
  unwrapKeyEnvelopeV2,
  verifyDeviceEncKeyBindSig,
  verifyInviteRegMacB64u,
  wrapKeyEnvelopeV2,
};
export type { TpKey1InviteBundle };

export const TELEPORT_ENVELOPE_VERSION = 0x01;
export const GCM_BLOCK_PAD_MULTIPLE = 256;
export const STREAM_CHUNK_SIZE_BYTES = 200 * 1024 * 1024; // 209715200 (200 MB)
export const ADMIN_PBKDF2_ITERATIONS = 600_000;
export const SAS_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ZERO_32 = new Uint8Array(32);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// ============================================================================
// 1. Base64URL (ohne '='), Hex, UTF-8 & ArrayBuffer Helpers
// ============================================================================

export function utf8ToBytes(str: string): Uint8Array {
  return textEncoder.encode(String(str));
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function withExactSecretBuffer<T>(
  bytes: Uint8Array,
  fn: (buf: ArrayBuffer) => Promise<T>
): Promise<T> {
  const buf = toExactArrayBuffer(bytes);
  try {
    return await fn(buf);
  } finally {
    new Uint8Array(buf).fill(0);
  }
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

const HEX_ENCODE_LUT: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);
const B64U_ENCODE_CODES = new Uint8Array(64);
{
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < 64; i++) B64U_ENCODE_CODES[i] = chars.charCodeAt(i);
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += HEX_ENCODE_LUT[bytes[i]];
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex).trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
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
  return textDecoder.decode(out);
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const clean = String(b64u).trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function normalizeKeyBytes(key: Uint8Array | string, expectedLength?: number, label = 'key'): Uint8Array {
  const isString = typeof key === 'string';
  const bytes = isString ? base64UrlToBytes(key) : key;
  if (expectedLength !== undefined && bytes.byteLength !== expectedLength) {
    const actualLen = bytes.byteLength;
    if (isString) bytes.fill(0);
    throw new Error(`Invalid ${label} length: expected ${expectedLength} bytes, got ${actualLen}`);
  }
  return bytes;
}

export async function sha256Bytes(data: Uint8Array | string): Promise<Uint8Array> {
  const input = typeof data === 'string' ? utf8ToBytes(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', toExactArrayBuffer(input));
  return new Uint8Array(digest);
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return bytesToHex(await sha256Bytes(data));
}

// ============================================================================
// 2. deflate-raw (RFC 1951) mit Auto-Fallback auf fflate (Fire-OS 6/7 & iOS)
// ============================================================================

export const INFLATE_MAX_CATALOG_BYTES = 4 * 1024 * 1024; // 4 MiB (Catalog / Pages)
export const INFLATE_MAX_USER_STATE_BYTES = 512 * 1024; // 512 KiB (Watch-Progress / Watchlist)
export const INFLATE_MAX_AIRLOCK_BYTES = 64 * 1024; // 64 KiB (Airlock / WatchParty)
export const INFLATE_MAX_SRT_BYTES = 2 * 1024 * 1024; // 2 MiB (.srt Subtitles)

function assertValidMaxInflateBytes(maxBytes: number): number {
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > INFLATE_MAX_CATALOG_BYTES) {
    throw new Error(
      `Invalid maxInflateBytes (${maxBytes}): must be integer in [1..${INFLATE_MAX_CATALOG_BYTES}]`
    );
  }
  return maxBytes;
}

export function deflateRawSync(input: Uint8Array): Uint8Array {
  return deflateSync(input);
}

export function inflateRawSync(
  input: Uint8Array,
  maxBytes: number = INFLATE_MAX_CATALOG_BYTES
): Uint8Array {
  const cap = assertValidMaxInflateBytes(maxBytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overflowError: Error | null = null;
  try {
    const inflater = new Inflate((chunk) => {
      if (overflowError) {
        if (chunk && chunk.byteLength > 0) chunk.fill(0);
        return;
      }
      if (chunk && chunk.byteLength > 0) {
        total += chunk.byteLength;
        if (total > cap) {
          chunk.fill(0);
          overflowError = new Error(`Inflated payload exceeds ${cap} byte safety limit`);
          return;
        }
        chunks.push(chunk);
      }
    });

    const SLICE_BYTES = 16 * 1024;
    for (let offset = 0; offset < input.byteLength; offset += SLICE_BYTES) {
      const end = Math.min(offset + SLICE_BYTES, input.byteLength);
      const isFinal = end >= input.byteLength;
      inflater.push(input.subarray(offset, end), isFinal);
      if (overflowError) {
        throw overflowError;
      }
    }
    if (input.byteLength === 0) {
      inflater.push(input, true);
    }
    if (overflowError) {
      throw overflowError;
    }

    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  } finally {
    for (const c of chunks) {
      c.fill(0);
    }
    chunks.length = 0;
  }
}

async function runStreamTransform(
  input: Uint8Array,
  streamInstance: CompressionStream | DecompressionStream,
  maxBytes?: number
): Promise<Uint8Array> {
  const inputBuf = toExactArrayBuffer(input);
  try {
    const blob = new Blob([inputBuf]);
    const transformedStream = blob.stream().pipeThrough(streamInstance);
    if (typeof maxBytes === 'number' && maxBytes > 0) {
      const reader = transformedStream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            total += value.byteLength;
            if (total > maxBytes) {
              value.fill(0);
              await reader.cancel().catch(() => {});
              throw new Error(`Stream output exceeds ${maxBytes} byte safety limit`);
            }
            chunks.push(value);
          }
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        return merged;
      } finally {
        reader.releaseLock();
        for (const c of chunks) {
          c.fill(0);
        }
        chunks.length = 0;
      }
    }
    const ab = await new Response(transformedStream).arrayBuffer();
    return new Uint8Array(ab);
  } finally {
    new Uint8Array(inputBuf).fill(0);
  }
}

export async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate-raw');
      return await runStreamTransform(input, cs);
    } catch (_err) {
      // Fallback for older WebViews (e.g. Fire OS 6/7 or older iOS without 'deflate-raw')
    }
  }
  return deflateSync(input);
}

export async function inflateRaw(
  input: Uint8Array,
  maxBytes: number = INFLATE_MAX_CATALOG_BYTES
): Promise<Uint8Array> {
  const cap = assertValidMaxInflateBytes(maxBytes);
  if (typeof DecompressionStream === 'function') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      return await runStreamTransform(input, ds, cap);
    } catch (err) {
      if (err instanceof Error && err.message.includes('safety limit')) {
        throw err;
      }
      // Fallback for older WebViews (e.g. Fire OS 6/7 or older iOS without 'deflate-raw')
    }
  }
  return inflateRawSync(input, cap);
}

// ============================================================================
// 3. Kanonische AAD-Builder (docs/CONTRACT.md Abschnitt 4.1)
// ============================================================================

function assertSafeAadToken(value: string, label: string, maxLen = 64): string {
  const s = String(value ?? '');
  if (!s || s.length > maxLen || !/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new Error(`Invalid ${label} for canonical AAD/binding (must match ^[A-Za-z0-9_-]{1,${maxLen}}$)`);
  }
  return s;
}

function assertNonNegSafeInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}: expected non-negative integer`);
  }
  return value;
}

function assertPositiveSafeInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid ${label}: expected integer >= 1`);
  }
  return value;
}

export function buildCatalogAad(mediaId: string, keyVersion: number): string {
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  return `v1|media_catalog|${mid}|${kv}`;
}

export function buildSourcesAad(
  mediaId: string,
  season: number,
  episode: number,
  keyVersion: number
): string {
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const s = assertNonNegSafeInt(season, 'season');
  const e = assertNonNegSafeInt(episode, 'episode');
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  return `v1|media_sources|${mid}:${s}:${e}|${kv}`;
}

export function buildProgressAad(
  userHash: string,
  profileId: string,
  mediaId: string,
  season: number,
  episode: number,
  keyVersion: number
): string {
  const uh = assertSafeAadToken(userHash, 'userHash', 64);
  const pid = assertSafeAadToken(profileId, 'profileId', 64);
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const s = assertNonNegSafeInt(season, 'season');
  const e = assertNonNegSafeInt(episode, 'episode');
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  return `v1|watch_progress|${uh}:${pid}:${mid}:${s}:${e}|${kv}`;
}

export function buildWatchlistAad(
  userHash: string,
  profileId: string,
  mediaId: string,
  keyVersion: number
): string {
  const uh = assertSafeAadToken(userHash, 'userHash', 64);
  const pid = assertSafeAadToken(profileId, 'profileId', 64);
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  return `v1|watchlist|${uh}:${pid}:${mid}|${kv}`;
}

export function buildCatalogAadV2(
  mediaId: string,
  keyVersion: number,
  revisionId: number
): string {
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  const rev = assertNonNegSafeInt(revisionId, 'revisionId');
  return `v2|media_catalog|${mid}|${kv}|${rev}`;
}

export function buildSourcesAadV2(
  mediaId: string,
  season: number,
  episode: number,
  keyVersion: number,
  revisionId: number
): string {
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const s = assertNonNegSafeInt(season, 'season');
  const e = assertNonNegSafeInt(episode, 'episode');
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  const rev = assertNonNegSafeInt(revisionId, 'revisionId');
  return `v2|media_sources|${mid}:${s}:${e}|${kv}|${rev}`;
}

export function buildProgressAadV2(
  userHash: string,
  profileId: string,
  mediaId: string,
  season: number,
  episode: number,
  keyVersion: number,
  revisionId: number
): string {
  const uh = assertSafeAadToken(userHash, 'userHash', 64);
  const pid = assertSafeAadToken(profileId, 'profileId', 64);
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const s = assertNonNegSafeInt(season, 'season');
  const e = assertNonNegSafeInt(episode, 'episode');
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  const rev = assertNonNegSafeInt(revisionId, 'revisionId');
  return `v2|watch_progress|${uh}:${pid}:${mid}:${s}:${e}|${kv}|${rev}`;
}

export function buildWatchlistAadV2(
  userHash: string,
  profileId: string,
  mediaId: string,
  keyVersion: number,
  revisionId: number
): string {
  const uh = assertSafeAadToken(userHash, 'userHash', 64);
  const pid = assertSafeAadToken(profileId, 'profileId', 64);
  const mid = assertSafeAadToken(mediaId, 'mediaId', 64);
  const kv = assertPositiveSafeInt(keyVersion, 'keyVersion');
  const rev = assertNonNegSafeInt(revisionId, 'revisionId');
  return `v2|watchlist|${uh}:${pid}:${mid}|${kv}|${rev}`;
}

// ============================================================================
// 4. HKDF-SHA256 & AES-256-GCM-Envelope (256-Byte-Block-Padding)
// ============================================================================

export async function hkdfSha256Bytes(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  byteLength: number
): Promise<Uint8Array> {
  const baseKey = await withExactSecretBuffer(ikm, (ikmBuf) =>
    crypto.subtle.importKey('raw', ikmBuf, 'HKDF', false, ['deriveBits'])
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toExactArrayBuffer(salt),
      info: toExactArrayBuffer(info),
    },
    baseKey,
    byteLength * 8
  );
  return new Uint8Array(bits);
}

async function deriveHkdfAesGcmKey(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const baseKey = await withExactSecretBuffer(ikm, (ikmBuf) =>
    crypto.subtle.importKey('raw', ikmBuf, 'HKDF', false, ['deriveKey'])
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toExactArrayBuffer(salt),
      info: toExactArrayBuffer(info),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

export function padDeflatedBlock256(deflatedBytes: Uint8Array): Uint8Array {
  const deflateLen = deflatedBytes.byteLength;
  const rawTotal = 4 + deflateLen;
  const paddedLen = Math.max(
    GCM_BLOCK_PAD_MULTIPLE,
    Math.ceil(rawTotal / GCM_BLOCK_PAD_MULTIPLE) * GCM_BLOCK_PAD_MULTIPLE
  );
  const padded = new Uint8Array(paddedLen); // zero-filled by default
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  view.setUint32(0, deflateLen, false); // uint32_be(deflateLen)
  padded.set(deflatedBytes, 4);
  return padded;
}

export function unpadDeflatedBlock256(padded: Uint8Array): Uint8Array {
  if (padded.byteLength < GCM_BLOCK_PAD_MULTIPLE || padded.byteLength % GCM_BLOCK_PAD_MULTIPLE !== 0) {
    throw new Error(
      `Invalid AES-GCM padded block length: ${padded.byteLength} (must be multiple of ${GCM_BLOCK_PAD_MULTIPLE})`
    );
  }
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const deflateLen = view.getUint32(0, false);
  if (deflateLen < 1 || deflateLen > padded.byteLength - 4) {
    throw new Error(`Corrupted AES-GCM envelope: deflateLen (${deflateLen}) out of range [1..${padded.byteLength - 4}]`);
  }
  for (let i = 4 + deflateLen; i < padded.byteLength; i++) {
    if (padded[i] !== 0) {
      throw new Error('Corrupted AES-GCM envelope: non-zero padding byte detected');
    }
  }
  return padded.subarray(4, 4 + deflateLen);
}

/**
 * Encrypts plaintext according to docs/CONTRACT.md Section 4.2:
 * [4-Byte uint32_be(deflateLen)][deflate-raw][0x00-Padding to multiple of 256]
 * -> HKDF-SHA256 (16B random salt, info = UTF8(aad))
 * -> fresh 12B random IV -> AES-256-GCM (128-bit tag, AAD = UTF8(aad))
 * -> [0x01 || salt(16B) || iv(12B) || cipher+tag] as Base64URL without '='.
 */
export async function encryptGcmEnvelope(
  masterKey: Uint8Array | string,
  plaintext: Uint8Array | string,
  aad: string
): Promise<string> {
  const shouldZeroKeyCopy = typeof masterKey === 'string';
  const shouldZeroPlainCopy = typeof plaintext === 'string';
  let keyBytes: Uint8Array | null = null;
  let plainBytes: Uint8Array | null = null;
  let deflated: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  try {
    keyBytes = normalizeKeyBytes(masterKey, 32, 'MasterKey');
    plainBytes = typeof plaintext === 'string' ? utf8ToBytes(plaintext) : plaintext;
    const aadBytes = utf8ToBytes(aad);

    deflated = await deflateRaw(plainBytes);
    padded = padDeflatedBlock256(deflated);

    const salt = randomBytes(16);
    const iv = randomBytes(12); // Mandatory fresh 12-byte random IV per write
    const subKey = await deriveHkdfAesGcmKey(keyBytes, salt, aadBytes, ['encrypt']);

    const cipherBuf = await withExactSecretBuffer(padded, (paddedBuf) =>
      crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(iv),
          additionalData: toExactArrayBuffer(aadBytes),
          tagLength: 128,
        },
        subKey,
        paddedBuf
      )
    );
    const cipherBytes = new Uint8Array(cipherBuf);

    const envelope = new Uint8Array(1 + 16 + 12 + cipherBytes.byteLength);
    envelope[0] = TELEPORT_ENVELOPE_VERSION;
    envelope.set(salt, 1);
    envelope.set(iv, 17);
    envelope.set(cipherBytes, 29);

    return bytesToBase64Url(envelope);
  } finally {
    if (shouldZeroPlainCopy && plainBytes) plainBytes.fill(0);
    if (deflated) deflated.fill(0);
    if (padded) padded.fill(0);
    if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
  }
}

/**
 * Decrypts a Base64URL AES-256-GCM envelope from docs/CONTRACT.md Section 4.2.
 * Verifies version byte 0x01, authenticates AAD, verifies 256-byte block alignment,
 * slices exact padded.subarray(4, 4 + deflateLen) and inflates via deflate-raw.
 */
export async function decryptGcmEnvelope(
  masterKey: Uint8Array | string,
  envelopeB64u: string,
  aad: string,
  maxInflateBytes: number = INFLATE_MAX_CATALOG_BYTES
): Promise<Uint8Array> {
  const cap = assertValidMaxInflateBytes(maxInflateBytes);
  const shouldZeroKeyCopy = typeof masterKey === 'string';
  let keyBytes: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  try {
    keyBytes = normalizeKeyBytes(masterKey, 32, 'MasterKey');
    const envelope = base64UrlToBytes(envelopeB64u);

    if (envelope.byteLength < 1 + 16 + 12 + 16 + GCM_BLOCK_PAD_MULTIPLE) {
      throw new Error(`AES-GCM envelope too short (${envelope.byteLength} bytes)`);
    }
    if (envelope[0] !== TELEPORT_ENVELOPE_VERSION) {
      throw new Error(`Unsupported AES-GCM envelope version: 0x${envelope[0].toString(16).padStart(2, '0')}`);
    }

    const salt = envelope.subarray(1, 17);
    const iv = envelope.subarray(17, 29);
    const cipherWithTag = envelope.subarray(29);
    const aadBytes = utf8ToBytes(aad);

    const subKey = await deriveHkdfAesGcmKey(keyBytes, salt, aadBytes, ['decrypt']);
    const paddedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(iv),
        additionalData: toExactArrayBuffer(aadBytes),
        tagLength: 128,
      },
      subKey,
      toExactArrayBuffer(cipherWithTag)
    );

    padded = new Uint8Array(paddedBuf);
    const deflated = unpadDeflatedBlock256(padded);
    return await inflateRaw(deflated, cap);
  } finally {
    if (padded) padded.fill(0);
    if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
  }
}

export async function decryptGcmEnvelopeUtf8(
  masterKey: Uint8Array | string,
  envelopeB64u: string,
  aad: string,
  maxInflateBytes: number = INFLATE_MAX_CATALOG_BYTES
): Promise<string> {
  const plainBytes = await decryptGcmEnvelope(masterKey, envelopeB64u, aad, maxInflateBytes);
  try {
    return bytesToUtf8(plainBytes);
  } finally {
    plainBytes.fill(0);
  }
}

export async function encryptGcmJson(
  masterKey: Uint8Array | string,
  payload: unknown,
  aad: string
): Promise<string> {
  return encryptGcmEnvelope(masterKey, JSON.stringify(payload), aad);
}

export async function decryptGcmJson<T = unknown>(
  masterKey: Uint8Array | string,
  envelopeB64u: string,
  aad: string,
  maxInflateBytes: number = INFLATE_MAX_CATALOG_BYTES
): Promise<T> {
  const text = await decryptGcmEnvelopeUtf8(masterKey, envelopeB64u, aad, maxInflateBytes);
  return JSON.parse(text) as T;
}

/**
 * Production V1.4-Final Write: Envelope 0x02 with HKDF subkey, 16-B kcommit,
 * bucket padding (1 KiB catalog / 4 KiB user-state), and revision_id-bound AAD.
 */
export async function encryptGcmV2(
  masterKey: Uint8Array | string,
  plaintext: Uint8Array | string,
  aadV2: string,
  bucketSize: number
): Promise<string> {
  const shouldZeroKeyCopy = typeof masterKey === 'string';
  let keyBytes: Uint8Array | null = null;
  try {
    keyBytes = normalizeKeyBytes(masterKey, 32, 'MasterKey');
    const plaintextStr = typeof plaintext === 'string' ? plaintext : bytesToUtf8(plaintext);
    return await encryptGcmV2Envelope(plaintextStr, keyBytes, aadV2, bucketSize);
  } finally {
    if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
  }
}

export async function encryptGcmJsonV2(
  masterKey: Uint8Array | string,
  payload: unknown,
  aadV2: string,
  bucketSize: number
): Promise<string> {
  return encryptGcmV2(masterKey, JSON.stringify(payload), aadV2, bucketSize);
}

function isFastCanonicalV2EnvelopePrefix(b64u: string): boolean {
  // In unpadded Base64URL, first byte 0x02 iff char0 === 'A' (65) and char1 in 'g'..'v' (103..118)
  if (b64u.length < 2 || b64u.charCodeAt(0) !== 65) return false;
  const c1 = b64u.charCodeAt(1);
  return c1 >= 103 && c1 <= 118;
}

/**
 * Dual-version Read (0x01 + 0x02) with explicit decompression cap.
 */
export async function decryptGcmEnvelopeAuto(params: {
  masterKey: Uint8Array | string;
  envelopeB64u: string;
  aadV2: string;
  aadV1: string;
  bucketSize: number;
  maxInflateBytes: number;
  hkdfBaseKey?: CryptoKey;
}): Promise<Uint8Array> {
  const cap = assertValidMaxInflateBytes(params.maxInflateBytes);
  if (isFastCanonicalV2EnvelopePrefix(params.envelopeB64u)) {
    const shouldZeroKeyCopy = !params.hkdfBaseKey && typeof params.masterKey === 'string';
    let keyBytes: Uint8Array | null = null;
    try {
      keyBytes = params.hkdfBaseKey
        ? ZERO_32
        : normalizeKeyBytes(params.masterKey, 32, 'MasterKey');
      return await decryptGcmV2EnvelopeBytes(
        params.envelopeB64u,
        keyBytes,
        params.aadV2,
        params.bucketSize,
        cap,
        params.hkdfBaseKey ? { hkdfBaseKey: params.hkdfBaseKey } : undefined
      );
    } finally {
      if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
    }
  }
  const raw = base64UrlToBytes(params.envelopeB64u);
  if (raw.byteLength < 2) {
    throw new Error(`AES-GCM envelope too short (${raw.byteLength} bytes)`);
  }
  const version = raw[0];
  if (version === ENVELOPE_VERSION_V2) {
    const shouldZeroKeyCopy = !params.hkdfBaseKey && typeof params.masterKey === 'string';
    let keyBytes: Uint8Array | null = null;
    try {
      keyBytes = params.hkdfBaseKey
        ? ZERO_32
        : normalizeKeyBytes(params.masterKey, 32, 'MasterKey');
      return await decryptGcmV2EnvelopeBytes(
        params.envelopeB64u,
        keyBytes,
        params.aadV2,
        params.bucketSize,
        cap,
        params.hkdfBaseKey ? { hkdfBaseKey: params.hkdfBaseKey } : undefined
      );
    } finally {
      if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
    }
  }
  if (version === TELEPORT_ENVELOPE_VERSION) {
    return await decryptGcmEnvelope(params.masterKey, params.envelopeB64u, params.aadV1, cap);
  }
  throw new Error(`Unsupported AES-GCM envelope version: 0x${version.toString(16).padStart(2, '0')}`);
}

export async function decryptGcmJsonAuto<T = unknown>(params: {
  masterKey: Uint8Array | string;
  envelopeB64u: string;
  aadV2: string;
  aadV1: string;
  bucketSize: number;
  maxInflateBytes: number;
  hkdfBaseKey?: CryptoKey;
}): Promise<T> {
  const cap = assertValidMaxInflateBytes(params.maxInflateBytes);
  if (isFastCanonicalV2EnvelopePrefix(params.envelopeB64u)) {
    const shouldZeroKeyCopy = !params.hkdfBaseKey && typeof params.masterKey === 'string';
    let keyBytes: Uint8Array | null = null;
    try {
      keyBytes = params.hkdfBaseKey
        ? ZERO_32
        : normalizeKeyBytes(params.masterKey, 32, 'MasterKey');
      const plainStr = await decryptGcmV2Envelope(
        params.envelopeB64u,
        keyBytes,
        params.aadV2,
        params.bucketSize,
        cap,
        params.hkdfBaseKey ? { hkdfBaseKey: params.hkdfBaseKey } : undefined
      );
      return JSON.parse(plainStr) as T;
    } finally {
      if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
    }
  }
  const plainBytes = await decryptGcmEnvelopeAuto(params);
  try {
    return JSON.parse(bytesToUtf8(plainBytes)) as T;
  } finally {
    plainBytes.fill(0);
  }
}

// ============================================================================
// 5. AES-256-CTR-Stream (128-Bit Big-Endian Counter & Arbitrary Byte-Offset Seek)
// ============================================================================

const TWO_POW_128 = 1n << 128n;
const MASK_128 = TWO_POW_128 - 1n;

export function bytesToBigIntBE128(bytes16: Uint8Array): bigint {
  if (bytes16.byteLength !== 16) {
    throw new Error(`Expected 16 bytes for 128-bit BigInt, got ${bytes16.byteLength}`);
  }
  let val = 0n;
  for (let i = 0; i < 16; i++) {
    val = (val << 8n) | BigInt(bytes16[i]);
  }
  return val;
}

export function bigIntToBytesBE128(val: bigint): Uint8Array {
  let v = ((val % TWO_POW_128) + TWO_POW_128) & MASK_128;
  const out = new Uint8Array(16);
  for (let i = 15; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/**
 * Generates a fresh 32-byte AES-256-CTR key and 16-byte stream_iv ([8B random || 8B 0x00])
 * per docs/CONTRACT.md Section 2 & 3.1.
 */
export function generateStreamKeyIv(): {
  keyBytes: Uint8Array;
  ivBytes: Uint8Array;
  stream_key: string;
  stream_iv: string;
} {
  const keyBytes = randomBytes(32);
  const ivBytes = new Uint8Array(16); // last 8 bytes remain 0x00
  ivBytes.set(randomBytes(8), 0);
  return {
    keyBytes,
    ivBytes,
    stream_key: bytesToBase64Url(keyBytes),
    stream_iv: bytesToBase64Url(ivBytes),
  };
}

/**
 * Computes the 128-bit Big-Endian AES-CTR counter block for an arbitrary global byte offset:
 * counterBlock = (BigInt(iv_be128) + BigInt(Math.floor(globalOffset / 16))) mod 2^128.
 */
export function computeCtrCounterBlock(
  streamIv: Uint8Array | string,
  globalOffset: number
): Uint8Array {
  if (!Number.isSafeInteger(globalOffset) || globalOffset < 0) {
    throw new Error(`Invalid globalOffset: ${globalOffset}`);
  }
  const ivBytes = normalizeKeyBytes(streamIv, 16, 'stream_iv');
  const blockIndex = BigInt(globalOffset) / 16n;
  const ivBigInt = bytesToBigIntBE128(ivBytes);
  const counterBigInt = (ivBigInt + blockIndex) % TWO_POW_128;
  return bigIntToBytesBE128(counterBigInt);
}

/**
 * Encrypts or decrypts a chunk at any arbitrary (even unaligned) global byte offset
 * using AES-256-CTR with full 128-bit counter addition (length: 128).
 * Rounds down to alignedOffset = globalOffset - (globalOffset % 16) and discards
 * the first (globalOffset % 16) bytes.
 */
export async function xcryptCtrChunkAtOffset(
  streamKey: Uint8Array | string,
  streamIv: Uint8Array | string,
  chunkBytes: Uint8Array,
  globalOffset: number
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(globalOffset) || globalOffset < 0) {
    throw new Error(`Invalid globalOffset: ${globalOffset}`);
  }
  if (chunkBytes.byteLength === 0) {
    return new Uint8Array(0);
  }

  const shouldZeroKeyCopy = typeof streamKey === 'string';
  let keyBytes: Uint8Array | null = null;
  let alignedInputCopy: Uint8Array | null = null;
  let processedBytesToZero: Uint8Array | null = null;
  try {
    keyBytes = normalizeKeyBytes(streamKey, 32, 'stream_key');
    const offsetBig = BigInt(globalOffset);
    const intraBlockSkip = Number(offsetBig % 16n);
    const alignedOffset = globalOffset - intraBlockSkip;
    const counterBlock = computeCtrCounterBlock(streamIv, alignedOffset);

    const cryptoKey = await withExactSecretBuffer(keyBytes, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-CTR' }, false, ['encrypt'])
    );

    const alignedInput =
      intraBlockSkip === 0
        ? chunkBytes
        : (() => {
            const buf = new Uint8Array(intraBlockSkip + chunkBytes.byteLength);
            buf.set(chunkBytes, intraBlockSkip);
            alignedInputCopy = buf;
            return buf;
          })();

    const processedBuf = await withExactSecretBuffer(alignedInput, (inputBuf) =>
      crypto.subtle.encrypt(
        {
          name: 'AES-CTR',
          counter: toExactArrayBuffer(counterBlock),
          length: 128,
        },
        cryptoKey,
        inputBuf
      )
    );

    const processedBytes = new Uint8Array(processedBuf);
    if (intraBlockSkip === 0) {
      return processedBytes;
    }
    processedBytesToZero = processedBytes;
    return processedBytes.slice(intraBlockSkip);
  } finally {
    if (alignedInputCopy) alignedInputCopy.fill(0);
    if (processedBytesToZero) processedBytesToZero.fill(0);
    if (shouldZeroKeyCopy && keyBytes) keyBytes.fill(0);
  }
}

// ============================================================================
// 6. Pure-JS Ed25519 & X25519 (@noble/curves/ed25519) + SAS + Admin PBKDF2
// ============================================================================

export interface KeypairResult {
  privateKeyBytes: Uint8Array;
  publicKeyBytes: Uint8Array;
  privateKeyB64u: string;
  publicKeyB64u: string;
}

/**
 * Generates an RFC 8032 Ed25519 keypair using crypto.getRandomValues(new Uint8Array(32)).
 */
export function generateEd25519Keypair(): KeypairResult {
  const privateKeyBytes = randomBytes(32);
  try {
    const publicKeyBytes = ed25519.getPublicKey(privateKeyBytes);
    return {
      privateKeyBytes,
      publicKeyBytes,
      privateKeyB64u: bytesToBase64Url(privateKeyBytes),
      publicKeyB64u: bytesToBase64Url(publicKeyBytes),
    };
  } catch (err) {
    privateKeyBytes.fill(0);
    throw err;
  }
}

/**
 * Generates an RFC 7748 X25519 keypair using crypto.getRandomValues(new Uint8Array(32)).
 */
export function generateX25519Keypair(): KeypairResult {
  const privateKeyBytes = randomBytes(32);
  try {
    const publicKeyBytes = x25519.getPublicKey(privateKeyBytes);
    return {
      privateKeyBytes,
      publicKeyBytes,
      privateKeyB64u: bytesToBase64Url(privateKeyBytes),
      publicKeyB64u: bytesToBase64Url(publicKeyBytes),
    };
  } catch (err) {
    privateKeyBytes.fill(0);
    throw err;
  }
}

export function deriveEd25519PublicKey(privateKey: Uint8Array | string): Uint8Array {
  const shouldZeroPrivCopy = typeof privateKey === 'string';
  let privBytes: Uint8Array | null = null;
  try {
    privBytes = normalizeKeyBytes(privateKey, 32, 'Ed25519 private key');
    return ed25519.getPublicKey(privBytes);
  } finally {
    if (shouldZeroPrivCopy && privBytes) privBytes.fill(0);
  }
}

export function deriveX25519PublicKey(privateKey: Uint8Array | string): Uint8Array {
  const shouldZeroPrivCopy = typeof privateKey === 'string';
  let privBytes: Uint8Array | null = null;
  try {
    privBytes = normalizeKeyBytes(privateKey, 32, 'X25519 private key');
    return x25519.getPublicKey(privBytes);
  } finally {
    if (shouldZeroPrivCopy && privBytes) privBytes.fill(0);
  }
}

export function ed25519Sign(
  privateKey: Uint8Array | string,
  message: Uint8Array | string
): string {
  const shouldZeroPrivCopy = typeof privateKey === 'string';
  let privBytes: Uint8Array | null = null;
  try {
    privBytes = normalizeKeyBytes(privateKey, 32, 'Ed25519 private key');
    const msgBytes = typeof message === 'string' ? utf8ToBytes(message) : message;
    const sigBytes = ed25519.sign(msgBytes, privBytes);
    return bytesToBase64Url(sigBytes);
  } finally {
    if (shouldZeroPrivCopy && privBytes) privBytes.fill(0);
  }
}

/**
 * Strict RFC-8032 Ed25519 verification (`zip215: false`, `S < L`, non-canonical Y & low-order point rejection).
 */
export function verifyEd25519Strict(
  publicKey: Uint8Array | string,
  message: Uint8Array | string,
  signature: Uint8Array | string
): boolean {
  try {
    const pubBytes = normalizeKeyBytes(publicKey, 32, 'Ed25519 public key');
    const msgBytes = typeof message === 'string' ? utf8ToBytes(message) : message;
    const sigBytes = normalizeKeyBytes(signature, 64, 'Ed25519 signature');
    return ed25519VerifyRaw(bytesToBase64Url(pubBytes), sigBytes, msgBytes);
  } catch (_err) {
    return false;
  }
}

export function ed25519Verify(
  publicKey: Uint8Array | string,
  message: Uint8Array | string,
  signature: Uint8Array | string
): boolean {
  return verifyEd25519Strict(publicKey, message, signature);
}

/**
 * Section 5.1.1: Device X25519 Key Binding ("TP_ENC_BIND:<device_id>:<enc_pub_key>")
 */
export function buildDeviceEncBindString(deviceId: string, encPubKeyB64u: string): string {
  const did = assertSafeAadToken(deviceId, 'deviceId', 64);
  const epk = assertSafeAadToken(encPubKeyB64u, 'encPubKeyB64u', 64);
  return `TP_ENC_BIND:${did}:${epk}`;
}

export function signDeviceEncKeyBind(
  deviceEd25519PrivateKey: Uint8Array | string,
  deviceId: string,
  encPubKeyB64u: string
): string {
  return ed25519Sign(deviceEd25519PrivateKey, buildDeviceEncBindString(deviceId, encPubKeyB64u));
}

export function verifyDeviceEncKeyBind(
  deviceEd25519PublicKey: Uint8Array | string,
  deviceId: string,
  encPubKeyB64u: string,
  sigB64u: string
): boolean {
  const devPubB64u =
    typeof deviceEd25519PublicKey === 'string'
      ? deviceEd25519PublicKey.trim()
      : bytesToBase64Url(deviceEd25519PublicKey);
  return verifyDeviceEncKeyBindSig({
    deviceId,
    devicePubKeyB64u: devPubB64u,
    deviceEncPubKeyB64u: encPubKeyB64u,
    encKeySigB64u: sigB64u,
  });
}

/**
 * Section 5.1.2: APK/PWA Device Challenge Verify ("TELEPORT_V1_APK_AUTH:<challenge_token>")
 */
export function buildDeviceChallengeString(challengeToken: string): string {
  return `TELEPORT_V1_APK_AUTH:${challengeToken}`;
}

export function signDeviceChallenge(
  deviceEd25519PrivateKey: Uint8Array | string,
  challengeToken: string
): string {
  return ed25519Sign(deviceEd25519PrivateKey, buildDeviceChallengeString(challengeToken));
}

export function verifyDeviceChallenge(
  deviceEd25519PublicKey: Uint8Array | string,
  challengeToken: string,
  sigB64u: string
): boolean {
  return ed25519Verify(
    deviceEd25519PublicKey,
    buildDeviceChallengeString(challengeToken),
    sigB64u
  );
}

/**
 * Section 5.1.3: Canonical Admin Ed25519 Request
 * UTF8([METHOD.toUpperCase(), pathname + search, sha256Hex(rawBodyBytes), timestamp, nonce].join("\n"))
 */
export function buildCanonicalAdminRequestString(
  method: string,
  pathnameWithSearch: string,
  bodySha256Hex: string,
  timestamp: number | string,
  nonce: string
): string {
  return [
    String(method).toUpperCase(),
    String(pathnameWithSearch),
    String(bodySha256Hex).toLowerCase(),
    String(timestamp),
    String(nonce),
  ].join('\n');
}

export async function signCanonicalAdminRequest(
  adminEd25519PrivateKey: Uint8Array | string,
  params: {
    method: string;
    pathnameWithSearch: string;
    rawBody?: Uint8Array | string;
    timestamp?: number;
    nonce?: string;
  }
): Promise<{
  signatureB64u: string;
  timestamp: number;
  nonce: string;
  bodySha256Hex: string;
  canonicalString: string;
}> {
  const timestamp = params.timestamp ?? Date.now();
  const nonce = params.nonce ?? bytesToBase64Url(randomBytes(16));
  const rawBody = params.rawBody ?? '';
  const bodySha256Hex = await sha256Hex(rawBody);
  const canonicalString = buildCanonicalAdminRequestString(
    params.method,
    params.pathnameWithSearch,
    bodySha256Hex,
    timestamp,
    nonce
  );
  const signatureB64u = ed25519Sign(adminEd25519PrivateKey, canonicalString);
  return {
    signatureB64u,
    timestamp,
    nonce,
    bodySha256Hex,
    canonicalString,
  };
}

export async function verifyCanonicalAdminRequest(
  adminEd25519PublicKey: Uint8Array | string,
  params: {
    method: string;
    pathnameWithSearch: string;
    rawBody?: Uint8Array | string;
    bodySha256Hex?: string;
    timestamp: number | string;
    nonce: string;
    signatureB64u: string;
  }
): Promise<boolean> {
  const bodyHash =
    params.bodySha256Hex !== undefined
      ? params.bodySha256Hex
      : await sha256Hex(params.rawBody ?? '');
  const canonicalString = buildCanonicalAdminRequestString(
    params.method,
    params.pathnameWithSearch,
    bodyHash,
    params.timestamp,
    params.nonce
  );
  return ed25519Verify(adminEd25519PublicKey, canonicalString, params.signatureB64u);
}

/**
 * Section 5.2: Canonical X25519 Key Wrapping (ECIES-HKDF-AES256GCM)
 * Envelope: [0x01] || ephemeral_x25519_pub (32 B) || hkdf_salt (16 B) || gcm_nonce (12 B) || aes_256_gcm_cipher_with_tag
 * info & GCM-AAD: UTF8("tp-v1-wrap|" + user_hash + "|" + device_id + "|" + key_slot)
 */
export function buildX25519WrapInfo(
  userHash: string,
  deviceId: string,
  keySlot: string | number
): string {
  const uh = assertSafeAadToken(userHash, 'userHash', 64);
  const did = assertSafeAadToken(deviceId, 'deviceId', 64);
  const slot = assertSafeAadToken(String(keySlot), 'keySlot', 64);
  return `tp-v1-wrap|${uh}|${did}|${slot}`;
}

export async function wrapKeyForDeviceX25519(params: {
  rawKeyToWrap: Uint8Array | string;
  recipientEncPubKey: Uint8Array | string;
  userHash: string;
  deviceId: string;
  keySlot: string | number;
}): Promise<string> {
  const shouldZeroKeyCopy = typeof params.rawKeyToWrap === 'string';
  let keyToWrapBytes: Uint8Array | null = null;
  let ephPriv: Uint8Array | null = null;
  let sharedSecret: Uint8Array | null = null;
  try {
    keyToWrapBytes = normalizeKeyBytes(params.rawKeyToWrap, 32, 'rawKeyToWrap');
    const recipientPubBytes = normalizeKeyBytes(params.recipientEncPubKey, 32, 'recipientEncPubKey');
    ephPriv = randomBytes(32);

    const ephPub = x25519.getPublicKey(ephPriv);
    sharedSecret = x25519.getSharedSecret(ephPriv, recipientPubBytes);
    if (timingSafeEqualBytes(sharedSecret, ZERO_32)) {
      throw new Error("X25519 all-zero shared secret rejected");
    }

    const hkdfSalt = randomBytes(16);
    const gcmNonce = randomBytes(12);
    const infoBytes = utf8ToBytes(buildX25519WrapInfo(params.userHash, params.deviceId, params.keySlot));

    const wrapKey = await deriveHkdfAesGcmKey(sharedSecret, hkdfSalt, infoBytes, ['encrypt']);
    const cipherBuf = await withExactSecretBuffer(keyToWrapBytes, (keyToWrapBuf) =>
      crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(gcmNonce),
          additionalData: toExactArrayBuffer(infoBytes),
          tagLength: 128,
        },
        wrapKey,
        keyToWrapBuf
      )
    );
    const cipherBytes = new Uint8Array(cipherBuf);

    const envelope = new Uint8Array(1 + 32 + 16 + 12 + cipherBytes.byteLength);
    envelope[0] = TELEPORT_ENVELOPE_VERSION;
    envelope.set(ephPub, 1);
    envelope.set(hkdfSalt, 33);
    envelope.set(gcmNonce, 49);
    envelope.set(cipherBytes, 61);

    return bytesToBase64Url(envelope);
  } finally {
    if (ephPriv) ephPriv.fill(0);
    if (sharedSecret) sharedSecret.fill(0);
    if (shouldZeroKeyCopy && keyToWrapBytes) keyToWrapBytes.fill(0);
  }
}

export async function unwrapKeyForDeviceX25519(params: {
  wrappedKeyB64u: string;
  recipientEncPrivKey: Uint8Array | string;
  userHash: string;
  deviceId: string;
  keySlot: string | number;
}): Promise<Uint8Array> {
  const envelope = base64UrlToBytes(params.wrappedKeyB64u);
  if (envelope.byteLength < 1 + 32 + 16 + 12 + 32 + 16) {
    throw new Error(`Invalid X25519 wrapped key envelope length (${envelope.byteLength} bytes)`);
  }
  if (envelope[0] !== TELEPORT_ENVELOPE_VERSION) {
    throw new Error(`Unsupported X25519 wrapped key version: 0x${envelope[0].toString(16).padStart(2, '0')}`);
  }

  const ephPub = envelope.subarray(1, 33);
  const hkdfSalt = envelope.subarray(33, 49);
  const gcmNonce = envelope.subarray(49, 61);
  const cipherWithTag = envelope.subarray(61);

  const shouldZeroPrivCopy = typeof params.recipientEncPrivKey === 'string';
  let recipientPrivBytes: Uint8Array | null = null;
  let sharedSecret: Uint8Array | null = null;
  try {
    recipientPrivBytes = normalizeKeyBytes(params.recipientEncPrivKey, 32, 'recipientEncPrivKey');
    sharedSecret = x25519.getSharedSecret(recipientPrivBytes, ephPub);
    if (timingSafeEqualBytes(sharedSecret, ZERO_32)) {
      throw new Error("X25519 all-zero shared secret rejected");
    }
    const infoBytes = utf8ToBytes(buildX25519WrapInfo(params.userHash, params.deviceId, params.keySlot));

    const wrapKey = await deriveHkdfAesGcmKey(sharedSecret, hkdfSalt, infoBytes, ['decrypt']);
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(gcmNonce),
        additionalData: toExactArrayBuffer(infoBytes),
        tagLength: 128,
      },
      wrapKey,
      toExactArrayBuffer(cipherWithTag)
    );
    const plain = new Uint8Array(plainBuf);
    if (plain.byteLength !== 32) {
      plain.fill(0);
      throw new Error(`Unwrapped X25519 key has invalid length: expected 32 bytes, got ${plain.byteLength}`);
    }
    return plain;
  } finally {
    if (sharedSecret) sharedSecret.fill(0);
    if (shouldZeroPrivCopy && recipientPrivBytes) recipientPrivBytes.fill(0);
  }
}

/**
 * Dual-version X25519 key envelope unwrap (0x02 with activePsk + legacy 0x01 fallback).
 */
export async function unwrapKeyForDeviceX25519Auto(params: {
  wrappedKeyB64u: string;
  recipientEncPrivKey: Uint8Array | string;
  activePsk?: Uint8Array | null;
  requireV2?: boolean;
  userHash: string;
  deviceId: string;
  keySlot: string | number;
  expectedPlaintextLength?: number;
}): Promise<{ version: 1 | 2; plaintext: Uint8Array }> {
  const envelope = base64UrlToBytes(params.wrappedKeyB64u);
  if (envelope.byteLength < 2) {
    throw new Error(`Invalid X25519 wrapped key envelope length (${envelope.byteLength} bytes)`);
  }
  const version = envelope[0];
  if (version === ENVELOPE_VERSION_V2) {
    if (!params.activePsk || params.activePsk.byteLength !== 32) {
      throw new Error('0x02 key envelope requires a 32-byte activePsk (device_psk or pair_psk)');
    }
    const shouldZeroPrivCopy = typeof params.recipientEncPrivKey === 'string';
    let recipientPrivBytes: Uint8Array | null = null;
    try {
      recipientPrivBytes = normalizeKeyBytes(params.recipientEncPrivKey, 32, 'recipientEncPrivKey');
      const plaintext = await unwrapKeyEnvelopeV2({
        envelopeB64u: params.wrappedKeyB64u,
        recipientEncPriv32: recipientPrivBytes,
        activePsk32: params.activePsk,
        userHash: params.userHash,
        deviceId: params.deviceId,
        keySlot: String(params.keySlot),
        expectedPlaintextLength: params.expectedPlaintextLength,
      });
      return { version: 2, plaintext };
    } finally {
      if (shouldZeroPrivCopy && recipientPrivBytes) recipientPrivBytes.fill(0);
    }
  }
  if (version === TELEPORT_ENVELOPE_VERSION) {
    if (params.requireV2 || (params.activePsk && params.activePsk.byteLength === 32)) {
      throw new Error('ENVELOPE_DOWNGRADE_REJECTED: 0x01 key envelope rejected when V2 PSK authentication is required');
    }
    const plaintext = await unwrapKeyForDeviceX25519({
      wrappedKeyB64u: params.wrappedKeyB64u,
      recipientEncPrivKey: params.recipientEncPrivKey,
      userHash: params.userHash,
      deviceId: params.deviceId,
      keySlot: params.keySlot,
    });
    return { version: 1, plaintext };
  }
  throw new Error(`Unsupported X25519 wrapped key version: 0x${version.toString(16).padStart(2, '0')}`);
}

/**
 * Section 5.3 #2: 16-Byte QR Fingerprint Hex
 * fp = SHA-256(UTF8("tp-v2-qr-fp:") || raw_ed25519_pub(32B) || raw_x25519_pub(32B))[0..15]
 */
export async function computePairingQrFingerprintHex(
  deviceEd25519Pub: Uint8Array | string,
  deviceX25519Pub: Uint8Array | string
): Promise<string> {
  const edPub = normalizeKeyBytes(deviceEd25519Pub, 32, 'deviceEd25519Pub');
  const xPub = normalizeKeyBytes(deviceX25519Pub, 32, 'deviceX25519Pub');
  const prefix = utf8ToBytes('tp-v2-qr-fp:');
  const input = new Uint8Array(prefix.byteLength + 64);
  input.set(prefix, 0);
  input.set(edPub, prefix.byteLength);
  input.set(xPub, prefix.byteLength + 32);
  const digest = await sha256Bytes(input);
  return bytesToHex(digest.subarray(0, 16));
}

/**
 * Section 5.3 #3: V1.4-Final 5-Character SAS bound to pair_psk
 * ikm = X25519(my_enc_priv, peer_enc_pub) || pair_psk(32B)
 * salt = UTF8(pairing_code)
 * info = UTF8("tp-v2-sas|" + device_enc_pub_b64u + "|" + phone_enc_pub_b64u)
 */
export async function derivePairingSasCodeV2(params: {
  myEncPrivKey: Uint8Array | string;
  peerEncPubKey: Uint8Array | string;
  pairPsk: Uint8Array | string;
  pairingCode: string;
  deviceEncPubB64u: string;
  phoneEncPubB64u: string;
}): Promise<string> {
  const shouldZeroPrivCopy = typeof params.myEncPrivKey === 'string';
  const shouldZeroPskCopy = typeof params.pairPsk === 'string';
  let myPrivBytes: Uint8Array | null = null;
  let pairPskBytes: Uint8Array | null = null;
  let shared: Uint8Array | null = null;
  let ikm: Uint8Array | null = null;
  let hkdfBytes: Uint8Array | null = null;
  try {
    myPrivBytes = normalizeKeyBytes(params.myEncPrivKey, 32, 'myEncPrivKey');
    const peerPubBytes = normalizeKeyBytes(params.peerEncPubKey, 32, 'peerEncPubKey');
    pairPskBytes = normalizeKeyBytes(params.pairPsk, 32, 'pairPsk');

    shared = x25519.getSharedSecret(myPrivBytes, peerPubBytes);
    if (timingSafeEqualBytes(shared, ZERO_32)) {
      throw new Error("X25519 all-zero shared secret rejected");
    }
    ikm = new Uint8Array(64);
    ikm.set(shared, 0);
    ikm.set(pairPskBytes, 32);

    const salt = utf8ToBytes(String(params.pairingCode).trim().toUpperCase());
    const info = utf8ToBytes(`tp-v2-sas|${params.deviceEncPubB64u}|${params.phoneEncPubB64u}`);
    hkdfBytes = await hkdfSha256Bytes(ikm, salt, info, 5);

    let sas = '';
    for (let i = 0; i < 5; i++) {
      sas += SAS_ALPHABET[hkdfBytes[i] & 31];
    }
    return sas;
  } finally {
    if (hkdfBytes) hkdfBytes.fill(0);
    if (ikm) ikm.fill(0);
    if (shared) shared.fill(0);
    if (shouldZeroPskCopy && pairPskBytes) pairPskBytes.fill(0);
    if (shouldZeroPrivCopy && myPrivBytes) myPrivBytes.fill(0);
  }
}

/**
 * Section 5.3: Canonical 5-Character SAS (Short Authentication String) Formula (Legacy V1)
 * ikm = X25519(my_enc_priv, peer_enc_pub)
 * salt = UTF8(pairing_code) (8-char uppercase Base32 pairing code)
 * info = UTF8("tp-v1-sas-v1|" + device_enc_pub_b64u + "|" + phone_enc_pub_b64u)
 * hkdfBytes = HKDF-SHA256(ikm, salt, info, 5)
 * SAS = hkdfBytes[0..4].map(b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b & 31]).join("")
 */
export async function derivePairingSasCode(params: {
  myEncPrivKey: Uint8Array | string;
  peerEncPubKey: Uint8Array | string;
  pairingCode: string;
  deviceEncPubB64u: string;
  phoneEncPubB64u: string;
}): Promise<string> {
  const shouldZeroPrivCopy = typeof params.myEncPrivKey === 'string';
  let myPrivBytes: Uint8Array | null = null;
  let ikm: Uint8Array | null = null;
  let hkdfBytes: Uint8Array | null = null;
  try {
    myPrivBytes = normalizeKeyBytes(params.myEncPrivKey, 32, 'myEncPrivKey');
    const peerPubBytes = normalizeKeyBytes(params.peerEncPubKey, 32, 'peerEncPubKey');

    ikm = x25519.getSharedSecret(myPrivBytes, peerPubBytes);
    if (timingSafeEqualBytes(ikm, ZERO_32)) {
      throw new Error("X25519 all-zero shared secret rejected");
    }

    const salt = utf8ToBytes(String(params.pairingCode).trim().toUpperCase());
    const info = utf8ToBytes(`tp-v1-sas-v1|${params.deviceEncPubB64u}|${params.phoneEncPubB64u}`);
    hkdfBytes = await hkdfSha256Bytes(ikm, salt, info, 5);

    let sas = '';
    for (let i = 0; i < 5; i++) {
      sas += SAS_ALPHABET[hkdfBytes[i] & 31];
    }
    return sas;
  } finally {
    if (hkdfBytes) hkdfBytes.fill(0);
    if (ikm) ikm.fill(0);
    if (shouldZeroPrivCopy && myPrivBytes) myPrivBytes.fill(0);
  }
}

// ============================================================================
// 7. Admin-Key Passphrase Protection (WebCrypto PBKDF2-SHA256, 600.000 Iter.)
// ============================================================================

const ADMIN_KEY_WRAP_AAD = utf8ToBytes('tp-v1-admin-ed25519-pbkdf2-sha256-v1');

async function derivePbkdf2AesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < 1) {
    throw new Error('Passphrase must not be empty');
  }
  const passBytes = utf8ToBytes(passphrase);
  try {
    const baseKey = await withExactSecretBuffer(passBytes, (passBuf) =>
      crypto.subtle.importKey('raw', passBuf, 'PBKDF2', false, ['deriveKey'])
    );
    return await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: toExactArrayBuffer(salt),
        iterations,
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  } finally {
    passBytes.fill(0);
  }
}

/**
 * Protects the 32-byte Admin Ed25519 private key using native WebCrypto PBKDF2-SHA256
 * (600,000 iterations, 16-byte random salt, 12-byte random IV, AES-256-GCM, no WASM).
 * Envelope format: [0x01 || salt(16B) || iv(12B) || cipher+tag] as Base64URL without '='.
 */
export async function encryptAdminPrivateKeyWithPassphrase(
  adminEd25519PrivateKey: Uint8Array | string,
  passphrase: string,
  iterations: number = ADMIN_PBKDF2_ITERATIONS
): Promise<string> {
  const shouldZeroPrivCopy = typeof adminEd25519PrivateKey === 'string';
  let privBytes: Uint8Array | null = null;
  try {
    privBytes = normalizeKeyBytes(adminEd25519PrivateKey, 32, 'Admin Ed25519 private key');
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const aesKey = await derivePbkdf2AesGcmKey(passphrase, salt, iterations, ['encrypt']);

    const cipherBuf = await withExactSecretBuffer(privBytes, (privBuf) =>
      crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(iv),
          additionalData: toExactArrayBuffer(ADMIN_KEY_WRAP_AAD),
          tagLength: 128,
        },
        aesKey,
        privBuf
      )
    );
    const cipherBytes = new Uint8Array(cipherBuf);

    const envelope = new Uint8Array(1 + 16 + 12 + cipherBytes.byteLength);
    envelope[0] = TELEPORT_ENVELOPE_VERSION;
    envelope.set(salt, 1);
    envelope.set(iv, 17);
    envelope.set(cipherBytes, 29);

    return bytesToBase64Url(envelope);
  } finally {
    if (shouldZeroPrivCopy && privBytes) privBytes.fill(0);
  }
}

export async function decryptAdminPrivateKeyWithPassphrase(
  encryptedAdminKeyB64u: string,
  passphrase: string,
  iterations: number = ADMIN_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const envelope = base64UrlToBytes(encryptedAdminKeyB64u);
  if (envelope.byteLength < 1 + 16 + 12 + 32 + 16) {
    throw new Error('Invalid encrypted Admin private key envelope');
  }
  if (envelope[0] !== TELEPORT_ENVELOPE_VERSION) {
    throw new Error(`Unsupported Admin key envelope version: 0x${envelope[0].toString(16).padStart(2, '0')}`);
  }

  const salt = envelope.subarray(1, 17);
  const iv = envelope.subarray(17, 29);
  const cipherWithTag = envelope.subarray(29);
  const aesKey = await derivePbkdf2AesGcmKey(passphrase, salt, iterations, ['decrypt']);

  const plainBuf = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toExactArrayBuffer(iv),
      additionalData: toExactArrayBuffer(ADMIN_KEY_WRAP_AAD),
      tagLength: 128,
    },
    aesKey,
    toExactArrayBuffer(cipherWithTag)
  );
  const plain = new Uint8Array(plainBuf);
  if (plain.byteLength !== 32) {
    plain.fill(0);
    throw new Error(`Decrypted Admin Ed25519 key has invalid length: expected 32 bytes, got ${plain.byteLength}`);
  }
  return plain;
}

export const TelePortCrypto = {
  TELEPORT_ENVELOPE_VERSION,
  ENVELOPE_VERSION_V2,
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  INFLATE_MAX_CATALOG_BYTES,
  INFLATE_MAX_USER_STATE_BYTES,
  INFLATE_MAX_AIRLOCK_BYTES,
  INFLATE_MAX_SRT_BYTES,
  GCM_BLOCK_PAD_MULTIPLE,
  STREAM_CHUNK_SIZE_BYTES,
  ADMIN_PBKDF2_ITERATIONS,
  SAS_ALPHABET,
  utf8ToBytes,
  bytesToUtf8,
  toExactArrayBuffer,
  randomBytes,
  bytesToHex,
  hexToBytes,
  bytesToBase64Url,
  base64UrlToBytes,
  timingSafeEqualBytes,
  sha256Bytes,
  sha256Hex,
  deflateRawSync,
  inflateRawSync,
  deflateRaw,
  inflateRaw,
  buildCatalogAad,
  buildSourcesAad,
  buildProgressAad,
  buildWatchlistAad,
  buildCatalogAadV2,
  buildSourcesAadV2,
  buildProgressAadV2,
  buildWatchlistAadV2,
  hkdfSha256Bytes,
  padDeflatedBlock256,
  unpadDeflatedBlock256,
  encryptGcmEnvelope,
  decryptGcmEnvelope,
  decryptGcmEnvelopeUtf8,
  encryptGcmJson,
  decryptGcmJson,
  encryptGcmV2,
  encryptGcmJsonV2,
  encryptGcmV2Envelope,
  decryptGcmV2Envelope,
  decryptGcmV2EnvelopeBytes,
  importGcmV2HkdfBaseKey,
  decryptGcmEnvelopeAuto,
  decryptGcmJsonAuto,
  bytesToBigIntBE128,
  bigIntToBytesBE128,
  generateStreamKeyIv,
  computeCtrCounterBlock,
  xcryptCtrChunkAtOffset,
  generateEd25519Keypair,
  generateX25519Keypair,
  deriveEd25519PublicKey,
  deriveX25519PublicKey,
  ed25519Sign,
  verifyEd25519Strict,
  ed25519Verify,
  buildDeviceEncBindString,
  signDeviceEncKeyBind,
  verifyDeviceEncKeyBind,
  buildDeviceChallengeString,
  signDeviceChallenge,
  verifyDeviceChallenge,
  buildCanonicalAdminRequestString,
  signCanonicalAdminRequest,
  verifyCanonicalAdminRequest,
  buildX25519WrapInfo,
  wrapKeyForDeviceX25519,
  unwrapKeyForDeviceX25519,
  unwrapKeyForDeviceX25519Auto,
  deriveDevicePsk,
  wrapKeyEnvelopeV2,
  unwrapKeyEnvelopeV2,
  encodeWrappedUserKeyPayload,
  decodeWrappedUserKeyPayload,
  computePairingQrFingerprintHex,
  derivePairingSasCodeV2,
  derivePairingSasCode,
  encryptAdminPrivateKeyWithPassphrase,
  decryptAdminPrivateKeyWithPassphrase,
};

export default TelePortCrypto;
