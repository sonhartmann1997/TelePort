package com.teleport.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runtime JVM unit tests for `PlaybackSessionBridgeService`:
 * 1. Unauthorized IPC caller (`Binder.getCallingUid() != Process.myUid()`) strictly throws
 *    `SecurityException` without consuming or clearing the active payload.
 * 2. Hard cap `MAX_PAYLOAD_BYTES` (256 KiB) enforced on both `registerPlaybackPayload` and
 *    pipe reader (`fetchPayloadViaPipe` / `readBoundedPipeBytes`).
 * 3. One-shot token redemption: wrong token does not consume; valid token succeeds once;
 *    second redemption with the same token returns `null`.
 * 4. Reader abort (`EPIPE`) triggers writer catch/close and unconditionally zeroizes the
 *    in-flight `payloadBytes` array inside `finally`.
 */
class PlaybackSessionBridgeServiceTest {

    @Before
    fun setUp() {
        IsolatedAndroidTestRuntime.ensureConscryptInstalled()
    }

    private fun newFixture(): BridgeFixture {
        val cl = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val serviceClass = cl.loadClass("com.teleport.app.PlaybackSessionBridgeService")
        val service = serviceClass.getDeclaredConstructor().newInstance()
        val intentClass = cl.loadClass("android.content.Intent")
        val onBind = IsolatedAndroidTestRuntime.findMethodByTypes(serviceClass, "onBind", intentClass)
        val binder = IsolatedAndroidTestRuntime.invokeUnwrapping(service, onBind, null)!!
        val companion = IsolatedAndroidTestRuntime.getCompanion(serviceClass)
        val binderClass = cl.loadClass("android.os.Binder")
        val iBinderClass = cl.loadClass("android.os.IBinder")
        val processClass = cl.loadClass("android.os.Process")
        val parcelClass = cl.loadClass("android.os.Parcel")
        val pfdClass = cl.loadClass("android.os.ParcelFileDescriptor")

        return BridgeFixture(
            cl = cl,
            serviceClass = serviceClass,
            service = service,
            companion = companion,
            binder = binder,
            binderClass = binderClass,
            iBinderClass = iBinderClass,
            processClass = processClass,
            parcelClass = parcelClass,
            pfdClass = pfdClass
        )
    }

    private class BridgeFixture(
        val cl: ClassLoader,
        val serviceClass: Class<*>,
        val service: Any,
        val companion: Any,
        val binder: Any,
        val binderClass: Class<*>,
        val iBinderClass: Class<*>,
        val processClass: Class<*>,
        val parcelClass: Class<*>,
        val pfdClass: Class<*>
    ) {
        val descriptor: String = serviceClass.getDeclaredField("DESCRIPTOR").get(null) as String
        val txOpenPipe: Int = serviceClass.getDeclaredField("TRANSACTION_OPEN_PAYLOAD_PIPE").getInt(null)
        val txClear: Int = serviceClass.getDeclaredField("TRANSACTION_CLEAR_PAYLOAD").getInt(null)
        val maxPayloadBytes: Int = serviceClass.getDeclaredField("MAX_PAYLOAD_BYTES").getInt(null)

        fun registerPayload(json: String): String {
            val m = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "registerPlaybackPayload", 1)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(companion, m, json) as String
        }

