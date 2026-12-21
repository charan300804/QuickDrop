package com.quickdrop.app.sync

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.quickdrop.app.notifications.SyncConfigStore
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Receives Firebase data messages that wake the phone when a reply is typed in QuickDrop on another
 * device. Only active when the app was built with a google-services.json.
 */
class QuickDropMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        // Runs on a background thread; the work must finish within about 20 seconds.
        if (message.data["type"] == "wa_reply") {
            val ok = ReplySender.processClaims(applicationContext, message.data["requestId"])
            if (!ok) ReplySender.enqueueClaimAll(applicationContext)
        }
    }

    // Firebase Messaging 26+ reports the push token here...
    override fun onRegistered(token: String) {
        uploadToken(applicationContext, token)
    }

    // ...and older behaviour still calls this one.
    @Deprecated("Superseded by onRegistered in Firebase Messaging 26")
    @Suppress("DEPRECATION")
    override fun onNewToken(token: String) {
        uploadToken(applicationContext, token)
    }

    companion object {
        private const val TAG = "QuickDropPush"
        private val io = Executors.newSingleThreadExecutor()

        fun isAvailable(context: Context): Boolean = FirebaseApp.getApps(context).isNotEmpty()

        /** Fetches the current FCM token and stores it on the server for this device. */
        fun registerCurrentToken(context: Context) {
            val app = context.applicationContext
            if (!isAvailable(app) || SyncConfigStore.deviceToken(app) == null) return
            val messaging = FirebaseMessaging.getInstance()
            messaging.register() // delivers the token to onRegistered
            @Suppress("DEPRECATION")
            messaging.token.addOnSuccessListener { token -> uploadToken(app, token) }
        }

        private fun uploadToken(context: Context, token: String) {
            io.execute {
                try {
                    FunctionsClient.post(context, "device-push-token", JSONObject().put("fcmToken", token))
                } catch (e: Exception) {
                    Log.w(TAG, "Could not store push token", e)
                }
            }
        }
    }
}
