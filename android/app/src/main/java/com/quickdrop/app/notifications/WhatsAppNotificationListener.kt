package com.quickdrop.app.notifications

import android.app.Notification
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.quickdrop.app.sync.ReplySender
import com.quickdrop.app.sync.WhatsAppSyncWorker
import org.json.JSONObject

/**
 * Receives posted notifications through Android's notification-access permission.
 * Everything that is not from the official WhatsApp packages is ignored immediately and never
 * stored. For WhatsApp, chats are captured according to the user's choice (every chat except
 * excluded ones, or only chosen ones), and only the preview text WhatsApp itself placed in the
 * notification. The Reply action of captured chats is kept in memory so QuickDrop can reply.
 */
class WhatsAppNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        instance = this
        rescan()
        // Replies typed elsewhere while this phone was off or the listener was not running.
        if (SyncConfigStore.deviceToken(this) != null) ReplySender.enqueueClaimAll(this)
    }

    override fun onListenerDisconnected() {
        if (instance === this) instance = null
        ReplyRegistry.clear()
    }

    /** Re-reads WhatsApp notifications still on screen, to recover their Reply actions. */
    private fun rescan() {
        try {
            activeNotifications?.forEach { onNotificationPosted(it) }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read active notifications", e)
        }
    }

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
            val decision = WhatsAppNotificationParser.decide(label, config.rules, config.captureMode)
            if (decision !is RuleDecision.Capture) return
            val reply = ReplyRegistry.replyAction(sbn.notification)
            if (reply != null) ReplyRegistry.remember(label, reply)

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
                    .put("ruleId", decision.ruleId ?: JSONObject.NULL)
                    .put("canReply", reply != null)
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
        @Suppress("DEPRECATION") // still set by apps that predate EXTRA_MESSAGING_PERSON
        val selfName = extras.getCharSequence(Notification.EXTRA_SELF_DISPLAY_NAME)?.toString()
        val selfPerson: android.app.Person? = if (Build.VERSION.SDK_INT >= 33) {
            extras.getParcelable(Notification.EXTRA_MESSAGING_PERSON, android.app.Person::class.java)
        } else if (Build.VERSION.SDK_INT >= 28) {
            @Suppress("DEPRECATION") extras.getParcelable(Notification.EXTRA_MESSAGING_PERSON)
        } else {
            null
        }
        val parcelables: Array<Parcelable>? = if (Build.VERSION.SDK_INT >= 33) {
            extras.getParcelableArray(Notification.EXTRA_MESSAGES, Parcelable::class.java)
        } else {
            @Suppress("DEPRECATION") extras.getParcelableArray(Notification.EXTRA_MESSAGES)
        }
        if (parcelables != null) {
            for (msg in Notification.MessagingStyle.Message.getMessagesFromBundleArray(parcelables)) {
                val person = if (Build.VERSION.SDK_INT >= 28) msg.senderPerson else null
                val sender = person?.name?.toString() ?: @Suppress("DEPRECATION") msg.sender?.toString()
                val key = person?.key ?: person?.uri
                // MessagingStyle marks the phone owner's own messages with no sender.
                val fromSelf = sender == null ||
                    (selfPerson?.key != null && selfPerson.key == key) ||
                    (key == null && sender == (selfPerson?.name?.toString() ?: selfName))
                messages.add(RawMessage(sender, key, msg.text?.toString(), msg.timestamp, fromSelf))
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

        @Volatile
        private var instance: WhatsAppNotificationListener? = null

        fun rescanActive() {
            instance?.rescan()
        }

        /**
         * After a push starts QuickDrop's process, Android reconnects the listener a moment later.
         * Blocks (background threads only) until it is connected, up to [timeoutMs].
         */
        fun awaitConnected(timeoutMs: Long): Boolean {
            val deadline = System.currentTimeMillis() + timeoutMs
            while (instance == null && System.currentTimeMillis() < deadline) Thread.sleep(250)
            return instance != null
        }

        /** Set by the Capacitor plugin while the app is running, for instant UI updates. */
        @Volatile
        var listener: ((JSONObject) -> Unit)? = null
    }
}
