package com.teleport.app

import android.app.Application
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Teleport V1 – Process-Level Application Entry Point.
 *
 * Registered as `android:name=".TelePortApplication"` in `AndroidManifest.xml`.
 * Owns the process-wide `TdLibManager` singleton so TDLib is NEVER instantiated inside an Activity,
 * surviving configuration changes, Activity restarts, and D-Pad navigation on Fire TV / Android TV.
 */
class TelePortApplication : Application() {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val keystoreVault: TeleportKeystoreVault by lazy {
        TeleportKeystoreVault(applicationContext)
    }

    val authClient: TeleportAuthClient by lazy {
        TeleportAuthClient(applicationContext, keystoreVault)
    }

    val tdLibManager: TdLibManager by lazy {
        TdLibManager.getInstance(
            context = applicationContext,
            authClient = authClient,
            keystoreVault = keystoreVault
        )
    }

    val catalogDb: TeleportLocalCatalogDb by lazy {
        TeleportLocalCatalogDb(
            context = applicationContext,
            authClient = authClient,
            keystoreVault = keystoreVault
        )
    }

    override fun onCreate() {
        super.onCreate()
        instance = this

        // 1. Run filesystem startup janitor on cacheDir/tdlib_files (sparing active upload-staging files)
        tdLibManager.runStartupFileJanitor()

        // 2. Register ConnectivityManager.NetworkCallback for TDLib SetNetworkType & OkHttp pool eviction
        tdLibManager.registerNetworkCallback()

        // 3. Sync server clock offset in online mode before initial signed V1 API calls (protects Fire TV after power loss),
        //    and start TDLib whenever either an active paired server OR effective/cached Telegram API credentials exist (true 0-Worker cold start).
        val activeServer = ServerConfigStore.getActiveUrl(applicationContext)
        val hasOnlineServer = !activeServer.isNullOrBlank() &&
            !activeServer.contains("teleport.offline.local", ignoreCase = true)
        val hasPairedUser = !keystoreVault.getUserHash().isNullOrBlank()
        val hasEffectiveTdLibCreds = keystoreVault.resolveEffectiveTdLibCredentials() != null
        val shouldStartTdLib = (!activeServer.isNullOrBlank() && hasPairedUser) || hasEffectiveTdLibCreds

        if (hasOnlineServer) {
            appScope.launch {
                try {
                    authClient.syncServerClockOffset(serverUrl = activeServer, force = false)
                } catch (_e: Exception) {
                    // Best-effort clock sync; offline cold-start fallback handles unreachable servers cleanly.
                }
                if (shouldStartTdLib) {
                    tdLibManager.ensureStartedAsync(serverUrl = activeServer)
                }
            }
        } else if (shouldStartTdLib) {
            tdLibManager.ensureStartedAsync(serverUrl = activeServer)
        }
    }

    companion object {
        @Volatile
        private var instance: TelePortApplication? = null

        fun from(context: Context): TelePortApplication {
            val app = context.applicationContext
            if (app is TelePortApplication) {
                return app
            }
            return instance ?: throw IllegalStateException("TelePortApplication ist noch nicht initialisiert.")
        }

        fun tdLibManager(context: Context): TdLibManager {
            return from(context).tdLibManager
        }

        fun catalogDb(context: Context): TeleportLocalCatalogDb {
            return from(context).catalogDb
        }
    }
}
