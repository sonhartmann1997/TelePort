import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SLAB_HEADER_SIZE,
  SLAB_SLOTS_PER_SLAB,
  SLAB_SLOT_SIZE,
  SLAB_TOTAL_SIZE,
  SlabExtentDescriptor,
  assertValidContractId,
  buildSlabHeader8KiB,
  bytesToBase64Url,
  bytesToHex,
  computeSlabRoot,
  deriveMediaCtrV2Material,
  hexToBytes,
  timingSafeEqualBytes,
  utf8ToBytes,
  validateSlabExtents,
  verifyKeyCheckValue,
  verifySlabHeader8KiB,
} from '../crypto/teleport-crypto-v2';

/**
 * TelePort V1.4-Final (Phase 0) — Streaming `aes-256-ctr-v2` Slab Packer (`docs/CONTRACT.md` §2.1, §2.2, §3.1).
 *
 * Single-Movie Mode (`slot_start = 0`):
 * - Encrypts sanitized movie stream with per-movie CSPRNG `media_master_key` + `source_salt` (`aes-256-ctr-v2`).
 * - Packs ciphertext into fixed `192 MiB + 8 KiB` (`201,334,784` B) slabs with `8-KiB` `TPS1` header (`hash_alg = 0x01` SHA-256).
 * - Fills partial tail & unused trailing slots strictly with CSPRNG bytes (never `0x00`).
 * - Emits opaque `<16-B-rand-hex>.bin` files (0 captions, 0 previews) and `schema_version: 2` `sources[]` manifest
 *   with ZERO `uri` fields inside `extents[]`.
 */

const SLOT_HASH_PREFIX = utf8ToBytes('teleport:v1:slot:');
const OPAQUE_FILENAME_REGEX = /^[0-9a-f]{32}\.bin$/;
const SOURCE_ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32

export interface SourceExtentV2Json {
  slab_id: string;
  slab_root_hex: string;
  slot_start: number;
  slot_count: number;
}

export interface SourceEntryV2Json {
  source_id: string;
  zone: string;
  account_slot: number;
  delivery_mode: 'bot_bridge';
  resolution: string;
  hdr: string;
  codec: string;
  languages: string[];
  dc_id: number;
  target_replicas: number;
  tech_mask_lo: number;
  tech_mask_hi: number;
  integrated_lufs: number | null;
  audio_offset_ms: number;
  stream_enc: 'aes-256-ctr-v2';
  media_master_key: string;
  source_salt: string;
  key_check_value: string;
  orig_mime_type: 'video/x-matroska' | 'video/mp4';
  real_total_size: number;
  extents: SourceExtentV2Json[];
}

export interface SourcesManifestV2Json {
  schema_version: 2;
  tmdb_id: number;
  season: number;
  episode: number;
  sources: SourceEntryV2Json[];
}

export interface PackedSlabUploadDescriptor {
  slab_id: string;
  slab_root_hex: string;
  file_name: string;
  file_path: string;
  byte_size: number;
  active_slots: number;
  role: 'data';
  caption: '';
  disable_preview: true;
  disable_content_type_detection: true;
}

export interface PackMovieToSlabsOptions {
  inputPath: string;
  outputDir: string;
  tmdbId: number;
  season?: number;
  episode?: number;
  origMimeType: 'video/x-matroska' | 'video/mp4';
  sourceId?: string;
  zone?: string;
  accountSlot?: number;
  dcId?: number;
  targetReplicas?: number;
  resolution?: string;
  hdr?: string;
  codec?: string;
  languages?: string[];
  techMaskLo?: number;
  techMaskHi?: number;
  integratedLufs?: number | null;
  audioOffsetMs?: number;
  /** Optional deterministic material strictly for reproducible unit tests. */
  deterministic?: {
    mediaMasterKey32?: Uint8Array;
    sourceSalt16?: Uint8Array;
    slabIds16?: Uint8Array[];
  };
}

export interface PackMovieToSlabsResult {
  manifest: SourcesManifestV2Json;
  slabs: PackedSlabUploadDescriptor[];
}

export function generateContractSourceId(): string {
  const rand = randomBytes(26);
  let suffix = '';
  for (let i = 0; i < 26; i++) {
    suffix += SOURCE_ID_ALPHABET[rand[i] & 31];
  }
  const id = `src_${suffix}`;
  assertValidContractId(id, 'source_id');
  return id;
}

