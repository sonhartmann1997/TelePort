import fs from 'node:fs/promises';

/**
 * TelePort V1.4-Final (Phase 0) — Hard 4-MiB Container Index Probe (`docs/CONTRACT.md` §2.1 Rule 5).
 *
 * Enforces before encryption & slab packing that:
 * - MP4 (`video/mp4`): `moov` atom appears before `mdat` and fits completely within the first 4 MiB.
 * - MKV (`video/x-matroska`): EBML `Cues` (`0x1C53BB6B`) appears as a valid Segment child
 *   within the first 4 MiB (placed there by `ffmpeg -reserve_index_space 2048k`).
 */

export const PROBE_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MiB (4,194,304 B)
export const MKV_EBML_HEADER_ID = 0x1a45dfa3;
export const MKV_SEGMENT_ID = 0x18538067;
export const MKV_SEEKHEAD_ID = 0x114d9b74;
export const MKV_CUES_ID = 0x1c53bb6b;
export const MKV_CLUSTER_ID = 0x1f43b675;

export type SupportedContainer = 'mp4' | 'mkv';

export interface ContainerProbeResult {
  container: SupportedContainer;
  mimeType: 'video/mp4' | 'video/x-matroska';
  fileSizeBytes: bigint;
  indexAtomName: 'moov' | 'Cues';
  indexOffsetBytes: number;
  indexEndBytes: number;
  probeWindowBytes: number;
}

export class ContainerProbeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ContainerProbeError';
    this.code = code;
  }
}

interface EbmlVintResult {
  value: number;
  length: number;
  isUnknownSize: boolean;
}

function readEbmlElementId(buf: Uint8Array, pos: number): { id: number; length: number } | null {
  if (pos >= buf.byteLength) return null;
  const first = buf[pos];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 4 || pos + length > buf.byteLength) return null;

  let id = 0;
  for (let i = 0; i < length; i++) {
    id = id * 256 + buf[pos + i];
  }
  return { id, length };
}

function readEbmlDataSize(buf: Uint8Array, pos: number): EbmlVintResult | null {
  if (pos >= buf.byteLength) return null;
  const first = buf[pos];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || pos + length > buf.byteLength) return null;

  let value = BigInt(first & (mask - 1));
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < length; i++) {
    const b = buf[pos + i];
    value = (value << 8n) | BigInt(b);
    if (b !== 0xff) allOnes = false;
  }
  if (allOnes) {
    return { value: -1, length, isUnknownSize: true };
  }
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return { value: Number(value), length, isUnknownSize: false };
}

function isPrintableAscii4(buf: Uint8Array, pos: number): boolean {
  for (let i = 0; i < 4; i++) {
    const b = buf[pos + i];
    if (b < 0x20 || b > 0x7e) return false;
  }
  return true;
}

/**
 * Pure buffer-based MP4 ISO-BMFF top-level box probe (first 4 MiB).
 */
