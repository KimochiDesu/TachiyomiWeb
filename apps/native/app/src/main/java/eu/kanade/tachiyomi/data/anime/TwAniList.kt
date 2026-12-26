package eu.kanade.tachiyomi.data.anime

import org.json.JSONObject
import java.text.DateFormat
import java.text.Normalizer
import java.time.LocalDate
import java.util.Date
import kotlin.math.abs

/**
 * Tachiyomi Web: what AniList knows and sources don't: a season's anime, exact air times, trailers, characters and
 * their voices. Asked through your server (server/anilist.mjs), so it needs you signed in.
 */
object TwAniList {

    data class Airing(val at: Long, val episode: Int, val names: List<String>)

    data class Show(
        val id: Int,
        val url: String,
        val title: String,
        val english: String?,
        /** every name it goes by, folded ([fold]) */
        val names: List<String>,
        val cover: String?,
        val format: String?,
        val episodes: Int,
        val genres: List<String>,
        /** out of 100; 0 when unknown */
        val score: Int,
        val studio: String?,
        val description: String,
        /** a YouTube video's id */
        val trailer: String?,
        val next: Airing?,
        val characters: List<Character>,
        val status: String?,
        /** how many others belong to its story */
        val related: Int,
    ) {
        /** something of it is still to air */
        val airing get() = next != null || status == "NOT_YET_RELEASED"

        val formatName get() = formatName(format)
    }

    data class Character(val name: String, val image: String?, val main: Boolean, val voice: String?, val voiceImage: String?, val voiceUrl: String?)

    /** A series in a list: one of a story's, an author's works, a sequel. [names] are folded. */
    data class Entry(
        val id: Int, val anime: Boolean, val title: String, val english: String?, val names: List<String>, val cover: String?, val format: String?,
        val year: Int, val episodes: Int, val chapters: Int, val url: String,
        /** when it was new to the server, for those of someone you follow */
        val fresh: Long,
    ) {
        val formatName get() = formatName(format)
    }
    data class Review(val by: String, val summary: String, val about: List<Piece>, val score: Int, val helpful: Int, val votes: Int, val at: Long, val url: String)
    data class Piece(val text: String, val spoiler: Boolean)
    data class Song(val opening: Boolean, val name: String, val artist: String?, val episodes: String?, val sample: String?)
    data class Marks(val filler: Set<Double>, val recap: Set<Double>)
    data class Author(val name: String, val title: String?, val url: String, val works: List<Entry>)

    fun formatName(format: String?) = when (format) {
        "TV", "OVA", "ONA" -> format
        null -> null
        else -> format.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }

    private suspend fun get(path: String) = TwServer.call("/__anilist/$path")
    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    internal fun entry(o: JSONObject) = Entry(
        o.optInt("id"), o.optString("kind") != "manga", o.text("title").orEmpty(), o.text("english"), strings(o.optJSONArray("names")), o.text("cover"), o.text("format"),
        o.optInt("year"), o.optInt("episodes"), o.optInt("chapters"), o.text("url").orEmpty(), o.optLong("fresh"),
    )
    internal fun author(o: JSONObject) = Author(o.text("name").orEmpty(), o.text("title"), o.text("url").orEmpty(), objects(o.optJSONArray("works")).map(::entry))

    suspend fun order(id: Int) = objects(get("order?id=$id").optJSONArray("items")).map(::entry)

    suspend fun author(name: String, title: String) = get("author?name=${enc(name)}&title=${enc(title)}").optJSONObject("author")?.let(::author)

    suspend fun reviews(id: Int) = objects(get("reviews?id=$id").optJSONArray("items")).map { o ->
        Review(
            o.text("by").orEmpty(), o.text("summary").orEmpty(), objects(o.optJSONArray("about")).map { Piece(it.optString("text"), it.optBoolean("spoiler")) },
            o.optInt("score"), o.optInt("helpful"), o.optInt("votes"), o.optLong("at"), o.text("url").orEmpty(),
        )
    }

    suspend fun songs(id: Int) = objects(get("songs?id=$id").optJSONArray("items")).map {
        Song(it.optString("kind") != "ending", it.text("name").orEmpty(), it.text("artist"), it.text("episodes"), it.text("sample"))
    }

