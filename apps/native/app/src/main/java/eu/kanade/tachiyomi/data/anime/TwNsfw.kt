package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import tachiyomi.data.Database
import tachiyomi.data.subscribeToList
import tachiyomi.domain.manga.interactor.GetManga
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: the NSFW filter, as on the website (server/nsfw.mjs). Series in a category you tagged, or from an
 * extension the server's admins tagged, are left out of the library, history and the rest; the NSFW view (hold the logo in More) shows
 * those instead, until the app is started again. What was last heard from the server is kept, so nothing shows
 * without a connection.
 */
object TwNsfw {

    /** [categories]: manga categories by name; [left]: entries of those that aren't in the library any more, "source url";
     * [hidden], [hiddenPkgs]: the sources and extensions the admins keep from your group (server/hidden.mjs), in either view */
    data class Tags(
        val sources: Set<Long> = emptySet(),
        val categories: Set<String> = emptySet(),
        val left: Set<String> = emptySet(),
        val hidden: Set<Long> = emptySet(),
        val hiddenPkgs: Set<String> = emptySet(),
    ) {
        val any get() = sources.isNotEmpty() || categories.isNotEmpty() || left.isNotEmpty()
    }

    /** Which entries show: in the NSFW view ([on]) only the tagged ones, else only the others. */
    class Shown(private val on: Boolean, private val sources: Set<Long>, private val manga: Set<Long>) {
        fun manga(id: Long, source: Long) = (source in sources || id in manga) == on
    }

    /** Said when something is tagged: the only place that tells the way. */
    const val HIDDEN = "is hidden now. To see it, hold the logo at the top of More"

    private const val KEY = "tags"
    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_nsfw", Context.MODE_PRIVATE) }
    private val client by lazy { OkHttpClient() }

    private val _on = MutableStateFlow(false)
    val on: StateFlow<Boolean> = _on.asStateFlow()
    private val _tags by lazy { MutableStateFlow(prefs.getString(KEY, null)?.let { runCatching { parse(JSONObject(it)) }.getOrNull() } ?: Tags()) }
    val tags: StateFlow<Tags> get() = _tags

    /** The view or the tags changed. */
    val changes: Flow<Any> by lazy { combine(_on, _tags) { a, b -> a to b } }

    fun show(nsfw: Boolean) {
        _on.value = nsfw
    }

    internal fun parse(o: JSONObject): Tags {
        fun strings(k: String): List<String> = strings(o.optJSONArray(k))
        val left = o.optJSONArray("left")?.let { a -> List(a.length()) { i -> a.getJSONObject(i).let { "${it.getString("source")} ${it.getString("url")}" } } }.orEmpty()
        val hidden = o.optJSONObject("hidden")
        return Tags(
            strings("sources").mapNotNull { it.toLongOrNull() }.toSet(),
            strings("categories").toSet(),
            left.toSet(),
            strings(hidden?.optJSONArray("sources")).mapNotNull { it.toLongOrNull() }.toSet(),
            strings(hidden?.optJSONArray("pkgs")).toSet(),
        )
    }

    private suspend fun call(body: JSONObject?) = withContext(Dispatchers.IO) {
        val req = AnimeSync.signedRequest("/__account/nsfw").apply { body?.let { post(it.toString().toRequestBody("application/json".toMediaType())) } }.build()
        client.newCall(req).execute().use { r ->
            val o = runCatching { JSONObject(r.body.string()) }.getOrDefault(JSONObject())
            if (!r.isSuccessful) error(o.optString("error").ifBlank { "The server answered ${r.code}" })
            // an older server answers with something else
            if (!o.has("sources")) error("Your server needs an update for this")
            prefs.edit().putString(KEY, o.toString()).apply()
            _tags.value = parse(o)
        }
    }

    /** What's tagged now, from the server. */
    suspend fun load() {
        if (AnimeSync.enabled) runCatching { call(null) }
    }

    suspend fun tagCategory(name: String, nsfw: Boolean) {
        if (!AnimeSync.enabled) error("Sign in to your server first (More)")
        call(JSONObject().put("category", name).put("on", nsfw))
    }

    /** Renamed here: it stays hidden until the server has heard. */
    fun renamed(from: String, to: String) = _tags.value.let { if (from in it.categories) _tags.value = it.copy(categories = it.categories + to) }

    fun sourceShown(id: Long) = _tags.value.let { id !in it.hidden && (_on.value || id !in it.sources) }

    /** Whether the list of categories names it. */
    fun categoryShown(name: String) = _on.value || name !in _tags.value.categories

    /** Whether an empty category still has a tab. */
    fun tabShown(category: String) = (category in _tags.value.categories) == _on.value

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun shown(on: Flow<Boolean>): Flow<Shown> = _tags.flatMapLatest { t ->
        val getManga = Injekt.get<GetManga>()
        val left = t.left.mapNotNull { k -> k.substringBefore(' ').toLongOrNull()?.let { getManga.await(k.substringAfter(' '), it)?.id } }
        val ids = if (t.categories.isEmpty()) flowOf(emptyList()) else Injekt.get<Database>().mangas_categoriesQueries.getMangaIdsIn(t.categories).subscribeToList()
        combine(on, ids) { nsfw, list -> Shown(nsfw, t.sources, (list + left).toSet()) }
    }.flowOn(Dispatchers.IO)

    /** For a screen: again with every change. */
    val shown: Flow<Shown> get() = shown(_on)

    /** Once; [nsfw] false for what's outside the app (widgets, notifications): never the tagged ones. */
    suspend fun now(nsfw: Boolean = _on.value): Shown = shown(flowOf(nsfw)).first()

    fun anime(nsfw: Boolean = _on.value): (AnimeRec) -> Boolean {
        val ids = AnimeLibrary.db.categories().filter { it.nsfw }.map { it.id }.toSet()
        val sources = _tags.value.sources
        fun tagged(a: AnimeRec) = (a.categories + a.leftCategories).any { it in ids }
        // shows only watched, from a source whose library shows are all tagged, or of a hentai genre
        val alone = if (ids.isEmpty()) emptySet() else AnimeLibrary.db.library().groupBy { it.source }.filterValues { it.all(::tagged) }.keys
        fun plain(a: AnimeRec) = ids.isNotEmpty() && a.favorite == 0 && (a.source in alone || a.genres.any { "hentai" in it.lowercase() })
        return { a -> (a.source in sources || tagged(a) || plain(a)) == nsfw }
    }
}
