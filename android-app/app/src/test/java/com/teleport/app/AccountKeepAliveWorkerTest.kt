package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class AccountKeepAliveWorkerTest {

    @Test
    fun resolveIsolatedSlotDir_usesNoBackupFilesDirAndRejectsTraversal() {
        val base = File("/tmp/teleport-test-nobackup")
        val resolved = AccountKeepAliveWorker.resolveIsolatedSlotDir(base, "slot_2")
        assertEquals(
            File(File(base, "tdlib_keepalive"), "acc_slot_2").path,
            resolved.path
        )

        var rejectedTraversal = false
        try {
            AccountKeepAliveWorker.resolveIsolatedSlotDir(base, "../evil")
        } catch (_e: IllegalArgumentException) {
            rejectedTraversal = true
        }
        assertTrue(rejectedTraversal)

        var rejectedBlank = false
        try {
            AccountKeepAliveWorker.resolveIsolatedSlotDir(base, "  ")
        } catch (_e: IllegalArgumentException) {
            rejectedBlank = true
        }
        assertTrue(rejectedBlank)
    }

    @Test
    fun evaluateSafetyGate_requiresIdlePlayerIdleUploadAndUnmeteredWifi() {
        assertFalse(
            AccountKeepAliveWorker.evaluateSafetyGate(
                playerActive = true,
                uploadActive = false,
                unmeteredWifi = true
            )
        )
        assertFalse(
            AccountKeepAliveWorker.evaluateSafetyGate(
                playerActive = false,
                uploadActive = true,
                unmeteredWifi = true
            )
        )
        assertFalse(
            AccountKeepAliveWorker.evaluateSafetyGate(
                playerActive = false,
                uploadActive = false,
                unmeteredWifi = false
            )
        )
        assertTrue(
            AccountKeepAliveWorker.evaluateSafetyGate(
                playerActive = false,
                uploadActive = false,
                unmeteredWifi = true
            )
        )
    }
}
