package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HouseholdProfileStoreTest {

    @Test
    fun pbkdf2PinHashing_verifiesCorrectPinAndRejectsWrongPin() {
        val pair = HouseholdProfileStore.hashPinPbkdf2("4829")
        assertEquals(32, pair.saltHex.length)
        assertEquals(64, pair.hashHex.length)
        assertTrue(HouseholdProfileStore.verifyPinPbkdf2("4829", pair.saltHex, pair.hashHex))
        assertFalse(HouseholdProfileStore.verifyPinPbkdf2("0000", pair.saltHex, pair.hashHex))
        assertFalse(HouseholdProfileStore.isValidPinFormat("123"))
        assertFalse(HouseholdProfileStore.isValidPinFormat("abcd"))

        val secondPair = HouseholdProfileStore.hashPinPbkdf2("4829")
        assertNotEquals("Salted PBKDF2 hashes must differ for fresh CSPRNG salts", pair.saltHex, secondPair.saltHex)
        assertNotEquals(pair.hashHex, secondPair.hashHex)
    }

    @Test
    fun pinAttemptCooldown_locksAfterFiveFailuresAndUnlocksAfter30Seconds() {
        val pair = HouseholdProfileStore.hashPinPbkdf2("1357")
        var profile = HouseholdProfileStore.HouseholdProfile(
            id = "kids",
            name = "Kinder",
            maxFskAge = 6,
            pinSaltHex = pair.saltHex,
            pinHashHex = pair.hashHex
        )
        val t0 = 1_760_000_000_000L

        for (i in 1..4) {
            val res = HouseholdProfileStore.evaluatePinAttempt(profile, "9999", t0 + i * 100L)
            assertFalse(res.success)
            assertEquals(0L, res.cooldownRemainingMs)
            profile = res.updatedProfile
        }

        // 5th wrong attempt triggers 30s cooldown
        val fifthFail = HouseholdProfileStore.evaluatePinAttempt(profile, "9999", t0 + 500L)
        assertFalse(fifthFail.success)
        assertEquals(HouseholdProfileStore.PIN_COOLDOWN_MS, fifthFail.cooldownRemainingMs)
        profile = fifthFail.updatedProfile

        // Even the right PIN is blocked during cooldown
        val duringLock = HouseholdProfileStore.evaluatePinAttempt(profile, "1357", t0 + 10_000L)
        assertFalse(duringLock.success)
        assertTrue(duringLock.cooldownRemainingMs > 0L)

        // After cooldown expires, right PIN succeeds and resets lock
        val afterLock = HouseholdProfileStore.evaluatePinAttempt(
            profile,
            "1357",
            t0 + 500L + HouseholdProfileStore.PIN_COOLDOWN_MS + 1L
        )
        assertTrue(afterLock.success)
        assertEquals(0L, afterLock.cooldownRemainingMs)
        assertEquals(0, afterLock.failedAttempts)
    }

    @Test
    fun fskRatingAndMaxFiveProfilesEnforced() {
        val pair = HouseholdProfileStore.hashPinPbkdf2("2468")
        val kids = HouseholdProfileStore.HouseholdProfile(
            id = "kids",
            name = "Kinder",
            maxFskAge = 6,
            pinSaltHex = pair.saltHex,
            pinHashHex = pair.hashHex
        )
        assertTrue(HouseholdProfileStore.isContentAllowed(6, kids, isPinTemporarilyUnlocked = false))
        assertFalse(HouseholdProfileStore.isContentAllowed(12, kids, isPinTemporarilyUnlocked = false))
        assertTrue(HouseholdProfileStore.isContentAllowed(16, kids, isPinTemporarilyUnlocked = true))

        val guest = HouseholdProfileStore.HouseholdProfile(
            id = "guest",
            name = "Gast",
            maxFskAge = 18,
            isGuest = true
        )
        assertTrue(HouseholdProfileStore.isContentAllowed(16, guest, isPinTemporarilyUnlocked = false))
        assertFalse("Guest profile must never exceed FSK 16 even if passed 18", HouseholdProfileStore.isContentAllowed(18, guest, isPinTemporarilyUnlocked = true))

        val fiveProfiles = (1..5).map { i ->
            HouseholdProfileStore.HouseholdProfile(id = "p_$i", name = "Profil $i")
        }
        assertTrue("Updating existing profile within 5 limit must be allowed", HouseholdProfileStore.canAddProfile(fiveProfiles, "p_3"))
        assertFalse("Adding a 6th profile must be rejected", HouseholdProfileStore.canAddProfile(fiveProfiles, "p_6"))
        assertFalse("Unsafe profile_id must be rejected", HouseholdProfileStore.canAddProfile(emptyList(), "../bad"))
    }

    @Test
    fun pbkdf2Fallback32_matchesStandardSecretKeyFactoryByteForByte() {
        val salt = ByteArray(16) { idx -> (idx * 17 + 5).toByte() }
        val stdPair = HouseholdProfileStore.hashPinPbkdf2("4829", salt)
        val fallbackBytes = HouseholdProfileStore.pbkdf2HmacSha256Fallback32(
            passwordChars = "4829".toCharArray(),
            salt = salt,
            iterations = HouseholdProfileStore.PBKDF2_ITERATIONS
        )
        val fallbackHex = fallbackBytes.joinToString("") { "%02x".format(it) }
        assertEquals("API-24/25 HMAC-SHA256 PBKDF2 fallback must match SecretKeyFactory output exactly", stdPair.hashHex, fallbackHex)
        assertTrue(HouseholdProfileStore.verifyPinPbkdf2("4829", stdPair.saltHex, fallbackHex))
        assertFalse(HouseholdProfileStore.verifyPinPbkdf2("1234", stdPair.saltHex, fallbackHex))
    }

    @Test
    fun profileSwitchAndEditGuards_blockGuestAndRequirePinForAdminAndFskEdits() {
        val adminPin = HouseholdProfileStore.hashPinPbkdf2("1111")
        val kidsPin = HouseholdProfileStore.hashPinPbkdf2("2222")

        val adminNoPin = HouseholdProfileStore.HouseholdProfile(
            id = HouseholdProfileStore.DEFAULT_PROFILE_ID,
            name = "Standard (Admin)",
            maxFskAge = 18
        )
        val adminWithPin = adminNoPin.copy(pinSaltHex = adminPin.saltHex, pinHashHex = adminPin.hashHex)
        val kidsWithPin = HouseholdProfileStore.HouseholdProfile(
            id = "kids",
            name = "Kinder",
            maxFskAge = 6,
            pinSaltHex = kidsPin.saltHex,
            pinHashHex = kidsPin.hashHex
        )
        val kidsNoPin = HouseholdProfileStore.HouseholdProfile(
            id = "kids_open",
            name = "Kinder Offen",
            maxFskAge = 6
        )
        val guest = HouseholdProfileStore.HouseholdProfile(
            id = HouseholdProfileStore.GUEST_PROFILE_ID,
            name = "Gast",
            maxFskAge = 16,
            isGuest = true
        )
        val now = 1_760_000_000_000L
        val guestFutureExp = now + 3_600_000L

        // 1. Locked Kids profile cannot switch to Admin without Kids PIN
        val switchFromLockedKids = HouseholdProfileStore.evaluateProfileSwitchGuard(
            profiles = listOf(adminNoPin, kidsWithPin),
            activeProfile = kidsWithPin,
            targetProfile = adminNoPin,
            isActivePinUnlocked = false
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.RequirePin(kidsWithPin), switchFromLockedKids)

        // 2. Un-PINned Kids profile cannot switch to Admin when Admin has PIN
        val switchToPinnedAdmin = HouseholdProfileStore.evaluateProfileSwitchGuard(
            profiles = listOf(adminWithPin, kidsNoPin),
            activeProfile = kidsNoPin,
            targetProfile = adminWithPin,
            isActivePinUnlocked = false
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.RequirePin(adminWithPin), switchToPinnedAdmin)

        // 3. Active Guest cannot switch to Admin without Admin PIN (if PIN exists) or is blocked (if no PIN exists)
        val guestSwitchWithAdminPin = HouseholdProfileStore.evaluateProfileSwitchGuard(
            profiles = listOf(adminWithPin, guest),
            activeProfile = guest,
            targetProfile = adminWithPin,
            isActivePinUnlocked = false,
            guestExpiresAtMs = guestFutureExp,
            nowMs = now
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.RequirePin(adminWithPin), guestSwitchWithAdminPin)

        val guestSwitchNoPin = HouseholdProfileStore.evaluateProfileSwitchGuard(
            profiles = listOf(adminNoPin, guest),
            activeProfile = guest,
            targetProfile = adminNoPin,
            isActivePinUnlocked = false,
            guestExpiresAtMs = guestFutureExp,
            nowMs = now
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.BlockedGuest, guestSwitchNoPin)

        // 4. Guest can never edit/create profiles or change FSK/PIN
        val guestEdit = HouseholdProfileStore.evaluateProfileEditGuard(
            profiles = listOf(adminNoPin, guest),
            activeProfile = guest,
            targetProfileId = "kids",
            isActivePinUnlocked = false
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.BlockedGuest, guestEdit)

        // 5. Locked Kids profile cannot edit itself or create new FSK-18 profile without PIN
        val lockedKidsEdit = HouseholdProfileStore.evaluateProfileEditGuard(
            profiles = listOf(adminNoPin, kidsWithPin),
            activeProfile = kidsWithPin,
            targetProfileId = "kids",
            isActivePinUnlocked = false
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.RequirePin(kidsWithPin), lockedKidsEdit)

        // 6. Un-PINned Kids profile cannot edit/create profiles when Admin has PIN
        val unpinnedKidsEditWithAdminPin = HouseholdProfileStore.evaluateProfileEditGuard(
            profiles = listOf(adminWithPin, kidsNoPin),
            activeProfile = kidsNoPin,
            targetProfileId = "new_adult",
            isActivePinUnlocked = false
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.RequirePin(adminWithPin), unpinnedKidsEditWithAdminPin)

        // 7. Unlocked Admin can edit profiles freely
        val unlockedAdminEdit = HouseholdProfileStore.evaluateProfileEditGuard(
            profiles = listOf(adminWithPin, kidsNoPin),
            activeProfile = adminWithPin,
            targetProfileId = "kids_open",
            isActivePinUnlocked = true
        )
        assertEquals(HouseholdProfileStore.ProfileGuardDecision.Allowed, unlockedAdminEdit)
    }
}
