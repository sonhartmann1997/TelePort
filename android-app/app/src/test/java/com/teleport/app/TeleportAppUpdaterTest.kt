package com.teleport.app

import android.content.Intent
import android.content.pm.PackageInstaller
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.asResponseBody
import okio.Timeout
import okio.buffer
import okio.source
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

class TeleportAppUpdaterTest {

    @Test
    fun resolveValidatedUpdateOrigin_rejectsAppAssetsHttpAndPrivateHostsAndNormalizesPublicHttps() {
        val rejectedOrigins = listOf(
            null,
            "",
            "   ",
            "https://appassets.androidplatform.net",
            "https://appassets.androidplatform.net/shell/index.html",
            "https://custom.androidplatform.net",
            "http://kino.example.com",
            "http://kino.example.com:8080",
            "https://localhost",
            "https://sub.localhost",
            "https://teleport.local",
            "https://worker.internal",
            "https://127.0.0.1",
            "https://10.0.0.5",
            "https://172.16.0.9",
            "https://192.168.1.42",
            "https://169.254.169.254",
            "https://100.64.0.1",
            "https://[::1]",
            "https://[fc00::1]",
            "https://user:pass@kino.example.com",
            "javascript:alert(1)",
            "file:///sdcard/update.apk"
        )
        for (bad in rejectedOrigins) {
            assertNull(
                "Origin '$bad' MUST be rejected for native APK updates",
                TeleportAppUpdater.resolveValidatedUpdateOrigin(bad)
            )
        }

        assertEquals(
            "https://kino.example.com",
            TeleportAppUpdater.resolveValidatedUpdateOrigin("https://Kino.Example.COM/app?v=1")
        )
        assertEquals(
            "https://kino.example.com",
            TeleportAppUpdater.resolveValidatedUpdateOrigin("https://kino.example.com:443/shell")
        )
        assertEquals(
            "https://kino.example.com:8443",
            TeleportAppUpdater.resolveValidatedUpdateOrigin("https://kino.example.com:8443/api/apk/version")
        )
    }

    @Test
    fun versionComparison_handlesSemverAndVersionCodeAntiDowngrade() {
        assertEquals(0, TeleportAppUpdater.compareSemver("1.4.2", "v1.4.2"))
        assertEquals(1, TeleportAppUpdater.compareSemver("1.5.0", "1.4.9"))
        assertEquals(-1, TeleportAppUpdater.compareSemver("1.4.0", "1.4.1"))
        assertEquals(1, TeleportAppUpdater.compareSemver("2.0", "1.9.9"))

        // Higher versionCode wins even if versionName is unchanged
        assertTrue(
            TeleportAppUpdater.isRemoteVersionNewer(
                remoteVersionName = "1.4.0",
                remoteVersionCode = 141L,
                localVersionName = "1.4.0",
                localVersionCode = 140L
            )
        )
        // Lower versionCode MUST NOT trigger update even if remote semver claims higher
        assertFalse(
            TeleportAppUpdater.isRemoteVersionNewer(
                remoteVersionName = "9.9.9",
                remoteVersionCode = 139L,
                localVersionName = "1.4.0",
                localVersionCode = 140L
            )
        )
        // Equal versionCode falls back to semver comparison
        assertTrue(
            TeleportAppUpdater.isRemoteVersionNewer(
                remoteVersionName = "1.4.1",
                remoteVersionCode = 140L,
                localVersionName = "1.4.0",
                localVersionCode = 140L
            )
        )
        assertFalse(
            TeleportAppUpdater.isRemoteVersionNewer(
                remoteVersionName = "1.4.0",
                remoteVersionCode = 140L,
                localVersionName = "1.4.0",
                localVersionCode = 140L
            )
        )
    }

