import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  ENVELOPE_VERSION_V2,
  MAX_LOGICAL_OFFSET,
  SLAB_HEADER_SIZE,
  SLAB_SLOTS_PER_SLAB,
  SLAB_SLOT_SIZE,
  SLAB_TOTAL_SIZE,
  assertValidContractId,
  base64UrlToBytes,
  buildSlabHeader8KiB,
  bytesToBase64Url,
  bytesToHex,
  bytesToUtf8,
  computeCtrSeekParams,
  computeSlabRoot,
  computeSlabSlotHash,
  computeX25519SharedSecretStrict,
  decodeEd25519PublicKey32,
  decodeRawPublicKey32,
  decodeWrappedUserKeyPayload,
  decodeX25519PublicKey32,
  decryptGcmV2Envelope,
  decryptGcmV2Raw,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveGcmV2KeyMaterial,
  deriveMediaCtrV2Material,
  deriveX25519DualWrapMaterial,
  deriveX25519PublicKeyRaw,
  ed25519SignRaw,
  ed25519VerifyRaw,
  encodeWrappedUserKeyPayload,
  encryptGcmV2Envelope,
  encryptGcmV2Raw,
  hexToBytes,
  packBucketPaddedDeflate,
  unpackBucketPaddedDeflate,
  unwrapKeyEnvelopeV2,
  utf8ToBytes,
  validateSlabExtents,
  verifyKeyCheckValue,
  verifySlabHeader8KiB,
  verifySlabSlot1MiB,
  wrapKeyEnvelopeV2,
  xcryptCtrAtOffset,
} from '../src/crypto/teleport-crypto-v2';

const vectorsPath = path.resolve(process.cwd(), 'tests/crypto-vectors.json');
const vectors = JSON.parse(fs.readFileSync(vectorsPath, 'utf8'));

async function testVectorA_Ctr200MiB(): Promise<void> {
  const v = vectors.vector_a_ctr_200mib;
  const key = hexToBytes(v.key_hex);
  const iv = hexToBytes(v.initial_iv_hex);
  const offset = BigInt(v.global_offset);

  const seek = computeCtrSeekParams(iv, offset);
  assert.equal(seek.blockIndex, BigInt(v.expected_block_index));
  assert.equal(seek.intraBlockSkip, v.expected_intra_block_skip);
  assert.equal(bytesToHex(seek.counterBlock), v.expected_counter_block_hex);

  // Verify exact 16-byte keystream block at aligned offset
  const alignedOffset = offset - BigInt(seek.intraBlockSkip);
  const keystreamBlock = await xcryptCtrAtOffset(key, iv, alignedOffset, new Uint8Array(16));
  assert.equal(bytesToHex(keystreamBlock), v.expected_keystream_block_hex);

  // Encrypt & decrypt "TELEPORT1" at offset 200 MiB + 7
  const pt = utf8ToBytes(v.plaintext_utf8);
  assert.equal(bytesToHex(pt), v.plaintext_hex);

  const ct = await xcryptCtrAtOffset(key, iv, offset, pt);
  assert.equal(bytesToHex(ct), v.expected_ciphertext_hex);

  const dec = await xcryptCtrAtOffset(key, iv, offset, ct);
  assert.equal(bytesToUtf8(dec), v.plaintext_utf8);
}

async function testVectorB_CtrV2_5GiB(): Promise<void> {
  const v = vectors.vector_b_ctr_v2_5gib;
  const masterKey = hexToBytes(v.media_master_key_hex);
  const salt = hexToBytes(v.source_salt_hex);
  assert.equal(bytesToBase64Url(salt), v.source_salt_b64u);

  const mat = await deriveMediaCtrV2Material(masterKey, salt);
  assert.equal(bytesToHex(mat.keyCheckValue), v.expected_key_check_value_hex);
  assert.equal(bytesToBase64Url(mat.keyCheckValue), v.expected_key_check_value_b64u);
  assert.equal(bytesToHex(mat.encKey), v.expected_enc_key_hex);
  assert.equal(bytesToHex(mat.nonce8), v.expected_nonce8_hex);
  assert.equal(bytesToHex(mat.streamIv), v.expected_stream_iv_hex);

  assert.equal(await verifyKeyCheckValue(masterKey, salt, mat.keyCheckValue), true);
  const badKcv = mat.keyCheckValue.slice();
  badKcv[0] ^= 0x01;
  assert.equal(await verifyKeyCheckValue(masterKey, salt, badKcv), false);

  // 5 GiB + 13 crosses 32-bit boundary AND 16-byte AES block boundary (13 + 11 = 24)
  const offset = BigInt(v.global_offset);
  assert.ok(offset > 0xffffffffn, '5 GiB offset must exceed uint32 max');
  const seek = computeCtrSeekParams(mat.streamIv, offset);
  assert.equal(seek.blockIndex, BigInt(v.expected_block_index));
  assert.equal(seek.intraBlockSkip, v.expected_intra_block_skip);
  assert.equal(bytesToHex(seek.counterBlock), v.expected_counter_block_hex);

  const pt = utf8ToBytes(v.plaintext_utf8);
  assert.equal(bytesToHex(pt), v.plaintext_hex);

  const ct = await xcryptCtrAtOffset(mat.encKey, mat.streamIv, offset, pt);
  assert.equal(bytesToHex(ct), v.expected_ciphertext_hex);

  const dec = await xcryptCtrAtOffset(mat.encKey, mat.streamIv, offset, ct);
  assert.equal(bytesToUtf8(dec), v.plaintext_utf8);
}

