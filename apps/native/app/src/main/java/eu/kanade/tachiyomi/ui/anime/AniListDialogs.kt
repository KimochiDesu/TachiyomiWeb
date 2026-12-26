package eu.kanade.tachiyomi.ui.anime

import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.AddAlert
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.SmartDisplay
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.Navigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.data.anime.TwFollows
import eu.kanade.tachiyomi.data.anime.TwNsfw
import eu.kanade.tachiyomi.data.anime.TwUpNext
import eu.kanade.tachiyomi.ui.browse.source.globalsearch.GlobalSearchScreen
import eu.kanade.tachiyomi.ui.manga.MangaScreen
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tachiyomi.domain.manga.interactor.GetFavorites
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.text.DateFormat
import java.util.Date

// Tachiyomi Web: what a series' page opens (reviews, the order of its story, songs, more by its author) and the two
// buttons that make the server tell you things, as on the website.

/** Your library by folded title, to know what's in it. */
class InLibrary(private val manga: Map<String, Long>, private val anime: Map<String, String>) {
    fun has(e: TwAniList.Entry) = e.names.any { if (e.anime) it in anime else it in manga }

    /** Its page when it's in the library, else a search on your sources. */
    fun open(navigator: Navigator, e: TwAniList.Entry) {
        val name = e.english ?: e.title
        navigator.push(
            if (e.anime) {
                e.names.firstNotNullOfOrNull { anime[it] }?.let(::AnimeDetailsScreen) ?: AnimeGlobalSearchScreen(name)
            } else {
                e.names.firstNotNullOfOrNull { manga[it] }?.let(::MangaScreen) ?: GlobalSearchScreen(name)
            },
        )
    }
}

@Composable
fun rememberInLibrary(): InLibrary {
    val found by produceState(InLibrary(emptyMap(), emptyMap())) {
        value = withContext(Dispatchers.IO) {
            val shown = TwNsfw.now()
            val manga = Injekt.get<GetFavorites>().await().filter { shown.manga(it.id, it.source) }
            InLibrary(manga.associate { TwAniList.fold(it.ogTitle) to it.id }, AnimeLibrary.shownLibrary().associate { TwAniList.fold(it.title) to it.id })
        }
    }
    return found
}

@Composable
fun EntryRow(e: TwAniList.Entry, sub: String, inLibrary: Boolean, lead: String? = null, here: Boolean = false, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().background(if (here) colors.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent)
            .clickable(enabled = !here, onClick = onClick).padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        lead?.let { Text(it, color = colors.primary, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge) }
        AnimeCover(e.cover, 0L, Modifier.width(44.dp))
        Column(Modifier.weight(1f)) {
            Text(e.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            if (here || inLibrary) Text(if (here) "You're here" else "In your library", style = MaterialTheme.typography.labelSmall, color = colors.primary)
        }
    }
}

/** Asks once, and shows that it's asking or why it couldn't. */
@Composable
fun <T : Any> Asked(key: Any?, ask: suspend () -> T, content: @Composable (T) -> Unit) {
    var got by remember(key) { mutableStateOf<Result<T>?>(null) }
    LaunchedEffect(key) { got = runCatching { ask() }.onFailure { if (it is CancellationException) throw it } }
    val g = got
    when {
        g == null -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        g.isFailure -> Text(g.exceptionOrNull()?.message ?: "Couldn't ask AniList", Modifier.padding(16.dp))
        else -> content(g.getOrThrow())
    }
}

@Composable
private fun InfoDialog(title: String, url: String?, onClose: () -> Unit, more: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = { Column(Modifier.fillMaxWidth().heightIn(max = 460.dp).verticalScroll(rememberScrollState())) { content() } },
        confirmButton = {
            more()
            TextButton(onClick = onClose) { Text("Close") }
        },
        dismissButton = { if (url != null) TextButton(onClick = { openLink(context, url) }) { Text("AniList") } },
    )
}

