package com.teleport.app

import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import org.conscrypt.Conscrypt
import org.junit.AfterClass
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.BeforeClass
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.file.Files
import java.security.SecureRandom
import java.security.Security
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * TelePort V1.4-Final (Phase 0) — JVM Unit Tests for Android/Fire-TV `SlabDataSource`
 * (`SlabDataSource.SlabVerifyDecryptReader` + `SlabSourceManifest` + 4-MiB TDLib grid + LRU eviction).
 *
 * Runs with Conscrypt on JVM (no Robolectric / Android stubs required) and verifies:
 * 1. Header-First (`offset = 0, limit = 8192`) verification of `slab_root_hex` + header fields.
 * 2. TDLib `4-MiB` range-grid rounding (`8192 + (s & ~3) * 1 MiB`, `priority = 32`).
 * 3. Strict Verify-before-Decrypt per `1-MiB` slot using reused `256-KiB` direct `ByteBuffer` in-place.
 * 4. Exact `real_total_size` cap, odd-offset cross-slot seeks, multi-extent non-zero `slot_start`.
 * 5. Immediate rejection (`SlabIntegrityException`) on 1-bit header or slot tamper (0 corrupted bytes released).
 * 6. Bounded `3-Slab` eviction window (`cancelDownload` + `deleteLocalFile`).
 */
@UnstableApi
class SlabDataSourceTest {

    private data class RecordedDownloadCall(
        val slabId: String,
        val physicalOffset: Long,
        val length: Long,
        val priority: Int
    )

    private class FakeLocalSlabTransport(
        private val filesBySlabId: Map<String, File>
    ) : SlabDataSource.SlabTransport {

        val downloadCalls = mutableListOf<RecordedDownloadCall>()
        val cancelledFileIds = mutableListOf<Int>()
        val deletedFileIds = mutableListOf<Int>()
        private var nextFileId = 100
        private val handles = mutableMapOf<String, SlabDataSource.ResolvedSlabHandle>()

        override fun resolveSlab(slabId: String, forceRefresh: Boolean): SlabDataSource.ResolvedSlabHandle {
            val file = filesBySlabId[slabId] ?: error("Unknown test slab_id=$slabId")
            return handles.getOrPut(slabId) {
                SlabDataSource.ResolvedSlabHandle(
                    slabId = slabId,
                    fileId = nextFileId++,
                    chatId = 1L,
                    localMsgId = 1L,
                    localPath = file.absolutePath
                )
            }
        }

        override fun ensureRangeDownloaded(
            handle: SlabDataSource.ResolvedSlabHandle,
            physicalOffset: Long,
            length: Long,
            priority: Int
        ): File {
            downloadCalls.add(
                RecordedDownloadCall(
                    slabId = handle.slabId,
                    physicalOffset = physicalOffset,
                    length = length,
                    priority = priority
                )
            )
            return File(handle.localPath)
        }

        override fun cancelDownload(fileId: Int) {
            cancelledFileIds.add(fileId)
        }

        override fun deleteLocalFile(fileId: Int) {
            deletedFileIds.add(fileId)
        }
    }

