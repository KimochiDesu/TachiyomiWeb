package eu.kanade.tachiyomi.data.novel

import android.app.Application
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwServer
import eu.kanade.tachiyomi.data.anime.objects
import eu.kanade.tachiyomi.data.anime.strings
import eu.kanade.tachiyomi.data.anime.text
import eu.kanade.tachiyomi.source.model.Filter
import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.model.SMangaUpdate
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/** Tachiyomi Web: novels have source ids below 0 (server/novels.mjs), which no other source has. */
fun isNovel(source: Long) = source < 0

/**
 * Tachiyomi Web: the light novel sources installed on your server (LNReader's plugins). They run there, so the app
 * needs nothing installed; what was last heard is kept, for a start without a connection.
 */
object TwNovels {
    private val prefs by lazy { Injekt.get<Application>().getSharedPreferences("tw_novels", 0) }

    private val _sources by lazy { MutableStateFlow(runCatching { parse(JSONObject(prefs.getString("sources", null)!!)) }.getOrDefault(emptyList())) }
    val sources: StateFlow<List<TwNovelSource>> get() = _sources

    /** Whether the server has the source for the videos in its own folder ([eu.kanade.tachiyomi.data.anime.TwLocalVideos]). */
    private val _local by lazy { MutableStateFlow(runCatching { JSONObject(prefs.getString("sources", null)!!).optBoolean("local") }.getOrDefault(false)) }
    val local: StateFlow<Boolean> get() = _local

    private fun parse(o: JSONObject) = objects(o.getJSONArray("sources")).map(::TwNovelSource)

    /** The list as it is now; an older server has none, and without a connection the last one stays. */
    suspend fun load() {
        if (!AnimeSync.enabled) return
        val o = runCatching { TwServer.call("/api/sync/novels") }.getOrNull() ?: return
        if (o.toString() == prefs.getString("sources", null)) return
        _sources.value = runCatching { parse(o) }.getOrNull() ?: return
        _local.value = o.optBoolean("local")
        prefs.edit().putString("sources", o.toString()).apply()
    }

    fun icon(source: Long) = sources.value.find { it.id == source }?.icon

    /** Where the server has [url], a picture of a novel from [source]. */
    fun picture(source: Long, url: String): Request = AnimeSync.signedRequest("/ext/sources/$source/image?url=${encode(url)}").build()

    internal fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}

/** A chapter's text (HTML), and its page's address for the pictures in it; a book from the phone has them in [pictures]. */
class NovelText(val html: String, val webUrl: String?, val pictures: Map<String, ByteArray> = emptyMap()) {
    constructor(o: JSONObject) : this(o.getString("html"), o.text("webUrl"))
}

class TwNovelSource(o: JSONObject) : HttpSource() {
    override val id = o.getString("id").toLong()
    override val name: String = o.getString("name")
    override val lang: String = o.getString("lang")
    override val baseUrl: String = o.getString("baseUrl")
    override val supportsLatest = true
    val icon = o.text("iconUrl")
    private val filters = o.optJSONArray("filters") ?: JSONArray()

    // the server's answers, without what the app's own client does for sites (a chapter can take the plugin a while)
    override val client by lazy { OkHttpClient.Builder().readTimeout(2, TimeUnit.MINUTES).build() }

    private fun path(op: String) = "/ext/sources/$id/$op"

    override suspend fun getPopularManga(page: Int) = mangas(TwServer.call(path("popular?page=$page"), method = "GET"))
    override suspend fun getLatestUpdates(page: Int) = mangas(TwServer.call(path("latest?page=$page"), method = "GET"))
    override suspend fun getSearchManga(page: Int, query: String, filters: FilterList) =
        mangas(TwServer.call(path("search"), JSONObject().put("page", page).put("query", query).put("filters", changes(filters))))

    private fun mangas(o: JSONObject) = MangasPage(objects(o.getJSONArray("mangas")).map(::manga), o.optBoolean("hasNextPage"))

    private fun manga(o: JSONObject) = SManga.create().apply {
        url = o.getString("url")
        title = o.getString("title")
        thumbnail_url = o.text("thumbnailUrl")
        author = o.text("author")
        artist = o.text("artist")
        description = o.text("description")
        genre = strings(o.optJSONArray("genre")).joinToString().ifEmpty { null }
        status = o.optInt("status")
    }

    override suspend fun getMangaUpdate(manga: SManga, chapters: List<SChapter>, fetchDetails: Boolean, fetchChapters: Boolean): SMangaUpdate {
        val r = TwServer.call(path("manga"), JSONObject().put("manga", JSONObject().put("url", manga.url)).put("chapters", fetchChapters))
        val list = if (!fetchChapters) {
            chapters
        } else {
            objects(r.getJSONArray("chapters")).map { c ->
                SChapter.create().apply {
                    url = c.getString("url")
                    name = c.getString("name")
                    chapter_number = c.optDouble("chapterNumber", -1.0).toFloat()
                    date_upload = c.optLong("dateUpload")
                    scanlator = c.text("scanlator")
                }
            }
        }
        return SMangaUpdate(manga(r.getJSONObject("manga")).apply { initialized = true }, list)
    }

    suspend fun getText(chapterUrl: String) = NovelText(TwServer.call(textPath(chapterUrl), method = "GET"))
    private fun textPath(chapterUrl: String) = path("text?url=${TwNovels.encode(chapterUrl)}")

    // a download is one "page": the text, as the server sends it
    override suspend fun getPageList(chapter: SChapter) = listOf(Page(0, chapter.url, AnimeSync.websiteUrl(textPath(chapter.url))))
    override fun imageRequest(page: Page): Request = AnimeSync.signedRequest(textPath(page.url)).build()

    override fun getMangaUrl(manga: SManga) = onSite(manga.url)
    override fun getChapterUrl(chapter: SChapter) = onSite(chapter.url)
    private fun onSite(path: String) = if (path.startsWith("http")) path else "${baseUrl.trimEnd('/')}/${path.trimStart('/')}"

    // ---------- filters: as the server describes them, and what was picked ----------
    private class Pick(name: String, values: Array<String>, state: Int) : Filter.Select<String>(name, values, state)
    private class Words(name: String, state: String) : Filter.Text(name, state)
    private class Check(name: String, state: Boolean) : Filter.CheckBox(name, state)
    private class Tri(name: String, state: Int) : Filter.TriState(name, state)
    private class Kids(name: String, list: List<Filter<*>>) : Filter.Group<Filter<*>>(name, list)

    override fun getFilterList() = FilterList(objects(filters).map(::filter))

    private fun filter(o: JSONObject): Filter<*> {
        val name = o.optString("name")
        return when (o.getString("type")) {
            "select" -> Pick(name, strings(o.optJSONArray("values")).toTypedArray(), o.optInt("state"))
            "text" -> Words(name, o.text("state").orEmpty())
            "checkbox" -> Check(name, o.optBoolean("state"))
            "tristate" -> Tri(name, o.optInt("state"))
            "group" -> Kids(name, objects(o.optJSONArray("filters")).map(::filter))
            else -> Filter.Header(name)
        }
    }

    companion object {
        /** `[{ position, value or group }]`, as the website sends them (src/sources/runner.ts). */
        internal fun changes(list: List<Filter<*>>): JSONArray = JSONArray(
            list.mapIndexedNotNull { i, f ->
                val o = JSONObject().put("position", i)
                when (f) {
                    is Filter.Header, is Filter.Separator -> null
                    is Filter.Group<*> -> o.put("group", changes(f.state.filterIsInstance<Filter<*>>()))
                    else -> o.put("value", f.state)
                }
            },
        )
    }
}