@Composable
private fun Note(text: String) = Text(text, Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
internal fun OrderDialog(show: TwAniList.Show, anime: Boolean, onClose: () -> Unit) {
    val navigator = LocalNavigator.currentOrThrow
    val mine = rememberInLibrary()
    InfoDialog(if (anime) "Watch order" else "Reading order", null, onClose) {
        Asked(show.id, { TwAniList.order(show.id) }) { list ->
            Column {
                Note(if (list.size < 2) "Nothing else belongs to this story." else "In the order they came out.")
                list.forEachIndexed { i, e ->
                    fun count(n: Int, what: String) = n.takeIf { it > 0 }?.let { "$it $what${if (it == 1) "" else "s"}" }
                    val sub = listOfNotNull(e.formatName, e.year.takeIf { it > 0 }?.toString() ?: "No date yet", if (e.format == "MOVIE") null else if (e.anime) count(e.episodes, "episode") else count(e.chapters, "chapter"))
                    EntryRow(e, sub.joinToString(" · "), mine.has(e), lead = "${i + 1}", here = e.id == show.id) {
                        onClose()
                        mine.open(navigator, e)
                    }
                }
            }
        }
    }
}

/** What people on AniList wrote about it: a line each, the rest when you open one. */
@Composable
internal fun ReviewsDialog(show: TwAniList.Show, onClose: () -> Unit) {
    val context = LocalContext.current
    InfoDialog("Reviews", "${show.url}/reviews", onClose) {
        Asked(show.id, { TwAniList.reviews(show.id) }) { list ->
            if (list.isEmpty()) return@Asked Text("Nobody wrote about it on AniList yet")
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Note((if (show.score > 0) "${show.score}% on AniList. " else "") + "Written by people there, the most helpful first. They can give things away.")
                list.forEach { r ->
                    var open by remember { mutableStateOf(false) }
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable { open = !open }.padding(12.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(if (r.score > 0) "${r.score}" else "–", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary)
                            Column {
                                Text(r.summary)
                                Text(
                                    "${r.by} · ${DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(r.at))} · ${r.helpful} of ${r.votes} found it helpful",
                                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        if (open) {
                            r.about.forEach { p -> Piece(p) }
                            TextButton(onClick = { openLink(context, r.url) }) { Text("Read it on AniList") }
                        }
                    }
                }
            }
        }
    }
}

/** What gives something away is covered until you tap it. */
@Composable
private fun Piece(p: TwAniList.Piece) {
    var shown by remember { mutableStateOf(!p.spoiler) }
    if (shown) Text(p.text, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium) else TextButton(onClick = { shown = true }) { Text("Spoiler: tap to read") }
}

@Composable
internal fun SongsDialog(show: TwAniList.Show, onClose: () -> Unit) {
    val context = LocalContext.current
    var playing by remember { mutableStateOf<String?>(null) }
    // the 30 seconds a shop gives away
    DisposableEffect(playing) {
        val url = playing
        val p = url?.let {
            MediaPlayer().apply {
                setOnPreparedListener { start() }
                setOnCompletionListener { playing = null }
                setOnErrorListener { _, _, _ ->
                    playing = null
                    context.toast("Couldn't play it")
                    true
                }
                runCatching {
                    setDataSource(url)
                    prepareAsync()
                }.onFailure { playing = null }
            }
        }
        onDispose { p?.release() }
    }
    InfoDialog("Songs", null, onClose) {
        Asked(show.id, { TwAniList.songs(show.id) }) { list ->
            if (list.isEmpty()) return@Asked Text("Its songs aren't known yet")
            Column {
                for ((title, songs) in list.groupBy { it.opening }.map { (o, s) -> (if (o) "Openings" else "Endings") to s }) {
                    Text(title, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
                    songs.forEach { s ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (s.sample != null) {
                                val on = playing == s.sample
                                IconButton(onClick = { playing = if (on) null else s.sample }) {
                                    Icon(if (on) Icons.Filled.Stop else Icons.Filled.PlayArrow, contentDescription = if (on) "Stop" else "Play 30 seconds of ${s.name}")
                                }
                            } else {
                                Box(Modifier.size(48.dp))
                            }
                            Column(Modifier.weight(1f)) {
                                Text(s.name, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(
                                    listOfNotNull(s.artist, s.episodes?.let { "episodes $it" }).joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            IconButton(onClick = { openLink(context, "https://www.youtube.com/results?search_query=" + Uri.encode("${s.name} ${s.artist ?: show.title}")) }) {
                                Icon(Icons.Outlined.SmartDisplay, contentDescription = "Find ${s.name} on YouTube")
                            }
                        }
                    }
                }
            }
        }
    }
}

/** What else someone made, with what you have first, and following them. */
@Composable
internal fun AuthorDialog(name: String, title: String, onClose: () -> Unit) {
    val navigator = LocalNavigator.currentOrThrow
    val mine = rememberInLibrary()
    InfoDialog(name, null, onClose, more = {
        TextButton(onClick = {
            onClose()
            navigator.push(GlobalSearchScreen(name))
        }) { Text("Search sources") }
    }) {
        Asked(name, { listOfNotNull(TwAniList.author(name, title)) }) { found ->
            val a = found.firstOrNull()
            if (a == null || a.works.isEmpty()) return@Asked Text("AniList knows no manga of theirs")
            Column {
                FollowButton(a.name, title)
                val have = a.works.count(mine::has)
                Note(if (have > 0) "You have $have of ${a.works.size}." else "${a.works.size} series, the best known first.")
                a.works.sortedByDescending(mine::has).forEach { e ->
                    EntryRow(e, listOfNotNull(e.formatName, e.year.takeIf { it > 0 }).joinToString(" · "), mine.has(e), here = TwAniList.fold(title) in e.names) {
                        onClose()
                        mine.open(navigator, e)
                    }
                }
            }
        }
    }
}

/** News is no use when the phone isn't allowed to show it. */
private fun told(context: Context, text: String) = context.toast(
    if (NotificationManagerCompat.from(context).areNotificationsEnabled()) text else "Saved, but this app's notifications are off: turn them on in Android's settings",
)

@Composable
fun FollowButton(name: String, title: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val list by TwFollows.authors.collectAsState()
    LaunchedEffect(Unit) { if (list == null) runCatching { TwFollows.loadAuthors() } }
    val on = list?.any { it.name.equals(name, ignoreCase = true) } ?: return
    var busy by remember { mutableStateOf(false) }
    val click: () -> Unit = {
        busy = true
        scope.launch {
            runCatching { TwFollows.follow(name, title, !on) }
                .onSuccess { if (on) context.toast("You don't follow $name any more") else told(context, "You'll be told when something new of theirs comes out") }
                .onFailure { context.toast(it.message) }
            busy = false
        }
    }
    val inside: @Composable () -> Unit = {
        Icon(if (on) Icons.Outlined.Check else Icons.Outlined.PersonAdd, contentDescription = null, Modifier.padding(end = 8.dp).size(18.dp))
        Text(if (on) "Following" else "Follow")
    }
    if (on) FilledTonalButton(onClick = click, enabled = !busy) { inside() } else Button(onClick = click, enabled = !busy) { inside() }
}

/** Rings when each episode airs. Nothing for what has ended. */
@Composable
fun RemindButton(show: TwAniList.Show) {
    if (!show.airing) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val list by TwFollows.reminders.collectAsState()
    LaunchedEffect(Unit) { if (list == null) runCatching { TwFollows.loadReminders() } }
    val on = list?.any { it.id == show.id } ?: return
    var busy by remember { mutableStateOf(false) }
    FilledTonalButton(enabled = !busy, onClick = {
        busy = true
        scope.launch {
            runCatching { TwFollows.remind(show.id, !on) }
                .onSuccess { if (on) context.toast("No more reminders for ${show.title}") else told(context, "You'll be told when each episode of ${show.title} airs") }
                .onFailure { context.toast(it.message) }
            busy = false
        }
    }) {
        Icon(if (on) Icons.Filled.NotificationsActive else Icons.Outlined.AddAlert, contentDescription = null, Modifier.padding(end = 8.dp).size(18.dp))
        Text(if (on) "Reminder on" else "Tell me when it airs")
    }
}

private val scopeOfUpNext = kotlinx.coroutines.CoroutineScope(Dispatchers.Main + kotlinx.coroutines.SupervisorJob())

/** The menu's line that puts a series in Up next or takes it off, and what it does; null when signed out. */
@Composable
fun rememberUpNext(kind: String, source: Long, url: String): Pair<String, () -> Unit>? {
    if (!AnimeSync.enabled) return null
    val context = LocalContext.current
    val list by TwUpNext.items.collectAsState()
    LaunchedEffect(Unit) { runCatching { TwUpNext.load() } }
    val on = remember(list, url) { TwUpNext.has(kind, source, url) }
    return (if (on) "Take off Up next" else "Add to Up next") to {
        // the menu closes with the tap
        scopeOfUpNext.launch {
            runCatching { TwUpNext.put(kind, source.toString(), url, if (on) 0L else System.currentTimeMillis()) }
                .onSuccess { context.toast(if (on) "Taken off Up next" else "Added to Up next: see More") }
                .onFailure { context.toast(it.message) }
        }
    }
}
