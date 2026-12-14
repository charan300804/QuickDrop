package com.quickdrop.app.notifications

import android.app.Notification
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.quickdrop.app.sync.WhatsAppSyncWorker
import org.json.JSONObject

/**
 * Receives posted notifications through Android's notification-access permission.
 * Everything that is not from the official WhatsApp packages is ignored immediately and never
 * stored. For WhatsApp, only conversations with an enabled "include" rule are captured, and only
 * the preview text WhatsApp itself placed in the notification.
 */
class WhatsAppNotificationListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || !WhatsAppNotificationParser.isWhatsApp(sbn.packageName)) return
        val config = SyncConfigStore.load(this) ?: return
        if (!config.enabled) return
        try {
            val raw = toRaw(sbn)
            val messages = WhatsAppNotificationParser.parse(raw)
            if (messages.isEmpty()) return
            val label = messages.first().conversationLabel
            // Remember the conversation name locally so the user can choose it (names only).
            EventStore.observe(this, label, messages.first().isGroup)
            if (config.paused) return
            val decision = WhatsAppNotificationParser.decide(label, config.rules)
            if (decision !is RuleDecision.Capture) return

            val now = System.currentTimeMillis()
            var added = false
            for (m in messages) {
                val event = JSONObject()
                    .put("notificationKey", WhatsAppNotificationParser.dedupeKey(m))
                    .put("conversationLabel", m.conversationLabel)
                    .put("senderLabel", m.senderLabel)
                    .put("senderIdentity", m.senderIdentity ?: JSONObject.NULL)
                    .put("messagePreview", m.text ?: JSONObject.NULL)
                    .put("isGroup", m.isGroup)
                    .put("sourceApp", sbn.packageName)
                    .put("ruleId", decision.ruleId)
                    .put("receivedAt", m.timestamp)
                    .put("capturedAt", now)
                if (EventStore.add(this, event)) {
                    added = true
                    listener?.invoke(event)
                }
            }
            if (added) WhatsAppSyncWorker.enqueue(this)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to process WhatsApp notification", e)
        }
    }

    private fun toRaw(sbn: StatusBarNotification): RawNotification {
        val n = sbn.notification
        val extras: Bundle = n.extras
        val isSummary = (n.flags and Notification.FLAG_GROUP_SUMMARY) != 0
        val messages = mutableListOf<RawMessage>()
        val parcelables: Array<Parcelable>? = if (Build.VERSION.SDK_INT >= 33) {
            extras.getParcelableArray(Notification.EXTRA_MESSAGES, Parcelable::class.java)
        } else {
            @Suppress("DEPRECATION") extras.getParcelableArray(Notification.EXTRA_MESSAGES)
        }
        if (parcelables != null) {
            for (msg in Notification.MessagingStyle.Message.getMessagesFromBundleArray(parcelables)) {
                val person = msg.senderPerson
                messages.add(
                    RawMessage(
                        sender = person?.name?.toString() ?: @Suppress("DEPRECATION") msg.sender?.toString(),
                        senderKey = person?.key ?: person?.uri,
                        text = msg.text?.toString(),
                        timestamp = msg.timestamp,
                    ),
                )
            }
        }
        return RawNotification(
            packageName = sbn.packageName,
            isGroupSummary = isSummary,
            title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
            conversationTitle = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString(),
            text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
            isGroupConversation = extras.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false),
            postTime = sbn.postTime,
            messages = messages,
        )
    }

    companion object {
        private const val TAG = "QuickDropWA"

        /** Set by the Capacitor plugin while the app is running, for instant UI updates. */
        @Volatile
        var listener: ((JSONObject) -> Unit)? = null
    }
}
