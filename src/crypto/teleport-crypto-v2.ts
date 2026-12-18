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

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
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

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(b64u)) {
    throw new Error('Invalid unpadded Base64URL characters');
  }
  const mod = b64u.length % 4;
  if (mod === 1) {
    throw new Error('Invalid Base64URL length');
  }
  const std = b64u.replace(/-/g, '+').replace(/_/g, '/') + (mod === 0 ? '' : '='.repeat(4 - mod));
  const binary = atob(std);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  // RFC 4648 §3.5: Reject non-canonical trailing bits (prevents Base64URL malleability)
  if (bytesToBase64Url(out) !== b64u) {
    throw new Error('Non-canonical Base64URL trailing bits');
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
 * - Must round-trip identically (rejects non-canonical trailing padding bits).
 */
export function decodeRawPublicKey32(b64u: string, label = 'public_key'): Uint8Array {
  if (typeof b64u !== 'string' || b64u.length !== RAW_KEY_B64U_LENGTH || !RAW_KEY_B64U_REGEX.test(b64u)) {
    throw new Error(`Invalid ${label}: must be 43 unpadded Base64URL chars (32 raw bytes, never SPKI DER)`);
  }
  const raw = base64UrlToBytes(b64u);
  if (raw.byteLength !== RAW_KEY_BYTES) {
    throw new Error(`Invalid ${label}: expected ${RAW_KEY_BYTES} bytes, got ${raw.byteLength}`);
  }
  if (bytesToBase64Url(raw) !== b64u) {
    throw new Error(`Invalid ${label}: non-canonical Base64URL encoding`);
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

export async function deriveGcmV2KeyMaterial(
  masterKey32: Uint8Array,
  salt16: Uint8Array,
  aadUtf8: string
): Promise<GcmV2KeyMaterial> {
  assertRawKeyBytes32(masterKey32, 'gcm_master_key');
  if (salt16.byteLength !== GCM_SALT_BYTES) {
    throw new Error(`Invalid salt length: expected ${GCM_SALT_BYTES}, got ${salt16.byteLength}`);
  }
  const okm = await hkdfSha256(masterKey32, salt16, utf8ToBytes(aadUtf8), 48);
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

export async function decryptGcmV2Raw(
  subkey32: Uint8Array,
  nonce12: Uint8Array,
  aadUtf8: string,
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
      additionalData: toArrayBuffer(utf8ToBytes(aadUtf8)),
      tagLength: GCM_TAG_BITS,
    },
    key,
    toArrayBuffer(ciphertextWithTag)
  );
  return new Uint8Array(pt);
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

export async function decryptGcmV2Envelope(
  envelopeB64u: string,
  masterKey32: Uint8Array,
  aadUtf8: string,
  bucketSize: number,
  maxInflateBytes = 512 * 1024
): Promise<string> {
  if (bucketSize !== BUCKET_SIZE_CATALOG && bucketSize !== BUCKET_SIZE_USER_STATE) {
    throw new Error(`Invalid bucketSize: ${bucketSize} (expected 1024 or 4096)`);
  }
  if (!Number.isSafeInteger(maxInflateBytes) || maxInflateBytes <= 0) {
    throw new Error(`Invalid maxInflateBytes: ${maxInflateBytes}`);
  }
  const raw = base64UrlToBytes(envelopeB64u);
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

  let subkey: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  let inflated: Uint8Array | null = null;
  try {
    const derived = await deriveGcmV2KeyMaterial(masterKey32, salt16, aadUtf8);
    subkey = derived.subkey;
    const { kcommit } = derived;
    // Contract §4.2: Verify kcommit in constant-time BEFORE decrypting!
    if (!timingSafeEqualBytes(envKcommit, kcommit)) {
      throw new Error('GCM_V2_KCOMMIT_MISMATCH');
    }
    padded = await decryptGcmV2Raw(subkey, nonce12, aadUtf8, ctWithTag);
    inflated = unpackBucketPaddedDeflate(padded, bucketSize, maxInflateBytes);
    return bytesToUtf8(inflated);
  } finally {
    if (subkey) subkey.fill(0);
    if (padded) padded.fill(0);
    if (inflated) inflated.fill(0);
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
 * Decodes either a raw `TPKEY1:<b64u>` code or a full PWA `#tp_invite=TPKEY1:...` link.
 */
export function decodeInviteBundleTpKey1(rawInput: string): TpKey1InviteBundle {
  let clean = String(rawInput ?? '').trim();
  if (!clean) {
    throw new Error('TPKEY1_EMPTY');
  }
  // Extract from full URL fragment (`#tp_invite=TPKEY1:...`) if pasted as a link
  const hashIdx = clean.indexOf('#');
  if (hashIdx >= 0 && clean.slice(hashIdx).includes('tp_invite=')) {
    const fragParams = new URLSearchParams(clean.slice(hashIdx + 1));
    const fromFrag = String(fragParams.get('tp_invite') || '').trim();
    if (fromFrag) clean = fromFrag;
  }
  // Allow line breaks / spaces introduced by messaging apps
  const match = clean.match(/TPKEY1:([A-Za-z0-9_-]+)/);
  if (!match) {
    throw new Error('TPKEY1_PREFIX_MISSING');
  }
  const jsonBytes = base64UrlToBytes(match[1]);
  let parsed: {
    v?: unknown;
    p?: unknown;
    a?: unknown;
    t?: unknown;
    o?: unknown;
  };
  try {
    parsed = JSON.parse(bytesToUtf8(jsonBytes)) as {
      v?: unknown;
      p?: unknown;
      a?: unknown;
      t?: unknown;
      o?: unknown;
    };
  } finally {
    jsonBytes.fill(0);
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