    private val marks = java.util.concurrent.ConcurrentHashMap<String, Marks>()

    /** Which episodes aren't in the manga, and which only tell what was before; null when that isn't known. */
    suspend fun marks(title: String): Marks? = marks[title] ?: runCatching {
        val id = series(true, title)?.id ?: return null
        val o = get("filler?id=$id")
        fun numbers(key: String) = o.optJSONArray(key)?.let { a -> List(a.length()) { a.getDouble(it) } }.orEmpty().toSet()
        Marks(numbers("filler"), numbers("recap")).also { marks[title] = it }
    }.getOrNull()

    suspend fun airing(): List<Airing> {
        if (!AnimeSync.enabled) return emptyList()
        return objects(get("airing").optJSONArray("items")).map { Airing(it.getLong("at"), it.optInt("episode"), strings(it.optJSONArray("names"))) }
    }

    suspend fun season(year: Int, season: String): List<Show> = objects(get("season?year=$year&season=$season").optJSONArray("items")).map(::show)

    /** null when AniList doesn't know it, or can't be asked now */
    suspend fun series(anime: Boolean, title: String): Show? {
        if (!AnimeSync.enabled || title.isBlank()) return null
        return runCatching { get("series?kind=${if (anime) "anime" else "manga"}&title=${enc(title)}").optJSONObject("show")?.let(::show) }.getOrNull()
    }

    internal fun show(o: JSONObject) = Show(
        o.optInt("id"), o.text("url").orEmpty(), o.text("title").orEmpty(), o.text("english"), strings(o.optJSONArray("names")), o.text("cover"),
        o.text("format"), o.optInt("episodes"), strings(o.optJSONArray("genres")), o.optInt("score"), o.text("studio"), o.text("description").orEmpty(),
        o.text("trailer"), o.optJSONObject("next")?.let { Airing(it.getLong("at"), it.optInt("episode"), emptyList()) },
        objects(o.optJSONArray("characters")).map { c ->
            val v = c.optJSONObject("voice")
            Character(c.text("name").orEmpty(), c.text("image"), c.optBoolean("main"), v?.text("name"), v?.text("image"), v?.text("url"))
        },
        o.text("status"), o.optInt("related"),
    )

    private val ADDED = Regex("\\s*[(\\[](?:dub(?:bed)?|sub(?:bed)?|uncensored|official|tv)[)\\]]", RegexOption.IGNORE_CASE)
    private val MARKS = Regex("[\\u0300-\\u036f]")
    private val OTHER = Regex("[^\\p{L}\\p{N}]+")

    /** A title as the server folds names (foldTitle in src/lib/anilist.ts): "Show (Dub)" -> "show" */
    fun fold(title: String) =
        Normalizer.normalize(title.replace(ADDED, ""), Normalizer.Form.NFKD).replace(MARKS, "").lowercase().replace(OTHER, " ").trim()

    /** "in 3 hours", "in 2 days", "3 hours ago" */
    fun inText(at: Long, now: Long = System.currentTimeMillis()): String {
        val min = Math.round(abs(at - now) / 60e3)
        val (n, unit) = when {
            min < 60 -> min to "minute"
            min < 48 * 60 -> Math.round(min / 60.0) to "hour"
            else -> min / 1440 to "day"
        }
        if (n == 0L) return "now"
        val text = "$n $unit${if (n == 1L) "" else "s"}"
        return if (at > now) "in $text" else "$text ago"
    }

    /** "airs at 10:30 PM, in 3 hours" */
    fun airsText(at: Long) =
        "${if (at > System.currentTimeMillis()) "airs" else "aired"} at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))}, ${inText(at)}"

    val SEASONS = listOf("WINTER", "SPRING", "SUMMER", "FALL")

    /** a season as one number, so the next one is one more */
    fun seasonOf(day: LocalDate) = day.year * 4 + (day.monthValue - 1) / 3
    fun seasonName(n: Int) = SEASONS[n % 4].lowercase().replaceFirstChar { it.uppercase() } + " ${n / 4}"
}
