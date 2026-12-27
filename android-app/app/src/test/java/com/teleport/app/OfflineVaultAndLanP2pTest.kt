package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.io.path.createTempDirectory

class OfflineVaultAndLanP2pTest {

    private fun generateTestEd25519Pair(): Pair<ByteArray, String> {
        val priv = TeleportCrypto.randomBytes(32)
        val pub = TeleportCryptoV2.deriveEd25519PublicKeyRaw(priv)
        return priv to TeleportCryptoV2.encodeBase64Url(pub)
    }

    @Test
    fun offlineVaultManager_verifiesSha256AndDeletesCorruptedChunk() {
        val dir = createTempDirectory("tp_offline_vault_test_").toFile()
        try {
            val file = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_matrix_603", 0)
            file.parentFile?.mkdirs()
            val payload = ByteArray(1024) { (it and 0xFF).toByte() }
            file.writeBytes(payload)

            val shaHex = MessageDigest.getInstance("SHA-256")
                .digest(payload)
                .joinToString("") { "%02x".format(it) }

            assertTrue(OfflineVaultManager.verifyEncryptedChunkSha256(file, shaHex, deleteOnMismatch = true))
            assertTrue(file.exists())

            val badHex = "0".repeat(64)
            assertFalse(OfflineVaultManager.verifyEncryptedChunkSha256(file, badHex, deleteOnMismatch = true))
            assertFalse("Corrupted offline chunk MUST be deleted on SHA-256 mismatch", file.exists())

            var traversalBlocked = false
            try {
                OfflineVaultManager.resolveEncryptedChunkFile(dir, "../escape", 0)
            } catch (_e: IllegalArgumentException) {
                traversalBlocked = true
            }
            assertTrue(traversalBlocked)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun lanDirectP2pServer_mutualAuthRejectsTamperedReplayExpiredAndUnknownDevices() {
        val devPriv = TeleportCrypto.randomBytes(32)
        val pubBytes = TeleportCryptoV2.deriveEd25519PublicKeyRaw(devPriv)
        val pubB64u = TeleportCryptoV2.encodeBase64Url(pubBytes)

        val allowedDevices = mapOf("dev_firetv_1" to pubB64u)
        val seenNonces = mutableMapOf<String, Long>()
        val nowSec = 1_760_000_000L

        val validHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "dev_firetv_1",
            timestampSec = nowSec,
            nonce = "lan_nonce_0001",
            devicePrivSeed32 = devPriv
        )

        val okReq = LanDirectP2pServer.verifyLanRequestHeader(validHdr, allowedDevices, seenNonces, nowSec)
        assertNotNull(okReq)
        assertEquals("src_603", okReq?.sourceId)

        // Replay MUST be rejected
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(validHdr, allowedDevices, seenNonces, nowSec))

        // Expired timestamp (> 30s) MUST be rejected
        val expiredHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "dev_firetv_1",
            timestampSec = nowSec - 35L,
            nonce = "lan_nonce_0002",
            devicePrivSeed32 = devPriv
        )
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(expiredHdr, allowedDevices, seenNonces, nowSec))

        // Unknown / foreign LAN device MUST be rejected
        val unknownHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "stranger_hotel_laptop",
            timestampSec = nowSec,
            nonce = "lan_nonce_0003",
            devicePrivSeed32 = devPriv
        )
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(unknownHdr, allowedDevices, seenNonces, nowSec))

        // Nonce table cap (MAX_SEEN_NONCES) must reject fresh nonces when saturated with active entries
        val fullNonces = mutableMapOf<String, Long>()
        for (i in 0 until LanDirectP2pServer.MAX_SEEN_NONCES) {
            fullNonces["dev_firetv_1:n_$i"] = nowSec
        }
        val capOverflowHdr = LanDirectP2pServer.buildLanRequestHeader(
            sourceId = "src_603",
            chunkIndex = 0,
            offset = 0L,
            length = 65536L,
            deviceId = "dev_firetv_1",
            timestampSec = nowSec,
            nonce = "lan_nonce_overflow",
            devicePrivSeed32 = devPriv
        )
        assertNull(LanDirectP2pServer.verifyLanRequestHeader(capOverflowHdr, allowedDevices, fullNonces, nowSec))
    }

    @Test
    fun lanDirectP2pServerAndClient_endToEndSocketTransferAndAuthReject() {
        val dir = createTempDirectory("tp_lan_e2e_test_").toFile()
        val server = LanDirectP2pServer()
        try {
            val devPriv = TeleportCrypto.randomBytes(32)
            val pubBytes = TeleportCryptoV2.deriveEd25519PublicKeyRaw(devPriv)
            val pubB64u = TeleportCryptoV2.encodeBase64Url(pubBytes)

            val chunkFile = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_lan_movie", 0)
            chunkFile.parentFile?.mkdirs()
            val fullPayload = ByteArray(16384) { ((it * 7) and 0xFF).toByte() }
            chunkFile.writeBytes(fullPayload)

            val bound = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_firetv_1" to pubB64u),
                bindHostOverride = "127.0.0.1"
            )
            assertNotNull(bound)
            val (host, port) = bound!!

            assertTrue(LanDirectP2pClient.probePeerReachable(host, port, allowLoopbackForTest = true))
            val slice = LanDirectP2pClient.fetchEncryptedChunkRange(
                host = host,
                port = port,
                sourceId = "src_lan_movie",
                chunkIndex = 0,
                offset = 1024L,
                length = 4096L,
                deviceId = "dev_firetv_1",
                devicePrivSeed32 = devPriv,
                allowLoopbackForTest = true
            )
            assertNotNull(slice)
            assertEquals(4096, slice!!.size)
            assertTrue(slice.contentEquals(fullPayload.copyOfRange(1024, 5120)))

            // Unlisted device must receive null (socket closed immediately)
            val strangerSlice = LanDirectP2pClient.fetchEncryptedChunkRange(
                host = host,
                port = port,
                sourceId = "src_lan_movie",
                chunkIndex = 0,
                offset = 0L,
                length = 512L,
                deviceId = "stranger_dev",
                devicePrivSeed32 = devPriv,
                allowLoopbackForTest = true
            )
            assertNull(strangerSlice)
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test
    fun filterActiveHouseholdDeviceKeys_includesActiveHouseholdDevicesAndExcludesRevokedForeignOrInvalid() {
        val (_, phonePub) = generateTestEd25519Pair()
        val (_, fireTvPub) = generateTestEd25519Pair()
        val (_, revokedPub) = generateTestEd25519Pair()
        val (_, suspendedPub) = generateTestEd25519Pair()
        val (_, foreignPub) = generateTestEd25519Pair()

        val devices = listOf(
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_phone_primary",
                devicePubkeyB64u = phonePub,
                revokedAt = null
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_firetv_stick_4k",
                devicePubkeyB64u = fireTvPub,
                revokedAt = 0L
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_old_revoked_ts",
                devicePubkeyB64u = revokedPub,
                revokedAt = 1_760_000_000_000L
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_old_revoked_flag",
                devicePubkeyB64u = revokedPub,
                isRevoked = true
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_suspended_user",
                devicePubkeyB64u = suspendedPub,
                status = "suspended"
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_other_household",
                devicePubkeyB64u = foreignPub,
                userHash = "uh_stranger_999"
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "../bad_id",
                devicePubkeyB64u = fireTvPub
            ),
            LanDirectP2pServer.HouseholdDeviceRecord(
                deviceId = "dev_bad_key",
                devicePubkeyB64u = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" // all-zero small-order
            )
        )

        val filtered = LanDirectP2pServer.filterActiveHouseholdDeviceKeys(
            devices = devices,
            responseUserHash = "uh_household_1",
            expectedUserHash = "uh_household_1",
            localDeviceId = "dev_phone_primary"
        )
        assertFalse(filtered.userHashMismatch)
        assertFalse(filtered.localDeviceRevoked)
        assertEquals(setOf("dev_phone_primary", "dev_firetv_stick_4k"), filtered.activeDevicePubKeysB64u.keys)
        assertEquals(fireTvPub, filtered.activeDevicePubKeysB64u["dev_firetv_stick_4k"])
        assertEquals(6, filtered.excludedCount)

        // Mismatched top-level user_hash MUST fail closed
        val mismatch = LanDirectP2pServer.filterActiveHouseholdDeviceKeys(
            devices = devices,
            responseUserHash = "uh_different_account",
            expectedUserHash = "uh_household_1",
            localDeviceId = "dev_phone_primary"
        )
        assertTrue(mismatch.userHashMismatch)
        assertTrue(mismatch.activeDevicePubKeysB64u.isEmpty())

        // Revoked local device MUST set localDeviceRevoked = true and exclude local device
        val localRev = LanDirectP2pServer.filterActiveHouseholdDeviceKeys(
            devices = listOf(
                LanDirectP2pServer.HouseholdDeviceRecord(
                    deviceId = "dev_phone_primary",
                    devicePubkeyB64u = phonePub,
                    revokedAt = 1_760_000_000_123L
                ),
                LanDirectP2pServer.HouseholdDeviceRecord(
                    deviceId = "dev_firetv_stick_4k",
                    devicePubkeyB64u = fireTvPub
                )
            ),
            responseUserHash = "uh_household_1",
            expectedUserHash = "uh_household_1",
            localDeviceId = "dev_phone_primary"
        )
        assertTrue(localRev.localDeviceRevoked)
        assertFalse(localRev.activeDevicePubKeysB64u.containsKey("dev_phone_primary"))

        // Inactive user_status MUST exclude device even if device status is "active"
        val userRevoked = LanDirectP2pServer.filterActiveHouseholdDeviceKeys(
            devices = listOf(
                LanDirectP2pServer.HouseholdDeviceRecord(
                    deviceId = "dev_active_but_user_revoked",
                    devicePubkeyB64u = fireTvPub,
                    status = "active",
                    userStatus = "revoked"
                )
            ),
            responseUserHash = "uh_household_1",
            expectedUserHash = "uh_household_1",
            localDeviceId = "dev_phone_primary"
        )
        assertTrue(userRevoked.activeDevicePubKeysB64u.isEmpty())
        assertEquals(1, userRevoked.excludedCount)

        // Boolean revoked_by_admin: true MUST be treated as revoked (executed via IsolatedAndroidTestRuntime for org.json fake)
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val jsonClass = loader.loadClass("org.json.JSONObject")
        val boolRevJson = jsonClass.getConstructor(String::class.java).newInstance(
            """
            {
              "ok": true,
              "user_hash": "uh_household_1",
              "devices": [
                {
                  "device_id": "dev_bool_revoked",
                  "device_pubkey_b64u": "$fireTvPub",
                  "revoked_by_admin": true
                }
              ]
            }
            """.trimIndent()
        )
        val serverClass = loader.loadClass("com.teleport.app.LanDirectP2pServer")
        val companion = IsolatedAndroidTestRuntime.getCompanion(serverClass)
        val parseMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "parseHouseholdDevicesJson",
            3
        )
        val parsedBoolRev = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            parseMethod,
            boolRevJson,
            "uh_household_1",
            "dev_phone_primary"
        )!!
        assertEquals(
            "com.teleport.app.LanDirectP2pServer\$AllowlistRefreshResult\$Success",
            parsedBoolRev.javaClass.name
        )
        @Suppress("UNCHECKED_CAST")
        val activeMap = parsedBoolRev.javaClass
            .getMethod("getActiveDevicePubKeysB64u")
            .invoke(parsedBoolRev) as Map<String, String>
        assertTrue("Boolean revoked_by_admin: true MUST exclude device", activeMap.isEmpty())
    }

    @Test
    fun householdAllowlistCache_ttlRefreshBackoffAndFailClosedOnStaleOrRevocation() {
        val (_, phonePub) = generateTestEd25519Pair()
        val (_, fireTvPub) = generateTestEd25519Pair()
        var nowMs = 10_000L
        val fetchCount = AtomicInteger(0)
        val nextFetchResult = AtomicReference<LanDirectP2pServer.AllowlistRefreshResult>(
            LanDirectP2pServer.AllowlistRefreshResult.Success(
                activeDevicePubKeysB64u = mapOf("dev_phone" to phonePub, "dev_firetv" to fireTvPub),
                excludedCount = 0
            )
        )

        val cache = LanDirectP2pServer.HouseholdAllowlistCache(
            initialAllowedPubKeysB64u = mapOf("dev_phone" to phonePub, "dev_firetv" to fireTvPub),
            refreshProvider = {
                fetchCount.incrementAndGet()
                nextFetchResult.get()
            },
            ttlMs = 60_000L,
            maxStaleMs = 300_000L,
            retryBackoffMs = 15_000L,
            clockMs = { nowMs }
        )

        // Before TTL: served directly from cache (0 refreshes)
        assertEquals(fireTvPub, cache.lookupAllowedPublicKey("dev_firetv"))
        assertEquals(0, fetchCount.get())

        // After TTL (60s): triggers refresh; Fire TV revoked on server -> evicted immediately
        nextFetchResult.set(
            LanDirectP2pServer.AllowlistRefreshResult.Success(
                activeDevicePubKeysB64u = mapOf("dev_phone" to phonePub),
                excludedCount = 1
            )
        )
        nowMs += 61_000L
        assertNull("Revoked Fire TV MUST be evicted after TTL refresh", cache.lookupAllowedPublicKey("dev_firetv"))
        assertEquals(phonePub, cache.lookupAllowedPublicKey("dev_phone"))
        assertEquals(1, fetchCount.get())
        assertEquals(1, cache.snapshot().excludedDeviceCount)

        // Transient error after next TTL: stays valid within maxStaleMs & respects retry backoff
        nextFetchResult.set(LanDirectP2pServer.AllowlistRefreshResult.TransientError("OFFLINE"))
        nowMs += 65_000L
        assertEquals(phonePub, cache.lookupAllowedPublicKey("dev_phone"))
        assertEquals(2, fetchCount.get())
        // Lookup 5s later (inside 15s retry backoff) must NOT re-trigger refresh
        nowMs += 5_000L
        assertEquals(phonePub, cache.lookupAllowedPublicKey("dev_phone"))
        assertEquals(2, fetchCount.get())

        // Past maxStaleMs (300s from last successful load): MUST fail-closed!
        nowMs += 240_000L
        assertNull("Stale allowlist past maxStaleMs MUST fail-closed", cache.lookupAllowedPublicKey("dev_phone"))
        assertTrue(cache.snapshot().isStaleFailClosed)
        assertEquals(0, cache.snapshot().activeDeviceCount)

        // Manual forceRefresh recovers when server is reachable again
        nextFetchResult.set(
            LanDirectP2pServer.AllowlistRefreshResult.Success(
                activeDevicePubKeysB64u = mapOf("dev_phone" to phonePub, "dev_firetv" to fireTvPub)
            )
        )
        val recovered = cache.forceRefresh()
        assertTrue(recovered is LanDirectP2pServer.AllowlistRefreshResult.Success)
        assertFalse(cache.snapshot().isStaleFailClosed)
        assertEquals(fireTvPub, cache.lookupAllowedPublicKey("dev_firetv"))

        // Explicit Revoked response MUST fail-closed immediately even at age=0
        nextFetchResult.set(LanDirectP2pServer.AllowlistRefreshResult.Revoked("DEVICE_REVOKED"))
        val revRes = cache.forceRefresh()
        assertTrue(revRes is LanDirectP2pServer.AllowlistRefreshResult.Revoked)
        assertTrue(cache.isRevokedFailClosed())
        assertNull(cache.lookupAllowedPublicKey("dev_phone"))
        assertNull(cache.lookupAllowedPublicKey("dev_firetv"))
    }

    @Test
    fun lanDirectP2pServer_allowsHouseholdFireTvOnStartRefreshAndEvictsAfterManualReload() {
        val dir = createTempDirectory("tp_lan_household_test_").toFile()
        val server = LanDirectP2pServer()
        try {
            val (_, phonePub) = generateTestEd25519Pair()
            val (fireTvPriv, fireTvPub) = generateTestEd25519Pair()

            val chunkFile = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_household_4k", 0)
            chunkFile.parentFile?.mkdirs()
            val fullPayload = ByteArray(8192) { ((it * 13) and 0xFF).toByte() }
            chunkFile.writeBytes(fullPayload)

            val providerResult = AtomicReference<LanDirectP2pServer.AllowlistRefreshResult>(
                LanDirectP2pServer.AllowlistRefreshResult.Success(
                    activeDevicePubKeysB64u = mapOf(
                        "dev_android_phone" to phonePub,
                        "dev_firetv_livingroom" to fireTvPub
                    ),
                    excludedCount = 0
                )
            )

            // Start with refreshOnStart = true (initial map only has phone; Fire TV arrives from refreshProvider)
            val bound = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_android_phone" to phonePub),
                bindHostOverride = "127.0.0.1",
                allowlistRefreshProvider = { providerResult.get() },
                refreshOnStart = true
            )
            assertNotNull(bound)
            val (host, port) = bound!!
            assertEquals(2, server.getAllowlistSnapshot().activeDeviceCount)

            // Fire TV Stick MUST now be authorized to fetch encrypted chunks from Android host
            val fireTvSlice = LanDirectP2pClient.fetchEncryptedChunkRange(
                host = host,
                port = port,
                sourceId = "src_household_4k",
                chunkIndex = 0,
                offset = 512L,
                length = 2048L,
                deviceId = "dev_firetv_livingroom",
                devicePrivSeed32 = fireTvPriv,
                allowLoopbackForTest = true
            )
            assertNotNull("Household Fire TV Stick MUST be authorized by Android LAN-Beam", fireTvSlice)
            assertTrue(fireTvSlice!!.contentEquals(fullPayload.copyOfRange(512, 2560)))

            // Revoke Fire TV on server and trigger manual reload -> Fire TV MUST be rejected immediately
            providerResult.set(
                LanDirectP2pServer.AllowlistRefreshResult.Success(
                    activeDevicePubKeysB64u = mapOf("dev_android_phone" to phonePub),
                    excludedCount = 1
                )
            )
            val reloadRes = server.refreshAllowlistNow()
            assertTrue(reloadRes is LanDirectP2pServer.AllowlistRefreshResult.Success)
            assertEquals(1, server.getAllowlistSnapshot().activeDeviceCount)

            val deniedAfterRevoke = LanDirectP2pClient.fetchEncryptedChunkRange(
                host = host,
                port = port,
                sourceId = "src_household_4k",
                chunkIndex = 0,
                offset = 0L,
                length = 512L,
                deviceId = "dev_firetv_livingroom",
                devicePrivSeed32 = fireTvPriv,
                allowLoopbackForTest = true
            )
            assertNull("Revoked Fire TV MUST be denied after allowlist reload", deniedAfterRevoke)

            // Starting a new server with refreshOnStart = true when provider returns Revoked MUST fail-closed
            val revokedServer = LanDirectP2pServer()
            val revokedBound = revokedServer.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_android_phone" to phonePub),
                bindHostOverride = "127.0.0.1",
                allowlistRefreshProvider = { LanDirectP2pServer.AllowlistRefreshResult.Revoked("DEVICE_REVOKED") },
                refreshOnStart = true
            )
            assertNull("Server MUST refuse to start when refreshOnStart detects revocation", revokedBound)
            assertFalse(revokedServer.isRunning())
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test
    fun lanDirectP2pServer_slowlorisTotalHeaderDeadlineDropsTrickledConnection() {
        val dir = createTempDirectory("tp_lan_slowloris_test_").toFile()
        val server = LanDirectP2pServer()
        try {
            val (_, pubB64u) = generateTestEd25519Pair()
            val bound = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_firetv_1" to pubB64u),
                bindHostOverride = "127.0.0.1",
                headerReadDeadlineMs = 280L
            )
            assertNotNull(bound)
            val (host, port) = bound!!

            val startNs = System.nanoTime()
            var serverClosedEarly = false
            Socket().use { sock ->
                sock.soTimeout = 1500
                sock.connect(InetSocketAddress(host, port), 1000)
                val out = sock.getOutputStream()
                val input = sock.getInputStream()
                // Trickle 1 byte every 75ms (< 280ms per-byte, but total > 280ms -> Slowloris!)
                val probeBytes = "TPLAN1:src_603:0:0:512:dev_firetv_1:1760000000:nonce123456".toByteArray(Charsets.UTF_8)
                for (b in probeBytes) {
                    try {
                        out.write(b.toInt())
                        out.flush()
                    } catch (_ioe: Exception) {
                        serverClosedEarly = true
                        break
                    }
                    Thread.sleep(75L)
                    if ((System.nanoTime() - startNs) > 1_200_000_000L) break
                }
                if (!serverClosedEarly) {
                    val respByte = try {
                        input.read()
                    } catch (_e: Exception) {
                        -1
                    }
                    serverClosedEarly = respByte < 0
                }
            }
            val elapsedMs = (System.nanoTime() - startNs) / 1_000_000L
            assertTrue("Slowloris trickled connection MUST be terminated by total header deadline", serverClosedEarly)
            assertTrue("Slowloris connection took too long ($elapsedMs ms) — per-byte soTimeout regression!", elapsedMs < 2_500L)
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test
    fun lanDirectP2pServer_rfc1918PeerCheckAndRateLimitAuthFailLockout() {
        // Strict RFC1918 peer check
        assertTrue(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("10.0.0.42"), allowLoopbackForTest = false))
        assertTrue(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("172.16.5.9"), allowLoopbackForTest = false))
        assertTrue(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("192.168.178.42"), allowLoopbackForTest = false))
        assertFalse(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("127.0.0.1"), allowLoopbackForTest = false))
        assertTrue(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("127.0.0.1"), allowLoopbackForTest = true))
        assertFalse(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("8.8.8.8"), allowLoopbackForTest = true))
        assertFalse(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("100.64.0.1"), allowLoopbackForTest = true))
        assertFalse(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("169.254.169.254"), allowLoopbackForTest = true))
        assertFalse(LanDirectP2pServer.isAllowedLanPeerAddress(InetAddress.getByName("172.32.0.1"), allowLoopbackForTest = true))

        // Unit test PeerRateLimiter sliding windows
        var fakeClockMs = 1_000L
        val limiter = LanDirectP2pServer.PeerRateLimiter(
            rateWindowMs = 10_000L,
            maxRequestsPerWindow = 3,
            authFailWindowMs = 60_000L,
            maxAuthFailsPerWindow = 2,
            clockMs = { fakeClockMs }
        )
        assertTrue(limiter.allowConnection("192.168.1.50"))
        assertTrue(limiter.allowConnection("192.168.1.50"))
        assertTrue(limiter.allowConnection("192.168.1.50"))
        assertFalse("4th request within 10s window MUST be rate-limited", limiter.allowConnection("192.168.1.50"))

        // Advance past rateWindowMs -> allowed again
        fakeClockMs += 11_000L
        assertTrue(limiter.allowConnection("192.168.1.50"))

        // 2 auth failures lock out peer IP for authFailWindowMs
        limiter.recordAuthFailure("192.168.1.50")
        limiter.recordAuthFailure("192.168.1.50")
        assertFalse("Peer IP with 2 auth failures MUST be locked out", limiter.allowConnection("192.168.1.50"))
        // Other LAN peer IP remains unaffected
        assertTrue(limiter.allowConnection("192.168.1.51"))

        // End-to-end socket lockout check on LanDirectP2pServer
        val dir = createTempDirectory("tp_lan_rl_test_").toFile()
        val tightLimiter = LanDirectP2pServer.PeerRateLimiter(
            rateWindowMs = 10_000L,
            maxRequestsPerWindow = 20,
            authFailWindowMs = 60_000L,
            maxAuthFailsPerWindow = 2
        )
        val server = LanDirectP2pServer(rateLimiter = tightLimiter)
        try {
            val (validPriv, validPub) = generateTestEd25519Pair()
            val (badPriv, _) = generateTestEd25519Pair()
            val chunkFile = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_rl_movie", 0)
            chunkFile.parentFile?.mkdirs()
            chunkFile.writeBytes(ByteArray(2048) { 0x5A })

            val bound = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_firetv_1" to validPub),
                bindHostOverride = "127.0.0.1"
            )
            assertNotNull(bound)
            val (host, port) = bound!!

            // 2 invalid-signature requests from 127.0.0.1 trigger auth-fail lockout
            assertNull(
                LanDirectP2pClient.fetchEncryptedChunkRange(
                    host, port, "src_rl_movie", 0, 0L, 512L, "dev_firetv_1", badPriv, allowLoopbackForTest = true
                )
            )
            assertNull(
                LanDirectP2pClient.fetchEncryptedChunkRange(
                    host, port, "src_rl_movie", 0, 0L, 512L, "dev_firetv_1", badPriv, allowLoopbackForTest = true
                )
            )
            // 3rd request even with valid key MUST now be rejected by per-IP auth-fail lockout
            assertNull(
                "Locked-out peer IP MUST be dropped even with valid signature",
                LanDirectP2pClient.fetchEncryptedChunkRange(
                    host, port, "src_rl_movie", 0, 0L, 512L, "dev_firetv_1", validPriv, allowLoopbackForTest = true
                )
            )
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test
    fun peerRateLimiter_hardEvictsOldestIpsAndPreservesActiveAuthFailLockout() {
        var nowMs = 1_000L
        val limiter = LanDirectP2pServer.PeerRateLimiter(
            rateWindowMs = 60_000L,
            maxRequestsPerWindow = 1,
            authFailWindowMs = 60_000L,
            maxAuthFailsPerWindow = 1,
            maxTrackedIps = 3,
            clockMs = { nowMs }
        )

        // Track 4 distinct active IPs within rateWindowMs -> oldest ("10.0.0.1") MUST be evicted
        assertTrue(limiter.allowConnection("10.0.0.1"))
        nowMs += 100L
        assertTrue(limiter.allowConnection("10.0.0.2"))
        nowMs += 100L
        assertTrue(limiter.allowConnection("10.0.0.3"))
        nowMs += 100L
        assertTrue(limiter.allowConnection("10.0.0.4"))

        val reqMapField = limiter.javaClass.getDeclaredField("ipReqTimes").apply { isAccessible = true }
        val authMapField = limiter.javaClass.getDeclaredField("ipAuthFailTimes").apply { isAccessible = true }
        @Suppress("UNCHECKED_CAST")
        val reqMap = reqMapField.get(limiter) as Map<String, *>
        @Suppress("UNCHECKED_CAST")
        val authMap = authMapField.get(limiter) as Map<String, *>

        assertTrue("ipReqTimes size must stay <= maxTrackedIps", reqMap.size <= 3)
        assertFalse("Oldest IP must be evicted when exceeding maxTrackedIps", reqMap.containsKey("10.0.0.1"))
        assertTrue(reqMap.containsKey("10.0.0.2"))
        assertTrue(reqMap.containsKey("10.0.0.3"))
        assertTrue(reqMap.containsKey("10.0.0.4"))
        // Still tracked IP remains rate-limited
        assertFalse(limiter.allowConnection("10.0.0.4"))

        // Active auth-fail lockout MUST survive ipReqTimes overflow
        nowMs += 100L
        limiter.recordAuthFailure("10.0.0.9")
        for (i in 10..15) {
            nowMs += 10L
            assertTrue(limiter.allowConnection("10.0.0.$i"))
        }
        assertFalse("Active auth-fail lockout must survive request-map eviction", limiter.allowConnection("10.0.0.9"))
        assertTrue("ipReqTimes size must remain <= maxTrackedIps", reqMap.size <= 3)

        // Auth-fail map itself MUST also hard-cap at <= maxTrackedIps
        for (i in 20..24) {
            nowMs += 10L
            limiter.recordAuthFailure("10.0.0.$i")
        }
        assertTrue("ipAuthFailTimes size must stay <= maxTrackedIps", authMap.size <= 3)
        assertFalse("Oldest auth-fail entry must be evicted", authMap.containsKey("10.0.0.9"))
        assertTrue(authMap.containsKey("10.0.0.24"))
    }

    @Test
    fun householdAllowlistCache_ignoresInFlightRefreshAfterClear() {
        val (_, pub) = generateTestEd25519Pair()
        val (_, freshPub) = generateTestEd25519Pair()
        val refreshStarted = CountDownLatch(1)
        val allowFinish = CountDownLatch(1)
        val onUpdatedCalls = AtomicInteger(0)
        val providerCalls = AtomicInteger(0)

        val cache = LanDirectP2pServer.HouseholdAllowlistCache(
            initialAllowedPubKeysB64u = emptyMap(),
            refreshProvider = {
                val callNum = providerCalls.incrementAndGet()
                if (callNum == 1) {
                    refreshStarted.countDown()
                    allowFinish.await(5, TimeUnit.SECONDS)
                    LanDirectP2pServer.AllowlistRefreshResult.Success(mapOf("dev_stale" to pub))
                } else {
                    LanDirectP2pServer.AllowlistRefreshResult.Success(mapOf("dev_fresh" to freshPub))
                }
            },
            onUpdated = { onUpdatedCalls.incrementAndGet() }
        )

        val worker = Thread { cache.forceRefresh() }
        worker.start()
        assertTrue("Refresh provider must have started", refreshStarted.await(5, TimeUnit.SECONDS))

        cache.clear()
        allowFinish.countDown()
        worker.join(5_000L)
        assertFalse("Refresh thread must have finished", worker.isAlive)

        // Snapshot immediately after clear() + stale completion must stay empty & fail-closed
        val snap = cache.snapshot()
        assertEquals(0, snap.activeDeviceCount)
        assertEquals(0L, snap.loadedAtMs)
        assertTrue(snap.isStaleFailClosed)
        assertEquals(0, onUpdatedCalls.get())

        // Subsequent lookup starts a fresh epoch fetch and must never see dev_stale
        assertNull("Stale refresh result after clear() must NOT be committed", cache.lookupAllowedPublicKey("dev_stale"))
        assertEquals(2, providerCalls.get())
        assertEquals(freshPub, cache.lookupAllowedPublicKey("dev_fresh"))
        assertEquals(1, onUpdatedCalls.get())
    }

    @Test
    fun lanDirectP2pServer_emptySuccessStopsRefreshThreadAndStopStartIsolatesOldSession() {
        val dir = createTempDirectory("tp_lan_session_test_").toFile()
        val server = LanDirectP2pServer()
        try {
            val (_, pub) = generateTestEd25519Pair()

            // Part A: Success with empty map stops refreshThread cleanly (Fail-Closed)
            val emptyHits = AtomicInteger(0)
            val firstEmptyDone = CountDownLatch(1)
            val boundA = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_phone" to pub),
                bindHostOverride = "127.0.0.1",
                allowlistRefreshProvider = {
                    emptyHits.incrementAndGet()
                    firstEmptyDone.countDown()
                    LanDirectP2pServer.AllowlistRefreshResult.Success(emptyMap())
                },
                allowlistTtlMs = 250L
            )
            assertNotNull(boundA)
            assertTrue("Expected initial periodic refresh", firstEmptyDone.await(2, TimeUnit.SECONDS))
            Thread.sleep(500L)
            assertEquals("refreshThread must stop after empty Success (Fail-Closed)", 1, emptyHits.get())
            assertEquals(0, server.getAllowlistSnapshot().activeDeviceCount)

            // Part B: Fast stop() + start() must NOT keep old session's refreshThread alive
            val oldHits = AtomicInteger(0)
            val oldEntered = CountDownLatch(1)
            val oldRelease = CountDownLatch(1)
            val newHits = AtomicInteger(0)
            val newEntered = CountDownLatch(1)

            server.stop()
            val boundOld = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_phone" to pub),
                bindHostOverride = "127.0.0.1",
                allowlistRefreshProvider = {
                    oldHits.incrementAndGet()
                    oldEntered.countDown()
                    oldRelease.await(5, TimeUnit.SECONDS)
                    LanDirectP2pServer.AllowlistRefreshResult.Success(mapOf("dev_phone" to pub))
                },
                allowlistTtlMs = 250L
            )
            assertNotNull(boundOld)
            assertTrue("Old refreshThread must enter refreshProvider", oldEntered.await(2, TimeUnit.SECONDS))

            server.stop()
            val boundNew = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_phone" to pub),
                bindHostOverride = "127.0.0.1",
                allowlistRefreshProvider = {
                    newHits.incrementAndGet()
                    newEntered.countDown()
                    LanDirectP2pServer.AllowlistRefreshResult.Success(mapOf("dev_phone" to pub))
                },
                allowlistTtlMs = 250L
            )
            assertNotNull(boundNew)

            oldRelease.countDown()
            assertTrue("New session refreshThread must run", newEntered.await(2, TimeUnit.SECONDS))
            Thread.sleep(450L)
            assertEquals("Old refreshThread must exit immediately after stop()+start()", 1, oldHits.get())
            assertTrue("New refreshThread must continue running", newHits.get() >= 1)
        } finally {
            server.stop()
            dir.deleteRecursively()
        }
    }

    @Test
    fun tdLibUploadWorker_activeCountResetsLiveProgressFlowToNull() {
        TdLibUploadWorker.markUploadStarted()
        TdLibUploadWorker.markUploadStarted()
        TdLibUploadWorker.publishLiveProgress(
            TdLibSinglePassUploader.UploadProgressStatus(
                jobId = "job_r2_test",
                sourceMode = TdLibSinglePassUploader.SourceMode.MODE_A_LOCAL_SAF,
                currentPartIndex = 1,
                totalParts = 2,
                bytesProcessedGlobal = 1024L,
                totalBytesGlobal = 2048L,
                phase = "Test upload",
                rateLimitKbps = 0
            )
        )
        assertTrue(TdLibUploadWorker.isUploadActive())
        assertNotNull(TdLibUploadWorker.liveProgressFlow.value)

        // First worker finishes while second is still active -> progress remains non-null
        TdLibUploadWorker.markUploadFinished()
        assertTrue(TdLibUploadWorker.isUploadActive())
        assertNotNull(TdLibUploadWorker.liveProgressFlow.value)

        // Second (last) worker finishes -> active flag false AND progress flow reset to null
        TdLibUploadWorker.markUploadFinished()
        assertFalse(TdLibUploadWorker.isUploadActive())
        assertNull(TdLibUploadWorker.liveProgressFlow.value)
    }

    @Test
    fun lanQrSetupServer_stopClosesActiveClientSockets() {
        val srv = LanQrSetupServer {}
        val ss = java.net.ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"))
        val client = java.net.Socket("127.0.0.1", ss.localPort)
        val serverSide = ss.accept()
        try {
            val field = LanQrSetupServer::class.java.getDeclaredField("activeClientSockets")
            field.isAccessible = true
            @Suppress("UNCHECKED_CAST")
            val tracked = field.get(srv) as MutableSet<java.net.Socket>
            tracked.add(serverSide)
            assertFalse(serverSide.isClosed)
            srv.stop()
            assertTrue("stop() MUST close tracked client sockets immediately", serverSide.isClosed)
            assertTrue("activeClientSockets MUST be cleared on stop()", tracked.isEmpty())
        } finally {
            try { client.close() } catch (_e: Exception) {}
            try { serverSide.close() } catch (_e: Exception) {}
            try { ss.close() } catch (_e: Exception) {}
        }
    }

    @Test
    fun lanDirectP2pServer_writeTimeoutWatchdogClosesStalledSocketAndKeepsPoolResponsive() {
        val dir = createTempDirectory("tp_lan_write_watchdog_test_").toFile()
        val server = LanDirectP2pServer()
        val dummySs = java.net.ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val dummyClient = Socket("127.0.0.1", dummySs.localPort)
        val stalledServerSide = dummySs.accept()
        try {
            val (devPriv, pubB64u) = generateTestEd25519Pair()
            val chunkFile = OfflineVaultManager.resolveEncryptedChunkFile(dir, "src_watchdog", 0)
            chunkFile.parentFile?.mkdirs()
            val payload = ByteArray(4096) { ((it * 13) and 0xFF).toByte() }
            chunkFile.writeBytes(payload)

            val bound = server.start(
                noBackupFilesDir = dir,
                allowedDevicePubKeysB64u = mapOf("dev_firetv_1" to pubB64u),
                bindHostOverride = "127.0.0.1",
                writeStallTimeoutMs = 200L
            )
            assertNotNull(bound)
            val (host, port) = bound!!

            val writeMapField = LanDirectP2pServer::class.java.getDeclaredField("activeWriteLastProgressNanos")
            writeMapField.isAccessible = true
            @Suppress("UNCHECKED_CAST")
            val activeWrites = writeMapField.get(server) as java.util.concurrent.ConcurrentHashMap<Socket, java.util.concurrent.atomic.AtomicLong>

            // Simulate a client socket whose out.write() has stalled beyond the 200ms watchdog timeout
            activeWrites[stalledServerSide] = java.util.concurrent.atomic.AtomicLong(
                System.nanoTime() - TimeUnit.MILLISECONDS.toNanos(500L)
            )

            val deadline = System.currentTimeMillis() + 2_000L
            while (!stalledServerSide.isClosed && System.currentTimeMillis() < deadline) {
                Thread.sleep(25L)
            }
            assertTrue("Write-timeout watchdog MUST forcibly close stalled socket", stalledServerSide.isClosed)
            assertFalse("Stalled socket MUST be evicted from activeWriteLastProgressNanos", activeWrites.containsKey(stalledServerSide))

            // Healthy client transfer continues unaffected
            val slice = LanDirectP2pClient.fetchEncryptedChunkRange(
                host = host,
                port = port,
                sourceId = "src_watchdog",
                chunkIndex = 0,
                offset = 0L,
                length = 1024L,
                deviceId = "dev_firetv_1",
                devicePrivSeed32 = devPriv,
                allowLoopbackForTest = true
            )
            assertNotNull(slice)
            assertTrue(slice!!.contentEquals(payload.copyOfRange(0, 1024)))
        } finally {
            server.stop()
            try { dummyClient.close() } catch (_e: Exception) {}
            try { stalledServerSide.close() } catch (_e: Exception) {}
            try { dummySs.close() } catch (_e: Exception) {}
            dir.deleteRecursively()
        }
    }
}

