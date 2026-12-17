package com.teleport.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BotFailoverPreloadTest {

    @Test
    fun buildRequestChunkPayloadJson_omitsOrNormalizesExcludeBotUsername() {
        val loader = IsolatedAndroidTestRuntime.newIsolatedClassLoader()
        val dataSourceClass = loader.loadClass("com.teleport.app.AesCtrMultiChunkDataSource")
        val companion = IsolatedAndroidTestRuntime.getCompanion(dataSourceClass)
        val buildMethod = companion.javaClass.getMethod(
            "buildRequestChunkPayloadJson",
            String::class.java,
            Int::class.javaPrimitiveType,
            String::class.java,
            Long::class.javaPrimitiveType,
            String::class.java,
            Boolean::class.javaPrimitiveType,
            String::class.java
        )

        val noExclude = buildMethod.invoke(
            companion,
            "src_603",
            0,
            "-1001234567890",
            701L,
            "123456789",
            false,
            "   "
        )!!
        val getStr = noExclude.javaClass.getMethod("getString", String::class.java)
        val optInt = noExclude.javaClass.getMethod("optInt", String::class.java)
        val optBool = noExclude.javaClass.getMethod("optBoolean", String::class.java)
        val hasKey = noExclude.javaClass.getMethod("has", String::class.java)

        assertEquals("src_603", getStr.invoke(noExclude, "source_id"))
        assertEquals(0, optInt.invoke(noExclude, "chunk_index"))
        assertFalse(hasKey.invoke(noExclude, "force_redeliver") as Boolean)
        assertFalse(hasKey.invoke(noExclude, "exclude_bot_username") as Boolean)

        val withFailover = buildMethod.invoke(
            companion,
            "src_603",
            1,
            "-1001234567890",
            702L,
            "123456789",
            true,
            " @stalled_pool_bot_a "
        )!!
        assertTrue(optBool.invoke(withFailover, "force_redeliver") as Boolean)
        assertEquals("stalled_pool_bot_a", getStr.invoke(withFailover, "exclude_bot_username"))
    }
}