async function testVectorC_SlabHeader8KiB(): Promise<void> {
  const v = vectors.vector_c_slab_header;
  assert.equal(SLAB_HEADER_SIZE, v.header_size);
  assert.equal(SLAB_SLOT_SIZE, v.slot_size);
  assert.equal(SLAB_SLOTS_PER_SLAB, v.slot_count);
  assert.equal(SLAB_TOTAL_SIZE, v.total_slab_size);

  const slabId = hexToBytes(v.slab_id_hex);
  const slot0 = new Uint8Array(SLAB_SLOT_SIZE).fill(v.slot0_fill_byte);
  const slotZero = new Uint8Array(SLAB_SLOT_SIZE).fill(v.slots_1_to_191_fill_byte);

  const slotHashes: Uint8Array[] = new Array(SLAB_SLOTS_PER_SLAB);
  slotHashes[0] = await computeSlabSlotHash(slabId, 0, slot0);
  for (let i = 1; i < SLAB_SLOTS_PER_SLAB; i++) {
    slotHashes[i] = await computeSlabSlotHash(slabId, i, slotZero);
  }

  assert.equal(bytesToHex(slotHashes[0]), v.expected_slot_hash_0_hex);
  assert.equal(bytesToHex(slotHashes[1]), v.expected_slot_hash_1_hex);

  const header = buildSlabHeader8KiB(slabId, slotHashes);
  assert.equal(header.byteLength, SLAB_HEADER_SIZE);

  const slabRoot = await computeSlabRoot(header);
  assert.equal(bytesToHex(slabRoot), v.expected_slab_root_hex);

  // Verify-before-Decrypt header check passes and rejects tampered header
  const verifiedHashes = await verifySlabHeader8KiB(header, v.slab_id_hex, v.expected_slab_root_hex);
  assert.equal(verifiedHashes.length, SLAB_SLOTS_PER_SLAB);
  assert.equal(bytesToHex(verifiedHashes[0]), v.expected_slot_hash_0_hex);

  const tampered = header.slice();
  tampered[8191] ^= 0x01; // Flip bit in reserved area — must break slab_root!
  await assert.rejects(() => verifySlabHeader8KiB(tampered, v.slab_id_hex, v.expected_slab_root_hex), /SLAB_ROOT_MISMATCH/);
}

async function testVectorD_GcmV2KeyCommitting(): Promise<void> {
  const v = vectors.vector_d_gcm_v2;
  const masterKey = hexToBytes(v.master_key_hex);
  const salt = hexToBytes(v.salt_hex);
  const nonce = hexToBytes(v.deterministic_gcm_nonce_hex);

  const mat = await deriveGcmV2KeyMaterial(masterKey, salt, v.aad_utf8);
  assert.equal(bytesToHex(mat.subkey), v.expected_subkey_hex);
  assert.equal(bytesToHex(mat.kcommit), v.expected_kcommit_hex);

  // Deterministic cross-language AES-256-GCM ciphertext + 128-bit tag check
  const rawPt = utf8ToBytes(v.deterministic_raw_plaintext_utf8);
  const rawCt = await encryptGcmV2Raw(mat.subkey, nonce, v.aad_utf8, rawPt);
  assert.equal(bytesToHex(rawCt), v.expected_raw_ciphertext_with_tag_hex);
  const rawDec = await decryptGcmV2Raw(mat.subkey, nonce, v.aad_utf8, rawCt);
  assert.equal(bytesToUtf8(rawDec), v.deterministic_raw_plaintext_utf8);

  // Full 0x02 Envelope roundtrip with 4096-B bucket padding & kcommit check
  const sampleJson = JSON.stringify({ media_id: 'm_603', added_at: 1734220800000 });
  const envB64u = await encryptGcmV2Envelope(sampleJson, masterKey, v.aad_utf8, BUCKET_SIZE_USER_STATE, {
    salt16: salt,
    nonce12: nonce,
  });
  const roundtrip = await decryptGcmV2Envelope(envB64u, masterKey, v.aad_utf8, BUCKET_SIZE_USER_STATE);
  assert.equal(roundtrip, sampleJson);

  // Rollback / AAD mismatch (revision 42 -> 41) must fail kcommit before decrypt
  const rollbackAad = 'v2|watchlist|uh_1:default:m_603|1|41';
  await assert.rejects(
    () => decryptGcmV2Envelope(envB64u, masterKey, rollbackAad, BUCKET_SIZE_USER_STATE),
    /GCM_V2_KCOMMIT_MISMATCH/
  );

  // Strict 0x00 bucket padding check & anti-deflate-bomb guard
  const padded = packBucketPaddedDeflate(utf8ToBytes(sampleJson), BUCKET_SIZE_USER_STATE);
  padded[padded.byteLength - 1] = 0x01;
  assert.throws(
    () => unpackBucketPaddedDeflate(padded, BUCKET_SIZE_USER_STATE, 512 * 1024),
    /GCM_V2_NON_ZERO_PADDING/
  );

  const bombPadded = packBucketPaddedDeflate(new Uint8Array(256 * 1024), BUCKET_SIZE_USER_STATE);
  assert.throws(
    () => unpackBucketPaddedDeflate(bombPadded, BUCKET_SIZE_USER_STATE, 64 * 1024),
    /GCM_V2_INFLATE_LIMIT_EXCEEDED/
  );
}

