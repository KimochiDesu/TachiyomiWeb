package eu.kanade.tachiyomi.data.anime

import eu.kanade.tachiyomi.animesource.model.ChapterType
import eu.kanade.tachiyomi.animesource.model.TimeStamp
import eu.kanade.tachiyomi.network.NetworkHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.concurrent.ConcurrentHashMap

/**
 * Tachiyomi Web: opening and ending times from AniSkip (the community database Aniyomi uses), for sources that
 * don't give them. The show's MyAnimeList id comes from AniList's search by title (or its tracker entry).
 */
object AniSkip {

    private val client get() = Injekt.get<NetworkHelper>().client
    private val ids = ConcurrentHashMap<String, Long>()
    private val times = ConcurrentHashMap<String, List<TimeStamp>>()

    suspend fun malId(title: String): Long? = withContext(Dispatchers.IO) {
        ids[title.lowercase()]?.let { return@withContext it.takeIf { id -> id > 0 } }
        val body = JSONObject()
            .put("query", "query (\$search: String) { Media(search: \$search, type: ANIME) { idMal } }")
            .put("variables", JSONObject().put("search", title))
            .toString()
            .toRequestBody("application/json".toMediaType())
        val id = runCatching {
            client.newCall(Request.Builder().url("https://graphql.anilist.co/").post(body).header("Accept", "application/json").build()).execute().use { r ->
                if (!r.isSuccessful) return@use null
                JSONObject(r.body.string()).optJSONObject("data")?.optJSONObject("Media")?.optLong("idMal")?.takeIf { it > 0 }
            }
        }.getOrNull()
        ids[title.lowercase()] = id ?: 0
        id
    }

    suspend fun times(title: String, episode: Double, lengthSeconds: Double, malId: Long? = null): List<TimeStamp> = withContext(Dispatchers.IO) {
        if (episode <= 0) return@withContext emptyList()
        val id = malId ?: malId(title) ?: return@withContext emptyList()
        val ep = episode.toInt()
        val key = "$id:$ep"
        times[key]?.let { return@withContext it }
        val types = listOf("op", "ed", "mixed-op", "mixed-ed", "recap").joinToString("&") { "types[]=$it" }
        val url = "https://api.aniskip.com/v2/skip-times/$id/$ep?$types&episodeLength=${lengthSeconds.toInt()}"
        val list = runCatching {
            client.newCall(Request.Builder().url(url).header("Accept", "application/json").build()).execute().use { r ->
                if (!r.isSuccessful) return@use emptyList()
                val o = JSONObject(r.body.string())
                if (!o.optBoolean("found")) return@use emptyList()
                val results = o.optJSONArray("results") ?: return@use emptyList()
                (0 until results.length()).mapNotNull { i ->
                    val x = results.getJSONObject(i)
                    val iv = x.optJSONObject("interval") ?: return@mapNotNull null
                    val start = iv.optDouble("startTime")
                    val end = iv.optDouble("endTime")
                    if (start.isNaN() || end.isNaN() || end <= start) return@mapNotNull null
                    val type = when (x.optString("skipType")) {
                        "op" -> ChapterType.Opening
                        "mixed-op" -> ChapterType.MixedOp
                        "ed", "mixed-ed" -> ChapterType.Ending
                        "recap" -> ChapterType.Recap
                        else -> ChapterType.Other
                    }
                    TimeStamp(start, end, "", type)
                }.sortedBy { it.start }
            }
        }.getOrDefault(emptyList())
        times[key] = list
        list
    }
}
