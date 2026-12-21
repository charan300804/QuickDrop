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
import com.quickdrop.app.notifications.EventStore
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Uploads captured WhatsApp previews in the background through the wa-ingest Edge Function,
 * authenticated with this phone's device sync token, so it keeps working while QuickDrop is closed.
 * The server de-duplicates on the notification key.
 */
class WhatsAppSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

    override fun doWork(): Result {
        val ctx = applicationContext
        val pending = EventStore.pending(ctx)
        if (pending.length() == 0) return Result.success()

        val events = JSONArray()
        val keys = mutableSetOf<String>()
        for (i in 0 until minOf(pending.length(), 200)) {
            val e = pending.getJSONObject(i)
            keys.add(e.getString("notificationKey"))
            events.put(e)
        }

        return try {
            // Not set up yet (no device token): the app supplies one at its next start.
            val res = FunctionsClient.post(ctx, "wa-ingest", JSONObject().put("events", events)) ?: return Result.retry()
            when {
                res.code in 200..299 -> {
                    EventStore.ack(ctx, keys)
                    if (EventStore.pending(ctx).length() > 0) enqueue(ctx)
                    Result.success()
                }
                res.code == 401 || res.code == 403 -> Result.retry() // token replaced or device revoked
                res.code in 400..499 -> {
                    Log.w(TAG, "Rejected by server (${res.code}); dropping batch")
                    EventStore.ack(ctx, keys)
                    Result.failure()
                }
                else -> Result.retry()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Upload failed", e)
            Result.retry()
        }
    }

    companion object {
        private const val TAG = "QuickDropSync"
        private const val UNIQUE = "quickdrop-whatsapp-sync"

        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<WhatsAppSyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(UNIQUE, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        }
    }
}
