package eu.kanade.tachiyomi.ui.anime

import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Extension
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.Badge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.Navigator
import cafe.adriel.voyager.navigator.currentOrThrow
import cafe.adriel.voyager.navigator.tab.LocalTabNavigator
import cafe.adriel.voyager.navigator.tab.TabOptions
import eu.kanade.presentation.util.Tab
import eu.kanade.tachiyomi.data.anime.AnimeLibrary
import eu.kanade.tachiyomi.data.anime.AnimeSources
import eu.kanade.tachiyomi.data.anime.AnimeSync
import eu.kanade.tachiyomi.ui.anime.player.AnimePlayerActivity
import eu.kanade.tachiyomi.ui.browse.BrowseTab
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/**
 * Tachiyomi Web: anime, from Aniyomi extensions running on this phone (installed like manga extensions, in
 * Browse → Extensions). Its library syncs with the website's Anime section through the Tachiyomi Web account.
 */
data object AnimeTab : Tab {

    private val page = mutableStateOf(0)

    override val options: TabOptions
        @Composable
        get() {
            val isSelected = LocalTabNavigator.current.current.key == key
            return TabOptions(
                index = 4u,
                title = "Anime",
                icon = rememberVectorPainter(if (isSelected) Icons.Filled.Movie else Icons.Outlined.Movie),
            )
        }

    override suspend fun onReselect(navigator: Navigator) {
        page.value = 0
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        StartAnimeSync()
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val titles = listOf("Library", "History", "Sources")
        val pager = rememberPagerState(initialPage = page.value) { titles.size }
        var updating by remember { mutableStateOf<Pair<Int, Int>?>(null) }
        val syncState by AnimeSync.state.collectAsState()

        LaunchedEffect(page.value) { if (pager.currentPage != page.value) pager.scrollToPage(page.value) }
        LaunchedEffect(pager.currentPage) { page.value = pager.currentPage }

        Scaffold(
            topBar = {
                Column {
                    TopAppBar(
                        title = { Text("Anime") },
                        actions = {
                            if (AnimeSync.enabled) {
                                IconButton(onClick = {
                                    scope.launch {
                                        if (!AnimeSync.sync()) {
                                            val s = AnimeSync.state.value
                                            val msg = if (s is AnimeSync.State.Failed) "Sync failed: ${s.message}" else "Sync failed"
                                            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                                        }
                                    }
                                }) {
                                    Icon(Icons.Outlined.Sync, contentDescription = "Sync with the website")
                                }
                            }
                            IconButton(
                                enabled = updating == null,
                                onClick = {
                                    scope.launch {
                                        updating = 0 to 0
                                        val r = AnimeLibrary.updateLibrary { d, t -> updating = d to t }
                                        updating = null
                                        val text = buildString {
                                            append(if (r.found == 0) "No new episodes" else "${r.found} new episode${if (r.found == 1) "" else "s"}")
                                            if (r.failed.isNotEmpty()) append(" (${r.failed.size} couldn't be checked)")
                                        }
                                        Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
                                    }
                                },
                            ) {
                                Icon(Icons.Outlined.Refresh, contentDescription = "Check for new episodes")
                            }
                        },
                    )
                    PrimaryTabRow(selectedTabIndex = pager.currentPage) {
                        titles.forEachIndexed { i, t ->
                            Tab(selected = pager.currentPage == i, onClick = { scope.launch { pager.animateScrollToPage(i) } }, text = { Text(t) })
                        }
                    }
                    val u = updating
                    if (u != null) {
                        if (u.second > 0) {
                            LinearProgressIndicator(progress = { u.first.toFloat() / u.second }, modifier = Modifier.fillMaxWidth())
                        } else {
                            LinearProgressIndicator(Modifier.fillMaxWidth())
                        }
                    } else if (syncState is AnimeSync.State.Syncing) {
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                    }
                }
            },
        ) { padding ->
            HorizontalPager(pager, Modifier.padding(padding)) { i ->
                when (i) {
                    0 -> LibraryPage { scope.launch { pager.animateScrollToPage(2) } }
                    1 -> HistoryPage()
                    else -> SourcesPage()
                }
            }
        }
    }
}