async function testVectorE_PqPskDualCombinerX25519(): Promise<void> {
  const v = vectors.vector_e_pq_psk_x25519;
  const userPsk = hexToBytes(v.user_psk_hex);
  const ephPriv = hexToBytes(v.eph_priv_hex);
  const devPriv = hexToBytes(v.dev_priv_hex);
  const hkdfSalt = hexToBytes(v.hkdf_salt_hex);
  const gcmNonce = hexToBytes(v.deterministic_gcm_nonce_hex);
  const liveAppKey = hexToBytes(v.sample_live_app_key_hex);

  // Stage 1: user_psk -> device_psk
  const devicePsk = await deriveDevicePsk(userPsk, v.user_hash, v.device_id);
  assert.equal(bytesToHex(devicePsk), v.expected_device_psk_hex);

  // RFC-7748 X25519 public keys (32 raw bytes = 43 Base64URL chars) & shared secret
  const ephPub = deriveX25519PublicKeyRaw(ephPriv);
  const devPub = deriveX25519PublicKeyRaw(devPriv);
  assert.equal(bytesToHex(ephPub), v.expected_eph_pub_hex);
  assert.equal(bytesToBase64Url(ephPub), v.expected_eph_pub_b64u);
  assert.equal(bytesToHex(devPub), v.expected_dev_pub_hex);
  assert.equal(bytesToBase64Url(devPub), v.expected_dev_pub_b64u);

  const shared = computeX25519SharedSecretStrict(ephPriv, devPub);
  assert.equal(bytesToHex(shared), v.expected_x25519_shared_hex);
  const sharedReverse = computeX25519SharedSecretStrict(devPriv, ephPub);
  assert.equal(bytesToHex(sharedReverse), v.expected_x25519_shared_hex);

  // Stage 2: Dual-Combiner HKDF (X25519 || device_psk)
  const wrapMat = await deriveX25519DualWrapMaterial({
    x25519Shared32: shared,
    activePsk32: devicePsk,
    hkdfSalt16: hkdfSalt,
    userHash: v.user_hash,
    deviceId: v.device_id,
    keySlot: v.key_slot,
    ephPubB64u: v.expected_eph_pub_b64u,
    recipientEncPubB64u: v.expected_dev_pub_b64u,
  });
  assert.equal(wrapMat.infoUtf8, v.expected_info_utf8);
  assert.equal(bytesToHex(wrapMat.wrapKey), v.expected_wrap_key_hex);
  assert.equal(bytesToHex(wrapMat.kcommit), v.expected_kcommit_hex);

  // Bit-exact Envelope 0x02 wrap + unwrap
  const envB64u = await wrapKeyEnvelopeV2({
    plaintextKeyBytes: liveAppKey,
    recipientEncPubB64u: v.expected_dev_pub_b64u,
    activePsk32: devicePsk,
    userHash: v.user_hash,
    deviceId: v.device_id,
    keySlot: v.key_slot,
    deterministic: {
      ephPriv32: ephPriv,
      hkdfSalt16: hkdfSalt,
      gcmNonce12: gcmNonce,
    },
  });
  assert.equal(envB64u, v.expected_envelope_v2_b64u);

  const unwrapped = await unwrapKeyEnvelopeV2({
    envelopeB64u: envB64u,
    recipientEncPriv32: devPriv,
    activePsk32: devicePsk,
    userHash: v.user_hash,
    deviceId: v.device_id,
    keySlot: v.key_slot,
  });
  assert.equal(bytesToHex(unwrapped), v.sample_live_app_key_hex);

  // Wrong device_psk must fail kcommit check
  const wrongPsk = devicePsk.slice();
  wrongPsk[31] ^= 0xff;
  await assert.rejects(
    () =>
      unwrapKeyEnvelopeV2({
        envelopeB64u: envB64u,
        recipientEncPriv32: devPriv,
        activePsk32: wrongPsk,
        userHash: v.user_hash,
        deviceId: v.device_id,
        keySlot: v.key_slot,
      }),
    /WRAP_V2_KCOMMIT_MISMATCH/
  );
}

