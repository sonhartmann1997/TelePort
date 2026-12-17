package com.teleport.app

import android.os.StatFs
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.util.Locale

/**
 * TelePort V2.0 – Step 5.3: Encrypted Offline Vault Manager.
 *
 * Security & Storage Invariants:
 * - Encrypted `.bin` chunks (`AES-256-CTR`) are stored strictly inside
 *   `noBackupFilesDir/offline_vault/<sourceId>/chunk_<index>.bin` (never `cacheDir`, never plaintext!).
 * - Enforces a >= 1 GiB free-space StatFs brake before writing any chunk.
 * - Verifies `SHA-256` against the signed manifest before playback and deletes corrupted files immediately.
 */
object OfflineVaultManager {

    const val OFFLINE_VAULT_DIR_NAME = "offline_vault"
    const val MIN_FREE_STORAGE_BYTES: Long = 1024L * 1024L * 1024L // 1 GiB emergency brake
    private val SAFE_SOURCE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")

    fun resolveOfflineVaultRoot(noBackupFilesDir: File): File {
        return File(noBackupFilesDir, OFFLINE_VAULT_DIR_NAME)
    }

    fun resolveEncryptedChunkFile(
        noBackupFilesDir: File,
        sourceId: String,
        chunkIndex: Int
    ): File {
        val cleanSourceId = sourceId.trim()
        require(SAFE_SOURCE_ID_REGEX.matches(cleanSourceId)) { "INVALID_OFFLINE_SOURCE_ID" }
        require(chunkIndex >= 0) { "INVALID_OFFLINE_CHUNK_INDEX" }
        return File(File(resolveOfflineVaultRoot(noBackupFilesDir), cleanSourceId), "chunk_$chunkIndex.bin")
    }

    fun hasSufficientFreeSpace(
        dir: File,
        minFreeBytes: Long = MIN_FREE_STORAGE_BYTES
    ): Boolean {
        return try {
            val target = if (dir.exists()) dir else (dir.parentFile ?: dir)
            val stat = StatFs(target.absolutePath)
            stat.availableBytes >= minFreeBytes
        } catch (_e: Exception) {
            false
        }
    }

    fun verifyEncryptedChunkSha256(
        file: File,
        expectedSha256Hex: String,
        deleteOnMismatch: Boolean = true
    ): Boolean {
        if (!file.isFile) return false
        val cleanHex = expectedSha256Hex.trim().lowercase(Locale.US)
        if (!Regex("^[0-9a-f]{64}$").matches(cleanHex)) {
            if (deleteOnMismatch) file.delete()
            return false
        }
        val matches = try {
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(65536)
            FileInputStream(file).use { fis ->
                while (true) {
                    val read = fis.read(buffer)
                    if (read <= 0) break
                    digest.update(buffer, 0, read)
                }
            }
            val actualBytes = digest.digest()
            val expectedBytes = ByteArray(32) { idx ->
                cleanHex.substring(idx * 2, idx * 2 + 2).toInt(16).toByte()
            }
            MessageDigest.isEqual(actualBytes, expectedBytes)
        } catch (_e: Exception) {
            false
        }
        if (!matches && deleteOnMismatch) {
            try {
                file.delete()
            } catch (_ignored: Exception) {
            }
        }
        return matches
    }

    fun getTotalUsedBytes(noBackupFilesDir: File): Long {
        val root = resolveOfflineVaultRoot(noBackupFilesDir)
        if (!root.isDirectory) return 0L
        var total = 0L
        root.walkTopDown().forEach { f ->
            if (f.isFile && f.name.endsWith(".bin")) {
                total += f.length()
            }
        }
        return total
    }

    fun deleteSource(noBackupFilesDir: File, sourceId: String): Boolean {
        val cleanSourceId = sourceId.trim()
        require(SAFE_SOURCE_ID_REGEX.matches(cleanSourceId)) { "INVALID_OFFLINE_SOURCE_ID" }
        val dir = File(resolveOfflineVaultRoot(noBackupFilesDir), cleanSourceId)
        return if (dir.exists()) dir.deleteRecursively() else false
    }
}