export function probeMp4MoovInBuffer(
  prefixBytes: Uint8Array,
  totalFileSizeBytes: bigint
): ContainerProbeResult {
  const limit = Math.min(prefixBytes.byteLength, PROBE_WINDOW_BYTES);
  if (limit < 8 || totalFileSizeBytes < 8n) {
    throw new ContainerProbeError('PROBE_MP4_TOO_SHORT', 'MP4 file is smaller than 8 bytes.');
  }

  const view = new DataView(prefixBytes.buffer, prefixBytes.byteOffset, prefixBytes.byteLength);
  let pos = 0;
  let hasFtyp = false;
  let moovOffset: number | null = null;
  let moovEnd: number | null = null;
  let mdatOffset: number | null = null;

  while (pos + 8 <= limit) {
    const size32 = view.getUint32(pos, false);
    if (!isPrintableAscii4(prefixBytes, pos + 4)) {
      throw new ContainerProbeError(
        'PROBE_MP4_INVALID_BOX',
        `Non-ASCII MP4 box FourCC at byte offset ${pos}.`
      );
    }
    const type = String.fromCharCode(
      prefixBytes[pos + 4],
      prefixBytes[pos + 5],
      prefixBytes[pos + 6],
      prefixBytes[pos + 7]
    );

    let headerSize = 8;
    let boxSize: bigint;
    if (size32 === 1) {
      if (pos + 16 > limit) {
        break;
      }
      headerSize = 16;
      const hi = BigInt(view.getUint32(pos + 8, false));
      const lo = BigInt(view.getUint32(pos + 12, false));
      boxSize = (hi << 32n) | lo;
    } else if (size32 === 0) {
      boxSize = totalFileSizeBytes - BigInt(pos);
    } else {
      boxSize = BigInt(size32);
    }

    if (boxSize < BigInt(headerSize)) {
      throw new ContainerProbeError(
        'PROBE_MP4_INVALID_BOX_SIZE',
        `Invalid MP4 box '${type}' size (${boxSize.toString()}) at offset ${pos}.`
      );
    }

    if (type === 'ftyp') {
      hasFtyp = true;
    } else if (type === 'mdat' && mdatOffset === null) {
      mdatOffset = pos;
    } else if (type === 'moov') {
      if (mdatOffset !== null && pos > mdatOffset) {
        throw new ContainerProbeError(
          'PROBE_MP4_MOOV_AFTER_MDAT',
          `MP4 moov box at offset ${pos} appears after mdat (${mdatOffset}); re-mux with -movflags +faststart.`
        );
      }
      const endBig = BigInt(pos) + boxSize;
      if (endBig > BigInt(PROBE_WINDOW_BYTES)) {
        throw new ContainerProbeError(
          'PROBE_MP4_MOOV_EXCEEDS_4MIB',
          `MP4 moov box (${pos}..${endBig.toString()}) extends beyond the 4-MiB probe window (${PROBE_WINDOW_BYTES} B).`
        );
      }
      moovOffset = pos;
      moovEnd = Number(endBig);
      break;
    }

    const nextPosBig = BigInt(pos) + boxSize;
    if (nextPosBig > BigInt(limit)) {
      break;
    }
    pos = Number(nextPosBig);
  }

  if (!hasFtyp) {
    throw new ContainerProbeError('PROBE_MP4_MISSING_FTYP', 'Missing ISO-BMFF ftyp box in MP4 header.');
  }
  if (moovOffset === null || moovEnd === null) {
    throw new ContainerProbeError(
      'PROBE_MP4_MOOV_OUTSIDE_4MIB',
      `MP4 moov box not found within first ${PROBE_WINDOW_BYTES} bytes (4 MiB).`
    );
  }

  return {
    container: 'mp4',
    mimeType: 'video/mp4',
    fileSizeBytes: totalFileSizeBytes,
    indexAtomName: 'moov',
    indexOffsetBytes: moovOffset,
    indexEndBytes: moovEnd,
    probeWindowBytes: PROBE_WINDOW_BYTES,
  };
}

/**
 * Pure buffer-based Matroska EBML Segment probe verifying `Cues` (`0x1C53BB6B`) inside first 4 MiB.
 */
