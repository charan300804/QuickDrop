package com.quickdrop.app.notifications

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local queue of captured previews awaiting upload, plus the phone-local list of observed
 * conversation names (names only, never message text) used to let the user pick conversations.
 */
object EventStore {
    private const val PREFS = "quickdrop_wa_events"
    private const val MAX_PENDING = 1000
    private const val MAX_OBSERVED = 100

    @Synchronized
    fun add(context: Context, event: JSONObject): Boolean {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(p.getString("pending", "[]"))
        val key = event.getString("notificationKey")
        for (i in 0 until list.length()) if (list.getJSONObject(i).optString("notificationKey") == key) return false
        val out = JSONArray()
        val start = maxOf(0, list.length() - (MAX_PENDING - 1))
        for (i in start until list.length()) out.put(list.get(i))
        out.put(event)
        p.edit().putString("pending", out.toString()).apply()
        return true
    }

    @Synchronized
    fun pending(context: Context): JSONArray =
        JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("pending", "[]"))

    @Synchronized
    fun ack(context: Context, keys: Set<String>) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val list = JSONArray(p.getString("pending", "[]"))
        val out = JSONArray()
        for (i in 0 until list.length()) {
            val o = list.getJSONObject(i)
            if (o.optString("notificationKey") !in keys) out.put(o)
        }
        p.edit().putString("pending", out.toString()).apply()
    }

    @Synchronized
    fun clearPending(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("pending").apply()
    }

    @Synchronized
    fun observe(context: Context, label: String, isGroup: Boolean) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val obj = JSONObject(p.getString("observed", "{}"))
        obj.put(label, JSONObject().put("isGroup", isGroup).put("lastSeenAt", System.currentTimeMillis()))
        if (obj.length() > MAX_OBSERVED) {
            val oldest = obj.keys().asSequence().minByOrNull { obj.getJSONObject(it).optLong("lastSeenAt") }
            if (oldest != null) obj.remove(oldest)
        }
        p.edit().putString("observed", obj.toString()).apply()
    }

    @Synchronized
    fun observed(context: Context): JSONArray {
        val obj = JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("observed", "{}"))
        val arr = JSONArray()
        for (k in obj.keys()) {
            val o = obj.getJSONObject(k)
            arr.put(JSONObject().put("label", k).put("isGroup", o.optBoolean("isGroup")).put("lastSeenAt", o.optLong("lastSeenAt")))
        }
        return arr
    }

    @Synchronized
    fun clearObserved(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("observed").apply()
    }
}