async function testRaw32ByteKeyAndCurveInvariants(): Promise<void> {
  const r = vectors.raw_key_and_curve_invariants;

  // 1. Valid 32-byte raw keys (43 unpadded Base64URL chars)
  for (const validKey of r.valid_raw_keys_b64u as string[]) {
    const raw = decodeRawPublicKey32(validKey);
    assert.equal(raw.byteLength, 32);
  }

  // 2. Reject 44-byte X.509 SPKI DER, padded b64u, standard b64 chars, wrong lengths
  for (const badKey of r.invalid_raw_keys_b64u as string[]) {
    assert.throws(() => decodeRawPublicKey32(badKey), `Expected rejection for invalid key: "${badKey}"`);
  }

  // 3. X25519 Small-Subgroup & non-canonical u-coordinate rejection (RFC 7748)
  const devPriv = hexToBytes(vectors.vector_e_pq_psk_x25519.dev_priv_hex);
  const devPub = deriveX25519PublicKeyRaw(devPriv);
  assert.deepEqual(decodeX25519PublicKey32(bytesToBase64Url(devPub)), devPub);
  const nonCanonX25519 = devPub.slice();
  nonCanonX25519[31] |= 0x80; // flip high bit 255 -> u >= 2^255
  assert.throws(
    () => decodeX25519PublicKey32(bytesToBase64Url(nonCanonX25519)),
    /X25519_NON_CANONICAL_KEY_REJECTED/
  );
  for (const lowOrderHex of r.x25519_low_order_peers_hex as string[]) {
    const lowBytes = hexToBytes(lowOrderHex);
    assert.throws(
      () => decodeX25519PublicKey32(bytesToBase64Url(lowBytes)),
      /X25519_(SMALL_SUBGROUP|NON_CANONICAL_KEY)_REJECTED/
    );
    assert.throws(
      () => computeX25519SharedSecretStrict(devPriv, lowBytes),
      /X25519_SMALL_SUBGROUP_REJECTED/
    );
  }

  // 4. Ed25519 RFC-8032 raw 32-byte key sign/verify + non-canonical S >= L rejection
  const edSeed = hexToBytes(r.ed25519_seed_hex);
  const edPub = deriveEd25519PublicKeyRaw(edSeed);
  assert.equal(bytesToHex(edPub), r.expected_ed25519_pub_hex);
  assert.equal(bytesToBase64Url(edPub), r.expected_ed25519_pub_b64u);

  const msg = utf8ToBytes(r.ed25519_bind_message_utf8);
  const sig = ed25519SignRaw(edSeed, msg);
  assert.equal(bytesToHex(sig), r.expected_ed25519_bind_sig_hex);
  assert.equal(bytesToBase64Url(sig), r.expected_ed25519_bind_sig_b64u);
  assert.equal(ed25519VerifyRaw(r.expected_ed25519_pub_b64u, sig, msg), true);

  // Malleated S + L (non-canonical S >= L) MUST be rejected under strict RFC-8032!
  const L = 0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
  let sScalar = 0n;
  for (let i = 63; i >= 32; i--) {
    sScalar = (sScalar << 8n) | BigInt(sig[i]);
  }
  const sPlusL = sScalar + L;
  const nonCanonicalSig = sig.slice();
  let tmp = sPlusL;
  for (let i = 32; i < 64; i++) {
    nonCanonicalSig[i] = Number(tmp & 0xffn);
    tmp >>= 8n;
  }
  assert.equal(ed25519VerifyRaw(r.expected_ed25519_pub_b64u, nonCanonicalSig, msg), false);

  // 5. All 8 Ed25519 small-order public keys MUST be rejected at registration & verification (§5.1)
  for (const smallHex of r.ed25519_small_order_keys_hex as string[]) {
    const smallB64u = bytesToBase64Url(hexToBytes(smallHex));
    assert.throws(() => decodeEd25519PublicKey32(smallB64u), /ED25519_SMALL_ORDER_KEY_REJECTED/);
    assert.equal(ed25519VerifyRaw(smallB64u, sig, msg), false);
  }

  // 6. Non-canonical Ed25519 public keys with y >= p = 2^255 - 19 MUST be rejected
  for (const nonCanonHex of r.ed25519_non_canonical_keys_hex as string[]) {
    const nonCanonB64u = bytesToBase64Url(hexToBytes(nonCanonHex));
    assert.throws(() => decodeEd25519PublicKey32(nonCanonB64u), /ED25519_NON_CANONICAL_KEY_REJECTED/);
    assert.equal(ed25519VerifyRaw(nonCanonB64u, sig, msg), false);
  }

  // 7. Off-curve Ed25519 public keys (y < p, not on Twisted Edwards25519) MUST be rejected
  for (const offCurveHex of r.ed25519_off_curve_keys_hex as string[]) {
    const offCurveB64u = bytesToBase64Url(hexToBytes(offCurveHex));
    assert.throws(() => decodeEd25519PublicKey32(offCurveB64u), /ED25519_INVALID_CURVE_POINT/);
    assert.equal(ed25519VerifyRaw(offCurveB64u, sig, msg), false);
  }
}