    companion object {
        private lateinit var tempDir: File
        private lateinit var slab1File: File
        private lateinit var slab2File: File
        private lateinit var slab1IdHex: String
        private lateinit var slab2IdHex: String
        private lateinit var slab1RootHex: String
        private lateinit var slab2RootHex: String
        private lateinit var mediaMasterKey: ByteArray
        private lateinit var sourceSalt: ByteArray
        private lateinit var keyCheckValue: ByteArray
        private lateinit var expectedPlaintext: ByteArray

        // Spans 2 full slots in slab1 (slots 0..1) + 1 full slot + 1 partial non-16B-aligned slot in slab2 (slots 5..6)
        private const val SLAB1_SLOT_START = 0
        private const val SLAB1_SLOT_COUNT = 2
        private const val SLAB2_SLOT_START = 5
        private const val SLAB2_SLOT_COUNT = 2
        private const val REAL_TOTAL_SIZE = 3 * TeleportCryptoV2.SLAB_SLOT_SIZE + 13_579 // 3,159,307 B (not % 16!)

        @JvmStatic
        @BeforeClass
        fun setUpFixtures() {
            if (Security.getProvider("Conscrypt") == null) {
                Security.insertProviderAt(Conscrypt.newProvider(), 1)
            }
            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            assertNotNull("Conscrypt must be installed", prov)
            assertEquals("Conscrypt", prov!!.name)

            tempDir = Files.createTempDirectory("teleport-slab-test-").toFile()

            val rng = SecureRandom()
            mediaMasterKey = ByteArray(32).also { rng.nextBytes(it) }
            sourceSalt = ByteArray(16).also { rng.nextBytes(it) }
            val mat = TeleportCryptoV2.deriveMediaCtrV2Material(mediaMasterKey, sourceSalt)
            keyCheckValue = mat.keyCheckValue.copyOf()

            // Deterministic pseudo-random plaintext across all 3,159,307 bytes
            expectedPlaintext = ByteArray(REAL_TOTAL_SIZE) { i ->
                ((i * 31 + (i ushr 7) * 17) and 0xFF).toByte()
            }

            // Build Slab 1 (holds logical slots 0..1 at physical slots 0..1)
            val slab1Id = ByteArray(16) { (0xA0 + it).toByte() }
            slab1IdHex = TeleportCryptoV2.bytesToHex(slab1Id)
            slab1File = File(tempDir, "slab1.bin")
            slab1RootHex = writePackedTestSlab(
                targetFile = slab1File,
                slabId16 = slab1Id,
                slotMap = mapOf(
                    0 to encryptLogicalSlot(mat.encKey, mat.streamIv, 0L, 0),
                    1 to encryptLogicalSlot(mat.encKey, mat.streamIv, TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 1)
                )
            )

            // Build Slab 2 (holds logical slots 2..3 at non-zero physical slots 5..6, with partial final slot + CSPRNG tail)
            val slab2Id = ByteArray(16) { (0xB0 + it).toByte() }
            slab2IdHex = TeleportCryptoV2.bytesToHex(slab2Id)
            slab2File = File(tempDir, "slab2.bin")
            slab2RootHex = writePackedTestSlab(
                targetFile = slab2File,
                slabId16 = slab2Id,
                slotMap = mapOf(
                    5 to encryptLogicalSlot(mat.encKey, mat.streamIv, 2L * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 2),
                    6 to encryptLogicalSlot(mat.encKey, mat.streamIv, 3L * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 3)
                )
            )
        }

        @JvmStatic
        @AfterClass
        fun tearDownFixtures() {
            if (::tempDir.isInitialized && tempDir.exists()) {
                tempDir.deleteRecursively()
            }
        }

        private fun encryptLogicalSlot(
            encKey: ByteArray,
            streamIv: ByteArray,
            logicalStart: Long,
            logicalSlotIndex: Int
        ): ByteArray {
            val slotPlain = ByteArray(TeleportCryptoV2.SLAB_SLOT_SIZE)
            val startIdx = logicalSlotIndex * TeleportCryptoV2.SLAB_SLOT_SIZE
            val avail = minOf(TeleportCryptoV2.SLAB_SLOT_SIZE, expectedPlaintext.size - startIdx)
            if (avail > 0) {
                System.arraycopy(expectedPlaintext, startIdx, slotPlain, 0, avail)
            }
            if (avail < TeleportCryptoV2.SLAB_SLOT_SIZE) {
                // Non-zero CSPRNG tail padding in partial final slot (must be discarded by real_total_size cap)
                for (i in avail until TeleportCryptoV2.SLAB_SLOT_SIZE) {
                    slotPlain[i] = 0x5A.toByte()
                }
            }
            return TeleportCryptoV2.xcryptCtrAtOffset(encKey, streamIv, logicalStart, slotPlain)
        }

        private fun writePackedTestSlab(
            targetFile: File,
            slabId16: ByteArray,
            slotMap: Map<Int, ByteArray>
        ): String {
            // Fast fixed-size 201,334,784-B slab: unused slots filled with deterministic non-zero filler
            val defaultUnusedSlot = ByteArray(TeleportCryptoV2.SLAB_SLOT_SIZE) { (0xC3 xor (it and 0xFF)).toByte() }
            val slotHashes = ArrayList<ByteArray>(TeleportCryptoV2.SLAB_SLOTS_PER_SLAB)

            RandomAccessFile(targetFile, "rw").use { raf ->
                raf.setLength(TeleportCryptoV2.SLAB_TOTAL_SIZE.toLong())
                for (slot in 0 until TeleportCryptoV2.SLAB_SLOTS_PER_SLAB) {
                    val ct = slotMap[slot] ?: defaultUnusedSlot
                    assertEquals(TeleportCryptoV2.SLAB_SLOT_SIZE, ct.size)
                    val physOffset = TeleportCryptoV2.SLAB_HEADER_SIZE.toLong() +
                        slot.toLong() * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong()
                    raf.seek(physOffset)
                    raf.write(ct)
                    slotHashes.add(TeleportCryptoV2.computeSlabSlotHash(slabId16, slot, ct))
                }
                val header = TeleportCryptoV2.buildSlabHeader8KiB(slabId16, slotHashes)
                raf.seek(0L)
                raf.write(header)
                return TeleportCryptoV2.bytesToHex(TeleportCryptoV2.computeSlabRoot(header))
            }
        }

        private fun buildValidManifest(): SlabDataSource.SlabSourceManifest {
            return SlabDataSource.SlabSourceManifest.createAndValidate(
                sourceId = "src_01TESTSLAB0000000000000001",
                origMimeType = "video/x-matroska",
                realTotalSize = REAL_TOTAL_SIZE.toLong(),
                mediaMasterKey32 = mediaMasterKey.copyOf(),
                sourceSalt16 = sourceSalt.copyOf(),
                keyCheckValue16 = keyCheckValue.copyOf(),
                rawExtents = listOf(
                    TeleportCryptoV2.SlabExtentDescriptor(
                        slabId = slab1IdHex,
                        slabRootHex = slab1RootHex,
                        slotStart = SLAB1_SLOT_START,
                        slotCount = SLAB1_SLOT_COUNT
                    ),
                    TeleportCryptoV2.SlabExtentDescriptor(
                        slabId = slab2IdHex,
                        slabRootHex = slab2RootHex,
                        slotStart = SLAB2_SLOT_START,
                        slotCount = SLAB2_SLOT_COUNT
                    )
                )
            )
        }
    }

