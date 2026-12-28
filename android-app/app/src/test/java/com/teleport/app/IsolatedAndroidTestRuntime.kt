package com.teleport.app

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.content.res.Resources
import org.conscrypt.Conscrypt
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Method
import java.nio.file.Files
import java.security.Key
import java.security.KeyStore
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

/**
 * Zero-dependency JVM test runtime for Android-coupled TelePort classes (`TeleportKeystoreVault`,
 * `PlaybackSessionBridgeService`, `TeleportLocalCatalogDb`).
 *
 * Keeps `android.content.Context` in the parent classloader so third-party libraries (e.g. Coil)
 * never hit classloader VerifyErrors, while loading `com.teleport.app.*`, `androidx.sqlite.db.*`,
 * `net.zetetic.*`, and stripped `com.teleport.app.testfakes.*` classes in an isolated child-first
 * classloader using pure JVMS §4.4 constant-pool rewriting.
 */
object IsolatedAndroidTestRuntime {

    private const val FAKE_INTERNAL_PREFIX = "com/teleport/app/testfakes/"
    private const val FAKE_DOTTED_PREFIX = "com.teleport.app.testfakes."

    fun ensureConscryptInstalled() {
        if (Security.getProvider("Conscrypt") == null) {
            Security.insertProviderAt(Conscrypt.newProvider(), 1)
        }
    }

    fun newIsolatedClassLoader(buildTimestampOverrideMs: Long? = null): IsolatedAndroidClassLoader {
        return IsolatedAndroidClassLoader(
            parent = IsolatedAndroidTestRuntime::class.java.classLoader
                ?: ClassLoader.getSystemClassLoader(),
            buildTimestampOverrideMs = buildTimestampOverrideMs
        )
    }

    fun createFakeContext(baseDir: File): TestFakeContext {
        val unsafeClass = Class.forName("sun.misc.Unsafe")
        val theUnsafeField = unsafeClass.getDeclaredField("theUnsafe")
        theUnsafeField.isAccessible = true
        val unsafe = theUnsafeField.get(null)
        val allocateInstance = unsafeClass.getMethod("allocateInstance", Class::class.java)
        val ctx = allocateInstance.invoke(unsafe, TestFakeContext::class.java) as TestFakeContext
        ctx.initDirs(baseDir)
        return ctx
    }

    fun createTempDir(prefix: String): File {
        return Files.createTempDirectory(prefix).toFile()
    }

    fun deleteRecursivelyQuietly(dir: File?) {
        if (dir == null || !dir.exists()) return
        try {
            dir.deleteRecursively()
        } catch (_e: Exception) {
        }
    }

    fun getCompanion(clazz: Class<*>): Any {
        val f = clazz.getDeclaredField("Companion")
        f.isAccessible = true
        return f.get(null)
    }

    fun findMethod(clazz: Class<*>, baseName: String, paramCount: Int): Method {
        var cur: Class<*>? = clazz
        while (cur != null) {
            val found = cur.declaredMethods.firstOrNull { m ->
                !m.isSynthetic &&
                    !m.name.contains("\$lambda\$") &&
                    !m.name.endsWith("\$default") &&
                    (m.name == baseName || m.name.startsWith("$baseName$")) &&
                    m.parameterCount == paramCount
            }
            if (found != null) {
                found.isAccessible = true
                return found
            }
            cur = cur.superclass
        }
        throw NoSuchMethodException("Method '$baseName' with $paramCount params not found on ${clazz.name}")
    }

    fun findMethodByTypes(clazz: Class<*>, baseName: String, vararg paramTypes: Class<*>): Method {
        var cur: Class<*>? = clazz
        while (cur != null) {
            val found = cur.declaredMethods.firstOrNull { m ->
                !m.isSynthetic &&
                    !m.name.contains("\$lambda\$") &&
                    !m.name.endsWith("\$default") &&
                    (m.name == baseName || m.name.startsWith("$baseName$")) &&
                    m.parameterTypes.contentEquals(paramTypes)
            }
            if (found != null) {
                found.isAccessible = true
                return found
            }
            cur = cur.superclass
        }
        throw NoSuchMethodException(
            "Method '$baseName(${paramTypes.joinToString { it.name }})' not found on ${clazz.name}"
        )
    }

