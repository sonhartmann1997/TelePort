package com.teleport.app

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Teleport V1 – E2E-Encrypted `watch_progress` Upload Worker (`POST /api/user/progress`).
 *
 * Architecture guarantees (`docs/CONTRACT.md` §4.1 & Step 3.5 Rule 2):
 * 1. **Never uses `lifecycleScope`**: Executed exclusively via Android `WorkManager` (`OneTimeWorkRequest`)
 *    after `PlayerActivity` has already committed the progress synchronously (<2 ms) to local SQLite
 *    via `TeleportLocalCatalogDb.saveWatchProgressFast(...)`.
 * 2. **E2E Encryption with `User-Private-Key`**:
 *    - Encrypts `{ media_id, season, episode, position_sec, duration_sec, updated_at }` via
 *      `TeleportCrypto.encryptGcmEnvelope(stateJson, userPrivateKey, aad)` with canonical AAD:
 *      `v1|watch_progress|<user_hash>:<profile_id>:<media_id>:<season>:<episode>|<key_version>`.
 * 3. **OCC + Automatic LWW-Merge on HTTP `409 VERSION_CONFLICT`**:
 *    - Sends `base_revision_id` and `X-Idempotency-Key`.
 *    - On `200 OK`: Updates local SQLite `watch_progress` row with the new `revision_id` and `encrypted_state_b64u`.
 *    - On `409 VERSION_CONFLICT`: Decrypts `server_row.encrypted_state_b64u` using `User-Private-Key`
 *      and compares `serverState.updated_at` vs. local `updated_at` (Last-Write-Wins):
 *      - If `serverTs >= localTs`: Server wins -> overwrites local SQLite row with `server_row` state and `revision_id`.
 *      - If `localTs > serverTs`: Local wins -> rebases `base_revision_id = server_row.revision_id`, generates a
 *        fresh `X-Idempotency-Key`, and immediately retries `POST /api/user/progress`.
 */
class WatchProgressSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    companion object {
        const val KEY_PROFILE_ID = "profile_id"
        const val KEY_MEDIA_ID = "media_id"
        const val KEY_SEASON = "season"
        const val KEY_EPISODE = "episode"

        private const val WORK_NAME_PREFIX = "tp_watch_progress_sync_"
        private const val MAX_OCC_CONFLICT_DEPTH = 6

        /**
         * Enqueues a `OneTimeWorkRequest` in `WorkManager` to upload the latest local SQLite
         * `watch_progress` state for `(profileId, mediaId, season, episode)` to `POST /api/user/progress`.
         */
        fun enqueue(
            context: Context,
            profileId: String = "default",
            mediaId: String,
            season: Int = 0,
            episode: Int = 0
        ) {
            val cleanMediaId = mediaId.trim()
            if (cleanMediaId.isEmpty()) return
            val cleanProfileId = profileId.trim().ifEmpty { "default" }

            val inputData = Data.Builder()
                .putString(KEY_PROFILE_ID, cleanProfileId)
                .putString(KEY_MEDIA_ID, cleanMediaId)
                .putInt(KEY_SEASON, season)
                .putInt(KEY_EPISODE, episode)
                .build()

            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val workRequest: OneTimeWorkRequest = OneTimeWorkRequestBuilder<WatchProgressSyncWorker>()
                .setInputData(inputData)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10L, TimeUnit.SECONDS)
                .addTag("tp_watch_progress")
                .build()

