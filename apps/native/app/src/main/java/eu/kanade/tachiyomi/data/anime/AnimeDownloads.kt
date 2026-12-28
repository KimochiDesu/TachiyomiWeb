package eu.kanade.tachiyomi.data.anime

import android.app.Application
import android.app.Notification
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.offline.DefaultDownloadIndex
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadHelper
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadNotificationHelper
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Scheduler
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import eu.kanade.tachiyomi.R
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.ui.anime.player.FakeImageHeaderInterceptor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import tachiyomiweb.subtitles.Subtitles
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Tachiyomi Web: episodes downloaded to watch offline, as Aniyomi does. Media3's download manager fetches the
 * video (MP4, or the chosen quality of an HLS/DASH stream) into a cache on the phone; subtitles are saved as
 * files next to it. Downloads run one at a time, each with its extension's headers and client.
 */
@UnstableApi
object AnimeDownloads {

    sealed interface State {
        data object Preparing : State
        data object Queued : State
        data class Downloading(val percent: Float) : State
        data object Done : State
        data class Failed(val message: String) : State
        /** paused from the queue screen */
        data object Paused : State
    }

    /** A download as the queue screen lists it. */
    data class Item(val episodeId: String, val animeId: String, val title: String, val state: State, val bytes: Long)

    /** Keeps a download waiting its turn (only one runs at a time, with its own extension's headers). */
    private const val WAITING = 1
    private const val PAUSED = 2

    /** the queue's order, set from the queue screen (otherwise the order they were added) */
    private val orderPrefs by lazy { context.getSharedPreferences("anime_download_order", Context.MODE_PRIVATE) }
    private fun orderOf(d: Download): Long = orderPrefs.getLong(d.request.id, d.startTimeMs)

    private val _items = MutableStateFlow<List<Item>>(emptyList())
    val items: StateFlow<List<Item>> = _items

    private val context: Application get() = Injekt.get()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = Handler(Looper.getMainLooper())
    private val root by lazy { File(context.getExternalFilesDir(null) ?: context.filesDir, "anime-downloads") }
    private val databaseProvider by lazy { StandaloneDatabaseProvider(context) }
    val cache: SimpleCache by lazy { SimpleCache(File(root, "media"), NoOpCacheEvictor(), databaseProvider) }

    private val _states = MutableStateFlow<Map<String, State>>(emptyMap())
    val states: StateFlow<Map<String, State>> = _states
    private val preparing = mutableMapOf<String, State>()
    private val prepareLock = Mutex()

    /** The extension client and headers of the download that's running. */
    @Volatile
    private var active: Pair<OkHttpClient, Map<String, String>>? = null

    private val upstream = DataSource.Factory {
        val a = active
        OkHttpDataSource.Factory(FakeImageHeaderInterceptor.wrap(a?.first ?: Injekt.get<NetworkHelper>().client))
            .setDefaultRequestProperties(a?.second.orEmpty())
            .createDataSource()
    }

    val manager: DownloadManager by lazy {
        // a download that was running when the app closed carries on at once: give it its headers first
        runCatching {
            DefaultDownloadIndex(databaseProvider).getDownloads(Download.STATE_DOWNLOADING, Download.STATE_QUEUED, Download.STATE_RESTARTING).use { c ->
                while (c.moveToNext()) {
                    if (c.download.stopReason == Download.STOP_REASON_NONE) {
                        activate(c.download)
                        break
                    }
                }
            }
        }
        DownloadManager(context, databaseProvider, cache, upstream, Executors.newFixedThreadPool(3)).apply {
            maxParallelDownloads = 1
            addListener(
                object : DownloadManager.Listener {
                    override fun onInitialized(downloadManager: DownloadManager) {
                        refresh()
                        next()
                    }

                    override fun onDownloadChanged(downloadManager: DownloadManager, download: Download, finalException: Exception?) {
                        refresh()
                        if (download.state == Download.STATE_FAILED) {
                            toast("Couldn't download ${title(download)}: ${finalException?.message ?: "error"}")
                        }
                        if (download.state != Download.STATE_DOWNLOADING && download.state != Download.STATE_QUEUED) next()
                        if (download.state == Download.STATE_DOWNLOADING) tick()
                    }

                    override fun onDownloadRemoved(downloadManager: DownloadManager, download: Download) {
                        refresh()
                        next()
                    }
                },
            )
        }
    }

    /** Starts the manager (and so the downloads waiting from last time). */
    fun start() {
        main.post {
            manager
            refresh()
        }
    }