    @Test
    fun testComputeAligned4MiBDownloadRange() {
        val r0 = SlabDataSource.computeAligned4MiBDownloadRange(0)
        assertEquals(0, r0.alignedSlotStart)
        assertEquals(4, r0.slotCount)
        assertEquals(8_192L, r0.physicalOffset)
        assertEquals(4L * 1_048_576L, r0.limitBytes)

        val r3 = SlabDataSource.computeAligned4MiBDownloadRange(3)
        assertEquals(r0, r3)

        val r5 = SlabDataSource.computeAligned4MiBDownloadRange(5)
        assertEquals(4, r5.alignedSlotStart)
        assertEquals(4, r5.slotCount)
        assertEquals(8_192L + 4L * 1_048_576L, r5.physicalOffset)
        assertEquals(4L * 1_048_576L, r5.limitBytes)

        val r191 = SlabDataSource.computeAligned4MiBDownloadRange(191)
        assertEquals(188, r191.alignedSlotStart)
        assertEquals(4, r191.slotCount)
        assertEquals(8_192L + 188L * 1_048_576L, r191.physicalOffset)
        assertEquals(4L * 1_048_576L, r191.limitBytes)
        assertEquals(TeleportCryptoV2.SLAB_TOTAL_SIZE.toLong(), r191.physicalEndExclusive)
    }

