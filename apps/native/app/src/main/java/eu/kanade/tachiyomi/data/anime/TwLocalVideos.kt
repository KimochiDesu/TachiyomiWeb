package eu.kanade.tachiyomi.data.anime

import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.AnimesPage
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SAnimeEpisodeUpdate
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.Track
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import okhttp3.OkHttpClient
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Tachiyomi Web: "Local", the shows and films in a folder on your server (server/localvideos.mjs). Nothing is installed
 * for it: it's among the anime sources when the server has the folder ([AnimeSources]).
 */
object TwLocalVideos : AnimeHttpSource() {
    const val ID = 80970L

    override val id = ID
    override val name = "Local"
    override val lang = "all"
    override val supportsLatest = true
    override val baseUrl get() = AnimeSync.websiteUrl("")

    // a film is one long answer, which the app's own client would cut off after two minutes
    override val client by lazy { OkHttpClient.Builder().readTimeout(1, TimeUnit.MINUTES).build() }

    private const val PATH = "/ext/anime/$ID/"

    override suspend fun getPopularAnime(page: Int) = animes(TwServer.call("${PATH}popular?page=$page"))
    override suspend fun getLatestUpdates(page: Int) = animes(TwServer.call("${PATH}latest?page=$page"))
    override suspend fun getSearchAnime(page: Int, query: String, filters: AnimeFilterList) =
        animes(TwServer.call("${PATH}search", JSONObject().put("page", page).put("query", query)))

    private fun animes(o: JSONObject) = AnimesPage(objects(o.getJSONArray("animes")).map(::anime), o.optBoolean("hasNextPage"))

    private fun anime(o: JSONObject) = SAnime.create().apply {
        url = o.getString("url")
        title = o.getString("title")
        thumbnail_url = o.text("thumbnailUrl")
    }

    override suspend fun getAnimeEpisodeUpdate(anime: SAnime, episodes: List<SEpisode>, fetchDetails: Boolean, fetchEpisodes: Boolean): SAnimeEpisodeUpdate {
        val r = TwServer.call("${PATH}anime", JSONObject().put("anime", JSONObject().put("url", anime.url)).put("episodes", fetchEpisodes))
        val list = if (!fetchEpisodes) {
            episodes
        } else {
            objects(r.getJSONArray("episodes")).map { e ->
                SEpisode.create().apply {
                    url = e.getString("url")
                    name = e.getString("name")
                    episode_number = e.optDouble("episodeNumber", -1.0).toFloat()
                    date_upload = e.optLong("dateUpload")
                }
            }
        }
        return SAnimeEpisodeUpdate(anime(r.getJSONObject("anime")).apply { initialized = true }, list)
    }

    /** The video's address works by itself: the token in it is for this one only. */
    @Deprecated("Use the hoster version instead")
    override suspend fun getVideoList(episode: SEpisode): List<Video> =
        TwServer.list("${PATH}videos", JSONObject().put("episode", JSONObject().put("url", episode.url))).flatMap { objects(it.optJSONArray("videos")) }.map { v ->
            val play = TwServer.call("${PATH}play", JSONObject().put("token", v.getString("token")))
            Video(
                videoUrl = AnimeSync.websiteUrl(PATH + play.getString("url")),
                videoTitle = v.getString("title"),
                subtitleTracks = objects(play.optJSONArray("subtitles")).map { Track(AnimeSync.websiteUrl(PATH + it.getString("url")), it.getString("lang")) },
                preferred = v.optBoolean("preferred"),
                initialized = true,
            )
        }

    override fun getAnimeUrl(anime: SAnime) = baseUrl
    override fun getEpisodeUrl(episode: SEpisode) = baseUrl
}