    fun invokeUnwrapping(target: Any?, method: Method, vararg args: Any?): Any? {
        return try {
            method.invoke(target, *args)
        } catch (ite: InvocationTargetException) {
            throw ite.targetException ?: ite
        }
    }

    class TestFakeContext : ContextWrapper(null) {
        private lateinit var noBackupDir: File
        private lateinit var filesDirFile: File
        private lateinit var cacheDirFile: File
        lateinit var packageNameOverride: String
        lateinit var systemServices: MutableMap<String, Any>
        lateinit var grantedPermissions: MutableSet<String>

        fun initDirs(baseDir: File) {
            noBackupDir = File(baseDir, "no_backup").apply { mkdirs() }
            filesDirFile = File(baseDir, "files").apply { mkdirs() }
            cacheDirFile = File(baseDir, "cache").apply { mkdirs() }
            packageNameOverride = "com.teleport.app"
            systemServices = HashMap()
            grantedPermissions = HashSet()
        }

        override fun getApplicationContext(): Context = this
        override fun getPackageName(): String = packageNameOverride
        override fun getNoBackupFilesDir(): File = noBackupDir
        override fun getFilesDir(): File = filesDirFile
        override fun getCacheDir(): File = cacheDirFile

        override fun getSystemService(name: String): Any? = systemServices[name]

        override fun checkSelfPermission(permission: String): Int {
            return if (grantedPermissions.contains(permission)) 0 else -1
        }

        override fun getSharedPreferences(name: String?, mode: Int): SharedPreferences {
            throw UnsupportedOperationException("SharedPreferences unavailable in JVM unit test")
        }

        override fun getResources(): Resources {
            throw UnsupportedOperationException("Resources unavailable in JVM unit test")
        }
    }

    class IsolatedAndroidClassLoader(
        parent: ClassLoader,
        private val buildTimestampOverrideMs: Long? = null
    ) : ClassLoader(parent) {

        private val originalBuildTimestampMs: Long = BuildConfig.BUILD_TIMESTAMP_MS

        override fun loadClass(name: String, resolve: Boolean): Class<*> {
            synchronized(this) {
                findLoadedClass(name)?.let { loaded ->
                    if (resolve) resolveClass(loaded)
                    return loaded
                }

                if (shouldDelegateDirectlyToParent(name)) {
                    val parentClass = parent.loadClass(name)
                    if (resolve) resolveClass(parentClass)
                    return parentClass
                }

                val fakeResourcePath = "$FAKE_INTERNAL_PREFIX${name.replace('.', '/')}.class"
                parent.getResourceAsStream(fakeResourcePath)?.use { stream ->
                    val raw = stream.readBytes()
                    val patched = ClassFilePatcher.patch(
                        rawBytes = raw,
                        stripInternalPrefix = FAKE_INTERNAL_PREFIX,
                        stripDottedPrefix = FAKE_DOTTED_PREFIX
                    )
                    val defined = defineClass(name, patched, 0, patched.size)
                    if (resolve) resolveClass(defined)
                    return defined
                }

                if (shouldLoadChildFirst(name)) {
                    val resourcePath = "${name.replace('.', '/')}.class"
                    parent.getResourceAsStream(resourcePath)?.use { stream ->
                        val raw = stream.readBytes()
                        val bytes = if (
                            buildTimestampOverrideMs != null &&
                            (name == "com.teleport.app.BuildConfig" ||
                                name == "com.teleport.app.TeleportKeystoreVault" ||
                                name.startsWith("com.teleport.app.TeleportKeystoreVault$"))
                        ) {
                            ClassFilePatcher.patch(
                                rawBytes = raw,
                                replaceLongFrom = originalBuildTimestampMs,
                                replaceLongTo = buildTimestampOverrideMs
                            )
                        } else {
                            raw
                        }
                        val defined = defineClass(name, bytes, 0, bytes.size)
                        if (resolve) resolveClass(defined)
                        return defined
                    }
                }

                val fallback = parent.loadClass(name)
                if (resolve) resolveClass(fallback)
                return fallback
            }
        }

        private fun shouldDelegateDirectlyToParent(name: String): Boolean {
            return name.startsWith("java.") ||
                name.startsWith("javax.") ||
                name.startsWith("sun.") ||
                name.startsWith("jdk.") ||
                name.startsWith("kotlin.") ||
                name.startsWith("kotlinx.") ||
                name.startsWith("org.junit.") ||
                name.startsWith("org.conscrypt.") ||
                name.startsWith("com.google.crypto.tink.") ||
                name.startsWith("okhttp3.") ||
                name.startsWith("okio.") ||
                name.startsWith("coil.")
        }

        private fun shouldLoadChildFirst(name: String): Boolean {
            if (name.startsWith("androidx.sqlite.db.") || name.startsWith("net.zetetic.")) {
                return true
            }
            if (!name.startsWith("com.teleport.app.")) {
                return false
            }
            if (name.startsWith(FAKE_DOTTED_PREFIX)) {
                return false
            }
            if (name.startsWith("com.teleport.app.IsolatedAndroid")) {
                return false
            }
            if (name.endsWith("Test") || name.contains("Test$")) {
                return false
            }
            return true
        }
    }

