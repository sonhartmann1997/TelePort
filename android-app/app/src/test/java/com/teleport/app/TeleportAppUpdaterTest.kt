package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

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
}
