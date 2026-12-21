package com.quickdrop.app.sync

import android.content.Context
import com.quickdrop.app.notifications.SyncConfigStore
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Minimal client for QuickDrop's device-token Edge Functions (no Supabase session needed). */
object FunctionsClient {
    data class Response(val code: Int, val body: JSONObject?)

    /** Returns null when the device is not set up yet (no backend config or no device token). */
    fun post(context: Context, function: String, body: JSONObject): Response? {
        val config = SyncConfigStore.load(context) ?: return null
        val token = SyncConfigStore.deviceToken(context) ?: return null
        if (config.supabaseUrl.isBlank() || config.anonKey.isBlank()) return null
        val conn = (URL("${config.supabaseUrl.trimEnd('/')}/functions/v1/$function").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 30_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("apikey", config.anonKey)
            setRequestProperty("x-quickdrop-device-token", token)
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            return Response(code, try { JSONObject(text) } catch (e: Exception) { null })
        } finally {
            conn.disconnect()
        }
    }
}
