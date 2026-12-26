package eu.kanade.tachiyomi.ui.anime

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.Sort
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.FormatListNumbered
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.RateReview
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import coil3.compose.AsyncImage
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.TwAniList
import eu.kanade.tachiyomi.data.anime.TwFollows
import eu.kanade.tachiyomi.util.system.toast
import java.text.SimpleDateFormat
import java.time.LocalDate
import java.util.Date
import java.util.Locale

// Tachiyomi Web: what AniList adds (through your server), as on the website: a series' trailer, next episode and
// characters, and the anime of a season.

internal fun openLink(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.onFailure { context.toast("Nothing on this phone opens it") }
}

@Composable
private fun NextEpisode(next: TwAniList.Airing?) {
    if (next == null || next.at < System.currentTimeMillis()) return
    val day = remember(next.at) {
        SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(Locale.getDefault(), "EEEjmm"), Locale.getDefault()).format(Date(next.at))
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Schedule, contentDescription = null, Modifier.padding(end = 6.dp).size(18.dp), tint = MaterialTheme.colorScheme.primary)
        Text("Episode ${next.episode} airs ${TwAniList.inText(next.at)} ($day)", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
    }
}

/** Opens in YouTube (or the browser): nothing is asked of it before the tap. */
@Composable
private fun TrailerButton(show: TwAniList.Show) {
    val context = LocalContext.current
    val id = show.trailer ?: return
    FilledTonalButton(onClick = { openLink(context, "https://www.youtube.com/watch?v=$id") }) {
        Icon(Icons.Outlined.PlayCircle, contentDescription = null, Modifier.padding(end = 8.dp).size(18.dp))
        Text("Trailer")
    }
}

@Composable
private fun Extra(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String, onClick: () -> Unit) {
    FilledTonalButton(onClick = onClick) {
        Icon(icon, contentDescription = null, Modifier.padding(end = 8.dp).size(18.dp))
        Text(text)
    }
}