    @Test
    fun testHeaderFirstAndFullMultiExtentStreamExactCap() {
        val transport = FakeLocalSlabTransport(mapOf(slab1IdHex to slab1File, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, transport).use { reader ->
                val remaining = reader.openRange(0L, C.LENGTH_UNSET.toLong())
                assertEquals(REAL_TOTAL_SIZE.toLong(), remaining)

                // Header-First invariant: first TDLib range request MUST be exact 8,192 B at offset 0!
                assertEquals(1, transport.downloadCalls.size)
                assertEquals(slab1IdHex, transport.downloadCalls[0].slabId)
                assertEquals(0L, transport.downloadCalls[0].physicalOffset)
                assertEquals(8_192L, transport.downloadCalls[0].length)
                assertEquals(SlabDataSource.TDLIB_DOWNLOAD_PRIORITY, transport.downloadCalls[0].priority)

                // Read entire multi-slab stream in irregular 65,537-byte chunks until EOF
                val out = ByteArrayOutputStream(REAL_TOTAL_SIZE)
                val chunk = ByteArray(65_537)
                while (true) {
                    val n = reader.readBytes(chunk, 0, chunk.size)
                    if (n == C.RESULT_END_OF_INPUT) break
                    assertTrue(n > 0)
                    out.write(chunk, 0, n)
                }

                val decrypted = out.toByteArray()
                assertEquals(REAL_TOTAL_SIZE, decrypted.size)
                assertArrayEquals(expectedPlaintext, decrypted)

                // Subsequent read past EOF must return RESULT_END_OF_INPUT
                assertEquals(C.RESULT_END_OF_INPUT, reader.readBytes(chunk, 0, chunk.size))

                // Verify payload downloads were strictly 4-MiB aligned!
                val payloadCalls = transport.downloadCalls.filter { it.physicalOffset > 0L }
                assertTrue(payloadCalls.isNotEmpty())
                for (call in payloadCalls) {
                    assertEquals(0L, (call.physicalOffset - 8_192L) % (4L * 1_048_576L))
                    assertEquals(4L * 1_048_576L, call.length)
                    assertEquals(SlabDataSource.TDLIB_DOWNLOAD_PRIORITY, call.priority)
                }

                // Slab 2 physical slot 5 MUST align to slot 4 (8192 + 4 MiB)
                val slab2PayloadCall = payloadCalls.first { it.slabId == slab2IdHex }
                assertEquals(8_192L + 4L * 1_048_576L, slab2PayloadCall.physicalOffset)
            }
        }
    }

    @Test
    fun testOddOffsetCrossSlabSeekAndBoundaryOpen() {
        val transport = FakeLocalSlabTransport(mapOf(slab1IdHex to slab1File, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, transport).use { reader ->
                // Seek across slab1 (slot 1) -> slab2 (slot 5) boundary at odd unaligned byte offset
                val startPos = 2L * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong() - 73L
                val reqLen = 500L
                assertEquals(reqLen, reader.openRange(startPos, reqLen))

                val actual = ByteArray(reqLen.toInt())
                var filled = 0
                while (filled < actual.size) {
                    val n = reader.readBytes(actual, filled, actual.size - filled)
                    assertTrue(n > 0)
                    filled += n
                }
                assertEquals(C.RESULT_END_OF_INPUT, reader.readBytes(ByteArray(16), 0, 16))
                assertArrayEquals(
                    expectedPlaintext.copyOfRange(startPos.toInt(), (startPos + reqLen).toInt()),
                    actual
                )

                // Exact EOF openRange(realTotalSize, UNSET) must return 0 without failing
                assertEquals(0L, reader.openRange(REAL_TOTAL_SIZE.toLong(), C.LENGTH_UNSET.toLong()))
                assertEquals(C.RESULT_END_OF_INPUT, reader.readBytes(ByteArray(16), 0, 16))

                // Requesting length beyond real_total_size must cap strictly at real_total_size
                val tailPos = REAL_TOTAL_SIZE.toLong() - 120L
                assertEquals(120L, reader.openRange(tailPos, 10_000L))
                val tailBuf = ByteArray(200)
                val nTail = reader.readBytes(tailBuf, 0, tailBuf.size)
                assertEquals(120, nTail)
                assertArrayEquals(
                    expectedPlaintext.copyOfRange(tailPos.toInt(), REAL_TOTAL_SIZE),
                    tailBuf.copyOfRange(0, 120)
                )
            }
        }
    }

