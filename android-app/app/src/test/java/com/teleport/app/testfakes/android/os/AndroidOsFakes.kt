package com.teleport.app.testfakes.android.os

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.atomic.AtomicBoolean

class Looper private constructor(val name: String) {
    companion object {
        private val MAIN_LOOPER = Looper("main")
        private val threadLooper = ThreadLocal<Looper?>()

        @JvmStatic
        fun getMainLooper(): Looper = MAIN_LOOPER

        @JvmStatic
        fun myLooper(): Looper? = threadLooper.get()

        @JvmStatic
        fun setCurrentThreadAsMainLooper(isMain: Boolean) {
            if (isMain) {
                threadLooper.set(MAIN_LOOPER)
            } else {
                threadLooper.remove()
            }
        }
    }
}

class Build {
    object VERSION {
        @JvmField
        var SDK_INT: Int = 28
    }

    object VERSION_CODES {
        const val O: Int = 26
        const val Q: Int = 29
        const val S: Int = 31
        const val TIRAMISU: Int = 33
    }
}

class Process {
    companion object {
        @Volatile
        private var currentMyUid: Int = 10_100

        @JvmStatic
        fun myUid(): Int = currentMyUid

        @JvmStatic
        fun setMyUid(uid: Int) {
            currentMyUid = uid
        }

        @JvmStatic
        fun resetMyUid() {
            currentMyUid = 10_100
        }
    }
}

interface IBinder {
    companion object {
        const val FIRST_CALL_TRANSACTION: Int = 0x00000001
        const val INTERFACE_TRANSACTION: Int = 0x5f4e5446
        const val FLAG_ONEWAY: Int = 0x00000001
    }

    fun transact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean
}

open class Binder : IBinder {
    companion object {
        @Volatile
        private var callingUidOverride: Int? = null

        @JvmStatic
        fun getCallingUid(): Int = callingUidOverride ?: Process.myUid()

        @JvmStatic
        fun setCallingUidOverride(uid: Int?) {
            callingUidOverride = uid
        }
    }

    override fun transact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
        data.setDataPosition(0)
        val handled = onTransact(code, data, reply, flags)
        reply?.setDataPosition(0)
        return handled
    }

    open fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
        return false
    }
}

interface Parcelable {
    companion object {
        const val PARCELABLE_WRITE_RETURN_VALUE: Int = 0x0001
    }

    fun writeToParcel(dest: Parcel, flags: Int)

    interface Creator<T> {
        fun createFromParcel(source: Parcel): T
        fun newArray(size: Int): Array<T?>
    }
}

class Parcel private constructor() {
    private data class InterfaceToken(val name: String)
    private object NoExceptionMarker

    private val items = mutableListOf<Any?>()
    private var readIndex = 0

    companion object {
        @JvmStatic
        fun obtain(): Parcel = Parcel()
    }

    private fun nextItem(): Any? {
        if (readIndex >= items.size) {
            throw IndexOutOfBoundsException("Parcel read past end (index=$readIndex, size=${items.size})")
        }
        return items[readIndex++]
    }

    fun setDataPosition(pos: Int) {
        readIndex = pos
    }

    fun writeInterfaceToken(interfaceName: String) {
        items.add(InterfaceToken(interfaceName))
    }

    fun enforceInterface(interfaceName: String) {
        val next = nextItem()
        if (next !is InterfaceToken || next.name != interfaceName) {
            throw SecurityException("Binder invocation to an incorrect interface (expected $interfaceName)")
        }
    }

    fun writeNoException() {
        items.add(NoExceptionMarker)
    }

    fun readException() {
        val next = nextItem()
        if (next is Exception) {
            throw next
        }
        if (next !== NoExceptionMarker) {
            throw IllegalStateException("Expected exception marker in Parcel, found: $next")
        }
    }

    fun writeInt(value: Int) {
        items.add(value)
    }

    fun readInt(): Int {
        return nextItem() as Int
    }

    fun writeString(value: String?) {
        items.add(value)
    }

    fun readString(): String? {
        return nextItem() as String?
    }

    fun writeParcelableObject(obj: Any?) {
        items.add(obj)
    }

    fun readParcelableObject(): Any? {
        return nextItem()
    }

    fun recycle() {
        items.clear()
        readIndex = 0
    }
}