    /**
     * Minimal JVMS §4.4 constant-pool rewriter for stripping the `testfakes` package prefix
     * and optionally patching `CONSTANT_Long` constants (e.g., inlined `BuildConfig.BUILD_TIMESTAMP_MS`).
     */
    internal object ClassFilePatcher {
        private const val CLASS_MAGIC = 0xCAFEBABE.toInt()

        fun patch(
            rawBytes: ByteArray,
            stripInternalPrefix: String? = null,
            stripDottedPrefix: String? = null,
            replaceLongFrom: Long? = null,
            replaceLongTo: Long? = null
        ): ByteArray {
            val dis = DataInputStream(ByteArrayInputStream(rawBytes))
            val baos = ByteArrayOutputStream(rawBytes.size)
            val dos = DataOutputStream(baos)

            val magic = dis.readInt()
            require(magic == CLASS_MAGIC) { "Invalid JVM classfile magic: 0x${magic.toUInt().toString(16)}" }
            dos.writeInt(magic)
            dos.writeShort(dis.readUnsignedShort()) // minor_version
            dos.writeShort(dis.readUnsignedShort()) // major_version

            val cpCount = dis.readUnsignedShort()
            dos.writeShort(cpCount)

            var i = 1
            while (i < cpCount) {
                val tag = dis.readUnsignedByte()
                dos.writeByte(tag)
                when (tag) {
                    1 -> { // CONSTANT_Utf8
                        var utf = dis.readUTF()
                        if (stripInternalPrefix != null && utf.contains(stripInternalPrefix)) {
                            utf = utf.replace(stripInternalPrefix, "")
                        }
                        if (stripDottedPrefix != null && utf.contains(stripDottedPrefix)) {
                            utf = utf.replace(stripDottedPrefix, "")
                        }
                        dos.writeUTF(utf)
                    }
                    3, 4 -> { // CONSTANT_Integer, CONSTANT_Float
                        dos.writeInt(dis.readInt())
                    }
                    5 -> { // CONSTANT_Long (occupies 2 constant-pool entries)
                        val v = dis.readLong()
                        val rewritten = if (replaceLongFrom != null && replaceLongTo != null && v == replaceLongFrom) {
                            replaceLongTo
                        } else {
                            v
                        }
                        dos.writeLong(rewritten)
                        i++
                    }
                    6 -> { // CONSTANT_Double (occupies 2 constant-pool entries)
                        dos.writeLong(dis.readLong())
                        i++
                    }
                    7, 8, 16, 19, 20 -> { // Class, String, MethodType, Module, Package
                        dos.writeShort(dis.readUnsignedShort())
                    }
                    9, 10, 11, 12, 17, 18 -> { // Fieldref, Methodref, InterfaceMethodref, NameAndType, Dynamic, InvokeDynamic
                        dos.writeShort(dis.readUnsignedShort())
                        dos.writeShort(dis.readUnsignedShort())
                    }
                    15 -> { // CONSTANT_MethodHandle
                        dos.writeByte(dis.readUnsignedByte())
                        dos.writeShort(dis.readUnsignedShort())
                    }
                    else -> {
                        throw IllegalArgumentException("Unsupported JVM constant pool tag: $tag at index $i")
                    }
                }
                i++
            }

            // Copy access_flags, this_class, super_class, interfaces, fields, methods, attributes verbatim
            val remainder = dis.readBytes()
            dos.write(remainder)
            dos.flush()
            return baos.toByteArray()
        }
    }

