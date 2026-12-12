package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.content.Context
import eu.kanade.tachiyomi.data.track.TrackerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: tracks anime on AniList and MyAnimeList with the logins the app already has for manga
 * (Settings → Tracking). Which entry a show is linked to stays on this phone; watching an episode to the end moves
 * its progress forward there.
 */
object AnimeTracking {

    enum class Service(val label: String) { ANILIST("AniList"), MAL("MyAnimeList") }

    enum class Status(val label: String, val anilist: String, val mal: String) {
        WATCHING("Watching", "CURRENT", "watching"),
        COMPLETED("Completed", "COMPLETED", "completed"),
        ON_HOLD("On hold", "PAUSED", "on_hold"),
        DROPPED("Dropped", "DROPPED", "dropped"),
        PLANNING("Plan to watch", "PLANNING", "plan_to_watch"),
        REWATCHING("Rewatching", "REPEATING", "watching"),
    }

    data class Result(val id: Long, val title: String, val episodes: Int, val cover: String?, val info: String)

    data class Track(
        val service: Service,
        val mediaId: Long,
        val title: String,
        val status: Status = Status.WATCHING,
        val progress: Int = 0,
        /** 0–10 */
        val score: Int = 0,
        val total: Int = 0,
        /** AniList's list entry id (to delete it) */
        val entryId: Long = 0,
    ) {
        fun toJson(): JSONObject = JSONObject()
            .put("service", service.name).put("mediaId", mediaId).put("title", title).put("status", status.name)
            .put("progress", progress).put("score", score).put("total", total).put("entryId", entryId)

        companion object {
            fun from(o: JSONObject) = Track(
                Service.valueOf(o.getString("service")),
                o.getLong("mediaId"),
                o.optString("title"),
                runCatching { Status.valueOf(o.optString("status")) }.getOrDefault(Status.WATCHING),
                o.optInt("progress"),
                o.optInt("score"),
                o.optInt("total"),
                o.optLong("entryId"),
            )
        }
    }

    private val trackers get() = Injekt.get<TrackerManager>()
    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("anime_tracks", Context.MODE_PRIVATE) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = "application/json".toMediaType()

    /** bumps when any show's tracks change, so screens can follow */
    private val _changes = MutableStateFlow(0)
    val changes: StateFlow<Int> = _changes

    fun loggedIn(s: Service) = when (s) {
        Service.ANILIST -> trackers.aniList.isLoggedIn
        Service.MAL -> trackers.myAnimeList.isLoggedIn
    }

    private fun client(s: Service): OkHttpClient = when (s) {
        Service.ANILIST -> trackers.aniList.authorizedClient
        Service.MAL -> trackers.myAnimeList.authorizedClient
    }

    fun tracks(animeId: String): List<Track> =
        runCatching { JSONArray(prefs.getString(animeId, "[]")).let { a -> (0 until a.length()).map { Track.from(a.getJSONObject(it)) } } }
            .getOrDefault(emptyList())

    private fun store(animeId: String, list: List<Track>) {
        prefs.edit().putString(animeId, JSONArray(list.map { it.toJson() }).toString()).apply()
        _changes.value++
    }

    private fun put(animeId: String, t: Track) = store(animeId, tracks(animeId).filter { it.service != t.service } + t)

    // ---------- AniList (GraphQL) ----------

    private fun anilist(query: String, variables: JSONObject): JSONObject {
        val body = JSONObject().put("query", query).put("variables", variables).toString().toRequestBody(json)
        client(Service.ANILIST).newCall(Request.Builder().url("https://graphql.anilist.co/").post(body).header("Accept", "application/json").build()).execute().use { r ->
            val o = JSONObject(r.body.string())
            o.optJSONArray("errors")?.let { e -> if (e.length() > 0) error(e.getJSONObject(0).optString("message", "AniList error")) }
            return o.getJSONObject("data")
        }
    }

    // ---------- MyAnimeList (REST) ----------

    private fun mal(request: Request.Builder): JSONObject {
        client(Service.MAL).newCall(request.build()).execute().use { r ->
            val text = r.body.string()
            if (!r.isSuccessful) error("MyAnimeList answered ${r.code}")
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        }
    }

    private const val MAL = "https://api.myanimelist.net/v2"

    suspend fun search(s: Service, query: String): List<Result> = withContext(Dispatchers.IO) {
        when (s) {
            Service.ANILIST -> {
                val d = anilist(
                    "query (\$q: String) { Page(perPage: 25) { media(search: \$q, type: ANIME) { id title { userPreferred } episodes format coverImage { medium } startDate { year } } } }",
                    JSONObject().put("q", query),
                )
                val list = d.getJSONObject("Page").getJSONArray("media")
                (0 until list.length()).map { i ->
                    val m = list.getJSONObject(i)
                    val year = m.optJSONObject("startDate")?.optInt("year")?.takeIf { it > 0 }
                    Result(
                        m.getLong("id"),
                        m.getJSONObject("title").optString("userPreferred"),
                        m.optInt("episodes"),
                        m.optJSONObject("coverImage")?.optString("medium"),
                        listOfNotNull(m.optString("format").takeIf { it.isNotBlank() && it != "null" }, year?.toString()).joinToString(" · "),
                    )
                }
            }
            Service.MAL -> {
                val url = "$MAL/anime".toHttpUrl().newBuilder()
                    .addQueryParameter("q", query.take(64))
                    .addQueryParameter("limit", "25")
                    .addQueryParameter("fields", "num_episodes,media_type,start_season")
                    .build()
                val list = mal(Request.Builder().url(url)).optJSONArray("data") ?: JSONArray()
                (0 until list.length()).map { i ->
                    val n = list.getJSONObject(i).getJSONObject("node")
                    Result(
                        n.getLong("id"),
                        n.optString("title"),
                        n.optInt("num_episodes"),
                        n.optJSONObject("main_picture")?.optString("medium"),
                        listOfNotNull(n.optString("media_type").takeIf { it.isNotBlank() }?.uppercase(), n.optJSONObject("start_season")?.optInt("year")?.toString()).joinToString(" · "),
                    )
                }
            }
        }
    }