export function generateOpaqueSlabFilename(): string {
  const name = `${randomBytes(16).toString('hex')}.bin`;
  if (!OPAQUE_FILENAME_REGEX.test(name)) {
    throw new Error(`Invalid opaque slab filename generated: ${name}`);
  }
  return name;
}

function computeSlotHashSync(
  slabId16: Uint8Array,
  slotIndex: number,
  slotCiphertext1MiB: Uint8Array
): Uint8Array {
  const slotBe = Buffer.from([(slotIndex >>> 8) & 0xff, slotIndex & 0xff]);
  const digest = createHash('sha256')
    .update(SLOT_HASH_PREFIX)
    .update(slabId16)
    .update(slotBe)
    .update(slotCiphertext1MiB)
    .digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

async function readUpTo(
  fh: fs.FileHandle,
  target: Uint8Array,
  maxBytes: number,
  fileOffset: number
): Promise<number> {
  let totalRead = 0;
  while (totalRead < maxBytes) {
    const { bytesRead } = await fh.read(
      target,
      totalRead,
      maxBytes - totalRead,
      fileOffset + totalRead
    );
    if (bytesRead <= 0) break;
    totalRead += bytesRead;
  }
  return totalRead;
}

async function writeFully(
  fh: fs.FileHandle,
  data: Uint8Array,
  fileOffset: number
): Promise<void> {
  let totalWritten = 0;
  while (totalWritten < data.byteLength) {
    const { bytesWritten } = await fh.write(
      data,
      totalWritten,
      data.byteLength - totalWritten,
      fileOffset + totalWritten
    );
    if (bytesWritten <= 0) {
      throw new Error(`Short write at offset ${fileOffset + totalWritten}`);
    }
    totalWritten += bytesWritten;
  }
}

/**
 * Encrypts a sanitized media file using `aes-256-ctr-v2` and packs it into one or more
 * fixed `201,334,784`-byte (`192 MiB + 8 KiB`) slabs in single-movie mode (`slot_start = 0`).
 */
export async function packMovieToSlabs(
  options: PackMovieToSlabsOptions
): Promise<PackMovieToSlabsResult> {
  if (!Number.isInteger(options.tmdbId) || options.tmdbId <= 0) {
    throw new Error(`Invalid tmdb_id: ${options.tmdbId}`);
  }
  const season = options.season ?? 0;
  const episode = options.episode ?? 0;
  if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 0) {
    throw new Error(`Invalid season/episode: season=${season}, episode=${episode}`);
  }

  const sourceId = options.sourceId ?? generateContractSourceId();
  assertValidContractId(sourceId, 'source_id');

  await fs.mkdir(options.outputDir, { recursive: true });

  const inFh = await fs.open(options.inputPath, 'r');
  const mediaMasterKey = options.deterministic?.mediaMasterKey32
    ? new Uint8Array(options.deterministic.mediaMasterKey32)
    : new Uint8Array(randomBytes(32));
  const sourceSalt = options.deterministic?.sourceSalt16
    ? new Uint8Array(options.deterministic.sourceSalt16)
    : new Uint8Array(randomBytes(16));

  const material = await deriveMediaCtrV2Material(mediaMasterKey, sourceSalt);
  const kcvOk = await verifyKeyCheckValue(mediaMasterKey, sourceSalt, material.keyCheckValue);
  if (!kcvOk) {
    throw new Error('KCV_SELF_CHECK_FAILED');
  }

  const plainSlotBuf = Buffer.allocUnsafe(SLAB_SLOT_SIZE);
  const zeroHeaderPlaceholder = new Uint8Array(SLAB_HEADER_SIZE);
  const writtenSlabPaths: string[] = [];

  try {
    const stat = await inFh.stat();
    const realTotalSize = stat.size;
    if (!Number.isSafeInteger(realTotalSize) || realTotalSize <= 0) {
      throw new Error(`Invalid input media size: ${realTotalSize}`);
    }

    const totalRequiredSlots = Math.ceil(realTotalSize / SLAB_SLOT_SIZE);
    const totalSlabs = Math.ceil(totalRequiredSlots / SLAB_SLOTS_PER_SLAB);

    // Continuous 128-bit BE AES-256-CTR stream starting at logicalOffset = 0
    const cipher = createCipheriv('aes-256-ctr', material.encKey, material.streamIv);

    const extentsJson: SourceExtentV2Json[] = [];
    const extentsForValidation: SlabExtentDescriptor[] = [];
    const slabs: PackedSlabUploadDescriptor[] = [];

    let inputOffset = 0;
    let remainingSlotsToPack = totalRequiredSlots;

    for (let slabIdx = 0; slabIdx < totalSlabs; slabIdx++) {
      const activeSlots = Math.min(SLAB_SLOTS_PER_SLAB, remainingSlotsToPack);
      const slabId16 = options.deterministic?.slabIds16?.[slabIdx]
        ? new Uint8Array(options.deterministic.slabIds16[slabIdx])
        : new Uint8Array(randomBytes(16));
      if (slabId16.byteLength !== 16) {
        throw new Error(`Invalid slabId length at index ${slabIdx}: expected 16`);
      }
      const slabIdHex = bytesToHex(slabId16);
      const opaqueFileName = generateOpaqueSlabFilename();
      const finalPath = path.join(options.outputDir, opaqueFileName);
      const tmpPath = `${finalPath}.tmp`;

      const slotHashes: Uint8Array[] = new Array(SLAB_SLOTS_PER_SLAB);
      const outFh = await fs.open(tmpPath, 'w');
      try {
        // Reserve 8-KiB header region at offset 0
        await writeFully(outFh, zeroHeaderPlaceholder, 0);

        for (let slot = 0; slot < SLAB_SLOTS_PER_SLAB; slot++) {
          let slotCipherBytes: Uint8Array;

          if (slot < activeSlots) {
            const bytesToRead = Math.min(SLAB_SLOT_SIZE, realTotalSize - inputOffset);
            const actuallyRead = await readUpTo(inFh, plainSlotBuf, bytesToRead, inputOffset);
            if (actuallyRead !== bytesToRead) {
              throw new Error(
                `Unexpected EOF reading input at offset ${inputOffset}: expected ${bytesToRead}, got ${actuallyRead}`
              );
            }
            inputOffset += actuallyRead;

            if (actuallyRead < SLAB_SLOT_SIZE) {
              // Partial final slot: fill remainder with CSPRNG before CTR encryption (never 0x00 plaintext!)
              const padLen = SLAB_SLOT_SIZE - actuallyRead;
              randomBytes(padLen).copy(plainSlotBuf, actuallyRead);
            }
            const encBuf = cipher.update(plainSlotBuf);
            if (encBuf.byteLength !== SLAB_SLOT_SIZE) {
              throw new Error(`Unexpected AES-CTR slot output size: ${encBuf.byteLength}`);
            }
            slotCipherBytes = new Uint8Array(encBuf.buffer, encBuf.byteOffset, encBuf.byteLength);
          } else {
            // Contract §2.1 Rule 2: Unused trailing slots MUST be CSPRNG random bytes (never 0x00)
            const randBuf = randomBytes(SLAB_SLOT_SIZE);
            slotCipherBytes = new Uint8Array(randBuf.buffer, randBuf.byteOffset, randBuf.byteLength);
          }

          const physicalOffset = SLAB_HEADER_SIZE + slot * SLAB_SLOT_SIZE;
          await writeFully(outFh, slotCipherBytes, physicalOffset);
          slotHashes[slot] = computeSlotHashSync(slabId16, slot, slotCipherBytes);
        }

        // Build and write canonical 8-KiB TPS1 header (hash_alg = 0x01 SHA-256)
        const header8KiB = buildSlabHeader8KiB(slabId16, slotHashes);
        const slabRootHex = bytesToHex(await computeSlabRoot(header8KiB));
        await writeFully(outFh, header8KiB, 0);
        await outFh.sync();

        const outStat = await outFh.stat();
        if (outStat.size !== SLAB_TOTAL_SIZE) {
          throw new Error(
            `SLAB_SIZE_INVARIANT_VIOLATION: expected ${SLAB_TOTAL_SIZE}, got ${outStat.size}`
          );
        }

        await outFh.close();
        await fs.rename(tmpPath, finalPath);
        writtenSlabPaths.push(finalPath);

        extentsJson.push({
          slab_id: slabIdHex,
          slab_root_hex: slabRootHex,
          slot_start: 0,
          slot_count: activeSlots,
        });
        extentsForValidation.push({
          slabId: slabIdHex,
          slabRootHex,
          slotStart: 0,
          slotCount: activeSlots,
        });
        slabs.push({
          slab_id: slabIdHex,
          slab_root_hex: slabRootHex,
          file_name: opaqueFileName,
          file_path: finalPath,
          byte_size: SLAB_TOTAL_SIZE,
          active_slots: activeSlots,
          role: 'data',
          caption: '',
          disable_preview: true,
          disable_content_type_detection: true,
        });
      } catch (err) {
        await outFh.close().catch(() => undefined);
        await fs.rm(tmpPath, { force: true }).catch(() => undefined);
        throw err;
      }

      remainingSlotsToPack -= activeSlots;
    }

    cipher.final();

    // Contract §2.2 Anti-Truncation & Bounds Check
    validateSlabExtents(extentsForValidation, BigInt(realTotalSize));

    const techMaskLo = (options.techMaskLo ?? 0) >>> 0;
    const techMaskHi = (options.techMaskHi ?? 0) >>> 0;

    const manifest: SourcesManifestV2Json = {
      schema_version: 2,
      tmdb_id: options.tmdbId,
      season,
      episode,
      sources: [
        {
          source_id: sourceId,
          zone: options.zone ?? 'eu-central',
          account_slot: options.accountSlot ?? 1,
          delivery_mode: 'bot_bridge',
          resolution: options.resolution ?? 'unknown',
          hdr: options.hdr ?? 'sdr',
          codec: options.codec ?? 'unknown',
          languages: options.languages ?? [],
          dc_id: options.dcId ?? 2,
          target_replicas: options.targetReplicas ?? 3,
          tech_mask_lo: techMaskLo,
          tech_mask_hi: techMaskHi,
          integrated_lufs: options.integratedLufs ?? null,
          audio_offset_ms: options.audioOffsetMs ?? 0,
          stream_enc: 'aes-256-ctr-v2',
          media_master_key: bytesToBase64Url(mediaMasterKey),
          source_salt: bytesToBase64Url(sourceSalt),
          key_check_value: bytesToBase64Url(material.keyCheckValue),
          orig_mime_type: options.origMimeType,
          real_total_size: realTotalSize,
          extents: extentsJson,
        },
      ],
    };

    return { manifest, slabs };
  } catch (err) {
    for (const p of writtenSlabPaths) {
      await fs.rm(p, { force: true }).catch(() => undefined);
    }
    throw err;
  } finally {
    await inFh.close().catch(() => undefined);
    plainSlotBuf.fill(0);
    mediaMasterKey.fill(0);
    sourceSalt.fill(0);
    material.encKey.fill(0);
    material.nonce8.fill(0);
    material.streamIv.fill(0);
    material.keyCheckValue.fill(0);
  }
}

