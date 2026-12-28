package com.teleport.app.testfakes.androidx.core.content

import android.content.Context

object ContextCompat {
    @JvmStatic
    fun checkSelfPermission(context: Context, permission: String): Int {
        return context.checkSelfPermission(permission)
    }
}
