package com.quickdrop.app.sync

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.quickdrop.app.notifications.ReplyRegistry
import com.quickdrop.app.notifications.SyncConfigStore
import com.quickdrop.app.notifications.WhatsAppNotificationListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Sends replies typed in QuickDrop on another device: claims them from the server, hands each to
 * WhatsApp's notification Reply action, then reports the outcome. Never reports delivery, only that
 * the reply was handed to WhatsApp on this phone.
 */
object ReplySender {
    private const val TAG = "QuickDropReply"

    /** Returns false if the server could not be reached (worth retrying). Blocking; call off the main thread. */
    fun processClaims(context: Context, requestId: String?): Boolean {
        val claim = try {
            FunctionsClient.post(context, "wa-reply-claim", JSONObject().put("requestId", requestId ?: JSONObject.NULL))
        } catch (e: Exception) {
            Log.w(TAG, "Claim failed", e)
            return false
        } ?: return true // not set up on this phone
        if (claim.code !in 200..299) return claim.code < 500
        val replies = claim.body?.optJSONArray("replies") ?: return true
        if (replies.length() == 0) return true
        // Woken by a push with QuickDrop closed: wait for Android to reconnect the listener, which
        // recovers the Reply actions of WhatsApp notifications still on screen.
        WhatsAppNotificationListener.awaitConnected(8_000)
        val config = SyncConfigStore.load(context)
        for (i in 0 until replies.length()) {
            val r = replies.getJSONObject(i)
            val result = when {
                config == null || !config.enabled || config.paused -> "SYNC_PAUSED"
                else -> when (ReplyRegistry.send(context, r.getString("conversationLabel"), r.getString("text"))) {
                    ReplyRegistry.Result.OK -> null
                    ReplyRegistry.Result.NO_ACTIVE_NOTIFICATION -> "NO_ACTIVE_NOTIFICATION"
                    ReplyRegistry.Result.SEND_FAILED -> "SEND_FAILED"
                }
            }
            try {
                FunctionsClient.post(
                    context, "wa-reply-status",
                    JSONObject().put("requestId", r.getString("id")).put("ok", result == null).put("error", result ?: JSONObject.NULL),
                )
            } catch (e: Exception) {
                // Never resend: the server marks it "couldn't confirm" after 2 minutes instead.
                Log.w(TAG, "Status report failed", e)
            }
        }
        return true
    }

    /** Claims every queued reply for this phone in the background (used when push is unavailable). */
    fun enqueueClaimAll(context: Context) {
        val request = OneTimeWorkRequestBuilder<ReplyClaimWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork("quickdrop-reply-claim", ExistingWorkPolicy.KEEP, request)
    }
}

class ReplyClaimWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result = if (ReplySender.processClaims(applicationContext, null)) Result.success() else Result.retry()
}