    @Test
    fun testVerifyBeforeDecryptRejectsTamperedHeaderAndSlot() {
        // 1. Copy slab1 and flip 1 bit in header -> must throw SlabIntegrityException(SLAB_ROOT_MISMATCH) on openRange
        val badHeaderFile = File(tempDir, "slab1_bad_header.bin")
        slab1File.copyTo(badHeaderFile, overwrite = true)
        RandomAccessFile(badHeaderFile, "rw").use { raf ->
            raf.seek(128L)
            val b = raf.read()
            raf.seek(128L)
            raf.write(b xor 0x01)
        }

        val badHeaderTransport = FakeLocalSlabTransport(mapOf(slab1IdHex to badHeaderFile, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, badHeaderTransport).use { reader ->
                try {
                    reader.openRange(0L, 1024L)
                    fail("Expected SlabIntegrityException on tampered 8-KiB header")
                } catch (expected: SlabIntegrityException) {
                    assertEquals(slab1IdHex, expected.slabId)
                    assertEquals("SLAB_ROOT_MISMATCH", expected.reasonCode)
                }
                assertTrue("Corrupt slab must be evicted from local storage", badHeaderTransport.deletedFileIds.isNotEmpty())
            }
        }

        // 2. Copy slab1 and flip 1 bit in slot 1 ciphertext -> slot 0 reads OK, slot 1 MUST throw SLAB_SLOT_HASH_MISMATCH
        val badSlotFile = File(tempDir, "slab1_bad_slot1.bin")
        slab1File.copyTo(badSlotFile, overwrite = true)
        RandomAccessFile(badSlotFile, "rw").use { raf ->
            val targetOffset = TeleportCryptoV2.SLAB_HEADER_SIZE.toLong() +
                TeleportCryptoV2.SLAB_SLOT_SIZE.toLong() + 4096L
            raf.seek(targetOffset)
            val b = raf.read()
            raf.seek(targetOffset)
            raf.write(b xor 0x80)
        }

        val badSlotTransport = FakeLocalSlabTransport(mapOf(slab1IdHex to badSlotFile, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, badSlotTransport).use { reader ->
                reader.openRange(0L, 2L * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong())
                val firstBuf = ByteArray(1024)
                assertEquals(1024, reader.readBytes(firstBuf, 0, firstBuf.size))
                assertArrayEquals(expectedPlaintext.copyOfRange(0, 1024), firstBuf)

                // Jump into tampered slot 1 -> Verify-before-Decrypt must reject BEFORE releasing any byte!
                reader.openRange(TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 1024L)
                val outBuf = ByteArray(1024) { 0xEE.toByte() }
                try {
                    reader.readBytes(outBuf, 0, outBuf.size)
                    fail("Expected SlabIntegrityException on tampered 1-MiB slot ciphertext")
                } catch (expected: SlabIntegrityException) {
                    assertEquals(slab1IdHex, expected.slabId)
                    assertEquals("SLAB_SLOT_HASH_MISMATCH", expected.reasonCode)
                }
                // Zero corrupted bytes may have been written into caller's buffer!
                assertTrue(outBuf.all { it == 0xEE.toByte() })
                assertTrue(badSlotTransport.deletedFileIds.isNotEmpty())
            }
        }
    }

    @Test
    fun testRejectsInvalidKeyCheckValueAndEvictsExcessSlabs() {
        // 1. Bad KCV must be rejected BEFORE any decryption
        val wrongKcv = keyCheckValue.copyOf().apply { this[0] = (this[0].toInt() xor 0xFF).toByte() }
        try {
            SlabDataSource.SlabSourceManifest.createAndValidate(
                sourceId = "src_01BADKCV0000000000000000",
                origMimeType = "video/x-matroska",
                realTotalSize = REAL_TOTAL_SIZE.toLong(),
                mediaMasterKey32 = mediaMasterKey.copyOf(),
                sourceSalt16 = sourceSalt.copyOf(),
                keyCheckValue16 = wrongKcv,
                rawExtents = listOf(
                    TeleportCryptoV2.SlabExtentDescriptor(slab1IdHex, slab1RootHex, SLAB1_SLOT_START, SLAB1_SLOT_COUNT),
                    TeleportCryptoV2.SlabExtentDescriptor(slab2IdHex, slab2RootHex, SLAB2_SLOT_START, SLAB2_SLOT_COUNT)
                )
            )
            fail("Expected SecurityException(SLAB_KCV_MISMATCH)")
        } catch (expected: SecurityException) {
            assertEquals("SLAB_KCV_MISMATCH", expected.message)
        }

        // 2. Bounded slab window (maxRetainedSlabs = 1) must evict slab1 when transitioning to slab2
        val transport = FakeLocalSlabTransport(mapOf(slab1IdHex to slab1File, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, transport, maxRetainedSlabs = 1).use { reader ->
                reader.openRange(0L, 64L)
                assertEquals(64, reader.readBytes(ByteArray(64), 0, 64))
                assertTrue(transport.deletedFileIds.isEmpty())

                // Switch to slab2 -> slab1 must be cancelled and deleted locally
                reader.openRange(2L * TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 64L)
                assertEquals(64, reader.readBytes(ByteArray(64), 0, 64))
                assertEquals(1, transport.deletedFileIds.size)
                assertEquals(100, transport.deletedFileIds[0])
            }
        }

        // 3. Storage threshold policy check (<= 3 slabs / <= 576 MiB)
        assertEquals(3, SlabDataSource.computeSafeMaxRetainedSlabs(1024L * 1024L * 1024L))
        assertEquals(2, SlabDataSource.computeSafeMaxRetainedSlabs(512L * 1024L * 1024L))
        assertEquals(1, SlabDataSource.computeSafeMaxRetainedSlabs(256L * 1024L * 1024L))
    }

