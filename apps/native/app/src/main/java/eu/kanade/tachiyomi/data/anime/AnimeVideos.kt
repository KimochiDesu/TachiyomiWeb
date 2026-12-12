package eu.kanade.tachiyomi.data.anime

import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.model.Hoster
import eu.kanade.tachiyomi.animesource.model.Hoster.Companion.toHosterList
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.animesource.online.ParsedAnimeHttpSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Tachiyomi Web: an episode's servers and videos, from the extension on this phone (as the runner does it for
 * the website: runner AnimeRoutes.videoList / loadHoster).
 */
object AnimeVideos {

    class Server(
        val hoster: Hoster,
        val name: String,
        val lazy: Boolean,
        val videos: List<Video>? = null,
        val error: String? = null,
    )

    /** Whether the extension uses the hoster API (extensions-lib 16+) rather than one flat video list. */
    private fun hasHosters(source: AnimeHttpSource): Boolean {
        var c: Class<*>? = source.javaClass
        while (c != null && c != ParsedAnimeHttpSource::class.java && c != AnimeHttpSource::class.java && c != Any::class.java) {
            if (c.declaredMethods.any { it.name in setOf("getHosterList", "hosterListRequest", "hosterListParse") }) return true
            c = c.superclass
        }
        return false
    }

    fun serverName(source: AnimeSource, h: Hoster, count: Int): String =
        if (h.hosterName == Hoster.NO_HOSTER_LIST || h.hosterName.isBlank()) {
            if (count == 1) source.name else "Videos"
        } else {
            h.hosterName
        }

    suspend fun servers(source: AnimeSource, ep: SEpisode): List<Server> = withContext(Dispatchers.IO) {
        val http = source as? AnimeHttpSource
        val list: List<Hoster> = if (http != null && hasHosters(http)) {
            with(http) { http.getHosterList(ep).sortHosters() }
        } else if (http != null) {
            with(http) { http.getVideoList(ep).sortVideos() }.toHosterList()
        } else {
            source.getVideoList(ep).toHosterList()
        }
        supervisorScope {
            list.map { h ->
                async {
                    val name = serverName(source, h, list.size)
                    if (h.lazy) {
                        Server(h, name, lazy = true)
                    } else {
                        // a server that doesn't answer shouldn't hold up the others
                        withTimeoutOrNull(45_000) { load(source, h, name) } ?: Server(h, name, false, error = "Timed out")
                    }
                }
            }.awaitAll()
        }
    }

    suspend fun load(source: AnimeSource, h: Hoster, name: String): Server = withContext(Dispatchers.IO) {
        try {
            val http = source as? AnimeHttpSource
            val raw = h.videoList ?: source.getVideoList(h)
            val withUrls = if (http == null) {
                raw
            } else {
                raw.map { v ->
                    @Suppress("DEPRECATION")
                    if (v.videoUrl != "null" && v.videoUrl.isNotEmpty()) v else v.copy(videoUrl = http.getVideoUrl(v))
                }
            }
            val sorted = if (http != null) with(http) { withUrls.sortVideos() } else withUrls
            Server(h, name, h.lazy, videos = sorted)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Server(h, name, h.lazy, error = e.message ?: e::class.java.simpleName)
        }
    }

    /** Some videos are only worked out when played. */
    suspend fun resolve(source: AnimeSource, video: Video): Video = withContext(Dispatchers.IO) {
        val http = source as? AnimeHttpSource
        if (http != null && !video.initialized) http.resolveVideo(video) ?: throw IllegalStateException("This video could not be loaded") else video
    }

    fun label(v: Video): String = v.videoTitle.ifBlank { v.resolution?.let { "${it}p" } ?: "Video" }
}
