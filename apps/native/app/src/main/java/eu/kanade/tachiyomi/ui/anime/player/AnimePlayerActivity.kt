package eu.kanade.tachiyomi.ui.anime.player

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.ui.PlayerView
import eu.kanade.presentation.theme.TachiyomiTheme
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.model.ChapterType
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.AnimeVideos
import eu.kanade.tachiyomi.data.anime.EpisodeRec
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.ui.base.activity.BaseActivity
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * Tachiyomi Web: plays an anime episode with the extension's servers and videos (Aniyomi plays them with mpv;
 * this uses Media3 ExoPlayer). Remembers where watching stopped, marks the episode seen near its end, keeps
 * history, and goes on to the next episode.
 */
@UnstableApi
class AnimePlayerActivity : BaseActivity() {

    private lateinit var player: ExoPlayer
    private lateinit var playerView: PlayerView

    private var source: AnimeCatalogueSource? = null
    private var anime: AnimeRec? = null

    private val episode = mutableStateOf<EpisodeRec?>(null)
    private val servers = mutableStateOf<List<AnimeVideos.Server>?>(null)
    private val current = mutableStateOf<Video?>(null)
    private val currentServer = mutableStateOf<String?>(null)
    private val message = mutableStateOf<String?>(null)
    private val loading = mutableStateOf(true)
    private val controlsVisible = mutableStateOf(true)
    private val showServers = mutableStateOf(false)
    private val position = mutableStateOf(0L)

    private var loadJob: Job? = null
    private var resumeAt = 0L
    private var lastSaved = 0L

    @SuppressLint("SourceLockedOrientationActivity")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        player = ExoPlayer.Builder(this)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .build()
        player.addListener(listener)

