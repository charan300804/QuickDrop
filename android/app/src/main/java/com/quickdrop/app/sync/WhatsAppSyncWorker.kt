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
import com.quickdrop.app.notifications.SyncConfigStore
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Uploads captured WhatsApp previews to Supabase in the background (the QuickDrop UI does not
 * need to be open). It uses the user's current access token, inserted under RLS, and
 * de-duplicates on (user_id, notification_key). If the token has expired it retries later; the
 * app refreshes the token and also drains the queue itself whenever it is opened.
 */
class WhatsAppSyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

    override fun doWork(): Result {
        val ctx = applicationContext
        val config = SyncConfigStore.load(ctx) ?: return Result.success()
        val pending = EventStore.pending(ctx)
        if (pending.length() == 0) return Result.success()
        val token = SyncConfigStore.validToken(ctx) ?: return Result.retry()
        if (config.supabaseUrl.isBlank() || config.anonKey.isBlank()) return Result.failure()

        val rows = JSONArray()
        val keys = mutableSetOf<String>()
        for (i in 0 until minOf(pending.length(), 200)) {
            val e = pending.getJSONObject(i)
            keys.add(e.getString("notificationKey"))
            rows.put(
                JSONObject()
                    .put("device_id", config.deviceId ?: JSONObject.NULL)
                    .put("sync_rule_id", e.opt("ruleId") ?: JSONObject.NULL)
                    .put("conversation_label", e.getString("conversationLabel").take(200))
                    .put("sender_label", e.getString("senderLabel").take(200))
                    .put("sender_identity", e.opt("senderIdentity") ?: JSONObject.NULL)
                    .put("message_preview", e.opt("messagePreview") ?: JSONObject.NULL)
                    .put("source_app", e.optString("sourceApp", "com.whatsapp"))
                    .put("notification_key", e.getString("notificationKey"))
                    .put("received_at", Instant.ofEpochMilli(e.getLong("receivedAt")).toString())
                    .put("captured_at", Instant.ofEpochMilli(e.getLong("capturedAt")).toString()),
            )
        }

        return try {
            val url = URL("${config.supabaseUrl.trimEnd('/')}/rest/v1/whatsapp_notification_events?on_conflict=user_id,notification_key")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 15_000
                readTimeout = 30_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("apikey", config.anonKey)
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Prefer", "resolution=ignore-duplicates,return=minimal")
            }
            conn.outputStream.use { it.write(rows.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            conn.disconnect()
            when {
                code in 200..299 -> {
                    EventStore.ack(ctx, keys)
                    if (EventStore.pending(ctx).length() > 0) enqueue(ctx)
                    Result.success()
                }
                code == 401 || code == 403 -> Result.retry() // token expired / device revoked: wait for the app
                code in 400..499 -> {
                    Log.w(TAG, "Rejected by server ($code); dropping batch")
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
