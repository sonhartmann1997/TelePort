package com.teleport.app

import android.content.Context
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * JVM unit tests verifying `DEVICE_REVOKED` / `DEVICE_ID_CONFLICT` automatic device-identity
 * rotation in `TeleportAuthClient` and `TeleportKeystoreVault.rotateDeviceIdentityOnly()`.
 */
class TeleportAuthClientRevokedRotationTest {

    private lateinit var tempDir: File
    private lateinit var fakeContext: IsolatedAndroidTestRuntime.TestFakeContext

    @Before
    fun setUp() {
        IsolatedAndroidTestRuntime.ensureConscryptInstalled()
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.install()
        tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_revoked_rotation_test_")
        fakeContext = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
    }

    @After
    fun tearDown() {
        IsolatedAndroidTestRuntime.TestAndroidKeyStoreProvider.uninstall()
        IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
    }

    @Test
    fun shouldAutoRotateOnDeviceError_matchesOnlyFirstAttemptDeviceLevelErrors() {
        assertTrue(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 403,
                json = JSONObject("""{"ok":false,"error":"DEVICE_REVOKED"}""")
            )
        )
        assertTrue(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 403,
                json = JSONObject("""{"ok":false,"error":"DEVICE_ID_ALREADY_REVOKED"}""")
            )
        )
        assertTrue(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 409,
                json = JSONObject("""{"ok":false,"error":"DEVICE_ID_CONFLICT"}""")
            )
        )

        // Never retry on second attempt
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 1,
                statusCode = 403,
                json = JSONObject("""{"ok":false,"error":"DEVICE_REVOKED"}""")
            )
        )
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 1,
                statusCode = 409,
                json = JSONObject("""{"ok":false,"error":"DEVICE_ID_CONFLICT"}""")
            )
        )

        // Never rotate on user-level revocations or unrelated status codes
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 403,
                json = JSONObject("""{"ok":false,"error":"USER_REVOKED"}""")
            )
        )
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 403,
                json = JSONObject("""{"ok":false,"error":"USER_REVOKED_OR_INACTIVE"}""")
            )
        )
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 500,
                json = JSONObject("""{"ok":false,"error":"DEVICE_REVOKED"}""")
            )
        )
        assertFalse(
            TeleportAuthClient.shouldAutoRotateOnDeviceError(
                attempt = 0,
                statusCode = 200,
                json = JSONObject("""{"ok":true}""")
            )
        )
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_rotatesOnceOnDeviceRevokedAndSucceeds() = runBlocking {
        var rotations = 0
        val seenAttempts = mutableListOf<Int>()

        val resp = TeleportAuthClient.executeWithDeviceRevokedAutoRotation(
            rotateDeviceIdentityOnly = { rotations++ },
            executeAttempt = { attempt ->
                seenAttempts.add(attempt)
                if (attempt == 0) {
                    val body = """{"ok":false,"error":"DEVICE_REVOKED","device_revoked":true}"""
                    TeleportAuthClient.ApiResponse(403, body, JSONObject(body))
                } else {
                    val body = """{"ok":true,"status":"claimed_lock","device_id":"dev_fresh_02"}"""
                    TeleportAuthClient.ApiResponse(200, body, JSONObject(body))
                }
            }
        )

        assertTrue(resp.isSuccessful)
        assertEquals(200, resp.statusCode)
        assertEquals(1, rotations)
        assertEquals(listOf(0, 1), seenAttempts)
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_stopsAfterSingleRotationIfStillRevoked() = runBlocking {
        var rotations = 0
        var calls = 0

        val resp = TeleportAuthClient.executeWithDeviceRevokedAutoRotation(
            rotateDeviceIdentityOnly = { rotations++ },
            executeAttempt = {
                calls++
                val body = """{"ok":false,"error":"DEVICE_REVOKED"}"""
                TeleportAuthClient.ApiResponse(403, body, JSONObject(body))
            }
        )

        assertFalse(resp.isSuccessful)
        assertEquals(403, resp.statusCode)
        assertEquals(1, rotations)
        assertEquals(2, calls)
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_neverRotatesOnUserRevoked() = runBlocking {
        var rotations = 0
        var calls = 0

        val resp = TeleportAuthClient.executeWithDeviceRevokedAutoRotation(
            rotateDeviceIdentityOnly = { rotations++ },
            executeAttempt = {
                calls++
                val body = """{"ok":false,"error":"USER_REVOKED"}"""
                TeleportAuthClient.ApiResponse(403, body, JSONObject(body))
            }
        )

        assertFalse(resp.isSuccessful)
        assertEquals(403, resp.statusCode)
        assertEquals(0, rotations)
        assertEquals(1, calls)
    }

    @Test
    fun rotateDeviceIdentityOnly_replacesDeviceIdAndKeypairsWhilePreservingTofuDbKeyAndByoCreds() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)

        val getOrCreateIdentity = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getOrCreateDeviceIdentity", 0)
        val getOrCreateLocalDbKey = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getOrCreateLocalDbKey", 0)
        val pinAdminPubKey = IsolatedAndroidTestRuntime.findMethod(vaultClass, "pinOrVerifyAdminPubKey", 1)
        val saveCustomApi = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveCustomTelegramApiCredentials", 2)
        val rotateOnly = IsolatedAndroidTestRuntime.findMethod(vaultClass, "rotateDeviceIdentityOnly", 0)
        val getSnapshot = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSnapshot", 0)

        val idBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateIdentity)!!
        val getDeviceId = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getDeviceId", 0)
        val getEdPub = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getEd25519PubB64u", 0)
        val getXPub = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getX25519PubB64u", 0)

        val devIdBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getDeviceId) as String
        val edPubBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getEdPub) as String
        val xPubBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getXPub) as String

        val dbKeyBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateLocalDbKey) as ByteArray
        val adminPin = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, pinAdminPubKey, adminPin)
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, saveCustomApi, 246810, "0123456789abcdef0123456789abcdef")

        val idAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, rotateOnly)!!
        val devIdAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(idAfter, getDeviceId) as String
        val edPubAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(idAfter, getEdPub) as String
        val xPubAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(idAfter, getXPub) as String

        assertNotEquals("Device ID must rotate to a fresh ID", devIdBefore, devIdAfter)
        assertNotEquals("Ed25519 pubkey must rotate", edPubBefore, edPubAfter)
        assertNotEquals("X25519 pubkey must rotate", xPubBefore, xPubAfter)

        val dbKeyAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateLocalDbKey) as ByteArray
        assertArrayEquals("localDbKey must remain preserved across device identity rotation", dbKeyBefore, dbKeyAfter)

        val snap = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getSnapshot)!!
        val getAdminPub = IsolatedAndroidTestRuntime.findMethod(snap.javaClass, "getAdminEd25519PubkeyB64u", 0)
        val getCustomApiId = IsolatedAndroidTestRuntime.findMethod(snap.javaClass, "getCustomApiId", 0)
        val getCustomApiHash = IsolatedAndroidTestRuntime.findMethod(snap.javaClass, "getCustomApiHash", 0)
        assertEquals(adminPin, IsolatedAndroidTestRuntime.invokeUnwrapping(snap, getAdminPub))
        assertEquals(246810, IsolatedAndroidTestRuntime.invokeUnwrapping(snap, getCustomApiId))
        assertEquals("0123456789abcdef0123456789abcdef", IsolatedAndroidTestRuntime.invokeUnwrapping(snap, getCustomApiHash))
    }
}
