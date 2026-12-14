package com.quickdrop.app

import android.content.Intent
import android.os.Bundle
import com.getcapacitor.BridgeActivity
import com.quickdrop.app.sharing.ShareIntentHandler
import java.util.concurrent.Executors

class MainActivity : BridgeActivity() {
    // Copying shared files can take a while; never do it on the UI thread.
    private val shareExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        // Custom plugins must be registered before the bridge is created.
        registerPlugin(QuickDropNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        // Cold start from the Android share sheet.
        if (savedInstanceState == null) handleShare(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // Warm start: QuickDrop already running when the user shares to it.
        handleShare(intent)
    }

    private fun handleShare(intent: Intent?) {
        val app = applicationContext
        shareExecutor.execute { ShareIntentHandler.handle(app, intent) }
    }
}