    @Test
    fun testZeroizeDirectBufferBlockWritesAndRange() {
        for (size in intArrayOf(17, 16_384, 50_000)) {
            val buf = ByteBuffer.allocateDirect(size)
            for (i in 0 until size) {
                buf.put(i, ((i * 13 + 7) and 0xFF).coerceAtLeast(1).toByte())
            }
            buf.position(5)
            buf.limit(size - 3)

            SlabDataSource.zeroizeDirectBuffer(buf)

            // Preserves caller's position/limit while zeroing the entire capacity
            assertEquals(5, buf.position())
            assertEquals(size - 3, buf.limit())
            val full = buf.duplicate()
            full.clear()
            for (i in 0 until size) {
                assertEquals("Byte at $i must be 0", 0.toByte(), full.get(i))
            }
        }

        // Verify zeroizeDirectBufferRange clears strictly [startOffset, endExclusive)
        val ranged = ByteBuffer.allocateDirect(40_000)
        for (i in 0 until 40_000) {
            ranged.put(i, 0x5A.toByte())
        }
        SlabDataSource.zeroizeDirectBufferRange(ranged, 1_234, 38_765)
        for (i in 0 until 1_234) {
            assertEquals(0x5A.toByte(), ranged.get(i))
        }
        for (i in 1_234 until 38_765) {
            assertEquals(0.toByte(), ranged.get(i))
        }
        for (i in 38_765 until 40_000) {
            assertEquals(0x5A.toByte(), ranged.get(i))
        }
    }

    @Test
    fun testDirectSliceInPlaceDecryptFallbackAndSecretKeySpecReuse() {
        // 1. Direct verification that Conscrypt Cipher.update/doFinal runs cleanly on duplicate() slices of one 1-MiB DirectBuffer
        val mat = TeleportCryptoV2.deriveMediaCtrV2Material(mediaMasterKey, sourceSalt)
        val slotLen = TeleportCryptoV2.SLAB_SLOT_SIZE
        val plainSlot = expectedPlaintext.copyOfRange(0, slotLen)
        val cipherSlot = TeleportCryptoV2.xcryptCtrAtOffset(mat.encKey, mat.streamIv, 0L, plainSlot)

        val direct1MiB = ByteBuffer.allocateDirect(slotLen)
        direct1MiB.put(cipherSlot)
        val cipher = SlabDataSource.newConscryptAesCtrCipher()
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(mat.encKey, "AES"), IvParameterSpec(mat.streamIv))

        val ctSlice = direct1MiB.duplicate()
        val ptSlice = direct1MiB.duplicate()
        var pos = 0
        while (pos < slotLen) {
            val chunkLen = minOf(SlabDataSource.IO_BUFFER_256_KIB, slotLen - pos)
            val end = pos + chunkLen
            ctSlice.clear(); ctSlice.position(pos); ctSlice.limit(end)
            ptSlice.clear(); ptSlice.position(pos); ptSlice.limit(end)
            val outLen = if (end >= slotLen) cipher.doFinal(ctSlice, ptSlice) else cipher.update(ctSlice, ptSlice)
            assertEquals(chunkLen, outLen)
            pos = end
        }
        val actualDirect = ByteArray(slotLen)
        direct1MiB.clear()
        direct1MiB.get(actualDirect)
        assertArrayEquals(plainSlot, actualDirect)

