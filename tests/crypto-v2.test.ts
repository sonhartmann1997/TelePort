import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  CROCKFORD_BASE32_ALPHABET,
  ENVELOPE_VERSION_V2,
  ESCROW_ENVELOPE_BYTES_V1,
  KeyringMap,
  MAX_LOGICAL_OFFSET,
  SLAB_HEADER_SIZE,
  SLAB_SLOTS_PER_SLAB,
  SLAB_SLOT_SIZE,
  SLAB_TOTAL_SIZE,
  VISUAL_SAS_SYMBOLS_32,
  WELCOME_PBKDF2_ITERATIONS,
  assertValidContractId,
  base64UrlToBytes,
  buildSlabHeader8KiB,
  buildWelcomeEnvelopeAadV1,
  bytesToBase64Url,
  bytesToHex,
  bytesToUtf8,
  combineRecoverySecret2of2,
  computeCtrSeekParams,
  computeSlabRoot,
  computeSlabSlotHash,
  computeX25519SharedSecretStrict,
  decodeEd25519PublicKey32,
  decodeRawPublicKey32,
  decodeVipInviteCode16ToBytes,
  decodeWrappedUserKeyPayload,
  decodeX25519PublicKey32,
  decryptGcmV2Envelope,
  decryptGcmV2Raw,
  deriveClubCardKeysV1,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveGcmV2KeyMaterial,
  deriveMediaCtrV2Material,
  deriveR2SnapshotPaths,
  deriveRecoveryPinAuthTokenV1,
  deriveVisualSas3,
  deriveWelcomeEnvelopeKeys,
  deriveX25519DualWrapMaterial,
  deriveX25519PublicKeyRaw,
  ed25519SignRaw,
  ed25519VerifyRaw,
  encodeVipInviteCode16FromBytes,
  encodeWrappedUserKeyPayload,
  encryptGcmV2Envelope,
  encryptGcmV2Raw,
  formatVipInviteCode16,
  generateAdminEscrowX25519KeyPair,
  generateClubCardPayloadV1,
  generateVipInviteCode16,
  hexToBytes,
  normalizePublicHttpsOriginUrl,
  normalizeVipInviteCode16,
  openClubCardEnvelopeV1,
  openRecoveryVaultV1,
  openUserKeyEscrowV1,
  openWelcomeEnvelopeV1,
  packBucketPaddedDeflate,
  parseClubCardPayloadV1,
  sealClubCardEnvelopeV1,
  sealRecoveryVaultV1,
  sealUserKeyEscrowV1,
  sealWelcomeEnvelopeV1,
  sha256,
  signR2SnapshotManifest,
  splitRecoverySecret2of2,
  unpackBucketPaddedDeflate,
  unwrapKeyEnvelopeV2,
  utf8ToBytes,
  validateSlabExtents,
  verifyKeyCheckValue,
  verifyDeviceEncKeyBindSigAny,
  verifyR2SnapshotManifest,
  verifySlabHeader8KiB,
  verifySlabSlot1MiB,
  wrapKeyEnvelopeV2,
  xcryptCtrAtOffset,
  type R2SnapshotManifestUnsigned,
  type WelcomeEnvelopePayloadV1,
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

/**
 * Exported Cross-Language Golden Test Vectors (F-J) for Kotlin K5 parity checks.
 * Matches docs/CONTRACT.md §8.9 bit-for-bit.
 */
