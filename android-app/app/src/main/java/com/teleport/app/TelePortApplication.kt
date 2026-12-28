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

    private fun isIsolatedPlayerProcess(): Boolean {
        return try {
            val procName = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                getProcessName()
            } else {
                java.io.File("/proc/self/cmdline").readText(Charsets.UTF_8).trim('\u0000', ' ', '\n', '\r')
            }
            procName.endsWith(":player")
        } catch (_e: Exception) {
            false
        }
    }

    internal fun runStartupFileJanitor(): Int {
        var cleanedApks = 0
        try {
            tdLibManager.runStartupFileJanitor()
        } catch (_e: Exception) {
            // Best-effort TDLib cache janitor; never block cold start.
        }
        try {
            cleanedApks = TeleportAppUpdater.cleanupStaleAndFailedApks(applicationContext)
        } catch (_e: Exception) {
            // Best-effort stale APK janitor; never block cold start.
        }
        return cleanedApks
    }

    override fun onCreate() {
        super.onCreate()
        instance = this

        // In the isolated `:player` process, skip main-process startup janitor & eager TDLib auto-start
        // so both processes never race on `tdlib_db` or cache cleanup; `:player` starts TDLib on demand.
        if (isIsolatedPlayerProcess()) {
            tdLibManager.registerNetworkCallback()
            return
        }

        // 1. Register ConnectivityManager.NetworkCallback for TDLib SetNetworkType & OkHttp pool eviction
        tdLibManager.registerNetworkCallback()

        // 2. Offload filesystem startup janitor, Keystore vault reads, clock-offset sync, and TDLib cold-start
        //    check to Dispatchers.IO so Application.onCreate() never blocks the UI thread on 1-GB Fire TV sticks.
        //    Running the janitor before ensureStartedAsync() prevents racing with new TDLib cache writes.
        appScope.launch {
            runStartupFileJanitor()
            val activeServer = ServerConfigStore.getActiveUrl(applicationContext)
            val hasOnlineServer = !activeServer.isNullOrBlank() &&
                !ServerConfigStore.isOfflineOrigin(activeServer)

            if (hasOnlineServer) {
                try {
                    authClient.syncServerClockOffset(serverUrl = activeServer, force = false)
                } catch (_e: Exception) {
                    // Best-effort clock sync; offline cold-start fallback handles unreachable servers cleanly.
                }
            }

            val shouldStartTdLib = try {
                val hasPairedUser = !keystoreVault.getUserHash().isNullOrBlank()
                val hasEffectiveTdLibCreds = keystoreVault.resolveEffectiveTdLibCredentials() != null
                (!activeServer.isNullOrBlank() && hasPairedUser) || hasEffectiveTdLibCreds
            } catch (_clockErr: TeleportKeystoreVault.Companion.ClockNotSyncedException) {
                // Pre-NTP RTC reset (e.g. Fire TV power loss): defer Keystore/TDLib startup until clock syncs.
                false
            } catch (_e: Exception) {
                false
            }

            if (shouldStartTdLib) {
                tdLibManager.ensureStartedAsync(serverUrl = activeServer)
            }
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
