package com.teleport.app

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Parcel
import android.os.ParcelFileDescriptor
import android.os.Process
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.Arrays
import java.util.concurrent.Executors

/**
 * Non-exported Bound Service (`android:exported="false"`) living in the main app process.
 *
 * Transfers ephemeral playback payloads (containing `media_master_key` / stream metadata) into the
 * isolated `:player` process (`PlayerActivity`) strictly via:
 * 1. UID verification (`Binder.getCallingUid() == Process.myUid()`),
 * 2. One-time constant-time session token verification (`MessageDigest.isEqual`),
 * 3. An anonymous `ParcelFileDescriptor.createPipe()` stream (never `Intent` extras / `Bundle` / disk),
 * 4. Immediate zeroization of the payload `ByteArray` upon consumption or expiry.
 */
class PlaybackSessionBridgeService : Service() {

    companion object {
        const val DESCRIPTOR = "com.teleport.app.IPlaybackSessionBridge"
        const val ACTION_DEVICE_REVOKED = "com.teleport.app.action.DEVICE_REVOKED"
        const val TRANSACTION_OPEN_PAYLOAD_PIPE = IBinder.FIRST_CALL_TRANSACTION + 1
        const val TRANSACTION_CLEAR_PAYLOAD = IBinder.FIRST_CALL_TRANSACTION + 2
        const val MAX_PAYLOAD_BYTES = 256 * 1024 // 256 KiB hard cap
        private const val PAYLOAD_TTL_MS = 60_000L

        private val lock = Any()
        private var activeTokenBytes: ByteArray? = null
        private var activePayloadBytes: ByteArray? = null
        private var activeExpiresAtMs: Long = 0L

        private val pipeWriterExecutor = Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "tp-playback-pipe-writer").apply { isDaemon = true }
        }

        internal fun registerPlaybackPayload(payloadJson: String): String {
            val payloadBytes = payloadJson.toByteArray(Charsets.UTF_8)
            require(payloadBytes.isNotEmpty() && payloadBytes.size <= MAX_PAYLOAD_BYTES) {
                "Playback payload exceeds safe size bounds (${payloadBytes.size} B)"
            }
            val token = TeleportCrypto.bytesToHex(TeleportCrypto.randomBytes(16))
            val tokenBytes = token.toByteArray(Charsets.UTF_8)
            synchronized(lock) {
                zeroizeActiveLocked()
                activeTokenBytes = tokenBytes
                activePayloadBytes = payloadBytes
                activeExpiresAtMs = System.currentTimeMillis() + PAYLOAD_TTL_MS
            }
            return token
        }

        internal fun clearPlaybackPayload(token: String?) {
            val candidate = token?.toByteArray(Charsets.UTF_8)
            synchronized(lock) {
                val current = activeTokenBytes
                if (candidate == null || (current != null && MessageDigest.isEqual(current, candidate))) {
                    zeroizeActiveLocked()
                }
            }
            candidate?.let { Arrays.fill(it, 0.toByte()) }
        }

        private fun consumePlaybackPayloadBytes(token: String?): ByteArray? {
            if (token.isNullOrBlank()) return null
            val candidate = token.toByteArray(Charsets.UTF_8)
            return try {
                synchronized(lock) {
                    val currentToken = activeTokenBytes ?: return null
                    if (System.currentTimeMillis() > activeExpiresAtMs) {
                        zeroizeActiveLocked()
                        return null
                    }
                    if (!MessageDigest.isEqual(currentToken, candidate)) {
                        return null
                    }
                    val payload = activePayloadBytes
                    activePayloadBytes = null
                    activeTokenBytes?.let { Arrays.fill(it, 0.toByte()) }
                    activeTokenBytes = null
                    activeExpiresAtMs = 0L
                    payload
                }
            } finally {
                Arrays.fill(candidate, 0.toByte())
            }
        }

        private fun zeroizeActiveLocked() {
            activeTokenBytes?.let { Arrays.fill(it, 0.toByte()) }
            activePayloadBytes?.let { Arrays.fill(it, 0.toByte()) }
            activeTokenBytes = null
            activePayloadBytes = null
            activeExpiresAtMs = 0L
        }

        /**
         * Client helper invoked inside `:player` (`PlayerActivity`) over the bound `IBinder`.
         * Receives the one-time anonymous pipe read-end FD, reads bounded UTF-8 bytes, and closes immediately.
         */
        @Throws(IOException::class)
        internal fun fetchPayloadViaPipe(binder: IBinder, token: String): ByteArray? {
            val data = Parcel.obtain()
            val reply = Parcel.obtain()
            var readFd: ParcelFileDescriptor? = null
            try {
                data.writeInterfaceToken(DESCRIPTOR)
                data.writeString(token)
                val ok = binder.transact(TRANSACTION_OPEN_PAYLOAD_PIPE, data, reply, 0)
                if (!ok) return null
                reply.readException()
                val hasFd = reply.readInt() != 0
                if (!hasFd) return null
                readFd = ParcelFileDescriptor.CREATOR.createFromParcel(reply)
                return readBoundedPipeBytes(readFd)
            } finally {
                try {
                    readFd?.close()
                } catch (_e: Exception) {}
                data.recycle()
                reply.recycle()
            }
        }

        internal fun clearPayloadRemote(binder: IBinder, token: String?) {
            val data = Parcel.obtain()
            val reply = Parcel.obtain()
            try {
                data.writeInterfaceToken(DESCRIPTOR)
                data.writeString(token)
                binder.transact(TRANSACTION_CLEAR_PAYLOAD, data, reply, IBinder.FLAG_ONEWAY)
            } catch (_e: Exception) {
            } finally {
                data.recycle()
                reply.recycle()
            }
        }

        private class ZeroizingByteArrayOutputStream(initialCapacity: Int = 8 * 1024) : ByteArrayOutputStream(initialCapacity) {
            fun zeroize() {
                Arrays.fill(buf, 0.toByte())
                count = 0
            }
        }

        @Throws(IOException::class)
        private fun readBoundedPipeBytes(pfd: ParcelFileDescriptor): ByteArray {
            val out = ZeroizingByteArrayOutputStream()
            val buf = ByteArray(8 * 1024)
            var total = 0
            try {
                ParcelFileDescriptor.AutoCloseInputStream(pfd).use { input ->
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_PAYLOAD_BYTES) {
                            throw IOException("Playback pipe payload exceeds $MAX_PAYLOAD_BYTES bytes")
                        }
                        out.write(buf, 0, read)
                    }
                }
                return out.toByteArray()
            } finally {
                Arrays.fill(buf, 0.toByte())
                out.zeroize()
            }
        }

        internal fun writePayloadOverPipe(
            payloadBytes: ByteArray,
            replyParcel: Parcel,
            executor: java.util.concurrent.Executor = pipeWriterExecutor
        ) {
            var readFd: ParcelFileDescriptor? = null
            var writeFd: ParcelFileDescriptor? = null
            var writerDispatched = false
            try {
                val pipe = ParcelFileDescriptor.createPipe()
                readFd = pipe[0]
                writeFd = pipe[1]
                val targetWriteFd = writeFd
                executor.execute {
                    try {
                        ParcelFileDescriptor.AutoCloseOutputStream(targetWriteFd).use { os ->
                            os.write(payloadBytes)
                            os.flush()
                        }
                    } catch (_e: Exception) {
                        try {
                            targetWriteFd.close()
                        } catch (_ce: Exception) {}
                    } finally {
                        Arrays.fill(payloadBytes, 0.toByte())
                    }
                }
                writerDispatched = true
                replyParcel.writeInt(1)
                readFd.writeToParcel(replyParcel, ParcelFileDescriptor.PARCELABLE_WRITE_RETURN_VALUE)
            } finally {
                try {
                    readFd?.close()
                } catch (_e: Exception) {}
                if (!writerDispatched) {
                    try {
                        writeFd?.close()
                    } catch (_e: Exception) {}
                    Arrays.fill(payloadBytes, 0.toByte())
                }
            }
        }
    }

    private val binder = object : Binder() {
        override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
            if (code == INTERFACE_TRANSACTION) {
                reply?.writeString(DESCRIPTOR)
                return true
            }
            if (code != TRANSACTION_OPEN_PAYLOAD_PIPE && code != TRANSACTION_CLEAR_PAYLOAD) {
                return super.onTransact(code, data, reply, flags)
            }

            // Mandatory UID check: strictly reject any cross-app caller
            if (getCallingUid() != Process.myUid()) {
                throw SecurityException("Unauthorized IPC caller UID for PlaybackSessionBridgeService")
            }

            data.enforceInterface(DESCRIPTOR)
            return when (code) {
                TRANSACTION_OPEN_PAYLOAD_PIPE -> {
                    val replyParcel = reply ?: return false
                    val token = data.readString()
                    val payloadBytes = consumePlaybackPayloadBytes(token)
                    replyParcel.writeNoException()
                    if (payloadBytes == null || payloadBytes.isEmpty()) {
                        if (payloadBytes != null) Arrays.fill(payloadBytes, 0.toByte())
                        replyParcel.writeInt(0)
                        return true
                    }
                    writePayloadOverPipe(payloadBytes, replyParcel)
                    true
                }

                TRANSACTION_CLEAR_PAYLOAD -> {
                    val token = data.readString()
                    clearPlaybackPayload(token)
                    true
                }

                else -> false
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onDestroy() {
        synchronized(lock) {
            zeroizeActiveLocked()
        }
        super.onDestroy()
    }
}