        // 2. Verify SlabVerifyDecryptReader uses direct-slice decryption & caches SecretKeySpec per extent (2 extents -> 2 allocs across 4 slots)
        val transportDirect = FakeLocalSlabTransport(mapOf(slab1IdHex to slab1File, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, transportDirect).use { reader ->
                assertEquals(REAL_TOTAL_SIZE.toLong(), reader.openRange(0L, C.LENGTH_UNSET.toLong()))
                val out = ByteArrayOutputStream(REAL_TOTAL_SIZE)
                val buf = ByteArray(32_768)
                while (true) {
                    val n = reader.readBytes(buf, 0, buf.size)
                    if (n == C.RESULT_END_OF_INPUT) break
                    out.write(buf, 0, n)
                }
                assertArrayEquals(expectedPlaintext, out.toByteArray())
                assertTrue("Direct in-place slice path should stay active on Conscrypt", reader.directInPlaceSupported)
                assertEquals(
                    "SecretKeySpec must be allocated once per extent (2 extents across 4 sequential slots)",
                    2,
                    reader.keySpecAllocationCountForTest
                )
            }
        }

        // 3. Verify 64-KiB scratch-buffer fallback path produces bit-identical plaintext when direct-slice overlap is disabled
        val transportFallback = FakeLocalSlabTransport(mapOf(slab1IdHex to slab1File, slab2IdHex to slab2File))
        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, transportFallback).use { reader ->
                reader.directInPlaceSupported = false
                assertEquals(REAL_TOTAL_SIZE.toLong(), reader.openRange(0L, C.LENGTH_UNSET.toLong()))
                val out = ByteArrayOutputStream(REAL_TOTAL_SIZE)
                val buf = ByteArray(49_152)
                while (true) {
                    val n = reader.readBytes(buf, 0, buf.size)
                    if (n == C.RESULT_END_OF_INPUT) break
                    out.write(buf, 0, n)
                }
                assertArrayEquals(expectedPlaintext, out.toByteArray())
                assertEquals(2, reader.keySpecAllocationCountForTest)
            }
        }
    }

    @Test
    fun testPass1FailureInvalidatesCachedSlotAndPreventsStaleCiphertextLeak() {
        // Build a truncated copy of slab1: full 8-KiB header + full slot 0 + only 256 KiB of slot 1
        // so Pass-1 for slot 1 mutates verifiedSlotBuffer1MiB and then throws EOFException!
        val truncatedSlab1 = File(tempDir, "slab1_truncated_slot1.bin")
        val truncatedLen = TeleportCryptoV2.SLAB_HEADER_SIZE +
            TeleportCryptoV2.SLAB_SLOT_SIZE +
            SlabDataSource.IO_BUFFER_256_KIB
        RandomAccessFile(slab1File, "r").use { src ->
            RandomAccessFile(truncatedSlab1, "rw").use { dst ->
                dst.setLength(0L)
                val buf = ByteArray(64 * 1024)
                var remaining = truncatedLen
                while (remaining > 0) {
                    val n = src.read(buf, 0, minOf(buf.size, remaining))
                    assertTrue(n > 0)
                    dst.write(buf, 0, n)
                    remaining -= n
                }
            }
        }

        var useTruncated = false
        val switchingTransport = object : SlabDataSource.SlabTransport {
            private val handles = mutableMapOf<String, SlabDataSource.ResolvedSlabHandle>()
            override fun resolveSlab(slabId: String, forceRefresh: Boolean): SlabDataSource.ResolvedSlabHandle {
                val target = if (slabId == slab1IdHex) slab1File else slab2File
                return handles.getOrPut(slabId) {
                    SlabDataSource.ResolvedSlabHandle(slabId, 301, 1L, 1L, target.absolutePath)
                }
            }

            override fun ensureRangeDownloaded(
                handle: SlabDataSource.ResolvedSlabHandle,
                physicalOffset: Long,
                length: Long,
                priority: Int
            ): File {
                return if (handle.slabId == slab1IdHex && useTruncated) {
                    truncatedSlab1
                } else if (handle.slabId == slab1IdHex) {
                    slab1File
                } else {
                    slab2File
                }
            }

            override fun cancelDownload(fileId: Int) {}
            override fun deleteLocalFile(fileId: Int) {}
        }

        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, switchingTransport).use { reader ->
                // 1. Prime cache with verified plaintext of slot 0
                reader.openRange(0L, 64L)
                val slot0Initial = ByteArray(64)
                assertEquals(64, reader.readBytes(slot0Initial, 0, 64))
                assertArrayEquals(expectedPlaintext.copyOfRange(0, 64), slot0Initial)

                // 2. Trigger Pass-1 EOFException mid-read on slot 1 (after first 256 KiB mutated buffer)
                useTruncated = true
                reader.openRange(TeleportCryptoV2.SLAB_SLOT_SIZE.toLong(), 64L)
                try {
                    reader.readBytes(ByteArray(64), 0, 64)
                    fail("Expected EOFException while reading truncated slot 1")
                } catch (_expected: EOFException) {
                    // Expected
                }

                // 3. Seek back to slot 0 with valid file restored: MUST re-verify & return exact slot-0 plaintext,
                //    NEVER serving unverified/zeroized bytes from the aborted slot-1 read!
                useTruncated = false
                reader.openRange(0L, 64L)
                val slot0AfterAbort = ByteArray(64)
                assertEquals(64, reader.readBytes(slot0AfterAbort, 0, 64))
                assertArrayEquals(expectedPlaintext.copyOfRange(0, 64), slot0AfterAbort)
            }
        }
    }

    @Test
    fun testFileNotFoundCacheEvictionRetriesOnceAndRecovers() {
        val evictedGhostFile = File(tempDir, "nonexistent_evicted_slab1.bin")
        assertFalse(evictedGhostFile.exists())

        var headerEvictRemaining = 1
        var slotEvictRemaining = 1
        val downloadCalls = mutableListOf<RecordedDownloadCall>()

        val evictingTransport = object : SlabDataSource.SlabTransport {
            override fun resolveSlab(slabId: String, forceRefresh: Boolean): SlabDataSource.ResolvedSlabHandle {
                val target = if (slabId == slab1IdHex) slab1File else slab2File
                return SlabDataSource.ResolvedSlabHandle(slabId, 401, 1L, 1L, target.absolutePath)
            }

            override fun ensureRangeDownloaded(
                handle: SlabDataSource.ResolvedSlabHandle,
                physicalOffset: Long,
                length: Long,
                priority: Int
            ): File {
                downloadCalls.add(RecordedDownloadCall(handle.slabId, physicalOffset, length, priority))
                if (handle.slabId == slab1IdHex && physicalOffset == 0L && headerEvictRemaining > 0) {
                    headerEvictRemaining--
                    return evictedGhostFile
                }
                if (handle.slabId == slab1IdHex && physicalOffset > 0L && slotEvictRemaining > 0) {
                    slotEvictRemaining--
                    return evictedGhostFile
                }
                return if (handle.slabId == slab1IdHex) slab1File else slab2File
            }

            override fun cancelDownload(fileId: Int) {}
            override fun deleteLocalFile(fileId: Int) {}
        }

        buildValidManifest().use { manifest ->
            SlabDataSource.SlabVerifyDecryptReader(manifest, evictingTransport).use { reader ->
                reader.openRange(0L, 128L)
                val actual = ByteArray(128)
                assertEquals(128, reader.readBytes(actual, 0, 128))
                assertArrayEquals(expectedPlaintext.copyOfRange(0, 128), actual)
                // 2 header calls (evicted + retry) + 2 slot calls (evicted + retry)
                assertEquals(4, downloadCalls.size)
            }
        }
    }

    @Test
    fun testResolvedSlabHandleMutableIdsAndFileReferenceMatcher() {
        val handle = SlabDataSource.ResolvedSlabHandle(
            slabId = slab1IdHex,
            fileId = 10,
            chatId = 100L,
            localMsgId = 200L,
            localPath = "/tmp/old.bin"
        )
        handle.fileId = 42
        handle.chatId = 101L
        handle.localMsgId = 202L
        handle.localPath = "/tmp/new.bin"
        assertEquals(42, handle.fileId)
        assertEquals(101L, handle.chatId)
        assertEquals(202L, handle.localMsgId)
        assertEquals("/tmp/new.bin", handle.localPath)

        assertTrue(SlabDataSource.isFileReferenceExpiredErrorMessage("400: FILE_REFERENCE_EXPIRED"))
        assertTrue(SlabDataSource.isFileReferenceExpiredErrorMessage("File reference expired"))
        assertTrue(SlabDataSource.isFileReferenceExpiredErrorMessage("FILE_ID_INVALID"))
        assertTrue(SlabDataSource.isFileReferenceExpiredErrorMessage("Remote file expired"))
        assertFalse(SlabDataSource.isFileReferenceExpiredErrorMessage("SESSION_EXPIRED"))
        assertFalse(SlabDataSource.isFileReferenceExpiredErrorMessage("TIMEOUT"))
        assertFalse(SlabDataSource.isFileReferenceExpiredErrorMessage(null))
    }
}
