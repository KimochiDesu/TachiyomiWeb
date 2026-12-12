package tachiyomiweb.runner

import androidx.preference.Preference
import androidx.preference.PreferenceScreen
import com.sun.net.httpserver.HttpExchange
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.ConfigurableAnimeSource
import eu.kanade.tachiyomi.animesource.model.AnimeFilter
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.Hoster
import eu.kanade.tachiyomi.animesource.model.Hoster.Companion.toHosterList
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.animesource.online.ParsedAnimeHttpSource
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.network.NetworkHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.net.InetAddress
import java.util.Base64
import java.util.UUID

// ---------- data the web app sees ----------

@Serializable
data class AnimeDto(
    val url: String,
    val title: String,
    val artist: String? = null,
    val author: String? = null,
    val description: String? = null,
    val genre: List<String> = emptyList(),
    val status: Int = 0,
    val thumbnailUrl: String? = null,
    val backgroundUrl: String? = null,
    /** "episodes", or "seasons" when the entry is a group of other entries (its seasons) */
    val fetchType: String = "episodes",
    val seasonNumber: Double = -1.0,
    val initialized: Boolean = false,
    val memo: JsonObject? = null,
)

@Serializable
data class EpisodeDto(
    val url: String,
    val name: String,
    val dateUpload: Long = 0,
    val episodeNumber: Float = -1f,
    val scanlator: String? = null,
    val fillermark: Boolean = false,
    val summary: String? = null,
    val previewUrl: String? = null,
    val memo: JsonObject? = null,
)

@Serializable
data class AnimesPageDto(
    val animes: List<AnimeDto>,
    val hasNextPage: Boolean,
)

@Serializable
data class VideoDto(
    /** pass to /play to get the stream */
    val token: String,
    val title: String,
    val resolution: Int? = null,
    val bitrate: Int? = null,
    val preferred: Boolean = false,
    val subtitles: Int = 0,
    val audioTracks: Int = 0,
)

@Serializable
data class HosterDto(
    val name: String,
    /** lazy hosters list their videos only when asked (/hoster with this token) */
    val token: String,
    val lazy: Boolean = false,
    val videos: List<VideoDto>? = null,
    val error: String? = null,
)

@Serializable
data class TrackDto(
    val url: String,
    val lang: String,
)

@Serializable
data class TimeStampDto(
    val start: Double,
    val end: Double,
    val name: String,
    val type: String,
)

@Serializable
data class PlayDto(
    /** relative to this source's /anime/<id>/ path */
    val url: String,
    /** "hls", "dash" or "file" */
    val type: String,
    val title: String,
    val subtitles: List<TrackDto>,
    val audioTracks: List<TrackDto>,
    val timestamps: List<TimeStampDto>,
)

fun SAnime.toDto() =
    AnimeDto(
        url = url,
        title = runCatching { title }.getOrDefault(""),
        artist = artist,
        author = author,
        description = description,
        genre = genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty(),
        status = status,
        thumbnailUrl = thumbnail_url,
        backgroundUrl = runCatching { background_url }.getOrNull(),
        fetchType = if (runCatching { fetch_type }.getOrNull() == FetchType.Seasons) "seasons" else "episodes",
        seasonNumber = runCatching { season_number }.getOrDefault(-1.0),
        initialized = initialized,
        memo = runCatching { memo }.getOrNull()?.takeIf { it.isNotEmpty() },
    )

fun AnimeDto.toSAnime(): SAnime =
    SAnime.create().also {
        it.url = url
        it.title = title
        it.artist = artist
        it.author = author
        it.description = description
        it.genre = genre.joinToString(", ").ifEmpty { null }
        it.status = status
        it.thumbnail_url = thumbnailUrl
        it.background_url = backgroundUrl
        it.fetch_type = if (fetchType == "seasons") FetchType.Seasons else FetchType.Episodes
        it.season_number = seasonNumber
        it.initialized = initialized
        memo?.let { m -> it.memo = m }
    }

fun SEpisode.toDto() =
    EpisodeDto(
        url = url,
        name = name,
        dateUpload = date_upload,
        episodeNumber = episode_number,
        scanlator = scanlator,
        fillermark = runCatching { fillermark }.getOrDefault(false),
        summary = runCatching { summary }.getOrNull(),
        previewUrl = runCatching { preview_url }.getOrNull(),
        memo = runCatching { memo }.getOrNull()?.takeIf { it.isNotEmpty() },
    )

