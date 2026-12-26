package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: Up next, the same list as the website's: what you want to read or watch next, in your order. The place
 * is kept on the server with the series (server/upnext.mjs); what was last heard is kept here for without a connection.
 */
object TwUpNext {
    data class Item(val series: TwSocial.Series, val place: Long)

    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_up_next", Context.MODE_PRIVATE) }

    /** The list as it was last heard, without what the NSFW filter hides. */
    fun kept() = runCatching { parse(JSONObject(prefs.getString("list", null)!!)) }.getOrDefault(emptyList())

    val items = MutableStateFlow(kept())

    private fun parse(o: JSONObject) = objects(o.optJSONArray("items")).map { Item(TwSocial.Series.from(it), it.getLong("place")) }

    private suspend fun ask(body: JSONObject?) {
        val nsfw = TwNsfw.on.value
        val o = TwServer.call("/__account/upnext" + if (nsfw) "?nsfw=1" else "", body)
        // what the NSFW view shows isn't kept
        if (!nsfw) prefs.edit().putString("list", o.toString()).apply()
        items.value = parse(o)
    }

    suspend fun load() = ask(null)

    fun has(kind: String, source: Long, url: String) = items.value.any { it.series.kind == kind && it.series.sourceId == "$source" && it.series.url == url }

    /** [place]: a time, which is where it goes in the list; 0 takes it off */
    suspend fun put(kind: String, sourceId: String, url: String, place: Long) =
        ask(JSONObject().put("kind", kind).put("sourceId", sourceId).put("url", url).put("place", place))
}