/**
 * Independently verifies a packed `201,334,784`-byte slab file on disk:
 * checks exact size, verifies `8-KiB` header & `slab_root_hex`, and verifies all `192` `1-MiB` slot hashes.
 */
export async function verifyPackedSlabFile(
  filePath: string,
  expectedSlabIdHex: string,
  expectedSlabRootHex: string
): Promise<void> {
  const fh = await fs.open(filePath, 'r');
  const slotBuf = Buffer.allocUnsafe(SLAB_SLOT_SIZE);
  try {
    const stat = await fh.stat();
    if (stat.size !== SLAB_TOTAL_SIZE) {
      throw new Error(`SLAB_FILE_SIZE_MISMATCH: expected ${SLAB_TOTAL_SIZE}, got ${stat.size}`);
    }

    const header = new Uint8Array(SLAB_HEADER_SIZE);
    const hdrRead = await readUpTo(fh, header, SLAB_HEADER_SIZE, 0);
    if (hdrRead !== SLAB_HEADER_SIZE) {
      throw new Error('SLAB_HEADER_SHORT_READ');
    }

    const expectedSlotHashes = await verifySlabHeader8KiB(
      header,
      expectedSlabIdHex,
      expectedSlabRootHex
    );
    const slabId16 = hexToBytes(expectedSlabIdHex);

    for (let slot = 0; slot < SLAB_SLOTS_PER_SLAB; slot++) {
      const physOffset = SLAB_HEADER_SIZE + slot * SLAB_SLOT_SIZE;
      const n = await readUpTo(fh, slotBuf, SLAB_SLOT_SIZE, physOffset);
      if (n !== SLAB_SLOT_SIZE) {
        throw new Error(`SLAB_SLOT_SHORT_READ:${slot}`);
      }
      const actualHash = computeSlotHashSync(
        slabId16,
        slot,
        new Uint8Array(slotBuf.buffer, slotBuf.byteOffset, slotBuf.byteLength)
      );
      if (!timingSafeEqualBytes(actualHash, expectedSlotHashes[slot])) {
        throw new Error(`SLAB_SLOT_HASH_MISMATCH:${slot}`);
      }
    }
  } finally {
    slotBuf.fill(0);
    await fh.close().catch(() => undefined);
  }
}