export const K1_CROSS_LANGUAGE_VECTORS = {
  contract_section: '8.9',
  pbkdf2_iterations: WELCOME_PBKDF2_ITERATIONS,
  vector_f_vip_welcome: {
    code_bytes_hex: '0123456789abcdef0123',
    code_formatted: '04HM-ASW9-NF6Y-Y093',
    code_normalized: '04HMASW9NF6YY093',
    invite_id: 'inv_k1_vector_01',
    expected_enc_key_hex: 'e2b475fdf1d61edf6e65adf77024256b6c4b670285c77ae0e7c50f2866ffa27e',
    expected_claim_token_hex: '47606e5ff20ab3053861488d9f87e11f1d7d3c761e4374a2c15674e56c412959',
    expected_claim_token_hash_hex: 'e69aa2502f2628f52d75d5ad7ecf9ddc7cb0e731989aef3b079cc9fd7aea698c',
    expected_claim_token_hash_b64u: '5pqiUC8mKPUtddWtfs-d3Hyw5zGYmu87B5zJ_XrqaYw',
    expected_trusted_aad_utf8: 'TP_WELCOME_AAD_V1:inv_k1_vector_01:trusted:vip',
    expected_leaf_aad_utf8: 'TP_WELCOME_AAD_V1:inv_k1_vector_01:leaf:vip',
  },
  vector_g_visual_sas3: {
    symbol_count: 32,
    string_input: 'TELEPORT_SAS_K1_TEST',
    string_digest_hex: '4ce56dc53a73aa6f8c49036642b7643d379b6e99452c844bb107c1e2cb3e0f48',
    string_indices: [9, 19, 18] as const,
    string_display: '⭐ Stern · 🚀 Rakete · 🚂 Zug',
    bytes_input_hex: '000102030405060708090a0b0c0d0e0f',
    bytes_digest_hex: 'be45cb2605bf36bebde684841a28f0fd43c69850a3dce5fedba69928ee3a8991',
    bytes_indices: [23, 25, 2] as const,
    bytes_display: '🎁 Geschenk · 🌻 Blume · 🌲 Baum',
  },
  vector_h_recovery_2of2: {
    secret_hex: '606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f',
    part_a_hex: 'a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf',
    part_b_hex: 'c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0',
    part_a_b64u: 'oKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr8',
    part_b_b64u: 'wMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMA',
    pin4: '2468',
    user_hash: 'uh_test_01',
    vault_id: 'vault_01',
    expected_pin_token_hex: 'b73a422a16c560e09b8954a74d5b787eb7ea51e36d7e19d06db2afc6acc52b78',
    expected_pin_token_hash_b64u: 'RX5Z4wZxjY40FEULYhgM4pbUu8E1l7rNNMCon_nwAyk',
    expected_vault_aad_utf8: 'TP_RECOVERY_VAULT_AAD_V1:uh_test_01:1',
  },
  vector_i_admin_escrow_x25519: {
    user_hash: 'uh_test_01',
    key_version: 1,
    user_key_hex: '404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f',
    user_key_b64u: 'QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8',
    eph_priv_hex: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a',
    admin_escrow_priv_hex: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb',
    admin_escrow_pub_b64u: '3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08',
    hkdf_salt_hex: 'a0a1a2a3a4a5a6a7a8a9aaabacadaeaf',
    gcm_nonce_hex: 'b0b1b2b3b4b5b6b7b8b9babb',
    expected_info_utf8:
      'TP_ESCROW_V1|uh_test_01|1|hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo|3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08',
    expected_envelope_b64u:
      'AoUg8AmJMKdUdIt93LQ-91oNvzoNJjga9OukqY6qm05qoKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7vR-Q5p3KeVphlB1VuBWYF2fXk4aPUQnWh2FY0EaE83AGIDPTpXrkwpUVxAOr1l3syoLKnRzfxSD7pDB3wM7t8',
  },
  vector_j_club_card: {
    card256_id: 'cc_k1_vector_01',
    card256_secret_hex: '808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f',
    card256_secret_b64u: 'gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp8',
    card256_payload: 'TPCARD1:cc_k1_vector_01.gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp8',
    card256_qr_url:
      'https://teleport.example.com/app#card=TPCARD1:cc_k1_vector_01.gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp8',
    card256_enc_key_hex: 'deba6f28ea85b141cb46f2a7265e1ea723cc52983a929d70dc03b893cc69ee5b',
    card256_claim_token_hex: '84214f7efaa91c361b05aad0a9291b7cac05b8c45edc28f0ca5ea8257d214396',
    card256_claim_token_hash_b64u: 'D1djr3I02bMejc1G3AHRveRMesn2kh0-LwdP4WWukZk',
    card16_id: 'cc_k1_vector_02',
    card16_code_formatted: '04HM-ASW9-NF6Y-Y093',
    card16_payload: 'TPCARD1:cc_k1_vector_02.04HM-ASW9-NF6Y-Y093',
    card16_enc_key_hex: 'f8d5e34fda0ae674bd953ff4a9f4beb4dc20cc2edd806e3556c041ef65839d13',
    card16_claim_token_hash_b64u: 'giO5Zd0LShw6aQZxlEVGNtHwKGapMPyR82XnjSIoUrk',
  },
} as const;