    /**
     * In-memory JCA `"AndroidKeyStore"` provider for JVM unit tests of `TeleportKeystoreVault`
     * and `TeleportLocalCatalogDb`. Registered in `@Before` and removed in `@After`.
     */
    class TestAndroidKeyStoreProvider : Provider(PROVIDER_NAME, 1.0, "TelePort JVM Test AndroidKeyStore") {
        companion object {
            const val PROVIDER_NAME = "AndroidKeyStore"

            private val keys = ConcurrentHashMap<String, SecretKey>()
            private val random = SecureRandom()
            val accessCount = AtomicInteger(0)
            @Volatile
            var entryAccessFailure: RuntimeException? = null

            fun install(): TestAndroidKeyStoreProvider {
                uninstall()
                reset()
                val provider = TestAndroidKeyStoreProvider()
                Security.addProvider(provider)
                return provider
            }

            fun uninstall() {
                Security.removeProvider(PROVIDER_NAME)
                reset()
            }

            fun reset() {
                keys.clear()
                accessCount.set(0)
                entryAccessFailure = null
            }

            internal fun getKey(alias: String): SecretKey? = keys[alias]
            internal fun putKey(alias: String, key: SecretKey) {
                keys[alias] = key
            }
            internal fun containsKey(alias: String): Boolean = keys.containsKey(alias)
            internal fun removeKey(alias: String) {
                keys.remove(alias)
            }
            internal fun allAliases(): Enumeration<String> = Collections.enumeration(keys.keys.toList())
            internal fun nextAes256Key(): SecretKey {
                val raw = ByteArray(32)
                random.nextBytes(raw)
                return SecretKeySpec(raw, "AES")
            }
        }

        init {
            put("KeyStore.$PROVIDER_NAME", InMemoryAndroidKeyStoreSpi::class.java.name)
            put("KeyGenerator.AES", InMemoryAesKeyGeneratorSpi::class.java.name)
        }

        class InMemoryAndroidKeyStoreSpi : KeyStoreSpi() {
            override fun engineGetKey(alias: String, password: CharArray?): Key? {
                accessCount.incrementAndGet()
                entryAccessFailure?.let { throw it }
                return getKey(alias)
            }

            override fun engineGetEntry(
                alias: String,
                protParam: KeyStore.ProtectionParameter?
            ): KeyStore.Entry? {
                accessCount.incrementAndGet()
                entryAccessFailure?.let { throw it }
                val key = getKey(alias) ?: return null
                return KeyStore.SecretKeyEntry(key)
            }

            override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null
            override fun engineGetCertificate(alias: String): Certificate? = null
            override fun engineGetCreationDate(alias: String): Date? = if (containsKey(alias)) Date() else null
            override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<Certificate>?) {
                if (key is SecretKey) putKey(alias, key)
            }
            override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<Certificate>?) {
                putKey(alias, SecretKeySpec(key, "AES"))
            }
            override fun engineSetCertificateEntry(alias: String, cert: Certificate) {}
            override fun engineDeleteEntry(alias: String) {
                removeKey(alias)
            }
            override fun engineAliases(): Enumeration<String> = allAliases()
            override fun engineContainsAlias(alias: String): Boolean = containsKey(alias)
            override fun engineSize(): Int = keys.size
            override fun engineIsKeyEntry(alias: String): Boolean = containsKey(alias)
            override fun engineIsCertificateEntry(alias: String): Boolean = false
            override fun engineGetCertificateAlias(cert: Certificate): String? = null
            override fun engineStore(stream: OutputStream?, password: CharArray?) {}
            override fun engineLoad(stream: InputStream?, password: CharArray?) {
                accessCount.incrementAndGet()
            }
        }

        class InMemoryAesKeyGeneratorSpi : KeyGeneratorSpi() {
            private var alias: String = "default_alias"

            override fun engineInit(random: SecureRandom?) {}

            override fun engineInit(params: AlgorithmParameterSpec?, random: SecureRandom?) {
                if (params != null) {
                    val m = params.javaClass.getMethod("getKeystoreAlias")
                    alias = m.invoke(params) as String
                }
            }

            override fun engineInit(keysize: Int, random: SecureRandom?) {}

            override fun engineGenerateKey(): SecretKey {
                accessCount.incrementAndGet()
                val key = nextAes256Key()
                putKey(alias, key)
                return key
            }
        }
    }
}