    private fun data(d: Download): JSONObject = runCatching { JSONObject(String(d.request.data)) }.getOrDefault(JSONObject())

    private fun title(d: Download) = data(d).optString("title").ifBlank { "this episode" }

    private fun activate(d: Download) {
        val o = data(d)
        val source = AnimeSources.get(o.optLong("source")) as? AnimeHttpSource
        val headers = o.optJSONObject("headers")?.let { h -> h.keys().asSequence().associateWith { h.getString(it) } }.orEmpty()
        active = (source?.client ?: Injekt.get<NetworkHelper>().client) to headers
    }

    /** Lets the next waiting download run once nothing is downloading. */
    private fun next() {
        val all = manager.currentDownloads
        if (all.any { it.state == Download.STATE_DOWNLOADING || (it.state == Download.STATE_QUEUED && it.stopReason == Download.STOP_REASON_NONE) }) return
        val waiting = all.filter { it.state == Download.STATE_STOPPED && it.stopReason == WAITING }.minByOrNull(::orderOf) ?: return
        activate(waiting)
        setStop(waiting.request.id, Download.STOP_REASON_NONE)
    }

    private var ticking = false

    /** Progress, every second while something downloads. */
    private fun tick() {
        if (ticking) return
        ticking = true
        main.post(
            object : Runnable {
                override fun run() {
                    refresh()
                    if (manager.currentDownloads.any { it.state == Download.STATE_DOWNLOADING }) {
                        main.postDelayed(this, 1000)
                    } else {
                        ticking = false
                    }
                }
            },
        )
    }

    private fun refresh() {
        val out = mutableMapOf<String, State>()
        val all = mutableMapOf<String, Download>()
        runCatching {
            manager.downloadIndex.getDownloads().use { c ->
                while (c.moveToNext()) {
                    val d = c.download
                    all[d.request.id] = d
                }
            }
        }
        for (d in manager.currentDownloads) all[d.request.id] = d
        all.values.forEach { out[it.request.id] = stateOf(it) }
        val list = all.values.sortedBy(::orderOf).map { d ->
            val o = data(d)
            Item(d.request.id, o.optString("anime"), title(d), out[d.request.id]!!, d.bytesDownloaded)
        }
        synchronized(preparing) { out.putAll(preparing) }
        _states.value = out
        _items.value = list
    }

    private fun stateOf(d: Download): State = when (d.state) {
        Download.STATE_COMPLETED -> State.Done
        Download.STATE_FAILED -> State.Failed("Download failed")
        Download.STATE_DOWNLOADING -> State.Downloading(d.percentDownloaded.coerceAtLeast(0f))
        Download.STATE_STOPPED -> if (d.stopReason == PAUSED) State.Paused else State.Queued
        else -> State.Queued
    }

    // The download service can't be started from the background (a background check's auto-download): then the
    // manager is told directly, and the service takes over the next time the app opens.
    private fun setStop(id: String, reason: Int) {
        runCatching { DownloadService.sendSetStopReason(context, AnimeDownloadService::class.java, id, reason, false) }
            .onFailure { main.post { manager.setStopReason(id, reason) } }
    }

    private fun add(request: androidx.media3.exoplayer.offline.DownloadRequest) {
        runCatching { DownloadService.sendAddDownload(context, AnimeDownloadService::class.java, request, WAITING, false) }
            .onFailure { main.post { manager.addDownload(request, WAITING) } }
    }

    private fun remove(id: String) {
        runCatching { DownloadService.sendRemoveDownload(context, AnimeDownloadService::class.java, id, false) }
            .onFailure { main.post { manager.removeDownload(id) } }
    }

    /** Pauses a download (it keeps what it has), or lets it wait its turn again. */
    fun pause(episodeId: String) = setStop(episodeId, PAUSED)

    fun resume(episodeId: String) {
        setStop(episodeId, WAITING)
        main.postDelayed({ next() }, 300)
    }

    fun pauseAll() = manager.currentDownloads.filter { it.state != Download.STATE_COMPLETED }.forEach { pause(it.request.id) }

    fun resumeAll() = manager.currentDownloads.filter { it.state == Download.STATE_STOPPED && it.stopReason == PAUSED }.forEach { resume(it.request.id) }

