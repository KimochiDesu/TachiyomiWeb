package eu.kanade.tachiyomi.ui.anime

import android.widget.Toast
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.LowPriority
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.RemoveDone
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.collectAsState
import eu.kanade.tachiyomi.data.anime.AnimeDownloads
import eu.kanade.tachiyomi.data.anime.AnimeRec
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.data.anime.AnimeDb
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.EpisodeRec
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.webview.WebViewActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.text.DateFormat
import java.util.Date

/** Tachiyomi Web: an anime's details and episodes (or its seasons, for an entry that groups them). */
class AnimeDetailsScreen(private val animeId: String) : Screen() {

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val data by rememberAnimeQuery(animeId) {
            val db = AnimeLibrary.db
            db.anime(animeId)?.let { it to db.episodes(animeId) }
        }
        var refreshing by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        var seasons by remember { mutableStateOf<List<SAnime>>(emptyList()) }
        var webUrl by remember { mutableStateOf<String?>(null) }
        var expanded by remember { mutableStateOf(false) }
        var selected by remember { mutableStateOf(setOf<String>()) }
        var picking by remember { mutableStateOf<String?>(null) } // "add" or "set"
        var tracking by remember { mutableStateOf(false) }
        var sharing by remember { mutableStateOf(false) }
        val downloads by AnimeDownloads.states.collectAsState()
        LaunchedEffect(Unit) { AnimeDownloads.start() }
        val fmt = remember { DateFormat.getDateInstance(DateFormat.MEDIUM) }

        fun refresh() {
            val a = AnimeLibrary.db.anime(animeId) ?: return
            refreshing = true
            error = null
            scope.launch {
                try {
                    val r = AnimeLibrary.refresh(a)
                    seasons = r.seasons
                    webUrl = r.webUrl
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    error = e.message ?: e::class.java.simpleName
                } finally {
                    refreshing = false
                }
            }
        }

        LaunchedEffect(animeId) {
            val a = withContext(Dispatchers.IO) { AnimeLibrary.db.anime(animeId) } ?: return@LaunchedEffect
            val eps = withContext(Dispatchers.IO) { AnimeLibrary.db.episodes(animeId) }
            // what's in the library is shown as kept; other entries (and seasons groups) are fetched now
            if (!a.initialized || eps.isEmpty() || a.fetchType == "seasons" || a.favorite == 0) refresh()
        }