class ParcelFileDescriptor private constructor(
    internal val inputStream: InputStream?,
    internal val outputStream: OutputStream?
) : Parcelable, java.io.Closeable {

    private val closed = AtomicBoolean(false)
    @Volatile
    private var transferredToParcel = false

    companion object {
        const val PARCELABLE_WRITE_RETURN_VALUE: Int = Parcelable.PARCELABLE_WRITE_RETURN_VALUE

        @Volatile
        private var queuedCustomStreams: Pair<InputStream, OutputStream>? = null

        @JvmStatic
        fun setNextPipeStreams(input: InputStream?, output: OutputStream?) {
            queuedCustomStreams = if (input != null && output != null) {
                Pair(input, output)
            } else {
                null
            }
        }

        @JvmStatic
        fun createPipe(): Array<ParcelFileDescriptor> {
            val custom = queuedCustomStreams
            if (custom != null) {
                queuedCustomStreams = null
                return arrayOf(
                    ParcelFileDescriptor(custom.first, null),
                    ParcelFileDescriptor(null, custom.second)
                )
            }
            val pis = PipedInputStream(32 * 1024)
            val pos = PipedOutputStream(pis)
            return arrayOf(
                ParcelFileDescriptor(pis, null),
                ParcelFileDescriptor(null, pos)
            )
        }

        @JvmField
        val CREATOR: Parcelable.Creator<ParcelFileDescriptor> =
            object : Parcelable.Creator<ParcelFileDescriptor> {
                override fun createFromParcel(source: Parcel): ParcelFileDescriptor {
                    return source.readParcelableObject() as ParcelFileDescriptor
                }

                override fun newArray(size: Int): Array<ParcelFileDescriptor?> {
                    return arrayOfNulls(size)
                }
            }
    }

    fun isClosed(): Boolean = closed.get()

    override fun writeToParcel(dest: Parcel, flags: Int) {
        // Duplicate/transfer stream ownership into the returned client handle so that
        // closing the server's readFd in `finally` does not prematurely close the client's pipe.
        val transferred = ParcelFileDescriptor(inputStream, outputStream)
        dest.writeParcelableObject(transferred)
        if ((flags and PARCELABLE_WRITE_RETURN_VALUE) != 0) {
            transferredToParcel = true
        }
    }

    @Throws(IOException::class)
    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        if (transferredToParcel) return
        var firstErr: IOException? = null
        try {
            inputStream?.close()
        } catch (e: IOException) {
            firstErr = e
        }
        try {
            outputStream?.close()
        } catch (e: IOException) {
            if (firstErr == null) firstErr = e
        }
        if (firstErr != null) throw firstErr
    }

    class AutoCloseInputStream(private val pfd: ParcelFileDescriptor) : InputStream() {
        private val delegate: InputStream = pfd.inputStream
            ?: throw IOException("ParcelFileDescriptor has no readable InputStream")

        override fun read(): Int = delegate.read()

        override fun read(b: ByteArray): Int = delegate.read(b)

        override fun read(b: ByteArray, off: Int, len: Int): Int = delegate.read(b, off, len)

        override fun close() {
            try {
                delegate.close()
            } finally {
                pfd.close()
            }
        }
    }

    class AutoCloseOutputStream(private val pfd: ParcelFileDescriptor) : OutputStream() {
        private val delegate: OutputStream = pfd.outputStream
            ?: throw IOException("ParcelFileDescriptor has no writable OutputStream")

        override fun write(b: Int) {
            delegate.write(b)
        }

        override fun write(b: ByteArray) {
            delegate.write(b)
        }

        override fun write(b: ByteArray, off: Int, len: Int) {
            delegate.write(b, off, len)
        }

        override fun flush() {
            delegate.flush()
        }

        override fun close() {
            try {
                delegate.close()
            } finally {
                pfd.close()
            }
        }
    }
}

class StatFs(private val path: String) {
    companion object {
        @Volatile
        private var availableBytesOverride: Long? = null

        @JvmStatic
        fun setAvailableBytesOverride(bytes: Long?) {
            availableBytesOverride = bytes
        }
    }

    val availableBytes: Long
        get() {
            availableBytesOverride?.let { return it }
            val usable = java.io.File(path).usableSpace
            return if (usable > 0L) usable else 4L * 1024L * 1024L * 1024L
        }
}

