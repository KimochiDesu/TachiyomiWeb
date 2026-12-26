package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject

/**
 * Tachiyomi Web: what you're told about, kept on the server and so the same everywhere you're signed in: anime whose
 * episodes you want to hear of (server/reminders.mjs), authors you follow (server/follows.mjs), and what follows the
 * things you finished (server/sequels.mjs). The news of it comes with the background check ([TwSocialNotifier]).
 */
object TwFollows {
    /** null: not asked yet */
    val reminders = MutableStateFlow<List<TwAniList.Show>?>(null)
    val authors = MutableStateFlow<List<TwAniList.Author>?>(null)

    /** [of]: what you finished; [about]: Sequel, Side story, Spin-off or Anime (of a manga) */
    data class Sequel(val entry: TwAniList.Entry, val of: String, val about: String, val status: String?)
    data class Sequels(val alerts: Boolean, val off: Boolean, val finished: Int, val checked: Int, val items: List<Sequel>)

    private fun reminders(o: JSONObject) {
        reminders.value = objects(o.optJSONArray("items")).map(TwAniList::show)
    }
    suspend fun loadReminders() = reminders(TwServer.call("/__reminders"))
    suspend fun remind(id: Int, on: Boolean) = reminders(TwServer.call("/__reminders", JSONObject().put("id", id).put("on", on)))

    private fun authors(o: JSONObject) {
        authors.value = objects(o.optJSONArray("items")).map(TwAniList::author)
    }
    suspend fun loadAuthors() = authors(TwServer.call("/__follows"))

    /** [title]: a series of theirs, to tell apart people with the same name */
    suspend fun follow(name: String, title: String, on: Boolean) = authors(TwServer.call("/__follows", JSONObject().put("name", name).put("title", title).put("on", on)))

    /** [alerts]: turns being told on or off */
    suspend fun sequels(alerts: Boolean? = null): Sequels {
        val o = TwServer.call("/__sequels", alerts?.let { JSONObject().put("alerts", it) })
        return Sequels(
            o.optBoolean("alerts"), o.optBoolean("off"), o.optInt("finished"), o.optInt("checked"),
            // these come without the other names: the title finds them in the library
            objects(o.optJSONArray("items")).map {
                val e = TwAniList.entry(it)
                Sequel(e.copy(names = listOf(TwAniList.fold(e.title))), it.optString("of"), it.optString("relation"), it.text("status"))
            },
        )
    }
}