    @Test
    fun verifyApkIntegrityComponents_enforcesSha256SigningCertPackageAndAntiDowngrade() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_verify")
        try {
            val dummyApk = File(tempDir, "teleport-update.apk").apply {
                writeBytes("PK\u0003\u0004teleport-verified-apk-test-bytes".toByteArray(Charsets.UTF_8))
            }
            val actualSha = TeleportAppUpdater.computeFileSha256Hex(dummyApk)
            assertEquals(64, actualSha.length)

            val installedCert = "a".repeat(64)
            val attackerCert = "b".repeat(64)

            // 1. Valid update with matching SHA-256, package, versionCode & signing certificate
            val okResult = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = actualSha.uppercase(),
                rawExpectedSha256Field = actualSha.uppercase(),
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 105L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert.uppercase()),
                expectedMinVersionCode = 105L
            )
            assertTrue("Expected valid update to pass verification: ${okResult.reason}", okResult.ok)
            assertEquals(105L, okResult.candidateVersionCode)

            // 2. Valid update when server omits optional sha256 (signing cert + package + versionCode still enforced)
            val okNoServerSha = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = null,
                rawExpectedSha256Field = null,
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 100L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert)
            )
            assertTrue(okNoServerSha.ok)

            // 3. SHA-256 mismatch MUST fail
            val badSha = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = "0".repeat(64),
                rawExpectedSha256Field = "0".repeat(64),
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 105L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert)
            )
            assertFalse(badSha.ok)
            assertTrue(badSha.reason?.contains("SHA-256") == true)

            // 4. Malformed non-empty server SHA-256 field MUST fail closed
            val malformedSha = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = TeleportAppUpdater.normalizeOptionalSha256Hex("not-a-valid-sha"),
                rawExpectedSha256Field = "not-a-valid-sha",
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 105L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert)
            )
            assertFalse(malformedSha.ok)

            // 5. Signing-certificate mismatch MUST fail
            val wrongCert = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = actualSha,
                rawExpectedSha256Field = actualSha,
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 105L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(attackerCert)
            )
            assertFalse(wrongCert.ok)
            assertTrue(wrongCert.reason?.contains("Signatur-Zertifikat") == true)

            // 6. Rogue extra signer appended to candidate cert set MUST fail
            assertFalse(
                TeleportAppUpdater.verifySigningCertFingerprints(
                    installedCertSha256Set = setOf(installedCert),
                    candidateCertSha256Set = setOf(installedCert, attackerCert)
                )
            )
            assertFalse(
                TeleportAppUpdater.verifySigningCertFingerprints(
                    installedCertSha256Set = setOf(installedCert),
                    candidateCertSha256Set = emptySet()
                )
            )

            // 7. Package name mismatch MUST fail
            val wrongPkg = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = actualSha,
                rawExpectedSha256Field = actualSha,
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.evil.teleport",
                candidateVersionCode = 105L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert)
            )
            assertFalse(wrongPkg.ok)

            // 8. Downgrade below installed versionCode MUST fail
            val downgrade = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = actualSha,
                rawExpectedSha256Field = actualSha,
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 99L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert)
            )
            assertFalse(downgrade.ok)
            assertTrue(downgrade.reason?.contains("Downgrade") == true)

            // 9. Candidate older than server-announced versionCode MUST fail
            val staleVsServer = TeleportAppUpdater.verifyApkIntegrityComponents(
                actualFileSha256Hex = actualSha,
                expectedFileSha256Hex = actualSha,
                rawExpectedSha256Field = actualSha,
                installedPackageName = "com.teleport.app",
                installedVersionCode = 100L,
                candidatePackageName = "com.teleport.app",
                candidateVersionCode = 102L,
                installedCertSha256Set = setOf(installedCert),
                candidateCertSha256Set = setOf(installedCert),
                expectedMinVersionCode = 105L
            )
            assertFalse(staleVsServer.ok)
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun parseUpdateMetadataJson_validatesFieldsDownloadPathAndRejectsBadSha256() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val updaterClass = loader.loadClass("com.teleport.app.TeleportAppUpdater")
        val instance = updaterClass.getDeclaredField("INSTANCE").apply { isAccessible = true }.get(null)
        val parseMethod = IsolatedAndroidTestRuntime.findMethod(
            updaterClass,
            "parseUpdateMetadataJson",
            4
        )

        val validSha = "c".repeat(64)
        val validJson = """{
            "ok": true,
            "configured": true,
            "version": "1.5.0",
            "versionCode": 150,
            "sha256": "$validSha",
            "downloadPath": "/download/teleport.apk"
        }"""
        val parsed = IsolatedAndroidTestRuntime.invokeUnwrapping(
            instance,
            parseMethod,
            "https://kino.example.com",
            validJson,
            "1.4.0",
            140L
        )
        assertNotNull(parsed)
        val infoClass = parsed!!.javaClass
        assertEquals(true, infoClass.getMethod("getConfigured").invoke(parsed))
        assertEquals(true, infoClass.getMethod("getHasUpdate").invoke(parsed))
        assertEquals("1.5.0", infoClass.getMethod("getRemoteVersionName").invoke(parsed))
        assertEquals(150L, infoClass.getMethod("getRemoteVersionCode").invoke(parsed))
        assertEquals(validSha, infoClass.getMethod("getExpectedSha256Hex").invoke(parsed))
        assertEquals("/download/teleport.apk", infoClass.getMethod("getDownloadPath").invoke(parsed))

        // Unsafe downloadPath (path traversal / external host) MUST normalize back to /download/teleport.apk
        val unsafePathJson = """{
            "ok": true,
            "configured": true,
            "version": "1.5.0",
            "versionCode": 150,
            "downloadPath": "https://evil.example/payload.apk"
        }"""
        val normalized = IsolatedAndroidTestRuntime.invokeUnwrapping(
            instance,
            parseMethod,
            "https://kino.example.com",
            unsafePathJson,
            "1.4.0",
            140L
        )
        assertEquals("/download/teleport.apk", infoClass.getMethod("getDownloadPath").invoke(normalized))

        // Malformed SHA-256 MUST fail closed with SecurityException
        val badShaJson = """{
            "ok": true,
            "configured": true,
            "version": "1.5.0",
            "versionCode": 150,
            "sha256": "invalid_short_hash"
        }"""
        try {
            IsolatedAndroidTestRuntime.invokeUnwrapping(
                instance,
                parseMethod,
                "https://kino.example.com",
                badShaJson,
                "1.4.0",
                140L
            )
            fail("Expected SecurityException for malformed sha256 in /api/apk/version response")
        } catch (_expected: SecurityException) {
            // Expected
        }
    }

    @Test
    fun parseUpdateMetadataJson_sameSemverWithHigherVersionCodeAndUppercaseSha256DetectsUpdate() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val updaterClass = loader.loadClass("com.teleport.app.TeleportAppUpdater")
        val instance = updaterClass.getDeclaredField("INSTANCE").apply { isAccessible = true }.get(null)
        val parseMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "parseUpdateMetadataJson", 4)

        val upperSha = "AB".repeat(32)
        val json = """{
            "ok": true,
            "configured": true,
            "version": "1.4.0",
            "versionCode": 145,
            "sha256": "$upperSha",
            "downloadPath": "/download/teleport.apk"
        }"""
        val parsed = IsolatedAndroidTestRuntime.invokeUnwrapping(
            instance,
            parseMethod,
            "https://kino.example.com",
            json,
            "1.4.0",
            140L
        )
        assertNotNull(parsed)
        val infoClass = parsed!!.javaClass
        assertEquals(true, infoClass.getMethod("getHasUpdate").invoke(parsed))
        assertEquals(145L, infoClass.getMethod("getRemoteVersionCode").invoke(parsed))
        assertEquals(upperSha.lowercase(), infoClass.getMethod("getExpectedSha256Hex").invoke(parsed))
    }

    @Test
    fun pendingInstallSession_verifiesSessionIdAndNonceConstantTimeSingleUseAndDiskPersistence() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_session")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        try {
            val baseNow = 1_750_000_000_000L
            val nonce = TeleportAppUpdater.generateInstallCallbackNonce()
            assertEquals(64, nonce.length)

            TeleportAppUpdater.registerPendingInstallSession(fakeCtx, 4242, nonce, nowMs = baseNow)
            val diskFile = File(fakeCtx.noBackupFilesDir, "apk_install_pending_session.v1")
            assertTrue("Pending install session must be persisted to noBackupFilesDir", diskFile.isFile)

            // Spoofed sessionId MUST fail without consuming the legitimate session
            assertFalse(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 9999, nonce, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 1_000L
                )
            )
            // Spoofed nonce (single char flipped) MUST fail
            val forgedNonce = nonce.dropLast(1) + if (nonce.last() == 'a') 'b' else 'a'
            assertFalse(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 4242, forgedNonce, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 2_000L
                )
            )
            // Empty/short nonce & negative sessionId MUST fail
            assertFalse(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 4242, "", PackageInstaller.STATUS_PENDING_USER_ACTION, nowMs = baseNow + 2_500L
                )
            )
            assertFalse(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, -1, nonce, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 2_600L
                )
            )

            // Cross-process restart recovery: clear memory only, reload from noBackupFilesDir
            TeleportAppUpdater.clearPendingInstallSession(null)
            assertTrue(
                "First STATUS_PENDING_USER_ACTION must succeed after memory reload from disk",
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 4242, nonce.uppercase(), PackageInstaller.STATUS_PENDING_USER_ACTION, nowMs = baseNow + 5_000L
                )
            )

            // Replay of STATUS_PENDING_USER_ACTION MUST fail and immediately wipe the session
            assertFalse(
                "Replay of STATUS_PENDING_USER_ACTION must be rejected",
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 4242, nonce, PackageInstaller.STATUS_PENDING_USER_ACTION, nowMs = baseNow + 6_000L
                )
            )
            assertFalse("Disk session file must be wiped after replay attack", diskFile.exists())
            assertFalse(
                "Subsequent terminal status after replay wipe must also be rejected",
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 4242, nonce, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 7_000L
                )
            )

            // Normal flow: STATUS_PENDING_USER_ACTION (once) -> STATUS_SUCCESS (once) -> replay blocked
            val nonce2 = TeleportAppUpdater.generateInstallCallbackNonce()
            TeleportAppUpdater.registerPendingInstallSession(fakeCtx, 5151, nonce2, nowMs = baseNow)
            assertTrue(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 5151, nonce2, PackageInstaller.STATUS_PENDING_USER_ACTION, nowMs = baseNow + 1_000L
                )
            )
            assertTrue(
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 5151, nonce2, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 2_000L
                )
            )
            assertFalse("Disk session file must be deleted after terminal status", diskFile.exists())
            assertFalse(
                "Terminal callback replay MUST be rejected",
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 5151, nonce2, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 3_000L
                )
            )

            // Expired session (>15 min) MUST fail and wipe
            val nonce3 = TeleportAppUpdater.generateInstallCallbackNonce()
            TeleportAppUpdater.registerPendingInstallSession(fakeCtx, 6161, nonce3, nowMs = baseNow)
            assertFalse(
                "Expired pending session MUST be rejected",
                TeleportAppUpdater.verifyAndConsumePendingInstallSession(
                    fakeCtx, 6161, nonce3, PackageInstaller.STATUS_SUCCESS, nowMs = baseNow + 16L * 60L * 1000L
                )
            )
            assertFalse(diskFile.exists())
        } finally {
            TeleportAppUpdater.clearPendingInstallSession(fakeCtx)
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun validateConfirmIntentTarget_allowsSystemPackageInstallerStripsGrantFlagsAndBlocksSpoofing() {
        val rawFlagsWithGrants = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION

        // 1. Valid System PackageInstaller -> allowed, ALL FLAG_GRANT_* stripped, FLAG_ACTIVITY_NEW_TASK preserved
        val okGoogle = TeleportAppUpdater.validateConfirmIntentTarget(
            ownPackageName = "com.teleport.app",
            rawFlags = rawFlagsWithGrants,
            target = TeleportAppUpdater.ResolvedConfirmTarget(
                packageName = "com.google.android.packageinstaller",
                className = "com.android.packageinstaller.InstallStaging",
                isSystemApp = true,
                hasInstallPackagesPermission = true
            )
        )
        assertTrue(okGoogle.allowed)
        assertEquals(0, okGoogle.sanitizedFlags and TeleportAppUpdater.GRANT_URI_FLAGS_MASK)
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, okGoogle.sanitizedFlags and Intent.FLAG_ACTIVITY_NEW_TASK)

        // 2. Known OEM System PackageInstaller (e.g. Samsung/AOSP without explicit checkPermission hit) -> allowed
        val okSamsung = TeleportAppUpdater.validateConfirmIntentTarget(
            ownPackageName = "com.teleport.app",
            rawFlags = rawFlagsWithGrants,
            target = TeleportAppUpdater.ResolvedConfirmTarget(
                packageName = "com.samsung.android.packageinstaller",
                className = "com.android.packageinstaller.InstallStart",
                isSystemApp = true,
                hasInstallPackagesPermission = false
            )
        )
        assertTrue(okSamsung.allowed)
        assertEquals(0, okSamsung.sanitizedFlags and TeleportAppUpdater.GRANT_URI_FLAGS_MASK)

        // 3. Non-system third-party app mimicking packageinstaller name -> REJECTED
        val rogueThirdParty = TeleportAppUpdater.validateConfirmIntentTarget(
            ownPackageName = "com.teleport.app",
            rawFlags = rawFlagsWithGrants,
            target = TeleportAppUpdater.ResolvedConfirmTarget(
                packageName = "com.evil.packageinstaller",
                className = "com.evil.StealFilesActivity",
                isSystemApp = false,
                hasInstallPackagesPermission = false
            )
        )
        assertFalse(rogueThirdParty.allowed)

        // 4. Arbitrary system app without INSTALL_PACKAGES (e.g., Settings/Browser) -> REJECTED
        val nonInstallerSystemApp = TeleportAppUpdater.validateConfirmIntentTarget(
            ownPackageName = "com.teleport.app",
            rawFlags = rawFlagsWithGrants,
            target = TeleportAppUpdater.ResolvedConfirmTarget(
                packageName = "com.android.settings",
                className = "com.android.settings.Settings",
                isSystemApp = true,
                hasInstallPackagesPermission = false
            )
        )
        assertFalse(nonInstallerSystemApp.allowed)

        // 5. Self-targeting TelePort (intent loop / internal activity launch) -> REJECTED
        val selfTarget = TeleportAppUpdater.validateConfirmIntentTarget(
            ownPackageName = "com.teleport.app",
            rawFlags = rawFlagsWithGrants,
            target = TeleportAppUpdater.ResolvedConfirmTarget(
                packageName = "com.teleport.app",
                className = "com.teleport.app.PlayerActivity",
                isSystemApp = true,
                hasInstallPackagesPermission = true
            )
        )
        assertFalse(selfTarget.allowed)

        // 6. Unresolved/null target -> REJECTED
        assertFalse(
            TeleportAppUpdater.validateConfirmIntentTarget("com.teleport.app", rawFlagsWithGrants, null).allowed
        )
    }

    @Test
    fun verifySigningCertificatesWithOptionalV3Lineage_preservesExactMatchAndEnforcesLineageRules() {
        val certA = "1".repeat(64)
        val certB = "2".repeat(64)
        val certC = "3".repeat(64)
        val certX = "9".repeat(64)

        val installedA = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certA),
            signingHistorySha256 = listOf(certA),
            hasMultipleSigners = false,
            hasPastSigningCertificates = false
        )
        val candidateRotatedAB = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certB),
            signingHistorySha256 = listOf(certA, certB),
            hasMultipleSigners = false,
            hasPastSigningCertificates = true
        )
        val candidateRotatedABC = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certC),
            signingHistorySha256 = listOf(certA, certB, certC),
            hasMultipleSigners = false,
            hasPastSigningCertificates = true
        )

        // 1. Valid v3 single-signer key rotation [A] -> [A, B] passes ONLY when lineage is enabled
        assertTrue(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedA,
                candidate = candidateRotatedAB,
                allowV3KeyRotationLineage = true
            )
        )
        assertFalse(
            "When v3 lineage is disabled, exact match must remain strictly required",
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedA,
                candidate = candidateRotatedAB,
                allowV3KeyRotationLineage = false
            )
        )

        // 2. Chained v3 rotation [A, B] -> [A, B, C] passes
        assertTrue(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = candidateRotatedAB,
                candidate = candidateRotatedABC,
                allowV3KeyRotationLineage = true
            )
        )

        // 3. Key rollback [A, B] -> [A] MUST fail
        assertFalse(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = candidateRotatedAB,
                candidate = installedA,
                allowV3KeyRotationLineage = true
            )
        )

        // 4. Forged prefix [X, A] -> [A, B] (history mismatch) MUST fail
        val installedXA = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certA),
            signingHistorySha256 = listOf(certX, certA),
            hasMultipleSigners = false,
            hasPastSigningCertificates = true
        )
        assertFalse(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedXA,
                candidate = candidateRotatedAB,
                allowV3KeyRotationLineage = true
            )
        )

        // 5. Lineage whose last entry != current signer MUST fail
        val inconsistentLineage = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certC),
            signingHistorySha256 = listOf(certA, certB),
            hasMultipleSigners = false,
            hasPastSigningCertificates = true
        )
        assertFalse(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedA,
                candidate = inconsistentLineage,
                allowV3KeyRotationLineage = true
            )
        )

        // 6. Multi-signer APK NEVER allows v3 lineage rotation
        val multiCandidate = TeleportAppUpdater.SigningCertificateInfo(
            currentSignersSha256 = setOf(certB, certC),
            signingHistorySha256 = listOf(certA, certB),
            hasMultipleSigners = true,
            hasPastSigningCertificates = true
        )
        assertFalse(
            TeleportAppUpdater.verifySigningCertificatesWithOptionalV3Lineage(
                installed = installedA,
                candidate = multiCandidate,
                allowV3KeyRotationLineage = true
            )
        )

        // 7. End-to-end verifyApkIntegrityComponents honors v3 lineage cleanly
        val sha = "d".repeat(64)
        val v3Res = TeleportAppUpdater.verifyApkIntegrityComponents(
            actualFileSha256Hex = sha,
            expectedFileSha256Hex = sha,
            rawExpectedSha256Field = sha,
            installedPackageName = "com.teleport.app",
            installedVersionCode = 100L,
            candidatePackageName = "com.teleport.app",
            candidateVersionCode = 105L,
            installedCertSha256Set = setOf(certA),
            candidateCertSha256Set = setOf(certB),
            installedSigningInfo = installedA,
            candidateSigningInfo = candidateRotatedAB,
            allowV3KeyRotationLineage = true
        )
        assertTrue("Expected v3 rotated update to pass integrity check: ${v3Res.reason}", v3Res.ok)
    }

    @Test
    fun executeCallCancellable_andDownloadApkToCacheWithClient_invokeOkHttpCallCancelAndCleanupTempFiles() {
        // Part A: Direct executeCallCancellable invokes call.cancel() immediately on coroutine cancellation
        runBlocking {
            val enqueuedLatch = CountDownLatch(1)
            val canceledFlag = AtomicBoolean(false)
            val fakeRequest = Request.Builder().url("https://kino.example.com/api/apk/version").build()
            val fakeCall = object : Call {
                override fun request(): Request = fakeRequest
                override fun execute(): Response = throw UnsupportedOperationException()
                override fun enqueue(responseCallback: Callback) {
                    enqueuedLatch.countDown()
                }
                override fun cancel() {
                    canceledFlag.set(true)
                }
                override fun isExecuted(): Boolean = enqueuedLatch.count == 0L
                override fun isCanceled(): Boolean = canceledFlag.get()
                override fun timeout(): Timeout = Timeout.NONE
                override fun clone(): Call = this
            }

            val job = launch(Dispatchers.IO) {
                TeleportAppUpdater.executeCallCancellable(fakeCall)
            }
            assertTrue("Call must be enqueued", enqueuedLatch.await(3, TimeUnit.SECONDS))
            job.cancel()
            job.join()
            assertTrue("Cancelling coroutine MUST invoke OkHttp call.cancel()", fakeCall.isCanceled())
        }

        // Part B: Mid-stream cancellation of downloadApkToCacheWithClient cancels OkHttp Call & deletes .tmp file
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_cancel_dl")
        try {
            val updatesDir = File(tempDir, "apk_updates").apply { mkdirs() }
            val firstChunkWrittenLatch = CountDownLatch(1)
            val activeCallRef = AtomicReference<Call?>()
            val streamClosed = AtomicBoolean(false)

            val streamingClient = OkHttpClient.Builder()
                .addInterceptor(Interceptor { chain ->
                    val activeCall = chain.call()
                    activeCallRef.set(activeCall)
                    val slowStream = object : InputStream() {
                        private var reads = 0
                        override fun read(): Int = -1
                        override fun read(b: ByteArray, off: Int, len: Int): Int {
                            if (activeCall.isCanceled() || streamClosed.get()) {
                                throw IOException("Canceled")
                            }
                            if (reads < 2) {
                                reads++
                                val n = minOf(len, 16 * 1024)
                                for (i in 0 until n) b[off + i] = 0x50
                                if (reads == 2) firstChunkWrittenLatch.countDown()
                                return n
                            }
                            // Block until call.cancel() flips activeCall.isCanceled()
                            val deadline = System.currentTimeMillis() + 5_000L
                            while (!activeCall.isCanceled() && !streamClosed.get() && System.currentTimeMillis() < deadline) {
                                try {
                                    Thread.sleep(15L)
                                } catch (_ie: InterruptedException) {
                                    throw IOException("Interrupted on cancel")
                                }
                            }
                            throw IOException("Stream canceled")
                        }

                        override fun close() {
                            streamClosed.set(true)
                        }
                    }
                    val body = slowStream.source().buffer().asResponseBody(
                        "application/vnd.android.package-archive".toMediaType(),
                        10L * 1024L * 1024L
                    )
                    Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(200)
                        .message("OK")
                        .header("Content-Type", "application/vnd.android.package-archive")
                        .body(body)
                        .build()
                })
                .build()

            val info = TeleportAppUpdater.UpdateCheckInfo(
                origin = "https://kino.example.com",
                configured = true,
                remoteVersionName = "1.5.0",
                remoteVersionCode = 150L,
                expectedSha256Hex = null,
                downloadPath = "/download/teleport.apk",
                localVersionName = "1.4.0",
                localVersionCode = 140L,
                hasUpdate = true
            )

            runBlocking {
                val caughtCancel = AtomicBoolean(false)
                val job = launch(Dispatchers.IO) {
                    try {
                        TeleportAppUpdater.downloadApkToCacheWithClient(updatesDir, info, streamingClient)
                    } catch (_ce: CancellationException) {
                        caughtCancel.set(true)
                        throw _ce
                    }
                }
                assertTrue("First APK chunks must stream before cancelling", firstChunkWrittenLatch.await(3, TimeUnit.SECONDS))
                job.cancel()
                job.join()

                val call = activeCallRef.get()
                assertNotNull("Interceptor must have seen an active OkHttp Call", call)
                assertTrue("Mid-stream coroutine cancel MUST invoke OkHttp call.cancel()", call!!.isCanceled())
                assertTrue("downloadApkToCacheWithClient must abort with CancellationException", caughtCancel.get())
                val leftoverFiles = updatesDir.listFiles().orEmpty()
                assertEquals(
                    "All .tmp and .apk files MUST be cleaned up after download cancellation (found: ${leftoverFiles.map { it.name }})",
                    0,
                    leftoverFiles.size
                )
            }
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun cleanupStaleAndFailedApksInDir_removesTmpPartAndOlderThan24hPreservingFreshApk() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_janitor")
        try {
            val nowMs = 1_750_000_000_000L
            val failedTmp = File(tempDir, "teleport-update-abc.apk.tmp").apply {
                writeBytes(ByteArray(32))
                setLastModified(nowMs - 25L * 60L * 1000L)
            }
            val partialPart = File(tempDir, "teleport-update-def.part").apply {
                writeBytes(ByteArray(32))
                setLastModified(nowMs - 25L * 60L * 1000L)
            }
            val activeFreshTmp = File(tempDir, "teleport-update-inflight.apk.tmp").apply {
                writeBytes(ByteArray(32))
                setLastModified(nowMs - 1_000L)
            }
            val staleApk = File(tempDir, "teleport-update-old.apk").apply {
                writeBytes(ByteArray(64))
                setLastModified(nowMs - 25L * 60L * 60L * 1000L)
            }
            val freshApk = File(tempDir, "teleport-update-fresh.apk").apply {
                writeBytes(ByteArray(64))
                setLastModified(nowMs - 2L * 60L * 60L * 1000L)
            }

            val deleted = TeleportAppUpdater.cleanupStaleAndFailedApksInDir(
                updatesDir = tempDir,
                nowMs = nowMs,
                maxAgeMs = TeleportAppUpdater.STALE_APK_MAX_AGE_MS
            )
            assertEquals(3, deleted)
            assertFalse("Failed .tmp download (>20m) must be deleted", failedTmp.exists())
            assertFalse("Partial .part download (>20m) must be deleted", partialPart.exists())
            assertTrue("Fresh in-flight .tmp download (<20m) must be preserved", activeFreshTmp.exists())
            assertFalse("Stale (>24h) APK must be deleted", staleApk.exists())
            assertTrue("Fresh (<24h) staged APK must be preserved", freshApk.exists())
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    private fun allocateStubIntent(): Intent {
        val unsafeClass = Class.forName("sun.misc.Unsafe")
        val theUnsafeField = unsafeClass.getDeclaredField("theUnsafe")
        theUnsafeField.isAccessible = true
        val unsafe = theUnsafeField.get(null)
        val allocateInstance = unsafeClass.getMethod("allocateInstance", Class::class.java)
        return allocateInstance.invoke(unsafe, Intent::class.java) as Intent
    }

    @Test
    fun dispatchVerifiedInstallCallback_tracksForegroundLifecycleAndUsesBalSafeNotificationOrDeferredFallback() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_bal")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        val listenerOutcomes = mutableListOf<TeleportAppUpdater.InstallCallbackOutcome>()
        val listener = TeleportAppUpdater.InstallResultListener { outcome ->
            listenerOutcomes.add(outcome)
        }
        val postedNotifications = mutableListOf<Intent>()
        val canceledNotifications = AtomicBoolean(false)

        try {
            TeleportAppUpdater.mainThreadDispatcherForTesting = { runnable -> runnable.run() }
            TeleportAppUpdater.notificationPermissionCheckerForTesting = { true }
            TeleportAppUpdater.backgroundNotificationPosterForTesting = { _, confirmIntent ->
                postedNotifications.add(confirmIntent)
                true
            }
            TeleportAppUpdater.notificationCancellerForTesting = {
                canceledNotifications.set(true)
            }
            TeleportAppUpdater.confirmIntentCopierForTesting = { it }

            // 1. Listener registered AND in foreground (onStart) -> dispatches directly to foreground listener
            TeleportAppUpdater.onInstallListenerForeground(listener)
            assertTrue(TeleportAppUpdater.isForegroundInstallListenerActive())
            val fgIntent = allocateStubIntent()
            val fgRoute = TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction(fgIntent)
            )
            assertEquals(TeleportAppUpdater.PendingUserActionDispatchRoute.FOREGROUND_LISTENER, fgRoute)
            assertEquals(1, listenerOutcomes.size)
            assertTrue(postedNotifications.isEmpty())
            assertNull(TeleportAppUpdater.peekDeferredConfirmIntent())

            // 2. Activity moved to background (onStop) -> listener stays registered but is NOT foreground ->
            //    MUST NOT invoke listener or startActivity; posts BAL-safe notification & caches deferred intent
            TeleportAppUpdater.onInstallListenerBackground(listener)
            assertFalse(TeleportAppUpdater.isForegroundInstallListenerActive())
            val bgIntent = allocateStubIntent()
            val bgRoute = TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction(bgIntent)
            )
            assertEquals(TeleportAppUpdater.PendingUserActionDispatchRoute.BACKGROUND_NOTIFICATION, bgRoute)
            assertEquals("Background listener must NOT be invoked for PendingUserAction", 1, listenerOutcomes.size)
            assertEquals("BAL-safe notification poster must be invoked once", 1, postedNotifications.size)
            assertNotNull("Deferred confirm intent must be cached for next onStart()", TeleportAppUpdater.peekDeferredConfirmIntent())

            // Resuming foreground (onStart) consumes the deferred confirm intent and cancels the notification
            val consumed = TeleportAppUpdater.consumeDeferredConfirmIntent(fakeCtx)
            assertNotNull("consumeDeferredConfirmIntent must return cached intent once", consumed)
            assertNull("Deferred confirm intent must be single-use", TeleportAppUpdater.peekDeferredConfirmIntent())
            assertTrue("Consuming deferred confirm intent must cancel notification", canceledNotifications.get())

            // 3. Android 13+ POST_NOTIFICATIONS denied while in background -> falls back cleanly to DEFERRED_UNTIL_FOREGROUND
            postedNotifications.clear()
            TeleportAppUpdater.notificationPermissionCheckerForTesting = { false }
            val deniedIntent = allocateStubIntent()
            val deferredRoute = TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction(deniedIntent)
            )
            assertEquals(TeleportAppUpdater.PendingUserActionDispatchRoute.DEFERRED_UNTIL_FOREGROUND, deferredRoute)
            assertTrue("Notification poster must NOT run when POST_NOTIFICATIONS is denied", postedNotifications.isEmpty())
            assertNotNull("Deferred intent must still be cached when notification permission is denied", TeleportAppUpdater.peekDeferredConfirmIntent())
        } finally {
            TeleportAppUpdater.clearActiveInstallResultListener(listener)
            TeleportAppUpdater.clearDeferredConfirmIntent(fakeCtx)
            TeleportAppUpdater.mainThreadDispatcherForTesting = null
            TeleportAppUpdater.notificationPermissionCheckerForTesting = null
            TeleportAppUpdater.backgroundNotificationPosterForTesting = null
            TeleportAppUpdater.notificationCancellerForTesting = null
            TeleportAppUpdater.confirmIntentCopierForTesting = null
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun dispatchVerifiedInstallCallback_guaranteesCleanupOnSuccessAndNonFallbackFailureEvenWithListenerOrBackground() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_cleanup")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        val listenerOutcomes = mutableListOf<TeleportAppUpdater.InstallCallbackOutcome>()
        val listener = TeleportAppUpdater.InstallResultListener { outcome ->
            listenerOutcomes.add(outcome)
        }
        val cleanupThreads = mutableListOf<String>()
        val notificationCancels = mutableListOf<Unit>()

        try {
            TeleportAppUpdater.mainThreadDispatcherForTesting = { runnable -> runnable.run() }
            TeleportAppUpdater.notificationPermissionCheckerForTesting = { true }
            TeleportAppUpdater.backgroundNotificationPosterForTesting = { _, _ -> true }
            TeleportAppUpdater.notificationCancellerForTesting = { notificationCancels.add(Unit) }
            TeleportAppUpdater.confirmIntentCopierForTesting = { it }

            val updatesDir = File(fakeCtx.cacheDir, "apk_updates").apply { mkdirs() }
            val stagedApk1 = File(updatesDir, "teleport-update-success.apk").apply { writeBytes(ByteArray(32)) }

            // Seed a deferred confirm intent from background first
            TeleportAppUpdater.onInstallListenerBackground(listener)
            TeleportAppUpdater.handleBackgroundPendingUserAction(fakeCtx, allocateStubIntent())
            assertNotNull(TeleportAppUpdater.peekDeferredConfirmIntent())

            // 1. Success while listener is STILL attached (simulating finishing/destroyed Activity) ->
            //    cleanup MUST run on pendingSessionDiskExecutor AND clear deferred intent/notification
            val successDone = CountDownLatch(1)
            TeleportAppUpdater.onInstallListenerForeground(listener)
            TeleportAppUpdater.cleanupStagedApksHookForTesting = { ctx ->
                cleanupThreads.add(Thread.currentThread().name)
                TeleportAppUpdater.cleanupStagedApks(ctx)
            }
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Success
            ) {
                successDone.countDown()
            }
            assertTrue("Success cleanup must complete on disk executor", successDone.await(3, TimeUnit.SECONDS))
            assertFalse("Staged APK must be deleted on Success even when listener is attached", stagedApk1.exists())
            assertNull("Deferred confirm intent must be cleared on Success", TeleportAppUpdater.peekDeferredConfirmIntent())
            assertTrue("Notification must be cancelled on Success", notificationCancels.isNotEmpty())
            assertEquals("Listener must receive Success outcome", 1, listenerOutcomes.size)
            assertEquals(TeleportAppUpdater.InstallCallbackOutcome.Success, listenerOutcomes[0])
            assertTrue(
                "Cleanup must run on tp-apk-session-disk disk executor (was ${cleanupThreads.lastOrNull()})",
                cleanupThreads.lastOrNull() == "tp-apk-session-disk"
            )

            // 2. Non-fallbackable Failure (e.g. STATUS_FAILURE_ABORTED / CONFLICT) -> MUST also run cleanup
            val stagedApk2 = File(updatesDir, "teleport-update-aborted.apk").apply { writeBytes(ByteArray(32)) }
            val abortDone = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Failure(
                    status = PackageInstaller.STATUS_FAILURE_ABORTED,
                    message = "Aborted",
                    allowFileProviderFallback = false
                )
            ) {
                abortDone.countDown()
            }
            assertTrue("Non-fallback Failure cleanup must complete on disk executor", abortDone.await(3, TimeUnit.SECONDS))
            assertFalse("Staged APK must be deleted on non-fallback Failure", stagedApk2.exists())
            assertEquals(2, cleanupThreads.size)
            assertEquals("Listener must receive non-fallback Failure outcome", 2, listenerOutcomes.size)
            val abortedOutcome = listenerOutcomes[1] as TeleportAppUpdater.InstallCallbackOutcome.Failure
            assertEquals(PackageInstaller.STATUS_FAILURE_ABORTED, abortedOutcome.status)
            assertFalse(abortedOutcome.allowFileProviderFallback)

            // 3. Fallbackable Failure (allowFileProviderFallback = true) in foreground -> MUST preserve staged APK for FileProvider fallback
            val stagedApk3 = File(updatesDir, "teleport-update-fallback.apk").apply { writeBytes(ByteArray(32)) }
            val fallbackDone = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Failure(
                    status = PackageInstaller.STATUS_FAILURE,
                    message = "Needs fallback",
                    allowFileProviderFallback = true
                )
            ) {
                fallbackDone.countDown()
            }
            assertTrue("Fallbackable Failure callback must complete", fallbackDone.await(3, TimeUnit.SECONDS))
            assertTrue("Staged APK must remain intact when foreground FileProvider fallback is allowed", stagedApk3.exists())
            assertEquals("Cleanup must NOT run for foreground fallbackable Failure", 2, cleanupThreads.size)
            assertEquals("Listener must receive foreground fallbackable Failure outcome", 3, listenerOutcomes.size)
            val fgFallbackOutcome = listenerOutcomes[2] as TeleportAppUpdater.InstallCallbackOutcome.Failure
            assertTrue(fgFallbackOutcome.allowFileProviderFallback)
        } finally {
            TeleportAppUpdater.clearActiveInstallResultListener(listener)
            TeleportAppUpdater.clearDeferredConfirmIntent(fakeCtx)
            TeleportAppUpdater.mainThreadDispatcherForTesting = null
            TeleportAppUpdater.notificationPermissionCheckerForTesting = null
            TeleportAppUpdater.backgroundNotificationPosterForTesting = null
            TeleportAppUpdater.notificationCancellerForTesting = null
            TeleportAppUpdater.cleanupStagedApksHookForTesting = null
            TeleportAppUpdater.confirmIntentCopierForTesting = null
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun dispatchVerifiedInstallCallback_closesAllThreeFallbackableFailureLeakPathsAndWaitsForGoAsync() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_leaks")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        val listenerOutcomes = mutableListOf<TeleportAppUpdater.InstallCallbackOutcome>()
        val listener = TeleportAppUpdater.InstallResultListener { outcome ->
            listenerOutcomes.add(outcome)
        }
        val queuedMainRunnables = mutableListOf<Runnable>()

        try {
            TeleportAppUpdater.mainThreadDispatcherForTesting = { runnable -> queuedMainRunnables.add(runnable) }
            TeleportAppUpdater.notificationPermissionCheckerForTesting = { true }
            TeleportAppUpdater.backgroundNotificationPosterForTesting = { _, _ -> true }
            TeleportAppUpdater.notificationCancellerForTesting = {}
            TeleportAppUpdater.confirmIntentCopierForTesting = { it }

            val updatesDir = File(fakeCtx.cacheDir, "apk_updates").apply { mkdirs() }

            // Leak Path 1: listener == null with fallbackable Failure -> MUST clean up staged APK
            TeleportAppUpdater.setActiveInstallResultListener(null)
            val leakApk1 = File(updatesDir, "teleport-update-null-listener.apk").apply { writeBytes(ByteArray(32)) }
            val done1 = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Failure(
                    status = PackageInstaller.STATUS_FAILURE,
                    message = "No listener",
                    allowFileProviderFallback = true
                )
            ) { done1.countDown() }
            assertTrue("listener==null cleanup must finish", done1.await(3, TimeUnit.SECONDS))
            assertFalse("Leak path 1: staged APK must be deleted when listener == null", leakApk1.exists())
            assertTrue("No listener should be invoked when listener == null", listenerOutcomes.isEmpty())

            // Leak Path 2: listener attached but in background -> MUST clean up staged APK and disable fallback
            TeleportAppUpdater.onInstallListenerBackground(listener)
            TeleportAppUpdater.setActiveInstallResultListener(listener)
            val leakApk2 = File(updatesDir, "teleport-update-bg-listener.apk").apply { writeBytes(ByteArray(32)) }
            val done2 = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Failure(
                    status = PackageInstaller.STATUS_FAILURE,
                    message = "Backgrounded",
                    allowFileProviderFallback = true
                )
            ) { done2.countDown() }
            assertFalse("goAsync must wait until main-thread delivery finishes", done2.await(150, TimeUnit.MILLISECONDS))
            assertEquals(1, queuedMainRunnables.size)
            queuedMainRunnables.removeAt(0).run()
            assertTrue("goAsync must complete once background delivery + cleanup finish", done2.await(3, TimeUnit.SECONDS))
            assertFalse("Leak path 2: staged APK must be deleted when Activity is in background", leakApk2.exists())
            assertEquals(1, listenerOutcomes.size)
            val bgOutcome = listenerOutcomes[0] as TeleportAppUpdater.InstallCallbackOutcome.Failure
            assertFalse("Backgrounded listener must receive allowFileProviderFallback = false", bgOutcome.allowFileProviderFallback)

            // Leak Path 3: foreground at dispatch, moves to background BEFORE main-thread runnable runs ->
            //              MUST re-check foreground state, disable fallback, clean up staged APK, and only THEN finish goAsync
            TeleportAppUpdater.onInstallListenerForeground(listener)
            val leakApk3 = File(updatesDir, "teleport-update-race-bg.apk").apply { writeBytes(ByteArray(32)) }
            val done3 = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Failure(
                    status = PackageInstaller.STATUS_FAILURE,
                    message = "Race before main thread",
                    allowFileProviderFallback = true
                )
            ) { done3.countDown() }
            assertEquals(1, queuedMainRunnables.size)
            assertFalse("goAsync must NOT finish before foreground runnable executes", done3.await(150, TimeUnit.MILLISECONDS))
            // Simulate Activity moving to background before runnable runs
            TeleportAppUpdater.onInstallListenerBackground(listener)
            queuedMainRunnables.removeAt(0).run()
            assertTrue("goAsync must finish after race cleanup runs", done3.await(3, TimeUnit.SECONDS))
            assertFalse("Leak path 3: staged APK must be deleted when Activity leaves foreground before main runnable", leakApk3.exists())
            assertEquals(2, listenerOutcomes.size)
            val raceOutcome = listenerOutcomes[1] as TeleportAppUpdater.InstallCallbackOutcome.Failure
            assertFalse("Raced listener must receive allowFileProviderFallback = false", raceOutcome.allowFileProviderFallback)
        } finally {
            TeleportAppUpdater.clearActiveInstallResultListener(listener)
            TeleportAppUpdater.clearDeferredConfirmIntent(fakeCtx)
            TeleportAppUpdater.mainThreadDispatcherForTesting = null
            TeleportAppUpdater.notificationPermissionCheckerForTesting = null
            TeleportAppUpdater.backgroundNotificationPosterForTesting = null
            TeleportAppUpdater.notificationCancellerForTesting = null
            TeleportAppUpdater.confirmIntentCopierForTesting = null
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun delayedPendingUserActionRunnableAfterSuccessOrClear_neverResurrectsStaleDeferredNotification() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_stale_runnable")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        val listenerOutcomes = mutableListOf<TeleportAppUpdater.InstallCallbackOutcome>()
        val listener = TeleportAppUpdater.InstallResultListener { outcome ->
            listenerOutcomes.add(outcome)
        }
        val queuedRunnables = mutableListOf<Runnable>()
        val postedNotifications = mutableListOf<Intent>()

        try {
            TeleportAppUpdater.mainThreadDispatcherForTesting = { runnable -> queuedRunnables.add(runnable) }
            TeleportAppUpdater.notificationPermissionCheckerForTesting = { true }
            TeleportAppUpdater.backgroundNotificationPosterForTesting = { _, intent ->
                postedNotifications.add(intent)
                true
            }
            TeleportAppUpdater.notificationCancellerForTesting = {}
            TeleportAppUpdater.confirmIntentCopierForTesting = { it }

            TeleportAppUpdater.onInstallListenerForeground(listener)
            val pendingDone = CountDownLatch(1)
            val route = TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.PendingUserAction(allocateStubIntent())
            ) { pendingDone.countDown() }
            assertEquals(TeleportAppUpdater.PendingUserActionDispatchRoute.FOREGROUND_LISTENER, route)
            assertEquals(1, queuedRunnables.size)
            assertFalse("goAsync for foreground PendingUserAction must wait for runnable", pendingDone.await(150, TimeUnit.MILLISECONDS))

            // Activity moves to background AND terminal Success arrives before delayed PendingUserAction runnable executes
            TeleportAppUpdater.onInstallListenerBackground(listener)
            val successDone = CountDownLatch(1)
            TeleportAppUpdater.dispatchVerifiedInstallCallback(
                fakeCtx,
                TeleportAppUpdater.InstallCallbackOutcome.Success
            ) { successDone.countDown() }
            assertEquals(2, queuedRunnables.size)

            // Execute Success runnable first, then the stale PendingUserAction runnable
            queuedRunnables[1].run()
            assertTrue(successDone.await(3, TimeUnit.SECONDS))
            queuedRunnables[0].run()
            assertTrue("goAsync for stale PendingUserAction must still finish cleanly", pendingDone.await(3, TimeUnit.SECONDS))

            assertEquals("Only Success outcome must be delivered to listener", 1, listenerOutcomes.size)
            assertEquals(TeleportAppUpdater.InstallCallbackOutcome.Success, listenerOutcomes[0])
            assertNull("Stale PendingUserAction runnable must NOT repopulate deferred confirm intent", TeleportAppUpdater.peekDeferredConfirmIntent())
            assertTrue("Stale PendingUserAction runnable must NOT post a notification after Success", postedNotifications.isEmpty())
        } finally {
            TeleportAppUpdater.clearActiveInstallResultListener(listener)
            TeleportAppUpdater.clearDeferredConfirmIntent(fakeCtx)
            TeleportAppUpdater.mainThreadDispatcherForTesting = null
            TeleportAppUpdater.notificationPermissionCheckerForTesting = null
            TeleportAppUpdater.backgroundNotificationPosterForTesting = null
            TeleportAppUpdater.notificationCancellerForTesting = null
            TeleportAppUpdater.confirmIntentCopierForTesting = null
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }

    @Test
    fun realNotificationPipelineWithoutPosterShortCircuit_validatesPendingIntentChannelPermissionsTtlDismissAndRevocation() {
        val tempDir = IsolatedAndroidTestRuntime.createTempDir("tp_updater_real_notif")
        val fakeCtx = IsolatedAndroidTestRuntime.createFakeContext(tempDir)
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()

        try {
            val updaterClass = loader.loadClass("com.teleport.app.TeleportAppUpdater")
            val updater = updaterClass.getDeclaredField("INSTANCE").get(null)
            val intentClass = loader.loadClass("android.content.Intent")
            val pendingIntentClass = loader.loadClass("android.app.PendingIntent")
            val nmClass = loader.loadClass("android.app.NotificationManager")
            val nmCompatClass = loader.loadClass("androidx.core.app.NotificationManagerCompat")
            val buildVersionClass = loader.loadClass("android.os.Build\$VERSION")
            val resolvedTargetClass = loader.loadClass("com.teleport.app.TeleportAppUpdater\$ResolvedConfirmTarget")
            val outcomePendingClass = loader.loadClass("com.teleport.app.TeleportAppUpdater\$InstallCallbackOutcome\$PendingUserAction")
            val outcomeSuccessClass = loader.loadClass("com.teleport.app.TeleportAppUpdater\$InstallCallbackOutcome\$Success")
            val outcomeFailureClass = loader.loadClass("com.teleport.app.TeleportAppUpdater\$InstallCallbackOutcome\$Failure")
            val routeClass = loader.loadClass("com.teleport.app.TeleportAppUpdater\$PendingUserActionDispatchRoute")

            val fakeNm = nmClass.getDeclaredConstructor().newInstance()
            fakeCtx.systemServices[android.content.Context.NOTIFICATION_SERVICE] = fakeNm
            pendingIntentClass.getMethod("resetForTesting").invoke(null)

            // Verify real notificationPermissionChecker / poster / canceller hooks are ALL null (NO short-circuit!)
            val sdkIntField = buildVersionClass.getField("SDK_INT")
            val setNmEnabledMethod = nmCompatClass.getMethod("setNotificationsEnabled", Boolean::class.javaPrimitiveType)

            // 1. Test real canPostUpdateNotifications across API 33 permission, global toggle, and channel importance
            val canPostMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "canPostUpdateNotifications", 1)
            sdkIntField.setInt(null, 33) // Android 13+
            setNmEnabledMethod.invoke(null, true)
            fakeCtx.grantedPermissions.clear()
            assertFalse(
                "API 33 without POST_NOTIFICATIONS permission must return false",
                IsolatedAndroidTestRuntime.invokeUnwrapping(updater, canPostMethod, fakeCtx) as Boolean
            )
            fakeCtx.grantedPermissions.add(android.Manifest.permission.POST_NOTIFICATIONS)
            assertTrue(
                "API 33 with POST_NOTIFICATIONS granted and notifications enabled must return true",
                IsolatedAndroidTestRuntime.invokeUnwrapping(updater, canPostMethod, fakeCtx) as Boolean
            )
            setNmEnabledMethod.invoke(null, false)
            assertFalse(
                "Disabled app notifications must return false",
                IsolatedAndroidTestRuntime.invokeUnwrapping(updater, canPostMethod, fakeCtx) as Boolean
            )
            setNmEnabledMethod.invoke(null, true)

            // 2. Test real buildImmutableConfirmPendingIntent (FLAG_IMMUTABLE, GRANT_URI_FLAGS_MASK stripped, FLAG_ACTIVITY_NEW_TASK)
            val rawIntent = intentClass.getDeclaredConstructor(String::class.java)
                .newInstance("android.content.pm.action.CONFIRM_INSTALL")
            val grantMask = updaterClass.getField("GRANT_URI_FLAGS_MASK").getInt(null)
            val flagNewTask = intentClass.getField("FLAG_ACTIVITY_NEW_TASK").getInt(null)
            val piImmutable = pendingIntentClass.getField("FLAG_IMMUTABLE").getInt(null)
            val piUpdateCurrent = pendingIntentClass.getField("FLAG_UPDATE_CURRENT").getInt(null)
            intentClass.getMethod("setFlags", Int::class.javaPrimitiveType).invoke(rawIntent, grantMask)

            val buildPiMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "buildImmutableConfirmPendingIntent", 2)
            val builtPi = IsolatedAndroidTestRuntime.invokeUnwrapping(updater, buildPiMethod, fakeCtx, rawIntent)!!
            val piFlags = pendingIntentClass.getMethod("getFlags").invoke(builtPi) as Int
            assertTrue("PendingIntent MUST include FLAG_IMMUTABLE", (piFlags and piImmutable) != 0)
            assertTrue("PendingIntent MUST include FLAG_UPDATE_CURRENT", (piFlags and piUpdateCurrent) != 0)
            val piInnerIntent = pendingIntentClass.getMethod("getIntent").invoke(builtPi)!!
            val piInnerFlags = intentClass.getMethod("getFlags").invoke(piInnerIntent) as Int
            assertEquals("GRANT_URI_FLAGS_MASK must be completely stripped", 0, piInnerFlags and grantMask)
            assertTrue("FLAG_ACTIVITY_NEW_TASK must be set for notification PendingIntent", (piInnerFlags and flagNewTask) != 0)
            pendingIntentClass.getMethod("resetForTesting").invoke(null)

            // 3. Test real postUpdateConfirmationNotification re-validation: untrusted target MUST be rejected
            val setResolverMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "setConfirmIntentTargetResolverForTesting", 1)
            val targetCtor = resolvedTargetClass.getDeclaredConstructor(
                String::class.java,
                String::class.java,
                Boolean::class.javaPrimitiveType,
                Boolean::class.javaPrimitiveType
            )
            val untrustedResolver: (Any?, Any?) -> Any? = { _, _ ->
                targetCtor.newInstance("com.evil.phisher", "com.evil.PhishActivity", false, false)
            }
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, setResolverMethod, untrustedResolver)

            val postNotifMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "postUpdateConfirmationNotification", 3)
            val rejectedPost = IsolatedAndroidTestRuntime.invokeUnwrapping(updater, postNotifMethod, fakeCtx, rawIntent, null) as Boolean
            assertFalse("postUpdateConfirmationNotification MUST reject non-system confirmIntent on re-validation", rejectedPost)
            val postedMap = nmClass.getMethod("getPostedNotifications").invoke(fakeNm) as Map<*, *>
            assertTrue("Rejected confirmIntent must not post any notification", postedMap.isEmpty())

            // 4. Switch resolver to trusted System PackageInstaller -> test full listener==null dispatch -> channel + notification + deleteIntent
            val trustedResolver: (Any?, Any?) -> Any? = { _, _ ->
                targetCtor.newInstance(
                    "com.google.android.packageinstaller",
                    "com.android.packageinstaller.InstallStaging",
                    true,
                    true
                )
            }
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, setResolverMethod, trustedResolver)

            var fakeNowMs = 1_800_000_000_000L
            val setClockMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "setClockMsProviderForTesting", 1)
            val clockProvider: () -> Long = { fakeNowMs }
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, setClockMethod, clockProvider)

            val dispatchMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "dispatchVerifiedInstallCallback", 3)
            val pendingOutcome = outcomePendingClass.getDeclaredConstructor(intentClass).newInstance(rawIntent)
            val bgRoute = IsolatedAndroidTestRuntime.invokeUnwrapping(updater, dispatchMethod, fakeCtx, pendingOutcome, null)
            val expectedBgRoute = routeClass.getMethod("valueOf", String::class.java)
                .invoke(null, "BACKGROUND_NOTIFICATION")
            assertEquals("listener == null with notification permission must route to BACKGROUND_NOTIFICATION", expectedBgRoute, bgRoute)

            // Verify channel creation
            val channelId = updaterClass.getField("UPDATE_NOTIFICATION_CHANNEL_ID").get(null) as String
            val createdChannel = nmClass.getMethod("getNotificationChannel", String::class.java).invoke(fakeNm, channelId)
            assertNotNull("Update notification channel must be created on API 26+", createdChannel)
            val channelImportance = createdChannel!!.javaClass.getMethod("getImportance").invoke(createdChannel) as Int
            assertEquals(4, channelImportance) // IMPORTANCE_HIGH

            // Verify posted notification contentIntent + deleteIntent
            val notifId = updaterClass.getField("UPDATE_CONFIRM_NOTIFICATION_ID").getInt(null)
            val postedNotif = postedMap[notifId]
            assertNotNull("Notification 41201 must be posted via real NotificationManager", postedNotif)
            val contentPi = postedNotif!!.javaClass.getMethod("getContentIntent").invoke(postedNotif)!!
            val deletePi = postedNotif.javaClass.getMethod("getDeleteIntent").invoke(postedNotif)!!
            assertTrue("Notification contentIntent must be immutable", ((pendingIntentClass.getMethod("getFlags").invoke(contentPi) as Int) and piImmutable) != 0)
            assertTrue("Notification deleteIntent must be immutable", ((pendingIntentClass.getMethod("getFlags").invoke(deletePi) as Int) and piImmutable) != 0)
            val deleteInnerIntent = pendingIntentClass.getMethod("getIntent").invoke(deletePi)!!
            assertEquals(
                updaterClass.getField("ACTION_APK_UPDATE_CONFIRM_DISMISSED").get(null),
                intentClass.getMethod("getAction").invoke(deleteInnerIntent)
            )
            assertEquals(1, pendingIntentClass.getMethod("getActiveActivityCount").invoke(null))
            assertEquals(1, pendingIntentClass.getMethod("getActiveBroadcastCount").invoke(null))

            // 5. Verify notification channel IMPORTANCE_NONE disables canPostUpdateNotifications
            createdChannel.javaClass.getMethod("setImportance", Int::class.javaPrimitiveType).invoke(createdChannel, 0)
            assertFalse(
                "Channel with IMPORTANCE_NONE must make canPostUpdateNotifications return false",
                IsolatedAndroidTestRuntime.invokeUnwrapping(updater, canPostMethod, fakeCtx) as Boolean
            )
            createdChannel.javaClass.getMethod("setImportance", Int::class.javaPrimitiveType).invoke(createdChannel, 4)

            // 6. Verify swipe dismiss broadcast clears deferred intent & revokes PendingIntents via FLAG_NO_CREATE | FLAG_IMMUTABLE
            val onDismissMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "onUpdateConfirmNotificationDismissed", 2)
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, onDismissMethod, fakeCtx, deleteInnerIntent)
            val peekMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "peekDeferredConfirmIntent", 1)
            assertNull("Swipe dismissal must clear pendingDeferredConfirmIntent", IsolatedAndroidTestRuntime.invokeUnwrapping(updater, peekMethod, fakeNowMs))
            assertTrue("Content PendingIntent must be revoked on cancel", pendingIntentClass.getMethod("getCanceled").invoke(contentPi) as Boolean)
            assertTrue("Delete PendingIntent must be revoked on cancel", pendingIntentClass.getMethod("getCanceled").invoke(deletePi) as Boolean)
            assertEquals(0, pendingIntentClass.getMethod("getActiveActivityCount").invoke(null))
            assertEquals(0, pendingIntentClass.getMethod("getActiveBroadcastCount").invoke(null))

            // 7. Verify TTL expiry of pendingDeferredConfirmIntent (PENDING_SESSION_TTL_MS = 15 min)
            val ttlMs = updaterClass.getField("PENDING_SESSION_TTL_MS").getLong(null)
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, dispatchMethod, fakeCtx, pendingOutcome, null)
            assertNotNull("Deferred confirm intent must be present before TTL", IsolatedAndroidTestRuntime.invokeUnwrapping(updater, peekMethod, fakeNowMs + ttlMs - 1_000L))
            fakeNowMs += ttlMs + 1_000L
            val consumeMethod = IsolatedAndroidTestRuntime.findMethod(updaterClass, "consumeDeferredConfirmIntent", 2)
            assertNull(
                "Expired deferred confirm intent must return null on consumeDeferredConfirmIntent",
                IsolatedAndroidTestRuntime.invokeUnwrapping(updater, consumeMethod, fakeCtx, fakeNowMs)
            )
            assertEquals("Expired consume must revoke active activity PendingIntent", 0, pendingIntentClass.getMethod("getActiveActivityCount").invoke(null))

            // 8. Verify Success and Failure with listener == null clean up staged APK and cancel notification without short-circuit
            val updatesDir = File(fakeCtx.cacheDir, "apk_updates").apply { mkdirs() }
            val stagedSuccessApk = File(updatesDir, "real-success.apk").apply { writeBytes(ByteArray(32)) }
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, dispatchMethod, fakeCtx, pendingOutcome, null)
            assertEquals(1, postedMap.size)
            val successDone = CountDownLatch(1)
            val onSuccessComplete: () -> Unit = { successDone.countDown() }
            val successOutcome = outcomeSuccessClass.getDeclaredField("INSTANCE").get(null)
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, dispatchMethod, fakeCtx, successOutcome, onSuccessComplete)
            assertTrue("Real Success cleanup must complete", successDone.await(3, TimeUnit.SECONDS))
            assertFalse("Real Success must delete staged APK when listener == null", stagedSuccessApk.exists())
            assertTrue("Real Success must cancel posted notification", postedMap.isEmpty())
            assertEquals("Real Success must revoke activity PendingIntent", 0, pendingIntentClass.getMethod("getActiveActivityCount").invoke(null))

            val stagedFailApk = File(updatesDir, "real-failure-fallback.apk").apply { writeBytes(ByteArray(32)) }
            val failDone = CountDownLatch(1)
            val onFailComplete: () -> Unit = { failDone.countDown() }
            val failOutcome = outcomeFailureClass.getDeclaredConstructor(
                Int::class.javaPrimitiveType,
                String::class.java,
                Boolean::class.javaPrimitiveType
            ).newInstance(1, "Fallbackable failure with null listener", true)
            IsolatedAndroidTestRuntime.invokeUnwrapping(updater, dispatchMethod, fakeCtx, failOutcome, onFailComplete)
            assertTrue("Real Failure cleanup must complete", failDone.await(3, TimeUnit.SECONDS))
            assertFalse("Real fallbackable Failure with listener == null must delete staged APK", stagedFailApk.exists())
        } finally {
            IsolatedAndroidTestRuntime.deleteRecursivelyQuietly(tempDir)
        }
    }
}

