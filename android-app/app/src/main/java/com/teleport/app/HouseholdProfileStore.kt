package com.teleport.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.nio.CharBuffer
import java.security.MessageDigest
import java.security.NoSuchAlgorithmException
import java.security.SecureRandom
import java.util.Arrays
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Local Household Profile, FSK-PIN (PBKDF2-HMAC-SHA256) & Guest-Session Store (Stage 3 Step 5.4).
 *
 * Security invariants:
 * - Max 5 non-deleted profiles per household (`MAX_HOUSEHOLD_PROFILES = 5`).
 * - FSK-PIN is NEVER stored in plaintext; stored strictly as 16-byte CSPRNG salt + 120,000-iter PBKDF2-SHA256 hash.
 * - Verification uses Constant-Time `MessageDigest.isEqual`.
 * - 5 failed attempts trigger a 30-second cooldown (`PIN_COOLDOWN_MS = 30_000L`).
 * - Guest profile (`id == "guest"` / `isGuest == true`) enforces read-only UI mode and expires automatically.
 */
object HouseholdProfileStore {

    const val MAX_HOUSEHOLD_PROFILES = 5
    const val DEFAULT_PROFILE_ID = "default"
    const val GUEST_PROFILE_ID = "guest"
    const val PBKDF2_ITERATIONS = 120_000
    const val MAX_PIN_ATTEMPTS = 5
    const val PIN_COOLDOWN_MS = 30_000L

    private const val PREFS_NAME = "teleport_household_profiles_v1"
    private const val KEY_PROFILES_JSON = "profiles_json"
    private const val PREF_ACTIVE_PROFILE_ID = "active_profile_id"
    private const val KEY_GUEST_EXPIRES_AT = "guest_expires_at"
    private const val KEY_GUEST_LABEL = "guest_label"
    private const val PREF_ADULT_UNLOCKED_UNTIL_MS = "pin_unlocked_until_ms"

    private val SAFE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")
    private val PIN_REGEX = Regex("^\\d{4}$")
    private val storeLock = Any()

    data class HouseholdProfile(
        val id: String,
        val name: String,
        val avatarEmoji: String = "👤",
        val maxFskAge: Int = 18,
        val isGuest: Boolean = false,
        val pinSaltHex: String = "",
        val pinHashHex: String = "",
        val failedPinAttempts: Int = 0,
        val lockedUntilMs: Long = 0L,
        val updatedAt: Long = System.currentTimeMillis()
    ) {
        val hasPin: Boolean
            get() = pinSaltHex.length == 32 && pinHashHex.length == 64

        fun toPublicJson(): JSONObject {
            return JSONObject().apply {
                put("id", id)
                put("name", name)
                put("avatar_emoji", avatarEmoji)
                put("max_fsk_age", maxFskAge)
                put("is_guest", isGuest)
                put("has_pin", hasPin)
                put("updated_at", updatedAt)
            }
        }
    }

    data class PinHashPair(
        val saltHex: String,
        val hashHex: String
    )

    data class PinCheckResult(
        val success: Boolean,
        val cooldownRemainingMs: Long,
        val failedAttempts: Int,
        val updatedProfile: HouseholdProfile
    )

    sealed class ProfileGuardDecision {
        object Allowed : ProfileGuardDecision()
        object BlockedGuest : ProfileGuardDecision()
        data class RequirePin(val guardProfile: HouseholdProfile) : ProfileGuardDecision()
    }

    fun sanitizeProfileId(raw: String): String {
        val trimmed = raw.trim()
        require(SAFE_ID_REGEX.matches(trimmed)) { "INVALID_PROFILE_ID" }
        return trimmed
    }

    fun isValidPinFormat(pin: String): Boolean {
        return PIN_REGEX.matches(pin.trim())
    }

