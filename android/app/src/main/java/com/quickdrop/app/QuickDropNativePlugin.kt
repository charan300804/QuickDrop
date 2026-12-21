package com.quickdrop.app

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.quickdrop.app.notifications.EventStore
import com.quickdrop.app.notifications.ReplyRegistry
import com.quickdrop.app.notifications.SyncConfigStore
import com.quickdrop.app.notifications.WhatsAppNotificationListener
import com.quickdrop.app.sharing.ShareIntentHandler
import com.quickdrop.app.sharing.ShareStore
import com.quickdrop.app.sync.QuickDropMessagingService
import com.quickdrop.app.sync.ReplySender
import com.quickdrop.app.sync.WhatsAppSyncWorker
import org.json.JSONObject
import java.io.File

/** Bridge between the shared React app and QuickDrop's Android-only native capabilities. */
@CapacitorPlugin(name = "QuickDropNative")
class QuickDropNativePlugin : Plugin() {

    override fun load() {
        ShareStore.listener = { payload -> notifyListeners("shareReceived", JSObject.fromJSONObject(payload), true) }
        WhatsAppNotificationListener.listener = { event -> notifyListeners("whatsAppEvent", JSObject.fromJSONObject(event)) }
    }

    override fun handleOnDestroy() {
        ShareStore.listener = null
        WhatsAppNotificationListener.listener = null
    }

    // ---------------------------------------------------------------- sharing
    @PluginMethod
    fun getPendingShares(call: PluginCall) {
        val shares = ShareStore.drain(context)
        call.resolve(JSObject().put("shares", JSArray(shares.toString())))
    }

    @PluginMethod
    fun releaseShare(call: PluginCall) {
        ShareIntentHandler.release(context, call.getString("id") ?: "")
        call.resolve()
    }

    // ------------------------------------------------- notification access
    @PluginMethod
    fun isNotificationAccessGranted(call: PluginCall) {
        val granted = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun openNotificationAccessSettings(call: PluginCall) {
        val intent = if (android.os.Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
                Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                ComponentName(context, WhatsAppNotificationListener::class.java).flattenToString(),
            )
        } else {
            Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (e: Exception) {
            context.startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        call.resolve()
    }

    // ---------------------------------------------------------- WhatsApp sync
    @PluginMethod
    fun configureWhatsAppSync(call: PluginCall) {
        val data = call.data
        SyncConfigStore.save(context, JSONObject(data.toString()))
        if (!data.optBoolean("enabled", false)) {
            // Sync turned off: drop anything captured but not yet uploaded.
            EventStore.clearPending(context)
        } else if (EventStore.pending(context).length() > 0) {
            WhatsAppSyncWorker.enqueue(context)
        }
        call.resolve()
    }

    @PluginMethod
    fun setAccessToken(call: PluginCall) {
        val token = call.getString("accessToken")
        val exp = call.getLong("expiresAt")
        SyncConfigStore.saveToken(context, token, exp)
        if (token == null) {
            // Signed out: forget everything, including the device sync token and reply actions.
            SyncConfigStore.clear(context)
            EventStore.clearPending(context)
            ReplyRegistry.clear()
        } else if (EventStore.pending(context).length() > 0) {
            WhatsAppSyncWorker.enqueue(context)
        }
        call.resolve()
    }

    /** Stores the long-lived device sync token, then uploads anything waiting and registers for push. */
    @PluginMethod
    fun setDeviceSyncToken(call: PluginCall) {
        val token = call.getString("token")
        SyncConfigStore.saveDeviceToken(context, token)
        if (token != null) {
            WhatsAppSyncWorker.enqueue(context)
            ReplySender.enqueueClaimAll(context)
            QuickDropMessagingService.registerCurrentToken(context)
        }
        call.resolve()
    }

    @PluginMethod
    fun hasDeviceSyncToken(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("present", SyncConfigStore.deviceToken(context) != null)
                .put("pushAvailable", QuickDropMessagingService.isAvailable(context)),
        )
    }

    /** Uploads captured previews now (they also upload on their own in the background). */
    @PluginMethod
    fun flushWhatsAppQueue(call: PluginCall) {
        if (EventStore.pending(context).length() > 0) WhatsAppSyncWorker.enqueue(context)
        ReplySender.enqueueClaimAll(context)
        call.resolve()
    }

    /** Chats this phone can reply to right now (a WhatsApp notification with a Reply action was seen). */
    @PluginMethod
    fun getReplyableConversations(call: PluginCall) {
        call.resolve(JSObject().put("labels", JSArray(ReplyRegistry.labels().toList())))
    }

    /** Sends a reply typed on this phone through WhatsApp's notification Reply action. */
    @PluginMethod
    fun sendWhatsAppReply(call: PluginCall) {
        val label = call.getString("label") ?: return call.reject("label is required")
        val text = call.getString("text")?.trim().orEmpty()
        if (text.isEmpty() || text.length > 4000) return call.reject("text must be 1-4000 characters")
        val config = SyncConfigStore.load(context)
        if (config == null || !config.enabled || config.paused) {
            return call.resolve(JSObject().put("ok", false).put("error", "SYNC_PAUSED"))
        }
        val result = ReplyRegistry.send(context, label, text)
        call.resolve(JSObject().put("ok", result == ReplyRegistry.Result.OK).put("error", if (result == ReplyRegistry.Result.OK) null else result.name))
    }

    @PluginMethod
    fun getPendingWhatsAppEvents(call: PluginCall) {
        call.resolve(JSObject().put("events", JSArray(EventStore.pending(context).toString())))
    }

    @PluginMethod
    fun ackWhatsAppEvents(call: PluginCall) {
        val keys = call.getArray("keys")?.toList<String>()?.toSet() ?: emptySet()
        EventStore.ack(context, keys)
        call.resolve()
    }

    @PluginMethod
    fun getObservedConversations(call: PluginCall) {
        call.resolve(JSObject().put("conversations", JSArray(EventStore.observed(context).toString())))
    }

    @PluginMethod
    fun clearObservedConversations(call: PluginCall) {
        EventStore.clearObserved(context)
        call.resolve()
    }

    // ------------------------------------------------------ WhatsApp hand-off
    @PluginMethod
    fun isWhatsAppInstalled(call: PluginCall) {
        call.resolve(JSObject().put("installed", isInstalled("com.whatsapp")).put("business", isInstalled("com.whatsapp.w4b")))
    }

    /** ACTION_SEND targeted at WhatsApp. The user chooses the chat and presses Send inside WhatsApp. */
    @PluginMethod
    fun shareFileToWhatsApp(call: PluginCall) {
        val path = call.getString("path") ?: return call.reject("path is required")
        val mime = call.getString("mimeType") ?: "application/octet-stream"
        val file = File(Uri.parse(path).path ?: path)
        val cacheRoot = context.cacheDir.canonicalPath
        if (!file.canonicalPath.startsWith(cacheRoot) || !file.exists()) return call.reject("File must be in the app cache")
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val pkg = when {
            isInstalled("com.whatsapp") -> "com.whatsapp"
            isInstalled("com.whatsapp.w4b") -> "com.whatsapp.w4b"
            else -> return call.resolve(JSObject().put("launched", false))
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            setPackage(pkg)
            putExtra(Intent.EXTRA_STREAM, uri)
            call.getString("text")?.let { putExtra(Intent.EXTRA_TEXT, it) }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        call.resolve(JSObject().put("launched", true))
    }

    private fun isInstalled(pkg: String): Boolean = try {
        context.packageManager.getPackageInfo(pkg, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }
}