async function testK1_VipCodeAndWelcomeEnvelope(): Promise<void> {
  const vf = K1_CROSS_LANGUAGE_VECTORS.vector_f_vip_welcome;

  // 1. Deterministic Crockford Base32 encoding/decoding (80 bits -> 16 chars)
  assert.equal(CROCKFORD_BASE32_ALPHABET.length, 32);
  assert.equal(/[ILOU]/.test(CROCKFORD_BASE32_ALPHABET), false);
  const encoded = encodeVipInviteCode16FromBytes(hexToBytes(vf.code_bytes_hex));
  assert.equal(encoded, vf.code_formatted);
  assert.equal(normalizeVipInviteCode16(encoded), vf.code_normalized);
  assert.equal(bytesToHex(decodeVipInviteCode16ToBytes(encoded)), vf.code_bytes_hex);

  // 2. Random generation format & roundtrip (no I, L, O, U)
  for (let i = 0; i < 8; i++) {
    const gen = generateVipInviteCode16();
    assert.match(gen, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const raw10 = decodeVipInviteCode16ToBytes(gen);
    assert.equal(raw10.byteLength, 10);
    assert.equal(encodeVipInviteCode16FromBytes(raw10), gen);
  }

  // 3. Human typo normalization (lowercase, spaces, dashes, O/o -> 0, I/i/L/l -> 1)
  assert.equal(normalizeVipInviteCode16('  o4hm - asw9 \t nf6y – yo93  '), vf.code_normalized);
  assert.equal(normalizeVipInviteCode16('oOiIlL 2345-6789 ab'), '00111123456789AB');
  assert.equal(formatVipInviteCode16('oill-2345-6789-abcd'), '0111-2345-6789-ABCD');
  // Reject U, wrong lengths, invalid chars
  assert.throws(() => normalizeVipInviteCode16('04HM-ASW9-NF6Y-U093'), /VIP_CODE_INVALID_CHARS/);
  assert.throws(() => normalizeVipInviteCode16('04HM-ASW9-NF6Y-093'), /VIP_CODE_INVALID_LENGTH/);
  assert.throws(() => normalizeVipInviteCode16('04HM-ASW9-NF6Y-Y0931'), /VIP_CODE_INVALID_LENGTH/);
  assert.throws(() => normalizeVipInviteCode16('04HM-ASW9-NF6Y-!093'), /VIP_CODE_INVALID_CHARS/);

  // 4. HKDF Domain Separation Golden Vector F (310,000 PBKDF2 iterations)
  const keys = await deriveWelcomeEnvelopeKeys('  o4hm asw9 nf6y yo93 ', vf.invite_id);
  assert.equal(bytesToHex(keys.encKey), vf.expected_enc_key_hex);
  assert.equal(bytesToHex(keys.claimToken), vf.expected_claim_token_hex);
  assert.equal(bytesToHex(keys.claimTokenHash), vf.expected_claim_token_hash_hex);
  assert.equal(keys.claimTokenHashB64u, vf.expected_claim_token_hash_b64u);
  assert.notEqual(bytesToHex(keys.encKey), bytesToHex(keys.claimToken));
  assert.equal(bytesToHex(await sha256(keys.claimToken)), vf.expected_claim_token_hash_hex);

  // Different inviteId derives completely unrelated encKey and claimTokenHash
  const otherInviteKeys = await deriveWelcomeEnvelopeKeys(vf.code_formatted, 'inv_k1_vector_02');
  assert.notEqual(bytesToHex(otherInviteKeys.encKey), vf.expected_enc_key_hex);
  assert.notEqual(otherInviteKeys.claimTokenHashB64u, vf.expected_claim_token_hash_b64u);

  // 5. Welcome-Envelope V1 Roundtrips: trusted (with user_psk) & leaf (without user_psk)
  const adminEdPubB64u = vectors.raw_key_and_curve_invariants.expected_ed25519_pub_b64u as string;
  const adminEscrowPubB64u = K1_CROSS_LANGUAGE_VECTORS.vector_i_admin_escrow_x25519.admin_escrow_pub_b64u;
  const appKeyV1B64u = bytesToBase64Url(hexToBytes('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'));
  const appKeyV2B64u = bytesToBase64Url(hexToBytes('202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f'));
  const userKeyB64u = K1_CROSS_LANGUAGE_VECTORS.vector_i_admin_escrow_x25519.user_key_b64u;
  const userPskB64u = bytesToBase64Url(hexToBytes(vectors.vector_e_pq_psk_x25519.user_psk_hex));

  const trustedPayload: WelcomeEnvelopePayloadV1 = {
    schema: 1,
    role: 'vip',
    device_tier: 'trusted',
    app_keys: { '1': appKeyV1B64u, '2': appKeyV2B64u },
    active_app_key_version: 2,
    user_key_b64u: userKeyB64u,
    user_psk_b64u: userPskB64u,
    admin_ed25519_pubkey: adminEdPubB64u,
    admin_escrow_x25519_pubkey: adminEscrowPubB64u,
    label_hint: 'Handy VIP',
  };
  const sealedTrusted = await sealWelcomeEnvelopeV1({
    code16: vf.code_formatted,
    inviteId: vf.invite_id,
    payload: trustedPayload,
  });
  assert.equal(sealedTrusted.aadUtf8, vf.expected_trusted_aad_utf8);
  assert.equal(sealedTrusted.claimTokenHashB64u, vf.expected_claim_token_hash_b64u);
  // Check 1024-B bucket alignment (1 + 16 + 12 + 16 + 1024*k + 16)
  const trustedRawBytes = base64UrlToBytes(sealedTrusted.envelopeB64u);
  assert.equal(trustedRawBytes[0], ENVELOPE_VERSION_V2);
  assert.equal((trustedRawBytes.byteLength - 61) % BUCKET_SIZE_CATALOG, 0);

  // Open with typo-ridden lowercase input
  const openedTrusted = await openWelcomeEnvelopeV1({
    envelopeB64u: sealedTrusted.envelopeB64u,
    code16: 'o4hm asw9-nf6y yo93',
    inviteId: vf.invite_id,
    expectedDeviceTier: 'trusted',
  });
  assert.deepEqual(openedTrusted, trustedPayload);

  // Leaf roundtrip (strictly WITHOUT user_psk)
  const leafPayload: WelcomeEnvelopePayloadV1 = {
    schema: 1,
    role: 'vip',
    device_tier: 'leaf',
    app_keys: { '1': appKeyV1B64u, '2': appKeyV2B64u },
    active_app_key_version: 2,
    user_key_b64u: userKeyB64u,
    admin_ed25519_pubkey: adminEdPubB64u,
    label_hint: 'Wohnzimmer Fire TV',
  };
  const sealedLeaf = await sealWelcomeEnvelopeV1({
    code16: vf.code_formatted,
    inviteId: vf.invite_id,
    payload: leafPayload,
  });
  assert.equal(sealedLeaf.aadUtf8, vf.expected_leaf_aad_utf8);
  const openedLeaf = await openWelcomeEnvelopeV1({
    envelopeB64u: sealedLeaf.envelopeB64u,
    code16: vf.code_formatted,
    inviteId: vf.invite_id,
    expectedDeviceTier: 'leaf',
  });
  assert.deepEqual(openedLeaf, leafPayload);
  assert.equal(openedLeaf.user_psk_b64u, undefined);

  // Security guards: Leaf with user_psk rejected; Trusted without user_psk rejected; wrong AAD/tier/inviteId rejected
  await assert.rejects(
    () =>
      sealWelcomeEnvelopeV1({
        code16: vf.code_formatted,
        inviteId: vf.invite_id,
        payload: { ...leafPayload, user_psk_b64u: userPskB64u },
      }),
    /WELCOME_LEAF_MUST_NOT_CONTAIN_USER_PSK/
  );
  await assert.rejects(
    () =>
      sealWelcomeEnvelopeV1({
        code16: vf.code_formatted,
        inviteId: vf.invite_id,
        payload: { ...trustedPayload, user_psk_b64u: undefined },
      }),
    /WELCOME_TRUSTED_REQUIRES_USER_PSK/
  );
  // Wrong AAD (tier downgrade trusted -> leaf) MUST fail kcommit before decrypt
  await assert.rejects(
    () =>
      openWelcomeEnvelopeV1({
        envelopeB64u: sealedTrusted.envelopeB64u,
        code16: vf.code_formatted,
        inviteId: vf.invite_id,
        expectedDeviceTier: 'leaf',
      }),
    /GCM_V2_KCOMMIT_MISMATCH/
  );
  // Wrong inviteId MUST fail kcommit before decrypt
  await assert.rejects(
    () =>
      openWelcomeEnvelopeV1({
        envelopeB64u: sealedTrusted.envelopeB64u,
        code16: vf.code_formatted,
        inviteId: 'inv_wrong_id',
        expectedDeviceTier: 'trusted',
      }),
    /GCM_V2_KCOMMIT_MISMATCH/
  );
  // Contract ID injection in AAD blocked
  assert.throws(() => buildWelcomeEnvelopeAadV1('inv:evil', 'leaf', 'vip'));
}

async function testK1_KeyringMapMultiVersion(): Promise<void> {
  const keyV1 = hexToBytes('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
  const keyV2 = hexToBytes('202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f');

  const keyring = new KeyringMap({ 1: keyV1 }, 1);
  assert.equal(keyring.activeVersion, 1);
  assert.deepEqual(keyring.listVersions(), [1]);

  // Write historical catalog row with v1
  const v1Write = await keyring.encryptForActiveVersion({
    plaintextUtf8: JSON.stringify({ title: 'Historical Movie V1', tmdb_id: 603 }),
    buildAad: (kv) => `v2|media_catalog|m_603|${kv}|10`,
  });
  assert.equal(v1Write.keyVersion, 1);
  assert.equal(v1Write.aadUtf8, 'v2|media_catalog|m_603|1|10');

  // Rotate to v2 without re-encrypting existing D1 row
  keyring.rotateKey(2, keyV2);
  assert.equal(keyring.activeVersion, 2);
  assert.deepEqual(keyring.listVersions(), [1, 2]);
  assert.throws(() => keyring.rotateKey(2, keyV2), /KEYRING_ROTATION_MUST_INCREASE_VERSION/);

  // New write automatically uses activeVersion = 2
  const v2Write = await keyring.encryptForActiveVersion({
    plaintextUtf8: JSON.stringify({ title: 'New Movie V2', tmdb_id: 155 }),
    buildAad: (kv) => `v2|media_catalog|m_155|${kv}|11`,
  });
  assert.equal(v2Write.keyVersion, 2);
  assert.equal(v2Write.aadUtf8, 'v2|media_catalog|m_155|2|11');

  // Both historical v1 and new v2 rows decrypt cleanly from the same KeyringMap
  const decV1 = await keyring.decryptForVersion({
    envelopeB64u: v1Write.envelopeB64u,
    keyVersion: 1,
    aadUtf8: v1Write.aadUtf8,
  });
  assert.equal(JSON.parse(decV1).title, 'Historical Movie V1');

  const decV2 = await keyring.decryptForVersion({
    envelopeB64u: v2Write.envelopeB64u,
    keyVersion: 2,
    aadUtf8: v2Write.aadUtf8,
  });
  assert.equal(JSON.parse(decV2).title, 'New Movie V2');

  // Roundtrip via Base64URL record (Welcome-Envelope / Recovery Vault format)
  const exported = keyring.toBase64UrlRecord();
  assert.equal(exported.active_app_key_version, 2);
  const restored = KeyringMap.fromBase64UrlRecord(exported.app_keys, exported.active_app_key_version);
  assert.equal(restored.activeVersion, 2);
  assert.equal(
    await restored.decryptForVersion({
      envelopeB64u: v1Write.envelopeB64u,
      keyVersion: 1,
      aadUtf8: v1Write.aadUtf8,
    }),
    decV1
  );

  // Missing key version throws cleanly; destroy() wipes buffers
  await assert.rejects(
    () =>
      restored.decryptForVersion({
        envelopeB64u: v1Write.envelopeB64u,
        keyVersion: 99,
        aadUtf8: v1Write.aadUtf8,
      }),
    /KEYRING_VERSION_NOT_FOUND:99/
  );
  keyring.destroy();
  restored.destroy();
  assert.equal(keyring.size, 0);
  assert.throws(() => keyring.activeVersion, /KEYRING_EMPTY/);
}

async function testK1_VisualSas3Determinism(): Promise<void> {
  const vg = K1_CROSS_LANGUAGE_VECTORS.vector_g_visual_sas3;

  // Verify fixed 32-symbol table invariants (unique emojis, unique German words)
  assert.equal(VISUAL_SAS_SYMBOLS_32.length, vg.symbol_count);
  assert.equal(new Set(VISUAL_SAS_SYMBOLS_32.map((s) => s.emoji)).size, 32);
  assert.equal(new Set(VISUAL_SAS_SYMBOLS_32.map((s) => s.word)).size, 32);
  assert.equal(VISUAL_SAS_SYMBOLS_32[0].label, '☀️ Sonne');
  assert.equal(VISUAL_SAS_SYMBOLS_32[1].label, '🚲 Fahrrad');
  assert.equal(VISUAL_SAS_SYMBOLS_32[2].label, '🌲 Baum');
  assert.equal(VISUAL_SAS_SYMBOLS_32[3].label, '⚓ Anker');
  assert.equal(VISUAL_SAS_SYMBOLS_32[4].label, '🏠 Haus');
  assert.equal(VISUAL_SAS_SYMBOLS_32[5].label, '🔑 Schlüssel');
  assert.equal(VISUAL_SAS_SYMBOLS_32[6].label, '🎸 Gitarre');
  assert.equal(VISUAL_SAS_SYMBOLS_32[7].label, '⛵ Schiff');

  // String & bytes golden vectors + determinism
  const sas1 = await deriveVisualSas3(vg.string_input);
  const sas1Again = await deriveVisualSas3(utf8ToBytes(vg.string_input));
  assert.deepEqual(sas1, sas1Again);
  assert.equal(sas1.digestHex, vg.string_digest_hex);
  assert.deepEqual(sas1.indices, Array.from(vg.string_indices));
  assert.equal(sas1.display, vg.string_display);

  const sas2 = await deriveVisualSas3(hexToBytes(vg.bytes_input_hex));
  assert.equal(sas2.digestHex, vg.bytes_digest_hex);
  assert.deepEqual(sas2.indices, Array.from(vg.bytes_indices));
  assert.equal(sas2.display, vg.bytes_display);
  assert.notEqual(sas1.display, sas2.display);
}

async function testK1_RecoverySplitEscrowAndClubCard(): Promise<void> {
  const vh = K1_CROSS_LANGUAGE_VECTORS.vector_h_recovery_2of2;
  const vi = K1_CROSS_LANGUAGE_VECTORS.vector_i_admin_escrow_x25519;
  const vj = K1_CROSS_LANGUAGE_VECTORS.vector_j_club_card;
  const adminEdPubB64u = vectors.raw_key_and_curve_invariants.expected_ed25519_pub_b64u as string;
  const appKeyV1B64u = bytesToBase64Url(hexToBytes('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'));
  const appKeyV2B64u = bytesToBase64Url(hexToBytes('202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f'));

  // 1. 2-Tresor-Split (2-of-2 XOR) + Recovery Vault V1 + Optional 4-digit PIN auth
  const detSplit = splitRecoverySecret2of2(hexToBytes(vh.secret_hex), hexToBytes(vh.part_a_hex));
  assert.equal(bytesToHex(detSplit.partB), vh.part_b_hex);
  assert.equal(detSplit.partAB64u, vh.part_a_b64u);
  assert.equal(detSplit.partBB64u, vh.part_b_b64u);
  const recombinedFromBytes = combineRecoverySecret2of2(detSplit.partA, detSplit.partB);
  const recombinedFromB64u = combineRecoverySecret2of2(detSplit.partAB64u, detSplit.partBB64u);
  assert.equal(bytesToHex(recombinedFromBytes), vh.secret_hex);
  assert.equal(bytesToHex(recombinedFromB64u), vh.secret_hex);

  // Random 2-of-2 split: neither share equals secret, XOR restores secret
  const rndSplit = splitRecoverySecret2of2();
  assert.notEqual(bytesToHex(rndSplit.partA), bytesToHex(rndSplit.secret));
  assert.notEqual(bytesToHex(rndSplit.partB), bytesToHex(rndSplit.secret));
  assert.equal(bytesToHex(combineRecoverySecret2of2(rndSplit.partA, rndSplit.partB)), bytesToHex(rndSplit.secret));
  assert.throws(() => combineRecoverySecret2of2(rndSplit.partA, rndSplit.partA), /RECOVERY_SPLIT_ALL_ZERO_SECRET/);

  // Optional 4-digit PIN auth token (server-side partA fetch guard only)
  const pinAuth = await deriveRecoveryPinAuthTokenV1(vh.pin4, vh.user_hash, vh.vault_id);
  assert.equal(bytesToHex(pinAuth.pinToken), vh.expected_pin_token_hex);
  assert.equal(pinAuth.pinTokenHashB64u, vh.expected_pin_token_hash_b64u);
  await assert.rejects(() => deriveRecoveryPinAuthTokenV1('123', vh.user_hash, vh.vault_id), /RECOVERY_PIN_INVALID_FORMAT/);
  await assert.rejects(() => deriveRecoveryPinAuthTokenV1('12ab', vh.user_hash, vh.vault_id), /RECOVERY_PIN_INVALID_FORMAT/);

  // Recovery Vault V1 roundtrip + wrong AAD / wrong share rejection
  const vaultPayload = {
    schema: 1 as const,
    app_keys: { '1': appKeyV1B64u, '2': appKeyV2B64u },
    active_app_key_version: 2,
    user_key_b64u: vi.user_key_b64u,
    admin_ed25519_pubkey: adminEdPubB64u,
    admin_escrow_x25519_pubkey: vi.admin_escrow_pub_b64u,
  };
  const sealedVault = await sealRecoveryVaultV1({
    recoverySecret32: recombinedFromBytes,
    userHash: vh.user_hash,
    vaultVersion: 1,
    payload: vaultPayload,
  });
  assert.equal(sealedVault.aadUtf8, vh.expected_vault_aad_utf8);
  const openedVault = await openRecoveryVaultV1({
    envelopeB64u: sealedVault.envelopeB64u,
    recoverySecret32: recombinedFromB64u,
    userHash: vh.user_hash,
    vaultVersion: 1,
  });
  assert.deepEqual(openedVault, vaultPayload);
  await assert.rejects(
    () =>
      openRecoveryVaultV1({
        envelopeB64u: sealedVault.envelopeB64u,
        recoverySecret32: detSplit.partA, // D1 alone cannot open vault!
        userHash: vh.user_hash,
        vaultVersion: 1,
      }),
    /GCM_V2_KCOMMIT_MISMATCH/
  );
  await assert.rejects(
    () =>
      openRecoveryVaultV1({
        envelopeB64u: sealedVault.envelopeB64u,
        recoverySecret32: recombinedFromB64u,
        userHash: 'uh_other_user',
        vaultVersion: 1,
      }),
    /GCM_V2_KCOMMIT_MISMATCH/
  );

  // 2. X25519 Admin Escrow V1 (Golden Vector I + roundtrip + separation guards)
  const sealedEscrowDet = await sealUserKeyEscrowV1({
    userKeyB64u: vi.user_key_b64u,
    userHash: vi.user_hash,
    adminEscrowX25519PubB64u: vi.admin_escrow_pub_b64u,
    adminEd25519PubKeyB64u: adminEdPubB64u,
    keyVersion: vi.key_version,
    deterministic: {
      ephPriv32: hexToBytes(vi.eph_priv_hex),
      hkdfSalt16: hexToBytes(vi.hkdf_salt_hex),
      gcmNonce12: hexToBytes(vi.gcm_nonce_hex),
    },
  });
  assert.equal(sealedEscrowDet.infoUtf8, vi.expected_info_utf8);
  assert.equal(sealedEscrowDet.envelopeB64u, vi.expected_envelope_b64u);
  assert.equal(base64UrlToBytes(sealedEscrowDet.envelopeB64u).byteLength, ESCROW_ENVELOPE_BYTES_V1);

  const openedEscrowDet = await openUserKeyEscrowV1({
    envelopeB64u: sealedEscrowDet.envelopeB64u,
    userHash: vi.user_hash,
    adminEscrowX25519Priv32: hexToBytes(vi.admin_escrow_priv_hex),
    adminEd25519PubKeyB64u: adminEdPubB64u,
    keyVersion: vi.key_version,
  });
  assert.equal(openedEscrowDet.userKeyB64u, vi.user_key_b64u);
  assert.equal(bytesToHex(openedEscrowDet.userKey32), vi.user_key_hex);

  // Fresh random X25519 escrow keypair roundtrip
  const freshEscrowKp = generateAdminEscrowX25519KeyPair();
  const sealedEscrowFresh = await sealUserKeyEscrowV1({
    userKeyB64u: vi.user_key_b64u,
    userHash: vi.user_hash,
    adminEscrowX25519PubB64u: freshEscrowKp.publicKeyB64u,
    adminEd25519PubKeyB64u: adminEdPubB64u,
    keyVersion: 2,
  });
  const openedEscrowFresh = await openUserKeyEscrowV1({
    envelopeB64u: sealedEscrowFresh.envelopeB64u,
    userHash: vi.user_hash,
    adminEscrowX25519Priv32: freshEscrowKp.privateKey32,
    adminEd25519PubKeyB64u: adminEdPubB64u,
    keyVersion: 2,
  });
  assert.equal(openedEscrowFresh.userKeyB64u, vi.user_key_b64u);

  // Escrow security guards: wrong userHash / wrong keyVersion / wrong admin key / Ed25519 key reuse
  await assert.rejects(
    () =>
      openUserKeyEscrowV1({
        envelopeB64u: sealedEscrowDet.envelopeB64u,
        userHash: 'uh_wrong',
        adminEscrowX25519Priv32: hexToBytes(vi.admin_escrow_priv_hex),
        keyVersion: vi.key_version,
      }),
    /ESCROW_V1_KCOMMIT_MISMATCH/
  );
  await assert.rejects(
    () =>
      openUserKeyEscrowV1({
        envelopeB64u: sealedEscrowDet.envelopeB64u,
        userHash: vi.user_hash,
        adminEscrowX25519Priv32: freshEscrowKp.privateKey32,
        keyVersion: vi.key_version,
      }),
    /ESCROW_V1_KCOMMIT_MISMATCH/
  );
  await assert.rejects(
    () =>
      sealUserKeyEscrowV1({
        userKeyB64u: vi.user_key_b64u,
        userHash: vi.user_hash,
        adminEscrowX25519PubB64u: adminEdPubB64u,
        adminEd25519PubKeyB64u: adminEdPubB64u,
      }),
    /ESCROW_KEY_SEPARATION_VIOLATION/
  );

  // 3. VIP Club Card (256-bit QR secret + 16-char fallback + revocable card_id)
  const card256 = await generateClubCardPayloadV1({
    cardId: vj.card256_id,
    mode: 'secret256',
    workerOrigin: 'https://teleport.example.com',
    deterministicSecret32: hexToBytes(vj.card256_secret_hex),
  });
  assert.equal(card256.payloadString, vj.card256_payload);
  assert.equal(card256.qrFragmentUrl, vj.card256_qr_url);
  assert.equal(bytesToHex(card256.encKey), vj.card256_enc_key_hex);
  assert.equal(bytesToHex(card256.claimToken), vj.card256_claim_token_hex);
  assert.equal(card256.claimTokenHashB64u, vj.card256_claim_token_hash_b64u);
  assert.notEqual(bytesToHex(card256.encKey), bytesToHex(card256.claimToken));

  const parsedCard256 = parseClubCardPayloadV1(card256.qrFragmentUrl!);
  assert.equal(parsedCard256.mode, 'secret256');
  assert.equal(parsedCard256.cardId, vj.card256_id);
  assert.equal(parsedCard256.secretB64u, vj.card256_secret_b64u);
  const derivedParsed256 = await deriveClubCardKeysV1({
    cardId: parsedCard256.cardId,
    mode: 'secret256',
    secret32: parsedCard256.secret32!,
  });
  assert.equal(bytesToHex(derivedParsed256.encKey), vj.card256_enc_key_hex);
  assert.equal(derivedParsed256.claimTokenHashB64u, vj.card256_claim_token_hash_b64u);

  const clubPayload: WelcomeEnvelopePayloadV1 = {
    schema: 1,
    role: 'vip',
    device_tier: 'leaf',
    app_keys: { '1': appKeyV1B64u, '2': appKeyV2B64u },
    active_app_key_version: 2,
    user_key_b64u: vi.user_key_b64u,
    admin_ed25519_pubkey: adminEdPubB64u,
    label_hint: 'VIP Clubkarte #1',
  };
  const sealedClub256 = await sealClubCardEnvelopeV1({ card: card256, payload: clubPayload });
  assert.equal(sealedClub256.claimTokenHashB64u, vj.card256_claim_token_hash_b64u);
  const openedClub256 = await openClubCardEnvelopeV1({
    envelopeB64u: sealedClub256.envelopeB64u,
    card: parsedCard256,
    expectedDeviceTier: 'leaf',
  });
  assert.deepEqual(openedClub256, clubPayload);

  // 16-char fallback Club Card (with typo tolerance on parse)
  const card16 = await generateClubCardPayloadV1({
    cardId: vj.card16_id,
    mode: 'code16',
    deterministicCode16: vj.card16_code_formatted,
  });
  assert.equal(card16.payloadString, vj.card16_payload);
  assert.equal(bytesToHex(card16.encKey), vj.card16_enc_key_hex);
  assert.equal(card16.claimTokenHashB64u, vj.card16_claim_token_hash_b64u);

  const parsedCard16 = parseClubCardPayloadV1(`https://teleport.example.com/app#inv=TPCARD1:${vj.card16_id}.o4hm asw9 nf6y yo93`);
  assert.equal(parsedCard16.mode, 'code16');
  assert.equal(parsedCard16.cardId, vj.card16_id);
  assert.equal(parsedCard16.code16Formatted, vj.card16_code_formatted);
  const sealedClub16 = await sealClubCardEnvelopeV1({ card: card16, payload: clubPayload });
  const openedClub16 = await openClubCardEnvelopeV1({
    envelopeB64u: sealedClub16.envelopeB64u,
    card: parsedCard16,
    expectedDeviceTier: 'leaf',
  });
  assert.deepEqual(openedClub16, clubPayload);

  // Revocation / card_id mismatch guard: card with different card_id cannot open envelope
  const swappedCardId = parseClubCardPayloadV1(`TPCARD1:cc_other_card.${vj.card256_secret_b64u}`);
  await assert.rejects(
    () =>
      openClubCardEnvelopeV1({
        envelopeB64u: sealedClub256.envelopeB64u,
        card: swappedCardId,
        expectedDeviceTier: 'leaf',
      }),
    /GCM_V2_KCOMMIT_MISMATCH/
  );
  assert.throws(() => parseClubCardPayloadV1('not-a-club-card'), /CLUBCARD_FORMAT_INVALID/);
}

async function testK2_R2SnapshotPathsAndManifestSig(): Promise<void> {
  const appKeyA = new Uint8Array(32).fill(0x42);
  const appKeyB = new Uint8Array(32).fill(0x43);

  // 1. HKDF-SHA256 stealth paths: stable manifest path, revision-scoped chunk prefix
  const p42 = await deriveR2SnapshotPaths(appKeyA, 42);
  const p42Repeat = await deriveR2SnapshotPaths(appKeyA, 42);
  const p43 = await deriveR2SnapshotPaths(appKeyA, 43);
  const p42OtherKey = await deriveR2SnapshotPaths(appKeyB, 42);

  assert.match(p42.manifestPath, /^m\/[0-9a-f]{32}\/tp-snap-manifest\.json$/);
  assert.match(p42.chunkPrefix, /^s\/[0-9a-f]{32}\/$/);
  assert.equal(p42.manifestPath, p42Repeat.manifestPath);
  assert.equal(p42.chunkPrefix, p42Repeat.chunkPrefix);
  assert.equal(p42.manifestPath, p43.manifestPath, 'Manifest stealth path must remain stable across revisions');
  assert.notEqual(p42.chunkPrefix, p43.chunkPrefix, 'Chunk prefix must rotate per snapshot_rev');
  assert.notEqual(p42.manifestPath, p42OtherKey.manifestPath, 'Different app_key must derive different manifest path');
  assert.notEqual(p42.chunkPrefix, p42OtherKey.chunkPrefix, 'Different app_key must derive different chunk prefix');

  await assert.rejects(() => deriveR2SnapshotPaths(new Uint8Array(16), 1), /r2_snapshot_app_key/);
  await assert.rejects(() => deriveR2SnapshotPaths(new Uint8Array(32), 1), /r2_snapshot_app_key/);
  await assert.rejects(() => deriveR2SnapshotPaths(appKeyA, -1), /R2_SNAPSHOT_INVALID_REV/);

  // 2. Ed25519 manifest signature & tamper rejection
  const adminSeed = new Uint8Array(32).fill(0x7a);
  const otherSeed = new Uint8Array(32).fill(0x7b);
  const adminPubB64u = bytesToBase64Url(deriveEd25519PublicKeyRaw(adminSeed));
  const otherPubB64u = bytesToBase64Url(deriveEd25519PublicKeyRaw(otherSeed));

  const unsignedManifest: R2SnapshotManifestUnsigned = {
    schema: 1,
    snapshot_rev: 42,
    key_version: 2,
    chunk_prefix: p42.chunkPrefix,
    db_epoch_id: 'ep_r2_test',
    total_items: 612,
    chunks: [
      {
        file: 'tp-snap-0001.bin',
        sha256_b64u: bytesToBase64Url(await sha256(utf8ToBytes('chunk-1'))),
        bytes: 65536,
        count: 500,
      },
      {
        file: 'tp-snap-0002.bin',
        sha256_b64u: bytesToBase64Url(await sha256(utf8ToBytes('chunk-2'))),
        bytes: 16384,
        count: 112,
      },
    ],
  };

  const signed = signR2SnapshotManifest(unsignedManifest, adminSeed);
  assert.match(signed.admin_sig_b64u, /^[A-Za-z0-9_-]{86}$/);
  assert.equal(verifyR2SnapshotManifest(signed, adminPubB64u), true);
  assert.equal(verifyR2SnapshotManifest(signed, otherPubB64u), false, 'Wrong admin pubkey must fail');
  assert.equal(
    verifyR2SnapshotManifest({ ...signed, snapshot_rev: 41 }, adminPubB64u),
    false,
    'Anti-rollback tamper on snapshot_rev must fail'
  );
  assert.equal(
    verifyR2SnapshotManifest({ ...signed, key_version: 1 }, adminPubB64u),
    false,
    'Tampered key_version must fail'
  );
  assert.equal(
    verifyR2SnapshotManifest({ ...signed, chunk_prefix: p43.chunkPrefix }, adminPubB64u),
    false,
    'Tampered chunk_prefix must fail'
  );
  assert.equal(
    verifyR2SnapshotManifest(
      {
        ...signed,
        chunks: [{ ...signed.chunks[0], count: 501 }, signed.chunks[1]],
      },
      adminPubB64u
    ),
    false,
    'Tampered chunk metadata must fail'
  );

  // 3. Optional r2_snapshot_public_url in WelcomeEnvelopePayloadV1
  assert.equal(
    normalizePublicHttpsOriginUrl('https://pub-k2test123.r2.dev/'),
    'https://pub-k2test123.r2.dev'
  );
  assert.equal(normalizePublicHttpsOriginUrl('http://pub-k2test123.r2.dev'), null);
  assert.equal(normalizePublicHttpsOriginUrl('https://localhost'), null);
  assert.equal(normalizePublicHttpsOriginUrl('https://127.0.0.1'), null);
  assert.equal(normalizePublicHttpsOriginUrl('https://pub-k2test123.r2.dev/subpath'), null);

  const inviteId = 'inv_r2_test_001';
  const code16 = generateVipInviteCode16();
  const welcomeWithR2: WelcomeEnvelopePayloadV1 = {
    schema: 1,
    role: 'vip',
    device_tier: 'leaf',
    app_keys: { '1': bytesToBase64Url(appKeyA) },
    active_app_key_version: 1,
    user_key_b64u: bytesToBase64Url(new Uint8Array(32).fill(0x55)),
    admin_ed25519_pubkey: adminPubB64u,
    r2_snapshot_public_url: 'https://pub-k2test123.r2.dev/',
  };
  const sealedR2 = await sealWelcomeEnvelopeV1({
    inviteId,
    code16,
    payload: welcomeWithR2,
  });
  const openedR2 = await openWelcomeEnvelopeV1({
    envelopeB64u: sealedR2.envelopeB64u,
    inviteId,
    code16,
    expectedDeviceTier: 'leaf',
  });
  assert.equal(openedR2.r2_snapshot_public_url, 'https://pub-k2test123.r2.dev');

  await assert.rejects(
    () =>
      sealWelcomeEnvelopeV1({
        inviteId,
        code16,
        payload: { ...welcomeWithR2, r2_snapshot_public_url: 'http://insecure.example.com' },
      }),
    /WELCOME_INVALID_R2_SNAPSHOT_URL/
  );
}

async function testAudit_VerifyDeviceEncKeyBindSigAny(): Promise<void> {
  const devEdPriv = new Uint8Array(32).map((_, i) => ((0x21 + i * 7) & 0xff) || 1);
  const devEdPub = bytesToBase64Url(deriveEd25519PublicKeyRaw(devEdPriv));
  const devXPriv = new Uint8Array(32).map((_, i) => ((0x61 + i * 11) & 0xff) || 3);
  const devXPub = bytesToBase64Url(deriveX25519PublicKeyRaw(devXPriv));
  const deviceId = 'dev_bind_dual_001';

  const sigV14 = bytesToBase64Url(
    ed25519SignRaw(devEdPriv, utf8ToBytes(`TP_ENC_BIND:${deviceId}:${devXPub}`))
  );
  const sigK2 = bytesToBase64Url(
    ed25519SignRaw(devEdPriv, utf8ToBytes(`TP_ENC_BIND\n${deviceId}\n${devXPub}\n${devEdPub}`))
  );

  assert.equal(
    verifyDeviceEncKeyBindSigAny({
      deviceId,
      devicePubKeyB64u: devEdPub,
      deviceEncPubKeyB64u: devXPub,
      encKeySigB64u: sigV14,
    }),
    true,
    'verifyDeviceEncKeyBindSigAny must accept canonical V1.4 colon bind signature'
  );
  assert.equal(
    verifyDeviceEncKeyBindSigAny({
      deviceId,
      devicePubKeyB64u: devEdPub,
      deviceEncPubKeyB64u: devXPub,
      encKeySigB64u: sigK2,
    }),
    true,
    'verifyDeviceEncKeyBindSigAny must accept canonical K2 3-part bind signature'
  );
  assert.equal(
    verifyDeviceEncKeyBindSigAny({
      deviceId: 'dev_wrong_id',
      devicePubKeyB64u: devEdPub,
      deviceEncPubKeyB64u: devXPub,
      encKeySigB64u: sigK2,
    }),
    false,
    'verifyDeviceEncKeyBindSigAny must reject mismatched device_id'
  );
  const lowOrderX = bytesToBase64Url(new Uint8Array(32));
  const lowOrderSig = bytesToBase64Url(
    ed25519SignRaw(devEdPriv, utf8ToBytes(`TP_ENC_BIND\n${deviceId}\n${lowOrderX}\n${devEdPub}`))
  );
  assert.equal(
    verifyDeviceEncKeyBindSigAny({
      deviceId,
      devicePubKeyB64u: devEdPub,
      deviceEncPubKeyB64u: lowOrderX,
      encKeySigB64u: lowOrderSig,
    }),
    false,
    'verifyDeviceEncKeyBindSigAny must reject small-order X25519 enc_pub_key'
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
  await testK1_VipCodeAndWelcomeEnvelope();
  await testK1_KeyringMapMultiVersion();
  await testK1_VisualSas3Determinism();
  await testK1_RecoverySplitEscrowAndClubCard();
  await testK2_R2SnapshotPathsAndManifestSig();
  await testAudit_VerifyDeviceEncKeyBindSigAny();
  console.log(
    'PASS: TelePort V1.4-Final + K1/K2 JS/WebCrypto Golden Test Vectors A-J, Welcome-Envelope V1, KeyringMap, Visual SAS-3, Recovery 2-of-2, X25519 Escrow, VIP Club Card & 0-Worker-R2 Snapshot Crypto'
  );
}

const isDirectEntry =
  typeof process !== 'undefined' &&
  typeof process.argv?.[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error('FAIL:', err);
    process.exit(1);
  });
}