    internal fun pbkdf2HmacSha256Fallback32(
        passwordChars: CharArray,
        salt: ByteArray,
        iterations: Int
    ): ByteArray {
        require(iterations > 0) { "PBKDF2 iterations must be positive" }
        var passwordBytes: ByteArray? = null
        var saltBlock: ByteArray? = null
        var u: ByteArray? = null
        var out: ByteArray? = null
        var completed = false
        try {
            val bb = Charsets.UTF_8.encode(CharBuffer.wrap(passwordChars))
            try {
                val pw = ByteArray(bb.remaining())
                passwordBytes = pw
                bb.get(pw)
            } finally {
                if (bb.hasArray()) {
                    Arrays.fill(bb.array(), 0.toByte())
                }
            }
            val sb = ByteArray(salt.size + 4)
            saltBlock = sb
            System.arraycopy(salt, 0, sb, 0, salt.size)
            sb[salt.size + 3] = 1.toByte() // RFC 2898 block index 1 (32-byte DK = 1 SHA-256 block)

            val prov = TeleportCryptoV2.resolveSymmetricProvider()
            val mac = if (prov != null) Mac.getInstance("HmacSHA256", prov) else Mac.getInstance("HmacSHA256")
            check(mac.provider.name != "BC") { "Forbidden BouncyCastle provider for HmacSHA256" }
            mac.init(SecretKeySpec(passwordBytes!!, "HmacSHA256"))
            var prev = mac.doFinal(sb)
            u = prev
            val acc = prev.copyOf()
            out = acc
            for (iter in 2..iterations) {
                val next = mac.doFinal(prev)
                Arrays.fill(prev, 0.toByte())
                prev = next
                u = next
                for (j in acc.indices) {
                    acc[j] = (acc[j].toInt() xor next[j].toInt()).toByte()
                }
            }
            completed = true
            return acc
        } finally {
            u?.let { Arrays.fill(it, 0.toByte()) }
            if (!completed) {
                out?.let { Arrays.fill(it, 0.toByte()) }
            }
            passwordBytes?.let { Arrays.fill(it, 0.toByte()) }
            saltBlock?.let { Arrays.fill(it, 0.toByte()) }
        }
    }

    fun hashPinPbkdf2(pin: String, saltBytesInput: ByteArray? = null): PinHashPair {
        val normalized = pin.trim()
        require(isValidPinFormat(normalized)) { "FSK-PIN muss genau 4 Ziffern haben." }
        val salt = saltBytesInput?.copyOf() ?: ByteArray(16).also { SecureRandom().nextBytes(it) }
        require(salt.size == 16) { "Salt muss 16 Bytes lang sein." }
        val chars = normalized.toCharArray()
        val spec = PBEKeySpec(chars, salt, PBKDF2_ITERATIONS, 256)
        return try {
            val derived = try {
                val skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                skf.generateSecret(spec).encoded
            } catch (_: NoSuchAlgorithmException) {
                // Android API 24/25 (Fire OS 6) lacks PBKDF2WithHmacSHA256 in SecretKeyFactory.
                pbkdf2HmacSha256Fallback32(chars, salt, PBKDF2_ITERATIONS)
            }
            try {
                PinHashPair(
                    saltHex = salt.joinToString("") { "%02x".format(it) },
                    hashHex = derived.joinToString("") { "%02x".format(it) }
                )
            } finally {
                derived.fill(0)
            }
        } finally {
            spec.clearPassword()
            chars.fill('\u0000')
        }
    }

    fun verifyPinPbkdf2(pin: String, saltHex: String, expectedHashHex: String): Boolean {
        if (!isValidPinFormat(pin) || saltHex.length != 32 || expectedHashHex.length != 64) {
            return false
        }
        val salt = hexToBytes(saltHex) ?: return false
        val expected = hexToBytes(expectedHashHex) ?: return false
        val computed = hashPinPbkdf2(pin, salt)
        val computedBytes = hexToBytes(computed.hashHex) ?: return false
        return try {
            MessageDigest.isEqual(computedBytes, expected)
        } finally {
            computedBytes.fill(0)
            expected.fill(0)
        }
    }

