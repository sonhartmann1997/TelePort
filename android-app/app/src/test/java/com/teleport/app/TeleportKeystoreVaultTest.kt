package com.teleport.app

import android.content.Context
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException

/**
 * Runtime JVM unit tests for `TeleportKeystoreVault`:
 * 1. Pre-NTP Guard (`now < BUILD_TIMESTAMP_MS`): throws `ClockNotSyncedException` without
 *    touching AndroidKeyStore and without deleting or backing up an existing vault file.
 * 2. Strictly atomic persistence (`atomicWriteBytes`: `.tmp -> fsync -> rename`) including
 *    failure cleanup of leftover `.tmp`.
 * 3. Stale `.tmp` file tolerance & cleanup on subsequent atomic persist.
 * 4. Genuine vault corruption backup (`*.corrupt.<ts>.bak`) and clean atomic recreation.
 * 5. Transient AndroidKeyStore failures retry & rethrow without wiping or backing up the vault.
 */
class TeleportKeystoreVaultTest {

    private lateinit var tempDir: File
    private lateinit var fakeContext: IsolatedAndroidTestRuntime.TestFakeContext

    @Before
    fun setUp() {
        IsolatedAndroidTestRuntime.ensureConscryptInstalled()
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.install()
        tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_keystore_vault_test_")
        fakeContext = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
    }

    @After
    fun tearDown() {
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.uninstall()
        IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
    }

    private fun vaultFile(): File = File(fakeContext.noBackupFilesDir, "teleport_v1_keystore_vault.bin")
    private fun vaultTmpFile(): File = File(fakeContext.noBackupFilesDir, "teleport_v1_keystore_vault.bin.tmp")
    private fun corruptBackupFiles(): List<File> {
        return fakeContext.noBackupFilesDir.listFiles()
            ?.filter { it.name.startsWith("teleport_v1_keystore_vault.bin.corrupt.") && it.name.endsWith(".bak") }
            ?.sortedBy { it.name }
            ?: emptyList()
    }

    @Test
    fun testPreNtpClockBeforeBuildTimestampThrowsWithoutDeletingVault() {
        val futureBuildTs = System.currentTimeMillis() + 86_400_000L
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader(buildTimestampOverrideMs = futureBuildTs)

        val sentinelVaultBytes = ByteArray(96) { idx -> ((idx * 17 + 5) and 0xFF).toByte() }
        vaultFile().writeBytes(sentinelVaultBytes)

        val looperClass = cl.loadClass("android.os.Looper")
        val setMainLooper = IsolatedAndroidTestRuntime.findMethod(looperClass, "setCurrentThreadAsMainLooper", 1)

        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val clockExClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault\$Companion\$ClockNotSyncedException")
        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)
        val getSnapshot = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSnapshot", 0)
        val ensureClock = IsolatedAndroidTestRuntime.findMethod(vaultClass, "ensureClockValidBeforeKeystore", 1)