@Composable
private fun LibraryPage(onBrowse: () -> Unit) {
    val navigator = LocalNavigator.currentOrThrow
    val library by rememberAnimeQuery {
        val db = AnimeLibrary.db
        db.library().map { a -> a to db.episodes(a.id).count { !it.seen } }.sortedBy { it.first.title.lowercase() }
    }
    val list = library ?: return
    if (list.isEmpty()) {
        Empty("Your anime library is empty", "Find something in Sources and add it to your library.", "Sources", onBrowse)
        return
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(110.dp),
        contentPadding = PaddingValues(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        items(list, key = { it.first.id }) { (a, unseen) ->
            Column(Modifier.clickable { navigator.push(AnimeDetailsScreen(a.id)) }) {
                Box {
                    AnimeCover(a.coverUrl, a.source, Modifier.fillMaxWidth())
                    if (unseen > 0) Badge(Modifier.align(Alignment.TopStart).padding(4.dp)) { Text("$unseen") }
                }
                Text(
                    a.title,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun HistoryPage() {
    val context = LocalContext.current
    val navigator = LocalNavigator.currentOrThrow
    val rows by rememberAnimeQuery {
        val db = AnimeLibrary.db
        val seen = HashSet<String>()
        db.history().filter { seen.add(it.animeId) }.mapNotNull { h ->
            val a = db.anime(h.animeId) ?: return@mapNotNull null
            Triple(h, a, db.episode(h.episodeId))
        }
    }
    val list = rows ?: return
    if (list.isEmpty()) {
        Empty("Nothing watched yet", "Episodes you watch show up here.", null, null)
        return
    }
    val fmt = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        items(list, key = { it.second.id }) { (h, a, ep) ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable { navigator.push(AnimeDetailsScreen(a.id)) }
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AnimeCover(a.coverUrl, a.source, Modifier.width(56.dp))
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(a.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                    val where = ep?.let {
                        AnimeLibrary.label(it) +
                            if (it.lastSecondSeen > 0 && !it.seen) " · stopped at ${AnimeLibrary.formatSeconds(it.lastSecondSeen)}" else ""
                    }
                    if (where != null) Text(where, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        fmt.format(Date(h.lastWatched)),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (ep != null) {
                    IconButton(onClick = { context.startActivity(AnimePlayerActivity.intent(context, ep.id)) }) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = "Resume")
                    }
                }
                IconButton(onClick = { AnimeLibrary.removeHistory(a.id) }) {
                    Icon(Icons.Outlined.Delete, contentDescription = "Remove from history")
                }
            }
        }
    }
}

@Composable
private fun SourcesPage() {
    val navigator = LocalNavigator.currentOrThrow
    val tabNavigator = LocalTabNavigator.current
    val entries by AnimeSources.entries.collectAsState()
    val openExtensions = {
        BrowseTab.showExtension()
        tabNavigator.current = BrowseTab
    }
    if (entries.isEmpty()) {
        Empty(
            "No anime extensions yet",
            "Add an Aniyomi extension repo in Settings → Browse → Extension repos, then install anime extensions in Browse → Extensions.",
            "Extensions",
            openExtensions,
        )
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 8.dp)) {
        items(entries, key = { it.source.id }) { e ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable { navigator.push(AnimeSourceScreen(e.source.id)) }
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val icon = e.extension.icon
                if (icon != null) {
                    Image(
                        painter = remember(icon) { BitmapPainter(icon.toImageBitmap()) },
                        contentDescription = null,
                        modifier = Modifier.size(40.dp),
                    )
                } else {
                    Icon(Icons.Outlined.Extension, contentDescription = null, modifier = Modifier.size(40.dp))
                }
                Column(Modifier.weight(1f).padding(start = 16.dp)) {
                    Text(e.source.name, fontWeight = FontWeight.SemiBold)
                    Text(
                        listOfNotNull(languageName(e.source.lang).ifBlank { null }, if (e.extension.isNsfw) "18+" else null).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (e.source.supportsLatest) {
                    TextButton(onClick = { navigator.push(AnimeSourceScreen(e.source.id, latest = true)) }) { Text("Latest") }
                }
            }
        }
        item {
            Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.Center) {
                OutlinedButton(onClick = openExtensions) {
                    Icon(Icons.Outlined.Extension, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Extensions")
                }
            }
        }
    }
}

fun languageName(lang: String): String = when (lang) {
    "all" -> "Multi"
    "" -> ""
    else -> java.util.Locale.forLanguageTag(lang).let { l -> l.getDisplayName(l).replaceFirstChar { it.uppercase() } }.ifBlank { lang }
}

private fun android.graphics.drawable.Drawable.toImageBitmap(): ImageBitmap {
    val w = intrinsicWidth.takeIf { it > 0 } ?: 96
    val h = intrinsicHeight.takeIf { it > 0 } ?: 96
    val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bmp)
    setBounds(0, 0, w, h)
    draw(canvas)
    return bmp.asImageBitmap()
}

@Composable
fun Empty(title: String, text: String, button: String?, onClick: (() -> Unit)?) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(Icons.Outlined.Movie, contentDescription = null, modifier = Modifier.size(56.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(12.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (button != null && onClick != null) {
            Spacer(Modifier.height(16.dp))
            OutlinedButton(onClick = onClick, shape = RoundedCornerShape(50)) { Text(button) }
        }
    }
}