            val uniqueWorkName = "$WORK_NAME_PREFIX${cleanProfileId}_${cleanMediaId}_${season}_$episode"
            WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
                uniqueWorkName,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                workRequest
            )
        }
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val mediaId = inputData.getString(KEY_MEDIA_ID)?.trim().orEmpty()
        if (mediaId.isEmpty()) return@withContext Result.success()

        val profileId = inputData.getString(KEY_PROFILE_ID)?.trim().orEmpty().ifEmpty { "default" }
        val season = inputData.getInt(KEY_SEASON, 0)
        val episode = inputData.getInt(KEY_EPISODE, 0)

        val app = TelePortApplication.from(applicationContext)
        val keystoreVault = app.keystoreVault
        val authClient = app.authClient
        val catalogDb = app.catalogDb

        val serverOrigin = ServerConfigStore.extractOrigin(ServerConfigStore.getActiveUrl(applicationContext))
        if (serverOrigin.isNullOrBlank() || ServerConfigStore.isOfflineOrigin(serverOrigin)) {
            // 0-Worker local mode: SQLite is already updated synchronously
            return@withContext Result.success()
        }

        var userPrivateKey: ByteArray? = null
        try {
            val userHash = keystoreVault.getUserHash()?.trim().orEmpty()
            val resolvedUserKey = keystoreVault.getUserPrivateKey()
            userPrivateKey = resolvedUserKey
            if (userHash.isEmpty() || resolvedUserKey == null) {
                // Device not paired with a User-Private-Key yet; keep local SQLite progress
                return@withContext Result.success()
            }

            val currentRow = catalogDb.getWatchProgressRow(
                userHash = userHash,
                profileId = profileId,
                mediaId = mediaId,
                season = season,
                episode = episode
            ) ?: return@withContext Result.success()

            val outcome = syncProgressWithOccAndLwwMerge(
                authClient = authClient,
                keystoreVault = keystoreVault,
                catalogDb = catalogDb,
                serverOrigin = serverOrigin,
                userHash = userHash,
                userPrivateKey = resolvedUserKey,
                initialRow = currentRow
            )
            when (outcome) {
                SyncOutcome.SUCCESS -> Result.success()
                SyncOutcome.RETRY -> if (runAttemptCount < 5) Result.retry() else Result.failure()
                SyncOutcome.PERMANENT_FAILURE -> Result.failure()
            }
        } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
            Result.retry()
        } catch (_e: Exception) {
            if (runAttemptCount < 5) Result.retry() else Result.failure()
        } finally {
            userPrivateKey?.let { java.util.Arrays.fill(it, 0.toByte()) }
        }
    }

    private enum class SyncOutcome {
        SUCCESS,
        RETRY,
        PERMANENT_FAILURE
    }

    private suspend fun syncProgressWithOccAndLwwMerge(
        authClient: TeleportAuthClient,
        keystoreVault: TeleportKeystoreVault,
        catalogDb: TeleportLocalCatalogDb,
        serverOrigin: String,
        userHash: String,
        userPrivateKey: ByteArray,
        initialRow: TeleportLocalCatalogDb.WatchProgressRow
    ): SyncOutcome {
        var baseRevisionId = initialRow.revisionId
        var targetAadRevisionId: Long? = null
        var positionSec = initialRow.positionSec
        var durationSec = initialRow.durationSec
        var updatedAt = initialRow.updatedAt
        var idempotencyKey = "wp_${UUID.randomUUID()}"

        for (conflictDepth in 0 until MAX_OCC_CONFLICT_DEPTH) {
            // Always refresh from local SQLite in case the user scrubbed further while the request was in flight
            val latestLocal = catalogDb.getWatchProgressRow(
                userHash = userHash,
                profileId = initialRow.profileId,
                mediaId = initialRow.mediaId,
                season = initialRow.season,
                episode = initialRow.episode
            )
            if (latestLocal != null && latestLocal.updatedAt > updatedAt) {
                positionSec = latestLocal.positionSec
                durationSec = latestLocal.durationSec
                updatedAt = latestLocal.updatedAt
            }

            // Contract V1.4-Final §1.2 / §4.1: watch_progress.key_version is user_key_version (independent of app_key_version)
            val keyVersion = (latestLocal?.keyVersion ?: initialRow.keyVersion).coerceAtLeast(1)
            val stateJson = JSONObject().apply {
                put("media_id", initialRow.mediaId)
                put("season", initialRow.season)
                put("episode", initialRow.episode)
                put("position_sec", positionSec)
                put("duration_sec", durationSec)
                put("updated_at", updatedAt)
            }.toString()

            val nextRevisionId = (targetAadRevisionId ?: (baseRevisionId + 1L)).coerceAtLeast(baseRevisionId + 1L)
            val aadV2 = TeleportCrypto.buildWatchProgressAadV2(
                userHash = userHash,
                profileId = initialRow.profileId,
                mediaId = initialRow.mediaId,
                season = initialRow.season,
                episode = initialRow.episode,
                keyVersion = keyVersion,
                revisionId = nextRevisionId
            )
            var encryptedB64u = TeleportCryptoV2.encryptGcmV2Envelope(
                plaintextUtf8 = stateJson,
                masterKey32 = userPrivateKey,
                aadUtf8 = aadV2,
                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
            )
            var activeKv = keyVersion

            val buildRequestBody: (Int, String) -> JSONObject = { kv, enc ->
                JSONObject().apply {
                    put("profile_id", initialRow.profileId)
                    put("media_id", initialRow.mediaId)
                    put("season", initialRow.season)
                    put("episode", initialRow.episode)
                    put("base_revision_id", baseRevisionId)
                    put("expected_revision_id", baseRevisionId)
                    put("aad_revision_id", nextRevisionId)
                    put("key_version", kv)
                    put("encrypted_state_b64u", enc)
                    put("updated_at", updatedAt)
                }
            }

            val response = authClient.executeAuthenticatedRequestWithAutoRetry(
                method = "POST",
                url = "$serverOrigin/api/user/progress",
                payload = buildRequestBody(activeKv, encryptedB64u),
                serverUrl = serverOrigin,
                extraHeaders = mapOf("X-Idempotency-Key" to idempotencyKey),
                onKeyVersionStaleReencrypt = { newKv ->
                    activeKv = newKv.coerceAtLeast(1)
                    val staleAadV2 = TeleportCrypto.buildWatchProgressAadV2(
                        userHash = userHash,
                        profileId = initialRow.profileId,
                        mediaId = initialRow.mediaId,
                        season = initialRow.season,
                        episode = initialRow.episode,
                        keyVersion = activeKv,
                        revisionId = nextRevisionId
                    )
                    encryptedB64u = TeleportCryptoV2.encryptGcmV2Envelope(
                        plaintextUtf8 = stateJson,
                        masterKey32 = userPrivateKey,
                        aadUtf8 = staleAadV2,
                        bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE
                    )
                    buildRequestBody(activeKv, encryptedB64u)
                }
            )

            val respJson = response.json
            if (response.statusCode in 200..299 && (respJson == null || respJson.optBoolean("ok", true))) {
                val newRevisionId = respJson?.optLong("revision_id", baseRevisionId + 1L) ?: (baseRevisionId + 1L)
                val fullyCaughtUp = catalogDb.commitSyncedWatchProgress(
                    userHash = userHash,
                    profileId = initialRow.profileId,
                    mediaId = initialRow.mediaId,
                    season = initialRow.season,
                    episode = initialRow.episode,
                    syncedRevisionId = newRevisionId,
                    keyVersion = activeKv,
                    syncedPositionSec = positionSec,
                    syncedDurationSec = durationSec,
                    syncedUpdatedAt = updatedAt,
                    explicitEncryptedB64u = encryptedB64u
                )
                if (fullyCaughtUp) {
                    return SyncOutcome.SUCCESS
                }
                // User scrubbed locally while HTTP POST was in flight -> rebase onto newRevisionId and sync newer state
                baseRevisionId = maxOf(baseRevisionId, newRevisionId)
                targetAadRevisionId = null
                idempotencyKey = "wp_${UUID.randomUUID()}"
                continue
            }

            // 409 AAD_REVISION_MISMATCH -> Re-encrypt with server's exact next_revision_id and retry
            if (response.statusCode == 409 && respJson?.optString("error") == "AAD_REVISION_MISMATCH") {
                val serverNextRev = respJson.optLong("next_revision_id", -1L)
                if (serverNextRev >= 1L) {
                    targetAadRevisionId = serverNextRev
                    idempotencyKey = "wp_${UUID.randomUUID()}"
                    continue
                }
            }

            // OCC 409 VERSION_CONFLICT -> Automatic LWW-Merge over server_row
            if (response.statusCode == 409 && respJson?.optString("error") == "VERSION_CONFLICT") {
                val serverNextRev = respJson.optLong("next_revision_id", -1L)
                val serverRow = respJson.optJSONObject("server_row")
                if (serverRow != null) {
                    val serverRevId = serverRow.optLong("revision_id", baseRevisionId)
                    val serverKv = serverRow.optInt("key_version", activeKv).coerceAtLeast(1)
                    val serverEncB64u = serverRow.optString("encrypted_state_b64u", "").trim()
                    val serverRowUpdatedAt = serverRow.optLong("updated_at", 0L)
                    var serverUpdatedAt = serverRowUpdatedAt
                    var serverPosSec = positionSec
                    var serverDurSec = durationSec

                    if (serverEncB64u.isNotEmpty()) {
                        try {
                            val serverAadV2 = TeleportCrypto.buildWatchProgressAadV2(
                                userHash = userHash,
                                profileId = initialRow.profileId,
                                mediaId = initialRow.mediaId,
                                season = initialRow.season,
                                episode = initialRow.episode,
                                keyVersion = serverKv,
                                revisionId = serverRevId
                            )
                            val serverAadV1 = TeleportCrypto.buildWatchProgressAad(
                                userHash = userHash,
                                profileId = initialRow.profileId,
                                mediaId = initialRow.mediaId,
                                season = initialRow.season,
                                episode = initialRow.episode,
                                keyVersion = serverKv
                            )
                            val decryptedServerJson = TeleportCrypto.decryptGcmEnvelopeAuto(
                                envelopeB64u = serverEncB64u,
                                masterKey = userPrivateKey,
                                aadV2 = serverAadV2,
                                aadV1 = serverAadV1,
                                bucketSize = TeleportCryptoV2.BUCKET_SIZE_USER_STATE,
                                maxBytes = TeleportCrypto.INFLATE_MAX_USER_STATE_BYTES
                            )
                            val parsedServerState = JSONObject(decryptedServerJson)
                            val stateTs = parsedServerState.optLong("updated_at", 0L)
                            if (stateTs > 0L && (serverRowUpdatedAt <= 0L || stateTs > serverRowUpdatedAt)) {
                                serverUpdatedAt = stateTs
                            }
                            serverPosSec = parsedServerState.optInt("position_sec", serverPosSec)
                            serverDurSec = parsedServerState.optInt("duration_sec", serverDurSec)
                        } catch (_decryptErr: Exception) {
                            // If server envelope cannot be decrypted, fall back to timestamp column comparison
                        }
                    }

                    if (serverUpdatedAt >= updatedAt) {
                        // Server wins LWW against the sent snapshot; commitSyncedWatchProgress atomically
                        // preserves any even newer local scrub that happened while the 409 was in flight.
                        val acceptedServer = catalogDb.commitSyncedWatchProgress(
                            userHash = userHash,
                            profileId = initialRow.profileId,
                            mediaId = initialRow.mediaId,
                            season = initialRow.season,
                            episode = initialRow.episode,
                            syncedRevisionId = serverRevId,
                            keyVersion = serverKv,
                            syncedPositionSec = serverPosSec,
                            syncedDurationSec = serverDurSec,
                            syncedUpdatedAt = serverUpdatedAt,
                            explicitEncryptedB64u = serverEncB64u.ifEmpty { null }
                        )
                        if (acceptedServer) {
                            return SyncOutcome.SUCCESS
                        }
                        baseRevisionId = serverRevId
                        targetAadRevisionId = if (serverNextRev > serverRevId) serverNextRev else null
                        idempotencyKey = "wp_${UUID.randomUUID()}"
                        continue
                    } else {
                        // Local wins LWW -> rebase base_revision_id onto serverRow.revision_id and retry
                        baseRevisionId = serverRevId
                        targetAadRevisionId = if (serverNextRev > serverRevId) serverNextRev else null
                        idempotencyKey = "wp_${UUID.randomUUID()}"
                        continue
                    }
                } else {
                    val fallbackServerRev = respJson.optLong("server_revision_id", -1L)
                    if (fallbackServerRev >= 0L) {
                        baseRevisionId = fallbackServerRev
                        targetAadRevisionId = if (serverNextRev > fallbackServerRev) serverNextRev else null
                        idempotencyKey = "wp_${UUID.randomUUID()}"
                        continue
                    }
                }
            }

            if (response.statusCode in 500..599 || response.statusCode == 429 || response.statusCode == 408) {
                return SyncOutcome.RETRY
            }
            return SyncOutcome.PERMANENT_FAILURE
        }

        return SyncOutcome.RETRY
    }
}
