package com.quickdrop.app.sharing

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Holds share payloads until the web layer consumes them. If the plugin is already loaded
 * (warm start) the listener is notified immediately; otherwise the payload waits for
 * getPendingShares() on startup.
 */
object ShareStore {
    private const val PREFS = "quickdrop_shares"
    private const val KEY = "pending"

    @Volatile
    var listener: ((JSONObject) -> Unit)? = null

    @Synchronized
    fun add(context: Context, payload: JSONObject) {
        val l = listener
        if (l != null) {
            l(payload)
            return
        }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(prefs.getString(KEY, "[]"))
        list.put(payload)
        prefs.edit().putString(KEY, list.toString()).apply()
    }

    @Synchronized
    fun drain(context: Context): JSONArray {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(prefs.getString(KEY, "[]"))
        prefs.edit().remove(KEY).apply()
        return list
    }
}