        fun fetchPayloadViaPipe(token: String): ByteArray? {
            val m = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "fetchPayloadViaPipe", 2)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(companion, m, binder, token) as ByteArray?
        }

        fun clearPayloadRemote(token: String?) {
            val m = IsolatedAndroidTestRuntime.findMethod(companion.javaClass, "clearPayloadRemote", 2)
            IsolatedAndroidTestRuntime.invokeUnwrapping(companion, m, binder, token)
        }

        fun setMyUid(uid: Int) {
            val m = IsolatedAndroidTestRuntime.findMethod(processClass, "setMyUid", 1)
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, m, uid)
        }

        fun setCallingUid(uid: Int?) {
            val m = IsolatedAndroidTestRuntime.findMethod(binderClass, "setCallingUidOverride", 1)
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, m, uid)
        }

        fun setNextPipeStreams(input: InputStream?, output: OutputStream?) {
            val m = IsolatedAndroidTestRuntime.findMethod(pfdClass, "setNextPipeStreams", 2)
            IsolatedAndroidTestRuntime.invokeUnwrapping(null, m, input, output)
        }

        fun getActivePayloadBytesRef(): ByteArray? {
            val f = serviceClass.getDeclaredField("activePayloadBytes")
            f.isAccessible = true
            return f.get(null) as ByteArray?
        }

        fun getActiveTokenBytesRef(): ByteArray? {
            val f = serviceClass.getDeclaredField("activeTokenBytes")
            f.isAccessible = true
            return f.get(null) as ByteArray?
        }

        fun obtainParcel(): Any {
            val m = IsolatedAndroidTestRuntime.findMethod(parcelClass, "obtain", 0)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(null, m)!!
        }

        fun transact(code: Int, data: Any, reply: Any?, flags: Int): Boolean {
            val m = IsolatedAndroidTestRuntime.findMethod(iBinderClass, "transact", 4)
            return IsolatedAndroidTestRuntime.invokeUnwrapping(binder, m, code, data, reply, flags) as Boolean
        }
    }

    @Test
    fun testRejectsUnauthorizedCallingUidForOpenAndClearWithoutConsumingPayload() {
        val fx = newFixture()
        fx.setMyUid(10_200)
        fx.setCallingUid(10_200)

        val payloadJson = "{\"media_id\":\"m_550\",\"stream_mode\":\"slab_v2\"}"
        val token = fx.registerPayload(payloadJson)

        // Switch to an unauthorized cross-app caller UID
        fx.setCallingUid(10_999)

        // (a) TRANSACTION_OPEN_PAYLOAD_PIPE must throw SecurityException
        try {
            fx.fetchPayloadViaPipe(token)
            fail("Expected SecurityException when callingUid != myUid on OPEN_PAYLOAD_PIPE")
        } catch (t: Throwable) {
            assertTrue("Expected SecurityException, got ${t.javaClass.name}", t is SecurityException)
            assertTrue(
                "Error message should indicate unauthorized caller UID",
                t.message.orEmpty().contains("Unauthorized IPC caller UID")
            )
        }

        // (b) Direct TRANSACTION_CLEAR_PAYLOAD must also throw SecurityException
        val data = fx.obtainParcel()
        val reply = fx.obtainParcel()
        val writeToken = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "writeInterfaceToken", 1)
        val writeString = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "writeString", 1)
        IsolatedAndroidTestRuntime.invokeUnwrapping(data, writeToken, fx.descriptor)
        IsolatedAndroidTestRuntime.invokeUnwrapping(data, writeString, token)
        try {
            fx.transact(fx.txClear, data, reply, 0)
            fail("Expected SecurityException when callingUid != myUid on CLEAR_PAYLOAD")
        } catch (t: Throwable) {
            assertTrue("Expected SecurityException, got ${t.javaClass.name}", t is SecurityException)
        }

        // (c) clearPayloadRemote must not clear active payload when called by unauthorized UID
        fx.clearPayloadRemote(token)

        // (d) Authorized caller (same UID) can still redeem the untouched payload exactly once
        fx.setCallingUid(10_200)
        val redeemed = fx.fetchPayloadViaPipe(token)
        assertNotNull("Authorized caller must still receive intact payload", redeemed)
        assertArrayEquals(payloadJson.toByteArray(Charsets.UTF_8), redeemed)
    }

    @Test
    fun testRejectsExceedingMaxPayloadBytesOnRegisterAndPipeRead() {
        val fx = newFixture()
        assertEquals(256 * 1024, fx.maxPayloadBytes)

        // (a) registerPlaybackPayload rejects empty payload
        try {
            fx.registerPayload("")
            fail("Expected IllegalArgumentException for empty payload")
        } catch (t: Throwable) {
            assertTrue("Expected IllegalArgumentException, got ${t.javaClass.name}", t is IllegalArgumentException)
        }

        // (b) registerPlaybackPayload rejects MAX_PAYLOAD_BYTES + 1
        val oversizedJson = "a".repeat(fx.maxPayloadBytes + 1)
        try {
            fx.registerPayload(oversizedJson)
            fail("Expected IllegalArgumentException when payload exceeds MAX_PAYLOAD_BYTES")
        } catch (t: Throwable) {
            assertTrue("Expected IllegalArgumentException, got ${t.javaClass.name}", t is IllegalArgumentException)
        }

        // (c) Exact MAX_PAYLOAD_BYTES boundary is accepted and roundtrips intact over the pipe
        val exactMaxJson = "b".repeat(fx.maxPayloadBytes)
        val exactToken = fx.registerPayload(exactMaxJson)
        val exactOut = fx.fetchPayloadViaPipe(exactToken)
        assertNotNull(exactOut)
        assertEquals(fx.maxPayloadBytes, exactOut!!.size)
        assertArrayEquals(exactMaxJson.toByteArray(Charsets.UTF_8), exactOut)

        // (d) Pipe reader (`fetchPayloadViaPipe` / `readBoundedPipeBytes`) rejects stream > MAX_PAYLOAD_BYTES
        val smallToken = fx.registerPayload("{\"media_id\":\"m_900\"}")
        val hostileOversizedBytes = ByteArray(fx.maxPayloadBytes + 1) { 'z'.code.toByte() }
        fx.setNextPipeStreams(
            ByteArrayInputStream(hostileOversizedBytes),
            ByteArrayOutputStream()
        )
        try {
            fx.fetchPayloadViaPipe(smallToken)
            fail("Expected IOException when pipe stream exceeds MAX_PAYLOAD_BYTES")
        } catch (t: Throwable) {
            assertTrue("Expected IOException, got ${t.javaClass.name}", t is IOException)
            assertTrue(
                "Exception message should report MAX_PAYLOAD_BYTES bound",
                t.message.orEmpty().contains("${fx.maxPayloadBytes}")
            )
        } finally {
            fx.setNextPipeStreams(null, null)
        }
    }

    @Test
    fun testOneShotTokenDoubleRedemptionReturnsNull() {
        val fx = newFixture()
        val payloadJson = "{\"media_id\":\"m_603\",\"slot_count\":4}"
        val token = fx.registerPayload(payloadJson)

        // Wrong token must fail cleanly without consuming the active payload
        val wrongResult = fx.fetchPayloadViaPipe("00000000000000000000000000000000")
        assertNull("Wrong token must return null", wrongResult)

        // First redemption with the valid token succeeds
        val first = fx.fetchPayloadViaPipe(token)
        assertNotNull("First valid redemption must return payload bytes", first)
        assertArrayEquals(payloadJson.toByteArray(Charsets.UTF_8), first)

        // Second redemption with the same one-shot token MUST return null
        val second = fx.fetchPayloadViaPipe(token)
        assertNull("Second redemption of the same one-shot token must be rejected", second)
        assertNull("Active payload reference must be cleared after redemption", fx.getActivePayloadBytesRef())
        assertNull("Active token reference must be cleared after redemption", fx.getActiveTokenBytesRef())
    }

    @Test
    fun testReaderAbortTriggersEpipeAndZeroizesPayloadInFinally() {
        val fx = newFixture()
        val payloadJson = "{\"media_id\":\"m_777\",\"check\":\"epipe_zeroize_verification_payload\"}"
        val token = fx.registerPayload(payloadJson)

        // Capture direct reference to the exact ByteArray passed into pipeWriterExecutor
        val payloadRef = fx.getActivePayloadBytesRef()
        assertNotNull("Expected activePayloadBytes reference before consumption", payloadRef)
        assertTrue(
            "Payload buffer must initially contain non-zero bytes",
            payloadRef!!.any { it != 0.toByte() }
        )

        val readerClosedLatch = CountDownLatch(1)
        val writerHitEpipe = AtomicBoolean(false)
        val writerClosed = AtomicBoolean(false)

        val abortingReadStream = object : InputStream() {
            override fun read(): Int = -1
            override fun close() {
                readerClosedLatch.countDown()
            }
        }

        val epipeWriteStream = object : OutputStream() {
            private fun failOnReaderAbort() {
                if (!readerClosedLatch.await(5, TimeUnit.SECONDS)) {
                    throw IOException("Timed out waiting for reader abort")
                }
                writerHitEpipe.set(true)
                throw IOException("Broken pipe (EPIPE)")
            }

            override fun write(b: Int) {
                failOnReaderAbort()
            }

            override fun write(b: ByteArray) {
                failOnReaderAbort()
            }

            override fun write(b: ByteArray, off: Int, len: Int) {
                failOnReaderAbort()
            }

            override fun close() {
                writerClosed.set(true)
            }
        }

        fx.setNextPipeStreams(abortingReadStream, epipeWriteStream)

        val data = fx.obtainParcel()
        val reply = fx.obtainParcel()
        val writeInterfaceToken = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "writeInterfaceToken", 1)
        val writeString = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "writeString", 1)
        val readException = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "readException", 0)
        val readInt = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "readInt", 0)
        val recycle = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "recycle", 0)

        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(data, writeInterfaceToken, fx.descriptor)
            IsolatedAndroidTestRuntime.invokeUnwrapping(data, writeString, token)
            val ok = fx.transact(fx.txOpenPipe, data, reply, 0)
            assertTrue("OPEN_PAYLOAD_PIPE transaction should succeed", ok)
            IsolatedAndroidTestRuntime.invokeUnwrapping(reply, readException)
            assertEquals(1, IsolatedAndroidTestRuntime.invokeUnwrapping(reply, readInt) as Int)

            // Retrieve client read-end FD and immediately close/abort it without reading
            val creator = fx.pfdClass.getDeclaredField("CREATOR").get(null)
            val createFromParcel = IsolatedAndroidTestRuntime.findMethod(creator.javaClass, "createFromParcel", 1)
            val clientReadFd = IsolatedAndroidTestRuntime.invokeUnwrapping(creator, createFromParcel, reply)!!
            val closeFd = IsolatedAndroidTestRuntime.findMethod(fx.pfdClass, "close", 0)
            IsolatedAndroidTestRuntime.invokeUnwrapping(clientReadFd, closeFd)

            // Wait for pipeWriterExecutor to observe EPIPE, close writeFd, and zeroize payloadRef in finally
            val deadlineNanos = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (System.nanoTime() < deadlineNanos) {
                if (writerHitEpipe.get() && writerClosed.get() && payloadRef.all { it == 0.toByte() }) {
                    break
                }
                Thread.sleep(10L)
            }

            assertTrue("Writer thread must observe EPIPE when reader aborts", writerHitEpipe.get())
            assertTrue("Writer thread must close writeFd on EPIPE", writerClosed.get())
            assertTrue(
                "In-flight payloadBytes buffer MUST be fully zeroized in finally block after EPIPE",
                payloadRef.all { it == 0.toByte() }
            )
            assertNull("Active payload slot must remain cleared", fx.getActivePayloadBytesRef())
            assertNull("Active token slot must remain cleared", fx.getActiveTokenBytesRef())
        } finally {
            fx.setNextPipeStreams(null, null)
            IsolatedAndroidTestRuntime.invokeUnwrapping(data, recycle)
            IsolatedAndroidTestRuntime.invokeUnwrapping(reply, recycle)
        }
    }

    @Test
    fun testWritePayloadOverPipeRejectsExecutorClosesBothFdsAndZeroizesPayload() {
        val fx = newFixture()
        val payloadBytes = "{\"media_id\":\"m_999\",\"secret\":\"must_zeroize_on_reject\"}".toByteArray(Charsets.UTF_8)
        assertTrue(payloadBytes.any { it != 0.toByte() })

        val readStreamClosed = AtomicBoolean(false)
        val writeStreamClosed = AtomicBoolean(false)
        val trackingIn = object : InputStream() {
            override fun read(): Int = -1
            override fun close() {
                readStreamClosed.set(true)
            }
        }
        val trackingOut = object : OutputStream() {
            override fun write(b: Int) {}
            override fun close() {
                writeStreamClosed.set(true)
            }
        }

        fx.setNextPipeStreams(trackingIn, trackingOut)
        val reply = fx.obtainParcel()
        val recycle = IsolatedAndroidTestRuntime.findMethod(fx.parcelClass, "recycle", 0)
        val writePayloadMethod = IsolatedAndroidTestRuntime.findMethod(
            fx.companion.javaClass,
            "writePayloadOverPipe",
            3
        )
        val rejectingExecutor = Executor {
            throw RejectedExecutionException("pipe writer pool saturated")
        }

        try {
            try {
                IsolatedAndroidTestRuntime.invokeUnwrapping(
                    fx.companion,
                    writePayloadMethod,
                    payloadBytes,
                    reply,
                    rejectingExecutor
                )
                fail("Expected RejectedExecutionException when executor rejects pipe writer task")
            } catch (t: Throwable) {
                assertTrue(
                    "Expected RejectedExecutionException, got ${t.javaClass.name}",
                    t is RejectedExecutionException
                )
            }

            assertTrue("readFd must be closed in finally when executor fails", readStreamClosed.get())
            assertTrue("writeFd must be closed in finally when executor fails", writeStreamClosed.get())
            assertTrue(
                "payloadBytes must be zeroized in finally when executor rejects task",
                payloadBytes.all { it == 0.toByte() }
            )
        } finally {
            fx.setNextPipeStreams(null, null)
            IsolatedAndroidTestRuntime.invokeUnwrapping(reply, recycle)
        }
    }
}
