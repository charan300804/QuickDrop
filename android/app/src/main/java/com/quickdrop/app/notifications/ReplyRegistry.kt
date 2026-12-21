package com.quickdrop.app.notifications

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import java.util.concurrent.ConcurrentHashMap

/**
 * Holds, in memory only, the latest WhatsApp notification Reply action per captured chat, and sends
 * a reply through it: the same mechanism Android Auto and smartwatches use. WhatsApp itself sends the
 * message from the user's account. Nothing is stored on disk, so after a reboot a chat can only be
 * replied to once it has notified the phone again.
 */
object ReplyRegistry {
    enum class Result { OK, NO_ACTIVE_NOTIFICATION, SEND_FAILED }

    private data class Entry(val action: Notification.Action, val at: Long)

    private val actions = ConcurrentHashMap<String, Entry>()

    fun remember(label: String, action: Notification.Action) {
        actions[label] = Entry(action, System.currentTimeMillis())
    }

    fun labels(): Set<String> = actions.keys.toSet()

    fun has(label: String): Boolean = actions.containsKey(label)

    fun clear() = actions.clear()

    /** Finds the Reply action on a WhatsApp notification, if it has one. */
    fun replyAction(n: Notification): Notification.Action? {
        val list = n.actions?.toList() ?: return null
        val infos = list.map { a ->
            ActionInfo(
                title = a.title?.toString(),
                semanticAction = if (Build.VERSION.SDK_INT >= 28) a.semanticAction else 0,
                hasFreeFormInput = a.remoteInputs?.any { it.allowFreeFormInput } == true,
            )
        }
        return WhatsAppNotificationParser.pickReplyAction(infos)?.let { list[it] }
    }

    fun send(context: Context, label: String, text: String): Result {
        if (!actions.containsKey(label)) WhatsAppNotificationListener.rescanActive()
        val entry = actions[label] ?: return Result.NO_ACTIVE_NOTIFICATION
        val inputs = entry.action.remoteInputs ?: return Result.NO_ACTIVE_NOTIFICATION
        return try {
            val results = Bundle()
            for (input in inputs) results.putCharSequence(input.resultKey, text)
            val fill = Intent().addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
            RemoteInput.addResultsToIntent(inputs, fill, results)
            if (Build.VERSION.SDK_INT >= 28) RemoteInput.setResultsSource(fill, RemoteInput.SOURCE_FREE_FORM_INPUT)
            entry.action.actionIntent.send(context, 0, fill)
            Result.OK
        } catch (e: PendingIntent.CanceledException) {
            // WhatsApp withdrew the action (the notification was replaced or the chat was opened).
            actions.remove(label, entry)
            Result.NO_ACTIVE_NOTIFICATION
        } catch (e: Exception) {
            Log.w("QuickDropWA", "Reply failed", e)
            Result.SEND_FAILED
        }
    }
}