/** On a series' page; nothing when AniList doesn't know it or can't be asked. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SeriesExtras(anime: Boolean, title: String, author: String? = null) {
    val context = LocalContext.current
    val show by produceState<TwAniList.Show?>(null, anime, title) {
        value = null
        value = TwAniList.series(anime, title)
    }
    val s = show ?: return
    // what's open: a dialog's name
    var opened by remember { mutableStateOf<String?>(null) }
    val close = { opened = null }
    when (opened) {
        "order" -> OrderDialog(s, anime, close)
        "reviews" -> ReviewsDialog(s, close)
        "songs" -> SongsDialog(s, close)
        "author" -> AuthorDialog(author.orEmpty(), title, close)
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (anime) NextEpisode(s.next)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TrailerButton(s)
                if (anime) RemindButton(s)
                if (s.related > 0) Extra(Icons.Outlined.FormatListNumbered, if (anime) "Watch order" else "Reading order") { opened = "order" }
                Extra(Icons.Outlined.RateReview, "Reviews") { opened = "reviews" }
                if (anime && s.status != "NOT_YET_RELEASED") Extra(Icons.Outlined.MusicNote, "Songs") { opened = "songs" }
                if (!anime && !author.isNullOrBlank()) Extra(Icons.Outlined.Person, "More by the author") { opened = "author" }
            }
        }
        if (s.characters.isNotEmpty()) {
            Text("Characters", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.titleSmall)
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                items(s.characters) { c ->
                    Column(
                        Modifier.width(88.dp).then(
                            c.voiceUrl?.let { url -> Modifier.clickable(onClickLabel = "${c.voice} on AniList") { openLink(context, url) } } ?: Modifier,
                        ),
                    ) {
                        Box {
                            AsyncImage(
                                c.image, contentDescription = null, contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxWidth().aspectRatio(3f / 4f).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceVariant),
                            )
                            if (c.voiceImage != null) {
                                AsyncImage(
                                    c.voiceImage, contentDescription = null, contentScale = ContentScale.Crop,
                                    modifier = Modifier.align(Alignment.BottomEnd).padding(4.dp).size(34.dp).clip(CircleShape).border(2.dp, MaterialTheme.colorScheme.surface, CircleShape),
                                )
                            }
                        }
                        Text(c.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                        Text(
                            c.voice ?: if (c.main) "Main" else "Supporting", maxLines = 2, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

private const val REMINDERS = 4

/** What airs this season (or another); the ones in your library are marked. */
class SeasonScreen(private val reminders: Boolean = false) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val now = remember { TwAniList.seasonOf(LocalDate.now()) }
        var at by rememberSaveable { mutableIntStateOf(now) }
        var kind by rememberSaveable { mutableIntStateOf(if (reminders) REMINDERS else 0) }
        var sort by rememberSaveable { mutableIntStateOf(0) }
        var retry by remember { mutableIntStateOf(0) }
        var error by remember { mutableStateOf<String?>(null) }
        var shows by remember { mutableStateOf<List<TwAniList.Show>?>(null) }
        var opened by remember { mutableStateOf<TwAniList.Show?>(null) }
        val reminded by TwFollows.reminders.collectAsState()
        LaunchedEffect(kind) { if (kind == REMINDERS) runCatching { TwFollows.loadReminders() }.onFailure { context.toast(it.message) } }
        LaunchedEffect(at, retry) {
            shows = null
            error = null
            runCatching { TwAniList.season(at / 4, TwAniList.SEASONS[at % 4]) }
                .onSuccess { shows = it }
                .onFailure {
                    if (it is kotlinx.coroutines.CancellationException) throw it
                    error = it.message ?: "Couldn't ask AniList"
                }
        }
        val mine by rememberAnimeQuery { eu.kanade.tachiyomi.data.anime.AnimeLibrary.shownLibrary().associate { TwAniList.fold(it.title) to it.id } }
        fun inLibrary(s: TwAniList.Show) = s.names.firstNotNullOfOrNull { mine?.get(it) }
        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                    title = {
                        Column {
                            Text(TwAniList.seasonName(at), maxLines = 1)
                            if (at == now) Text("This season", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                        }
                    },
                    actions = {
                        IconButton(onClick = { at-- }) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, contentDescription = "Season before") }
                        IconButton(onClick = { at++ }) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = "Next season") }
                        var menu by remember { mutableStateOf(false) }
                        Box {
                            IconButton(onClick = { menu = true }) { Icon(Icons.AutoMirrored.Outlined.Sort, contentDescription = "Sort") }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                listOf("Most popular", "Best rated", "Next episode").forEachIndexed { i, label ->
                                    DropdownMenuItem(
                                        text = { Text(label) },
                                        leadingIcon = { if (sort == i) Icon(Icons.Outlined.Check, contentDescription = "Chosen") },
                                        onClick = {
                                            menu = false
                                            sort = i
                                        },
                                    )
                                }
                            }
                        }
                    },
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize()) {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("All", "Series", "Movies", "In my library", "Reminders").forEachIndexed { i, label ->
                        FilterChip(selected = kind == i, onClick = { kind = i }, label = { Text(label) })
                    }
                }
                val list = (if (kind == REMINDERS) reminded else shows)?.filter { s ->
                    when (kind) {
                        1 -> s.format != "MOVIE"
                        2 -> s.format == "MOVIE"
                        3 -> inLibrary(s) != null
                        else -> true
                    }
                }?.let { l ->
                    when (sort) {
                        1 -> l.sortedByDescending { it.score }
                        2 -> l.sortedBy { it.next?.at ?: Long.MAX_VALUE }
                        else -> l
                    }
                }
                when {
                    error != null -> Column(Modifier.fillMaxSize().padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally) {
                        Text(error!!)
                        TextButton(onClick = { retry++ }) { Text("Retry") }
                    }
                    list == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    list.isEmpty() -> Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
                        Text(if (kind == REMINDERS) "No reminders yet: tap an anime that is airing, then Tell me when it airs" else if (kind == 3) "Nothing in your library is from this season" else "Nothing is known about this season yet")
                    }
                    else -> LazyVerticalGrid(
                        GridCells.Adaptive(110.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(list, key = { it.id }) { s ->
                            Column(Modifier.clickable { opened = s }) {
                                Box {
                                    AnimeCover(s.cover, 0L, Modifier.fillMaxWidth())
                                    val badge = when {
                                        inLibrary(s) != null -> "In library"
                                        sort == 1 && s.score > 0 -> "${s.score}%"
                                        else -> null
                                    }
                                    if (badge != null) {
                                        Text(
                                            badge, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onPrimary,
                                            modifier = Modifier.padding(4.dp).clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.primary).padding(horizontal = 5.dp, vertical = 1.dp),
                                        )
                                    }
                                }
                                Text(s.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                                s.next?.let { Text("Ep. ${it.episode} ${TwAniList.inText(it.at)}", maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                    }
                }
            }
        }
        opened?.let { s ->
            val id = inLibrary(s)
            AlertDialog(
                onDismissRequest = { opened = null },
                title = { Text(s.title) },
                text = {
                    Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        s.english?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        Text(
                            listOfNotNull(
                                s.formatName, s.episodes.takeIf { it > 0 }?.let { if (it == 1) "1 episode" else "$it episodes" }, s.studio, s.score.takeIf { it > 0 }?.let { "$it% on AniList" },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        NextEpisode(s.next)
                        TrailerButton(s)
                        RemindButton(s)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { s.genres.forEach { AssistChip(onClick = {}, label = { Text(it) }) } }
                        Text(s.description)
                    }
                },
                dismissButton = {
                    Row {
                        TextButton(onClick = { openLink(context, s.url) }) { Text("AniList") }
                        TextButton(onClick = { opened = null }) { Text("Close") }
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        opened = null
                        navigator.push(if (id != null) AnimeDetailsScreen(id) else AnimeGlobalSearchScreen(s.english ?: s.title))
                    }) { Text(if (id != null) "Open" else "Find it") }
                },
            )
        }
    }
}
