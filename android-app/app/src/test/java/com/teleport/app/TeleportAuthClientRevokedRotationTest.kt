package com.teleport.app

import android.content.Context
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.lang.reflect.Modifier
import kotlin.coroutines.Continuation
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED

/**
 * JVM unit tests verifying `DEVICE_REVOKED` / `DEVICE_ID_CONFLICT` automatic device-identity
 * rotation in `TeleportAuthClient` and `TeleportKeystoreVault.rotateDeviceIdentityOnly()`.
 * Runs inside [IsolatedAndroidTestRuntime] so `org.json.JSONObject` and Android Keystore use JVM fakes.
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

    private fun loadAuthHarness(): Triple<ClassLoader, Class<*>, Any> {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val authClass = cl.loadClass("com.teleport.app.TeleportAuthClient")
        val companion = IsolatedAndroidTestRuntime.getCompanion(authClass)
        return Triple(cl, authClass, companion)
    }

    private fun newFakeJsonObject(cl: ClassLoader, raw: String): Any {
        val jsonClass = cl.loadClass("org.json.JSONObject")
        return jsonClass.getConstructor(String::class.java).newInstance(raw)
    }

    private fun invokeAutoRotateHelper(
        cl: ClassLoader,
        companion: Any,
        rotateFn: () -> Unit,
        executeAttempt: (Int) -> Any
    ): Any {
        val helperMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "executeWithDeviceRevokedAutoRotation",
            3
        )
        val rotateAdapter: suspend () -> Unit = { rotateFn() }
        val execAdapter: suspend (Int) -> Any = { attempt -> executeAttempt(attempt) }
        var resumed: Any? = null
        val cont = object : Continuation<Any?> {
            override val context: CoroutineContext = EmptyCoroutineContext
            override fun resumeWith(result: Result<Any?>) {
                resumed = result.getOrThrow()
            }
        }
        val ret = IsolatedAndroidTestRuntime.invokeUnwrapping(companion, helperMethod, rotateAdapter, execAdapter, cont)
        return (if (ret === COROUTINE_SUSPENDED) resumed else ret)!!
    }

    @Test
    fun shouldAutoRotateOnDeviceError_matchesOnlyFirstAttemptDeviceLevelErrors() {
        val (cl, _, companion) = loadAuthHarness()
        val checkMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "shouldAutoRotateOnDeviceError",
            3
        )

        fun check(attempt: Int, statusCode: Int, jsonRaw: String): Boolean {
            val json = newFakeJsonObject(cl, jsonRaw)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(companion, checkMethod, attempt, statusCode, json) as Boolean
        }

        assertTrue(check(0, 403, """{"ok":false,"error":"DEVICE_REVOKED"}"""))
        assertTrue(check(0, 403, """{"ok":false,"error":"DEVICE_ID_ALREADY_REVOKED"}"""))
        assertTrue(check(0, 409, """{"ok":false,"error":"DEVICE_ID_CONFLICT"}"""))

        // Never retry on second attempt
        assertFalse(check(1, 403, """{"ok":false,"error":"DEVICE_REVOKED"}"""))
        assertFalse(check(1, 409, """{"ok":false,"error":"DEVICE_ID_CONFLICT"}"""))

        // Never rotate on user-level revocations or unrelated status codes
        assertFalse(check(0, 403, """{"ok":false,"error":"USER_REVOKED"}"""))
        assertFalse(check(0, 403, """{"ok":false,"error":"USER_REVOKED_OR_INACTIVE"}"""))
        assertFalse(check(0, 500, """{"ok":false,"error":"DEVICE_REVOKED"}"""))
        assertFalse(check(0, 200, """{"ok":true}"""))
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_rotatesOnceOnDeviceRevokedAndSucceeds() {
        val (cl, _, companion) = loadAuthHarness()
        val apiRespClass = cl.loadClass("com.teleport.app.TeleportAuthClient\$ApiResponse")
        val jsonClass = cl.loadClass("org.json.JSONObject")
        val ctor = apiRespClass.constructors.first {
            !Modifier.isPrivate(it.modifiers) &&
                it.parameterCount == 3 &&
                it.parameterTypes[0] == Int::class.javaPrimitiveType &&
                it.parameterTypes[1] == String::class.java &&
                it.parameterTypes[2] == jsonClass
        }

        var rotations = 0
        val seenAttempts = mutableListOf<Int>()

        val resp = invokeAutoRotateHelper(
            cl = cl,
            companion = companion,
            rotateFn = { rotations++ },
            executeAttempt = { attempt ->
                seenAttempts.add(attempt)
                if (attempt == 0) {
                    val body = """{"ok":false,"error":"DEVICE_REVOKED","device_revoked":true}"""
                    ctor.newInstance(403, body, newFakeJsonObject(cl, body))
                } else {
                    val body = """{"ok":true,"status":"claimed_lock","device_id":"dev_fresh_02"}"""
                    ctor.newInstance(200, body, newFakeJsonObject(cl, body))
                }
            }
        )

        val isSuccessful = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "isSuccessful", 0)
        val getStatusCode = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "getStatusCode", 0)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(resp, isSuccessful) as Boolean)
        assertEquals(200, IsolatedAndroidTestRuntime.invokeUnwrapping(resp, getStatusCode) as Int)
        assertEquals(1, rotations)
        assertEquals(listOf(0, 1), seenAttempts)
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_stopsAfterSingleRotationIfStillRevoked() {
        val (cl, _, companion) = loadAuthHarness()
        val apiRespClass = cl.loadClass("com.teleport.app.TeleportAuthClient\$ApiResponse")
        val jsonClass = cl.loadClass("org.json.JSONObject")
        val ctor = apiRespClass.constructors.first {
            it.parameterCount == 3 &&
                it.parameterTypes[0] == Int::class.javaPrimitiveType &&
                it.parameterTypes[1] == String::class.java &&
                it.parameterTypes[2] == jsonClass
        }

        var rotations = 0
        var calls = 0

        val resp = invokeAutoRotateHelper(
            cl = cl,
            companion = companion,
            rotateFn = { rotations++ },
            executeAttempt = {
                calls++
                val body = """{"ok":false,"error":"DEVICE_REVOKED"}"""
                ctor.newInstance(403, body, newFakeJsonObject(cl, body))
            }
        )

        val isSuccessful = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "isSuccessful", 0)
        val getStatusCode = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "getStatusCode", 0)
        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(resp, isSuccessful) as Boolean)
        assertEquals(403, IsolatedAndroidTestRuntime.invokeUnwrapping(resp, getStatusCode) as Int)
        assertEquals(1, rotations)
        assertEquals(2, calls)
    }

    @Test
    fun executeWithDeviceRevokedAutoRotation_neverRotatesOnUserRevoked() {
        val (cl, _, companion) = loadAuthHarness()
        val apiRespClass = cl.loadClass("com.teleport.app.TeleportAuthClient\$ApiResponse")
        val jsonClass = cl.loadClass("org.json.JSONObject")
        val ctor = apiRespClass.constructors.first {
            it.parameterCount == 3 &&
                it.parameterTypes[0] == Int::class.javaPrimitiveType &&
                it.parameterTypes[1] == String::class.java &&
                it.parameterTypes[2] == jsonClass
        }

        var rotations = 0
        var calls = 0

        val resp = invokeAutoRotateHelper(
            cl = cl,
            companion = companion,
            rotateFn = { rotations++ },
            executeAttempt = {
                calls++
                val body = """{"ok":false,"error":"USER_REVOKED"}"""
                ctor.newInstance(403, body, newFakeJsonObject(cl, body))
            }
        )

        val isSuccessful = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "isSuccessful", 0)
        val getStatusCode = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "getStatusCode", 0)
        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(resp, isSuccessful) as Boolean)
        assertEquals(403, IsolatedAndroidTestRuntime.invokeUnwrapping(resp, getStatusCode) as Int)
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
        val pinOrVerifyTofu = IsolatedAndroidTestRuntime.findMethod(vaultClass, "pinOrVerifyTofuVaultConfig", 4)
        val setCustomApi = IsolatedAndroidTestRuntime.findMethod(vaultClass, "setCustomTgApiCredentials", 2)
        val rotateOnly = IsolatedAndroidTestRuntime.findMethod(vaultClass, "rotateDeviceIdentityOnly", 0)
        val getSnapshot = IsolatedAndroidTestRuntime.findMethod(vaultClass, "getSnapshot", 0)

        val idBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateIdentity)!!
        val getDeviceId = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getDeviceId", 0)
        val getEdPub = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getDevicePubkeyB64u", 0)
        val getXPub = IsolatedAndroidTestRuntime.findMethod(idBefore.javaClass, "getDeviceEncPubKeyB64u", 0)

        val devIdBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getDeviceId) as String
        val edPubBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getEdPub) as String
        val xPubBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(idBefore, getXPub) as String

        val dbKeyBefore = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateLocalDbKey) as ByteArray
        val adminPin = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, pinOrVerifyTofu, adminPin, "-1001234567890", null, null)
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, setCustomApi, 246810, "0123456789abcdef0123456789abcdef")

        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, rotateOnly)
        val idAfter = IsolatedAndroidTestRuntime.invokeUnwrapping(vault, getOrCreateIdentity)!!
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

    private fun invokeGuardedAutoRotateHelper(
        cl: ClassLoader,
        companion: Any,
        hasActiveBr: Boolean,
        existingUserHash: String,
        allowReplace: Boolean,
        rotateFn: () -> Unit,
        executeAttempt: (Int) -> Any
    ): Any {
        val helperMethod = IsolatedAndroidTestRuntime.findMethod(
            companion.javaClass,
            "executeWithDeviceRevokedAutoRotation",
            6
        )
        val hasBrFn: () -> Boolean = { hasActiveBr }
        val uhFn: () -> String = { existingUserHash }
        val rotateAdapter: suspend () -> Unit = { rotateFn() }
        val execAdapter: suspend (Int) -> Any = { attempt -> executeAttempt(attempt) }
        var resumed: Any? = null
        var resumedErr: Throwable? = null
        val cont = object : Continuation<Any?> {
            override val context: CoroutineContext = EmptyCoroutineContext
            override fun resumeWith(result: Result<Any?>) {
                result.fold(
                    onSuccess = { resumed = it },
                    onFailure = { resumedErr = it }
                )
            }
        }
        val ret = IsolatedAndroidTestRuntime.invokeUnwrapping(
            companion,
            helperMethod,
            hasBrFn,
            uhFn,
            allowReplace,
            rotateAdapter,
            execAdapter,
            cont
        )
        resumedErr?.let { throw it }
        return (if (ret === COROUTINE_SUSPENDED) resumed else ret)!!
    }

    @Test
    fun deviceIdConflict_protectsActiveLocalBrAccountUntilUserConfirms() {
        val (cl, authClass, companion) = loadAuthHarness()
        val apiRespClass = cl.loadClass("com.teleport.app.TeleportAuthClient\$ApiResponse")
        val jsonClass = cl.loadClass("org.json.JSONObject")
        val ctor = apiRespClass.constructors.first {
            !Modifier.isPrivate(it.modifiers) &&
                it.parameterCount == 3 &&
                it.parameterTypes[0] == Int::class.javaPrimitiveType &&
                it.parameterTypes[1] == String::class.java &&
                it.parameterTypes[2] == jsonClass
        }

        // Unused private helper isDeviceIdConflictResponse must be removed
        assertFalse(
            "Unused isDeviceIdConflictResponse must be removed from TeleportAuthClient",
            authClass.declaredMethods.any { it.name == "isDeviceIdConflictResponse" }
        )

        // 1. Active br_ account + allowReplace=false -> throws confirmation exception, 0 rotations!
        var rotationsBlocked = 0
        var callsBlocked = 0
        var caughtConfirmation = false
        try {
            invokeGuardedAutoRotateHelper(
                cl = cl,
                companion = companion,
                hasActiveBr = true,
                existingUserHash = "br_existing_working_01",
                allowReplace = false,
                rotateFn = { rotationsBlocked++ },
                executeAttempt = {
                    callsBlocked++
                    val body = """{"ok":false,"error":"DEVICE_ID_CONFLICT"}"""
                    ctor.newInstance(409, body, newFakeJsonObject(cl, body))
                }
            )
        } catch (err: Throwable) {
            assertEquals(
                "com.teleport.app.ExistingBrAccountReplaceConfirmationRequiredException",
                err.javaClass.name
            )
            caughtConfirmation = true
        }
        assertTrue("409 DEVICE_ID_CONFLICT with active br_ account must require user confirmation", caughtConfirmation)
        assertEquals(0, rotationsBlocked)
        assertEquals(1, callsBlocked)

        // 2. Active br_ account + allowReplace=true (after user confirmation) -> rotates once & succeeds!
        var rotationsConfirmed = 0
        var callsConfirmed = 0
        val confirmedResp = invokeGuardedAutoRotateHelper(
            cl = cl,
            companion = companion,
            hasActiveBr = true,
            existingUserHash = "br_existing_working_01",
            allowReplace = true,
            rotateFn = { rotationsConfirmed++ },
            executeAttempt = { attempt ->
                callsConfirmed++
                if (attempt == 0) {
                    val body = """{"ok":false,"error":"DEVICE_ID_CONFLICT"}"""
                    ctor.newInstance(409, body, newFakeJsonObject(cl, body))
                } else {
                    val body = """{"ok":true,"status":"claimed_lock"}"""
                    ctor.newInstance(200, body, newFakeJsonObject(cl, body))
                }
            }
        )
        val isSuccessful = IsolatedAndroidTestRuntime.findMethod(apiRespClass, "isSuccessful", 0)
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(confirmedResp, isSuccessful) as Boolean)
        assertEquals(1, rotationsConfirmed)
        assertEquals(2, callsConfirmed)
    }

    @Test
    fun hasActiveLocalBrAccountWithLiveKeys_detectsBrAccountAndClearsAfterRotation() {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val vaultClass = cl.loadClass("com.teleport.app.TeleportKeystoreVault")
        val vault = vaultClass.getConstructor(Context::class.java).newInstance(fakeContext)

        val hasActiveBr = IsolatedAndroidTestRuntime.findMethod(vaultClass, "hasActiveLocalBrAccountWithLiveKeys", 0)
        val saveApproved = IsolatedAndroidTestRuntime.findMethod(vaultClass, "saveApprovedPairingMaterial", 7)
        val rotateOnly = IsolatedAndroidTestRuntime.findMethod(vaultClass, "rotateDeviceIdentityOnly", 0)

        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasActiveBr) as Boolean)

        val appKeys = mapOf(1 to ByteArray(32) { 0x11 })
        val userPrivKey = ByteArray(32) { 0x22 }

        // Telegram-bound account (non-br_) with live key -> false
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            vault,
            saveApproved,
            "tg_user_hash_01",
            "tp1s.tg_tok",
            1,
            appKeys,
            userPrivKey,
            null,
            null
        )
        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasActiveBr) as Boolean)

        // Active br_ account with live key -> true
        IsolatedAndroidTestRuntime.invokeUnwrapping(
            vault,
            saveApproved,
            "br_abcdef0123456789abcdef01",
            "tp1s.br_tok",
            1,
            appKeys,
            userPrivKey,
            null,
            null
        )
        assertTrue(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasActiveBr) as Boolean)

        // After rotation, live keys & userHash are cleared -> false
        IsolatedAndroidTestRuntime.invokeUnwrapping(vault, rotateOnly)
        assertFalse(IsolatedAndroidTestRuntime.invokeUnwrapping(vault, hasActiveBr) as Boolean)
    }
}
