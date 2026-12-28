package com.teleport.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Dedicated non-exported BroadcastReceiver (`android:exported="false"`) for `PackageInstaller`
 * commit callbacks (`ACTION_APK_INSTALL_RESULT`).
 *
 * Security Invariant:
 * - Never reachable from third-party apps (Manifest `android:exported="false"`).
 * - Still verifies `(expectedSessionId, csprngNonce)` in constant time (single-use) and
 *   sanitizes/validates `EXTRA_INTENT` on `STATUS_PENDING_USER_ACTION` before dispatching
 *   to the active `MainActivity` or safe system fallback.
 */
class TeleportApkInstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
        val appCtx = context?.applicationContext ?: context ?: return
        if (intent?.action == TeleportAppUpdater.ACTION_APK_UPDATE_CONFIRM_DISMISSED) {
            TeleportAppUpdater.onUpdateConfirmNotificationDismissed(appCtx, intent)
            return
        }
        val pendingResult = goAsync()
        var handedOff = false
        try {
            val outcome = TeleportAppUpdater.verifyAndParsePackageInstallerCallback(appCtx, intent) ?: return
            handedOff = true
            TeleportAppUpdater.dispatchVerifiedInstallCallback(appCtx, outcome) {
                try {
                    pendingResult.finish()
                } catch (_e: Exception) {
                }
            }
        } finally {
            if (!handedOff) {
                try {
                    pendingResult.finish()
                } catch (_e: Exception) {
                }
            }
        }
    }
}