    /** Links a show to an entry, keeping what's already on your list there (or adding it as Watching). */
    suspend fun bind(anime: AnimeRec, s: Service, r: Result): Track = withContext(Dispatchers.IO) {
        val watched = AnimeLibrary.db.episodes(anime.id).filter { it.seen && it.episodeNumber > 0 }.maxOfOrNull { it.episodeNumber.toInt() } ?: 0
        val existing: Track? = when (s) {
            Service.ANILIST -> {
                val d = anilist(
                    "query (\$id: Int) { Media(id: \$id) { episodes mediaListEntry { id status progress score(format: POINT_10) } } }",
                    JSONObject().put("id", r.id),
                ).getJSONObject("Media")
                d.optJSONObject("mediaListEntry")?.let { e ->
                    Track(
                        s, r.id, r.title,
                        Status.entries.find { it.anilist == e.optString("status") } ?: Status.WATCHING,
                        e.optInt("progress"), e.optDouble("score", 0.0).toInt(), d.optInt("episodes"), e.optLong("id"),
                    )
                }
            }
            Service.MAL -> {
                val d = mal(Request.Builder().url("$MAL/anime/${r.id}?fields=num_episodes,my_list_status"))
                d.optJSONObject("my_list_status")?.let { e ->
                    Track(
                        s, r.id, r.title,
                        if (e.optBoolean("is_rewatching")) Status.REWATCHING else Status.entries.find { it.mal == e.optString("status") } ?: Status.WATCHING,
                        e.optInt("num_episodes_watched"), e.optInt("score"), d.optInt("num_episodes"),
                    )
                }
            }
        }
        val t = existing?.let { if (watched > it.progress) it.copy(progress = watched) else it }
            ?: Track(s, r.id, r.title, Status.WATCHING, watched, 0, r.episodes)
        val saved = send(t)
        put(anime.id, saved)
        saved
    }

    /** Sends a track's status, progress and score to its service. */
    private fun send(t: Track): Track = when (t.service) {
        Service.ANILIST -> {
            val d = anilist(
                "mutation (\$id: Int, \$status: MediaListStatus, \$progress: Int, \$score: Int) { SaveMediaListEntry(mediaId: \$id, status: \$status, progress: \$progress, scoreRaw: \$score) { id status progress } }",
                JSONObject().put("id", t.mediaId).put("status", t.status.anilist).put("progress", t.progress).put("score", t.score * 10),
            ).getJSONObject("SaveMediaListEntry")
            t.copy(entryId = d.optLong("id"))
        }
        Service.MAL -> {
            val form = FormBody.Builder()
                .add("status", t.status.mal)
                .add("is_rewatching", (t.status == Status.REWATCHING).toString())
                .add("num_watched_episodes", t.progress.toString())
                .add("score", t.score.toString())
                .build()
            mal(Request.Builder().url("$MAL/anime/${t.mediaId}/my_list_status").patch(form))
            t
        }
    }

    suspend fun update(animeId: String, t: Track): Track = withContext(Dispatchers.IO) {
        val total = t.total
        val fixed = if (total > 0 && t.progress >= total && t.status == Status.WATCHING) t.copy(progress = total, status = Status.COMPLETED) else t
        val saved = send(fixed)
        put(animeId, saved)
        saved
    }

    /** Unlinks a show; with [fromList], also takes it off your list there. */
    suspend fun remove(animeId: String, t: Track, fromList: Boolean) = withContext(Dispatchers.IO) {
        if (fromList) {
            runCatching {
                when (t.service) {
                    Service.ANILIST -> if (t.entryId > 0) {
                        anilist("mutation (\$id: Int) { DeleteMediaListEntry(id: \$id) { deleted } }", JSONObject().put("id", t.entryId))
                    }
                    Service.MAL -> mal(Request.Builder().url("$MAL/anime/${t.mediaId}/my_list_status").delete())
                }
            }
        }
        store(animeId, tracks(animeId).filter { it.service != t.service })
    }

    /** An episode was watched to the end: move the show's progress forward on each service it's linked to. */
    fun onWatched(ep: EpisodeRec) {
        val number = ep.episodeNumber.toInt()
        if (number <= 0) return
        val list = tracks(ep.animeId)
        if (list.isEmpty()) return
        scope.launch {
            for (t in list) {
                if (!loggedIn(t.service) || number <= t.progress) continue
                val status = if (t.status == Status.PLANNING || t.status == Status.ON_HOLD) Status.WATCHING else t.status
                runCatching { update(ep.animeId, t.copy(progress = number, status = status)) }
            }
        }
    }
}
