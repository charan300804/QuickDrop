package com.quickdrop.app.notifications

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class SyncRule(val id: String, val label: String, val mode: String, val enabled: Boolean)

data class SyncConfig(
    val enabled: Boolean,
    val paused: Boolean,
    /** "all" (every chat unless excluded) or "selected" (only include rules). */
    val captureMode: String,
    val rules: List<SyncRule>,
    val supabaseUrl: String,
    val anonKey: String,
    val userId: String,
    val deviceId: String?,
)

/** Configuration pushed from the web layer (rules, pause switch, upload endpoint, access token). */
object SyncConfigStore {
    private const val PREFS = "quickdrop_wa_config"

    fun save(context: Context, json: JSONObject) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("config", json.toString()).apply()
    }

    fun load(context: Context): SyncConfig? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("config", null) ?: return null
        return try {
            val o = JSONObject(raw)
            val arr = o.optJSONArray("rules") ?: JSONArray()
            val rules = (0 until arr.length()).map { i ->
                val r = arr.getJSONObject(i)
                SyncRule(r.getString("id"), r.getString("label"), r.optString("mode", "include"), r.optBoolean("enabled", true))
            }
            SyncConfig(
                enabled = o.optBoolean("enabled", false),
                paused = o.optBoolean("paused", false),
                captureMode = if (o.optString("captureMode", "all") == "selected") "selected" else "all",
                rules = rules,
                supabaseUrl = o.optString("supabaseUrl", ""),
                anonKey = o.optString("anonKey", ""),
                userId = o.optString("userId", ""),
                deviceId = if (o.isNull("deviceId")) null else o.optString("deviceId").ifEmpty { null },
            )
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Long-lived device sync token issued by the device-sync-token Edge Function. Lets the
     * listener upload previews and handle replies while QuickDrop itself is closed.
     */
    fun saveDeviceToken(context: Context, token: String?) {
        val e = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (token == null) e.remove("deviceToken") else e.putString("deviceToken", token)
        e.apply()
    }

    fun deviceToken(context: Context): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("deviceToken", null)

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }

    fun saveToken(context: Context, token: String?, expiresAt: Long?) {
        val e = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (token == null) e.remove("token").remove("tokenExp") else e.putString("token", token).putLong("tokenExp", expiresAt ?: 0L)
        e.apply()
    }

    /** Returns the access token if it is still valid for at least 60 seconds. */
    fun validToken(context: Context): String? {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val token = p.getString("token", null) ?: return null
        val exp = p.getLong("tokenExp", 0L)
        return if (exp == 0L || exp - 60_000 > System.currentTimeMillis()) token else null
    }
}