        playerView = PlayerView(this).apply {
            setBackgroundColor(Color.BLACK)
            player = this@AnimePlayerActivity.player
            setShowNextButton(false)
            setShowPreviousButton(false)
            setShowSubtitleButton(true)
            setShowFastForwardButton(true)
            setShowRewindButton(true)
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            keepScreenOn = true
            setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> controlsVisible.value = v == android.view.View.VISIBLE })
        }
        val overlay = ComposeView(this).apply {
            setContent { TachiyomiTheme { Overlay() } }
        }
        setContentView(
            FrameLayout(this).apply {
                setBackgroundColor(Color.BLACK)
                addView(playerView, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                addView(overlay, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            },
        )

        open(intent.getStringExtra(EXTRA_EPISODE))
        lifecycleScope.launch {
            while (isActive) {
                delay(1000)
                position.value = player.currentPosition
                if (player.isPlaying && System.currentTimeMillis() - lastSaved > 10_000) save()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        save()
        open(intent.getStringExtra(EXTRA_EPISODE))
    }

    private fun open(episodeId: String?) {
        val ep = episodeId?.let { AnimeLibrary.db.episode(it) }
        val a = ep?.let { AnimeLibrary.db.anime(it.animeId) }
        val s = a?.let { AnimeSources.get(it.source) }
        episode.value = ep
        anime = a
        source = s
        servers.value = null
        current.value = null
        message.value = null
        loading.value = true
        player.stop()
        player.clearMediaItems()
        if (ep == null || a == null) {
            fail("This episode isn't in the library any more")
            return
        }
        if (s == null) {
            fail("This anime's extension isn't installed")
            return
        }
        resumeAt = if (!ep.seen && ep.lastSecondSeen > 0) (ep.lastSecondSeen * 1000).toLong() else 0L
        loadJob?.cancel()
        loadJob = lifecycleScope.launch {
            try {
                val list = AnimeVideos.servers(s, AnimeLibrary.toSEpisode(ep))
                servers.value = list
                val first = list.firstOrNull { !it.videos.isNullOrEmpty() }
                val video = first?.videos?.let { vs -> vs.firstOrNull { it.preferred } ?: vs.first() }
                if (first == null || video == null) {
                    if (list.any { it.lazy }) {
                        loading.value = false
                        showServers.value = true
                    } else {
                        fail(list.firstNotNullOfOrNull { it.error }?.let { "No videos: $it" } ?: "This episode has no videos")
                    }
                    return@launch
                }
                play(first.name, video)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                fail(e.message ?: e::class.java.simpleName)
            }
        }
    }

    private fun fail(msg: String) {
        loading.value = false
        message.value = msg
    }

    private fun play(serverName: String, video: Video) {
        val s = source ?: return
        loading.value = true
        message.value = null
        val keep = if (current.value != null) player.currentPosition else resumeAt
        lifecycleScope.launch {
            try {
                val v = AnimeVideos.resolve(s, video)
                current.value = v
                currentServer.value = serverName
                player.setMediaSource(mediaSource(s, v))
                player.prepare()
                if (keep > 0) player.seekTo(keep)
                player.playWhenReady = true
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                fail(e.message ?: "This video could not be loaded")
            }
        }
    }

    private fun mediaSource(s: AnimeCatalogueSource, v: Video): MediaSource {
        val http = s as? AnimeHttpSource
        val client = FakeImageHeaderInterceptor.wrap(http?.client ?: Injekt.get<NetworkHelper>().client)
        val headers = (v.headers ?: http?.headers)?.toMultimap()?.mapValues { it.value.joinToString(", ") }.orEmpty()
        val data = OkHttpDataSource.Factory(client).setDefaultRequestProperties(headers)
        val factory = DefaultMediaSourceFactory(this).setDataSourceFactory(data)
        val subtitles = v.subtitleTracks.mapIndexed { i, t ->
            MediaItem.SubtitleConfiguration.Builder(Uri.parse(t.url))
                .setMimeType(subtitleType(t.url))
                .setLabel(t.lang)
                .setLanguage(t.lang)
                .setSelectionFlags(if (i == 0) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }
        val item = MediaItem.Builder()
            .setUri(v.videoUrl)
            .apply { videoType(v.videoUrl)?.let(::setMimeType) }
            .setSubtitleConfigurations(subtitles)
            .build()
        val main = factory.createMediaSource(item)
        if (v.audioTracks.isEmpty()) return main
        val audio = v.audioTracks.map { t ->
            factory.createMediaSource(MediaItem.Builder().setUri(t.url).apply { videoType(t.url)?.let(::setMimeType) }.build())
        }
        return MergingMediaSource(true, main, *audio.toTypedArray())
    }

    private fun videoType(url: String): String? {
        val path = url.substringBefore('?').lowercase()
        return when {
            path.endsWith(".m3u8") || "m3u8" in url.lowercase() -> MimeTypes.APPLICATION_M3U8
            path.endsWith(".mpd") -> MimeTypes.APPLICATION_MPD
            else -> null
        }
    }

    private fun subtitleType(url: String): String {
        val path = url.substringBefore('?').lowercase()
        return when {
            path.endsWith(".srt") -> MimeTypes.APPLICATION_SUBRIP
            path.endsWith(".ass") || path.endsWith(".ssa") -> MimeTypes.TEXT_SSA
            path.endsWith(".ttml") || path.endsWith(".xml") -> MimeTypes.APPLICATION_TTML
            else -> MimeTypes.TEXT_VTT
        }
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            when (state) {
                Player.STATE_READY -> loading.value = false
                Player.STATE_BUFFERING -> Unit
                Player.STATE_ENDED -> {
                    save(ended = true)
                    next()?.let { open(it.id) }
                }
                else -> Unit
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            save()
            fail("Couldn't play this video (${error.errorCodeName}). Try another server.")
        }
    }

    private fun save(ended: Boolean = false) {
        val ep = episode.value ?: return
        if (current.value == null) return
        val total = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: return
        val at = if (ended) total else player.currentPosition
        if (at <= 0) return
        lastSaved = System.currentTimeMillis()
        AnimeLibrary.saveProgress(ep, at / 1000.0, total / 1000.0)
    }

    /** The episode after this one (the source lists newest first). */
    private fun next(): EpisodeRec? {
        val ep = episode.value ?: return null
        return AnimeLibrary.db.episodes(ep.animeId).filter { it.sourceOrder < ep.sourceOrder }.maxByOrNull { it.sourceOrder }
    }

    override fun onPause() {
        save()
        if (!isInPictureInPictureMode) player.pause()
        super.onPause()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (player.isPlaying && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching {
                enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build())
            }
        }
    }

    override fun onDestroy() {
        save()
        loadJob?.cancel()
        player.release()
        super.onDestroy()
    }

    // ---------- the controls over the video ----------

    @Composable
    private fun Overlay() {
        val ep by episode
        val visible by controlsVisible
        val msg by message
        val busy by loading
        BackHandler { finish() }
        Box(Modifier.fillMaxSize()) {
            if (visible || msg != null) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .background(Brush.verticalGradient(listOf(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.7f), androidx.compose.ui.graphics.Color.Transparent)))
                        .safeDrawingPadding()
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { finish() }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = androidx.compose.ui.graphics.Color.White)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(
                            anime?.title.orEmpty(),
                            color = androidx.compose.ui.graphics.Color.White,
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            run {
                                val video = current.value?.let(AnimeVideos::label)
                                // a video's own name often starts with its server's: then once is enough
                                val server = currentServer.value?.takeUnless { video != null && video.startsWith(it) }
                                listOfNotNull(ep?.let(AnimeLibrary::label), server, video).joinToString(" · ")
                            },
                            color = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.75f),
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    IconButton(onClick = { showServers.value = true }) {
                        Icon(Icons.Filled.Dns, contentDescription = "Servers and quality", tint = androidx.compose.ui.graphics.Color.White)
                    }
                    if (next() != null) {
                        IconButton(onClick = { save(); next()?.let { open(it.id) } }) {
                            Icon(Icons.Filled.SkipNext, contentDescription = "Next episode", tint = androidx.compose.ui.graphics.Color.White)
                        }
                    }
                }
            }
            SkipButton(Modifier.align(Alignment.BottomEnd).safeDrawingPadding().padding(end = 16.dp, bottom = 96.dp))
            if (busy && msg == null) {
                CircularProgressIndicator(Modifier.align(Alignment.Center).size(48.dp), color = androidx.compose.ui.graphics.Color.White)
            }
            if (msg != null) {
                Column(
                    Modifier.align(Alignment.Center).padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(msg!!, color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.bodyLarge)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!servers.value.isNullOrEmpty()) {
                            FilledTonalButton(onClick = { showServers.value = true }) { Text("Other servers") }
                        }
                        FilledTonalButton(onClick = { open(episode.value?.id) }) { Text("Retry") }
                    }
                }
            }
        }
        if (showServers.value) ServersDialog()
    }

    /** "Skip opening" while the extension says one is playing, otherwise 85 s forward while the controls show. */
    @Composable
    private fun SkipButton(modifier: Modifier) {
        val at by position
        val stamp = current.value?.timestamps?.firstOrNull { at / 1000.0 >= it.start && at / 1000.0 < it.end - 1 }
        if (stamp != null) {
            val name = when (stamp.type) {
                ChapterType.Opening, ChapterType.MixedOp -> "Skip opening"
                ChapterType.Ending -> "Skip ending"
                ChapterType.Recap -> "Skip recap"
                else -> "Skip ${stamp.name}".trim()
            }
            FilledTonalButton(onClick = { player.seekTo((stamp.end * 1000).toLong()) }, modifier = modifier) { Text(name) }
        } else if (controlsVisible.value && current.value != null) {
            FilledTonalButton(onClick = { player.seekTo(player.currentPosition + 85_000) }, modifier = modifier) {
                Icon(Icons.Filled.FastForward, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("+85 s")
            }
        }
    }

    @Composable
    private fun ServersDialog() {
        var opening by androidx.compose.runtime.remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { showServers.value = false },
            confirmButton = { TextButton(onClick = { showServers.value = false }) { Text("Close") } },
            title = { Text("Servers") },
            text = {
                val list = servers.value
                if (list == null) {
                    Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    return@AlertDialog
                }
                LazyColumn {
                    list.forEachIndexed { i, server ->
                        item(key = "s$i") {
                            if (i > 0) HorizontalDivider(Modifier.padding(vertical = 4.dp))
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = server.lazy && server.videos == null && opening == null) {
                                        opening = server.name
                                        lifecycleScope.launch {
                                            val loaded = AnimeVideos.load(source ?: return@launch, server.hoster, server.name)
                                            servers.value = servers.value?.map { if (it === server) loaded else it }
                                            opening = null
                                        }
                                    }
                                    .padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(server.name, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                when {
                                    opening == server.name -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                                    server.lazy && server.videos == null -> Text("Tap to load", style = MaterialTheme.typography.bodySmall)
                                    server.error != null -> Text(server.error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, maxLines = 2)
                                }
                            }
                        }
                        items(server.videos.orEmpty(), key = { "s$i/" + it.videoUrl + it.videoTitle }) { v ->
                            val selected = current.value?.let { it.videoUrl == v.videoUrl && it.videoTitle == v.videoTitle } == true
                            Text(
                                AnimeVideos.label(v) + if (v.subtitleTracks.isNotEmpty()) " · subtitles" else "",
                                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        showServers.value = false
                                        play(server.name, v)
                                    }
                                    .padding(start = 12.dp, top = 10.dp, bottom = 10.dp),
                            )
                        }
                    }
                }
            },
        )
    }

    companion object {
        private const val EXTRA_EPISODE = "episode"

        fun intent(context: Context, episodeId: String): Intent =
            Intent(context, AnimePlayerActivity::class.java).putExtra(EXTRA_EPISODE, episodeId)
    }
}