    /** Moves a waiting download up or down the queue. */
    fun move(episodeId: String, by: Int) {
        val queue = _items.value.filter { it.state !is State.Done }.map { it.episodeId }.toMutableList()
        val i = queue.indexOf(episodeId)
        val j = i + by
        if (i < 0 || j !in queue.indices) return
        queue.add(j, queue.removeAt(i))
        val base = System.currentTimeMillis()
        orderPrefs.edit().apply { queue.forEachIndexed { k, id -> putLong(id, base + k) } }.apply()
        main.post { refresh() }
    }

    /** What the downloads take on the phone, in bytes. */
    fun bytesUsed(): Long =
        runCatching { cache.cacheSpace }.getOrDefault(0L) + File(root, "subtitles").walkBottomUp().filter { it.isFile }.sumOf { it.length() }

    fun isDownloaded(episodeId: String): Boolean =
        runCatching { manager.downloadIndex.getDownload(episodeId)?.state == Download.STATE_COMPLETED }.getOrDefault(false)

    /** Queues episodes of a show: each finds its video now (the show's remembered server, as the player does). */
    fun enqueue(anime: AnimeRec, episodes: List<EpisodeRec>) {
        val todo = episodes.filter { _states.value[it.id].let { s -> s == null || s is State.Failed } }
        if (todo.isEmpty()) return
        synchronized(preparing) { todo.forEach { preparing[it.id] = State.Preparing } }
        main.post { refresh() }
        scope.launch {
            prepareLock.withLock {
                for (ep in todo) {
                    if (!wanted(ep.id)) continue
                    val failure = runCatching { prepare(anime, ep) }.exceptionOrNull()
                    if (!wanted(ep.id)) continue
                    synchronized(preparing) {
                        if (failure == null) preparing.remove(ep.id) else preparing[ep.id] = State.Failed(failure.message ?: "error")
                    }
                    if (failure != null) toast("Couldn't download ${AnimeLibrary.label(ep)}: ${failure.message ?: "error"}")
                    main.post { refresh() }
                }
            }
        }
    }

    /** Not deleted again while it waited its turn. */
    private fun wanted(id: String) = synchronized(preparing) { preparing[id] is State.Preparing }

    private suspend fun prepare(anime: AnimeRec, ep: EpisodeRec) {
        val source = AnimeSources.get(anime.source) ?: error("its extension isn't installed")
        val servers = AnimeVideos.servers(source, AnimeLibrary.toSEpisode(ep))
        val (server, chosen) = AnimePicks.choose(source, anime.id, servers) ?: error("no videos found")
        val video = AnimeVideos.resolve(source, chosen)
        val http = source as? AnimeHttpSource
        val headers = (video.headers ?: http?.headers)?.toMultimap()?.mapValues { it.value.joinToString(", ") }.orEmpty()
        val client = FakeImageHeaderInterceptor.wrap(http?.client ?: Injekt.get<NetworkHelper>().client)

        val item = MediaItem.Builder()
            .setUri(video.videoUrl)
            .apply { mimeType(video.videoUrl)?.let(::setMimeType) }
            .build()
        val sourceFactory = OkHttpDataSource.Factory(client).setDefaultRequestProperties(headers)
        // the stream's best quality the phone plays (for HLS/DASH: one video and its audio, not all of them)
        val helper = withContext(Dispatchers.Main) {
            @Suppress("DEPRECATION")
            DownloadHelper.forMediaItem(context, item, DefaultRenderersFactory(context), sourceFactory)
        }
        try {
            withContext(Dispatchers.Main) {
                suspendCancellableCoroutine { cont ->
                    helper.prepare(
                        object : DownloadHelper.Callback {
                            override fun onPrepared(helper: DownloadHelper, tracksInfoAvailable: Boolean) = cont.resume(Unit)
                            override fun onPrepareError(helper: DownloadHelper, e: java.io.IOException) = cont.resumeWithException(e)
                        },
                    )
                }
            }
            // subtitles: saved as files, as clean WebVTT (no "url" kept: that one told the kind of those saved before 1.8.4)
            val subs = JSONArray()
            val dir = File(root, "subtitles/${ep.id.hashCode().toUInt()}").apply { mkdirs() }
            video.subtitleTracks.forEachIndexed { i, t ->
                runCatching {
                    val file = File(dir, "$i.vtt")
                    val text = if (t.url.startsWith("data:")) {
                        Subtitles.fromDataUrl(t.url)
                    } else {
                        val req = Request.Builder().url(t.url).apply { headers.forEach { (k, v) -> header(k, v) } }.build()
                        client.newCall(req).execute().use { r ->
                            if (!r.isSuccessful) error("HTTP ${r.code}")
                            Subtitles.decode(r.body.bytes(), r.body.contentType()?.charset())
                        }
                    }
                    file.writeText(Subtitles.toVtt(text))
                    subs.put(JSONObject().put("lang", t.lang).put("file", file.absolutePath))
                }
            }
            val data = JSONObject()
                .put("source", anime.source)
                .put("anime", anime.id)
                .put("title", "${anime.title} · ${AnimeLibrary.label(ep)}")
                .put("server", server.name)
                .put("quality", AnimeVideos.label(video))
                .put("headers", JSONObject(headers))
                .put("subtitles", subs)
            val request = helper.getDownloadRequest(ep.id, data.toString().toByteArray())
            withContext(Dispatchers.Main) {
                if (wanted(ep.id)) add(request)
            }
        } finally {
            withContext(Dispatchers.Main) { helper.release() }
        }
        main.post { next() }
    }