export function probeMkvCuesInBuffer(
  prefixBytes: Uint8Array,
  totalFileSizeBytes: bigint
): ContainerProbeResult {
  const limit = Math.min(prefixBytes.byteLength, PROBE_WINDOW_BYTES);
  if (limit < 16 || totalFileSizeBytes < 16n) {
    throw new ContainerProbeError('PROBE_MKV_TOO_SHORT', 'MKV file is smaller than 16 bytes.');
  }

  // 1. Verify EBML Header (0x1A45DFA3) at byte 0
  const ebmlId = readEbmlElementId(prefixBytes, 0);
  if (!ebmlId || ebmlId.id !== MKV_EBML_HEADER_ID) {
    throw new ContainerProbeError(
      'PROBE_MKV_INVALID_EBML_HEADER',
      'Missing EBML header magic (0x1A45DFA3) at offset 0.'
    );
  }
  const ebmlSize = readEbmlDataSize(prefixBytes, ebmlId.length);
  if (!ebmlSize || ebmlSize.isUnknownSize) {
    throw new ContainerProbeError('PROBE_MKV_INVALID_EBML_SIZE', 'Invalid EBML header size.');
  }
  const segPos = ebmlId.length + ebmlSize.length + ebmlSize.value;
  if (segPos >= limit) {
    throw new ContainerProbeError(
      'PROBE_MKV_SEGMENT_OUTSIDE_4MIB',
      `Matroska Segment starts outside 4-MiB probe window (offset ${segPos}).`
    );
  }

  // 2. Verify Segment (0x18538067)
  const segId = readEbmlElementId(prefixBytes, segPos);
  if (!segId || segId.id !== MKV_SEGMENT_ID) {
    throw new ContainerProbeError(
      'PROBE_MKV_MISSING_SEGMENT',
      `Expected Matroska Segment (0x18538067) at offset ${segPos}.`
    );
  }
  const segSize = readEbmlDataSize(prefixBytes, segPos + segId.length);
  if (!segSize) {
    throw new ContainerProbeError('PROBE_MKV_INVALID_SEGMENT_SIZE', 'Invalid Matroska Segment size.');
  }

  // 3. Walk Segment top-level children within the first 4 MiB looking for Cues (0x1C53BB6B)
  let pos = segPos + segId.length + segSize.length;
  const segEndLimit = segSize.isUnknownSize
    ? limit
    : Math.min(limit, pos + segSize.value);

  let cuesOffset: number | null = null;
  let cuesEnd: number | null = null;

  while (pos < segEndLimit) {
    const elemId = readEbmlElementId(prefixBytes, pos);
    if (!elemId) break;
    const elemSize = readEbmlDataSize(prefixBytes, pos + elemId.length);
    if (!elemSize) break;

    const payloadStart = pos + elemId.length + elemSize.length;

    if (elemId.id === MKV_CUES_ID) {
      if (elemSize.isUnknownSize) {
        throw new ContainerProbeError(
          'PROBE_MKV_CUES_UNKNOWN_SIZE',
          `MKV Cues (0x1C53BB6B) at offset ${pos} has unknown EBML size.`
        );
      }
      const endPos = payloadStart + elemSize.value;
      if (endPos > PROBE_WINDOW_BYTES) {
        throw new ContainerProbeError(
          'PROBE_MKV_CUES_EXCEEDS_4MIB',
          `MKV Cues (0x1C53BB6B) at ${pos}..${endPos} extends beyond 4-MiB probe window (${PROBE_WINDOW_BYTES} B).`
        );
      }
      cuesOffset = pos;
      cuesEnd = endPos;
      break;
    }

    if (elemSize.isUnknownSize) {
      // Unknown-size Cluster before Cues means Cues is after the stream body, never inside 4 MiB
      break;
    }

    const nextPos = payloadStart + elemSize.value;
    if (nextPos <= pos || nextPos > segEndLimit) {
      break;
    }
    pos = nextPos;
  }

  if (cuesOffset === null || cuesEnd === null) {
    throw new ContainerProbeError(
      'PROBE_MKV_CUES_OUTSIDE_4MIB',
      `MKV Cues (0x1C53BB6B) not found within first ${PROBE_WINDOW_BYTES} bytes (4 MiB); re-mux with -reserve_index_space 2048k.`
    );
  }

  return {
    container: 'mkv',
    mimeType: 'video/x-matroska',
    fileSizeBytes: totalFileSizeBytes,
    indexAtomName: 'Cues',
    indexOffsetBytes: cuesOffset,
    indexEndBytes: cuesEnd,
    probeWindowBytes: PROBE_WINDOW_BYTES,
  };
}

/**
 * Reads strictly the first `min(fileSize, 4 MiB)` bytes from disk and executes the hard
 * MP4 `moov` or MKV `Cues` (`0x1C53BB6B`) probe.
 */
export async function probeContainerFirst4MiB(
  filePath: string,
  container: SupportedContainer
): Promise<ContainerProbeResult> {
  const fh = await fs.open(filePath, 'r');
  try {
    const stat = await fh.stat();
    const totalSize = BigInt(stat.size);
    const readLen = Math.min(stat.size, PROBE_WINDOW_BYTES);
    const buf = new Uint8Array(readLen);
    let offset = 0;
    while (offset < readLen) {
      const { bytesRead } = await fh.read(buf, offset, readLen - offset, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
    }
    const prefix = offset === readLen ? buf : buf.subarray(0, offset);
    return container === 'mp4'
      ? probeMp4MoovInBuffer(prefix, totalSize)
      : probeMkvCuesInBuffer(prefix, totalSize);
  } finally {
    await fh.close();
  }
}
