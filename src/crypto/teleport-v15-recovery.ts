import { ed25519 } from '@noble/curves/ed25519';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  deflateRawSync,
  hkdfSha256Bytes,
  inflateRawSync,
  randomBytes,
  sha256Hex,
  toExactArrayBuffer,
  utf8ToBytes,
  verifyEd25519Strict,
} from './teleport-crypto';
import { assertRawKeyBytes32 } from './teleport-crypto-v2';

// ============================================================================
// Stage 2 (4.3): Shamir Secret Sharing over GF(256) + Signed Emergency DB
// ============================================================================

// AES irreducible polynomial x^8 + x^4 + x^3 + x + 1 (0x11b)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGf256Tables() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11b;
    // Generator 0x03 spans all non-zero elements in GF(256)
    x ^= GF_EXP[i];
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfAdd(a: number, b: number): number {
  return (a ^ b) & 0xff;
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] + GF_LOG[b]) % 255];
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new Error('GF256_DIV_BY_ZERO');
  if (a === 0) return 0;
  return GF_EXP[(GF_LOG[a] + 255 - GF_LOG[b]) % 255];
}

export interface ParsedShamirShare {
  x: number;
  threshold: number;
  total: number;
  sha8: string;
  yBytes: Uint8Array;
}

async function withZeroedSecretBuffer<T>(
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

export function parseShamirShareCard(card: string): ParsedShamirShare {
  const parts = String(card || '').trim().split('.');
  if (parts.length !== 6 || parts[0] !== 'TPSHAMIR1') {
    throw new Error('INVALID_SHAMIR_SHARE_FORMAT');
  }
  const x = Number(parts[1]);
  const threshold = Number(parts[2]);
  const total = Number(parts[3]);
  const sha8 = parts[4].toLowerCase();
  if (!Number.isInteger(x) || x < 1 || x > 255) throw new Error('INVALID_SHAMIR_X');
  if (!Number.isInteger(threshold) || threshold < 2 || threshold > 16) {
    throw new Error('INVALID_SHAMIR_THRESHOLD');
  }
  if (!Number.isInteger(total) || total < threshold || total > 16) {
    throw new Error('INVALID_SHAMIR_TOTAL');
  }
  if (!/^[0-9a-f]{8}$/.test(sha8)) throw new Error('INVALID_SHAMIR_CHECKSUM');
  const yBytes = base64UrlToBytes(parts[5]);
  if (yBytes.byteLength === 0) throw new Error('EMPTY_SHAMIR_PAYLOAD');
  return { x, threshold, total, sha8, yBytes };
}

/**
 * Splits secret bytes using Shamir Secret Sharing over GF(256) with a 4-byte SHA-256 tag.
 */
export async function splitSecretShamirGf256(
  secretBytes: Uint8Array,
  totalShares: number,
  threshold: number
): Promise<string[]> {
  if (!(secretBytes instanceof Uint8Array) || secretBytes.byteLength < 1) {
    throw new Error('EMPTY_SECRET_BYTES');
  }
  const n = Math.floor(totalShares);
  const k = Math.floor(threshold);
  if (!Number.isInteger(k) || k < 2 || k > 16) throw new Error('INVALID_SHAMIR_THRESHOLD');
  if (!Number.isInteger(n) || n < k || n > 16) throw new Error('INVALID_SHAMIR_TOTAL');

  const sha8 = (await sha256Hex(secretBytes)).slice(0, 8);
  const len = secretBytes.byteLength;
  const coeffs = randomBytes(len * (k - 1));
  const out: string[] = [];

  try {
    for (let x = 1; x <= n; x++) {
      const y = new Uint8Array(len);
      try {
        for (let idx = 0; idx < len; idx++) {
          // Evaluate polynomial a_0 + a_1*x + ... + a_{k-1}*x^{k-1} in GF(256) via Horner's method
          let acc = 0;
          for (let c = k - 2; c >= 0; c--) {
            acc = gfAdd(gfMul(acc, x), coeffs[idx * (k - 1) + c]);
          }
          acc = gfAdd(gfMul(acc, x), secretBytes[idx]);
          y[idx] = acc;
        }
        out.push(`TPSHAMIR1.${x}.${k}.${n}.${sha8}.${bytesToBase64Url(y)}`);
      } finally {
        y.fill(0);
      }
    }
    return out;
  } finally {
    coeffs.fill(0);
  }
}

/**
 * Reconstructs secret bytes from >= threshold Shamir cards via Lagrange interpolation at x = 0.
 */
export async function combineSecretShamirGf256(shareStrings: string[]): Promise<Uint8Array> {
  if (!Array.isArray(shareStrings) || shareStrings.length === 0) {
    throw new Error('NO_SHAMIR_SHARES_PROVIDED');
  }
  const parsed: ReturnType<typeof parseShamirShareCard>[] = [];
  let secret: Uint8Array | null = null;
  let lagrangeAtZero: Uint8Array | null = null;
  let succeeded = false;
  try {
    for (const shareStr of shareStrings) {
      parsed.push(parseShamirShareCard(shareStr));
    }
    const first = parsed[0];
    const seenX = new Set<number>();
    const len = first.yBytes.byteLength;

    for (const s of parsed) {
      if (s.threshold !== first.threshold || s.total !== first.total || s.sha8 !== first.sha8) {
        throw new Error('SHAMIR_METADATA_MISMATCH');
      }
      if (s.yBytes.byteLength !== len) {
        throw new Error('SHAMIR_LENGTH_MISMATCH');
      }
      if (seenX.has(s.x)) {
        throw new Error(`DUPLICATE_SHAMIR_X:${s.x}`);
      }
      seenX.add(s.x);
    }

    if (parsed.length < first.threshold) {
      throw new Error(`SHAMIR_BELOW_THRESHOLD:${parsed.length}<${first.threshold}`);
    }

    const used = parsed.slice(0, first.threshold);
    secret = new Uint8Array(len);
    lagrangeAtZero = new Uint8Array(used.length);

    for (let i = 0; i < used.length; i++) {
      let num = 1;
      let den = 1;
      for (let j = 0; j < used.length; j++) {
        if (i === j) continue;
        // In GF(256), subtraction equals XOR (0 ^ x_j == x_j)
        num = gfMul(num, used[j].x);
        den = gfMul(den, gfAdd(used[j].x, used[i].x));
      }
      lagrangeAtZero[i] = gfDiv(num, den);
    }

    for (let idx = 0; idx < len; idx++) {
      let val = 0;
      for (let i = 0; i < used.length; i++) {
        val = gfAdd(val, gfMul(used[i].yBytes[idx], lagrangeAtZero[i]));
      }
      secret[idx] = val;
    }

    const actualSha8 = (await sha256Hex(secret)).slice(0, 8);
    if (actualSha8 !== first.sha8) {
      throw new Error('SHAMIR_CHECKSUM_MISMATCH');
    }
    succeeded = true;
    return secret;
  } finally {
    if (lagrangeAtZero) lagrangeAtZero.fill(0);
    if (!succeeded && secret) secret.fill(0);
    for (const s of parsed) {
      s.yBytes.fill(0);
    }
  }
}

// ============================================================================
// Signed & Encrypted Serverless Emergency Catalog Snapshot (catalog.tpdb.bin)
// ============================================================================

export const TPDB_MAGIC = 'TPDB';
export const TPDB_FORMAT_VERSION = 0x01;
const TPDB_HEADER_LEN = 49; // 4 magic + 1 ver + 4 kv + 8 rev + 16 salt + 12 iv + 4 ctLen
const TPDB_SIG_LEN = 64;

export interface EmergencyCatalogSnapshotPayload {
  catalog: unknown[];
  sources: unknown[];
  exportedAtMs: number;
}

export interface VerifiedEmergencyCatalogSnapshot extends EmergencyCatalogSnapshotPayload {
  keyVersion: number;
  catalogRevisionId: number;
}

export async function buildSignedEmergencyCatalogSnapshot(params: {
  catalogRevisionId: number;
  keyVersion: number;
  catalogRows: unknown[];
  sourcesRows: unknown[];
  liveAppKey32: Uint8Array;
  adminPrivKey32: Uint8Array;
  exportedAtMs?: number;
}): Promise<Uint8Array> {
  const rev = Math.floor(params.catalogRevisionId);
  const kv = Math.floor(params.keyVersion);
  if (!Number.isSafeInteger(rev) || rev < 0) throw new Error('INVALID_CATALOG_REVISION_ID');
  if (!Number.isInteger(kv) || kv <= 0) throw new Error('INVALID_KEY_VERSION');
  assertRawKeyBytes32(params.liveAppKey32, 'liveAppKey32');
  assertRawKeyBytes32(params.adminPrivKey32, 'adminPrivKey32');

  const exportedAtMs = Number.isFinite(params.exportedAtMs) ? Number(params.exportedAtMs) : Date.now();
  let plainBytes: Uint8Array | null = null;
  let compressed: Uint8Array | null = null;
  let aesKeyBytes: Uint8Array | null = null;

  try {
    plainBytes = utf8ToBytes(
      JSON.stringify({
        catalog: Array.isArray(params.catalogRows) ? params.catalogRows : [],
        sources: Array.isArray(params.sourcesRows) ? params.sourcesRows : [],
        exportedAtMs,
      })
    );
    compressed = deflateRawSync(plainBytes);
    plainBytes.fill(0);
    plainBytes = null;

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const infoStr = `v1.5|emergency-db|${kv}`;
    const aadStr = `v1.5|emergency-db|${kv}|${rev}`;
    aesKeyBytes = await hkdfSha256Bytes(params.liveAppKey32, salt, utf8ToBytes(infoStr), 32);

    const aesKey = await withZeroedSecretBuffer(aesKeyBytes, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, ['encrypt'])
    );
    const ctBuf = new Uint8Array(
      await withZeroedSecretBuffer(compressed, (compBuf) =>
        crypto.subtle.encrypt(
          {
            name: 'AES-GCM',
            iv: toExactArrayBuffer(iv),
            additionalData: toExactArrayBuffer(utf8ToBytes(aadStr)),
          },
          aesKey,
          compBuf
        )
      )
    );

    const unsignedLen = TPDB_HEADER_LEN + ctBuf.byteLength;
    const out = new Uint8Array(unsignedLen + TPDB_SIG_LEN);
    const view = new DataView(out.buffer);
    out[0] = 0x54; // T
    out[1] = 0x50; // P
    out[2] = 0x44; // D
    out[3] = 0x42; // B
    out[4] = TPDB_FORMAT_VERSION;
    view.setUint32(5, kv, false);
    view.setBigUint64(9, BigInt(rev), false);
    out.set(salt, 17);
    out.set(iv, 33);
    view.setUint32(45, ctBuf.byteLength, false);
    out.set(ctBuf, TPDB_HEADER_LEN);

    const sigBytes = ed25519.sign(out.subarray(0, unsignedLen), params.adminPrivKey32);
    out.set(sigBytes, unsignedLen);
    return out;
  } finally {
    if (plainBytes) plainBytes.fill(0);
    if (compressed) compressed.fill(0);
    if (aesKeyBytes) aesKeyBytes.fill(0);
  }
}

