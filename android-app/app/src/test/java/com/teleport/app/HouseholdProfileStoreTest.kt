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
}
