package com.teleport.app.testfakes.android.app

import com.teleport.app.testfakes.android.content.Intent
import com.teleport.app.testfakes.android.os.IBinder

open class Service {
    open fun onBind(intent: Intent?): IBinder? = null

    open fun onDestroy() {}
}