export async function verifyAndDecryptEmergencyCatalogSnapshot(params: {
  snapshotBytes: Uint8Array;
  adminPubKeyB64u: string;
  getLiveAppKeyByVersion: (keyVersion: number) => Uint8Array | null;
  minCatalogRevisionId?: number;
}): Promise<VerifiedEmergencyCatalogSnapshot> {
  const bytes = params.snapshotBytes;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < TPDB_HEADER_LEN + 16 + TPDB_SIG_LEN) {
    throw new Error('TPDB_SNAPSHOT_TOO_SHORT');
  }
  if (
    bytes[0] !== 0x54 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x42 ||
    bytes[4] !== TPDB_FORMAT_VERSION
  ) {
    throw new Error('TPDB_INVALID_HEADER');
  }

  const unsignedLen = bytes.byteLength - TPDB_SIG_LEN;
  const sigBytes = bytes.subarray(unsignedLen);
  const messageBytes = bytes.subarray(0, unsignedLen);

  // STRICT Verify-before-Decrypt: verify Ed25519 signature BEFORE reading key or decrypting!
  const sigValid = verifyEd25519Strict(
    base64UrlToBytes(params.adminPubKeyB64u),
    messageBytes,
    sigBytes
  );
  if (!sigValid) {
    throw new Error('TPDB_SIGNATURE_INVALID');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kv = view.getUint32(5, false);
  const revBig = view.getBigUint64(9, false);
  const rev = Number(revBig);
  const salt = bytes.subarray(17, 33);
  const iv = bytes.subarray(33, 45);
  const ctLen = view.getUint32(45, false);
  if (TPDB_HEADER_LEN + ctLen !== unsignedLen) {
    throw new Error('TPDB_LENGTH_MISMATCH');
  }
  if (typeof params.minCatalogRevisionId === 'number' && rev <= params.minCatalogRevisionId) {
    throw new Error(`TPDB_ROLLBACK_REJECTED: rev=${rev} <= min=${params.minCatalogRevisionId}`);
  }

  const liveAppKey = params.getLiveAppKeyByVersion(kv);
  if (!liveAppKey) throw new Error(`TPDB_LIVE_APP_KEY_MISSING:v${kv}`);
  assertRawKeyBytes32(liveAppKey, 'liveAppKey');

  const infoStr = `v1.5|emergency-db|${kv}`;
  const aadStr = `v1.5|emergency-db|${kv}|${rev}`;

  let aesKeyBytes: Uint8Array | null = null;
  let compressedBuf: Uint8Array | null = null;
  let plainBytes: Uint8Array | null = null;
  try {
    aesKeyBytes = await hkdfSha256Bytes(liveAppKey, salt, utf8ToBytes(infoStr), 32);
    const aesKey = await withZeroedSecretBuffer(aesKeyBytes, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, ['decrypt'])
    );
    compressedBuf = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(iv),
          additionalData: toExactArrayBuffer(utf8ToBytes(aadStr)),
        },
        aesKey,
        toExactArrayBuffer(bytes.subarray(TPDB_HEADER_LEN, unsignedLen))
      )
    );
    plainBytes = inflateRawSync(compressedBuf);
    const parsed = JSON.parse(bytesToUtf8(plainBytes)) as Partial<EmergencyCatalogSnapshotPayload>;

    return {
      keyVersion: kv,
      catalogRevisionId: rev,
      catalog: Array.isArray(parsed.catalog) ? parsed.catalog : [],
      sources: Array.isArray(parsed.sources) ? parsed.sources : [],
      exportedAtMs: Number(parsed.exportedAtMs ?? 0),
    };
  } finally {
    if (compressedBuf) compressedBuf.fill(0);
    if (plainBytes) plainBytes.fill(0);
    if (aesKeyBytes) aesKeyBytes.fill(0);
  }
}
