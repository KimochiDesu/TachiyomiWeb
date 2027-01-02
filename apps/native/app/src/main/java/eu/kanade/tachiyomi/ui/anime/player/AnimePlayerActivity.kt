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
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.BrightnessMedium
import androidx.compose.material.icons.filled.Cast
import androidx.compose.material.icons.filled.CastConnected
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.FastRewind
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.Tv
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.ui.DefaultTrackNameProvider
import androidx.media3.ui.PlayerView
import eu.kanade.presentation.theme.TachiyomiTheme
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.model.ChapterType
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.data.anime.AniSkip
import eu.kanade.tachiyomi.data.anime.AnimeDownloads
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimePicks
import eu.kanade.tachiyomi.data.anime.AnimeRec
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.AnimeVideos
import eu.kanade.tachiyomi.data.anime.EpisodeRec
import eu.kanade.tachiyomi.data.anime.TwCast
import eu.kanade.tachiyomi.data.anime.TwLocalVideos
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.ui.base.activity.BaseActivity
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import tachiyomiweb.subtitles.Subtitles
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.Base64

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
    private val showSpeed = mutableStateOf(false)
    private val showFindSource = mutableStateOf(false)
    private val showSubtitles = mutableStateOf(false)
    private val textTracks = mutableStateOf<List<Tracks.Group>>(emptyList())

    /** subtitle files of your own and from the server for this episode, and the one that shows (then the video's are off) */
    private val ownSubtitles = mutableStateOf<List<OwnSubtitle>>(emptyList())
    private var ownOffered = false
    private val ownSubtitle = mutableStateOf<OwnSubtitle?>(null)
    private val syncing = mutableStateOf(false)
    private val openSubtitle = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        lifecycleScope.launch {
            runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { OwnSubtitle.read(contentResolver, uri) } }
                .onSuccess {
                    ownSubtitles.value += it
                    showOwn(it)
                }
                .onFailure { Toast.makeText(this@AnimePlayerActivity, it.message ?: "That file couldn't be opened", Toast.LENGTH_LONG).show() }
        }
    }

    private fun loadServerSubtitles(s: AnimeCatalogueSource, ep: EpisodeRec) {
        lifecycleScope.launch {
            val saved = runCatching { OwnSubtitle.fromServer(s.id, ep.url) }.getOrDefault(emptyList())
            if (episode.value?.id != ep.id) return@launch
            ownSubtitles.value = saved + ownSubtitles.value
            offerOwn()
        }
    }

    /** A video without subtitles starts with the first from the server, unless they were turned off for this show. */
    private fun offerOwn() {
        val first = ownSubtitles.value.firstOrNull() ?: return
        if (ownOffered || loading.value) return
        ownOffered = true
        if (ownSubtitle.value == null && textTracks.value.isEmpty() && anime?.id?.let { AnimePicks.get(it) }?.subtitle != "") showOwn(first)
    }

    private fun showOwn(own: OwnSubtitle?) {
        ownSubtitle.value = own
        if (own != null) {
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        } else {
            playerView.subtitleView?.setCues(emptyList())
        }
    }

    private fun syncOwn(own: OwnSubtitle) {
        if (syncing.value) return
        syncing.value = true
        lifecycleScope.launch {
            val v = current.value
            val s = source
            runCatching {
                // the server knows the ones of its own videos itself
                val local = s?.id == TwLocalVideos.ID
                val others = if (v == null || s == null || local) {
                    emptyList()
                } else {
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { otherSubtitles(s, v) }
                }
                if (!local && others.isEmpty()) error("This video has no other subtitles to compare with")
                own.sync(s?.id ?: 0, v?.takeIf { local }?.let { Uri.parse(it.videoUrl).getQueryParameter("t") }, others)
            }.onSuccess {
                val how = own.shift
                Toast.makeText(
                    this@AnimePlayerActivity,
                    if (kotlin.math.abs(how) < 0.1) "These subtitles are in sync" else "Synced: %.1f s %s".format(kotlin.math.abs(how), if (how < 0) "sooner" else "later"),
                    Toast.LENGTH_SHORT,
                ).show()
            }.onFailure {
                Toast.makeText(this@AnimePlayerActivity, "${it.message ?: "Couldn't sync them"}. You can move them by hand with Sooner and Later.", Toast.LENGTH_LONG).show()
            }
            syncing.value = false
        }
    }

    /** The video's own subtitles, to compare with. */
    private fun otherSubtitles(s: AnimeCatalogueSource, v: Video) = v.subtitleTracks.take(6).mapNotNull { t ->
        runCatching {
            val text = if (t.url.startsWith("data:")) {
                Subtitles.fromDataUrl(t.url)
            } else {
                val http = s as? AnimeHttpSource
                val request = okhttp3.Request.Builder().url(t.url).apply { (v.headers ?: http?.headers)?.let(::headers) }.build()
                (http?.client ?: Injekt.get<NetworkHelper>().client).newCall(request).execute().use { r ->
                    if (!r.isSuccessful) error("")
                    Subtitles.decode(r.body.bytes())
                }
            }
            OwnSubtitle.parse(Subtitles.toVtt(text))
        }.getOrNull()
    }
    /** AniSkip's opening/ending times, for sources that give none */
    private val aniSkip = mutableStateOf<List<eu.kanade.tachiyomi.animesource.model.TimeStamp>>(emptyList())
    private var aniSkipFor: String? = null

    /** the parts left out by themselves already, so going back to watch one works */
    private val skipped = HashSet<Double>()

    /** where it was before the last of them, while it can be taken back */
    private val skippedFrom = mutableStateOf<Long?>(null)
    /** seconds before the next episode starts by itself */
    private val countdown = mutableStateOf<Int?>(null)
    private var countdownJob: Job? = null
    private val speed = mutableStateOf(AnimePicks.speed)
    /** what a swipe, a double tap or a hold on the video is doing ([PlayerGestures]) */
    private val hint = mutableStateOf<PlayerGestures.Hint?>(null)
    private var hintJob: Job? = null
    /** "X didn't play: trying Y", while the player moves on to another server by itself */
    private val note = mutableStateOf<String?>(null)

    // videos that didn't play for this episode (server|title|url); a video you picked yourself isn't replaced
    private val tried = mutableSetOf<String>()
    private var manualPick = false
    private var currentKey: String? = null
    private var playingOffline = false
    private var startTimeout: Job? = null

    private var loadJob: Job? = null
    private var resumeAt = 0L
    private var lastSaved = 0L

    // ---------- watch party: play, pause, seek and the episode reach the others in it ----------
    private var partyId: String? = null
    private val party = mutableStateOf<TwSocial.Party?>(null)
    private val showInvite = mutableStateOf(false)
    private val showCast = mutableStateOf(false)

    /** This episode plays on a TV ([TwCast]): the phone only controls it. */
    private val onTv get() = TwCast.state.value?.episode?.id.let { it != null && it == episode.value?.id }
    private var invited = emptySet<String>()
    private fun askInvite(people: Array<String>) {
        invited = people.toSet()
        showInvite.value = true
    }
    /** the party's messages since joining (not kept), and the newest few shown over the video for a moment */
    private val chat = mutableStateListOf<TwSocial.PartyMessage>()
    private val chatPopups = mutableStateListOf<TwSocial.PartyMessage>()
    private val showChat = mutableStateOf(false)
    private var partyOff: (() -> Unit)? = null
    /** changes made because of the party aren't sent back */
    private var quietUntil = 0L
    private var pendingParty: Pair<TwSocial.PartyState, Long>? = null
    private var expectedUrl: String? = null
    private var lastUrl: String? = null

    private fun quiet(ms: Long = 900) {
        quietUntil = System.currentTimeMillis() + ms
    }

    private fun joinParty(id: String) {
        partyId = id
        TwSocial.connect()
        partyOff = TwSocial.onPartyEvent { ev -> runOnUiThread { onPartyEvent(ev) } }
        lifecycleScope.launch {
            runCatching { TwSocial.joinParty(id) }
                .onSuccess {
                    party.value = it
                    followParty(it.episode, it.state, minOf(System.currentTimeMillis(), it.state.at))
                    // the show's whole episode list, for the next and previous episodes (only some may be here)
                    anime?.let { a -> runCatching { AnimeLibrary.refresh(a, details = false) } }
                }
                .onFailure {
                    Toast.makeText(this@AnimePlayerActivity, it.message ?: "Couldn't join", Toast.LENGTH_SHORT).show()
                    endParty(leave = false)
                }
        }
    }

    private fun endParty(leave: Boolean) {
        val id = partyId ?: return
        if (leave) TwSocial.leaveParty(id)
        partyOff?.invoke()
        partyOff = null
        TwSocial.disconnect()
        partyId = null
        party.value = null
        chat.clear()
        chatPopups.clear()
        showChat.value = false
    }

    private fun onPartyEvent(ev: TwSocial.PartyEvent) {
        when (ev) {
            is TwSocial.PartyEvent.Changed -> if (ev.party.id == partyId) party.value = ev.party
            is TwSocial.PartyEvent.State -> if (ev.id == partyId) {
                followParty(ev.episode, ev.state, System.currentTimeMillis())
                if (ev.episode.url == episode.value?.url) {
                    val p = ev.state.position.toLong()
                    note.value = "${TwSocial.name(ev.state.by)} ${if (ev.state.playing) "played" else "paused"} at ${p / 60}:${"%02d".format(p % 60)}"
                    lifecycleScope.launch {
                        delay(2500)
                        if (!loading.value) note.value = null
                    }
                }
            }
            is TwSocial.PartyEvent.Chat -> if (ev.id == partyId) addChat(ev.message)
            is TwSocial.PartyEvent.Ended -> if (ev.id == partyId) {
                Toast.makeText(this, "The watch party ended", Toast.LENGTH_SHORT).show()
                endParty(leave = false)
            }
        }
    }

    private fun addChat(m: TwSocial.PartyMessage) {
        if (chat.any { it.id == m.id }) return
        chat += m
        if (chat.size > 100) chat.removeAt(0)
        if (showChat.value || m.from == TwSocial.state.value.me) return
        chatPopups += m
        if (chatPopups.size > 3) chatPopups.removeAt(0)
        lifecycleScope.launch {
            delay(6000)
            chatPopups.remove(m)
        }
    }

    @Composable
    private fun ChatDialog() {
        val id = partyId ?: return
        var text by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        val me = TwSocial.state.value.me
        AlertDialog(
            onDismissRequest = { showChat.value = false },
            title = { Text("Watch party chat") },
            text = {
                Column {
                    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
                    LaunchedEffect(chat.size) { if (chat.isNotEmpty()) listState.scrollToItem(chat.size - 1) }
                    if (chat.isEmpty()) Text("Say something to the people watching with you.", style = MaterialTheme.typography.bodySmall)
                    androidx.compose.foundation.lazy.LazyColumn(Modifier.heightIn(max = 240.dp), state = listState) {
                        items(chat.size) { i ->
                            val m = chat[i]
                            Text(
                                androidx.compose.ui.text.buildAnnotatedString {
                                    pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
                                    append(if (m.from == me) "You" else TwSocial.name(m.from))
                                    pop()
                                    append("  ")
                                    append(m.text)
                                },
                                modifier = Modifier.padding(vertical = 2.dp),
                            )
                        }
                    }
                    androidx.compose.material3.OutlinedTextField(
                        value = text,
                        onValueChange = { if (it.length <= 2000) text = it },
                        placeholder = { Text("Message") },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = text.isNotBlank() && !busy,
                    onClick = {
                        busy = true
                        lifecycleScope.launch {
                            runCatching { TwSocial.sendChat(id, text.trim()) }
                                .onSuccess {
                                    addChat(it)
                                    text = ""
                                }
                                .onFailure { Toast.makeText(this@AnimePlayerActivity, it.message ?: "Couldn't send", Toast.LENGTH_SHORT).show() }
                            busy = false
                        }
                    },
                ) { Text("Send") }
            },
            dismissButton = { TextButton(onClick = { showChat.value = false }) { Text("Close") } },
        )
    }

    private fun followParty(ep: TwSocial.PartyEpisode, state: TwSocial.PartyState, got: Long) {
        val cur = episode.value
        if (cur != null && cur.url != ep.url) {
            fun find(list: List<EpisodeRec>) =
                list.find { it.url == ep.url } ?: list.find { ep.number >= 0 && it.episodeNumber == ep.number }
            fun go(match: EpisodeRec) {
                expectedUrl = match.url
                pendingParty = state to got
                save()
                open(match.id)
            }
            find(AnimeLibrary.db.episodes(cur.animeId))?.let { return go(it) }
            // this phone may know only some of the show's episodes (the ones synced with progress): load its list
            lifecycleScope.launch {
                AnimeLibrary.db.anime(cur.animeId)?.let { a -> runCatching { AnimeLibrary.refresh(a, details = false) } }
                val match = find(AnimeLibrary.db.episodes(cur.animeId))
                when {
                    partyId == null || episode.value?.id != cur.id -> Unit
                    match != null -> go(match)
                    else -> Toast.makeText(this@AnimePlayerActivity, "The watch party moved to an episode this source doesn't list", Toast.LENGTH_SHORT).show()
                }
            }
            return
        }
        applyParty(state, got)
    }

    private fun applyParty(state: TwSocial.PartyState, got: Long) {
        if (loading.value || current.value == null || player.playbackState == Player.STATE_IDLE) {
            pendingParty = state to got
            return
        }
        pendingParty = null
        val target = (state.position * 1000).toLong() + if (state.playing) System.currentTimeMillis() - got else 0L
        quiet()
        if (kotlin.math.abs(player.currentPosition - target) > 1500) player.seekTo(target)
        player.playWhenReady = state.playing
    }

    private fun sendParty(episodeChanged: Boolean = false) {
        val id = partyId ?: return
        if (!episodeChanged && (System.currentTimeMillis() < quietUntil || loading.value)) return
        val ep = episode.value ?: return
        TwSocial.sendState(
            id,
            if (episodeChanged) true else player.playWhenReady,
            if (episodeChanged) 0.0 else player.currentPosition / 1000.0,
            if (episodeChanged) TwSocial.PartyEpisode(ep.url, ep.name, ep.episodeNumber) else null,
        )
    }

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
        player.setPlaybackSpeed(speed.value)

        playerView = PlayerView(this).apply {
            setBackgroundColor(Color.BLACK)
            player = this@AnimePlayerActivity.player
            setShowNextButton(false)
            setShowPreviousButton(false)
            setShowFastForwardButton(true)
            setShowRewindButton(true)
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            keepScreenOn = true
            setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> controlsVisible.value = v == android.view.View.VISIBLE })
        }
        SubtitleStyle.apply(playerView)
        val overlay = ComposeView(this).apply {
            setContent { TachiyomiTheme { Overlay() } }
        }
        setContentView(
            FrameLayout(this).apply {
                setBackgroundColor(Color.BLACK)
                val gestures = PlayerGestures(context, gestureCallbacks)
                gestures.addView(playerView, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                addView(gestures, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                addView(overlay, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            },
        )

        intent.getStringExtra(EXTRA_PARTY)?.let { partyId = it }
        if (savedInstanceState == null) intent.getStringArrayExtra(EXTRA_INVITE)?.let(::askInvite)
        open(intent.getStringExtra(EXTRA_EPISODE))
        partyId?.let(::joinParty)
        lifecycleScope.launch {
            // back from the TV: the phone goes on from there when you press play
            var was: TwCast.State? = null
            TwCast.state.collect { now ->
                val s = was
                was = now
                if (now == null && s != null && s.episode.id == episode.value?.id && !s.ended && s.now() > 0) {
                    resumeAt = (s.now() * 1000).toLong()
                    player.seekTo(resumeAt)
                }
            }
        }
        lifecycleScope.launch {
            while (isActive) {
                delay(100)
                ownSubtitle.value?.let { playerView.subtitleView?.setCues(it.at(player.currentPosition)) }
            }
        }
        lifecycleScope.launch {
            TwCast.error.collect { why ->
                if (why == null) return@collect
                Toast.makeText(this@AnimePlayerActivity, why, Toast.LENGTH_LONG).show()
                TwCast.error.value = null
            }
        }
        lifecycleScope.launch {
            while (isActive) {
                delay(1000)
                position.value = player.currentPosition
                autoSkip()
                if (player.isPlaying && System.currentTimeMillis() - lastSaved > 10_000) save()
            }
        }
    }

    private val gestureCallbacks = object : PlayerGestures.Callbacks {
        override val controlsVisible get() = playerView.isControllerFullyVisible

        override var brightness: Float
            get() = window.attributes.screenBrightness
            set(v) {
                window.attributes = window.attributes.apply { screenBrightness = v }
            }

        override fun skip(seconds: Int) = if (seconds < 0) player.seekBack() else player.seekForward()

        override fun hold(): Float? {
            // in a watch party everyone stays at the same place
            if (!player.isPlaying || partyId != null) return null
            val fast = if (speed.value >= 2f) 3f else 2f
            player.setPlaybackSpeed(fast)
            return fast
        }

        override fun release() = player.setPlaybackSpeed(speed.value)

        override fun hideControls() = playerView.hideController()

        override fun hint(h: PlayerGestures.Hint?) {
            hintJob?.cancel()
            hint.value = h
            // the speed stays up while held
            if (h == null || h.kind == PlayerGestures.Kind.Speed) return
            hintJob = lifecycleScope.launch {
                delay(800)
                hint.value = null
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        save()
        // the player kept playing (picture in picture) while something else was opened: a party joined from Social
        // joins here, and another episode opened without one leaves the party it was in (it isn't the party's)
        intent.getStringArrayExtra(EXTRA_INVITE)?.let(::askInvite)
        val newParty = intent.getStringExtra(EXTRA_PARTY)
        val joining = newParty != null && newParty != partyId
        if (newParty != partyId) {
            endParty(leave = true)
            lastUrl = null
            expectedUrl = null
            pendingParty = null
        }
        if (joining) partyId = newParty
        open(intent.getStringExtra(EXTRA_EPISODE))
        if (joining) joinParty(newParty!!)
    }

    /** downloads of episodes watched here, deleted once you move on (when asked to in the anime settings) */
    private val watchedDownloads = mutableSetOf<String>()

    private fun dropWatchedDownloads(keep: String? = null) {
        val drop = watchedDownloads.filter { it != keep }
        if (drop.isEmpty()) return
        watchedDownloads.removeAll(drop.toSet())
        AnimeDownloads.delete(drop)
    }

    private var waitedForExtensions = false

    private fun open(episodeId: String?) {
        dropWatchedDownloads(keep = episodeId)
        val ep = episodeId?.let { AnimeLibrary.db.episode(it) }
        val a = ep?.let { AnimeLibrary.db.anime(it.animeId) }
        val s = a?.let { AnimeSources.get(it.source) }
        episode.value = ep
        anime = a
        source = s
        servers.value = null
        current.value = null
        message.value = null
        note.value = null
        loading.value = true
        aniSkip.value = emptyList()
        skipped.clear()
        skippedFrom.value = null
        aniSkipFor = null
        countdownJob?.cancel()
        countdown.value = null
        tried.clear()
        manualPick = false
        playingOffline = false
        showOwn(null)
        ownSubtitles.value = emptyList()
        ownOffered = false
        startTimeout?.cancel()
        player.stop()
        player.clearMediaItems()
        if (ep == null || a == null) {
            fail("This episode isn't in the library any more")
            return
        }
        if (s == null) {
            // opened from the home screen before the app has loaded its extensions
            val manager = Injekt.get<eu.kanade.tachiyomi.extension.ExtensionManager>()
            if (!waitedForExtensions) {
                waitedForExtensions = true
                loadJob?.cancel()
                loadJob = lifecycleScope.launch {
                    kotlinx.coroutines.withTimeoutOrNull(5000) {
                        manager.isInitialized.first { it }
                        AnimeSources.entries.first { list -> list.any { it.source.id == a.source } }
                    }
                    open(episodeId)
                }
                return
            }
            fail("This anime's extension isn't installed")
            return
        }
        loadServerSubtitles(s, ep)
        // in a watch party, where the party is wins over where you stopped
        resumeAt = if (partyId == null && !ep.seen && ep.lastSecondSeen > 0) (ep.lastSecondSeen * 1000).toLong() else 0L
        if (partyId != null) {
            val was = lastUrl
            lastUrl = ep.url
            if (was != null && was != ep.url) {
                if (expectedUrl == ep.url) expectedUrl = null else sendParty(episodeChanged = true)
            }
        }
        quiet(60_000)
        loadJob?.cancel()
        // a downloaded episode plays from the phone (its servers are still there to pick from when online)
        if (AnimeDownloads.isDownloaded(ep.id)) {
            playOffline(ep.id)
            loadJob = lifecycleScope.launch {
                runCatching { servers.value = AnimeVideos.servers(s, AnimeLibrary.toSEpisode(ep)) }
            }
            return
        }
        loadJob = lifecycleScope.launch {
            try {
                val list = AnimeVideos.servers(s, AnimeLibrary.toSEpisode(ep))
                servers.value = list
                // the server and quality that worked last time for this show, else the extension's preferred video
                val chosen = AnimePicks.choose(s, a.id, list) { servers.value = it }
                val first = chosen?.first
                val video = chosen?.second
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

    private fun key(serverName: String, v: Video) = "$serverName|${v.videoTitle}|${v.videoUrl}"

    private fun play(serverName: String, video: Video, manual: Boolean = false) {
        val s = source ?: return
        loading.value = true
        message.value = null
        manualPick = manual
        playingOffline = false
        currentKey = key(serverName, video)
        val keep = if (current.value != null && player.currentPosition > 1000) player.currentPosition else resumeAt
        startTimeout?.cancel()
        lifecycleScope.launch {
            try {
                val v = AnimeVideos.resolve(s, video)
                current.value = v
                currentServer.value = serverName
                applySubtitlePreference()
                player.setMediaSource(mediaSource(s, v))
                player.prepare()
                if (keep > 0) player.seekTo(keep)
                player.playWhenReady = partyId == null && !onTv // in a watch party, the party says when to play
                // nothing within 30 s counts as not working
                startTimeout = lifecycleScope.launch {
                    delay(30_000)
                    if (loading.value) fallback("This video took too long to start.")
                }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                fallback(e.message ?: "This video could not be loaded")
            }
        }
    }

    private fun playOffline(episodeId: String) {
        val item = AnimeDownloads.mediaSource(this, episodeId) ?: return fail("This download can't be played")
        playingOffline = true
        manualPick = true
        currentKey = null
        current.value = Video(videoUrl = "", videoTitle = "Downloaded", initialized = true)
        currentServer.value = null
        applySubtitlePreference()
        player.setMediaSource(item)
        player.prepare()
        if (resumeAt > 0) player.seekTo(resumeAt)
        player.playWhenReady = partyId == null && !onTv
    }

    /** The video didn't play: try the next server (or quality) not tried yet, unless you picked it yourself. */
    private fun fallback(msg: String) {
        startTimeout?.cancel()
        currentKey?.let(tried::add)
        val list = servers.value
        val s = source
        val curServer = currentServer.value
        if (manualPick || list.isNullOrEmpty() || s == null) {
            note.value = null
            fail(msg)
            return
        }
        lifecycleScope.launch {
            var all: List<AnimeVideos.Server> = list
            val start = all.indexOfFirst { it.name == curServer }.coerceAtLeast(0)
            var pick: Pair<AnimeVideos.Server, Video>? = null
            // first each other server's preferred video, then any other video of them all
            for (k in 1..all.size) {
                val i = (start + k) % all.size
                if (all[i].lazy && all[i].videos == null) {
                    val loaded = AnimeVideos.load(s, all[i].hoster, all[i].name)
                    all = all.toMutableList().also { it[i] = loaded }
                    servers.value = all
                }
                val vs = all[i].videos.orEmpty()
                val v = (listOfNotNull(vs.firstOrNull { it.preferred }) + vs).firstOrNull { key(all[i].name, it) !in tried }
                if (v != null && i != start) {
                    pick = all[i] to v
                    break
                }
            }
            if (pick == null) {
                pick = all.firstNotNullOfOrNull { sv -> sv.videos.orEmpty().firstOrNull { key(sv.name, it) !in tried }?.let { sv to it } }
            }
            val p = pick
            if (p == null) {
                note.value = null
                fail("$msg None of the other servers worked either.")
                return@launch
            }
            val from = listOfNotNull(curServer, current.value?.let(AnimeVideos::label)).joinToString(" · ")
            note.value = "$from didn't play: trying ${p.first.name} · ${AnimeVideos.label(p.second)}"
            play(p.first.name, p.second)
        }
    }

    /** null = none. onTracksChanged remembers it for this show. */
    private fun pickSubtitle(track: TrackSelectionOverride?) {
        showOwn(null)
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, track == null)
            .apply { track?.let(::addOverride) }
            .build()
    }

    /** Starts with the subtitle language picked last time for this show (none, when it was turned off). */
    private fun applySubtitlePreference() {
        val pick = anime?.id?.let { AnimePicks.get(it) }
        pick?.audio?.let { a ->
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setPreferredAudioLanguage(a).build()
        }
        // your own file stays on with another server or quality
        if (ownSubtitle.value != null) return
        val lang = pick?.subtitle ?: return
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, lang.isEmpty())
            .setPreferredTextLanguage(lang.ifEmpty { null })
            .build()
    }

    private fun mediaSource(s: AnimeCatalogueSource, v: Video): MediaSource {
        val http = s as? AnimeHttpSource
        val client = FakeImageHeaderInterceptor.wrap(http?.client ?: Injekt.get<NetworkHelper>().client, v.subtitleTracks.map { it.url })
        val headers = (v.headers ?: http?.headers)?.toMultimap()?.mapValues { it.value.joinToString(", ") }.orEmpty()
        val data = OkHttpDataSource.Factory(client).setDefaultRequestProperties(headers)
        val factory = DefaultMediaSourceFactory(this).setDataSourceFactory(DefaultDataSource.Factory(this, data))
        // English when it's there; a pick for this show goes first (applySubtitlePreference)
        val first = TwCast.subtitleFor(v.subtitleTracks.map { it.lang }, null)
        val subtitles = v.subtitleTracks.mapIndexed { i, t ->
            // all are WebVTT by the time they are read (SubtitleInterceptor)
            val url = if (t.url.startsWith("data:")) "data:text/vtt;base64," + Base64.getEncoder().encodeToString(Subtitles.toVtt(Subtitles.fromDataUrl(t.url)).toByteArray()) else t.url
            MediaItem.SubtitleConfiguration.Builder(Uri.parse(url))
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLabel(t.lang)
                .setLanguage(t.lang)
                .setSelectionFlags(if (i == first) C.SELECTION_FLAG_DEFAULT else 0)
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

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            when (state) {
                Player.STATE_READY -> {
                    loading.value = false
                    note.value = null
                    startTimeout?.cancel()
                    // remember what worked, to start there next time
                    val a = anime
                    val v = current.value
                    if (a != null && v != null && !playingOffline) {
                        currentServer.value?.let { AnimePicks.save(a.id, server = it, quality = AnimeVideos.label(v)) }
                    }
                    loadAniSkip()
                    offerOwn()
                    quiet()
                    pendingParty?.let { (st, got) -> applyParty(st, got) }
                }
                Player.STATE_BUFFERING -> Unit
                Player.STATE_ENDED -> {
                    save(ended = true)
                    val n = next()
                    if (n != null && AnimePicks.autoplay) startCountdown(n)
                }
                else -> Unit
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) sendParty()
        }

        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
            if (reason == Player.DISCONTINUITY_REASON_SEEK) sendParty()
        }

        override fun onPlayerError(error: PlaybackException) {
            save()
            fallback("Couldn't play this video (${error.errorCodeName}).")
        }

        override fun onTracksChanged(tracks: Tracks) {
            textTracks.value = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }
            // remember the subtitle language picked (or none) once the video is playing
            val a = anime ?: return
            if (loading.value) return
            // and the audio picked, when there's a choice (a dub, say)
            val audio = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
            if (audio.size > 1) {
                audio.firstOrNull { it.isSelected }?.let { g -> (0 until g.length).firstOrNull { g.isTrackSelected(it) }?.let { g.getTrackFormat(it) } }
                    ?.let { f -> (f.language ?: f.label)?.let { AnimePicks.save(a.id, audio = it) } }
            }
            val text = textTracks.value
            if (text.isEmpty() || ownSubtitle.value != null) return
            val selected = text.firstOrNull { it.isSelected }?.let { g -> (0 until g.length).firstOrNull { g.isTrackSelected(it) }?.let { g.getTrackFormat(it) } }
            AnimePicks.save(a.id, subtitle = selected?.let { it.language ?: it.label ?: "" } ?: "")
        }
    }

    private fun save(ended: Boolean = false) {
        val ep = episode.value ?: return
        if (current.value == null || onTv) return
        if (loading.value && player.currentPosition < 1000) return
        val total = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: return
        val at = if (ended) total else player.currentPosition
        if (at <= 0) return
        lastSaved = System.currentTimeMillis()
        val finished = AnimeLibrary.saveProgress(ep, at / 1000.0, total / 1000.0)
        if (finished && eu.kanade.tachiyomi.data.anime.AnimeSettings.deleteAfterWatching && AnimeDownloads.isDownloaded(ep.id)) {
            watchedDownloads += ep.id
        }
    }

    /** AniSkip's times for this episode, when the video has none of its own. */
    private fun loadAniSkip() {
        val ep = episode.value ?: return
        val a = anime ?: return
        if (aniSkipFor == ep.id || current.value?.timestamps?.isNotEmpty() == true) return
        aniSkipFor = ep.id
        val length = player.duration.takeIf { it != C.TIME_UNSET && it > 0 }?.div(1000.0) ?: 0.0
        lifecycleScope.launch {
            val list = AniSkip.times(a.title, ep.episodeNumber, length)
            if (episode.value?.id == ep.id) aniSkip.value = list
        }
    }

    private fun stampNow(at: Long) =
        (current.value?.timestamps?.takeIf { it.isNotEmpty() } ?: aniSkip.value).firstOrNull { at / 1000.0 >= it.start && at / 1000.0 < it.end - 1 }

    /** Leaves out what's playing now, when that's on. Never in a watch party: the others would be moved too. */
    private fun autoSkip() {
        if (!AnimePicks.autoSkip || partyId != null || !player.isPlaying) return
        if (!player.isCurrentMediaItemSeekable) return // such a stream would start again from 0:00
        val from = player.currentPosition
        val stamp = stampNow(from) ?: return
        if (!skipped.add(stamp.start)) return
        player.seekTo((stamp.end * 1000).toLong())
        skippedFrom.value = from
        lifecycleScope.launch {
            delay(6000)
            if (skippedFrom.value == from) skippedFrom.value = null
        }
    }

    private fun startCountdown(n: EpisodeRec) {
        countdownJob?.cancel()
        countdownJob = lifecycleScope.launch {
            for (s in 5 downTo 1) {
                countdown.value = s
                delay(1000)
            }
            countdown.value = null
            open(n.id)
        }
    }

    /** Plays this episode, or [ep], on [tv] from where it is here; the phone's own player waits. */
    private suspend fun castTo(tv: TwCast.Tv, ep: EpisodeRec? = null) {
        val a = anime ?: return
        val to = ep ?: episode.value ?: return
        save()
        player.pause()
        val from = if (ep == null) player.currentPosition / 1000.0 else 0.0
        // those from the server and your own files too; one that can't be had is left out
        val own = (if (ep == null) ownSubtitles.value else runCatching { OwnSubtitle.fromServer(a.source, to.url) }.getOrDefault(emptyList()))
            .mapNotNull { s -> runCatching { s to s.forTv(a.source) }.getOrNull() }
        TwCast.play(tv, a, to, currentServer.value, current.value?.let(AnimeVideos::label), from, own.map { it.second }, own.indexOfFirst { it.first === ownSubtitle.value })
        if (ep != null) open(ep.id)
    }

    @Composable
    private fun CastDialog() {
        val tvs by androidx.compose.runtime.produceState<List<TwCast.Tv>?>(null) {
            runCatching { TwCast.tvs(this@AnimePlayerActivity).collect { value = it } }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it else value = emptyList() }
        }
        var going by androidx.compose.runtime.remember { mutableStateOf<String?>(null) }
        var why by androidx.compose.runtime.remember { mutableStateOf<String?>(null) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        AlertDialog(
            onDismissRequest = { showCast.value = false },
            confirmButton = { TextButton(onClick = { showCast.value = false }) { Text("Close") } },
            title = { Text("Play on a TV") },
            text = {
                Column(Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState())) {
                    tvs.orEmpty().forEach { tv ->
                        Row(
                            Modifier.fillMaxWidth().clickable(enabled = going == null) {
                                going = tv.id
                                why = null
                                scope.launch {
                                    runCatching { castTo(tv) }.onSuccess { showCast.value = false }.onFailure { why = it.message ?: "Couldn't play it there" }
                                    going = null
                                }
                            }.padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Filled.Tv, contentDescription = null)
                            Text(tv.name, Modifier.weight(1f).padding(horizontal = 12.dp))
                            if (going == tv.id) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        }
                    }
                    if (tvs.isNullOrEmpty()) Text("Looking for a Chromecast or a TV with Google Cast on this Wi-Fi…")
                    why?.let { Text(it, Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.error) }
                    Text("The TV gets the video from your server, which needs this anime's extension too.", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.bodySmall)
                }
            },
        )
    }

    /** What the TV plays, and its controls, instead of the video. */
    @Composable
    private fun CastControls(s: TwCast.State) {
        val white = androidx.compose.ui.graphics.Color.White
        var held by androidx.compose.runtime.remember { mutableStateOf<Float?>(null) }
        val now by androidx.compose.runtime.produceState(s.now(), s) {
            while (true) {
                value = s.now()
                delay(500)
            }
        }
        val after = androidx.compose.runtime.remember(s.episode.id) { next() }
        var going by androidx.compose.runtime.remember { mutableStateOf(false) }
        if (showSubtitles.value) {
            AlertDialog(
                onDismissRequest = { showSubtitles.value = false },
                confirmButton = { TextButton(onClick = { showSubtitles.value = false }) { Text("Close") } },
                title = { Text("Subtitles on the TV") },
                text = {
                    Column(Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState())) {
                        (listOf("Off") + s.subtitles).forEachIndexed { i, name ->
                            Row(
                                Modifier.fillMaxWidth().selectable(selected = s.subtitle == i - 1, role = androidx.compose.ui.semantics.Role.RadioButton) {
                                    TwCast.subtitle(i - 1)
                                    showSubtitles.value = false
                                }.padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                androidx.compose.material3.RadioButton(selected = s.subtitle == i - 1, onClick = null)
                                Text(name.ifBlank { "Subtitles $i" }, Modifier.padding(start = 12.dp))
                            }
                        }
                    }
                },
            )
        }
        Column(
            // the taps are for these, not for the video under them
            Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black).pointerInput(Unit) { detectTapGestures { } }.safeDrawingPadding().padding(start = 32.dp, end = 32.dp, top = 56.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        ) {
            Icon(Icons.Filled.CastConnected, contentDescription = null, Modifier.size(40.dp), tint = MaterialTheme.colorScheme.primary)
            Text(if (s.ended) "Finished on ${s.tv.name}" else if (s.loading) "Loading on ${s.tv.name}" else "Playing on ${s.tv.name}", color = white, style = MaterialTheme.typography.titleMedium)
            Row(Modifier.widthIn(max = 620.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(AnimeLibrary.formatSeconds(held?.toDouble() ?: now), color = white)
                androidx.compose.material3.Slider(
                    value = held ?: now.toFloat(), onValueChange = { held = it }, valueRange = 0f..s.duration.coerceAtLeast(1.0).toFloat(), enabled = s.duration > 0,
                    onValueChangeFinished = {
                        held?.let { TwCast.seek(it.toDouble()) }
                        held = null
                    },
                    modifier = Modifier.weight(1f).semantics { contentDescription = "Where it is" },
                )
                Text(AnimeLibrary.formatSeconds(s.duration), color = white)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                IconButton(onClick = { TwCast.seek((s.now() - 10).coerceAtLeast(0.0)) }) { Icon(Icons.Filled.Replay10, contentDescription = "Back 10 seconds", tint = white) }
                FilledTonalButton(enabled = !s.ended, onClick = { if (s.paused) TwCast.resume() else TwCast.pause() }) { Text(if (s.paused) "Play" else "Pause") }
                IconButton(onClick = { TwCast.seek(s.now() + 10) }) { Icon(Icons.Filled.Forward10, contentDescription = "Forward 10 seconds", tint = white) }
                if (after != null) {
                    IconButton(enabled = !going, onClick = {
                        going = true
                        lifecycleScope.launch {
                            runCatching { castTo(s.tv, after) }.onFailure { Toast.makeText(this@AnimePlayerActivity, it.message, Toast.LENGTH_LONG).show() }
                            going = false
                        }
                    }) { Icon(Icons.Filled.SkipNext, contentDescription = "Next episode", tint = white) }
                }
                TextButton(onClick = TwCast::stop) { Text("Stop") }
            }
            Row(Modifier.widthIn(max = 320.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = null, tint = white)
                var level by androidx.compose.runtime.remember(s.volume) { mutableStateOf(s.volume.toFloat()) }
                androidx.compose.material3.Slider(level, { level = it }, onValueChangeFinished = { TwCast.volume(level.toDouble()) }, modifier = Modifier.weight(1f).semantics { contentDescription = "The TV's volume" })
            }
        }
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
        endParty(leave = true)
        dropWatchedDownloads()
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
        val tv by TwCast.state.collectAsState()
        val casting = tv?.takeIf { it.episode.id == ep?.id }
        Box(Modifier.fillMaxSize()) {
            casting?.let { CastControls(it) }
            if (visible || msg != null || casting != null) {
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
                    TextButton(onClick = { showSpeed.value = true }) {
                        Icon(Icons.Filled.Speed, contentDescription = "Playback speed", tint = androidx.compose.ui.graphics.Color.White)
                        Spacer(Modifier.width(4.dp))
                        Text("${speed.value.toString().removeSuffix(".0")}×", color = androidx.compose.ui.graphics.Color.White)
                    }
                    // the phone's languages and look, or the TV's languages (CastControls)
                    if (casting == null || casting.subtitles.isNotEmpty()) {
                        IconButton(onClick = { showSubtitles.value = true }) {
                            Icon(Icons.Filled.ClosedCaption, contentDescription = "Subtitles", tint = androidx.compose.ui.graphics.Color.White)
                        }
                    }
                    // in a watch party, everyone's player moves together: a TV's can't
                    if (partyId == null && eu.kanade.tachiyomi.data.anime.AnimeSync.enabled) {
                        IconButton(onClick = { showCast.value = true }) {
                            Icon(if (tv != null) Icons.Filled.CastConnected else Icons.Filled.Cast, contentDescription = "Play on a TV", tint = if (tv != null) MaterialTheme.colorScheme.primary else androidx.compose.ui.graphics.Color.White)
                        }
                    }
                    IconButton(onClick = { showServers.value = true }) {
                        Icon(Icons.Filled.Dns, contentDescription = "Servers and quality", tint = androidx.compose.ui.graphics.Color.White)
                    }
                    if (TwSocial.enabled) {
                        val p = party.value
                        TextButton(onClick = { if (partyId == null) showInvite.value = true else endParty(leave = true) }) {
                            Icon(Icons.Filled.Groups, contentDescription = if (p != null) "Leave the watch party" else "Watch together", tint = if (p != null) MaterialTheme.colorScheme.primary else androidx.compose.ui.graphics.Color.White)
                            if (p != null) {
                                Spacer(Modifier.width(4.dp))
                                Text("${p.members.size}", color = MaterialTheme.colorScheme.primary)
                            }
                        }
                        if (p != null) {
                            IconButton(onClick = { chatPopups.clear(); showChat.value = true }) {
                                Icon(Icons.AutoMirrored.Filled.Chat, contentDescription = "Watch party chat", tint = androidx.compose.ui.graphics.Color.White)
                            }
                        }
                    }
                    if (next() != null && casting == null) {
                        IconButton(onClick = { save(); next()?.let { open(it.id) } }) {
                            Icon(Icons.Filled.SkipNext, contentDescription = "Next episode", tint = androidx.compose.ui.graphics.Color.White)
                        }
                    }
                }
            }
            if (chatPopups.isNotEmpty()) {
                Column(
                    Modifier.align(Alignment.TopStart).safeDrawingPadding().padding(start = 16.dp, top = 72.dp).widthIn(max = 360.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    chatPopups.forEach { m ->
                        Text(
                            "${TwSocial.name(m.from)}: ${m.text}",
                            color = androidx.compose.ui.graphics.Color.White,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.6f), androidx.compose.foundation.shape.RoundedCornerShape(12.dp))
                                .clickable { chatPopups.clear(); showChat.value = true }
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                }
            }
            hint.value?.let { GestureHint(it) }
            if (casting == null) SkipButton(Modifier.align(Alignment.BottomEnd).safeDrawingPadding().padding(end = 16.dp, bottom = 96.dp))
            if (busy && msg == null && casting == null) {
                Column(Modifier.align(Alignment.Center).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(Modifier.size(48.dp), color = androidx.compose.ui.graphics.Color.White)
                    note.value?.let {
                        Spacer(Modifier.size(12.dp))
                        Text(it, color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            if (msg != null && casting == null) {
                Column(
                    Modifier.align(Alignment.Center).padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(msg!!, color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.bodyLarge)
                    @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
                    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                        // a watch party stays on the source everyone is on
                        if (anime != null && episode.value != null && partyId == null) {
                            FilledTonalButton(onClick = { showFindSource.value = true }) { Text("Find on another source") }
                        }
                        if (!servers.value.isNullOrEmpty()) {
                            FilledTonalButton(onClick = { showServers.value = true }) { Text("Other servers") }
                        }
                        FilledTonalButton(onClick = { open(episode.value?.id) }) { Text("Retry") }
                    }
                }
            }
        }
        if (showServers.value) ServersDialog()
        if (showCast.value) CastDialog()
        if (showFindSource.value) {
            val a = anime
            val ep = episode.value
            if (a != null && ep != null) {
                eu.kanade.tachiyomi.ui.anime.SwitchAnimeSourceDialog(a, ep, message.value, onDismiss = { showFindSource.value = false }) { _, there, name ->
                    if (there != null) {
                        showFindSource.value = false
                        save()
                        open(there.id)
                    } else {
                        Toast.makeText(this@AnimePlayerActivity, "$name doesn't have this episode", Toast.LENGTH_LONG).show()
                        showFindSource.value = false
                    }
                }
            }
        }
        if (showSpeed.value) SpeedDialog()
        if (showSubtitles.value && !onTv) {
            val names = androidx.compose.runtime.remember { DefaultTrackNameProvider(resources) }
            val languages = textTracks.value.flatMap { g ->
                // the player makes up a nameless closed caption track for HLS videos; it's mostly empty
                (0 until g.length).filter { i ->
                    val f = g.getTrackFormat(i)
                    g.isTrackSupported(i) && !(f.label == null && f.language == null && MimeTypes.APPLICATION_CEA608 in listOf(f.sampleMimeType, f.codecs))
                }.map { i ->
                    val name = g.getTrackFormat(i).label?.ifBlank { null } ?: names.getTrackName(g.getTrackFormat(i))
                    SubtitleStyle.Language(name, g.isTrackSelected(i)) { pickSubtitle(TrackSelectionOverride(g.mediaTrackGroup, i)) }
                }
            }
            val own = ownSubtitle.value
            val all = languages + ownSubtitles.value.map { SubtitleStyle.Language(it.name, it === own) { showOwn(it) } }
            SubtitleStyle.Dialog(
                languages = if (all.isEmpty()) all else listOf(SubtitleStyle.Language("Off", all.none { it.selected }) { pickSubtitle(null) }) + all,
                own = own,
                syncing = syncing.value,
                onOpen = { openSubtitle.launch(arrayOf("*/*")) },
                onSync = ::syncOwn,
                onChange = { SubtitleStyle.apply(playerView) },
            ) { showSubtitles.value = false }
        }
        if (showChat.value) ChatDialog()
        if (showInvite.value) {
            val a = anime
            val ep = episode.value
            if (a != null && ep != null) {
                eu.kanade.tachiyomi.ui.anime.SocialPeopleDialog("Watch together", "Invite", withNote = true, onDismiss = { showInvite.value = false }, notePlaceholder = "Add a message (optional): \"starting in 5!\"", noteMax = 200, picked = invited) { to, note ->
                    val p = TwSocial.startParty(
                        to, TwSocial.seriesOf(a), TwSocial.PartyEpisode(ep.url, ep.name, ep.episodeNumber),
                        player.playWhenReady, player.currentPosition / 1000.0, note.trim(),
                    )
                    lastUrl = ep.url
                    joinParty(p.id)
                    Toast.makeText(this@AnimePlayerActivity, "Invited: they'll see it under Social", Toast.LENGTH_SHORT).show()
                }
            }
        }
        countdown.value?.let { s ->
            val n = next()
            if (n != null) {
                AlertDialog(
                    onDismissRequest = {
                        countdownJob?.cancel()
                        countdown.value = null
                    },
                    title = { Text("Next episode in $s s") },
                    text = { Text(AnimeLibrary.label(n)) },
                    confirmButton = {
                        TextButton(onClick = {
                            countdownJob?.cancel()
                            countdown.value = null
                            open(n.id)
                        }) { Text("Play now") }
                    },
                    dismissButton = {
                        TextButton(onClick = {
                            countdownJob?.cancel()
                            countdown.value = null
                        }) { Text("Cancel") }
                    },
                )
            }
        }
    }

    /** What the gesture is doing: the level at the top, a skip on the side that was tapped. */
    @Composable
    private fun androidx.compose.foundation.layout.BoxScope.GestureHint(h: PlayerGestures.Hint) {
        val white = androidx.compose.ui.graphics.Color.White
        val (icon, what) = when (h.kind) {
            PlayerGestures.Kind.Brightness -> Icons.Filled.BrightnessMedium to "Brightness"
            PlayerGestures.Kind.Volume -> (if (h.level == 0f) Icons.AutoMirrored.Filled.VolumeOff else Icons.AutoMirrored.Filled.VolumeUp) to "Volume"
            PlayerGestures.Kind.Back -> Icons.Filled.FastRewind to "Back"
            PlayerGestures.Kind.Forward -> Icons.Filled.FastForward to "Forward"
            PlayerGestures.Kind.Speed -> Icons.Filled.FastForward to "Speed"
        }
        val where = when (h.kind) {
            PlayerGestures.Kind.Back -> Alignment.CenterStart
            PlayerGestures.Kind.Forward -> Alignment.CenterEnd
            else -> Alignment.TopCenter
        }
        Row(
            Modifier.align(where).safeDrawingPadding().padding(horizontal = 48.dp, vertical = 24.dp)
                .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.6f), androidx.compose.foundation.shape.RoundedCornerShape(50))
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(icon, contentDescription = what, tint = white)
            h.level?.let { level ->
                androidx.compose.material3.LinearProgressIndicator(
                    progress = { level },
                    modifier = Modifier.width(120.dp),
                    color = white,
                    trackColor = white.copy(alpha = 0.3f),
                )
            }
            Text(h.text, color = white, style = MaterialTheme.typography.labelLarge)
        }
    }

    @Composable
    private fun SpeedDialog() {
        AlertDialog(
            onDismissRequest = { showSpeed.value = false },
            confirmButton = { TextButton(onClick = { showSpeed.value = false }) { Text("Close") } },
            title = { Text("Playback speed") },
            text = {
                Column(Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState())) {
                    // in one row: as a list, a phone held sideways had no room for the faster ones
                    Row(Modifier.horizontalScroll(androidx.compose.foundation.rememberScrollState()).padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f).forEach { s ->
                            androidx.compose.material3.FilterChip(selected = speed.value == s, label = { Text("${s.toString().removeSuffix(".0")}×") }, onClick = {
                                speed.value = s
                                AnimePicks.speed = s
                                player.setPlaybackSpeed(s)
                                showSpeed.value = false
                            })
                        }
                    }
                    var auto by androidx.compose.runtime.remember { mutableStateOf(AnimePicks.autoplay) }
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            auto = !auto
                            AnimePicks.autoplay = auto
                        }.padding(bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Play the next episode by itself", modifier = Modifier.weight(1f))
                        androidx.compose.material3.Switch(checked = auto, onCheckedChange = {
                            auto = it
                            AnimePicks.autoplay = it
                        })
                    }
                    var skips by androidx.compose.runtime.remember { mutableStateOf(AnimePicks.autoSkip) }
                    fun setSkips(on: Boolean) {
                        skips = on
                        AnimePicks.autoSkip = on
                    }
                    Row(Modifier.fillMaxWidth().clickable { setSkips(!skips) }.padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Skip openings and endings by itself", modifier = Modifier.weight(1f))
                        androidx.compose.material3.Switch(checked = skips, onCheckedChange = ::setSkips)
                    }
                }
            },
        )
    }

    /** "Skip opening" while the extension says one is playing, otherwise 85 s forward while the controls show. */
    @Composable
    private fun SkipButton(modifier: Modifier) {
        val at by position
        val stamp = stampNow(at)
        val back = skippedFrom.value
        if (back != null) {
            FilledTonalButton(
                onClick = {
                    skippedFrom.value = null
                    player.seekTo(back)
                },
                modifier = modifier,
            ) { Text("Skipped. Go back") }
        } else if (stamp != null) {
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
                        // by position: a source may list the same video twice, and a repeated key would crash the list
                        itemsIndexed(server.videos.orEmpty(), key = { j, _ -> "s$i/$j" }) { _, v ->
                            val selected = current.value?.let { it.videoUrl == v.videoUrl && it.videoTitle == v.videoTitle } == true
                            Text(
                                AnimeVideos.label(v) + if (v.subtitleTracks.isNotEmpty()) " · subtitles" else "",
                                color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        showServers.value = false
                                        note.value = null
                                        play(server.name, v, manual = true)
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
        const val EXTRA_PARTY = "party"

        /** asks who to invite right away, with these people picked */
        const val EXTRA_INVITE = "invite"

        fun intent(context: Context, episodeId: String): Intent =
            Intent(context, AnimePlayerActivity::class.java).putExtra(EXTRA_EPISODE, episodeId)
    }
}
