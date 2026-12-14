package com.quickdrop.app.sharing

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Handles ACTION_SEND / ACTION_SEND_MULTIPLE intents. Shared streams are copied into the app's
 * private cache (the granting app's URI permission is temporary), then handed to the web layer
 * through [ShareStore]. The web layer validates type/size against the server rules.
 */
object ShareIntentHandler {
    private const val TAG = "QuickDropShare"
    private const val MAX_BYTES = 200L * 1024 * 1024 // hard safety cap; the app enforces the real limit

    fun handle(context: Context, intent: Intent?) {
        if (intent == null) return
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
        // Prevent re-processing the same intent on configuration changes.
        if (intent.getBooleanExtra("qd_handled", false)) return
        intent.putExtra("qd_handled", true)

        val uris = mutableListOf<Uri>()
        if (action == Intent.ACTION_SEND) {
            streamExtra(intent)?.let { uris.add(it) }
        } else {
            streamListExtra(intent)?.let { uris.addAll(it) }
        }
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)

        val shareId = UUID.randomUUID().toString()
        val dir = File(context.cacheDir, "shared/$shareId").apply { mkdirs() }
        val files = JSONArray()
        for (uri in uris) {
            try {
                copyToCache(context, uri, intent.type, dir)?.let { files.put(it) }
            } catch (e: Exception) {
                Log.w(TAG, "Could not read shared item", e)
            }
        }
        if (files.length() == 0 && text.isNullOrBlank()) return

        val payload = JSONObject()
            .put("id", shareId)
            .put("text", text ?: JSONObject.NULL)
            .put("subject", subject ?: JSONObject.NULL)
            .put("files", files)
        ShareStore.add(context, payload)
    }

    @Suppress("DEPRECATION")
    private fun streamExtra(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streamListExtra(intent: Intent): List<Uri>? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)

    private fun copyToCache(context: Context, uri: Uri, intentType: String?, dir: File): JSONObject? {
        val resolver = context.contentResolver
        if (uri.scheme == ContentResolver.SCHEME_FILE) return null // file:// URIs from other apps are not trusted
        var name: String? = null
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val si = c.getColumnIndex(OpenableColumns.SIZE)
                if (ni >= 0) name = c.getString(ni)
                if (si >= 0 && !c.isNull(si)) size = c.getLong(si)
            }
        }
        if (size > MAX_BYTES) return null
        var mime = resolver.getType(uri) ?: intentType ?: "application/octet-stream"
        if (mime.endsWith("/*")) mime = "application/octet-stream"
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
        val safeName = sanitize(name ?: "shared-${System.currentTimeMillis()}${if (ext != null) ".$ext" else ""}")
        val target = uniqueFile(dir, safeName)
        var copied = 0L
        resolver.openInputStream(uri)?.use { input ->
            target.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    copied += n
                    if (copied > MAX_BYTES) {
                        out.close(); target.delete(); return null
                    }
                    out.write(buf, 0, n)
                }
            }
        } ?: return null
        return JSONObject()
            .put("name", target.name)
            .put("mimeType", mime)
            .put("size", copied)
            .put("path", target.absolutePath)
    }

    private fun sanitize(name: String): String =
        name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").take(180).ifBlank { "file" }

    private fun uniqueFile(dir: File, name: String): File {
        var f = File(dir, name)
        var i = 1
        while (f.exists()) {
            val dot = name.lastIndexOf('.')
            f = if (dot > 0) File(dir, "${name.substring(0, dot)} ($i)${name.substring(dot)}") else File(dir, "$name ($i)")
            i++
        }
        return f
    }

    /** Remove the cached copies once the web layer has stored them in its outbox. */
    fun release(context: Context, shareId: String) {
        if (!shareId.matches(Regex("^[0-9a-f-]{36}$"))) return
        File(context.cacheDir, "shared/$shareId").deleteRecursively()
    }
}
