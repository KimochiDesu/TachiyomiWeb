package eu.kanade.tachiyomi.data.anime

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.text.Normalizer
import java.time.LocalDate
import java.util.Date
import java.util.concurrent.TimeUnit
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
    ) {
        val formatName get() = when (format) {
            "TV", "OVA", "ONA" -> format
            null -> null
            else -> format.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
        }
    }

    data class Character(val name: String, val image: String?, val main: Boolean, val voice: String?, val voiceImage: String?, val voiceUrl: String?)

    private val client by lazy { OkHttpClient.Builder().readTimeout(40, TimeUnit.SECONDS).build() }

    private suspend fun get(path: String): JSONObject = withContext(Dispatchers.IO) {
        client.newCall(AnimeSync.signedRequest("/__anilist/$path").build()).execute().use { r ->
            val o = runCatching { JSONObject(r.body.string()) }.getOrDefault(JSONObject())
            if (!r.isSuccessful) error(o.optString("error").ifBlank { "Your server can't ask AniList yet: update it" })
            o
        }
    }

    suspend fun airing(): List<Airing> {
        if (!AnimeSync.enabled) return emptyList()
        return objects(get("airing").optJSONArray("items")).map { Airing(it.getLong("at"), it.optInt("episode"), strings(it.optJSONArray("names"))) }
    }

    suspend fun season(year: Int, season: String): List<Show> = objects(get("season?year=$year&season=$season").optJSONArray("items")).map(::show)

    /** null when AniList doesn't know it, or can't be asked now */
    suspend fun series(anime: Boolean, title: String): Show? {
        if (!AnimeSync.enabled || title.isBlank()) return null
        val q = java.net.URLEncoder.encode(title, "UTF-8")
        return runCatching { get("series?kind=${if (anime) "anime" else "manga"}&title=$q").optJSONObject("show")?.let(::show) }.getOrNull()
    }

    private fun show(o: JSONObject) = Show(
        o.optInt("id"), o.text("url").orEmpty(), o.text("title").orEmpty(), o.text("english"), strings(o.optJSONArray("names")), o.text("cover"),
        o.text("format"), o.optInt("episodes"), strings(o.optJSONArray("genres")), o.optInt("score"), o.text("studio"), o.text("description").orEmpty(),
        o.text("trailer"), o.optJSONObject("next")?.let { Airing(it.getLong("at"), it.optInt("episode"), emptyList()) },
        objects(o.optJSONArray("characters")).map { c ->
            val v = c.optJSONObject("voice")
            Character(c.text("name").orEmpty(), c.text("image"), c.optBoolean("main"), v?.text("name"), v?.text("image"), v?.text("url"))
        },
    )

    /** optString says "null" for null */
    private fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).ifBlank { null }
    private fun strings(a: JSONArray?) = List(a?.length() ?: 0) { a!!.getString(it) }
    private fun objects(a: JSONArray?) = List(a?.length() ?: 0) { a!!.getJSONObject(it) }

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
