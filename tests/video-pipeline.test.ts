import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  SLAB_HEADER_SIZE,
  SLAB_SLOTS_PER_SLAB,
  SLAB_SLOT_SIZE,
  SLAB_TOTAL_SIZE,
  base64UrlToBytes,
  deriveMediaCtrV2Material,
  hexToBytes,
  validateSlabExtents,
  verifyKeyCheckValue,
  verifySlabHeader8KiB,
  verifySlabSlot1MiB,
  xcryptCtrAtOffset,
} from '../src/crypto/teleport-crypto-v2';
import {
  ContainerProbeError,
  MKV_CUES_ID,
  MKV_EBML_HEADER_ID,
  MKV_SEGMENT_ID,
  PROBE_WINDOW_BYTES,
  probeContainerFirst4MiB,
  probeMkvCuesInBuffer,
  probeMp4MoovInBuffer,
} from '../src/uploader/container-probe';
import {
  buildSanitizingRemuxArgs,
  sanitizingRemuxAndProbe,
} from '../src/uploader/remux-sanitize';
import {
  packMovieToSlabs,
  verifyPackedSlabFile,
} from '../src/uploader/slab-packer';

const execFileAsync = promisify(execFile);

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function sha256FileHex(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const fh = await fs.open(filePath, 'r');
  const chunk = Buffer.allocUnsafe(256 * 1024);
  try {
    let offset = 0;
    while (true) {
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, offset);
      if (bytesRead <= 0) break;
      hash.update(chunk.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

function buildMinimalMp4Box(type: string, payloadLen: number): Uint8Array {
  const total = 8 + payloadLen;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  view.setUint32(0, total, false);
  for (let i = 0; i < 4; i++) {
    buf[4 + i] = type.charCodeAt(i);
  }
  return buf;
}

function writeU32Be(id: number): Uint8Array {
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

function encodeEbmlVint1Byte(val: number): Uint8Array {
  assert.ok(val >= 0 && val <= 0x7e);
  return new Uint8Array([0x80 | val]);
}

function encodeEbmlVint4Bytes(val: number): Uint8Array {
  const b = new Uint8Array(4);
  b[0] = 0x10 | ((val >>> 24) & 0x0f);
  b[1] = (val >>> 16) & 0xff;
  b[2] = (val >>> 8) & 0xff;
  b[3] = val & 0xff;
  return b;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

async function testNegativeContainerProbes(): Promise<void> {
  // 1. MP4 with moov AFTER mdat -> must reject immediately
  const mp4AfterMdat = concatBytes(
    buildMinimalMp4Box('ftyp', 16),
    buildMinimalMp4Box('mdat', 64),
    buildMinimalMp4Box('moov', 32)
  );
  assert.throws(
    () => probeMp4MoovInBuffer(mp4AfterMdat, BigInt(mp4AfterMdat.byteLength)),
    (err: unknown) => err instanceof ContainerProbeError && err.code === 'PROBE_MP4_MOOV_AFTER_MDAT'
  );

  // 2. MP4 where moov starts before 4 MiB but extends past 4 MiB -> must reject
  const ftyp = buildMinimalMp4Box('ftyp', 16);
  const bigMoovHeader = new Uint8Array(8);
  new DataView(bigMoovHeader.buffer).setUint32(0, PROBE_WINDOW_BYTES + 1024, false);
  bigMoovHeader.set([0x6d, 0x6f, 0x6f, 0x76], 4); // 'moov'
  const mp4OversizeMoov = concatBytes(ftyp, bigMoovHeader);
  assert.throws(
    () => probeMp4MoovInBuffer(mp4OversizeMoov, BigInt(PROBE_WINDOW_BYTES + 4096)),
    (err: unknown) => err instanceof ContainerProbeError && err.code === 'PROBE_MP4_MOOV_EXCEEDS_4MIB'
  );

  // 3. MKV without Cues inside first 4 MiB (Cluster takes > 4 MiB) -> must reject
  const ebmlPayload = new Uint8Array([0x42, 0x86, 0x81, 0x01]);
  const ebmlHeader = concatBytes(writeU32Be(MKV_EBML_HEADER_ID), encodeEbmlVint1Byte(ebmlPayload.byteLength), ebmlPayload);
  const bigClusterHeader = concatBytes(
    new Uint8Array([0x1f, 0x43, 0xb6, 0x75]), // Cluster
    encodeEbmlVint4Bytes(PROBE_WINDOW_BYTES + 512)
  );
  const mkvNoCues = concatBytes(
    ebmlHeader,
    writeU32Be(MKV_SEGMENT_ID),
    new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), // unknown-size Segment
    bigClusterHeader,
    new Uint8Array(128)
  );
  assert.throws(
    () => probeMkvCuesInBuffer(mkvNoCues, BigInt(PROBE_WINDOW_BYTES + 2048)),
    (err: unknown) => err instanceof ContainerProbeError && err.code === 'PROBE_MKV_CUES_OUTSIDE_4MIB'
  );

  // 4. Synthetic valid MKV with Cues (0x1C53BB6B) inside first 4 MiB -> must pass
  const mkvValidCues = concatBytes(
    ebmlHeader,
    writeU32Be(MKV_SEGMENT_ID),
    new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    writeU32Be(MKV_CUES_ID),
    encodeEbmlVint1Byte(12),
    new Uint8Array(12)
  );
  const res = probeMkvCuesInBuffer(mkvValidCues, BigInt(mkvValidCues.byteLength));
  assert.equal(res.container, 'mkv');
  assert.equal(res.indexAtomName, 'Cues');
  assert.ok(res.indexEndBytes <= PROBE_WINDOW_BYTES);
}

async function testRemuxAndSlabPipelineWithRealFfmpeg(): Promise<void> {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'teleport-phase0-'));
  try {
    const rawMp4Path = path.join(tmpRoot, 'raw_input.mp4');
    const rawMkvPath = path.join(tmpRoot, 'raw_input.mkv');
    const sanitizedMp4Path = path.join(tmpRoot, 'sanitized.mp4');
    const sanitizedMkvPath = path.join(tmpRoot, 'sanitized.mkv');
    const slabsOutDir = path.join(tmpRoot, 'slabs');

    // Verify exact contract ffmpeg arguments for MP4 & MKV
    const mp4Args = buildSanitizingRemuxArgs({
      inputPath: rawMp4Path,
      outputPath: sanitizedMp4Path,
      container: 'mp4',
    });
    assert.ok(mp4Args.includes('-map_metadata') && mp4Args.includes('-1'));
    assert.ok(mp4Args.includes('-map_chapters') && mp4Args.includes('0:v:0') && mp4Args.includes('0:a') && mp4Args.includes('0:s?'));
    assert.ok(mp4Args.includes('-movflags') && mp4Args.includes('+faststart'));

    const mkvArgs = buildSanitizingRemuxArgs({
      inputPath: rawMkvPath,
      outputPath: sanitizedMkvPath,
      container: 'mkv',
    });
    assert.ok(mkvArgs.includes('-reserve_index_space') && mkvArgs.includes('2048k'));

    // Generate synthetic ~2.3-MiB multi-slot test video + audio with leaking metadata tags (title/comment)
    // Uses testsrc2 + sine so remuxed file spans > 2 x 1-MiB slots with non-16-byte-aligned tail!
    await execFileAsync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=25:duration=12',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=12',
      '-metadata',
      'title=SECRET_LEAK_TITLE_DO_NOT_KEEP',
      '-metadata',
      'comment=SECRET_TRACKER_TAG',
      '-metadata:s:a:0',
      'language=ger',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-b:v',
      '1400k',
      '-maxrate',
      '1600k',
      '-bufsize',
      '1600k',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-f',
      'mp4',
      rawMp4Path,
    ]);

    // Raw MP4 without +faststart MUST fail the hard 4-MiB moov probe!
    await assert.rejects(
      () => probeContainerFirst4MiB(rawMp4Path, 'mp4'),
      (err: unknown) =>
        err instanceof ContainerProbeError &&
        (err.code === 'PROBE_MP4_MOOV_AFTER_MDAT' || err.code === 'PROBE_MP4_MOOV_OUTSIDE_4MIB')
    );

    // Sanitizing-Remux -> MP4 (+faststart + metadata strip + 4-MiB moov probe)
    const mp4Remux = await sanitizingRemuxAndProbe({
      inputPath: rawMp4Path,
      outputPath: sanitizedMp4Path,
      container: 'mp4',
    });
    assert.equal(mp4Remux.container, 'mp4');
    assert.equal(mp4Remux.mimeType, 'video/mp4');
    assert.equal(mp4Remux.probe.indexAtomName, 'moov');
    assert.ok(mp4Remux.probe.indexEndBytes <= PROBE_WINDOW_BYTES);
    assert.ok(mp4Remux.probe.fileSizeBytes > BigInt(SLAB_SLOT_SIZE), 'Expected > 1 MiB test video to span multiple slots');

    // Verify metadata was stripped by -map_metadata -1
    const { stdout: mp4ProbeJson } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      sanitizedMp4Path,
    ]);
    assert.ok(!mp4ProbeJson.includes('SECRET_LEAK_TITLE_DO_NOT_KEEP'), 'title tag must be stripped');
    assert.ok(!mp4ProbeJson.includes('SECRET_TRACKER_TAG'), 'comment tag must be stripped');

    // Sanitizing-Remux -> MKV (-reserve_index_space 2048k + metadata strip + 4-MiB Cues probe)
    const mkvRemux = await sanitizingRemuxAndProbe({
      inputPath: rawMp4Path,
      outputPath: sanitizedMkvPath,
      container: 'mkv',
    });
    assert.equal(mkvRemux.container, 'mkv');
    assert.equal(mkvRemux.mimeType, 'video/x-matroska');
    assert.equal(mkvRemux.probe.indexAtomName, 'Cues');
    assert.ok(mkvRemux.probe.indexEndBytes <= PROBE_WINDOW_BYTES);
    assert.equal(mkvRemux.metadata.codec, 'h264');
    assert.ok(mkvRemux.metadata.languages.includes('de'));

    // Pack sanitized MKV into 192 MiB + 8 KiB Slab (Single-Movie Mode slot_start = 0)
    const packed = await packMovieToSlabs({
      inputPath: sanitizedMkvPath,
      outputDir: slabsOutDir,
      tmdbId: 603,
      origMimeType: mkvRemux.mimeType,
      resolution: mkvRemux.metadata.resolution,
      hdr: mkvRemux.metadata.hdr,
      codec: mkvRemux.metadata.codec,
      languages: mkvRemux.metadata.languages,
      techMaskLo: mkvRemux.metadata.techMaskLo,
      techMaskHi: mkvRemux.metadata.techMaskHi,
    });

    assert.equal(packed.manifest.schema_version, 2);
    assert.equal(packed.manifest.tmdb_id, 603);
    assert.equal(packed.manifest.sources.length, 1);

    const src = packed.manifest.sources[0];
    assert.equal(src.stream_enc, 'aes-256-ctr-v2');
    assert.equal(src.delivery_mode, 'bot_bridge');
    assert.equal(src.orig_mime_type, 'video/x-matroska');
    assert.equal(src.extents.length, 1);
    assert.equal(src.extents[0].slot_start, 0);
    assert.equal('uri' in src.extents[0], false, 'Contract §2.2: extents[] MUST NOT contain hard uri');

    const expectedSlots = Math.ceil(src.real_total_size / SLAB_SLOT_SIZE);
    assert.ok(expectedSlots >= 2 && expectedSlots < SLAB_SLOTS_PER_SLAB);
    assert.equal(src.extents[0].slot_count, expectedSlots);

    validateSlabExtents(
      src.extents.map((e) => ({
        slabId: e.slab_id,
        slabRootHex: e.slab_root_hex,
        slotStart: e.slot_start,
        slotCount: e.slot_count,
      })),
      BigInt(src.real_total_size)
    );

    // Check slab upload descriptor invariants
    assert.equal(packed.slabs.length, 1);
    const slabDesc = packed.slabs[0];
    assert.match(slabDesc.file_name, /^[0-9a-f]{32}\.bin$/);
    assert.equal(slabDesc.byte_size, SLAB_TOTAL_SIZE);
    assert.equal(slabDesc.caption, '');
    assert.equal(slabDesc.disable_preview, true);
    assert.equal(slabDesc.disable_content_type_detection, true);

    const stat = await fs.stat(slabDesc.file_path);
    assert.equal(stat.size, SLAB_TOTAL_SIZE);

    // Full independent disk verification (8-KiB header + all 192 x 1-MiB slot hashes)
    await verifyPackedSlabFile(slabDesc.file_path, slabDesc.slab_id, slabDesc.slab_root_hex);

    // Verify KCV, decrypt all active slots (including odd-offset cross-slot seek), cap at real_total_size,
    // and assert byte-for-byte SHA-256 parity with the sanitized MKV!
    const masterKey = base64UrlToBytes(src.media_master_key);
    const sourceSalt = base64UrlToBytes(src.source_salt);
    const kcv = base64UrlToBytes(src.key_check_value);
    assert.equal(masterKey.byteLength, 32);
    assert.equal(sourceSalt.byteLength, 16);
    assert.equal(kcv.byteLength, 16);
    assert.equal(await verifyKeyCheckValue(masterKey, sourceSalt, kcv), true);

    const mat = await deriveMediaCtrV2Material(masterKey, sourceSalt);
    const slabFh = await fs.open(slabDesc.file_path, 'r');
    try {
      const header8KiB = new Uint8Array(SLAB_HEADER_SIZE);
      await slabFh.read(header8KiB, 0, SLAB_HEADER_SIZE, 0);
      const slotHashes = await verifySlabHeader8KiB(header8KiB, slabDesc.slab_id, slabDesc.slab_root_hex);
      const slabId16 = hexToBytes(slabDesc.slab_id);

      // Verify trailing unused slot is CSPRNG non-zero bytes
      const trailingSlotBuf = new Uint8Array(SLAB_SLOT_SIZE);
      const trailingSlotIdx = expectedSlots;
      await slabFh.read(
        trailingSlotBuf,
        0,
        SLAB_SLOT_SIZE,
        SLAB_HEADER_SIZE + trailingSlotIdx * SLAB_SLOT_SIZE
      );
      await verifySlabSlot1MiB(slabId16, trailingSlotIdx, trailingSlotBuf, slotHashes[trailingSlotIdx]);
      let nonZeroCount = 0;
      for (let i = 0; i < 4096; i++) {
        if (trailingSlotBuf[i] !== 0) nonZeroCount++;
      }
      assert.ok(nonZeroCount > 3900, 'Unused trailing slab slot must be filled with CSPRNG bytes');

      // Verify-before-Decrypt every active slot and reconstruct exact plaintext capped at real_total_size
      const reconstructed = new Uint8Array(src.real_total_size);
      const slotCt = new Uint8Array(SLAB_SLOT_SIZE);
      for (let s = 0; s < expectedSlots; s++) {
        await slabFh.read(slotCt, 0, SLAB_SLOT_SIZE, SLAB_HEADER_SIZE + s * SLAB_SLOT_SIZE);
        await verifySlabSlot1MiB(slabId16, s, slotCt, slotHashes[s]);

        const logicalStart = BigInt(s) * BigInt(SLAB_SLOT_SIZE);
        const validLen = Math.min(SLAB_SLOT_SIZE, src.real_total_size - s * SLAB_SLOT_SIZE);
        const pt = await xcryptCtrAtOffset(mat.encKey, mat.streamIv, logicalStart, slotCt.subarray(0, validLen));
        reconstructed.set(pt, s * SLAB_SLOT_SIZE);
      }

      const expectedFileSha = await sha256FileHex(sanitizedMkvPath);
      const actualSha = sha256Hex(reconstructed);
      assert.equal(actualSha, expectedFileSha, 'Decrypted slab stream must match sanitized MKV byte-for-byte');

      // Odd-offset seek across 1-MiB slot boundary (slot 0 -> slot 1)
      const oddLogicalOffset = SLAB_SLOT_SIZE - 37;
      const oddSpan = 123;
      const crossCt = new Uint8Array(oddSpan);
      await slabFh.read(crossCt, 0, oddSpan, SLAB_HEADER_SIZE + oddLogicalOffset);
      const crossPt = await xcryptCtrAtOffset(mat.encKey, mat.streamIv, BigInt(oddLogicalOffset), crossCt);
      assert.deepEqual(crossPt, reconstructed.subarray(oddLogicalOffset, oddLogicalOffset + oddSpan));
    } finally {
      await slabFh.close();
    }

    // Tamper test 1: flip 1 bit in slot 1 ciphertext -> verifyPackedSlabFile MUST fail
    const rwFh = await fs.open(slabDesc.file_path, 'r+');
    try {
      const targetPos = SLAB_HEADER_SIZE + SLAB_SLOT_SIZE + 512;
      const oneByte = new Uint8Array(1);
      await rwFh.read(oneByte, 0, 1, targetPos);
      oneByte[0] ^= 0x01;
      await rwFh.write(oneByte, 0, 1, targetPos);
      await assert.rejects(
        () => verifyPackedSlabFile(slabDesc.file_path, slabDesc.slab_id, slabDesc.slab_root_hex),
        /SLAB_SLOT_HASH_MISMATCH:1/
      );
      // Restore slot byte, then flip 1 bit in header -> must fail SLAB_ROOT_MISMATCH
      oneByte[0] ^= 0x01;
      await rwFh.write(oneByte, 0, 1, targetPos);

      await rwFh.read(oneByte, 0, 1, 100);
      oneByte[0] ^= 0x80;
      await rwFh.write(oneByte, 0, 1, 100);
      await assert.rejects(
        () => verifyPackedSlabFile(slabDesc.file_path, slabDesc.slab_id, slabDesc.slab_root_hex),
        /SLAB_ROOT_MISMATCH/
      );
    } finally {
      await rwFh.close();
    }

    // End-to-end CLI smoke test (`scripts/pc-uploader.ts --verify`)
    const cliOutDir = path.join(tmpRoot, 'cli-out');
    const { stdout: cliStdout } = await execFileAsync('npx', [
      'tsx',
      'scripts/pc-uploader.ts',
      '--input',
      rawMp4Path,
      '--out-dir',
      cliOutDir,
      '--tmdb-id',
      '603',
      '--container',
      'mkv',
      '--verify',
    ]);
    const cliResult = JSON.parse(cliStdout) as { ok: boolean; verified: boolean; slab_count: number };
    assert.equal(cliResult.ok, true);
    assert.equal(cliResult.verified, true);
    assert.equal(cliResult.slab_count, 1);

    const emittedManifest = JSON.parse(
      await fs.readFile(path.join(cliOutDir, 'sources-manifest.v2.json'), 'utf8')
    ) as { schema_version: number; sources: Array<{ extents: Array<Record<string, unknown>> }> };
    assert.equal(emittedManifest.schema_version, 2);
    assert.equal('uri' in emittedManifest.sources[0].extents[0], false);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

async function run(): Promise<void> {
  await testNegativeContainerProbes();
  await testRemuxAndSlabPipelineWithRealFfmpeg();
  console.log('ALL PHASE-0 VIDEO PIPELINE TESTS PASSED (remux + 4-MiB probe + aes-256-ctr-v2 + 192-MiB+8-KiB slabs + CLI)');
}

run().catch((err) => {
  console.error('VIDEO PIPELINE TEST FAILED:', err);
  process.exit(1);
});