    fun delete(episodeIds: Collection<String>) {
        for (id in episodeIds) {
            synchronized(preparing) { preparing.remove(id) }
            remove(id)
            orderPrefs.edit().remove(id).apply()
            File(root, "subtitles/${id.hashCode().toUInt()}").deleteRecursively()
        }
        main.post { refresh() }
    }

    /** A downloaded episode, played from the phone with its saved subtitles. */
    fun mediaSource(context: Context, episodeId: String): MediaSource? {
        val d = manager.downloadIndex.getDownload(episodeId)?.takeIf { it.state == Download.STATE_COMPLETED } ?: return null
        val o = data(d)
        val subs = o.optJSONArray("subtitles") ?: JSONArray()
        val subtitles = (0 until subs.length()).mapNotNull { i ->
            val s = subs.getJSONObject(i)
            val file = File(s.getString("file")).takeIf { it.exists() } ?: return@mapNotNull null
            MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(file))
                .setMimeType(subtitleMime(s.optString("url").ifBlank { file.name }))
                .setLanguage(s.optString("lang"))
                .setLabel(s.optString("lang"))
                .build()
        }
        val item = d.request.toMediaItem().buildUpon().setSubtitleConfigurations(subtitles).build()
        // read from the download cache; files (the subtitles) straight from the phone
        val read = CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(DefaultDataSource.Factory(context))
            .setCacheWriteDataSinkFactory(null)
        return DefaultMediaSourceFactory(context).setDataSourceFactory(read).createMediaSource(item)
    }

    private fun mimeType(url: String): String? {
        val path = url.substringBefore('?').lowercase()
        return when {
            path.endsWith(".m3u8") || "m3u8" in url.lowercase() -> MimeTypes.APPLICATION_M3U8
            path.endsWith(".mpd") -> MimeTypes.APPLICATION_MPD
            else -> null
        }
    }

    private fun subtitleMime(url: String): String {
        val path = url.substringBefore('?').lowercase()
        return when {
            path.endsWith(".srt") -> MimeTypes.APPLICATION_SUBRIP
            path.endsWith(".ass") || path.endsWith(".ssa") -> MimeTypes.TEXT_SSA
            path.endsWith(".ttml") || path.endsWith(".xml") -> MimeTypes.APPLICATION_TTML
            else -> MimeTypes.TEXT_VTT
        }
    }

    private fun toast(msg: String) = main.post { Toast.makeText(context, msg, Toast.LENGTH_LONG).show() }

    fun notification(service: Context, downloads: List<Download>, notMetRequirements: Int): Notification {
        val running = downloads.firstOrNull { it.state == Download.STATE_DOWNLOADING }
        return DownloadNotificationHelper(service, AnimeDownloadService.CHANNEL)
            .buildProgressNotification(service, R.drawable.ic_tachi, null, running?.let(::title), downloads, notMetRequirements)
    }
}

/** Keeps anime downloads going with the app in the background (Media3's download service). */
@UnstableApi
class AnimeDownloadService : DownloadService(NOTIFICATION_ID, 1000, CHANNEL, R.string.tw_anime_downloads, 0) {
    override fun getDownloadManager(): DownloadManager = AnimeDownloads.manager
    override fun getScheduler(): Scheduler? = null
    override fun getForegroundNotification(downloads: MutableList<Download>, notMetRequirements: Int): Notification =
        AnimeDownloads.notification(this, downloads, notMetRequirements)

    companion object {
        const val CHANNEL = "tw_anime_downloads"
        private const val NOTIFICATION_ID = 0x7a11
    }
}