async function testDeepEdgeCases(): Promise<void> {
  const e = vectors.edge_cases;

  // 1. 128-bit CTR wrap-around across block boundary (ffff...ffff -> 0000...0000)
  const w = e.ctr_128bit_wrap;
  const wKey = hexToBytes(w.key_hex);
  const wIv = hexToBytes(w.initial_iv_hex);
  const wOff = BigInt(w.global_offset);
  const wSeek = computeCtrSeekParams(wIv, wOff);
  assert.equal(bytesToHex(wSeek.counterBlock), w.expected_counter_block_hex);
  const wCt = await xcryptCtrAtOffset(wKey, wIv, wOff, utf8ToBytes(w.plaintext_utf8));
  assert.equal(bytesToHex(wCt), w.expected_ciphertext_hex);
  const wDec = await xcryptCtrAtOffset(wKey, wIv, wOff, wCt);
  assert.equal(bytesToUtf8(wDec), w.plaintext_utf8);

  // 2. Non-canonical Base64URL trailing bits rejected (RFC 4648 §3.5)
  for (const badB64u of e.non_canonical_b64u as string[]) {
    assert.throws(() => base64UrlToBytes(badB64u), /Non-canonical Base64URL/);
  }

  // 3. Contract ID injection & wildcard rejection (§0.1, §5.2 device_id != '*')
  for (const badId of e.invalid_contract_ids as string[]) {
    assert.throws(() => assertValidContractId(badId, 'id'));
  }

  // 4. Verify-before-Decrypt 1-MiB slot single-bit tamper + slab flags/reserved non-zero rejection
  const vc = vectors.vector_c_slab_header;
  const slabId = hexToBytes(vc.slab_id_hex);
  const slot0 = new Uint8Array(SLAB_SLOT_SIZE).fill(vc.slot0_fill_byte);
  const slot0Hash = hexToBytes(vc.expected_slot_hash_0_hex);
  await verifySlabSlot1MiB(slabId, 0, slot0, slot0Hash);
  slot0[SLAB_SLOT_SIZE - 1] ^= 0x01;
  await assert.rejects(() => verifySlabSlot1MiB(slabId, 0, slot0, slot0Hash), /SLAB_SLOT_HASH_MISMATCH/);

  const zeroHashes = Array.from({ length: SLAB_SLOTS_PER_SLAB }, () => new Uint8Array(32));
  const badFlagsHeader = buildSlabHeader8KiB(slabId, zeroHashes);
  badFlagsHeader[31] = 0x01;
  const badFlagsRoot = bytesToHex(await computeSlabRoot(badFlagsHeader));
  await assert.rejects(() => verifySlabHeader8KiB(badFlagsHeader, vc.slab_id_hex, badFlagsRoot), /SLAB_FLAGS_NON_ZERO/);

  const badResHeader = buildSlabHeader8KiB(slabId, zeroHashes);
  badResHeader[6176] = 0x01;
  const badResRoot = bytesToHex(await computeSlabRoot(badResHeader));
  await assert.rejects(() => verifySlabHeader8KiB(badResHeader, vc.slab_id_hex, badResRoot), /SLAB_RESERVED_NON_ZERO/);

  // 5. GCM v2 1024-B catalog bucket, Int.MAX_VALUE deflateLen overflow guard & truncated deflate rejection
  const catMaster = hexToBytes(vectors.vector_d_gcm_v2.master_key_hex);
  const catAad = 'v2|media_catalog|m_603|1|7';
  const catEnv = await encryptGcmV2Envelope('{"t":"Matrix"}', catMaster, catAad, BUCKET_SIZE_CATALOG);
  assert.equal(await decryptGcmV2Envelope(catEnv, catMaster, catAad, BUCKET_SIZE_CATALOG), '{"t":"Matrix"}');

  const maxLenBucket = new Uint8Array(BUCKET_SIZE_CATALOG);
  new DataView(maxLenBucket.buffer).setUint32(0, 0x7fffffff, false);
  assert.throws(() => unpackBucketPaddedDeflate(maxLenBucket, BUCKET_SIZE_CATALOG, 64 * 1024), /GCM_V2_DEFLATE_LEN_OUT_OF_BOUNDS/);

  const truncBucket = packBucketPaddedDeflate(utf8ToBytes('teleport truncated deflate stream test'), BUCKET_SIZE_CATALOG);
  const origDefLen = new DataView(truncBucket.buffer).getUint32(0, false);
  new DataView(truncBucket.buffer).setUint32(0, Math.max(1, origDefLen - 4), false);
  for (let i = 4 + Math.max(1, origDefLen - 4); i < truncBucket.byteLength; i++) truncBucket[i] = 0;
  assert.throws(() => unpackBucketPaddedDeflate(truncBucket, BUCKET_SIZE_CATALOG, 64 * 1024));

  // 6. Wrapped user-key binary payload format (§5.2 #4: Leaf 65 B vs Primary 97 B)
  const uk = new Uint8Array(32).fill(0x11);
  const dp = new Uint8Array(32).fill(0x22);
  const up = new Uint8Array(32).fill(0x33);
  const leafBytes = encodeWrappedUserKeyPayload({ kind: 'leaf', userPrivateKey32: uk, devicePsk32: dp });
  assert.equal(leafBytes.byteLength, 65);
  assert.equal(leafBytes[0], 0x01);
  const leafDec = decodeWrappedUserKeyPayload(leafBytes);
  assert.equal(leafDec.kind, 'leaf');
  assert.equal(leafDec.userPsk32, undefined);
  assert.throws(
    () => encodeWrappedUserKeyPayload({ kind: 'leaf', userPrivateKey32: uk, devicePsk32: dp, userPsk32: up }),
    /LEAF_MUST_NOT_RECEIVE_USER_PSK/
  );

  const primBytes = encodeWrappedUserKeyPayload({ kind: 'primary', userPrivateKey32: uk, devicePsk32: dp, userPsk32: up });
  assert.equal(primBytes.byteLength, 97);
  assert.equal(primBytes[0], 0x02);
  const primDec = decodeWrappedUserKeyPayload(primBytes);
  assert.equal(primDec.kind, 'primary');
  assert.equal(bytesToHex(primDec.userPsk32!), bytesToHex(up));
  assert.throws(() => decodeWrappedUserKeyPayload(new Uint8Array(65)), /WRAPPED_USER_KEY_PAYLOAD_INVALID/);

  // 7. Pre-crypto GCM v2 bucket alignment guard & strict fatal UTF-8 rejection
  const unalignedRaw = new Uint8Array(1 + 16 + 12 + 16 + 100 + 16);
  unalignedRaw[0] = ENVELOPE_VERSION_V2;
  await assert.rejects(
    () => decryptGcmV2Envelope(bytesToBase64Url(unalignedRaw), catMaster, catAad, BUCKET_SIZE_CATALOG),
    /GCM_V2_ENVELOPE_UNALIGNED/
  );

  const badUtf8Salt = hexToBytes(vectors.vector_d_gcm_v2.salt_hex);
  const badUtf8Nonce = hexToBytes(vectors.vector_d_gcm_v2.deterministic_gcm_nonce_hex);
  const badUtf8Mat = await deriveGcmV2KeyMaterial(catMaster, badUtf8Salt, catAad);
  const badUtf8Padded = packBucketPaddedDeflate(new Uint8Array([0xff, 0xfe, 0x80]), BUCKET_SIZE_CATALOG);
  const badUtf8Ct = await encryptGcmV2Raw(badUtf8Mat.subkey, badUtf8Nonce, catAad, badUtf8Padded);
  const badUtf8Env = new Uint8Array(45 + badUtf8Ct.byteLength);
  badUtf8Env[0] = ENVELOPE_VERSION_V2;
  badUtf8Env.set(badUtf8Salt, 1);
  badUtf8Env.set(badUtf8Nonce, 17);
  badUtf8Env.set(badUtf8Mat.kcommit, 29);
  badUtf8Env.set(badUtf8Ct, 45);
  await assert.rejects(
    () => decryptGcmV2Envelope(bytesToBase64Url(badUtf8Env), catMaster, catAad, BUCKET_SIZE_CATALOG),
    /GCM_V2_INVALID_UTF8/
  );

  // 8. 64-bit signed offset cap (matches Kotlin Long.MAX_VALUE) & §2.2 validateSlabExtents anti-truncation
  assert.throws(() => computeCtrSeekParams(wIv, MAX_LOGICAL_OFFSET + 1n));
  const sId1 = vc.slab_id_hex as string;
  const sRoot1 = vc.expected_slab_root_hex as string;
  const sId2 = 'a91f4028cc1000229988776655443322';
  const sRoot2 = '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4';
  const sId3 = '3e119f00112233445566778899aabbcc';
  const sRoot3 = '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae';
  const validExtents = [
    { slabId: sId1, slabRootHex: sRoot1, slotStart: 0, slotCount: 192 },
    { slabId: sId2, slabRootHex: sRoot2, slotStart: 0, slotCount: 192 },
    { slabId: sId3, slabRootHex: sRoot3, slotStart: 0, slotCount: 66 },
  ];
  assert.equal(validateSlabExtents(validExtents, 471230412n), 450n);
  assert.throws(() => validateSlabExtents([], 1024n), /SLAB_EXTENTS_EMPTY/);
  assert.throws(
    () => validateSlabExtents([{ slabId: sId1, slabRootHex: sRoot1, slotStart: 190, slotCount: 3 }], 3n * 1048576n),
    /SLAB_EXTENT_SLOT_BOUNDS_INVALID/
  );
  assert.throws(
    () =>
      validateSlabExtents(
        [
          { slabId: sId1, slabRootHex: sRoot1, slotStart: 0, slotCount: 2 },
          { slabId: sId1, slabRootHex: sRoot1, slotStart: 1, slotCount: 2 },
        ],
        4n * 1048576n
      ),
    /SLAB_EXTENT_SLOT_OVERLAP/
  );
  assert.throws(
    () =>
      validateSlabExtents(
        [
          { slabId: sId1, slabRootHex: sRoot1, slotStart: 0, slotCount: 1 },
          { slabId: sId1, slabRootHex: sRoot2, slotStart: 1, slotCount: 1 },
        ],
        2n * 1048576n
      ),
    /SLAB_EXTENT_ROOT_CONFLICT/
  );
  assert.throws(
    () => validateSlabExtents(validExtents, 450n * 1048576n + 1n),
    /SLAB_EXTENTS_TRUNCATED/
  );
  assert.throws(
    () => validateSlabExtents(validExtents, 449n * 1048576n),
    /SLAB_EXTENTS_OVERALLOCATED/
  );

  // 9. Post-EOF trailing deflate garbage rejection (RFC 1951 smuggling guard)
  const cleanBucket = packBucketPaddedDeflate(utf8ToBytes('{"clean":true}'), BUCKET_SIZE_CATALOG);
  const cleanDefLen = new DataView(cleanBucket.buffer).getUint32(0, false);
  const smuggleBucket = cleanBucket.slice();
  new DataView(smuggleBucket.buffer).setUint32(0, cleanDefLen + 4, false);
  smuggleBucket.set([0xde, 0xad, 0xbe, 0xef], 4 + cleanDefLen);
  assert.throws(
    () => unpackBucketPaddedDeflate(smuggleBucket, BUCKET_SIZE_CATALOG, 64 * 1024),
    /GCM_V2_TRAILING_DEFLATE_BYTES/
  );

  // 10. CTR streaming-split parity across 16-byte block boundary at 5 GiB + empty-input validation
  const vb = vectors.vector_b_ctr_v2_5gib;
  const vbMat = await deriveMediaCtrV2Material(hexToBytes(vb.media_master_key_hex), hexToBytes(vb.source_salt_hex));
  const vbPt = utf8ToBytes(vb.plaintext_utf8);
  const vbOff = BigInt(vb.global_offset);
  const part1 = await xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, vbOff, vbPt.subarray(0, 3));
  const part2 = await xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, vbOff + 3n, vbPt.subarray(3));
  assert.equal(bytesToHex(new Uint8Array([...part1, ...part2])), vb.expected_ciphertext_hex);
  await assert.rejects(() => xcryptCtrAtOffset(vbMat.encKey, vbMat.streamIv, -1n, new Uint8Array(0)));
  await assert.rejects(() => xcryptCtrAtOffset(vbMat.encKey, new Uint8Array(12), 0n, new Uint8Array(0)));

  // 11. Ed25519 Taming-the-Many-EdDSAs: exact S == L, non-canonical R (y >= p), and small-order R
  const r = vectors.raw_key_and_curve_invariants;
  const edPubB64u = r.expected_ed25519_pub_b64u as string;
  const validSig = hexToBytes(r.expected_ed25519_bind_sig_hex);
  const edMsg = utf8ToBytes(r.ed25519_bind_message_utf8);
  const sigExactL = validSig.slice();
  sigExactL.set(hexToBytes('edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010'), 32);
  assert.equal(ed25519VerifyRaw(edPubB64u, sigExactL, edMsg), false);
  const sigNonCanonR = validSig.slice();
  sigNonCanonR.set(hexToBytes('edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'), 0);
  assert.equal(ed25519VerifyRaw(edPubB64u, sigNonCanonR, edMsg), false);
  const sigSmallOrderR = validSig.slice();
  sigSmallOrderR.set(hexToBytes('0100000000000000000000000000000000000000000000000000000000000000'), 0);
  assert.equal(ed25519VerifyRaw(edPubB64u, sigSmallOrderR, edMsg), false);

  // 12. Envelope 0x02 tamper matrix (nonce/ct/tag bitflip, keySlot swap, expectedPlaintextLength, low-order ephPub)
  const ve = vectors.vector_e_pq_psk_x25519;
  const veDevPriv = hexToBytes(ve.dev_priv_hex);
  const veDevPsk = hexToBytes(ve.expected_device_psk_hex);
  const veEnvBytes = base64UrlToBytes(ve.expected_envelope_v2_b64u);

  // Valid expectedPlaintextLength = 32 succeeds; 65 fails BEFORE X25519/HKDF/GCM
  const unwrapped32 = await unwrapKeyEnvelopeV2({
    envelopeB64u: ve.expected_envelope_v2_b64u,
    recipientEncPriv32: veDevPriv,
    activePsk32: veDevPsk,
    userHash: ve.user_hash,
    deviceId: ve.device_id,
    keySlot: ve.key_slot,
    expectedPlaintextLength: 32,
  });
  assert.equal(unwrapped32.byteLength, 32);
  await assert.rejects(
    () =>
      unwrapKeyEnvelopeV2({
        envelopeB64u: ve.expected_envelope_v2_b64u,
        recipientEncPriv32: veDevPriv,
        activePsk32: veDevPsk,
        userHash: ve.user_hash,
        deviceId: ve.device_id,
        keySlot: ve.key_slot,
        expectedPlaintextLength: 65,
      }),
    /WRAP_V2_PAYLOAD_LENGTH_MISMATCH/
  );

  // Nonce bitflip (offset 49), Ciphertext bitflip (offset 77), GCM tag bitflip (last byte) -> AES-GCM auth failure
  for (const flipOffset of [49, 77, veEnvBytes.byteLength - 1]) {
    const mutated = veEnvBytes.slice();
    mutated[flipOffset] ^= 0x01;
    await assert.rejects(() =>
      unwrapKeyEnvelopeV2({
        envelopeB64u: bytesToBase64Url(mutated),
        recipientEncPriv32: veDevPriv,
        activePsk32: veDevPsk,
        userHash: ve.user_hash,
        deviceId: ve.device_id,
        keySlot: ve.key_slot,
      })
    );
  }

  // Low-order ephPub injected directly into envelope[1..33] -> X25519_SMALL_SUBGROUP_REJECTED
  const lowOrderEnv = veEnvBytes.slice();
  lowOrderEnv.set(new Uint8Array(32), 1);
  await assert.rejects(
    () =>
      unwrapKeyEnvelopeV2({
        envelopeB64u: bytesToBase64Url(lowOrderEnv),
        recipientEncPriv32: veDevPriv,
        activePsk32: veDevPsk,
        userHash: ve.user_hash,
        deviceId: ve.device_id,
        keySlot: ve.key_slot,
      }),
    /X25519_SMALL_SUBGROUP_REJECTED/
  );

  // keySlot swap ("1" -> "2") -> WRAP_V2_KCOMMIT_MISMATCH
  await assert.rejects(
    () =>
      unwrapKeyEnvelopeV2({
        envelopeB64u: ve.expected_envelope_v2_b64u,
        recipientEncPriv32: veDevPriv,
        activePsk32: veDevPsk,
        userHash: ve.user_hash,
        deviceId: ve.device_id,
        keySlot: '2',
      }),
    /WRAP_V2_KCOMMIT_MISMATCH/
  );

  // 13. unpackBucketPaddedDeflate NaN/zero/negative guards & strict lowercase slab hex rejection
  assert.throws(() => unpackBucketPaddedDeflate(cleanBucket, 0, 64 * 1024));
  assert.throws(() => unpackBucketPaddedDeflate(cleanBucket, -BUCKET_SIZE_CATALOG, 64 * 1024));
  assert.throws(() => unpackBucketPaddedDeflate(cleanBucket, BUCKET_SIZE_CATALOG, Number.NaN));
  assert.throws(() => unpackBucketPaddedDeflate(cleanBucket, BUCKET_SIZE_CATALOG, 0));
  const validHeader = buildSlabHeader8KiB(slabId, zeroHashes);
  const validRootLower = bytesToHex(await computeSlabRoot(validHeader));
  await assert.rejects(
    () => verifySlabHeader8KiB(validHeader, vc.slab_id_hex, validRootLower.toUpperCase()),
    /SLAB_ROOT_MISMATCH/
  );
  await assert.rejects(
    () => verifySlabHeader8KiB(validHeader, `0x${vc.slab_id_hex}`, validRootLower),
    /SLAB_ID_MISMATCH/
  );

  // 14. Corrupt deflate normalization, exact maxInflateBytes boundary, short GCM ct & CTR end-offset overflow
  const corruptBucket = new Uint8Array(BUCKET_SIZE_CATALOG);
  new DataView(corruptBucket.buffer).setUint32(0, 4, false);
  corruptBucket.set([0xff, 0xff, 0xff, 0xff], 4);
  assert.throws(() => unpackBucketPaddedDeflate(corruptBucket, BUCKET_SIZE_CATALOG, 64 * 1024), /GCM_V2_DEFLATE_CORRUPT/);

  const exactPayload = new Uint8Array(256).fill(0x41);
  const exactBucket = packBucketPaddedDeflate(exactPayload, BUCKET_SIZE_CATALOG);
  assert.equal(unpackBucketPaddedDeflate(exactBucket, BUCKET_SIZE_CATALOG, 256).byteLength, 256);
  assert.throws(() => unpackBucketPaddedDeflate(exactBucket, BUCKET_SIZE_CATALOG, 255), /GCM_V2_INFLATE_LIMIT_EXCEEDED:255/);

  await assert.rejects(
    () => decryptGcmV2Raw(catMaster, badUtf8Nonce, catAad, new Uint8Array(15)),
    /GCM_V2_CIPHERTEXT_TOO_SHORT/
  );
  await assert.rejects(() => xcryptCtrAtOffset(wKey, wIv, MAX_LOGICAL_OFFSET, new Uint8Array([0x01])));

  // 15. Strict hexToBytes (no double 0x0X, no NUL trim, no fullwidth Unicode digits) & trailing-LF slab_id
  await assert.rejects(
    () => verifySlabHeader8KiB(validHeader, `${vc.slab_id_hex}\n`, validRootLower),
    /SLAB_ID_MISMATCH/
  );
  assert.throws(() => hexToBytes('\uFF10\uFF10'));
  assert.throws(() => hexToBytes('0x0Xabcd'));
  assert.throws(() => hexToBytes('\u0000abcd\u0000'));

  // 16. Non-canonical X25519 recipient key rejected in wrapKeyEnvelopeV2 & pre-crypto param guards
  const badRecipPub = hexToBytes(ve.expected_dev_pub_hex);
  badRecipPub[31] |= 0x80;
  await assert.rejects(
    () =>
      wrapKeyEnvelopeV2({
        plaintextKeyBytes: new Uint8Array(32).fill(0x55),
        recipientEncPubB64u: bytesToBase64Url(badRecipPub),
        activePsk32: veDevPsk,
        userHash: ve.user_hash,
        deviceId: ve.device_id,
        keySlot: '1',
      }),
    /X25519_NON_CANONICAL_KEY_REJECTED/
  );
  await assert.rejects(() => decryptGcmV2Envelope('invalid', catMaster, catAad, BUCKET_SIZE_CATALOG, 0));
  await assert.rejects(() =>
    unwrapKeyEnvelopeV2({
      envelopeB64u: 'invalid',
      recipientEncPriv32: hexToBytes(ve.dev_priv_hex),
      activePsk32: veDevPsk,
      userHash: ve.user_hash,
      deviceId: ve.device_id,
      keySlot: '1',
      expectedPlaintextLength: 0,
    })
  );
}

async function main(): Promise<void> {
  await testVectorA_Ctr200MiB();
  await testVectorB_CtrV2_5GiB();
  await testVectorC_SlabHeader8KiB();
  await testVectorD_GcmV2KeyCommitting();
  await testVectorE_PqPskDualCombinerX25519();
  await testRaw32ByteKeyAndCurveInvariants();
  await testDeepEdgeCases();
  console.log('PASS: TelePort V1.4-Final JS/WebCrypto Golden Test Vectors A-E, 32-Byte Raw Keys & Deep Edge Cases');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