        val pair = data
        val anime = pair?.first
        val episodes = pair?.second?.let { AnimeLibrary.sortEpisodes(it, anime?.episodeOrder) }.orEmpty()
        val next = AnimeLibrary.nextEpisode(episodes)
        val marks by androidx.compose.runtime.produceState<eu.kanade.tachiyomi.data.anime.TwAniList.Marks?>(null, anime?.title) {
            value = anime?.title?.let { eu.kanade.tachiyomi.data.anime.TwAniList.marks(it) }
        }

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = {
                        IconButton(onClick = { if (selected.isNotEmpty()) selected = emptySet() else navigator.pop() }) {
                            Icon(if (selected.isNotEmpty()) Icons.Outlined.Close else Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                    },
                    title = {
                        Text(if (selected.isNotEmpty()) "${selected.size} selected" else anime?.title.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    },
                    actions = {
                        if (selected.isNotEmpty()) {
                            IconButton(onClick = { selected = episodes.map { it.id }.toSet() }) { Icon(Icons.Outlined.SelectAll, contentDescription = "Select all") }
                            IconButton(onClick = {
                                AnimeLibrary.markEpisodes(selected, seen = true)
                                selected = emptySet()
                            }) { Icon(Icons.Outlined.DoneAll, contentDescription = "Mark as watched") }
                            IconButton(onClick = {
                                AnimeLibrary.markEpisodes(selected, seen = false)
                                selected = emptySet()
                            }) { Icon(Icons.Outlined.RemoveDone, contentDescription = "Mark as not watched") }
                            IconButton(onClick = {
                                val all = episodes.filter { it.id in selected }.all { it.bookmark }
                                AnimeLibrary.markEpisodes(selected, bookmark = !all)
                                selected = emptySet()
                            }) { Icon(Icons.Outlined.BookmarkBorder, contentDescription = "Bookmark") }
                            if (anime != null) {
                                val chosen = episodes.filter { it.id in selected }
                                if (chosen.any { downloads[it.id] != null && downloads[it.id] !is AnimeDownloads.State.Failed }) {
                                    IconButton(onClick = {
                                        AnimeDownloads.delete(chosen.filter { downloads[it.id] != null }.map { it.id })
                                        selected = emptySet()
                                    }) { Icon(Icons.Outlined.Delete, contentDescription = "Delete downloads") }
                                }
                                if (chosen.any { downloads[it.id] == null || downloads[it.id] is AnimeDownloads.State.Failed }) {
                                    IconButton(onClick = {
                                        AnimeDownloads.enqueue(anime, chosen)
                                        selected = emptySet()
                                    }) { Icon(Icons.Outlined.Download, contentDescription = "Download") }
                                }
                            }
                        } else if (anime != null) {
                            if (anime.favorite == 1) {
                                IconButton(onClick = { picking = "set" }) { Icon(Icons.AutoMirrored.Outlined.Label, contentDescription = "Set categories") }
                                IconButton(onClick = { tracking = true }) { Icon(Icons.Outlined.Sync, contentDescription = "Tracking") }
                            }
                            if (eu.kanade.tachiyomi.data.anime.TwSocial.enabled) {
                                IconButton(onClick = { sharing = true }) { Icon(Icons.Outlined.Share, contentDescription = "Share") }
                            }
                            // the rest in a menu, so the bar fits a phone
                            var menu by remember { mutableStateOf(false) }
                            Box {
                                IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = "More options") }
                                androidx.compose.material3.DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                    androidx.compose.material3.DropdownMenuItem(
                                        text = { Text(if (anime.episodeOrder == "asc") "Newest episodes first" else "Oldest episodes first") },
                                        leadingIcon = { Icon(Icons.Outlined.SwapVert, contentDescription = null) },
                                        onClick = {
                                            menu = false
                                            val order = if (anime.episodeOrder == "asc") "desc" else "asc"
                                            AnimeLibrary.db.put(AnimeDb.Table.ANIME, anime.id, buildJsonObject { put("episodeOrder", JsonPrimitive(order)) })
                                        },
                                    )
                                    if (anime.favorite == 1) {
                                        rememberUpNext("anime", anime.source, anime.url)?.let { (label, flip) ->
                                            androidx.compose.material3.DropdownMenuItem(
                                                text = { Text(label) },
                                                leadingIcon = { Icon(Icons.Outlined.LowPriority, contentDescription = null) },
                                                onClick = {
                                                    menu = false
                                                    flip()
                                                },
                                            )
                                        }
                                        androidx.compose.material3.DropdownMenuItem(
                                            text = { Text("Migrate to another source") },
                                            leadingIcon = { Icon(Icons.Outlined.SwapHoriz, contentDescription = null) },
                                            onClick = {
                                                menu = false
                                                navigator.push(AnimeGlobalSearchScreen(migrateId = anime.id))
                                            },
                                        )
                                    }
                                    val web = webUrl
                                    if (web != null) {
                                        androidx.compose.material3.DropdownMenuItem(
                                            text = { Text("Open in WebView") },
                                            leadingIcon = { Icon(Icons.Outlined.Public, contentDescription = null) },
                                            onClick = {
                                                menu = false
                                                context.startActivity(WebViewActivity.newIntent(context, web, anime.source, anime.title))
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    },
                )
            },
            floatingActionButton = {
                if (next != null && selected.isEmpty()) {
                    val resume = next.lastSecondSeen > 0
                    ExtendedFloatingActionButton(
                        onClick = { context.startActivity(AnimePlayerActivity.intent(context, next.id)) },
                        icon = { Icon(Icons.Filled.PlayArrow, contentDescription = null) },
                        text = { Text(if (resume || episodes.any { it.seen }) "Continue" else "Start") },
                    )
                }
            },
        ) { padding ->
            if (anime == null) {
                Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.Center) {
                    if (pair == null) CircularProgressIndicator() else Text("This anime isn't here any more")
                }
                return@Scaffold
            }
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = { refresh() }, modifier = Modifier.padding(padding).fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                    item(key = "head") {
                        Row(Modifier.fillMaxWidth().padding(16.dp)) {
                            AnimeCover(anime.coverUrl, anime.source, Modifier.width(110.dp))
                            Column(Modifier.padding(start = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(anime.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                                listOfNotNull(anime.author, anime.artist?.takeIf { it != anime.author }).joinToString(", ").takeIf { it.isNotBlank() }?.let {
                                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                Text(
                                    listOfNotNull(statusLabel(anime.status), AnimeSources.get(anime.source)?.name ?: "Extension not installed").joinToString(" · "),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                    item(key = "actions") {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val fav = anime.favorite == 1
                            OutlinedButton(onClick = {
                                // with categories, adding asks which ones (as Tachiyomi does)
                                if (!fav && AnimeLibrary.db.categories().isNotEmpty()) {
                                    picking = "add"
                                } else {
                                    scope.launch { AnimeLibrary.setFavorite(anime, !fav) }
                                }
                            }) {
                                Icon(if (fav) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text(if (fav) "In library" else "Add to library")
                            }
                            CommentsButton("anime", anime.title) {
                                navigator.push(CommentsScreen("anime", anime.title, eu.kanade.tachiyomi.data.anime.TwSocial.seriesOf(anime).toJson().toString()))
                            }
                        }
                    }
                    item(key = "about") {
                        Column(Modifier.fillMaxWidth().padding(16.dp)) {
                            anime.description?.takeIf { it.isNotBlank() }?.let { d ->
                                Text(
                                    d,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = if (expanded) Int.MAX_VALUE else 4,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.clickable { expanded = !expanded },
                                )
                            }
                            if (anime.genres.isNotEmpty()) {
                                FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    anime.genres.forEach { g -> AssistChip(onClick = {}, label = { Text(g) }) }
                                }
                            }
                        }
                    }
                    item(key = "extras") { SeriesExtras(anime = true, anime.title) }
                    error?.let { e ->
                        item(key = "error") {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 16.dp).background(MaterialTheme.colorScheme.errorContainer).padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(e, color = MaterialTheme.colorScheme.onErrorContainer, modifier = Modifier.weight(1f))
                                TextButton(onClick = { refresh() }) { Text("Retry") }
                            }
                        }
                    }
                    if (anime.fetchType == "seasons") {
                        item(key = "seasons-head") { SectionTitle("${seasons.size} seasons") }
                        items(seasons, key = { "season|" + it.url }) { s ->
                            Row(
                                Modifier.fillMaxWidth().clickable {
                                    scope.launch {
                                        val rec = withContext(Dispatchers.IO) { AnimeLibrary.upsert(anime.source, s) }
                                        navigator.push(AnimeDetailsScreen(rec.id))
                                    }
                                }.padding(horizontal = 16.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                AnimeCover(runCatching { s.thumbnail_url }.getOrNull() ?: anime.coverUrl, anime.source, Modifier.width(48.dp))
                                Text(s.title, modifier = Modifier.padding(start = 12.dp), maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    } else {
                        item(key = "eps-head") { SectionTitle(if (episodes.size == 1) "1 episode" else "${episodes.size} episodes") }
                        items(episodes, key = { it.id }) { ep ->
                            EpisodeRow(
                                ep = ep,
                                date = ep.dateUpload.takeIf { it > 0 }?.let { fmt.format(Date(it)) },
                                selected = ep.id in selected,
                                onClick = {
                                    if (selected.isNotEmpty()) {
                                        selected = if (ep.id in selected) selected - ep.id else selected + ep.id
                                    } else {
                                        context.startActivity(AnimePlayerActivity.intent(context, ep.id))
                                    }
                                },
                                onLongClick = { selected = if (ep.id in selected) selected - ep.id else selected + ep.id },
                                mark = when {
                                    ep.fillermark == true || marks?.filler?.contains(ep.episodeNumber) == true -> "Filler"
                                    marks?.recap?.contains(ep.episodeNumber) == true -> "Recap"
                                    else -> null
                                },
                                trailing = { if (selected.isEmpty()) EpisodeDownloadButton(anime, ep, downloads[ep.id]) },
                            )
                        }
                        if (episodes.isEmpty() && !refreshing && error == null) {
                            item(key = "none") {
                                Text(
                                    "No episodes",
                                    modifier = Modifier.fillMaxWidth().padding(24.dp),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
        val a = anime
        if (tracking && a != null) AnimeTrackingDialog(a) { tracking = false }
        if (sharing && a != null) {
            SocialPeopleDialog("Share “${a.title}”", "Send", withNote = true, onDismiss = { sharing = false }) { to, note ->
                eu.kanade.tachiyomi.data.anime.TwSocial.share(to, eu.kanade.tachiyomi.data.anime.TwSocial.seriesOf(a), note)
                android.widget.Toast.makeText(context, "Sent", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
        if (picking != null && a != null) {
            AnimeCategoryPicker(
                selected = a.categories,
                onEdit = { navigator.push(AnimeCategoriesScreen()) },
                onDismiss = { picking = null },
            ) { ids ->
                val adding = picking == "add"
                scope.launch {
                    if (adding) AnimeLibrary.setFavorite(a, true)
                    AnimeLibrary.setCategories(a.id, ids)
                }
            }
        }
        LaunchedEffect(error) {
            if (error != null && data?.second?.isNotEmpty() == true) Toast.makeText(context, error, Toast.LENGTH_SHORT).show()
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Column {
        HorizontalDivider()
        Text(text, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(16.dp))
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun EpisodeRow(ep: EpisodeRec, date: String?, selected: Boolean, onClick: () -> Unit, onLongClick: () -> Unit, mark: String?, trailing: @Composable () -> Unit = {}) {
    val dim = ep.seen && !selected
    Column(
        Modifier
            .fillMaxWidth()
            .background(if (selected) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(start = 16.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
       Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (ep.bookmark) {
                Icon(Icons.Filled.Bookmark, contentDescription = "Bookmarked", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
            }
            Text(
                AnimeLibrary.label(ep),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = if (dim) MaterialTheme.colorScheme.onSurface.copy(alpha = 0.45f) else MaterialTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        val sub = listOfNotNull(
            date,
            ep.scanlator?.takeIf { it.isNotBlank() },
            mark,
            if (!ep.seen && ep.lastSecondSeen > 0) "Stopped at ${AnimeLibrary.formatSeconds(ep.lastSecondSeen)}" else null,
        ).joinToString(" · ")
        if (sub.isNotEmpty()) {
            Text(
                sub,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = if (dim) 0.5f else 1f),
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        if (!ep.seen && ep.lastSecondSeen > 0 && ep.totalSeconds > 0) {
            Spacer(Modifier.height(6.dp))
            LinearProgressIndicator(
                progress = { (ep.lastSecondSeen / ep.totalSeconds).toFloat().coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(3.dp),
            )
        }
       }
       trailing()
      }
    }
}

/** An episode's download: start it, see it going, or delete it. */
@Composable
fun EpisodeDownloadButton(anime: AnimeRec, ep: EpisodeRec, state: AnimeDownloads.State?) {
    val context = androidx.compose.ui.platform.LocalContext.current
    when (state) {
        null -> IconButton(onClick = { AnimeDownloads.enqueue(anime, listOf(ep)) }) {
            Icon(Icons.Outlined.Download, contentDescription = "Download", tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        AnimeDownloads.State.Preparing, AnimeDownloads.State.Queued -> IconButton(onClick = { AnimeDownloads.delete(listOf(ep.id)) }) {
            Icon(Icons.Outlined.Schedule, contentDescription = "Waiting to download (tap to cancel)", tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        is AnimeDownloads.State.Downloading -> IconButton(onClick = { AnimeDownloads.delete(listOf(ep.id)) }) {
            if (state.percent > 0f) {
                CircularProgressIndicator(progress = { state.percent / 100f }, modifier = Modifier.size(22.dp), strokeWidth = 2.5.dp)
            } else {
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.5.dp)
            }
        }
        AnimeDownloads.State.Paused -> IconButton(onClick = { AnimeDownloads.resume(ep.id) }) {
            Icon(Icons.Outlined.Schedule, contentDescription = "Download paused (tap to resume)", tint = MaterialTheme.colorScheme.outline)
        }
        AnimeDownloads.State.Done -> IconButton(onClick = {
            Toast.makeText(context, "Downloaded: long-press the episode to delete it", Toast.LENGTH_SHORT).show()
        }) {
            Icon(Icons.Outlined.CheckCircle, contentDescription = "Downloaded", tint = MaterialTheme.colorScheme.primary)
        }
        is AnimeDownloads.State.Failed -> IconButton(onClick = { AnimeDownloads.enqueue(anime, listOf(ep)) }) {
            Icon(Icons.Outlined.ErrorOutline, contentDescription = "Download failed (tap to retry)", tint = MaterialTheme.colorScheme.error)
        }
    }
}