    fun evaluatePinAttempt(
        profile: HouseholdProfile,
        candidatePin: String,
        nowMs: Long = System.currentTimeMillis()
    ): PinCheckResult {
        if (!profile.hasPin) {
            return PinCheckResult(
                success = true,
                cooldownRemainingMs = 0L,
                failedAttempts = 0,
                updatedProfile = profile
            )
        }
        if (profile.lockedUntilMs > nowMs) {
            return PinCheckResult(
                success = false,
                cooldownRemainingMs = profile.lockedUntilMs - nowMs,
                failedAttempts = profile.failedPinAttempts,
                updatedProfile = profile
            )
        }
        val ok = verifyPinPbkdf2(candidatePin, profile.pinSaltHex, profile.pinHashHex)
        return if (ok) {
            val reset = profile.copy(failedPinAttempts = 0, lockedUntilMs = 0L, updatedAt = nowMs)
            PinCheckResult(
                success = true,
                cooldownRemainingMs = 0L,
                failedAttempts = 0,
                updatedProfile = reset
            )
        } else {
            val nextFails = profile.failedPinAttempts + 1
            val lockUntil = if (nextFails >= MAX_PIN_ATTEMPTS) nowMs + PIN_COOLDOWN_MS else 0L
            val nextResetFails = if (nextFails >= MAX_PIN_ATTEMPTS) 0 else nextFails
            val updated = profile.copy(
                failedPinAttempts = nextResetFails,
                lockedUntilMs = lockUntil,
                updatedAt = nowMs
            )
            PinCheckResult(
                success = false,
                cooldownRemainingMs = if (lockUntil > nowMs) lockUntil - nowMs else 0L,
                failedAttempts = nextFails,
                updatedProfile = updated
            )
        }
    }

    fun isContentAllowed(fskAge: Int?, profile: HouseholdProfile, isPinTemporarilyUnlocked: Boolean): Boolean {
        val rating = (fskAge ?: 0).coerceAtLeast(0)
        if (profile.isGuest) {
            return rating <= profile.maxFskAge.coerceAtMost(16)
        }
        if (rating <= profile.maxFskAge) return true
        return profile.hasPin && isPinTemporarilyUnlocked
    }

    fun canAddProfile(existingProfiles: List<HouseholdProfile>, newId: String): Boolean {
        val safeId = runCatching { sanitizeProfileId(newId) }.getOrNull() ?: return false
        if (existingProfiles.any { it.id == safeId }) return true
        return existingProfiles.size < MAX_HOUSEHOLD_PROFILES
    }

    fun evaluateProfileSwitchGuard(
        profiles: List<HouseholdProfile>,
        activeProfile: HouseholdProfile,
        targetProfile: HouseholdProfile,
        isActivePinUnlocked: Boolean,
        guestExpiresAtMs: Long = 0L,
        nowMs: Long = System.currentTimeMillis()
    ): ProfileGuardDecision {
        if (targetProfile.id == activeProfile.id) {
            return ProfileGuardDecision.Allowed
        }
        val defaultProfile = profiles.firstOrNull { it.id == DEFAULT_PROFILE_ID }

        if (activeProfile.isGuest) {
            val pinHolder = targetProfile.takeIf { it.hasPin }
                ?: defaultProfile?.takeIf { it.hasPin }
                ?: profiles.firstOrNull { !it.isGuest && it.hasPin }
            if (pinHolder != null) {
                return ProfileGuardDecision.RequirePin(pinHolder)
            }
            if (guestExpiresAtMs <= 0L || guestExpiresAtMs > nowMs) {
                return ProfileGuardDecision.BlockedGuest
            }
            return ProfileGuardDecision.Allowed
        }

        if (activeProfile.hasPin && !isActivePinUnlocked) {
            return ProfileGuardDecision.RequirePin(activeProfile)
        }

        if (targetProfile.hasPin) {
            return ProfileGuardDecision.RequirePin(targetProfile)
        }

        val elevatesToAdminOrHigherFsk =
            targetProfile.id == DEFAULT_PROFILE_ID || targetProfile.maxFskAge > activeProfile.maxFskAge
        if (elevatesToAdminOrHigherFsk && defaultProfile != null && defaultProfile.hasPin) {
            return ProfileGuardDecision.RequirePin(defaultProfile)
        }

        return ProfileGuardDecision.Allowed
    }