        // (a) Main-thread fast-fail: must throw ClockNotSyncedException immediately without touching vault or Keystore
        IsolatedAndroidTestRuntime.invokeUnwrapping(null, setMainLooper, true)
        try {
            try {
                IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getSnapshot)
                fail("Expected ClockNotSyncedException on main thread when now < BUILD_TIMESTAMP_MS")
            } catch (t: Throwable) {
                assertTrue(
                    "Expected ClockNotSyncedException, got ${t.javaClass.name}: ${t.message}",
                    clockExClass.isInstance(t)
                )
            }
        } finally {
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, setMainLooper, false)
        }

        assertTrue("Existing vault must NOT be deleted on Pre-NTP main-thread guard", vaultFile().exists())
        assertArrayEquals("Existing vault bytes must remain intact", sentinelVaultBytes, vaultFile().readBytes())
        assertTrue("No corrupt backup must be created during Pre-NTP guard", corruptBackupFiles().isEmpty())
        assertEquals(
            "AndroidKeyStore must never be accessed when now < BUILD_TIMESTAMP_MS",
            0,
            IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.accessCount.get()
        )

        // (b) Background-thread bounded wait timeout: must throw ClockNotSyncedException without deleting vault
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, ensureClock, 10L)
            fail("Expected ClockNotSyncedException on background thread timeout")
        } catch (t: Throwable) {
            assertTrue(
                "Expected ClockNotSyncedException on timeout, got ${t.javaClass.name}",
                clockExClass.isInstance(t)
            )
        }
        assertTrue("Existing vault must still exist after background Pre-NTP timeout", vaultFile().exists())
        assertArrayEquals(sentinelVaultBytes, vaultFile().readBytes())
        assertTrue(corruptBackupFiles().isEmpty())
        assertEquals(0, IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.accessCount.get())

        // (c) Background-thread interrupted while waiting: throws ClockNotSyncedException cleanly without deleting vault
        Thread.currentThread().interrupt()
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, ensureClock, 15_000L)
            fail("Expected ClockNotSyncedException when Pre-NTP wait is interrupted")
        } catch (t: Throwable) {
            assertTrue(
                "Expected ClockNotSyncedException on interrupt, got ${t.javaClass.name}",
                clockExClass.isInstance(t)
            )
        } finally {
            Thread.interrupted() // clear interrupt flag for subsequent assertions
        }
        assertArrayEquals(sentinelVaultBytes, vaultFile().readBytes())
        assertEquals(0, IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.accessCount.get())

        // (d) Once /health server time syncs past BUILD_TIMESTAMP_MS, clock guard passes cleanly
        val authClientClass = cl.loadClass("com.teleport.app.TeleportAuthClient")
        val authCompanion = IsolatedAndroidTestRuntime.getCompanion(authClientClass)
        val recordServerTime = IsolatedAndroidTestRuntime.findMethod(authCompanion.javaClass, "recordServerTimeMs", 2)
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            authCompanion,
            recordServerTime,
            futureBuildTs + 60_000L,
            System.currentTimeMillis()
        )
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, ensureClock, 10L)
    }

    @Test
    fun testAtomicWriteBytesCreateOverwriteAndFailureCleansUpTmp() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val companion = IsolatedAndroidTestRuntime.getCompanion(vaultClass)
        val atomicWrite = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "atomicWriteBytes", 3)

        val target = File(fakeContext.noBackupFilesDir, "atomic_target.bin")
        val tmp = File(fakeContext.noBackupFilesDir, "atomic_target.bin.tmp")
        val payload1 = "teleport_v1_payload_initial".toByteArray(Charsets.UTF_8)
        val payload2 = "teleport_v1_payload_updated_longer".toByteArray(Charsets.UTF_8)

        // Create new target atomically
        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, atomicWrite, target, tmp, payload1)
        assertTrue(target.exists())
        assertFalse("Temporary file must be moved away on success", tmp.exists())
        assertArrayEquals(payload1, target.readBytes())

        // Overwrite existing target atomically
        IsolatedAndroidTestRuntime.invokeUnwrapping(companion, atomicWrite, target, tmp, payload2)
        assertTrue(target.exists())
        assertFalse(tmp.exists())
        assertArrayEquals(payload2, target.readBytes())

        // Failure case: target is a non-empty directory -> rename/move fails, .tmp MUST be deleted in finally
        val nonEmptyDirTarget = File(fakeContext.noBackupFilesDir, "non_empty_target_dir").apply { mkdirs() }
        val innerMarker = File(nonEmptyDirTarget, "keep.txt").apply { writeText("preserve") }
        val failTmp = File(fakeContext.noBackupFilesDir, "non_empty_target_dir.tmp")

        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(companion, atomicWrite, nonEmptyDirTarget, failTmp, payload1)
            fail("Expected IOException when atomicWriteBytes target is a non-empty directory")
        } catch (t: Throwable) {
            assertTrue("Expected IOException, got ${t.javaClass.name}", t is IOException)
        }
        assertFalse("Failed atomicWriteBytes must delete leftover .tmp file", failTmp.exists())
        assertTrue("Existing target directory must remain intact", nonEmptyDirTarget.isDirectory)
        assertEquals("preserve", innerMarker.readText())
    }

    @Test
    fun testStaleTmpFileIsIgnoredOnLoadAndCleanedUpOnNextPersist() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val ctor = vaultClass.getConstructor(Context::class.java)
        val getDeviceIdentity = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getOrCreateDeviceIdentity", 0)
        val updateSessionToken = IsolatedAndroidTestRuntime.findMethod(vaultClass, "updateSessionToken", 2)
        val getSessionToken = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSessionToken", 0)

        // Create and persist initial encrypted vault
        val vault1 = ctor.newInstance(fakeContext)
        val idObj1 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault1, getDeviceIdentity)!!
        val getDeviceId = IsolatedAndroidTestRuntime.findMethod(idObj1.javaClass, "getDeviceId", 0)
        val deviceId1 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj1, getDeviceId) as String
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault1, updateSessionToken, "tok_session_alpha_01", null)

        assertTrue(vaultFile().exists())
        assertFalse(vaultTmpFile().exists())

        // Simulate abrupt Fire TV power loss leaving behind a truncated/corrupt .tmp file
        vaultTmpFile().writeBytes(byteArrayOf(0x01, 0x00, 0x7F, 0x42))
        assertTrue(vaultTmpFile().exists())

        // Cold reload must ignore stale .tmp and read the intact primary vault
        val vault2 = ctor.newInstance(fakeContext)
        val idObj2 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault2, getDeviceIdentity)!!
        val deviceId2 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj2, getDeviceId) as String
        val loadedToken = IsolatedAndroidTestRuntime.invokeUnwrapping(vault2, getSessionToken) as String?
        assertEquals(deviceId1, deviceId2)
        assertEquals("tok_session_alpha_01", loadedToken)
        assertTrue("No corrupt backup should be created for stale .tmp", corruptBackupFiles().isEmpty())

        // Next atomic write replaces and removes the stale .tmp file cleanly
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault2, updateSessionToken, "tok_session_beta_02", null)
        assertFalse("Stale .tmp must be gone after next atomic persist", vaultTmpFile().exists())

        val vault3 = ctor.newInstance(fakeContext)
        assertEquals(
            "tok_session_beta_02",
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault3, getSessionToken) as String?
        )
    }

    @Test
    fun testCorruptVaultIsBackedUpAndRecreatedCleanly() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val ctor = vaultClass.getConstructor(Context::class.java)
        val getDeviceIdentity = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getOrCreateDeviceIdentity", 0)

        val vault1 = ctor.newInstance(fakeContext)
        val idObj1 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault1, getDeviceIdentity)!!
        val getDeviceId = IsolatedAndroidTestRuntime.findMethod(idObj1.javaClass, "getDeviceId", 0)
        val deviceId1 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj1, getDeviceId) as String

        // Corrupt the GCM authentication tag (last byte) to trigger AEADBadTagException
        val tampered = vaultFile().readBytes()
        tampered[tampered.lastIndex] = (tampered[tampered.lastIndex].toInt() xor 0xFF).toByte()
        vaultFile().writeBytes(tampered)

        val vault2 = ctor.newInstance(fakeContext)
        val idObj2 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault2, getDeviceIdentity)!!
        val deviceId2 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj2, getDeviceId) as String

        assertNotEquals("Recreated vault must generate a fresh deviceId", deviceId1, deviceId2)
        assertFalse("No leftover .tmp file after vault recovery", vaultTmpFile().exists())

        val backups1 = corruptBackupFiles()
        assertEquals("Corrupt vault must be backed up before recreation", 1, backups1.size)
        assertArrayEquals("Backup file must preserve exact corrupt bytes", tampered, backups1[0].readBytes())

        // Verify recreated vault roundtrips cleanly on reload
        val vault3 = ctor.newInstance(fakeContext)
        val idObj3 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault3, getDeviceIdentity)!!
        assertEquals(deviceId2, IsolatedAndroidTestRuntime.invokeUnwrapping(idObj3, getDeviceId) as String)

        // Also verify structural corruption (truncated vault blob) is backed up & cleanly recreated
        val truncated = byteArrayOf(0x01, 0x0C, 0x11, 0x22)
        vaultFile().writeBytes(truncated)
        Thread.sleep(5L) // ensure distinct timestamp suffix for backup filename

        val vault4 = ctor.newInstance(fakeContext)
        val idObj4 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault4, getDeviceIdentity)!!
        val deviceId4 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj4, getDeviceId) as String
        assertNotEquals(deviceId2, deviceId4)
        assertFalse(vaultTmpFile().exists())

        val backups2 = corruptBackupFiles()
        assertTrue("Truncated vault must also be backed up", backups2.size >= 2)
        assertTrue(
            "One of the corrupt backups must match the truncated bytes",
            backups2.any { it.readBytes().contentEquals(truncated) }
        )
    }

    @Test
    fun testTransientKeystoreErrorDoesNotDeleteOrBackupVault() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val ctor = vaultClass.getConstructor(Context::class.java)
        val getDeviceIdentity = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getOrCreateDeviceIdentity", 0)
        val getSnapshot = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSnapshot", 0)

        val vault1 = ctor.newInstance(fakeContext)
        val idObj1 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault1, getDeviceIdentity)!!
        val getDeviceId = IsolatedAndroidTestRuntime.findMethod(idObj1.javaClass, "getDeviceId", 0)
        val deviceId1 = IsolatedAndroidTestRuntime.invokeUnwrapping(idObj1, getDeviceId) as String
        val intactBytes = vaultFile().readBytes()

        // Inject a transient (non-permanent) Keystore error
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.entryAccessFailure =
            IllegalStateException("Transient AndroidKeyStore binder timeout")
        try {
            val vault2 = ctor.newInstance(fakeContext)
            try {
                IsolatedAndroidTestRuntime.invokeUnwrapping(vault2, getSnapshot)
                fail("Expected transient Keystore exception to be rethrown after retries")
            } catch (t: Throwable) {
                assertTrue("Expected IllegalStateException, got ${t.javaClass.name}", t is IllegalStateException)
            }
        } finally {
            IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.entryAccessFailure = null
        }

        // Vault file must remain completely untouched and un-wiped
        assertTrue("Vault file must NOT be deleted on transient Keystore error", vaultFile().exists())
        assertArrayEquals(intactBytes, vaultFile().readBytes())
        assertTrue("No corrupt backup should be created on transient error", corruptBackupFiles().isEmpty())

        // Subsequent load after transient fault clears must recover the exact original deviceId
        val vault3 = ctor.newInstance(fakeContext)
        val idObj3 = IsolatedAndroidTestRuntime.invokeUnwrapping(vault3, getDeviceIdentity)!!
        assertEquals(deviceId1, IsolatedAndroidTestRuntime.invokeUnwrapping(idObj3, getDeviceId) as String)
    }

    @Test
    fun testTofuAdminKeyMismatchThrowsTypedExceptionAndByoCredentialsTakePriority() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val mismatchExClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault\$Companion\$TofuAdminKeyMismatchException")
        val ctor = vaultClass.getConstructor(Context::class.java)
        val pinOrVerify = IsolatedAndroidTestRuntime.findMethod(vaultClass, "pinOrVerifyTofuVaultConfig", 4)
        val setCustomByo = IsolatedAndroidTestRuntime.findMethod(vaultClass, "setCustomTgApiCredentials", 2)
        val getCustomByo = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getCustomTgApiCredentials", 0)
        val hasCustomByo = IsolatedAndroidTestRuntime.findMethod(vaultClass, "hasCustomTgApiCredentials", 0)
        val resolveEffective = IsolatedAndroidTestRuntime.findMethod(vaultClass, "resolveEffectiveTdLibCredentials", 0)

        val vault = ctor.newInstance(fakeContext)
        val pubA = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        val pubB = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA"

        // First TOFU pin succeeds: (adminEd25519PubkeyB64u, beaconChatId, apiId, apiHash)
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            vault,
            pinOrVerify,
            pubA,
            "-1001234567890",
            111111,
            "11111111111111111111111111111111"
        )

        // Second call with changed admin key must throw TofuAdminKeyMismatchException (never silently overwrite)
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                vault,
                pinOrVerify,
                pubB,
                "-1001234567890",
                111111,
                "11111111111111111111111111111111"
            )
            fail("Expected TofuAdminKeyMismatchException on changed admin_ed25519_pubkey")
        } catch (t: Throwable) {
            assertTrue("Expected TofuAdminKeyMismatchException, got ${t.javaClass.name}", mismatchExClass.isInstance(t))
            val pinnedFp = IsolatedAndroidTestRuntime.invokeUnwrapping(
                t,
                IsolatedAndroidTestRuntime.findMethod(mismatchExClass, "getPinnedFingerprint8", 0)
            ) as String
            val serverFp = IsolatedAndroidTestRuntime.invokeUnwrapping(
                t,
                IsolatedAndroidTestRuntime.findMethod(mismatchExClass, "getServerFingerprint8", 0)
            ) as String
            assertEquals(8, pinnedFp.length)
            assertEquals(8, serverFp.length)
            assertNotEquals(pinnedFp, serverFp)
        }

        // Verify BYO custom credential priority over server credentials
        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasCustomByo) as Boolean)
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            vault,
            setCustomByo,
            222222,
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        )
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasCustomByo) as Boolean)
        val customPair = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getCustomByo) as Pair<*, *>
        assertEquals(222222, customPair.first)
        assertEquals("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", customPair.second)

        val effective = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, resolveEffective)!!
        val effSourceObj = IsolatedAndroidTestRuntime.invokeUnwrapping(
            effective,
            IsolatedAndroidTestRuntime.findMethod(effective.javaClass, "getSource", 0)
        )!!
        val effId = IsolatedAndroidTestRuntime.invokeUnwrapping(
            effective,
            IsolatedAndroidTestRuntime.findMethod(effective.javaClass, "getApiId", 0)
        ) as Int
        assertEquals("CUSTOM", effSourceObj.toString())
        assertEquals(222222, effId)
    }

    @Test
    fun testMultiVersionKeyringWelcomeEnvelopeAndLeafIsolation() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val cryptoV2Class = cl.loadClass("com.teleport.app.TeleportCryptoV2")
        val payloadClass = cl.loadClass("com.teleport.app.TeleportCryptoV2\$WelcomeEnvelopePayloadV1")
        val cryptoV2Inst = cryptoV2Class.getDeclaredField("INSTANCE").get(null)

        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(cryptoV2Class, "encodeBase64Url", 1)

        val adminSeed = ByteArray(32) { (it + 19).toByte() }
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String

        val keyV1 = ByteArray(32) { 0x11 }
        val keyV2 = ByteArray(32) { 0x22 }
        val userKey = ByteArray(32) { 0x33 }
        val userPsk = ByteArray(32) { 0x44 }

        val keyV1B64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, keyV1) as String
        val keyV2B64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, keyV2) as String
        val userKeyB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, userKey) as String
        val userPskB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, userPsk) as String

        val payloadCtor = payloadClass.constructors.first { it.parameterCount == 11 }
        val leafPayload = payloadCtor.newInstance(
            1,
            "vip",
            "leaf",
            mapOf(1 to keyV1B64u, 2 to keyV2B64u),
            2,
            userKeyB64u,
            null,
            adminPubB64u,
            null,
            "https://pub-r2.example.com",
            "Wohnzimmer TV"
        )

        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)
        val saveWelcome = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveWelcomeEnvelopeMaterial", 5)
        val verifyReadback = IsolatedAndroidTestRuntime.findMethod(vaultClass, "verifyLiveAppKeyPersistedReadback", 2)
        val getR2Url = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getR2SnapshotPublicUrl", 0)
        val isVipUser = IsolatedAndroidTestRuntime.findMethod(vaultClass, "isVipUser", 0)
        val getUserPsk = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getUserPsk", 0)
        val getAllKeys = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getAllLiveAppKeys", 0)

        // 1. Leaf TV persists v1..v2 keyring + R2 URL + isVip == true, with userPsk == null
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveWelcome, leafPayload, "usr_tv_vip_1", "sess_tok_1", true, false)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, isVipUser) as Boolean)
        assertEquals("https://pub-r2.example.com", IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getR2Url))
        assertEquals(null, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getUserPsk))
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, verifyReadback, 2, keyV2) as Boolean)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, verifyReadback, 1, keyV1) as Boolean)

        // Verify defensive snapshot copy preserves all K2 fields (r2SnapshotPublicUrl, isVip)
        val getSnapshot = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSnapshot", 0)
        val snap = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getSnapshot)!!
        val snapClass = snap.javaClass
        assertEquals("https://pub-r2.example.com", IsolatedAndroidTestRuntime.findMethod(snapClass, "getR2SnapshotPublicUrl", 0).invoke(snap))
        assertEquals(true, IsolatedAndroidTestRuntime.findMethod(snapClass, "isVip", 0).invoke(snap))

        @Suppress("UNCHECKED_CAST")
        val allKeys = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getAllKeys) as Map<Int, ByteArray>
        assertArrayEquals(keyV1, allKeys[1])
        assertArrayEquals(keyV2, allKeys[2])

        // 2. Trusted payload carrying userPsk MUST be rejected if isLeafTvDevice == true
        val trustedPayload = payloadCtor.newInstance(
            1,
            "vip",
            "trusted",
            mapOf(1 to keyV1B64u, 2 to keyV2B64u),
            2,
            userKeyB64u,
            userPskB64u,
            adminPubB64u,
            null,
            "https://pub-r2.example.com",
            null
        )
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveWelcome, trustedPayload, "usr_tv_vip_1", "sess_tok_2", true, false)
            fail("Expected SecurityException when saving trusted user_psk on Leaf TV device")
        } catch (t: Throwable) {
            assertTrue("Expected SecurityException, got ${t.javaClass.name}", t is SecurityException)
        }
    }

    @Test
    fun testWelcomeAccountSwitchLeafDowngradeAndAllZeroKeyRejection() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val cryptoV2Class = cl.loadClass("com.teleport.app.TeleportCryptoV2")
        val payloadClass = cl.loadClass("com.teleport.app.TeleportCryptoV2\$WelcomeEnvelopePayloadV1")
        val cryptoV2Inst = cryptoV2Class.getDeclaredField("INSTANCE").get(null)

        val deriveEdPub = IsolatedAndroidTestRuntime.findMethod(cryptoV2Class, "deriveEd25519PublicKeyRaw", 1)
        val encB64u = IsolatedAndroidTestRuntime.findMethod(cryptoV2Class, "encodeBase64Url", 1)

        val adminSeed = ByteArray(32) { (it + 31).toByte() }
        val adminPubRaw = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, deriveEdPub, adminSeed) as ByteArray
        val adminPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, adminPubRaw) as String
        val escrowPubB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, ByteArray(32) { 0x55 }) as String

        val keyV1B64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, ByteArray(32) { 0x12 }) as String
        val userKeyB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, ByteArray(32) { 0x34 }) as String
        val userPskB64u = IsolatedAndroidTestRuntime.invokeUnwrapping(cryptoV2Inst, encB64u, ByteArray(32) { 0x45 }) as String

        val payloadCtor = payloadClass.constructors.first { it.parameterCount == 11 }
        val trustedPayload = payloadCtor.newInstance(
            1,
            "vip",
            "trusted",
            mapOf(1 to keyV1B64u),
            1,
            userKeyB64u,
            userPskB64u,
            adminPubB64u,
            escrowPubB64u,
            "https://pub-r2-acct-a.example.com",
            "Handy A"
        )
        val leafDowngradePayload = payloadCtor.newInstance(
            1,
            "vip",
            "leaf",
            mapOf(1 to keyV1B64u),
            1,
            userKeyB64u,
            null,
            adminPubB64u,
            null,
            "https://pub-r2-acct-a.example.com",
            "Leaf Downgrade"
        )
        val acctBPayload = payloadCtor.newInstance(
            1,
            "vip",
            "leaf",
            mapOf(1 to keyV1B64u),
            1,
            userKeyB64u,
            null,
            adminPubB64u,
            null,
            null,
            "Konto B"
        )

        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)
        val saveWelcome = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveWelcomeEnvelopeMaterial", 5)
        val getUserPsk = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getUserPsk", 0)
        val getDevicePsk = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getDevicePsk", 0)
        val getR2Url = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getR2SnapshotPublicUrl", 0)
        val getEscrow = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getAdminEscrowX25519PubkeyB64u", 0)
        val savePendingPairPsk = IsolatedAndroidTestRuntime.findMethod(vaultClass, "savePendingPairPsk", 1)
        val saveLiveAppKeys = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveLiveAppKeys", 5)

        // 1. Trusted Welcome stores userPsk + derived devicePsk + R2 URL + Escrow pubkey
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveWelcome, trustedPayload, "usr_acct_a", "sess_a", false, false)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getUserPsk) != null)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getDevicePsk) != null)
        assertEquals("https://pub-r2-acct-a.example.com", IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getR2Url))
        assertEquals(escrowPubB64u, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getEscrow))

        // 2. Downgrading the same user to Leaf tier must clear BOTH userPsk and devicePsk
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveWelcome, leafDowngradePayload, "usr_acct_a", "sess_a2", false, false)
        assertEquals(null, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getUserPsk))
        assertEquals(null, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getDevicePsk))

        // 3. Switching to a different userHash with null R2/Escrow must NOT inherit account A's values
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveWelcome, acctBPayload, "usr_acct_b", "sess_b", false, false)
        assertEquals(null, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getR2Url))
        assertEquals(null, IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getEscrow))

        // 4. All-zero 32-byte keys must be rejected by savePendingPairPsk and saveLiveAppKeys
        val allZero32 = ByteArray(32)
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, savePendingPairPsk, allZero32)
            fail("Expected IllegalArgumentException for all-zero pendingPairPsk")
        } catch (t: Throwable) {
            assertTrue("Expected IllegalArgumentException, got ${t.javaClass.name}", t is IllegalArgumentException)
        }
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveLiveAppKeys, mapOf(2 to allZero32), 2, null, null, null)
            fail("Expected IllegalArgumentException for all-zero Live-App-Key")
        } catch (t: Throwable) {
            assertTrue("Expected IllegalArgumentException, got ${t.javaClass.name}", t is IllegalArgumentException)
        }
    }
}