fun EpisodeDto.toSEpisode(): SEpisode =
    SEpisode.create().also {
        it.url = url
        it.name = name
        it.date_upload = dateUpload
        it.episode_number = episodeNumber
        it.scanlator = scanlator
        it.fillermark = fillermark
        it.summary = summary
        it.preview_url = previewUrl
        memo?.let { m -> it.memo = m }
    }

/** Serves Aniyomi anime sources: browsing, episodes, their videos, and a proxy that plays them in a browser. */
object AnimeRoutes {
    private val plainClient by lazy { Injekt.get<NetworkHelper>().client }

    private class Entry(
        val sourceId: Long,
        @Volatile var video: Video,
        @Volatile var resolved: Boolean = false,
    )

    private class LazyHoster(
        val sourceId: Long,
        val hoster: Hoster,
    )

    private fun <V> lru(max: Int) =
        java.util.Collections.synchronizedMap(
            object : LinkedHashMap<String, V>(256, 0.75f, true) {
                override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>?) = size > max
            },
        )

    /** token -> video; a player keeps using the same token for every segment, so recent ones stay */
    private val videos = lru<Entry>(5_000)
    private val hosters = lru<LazyHoster>(2_000)
    private val memos = lru<JsonObject>(50_000)

    private fun remember(
        sourceId: Long,
        kind: String,
        url: String,
        memo: JsonObject?,
    ) {
        if (!memo.isNullOrEmpty()) memos["$sourceId|$kind|$url"] = memo
    }

    fun sourceList(): JsonArray = JsonArray(Extensions.animeSources.values.map { (s, pkg) -> sourceJson(s, pkg) })

    fun sourceJson(
        s: AnimeCatalogueSource,
        pkg: String,
    ): JsonObject =
        obj(
            "id" to JsonPrimitive(s.id.toString()),
            "name" to JsonPrimitive(s.name),
            "lang" to JsonPrimitive(s.lang),
            "supportsLatest" to JsonPrimitive(s.supportsLatest),
            "configurable" to JsonPrimitive(s is ConfigurableAnimeSource),
            "baseUrl" to ((s as? AnimeHttpSource)?.let { runCatching { JsonPrimitive(it.baseUrl) }.getOrNull() } ?: JsonNull),
            "pkg" to JsonPrimitive(pkg),
            "kind" to JsonPrimitive("anime"),
        )

    fun route(
        ex: HttpExchange,
        id: Long,
        action: String,
        method: String,
        query: Map<String, String>,
    ) {
        if (action == "cover") return sendCover(ex, Extensions.animeSources[id]?.first, query)
        val (source, pkg) = Extensions.animeSources[id] ?: throw NoSuchElementException("Anime source $id is not installed")
        when (action) {
            "popular", "latest", "search" -> {
                val b = if (method == "POST") body(ex) else JsonObject(emptyMap())
                val page = b["page"]?.jsonPrimitive?.intOrNull ?: query["page"]?.toIntOrNull() ?: 1
                val r =
                    runBlocking(Dispatchers.IO) {
                        when (action) {
                            "popular" -> source.getPopularAnime(page)
                            "latest" -> source.getLatestUpdates(page)
                            else -> {
                                val filters = source.getFilterList()
                                (b["filters"] as? JsonArray)?.let { filters.applyChanges(it) }
                                source.getSearchAnime(page, (b["query"] as? JsonPrimitive)?.content.orEmpty(), filters)
                            }
                        }
                    }
                r.animes.forEach { remember(id, "a", it.url, runCatching { it.memo }.getOrNull()) }
                send(ex, 200, json.encodeToJsonElement(AnimesPageDto.serializer(), AnimesPageDto(r.animes.map { it.toDto() }, r.hasNextPage)))
            }
            "filters" -> send(ex, 200, JsonArray(source.getFilterList().map { it.toJson() }))
            "anime" -> animeDetails(ex, id, source)
            "videos" -> {
                val given = json.decodeFromJsonElement(EpisodeDto.serializer(), body(ex)["episode"]!!)
                val ep = (if (given.memo == null) given.copy(memo = memos["$id|e|${given.url}"]) else given).toSEpisode()
                send(ex, 200, JsonArray(videoList(id, source, ep).map { json.encodeToJsonElement(HosterDto.serializer(), it) }))
            }
            "hoster" -> {
                val token = body(ex)["token"]!!.jsonPrimitive.content
                val h = hosters[token]?.takeIf { it.sourceId == id } ?: throw NoSuchElementException("That server list has expired: open the episode again")
                val dto = runBlocking(Dispatchers.IO) { loadHoster(id, source, h.hoster, token) }
                send(ex, 200, json.encodeToJsonElement(HosterDto.serializer(), dto))
            }
            "play" -> {
                val token = body(ex)["token"]!!.jsonPrimitive.content
                val entry = videos[token]?.takeIf { it.sourceId == id } ?: throw NoSuchElementException("That video has expired: open the episode again")
                if (!entry.resolved) {
                    val http = source as? AnimeHttpSource
                    if (http != null && !entry.video.initialized) {
                        entry.video = runBlocking(Dispatchers.IO) { http.resolveVideo(entry.video) } ?: throw IllegalStateException("This video could not be loaded")
                    }
                    entry.resolved = true
                }
                val v = entry.video
                val url = v.videoUrl
                if (url.isBlank() || url == "null") throw IllegalStateException("This video has no address")
                val type =
                    when {
                        Regex("\\.m3u8($|\\?)", RegexOption.IGNORE_CASE).containsMatchIn(url) -> "hls"
                        Regex("\\.mpd($|\\?)", RegexOption.IGNORE_CASE).containsMatchIn(url) -> "dash"
                        else -> "file"
                    }
                val play =
                    PlayDto(
                        url = "stream?t=$token",
                        type = type,
                        title = v.videoTitle,
                        subtitles = v.subtitleTracks.mapIndexed { i, t -> TrackDto("subtitle?t=$token&i=$i", t.lang) },
                        audioTracks = v.audioTracks.mapIndexed { i, t -> TrackDto("stream?t=$token&u=${b64(t.url)}", t.lang) },
                        timestamps = v.timestamps.map { TimeStampDto(it.start, it.end, it.name, it.type.name) },
                    )
                send(ex, 200, json.encodeToJsonElement(PlayDto.serializer(), play))
            }
            "stream" -> stream(ex, id, source, query)
            "subtitle" -> subtitle(ex, id, source, query)
            "preferences" -> preferences(ex, source, pkg, id, method)
            else -> send(ex, 404, obj("error" to JsonPrimitive("Unknown action $action")))
        }
    }

    private fun animeDetails(
        ex: HttpExchange,
        id: Long,
        source: AnimeCatalogueSource,
    ) {
        val b = body(ex)
        val given = json.decodeFromJsonElement(AnimeDto.serializer(), b["anime"]!!)
        val dto = if (given.memo == null) given.copy(memo = memos["$id|a|${given.url}"]) else given
        val details = b["details"]?.jsonPrimitive?.booleanOrNull ?: true
        val children = b["episodes"]?.jsonPrimitive?.booleanOrNull ?: true
        val sAnime = dto.toSAnime()
        val (anime, episodes, seasons) =
            runBlocking(Dispatchers.IO) {
                // an entry can turn out to be a group of seasons only once its details are known
                val withDetails = if (details) source.getAnimeEpisodeUpdate(sAnime, emptyList(), true, false).anime else sAnime
                fixIdentity(withDetails, dto)
                if (!children) return@runBlocking Triple(withDetails, emptyList<SEpisode>(), emptyList<SAnime>())
                if (runCatching { withDetails.fetch_type }.getOrNull() == FetchType.Seasons) {
                    Triple(withDetails, emptyList(), source.getAnimeSeasonUpdate(withDetails, emptyList(), false, true).seasons)
                } else {
                    Triple(withDetails, source.getAnimeEpisodeUpdate(withDetails, emptyList(), false, true).episodes, emptyList())
                }
            }
        remember(id, "a", anime.url, runCatching { anime.memo }.getOrNull())
        episodes.forEach { remember(id, "e", it.url, runCatching { it.memo }.getOrNull()) }
        seasons.forEach { remember(id, "a", it.url, runCatching { it.memo }.getOrNull()) }
        val web = (source as? AnimeHttpSource)?.let { runCatching { it.getAnimeUrl(anime) }.getOrNull() }
        send(
            ex,
            200,
            obj(
                "anime" to json.encodeToJsonElement(AnimeDto.serializer(), anime.toDto().copy(initialized = true)),
                "episodes" to JsonArray(episodes.map { json.encodeToJsonElement(EpisodeDto.serializer(), it.toDto()) }),
                "seasons" to JsonArray(seasons.map { json.encodeToJsonElement(AnimeDto.serializer(), it.toDto()) }),
                "webUrl" to (web?.let { JsonPrimitive(it) } ?: JsonNull),
            ),
        )
    }

    private fun fixIdentity(
        a: SAnime,
        given: AnimeDto,
    ) {
        if (runCatching { a.url }.getOrNull().isNullOrEmpty()) a.url = given.url
        if (runCatching { a.title }.getOrNull().isNullOrEmpty()) a.title = given.title
    }

    // ---------- videos ----------

    /** Whether the extension uses the hoster API (extensions-lib 16+) rather than one flat video list. */
    private fun hasHosters(source: AnimeHttpSource): Boolean {
        var c: Class<*>? = source.javaClass
        while (c != null && c != ParsedAnimeHttpSource::class.java && c != AnimeHttpSource::class.java && c != Any::class.java) {
            if (c.declaredMethods.any { it.name in setOf("getHosterList", "hosterListRequest", "hosterListParse") }) return true
            c = c.superclass
        }
        return false
    }

    private fun videoList(
        id: Long,
        source: AnimeCatalogueSource,
        ep: SEpisode,
    ): List<HosterDto> =
        runBlocking(Dispatchers.IO) {
            val http = source as? AnimeHttpSource
            val list: List<Hoster> =
                if (http != null && hasHosters(http)) {
                    with(http) { http.getHosterList(ep).sortHosters() }
                } else if (http != null) {
                    with(http) { http.getVideoList(ep).sortVideos() }.toHosterList()
                } else {
                    @Suppress("DEPRECATION")
                    source.getVideoList(ep).toHosterList()
                }
            supervisorScope {
                list
                    .map { h ->
                        val token = UUID.randomUUID().toString()
                        hosters[token] = LazyHoster(id, h)
                        async {
                            if (h.lazy) {
                                HosterDto(name = h.hosterName, token = token, lazy = true)
                            } else {
                                // a hoster that doesn't answer shouldn't hold up the others
                                withTimeoutOrNull(45_000) { loadHoster(id, source, h, token) }
                                    ?: HosterDto(name = h.hosterName, token = token, error = "Timed out")
                            }
                        }
                    }.awaitAll()
            }
        }

    private suspend fun loadHoster(
        id: Long,
        source: AnimeSource,
        h: Hoster,
        token: String,
    ): HosterDto =
        try {
            val http = source as? AnimeHttpSource
            val raw = h.videoList ?: source.getVideoList(h)
            val withUrls =
                if (http == null) {
                    raw
                } else {
                    raw.map { v ->
                        @Suppress("DEPRECATION")
                        if (v.videoUrl != "null") v else v.copy(videoUrl = http.getVideoUrl(v))
                    }
                }
            val sorted = if (http != null) with(http) { withUrls.sortVideos() } else withUrls
            HosterDto(
                name = h.hosterName,
                token = token,
                lazy = h.lazy,
                videos =
                    sorted.map { v ->
                        val t = UUID.randomUUID().toString()
                        videos[t] = Entry(id, v)
                        VideoDto(t, v.videoTitle, v.resolution, v.bitrate, v.preferred, v.subtitleTracks.size, v.audioTracks.size)
                    },
            )
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            HosterDto(name = h.hosterName, token = token, lazy = h.lazy, error = e.message ?: e::class.java.simpleName)
        }

    private fun b64(s: String) = Base64.getUrlEncoder().withoutPadding().encodeToString(s.toByteArray())

    private fun unb64(s: String) = String(Base64.getUrlDecoder().decode(s))

    /** The proxy fetches only public web addresses: never this machine or its local network. */
    private fun checkPublic(url: String) {
        val u = url.toHttpUrlOrNull() ?: throw IllegalArgumentException("Bad video address")
        val addrs = runCatching { InetAddress.getAllByName(u.host).toList() }.getOrElse { throw IllegalArgumentException("Unknown host ${u.host}") }
        val local =
            addrs.any {
                it.isLoopbackAddress || it.isSiteLocalAddress || it.isLinkLocalAddress || it.isAnyLocalAddress ||
                    it.isMulticastAddress || (it is java.net.Inet6Address && (it.address[0].toInt() and 0xfe) == 0xfc)
            }
        if (local) throw IllegalArgumentException("Video addresses on a local network are not fetched")
    }

    private fun clientAndHeaders(
        source: AnimeSource,
        video: Video,
    ): Pair<OkHttpClient, Headers> {
        val http = source as? AnimeHttpSource
        val client = http?.client ?: plainClient
        val headers = video.headers ?: http?.headers ?: Headers.headersOf()
        return client to headers
    }

    private fun stream(
        ex: HttpExchange,
        id: Long,
        source: AnimeSource,
        query: Map<String, String>,
    ) {
        val token = query["t"] ?: throw IllegalArgumentException("Missing video")
        val entry = videos[token]?.takeIf { it.sourceId == id } ?: return sendText(ex, 410, "text/plain", "This video has expired: open the episode again")
        val url = query["u"]?.let { unb64(it) } ?: entry.video.videoUrl
        if (url.startsWith("magnet:") || url.endsWith(".torrent")) {
            return sendText(ex, 415, "text/plain", "This is a torrent: Tachiyomi Web can't play torrents in the browser")
        }
        checkPublic(url)
        val (client, headers) = clientAndHeaders(source, entry.video)
        val req =
            Request
                .Builder()
                .url(url)
                .headers(headers)
                .apply { ex.requestHeaders.getFirst("Range")?.let { header("Range", it) } }
                .build()
        // players read for a long time; the source's own read timeout is meant for pages
        val long = client.newBuilder().readTimeout(java.time.Duration.ofMinutes(2)).build()
        long.newCall(req).execute().use { res ->
            val type = res.header("Content-Type").orEmpty()
            val playlist =
                type.contains("mpegurl", ignoreCase = true) ||
                    res.request.url.encodedPath.endsWith(".m3u8", ignoreCase = true) ||
                    (res.isSuccessful && res.code == 200 && !type.startsWith("video/") && runCatching { res.peekBody(16).string().trimStart().startsWith("#EXTM3U") }.getOrDefault(false))
            if (playlist && res.isSuccessful) {
                val text = res.body.string()
                return sendText(ex, 200, "application/vnd.apple.mpegurl", rewritePlaylist(text, res.request.url.toString(), token))
            }
            if (!res.isSuccessful && res.code != 416) {
                return sendText(ex, 502, "text/plain", "The video host answered HTTP ${res.code}")
            }
            // some hosts disguise HLS segments as images (a real picture header, then the video): browsers'
            // players can't skip it as mpv does, so it's cut off here
            if (query["u"] != null && res.code == 200 && ex.requestHeaders.getFirst("Range") == null) {
                val head = runCatching { res.peekBody(4).bytes() }.getOrDefault(ByteArray(0))
                val image =
                    head.size == 4 &&
                        ((head[0] == 0x89.toByte() && head[1] == 'P'.code.toByte()) || (head[0] == 0xFF.toByte() && head[1] == 0xD8.toByte()) || (head[0] == 'G'.code.toByte() && head[1] == 'I'.code.toByte()))
                if (image) {
                    val all = res.body.bytes()
                    val start = tsStart(all)
                    if (start > 0) {
                        ex.responseHeaders.set("Content-Type", "video/mp2t")
                        ex.sendResponseHeaders(200, (all.size - start).toLong())
                        runCatching { ex.responseBody.use { it.write(all, start, all.size - start) } }
                        return
                    }
                    ex.responseHeaders.set("Content-Type", res.header("Content-Type") ?: "application/octet-stream")
                    ex.sendResponseHeaders(200, all.size.toLong())
                    runCatching { ex.responseBody.use { it.write(all) } }
                    return
                }
            }
            for (h in listOf("Content-Type", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag")) {
                res.header(h)?.let { ex.responseHeaders.set(h, it) }
            }
            if (res.header("Content-Type") == null) ex.responseHeaders.set("Content-Type", "application/octet-stream")
            val len = res.body.contentLength()
            ex.sendResponseHeaders(res.code, if (len > 0) len else 0)
            runCatching { ex.responseBody.use { out -> res.body.byteStream().use { it.copyTo(out, 256 * 1024) } } }
        }
    }

    /** Where MPEG-TS packets start (0x47 every 188 bytes), or -1. */
    private fun tsStart(b: ByteArray): Int {
        val max = minOf(b.size - 188 * 3, 1 shl 20)
        for (i in 0 until max) {
            if (b[i] == 0x47.toByte() && b[i + 188] == 0x47.toByte() && b[i + 376] == 0x47.toByte() && b[i + 564] == 0x47.toByte()) return i
        }
        return -1
    }

    /** Every address in an HLS playlist (segments, keys, other playlists) goes through this proxy too. */
    private fun rewritePlaylist(
        text: String,
        base: String,
        token: String,
    ): String {
        val baseUrl = base.toHttpUrl()
        fun proxied(ref: String): String {
            val abs = baseUrl.resolve(ref.trim())?.toString() ?: return ref
            return "stream?t=$token&u=${b64(abs)}"
        }
        val uriAttr = Regex("URI=\"([^\"]+)\"")
        return text.lineSequence().joinToString("\n") { line ->
            val l = line.trim()
            when {
                l.isEmpty() -> line
                l.startsWith("#") -> uriAttr.replace(line) { m -> "URI=\"${proxied(m.groupValues[1])}\"" }
                else -> proxied(l)
            }
        }
    }

    private fun subtitle(
        ex: HttpExchange,
        id: Long,
        source: AnimeSource,
        query: Map<String, String>,
    ) {
        val token = query["t"] ?: throw IllegalArgumentException("Missing video")
        val entry = videos[token]?.takeIf { it.sourceId == id } ?: return sendText(ex, 410, "text/plain", "Expired")
        val track = entry.video.subtitleTracks.getOrNull(query["i"]?.toIntOrNull() ?: -1) ?: throw NoSuchElementException("No such subtitle")
        val text =
            if (track.url.startsWith("data:")) {
                val comma = track.url.indexOf(',')
                val meta = track.url.substring(5, comma.coerceAtLeast(5))
                val data = track.url.substring(comma + 1)
                if (meta.endsWith(";base64")) String(Base64.getDecoder().decode(data)) else java.net.URLDecoder.decode(data, Charsets.UTF_8)
            } else {
                checkPublic(track.url)
                val (client, headers) = clientAndHeaders(source, entry.video)
                client.newCall(GET(track.url, headers)).execute().use { res ->
                    if (!res.isSuccessful) return sendText(ex, 502, "text/plain", "Subtitle request failed: HTTP ${res.code}")
                    res.body.string()
                }
            }
        sendText(ex, 200, "text/vtt; charset=utf-8", Subtitles.toVtt(text))
    }

    private fun sendText(
        ex: HttpExchange,
        status: Int,
        type: String,
        text: String,
    ) {
        val bytes = text.toByteArray()
        ex.responseHeaders.set("Content-Type", type)
        ex.sendResponseHeaders(status, bytes.size.toLong())
        ex.responseBody.use { it.write(bytes) }
    }

    // ---------- covers ----------

    private fun sendCover(
        ex: HttpExchange,
        source: AnimeCatalogueSource?,
        query: Map<String, String>,
    ) {
        val raw = query["url"] ?: throw IllegalArgumentException("Missing url")
        val http = source as? AnimeHttpSource
        val url =
            when {
                raw.startsWith("http://") || raw.startsWith("https://") -> raw
                raw.startsWith("//") -> "https:$raw"
                raw.startsWith("/") && http != null -> http.baseUrl.trimEnd('/') + raw
                else -> throw IllegalArgumentException("Bad cover url")
            }
        val headers =
            http?.headers ?: Headers.headersOf(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
                "Referer",
                url.toHttpUrl().let { "${it.scheme}://${it.host}/" },
            )
        (http?.client ?: plainClient).newCall(GET(url, headers)).execute().use { res ->
            if (!res.isSuccessful) return sendText(ex, 502, "text/plain", "Cover request failed: HTTP ${res.code}")
            val original = res.body.bytes()
            val small = if (query["full"] == "1") null else Thumbnails.shrink(original)
            if (small != null) sendBytes(ex, "image/jpeg", small) else sendBytes(ex, res.header("Content-Type") ?: "application/octet-stream", original)
        }
    }

    // ---------- settings ----------

    private fun preferences(
        ex: HttpExchange,
        source: AnimeCatalogueSource,
        pkg: String,
        id: Long,
        method: String,
    ) {
        val cs = source as? ConfigurableAnimeSource ?: return send(ex, 200, JsonArray(emptyList()))
        if (method == "POST") {
            val b = body(ex)
            val prefs = buildScreen(cs)
            val pref = prefs.getOrNull(b["position"]!!.jsonPrimitive.int) ?: throw IllegalArgumentException("No such setting")
            val value = jsonToPrefValue(pref, b["value"]!!)
            if (pref.callChangeListener(value)) pref.saveNewValue(value)
            Extensions.reloadSources(pkg)
            val fresh = Extensions.animeSources[id]?.first as? ConfigurableAnimeSource ?: cs
            return send(ex, 200, JsonArray(buildScreen(fresh).map { it.toJson() }))
        }
        send(ex, 200, JsonArray(buildScreen(cs).map { it.toJson() }))
    }

    private fun buildScreen(source: ConfigurableAnimeSource): List<Preference> {
        val screen = PreferenceScreen(app)
        screen.sharedPreferences = source.getSourcePreferences()
        source.setupPreferenceScreen(screen)
        return screen.preferences
    }

    // ---------- filters (the same shape as the manga ones) ----------

    private fun str(s: String?) = if (s == null) JsonNull else JsonPrimitive(s)

    private fun AnimeFilter<*>.toJson(): JsonObject {
        val m = mutableMapOf<String, JsonElement>("name" to JsonPrimitive(name))
        when (this) {
            is AnimeFilter.Header -> m["type"] = JsonPrimitive("header")
            is AnimeFilter.Separator -> m["type"] = JsonPrimitive("separator")
            is AnimeFilter.Select<*> -> {
                m["type"] = JsonPrimitive("select")
                m["values"] = JsonArray(values.map { JsonPrimitive(it.toString()) })
                m["state"] = JsonPrimitive(state)
            }
            is AnimeFilter.Text -> {
                m["type"] = JsonPrimitive("text")
                m["state"] = JsonPrimitive(state)
            }
            is AnimeFilter.CheckBox -> {
                m["type"] = JsonPrimitive("checkbox")
                m["state"] = JsonPrimitive(state)
            }
            is AnimeFilter.TriState -> {
                m["type"] = JsonPrimitive("tristate")
                m["state"] = JsonPrimitive(state)
            }
            is AnimeFilter.Sort -> {
                m["type"] = JsonPrimitive("sort")
                m["values"] = JsonArray(values.map { JsonPrimitive(it) })
                m["state"] = state?.let { JsonObject(mapOf("index" to JsonPrimitive(it.index), "ascending" to JsonPrimitive(it.ascending))) } ?: JsonNull
            }
            is AnimeFilter.Group<*> -> {
                m["type"] = JsonPrimitive("group")
                m["filters"] = JsonArray(state.filterIsInstance<AnimeFilter<*>>().map { it.toJson() })
            }
        }
        return JsonObject(m)
    }

    private fun AnimeFilterList.applyChanges(changes: JsonArray) {
        for (c in changes) {
            val o = c.jsonObject
            val pos = o["position"]?.jsonPrimitive?.int ?: continue
            val filter = getOrNull(pos) ?: continue
            applyValue(filter, o["value"] ?: JsonNull, o["group"] as? JsonArray)
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun applyValue(
        filter: AnimeFilter<*>,
        value: JsonElement,
        group: JsonArray?,
    ) {
        when (filter) {
            is AnimeFilter.Select<*> -> (filter as AnimeFilter<Int>).state = value.jsonPrimitive.int
            is AnimeFilter.Text -> filter.state = value.jsonPrimitive.content
            is AnimeFilter.CheckBox -> filter.state = value.jsonPrimitive.booleanOrNull ?: false
            is AnimeFilter.TriState -> filter.state = value.jsonPrimitive.int
            is AnimeFilter.Sort ->
                filter.state =
                    if (value is JsonObject) {
                        AnimeFilter.Sort.Selection(value["index"]!!.jsonPrimitive.int, value["ascending"]!!.jsonPrimitive.boolean)
                    } else {
                        null
                    }
            is AnimeFilter.Group<*> -> {
                val kids = filter.state.filterIsInstance<AnimeFilter<*>>()
                for (g in group ?: JsonArray(emptyList())) {
                    val go = g.jsonObject
                    val kid = kids.getOrNull(go["position"]?.jsonPrimitive?.int ?: -1) ?: continue
                    applyValue(kid, go["value"] ?: JsonNull, null)
                }
            }
            else -> {}
        }
    }
}