    fun evaluateProfileEditGuard(
        profiles: List<HouseholdProfile>,
        activeProfile: HouseholdProfile,
        targetProfileId: String,
        isActivePinUnlocked: Boolean
    ): ProfileGuardDecision {
        if (activeProfile.isGuest) {
            return ProfileGuardDecision.BlockedGuest
        }
        if (activeProfile.hasPin && !isActivePinUnlocked) {
            return ProfileGuardDecision.RequirePin(activeProfile)
        }
        val targetExisting = profiles.firstOrNull { it.id == targetProfileId }
        if (targetExisting != null && targetExisting.hasPin && !(targetExisting.id == activeProfile.id && isActivePinUnlocked)) {
            return ProfileGuardDecision.RequirePin(targetExisting)
        }
        val defaultProfile = profiles.firstOrNull { it.id == DEFAULT_PROFILE_ID }
        if (defaultProfile != null && defaultProfile.hasPin && !(activeProfile.id == defaultProfile.id && isActivePinUnlocked)) {
            return ProfileGuardDecision.RequirePin(defaultProfile)
        }
        return ProfileGuardDecision.Allowed
    }

    private fun hexToBytes(hex: String): ByteArray? {
        if (hex.length % 2 != 0) return null
        return try {
            ByteArray(hex.length / 2) { i ->
                hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        } catch (_e: Exception) {
            null
        }
    }

    private fun defaultSeedProfiles(): List<HouseholdProfile> {
        val now = System.currentTimeMillis()
        return listOf(
            HouseholdProfile(
                id = DEFAULT_PROFILE_ID,
                name = "Standard (Admin)",
                avatarEmoji = "🎬",
                maxFskAge = 18,
                isGuest = false,
                updatedAt = now
            )
        )
    }

    fun listProfiles(context: Context): List<HouseholdProfile> {
        synchronized(storeLock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_PROFILES_JSON, null) ?: return defaultSeedProfiles()
            return try {
                val arr = JSONArray(raw)
                val out = mutableListOf<HouseholdProfile>()
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id", "").trim()
                    if (!SAFE_ID_REGEX.matches(id)) continue
                    out.add(
                        HouseholdProfile(
                            id = id,
                            name = obj.optString("name", id).ifBlank { id },
                            avatarEmoji = obj.optString("avatarEmoji", "👤").ifBlank { "👤" },
                            maxFskAge = obj.optInt("maxFskAge", 18).coerceIn(0, 18),
                            isGuest = obj.optBoolean("isGuest", id == GUEST_PROFILE_ID),
                            pinSaltHex = obj.optString("pinSaltHex", ""),
                            pinHashHex = obj.optString("pinHashHex", ""),
                            failedPinAttempts = obj.optInt("failedPinAttempts", 0).coerceAtLeast(0),
                            lockedUntilMs = obj.optLong("lockedUntilMs", 0L).coerceAtLeast(0L),
                            updatedAt = obj.optLong("updatedAt", System.currentTimeMillis())
                        )
                    )
                }
                if (out.isEmpty()) failClosedCorruptProfileList() else out.take(MAX_HOUSEHOLD_PROFILES)
            } catch (_e: Exception) {
                failClosedCorruptProfileList()
            }
        }
    }

    private fun failClosedCorruptProfileList(): List<HouseholdProfile> {
        return listOf(
            HouseholdProfile(
                id = GUEST_PROFILE_ID,
                name = "Eingeschränkt (Profilfehler)",
                avatarEmoji = "🔒",
                maxFskAge = 0,
                isGuest = true,
                updatedAt = System.currentTimeMillis()
            )
        )
    }

    private fun saveProfiles(context: Context, profiles: List<HouseholdProfile>): Boolean {
        val arr = JSONArray()
        profiles.take(MAX_HOUSEHOLD_PROFILES).forEach { p ->
            arr.put(
                JSONObject().apply {
                    put("id", p.id)
                    put("name", p.name)
                    put("avatarEmoji", p.avatarEmoji)
                    put("maxFskAge", p.maxFskAge)
                    put("isGuest", p.isGuest)
                    put("pinSaltHex", p.pinSaltHex)
                    put("pinHashHex", p.pinHashHex)
                    put("failedPinAttempts", p.failedPinAttempts)
                    put("lockedUntilMs", p.lockedUntilMs)
                    put("updatedAt", p.updatedAt)
                }
            )
        }
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PROFILES_JSON, arr.toString())
            .commit()
    }

    fun getActiveProfile(context: Context): HouseholdProfile {
        synchronized(storeLock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val guestExp = prefs.getLong(KEY_GUEST_EXPIRES_AT, 0L)
            val list = listProfiles(context)
            val activeId = prefs.getString(PREF_ACTIVE_PROFILE_ID, DEFAULT_PROFILE_ID) ?: DEFAULT_PROFILE_ID
            if (activeId == GUEST_PROFILE_ID && guestExp > 0L && System.currentTimeMillis() > guestExp) {
                // Guest pass expired automatically -> revert cleanly to default profile
                prefs.edit()
                    .putString(PREF_ACTIVE_PROFILE_ID, DEFAULT_PROFILE_ID)
                    .remove(KEY_GUEST_EXPIRES_AT)
                    .remove(KEY_GUEST_LABEL)
                    .remove(PREF_ADULT_UNLOCKED_UNTIL_MS)
                    .commit()
                return list.firstOrNull { it.id == DEFAULT_PROFILE_ID } ?: list.first()
            }
            if (activeId == GUEST_PROFILE_ID) {
                return list.firstOrNull { it.id == GUEST_PROFILE_ID }
                    ?: HouseholdProfile(
                        id = GUEST_PROFILE_ID,
                        name = "Gast (Lese-Modus)",
                        avatarEmoji = "🎟️",
                        maxFskAge = 16,
                        isGuest = true,
                        updatedAt = System.currentTimeMillis()
                    )
            }
            return list.firstOrNull { it.id == activeId } ?: list.first()
        }
    }

    fun setActiveProfileId(context: Context, rawProfileId: String): HouseholdProfile? {
        val safeId = runCatching { sanitizeProfileId(rawProfileId) }.getOrNull() ?: return null
        synchronized(storeLock) {
            val list = listProfiles(context)
            val target = list.firstOrNull { it.id == safeId } ?: return null
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(PREF_ACTIVE_PROFILE_ID, target.id)
                .remove(PREF_ADULT_UNLOCKED_UNTIL_MS)
                .commit()
            return target
        }
    }

    fun upsertProfile(
        context: Context,
        id: String,
        name: String,
        avatarEmoji: String,
        maxFskAge: Int,
        isGuest: Boolean = false,
        newPinOrNull: String? = null,
        clearPin: Boolean = false
    ): Result<HouseholdProfile> {
        val safeId = runCatching { sanitizeProfileId(id) }.getOrElse { return Result.failure(it) }
        val cleanName = name.trim().take(32).ifBlank { safeId }
        val cleanEmoji = avatarEmoji.trim().take(4).ifBlank { "👤" }
        synchronized(storeLock) {
            val current = listProfiles(context).toMutableList()
            if (!canAddProfile(current, safeId)) {
                return Result.failure(IllegalStateException("Maximal $MAX_HOUSEHOLD_PROFILES Profile pro Haushalt erlaubt."))
            }
            val existing = current.firstOrNull { it.id == safeId }
            val pinPair = when {
                clearPin -> PinHashPair("", "")
                !newPinOrNull.isNullOrBlank() -> {
                    runCatching { hashPinPbkdf2(newPinOrNull) }.getOrElse { return Result.failure(it) }
                }
                existing != null -> PinHashPair(existing.pinSaltHex, existing.pinHashHex)
                else -> PinHashPair("", "")
            }
            val updated = HouseholdProfile(
                id = safeId,
                name = cleanName,
                avatarEmoji = cleanEmoji,
                maxFskAge = maxFskAge.coerceIn(0, 18),
                isGuest = isGuest || safeId == GUEST_PROFILE_ID,
                pinSaltHex = pinPair.saltHex,
                pinHashHex = pinPair.hashHex,
                failedPinAttempts = 0,
                lockedUntilMs = 0L,
                updatedAt = System.currentTimeMillis()
            )
            val idx = current.indexOfFirst { it.id == safeId }
            if (idx >= 0) current[idx] = updated else current.add(updated)
            if (!saveProfiles(context, current)) {
                return Result.failure(IllegalStateException("Profil konnte nicht gespeichert werden."))
            }
            return Result.success(updated)
        }
    }

    fun verifyAndUnlockActivePin(context: Context, candidatePin: String): PinCheckResult {
        synchronized(storeLock) {
            val list = listProfiles(context).toMutableList()
            val active = getActiveProfile(context)
            val now = System.currentTimeMillis()
            val res = evaluatePinAttempt(active, candidatePin, now)
            val idx = list.indexOfFirst { it.id == active.id }
            if (idx >= 0) {
                list[idx] = res.updatedProfile
                saveProfiles(context, list)
            }
            if (res.success) {
                // Unlock FSK override for 30 minutes
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putLong(PREF_ADULT_UNLOCKED_UNTIL_MS, now + 30L * 60L * 1000L)
                    .commit()
            }
            return res
        }
    }

    fun verifyProfilePin(context: Context, profileId: String, candidatePin: String): PinCheckResult {
        synchronized(storeLock) {
            val list = listProfiles(context).toMutableList()
            val target = list.firstOrNull { it.id == profileId }
                ?: return PinCheckResult(
                    success = false,
                    cooldownRemainingMs = 0L,
                    failedAttempts = 0,
                    updatedProfile = getActiveProfile(context)
                )
            val now = System.currentTimeMillis()
            val res = evaluatePinAttempt(target, candidatePin, now)
            val idx = list.indexOfFirst { it.id == target.id }
            if (idx >= 0) {
                list[idx] = res.updatedProfile
                saveProfiles(context, list)
            }
            return res
        }
    }

    fun isActivePinUnlocked(context: Context): Boolean {
        synchronized(storeLock) {
            val active = getActiveProfile(context)
            if (!active.hasPin) return false
            val until = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getLong(PREF_ADULT_UNLOCKED_UNTIL_MS, 0L)
            return until > System.currentTimeMillis()
        }
    }

    fun activateLocalGuestMode(context: Context, label: String, expiresAtMs: Long): Result<HouseholdProfile> {
        synchronized(storeLock) {
            val guestRes = upsertProfile(
                context = context,
                id = GUEST_PROFILE_ID,
                name = label.trim().ifBlank { "Gast (Lese-Modus)" },
                avatarEmoji = "🎟️",
                maxFskAge = 16,
                isGuest = true
            )
            if (guestRes.isFailure) {
                return guestRes
            }
            val saved = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(PREF_ACTIVE_PROFILE_ID, GUEST_PROFILE_ID)
                .putLong(KEY_GUEST_EXPIRES_AT, expiresAtMs)
                .putString(KEY_GUEST_LABEL, label.trim())
                .remove(PREF_ADULT_UNLOCKED_UNTIL_MS)
                .commit()
            if (!saved) {
                return Result.failure(IllegalStateException("Gast-Modus konnte nicht gespeichert werden."))
            }
            return guestRes
        }
    }

    fun getGuestExpiresAtMs(context: Context): Long {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getLong(KEY_GUEST_EXPIRES_AT, 0L)
    }

    fun deleteProfile(context: Context, rawProfileId: String): Boolean {
        val safeId = runCatching { sanitizeProfileId(rawProfileId) }.getOrNull() ?: return false
        if (safeId == DEFAULT_PROFILE_ID) return false
        synchronized(storeLock) {
            val current = listProfiles(context).filterNot { it.id == safeId }
            saveProfiles(context, current.ifEmpty { defaultSeedProfiles() })
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (prefs.getString(PREF_ACTIVE_PROFILE_ID, DEFAULT_PROFILE_ID) == safeId) {
                prefs.edit()
                    .putString(PREF_ACTIVE_PROFILE_ID, DEFAULT_PROFILE_ID)
                    .remove(PREF_ADULT_UNLOCKED_UNTIL_MS)
                    .commit()
            }
            return true
        }
    }

    fun buildActiveProfileJsonString(context: Context): String {
        val active = getActiveProfile(context)
        val obj = active.toPublicJson()
        obj.put("pin_unlocked", isActivePinUnlocked(context))
        obj.put("guest_expires_at", getGuestExpiresAtMs(context))
        obj.put("max_profiles", MAX_HOUSEHOLD_PROFILES)
        return obj.toString()
    }
}
