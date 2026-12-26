package eu.kanade.tachiyomi.ui.more

import android.view.HapticFeedbackConstants
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.TwSocial
import eu.kanade.tachiyomi.data.anime.text
import eu.kanade.tachiyomi.ui.anime.AnimeCover
import eu.kanade.tachiyomi.ui.anime.WhileOnScreen
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import tachiyomi.presentation.core.components.material.Scaffold

/** What a remote and a player tell each other this often (src/lib/remote.ts). */
private const val HELLO = 15_000L

/** A player open on another of your devices, as it was [at] that moment. */
private data class Player(
    val tab: String, val title: String, val sub: String, val cover: String?, val time: Double, val duration: Double, val paused: Boolean,
    val volume: Double, val prev: Boolean, val next: Boolean, val at: Long = System.currentTimeMillis(),
)

/** Tachiyomi Web: this phone moves the player that's open on your computer or TV (the website's More → Remote). */
class RemoteScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        var players by remember { mutableStateOf(emptyList<Player>()) }
        var error by remember { mutableStateOf<String?>(null) }
        var now by remember { mutableStateOf(System.currentTimeMillis()) }
        var on by remember { mutableStateOf(false) }
        WhileOnScreen({ TwSocial.connect(); on = true }, { TwSocial.disconnect(); on = false })
        LaunchedEffect(Unit) {
            TwSocial.remote.collect { msg ->
                msg.optJSONObject("state")?.let { o ->
                    val p = Player(
                        o.optString("tab"), o.optString("title"), o.optString("sub"), TwSocial.Series.coverUrl(o.text("cover")), o.optDouble("time", 0.0), o.optDouble("duration", 0.0),
                        o.optBoolean("paused"), o.optDouble("volume", 1.0), o.optBoolean("prev"), o.optBoolean("next"),
                    )
                    // each keeps its place in the list
                    players = if (players.any { it.tab == p.tab }) players.map { if (it.tab == p.tab) p else it } else players + p
                }
                msg.text("bye")?.let { tab -> players = players.filter { it.tab != tab } }
            }
        }
        LaunchedEffect(on) {
            if (!on) return@LaunchedEffect
            var next = 0L
            while (true) {
                now = System.currentTimeMillis()
                // closed without a word
                if (players.any { now - it.at > HELLO * 5 / 2 }) players = players.filter { now - it.at <= HELLO * 5 / 2 }
                if (now >= next) {
                    next = now + if (players.isEmpty()) 3000 else HELLO
                    launch { error = runCatching { TwSocial.sendRemote(JSONObject().put("hello", true)) }.exceptionOrNull()?.message }
                }
                delay(1000)
            }
        }
        Scaffold(topBar = { AppBar(title = "Remote", navigateUp = navigator::pop, scrollBehavior = it) }) { padding ->
            Column(Modifier.padding(padding).verticalScroll(rememberScrollState())) {
                if (players.isEmpty()) {
                    Muted(error ?: "No player is open. Open an episode on your computer or TV, signed in to the same account: it shows up here, and this phone plays, pauses and moves it.")
                }
                players.forEach { p ->
                    Controls(p, now) { what, value ->
                        scope.launch {
                            runCatching { TwSocial.sendRemote(JSONObject().put("to", p.tab).put("do", what).put("value", value)) }.onFailure { context.toast(it.message) }
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun Controls(p: Player, now: Long, tell: (String, Double?) -> Unit) {
        val view = LocalView.current
        // where a slider is held; what the player says comes after it's let go
        var held by remember { mutableStateOf<Float?>(null) }
        var volume by remember { mutableStateOf<Float?>(null) }
        fun send(what: String, value: Double? = null) {
            view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            tell(what, value)
        }
        val end = p.duration.coerceAtLeast(1.0)
        val time = (p.time + if (p.paused) 0.0 else (now - p.at).coerceAtLeast(0) / 1000.0).coerceAtMost(end)
        val at = held?.toDouble() ?: time
        Column(Modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            AnimeCover(p.cover, 0L, Modifier.width(150.dp))
            Text(p.title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            Text(p.sub, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(AnimeLibrary.formatSeconds(at), style = MaterialTheme.typography.bodySmall)
                Slider(
                    value = at.toFloat(), onValueChange = { held = it }, valueRange = 0f..end.toFloat(),
                    onValueChangeFinished = {
                        held?.let { send("seek", it.toDouble()) }
                        held = null
                    },
                    modifier = Modifier.weight(1f).semantics { contentDescription = "Where it is" },
                )
                Text(AnimeLibrary.formatSeconds(p.duration), style = MaterialTheme.typography.bodySmall)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                IconButton(enabled = p.prev, onClick = { send("prev") }) { Icon(Icons.Filled.SkipPrevious, contentDescription = "Previous episode") }
                IconButton(onClick = { send("skip", -10.0) }) { Icon(Icons.Filled.Replay10, contentDescription = "Back 10 seconds") }
                FilledIconButton(onClick = { send(if (p.paused) "play" else "pause") }, modifier = Modifier.size(72.dp)) {
                    Icon(if (p.paused) Icons.Filled.PlayArrow else Icons.Filled.Pause, contentDescription = if (p.paused) "Play" else "Pause", Modifier.size(40.dp))
                }
                IconButton(onClick = { send("skip", 10.0) }) { Icon(Icons.Filled.Forward10, contentDescription = "Forward 10 seconds") }
                IconButton(enabled = p.next, onClick = { send("next") }) { Icon(Icons.Filled.SkipNext, contentDescription = "Next episode") }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = null)
                Slider(
                    value = volume ?: p.volume.toFloat(), onValueChange = { volume = it },
                    onValueChangeFinished = {
                        volume?.let { send("volume", it.toDouble()) }
                        volume = null
                    },
                    modifier = Modifier.weight(1f).semantics { contentDescription = "Volume" },
                )
                FilledTonalButton(onClick = { send("skip", 85.0) }) { Text("Skip 1:25") }
            }
        }
    }
}
