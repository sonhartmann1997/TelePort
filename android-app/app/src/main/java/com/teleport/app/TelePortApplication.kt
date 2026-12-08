package com.teleport.app

import android.app.Application
import android.content.Context

/**
 * Teleport V1 – Process-Level Application Entry Point.
 *
 * Registered as `android:name=".TelePortApplication"` in `AndroidManifest.xml`.
 * Owns the process-wide `TdLibManager` singleton so TDLib is NEVER instantiated inside an Activity,
 * surviving configuration changes, Activity restarts, and D-Pad navigation on Fire TV / Android TV.
 */
class TelePortApplication : Application() {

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

        // 3. Automatically start TDLib if the device already has an active server URL & paired session
        val activeServer = ServerConfigStore.getActiveUrl(applicationContext)
        val hasPairedUser = !keystoreVault.getUserHash().isNullOrBlank()
        if (!activeServer.isNullOrBlank() && hasPairedUser) {
            tdLibManager.ensureStartedAsync()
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
